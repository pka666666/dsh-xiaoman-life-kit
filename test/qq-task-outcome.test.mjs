import test from 'node:test'
import assert from 'node:assert/strict'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'

const chatId = 'private:10001'
const userId = '10001'

for (const [reason, expected] of [
  [{ kind: 'aborted', reason: { kind: 'parent' } }, 'cancelled'],
  [{ kind: 'max-tokens' }, 'failed'],
]) {
  test('DSH turn/end ' + reason.kind + ' cannot be reported as completed', async t => {
    let disposed = 0
    const sessionId = 'test-task'
    const runner = new AsyncTaskRunner({
      adminUsers: [userId],
      settings: { enabled: true },
      sendToChat: async () => ['receipt'],
      launchAgent: async () => ({
        sessionId,
        start() {
          runner.onSessionEvent(sessionId, { type: 'turn/start', seq: 1, data: { turn: 1 } })
          runner.onSessionEvent(sessionId, { type: 'turn/end', seq: 2, data: { turn: 1, reason } })
        },
        async whenIdle() {},
        async dispose() { disposed++ },
      }),
    })
    t.after(() => runner.stop())
    await runner.start()
    const accepted = await runner.handleCommand({ chatId, userId, text: '/task test' })
    assert.equal(accepted.ok, true)
    const task = runner.tasks.get(accepted.taskId)
    await task._done
    assert.equal(task.status, expected)
    assert.equal(disposed, 1)
    assert.equal(task._dispose, undefined)
    assert.equal(task._stopResolve, undefined)
  })
}

for (const change of ['revoked', 'disconnected']) {
  test('recheck before notification when ' + change + ' during claim persistence', async () => {
    const sent = []
    let online = true
    let admins = [userId]
    const runner = new AsyncTaskRunner({
      getAdminUsers: () => admins,
      canNotify: () => online,
      sendToChat: async id => { sent.push(id); return ['message'] },
    })
    const task = {
      id: 'T1', chatId, ownerId: userId, status: 'completed', result: 'ok',
      notified: false, delivery: 'none',
    }
    runner.tasks.set(task.id, task)
    const gate = Promise.withResolvers()
    const persisted = []
    runner._persistNow = async () => {
      persisted.push([task.delivery, task.notified])
      if (persisted.length === 1) await gate.promise
    }
    const delivery = runner._deliverNotification(task)
    assert.equal(task.delivery, 'claimed')
    if (change === 'revoked') admins = []
    else online = false
    gate.resolve()
    await delivery
    assert.deepEqual(sent, [])
    const expected = change === 'revoked' ? ['blocked', true] : ['none', false]
    assert.deepEqual([task.delivery, task.notified], expected)
    assert.deepEqual(persisted.at(-1), expected)
    online = true
    admins = [userId]
    await runner.notifyPending()
    await runner.notifyPending()
    assert.deepEqual(sent, change === 'revoked' ? [] : [chatId])
  })
}
