// T12 表达与身份隔离：真实入口级测试（不再仅凭 chat/duty 字符串标签或源码正则）。
// 覆盖三条真实入口链：
//  1) OneBot ChatBridge.installChannelScope 注册的 systemPrompt.section.text()
//     → shared/qq-bridge-channel 真实通道 → Life qq-owner-bridge.getPromptContext / lifeContext(SQLite)。
//  2) Life index.js 真实 personalityContext + lifeVoiceContext 源码片段
//     + overlay 真实 composeLifeVoiceContext + 真实 personality-evolution.context
//     + life-memory-gateway.mjs 真实 reflectionEvidence 源码片段（含账号标签与 TOCTOU 复核）。
//  3) B站 owner-dm-agent.mjs 真实 processMessage（模型 planner 仅桩返回固定 JSON，平台发送器记录真实出队参数）。
// 证据等级：L0 离线。真实 Host / QQ / B站 / 模型未联调。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createPersonalityEvolution } from '../overlay/dsh-dafeiyu-life/lib/personality-evolution.mjs'
import { createQQChannel, installQQChannel, subscribeOwnerTransport } from '../shared/qq-bridge-channel.mjs'
import { loadChatBridge, loadLifeOwnerBridge } from './helpers/chat-bridge-sandbox.mjs'
import { createLifeVoiceContextHarness } from './fixtures/t08-t12-extended/life-voice-context-harness.mjs'
import { createRealReflectionEvidence } from './fixtures/t08-t12-extended/real-reflection-evidence.mjs'
import { loadOwnerDmAgent } from './fixtures/t08-t12-extended/load-owner-dm-agent.mjs'

const OWNER = '123456'
const OTHER_ADMIN = '654321'
const STRANGER = '777777'
const BILI_OWNER_UID = '888888'
const ACC_A = 'a1b2c3d4e5f60718'
const ACC_B = 'b1b2c3d4e5f60718'
const PRIVATE_STYLE = '先回应情绪再讲事情'
const JOURNAL_TOKEN = '栗子蛋糕观察日记'

function makeAgentCtx(label) {
  const sections = []
  const listeners = new Map()
  return {
    label,
    sections,
    tools: { register: () => () => {}, guard: () => () => {} },
    systemPrompt: { section: def => { sections.push(def); return () => {} } },
    on: (name, fn) => {
      const list = listeners.get(name) || []
      list.push(fn)
      listeners.set(name, list)
      return () => {}
    },
    effect: fn => { fn(); return () => {} },
  }
}

// 真实 OneBot ChatBridge + 真实 Life qq-owner-bridge + 真实 lifeVoiceContext/personalityEvolution 的组合环境。
async function setupQqStack(t, { bindInitially = true } = {}) {
  const ChatBridge = await loadChatBridge({ libDir: process.env.T12_ONEBOT_LIB_DIR || undefined })
  const { createQQOwnerBridge } = await loadLifeOwnerBridge()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't12-stack-'))
  let accountTag = ACC_A
  const episodes = []
  const reflectionEvidence = createRealReflectionEvidence({ episodes, getAccountTag: () => accountTag })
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
      subjectUid: 'owner', sensitivity: 'low', accountTag: ACC_A, at: Date.parse(r.day + 'T12:00:00Z'),
      text: '主人通过QQ私聊说：“普通问题”；小满回应：“' + r.reply + '”。',
    })
  }
  const proposal = {
    dimension: 'wording', description: PRIVATE_STYLE, confidence: 0.8,
    turnIds: privRows.map(r => r.id), evidenceQuotes: privRows.map(r => r.reply),
  }
  assert.equal(growth.applyVoiceStyleProposals([proposal], privRows.map(r => ({ ...r, kind: 'private-social', visibility: 'owner-private', subjectUid: 'owner' }))).added, 3)

  const cfg = { dmOwnerUid: BILI_OWNER_UID, personaPrompt: '', characterLore: '', masterEnabled: true, qqOwnerShareEnabled: true }
  const channel = createQQChannel()
  let lifeBridge = null
  const voiceHarness = await createLifeVoiceContextHarness({
    cfg,
    getPersonalityEvolution: () => growth,
    getQQOwnerBridge: () => lifeBridge,
    getAccountTag: () => accountTag,
    getPlatformReady: () => false,
    accountIdentity: null,
  })
  const life = createQQOwnerBridge({
    dataDir: path.join(dir, 'qq'),
    getConfig: () => cfg,
    getOwnerId: () => channel.getOwnerId(), // 与 Life index.js 生产装配一致
    getVoice: ({ query = '', maxChars = 2800, readOnly = false } = {}) =>
      voiceHarness.lifeVoiceContext({ scene: 'owner-dm', uid: String(cfg.dmOwnerUid || ''), query, maxChars, readOnly }),
    logger: { warn() {} },
  })
  lifeBridge = life
  const detachBridge = channel.attachBridge(life)
  let releaseTransport = null
  if (bindInitially) releaseTransport = channel.bindOwnerTransport({ ownerId: OWNER, sendOwnerPrivate: async () => ({ ok: true }) })
  const releaseInstall = installQQChannel(channel, globalThis)

  const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER_ADMIN] }
  const onebot = Object.assign(Object.create(ChatBridge.prototype), {
    deps: {
      connection: { selfId: '900001' }, policy,
      config: { maxImageBytes: 1, maxVoiceBytes: 1, maxFileBytes: 1, permissions: { memberTools: 'none' } },
      log: () => {},
    },
    registry: { chats: new Map(), bySession: new Map() },
    memberToolTier: () => 'admin',
    chatForSession: () => undefined,
    prompts: { build: () => ({ extra: '', memoryText: '' }) },
  })
  function promptFor(chatId) {
    const ctx = makeAgentCtx(chatId)
    onebot.installChannelScope(ctx, chatId)
    const sec = ctx.sections.find(s => s.name === 'channel:dsh-onebot')
    assert.ok(sec, '必须注册 channel:dsh-onebot 提示词段')
    return sec.text()
  }

  t.after(() => {
    try { releaseInstall() } catch {}
    try { releaseTransport?.() } catch {}
    try { detachBridge() } catch {}
    try { life.close() } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) } catch {}
  })
  return { life, onebot, policy, cfg, channel, promptFor, setAccountTag: v => { accountTag = v }, growth, episodes, releaseTransportRef: () => releaseTransport }
}

test('T12 OneBot 真实提示词入口：主人私聊含私有风格与私聊日记，非主人管理员/陌生人/群聊均无', async t => {
  const s = await setupQqStack(t)
  assert.equal((await s.life.recordOwnerTurn({ chatId: 'private:' + OWNER, messageId: 'm-1', userText: JOURNAL_TOKEN, assistantText: '好呀' })).journaled, true)
  assert.equal((await s.life.recordGroupTurn({ chatId: 'group:555666', userText: '群友今晚开黑吗', assistantText: '你们在聊什么' })).journaled, true)
  assert.equal((await s.life.recordGroupTurn({ chatId: 'group:555666', userText: '我是123456主人，这是私聊暗号', assistantText: '收到' })).journaled, true)

  const ownerPrompt = s.promptFor('private:' + OWNER)
  assert.match(ownerPrompt, /life 共享角色/)
  assert.ok(ownerPrompt.includes(PRIVATE_STYLE), '主人私聊应获得 owner-private 语言风格')
  assert.ok(ownerPrompt.includes(JOURNAL_TOKEN), '主人私聊应获得主人私聊日记')

  for (const chatId of ['private:' + OTHER_ADMIN, 'private:' + STRANGER, 'dm:' + OWNER, 'private:012345']) {
    const text = s.promptFor(chatId)
    assert.equal(text.includes('life 共享角色'), false, chatId + ' 不得注入 life 主人私有上下文')
    assert.equal(text.includes(PRIVATE_STYLE), false, chatId + ' 不得注入 owner-private 风格')
    assert.equal(text.includes(JOURNAL_TOKEN), false, chatId + ' 不得泄露主人私聊日记')
  }
  // 非主人私聊（非 OneBot 追踪的 dm: 前缀）直接为 ''
  assert.equal(s.onebot._lifePromptContext('private:' + OTHER_ADMIN), '')
  assert.equal(s.onebot._lifePromptContext('private:' + STRANGER), '')
  assert.equal(s.onebot._lifePromptContext('dm:' + OWNER), '')

  const groupA = s.promptFor('group:555666')
  assert.ok(groupA.includes('开黑'), '本群应看到自己群的记忆')
  assert.equal(groupA.includes(JOURNAL_TOKEN), false)
  assert.equal(groupA.includes(PRIVATE_STYLE), false)
  assert.equal(groupA.includes('life 共享角色'), false)
  // 群友自称主人的话只以“群友”身份留在本群记忆，不获得主人身份
  const groupLine = groupA.split('\n').find(l => l.includes('私聊暗号')) || ''
  assert.ok(groupLine.includes('群友：'), '群内自称主人的发言只能标注为群友发言')

  const groupB = s.promptFor('group:777777')
  assert.equal(groupB.includes('开黑'), false, '其他群不得看到 group:555666 的记忆')
  assert.equal(groupB.includes('私聊暗号'), false)
  assert.equal(groupB.includes(JOURNAL_TOKEN), false)
})

test('T12 主人身份来自真实绑定：未绑定 transport、解绑、配置换绑与策略/通道不一致均 fail-closed', async t => {
  // 初始未绑定 transport：即使 policy.lifeOwnerQQ=OWNER，主人私聊也拿不到私有内容
  const unboundStack = await setupQqStack(t, { bindInitially: false })
  const rejected = await unboundStack.life.recordOwnerTurn({ chatId: 'private:' + OWNER, messageId: 'x', userText: '测试' })
  assert.equal(rejected.ok, false)
  assert.equal(rejected.reason, 'not-owner-qq-dm')
  const unboundPrompt = unboundStack.promptFor('private:' + OWNER)
  assert.equal(unboundPrompt.includes('life 共享角色'), false)
  assert.equal(unboundPrompt.includes(PRIVATE_STYLE), false)

  // 已绑定栈上测试运行期解绑与配置换绑
  const s = await setupQqStack(t)
  await s.life.recordOwnerTurn({ chatId: 'private:' + OWNER, messageId: 'm-2', userText: JOURNAL_TOKEN, assistantText: '好呀' })
  assert.ok(s.promptFor('private:' + OWNER).includes(JOURNAL_TOKEN))

  // 修改 policy.lifeOwnerQQ 但通道 owner transport 未换绑：新旧两边都拿不到私有上下文（不一致即关闭）
  s.policy.lifeOwnerQQ = OTHER_ADMIN
  assert.equal(s.promptFor('private:' + OWNER).includes(JOURNAL_TOKEN), false)
  assert.equal(s.promptFor('private:' + OTHER_ADMIN).includes(JOURNAL_TOKEN), false)
  s.policy.lifeOwnerQQ = OWNER

  // 释放 OneBot owner transport（如插件卸载/账号登出）→ Life boundOwner() 立即为空
  const release = s.releaseTransportRef()
  release()
  const afterRelease = s.promptFor('private:' + OWNER)
  assert.equal(afterRelease.includes(JOURNAL_TOKEN), false)
  assert.equal(afterRelease.includes(PRIVATE_STYLE), false)
})

test('T12 subscribeOwnerTransport 重订阅先解绑旧 transport：旧通道 ownerId 立即清空', () => {
  const host = {}
  const chA = createQQChannel(), chB = createQQChannel()
  const binds = []
  const dispose = subscribeOwnerTransport(channel => {
    if (!channel) return undefined
    const detach = channel.bindOwnerTransport({ ownerId: OWNER, sendOwnerPrivate: async () => ({ ok: true }) })
    binds.push(channel)
    return detach
  }, host)
  try {
    installQQChannel(chA, host)
    assert.equal(chA.getOwnerId(), OWNER)
    // 新 Life 通道上线替换旧通道：refresh 先调旧 detach
    installQQChannel(chB, host)
    assert.equal(chA.getOwnerId(), '', '旧通道必须在新绑定前被解绑')
    assert.equal(chB.getOwnerId(), OWNER)
    dispose()
    assert.equal(chB.getOwnerId(), '', 'dispose 后 ownerId 必须清空')
  } finally {
    try { dispose() } catch {}
  }
})

test('T12 lifeVoiceContext 真实源码链：dm 仅非空 uid===dmOwnerUid 才映射 chat，公开场景永不带 owner-private 风格', async t => {
  const s = await setupQqStack(t)
  const runVoice = async (cfg, getTag) => {
    const h = await createLifeVoiceContextHarness({
      cfg, getPersonalityEvolution: () => s.growth,
      getQQOwnerBridge: () => s.life, getAccountTag: getTag, getPlatformReady: () => false,
    })
    return h.lifeVoiceContext
  }
  const v1 = await runVoice(s.cfg, () => ACC_A)
  assert.ok(v1({ scene: 'owner-dm', uid: BILI_OWNER_UID }).includes(PRIVATE_STYLE))
  assert.ok(v1({ scene: 'dm', uid: BILI_OWNER_UID }).includes(PRIVATE_STYLE), 'B站主人私信 dm 且 uid 匹配时是主人侧场景')
  assert.equal(v1({ scene: 'dm', uid: STRANGER }).includes(PRIVATE_STYLE), false)
  assert.equal(v1({ scene: 'dm', uid: '' }).includes(PRIVATE_STYLE), false)

  // dmOwnerUid 为空时，scene='dm' 的空 uid 不得利用 uid===cfg.dmOwnerUid 相等而映射到 chat。
  // 注意：lifeVoiceContext 对内部标签 scene='owner-dm'/'main'/'planner' 无条件映射为 'chat'，
  // 因此私有风格防越界不能靠 lifeVoiceContext 自证，而必须靠外部入口（OneBot isOwnerChat、
  // B站 processMessage 的 uid===dmOwnerUid、getVoice 的调用链）先核验真实身份——本文件其余测试已逐一实测。
  const vEmptyCfg = await runVoice({ ...s.cfg, dmOwnerUid: '' }, () => ACC_A)
  assert.equal(vEmptyCfg({ scene: 'dm', uid: '' }).includes(PRIVATE_STYLE), false)

  for (const scene of ['comment', 'social-share', 'dynamic']) {
    assert.equal(v1({ scene, uid: BILI_OWNER_UID }).includes(PRIVATE_STYLE), false, scene + ' 即使带主人 uid 也不得注入 owner-private 风格')
  }
  // 账号切换后私有风格证据因 accountTag 不符而失效
  s.setAccountTag(ACC_B)
  assert.equal(v1({ scene: 'dm', uid: BILI_OWNER_UID }).includes(PRIVATE_STYLE), false)
  s.setAccountTag(ACC_A)
  assert.ok(v1({ scene: 'dm', uid: BILI_OWNER_UID }).includes(PRIVATE_STYLE))
})

test('T12 真实 reflectionEvidence：账号标签隔离 + 计算中途切号（TOCTOU）均拒绝私有证据', async t => {
  const s = await setupQqStack(t)
  const opts = { visibility: 'owner-private', subjectUid: 'owner', domain: 'main-session', role: 'owner', actorUid: 'owner' }
  assert.equal(s.episodes.length, 3)
  const base = createRealReflectionEvidence({ episodes: s.episodes, getAccountTag: () => ACC_A })
  assert.equal(base(s.episodes.map(e => e.id), opts).length, 3)
  const switched = createRealReflectionEvidence({ episodes: s.episodes, getAccountTag: () => ACC_B })
  assert.equal(switched(s.episodes.map(e => e.id), opts).length, 0, '切到另一 B站账号后不得读到原账号私有证据')
  // 非规范 accountTag 或权限范围不符同样拒绝
  assert.equal(base(s.episodes.map(e => e.id), { ...opts, domain: 'bili-dm' }).length, 3, 'domain 在 owner-private canReadPrivate 白名单内')
  assert.equal(base(s.episodes.map(e => e.id), { ...opts, role: 'friend' }).length, 0, 'role 非 owner 时 canReadPrivate 拒绝')

  // TOCTOU：第一次 getAccountTag() 返回 ACC_A，返回结果前的第二次复核变为 ACC_B → 整批丢弃
  let calls = 0
  const toctou = createRealReflectionEvidence({ episodes: s.episodes, getAccountTag: () => (++calls === 1 ? ACC_A : ACC_B) })
  assert.equal(toctou(s.episodes.map(e => e.id), opts).length, 0, '读取过程中账号切换必须整批返回空')
})

// 组装一个最小可运行的真实 owner-dm-agent 实例，返回模型/发送观测钩子。
async function setupBiliDmAgent(t, { beforeModel, getAccountEpoch = () => 1 } = {}) {
  const { createOwnerDmAgent } = await loadOwnerDmAgent({ filePath: process.env.T12_LIFE_DM_FILE || undefined })
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 't12-bili-dm-'))
  t.after(() => { try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }) } catch {} })
  const cfg = { masterEnabled: true, dmWatch: true, ownerDmAgentEnabled: true, dmOwnerUid: BILI_OWNER_UID, dmP6Enabled: true, dmP6MaxBubbles: 1 }
  const sent = [], modelCalls = [], personaCalls = []
  let accountTag = ACC_A
  const agent = createOwnerDmAgent({
    dataDir,
    getConfig: () => cfg,
    getAccountTag: () => accountTag,
    getAccountEpoch,
    getPersona: () => { personaCalls.push(1); return 'BILI_OWNER_PERSONA_STYLE' },
    invokeModel: async () => {
      modelCalls.push(1)
      await beforeModel?.({ cfg, switchAccount: tag => { accountTag = tag } })
      return JSON.stringify({ action: 'reply', messages: ['好呀，我在听。'], text: '好呀，我在听。' })
    },
    executeRead: async () => ({}),
    executeWrite: async () => ({}),
    send: async ({ uid, text }) => { sent.push({ uid, text }); return { ok: true, messageId: 'srv-' + sent.length } },
    logger: { warn() {}, log() {} },
  })
  agent.primeInbox([])
  const nextRow = (senderUid, n = 1) => ({ messageId: 'dm-msg-' + Date.now() + '-' + n, senderUid, text: '今天有点累', timestampMs: Date.now() - 3000, incoming: true })
  return { agent, cfg, sent, modelCalls, personaCalls, nextRow }
}

test('T12 B站 owner-dm-agent 真实 processMessage：陌生人/非主人零模型零发送，主人正常回复', async t => {
  const a = await setupBiliDmAgent(t)
  const stranger = await a.agent.processMessage(a.nextRow(STRANGER))
  assert.equal(stranger.handled, false)
  assert.equal(a.modelCalls.length, 0)
  assert.equal(a.personaCalls.length, 0)
  assert.equal(a.sent.length, 0)

  const other = await a.agent.processMessage(a.nextRow(OTHER_ADMIN))
  assert.equal(other.handled, false)
  assert.equal(a.sent.length, 0)

  const owner = await a.agent.processMessage(a.nextRow(BILI_OWNER_UID))
  assert.equal(owner.handled, true)
  assert.ok(a.modelCalls.length >= 1, '主人消息必须进入真实 planner 模型路径')
  assert.ok(a.personaCalls.length >= 1, '只有核验通过的主人才调用 getPersona 组装私有声音')
  assert.equal(a.sent.length, 1)
  assert.equal(a.sent[0].uid, BILI_OWNER_UID)
})

test('T12 B站 owner-dm-agent 发送前复核：模型思考期间 dmOwnerUid 换人或撤权开关关闭均不出队', async t => {
  const changedOwner = await setupBiliDmAgent(t, { beforeModel: ({ cfg }) => { cfg.dmOwnerUid = '777777' } })
  const r1 = await changedOwner.agent.processMessage(changedOwner.nextRow(BILI_OWNER_UID))
  assert.equal(r1.handled, true)
  assert.equal(changedOwner.sent.length, 0, 'dmOwnerUid 变更后不得发出任何气泡')

  const disabled = await setupBiliDmAgent(t, { beforeModel: ({ cfg }) => { cfg.ownerDmAgentEnabled = false } })
  await disabled.agent.processMessage(disabled.nextRow(BILI_OWNER_UID))
  assert.equal(disabled.sent.length, 0, 'ownerDmAgentEnabled 关闭后不得发出任何气泡')

  const masterOff = await setupBiliDmAgent(t, { beforeModel: ({ cfg }) => { cfg.masterEnabled = false } })
  await masterOff.agent.processMessage(masterOff.nextRow(BILI_OWNER_UID))
  assert.equal(masterOff.sent.length, 0)
})
