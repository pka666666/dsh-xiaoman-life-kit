import test from 'node:test'
import assert from 'node:assert/strict'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'
import { createRuntimeContextV1, transitionRuntimeContextV1 } from '../shared/runtime-context.mjs'

test('AsyncTaskRunner moves RuntimeContext through running, cancelling and cancelled', async () => {
  const launched = Promise.withResolvers()
  const idle = Promise.withResolvers()
  const runner = new AsyncTaskRunner({
    adminUsers: ['10001'],
    settings: { enabled: true, timeoutMs: 60_000 },
    sendToChat: async () => ['message-id'],
    canNotify: () => true,
    transitionRuntimeContext: transitionRuntimeContextV1,
    launchAgent: async task => {
      const sessionId = 'task-session-1'
      task.runtimeContext = createRuntimeContextV1({
        actor: { id: task.ownerId, source: 'qq-private' },
        channel: 'qq',
        conversation: { id: task.chatId, kind: 'private' },
        account: { id: 'bot-01', generation: 1 },
        session: { id: sessionId, generation: 1 },
        task: { id: task.id, createdAt: task.createdAt, deadlineAt: task.timeoutAt },
        lifecycle: 'running',
      })
      launched.resolve()
      return {
        sessionId,
        async prepare() {},
        start() {},
        cancel() { idle.resolve() },
        whenIdle() { return idle.promise },
        async dispose() {},
      }
    },
  })
  try {
    const accepted = await runner.handleCommand({
      chatId: 'private:10001', userId: '10001', text: '/task verify runtime context lifecycle',
    })
    assert.equal(accepted.ok, true)
    await launched.promise
    const task = runner.tasks.get(accepted.taskId)
    assert.equal(task.runtimeContext.lifecycle, 'running')
    const cancelled = await runner.handleCommand({
      chatId: 'private:10001', userId: '10001', text: '/task cancel ' + accepted.taskId,
    })
    assert.equal(cancelled.status, 'cancelling')
    assert.equal(task.runtimeContext.lifecycle, 'cancelling')
    await task._done
    assert.equal(task.status, 'cancelled')
    assert.equal(task.runtimeContext.lifecycle, 'cancelled')
  } finally {
    await runner.stop()
  }
})


test('task session events stop mutating results immediately after authority loss', () => {
  let admins = ['10001']
  const runner = new AsyncTaskRunner({ getAdminUsers: () => admins })
  const task = { id: 'T1', ownerId: '10001', chatId: 'private:10001', status: 'running' }
  runner.tasks.set(task.id, task)
  runner.bySession.set('session-1', task.id)
  const event = { type: 'step/start' }
  runner.onSessionEvent('session-1', event)
  assert.equal(task.modelSteps, 1)
  admins = []
  runner.onSessionEvent('session-1', event)
  assert.equal(task.modelSteps, 1)
  admins = ['10001']
  task.cancelRequested = true
  runner.onSessionEvent('session-1', event)
  assert.equal(task.modelSteps, 1)
  task.cancelRequested = false
  task.authorityLost = true
  runner.onSessionEvent('session-1', event)
  assert.equal(task.modelSteps, 1)
})


test('event context adapter fails closed for missing authority and exceptions', () => {
  let mode = 'deny'
  const runner = new AsyncTaskRunner({
    adminUsers: ['10001'],
    validateEventContext: () => {
      if (mode === 'throw') throw new Error('unavailable')
      return mode === 'allow'
    },
  })
  const task = { id: 'T1', ownerId: '10001', chatId: 'private:10001', status: 'running' }
  runner.tasks.set(task.id, task)
  runner.bySession.set('session-1', task.id)
  for (const state of ['deny', 'throw', 'allow']) {
    mode = state
    runner.onSessionEvent('session-1', { type: 'step/start' })
    assert.equal(task.modelSteps ?? 0, state === 'allow' ? 1 : 0)
  }
})
