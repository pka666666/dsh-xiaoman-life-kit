// G3 / T10 / S11 发送前有效性复核（当前生产已满足的 GREEN 合同测试）。
// 证据等级：L0 离线。使用真实 qq-owner-bridge + 真实 SQLite outbox（node:sqlite）与真实 emotion-recall；
// 只证明当前代码已有的发送前闸门通过，不把 G3 缺口写成预期正确行为（缺口见 test/repro/*.repro.mjs）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createQQOwnerBridgeSandbox } from './helpers/qq-owner-bridge-runtime-sandbox.mjs'
import { createRecallHarness } from './fixtures/t08-t12-extended/recall-harness.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')
const recallFixture = JSON.parse(fs.readFileSync(path.join(repoRoot, 'test/fixtures/prep-t10/s10-life-recall.json'), 'utf8'))

async function bridgeHarness(t, { configPatch = {}, withSender = true, dailyLimit = 3, cooldownMinutes = 5 } = {}) {
  const sandbox = await createQQOwnerBridgeSandbox()
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'g3-presend-'))
  let clock = new Date(2026, 11, 30, 10, 0, 0).getTime()
  const { createConservativeMemoryGuard } = await import(pathToFileURL(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/conservative-memory-guard.mjs')).href)
  const guard = createConservativeMemoryGuard({ dataDir: path.join(dataDir, 'guard'), now: () => clock })
  const sent = []
  let transportSender = async ({ text }) => { sent.push(text); return { ok: true } }
  let config = {
    masterEnabled: true, qqOwnerShareEnabled: true, qqOwnerProactiveEnabled: true,
    qqOwnerProactiveCooldownMinutes: cooldownMinutes, qqOwnerProactiveDailyLimit: dailyLimit,
    ...configPatch,
  }
  const bridge = sandbox.module.createQQOwnerBridge({
    dataDir: path.join(dataDir, 'bridge'),
    getConfig: () => config,
    getOwnerId: () => '123456',
    getVoice: () => '',
    getMemoryGuard: () => guard,
    ...(withSender ? { sendOwnerPrivate: async args => transportSender(args) } : { getTransport: () => null }),
    logger: { warn() {} },
    now: () => clock,
  })
  t.after(() => {
    try { bridge.close() } catch { /* ignore */ }
    sandbox.close()
    try { fs.rmSync(dataDir, { recursive: true, force: true }) } catch { /* ignore */ }
  })
  return {
    bridge, sent,
    advance: ms => { clock += ms },
    mutateConfig: patch => { config = { ...config, ...patch } },
    setSender: fn => { transportSender = fn },
  }
}

test('G3 实际出队前复核：入队后撤销 QQ 主动开关或总开关，flushProactive 不调用发送器', async t => {
  const h = await bridgeHarness(t)
  assert.equal(h.bridge.queueProactive('主人，小满想把周末看到的一件小事讲给你听。', { reason: 'life-share', dedupeKey: 'q1' }).queued, true)

  h.mutateConfig({ qqOwnerProactiveEnabled: false })
  const off = await h.bridge.flushProactive()
  assert.equal(off.ok, false)
  assert.equal(off.reason, 'disabled')
  assert.equal(h.sent.length, 0)
  assert.equal(h.bridge.status().pendingProactive, 1)

  h.mutateConfig({ qqOwnerProactiveEnabled: true, masterEnabled: false })
  const masterOff = await h.bridge.flushProactive()
  assert.equal(masterOff.reason, 'disabled')
  assert.equal(h.sent.length, 0)

  // 撤权期间持续挂起；恢复授权且仍在当日额度内才真实出队一次
  h.mutateConfig({ masterEnabled: true })
  const resumed = await h.bridge.flushProactive()
  assert.equal(resumed.sent, 1)
  assert.equal(h.sent.length, 1)
  assert.equal(h.bridge.status().pendingProactive, 0)
})

test('G3 实际出队前复核：发送通道不可用时挂起而非丢消息，通道恢复后才发送', async t => {
  const h = await bridgeHarness(t, { withSender: false })
  h.bridge.queueProactive('主人，这是一条检查发送通道的主动消息。', { reason: 'life-share', dedupeKey: 'transport' })
  const unavailable = await h.bridge.flushProactive()
  assert.equal(unavailable.ok, false)
  assert.equal(unavailable.reason, 'transport-unavailable')
  assert.equal(h.sent.length, 0)
  assert.equal(h.bridge.status().pendingProactive, 1)
})

test('S11 实际出队前复核：冷却/静默结束后每次 flush 至多一条，不一股脑补推', async t => {
  const h = await bridgeHarness(t, { cooldownMinutes: 30, dailyLimit: 5 })
  for (let i = 1; i <= 3; i++) {
    const r = h.bridge.queueProactive('主人，小满攒下了一件想慢慢讲的小事，编号' + i, { reason: 'life-share', dedupeKey: 'burst-' + i })
    assert.equal(r.queued, true)
  }
  // 主动开关暂时关闭相当于本地静默窗口：队列中的三条都不会发出
  h.mutateConfig({ qqOwnerProactiveEnabled: false })
  assert.equal((await h.bridge.flushProactive()).sent ?? 0, 0)
  assert.equal(h.sent.length, 0)

  h.mutateConfig({ qqOwnerProactiveEnabled: true })
  const first = await h.bridge.flushProactive()
  assert.equal(first.sent, 1)
  assert.equal(h.sent.length, 1)

  // 紧接着连续 flush：受冷却约束一条也不再发，不会把剩余两条集中补推
  for (let i = 0; i < 5; i++) {
    const next = await h.bridge.flushProactive()
    assert.equal(next.sent ?? 0, 0)
  }
  assert.equal(h.sent.length, 1)
  assert.equal(h.bridge.status().pendingProactive, 2)

  // 冷却结束后下一条也只发一条
  h.advance(31 * 60_000)
  assert.equal((await h.bridge.flushProactive()).sent, 1)
  assert.equal(h.sent.length, 2)
  assert.equal((await h.bridge.flushProactive()).sent ?? 0, 0)
  assert.equal(h.sent.length, 2)
})

test('G3/S11 emotion-recall 发送前复核：模型思考期间进入静默时段则不发送', async t => {
  const decision = '{"action":"share","key":"m-reflect-rain-1:watch:BV1000000001","memory_id":"m-reflect-rain-1","channel":"main"}'
  const h = await createRecallHarness(t, {
    fixture: recallFixture,
    decision,
    configOverrides: { emotionRecallStartHour: 9, emotionRecallEndHour: 22, emotionRecallDailyLimit: 5 },
    onDecisionModel: api => api.setClock(new Date(2026, 11, 30, 23, 0, 0).getTime()),
  })
  h.setClock(new Date(2026, 11, 30, 10, 0, 0).getTime())
  const result = await h.recall.tick()
  assert.equal(result.skipped, 'authorization-changed')
  assert.equal(h.sent.length, 0)
})

test('G3/S11 emotion-recall 发送前复核：模型思考期间 B站主人 UID 变更时不发往新目标也不沿用旧授权', async t => {
  const decision = '{"action":"share","key":"m-reflect-rain-1:watch:BV1000000001","memory_id":"m-reflect-rain-1","channel":"dm"}'
  const h = await createRecallHarness(t, {
    fixture: recallFixture,
    decision,
    configOverrides: { emotionRecallMainEnabled: false, emotionRecallDmEnabled: true, dmOwnerUid: '100000001', emotionRecallDailyLimit: 5 },
    onDecisionModel: api => api.mutateConfig({ dmOwnerUid: '100000099' }),
  })
  const result = await h.recall.tick()
  assert.equal(result.skipped, 'authorization-changed')
  assert.deepEqual(h.sent, [])
})

test('G3 emotion-recall 发送前复核：记忆仍列在门面中但底层证据在网关层已不可用时保持沉默', async t => {
  const decision = '{"action":"share","key":"m-reflect-rain-1:watch:BV1000000001","memory_id":"m-reflect-rain-1","channel":"main"}'
  const h = await createRecallHarness(t, {
    fixture: recallFixture,
    decision,
    onDecisionModel: api => api.setEvidenceFilter(() => []), // 对应 lifeMemory.emotionEvidence 过滤掉已遗忘经历
  })
  const result = await h.recall.tick()
  assert.equal(result.skipped, 'memory-no-longer-available')
  assert.equal(h.sent.length, 0)
})

test('G3 emotion-recall 发送前复核：模型思考期间自动会话授权失效则不调用发送器', async t => {
  const decision = '{"action":"share","key":"m-reflect-rain-1:watch:BV1000000001","memory_id":"m-reflect-rain-1","channel":"main"}'
  let alive = true
  const automaticSession = {
    capture: () => ({ epoch: 1 }),
    current: () => alive ? { epoch: 1 } : null,
    isCurrent: policy => Boolean(policy && alive),
    run: async (_policy, fn) => fn(),
  }
  const h = await createRecallHarness(t, {
    fixture: recallFixture,
    decision,
    automaticSession,
    onDecisionModel: () => { alive = false },
  })
  const result = await h.recall.tick()
  assert.equal(result.skipped, 'session-integration-paused')
  assert.equal(h.sent.length, 0)
})
