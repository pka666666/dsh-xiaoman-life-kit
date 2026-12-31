// R4-V06 independent backup-lock / failure / same-second probes.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r4-v06-backup.mjs <stage-root> [label]')
const label = process.argv[3] || path.basename(stage)
const pkg = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life')
const backup = await import(pathToFileURL(path.join(pkg, 'lib', 'memory-files-backup.mjs')).href)

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06-backup-'))
const src = path.join(root, 'src')
fs.mkdirSync(src, { recursive: true })
fs.writeFileSync(path.join(src, 'memory.json'), JSON.stringify({ note: 'r4v06 isolated fixture' }))
fs.writeFileSync(path.join(src, 'nested.txt'), 'r4v06-nested')
let seq = 0
const mkdest = name => path.join(root, `${++seq}-${name}`)
const results = []
const record = (id, ok, detail) => {
  results.push({ id, ok: Boolean(ok), detail })
  console.log(JSON.stringify({ label, id, ok: Boolean(ok), detail }))
}
const leftover = dest => fs.readdirSync(dest).filter(n => n === '.memory-backup.lock' || n.startsWith('.staging-')).sort()

// B1: same-second naming with numeric suffix and latest summary.
try {
  const dest = mkdest('same-second')
  const now = new Date(2026, 11, 28, 4, 0, 5)
  const stamp = backup.formatBackupStamp(now)
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: '.dsh/bili-duty/life-memory' }] }
  let ok = true, detail = []
  for (let i = 1; i <= 12; i++) {
    const r = await backup.runBackup({ config, now })
    const expected = i === 1 ? stamp : `${stamp}-${i}`
    if (!r.ok || path.basename(r.backupDir || '') !== expected) { ok = false; detail.push({ i, r }) }
  }
  const latest = backup.latestBackupSummary({ destination: dest })
  if (latest?.name !== `${stamp}-12`) { ok = false; detail.push({ latest }) }
  if (leftover(dest).length) { ok = false; detail.push({ leftover: leftover(dest) }) }
  record('B1 same-second 12 backups unique, numeric latest, lock/staging clean', ok, { latest: latest?.name, leftovers: leftover(dest) })
} catch (e) { record('B1 same-second 12 backups unique, numeric latest, lock/staging clean', false, { error: String(e?.stack || e) }) }

// B2: same-second pressure (1000). This is only a local stress result, not a CI flake root cause.
try {
  const dest = mkdest('stress-1000')
  const now = new Date(2026, 11, 28, 6, 0, 0)
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: '.dsh/bili-duty/life-memory' }] }
  let failed = 0, sample = null
  const t0 = Date.now()
  for (let i = 1; i <= 1000; i++) {
    const r = await backup.runBackup({ config, now })
    if (!r.ok) { failed++; if (!sample) sample = { i, r } }
  }
  const dirs = fs.readdirSync(dest, { withFileTypes: true }).filter(e => e.isDirectory() && backup.BACKUP_DIR_RE.test(e.name)).length
  const ok = failed === 0 && dirs === 1000 && leftover(dest).length === 0
  record('B2 same-second stress 1000/1000, 1000 dirs, clean', ok, { failed, dirs, ms: Date.now() - t0, sample, leftovers: leftover(dest) })
} catch (e) { record('B2 same-second stress 1000/1000, 1000 dirs, clean', false, { error: String(e?.stack || e) }) }

// B3: through the real runBackup, a successor replacing the lock must survive our finally.
try {
  const dest = mkdest('lock-successor')
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: '.dsh/bili-duty/life-memory' }] }
  const originalCopy = fs.copyFileSync
  let replaced = false
  fs.copyFileSync = (...args) => {
    const r = originalCopy(...args)
    if (!replaced) {
      replaced = true
      fs.writeFileSync(path.join(dest, '.memory-backup.lock'), JSON.stringify({ token: 'successor-token', pid: 999999 }))
    }
    return r
  }
  let r
  try { r = await backup.runBackup({ config }) } finally { fs.copyFileSync = originalCopy }
  const lockPath = path.join(dest, '.memory-backup.lock')
  const lockText = fs.existsSync(lockPath) ? fs.readFileSync(lockPath, 'utf8') : null
  const ok = replaced && r.ok === true && lockText !== null && JSON.parse(lockText).token === 'successor-token'
  record('B3 runBackup failure/cleanup does not delete successor lock', ok, { replaced, backupOk: r.ok, lockText })
} catch (e) { record('B3 runBackup failure/cleanup does not delete successor lock', false, { error: String(e?.stack || e) }) }

// B4: rename EPERM at commit -> phase/errorCode + staging/lock cleanup.
try {
  const dest = mkdest('rename-eperm')
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: '.dsh/bili-duty/life-memory' }] }
  const originalRename = fs.renameSync
  fs.renameSync = () => { throw Object.assign(new Error('r4v06 injected rename failure'), { code: 'EPERM' }) }
  let r
  try { r = await backup.runBackup({ config }) } finally { fs.renameSync = originalRename }
  const ok = r.ok === false && r.phase === 'commit' && r.errorCode === 'EPERM' && leftover(dest).length === 0
  record('B4 commit EPERM reports phase/errorCode and cleans staging+lock', ok, { result: r, leftovers: leftover(dest) })
} catch (e) { record('B4 commit EPERM reports phase/errorCode and cleans staging+lock', false, { error: String(e?.stack || e) }) }

// B5: manifest write failure -> phase=manifest, cleanup.
try {
  const dest = mkdest('manifest-fail')
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: '.dsh/bili-duty/life-memory' }] }
  const originalWrite = fs.writeFileSync
  fs.writeFileSync = (p, ...rest) => {
    if (String(p).endsWith('manifest.json')) throw Object.assign(new Error('r4v06 injected manifest write failure'), { code: 'EIO' })
    return originalWrite(p, ...rest)
  }
  let r
  try { r = await backup.runBackup({ config }) } finally { fs.writeFileSync = originalWrite }
  const ok = r.ok === false && r.phase === 'manifest' && r.errorCode === 'EIO' && leftover(dest).length === 0
  record('B5 manifest write EIO reports phase/errorCode and cleans staging+lock', ok, { result: r, leftovers: leftover(dest) })
} catch (e) { record('B5 manifest write EIO reports phase/errorCode and cleans staging+lock', false, { error: String(e?.stack || e) }) }

// B6: staging creation failure -> phase=create-staging, cleanup of lock.
try {
  const dest = mkdest('staging-fail')
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: '.dsh/bili-duty/life-memory' }] }
  const originalMkdtemp = fs.mkdtempSync
  fs.mkdtempSync = () => { throw Object.assign(new Error('r4v06 injected mkdtemp failure'), { code: 'EACCES' }) }
  let r
  try { r = await backup.runBackup({ config }) } finally { fs.mkdtempSync = originalMkdtemp }
  const ok = r.ok === false && r.phase === 'create-staging' && r.errorCode === 'EACCES' && leftover(dest).length === 0
  record('B6 staging EACCES reports phase/errorCode and cleans lock', ok, { result: r, leftovers: leftover(dest) })
} catch (e) { record('B6 staging EACCES reports phase/errorCode and cleans lock', false, { error: String(e?.stack || e) }) }

// B7: failure while writing the lock token itself. The invocation created the lock,
// so it must still clean it up; otherwise every later backup is blocked as busy.
try {
  const dest = mkdest('lock-write-fail')
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: '.dsh/bili-duty/life-memory' }] }
  const originalWriteSync = fs.writeSync
  let injected = false
  fs.writeSync = (...args) => {
    if (!injected) { injected = true; throw Object.assign(new Error('r4v06 injected lock token write failure'), { code: 'EIO' }) }
    return originalWriteSync(...args)
  }
  let r1, r2
  try {
    r1 = await backup.runBackup({ config })
    fs.writeSync = originalWriteSync
    r2 = await backup.runBackup({ config })
  } finally { fs.writeSync = originalWriteSync }
  const after1 = leftover(dest)
  const ok = r1.ok === false && r1.phase === 'lock' && r1.errorCode === 'EIO' && after1.length === 0 && r2.ok === true
  record('B7 lock-token write failure still releases own lock and retry succeeds', ok, {
    first: r1, leftoversAfterFirst: after1, retryOk: r2.ok, retryReason: r2.reason, retryBusy: r2.busy,
  })
} catch (e) { record('B7 lock-token write failure still releases own lock and retry succeeds', false, { error: String(e?.stack || e) }) }

// B8: active foreign lock untouched; stale lock recovered. Uses real runBackup.
try {
  const dest = mkdest('foreign-stale')
  const lockPath = path.join(dest, '.memory-backup.lock')
  fs.mkdirSync(dest, { recursive: true })
  fs.writeFileSync(lockPath, JSON.stringify({ pid: 1, token: 'foreign-fresh' }))
  const config = { time: '04:00', destination: dest, sources: [{ path: src, as: '.dsh/bili-duty/life-memory' }] }
  const r1 = await backup.runBackup({ config })
  const freshUntouched = fs.existsSync(lockPath) && JSON.parse(fs.readFileSync(lockPath, 'utf8')).token === 'foreign-fresh'
  const old = new Date(Date.now() - 7 * 3600 * 1000)
  fs.utimesSync(lockPath, old, old)
  const r2 = await backup.runBackup({ config })
  const ok = r1.ok === false && r1.busy === true && freshUntouched && r2.ok === true && leftover(dest).length === 0
  record('B8 fresh foreign lock returns busy without deletion; stale lock recovers', ok, {
    fresh: { ok: r1.ok, busy: r1.busy }, freshUntouched, stale: { ok: r2.ok, reason: r2.reason }, leftovers: leftover(dest),
  })
} catch (e) { record('B8 fresh foreign lock returns busy without deletion; stale lock recovers', false, { error: String(e?.stack || e) }) }

fs.rmSync(root, { recursive: true, force: true })
const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ label, summary: { total: results.length, passed: results.length - failed.length, failed: failed.length, failedIds: failed.map(f => f.id) } }))
process.exitCode = failed.length ? 1 : 0
