// RED 复现（T12 账号切换）：B站普通文字聊天（未触发 memory_search 等带 validateRecall 的只读工具）
// 在 invokeModel 思考期间发生 B站账号切换（getAccountTag / accountBinding generation 改变）后，
// owner-dm-agent.processMessage 的 beforeSend 只复核 dmOwnerUid 与开关、未复核账号标签/代次，
// 仍调用 send → lifeDmWithReceipt 用当前（新）B站会话发出旧账号上下文生成的私信。
// 对照：同一模块的 considerSilence 在 beforeSend 已检查 getAccountTag()!==scope 并拦截。
// 默认不被 scripts/check-all.mjs 收集；手动：node --test test/repro/t12-bili-account-switch-inflight.repro.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadOwnerDmAgent } from '../fixtures/t08-t12-extended/load-owner-dm-agent.mjs'

const OWNER_UID = '888888'
const ACC_A = 'a1b2c3d4e5f60718'
const ACC_B = 'b1b2c3d4e5f60718'

async function runPlainReply(t, { onModel }) {
  const { createOwnerDmAgent } = await loadOwnerDmAgent({ filePath: process.env.T12_LIFE_DM_FILE || undefined })
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 't12-bili-switch-'))
  t.after(() => { try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 3 }) } catch {} })
  const cfg = { masterEnabled: true, dmWatch: true, ownerDmAgentEnabled: true, dmOwnerUid: OWNER_UID, dmP6Enabled: true, dmP6MaxBubbles: 1 }
  let accountTag = ACC_A, epoch = 1
  const sent = []
  const agent = createOwnerDmAgent({
    dataDir, getConfig: () => cfg,
    getAccountTag: () => accountTag,
    getAccountEpoch: () => epoch,
    getPersona: () => '账号A的私有口吻',
    invokeModel: async () => {
      await onModel?.({
        switchAccount: (tag, gen) => { accountTag = tag; epoch = gen },
      })
      return JSON.stringify({ action: 'reply', messages: ['好呀，我在听。'], text: '好呀，我在听。' })
    },
    executeRead: async () => ({}), executeWrite: async () => ({}),
    send: async ({ uid, text }) => { sent.push({ uid, text }); return { ok: true, messageId: 'srv-' + sent.length } },
    logger: { warn() {} },
  })
  agent.primeInbox([])
  await agent.processMessage({ messageId: 'sw-1', senderUid: OWNER_UID, text: '今天有点累', timestampMs: Date.now() - 2000, incoming: true })
  return { sent }
}

test('T12 账号切换反例：模型思考期间 B站账号切走，普通文字回复不得在新账号下发出', async t => {
  const tagSwitch = await runPlainReply(t, { onModel: ({ switchAccount }) => switchAccount(ACC_B, 2) })
  assert.equal(tagSwitch.sent.length, 0, 'accountTag/generation 已变化，仍发出了旧账号上下文生成的私信：' + JSON.stringify(tagSwitch.sent))
})

test('T12 对照：同账号同代次时普通文字回复正常发出（不破坏主人必要回复能力）', async t => {
  const same = await runPlainReply(t, { onModel: () => {} })
  assert.equal(same.sent.length, 1)
  assert.equal(same.sent[0].uid, OWNER_UID)
})
