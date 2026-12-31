// R4-V06-R6 independent acceptance boundary probe (acceptor-authored).
// Synthetic data only; isolated temp dirs; disposable staged release. Never a real profile.
// Usage: node r6-independent-boundary.mjs <stage-root> <upstream-life-2.8.7-package> [label]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
const upstreamPackage = process.argv[3]
if (!stage || !upstreamPackage) throw new Error('usage: node r6-independent-boundary.mjs <stage-root> <upstream-life-2.8.7-package> [label]')
const label = process.argv[4] || path.basename(stage)
const lib = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life', 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const store = await import(pathToFileURL(path.join(lib, 'identity-memory-store.mjs')).href)
const restoreModule = await import(pathToFileURL(path.join(lib, 'identity-memory-restore.mjs')).href)
const { createLongTermMemory } = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)
const upstream = await import(pathToFileURL(path.join(upstreamPackage, 'lib', 'data-backup.mjs')).href)
const upstreamVersion = JSON.parse(fs.readFileSync(path.join(upstreamPackage, 'package.json'), 'utf8')).version

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r6-boundary-'))
let seq = 0
const mkdir = name => { const d = path.join(root, `${++seq}-${name}`); fs.mkdirSync(d, { recursive: true }); return d }
const row = (id, text, extra = {}) => ({ id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [], ...extra })
const tomb = (id, text) => ({ ...row(id, text), deletedAt: '2026-12-29T00:00:00.000Z' })
const DEFAULT_POLICY = { ...store.DEFAULT_MEMORY_POLICY }
const identity = (memories = [], deleted = [], extra = {}) => ({ version: 3, scope: 'dafeiyu-identity', policy: {}, memories, traces: [], deleted, migration: { legacySessionFiles: [] }, pendingCandidates: [], ...extra })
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
const runtime = d => createLongTermMemory({ dataDir: d, agents: new Map(), getConfig: () => ({ mainSessionId: 'session-r4v06r6', dmOwnerUid: 'synthetic-owner' }), getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }), getSessionCapabilities: () => ({ persona: true, automaticMemory: true }), defineTool: s => s, logger: { warn() {}, info() {} } })
const inject = (patch, fn) => { const orig = Object.fromEntries(Object.keys(patch).map(k => [k, fs[k]])); Object.assign(fs, patch); syncBuiltinESMExports(); try { return fn() } finally { Object.assign(fs, orig); syncBuiltinESMExports() } }
const idsOf = state => (state?.memories || []).map(x => String(x.id)).sort()
const textsOf = state => (state?.memories || []).map(x => x.text).sort()
const deletedTextsOf = state => (state?.deleted || []).map(x => x.text || '').sort()

// Bundle template starts from a real exported bundle; only identity files vary.
const seed = mkdir('seed'); writeIdentity(seed, identity([])); fs.mkdirSync(path.join(seed, 'life-memory'))
fs.writeFileSync(path.join(seed, 'life-memory', 'episodic.json'), text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }))
const TEMPLATE = dataBackup.createLifeMemoryBackup(seed)
const bundleWith = files => { const f = { ...TEMPLATE.files, ...files }; return { ...TEMPLATE, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) } }
const legacyFiles = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => ['long-term-memory/' + k, typeof v === 'string' ? v : text(v)]))
const writeLegacyDir = (d, obj) => { fs.mkdirSync(dirOf(d), { recursive: true }); for (const [k, v] of Object.entries(obj)) fs.writeFileSync(path.join(dirOf(d), k), typeof v === 'string' ? v : text(v)) }
const restoreOrdinary = (d, bundle) => tryCall(() => { dataBackup.restoreLifeMemoryBackup(d, bundle); return readIdentity(d) })
const restoreCold = (d, files) => tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(d, files)[NAME]))

const LEGIT = row('legit-cat', '我养了一只叫团子的猫，它怕打雷')
const LEGIT2 = row('legit-trip', '去年秋天去过一次青岛看海')
const LIVE = row('live-1', '现有活体记忆')
const GONE = tomb('legacy-gone', '已经删除的旧记忆')
const DUP_A = row('dup-a', '相同文本的合法独立记忆')
const DUP_B = row('dup-b', '相同文本的合法独立记忆')
const PLACEHOLDER_RAW = dataBackup.emptyIdentityMemorySnapshot()
const PLACEHOLDER = JSON.parse(PLACEHOLDER_RAW)

const results = []
const record = (id, ok, detail) => { results.push({ id, ok: Boolean(ok) }); console.log(JSON.stringify({ label, id, ok: Boolean(ok), detail })) }
const T = (id, fn) => { try { fn() } catch (e) { record(id, false, { harnessError: String(e?.stack || e).slice(0, 900) }) } }

// ================= I-01: real upstream 2.8.7 historical export format =================
let realExport = null
T('I-01 real upstream 2.8.7 legacy-only export writes exact 7-key placeholder canonical and keeps raw legacy source', () => {
  const src = mkdir('i01-src')
  const raw = text({ version: 2, memories: [LEGIT, LEGIT2], traces: [], deleted: [GONE] })
  writeLegacyDir(src, { 'session-old.json': raw })
  const exported = upstream.createLifeMemoryBackup(src)
  const canonicalRaw = exported.files[NAME]
  const canonical = JSON.parse(canonicalRaw)
  const keys = Object.keys(canonical).sort()
  const migrationKeys = Object.keys(canonical.migration || {})
  const inspect = tryCall(() => dataBackup.inspectLifeMemoryBackup(exported))
  const ok = upstreamVersion === '2.8.7' &&
    exported.files['long-term-memory/session-old.json'] === raw &&
    same(keys, ['deleted', 'memories', 'migration', 'policy', 'scope', 'traces', 'version']) &&
    canonical.version === 3 && canonical.scope === 'dafeiyu-identity' &&
    JSON.stringify(canonical.policy) === '{}' && !Object.hasOwn(canonical, 'pendingCandidates') &&
    same(migrationKeys, ['legacySessionFiles']) && Array.isArray(canonical.migration.legacySessionFiles) && canonical.migration.legacySessionFiles.length === 0 &&
    [canonical.memories, canonical.traces, canonical.deleted].every(x => Array.isArray(x) && x.length === 0) &&
    JSON.stringify(canonical) === JSON.stringify(PLACEHOLDER) &&
    restoreModule.isIdentityMemoryExportPlaceholder(canonical) === true &&
    store.isAuthoritativeEmptyIdentityLedger(canonical) === false &&
    !inspect.threw
  realExport = exported
  record('I-01 upstream 2.8.7 export format reproduced: exact 7-key placeholder + raw legacy session preserved; accepted by stage inspection', ok, { upstreamVersion, keys, migrationKeys, placeholderEqualsStage: JSON.stringify(canonical) === JSON.stringify(PLACEHOLDER), hasPendingCandidates: Object.hasOwn(canonical, 'pendingCandidates'), legacySessionPreserved: exported.files['long-term-memory/session-old.json'] === raw, stageInspect: inspect.threw ? { threw: true, error: inspect.error } : { threw: false } })
})

// ================= I-02: authentic store-written empty ledger vs placeholder =================
T('I-02 authentic store-written empty ledger shape is distinct and authoritative over stale legacy source in ordinary/cold/facade', () => {
  const legacy = mkdir('i02-legacy')
  writeLegacyDir(legacy, { 'session-empty.json': { version: 2, memories: [], traces: [], deleted: [] } })
  runtime(legacy).list()
  const authRaw = fs.readFileSync(fileOf(legacy), 'utf8')
  const auth = JSON.parse(authRaw)
  const authKeys = Object.keys(auth).sort()
  const policyOk = Object.keys(DEFAULT_POLICY).every(k => Number.isFinite(auth.policy?.[k]))
  // Add a stale legacy session after migration; it must never be imported over the authoritative empty ledger.
  fs.writeFileSync(path.join(dirOf(legacy), 'session-stale.json'), text({ version: 2, memories: [LEGIT], traces: [], deleted: [] }))
  const bundle = dataBackup.createLifeMemoryBackup(legacy)
  const exportedCanonical = JSON.parse(bundle.files[NAME])
  const dO = mkdir('i02-o'); const rO = restoreOrdinary(dO, bundle)
  const dC = mkdir('i02-c'); writeIdentity(dC, identity([], [GONE])); const beforeC = snap(dC); const rC = restoreCold(dC, bundle.files)
  const dF = mkdir('i02-f'); writeIdentity(dF, identity([], [])); const beforeF = snap(dF)
  const rF = tryCall(() => { runtime(dF).restoreBackup(exportedCanonical); return readIdentity(dF) })
  const ok = same(authKeys, ['deleted', 'memories', 'migration', 'pendingCandidates', 'policy', 'scope', 'traces', 'version']) &&
    auth.version === 3 && auth.scope === 'dafeiyu-identity' && policyOk && Array.isArray(auth.pendingCandidates) && auth.pendingCandidates.length === 0 &&
    same(Object.keys(auth.migration || {}), ['legacySessionFiles']) && auth.migration.legacySessionFiles.includes('session-empty.json') &&
    authRaw !== PLACEHOLDER_RAW && restoreModule.isIdentityMemoryExportPlaceholder(auth) === false && store.isAuthoritativeEmptyIdentityLedger(auth) === true &&
    bundle.files['long-term-memory/session-stale.json'] === fs.readFileSync(path.join(dirOf(legacy), 'session-stale.json'), 'utf8') &&
    store.isAuthoritativeEmptyIdentityLedger(exportedCanonical) === true &&
    !rO.threw && rO.value.memories.length === 0 && rO.value.deleted.length === 0 &&
    runtime(dO).list().every(x => x.text !== LEGIT.text) &&
    !rC.threw && rC.value.memories.length === 0 && same(beforeC, snap(dC)) &&
    !rF.threw && rF.value.memories.length === 0 && !rF.value.deleted.some(x => x.id === GONE.id) &&
    leftovers(dO).length === 0 && leftovers(dC).length === 0 && leftovers(dF).length === 0
  record('I-02 authentic store empty ledger (8 keys/default policy/pending/migration) is authoritative; stale legacy source never imported in O/C/F', ok, { storeKeys: authKeys, policyKeyCount: Object.keys(auth.policy || {}).length, pendingCandidates: auth.pendingCandidates, migration: auth.migration, placeholderPredicate: restoreModule.isIdentityMemoryExportPlaceholder(auth), authoritativePredicate: store.isAuthoritativeEmptyIdentityLedger(auth), ordinary: { threw: rO.threw, memories: rO.threw ? null : idsOf(rO.value), deleted: rO.threw ? null : rO.value.deleted.map(x => x.id) }, cold: { threw: rC.threw, memories: rC.threw ? null : idsOf(rC.value) }, facade: { threw: rF.threw, error: rF.error, memories: rF.threw ? null : idsOf(rF.value) }, staleFileExported: Object.hasOwn(bundle.files, 'long-term-memory/session-stale.json') })
})

// ================= I-03: full historical backup restore, tombstones, deletion semantics =================
T('I-03 full real historical backup restores legitimate memories; live tombstone retained; deleted text never resurrects (O/C/F)', () => {
  const files = {
    'session-old.json': { version: 2, memories: [LEGIT, row('legacy-gone', GONE.text), DUP_A], traces: [], deleted: [GONE] },
    'session-Z.json': { version: 2, memories: [LEGIT2, DUP_B, { text: '无编号的合法旧记忆', category: 'event' }], traces: [], deleted: [] },
  }
  const src = mkdir('i03-src'); writeLegacyDir(src, files)
  const bundle = upstream.createLifeMemoryBackup(src)
  const expectedDir = mkdir('i03-expected'); writeLegacyDir(expectedDir, files)
  runtime(expectedDir).list()
  const expected = readIdentity(expectedDir)
  const expectedIds = idsOf(expected)

  const dO = mkdir('i03-o'); const rO = restoreOrdinary(dO, bundle)
  const liveFiles = { ...files }
  const dC = mkdir('i03-c'); writeIdentity(dC, identity([LIVE], [tomb(LEGIT.id, LEGIT.text)])); const beforeC = snap(dC)
  const rC = restoreCold(dC, bundle.files)
  const dOL = mkdir('i03-ol'); writeIdentity(dOL, identity([LIVE], [tomb(LEGIT.id, LEGIT.text)]))
  const rOL = restoreOrdinary(dOL, bundle)
  // Facade receives the same-kernel adapted snapshot produced by the public export path.
  const adapted = dataBackup.createLifeMemoryBackup(src)
  const adaptedSnapshot = JSON.parse(adapted.files[NAME])
  const dF = mkdir('i03-f'); writeIdentity(dF, identity([LIVE], [tomb(LEGIT.id, LEGIT.text)]))
  const rF = tryCall(() => { runtime(dF).restoreBackup(adaptedSnapshot); return readIdentity(dF) })
  const coldTarget = rC.threw ? null : rC.value
  const ordinaryFreshOk = !rO.threw && same(idsOf(rO.value), expectedIds) &&
    textsOf(rO.value).includes(LEGIT.text) && textsOf(rO.value).includes(LEGIT2.text) &&
    !textsOf(rO.value).includes(GONE.text) && rO.value.deleted.some(x => x.id === GONE.id) &&
    runtime(dO).list().some(x => x.text === LEGIT.text) && runtime(dO).list().some(x => x.text === LEGIT2.text)
  const liveNoResurrect = (state, threw) => !threw && !textsOf(state).includes(LEGIT.text) && !idsOf(state).includes(LEGIT.id) &&
    textsOf(state).includes(LEGIT2.text) && state.deleted.some(x => x.id === LEGIT.id)
  const ok = ordinaryFreshOk && liveNoResurrect(coldTarget, rC.threw) && same(beforeC, snap(dC)) &&
    !rOL.threw && liveNoResurrect(rOL.value, false) && same(idsOf(rOL.value), idsOf(coldTarget)) &&
    !rF.threw && liveNoResurrect(rF.value, false) && same(idsOf(rF.value), idsOf(coldTarget)) &&
    leftovers(dO).length === 0 && leftovers(dC).length === 0 && leftovers(dOL).length === 0 && leftovers(dF).length === 0
  record('I-03 full upstream historical bundle restores all legitimate memories and tombstones; tombstoned live memory stays gone; O/C/F adapted snapshot agree', ok, { expectedIds, ordinaryFresh: rO.threw ? { threw: true, error: rO.error } : { memories: idsOf(rO.value), deletedIds: rO.value.deleted.map(x => x.id) }, coldLive: rC.threw ? { threw: true, error: rC.error } : { memories: idsOf(rC.value), deletedIds: rC.value.deleted.map(x => x.id) }, ordinaryLive: rOL.threw ? { threw: true, error: rOL.error } : { memories: idsOf(rOL.value), deletedIds: rOL.value.deleted.map(x => x.id) }, facadeAdapted: rF.threw ? { threw: true, error: rF.error } : { memories: idsOf(rF.value), deletedIds: rF.value.deleted.map(x => x.id) }, adaptedSnapshotIsPlaceholder: restoreModule.isIdentityMemoryExportPlaceholder(adaptedSnapshot) })
})

// ================= I-04: original H-05 literal boundary + correct semantics =================
T('I-04 literal H-05 facade input contains only empty placeholder and no old source: fail-closed reject unchanged; O/C/adapted facade recover other memory and keep tombstone', () => {
  const inc = bundleWith({ [NAME]: PLACEHOLDER_RAW, ...legacyFiles({ 'session-old.json': { memories: [LEGIT, LEGIT2], traces: [], deleted: [] } }) })
  const facadeInput = JSON.parse(inc.files[NAME])
  const setup = d => writeIdentity(d, identity([], [tomb(LEGIT.id, LEGIT.text)]))
  const checkInput = same(Object.keys(facadeInput).sort(), ['deleted', 'memories', 'migration', 'policy', 'scope', 'traces', 'version']) &&
    facadeInput.memories.length === 0 && facadeInput.deleted.length === 0 && facadeInput.traces.length === 0 &&
    facadeInput.migration.legacySessionFiles.length === 0 && !Object.hasOwn(facadeInput, 'pendingCandidates') &&
    !JSON.stringify(facadeInput).includes(LEGIT2.text) && !JSON.stringify(facadeInput).includes('session-old')

  const dF = mkdir('i04-facade-raw'); setup(dF); const beforeF = snap(dF)
  const rF = tryCall(() => { runtime(dF).restoreBackup(facadeInput); return readIdentity(dF) })
  const fCanonical = readIdentity(dF)

  const dO = mkdir('i04-o'); setup(dO)
  const rO = restoreOrdinary(dO, inc)
  const dC = mkdir('i04-c'); setup(dC); const beforeC = snap(dC)
  const rC = restoreCold(dC, inc.files)

  const src = mkdir('i04-adapted-src'); writeLegacyDir(src, { 'session-old.json': { memories: [LEGIT, LEGIT2], traces: [], deleted: [] } })
  const adapted = JSON.parse(dataBackup.createLifeMemoryBackup(src).files[NAME])
  const dA = mkdir('i04-adapted'); setup(dA)
  const rA = tryCall(() => { runtime(dA).restoreBackup(adapted); return readIdentity(dA) })

  const recovers = (state, threw) => !threw && textsOf(state).includes(LEGIT2.text) && !textsOf(state).includes(LEGIT.text) && state.deleted.some(x => x.id === LEGIT.id) && state.deleted.some(x => x.text === LEGIT.text)
  const ok = checkInput &&
    rF.threw && /占位|历史|无法判定/.test(rF.error) && same(beforeF, snap(dF)) && leftovers(dF).length === 0 &&
    fCanonical.memories.length === 0 && fCanonical.deleted.some(x => x.id === LEGIT.id) &&
    recovers(rO.value, rO.threw) && recovers(rC.value, rC.threw) && same(beforeC, snap(dC)) && same(idsOf(rO.value), idsOf(rC.value)) &&
    recovers(rA.value, rA.threw) && same(idsOf(rA.value), idsOf(rO.value)) && same(deletedTextsOf(rA.value), deletedTextsOf(rO.value)) &&
    !restoreModule.isIdentityMemoryExportPlaceholder(adapted)
  record('I-04 H-05 boundary: literal facade snapshot has no old session source -> explicit reject no rewrite; ordinary/cold/adapted-facade recover LEGIT2 and keep LEGIT tombstone', ok, { facadeInputKeys: Object.keys(facadeInput).sort(), facadeInputContainsOldSession: JSON.stringify(facadeInput).includes('session-old'), facadeInputContainsLegit2: JSON.stringify(facadeInput).includes(LEGIT2.text), facadeRaw: { threw: rF.threw, error: rF.error, unchanged: same(beforeF, snap(dF)), memories: fCanonical.memories.length, tombstones: fCanonical.deleted.map(x => x.id) }, ordinary: { threw: rO.threw, memories: rO.threw ? null : idsOf(rO.value), deleted: rO.threw ? null : rO.value.deleted.map(x => x.id) }, cold: { threw: rC.threw, memories: rC.threw ? null : idsOf(rC.value), deleted: rC.threw ? null : rC.value.deleted.map(x => x.id) }, facadeAdapted: { threw: rA.threw, memories: rA.threw ? null : idsOf(rA.value), deleted: rA.threw ? null : rA.value.deleted.map(x => x.id) } })
})

// ================= I-05: facade missing old source / ambiguous input rejects without rewrite =================
T('I-05 facade rejects raw placeholder without old source on live/no-file/with-memory dirs and accepts only authoritative or adapted snapshots', () => {
  const d1 = mkdir('i05-live'); writeIdentity(d1, identity([LIVE], [GONE])); const b1 = snap(d1)
  const r1 = tryCall(() => runtime(d1).restoreBackup(PLACEHOLDER))
  const d2 = mkdir('i05-empty'); const b2 = snap(d2)
  const r2 = tryCall(() => runtime(d2).restoreBackup(PLACEHOLDER))
  const d3 = mkdir('i05-live2'); writeIdentity(d3, identity([LIVE], [GONE])); const b3 = snap(d3)
  const wrapped = { format: store.MEMORY_BACKUP_FORMAT, schema: store.MEMORY_BACKUP_SCHEMA, createdAt: '2026-12-31T00:00:00.000Z', memory: PLACEHOLDER }
  const r3 = tryCall(() => runtime(d3).restoreBackup(wrapped))
  // Authoritative empty ledger generated by the real store is accepted as an explicit empty restore.
  const d4 = mkdir('i05-auth'); writeIdentity(d4, identity([], []))
  const auth = { version: 3, scope: 'dafeiyu-identity', policy: { ...DEFAULT_POLICY }, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: ['session-empty.json'] }, pendingCandidates: [] }
  const r4 = tryCall(() => { runtime(d4).restoreBackup(auth); return readIdentity(d4) })
  const ok = r1.threw && /占位|历史|无法判定/.test(r1.error) && same(b1, snap(d1)) && leftovers(d1).length === 0 &&
    r2.threw && same(b2, snap(d2)) && !fs.existsSync(fileOf(d2)) && leftovers(d2).length === 0 &&
    r3.threw && same(b3, snap(d3)) && leftovers(d3).length === 0 &&
    !r4.threw && r4.value.memories.length === 0 && r4.value.deleted.length === 0
  record('I-05 facade fail-closed on missing-source placeholder (live/no-file/wrapped), accepts authentic authoritative empty ledger', ok, { liveRaw: { threw: r1.threw, error: r1.error, unchanged: same(b1, snap(d1)) }, noFileRaw: { threw: r2.threw, error: r2.error, unchanged: same(b2, snap(d2)), canonicalCreated: fs.existsSync(fileOf(d2)) }, wrappedPlaceholder: { threw: r3.threw, error: r3.error, unchanged: same(b3, snap(d3)) }, authoritativeEmptyAccepted: { threw: r4.threw, error: r4.error, memories: r4.threw ? null : idsOf(r4.value) } })
})

// ================= I-06: corrupt/ambiguous formats rejected + atomicity =================
T('I-06 ambiguous empty canonical + legacy sources rejected in O/C/F with live unchanged/no leftovers', () => {
  const variants = {
    'policy-empty-with-migration-source': { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: ['session-old.json'] }, pendingCandidates: [] },
    'empty-policy-with-pending': { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] }, pendingCandidates: [] },
    'partial-policy': { version: 3, scope: 'dafeiyu-identity', policy: { baseHalfLifeDays: 30 }, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] }, pendingCandidates: [] },
    'non-finite-policy-string': { version: 3, scope: 'dafeiyu-identity', policy: { ...DEFAULT_POLICY, baseHalfLifeDays: '30' }, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] }, pendingCandidates: [] },
    'extra-field': { version: 3, scope: 'dafeiyu-identity', policy: { ...DEFAULT_POLICY }, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] }, pendingCandidates: [], unknown: true },
    'missing-migration': { version: 3, scope: 'dafeiyu-identity', policy: { ...DEFAULT_POLICY }, memories: [], traces: [], deleted: [], pendingCandidates: [] },
    'version-2-policy-empty': { version: 2, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] }, pendingCandidates: [] },
    'wrong-scope': { version: 3, scope: 'other', policy: { ...DEFAULT_POLICY }, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] }, pendingCandidates: [] },
    'migration-extra-key': { version: 3, scope: 'dafeiyu-identity', policy: { ...DEFAULT_POLICY }, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [], extra: 1 }, pendingCandidates: [] },
    'policy-array': { version: 3, scope: 'dafeiyu-identity', policy: [], memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] }, pendingCandidates: [] },
    'pending-wrong-type': { version: 3, scope: 'dafeiyu-identity', policy: { ...DEFAULT_POLICY }, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] }, pendingCandidates: {} },
    'missing-pending-with-default-policy': { version: 3, scope: 'dafeiyu-identity', policy: { ...DEFAULT_POLICY }, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] } },
  }
  const caseOut = {}; let allOk = true
  for (const [name, state] of Object.entries(variants)) {
    const files = { [NAME]: text(state), ...legacyFiles({ 'session-old.json': { memories: [LEGIT], traces: [], deleted: [] } }) }
    const b = bundleWith(files)
    const dO = mkdir('i06-o-' + name); writeIdentity(dO, identity([LIVE], [GONE])); const bO = snap(dO); const rO = restoreOrdinary(dO, b)
    const dC = mkdir('i06-c-' + name); writeIdentity(dC, identity([LIVE], [GONE])); const bC = snap(dC); const rC = restoreCold(dC, b.files)
    const dF = mkdir('i06-f-' + name); writeIdentity(dF, identity([LIVE], [GONE])); const bF = snap(dF); const rF = tryCall(() => { runtime(dF).restoreBackup(state); return readIdentity(dF) })
    const caseOk = rO.threw && same(bO, snap(dO)) && leftovers(dO).length === 0 &&
      rC.threw && same(bC, snap(dC)) && leftovers(dC).length === 0 &&
      rF.threw && same(bF, snap(dF)) && leftovers(dF).length === 0
    if (!caseOk) allOk = false
    caseOut[name] = { ordinary: { threw: rO.threw, error: rO.error }, cold: { threw: rC.threw, error: rC.error }, facade: { threw: rF.threw, error: rF.error }, unchangedClean: caseOk }
  }
  record('I-06a 12 ambiguous empty canonical shapes with legacy source fail closed in O/C/F, bytes unchanged, no leftovers', allOk, caseOut)
})

T('I-06b corrupt canonical/legacy formats fail closed in O/C/F, bytes unchanged, no leftovers', () => {
  const corruptCanonicals = {
    zero: '',
    truncated: text(identity([row('k', 'synthetic keep')])).slice(0, 70),
    invalidJson: '{"memories":[',
    jsonArray: '[]',
    jsonNull: 'null',
    wrongVersion: text({ ...identity([row('k', 'synthetic keep')]), version: 9 }),
    missingTraces: text({ version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [row('k', 'synthetic keep')], deleted: [] }),
    badRow: text(identity([{ text: 123 }])),
  }
  const out = {}; let allOk = true
  for (const [name, content] of Object.entries(corruptCanonicals)) {
    const files = { [NAME]: content, ...legacyFiles({ 'session-old.json': { memories: [LEGIT], traces: [], deleted: [] } }) }
    const b = bundleWith(files)
    const dO = mkdir('i06b-o-' + name); writeIdentity(dO, identity([LIVE], [GONE])); const bO = snap(dO); const rO = restoreOrdinary(dO, b)
    const dC = mkdir('i06b-c-' + name); writeIdentity(dC, identity([LIVE], [GONE])); const bC = snap(dC); const rC = restoreCold(dC, b.files)
    let parsed = content; try { parsed = JSON.parse(content) } catch {}
    const dF = mkdir('i06b-f-' + name); writeIdentity(dF, identity([LIVE], [GONE])); const bF = snap(dF); const rF = tryCall(() => { runtime(dF).restoreBackup(parsed); return readIdentity(dF) })
    const caseOk = rO.threw && same(bO, snap(dO)) && !leftovers(dO).length &&
      rC.threw && same(bC, snap(dC)) && !leftovers(dC).length &&
      rF.threw && same(bF, snap(dF)) && !leftovers(dF).length
    if (!caseOk) allOk = false
    out[name] = { ordinary: { threw: rO.threw, error: rO.error }, cold: { threw: rC.threw, error: rC.error }, facade: { threw: rF.threw, error: rF.error }, unchangedClean: caseOk }
  }
  // Corrupt legacy source alongside placeholder canonical must fail closed, never adapt partial data.
  for (const [name, legacyContent] of Object.entries({ corruptLegacyJson: '{"memories":[', badLegacyRow: text({ memories: [{ text: 123 }], deleted: [] }) })) {
    const files = { [NAME]: PLACEHOLDER_RAW, ...legacyFiles({ 'session-old.json': legacyContent }) }
    const b = bundleWith(files)
    const dO = mkdir('i06b-o-' + name); writeIdentity(dO, identity([LIVE], [GONE])); const bO = snap(dO); const rO = restoreOrdinary(dO, b)
    const dC = mkdir('i06b-c-' + name); writeIdentity(dC, identity([LIVE], [GONE])); const bC = snap(dC); const rC = restoreCold(dC, b.files)
    const dF = mkdir('i06b-f-' + name); writeIdentity(dF, identity([LIVE], [GONE])); const bF = snap(dF); const rF = tryCall(() => { runtime(dF).restoreBackup(PLACEHOLDER); return readIdentity(dF) })
    const caseOk = rO.threw && same(bO, snap(dO)) && !leftovers(dO).length &&
      rC.threw && same(bC, snap(dC)) && !leftovers(dC).length &&
      rF.threw && same(bF, snap(dF)) && !leftovers(dF).length
    if (!caseOk) allOk = false
    out[name] = { ordinary: { threw: rO.threw, error: rO.error }, cold: { threw: rC.threw, error: rC.error }, facade: { threw: rF.threw, error: rF.error }, unchangedClean: caseOk }
  }
  record('I-06b corrupt canonical/legacy formats (8 canonical + 2 placeholder-legacy variants) fail closed in O/C/F, bytes unchanged, no leftovers', allOk, out)
})

T('I-06c ordinary historical restore commit failure rolls back byte-exact; live unchanged/no leftovers', () => {
  const files = { 'session-old.json': { version: 2, memories: [LEGIT, LEGIT2], traces: [], deleted: [GONE] } }
  const src = mkdir('i06c-src'); writeLegacyDir(src, files)
  const bundle = upstream.createLifeMemoryBackup(src)
  const d = mkdir('i06c-live'); writeIdentity(d, identity([LIVE], [GONE]))
  fs.mkdirSync(path.join(d, 'life-memory'), { recursive: true })
  const epi = path.join(d, 'life-memory', 'episodic.json')
  fs.writeFileSync(epi, text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 999 }))
  const before = snap(d)
  let hit = 0; const realRename = fs.renameSync
  const r = tryCall(() => inject({ renameSync: (from, to) => { if (String(to) === epi) { hit++; throw Object.assign(Error('injected commit failure'), { code: 'EIO' }) } return realRename(from, to) } }, () => dataBackup.restoreLifeMemoryBackup(d, bundle)))
  const ok = r.threw && hit >= 1 && same(before, snap(d)) && leftovers(d).length === 0
  record('I-06c injected second-file commit failure during historical backup restore leaves live bytes byte-exact and no temp files', ok, { threw: r.threw, error: r.error, hit, unchanged: same(before, snap(d)), leftovers: leftovers(d) })
})

// ================= I-07: delete after restore, re-restore historical backup does not resurrect =================
T('I-07 delete after historical restore is not resurrected by re-restoring the same historical backup; tombstone retained', () => {
  const files = {
    'session-old.json': { version: 2, memories: [LEGIT, DUP_A], traces: [], deleted: [] },
    'session-Z.json': { version: 2, memories: [LEGIT2, DUP_B], traces: [], deleted: [] },
  }
  const src = mkdir('i07-src'); writeLegacyDir(src, files)
  const bundle = upstream.createLifeMemoryBackup(src)
  const d = mkdir('i07-live'); const r1 = restoreOrdinary(d, bundle)
  const m = runtime(d)
  const removed = m.remove(LEGIT.id)
  const afterRemove = readIdentity(d)
  const r2 = restoreOrdinary(d, bundle)
  const after = r2.threw ? null : r2.value
  const beforeIds = idsOf(r1.value)
  const survivor = beforeIds.find(id => id === DUP_A.id || id === DUP_B.id)
  const ok = !r1.threw && removed === true && afterRemove.deleted.some(x => x.id === LEGIT.id) &&
    !r2.threw && !idsOf(after).includes(LEGIT.id) && !textsOf(after).includes(LEGIT.text) &&
    after.deleted.some(x => x.id === LEGIT.id) &&
    idsOf(after).includes(LEGIT2.id) && survivor && idsOf(after).includes(survivor) &&
    !runtime(d).list().some(x => x.id === LEGIT.id) && leftovers(d).length === 0
  record('I-07 deletion after restore stays deleted after re-restoring historical backup; other legitimate memories retained', ok, { removed, initialMemories: beforeIds, survivor, afterRemove: { memories: idsOf(afterRemove), deleted: afterRemove.deleted.map(x => x.id) }, afterRestore: r2.threw ? { threw: true, error: r2.error } : { memories: idsOf(after), deleted: after2Ids(after) } })
  function after2Ids(state) { return state.deleted.map(x => x.id) }
})

// ================= I-08: stop-write fence/checkpoint blocks historical ordinary restore =================
T('I-08 stop-write fence and checkpoint block ordinary restore of historical backup without touching live bytes; restore succeeds after removal', () => {
  const files = { 'session-old.json': { version: 2, memories: [LEGIT, LEGIT2], traces: [], deleted: [] } }
  const src = mkdir('i08-src'); writeLegacyDir(src, files)
  const bundle = upstream.createLifeMemoryBackup(src)
  const d = mkdir('i08-live'); writeIdentity(d, identity([LIVE], [GONE])); const before = snap(d)
  const fence = path.resolve(d) + '.cold-restore-pending-v1.json'
  const checkpoint = path.resolve(d) + '.cold-checkpoint-v1.json'
  fs.writeFileSync(fence, text({ version: 1, active: true }))
  const blockedFence = restoreOrdinary(d, bundle)
  const afterFence = snap(d)
  fs.rmSync(fence)
  fs.writeFileSync(checkpoint, text({ version: 1 }))
  const blockedCheckpoint = restoreOrdinary(d, bundle)
  const afterCheckpoint = snap(d)
  fs.rmSync(checkpoint)
  const restored = restoreOrdinary(d, bundle)
  const ok = blockedFence.threw && same(afterFence, before) && !leftovers(d).length &&
    blockedCheckpoint.threw && same(afterCheckpoint, before) && !leftovers(d).length &&
    !restored.threw && textsOf(restored.value).includes(LEGIT.text) && textsOf(restored.value).includes(LEGIT2.text)
  record('I-08 stop-write fence/checkpoint block historical ordinary restore with live bytes unchanged; succeeds after removal', ok, { fenceError: blockedFence.error, checkpointError: blockedCheckpoint.error, liveUnchangedAfterFence: same(afterFence, before), liveUnchangedAfterCheckpoint: same(afterCheckpoint, before), restoredMemories: restored.threw ? null : idsOf(restored.value) })
})

fs.rmSync(root, { recursive: true, force: true })
const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ label, summary: { total: results.length, passed: results.length - failed.length, failed: failed.length, failedIds: failed.map(f => f.id) } }))
process.exitCode = failed.length ? 1 : 0
