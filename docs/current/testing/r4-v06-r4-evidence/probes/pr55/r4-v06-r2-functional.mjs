// R4-V06-R2 independent functional probes (verification of PR #42 at fixed SHA).
// Runs against a verified staged release tree built from pinned upstream archives.
// All state is isolated under a temporary directory; no production data is touched.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r4-v06-r2-functional.mjs <stage-root> [label]')
const label = process.argv[3] || path.basename(stage)
const pkg = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life')
const lib = path.join(pkg, 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const { createLongTermMemory } = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06r2-functional-'))
let seq = 0
const mkdir = name => { const d = path.join(root, `${++seq}-${name}`); fs.mkdirSync(d, { recursive: true }); return d }
const row = (id, text) => ({
  id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z',
  category: 'event', importance: 0.5, tags: ['r4v06r2'], source: 'owner', sourceKey: '', evidenceKeys: [],
})
const tomb = (id, text) => ({ ...row(id, text), deletedAt: '2026-12-29T00:00:00.000Z' })
const identity = (memories, deleted = []) => ({
  version: 3, scope: 'dafeiyu-identity', policy: {}, memories, traces: [], deleted,
  migration: { legacySessionFiles: [] },
})
const identityPath = dataDir => path.join(dataDir, 'long-term-memory', 'dafeiyu.json')
const writeIdentity = (dataDir, state) => {
  fs.mkdirSync(path.dirname(identityPath(dataDir)), { recursive: true })
  fs.writeFileSync(identityPath(dataDir), JSON.stringify(state, null, 2) + '\n')
}
const readIdentity = dataDir => JSON.parse(fs.readFileSync(identityPath(dataDir), 'utf8'))
const digest = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex')
const wrap = files => ({
  format: dataBackup.FORMAT, schema: dataBackup.SCHEMA, files, config: {}, sqlite: {},
  manifest: {
    algorithm: 'sha256',
    files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, digest(v)])),
    config: digest({}), sqlite: digest({}),
  },
})
const rebuildMemoryBundle = (bundle, identityText) => {
  const files = { ...bundle.files, 'long-term-memory/dafeiyu.json': identityText }
  const hashes = Object.fromEntries(Object.keys(files).map(k => [k, digest(files[k])]))
  return { ...bundle, files, hashes }
}
const seedDataDir = (name, state) => {
  const d = mkdir(name)
  fs.mkdirSync(path.join(d, 'life-memory'), { recursive: true })
  fs.writeFileSync(path.join(d, 'life-memory', 'episodic.json'), JSON.stringify({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }) + '\n')
  writeIdentity(d, state)
  return d
}
const makeRuntime = dataDir => createLongTermMemory({
  dataDir,
  agents: new Map(),
  getConfig: () => ({ mainSessionId: 'session-r4v06r2', dmOwnerUid: '123456' }),
  getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }),
  getSessionCapabilities: () => ({ persona: true, automaticMemory: true }),
  defineTool: s => s,
  logger: { warn() {}, info() {} },
})

const results = []
const record = (id, ok, detail) => {
  results.push({ id, ok: Boolean(ok), detail })
  console.log(JSON.stringify({ label, id, ok: Boolean(ok), detail }))
}

// F-R2-01 ordinary restore: id primary key, same ID different text removed, same text different ID kept.
try {
  const d = seedDataDir('ordinary-id-primary', identity([
    row('del-a', 'R4V06R2 同文删除 A'), row('other-a', 'R4V06R2 同文删除 A'),
    row('del-edit', 'R4V06R2 编辑后的文本'), row('keep-1', 'R4V06R2 保留 1'),
  ]))
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  writeIdentity(d, identity([row('keep-1', 'R4V06R2 保留 1')], [
    tomb('del-a', 'R4V06R2 同文删除 A'), tomb('del-edit', 'R4V06R2 删除时文本'),
  ]))
  dataBackup.restoreLifeMemoryBackup(d, oldBundle)
  const after = readIdentity(d)
  const ids = after.memories.map(m => m.id).sort()
  const ok = JSON.stringify(ids) === JSON.stringify(['keep-1', 'other-a']) &&
    after.deleted.some(m => m.id === 'del-a') && after.deleted.some(m => m.id === 'del-edit') &&
    after.deleted.length === 2
  record('F-R2-01 ordinary id primary: same-id removed, same-text distinct-id kept', ok, { memories: ids, deleted: after.deleted.map(m => m.id) })
} catch (e) { record('F-R2-01 ordinary id primary: same-id removed, same-text distinct-id kept', false, { error: String(e?.stack || e) }) }

// F-R2-02 ordinary restore: backup-side deletion ledger must only remove matching id, keep same-text other id.
try {
  const sameText = 'R4V06R2 备份账本同文 B'
  const d = seedDataDir('ordinary-backup-ledger', identity([row('del-b', sameText), row('other-b', sameText), row('keep-b', 'R4V06R2 保留 B')]))
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  writeIdentity(d, identity([row('keep-b', 'R4V06R2 保留 B')], []))
  // backup itself declares del-b deleted; ordinary restore must apply it and not over-delete other-b.
  const oldState = identity([row('del-b', sameText), row('other-b', sameText), row('keep-b', 'R4V06R2 保留 B')], [tomb('del-b', sameText)])
  const d2 = seedDataDir('ordinary-backup-ledger-src', oldState)
  const bundle = dataBackup.createLifeMemoryBackup(d2)
  writeIdentity(d, identity([row('keep-b', 'R4V06R2 保留 B')], []))
  dataBackup.restoreLifeMemoryBackup(d, bundle)
  const after = readIdentity(d)
  const ok = after.memories.some(m => m.id === 'other-b') && after.memories.some(m => m.id === 'keep-b') &&
    !after.memories.some(m => m.id === 'del-b') && after.deleted.some(m => m.id === 'del-b')
  record('F-R2-02 ordinary backup-side ledger keeps same-text distinct-id memory', ok, { memories: after.memories.map(m => m.id), deleted: after.deleted.map(m => m.id) })
} catch (e) { record('F-R2-02 ordinary backup-side ledger keeps same-text distinct-id memory', false, { error: String(e?.stack || e) }) }

// F-R2-03 legacy id-less tombstone compatibility (keeps legacy safety, removes same-text legacy/id-bearing records).
try {
  const d = seedDataDir('ordinary-legacy', identity([
    { text: 'R4V06R2 旧格式  已删除', category: 'event' },
    row('legacy-id-match', 'r4v06r2 旧格式 已删除'),
    row('keep-legacy', 'R4V06R2 旧格式保留'),
  ]))
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  writeIdentity(d, identity([row('keep-legacy', 'R4V06R2 旧格式保留')], [{ text: '  R4V06R2 旧格式 已删除 ', deletedAt: '2026-12-29T00:00:00Z' }]))
  dataBackup.restoreLifeMemoryBackup(d, oldBundle)
  const after = readIdentity(d)
  const ok = after.memories.length === 1 && after.memories[0].id === 'keep-legacy' && after.deleted.length === 1 && !after.deleted[0].id
  record('F-R2-03 legacy id-less tombstone normalized-text match preserved', ok, { memories: after.memories.map(m => m.id || m.text), deleted: after.deleted })
} catch (e) { record('F-R2-03 legacy id-less tombstone normalized-text match preserved', false, { error: String(e?.stack || e) }) }

// F-R2-04 deleted ledger dedupes same id across current+incoming, current row kept, no truncation.
try {
  const d = seedDataDir('ordinary-dedupe', identity([row('keep-d', 'R4V06R2 保留 D')]))
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  // custom backup with same tombstone id different text
  const backupContent = JSON.stringify(identity([row('keep-d', 'R4V06R2 保留 D')], [tomb('dup-id', 'R4V06R2 备份侧旧文本')]), null, 2) + '\n'
  const bundle = rebuildMemoryBundle(oldBundle, backupContent)
  writeIdentity(d, identity([row('keep-d', 'R4V06R2 保留 D')], [tomb('dup-id', 'R4V06R2 当前侧新文本')]))
  dataBackup.restoreLifeMemoryBackup(d, bundle)
  const after = readIdentity(d)
  const ok = after.deleted.length === 1 && after.deleted[0].id === 'dup-id' && after.deleted[0].text === 'R4V06R2 当前侧新文本'
  record('F-R2-04 deleted ledger dedupes same id and keeps current tombstone', ok, { deleted: after.deleted.map(m => ({ id: m.id, text: m.text })) })
} catch (e) { record('F-R2-04 deleted ledger dedupes same id and keeps current tombstone', false, { error: String(e?.stack || e) }) }

// F-R2-05 cold rollback same-text distinct-id current tombstone (PR#40 F6 regression check).
try {
  const sameText = 'R4V06R2 冷回退同文 C'
  const d = seedDataDir('cold-same-text', identity([row('del-c', sameText), row('other-c', sameText), row('keep-c', 'R4V06R2 冷回退保留 C')]))
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  writeIdentity(d, identity([row('other-c', sameText), row('keep-c', 'R4V06R2 冷回退保留 C')], [tomb('del-c', sameText)]))
  const files = dataBackup.protectMemoryRollbackFiles(d, { ...oldBundle.files })
  const out = JSON.parse(files['long-term-memory/dafeiyu.json'])
  const ok = out.memories.some(m => m.id === 'other-c') && out.memories.some(m => m.id === 'keep-c') &&
    !out.memories.some(m => m.id === 'del-c') && out.deleted.some(m => m.id === 'del-c')
  record('F-R2-05 cold rollback keeps same-text distinct-id memory', ok, { memories: out.memories.map(m => m.id), deleted: out.deleted.map(m => m.id) })
} catch (e) { record('F-R2-05 cold rollback keeps same-text distinct-id memory', false, { error: String(e?.stack || e) }) }

// F-R2-06 NEW COUNTEREXAMPLE N1: cold rollback live deleted ledger empty, backup has its own deletion tombstone.
try {
  const sameText = 'R4V06R2 冷回退自有账本已删除 D'
  const oldState = identity([row('mem-x', sameText), row('keep-x', 'R4V06R2 冷回退自有账本保留')], [tomb('mem-x', sameText)])
  const src = seedDataDir('cold-own-ledger-src', oldState)
  const bundle = dataBackup.createLifeMemoryBackup(src)
  const live = seedDataDir('cold-own-ledger-live', identity([row('keep-x', 'R4V06R2 冷回退自有账本保留')], []))
  const files = dataBackup.protectMemoryRollbackFiles(live, { ...bundle.files })
  const out = JSON.parse(files['long-term-memory/dafeiyu.json'])
  const resurrected = out.memories.some(m => m.id === 'mem-x')
  const ok = !resurrected && out.memories.some(m => m.id === 'keep-x') && out.deleted.some(m => m.id === 'mem-x')
  record('F-R2-06 cold rollback replays backup own deletion when live deleted ledger empty', ok, {
    resurrected, memories: out.memories.map(m => m.id), deleted: out.deleted.map(m => m.id),
  })
} catch (e) { record('F-R2-06 cold rollback replays backup own deletion when live deleted ledger empty', false, { error: String(e?.stack || e) }) }

// F-R2-07 NEW COUNTEREXAMPLE N1b: ordinary restore when current identity file is missing.
try {
  const sameText = 'R4V06R2 普通恢复缺当前文件 E'
  const oldState = identity([row('mem-y', sameText), row('keep-y', 'R4V06R2 普通恢复缺当前保留')], [tomb('mem-y', sameText)])
  const src = seedDataDir('ordinary-missing-current-src', oldState)
  const bundle = dataBackup.createLifeMemoryBackup(src)
  const fresh = seedDataDir('ordinary-missing-current-live', identity([]))
  fs.rmSync(identityPath(fresh)) // current identity file absent (fresh profile)
  dataBackup.restoreLifeMemoryBackup(fresh, bundle)
  const after = readIdentity(fresh)
  const resurrected = after.memories.some(m => m.id === 'mem-y')
  const ok = !resurrected && after.memories.some(m => m.id === 'keep-y') && after.deleted.some(m => m.id === 'mem-y')
  record('F-R2-07 ordinary restore replays backup own deletion when current file missing', ok, {
    resurrected, memories: after.memories.map(m => m.id), deleted: after.deleted.map(m => m.id),
  })
} catch (e) { record('F-R2-07 ordinary restore replays backup own deletion when current file missing', false, { error: String(e?.stack || e) }) }

// F-R2-08 cold rollback fails closed on damaged live identity JSON.
try {
  const d = seedDataDir('cold-damaged-current', identity([row('keep-8', 'R4V06R2 冷回退损坏当前保留')]))
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  fs.writeFileSync(identityPath(d), '{not-json', 'utf8')
  let threw = false
  try { dataBackup.protectMemoryRollbackFiles(d, { ...oldBundle.files }) } catch { threw = true }
  const unchanged = fs.readFileSync(identityPath(d), 'utf8') === '{not-json'
  record('F-R2-08 cold rollback fails closed on damaged live identity', threw && unchanged, { threw, unchanged })
} catch (e) { record('F-R2-08 cold rollback fails closed on damaged live identity', false, { error: String(e?.stack || e) }) }

// F-R2-09 facade restoreBackup: deletion union + same-text distinct-id + legacy tombstone + summary createdAt.
try {
  const sameText = 'R4V06R2 facade 同文 F'
  const d = mkdir('facade-combined')
  const memory = makeRuntime(d)
  fs.mkdirSync(memory.storeDir, { recursive: true })
  writeIdentity(d, identity([
    row('del-f', sameText), row('other-f', sameText), row('sameid-f', 'R4V06R2 facade 旧文本'),
    { text: 'R4V06R2 facade 旧格式删除' }, row('keep-f', 'R4V06R2 facade 保留'),
  ]))
  const oldBackup = memory.exportBackup()
  writeIdentity(d, identity([row('keep-f', 'R4V06R2 facade 保留')], [
    tomb('del-f', sameText), tomb('sameid-f', 'R4V06R2 facade 删除时文本'),
    { text: 'R4V06R2 facade 旧格式删除', deletedAt: '2026-12-29T00:00:00Z' },
  ]))
  const summary = memory.restoreBackup(oldBackup)
  const after = readIdentity(d)
  const ids = after.memories.map(m => m.id).sort()
  const ok = JSON.stringify(ids) === JSON.stringify(['keep-f', 'other-f']) &&
    after.deleted.some(m => m.id === 'del-f') && after.deleted.some(m => m.id === 'sameid-f') &&
    after.deleted.some(m => !m.id && m.text === 'R4V06R2 facade 旧格式删除') &&
    summary.createdAt === oldBackup.createdAt && summary.total === 2 && summary.deleted === 3
  record('F-R2-09 facade restoreBackup union/ID/legacy/summary createdAt', ok, {
    memories: ids, deleted: after.deleted.map(m => m.id || m.text), summary, backupCreatedAt: oldBackup.createdAt,
  })
} catch (e) { record('F-R2-09 facade restoreBackup union/ID/legacy/summary createdAt', false, { error: String(e?.stack || e) }) }

// F-R2-10 facade restoreBackup fails closed on damaged current JSON; old candidate overwrote it.
try {
  const d = mkdir('facade-damaged-current')
  const memory = makeRuntime(d)
  fs.mkdirSync(memory.storeDir, { recursive: true })
  writeIdentity(d, identity([row('keep-10', 'R4V06R2 facade 保留 10')]))
  const oldBackup = memory.exportBackup()
  fs.writeFileSync(identityPath(d), '{not-json', 'utf8')
  let threw = false
  try { memory.restoreBackup(oldBackup) } catch { threw = true }
  const unchanged = fs.readFileSync(identityPath(d), 'utf8') === '{not-json'
  const leftovers = fs.readdirSync(path.dirname(identityPath(d))).filter(n => n.includes('.tmp'))
  record('F-R2-10 facade restoreBackup fails closed on damaged current', threw && unchanged && leftovers.length === 0, { threw, unchanged, leftovers })
} catch (e) { record('F-R2-10 facade restoreBackup fails closed on damaged current', false, { error: String(e?.stack || e) }) }

// F-R2-11 facade restoreBackup accepts wrapped backup only when structurally valid and rejects malformed row.
try {
  const d = mkdir('facade-malformed-input')
  const memory = makeRuntime(d)
  fs.mkdirSync(memory.storeDir, { recursive: true })
  writeIdentity(d, identity([row('keep-11', 'R4V06R2 facade 保留 11')]))
  const before = fs.readFileSync(identityPath(d), 'utf8')
  let threw = false
  try {
    memory.restoreBackup({
      format: 'dsh-dafeiyu-identity-memory-backup', schema: 1, createdAt: '2026-12-28T00:00:00.000Z',
      memory: identity([{ id: 'bad-empty', text: '  ' }, row('keep-11', 'R4V06R2 facade 保留 11')]),
    })
  } catch { threw = true }
  const unchanged = fs.readFileSync(identityPath(d), 'utf8') === before
  record('F-R2-11 facade rejects malformed identity backup row', threw && unchanged, { threw, unchanged })
} catch (e) { record('F-R2-11 facade rejects malformed identity backup row', false, { error: String(e?.stack || e) }) }

// F-R2-12 ordinary restore: damaged current variants fail closed with no tmp leftovers.
try {
  const variants = [
    ['truncated', '{"version":3,"memories":['],
    ['wrong-version', JSON.stringify({ version: 1, memories: [], traces: [], deleted: [] })],
    ['deleted-not-array', JSON.stringify({ version: 3, memories: [], traces: [], deleted: {} })],
  ]
  let allOk = true, detail = {}
  for (const [name, text] of variants) {
    const d = seedDataDir('ordinary-damaged-' + name, identity([row('keep-12', 'R4V06R2 保留 12')]))
    const oldBundle = dataBackup.createLifeMemoryBackup(d)
    fs.writeFileSync(identityPath(d), text, 'utf8')
    let threw = false
    try { dataBackup.restoreLifeMemoryBackup(d, oldBundle) } catch { threw = true }
    const unchanged = fs.readFileSync(identityPath(d), 'utf8') === text
    const leftovers = fs.readdirSync(path.dirname(identityPath(d))).filter(n => n.includes('.restore-') || n.includes('.tmp'))
    const ok = threw && unchanged && leftovers.length === 0
    detail[name] = { threw, unchanged, leftovers }
    if (!ok) allOk = false
  }
  record('F-R2-12 ordinary restore fails closed on damaged current variants', allOk, detail)
} catch (e) { record('F-R2-12 ordinary restore fails closed on damaged current variants', false, { error: String(e?.stack || e) }) }

// F-R2-13 ordinary restore: corrupted backup JSON fails closed with current unchanged and no tmp leftovers.
try {
  const d = seedDataDir('ordinary-damaged-backup', identity([row('keep-13', 'R4V06R2 保留 13')]))
  const bundle = dataBackup.createLifeMemoryBackup(d)
  const tampered = rebuildMemoryBundle(bundle, '{not-json')
  const before = fs.readFileSync(identityPath(d), 'utf8')
  let threw = false
  try { dataBackup.restoreLifeMemoryBackup(d, tampered) } catch { threw = true }
  const unchanged = fs.readFileSync(identityPath(d), 'utf8') === before
  const leftovers = fs.readdirSync(path.dirname(identityPath(d))).filter(n => n.includes('.restore-') || n.includes('.tmp'))
  record('F-R2-13 ordinary restore rejects corrupted backup identity JSON', threw && unchanged && leftovers.length === 0, { threw, unchanged, leftovers })
} catch (e) { record('F-R2-13 ordinary restore rejects corrupted backup identity JSON', false, { error: String(e?.stack || e) }) }

// F-R2-14 NEW COUNTEREXAMPLE N2: malformed identity rows in backup accepted by ordinary restore.
try {
  const d = seedDataDir('ordinary-malformed-row', identity([row('keep-14', 'R4V06R2 保留 14')]))
  const bundle = dataBackup.createLifeMemoryBackup(d)
  const badIdentity = JSON.stringify(identity([
    { id: 'bad-empty', text: '  ' }, { id: 'bad-missing' }, row('keep-14', 'R4V06R2 保留 14'),
  ]), null, 2) + '\n'
  const malformed = rebuildMemoryBundle(bundle, badIdentity)
  let inspectRejected = false
  try { dataBackup.inspectLifeMemoryBackup(malformed) } catch { inspectRejected = true }
  let restoreRejected = false
  try { dataBackup.restoreLifeMemoryBackup(d, malformed) } catch { restoreRejected = true }
  const after = restoreRejected ? null : readIdentity(d)
  const badSurvived = Boolean(after?.memories?.some(m => m && (m.id === 'bad-empty' || m.id === 'bad-missing' || !String(m.text || '').trim())))
  const ok = inspectRejected || restoreRejected || !badSurvived
  record('F-R2-14 ordinary restore rejects malformed identity backup rows', ok, {
    inspectRejected, restoreRejected, badSurvived, memories: after?.memories?.map(m => ({ id: m?.id, text: m?.text })),
  })
} catch (e) { record('F-R2-14 ordinary restore rejects malformed identity backup rows', false, { error: String(e?.stack || e) }) }

// F-R2-15 NEW COUNTEREXAMPLE N2b: cold rollback accepts malformed identity backup rows (incl. null when live deleted empty).
try {
  const badIdentity = JSON.stringify(identity([
    { id: 'bad-empty', text: '  ' }, { id: 'bad-missing' }, null, row('keep-15', 'R4V06R2 保留 15'),
  ]), null, 2) + '\n'
  let badAccepted = false, detail = {}
  for (const liveDeleted of [[tomb('other', 'R4V06R2 其他')], []]) {
    const d = seedDataDir('cold-malformed-' + liveDeleted.length, identity([row('keep-15', 'R4V06R2 保留 15')]))
    const bundle = dataBackup.createLifeMemoryBackup(d)
    const malformed = rebuildMemoryBundle(bundle, badIdentity)
    writeIdentity(d, identity([row('keep-15', 'R4V06R2 保留 15')], liveDeleted))
    let rejected = false, out = null
    try {
      const files = dataBackup.protectMemoryRollbackFiles(d, { ...malformed.files })
      out = JSON.parse(files['long-term-memory/dafeiyu.json'])
    } catch { rejected = true }
    const bad = Boolean(out?.memories?.some(m => !m || (m.id === 'bad-empty' || m.id === 'bad-missing' || !String(m.text || '').trim())))
    detail['liveDeleted=' + liveDeleted.length] = { rejected, bad, memories: out?.memories?.map(m => m === null ? null : ({ id: m.id, text: m.text })) }
    if (!rejected && bad) badAccepted = true
  }
  const ok = !badAccepted
  record('F-R2-15 cold rollback rejects malformed identity backup rows', ok, detail)
} catch (e) { record('F-R2-15 cold rollback rejects malformed identity backup rows', false, { error: String(e?.stack || e) }) }

fs.rmSync(root, { recursive: true, force: true })
const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ label, summary: { total: results.length, passed: results.length - failed.length, failed: failed.length, failedIds: failed.map(f => f.id) } }))
process.exitCode = failed.length ? 1 : 0
