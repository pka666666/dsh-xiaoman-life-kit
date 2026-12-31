import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'

for (const variant of ['independent', 'same-handle', 'same-agent']) {
  test('并发任务重复绑定会话时保留首个任务的事件和资源：' + variant, { timeout: 5000 }, async () => {
    const started = Promise.withResolvers(), idle = Promise.withResolvers()
    const calls = []
    const makeHandle = (label, agent) => ({
      agent,
      start() { calls.push(label + ':start') },
      whenIdle() { started.resolve(); return idle.promise },
      cancel() { calls.push(label + ':cancel') },
      dispose() { calls.push(label + ':dispose') }
    })
    const original = makeHandle('owner', { session: { id: 'shared' } })
    const duplicate = variant === 'same-handle' ? original : makeHandle('duplicate',
      variant === 'same-agent' ? original.agent : { session: { id: 'shared' } })
    const runner = new AsyncTaskRunner({
      log() {}, sendToChat: async () => ['sent'], adminUsers: ['10001'],
      settings: { enabled: true, maxConcurrent: 2 },
      launchAgent: async ({ prompt }) => prompt === 'first' ? original : duplicate
    })
    const submit = async name => runner.tasks.get((await runner.handleCommand({
      chatId: 'private:10001', userId: '10001', text: '/task ' + name
    })).taskId)
    try {
      await runner.start()
      const first = await submit('first')
      await started.promise
      const second = await submit('second')
      await second._done
      const expected = variant === 'independent' ? ['owner:start', 'duplicate:dispose'] : ['owner:start']
      assert.deepEqual(calls, expected)
      assert.equal(second.status, 'failed')
      assert.match(second.error, /会话已被其他任务占用/)
      assert.equal(first.status, 'running')
      assert.deepEqual([...runner.bySession], [['shared', first.id]])
      assert.deepEqual([...runner.active.keys()], [first.id])
      runner.onSessionEvent('shared', { seq: 1, type: 'turn/start' })
      runner.onSessionEvent('shared', {
        seq: 2, type: 'assistant/message',
        data: { message: { content: [{ type: 'text', text: 'owner-only' }] } }
      })
      runner.onSessionEvent('shared', { seq: 3, type: 'turn/end', data: { reason: { kind: 'completed' } } })
      idle.resolve()
      await first._done
      assert.equal(first.status, 'completed')
      assert.equal(first.result, 'owner-only')
      assert.equal(second.result, undefined)
      assert.equal(runner.active.size + runner.bySession.size, 0)
      assert.deepEqual(calls, [...expected, 'owner:dispose'])
    } finally {
      idle.resolve()
      await runner.stop()
    }
  })
}

for (const shared of [false, true]) {
  test(shared ? '超时任务拿到新任务的句柄时不取消或释放新任务' : '创建超时后只取消并释放迟到的独立句柄', { timeout: 5000 }, async t => {
    const dir = await mkdtemp(join(tmpdir(), 'onebot-late-handle-'))
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1800000000000 })
    const late = Promise.withResolvers()
    const started = Promise.withResolvers()
    const idle = Promise.withResolvers()
    const calls = []
    const handle = sessionId => ({
      sessionId,
      start() { calls.push(sessionId + ':start'); if (sessionId === 'new') started.resolve() },
      whenIdle() { return idle.promise },
      cancel() { calls.push(sessionId + ':cancel') },
      dispose() { calls.push(sessionId + ':dispose') }
    })
    const current = handle('new')
    const runner = new AsyncTaskRunner({
      now: () => Date.now(), log() {}, sendToChat: async () => ['sent'],
      stateFile: join(dir, 'tasks.json'), adminUsers: ['10001'],
      settings: { enabled: true, maxConcurrent: 1, maxQueued: 2, timeoutMs: 1000 },
      launchAgent: task => task.prompt === 'old' ? late.promise : current
    })
    const submit = name => runner.handleCommand({
      chatId: 'private:10001', userId: '10001', text: '/task ' + name
    })
    try {
      await runner.start()
      const first = runner.tasks.get((await submit('old')).taskId)
      const second = runner.tasks.get((await submit('new')).taskId)
      assert.equal(second.status, 'queued')
      t.mock.timers.tick(1000)
      await first._done
      assert.equal(first.status, 'failed')
      await started.promise
      late.resolve(shared ? current : handle('old'))
      await new Promise(resolve => setImmediate(resolve))
      const expected = shared ? ['new:start'] : ['new:start', 'old:cancel', 'old:dispose']
      assert.deepEqual(calls, expected)
      assert.deepEqual([...runner.bySession], [['new', second.id]])
      assert.deepEqual([...runner.active.keys()], [second.id])
      assert.equal(second.status, 'running')
      runner.onSessionEvent('new', { seq: 1, type: 'turn/start' })
      runner.onSessionEvent('new', { seq: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: 'done' }] } } })
      runner.onSessionEvent('new', { seq: 3, type: 'turn/end', data: { reason: { kind: 'completed' } } })
      idle.resolve()
      await second._done
      assert.equal(second.status, 'completed')
      assert.equal(first.status, 'failed')
      assert.equal(runner.active.size + runner.bySession.size, 0)
      assert.deepEqual(calls, [...expected, 'new:dispose'])
    } finally {
      idle.resolve()
      late.resolve(shared ? current : handle('old'))
      t.mock.timers.reset()
      await runner.stop()
      await rm(dir, { recursive: true, force: true })
    }
  })
}

test('已登记的旧会话超时后，迟到事件不改写新任务或产生额外通知', { timeout: 5000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'onebot-late-event-'))
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1800000000000 })
  const old = Promise.withResolvers(), fresh = Promise.withResolvers()
  const entered = { old: Promise.withResolvers(), fresh: Promise.withResolvers() }
  const sent = []
  const runner = new AsyncTaskRunner({
    now: () => Date.now(), log() {},
    sendToChat: async (_, text) => { sent.push(text); return ['sent'] },
    stateFile: join(dir, 'tasks.json'), adminUsers: ['10001'],
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 2, timeoutMs: 1000 },
    launchAgent: async ({ prompt }) => ({
      sessionId: prompt, start() {}, cancel() {}, dispose() {},
      whenIdle() {
        entered[prompt].resolve()
        return (prompt === 'old' ? old : fresh).promise
      }
    })
  })
  const submit = async name => runner.tasks.get((await runner.handleCommand({
    chatId: 'private:10001', userId: '10001', text: '/task ' + name
  })).taskId)
  const message = (seq, text) => ({
    seq, type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } }
  })
  try {
    await runner.start()
    const first = await submit('old')
    await entered.old.promise
    assert.equal(runner.bySession.get('old'), first.id)
    const second = await submit('fresh')
    t.mock.timers.tick(1000)
    await new Promise(resolve => setImmediate(resolve))
    t.mock.timers.tick(2000) // cooperative cancellation grace
    await first._done
    await entered.fresh.promise
    assert.equal(first.status, 'failed')
    const before = sent.length
    runner.onSessionEvent('fresh', { seq: 0, type: 'turn/start' })
    runner.onSessionEvent('fresh', message(1, 'partial'))
    runner.onSessionEvent('old', message(99, 'stale-output'))
    runner.onSessionEvent('old', { seq: 100, type: 'turn/end', data: { reason: 'error' } })
    old.resolve()
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(second._lastText, 'partial')
    assert.equal(second.status, 'running')
    assert.equal(sent.length, before)
    assert.deepEqual([...runner.bySession], [['fresh', second.id]])
    assert.deepEqual([...runner.active.keys()], [second.id])
    runner.onSessionEvent('fresh', message(2, 'current-output'))
    runner.onSessionEvent('fresh', { seq: 3, type: 'turn/end', data: { reason: { kind: 'completed' } } })
    fresh.resolve()
    await second._done
    assert.equal(first.status, 'failed')
    assert.equal(second.status, 'completed')
    assert.equal(second.result, 'current-output')
    assert.equal(sent.length, before + 1)
    assert.match(sent.at(-1), /current-output/)
    assert.doesNotMatch(sent.join(''), /stale-output/)
    assert.equal(runner.bySession.size + runner.active.size, 0)
  } finally {
    old.resolve()
    fresh.resolve()
    t.mock.timers.reset()
    await runner.stop()
    await rm(dir, { recursive: true, force: true })
  }
})
