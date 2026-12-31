// R4-D08-A：T12-A OneBot 撤权后私密提示词隔离落地专项测试（L0 离线，真实 overlay 字节 + SQLite）。
// 驱动真实 ChatBridge.installChannelScope 注册的 systemPrompt.section.text()、_isOwnerLifePrivateChat、
// currentSessionAuthority 对应的 resolveSessionAuthority/resolveToolTier，以及真实 Life qq-owner-bridge / lifeVoiceContext / personality-evolution。
// 覆盖生产 policy 契约：resolvePolicy 在 apply() 挂载时生成对象（合并 config.adminUsers 与 ONEBOT_ALLOWED_USERS）、
// 配置热重载经插件重启重建 policy/bridge 并重绑 transport，以及运行期对已挂载 scope 的动态读取。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPersonalityEvolution } from '../overlay/dsh-dafeiyu-life/lib/personality-evolution.mjs'
import { createQQChannel, installQQChannel } from '../shared/qq-bridge-channel.mjs'
import { resolveLifeOwnerId, resolveSessionAuthority, resolveToolTier } from '../overlay/dsh-onebot-qq/lib/xiaoman-qq-authority.js'
import { loadChatBridge, loadLifeOwnerBridge } from './helpers/chat-bridge-sandbox.mjs'
import { createLifeVoiceContextHarness } from './fixtures/t08-t12-extended/life-voice-context-harness.mjs'
import { createRealReflectionEvidence } from './fixtures/t08-t12-extended/real-reflection-evidence.mjs'

const ACC_A = 'a1b2c3d4e5f60718'

const OWNER = '123456'
const OTHER_ADMIN = '654321'
const STRANGER = '777777'
const GROUP_A = 'group:555666'
const GROUP_B = 'group:777777'
const PRIVATE_STYLE = '先回应情绪再讲事情'
const JOURNAL_TOKEN = '栗子蛋糕观察日记'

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
    chatForSession: sessionId => undefined,
    prompts: { build: () => ({ extra: '', memoryText: '' }) },
  })
}

async function setupStack(t) {
  const ChatBridge = await loadChatBridge({ libDir: process.env.T12_ONEBOT_LIB_DIR || undefined })
  const { createQQOwnerBridge } = await loadLifeOwnerBridge()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't12-d08a-'))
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

  const cfg = { dmOwnerUid: '888888', personaPrompt: '', characterLore: '', masterEnabled: true, qqOwnerShareEnabled: true }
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

  assert.equal((await life.recordOwnerTurn({ chatId: 'private:' + OWNER, messageId: 'd08a-1', userText: JOURNAL_TOKEN, assistantText: '好呀' })).journaled, true)
  assert.equal((await life.recordGroupTurn({ chatId: GROUP_A, userText: '群友今晚开黑吗', assistantText: '你们在聊什么' })).journaled, true)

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
  return { ChatBridge, life, channel, bindTransport, unbindTransport, mountSection, policy: { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER_ADMIN] } }
}

function assertNoOwnerPrivate(text, label) {
  assert.equal(text.includes(JOURNAL_TOKEN), false, label + '：不得含主人私聊日记')
  assert.equal(text.includes(PRIVATE_STYLE), false, label + '：不得含 owner-private 语言风格')
  assert.equal(text.includes('life 共享角色'), false, label + '：不得含 life 主人私有上下文头')
}

function assertHasOwnerPrivate(text, label) {
  assert.ok(text.includes(JOURNAL_TOKEN), label + '：应含主人私聊日记')
  assert.ok(text.includes(PRIVATE_STYLE), label + '：应含 owner-private 语言风格')
  assert.ok(text.includes('life 共享角色'), label + '：应含 life 主人私有上下文头')
}

test('T12-A 撤权/恢复：已挂载提示词段闭包在原地修改 adminUsers 后立即响应，无需重建 scope', async t => {
  const s = await setupStack(t)
  const policy = s.policy
  const onebot = makeBridge(s.ChatBridge, policy)
  // 授权期间只挂载一次 scope，随后多次复用同一个 section.text()
  const ownerText = s.mountSection(onebot, 'private:' + OWNER)
  assertHasOwnerPrivate(ownerText(), '撤权前主人私聊')
  assert.equal(onebot._isOwnerLifePrivateChat('private:' + OWNER), true)

  // 运行期原地修改数组内容（policy.lifeOwnerQQ 与 transport 绑定仍保持 OWNER）
  policy.adminUsers.splice(policy.adminUsers.indexOf(OWNER), 1)
  assert.equal(policy.lifeOwnerQQ, OWNER)
  assert.equal(s.channel.getOwnerId(), OWNER, '仅原地改 adminUsers 时 transport 仍绑定 OWNER，证明拦截来自补丁复核')
  assert.equal(resolveLifeOwnerId(policy.lifeOwnerQQ, policy.adminUsers), '')
  assert.equal(onebot._isOwnerLifePrivateChat('private:' + OWNER), false)
  assert.equal(onebot._isLifeTrackedChat('private:' + OWNER), false)
  assert.equal(onebot._lifePromptContext('private:' + OWNER), '')
  assertNoOwnerPrivate(ownerText(), '原地撤权后已挂载段')

  // 数组整体重新赋值恢复授权：同一闭包立即恢复
  policy.adminUsers = [OWNER, OTHER_ADMIN]
  assert.equal(onebot._isOwnerLifePrivateChat('private:' + OWNER), true)
  assertHasOwnerPrivate(ownerText(), '恢复授权后同一已挂载段')
})

test('T12-A 策略对象替换与完整热重载路径：重建 policy/bridge、解绑与重绑 transport 契约', async t => {
  const s = await setupStack(t)
  const onebot = makeBridge(s.ChatBridge, s.policy)
  const ownerText = s.mountSection(onebot, 'private:' + OWNER)
  assertHasOwnerPrivate(ownerText(), '初始授权')

  // 1) 运行期替换 deps.policy 为新对象（与 index.js resolvePolicy 输出形态一致：lifeOwnerQQ 经 resolveLifeOwnerId 收敛）
  const rebuiltAdmins = [OTHER_ADMIN]
  onebot.deps.policy = {
    lifeOwnerQQ: resolveLifeOwnerId(OWNER, rebuiltAdmins),
    adminUsers: rebuiltAdmins,
  }
  assert.equal(onebot.deps.policy.lifeOwnerQQ, '')
  assertNoOwnerPrivate(ownerText(), '替换重建 policy 对象后')
  assert.equal(onebot._lifePromptContext('private:' + OWNER), '')

  // 2) 模拟 ONEBOT_ALLOWED_USERS 环境变量合并契约（index.js resolvePolicy: [...config.adminUsers, ...envAdmins]）
  const resolvePolicyMirror = (cfgAdminUsers, cfgLifeOwnerQQ, envAdmins = []) => {
    const adminUsers = [...new Set([...cfgAdminUsers, ...envAdmins])]
    return { adminUsers, lifeOwnerQQ: resolveLifeOwnerId(cfgLifeOwnerQQ, adminUsers) }
  }
  const envKeeps = resolvePolicyMirror([OTHER_ADMIN], OWNER, [OWNER])
  assert.equal(envKeeps.lifeOwnerQQ, OWNER, 'ONEBOT_ALLOWED_USERS 仍含主人时 resolvePolicy 仍认可其有效管理员身份')
  onebot.deps.policy = envKeeps
  assertHasOwnerPrivate(ownerText(), 'env ONEBOT_ALLOWED_USERS 仍授权时')
  onebot.deps.policy = resolvePolicyMirror([OTHER_ADMIN], OWNER, [])
  assertNoOwnerPrivate(ownerText(), 'config 与 env 均移除后')

  // 3) 完整配置热重载（settings-remote configEditor.edit -> REMOTE_EFFECT='restart' 插件重启）：
  //    旧 bridge stop 释放 transport 绑定；新 apply() 用新 config 生成 policy 并新建 bridge；lifeOwnerQQ 为空时不重绑。
  s.unbindTransport()
  assert.equal(s.channel.getOwnerId(), '')
  const reloadedBridge = makeBridge(s.ChatBridge, resolvePolicyMirror([OTHER_ADMIN], OWNER, []))
  assert.equal(reloadedBridge.deps.policy.lifeOwnerQQ, '')
  const reloadedOwnerText = s.mountSection(reloadedBridge, 'private:' + OWNER)
  assertNoOwnerPrivate(reloadedOwnerText(), '完整重启重载（撤权配置）后新 bridge 段')
  assert.equal(reloadedBridge._lifePromptContext('private:' + OWNER), '')

  // 重新授权并走重载重绑路径：恢复提示词注入
  s.bindTransport(OWNER)
  const regrantedBridge = makeBridge(s.ChatBridge, resolvePolicyMirror([OWNER, OTHER_ADMIN], OWNER, []))
  assertHasOwnerPrivate(s.mountSection(regrantedBridge, 'private:' + OWNER)(), '重载并重新绑定后恢复主人私密提示词')
})

test('T12-A 正负例矩阵：空/未定义/null/非数组 adminUsers、其他管理员、普通用户、群聊与 adminUsers[0] 顺序', async t => {
  const s = await setupStack(t)
  // adminUsers[0] 是 OTHER_ADMIN，lifeOwnerQQ 是 OWNER：私密上下文只认 lifeOwnerQQ，不认名单首位
  const policy = { lifeOwnerQQ: OWNER, adminUsers: [OTHER_ADMIN, OWNER] }
  const onebot = makeBridge(s.ChatBridge, policy)
  const ownerText = s.mountSection(onebot, 'private:' + OWNER)
  const otherText = s.mountSection(onebot, 'private:' + OTHER_ADMIN)
  const strangerText = s.mountSection(onebot, 'private:' + STRANGER)
  const groupAText = s.mountSection(onebot, GROUP_A)
  const groupBText = s.mountSection(onebot, GROUP_B)

  assertHasOwnerPrivate(ownerText(), '主人在名单第二位仍按 lifeOwnerQQ 识别')
  for (const [label, fn] of [['其他管理员', otherText], ['普通用户', strangerText], ['群A', groupAText], ['群B', groupBText]]) {
    assertNoOwnerPrivate(fn(), '撤权前' + label)
  }
  assert.ok(groupAText().includes('开黑'), '本群可读本群近期记忆')

  for (const bad of [[], undefined, null, '123456', 123]) {
    policy.adminUsers = bad
    assert.equal(onebot._isOwnerLifePrivateChat('private:' + OWNER), false, String(bad) + ' 时谓词 fail-closed')
    assert.equal(onebot._lifePromptContext('private:' + OWNER), '')
    assertNoOwnerPrivate(ownerText(), '异常 adminUsers=' + String(bad))
    assertNoOwnerPrivate(otherText(), '其他管理员 adminUsers=' + String(bad))
    assertNoOwnerPrivate(strangerText(), '普通用户 adminUsers=' + String(bad))
    assertNoOwnerPrivate(groupAText(), '群聊 adminUsers=' + String(bad))
  }
  // 缺省（delete）adminUsers 属性同样 fail-closed
  policy.adminUsers = [OWNER, OTHER_ADMIN]
  delete policy.adminUsers
  assertNoOwnerPrivate(ownerText(), 'delete adminUsers')

  // 正常撤权（仅移出主人、保留其他管理员）：群A 本群记忆仍正常，且不串到群B
  policy.adminUsers = [OTHER_ADMIN]
  assert.ok(groupAText().includes('开黑'))
  assert.equal(groupBText().includes('开黑'), false, '群B 不得看到群A 记忆')
  assertNoOwnerPrivate(otherText(), '保留的其他管理员仍不获得主人私密内容')
})

test('T12-A 身份分离：管理员电脑操作权限（resolveToolTier）与 Life 主人私密身份独立裁决', async t => {
  const s = await setupStack(t)
  const policy = { lifeOwnerQQ: OWNER, adminUsers: [OTHER_ADMIN, OWNER] }
  const onebot = makeBridge(s.ChatBridge, policy)
  const computerTier = qq => {
    // 与 bridge.js currentSessionAuthority 相同的数据与判定：按当前 policy.adminUsers 核验 activeTurnUserId
    const sid = 's-' + qq, chatId = 'private:' + qq
    const chat = { sessionId: sid, activeTurnRole: 'admin', activeTurnUserId: qq }
    const admins = Array.isArray(policy.adminUsers) ? policy.adminUsers.map(String) : []
    const authority = resolveSessionAuthority({ sessionId: sid, chatId, chat, currentAdmin: admins.includes(qq) })
    return resolveToolTier(authority, 'none')
  }
  assert.equal(computerTier(OTHER_ADMIN), 'admin')
  assert.equal(computerTier(OWNER), 'admin')
  assertNoOwnerPrivate(s.mountSection(onebot, 'private:' + OTHER_ADMIN)(), '其他管理员电脑权限不附带主人私密记忆')

  // 仅清空 lifeOwnerQQ 而保留 adminUsers：主人仍保有电脑操作管理员权限，但主人私密提示词关闭
  policy.lifeOwnerQQ = ''
  assert.equal(computerTier(OWNER), 'admin', '清空 lifeOwnerQQ 不应改动 adminUsers 的电脑操作权限')
  assert.equal(onebot._isOwnerLifePrivateChat('private:' + OWNER), false)
  assertNoOwnerPrivate(s.mountSection(onebot, 'private:' + OWNER)(), 'lifeOwnerQQ 清空但电脑管理员保留')

  // 将 OWNER 移出 adminUsers：OWNER 的电脑管理员资格随之关闭，其他管理员电脑权限不受影响且仍无主人私密提示词
  policy.lifeOwnerQQ = OWNER
  policy.adminUsers = [OTHER_ADMIN]
  assert.notEqual(computerTier(OWNER), 'admin', 'OWNER 移出 adminUsers 后电脑管理员权限同步关闭')
  assert.equal(computerTier(OTHER_ADMIN), 'admin', '其他管理员电脑权限不受影响')
  assertNoOwnerPrivate(s.mountSection(onebot, 'private:' + OWNER)(), 'OWNER 移出 adminUsers 后无私密注入')
  assertNoOwnerPrivate(s.mountSection(onebot, 'private:' + OTHER_ADMIN)(), '其他管理员仍无主人私密注入')
})
