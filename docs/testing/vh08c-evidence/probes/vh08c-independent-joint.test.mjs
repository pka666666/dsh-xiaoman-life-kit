// R4-VH08-C 独立验收探针（验收者新增，非实施者用例）：L0 离线联合负例。
// 被测对象：PR #54 固定 SHA 04912042 的 overlay 真实字节（ChatBridge / qq-owner-bridge /
// owner-dm-agent.mjs / index.js runOwnerDmAction vm 切片 / emotion-recall.mjs / qq-proactive-outbox.mjs）。
// 覆盖实施者 8 例联合负例之外的交互：
//   J1 T12-A 式撤权（transport/owner 解绑）× S11 静默结束后 outbox 补发闸门；
//   J2 B站 dmOwnerUid 配置级撤权（非 tag/epoch）在途 × QQ 撤权同时发生；
//   J3 processMessages 多 burst 绑定中断 × 新代次独立恢复；
//   J4 runOwnerDmAction 真实 wire 守卫（MCP 等待/social lane）× QQ 撤权联合与恢复；
//   J5 S11 回忆决策期 × B站代次切换 × 跨入静默边界（双闸门）；
//   J6 迟到发送确认跨过静默结束边界：在途结算 characterization + 无新发起/无补推；
//   J8 撤权后 Life 跟踪闸门（_isLifeTrackedChat/_lifeTrackUser）× 管理员电脑权限分离。
// 全部合成号码与临时目录；不联网、不连真实 Host/QQ/B站、不调用真实模型。
// 时区纪律：时间戳用本地日历构造（同 PR #47），由 run-tz-matrix.mjs 在 4 组 TZ 下验证真实偏移。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { pathToFileURL } from 'node:url'

const REPO = process.env.VH08C_REPO || 'D:/WB/Temp/2026-12-31-13-24-20/repo'
const repoUrl = rel => pathToFileURL(path.join(REPO, rel)).href
const recallFixture = JSON.parse(fs.readFileSync(path.join(REPO, 'test/fixtures/prep-t10/s10-life-recall.json'), 'utf8'))

const OWNER = '123456'
const OTHER_ADMIN = '654321'
const ACC_A = 'a1b2c3d4e5f60718'
const ACC_B = 'b1b2c3d4e5f60718'
const BILI_OWNER = '888888'
const PRIVATE_STYLE = '先回应情绪再讲事情'
const JOURNAL_TOKEN = '栗子蛋糕观察日记'
const atLocal = (dayOffset, hour, minute = 0, second = 0, ms = 0) =>
  new Date(2026, 11, 30 + dayOffset, hour, minute, second, ms).getTime()
const windowConfig = { emotionRecallStartHour: 22, emotionRecallEndHour: 7 }

// ── QQ 侧真实栈（与实施者联合测试同构：真实 ChatBridge + qq-owner-bridge + 共享 Symbol 通道）──
function makeAgentCtx() {
  const sections = []
  return {
    sections,
    tools: { register: () => () => {}, guard: () => () => {} },
    systemPrompt: { section: def => { sections.push(def); return () => {} } },
    on: () => () => {},
    effect: fn => { fn(); return () => {} },
  }
}
function makeBridge(ChatBridge, policy) {
  return Object.assign(Object.create(ChatBridge.prototype), {
    deps: {
      connection: { selfId: '900001' }, policy,
      config: { maxImageBytes: 1, maxVoiceBytes: 1, maxFileBytes: 1, permissions: { memberTools: 'none' } },
      log: () => {},
    },
    registry: { chats: new Map(), bySession: new Map() },
    chatForSession: () => undefined,
    prompts: { build: () => ({ extra: '', memoryText: '' }) },
  })
}
async function qqStack(t) {
  const { loadChatBridge, loadLifeOwnerBridge } = await import(repoUrl('test/helpers/chat-bridge-sandbox.mjs'))
  const { createQQChannel, installQQChannel } = await import(repoUrl('shared/qq-bridge-channel.mjs'))
  const { createPersonalityEvolution } = await import(repoUrl('overlay/dsh-dafeiyu-life/lib/personality-evolution.mjs'))
  const { createLifeVoiceContextHarness } = await import(repoUrl('test/fixtures/t08-t12-extended/life-voice-context-harness.mjs'))
  const { createRealReflectionEvidence } = await import(repoUrl('test/fixtures/t08-t12-extended/real-reflection-evidence.mjs'))
  const ChatBridge = await loadChatBridge({})
  const { createQQOwnerBridge } = await loadLifeOwnerBridge()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08c-qq-'))
  const episodes = []
  const reflectionEvidence = createRealReflectionEvidence({ episodes, getAccountTag: () => ACC_A })
  const growth = createPersonalityEvolution({
    dataDir: path.join(dir, 'growth'), memoryGateway: { reflectionEvidence }, logger: { warn() {} },
  })
  growth.setEnabled(true)
  const privRows = [
    { id: 'e-111111111111111101', key: 'priv-key-0', day: '2026-12-20', reply: '先别急着解释，我听着' },
    { id: 'e-111111111111111102', key: 'priv-key-1', day: '2026-12-21', reply: '听起来你今天很累' },
    { id: 'e-111111111111111103', key: 'priv-key-2', day: '2026-12-22', reply: '那就慢慢来吧' },
  ]
  for (const r of privRows) {
    episodes.push({
      id: r.id, key: r.key, kind: 'private-social', stage: 'clear', visibility: 'owner-private',
      subjectUid: 'owner', sensitivity: 'low', at: Date.parse(r.day + 'T12:00:00Z'),
      text: '主人通过QQ私聊说：“普通问题”；小满回应：“' + r.reply + '”。', accountTag: ACC_A,
    })
  }
  assert.equal(growth.applyVoiceStyleProposals(
    [{ dimension: 'wording', description: PRIVATE_STYLE, confidence: 0.8, turnIds: privRows.map(r => r.id), evidenceQuotes: privRows.map(r => r.reply) }],
    privRows.map(r => ({ ...r, kind: 'private-social', visibility: 'owner-private', subjectUid: 'owner' })),
  ).added, 3)
  const cfg = { dmOwnerUid: BILI_OWNER, personaPrompt: '', characterLore: '', masterEnabled: true, qqOwnerShareEnabled: true }
  const channel = createQQChannel()
  let lifeBridge = null
  const voiceHarness = await createLifeVoiceContextHarness({
    cfg, getPersonalityEvolution: () => growth, getQQOwnerBridge: () => lifeBridge,
    getAccountTag: () => ACC_A, getPlatformReady: () => false, accountIdentity: null,
  })
  const life = createQQOwnerBridge({
    dataDir: path.join(dir, 'qq'), getConfig: () => cfg, getOwnerId: () => channel.getOwnerId(),
    getVoice: ({ query = '', maxChars = 2800, readOnly = false } = {}) =>
      voiceHarness.lifeVoiceContext({ scene: 'owner-dm', uid: String(cfg.dmOwnerUid || ''), query, maxChars, readOnly }),
    logger: { warn() {} },
  })
  lifeBridge = life
  const detachBridge = channel.attachBridge(life)
  let releaseTransport = null
  const bindTransport = ownerId => {
    releaseTransport?.()
    releaseTransport = channel.bindOwnerTransport({ ownerId, sendOwnerPrivate: async () => ({ ok: true }) })
  }
  const unbindTransport = () => { releaseTransport?.(); releaseTransport = null }
  bindTransport(OWNER)
  const releaseInstall = installQQChannel(channel, globalThis)
  assert.equal((await life.recordOwnerTurn({ chatId: 'private:' + OWNER, messageId: 'vh08c-1', userText: JOURNAL_TOKEN, assistantText: '好呀' })).journaled, true)
  const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER_ADMIN] }
  const mountSection = (onebot, chatId) => {
    const ctx = makeAgentCtx()
    onebot.installChannelScope(ctx, chatId)
    const sec = ctx.sections.find(s => s.name === 'channel:dsh-onebot')
    assert.ok(sec, '必须注册 channel:dsh-onebot 提示词段')
    return () => sec.text()
  }
  t.after(() => {
    try { releaseInstall() } catch {}
    unbindTransport()
    try { detachBridge() } catch {}
    try { life.close() } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) } catch {}
  })
  return { ChatBridge, channel, bindTransport, unbindTransport, mountSection, policy }
}
const hasPrivate = text => text.includes(JOURNAL_TOKEN) && text.includes(PRIVATE_STYLE)

// ── B站侧真实 owner-dm-agent 栈（cfg 可变，支持配置级主人 UID 撤权）──
async function biliStack(t, { step = { action: 'reply', topicState: 'open', messages: ['好呀。'], text: '好呀。' }, writeResult = { ok: true, summary: '已确认点赞' } } = {}) {
  const { loadOwnerDmAgent } = await import(repoUrl('test/fixtures/t08-t12-extended/load-owner-dm-agent.mjs'))
  const { createOwnerDmAgent } = await loadOwnerDmAgent({ realisticBurst: true })
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08c-bili-'))
  t.after(() => { try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }) } catch {} })
  const state = { tag: ACC_A, epoch: 1, clock: Date.now(), hooks: {} }
  const sent = [], writes = [], projections = []
  const cfg = {
    masterEnabled: true, dmWatch: true, ownerDmAgentEnabled: true, dmOwnerUid: BILI_OWNER,
    dmP6Enabled: true, dmP6MaxBubbles: 3, ownerDmActionsEnabled: true, ownerDmLikeEnabled: true,
    lifeAgentMode: 'active', ownerSpontaneousChatEnabled: true, ownerDmSilenceFollowupEnabled: true,
  }
  const agent = createOwnerDmAgent({
    dataDir, getConfig: () => cfg, getAccountTag: () => state.tag, getAccountEpoch: () => state.epoch, now: () => state.clock,
    invokeModel: async () => { state.hooks.onModel?.(); return JSON.stringify(step) },
    executeRead: async s => { state.hooks.onRead?.(); return { ok: true } },
    executeWrite: async s => { writes.push({ tag: state.tag, epoch: state.epoch }); state.hooks.onWrite?.(); return writeResult },
    probeOwnerIncoming: async () => { state.hooks.onProbe?.(); return [] },
    send: async ({ text }) => { sent.push({ text, tag: state.tag, epoch: state.epoch }); state.hooks.onSend?.(); return { ok: true, receiptId: 'r-' + sent.length } },
    onConfirmedReply: async p => { if (p.isCurrent?.() !== true) return; projections.push({ kind: 'confirmed-reply', uid: p.uid }) },
    onPrivateExperience: async p => { if (p.isCurrent?.() !== true) return; projections.push({ kind: 'private-experience', uid: p.uid, expectedAccountTag: p.expectedAccountTag }) },
    onTodoSuggested: async p => (p.isCurrent?.() !== true ? { ok: false, notAttempted: true } : { ok: true }),
    reserveOwnerContact: () => ({ ok: true }), settleOwnerContact: () => ({ ok: true }), logger: { warn() {} },
  })
  agent.primeInbox([])
  let seq = 0
  const run = (text = '今天有点累') => agent.processMessage({ incoming: true, senderUid: BILI_OWNER, messageId: 'm' + (++seq), timestampMs: state.clock - 1000, text })
  const flip = (what = 'both') => { if (what === 'tag' || what === 'both') state.tag = ACC_B; if (what === 'epoch' || what === 'both') state.epoch++ }
  return { agent, state, sent, writes, projections, run, flip, cfg }
}

// ── J1：撤权（transport/owner 解绑）× S11 静默结束后 outbox 补发闸门 ──
// 生产入口：qq-owner-bridge.flushProactive → qq-proactive-outbox.flushProactive（resolveSender 动态解析）。
test('VH08-C J1：静默期间撤权解绑，静默结束后 flush 不补发；重绑后按冷却/额度逐条出队', async t => {
  const { createQQOwnerBridgeSandbox } = await import(repoUrl('test/helpers/qq-owner-bridge-runtime-sandbox.mjs'))
  const { createConservativeMemoryGuard } = await import(repoUrl('overlay/dsh-dafeiyu-life/lib/conservative-memory-guard.mjs'))
  const sandbox = await createQQOwnerBridgeSandbox()
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08c-j1-'))
  let clock = atLocal(0, 12, 0, 0)
  const guard = createConservativeMemoryGuard({ dataDir: path.join(dataDir, 'guard'), now: () => clock })
  let bound = true
  const sent = []
  let config = {
    masterEnabled: true, qqOwnerShareEnabled: true, qqOwnerProactiveEnabled: true,
    qqOwnerProactiveCooldownMinutes: 30, qqOwnerProactiveDailyLimit: 5,
  }
  const bridge = sandbox.module.createQQOwnerBridge({
    dataDir: path.join(dataDir, 'bridge'),
    getConfig: () => config,
    getOwnerId: () => (bound ? OWNER : ''),
    getTransport: () => (bound ? { sendOwnerPrivate: async args => { sent.push({ ...args, ownerAtSend: bound ? OWNER : '' }); return { ok: true } } } : null),
    getVoice: () => '',
    getMemoryGuard: () => guard,
    logger: { warn() {} },
    now: () => clock,
  })
  t.after(() => { try { bridge.close() } catch {}; sandbox.close(); try { fs.rmSync(dataDir, { recursive: true, force: true }) } catch {} })
  for (let i = 1; i <= 3; i++) {
    assert.equal(bridge.queueProactive('主人，小满攒下了一件想慢慢讲的小事，编号' + i, { reason: 'life-share', dedupeKey: 'j1-' + i }).queued, true)
  }
  // 本地静默窗口（主动开关关闭）+ 同时撤权解绑
  config = { ...config, qqOwnerProactiveEnabled: false }
  bound = false
  assert.equal((await bridge.flushProactive()).reason, 'disabled')
  assert.equal(sent.length, 0)
  // 静默结束但撤权仍在：不得补发，队列挂起
  config = { ...config, qqOwnerProactiveEnabled: true }
  const revoked = await bridge.flushProactive()
  assert.equal(revoked.reason, 'transport-unavailable')
  assert.equal(sent.length, 0)
  assert.equal(bridge.status().pendingProactive, 3)
  // 重绑恢复：只出队一条，随后连续 flush 受冷却约束不集中补推
  bound = true
  clock += 61_000
  const first = await bridge.flushProactive()
  assert.equal(first.sent, 1)
  assert.equal(sent.length, 1)
  assert.equal(sent[0].ownerAtSend, OWNER)
  for (let i = 0; i < 4; i++) assert.equal((await bridge.flushProactive()).sent ?? 0, 0)
  assert.equal(sent.length, 1)
  assert.equal(bridge.status().pendingProactive, 2)
  clock += 31 * 60_000
  assert.equal((await bridge.flushProactive()).sent, 1)
  assert.equal(sent.length, 2)
  assert.equal((await bridge.flushProactive()).sent ?? 0, 0)
})

// ── J2：B站 dmOwnerUid 配置级撤权在途 × QQ 撤权同时发生 ──
// 生产入口：owner-dm-agent.processMessage 的 turnCurrent（sameAccount && getConfig().dmOwnerUid===uid）。
test('VH08-C J2：模型思考期 B站主人 UID 被撤销且 QQ 同时撤权，两域各自 fail-closed 且恢复独立', async t => {
  const qq = await qqStack(t)
  const onebot = makeBridge(qq.ChatBridge, qq.policy)
  const ownerText = qq.mountSection(onebot, 'private:' + OWNER)
  assert.ok(hasPrivate(ownerText()))
  const bili = await biliStack(t)
  bili.state.hooks.onModel = () => {
    bili.cfg.dmOwnerUid = '999999' // 配置级主人撤权（不同于 tag/epoch 切号）
    qq.policy.adminUsers.splice(qq.policy.adminUsers.indexOf(OWNER), 1)
  }
  const r = await bili.run()
  bili.state.hooks.onModel = null
  assert.equal(r.skipped, 'account-changed')
  assert.equal(r.writeOutcome, 'not-attempted')
  assert.equal(bili.sent.length, 0)
  assert.equal(bili.projections.filter(p => p.kind === 'confirmed-reply').length, 0)
  assert.equal(hasPrivate(ownerText()), false, 'QQ 闸门同时关闭')
  // 恢复互不依赖：先恢复 QQ（B站主人 UID 仍撤销）
  qq.policy.adminUsers = [OWNER, OTHER_ADMIN]
  assert.ok(hasPrivate(ownerText()))
  const stillRevoked = await bili.run()
  assert.equal(stillRevoked.handled, false, '主人 UID 已撤销时旧 UID 来信不再被视为主人回合')
  assert.equal(bili.sent.length, 0)
  // 再恢复 B站主人 UID（QQ 已恢复）
  bili.cfg.dmOwnerUid = BILI_OWNER
  const fresh = await bili.run()
  assert.equal(fresh.ok, true)
  assert.equal(bili.sent.length, 1)
  assert.ok(hasPrivate(ownerText()))
})

test('VH08-C J2b：写入已派发后主人 UID 被撤销，已确认写入如实结算但不发送不投影', async t => {
  const bili = await biliStack(t, { step: { action: 'like', bvid: 'BV1000000001' } })
  bili.state.hooks.onWrite = () => { bili.cfg.dmOwnerUid = '999999' }
  const r = await bili.run('给 BV1000000001 点赞')
  assert.equal(bili.writes.length, 1, '写入在原绑定下派发一次')
  assert.equal(r.writeOutcome, 'confirmed', '已确认结果不因后续撤权改写为未执行')
  assert.equal(r.skipped, 'account-changed')
  assert.equal(bili.sent.length, 0)
  assert.equal(bili.projections.filter(p => p.kind === 'confirmed-reply').length, 0)
  assert.ok(bili.projections.filter(p => p.kind === 'private-experience').every(p => p.expectedAccountTag === ACC_A))
})

// ── J3：processMessages 多 burst 绑定中断 × 新代次独立恢复 ──
// 生产入口：owner-dm-agent.processMessages（一次 captureAccount，逐组 sameAccount 中断）。
test('VH08-C J3：首个 burst 思考期切号，第二个 burst 不得以旧绑定处理；新调用按新绑定独立恢复', async t => {
  const bili = await biliStack(t)
  const t0 = bili.state.clock
  const rows = [
    { incoming: true, senderUid: BILI_OWNER, messageId: 'b1', timestampMs: t0 - 60_000, text: '第一组消息' },
    { incoming: true, senderUid: BILI_OWNER, messageId: 'b2', timestampMs: t0 - 1000, text: '第二组消息' },
  ]
  bili.state.hooks.onModel = () => bili.flip('both')
  const results = await bili.agent.processMessages(rows)
  assert.equal(results.length, 1, '切号后剩余 burst 不再以旧绑定处理')
  assert.equal(results[0].skipped, 'account-changed')
  assert.equal(bili.sent.length, 0)
  // 新代次下重新调用：剩余 burst 按新绑定处理
  bili.state.hooks.onModel = null
  const results2 = await bili.agent.processMessages(rows)
  assert.equal(results2.length, 1, '第一组已结算，只处理剩余第二组')
  assert.equal(results2[0].ok, true)
  assert.equal(bili.sent.length, 1)
  assert.equal(bili.sent[0].tag, ACC_B)
  assert.equal(bili.sent[0].epoch, 2)
})

// ── J4：runOwnerDmAction 真实 wire 守卫 × QQ 撤权联合 ──
// 生产入口：index.js runOwnerDmAction 字节切片；call 桩按生产纪律在派发点复核 isCurrent/beforeDispatch。
async function writeAdapter(t, { switchAt = 'none', unknown = false, onSwitch = null } = {}) {
  const source = fs.readFileSync(path.join(REPO, 'overlay/dsh-dafeiyu-life/index.js'), 'utf8')
  const start = source.indexOf('  async function runOwnerDmAction(action){')
  const end = source.indexOf('  // Owner Agent is initialized', start)
  assert.ok(start >= 0 && end > start)
  let epoch = 1, dispatches = 0, switched = false
  const cfg = { masterEnabled: true, dmWatch: true, ownerDmAgentEnabled: true, ownerDmActionsEnabled: true, dmOwnerUid: BILI_OWNER, flag: true, autoVideoLikeDailyLimit: 5, friendDirectory: '[{"uid":"999999","dm":true}]' }
  const doSwitch = () => { if (switched) return; switched = true; epoch++; onSwitch?.() }
  const ctx = vm.createContext({
    cfg, refreshCfg() {}, accountBinding: { status: () => ({ blocked: false }) }, trustedLifeAccountTag: () => ACC_A,
    OWNER_DM_ACTION_FLAGS: Object.fromEntries(['like', 'message'].map(x => [x, 'flag'])),
    hasCredential: () => true, parseMaybeJson: x => x, normalizeFriendDirectory: x => x,
    lifeSocialWrite: async (_channel, write) => { if (switchAt === 'lane') doSwitch(); return await write() },
    call: async (name, _args, opts) => {
      if (switchAt === 'mcp-wait') doSwitch()
      if (opts?.isCurrent?.() !== true || opts?.beforeDispatch?.() !== true) throw Error('dispatch-refused')
      dispatches++
      if (switchAt === 'admitted') { doSwitch(); if (unknown) throw Error('reply lost') }
      return { ok: true, liked: true, action: 'dm' }
    },
  })
  vm.runInContext(source.slice(start, end) + '\nglobalThis.run=runOwnerDmAction', ctx)
  return {
    run: (type, turnEpoch) => ctx.run({ type, actorUid: BILI_OWNER, uid: '999999', bvid: 'BV1000000001', text: 'test', isCurrent: () => epoch === turnEpoch }),
    dispatches: () => dispatches, epoch: () => epoch,
  }
}

test('VH08-C J4：MCP 等待期 B站切号且 QQ 同时撤权，写入 0 派发 notAttempted；两域恢复后新回合正常', async t => {
  const qq = await qqStack(t)
  const onebot = makeBridge(qq.ChatBridge, qq.policy)
  const ownerText = qq.mountSection(onebot, 'private:' + OWNER)
  const a = await writeAdapter(t, { switchAt: 'mcp-wait', onSwitch: () => qq.policy.adminUsers.splice(qq.policy.adminUsers.indexOf(OWNER), 1) })
  const r = await a.run('like', 1)
  assert.equal(r.notAttempted, true)
  assert.equal(a.dispatches(), 0, 'wire 守卫拒绝后不得派发')
  assert.equal(hasPrivate(ownerText()), false)
  // QQ 单独恢复不改变 B站旧回合结算
  qq.policy.adminUsers = [OWNER, OTHER_ADMIN]
  assert.ok(hasPrivate(ownerText()))
  const stale = await a.run('like', 1)
  assert.equal(stale.notAttempted, true, '旧代次回合不因 QQ 恢复而复活')
  assert.equal(a.dispatches(), 0)
  // B站新代次回合独立恢复
  const fresh = await a.run('like', 2)
  assert.equal(fresh.ok, true)
  assert.equal(a.dispatches(), 1)
})

test('VH08-C J4b：写入已 admitted 后切号且回执丢失，如实 uncertain 不标未执行；social lane 等待期切号则 0 派发', async t => {
  const a = await writeAdapter(t, { switchAt: 'admitted', unknown: true })
  const r = await a.run('like', 1)
  assert.equal(a.dispatches(), 1)
  assert.equal(r.uncertain, true)
  assert.notEqual(r.notAttempted, true, '已发起的未知结果不得冒充未执行')
  const b = await writeAdapter(t, { switchAt: 'lane' })
  const m = await b.run('message', 1)
  assert.equal(m.notAttempted, true)
  assert.equal(b.dispatches(), 0, 'social lane 等待后原回合失效不得派发私信')
})

// ── 回忆模块本地工厂（真实 emotion-recall.mjs 字节；发送器可注入以模拟迟到确认）──
async function makeRecall(t, { decision, onDecisionModel = null, automaticSession = null, configOverrides = {}, sendMain = null, sendDm = null } = {}) {
  const { loadEmotionRecall } = await import(repoUrl('test/fixtures/prep-t10/load-emotion-recall.mjs'))
  const loaded = await loadEmotionRecall()
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08c-recall-'))
  t.after(() => { loaded.cleanup(); try { fs.rmSync(dataDir, { recursive: true, force: true }) } catch {} })
  const lifeMemoryDir = path.join(dataDir, 'life-memory')
  fs.mkdirSync(lifeMemoryDir, { recursive: true })
  fs.writeFileSync(path.join(lifeMemoryDir, 'candidates.json'), JSON.stringify({ candidates: recallFixture.evidenceRows }))
  let clock = atLocal(0, 12, 0)
  let config = { ...recallFixture.config, ...configOverrides }
  let emotion = { enabled: true, mood: 'calm', intensity: 60, updatedAt: new Date(clock).toISOString() }
  let events = recallFixture.events.day1Related
  const calls = [], sent = []
  const api = {
    calls, sent,
    setClock: ms => { clock = ms; emotion = { ...emotion, updatedAt: new Date(clock).toISOString() } },
    mutateConfig: patch => { config = { ...config, ...patch } },
    setEvents: e => { events = e },
  }
  const recall = loaded.mod.createEmotionRecall({
    dataDir,
    ...(automaticSession ? { automaticSession } : {}),
    getConfig: () => config,
    getEmotion: () => emotion,
    getRecentEvents: () => events,
    getMemories: () => recallFixture.memories.map(m => ({ ...m })),
    invokeModel: async prompt => {
      const isDecision = prompt.includes('<verified_candidates>')
      calls.push(isDecision ? 'decision' : 'inner')
      if (!isDecision) return recallFixture.decisions.innerSkip
      onDecisionModel?.(api)
      return typeof decision === 'function' ? decision(api) : decision
    },
    sendDm: sendDm || (async ({ uid, text }) => { sent.push({ channel: 'dm', uid, text }); return { ok: true } }),
    sendMain: sendMain || (async ({ text }) => { sent.push({ channel: 'main', text }); return { ok: true } }),
    canMain: () => true,
    now: () => clock,
    logger: { warn() {} },
  })
  api.recall = recall
  return api
}

// ── J5：回忆决策期 × B站代次切换 × 跨入静默边界 ──
// 生产入口：emotion-recall.tick 的 automaticSession.capture/isCurrent + 发送前 allowedHours 复核。
test('VH08-C J5：回忆决策期代次切换且跨入静默，双闸门 0 发送；新代次次日窗口内单次分享不补推', async t => {
  let epoch = 1
  let flipped = false
  const scope = {
    capture: () => ({ epoch }),
    current: () => ({ epoch }),
    isCurrent: p => Boolean(p && p.epoch === epoch),
    run: async (p, fn) => (scope.isCurrent(p) ? fn() : { ok: false, skipped: 'session-integration-paused' }),
  }
  const h = await makeRecall(t, {
    decision: recallFixture.decisions.shareRainDay1,
    configOverrides: windowConfig,
    automaticSession: scope,
    onDecisionModel: api => { if (!flipped) { flipped = true; epoch++; api.setClock(atLocal(1, 7, 0, 0, 0)) } },
  })
  h.setClock(atLocal(0, 23, 59, 59, 999))
  const crossed = await h.recall.tick()
  assert.equal(crossed.skipped, 'session-integration-paused', '代次切换后旧回合不得发送')
  assert.deepEqual(h.calls, ['decision'])
  assert.equal(h.sent.length, 0)
  // 新代次在次日允许窗口内独立恢复：单次分享，随后不集中补推
  h.setClock(atLocal(1, 22, 0, 0, 0))
  const fresh = await h.recall.tick()
  assert.equal(fresh.sent, true)
  assert.equal(h.sent.length, 1)
  h.setClock(atLocal(1, 23, 0, 0, 0))
  const again = await h.recall.tick()
  assert.notEqual(again.sent, true)
  assert.equal(h.sent.length, 1, '静默结束后不得一股脑补推')
})

// ── J6：迟到发送确认跨过静默结束边界 ──
// 生产入口：emotion-recall.tick 发送前复核 + sendMain 实际确认。characterization：在途结算允许，新发起禁止。
test('VH08-C J6：06:59:59.999 发起的分享确认迟到至 07:00 后，在途如实结算；此后 0 新发起、次日不补推旧候选', async t => {
  let h
  h = await makeRecall(t, {
    decision: api => (h.sent.length === 0 ? recallFixture.decisions.shareRainDay1 : recallFixture.decisions.shareRainDay2),
    configOverrides: windowConfig,
    sendMain: async ({ text }) => {
      h.setClock(atLocal(0, 7, 0, 0, 500)) // 发送确认迟到，跨过静默结束边界
      h.sent.push({ channel: 'main', text, late: true })
      return { ok: true }
    },
  })
  h.setClock(atLocal(0, 6, 59, 59, 999))
  const inflight = await h.recall.tick()
  assert.equal(inflight.sent, true, '窗口内已发起的在途发送按实际确认结算')
  assert.equal(h.sent.length, 1)
  assert.deepEqual(h.calls, ['decision'])
  // 静默已开始：不得再发起任何决策或发送
  const quiet = await h.recall.tick()
  assert.equal(quiet.skipped, 'quiet-hours')
  assert.deepEqual(h.calls, ['decision'], '静默时段内连内部联想模型都不调用')
  assert.equal(h.sent.length, 1)
  // 次日窗口：新候选单次分享（日额度 1），旧候选不重发
  h.setEvents(recallFixture.events.day2Related)
  h.setClock(atLocal(1, 22, 0, 0, 0))
  const nextDay = await h.recall.tick()
  assert.equal(nextDay.sent, true)
  assert.equal(h.sent.length, 2)
  h.setClock(atLocal(1, 23, 0, 0, 0))
  await h.recall.tick()
  assert.equal(h.sent.length, 2, '日额度内不集中补推')
})

// ── J8：撤权后 Life 跟踪闸门 × 管理员电脑权限分离 ──
// 生产入口：ChatBridge._isLifeTrackedChat/_lifeTrackUser/_lifePromptContext + resolveSessionAuthority/resolveToolTier。
test('VH08-C J8：主人被移出 adminUsers 后其私聊不再被 Life 跟踪，其他管理员电脑权限保留，群跟踪不受影响', async t => {
  const qq = await qqStack(t)
  const { resolveSessionAuthority, resolveToolTier } = await import(repoUrl('overlay/dsh-onebot-qq/lib/xiaoman-qq-authority.js'))
  const onebot = makeBridge(qq.ChatBridge, qq.policy)
  const ownerChat = 'private:' + OWNER
  const event = id => ({ data: { source: { kind: 'user' }, content: [{ type: 'text', text: '普通问题 ' + id }], id } })
  const computerTier = q => {
    const sid = 's-' + q, chatId = 'private:' + q
    const chat = { sessionId: sid, activeTurnRole: 'admin', activeTurnUserId: q }
    const admins = Array.isArray(qq.policy.adminUsers) ? qq.policy.adminUsers.map(String) : []
    return resolveToolTier(resolveSessionAuthority({ sessionId: sid, chatId, chat, currentAdmin: admins.includes(q) }), 'none')
  }
  assert.equal(onebot._isLifeTrackedChat(ownerChat), true)
  onebot._lifeTrackUser(ownerChat, event('m1'))
  assert.equal(onebot._lifePendingTurns.get(ownerChat)?.length, 1)
  assert.equal(computerTier(OWNER), 'admin')
  assert.equal(computerTier(OTHER_ADMIN), 'admin')
  // 撤权：跟踪闸门立即关闭，新回合不再入队；电脑权限随 adminUsers 同步
  qq.policy.adminUsers.splice(qq.policy.adminUsers.indexOf(OWNER), 1)
  assert.equal(onebot._isLifeTrackedChat(ownerChat), false)
  onebot._lifeTrackUser(ownerChat, event('m2'))
  assert.equal(onebot._lifePendingTurns.get(ownerChat)?.length ?? 0, 1, '撤权后不得新增跟踪回合')
  assert.equal(onebot._lifePromptContext(ownerChat), '')
  assert.notEqual(computerTier(OWNER), 'admin', '被撤权主人电脑权限同步关闭')
  assert.equal(computerTier(OTHER_ADMIN), 'admin', '其他管理员电脑权限不受影响')
  // 群聊跟踪（公开语境）不随主人撤权关闭；陌生人私聊始终不跟踪
  assert.equal(onebot._isLifeTrackedChat('group:555666'), true)
  assert.equal(onebot._isLifeTrackedChat('private:777777'), false)
  // 恢复授权：跟踪立即恢复
  qq.policy.adminUsers = [OWNER, OTHER_ADMIN]
  assert.equal(onebot._isLifeTrackedChat(ownerChat), true)
  onebot._lifeTrackUser(ownerChat, event('m3'))
  assert.equal(onebot._lifePendingTurns.get(ownerChat)?.length, 2)
  assert.equal(computerTier(OWNER), 'admin')
})