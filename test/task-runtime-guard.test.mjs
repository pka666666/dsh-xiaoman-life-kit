import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { registerHooks } from 'node:module';
const runtimeContextUrl = new URL('../shared/runtime-context.mjs', import.meta.url).href;
const hook = registerHooks({ resolve(spec, context, next) {
  if (spec.endsWith('/shared/runtime-context.mjs') || spec === '../../../../../shared/runtime-context.mjs') return { shortCircuit: true, url: runtimeContextUrl };
  return next(spec, context);
} });
const { createTaskRuntimeGuard } = await import('../overlay/dsh-onebot-qq/lib/task-profile.js');
hook.deregister();
import { createRuntimeContextV1, validateRuntimeContextV1 } from '../shared/runtime-context.mjs';

function fixture() {
  let admins = ['10001'], botId = 'bot-01', stopping = false, connection = { id: 'socket-1' }, generation = 7;
  const task = { id: 'T1', ownerId: '10001', chatId: 'private:10001', status: 'running', cancelRequested: false, timeoutAt: 2000 };
  const runtimeContext = createRuntimeContextV1({ actor: { id: '10001', source: 'qq-private' }, channel: 'qq', conversation: { id: 'private:10001', kind: 'private' }, account: { id: 'bot-01', generation }, session: { id: 'onebot-task-session-1', generation: 1 }, task: { id: 'T1', createdAt: 500, deadlineAt: 2000 }, lifecycle: 'running' });
  const guard = createTaskRuntimeGuard({ task, sessionId: 'onebot-task-session-1', expectedBotId: 'bot-01', expectedConnection: connection, runtimeContext, validateRuntimeContext: validateRuntimeContextV1, expectedAccountGeneration: generation,
    getCurrentAccountGeneration: () => generation, getAdminUsers: () => admins, getCurrentBotId: () => botId, getCurrentConnection: () => connection, isStopping: () => stopping, now: () => 1000 });
  const execution = { agent: { session: { id: 'onebot-task-session-1' } }, signal: new AbortController().signal };
  return { task, runtimeContext, guard, execution, setAdmins: v => { admins = v; }, setBotId: v => { botId = v; }, setConnection: v => { connection = v; }, setGeneration: v => { generation = v; }, setStopping: v => { stopping = v; } };
}

test('task runtime guard allows the exact active admin-owned QQ task Session', () => {
  const f = fixture(); assert.equal(f.guard(f.execution), undefined);
});
test('task runtime guard rechecks adminUsers on every tool dispatch', () => {
  const f = fixture(); assert.equal(f.guard(f.execution), undefined); f.setAdmins([]);
  assert.match(f.guard(f.execution), /管理员权限/);
});
test('task identity cannot be rebound even to another valid admin', () => {
  for (const changes of [{ id: 'T2' }, { ownerId: '20002', chatId: 'private:20002' }]) {
    const f = fixture()
    f.setAdmins(['10001', '20002'])
    Object.assign(f.task, changes)
    assert.match(f.guard(f.execution), /来源身份/)
  }
})
test('runtime deadlines reject extension or invalid values but allow shortening', () => {
  const f = fixture()
  f.task.timeoutAt = 1500
  assert.equal(f.guard(f.execution), undefined)
  for (const deadline of [undefined, null, NaN, Infinity, 0, 2001, '2000']) {
    f.task.timeoutAt = deadline
    assert.match(f.guard(f.execution), /期限/)
  }
})
test('task runtime guard rejects non-private, mismatched-owner and group task origins', () => {
  for (const [chatId, ownerId] of [['private:20002', '10001'], ['group:90001', '10001'], ['private:10001', '20002']]) {
    const f = fixture(); f.task.chatId = chatId; f.task.ownerId = ownerId; assert.match(f.guard(f.execution), /来源身份/);
  }
});
test('task runtime guard rejects wrong Agent Session and aborted execution', () => {
  const f = fixture(); assert.match(f.guard({ ...f.execution, agent: { session: { id: 'other-session' } } }), /上下文不匹配/);
  const controller = new AbortController(); controller.abort(); assert.match(f.guard({ ...f.execution, signal: controller.signal }), /已取消/);
});
test('task runtime guard rejects terminal, cancelled, stopping and expired tasks', () => {
  const cases = [f => { f.task.status = 'completed'; }, f => { f.task.cancelRequested = true; }, f => { f.setStopping(true); }, f => { f.task.timeoutAt = 999; }];
  for (const change of cases) { const f = fixture(); change(f); assert.equal(typeof f.guard(f.execution), 'string'); }
});
test('task runtime guard rejects changed QQ account identity and unavailable policy', () => {
  const f = fixture(); f.setBotId('bot-02'); assert.match(f.guard(f.execution), /账号身份/);
  const g = fixture(); const connection = { id: 'socket-1' }; const guard = createTaskRuntimeGuard({ task: g.task, sessionId: 'onebot-task-session-1', expectedBotId: 'bot-01',
    expectedConnection: connection, runtimeContext: g.runtimeContext, validateRuntimeContext: validateRuntimeContextV1, expectedAccountGeneration: 7, getCurrentAccountGeneration: () => 7, getAdminUsers: () => { throw new Error('policy unavailable'); }, getCurrentBotId: () => 'bot-01', getCurrentConnection: () => connection, isStopping: () => false, now: () => 1000 });
  assert.match(guard(g.execution), /管理员名单/);
});
test('bridge installs a per-Agent DSH tool guard before task execution', () => {
  const bridge = fs.readFileSync(new URL('../overlay/dsh-onebot-qq/lib/bridge.js', import.meta.url), 'utf8');
  assert.match(bridge, /agentCtx\.tools\.guard\(guard\)/);
  assert.match(bridge, /getAdminUsers: \(\) => this\.deps\.policy\?\.adminUsers/);
  assert.match(bridge, /const setup = async \(agentCtx, agent\)/);
});

test('task runtime guard rejects a replaced transport even when the bot ID is unchanged', () => {
  const f = fixture(); f.setConnection({ id: 'socket-2' });
  assert.match(f.guard(f.execution), /连接代际/);
});

test('task runtime guard fails closed when the current transport is absent or unreadable', () => {
  const f = fixture(); f.setConnection(undefined);
  assert.match(f.guard(f.execution), /连接代际/);
  const g = fixture();
  const guard = createTaskRuntimeGuard({ task: g.task, sessionId: 'onebot-task-session-1', expectedBotId: 'bot-01',
    expectedConnection: {}, runtimeContext: g.runtimeContext, validateRuntimeContext: validateRuntimeContextV1, expectedAccountGeneration: 7, getCurrentAccountGeneration: () => 7, getAdminUsers: () => ['10001'], getCurrentBotId: () => 'bot-01',
    getCurrentConnection: () => { throw new Error('transport unavailable'); }, isStopping: () => false, now: () => 1000 });
  assert.match(guard(g.execution), /连接代际/);
});

test('task runtime guard rejects changed monotonic account generation', () => {
  const f = fixture(); f.setGeneration(8);
  assert.match(f.guard(f.execution), /账号代际/);
});
