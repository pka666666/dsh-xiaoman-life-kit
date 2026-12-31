// R3 P1 B-module acceptance: background task lifecycle.
// Real AsyncTaskRunner + ChatBridge.launchTaskAgent + task-profile guard +
// RuntimeContext transitions. Controlled fake DSH host/model/Agent (cooperative
// cancel resolves whenIdle), fake clock only where a test needs fake timers.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'
import { transitionRuntimeContextV1 } from '../shared/runtime-context.mjs'
import {
  loadChatBridge, createHarness, waitFor, flush, sleep, settle, deferred,
} from './helpers/ab-acceptance-harness.mjs'

const ChatBridge = await loadChatBridge()

const textMessage = (seq, text) => ({ seq, type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } })
const notifications = (h, taskId) => h.sent.filter(item => new RegExp('\\[' + taskId + '\\]').test(item.text))

// ---------------------------------------------------------------- B01
test('B01 正常任务完成并进入唯一终态，只通知一次', async () => {
  const h = createHarness(ChatBridge, { timeoutMs: 60_000 })
  try {
    await h.runner.start()
    const accepted = await h.command('/task 汇总本次验收结果')
    assert.equal(accepted.ok, true)
    const task = h.task(accepted.taskId)
    await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'agent started' })
    const rec = h.records[0]
    assert.equal(h.dispatch(rec), undefined)
    h.emitTaskEvent(rec, { seq: 1, type: 'turn/start' })
    h.emitTaskEvent(rec, { seq: 2, type: 'step/start' })
    h.emitTaskEvent(rec, { seq: 3, type: 'tool/call', data: { callId: 'call-1', name: 'read_file' } })
    h.emitTaskEvent(rec, { seq: 4, type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'call-1' }, isError: false } } })
    h.emitTaskEvent(rec, textMessage(5, '验收结果：全部通过'))
    h.emitTaskEvent(rec, { seq: 6, type: 'turn/end', data: { reason: { kind: 'completed' } } })
    rec.idle.resolve({ kind: 'completed' })
    await settle(task._done)
    assert.equal(task.status, 'completed')
    assert.equal(task.result, '验收结果：全部通过')
    assert.equal(task.runtimeContext.lifecycle, 'completed')
    assert.equal(task.runtimeContext.task.id, task.id)
    assert.equal(task.turnsStarted, 1)
    assert.equal(task.modelSteps, 1)
    assert.equal(task.toolCalls, 1)
    assert.equal(task.toolResults, 1)
    assert.equal(task.toolErrors, 0)
    assert.equal(task.notified, true)
    assert.equal(task.deliveryState, 'sent-confirmed')
    assert.equal(task.delivery, 'sent')
    const done = notifications(h, task.id)
    assert.equal(done.length, 1)
    assert.match(done[0].text, /^✅ 后台任务 \[T1\] 已完成/)
    assert.match(done[0].text, /验收结果：全部通过/)
    assert.equal(done[0].chatId, 'private:10001')
    // 唯一终态：重复 finalize / 重复通知不再改写或重复发送。
    await h.runner._finalize(task, 'failed', { error: '迟到的第二终态' })
    assert.equal(task.status, 'completed')
    assert.equal(task.result, '验收结果：全部通过')
    assert.equal(task.error, undefined)
    assert.equal(h.sent.length, 2)
    assert.equal(h.dispatch(rec), '后台任务已结束或正在取消，已拒绝工具调用。')
    assert.equal(h.runner.active.size + h.runner.bySession.size, 0)
    assert.equal(h.workspace.attached.size, 0)
    assert.equal(rec.disposed, 1)
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- B02
test('B02 用户主动取消运行中任务与排队任务', async () => {
  // 运行中取消
  const h = createHarness(ChatBridge, { timeoutMs: 60_000 })
  try {
    await h.runner.start()
    const accepted = await h.command('/task 运行中取消')
    const task = h.task(accepted.taskId)
    await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'agent started' })
    const rec = h.records[0]
    const cancel = await h.command('/task cancel ' + task.id)
    assert.equal(cancel.ok, true)
    assert.equal(cancel.action, 'cancel')
    assert.equal(cancel.status, 'cancelling')
    assert.equal(task.runtimeContext.lifecycle, 'cancelling')
    await settle(task._done)
    assert.equal(task.status, 'cancelled')
    assert.equal(task.error, '已由主人取消')
    assert.equal(task.runtimeContext.lifecycle, 'cancelled')
    assert.equal(rec.cancels.length, 1)
    assert.equal(rec.cancels[0].kind, 'user')
    assert.equal(rec.disposed, 1)
    assert.deepEqual(h.jobKills, [{ id: 'owned-job', owner: rec.agent.id, reason: 'task cancellation' }])
    assert.equal(h.sent.length, 2)
    assert.match(h.sent[1].text, /^🛑 后台任务 \[T1\] 已取消/)
    assert.equal(h.dispatch(rec), '后台任务已取消，已拒绝新的工具调用。')
    await h.runner.stop()
    assert.equal(h.runner.active.size + h.runner.bySession.size, 0)
  } finally { await h.stop() }

  // 排队中取消：不创建 Agent，直接终态并通知一次，后面任务继续执行。
  const q = createHarness(ChatBridge, { timeoutMs: 60_000, maxConcurrent: 1 })
  try {
    await q.runner.start()
    const first = await q.command('/task 占住执行位')
    await waitFor(() => q.records.length === 1 && q.records[0].started, { label: 'first started' })
    const queued = await q.command('/task 排队中的任务')
    const queuedTask = q.task(queued.taskId)
    assert.equal(queuedTask.status, 'queued')
    const cancel = await q.command('/task cancel ' + queuedTask.id)
    assert.equal(cancel.ok, true)
    assert.equal(cancel.status, 'cancelled')
    assert.equal(queuedTask.status, 'cancelled')
    assert.equal(queuedTask.error, '已取消（尚未开始执行）')
    assert.equal(q.records.length, 1, 'queued task must never create an Agent')
    assert.equal(notifications(q, queuedTask.id).length, 1)
    assert.match(notifications(q, queuedTask.id)[0].text, /已取消/)
    const firstRec = q.records[0]
    q.emitTaskEvent(firstRec, { seq: 1, type: 'turn/start' })
    q.emitTaskEvent(firstRec, { seq: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '占位任务完成' }] } } })
    q.emitTaskEvent(firstRec, { seq: 3, type: 'turn/end', data: { reason: { kind: 'completed' } } })
    firstRec.idle.resolve({ kind: 'completed' })
    await settle(q.task(first.taskId)._done)
    assert.equal(q.task(first.taskId).status, 'completed')
    assert.equal(queuedTask.status, 'cancelled')
  } finally { await q.stop() }
})

// ---------------------------------------------------------------- B03
test('B03 任务执行超时与创建执行会话超时均以失败终态结束', async () => {
  // 运行中超时：真实 bridge handle.cancel 会把 cancelRequested 置真，终态仍必须是 failed(timeout)。
  const h = createHarness(ChatBridge, { timeoutMs: 60 })
  try {
    await h.runner.start()
    const accepted = await h.command('/task 运行超时')
    const task = h.task(accepted.taskId)
    await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'agent started' })
    const rec = h.records[0]
    await settle(task._done)
    assert.equal(task.status, 'failed')
    assert.equal(task.outcome, 'unknown')
    assert.equal(task.effectStatus, 'unknown')
    assert.match(task.error, /^后台任务超时（60ms）/)
    assert.equal(task.timeoutRequested, undefined, 'finalize clears internal markers')
    assert.equal(task.runtimeContext.lifecycle, 'failed')
    assert.equal(rec.cancels.length, 1)
    assert.equal(rec.disposed, 1)
    const done = notifications(h, task.id)
    assert.equal(done.length, 1)
    // R15-D06: the session was dispatched before the timeout, so side effects are unknown, not an ordinary failure.
    assert.match(done[0].text, /^⚠️ 后台任务 \[T1\] 执行结果未知/)
    assert.match(done[0].text, /超时/)
    assert.match(done[0].text, /实际操作结果待核对/)
    assert.doesNotMatch(done[0].text, /✅|已完成/)
    assert.match(h.dispatch(rec), /已取消|已结束/)
    assert.equal(h.runner.active.size + h.runner.bySession.size, 0)
  } finally { await h.stop() }

  // 创建 Agent 超时：先终态 failed；迟到 handle 只被取消和释放，不启动、不复活。
  const c = createHarness(ChatBridge, { timeoutMs: 60 })
  try {
    await c.runner.start()
    c.control.createGate = deferred()
    const accepted = await c.command('/task 创建超时')
    const task = c.task(accepted.taskId)
    await settle(task._done)
    assert.equal(task.status, 'failed')
    assert.equal(task.outcome, 'failed')
    assert.match(task.error, /后台任务超时（60ms）：创建执行会话未能及时完成/)
    assert.equal(task.runtimeContext.lifecycle, 'failed')
    assert.equal(c.records.length, 0)
    c.control.createGate.resolve()
    await waitFor(() => c.records.length === 1 && c.records[0].disposed > 0, { label: 'late handle disposed' })
    const rec = c.records[0]
    assert.equal(rec.started, false)
    assert.equal(rec.cancels.length, 1)
    assert.equal(rec.disposed, 1)
    assert.equal(task.status, 'failed')
    assert.equal(task.runtimeContext.lifecycle, 'failed')
    assert.equal(c.runner.active.size + c.runner.bySession.size, 0)
    assert.equal(notifications(c, task.id).length, 1)
    assert.match(notifications(c, task.id)[0].text, /创建执行会话未能及时完成/)
    assert.equal(c.dispatch(rec), '后台任务已取消，已拒绝新的工具调用。')
  } finally { await c.stop() }
})

// ---------------------------------------------------------------- B04
test('B04 Agent 创建过程中用户取消：迟到 handle 被取消并释放，从未启动', async () => {
  const h = createHarness(ChatBridge, { timeoutMs: 60_000 })
  try {
    await h.runner.start()
    h.control.createGate = deferred()
    const accepted = await h.command('/task 创建中取消')
    const task = h.task(accepted.taskId)
    assert.equal(task.status, 'running')
    assert.equal(task.runtimeContext.lifecycle, 'running')
    const c1 = await h.command('/task cancel ' + task.id)
    assert.equal(c1.ok, true)
    assert.equal(c1.status, 'cancelling')
    assert.equal(task.cancelRequested, true)
    assert.equal(task.runtimeContext.lifecycle, 'cancelling')
    h.control.createGate.resolve()
    await settle(task._done)
    const rec = h.records[0]
    assert.equal(rec.started, false)
    assert.equal(rec.followups, 0)
    assert.equal(rec.cancels.length, 1)
    assert.equal(rec.disposed, 1)
    assert.equal(task.status, 'cancelled')
    assert.equal(task.error, '已在创建执行会话期间取消')
    assert.equal(task.runtimeContext.lifecycle, 'cancelled')
    assert.equal(h.workspace.attached.size, 0)
    assert.equal(h.runner.active.size + h.runner.bySession.size, 0)
    assert.equal(notifications(h, task.id).length, 1)
    assert.match(notifications(h, task.id)[0].text, /已取消/)
    assert.match(h.dispatch(rec), /已取消|已结束/)
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- B05
test('B05 Agent 创建过程中撤销管理员权限：迟到 handle 被取消并释放，结果通知按策略抑制', async () => {
  const h = createHarness(ChatBridge, { timeoutMs: 60_000, admins: ['10001', '20002'] })
  try {
    await h.runner.start()
    h.control.createGate = deferred()
    const accepted = await h.command('/task 创建中撤权')
    const task = h.task(accepted.taskId)
    h.deps.policy.adminUsers = ['20002']
    h.control.createGate.resolve()
    await settle(task._done)
    const rec = h.records[0]
    assert.equal(rec.started, false)
    assert.equal(rec.followups, 0)
    assert.equal(rec.cancels.length, 1)
    assert.equal(rec.disposed, 1)
    assert.equal(task.status, 'cancelled')
    assert.match(task.error, /管理员权限已撤销/)
    assert.equal(task.runtimeContext.lifecycle, 'cancelled')
    assert.equal(task.deliveryState, 'suppressed-policy')
    assert.equal(task.notified, true, 'suppressed is a terminal delivery decision, not a send')
    assert.equal(h.sent.length, 1, 'only the earlier receipt was sent; no completion notice after revoke')
    assert.equal(notifications(h, task.id).length, 0)
    assert.match(h.dispatch(rec), /已取消|已结束|管理员权限|已取消/)
    assert.equal(h.runner.active.size + h.runner.bySession.size, 0)
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- B06
test('B06 插件停止/热重载期间的任务终止与恢复后补发', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ab-stop-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  try {
    // 运行中停止
    const h = createHarness(ChatBridge, { timeoutMs: 60_000, stateFile })
    await h.runner.start()
    const accepted = await h.command('/task 停止时正在运行')
    const task = h.task(accepted.taskId)
    await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'agent started' })
    const rec = h.records[0]
    await h.runner.stop()
    assert.equal(task.status, 'failed')
    assert.match(task.error, /宿主停止时任务已中断并释放执行会话/)
    assert.equal(task.runtimeContext.lifecycle, 'failed')
    assert.equal(rec.disposed, 1)
    assert.ok(rec.cancels.length >= 1)
    assert.equal(rec.started, true)
    assert.equal(h.runner.active.size + h.runner.bySession.size, 0)
    assert.equal(h.sent.length, 1, 'unload must not attempt to send the final notice')
    assert.equal(task.notified, false)
    assert.equal(task.deliveryState, 'pending')
    assert.equal(h.workspace.attached.size, 0)
    // 同一实例重复 stop 幂等。
    await h.runner.stop()
    assert.equal(task.status, 'failed')
    await h.runner.flush()

    // 模拟热重载后的新实例：只能恢复为终态并补发一次，绝不重新执行。
    const h2 = createHarness(ChatBridge, { timeoutMs: 60_000, stateFile })
    try {
      await h2.runner.start()
      await h2.runner.notifyPending()
      const restored = h2.task(task.id)
      assert.equal(restored.status, 'failed')
      assert.equal(restored.runtimeContext, undefined)
      assert.equal(restored.notified, true)
      assert.equal(restored.deliveryState, 'sent-confirmed')
      assert.equal(h2.records.length, 0)
      assert.equal(h2.runner.active.size + h2.runner.bySession.size, 0)
      const sent = notifications(h2, task.id)
      assert.equal(sent.length, 1)
      assert.match(sent[0].text, /^⚠️ 后台任务 \[T1\] 执行结果未知/)
      assert.match(sent[0].text, /宿主(重载或停止时任务尚未完成|停止时任务已中断)/)
      assert.equal(restored.outcome, 'unknown')
      await h2.runner.notifyPending()
      assert.equal(notifications(h2, task.id).length, 1)
    } finally { await h2.stop() }

    // 创建 Agent 过程中停止
    const c = createHarness(ChatBridge, { timeoutMs: 60_000 })
    try {
      await c.runner.start()
      c.control.createGate = deferred()
      const a = await c.command('/task 创建过程中停止')
      const ct = c.task(a.taskId)
      const stopping = c.runner.stop()
      c.control.createGate.resolve()
      await stopping
      await waitFor(() => c.records.length === 1 && c.records[0].disposed > 0, { label: 'late handle cleanup after stop' })
      const crec = c.records[0]
      assert.equal(ct.status, 'failed')
      assert.match(ct.error, /宿主重载或停止时任务尚未完成/)
      assert.equal(ct.runtimeContext.lifecycle, 'failed')
      assert.equal(crec.started, false)
      assert.equal(crec.cancels.length, 1)
      assert.equal(crec.disposed, 1)
      assert.equal(c.runner.active.size + c.runner.bySession.size, 0)
      assert.equal(notifications(c, ct.id).length, 0)
    } finally { await c.stop() }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

// ---------------------------------------------------------------- B07
test('B07 宿主重启后旧 running 任务不得自动重新执行；队列按当前权限恢复', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ab-restart-'))
  const file = join(dir, 'tasks.json')
  const now = 1800000000000
  try {
    await writeFile(file, JSON.stringify({
      version: 1, nextSeq: 5,
      tasks: [
        { id: 'T1', chatId: 'private:10001', ownerId: '10001', prompt: '旧的运行中任务', status: 'running', createdAt: now - 5000, updatedAt: now - 100, startedAt: now - 4000, attempts: 1, notified: false, delivery: 'none', deliveryState: 'pending' },
        { id: 'T2', chatId: 'private:10001', ownerId: '10001', prompt: '排队任务', status: 'queued', createdAt: now - 3000, updatedAt: now - 3000, notified: false, delivery: 'none', deliveryState: 'pending' },
        { id: 'T3', chatId: 'private:20002', ownerId: '20002', prompt: '撤权排队任务', status: 'queued', createdAt: now - 2000, updatedAt: now - 2000 },
        { id: 'T4', chatId: 'private:10001', ownerId: '10001', prompt: '带伪造上下文的运行中任务', status: 'running', createdAt: now - 1500, updatedAt: now - 1500, sessionId: 'old-session', runtimeContext: { version: 1, lifecycle: 'running', actor: { id: '10001', source: 'qq-private' }, session: { id: 'old-session', generation: 1 } } },
      ],
    }), 'utf8')
    const launched = []
    const sent = []
    let runner
    const makeRunner = (launched, sent) => new AsyncTaskRunner({
      now: () => Date.now(), log() {}, stateFile: file, adminUsers: ['10001'], transitionRuntimeContext: transitionRuntimeContextV1,
      settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000 },
      sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['sent'] },
      canNotify: () => true,
      launchAgent: async task => {
        launched.push(task.id)
        const sessionId = 'fresh-session-' + task.id
        return {
          sessionId,
          start() {
            queueMicrotask(() => {
              runner.onSessionEvent(sessionId, { seq: 1, type: 'turn/start' })
              runner.onSessionEvent(sessionId, { seq: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '排队任务已完成' }] } } })
              runner.onSessionEvent(sessionId, { seq: 3, type: 'turn/end', data: { reason: { kind: 'completed' } } })
            })
          },
          async whenIdle() {}, cancel() {}, async dispose() {},
        }
      },
    })
    runner = makeRunner(launched, sent)
    try {
      await runner.start()
      await waitFor(() => runner.tasks.get('T2')?.status === 'completed', { label: 'queued T2 completed' })
      await settle(runner.tasks.get('T2')._done)
      assert.deepEqual(launched, ['T2'], 'only the still-authorized queued task may run')
      const t1 = runner.tasks.get('T1'), t2 = runner.tasks.get('T2'), t3 = runner.tasks.get('T3'), t4 = runner.tasks.get('T4')
      assert.equal(t1.status, 'failed')
      assert.match(t1.error, /宿主重载或重启时任务尚未完成.*不得|宿主重载或重启时任务尚未完成/)
      assert.equal(t1.runtimeContext, undefined)
      assert.equal(t1.result, undefined)
      assert.equal(t4.status, 'failed')
      assert.equal(t4.runtimeContext, undefined, 'persisted runtimeContext must never be restored as authority')
      assert.equal(t3.status, 'cancelled')
      assert.match(t3.error, /管理员权限/)
      assert.equal(t3.deliveryState, 'suppressed-policy')
      assert.equal(t2.status, 'completed')
      assert.equal(runner.bySession.size + runner.active.size, 0)
      assert.equal(runner.tasks.has('T5'), false)
      assert.equal(runner.nextSeq, 5)
      // 旧会话迟到事件不能改写已失败任务。
      runner.onSessionEvent('old-session', textMessage(1, '迟到的复活文本'))
      runner.onSessionEvent('old-session', { seq: 2, type: 'turn/end', data: { reason: { kind: 'completed' } } })
      assert.equal(t1.result, undefined)
      assert.equal(t1.status, 'failed')
      assert.equal(t4.result, undefined)
      // 重启后补发旧 running 的失败通知恰好一次。
      await runner.notifyPending()
      const t1Sent = sent.filter(item => item.text.includes('[T1]'))
      assert.equal(t1Sent.length, 1)
      assert.match(t1Sent[0].text, /任务尚未完成/)
      await runner.notifyPending()
      assert.equal(sent.filter(item => item.text.includes('[T1]')).length, 1)
      await runner.flush()
    } finally { await runner.stop() }
    const persisted = JSON.parse(await readFile(file, 'utf8'))
    const byId = Object.fromEntries(persisted.tasks.map(t => [t.id, t]))
    assert.equal(byId.T1.status, 'failed')
    assert.equal(byId.T2.status, 'completed')
    assert.equal(byId.T3.status, 'cancelled')
    assert.equal(byId.T4.status, 'failed')
    assert.ok(persisted.tasks.every(t => !['running', 'queued'].includes(t.status)))
    assert.ok(persisted.tasks.every(t => t.runtimeContext === undefined), 'runtimeContext is never persisted')
    // 第二次重启：仍然没有任何旧任务被启动。
    const launched2 = []
    const runner2 = makeRunner(launched2, [])
    try {
      await runner2.start()
      await sleep(30)
      assert.deepEqual(launched2, [])
      assert.equal(runner2.tasks.get('T1').status, 'failed')
      assert.equal(runner2.tasks.size, 4)
    } finally { await runner2.stop() }
  } finally { await rm(dir, { recursive: true, force: true }) }
})

// ---------------------------------------------------------------- B08
test('B08 重复取消、重复清理、重复通知必须幂等', async () => {
  const h = createHarness(ChatBridge, { timeoutMs: 60_000 })
  h.control.autoResolveOnCancel = false
  try {
    await h.runner.start()
    const accepted = await h.command('/task 重复取消幂等')
    const task = h.task(accepted.taskId)
    await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'agent started' })
    const rec = h.records[0]
    const [c1, c2] = await Promise.all([h.command('/task cancel ' + task.id), h.command('/task cancel ' + task.id)])
    assert.equal(c1.ok, true); assert.equal(c2.ok, true)
    assert.equal(c1.status, 'cancelling'); assert.equal(c2.status, 'cancelling')
    assert.equal(rec.cancels.length, 1)
    assert.equal(h.jobKills.length, 1)
    rec.idle.resolve({ kind: 'cancelled' })
    await settle(task._done)
    assert.equal(task.status, 'cancelled')
    assert.equal(task.runtimeContext.lifecycle, 'cancelled')
    assert.equal(h.sent.length, 2)
    const c3 = await h.command('/task cancel ' + task.id)
    assert.equal(c3.ok, false)
    assert.equal(c3.error, 'already-terminal')
    assert.equal(task.status, 'cancelled')
    assert.equal(rec.cancels.length, 1)
    assert.equal(rec.disposed, 1)
    assert.equal(h.sent.length, 3, 'third cancel only gets an already-terminal reply')
    assert.equal(notifications(h, task.id).length, 1, 'no second completion/cancel notice')
    // 重复 dispose（bridge handle + runner 内部）只清理一次。
    await rec.bridgeHandle.dispose()
    await rec.bridgeHandle.dispose()
    assert.equal(rec.disposed, 1)
    assert.equal(h.workspace.attached.size, 0)
    // 重复 stop 幂等。
    await h.runner.stop()
    await h.runner.stop()
    assert.equal(task.status, 'cancelled')
    assert.equal(rec.disposed, 1)
    assert.equal(h.sent.length, 3)
    assert.equal(await h.runner._deliverNotification(task), false)
    assert.equal(h.sent.length, 3)
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- B09
test('B09 迟到 Agent handle 不得重新激活已取消/已终态任务', async () => {
  // 取消后创建期超时先到：任务已 failed 终态，迟到 handle 只取消+释放。
  const h = createHarness(ChatBridge, { timeoutMs: 60 })
  try {
    await h.runner.start()
    h.control.createGate = deferred()
    const accepted = await h.command('/task 取消后迟到句柄')
    const task = h.task(accepted.taskId)
    const cancel = await h.command('/task cancel ' + task.id)
    assert.equal(cancel.status, 'cancelling')
    await settle(task._done)
    assert.equal(task.status, 'failed')
    assert.match(task.error, /创建执行会话未能及时完成/)
    assert.equal(task.runtimeContext.lifecycle, 'failed')
    assert.equal(h.records.length, 0)
    h.control.createGate.resolve()
    await waitFor(() => h.records.length === 1 && h.records[0].disposed > 0, { label: 'late handle disposed' })
    await flush()
    const rec = h.records[0]
    assert.equal(rec.started, false)
    assert.equal(rec.followups, 0)
    assert.equal(rec.cancels.length, 1)
    assert.equal(rec.disposed, 1)
    assert.equal(task.status, 'failed', 'late handle must not turn the terminal task into completed/running')
    assert.equal(task.runtimeContext.lifecycle, 'failed')
    assert.equal(h.runner.active.size + h.runner.bySession.size, 0)
    assert.equal(notifications(h, task.id).length, 1)
    assert.match(h.dispatch(rec), /已取消|已结束/)
    await sleep(30)
    assert.equal(task.status, 'failed')
    assert.equal(rec.followups, 0)
  } finally { await h.stop() }

  // 已取消的排队任务从未启动；之后任何 launch 计数保持 0。
  const q = createHarness(ChatBridge, { timeoutMs: 60_000, maxConcurrent: 1 })
  try {
    await q.runner.start()
    const first = await q.command('/task 占位')
    await waitFor(() => q.records.length === 1 && q.records[0].started, { label: 'first started' })
    const second = await q.command('/task 排队后取消')
    const task2 = q.task(second.taskId)
    await q.command('/task cancel ' + task2.id)
    assert.equal(task2.status, 'cancelled')
    assert.equal(q.records.length, 1)
    q.records[0].idle.resolve({ kind: 'completed' })
    await settle(q.task(first.taskId)._done)
    await flush()
    assert.equal(q.records.length, 1)
    assert.equal(task2.status, 'cancelled')
    assert.equal(task2.startedAt, undefined)
  } finally { await q.stop() }
})

// ---------------------------------------------------------------- B10
test('B10 任务结束后迟到 Session 事件不得修改业务结果或恢复执行权限', async () => {
  const h = createHarness(ChatBridge, { timeoutMs: 60_000 })
  try {
    await h.runner.start()
    const accepted = await h.command('/task 正常完成后再收迟到事件')
    const task = h.task(accepted.taskId)
    await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'agent started' })
    const rec = h.records[0]
    h.emitTaskEvent(rec, { seq: 1, type: 'turn/start' })
    h.emitTaskEvent(rec, textMessage(2, '正式结果'))
    h.emitTaskEvent(rec, { seq: 3, type: 'turn/end', data: { reason: { kind: 'completed' } } })
    rec.idle.resolve({ kind: 'completed' })
    await settle(task._done)
    assert.equal(task.status, 'completed')
    assert.equal(task.result, '正式结果')
    const snapshot = { result: task.result, status: task.status, turnsStarted: task.turnsStarted, modelSteps: task.modelSteps, toolCalls: task.toolCalls, toolResults: task.toolResults, toolErrors: task.toolErrors, sent: h.sent.length, lifecycle: task.runtimeContext.lifecycle }
    // 迟到事件（seq 更高，甚至带 error turn/end 与伪造文本）全部忽略。
    h.emitTaskEvent(rec, { seq: 4, type: 'turn/start' })
    h.emitTaskEvent(rec, { seq: 5, type: 'step/start' })
    h.emitTaskEvent(rec, { seq: 6, type: 'tool/call', data: { callId: 'late', name: 'write_file' } })
    h.emitTaskEvent(rec, { seq: 7, type: 'tool/result', data: { message: { source: { kind: 'tool' }, isError: true } } })
    h.emitTaskEvent(rec, textMessage(8, '迟到的伪造结果'))
    h.emitTaskEvent(rec, { seq: 9, type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'late boom' } } } })
    await flush()
    assert.deepEqual({ result: task.result, status: task.status, turnsStarted: task.turnsStarted, modelSteps: task.modelSteps, toolCalls: task.toolCalls, toolResults: task.toolResults, toolErrors: task.toolErrors, sent: h.sent.length, lifecycle: task.runtimeContext.lifecycle }, snapshot)
    assert.equal(h.dispatch(rec), '后台任务已结束或正在取消，已拒绝工具调用。')
    // 即使内部状态被错误翻回 running，旧快照也已随终态转换失效，权限不能恢复。
    task.status = 'running'
    delete task.cancelRequested
    assert.match(h.dispatch(rec, { signal: new AbortController().signal }), /RuntimeContext 校验失败（unknown-context）/)
    task.status = 'completed'
    await h.runner._finalize(task, 'failed', { error: '非法复活' })
    assert.equal(task.status, 'completed')
    assert.equal(task.result, '正式结果')
    assert.equal(h.sent.length, snapshot.sent)
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- B11
test('B11 正常完成与取消后 Agent/Session/定时器/JobRegistry 无残留', async () => {
  const realSetInterval = globalThis.setInterval, realClearInterval = globalThis.clearInterval
  const realSetTimeout = globalThis.setTimeout, realClearTimeout = globalThis.clearTimeout
  const intervals = new Set(), timeouts = new Set()
  globalThis.setInterval = (fn, ms, ...rest) => { const handle = realSetInterval(fn, ms, ...rest); if (ms === 500) intervals.add(handle); return handle }
  globalThis.clearInterval = handle => { intervals.delete(handle); return realClearInterval(handle) }
  globalThis.setTimeout = (fn, ms, ...rest) => { const handle = realSetTimeout(fn, ms, ...rest); if (ms >= 40_000) timeouts.add(handle); return handle }
  globalThis.clearTimeout = handle => { timeouts.delete(handle); return realClearTimeout(handle) }
  let h, c
  try {
    // 正常完成
    h = createHarness(ChatBridge, { timeoutMs: 45_000 })
    await h.runner.start()
    const accepted = await h.command('/task 定时器与资源清理-完成')
    const task = h.task(accepted.taskId)
    await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'agent started' })
    assert.equal(intervals.size, 1, 'bridge 500ms authority watcher armed while running')
    assert.equal(timeouts.size, 1, 'runner deadline timer armed while running')
    const rec = h.records[0]
    h.emitTaskEvent(rec, textMessage(1, '完成'))
    rec.idle.resolve({ kind: 'completed' })
    await settle(task._done)
    await flush()
    assert.equal(intervals.size, 0, 'authority watcher interval cleared')
    assert.equal(timeouts.size, 0, 'runner deadline timer cleared')
    assert.equal(rec.disposed, 1)
    assert.equal(h.workspace.attached.size, 0)
    assert.equal(h.runner.active.size, 0)
    assert.equal(h.runner.bySession.size, 0)
    assert.equal(task._timeoutTimer, undefined)
    assert.equal(task._dispose, undefined)
    assert.equal(task._stopResolve, undefined)
    assert.equal(h.jobKills.length, 0, 'normal completion does not kill foreign or owned jobs directly')

    // 取消：只 kill 当前 Agent 名下的 running Job，timer / handle / mapping 清零。
    c = createHarness(ChatBridge, { timeoutMs: 45_000 })
    await c.runner.start()
    const accepted2 = await c.command('/task 定时器与资源清理-取消')
    const task2 = c.task(accepted2.taskId)
    await waitFor(() => c.records.length === 1 && c.records[0].started, { label: 'second agent started' })
    assert.equal(intervals.size, 1)
    assert.equal(timeouts.size, 1)
    const rec2 = c.records[0]
    await c.command('/task cancel ' + task2.id)
    await settle(task2._done)
    await flush()
    assert.equal(intervals.size, 0)
    assert.equal(timeouts.size, 0)
    assert.equal(rec2.disposed, 1)
    assert.equal(c.workspace.attached.size, 0)
    assert.equal(c.runner.active.size, 0)
    assert.equal(c.runner.bySession.size, 0)
    assert.equal(task2._timeoutTimer, undefined)
    assert.equal(task2._dispose, undefined)
    assert.equal(task2._stopResolve, undefined)
    assert.deepEqual(c.jobKills, [{ id: 'owned-job', owner: rec2.agent.id, reason: 'task cancellation' }])
    assert.equal(c.jobKills.some(k => k.id === 'foreign-job' || k.id === 'unowned-job' || k.id === 'stopping-job'), false)
  } finally {
    globalThis.setInterval = realSetInterval; globalThis.clearInterval = realClearInterval
    globalThis.setTimeout = realSetTimeout; globalThis.clearTimeout = realClearTimeout
    if (h) await h.stop()
    if (c) await c.stop()
  }
})

test('B11 桥停止时释放事件订阅并停止后台执行器', async () => {
  const h = createHarness(ChatBridge)
  const calls = []
  h.bridge.sessionEventOff = () => calls.push('session')
  h.bridge.sessionFlushOff = () => calls.push('flush')
  h.bridge.streamEventOff = () => calls.push('stream')
  h.bridge.foregroundWaits = new Map()
  let stopped = 0
  h.runner.stop = async (...args) => { stopped += 1; return AsyncTaskRunner.prototype.stop.apply(h.runner, args) }
  await h.bridge.stop()
  assert.equal(h.bridge.stopping, true)
  assert.deepEqual(calls.sort(), ['flush', 'session', 'stream'])
  assert.equal(h.bridge.sessionEventOff, undefined)
  assert.equal(h.bridge.sessionFlushOff, undefined)
  assert.equal(h.bridge.streamEventOff, undefined)
  assert.equal(h.bridge.registry.stopped, true)
  assert.equal(stopped, 1, 'bridge.stop awaits asyncTasks.stop exactly once')
  assert.equal(h.runner.stopping, true)
  assert.equal(h.runner.active.size + h.runner.bySession.size, 0)
})
