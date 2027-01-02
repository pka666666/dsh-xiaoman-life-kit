// R4-D06-R6 evidence: H-05 facade argument boundary analysis.
// The original independent H-05 passes only the canonical placeholder object to
// createLongTermMemory().restoreBackup(), while legacy session sources exist only
// in the backup bundle handed to ordinary restore / cold rollback. This script
// records that input boundary and verifies the semantics of all three entries
// both as literally probed and with the same-kernel adapted snapshot.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

const stage = process.argv[2]
if (!stage) throw new Error('usage: node r6-h05-boundary.mjs <stage-root>')
const lib = path.join(stage, 'profiles', 'acceptance', 'node_modules', 'dsh-dafeiyu-life', 'lib')
const dataBackup = await import(pathToFileURL(path.join(lib, 'data-backup.mjs')).href)
const memory = await import(pathToFileURL(path.join(lib, 'long-term-memory.mjs')).href)
const store = await import(pathToFileURL(path.join(lib, 'identity-memory-store.mjs')).href)
const { createLongTermMemory, normalizeLegacyIdentityMemory, listLegacyIdentityMemoryFiles } = memory
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r4d06r6-h05-'))
let seq = 0
const mkdir = name => { const d = path.join(root, `${++seq}-${name}`); fs.mkdirSync(d, { recursive: true }); return d }
const row = (id, text, extra = {}) => ({ id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z', category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [], ...extra })
const tomb = (id, text) => ({ ...row(id, text), deletedAt: '2026-12-29T00:00:00.000Z' })
const identity = (memories, deleted = []) => ({ version: 3, scope: 'dafeiyu-identity', policy: {}, memories, traces: [], deleted, migration: { legacySessionFiles: [] }, pendingCandidates: [] })
const NAME = 'long-term-memory/dafeiyu.json'
const text = v => JSON.stringify(v, null, 2) + '\n'
const writeIdentity = (d, state) => { fs.mkdirSync(path.join(d, 'long-term-memory'), { recursive: true }); fs.writeFileSync(path.join(d, NAME), text(state)) }
const readIdentity = d => JSON.parse(fs.readFileSync(path.join(d, NAME), 'utf8'))
const digest = v => crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex')
const snap = d => fs.readdirSync(path.join(d, 'long-term-memory')).sort().map(f => f + ':' + crypto.createHash('sha256').update(fs.readFileSync(path.join(d, 'long-term-memory', f))).digest('hex'))
const tryCall = fn => { try { return { threw: false, value: fn() } } catch (e) { return { threw: true, error: String(e?.message || e) } } }
const runtime = d => createLongTermMemory({ dataDir: d, agents: new Map(), getConfig: () => ({ mainSessionId: 'session-r4d06r6', dmOwnerUid: 'synthetic-owner' }), getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }), getSessionCapabilities: () => ({ persona: true, automaticMemory: true }), defineTool: s => s, logger: { warn() {}, info() {} } })
const seed = mkdir('seed'); writeIdentity(seed, { ...identity([]), policy: { ...store.DEFAULT_MEMORY_POLICY } }); fs.mkdirSync(path.join(seed, 'life-memory'))
fs.writeFileSync(path.join(seed, 'life-memory', 'episodic.json'), text({ version: 1, episodes: [], archiveKeys: [], updatedAt: 1 }))
const TEMPLATE = dataBackup.createLifeMemoryBackup(seed)
const bundleWith = files => { const f = { ...TEMPLATE.files, ...files }; return { ...TEMPLATE, files: f, hashes: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, digest(v)])) } }
const legacyFiles = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => ['long-term-memory/' + k, text(v)]))
const LEGIT = row('legit-cat', '我养了一只叫团子的猫，它怕打雷')
const LEGIT2 = row('legit-trip', '去年秋天去过一次青岛看海')
const PLACEHOLDER_RAW = dataBackup.emptyIdentityMemorySnapshot()
const bundle = bundleWith({ [NAME]: PLACEHOLDER_RAW, ...legacyFiles({ 'session-old.json': { memories: [LEGIT, LEGIT2], deleted: [] } }) })
const facadeInput = JSON.parse(bundle.files[NAME])
const setup = d => writeIdentity(d, identity([], [tomb(LEGIT.id, LEGIT.text)]))

const out = {}
{
  const d = mkdir('ordinary'); setup(d)
  const r = tryCall(() => { dataBackup.restoreLifeMemoryBackup(d, bundle); return readIdentity(d) })
  out.ordinary = { threw: r.threw, error: r.error, texts: r.threw ? null : r.value.memories.map(x => x.text).sort() }
}
{
  const d = mkdir('cold'); setup(d)
  const r = tryCall(() => JSON.parse(dataBackup.protectMemoryRollbackFiles(d, bundle.files)[NAME]))
  out.cold = { threw: r.threw, error: r.error, texts: r.threw ? null : r.value.memories.map(x => x.text).sort() }
}
{
  const d = mkdir('facade-raw'); setup(d); const before = snap(d)
  const r = tryCall(() => { runtime(d).restoreBackup(facadeInput); return readIdentity(d) })
  out.facadeRawPlaceholder = { threw: r.threw, error: r.error, unchanged: JSON.stringify(before) === JSON.stringify(snap(d)) }
}
{
  const d = mkdir('facade-adapted'); setup(d)
  const names = listLegacyIdentityMemoryFiles(['session-old.json'])
  const adapted = normalizeLegacyIdentityMemory(names.map(name => [name, { memories: [LEGIT, LEGIT2], traces: [], deleted: [] }]))
  const r = tryCall(() => { runtime(d).restoreBackup(adapted); return readIdentity(d) })
  out.facadeAdaptedSnapshot = { threw: r.threw, error: r.error, texts: r.threw ? null : r.value.memories.map(x => x.text).sort(), deleted: r.threw ? null : r.value.deleted.map(x => x.text) }
}

const boundary = {
  label: 'r6-h05-boundary',
  facadeInputKeys: Object.keys(facadeInput).sort(),
  facadeInputContainsMemories: facadeInput.memories.length > 0,
  facadeInputContainsLegacySessions: false,
  facadeApiReceivesRawLegacySources: false,
  facadeLiveDirFiles: ['long-term-memory/dafeiyu.json'],
  literalH05FacadeArmSatisfiable: false,
  reason: 'H-05 的 facade 分支只传入 JSON.parse(bundle.files[canonical]) 得到的空占位对象（memories/deleted 全空、migration.legacySessionFiles 为空），活体目录也没有旧 session 文件；旧 session 正文只存在于普通恢复/冷回退拿到的 bundle.files 中。facade 无原始旧源，不可能恢复 LEGIT2；不抛错则要么保留空活体（recoversOther=false）要么静默清空活体（H-06 类数据丢失）。因此正确行为是 fail-closed 拒绝并提示使用备份恢复入口。',
  expected: {
    ordinaryRecoversLegit2AndKeepsTombstone: out.ordinary.texts?.includes(LEGIT2.text) && !out.ordinary.texts?.includes(LEGIT.text),
    coldRecoversLegit2AndKeepsTombstone: out.cold.texts?.includes(LEGIT2.text) && !out.cold.texts?.includes(LEGIT.text),
    facadeRejectsRawPlaceholderWithoutDataLoss: out.facadeRawPlaceholder.threw && out.facadeRawPlaceholder.unchanged,
    facadeWithKernelAdaptedSnapshotRecoversLegit2AndKeepsTombstone: out.facadeAdaptedSnapshot.texts?.includes(LEGIT2.text) && !out.facadeAdaptedSnapshot.texts?.includes(LEGIT.text) && out.facadeAdaptedSnapshot.deleted?.includes(LEGIT.text),
  },
  ...out,
}
console.log(JSON.stringify(boundary, null, 2))
fs.rmSync(root, { recursive: true, force: true })
const ok = Object.values(boundary.expected).every(Boolean)
process.exitCode = ok ? 0 : 1
