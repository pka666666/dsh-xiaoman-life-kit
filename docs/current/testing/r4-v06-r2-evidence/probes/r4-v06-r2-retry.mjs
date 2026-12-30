// R4-V06-R2 independent retry / Windows EPERM / existing-target protection probes.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r4-v06-r2-retry.mjs <stage-root> [label]')
const label = process.argv[3] || path.basename(stage)
const pkg = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life')
const backup = await import(pathToFileURL(path.join(pkg, 'lib', 'memory-files-backup.mjs')).href)

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r2-retry-'))
let seq = 0
const mksrc = (name, content = 'r4v06r2 source content') => {
  const d = path.join(root, `${++seq}-${name}`); fs.mkdirSync(d, { recursive: true })
  if (content !== null) fs.writeFileSync(path.join(d, 'data.txt'), content)
  return d
}
const mkdest = name => path.join(root, `${++seq}-${name}`)
const configFor = (src, dest) => ({ time: '04:00', destination: dest, sources: [{ path: src, as: 'src' }] })
const leftovers = dest => fs.readdirSync(dest).filter(n => n === '.memory-backup.lock' || n.startsWith('.staging-')).sort()
const verifyManifest = backupDir => {
  const m = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'))
  let ok = m.status === 'ok' && m.totals.errors === 0 && m.files.length > 0
  for (const f of m.files) {
    const p = path.join(backupDir, f.path)
    const data = fs.readFileSync(p)
    const sha = crypto.createHash('sha256').update(data).digest('hex')
    if (sha !== f.sha256 || data.length !== f.bytes) ok = false
  }
  return ok
}
const results = []
const record = (id, ok, detail) => {
  results.push({ id, ok: Boolean(ok), detail })
  console.log(JSON.stringify({ label, id, ok: Boolean(ok), detail }))
}

const fixedNow = new Date(2026, 11, 30, 10, 20, 30)
const fixedStamp = '2026-12-30_102030'

// R-R2-01 first two renames EPERM, third succeeds: bounded retry succeeds and manifest verifies.
try {
  const src = mksrc('retry-2', 'R4V06R2 retry two EPERM payload')
  const dest = mkdest('retry-2-out')
  const config = configFor(src, dest)
  const originalRename = fs.renameSync
  let calls = 0
  fs.renameSync = (...args) => {
    calls++
    if (calls <= 2) throw Object.assign(new Error('injected transient EPERM'), { code: 'EPERM' })
    return originalRename(...args)
  }
  let r
  try { r = await backup.runBackup({ config, now: fixedNow }) } finally { fs.renameSync = originalRename }
  const good = r.ok === true && calls === 3 && verifyManifest(r.backupDir) && leftovers(dest).length === 0
  record('R-R2-01 two EPERM then success retries boundedly and commits', good, { ok: r.ok, calls, phase: r.phase, errorCode: r.errorCode, items: r.backupDir ? fs.readdirSync(dest) : [] })
} catch (e) { record('R-R2-01 two EPERM then success retries boundedly and commits', false, { error: String(e?.stack || e) }) }

// R-R2-02 mixed EBUSY/EACCES then success.
try {
  const src = mksrc('retry-mixed', 'R4V06R2 retry mixed codes payload')
  const dest = mkdest('retry-mixed-out')
  const config = configFor(src, dest)
  const originalRename = fs.renameSync
  let calls = 0
  const codes = ['EBUSY', 'EACCES']
  fs.renameSync = (...args) => {
    calls++
    if (calls <= 2) throw Object.assign(new Error('injected transient ' + codes[calls - 1]), { code: codes[calls - 1] })
    return originalRename(...args)
  }
  let r
  try { r = await backup.runBackup({ config, now: fixedNow }) } finally { fs.renameSync = originalRename }
  const good = r.ok === true && calls === 3 && verifyManifest(r.backupDir) && leftovers(dest).length === 0
  record('R-R2-02 mixed EBUSY/EACCES then success retries boundedly', good, { ok: r.ok, calls, phase: r.phase, errorCode: r.errorCode })
} catch (e) { record('R-R2-02 mixed EBUSY/EACCES then success retries boundedly', false, { error: String(e?.stack || e) }) }

// R-R2-03 always EPERM: exactly 6 attempts, bounded elapsed, clean rollback, no final dir.
try {
  const src = mksrc('retry-always', 'R4V06R2 retry always EPERM payload')
  const dest = mkdest('retry-always-out')
  const config = configFor(src, dest)
  const originalRename = fs.renameSync
  let calls = 0
  fs.renameSync = (...args) => {
    calls++
    throw Object.assign(new Error('injected persistent EPERM'), { code: 'EPERM' })
  }
  const started = Date.now()
  let r
  try { r = await backup.runBackup({ config, now: fixedNow }) } finally { fs.renameSync = originalRename }
  const elapsed = Date.now() - started
  const entries = fs.existsSync(dest) ? fs.readdirSync(dest) : []
  const dirs = entries.filter(n => backup.BACKUP_DIR_RE.test(n))
  const ok = r.ok === false && r.phase === 'commit' && r.errorCode === 'EPERM' && calls === 6 && elapsed >= 250 && elapsed < 2500 && dirs.length === 0 && leftovers(dest).length === 0
  record('R-R2-03 persistent EPERM bounded at six attempts with clean rollback', ok, { ok: r.ok, phase: r.phase, errorCode: r.errorCode, calls, elapsedMs: elapsed, entries })
} catch (e) { record('R-R2-03 persistent EPERM bounded at six attempts with clean rollback', false, { error: String(e?.stack || e) }) }

// R-R2-04 non-retryable ENOSPC fails immediately, cleans staging/lock.
try {
  const src = mksrc('retry-nospc', 'R4V06R2 non-retryable payload')
  const dest = mkdest('retry-nospc-out')
  const config = configFor(src, dest)
  const originalRename = fs.renameSync
  let calls = 0
  fs.renameSync = (...args) => {
    calls++
    throw Object.assign(new Error('injected ENOSPC'), { code: 'ENOSPC' })
  }
  let r
  try { r = await backup.runBackup({ config, now: fixedNow }) } finally { fs.renameSync = originalRename }
  const ok = r.ok === false && r.phase === 'commit' && r.errorCode === 'ENOSPC' && calls === 1 && leftovers(dest).length === 0
  record('R-R2-04 non-retryable ENOSPC fails immediately and cleans up', ok, { ok: r.ok, phase: r.phase, errorCode: r.errorCode, calls, leftovers: leftovers(dest) })
} catch (e) { record('R-R2-04 non-retryable ENOSPC fails immediately and cleans up', false, { error: String(e?.stack || e) }) }

// R-R2-05 target exists when first rename fails (valid backup dir): must not retry or overwrite it.
try {
  const src = mksrc('retry-target-exists', 'R4V06R2 target exists payload')
  const dest = mkdest('retry-target-exists-out')
  const config = configFor(src, dest)
  const target = path.join(dest, fixedStamp)
  const originalRename = fs.renameSync
  let calls = 0
  fs.renameSync = (...args) => {
    calls++
    fs.mkdirSync(target, { recursive: true })
    fs.writeFileSync(path.join(target, 'manifest.json'), '{"sentinel":"existing-legal-backup"}\n')
    fs.writeFileSync(path.join(target, 'keep.txt'), 'KEEP-UNTOUCHED')
    throw Object.assign(new Error('injected EPERM with existing target'), { code: 'EPERM' })
  }
  let r
  try { r = await backup.runBackup({ config, now: fixedNow }) } finally { fs.renameSync = originalRename }
  const sentinelIntact = fs.readFileSync(path.join(target, 'keep.txt'), 'utf8') === 'KEEP-UNTOUCHED' &&
    fs.readFileSync(path.join(target, 'manifest.json'), 'utf8') === '{"sentinel":"existing-legal-backup"}\n'
  const targetEntries = fs.readdirSync(target).sort()
  const ok = r.ok === false && r.phase === 'commit' && r.errorCode === 'EPERM' && calls === 1 && sentinelIntact &&
    JSON.stringify(targetEntries) === JSON.stringify(['keep.txt', 'manifest.json']) && leftovers(dest).length === 0
  record('R-R2-05 retry refuses to overwrite existing legal backup target on failure', ok, { ok: r.ok, phase: r.phase, errorCode: r.errorCode, calls, sentinelIntact, targetEntries })
} catch (e) { record('R-R2-05 retry refuses to overwrite existing legal backup target on failure', false, { error: String(e?.stack || e) }) }

// R-R2-06 race: target directory appears during bounded retry sleep; real Windows rename must not clobber it.
try {
  const src = mksrc('retry-race-target', 'R4V06R2 race target payload')
  const dest = mkdest('retry-race-target-out')
  const config = configFor(src, dest)
  const target = path.join(dest, fixedStamp)
  const originalRename = fs.renameSync
  let calls = 0
  let scheduled = false
  fs.renameSync = (...args) => {
    calls++
    if (!scheduled) {
      scheduled = true
      setTimeout(() => {
        try {
          fs.mkdirSync(target, { recursive: true })
          fs.writeFileSync(path.join(target, 'manifest.json'), '{"sentinel":"race-created-existing-backup"}\n')
          fs.writeFileSync(path.join(target, 'keep.txt'), 'RACE-KEEP-UNTOUCHED')
        } catch {}
      }, 5)
      throw Object.assign(new Error('injected EPERM before race target appears'), { code: 'EPERM' })
    }
    return originalRename(...args)
  }
  let r
  try { r = await backup.runBackup({ config, now: fixedNow }) } finally { fs.renameSync = originalRename }
  const sentinelIntact = fs.existsSync(path.join(target, 'keep.txt')) && fs.readFileSync(path.join(target, 'keep.txt'), 'utf8') === 'RACE-KEEP-UNTOUCHED' &&
    fs.readFileSync(path.join(target, 'manifest.json'), 'utf8') === '{"sentinel":"race-created-existing-backup"}\n'
  const targetEntries = fs.existsSync(target) ? fs.readdirSync(target).sort() : []
  const ok = r.ok === false && r.phase === 'commit' && calls === 2 && sentinelIntact &&
    JSON.stringify(targetEntries) === JSON.stringify(['keep.txt', 'manifest.json']) && leftovers(dest).length === 0
  record('R-R2-06 race-created existing target during retry is not overwritten by real rename', ok, { ok: r.ok, phase: r.phase, errorCode: r.errorCode, calls, sentinelIntact, targetEntries })
} catch (e) { record('R-R2-06 race-created existing target during retry is not overwritten by real rename', false, { error: String(e?.stack || e) }) }

// R-R2-07 same-second existing legal backup is preserved; second backup gets -2 suffix and first is byte-identical.
try {
  const src1 = mksrc('same-second-a', 'R4V06R2 first backup payload')
  const src2 = mksrc('same-second-b', 'R4V06R2 second backup payload')
  const dest = mkdest('same-second-out')
  const r1 = await backup.runBackup({ config: configFor(src1, dest), now: fixedNow })
  const firstDir = r1.backupDir
  const hashTree = dir => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).sort().filter(n => fs.statSync(path.join(dir, n)).isFile()).map(n => [n, crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, n))).digest('hex')]))
  const before = hashTree(firstDir)
  const r2 = await backup.runBackup({ config: configFor(src2, dest), now: fixedNow })
  const after = hashTree(firstDir)
  const ok = r1.ok === true && r2.ok === true && path.basename(firstDir) === fixedStamp &&
    path.basename(r2.backupDir) === fixedStamp + '-2' && JSON.stringify(before) === JSON.stringify(after) && verifyManifest(r2.backupDir) && leftovers(dest).length === 0
  record('R-R2-07 same-second second run preserves first legal backup unchanged', ok, { first: path.basename(firstDir), second: r2.backupDir ? path.basename(r2.backupDir) : null, firstUnchanged: JSON.stringify(before) === JSON.stringify(after), secondManifestOk: r2.ok ? verifyManifest(r2.backupDir) : false })
} catch (e) { record('R-R2-07 same-second second run preserves first legal backup unchanged', false, { error: String(e?.stack || e) }) }

// R-R2-08 hashFile waits for close including empty file and moderately large binary; repeated 20 runs no residue.
try {
  const src = mksrc('hash-close', null)
  fs.writeFileSync(path.join(src, 'empty.bin'), Buffer.alloc(0))
  fs.writeFileSync(path.join(src, 'large.bin'), crypto.randomBytes(512 * 1024))
  const dest = mkdest('hash-close-out')
  let allOk = true, count = 0
  for (let i = 0; i < 20; i++) {
    const r = await backup.runBackup({ config: configFor(src, dest) })
    if (!r.ok || !verifyManifest(r.backupDir)) { allOk = false; break }
    count++
  }
  const entries = fs.readdirSync(dest)
  const ok = allOk && count === 20 && entries.length === 20 && leftovers(dest).length === 0
  record('R-R2-08 hashFile close handling: empty+512KiB files verified over 20 runs', ok, { count, entries: entries.length, leftovers: leftovers(dest) })
} catch (e) { record('R-R2-08 hashFile close handling: empty+512KiB files verified over 20 runs', false, { error: String(e?.stack || e) }) }

fs.rmSync(root, { recursive: true, force: true })
const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ label, summary: { total: results.length, passed: results.length - failed.length, failed: failed.length, failedIds: failed.map(f => f.id) } }))
process.exitCode = failed.length ? 1 : 0
