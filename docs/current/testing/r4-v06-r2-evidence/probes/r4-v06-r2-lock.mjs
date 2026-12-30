// R4-V06-R2 independent backup-lock / ownership / successor probes.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r4-v06-r2-lock.mjs <stage-root> [label]')
const label = process.argv[3] || path.basename(stage)
const pkg = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life')
const backup = await import(pathToFileURL(path.join(pkg, 'lib', 'memory-files-backup.mjs')).href)

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r2-lock-'))
const src = path.join(root, 'src')
fs.mkdirSync(src, { recursive: true })
fs.writeFileSync(path.join(src, 'memory.json'), JSON.stringify({ note: 'r4v06r2 isolated fixture' }))
const big = path.join(src, 'block.bin')
fs.writeFileSync(big, Buffer.alloc(256 * 1024, 7))
let seq = 0
const mkdest = name => path.join(root, `${++seq}-${name}`)
const leftover = dest => fs.readdirSync(dest).filter(n => n === '.memory-backup.lock' || n.startsWith('.staging-')).sort()
const results = []
const record = (id, ok, detail) => {
  results.push({ id, ok: Boolean(ok), detail })
  console.log(JSON.stringify({ label, id, ok: Boolean(ok), detail }))
}

// L-R2-01 zero-byte token write failure releases own lock and retry succeeds.
try {
  const dest = mkdest('zero-write-fail')
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
  const originalWriteSync = fs.writeSync
  let injected = false
  fs.writeSync = (...args) => {
    if (!injected) { injected = true; throw Object.assign(new Error('injected zero-byte lock write failure'), { code: 'EIO' }) }
    return originalWriteSync(...args)
  }
  let r1, r2
  try {
    r1 = await backup.runBackup({ config })
    fs.writeSync = originalWriteSync
    r2 = await backup.runBackup({ config })
  } finally { fs.writeSync = originalWriteSync }
  const ok = r1.ok === false && r1.phase === 'lock' && r1.errorCode === 'EIO' && leftover(dest).length === 0 && r2.ok === true
  record('L-R2-01 zero-byte token write EIO cleans own lock and retry succeeds', ok, { first: r1, afterFirst: leftover(dest), retryOk: r2.ok, retryReason: r2.reason })
} catch (e) { record('L-R2-01 zero-byte token write EIO cleans own lock and retry succeeds', false, { error: String(e?.stack || e) }) }

// L-R2-02 partial token write (bytes written then EIO) cleans own lock and retry succeeds.
try {
  const dest = mkdest('partial-write-fail')
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
  const originalWriteSync = fs.writeSync
  let injected = false
  fs.writeSync = (fd, data, ...rest) => {
    if (!injected) {
      injected = true
      originalWriteSync(fd, String(data).slice(0, 11))
      throw Object.assign(new Error('injected partial lock token write failure'), { code: 'EIO' })
    }
    return originalWriteSync(fd, data, ...rest)
  }
  let r1, r2, lockPartial = null
  try {
    r1 = await backup.runBackup({ config })
    const lockPath = path.join(dest, '.memory-backup.lock')
    lockPartial = fs.existsSync(lockPath) ? fs.readFileSync(lockPath, 'utf8') : null
    fs.writeSync = originalWriteSync
    r2 = await backup.runBackup({ config })
  } finally { fs.writeSync = originalWriteSync }
  const ok = r1.ok === false && r1.phase === 'lock' && r1.errorCode === 'EIO' && leftover(dest).length === 0 && r2.ok === true
  record('L-R2-02 partial token write EIO cleans own lock and retry succeeds', ok, { first: r1, afterFirst: leftover(dest), retryOk: r2.ok })
} catch (e) { record('L-R2-02 partial token write EIO cleans own lock and retry succeeds', false, { error: String(e?.stack || e) }) }

// L-R2-03 direct releaseMemoryBackupLock ownership cases.
try {
  const base = mkdest('direct-release')
  fs.mkdirSync(base, { recursive: true })
  const mk = (name, content) => {
    const file = path.join(base, name)
    const fd = fs.openSync(file, 'wx'); const st = fs.fstatSync(fd)
    if (content !== null) fs.writeSync(fd, content, null, 'utf8')
    fs.closeSync(fd)
    return { file, st }
  }
  const cases = {}
  const a = mk('match.lock', JSON.stringify({ token: 'own-token' }))
  cases.match = backup.releaseMemoryBackupLock({ lockFile: a.file, token: 'own-token', created: true, createdStat: a.st }) === true && !fs.existsSync(a.file)
  const b = mk('successor.lock', JSON.stringify({ token: 'successor-token' }))
  cases.successorToken = backup.releaseMemoryBackupLock({ lockFile: b.file, token: 'own-token', created: true, createdStat: b.st }) === false && fs.existsSync(b.file)
  const c = mk('foreign-empty.lock', '')
  cases.foreignEmpty = backup.releaseMemoryBackupLock({ lockFile: c.file, token: 'own-token', created: false, createdStat: null }) === false && fs.existsSync(c.file)
  const d = mk('own-empty.lock', '')
  cases.ownEmpty = backup.releaseMemoryBackupLock({ lockFile: d.file, token: 'own-token', created: true, createdStat: d.st }) === true && !fs.existsSync(d.file)
  const e = mk('own-partial.lock', '{"pid":1')
  cases.ownPartial = backup.releaseMemoryBackupLock({ lockFile: e.file, token: 'own-token', created: true, createdStat: e.st }) === true && !fs.existsSync(e.file)
  const f = mk('own-replaced.lock', '')
  fs.unlinkSync(f.file)
  const f2 = mk('own-replaced.lock', '{"partial-successor"')
  cases.replacedInode = backup.releaseMemoryBackupLock({ lockFile: f.file, token: 'own-token', created: true, createdStat: f.st }) === false && fs.existsSync(f.file) && fs.readFileSync(f.file, 'utf8') === '{"partial-successor"'
  const g = mk('empty-token.lock', JSON.stringify({ token: '' }))
  cases.emptyToken = backup.releaseMemoryBackupLock({ lockFile: g.file, token: '', created: true, createdStat: g.st }) === false && fs.existsSync(g.file)
  const ok = Object.values(cases).every(Boolean)
  record('L-R2-03 releaseMemoryBackupLock token and file-identity ownership cases', ok, cases)
} catch (e) { record('L-R2-03 releaseMemoryBackupLock token and file-identity ownership cases', false, { error: String(e?.stack || e) }) }

// L-R2-04 token write failure where successor replaced the lock path with a new complete lock file.
try {
  const dest = mkdest('token-fail-successor-newfile')
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
  const lockPath = path.join(dest, '.memory-backup.lock')
  const originalWriteSync = fs.writeSync
  let replaced = false
  fs.writeSync = (fd, data, ...rest) => {
    if (!replaced) {
      replaced = true
      try { fs.unlinkSync(lockPath) } catch {}
      const sfd = fs.openSync(lockPath, 'wx')
      fs.writeSync(sfd, JSON.stringify({ pid: 999999, token: 'successor-complete-token' }))
      fs.closeSync(sfd)
      throw Object.assign(new Error('injected token write failure after successor replaced lock'), { code: 'EIO' })
    }
    return originalWriteSync(fd, data, ...rest)
  }
  let r
  try { r = await backup.runBackup({ config }) } finally { fs.writeSync = originalWriteSync }
  const kept = fs.existsSync(lockPath) && JSON.parse(fs.readFileSync(lockPath, 'utf8')).token === 'successor-complete-token'
  const ok = r.ok === false && r.phase === 'lock' && r.errorCode === 'EIO' && kept
  record('L-R2-04 token write failure keeps successor complete lock (new inode)', ok, { result: r, kept })
} catch (e) { record('L-R2-04 token write failure keeps successor complete lock (new inode)', false, { error: String(e?.stack || e) }) }

// L-R2-05 manifest failure where successor replaced lock path with a new PARTIAL (unparseable) lock file.
try {
  const dest = mkdest('manifest-fail-successor-partial')
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
  const lockPath = path.join(dest, '.memory-backup.lock')
  const originalWriteFileSync = fs.writeFileSync
  let replaced = false
  fs.writeFileSync = (p, ...rest) => {
    if (!replaced && String(p).endsWith('manifest.json')) {
      replaced = true
      try { fs.unlinkSync(lockPath) } catch {}
      const sfd = fs.openSync(lockPath, 'wx')
      fs.writeSync(sfd, '{"partial-successor"')
      fs.closeSync(sfd)
      throw Object.assign(new Error('injected manifest failure after partial successor lock'), { code: 'EIO' })
    }
    return originalWriteFileSync(p, ...rest)
  }
  let r
  try { r = await backup.runBackup({ config }) } finally { fs.writeFileSync = originalWriteFileSync }
  const keptText = fs.existsSync(lockPath) ? fs.readFileSync(lockPath, 'utf8') : null
  const ok = r.ok === false && r.phase === 'manifest' && r.errorCode === 'EIO' && keptText === '{"partial-successor"'
  record('L-R2-05 failed call keeps successor partial lock file (different file identity)', ok, { result: r, keptText })
} catch (e) { record('L-R2-05 failed call keeps successor partial lock file (different file identity)', false, { error: String(e?.stack || e) }) }

// L-R2-06 pre-existing fresh empty/partial lock is busy and untouched; stale is recovered.
try {
  let allOk = true, detail = {}
  for (const [name, content] of [['empty', ''], ['partial', '{"pid":1']]) {
    const dest = mkdest('foreign-' + name)
    fs.mkdirSync(dest, { recursive: true })
    const lockPath = path.join(dest, '.memory-backup.lock')
    fs.writeFileSync(lockPath, content)
    const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
    const r1 = await backup.runBackup({ config })
    const untouched = fs.existsSync(lockPath) && fs.readFileSync(lockPath, 'utf8') === content
    const old = new Date(Date.now() - 7 * 3600 * 1000)
    fs.utimesSync(lockPath, old, old)
    const r2 = await backup.runBackup({ config })
    const ok = r1.ok === false && r1.busy === true && untouched && r2.ok === true && leftover(dest).length === 0
    detail[name] = { fresh: { ok: r1.ok, busy: r1.busy }, untouched, stale: { ok: r2.ok, reason: r2.reason }, leftovers: leftover(dest) }
    if (!ok) allOk = false
  }
  record('L-R2-06 fresh foreign empty/partial locks untouched; stale recovered', allOk, detail)
} catch (e) { record('L-R2-06 fresh foreign empty/partial locks untouched; stale recovered', false, { error: String(e?.stack || e) }) }

// L-R2-07 concurrent same-process calls: exactly one owns lock, others busy, single clean backup.
try {
  const dest = mkdest('concurrent-same-process')
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
  const results8 = await Promise.all(Array.from({ length: 8 }, () => backup.runBackup({ config })))
  const okCount = results8.filter(r => r.ok === true).length
  const busyCount = results8.filter(r => r.ok === false && r.busy === true).length
  const dirs = fs.readdirSync(dest, { withFileTypes: true }).filter(e => e.isDirectory() && backup.BACKUP_DIR_RE.test(e.name)).length
  const ok = okCount === 1 && busyCount === 7 && dirs === 1 && leftover(dest).length === 0
  record('L-R2-07 concurrent same-process backups: one winner, seven busy, clean', ok, { okCount, busyCount, dirs, leftovers: leftover(dest) })
} catch (e) { record('L-R2-07 concurrent same-process backups: one winner, seven busy, clean', false, { error: String(e?.stack || e) }) }

// L-R2-08 short write without throw: lock file stays half-written during run, cleanup must still remove own lock.
try {
  const dest = mkdest('short-write-no-throw')
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] }
  const originalWriteSync = fs.writeSync
  let shortened = false
  fs.writeSync = (fd, data, ...rest) => {
    if (!shortened) {
      shortened = true
      return originalWriteSync(fd, String(data).slice(0, 12))
    }
    return originalWriteSync(fd, data, ...rest)
  }
  let r
  try { r = await backup.runBackup({ config }) } finally { fs.writeSync = originalWriteSync }
  const leftovers = leftover(dest)
  const manifestOk = r.ok === true && fs.existsSync(path.join(r.backupDir, 'manifest.json'))
  const ok = r.ok === true && manifestOk && leftovers.length === 0
  record('L-R2-08 short token write without throw still cleans own half-written lock', ok, { result: { ok: r.ok, phase: r.phase, errorCode: r.errorCode, backupDir: r.backupDir }, leftovers })
} catch (e) { record('L-R2-08 short token write without throw still cleans own half-written lock', false, { error: String(e?.stack || e) }) }

fs.rmSync(root, { recursive: true, force: true })
const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ label, summary: { total: results.length, passed: results.length - failed.length, failed: failed.length, failedIds: failed.map(f => f.id) } }))
process.exitCode = failed.length ? 1 : 0
