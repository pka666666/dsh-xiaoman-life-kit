// RED 复现（T12 身份/权限撤权）：把 lifeOwnerQQ 移出 policy.adminUsers 后，
// OneBot 自身 canonical 规则 resolveLifeOwnerId 已判定其不再是有效主人，
// 且主动私信发送 canCommit、_ownerAgreementBinding 都按撤权关闭；
// 但 ChatBridge 的 systemPrompt.section.text() 与 _lifePromptContext 仍注入主人私有风格与私聊日记。
// 默认不被 scripts/check-all.mjs 收集；手动：node --test test/repro/t12-owner-admin-revoke.repro.mjs
// 设置 T12_ONEBOT_LIB_DIR 可指向应用候选补丁后的 OneBot lib 目录做隔离 RED→GREEN 验证。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPersonalityEvolution } from '../../overlay/dsh-dafeiyu-life/lib/personality-evolution.mjs'
import { createQQChannel, installQQChannel } from '../../shared/qq-bridge-channel.mjs'
import { resolveLifeOwnerId } from '../../overlay/dsh-onebot-qq/lib/xiaoman-qq-authority.js'
import { loadChatBridge, loadLifeOwnerBridge } from '../helpers/chat-bridge-sandbox.mjs'
import { createLifeVoiceContextHarness } from '../fixtures/t08-t12-extended/life-voice-context-harness.mjs'

const OWNER = '123456'
const OTHER = '654321'

test('T12 撤权反例：lifeOwnerQQ 移出 adminUsers 后，提示词不得继续注入主人私有风格与私聊日记', async t => {
  const ChatBridge = await loadChatBridge({ libDir: process.env.T12_ONEBOT_LIB_DIR || undefined })
  const { createQQOwnerBridge } = await loadLifeOwnerBridge()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't12-revoke-'))
  const episodes = []
  const growth = createPersonalityEvolution({
    dataDir: path.join(dir, 'growth'),
    memoryGateway: { reflectionEvidence: (ids, opts = {}) => episodes.filter(e => ids.includes(e.id) && (!opts.visibility || e.visibility === opts.visibility)) },
    logger: { warn() {} },
  })
  growth.setEnabled(true)
  const privRows = [
    { id: 'e-333333333333333301', key: 'rk-0', day: '2026-12-20', reply: '先别急着解释，我听着' },
    { id: 'e-333333333333333302', key: 'rk-1', day: '2026-12-21', reply: '听起来你今天很累' },
    { id: 'e-333333333333333303', key: 'rk-2', day: '2026-12-22', reply: '那就慢慢来吧' },
  ]
  for (const r of privRows) {
    episodes.push({
      id: r.id, key: r.key, kind: 'private-social', stage: 'clear', visibility: 'owner-private',
      subjectUid: 'owner', sensitivity: 'low', at: Date.parse(r.day + 'T12:00:00Z'),
      text: '主人通过QQ私聊说：“普通问题”；小满回应：“' + r.reply + '”。',
    })
  }
  growth.applyVoiceStyleProposals(
    [{ dimension: 'wording', description: '先回应情绪再讲事情', confidence: 0.8, turnIds: privRows.map(r => r.id), evidenceQuotes: privRows.map(r => r.reply) }],
    privRows.map(r => ({ ...r, kind: 'private-social', visibility: 'owner-private', subjectUid: 'owner' })),
  )

  const cfg = { dmOwnerUid: '888888', personaPrompt: '', characterLore: '', masterEnabled: true, qqOwnerShareEnabled: true }
  const channel = createQQChannel()
  let life = null
  const voiceHarness = await createLifeVoiceContextHarness({
    cfg, getPersonalityEvolution: () => growth, getQQOwnerBridge: () => life, getAccountTag: () => '',
  })
  life = createQQOwnerBridge({
    dataDir: path.join(dir, 'qq'), getConfig: () => cfg, getOwnerId: () => channel.getOwnerId(),
    getVoice: ({ query = '', maxChars = 2800, readOnly = false } = {}) =>
      voiceHarness.lifeVoiceContext({ scene: 'owner-dm', uid: String(cfg.dmOwnerUid || ''), query, maxChars, readOnly }),
    logger: { warn() {} },
  })
  channel.attachBridge(life)
  const releaseTransport = channel.bindOwnerTransport({ ownerId: OWNER, sendOwnerPrivate: async () => ({ ok: true }) })
  const releaseInstall = installQQChannel(channel, globalThis)
  t.after(() => {
    try { releaseInstall() } catch {}
    try { releaseTransport() } catch {}
    try { life.close() } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) } catch {}
  })
  await life.recordOwnerTurn({ chatId: 'private:' + OWNER, messageId: 'rv-1', userText: '撤权私聊日记标记-栗子蛋糕', assistantText: '收到' })

  const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER] }
  const onebot = Object.assign(Object.create(ChatBridge.prototype), {
    deps: { connection: { selfId: '900001' }, policy, config: { maxImageBytes: 1, maxVoiceBytes: 1, maxFileBytes: 1, permissions: { memberTools: 'none' } }, log: () => {} },
    registry: { chats: new Map(), bySession: new Map() },
    memberToolTier: () => 'admin', chatForSession: () => undefined,
    prompts: { build: () => ({ extra: '', memoryText: '' }) },
  })
  const renderSection = chatId => {
    const sections = []
    const ctx = {
      tools: { register: () => () => {}, guard: () => () => {} },
      systemPrompt: { section: d => { sections.push(d); return () => {} } },
      on: () => () => {}, effect: fn => { fn(); return () => {} },
    }
    onebot.installChannelScope(ctx, chatId)
    return sections.find(s => s.name === 'channel:dsh-onebot').text()
  }
  // 撤权前确实注入
  assert.ok(renderSection('private:' + OWNER).includes('栗子蛋糕'), '前置条件：撤权前主人私聊有私有上下文')

  // 运行期撤权：把主人移出 adminUsers（与生产 resolveLifeOwnerId / canCommit / 协议工具撤销同一语义）
  policy.adminUsers = [OTHER]
  assert.equal(resolveLifeOwnerId(policy.lifeOwnerQQ, policy.adminUsers), '', 'OneBot canonical 规则已认定无有效 lifeOwner')

  const after = renderSection('private:' + OWNER)
  assert.equal(after.includes('栗子蛋糕'), false, '撤权后 systemPrompt.section.text() 仍泄露主人私聊日记')
  assert.equal(after.includes('先回应情绪再讲事情'), false, '撤权后仍注入 owner-private 语言风格')
  assert.equal(onebot._lifePromptContext('private:' + OWNER).includes('栗子蛋糕'), false, '_lifePromptContext 撤权后仍返回私有上下文')
})
