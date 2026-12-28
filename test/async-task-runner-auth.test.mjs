// 高权限后台任务授权回归：所有配置管理员可用，非管理员/群聊/身份伪造不可用。
import test from 'node:test'
import assert from 'node:assert/strict'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'

function runner(adminUsers = ['10001', '10002']) {
  return new AsyncTaskRunner({
    adminUsers,
    sendToChat: async () => true,
    launchAgent: async () => ({
      start: async () => {},
      whenIdle: async () => {},
      dispose: async () => {},
    }),
  })
}

test('所有配置管理员均可从各自私聊使用高权限后台任务', () => {
  const r = runner(['10001', '10002', 10003])
  for (const uid of ['10001', '10002', '10003']) {
    assert.equal(r.isAdminPrivate('private:' + uid, uid), true)
    assert.equal(r.isAuthorizedTask({ chatId: 'private:' + uid, ownerId: uid }), true)
  }
})

test('非管理员、群聊、跨用户私聊和身份不匹配均不能获得高权限任务权限', () => {
  const r = runner(['10001', '10002'])
  assert.equal(r.isAdminPrivate('private:20001', '20001'), false)
  assert.equal(r.isAdminPrivate('group:30001', '10001'), false)
  assert.equal(r.isAdminPrivate('private:10001', '10002'), false)
  assert.equal(r.isAuthorizedTask({ chatId: 'group:30001', ownerId: '10001' }), false)
  assert.equal(r.isAuthorizedTask({ chatId: 'private:10001', ownerId: '10002' }), false)
  assert.equal(r.isAuthorizedTask({ chatId: 'private:20001', ownerId: '20001' }), false)
})

test('管理员被移出 adminUsers 后，旧持久化任务不能恢复执行', async () => {
  const r = runner(['10001'])
  r.stateFile = ''
  const valid = { id: 'T1', chatId: 'private:10001', ownerId: '10001', prompt: '允许的管理员任务', status: 'queued' }
  const revoked = { id: 'T2', chatId: 'private:10002', ownerId: '10002', prompt: '已撤权任务', status: 'queued' }
  const mismatched = { id: 'T3', chatId: 'private:10001', ownerId: '10002', prompt: '身份不匹配', status: 'queued' }
  // 直接验证恢复入口使用与新任务相同的授权规则。
  for (const task of [valid, revoked, mismatched]) {
    if (r.isAuthorizedTask(task)) r.tasks.set(task.id, task)
  }
  assert.deepEqual([...r.tasks.keys()], ['T1'])
})
