// R4-H08-C 组合联合负例（L0 离线）：T12-A（QQ 撤权闸门）× T12-B（B站账号代次绑定）× S11（安静时段夹具）。
// 三个候选各自专项测试已覆盖单候选行为；本文件只验证跨候选交互：
//   1) QQ 管理员撤权与 B站私信回合互不串扰（不同身份域，各自 fail-closed）；
//   2) B站思考期/写入期切号的如实结算与投影收口，不影响 QQ 主人闸门；
//   3) S11 安静时段与 B站沉默续聊同时失效时各自拦截，静默结束后不集中补推；
//   4) QQ 管理员资格 ≠ B站主人写权限（无共享允许开关）；
//   5) QQ 热重载撤权/恢复与 B站代次切换/新回合独立恢复。
// 被测均为组合分支 overlay 真实字节；宿主/上游依赖按既有夹具惯例最小桩。全部合成号码与临时目录，
// 不联网、不连真实 Host/QQ/B站、不调用真实模型。时区无关：S11 部分用本地日历构造时间戳（同 PR #47 纪律）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { createPersonalityEvolution } from '../overlay/dsh-dafeiyu-life/lib/personality-evolution.mjs'
import { createQQChannel, installQQChannel } from '../shared/qq-bridge-channel.mjs'
import { resolveLifeOwnerId } from '../overlay/dsh-onebot-qq/lib/xiaoman-qq-authority.js'
import { loadChatBridge, loadLifeOwnerBridge } from './helpers/chat-bridge-sandbox.mjs'
import { createLifeVoiceContextHarness } from './fixtures/t08-t12-extended/life-voice-context-harness.mjs'
import { createRealReflectionEvidence } from './fixtures/t08-t12-extended/real-reflection-evidence.mjs'
import { loadOwnerDmAgent } from './fixtures/t08-t12-extended/load-owner-dm-agent.mjs'
import { createRecallHarness } from './fixtures/t08-t12-extended/recall-harness.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const recallFixture = JSON.parse(fs.readFileSync(path.join(here, 'fixtures/prep-t10/s10-life-recall.json'), 'utf8'))

const OWNER = '123456'
const OTHER_ADMIN = '654321'
const GROUP_A = 'group:555666'
const ACC_A = 'a1b2c3d4e5f60718'
const ACC_B = 'b1b2c3d4e5f60718'
const BILI_OWNER = '888888'
const PRIVATE_STYLE = '先回应情绪再讲事情'
const JOURNAL_TOKEN = '栗子蛋糕观察日记'

// ── QQ 侧栈（与 PR #43 专项同构：真实 ChatBridge + 真实 qq-owner-bridge + 共享 Symbol 通道）──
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
  const ChatBridge = await loadChatBridge({ libDir: process.env.T12_ONEBOT_LIB_DIR || undefined })
  const { createQQOwnerBridge } = await loadLifeOwnerBridge()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'h08c-qq-'))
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
  assert.equal((await life.recordOwnerTurn({ chatId: 'private:' + OWNER, messageId: 'h08c-1', userText: JOURNAL_TOKEN, assistantText: '好呀' })).journaled, true)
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

// ── B站侧栈（真实 owner-dm-agent.mjs 字节；投影桩按生产 index.js 适配器纪律复核 isCurrent）──
async function biliStack(t, { step = { action: 'reply', topicState: 'open', messages: ['好呀。'], text: '好呀。' }, writeResult = { ok: true, summary: '已确认点赞' } } = {}) {
  const { createOwnerDmAgent } = await loadOwnerDmAgent({ realisticBurst: true })
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'h08c-bili-'))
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
  const silence = async () => { state.clock += 60 * 60 * 1000; return agent.considerSilence() }
  const flip = (what = 'both') => { if (what === 'tag' || what === 'both') state.tag = ACC_B; if (what === 'epoch' || what === 'both') state.epoch++ }
  return { agent, state, sent, writes, projections, run, silence, flip, cfg }
}

// ── 1) QQ 撤权 × B站在途回合：不同身份域互不串扰 ──
test('H08-C 联合：B站模型思考期间 QQ 撤权，B站原回合照常完成且 QQ 闸门立即关闭', async t => {
  const qq = await qqStack(t)
  const onebot = makeBridge(qq.ChatBridge, qq.policy)
  const ownerText = qq.mountSection(onebot, 'private:' + OWNER)
  assert.ok(hasPrivate(ownerText()), '撤权前主人私聊应有私密上下文')
  const bili = await biliStack(t)
  bili.state.hooks.onModel = () => {
    // B站模型思考期间，QQ 侧原地撤权（与 T12-A 运行期 splice 路径一致）
    qq.policy.adminUsers.splice(qq.policy.adminUsers.indexOf(OWNER), 1)
  }
  const r = await bili.run()
  assert.equal(bili.sent.length, 1, 'QQ 撤权不得拦截 B站同账号原回合')
  assert.equal(r.ok, true)
  assert.equal(bili.state.tag, ACC_A, 'B站账号未被 QQ 撤权改动')
  assert.equal(resolveLifeOwnerId(qq.policy.lifeOwnerQQ, qq.policy.adminUsers), '')
  assert.equal(hasPrivate(ownerText()), false, 'QQ 撤权后同一已挂载段立即关闭私密注入')
  // QQ 恢复授权不依赖 B站任何状态
  qq.policy.adminUsers = [OWNER, OTHER_ADMIN]
  assert.ok(hasPrivate(ownerText()), 'QQ 恢复授权立即恢复，B站代次未变')
  const r2 = await bili.run()
  assert.equal(r2.ok, true, 'QQ 恢复后 B站新回合仍正常')
  assert.equal(bili.sent.length, 2)
})

test('H08-C 联合：B站代次切换不得改动 QQ 主人闸门，QQ 管理员资格不随 B站切号变化', async t => {
  const qq = await qqStack(t)
  const onebot = makeBridge(qq.ChatBridge, qq.policy)
  const ownerText = qq.mountSection(onebot, 'private:' + OWNER)
  const bili = await biliStack(t)
  bili.state.hooks.onModel = () => bili.flip('both')
  const r = await bili.run()
  assert.equal(bili.sent.length, 0, 'B站切号后原回合不得发送')
  assert.equal(r.skipped, 'account-changed')
  assert.deepEqual(qq.policy.adminUsers, [OWNER, OTHER_ADMIN], 'B站切号不得改动 QQ adminUsers')
  assert.ok(hasPrivate(ownerText()), 'B站切号后 QQ 主人私密注入保持（身份域独立）')
  assert.equal(qq.channel.getOwnerId(), OWNER, 'QQ transport 绑定不受 B站切号影响')
})

// ── 2) B站写入期切号：如实结算 + 投影收口，QQ 不受影响 ──
test('H08-C 联合：B站写入派发后切号，已确认写入如实结算、旧回合不投影不发送，QQ 闸门不变', async t => {
  const qq = await qqStack(t)
  const onebot = makeBridge(qq.ChatBridge, qq.policy)
  const ownerText = qq.mountSection(onebot, 'private:' + OWNER)
  const bili = await biliStack(t, { step: { action: 'like', bvid: 'BV1000000001' } })
  bili.state.hooks.onWrite = () => bili.flip('both')
  const r = await bili.run('给 BV1000000001 点赞')
  assert.equal(bili.writes.length, 1, '写入在原绑定下已派发一次')
  assert.equal(r.writeOutcome, 'confirmed', '已确认结果不因后续切号改写为未执行')
  assert.equal(bili.sent.length, 0, '切号后旧回合不得继续发送气泡')
  assert.equal(bili.projections.filter(p => p.kind === 'confirmed-reply').length, 0, '切号后不得向新账号投影已确认回复')
  const priv = bili.projections.filter(p => p.kind === 'private-experience')
  assert.ok(priv.every(p => p.expectedAccountTag === ACC_A), '经历投影只绑定原账号 tag')
  assert.ok(hasPrivate(ownerText()), 'B站写入期切号不影响 QQ 主人闸门')
  // 未知回执同样如实保留，不盲重试
  const bili2 = await biliStack(t, { step: { action: 'like', bvid: 'BV1000000001' }, writeResult: { ok: false, uncertain: true } })
  bili2.state.hooks.onWrite = () => bili2.flip('epoch')
  const r2 = await bili2.run('给 BV1000000001 点赞')
  assert.equal(bili2.writes.length, 1)
  assert.equal(r2.writeOutcome, 'unknown', '未知结果如实标记，不冒充未执行')
  assert.equal(bili2.sent.length, 0)
})

// ── 3) S11 安静时段 × B站沉默续聊：各自拦截、静默后不补推 ──
const atLocal = (dayOffset, hour, minute = 0, second = 0, ms = 0) =>
  new Date(2026, 11, 30 + dayOffset, hour, minute, second, ms).getTime()
const windowConfig = { emotionRecallStartHour: 22, emotionRecallEndHour: 7 }

test('H08-C 联合：安静时段内回忆 0 调用 0 发送，同时 B站沉默续聊遇代次切换亦 0 发送', async t => {
  const recall = await createRecallHarness(t, {
    fixture: recallFixture, decision: recallFixture.decisions.shareRainDay1, configOverrides: windowConfig,
  })
  recall.setClock(atLocal(0, 12, 0))
  const quiet = await recall.recall.tick()
  assert.equal(quiet.skipped, 'quiet-hours', '日间窗口外必须安静')
  assert.equal(recall.calls.length, 0)
  assert.equal(recall.sent.length, 0)
  // 同一时刻 B站沉默续聊在模型思考期切号 → 同样 fail-closed
  const bili = await biliStack(t)
  await bili.run()
  bili.sent.length = 0
  bili.state.hooks.onModel = () => bili.flip('epoch')
  const s = await bili.silence()
  assert.equal(bili.sent.length, 0, '代次切换后沉默续聊不得发送')
  assert.equal(s.reason, 'account-changed')
})

test('H08-C 联合：静默结束后回忆按额度单次分享不集中补推，B站新代次回合独立可用', async t => {
  const recall = await createRecallHarness(t, {
    fixture: recallFixture, decision: recallFixture.decisions.shareRainDay1, configOverrides: windowConfig,
  })
  recall.setClock(atLocal(0, 22, 0, 0, 0))
  const first = await recall.recall.tick()
  assert.equal(first.sent, true, '进入允许窗口后正常分享一次')
  assert.equal(recall.sent.length, 1)
  recall.setClock(atLocal(0, 23, 0))
  await recall.recall.tick()
  assert.equal(recall.sent.length, 1, '静默结束后不得一股脑补推（日额度 1）')
  // B站切号后新回合按新绑定独立处理，不继承旧回合状态
  const bili = await biliStack(t)
  bili.state.hooks.onModel = () => bili.flip('both')
  const old = await bili.run()
  assert.equal(old.skipped, 'account-changed')
  assert.equal(bili.sent.length, 0)
  bili.state.hooks.onModel = null
  const fresh = await bili.run('新的一天')
  assert.equal(fresh.ok, true, '新代次回合按新绑定正常完成')
  assert.equal(bili.sent.length, 1)
  assert.equal(bili.sent[0].tag, ACC_B, '新回合发送绑定新账号')
})

test('H08-C 联合：回忆决策期间跨入静默且 B站沉默续聊在途切号，两道闸门各自拦截互不豁免', async t => {
  const recall = await createRecallHarness(t, {
    fixture: recallFixture, decision: recallFixture.decisions.shareRainDay1, configOverrides: windowConfig,
    onDecisionModel: api => { api.setClock(atLocal(1, 7, 0, 0, 0)) },
  })
  recall.setClock(atLocal(0, 23, 59, 59, 999))
  const crossed = await recall.recall.tick()
  assert.equal(crossed.skipped, 'authorization-changed', '思考期跨入静默必须在发送前拦截')
  assert.deepEqual(recall.calls, ['decision'])
  assert.equal(recall.sent.length, 0)
  // B站侧：正常回合后，沉默续聊模型思考期切号 → 同样 fail-closed，不因回忆侧已拦截而豁免
  const bili = await biliStack(t)
  await bili.run()
  assert.equal(bili.sent.length, 1)
  bili.sent.length = 0
  bili.state.hooks.onModel = () => bili.flip('both')
  const s = await bili.silence()
  assert.equal(bili.sent.length, 0, 'B站切号后沉默续聊仍被拦截')
  assert.equal(s.reason, 'account-changed')
  assert.equal(recall.sent.length, 0, 'B站拦截不得反向触发回忆补发')
})

// ── 4) 权限分离：QQ 管理员 ≠ B站主人写权限 ──
test('H08-C 联合：QQ 其他管理员/普通用户无私密注入，且不能借 QQ 管理员身份派发 B站主人写入', async t => {
  const qq = await qqStack(t)
  const onebot = makeBridge(qq.ChatBridge, qq.policy)
  assert.equal(hasPrivate(qq.mountSection(onebot, 'private:' + OTHER_ADMIN)()), false, '其他管理员不获得主人私密')
  assert.equal(hasPrivate(qq.mountSection(onebot, 'private:777777')()), false, '普通用户不获得主人私密')
  assert.equal(hasPrivate(qq.mountSection(onebot, GROUP_A)()), false, '群聊不获得主人私密')
  // 真实 index.js 的 runOwnerDmAction 适配器切片：actorUid 是 QQ 管理员但非 B站主人 → 拒绝
  const source = fs.readFileSync(path.join(here, '..', 'overlay', 'dsh-dafeiyu-life', 'index.js'), 'utf8')
  const start = source.indexOf('  async function runOwnerDmAction(action){')
  const end = source.indexOf('  // Owner Agent is initialized', start)
  assert.ok(start >= 0 && end > start)
  let writes = 0
  const cfg = { masterEnabled: true, dmWatch: true, ownerDmAgentEnabled: true, ownerDmActionsEnabled: true, dmOwnerUid: BILI_OWNER, flag: true, autoVideoLikeDailyLimit: 5 }
  const ctx = vm.createContext({
    cfg, refreshCfg() {}, accountBinding: { status: () => ({ blocked: false }) }, trustedLifeAccountTag: () => ACC_A,
    OWNER_DM_ACTION_FLAGS: { like: 'flag' }, hasCredential: () => true, parseMaybeJson: x => x,
    call: async () => { writes++; return { ok: true, liked: true } },
  })
  vm.runInContext(source.slice(start, end) + '\nglobalThis.run=runOwnerDmAction', ctx)
  const r = await ctx.run({ type: 'like', actorUid: OTHER_ADMIN, bvid: 'BV1000000001', isCurrent: () => true })
  assert.equal(r.notAttempted, true, 'QQ 管理员资格不能替代 B站主人 UID 核验')
  assert.equal(writes, 0)
  const ok = await ctx.run({ type: 'like', actorUid: BILI_OWNER, bvid: 'BV1000000001', isCurrent: () => true })
  assert.equal(ok.ok, true, 'B站主人本人同账号写入正常')
  assert.equal(writes, 1)
  // QQ adminUsers 清空（fail-closed）不影响 B站同账号主人回合
  qq.policy.adminUsers = []
  assert.equal(hasPrivate(qq.mountSection(onebot, 'private:' + OWNER)()), false)
  const bili = await biliStack(t)
  const br = await bili.run()
  assert.equal(br.ok, true, 'QQ 名单失效不波及 B站独立授权域')
  assert.equal(bili.sent.length, 1)
})

// ── 5) 热重载联合恢复：QQ 撤权重载与 B站代次切换各自独立恢复 ──
test('H08-C 联合：QQ 热重载撤权/重绑恢复与 B站代次切换/新回合恢复互不依赖', async t => {
  const qq = await qqStack(t)
  const onebot = makeBridge(qq.ChatBridge, qq.policy)
  const ownerText = qq.mountSection(onebot, 'private:' + OWNER)
  const bili = await biliStack(t)
  // 同时发生：QQ 配置热重载撤权 + B站在途回合代次切换
  qq.unbindTransport()
  onebot.deps.policy = { lifeOwnerQQ: resolveLifeOwnerId(OWNER, [OTHER_ADMIN]), adminUsers: [OTHER_ADMIN] }
  bili.state.hooks.onModel = () => bili.flip('both')
  assert.equal(qq.channel.getOwnerId(), '')
  assert.equal(hasPrivate(ownerText()), false, '重载撤权后旧段关闭')
  const stale = await bili.run()
  assert.equal(stale.skipped, 'account-changed', 'B站在途回合遇代次切换被拦截')
  bili.state.hooks.onModel = null
  // QQ 单独恢复（B站代次仍为新值）
  qq.bindTransport(OWNER)
  onebot.deps.policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER_ADMIN] }
  assert.ok(hasPrivate(ownerText()), 'QQ 重绑恢复不依赖 B站代次恢复')
  // B站新回合按新绑定独立恢复（QQ 已恢复与否均不影响）
  const fresh = await bili.run()
  assert.equal(fresh.ok, true)
  assert.equal(bili.sent.length, 1)
  assert.equal(bili.sent[0].epoch, 2, '新回合绑定切换后的代次')
  assert.ok(hasPrivate(ownerText()), 'B站新回合发送后 QQ 闸门状态保持')
})