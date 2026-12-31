// R13-D06: AsyncTaskRunner completion determination must be evidence-based.
// Synthetic isolated runner tests only (no real Host/QQ/model claims).
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'

const OWNER = '10001'
const CHAT = 'private:' + OWNER
const settled = () => new Promise(resolve => setImmediate(resolve))

function makeRunner(options = {}) {
  const sent = []
  const handles = []
  let runner
  runner = new AsyncTaskRunner({
    adminUsers: [OWNER],
    log() {},
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['sent-' + sent.length] },
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000, ...(options.settings || {}) },
    stateFile: options.stateFile || '',
    now: options.now || (() => 1800000000000),
    canNotify: options.canNotify,
    getAccountId: options.getAccountId,
    launchAgent: options.launchAgent || (async task => {
      const idle = Promise.withResolvers()
      const rec = {
        task, sessionId: options.sessionId === undefined ? 'sess-' + task.id : options.sessionId,
        started: false, cancels: [], disposed: 0,
        agent: { session: {} },
        start() { this.started = true },
        whenIdle() { return idle.promise },
        cancel(cause) { this.cancels.push(cause); idle.resolve({ kind: 'cancelled' }) },
        dispose: async () => { this.disposed += 1 },
        finish() { idle.resolve({ kind: 'completed' }) },
        idle,
      }
      handles.push(rec)
      return rec
    }),
    ...(options.canNotify ? { canNotify: options.canNotify } : {}),
  })
  return { runner, sent, handles, task(id) { return runner.tasks.get(id) } }
}

async function startTask(ctx, prompt = '测试任务') {
  const accepted = await ctx.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + prompt })
  assert.equal(accepted.ok, true, JSON.stringify(accepted))
  const task = ctx.runner.tasks.get(accepted.taskId)
  // Wait until the runner has launched/activated the handle.
  for (let i = 0; i < 100 && !ctx.runner.active.has(task.id); i += 1) await settled()
  assert.equal(task.status, 'running')
  return { task, rec: ctx.handles.at(-1) }
}

async function finishTask(task) {
  const keep = setInterval(() => {}, 50)
  try { await task._done } finally { clearInterval(keep) }
}

const ev = (seq, type, data = {}) => ({ seq, type, data })
const say = (seq, text) => ev(seq, 'assistant/message', { message: { content: [{ type: 'text', text }] } })

function notifications(sent, taskId) {
  return sent.filter(item => item.text.includes('[' + taskId + ']'))
}

test('R13-D06 无回合/无结束事件不得判完成，状态查询与持久化一致', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'r13-d06-noidle-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  t.after(() => ctx.runner.stop())
  await ctx.runner.start()

  // R1: 0 events, idle resolves.
  const first = await startTask(ctx, '空 idle 任务')
  first.rec.finish()
  await finishTask(first.task)
  assert.equal(first.task.status, 'failed')
  assert.equal(first.task.outcome, 'unknown')
  assert.equal(first.task.turnEndReason, 'missing')
  assert.equal(first.task.effectStatus, 'unknown')
  assert.equal(first.task.result, undefined)
  const note = notifications(ctx.sent, first.task.id).at(-1).text
  assert.match(note, /^⚠️ 后台任务 /)
  assert.match(note, /执行结果未知/)
  assert.match(note, /未观察到回合结束事件/)
  assert.doesNotMatch(note, /✅|已完成/)
  const status = await ctx.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + first.task.id })
  assert.equal(status.task.status, 'failed')
  assert.equal(status.task.outcome, 'unknown')
  assert.equal(status.task.turnEndReason, 'missing')
  assert.doesNotMatch(ctx.sent.at(-1).text, /✅|已完成/)

  // Duplicate finalize cannot mutate the terminal result.
  await ctx.runner._finalize(first.task, 'completed', { result: '迟到结果' })
  assert.equal(first.task.status, 'failed')
  assert.equal(first.task.result, undefined)
  const disk = JSON.parse(await readFile(stateFile, 'utf8'))
  const saved = disk.tasks.find(item => item.id === first.task.id)
  assert.equal(saved.status, 'failed')
  assert.equal(saved.outcome, 'unknown')
  assert.equal(saved.turnEndReason, 'missing')

  // R7: uncorrelated session (empty sessionId) receives no runner events.
  const second = await startTask(ctx, '失去事件关联的任务')
  ctx.runner.onSessionEvent('', ev(1, 'turn/end', { reason: { kind: 'completed' } }))
  second.rec.finish()
  await finishTask(second.task)
  assert.equal(second.task.status, 'failed')
  assert.equal(second.task.outcome, 'unknown')
  assert.equal(second.task.turnEndReason, 'missing')
  assert.equal(second.task.turnsStarted, 0)
})

test('R13-D06 纯对话完成与无证据完成分层', async t => {
  const ctx = makeRunner()
  t.after(() => ctx.runner.stop())
  await ctx.runner.start()

  // C1: text-only reply is pure-dialogue completion, never claimed as executed task.
  const chat = await startTask(ctx, '你好，介绍一下你自己')
  ctx.runner.onSessionEvent(chat.rec.sessionId, ev(1, 'turn/start'))
  ctx.runner.onSessionEvent(chat.rec.sessionId, say(2, '你好，我是助手。'))
  ctx.runner.onSessionEvent(chat.rec.sessionId, ev(3, 'turn/end', { reason: { kind: 'completed' } }))
  chat.rec.finish()
  await finishTask(chat.task)
  assert.equal(chat.task.status, 'completed')
  assert.equal(chat.task.outcome, 'chat-complete')
  assert.equal(chat.task.evidenceKind, 'text-only')
  assert.equal(chat.task.hasVisibleText, true)
  const chatNote = notifications(ctx.sent, chat.task.id).at(-1).text
  assert.match(chatNote, /^💬 后台任务 /)
  assert.match(chatNote, /纯对话回复/)
  assert.match(chatNote, /无实际执行证据/)
  assert.doesNotMatch(chatNote, /✅|已完成/)
  const chatStatus = await ctx.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + chat.task.id })
  assert.equal(chatStatus.task.status, 'completed')
  assert.equal(chatStatus.task.outcome, 'chat-complete')
  assert.match(ctx.sent.at(-1).text, /已回复（纯对话）/)
  assert.doesNotMatch(ctx.sent.at(-1).text, /✅|已完成/)

  // R2: action-looking prompt with text but zero tool calls is still chat-complete.
  const claim = await startTask(ctx, '创建 note.txt 并写入 hello')
  ctx.runner.onSessionEvent(claim.rec.sessionId, ev(1, 'turn/start'))
  ctx.runner.onSessionEvent(claim.rec.sessionId, say(2, '已创建 note.txt 并写入 hello，文件已核对。'))
  ctx.runner.onSessionEvent(claim.rec.sessionId, ev(3, 'turn/end', { reason: { kind: 'completed' } }))
  claim.rec.finish()
  await finishTask(claim.task)
  assert.equal(claim.task.status, 'completed')
  assert.equal(claim.task.outcome, 'chat-complete')
  assert.equal(claim.task.toolCalls, 0)
  assert.equal(claim.task.toolResults, 0)
  assert.equal(claim.task.evidenceKind, 'text-only')
  const claimNote = notifications(ctx.sent, claim.task.id).at(-1).text
  assert.match(claimNote, /无实际执行证据/)
  assert.doesNotMatch(claimNote, /✅|已完成/)

  // R3: empty completed turn has no evidence and must not be completed.
  const empty = await startTask(ctx, '空回合任务')
  ctx.runner.onSessionEvent(empty.rec.sessionId, ev(1, 'turn/start'))
  ctx.runner.onSessionEvent(empty.rec.sessionId, ev(2, 'step/start'))
  ctx.runner.onSessionEvent(empty.rec.sessionId, ev(3, 'turn/end', { reason: { kind: 'completed' } }))
  empty.rec.finish()
  await finishTask(empty.task)
  assert.equal(empty.task.status, 'failed')
  assert.equal(empty.task.outcome, 'unknown')
  assert.equal(empty.task.turnEndReason, 'completed')
  assert.equal(empty.task.evidenceKind, 'none')
  assert.equal(empty.task.result, undefined)
  const emptyNote = notifications(ctx.sent, empty.task.id).at(-1).text
  assert.match(emptyNote, /执行结果未知/)
  assert.doesNotMatch(emptyNote, /✅|已完成/)
})

test('R13-D06 turn/end 结束原因 fail-closed：interrupted/forked/未知/缺失', async t => {
  const ctx = makeRunner()
  t.after(() => ctx.runner.stop())
  await ctx.runner.start()
  for (const kind of ['interrupted', 'forked', 'plugin-extended-stop']) {
    const run = await startTask(ctx, '结束原因 ' + kind)
    ctx.runner.onSessionEvent(run.rec.sessionId, ev(1, 'turn/start'))
    ctx.runner.onSessionEvent(run.rec.sessionId, say(2, '看起来做完了'))
    ctx.runner.onSessionEvent(run.rec.sessionId, ev(3, 'turn/end', { reason: { kind } }))
    run.rec.finish()
    await finishTask(run.task)
    assert.equal(run.task.status, 'failed', kind)
    assert.equal(run.task.outcome, 'unknown', kind)
    assert.equal(run.task.turnEndReason, kind)
    const note = notifications(ctx.sent, run.task.id).at(-1).text
    assert.match(note, /执行结果未知/)
    assert.doesNotMatch(note, /✅|已完成/)
  }
  // turn/end completed without turn/start is also not completion.
  const noStart = await startTask(ctx, '缺开始事件')
  ctx.runner.onSessionEvent(noStart.rec.sessionId, say(1, '完成了'))
  ctx.runner.onSessionEvent(noStart.rec.sessionId, ev(2, 'turn/end', { reason: { kind: 'completed' } }))
  noStart.rec.finish()
  await finishTask(noStart.task)
  assert.equal(noStart.task.status, 'failed')
  assert.equal(noStart.task.outcome, 'unknown')
  assert.match(noStart.task.error, /turn\/start/)

  // A followup turn that never closes must not inherit the earlier closer.
  const follow = await startTask(ctx, '多回合任务')
  ctx.runner.onSessionEvent(follow.rec.sessionId, ev(1, 'turn/start'))
  ctx.runner.onSessionEvent(follow.rec.sessionId, say(2, '第一回合'))
  ctx.runner.onSessionEvent(follow.rec.sessionId, ev(3, 'turn/end', { reason: { kind: 'completed' } }))
  ctx.runner.onSessionEvent(follow.rec.sessionId, ev(4, 'turn/start'))
  ctx.runner.onSessionEvent(follow.rec.sessionId, say(5, '第二回合但没有结束事件'))
  follow.rec.finish()
  await finishTask(follow.task)
  assert.equal(follow.task.status, 'failed')
  assert.equal(follow.task.outcome, 'unknown')
  assert.equal(follow.task.turnEndReason, 'missing')
  assert.equal(follow.task.turnsStarted, 2)
})

test('R13-D06 工具配对与真实回执：未配对/未知/部分/实际任务完成', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'r13-d06-tools-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  t.after(() => ctx.runner.stop())
  await ctx.runner.start()

  // R6: tool/call without a paired result must not complete.
  const unpaired = await startTask(ctx, '未配对工具调用')
  ctx.runner.onSessionEvent(unpaired.rec.sessionId, ev(1, 'turn/start'))
  ctx.runner.onSessionEvent(unpaired.rec.sessionId, ev(2, 'tool/call', { callId: 'call-r6', name: 'apply_patch' }))
  ctx.runner.onSessionEvent(unpaired.rec.sessionId, say(3, '完成了。'))
  ctx.runner.onSessionEvent(unpaired.rec.sessionId, ev(4, 'turn/end', { reason: { kind: 'completed' } }))
  unpaired.rec.finish()
  await finishTask(unpaired.task)
  assert.equal(unpaired.task.status, 'failed')
  assert.equal(unpaired.task.outcome, 'unknown')
  assert.equal(unpaired.task.toolCalls, 1)
  assert.equal(unpaired.task.toolResults, 0)
  assert.equal(unpaired.task.toolUnpaired, 1)
  assert.match(notifications(ctx.sent, unpaired.task.id).at(-1).text, /未获得配对结果/)
  assert.doesNotMatch(notifications(ctx.sent, unpaired.task.id).at(-1).text, /✅|已完成/)

  // A result for a different callId does not pair either.
  const mismatch = await startTask(ctx, '错配工具结果')
  ctx.runner.onSessionEvent(mismatch.rec.sessionId, ev(1, 'turn/start'))
  ctx.runner.onSessionEvent(mismatch.rec.sessionId, ev(2, 'tool/call', { callId: 'call-a', name: 'read_file' }))
  ctx.runner.onSessionEvent(mismatch.rec.sessionId, ev(3, 'tool/result', { message: { source: { kind: 'tool', callId: 'call-b' }, isError: false } }))
  ctx.runner.onSessionEvent(mismatch.rec.sessionId, ev(4, 'turn/end', { reason: { kind: 'completed' } }))
  mismatch.rec.finish()
  await finishTask(mismatch.task)
  assert.equal(mismatch.task.status, 'failed')
  assert.equal(mismatch.task.outcome, 'unknown')
  assert.equal(mismatch.task.toolPaired, 0)
  assert.ok(mismatch.task.toolUnpaired >= 1)

  // R5: completed turn after a tool error stays completed lifecycle but is partial, T06 wording kept.
  const partial = await startTask(ctx, '工具报错任务')
  const session = partial.rec.agent.session
  assert.equal(ctx.runner.recordFsObservation(
    { displayPath: 'a.txt' }, { kind: 'present', version: 'v-a' },
    { name: 'apply_patch', callId: 'call-r5', agent: { session } },
  ), true)
  ctx.runner.onSessionEvent(partial.rec.sessionId, ev(1, 'turn/start'))
  ctx.runner.onSessionEvent(partial.rec.sessionId, ev(2, 'tool/call', { callId: 'call-r5', name: 'apply_patch' }))
  ctx.runner.onSessionEvent(partial.rec.sessionId, ev(3, 'tool/result', { message: { source: { kind: 'tool', callId: 'call-r5' }, isError: true } }))
  ctx.runner.onSessionEvent(partial.rec.sessionId, say(4, '两个文件都已经修改好了。'))
  ctx.runner.onSessionEvent(partial.rec.sessionId, ev(5, 'turn/end', { reason: { kind: 'completed' } }))
  partial.rec.finish()
  await finishTask(partial.task)
  assert.equal(partial.task.status, 'completed')
  assert.equal(partial.task.outcome, 'partial')
  assert.equal(partial.task.toolErrors, 1)
  assert.equal(partial.task.evidenceKind, 'tool-observed')
  const partialNote = notifications(ctx.sent, partial.task.id).at(-1).text
  assert.match(partialNote, /^⚠️ 后台任务 /)
  assert.match(partialNote, /执行结束，实际结果待核对（工具调用报错）/)
  assert.match(partialNote, /宿主文件观察回执/)
  assert.doesNotMatch(partialNote, /✅|已完成（|任务已完成/)
  const savedPartial = JSON.parse(await readFile(stateFile, 'utf8')).tasks.find(item => item.id === partial.task.id)
  assert.equal(savedPartial.status, 'completed')
  assert.equal(savedPartial.outcome, 'partial')

  // E1: real file receipt, no visible text -> task-complete with receipts shown, no fixed empty sentence.
  const receipt = await startTask(ctx, '生成 note.txt')
  const receiptSession = receipt.rec.agent.session
  assert.equal(ctx.runner.recordFsObservation(
    { displayPath: 'work/note.txt' }, { kind: 'present', version: 'sha256-abc123' },
    { name: 'apply_patch', callId: 'call-e1', agent: { session: receiptSession } },
  ), true)
  ctx.runner.onSessionEvent(receipt.rec.sessionId, ev(1, 'turn/start'))
  ctx.runner.onSessionEvent(receipt.rec.sessionId, ev(2, 'tool/call', { callId: 'call-e1', name: 'apply_patch' }))
  ctx.runner.onSessionEvent(receipt.rec.sessionId, ev(3, 'tool/result', { message: { source: { kind: 'tool', callId: 'call-e1' }, isError: false } }))
  ctx.runner.onSessionEvent(receipt.rec.sessionId, ev(4, 'turn/end', { reason: { kind: 'completed' } }))
  receipt.rec.finish()
  await finishTask(receipt.task)
  assert.equal(receipt.task.status, 'completed')
  assert.equal(receipt.task.outcome, 'task-complete')
  assert.equal(receipt.task.evidenceKind, 'tool-observed')
  assert.equal(receipt.task.hasVisibleText, false)
  assert.equal(receipt.task.toolPaired, 1)
  assert.equal(receipt.task.result, undefined)
  const receiptNote = notifications(ctx.sent, receipt.task.id).at(-1).text
  assert.match(receiptNote, /^✅ 后台任务 /)
  assert.match(receiptNote, /已完成（耗时 /)
  assert.match(receiptNote, /无可见文本输出；宿主文件观察回执见下/)
  assert.match(receiptNote, /宿主文件观察回执/)
  assert.match(receiptNote, /work\/note\.txt：操作后观察为存在/)
  assert.doesNotMatch(receiptNote, /任务已完成（模型没有返回可见文本）/)
  const detail = await ctx.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + receipt.task.id })
  assert.equal(detail.task.status, 'completed')
  assert.equal(detail.task.outcome, 'task-complete')
  assert.equal(detail.task.effectReceiptCount, 1)
  assert.match(ctx.sent.at(-1).text, /完成判定：实际任务完成/)
  assert.match(ctx.sent.at(-1).text, /宿主文件观察回执/)
  assert.match(ctx.sent.at(-1).text, /work\/note\.txt/)
})

test('R13-D06 复用 DSH ToolCallRecovery 语义：TOOL_OUTCOME_UNKNOWN 与 TOOL_NOT_STARTED', async t => {
  const ctx = makeRunner()
  t.after(() => ctx.runner.stop())
  await ctx.runner.start()

  const unknown = await startTask(ctx, '工具结果未知')
  ctx.runner.onSessionEvent(unknown.rec.sessionId, ev(1, 'turn/start'))
  ctx.runner.onSessionEvent(unknown.rec.sessionId, {
    seq: 2, type: 'assistant/message',
    data: { message: { content: [{ type: 'tool-call', id: 'call-unknown' }] } },
  })
  ctx.runner.onSessionEvent(unknown.rec.sessionId, ev(3, 'tool/call', { callId: 'call-unknown', name: 'apply_patch' }))
  ctx.runner.onSessionEvent(unknown.rec.sessionId, {
    seq: 4, type: 'tool/result',
    data: { error: { code: 'TOOL_OUTCOME_UNKNOWN' }, message: { id: 'interrupted-tool-result-call-unknown', source: { kind: 'tool', callId: 'call-unknown' }, isError: true } },
  })
  ctx.runner.onSessionEvent(unknown.rec.sessionId, ev(5, 'turn/end', { reason: { kind: 'completed' } }))
  unknown.rec.finish()
  await finishTask(unknown.task)
  assert.equal(unknown.task.status, 'failed')
  assert.equal(unknown.task.outcome, 'unknown')
  assert.equal(unknown.task.toolOutcomeUnknown, true)
  assert.equal(unknown.task.toolPaired, 0)
  const unknownNote = notifications(ctx.sent, unknown.task.id).at(-1).text
  assert.match(unknownNote, /TOOL_OUTCOME_UNKNOWN/)
  assert.doesNotMatch(unknownNote, /✅|已完成/)

  const notStarted = await startTask(ctx, '工具未启动')
  ctx.runner.onSessionEvent(notStarted.rec.sessionId, ev(1, 'turn/start'))
  ctx.runner.onSessionEvent(notStarted.rec.sessionId, ev(2, 'tool/call', { callId: 'call-ns', name: 'apply_patch' }))
  ctx.runner.onSessionEvent(notStarted.rec.sessionId, {
    seq: 3, type: 'tool/result',
    data: { error: { code: 'TOOL_NOT_STARTED' }, message: { id: 'interrupted-tool-result-call-ns', source: { kind: 'tool', callId: 'call-ns' }, isError: true } },
  })
  ctx.runner.onSessionEvent(notStarted.rec.sessionId, say(4, '完成了'))
  ctx.runner.onSessionEvent(notStarted.rec.sessionId, ev(5, 'turn/end', { reason: { kind: 'completed' } }))
  notStarted.rec.finish()
  await finishTask(notStarted.task)
  assert.equal(notStarted.task.outcome, 'partial')
  assert.equal(notStarted.task.toolNotStarted, 1)
  assert.doesNotMatch(notifications(ctx.sent, notStarted.task.id).at(-1).text, /✅|已完成（|任务已完成/)
})

test('R13-D06 重启恢复、旧记录保守展示、取消与通知失败一致', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'r13-d06-restart-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  t.after(() => ctx.runner.stop())
  await ctx.runner.start()

  // Persist a verified task-complete record and restore it in a new runner.
  const done = await startTask(ctx, '真实回执任务')
  const session = done.rec.agent.session
  assert.equal(ctx.runner.recordFsObservation(
    { displayPath: 'out/result.txt' }, { kind: 'present', version: 'v1' },
    { name: 'apply_patch', callId: 'call-done', agent: { session } },
  ), true)
  ctx.runner.onSessionEvent(done.rec.sessionId, ev(1, 'turn/start'))
  ctx.runner.onSessionEvent(done.rec.sessionId, ev(2, 'tool/call', { callId: 'call-done', name: 'apply_patch' }))
  ctx.runner.onSessionEvent(done.rec.sessionId, ev(3, 'tool/result', { message: { source: { kind: 'tool', callId: 'call-done' }, isError: false } }))
  ctx.runner.onSessionEvent(done.rec.sessionId, ev(4, 'turn/end', { reason: { kind: 'completed' } }))
  done.rec.finish()
  await finishTask(done.task)
  await ctx.runner.flush()
  await ctx.runner.stop()

  // Seed a running task and a legacy completed task alongside the persisted task.
  const disk = JSON.parse(await readFile(stateFile, 'utf8'))
  disk.tasks.push({
    id: 'T91', chatId: CHAT, ownerId: OWNER, prompt: '重启时运行中', status: 'running',
    createdAt: 1000, updatedAt: 1100, startedAt: 1050, attempts: 1, notified: false, delivery: 'none', deliveryState: 'pending',
    turnsStarted: 1, toolCalls: 1, toolResults: 0, toolErrors: 0,
  })
  disk.tasks.push({
    id: 'T92', chatId: CHAT, ownerId: OWNER, prompt: '旧版完成记录', status: 'completed', result: '旧结果',
    createdAt: 1000, updatedAt: 1100, finishedAt: 1100, startedAt: 1050, attempts: 1, notified: false, delivery: 'none', deliveryState: 'pending',
  })
  disk.nextSeq = 93
  await writeFile(stateFile, JSON.stringify(disk, null, 2), 'utf8')

  const sent = []
  let relaunches = 0
  const restored = new AsyncTaskRunner({
    adminUsers: [OWNER], stateFile, log() {}, now: () => 2000000000000,
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['sent-r-' + sent.length] },
    launchAgent: async () => { relaunches += 1; throw new Error('must never relaunch') },
  })
  t.after(() => restored.stop())
  await restored.start()
  assert.equal(relaunches, 0)
  const restoredDone = restored.tasks.get(done.task.id)
  assert.equal(restoredDone.status, 'completed')
  assert.equal(restoredDone.outcome, 'task-complete')
  assert.equal(restoredDone.turnEndReason, 'completed')
  assert.equal(restoredDone.evidenceKind, 'tool-observed')
  assert.equal(restoredDone.hasVisibleText, false)
  assert.equal(restoredDone.toolPaired, 1)
  assert.equal(restoredDone.effectReceipts[0].path, 'out/result.txt')
  assert.equal(restoredDone.effectReceiptCount, 1)
  const status = await restored.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + done.task.id })
  assert.equal(status.task.outcome, 'task-complete')
  assert.match(sent.at(-1).text, /完成判定：实际任务完成/)
  assert.match(sent.at(-1).text, /out\/result\.txt/)

  const interrupted = restored.tasks.get('T91')
  assert.equal(interrupted.status, 'failed')
  assert.equal(interrupted.outcome, 'unknown')
  assert.equal(interrupted.effectStatus, 'unknown')
  assert.equal(interrupted.attempts, 1)

  const legacy = restored.tasks.get('T92')
  assert.equal(legacy.status, 'completed')
  assert.equal(legacy.legacyCompletion, true)
  assert.equal(legacy.outcome, undefined)
  await restored.notifyPending()
  const legacyNote = sent.filter(item => item.text.includes('[T92]')).at(-1).text
  assert.match(legacyNote, /旧记录，无完成依据/)
  assert.doesNotMatch(legacyNote, /✅|已完成/)
  const legacyStatus = await restored.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status T92' })
  assert.equal(legacyStatus.task.legacyCompletion, true)
  assert.match(sent.at(-1).text, /旧记录，无完成依据/)
  assert.doesNotMatch(sent.at(-1).text, /✅|已完成/)
  assert.equal(sent.filter(item => item.text.includes('[T91]')).length, 1)
  assert.match(sent.filter(item => item.text.includes('[T91]'))[0].text, /执行结果未知/)
  await restored.notifyPending()
  assert.equal(sent.filter(item => item.text.includes('[T91]')).length, 1, 'no blind resend')

  // Queued cancellation and running cancellation remain distinct and never resent.
  const cancelCtx = makeRunner()
  t.after(() => cancelCtx.runner.stop())
  await cancelCtx.runner.start()
  const running = await startTask(cancelCtx, '运行中取消')
  cancelCtx.runner.onSessionEvent(running.rec.sessionId, ev(1, 'turn/start'))
  cancelCtx.runner.onSessionEvent(running.rec.sessionId, ev(2, 'tool/call', { callId: 'call-c', name: 'apply_patch' }))
  const cancel = await cancelCtx.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel ' + running.task.id })
  assert.equal(cancel.ok, true)
  await finishTask(running.task)
  assert.equal(running.task.status, 'cancelled')
  assert.equal(running.task.outcome, 'cancelled')
  assert.equal(running.task.effectStatus, 'unknown')
  assert.match(notifications(cancelCtx.sent, running.task.id).at(-1).text, /^🛑 后台任务 /)
})

test('R13-D06 通知失败不盲重发，超时失败与 whenIdle 抛错相邻回归', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'r13-d06-notify-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const stateFile = join(dir, 'tasks.json')
  const sent = []
  let calls = 0
  const handleIdle = Promise.withResolvers()
  let handle
  const runner = new AsyncTaskRunner({
    adminUsers: [OWNER], stateFile, log() {}, now: () => 1800000000000,
    sendToChat: async (chatId, text) => {
      calls += 1
      sent.push({ chatId, text })
      if (/已接单/.test(text)) return ['receipt']
      throw new Error('simulated notification transport failure')
    },
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 2, timeoutMs: 60_000 },
    launchAgent: async task => {
      handle = {
        sessionId: 'notify-session', agent: { session: {} },
        start() {},
        whenIdle() { return handleIdle.promise },
        cancel() { handleIdle.resolve({ kind: 'cancelled' }) },
        dispose: async () => {},
      }
      return handle
    },
  })
  t.after(() => runner.stop())
  await runner.start()
  const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task 通知失败任务' })
  const task = runner.tasks.get(accepted.taskId)
  for (let i = 0; i < 100 && !runner.active.has(task.id); i += 1) await settled()
  runner.onSessionEvent('notify-session', ev(1, 'turn/start'))
  runner.onSessionEvent('notify-session', saysafe(2))
  runner.onSessionEvent('notify-session', ev(3, 'turn/end', { reason: { kind: 'completed' } }))
  handleIdle.resolve({ kind: 'completed' })
  await finishTask(task)
  assert.equal(task.status, 'completed')
  assert.equal(task.outcome, 'chat-complete')
  assert.equal(task.deliveryState, 'outcome-unknown')
  assert.equal(task.notified, true)
  const callsAfter = calls
  await runner.notifyPending()
  await runner.notifyPending()
  assert.equal(calls, callsAfter, 'outcome-unknown notification is never resent')
  const disk = JSON.parse(await readFile(stateFile, 'utf8'))
  const saved = disk.tasks.find(item => item.id === task.id)
  assert.equal(saved.status, 'completed')
  assert.equal(saved.outcome, 'chat-complete')
  assert.equal(saved.deliveryState, 'outcome-unknown')

  // R15-D06: timeout after dispatch has unknown side effects -> failed/unknown (was failed/failed before the fix).
  const timeoutDir = await mkdtemp(join(tmpdir(), 'r13-d06-timeout-'))
  t.after(() => rm(timeoutDir, { recursive: true, force: true }))
  const timeoutRunner = new AsyncTaskRunner({
    adminUsers: [OWNER], log() {}, stateFile: join(timeoutDir, 'tasks.json'), now: () => 1800000000000,
    sendToChat: async () => ['sent'],
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 1, timeoutMs: 30 },
    launchAgent: async () => ({
      sessionId: 'timeout-session',
      start() {},
      whenIdle() { return new Promise(() => {}) },
      cancel() {},
      dispose: async () => {},
    }),
  })
  t.after(() => timeoutRunner.stop())
  await timeoutRunner.start()
  const tAccepted = await timeoutRunner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task 超时任务' })
  const tTask = timeoutRunner.tasks.get(tAccepted.taskId)
  await finishTask(tTask)
  assert.equal(tTask.status, 'failed')
  assert.equal(tTask.outcome, 'unknown')
  assert.equal(tTask.effectStatus, 'unknown')
  assert.match(tTask.error, /超时/)

  // whenIdle rejection after dispatch is unknown result, not success.
  const idleDir = await mkdtemp(join(tmpdir(), 'r13-d06-idlethrow-'))
  t.after(() => rm(idleDir, { recursive: true, force: true }))
  const idleRunner = new AsyncTaskRunner({
    adminUsers: [OWNER], log() {}, stateFile: join(idleDir, 'tasks.json'), now: () => 1800000000000,
    sendToChat: async () => ['sent'],
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 1, timeoutMs: 60_000 },
    launchAgent: async () => ({
      sessionId: 'idle-throw-session', start() {},
      whenIdle() { return Promise.reject(new Error('idle boom')) },
      cancel() {}, dispose: async () => {},
    }),
  })
  t.after(() => idleRunner.stop())
  await idleRunner.start()
  const iAccepted = await idleRunner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task idle 抛错' })
  const iTask = idleRunner.tasks.get(iAccepted.taskId)
  await finishTask(iTask)
  assert.equal(iTask.status, 'failed')
  assert.equal(iTask.outcome, 'unknown')
  assert.match(iTask.error, /idle boom/)
})

function saysafe(seq) {
  return say(seq, '通知失败任务结果')
}
