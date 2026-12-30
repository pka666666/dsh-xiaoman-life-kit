// 小满 · 记忆文件每日备份（life 插件内置版，纯 Node 内置模块）
//
// 把 life 与 DSH 人设相关的全部记忆文件/目录完整备份到用户指定文件夹下的 <YYYY-MM-DD_HHmmss>/：
//   files/...       逐文件备份（保留 as 指定的相对路径）
//   manifest.json   本次文件清单（字节数、sha256、方法、跳过项、错误）
// SQLite 数据库用 node:sqlite 的在线 backup() 做一致性快照（包含 WAL 里尚未 checkpoint 的内容），
// 不直接拷贝 -wal/-shm 伴随文件。每次先写到 .staging-* 临时目录，完整写完再原子改名。
//
// 调度由 life 插件进程内的每日检查调用（时间/位置来自 life 设置），本模块只负责备份动作与配置/状态纯逻辑。
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import { DatabaseSync, backup as sqliteBackup } from 'node:sqlite'

export const MEMORY_BACKUP_VERSION = 1
export const BACKUP_DIR_RE = /^\d{4}-\d{2}-\d{2}_\d{6}(?:-\d+)?$/
export const MEMORY_FILES_BACKUP_STATE_FILE = 'memory-files-backup-state.json'
const SQLITE_EXT = new Set(['.sqlite', '.sqlite3', '.db'])
const SKIP_BASENAME_RE = /(?:\.lock|\.tmp|\.part|\.crdownload)$/i
const STALE_LOCK_MS = 6 * 3600 * 1000

const USER_ERROR = message => Object.assign(new Error(message), { userError: true })

/**
 * Remove only the lock owned by this backup invocation; never delete a replacement owner's lock.
 * If the token write failed after this invocation created the lock, an empty/partial file may
 * still be removed only while the exact file object created here remains at lockFile.
 */
export function releaseMemoryBackupLock({ lockFile, token, created = false, createdStat = null } = {}) {
  if (!lockFile || !token) return false
  try {
    let current
    let parsed = false
    try {
      current = JSON.parse(fs.readFileSync(lockFile, 'utf8'))
      parsed = true
    } catch { /* empty/partial token write, vanished file, or unreadable content */ }
    if (parsed) {
      if (current?.token !== token) return false
      fs.unlinkSync(lockFile)
      return true
    }
    if (!created || !createdStat) return false
    const stat = fs.statSync(lockFile)
    if (stat.dev !== createdStat.dev || stat.ino !== createdStat.ino) return false
    fs.unlinkSync(lockFile)
    return true
  } catch { return false }
}

export function isValidTime(value) {
  return typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim())
}

function globExcluded(relPosix, patterns = []) {
  for (const raw of Array.isArray(patterns) ? patterns : []) {
    const pattern = String(raw || '').replaceAll('\\', '/').replace(/^\.\//, '').replace(/^\/+/, '')
    if (!pattern) continue
    if (pattern.endsWith('/**')) {
      const prefix = pattern.slice(0, -3)
      if (relPosix === prefix || relPosix.startsWith(prefix + '/')) return true
    } else if (pattern.startsWith('**/')) {
      const tail = pattern.slice(3)
      if (relPosix === tail || relPosix.endsWith('/' + tail) || relPosix.split('/').includes(tail)) return true
    } else if (/[*?]/.test(pattern)) {
      const re = new RegExp('^' + pattern.split('').map(ch => ch === '*' ? '[^/]*' : ch === '?' ? '[^/]' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')).join('') + '$')
      if (re.test(relPosix) || re.test(path.posix.basename(relPosix))) return true
    } else if (relPosix === pattern || relPosix.endsWith('/' + pattern) || path.posix.basename(relPosix) === pattern) return true
  }
  return false
}

export function normalizeBackupConfig(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw USER_ERROR('配置必须是 JSON 对象')
  const time = String(raw.time ?? '').trim()
  if (!isValidTime(time)) throw USER_ERROR('time 必须是 HH:MM（00:00–23:59），当前: ' + JSON.stringify(raw.time))
  const destination = String(raw.destination ?? '').trim()
  if (!destination || !path.isAbsolute(destination)) throw USER_ERROR('destination 必须是绝对路径')
  const dest = path.resolve(destination)
  let taskName = String(raw.taskName ?? 'Xiaoman-Memory-Backup').trim() || 'Xiaoman-Memory-Backup'
  if (!/^[\w][\w .\-]{1,120}$/.test(taskName)) throw USER_ERROR('taskName 只能包含字母/数字/中文/空格/._-，长度 2–121')
  let keepDays = raw.keepDays === undefined || raw.keepDays === null || raw.keepDays === '' ? 0 : Number(raw.keepDays)
  if (!Number.isInteger(keepDays) || keepDays < 0 || keepDays > 3650) throw USER_ERROR('keepDays 必须是 0–3650 的整数（0=永不自动清理）')
  if (!Array.isArray(raw.sources) || raw.sources.length === 0) throw USER_ERROR('sources 至少需要一个记忆文件或目录')
  const sources = raw.sources.map((entry, index) => {
    const isString = typeof entry === 'string'
    const srcPath = String(isString ? entry : entry?.path ?? '').trim()
    if (!srcPath || !path.isAbsolute(srcPath)) throw USER_ERROR(`sources[${index}].path 必须是绝对路径`)
    const abs = path.resolve(srcPath)
    const defaultAs = path.basename(abs) || `source-${index}`
    const asRaw = String(isString ? defaultAs : (entry?.as ?? defaultAs)).trim().replaceAll('\\', '/').replace(/^\/+|\/+$/g, '')
    if (!asRaw || asRaw.split('/').some(seg => seg === '..' || seg === '.' || seg === '' || seg === 'files') || path.isAbsolute(asRaw) || /^[A-Za-z]:/.test(asRaw)) {
      throw USER_ERROR(`sources[${index}].as 不合法（不能越界、不能以 files 开头）: ${asRaw}`)
    }
    const exclude = entry && typeof entry === 'object' && Array.isArray(entry.exclude) ? entry.exclude.map(x => String(x)) : []
    // destination 不能落在源目录里（否则备份会被下一次备份递归进去）
    let srcIsDir = false
    try { srcIsDir = fs.statSync(abs).isDirectory() } catch { /* 缺失的源允许，运行时记 skipped */ }
    if (srcIsDir && (dest === abs || dest.startsWith(abs + path.sep))) throw USER_ERROR(`sources[${index}] 与 destination 不能互相包含: ${abs}`)
    if (abs === dest || abs.startsWith(dest + path.sep)) throw USER_ERROR(`sources[${index}] 位于 destination 内: ${abs}`)
    return { path: abs, as: asRaw, exclude }
  })
  return { version: MEMORY_BACKUP_VERSION, time, destination: dest, keepDays, taskName, sources }
}

export function formatBackupStamp(date) {
  const p = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}_${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`
}

/** 同秒重名后缀按数值排序，避免 "-9" 在字典序里排到 "-10" 之后。 */
function compareBackupNames(a, b) {
  const ma = /^(\d{4}-\d{2}-\d{2}_\d{6})(?:-(\d+))?$/.exec(a)
  const mb = /^(\d{4}-\d{2}-\d{2}_\d{6})(?:-(\d+))?$/.exec(b)
  if (!ma || !mb) return a.localeCompare(b)
  if (ma[1] !== mb[1]) return ma[1] < mb[1] ? -1 : 1
  return Number(ma[2] || 1) - Number(mb[2] || 1)
}

export function localDay(date = new Date()) {
  const p = n => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`
}

const hashFile = file => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256'); const stream = fs.createReadStream(file)
  let ended = false, closed = false, settled = false
  const finish = () => {
    if (!ended || !closed || settled) return
    settled = true
    resolve(h.digest('hex'))
  }
  stream.on('data', chunk => h.update(chunk))
  stream.on('end', () => { ended = true; finish() })
  stream.on('close', () => { closed = true; finish() })
  stream.on('error', error => {
    if (settled) return
    settled = true
    reject(error)
  })
})

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

// Windows can transiently reject a directory rename with EPERM/EBUSY/EACCES
// while a just-written file is still being released or scanned. Retry this
// commit step a bounded number of times, never replacing an existing target.
async function commitBackupDirectory(stagingDir, finalDir, { attempts = 6 } = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      fs.renameSync(stagingDir, finalDir)
      return
    } catch (error) {
      const retryable = error?.code === 'EPERM' || error?.code === 'EBUSY' || error?.code === 'EACCES'
      if (attempt >= attempts || !retryable || fs.existsSync(finalDir)) throw error
      await sleep(20 * attempt)
    }
  }
}

function walkFiles(rootDir, rel = '', out = []) {
  const abs = rel ? path.join(rootDir, rel) : rootDir
  let entries
  try { entries = fs.readdirSync(abs, { withFileTypes: true }) } catch { return out }
  entries.sort((a, b) => a.name.localeCompare(b.name))
  for (const entry of entries) {
    const childRel = rel ? path.posix.join(rel, entry.name) : entry.name
    if (entry.isSymbolicLink()) { out.push({ rel: childRel, symlink: true }); continue }
    if (entry.isDirectory()) walkFiles(rootDir, childRel, out)
    else if (entry.isFile()) out.push({ rel: childRel })
  }
  return out
}

function isSqliteSidecar(name) {
  const lower = String(name).toLowerCase()
  if (SQLITE_EXT.has(path.extname(lower))) return false
  return /-(?:wal|shm|journal)$/i.test(lower)
}

/**
 * 按保留天数清理旧备份：保留今天及之前 keepDays-1 个自然日（本机时区）的日期备份，
 * 早于该范围的 <YYYY-MM-DD_HHmmss> 目录直接删除。只处理目标目录下一级、名字符合日期格式的目录，
 * 手动目录、非本工具创建的目录一律不碰。keepDays<1 或目录不可读时什么都不做。
 */
export function pruneMemoryBackups({ destination, keepDays, now = new Date(), log = () => {} } = {}) {
  const days = Number(keepDays)
  if (!destination || !Number.isInteger(days) || days < 1) return []
  let entries
  try { entries = fs.readdirSync(destination, { withFileTypes: true }) } catch { return [] }
  const cutoffDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1)).getTime()
  const removed = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !BACKUP_DIR_RE.test(entry.name)) continue
    const m = /^(\d{4})-(\d{2})-(\d{2})_(\d{2})(\d{2})(\d{2})/.exec(entry.name)
    if (!m) continue
    const backupDay = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()
    if (!Number.isFinite(backupDay) || backupDay >= cutoffDay) continue
    const target = path.join(destination, entry.name)
    if (path.dirname(target) !== path.resolve(destination)) continue
    try {
      fs.rmSync(target, { recursive: true, force: true })
      removed.push(entry.name)
      log(`[memory-backup] 已按保留最近 ${days} 天清理旧备份: ${entry.name}`)
    } catch (error) { log(`[memory-backup] 清理旧备份失败 ${entry.name}: ${error?.message || error}`) }
  }
  return removed
}

/** 回收异常中断遗留的旧暂存目录；活跃备份的暂存目录新鲜，不会被误删。 */
export function pruneStaleBackupStaging({ destination, maxAgeMs = STALE_LOCK_MS, now = Date.now(), log = () => {} } = {}) {
  if (!destination) return []
  let entries
  try { entries = fs.readdirSync(destination, { withFileTypes: true }) } catch { return [] }
  const removed = []
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith('.staging-')) continue
    const target = path.join(destination, entry.name)
    let st
    try { st = fs.statSync(target) } catch { continue }
    if (now - st.mtimeMs <= maxAgeMs) continue
    try {
      fs.rmSync(target, { recursive: true, force: true })
      removed.push(entry.name)
      log(`[memory-backup] 已清理异常中断遗留的暂存目录: ${entry.name}`)
    } catch (error) { log(`[memory-backup] 清理暂存目录失败 ${entry.name}: ${error?.message || error}`) }
  }
  return removed
}

/**
 * 执行一次完整备份。
 * @param {{config:object, now?:Date, log?:(s:string)=>void, dryRun?:boolean}} opts
 */
export async function runBackup({ config: rawConfig, now = new Date(), log = () => {}, dryRun = false } = {}) {
  const config = normalizeBackupConfig(rawConfig)
  const startedAt = Date.now()
  const destination = config.destination
  fs.mkdirSync(destination, { recursive: true })
  const lockFile = path.join(destination, '.memory-backup.lock')
  let lockFd = null
  let lockToken = ''
  let lockCreated = false
  let lockStat = null
  const recordCreatedLock = () => {
    lockCreated = true
    try { lockStat = fs.fstatSync(lockFd) } catch {
      try { lockStat = fs.statSync(lockFile) } catch { lockStat = null }
    }
  }
  let stagingCreated = null
  let phase = 'lock'
  try {
    try {
      lockToken = crypto.randomUUID()
      lockFd = fs.openSync(lockFile, 'wx', 0o600)
      recordCreatedLock()
      fs.writeSync(lockFd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), token: lockToken }))
    } catch (error) {
      if (error?.code !== 'EEXIST') throw error
      let stat = null; try { stat = fs.statSync(lockFile) } catch { /* race */ }
      if (stat && Date.now() - stat.mtimeMs > STALE_LOCK_MS) {
        try { fs.unlinkSync(lockFile) } catch { /* ignore */ }
        lockToken = crypto.randomUUID()
        lockFd = fs.openSync(lockFile, 'wx', 0o600)
        recordCreatedLock()
        fs.writeSync(lockFd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString(), token: lockToken, staleLockReplaced: true }))
      } else return { ok: false, busy: true, reason: 'another-backup-running', lockFile }
    }
    phase = 'select-name'
    const stamp = formatBackupStamp(now)
    let name = stamp; let n = 1
    while (fs.existsSync(path.join(destination, name))) { n++; name = `${stamp}-${n}` }
    if (dryRun) return { ok: true, dryRun: true, backupDir: path.join(destination, name), sources: config.sources.map(s => ({ ...s })) }
    // mkdtemp 保证本次暂存目录是全新空目录，绝不复用上次崩溃留下的 .staging-* 内容。
    phase = 'create-staging'
    const stagingDir = fs.mkdtempSync(path.join(destination, `.staging-${name}-${process.pid}-`))
    stagingCreated = stagingDir
    const filesRoot = path.join(stagingDir, 'files')
    const files = [], skipped = [], errors = []
    let totalBytes = 0

    const backupOne = async (srcFile, asRel, sourceRoot, relPosix) => {
      const destFile = path.join(filesRoot, ...asRel.split('/'))
      fs.mkdirSync(path.dirname(destFile), { recursive: true })
      const ext = path.extname(srcFile).toLowerCase()
      let method = 'copy'
      if (SQLITE_EXT.has(ext)) {
        method = 'sqlite-backup'
        const db = new DatabaseSync(srcFile, { readOnly: true })
        try { await sqliteBackup(db, destFile) } finally { try { db.close() } catch { /* ignore */ } }
      } else {
        fs.copyFileSync(srcFile, destFile)
        try { const st = fs.statSync(srcFile); fs.utimesSync(destFile, st.atime, st.mtime) } catch { /* ignore */ }
      }
      const bytes = fs.statSync(destFile).size
      const sha256 = await hashFile(destFile)
      totalBytes += bytes
      files.push({ path: path.posix.join('files', asRel), source: srcFile, bytes, sha256, method, ...(sourceRoot ? { sourceRel: relPosix } : {}) })
    }

    phase = 'backup'
    for (const source of config.sources) {
      let st
      try { st = fs.statSync(source.path) } catch (error) {
        if (error?.code === 'ENOENT') { skipped.push({ source: source.path, as: source.as, reason: 'missing' }); continue }
        errors.push({ source: source.path, as: source.as, phase: 'stat', error: String(error?.message || error) }); continue
      }
      if (st.isFile()) {
        try { await backupOne(source.path, source.as, null, '') } catch (error) { errors.push({ source: source.path, as: source.as, phase: 'backup', error: String(error?.message || error) }) }
        continue
      }
      if (!st.isDirectory()) { skipped.push({ source: source.path, as: source.as, reason: 'not-regular-file-or-directory' }); continue }
      const entries = walkFiles(source.path)
      for (const entry of entries) {
        const srcFile = path.join(source.path, ...entry.rel.split('/'))
        if (entry.symlink) { skipped.push({ source: srcFile, as: source.as, reason: 'symlink' }); continue }
        if (globExcluded(entry.rel, source.exclude)) continue
        const base = path.posix.basename(entry.rel)
        if (SKIP_BASENAME_RE.test(base)) continue
        // SQLite 库走一致性快照；同目录的 -wal/-shm/-journal 伴随文件不再单独拷贝。
        if (isSqliteSidecar(base)) continue
        try { await backupOne(srcFile, path.posix.join(source.as, entry.rel), source.path, entry.rel) }
        catch (error) { errors.push({ source: srcFile, as: source.as, phase: 'backup', error: String(error?.message || error) }) }
      }
    }

    if (files.length === 0) {
      try { fs.rmSync(stagingDir, { recursive: true, force: true }) } catch { /* ignore */ }
      stagingCreated = null
      return { ok: false, reason: 'no-files-backed-up', skipped, errors, backupDir: null }
    }
    const finishedAt = new Date()
    // 撰写清单前再次核对正式目录名（持锁期间外部仍可能手工创建同名目录）。
    let finalName = name, finalDir = path.join(destination, finalName), suffix = n
    while (fs.existsSync(finalDir)) { suffix++; finalName = `${stamp}-${suffix}`; finalDir = path.join(destination, finalName) }
    const manifest = {
      format: 'xiaoman-memory-backup', version: MEMORY_BACKUP_VERSION,
      name: finalName, createdAt: finishedAt.toISOString(), localTime: formatBackupStamp(finishedAt), host: os.hostname(),
      config: { time: config.time, keepDays: config.keepDays, sources: config.sources.map(s => ({ path: s.path, as: s.as, exclude: s.exclude })) },
      totals: { files: files.length, bytes: totalBytes, sqliteSnapshots: files.filter(f => f.method === 'sqlite-backup').length, skipped: skipped.length, errors: errors.length },
      status: errors.length ? 'completed_with_errors' : 'ok',
      durationMs: Date.now() - startedAt,
      files, skipped, errors,
      restoreHint: '恢复前先完全退出 DSH；把 files/.dsh/ 下的内容覆盖回 <数据目录>/.dsh/，把 files/workspace/ 下的内容覆盖回对应工作区文件即可；SQLite 快照是完整单文件库，恢复时请同时移除旧的 -wal/-shm。',
    }
    phase = 'manifest'
    fs.writeFileSync(path.join(stagingDir, 'manifest.json'), JSON.stringify(manifest, null, 2), { encoding: 'utf8', mode: 0o600 })
    phase = 'commit'
    await commitBackupDirectory(stagingDir, finalDir)
    stagingCreated = null
    phase = 'prune'
    const pruned = pruneMemoryBackups({ destination, keepDays: config.keepDays, now: finishedAt, log })
    const cleanedStaging = pruneStaleBackupStaging({ destination, now: finishedAt.getTime(), log })
    log(`[memory-backup] ${finalName} -> ${finalDir} files=${files.length} bytes=${totalBytes} sqlite=${manifest.totals.sqliteSnapshots} skipped=${skipped.length} errors=${errors.length} duration=${manifest.durationMs}ms`)
    for (const item of skipped) log(`[memory-backup] 跳过 ${item.as}: ${item.reason}`)
    for (const item of errors) log(`[memory-backup] 错误 ${item.source || item.as}: ${item.error}`)
    return { ok: true, backupDir: finalDir, manifest, pruned, cleanedStaging, exitCode: errors.length ? 1 : 0 }
  } catch (error) {
    log(`[memory-backup] 备份失败: ${error?.stack || error}`)
    return { ok: false, reason: 'exception', phase, errorCode: String(error?.code || 'E_UNKNOWN'), error: String(error?.message || error), exitCode: 2 }
  } finally {
    if (stagingCreated) { try { fs.rmSync(stagingCreated, { recursive: true, force: true }) } catch { /* ignore */ } }
    if (lockFd !== null) {
      try { fs.closeSync(lockFd) } catch { /* ignore */ }
      releaseMemoryBackupLock({ lockFile, token: lockToken, created: lockCreated, createdStat: lockStat })
    }
  }
}

/** 查找目标目录里最新一份日期命名的备份并读它的清单摘要。 */
export function latestBackupSummary({ destination } = {}) {
  if (!destination || !fs.existsSync(destination)) return null
  let dirs
  try { dirs = fs.readdirSync(destination, { withFileTypes: true }).filter(e => e.isDirectory() && BACKUP_DIR_RE.test(e.name)).map(e => e.name).sort(compareBackupNames) } catch { return null }
  const latest = dirs.at(-1)
  if (!latest) return null
  try { const m = JSON.parse(fs.readFileSync(path.join(destination, latest, 'manifest.json'), 'utf8')); return { name: latest, createdAt: m.createdAt, status: m.status, totals: m.totals, backupDir: path.join(destination, latest) } } catch { return { name: latest, manifestError: true } }
}

/**
 * 构造 life 安装的完整记忆文件源列表（不含备份目录本身）。
 * stateDir 即 life 的 bili-duty 数据目录；DSH 数据根取其上一级。
 */
export function buildMemoryFilesBackupSources({ stateDir, personaFile = '' } = {}) {
  if (!stateDir) throw USER_ERROR('缺少 life 数据目录 stateDir')
  const state = path.resolve(stateDir)
  const dshRoot = path.dirname(state)
  const leaf = path.basename(state)
  const s = (rel, exclude) => ({ path: path.join(state, ...rel.split('/')), as: `.dsh/${leaf}/${rel}`, ...(exclude ? { exclude } : {}) })
  const list = [
    s('life-memory'), s('long-term-memory'), s('memory-policy'), s('personality-evolution'),
    s('social-relationships'), s('life-episodes'), s('life-episode-sessions'), s('life-decision-traces'),
    s('life-agent-events'), s('life-opportunities'), s('life-shared-bili-links'), s('embedding-memory-index'),
    s('life-action-records.json'), s('main-session-memory.json'), s('autonomous-planner.json'),
    s('neural-recall-activity.json'), s('meme-memory.sqlite3'), s('life-willingness-admission.json'),
    s('character-identity.json'), s('seen.md'),
    { path: path.join(dshRoot, 'persona-memory'), as: '.dsh/persona-memory', exclude: ['backup/**'] },
    { path: path.join(dshRoot, 'persona-memory.json'), as: '.dsh/persona-memory.json' },
    { path: path.join(dshRoot, 'storages', 'dsh-persona-dafeiyu'), as: '.dsh/storages/dsh-persona-dafeiyu' },
    { path: path.join(dshRoot, 'memewiki.json'), as: '.dsh/memewiki.json' },
  ]
  const persona = String(personaFile || '').trim()
  if (persona) {
    const abs = path.resolve(persona)
    list.push({ path: abs, as: `workspace/${path.basename(path.dirname(abs))}/${path.basename(abs)}` })
  }
  return list
}

/** 根据 life 生效设置拼出 runBackup 需要的配置。 */
export function buildLifeMemoryFilesBackupConfig({ stateDir, personaFile = '', time = '04:00', destination = '', keepDays = 0 } = {}) {
  const dest = String(destination ?? '').trim()
  if (!dest) throw USER_ERROR('尚未在设置里填写记忆文件备份目录')
  return normalizeBackupConfig({ time, destination: dest, keepDays, sources: buildMemoryFilesBackupSources({ stateDir, personaFile }) })
}

export function blankMemoryFilesBackupState() {
  return { version: 1, lastAttemptDay: '', lastAttemptAt: '', lastSuccessDay: '', lastSuccessAt: '', lastStatus: 'idle', lastError: '', lastBackupDir: '', lastFiles: 0, lastBytes: 0, lastDurationMs: 0, lastTrigger: '' }
}

export function loadMemoryFilesBackupState(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) return { ...blankMemoryFilesBackupState(), ...raw }
  } catch { /* first run */ }
  return blankMemoryFilesBackupState()
}

export function saveMemoryFilesBackupState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), { encoding: 'utf8', mode: 0o600 })
  fs.renameSync(tmp, file)
}

/** 当天是否该跑：时间合法、今天还没尝试过、且已到（或已过）设定时间。 */
export function isMemoryFilesBackupDue({ now = new Date(), time = '04:00', state = {} } = {}) {
  if (!isValidTime(time)) return false
  if (state.lastAttemptDay === localDay(now)) return false
  const [h, m] = time.trim().split(':').map(Number)
  return now.getHours() * 60 + now.getMinutes() >= h * 60 + m
}
