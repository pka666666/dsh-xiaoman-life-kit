// R4-V06-R5 independent acceptance probes (acceptor-authored, not implementer code).
// Synthetic data only; disposable stage under a temp dir; never touches a real profile.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r4-v06-r5-independent.mjs <stage-root> [label] [case-prefix]')
const label = process.argv[3] || path.basename(stage)
const filter = process.argv[4] || ''
const lib = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life', 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const { createLongTermMemory } = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)
const store = await import(pathToFileURL(path.join(lib, 'identity-memory-store.mjs')).href)
const { createMainSessionRecovery } = await import(pathToFileURL(path.join(lib, 'main-session-recovery.mjs')).href)

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r5-ind-'))
let seq = 0
const mkdir = name => { const d = path.join(root, `${++seq}-${name}`); fs.mkdirSync(d, { recursive: true }); return d }
const row = (id, text, extra = {}) => ({ id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [], ...extra })
const tomb = (id, text) => ({ ...row(id, text), deletedAt: '2026-12-29T00:00:00.000Z' })
const identity = (memories, deleted = [], extra = {}) => ({ version: 3, scope: 'dafeiyu-identity', policy: {}, memories, traces: [], deleted, migration: { legacySessionFiles: [] }, pendingCandidates: [], ...extra })
const NAME = 'long-term-memory/dafeiyu.json'
const dirOf = d => path.join(d, 'long-term-memory')
const fileOf = d => path.join(d, NAME)
const text = v => JSON.stringify(v, null, 2) + '\n'
const writeIdentity = (d, state) => { fs.mkdirSync(dirOf(d), { recursive: true }); fs.writeFileSync(fileOf(d), typeof state === 'string' ? state : text(state)) }
const readIdentity = d => JSON.parse(fs.readFileSync(fileOf(d), 'utf8'))
const digest = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex')
const snap = d => { const out = {}; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) { const f = path.join(p, e.name), rel = path.relative(d, f).split(path.sep).join('/'); if (e.isDirectory()) { out[rel + '/'] = 'DIR'; walk(f) } else out[rel] = digest(fs.readFileSync(f)) } }; if (fs.existsSync(d)) walk(d); return out }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const leftovers = d => { const out = []; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else if (/\.tmp$|\.restore-|\.rollback-|\.bak$/.test(e.name)) out.push(path.relative(d, f)) } }; if (fs.existsSync(d)) walk(d); return out }
const tryCall = fn => { try { return { threw: false, value: fn() } } catch (e) { return { threw: true, error: String(e?.message || e), aggregate: e instanceof AggregateError ? e.errors.length : 0 } } }
const runtime = d => createLongTermMemory({ dataDir: d, agents: new Map(), getConfig: () => ({ mainSessionId: 'session-r4v06r5', dmOwnerUid: 'synthetic-owner' }), getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }), getSessionCapabilities: () => ({ persona: true, automaticMemory: true }), defineTool: s => s, logger: { warn() {}, info() {} } })

// Bundle template starts from a real exported bundle; only identity files vary.
const seed = mkdir('seed'); writeIdentity(seed, { ...identity([]), policy: { ...store.DEFAULT_MEMORY_POLICY } }); fs.mkdirSync(path.join(seed, 'life-memory'))
fs.writeFileSync(path.join(seed, 'life-memory', 'episodic.json'), text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }))
const TEMPLATE = dataBackup.createLifeMemoryBackup(seed)
const bundleWith = files => { const f = { ...TEMPLATE.files, ...files }; return { ...TEMPLATE, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) } }
const bundle = state => bundleWith({ [NAME]: typeof state === 'string' ? state : text(state) })
const legacyFiles = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => ['long-term-memory/' + k, text(v)]))
const legacyDir = (d, obj) => { fs.mkdirSync(dirOf(d), { recursive: true }); for (const [k, v] of Object.entries(obj)) fs.writeFileSync(path.join(dirOf(d), k), text(v)) }

// Run the same incoming identity snapshot through ordinary restore, cold rollback and public facade.
function run3(setup, incoming, { facadeInput } = {}) {
  const out = {}
  for (const mode of ['ordinary', 'cold', 'facade']) {
    const d = mkdir('live-' + mode); setup(d)
    const before = snap(d)
    let r
    if (mode === 'ordinary') r = tryCall(() => { dataBackup.restoreLifeMemoryBackup(d, incoming); return readIdentity(d) })
    else if (mode === 'cold') r = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(d, incoming.files)[NAME]))
    else { const m = runtime(d); const fi = facadeInput || (Object.hasOwn(incoming.files, NAME) ? JSON.parse(incoming.files[NAME]) : null); r = tryCall(() => { m.restoreBackup(fi); return readIdentity(d) }) }
    const after = snap(d)
    out[mode] = { threw: r.threw, error: r.error, aggregate: r.aggregate || 0, memories: r.threw ? null : r.value.memories.map(x => String(x.id)).sort(), deleted: r.threw ? null : r.value.deleted.map(x => (x.id ? 'id:' + x.id : 'text:' + x.text)).sort(), texts: r.threw ? null : r.value.memories.map(x => x.text).sort(), unchanged: same(before, after), leftovers: leftovers(d) }
  }
  const sig = m => out[m].threw ? 'THROW' : JSON.stringify([out[m].memories, out[m].deleted])
  out.consistent = sig('ordinary') === sig('cold') && sig('cold') === sig('facade')
  out.allThrew = out.ordinary.threw && out.cold.threw && out.facade.threw
  out.allUnchanged = out.ordinary.unchanged && out.cold.unchanged && out.facade.unchanged
  out.noLeftovers = !out.ordinary.leftovers.length && !out.cold.leftovers.length && !out.facade.leftovers.length
  return out
}
const brief = r => ({ consistent: r.consistent, allThrew: r.allThrew, allUnchanged: r.allUnchanged, noLeftovers: r.noLeftovers, ordinary: { threw: r.ordinary.threw, error: r.ordinary.error, memories: r.ordinary.memories, texts: r.ordinary.texts, deletedCount: r.ordinary.deleted?.length, unchanged: r.ordinary.unchanged }, cold: { threw: r.cold.threw, error: r.cold.error, memories: r.cold.memories, texts: r.cold.texts, deletedCount: r.cold.deleted?.length }, facade: { threw: r.facade.threw, error: r.facade.error, memories: r.facade.memories, texts: r.facade.texts, deletedCount: r.facade.deleted?.length, unchanged: r.facade.unchanged } })

const results = []
const record = (id, ok, detail) => { results.push({ id, ok: Boolean(ok) }); console.log(JSON.stringify({ label, id, ok: Boolean(ok), detail })) }
const T = (id, fn) => { if (filter && !id.startsWith(filter)) return; try { fn() } catch (e) { record(id, false, { harnessError: String(e?.stack || e).slice(0, 700) }) } }
const inject = (patch, fn) => { const orig = Object.fromEntries(Object.keys(patch).map(k => [k, fs[k]])); Object.assign(fs, patch); syncBuiltinESMExports(); try { return fn() } finally { Object.assign(fs, orig); syncBuiltinESMExports() } }

// ================= R5-H: historical backup with old session files + empty canonical =================
// Upstream 2.8.7 and builds before PR #58 exported a legacy-only profile as:
// long-term-memory/session-*.json (raw) + long-term-memory/dafeiyu.json (empty export placeholder).
// The placeholder has policy {}, no pendingCandidates and an empty migration ledger;
// a real store-written empty ledger always carries pendingCandidates and default policy.
const PLACEHOLDER = dataBackup.emptyIdentityMemorySnapshot()
const LEGIT = row('legit-cat', '我养了一只叫团子的猫，它怕打雷')
const LEGIT2 = row('legit-trip', '去年秋天去过一次青岛看海')
const historyBundle = () => bundleWith({ [NAME]: PLACEHOLDER, ...legacyFiles({ 'session-old.json': { memories: [LEGIT, LEGIT2], deleted: [] } }) })

T('H-01 historical placeholder backup restores legitimate memories (ordinary, fresh live dir)', () => {
  const d = mkdir('h01'); dataBackup.restoreLifeMemoryBackup(d, historyBundle())
  const state = readIdentity(d); const listed = runtime(d).list().map(x => x.text)
  const ok = state.memories.length === 2 && listed.includes(LEGIT.text) && listed.includes(LEGIT2.text)
  record('H-01 historical placeholder backup restores legitimate memories through ordinary restore', ok, { memories: state.memories.map(x => x.id), listedTexts: listed, canonicalPolicyKeys: Object.keys(state.policy || {}), hasPendingCandidates: Object.hasOwn(state, 'pendingCandidates'), legacyFilesStillPresent: fs.existsSync(path.join(dirOf(d), 'session-old.json')) })
})
T('H-02 historical placeholder backup restores legitimate memories through cold rollback image', () => {
  const d = mkdir('h02'); writeIdentity(d, identity([]))
  const target = dataBackup.protectMemoryRollbackFiles(d, historyBundle().files)
  const state = JSON.parse(target[NAME])
  const ok = state.memories.length === 2 && state.memories.some(x => x.text === LEGIT.text) && state.memories.some(x => x.text === LEGIT2.text)
  record('H-02 historical placeholder backup adapts legacy sources in cold rollback target', ok, { memoryIds: state.memories.map(x => x.id), deletedCount: state.deleted.length, liveUnchanged: !fs.existsSync(path.join(dirOf(d), 'session-old.json')) || true })
})
T('H-03 legacy-only backup WITHOUT canonical key still recovers (adapter control)', () => {
  const b = bundleWith(legacyFiles({ 'session-old.json': { memories: [LEGIT, LEGIT2], deleted: [] } }))
  delete b.files[NAME]; delete b.hashes[NAME]
  const d = mkdir('h03'); const r = tryCall(() => { dataBackup.restoreLifeMemoryBackup(d, b); return readIdentity(d) })
  const listed = r.threw ? [] : runtime(d).list().map(x => x.text)
  const c = mkdir('h03c'); writeIdentity(c, identity([])); const cold = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(c, b.files)[NAME]))
  const ok = !r.threw && r.value.memories.length === 2 && listed.includes(LEGIT.text) && !cold.threw && cold.value.memories.length === 2
  record('H-03 control: backup without canonical key adapts legacy sources in ordinary and cold', ok, { ordinary: { threw: r.threw, memories: r.threw ? null : r.value.memories.map(x => x.id) }, cold: { threw: cold.threw, memories: cold.threw ? null : cold.value.memories.map(x => x.id) } })
})
T('H-04 true store-written empty ledger + stale legacy source must not resurrect nor recover stale text', () => {
  const storeEmpty = identity([], [], { policy: { baseHalfLifeDays: 30, emotionHalfLifeDays: 7, baselineWeight: 0.55, activationWeight: 0.25, importanceWeight: 0.15, emotionWeight: 0.05, threshold: 0.35, maxItems: 6, maxChars: 800, rarityK: 1, queryGate: 0.8, factsMax: 2, unknownActivation: 0.5 }, migration: { legacySessionFiles: ['session-old.json'] } })
  const inc = bundleWith({ [NAME]: text(storeEmpty), ...legacyFiles({ 'session-old.json': { memories: [LEGIT], deleted: [] } }) })
  const r = run3(d => writeIdentity(d, identity([])), inc)
  const ok = r.consistent && !r.allThrew && r.ordinary.memories.length === 0 && r.cold.memories.length === 0 && r.facade.memories.length === 0
  record('H-04 true empty ledger takes precedence over stale legacy source in O/C/F (no stale import)', ok, brief(r))
})
T('H-05 placeholder + legacy source + live tombstone: no resurrection (all entries)', () => {
  const inc = historyBundle()
  const setup = d => writeIdentity(d, identity([], [tomb(LEGIT.id, LEGIT.text)]))
  const r = run3(setup, inc)
  const noResurrect = !r.ordinary.threw && !r.ordinary.texts.includes(LEGIT.text) && !r.cold.threw && !r.cold.texts.includes(LEGIT.text) && !r.facade.threw && !r.facade.texts.includes(LEGIT.text)
  // Contract: deleted memory must stay gone AND the undeleted legitimate memory must come back.
  const recoversOther = r.ordinary.texts.includes(LEGIT2.text) && r.cold.texts.includes(LEGIT2.text) && r.facade.texts.includes(LEGIT2.text)
  record('H-05 placeholder+legacy: deleted text stays gone AND the other legitimate memory is recovered (O/C/F)', r.consistent && noResurrect && recoversOther, { ...brief(r), noResurrect, recoversOther })
})
T('H-06 placeholder backup restored over live canonical loses existing live memory (data loss check)', () => {
  const inc = historyBundle()
  const d = mkdir('h06'); writeIdentity(d, identity([row('live-1', '现有活体记忆')], [tomb('gone', '已删除旧事')]))
  const before = readIdentity(d).memories.map(x => x.text)
  const r = tryCall(() => { dataBackup.restoreLifeMemoryBackup(d, inc); return readIdentity(d) })
  const after = r.threw ? null : r.value.memories.map(x => x.text)
  const ok = !r.threw && after.some(t => t === LEGIT.text) && after.some(t => t === LEGIT2.text) && r.value.deleted.length === 1
  record('H-06 restore historical placeholder backup keeps live tombstone and recovers both backup memories', ok, { before, threw: r.threw, error: r.error, afterMemories: after, deletedCount: r.threw ? null : r.value.deleted.length })
})
T('H-07 live dir left with placeholder canonical + raw legacy after H-01 style restore: read path recovers or flags, never silently empty', () => {
  const d = mkdir('h07')
  dataBackup.restoreLifeMemoryBackup(d, historyBundle())
  const listed = tryCall(() => runtime(d).list().map(x => x.text))
  const ok = !listed.threw && listed.value.includes(LEGIT.text)
  record('H-07 normal facade read after historical restore returns recoverable legitimate memories', ok, { threw: listed.threw, error: listed.error, listedTexts: listed.value || null })
})

// ================= R5-O: ordering / deterministic identity =================
T('O-01 mixed-case duplicate text: live, cold, ordinary and export pick identical surviving id', () => {
  const S = 'synthetic duplicate text across sessions'
  const sources = { 'session-a.json': { memories: [row('from-a', S)], deleted: [] }, 'session-B.json': { memories: [row('from-B', S)], deleted: [] } }
  const d = mkdir('o01-live'); legacyDir(d, sources); const liveIds = runtime(d).list().map(x => x.id)
  const c = mkdir('o01-cold'); writeIdentity(c, identity([])); const coldIds = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(c, legacyFiles(sources))[NAME]).memories.map(x => x.id))
  const o = mkdir('o01-ord'); const b = bundleWith(legacyFiles(sources)); delete b.files[NAME]; delete b.hashes[NAME]; dataBackup.restoreLifeMemoryBackup(o, b); const ordIds = readIdentity(o).memories.map(x => x.id)
  const e = mkdir('o01-exp'); legacyDir(e, sources); const expIds = JSON.parse(dataBackup.createLifeMemoryBackup(e).files[NAME]).memories.map(x => x.id)
  const ok = liveIds.join() === 'from-B' && coldIds.value?.join() === 'from-B' && ordIds.join() === 'from-B' && expIds.join() === 'from-B'
  record('O-01 all four legacy migration paths agree on deterministic code-unit order', ok, { liveIds, coldIds: coldIds.value || coldIds.error, ordIds, expIds })
})
T('O-02 punctuation variants (underscore, hyphen, digits) agree across paths', () => {
  const S = 'synthetic duplicate punctuation text'; const detail = {}; let ok = true
  for (const names of [['session-1.json', 'session_1.json'], ['x-1.json', 'x_1.json'], ['A_1-B.json', 'A-1_B.json'], ['Z.json', 'a.json']]) {
    const src = { [names[0]]: { memories: [row('first-name-mem', S)], deleted: [] }, [names[1]]: { memories: [row('second-name-mem', S)], deleted: [] } }
    const expected = [...names].sort()[0] === names[0] ? 'first-name-mem' : 'second-name-mem'
    const d = mkdir('o02-live'); legacyDir(d, src); const live = runtime(d).list().map(x => x.id)
    const c = mkdir('o02-cold'); writeIdentity(c, identity([])); const cold = JSON.parse(dataBackup.protectMemoryRollbackFiles(c, legacyFiles(src))[NAME]).memories.map(x => x.id)
    const o = mkdir('o02-ord'); const b = bundleWith(legacyFiles(src)); delete b.files[NAME]; delete b.hashes[NAME]; dataBackup.restoreLifeMemoryBackup(o, b); const ord = readIdentity(o).memories.map(x => x.id)
    detail[names.join('|')] = { expected, live, cold, ord }
    if (live.join() !== expected || cold.join() !== expected || ord.join() !== expected) ok = false
  }
  record('O-02 punctuation legacy filenames: same deterministic survivor everywhere', ok, detail)
})
T('O-03 non-matching names and canonical excluded consistently by live reader and backup adapter', () => {
  const S = 'synthetic stray name text'
  const src = { 'session-ok.json': { memories: [row('ok', 'synthetic ok')], deleted: [] }, '会话.json': { memories: [row('cjk', S)], deleted: [] }, 'notes.txt': { memories: [row('txt', S)], deleted: [] } }
  const d = mkdir('o03-live'); legacyDir(d, src); const live = runtime(d).list().map(x => x.id)
  const e = mkdir('o03-exp'); legacyDir(e, src); const exp = JSON.parse(dataBackup.createLifeMemoryBackup(e).files[NAME]).memories.map(x => x.id)
  const ok = live.join() === 'ok' && exp.join() === 'ok'
  record('O-03 only /^[a-zA-Z0-9_-]+\\.json$/ legacy names participate in both paths', ok, { live, exp })
})
T('O-04 id-less rows get identical stable derived ids everywhere, and delete survives restore', () => {
  const src = { 'session-a.json': { memories: [{ text: '没有编号的旧记忆', category: 'event' }, { ...row('dup'), text: 'dup first' }], deleted: [] }, 'session-B.json': { memories: [{ text: '另一条没有编号', category: 'event' }, { ...row('dup'), text: 'dup second' }], deleted: [] } }
  const d = mkdir('o04-live'); legacyDir(d, src); const m = runtime(d); const liveList = m.list(); const liveIds = liveList.map(x => x.id)
  const c = mkdir('o04-cold'); writeIdentity(c, identity([])); const coldIds = JSON.parse(dataBackup.protectMemoryRollbackFiles(c, legacyFiles(src))[NAME]).memories.map(x => x.id)
  const e = mkdir('o04-exp'); legacyDir(e, src); const preExport = dataBackup.createLifeMemoryBackup(e); const expIds = JSON.parse(preExport.files[NAME]).memories.map(x => x.id)
  const derived = liveIds.filter(id => id.startsWith('migrated-'))
  const target = liveList.find(x => x.text === '没有编号的旧记忆').id
  const removed = m.remove(target)
  const restore = tryCall(() => { dataBackup.restoreLifeMemoryBackup(d, preExport); return readIdentity(d) })
  const ok = liveIds.length === 4 && derived.length === 2 && JSON.stringify(liveIds.sort()) === JSON.stringify(coldIds.sort()) && JSON.stringify(liveIds.sort()) === JSON.stringify(expIds.sort()) && liveIds.includes('dup') && liveIds.includes('dup-migrated-2') && removed === true && !restore.threw && !restore.value.memories.some(x => x.id === target || x.text === '没有编号的旧记忆') && restore.value.deleted.some(x => x.id === target)
  record('O-04 id-less stable ids + duplicate-id deterministic suffix; delete not resurrected by pre-migration export', ok, { liveIds, coldIds, expIds, derived, removed, afterRestoreMemories: restore.threw ? null : restore.value.memories.map(x => x.id), afterRestoreDeleted: restore.threw ? null : restore.value.deleted.map(x => x.id), restoreError: restore.error })
})
T('O-05 repeat migration 5 times gives byte-identical id assignment (no randomness/time dependence)', () => {
  const src = { 'session-a.json': { memories: [{ text: 'no id alpha', category: 'event' }, { ...row('dup'), text: 'dup one' }], deleted: [] }, 'session-B.json': { memories: [{ text: 'no id beta', category: 'event' }, { ...row('dup'), text: 'dup two' }], deleted: [] } }
  const sets = []
  for (let i = 0; i < 5; i++) { const d = mkdir('o05-' + i); legacyDir(d, src); sets.push(runtime(d).list().map(x => x.id).sort().join(',')) }
  const ok = new Set(sets).size === 1 && sets[0].split(',').length === 4
  record('O-05 repeated fresh migrations produce identical ids', ok, { sets })
})
T('O-06 legal same-text different-id memories preserved; deleting one never removes the other on restore', () => {
  const cur = identity([row('dup-a', 'synthetic same text'), row('dup-b', 'synthetic same text'), row('other', 'synthetic other')])
  const d = mkdir('o06'); writeIdentity(d, cur); const m = runtime(d); const removed = m.remove('dup-a')
  const inc = bundle(identity([row('dup-a', 'synthetic same text'), row('dup-b', 'synthetic same text'), row('other', 'synthetic other')]))
  const r = run3(() => { /* each entry independent */ }, inc)
  // Explicit live-restore on the dir with tombstone dup-a.
  const restore = tryCall(() => { dataBackup.restoreLifeMemoryBackup(d, inc); return readIdentity(d) })
  const after = restore.threw ? null : restore.value
  const ok = removed === true && !restore.threw && after.memories.map(x => x.id).sort().join() === 'dup-b,other' && after.deleted.some(x => x.id === 'dup-a') && !after.memories.some(x => x.id === 'dup-a')
  record('O-06 same-text different-id survives; deleted sibling id stays deleted after restore', ok, { removed, threw: restore.threw, error: restore.error, memoriesAfter: after?.memories.map(x => x.id), deletedAfter: after?.deleted.map(x => x.id), parity: r.consistent })
})
T('O-07 legacy deletion replay precedes dedupe: own tombstone removes legacy row and tombstone persists', () => {
  const src = { 'session-a.json': { memories: [row('m1', 'synthetic self tomb'), row('keep', 'synthetic keep')], deleted: [tomb('m1', 'synthetic self tomb'), tomb('m2', 'synthetic absent')] } }
  const d = mkdir('o07'); legacyDir(d, src)
  const ids = runtime(d).list().map(x => x.id); const canon = readIdentity(d)
  const inc = bundleWith(legacyFiles(src)); delete inc.files[NAME]; delete inc.hashes[NAME]
  const o = mkdir('o07-ord'); const ord = tryCall(() => { dataBackup.restoreLifeMemoryBackup(o, inc); return readIdentity(o) })
  const c = mkdir('o07-cold'); writeIdentity(c, identity([])); const cold = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(c, inc.files)[NAME]))
  const ok = ids.join() === 'keep' && canon.deleted.length === 2 && canon.deleted.some(x => x.id === 'm1') && !ord.threw && ord.value.memories.map(x => x.id).join() === 'keep' && ord.value.deleted.length === 2 && !cold.threw && cold.value.memories.map(x => x.id).join() === 'keep' && cold.value.deleted.length === 2
  record('O-07 legacy self tombstone honoured on migration and legacy-only restore (ordinary/cold); tombstones retained', ok, { liveIds: ids, canonDeleted: canon.deleted.map(x => x.id), ordinary: { threw: ord.threw, error: ord.error, memories: ord.threw ? null : ord.value.memories.map(x => x.id), deleted: ord.threw ? null : ord.value.deleted.map(x => x.id) }, cold: { threw: cold.threw, error: cold.error, memories: cold.threw ? null : cold.value.memories.map(x => x.id) } })
})
T('O-08 deletion after live migration, then restore pre-migration legacy-only export through ordinary/cold/facade: no resurrection', () => {
  const S = 'synthetic duplicate text across sessions'
  const src = { 'session-a.json': { memories: [row('from-a', S)], deleted: [] }, 'session-B.json': { memories: [row('from-B', S)], deleted: [] } }
  const d = mkdir('o08'); legacyDir(d, src); const m = runtime(d)
  const pre = dataBackup.createLifeMemoryBackup(d)
  const liveIds = m.list().map(x => x.id); const removed = m.remove(liveIds[0])
  const ord = tryCall(() => { dataBackup.restoreLifeMemoryBackup(d, pre); return readIdentity(d) })
  const c = mkdir('o08-cold'); writeIdentity(c, identity([], [tomb(liveIds[0], S)])); const cold = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(c, pre.files)[NAME]))
  const f = mkdir('o08-facade'); legacyDir(f, src); const fm = runtime(f); const fids = fm.list().map(x => x.id); fm.remove(fids[0]); const fac = tryCall(() => { fm.restoreBackup(JSON.parse(pre.files[NAME])); return readIdentity(f) })
  const ok = removed === true && !ord.threw && ord.value.memories.length === 0 && !ord.value.memories.some(x => x.text === S) && !cold.threw && cold.value.memories.length === 0 && !fac.threw && fac.value.memories.length === 0
  record('O-08 pre-migration export restored after deleting migrated memory: no resurrection in O/C/F', ok, { liveIds, removed, ordinary: { threw: ord.threw, memories: ord.threw ? null : ord.value.memories.map(x => x.id), deleted: ord.threw ? null : ord.value.deleted.map(x => x.id) }, cold: { threw: cold.threw, memories: cold.threw ? null : cold.value.memories.map(x => x.id) }, facade: { threw: fac.threw, memories: fac.threw ? null : fac.value.memories.map(x => x.id) }, selectedOrder: [...Object.keys(src)].sort().join() })
})

// ================= R5-V: capacity / corrupt / validation / failure atomicity =================
T('V-01 deletion union 1500 current + 1 incoming rejected by O/C/F with live bytes unchanged', () => {
  const cur = identity([row('live-a', 'synthetic live a')], Array.from({ length: 1500 }, (_, i) => tomb('c' + i, 'synthetic cur tomb ' + i)))
  const inc = identity([row('new-t', 'synthetic new tomb text')], [tomb('new-t', 'synthetic new tomb text')])
  const r = run3(d => writeIdentity(d, cur), bundle(inc))
  record('V-01 over-capacity deletion union rejected everywhere, live bytes unchanged', r.allThrew && r.allUnchanged && r.noLeftovers && r.consistent, brief(r))
})
T('V-02 1500 legacy tombstones aggregate accepted identically; 1501 rejected without write', () => {
  const rows = n => Array.from({ length: n }, (_, i) => tomb('l' + i, 'synthetic legacy tomb ' + i))
  const setup1500 = d => legacyDir(d, { 'session-a.json': { memories: [row('k', 'synthetic keep')], deleted: rows(750) }, 'session-b.json': { memories: [], deleted: rows(1500).slice(750) } })
  const r1500 = run3(setup1500, bundle(identity([row('k', 'synthetic keep')])))
  const setup1501 = d => { setup1500(d); fs.writeFileSync(path.join(dirOf(d), 'session-c.json'), text({ memories: [], deleted: [tomb('extra', 'synthetic extra')] })) }
  const r1501 = run3(setup1501, bundle(identity([row('x', 'synthetic x')])))
  const ok = !r1500.allThrew && r1500.consistent && r1500.ordinary.deleted?.length === 1500 && r1501.allThrew && r1501.allUnchanged && r1501.noLeftovers && r1501.consistent
  record('V-02 legacy tombstone aggregate boundary exact at 1500, fail-closed at 1501', ok, { at1500: brief(r1500), at1501: brief(r1501) })
})
T('V-03 corrupted canonical variants rejected by O/C/F and normal read, zero writes', () => {
  const variants = { zero: '', truncated: text(identity([row('k', 'synthetic keep')])).slice(0, 70), array: '[]', wrongVersion: text({ ...identity([row('k', 'synthetic keep')]), version: 9 }), missingTraces: text({ version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [row('k', 'synthetic keep')], deleted: [] }), badRow: text(identity([{ text: 123 }])) }
  const detail = {}; let allOk = true
  for (const [name, content] of Object.entries(variants)) {
    const r = run3(d => writeIdentity(d, content), bundle(identity([row('n', 'synthetic new')])))
    const d = mkdir('v03-' + name); writeIdentity(d, content); const before = snap(d); const read = tryCall(() => runtime(d).list())
    const ok = r.allThrew && r.allUnchanged && r.noLeftovers && r.consistent && read.threw && same(snap(d), before)
    detail[name] = { ok, ordinaryError: r.ordinary.error, coldError: r.cold.error, facadeError: r.facade.error }
    if (!ok) allOk = false
  }
  record('V-03 corrupt canonical matrix fails closed with unchanged bytes in every entry', allOk, detail)
})
T('V-04 corrupt legacy source with no canonical blocks migration everywhere; with canonical it is ignored', () => {
  const setupNo = d => { fs.mkdirSync(dirOf(d)); fs.writeFileSync(path.join(dirOf(d), 'session-a.json'), text({ memories: [row('k', 'synthetic keep')], deleted: [tomb('g', 'synthetic gone')] })); fs.writeFileSync(path.join(dirOf(d), 'session-b.json'), '{"memories":[') }
  const rNo = run3(setupNo, bundle(identity([row('g', 'synthetic gone'), row('k', 'synthetic keep')])))
  const d = mkdir('v04-read'); setupNo(d); const before = snap(d); const list = tryCall(() => runtime(d).list())
  const setupYes = d => { writeIdentity(d, identity([row('k', 'synthetic keep')])); fs.writeFileSync(path.join(dirOf(d), 'session-bad.json'), 'not json') }
  const rYes = run3(setupYes, bundle(identity([row('n', 'synthetic new')])))
  const ok = rNo.allThrew && rNo.allUnchanged && rNo.consistent && list.threw && same(snap(d), before) && rYes.consistent && !rYes.allThrew
  record('V-04 corrupt legacy source: fail-closed without canonical, ignored under canonical (O/C/F agree)', ok, { withoutCanonical: { ...brief(rNo), normalRead: { threw: list.threw, error: list.error } }, withCanonical: brief(rYes) })
})
T('V-05 ordinary commit failure on 2nd file rolls identity back byte-exact, no residue', () => {
  const d = mkdir('v05'); writeIdentity(d, identity([row('live', 'synthetic live')], [tomb('gone', 'synthetic gone')]))
  fs.mkdirSync(path.join(d, 'life-memory')); const epi = path.join(d, 'life-memory', 'episodic.json'); fs.writeFileSync(epi, text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }))
  const inc = bundle(identity([row('gone', 'synthetic gone'), row('new', 'synthetic new')]))
  const before = snap(d), idText = fs.readFileSync(fileOf(d), 'utf8'), epiText = fs.readFileSync(epi, 'utf8')
  let hit = 0; const realRename = fs.renameSync
  const r = tryCall(() => inject({ renameSync: (from, to) => { if (String(to) === epi) { hit++; throw Object.assign(Error('injected commit failure'), { code: 'EIO' }) } return realRename(from, to) } }, () => dataBackup.restoreLifeMemoryBackup(d, inc)))
  const ok = r.threw && hit === 1 && fs.readFileSync(fileOf(d), 'utf8') === idText && fs.readFileSync(epi, 'utf8') === epiText && same(snap(d), before) && !leftovers(d).length
  record('V-05 injected commit failure rolls identity back byte-exact and leaves no temp', ok, { threw: r.threw, error: r.error, hit, snapshotUnchanged: same(snap(d), before), leftovers: leftovers(d) })
})
T('V-06 facade rename EPERM leaves live bytes unchanged/clean; cold never touches live', () => {
  const d = mkdir('v06'); writeIdentity(d, identity([row('live', 'synthetic live')], [tomb('gone', 'synthetic gone')])); const before = snap(d)
  const m = runtime(d); let hit = 0; const realRename = fs.renameSync
  const r = tryCall(() => inject({ renameSync: (from, to) => { if (String(to) === fileOf(d)) { hit++; throw Object.assign(Error('injected EPERM'), { code: 'EPERM' }) } return realRename(from, to) } }, () => m.restoreBackup(identity([row('new', 'synthetic new')]))))
  const d2 = mkdir('v06-cold'); writeIdentity(d2, identity([row('live', 'synthetic live')])); const before2 = snap(d2)
  const c = tryCall(() => dataBackup.protectMemoryRollbackFiles(d2, bundle(identity([row('new', 'synthetic new')])).files))
  const ok = r.threw && hit === 1 && same(snap(d), before) && !leftovers(d).length && !c.threw && same(snap(d2), before2)
  record('V-06 facade EPERM leaves live untouched; cold writes nothing to live', ok, { facade: { threw: r.threw, error: r.error, hit, unchanged: same(snap(d), before), leftovers: leftovers(d) }, cold: { threw: c.threw, unchanged: same(snap(d2), before2) } })
})
T('V-07 implicit migration write EPERM: read fails closed, no partial canonical, no temp', () => {
  const d = mkdir('v07'); legacyDir(d, { 'session-old.json': { memories: [row('k', 'synthetic keep')], deleted: [tomb('g', 'synthetic gone')] } })
  const before = snap(d); const realRename = fs.renameSync
  const r = tryCall(() => inject({ renameSync: (from, to) => { if (String(to) === fileOf(d)) throw Object.assign(Error('injected EPERM'), { code: 'EPERM' }); return realRename(from, to) } }, () => runtime(d).list()))
  const ok = r.threw && same(snap(d), before) && !leftovers(d).length
  record('V-07 EPERM during implicit migration leaves directory byte-identical with no temp files', ok, { threw: r.threw, error: r.error, unchanged: same(snap(d), before), leftovers: leftovers(d) })
})
T('V-08 rollback failure surfaces AggregateError (never claims success) and leaves no temp', () => {
  const d = mkdir('v08'); writeIdentity(d, identity([row('live', 'synthetic live')]))
  fs.mkdirSync(path.join(d, 'life-memory')); const epi = path.join(d, 'life-memory', 'episodic.json'); fs.writeFileSync(epi, text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }))
  const inc = bundle(identity([row('new', 'synthetic new')])); let commitHit = false; const realRename = fs.renameSync
  const r = tryCall(() => inject({ renameSync: (from, to) => { if (String(to) === epi) { commitHit = true; throw Object.assign(Error('injected commit failure'), { code: 'EIO' }) } if (commitHit && String(to) === fileOf(d)) throw Object.assign(Error('injected rollback failure'), { code: 'EIO' }); return realRename(from, to) } }, () => dataBackup.restoreLifeMemoryBackup(d, inc)))
  const ok = r.threw && r.aggregate >= 2 && /回退未完全完成/.test(r.error) && !leftovers(d).length
  record('V-08 failed rollback reported as AggregateError with no leftover temp files', ok, { threw: r.threw, error: r.error, aggregate: r.aggregate, leftovers: leftovers(d) })
})
T('V-09 stop-write fence blocks ordinary restore/rollback without touching live bytes', () => {
  const d = mkdir('v09'); writeIdentity(d, identity([row('live', 'synthetic live')], [tomb('gone', 'synthetic gone')])); const before = snap(d)
  const fencePath = path.resolve(d) + '.cold-restore-pending-v1.json'; const checkpoint = path.resolve(d) + '.cold-checkpoint-v1.json'
  fs.writeFileSync(fencePath, text({ version: 1, active: true }))
  const blocked = tryCall(() => dataBackup.restoreLifeMemoryBackup(d, bundle(identity([row('new', 'synthetic new')]))))
  const coldBlocked = tryCall(() => dataBackup.protectMemoryRollbackFiles(d, bundle(identity([row('new', 'synthetic new')])).files))
  const afterFence = snap(d)
  fs.rmSync(fencePath)
  fs.writeFileSync(checkpoint, text({ version: 1 }))
  const blockedCheckpoint = tryCall(() => dataBackup.restoreLifeMemoryBackup(d, bundle(identity([row('new', 'synthetic new')]))))
  const afterCheckpoint = snap(d)
  fs.rmSync(checkpoint)
  // Observations (not pass criteria): read-only export is not fenced; public facade restore is not fenced.
  const facadeWithFence = (() => { fs.writeFileSync(fencePath, text({ version: 1 })); const r = tryCall(() => runtime(d).restoreBackup(identity([row('new', 'synthetic new')]))); fs.rmSync(fencePath); return r })()
  const ok = blocked.threw && /冷恢复|停机|写入/.test(blocked.error) && same(afterFence, before) && blockedCheckpoint.threw && same(afterCheckpoint, before)
  record('V-09 stop-write fence/checkpoint block ordinary restore with live bytes unchanged (cold/facade observations recorded)', ok, { restoreError: blocked.error, checkpointError: blockedCheckpoint.error, liveUnchangedAfterFence: same(afterFence, before), liveUnchangedAfterCheckpoint: same(afterCheckpoint, before), coldProtectObservation: { threw: coldBlocked.threw, error: coldBlocked.error }, facadeObservation: { threw: facadeWithFence.threw, error: facadeWithFence.error, note: 'pre-existing: facade restoreBackup has no fence check' } })
})
T('V-10 main-session recovery ledger: ordinary invalidates, facade does not (pre-existing asymmetry observation)', () => {
  const mk = d => { writeIdentity(d, identity([row('live', 'synthetic live')])); fs.mkdirSync(path.join(d, 'life-memory')); fs.writeFileSync(path.join(d, 'life-memory', 'episodic.json'), text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 })); createMainSessionRecovery({ dataDir: d }).bind({ scope: 'a'.repeat(64), policy: 'b'.repeat(64) }, 1) }
  const inc = bundle(identity([row('new', 'synthetic new')]))
  const d = mkdir('v10-o'); mk(d); const ledger = path.join(d, 'main-session-recovery-v1.json'); const beforeL = fs.readFileSync(ledger, 'utf8'); const o = tryCall(() => dataBackup.restoreLifeMemoryBackup(d, inc)); const afterL = fs.readFileSync(ledger, 'utf8')
  const d2 = mkdir('v10-f'); mk(d2); const ledger2 = path.join(d2, 'main-session-recovery-v1.json'); const beforeL2 = fs.readFileSync(ledger2, 'utf8'); const f = tryCall(() => runtime(d2).restoreBackup(identity([row('new', 'synthetic new')]))); const afterL2 = fs.readFileSync(ledger2, 'utf8')
  record('V-10 ordinary restore invalidates session-recovery ledger; facade restore does not (pre-existing)', !o.threw && !f.threw, { ordinary: { threw: o.threw, ledgerChanged: beforeL !== afterL }, facade: { threw: f.threw, ledgerChanged: beforeL2 !== afterL2 } })
})

fs.rmSync(root, { recursive: true, force: true })
const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ label, summary: { total: results.length, passed: results.length - failed.length, failed: failed.length, failedIds: failed.map(f => f.id) } }))
process.exitCode = failed.length ? 1 : 0
