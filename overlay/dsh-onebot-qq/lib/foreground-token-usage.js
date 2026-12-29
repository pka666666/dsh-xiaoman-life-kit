import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

const STATUSES = new Set([
  'reported',
  'not-reported',
  'deriver-unavailable',
  'incomplete-lifecycle',
  'scope-changed',
  'turn-too-large',
  'interrupted-by-next-turn',
])
const RESULTS = new Set(['completed', 'failed', 'cancelled', 'blocked', 'unknown'])
const DEFAULT_MAX_ROWS = 2000
const DEFAULT_RETENTION_DAYS = 30
const DEFAULT_MAX_EVENTS_PER_TURN = 4000
const OPAQUE_ID = /^[a-f0-9-]{16,64}$/i
const SAFE_ROUTE_PART = /^[A-Za-z0-9._:/+-]{1,64}$/

function safeCount(value) {
  return Number.isSafeInteger(value) && value >= 0
}

function safeRoutes(value) {
  if (!Array.isArray(value) || value.length === 0 || value.length > 8) return undefined
  const routes = []
  const seen = new Set()
  for (const route of value) {
    if (!route || typeof route.provider !== 'string' || typeof route.model !== 'string' ||
        !SAFE_ROUTE_PART.test(route.provider) || !SAFE_ROUTE_PART.test(route.model)) return undefined
    const key = route.provider + '\0' + route.model
    if (seen.has(key)) continue
    seen.add(key)
    routes.push({ provider: route.provider, model: route.model })
  }
  return routes.length ? routes : undefined
}

function safeTokenUsage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const required = ['uncachedInputTokens', 'outputTokens', 'totalTokens']
  if (!required.every(key => safeCount(value[key]))) return null
  let knownPrompt = value.uncachedInputTokens
  for (const key of ['cacheReadTokens', 'cacheWriteTokens']) {
    if (value[key] !== undefined) {
      if (!safeCount(value[key])) return null
      knownPrompt += value[key]
      if (!Number.isSafeInteger(knownPrompt)) return null
    }
  }
  const minimumTotal = knownPrompt + value.outputTokens
  if (!Number.isSafeInteger(minimumTotal) || value.totalTokens < minimumTotal) return null
  if (value.cacheReadTokens !== undefined && value.cacheWriteTokens !== undefined && value.totalTokens !== minimumTotal) return null
  if (value.reasoningTokens !== undefined && !safeCount(value.reasoningTokens)) return null
  if (value.reasoningTokens !== undefined && value.reasoningTokens > value.outputTokens) return null
  return {
    uncachedInputTokens: value.uncachedInputTokens,
    outputTokens: value.outputTokens,
    totalTokens: value.totalTokens,
    ...(value.cacheReadTokens === undefined ? {} : { cacheReadTokens: value.cacheReadTokens }),
    ...(value.cacheWriteTokens === undefined ? {} : { cacheWriteTokens: value.cacheWriteTokens }),
    ...(value.reasoningTokens === undefined ? {} : { reasoningTokens: value.reasoningTokens }),
    ...(safeRoutes(value.routes) === undefined ? {} : { routes: safeRoutes(value.routes) }),
  }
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
  if (!row || typeof row !== 'object' || row.schemaVersion !== 2) return null
  if (!safeCount(row.recordedAt) || !safeCount(row.startedAt)) return null
  if (row.accountScope !== null && (typeof row.accountScope !== 'string' || !OPAQUE_ID.test(row.accountScope))) return null
  if (!OPAQUE_ID.test(String(row.sessionScope ?? '')) || !OPAQUE_ID.test(String(row.turnScope ?? ''))) return null
  if (!STATUSES.has(row.usageStatus) || !RESULTS.has(row.result)) return null
  const tokenUsage = row.usageStatus === 'reported' ? safeTokenUsage(row.tokenUsage) : null
  if (row.usageStatus === 'reported' && tokenUsage === null) return null
  return {
    schemaVersion: 2,
    recordedAt: row.recordedAt,
    startedAt: row.startedAt,
    accountScope: row.accountScope,
    sessionScope: row.sessionScope,
    turnScope: row.turnScope,
    granularity: 'provider-attempts-aggregated-per-turn',
    usageSource: 'dsh-token-meter/client:deriveTurnTokenUsage',
    usageStatus: row.usageStatus,
    result: row.result,
    ...(tokenUsage ? { tokenUsage } : {}),
  }
}

function projectUsage(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const projected = {}
  for (const key of ['inputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']) {
    if (value[key] !== undefined) projected[key] = value[key]
  }
  return projected
}

function hasUsageChunk(stream) {
  return Array.isArray(stream) && stream.some(record => record?.type === 'chunk' && record.chunk?.type === 'usage')
}

function usageChunks(stream) {
  if (!Array.isArray(stream)) return undefined
  const matches = stream.filter(record =>
    record?.type === 'chunk' && record.chunk?.type === 'usage' &&
    Number.isSafeInteger(record.time) && record.time >= 0)
  if (!matches.length) return undefined
  const record = matches[matches.length - 1]
  return [{
    type: 'chunk',
    time: record.time,
    chunk: { type: 'usage', usage: projectUsage(record.chunk.usage) },
  }]
}

function validCoordinate(value) {
  return Number.isSafeInteger(value) && value >= 0
}

/**
 * Keep only lifecycle coordinates and provider usage evidence. Assistant text,
 * tool arguments/results, user content and message IDs never enter this buffer.
 */
function projectTurnEvent(event) {
  if (!event || typeof event.type !== 'string') return null
  const data = event.data ?? {}
  if (event.type === 'turn/start' || event.type === 'turn/end') {
    if (!validCoordinate(data.turn)) return null
    return { type: event.type, data: { turn: data.turn } }
  }
  if (event.type === 'step/start' || event.type === 'step/end' ||
      event.type === 'llm/retry' || event.type === 'llm/retry-started') {
    if (!validCoordinate(data.turn) || !validCoordinate(data.step)) return null
    return { type: event.type, data: { turn: data.turn, step: data.step } }
  }
  if (event.type === 'assistant/attempt') {
    if (!validCoordinate(data.turn) || !validCoordinate(data.step)) return null
    const stream = usageChunks(data.stream)
    return {
      type: event.type,
      data: { turn: data.turn, step: data.step, ...(stream ? { stream } : {}) },
    }
  }
  if (event.type === 'assistant/message') {
    if (!validCoordinate(data.turn) || !validCoordinate(data.step)) return null
    const stream = usageChunks(data.stream)
    const source = data.message?.source ?? {}
    return {
      type: event.type,
      data: {
        turn: data.turn,
        step: data.step,
        ...(data.usage === undefined ? {} : { usage: projectUsage(data.usage) }),
        ...(stream ? { stream } : {}),
        message: {
          source: {
            kind: 'model',
            provider: typeof source.provider === 'string' ? source.provider : '',
            model: typeof source.model === 'string' ? source.model : '',
          },
        },
      },
    }
  }
  return null
}

/**
 * Bounded, privacy-safe QQ foreground usage journal.
 *
 * The public DSH client fold derives exact whole-turn usage from durable
 * attempt lifecycle events. This journal never estimates or reconstructs
 * provider usage from cumulative counters.
 */
export function createForegroundTokenUsageJournal({
  filePath = '',
  getAccountScope = () => null,
  deriveTurnUsage,
  now = () => Date.now(),
  maxRows = DEFAULT_MAX_ROWS,
  retentionDays = DEFAULT_RETENTION_DAYS,
  maxEventsPerTurn = DEFAULT_MAX_EVENTS_PER_TURN,
  log = () => {},
} = {}) {
  const limit = Number.isSafeInteger(maxRows) ? Math.max(10, Math.min(10000, maxRows)) : DEFAULT_MAX_ROWS
  const retentionMs = (Number.isSafeInteger(retentionDays) ? Math.max(1, Math.min(365, retentionDays)) : DEFAULT_RETENTION_DAYS) * 24 * 60 * 60_000
  const eventLimit = Number.isSafeInteger(maxEventsPerTurn) ? Math.max(100, Math.min(20000, maxEventsPerTurn)) : DEFAULT_MAX_EVENTS_PER_TURN
  let rows = []
  let loaded = false
  let loadPromise
  let workChain = Promise.resolve()
  let deriverPromise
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

  async function resolveDeriver() {
    if (typeof deriveTurnUsage === 'function') return deriveTurnUsage
    if (!deriverPromise) {
      deriverPromise = import('@deepseek-ai/dsh-token-meter/client')
        .then(module => typeof module.deriveTurnTokenUsage === 'function' ? module.deriveTurnTokenUsage : null)
        .catch(() => null)
    }
    return deriverPromise
  }

  async function load() {
    if (loaded) return
    if (loadPromise) return loadPromise
    loadPromise = (async () => {
      if (filePath) {
        try {
          const raw = await readFile(filePath, 'utf8')
          const parsed = JSON.parse(raw)
          if (parsed?.schemaVersion === 2 && Array.isArray(parsed.rows)) {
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
      await writeFile(temporary, JSON.stringify({ schemaVersion: 2, rows }), { encoding: 'utf8', mode: 0o600 })
      await rename(temporary, filePath)
    } catch {
      try {
        const { unlink } = await import('node:fs/promises')
        await unlink(temporary)
      } catch { /* best effort temporary cleanup */ }
      try { log('warn', 'QQ 前台用量记录落盘失败') } catch { /* observer isolation */ }
    }
  }

  function enqueue(makeRow) {
    if (stopped) return workChain
    const operation = workChain.then(async () => {
      const candidate = await makeRow()
      const safe = cleanRow(candidate)
      if (!safe) return false
      await load()
      rows.push(safe)
      const cutoff = Math.max(0, Number(now()) - retentionMs)
      rows = rows.filter(row => row.recordedAt >= cutoff).slice(-limit)
      await persistNow()
      return true
    })
    workChain = operation.catch(() => {
      try { log('warn', 'QQ 前台用量记录写入队列失败') } catch { /* observer isolation */ }
      return false
    })
    return workChain
  }

  function makeRow(turn, usageStatus, result, tokenUsage) {
    return cleanRow({
      schemaVersion: 2,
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
    enqueue(() => makeRow(turn, status, result, null))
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
      const projected = projectTurnEvent(event)
      active.set(sessionId, {
        startedAt: Math.max(0, Math.trunc(Number(now()) || 0)),
        accountScope: currentScope(),
        sessionScope,
        turnScope: randomUUID(),
        events: projected ? [projected] : [],
        usageSeen: false,
        tooLarge: false,
      })
      return true
    }

    const turn = active.get(sessionId)
    if (!turn) return false
    const projected = projectTurnEvent(event)
    if (projected) {
      if (turn.events.length >= eventLimit) turn.tooLarge = true
      else if (!turn.tooLarge) turn.events.push(projected)
    }
    if (event.type === 'assistant/attempt' || event.type === 'assistant/message') {
      const data = event.data ?? {}
      if (data.usage !== undefined || hasUsageChunk(data.stream)) turn.usageSeen = true
    }
    if (event.type !== 'turn/end') return projected !== null

    active.delete(sessionId)
    const result = normalizeResult(event.data?.reason)
    const endScope = currentScope()
    enqueue(async () => {
      let status
      let tokenUsage
      if (!turn.accountScope || !endScope || endScope !== turn.accountScope) {
        status = 'scope-changed'
      } else if (!turn.usageSeen) {
        status = 'not-reported'
      } else if (turn.tooLarge) {
        status = 'turn-too-large'
      } else {
        const derive = await resolveDeriver()
        if (!derive) {
          status = 'deriver-unavailable'
        } else {
          try {
            tokenUsage = safeTokenUsage(derive(turn.events))
          } catch {
            tokenUsage = null
          }
          status = tokenUsage ? 'reported' : 'incomplete-lifecycle'
        }
      }
      return makeRow(turn, status, result, tokenUsage)
    })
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
    return rows.filter(row => row.accountScope === accountScope).map(row => ({
      ...row,
      ...(row.tokenUsage ? {
        tokenUsage: {
          ...row.tokenUsage,
          ...(row.tokenUsage.routes ? { routes: row.tokenUsage.routes.map(route => ({ ...route })) } : {}),
        },
      } : {}),
    }))
  }

  function dailySummary(day = new Date(Number(now()) || Date.now()).toISOString().slice(0, 10), accountScope = currentScope()) {
    const selected = rows.filter(row => row.accountScope === accountScope && new Date(row.recordedAt).toISOString().slice(0, 10) === day)
    const reported = selected.filter(row => row.usageStatus === 'reported' && row.tokenUsage)
    const totals = {}
    for (const key of ['uncachedInputTokens', 'outputTokens', 'totalTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']) {
      let sum = 0
      let valid = reported.length > 0 && reported.every(row => safeCount(row.tokenUsage[key]))
      if (valid) {
        for (const row of reported) {
          sum += row.tokenUsage[key]
          if (!Number.isSafeInteger(sum)) { valid = false; break }
        }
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
      granularity: 'provider-attempts-aggregated-per-turn',
      usageSource: 'dsh-token-meter/client:deriveTurnTokenUsage',
    }
  }

  async function flush() {
    await load()
    await workChain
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
