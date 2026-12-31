// T02 计量完善：QQ 前台 ForegroundUsageMeter 覆盖缺口 / 失败隔离 / 重试 / 缓存 / 重置 的受控离线测试。
// 全部输入为合成事件与合成投影，不连接真实 Host、不调用模型、不产生费用。
import test from 'node:test'
import assert from 'node:assert/strict'
import { ForegroundUsageMeter } from '../overlay/dsh-onebot-qq/lib/foreground-usage.js'

const proj = (uncachedInputTokens = 0, outputTokens = 0, cacheReadTokens = 0, cacheWriteTokens = 0) =>
  ({ uncachedInputTokens, outputTokens, cacheReadTokens, cacheWriteTokens })
const CHAT = 'private:SIM_CHAT_SECRET'
const ACCOUNT = 'SIM_ACCOUNT_SECRET'
const TOTALS_KEYS = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'totalTokens']

function harness({ read, now } = {}) {
  const state = { value: proj(100, 20, 10, 5), clock: 1000 }
  const session = { id: 'sim-session-1' }
  const agent = { id: 'sim-agent-1' }
  const scope = { account: ACCOUNT, generation: 1, connected: true, session, agent }
  const meter = new ForegroundUsageMeter({
    read: read ?? (() => state.value),
    now: now ?? (() => state.clock++),
  })
  const emit = (seq, type, turn, extra = {}, binding = scope) => meter.observe(CHAT, binding, { seq, type, data: { turn, ...extra } })
  return { meter, state, session, agent, scope, emit, set: value => { state.value = value } }
}
const rows = meter => meter.snapshot()
const only = meter => {
  const list = meter.snapshot()
  assert.equal(list.length, 1)
  return list[0]
}
const unknownSummary = summary => {
  assert.equal(summary.samples, 1)
  assert.equal(summary.observed, 0)
  assert.equal(summary.unknown, 1)
  assert.deepEqual(summary.totals, Object.fromEntries(TOTALS_KEYS.map(key => [key, null])))
  assert.equal(summary.cost, null)
}

test('T02 覆盖缺口：未上报/投影不可用/不完整/时序不明均保持未知且不估算费用', () => {
  const cases = [
    ['usage-not-reported', h => {
      h.emit(1, 'turn/start', 1)
      h.set(proj(110, 25, 10, 5))
      h.emit(2, 'turn/end', 1, { reason: { kind: 'completed' } })
    }],
    ['projection-unavailable-or-reset', h => {
      h.set(null)
      h.emit(1, 'turn/start', 1)
      h.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
      h.set(proj(105, 22, 10, 5))
      h.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
    }],
    ['projection-unavailable-or-reset', h => {
      h.emit(1, 'turn/start', 1)
      h.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
      h.set(undefined)
      h.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
    }],
    ['projection-incomplete', h => {
      h.emit(1, 'turn/start', 1)
      h.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
      h.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
    }],
    ['ambiguous-event', h => {
      h.emit(1, 'turn/start', 1)
      h.emit(2, 'assistant/attempt', 1, { usage: { outputTokens: 1 } })
      h.emit(3, 'turn/end', undefined, { reason: { kind: 'completed' } })
    }],
  ]
  for (const [status, run] of cases) {
    const h = harness()
    run(h)
    const row = only(h.meter)
    assert.equal(row.status, status)
    assert.equal(row.usage, null)
    assert.equal(row.cost, null)
    assert.equal(row.costStatus, 'price-and-route-unverified')
    assert.equal(row.coverage, 'qq-foreground-projection-delta')
    unknownSummary(h.meter.summary(h.scope))
    const raw = JSON.stringify({ row, summary: h.meter.summary({ ...h.scope, chat: CHAT }) })
    assert.doesNotMatch(raw, /SIM_CHAT_SECRET|SIM_ACCOUNT_SECRET|sim-session-1|sim-agent-1/)
  }
  // 正回执但投影零增量是不完整；合法零回执配零增量是已观测零值，二者不同
  const z = harness()
  z.emit(1, 'turn/start', 1)
  z.emit(2, 'assistant/attempt', 1, { stream: [{ type: 'usage', usage: { inputTokens: 0, outputTokens: 2 } }] })
  z.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  assert.equal(only(z.meter).status, 'projection-incomplete')
  assert.equal(only(z.meter).usage, null)
  const zero = harness()
  zero.emit(1, 'turn/start', 1)
  zero.emit(2, 'assistant/attempt', 1, { stream: [{ type: 'usage', usage: { inputTokens: 0, outputTokens: 0 } }] })
  zero.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  assert.equal(only(zero.meter).status, 'observed-delta')
  assert.equal(only(zero.meter).usage.totalTokens, 0)
})

test('T02 时序不明：轮次不匹配先标记，后续匹配结束仍判 ambiguous；缺失序号/提前事件不猜测归属', () => {
  const h = harness()
  h.emit(1, 'turn/start', 1)
  h.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
  h.set(proj(120, 30, 12, 6))
  h.emit(3, 'turn/end', 2, { reason: { kind: 'completed' } })
  assert.equal(h.meter.snapshot().length, 0, '轮次不匹配的结束事件不直接结算')
  h.emit(4, 'turn/end', 1, { reason: { kind: 'error' } })
  let row = only(h.meter)
  assert.equal(row.status, 'ambiguous-event')
  assert.equal(row.outcome, 'error')
  assert.equal(row.usage, null)

  const g = harness()
  g.emit(1, 'turn/start', 1)
  g.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
  g.meter.observe(CHAT, g.scope, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  assert.equal(g.meter.snapshot().length, 0, '缺少序号只标记不结算')
  g.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  row = only(g.meter)
  assert.equal(row.status, 'ambiguous-event')
  assert.equal(row.usage, null)

  const q = harness()
  q.emit(1, 'assistant/message', 1, { usage: { inputTokens: 1 } })
  q.meter.observe(CHAT, q.scope, null)
  q.meter.observe(CHAT, q.scope, { type: 'unknown/event', seq: 2 })
  assert.equal(q.meter.snapshot().length, 0, '无进行中回合时其他事件不产生样本')
})

test('T02 作用域改变：代际/账号/会话/Agent/连接失效以 scope-changed 结束，新作用域重建基线', () => {
  const changes = [
    { generation: 2 }, { account: 'SIM_ACCOUNT_OTHER' }, { session: { id: 'other-session' } },
    { agent: { id: 'other-agent' } }, { connected: false },
  ]
  for (const change of changes) {
    const h = harness()
    h.emit(1, 'turn/start', 1)
    h.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 2 } })
    h.set(proj(180, 40, 20, 9))
    h.emit(3, 'turn/end', 1, { reason: { kind: 'cancelled' } }, { ...h.scope, ...change })
    const row = only(h.meter)
    assert.equal(row.status, 'scope-changed')
    assert.equal(row.usage, null)
    assert.equal(row.cost, null)
  }

  const h = harness()
  h.emit(1, 'turn/start', 1)
  h.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
  const next = { ...h.scope, generation: 2 }
  h.set(proj(50, 10, 5, 2)) // 新代际基线
  h.emit(3, 'turn/start', 1, {}, next)
  h.set(proj(60, 14, 8, 3))
  h.emit(4, 'assistant/attempt', 1, { usage: { inputTokens: 2 } }, next)
  h.emit(5, 'turn/end', 1, { reason: { kind: 'completed' } }, next)
  const list = rows(h.meter)
  assert.deepEqual(list.map(row => row.status), ['scope-changed', 'observed-delta'])
  assert.equal(list[0].usage, null)
  assert.deepEqual(list[1].usage, { uncachedInputTokens: 10, outputTokens: 4, cacheReadTokens: 3, cacheWriteTokens: 1, totalTokens: 18 })
})

test('T02 中断：新回合覆盖、移除会话、dispose 均记 interrupted；其后的新回合独立结算', () => {
  const h = harness()
  h.emit(1, 'turn/start', 1)
  h.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
  h.emit(3, 'turn/start', 2)
  let list = rows(h.meter)
  assert.equal(list.length, 1)
  assert.equal(list[0].status, 'interrupted')
  assert.equal(list[0].usage, null)
  h.set(proj(105, 26, 12, 6))
  h.emit(4, 'assistant/message', 2, { usage: { outputTokens: 2 } })
  h.emit(5, 'turn/end', 2, { reason: { kind: 'completed' } })
  list = rows(h.meter)
  assert.equal(list.length, 2)
  assert.equal(list[1].status, 'observed-delta')
  assert.deepEqual(list[1].usage, { uncachedInputTokens: 5, outputTokens: 6, cacheReadTokens: 2, cacheWriteTokens: 1, totalTokens: 14 })

  const f = harness()
  f.emit(1, 'turn/start', 1)
  f.meter.forget(CHAT)
  assert.equal(only(f.meter).status, 'interrupted')
  f.emit(2, 'turn/end', 1, { reason: { kind: 'completed' } })
  assert.equal(f.meter.snapshot().length, 1)

  const d = harness()
  d.emit(1, 'turn/start', 1)
  d.meter.dispose()
  assert.equal(only(d.meter).status, 'interrupted')
  d.meter.dispose()
  assert.equal(d.meter.snapshot().length, 1)

  const o = harness()
  o.emit(1, 'turn/start', 1)
  o.meter.forget('private:SIM_OTHER_CHAT')
  assert.equal(o.meter.snapshot().length, 0, '其他会话移除不影响当前回合')
})

test('T02 重试：同序号重复的 turn/start、attempt、message、turn/end 与重放不重复计数、不重建基线', () => {
  const h = harness()
  h.set(proj(10, 2, 1, 0))
  h.emit(1, 'turn/start', 1)
  h.emit(1, 'turn/start', 1)
  h.set(proj(20, 5, 3, 1))
  h.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 3 } })
  h.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 3 } })
  h.emit(3, 'assistant/message', 1, { usage: { outputTokens: 2 } })
  h.emit(3, 'assistant/message', 1, { usage: { outputTokens: 2 } })
  h.emit(4, 'turn/end', 1, { reason: { kind: 'completed' } })
  h.emit(4, 'turn/end', 1, { reason: { kind: 'completed' } })
  h.emit(5, 'turn/end', 1, { reason: { kind: 'completed' } })
  h.emit(1, 'turn/start', 1)
  const list = rows(h.meter)
  assert.equal(list.length, 1)
  assert.deepEqual(list[0].usage, { uncachedInputTokens: 10, outputTokens: 3, cacheReadTokens: 2, cacheWriteTokens: 1, totalTokens: 16 })

  const g = harness()
  g.emit(1, 'turn/start', 1)
  g.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 3 } })
  g.emit(3, 'assistant/attempt', 1, { usage: { inputTokens: 9, outputTokens: 9 } }) // 同回合更高 seq 的重试 attempt：只作回执证据
  g.emit(4, 'assistant/message', 1, { usage: { outputTokens: 2 } })
  g.set(proj(107, 23, 11, 6))
  g.emit(5, 'turn/end', 1, { reason: { kind: 'completed' } })
  assert.deepEqual(only(g.meter).usage, { uncachedInputTokens: 7, outputTokens: 3, cacheReadTokens: 1, cacheWriteTokens: 1, totalTokens: 12 })
})

test('T02 缓存：cacheReadTokens/cacheWriteTokens 计入差值；缺失、非法或回退保持未知不补零', () => {
  const h = harness()
  h.set(proj(100, 20, 40, 10))
  h.emit(1, 'turn/start', 1)
  h.emit(2, 'assistant/attempt', 1, { usage: { cacheReadTokens: 5, cacheWriteTokens: 2 } })
  h.set(proj(108, 24, 55, 16))
  h.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  const row = only(h.meter)
  assert.deepEqual(row.usage, { uncachedInputTokens: 8, outputTokens: 4, cacheReadTokens: 15, cacheWriteTokens: 6, totalTokens: 33 })
  const summary = h.meter.summary(h.scope)
  assert.equal(summary.observed, 1)
  assert.equal(summary.totals.cacheReadTokens, 15)
  assert.equal(summary.totals.cacheWriteTokens, 6)
  assert.equal(summary.totals.totalTokens, 33)
  assert.equal(summary.cost, null)

  // 合法零缓存值保持已知零，不是缺失
  const z = harness()
  z.set(proj(100, 20, 40, 10))
  z.emit(1, 'turn/start', 1)
  z.emit(2, 'assistant/attempt', 1, { usage: { cacheReadTokens: 0, cacheWriteTokens: 0 } })
  z.set(proj(104, 21, 40, 10))
  z.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  assert.deepEqual(only(z.meter).usage, { uncachedInputTokens: 4, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 5 })

  // 任一侧缺少或非法缓存计数：整段差值保持未知，绝不部分相加或补零
  const badValues = [
    { uncachedInputTokens: 50, outputTokens: 10, cacheReadTokens: 5 },
    { uncachedInputTokens: 50, outputTokens: 10, cacheReadTokens: 5, cacheWriteTokens: null },
    { uncachedInputTokens: 50, outputTokens: 10, cacheReadTokens: -1, cacheWriteTokens: 2 },
    { uncachedInputTokens: 50, outputTokens: 10, cacheReadTokens: 2.5, cacheWriteTokens: 2 },
    { uncachedInputTokens: 50, outputTokens: 10, cacheReadTokens: '5', cacheWriteTokens: 2 },
    { uncachedInputTokens: 50, outputTokens: 10, cacheReadTokens: Number.MAX_SAFE_INTEGER + 1, cacheWriteTokens: 2 },
  ]
  for (const bad of badValues) {
    const a = harness()
    a.set(bad)
    a.emit(1, 'turn/start', 1)
    a.set(proj(60, 15, 8, 3))
    a.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
    a.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
    assert.equal(only(a.meter).status, 'projection-unavailable-or-reset')
    assert.equal(only(a.meter).usage, null)

    const b = harness()
    b.emit(1, 'turn/start', 1)
    b.set(bad)
    b.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
    b.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
    assert.equal(only(b.meter).status, 'projection-unavailable-or-reset')
    assert.equal(only(b.meter).usage, null)
  }
  // 缓存计数单独回退也判为重置，而不是输出负的缓存差值
  const c = harness()
  c.set(proj(100, 20, 40, 10))
  c.emit(1, 'turn/start', 1)
  c.set(proj(105, 22, 39, 10))
  c.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
  c.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  assert.equal(only(c.meter).status, 'projection-unavailable-or-reset')
  assert.equal(only(c.meter).usage, null)
})

test('T02 重置：token 计数器回退、会话替换、代际改变后重建基线，无负值或虚假差值', () => {
  // token 计数器回退（重置）
  const h = harness()
  h.set(proj(1000, 200, 300, 50))
  h.emit(1, 'turn/start', 1)
  h.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 5 } })
  h.set(proj(3, 1, 0, 0))
  h.emit(3, 'turn/end', 1, { reason: { kind: 'error' } })
  let list = rows(h.meter)
  assert.equal(list[0].status, 'projection-unavailable-or-reset')
  assert.equal(list[0].usage, null)
  // 下一回合以重置后的投影为新基线
  h.emit(4, 'turn/start', 2)
  h.emit(5, 'assistant/attempt', 2, { usage: { inputTokens: 2 } })
  h.set(proj(8, 3, 2, 1))
  h.emit(6, 'turn/end', 2, { reason: { kind: 'completed' } })
  list = rows(h.meter)
  assert.equal(list.length, 2)
  assert.deepEqual(list[1].usage, { uncachedInputTokens: 5, outputTokens: 2, cacheReadTokens: 2, cacheWriteTokens: 1, totalTokens: 10 })

  // 会话替换：旧回合计 scope-changed；新会话独立重建基线
  const s = harness()
  s.set(proj(500, 100, 20, 10))
  s.emit(1, 'turn/start', 1)
  s.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
  const nextSession = { ...s.scope, session: { id: 'sim-session-2' } }
  s.set(proj(2, 1, 0, 0))
  s.emit(3, 'assistant/attempt', 1, { usage: { inputTokens: 1 } }, nextSession)
  list = rows(s.meter)
  assert.equal(list.length, 1)
  assert.equal(list[0].status, 'scope-changed')
  assert.equal(list[0].usage, null)
  s.emit(4, 'turn/start', 1, {}, nextSession)
  s.emit(5, 'assistant/attempt', 1, { usage: { inputTokens: 2 } }, nextSession)
  s.set(proj(9, 4, 3, 1))
  s.emit(6, 'turn/end', 1, { reason: { kind: 'completed' } }, nextSession)
  list = rows(s.meter)
  assert.equal(list.length, 2)
  assert.deepEqual(list[1].usage, { uncachedInputTokens: 7, outputTokens: 3, cacheReadTokens: 3, cacheWriteTokens: 1, totalTokens: 14 })

  // 代际改变：旧回合不结算，新代际基线取新值
  const g = harness()
  g.set(proj(700, 80, 30, 10))
  g.emit(1, 'turn/start', 1)
  g.set(proj(10, 2, 1, 0))
  const gen2 = { ...g.scope, generation: 2 }
  g.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } }, gen2)
  assert.equal(only(g.meter).status, 'scope-changed')
  g.emit(3, 'turn/start', 1, {}, gen2)
  g.emit(4, 'assistant/attempt', 1, { usage: { inputTokens: 1 } }, gen2)
  g.set(proj(16, 5, 2, 1))
  g.emit(5, 'turn/end', 1, { reason: { kind: 'completed' } }, gen2)
  list = rows(g.meter)
  assert.equal(list[1].status, 'observed-delta')
  assert.deepEqual(list[1].usage, { uncachedInputTokens: 6, outputTokens: 3, cacheReadTokens: 1, cacheWriteTokens: 1, totalTokens: 11 })

  for (const row of [...rows(h.meter), ...rows(s.meter), ...rows(g.meter)]) {
    if (!row.usage) continue
    for (const key of TOTALS_KEYS) assert.ok(Number.isSafeInteger(row.usage[key]) && row.usage[key] >= 0, 'usage 不得为负值或非安全整数: ' + key)
  }
})

test('T02 观测失败不外溢：投影/时钟/事件载荷异常均被吞掉，不产生半条或伪造样本', () => {
  const scope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 's' }, agent: { id: 'a' } }
  const badReaders = [
    undefined,
    () => { throw Error('synthetic read failure') },
    () => null,
    () => ({ uncachedInputTokens: 1n, outputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1 }),
    () => new Proxy({}, { get() { throw Error('hostile projection') } }),
  ]
  for (const read of badReaders) {
    const meter = new ForegroundUsageMeter({ read, now: () => 1 })
    assert.doesNotThrow(() => meter.observe(CHAT, scope, { seq: 1, type: 'turn/start', data: { turn: 1 } }))
    assert.doesNotThrow(() => meter.observe(CHAT, scope, { seq: 2, type: 'assistant/attempt', data: { turn: 1, usage: { inputTokens: 1 } } }))
    assert.doesNotThrow(() => meter.observe(CHAT, scope, { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } }))
    const list = meter.snapshot()
    assert.equal(list.length, 1)
    assert.equal(list[0].status, 'projection-unavailable-or-reset')
    assert.equal(list[0].usage, null)
  }

  // 时钟失败：观察被吞掉且不留下半条记录；恢复后新回合可正常观测
  let value = proj(1, 1, 1, 1)
  const c = new ForegroundUsageMeter({ read: () => value, now: () => { throw Error('synthetic clock failure') } })
  assert.doesNotThrow(() => c.observe(CHAT, scope, { seq: 1, type: 'turn/start', data: { turn: 1 } }))
  assert.equal(c.snapshot().length, 0)
  assert.doesNotThrow(() => c.observe(CHAT, scope, { get type() { throw Error('hostile payload') } }))
  assert.equal(c.snapshot().length, 0)

  // 结算时钟失败：不抛错、不产生行，活动记录被清理
  let ticks = 0
  const f = new ForegroundUsageMeter({ read: () => proj(1, 1, 1, 1), now: () => { ticks++; if (ticks > 1) throw Error('synthetic finish clock failure'); return 10 } })
  assert.doesNotThrow(() => f.observe(CHAT, scope, { seq: 1, type: 'turn/start', data: { turn: 1 } }))
  assert.doesNotThrow(() => f.forget(CHAT))
  assert.equal(f.snapshot().length, 0)
  assert.doesNotThrow(() => f.forget(CHAT))

  // 摘要与快照在无样本/异常输入下不抛错且保持未知
  const empty = new ForegroundUsageMeter({ read: () => value })
  assert.deepEqual(empty.summary(scope).totals, Object.fromEntries(TOTALS_KEYS.map(key => [key, null])))
  assert.equal(empty.summary(scope).cost, null)
  assert.equal(empty.summary(null).samples, 0)
})

test('T02 持久化默认路径（特征化）：未配置 dataDir 时仅在内存有界保存，重建实例即丢失；不落盘、费用恒为 null', () => {
  const first = harness()
  first.emit(1, 'turn/start', 1)
  first.set(proj(110, 25, 12, 6))
  first.emit(2, 'assistant/attempt', 1, { usage: { inputTokens: 1 } })
  first.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  assert.equal(first.meter.summary(first.scope).totals.totalTokens, 18)
  // 新建实例模拟进程重启：没有任何持久化读取路径，历史样本消失
  const restarted = harness()
  assert.deepEqual(rows(restarted.meter), [])
  assert.equal(restarted.meter.summary(restarted.scope).samples, 0)
  assert.equal(restarted.meter.summary(restarted.scope).totals.totalTokens, null)
  // 有界窗口：最多保留最近 512 条
  for (let i = 0; i < 600; i++) {
    const chat = 'private:SIM_CAP_' + i
    const scope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 'cap-s-' + i }, agent: { id: 'cap-a-' + i } }
    restarted.meter.observe(chat, scope, { seq: 1, type: 'turn/start', data: { turn: 1 } })
    restarted.meter.observe(chat, scope, { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  }
  assert.equal(rows(restarted.meter).length, 512)
  assert.equal(restarted.meter.summary(restarted.scope).samples, 512)
})

test('T02 真实 Host 落盘流形状：compact stream 的 usage 记录（chunk.type=usage）也构成合法回执', () => {
  // 真实 Host 的 assistant/attempt 只带 compact stream（{type:'chunk', chunk:{type:'usage', usage}}）；
  // 旧计量只识别扁平 {type:'usage'}，会把已有投影增量的失败尝试误判为未上报。
  const compact = usage => [{ type: 'text-chunks', time0: 100, index: 0, dt: [], texts: ['ok'], lastTime: 100 },
    { type: 'chunk', time: 110, chunk: { type: 'usage', usage } }]
  const h = harness()
  h.emit(1, 'turn/start', 1)
  h.set(proj(100, 22, 10, 5))
  h.emit(2, 'assistant/attempt', 1, { stream: compact({ inputTokens: 0, outputTokens: 2 }) })
  h.emit(3, 'turn/end', 1, { reason: { kind: 'error' } })
  const failed = only(h.meter)
  assert.equal(failed.status, 'observed-delta')
  assert.equal(failed.outcome, 'error')
  assert.equal(failed.usage.totalTokens, 2)

  // 只有 compact stream、无 data.usage 的 assistant/message 同样识别正回执；合法全零回执仍计为已观测零
  const m = harness()
  m.emit(1, 'turn/start', 1)
  m.set(proj(103, 22, 10, 5))
  m.emit(2, 'assistant/message', 1, { stream: compact({ inputTokens: 3, outputTokens: 2 }) })
  m.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  const ok = only(m.meter)
  assert.equal(ok.status, 'observed-delta')
  assert.equal(ok.usage.totalTokens, 5)

  const z = harness()
  z.emit(1, 'turn/start', 1)
  z.emit(2, 'assistant/attempt', 1, { stream: compact({ inputTokens: 0, outputTokens: 0 }) })
  z.emit(3, 'turn/end', 1, { reason: { kind: 'completed' } })
  assert.equal(only(z.meter).status, 'observed-delta')
  assert.equal(only(z.meter).usage.totalTokens, 0)
})
