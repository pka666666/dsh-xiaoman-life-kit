import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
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


test('后台任务权限：任务 Session 在运行中实时绑定 adminUsers，撤权后立即失去 QQ 工具档位', async () => {
  let admins = ['10001'];
  let releaseIdle;
  let markStarted;
  const started = new Promise(resolve => { markStarted = resolve; });
  const idle = new Promise(resolve => { releaseIdle = resolve; });
  const runner = new AsyncTaskRunner({
    getAdminUsers: () => admins,
    settings: { enabled: true },
    sendToChat: async () => ['message-id'],
    launchAgent: async () => ({
      sessionId: 'onebot-task-runtime-revoke',
      prepare: async () => {},
      start: async () => { markStarted(); },
      whenIdle: async () => idle,
      cancel: () => { releaseIdle(); },
      dispose: async () => {},
    }),
  });

  const accepted = await runner.handleCommand({
    chatId: 'private:10001', userId: '10001', text: '/task 检查项目',
  });
  assert.equal(accepted.ok, true);
  await started;
  const task = runner.tasks.get(accepted.taskId);
  assert.equal(task.sessionId, 'onebot-task-runtime-revoke');
  assert.equal(runner.taskPrivilegeForSession(task.sessionId), true);

  // Replacing the live policy array must revoke the already-running task too.
  admins = [];
  assert.equal(runner.taskPrivilegeForSession(task.sessionId), false);

  await runner.handleCommand({
    chatId: 'private:10001', userId: '10001', text: '/task cancel ' + accepted.taskId,
  });
  await task._done;
  assert.equal(task.status, 'cancelled');
  assert.equal(runner.taskPrivilegeForSession(task.sessionId), false);
  await runner.stop();
});

test('QQ bridge：任务 Session 权限先于普通非 QQ caller 的 trusted fallback', () => {
  const bridge = fs.readFileSync(new URL('../overlay/dsh-onebot-qq/lib/bridge.js', import.meta.url), 'utf8');
  assert.match(bridge, /canEditFiles\(sessionId\)\s*\{\s*const taskPrivilege = this\.asyncTasks\?\.taskPrivilegeForSession\(sessionId\)/);
  assert.match(bridge, /memberToolTier\(sessionId\)\s*\{[\s\S]{0,350}const taskPrivilege = this\.asyncTasks\?\.taskPrivilegeForSession\(sessionId\)[\s\S]{0,200}return taskPrivilege \? 'all' : 'none'/);
});
