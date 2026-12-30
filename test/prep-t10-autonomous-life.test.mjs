// PREP T10（S10/S11）离线隔离夹具：跨天兴趣延续、情绪主动回忆、遗忘/撤权闸门、沉默与主动分享频控。
// 证据等级：L0 离线合同 + 真实模块字节（emotion-recall/qq-owner-bridge/qq-proactive-outbox/保守记忆守门）；
// 除显式桩外不访问真实 Life 数据、真实 QQ/B站、真实模型；不证明真实体验或长期节律。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadEmotionRecall } from './fixtures/prep-t10/load-emotion-recall.mjs'
import { createQQOwnerBridgeSandbox } from './helpers/qq-owner-bridge-runtime-sandbox.mjs'

const fixture = JSON.parse(fs.readFileSync(new URL('./fixtures/prep-t10/s10-life-recall.json', import.meta.url), 'utf8'))
const outboxFixture = JSON.parse(fs.readFileSync(new URL('./fixtures/prep-t10/s11-silence-outbox.json', import.meta.url), 'utf8'))

function assertFixture(f) {
  assert.equal(f.simulationOnly, true)
  assert.equal(f.evidenceLevel, 'L0')
}

async function recallHarness(t, { configOverrides = {}, decisions = [], inner = [] } = {}) {
  assertFixture(fixture)
  const loaded = await loadEmotionRecall()
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-t10-data-'))
  t.after(() => {
    loaded.cleanup()
    try { fs.rmSync(dataDir, { recursive: true, force: true }) } catch { /* ignore */ }
  })
  const lifeMemoryDir = path.join(dataDir, 'life-memory')
  fs.mkdirSync(lifeMemoryDir, { recursive: true })
  fs.writeFileSync(path.join(lifeMemoryDir, 'candidates.json'), JSON.stringify({ candidates: fixture.evidenceRows }))

  let clock = Date.parse(fixture.clock.day1)
  let config = { ...fixture.config, ...configOverrides }
  let emotion = { enabled: true, mood: 'calm', intensity: 60, updatedAt: new Date(clock).toISOString() }
  let events = fixture.events.day1Related
  let memories = fixture.memories
  const calls = []
  const sent = []
  const state = { forgetOnModel: false, revokeOnModel: false }
  const decisionQueue = [...decisions]
  const innerQueue = [...inner]
  const recall = loaded.mod.createEmotionRecall({
    dataDir,
    getConfig: () => config,
    getEmotion: () => emotion,
    getRecentEvents: () => events,
    getMemories: () => memories,
    invokeModel: async prompt => {
      const decision = prompt.includes('<verified_candidates>')
      calls.push(decision ? 'decision' : 'inner')
      if (decision) {
        if (state.forgetOnModel) memories = []
        if (state.revokeOnModel) config = { ...config, emotionRecallMainEnabled: false }
        return decisionQueue.shift() ?? fixture.decisions.skip
      }
      return innerQueue.shift() ?? fixture.decisions.innerSkip
    },
    sendDm: async ({ uid, text }) => { sent.push({ channel: 'dm', uid, text }); return { ok: true } },
    sendMain: async ({ text }) => { sent.push({ channel: 'main', text }); return { ok: true } },
    canMain: () => true,
    now: () => clock,
    logger: { warn() {} },
  })
  const advance = ms => { clock += ms }
  return {
    mod: loaded.mod, recall, calls, sent, dataDir, advance,
    setEvents: e => { events = e },
    setMemories: m => { memories = m },
    setClock: t => { clock = t; emotion = { ...emotion, updatedAt: new Date(clock).toISOString() } },
    mutateConfig: patch => { config = { ...config, ...patch } },
    refreshEmotion: () => { emotion = { ...emotion, updatedAt: new Date(clock).toISOString() } },
    setState: patch => { Object.assign(state, patch) },
  }
}

test('T10 S10 默认未启用：emotionRecallEnabled 缺省时不调用模型也不发送', async t => {
  const h = await recallHarness(t, { configOverrides: { emotionRecallEnabled: false } })
  const result = await h.recall.tick()
  assert.equal(result.skipped, 'disabled')
  assert.deepEqual(h.calls, [])
  assert.equal(h.sent.length, 0)
})

test('T10 S10 跨天相关旧记忆：首日分享一次；同日不重复；次日遇新的相关视频可再次自然提起', async t => {
  const h = await recallHarness(t, {
    decisions: [fixture.decisions.shareRainDay1, fixture.decisions.shareRainDay2],
    inner: [fixture.decisions.innerNote],
  })
  // 纯函数复核：只有带证据的旧反思记忆与同标题/同BV的新事件才会配对
  const pairs = h.mod.relatedPairs(fixture.events.day1Related, fixture.memories, new Map(fixture.evidenceRows.map(r => [r.id, r])), Date.parse(fixture.clock.day1), { recentDays: 3, minAgeDays: 2, limit: 12 })
  assert.equal(pairs.length, 1)
  assert.equal(pairs[0].key, 'm-reflect-rain-1:watch:BV1000000001')
  assert.equal(pairs[0].memoryId, 'm-reflect-rain-1')

  const day1 = await h.recall.tick()
  assert.equal(day1.sent, true)
  assert.equal(day1.channel, 'main')
  assert.equal(h.sent.length, 1)
  assert.match(h.sent[0].text, /旧书页和雨声/)
  assert.match(h.sent[0].text, /雨夜旧书页|BV1000000001/)
  assert.ok(h.sent[0].text.length <= 230)

  // 同一事件同日再 tick：已分享的 key 被排除，不会重复分享；只会做一次内部分析且不携带可发送内容
  h.advance(65 * 60_000)
  const again = await h.recall.tick()
  assert.equal(again.skipped, 'no-verified-recurrence')
  assert.equal(h.sent.length, 1)
  assert.equal(h.calls.filter(c => c === 'decision').length, 1)
  const innerCall = h.calls.filter(c => c === 'inner').length
  assert.equal(innerCall, 1)
  assert.equal(again.sent, undefined)

  // 次日：同一旧记忆遇到新的相关视频（不同 BV），每日额度重置后可再次提起
  h.setClock(Date.parse(fixture.clock.day2))
  h.setEvents(fixture.events.day2Related)
  const day2 = await h.recall.tick()
  assert.equal(day2.sent, true)
  assert.equal(h.sent.length, 2)
  assert.match(h.sent[1].text, /旧书页和雨声/)
  assert.match(h.sent[1].text, /BV1000000004/)
})

test('T10 S10 无相关旧经历时保持沉默：内部分析最多一次，不发送；重复上下文不再调用模型', async t => {
  const h = await recallHarness(t, {
    configOverrides: { emotionRecallMainEnabled: false, emotionRecallDmEnabled: true },
    inner: [fixture.decisions.innerNote],
  })
  h.setEvents(fixture.events.unrelated)
  const first = await h.recall.tick()
  assert.equal(first.skipped, 'no-verified-recurrence')
  assert.equal(first.analyzed, true)
  assert.equal(first.sent, undefined)
  assert.equal(first.insight, '今天的选片让心情安静了一点')
  assert.equal(h.sent.length, 0)
  assert.equal(h.calls.length, 1)

  // 同一上下文 1 小时后：仅因同一情绪与上下文被跳过，不重复调用模型
  h.advance(65 * 60_000)
  const second = await h.recall.tick()
  assert.equal(second.skipped, 'emotion-reviewed')
  assert.equal(h.calls.length, 1)
  assert.equal(h.sent.length, 0)
})

test('T10 S10 模型越权决策被拒绝：不存在的记忆 id 或未授权渠道都不发送', async t => {
  const h = await recallHarness(t, {
    decisions: [fixture.decisions.forgedMemory, fixture.decisions.unauthorizedChannel],
    configOverrides: { emotionRecallDailyLimit: 5 },
  })
  const forged = await h.recall.tick()
  assert.equal(forged.skipped, 'model-skipped')
  assert.equal(forged.sent, undefined)
  assert.equal(h.sent.length, 0)

  h.advance(65 * 60_000)
  h.refreshEmotion()
  const channel = await h.recall.tick()
  assert.equal(channel.skipped, 'model-skipped')
  assert.equal(h.sent.length, 0)

  // 纯函数再核对渠道限制：dm 未授权时只允许 main
  const decision = h.mod.parseDecision(fixture.decisions.unauthorizedChannel, [ { key: 'm-reflect-rain-1:watch:BV1000000001', memoryId: 'm-reflect-rain-1' } ], ['main'])
  assert.equal(decision.action, 'skip')
})

test('T10 S10 模型评估期间记忆被遗忘：保持沉默，不发送旧内容', async t => {
  const h = await recallHarness(t, { decisions: [fixture.decisions.shareRainDay1] })
  h.setState({ forgetOnModel: true })
  const result = await h.recall.tick()
  assert.equal(result.ok, true)
  assert.equal(result.skipped, 'memory-no-longer-available')
  assert.equal(result.sent, undefined)
  assert.equal(h.sent.length, 0)
})

test('T10 S10 模型评估期间撤权或配置变化：保持沉默，不发送', async t => {
  const h = await recallHarness(t, { decisions: [fixture.decisions.shareRainDay1] })
  h.setState({ revokeOnModel: true })
  const result = await h.recall.tick()
  assert.equal(result.skipped, 'authorization-changed')
  assert.equal(h.sent.length, 0)
})

test('T10 S11 主动分享频控：去重、敏感拒绝、冷却与每日上限；拒收话题/跨渠道去重仍为已知缺口', async t => {
  assertFixture(outboxFixture)
  const sandbox = await createQQOwnerBridgeSandbox()
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prep-t10-outbox-'))
  t.after(() => {
    sandbox.close()
    try { fs.rmSync(dataDir, { recursive: true, force: true }) } catch { /* ignore */ }
  })
  const { createConservativeMemoryGuard } = await import(pathToFileURL(path.join(process.cwd(), 'overlay', 'dsh-dafeiyu-life', 'lib', 'conservative-memory-guard.mjs')).href)
  let clock = Date.parse('2026-12-30T10:00:00+08:00')
  const guard = createConservativeMemoryGuard({ dataDir: path.join(dataDir, 'policy'), now: () => clock })
  const sent = []
  let sendResult = { ok: true }
  const bridge = sandbox.module.createQQOwnerBridge({
    dataDir: path.join(dataDir, 'bridge'),
    getConfig: () => ({ ...outboxFixture.outbox.config, masterEnabled: true, qqOwnerShareEnabled: true }),
    getOwnerId: () => outboxFixture.ownerUid,
    getVoice: () => '',
    getMemoryGuard: () => guard,
    sendOwnerPrivate: async ({ text }) => { sent.push(text); return sendResult },
    logger: { warn() {} },
    now: () => clock,
  })
  t.after(() => { try { bridge.close() } catch { /* ignore */ } })

  const sensitive = bridge.queueProactive(outboxFixture.outbox.messages.sensitive, { reason: 'life-share', dedupeKey: 's' })
  assert.equal(sensitive.ok, false)
  assert.equal(sensitive.reason, 'sensitive')
  assert.equal(bridge.status().pendingProactive, 0)

  const first = bridge.queueProactive(outboxFixture.outbox.messages.first, { reason: 'life-share', dedupeKey: 'm1' })
  assert.equal(first.ok, true)
  assert.equal(first.queued, true)
  const dup = bridge.queueProactive(outboxFixture.outbox.messages.first, { reason: 'life-share', dedupeKey: 'm1' })
  assert.equal(dup.duplicate, true)
  assert.equal(bridge.status().pendingProactive, 1)

  const flushed = await bridge.flushProactive()
  assert.equal(flushed.sent, 1)
  assert.deepEqual(sent, [outboxFixture.outbox.messages.first])

  // 每日上限（1 条）：队列里再有新分享也不会在同日发出
  bridge.queueProactive(outboxFixture.outbox.messages.second, { reason: 'life-share', dedupeKey: 'm2' })
  clock += 6 * 60_000
  const limited = await bridge.flushProactive()
  assert.equal(limited.skipped, 'daily-limit')
  assert.equal(sent.length, 1)

  // 跨天额度重置后才会发出下一条
  clock += 24 * 60 * 60_000
  const nextDay = await bridge.flushProactive()
  assert.equal(nextDay.sent, 1)
  assert.deepEqual(sent, [outboxFixture.outbox.messages.first, outboxFixture.outbox.messages.second])

  // 已知缺口以夹具显式声明，不伪装为已实现
  assert.deepEqual(outboxFixture.knownGaps.map(g => g.id).sort(), ['G-CROSS-CHANNEL', 'G-REJECT-FEEDBACK'])
})
