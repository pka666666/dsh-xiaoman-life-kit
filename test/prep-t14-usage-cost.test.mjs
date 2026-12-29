// PREP T14 离线使用量/费用夹具：合成 usage 账本，口径为已观测投影，不估算价格、不访问网络。
// 证据等级：L0 离线合同；不代表真实账单、真实 Host 投影或体验对照。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerHooks } from 'node:module'
import { ForegroundUsageMeter } from '../overlay/dsh-onebot-qq/lib/foreground-usage.js'

const fixture = JSON.parse(readFileSync(new URL('./fixtures/prep-t12-t14/t14-usage-cost.json', import.meta.url), 'utf8'))

// Overlay omits npm-only telemetry helpers; stub only the named functions used by the journal.
const journalUrl = new URL('../overlay/dsh-dafeiyu-life/lib/model-invocation-journal.mjs', import.meta.url)
const telemetryStubs = new Map([
  ['./runtime-log-retention.mjs', 'export const withRuntimeLogLock=(_,fn)=>fn()'],
  ['./state.mjs', 'export const dayKey=d=>d.toISOString().slice(0,10)'],
  ['./model-failure-diagnostics.mjs', 'export const modelFailureEvidence=()=>({})'],
])
const journalHook = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL !== journalUrl.href || !telemetryStubs.has(specifier)) return next(specifier, context)
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(telemetryStubs.get(specifier)) }
  },
})
const { createModelInvocationJournal } = await import(journalUrl.href).finally(() => journalHook.deregister())

const projection = value => ({
  uncachedInputTokens: value.uncachedInputTokens,
  outputTokens: value.outputTokens,
  cacheReadTokens: value.cacheReadTokens,
  cacheWriteTokens: value.cacheWriteTokens,
})
const event = (seq, type, turn, extra = {}) => ({ seq, type, data: { turn, ...extra } })

function meterFixture(readValue) {
  const session = {}, agent = {}
  const scope = { account: fixture.account, generation: 1, connected: true, session, agent }
  let now = 100
  const meter = new ForegroundUsageMeter({ read: () => readValue(), now: () => now++ })
  return {
    meter, scope,
    emit: (seq, type, turn, extra = {}) => meter.observe(fixture.foreground.chat, scope, event(seq, type, turn, extra)),
  }
}

test('T14 合成 usage：完整投影差值入账，缺失/重置/不完整保持未知，费用始终未知', () => {
  const fg = fixture.foreground
  // 1) 完整回合：同 scope 的投影差值精确等于夹具期望。
  let value = projection(fg.baseline)
  const complete = meterFixture(() => value)
  complete.emit(1, 'turn/start', 1)
  complete.emit(2, 'assistant/message', 1, { usage: { outputTokens: 8 } })
  value = projection(fg.afterCompleteTurn)
  complete.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  const completeRow = complete.meter.snapshot(complete.scope)[0]
  assert.equal(completeRow.status, 'observed-delta')
  assert.deepEqual(completeRow.usage, fg.expectedCompleteDelta)
  assert.equal(completeRow.cost, null)
  assert.equal(completeRow.costStatus, 'price-and-route-unverified')
  const summary = complete.meter.summary(complete.scope)
  assert.deepEqual(summary.totals, fg.expectedCompleteDelta)
  assert.equal(summary.cost, null)
  assert.equal(summary.observed, 1)
  assert.equal(summary.unknown, 0)
  // 跨账号代际不聚合；跨私聊不泄露。
  assert.equal(complete.meter.summary({ ...complete.scope, generation: 2 }).samples, 0)
  assert.equal(complete.meter.summary({ ...complete.scope, chat: fg.otherChat }).samples, 0)
  assert.doesNotMatch(JSON.stringify(complete.meter.snapshot()), /prep-chat|prep-account/)

  // 2) 缺失回执。
  let missingValue = projection(fg.baseline)
  const missing = meterFixture(() => missingValue)
  missing.emit(1, 'turn/start', 1)
  missingValue = projection(fg.afterCompleteTurn)
  missing.emit(2, 'turn/end', 1, { reason: { kind: 'completed' } })
  assert.equal(missing.meter.snapshot()[0].status, fg.expectedUnknownStatuses[0])
  assert.equal(missing.meter.snapshot()[0].usage, null)

  // 3) 投影重置/倒退。
  let resetValue = projection(fg.baseline)
  const reset = meterFixture(() => resetValue)
  reset.emit(1, 'turn/start', 1)
  reset.emit(2, 'assistant/message', 1, { usage: { inputTokens: 4 } })
  resetValue = projection(fg.resetProjection)
  reset.emit(3, 'turn/end', 1, { reason: { kind: 'error' } })
  assert.equal(reset.meter.snapshot()[0].status, fg.expectedUnknownStatuses[1])
  assert.equal(reset.meter.snapshot()[0].usage, null)

  // 4) 有正回执但投影零增量：未知，不估算。
  let flatValue = projection(fg.baseline)
  const flat = meterFixture(() => flatValue)
  flat.emit(1, 'turn/start', 1)
  flat.emit(2, 'assistant/message', 1, { usage: { inputTokens: 4 } })
  flat.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  assert.equal(flat.meter.snapshot()[0].status, fg.expectedUnknownStatuses[2])
  assert.equal(flat.meter.snapshot()[0].usage, null)
  assert.equal(flat.meter.summary(flat.scope).totals.totalTokens, null)
})

test('T14 合成调用日志：完整行汇总、缺失行不计零，覆盖率如实且无费用估算', t => {
  const dir = mkdtempSync(join(tmpdir(), 'prep-t14-journal-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const fixedNow = Date.parse('2026-12-30T04:00:00Z')
  const journal = createModelInvocationJournal({
    dataDir: dir, getAccountTag: () => fixture.accountTag, now: () => fixedNow,
  })
  assert.equal(journal.record({
    scene: 'interaction', provider: 'prep-provider', model: 'prep-model',
    tokenUsage: fixture.journal.completeRow, expectedScope: fixture.accountTag,
  }), true)
  assert.equal(journal.record({
    scene: 'interaction', provider: 'prep-provider', model: 'prep-model',
    expectedScope: fixture.accountTag,
  }), true)
  // 账号/scope 不匹配的记录被拒绝写入。
  assert.equal(journal.record({
    scene: 'interaction', tokenUsage: fixture.journal.completeRow, expectedScope: fixture.otherAccountTag,
  }), false)

  const rows = journal.recent()
  assert.equal(rows.length, 2)
  assert.equal(rows[0].tokenUsage.totalTokens, fixture.journal.expectedTotals.totalTokens)
  assert.equal(rows[0].usageStatus, 'reported')
  assert.equal(rows[1].tokenUsage, 'not-reported')
  assert.equal(rows[1].usageStatus, 'not-reported')
  const summary = journal.dailySummary()
  assert.equal(summary.available, true)
  assert.equal(summary.total, 2)
  assert.equal(summary.usage.reported, 1)
  assert.equal(summary.usage.missing, 1)
  assert.equal(summary.usage.coverage, fixture.journal.expectedCoverage)
  assert.equal(summary.usage.totals.totalTokens, fixture.journal.expectedTotals.totalTokens)
  assert.equal(summary.usage.totals.outputTokens, fixture.journal.expectedTotals.outputTokens)
  assert.equal(summary.usage.totals.inputTokens, fixture.journal.completeRow.inputTokens)
  assert.equal('cost' in summary ? summary.cost ?? null : null, fixture.journal.expectedCost)
})
