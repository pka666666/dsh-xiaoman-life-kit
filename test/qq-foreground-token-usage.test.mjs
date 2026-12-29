import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createForegroundTokenUsageJournal } from '../overlay/dsh-onebot-qq/lib/foreground-token-usage.js'

const NOW = Date.UTC(2026, 11, 29, 2, 0, 0)
const scopeA = 'a'.repeat(32)
const scopeB = 'b'.repeat(32)
const baseline = Object.freeze({
  uncachedInputTokens: 100,
  outputTokens: 40,
  cacheReadTokens: 20,
  cacheWriteTokens: 5,
})
const copy = value => ({ ...value })
const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'qq-foreground-usage-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const end = (seq, kind = 'stop') => ({
  seq, type: 'turn/end', data: { reason: { kind } },
})
const start = seq => ({ seq, type: 'turn/start', data: {} })
const usageEvent = (seq, type = 'assistant/attempt') => ({
  seq, type, data: { usage: { inputTokens: 1, outputTokens: 1 } },
})

test('QQ foreground turn records only the monotonic delta of its exact Session projection', async t => {
  const dir = temp(t)
  const filePath = join(dir, 'qq-foreground-token-usage.json')
  let current = copy(baseline)
  let now = NOW
  const session = { id: 'private-session-secret-10001' }
  const journal = createForegroundTokenUsageJournal({
    filePath, getAccountScope: () => scopeA, readSessionUsage: () => current, now: () => now,
  })
  await journal.load()
  assert.equal(journal.onSessionEvent(session, start(1)), true)
  journal.onSessionEvent(session, usageEvent(2))
  current = {
    uncachedInputTokens: 127, outputTokens: 49,
    cacheReadTokens: 26, cacheWriteTokens: 8,
  }
  now += 1200
  assert.equal(journal.onSessionEvent(session, end(3)), true)
  // Duplicate terminal delivery has no active turn and cannot create a second row.
  assert.equal(journal.onSessionEvent(session, end(3)), false)
  await journal.flush()

  const [row] = journal.recent()
  assert.equal(row.usageStatus, 'reported')
  assert.equal(row.result, 'completed')
  assert.equal(row.granularity, 'turn-aggregate-from-session-projection')
  assert.equal(row.usageSource, 'dsh-session-tokenUsage-projection')
  assert.equal(row.cacheBucketSemantics, 'projection-normalized')
  assert.deepEqual(row.tokenUsage, {
    uncachedInputTokens: 27, outputTokens: 9, cacheReadTokens: 6, cacheWriteTokens: 3, totalTokens: 45,
  })
  const summary = journal.dailySummary('2026-12-29')
  assert.equal(summary.turns, 1)
  assert.equal(summary.reported, 1)
  assert.equal(summary.coverage, 1)
  assert.equal(summary.reportedUsageTotals.totalTokens, 45)
})

test('retries and multiple steps are retained as one turn aggregate, never mislabeled as provider attempts', async t => {
  const session = { id: 'session-retry-secret' }
  let current = copy(baseline)
  const journal = createForegroundTokenUsageJournal({
    getAccountScope: () => scopeA, readSessionUsage: () => current, now: () => NOW,
  })
  journal.onSessionEvent(session, start(1))
  journal.onSessionEvent(session, usageEvent(2, 'assistant/attempt'))
  // DSH's projection has already folded a first attempt, retry and second step.
  current = {
    uncachedInputTokens: 180, outputTokens: 72,
    cacheReadTokens: 34, cacheWriteTokens: 9,
  }
  journal.onSessionEvent(session, usageEvent(3, 'assistant/message'))
  journal.onSessionEvent(session, end(4))
  await journal.flush()
  const row = journal.recent()[0]
  assert.equal(row.granularity, 'turn-aggregate-from-session-projection')
  assert.deepEqual(row.tokenUsage, {
    uncachedInputTokens: 80, outputTokens: 32, cacheReadTokens: 14, cacheWriteTokens: 4, totalTokens: 130,
  })
  assert.equal(JSON.stringify(row).includes('providerAttemptId'), false)
})

test('missing usage, unavailable baseline, unavailable end projection and reset remain unknown', async t => {
  const session = { id: 'session-unknown-secret' }
  let current = copy(baseline)
  const journal = createForegroundTokenUsageJournal({
    getAccountScope: () => scopeA, readSessionUsage: () => current, now: () => NOW,
  })

  journal.onSessionEvent(session, start(1))
  // A projection snapshot alone is not evidence that this turn reported usage.
  current = { ...current }
  journal.onSessionEvent(session, end(2))
  await journal.flush()
  assert.equal(journal.recent()[0].usageStatus, 'not-reported')

  let available = false
  const missingBaseline = createForegroundTokenUsageJournal({
    getAccountScope: () => scopeA,
    readSessionUsage: () => available ? current : null,
    now: () => NOW,
  })
  missingBaseline.onSessionEvent(session, start(3))
  available = true
  current = { ...baseline, uncachedInputTokens: 110 }
  missingBaseline.onSessionEvent(session, usageEvent(4))
  missingBaseline.onSessionEvent(session, end(5))
  await missingBaseline.flush()
  assert.equal(missingBaseline.recent()[0].usageStatus, 'baseline-unavailable')

  let endSnapshot = null
  const missingEnd = createForegroundTokenUsageJournal({
    getAccountScope: () => scopeA, readSessionUsage: () => endSnapshot, now: () => NOW,
  })
  endSnapshot = copy(baseline)
  missingEnd.onSessionEvent(session, start(6))
  missingEnd.onSessionEvent(session, usageEvent(7))
  endSnapshot = null
  missingEnd.onSessionEvent(session, end(8))
  await missingEnd.flush()
  assert.equal(missingEnd.recent()[0].usageStatus, 'projection-unavailable')

  let reset = copy(baseline)
  const resetJournal = createForegroundTokenUsageJournal({
    getAccountScope: () => scopeA, readSessionUsage: () => reset, now: () => NOW,
  })
  resetJournal.onSessionEvent(session, start(9))
  resetJournal.onSessionEvent(session, usageEvent(10))
  reset = { uncachedInputTokens: 2, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }
  resetJournal.onSessionEvent(session, end(11))
  await resetJournal.flush()
  assert.equal(resetJournal.recent()[0].usageStatus, 'counter-reset')
  assert.equal(Object.hasOwn(resetJournal.recent()[0], 'tokenUsage'), false)
})

test('account generation change and Session sequence reset cannot attribute stale usage to the new scope', async () => {
  const session = { id: 'same-session-id-secret' }
  let scope = scopeA
  let current = copy(baseline)
  const journal = createForegroundTokenUsageJournal({
    getAccountScope: () => scope, readSessionUsage: () => current, now: () => NOW,
  })
  journal.onSessionEvent(session, start(10))
  journal.onSessionEvent(session, usageEvent(11))
  scope = scopeB
  current = { uncachedInputTokens: 999, outputTokens: 999, cacheReadTokens: 999, cacheWriteTokens: 999 }
  journal.onSessionEvent(session, end(12))
  await journal.flush()
  const row = journal.recent(scopeA)[0]
  assert.equal(row.accountScope, scopeA)
  assert.equal(row.usageStatus, 'scope-changed')
  assert.equal(Object.hasOwn(row, 'tokenUsage'), false)

  // A new Session ID has an independent sequence and projection baseline.
  const next = { id: 'new-session-secret' }
  journal.onSessionEvent(next, start(1))
  assert.equal(journal.onSessionEvent(next, start(1)), false, 'duplicate event sequence is ignored')
})

test('journal is bounded, contains no platform/session identifiers, and flushes interrupted turns on stop', async t => {
  const dir = temp(t)
  const filePath = join(dir, 'qq-foreground-token-usage.json')
  let current = copy(baseline)
  let now = NOW
  const journal = createForegroundTokenUsageJournal({
    filePath, maxRows: 10, getAccountScope: () => scopeA, readSessionUsage: () => current, now: () => now,
  })
  await journal.load()
  for (let i = 0; i < 12; i++) {
    const session = { id: 'qq-private-uid-secret-' + i }
    journal.onSessionEvent(session, start(i * 3 + 1))
    journal.onSessionEvent(session, usageEvent(i * 3 + 2))
    current = {
      uncachedInputTokens: current.uncachedInputTokens + 1,
      outputTokens: current.outputTokens + 1,
      cacheReadTokens: current.cacheReadTokens,
      cacheWriteTokens: current.cacheWriteTokens,
    }
    journal.onSessionEvent(session, end(i * 3 + 3, i === 0 ? 'error' : 'stop'))
    now += 1000
  }
  const active = { id: 'still-running-session-secret' }
  journal.onSessionEvent(active, start(100))
  await journal.stop()

  const rows = journal.recent()
  assert.equal(rows.length, 10)
  assert.equal(rows.at(-1).usageStatus, 'interrupted-by-next-turn')
  assert.equal(rows.some(row => row.result === 'failed'), false, 'old failed row was pruned by bounded retention')
  const raw = readFileSync(filePath, 'utf8')
  for (const secret of ['qq-private-uid-secret', 'still-running-session-secret', 'private-session-secret', 'same-session-id-secret'])
    assert.equal(raw.includes(secret), false)
  assert.doesNotMatch(raw, /prompt|reply|chatId|ownerId|providerAttemptId|accessToken/i)
  assert.equal(JSON.parse(raw).rows.length, 10)
})
