// R4-V02-RUNTIME independent core probe (synthetic only; no real account/chat/data).
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync } from 'node:fs'
import { tmpdir, release } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const [rootArg, outArg] = process.argv.slice(2)
if (!rootArg || !outArg) throw Error('usage: node probe-core.mjs <candidate-worktree> <out.json>')
const root = resolve(rootArg)
const { ForegroundUsageMeter } = await import(pathToFileURL(join(root, 'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)
const { exportQqForegroundLedger } = await import(pathToFileURL(join(root, 'scripts/t02-qq-foreground-export.mjs')).href)
const { parseDocument, compareMeasurements, aggregateRows } = await import(pathToFileURL(join(root, 'scripts/t02-metering-compare.mjs')).href)

const ACCOUNT = 'SIM_ACCOUNT_SECRET_XYZ', CHAT = 'private:SIM_CHAT_SECRET', SESSION = { id: 'SIM_SESSION_SECRET' }, AGENT = { id: 'SIM_AGENT_SECRET' }
const tag = createHash('sha256').update('xiaoman-qq-foreground-v1\0' + ACCOUNT).digest('hex').slice(0, 16)
const P = (i = 0, o = 0, r = 0, w = 0) => ({ uncachedInputTokens: i, outputTokens: o, cacheReadTokens: r, cacheWriteTokens: w })
const results = { meta: { node: process.version, platform: process.platform, osRelease: release(), candidate: null, files: {} }, checks: {}, defects: {} }
const sha256 = p => createHash('sha256').update(readFileSync(p)).digest('hex')
for (const rel of ['overlay/dsh-onebot-qq/lib/foreground-usage.js', 'overlay/dsh-onebot-qq/lib/bridge.js', 'scripts/t02-qq-foreground-export.mjs', 'scripts/t02-metering-compare.mjs', 'scripts/t02-retained-snapshot.mjs', 'scripts/verify-t02-token-projection-host.mjs'])
  results.meta.files[rel] = sha256(join(root, rel))

function harness(dir, { writer = 'aaaa1111', maxFileBytes, start = 1000, gen = 1, account = ACCOUNT } = {}) {
  let value = P(100, 20, 10, 5), clock = start
  const scope = { account, generation: gen, connected: true, session: SESSION, agent: AGENT }
  const meter = new ForegroundUsageMeter({ read: () => value, now: () => clock++, dataDir: dir, writer, maxFileBytes })
  const emit = (seq, type, turn, extra = {}, s = scope) => meter.observe(CHAT, s, { seq, type, data: { turn, ...extra } })
  const turn = (baseSeq, t, delta = [5, 8, 3, 1], { receipt = 'usage', outcome = 'completed' } = {}) => {
    emit(baseSeq, 'turn/start', t)
    if (receipt === 'usage') emit(baseSeq + 1, 'assistant/message', t, { usage: { inputTokens: 1 }, message: { content: 'SECRET_BODY_MUST_NOT_PERSIST' } })
    else if (receipt === 'compact') emit(baseSeq + 1, 'assistant/attempt', t, { stream: [{ type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 1 } } }] })
    else if (receipt === 'flat') emit(baseSeq + 1, 'assistant/attempt', t, { stream: [{ type: 'usage', usage: { inputTokens: 1 } }] })
    value = P(value.uncachedInputTokens + delta[0], value.outputTokens + delta[1], value.cacheReadTokens + delta[2], value.cacheWriteTokens + delta[3])
    emit(baseSeq + 2, 'turn/end', t, { reason: { kind: outcome } })
  }
  return { meter, scope, emit, turn, set: v => { value = v }, value: () => value }
}
const tmp = () => mkdtempSync(join(tmpdir(), 'r4v02-core-'))

// C1 normal settlement + retention privacy + fields whitelist
{
  const dir = tmp(), h = harness(dir)
  h.turn(1, 1)
  const file = join(dir, 'qq-foreground-usage', tag + '.jsonl')
  const raw = readFileSync(file, 'utf8')
  const row = JSON.parse(raw.trim())
  assert.equal(row.status, 'observed-delta'); assert.equal(row.usage.totalTokens, 17)
  assert.equal(row.cost, null); assert.equal(row.costStatus, 'price-and-route-unverified')
  assert.equal(row.accountTag, tag)
  for (const secret of [ACCOUNT, 'SIM_CHAT_SECRET', 'SIM_SESSION_SECRET', 'SIM_AGENT_SECRET', 'SECRET_BODY_MUST_NOT_PERSIST']) assert.equal(raw.includes(secret), false)
  assert.ok(Object.keys(row).every(k => ['at','accountTag','generation','writer','sample','coverage','status','outcome','durationMs','usage','cost','costStatus'].includes(k)))
  const sum = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(sum.samples, 1); assert.equal(sum.observed, 1); assert.equal(sum.totals.totalTokens, 17); assert.equal(sum.cost, null)
  const doc = exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT })
  assert.equal(doc.evidence, 'local-retained-ledger'); assert.equal(doc.coverageBoundary, 'retained-window-not-complete-target')
  const report = compareMeasurements(parseDocument(JSON.stringify(doc)), parseDocument(JSON.stringify(doc)), { labelLeft: 'A', labelRight: 'B' })
  const g = report.left.groups['qq-foreground']
  assert.equal(g.observedUsage.totals.totalTokens, 17)
  assert.equal(g.cost.value, null); assert.equal(g.cost.status, 'unknown-not-estimated')
  assert.equal(g.targetTotal.status, 'unknown'); assert.equal(g.targetTotal.value.totalTokens, null)
  assert.equal(report.left.groups['qq-foreground'].dedupScopeUnknownRecords, 0)
  results.checks.normalSettlement = { status: 'PASS', fieldsWhitelisted: true, plaintextLeaked: false, totals: g.observedUsage.totals, targetStatus: g.targetTotal.status, costStatus: g.cost.status }
}

// C2 unknown receipt / missing projection stay unknown, never zero-cost
{
  const dir = tmp(), h = harness(dir)
  h.emit(1, 'turn/start', 1); h.emit(2, 'turn/end', 1, { reason: { kind: 'completed' } }) // no receipt
  h.emit(3, 'turn/start', 2); h.emit(4, 'assistant/message', 2, { usage: { inputTokens: 1 } }); h.set(null); h.emit(5, 'turn/end', 2, { reason: { kind: 'completed' } })
  const rows = h.meter.snapshot(h.scope)
  assert.deepEqual(rows.map(r => r.status), ['usage-not-reported', 'projection-unavailable-or-reset'])
  assert.ok(rows.every(r => r.usage === null && r.cost === null))
  const sum = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(sum.observed, 0); assert.equal(sum.unknown, 2); assert.ok(Object.values(sum.totals).every(v => v === null)); assert.equal(sum.cost, null)
  results.checks.unknownReceipts = { status: 'PASS', rowStatuses: rows.map(r => r.status), totals: sum.totals, cost: sum.cost }
}

// C3 scope/generation/account isolation + duplicate replay + precision
{
  const dir = tmp(), h = harness(dir)
  h.turn(1, 1)
  h.turn(4, 2) // normal second turn
  // replay duplicate event seq <= latest ignored
  h.emit(4, 'assistant/message', 2, { usage: { inputTokens: 1 } })
  assert.equal(h.meter.snapshot(h.scope).length, 2)
  // generation change mid-turn -> old scope scope-changed unknown
  h.emit(7, 'turn/start', 3)
  const g2 = { ...h.scope, generation: 2 }
  h.emit(8, 'turn/end', 3, { reason: { kind: 'completed' } }, g2)
  const rows = h.meter.snapshot()
  assert.equal(rows.length, 3); assert.equal(rows[2].status, 'scope-changed'); assert.equal(rows[2].usage, null)
  assert.equal(h.meter.retainedRows({ account: ACCOUNT, generation: 1 }).length, 3)
  assert.equal(h.meter.retainedRows({ account: ACCOUNT, generation: 2 }).length, 0)
  assert.equal(h.meter.retainedRows({ account: 'OTHER_ACCOUNT' }).length, 0)
  // export generation filter
  const doc = exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT, generation: 1 })
  assert.equal(doc.rows.length, 3)
  assert.throws(() => exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT, generation: 2 }), /没有可导出/)
  // dedupe semantics through aggregate: same writer duplicate conflict => totals null; different writer same sample no conflict
  const base = { coverage: 'qq-foreground-projection-delta', status: 'observed-delta', outcome: 'completed', durationMs: 1, cost: null, costStatus: 'price-and-route-unverified' }
  const U = { uncachedInputTokens: 9, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 9 }
  const conflict = aggregateRows([{ ...base, generation: 1, writer: 'aaaa1111', sample: 1, usage: U }, { ...base, generation: 1, writer: 'aaaa1111', sample: 1, usage: { ...U, uncachedInputTokens: 10, totalTokens: 10 } }]).groups['qq-foreground']
  assert.equal(conflict.duplicateConflicts, 1); assert.equal(conflict.observedUsage.totals.totalTokens, null); assert.equal(conflict.targetTotal.value.totalTokens, null)
  const distinct = aggregateRows([{ ...base, generation: 1, writer: 'aaaa1111', sample: 1, usage: U }, { ...base, generation: 1, writer: 'bbbb2222', sample: 1, usage: U }]).groups['qq-foreground']
  assert.equal(distinct.duplicateConflicts, 0); assert.equal(distinct.duplicateRecords, 0); assert.equal(distinct.observedUsage.totals.totalTokens, 18)
  const badTotal = aggregateRows([{ ...base, generation: 1, writer: 'aaaa1111', sample: 1, usage: { ...U, totalTokens: 999 } }]).groups['qq-foreground']
  assert.equal(badTotal.invalidRecords, 1); assert.equal(badTotal.invalidReasons['usage-inconsistent'], 1); assert.equal(badTotal.observedUsage.totals.totalTokens, null)
  results.checks.scopeDuplicatePrecision = { status: 'PASS', scopeChangedStatus: rows[2].status, duplicateConflictTotal: conflict.observedUsage.totals.totalTokens, distinctWriterTotal: distinct.observedUsage.totals.totalTokens, mismatchedTotalInvalidated: true }
}

// C4 compact stream shapes (chunk + flat) recognized; response uses projection delta
{
  const dir = tmp(), h = harness(dir)
  h.turn(1, 1, [2, 3, 0, 0], { receipt: 'compact' })
  h.turn(4, 2, [4, 1, 2, 0], { receipt: 'flat' })
  const rows = h.meter.snapshot(h.scope)
  assert.deepEqual(rows.map(r => [r.status, r.usage.totalTokens]), [['observed-delta', 5], ['observed-delta', 7]])
  // multiple stream usage chunks: Host uses last; meter only flags presence; conservative unknown when positive receipt + zero delta
  const dir2 = tmp(), z = harness(dir2)
  z.emit(1, 'turn/start', 1)
  z.emit(2, 'assistant/attempt', 1, { stream: [{ type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 5 } } }, { type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 0, outputTokens: 0 } } }] })
  z.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  const zr = z.meter.snapshot(z.scope)[0]
  results.checks.compactUsage = { status: 'PASS', compactTotal: rows[0].usage.totalTokens, flatTotal: rows[1].usage.totalTokens, earlierPositiveLastZeroDeltaStatus: zr.status, note: 'Host last-chunk semantics vs meter any-positive flag is conservative (unknown, not zero)' }
}

// D1 defect: crash-truncated tail poisons next append; summary silently drops both; export permanently fails
{
  const dir = tmp(), h = harness(dir)
  h.turn(1, 1)
  const file = join(dir, 'qq-foreground-usage', tag + '.jsonl')
  const raw = readFileSync(file, 'utf8')
  writeFileSync(file, raw.slice(0, raw.length - 20)) // injected partial write (simulated crash during write)
  const before = h.meter.retainedSummary({ account: ACCOUNT })
  h.turn(4, 2)
  const after = h.meter.retainedSummary({ account: ACCOUNT })
  let exportResult
  try { exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT }); exportResult = 'succeeded' } catch (e) { exportResult = 'failed: ' + e.message }
  const fresh = new ForegroundUsageMeter({ read: () => h.value(), dataDir: dir })
  const freshSummary = fresh.retainedSummary({ account: ACCOUNT })
  results.defects.crashTailPoison = { injected: 'truncate last 20 bytes of valid row (simulated interrupted write)', beforeSummary: { samples: before.samples, observed: before.observed }, afterNextAppendSummary: { samples: after.samples, observed: after.observed, totals: after.totals }, exportResult, freshProcessSummary: { samples: freshSummary.samples, observed: freshSummary.observed }, inMemoryRowsAfter: h.meter.snapshot(h.scope).length, fileValidLines: readFileSync(file, 'utf8').trim().split('\n').length }
}

// D2 defect: non-file/symlink/oversized .old stalls all future persistence and hides valid current rows
{
  const dir = tmp(), h = harness(dir, { maxFileBytes: 200 })
  h.turn(1, 1)
  const ldir = join(dir, 'qq-foreground-usage'), cur = join(ldir, tag + '.jsonl'), old = cur + '.old'
  mkdirSync(old) // inject directory at rotation target
  const sizeBefore = lstatSync(cur).size
  h.turn(4, 2); h.turn(7, 3)
  const sizeAfter = lstatSync(cur).size
  const retained = h.meter.retainedSummary({ account: ACCOUNT })
  results.defects.oldTargetStall = { injected: 'directory at .jsonl.old when rotation is due', currentSizeBefore: sizeBefore, currentSizeAfter: sizeAfter, inMemoryRows: h.meter.snapshot(h.scope).length, retainedSummarySamples: retained.samples, retainedSummaryObserved: retained.observed, oldIsDirectory: lstatSync(old).isDirectory(), note: 'write failures swallowed; all later rows silently dropped; retained read returns empty because reading .old throws and outer catch returns []' }
}

// D3 defect: finite out-of-range clock at finish silently drops the settled row (no unknown row)
{
  const dir = tmp(), m = new ForegroundUsageMeter({ read: () => P(1, 1, 0, 0), now: () => 1e20, dataDir: dir, writer: 'aaaa1111' })
  const scope = { account: ACCOUNT, generation: 1, connected: true, session: SESSION, agent: AGENT }
  let threw = false
  try {
    m.observe(CHAT, scope, { seq: 1, type: 'turn/start', data: { turn: 1 } })
    m.observe(CHAT, scope, { seq: 2, type: 'assistant/message', data: { turn: 1, usage: { inputTokens: 1 } } })
    m.observe(CHAT, scope, { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  } catch { threw = true }
  results.defects.clockRangeDrop = { injected: 'clock returns finite 1e20', threw, memoryRows: m.snapshot(scope).length, retainedRows: m.retainedRows({ account: ACCOUNT }).length, note: 'Date.toISOString RangeError caught by observe catch after active delete; sample disappears without unknown marker' }
}

// D4 defect: .old / current non-file symlink/non-file behavior reads fail closed; summarize doesn't cross-check totals
{
  const dir = tmp(), h = harness(dir)
  h.turn(1, 1)
  const file = join(dir, 'qq-foreground-usage', tag + '.jsonl')
  const row = JSON.parse(readFileSync(file, 'utf8').trim())
  row.usage.totalTokens = 999 // tampered inconsistent total, components sum 17
  writeFileSync(file, JSON.stringify(row) + '\n')
  const sum = h.meter.retainedSummary({ account: ACCOUNT })
  let docResult
  try { exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT }); docResult = 'exported' } catch (e) { docResult = 'rejected: ' + e.message }
  results.defects.retainedSummaryNoCrossCheck = { tamperedRow: { componentsSum: 17, totalTokens: 999 }, retainedSummaryTotals: sum.totals, exportResult: docResult, note: 'retainedSummary sums tampered row without checking component sum; export/compare reject' }
}

results.meta.environment = { os: 'Windows ' + release(), node: process.version }
writeFileSync(outArg, JSON.stringify(results, null, 2))
console.log(JSON.stringify({ checks: Object.keys(results.checks).length, defects: Object.keys(results.defects).length, out: outArg }, null, 2))
