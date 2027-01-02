// R4-V06-R8 independent acceptance probe (acceptor-authored, synthetic data only).
// Exercises the real export entry points and shared classification without
// modifying the candidate. Usage: node r4-v06-r8-independent-acceptance.mjs <stage-root> [label]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
const label = process.argv[3] || 'candidate'
if (!stage) throw new Error('usage: node r4-v06-r8-independent-acceptance.mjs <stage-root> [label]')
const lib = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life', 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const store = await import(pathToFileURL(path.join(lib, 'identity-memory-store.mjs')).href)
const memory = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)
const backupDir = await import(pathToFileURL(path.join(lib, 'backup-directory.mjs')).href)
const { createLongTermMemory } = memory

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r8-ind-'))
let seq = 0
const mkdir = name => { const d = path.join(root, `${++seq}-${name}`); fs.mkdirSync(d, { recursive: true }); return d }
const row = (id, text, extra = {}) => ({ id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [], ...extra })
const tomb = (id, text) => ({ ...row(id, text), deletedAt: '2026-12-29T00:00:00.000Z' })
const NAME = 'long-term-memory/dafeiyu.json'
const SESSION = 'long-term-memory/session-old.json'
const episodic = { version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }
const text = v => JSON.stringify(v, null, 2) + '\n'
const writeFile = (d, rel, content) => { const f = path.join(d, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof content === 'string' ? content : text(content)) }
const readIdentity = d => JSON.parse(fs.readFileSync(path.join(d, ...NAME.split('/')), 'utf8'))
const digest = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex')
const snap = d => { const out = {}; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) { const f = path.join(p, e.name), rel = path.relative(d, f).split(path.sep).join('/'); if (e.isDirectory()) { out[rel + '/'] = 'DIR'; walk(f) } else out[rel] = digest(fs.readFileSync(f)) } }; if (fs.existsSync(d)) walk(d); return out }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const leftovers = d => { const out = []; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else if (/\.tmp$|\.restore-|\.rollback-|\.bak$|\.partial$|\.dafeiyu-write-test-/.test(e.name)) out.push(path.relative(d, f)) } }; if (fs.existsSync(d)) walk(d); return out }
const tryCall = fn => { try { return { threw: false, value: fn() } } catch (e) { return { threw: true, error: String(e?.message || e) } } }
const tryAsync = async fn => { try { return { threw: false, value: await fn() } } catch (e) { return { threw: true, error: String(e?.message || e) } } }
const runtime = d => createLongTermMemory({ dataDir: d, agents: new Map(), getConfig: () => ({ mainSessionId: 'session-r4v06r8', dmOwnerUid: 'synthetic-owner' }), getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }), getSessionCapabilities: () => ({ persona: true, automaticMemory: true }), defineTool: s => s, logger: { warn() {}, info() {} } })
const policyDefault = { ...store.DEFAULT_MEMORY_POLICY }
const liveState = (memories = [row('live-1', '现有活体合法记忆')], deleted = []) => ({ version: 3, scope: 'dafeiyu-identity', policy: policyDefault, memories, traces: [], deleted, migration: { legacySessionFiles: [] }, pendingCandidates: [] })
const placeholder = { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] } }
const LEGIT = row('legit-cat', '我养了一只叫团子的猫，它怕打雷')
const LEGIT2 = row('legit-trip', '去年秋天去过一次青岛看海')
const LIVE = row('live-1', '现有活体合法记忆')
const LIVE2 = row('live-2', '另一条现有活体合法记忆')
const LEGACY_GONE = tomb('legacy-gone', '旧源里已删除的往事')
const legacySession = { version: 2, memories: [LEGIT, LEGIT2], traces: [], deleted: [LEGACY_GONE] }
const legacyFiles = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => ['long-term-memory/' + k, typeof v === 'string' ? v : text(v)]))

const seed = mkdir('seed'); writeFile(seed, NAME, liveState([])); writeFile(seed, 'life-memory/episodic.json', episodic)
const TEMPLATE = dataBackup.createLifeMemoryBackup(seed)
const bundleWith = files => { const f = { ...TEMPLATE.files, ...files }; return { ...TEMPLATE, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) } }

function ambiguousForms(suffix) {
  const base = { version: 3, scope: 'dafeiyu-identity', policy: policyDefault, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] }, pendingCandidates: [] }
  return {
    [`partial-policy-${suffix}`]: { ...base, policy: { baseHalfLifeDays: 30 } },
    [`extra-field-${suffix}`]: { ...base, extra: true },
    [`missing-migration-${suffix}`]: { version: 3, scope: 'dafeiyu-identity', policy: policyDefault, memories: [], traces: [], deleted: [], pendingCandidates: [] },
    [`missing-pending-${suffix}`]: { version: 3, scope: 'dafeiyu-identity', policy: policyDefault, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] } },
  }
}

const results = []
const record = (id, ok, detail) => { results.push({ id, ok: Boolean(ok) }); console.log(JSON.stringify({ label, id, ok: Boolean(ok), detail })) }
const pending = []
const T = (id, fn) => { try { const r = fn(); if (r && typeof r.then === 'function') pending.push(r.catch(e => record(id, false, { harnessError: String(e?.stack || e).slice(0, 900) }))) } catch (e) { record(id, false, { harnessError: String(e?.stack || e).slice(0, 900) }) } }
const explicit = e => /无法判定|拒绝恢复|拒绝回退/.test(e || '')

// I-01..I-04: both real export entries reject each of the four ambiguous shapes;
// no success value, no source mutation, no leftover/output artifact.
for (const [name, state] of Object.entries(ambiguousForms('r8'))) {
  T(`I:${name}`, async () => {
    const src = mkdir('i-src-' + name); writeFile(src, NAME, text(state)); writeFile(src, 'life-memory/episodic.json', episodic)
    const before = snap(src)
    const out = mkdir('i-out-' + name); const outBefore = snap(out)
    const normal = tryCall(() => dataBackup.createLifeMemoryBackup(src))
    const progressEvents = []
    const progress = await tryAsync(() => dataBackup.createLifeMemoryBackupWithProgress(src, async stageName => { progressEvents.push(stageName) }))
    // Emulate the real HTTP handler's success-side write gate: saveBackupJson is
    // only reached when the export promise/value succeeded; verify it stays empty.
    const emitted = !normal.threw ? normal.value : (!progress.threw ? progress.value : null)
    const persisted = emitted ? tryCall(() => backupDir.saveBackupJson(out, emitted, 'dafeiyu-memory')) : { threw: true, error: 'not called: export refused' }
    const ok = normal.threw && explicit(normal.error) && progress.threw && explicit(progress.error) &&
      same(before, snap(src)) && !leftovers(src).length && same(outBefore, snap(out)) && !leftovers(out).length && !emitted
    record(`I:${name} both real exports refuse; no value, no source/output change`, ok, {
      normal: { threw: normal.threw, error: normal.error },
      progress: { threw: progress.threw, error: progress.error, stages: progressEvents },
      sourceUnchanged: same(before, snap(src)), sourceLeftovers: leftovers(src),
      outputUnchanged: same(outBefore, snap(out)), outputLeftovers: leftovers(out), persistedWhenEmitted: persisted.threw
    })
  })
}

// I-05: ambiguous canonical WITH legacy source still refuses at both real export entries.
T('I-05 ambiguous empty + legacy refuses both exports', async () => {
  const state = ambiguousForms('withlegacy')['partial-policy-withlegacy']
  const src = mkdir('i05-src'); writeFile(src, NAME, text(state)); writeFile(src, 'life-memory/episodic.json', episodic); writeFile(src, SESSION, legacySession)
  const before = snap(src)
  const normal = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  const progress = await tryAsync(() => dataBackup.createLifeMemoryBackupWithProgress(src, async () => {}))
  const ok = normal.threw && explicit(normal.error) && progress.threw && explicit(progress.error) && same(before, snap(src)) && !leftovers(src).length
  record('I-05 ambiguous empty + legacy refuses both exports', ok, { normal: { threw: normal.threw, error: normal.error }, progress: { threw: progress.threw, error: progress.error }, sourceUnchanged: same(before, snap(src)) })
})

// I-06: healthy profile exports (normal+progress), inspect valid, restores both memories and tombstone.
T('I-06 healthy profile export stays healthy', async () => {
  const src = mkdir('i06-src'); writeFile(src, NAME, liveState([LEGIT, LEGIT2], [tomb('gone-1', '旧删除')])); writeFile(src, 'life-memory/episodic.json', episodic)
  const normal = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  const progress = await tryAsync(() => dataBackup.createLifeMemoryBackupWithProgress(src, async () => {}))
  if (normal.threw || progress.threw) return record('I-06 healthy profile export stays healthy', false, { normal: normal.error, progress: progress.error })
  const sn = tryCall(() => dataBackup.inspectLifeMemoryBackup(normal.value))
  const sp = tryCall(() => dataBackup.inspectLifeMemoryBackup(progress.value))
  const dst = mkdir('i06-dst'); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dst, normal.value); return readIdentity(dst) })
  const ok = !sn.threw && !sp.threw && sn.value.integrity === 'sha256-verified' && sp.value.integrity === 'sha256-verified' && !ro.threw &&
    ro.value.memories.some(x => x.text === LEGIT.text) && ro.value.memories.some(x => x.text === LEGIT2.text) && ro.value.deleted.some(x => String(x.id) === 'gone-1')
  record('I-06 healthy profile export stays healthy (normal+progress, restore)', ok, { normalIntegrity: sn.threw ? null : sn.value.integrity, progressIntegrity: sp.threw ? null : sp.value.integrity, restoredCount: ro.threw ? null : ro.value.memories.length, deleted: ro.threw ? null : ro.value.deleted.map(x => x.id) })
})

// I-07: authoritative store-written empty ledger exports and restores empty; stale legacy never backfills.
T('I-07 authoritative empty ledger export/restore stays legal empty, stale legacy ignored', () => {
  const storeSeed = mkdir('i07-store'); writeFile(storeSeed, NAME, liveState([LIVE])); writeFile(storeSeed, 'life-memory/episodic.json', episodic)
  runtime(storeSeed).clear(); const storeEmpty = readIdentity(storeSeed)
  const shapeOk = store.isAuthoritativeEmptyIdentityLedger(storeEmpty)
  const src = mkdir('i07-src'); writeFile(src, NAME, text(storeEmpty)); writeFile(src, 'life-memory/episodic.json', episodic)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  if (exp.threw) return record('I-07 authoritative empty ledger export/restore stays legal empty, stale legacy ignored', false, { exportError: exp.error })
  const ins = tryCall(() => dataBackup.inspectLifeMemoryBackup(exp.value))
  const withStale = { ...exp.value, files: { ...exp.value.files, ...legacyFiles({ 'session-old.json': legacySession }) } }
  withStale.hashes = Object.fromEntries(Object.entries(withStale.files).map(([k, v]) => [k, digest(v)]))
  const dO = mkdir('i07-o'); writeFile(dO, NAME, liveState([LIVE], [tomb('live-gone', '活体已删除')])); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dO, withStale); return readIdentity(dO) })
  const dC = mkdir('i07-c'); writeFile(dC, NAME, liveState([LIVE])); const rc = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, withStale.files)[NAME]))
  const ok = shapeOk && !ins.threw && ins.value.integrity === 'sha256-verified' && !ro.threw && ro.value.memories.length === 0 && !ro.value.memories.some(x => x.text === LEGIT.text) && !rc.threw && rc.value.memories.length === 0
  record('I-07 authoritative empty ledger export/restore stays legal empty, stale legacy ignored', ok, { shapeOk, integrity: ins.threw ? null : ins.value.integrity, ordinary: { threw: ro.threw, memories: ro.threw ? null : ro.value.memories.length }, cold: { threw: rc.threw, memories: rc.threw ? null : rc.value.memories.length } })
})

// I-08: exact historical placeholder WITHOUT legacy exports byte-faithfully and restores as legal empty.
T('I-08 exact historical placeholder no legacy exports byte-faithfully, restores legal empty', () => {
  const src = mkdir('i08-src'); writeFile(src, NAME, text(placeholder)); writeFile(src, 'life-memory/episodic.json', episodic)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  if (exp.threw) return record('I-08 exact historical placeholder no legacy exports byte-faithfully, restores legal empty', false, { exportError: exp.error })
  const byteFaithful = exp.value.files[NAME] === text(placeholder)
  const ins = tryCall(() => dataBackup.inspectLifeMemoryBackup(exp.value))
  const dO = mkdir('i08-o'); writeFile(dO, NAME, liveState([LIVE])); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dO, exp.value); return readIdentity(dO) })
  const dC = mkdir('i08-c'); writeFile(dC, NAME, liveState([LIVE])); const rc = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, exp.value.files)[NAME]))
  const ok = byteFaithful && !ins.threw && ins.value.integrity === 'sha256-verified' && !ro.threw && ro.value.memories.length === 0 && !rc.threw && rc.value.memories.length === 0
  record('I-08 exact historical placeholder no legacy exports byte-faithfully, restores legal empty', ok, { byteFaithful, integrity: ins.threw ? null : ins.value.integrity, ordinaryThrew: ro.threw, ordinaryMemories: ro.threw ? null : ro.value.memories.length, coldThrew: rc.threw })
})

// I-09: legacy-only profile exports adapted canonical, restores legal memories + tombstone (no resurrection).
T('I-09 legacy-only export adapts placeholder and restores memories + tombstone', () => {
  const src = mkdir('i09-src'); writeFile(src, NAME, text(placeholder)); writeFile(src, 'life-memory/episodic.json', episodic); writeFile(src, SESSION, legacySession)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  if (exp.threw) return record('I-09 legacy-only export adapts placeholder and restores memories + tombstone', false, { exportError: exp.error })
  const canonical = JSON.parse(exp.value.files[NAME])
  const ins = tryCall(() => dataBackup.inspectLifeMemoryBackup(exp.value))
  const dst = mkdir('i09-dst'); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dst, exp.value); return readIdentity(dst) })
  const ok = !ins.threw && ins.value.integrity === 'sha256-verified' && canonical.memories.length === 2 && !ro.threw &&
    ro.value.memories.some(x => x.text === LEGIT.text) && ro.value.memories.some(x => x.text === LEGIT2.text) && !ro.value.memories.some(x => x.text === LEGACY_GONE.text) && ro.value.deleted.some(x => String(x.id) === 'legacy-gone')
  record('I-09 legacy-only export adapts placeholder and restores memories + tombstone', ok, { canonicalMemories: canonical.memories.map(x => x.id), restoredTexts: ro.threw ? null : ro.value.memories.map(x => x.id), deleted: ro.threw ? null : ro.value.deleted.map(x => x.id), integrity: ins.threw ? null : ins.value.integrity })
})

// I-10: tombstone-only canonical exports and restores preserving tombstones.
T('I-10 tombstone-only canonical exports/restores preserving tombstones', () => {
  const state = liveState([], [tomb('gone-1', '已删除的具体往事')])
  const src = mkdir('i10-src'); writeFile(src, NAME, text(state)); writeFile(src, 'life-memory/episodic.json', episodic)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  if (exp.threw) return record('I-10 tombstone-only canonical exports/restores preserving tombstones', false, { exportError: exp.error })
  const ins = tryCall(() => dataBackup.inspectLifeMemoryBackup(exp.value))
  const dst = mkdir('i10-dst'); writeFile(dst, NAME, liveState([LIVE])); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dst, exp.value); return readIdentity(dst) })
  const ok = !ins.threw && ins.value.integrity === 'sha256-verified' && !ro.threw && ro.value.memories.length === 0 && ro.value.deleted.some(x => String(x.id) === 'gone-1')
  record('I-10 tombstone-only canonical exports/restores preserving tombstones', ok, { integrity: ins.threw ? null : ins.value.integrity, memories: ro.threw ? null : ro.value.memories.length, deleted: ro.threw ? null : ro.value.deleted.map(x => x.id) })
})

// I-11: corrupted canonical (truncated / structure / bad row) refuses export at both entries; source unchanged.
T('I-11 corrupted canonical refuses both exports, source unchanged', async () => {
  const variants = {
    truncated: '{"version":3,"scope":"dafeiyu-identity"',
    missingArrays: text({ version: 3, scope: 'dafeiyu-identity', policy: policyDefault }),
    badRow: text({ ...liveState([row('bad', '')]), memories: [{ id: 'bad', text: '', at: '2026-12-28T00:00:00.000Z' }] })
  }
  const out = {}; let allOk = true
  for (const [vn, content] of Object.entries(variants)) {
    const src = mkdir('i11-src-' + vn); writeFile(src, NAME, content); writeFile(src, 'life-memory/episodic.json', episodic)
    const before = snap(src)
    const normal = tryCall(() => dataBackup.createLifeMemoryBackup(src))
    const progress = await tryAsync(() => dataBackup.createLifeMemoryBackupWithProgress(src, async () => {}))
    const ok = normal.threw && progress.threw && same(before, snap(src)) && !leftovers(src).length
    out[vn] = { normalThrew: normal.threw, normalError: normal.error, progressThrew: progress.threw, unchanged: same(before, snap(src)) }
    allOk = allOk && ok
  }
  record('I-11 corrupted canonical refuses both exports, source unchanged', allOk, out)
})

// I-12: corrupted legacy source with placeholder refuses both exports, source unchanged.
T('I-12 corrupted legacy source refuses both exports, source unchanged', async () => {
  const src = mkdir('i12-src'); writeFile(src, NAME, text(placeholder)); writeFile(src, 'life-memory/episodic.json', episodic); writeFile(src, SESSION, '{"version":2,"memories":[')
  const before = snap(src)
  const normal = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  const progress = await tryAsync(() => dataBackup.createLifeMemoryBackupWithProgress(src, async () => {}))
  const ok = normal.threw && progress.threw && same(before, snap(src)) && !leftovers(src).length
  record('I-12 corrupted legacy source refuses both exports, source unchanged', ok, { normal: { threw: normal.threw, error: normal.error }, progress: { threw: progress.threw, error: progress.error }, unchanged: same(before, snap(src)) })
})

// I-13: representative HTTP export sequence (requireBackupDirectory -> export -> save only on success)
// leaves an existing destination directory unchanged on refusal.
T('I-13 refused export leaves destination directory unchanged (handler write gate)', () => {
  const state = ambiguousForms('gate')['missing-pending-gate']
  const src = mkdir('i13-src'); writeFile(src, NAME, text(state)); writeFile(src, 'life-memory/episodic.json', episodic)
  const out = mkdir('i13-out'); const before = snap(out)
  let response
  try {
    const folder = backupDir.requireBackupDirectory(out)
    const backup = dataBackup.createLifeMemoryBackup(src)
    const summary = dataBackup.inspectLifeMemoryBackup(backup)
    const filePath = backupDir.saveBackupJson(folder, backup, 'dafeiyu-memory')
    response = { ok: true, filePath, summary }
  } catch (e) {
    response = { ok: false, error: '备份未完成：' + String(e?.message || e).slice(0, 300) }
  }
  const ok = response.ok === false && same(before, snap(out)) && !leftovers(out).length
  record('I-13 refused export leaves destination directory unchanged (handler write gate)', ok, { responseOk: response.ok, error: response.error, outputUnchanged: same(before, snap(out)), outputLeftovers: leftovers(out) })
})

// I-14: A02 spot-check (partial-policy, no legacy) on ordinary restore, cold rollback and public facade:
// all refuse before write, live bytes unchanged, no residue.
T('I-14 A02 spot-check: one ambiguous form refused by O/C/F before write', () => {
  const state = ambiguousForms('a02')['partial-policy-a02']
  const inc = bundleWith({ [NAME]: text(state) })
  const dO = mkdir('i14-o'); writeFile(dO, NAME, liveState([LIVE, LIVE2], [tomb('live-gone', '活体已删除')])); const bO = snap(dO)
  const ro = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, inc))
  const dC = mkdir('i14-c'); writeFile(dC, NAME, liveState([LIVE])); const bC = snap(dC)
  const rc = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, inc.files))
  const dF = mkdir('i14-f'); writeFile(dF, NAME, liveState([LIVE, LIVE2], [tomb('live-gone', '活体已删除')])); const bF = snap(dF)
  const rf = tryCall(() => runtime(dF).restoreBackup(state))
  const ok = ro.threw && explicit(ro.error) && same(bO, snap(dO)) && !leftovers(dO).length &&
    rc.threw && explicit(rc.error) && same(bC, snap(dC)) && !leftovers(dC).length &&
    rf.threw && explicit(rf.error) && same(bF, snap(dF)) && !leftovers(dF).length
  record('I-14 A02 spot-check: one ambiguous form refused by O/C/F before write', ok, { ordinary: { threw: ro.threw, error: ro.error, unchanged: same(bO, snap(dO)) }, cold: { threw: rc.threw, error: rc.error, unchanged: same(bC, snap(dC)) }, facade: { threw: rf.threw, error: rf.error, unchanged: same(bF, snap(dF)) } })
})

await Promise.all(pending)
const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ summary: { label, total: results.length, passed: results.length - failed.length, failed: failed.length, failedIds: failed.map(r => r.id) } }))
process.exitCode = failed.length ? 1 : 0
