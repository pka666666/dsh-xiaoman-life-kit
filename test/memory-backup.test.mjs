// 离线测试：记忆文件每日备份（配置校验、SQLite 一致性快照、清单校验、锁、保留策略）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL, fileURLToPath } from 'node:url'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const mod = await import(pathToFileURL(path.join(repoRoot, 'scripts', 'memory-backup.mjs')).href)
const { runBackup, normalizeBackupConfig, formatBackupStamp, buildWrapperContent, BACKUP_DIR_RE, pruneMemoryBackups, pruneStaleBackupStaging, latestBackupSummary, releaseMemoryBackupLock } = mod
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-membak-'))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore */ } }
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')

test('配置校验：时间 HH:MM、绝对目标路径、as 不越界、目标不能与源目录互相包含', () => {
  const d = dir()
  try {
    const src = path.join(d, 'src'); fs.mkdirSync(src)
    const base = { time: '04:00', destination: path.join(d, 'out'), sources: [{ path: src, as: '.dsh/test' }] }
    const cfg = normalizeBackupConfig(base)
    assert.equal(cfg.keepDays, 0); assert.equal(cfg.taskName, 'Xiaoman-Memory-Backup'); assert.equal(cfg.sources[0].as, '.dsh/test')
    assert.throws(() => normalizeBackupConfig({ ...base, time: '24:00' }), /HH:MM/)
    assert.throws(() => normalizeBackupConfig({ ...base, time: '4:00' }), /HH:MM/)
    assert.throws(() => normalizeBackupConfig({ ...base, destination: 'relative/dir' }), /绝对路径/)
    assert.throws(() => normalizeBackupConfig({ ...base, sources: [{ path: src, as: '../escape' }] }), /as 不合法/)
    assert.throws(() => normalizeBackupConfig({ ...base, sources: [{ path: src, as: 'files/x' }] }), /as 不合法/)
    assert.throws(() => normalizeBackupConfig({ ...base, destination: path.join(src, 'inside') }), /互相包含/)
    assert.throws(() => normalizeBackupConfig({ ...base, sources: [{ path: path.join(d, 'out', 'x'), as: 'x' }] }), /位于 destination 内/)
    assert.throws(() => normalizeBackupConfig({ ...base, sources: [] }), /至少需要一个/)
    assert.throws(() => normalizeBackupConfig({ ...base, keepDays: -1 }), /keepDays/)
    assert.equal(formatBackupStamp(new Date(2026, 11, 28, 4, 5, 9)), '2026-12-28_040509')
    assert.equal(BACKUP_DIR_RE.test('2026-12-28_040509'), true)
    assert.equal(BACKUP_DIR_RE.test('2026-12-28_040509-2'), true)
    assert.equal(BACKUP_DIR_RE.test('manual-folder'), false)
  } finally { cleanup(d) }
})

test('完整备份：逐文件复制 + 活跃 SQLite WAL 一致性快照 + 跳过伴随文件/排除目录 + manifest 校验', async () => {
  const d = dir(); let writer = null
  try {
    const src = path.join(d, 'sources'); const life = path.join(src, 'life-memory'); const persona = path.join(src, 'persona-memory')
    fs.mkdirSync(path.join(life, 'nested'), { recursive: true }); fs.mkdirSync(path.join(persona, 'backup'), { recursive: true })
    fs.writeFileSync(path.join(life, 'emotional-state.json'), JSON.stringify({ version: 1, mood: 'curious' }))
    fs.writeFileSync(path.join(life, 'nested', 'details.txt'), '深层记忆附件')
    fs.writeFileSync(path.join(life, 'ignore.tmp'), 'temp'); fs.writeFileSync(path.join(life, 'x.lock'), 'lock')
    fs.writeFileSync(path.join(persona, 'backup', 'old.pmpack'), 'old backup should be excluded')
    const dbFile = path.join(persona, 'persona-memory.db')
    writer = new DatabaseSync(dbFile)
    writer.exec("PRAGMA journal_mode=WAL; CREATE TABLE facts(id INTEGER PRIMARY KEY, txt TEXT); INSERT INTO facts(txt) VALUES('已落盘'); PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO facts(txt) VALUES('还在WAL里没checkpoint');")
    assert.equal(fs.existsSync(dbFile + '-wal'), true)
    const dest = path.join(d, 'backups')
    const config = { time: '04:00', destination: dest, sources: [
      { path: life, as: '.dsh/bili-duty/life-memory' },
      { path: persona, as: '.dsh/persona-memory', exclude: ['backup/**'] },
      { path: path.join(src, 'missing-dir'), as: '.dsh/bili-duty/missing-dir' },
    ] }
    const now = new Date(2026, 11, 28, 4, 0, 5)
    const r = await runBackup({ config, now })
    assert.equal(r.ok, true); assert.equal(r.exitCode, 0)
    assert.equal(path.basename(r.backupDir), '2026-12-28_040005')
    const m = JSON.parse(fs.readFileSync(path.join(r.backupDir, 'manifest.json'), 'utf8'))
    assert.equal(m.format, 'xiaoman-memory-backup'); assert.equal(m.status, 'ok')
    assert.deepEqual(m.totals, { files: 3, bytes: m.totals.bytes, sqliteSnapshots: 1, skipped: 1, errors: 0 })
    assert.equal(m.skipped[0].reason, 'missing')
    const rels = m.files.map(f => f.path).sort()
    assert.deepEqual(rels, ['files/.dsh/bili-duty/life-memory/emotional-state.json', 'files/.dsh/bili-duty/life-memory/nested/details.txt', 'files/.dsh/persona-memory/persona-memory.db'])
    for (const f of m.files) {
      const p = path.join(r.backupDir, ...f.path.split('/'))
      assert.equal(fs.existsSync(p), true, f.path)
      assert.equal(fs.statSync(p).size, f.bytes)
      assert.equal(sha(p), f.sha256)
    }
    assert.equal(fs.existsSync(path.join(r.backupDir, 'files', '.dsh', 'persona-memory', 'persona-memory.db-wal')), false)
    assert.equal(fs.existsSync(path.join(r.backupDir, 'files', '.dsh', 'persona-memory', 'backup')), false)
    assert.equal(fs.existsSync(path.join(r.backupDir, 'files', '.dsh', 'bili-duty', 'life-memory', 'ignore.tmp')), false)
    const snap = new DatabaseSync(path.join(r.backupDir, 'files', '.dsh', 'persona-memory', 'persona-memory.db'), { readOnly: true })
    const rows = snap.prepare('SELECT txt FROM facts ORDER BY id').all().map(x => x.txt); snap.close()
    assert.deepEqual(rows, ['已落盘', '还在WAL里没checkpoint'])
    writer.close(); writer = null
    assert.equal(fs.existsSync(path.join(dest, '.memory-backup.lock')), false)
    // 同一秒内第二次备份自动换名，不覆盖
    const r2 = await runBackup({ config, now })
    assert.equal(r2.ok, true, JSON.stringify(r2)); assert.equal(path.basename(r2.backupDir), '2026-12-28_040005-2')
  } finally { try { writer?.close() } catch { /* ignore */ } cleanup(d) }
})

test('并发锁：已有备份在跑（新锁）返回 busy；超过 6 小时的陈旧锁可回收', async () => {
  const d = dir()
  try {
    const src = path.join(d, 'src'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.txt'), 'a')
    const dest = path.join(d, 'out'); fs.mkdirSync(dest)
    const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
    const lock = path.join(dest, '.memory-backup.lock'); fs.writeFileSync(lock, '{"pid":1}')
    const r1 = await runBackup({ config })
    assert.equal(r1.ok, false); assert.equal(r1.busy, true); assert.equal(r1.reason, 'another-backup-running')
    assert.equal(fs.existsSync(lock), true) // 不是我们的锁，不删
    const old = new Date(Date.now() - 7 * 3600 * 1000); fs.utimesSync(lock, old, old)
    const r2 = await runBackup({ config })
    assert.equal(r2.ok, true); assert.equal(fs.existsSync(lock), false)
  } finally { cleanup(d) }
})

test('保留策略：keepDays>0 只清理超过天数的日期备份目录，不碰手动目录；0=永不清理', async () => {
  const d = dir()
  try {
    const src = path.join(d, 'src'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.json'), '{"a":1}')
    const dest = path.join(d, 'out'); fs.mkdirSync(path.join(dest, '2020-01-01_040000'), { recursive: true }); fs.mkdirSync(path.join(dest, 'manual-note'), { recursive: true })
    fs.writeFileSync(path.join(dest, 'manual-note', 'keep.txt'), 'keep')
    const now = new Date(2026, 11, 28, 4, 0, 0)
    const config = { time: '04:00', destination: dest, keepDays: 7, sources: [{ path: src, as: 'src' }] }
    const r = await runBackup({ config, now })
    assert.equal(r.ok, true)
    assert.deepEqual(r.pruned, ['2020-01-01_040000'])
    assert.equal(fs.existsSync(path.join(dest, '2020-01-01_040000')), false)
    assert.equal(fs.existsSync(path.join(dest, 'manual-note', 'keep.txt')), true)
    assert.equal(fs.existsSync(r.backupDir), true)
    // keepDays=0：旧目录保留
    fs.mkdirSync(path.join(dest, '2019-01-01_040000'), { recursive: true })
    const r2 = await runBackup({ config: { ...config, keepDays: 0 }, now: new Date(2026, 11, 29, 4, 0, 0) })
    assert.equal(r2.ok, true); assert.deepEqual(r2.pruned, []); assert.equal(fs.existsSync(path.join(dest, '2019-01-01_040000')), true)
  } finally { cleanup(d) }
})

test('保留最近 N 天（自然日）：含今天的 N 天保留，更早的日期备份直接删；手动目录不动；keepDays=1 只留今天', () => {
  const d = dir()
  try {
    const dirs = ['2026-12-20_235959', '2026-12-21_040000', '2026-12-21_235959-2', '2026-12-22_000000', '2026-12-22_040000-2', '2026-12-27_235959', '2026-12-28_000000', 'manual-note']
    for (const name of dirs) { fs.mkdirSync(path.join(d, name), { recursive: true }); fs.writeFileSync(path.join(d, name, 'manifest.json'), '{}') }
    const now = new Date(2026, 11, 28, 4, 0, 0) // 2026-12-28 04:00
    const removed = pruneMemoryBackups({ destination: d, keepDays: 7, now })
    assert.deepEqual(removed.sort(), ['2026-12-20_235959', '2026-12-21_040000', '2026-12-21_235959-2'])
    for (const kept of ['2026-12-22_000000', '2026-12-22_040000-2', '2026-12-27_235959', '2026-12-28_000000', 'manual-note']) assert.equal(fs.existsSync(path.join(d, kept)), true, kept)
    // keepDays=1 只保留今天（2026-12-28）的备份
    const removed2 = pruneMemoryBackups({ destination: d, keepDays: 1, now })
    assert.deepEqual(removed2.sort(), ['2026-12-22_000000', '2026-12-22_040000-2', '2026-12-27_235959'])
    assert.equal(fs.existsSync(path.join(d, '2026-12-28_000000')), true)
    assert.equal(fs.existsSync(path.join(d, 'manual-note')), true)
    // 非法/0 天不删任何东西；目录不存在不抛错
    assert.deepEqual(pruneMemoryBackups({ destination: d, keepDays: 0, now }), [])
    assert.deepEqual(pruneMemoryBackups({ destination: path.join(d, 'nope'), keepDays: 7, now }), [])
    assert.equal(fs.existsSync(path.join(d, '2026-12-28_000000')), true)
  } finally { cleanup(d) }
})

test('同秒超过 9 次备份：后缀按数值排序，latestBackupSummary 指向 -10 而不是 -9', async () => {
  const d = dir()
  try {
    const src = path.join(d, 'src'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.txt'), 'a')
    const dest = path.join(d, 'out')
    const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
    const now = new Date(2026, 11, 28, 4, 0, 5)
    const stamp = formatBackupStamp(now)
    for (let i = 1; i <= 10; i++) {
      const r = await runBackup({ config, now })
      assert.equal(r.ok, true, JSON.stringify(r))
      assert.equal(path.basename(r.backupDir), i === 1 ? stamp : `${stamp}-${i}`)
    }
    assert.equal(latestBackupSummary({ destination: dest }).name, `${stamp}-10`)
  } finally { cleanup(d) }
})

test('错误恢复：mkdtemp 不复用残留暂存目录；超过陈旧阈值的 .staging-* 会被回收', async () => {
  const d = dir()
  try {
    const src = path.join(d, 'src'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.txt'), 'a')
    const dest = path.join(d, 'out'); fs.mkdirSync(dest)
    const now = new Date(2026, 11, 28, 6, 0, 0)
    const stale = path.join(dest, `.staging-${formatBackupStamp(now)}-${process.pid}`)
    fs.mkdirSync(path.join(stale, 'files', 'stale-dir'), { recursive: true })
    fs.writeFileSync(path.join(stale, 'files', 'stale-dir', 'ghost.txt'), 'should never commit')
    const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
    const r = await runBackup({ config, now })
    assert.equal(r.ok, true)
    assert.equal(fs.existsSync(path.join(r.backupDir, 'files', 'stale-dir', 'ghost.txt')), false)
    assert.deepEqual(r.cleanedStaging, [])
    const old = new Date(Date.now() - 7 * 3600 * 1000)
    fs.utimesSync(stale, old, old)
    assert.deepEqual(pruneStaleBackupStaging({ destination: dest }), [path.basename(stale)])
    assert.equal(fs.existsSync(stale), false)
  } finally { cleanup(d) }
})

test('锁释放所有权：旧备份不能删除继任所有者锁，自己的锁可释放', () => {
  const d = dir()
  try {
    const lock = path.join(d, '.memory-backup.lock')
    fs.writeFileSync(lock, JSON.stringify({ token: 'owner-a' }))
    assert.equal(releaseMemoryBackupLock({ lockFile: lock, token: 'owner-b' }), false)
    assert.equal(fs.existsSync(lock), true)
    assert.equal(releaseMemoryBackupLock({ lockFile: lock, token: 'owner-a' }), true)
    assert.equal(fs.existsSync(lock), false)
  } finally { cleanup(d) }
})

test('提交失败诊断：记录 phase/errorCode，清理暂存并仅释放自己的锁', async () => {
  const d = dir()
  const originalRename = fs.renameSync
  try {
    const src = path.join(d, 'src'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.txt'), 'a')
    const dest = path.join(d, 'out')
    const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
    fs.renameSync = () => { throw Object.assign(new Error('injected rename failure'), { code: 'EPERM' }) }
    const r = await runBackup({ config })
    assert.equal(r.ok, false)
    assert.equal(r.phase, 'commit')
    assert.equal(r.errorCode, 'EPERM')
    assert.match(r.error, /injected rename failure/)
    assert.equal(fs.existsSync(path.join(dest, '.memory-backup.lock')), false)
    assert.equal(fs.readdirSync(dest).some(name => name.startsWith('.staging-')), false)
  } finally { fs.renameSync = originalRename; cleanup(d) }
})

test('提交目录重命名瞬时 EPERM：有界重试后备份成功并清理锁', async () => {
  const d = dir()
  const originalRename = fs.renameSync
  try {
    const src = path.join(d, 'src'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.txt'), 'a')
    const dest = path.join(d, 'out')
    const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
    let calls = 0
    fs.renameSync = (...args) => {
      calls++
      if (calls === 1) throw Object.assign(new Error('injected transient rename failure'), { code: 'EPERM' })
      return originalRename(...args)
    }
    const r = await runBackup({ config })
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(calls >= 2, true)
    assert.equal(fs.existsSync(path.join(dest, '.memory-backup.lock')), false)
    assert.equal(fs.readdirSync(dest).some(name => name.startsWith('.staging-')), false)
  } finally { fs.renameSync = originalRename; cleanup(d) }
})

test('锁 token 写入失败：清理本次创建的锁，随后正常备份可以重试成功', async () => {
  const d = dir()
  const originalWriteSync = fs.writeSync
  try {
    const src = path.join(d, 'src'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.txt'), 'a')
    const dest = path.join(d, 'out')
    const lock = path.join(dest, '.memory-backup.lock')
    const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
    let injected = false
    fs.writeSync = (...args) => {
      if (!injected) {
        injected = true
        throw Object.assign(new Error('injected lock token write failure'), { code: 'EIO' })
      }
      return originalWriteSync(...args)
    }
    const first = await runBackup({ config })
    fs.writeSync = originalWriteSync
    assert.equal(first.ok, false)
    assert.equal(first.phase, 'lock')
    assert.equal(first.errorCode, 'EIO')
    assert.equal(fs.existsSync(lock), false)
    const retry = await runBackup({ config })
    assert.equal(retry.ok, true, JSON.stringify(retry))
    assert.equal(fs.existsSync(lock), false)
  } finally { fs.writeSync = originalWriteSync; cleanup(d) }
})

test('锁 token 部分写入失败：仍按本次创建事实回收半写锁', async () => {
  const d = dir()
  const originalWriteSync = fs.writeSync
  try {
    const src = path.join(d, 'src'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.txt'), 'a')
    const dest = path.join(d, 'out')
    const lock = path.join(dest, '.memory-backup.lock')
    const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
    let injected = false
    fs.writeSync = (fd, data, ...rest) => {
      if (!injected && String(data).includes('"token"')) {
        injected = true
        originalWriteSync(fd, String(data).slice(0, 12))
        throw Object.assign(new Error('injected partial lock token write failure'), { code: 'EIO' })
      }
      return originalWriteSync(fd, data, ...rest)
    }
    const first = await runBackup({ config })
    fs.writeSync = originalWriteSync
    assert.equal(first.ok, false)
    assert.equal(first.phase, 'lock')
    assert.equal(first.errorCode, 'EIO')
    assert.equal(fs.existsSync(lock), false)
    const retry = await runBackup({ config })
    assert.equal(retry.ok, true, JSON.stringify(retry))
    assert.equal(fs.existsSync(lock), false)
  } finally { fs.writeSync = originalWriteSync; cleanup(d) }
})

test('失败清理不得删除继任所有者锁：token 写入失败时锁已被继任锁替换', async () => {
  const d = dir()
  const originalWriteSync = fs.writeSync
  try {
    const src = path.join(d, 'src'); fs.mkdirSync(src); fs.writeFileSync(path.join(src, 'a.txt'), 'a')
    const dest = path.join(d, 'out')
    const lock = path.join(dest, '.memory-backup.lock')
    const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
    let injected = false
    fs.writeSync = (fd, data, ...rest) => {
      if (!injected) {
        injected = true
        fs.writeFileSync(lock, JSON.stringify({ pid: 999999, token: 'successor-token' }))
        throw Object.assign(new Error('injected lock token write failure after replacement'), { code: 'EIO' })
      }
      return originalWriteSync(fd, data, ...rest)
    }
    const failed = await runBackup({ config })
    fs.writeSync = originalWriteSync
    assert.equal(failed.ok, false)
    assert.equal(failed.phase, 'lock')
    assert.equal(failed.errorCode, 'EIO')
    assert.equal(fs.existsSync(lock), true)
    assert.equal(JSON.parse(fs.readFileSync(lock, 'utf8')).token, 'successor-token')
  } finally { fs.writeSync = originalWriteSync; cleanup(d) }
})

test('计划任务 wrapper：带引号调用 node/脚本/配置并把输出追加到日志', () => {
  const w = buildWrapperContent({ scriptPath: 'C:\\a b\\memory-backup.mjs', configPath: 'D:\\data\\config.json', logFile: 'D:\\data\\logs\\backup.log' })
  assert.match(w, /chcp 65001/)
  assert.match(w, /memory-backup\.mjs" --config "D:\\data\\config\.json" >> "D:\\data\\logs\\backup\.log" 2>&1/)
  assert.match(w, /if not exist "D:\\data\\logs" mkdir/)
})
