// R22-D02-DSH-METERING-C: sequence observation vs metering filter, real gaps,
// replay/out-of-order, scope/generation isolation, subagent privacy regressions.
import test from 'node:test'
import assert from 'node:assert/strict'
import { NativeMeteringShadow } from '../overlay/dsh-onebot-qq/lib/native-metering-shadow.js'
import { createHarness, loadChatBridge } from './helpers/ab-acceptance-harness.mjs'

const E = (seq, type, data = {}) => ({ seq, type, data })
const TURN_USAGE = () => ({
  uncachedInputTokens: 100, outputTokens: 10, totalTokens: 110,
  cacheReadTokens: 0, cacheWriteTokens: 0,
  routes: [{ provider: 'deepseek', model: 'chat' }],
})
const usage = { inputTokens: 50, outputTokens: 5, totalTokens: 55 }
const assistant = (seq, turn = 1) => E(seq, 'assistant/message', {
  turn, step: 1, usage,
  message: { source: { provider: 'deepseek', model: 'chat' }, content: [{ type: 'text', text: 'SECRET_TEXT' }] },
})
const turn = (base, turnNo = 1) => [
  E(base, 'turn/start', { turn: turnNo }),
  E(base + 1, 'step/start', { turn: turnNo, step: 1 }),
  assistant(base + 2, turnNo),
  E(base + 3, 'step/end', { turn: turnNo, step: 1 }),
  E(base + 4, 'turn/end', { turn: turnNo, reason: { kind: 'completed' } }),
]
const normalEvents = base => [
  E(base, 'user/message', { id: 'u', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'SECRET_TEXT' }] }),
  E(base + 1, 'tool/call', { callId: 'c1', name: 'read', arguments: 'SECRET_ARGS' }),
  E(base + 2, 'tool/result', { callId: 'c1', message: { id: 'tr', role: 'tool', content: [] } }),
]
function scope({
  account = 'bot-01', generation = 1, sessionId = 'PARENT-SESSION-SECRET',
  chat = 'private:100001', key, role = 'foreground', agent = null,
} = {}) {
  return {
    account, generation, connected: true,
    session: { id: sessionId, header: { id: sessionId } },
    agent: agent ?? {}, role, chat, ...(key ? { key } : {}),
  }
}
const readScope = (extra = {}) => ({ account: 'bot-01', generation: 1, chat: 'private:100001', ...extra })

test('R22 N1: normal non-metering events advance the trusted sequence boundary without adding rows, tokens, cost or rounds', () => {
  const shadow = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  const sc = scope()
  // Fully contiguous realistic log: user/message -> turn 1 -> tool call/result -> user/message -> turn 2.
  const events = [
    E(0, 'user/message', { id: 'u1', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] }),
    ...turn(1, 1),
    E(6, 'tool/call', { callId: 'c1', name: 'read' }),
    E(7, 'tool/result', { callId: 'c1', message: { id: 't1', role: 'tool', content: [] } }),
    E(8, 'user/message', { id: 'u2', role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'again' }] }),
    ...turn(9, 2),
  ]
  const results = events.map(event => shadow.observe(sc.chat, sc, event))
  for (const [index, event] of events.entries()) {
    if (['user/message', 'tool/call', 'tool/result'].includes(event.type)) {
      assert.equal(results[index].recorded, false, event.type + ' must not record a metered row')
    }
  }
  const summary = shadow.summary(readScope())
  const diagnostics = shadow.diagnostics()
  assert.equal(summary.samples, 2)
  assert.equal(summary.turns.provableSubtotal.totalTokens, 220)
  assert.equal(summary.turns.cost, null)
  assert.equal(summary.turns.costStatus, 'price-not-provided-by-dsh')
  assert.equal(summary.auxiliary.titleLlmRequests, 0)
  assert.equal(summary.auxiliary.webSearchLlmRequests, 0)
  assert.equal(summary.auxiliary.unknownBilling, 0)
  assert.equal(diagnostics.sequenceGaps, 0)
  assert.equal(diagnostics.lastSequenceGap, null)
  assert.equal(diagnostics.rejectedEvents, 0)
  assert.equal(diagnostics.retainedRows, 4, 'two turn rows plus two cumulative projection rows only')
  assert.equal(diagnostics.retainedAuxiliary, 0)
  const serialized = JSON.stringify({ summary, diagnostics, snapshot: shadow.snapshot(readScope()) })
  assert.doesNotMatch(serialized, /PARENT-SESSION-SECRET|private:100001|u1|u2/)
  assert.doesNotMatch(serialized, /SECRET/)
})

test('R22 N1/N2: real gaps are counted with safe hashed stream references and unconfirmable active turns stay unknown', () => {
  // A gap between complete turns is a real numeric gap, but both turns remain individually provable.
  const between = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  const sc = scope()
  for (const event of [...turn(0, 1), E(6, 'user/message', { id: 'u' }), ...turn(7, 2)]) between.observe(sc.chat, sc, event)
  const betweenDiag = between.diagnostics()
  assert.equal(betweenDiag.sequenceGaps, 1)
  assert.deepEqual({ ...betweenDiag.lastSequenceGap, streamKey: undefined }, { streamKey: undefined, fromSeq: 4, toSeq: 6, missing: 1 })
  assert.match(betweenDiag.lastSequenceGap.streamKey, /^[0-9a-f]{12}$/)
  assert.equal(JSON.stringify(betweenDiag).includes('private:100001'), false)
  assert.equal(JSON.stringify(betweenDiag).includes('PARENT-SESSION-SECRET'), false)
  const betweenSummary = between.summary(readScope())
  assert.equal(betweenSummary.samples, 2)
  assert.equal(betweenSummary.turns.provableSubtotal.totalTokens, 220)

  // A gap while a turn is open means completeness cannot be confirmed: unknown, usage null, never provable.
  const inside = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  for (const event of [
    E(0, 'turn/start', { turn: 1 }),
    E(1, 'step/start', { turn: 1, step: 1 }),
    E(3, 'assistant/message', { turn: 1, step: 1, usage, message: { source: { provider: 'deepseek', model: 'chat' } } }),
    E(4, 'step/end', { turn: 1, step: 1 }),
    E(5, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]) inside.observe(sc.chat, sc, event)
  const insideRows = inside.snapshot(readScope())
  const unknownTurn = insideRows.find(row => row.kind === 'native-turn-usage-unknown')
  assert.ok(unknownTurn, 'gap inside the active turn must produce an unknown turn row')
  assert.equal(unknownTurn.status, 'unknown')
  assert.equal(unknownTurn.usage, null)
  assert.equal(unknownTurn.reason, 'invalid-event-sequence')
  assert.equal(inside.summary(readScope()).turns.provableTurns, 0)
  assert.equal(inside.summary(readScope()).turns.provableSubtotal.totalTokens, null)
  assert.equal(inside.diagnostics().sequenceGaps, 1)
  assert.equal(JSON.stringify(inside.diagnostics()).includes('private:100001'), false)

  // A missing normal event (tool/call) inside an open turn is also a real gap and cannot be presumed benign.
  const missingNormal = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  for (const event of [
    E(0, 'turn/start', { turn: 1 }),
    E(1, 'step/start', { turn: 1, step: 1 }),
    E(3, 'tool/call', { callId: 'c', name: 'read' }),
    E(4, 'assistant/message', { turn: 1, step: 1, usage, message: { source: { provider: 'deepseek', model: 'chat' } } }),
    E(5, 'step/end', { turn: 1, step: 1 }),
    E(6, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]) missingNormal.observe(sc.chat, sc, event)
  assert.equal(missingNormal.diagnostics().sequenceGaps, 1)
  const missingRow = missingNormal.snapshot(readScope())[0]
  assert.equal(missingRow.status, 'unknown')
  assert.equal(missingRow.reason, 'invalid-event-sequence')
  assert.equal(missingRow.usage, null)
})

test('R22: replay, duplicates and out-of-order events never add gaps, rows or tokens', () => {
  const shadow = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  const sc = scope()
  const events = [...normalEvents(0), ...turn(3, 1)]
  for (const event of events) shadow.observe(sc.chat, sc, event)
  const before = { diag: shadow.diagnostics(), rows: shadow.snapshot(readScope()).length, total: shadow.summary(readScope()).turns.provableSubtotal.totalTokens }
  // Replay the whole contiguous log, duplicate normal/relevant events and inject reordered older ones.
  for (const event of events) assert.equal(shadow.observe(sc.chat, sc, event).status, 'stale-sequence')
  assert.equal(shadow.observe(sc.chat, sc, E(7, 'tool/call', { name: 'late' })).status, 'stale-sequence')
  assert.equal(shadow.observe(sc.chat, sc, E(3, 'user/message', { id: 'late' })).status, 'stale-sequence')
  const after = { diag: shadow.diagnostics(), rows: shadow.snapshot(readScope()).length, total: shadow.summary(readScope()).turns.provableSubtotal.totalTokens }
  assert.deepEqual(after, before)
  assert.equal(after.diag.sequenceGaps, 0)
  assert.equal(after.diag.lastSequenceGap, null)
  assert.equal(after.rows, 2)
  assert.equal(after.total, 110)

  // Duplicate/out-of-order while a turn is active is ignored rather than poisoning the active turn.
  const active = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  for (const event of normalEvents(0)) active.observe(sc.chat, sc, event)
  active.observe(sc.chat, sc, E(3, 'turn/start', { turn: 1 }))
  active.observe(sc.chat, sc, E(4, 'step/start', { turn: 1, step: 1 }))
  assert.equal(active.observe(sc.chat, sc, E(3, 'turn/start', { turn: 1 })).status, 'stale-sequence')
  assert.equal(active.observe(sc.chat, sc, E(1, 'tool/call', { name: 'late' })).status, 'stale-sequence')
  active.observe(sc.chat, sc, assistant(5, 1))
  active.observe(sc.chat, sc, E(6, 'step/end', { turn: 1, step: 1 }))
  active.observe(sc.chat, sc, E(7, 'turn/end', { turn: 1, reason: { kind: 'completed' } }))
  assert.equal(active.diagnostics().sequenceGaps, 0)
  assert.equal(active.snapshot(readScope())[0].status, 'provable')
})

test('R22: accounts and generations keep separate sequence boundaries and stale generation/replay cannot leak in', () => {
  const shadow = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  const scA = scope({ account: 'account-A', sessionId: 'SESSION-A' })
  const scB = scope({ account: 'account-B', sessionId: 'SESSION-B' })
  for (const event of [...turn(0, 1), ...turn(5, 2)]) shadow.observe(scA.chat, scA, event)
  // Same chat/stream key on another account starts at seq 0 independently: no cross-account gap or stale rejection.
  for (const event of turn(0, 1)) shadow.observe(scB.chat, scB, event)
  assert.equal(shadow.diagnostics().sequenceGaps, 0)
  assert.equal(shadow.diagnostics().lastSequenceGap, null)
  assert.equal(shadow.summary({ account: 'account-A', generation: 1 }).samples, 2)
  assert.equal(shadow.summary({ account: 'account-A', generation: 1 }).turns.provableSubtotal.totalTokens, 220)
  assert.equal(shadow.summary({ account: 'account-B', generation: 1 }).samples, 1)
  assert.equal(shadow.summary({ account: 'account-B', generation: 1 }).turns.provableSubtotal.totalTokens, 110)
  assert.equal(shadow.snapshot({ account: 'account-A', generation: 1, chat: 'private:B' }).length, 0)

  const gen1 = scope({ generation: 1, sessionId: 'GEN-S' })
  const gen2 = scope({ generation: 2, sessionId: 'GEN-S' })
  for (const event of turn(0, 1)) shadow.observe(gen1.chat, gen1, event)
  // New generation resets sequence observation independently (seq 0..4 is not a gap against gen1 seq 4).
  for (const event of turn(0, 1)) shadow.observe(gen2.chat, gen2, event)
  assert.equal(shadow.diagnostics().sequenceGaps, 0)
  const rejectedBefore = shadow.diagnostics().rejectedEvents
  const stale = shadow.observe(gen1.chat, gen1, E(5, 'turn/start', { turn: 2 }))
  assert.equal(stale.recorded, false)
  assert.equal(stale.status, 'stale-generation')
  assert.equal(shadow.diagnostics().rejectedEvents, rejectedBefore + 1)
  assert.equal(shadow.diagnostics().sequenceGaps, 0)
  const gen1Summary = shadow.summary({ account: 'bot-01', generation: 1 })
  const gen2Summary = shadow.summary({ account: 'bot-01', generation: 2 })
  assert.equal(gen1Summary.samples, 1)
  assert.equal(gen2Summary.samples, 1)
  // A stale-generation normal event must not advance or contaminate current bounds either.
  assert.equal(shadow.observe(gen1.chat, gen1, E(6, 'tool/call', { name: 'late' })).status, 'stale-generation')
  assert.equal(shadow.diagnostics().sequenceGaps, 0)
})

test('R22 N2: subagent stream isolates parent/child sequence bounds and never exposes raw ids in diagnostics or rows', async () => {
  const ChatBridge = await loadChatBridge()
  const harness = createHarness(ChatBridge)
  const shadow = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  harness.bridge.nativeMeteringShadow = shadow
  const parentSession = { id: 'PARENT-RAW-ID-SECRET', header: { origin: 'side' } }
  const parentChatId = 'private:10001'
  harness.bridge.registry.bySession.set(parentSession.id, parentChatId)
  harness.bridge.registry.chats.set(parentChatId, {
    chatId: parentChatId, sessionId: parentSession.id,
    agent: { session: parentSession, status: 'idle', ctx: {} },
  })
  // Parent normal event followed by a complete parent turn: contiguous, no false gap.
  const parentScope = {
    account: 'bot-01', generation: 7, connected: true, session: parentSession,
    agent: harness.bridge.registry.chats.get(parentChatId).agent, role: 'foreground', chat: parentChatId,
  }
  for (const event of [E(0, 'tool/call', { callId: 'pc', name: 'read' }), ...turn(1, 1)]) shadow.observe(parentChatId, parentScope, event)
  const childId = 'SUBAGENT-RAW-ID-SECRET'
  const childSession = { id: childId, header: { id: childId, origin: 'subagent', delegationDepth: 1, parentSession: parentSession.id } }
  assert.equal(harness.bridge.bySession.get(childId), undefined)
  // Child normal event + turn start at seq 0..; then a real gap before a second turn.
  for (const event of [
    E(0, 'tool/call', { callId: 'cc', name: 'read' }),
    ...turn(1, 1),
    E(7, 'turn/start', { turn: 2 }),
  ]) harness.bridge.onSessionEvent(childSession, event)
  const scope = { account: 'bot-01', generation: 7, chat: parentChatId }
  const summary = shadow.summary(scope)
  assert.equal(summary.samples, 1, 'parent summary excludes child turn')
  assert.equal(summary.turns.provableSubtotal.totalTokens, 110)
  assert.equal(summary.subagent.samples, 1)
  assert.equal(summary.subagent.provableSubtotal.totalTokens, 110)
  const diagnostics = shadow.diagnostics()
  assert.equal(diagnostics.sequenceGaps, 1)
  assert.equal(diagnostics.lastSequenceGap.fromSeq, 5)
  assert.equal(diagnostics.lastSequenceGap.toSeq, 7)
  assert.match(diagnostics.lastSequenceGap.streamKey, /^[0-9a-f]{12}$/)
  const serialized = JSON.stringify({
    diagnostics,
    snapshot: shadow.snapshot(scope),
    summary,
  })
  assert.doesNotMatch(serialized, new RegExp(childId))
  assert.doesNotMatch(serialized, new RegExp(parentSession.id))
  assert.doesNotMatch(serialized, /private:10001|subagent:/)
  // Parent-child attribution remains hashed and separate.
  const childRow = shadow.snapshot(scope).find(row => row.category === 'subagent' && row.kind === 'native-turn-usage')
  const parentRow = shadow.snapshot(scope).find(row => row.category === 'foreground' && row.kind === 'native-turn-usage')
  assert.ok(childRow && parentRow)
  assert.equal(childRow.parentSessionRef, parentRow.sessionRef)
})

test('R22: forget/dispose release observed sequence bounds so a removed stream cannot generate cross-lifecycle gaps', () => {
  const shadow = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: TURN_USAGE })
  const sc = scope()
  for (const event of turn(0, 1)) shadow.observe(sc.chat, sc, event)
  shadow.forget(sc.chat)
  // After forget, a fresh stream starting at a far higher seq must not inherit the old boundary.
  for (const event of turn(500, 2)) shadow.observe(sc.chat, sc, event)
  assert.equal(shadow.diagnostics().sequenceGaps, 0)
  assert.equal(shadow.diagnostics().lastSequenceGap, null)
  shadow.dispose()
  assert.equal(shadow.diagnostics().activeChats, 0)
  assert.equal(shadow.diagnostics().sequenceGaps, 0)
})
