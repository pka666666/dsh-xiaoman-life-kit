import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

const [root, outFile] = process.argv.slice(2)
const { ForegroundUsageMeter } = await import(pathToFileURL(path.join(root, 'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)
const { exportQqForegroundLedger } = await import(pathToFileURL(path.join(root, 'scripts/t02-qq-foreground-export.mjs')).href)
const ACCOUNT = 'synthetic-account'
const CHAT = 'private:10001'
const keys = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
const baseScope = () => {
  const session = { id: 'synthetic-session' }
  const agent = { id: 'synthetic-agent' }
  return { account: ACCOUNT, generation: 1, connected: true, session, agent }
}
const projection = (u = {}) => ({ uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, ...u })
const mk = (read, extra = {}) => new ForegroundUsageMeter({ read, dataDir: null, now: () => 1700000000000, ...extra })
const step = (meter, scope, seq, type, data) => meter.observe(CHAT, scope, { seq, type, data })
const runTurn = (meter, scope, turn, { receipt = { inputTokens: 5, outputTokens: 8, cacheReadTokens: 3, cacheWriteTokens: 1 }, delta = { uncachedInputTokens: 5, outputTokens: 8, cacheReadTokens: 3, cacheWriteTokens: 1 }, reason = 'completed', startSeq } = {}) => {
  const base = startSeq ?? (turn * 10 - 9)
  meter.observe(CHAT, scope, { seq: base, type: 'turn/start', data: { turn } })
  if (receipt !== null) meter.observe(CHAT, scope, { seq: base + 1, type: 'assistant/message', data: { turn, usage: receipt } })
  meter.observe(CHAT, scope, { seq: base + 2, type: 'turn/end', data: { turn, reason: { kind: reason } } })
}

const out = { meta: { node: process.version, platform: process.platform, osRelease: os.release() }, checks: {} }

// 1. Normal settlement, whitelist, cost/costStatus
{
  const scope = baseScope()
  let proj = projection()
  const meter = mk(() => proj)
  const chatBody = 'TOP_SECRET_USER_MESSAGE_BODY_7f4c'
  meter.observe(CHAT, scope, { seq: 1, type: 'user/message', data: { text: chatBody } })
  step(meter, scope, 10, 'turn/start', { turn: 1 })
  proj = projection({ uncachedInputTokens: 5, outputTokens: 8, cacheReadTokens: 3, cacheWriteTokens: 1 })
  step(meter, scope, 11, 'assistant/message', { turn: 1, usage: { inputTokens: 5, outputTokens: 8, cacheReadTokens: 3, cacheWriteTokens: 1 } })
  step(meter, scope, 12, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  const rows = meter.snapshot(scope)
  const row = rows[0]
  const topKeys = Object.keys(row).sort()
  const ledgerDir = null
  out.checks.normalSettlement = {
    rows: rows.length, status: row.status, outcome: row.outcome, cost: row.cost, costStatus: row.costStatus,
    usage: row.usage, topKeys, hasChatBody: JSON.stringify(rows).includes(chatBody),
    summary: meter.summary(scope), targetCostStatus: 'unknown-not-estimated',
  }
}

// 2. Unknown vs zero distinction
{
  const scope = baseScope()
  let mode = 'missing-receipt'
  let proj = projection()
  const meter = mk(() => proj)
  // missing receipt, projection has positive delta
  runTurn(meter, scope, 1, { receipt: null, delta: { uncachedInputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 } })
  // projection unavailable before/after (null)
  const meterNull = mk(() => null)
  runTurn(meterNull, scope, 2, { receipt: { inputTokens: 5 }, delta: {} })
  // positive receipt, zero projection delta => incomplete
  runTurn(meter, scope, 3, { receipt: { inputTokens: 3 }, delta: {} })
  // zero receipt, zero delta => known zero
  runTurn(meter, scope, 4, { receipt: { inputTokens: 0, outputTokens: 0 }, delta: {} })
  const rows = meter.snapshot(scope)
  out.checks.unknownVsZero = {
    statuses: rows.map(r => ({ sample: r.sample, status: r.status, usage: r.usage })),
    projectionUnavailable: meterNull.snapshot(scope).map(r => ({ status: r.status, usage: r.usage })),
    summary: meter.summary(scope),
  }
  // Export one zero row and one unknown row to confirm 0 != null
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r4-zero-'))
  const m2 = new ForegroundUsageMeter({ read: () => projection(), dataDir: path.join(tmp, 'data'), writer: 'abcabcab', now: () => 1700000000000 })
  runTurn(m2, scope, 1, { receipt: { inputTokens: 0 }, delta: {} })
  runTurn(m2, scope, 2, { receipt: null })
  const summary2 = m2.retainedSummary({ account: ACCOUNT })
  const exp = exportQqForegroundLedger({ dataDir: path.join(tmp, 'data'), account: ACCOUNT })
  out.checks.zeroExport = {
    samples: summary2.samples, observed: summary2.observed, unknown: summary2.unknown, totals: summary2.totals, cost: summary2.cost,
    exportRows: exp.rows.map(r => ({ status: r.status, totalTokens: r.usage?.totalTokens ?? null, cost: r.cost ?? null, costStatus: r.costStatus ?? null })),
    exportCostStatus: exp.costStatus,
  }
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 3. Duplicates, interrupted, forget, invalid scope, clock range
{
  const scope = baseScope()
  const meter = mk(() => projection())
  runTurn(meter, scope, 1)
  // duplicate turn/end same seq and duplicate assistant
  step(meter, scope, 12, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  step(meter, scope, 11, 'assistant/message', { turn: 1, usage: { inputTokens: 5 } })
  // full replay of seq 1..3
  step(meter, scope, 1, 'turn/start', { turn: 1 })
  step(meter, scope, 2, 'assistant/message', { turn: 1, usage: { inputTokens: 5 } })
  step(meter, scope, 3, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  const afterDup = meter.snapshot(scope).length
  // interrupted: start turn 2 then turn 3 without end
  step(meter, scope, 20, 'turn/start', { turn: 2 })
  step(meter, scope, 21, 'assistant/message', { turn: 2, usage: { inputTokens: 1 } })
  step(meter, scope, 30, 'turn/start', { turn: 3 })
  const rowsAfterInterrupt = meter.snapshot(scope)
  // forget active turn 3 -> interrupted
  step(meter, scope, 31, 'assistant/message', { turn: 3, usage: { inputTokens: 1 } })
  meter.forget(CHAT)
  const rowsAfterForget = meter.snapshot(scope)
  // generation 0 invalid -> no new row
  const badScope = { ...scope, generation: 0 }
  runTurn(meter, badScope, 4, { startSeq: 40 })
  // out-of-range clock preserves memory row, skips persistence
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r4-clock-'))
  const badClock = new ForegroundUsageMeter({ read: () => projection(), dataDir: path.join(tmp, 'data'), writer: 'abcabcab', now: () => 1e20 })
  runTurn(badClock, scope, 1)
  out.checks.lifecycle = {
    afterDuplicateReplay: afterDup,
    interruptedRows: rowsAfterInterrupt.map(r => ({ sample: r.sample, status: r.status, outcome: r.outcome })),
    afterForgetRows: rowsAfterForget.map(r => ({ sample: r.sample, status: r.status, outcome: r.outcome })),
    afterInvalidScopeRows: meter.snapshot(scope).length,
    badClockMemoryRows: badClock.snapshot(scope).map(r => ({ status: r.status, usage: r.usage })),
    badClockRetainedRows: badClock.retainedRows({ account: ACCOUNT }).length,
    badClockLedgerFileExists: fs.existsSync(path.join(tmp, 'data', 'qq-foreground-usage')),
  }
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 4. Scope change / late old-scope event interaction
{
  const a = baseScope()
  const b = { ...baseScope(), generation: 2 }
  const meter = mk(() => projection())
  step(meter, a, 1, 'turn/start', { turn: 1 })
  step(meter, a, 2, 'assistant/message', { turn: 1, usage: { inputTokens: 2 } })
  step(meter, b, 3, 'turn/start', { turn: 1 }) // finishes A as scope-changed, starts B
  const afterSwitch = meter.snapshot(a).map(r => ({ gen: r.generation, status: r.status }))
  // Late event carrying old scope A while B is active
  step(meter, a, 4, 'assistant/message', { turn: 1, usage: { inputTokens: 9 } })
  const afterLateOld = meter.snapshot(a).map(r => ({ gen: r.generation, status: r.status, outcome: r.outcome }))
  // B turn/end no longer tracked
  step(meter, b, 5, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  const afterBEnd = meter.snapshot(a).map(r => ({ gen: r.generation, status: r.status, outcome: r.outcome }))
  out.checks.lateOldScope = { afterSwitch, afterLateOld, afterBEnd }
}

// 5. compact/flat stream shape receipt handling
{
  const scope = baseScope()
  let p1 = projection()
  const meter = mk(() => p1)
  step(meter, scope, 1, 'turn/start', { turn: 1 })
  p1 = projection({ uncachedInputTokens: 7, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 })
  step(meter, scope, 2, 'assistant/message', { turn: 1, stream: [{ type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 7, outputTokens: 3 } } }] })
  step(meter, scope, 3, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  const scope2 = baseScope()
  let p2 = projection()
  const meter2 = mk(() => p2)
  step(meter2, scope2, 1, 'turn/start', { turn: 1 })
  p2 = projection({ uncachedInputTokens: 2, outputTokens: 4, cacheReadTokens: 1, cacheWriteTokens: 0 })
  step(meter2, scope2, 2, 'assistant/message', { turn: 1, stream: [{ type: 'usage', usage: { inputTokens: 2 } }] })
  step(meter2, scope2, 3, 'turn/end', { turn: 1, reason: { kind: 'completed' } })
  out.checks.receiptShapes = {
    compact: meter.snapshot(scope).map(r => ({ status: r.status, total: r.usage?.totalTokens })),
    flat: meter2.snapshot(scope2).map(r => ({ status: r.status, total: r.usage?.totalTokens })),
  }
}

// 6. Validation matrix: summary vs export consistency + retainedRows sanitization
{
  const tag = crypto.createHash('sha256').update('xiaoman-qq-foreground-v1\0' + ACCOUNT).digest('hex').slice(0, 16)
  const base = {
    at: '2026-12-31T00:00:00.000Z', accountTag: tag, generation: 1, writer: 'abcdef01', sample: 1,
    coverage: 'qq-foreground-projection-delta', status: 'observed-delta', outcome: 'completed', durationMs: 10,
    usage: { uncachedInputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4, totalTokens: 10 },
    cost: null, costStatus: 'price-and-route-unverified',
  }
  const clone = () => JSON.parse(JSON.stringify(base))
  const muts = {
    valid_base: r => r,
    extraTopSecret: r => { r.secret = 'TOPSECRET_ROW_EXTRA'; return r },
    extraUsageSecret: r => { r.usage.secret = 'TOPSECRET_USAGE_EXTRA'; return r },
    missingAt: r => { delete r.at; return r },
    badAt: r => { r.at = 'not-a-date'; return r },
    missingCost: r => { delete r.cost; return r },
    missingCostStatus: r => { delete r.costStatus; return r },
    costStatusWrong: r => { r.costStatus = 'estimated'; return r },
    costNonZero: r => { r.cost = 0.01; return r },
    durationFloat: r => { r.durationMs = 1.5; return r },
    durationNegative: r => { r.durationMs = -1; return r },
    durationNull: r => { r.durationMs = null; return r },
    totalMismatch: r => { r.usage.totalTokens = 999; return r },
    usageNegative: r => { r.usage.outputTokens = -1; r.usage.totalTokens = 7; return r },
    usageOverflow: r => { r.usage.uncachedInputTokens = Number.MAX_SAFE_INTEGER; r.usage.totalTokens = Number.MAX_SAFE_INTEGER + 1; return r },
    statusUnknown: r => { r.status = 'guessed'; return r },
    observedNoUsage: r => { delete r.usage; return r },
    nonObservedWithUsage: r => { r.status = 'usage-not-reported'; return r },
    nonObservedNullUsage: r => { r.status = 'usage-not-reported'; r.usage = null; return r },
    invalidOutcome: r => { r.outcome = 'exploded'; return r },
    outcomeFailed: r => { r.outcome = 'failed'; return r },
    sampleZero: r => { r.sample = 0; return r },
    writerBad: r => { r.writer = 'XYZ'; return r },
    generationZero: r => { r.generation = 0; return r },
    wrongTag: r => { r.accountTag = '0000000000000000'; return r },
  }
  const results = {}
  for (const [name, fn] of Object.entries(muts)) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r4-matrix-'))
    const dir = path.join(tmp, 'data', 'qq-foreground-usage')
    fs.mkdirSync(dir, { recursive: true })
    const row = fn(clone())
    fs.writeFileSync(path.join(dir, `${tag}.jsonl`), JSON.stringify(row) + '\n')
    const meter = new ForegroundUsageMeter({ read: () => null, dataDir: path.join(tmp, 'data') })
    const summary = meter.retainedSummary({ account: ACCOUNT })
    let retainedRawHasSecret = null
    try { retainedRawHasSecret = JSON.stringify(meter.retainedRows({ account: ACCOUNT })).includes('TOPSECRET') } catch {}
    let expOut
    try {
      const exp = exportQqForegroundLedger({ dataDir: path.join(tmp, 'data'), account: ACCOUNT })
      expOut = { ok: true, rows: exp.rows.length, rawHasSecret: JSON.stringify(exp).includes('TOPSECRET') }
    } catch (e) { expOut = { ok: false, error: String(e?.message || e).slice(0, 100) } }
    const summaryAccept = summary.samples === 1
    const consistent = summaryAccept === expOut.ok
    results[name] = {
      summary: { samples: summary.samples, observed: summary.observed, damaged: summary.damaged, totalsNull: summary.totals.totalTokens === null },
      retainedRawHasSecret,
      export: expOut,
      consistent,
    }
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  out.checks.validationMatrix = results
}

// 7. Summary / export on structurally unsafe ledger dir (file instead of dir, junction simulated in fs probe)
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r4-unsafe-dir-'))
  fs.writeFileSync(path.join(tmp, 'data'), 'not-a-dir')
  const ledgerAsFile = path.join(tmp, 'data2')
  fs.mkdirSync(path.join(ledgerAsFile, 'qq-foreground-usage'), { recursive: true })
  fs.rmSync(path.join(ledgerAsFile, 'qq-foreground-usage'), { recursive: true })
  fs.writeFileSync(path.join(ledgerAsFile, 'qq-foreground-usage'), 'file-instead-of-directory')
  const m = new ForegroundUsageMeter({ read: () => null, dataDir: ledgerAsFile })
  const s = m.retainedSummary({ account: ACCOUNT })
  let exp
  try { exp = { ok: true, rows: exportQqForegroundLedger({ dataDir: ledgerAsFile, account: ACCOUNT }).rows.length } }
  catch (e) { exp = { ok: false, error: String(e?.message || e).slice(0, 120) } }
  out.checks.ledgerDirIsFile = { summary: { samples: s.samples, damaged: s.damaged, integrity: s.integrity, totalsNull: s.totals.totalTokens === null }, export: exp }
  fs.rmSync(tmp, { recursive: true, force: true })
}

const text = JSON.stringify(out, null, 2) + '\n'
if (outFile) fs.writeFileSync(outFile, text)
console.log(JSON.stringify({ ok: true, wrote: outFile ? true : false, checks: Object.keys(out.checks) }, null, 2))
