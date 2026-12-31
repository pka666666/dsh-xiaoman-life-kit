// R4-V06-R4 independent acceptance probes (acceptor-authored, not from implementer).
// Synthetic data only, isolated temp dirs, disposable staged release. Never a user profile.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r4-v06-r4-independent.mjs <stage-root> [label] [case-filter]')
const label = process.argv[3] || path.basename(stage)
const filter = process.argv[4] || ''
const lib = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life', 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const { createLongTermMemory } = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)
const { createMainSessionRecovery } = await import(pathToFileURL(path.join(lib, 'main-session-recovery.mjs')).href)

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r4-ind-'))
let seq = 0
const mkdir = (name) => { const d = path.join(root, `${++seq}-${name}`); fs.mkdirSync(d, { recursive: true }); return d }
const row = (id, text, extra = {}) => ({ id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [], ...extra })
const tomb = (id, text) => ({ ...row(id, text), deletedAt: '2026-12-29T00:00:00.000Z' })
const identity = (memories, deleted = [], version = 3) => ({ version, scope: 'dafeiyu-identity', policy: {}, memories, traces: [], deleted, migration: { legacySessionFiles: [] } })
const NAME = 'long-term-memory/dafeiyu.json'
const dirOf = d => path.join(d, 'long-term-memory')
const fileOf = d => path.join(d, NAME)
const text = v => JSON.stringify(v, null, 2) + '\n'
const writeIdentity = (d, state) => { fs.mkdirSync(dirOf(d), { recursive: true }); fs.writeFileSync(fileOf(d), typeof state === 'string' ? state : text(state)) }
const readIdentity = d => JSON.parse(fs.readFileSync(fileOf(d), 'utf8'))
const digest = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex') // same convention as data-backup.mjs digest()
const snap = d => { const out = {}; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) { const f = path.join(p, e.name), rel = path.relative(d, f).split(path.sep).join('/'); if (e.isDirectory()) { out[rel + '/'] = 'DIR'; walk(f) } else out[rel] = digest(fs.readFileSync(f)) } }; if (fs.existsSync(d)) walk(d); return out }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const leftovers = d => { const out = []; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else if (/\.tmp$|\.restore-|\.rollback-|\.bak$/.test(e.name)) out.push(path.relative(d, f)) } }; if (fs.existsSync(d)) walk(d); return out }
const tryCall = fn => { try { return { threw: false, value: fn() } } catch (e) { return { threw: true, error: String(e?.message || e), aggregate: e instanceof AggregateError ? e.errors.length : 0 } } }
const runtime = d => createLongTermMemory({ dataDir: d, agents: new Map(), getConfig: () => ({ mainSessionId: 'session-r4v06r4', dmOwnerUid: 'synthetic-owner' }), getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }), getSessionCapabilities: () => ({ persona: true, automaticMemory: true }), defineTool: s => s, logger: { warn() {}, info() {} } })
const wrapped = (memory, createdAt = '2026-12-30T00:00:00.000Z') => ({ format: 'dsh-dafeiyu-identity-memory-backup', schema: 1, createdAt, memory })

// Bundle helpers: start from a real bundle so all non-identity files are valid.
const seed = mkdir('seed'); writeIdentity(seed, identity([])); fs.mkdirSync(path.join(seed, 'life-memory'))
fs.writeFileSync(path.join(seed, 'life-memory', 'episodic.json'), text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }))
const TEMPLATE = dataBackup.createLifeMemoryBackup(seed)
const bundleWith = (files) => { const f = { ...TEMPLATE.files, ...files }; return { ...TEMPLATE, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) } }
const bundle = (state) => bundleWith({ [NAME]: text(state) })
const legacyFiles = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => ['long-term-memory/' + k, text(v)]))

// Run one incoming bundle through the three recovery entries on identically seeded live dirs.
// setup(d) prepares the live dir. Returns per-mode outcome plus consistency verdict.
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
    out[mode] = { threw: r.threw, error: r.error, aggregate: r.aggregate || 0, memories: r.threw ? null : r.value.memories.map(x => String(x.id)).sort(), deleted: r.threw ? null : r.value.deleted.map(x => (x.id ? 'id:' + x.id : 'text:' + x.text)).sort(), unchanged: same(before, after), leftovers: leftovers(d), filesAfter: Object.keys(after) }
  }
  const sig = m => out[m].threw ? 'THROW' : JSON.stringify([out[m].memories, out[m].deleted])
  out.consistent = sig('ordinary') === sig('cold') && sig('cold') === sig('facade')
  out.allThrew = out.ordinary.threw && out.cold.threw && out.facade.threw
  out.allUnchanged = out.ordinary.unchanged && out.cold.unchanged && out.facade.unchanged
  out.noLeftovers = !out.ordinary.leftovers.length && !out.cold.leftovers.length && !out.facade.leftovers.length
  return out
}
const brief = r => ({ consistent: r.consistent, allThrew: r.allThrew, allUnchanged: r.allUnchanged, noLeftovers: r.noLeftovers, ordinary: { threw: r.ordinary.threw, error: r.ordinary.error, memories: r.ordinary.memories, deleted: r.ordinary.deleted?.length, unchanged: r.ordinary.unchanged }, cold: { threw: r.cold.threw, error: r.cold.error, memories: r.cold.memories, deleted: r.cold.deleted?.length }, facade: { threw: r.facade.threw, error: r.facade.error, memories: r.facade.memories, deleted: r.facade.deleted?.length, unchanged: r.facade.unchanged } })

const results = []
const record = (id, ok, detail) => { results.push({ id, ok: Boolean(ok) }); console.log(JSON.stringify({ label, id, ok: Boolean(ok), detail })) }
const T = (id, fn) => { if (filter && !id.startsWith(filter)) return; try { fn() } catch (e) { record(id, false, { harnessError: String(e?.stack || e).slice(0, 600) }) } }

// ---------- N-01 over-capacity must never cost a deletion record ----------
T('N-01a union 1500 current + 1 new backup tombstone', () => {
  const cur = identity([row('live-a', 'synthetic live a')], Array.from({ length: 1500 }, (_, i) => tomb('c' + i, 'synthetic cur tomb ' + i)))
  const inc = identity([row('new-t', 'synthetic new tomb text')], [tomb('new-t', 'synthetic new tomb text')])
  const r = run3(d => writeIdentity(d, cur), bundle(inc))
  record('N-01a deletion union 1500+1 rejected by O/C/F with live bytes unchanged', r.allThrew && r.allUnchanged && r.noLeftovers && r.consistent, brief(r))
})
T('N-01b normal remove() at 1500 tombstones; normal add() at 5000 memories', () => {
  const tobs = Array.from({ length: 1500 }, (_, i) => tomb('t' + i, 'synthetic tomb ' + i))
  const d = mkdir('n01b-remove'); writeIdentity(d, identity([row('alive', 'synthetic alive')], tobs)); const m = runtime(d); const before = snap(d)
  const rm = tryCall(() => m.remove('alive'))
  const removeOk = rm.threw && same(snap(d), before) && !leftovers(d).length
  const d2 = mkdir('n01b-add'); writeIdentity(d2, identity(Array.from({ length: 5000 }, (_, i) => row('m' + i, 'synthetic memory ' + i)), tobs.slice(0, 3)))
  const m2 = runtime(d2); const add = tryCall(() => m2.addManual('synthetic newest memory'))
  const after = readIdentity(d2)
  const addOk = add.threw === false && after.memories.length === 5000 && after.deleted.length === 3 && !after.memories.some(x => x.id === 'm0') && after.memories.some(x => x.text === 'synthetic newest memory')
  record('N-01b remove at full ledger fails closed unchanged; legacy-only add at 5000 evicts oldest memory (pre-existing policy), tombstones intact', removeOk && addOk, { remove: { threw: rm.threw, error: rm.error, unchanged: same(snap(d), before) }, add: { threw: add.threw, error: add.error, result: add.value, memories: after.memories.length, deleted: after.deleted.length, oldestEvicted: !after.memories.some(x => x.id === 'm0') } })
})
T('N-01c legacy aggregate exactly 1500 tombstones migrates; 1501 across two files rejected by O/C/F', () => {
  const rows = n => Array.from({ length: n }, (_, i) => tomb('l' + i, 'synthetic legacy tomb ' + i))
  const setup1500 = d => { fs.mkdirSync(dirOf(d)); fs.writeFileSync(path.join(dirOf(d), 'session-a.json'), text({ memories: [row('k', 'synthetic keep')], deleted: rows(750) })); fs.writeFileSync(path.join(dirOf(d), 'session-b.json'), text({ memories: [], deleted: rows(1500).slice(750) })) }
  const r1500 = run3(setup1500, bundle(identity([row('l0', 'synthetic legacy tomb 0'), row('k', 'synthetic keep')])))
  const ok1500 = !r1500.allThrew && r1500.consistent && r1500.ordinary.memories.join() === 'k' && r1500.ordinary.deleted.length === 1500
  const setup1501 = d => { setup1500(d); fs.writeFileSync(path.join(dirOf(d), 'session-c.json'), text({ memories: [], deleted: [tomb('extra', 'synthetic extra')] })) }
  const r1501 = run3(setup1501, bundle(identity([row('x', 'synthetic x')])))
  record('N-01c legacy aggregate 1500 accepted identically; 1501 rejected without writing canonical', ok1500 && r1501.allThrew && r1501.allUnchanged && r1501.noLeftovers && r1501.consistent, { at1500: brief(r1500), at1501: brief(r1501) })
})

// ---------- N-02 legacy session vs canonical conflict ----------
T('N-02a orphan legacy tombstone when canonical exists (canonical precedence, all entries agree)', () => {
  const setup = d => { writeIdentity(d, identity([row('x', 'synthetic orphan target'), row('k', 'synthetic keep')])); fs.writeFileSync(path.join(dirOf(d), 'session-orphan.json'), text({ memories: [], deleted: [tomb('x', 'synthetic orphan target')] })) }
  const r = run3(setup, bundle(identity([row('x', 'synthetic orphan target'), row('n', 'synthetic new')])))
  const normal = tryCall(() => runtime((() => { const d = mkdir('n02a-normal'); setup(d); return d })()).list().map(x => x.id))
  record('N-02a orphan legacy ledger ignored under canonical: O/C/F agree (x restored); normal read also keeps x', r.consistent && !r.allThrew && r.ordinary.memories.includes('x') && r.facade.memories.includes('x') && normal.value?.includes('x'), { ...brief(r), normalListIds: normal.value })
})
T('N-02b corrupt/oversized orphan legacy file is harmless while canonical exists', () => {
  const setup = d => { writeIdentity(d, identity([row('k', 'synthetic keep')])); fs.writeFileSync(path.join(dirOf(d), 'session-bad.json'), '{ this is not json') }
  const r = run3(setup, bundle(identity([row('n', 'synthetic new')])))
  const list = tryCall(() => { const d = mkdir('n02b-normal'); setup(d); return runtime(d).list().length })
  record('N-02b corrupt orphan ignored when canonical present: O/C/F succeed and agree; normal read ok', r.consistent && !r.allThrew && !list.threw, { ...brief(r), normalList: list })
})
T('N-02c corrupt legacy source with NO canonical fails closed on O/C/F and normal read, no canonical written', () => {
  const setup = d => { fs.mkdirSync(dirOf(d)); fs.writeFileSync(path.join(dirOf(d), 'session-a.json'), text({ memories: [row('k', 'synthetic keep')], deleted: [tomb('g', 'synthetic gone')] })); fs.writeFileSync(path.join(dirOf(d), 'session-b.json'), '{"memories":[') }
  const r = run3(setup, bundle(identity([row('g', 'synthetic gone'), row('k', 'synthetic keep')])))
  const d = mkdir('n02c-normal'); setup(d); const before = snap(d); const list = tryCall(() => runtime(d).list())
  record('N-02c one corrupt legacy source blocks migration: all entries and normal read throw, nothing written', r.allThrew && r.allUnchanged && r.consistent && list.threw && same(snap(d), before), { ...brief(r), normalRead: { threw: list.threw, error: list.error, unchanged: same(snap(d), before) } })
})
T('N-02d stray non-memory *.json in identity dir with no canonical', () => {
  const setup = d => { fs.mkdirSync(dirOf(d)); fs.writeFileSync(path.join(dirOf(d), 'notes.json'), text({ note: 'synthetic stray file' })) }
  const r = run3(setup, bundle(identity([row('n', 'synthetic new')])))
  const d = mkdir('n02d-normal'); setup(d); const list = tryCall(() => runtime(d).list())
  record('N-02d stray *.json without canonical: O/C/F fail closed consistently (availability observation, no data loss)', r.allThrew && r.allUnchanged && r.consistent && list.threw, { ...brief(r), normalRead: { threw: list.threw, error: list.error } })
})
T('N-02e legacy ordering: backup-side vs live-side migration of mixed-case session names', () => {
  const S = 'synthetic duplicate text across sessions'
  const a = { memories: [row('from-a', S)], deleted: [] }, b = { memories: [row('from-B', S)], deleted: [] }
  const files = { 'session-a.json': a, 'session-B.json': b }
  // Live-side migration (readIdentityState uses code-unit sort) via normal read
  const d = mkdir('n02e-live'); fs.mkdirSync(dirOf(d)); for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(dirOf(d), k), text(v))
  const liveIds = runtime(d).list().map(x => x.id)
  // Backup-side adaptation (identityBackupFiles uses localeCompare) through cold path on an empty live dir
  const empty = mkdir('n02e-empty'); fs.mkdirSync(dirOf(empty)); writeIdentity(empty, identity([]))
  const cold = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(empty, legacyFiles(files))[NAME]).memories.map(x => x.id))
  const ordinary = tryCall(() => { const o = mkdir('n02e-ord'); const lf = legacyFiles(files); const b = bundleWith(lf); delete b.files[NAME]; delete b.hashes[NAME]; dataBackup.restoreLifeMemoryBackup(o, b); return readIdentity(o).memories.map(x => x.id) })
  record('N-02e backup-side and live-side legacy migration pick the same surviving duplicate id', liveIds.join() === cold.value?.join() && liveIds.join() === ordinary.value?.join(), { liveSideMigrationIds: liveIds, backupSideColdIds: cold.value || cold.error, backupSideOrdinaryIds: ordinary.value || ordinary.error })
})
T('N-02f end-to-end: mixed-case legacy names, delete after live migration, restore pre-migration backup', () => {
  const S = 'synthetic duplicate text across sessions'
  const files = { 'session-a.json': { memories: [row('from-a', S)], deleted: [] }, 'session-B.json': { memories: [row('from-B', S)], deleted: [] } }
  const d = mkdir('n02f-live'); fs.mkdirSync(dirOf(d)); for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(dirOf(d), k), text(v))
  const m = runtime(d); const preBackup = dataBackup.createLifeMemoryBackup(d) // backup while still legacy-only (backup-side adaptation)
  const preIds = JSON.parse(preBackup.files[NAME]).memories.map(x => x.id)
  const liveIds = m.list().map(x => x.id) // live-side migration writes canonical
  const removed = liveIds.length === 1 ? m.remove(liveIds[0]) : false
  const afterRemove = readIdentity(d)
  const r = tryCall(() => dataBackup.restoreLifeMemoryBackup(d, preBackup))
  const after = r.threw ? null : readIdentity(d)
  const resurrected = Boolean(after?.memories.some(x => x.text === S))
  record('N-02f memory deleted after live migration stays deleted when the legacy-only backup is restored', removed && !r.threw && !resurrected, { backupSideIds: preIds, liveSideIds: liveIds, removed, tombstonesAfterRemove: afterRemove.deleted.map(x => x.id), restore: { threw: r.threw, error: r.error }, memoriesAfterRestore: after?.memories.map(x => x.id), resurrected })
})

// ---------- N-03 empty / corrupt / missing canonical ----------
const CANON = {
  'zero-byte': '', 'truncated-json': '{"version":3,"scope":"dafeiyu-identity","policy":{},"memories":[{"id":"k","text":"sy', 'json-array': '[]', 'json-null': 'null',
  'wrong-version': text({ ...identity([row('k', 'synthetic keep')]), version: 9 }), 'missing-traces': text({ version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [row('k', 'synthetic keep')], deleted: [] }),
  'bom-prefixed': '\ufeff' + text(identity([row('k', 'synthetic keep')])), 'not-object-row': text(identity([[ 'bad' ]])),
}
T('N-03 empty/corrupt canonical matrix: O/C/F and normal read fail closed with bytes unchanged', () => {
  const detail = {}; let allOk = true
  for (const [name, content] of Object.entries(CANON)) {
    const r = run3(d => writeIdentity(d, content), bundle(identity([row('n', 'synthetic new')])))
    const d = mkdir('n03-' + name); writeIdentity(d, content); const before = snap(d); const list = tryCall(() => runtime(d).list())
    const ok = r.allThrew && r.allUnchanged && r.noLeftovers && r.consistent && list.threw && same(snap(d), before)
    detail[name] = { ok, ordinaryError: r.ordinary.error, coldError: r.cold.error, facadeError: r.facade.error, normalReadError: list.error }
    if (!ok) allOk = false
  }
  record('N-03 damaged canonical matrix (8 variants) rejected everywhere, zero writes', allOk, detail)
})
T('N-03i canonical is a directory', () => {
  const setup = d => { fs.mkdirSync(fileOf(d), { recursive: true }) }
  const r = run3(setup, bundle(identity([row('n', 'synthetic new')])))
  record('N-03i canonical path is a directory: O/C/F throw, nothing else written', r.allThrew && r.allUnchanged, brief(r))
})
T('N-03j canonical with 1500 tombstones + repairable deterministic fact (repair would overflow)', () => {
  const bad = { ...row('bad-det', '主人喜欢「什么」'), source: 'owner-deterministic', 事实键: '主人.偏好.饮料' }
  const cur = identity([bad, row('k', 'synthetic keep')], Array.from({ length: 1500 }, (_, i) => tomb('t' + i, 'synthetic tomb ' + i)))
  const r = run3(d => writeIdentity(d, cur), bundle(identity([row('n', 'synthetic new')])))
  const d = mkdir('n03j-normal'); writeIdentity(d, cur); const before = snap(d); const list = tryCall(() => runtime(d).list())
  record('N-03j repair at full ledger: O/C/F and normal read fail closed; tombstone not dropped to make room', r.allThrew && r.allUnchanged && r.consistent && list.threw && same(snap(d), before), { ...brief(r), normalRead: { threw: list.threw, error: list.error } })
})

// ---------- N-05 failed restore: before/after file comparison ----------
const inject = (patch, fn) => { const orig = Object.fromEntries(Object.keys(patch).map(k => [k, fs[k]])); Object.assign(fs, patch); syncBuiltinESMExports(); try { return fn() } finally { Object.assign(fs, orig); syncBuiltinESMExports() } }
T('N-05a ordinary commit fails on 2nd file after identity committed -> identity rolled back byte-exact', () => {
  const d = mkdir('n05a'); writeIdentity(d, identity([row('live', 'synthetic live')], [tomb('gone', 'synthetic gone')]))
  fs.mkdirSync(path.join(d, 'life-memory')); fs.writeFileSync(path.join(d, 'life-memory', 'episodic.json'), text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }))
  const inc = bundle(identity([row('gone', 'synthetic gone'), row('new', 'synthetic new')]))
  const before = snap(d); const idText = fs.readFileSync(fileOf(d), 'utf8'); const epiText = fs.readFileSync(path.join(d, 'life-memory', 'episodic.json'), 'utf8')
  let hit = 0; const realRename = fs.renameSync; const epiPath = path.join(d, 'life-memory', 'episodic.json')
  const r = tryCall(() => inject({ renameSync: (from, to) => { if (String(to) === epiPath) { hit++; throw Object.assign(Error('injected commit failure'), { code: 'EIO' }) } return realRename(from, to) } }, () => dataBackup.restoreLifeMemoryBackup(d, inc)))
  record('N-05a injected 2nd-file commit failure rolls identity back byte-exact, no residue', r.threw && hit === 1 && fs.readFileSync(fileOf(d), 'utf8') === idText && fs.readFileSync(path.join(d, 'life-memory', 'episodic.json'), 'utf8') === epiText && same(snap(d), before) && !leftovers(d).length, { threw: r.threw, error: r.error, injectedHits: hit, identityBytesRestored: fs.readFileSync(fileOf(d), 'utf8') === idText, episodicUnchanged: fs.readFileSync(path.join(d, 'life-memory', 'episodic.json'), 'utf8') === epiText, snapshotUnchanged: same(snap(d), before), leftovers: leftovers(d) })
})
T('N-05b facade save fails at rename -> live unchanged; cold never touches live', () => {
  const d = mkdir('n05b'); const cur = identity([row('live', 'synthetic live')], [tomb('gone', 'synthetic gone')]); writeIdentity(d, cur); const before = snap(d)
  const m = runtime(d); let hit = 0; const realRename = fs.renameSync
  const r = tryCall(() => inject({ renameSync: (from, to) => { if (String(to) === fileOf(d)) { hit++; throw Object.assign(Error('injected EPERM'), { code: 'EPERM' }) } return realRename(from, to) } }, () => m.restoreBackup(identity([row('new', 'synthetic new')]))))
  const d2 = mkdir('n05b-cold'); writeIdentity(d2, cur); const before2 = snap(d2)
  const c = tryCall(() => dataBackup.protectMemoryRollbackFiles(d2, bundle(identity([row('new', 'synthetic new')])).files))
  record('N-05b facade rename EPERM leaves live untouched and clean; cold path leaves live untouched', r.threw && hit === 1 && same(snap(d), before) && !leftovers(d).length && !c.threw && same(snap(d2), before2), { facade: { threw: r.threw, error: r.error, hits: hit, unchanged: same(snap(d), before), leftovers: leftovers(d) }, cold: { threw: c.threw, unchanged: same(snap(d2), before2) } })
})
T('N-05c rollback failure is reported (AggregateError), never claimed success', () => {
  const d = mkdir('n05c'); writeIdentity(d, identity([row('live', 'synthetic live')]))
  fs.mkdirSync(path.join(d, 'life-memory')); fs.writeFileSync(path.join(d, 'life-memory', 'episodic.json'), text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }))
  const inc = bundle(identity([row('new', 'synthetic new')]))
  const epi = path.join(d, 'life-memory', 'episodic.json'); let commitHit = false
  const realRename = fs.renameSync
  const r = tryCall(() => inject({ renameSync: (from, to) => { if (String(to) === epi) { commitHit = true; throw Object.assign(Error('injected commit failure'), { code: 'EIO' }) } if (commitHit && String(to) === fileOf(d)) { throw Object.assign(Error('injected rollback failure'), { code: 'EIO' }) } return realRename(from, to) } }, () => dataBackup.restoreLifeMemoryBackup(d, inc)))
  record('N-05c commit+rollback failure surfaces as AggregateError naming incomplete rollback', r.threw && r.aggregate >= 2 && /回退未完全完成/.test(r.error), { threw: r.threw, error: r.error, aggregatedErrors: r.aggregate })
})
T('N-05d session recovery ledger present: ordinary restore invalidates it; cold/facade do not', () => {
  const mk = d => { writeIdentity(d, identity([row('live', 'synthetic live')])); fs.mkdirSync(path.join(d, 'life-memory')); fs.writeFileSync(path.join(d, 'life-memory', 'episodic.json'), text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 })); createMainSessionRecovery({ dataDir: d }).bind({ scope: 'a'.repeat(64), policy: 'b'.repeat(64) }, 1) }
  const inc = bundle(identity([row('new', 'synthetic new')]))
  const d = mkdir('n05d-o'); mk(d); const ledger = path.join(d, 'main-session-recovery-v1.json'); const beforeL = fs.readFileSync(ledger, 'utf8'); const o = tryCall(() => dataBackup.restoreLifeMemoryBackup(d, inc)); const afterL = fs.readFileSync(ledger, 'utf8')
  const d2 = mkdir('n05d-f'); mk(d2); const ledger2 = path.join(d2, 'main-session-recovery-v1.json'); const beforeL2 = fs.readFileSync(ledger2, 'utf8'); const f = tryCall(() => runtime(d2).restoreBackup(identity([row('new', 'synthetic new')]))); const afterL2 = fs.readFileSync(ledger2, 'utf8')
  record('OBS-N-05d ordinary restore invalidates session-recovery ledger; facade restore does not (pre-existing entry asymmetry)', !o.threw && !f.threw, { ordinary: { threw: o.threw, ledgerChanged: beforeL !== afterL }, facade: { threw: f.threw, ledgerChanged: beforeL2 !== afterL2 } })
})

// ---------- N-06 implicit writes / truncation on the read path ----------
T('N-06a normal read on clean canonical performs no write', () => {
  const d = mkdir('n06a'); writeIdentity(d, identity([row('k', 'synthetic keep')], [tomb('g', 'synthetic gone')])); const st = fs.statSync(fileOf(d)); const before = snap(d)
  const list = runtime(d).list(); const st2 = fs.statSync(fileOf(d))
  record('N-06a list() on consistent canonical: bytes and mtime unchanged', same(snap(d), before) && st.mtimeMs === st2.mtimeMs && !leftovers(d).length, { ids: list.map(x => x.id), unchanged: same(snap(d), before), mtimeUnchanged: st.mtimeMs === st2.mtimeMs })
})
T('N-06b normal read migrates legacy-only dir: writes canonical, keeps sources, keeps every tombstone', () => {
  const d = mkdir('n06b'); fs.mkdirSync(dirOf(d)); fs.writeFileSync(path.join(dirOf(d), 'session-old.json'), text({ memories: [row('k', 'synthetic keep'), row('g', 'synthetic gone')], deleted: [tomb('g', 'synthetic gone'), tomb('z', 'synthetic z')] }))
  const before = snap(d); const ids = runtime(d).list().map(x => x.id); const after = snap(d); const canon = readIdentity(d)
  const added = Object.keys(after).filter(k => !(k in before))
  record('N-06b implicit migration write adds exactly the canonical file with all tombstones', added.length === 1 && added[0] === 'long-term-memory/dafeiyu.json' && Object.keys(before).every(k => k in after) && canon.deleted.length === 2 && ids.join() === 'k' && !leftovers(d).length, { added, sourcesKept: Object.keys(before).every(k => k in after), deleted: canon.deleted.map(x => x.id), listIds: ids })
})
T('N-06c normal read enforces own tombstone over own memory (implicit write removes the memory)', () => {
  const d = mkdir('n06c'); writeIdentity(d, identity([row('g', 'synthetic gone'), row('k', 'synthetic keep')], [tomb('g', 'synthetic gone')])); const before = snap(d)
  const ids = runtime(d).list().map(x => x.id); const after = snap(d)
  record('N-06c memory matching own tombstone is removed and persisted on normal read', ids.join() === 'k' && readIdentity(d).deleted.length === 1 && !same(before, after) && Object.keys(after).length === Object.keys(before).length, { listIds: ids, tombstones: readIdentity(d).deleted.length })
})
T('N-06d implicit migration write hits EPERM at rename: read throws, canonical absent, temp cleaned', () => {
  const d = mkdir('n06d'); fs.mkdirSync(dirOf(d)); fs.writeFileSync(path.join(dirOf(d), 'session-old.json'), text({ memories: [row('k', 'synthetic keep')], deleted: [tomb('g', 'synthetic gone')] }))
  const before = snap(d); const realRename = fs.renameSync
  const r = tryCall(() => inject({ renameSync: (from, to) => { if (String(to) === fileOf(d)) throw Object.assign(Error('injected EPERM'), { code: 'EPERM' }); return realRename(from, to) } }, () => runtime(d).list()))
  record('N-06d EPERM during implicit migration write: read fails closed, no partial canonical, no temp', r.threw && same(snap(d), before) && !leftovers(d).length, { threw: r.threw, error: r.error, unchanged: same(snap(d), before), leftovers: leftovers(d) })
})

// ---------- N-08 deletion records must not resurrect ----------
T('N-08a tombstone matching variants (legacy no-id tombstone, text-normalised match) across O/C/F', () => {
  const variants = {
    'id-tombstone-vs-noid-memory-same-text': { cur: identity([], [tomb('gone', 'Synthetic  GONE   text')]), inc: identity([{ text: 'synthetic gone text', category: 'event' }, row('keep', 'synthetic keep')]) },
    'noid-tombstone-vs-id-memory-same-text': { cur: identity([], [{ text: '  synthetic gone TEXT ', deletedAt: '2026-12-29T00:00:00Z' }]), inc: identity([row('any-id', 'Synthetic gone text'), row('keep', 'synthetic keep')]) },
    'id-tombstone-vs-same-text-different-id-kept': { cur: identity([], [tomb('gone', 'synthetic same text')]), inc: identity([row('other', 'synthetic same text')]) },
  }
  const detail = {}; let allOk = true
  for (const [name, v] of Object.entries(variants)) {
    const r = run3(d => writeIdentity(d, v.cur), bundle(v.inc))
    const gone = name.endsWith('kept') ? true : !r.ordinary.memories?.some(x => !['keep', 'any-id'].includes(x) || x === 'any-id')
    const expectedMem = name.endsWith('kept') ? ['other'] : ['keep']
    const ok = r.consistent && !r.allThrew && JSON.stringify(r.ordinary.memories) === JSON.stringify(expectedMem) && JSON.stringify(r.facade.memories) === JSON.stringify(expectedMem) && JSON.stringify(r.cold.memories) === JSON.stringify(expectedMem)
    detail[name] = { ok, ordinary: r.ordinary.memories, cold: r.cold.memories, facade: r.facade.memories }
    if (!ok) allOk = false
  }
  record('N-08a tombstone matching semantics identical across O/C/F and no deleted content returns', allOk, detail)
})
T('N-08b restoring the same backup twice is idempotent and keeps tombstones', () => {
  const inc = identity([row('gone', 'synthetic gone'), row('keep', 'synthetic keep')], [tomb('gone', 'synthetic gone')])
  const out = {}
  for (const mode of ['ordinary', 'facade']) {
    const d = mkdir('n08b-' + mode); writeIdentity(d, identity([]))
    if (mode === 'ordinary') { dataBackup.restoreLifeMemoryBackup(d, bundle(inc)); dataBackup.restoreLifeMemoryBackup(d, bundle(inc)) } else { const m = runtime(d); m.restoreBackup(inc); m.restoreBackup(inc) }
    const s = readIdentity(d); out[mode] = { memories: s.memories.map(x => x.id), deleted: s.deleted.map(x => x.id) }
  }
  const ok = Object.values(out).every(x => x.memories.join() === 'keep' && x.deleted.join() === 'gone')
  record('N-08b double restore keeps deletion decision and single tombstone', ok, out)
})
T('N-08c delete after restore, restore again: stays deleted', () => {
  const d = mkdir('n08c'); writeIdentity(d, identity([])); const m = runtime(d); m.restoreBackup(identity([row('a', 'synthetic a'), row('b', 'synthetic b')]))
  m.remove('a'); const afterRemove = readIdentity(d).memories.map(x => x.id)
  m.restoreBackup(identity([row('a', 'synthetic a'), row('b', 'synthetic b'), row('c', 'synthetic c')]))
  const after = readIdentity(d)
  record('N-08c memory removed at runtime is not resurrected by re-restoring an older backup', afterRemove.join() === 'b' && after.memories.map(x => x.id).sort().join() === 'b,c' && after.deleted.map(x => x.id).join() === 'a', { afterRemove, after: { memories: after.memories.map(x => x.id), deleted: after.deleted.map(x => x.id) } })
})
T('N-08d recall after restore never surfaces deleted text', () => {
  const d = mkdir('n08d'); writeIdentity(d, identity([], [tomb('gone', '主人喜欢喝 espresso 咖啡')])); const m = runtime(d)
  m.restoreBackup(identity([row('gone', '主人喜欢喝 espresso 咖啡'), row('keep', '主人喜欢喝 espresso 拿铁')]))
  const recalled = JSON.stringify(m.list()) + JSON.stringify(m.status?.() ?? '')
  record('N-08d deleted text absent from list/status after restore', !recalled.includes('咖啡') || !m.list().some(x => x.id === 'gone'), { listIds: m.list().map(x => x.id) })
})

fs.rmSync(root, { recursive: true, force: true })
const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ label, summary: { total: results.length, passed: results.length - failed.length, failed: failed.length, failedIds: failed.map(f => f.id) } }))
process.exitCode = failed.length ? 1 : 0
