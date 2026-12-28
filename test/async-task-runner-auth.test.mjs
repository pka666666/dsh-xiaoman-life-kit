// 高权限后台任务授权回归：所有配置管理员可用，非管理员/群聊/身份伪造不可用。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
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
  const dir = await mkdtemp(path.join(os.tmpdir(), 'dsh-task-auth-'))
  try {
    const stateFile = path.join(dir, 'tasks.json')
    const tasks = [
      { id: 'T1', chatId: 'private:10001', ownerId: '10001', prompt: '仍有权限', status: 'queued' },
      { id: 'T2', chatId: 'private:10002', ownerId: '10002', prompt: '已撤权', status: 'queued' },
      { id: 'T3', chatId: 'private:10001', ownerId: '10002', prompt: '身份不匹配', status: 'queued' },
    ]
    await writeFile(stateFile, JSON.stringify({ version: 1, nextSeq: 4, tasks }), 'utf8')
    const r = new AsyncTaskRunner({ adminUsers: ['10001'], stateFile, sendToChat: async () => true })
    await r._restore()
    assert.deepEqual([...r.tasks.keys()], ['T1'])
    const saved = JSON.parse(await readFile(stateFile, 'utf8'))
    assert.equal(saved.tasks.length, 3, '恢复时不应擅自覆盖原始审计记录')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
