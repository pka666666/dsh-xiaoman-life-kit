// R20-D02: regression tests for the DSH rc.5 native metering shadow fixes.
// Covers B1 Symbol.dispose lease release, B2 unified seq admission for
// compaction/auxiliary events, B3 default-off isolated assembly wiring,
// B4 unmapped subagent routing without parent double counting, and I1-I3.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  PROJECTION_KEY,
  analyzeSessionEvents,
  buildTaskSessionUsage,
  analyzePersistedSession,
  NativeMeteringShadow,
  isNativeMeteringShadowRequested,
  resolveNativeMeteringRuntimeRoot,
  createNativeMeteringShadowAssembly,
} from '../overlay/dsh-onebot-qq/lib/native-metering-shadow.js'
import { createHarness, loadChatBridge } from './helpers/ab-acceptance-harness.mjs'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const E = (seq, type, data = {}) => ({ seq, type, data })
const TURN_USAGE = () => ({
  uncachedInputTokens: 100, outputTokens: 10, totalTokens: 110,
  cacheReadTokens: 0, cacheWriteTokens: 0,
  routes: [{ provider: 'deepseek', model: 'chat' }],
})
const projectionSnapshot = (usage = {
  uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0,
}, asOfSeq = 5) => ({
  asOfSeq,
  values: { [PROJECTION_KEY]: usage },
  meta: { [PROJECTION_KEY]: { stateVersion: 2 } },
})
const simpleTurn = (turn = 1, base = 1, usage = { inputTokens: 100, outputTokens: 10, totalTokens: 110 }) => [
  E(base, 'turn/start', { turn }),
  E(base + 1, 'step/start', { turn, step: 1 }),
  E(base + 2, 'assistant/message', {
    turn, step: 1, usage,
    message: { source: { provider: 'deepseek', model: 'chat' }, content: [{ type: 'text', text: 'ok' }] },
  }),
  E(base + 3, 'step/end', { turn, step: 1 }),
  E(base + 4, 'turn/end', { turn, reason: { kind: 'completed' } }),
]

function fakeRuntimePackage(root) {
  const dir = path.join(root, 'node_modules', '@deepseek-ai', 'dsh-token-meter')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'probe-runtime', private: true }))
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: '@deepseek-ai/dsh-token-meter',
    version: '0.3.0-rc.5',
    main: 'lib/index.js',
    exports: {
      '.': './lib/index.js',
      './client': './lib/client.js',
      './package.json': './package.json',
    },
  }))
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'lib', 'index.js'), 'module.exports = {}\n')
  fs.writeFileSync(path.join(dir, 'lib', 'client.js'), 'exports.deriveTurnTokenUsage = events => ({ inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })\n')
}

test('R20 B1: analyzePersistedSession releases an rc.5 Symbol.dispose-only observation exactly once', async () => {
  let disposeCalls = 0
  let observeOptions = null
  const lease = {
    projections: projectionSnapshot({ uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 }),
    [Symbol.dispose]() { disposeCalls += 1 },
  }
  assert.equal('dispose' in lease, false, 'rc.5 SessionObservation exposes no .dispose method')
  const analysis = await analyzePersistedSession({
    sessionQuery: {
      async readSession(id) {
        return { session: { id, version: 1, origin: 'side' }, inheritedEventCount: 0, events: simpleTurn() }
      },
      async observeSession(id, options) {
        assert.equal(id, 'RC5-LEASE')
        observeOptions = options
        return lease
      },
    },
    sessionId: 'RC5-LEASE',
    deriveTurnTokenUsage: TURN_USAGE,
    role: 'foreground',
  })
  assert.equal(disposeCalls, 1, 'Symbol.dispose must be invoked exactly once')
  assert.equal(observeOptions.projectionMode, 'all')
  assert.equal(analysis.turns[0].kind, 'native-turn-usage')
  assert.equal(analysis.sessionProjection.kind, 'native-session-projection')
  assert.equal(analysis.sessionProjection.status, 'provable')

  let throwingCalls = 0
  const throwingLease = {
    projections: projectionSnapshot(),
    [Symbol.dispose]() { throwingCalls += 1; throw new Error('synthetic dispose failure') },
  }
  const second = await analyzePersistedSession({
    sessionQuery: {
      async readSession(id) { return { session: { id }, events: simpleTurn() } },
      async observeSession() { return throwingLease },
    },
    sessionId: 'RC5-LEASE-THROWS',
    deriveTurnTokenUsage: TURN_USAGE,
  })
  assert.equal(throwingCalls, 1)
  assert.equal(second.turns[0].kind, 'native-turn-usage', 'dispose failure must never escape analysis')

  let legacyDisposeCalls = 0
  const legacyDouble = { projections: projectionSnapshot(), dispose() { legacyDisposeCalls += 1 } }
  await analyzePersistedSession({
    sessionQuery: {
      async readSession(id) { return { session: { id }, events: simpleTurn() } },
      async observeSession() { return legacyDouble },
    },
    sessionId: 'LEGACY-DOUBLE',
    deriveTurnTokenUsage: TURN_USAGE,
  })
  assert.equal(legacyDisposeCalls, 1, 'legacy test double with only .dispose stays supported')
})

test('R20 B2: compaction and auxiliary events share monotonic seq admission and cannot be double counted', () => {
  const shadow = new NativeMeteringShadow({
    enabled: true,
    deriveTurnTokenUsage: TURN_USAGE,
    readProjection: () => projectionSnapshot(),
  })
  const session = { id: 'B2-SESSION', header: {} }
  const scope = { account: 'bot-01', generation: 1, connected: true, session, agent: {}, role: 'foreground', chat: 'private:B2' }
  for (const event of simpleTurn(1, 1)) shadow.observe('private:B2', scope, event)

  const compaction = { seq: 100, type: 'compaction/summary', data: { provider: 'deepseek', model: 'chat', usage: { inputTokens: 30, outputTokens: 4, totalTokens: 34 }, summary: 'SECRET_SUMMARY' } }
  const title = { seq: 101, type: 'session/title-llm-request', data: { prompt: 'SECRET_TITLE' } }
  const search = { seq: 102, type: 'web/deepseek-search-llm-request', data: { query: 'SECRET_SEARCH' } }

  assert.equal(shadow.observe('private:B2', scope, compaction).recorded, true)
  const duplicateCompaction = shadow.observe('private:B2', scope, compaction)
  assert.equal(duplicateCompaction.recorded, false)
  assert.equal(duplicateCompaction.status, 'stale-sequence')

  assert.equal(shadow.observe('private:B2', scope, title).recorded, true)
  assert.equal(shadow.observe('private:B2', scope, title).status, 'stale-sequence')
  assert.equal(shadow.observe('private:B2', scope, search).recorded, true)
  assert.equal(shadow.observe('private:B2', scope, search).status, 'stale-sequence')
  assert.equal(shadow.observe('private:B2', scope, { ...compaction, seq: 99 }).status, 'stale-sequence')
  assert.equal(shadow.observe('private:B2', scope, E(102, 'turn/start', { turn: 2 })).status, 'stale-sequence')

  const rows = shadow.snapshot({ account: 'bot-01', generation: 1, chat: 'private:B2' })
  const compactionRows = rows.filter(row => row.kind.startsWith('native-compaction'))
  assert.equal(compactionRows.length, 1)
  assert.equal(compactionRows[0].usage.totalTokens, 34)
  const summary = shadow.summary({ account: 'bot-01', generation: 1, chat: 'private:B2' })
  assert.equal(summary.compaction.samples, 1)
  assert.equal(summary.compaction.provableSubtotal.totalTokens, 34)
  assert.deepEqual(summary.auxiliary, { titleLlmRequests: 1, webSearchLlmRequests: 1, unknownBilling: 2 })
  assert.equal(summary.samples, 1)
  assert.doesNotMatch(JSON.stringify(rows), /SECRET/)
})

test('R20 I1: unscoped snapshot/summary never cross-sums multiple account or generation partitions', () => {
  const shadow = new NativeMeteringShadow({
    enabled: true,
    deriveTurnTokenUsage: TURN_USAGE,
    readProjection: () => projectionSnapshot(),
  })
  const sessionA = { id: 'PART-A', header: {} }
  const sessionB = { id: 'PART-B', header: {} }
  const scopeA = { account: 'account-A', generation: 1, connected: true, session: sessionA, agent: {}, role: 'foreground', chat: 'private:A' }
  const scopeB = { account: 'account-B', generation: 1, connected: true, session: sessionB, agent: {}, role: 'foreground', chat: 'private:B' }
  for (const event of simpleTurn(1, 1)) shadow.observe('private:A', scopeA, event)
  for (const event of simpleTurn(1, 1)) shadow.observe('private:B', scopeB, event)

  assert.deepEqual(shadow.snapshot(), [])
  const unscoped = shadow.summary()
  assert.equal(unscoped.scopeRequired, true)
  assert.equal(unscoped.scopeError, 'scope-required')
  assert.equal(unscoped.samples, 0)
  assert.equal(unscoped.turns.provableSubtotal.totalTokens, null)
  assert.equal(unscoped.byCategory.foreground.provableSubtotal.totalTokens, null)

  const onlyA = shadow.summary({ account: 'account-A', generation: 1 })
  assert.equal(onlyA.scopeRequired, undefined)
  assert.equal(onlyA.samples, 1)
  assert.equal(onlyA.turns.provableSubtotal.totalTokens, 110)
  assert.equal(onlyA.byCategory.foreground.provableSubtotal.totalTokens, 110)
  const onlyB = shadow.snapshot({ account: 'account-B', generation: 1 })
  assert.equal(onlyB.filter(row => row.kind === 'native-turn-usage').length, 1)
  assert.equal(onlyB.filter(row => row.kind === 'native-session-projection').length, 1)
  assert.equal(shadow.summary({ account: 'account-A', generation: 2 }).samples, 0)
  assert.equal(shadow.summary({ account: 'account-C', generation: 1 }).samples, 0)
  assert.equal(shadow.snapshot({ account: 'account-A', generation: 1, chat: 'private:B' }).length, 0)
})

test('R20 I1: a single partition may be read without an explicit scope', () => {
  const shadow = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  const scope = { account: 'solo', generation: 1, connected: true, session: { id: 'SOLO' }, agent: {}, role: 'foreground', chat: 'private:SOLO' }
  for (const event of simpleTurn(1, 1)) shadow.observe('private:SOLO', scope, event)
  const summary = shadow.summary()
  assert.equal(summary.scopeRequired, undefined)
  assert.equal(summary.samples, 1)
  assert.equal(summary.turns.provableSubtotal.totalTokens, 110)
  assert.equal(shadow.snapshot().filter(row => row.kind === 'native-turn-usage').length, 1)
})

test('R20 I2: inheritedTurnPrefix counts only turns wholly inside the inherited raw event prefix', () => {
  const events = [...simpleTurn(1, 1), ...simpleTurn(2, 6)]
  assert.equal(events.length, 10)
  const at = inheritedEventCount => analyzeSessionEvents({
    header: { id: 'INHERIT-PROBE' },
    events,
    inheritedEventCount,
    deriveTurnTokenUsage: TURN_USAGE,
  }).session
  assert.equal(at(0).inheritedTurnPrefix, 0)
  assert.equal(at(2).inheritedTurnPrefix, 0, 'a partially inherited turn is not counted')
  assert.equal(at(5).inheritedTurnPrefix, 1, 'exactly the first complete turn is inherited')
  assert.equal(at(9).inheritedTurnPrefix, 1, 'second turn ending at raw index 9 is outside prefix 9')
  assert.equal(at(10).inheritedTurnPrefix, 2)
  assert.equal(at(99).inheritedTurnPrefix, 2)
})

test('R20 I3: empty sessions and missing usage are never reported complete or zero-filled', () => {
  const empty = analyzeSessionEvents({ header: { id: 'EMPTY' }, events: [], deriveTurnTokenUsage: TURN_USAGE })
  assert.equal(empty.status, 'ok')
  assert.deepEqual(empty.turns, [])
  const emptyTask = buildTaskSessionUsage(empty)
  assert.equal(emptyTask.complete, false)
  assert.equal(emptyTask.empty, true)
  assert.equal(emptyTask.completenessReason, 'no-turns')
  for (const key of ['uncachedInputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']) {
    assert.equal(emptyTask.provableSubtotal[key], null, key + ' must remain null, not zero')
  }
  assert.match(emptyTask.note, /never task usage/)

  const projectionOnly = analyzeSessionEvents({
    header: { id: 'PROJECTION-ONLY' }, events: [], deriveTurnTokenUsage: TURN_USAGE,
    projectionSnapshot: projectionSnapshot(),
  })
  const projectionTask = buildTaskSessionUsage(projectionOnly)
  assert.equal(projectionTask.complete, false)
  assert.equal(projectionTask.empty, true)
  assert.equal(projectionTask.completenessReason, 'no-turns')
  assert.equal(projectionTask.provableSubtotal.totalTokens, null)
  assert.equal(projectionTask.sessionCumulativeSeparate.status, 'provable')

  const complete = analyzeSessionEvents({ header: { id: 'COMPLETE' }, events: simpleTurn(1, 1), deriveTurnTokenUsage: TURN_USAGE })
  const completeTask = buildTaskSessionUsage(complete)
  assert.equal(completeTask.complete, true)
  assert.equal(completeTask.empty, false)
  assert.equal(completeTask.completenessReason, null)
  assert.equal(completeTask.provableSubtotal.totalTokens, 110)

  const unknownTurn = analyzeSessionEvents({
    header: { id: 'UNKNOWN-TURN' },
    events: simpleTurn(1, 1, null),
    deriveTurnTokenUsage: () => null,
  })
  const unknownTask = buildTaskSessionUsage(unknownTurn)
  assert.equal(unknownTask.complete, false)
  assert.equal(unknownTask.empty, false)
  assert.equal(unknownTask.completenessReason, 'unknown-turns-present')
  assert.equal(unknownTask.provableSubtotal.totalTokens, null)

  const torn = analyzeSessionEvents({ header: { id: 'TORN' }, events: simpleTurn(1, 1), tornTail: true, deriveTurnTokenUsage: TURN_USAGE })
  const tornTask = buildTaskSessionUsage(torn)
  assert.equal(tornTask.complete, false)
  assert.equal(tornTask.completenessReason, 'torn-tail')

  const unavailable = analyzeSessionEvents({ header: { id: 'UNAVAILABLE' }, events: null, deriveTurnTokenUsage: TURN_USAGE })
  const unavailableTask = buildTaskSessionUsage(unavailable)
  assert.equal(unavailable.status, 'unknown')
  assert.equal(unavailableTask.complete, false)
  assert.equal(unavailableTask.empty, false)
  assert.equal(unavailableTask.completenessReason, 'events-unavailable')
})

test('R20 B4: unmapped subagent session events reach their own shadow stream and never enter the parent chat totals', async () => {
  const ChatBridge = await loadChatBridge()
  const harness = createHarness(ChatBridge)
  const shadow = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  harness.bridge.nativeMeteringShadow = shadow
  const parentSession = { id: 'PARENT-SESSION', header: { origin: 'side' } }
  const parentChat = { chatId: 'private:10001', sessionId: parentSession.id, agent: { session: parentSession, status: 'idle', ctx: {} } }
  harness.bridge.registry.bySession.set(parentSession.id, 'private:10001')
  harness.bridge.registry.chats.set('private:10001', parentChat)
  harness.bridge.onSessionEvent(parentSession, {
    seq: 1, type: 'compaction/summary',
    data: { provider: 'deepseek', model: 'chat', usage: { inputTokens: 30, outputTokens: 4, totalTokens: 34 } },
  })
  const scope = { account: 'bot-01', generation: 7 }
  const parentCompactionBefore = shadow.summary({ ...scope, chat: 'private:10001' }).compaction
  assert.equal(parentCompactionBefore.samples, 1)
  assert.equal(parentCompactionBefore.provableSubtotal.totalTokens, 34)

  const subagentSession = {
    id: 'SUBAGENT-CHILD',
    header: { id: 'SUBAGENT-CHILD', origin: 'subagent', delegationDepth: 1, parentSession: parentSession.id },
  }
  assert.equal(harness.bridge.bySession.get(subagentSession.id), undefined, 'subagent sessions are not QQ chat mappings')
  for (const event of simpleTurn(1, 1)) harness.bridge.onSessionEvent(subagentSession, event)
  harness.bridge.onSessionEvent(subagentSession, {
    seq: 6, type: 'compaction/summary',
    data: { provider: 'deepseek', model: 'chat', usage: { inputTokens: 20, outputTokens: 4, totalTokens: 24 } },
  })

  const rows = shadow.snapshot({ ...scope, chat: 'private:10001' })
  const parentCompaction = rows.find(row => row.kind === 'native-compaction-usage' && row.category === 'foreground')
  const subagentTurn = rows.find(row => row.kind === 'native-turn-usage' && row.category === 'subagent')
  const subagentCompaction = rows.find(row => row.kind === 'native-compaction-usage' && row.category === 'subagent')
  assert.ok(parentCompaction, 'parent foreground compaction row remains')
  assert.ok(subagentTurn, 'subagent turn row present in its own stream')
  assert.ok(subagentCompaction, 'subagent compaction row stays in the subagent category')
  assert.equal(parentCompaction.usage.totalTokens, 34)
  assert.equal(parentCompaction.sequence, 1)
  assert.equal(subagentTurn.usage.totalTokens, 110)
  assert.equal(subagentCompaction.usage.totalTokens, 24)
  assert.equal(subagentTurn.parentSessionRef.length, 12)
  assert.equal(subagentTurn.parentSessionRef, parentCompaction.sessionRef, 'parent reference is the hashed parent session identity')
  assert.equal(subagentCompaction.parentSessionRef, parentCompaction.sessionRef)
  assert.equal(rows.filter(row => row.kind.startsWith('native-session-projection') && row.category === 'subagent').length, 1)

  const summary = shadow.summary({ ...scope, chat: 'private:10001' })
  assert.equal(summary.samples, 0, 'parent turn sample count excludes subagent turns')
  assert.equal(summary.subagent.samples, 1)
  assert.equal(summary.subagent.provableSubtotal.totalTokens, 110)
  assert.equal(summary.byCategory.subagent.provableSubtotal.totalTokens, 110)
  assert.equal(summary.byCategory.foreground.samples, 0)
  assert.deepEqual(summary.compaction.provableSubtotal, parentCompactionBefore.provableSubtotal, 'subagent compaction never enters parent compaction totals')
  assert.equal(summary.subagentCompaction.samples, 1)
  assert.equal(summary.subagentCompaction.provableSubtotal.totalTokens, 24)
  assert.equal(summary.subagentSessionProjections.length, 1)
  assert.doesNotMatch(JSON.stringify(rows), /PARENT-SESSION|SUBAGENT-CHILD/)

  // An active subagent turn is forgotten when its parent chat is removed.
  const activeChild = { id: 'SUBAGENT-ACTIVE', header: { id: 'SUBAGENT-ACTIVE', origin: 'subagent', delegationDepth: 1, parentSession: parentSession.id } }
  harness.bridge.onSessionEvent(activeChild, E(1, 'turn/start', { turn: 1 }))
  assert.equal(shadow.diagnostics().activeChats, 1)
  harness.bridge._forgetSubagentShadowStreams('private:10001')
  assert.equal(shadow.diagnostics().activeChats, 0)
  const interrupted = shadow.snapshot(scope).find(row => row.kind === 'native-turn-usage-unknown' && row.reason === 'interrupted-turn')
  assert.ok(interrupted)
  assert.equal(interrupted.category, 'subagent')
})

test('R20 B3: isolated shadow assembly stays default-off and only enables with explicit env or option plus rc.5 runtime', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-r20-assembly-'))
  const missingRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-r20-missing-'))
  t.after(() => {
    fs.rmSync(root, { recursive: true, force: true })
    fs.rmSync(missingRoot, { recursive: true, force: true })
  })
  fakeRuntimePackage(root)

  assert.equal(isNativeMeteringShadowRequested({}), false)
  assert.equal(isNativeMeteringShadowRequested({ XIAOMAN_NATIVE_METERING_SHADOW: '1' }), true)
  assert.equal(isNativeMeteringShadowRequested({ XIAOMAN_DSH_NATIVE_METERING_SHADOW: '1' }), true)
  assert.equal(isNativeMeteringShadowRequested({ DSH_NATIVE_METERING_SHADOW: '1' }), true)
  assert.equal(isNativeMeteringShadowRequested({ XIAOMAN_NATIVE_METERING_SHADOW: '0' }), false)
  assert.equal(resolveNativeMeteringRuntimeRoot({}), null)
  assert.equal(resolveNativeMeteringRuntimeRoot({ DSH_RUNTIME_ROOT: '  ' }), null)
  assert.equal(resolveNativeMeteringRuntimeRoot({ XIAOMAN_DSH_RUNTIME_ROOT: root }), root)

  const logs = []
  const log = (level, message) => logs.push({ level, message })
  assert.equal(createNativeMeteringShadowAssembly({}, { env: {}, log }), null, 'default off without env')
  assert.equal(createNativeMeteringShadowAssembly({}, { env: { XIAOMAN_NATIVE_METERING_SHADOW: '1' }, log }), null, 'env without runtime root stays off')
  assert.equal(logs.at(-1).level, 'warn')
  assert.equal(createNativeMeteringShadowAssembly({}, { env: { XIAOMAN_NATIVE_METERING_SHADOW: '1', DSH_RUNTIME_ROOT: root }, enabled: false, log }), null, 'explicit false overrides env')
  assert.equal(createNativeMeteringShadowAssembly({}, { env: { XIAOMAN_NATIVE_METERING_SHADOW: '1', DSH_RUNTIME_ROOT: root }, runtimeRoot: missingRoot, log }), null, 'missing client stays unavailable')

  let projectionCalls = 0
  const ctx = {
    sessionProjections: {
      getProjections(session, keys) {
        projectionCalls += 1
        assert.deepEqual(keys, ['tokenUsage'])
        assert.equal(session.id, 'ASSEMBLED-SESSION')
        return projectionSnapshot({ uncachedInputTokens: 7, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 })
      },
    },
  }
  const shadow = createNativeMeteringShadowAssembly(ctx, {
    env: { XIAOMAN_NATIVE_METERING_SHADOW: '1', DSH_RUNTIME_ROOT: root }, log,
  })
  assert.ok(shadow, 'enabled isolated assembly creates the shadow')
  assert.equal(shadow.enabled, true)
  assert.equal(shadow.status, 'active')
  const session = { id: 'ASSEMBLED-SESSION', header: { origin: 'side' } }
  const scope = { account: 'bot-01', generation: 3, connected: true, session, agent: {}, role: 'foreground', chat: 'private:ASSEMBLED' }
  for (const event of simpleTurn(1, 1)) shadow.observe('private:ASSEMBLED', scope, event)
  assert.equal(projectionCalls, 1)
  const rows = shadow.snapshot({ account: 'bot-01', generation: 3, chat: 'private:ASSEMBLED' })
  const projection = rows.find(row => row.kind === 'native-session-projection')
  assert.ok(projection)
  assert.equal(projection.usage.uncachedInputTokens, 7)
  assert.equal(projection.usage.outputTokens, 3)
  assert.equal(logs.some(item => item.level === 'info' && /rc\.5 client/.test(item.message)), true)

  // Static wiring: assembly is invoked only at index.js, then injected into ChatBridge.
  const index = fs.readFileSync(path.join(repoRoot, 'overlay/dsh-onebot-qq/lib/index.js'), 'utf8')
  const bridge = fs.readFileSync(path.join(repoRoot, 'overlay/dsh-onebot-qq/lib/bridge.js'), 'utf8')
  assert.match(index, /const nativeMeteringShadow = createNativeMeteringShadowAssembly\(ctx, \{ log \}\)/)
  assert.match(index, /\n\s+nativeMeteringShadow,\n/)
  assert.equal(index.includes('new NativeMeteringShadow'), false, 'index must not bypass the assembly helper')
  assert.equal(index.includes('new ChatBridge({'), true)
  assert.equal(bridge.includes('new NativeMeteringShadow'), false, 'bridge only receives the injected shadow')
  const configSources = fs.readFileSync(path.join(repoRoot, 'scripts/architecture-manifests/config-sources.json'), 'utf8')
  assert.equal(/NATIVE_METERING_SHADOW|nativeMeteringShadow/.test(configSources), false, 'no production config key is added')
})
