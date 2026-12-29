import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { deriveTurnTokenUsage } from '@deepseek-ai/dsh-token-meter/client'

const helperPath = process.argv[2]
assert.equal(typeof helperPath, 'string')
const { createForegroundTokenUsageJournal } = await import(pathToFileURL(helperPath).href)
assert.equal(typeof deriveTurnTokenUsage, 'function')

const source = { kind: 'model', provider: 'deepseek', model: 'DeepSeek-V3.2' }
const usage = {
  inputTokens: 12,
  outputTokens: 5,
  totalTokens: 20,
  cacheReadTokens: 2,
  cacheWriteTokens: 1,
  reasoningTokens: 3,
}
const events = [
  { type: 'turn/start', data: { turn: 7 } },
  { type: 'step/start', data: { turn: 7, step: 0 } },
  {
    type: 'assistant/message',
    data: {
      turn: 7,
      step: 0,
      usage,
      message: { source, content: [{ type: 'text', text: 'must not be retained' }] },
    },
  },
  { type: 'step/end', data: { turn: 7, step: 0 } },
  { type: 'turn/end', data: { turn: 7, reason: { kind: 'stop' } } },
]
const direct = deriveTurnTokenUsage(events)
assert.deepEqual(direct, {
  uncachedInputTokens: 12,
  outputTokens: 5,
  totalTokens: 20,
  cacheReadTokens: 2,
  cacheWriteTokens: 1,
  reasoningTokens: 3,
  routes: [{ provider: 'deepseek', model: 'DeepSeek-V3.2' }],
})
assert.equal(deriveTurnTokenUsage(events.slice(0, -2)), undefined, 'incomplete lifecycle must not be disclosed')

const retryFold = deriveTurnTokenUsage([
  { type: 'turn/start', data: { turn: 8 } },
  { type: 'step/start', data: { turn: 8, step: 0 } },
  {
    type: 'assistant/attempt',
    data: {
      turn: 8,
      step: 0,
      stream: [{ type: 'chunk', time: 1, chunk: { type: 'usage', usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 } } }],
    },
  },
  { type: 'llm/retry', data: { turn: 8, step: 0 } },
  { type: 'llm/retry-started', data: { turn: 8, step: 0 } },
  {
    type: 'assistant/message',
    data: {
      turn: 8,
      step: 0,
      usage: { inputTokens: 20, outputTokens: 5, totalTokens: 25 },
      message: { source, content: [] },
    },
  },
  { type: 'step/end', data: { turn: 8, step: 0 } },
  { type: 'turn/end', data: { turn: 8, reason: { kind: 'stop' } } },
])
assert.deepEqual(retryFold, {
  uncachedInputTokens: 30,
  outputTokens: 7,
  totalTokens: 37,
}, 'failed attempt and retry must be folded into one exact turn aggregate')

const directory = mkdtempSync(join(tmpdir(), 'dsh-turn-usage-runtime-'))
try {
  const filePath = join(directory, 'usage.json')
  const session = { id: 'private-session-id-never-persisted' }
  const scope = 'a'.repeat(32)
  const journal = createForegroundTokenUsageJournal({
    filePath,
    getAccountScope: () => scope,
    deriveTurnUsage: deriveTurnTokenUsage,
    now: () => Date.UTC(2026, 11, 29, 2, 0, 0),
  })
  const seqEvents = [
    { seq: 1, type: 'turn/start', data: { turn: 7 } },
    { seq: 2, type: 'step/start', data: { turn: 7, step: 0 } },
    {
      seq: 3,
      type: 'assistant/message',
      data: {
        turn: 7,
        step: 0,
        usage,
        message: {
          source,
          content: [{ type: 'text', text: 'private response text' }],
        },
        stream: [
          { type: 'text-chunks', time0: 1, index: 0, dt: [], texts: ['private response text'] },
          { type: 'chunk', time: 2, chunk: { type: 'usage', usage } },
        ],
      },
    },
    { seq: 4, type: 'step/end', data: { turn: 7, step: 0 } },
    { seq: 5, type: 'turn/end', data: { turn: 7, reason: { kind: 'stop' } } },
  ]
  for (const event of seqEvents) journal.onSessionEvent(session, event)
  await journal.flush()
  const [row] = journal.recent(scope)
  assert.equal(row.usageStatus, 'reported')
  assert.deepEqual(row.tokenUsage, direct)
  const persisted = readFileSync(filePath, 'utf8')
  assert.equal(persisted.includes(session.id), false)
  assert.equal(persisted.includes('private response text'), false)
  await journal.stop()

  const retryPath = join(directory, 'retry-usage.json')
  const retrySession = { id: 'private-retry-session-id-never-persisted' }
  const retryJournal = createForegroundTokenUsageJournal({
    filePath: retryPath,
    getAccountScope: () => scope,
    deriveTurnUsage: deriveTurnTokenUsage,
    now: () => Date.UTC(2026, 11, 29, 2, 1, 0),
  })
  const retryEvents = [
    { type: 'turn/start', data: { turn: 8 } },
    { type: 'step/start', data: { turn: 8, step: 0 } },
    {
      type: 'assistant/attempt',
      data: {
        turn: 8,
        step: 0,
        stream: [{ type: 'chunk', time: 1, chunk: { type: 'usage', usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 } } }],
      },
    },
    { type: 'llm/retry', data: { turn: 8, step: 0 } },
    { type: 'llm/retry-started', data: { turn: 8, step: 0 } },
    {
      type: 'assistant/message',
      data: {
        turn: 8,
        step: 0,
        usage: { inputTokens: 20, outputTokens: 5, totalTokens: 25 },
        message: { source, content: [] },
      },
    },
    { type: 'step/end', data: { turn: 8, step: 0 } },
    { type: 'turn/end', data: { turn: 8, reason: { kind: 'stop' } } },
  ]
  for (const [index, event] of retryEvents.entries())
    retryJournal.onSessionEvent(retrySession, { ...event, seq: index + 1 })
  await retryJournal.flush()
  assert.deepEqual(retryJournal.recent(scope)[0].tokenUsage, retryFold)
  assert.equal(readFileSync(retryPath, 'utf8').includes(retrySession.id), false)
  await retryJournal.stop()
} finally {
  rmSync(directory, { recursive: true, force: true })
}

console.log('[dsh-api-runtime] public client import, native turn fold and QQ journal integration passed')
