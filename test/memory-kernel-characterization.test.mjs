// Runtime characterization for the extracted identity-memory store kernel.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { createMainSessionMemoryToolAdapter, normalizeLifeRecallArgs } from '../overlay/dsh-dafeiyu-life/lib/main-session-memory-tools.mjs'
import {
  createIdentityMemoryStoreKernel,
  DEFAULT_MEMORY_POLICY,
  isAuthoritativeEmptyIdentityLedger,
  IDENTITY_FILE,
  MAX_FILE,
  MAX_MEMORIES,
  IDENTITY_MEMORY_MAX_FILE_BYTES,
  MEMORY_BACKUP_FORMAT,
  MEMORY_BACKUP_SCHEMA,
} from '../overlay/dsh-dafeiyu-life/lib/identity-memory-store.mjs'
import { mergeIdentityMemoryDeletionTombstones, restoreIdentityMemorySnapshot, isIdentityMemoryExportPlaceholder } from '../overlay/dsh-dafeiyu-life/lib/identity-memory-restore.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const __test = createIdentityMemoryStoreKernel({
  hasSelfMarker: () => false,
  isSelfRecord: () => false,
  validateSelfRecordRows: () => {},
  validEmotionImprint: value => value === undefined || value === null ||
    typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1,
})
const validateIdentityMemoryBackup = __test.validateIdentityMemoryBackup
const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-identity-memory-'))
const cleanup = dir => { try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }) } catch { /* best effort */ } }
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
  assert.equal(repaired.changed, true)
  assert.equal(repaired.removed, 1)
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
  assert.equal(IDENTITY_FILE, 'dafeiyu.json')
  assert.equal(__test.policyOf({ mainSessionMemoryMaxItems: 99 }).maxItems, 12)
  assert.equal(__test.policyOf({ mainSessionMemoryFactsMax: -1 }).factsMax, 0)
})

test('identity JSON store round-trips without changing the persisted schema or trailing-newline convention', () => {
  const dir = tempDir()
  try {
    const data = __test.blank()
    data.memories.push({ id: 'm-roundtrip', text: '主人喜欢乌龙茶', category: 'stable_profile', importance: 0.8, tags: ['饮料'] })
    data.traces.push({ id: 'trace-1', at: '2026-12-28T00:00:00.000Z' })
    data.pendingCandidates.push({ id: 'pending-1', source: 'life-reflection' })
    const written = __test.writeStore(dir, data)
    const file = __test.storePath(dir)
    const text = fs.readFileSync(file, 'utf8')
    assert.equal(text.endsWith('\n'), true)
    assert.equal(text, JSON.stringify(written, null, 2) + '\n')
    const loaded = __test.readStore(dir, DEFAULT_MEMORY_POLICY)
    assert.equal(loaded.version, 3)
    assert.equal(loaded.scope, 'dafeiyu-identity')
    assert.equal(loaded.memories[0].text, '主人喜欢乌龙茶')
    assert.equal(loaded.traces[0].id, 'trace-1')
    assert.equal(loaded.pendingCandidates[0].id, 'pending-1')
  } finally {
    cleanup(dir)
  }
})

test('legacy per-session JSON stores migrate once, deduplicate equivalent memories and preserve the source files', () => {
  const dir = tempDir()
  try {
    const legacy = {
      version: 2,
      memories: [{ id: 'legacy-1', text: '主人喜欢乌龙茶', category: 'stable_profile', importance: 0.8, 事实键: '主人.偏好.饮料' }],
      traces: [],
      deleted: [],
    }
    fs.writeFileSync(path.join(dir, 'session-a.json'), JSON.stringify(legacy), 'utf8')
    fs.writeFileSync(path.join(dir, 'session-b.json'), JSON.stringify({ ...legacy, memories: [{ ...legacy.memories[0], id: 'legacy-2' }] }), 'utf8')

    const migrated = __test.readStore(dir, DEFAULT_MEMORY_POLICY)
    assert.equal(migrated.memories.length, 1)
    assert.deepEqual(migrated.migration.legacySessionFiles.sort(), ['session-a.json', 'session-b.json'])
    assert.equal(migrated.memories[0].source, 'v2478-session-memory-migration')
    assert.equal(fs.existsSync(path.join(dir, 'session-a.json')), true)
    assert.equal(fs.existsSync(path.join(dir, 'session-b.json')), true)
    assert.equal(fs.existsSync(__test.storePath(dir)), true)

    const reopened = __test.readStore(dir, DEFAULT_MEMORY_POLICY)
    assert.equal(reopened.memories.length, 1)
    assert.equal(reopened.migration.legacySessionFiles.length, 2)
  } finally {
    cleanup(dir)
  }
})

test('a malformed existing identity store fails closed and is never replaced by an empty store', () => {
  const dir = tempDir()
  try {
    const file = __test.storePath(dir)
    fs.writeFileSync(file, 'not-json', 'utf8')
    assert.throws(() => __test.readStore(dir, DEFAULT_MEMORY_POLICY))
    assert.equal(fs.readFileSync(file, 'utf8'), 'not-json')
  } finally {
    cleanup(dir)
  }
})

test('identity kernel refuses to start without explicit policy and self-record dependencies', () => {
  assert.throws(() => createIdentityMemoryStoreKernel(), /requires dependency: hasSelfMarker/)
})


async function loadFacadeFactory(overrides = {}) {
  const source = fs.readFileSync(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs'), 'utf8')
  const code = source.split(/\r?\n/).filter(line => !line.trimStart().startsWith('import ') && !line.trimStart().startsWith('export {')).join('\n')
    .replace(/^export\s+/gm, '') + '\nglobalThis.createLongTermMemory = createLongTermMemory;'
  const crypto = await import('node:crypto')
  const context = vm.createContext({
    Buffer, Date, Math, Number, String, Array, Object, Set, Map, WeakSet, Promise, RegExp, Error, TypeError,
    setInterval, clearInterval, fs, path, existsSync: fs.existsSync, lstatSync: fs.lstatSync, mkdirSync: fs.mkdirSync,
    readFileSync: fs.readFileSync, readdirSync: fs.readdirSync, renameSync: fs.renameSync,
    writeFileSync: fs.writeFileSync, join: path.join,
    randomBytes: crypto.randomBytes, createHash: crypto.createHash,
    sensitiveSelfText: () => false,
    GENERAL_EXPERIENCE_KINDS: { experience: '经历' },
    validExperienceTags: () => true, validEmotionImprint: () => true,
    mainSessionExperienceEventId: () => '',
    prepareLifeObservationAttachment: () => null, lifeObservationShareSelection: () => null,
    listChosenOwnerTodos: () => [], updateChosenOwnerTodo: () => false,
    executeChosenLifeRead: async ({ read }) => ({ ok: true, value: await read() }),
    registeredLifeRead: () => false, executeRegisteredLifeRead: async ({ read }) => ({ ok: true, value: await read() }),
    trustedMainSessionWorkCommandId: () => '', registerMainSessionWorkCommand: () => () => {},
    revokeMainSessionWorkMessage: () => {}, isPrivateSessionRead: () => false,
    storageDataPath: (base, name) => path.join(base, name),
    autonomousLifeSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }),
    readSessionIntegration: get => get(),
    boundedJson: value => JSON.stringify(value),
    preserveSearchGoal: value => value,
    createIdentityMemoryStoreKernel, DEFAULT_MEMORY_POLICY, isAuthoritativeEmptyIdentityLedger, IDENTITY_FILE, MAX_FILE, MAX_MEMORIES,
    IDENTITY_MEMORY_MAX_FILE_BYTES, MEMORY_BACKUP_FORMAT, MEMORY_BACKUP_SCHEMA,
    mergeIdentityMemoryDeletionTombstones,
    restoreIdentityMemorySnapshot, isIdentityMemoryExportPlaceholder,
    createSessionMessageBurstController: () => ({ dispose() {}, start: () => ({ ok: false }) }),
    messageBurstInstruction: () => '',
    createMainSessionMemoryToolAdapter,
    ...overrides,
  })
  vm.runInContext(code, context)
  return context.createLongTermMemory
}

test('identity memory facade persists through the extracted kernel and reopens the same JSON store', async () => {
  const dir = tempDir()
  const createLongTermMemory = await loadFacadeFactory()
  const createFacade = () => createLongTermMemory({
    dataDir: dir,
    getConfig: () => ({}),
    defineTool: spec => spec,
    logger: { warn() {} },
  })
  const first = createFacade()
  try {
    const added = first.addManual('主人喜欢乌龙茶', 0.8, ['饮料'])
    assert.equal(added.ok, true)
    assert.equal(first.list().length, 1)
    assert.equal(first.list()[0].text, '主人喜欢乌龙茶')

    const persistedPath = path.join(first.storeDir, IDENTITY_FILE)
    const persisted = JSON.parse(fs.readFileSync(persistedPath, 'utf8'))
    assert.equal(persisted.scope, 'dafeiyu-identity')
    assert.equal(persisted.version, 3)
    assert.equal(persisted.memories[0].id, added.id)
  } finally {
    first.stop()
  }

  try {
    const reopened = createFacade()
    try {
      const rows = reopened.list()
      assert.equal(rows.length, 1)
      assert.equal(rows[0].id, first.list()[0].id)
      assert.equal(rows[0].text, '主人喜欢乌龙茶')
    } finally {
      reopened.stop()
    }
  } finally {
    cleanup(dir)
  }
})

test('identity memory facade restoreBackup replays current deletions without deleting same-text distinct-id rows', async () => {
  const dir = tempDir()
  const createLongTermMemory = await loadFacadeFactory()
  const memory = createLongTermMemory({
    dataDir: dir,
    getConfig: () => ({}),
    defineTool: spec => spec,
    logger: { warn() {} },
  })
  try {
    fs.mkdirSync(memory.storeDir, { recursive: true })
    const identityPath = path.join(memory.storeDir, IDENTITY_FILE)
    const row = (id, text) => ({
      id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z',
      category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [],
    })
    const state = (memories, deleted = []) => ({
      version: 3, scope: 'dafeiyu-identity', policy: {}, memories, traces: [], deleted,
      migration: { legacySessionFiles: [] },
    })
    const write = value => fs.writeFileSync(identityPath, JSON.stringify(value, null, 2) + '\n')
    const sameText = '同文但不同 ID 的合法记忆'
    write(state([row('mem-deleted', sameText), row('mem-other', sameText), row('mem-keep', '独立保留项')]))
    const backup = memory.exportBackup()
    write(state(
      [row('mem-other', sameText), row('mem-keep', '独立保留项')],
      [{ ...row('mem-deleted', sameText), deletedAt: '2026-12-29T00:00:00.000Z' }],
    ))
    const summary = memory.restoreBackup(backup)
    const after = JSON.parse(fs.readFileSync(identityPath, 'utf8'))
    assert.deepEqual(after.memories.map(m => m.id).sort(), ['mem-keep', 'mem-other'])
    assert.deepEqual(after.deleted.map(m => m.id), ['mem-deleted'])
    assert.equal(summary.total, 2)
    assert.equal(summary.deleted, 1)
  } finally {
    memory.stop()
    cleanup(dir)
  }
})


test('main-session memory tools are rebound on revision and session changes, then disposed on stop', async () => {
  const createLongTermMemory = await loadFacadeFactory()
  const dir = tempDir()
  const makeAgent = id => {
    const eventHandlers = new Map()
    const tools = new Map()
    const prompts = new Map()
    const ctx = {
      on(event, handler) {
        const rows = eventHandlers.get(event) || []
        rows.push(handler)
        eventHandlers.set(event, rows)
        return () => {
          const current = eventHandlers.get(event) || []
          const next = current.filter(item => item !== handler)
          if (next.length) eventHandlers.set(event, next)
          else eventHandlers.delete(event)
        }
      },
      tools: {
        register(spec) {
          tools.set(spec.name, spec)
          return () => tools.delete(spec.name)
        },
      },
      systemPrompt: {
        section(spec) {
          prompts.set(spec.name, spec)
          return () => prompts.delete(spec.name)
        },
      },
    }
    return { id, ctx, eventHandlers, tools, prompts, session: { messages: [] } }
  }
  const first = makeAgent('session-a')
  const second = makeAgent('session-b')
  const agents = new Map([['session-a', first], ['session-b', second]])
  let sessionId = 'session-a'
  let revision = 1
  const memory = createLongTermMemory({
    dataDir: dir,
    agents,
    getConfig: () => ({ mainSessionId: sessionId }),
    getSessionIntegration: () => ({ mode: 'autonomous-life', revision }),
    getSessionCapabilities: () => ({ persona: true, automaticMemory: true }),
    defineTool: spec => spec,
    logger: { warn() {} },
  })
  try {
    memory.start()
    for (const name of ['dafeiyu_remember', 'dafeiyu_memory_recall', 'dafeiyu_life_recall']) {
      assert.equal(first.tools.has(name), true, 'initial Session must mount ' + name)
    }
    assert.ok(first.eventHandlers.size > 0)
    assert.ok(first.prompts.size > 0)

    revision++
    memory.refreshSessionMount()
    assert.equal(first.tools.size > 0, true, 'revision change remounts tools on the same Agent')
    assert.equal(first.eventHandlers.size > 0, true, 'revision change restores event subscriptions')

    sessionId = 'session-b'
    memory.refreshSessionMount()
    assert.equal(first.tools.size, 0, 'old Session tools are disposed after rebinding')
    assert.equal(first.eventHandlers.size, 0, 'old Session event handlers are disposed after rebinding')
    assert.equal(first.prompts.size, 0, 'old Session prompts are disposed after rebinding')
    for (const name of ['dafeiyu_remember', 'dafeiyu_memory_recall', 'dafeiyu_life_recall']) {
      assert.equal(second.tools.has(name), true, 'new Session must mount ' + name)
    }
  } finally {
    memory.stop()
    cleanup(dir)
  }
  assert.equal(second.tools.size, 0, 'plugin stop disposes mounted tools')
  assert.equal(second.eventHandlers.size, 0, 'plugin stop disposes event subscriptions')
  assert.equal(second.prompts.size, 0, 'plugin stop disposes prompt sections')
})


test('private recall adapter requires a live owner-turn capability and suppresses an aborted authorization result', async () => {
  const createLongTermMemory = await loadFacadeFactory({
    registeredLifeRead: () => true,
    isPrivateSessionRead: () => true,
  })
  const dir = tempDir()
  const eventHandlers = new Map()
  const tools = new Map()
  const ctx = {
    on(event, handler) {
      const rows = eventHandlers.get(event) || []
      rows.push(handler)
      eventHandlers.set(event, rows)
      return () => eventHandlers.set(event, (eventHandlers.get(event) || []).filter(item => item !== handler))
    },
    tools: {
      register(spec) {
        tools.set(spec.name, spec)
        return () => tools.delete(spec.name)
      },
    },
    systemPrompt: { section: () => () => {} },
  }
  const agent = { id: 'session-private', ctx, session: { messages: [] } }
  const agents = new Map([['session-private', agent]])
  const scope = { accountTag: 'account-a', epoch: 7 }
  let authorizationCalls = 0
  let releaseAuthorization
  const memory = createLongTermMemory({
    dataDir: dir,
    agents,
    getConfig: () => ({ mainSessionId: 'session-private', dmOwnerUid: '123456' }),
    getSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }),
    getSessionCapabilities: () => ({ persona: true, automaticMemory: true }),
    captureRecallObservation: () => scope,
    authorizePrivateRead: ({ ownerTurn, isCurrent, read }) => {
      authorizationCalls++
      assert.ok(ownerTurn, 'private authorization must receive the claimed owner-turn capability')
      assert.equal(isCurrent(), true)
      assert.equal(typeof read, 'function', 'the adapter must pass the guarded read callback, not raw storage')
      if (authorizationCalls === 1) return Promise.resolve({ ok: false, reason: 'willingness-denied' })
      return new Promise(resolve => { releaseAuthorization = resolve })
    },
    defineTool: spec => spec,
    logger: { warn() {} },
  })
  const message = { id: 'owner-message-1', role: 'user', content: '你还记得我喜欢乌龙茶吗' }
  const dispatch = (event, payload) => {
    for (const handler of eventHandlers.get(event) || []) handler(payload)
  }
  try {
    memory.start()
    dispatch('agent/inbox/inserted', { message })
    dispatch('agent/inbox/claimed', { turn: 1, message })
    const recall = tools.get('dafeiyu_life_recall')
    assert.ok(recall, 'life recall tool must be mounted')
    const deniedByPolicy = await recall.execute({ query: '乌龙茶' }, { signal: new AbortController().signal })
    assert.deepEqual(deniedByPolicy, { ok: false, reason: 'willingness-denied' })

    const controller = new AbortController()
    const pending = recall.execute({ query: '乌龙茶' }, { signal: controller.signal })
    assert.equal(typeof releaseAuthorization, 'function')
    controller.abort()
    releaseAuthorization({ ok: true, privateText: 'must not be delivered' })
    const aborted = await pending
    assert.equal(aborted.ok, false)
    assert.equal(aborted.reason, 'session-not-current')
    assert.notEqual(aborted.privateText, 'must not be delivered')
    assert.equal(authorizationCalls, 2)
  } finally {
    memory.stop()
    cleanup(dir)
  }
})


test('life recall adapter removes only neutral host-materialized defaults', () => {
  const sparse = normalizeLifeRecallArgs({
    query: '乌龙茶',
    association_token: 'candidate-1',
    limit: 8,
    visual_query: '',
    recall_day: null,
    detail_start_ms: 0,
    detail_end_ms: 0,
    detail_budget_bytes: 4096,
    detail_first_observation: false,
  })
  assert.deepEqual(sparse, { query: '乌龙茶', association_token: 'candidate-1' })

  const targeted = normalizeLifeRecallArgs({
    query: '视频细节',
    detail_bvid: 'BV1xx411c7mD',
    detail_start_ms: 0,
    detail_end_ms: 0,
    detail_budget_bytes: 4096,
    detail_first_observation: true,
  })
  assert.equal(targeted.detail_start_ms, 0, 'zero is a real time anchor for a targeted detail read')
  assert.equal(targeted.detail_end_ms, 0)
  assert.equal(targeted.detail_budget_bytes, 4096)
  assert.equal(targeted.detail_first_observation, true)
  assert.equal(normalizeLifeRecallArgs(null), null)
})
