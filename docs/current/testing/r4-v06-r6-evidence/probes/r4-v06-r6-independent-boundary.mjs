// R4-V06-R6 independent acceptance boundary probe (acceptor-authored).
// Synthetic data only; disposable temp dirs; never touches a real profile.
// Verifies true upstream 2.8.7 export, full historical restore, facade fail-closed
// without legacy source, facade restore from shared-adapter snapshot, authoritative
// store empty ledger, ambiguity/corruption rejection, and restore atomicity.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { syncBuiltinESMExports } from 'node:module'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
const upstream = process.argv[3]
if (!stage || !upstream) throw new Error('usage: node r4-v06-r6-independent-boundary.mjs <stage-root> <upstream-life-package>')
const lib = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life', 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const memory = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)
const storeModule = await import(pathToFileURL(path.join(lib, 'identity-memory-store.mjs')).href)
const upstreamBackup = await import(pathToFileURL(path.join(upstream, 'lib', 'data-backup.mjs')).href)
const { createLongTermMemory, normalizeLegacyIdentityMemory, listLegacyIdentityMemoryFiles } = memory

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r6-ind-'))
let seq = 0
const mkdir = name => { const d = path.join(root, `${++seq}-${name}`); fs.mkdirSync(d, { recursive: true }); return d }
const row = (id, text, extra = {}) => ({ id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [], ...extra })
const tomb = (id, text) => ({ ...row(id, text), deletedAt: '2026-12-29T00:00:00.000Z' })
const NAME = 'long-term-memory/dafeiyu.json'
const SESSION = 'long-term-memory/session-old.json'
const dirOf = d => path.join(d, 'long-term-memory')
const fileOf = d => path.join(d, NAME)
const text = v => JSON.stringify(v, null, 2) + '\n'
const writeFile = (d, rel, content) => { const f = path.join(d, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof content === 'string' ? content : text(content)) }
const readIdentity = d => JSON.parse(fs.readFileSync(fileOf(d), 'utf8'))
const digest = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex')
const snap = d => { const out = {}; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) { const f = path.join(p, e.name), rel = path.relative(d, f).split(path.sep).join('/'); if (e.isDirectory()) { out[rel + '/'] = 'DIR'; walk(f) } else out[rel] = digest(fs.readFileSync(f)) } }; if (fs.existsSync(d)) walk(d); return out }
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const leftovers = d => { const out = []; const walk = p => { for (const e of fs.readdirSync(p, { withFileTypes: true })) { const f = path.join(p, e.name); if (e.isDirectory()) walk(f); else if (/\.tmp$|\.restore-|\.rollback-|\.bak$/.test(e.name)) out.push(path.relative(d, f)) } }; if (fs.existsSync(d)) walk(d); return out }
const tryCall = fn => { try { return { threw: false, value: fn() } } catch (e) { return { threw: true, error: String(e?.message || e), aggregate: e instanceof AggregateError ? e.errors.length : 0 } } }
const runtime = d => createLongTermMemory({ dataDir: d, agents: new Map(), getConfig: () => ({ mainSessionId: 'session-r4v06r6', dmOwnerUid: 'synthetic-owner' }), getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }), getSessionCapabilities: () => ({ persona: true, automaticMemory: true }), defineTool: s => s, logger: { warn() {}, info() {} } })
const inject = (patch, fn) => { const orig = Object.fromEntries(Object.keys(patch).map(k => [k, fs[k]])); Object.assign(fs, patch); syncBuiltinESMExports(); try { return fn() } finally { Object.assign(fs, orig); syncBuiltinESMExports() } }

const LEGIT = row('legit-cat', '我养了一只叫团子的猫，它怕打雷')
const LEGIT2 = row('legit-trip', '去年秋天去过一次青岛看海')
const LIVE = row('live-1', '现有活体合法记忆')
const LEGACY_GONE = tomb('legacy-gone', '旧源里已删除的往事')
const legacySession = { version: 2, memories: [LEGIT, LEGIT2], traces: [], deleted: [LEGACY_GONE] }
const legacyText = text(legacySession)

const results = []
const record = (id, ok, detail) => { results.push({ id, ok: Boolean(ok) }); console.log(JSON.stringify({ id, ok: Boolean(ok), detail })) }
const T = (id, fn) => { try { fn() } catch (e) { record(id, false, { harnessError: String(e?.stack || e).slice(0, 900) }) } }

// ==== U: real upstream 2.8.7 historical export ====
const exportRoot = mkdir('upstream-export-root')
writeFile(exportRoot, 'long-term-memory/session-old.json', legacyText)
writeFile(exportRoot, 'life-memory/episodic.json', { version: 1, episodes: [], archiveKeys: [], updatedAt: 1 })
let upstreamBundle = null
let placeholderRaw = null
T('U-01 real upstream life-2.8.7 export shape: exact placeholder + raw legacy session', () => {
  const b = upstreamBackup.createLifeMemoryBackup(exportRoot)
  upstreamBundle = b
  placeholderRaw = b.files[NAME]
  const p = JSON.parse(placeholderRaw)
  const keys = Object.keys(p).sort()
  const stagePlaceholder = dataBackup.emptyIdentityMemorySnapshot()
  const ok = b.format === 'dafeiyu-life-memory-backup' && b.schema === 2 &&
    Object.hasOwn(b.files, SESSION) && b.files[SESSION] === legacyText &&
    same(keys, ['deleted', 'memories', 'migration', 'policy', 'scope', 'traces', 'version']) &&
    p.version === 3 && p.scope === 'dafeiyu-identity' &&
    same(p.policy, {}) && !Object.hasOwn(p, 'pendingCandidates') &&
    same(p.memories, []) && same(p.traces, []) && same(p.deleted, []) &&
    same(p.migration, { legacySessionFiles: [] }) &&
    JSON.stringify(p) === JSON.stringify(JSON.parse(stagePlaceholder))
  record('U-01 real upstream 2.8.7 export writes exact 7-key placeholder with raw legacy session', ok, { format: b.format, schema: b.schema, files: Object.keys(b.files), placeholderKeys: keys, placeholder: p })
  if (!ok) throw new Error('upstream export shape mismatch')
})

T('U-02 full historical upstream bundle restores legitimate memories through ordinary restore', () => {
  const d = mkdir('u02-ordinary-fresh')
  dataBackup.restoreLifeMemoryBackup(d, upstreamBundle)
  const state = readIdentity(d)
  const listed = runtime(d).list().map(x => x.text)
  const texts = state.memories.map(x => x.text)
  const deletedTexts = state.deleted.map(x => x.text)
  const ok = texts.includes(LEGIT.text) && texts.includes(LEGIT2.text) && !texts.includes(LEGACY_GONE.text) &&
    listed.includes(LEGIT2.text) && deletedTexts.includes(LEGACY_GONE.text) &&
    Array.isArray(state.pendingCandidates) && Number.isFinite(state.policy?.threshold)
  record('U-02 full historical backup restores both legal memories, keeps legacy tombstone and is readable', ok, { texts, deletedTexts, listed, policyKeys: Object.keys(state.policy || {}), hasPendingCandidates: Object.hasOwn(state, 'pendingCandidates') })
})

T('U-03 full historical bundle over live tombstone: deleted text stays gone, other legal memory restored, live tombstone kept', () => {
  const d = mkdir('u03-live-tombstone')
  writeFile(d, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [tomb(LEGIT.id, LEGIT.text)], migration: { legacySessionFiles: [] } })
  dataBackup.restoreLifeMemoryBackup(d, upstreamBundle)
  const state = readIdentity(d)
  const texts = state.memories.map(x => x.text)
  const deletedIds = state.deleted.map(x => String(x.id))
  const ok = !texts.includes(LEGIT.text) && texts.includes(LEGIT2.text) && deletedIds.includes(LEGIT.id) && deletedIds.includes(LEGACY_GONE.id)
  record('U-03 historical restore preserves live tombstone and restores other legitimate memory without resurrection', ok, { texts, deletedIds })
})

T('U-04 cold rollback target from full historical bundle over live tombstone is consistent and live untouched', () => {
  const d = mkdir('u04-cold')
  writeFile(d, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [tomb(LEGIT.id, LEGIT.text)], migration: { legacySessionFiles: [] } })
  const before = snap(d)
  const r = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(d, upstreamBundle.files)[NAME]))
  const texts = r.threw ? [] : r.value.memories.map(x => x.text)
  const deletedIds = r.threw ? [] : r.value.deleted.map(x => String(x.id))
  const ok = !r.threw && texts.includes(LEGIT2.text) && !texts.includes(LEGIT.text) && deletedIds.includes(LEGIT.id) && same(before, snap(d))
  record('U-04 cold rollback target adapts full historical bundle, keeps tombstone, never writes live', ok, { threw: r.threw, error: r.error, texts, deletedIds })
})

// ==== F: facade boundary ====
T('F-01 facade rejects raw export placeholder without legacy source, live bytes unchanged, explicit error', () => {
  const d = mkdir('f01-raw-placeholder')
  writeFile(d, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [tomb(LEGIT.id, LEGIT.text)], migration: { legacySessionFiles: [] } })
  const before = snap(d)
  const r = tryCall(() => runtime(d).restoreBackup(JSON.parse(placeholderRaw)))
  const ok = r.threw && /历史导出空占位|无法判定/.test(r.error) && same(before, snap(d)) && !leftovers(d).length
  record('F-01 facade rejects bare raw placeholder fail-closed with unchanged live bytes', ok, { threw: r.threw, error: r.error, unchanged: same(before, snap(d)), leftovers: leftovers(d) })
})

T('F-02 facade rejects wrapped export placeholder without legacy source, live bytes unchanged', () => {
  const d = mkdir('f02-wrapped-placeholder')
  writeFile(d, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [tomb(LEGIT.id, LEGIT.text)], migration: { legacySessionFiles: [] } })
  const before = snap(d)
  const wrapped = { format: storeModule.MEMORY_BACKUP_FORMAT, schema: storeModule.MEMORY_BACKUP_SCHEMA, createdAt: '2026-12-31T00:00:00.000Z', memory: JSON.parse(placeholderRaw) }
  const r = tryCall(() => runtime(d).restoreBackup(wrapped))
  const ok = r.threw && /历史导出空占位|无法判定/.test(r.error) && same(before, snap(d)) && !leftovers(d).length
  record('F-02 facade rejects wrapped raw placeholder fail-closed with unchanged live bytes', ok, { threw: r.threw, error: r.error, unchanged: same(before, snap(d)), leftovers: leftovers(d) })
})

T('F-03 facade rejects raw placeholder on empty live dir and creates nothing', () => {
  const d = mkdir('f03-empty-live')
  const before = snap(d)
  const r = tryCall(() => runtime(d).restoreBackup(JSON.parse(placeholderRaw)))
  const ok = r.threw && same(before, snap(d)) && !leftovers(d).length
  record('F-03 facade rejects placeholder without creating any live file or temp residue', ok, { threw: r.threw, error: r.error, unchanged: same(before, snap(d)), leftovers: leftovers(d) })
})

function adaptedFromUpstream() {
  const files = upstreamBundle.files
  const names = listLegacyIdentityMemoryFiles(Object.keys(files).filter(n => n.startsWith('long-term-memory/')).map(n => n.slice('long-term-memory/'.length)))
  return normalizeLegacyIdentityMemory(names.map(n => [n, JSON.parse(files['long-term-memory/' + n])]))
}

T('F-04 facade accepts shared-adapter snapshot (bare): restores legal memory, keeps tombstone, no resurrection', () => {
  const adapted = adaptedFromUpstream()
  const d = mkdir('f04-adapted-bare')
  writeFile(d, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [tomb(LEGIT.id, LEGIT.text)], migration: { legacySessionFiles: [] } })
  const r = tryCall(() => { runtime(d).restoreBackup(adapted); return readIdentity(d) })
  const texts = r.threw ? [] : r.value.memories.map(x => x.text)
  const deletedIds = r.threw ? [] : r.value.deleted.map(x => String(x.id))
  const ok = !r.threw && texts.includes(LEGIT2.text) && !texts.includes(LEGIT.text) && deletedIds.includes(LEGIT.id) && deletedIds.includes(LEGACY_GONE.id) && !leftovers(d).length
  record('F-04 facade restores shared-adapter snapshot with identical tombstone semantics', ok, { adaptedMemories: adapted.memories.map(x => x.id), threw: r.threw, error: r.error, texts, deletedIds })
})

T('F-05 facade accepts wrapped shared-adapter snapshot and restores correctly', () => {
  const adapted = adaptedFromUpstream()
  const d = mkdir('f05-adapted-wrapped')
  writeFile(d, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [tomb(LEGIT.id, LEGIT.text)], migration: { legacySessionFiles: [] } })
  const wrapped = { format: storeModule.MEMORY_BACKUP_FORMAT, schema: storeModule.MEMORY_BACKUP_SCHEMA, createdAt: '2026-12-31T00:00:00.000Z', memory: adapted }
  const r = tryCall(() => { runtime(d).restoreBackup(wrapped); return readIdentity(d) })
  const texts = r.threw ? [] : r.value.memories.map(x => x.text)
  const deletedIds = r.threw ? [] : r.value.deleted.map(x => String(x.id))
  const ok = !r.threw && texts.includes(LEGIT2.text) && !texts.includes(LEGIT.text) && deletedIds.includes(LEGIT.id) && deletedIds.includes(LEGACY_GONE.id)
  record('F-05 facade restores wrapped shared-adapter snapshot with tombstone preserved', ok, { threw: r.threw, error: r.error, texts, deletedIds })
})

T('F-06 facade result from adapted snapshot equals ordinary restore of full historical bundle', () => {
  const adapted = adaptedFromUpstream()
  const dF = mkdir('f06-facade'); writeFile(dF, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [tomb(LEGIT.id, LEGIT.text)], migration: { legacySessionFiles: [] } })
  const dO = mkdir('f06-ordinary'); writeFile(dO, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [tomb(LEGIT.id, LEGIT.text)], migration: { legacySessionFiles: [] } })
  const rf = tryCall(() => { runtime(dF).restoreBackup(adapted); return readIdentity(dF) })
  const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dO, upstreamBundle); return readIdentity(dO) })
  const sem = s => JSON.stringify({ memories: s.memories.map(x => String(x.id)).sort(), deleted: s.deleted.map(x => (x.id ? 'id:' + x.id : 'text:' + x.text)).sort() })
  const ok = !rf.threw && !ro.threw && sem(rf.value) === sem(ro.value)
  record('F-06 facade adapted snapshot and ordinary full backup produce identical memory/deletion semantics', ok, { facade: rf.threw ? rf.error : sem(rf.value), ordinary: ro.threw ? ro.error : sem(ro.value) })
})

// ==== S: real store-written authoritative empty ledger ====
T('S-01 real store-written empty ledger is 8-key authoritative shape and blocks stale legacy import in all entries', () => {
  const seed = mkdir('s01-store-seed')
  writeFile(seed, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [], migration: { legacySessionFiles: [] } })
  runtime(seed).clear()
  const storeEmpty = readIdentity(seed)
  const keys = Object.keys(storeEmpty).sort()
  const shapeOk = same(keys, ['deleted', 'memories', 'migration', 'pendingCandidates', 'policy', 'scope', 'traces', 'version']) &&
    Array.isArray(storeEmpty.pendingCandidates) && storeEmpty.memories.length === 0 && storeEmpty.deleted.length === 0 &&
    Object.keys(storeModule.DEFAULT_MEMORY_POLICY).every(k => Number.isFinite(storeEmpty.policy[k])) &&
    storeModule.isAuthoritativeEmptyIdentityLedger(storeEmpty) && !storeModule.isAuthoritativeEmptyIdentityLedger(JSON.parse(placeholderRaw))
  const stale = { version: 2, memories: [LEGIT], traces: [], deleted: [] }
  const f = { ...upstreamBundle.files, [NAME]: text(storeEmpty), [SESSION]: text(stale) }
  const inc = { ...upstreamBundle, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) }
  const outs = {}
  let allOk = shapeOk
  for (const mode of ['ordinary', 'cold', 'facade']) {
    const d = mkdir('s01-' + mode)
    writeFile(d, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] } })
    let r
    if (mode === 'ordinary') r = tryCall(() => { dataBackup.restoreLifeMemoryBackup(d, inc); return readIdentity(d) })
    else if (mode === 'cold') r = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(d, inc.files)[NAME]))
    else r = tryCall(() => { runtime(d).restoreBackup(storeEmpty); return readIdentity(d) })
    const s = r.threw ? null : r.value
    const ok = !r.threw && s.memories.length === 0 && !s.memories.some(x => x.text === LEGIT.text)
    outs[mode] = { threw: r.threw, error: r.error, memories: s ? s.memories.length : null, texts: s ? s.memories.map(x => x.text) : null }
    allOk = allOk && ok
  }
  record('S-01 real store-written empty ledger shape authoritative; stale legacy source never backfills in O/C/F', allOk, { shapeOk, keys, policyKeys: Object.keys(storeEmpty.policy || {}), pendingCandidates: storeEmpty.pendingCandidates, outs })
})

// ==== A: ambiguity / damage ====
const policyDefault = { ...storeModule.DEFAULT_MEMORY_POLICY }
function ambiguousVariants() {
  const base = { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] }, pendingCandidates: [] }
  return {
    'partial-policy-no-legacy': { ...base, policy: { baseHalfLifeDays: 30 } },
    'extra-field-no-legacy': { ...base, policy: policyDefault, extra: true },
    'missing-migration-no-legacy': { version: 3, scope: 'dafeiyu-identity', policy: policyDefault, memories: [], traces: [], deleted: [], pendingCandidates: [] },
    'missing-pending-no-legacy': { version: 3, scope: 'dafeiyu-identity', policy: policyDefault, memories: [], traces: [], deleted: [], migration: { legacySessionFiles: [] } },
  }
}

T('A-01 ambiguous empty canonical WITH legacy source fails closed across O/C/F, bytes unchanged, no residue', () => {
  const out = {}
  let allOk = true
  for (const [name, state] of Object.entries(ambiguousVariants())) {
    const f = { ...upstreamBundle.files, [NAME]: text(state) }
    const inc = { ...upstreamBundle, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) }
    const dO = mkdir('a01-o-' + name); writeFile(dO, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [], migration: { legacySessionFiles: [] } }); const bO = snap(dO)
    const ro = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, inc))
    const dC = mkdir('a01-c-' + name); writeFile(dC, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [], migration: { legacySessionFiles: [] } }); const bC = snap(dC)
    const rc = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, inc.files))
    const dF = mkdir('a01-f-' + name); writeFile(dF, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [], migration: { legacySessionFiles: [] } }); const bF = snap(dF)
    const rf = tryCall(() => runtime(dF).restoreBackup(state))
    const ok = ro.threw && /无法判定/.test(ro.error) && same(bO, snap(dO)) && !leftovers(dO).length &&
      rc.threw && /无法判定/.test(rc.error) && same(bC, snap(dC)) &&
      rf.threw && /无法判定/.test(rf.error) && same(bF, snap(dF)) && !leftovers(dF).length
    allOk = allOk && ok
    out[name] = { ordinary: { threw: ro.threw, error: ro.error }, cold: { threw: rc.threw, error: rc.error }, facade: { threw: rf.threw, error: rf.error }, unchanged: same(bO, snap(dO)) && same(bC, snap(dC)) && same(bF, snap(dF)), ok }
  }
  record('A-01 ambiguous empty canonical with legacy sources fails closed in ordinary, cold and facade', allOk, out)
})

T('A-02 ambiguous empty canonical WITHOUT legacy source fails closed across O/C/F (must not silently restore empty)', () => {
  const out = {}
  let allOk = true
  for (const [name, state] of Object.entries(ambiguousVariants())) {
    const f = { ...upstreamBundle.files, [NAME]: text(state) }
    delete f[SESSION]
    const inc = { ...upstreamBundle, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) }
    const dO = mkdir('a02-o-' + name); writeFile(dO, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [], migration: { legacySessionFiles: [] } }); const bO = snap(dO)
    const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dO, inc); return readIdentity(dO) })
    const dC = mkdir('a02-c-' + name); writeFile(dC, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [], migration: { legacySessionFiles: [] } }); const bC = snap(dC)
    const rc = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, inc.files)[NAME]))
    const dF = mkdir('a02-f-' + name); writeFile(dF, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [], migration: { legacySessionFiles: [] } }); const bF = snap(dF)
    const rf = tryCall(() => runtime(dF).restoreBackup(state))
    const okO = ro.threw && same(bO, snap(dO)) && !leftovers(dO).length
    const okC = rc.threw && same(bC, snap(dC))
    const okF = rf.threw && same(bF, snap(dF)) && !leftovers(dF).length
    const ok = okO && okC && okF
    allOk = allOk && ok
    out[name] = { ordinary: { threw: ro.threw, error: ro.error, unchanged: same(bO, snap(dO)), afterMemories: ro.threw ? null : ro.value.memories.map(x => x.text) }, cold: { threw: rc.threw, error: rc.error, unchanged: same(bC, snap(dC)), targetMemories: rc.threw ? null : rc.value.memories.map(x => x.text) }, facade: { threw: rf.threw, error: rf.error, unchanged: same(bF, snap(dF)) }, ok }
  }
  record('A-02 ambiguous empty canonical without legacy sources fails closed in ordinary, cold and facade', allOk, out)
})

T('A-04 exact export placeholder without legacy source remains a legitimate empty historical backup in ordinary/cold', () => {
  const f = { ...upstreamBundle.files }
  delete f[SESSION]
  f[NAME] = placeholderRaw
  const inc = { ...upstreamBundle, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) }
  const dO = mkdir('a04-ordinary'); writeFile(dO, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [], migration: { legacySessionFiles: [] } })
  const ro = tryCall(() => { dataBackup.restoreLifeMemoryBackup(dO, inc); return readIdentity(dO) })
  const dC = mkdir('a04-cold'); writeFile(dC, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [], migration: { legacySessionFiles: [] } })
  const rc = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, inc.files)[NAME]))
  const ok = !ro.threw && ro.value.memories.length === 0 && !rc.threw && rc.value.memories.length === 0
  record('A-04 exact export placeholder without legacy sources restores empty as legitimate historical empty backup', ok, { ordinary: { threw: ro.threw, error: ro.error, memories: ro.threw ? null : ro.value.memories.length }, cold: { threw: rc.threw, error: rc.error, memories: rc.threw ? null : rc.value.memories.length } })
})

T('A-03 damaged legacy source / damaged canonical with placeholder fails closed with unchanged live bytes', () => {
  const cases = {}
  let allOk = true
  const badLegacy = { ...upstreamBundle.files, [SESSION]: '{not json' }
  const badCanonical = { ...upstreamBundle.files, [NAME]: '{not json' }
  for (const [label, files] of [['damaged-legacy-source', badLegacy], ['damaged-canonical-json', badCanonical]]) {
    const inc = { ...upstreamBundle, files, hashes: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, digest(v)])) }
    const d = mkdir('a03-' + label); writeFile(d, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [], migration: { legacySessionFiles: [] } }); const before = snap(d)
    const ro = tryCall(() => dataBackup.restoreLifeMemoryBackup(d, inc))
    const rc = tryCall(() => dataBackup.protectMemoryRollbackFiles(d, inc.files))
    const ok = ro.threw && rc.threw && same(before, snap(d)) && !leftovers(d).length
    allOk = allOk && ok
    cases[label] = { ordinary: { threw: ro.threw, error: ro.error }, cold: { threw: rc.threw, error: rc.error }, unchanged: same(before, snap(d)), leftovers: leftovers(d), ok }
  }
  record('A-03 damaged historical backup components fail closed before any write', allOk, cases)
})

// ==== R: restore failure atomicity ====
T('R-01 historical restore commit failure rolls back committed files and leaves no temp/dir residue', () => {
  const d = mkdir('r01-atomic')
  writeFile(d, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [tomb(LEGIT.id, LEGIT.text)], migration: { legacySessionFiles: [] } })
  writeFile(d, 'life-memory/episodic.json', { version: 1, episodes: [], archiveKeys: [], updatedAt: 1 })
  const before = snap(d)
  let hit = 0
  const origRename = fs.renameSync
  const r = inject({ renameSync(from, to) { if (String(to).endsWith('session-old.json') && !hit++) throw Object.assign(new Error('injected RENAME FAIL'), { code: 'EPERM' }); return origRename(from, to) } }, () => tryCall(() => dataBackup.restoreLifeMemoryBackup(d, upstreamBundle)))
  const after = snap(d)
  const ok = r.threw && hit >= 1 && same(before, after) && !leftovers(d).length
  record('R-01 historical restore commit failure restores exact live bytes and removes temp files', ok, { threw: r.threw, error: r.error, hit, unchanged: same(before, after), leftovers: leftovers(d), before: Object.keys(before), after: Object.keys(after) })
})

T('W-01 stop-write fence/checkpoint block historical ordinary restore and keep live bytes unchanged', () => {
  const d = mkdir('w01-fence')
  writeFile(d, NAME, { version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [LIVE], traces: [], deleted: [tomb(LEGIT.id, LEGIT.text)], migration: { legacySessionFiles: [] } })
  const before = snap(d)
  const fence = path.resolve(d) + '.cold-restore-pending-v1.json'
  const checkpoint = path.resolve(d) + '.cold-checkpoint-v1.json'
  fs.writeFileSync(fence, text({ version: 1, active: true }))
  const rf = tryCall(() => dataBackup.restoreLifeMemoryBackup(d, upstreamBundle))
  const afterFence = snap(d)
  fs.rmSync(fence)
  fs.writeFileSync(checkpoint, text({ version: 1 }))
  const rc = tryCall(() => dataBackup.restoreLifeMemoryBackup(d, upstreamBundle))
  const afterCheckpoint = snap(d)
  fs.rmSync(checkpoint)
  const ok = rf.threw && rc.threw && same(afterFence, before) && same(afterCheckpoint, before) && !leftovers(d).length
  record('W-01 stop-write fence and checkpoint block historical restore without touching live', ok, { fenceError: rf.error, checkpointError: rc.error, unchangedAfterFence: same(afterFence, before), unchangedAfterCheckpoint: same(afterCheckpoint, before) })
})

fs.rmSync(root, { recursive: true, force: true })
const passed = results.filter(r => r.ok).length
console.log(JSON.stringify({ summary: { total: results.length, passed, failed: results.length - passed, failedIds: results.filter(r => !r.ok).map(r => r.id) } }))
process.exitCode = passed === results.length ? 0 : 1
