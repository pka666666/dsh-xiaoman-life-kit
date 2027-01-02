// R4-D06-R6 implementation evidence probes (implementer-authored).
// Synthetic data only; isolated temp dirs; disposable staged release; never a real profile.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r6-historical-placeholder-probe.mjs <stage-root> [label]')
const label = process.argv[3] || path.basename(stage)
const lib = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life', 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const memory = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)
const store = await import(pathToFileURL(path.join(lib, 'identity-memory-store.mjs')).href)
const { createLongTermMemory, normalizeLegacyIdentityMemory, listLegacyIdentityMemoryFiles } = memory

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4d06r6-probe-'))
let seq = 0
const mkdir = name => { const d = path.join(root, `${++seq}-${name}`); fs.mkdirSync(d, { recursive: true }); return d }
const row = (id, text, extra = {}) => ({ id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [], ...extra })
const tomb = (id, text) => ({ ...row(id, text), deletedAt: '2026-12-29T00:00:00.000Z' })
const DEFAULT_POLICY = { ...store.DEFAULT_MEMORY_POLICY }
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
const tryCall = fn => { try { return { threw: false, value: fn() } } catch (e) { return { threw: true, error: String(e?.message || e) } } }
const runtime = d => createLongTermMemory({ dataDir: d, agents: new Map(), getConfig: () => ({ mainSessionId: 'session-r4d06r6', dmOwnerUid: 'synthetic-owner' }), getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }), getSessionCapabilities: () => ({ persona: true, automaticMemory: true }), defineTool: s => s, logger: { warn() {}, info() {} } })

const seed = mkdir('seed'); writeIdentity(seed, identity([], [], { policy: { ...DEFAULT_POLICY } })); fs.mkdirSync(path.join(seed, 'life-memory'))
fs.writeFileSync(path.join(seed, 'life-memory', 'episodic.json'), text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }))
const TEMPLATE = dataBackup.createLifeMemoryBackup(seed)
const bundleWith = files => { const f = { ...TEMPLATE.files, ...files }; return { ...TEMPLATE, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) } }
const legacyFiles = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => ['long-term-memory/' + k, text(v)]))
const LEGIT = row('legit-cat', '我养了一只叫团子的猫，它怕打雷')
const LEGIT2 = row('legit-trip', '去年秋天去过一次青岛看海')
const LIVE = row('live-1', '现有活体记忆')
const PLACEHOLDER_RAW = dataBackup.emptyIdentityMemorySnapshot()
const PLACEHOLDER = JSON.parse(PLACEHOLDER_RAW)
const restoreModule = await import(pathToFileURL(path.join(lib, 'identity-memory-restore.mjs')).href)
const historyBundle = () => bundleWith({ [NAME]: PLACEHOLDER_RAW, ...legacyFiles({ 'session-old.json': { memories: [LEGIT, LEGIT2], deleted: [] } }) })

const results = []
const record = (id, ok, detail) => { results.push({ id, ok: Boolean(ok) }); console.log(JSON.stringify({ label, id, ok: Boolean(ok), detail })) }
const T = (id, fn) => { try { fn() } catch (e) { record(id, false, { harnessError: String(e?.stack || e).slice(0, 700) }) } }

T('P-01 historical export placeholder shape matches stage emptyIdentityMemorySnapshot and is detected; authoritative ledger is not', () => {
  const placeholderKeys = Object.keys(PLACEHOLDER).sort()
  const storeEmpty = identity([], [], { policy: { ...DEFAULT_POLICY }, migration: { legacySessionFiles: ['session-old.json'] } })
  const ok = same(PLACEHOLDER, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] } }) &&
    same(placeholderKeys, ['deleted', 'memories', 'migration', 'policy', 'scope', 'traces', 'version']) &&
    PLACEHOLDER.policy && Object.keys(PLACEHOLDER.policy).length === 0 && !Object.hasOwn(PLACEHOLDER, 'pendingCandidates') &&
    store.isAuthoritativeEmptyIdentityLedger(storeEmpty) && !store.isAuthoritativeEmptyIdentityLedger(PLACEHOLDER) &&
    restoreModule.isIdentityMemoryExportPlaceholder(PLACEHOLDER) && !restoreModule.isIdentityMemoryExportPlaceholder(storeEmpty)
  record('P-01 placeholder vs authoritative empty ledger are distinguished by exact structure', ok, { placeholderKeys, placeholder: PLACEHOLDER, storeEmptyKeys: Object.keys(storeEmpty).sort(), placeholderIsAuthoritative: store.isAuthoritativeEmptyIdentityLedger(PLACEHOLDER), storeEmptyIsPlaceholder: restoreModule.isIdentityMemoryExportPlaceholder(storeEmpty) })
})

T('P-02 ordinary restore of placeholder + legacy over live memory + tombstone recovers backup memories, keeps live memory and tombstone', () => {
  const d = mkdir('p02'); writeIdentity(d, identity([LIVE], [tomb('gone', '已删除旧事')]))
  const r = tryCall(() => { dataBackup.restoreLifeMemoryBackup(d, historyBundle()); return readIdentity(d) })
  const texts = r.threw ? [] : r.value.memories.map(x => x.text).sort()
  const deleted = r.threw ? [] : r.value.deleted.map(x => x.text)
  const ok = !r.threw && texts.includes(LEGIT.text) && texts.includes(LEGIT2.text) && deleted.includes('已删除旧事')
  record('P-02 ordinary restore adapts placeholder legacy sources and keeps live tombstone', ok, { threw: r.threw, error: r.error, texts, deleted })
})

T('P-03 cold rollback target adapts placeholder legacy sources and keeps live tombstone', () => {
  const d = mkdir('p03'); writeIdentity(d, identity([], [tomb(LEGIT.id, LEGIT.text)]))
  const before = snap(d)
  const r = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(d, historyBundle().files)[NAME]))
  const texts = r.threw ? [] : r.value.memories.map(x => x.text).sort()
  const ok = !r.threw && texts.includes(LEGIT2.text) && !texts.includes(LEGIT.text) && same(before, snap(d))
  record('P-03 cold rollback target recovers legitimate memory, deleted text stays gone, live unchanged', ok, { threw: r.threw, error: r.error, texts })
})

T('P-04 facade rejects a raw export placeholder fail-closed and leaves live bytes unchanged', () => {
  const d = mkdir('p04'); writeIdentity(d, identity([LIVE], [tomb(LEGIT.id, LEGIT.text)]))
  const before = snap(d)
  const r = tryCall(() => runtime(d).restoreBackup(PLACEHOLDER))
  const ok = r.threw && /历史|无法判定/.test(r.error) && same(before, snap(d)) && !leftovers(d).length
  record('P-04 facade fails closed on raw placeholder without legacy sources (no silent clear)', ok, { threw: r.threw, error: r.error, unchanged: same(before, snap(d)) })
})

T('P-05 facade restores the same-kernel adapted snapshot: legitimate memory recovered, tombstoned text stays gone, live kept', () => {
  const d = mkdir('p05'); writeIdentity(d, identity([LIVE], [tomb(LEGIT.id, LEGIT.text)]))
  const entries = legacyFiles({ 'session-old.json': { memories: [LEGIT, LEGIT2], deleted: [] } })
  const names = listLegacyIdentityMemoryFiles(['session-old.json'])
  const adapted = normalizeLegacyIdentityMemory(names.map(name => [name, JSON.parse(entries['long-term-memory/' + name])]))
  const r = tryCall(() => { runtime(d).restoreBackup(adapted); return readIdentity(d) })
  const texts = r.threw ? [] : r.value.memories.map(x => x.text).sort()
  const ok = !r.threw && texts.includes(LEGIT2.text) && !texts.includes(LEGIT.text) &&
    r.value.deleted.some(x => x.text === LEGIT.text)
  record('P-05 facade accepts kernel-adapted snapshot with identical restore semantics', ok, { threw: r.threw, error: r.error, texts, deleted: r.threw ? null : r.value.deleted.map(x => x.text) })
})

T('P-06 store-written authoritative empty ledger plus stale legacy source stays empty in ordinary, cold and facade', () => {
  const storeEmpty = identity([], [], { policy: { ...DEFAULT_POLICY }, migration: { legacySessionFiles: ['session-old.json'] } })
  const inc = bundleWith({ [NAME]: text(storeEmpty), ...legacyFiles({ 'session-old.json': { memories: [LEGIT], deleted: [] } }) })
  const outs = []
  for (const mode of ['ordinary', 'cold', 'facade']) {
    const d = mkdir('p06-' + mode); writeIdentity(d, identity([]))
    let r
    if (mode === 'ordinary') r = tryCall(() => { dataBackup.restoreLifeMemoryBackup(d, inc); return readIdentity(d) })
    else if (mode === 'cold') r = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(d, inc.files)[NAME]))
    else r = tryCall(() => { runtime(d).restoreBackup(storeEmpty); return readIdentity(d) })
    outs.push({ mode, threw: r.threw, memories: r.threw ? null : r.value.memories.length, error: r.error })
  }
  const ok = outs.every(x => !x.threw && x.memories === 0)
  record('P-06 authoritative empty ledger is never repopulated from stale legacy source', ok, { outs })
})

T('P-07 ambiguous empty canonical shapes with legacy sources fail closed in ordinary, cold and facade', () => {
  const policy = { ...DEFAULT_POLICY }
  const variants = {
    'policy-empty-with-migration-source': identity([], [], { policy: {}, migration: { legacySessionFiles: ['session-old.json'] } }),
    'empty-policy-with-pending': identity([], [], { policy: {}, pendingCandidates: [] }),
    'partial-policy': identity([], [], { policy: { baseHalfLifeDays: 30 }, pendingCandidates: [] }),
    'extra-field': identity([], [], { policy, pendingCandidates: [], extra: true }),
    'missing-migration': { version: 3, scope: 'dafeiyu-identity', policy, memories: [], traces: [], deleted: [], pendingCandidates: [] },
    'version-2-policy-empty': { ...identity([], [], { policy }), version: 2 },
  }
  const out = {}
  let ok = true
  for (const [name, state] of Object.entries(variants)) {
    const inc = bundleWith({ [NAME]: text(state), ...legacyFiles({ 'session-old.json': { memories: [LEGIT], deleted: [] } }) })
    const dO = mkdir('p07-o-' + name); writeIdentity(dO, identity([])); const bO = snap(dO)
    const ro = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, inc))
    const dC = mkdir('p07-c-' + name); writeIdentity(dC, identity([])); const bC = snap(dC)
    const rc = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, inc.files))
    const dF = mkdir('p07-f-' + name); writeIdentity(dF, identity([LIVE])); const bF = snap(dF)
    const rf = tryCall(() => runtime(dF).restoreBackup(state))
    const caseOk = ro.threw && /无法判定/.test(ro.error) && same(bO, snap(dO)) && rc.threw && /无法判定/.test(rc.error) && same(bC, snap(dC)) && rf.threw && same(bF, snap(dF))
    ok = ok && caseOk
    out[name] = { ordinary: { threw: ro.threw, error: ro.error }, cold: { threw: rc.threw, error: rc.error }, facade: { threw: rf.threw, error: rf.error }, unchanged: same(bO, snap(dO)) && same(bC, snap(dC)) && same(bF, snap(dF)), caseOk }
  }
  record('P-07 unknown/ambiguous empty canonical shapes are rejected, never silently dropped or resurrected', ok, out)
})

T('P-08 placeholder alone (no legacy sources) still behaves as empty without throwing in ordinary restore', () => {
  const d = mkdir('p08')
  const inc = bundleWith({ [NAME]: PLACEHOLDER_RAW })
  const r = tryCall(() => { dataBackup.restoreLifeMemoryBackup(d, inc); return readIdentity(d) })
  const ok = !r.threw && r.value.memories.length === 0
  record('P-08 placeholder without legacy sources restores empty (no data exists to recover)', ok, { threw: r.threw, error: r.error, memories: r.threw ? null : r.value.memories.length })
})

fs.rmSync(root, { recursive: true, force: true })
const passed = results.filter(r => r.ok).length
console.log(JSON.stringify({ label, summary: { total: results.length, passed, failed: results.length - passed, failedIds: results.filter(r => !r.ok).map(r => r.id) } }))
process.exitCode = passed === results.length ? 0 : 1
