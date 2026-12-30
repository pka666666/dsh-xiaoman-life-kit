// G-REJECT-FEEDBACK RED 复现（S10/T10：使用者不感兴趣/拒收后不继续推，仍可保有自己的兴趣）。
// 运行：node --test test/repro/t10-share-reject-feedback.repro.mjs
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createQQOwnerBridgeSandbox } from '../helpers/qq-owner-bridge-runtime-sandbox.mjs'
import { cleanupDir } from '../fixtures/prep-t08-t11/load-facade.mjs'

async function harness(t) {
  const sandbox = await createQQOwnerBridgeSandbox()
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'repro-reject-'))
  let clock = new Date(2026, 11, 30, 10, 0, 0).getTime()
  const { createConservativeMemoryGuard } = await import(pathToFileURL(path.resolve(process.cwd(), 'overlay/dsh-dafeiyu-life/lib/conservative-memory-guard.mjs')).href)
  const guard = createConservativeMemoryGuard({ dataDir: path.join(dataDir, 'guard'), now: () => clock })
  const sent = []
  const bridge = sandbox.module.createQQOwnerBridge({
    dataDir,
    getConfig: () => ({
      masterEnabled: true, qqOwnerShareEnabled: true, qqOwnerProactiveEnabled: true,
      qqOwnerProactiveCooldownMinutes: 5, qqOwnerProactiveDailyLimit: 5,
    }),
    getOwnerId: () => '123456',
    getVoice: () => '',
    getMemoryGuard: () => guard,
    sendOwnerPrivate: async ({ text }) => { sent.push(text); return { ok: true } },
    logger: { warn() {} },
    now: () => clock,
  })
  t.after(() => {
    try { bridge.close() } catch { /* ignore */ }
    sandbox.close()
    cleanupDir(dataDir)
  })
  return { bridge, sent, advance: ms => { clock += ms } }
}

test('G-REJECT-FEEDBACK RED：主人明确说不要再推某话题后，同话题主动分享仍在出队时发出', async t => {
  const h = await harness(t)
  const turn = await h.bridge.recordOwnerTurn({
    chatId: 'private:123456', messageId: 'reject-1',
    userText: '以后别再给我推乌龙茶了，这个分享我不爱看。',
    assistantText: '好，我记住啦，之后不主动跟你讲这个了。', at: Date.now(),
  })
  assert.equal(turn.ok, true)
  assert.equal(turn.redacted, false, '主人拒收原话应正常进入主人私聊记录而非被敏感分类吞掉')

  // 随后自主分享队列里出现同话题内容：预期在发送前因主人拒收而被抑制
  const q = h.bridge.queueProactive('主人，小满今天发现了一个关于乌龙茶的有趣小知识，想讲给你听。', { reason: 'life-share', dedupeKey: 'tea-after-reject' })
  assert.equal(q.queued, true)
  h.advance(6 * 60_000)
  const flushed = await h.bridge.flushProactive()
  assert.equal(flushed.sent ?? 0, 0, 'S10 期望：用户明确拒收某话题后不再向该收件人推送该话题')
  assert.deepEqual(h.sent, [])
})

test('对照（当前已满足）：用户拒收分享不等于抹除已有兴趣/生活事实记忆', async t => {
  const h = await harness(t)
  // 桥接层本身不因拒收删除既有 SQLite 群/主人日志以外的兴趣记录；这里验证 outbox/日志不被清空
  const turn = await h.bridge.recordOwnerTurn({
    chatId: 'private:123456', messageId: 'reject-2',
    userText: '以后别再给我推乌龙茶了。', assistantText: '好。', at: Date.now(),
  })
  assert.equal(turn.ok, true)
  assert.equal(h.bridge.status().pendingProactive, 0)
  // 拒收仅针对对外推送，不应在队列里凭空制造替代分享
  assert.deepEqual(h.sent, [])
})
