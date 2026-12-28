import test from 'node:test'
import assert from 'node:assert/strict'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'

test('后台任务权限：adminUsers 中每位管理员都可从本人私聊进入命令通道', async () => {
  const sent = []
  const runner = new AsyncTaskRunner({
    adminUsers: ['10001', '20002', 30003],
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['message-id'] },
    settings: { enabled: true },
  })

  for (const uid of ['10001', '20002', '30003']) {
    assert.equal(runner.isAdminPrivate('private:' + uid, uid), true)
    const result = await runner.handleCommand({ chatId: 'private:' + uid, userId: uid, text: '/task help' })
    assert.equal(result.handled, true)
    assert.equal(result.ok, true)
  }
  assert.equal(sent.length, 3)
  assert.deepEqual(sent.map(x => x.chatId), ['private:10001', 'private:20002', 'private:30003'])
  await runner.stop()
})

test('后台任务权限：普通用户、身份不匹配的私聊和所有群聊均拒绝', async () => {
  const sent = []
  const runner = new AsyncTaskRunner({
    adminUsers: ['10001', '20002'],
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['message-id'] },
    settings: { enabled: true },
  })

  for (const args of [
    { chatId: 'private:30003', userId: '30003' },
    { chatId: 'private:10001', userId: '20002' },
    { chatId: 'group:90001', userId: '10001', fromGroup: true },
  ]) {
    assert.equal((await runner.handleCommand({ ...args, text: '/task help' })).ok, false)
  }
  assert.equal(sent.length, 0)
  await runner.stop()
})
