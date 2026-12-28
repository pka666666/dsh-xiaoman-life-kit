// 2026-12-28 回归：主人私聊回合进行中又补发消息（宿主把新消息作为补充指令插话到同一回合）时，
// 原活跃首泡票据不得被 noteIncoming 以 source-changed 作废，否则 onTurnEnd 仍占有该回合却拒绝发送尾段，
// interim 又被跳过 → 模型 completed 且最终可见文本存在却不回复。全程假发送，不连接真实 QQ。
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const onebotLib = path.join(here, '..', 'overlay', 'dsh-onebot-qq', 'lib')
const { StreamFirstReply } = await import(pathToFileURL(path.join(onebotLib, 'stream-first-reply.js')).href)
const tick = async (ms = 0) => new Promise(r => setTimeout(r, ms))
const CHAT = 'private:10001'
const SID = 'sess-main'
const AGENT = { session: { id: SID } }
const okSend = sent => async (_chat, text) => { sent.push(text); return ['fake-' + sent.length] }
const frames = (type, extra = {}) => ({ agent: AGENT, frame: { ...extra, type, attemptId: extra.attemptId ?? 'a1', revision: extra.revision ?? 1, turn: extra.turn ?? 58 } })
const makeCoord = sent => new StreamFirstReply({ sendToChat: okSend(sent), log: () => {}, isOwnerPrivate: id => id === CHAT, isCurrent: () => true, settings: { enabled: true }, now: () => 1000 })

test('真实事故同型：工具步后主人补发被插话，最终 durable 文本在 turn/end 必须发一次', async () => {
  const sent = []
  const coord = makeCoord(sent)
  const t = coord.arm({ chatId: CHAT, sessionId: SID, sourceMessageId: 'src-5801', userId: '10001' })
  assert.ok(t)
  coord.onTurnStart(CHAT, SID, { data: { turn: 58 } })
  // 模型某步只输出 reasoning + tool-call（如 qq_send_text / read_image），没有可见 text 块：不应产生流式首泡。
  coord.onAssistantStream(frames('start', { revision: 1, step: 2 }))
  coord.onAssistantStream(frames('chunk', { revision: 2, step: 2, index: 0, chunk: { type: 'reasoning-delta', text: '思考不发送' } }))
  coord.onAssistantStream(frames('chunk', { revision: 3, step: 2, index: 1, chunk: { type: 'tool-call-delta', id: 'call1', name: 'qq_send_text', argumentsDelta: '{}' } }))
  coord.onAssistantStream(frames('end', { revision: 4, step: 2, index: 2, outcome: { kind: 'committed' } }))
  coord.onAssistantMessage(CHAT, { id: 'am-prog', content: [{ type: 'reasoning', text: '思考' }, { type: 'tool-call', id: 'call1', name: 'qq_send_text' }] }, { turn: 58, step: 2 })
  await t.chain
  // 模拟模型在模型执行工具的进度阶段，主人补发新消息到达 handleInbound（新消息尚未投递、没有新票据）。
  coord.noteIncoming({ chatId: CHAT, userId: '10001', messageId: 'src-5802' })
  assert.equal(t.cancelled, false, '已绑定真实回合的活跃票据不能被新消息 source-changed 取消')
  assert.equal(t.status, 'active')
  // 工具进度由 qq_send_text 自己直达出站，不出现在流式票据的 sentByStep 中。
  sent.push('我先看看图，稍等。')
  // 宿主把新消息作为补充指令插话进同一回合；模型继续工作后在 step 7 产出仅含文字的最终答复并 completed。
  const finalText = '看完了，结论如下：这里只是长度与真实最终答复同型的可见正文，用于验证不会丢尾段。'
  coord.onAssistantStream(frames('start', { attemptId: 'a7', revision: 1, turn: 58, step: 7 }))
  coord.onAssistantStream(frames('chunk', { attemptId: 'a7', revision: 2, turn: 58, step: 7, index: 0, chunk: { type: 'text-delta', text: finalText } }))
  coord.onAssistantStream(frames('end', { attemptId: 'a7', revision: 3, turn: 58, step: 7, index: 1, outcome: { kind: 'committed' } }))
  coord.onAssistantMessage(CHAT, { id: 'am-final', content: [{ type: 'reasoning', text: '思考' }, { type: 'text', text: finalText }] }, { turn: 58, step: 7 })
  assert.equal(coord.onTurnEnd(CHAT, SID, { data: { reason: { kind: 'completed' } } }, 58), true)
  await t.chain
  assert.deepEqual(sent, ['我先看看图，稍等。', finalText], '进度一条 + 最终答复一条：最终答复必须送达')
  assert.equal(t.status, 'done')
  // 迟到/重复事件不再发。
  coord.onAssistantMessage(CHAT, { id: 'am-final', content: [{ type: 'text', text: finalText }] }, { turn: 58, step: 7 })
  coord.onTurnEnd(CHAT, SID, { data: { reason: { kind: 'completed' } } }, 58)
  await tick(10)
  assert.equal(sent.length, 2, '不重复发送最终答复')
})

test('已流式发出首泡后又补发消息：最终答复只补未送达尾段，不重发首泡、不吞尾段', async () => {
  const sent = []
  const coord = makeCoord(sent)
  const t = coord.arm({ chatId: CHAT, sessionId: SID, sourceMessageId: 'src-60', userId: '10001' })
  coord.onTurnStart(CHAT, SID, { data: { turn: 60 } })
  const f = (type, extra = {}) => ({ agent: AGENT, frame: { ...extra, type, attemptId: 'a60', revision: extra.revision ?? 1, turn: 60 } })
  coord.onAssistantStream(f('start', { revision: 1, step: 1 }))
  coord.onAssistantStream(f('chunk', { revision: 2, step: 1, index: 0, chunk: { type: 'text-delta', text: '好的，我查一下。' } }))
  await t.chain
  assert.deepEqual(sent, ['好的，我查一下。'])
  coord.noteIncoming({ chatId: CHAT, userId: '10001', messageId: 'src-61' })
  assert.equal(t.cancelled, false, '已发首泡的活跃票据继续有效')
  coord.onAssistantMessage(CHAT, { id: 'am-60', content: [{ type: 'text', text: '好的，我查一下。马上回来，还有更多。' }] }, { turn: 60, step: 1 })
  assert.equal(coord.onTurnEnd(CHAT, SID, { data: { reason: { kind: 'completed' } } }, 60), true)
  await t.chain
  assert.deepEqual(sent, ['好的，我查一下。', '马上回来，还有更多。'], '只补尾段，首泡不重发，尾段不丢')
})

test('尚未绑定回合的 pending 旧票据被新消息顶掉：保持取消并从 pending 移除，旧回合不被接管', async () => {
  const sent = []
  const coord = makeCoord(sent)
  const tOld = coord.arm({ chatId: CHAT, sessionId: SID, sourceMessageId: 'src-70', userId: '10001' })
  coord.noteIncoming({ chatId: CHAT, userId: '10001', messageId: 'src-71' })
  assert.equal(tOld.cancelled, true, 'pending 旧票据仍被顶掉')
  assert.equal(tOld.cancelReason, 'source-changed')
  assert.equal(coord.pending.has(CHAT), false, '取消的 pending 票据不能留在队列里冒充后续回合的票据')
  assert.equal(coord.onTurnStart(CHAT, SID, { data: { turn: 70 } }), false, '旧回合若仍启动，不由已取消票据接管 → 普通最终回复路径接管')
  assert.equal(coord.ownsChat(CHAT), false)
  // 同一来源消息的提示（如重复事件）不应取消自己的待发票据。
  const tNew = coord.arm({ chatId: CHAT, sessionId: SID, sourceMessageId: 'src-72', userId: '10001' })
  coord.noteIncoming({ chatId: CHAT, userId: '10001', messageId: 'src-72' })
  assert.equal(tNew.cancelled, false, '同一 messageId 不取消自身')
  assert.equal(coord.onTurnStart(CHAT, SID, { data: { turn: 72 } }), true)
  coord.onAssistantMessage(CHAT, { id: 'am-72', content: [{ type: 'text', text: '新消息自己的答复。' }] }, { turn: 72, step: 1 })
  coord.onTurnEnd(CHAT, SID, { data: { reason: { kind: 'completed' } } }, 72)
  await tNew.chain
  assert.deepEqual(sent, ['新消息自己的答复。'], '新消息自己的票据不受影响')
})

test('非 source-changed 的抑制仍有效：撤回仍能阻止发送（安全语义不回退）', async () => {
  const sent = []
  const coord = makeCoord(sent)
  const t = coord.arm({ chatId: CHAT, sessionId: SID, sourceMessageId: 'src-80', userId: '10001' })
  coord.onTurnStart(CHAT, SID, { data: { turn: 80 } })
  coord.noteRecall({ post_type: 'notice', notice_type: 'friend_recall', user_id: '10001', message_id: 'src-80' })
  assert.equal(t.cancelled, true)
  assert.equal(t.cancelReason, 'source-recalled')
  coord.onAssistantMessage(CHAT, { id: 'am-80', content: [{ type: 'text', text: '撤回后不该发出。' }] }, { turn: 80, step: 1 })
  coord.onTurnEnd(CHAT, SID, { data: { reason: { kind: 'completed' } } }, 80)
  await t.chain
  assert.deepEqual(sent, [], '撤回的消息仍然不发送')
})
