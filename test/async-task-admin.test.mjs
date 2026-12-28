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


test('后台任务权限：管理员在异步工作区准备期间被撤销，不会启动 Agent', async () => {
  let admins = ['10001'];
  let releasePrepare;
  let markPrepareStarted;
  const prepareStarted = new Promise(resolve => { markPrepareStarted = resolve; });
  const prepareRelease = new Promise(resolve => { releasePrepare = resolve; });
  let starts = 0;
  const runner = new AsyncTaskRunner({
    getAdminUsers: () => admins,
    settings: { enabled: true },
    sendToChat: async () => ['message-id'],
    launchAgent: async () => ({
      sessionId: 'task-session',
      prepare: async () => { markPrepareStarted(); await prepareRelease; },
      start: async () => { starts += 1; },
      cancel: () => {},
      dispose: async () => {},
      whenIdle: async () => {},
    }),
  });

  const accepted = await runner.handleCommand({
    chatId: 'private:10001', userId: '10001', text: '/task 检查项目',
  });
  assert.equal(accepted.ok, true);
  await prepareStarted;
  admins = []; // Replace the policy array, not merely mutate the old array.
  releasePrepare();
  await runner.tasks.get(accepted.taskId)._done;

  assert.equal(starts, 0);
  assert.equal(runner.tasks.get(accepted.taskId).status, 'cancelled');
  assert.match(runner.tasks.get(accepted.taskId).error, /管理员权限已撤销/);
  await runner.stop();
});

test('后台任务生命周期：宿主在工作区准备期间停止，不会迟到启动 Agent', async () => {
  let releasePrepare;
  let markPrepareStarted;
  let markPrepareFinished;
  const prepareStarted = new Promise(resolve => { markPrepareStarted = resolve; });
  const prepareFinished = new Promise(resolve => { markPrepareFinished = resolve; });
  const prepareRelease = new Promise(resolve => { releasePrepare = resolve; });
  let starts = 0;
  const runner = new AsyncTaskRunner({
    adminUsers: ['10001'],
    settings: { enabled: true },
    sendToChat: async () => ['message-id'],
    launchAgent: async () => ({
      sessionId: 'task-session',
      prepare: async () => { markPrepareStarted(); await prepareRelease; markPrepareFinished(); },
      start: async () => { starts += 1; },
      cancel: () => {},
      dispose: async () => {},
      whenIdle: async () => {},
    }),
  });

  const accepted = await runner.handleCommand({
    chatId: 'private:10001', userId: '10001', text: '/task 检查项目',
  });
  assert.equal(accepted.ok, true);
  await prepareStarted;
  await runner.stop();
  releasePrepare();
  await prepareFinished;
  await Promise.resolve();

  assert.equal(starts, 0);
});
