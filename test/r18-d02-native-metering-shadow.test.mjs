// R18-D02 Phase A: isolated read-only DSH native metering shadow tests.
// Real rc.5 fold tests run only when DSH_RUNTIME_ROOT points at an installed
// runtime; all other tests use synthetic events and local test doubles.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  NATIVE_SHADOW_SCHEMA,
  NATIVE_CLIENT_SPECIFIER,
  NATIVE_EXPECTED_VERSION,
  PROJECTION_KEY,
  TURN_BUCKETS,
  TURN_COVERAGE,
  SESSION_COVERAGE,
  LIFE_HOST_COVERAGE,
  CATEGORIES,
  UNKNOWN_REASONS,
  normalizeProjection,
  normalizeTurnUsage,
  normalizeCompactionUsage,
  classifyUnknownReason,
  projectionRowFromSnapshot,
  analyzeSessionEvents,
  summarizeTurnRows,
  buildTaskSessionUsage,
  summarizeSessionAnalysis,
  loadNativeTokenMeterClient,
  lifeHostCallBoundary,
  analyzePersistedSession,
  compareMeteringRows,
  compareSessionProjectionWithTurns,
  NativeMeteringShadow,
  createNativeMeteringShadow,
} from '../overlay/dsh-onebot-qq/lib/native-metering-shadow.js'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'
import { ForegroundUsageMeter } from '../overlay/dsh-onebot-qq/lib/foreground-usage.js'
import { createHarness, loadChatBridge } from './helpers/ab-acceptance-harness.mjs'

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
const retryEvents = (firstHasUsage) => [
  E(1, 'turn/start', { turn: 1 }),
  E(2, 'step/start', { turn: 1, step: 1 }),
  E(3, 'assistant/attempt', {
    turn: 1, step: 1,
    stream: firstHasUsage ? [{ type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 50, outputTokens: 5, totalTokens: 55, cacheReadTokens: 0, cacheWriteTokens: 0 } } }] : [],
  }),
  E(4, 'llm/retry', { turn: 1, step: 1 }),
  E(5, 'llm/retry-started', { turn: 1, step: 1 }),
  E(6, 'assistant/message', {
    turn: 1, step: 1, usage: { inputTokens: 70, outputTokens: 8, totalTokens: 78, cacheReadTokens: 0, cacheWriteTokens: 0 },
    message: { source: { provider: 'deepseek', model: 'chat' } },
  }),
  E(7, 'step/end', { turn: 1, step: 1 }),
  E(8, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
]

function fakeShadowPackage(root, { version = NATIVE_EXPECTED_VERSION, client = 'module.exports = { deriveTurnTokenUsage: events => ({ events: events.length }) }\n' } = {}) {
  const dir = path.join(root, 'node_modules', '@deepseek-ai', 'dsh-token-meter')
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({
    name: '@deepseek-ai/dsh-token-meter',
    version,
    main: 'client.js',
    exports: { './client': './client.js', './package.json': './package.json' },
  }))
  fs.writeFileSync(path.join(dir, 'client.js'), client)
  return root
}

test('spec constants and normalizers keep absent optional buckets absent and reject contradictions', () => {
  assert.equal(NATIVE_SHADOW_SCHEMA, 1)
  assert.equal(NATIVE_CLIENT_SPECIFIER, '@deepseek-ai/dsh-token-meter/client')
  assert.equal(PROJECTION_KEY, 'tokenUsage')
  assert.equal(TURN_COVERAGE, 'native-turn-attempts')
  assert.equal(SESSION_COVERAGE, 'native-session-cumulative')
  assert.equal(LIFE_HOST_COVERAGE, 'host-model-call')
  assert.deepEqual([...CATEGORIES], ['foreground', 'background-task', 'subagent', 'other'])
  assert.ok(UNKNOWN_REASONS.includes('retry-attempt-without-usage'))
  assert.ok(UNKNOWN_REASONS.includes('scope-changed'))
  assert.ok(Object.isFrozen(TURN_BUCKETS))

  assert.deepEqual(normalizeProjection({ uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }), {
    uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0,
  })
  for (const bad of [null, {}, { uncachedInputTokens: 1, outputTokens: 1, cacheReadTokens: 0 },
    { uncachedInputTokens: -1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
    { uncachedInputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: '0' }]) {
    assert.equal(normalizeProjection(bad), null)
  }

  assert.deepEqual(normalizeTurnUsage({ uncachedInputTokens: 5, outputTokens: 2, totalTokens: 7 }), {
    uncachedInputTokens: 5, outputTokens: 2, totalTokens: 7,
  })
  assert.deepEqual(normalizeTurnUsage({
    uncachedInputTokens: 5, outputTokens: 2, totalTokens: 10,
    cacheReadTokens: 2, cacheWriteTokens: 1, reasoningTokens: 1,
  }), {
    uncachedInputTokens: 5, outputTokens: 2, totalTokens: 10,
    cacheReadTokens: 2, cacheWriteTokens: 1, reasoningTokens: 1,
  })
  for (const bad of [null, { uncachedInputTokens: 5, outputTokens: 2, totalTokens: 6 },
    { uncachedInputTokens: 5, outputTokens: 2, totalTokens: 11, cacheReadTokens: 2, cacheWriteTokens: 1 },
    { uncachedInputTokens: 5, outputTokens: 2, totalTokens: 7, reasoningTokens: 3 },
    { uncachedInputTokens: 5, outputTokens: 2, totalTokens: 7, cacheReadTokens: 1, cacheWriteTokens: -1 },
    { uncachedInputTokens: Number.MAX_SAFE_INTEGER + 1, outputTokens: 2, totalTokens: 7 }]) {
    assert.equal(normalizeTurnUsage(bad), null)
  }

  assert.deepEqual(normalizeCompactionUsage({ inputTokens: 30, outputTokens: 4, totalTokens: 34 }), {
    uncachedInputTokens: 30, outputTokens: 4, totalTokens: 34,
  })
  assert.deepEqual(normalizeCompactionUsage({
    inputTokens: 30, outputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 1, reasoningTokens: 1,
  }), {
    uncachedInputTokens: 30, outputTokens: 4, totalTokens: 37,
    cacheReadTokens: 2, cacheWriteTokens: 1, reasoningTokens: 1,
  })
  for (const bad of [null, {}, { inputTokens: '30', outputTokens: 4 },
    { inputTokens: 30, outputTokens: 4, totalTokens: 33 },
    { inputTokens: 30, outputTokens: 4, totalTokens: 36, cacheReadTokens: 2, cacheWriteTokens: 1 },
    { inputTokens: 30, outputTokens: 4, reasoningTokens: 5, totalTokens: 34 },
    { inputTokens: 30, outputTokens: 4, cacheReadTokens: 2 }]) {
    assert.equal(normalizeCompactionUsage(bad), null)
  }
})

test('unknown reason classifier explains every proof failure without inventing zero', () => {
  assert.equal(classifyUnknownReason([], { closed: false, interrupted: true }), 'interrupted-turn')
  assert.equal(classifyUnknownReason([], { closed: false }), 'incomplete-turn')
  assert.equal(classifyUnknownReason([], { closed: true, threw: true }), 'native-fold-error')
  assert.equal(classifyUnknownReason([E(1, 'turn/start', { turn: 1 })], { closed: true }), 'empty-turn')
  assert.equal(classifyUnknownReason([
    E(2, 'step/start', { turn: 1, step: 1 }),
    E(3, 'assistant/attempt', { turn: 1, step: 1, stream: [] }),
    E(4, 'llm/retry', { turn: 1, step: 1 }),
  ], { closed: true }), 'retry-attempt-without-usage')
  assert.equal(classifyUnknownReason([
    E(2, 'step/start', { turn: 1, step: 1 }),
    E(3, 'assistant/message', { turn: 1, step: 1, usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } }),
    E(4, 'llm/retry', { turn: 1, step: 1 }),
  ], { closed: true }), 'invalid-attempt-lifecycle')
  assert.equal(classifyUnknownReason([
    E(2, 'step/start', { turn: 1, step: 1 }),
    E(3, 'assistant/message', { turn: 1, step: 1, usage: null }),
  ], { closed: true }), 'assistant-without-usage')
  assert.equal(classifyUnknownReason([
    E(2, 'step/start', { turn: 1, step: 1 }),
  ], { closed: true }), 'no-assistant-attempt')
  assert.equal(classifyUnknownReason([
    E(2, 'step/start', { turn: 1, step: 1 }),
    E(3, 'assistant/message', { turn: 1, step: 1, usage: { inputTokens: -1, outputTokens: 1, totalTokens: 2 } }),
  ], { closed: true }), 'invalid-or-contradictory-usage')
})

test('projection rows stay session-cumulative and mark unavailable, error and invalid states unknown', () => {
  const ok = projectionRowFromSnapshot(projectionSnapshot(), { sessionRef: 'abc', category: 'foreground' })
  assert.equal(ok.kind, 'native-session-projection')
  assert.equal(ok.status, 'provable')
  assert.equal(ok.coverage, SESSION_COVERAGE)
  assert.equal(ok.asOfSeq, 5)
  assert.equal(ok.stateVersion, 2)
  assert.match(ok.note, /never a per-turn amount/)
  assert.equal(ok.cost, null)
  assert.equal(ok.costStatus, 'price-not-provided-by-dsh')

  const cases = [
    [null, 'projection-unavailable'],
    [undefined, 'projection-unavailable'],
    [{ ...projectionSnapshot(), error: { message: 'boom' } }, 'projection-error'],
    [{ asOfSeq: 3, values: { tokenUsage: { uncachedInputTokens: 1 } }, meta: { tokenUsage: { error: true } } }, 'projection-error'],
    [{ asOfSeq: 3, values: { tokenUsage: { uncachedInputTokens: 1 } } }, 'projection-invalid'],
  ]
  for (const [snapshot, reason] of cases) {
    const row = projectionRowFromSnapshot(snapshot, { sessionRef: 'abc', category: 'foreground' })
    assert.equal(row.kind, 'native-session-projection-unknown')
    assert.equal(row.status, 'unknown')
    assert.equal(row.usage, null)
    assert.equal(row.reason, reason)
  }
})

test('session analysis separates provable turns, projection, compaction, auxiliary and unattributed events', () => {
  const events = [
    ...simpleTurn(1, 1),
    E(6, 'compaction/summary', {
      provider: 'deepseek', model: 'chat', usage: { inputTokens: 30, outputTokens: 4, totalTokens: 34 },
      summary: 'SECRET_COMPACTION_BODY',
    }),
    E(7, 'compaction/summary', { provider: 'bad provider', summary: 'SECRET_COMPACTION_MISSING' }),
    E(8, 'session/title-llm-request', { prompt: 'SECRET_TITLE_PROMPT' }),
    E(9, 'web/deepseek-search-llm-request', { query: 'SECRET_QUERY' }),
    E(10, 'assistant/message', {
      turn: 99, step: 1, usage: { inputTokens: 5, outputTokens: 5, totalTokens: 10 },
      message: { content: [{ type: 'text', text: 'SECRET_UNATTRIBUTED' }] },
    }),
  ]
  const analysis = analyzeSessionEvents({
    header: { id: 'SESSION-SECRET', version: 3, origin: 'side', delegationDepth: 0, parentSession: 'PARENT-SECRET', agentPreset: 'default', cwd: '/SECRET/CWD' },
    events,
    inheritedEventCount: 1,
    role: 'foreground',
    deriveTurnTokenUsage: TURN_USAGE,
    projectionSnapshot: projectionSnapshot(),
    projectionSource: 'fake.read',
  })
  assert.equal(analysis.kind, 'native-session-analysis')
  assert.equal(analysis.status, 'ok')
  assert.equal(analysis.category, 'foreground')
  assert.equal(analysis.session.subagent, false)
  assert.equal(analysis.session.hasParent, true)
  assert.match(analysis.session.sessionRef, /^[0-9a-f]{12}$/)
  assert.equal(analysis.session.inheritedEventCount, 1)
  assert.equal(analysis.session.inheritedTurnPrefix, 0, 'one inherited event only starts turn 1; no complete turn lies wholly inside the prefix')
  assert.equal(analysis.turns.length, 1)
  assert.equal(analysis.turns[0].kind, 'native-turn-usage')
  assert.equal(analysis.turns[0].coverage, TURN_COVERAGE)
  assert.deepEqual(analysis.turns[0].usage, {
    uncachedInputTokens: 100, outputTokens: 10, totalTokens: 110, cacheReadTokens: 0, cacheWriteTokens: 0,
  })
  assert.deepEqual(analysis.turns[0].routes, [{ provider: 'deepseek', model: 'chat' }])
  assert.equal(analysis.turns[0].cost, null)
  assert.equal(analysis.sessionProjection.kind, 'native-session-projection')
  assert.equal(analysis.sessionProjection.source, 'fake.read')
  assert.equal(analysis.compaction.length, 2)
  assert.equal(analysis.compaction[0].kind, 'native-compaction-usage')
  assert.equal(analysis.compaction[0].usage.totalTokens, 34)
  assert.deepEqual(analysis.compaction[0].routes, [{ provider: 'deepseek', model: 'chat' }])
  assert.equal(analysis.compaction[1].kind, 'native-compaction-usage-unknown')
  assert.equal(analysis.compaction[1].reason, 'compaction-usage-missing')
  assert.equal(analysis.compaction[1].routes, undefined)
  assert.deepEqual(analysis.auxiliary, { titleLlmRequests: 1, webSearchLlmRequests: 1, unknownBilling: 3 })
  assert.deepEqual(analysis.unattributed, { assistantEvents: 1, withUsage: 1, withoutUsage: 0 })
  assert.doesNotMatch(JSON.stringify(analysis), /SESSION-SECRET|PARENT-SECRET|SECRET\/CWD|SECRET_COMPACTION|SECRET_TITLE|SECRET_QUERY|SECRET_UNATTRIBUTED/)

  const summary = summarizeSessionAnalysis(analysis)
  assert.equal(summary.turns.provableTurns, 1)
  assert.equal(summary.turns.unknownTurns, 0)
  assert.equal(summary.turns.provableSubtotal.totalTokens, 110)
  assert.equal(summary.compaction.provableTurns, 1)
  assert.equal(summary.compaction.unknownTurns, 1)
  assert.equal(summary.compaction.unknownBilling, 1)
  assert.equal(summary.sessionProjection.usage.uncachedInputTokens, 100)
})

test('unknown turns are never zero-filled and projection is never substituted for turn usage', () => {
  const analysis = analyzeSessionEvents({
    header: { id: 'S1' },
    events: simpleTurn(1, 1, { inputTokens: 10 }),
    role: 'background-task',
    deriveTurnTokenUsage: () => undefined,
    projectionSnapshot: projectionSnapshot(),
  })
  assert.equal(analysis.category, 'background-task')
  assert.equal(analysis.turns[0].kind, 'native-turn-usage-unknown')
  assert.equal(analysis.turns[0].usage, null)
  assert.equal(analysis.turns[0].reason, 'invalid-or-contradictory-usage')
  assert.equal(analysis.turns[0].category, 'background-task')
  const summary = summarizeTurnRows(analysis.turns)
  assert.equal(summary.provableTurns, 0)
  assert.equal(summary.unknownTurns, 1)
  assert.deepEqual(summary.provableSubtotal, {
    uncachedInputTokens: null, outputTokens: null, totalTokens: null,
    cacheReadTokens: null, cacheWriteTokens: null, reasoningTokens: null,
  })
  assert.equal(summary.cost, null)
  const task = buildTaskSessionUsage(analysis)
  assert.equal(task.kind, 'task-session-usage')
  assert.equal(task.complete, false)
  assert.equal(task.unknownTurns, 1)
  assert.equal(task.provableSubtotal.totalTokens, null)
  assert.equal(task.sessionCumulativeSeparate.usage.uncachedInputTokens, 100)
  assert.match(task.note, /never task usage/)

  const mixed = analyzeSessionEvents({
    header: { id: 'S2' },
    events: [
      ...simpleTurn(1, 1),
      ...simpleTurn(2, 6, undefined),
    ],
    deriveTurnTokenUsage: events => (events.some(event => event.type === 'turn/start' && event.data.turn === 2) ? undefined : TURN_USAGE()),
    projectionSnapshot: projectionSnapshot(),
  })
  const mixedSummary = summarizeTurnRows(mixed.turns)
  assert.equal(mixedSummary.samples, 2)
  assert.equal(mixedSummary.provableTurns, 1)
  assert.equal(mixedSummary.unknownTurns, 1)
  assert.equal(mixedSummary.provableSubtotal.totalTokens, 110, 'subtotal includes provable turns only')
  const comparison = compareSessionProjectionWithTurns(mixed)
  assert.equal(comparison.comparable, false)
  assert.equal(comparison.equal, null)
  assert.equal(comparison.reason, 'unknown-turns-present')
  assert.equal(comparison.neverAdded, true)

  const complete = analyzeSessionEvents({
    header: { id: 'S3' }, events: simpleTurn(), deriveTurnTokenUsage: TURN_USAGE,
    projectionSnapshot: projectionSnapshot(),
  })
  const equal = compareSessionProjectionWithTurns(complete)
  assert.equal(equal.comparable, true)
  assert.equal(equal.equal, true)
  assert.deepEqual(equal.turnTotals, {
    uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0,
  })
  assert.equal(equal.neverAdded, true)
  const diff = compareSessionProjectionWithTurns(analyzeSessionEvents({
    header: { id: 'S4' }, events: simpleTurn(), deriveTurnTokenUsage: TURN_USAGE,
    projectionSnapshot: projectionSnapshot({ uncachedInputTokens: 100, outputTokens: 11, cacheReadTokens: 0, cacheWriteTokens: 0 }),
  }))
  assert.equal(diff.comparable, true)
  assert.equal(diff.equal, false)
  assert.equal(diff.reason, 'projection-differs-from-provable-turn-totals')
})

test('classifies subagent, background task, incomplete turns, torn tail and malformed inputs', () => {
  const sub = analyzeSessionEvents({
    header: { id: 'SUB', origin: 'subagent' }, events: simpleTurn(), role: 'foreground', deriveTurnTokenUsage: TURN_USAGE,
  })
  assert.equal(sub.category, 'subagent')
  const depth = analyzeSessionEvents({
    header: { id: 'DEPTH', delegationDepth: 2 }, events: simpleTurn(), role: 'foreground', deriveTurnTokenUsage: TURN_USAGE,
  })
  assert.equal(depth.category, 'subagent')
  assert.equal(depth.session.subagent, true)
  const other = analyzeSessionEvents({ header: { id: 'O' }, events: simpleTurn(), role: 'web', deriveTurnTokenUsage: TURN_USAGE })
  assert.equal(other.category, 'other')

  const interrupted = analyzeSessionEvents({
    header: { id: 'I' },
    events: [E(1, 'turn/start', { turn: 1 }), E(2, 'step/start', { turn: 1, step: 1 }), E(3, 'turn/start', { turn: 2 })],
    deriveTurnTokenUsage: TURN_USAGE,
  })
  assert.equal(interrupted.turns.length, 2)
  assert.equal(interrupted.turns[0].status, 'unknown')
  assert.equal(interrupted.turns[0].reason, 'interrupted-turn')
  assert.equal(interrupted.turns[0].outcome, 'unknown')
  assert.equal(interrupted.turns[1].status, 'unknown')
  assert.equal(interrupted.turns[1].reason, 'incomplete-turn')

  const torn = analyzeSessionEvents({
    header: { id: 'T' }, events: simpleTurn(), tornTail: true, deriveTurnTokenUsage: TURN_USAGE,
    projectionSnapshot: projectionSnapshot(),
  })
  const tornTask = buildTaskSessionUsage(torn)
  assert.equal(tornTask.complete, false)
  assert.equal(compareSessionProjectionWithTurns(torn).comparable, false)
  assert.equal(compareSessionProjectionWithTurns(torn).reason, 'torn-tail')

  const malformed = analyzeSessionEvents({ events: null, sessionId: 'S', role: 'foreground' })
  assert.equal(malformed.status, 'unknown')
  assert.equal(malformed.reason, 'events-unavailable')
  assert.equal(malformed.sessionProjection.kind, 'native-session-projection-unknown')
  assert.equal(malformed.turns.length, 0)
  assert.equal(malformed.auxiliary.unknownBilling, 0)
})

test('analyzePersistedSession is read-only, disposes observations and degrades failures to unknown', async () => {
  let disposed = 0
  let readCalls = 0
  let observeOptions = null
  const fakeQuery = {
    async readSession(id) {
      readCalls += 1
      assert.equal(id, 'PERSISTED-SECRET')
      return {
        session: { id, version: 1, origin: 'subagent', delegationDepth: 1 },
        inheritedEventCount: 0,
        events: simpleTurn(),
      }
    },
    async observeSession(id, options) {
      assert.equal(id, 'PERSISTED-SECRET')
      observeOptions = options
      return {
        projections: projectionSnapshot(),
        dispose() { disposed += 1 },
      }
    },
  }
  const row = await analyzePersistedSession({
    sessionQuery: fakeQuery, sessionId: 'PERSISTED-SECRET', deriveTurnTokenUsage: TURN_USAGE, role: 'foreground',
  })
  assert.equal(readCalls, 1)
  assert.equal(disposed, 1)
  assert.deepEqual(observeOptions, { projectionMode: 'all' })
  assert.equal(row.source, 'sessionQuery.readSession')
  assert.equal(row.category, 'subagent')
  assert.equal(row.turns[0].kind, 'native-turn-usage')
  assert.equal(row.sessionProjection.source, 'sessionQuery.observeSession')
  assert.doesNotMatch(JSON.stringify(row), /PERSISTED-SECRET/)

  let liveCalls = 0
  let observeCalls = 0
  const live = await analyzePersistedSession({
    sessionQuery: { ...fakeQuery, observeSession: async () => { observeCalls += 1; return { dispose() {} } } },
    sessionId: 'PERSISTED-SECRET',
    deriveTurnTokenUsage: TURN_USAGE,
    session: { id: 'PERSISTED-SECRET' },
    sessionProjections: { getProjections() { liveCalls += 1; return projectionSnapshot() } },
  })
  assert.equal(liveCalls, 1)
  assert.equal(observeCalls, 0)
  assert.equal(live.sessionProjection.source, 'live.sessionProjections')

  let disposedAfterThrow = 0
  const failingProjection = await analyzePersistedSession({
    sessionQuery: {
      ...fakeQuery,
      async observeSession() {
        return { projections: null, dispose() { disposedAfterThrow += 1; throw new Error('dispose boom') } }
      },
    },
    sessionId: 'PERSISTED-SECRET',
    deriveTurnTokenUsage: TURN_USAGE,
  })
  assert.equal(disposedAfterThrow, 1)
  assert.equal(failingProjection.sessionProjection.kind, 'native-session-projection-unknown')
  assert.equal(failingProjection.sessionProjection.reason, 'projection-unavailable')

  const failingRead = await analyzePersistedSession({
    sessionQuery: { readSession: async () => { throw new Error('read boom') } },
    sessionId: 'PERSISTED-SECRET',
    deriveTurnTokenUsage: TURN_USAGE,
  })
  assert.equal(failingRead.status, 'unknown')
  assert.equal(failingRead.reason, 'events-unavailable')
  assert.equal(failingRead.turns.length, 0)
  const noQuery = await analyzePersistedSession({ sessionId: 'X' })
  assert.equal(noQuery.status, 'unknown')
})

test('token-meter client loader resolves only the public rc.5 client export and rejects mismatches', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'r18-client-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  assert.throws(() => loadNativeTokenMeterClient(), /runtimeRoot is required/)
  const okRoot = fakeShadowPackage(path.join(root, 'ok'))
  const client = loadNativeTokenMeterClient({ runtimeRoot: okRoot })
  assert.equal(client.specifier, NATIVE_CLIENT_SPECIFIER)
  assert.equal(client.version, NATIVE_EXPECTED_VERSION)
  assert.equal(typeof client.deriveTurnTokenUsage, 'function')
  assert.equal(Object.isFrozen(client), true)
  const wrong = fakeShadowPackage(path.join(root, 'wrong'), { version: '0.3.0-rc.4' })
  assert.throws(() => loadNativeTokenMeterClient({ runtimeRoot: wrong }), /unexpected/)
  const missing = fakeShadowPackage(path.join(root, 'missing'), { client: 'module.exports = {}\n' })
  assert.throws(() => loadNativeTokenMeterClient({ runtimeRoot: missing }), /missing/)
  const broken = fakeShadowPackage(path.join(root, 'broken'), { client: 'throw new Error("SECRET_CLIENT_FAIL")\n' })
  assert.throws(() => loadNativeTokenMeterClient({ runtimeRoot: broken }), /SECRET_CLIENT_FAIL/)
})

test('life host boundary remains the sole existing producer and never enters session facts', () => {
  const boundary = lifeHostCallBoundary()
  assert.equal(Object.isFrozen(boundary), true)
  assert.equal(boundary.coverage, LIFE_HOST_COVERAGE)
  assert.equal(boundary.nativeSessionFacts, false)
  assert.equal(boundary.existingProducer, 'model-invocation-journal')
})

test('row comparison classifies equal, value, bucket-coverage and unknown asymmetries without replacing legacy', () => {
  const legacy = [
    { status: 'observed-delta', usage: { uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 110 } },
    { status: 'observed-delta', usage: { uncachedInputTokens: 90, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 100 } },
    { status: 'observed-delta', usage: { uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 5, cacheWriteTokens: 0, totalTokens: 115 } },
    { status: 'observed-delta', usage: { uncachedInputTokens: 50, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 55 } },
    { status: 'projection-incomplete', usage: null },
    { status: 'projection-unavailable-or-reset', usage: null },
  ]
  const native = [
    { kind: 'native-turn-usage', status: 'provable', usage: { uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 110 } },
    { kind: 'native-turn-usage', status: 'provable', usage: { uncachedInputTokens: 120, outputTokens: 13, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 133 } },
    { kind: 'native-turn-usage', status: 'provable', usage: { uncachedInputTokens: 100, outputTokens: 10, totalTokens: 110 } },
    { kind: 'native-turn-usage-unknown', status: 'unknown', reason: 'retry-attempt-without-usage', usage: null },
    { kind: 'native-turn-usage', status: 'provable', usage: { uncachedInputTokens: 5, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 6 } },
    { kind: 'native-turn-usage-unknown', status: 'unknown', reason: 'interrupted-turn', usage: null },
  ]
  const result = compareMeteringRows({ legacyRows: legacy, nativeRows: [...native, { kind: 'native-session-projection', status: 'provable' }] })
  assert.equal(result.kind, 'native-metering-shadow-comparison')
  assert.equal(result.legacyValuesUnchanged, true)
  assert.equal(result.counts.legacy, 6)
  assert.equal(result.counts.native, 6)
  assert.equal(result.counts.equal, 1)
  assert.equal(result.counts['value-diff'], 1)
  assert.equal(result.counts['bucket-coverage-diff'], 1)
  assert.equal(result.counts['native-unknown-legacy-reported'], 1)
  assert.equal(result.counts['legacy-unknown-native-reported'], 1)
  assert.equal(result.counts['both-unknown'], 1)
  const valueDiff = result.differences.find(item => item.classification === 'value-diff')
  assert.deepEqual(valueDiff.nativeMinusLegacy, {
    uncachedInputTokens: 30, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 33,
  })
  const coverage = result.differences.find(item => item.classification === 'bucket-coverage-diff')
  assert.equal(coverage.reason, 'native-optional-bucket-absent')
  const unmatched = compareMeteringRows({
    legacyRows: legacy.slice(0, 2),
    nativeRows: [{ ...native[0], kind: 'native-turn-usage' }],
  })
  assert.equal(unmatched.counts.matched, 1)
  assert.equal(unmatched.counts.unmatchedLegacy, 1)
})

test('shadow stays disabled by default, needs a fold function, and bounds retained rows', () => {
  const off = createNativeMeteringShadow()
  assert.equal(off.enabled, false)
  assert.equal(off.status, 'disabled')
  const scope = { account: 'A', generation: 1, connected: true, session: { id: 'S' }, agent: {}, role: 'foreground', chat: 'C' }
  assert.deepEqual(off.observe('C', scope, E(1, 'turn/start', { turn: 1 })), { recorded: false, status: 'disabled' })
  assert.deepEqual(off.snapshot(), [])
  assert.equal(off.summary(scope).status, 'disabled')
  assert.equal(off.summary(scope).samples, 0)

  const unavailable = new NativeMeteringShadow({ enabled: true })
  assert.equal(unavailable.status, 'unavailable')
  assert.equal(unavailable.observe('C', scope, E(1, 'turn/start', { turn: 1 })).recorded, false)
  assert.deepEqual(unavailable.snapshot(), [])

  const bounded = new NativeMeteringShadow({
    enabled: true, deriveTurnTokenUsage: TURN_USAGE, readProjection: () => projectionSnapshot(), maxRows: 3, maxChats: 1,
  })
  for (let turn = 1; turn <= 3; turn += 1) {
    for (const event of simpleTurn(turn, turn * 10)) assert.equal(bounded.observe('C', scope, event).recorded, true)
  }
  // Three turns × (turn row + projection row) = 6 rows, capped to the last 3.
  assert.equal(bounded.snapshot().length, 3)
  assert.equal(bounded.snapshot().at(-1).kind, 'native-session-projection')
  assert.ok(bounded.diagnostics().droppedRows >= 3)
  assert.equal(bounded.diagnostics().status, 'active')
})

test('shadow observes complete turns, captures projection separately, and keeps unknown/zero distinct', () => {
  const proj = projectionSnapshot()
  let derive = TURN_USAGE
  const shadow = new NativeMeteringShadow({
    enabled: true, deriveTurnTokenUsage: events => derive(events), readProjection: () => proj,
  })
  const session = { id: 'SESSION-SECRET', header: { version: 1, origin: 'side' } }
  const agent = { id: 'agent' }
  const scope = { account: 'ACCOUNT-SECRET', generation: 3, connected: true, session, agent, role: 'foreground', chat: 'private:CHAT' }
  assert.equal(shadow.observe('private:CHAT', scope, simpleTurn(1)[0]).status, 'turn-started')
  for (const event of simpleTurn(1).slice(1, 4)) assert.equal(shadow.observe('private:CHAT', scope, event).status, 'buffered')
  const finish = shadow.observe('private:CHAT', scope, simpleTurn(1)[4])
  assert.equal(finish.recorded, true)
  assert.equal(finish.status, 'provable')
  assert.equal(finish.row.kind, 'native-turn-usage')
  assert.equal(finish.row.turn, 1)
  assert.equal(finish.row.outcome, 'completed')
  assert.deepEqual(finish.row.routes, [{ provider: 'deepseek', model: 'chat' }])
  finish.row.usage.totalTokens = 999
  assert.equal(shadow.snapshot()[0].usage.totalTokens, 110, 'returned receipt is a clone')

  const rows = shadow.snapshot({ account: 'ACCOUNT-SECRET', generation: 3, chat: 'private:CHAT' })
  assert.equal(rows.length, 2)
  assert.equal(rows[1].kind, 'native-session-projection')
  assert.equal(rows[1].usage.uncachedInputTokens, 100)
  assert.equal(rows[1].note, 'session-cumulative-only; never a per-turn amount and never added to turn totals')
  assert.equal(shadow.snapshot({ account: 'ACCOUNT-SECRET', generation: 4, chat: 'private:CHAT' }).length, 0)
  assert.equal(shadow.snapshot({ account: 'ACCOUNT-SECRET', generation: 3, chat: 'private:OTHER' }).length, 0)

  derive = () => undefined
  for (const event of simpleTurn(2, 20, { inputTokens: 10 })) shadow.observe('private:CHAT', scope, event)
  const summary = shadow.summary({ account: 'ACCOUNT-SECRET', generation: 3, chat: 'private:CHAT' })
  assert.equal(summary.kind, 'native-metering-shadow-summary')
  assert.equal(summary.status, 'active')
  assert.equal(summary.samples, 2)
  assert.equal(summary.turns.provableTurns, 1)
  assert.equal(summary.turns.unknownTurns, 1)
  assert.equal(summary.turns.unknownReasons['invalid-or-contradictory-usage'], 1)
  assert.equal(summary.turns.provableSubtotal.totalTokens, 110)
  assert.equal(summary.turns.provableSubtotal.uncachedInputTokens, 100)
  assert.equal(summary.turns.cost, null)
  assert.equal(summary.turns.costStatus, 'price-not-provided-by-dsh')
  assert.equal(summary.byCategory.foreground.samples, 2)
  assert.equal(summary.byCategory.subagent.samples, 0)
  assert.equal(summary.sessionProjections.length, 2)
  assert.ok(summary.sessionProjections.every(row => row.kind === 'native-session-projection'))
  assert.equal(summary.cost, null)
  assert.match(summary.neverMerged, /kept separate/)

  derive = () => undefined
  for (const event of simpleTurn(3, 40)) shadow.observe('private:CHAT', scope, event)
  const allUnknown = shadow.summary({ account: 'ACCOUNT-SECRET', generation: 3, chat: 'private:OTHER' })
  assert.equal(allUnknown.samples, 0)
  assert.equal(allUnknown.turns.provableSubtotal.totalTokens, null)
  assert.doesNotMatch(JSON.stringify(shadow.snapshot()), /SESSION-SECRET|ACCOUNT-SECRET|private:CHAT/)
  assert.equal(shadow.diagnostics().activeChats, 0)
})

test('shadow scope changes, stale sequences, interrupts, removal and disposal never mix data', () => {
  const shadow = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE, readProjection: () => projectionSnapshot() })
  const session = { id: 'S1' }
  const agent = {}
  const base = { account: 'A', generation: 1, connected: true, session, agent, role: 'foreground', chat: 'C' }
  shadow.observe('C', base, E(1, 'turn/start', { turn: 1 }))
  shadow.observe('C', base, E(2, 'step/start', { turn: 1, step: 1 }))
  shadow.observe('C', base, E(3, 'assistant/message', { turn: 1, step: 1, usage: { inputTokens: 9, outputTokens: 1, totalTokens: 10 } }))
  const changed = shadow.observe('C', { ...base, generation: 2 }, E(4, 'turn/end', { turn: 1, reason: { kind: 'completed' } }))
  assert.equal(changed.recorded, true)
  assert.equal(changed.status, 'scope-changed')
  assert.equal(shadow.snapshot()[0].kind, 'native-turn-usage-unknown')
  assert.equal(shadow.snapshot()[0].reason, 'scope-changed')
  assert.equal(shadow.snapshot()[0].usage, null)
  assert.equal(shadow.observe('C', { ...base, generation: 2 }, E(5, 'turn/end', { turn: 1, reason: { kind: 'completed' } })).status, 'no-active-turn')

  for (const variant of [{ account: 'B' }, { connected: false }, { session: { id: 'S2' } }, { agent: {} }]) {
    const one = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
    one.observe('C', base, E(1, 'turn/start', { turn: 1 }))
    one.observe('C', base, E(2, 'step/start', { turn: 1, step: 1 }))
    const result = one.observe('C', { ...base, ...variant }, E(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } }))
    assert.equal(result.status, 'scope-changed')
    assert.equal(one.snapshot()[0].reason, 'scope-changed')
  }

  const sequences = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  const old = { seq: 2, type: 'turn/start', data: { turn: 1 } }
  assert.equal(sequences.observe('C', base, old).status, 'turn-started')
  assert.equal(sequences.observe('C', base, old).status, 'stale-sequence')
  assert.equal(sequences.observe('C', base, { type: 'step/start', data: { turn: 1, step: 1 } }).status, 'invalid-sequence')
  const invalidEnd = sequences.observe('C', base, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  assert.equal(invalidEnd.recorded, true)
  assert.equal(sequences.snapshot()[0].reason, 'invalid-event-sequence')
  assert.equal(sequences.observe('C', base, E(3, 'turn/start', { turn: 0 })).status, 'rejected-scope-or-sequence')
  assert.equal(sequences.observe('C', base, { seq: 4, type: 'assistant/attempt', data: { turn: 1, step: 1, stream: [] } }).status, 'no-active-turn')

  const interrupts = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  interrupts.observe('C', base, E(1, 'turn/start', { turn: 1 }))
  interrupts.observe('C', base, E(2, 'step/start', { turn: 1, step: 1 }))
  interrupts.observe('C', base, E(3, 'turn/start', { turn: 2 }))
  assert.equal(interrupts.snapshot()[0].reason, 'interrupted-turn')
  assert.equal(interrupts.snapshot()[0].turn, 1)
  const removed = interrupts.forget('C')
  assert.equal(removed.reason, 'interrupted-turn')
  assert.equal(removed.turn, 2)
  assert.equal(interrupts.observe('C', base, E(4, 'turn/end', { turn: 2, reason: { kind: 'completed' } })).status, 'no-active-turn')
  interrupts.observe('C', base, E(5, 'turn/start', { turn: 3 }))
  interrupts.dispose()
  assert.equal(interrupts.snapshot().at(-1).reason, 'interrupted-turn')
  assert.equal(interrupts.diagnostics().activeChats, 0)
  assert.equal(interrupts.observe('C', base, E(6, 'turn/start', { turn: 4 })).status, 'turn-started')
})

test('shadow isolates concurrent chats, compaction, auxiliary calls, subagents and task streams', () => {
  const shadow = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE, readProjection: () => projectionSnapshot() })
  const agentA = {}
  const agentB = {}
  const scopeA = { account: 'A', generation: 1, connected: true, session: { id: 'SA', header: { origin: 'side' } }, agent: agentA, role: 'foreground', chat: 'private:A' }
  const scopeB = { account: 'A', generation: 1, connected: true, session: { id: 'SB', header: { origin: 'subagent' } }, agent: agentB, role: 'foreground', chat: 'private:B' }
  const eventsA = simpleTurn(1, 1)
  const eventsB = simpleTurn(1, 1)
  // Interleave identical sequences across independent chats: no cross-chat stale rejection.
  for (let index = 0; index < eventsA.length; index += 1) {
    assert.equal(shadow.observe('private:A', scopeA, eventsA[index]).recorded, true)
    assert.equal(shadow.observe('private:B', scopeB, eventsB[index]).recorded, true)
  }
  for (const event of simpleTurn(2, 6)) assert.equal(shadow.observe('private:A', scopeA, event).recorded, true)
  const subagentRows = shadow.snapshot({ account: 'A', generation: 1, chat: 'private:B' })
  assert.equal(subagentRows.length, 2)
  assert.ok(subagentRows.every(row => row.category === 'subagent'))
  assert.equal(subagentRows[0].kind, 'native-turn-usage')

  shadow.observe('private:A', scopeA, {
    seq: 300, type: 'compaction/summary',
    data: { provider: 'deepseek', model: 'chat', usage: { inputTokens: 30, outputTokens: 4, totalTokens: 34 }, summary: 'SECRET_SUMMARY' },
  })
  shadow.observe('private:A', scopeA, { seq: 301, type: 'compaction/summary', data: { summary: 'SECRET_NO_USAGE' } })
  shadow.observe('private:A', scopeA, { seq: 302, type: 'compaction/summary', data: { usage: { inputTokens: -1, outputTokens: 4 }, summary: 'SECRET_BAD_USAGE' } })
  shadow.observe('private:A', scopeA, { seq: 303, type: 'session/title-llm-request', data: { prompt: 'SECRET_TITLE' } })
  shadow.observe('private:A', scopeA, { seq: 304, type: 'web/deepseek-search-llm-request', data: { query: 'SECRET_QUERY' } })
  // Unrelated event types are ignored and do not consume sequence numbers.
  assert.equal(shadow.observe('private:A', scopeA, E(305, 'tool/call', { name: 'SECRET_TOOL' })).recorded, false)

  const taskScope = { account: 'A', generation: 1, connected: true, session: { id: 'TASK-S' }, agent: { task: true }, role: 'background-task', chat: 'private:A', key: 'task:T1' }
  for (const event of simpleTurn(1, 1)) shadow.observe('task:T1', taskScope, event)
  const summary = shadow.summary({ account: 'A', generation: 1, chat: 'private:A' })
  assert.equal(summary.byCategory.foreground.provableTurns, 2)
  assert.equal(summary.byCategory.subagent.samples, 0, 'subagent session B is on another chat')
  assert.equal(summary.byCategory['background-task'].provableTurns, 1)
  assert.equal(summary.compaction.samples, 3)
  assert.equal(summary.compaction.provableTurns, 1)
  assert.equal(summary.compaction.unknownTurns, 2)
  assert.deepEqual(summary.compaction.unknownReasons, { 'compaction-usage-missing': 1, 'compaction-usage-invalid': 1 })
  assert.equal(summary.auxiliary.titleLlmRequests, 1)
  assert.equal(summary.auxiliary.webSearchLlmRequests, 1)
  assert.equal(summary.auxiliary.unknownBilling, 4)
  assert.equal(summary.samples, 3, 'turn row samples exclude compaction, auxiliary and projection rows')
  assert.doesNotMatch(JSON.stringify(shadow.snapshot()), /SECRET_SUMMARY|SECRET_NO_USAGE|SECRET_BAD_USAGE|SECRET_TITLE|SECRET_QUERY|SECRET_TOOL/)
  const summaryB = shadow.summary({ account: 'A', generation: 1, chat: 'private:B' })
  assert.equal(summaryB.byCategory.subagent.provableTurns, 1)
  assert.equal(summaryB.byCategory.subagent.unknownTurns, 0)

  const limited = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE, maxChats: 1 })
  const scope2 = { ...scopeA, chat: 'private:C' }
  assert.equal(limited.observe('private:A', scopeA, E(1, 'turn/start', { turn: 1 })).status, 'turn-started')
  assert.equal(limited.observe('private:C', scope2, E(1, 'turn/start', { turn: 1 })).status, 'active-capacity')
  assert.ok(limited.diagnostics().droppedRows >= 1)
})

test('shadow observer faults and unsafe route labels never escape or leak', () => {
  const shadow = new NativeMeteringShadow({
    enabled: true,
    deriveTurnTokenUsage: () => ({
      uncachedInputTokens: 3, outputTokens: 2, totalTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0,
      routes: [{ provider: 'bad provider with spaces', model: 'SECRET_MODEL' }],
    }),
  })
  const scope = { account: 'A', generation: 1, connected: true, session: { id: 'S' }, agent: {}, role: 'foreground', chat: 'C' }
  const hostile = { seq: 1, type: 'turn/start', data: { get turn() { throw new Error('SECRET_GETTER') } } }
  assert.deepEqual(shadow.observe('C', scope, hostile), { recorded: false, status: 'observer-error' })
  assert.equal(shadow.observe('C', scope, { seq: 2, type: 'turn/start', data: { turn: 1 } }).status, 'turn-started')
  shadow.observe('C', scope, E(3, 'step/start', { turn: 1, step: 1 }))
  shadow.observe('C', scope, E(4, 'assistant/message', {
    turn: 1, step: 1,
    usage: { inputTokens: 3, outputTokens: 2, totalTokens: 5 },
    error: 'SECRET_ERROR',
    message: { source: { provider: 'bad provider with spaces', model: 'SECRET_MODEL' }, content: [{ type: 'text', text: 'SECRET_BODY' }] },
    extra: { account: 'SECRET_ACCOUNT', path: 'SECRET_PATH' },
  }))
  shadow.observe('C', scope, E(5, 'step/end', { turn: 1, step: 1 }))
  const end = shadow.observe('C', scope, E(6, 'turn/end', { turn: 1, reason: { kind: 'error', error: { message: 'SECRET_TURN_ERROR' } } }))
  assert.equal(end.status, 'provable')
  assert.equal(end.row.outcome, 'error')
  assert.equal(end.row.routes, undefined, 'unsafe route labels are dropped, not truncated into partial routes')
  assert.doesNotMatch(JSON.stringify(shadow.snapshot()), /SECRET|bad provider|SECRET_MODEL/)
  assert.equal(shadow.observe('C', scope, null).recorded, false)
  assert.equal(shadow.observe(42, scope, E(7, 'turn/start', { turn: 2 })).recorded, false)
  const badEvent = { seq: 7, type: 'turn/start', data: { turn: 2 } }
  assert.equal(shadow.observe('C', scope, badEvent).status, 'turn-started')
})

test('bridge injects the default-off shadow as a read-only sidecar and isolates its failures', async () => {
  const ChatBridge = await loadChatBridge()
  const harness = createHarness(ChatBridge)
  const session = { id: 'BRIDGE-SESSION-SECRET', header: { origin: 'side' } }
  const chat = { chatId: 'private:10001', sessionId: session.id, agent: { session, ctx: {} } }
  harness.bridge.registry.bySession.set(session.id, 'private:10001')
  harness.bridge.registry.chats.set('private:10001', chat)

  assert.equal(harness.bridge.resolvedNativeMeteringShadow(), null)
  assert.doesNotThrow(() => harness.bridge.onSessionEvent(session, { seq: 1, type: 'session/title-llm-request', data: {} }))

  const calls = []
  const spy = {
    observe(...args) { calls.push(args); return { recorded: true } },
    forget() {},
    dispose() {},
  }
  harness.bridge.nativeMeteringShadow = spy
  harness.bridge.onSessionEvent(session, { seq: 2, type: 'session/title-llm-request', data: { prompt: 'SECRET' } })
  assert.equal(calls.length, 1)
  const [chatId, scope, event] = calls[0]
  assert.equal(chatId, 'private:10001')
  assert.equal(scope.account, 'bot-01')
  assert.equal(scope.generation, 7)
  assert.equal(scope.connected, true)
  assert.equal(scope.role, 'foreground')
  assert.equal(scope.chat, 'private:10001')
  assert.equal(scope.session, session)
  assert.equal(scope.agent, chat.agent)
  assert.equal(event.seq, 2)

  harness.bridge.nativeMeteringShadow = { observe() { throw new Error('shadow boom') } }
  assert.doesNotThrow(() => harness.bridge.onSessionEvent(session, { seq: 3, type: 'session/title-llm-request', data: {} }))

  const shadow = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  harness.bridge.nativeMeteringShadow = shadow
  harness.bridge.onSessionEvent(session, {
    seq: 4, type: 'compaction/summary',
    data: { provider: 'deepseek', model: 'chat', usage: { inputTokens: 30, outputTokens: 4, totalTokens: 34 }, summary: 'SECRET_BRIDGE_SUMMARY' },
  })
  const snapshot = shadow.snapshot({ account: 'bot-01', generation: 7, chat: 'private:10001' })
  assert.equal(snapshot.length, 1)
  assert.equal(snapshot[0].kind, 'native-compaction-usage')
  assert.equal(snapshot[0].usage.totalTokens, 34)
  assert.equal(snapshot[0].category, 'foreground')
  assert.doesNotMatch(JSON.stringify(snapshot), /SECRET|BRIDGE-SESSION/)
})

test('background task runner feeds the injected shadow without changing task.tokenUsage or receipts', async t => {
  const idle = Promise.withResolvers()
  const handle = {
    sessionId: 'task-shadow-session',
    agent: { id: 'task-agent', session: { id: 'task-shadow-session', header: {} }, ctx: {} },
    async prepare() {},
    async start() {},
    whenIdle() { return idle.promise },
    finish() { idle.resolve({ kind: 'completed' }) },
    cancel() { idle.resolve({ kind: 'cancelled' }) },
    async dispose() {},
  }
  const sent = []
  const runner = new AsyncTaskRunner({
    adminUsers: ['10001'], stateFile: '', now: () => 1800000000000, log() {},
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['synthetic-ack'] },
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 2, timeoutMs: 60000 },
    launchAgent: async () => handle,
  })
  t.after(async () => { runner.nativeMeteringShadow = null; await runner.stop().catch(() => {}) })
  const shadow = new NativeMeteringShadow({
    enabled: true, deriveTurnTokenUsage: TURN_USAGE, readProjection: () => projectionSnapshot(),
  })
  runner.nativeMeteringShadow = shadow
  runner.getShadowBinding = () => ({ account: 'bot-01', generation: 7, connected: true })
  await runner.start()
  const accepted = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 合成影子任务' })
  assert.equal(accepted.ok, true)
  const task = runner.tasks.get(accepted.taskId)
  while (runner.bySession.get(handle.sessionId) !== task.id) await new Promise(resolve => setTimeout(resolve, 0))
  for (const event of simpleTurn(1, 1)) runner.onSessionEvent(handle.sessionId, event)
  handle.finish()
  await task._done
  assert.equal(task.status, 'completed')
  assert.equal(task.tokenUsage, undefined, 'the shadow never invents or copies a task tokenUsage')
  const rows = shadow.snapshot({ account: 'bot-01', generation: 7, chat: 'private:10001' })
  assert.equal(rows.length, 2)
  assert.equal(rows[0].kind, 'native-turn-usage')
  assert.equal(rows[0].category, 'background-task')
  assert.equal(rows[0].usage.totalTokens, 110)
  assert.equal(rows[1].kind, 'native-session-projection')
  assert.equal(shadow.summary({ account: 'bot-01', generation: 7, chat: 'private:10001' }).byCategory['background-task'].provableTurns, 1)
  assert.equal(shadow.diagnostics().activeChats, 0)
  assert.equal(sent.some(item => item.text.includes('Token')), false)
})

test('old and new meters observe the same session in parallel without changing legacy values', () => {
  const session = { id: 'DUAL' }
  const agent = {}
  const scope = { account: 'A', generation: 1, connected: true, session, agent, role: 'foreground', chat: 'private:DUAL' }
  let projection = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
  const legacy = new ForegroundUsageMeter({ read: () => projection, now: () => 100 })
  const shadow = new NativeMeteringShadow({
    enabled: true, deriveTurnTokenUsage: TURN_USAGE, readProjection: () => projectionSnapshot(projection),
  })
  const events = simpleTurn(1, 1, { inputTokens: 100, outputTokens: 10, totalTokens: 110, cacheReadTokens: 0, cacheWriteTokens: 0 })
  for (const event of events) {
    if (event.type === 'turn/end') projection = { uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 }
    legacy.observe('private:DUAL', scope, event)
    shadow.observe('private:DUAL', scope, event)
  }
  const legacyRows = legacy.snapshot(scope)
  assert.equal(legacyRows.length, 1)
  assert.equal(legacyRows[0].status, 'observed-delta')
  assert.equal(legacyRows[0].coverage, 'qq-foreground-projection-delta')
  assert.deepEqual(legacyRows[0].usage, {
    uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 110,
  })
  const compare = compareMeteringRows({ legacyRows, nativeRows: shadow.snapshot(scope) })
  assert.equal(compare.counts.equal, 1)
  assert.equal(compare.legacyValuesUnchanged, true)
  assert.deepEqual(legacyRows[0].usage, {
    uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 110,
  }, 'parallel comparison never mutates legacy rows')

  // A retry-rejected native turn is still an observed projection delta in the legacy meter:
  // record the asymmetry instead of forcing one side to match the other.
  const scope2 = { ...scope, chat: 'private:DUAL2' }
  let projection2 = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
  const legacy2 = new ForegroundUsageMeter({ read: () => projection2, now: () => 100 })
  const shadow2 = new NativeMeteringShadow({
    enabled: true, deriveTurnTokenUsage: () => undefined, readProjection: () => projectionSnapshot(projection2),
  })
  for (const event of simpleTurn(1, 1, { inputTokens: 70, outputTokens: 8, totalTokens: 78, cacheReadTokens: 0, cacheWriteTokens: 0 })) {
    if (event.type === 'turn/end') projection2 = { uncachedInputTokens: 70, outputTokens: 8, cacheReadTokens: 0, cacheWriteTokens: 0 }
    legacy2.observe('private:DUAL2', scope2, event)
    shadow2.observe('private:DUAL2', scope2, event)
  }
  const legacyRows2 = legacy2.snapshot(scope2)
  const compare2 = compareMeteringRows({ legacyRows: legacyRows2, nativeRows: shadow2.snapshot(scope2) })
  assert.equal(legacyRows2[0].status, 'observed-delta')
  assert.equal(shadow2.snapshot(scope2)[0].kind, 'native-turn-usage-unknown')
  assert.equal(shadow2.snapshot(scope2)[0].reason, 'invalid-or-contradictory-usage')
  assert.equal(compare2.counts['native-unknown-legacy-reported'], 1)
  assert.equal(compare2.differences[0].classification, 'native-unknown-legacy-reported')
  assert.equal(compare2.differences[0].nativeReason, 'invalid-or-contradictory-usage')
})

test('restart drops volatile shadow state without inventing history; durable sessions stay re-readable', async () => {
  const session = { id: 'RESTART' }
  const scope = { account: 'A', generation: 1, connected: true, session, agent: {}, role: 'foreground', chat: 'private:RESTART' }
  const before = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  before.observe('private:RESTART', scope, E(1, 'turn/start', { turn: 1 }))
  before.observe('private:RESTART', scope, E(2, 'step/start', { turn: 1, step: 1 }))
  const after = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  assert.deepEqual(after.snapshot(scope), [])
  assert.equal(after.observe('private:RESTART', scope, E(3, 'turn/end', { turn: 1, reason: { kind: 'completed' } })).status, 'no-active-turn')
  assert.equal(after.diagnostics().activeChats, 0)

  const replayed = await analyzePersistedSession({
    sessionQuery: {
      async readSession(id) {
        assert.equal(id, 'RESTART')
        return { session: { id, version: 1, origin: 'side' }, inheritedEventCount: 0, events: simpleTurn() }
      },
      async observeSession() { return { projections: projectionSnapshot(), dispose() {} } },
    },
    sessionId: 'RESTART',
    deriveTurnTokenUsage: TURN_USAGE,
    role: 'foreground',
  })
  assert.equal(replayed.turns[0].kind, 'native-turn-usage')
  assert.equal(replayed.turns[0].usage.totalTokens, 110)
  assert.equal(replayed.sessionProjection.kind, 'native-session-projection')
})

const runtimeRoot = process.env.DSH_RUNTIME_ROOT || ''
let realClient = null
if (runtimeRoot !== '') {
  try { realClient = loadNativeTokenMeterClient({ runtimeRoot }) } catch { realClient = null }
}

test('rc.5 public client: real fold proves complete turns and keeps retry limitations explicit', {
  skip: realClient ? false : 'DSH_RUNTIME_ROOT not set to an installed DSH 0.3.0-rc.5 runtime',
}, () => {
  const derive = realClient.deriveTurnTokenUsage
  const simple = analyzeSessionEvents({
    header: { id: 'REAL-SIMPLE' },
    events: simpleTurn(1, 1, { inputTokens: 100, outputTokens: 10, totalTokens: 110, cacheReadTokens: 0, cacheWriteTokens: 0 }),
    deriveTurnTokenUsage: derive,
    projectionSnapshot: projectionSnapshot({ uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 }),
  })
  assert.equal(simple.turns[0].kind, 'native-turn-usage')
  assert.deepEqual(simple.turns[0].usage, {
    uncachedInputTokens: 100, outputTokens: 10, totalTokens: 110, cacheReadTokens: 0, cacheWriteTokens: 0,
  })
  assert.deepEqual(simple.turns[0].routes, [{ provider: 'deepseek', model: 'chat' }])
  assert.equal(compareSessionProjectionWithTurns(simple).equal, true)

  const streamOnly = analyzeSessionEvents({
    header: { id: 'REAL-STREAM' },
    events: simpleTurn(1, 1, undefined).map(event => event.type === 'assistant/message'
      ? {
          ...event,
          data: {
            ...event.data,
            usage: undefined,
            stream: [{ type: 'text-chunks', text: 'SECRET' }, { type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 40, outputTokens: 4, totalTokens: 44 } } }],
          },
        }
      : event),
    deriveTurnTokenUsage: derive,
  })
  assert.equal(streamOnly.turns[0].kind, 'native-turn-usage')
  assert.equal(streamOnly.turns[0].usage.totalTokens, 44)
  assert.equal(streamOnly.turns[0].usage.uncachedInputTokens, 40)

  const retryBoth = analyzeSessionEvents({
    header: { id: 'REAL-RETRY-BOTH' }, events: retryEvents(true), deriveTurnTokenUsage: derive,
    projectionSnapshot: projectionSnapshot({ uncachedInputTokens: 120, outputTokens: 13, cacheReadTokens: 0, cacheWriteTokens: 0 }),
  })
  assert.equal(retryBoth.turns[0].kind, 'native-turn-usage')
  assert.equal(retryBoth.turns[0].retries, 1)
  assert.deepEqual(retryBoth.turns[0].attempts, { withUsage: 2, withoutUsage: 0 })
  assert.deepEqual(retryBoth.turns[0].usage, {
    uncachedInputTokens: 120, outputTokens: 13, totalTokens: 133, cacheReadTokens: 0, cacheWriteTokens: 0,
  })
  assert.equal(compareSessionProjectionWithTurns(retryBoth).equal, true)

  const retryMissing = analyzeSessionEvents({
    header: { id: 'REAL-RETRY-MISSING' }, events: retryEvents(false), deriveTurnTokenUsage: derive,
    projectionSnapshot: projectionSnapshot({ uncachedInputTokens: 70, outputTokens: 8, cacheReadTokens: 0, cacheWriteTokens: 0 }),
  })
  assert.equal(retryMissing.turns[0].kind, 'native-turn-usage-unknown')
  assert.equal(retryMissing.turns[0].usage, null)
  assert.equal(retryMissing.turns[0].reason, 'retry-attempt-without-usage')
  assert.deepEqual(retryMissing.turns[0].attempts, { withUsage: 1, withoutUsage: 1 })
  assert.equal(retryMissing.sessionProjection.usage.uncachedInputTokens, 70, 'cumulative projection counts only the reported final attempt')
  const notProvable = compareSessionProjectionWithTurns(retryMissing)
  assert.equal(notProvable.comparable, false)
  assert.equal(notProvable.equal, null)
  assert.equal(notProvable.reason, 'unknown-turns-present')
  assert.equal(summarizeSessionAnalysis(retryMissing).turns.unknownTurns, 1)
  assert.equal(buildTaskSessionUsage(retryMissing).provableSubtotal.totalTokens, null)

  for (const [usage, reason] of [[null, 'assistant-without-usage'], [{ inputTokens: 5, outputTokens: 1, cacheReadTokens: 2, cacheWriteTokens: 1, totalTokens: 99 }, 'invalid-or-contradictory-usage']]) {
    const negative = analyzeSessionEvents({
      header: { id: 'REAL-NEGATIVE' },
      events: simpleTurn(1, 1, usage),
      deriveTurnTokenUsage: derive,
    })
    assert.equal(negative.turns[0].kind, 'native-turn-usage-unknown')
    assert.equal(negative.turns[0].usage, null)
    assert.equal(negative.turns[0].reason, reason)
  }
})
