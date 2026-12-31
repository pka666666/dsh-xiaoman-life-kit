// Three-entry identity-memory restore consistency (R4-D06-R4).
// X-01..X-11 are the independent adversarial probes from PR #55
// (docs/current/testing/r4-v06-r3-evidence/probes/r4-v06-r3-adversarial.mjs),
// kept verbatim so the rejected cases stay reproducible on any candidate.
// X-12..X-16 add the migration-order, legacy same-text, exact-capacity and
// recover-after-failure cases required by R4-D06-R4.
// Runs only against isolated staged releases with synthetic data under the OS temp dir:
//   node scripts/verify-identity-restore-consistency.mjs <stage-root> [label]
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r4-v06-r3-adversarial.mjs <stage-root> [label]')
const label = process.argv[3] || path.basename(stage)
const pkg = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life')
const lib = path.join(pkg, 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const { createLongTermMemory } = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r3-adv-'))
let seq = 0
const mkdir = name => { const d = path.join(root, `${++seq}-${name}`); fs.mkdirSync(d, { recursive: true }); return d }
const row = (id, text, extra = {}) => ({
  id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z',
  category: 'event', importance: 0.5, tags: ['r4v06r3'], source: 'owner', sourceKey: '', evidenceKeys: [], ...extra,
})
const tomb = (id, text) => ({ ...row(id, text), deletedAt: '2026-12-29T00:00:00.000Z' })
const identity = (memories, deleted = [], version = 3) => ({
  version, scope: 'dafeiyu-identity', policy: {}, memories, traces: [], deleted,
  migration: { legacySessionFiles: [] },
})
const identityPath = dataDir => path.join(dataDir, 'long-term-memory', 'dafeiyu.json')
const writeIdentity = (dataDir, state) => {
  fs.mkdirSync(path.dirname(identityPath(dataDir)), { recursive: true })
  fs.writeFileSync(identityPath(dataDir), typeof state === 'string' ? state : JSON.stringify(state, null, 2) + '\n')
}
const readIdentity = dataDir => JSON.parse(fs.readFileSync(identityPath(dataDir), 'utf8'))
const digest = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex')
const rebuildMemoryBundle = (bundle, identityText) => {
  const files = { ...bundle.files, 'long-term-memory/dafeiyu.json': identityText }
  const hashes = Object.fromEntries(Object.keys(files).map(k => [k, digest(files[k])]))
  return { ...bundle, files, hashes }
}
const seedDataDir = (name, state, { identityDir = true } = {}) => {
  const d = mkdir(name)
  fs.mkdirSync(path.join(d, 'life-memory'), { recursive: true })
  fs.writeFileSync(path.join(d, 'life-memory', 'episodic.json'), JSON.stringify({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }) + '\n')
  if (identityDir) writeIdentity(d, state)
  return d
}
const makeRuntime = dataDir => createLongTermMemory({
  dataDir,
  agents: new Map(),
  getConfig: () => ({ mainSessionId: 'session-r4v06r3', dmOwnerUid: '123456' }),
  getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }),
  getSessionCapabilities: () => ({ persona: true, automaticMemory: true }),
  defineTool: s => s,
  logger: { warn() {}, info() {} },
})
const wrapped = (memory, createdAt = '2026-12-30T00:00:00.000Z') => ({
  format: 'dsh-dafeiyu-identity-memory-backup', schema: 1, createdAt, memory,
})
const listLeftovers = dir => {
  const out = []
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (/\.tmp$|\.restore-|\.staging-|\.rollback-/.test(e.name)) out.push(path.relative(dir, p)) } }
  if (fs.existsSync(dir)) walk(dir)
  return out
}
const snapDir = dir => {
  const out = {}
  const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const p = path.join(d, e.name); if (e.isDirectory()) { out[path.relative(dir, p) + '/'] = 'DIR'; walk(p) } else out[path.relative(dir, p)] = crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex') } }
  walk(dir)
  return out
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const tryCall = fn => { try { return { threw: false, value: fn() } } catch (e) { return { threw: true, error: String(e?.message || e) } } }

const results = []
const record = (id, ok, detail) => { results.push({ id, ok: Boolean(ok), detail }); console.log(JSON.stringify({ label, id, ok: Boolean(ok), detail })) }

// Base empty bundle to rebuild custom identity content into.
const templateBundle = () => { const src = seedDataDir('template', identity([])); return dataBackup.createLifeMemoryBackup(src) }

// X-01: current identity deleted ledger over capacity (1501 > 1500). O/C must reject;
// check whether facade truncates and resurrects the dropped tombstone's memory.
try {
  const text = 'R4V06R3 超限当前账本复活记忆'
  const big = [tomb('resurrect-x1', text), ...Array.from({ length: 1500 }, (_, i) => tomb('t' + i, 'R4V06R3 超限墓碑 ' + i))]
  const incoming = identity([row('resurrect-x1', text), row('keep-x1', 'R4V06R3 超限保留')], [])
  const bundle = rebuildMemoryBundle(templateBundle(), JSON.stringify(incoming, null, 2) + '\n')

  const dO = seedDataDir('x01-ordinary', identity([], big))
  const beforeO = fs.readFileSync(identityPath(dO), 'utf8')
  const rO = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, bundle))
  const oUnchanged = fs.readFileSync(identityPath(dO), 'utf8') === beforeO

  const dC = seedDataDir('x01-cold', identity([], big))
  const rC = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, { ...bundle.files }))

  const dF = mkdir('x01-facade'); const memory = makeRuntime(dF); fs.mkdirSync(memory.storeDir, { recursive: true })
  writeIdentity(dF, identity([], big))
  const beforeF = fs.readFileSync(identityPath(dF), 'utf8')
  const rF = tryCall(() => memory.restoreBackup(wrapped(incoming)))
  const afterF = readIdentity(dF)
  const fResurrected = afterF.memories.some(m => m.id === 'resurrect-x1')
  const fChanged = fs.readFileSync(identityPath(dF), 'utf8') !== beforeF
  const fDeleted = afterF.deleted.length
  const ok = rO.threw && rC.threw && rF.threw && oUnchanged && fChanged === false
  record('X-01 current deleted=1501 over capacity: O/C reject; facade must not truncate/resurrect', ok, {
    ordinary: { threw: rO.threw, error: rO.error, unchanged: oUnchanged },
    cold: { threw: rC.threw, error: rC.error },
    facade: { threw: rF.threw, error: rF.error, changed: fChanged, resurrected: fResurrected, beforeDeleted: big.length, afterDeleted: fDeleted, memories: afterF.memories.map(m => m.id), deletedHasDroppedTombstone: afterF.deleted.some(m => m.id === 'resurrect-x1') },
  })
} catch (e) { record('X-01 current deleted=1501 over capacity', false, { error: String(e?.stack || e) }) }

// X-02: over-capacity durable current variants matrix across all three entries.
try {
  const variants = {
    'current-deleted-1501': identity([], [tomb('d0', 'R4V06R3 当前超限0'), ...Array.from({ length: 1500 }, (_, i) => tomb('d' + (i + 1), 'R4V06R3 当前超限' + (i + 1)))]),
    'current-memories-5001': identity([...Array.from({ length: 5001 }, (_, i) => row('m' + i, 'R4V06R3 当前超限记忆 ' + i))]),
    'current-traces-101': { ...identity([row('keep-2', 'R4V06R3 保留 2')]), traces: Array.from({ length: 101 }, (_, i) => ({ q: 'q' + i, a: 'a' + i })) },
    'current-row-empty-text': identity([row('keep-2', 'R4V06R3 保留 2'), { id: 'bad-2', text: '  ' }]),
    'current-row-null': identity([row('keep-2', 'R4V06R3 保留 2'), null]),
    'current-row-tags-bad': identity([row('keep-2', 'R4V06R3 保留 2', { tags: 'no' })]),
  }
  const incoming = identity([row('incoming-2', 'R4V06R3 新记录 2')])
  const bundle = rebuildMemoryBundle(templateBundle(), JSON.stringify(incoming, null, 2) + '\n')
  const detail = {}
  let allRejected = true
  for (const [name, cur] of Object.entries(variants)) {
    const stateText = JSON.stringify(cur, null, 2) + '\n'
    const dO = seedDataDir('x02-o-' + name, stateText)
    const rO = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, bundle)); const oU = fs.readFileSync(identityPath(dO), 'utf8') === stateText
    const dC = seedDataDir('x02-c-' + name, stateText)
    const rC = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, { ...bundle.files }))
    const dF = mkdir('x02-f-' + name); const memory = makeRuntime(dF); fs.mkdirSync(memory.storeDir, { recursive: true }); writeIdentity(dF, stateText)
    const rF = tryCall(() => memory.restoreBackup(wrapped(incoming))); const fU = fs.readFileSync(identityPath(dF), 'utf8') === stateText
    const row = { ordinary: { threw: rO.threw, unchanged: oU, error: rO.error }, cold: { threw: rC.threw, error: rC.error }, facade: { threw: rF.threw, unchanged: fU, error: rF.error, leftovers: listLeftovers(dF) } }
    detail[name] = row
    if (!(rO.threw && oU && rC.threw && rF.threw && fU)) allRejected = false
  }
  record('X-02 current-store over-capacity/malformed variants reject uniformly before write', allRejected, detail)
} catch (e) { record('X-02 current-store over-capacity matrix', false, { error: String(e?.stack || e) }) }

// X-03a: facade restoreBackup on missing dafeiyu.json + legacy session file whose deleted ledger
// itself exceeds capacity (1501). readStore migration silently slices to last 1500; the dropped
// tombstone must not cause the deleted memory to be resurrected.
try {
  const text = 'R4V06R3 历史会话超限墓碑 0'
  const d = mkdir('x03a-facade-migrate'); const memory = makeRuntime(d)
  fs.mkdirSync(memory.storeDir, { recursive: true })
  const legacy = { memories: [], deleted: [tomb('ld0', text), ...Array.from({ length: 1500 }, (_, i) => tomb('ld' + (i + 1), 'R4V06R3 历史会话墓碑 ' + (i + 1)))] }
  fs.writeFileSync(path.join(memory.storeDir, 'session-legacy.json'), JSON.stringify(legacy, null, 2) + '\n')
  const incoming = identity([row('ld0', text), row('keep-3', 'R4V06R3 facade 迁移保留 3')])
  const rF = tryCall(() => memory.restoreBackup(wrapped(incoming)))
  const afterFiles = rF.threw ? null : readIdentity(d)
  const resurrected = Boolean(afterFiles?.memories?.some(m => m.id === 'ld0'))
  const deletedCount = afterFiles?.deleted?.length ?? null
  record('X-03a legacy over-capacity deleted ledger must not be truncated to resurrect memory', rF.threw || !resurrected, {
    threw: rF.threw, error: rF.error, resurrected, deletedCount, memories: afterFiles?.memories?.map(m => m.id) ?? null,
  })
} catch (e) { record('X-03a legacy over-capacity ledger truncation', false, { error: String(e?.stack || e) }) }

// X-03b: facade restoreBackup with current dafeiyu.json containing an invalid deterministic fact
// plus a malformed row: readStore repairs+writes before strict validation rejects; O/C reject untouched.
try {
  const badRow = { id: 'bad-det-3', text: '主人喜欢「什么」', source: 'owner-deterministic', 事实键: '主人.偏好.饮料', category: 'event', at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', importance: 0.5, tags: [] }
  const cur = identity([row('keep-3', 'R4V06R3 保留 3'), badRow, { id: 'bad-empty-3', text: '  ' }])
  const stateText = JSON.stringify(cur, null, 2) + '\n'
  const incoming = identity([row('incoming-3', 'R4V06R3 新记录 3')])
  const bundle = rebuildMemoryBundle(templateBundle(), JSON.stringify(incoming, null, 2) + '\n')
  const dO = seedDataDir('x03b-o', stateText)
  const rO = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, bundle)); const oU = fs.readFileSync(identityPath(dO), 'utf8') === stateText
  const dC = seedDataDir('x03b-c', stateText)
  const rC = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, { ...bundle.files }))
  const dF = mkdir('x03b-f'); const memory = makeRuntime(dF); fs.mkdirSync(memory.storeDir, { recursive: true }); writeIdentity(dF, stateText)
  const rF = tryCall(() => memory.restoreBackup(wrapped(incoming)))
  const fU = fs.readFileSync(identityPath(dF), 'utf8') === stateText
  const afterF3 = fU ? null : readIdentity(dF)
  record('X-03b failed facade restore must not mutate live store (deterministic-fact repair side effect)', rO.threw && oU && rC.threw && rF.threw && fU, {
    ordinary: { threw: rO.threw, unchanged: oU, error: rO.error },
    cold: { threw: rC.threw, error: rC.error },
    facade: { threw: rF.threw, unchanged: fU, error: rF.error, leftovers: listLeftovers(dF), beforeMemories: cur.memories.map(m => m.id), afterMemories: afterF3?.memories?.map(m => m.id) ?? null, afterDeleted: afterF3?.deleted?.map(m => m.id) ?? null },
  })
} catch (e) { record('X-03b facade failed restore repair side effect', false, { error: String(e?.stack || e) }) }

// X-04: live dir has no dafeiyu.json but a legacy session-*.json deletion tombstone.
// Compare whether O/C/F replay the legacy deletion decision.
try {
  const text = 'R4V06R3 历史会话已删除'
  const legacy = { memories: [row('legacy-keep', 'R4V06R3 历史会话保留')], deleted: [tomb('legacy-del', text)] }
  const incoming = identity([row('legacy-del', text), row('legacy-other', text), row('legacy-keep', 'R4V06R3 历史会话保留')], [])
  const bundle = rebuildMemoryBundle(templateBundle(), JSON.stringify(incoming, null, 2) + '\n')
  const dO = seedDataDir('x04-o', identity([])); fs.rmSync(identityPath(dO)); fs.writeFileSync(path.join(dO, 'long-term-memory', 'session-legacy.json'), JSON.stringify(legacy, null, 2) + '\n')
  const rO = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, bundle)); const oMem = rO.threw ? null : readIdentity(dO).memories.map(m => m.id)
  const dC = seedDataDir('x04-c', identity([])); fs.rmSync(identityPath(dC)); fs.writeFileSync(path.join(dC, 'long-term-memory', 'session-legacy.json'), JSON.stringify(legacy, null, 2) + '\n')
  const rC = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, { ...bundle.files })); const cMem = rC.threw ? null : JSON.parse(rC.value['long-term-memory/dafeiyu.json']).memories.map(m => m.id)
  const dF = mkdir('x04-f'); const memory = makeRuntime(dF); fs.mkdirSync(memory.storeDir, { recursive: true }); fs.writeFileSync(path.join(memory.storeDir, 'session-legacy.json'), JSON.stringify(legacy, null, 2) + '\n')
  const rF = tryCall(() => memory.restoreBackup(wrapped(incoming))); const fMem = rF.threw ? null : readIdentity(dF).memories.map(m => m.id)
  const oKeeps = (oMem || []).includes('legacy-del'), cKeeps = (cMem || []).includes('legacy-del'), fKeeps = (fMem || []).includes('legacy-del')
  const agree = rO.threw === rC.threw && rC.threw === rF.threw && oKeeps === cKeeps && cKeeps === fKeeps
  record('X-04 legacy session deletion ledger: O/C/F must agree whether legacy-del is replayed', agree, {
    ordinary: { threw: rO.threw, error: rO.error, memories: oMem, keptDeletedMemory: oKeeps },
    cold: { threw: rC.threw, error: rC.error, memories: cMem, keptDeletedMemory: cKeeps },
    facade: { threw: rF.threw, error: rF.error, memories: fMem, keptDeletedMemory: fKeeps },
  })
} catch (e) { record('X-04 legacy session deletion ledger divergence', false, { error: String(e?.stack || e) }) }

// X-05: malformed / over-capacity incoming backups must be rejected before write by all three entries.
try {
  const baseRow = row('keep-5', 'R4V06R3 保留 5')
  const variants = {
    'text-blank': identity([row('bad', '  '), baseRow]),
    'text-missing': identity([{ id: 'bad' }, baseRow]),
    'row-null': identity([null, baseRow]),
    'row-array': identity([['bad'], baseRow]),
    'text-number': identity([{ id: 'bad', text: 5 }, baseRow]),
    'text-3001': identity([row('bad', 'x'.repeat(3001)), baseRow]),
    'tags-string': identity([row('bad', '标签', { tags: 'no' }), baseRow]),
    'tags-null': identity([row('bad', '标签', { tags: null }), baseRow]),
    'tags-21': identity([row('bad', '标签', { tags: Array.from({ length: 21 }, (_, i) => 't' + i) }), baseRow]),
    'tag-101': identity([row('bad', '标签', { tags: ['x'.repeat(101)] }), baseRow]),
    'tag-nonstring': identity([row('bad', '标签', { tags: ['ok', 7] }), baseRow]),
    'deleted-null-row': identity([baseRow], [null]),
    'deleted-blank-text': identity([baseRow], [{ id: 'tomb-bad', text: '   ' }]),
    'deleted-1501': identity([baseRow], Array.from({ length: 1501 }, (_, i) => tomb('td' + i, 'R4V06R3 超限删除 ' + i))),
    'memories-5001': identity([...Array.from({ length: 5001 }, (_, i) => row('mm' + i, 'R4V06R3 超限记忆 ' + i))]),
    'traces-101': { ...identity([baseRow]), traces: Array.from({ length: 101 }, (_, i) => ({ q: 'q' + i })) },
    'version-4': { ...identity([baseRow]), version: 4 },
    'deleted-not-array': { ...identity([baseRow]), deleted: {} },
    'traces-missing': { version: 3, memories: [baseRow], deleted: [] },
  }
  const detail = {}
  let allOk = true
  for (const [name, inc] of Object.entries(variants)) {
    const text = JSON.stringify(inc, null, 2) + '\n'
    const bundle = rebuildMemoryBundle(templateBundle(), text)
    const liveState = JSON.stringify(identity([row('live-5', 'R4V06R3 活体 5')]), null, 2) + '\n'
    const dO = seedDataDir('x05-o-' + name, liveState)
    const inspectO = tryCall(() => dataBackup.inspectLifeMemoryBackup(bundle))
    const rO = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, bundle))
    const oU = fs.readFileSync(identityPath(dO), 'utf8') === liveState; const oL = listLeftovers(dO)
    const dC = seedDataDir('x05-c-' + name, liveState)
    const rC = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, { ...bundle.files }))
    const cU = fs.readFileSync(identityPath(dC), 'utf8') === liveState
    const dF = mkdir('x05-f-' + name); const memory = makeRuntime(dF); fs.mkdirSync(memory.storeDir, { recursive: true }); writeIdentity(dF, liveState)
    const rF = tryCall(() => memory.restoreBackup(wrapped(inc)))
    const fU = fs.readFileSync(identityPath(dF), 'utf8') === liveState; const fL = listLeftovers(dF)
    const ok = inspectO.threw && rO.threw && oU && oL.length === 0 && rC.threw && cU && rF.threw && fU && fL.length === 0
    detail[name] = { inspect: inspectO.threw, ordinary: { threw: rO.threw, unchanged: oU, leftovers: oL, error: rO.error }, cold: { threw: rC.threw, changed: !cU, error: rC.error }, facade: { threw: rF.threw, unchanged: fU, leftovers: fL, error: rF.error } }
    if (!ok) allOk = false
  }
  record('X-05 malformed/over-capacity incoming rejected before write across O/C/F', allOk, detail)
} catch (e) { record('X-05 malformed/over-capacity incoming matrix', false, { error: String(e?.stack || e) }) }

// X-06: same-text distinct-id kept + legal v2/id-less/no-tags compatibility across all three entries.
try {
  const sameText = 'R4V06R3 同文异 ID 记忆'
  const cur = identity([row('keep-6', 'R4V06R3 保留 6')], [tomb('del-6', sameText)])
  const inc = identity([row('del-6', sameText), row('other-6', sameText), row('keep-6', 'R4V06R3 保留 6')], [])
  const incText = JSON.stringify(inc, null, 2) + '\n'
  const bundle = rebuildMemoryBundle(templateBundle(), incText)
  const dO = seedDataDir('x06-o', cur); dataBackup.restoreLifeMemoryBackup(dO, bundle); const o = readIdentity(dO)
  const dC = seedDataDir('x06-c', cur); const c = JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, { ...bundle.files })['long-term-memory/dafeiyu.json'])
  const dF = mkdir('x06-f'); const memory = makeRuntime(dF); fs.mkdirSync(memory.storeDir, { recursive: true }); writeIdentity(dF, cur); const summary = memory.restoreBackup(wrapped(inc)); const f = readIdentity(dF)
  const modernOk = [o, c, f].every(x => !x.memories.some(m => m.id === 'del-6') && x.memories.some(m => m.id === 'other-6') && x.memories.some(m => m.id === 'keep-6') && x.deleted.some(m => m.id === 'del-6')) && summary.createdAt === '2026-12-30T00:00:00.000Z'

  const curLegacy = { version: 2, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: [{ text: '  R4V06R3 旧格式 已删除 ', deletedAt: '2026-12-29T00:00:00Z' }] }
  const incLegacy = { version: 2, scope: 'dafeiyu-identity', policy: {}, memories: [{ text: 'R4V06R3 旧格式 已删除', category: 'event' }, { id: 'legacy-same', text: 'R4V06R3 旧格式 已删除', category: 'event' }, { id: 'legacy-keep', text: 'R4V06R3 旧格式保留', category: 'event' }], traces: [], deleted: [] }
  const legacyText = JSON.stringify(incLegacy, null, 2) + '\n'
  const legacyBundle = rebuildMemoryBundle(templateBundle(), legacyText)
  const dO2 = seedDataDir('x06-o-legacy', curLegacy); dataBackup.restoreLifeMemoryBackup(dO2, legacyBundle); const o2 = readIdentity(dO2)
  const dC2 = seedDataDir('x06-c-legacy', curLegacy); const c2 = JSON.parse(dataBackup.protectMemoryRollbackFiles(dC2, { ...legacyBundle.files })['long-term-memory/dafeiyu.json'])
  const dF2 = mkdir('x06-f-legacy'); const memory2 = makeRuntime(dF2); fs.mkdirSync(memory2.storeDir, { recursive: true }); writeIdentity(dF2, curLegacy); memory2.restoreBackup(wrapped(incLegacy)); const f2 = readIdentity(dF2)
  const legacyOk = [o2, c2, f2].every(x => x.memories.length === 1 && x.memories[0].id === 'legacy-keep' && x.deleted.length === 1 && x.deleted[0].id === undefined) && o2.version === 2 && c2.version === 2
  record('X-06 same-text distinct-id kept and legal old format compatible across O/C/F', modernOk && legacyOk, {
    modern: { ok: modernOk, ordinary: o.memories.map(m => m.id), cold: c.memories.map(m => m.id), facade: f.memories.map(m => m.id), summary },
    legacy: { ok: legacyOk, ordinary: { memories: o2.memories.map(m => m.id), deleted: o2.deleted.length, version: o2.version }, cold: { memories: c2.memories.map(m => m.id), deleted: c2.deleted.length, version: c2.version }, facade: { memories: f2.memories.map(m => m.id), deleted: f2.deleted.length, version: f2.version } },
  })
} catch (e) { record('X-06 same-text distinct-id / legacy compatibility', false, { error: String(e?.stack || e) }) }

// X-07: ordinary multi-file restore failure after episodic staging: no partial writes / tmp leftovers.
try {
  const d = seedDataDir('x07-atomic', identity([row('keep-7', 'R4V06R3 原子保留', { tags: ['r4v06r3'] })]))
  const src = seedDataDir('x07-src', identity([row('incoming-7', 'R4V06R3 原子新记录')]))
  fs.writeFileSync(path.join(src, 'life-memory', 'episodic.json'), JSON.stringify({ version: 1, episodes: [{ id: 'e-1', kind: 'watch', stage: 'clear', text: 'x', at: 1, accountTag: 'a'.repeat(16), visibility: 'public-event' }], archiveKeys: [], updatedAt: 2 }) + '\n')
  const bundle = dataBackup.createLifeMemoryBackup(src)
  const tampered = rebuildMemoryBundle(bundle, JSON.stringify(identity([{ id: 'bad-7', text: '  ' }, row('incoming-7', 'R4V06R3 原子新记录')]), null, 2) + '\n')
  const before = snapDir(d)
  const r = tryCall(() => dataBackup.restoreLifeMemoryBackup(d, tampered))
  const after = snapDir(d)
  const leftovers = listLeftovers(d)
  record('X-07 failed ordinary restore after staging earlier files is fully atomic', r.threw && same(before, after) && leftovers.length === 0, { threw: r.threw, error: r.error, unchanged: same(before, after), leftovers, before: Object.keys(before), after: Object.keys(after) })
} catch (e) { record('X-07 failed ordinary restore atomicity', false, { error: String(e?.stack || e) }) }

// X-07b: failed ordinary restore when long-term-memory dir was absent (does it leave empty dir residue?)
try {
  const d = mkdir('x07b-atomic-emptyroot')
  const tampered = rebuildMemoryBundle(templateBundle(), JSON.stringify(identity([{ id: 'bad-7b', text: '  ' }]), null, 2) + '\n')
  const before = snapDir(d)
  const r = tryCall(() => dataBackup.restoreLifeMemoryBackup(d, tampered))
  const after = snapDir(d)
  record('X-07b failed ordinary restore on fresh root leaves no new filesystem entries', r.threw && same(before, after), { threw: r.threw, error: r.error, unchanged: same(before, after), before: Object.keys(before), after: Object.keys(after) })
} catch (e) { record('X-07b failed ordinary restore fresh root residue', false, { error: String(e?.stack || e) }) }

// X-08: deletion-ledger union over capacity (1500 + 1500 disjoint): all three reject without writing.
try {
  const cur = identity([], Array.from({ length: 1500 }, (_, i) => tomb('cu' + i, 'R4V06R3 当前账本 ' + i)))
  const inc = identity([row('keep-8', 'R4V06R3 并集保留')], Array.from({ length: 1500 }, (_, i) => tomb('in' + i, 'R4V06R3 备份账本 ' + i)))
  const incText = JSON.stringify(inc, null, 2) + '\n'
  const bundle = rebuildMemoryBundle(templateBundle(), incText)
  const curText = JSON.stringify(cur, null, 2) + '\n'
  const dO = seedDataDir('x08-o', curText); const rO = tryCall(() => dataBackup.restoreLifeMemoryBackup(dO, bundle)); const oU = fs.readFileSync(identityPath(dO), 'utf8') === curText
  const dC = seedDataDir('x08-c', curText); const rC = tryCall(() => dataBackup.protectMemoryRollbackFiles(dC, { ...bundle.files })); const cU = fs.readFileSync(identityPath(dC), 'utf8') === curText
  const dF = mkdir('x08-f'); const memory = makeRuntime(dF); fs.mkdirSync(memory.storeDir, { recursive: true }); writeIdentity(dF, curText); const rF = tryCall(() => memory.restoreBackup(wrapped(inc))); const fU = fs.readFileSync(identityPath(dF), 'utf8') === curText
  record('X-08 deletion-ledger union over capacity rejects uniformly without writes', rO.threw && oU && rC.threw && cU && rF.threw && fU, {
    ordinary: { threw: rO.threw, unchanged: oU, leftovers: listLeftovers(dO), error: rO.error },
    cold: { threw: rC.threw, unchanged: cU, error: rC.error },
    facade: { threw: rF.threw, unchanged: fU, leftovers: listLeftovers(dF), error: rF.error },
  })
} catch (e) { record('X-08 deletion ledger union overflow', false, { error: String(e?.stack || e) }) }

// X-09: missing current identity / missing long-term-memory dir + backup's own deletion ledger across O/C/F.
try {
  const text = 'R4V06R3 缺当前自有账本删除'
  const inc = identity([row('own-del-9', text), row('own-other-9', text), row('own-keep-9', 'R4V06R3 自有账本保留')], [tomb('own-del-9', text)])
  const bundle = rebuildMemoryBundle(templateBundle(), JSON.stringify(inc, null, 2) + '\n')
  const dO = seedDataDir('x09-o', identity([])); fs.rmSync(identityPath(dO)); fs.rmSync(path.join(dO, 'long-term-memory'), { recursive: true, force: true })
  dataBackup.restoreLifeMemoryBackup(dO, bundle); const o = readIdentity(dO)
  const dC = seedDataDir('x09-c', identity([])); fs.rmSync(identityPath(dC)); fs.rmSync(path.join(dC, 'long-term-memory'), { recursive: true, force: true })
  const c = JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, { ...bundle.files })['long-term-memory/dafeiyu.json'])
  const dF = mkdir('x09-f'); const memory = makeRuntime(dF); memory.restoreBackup(wrapped(inc)); const f = readIdentity(dF)
  const ok = [o, c, f].every(x => x.memories.some(m => m.id === 'own-other-9') && x.memories.some(m => m.id === 'own-keep-9') && !x.memories.some(m => m.id === 'own-del-9') && x.deleted.some(m => m.id === 'own-del-9'))
  record('X-09 missing live identity and missing live dir still replay backup own tombstone in O/C/F', ok, { ordinary: o.memories.map(m => m.id), cold: c.memories.map(m => m.id), facade: f.memories.map(m => m.id) })
} catch (e) { record('X-09 missing live identity/dir replay', false, { error: String(e?.stack || e) }) }

// X-10: boundary-legal row limits accepted uniformly (text=3000, 20 tags of <=100 chars).
try {
  const bigText = '限'.repeat(3000)
  const bigTags = Array.from({ length: 20 }, (_, i) => ('标' + i).padEnd(100, '签'))
  const inc = identity([row('limit-10', bigText, { tags: bigTags }), row('keep-10', 'R4V06R3 边界保留')])
  const bundle = rebuildMemoryBundle(templateBundle(), JSON.stringify(inc, null, 2) + '\n')
  const dO = seedDataDir('x10-o', identity([row('old-10', 'R4V06R3 旧')])); dataBackup.restoreLifeMemoryBackup(dO, bundle); const o = readIdentity(dO)
  const dC = seedDataDir('x10-c', identity([row('old-10', 'R4V06R3 旧')])); const c = JSON.parse(dataBackup.protectMemoryRollbackFiles(dC, { ...bundle.files })['long-term-memory/dafeiyu.json'])
  const dF = mkdir('x10-f'); const memory = makeRuntime(dF); fs.mkdirSync(memory.storeDir, { recursive: true }); writeIdentity(dF, identity([row('old-10', 'R4V06R3 旧')])); memory.restoreBackup(wrapped(inc)); const f = readIdentity(dF)
  const ok = [o, c, f].every(x => x.memories.some(m => m.id === 'limit-10' && m.text.length === 3000 && m.tags.length === 20) && x.memories.some(m => m.id === 'keep-10'))
  record('X-10 boundary-legal row limits accepted by all three entries', ok, { ordinary: o.memories.map(m => m.id), cold: c.memories.map(m => m.id), facade: f.memories.map(m => m.id) })
} catch (e) { record('X-10 boundary-legal limits', false, { error: String(e?.stack || e) }) }

// X-11: facade accepts a raw (unwrapped) memory object and reports summary counts faithfully.
try {
  const d = mkdir('x11-facade-raw'); const memory = makeRuntime(d); fs.mkdirSync(memory.storeDir, { recursive: true })
  writeIdentity(d, identity([row('old-11', 'R4V06R3 旧记录 11')], [tomb('del-11', 'R4V06R3 删除 11')]))
  const raw = identity([row('del-11', 'R4V06R3 删除 11'), row('keep-11', 'R4V06R3 保留 11')], [])
  const s = memory.restoreBackup(raw)
  const after = readIdentity(d)
  const ok = !after.memories.some(m => m.id === 'del-11') && after.memories.some(m => m.id === 'keep-11') && after.deleted.some(m => m.id === 'del-11') && s.createdAt === '' && s.total === 1 && s.deleted === 1
  record('X-11 facade raw input + summary counts consistent', ok, { summary: s, memories: after.memories.map(m => m.id), deleted: after.deleted.map(m => m.id) })
} catch (e) { record('X-11 facade raw input', false, { error: String(e?.stack || e) }) }

// ---- R4-D06-R4 additions: one live layout through all three real entries ----

// Seed a data dir whose long-term-memory/ directory is fully controlled by
// `seedLive(storeDir)`; it returns the text of every legacy file it wrote.
const seedLiveStore = (tag, seedLive) => {
  const d = seedDataDir(tag, identity([]))
  fs.rmSync(path.join(d, 'long-term-memory'), { recursive: true, force: true })
  fs.mkdirSync(path.join(d, 'long-term-memory'))
  const legacy = seedLive(path.join(d, 'long-term-memory'))
  return { d, legacy }
}
const idsOf = (text, field) => JSON.parse(text)[field].map(m => m.id ?? m.text).sort()
// Run ordinary restore (O), cold rollback (C) and the facade (F) over the same
// live layout and incoming snapshot. Returns what each entry did to `memories`
// and `deleted`, whether the live store changed on failure, and whether the
// legacy source files were rewritten.
const runThreeEntries = (tag, seedLive, incoming) => {
  const bundle = rebuildMemoryBundle(templateBundle(), JSON.stringify(incoming, null, 2) + '\n')
  const legacyUntouched = (dir, legacy) => Object.entries(legacy).every(([name, text]) => fs.readFileSync(path.join(dir, 'long-term-memory', name), 'utf8') === text)
  const o = seedLiveStore(tag + '-o', seedLive), beforeO = snapDir(o.d), rO = tryCall(() => dataBackup.restoreLifeMemoryBackup(o.d, bundle))
  const c = seedLiveStore(tag + '-c', seedLive), beforeC = snapDir(c.d), rC = tryCall(() => dataBackup.protectMemoryRollbackFiles(c.d, { ...bundle.files }))
  const f = seedLiveStore(tag + '-f', seedLive), memory = makeRuntime(f.d), beforeF = snapDir(f.d), rF = tryCall(() => memory.restoreBackup(wrapped(incoming)))
  const oText = rO.threw ? null : fs.readFileSync(identityPath(o.d), 'utf8'), cText = rC.threw ? null : rC.value['long-term-memory/dafeiyu.json'], fText = rF.threw ? null : fs.readFileSync(identityPath(f.d), 'utf8')
  const view = (r, text, dir, before, seeded) => ({ threw: r.threw, error: r.error, memories: text ? idsOf(text, 'memories') : null, deleted: text ? idsOf(text, 'deleted') : null, liveUnchangedOnFailure: r.threw ? same(before, snapDir(dir)) : null, legacyUntouched: legacyUntouched(dir, seeded.legacy), leftovers: listLeftovers(dir) })
  return { ordinary: view(rO, oText, o.d, beforeO, o), cold: view(rC, cText, c.d, beforeC, c), facade: view(rF, fText, f.d, beforeF, f) }
}
const agree = (entries, pick) => {
  const values = Object.values(entries).map(pick)
  return values.every(v => same(v, values[0]))
}
const writeCanonical = state => storeDir => { writeIdentity(path.dirname(storeDir), state); return {} }
const writeLegacy = (name, state) => storeDir => {
  const text = JSON.stringify(state, null, 2) + '\n'
  fs.writeFileSync(path.join(storeDir, name), text)
  return { [name]: text }
}

// X-12: migration order. A canonical store present beside legacy session files
// means the legacy stores were already migrated: all three entries must treat
// the canonical ledger as the only current source and ignore the stale file.
// A restore over legacy-only tombstones must leave the legacy evidence intact.
try {
  const stale = 'R4V06R4 已迁移后的旧会话墓碑'
  const canonical = identity([row('c-keep', '当前保留')], [tomb('c-del', '当前删除')])
  const withStale = storeDir => ({ ...writeCanonical(canonical)(storeDir), ...writeLegacy('session-stale.json', { memories: [], deleted: [tomb('stale-del', stale)] })(storeDir) })
  const first = runThreeEntries('x12-canonical', withStale, identity([row('c-del', '当前删除'), row('stale-del', stale), row('c-keep', '当前保留'), row('new-12', '新记录')]))
  const canonicalWins = Object.values(first).every(x => !x.threw && same(x.memories, ['c-keep', 'new-12', 'stale-del']) && same(x.deleted, ['c-del']) && x.legacyUntouched)
  const legacyOnly = writeLegacy('session-legacy.json', { memories: [row('legacy-keep', '旧会话保留')], deleted: [tomb('legacy-del', '旧会话已删除')] })
  const second = runThreeEntries('x12-legacy', legacyOnly, identity([row('legacy-del', '旧会话已删除'), row('legacy-keep', '旧会话保留'), row('new-12b', '新记录')]))
  const replayed = Object.values(second).every(x => !x.threw && same(x.memories, ['legacy-keep', 'new-12b']) && same(x.deleted, ['legacy-del']) && x.legacyUntouched)
  record('X-12 migration order: canonical store wins over stale legacy files; legacy tombstones are consumed without rewriting their source', canonicalWins && replayed, { canonicalPresent: first, legacyOnly: second })
} catch (e) { record('X-12 migration order', false, { error: String(e?.stack || e) }) }

// X-13: an id-bearing legacy tombstone only removes its own id; a same-text
// memory with another id survives in all three entries.
try {
  const text = 'R4V06R4 旧会话同文异 ID'
  const entries = runThreeEntries('x13', writeLegacy('session-legacy.json', { memories: [], deleted: [tomb('legacy-del', text)] }), identity([row('legacy-del', text), row('legacy-other', text), row('keep-13', '保留')]))
  const ok = Object.values(entries).every(x => !x.threw && same(x.memories, ['keep-13', 'legacy-other']) && same(x.deleted, ['legacy-del']))
  record('X-13 legacy id-bearing tombstone keeps same-text distinct-id memory in O/C/F', ok, entries)
} catch (e) { record('X-13 legacy same-text distinct id', false, { error: String(e?.stack || e) }) }

// X-14: exact capacity is legal. A current ledger of exactly 1500 tombstones
// is accepted by all three entries and kept whole.
try {
  const ledger = Array.from({ length: 1500 }, (_, i) => tomb('cap' + i, 'R4V06R4 容量边界 ' + i))
  const entries = runThreeEntries('x14', writeCanonical(identity([row('cur-14', '当前保留')], ledger)), identity([row('keep-14', '保留')]))
  const ok = Object.values(entries).every(x => !x.threw && x.deleted?.length === 1500 && same(x.memories, ['keep-14']))
  record('X-14 exact-capacity current ledger (1500) accepted whole by O/C/F', ok, Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, { threw: v.threw, error: v.error, memories: v.memories, deletedCount: v.deleted?.length ?? null }])))
} catch (e) { record('X-14 exact capacity', false, { error: String(e?.stack || e) }) }

// X-15: recover after failure. A rejected restore leaves the live store
// untouched in all three entries, and the next valid restore produces the
// expected state from that unchanged live store.
try {
  const current = identity([row('keep-15', '保留')], [tomb('del-15', '已删除 15')])
  const failed = runThreeEntries('x15-fail', writeCanonical(current), identity([{ id: 'bad-15', text: '  ' }]))
  const okFail = Object.values(failed).every(x => x.threw && x.liveUnchangedOnFailure && x.leftovers.length === 0)
  const recovered = runThreeEntries('x15-recover', writeCanonical(current), identity([row('del-15', '已删除 15'), row('new-15', '新记录')]))
  const okRecover = Object.values(recovered).every(x => !x.threw && same(x.memories, ['new-15']) && same(x.deleted, ['del-15']))
  record('X-15 rejected restore leaves live store intact; the next valid restore succeeds identically in O/C/F', okFail && okRecover, { rejected: failed, recovered })
} catch (e) { record('X-15 recover after failure', false, { error: String(e?.stack || e) }) }

// X-16: every entry reports the same failure for the same damaged live store,
// and none of them leaves a temporary file behind.
try {
  const over = prefix => Array.from({ length: 1501 }, (_, i) => tomb(prefix + i, '超限 16 ' + i))
  const variants = {
    'canonical-blank-row': writeCanonical(identity([row('keep-16', '保留'), { id: 'bad-16', text: '  ' }])),
    'canonical-over-capacity': writeCanonical(identity([], over('t16-'))),
    'legacy-over-capacity': writeLegacy('session-over.json', { memories: [], deleted: over('l16-') }),
  }
  const detail = {}
  let allOk = true
  for (const [name, seed] of Object.entries(variants)) {
    const entries = runThreeEntries('x16-' + name, seed, identity([row('keep-16', '保留')]))
    detail[name] = entries
    if (!Object.values(entries).every(x => x.threw && x.liveUnchangedOnFailure && x.legacyUntouched && x.leftovers.length === 0) || !agree(entries, x => x.error)) allOk = false
  }
  record('X-16 damaged live store (canonical or legacy) rejects with the same error and no leftovers in O/C/F', allOk, detail)
} catch (e) { record('X-16 damaged live store uniform rejection', false, { error: String(e?.stack || e) }) }

fs.rmSync(root, { recursive: true, force: true })
const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ label, summary: { total: results.length, passed: results.length - failed.length, failed: failed.length, failedIds: failed.map(f => f.id) } }))
process.exitCode = failed.length ? 1 : 0
