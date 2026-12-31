// R4-V06 independent functional acceptance probes.
// Runs against a verified staged release tree (pinned upstream + overlay + patches).
// It never touches production data. All state lives under a temp directory.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r4-v06-functional.mjs <stage-root> [label]')
const label = process.argv[3] || path.basename(stage)
const pkg = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life')
const lib = path.join(pkg, 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4v06-functional-'))
let seq = 0
const mkdir = name => { const d = path.join(root, `${++seq}-${name}`); fs.mkdirSync(d, { recursive: true }); return d }

const row = (id, text) => ({
  id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z',
  category: 'event', importance: 0.5, tags: ['r4v06'], source: 'owner', sourceKey: '', evidenceKeys: [],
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
const digest = s => crypto.createHash('sha256').update(JSON.stringify(s)).digest('hex')
const wrap = (files, hashes) => ({
  format: dataBackup.FORMAT, schema: dataBackup.SCHEMA, files, config: {}, sqlite: {},
  manifest: {
    algorithm: 'sha256', files: hashes || Object.fromEntries(Object.entries(files).map(([k, v]) => [k, digest(v)])),
    config: digest({}), sqlite: digest({}),
  },
})

const results = []
const record = (id, ok, detail) => {
  results.push({ id, ok: Boolean(ok), detail })
  console.log(JSON.stringify({ label, id, ok: Boolean(ok), detail }))
}

// Make the minimal valid data dir for createLifeMemoryBackup.
function seedDataDir(name, state) {
  const d = mkdir(name)
  fs.mkdirSync(path.join(d, 'life-memory'), { recursive: true })
  fs.writeFileSync(path.join(d, 'life-memory', 'episodic.json'), JSON.stringify({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }) + '\n')
  writeIdentity(d, state)
  return d
}

// ---------- F1: pre-deletion bundle vs a live deletion (the main reported defect) ----------
try {
  const oldState = identity([row('mem-deleted-1', 'R4V06 已删除的旧记忆 A'), row('mem-keep-1', 'R4V06 应保留的记忆 B')])
  const d = seedDataDir('ordinary-deleted', oldState)
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  // Current state: mem-deleted-1 was forgotten; ledger must now contain it.
  writeIdentity(d, identity([row('mem-keep-1', 'R4V06 应保留的记忆 B')], [tomb('mem-deleted-1', 'R4V06 已删除的旧记忆 A')]))
  dataBackup.restoreLifeMemoryBackup(d, oldBundle)
  const after = readIdentity(d)
  const ok = !after.memories.some(m => m.id === 'mem-deleted-1') &&
    after.deleted.some(m => m.id === 'mem-deleted-1') && after.memories.some(m => m.id === 'mem-keep-1')
  record('F1 ordinary-entry deleted-not-resurrected+ledger-kept+keep-kept', ok, {
    memories: after.memories.map(m => m.id), deleted: after.deleted.map(m => m.id),
  })
} catch (e) { record('F1 ordinary-entry deleted-not-resurrected+ledger-kept+keep-kept', false, { error: String(e?.stack || e) }) }

// ---------- F2: both-side deletion ledgers merged; backup's own old ledger survives ----------
try {
  const oldState = identity([row('mem-keep-2', 'R4V06 保留 C')], [tomb('mem-backup-deleted', 'R4V06 旧备份中已删除 D')])
  const d = seedDataDir('ledger-union', oldState)
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  writeIdentity(d, identity([row('mem-keep-2', 'R4V06 保留 C')], [tomb('mem-current-deleted', 'R4V06 当前删除 E')]))
  dataBackup.restoreLifeMemoryBackup(d, oldBundle)
  const after = readIdentity(d)
  const ids = new Set(after.deleted.map(m => m.id))
  const ok = ids.has('mem-backup-deleted') && ids.has('mem-current-deleted') && after.memories.some(m => m.id === 'mem-keep-2')
  record('F2 both deletion ledgers preserved', ok, { memories: after.memories.map(m => m.id), deleted: after.deleted.map(m => m.id) })
} catch (e) { record('F2 both deletion ledgers preserved', false, { error: String(e?.stack || e) }) }

// ---------- F3: legacy id-less tombstone removes same-normalized-text legacy memory ----------
try {
  const oldState = identity([{ text: 'R4V06   旧格式   已删除记忆 F', at: '2026-12-28T00:00:00Z', category: 'event', tags: [] }, row('mem-keep-3', 'R4V06 保留 G')])
  const d = seedDataDir('legacy-text', oldState)
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  writeIdentity(d, identity([row('mem-keep-3', 'R4V06 保留 G')], [{ text: 'R4V06 旧格式 已删除记忆 F', deletedAt: '2026-12-29T00:00:00Z' }]))
  dataBackup.restoreLifeMemoryBackup(d, oldBundle)
  const after = readIdentity(d)
  const legacyRemoved = !after.memories.some(m => !m.id && String(m.text).includes('旧格式'))
  const ok = legacyRemoved && after.deleted.length === 1 && after.memories.some(m => m.id === 'mem-keep-3')
  record('F3 legacy id-less text tombstone prevents revival', ok, { memories: after.memories.map(m => m.id || m.text), deleted: after.deleted.map(m => m.id || m.text) })
} catch (e) { record('F3 legacy id-less text tombstone prevents revival', false, { error: String(e?.stack || e) }) }

// ---------- F4: distinct undeleted memory with same text as a tombstone must NOT be removed ----------
// Design/own stated rule: id is the primary key; text is the key for legacy rows without id.
try {
  const sameText = 'R4V06 同文不同 ID 的合法记忆 H'
  const oldState = identity([row('mem-deleted-4', sameText), row('mem-other-4', sameText)])
  const d = seedDataDir('same-text-keep', oldState)
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  writeIdentity(d, identity([row('mem-other-4', sameText)], [tomb('mem-deleted-4', sameText)]))
  dataBackup.restoreLifeMemoryBackup(d, oldBundle)
  const after = readIdentity(d)
  const ok = after.memories.some(m => m.id === 'mem-other-4') && !after.memories.some(m => m.id === 'mem-deleted-4') && after.deleted.some(m => m.id === 'mem-deleted-4')
  record('F4 undeleted distinct-id same-text memory kept by ordinary restore', ok, {
    memories: after.memories.map(m => m.id), deleted: after.deleted.map(m => m.id),
  })
} catch (e) { record('F4 undeleted distinct-id same-text memory kept by ordinary restore', false, { error: String(e?.stack || e) }) }

// ---------- F5: cold rollback path must agree with ordinary restore on F1 and F4 ----------
try {
  const oldState = identity([row('mem-deleted-5', 'R4V06 冷回退已删除 I'), row('mem-keep-5', 'R4V06 冷回退保留 J')])
  const d = seedDataDir('cold-rollback', oldState)
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  writeIdentity(d, identity([row('mem-keep-5', 'R4V06 冷回退保留 J')], [tomb('mem-deleted-5', 'R4V06 冷回退已删除 I')]))
  const files = dataBackup.protectMemoryRollbackFiles(d, { ...oldBundle.files })
  const out = JSON.parse(files['long-term-memory/dafeiyu.json'])
  const ok = !out.memories.some(m => m.id === 'mem-deleted-5') && out.deleted.some(m => m.id === 'mem-deleted-5') && out.memories.some(m => m.id === 'mem-keep-5')
  record('F5 cold rollback deleted-not-resurrected+ledger-kept+keep-kept', ok, {
    memories: out.memories.map(m => m.id), deleted: out.deleted.map(m => m.id),
  })
} catch (e) { record('F5 cold rollback deleted-not-resurrected+ledger-kept+keep-kept', false, { error: String(e?.stack || e) }) }

try {
  const sameText = 'R4V06 冷回退同文不同 ID 的合法记忆 K'
  const oldState = identity([row('mem-deleted-6', sameText), row('mem-other-6', sameText)])
  const d = seedDataDir('cold-same-text', oldState)
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  writeIdentity(d, identity([row('mem-other-6', sameText)], [tomb('mem-deleted-6', sameText)]))
  const files = dataBackup.protectMemoryRollbackFiles(d, { ...oldBundle.files })
  const out = JSON.parse(files['long-term-memory/dafeiyu.json'])
  const ok = out.memories.some(m => m.id === 'mem-other-6') && !out.memories.some(m => m.id === 'mem-deleted-6')
  record('F6 cold rollback keeps undeleted distinct-id same-text memory', ok, {
    memories: out.memories.map(m => m.id), deleted: out.deleted.map(m => m.id),
  })
} catch (e) { record('F6 cold rollback keeps undeleted distinct-id same-text memory', false, { error: String(e?.stack || e) }) }

// ---------- F7: facade identity-memory backup/restore path (long-term-memory.restoreBackup) ----------
try {
  const { createLongTermMemory } = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)
  const d = mkdir('identity-facade-restore')
  const makeRuntime = dataDir => createLongTermMemory({
    dataDir,
    agents: new Map(),
    getConfig: () => ({ mainSessionId: 'session-r4v06', dmOwnerUid: '123456' }),
    getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }),
    getSessionCapabilities: () => ({ persona: true, automaticMemory: true }),
    defineTool: s => s,
    logger: { warn() {}, info() {} },
  })
  const memory = makeRuntime(d)
  fs.mkdirSync(memory.storeDir, { recursive: true })
  writeIdentity(d, identity([row('mem-deleted-7', 'R4V06 身份备份恢复已删除 L'), row('mem-keep-7', 'R4V06 身份备份恢复保留 M')]))
  const oldIdentityBackup = memory.exportBackup()
  writeIdentity(d, identity([row('mem-keep-7', 'R4V06 身份备份恢复保留 M')], [tomb('mem-deleted-7', 'R4V06 身份备份恢复已删除 L')]))
  memory.restoreBackup(oldIdentityBackup)
  const after = readIdentity(d)
  const ok = !after.memories.some(m => m.id === 'mem-deleted-7') && after.deleted.some(m => m.id === 'mem-deleted-7') && after.memories.some(m => m.id === 'mem-keep-7')
  record('F7 facade long-term-memory.restoreBackup replays current deletions', ok, {
    memories: after.memories.map(m => m.id), deleted: after.deleted.map(m => m.id),
  })
} catch (e) { record('F7 facade long-term-memory.restoreBackup replays current deletions', false, { error: String(e?.stack || e) }) }

// ---------- F8: ordinary restore is fail-closed on a damaged current identity; no partial overwrite ----------
try {
  const oldState = identity([row('mem-keep-8', 'R4V06 保留 N')])
  const d = seedDataDir('damaged-current', oldState)
  const oldBundle = dataBackup.createLifeMemoryBackup(d)
  fs.writeFileSync(identityPath(d), '{not-json', 'utf8')
  let threw = false
  try { dataBackup.restoreLifeMemoryBackup(d, oldBundle) } catch { threw = true }
  const unchanged = fs.readFileSync(identityPath(d), 'utf8') === '{not-json'
  record('F8 ordinary restore fails closed on damaged current identity', threw && unchanged, { threw, unchanged })
} catch (e) { record('F8 ordinary restore fails closed on damaged current identity', false, { error: String(e?.stack || e) }) }

fs.rmSync(root, { recursive: true, force: true })
const failed = results.filter(r => !r.ok)
console.log(JSON.stringify({ label, summary: { total: results.length, passed: results.length - failed.length, failed: failed.length, failedIds: failed.map(f => f.id) } }))
process.exitCode = failed.length ? 1 : 0
