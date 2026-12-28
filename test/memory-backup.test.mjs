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
const { runBackup, normalizeBackupConfig, formatBackupStamp, buildWrapperContent, BACKUP_DIR_RE, pruneMemoryBackups, isMemoryFilesBackupSuccessful } = mod
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-membak-'))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* ignore */ } }
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')

test('只有完整成功的备份才能推进每日成功状态', () => {
  assert.equal(isMemoryFilesBackupSuccessful({ ok: true, exitCode: 0, manifest: { status: 'ok' } }), true)
  assert.equal(isMemoryFilesBackupSuccessful({ ok: true, exitCode: 1, manifest: { status: 'completed_with_errors' } }), false)
  assert.equal(isMemoryFilesBackupSuccessful({ ok: true, manifest: { status: 'completed_with_errors' } }), false)
  assert.equal(isMemoryFilesBackupSuccessful({ ok: false, reason: 'no-files-backed-up' }), false)
})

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
    assert.equal(r2.ok, true); assert.equal(path.basename(r2.backupDir), '2026-12-28_040005-2')
  } finally { try { writer?.close() } catch { /* ignore */ } cleanup(d) }
})

test('目录枚举失败必须记录错误，不能把不完整备份标记为成功', async () => {
  const d = dir()
  const original = fs.readdirSync
  try {
    const src = path.join(d, 'src')
    const blocked = path.join(src, 'blocked')
    fs.mkdirSync(blocked, { recursive: true })
    fs.writeFileSync(path.join(src, 'visible.txt'), '可见文件')
    fs.writeFileSync(path.join(blocked, 'hidden.txt'), '无法枚举的文件')
    const dest = path.join(d, 'out')
    fs.readdirSync = function (target, ...args) {
      if (path.resolve(String(target)) === path.resolve(blocked)) {
        const error = new Error('access denied during directory enumeration')
        error.code = 'EACCES'
        throw error
      }
      return original.call(this, target, ...args)
    }
    const r = await runBackup({ config: { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }, now: new Date(2026, 11, 28, 4, 0, 0) })
    assert.equal(r.ok, true)
    assert.equal(r.exitCode, 1)
    assert.equal(r.manifest.status, 'completed_with_errors')
    assert.equal(r.manifest.errors.length, 1)
    assert.equal(r.manifest.errors[0].phase, 'walk')
    assert.equal(r.manifest.errors[0].source, blocked)
    assert.equal(fs.existsSync(path.join(r.backupDir, 'files', 'src', 'visible.txt')), true)
    assert.equal(fs.existsSync(path.join(r.backupDir, 'files', 'src', 'blocked', 'hidden.txt')), false)
  } finally {
    fs.readdirSync = original
    cleanup(d)
  }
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

test('计划任务 wrapper：带引号调用 node/脚本/配置并把输出追加到日志', () => {
  const w = buildWrapperContent({ scriptPath: 'C:\\a b\\memory-backup.mjs', configPath: 'D:\\data\\config.json', logFile: 'D:\\data\\logs\\backup.log' })
  assert.match(w, /chcp 65001/)
  assert.match(w, /memory-backup\.mjs" --config "D:\\data\\config\.json" >> "D:\\data\\logs\\backup\.log" 2>&1/)
  assert.match(w, /if not exist "D:\\data\\logs" mkdir/)
})
