import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createForegroundTokenUsageJournal } from '../overlay/dsh-onebot-qq/lib/foreground-token-usage.js'

const NOW = Date.UTC(2026, 11, 29, 2, 0, 0)
const scopeA = 'a'.repeat(32)
const scopeB = 'b'.repeat(32)
const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'qq-foreground-usage-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const ev = (seq, type, data = {}) => ({ seq, type, data })
const start = (seq, turn = 1) => ev(seq, 'turn/start', { turn })
const stepStart = (seq, turn = 1, step = 0) => ev(seq, 'step/start', { turn, step })
const stepEnd = (seq, turn = 1, step = 0) => ev(seq, 'step/end', { turn, step })
const end = (seq, turn = 1, kind = 'stop') => ev(seq, 'turn/end', { turn, reason: { kind } })
const usage = (inputTokens, outputTokens, extra = {}) => ({ inputTokens, outputTokens, totalTokens: inputTokens + outputTokens, ...extra })
const assistantMessage = (seq, {
  turn = 1, step = 0, provider = 'deepseek', model = 'DeepSeek-V3.2',
  usage: usageValue = usage(10, 4), text = 'private assistant response',
} = {}) => ev(seq, 'assistant/message', {
  turn, step,
  ...(usageValue === undefined ? {} : { usage: usageValue }),
  message: {
    source: { provider, model },
    content: [{ type: 'text', text }],
  },
  stream: [
    { type: 'text-chunks', time0: seq, index: 0, dt: [], texts: [text] },
    { type: 'chunk', time: seq, chunk: { type: 'usage', usage: usageValue ?? usage(10, 4) } },
  ],
})

test('QQ foreground records exact DSH per-turn usage and strips all conversation content', async t => {
  const dir = temp(t)
  const filePath = join(dir, 'qq-foreground-token-usage.json')
  const session = { id: 'private-session-secret-10001' }
  let now = NOW
  let observedEvents
  const journal = createForegroundTokenUsageJournal({
    filePath, getAccountScope: () => scopeA, now: () => now,
    deriveTurnUsage: events => {
      observedEvents = events
      return {
        uncachedInputTokens: 27,
        outputTokens: 9,
        totalTokens: 45,
        cacheReadTokens: 6,
        cacheWriteTokens: 3,
        reasoningTokens: 4,
        routes: [{ provider: 'deepseek', model: 'DeepSeek-V3.2' }],
      }
    },
  })
  await journal.load()
  journal.onSessionEvent(session, start(1))
  journal.onSessionEvent(session, ev(2, 'user/message', { text: 'private user prompt' }))
  journal.onSessionEvent(session, ev(3, 'tool/call', { arguments: 'private tool arguments' }))
  journal.onSessionEvent(session, stepStart(4))
  journal.onSessionEvent(session, assistantMessage(5, { text: 'private assistant response' }))
  journal.onSessionEvent(session, stepEnd(6))
  now += 1200
  journal.onSessionEvent(session, end(7))
  await journal.flush()
  // Duplicate terminal delivery cannot create a second row.
  assert.equal(journal.onSessionEvent(session, end(7)), false)

  assert.deepEqual(observedEvents.map(event => event.type), [
    'turn/start', 'step/start', 'assistant/message', 'step/end', 'turn/end',
  ])
  const assistant = observedEvents.find(event => event.type === 'assistant/message')
  assert.equal(assistant.data.message.content, undefined)
  assert.equal(assistant.data.stream.some(chunk => chunk.type === 'text'), false)
  assert.equal(assistant.data.stream[0].type, 'chunk')
  assert.equal(assistant.data.stream[0].chunk.type, 'usage')
  assert.deepEqual(assistant.data.message.source, { kind: 'model', provider: 'deepseek', model: 'DeepSeek-V3.2' })

  const [row] = journal.recent()
  assert.equal(row.usageStatus, 'reported')
  assert.equal(row.result, 'completed')
  assert.equal(row.granularity, 'provider-attempts-aggregated-per-turn')
  assert.equal(row.usageSource, 'dsh-token-meter/client:deriveTurnTokenUsage')
  assert.deepEqual(row.tokenUsage, {
    uncachedInputTokens: 27, outputTokens: 9, totalTokens: 45,
    cacheReadTokens: 6, cacheWriteTokens: 3, reasoningTokens: 4,
    routes: [{ provider: 'deepseek', model: 'DeepSeek-V3.2' }],
  })
  const summary = journal.dailySummary('2026-12-29')
  assert.equal(summary.turns, 1)
  assert.equal(summary.reported, 1)
  assert.equal(summary.coverage, 1)
  assert.equal(summary.reportedUsageTotals.totalTokens, 45)
  assert.equal(summary.reportedUsageTotals.reasoningTokens, 4)

  const raw = readFileSync(filePath, 'utf8')
  for (const secret of ['private-session-secret', 'private user prompt', 'private tool arguments', 'private assistant response'])
    assert.equal(raw.includes(secret), false)
  assert.doesNotMatch(raw, /chatId|ownerId|accessToken|providerAttemptId/i)
})

test('retry and multi-step lifecycle events are passed intact to DSH fold as one turn', async () => {
  const session = { id: 'retry-session-secret' }
  let observed
  const journal = createForegroundTokenUsageJournal({
    getAccountScope: () => scopeA,
    deriveTurnUsage: events => {
      observed = events
      return {
        uncachedInputTokens: 80, outputTokens: 32, totalTokens: 130,
        cacheReadTokens: 14, cacheWriteTokens: 4,
        routes: [
          { provider: 'deepseek', model: 'DeepSeek-V3.2' },
          { provider: 'deepseek', model: 'DeepSeek-R1' },
        ],
      }
    },
    now: () => NOW,
  })
  journal.onSessionEvent(session, start(1))
  journal.onSessionEvent(session, stepStart(2, 1, 0))
  journal.onSessionEvent(session, ev(3, 'assistant/attempt', {
    turn: 1, step: 0,
    stream: [
      { type: 'text-chunks', time0: 3, index: 0, dt: [], texts: ['hidden retry text'] },
      { type: 'chunk', time: 4, chunk: { type: 'usage', usage: usage(30, 8) } },
    ],
  }))
  journal.onSessionEvent(session, ev(4, 'llm/retry', { turn: 1, step: 0 }))
  journal.onSessionEvent(session, ev(5, 'llm/retry-started', { turn: 1, step: 0 }))
  journal.onSessionEvent(session, assistantMessage(6, { step: 0, model: 'DeepSeek-V3.2' }))
  journal.onSessionEvent(session, stepEnd(7, 1, 0))
  journal.onSessionEvent(session, stepStart(8, 1, 1))
  journal.onSessionEvent(session, assistantMessage(9, { step: 1, model: 'DeepSeek-R1' }))
  journal.onSessionEvent(session, stepEnd(10, 1, 1))
  journal.onSessionEvent(session, end(11))
  await journal.flush()

  assert.deepEqual(observed.map(event => event.type), [
    'turn/start', 'step/start', 'assistant/attempt', 'llm/retry',
    'llm/retry-started', 'assistant/message', 'step/end',
    'step/start', 'assistant/message', 'step/end', 'turn/end',
  ])
  assert.equal(observed[2].data.stream.some(record => record.type === 'text-chunks'), false)
  assert.equal(observed[2].data.stream[0].chunk.type, 'usage')
  assert.equal(journal.recent()[0].tokenUsage.totalTokens, 130)
  assert.equal(journal.recent()[0].tokenUsage.routes.length, 2)
})

test('no usage, incomplete lifecycle and account-scope changes remain explicit unknowns', async () => {
  const session = { id: 'unknown-session-secret' }
  const journal = createForegroundTokenUsageJournal({
    getAccountScope: () => scopeA,
    deriveTurnUsage: () => undefined,
    now: () => NOW,
  })
  journal.onSessionEvent(session, start(1))
  journal.onSessionEvent(session, stepStart(2))
  journal.onSessionEvent(session, ev(3, 'assistant/message', {
    turn: 1, step: 0,
    message: { source: { provider: 'deepseek', model: 'DeepSeek-V3.2' } },
    stream: [{ type: 'text-chunks', time0: 3, index: 0, dt: [], texts: ['no usage reported'] }],
  }))
  journal.onSessionEvent(session, stepEnd(4))
  journal.onSessionEvent(session, end(5))
  await journal.flush()
  assert.equal(journal.recent()[0].usageStatus, 'not-reported')

  const incomplete = createForegroundTokenUsageJournal({
    getAccountScope: () => scopeA,
    deriveTurnUsage: () => undefined,
    now: () => NOW,
  })
  incomplete.onSessionEvent(session, start(6))
  incomplete.onSessionEvent(session, stepStart(7))
  incomplete.onSessionEvent(session, assistantMessage(8))
  incomplete.onSessionEvent(session, end(9)) // missing step/end
  await incomplete.flush()
  assert.equal(incomplete.recent()[0].usageStatus, 'incomplete-lifecycle')

  let scope = scopeA
  const changed = createForegroundTokenUsageJournal({
    getAccountScope: () => scope,
    deriveTurnUsage: () => ({ uncachedInputTokens: 10, outputTokens: 4, totalTokens: 14 }),
    now: () => NOW,
  })
  changed.onSessionEvent(session, start(10))
  changed.onSessionEvent(session, stepStart(11))
  changed.onSessionEvent(session, assistantMessage(12))
  changed.onSessionEvent(session, stepEnd(13))
  scope = scopeB
  changed.onSessionEvent(session, end(14))
  await changed.flush()
  assert.equal(changed.recent(scopeA)[0].usageStatus, 'scope-changed')
  assert.equal(Object.hasOwn(changed.recent(scopeA)[0], 'tokenUsage'), false)
})

test('duplicate sequences, bounded retention, account isolation and shutdown flush are safe', async t => {
  const dir = temp(t)
  const filePath = join(dir, 'qq-foreground-token-usage.json')
  let now = NOW
  const journal = createForegroundTokenUsageJournal({
    filePath, maxRows: 10, getAccountScope: () => scopeA,
    deriveTurnUsage: () => ({ uncachedInputTokens: 1, outputTokens: 1, totalTokens: 2 }),
    now: () => now,
  })
  await journal.load()
  for (let i = 0; i < 12; i++) {
    const session = { id: 'qq-private-uid-secret-' + i }
    const base = i * 5
    journal.onSessionEvent(session, start(base + 1))
    journal.onSessionEvent(session, stepStart(base + 2))
    journal.onSessionEvent(session, assistantMessage(base + 3))
    journal.onSessionEvent(session, stepEnd(base + 4))
    journal.onSessionEvent(session, end(base + 5, 1, i === 0 ? 'error' : 'stop'))
    now += 1000
  }
  const duplicate = { id: 'duplicate-session-secret' }
  journal.onSessionEvent(duplicate, start(100))
  assert.equal(journal.onSessionEvent(duplicate, start(100)), false)

  const active = { id: 'still-running-session-secret' }
  journal.onSessionEvent(active, start(101))
  await journal.stop()

  const rows = journal.recent()
  assert.equal(rows.length, 10)
  assert.equal(rows.at(-1).usageStatus, 'interrupted-by-next-turn')
  assert.equal(rows.some(row => row.result === 'failed'), false, 'old failed row was pruned by bounded retention')
  const raw = readFileSync(filePath, 'utf8')
  for (const secret of ['qq-private-uid-secret', 'still-running-session-secret', 'duplicate-session-secret'])
    assert.equal(raw.includes(secret), false)
  assert.doesNotMatch(raw, /prompt|reply|chatId|ownerId|accessToken|tool arguments/i)
  assert.equal(JSON.parse(raw).rows.length, 10)
})
