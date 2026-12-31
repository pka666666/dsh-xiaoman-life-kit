// R4-D06-R5 diagnostic: explain each #60 divergence on the V06-R4 independent 24 probes.
// Synthetic data only; isolated temp dirs; never a user profile.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { syncBuiltinESMExports } from 'node:module'
import crypto from "node:crypto"
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r5-diag-divergence.mjs <stage-root> [label]')
const label = process.argv[3] || path.basename(stage)
const lib = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life', 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const { createLongTermMemory } = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4d06r5-diag-'))
let seq = 0
const mkdir = name => { const d = path.join(root, `${++seq}-${name}`); fs.mkdirSync(d, { recursive: true }); return d }
const row = (id, text, extra = {}) => ({ id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [], ...extra })
const tomb = (id, text) => ({ ...row(id, text), deletedAt: '2026-12-29T00:00:00.000Z' })
const identity = (memories, deleted = [], version = 3) => ({ version, scope: 'dafeiyu-identity', policy: {}, memories, traces: [], deleted, migration: { legacySessionFiles: [] } })
const NAME = 'long-term-memory/dafeiyu.json'
const dirOf = d => path.join(d, 'long-term-memory')
const fileOf = d => path.join(d, NAME)
const text = v => JSON.stringify(v, null, 2) + '\n'
const writeIdentity = (d, state) => { fs.mkdirSync(dirOf(d), { recursive: true }); fs.writeFileSync(fileOf(d), typeof state === 'string' ? state : text(state)) }
const readIdentity = d => JSON.parse(fs.readFileSync(fileOf(d), 'utf8'))
const listFiles = d => { const out = []; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else out.push(path.relative(d, f).split(path.sep).join('/')) } }; if (fs.existsSync(d)) walk(d); return out.sort() }
const tryCall = fn => { try { return { threw: false, value: fn() } } catch (e) { return { threw: true, error: String(e?.message || e), aggregate: e instanceof AggregateError ? e.errors.length : 0 } } }
const runtime = d => createLongTermMemory({ dataDir: d, agents: new Map(), getConfig: () => ({ mainSessionId: 'session-r4v06r4', dmOwnerUid: 'synthetic-owner' }), getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }), getSessionCapabilities: () => ({ persona: true, automaticMemory: true }), defineTool: s => s, logger: { warn() {}, info() {} } })
const out = (id, detail) => console.log(JSON.stringify({ label, id, detail }))

// D1 == N-01b: remove() at full 1500-tombstone ledger
{
  const tobs = Array.from({ length: 1500 }, (_, i) => tomb('t' + i, 'synthetic tomb ' + i))
  const d = mkdir('n01b-remove'); writeIdentity(d, identity([row('alive', 'synthetic alive')], tobs)); const m = runtime(d)
  const rm = tryCall(() => m.remove('alive')); const after = readIdentity(d)
  out('D1 remove at full ledger', { threw: rm.threw, error: rm.error, memories: after.memories.map(x => x.id), tombstones: after.deleted.length, dropped: tobs.filter(t => !after.deleted.some(x => x.id === t.id)).map(x => x.id).slice(0, 5), added: after.deleted.filter(x => !tobs.some(t => t.id === x.id)).map(x => x.id) })
}
// D2 == N-02c: corrupt legacy source, no canonical, normal read
{
  const d = mkdir('n02c-normal'); fs.mkdirSync(dirOf(d))
  fs.writeFileSync(path.join(dirOf(d), 'session-a.json'), text({ memories: [row('k', 'synthetic keep')], deleted: [tomb('g', 'synthetic gone')] }))
  fs.writeFileSync(path.join(dirOf(d), 'session-b.json'), '{"memories":[')
  const list = tryCall(() => runtime(d).list())
  out('D2 corrupt legacy source normal read', { threw: list.threw, error: list.error, ids: list.value?.map(x => x.id), files: listFiles(d), canonical: fs.existsSync(fileOf(d)) ? (() => { const c = readIdentity(d); return { memories: c.memories.map(x => x.id), deleted: c.deleted.map(x => x.id), migration: c.migration } })() : null })
}
// D3 == N-02d: stray json, no canonical
{
  const d = mkdir('n02d-normal'); fs.mkdirSync(dirOf(d)); fs.writeFileSync(path.join(dirOf(d), 'notes.json'), text({ note: 'synthetic stray file' }))
  const list = tryCall(() => runtime(d).list())
  out('D3 stray json normal read', { threw: list.threw, error: list.error, ids: list.value?.map(x => x.id), files: listFiles(d) })
}
// D4 == N-06c: own tombstone vs own memory in canonical
{
  const d = mkdir('n06c'); writeIdentity(d, identity([row('g', 'synthetic gone'), row('k', 'synthetic keep')], [tomb('g', 'synthetic gone')]))
  const m = runtime(d); const list = tryCall(() => m.list()); const recall = tryCall(() => (typeof m.recall === 'function' ? m.recall('synthetic gone') : m.search?.('synthetic gone')))
  out('D4 own tombstone vs own memory, normal read', { listThrew: list.threw, ids: list.value?.map(x => x.id), files: listFiles(d), recall: recall.threw ? recall.error : JSON.stringify(recall.value)?.slice(0, 300) })
  const d2 = mkdir('n06c-legacy'); fs.mkdirSync(dirOf(d2)); fs.writeFileSync(path.join(dirOf(d2), 'session-old.json'), text({ memories: [row('g', 'synthetic gone'), row('k', 'synthetic keep')], deleted: [tomb('g', 'synthetic gone')] }))
  const list2 = tryCall(() => runtime(d2).list())
  out('D4b own tombstone vs own memory, legacy-only', { listThrew: list2.threw, ids: list2.value?.map(x => x.id), files: listFiles(d2) })
}
// D5 == N-03: json-null and not-object-row canonical, normal read
for (const [name, content] of [['json-null', 'null'], ['not-object-row', text(identity([['bad']]))]]) {
  const d = mkdir('n03-' + name); writeIdentity(d, content); const list = tryCall(() => runtime(d).list())
  const add = tryCall(() => runtime(d).addManual('synthetic newest memory'))
  out('D5 damaged canonical ' + name, { listThrew: list.threw, listError: list.error, ids: list.value?.map(x => x.id), addThrew: add.threw, addError: add.error, files: listFiles(d), canonicalAfter: fs.existsSync(fileOf(d)) ? fs.readFileSync(fileOf(d), 'utf8').slice(0, 160) : null })
}
// D6 == N-02e: mixed-case duplicate text across legacy sessions; what does the backup entry do on a legacy-only dir?
{
  const S = 'synthetic duplicate text across sessions'
  const files = { 'session-a.json': { memories: [row('from-a', S)], deleted: [] }, 'session-B.json': { memories: [row('from-B', S)], deleted: [] } }
  const d = mkdir('n02e-backup'); fs.mkdirSync(dirOf(d)); for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(dirOf(d), k), text(v))
  const b = tryCall(() => dataBackup.createLifeMemoryBackup(d))
  out('D6 backup export from legacy-only dir', { threw: b.threw, error: b.error, ids: b.threw ? null : JSON.parse(b.value.files[NAME]).memories.map(x => x.id) })
  // cold path: bundle carrying legacy session files instead of canonical
  const seed = mkdir('seed'); writeIdentity(seed, identity([])); fs.mkdirSync(path.join(seed, 'life-memory')); fs.writeFileSync(path.join(seed, 'life-memory', 'episodic.json'), text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }))
  const TEMPLATE = dataBackup.createLifeMemoryBackup(seed)
  const digest = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex')
  const lf = Object.fromEntries(Object.entries(files).map(([k, v]) => ['long-term-memory/' + k, text(v)]))
  const bd = { ...TEMPLATE, files: { ...TEMPLATE.files, ...lf }, hashes: Object.fromEntries(Object.entries({ ...TEMPLATE.files, ...lf }).map(([k, v]) => [k, digest(v)])) }; delete bd.files[NAME]; delete bd.hashes[NAME]
  const empty = mkdir('n02e-empty'); fs.mkdirSync(dirOf(empty)); writeIdentity(empty, identity([]))
  const cold = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(empty, lf)[NAME]).memories.map(x => x.id))
  const o = mkdir('n02e-ord'); const ord = tryCall(() => { dataBackup.restoreLifeMemoryBackup(o, bd); return readIdentity(o).memories.map(x => x.id) })
  const d2 = mkdir('n02e-live'); fs.mkdirSync(dirOf(d2)); for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(dirOf(d2), k), text(v))
  const live = tryCall(() => runtime(d2).list().map(x => x.id))
  out('D6 mixed-case legacy ids: live read / cold legacy bundle / ordinary legacy bundle', { live: live.value || live.error, cold: cold.value || cold.error, ordinary: ord.value || ord.error })
}
// D7: legacy-only live dir, delete via runtime, then restore a legal canonical backup that carries the same text under the OTHER id
{
  const S = 'synthetic duplicate text across sessions'
  const files = { 'session-a.json': { memories: [row('from-a', S)], deleted: [] }, 'session-B.json': { memories: [row('from-B', S)], deleted: [] } }
  const d = mkdir('n02f-live'); fs.mkdirSync(dirOf(d)); for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(dirOf(d), k), text(v))
  const m = runtime(d); const liveIds = m.list().map(x => x.id)
  const removed = m.remove(liveIds[0]); const afterRemove = readIdentity(d)
  // "old legal backup" = canonical bundle holding both ids (e.g. exported by an older build that adapted legacy differently)
  const digest = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex')
  const seed = mkdir('seed7'); writeIdentity(seed, identity([])); fs.mkdirSync(path.join(seed, 'life-memory')); fs.writeFileSync(path.join(seed, 'life-memory', 'episodic.json'), text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }))
  const TEMPLATE = dataBackup.createLifeMemoryBackup(seed)
  for (const [tag, inc] of [['other-id', identity([row(liveIds[0] === 'from-a' ? 'from-B' : 'from-a', S)])], ['both-ids', identity([row('from-a', S), row('from-B', S)])]]) {
    const dd = mkdir('n02f-' + tag); fs.mkdirSync(dirOf(dd)); for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(dirOf(dd), k), text(v))
    const mm = runtime(dd); const ids = mm.list().map(x => x.id); mm.remove(ids[0])
    const f = { ...TEMPLATE.files, [NAME]: text(inc) }; const bundle = { ...TEMPLATE, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) }
    const r = tryCall(() => dataBackup.restoreLifeMemoryBackup(dd, bundle)); const after = r.threw ? null : readIdentity(dd)
    out('D7 delete after live migration, restore legal canonical backup (' + tag + ')', { liveIds: ids, removed: ids[0], restoreThrew: r.threw, error: r.error, memoriesAfter: after?.memories.map(x => x.id), tombstones: after?.deleted.map(x => x.id), textResurrected: Boolean(after?.memories.some(x => x.text === S)) })
  }
  out('D7 context', { liveIds, removed, tombstonesAfterRemove: afterRemove.deleted.map(x => x.id) })
}
fs.rmSync(root, { recursive: true, force: true })
