// R4-V06-R7 independent acceptance probe (acceptor-authored, synthetic data only).
// Usage: node r4-v06-r7-independent-acceptance.mjs <stage-root> [label]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
const label = process.argv[3] || 'candidate'
if (!stage) throw new Error('usage: node r4-v06-r7-independent-acceptance.mjs <stage-root> [label]')
const lib = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life', 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const memory = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)
const storeModule = await import(pathToFileURL(path.join(lib, 'identity-memory-store.mjs')).href)
const { createLongTermMemory, normalizeLegacyIdentityMemory, listLegacyIdentityMemoryFiles } = memory

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r7-ind-'))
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
const tryCall = fn => { try { return { threw: false, value: fn() } } catch (e) { return { threw: true, error: String(e?.message || e), aggregate: e instanceof AggregateError ? e.errors.length : 0 } } }
const runtime = d => createLongTermMemory({ dataDir: d, agents: new Map(), getConfig: () => ({ mainSessionId: 'session-r4v06r7', dmOwnerUid: 'synthetic-owner' }), getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }), getSessionCapabilities: () => ({ persona: true, automaticMemory: true }), defineTool: s => s, logger: { warn() {}, info() {} } })
const policyDefault = { ...storeModule.DEFAULT_MEMORY_POLICY }
const liveState = (memories = [row('live-1', '现有活体合法记忆')], deleted = []) => ({ version: 3, scope: 'dafeiyu-identity', policy: policyDefault, memories, traces: [], deleted, migration: { legacySessionFiles: [] }, pendingCandidates: [] })
const placeholder = { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] } }
const authoritativeEmpty = (over = {}) => ({ ...liveState([]), ...over })

const LEGIT = row('legit-cat', '我养了一只叫团子的猫，它怕打雷')
const LEGIT2 = row('legit-trip', '去年秋天去过一次青岛看海')
const LIVE = row('live-1', '现有活体合法记忆')
const LIVE2 = row('live-2', '另一条现有活体合法记忆')
const LEGACY_GONE = tomb('legacy-gone', '旧源里已删除的往事')
const legacySession = { version: 2, memories: [LEGIT, LEGIT2], traces: [], deleted: [LEGACY_GONE] }

// Build seed template from real export of healthy profile.
const seed = mkdir('seed'); writeFile(seed, NAME, liveState([])); writeFile(seed, 'life-memory/episodic.json', episodic)
const TEMPLATE = dataBackup.createLifeMemoryBackup(seed)
const bundleWith = files => { const f = { ...TEMPLATE.files, ...files }; return { ...TEMPLATE, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) } }
const legacyFiles = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => ['long-term-memory/' + k, typeof v === 'string' ? v : text(v)]))

function ambiguousForms(suffix = 'no-legacy') {
  const base = { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] }, pendingCandidates: [] }
  return {
    [`partial-policy-${suffix}`]: { ...base, policy: { baseHalfLifeDays: 30 } },
    [`extra-field-${suffix}`]: { ...base, policy: policyDefault, extra: true },
    [`missing-migration-${suffix}`]: { version: 3, scope: 'dafeiyu-identity', policy: policyDefault, memories: [], traces: [], deleted: [], pendingCandidates: [] },
    [`missing-pending-${suffix}`]: { version: 3, scope: 'dafeiyu-identity', policy: policyDefault, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] } },
  }
}

const results = []
const record = (id, ok, detail) => { results.push({ id, ok: Boolean(ok) }); console.log(JSON.stringify({ label, id, ok: Boolean(ok), detail })) }
const pending = []
const T = (id, fn) => { try { const r = fn(); if (r && typeof r.then === 'function') pending.push(r.catch(e => record(id, false, { harnessError: String(e?.stack || e).slice(0, 900) }))) } catch (e) { record(id, false, { harnessError: String(e?.stack || e).slice(0, 900) }) } }

// ---------- A: ambiguous empty canonical on all restore entries ----------
for (const [name, state] of Object.entries(ambiguousForms('no-legacy'))) {
  T(`A-02:${name}`, () => {
    const inc = bundleWith({ [NAME]: text(state) })
    // ordinary
    const dO = mkdir('a02-o-' + name); writeFile(dO, NAME, liveState([LIVE, LIVE2], [tomb('live-gone', '活体已删除')])); writeFile(dO, 'life-memory/episodic.json', episodic)
    const bO = snap(dO); const ro = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, inc))
    // cold
    const dC = mkdir('a02-c-' + name); writeFile(dC, NAME, liveState([LIVE])); const bC = snap(dC)
    const rc = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, inc.files))
    // facade
    const dF = mkdir('a02-f-' + name); writeFile(dF, NAME, liveState([LIVE, LIVE2], [tomb('live-gone', '活体已删除')])); const bF = snap(dF)
    const rf = tryCall(() => runtime(dF).restoreBackup(state))
    const explicit = e => /无法判定|拒绝恢复|拒绝回退/.test(e || '')
    const ok = ro.threw && explicit(ro.error) && same(bO, snap(dO)) && !leftovers(dO).length &&
      rc.threw && explicit(rc.error) && same(bC, snap(dC)) && !leftovers(dC).length &&
      rf.threw && explicit(rf.error) && same(bF, snap(dF)) && !leftovers(dF).length
    record(`A-02:${name}`, ok, {
      ordinary: { threw: ro.threw, error: ro.error, unchanged: same(bO, snap(dO)), leftovers: leftovers(dO) },
      cold: { threw: rc.threw, error: rc.error, unchanged: same(bC, snap(dC)) },
      facade: { threw: rf.threw, error: rf.error, unchanged: same(bF, snap(dF)), leftovers: leftovers(dF) }
    })
  })
}

for (const [name, state] of Object.entries(ambiguousForms('with-legacy'))) {
  T(`A-01:${name}`, () => {
    const f = { ...TEMPLATE.files, [NAME]: text(state), ...legacyFiles({ 'session-old.json': legacySession }) }
    const inc = { ...TEMPLATE, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) }
    const dO = mkdir('a01-o-' + name); writeFile(dO, NAME, liveState([LIVE])); const bO = snap(dO); const ro = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, inc))
    const dC = mkdir('a01-c-' + name); writeFile(dC, NAME, liveState([LIVE])); const bC = snap(dC); const rc = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, inc.files))
    const dF = mkdir('a01-f-' + name); writeFile(dF, NAME, liveState([LIVE])); const bF = snap(dF); const rf = tryCall(() => runtime(dF).restoreBackup(state))
    const explicit = e => /无法判定|拒绝恢复|拒绝回退/.test(e || '')
    const ok = ro.threw && explicit(ro.error) && same(bO, snap(dO)) && !leftovers(dO).length &&
      rc.threw && explicit(rc.error) && same(bC, snap(dC)) &&
      rf.threw && explicit(rf.error) && same(bF, snap(dF)) && !leftovers(dF).length
    record(`A-01:${name}`, ok, { ordinary: { threw: ro.threw, error: ro.error, unchanged: same(bO, snap(dO)) }, cold: { threw: rc.threw, error: rc.error, unchanged: same(bC, snap(dC)) }, facade: { threw: rf.threw, error: rf.error, unchanged: same(bF, snap(dF)) } })
  })
}

// ---------- B: category distinctions ----------
T('B-01 authoritative store-written empty ledger accepted by O/C/F; stale legacy never backfills', () => {
  const storeSeed = mkdir('b01-store'); writeFile(storeSeed, NAME, liveState([LIVE])); writeFile(storeSeed, 'life-memory/episodic.json', episodic)
  runtime(storeSeed).clear(); const storeEmpty = readIdentity(storeSeed)
  const shapeOk = storeModule.isAuthoritativeEmptyIdentityLedger(storeEmpty) && Array.isArray(storeEmpty.pendingCandidates) && Object.keys(storeModule.DEFAULT_MEMORY_POLICY).every(k => Number.isFinite(storeEmpty.policy[k])) && !Object.hasOwn(storeEmpty, 'extra')
  const f = { ...TEMPLATE.files, [NAME]: text(storeEmpty), ...legacyFiles({ 'session-old.json': { version: 2, memories: [LEGIT], traces: [], deleted: [] } }) }
  const inc = { ...TEMPLATE, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) }
  const dO = mkdir('b01-o'); writeFile(dO, NAME, liveState([LIVE])); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dO, inc); return readIdentity(dO) })
  const dC = mkdir('b01-c'); writeFile(dC, NAME, liveState([LIVE])); const rc = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, inc.files)[NAME]))
  const dF = mkdir('b01-f'); writeFile(dF, NAME, liveState([LIVE])); const rf = tryCall(() => { runtime(dF).restoreBackup(storeEmpty); return readIdentity(dF) })
  const ok = shapeOk && !ro.threw && ro.value.memories.length === 0 && !ro.value.memories.some(x => x.text === LEGIT.text) &&
    !rc.threw && rc.value.memories.length === 0 && !rf.threw && rf.value.memories.length === 0 && !rf.value.memories.some(x => x.text === LEGIT.text) &&
    !rf.value.memories.some(x => x.text === LIVE.text)
  record('B-01 authoritative store-written empty ledger accepted by O/C/F; stale legacy never backfills', ok, { shapeOk, ordinary: { threw: ro.threw, error: ro.error, memories: ro.threw ? null : ro.value.memories.length }, cold: { threw: rc.threw, error: rc.error, memories: rc.threw ? null : rc.value.memories.length }, facade: { threw: rf.threw, error: rf.error, memories: rf.threw ? null : rf.value.memories.length } })
})

T('B-02 exact historical placeholder WITHOUT legacy: O/C accept as legal empty backup; facade rejects missing legacy explicitly, live unchanged', () => {
  const inc = bundleWith({ [NAME]: text(placeholder) })
  const dO = mkdir('b02-o'); writeFile(dO, NAME, liveState([LIVE])); const bO = snap(dO); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dO, inc); return readIdentity(dO) })
  const dC = mkdir('b02-c'); writeFile(dC, NAME, liveState([LIVE])); const bC = snap(dC); const rc = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, inc.files)[NAME]))
  const dF = mkdir('b02-f'); writeFile(dF, NAME, liveState([LIVE], [tomb('live-gone', '活体已删除')])); const bF = snap(dF); const rf = tryCall(() => runtime(dF).restoreBackup(placeholder))
  const ok = (ro.threw || (ro.value.memories.length === 0 && rc.threw === false && rc.value.memories.length === 0)) &&
    rc.threw === false && rc.value.memories.length === 0 &&
    rf.threw && /历史导出空占位/.test(rf.error) && same(bF, snap(dF)) && !leftovers(dF).length
  record('B-02 exact placeholder no legacy: ordinary/cold legal empty backup; facade rejects missing legacy unchanged', ok, {
    ordinary: { threw: ro.threw, error: ro.error, afterMemories: ro.threw ? null : ro.value.memories.length, unchanged: same(bO, snap(dO)) },
    cold: { threw: rc.threw, error: rc.error, targetMemories: rc.threw ? null : rc.value.memories.length, unchanged: same(bC, snap(dC)) },
    facade: { threw: rf.threw, error: rf.error, unchanged: same(bF, snap(dF)), leftovers: leftovers(dF) }
  })
})

T('B-03 exact placeholder + legacy + live tombstone: O/C restore other legal memory, preserve tombstone, no resurrection; facade via shared adapter agrees', () => {
  const f = { ...TEMPLATE.files, [NAME]: text(placeholder), ...legacyFiles({ 'session-old.json': legacySession }) }
  const inc = { ...TEMPLATE, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) }
  const setup = d => writeFile(d, NAME, liveState([LIVE], [tomb(LEGIT.id, LEGIT.text)]))
  const dO = mkdir('b03-o'); setup(dO); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dO, inc); return readIdentity(dO) })
  const dC = mkdir('b03-c'); setup(dC); const rc = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, inc.files)[NAME]))
  const names = listLegacyIdentityMemoryFiles(['session-old.json'])
  const adapted = normalizeLegacyIdentityMemory(names.map(n => [n, JSON.parse(f['long-term-memory/' + n])]))
  const dF = mkdir('b03-f'); setup(dF); const rf = tryCall(() => { runtime(dF).restoreBackup(adapted); return readIdentity(dF) })
  const sem = s => JSON.stringify({ texts: s.memories.map(x => x.text).sort(), deletedIds: s.deleted.map(x => String(x.id)).sort() })
  const expect = sem({ memories: [LEGIT2], deleted: [tomb(LEGIT.id, LEGIT.text), LEGACY_GONE] })
  const ok = !ro.threw && sem(ro.value) === expect && !rc.threw && sem(rc.value) === expect && !rf.threw && sem(rf.value) === expect
  record('B-03 exact placeholder + legacy + live tombstone consistent O/C/F, no resurrection', ok, { expected: expect, ordinary: { threw: ro.threw, error: ro.error, sem: ro.threw ? null : sem(ro.value) }, cold: { threw: rc.threw, error: rc.error, sem: rc.threw ? null : sem(rc.value) }, facade: { threw: rf.threw, error: rf.error, sem: rf.threw ? null : sem(rf.value) } })
})

T('B-04 deletion tombstone canonical (empty memories, deleted only) is accepted and tombstone preserved across O/C/F', () => {
  const state = liveState([], [tomb('gone-1', '已删除的具体往事')])
  const inc = bundleWith({ [NAME]: text(state) })
  const dO = mkdir('b04-o'); writeFile(dO, NAME, liveState([LIVE])); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dO, inc); return readIdentity(dO) })
  const dC = mkdir('b04-c'); writeFile(dC, NAME, liveState([LIVE])); const rc = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, inc.files)[NAME]))
  const dF = mkdir('b04-f'); writeFile(dF, NAME, liveState([LIVE])); const rf = tryCall(() => { runtime(dF).restoreBackup(state); return readIdentity(dF) })
  const hasTomb = s => s.memories.length === 0 && s.deleted.some(x => String(x.id) === 'gone-1')
  const ok = !ro.threw && hasTomb(ro.value) && !rc.threw && hasTomb(rc.value) && !rf.threw && hasTomb(rf.value)
  record('B-04 deletion tombstone canonical accepted and preserved across O/C/F', ok, { ordinary: { threw: ro.threw, error: ro.error, ok: !ro.threw && hasTomb(ro.value) }, cold: { threw: rc.threw, error: rc.error, ok: !rc.threw && hasTomb(rc.value) }, facade: { threw: rf.threw, error: rf.error, ok: !rf.threw && hasTomb(rf.value) } })
})

T('B-05 corrupted canonical JSON/structure rejected before write across O/C/F, bytes unchanged, no residue', () => {
  const variants = {
    truncated: '{"version":3,"scope":"dafeiyu-identity"',
    badRow: text({ ...liveState([row('bad', '')]), memories: [{ id: 'bad', text: '', at: '2026-12-28T00:00:00.000Z' }] }),
    missingArrays: text({ version: 3, scope: 'dafeiyu-identity', policy: policyDefault })
  }
  const out = {}; let allOk = true
  for (const [vn, content] of Object.entries(variants)) {
    const f = { ...TEMPLATE.files, [NAME]: content, ...legacyFiles({ 'session-old.json': legacySession }) }
    const inc = { ...TEMPLATE, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) }
    const dO = mkdir('b05-o-' + vn); writeFile(dO, NAME, liveState([LIVE])); const bO = snap(dO); const ro = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, inc))
    const dC = mkdir('b05-c-' + vn); writeFile(dC, NAME, liveState([LIVE])); const bC = snap(dC); const rc = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, inc.files))
    let rf = { threw: true, error: 'skipped-truncated-string-not-facade-input', skipped: true }
    if (vn === 'badRow' || vn === 'missingArrays') {
      const dF = mkdir('b05-f-' + vn); writeFile(dF, NAME, liveState([LIVE])); const bF = snap(dF)
      const raw = JSON.parse(content)
      const r = tryCall(() => runtime(dF).restoreBackup(raw)); rf = { threw: r.threw, error: r.error, unchanged: same(bF, snap(dF)) }
    }
    const ok = ro.threw && same(bO, snap(dO)) && !leftovers(dO).length && rc.threw && same(bC, snap(dC)) && (rf.skipped || (rf.threw && rf.unchanged !== false))
    out[vn] = { ordinary: { threw: ro.threw, error: ro.error, unchanged: same(bO, snap(dO)) }, cold: { threw: rc.threw, error: rc.error, unchanged: same(bC, snap(dC)) }, facade: rf }
    allOk = allOk && ok
  }
  record('B-05 corrupted canonical JSON/structure rejected before write O/C/F bytes unchanged', allOk, out)
})

T('B-06 corrupted legacy source JSON with exact placeholder rejected before write (O/C), live unchanged, no residue', () => {
  const inc = bundleWith({ [NAME]: text(placeholder), ...legacyFiles({ 'session-old.json': '{"version":2,"memories":[' }) })
  const dO = mkdir('b06-o'); writeFile(dO, NAME, liveState([LIVE])); const bO = snap(dO); const ro = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, inc))
  const dC = mkdir('b06-c'); writeFile(dC, NAME, liveState([LIVE])); const bC = snap(dC); const rc = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, inc.files))
  const ok = ro.threw && same(bO, snap(dO)) && !leftovers(dO).length && rc.threw && same(bC, snap(dC))
  record('B-06 corrupted legacy source rejected before write O/C bytes unchanged', ok, { ordinary: { threw: ro.threw, error: ro.error, unchanged: same(bO, snap(dO)) }, cold: { threw: rc.threw, error: rc.error, unchanged: same(bC, snap(dC)) } })
})

T('B-07 H-05 missing legacy source: facade rejects raw/wrapped placeholder explicitly and leaves live bytes unchanged', () => {
  const d1 = mkdir('b07-raw'); writeFile(d1, NAME, liveState([LIVE], [tomb('live-gone', '活体已删除')])); const b1 = snap(d1)
  const r1 = tryCall(() => runtime(d1).restoreBackup(placeholder))
  const d2 = mkdir('b07-wrapped'); writeFile(d2, NAME, liveState([LIVE], [tomb('live-gone', '活体已删除')])); const b2 = snap(d2)
  const wrapped = { format: storeModule.MEMORY_BACKUP_FORMAT, schema: storeModule.MEMORY_BACKUP_SCHEMA, createdAt: '2026-12-31T00:00:00.000Z', memory: placeholder }
  const r2 = tryCall(() => runtime(d2).restoreBackup(wrapped))
  const ok = r1.threw && /历史导出空占位/.test(r1.error) && same(b1, snap(d1)) && !leftovers(d1).length && r2.threw && /历史导出空占位/.test(r2.error) && same(b2, snap(d2)) && !leftovers(d2).length
  record('B-07 H-05 missing legacy source: facade explicit rejection unchanged', ok, { raw: { threw: r1.threw, error: r1.error, unchanged: same(b1, snap(d1)), leftovers: leftovers(d1) }, wrapped: { threw: r2.threw, error: r2.error, unchanged: same(b2, snap(d2)), leftovers: leftovers(d2) } })
})

// ---------- C: real export entry round-trip and export validity ----------
T('C-01 real export from healthy profile round-trips through ordinary restore', () => {
  const src = mkdir('c01-src'); writeFile(src, NAME, liveState([LEGIT, LEGIT2], [tomb('gone-1', '旧删除')])); writeFile(src, 'life-memory/episodic.json', episodic)
  const b = dataBackup.createLifeMemoryBackup(src); const summary = dataBackup.inspectLifeMemoryBackup(b)
  const dst = mkdir('c01-dst'); dataBackup.restoreLifeMemoryBackup(dst, b); const st = readIdentity(dst)
  const ok = summary.integrity === 'sha256-verified' && st.memories.some(x => x.text === LEGIT.text) && st.memories.some(x => x.text === LEGIT2.text) && st.deleted.some(x => String(x.id) === 'gone-1')
  record('C-01 real export healthy profile roundtrip valid', ok, { summary, restored: st.memories.map(x => x.text), deleted: st.deleted.map(x => x.id) })
})

T('C-02 real export legacy-only profile adapts exact placeholder via real export entry; restore recovers legal memories & tombstone', () => {
  const src = mkdir('c02-src'); writeFile(src, NAME, placeholder); writeFile(src, 'life-memory/episodic.json', episodic); writeFile(src, 'long-term-memory/session-old.json', legacySession)
  const b = dataBackup.createLifeMemoryBackup(src); const summary = dataBackup.inspectLifeMemoryBackup(b)
  const canonical = JSON.parse(b.files[NAME])
  const dst = mkdir('c02-dst'); const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dst, b); return readIdentity(dst) })
  const ok = summary.integrity === 'sha256-verified' && canonical.memories.length === 2 && !ro.threw && ro.value.memories.some(x => x.text === LEGIT.text) && ro.value.memories.some(x => x.text === LEGIT2.text) && !ro.value.memories.some(x => x.text === LEGACY_GONE.text) && ro.value.deleted.some(x => String(x.id) === 'legacy-gone')
  record('C-02 real export legacy-only adapts placeholder and restores legal memories', ok, { summaryIntegrity: summary.integrity, canonicalMemories: canonical.memories.map(x => x.id), ordinary: { threw: ro.threw, error: ro.error } })
})

T('C-03 real export of ambiguous empty canonical (no legacy) must not be presented as valid while all restores reject it', () => {
  const out = {}; let violation = false
  for (const [name, state] of Object.entries(ambiguousForms('export'))) {
    const src = mkdir('c03-src-' + name); writeFile(src, NAME, text(state)); writeFile(src, 'life-memory/episodic.json', episodic)
    const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
    let inspect = { threw: true, error: 'export failed' }; let integrity = null
    if (!exp.threw) { const ins = tryCall(() => dataBackup.inspectLifeMemoryBackup(exp.value)); inspect = { threw: ins.threw, error: ins.error, value: ins.threw ? null : ins.value }; integrity = ins.threw ? null : ins.value.integrity }
    const dstO = mkdir('c03-o-' + name); writeFile(dstO, NAME, liveState([LIVE])); const beforeO = snap(dstO)
    const ro = exp.threw ? { threw: true, error: 'no bundle' } : tryCall(() => dataBackup.restoreLifeMemoryBackup(dstO, exp.value))
    const dstC = mkdir('c03-c-' + name); writeFile(dstC, NAME, liveState([LIVE])); const beforeC = snap(dstC)
    const rc = exp.threw ? { threw: true, error: 'no bundle' } : tryCall(() => dataBackup.protectMemoryRollbackFiles(dstC, exp.value.files))
    const dstF = mkdir('c03-f-' + name); writeFile(dstF, NAME, liveState([LIVE])); const beforeF = snap(dstF)
    const rf = exp.threw ? { threw: true, error: 'no bundle' } : tryCall(() => runtime(dstF).restoreBackup(JSON.parse(exp.value.files[NAME])))
    const isPresentedValid = !exp.threw && inspect.threw === false && integrity === 'sha256-verified'
    const unrecoverable = ro.threw && rc.threw && rf.threw
    const violates = isPresentedValid && unrecoverable
    if (violates) violation = true
    out[name] = { exportSucceeded: !exp.threw, exportError: exp.threw ? exp.error : null, inspectSucceeded: inspect.threw === false, integrity, ordinaryThrew: ro.threw, coldThrew: rc.threw, facadeThrew: rf.threw, liveUnchangedByRestores: same(beforeO, snap(dstO)) && same(beforeC, snap(dstC)) && same(beforeF, snap(dstF)), violates }
  }
  record('C-03 real export never presents unrecoverable ambiguous-empty backup as valid', !violation, out)
})

T('C-04 real export with progress API also replicates C-03 (same buildLifeMemoryBackup path)', async () => {
  const state = ambiguousForms('export-progress')['partial-policy-export-progress']
  const src = mkdir('c04-src'); writeFile(src, NAME, text(state)); writeFile(src, 'life-memory/episodic.json', episodic)
  const exp = await dataBackup.createLifeMemoryBackupWithProgress(src, async () => {}).then(v => ({ threw: false, value: v })).catch(e => ({ threw: true, error: String(e?.message || e) }))
  let inspect = { threw: true }
  if (!exp.threw) inspect = tryCall(() => dataBackup.inspectLifeMemoryBackup(exp.value))
  const dst = mkdir('c04-dst'); writeFile(dst, NAME, liveState([LIVE]))
  const ro = exp.threw ? { threw: true, error: 'no bundle' } : tryCall(() => dataBackup.restoreLifeMemoryBackup(dst, exp.value))
  const ok = exp.threw || inspect.threw || !ro.threw
  record('C-04 progress export API never presents unrecoverable ambiguous-empty backup as valid', ok, { exportSucceeded: !exp.threw, exportError: exp.threw ? exp.error : null, inspectSucceeded: !inspect.threw, integrity: inspect.threw ? null : inspect.value.integrity, restoreThrew: ro.threw, restoreError: ro.error })
})


T('C-05 real export with legacy source + ambiguous canonical rejects instead of emitting bundle', () => {
  const src = mkdir('c05-src'); writeFile(src, NAME, ambiguousForms('c05')['missing-pending-c05']); writeFile(src, 'life-memory/episodic.json', episodic); writeFile(src, 'long-term-memory/session-old.json', legacySession)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  const ok = exp.threw && /无法判定/.test(exp.error)
  record('C-05 real export legacy+ambiguous rejects', ok, { exportThrew: exp.threw, error: exp.error })
})

T('C-06 real export corrupted canonical JSON rejects instead of emitting bundle', () => {
  const src = mkdir('c06-src'); writeFile(src, NAME, '{"version":3,'); writeFile(src, 'life-memory/episodic.json', episodic)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  const ok = exp.threw
  record('C-06 real export corrupted canonical rejects', ok, { exportThrew: exp.threw, error: exp.error })
})

T('C-07 real export empty profile yields exact placeholder backup that restores as legal empty', () => {
  const src = mkdir('c07-src'); writeFile(src, 'life-memory/episodic.json', episodic)
  const exp = tryCall(() => dataBackup.createLifeMemoryBackup(src))
  let ins = { threw: true }, canonicalKeys = null, ro = { threw: true }
  if (!exp.threw) {
    ins = tryCall(() => dataBackup.inspectLifeMemoryBackup(exp.value))
    canonicalKeys = Object.keys(JSON.parse(exp.value.files[NAME])).sort()
    const dst = mkdir('c07-dst'); writeFile(dst, NAME, liveState([LIVE]))
    ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dst, exp.value); return readIdentity(dst) })
  }
  const ok = !exp.threw && !ins.threw && ins.value.integrity === 'sha256-verified' && same(canonicalKeys, ['deleted','memories','migration','policy','scope','traces','version']) && !ro.threw && ro.value.memories.length === 0
  record('C-07 real export empty profile legal placeholder roundtrip', ok, { exportThrew: exp.threw, exportError: exp.error, inspectThrew: ins.threw, integrity: ins.threw ? null : ins.value.integrity, canonicalKeys, ordinaryThrew: ro.threw, ordinaryError: ro.error })
})

await Promise.all(pending)
const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ summary: { label, total: results.length, passed: results.length - failed.length, failed: failed.length, failedIds: failed.map(r => r.id) } }))
process.exitCode = failed.length ? 1 : 0
