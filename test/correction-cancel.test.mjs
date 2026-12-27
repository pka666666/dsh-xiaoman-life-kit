// 离线测试：主人显式纠正/撤回口令取消在途回合（纯逻辑 + 假 chat/agent）。
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const onebotLib = path.join(repoRoot, 'overlay', 'dsh-onebot-qq', 'lib')
const { isExplicitCorrectionCancelText, extractPlainTextFromEvent, applyExplicitCorrectionCancel } = await import(pathToFileURL(path.join(onebotLib, 'correction-cancel.js')).href)

const buildChatId = (kind, target) => kind === 'private' ? 'private:' + target : 'group:' + target
const adminEvent = (text, extra = {}) => ({ post_type: 'message', message_type: 'private', user_id: 100010001, message: [{ type: 'text', data: { text } }], ...extra })

test('纠正口令识别：只认短、整句、纯文本的纠偏话；斜杠命令/普通句子/过长的都不算', () => {
  for (const s of ['不对', '等等', '等一下！', '慢着', '先别回', '别回', '撤回', '当我没说', '算了不用了', '我说错了', '刚才那句不算', '刚才那句作废。', '不对，', ' 别回 ']) assert.equal(isExplicitCorrectionCancelText(s), true, s)
  for (const s of ['不对，我的意思是明天去', '别回我了，我自己来', '/stop', '/reset', '', '今天天气不错', '我不对劲', '等等我想想再说吧好吗？', 'a'.repeat(40)]) assert.equal(isExplicitCorrectionCancelText(s), false, s)
})

test('事件取文本：段数组只接受纯文本；带图片/回复段/CQ 码的返回空', () => {
  assert.equal(extractPlainTextFromEvent(adminEvent('别回')), '别回')
  assert.equal(extractPlainTextFromEvent({ post_type: 'message', message: '别回[CQ:face,id=1]' }), '别回')
  assert.equal(extractPlainTextFromEvent({ post_type: 'message', message: [{ type: 'text', data: { text: '别回' } }, { type: 'image', data: {} }] }), '')
  assert.equal(extractPlainTextFromEvent({ post_type: 'notice' }), '')
})

function fakeChats(status = 'running') {
  const calls = { cancel: [], stopDeferred: [], abandon: [] }
  const agent = { status, cancel(arg) { calls.cancel.push(arg); this.status = 'idle' } }
  const chat = { agent, loopPending: { x: 1 }, loopBuffer: ['part'], pendingTurnRoles: ['admin', 'admin'] }
  return { calls, chat, chats: new Map([['private:100010001', chat], ['group:123456789', chat]]) }
}

test('管理员在运行中的私聊发“别回”：取消在途回合、清残料并吞掉该事件', () => {
  const f = fakeChats()
  const logs = []
  const hit = applyExplicitCorrectionCancel({
    event: adminEvent('别回'), selfId: '999', adminUsers: ['100010001'], chats: f.chats, buildChatId,
    stopDeferredTracking: id => f.calls.stopDeferred.push(id), abandonForegroundWaits: id => f.calls.abandon.push(id), log: (l, m) => logs.push([l, m]),
  })
  assert.equal(hit, true)
  assert.deepEqual(f.calls.cancel, [{ kind: 'user' }])
  assert.equal(f.chat.loopPending, null); assert.deepEqual(f.chat.loopBuffer, []); assert.deepEqual(f.chat.pendingTurnRoles, [])
  assert.deepEqual(f.calls.stopDeferred, ['private:100010001']); assert.deepEqual(f.calls.abandon, ['private:100010001'])
  assert.equal(logs.some(([l, m]) => l === 'info' && /取消在途回合/.test(m)), true)
})

test('非管理员、非运行中、带媒体段、自己发的、普通句：都不拦', () => {
  const cases = [
    { name: '非管理员', ev: adminEvent('别回', { user_id: 20002 }), status: 'running' },
    { name: '非运行中', ev: adminEvent('别回'), status: 'idle' },
    { name: '带图片段', ev: adminEvent('别回', { message: [{ type: 'text', data: { text: '别回' } }, { type: 'image', data: {} }] }), status: 'running' },
    { name: '自己发的', ev: adminEvent('别回', { user_id: 999 }), status: 'running' },
    { name: '普通句', ev: adminEvent('别回我了，我自己来'), status: 'running' },
  ]
  for (const c of cases) {
    const f = fakeChats(c.status)
    const hit = applyExplicitCorrectionCancel({ event: c.ev, selfId: '999', adminUsers: ['100010001', '999'], chats: f.chats, buildChatId, stopDeferredTracking: () => {}, abandonForegroundWaits: () => {} })
    assert.equal(hit, false, c.name); assert.equal(f.calls.cancel.length, 0, c.name)
    assert.equal(f.chat.loopPending !== null, true, c.name)
  }
})

test('群聊里管理员发纠正口令也能取消该群在途回合；取消抛错时返回 false 不崩', () => {
  const f = fakeChats()
  const ev = { post_type: 'message', message_type: 'group', group_id: 123456789, user_id: 100010001, message: [{ type: 'text', data: { text: '等等' } }] }
  assert.equal(applyExplicitCorrectionCancel({ event: ev, selfId: '999', adminUsers: ['100010001'], chats: f.chats, buildChatId }), true)
  assert.equal(f.chat.agent.status, 'idle')
  const broken = fakeChats(); broken.chat.agent.cancel = () => { throw new Error('boom') }
  const logs = []
  assert.equal(applyExplicitCorrectionCancel({ event: adminEvent('撤回'), adminUsers: ['100010001'], chats: broken.chats, buildChatId, log: (l, m) => logs.push([l, m]) }), false)
  assert.equal(logs.some(([l]) => l === 'warn'), true)
})
