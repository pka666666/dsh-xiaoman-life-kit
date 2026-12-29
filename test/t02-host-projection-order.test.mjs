// T02 计量完善：Host 累计 tokenUsage 投影顺序与 QQ 前台差分的受控模拟测试。
// 说明：本文件依据已审计的 pinned DSH tokenUsageProjection 语义构造“源忠实合成投影”，
// 使用真实 ForegroundUsageMeter；不挂载真实 Host Session、不调用模型、不代表实机通过。
import test from 'node:test'
import assert from 'node:assert/strict'
import { ForegroundUsageMeter } from '../overlay/dsh-onebot-qq/lib/foreground-usage.js'

const BUCKETS = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
const empty = () => ({ uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })
const normalize = usage => ({
  uncachedInputTokens: Number.isSafeInteger(usage?.inputTokens) && usage.inputTokens >= 0 ? usage.inputTokens : 0,
  outputTokens: Number.isSafeInteger(usage?.outputTokens) && usage.outputTokens >= 0 ? usage.outputTokens : 0,
  cacheReadTokens: Number.isSafeInteger(usage?.cacheReadTokens) && usage.cacheReadTokens >= 0 ? usage.cacheReadTokens : 0,
  cacheWriteTokens: Number.isSafeInteger(usage?.cacheWriteTokens) && usage.cacheWriteTokens >= 0 ? usage.cacheWriteTokens : 0,
})

// 源忠实合成投影（摘要自 pinned DSH token-meter 审计，不是上游源码副本）：
//  - 每次新 usage 样本累加进 Session 累计量；
//  - 同一 turn/step 的消息样本替换该 step 的临时 attempt 样本（先减旧再加新），重复相同样本忽略；
//  - llm/retry-started 清空该 step 的替换槽位，因此重试尝试作为独立尝试累加；
//  - 缺失缓存字段由上游投影归一化为 0（不区分“明确为 0”与“未上报”）。
class SyntheticProjection {
  constructor() { this.totals = empty(); this.slots = new Map() }
  recordSample(turn, step, usage) {
    const key = `${turn}/${step}`
    const sample = normalize(usage)
    const previous = this.slots.get(key)
    if (previous) {
      const same = BUCKETS.every(bucket => previous[bucket] === sample[bucket])
      if (same) return
      for (const bucket of BUCKETS) this.totals[bucket] += sample[bucket] - previous[bucket]
    } else {
      for (const bucket of BUCKETS) this.totals[bucket] += sample[bucket]
    }
    this.slots.set(key, sample)
  }
  retryStarted(turn, step) { this.slots.delete(`${turn}/${step}`) }
  read() { return { ...this.totals } }
}

function harness() {
  const projection = new SyntheticProjection()
  let clock = 5000
  const session = { id: 'sim-host-session' }
  const agent = { id: 'sim-host-agent' }
  const scope = { account: 'SIM_ACCOUNT', generation: 1, connected: true, session, agent }
  const meter = new ForegroundUsageMeter({ read: () => projection.read(), now: () => clock++ })
  const emit = (seq, type, turn, data = {}) => meter.observe('private:SIM_CHAT', scope, { seq, type, data: { turn, ...data } })
  return { projection, meter, scope, emit }
}

test('T02 Host 投影顺序(受控合成)：同一 turn/step 的最终消息替换临时 attempt，重复样本不双计，重试尝试独立累加', () => {
  const h = harness()
  h.emit(1, 'turn/start', 1)
  // 临时 attempt 样本：in5/out2（缓存字段缺失由投影归一化为 0）
  h.projection.recordSample(1, 1, { inputTokens: 5, outputTokens: 2 })
  h.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 5, outputTokens: 2 } })
  // 同一 turn/step 的最终 message 样本替换临时样本：in5/out3/read4/write1
  h.projection.recordSample(1, 1, { inputTokens: 5, outputTokens: 3, cacheReadTokens: 4, cacheWriteTokens: 1 })
  h.emit(3, 'assistant/message', 1, { usage: { inputTokens: 5, outputTokens: 3, cacheReadTokens: 4, cacheWriteTokens: 1 } })
  // 重复投递相同样本：投影忽略，meter 同 seq 事件也忽略
  h.projection.recordSample(1, 1, { inputTokens: 5, outputTokens: 3, cacheReadTokens: 4, cacheWriteTokens: 1 })
  h.emit(3, 'assistant/message', 1, { usage: { inputTokens: 5, outputTokens: 3, cacheReadTokens: 4, cacheWriteTokens: 1 } })
  // llm/retry-started 清空替换槽位；重试 attempt 独立累加 in6/out1
  h.projection.retryStarted(1, 1)
  h.projection.recordSample(1, 1, { inputTokens: 6, outputTokens: 1 })
  h.emit(4, 'assistant/attempt', 1, { usage: { inputTokens: 6, outputTokens: 1 } })
  // 重试最终 message 替换重试临时样本：in6/out2/read2
  h.projection.recordSample(1, 1, { inputTokens: 6, outputTokens: 2, cacheReadTokens: 2 })
  h.emit(5, 'assistant/message', 1, { usage: { inputTokens: 6, outputTokens: 2, cacheReadTokens: 2 } })
  h.emit(6, 'turn/end', 1, { reason: { kind: 'completed' } })
  const rows = h.meter.snapshot(h.scope)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].status, 'observed-delta')
  assert.equal(rows[0].outcome, 'completed')
  // 投影累计：第一次尝试最终样本 5/3/4/1 + 重试尝试最终样本 6/2/2/0 = 11/5/6/1
  assert.deepEqual(rows[0].usage, { uncachedInputTokens: 11, outputTokens: 5, cacheReadTokens: 6, cacheWriteTokens: 1, totalTokens: 23 })
  assert.equal(h.projection.read().uncachedInputTokens, 11)
})

test('T02 Host 投影顺序(受控合成)：累计投影跨回合以新回合基线重新起算；结束前未更新的读数保持未知而非零', () => {
  const h = harness()
  // 回合 1 正常观测
  h.emit(1, 'turn/start', 1)
  h.projection.recordSample(1, 1, { inputTokens: 10, outputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 0 })
  h.emit(2, 'assistant/message', 1, { usage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 0 } })
  h.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  // 回合 2：收到正回执，但 turn/end 时投影尚未更新（迟到更新）
  h.emit(4, 'turn/start', 2)
  h.emit(5, 'assistant/message', 2, { usage: { inputTokens: 7, outputTokens: 3 } })
  h.emit(6, 'turn/end', 2, { reason: { kind: 'completed' } })
  // 投影随后才补上回合 2 的用量；回合 3 基线已包含它，不把旧回合差额计入新回合
  h.projection.recordSample(2, 1, { inputTokens: 7, outputTokens: 3 })
  h.emit(7, 'turn/start', 3)
  h.projection.recordSample(3, 1, { inputTokens: 4, outputTokens: 1 })
  h.emit(8, 'assistant/message', 3, { usage: { inputTokens: 4, outputTokens: 1 } })
  h.emit(9, 'turn/end', 3, { reason: { kind: 'completed' } })
  const rows = h.meter.snapshot(h.scope)
  assert.equal(rows.length, 3)
  assert.equal(rows[0].status, 'observed-delta')
  assert.equal(rows[0].usage.totalTokens, 16)
  assert.equal(rows[1].status, 'projection-incomplete', '正回执但投影零增量：未知，不记为 0')
  assert.equal(rows[1].usage, null)
  assert.equal(rows[2].status, 'observed-delta')
  assert.deepEqual(rows[2].usage, { uncachedInputTokens: 4, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 5 })
  assert.equal(rows.some(row => row.usage && row.usage.totalTokens === 26), false, '迟到差额不得被错误归入下一回合')
})

test('T02 Host 投影顺序(受控合成)：失败/取消保留已观测差值，缓存归一化零值计入；代际变更保持未知', () => {
  const h = harness()
  h.emit(1, 'turn/start', 1)
  h.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 3 } })
  h.projection.recordSample(1, 1, { inputTokens: 3, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 })
  h.emit(3, 'turn/end', 1, { reason: { kind: 'error' } })
  let rows = h.meter.snapshot(h.scope)
  assert.equal(rows[0].status, 'observed-delta')
  assert.equal(rows[0].outcome, 'error')
  assert.deepEqual(rows[0].usage, { uncachedInputTokens: 3, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 4 })
  // 取消也保留已观测差值
  h.emit(4, 'turn/start', 2)
  h.projection.recordSample(2, 1, { inputTokens: 2, outputTokens: 1, cacheReadTokens: 5, cacheWriteTokens: 1 })
  h.emit(5, 'assistant/message', 2, { usage: { inputTokens: 2, outputTokens: 1, cacheReadTokens: 5, cacheWriteTokens: 1 } })
  h.emit(6, 'turn/end', 2, { reason: { kind: 'cancelled' } })
  rows = h.meter.snapshot(h.scope)
  assert.equal(rows[1].status, 'observed-delta')
  assert.equal(rows[1].outcome, 'cancelled')
  assert.equal(rows[1].usage.cacheReadTokens, 5)
  assert.equal(rows[1].usage.cacheWriteTokens, 1)
  // 进行中回合遇到账号代际变更：不混合差值
  h.emit(7, 'turn/start', 3)
  h.emit(8, 'assistant/attempt', 3, { usage: { inputTokens: 1 } })
  const changed = { account: 'SIM_ACCOUNT', generation: 2, connected: true, session: h.scope.session, agent: h.scope.agent }
  h.meter.observe('private:SIM_CHAT', changed, { seq: 9, type: 'turn/end', data: { turn: 3, reason: { kind: 'completed' } } })
  rows = h.meter.snapshot(h.scope)
  assert.equal(rows.length, 3)
  assert.equal(rows[2].status, 'scope-changed')
  assert.equal(rows[2].usage, null)
})
