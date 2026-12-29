import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const COUNTERS = Object.freeze([
  'uncachedInputTokens',
  'outputTokens',
  'cacheReadTokens',
  'cacheWriteTokens',
])
const STATUSES = new Set([
  'reported',
  'not-reported',
  'baseline-unavailable',
  'projection-unavailable',
  'counter-reset',
  'scope-changed',
  'interrupted-by-next-turn',
])
const RESULTS = new Set(['completed', 'failed', 'cancelled', 'blocked', 'unknown'])
const DEFAULT_MAX_ROWS = 2000
const DEFAULT_RETENTION_DAYS = 30
const OPAQUE_ID = /^[a-f0-9-]{16,64}$/i

function safeCounters(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const result = {}
  for (const key of COUNTERS) {
    const number = value[key]
    if (!Number.isSafeInteger(number) || number < 0) return null
    result[key] = number
  }
  return result
}

function totalOf(value) {
  let total = 0
  for (const key of COUNTERS) {
    total += value[key]
    if (!Number.isSafeInteger(total)) return null
  }
  return total
}

function normalizeResult(reason) {
  const kind = reason?.kind
  if (kind === 'error') return 'failed'
  if (kind === 'cancelled' || kind === 'cancel') return 'cancelled'
  if (kind === 'blocked') return 'blocked'
  if (kind === 'stop' || kind === 'completed' || kind === 'complete') return 'completed'
  return 'unknown'
}

function cleanRow(row) {
  if (!row || typeof row !== 'object' || row.schemaVersion !== 1) return null
  if (!Number.isSafeInteger(row.recordedAt) || row.recordedAt < 0 ||
      !Number.isSafeInteger(row.startedAt) || row.startedAt < 0) return null
  if (row.accountScope !== null && (typeof row.accountScope !== 'string' || !OPAQUE_ID.test(row.accountScope))) return null
  if (!OPAQUE_ID.test(String(row.sessionScope ?? '')) || !OPAQUE_ID.test(String(row.turnScope ?? ''))) return null
  if (!STATUSES.has(row.usageStatus) || !RESULTS.has(row.result)) return null
  const tokenUsage = row.usageStatus === 'reported' ? safeCounters(row.tokenUsage) : null
  if (row.usageStatus === 'reported' && tokenUsage === null) return null
  return {
    schemaVersion: 1,
    recordedAt: row.recordedAt,
    startedAt: row.startedAt,
    accountScope: row.accountScope,
    sessionScope: row.sessionScope,
    turnScope: row.turnScope,
    granularity: 'turn-aggregate-from-session-projection',
    usageSource: 'dsh-session-tokenUsage-projection',
    cacheBucketSemantics: 'projection-normalized',
    usageStatus: row.usageStatus,
    result: row.result,
    ...(tokenUsage ? { tokenUsage: { ...tokenUsage, totalTokens: totalOf(tokenUsage) } } : {}),
  }
}

/**
 * Bounded, privacy-safe QQ foreground usage journal.
 *
 * It deliberately records a per-turn delta of DSH's cumulative Session
 * projection, not provider attempts. The projection normalizes absent cache
 * buckets to zero, so rows label those buckets as projection-normalized.
 */
export function createForegroundTokenUsageJournal({
  filePath = '',
  getAccountScope = () => null,
  readSessionUsage = () => null,
  now = () => Date.now(),
  maxRows = DEFAULT_MAX_ROWS,
  retentionDays = DEFAULT_RETENTION_DAYS,
  log = () => {},
} = {}) {
  const limit = Number.isSafeInteger(maxRows) ? Math.max(10, Math.min(10000, maxRows)) : DEFAULT_MAX_ROWS
  const retentionMs = (Number.isSafeInteger(retentionDays) ? Math.max(1, Math.min(365, retentionDays)) : DEFAULT_RETENTION_DAYS) * 24 * 60 * 60_000
  let rows = []
  let loaded = false
  let loadPromise
  let pendingAppend = Promise.resolve()
  const active = new Map()
  const sessionScopes = new Map()
  const lastSeq = new Map()
  let stopped = false

  function currentScope() {
    try {
      const value = getAccountScope()
      return typeof value === 'string' && OPAQUE_ID.test(value) ? value : null
    } catch {
      return null
    }
  }

  function readSnapshot(session) {
    try {
      return safeCounters(readSessionUsage(session))
    } catch {
      return null
    }
  }

  async function load() {
    if (loaded) return
    if (loadPromise) return loadPromise
    loadPromise = (async () => {
      if (filePath) {
        try {
          const raw = await readFile(filePath, 'utf8')
          const parsed = JSON.parse(raw)
          if (parsed?.schemaVersion === 1 && Array.isArray(parsed.rows)) {
            const cutoff = Math.max(0, Number(now()) - retentionMs)
            rows = parsed.rows.map(cleanRow).filter(row => row && row.recordedAt >= cutoff).slice(-limit)
          }
        } catch (error) {
          if (error?.code !== 'ENOENT') {
            try { log('warn', 'QQ 前台用量记录读取失败，旧记录未参与汇总') } catch { /* observer isolation */ }
          }
        }
      }
      loaded = true
    })()
    return loadPromise
  }

  async function persistNow() {
    if (!filePath) return
    const directory = dirname(filePath)
    await mkdir(directory, { recursive: true })
    const temporary = filePath + '.' + randomUUID() + '.tmp'
    try {
      await writeFile(temporary, JSON.stringify({ schemaVersion: 1, rows }), { encoding: 'utf8', mode: 0o600 })
      await rename(temporary, filePath)
    } catch {
      try {
        const { unlink } = await import('node:fs/promises')
        await unlink(temporary)
      } catch { /* best effort temporary cleanup */ }
      try { log('warn', 'QQ 前台用量记录落盘失败') } catch { /* observer isolation */ }
    }
  }

  function append(row) {
    const safe = cleanRow(row)
    if (!safe || stopped) return Promise.resolve(false)
    const operation = pendingAppend.then(async () => {
      await load()
      rows.push(safe)
      const cutoff = Math.max(0, Number(now()) - retentionMs)
      rows = rows.filter(row => row.recordedAt >= cutoff).slice(-limit)
      await persistNow()
      return true
    })
    pendingAppend = operation.catch(() => {
      try { log('warn', 'QQ 前台用量记录写入队列失败') } catch { /* observer isolation */ }
      return false
    })
    return pendingAppend
  }

  function makeRow(turn, usageStatus, result, tokenUsage) {
    return cleanRow({
      schemaVersion: 1,
      recordedAt: Math.max(0, Math.trunc(Number(now()) || 0)),
      startedAt: turn.startedAt,
      accountScope: turn.accountScope,
      sessionScope: turn.sessionScope,
      turnScope: turn.turnScope,
      usageStatus,
      result,
      tokenUsage,
    })
  }

  function finishUnknown(turn, status, result = 'unknown') {
    const row = makeRow(turn, status, result, null)
    if (row) void append(row)
  }

  function onSessionEvent(session, event) {
    if (stopped || !session || typeof session.id !== 'string' || session.id === '' || !event || typeof event.type !== 'string') return false
    const sessionId = session.id
    if (Number.isSafeInteger(event.seq) && event.seq >= 0) {
      const previous = lastSeq.get(sessionId)
      if (previous !== undefined && event.seq <= previous) return false
      lastSeq.set(sessionId, event.seq)
    }

    if (event.type === 'turn/start') {
      const previous = active.get(sessionId)
      if (previous) finishUnknown(previous, 'interrupted-by-next-turn', 'unknown')
      let sessionScope = sessionScopes.get(sessionId)
      if (!sessionScope) {
        sessionScope = randomUUID()
        sessionScopes.set(sessionId, sessionScope)
      }
      active.set(sessionId, {
        startedAt: Math.max(0, Math.trunc(Number(now()) || 0)),
        accountScope: currentScope(),
        sessionScope,
        turnScope: randomUUID(),
        baseline: readSnapshot(session),
        usageSeen: false,
      })
      return true
    }

    const turn = active.get(sessionId)
    if (!turn) return false
    if (event.type === 'assistant/attempt' || event.type === 'assistant/message') {
      const data = event.data ?? {}
      if (data.usage !== undefined || (Array.isArray(data.stream) && data.stream.some(chunk => chunk?.type === 'usage')))
        turn.usageSeen = true
      return true
    }
    if (event.type !== 'turn/end') return false

    active.delete(sessionId)
    const result = normalizeResult(event.data?.reason)
    const endScope = currentScope()
    if (!turn.accountScope || !endScope || endScope !== turn.accountScope) {
      finishUnknown(turn, 'scope-changed', result)
      return true
    }
    if (!turn.usageSeen) {
      finishUnknown(turn, 'not-reported', result)
      return true
    }
    if (!turn.baseline) {
      finishUnknown(turn, 'baseline-unavailable', result)
      return true
    }
    const ending = readSnapshot(session)
    if (!ending) {
      finishUnknown(turn, 'projection-unavailable', result)
      return true
    }
    const delta = {}
    for (const key of COUNTERS) {
      if (ending[key] < turn.baseline[key]) {
        finishUnknown(turn, 'counter-reset', result)
        return true
      }
      delta[key] = ending[key] - turn.baseline[key]
    }
    const row = makeRow(turn, 'reported', result, delta)
    if (row) void append(row)
    return true
  }

  function forgetSession(sessionId) {
    const id = String(sessionId ?? '')
    if (!id) return
    const turn = active.get(id)
    if (turn) {
      active.delete(id)
      finishUnknown(turn, 'interrupted-by-next-turn', 'unknown')
    }
    sessionScopes.delete(id)
    lastSeq.delete(id)
  }

  function recent(accountScope = currentScope()) {
    return rows.filter(row => row.accountScope === accountScope).map(row => ({ ...row, ...(row.tokenUsage ? { tokenUsage: { ...row.tokenUsage } } : {}) }))
  }

  function dailySummary(day = new Date(Number(now()) || Date.now()).toISOString().slice(0, 10), accountScope = currentScope()) {
    const selected = rows.filter(row => row.accountScope === accountScope && new Date(row.recordedAt).toISOString().slice(0, 10) === day)
    const reported = selected.filter(row => row.usageStatus === 'reported' && row.tokenUsage)
    const totals = {}
    for (const key of [...COUNTERS, 'totalTokens']) {
      let sum = 0
      let valid = reported.length > 0
      for (const row of reported) {
        const value = row.tokenUsage[key]
        if (!Number.isSafeInteger(value) || value < 0 || !Number.isSafeInteger(sum + value)) { valid = false; break }
        sum += value
      }
      totals[key] = valid ? sum : null
    }
    const statuses = {}
    for (const row of selected) statuses[row.usageStatus] = (statuses[row.usageStatus] || 0) + 1
    return {
      day,
      turns: selected.length,
      reported: reported.length,
      missing: selected.length - reported.length,
      coverage: selected.length ? reported.length / selected.length : null,
      reportedUsageTotals: totals,
      statuses,
      granularity: 'turn-aggregate-from-session-projection',
      cacheBucketSemantics: 'projection-normalized',
    }
  }

  async function flush() {
    await load()
    await pendingAppend
  }

  async function stop() {
    for (const [sessionId, turn] of active) {
      active.delete(sessionId)
      finishUnknown(turn, 'interrupted-by-next-turn', 'unknown')
    }
    await flush()
    stopped = true
  }

  return Object.freeze({ load, onSessionEvent, forgetSession, recent, dailySummary, flush, stop })
}
