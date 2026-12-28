// Runtime characterization of the identity-memory domain kernel.
// The overlay intentionally omits untouched upstream modules, so evaluate the exact
// production source with inert adapters for unrelated imports instead of importing
// the whole plugin graph. The functions under test are the real source definitions.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { pathToFileURL, fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const sourcePath = path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs')
const source = fs.readFileSync(sourcePath, 'utf8')
const executable = source
  .split(/\r?\n/)
  .filter(line => !line.trimStart().startsWith('import '))
  .join('\n')
  .replace(/^export\s+/gm, '')
  + '\n;globalThis.__kernelTest = __test;'
  + '\n;globalThis.validateIdentityMemoryBackup = validateIdentityMemoryBackup;'
  + '\n;globalThis.MEMORY_BACKUP_FORMAT = MEMORY_BACKUP_FORMAT;'
  + '\n;globalThis.MEMORY_BACKUP_SCHEMA = MEMORY_BACKUP_SCHEMA;'
  + '\n;globalThis.DEFAULT_MEMORY_POLICY = DEFAULT_MEMORY_POLICY;'

const inert = () => undefined
const context = vm.createContext({
  console,
  Buffer,
  process,
  setInterval,
  clearInterval,
  setTimeout,
  clearTimeout,
  URL,
  Date,
  Math,
  JSON,
  Object,
  Array,
  Map,
  Set,
  String,
  Number,
  Boolean,
  RegExp,
  Error,
  TypeError,
  Promise,
  Symbol,
  Uint8Array,
  join: path.join,
  existsSync: () => false,
  lstatSync: inert,
  mkdirSync: inert,
  readFileSync: inert,
  readdirSync: () => [],
  renameSync: inert,
  writeFileSync: inert,
  randomBytes: () => Buffer.alloc(16),
  createHash: () => ({ update: () => ({ digest: () => '0'.repeat(64) }) }),
  storageDataPath: (base, name) => path.join(base, name),
  sensitiveSelfText: () => false,
  GENERAL_EXPERIENCE_KINDS: {},
  validExperienceTags: () => true,
  validEmotionImprint: value => value === undefined || value === null || typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1,
  mainSessionExperienceEventId: inert,
  prepareLifeObservationAttachment: inert,
  lifeObservationShareSelection: inert,
  listChosenOwnerTodos: () => [],
  updateChosenOwnerTodo: inert,
  executeChosenLifeRead: inert,
  registeredLifeRead: inert,
  executeRegisteredLifeRead: inert,
  trustedMainSessionWorkCommandId: inert,
  registerMainSessionWorkCommand: inert,
  revokeMainSessionWorkMessage: inert,
  isPrivateSessionRead: () => false,
  autonomousLifeSessionIntegration: () => ({ mode: 'unavailable', revision: 0 }),
  readSessionIntegration: () => ({ mode: 'unavailable', revision: 0 }),
  boundedJson: value => JSON.stringify(value),
  preserveSearchGoal: inert,
  createSessionMessageBurstController: () => ({}),
  messageBurstInstruction: () => '',
})
vm.runInContext(executable, context, { filename: sourcePath })
const { __kernelTest: __test, validateIdentityMemoryBackup, MEMORY_BACKUP_FORMAT, MEMORY_BACKUP_SCHEMA, DEFAULT_MEMORY_POLICY } = context
const blank = (policy = {}) => ({
  version: 3,
  scope: 'dafeiyu-identity',
  policy: { ...DEFAULT_MEMORY_POLICY, ...policy },
  memories: [],
  traces: [],
  deleted: [],
  migration: { legacySessionFiles: [] },
  pendingCandidates: [],
})

test('semantic memory writes deduplicate exact proposals and preserve explicit source-key idempotency', () => {
  const data = blank()
  const input = { text: 'My favorite coffee is espresso', category: 'event', importance: 0.7, tags: ['coffee'], source: 'owner-manual', sourceKey: 'owner-note:coffee' }
  const first = __test.addSemanticMemoryToStore(data, input)
  assert.equal(first.ok, true)
  assert.equal(first.duplicate, undefined)
  assert.equal(data.memories.length, 1)

  const sameSource = __test.addSemanticMemoryToStore(data, { ...input, text: 'A different summary for the same source' })
  assert.equal(sameSource.ok, true)
  assert.equal(sameSource.duplicate, true)
  assert.equal(sameSource.id, first.id)
  assert.equal(data.memories.length, 1)

  const sameMeaning = __test.addSemanticMemoryToStore(data, { ...input, sourceKey: '', text: input.text })
  assert.equal(sameMeaning.ok, true)
  assert.equal(sameMeaning.duplicate, true)
  assert.equal(sameMeaning.id, first.id)
  assert.equal(data.memories.length, 1)
  assert.equal(data.memories[0].reinforceCount, 1)
})

test('stable fact-key correction replaces only the matching active fact and records provenance', () => {
  const data = blank()
  const first = __test.addSemanticMemoryToStore(data, {
    text: '主人最喜欢的饮料是乌龙茶',
    category: 'stable_profile',
    fact_key: '主人.偏好.饮料',
    importance: 0.8,
    source: 'owner-manual',
  })
  assert.equal(first.ok, true)

  const second = __test.addSemanticMemoryToStore(data, {
    text: '主人最喜欢的饮料是美式咖啡',
    category: 'stable_profile',
    fact_key: '主人.偏好.饮料',
    importance: 0.9,
    source: 'owner-manual',
  })
  assert.equal(second.ok, true)
  assert.notEqual(second.id, first.id)
  const old = data.memories.find(row => row.id === first.id)
  const current = data.memories.find(row => row.id === second.id)
  assert.equal(old.已被取代.by, second.id)
  assert.equal(current.已被取代, undefined)
  assert.equal(current.事实键, '主人.偏好.饮料')

  const invalidCorrection = __test.addSemanticMemoryToStore(data, {
    text: '主人最近在喝柠檬水',
    category: 'event',
    fact_key: '主人.偏好.饮料',
  })
  assert.equal(invalidCorrection.ok, false)
  assert.equal(data.memories.filter(row => !row.已被取代).length, 1)
})

test('semantic recall respects query gate, superseded rows, category limits and output budgets', () => {
  const data = blank({ threshold: 0.01, queryGate: 0.8, maxItems: 2, maxChars: 90, factsMax: 1 })
  data.memories = [
    { id: 'old', text: 'favorite coffee is old roast', category: 'stable_profile', importance: 1, 事实键: 'coffee', 已被取代: { by: 'new' } },
    { id: 'new', text: 'favorite coffee is espresso', category: 'stable_profile', importance: 1, 事实键: 'coffee' },
    { id: 'event', text: 'coffee tasting with friends yesterday', category: 'event', importance: 0.9 },
    { id: 'unrelated', text: 'mountain hiking in winter', category: 'event', importance: 1 },
  ]
  const gated = __test.recall(data, 'a')
  assert.equal(gated.gate, 'query')
  assert.equal(gated.selected.length, 0)

  const result = __test.recall(data, 'favorite coffee', Date.parse('2026-12-28T00:00:00.000Z'))
  assert.equal(result.gate, null)
  assert.equal(result.selected.some(row => row.m.id === 'old'), false)
  assert.equal(result.selected.some(row => row.m.id === 'new'), true)
  assert.equal(result.selected.filter(row => row.m.category === 'stable_profile').length, 1)
  assert.ok(result.selected.length <= 2)
  assert.ok(result.selected.reduce((sum, row) => sum + row.m.text.length, 0) <= 90)
})

test('proposal validation rejects memory queries, speculative facts and invalid fact-key/category combinations', () => {
  assert.equal(__test.validateSemanticMemoryProposal({ text: '主人喜欢「什么」', memory_category: 'stable_profile' }, '').ok, false)
  assert.equal(__test.validateSemanticMemoryProposal({ text: '主人可能喜欢咖啡', memory_category: 'stable_profile' }, '').ok, false)
  assert.equal(__test.validateSemanticMemoryProposal({ text: '主人叫什么？', memory_category: 'event' }, '主人叫什么？').ok, false)
  assert.equal(__test.validateSemanticMemoryProposal({ text: '主人喜欢咖啡', memory_category: 'event', fact_key: '主人.偏好.饮料' }, '').ok, false)

  const valid = __test.validateSemanticMemoryProposal({
    text: '主人明确说最喜欢的饮料是乌龙茶',
    memory_category: 'stable_profile',
    fact_key: '主人.偏好.饮料',
    importance: 0.8,
    tags: ['饮料'],
  }, '我最喜欢的饮料是乌龙茶。')
  assert.equal(valid.ok, true)
  assert.equal(valid.value.category, 'stable_profile')
  assert.equal(valid.value.fact_key, '主人.偏好.饮料')
})

test('backup validation accepts legacy and wrapped identity stores but rejects malformed or oversized structures', () => {
  const raw = blank()
  raw.memories.push({ id: 'm1', text: '主人喜欢乌龙茶', category: 'stable_profile', importance: 0.8, tags: ['饮料'] })
  const legacy = validateIdentityMemoryBackup(raw)
  assert.equal(legacy.summary.total, 1)
  assert.equal(legacy.data.memories[0].text, '主人喜欢乌龙茶')

  const wrapped = validateIdentityMemoryBackup({
    format: MEMORY_BACKUP_FORMAT,
    schema: MEMORY_BACKUP_SCHEMA,
    createdAt: '2026-12-28T00:00:00.000Z',
    memory: raw,
  })
  assert.equal(wrapped.summary.count, 1)
  assert.equal(wrapped.summary.createdAt, '2026-12-28T00:00:00.000Z')

  assert.throws(() => validateIdentityMemoryBackup({ ...raw, version: 99 }), /结构不兼容/)
  assert.throws(() => validateIdentityMemoryBackup({ ...raw, memories: [{ id: 'bad', text: '   ' }] }), /条目内容不合法/)
  assert.throws(() => validateIdentityMemoryBackup({
    format: MEMORY_BACKUP_FORMAT,
    schema: MEMORY_BACKUP_SCHEMA + 1,
    memory: raw,
  }), /格式版本版本不支持|格式版本不支持/)
})

test('deterministic fact repair removes question placeholders without dropping valid facts', () => {
  const data = blank()
  data.memories = [
    { id: 'bad', text: '主人喜欢「什么」', source: 'owner-deterministic', 事实键: '主人.偏好.饮料', createdAt: '2026-12-01T00:00:00.000Z' },
    { id: 'good', text: '主人喜欢乌龙茶', source: 'owner-deterministic', 事实键: '主人.偏好.饮料', createdAt: '2026-12-02T00:00:00.000Z' },
  ]
  const repaired = __test.repairInvalidDeterministicFacts(data)
  assert.equal(repaired.changed, true)\n  assert.equal(repaired.removed, 1)
  assert.equal(data.memories.some(row => row.id === 'bad'), false)
  assert.equal(data.memories.find(row => row.id === 'good').已被取代, undefined)
  assert.equal(data.deleted.length, 1)
  assert.equal(data.deleted[0].id, 'bad')
  assert.match(data.deleted[0].deleteReason, /疑问占位词/)
})

test('identity backup metadata and storage policy constants remain stable', () => {
  assert.equal(MEMORY_BACKUP_FORMAT, 'dsh-dafeiyu-identity-memory-backup')
  assert.equal(MEMORY_BACKUP_SCHEMA, 1)
  assert.equal(__test.storePath('D:/state/long-term-memory'), path.join('D:/state/long-term-memory', 'dafeiyu.json'))
  assert.equal(__test.IDENTITY_FILE, 'dafeiyu.json')
  assert.equal(__test.policyOf({ mainSessionMemoryMaxItems: 99 }).maxItems, 12)
  assert.equal(__test.policyOf({ mainSessionMemoryFactsMax: -1 }).factsMax, 0)
})
