// R4-D06-R8 export-close-out probe (developer regression, synthetic data only).
// Verifies that both real export entries share the restore classification:
// an unrecoverable ambiguous empty canonical ledger is refused at export
// instead of being presented as a valid sha256-verified bundle, while healthy
// profiles, legacy-only adaptation, authoritative empty ledgers, the exact
// historical export placeholder and deletion tombstones still export and
// restore exactly as before. Baseline (PR #77 a30f6aa) must FAIL X-01/X-02;
// the fixed candidate must PASS every case.
// Usage: node r4-d06-r8-export-reject.mjs <stage-root> [label]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
const label = process.argv[3] || 'candidate'
if (!stage) throw new Error('usage: node r4-d06-r8-export-reject.mjs <stage-root> [label]')
const lib = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life', 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const store = await import(pathToFileURL(path.join(lib, 'identity-memory-store.mjs')).href)
const { createLongTermMemory } = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4d06r8-exp-'))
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
const leftovers = d => { const out = []; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else if (/\.tmp$|\.restore-|\.rollback-|\.bak$/.test(e.name)) out.push(path.relative(d, f)) } }; if (fs.existsSync(d)) walk(d); return out }
const tryCall = fn => { try { return { threw: false, value: fn() } } catch (e) { return { threw: true, error: String(e?.message || e) } } }
const runtime = d => createLongTermMemory({ dataDir: d, agents: new Map(), getConfig: () => ({ mainSessionId: 'session-r4d06r8', dmOwnerUid: 'synthetic-owner' }), getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }), getSessionCapabilities: () => ({ persona: true, automaticMemory: true }), defineTool: s => s, logger: { warn() {}, info() {} } })
const policyDefault = { ...store.DEFAULT_MEMORY_POLICY }
const liveState = (memories = [row('live-1', '现有活体合法记忆')], deleted = []) => ({ version: 3, scope: 'dafeiyu-identity', policy: policyDefault, memories, traces: [], deleted, migration: { legacySessionFiles: [] }, pendingCandidates: [] })
const authoritativeEmpty = () => liveState([])
const placeholder = { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] } }

const LEGIT = row('legit-cat', '我养了一只叫团子的猫，它怕打雷')
const LEGIT2 = row('legit-trip', '去年秋天去过一次青岛看海')
const LIVE = row('live-1', '现有活体合法记忆')
const LIVE2 = row('live-2', '另一条现有活体合法记忆')
const LEGACY_GONE = tomb('legacy-gone', '旧源里已删除的往事')
const legacySession = { version: 2, memories: [LEGIT, LEGIT2], traces: [], deleted: [LEGACY_GONE] }
const legacyFiles = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => [SESSION.endsWith(k) ? k : 'long-term-memory/' + k, typeof v === 'string' ? v : text(v)]))

// Healthy template bundle for crafting restore inputs (export of a healthy profile).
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

// ---------- X-01: normal export entry must refuse unrecoverable ambiguous empty canonical ----------
for (const [name, state] of Object.entries(ambiguousForms('export'))) {
  T(`X-01:${name}`, () => {
    const src = mkdir('x01-src-' + name); writeFile(src, NAME, text(state)); writeFile(src, 'life-memory/episodic.json', episodic)
    const before = snap(src)
    const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
    let inspect = { threw: true, error: 'export failed' }; let integrity = null
    if (!exp.threw) { const ins = tryCall(() => dataBackup.inspectLifeMemoryBackup(exp.value)); inspect = { threw: ins.threw, error: ins.error }; integrity = ins.threw ? null : ins.value.integrity }
    // If a bundle was emitted anyway, prove it is unrecoverable before flagging.
    let ordinary = { threw: true, error: 'no bundle' }, cold = { threw: true, error: 'no bundle' }, facade = { threw: true, error: 'no bundle' }
    if (!exp.threw) {
      const dO = mkdir('x01-o-' + name); writeFile(dO, NAME, liveState([LIVE, LIVE2], [tomb('live-gone', '活体已删除')]))
      ordinary = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, exp.value))
      const dC = mkdir('x01-c-' + name); writeFile(dC, NAME, liveState([LIVE]))
      cold = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, exp.value.files))
      const dF = mkdir('x01-f-' + name); writeFile(dF, NAME, liveState([LIVE]))
      facade = tryCall(() => runtime(dF).restoreBackup(JSON.parse(exp.value.files[NAME])))
    }
    const presentedValid = !exp.threw && inspect.threw === false && integrity === 'sha256-verified'
    const unrecoverable = ordinary.threw && cold.threw && facade.threw
    const violates = presentedValid && unrecoverable
    const ok = exp.threw && same(before, snap(src)) && !leftovers(src).length && !violates
    record(`X-01 ${name}: normal export refuses ambiguous empty canonical (no valid bundle, no fake success)`, ok, {
      exportThrew: exp.threw, exportError: exp.threw ? exp.error : null,
      inspectSucceeded: inspect.threw === false, integrity,
      unrecoverableIfEmitted: unrecoverable, violates,
      sourceUnchanged: same(before, snap(src)), leftovers: leftovers(src)
    })
  })
}

// ---------- X-02: progress export entry refuses the same shape ----------
T('X-02 progress export entry refuses ambiguous empty canonical', async () => {
  const state = ambiguousForms('export-progress')['partial-policy-export-progress']
  const src = mkdir('x02-src'); writeFile(src, NAME, text(state)); writeFile(src, 'life-memory/episodic.json', episodic)
  const before = snap(src)
  const exp = await dataBackup.createLifeMemoryBackupWithProgress(src, async () => {}).then(v => ({ threw: false, value: v })).catch(e => ({ threw: true, error: String(e?.message || e) }))
  let inspect = { threw: true }
  if (!exp.threw) inspect = tryCall(() => dataBackup.inspectLifeMemoryBackup(exp.value))
  const dst = mkdir('x02-dst'); writeFile(dst, NAME, liveState([LIVE]))
  const ro = exp.threw ? { threw: true, error: 'no bundle' } : tryCall(() => dataBackup.restoreLifeMemoryBackup(dst, exp.value))
  const violates = !exp.threw && inspect.threw === false && inspect.value?.integrity === 'sha256-verified' && ro.threw
  const ok = exp.threw && same(before, snap(src)) && !violates
  record('X-02 progress export refuses ambiguous empty canonical (no valid bundle, no fake success)', ok, {
    exportThrew: exp.threw, exportError: exp.threw ? exp.error : null,
    inspectSucceeded: inspect.threw === false, restoreThrew: ro.threw, violates, sourceUnchanged: same(before, snap(src))
  })
})

// ---------- X-03: healthy profile export round-trips through ordinary restore ----------
T('X-03 healthy profile export round-trip stays valid', () => {
  const src = mkdir('x03-src'); writeFile(src, NAME, liveState([LEGIT, LEGIT2], [tomb('gone-1', '旧删除')])); writeFile(src, 'life-memory/episodic.json', episodic)
  const b = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  if (b.threw) return record('X-03 healthy profile export round-trip stays valid', false, { exportError: b.error })
  const summary = tryCall(() => dataBackup.inspectLifeMemoryBackup(b.value))
  const dst = mkdir('x03-dst'); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dst, b.value); return readIdentity(dst) })
  const ok = !summary.threw && summary.value.integrity === 'sha256-verified' && !ro.threw &&
    ro.value.memories.some(x => x.text === LEGIT.text) && ro.value.memories.some(x => x.text === LEGIT2.text) &&
    ro.value.deleted.some(x => String(x.id) === 'gone-1')
  record('X-03 healthy profile export round-trip stays valid', ok, { integrity: summary.threw ? null : summary.value.integrity, ordinaryThrew: ro.threw, error: ro.error })
})

// ---------- X-04: legacy-only export adapts the exact placeholder ----------
T('X-04 legacy-only export adapts exact placeholder and restores legal memories with tombstone', () => {
  const src = mkdir('x04-src'); writeFile(src, NAME, placeholder); writeFile(src, 'life-memory/episodic.json', episodic); writeFile(src, SESSION, legacySession)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  if (exp.threw) return record('X-04 legacy-only export adapts exact placeholder and restores legal memories with tombstone', false, { exportError: exp.error })
  const canonical = JSON.parse(exp.value.files[NAME])
  const dst = mkdir('x04-dst'); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dst, exp.value); return readIdentity(dst) })
  const ok = canonical.memories.length === 2 && !ro.threw &&
    ro.value.memories.some(x => x.text === LEGIT.text) && ro.value.memories.some(x => x.text === LEGIT2.text) &&
    !ro.value.memories.some(x => x.text === LEGACY_GONE.text) && ro.value.deleted.some(x => String(x.id) === 'legacy-gone')
  record('X-04 legacy-only export adapts exact placeholder and restores legal memories with tombstone', ok, { canonicalMemories: canonical.memories.length, ordinaryThrew: ro.threw, error: ro.error })
})

// ---------- X-05: authoritative empty ledger exports and restores as legal empty ----------
T('X-05 authoritative empty ledger exports and restores as legal empty; stale legacy never backfills', () => {
  const storeSeed = mkdir('x05-store'); writeFile(storeSeed, NAME, liveState([LIVE])); writeFile(storeSeed, 'life-memory/episodic.json', episodic)
  runtime(storeSeed).clear(); const storeEmpty = readIdentity(storeSeed)
  const shapeOk = store.isAuthoritativeEmptyIdentityLedger(storeEmpty)
  const src = mkdir('x05-src'); writeFile(src, NAME, storeEmpty); writeFile(src, 'life-memory/episodic.json', episodic)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  if (exp.threw) return record('X-05 authoritative empty ledger exports and restores as legal empty; stale legacy never backfills', false, { exportError: exp.error })
  const bundle = { ...exp.value }
  const f = { ...exp.value.files, [SESSION]: text(legacySession) }
  bundle.files = f; bundle.hashes = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)]))
  const dO = mkdir('x05-o'); writeFile(dO, NAME, liveState([LIVE])); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dO, bundle); return readIdentity(dO) })
  const dC = mkdir('x05-c'); writeFile(dC, NAME, liveState([LIVE])); const rc = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, bundle.files)[NAME]))
  const ok = shapeOk && !ro.threw && ro.value.memories.length === 0 && !ro.value.memories.some(x => x.text === LEGIT.text) &&
    !rc.threw && rc.value.memories.length === 0
  record('X-05 authoritative empty ledger exports and restores as legal empty; stale legacy never backfills', ok, {
    shapeOk, exportThrew: exp.threw, ordinary: { threw: ro.threw, memories: ro.threw ? null : ro.value.memories.length }, cold: { threw: rc.threw, memories: rc.threw ? null : rc.value.memories.length }
  })
})

// ---------- X-06: exact historical placeholder without legacy exports byte-faithfully ----------
T('X-06 exact placeholder without legacy exports byte-faithfully and restores as legal empty', () => {
  const src = mkdir('x06-src'); writeFile(src, NAME, placeholder); writeFile(src, 'life-memory/episodic.json', episodic)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  if (exp.threw) return record('X-06 exact placeholder without legacy exports byte-faithfully and restores as legal empty', false, { exportError: exp.error })
  const byteFaithful = exp.value.files[NAME] === text(placeholder)
  const dO = mkdir('x06-o'); writeFile(dO, NAME, liveState([LIVE])); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dO, exp.value); return readIdentity(dO) })
  const dC = mkdir('x06-c'); writeFile(dC, NAME, liveState([LIVE])); const rc = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, exp.value.files)[NAME]))
  const ok = byteFaithful && !ro.threw && ro.value.memories.length === 0 && !rc.threw && rc.value.memories.length === 0
  record('X-06 exact placeholder without legacy exports byte-faithfully and restores as legal empty', ok, { byteFaithful, ordinaryThrew: ro.threw, coldThrew: rc.threw })
})

// ---------- X-07: ambiguous canonical WITH legacy source still refuses ----------
T('X-07 ambiguous canonical with legacy source still refuses at export', () => {
  const src = mkdir('x07-src'); writeFile(src, NAME, text(ambiguousForms('x07')['missing-pending-x07'])); writeFile(src, 'life-memory/episodic.json', episodic); writeFile(src, SESSION, legacySession)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  const ok = exp.threw && /无法判定/.test(exp.error)
  record('X-07 ambiguous canonical with legacy source still refuses at export', ok, { exportThrew: exp.threw, error: exp.error })
})

// ---------- X-08: corrupted canonical still refuses ----------
T('X-08 corrupted canonical JSON still refuses at export', () => {
  const src = mkdir('x08-src'); writeFile(src, NAME, '{"version":3,'); writeFile(src, 'life-memory/episodic.json', episodic)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  record('X-08 corrupted canonical JSON still refuses at export', exp.threw, { exportThrew: exp.threw, error: exp.error })
})

// ---------- X-09: tombstone-only canonical exports and preserves tombstones ----------
T('X-09 tombstone-only canonical exports and restores with tombstones preserved', () => {
  const state = liveState([], [tomb('gone-1', '已删除的具体往事')])
  const src = mkdir('x09-src'); writeFile(src, NAME, text(state)); writeFile(src, 'life-memory/episodic.json', episodic)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  if (exp.threw) return record('X-09 tombstone-only canonical exports and restores with tombstones preserved', false, { exportError: exp.error })
  const dO = mkdir('x09-o'); writeFile(dO, NAME, liveState([LIVE])); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dO, exp.value); return readIdentity(dO) })
  const ok = !ro.threw && ro.value.memories.length === 0 && ro.value.deleted.some(x => String(x.id) === 'gone-1')
  record('X-09 tombstone-only canonical exports and restores with tombstones preserved', ok, { ordinaryThrew: ro.threw, deletedIds: ro.threw ? null : ro.value.deleted.map(x => String(x.id)) })
})

// ---------- X-10: every bundle any export entry emits is recoverable ----------
T('X-10 every emitted bundle is recoverable through ordinary restore (no fake validity)', async () => {
  const bundles = []
  const healthy = mkdir('x10-healthy'); writeFile(healthy, NAME, liveState([LEGIT, LEGIT2], [tomb('gone-1', '旧删除')])); writeFile(healthy, 'life-memory/episodic.json', episodic)
  const b1 = tryCall(() => dataBackup.createLifeMemoryBackup(healthy)); if (!b1.threw) bundles.push(['healthy', b1.value])
  const legacyOnly = mkdir('x10-legacy'); writeFile(legacyOnly, NAME, placeholder); writeFile(legacyOnly, 'life-memory/episodic.json', episodic); writeFile(legacyOnly, SESSION, legacySession)
  const b2 = tryCall(() => dataBackup.createLifeMemoryBackup(legacyOnly)); if (!b2.threw) bundles.push(['legacy-only', b2.value])
  const empty = mkdir('x10-empty'); writeFile(empty, NAME, authoritativeEmpty()); writeFile(empty, 'life-memory/episodic.json', episodic)
  const b3 = tryCall(() => dataBackup.createLifeMemoryBackup(empty)); if (!b3.threw) bundles.push(['authoritative-empty', b3.value])
  const placeholderOnly = mkdir('x10-placeholder'); writeFile(placeholderOnly, NAME, placeholder); writeFile(placeholderOnly, 'life-memory/episodic.json', episodic)
  const b4 = tryCall(() => dataBackup.createLifeMemoryBackup(placeholderOnly)); if (!b4.threw) bundles.push(['placeholder', b4.value])
  const tombOnly = mkdir('x10-tomb'); writeFile(tombOnly, NAME, text(liveState([], [tomb('gone-2', '另一条删除')]))); writeFile(tombOnly, 'life-memory/episodic.json', episodic)
  const b5 = tryCall(() => dataBackup.createLifeMemoryBackup(tombOnly)); if (!b5.threw) bundles.push(['tombstone-only', b5.value])
  const progress = await dataBackup.createLifeMemoryBackupWithProgress(healthy, async () => {}).then(v => ({ threw: false, value: v })).catch(e => ({ threw: true, error: String(e) }))
  if (!progress.threw) bundles.push(['healthy-progress', progress.value])
  const out = {}
  let allOk = bundles.length > 0
  for (const [name, bundle] of bundles) {
    const d = mkdir('x10-dst-' + name); const r = tryCall(() => dataBackup.restoreLifeMemoryBackup(d, bundle))
    out[name] = { threw: r.threw, error: r.error }
    if (r.threw) allOk = false
  }
  record('X-10 every emitted bundle is recoverable through ordinary restore (no fake validity)', allOk, out)
})

await Promise.all(pending)
const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ summary: { label, total: results.length, passed: results.length - failed.length, failed: failed.length, failedIds: failed.map(r => r.id) } }))
process.exitCode = failed.length ? 1 : 0
