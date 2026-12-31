#!/usr/bin/env node
/**
 * R13-D06-TASK-EVIDENCE independent probe.
 *
 * Reads the real overlay/dsh-onebot-qq/lib/async-task-runner.js from a
 * caller-supplied path and exercises it through a controlled, scripted host
 * (fake launchAgent handle + synthetic DSH session events + real temporary
 * files for receipt scenarios). This is an isolated synthetic probe, NOT a
 * real Host / QQ / model acceptance test. No network I/O, no credentials, no
 * private user data; every temporary path is created under the OS temp dir
 * and removed before exit.
 *
 * Covers the 18 R12-V11-PREP scenarios with corrected expectations plus added
 * normal text, real tool receipt, partial execution, unknown result, restart,
 * cancellation, notification failure, and adjacent regression scenarios.
 *
 * Usage:
 *   node probe-r13-d06-task-evidence.mjs \
 *     [--runner <path>] [--candidate <label>] [--out <evidence.json>]
 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const args = {}
for (let i = 2; i < process.argv.length; i += 1) {
  const key = process.argv[i]
  if (key === '--runner') args.runner = process.argv[++i]
  else if (key === '--candidate') args.candidate = process.argv[++i]
  else if (key === '--out') args.out = process.argv[++i]
  else throw new Error('未知参数: ' + key)
}
const defaultRunner = join(HERE, '../../../overlay/dsh-onebot-qq/lib/async-task-runner.js')
const runnerPath = resolve(args.runner || defaultRunner)
const runnerText = await readFile(runnerPath, 'utf8')
const runnerSha256 = createHash('sha256').update(runnerText).digest('hex')
const { AsyncTaskRunner } = await import(pathToFileURL(runnerPath).href)

const OWNER = '10001'
const CHAT = 'private:' + OWNER
const startedAtIso = new Date().toISOString()

function sha256(text) { return createHash('sha256').update(text).digest('hex') }
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
const asst = text => ({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } })
const turnStart = () => ({ type: 'turn/start' })
const stepStart = () => ({ type: 'step/start' })
const toolCall = (callId, name) => ({ type: 'tool/call', data: { callId, name } })
const toolResult = (callId, isError = false) => ({
  type: 'tool/result',
  data: { message: { source: { kind: 'tool', callId }, toolCallId: callId, isError } },
})
const turnEnd = kind => ({ type: 'turn/end', data: { reason: typeof kind === 'string' ? { kind } : kind } })

async function withTemp(tag, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'r13-d06-probe-' + tag + '-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

function makeRunner({ launchAgent, sent = [], sendToChat, settings = {}, stateFile = '' }) {
  return new AsyncTaskRunner({
    log: () => {},
    stateFile,
    adminUsers: [OWNER],
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000, ...settings },
    sendToChat: sendToChat ?? (async (chatId, text) => { sent.push({ chatId, text }); return ['receipt']; }),
    canNotify: () => true,
    launchAgent,
  })
}

function submit(runner, text) {
  return runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + text })
}

function scriptedHandle(sessionId, extra = {}) {
  const started = Promise.withResolvers()
  const idle = Promise.withResolvers()
  const stats = { start: 0, cancel: 0, dispose: 0 }
  return {
    handle: {
      sessionId,
      ...(extra.agent ? { agent: extra.agent } : {}),
      start() { stats.start += 1; started.resolve() },
      whenIdle() { return idle.promise },
      cancel() { stats.cancel += 1; if (extra.cooperativeCancel !== false) idle.resolve({ kind: 'cancelled' }) },
      dispose() { stats.dispose += 1 },
    },
    started: started.promise,
    idle,
    stats,
  }
}

function emit(runner, sessionId, seqBox, event) {
  runner.onSessionEvent(sessionId, { seq: seqBox.seq++, ...event })
}

async function deadline(promise, ms, label) {
  let timer
  const guard = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout waiting for ' + label)), ms) })
  try { return await Promise.race([promise, guard]) } finally { clearTimeout(timer) }
}

async function settleTask(task) {
  await deadline(Promise.resolve(task._done), 4000, 'task._done')
  await tick(5)
}

function taskSnapshot(task) {
  return {
    status: task.status,
    outcome: task.outcome,
    legacyCompletion: task.legacyCompletion === true,
    turnEndReason: task.turnEndReason,
    hasVisibleText: task.hasVisibleText === true,
    evidenceKind: task.evidenceKind,
    toolPaired: task.toolPaired || 0,
    toolUnpaired: task.toolUnpaired || 0,
    toolNotStarted: task.toolNotStarted || 0,
    toolOutcomeUnknown: task.toolOutcomeUnknown === true,
    result: task.result,
    error: task.error,
    effectStatus: task.effectStatus,
    turnsStarted: task.turnsStarted || 0,
    modelSteps: task.modelSteps || 0,
    toolCalls: task.toolCalls || 0,
    toolResults: task.toolResults || 0,
    toolErrors: task.toolErrors || 0,
    attempts: task.attempts || 0,
    deliveryState: task.deliveryState,
    notified: task.notified === true,
    effectReceiptCount: Array.isArray(task.effectReceipts) ? task.effectReceipts.length : 0,
    effectReceipts: Array.isArray(task.effectReceipts)
      ? task.effectReceipts.map(r => ({ path: r.path, kind: r.kind, hasVersion: typeof r.version === 'string' }))
      : [],
  }
}

function notificationsOf(sent, taskId) {
  return sent.filter(item => new RegExp('\\[' + taskId + '\\]').test(item.text)).map(item => item.text)
}
function hasSuccessPrefix(notification) {
  return /^✅ 后台任务 \[T\d+\] 已完成/.test(notification)
}
function hasSuccessWord(notification) {
  return /✅|任务已完成|后台任务 \[T\d+\] 已完成/.test(notification)
}

function makeChecks(pairs) {
  return pairs.map(pair => {
    const [label, actual, expected] = pair
    if (pair.length < 3) return { label, actual, expected: true, ok: actual === true }
    return { label, actual, expected, ok: actual === expected }
  })
}

async function persistedTask(stateFile, id) {
  try {
    const parsed = JSON.parse(await readFile(stateFile, 'utf8'))
    return (parsed.tasks || []).find(t => t.id === id)
  } catch { return undefined }
}

const scenarios = []
async function record(id, title, kind, fn) {
  const started = Date.now()
  try {
    const { observations, checks } = await fn()
    scenarios.push({ id, title, kind, durationMs: Date.now() - started, observations, checks, pass: checks.every(c => c.ok) })
  } catch (error) {
    scenarios.push({ id, title, kind, durationMs: Date.now() - started, error: String(error?.stack || error), pass: false })
  }
}

// ------------------------------------------------------------ 18 fixed scenarios
await record('R1-idle-no-events', '无回合、无事件，whenIdle 立即返回不得判完成（空 idle）', 'fixed-R12', async () => {
  return withTemp('r1', async dir => {
    const stateFile = join(dir, 'tasks.json')
    const sent = []
    let launches = 0
    let handleBox
    const runner = makeRunner({
      stateFile, sent,
      launchAgent: async () => { launches += 1; handleBox = scriptedHandle('s-r1'); return handleBox.handle },
    })
    try {
      await runner.start()
      const accepted = await submit(runner, '整理会议记录并保存到文件（合成任务）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notes = notificationsOf(sent, task.id)
      const notif = notes[0] || ''
      const statusReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + task.id })
      const statusDetail = sent.at(-1)?.text || ''
      const beforeSecondFinalize = sent.length
      await runner._finalize(task, 'completed', { result: '迟到结果（合成）' })
      await runner.flush()
      const persisted = await persistedTask(stateFile, task.id)
      return {
        observations: {
          launches, task: taskSnapshot(task), notification: notif, notificationCount: notes.length,
          statusQuery: { status: statusReply.task?.status, outcome: statusReply.task?.outcome, turnEndReason: statusReply.task?.turnEndReason },
          statusDetail, secondFinalizeIgnored: task.status === 'failed' && task.result === undefined && sent.length === beforeSecondFinalize,
          persisted: persisted ? { status: persisted.status, outcome: persisted.outcome, turnEndReason: persisted.turnEndReason, result: persisted.result } : null,
        },
        checks: makeChecks([
          ['launchAgent called exactly once', launches, 1],
          ['task.status is failed', task.status, 'failed'],
          ['outcome is unknown', task.outcome, 'unknown'],
          ['turnEndReason is missing', task.turnEndReason, 'missing'],
          ['result is undefined', task.result, undefined],
          ['turnsStarted is 0', task.turnsStarted, 0],
          ['toolCalls is 0', task.toolCalls, 0],
          ['effectStatus is unknown', task.effectStatus, 'unknown'],
          ['notification starts with unknown notice', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification explains missing turn/end', notif.includes('未观察到回合结束事件'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
          ['notification sent exactly once', notes.length, 1],
          ['status query reports failed', statusReply.task?.status, 'failed'],
          ['status query reports unknown', statusReply.task?.outcome, 'unknown'],
          ['status detail never claims success', /✅|任务已完成/.test(statusDetail), false],
          ['second finalize cannot mutate terminal result', task.status === 'failed' && task.result === undefined && sent.length === beforeSecondFinalize, true],
          ['persisted status is failed', persisted?.status, 'failed'],
          ['persisted outcome is unknown', persisted?.outcome, 'unknown'],
          ['persisted turnEndReason is missing', persisted?.turnEndReason, 'missing'],
          ['persisted result is absent', persisted?.result, undefined],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('R2-text-only-operation-prompt', '操作类请求仅模型声称完成、无工具证据：只算纯对话完成，明确无实际执行证据', 'fixed-R12', async () => {
  return withTemp('r2', async dir => {
    const sent = []
    let handleBox
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-r2')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '在工作目录创建 note.txt，写入 hello 并核对文件内容')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-r2', seq, turnStart())
      emit(runner, 's-r2', seq, stepStart())
      emit(runner, 's-r2', seq, asst('已创建 note.txt 并写入 hello，文件已核对。'))
      emit(runner, 's-r2', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      const statusReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + task.id })
      const statusDetail = sent.at(-1)?.text || ''
      return {
        observations: {
          prompt: task.prompt, executionMode: task.executionMode, task: taskSnapshot(task), notification: notif,
          statusLabel: runner._label(task), statusDetail,
          statusQuery: { status: statusReply.task?.status, outcome: statusReply.task?.outcome },
        },
        checks: makeChecks([
          ['task.status is completed', task.status, 'completed'],
          ['outcome is chat-complete (not task-complete)', task.outcome, 'chat-complete'],
          ['evidenceKind is text-only', task.evidenceKind, 'text-only'],
          ['hasVisibleText is true', task.hasVisibleText, true],
          ['toolCalls is 0', task.toolCalls, 0],
          ['toolResults is 0', task.toolResults, 0],
          ['toolPaired is 0', task.toolPaired, 0],
          ['result is the unverified model claim', task.result, '已创建 note.txt 并写入 hello，文件已核对。'],
          ['notification starts with pure-dialogue notice', notif.startsWith('💬 后台任务 [' + task.id + '] 纯对话回复'), true],
          ['notification states no actual execution evidence', notif.includes('无实际执行证据'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
          ['status label is pure-dialogue reply', runner._label(task), '已回复（纯对话）'],
          ['status detail labels pure-dialogue completion', statusDetail.includes('完成判定：纯对话完成（回合结束=completed；有可见文本；证据=仅文本）'), true],
          ['status query keeps outcome chat-complete', statusReply.task?.outcome, 'chat-complete'],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('R3-empty-completed-turn', '只有 turn/end completed、无文本无工具：不得判完成，不再返回固定完成句', 'fixed-R12', async () => {
  return withTemp('r3', async dir => {
    const stateFile = join(dir, 'tasks.json')
    const sent = []
    let handleBox
    const runner = makeRunner({ stateFile, sent, launchAgent: async () => (handleBox = scriptedHandle('s-r3')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '检查仓库状态并汇报（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-r3', seq, turnStart())
      emit(runner, 's-r3', seq, stepStart())
      emit(runner, 's-r3', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      const persisted = await persistedTask(stateFile, task.id)
      return {
        observations: { task: taskSnapshot(task), notification: notif, persistedStatus: persisted?.status, persistedOutcome: persisted?.outcome },
        checks: makeChecks([
          ['task.status is failed', task.status, 'failed'],
          ['outcome is unknown', task.outcome, 'unknown'],
          ['turnEndReason is completed', task.turnEndReason, 'completed'],
          ['evidenceKind is none', task.evidenceKind, 'none'],
          ['result is undefined', task.result, undefined],
          ['toolCalls is 0', task.toolCalls, 0],
          ['notification starts with unknown notice', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification explains no evidence', notif.includes('未观察到可见文本、配对工具结果或文件回执'), true],
          ['notification has no fixed completion sentence', notif.includes('任务已完成（模型没有返回可见文本）'), false],
          ['notification has no success marker', hasSuccessWord(notif), false],
          ['persisted status is failed', persisted?.status, 'failed'],
          ['persisted outcome is unknown', persisted?.outcome, 'unknown'],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('R4-unhandled-turn-end-reasons', 'DSH interrupted/forked/未知扩展结束原因不得归类为 completed', 'fixed-R12', async () => {
  return withTemp('r4', async dir => {
    const results = []
    for (const [label, kind] of [['interrupted', 'interrupted'], ['forked', 'forked'], ['unknown-extension', 'plugin-extended-stop']]) {
      const stateFile = join(dir, 'tasks-' + label + '.json')
      const sent = []
      let handleBox
      const runner = makeRunner({ stateFile, sent, launchAgent: async () => (handleBox = scriptedHandle('s-r4-' + label)).handle })
      try {
        await runner.start()
        const accepted = await submit(runner, '压缩/中断场景（合成 ' + label + '）')
        const task = runner.tasks.get(accepted.taskId)
        await deadline(handleBox.started, 2000, 'start')
        const seq = { seq: 1 }
        emit(runner, 's-r4-' + label, seq, turnStart())
        emit(runner, 's-r4-' + label, seq, asst('看起来做完了。'))
        emit(runner, 's-r4-' + label, seq, turnEnd(kind))
        handleBox.idle.resolve({ kind: 'completed' })
        await settleTask(task)
        await runner.flush()
        const notif = notificationsOf(sent, task.id)[0] || ''
        const persisted = await persistedTask(stateFile, task.id)
        results.push({
          reasonKind: kind, status: task.status, outcome: task.outcome, turnEndReason: task.turnEndReason,
          result: task.result, notification: notif,
          notificationStartsWithUnknown: notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'),
          notificationHasSuccess: hasSuccessWord(notif),
          persistedStatus: persisted?.status, persistedOutcome: persisted?.outcome, persistedReason: persisted?.turnEndReason,
        })
      } finally { await runner.stop() }
    }
    return {
      observations: { results },
      checks: makeChecks(results.flatMap(r => [
        ['reason ' + r.reasonKind + ' status is failed', r.status, 'failed'],
        ['reason ' + r.reasonKind + ' outcome is unknown', r.outcome, 'unknown'],
        ['reason ' + r.reasonKind + ' turnEndReason is preserved', r.turnEndReason, r.reasonKind],
        ['reason ' + r.reasonKind + ' result is undefined', r.result, undefined],
        ['reason ' + r.reasonKind + ' notification starts with unknown notice', r.notificationStartsWithUnknown, true],
        ['reason ' + r.reasonKind + ' notification has no success marker', r.notificationHasSuccess, false],
        ['reason ' + r.reasonKind + ' persisted status is failed', r.persistedStatus, 'failed'],
        ['reason ' + r.reasonKind + ' persisted outcome is unknown', r.persistedOutcome, 'unknown'],
        ['reason ' + r.reasonKind + ' persisted reason preserved', r.persistedReason, r.reasonKind],
      ])),
    }
  })
})

await record('R5-tool-error-completed-status', 'toolErrors>0：生命周期完成但 outcome=partial，T06 中性文案保留', 'fixed-R12', async () => {
  return withTemp('r5', async dir => {
    const stateFile = join(dir, 'tasks.json')
    const sent = []
    let handleBox
    const runner = makeRunner({ stateFile, sent, launchAgent: async () => (handleBox = scriptedHandle('s-r5')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '修改 report.md 并生成摘要（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-r5', seq, turnStart())
      emit(runner, 's-r5', seq, stepStart())
      emit(runner, 's-r5', seq, toolCall('call-r5', 'apply_patch'))
      emit(runner, 's-r5', seq, toolResult('call-r5', true))
      emit(runner, 's-r5', seq, asst('报告可能已生成，请核对。'))
      emit(runner, 's-r5', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      const statusReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + task.id })
      const statusDetail = sent.at(-1)?.text || ''
      const persisted = await persistedTask(stateFile, task.id)
      return {
        observations: {
          task: taskSnapshot(task), notification: notif, statusDetail,
          statusQuery: { status: statusReply.task?.status, outcome: statusReply.task?.outcome },
          persistedStatus: persisted?.status, persistedOutcome: persisted?.outcome,
        },
        checks: makeChecks([
          ['task.status is completed lifecycle', task.status, 'completed'],
          ['task.outcome is partial', task.outcome, 'partial'],
          ['toolErrors is 1', task.toolErrors, 1],
          ['toolPaired is 1', task.toolPaired, 1],
          ['toolUnpaired is 0', task.toolUnpaired, 0],
          ['evidenceKind is tool-observed', task.evidenceKind, 'tool-observed'],
          ['notification uses T06 neutral caveat', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结束，实际结果待核对（工具调用报错）'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
          ['status query keeps partial outcome', statusReply.task?.outcome, 'partial'],
          ['status detail labels partial completion', statusDetail.includes('完成判定：部分完成'), true],
          ['persisted status is completed', persisted?.status, 'completed'],
          ['persisted outcome is partial', persisted?.outcome, 'partial'],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('R6-tool-call-without-result', '有 tool/call 无配对 tool/result：不得判完成', 'fixed-R12', async () => {
  return withTemp('r6', async dir => {
    const sent = []
    let handleBox
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-r6')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '调用工具处理文件（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-r6', seq, turnStart())
      emit(runner, 's-r6', seq, stepStart())
      emit(runner, 's-r6', seq, toolCall('call-r6', 'apply_patch'))
      emit(runner, 's-r6', seq, asst('完成了。'))
      emit(runner, 's-r6', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      return {
        observations: { task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task.status is failed', task.status, 'failed'],
          ['outcome is unknown', task.outcome, 'unknown'],
          ['toolCalls is 1', task.toolCalls, 1],
          ['toolResults is 0', task.toolResults, 0],
          ['toolPaired is 0', task.toolPaired, 0],
          ['toolUnpaired is 1', task.toolUnpaired, 1],
          ['notification starts with unknown notice', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification says unpaired tool call', notif.includes('未获得配对结果'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('R7-uncorrelated-session-events', 'handle 无 sessionId，事件无法关联：不得因 idle 判完成', 'fixed-R12', async () => {
  return withTemp('r7', async dir => {
    const stateFile = join(dir, 'tasks.json')
    const sent = []
    let handleBox
    const runner = makeRunner({ stateFile, sent, launchAgent: async () => (handleBox = scriptedHandle('')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '未绑定会话标识的失败回合（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      runner.onSessionEvent('', { seq: 1, type: 'turn/start' })
      runner.onSessionEvent('', { seq: 2, type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'simulated failure' } } } })
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      const persisted = await persistedTask(stateFile, task.id)
      return {
        observations: { task: taskSnapshot(task), notification: notif, turnsStarted: task.turnsStarted || 0 },
        checks: makeChecks([
          ['task.status is failed', task.status, 'failed'],
          ['outcome is unknown', task.outcome, 'unknown'],
          ['turnEndReason is missing', task.turnEndReason, 'missing'],
          ['turnsStarted remains 0 (events uncorrelated)', task.turnsStarted, 0],
          ['notification starts with unknown notice', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
          ['persisted status is failed', persisted?.status, 'failed'],
          ['persisted outcome is unknown', persisted?.outcome, 'unknown'],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('C1-pure-chat-text-reply', '纯对话任务：文本回复 + turn/end completed 归为纯对话完成', 'fixed-R12', async () => {
  return withTemp('c1', async dir => {
    const sent = []
    let handleBox
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-c1')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '用一句话解释什么是冒泡排序')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-c1', seq, turnStart())
      emit(runner, 's-c1', seq, stepStart())
      emit(runner, 's-c1', seq, asst('冒泡排序是重复比较相邻元素并在逆序时交换，使较大元素逐步“浮”到末尾的排序方法。'))
      emit(runner, 's-c1', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      const statusReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + task.id })
      const statusDetail = sent.at(-1)?.text || ''
      return {
        observations: { executionMode: task.executionMode, task: taskSnapshot(task), notification: notif, statusDetail },
        checks: makeChecks([
          ['task.status is completed', task.status, 'completed'],
          ['outcome is chat-complete', task.outcome, 'chat-complete'],
          ['toolCalls is 0', task.toolCalls, 0],
          ['notification starts with pure-dialogue notice', notif.startsWith('💬 后台任务 [' + task.id + '] 纯对话回复'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
          ['status query keeps chat-complete', statusReply.task?.outcome, 'chat-complete'],
          ['status detail labels pure-dialogue reply', statusDetail.includes('回复（纯对话，无实际执行证据）'), true],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('C2-action-prompt-no-evidence-fields', '任务记录显式携带完成判定/证据字段，操作类 prompt 无证据时不是实际任务完成', 'fixed-R12', async () => {
  return withTemp('c2', async dir => {
    const sent = []
    let handleBox
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-c2')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '把 note.txt 写入 hello')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-c2', seq, turnStart())
      emit(runner, 's-c2', seq, asst('已完成。'))
      emit(runner, 's-c2', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const plain = await runner._plain(task)
      const plainKeys = Object.keys(plain).sort()
      const evidenceKeys = plainKeys.filter(k => /outcome|turnEndReason|hasVisibleText|evidenceKind|toolPaired|toolUnpaired|toolOutcomeUnknown|toolNotStarted|legacyCompletion/i.test(k))
      const notif = notificationsOf(sent, task.id)[0] || ''
      return {
        observations: { executionMode: task.executionMode, plainKeys, evidenceKeys, task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task.status is completed', task.status, 'completed'],
          ['outcome is chat-complete, not task-complete', task.outcome, 'chat-complete'],
          ['persisted shape carries evidence fields', evidenceKeys.length >= 4, true],
          ['persisted outcome is chat-complete', plain.outcome, 'chat-complete'],
          ['persisted evidenceKind is text-only', plain.evidenceKind, 'text-only'],
          ['persisted turnEndReason is completed', plain.turnEndReason, 'completed'],
          ['notification states no actual execution evidence', notif.includes('无实际执行证据'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('E1-verified-file-no-visible-text', '真实文件+present 回执、无可见文本：task-complete 且通知/状态展示有效回执', 'fixed-R12', async () => {
  return withTemp('e1', async dir => {
    const stateFile = join(dir, 'tasks.json')
    const sent = []
    const session = { id: 's-e1' }
    let handleBox
    const runner = makeRunner({
      stateFile, sent,
      launchAgent: async () => (handleBox = scriptedHandle('s-e1', { agent: { session } })).handle,
    })
    const workDir = join(dir, 'work')
    const target = join(workDir, 'note.txt')
    const content = 'hello from r13-d06-probe\n'
    const expectedSha = sha256(content)
    try {
      await runner.start()
      const accepted = await submit(runner, '创建 work/note.txt 并写入固定内容（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      await mkdir(workDir, { recursive: true })
      await writeFile(target, content, 'utf8')
      const diskSha = sha256(await readFile(target, 'utf8'))
      const receiptAccepted = runner.recordFsObservation(
        { displayPath: 'work/note.txt' },
        { kind: 'present', version: expectedSha },
        { name: 'apply_patch', callId: 'call-e1', agent: { session } },
      )
      const seq = { seq: 1 }
      emit(runner, 's-e1', seq, turnStart())
      emit(runner, 's-e1', seq, stepStart())
      emit(runner, 's-e1', seq, toolCall('call-e1', 'apply_patch'))
      emit(runner, 's-e1', seq, toolResult('call-e1', false))
      emit(runner, 's-e1', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      const persisted = await persistedTask(stateFile, task.id)
      const statusReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + task.id })
      const statusDetail = sent.at(-1)?.text || ''
      return {
        observations: {
          receiptAccepted, diskSha, expectedSha, diskMatchesExpected: diskSha === expectedSha,
          task: taskSnapshot(task), persistedReceipts: persisted?.effectReceipts,
          persistedOutcome: persisted?.outcome, persistedResult: persisted?.result,
          notification: notif, statusDetail,
          statusQuery: { status: statusReply.task?.status, outcome: statusReply.task?.outcome },
        },
        checks: makeChecks([
          ['receiptAccepted is true', receiptAccepted, true],
          ['disk file matches expected sha256', diskSha, expectedSha],
          ['task.status is completed', task.status, 'completed'],
          ['outcome is task-complete', task.outcome, 'task-complete'],
          ['evidenceKind is tool-observed', task.evidenceKind, 'tool-observed'],
          ['hasVisibleText is false', task.hasVisibleText, false],
          ['toolPaired is 1', task.toolPaired, 1],
          ['effectReceiptCount is 1', task.effectReceiptCount, 1],
          ['task.result is not a fake completion sentence', task.result, undefined],
          ['notification starts with verified completion notice', notif.startsWith('✅ 后台任务 [' + task.id + '] 已完成'), true],
          ['notification shows no-text receipt pointer', notif.includes('无可见文本输出；宿主文件观察回执见下'), true],
          ['notification displays host file receipt', notif.includes('宿主文件观察回执'), true],
          ['notification includes observed path', notif.includes('work/note.txt'), true],
          ['notification omits old no-text fallback', notif.includes('模型没有返回可见文本'), false],
          ['status detail states task-complete basis', statusDetail.includes('完成判定：实际任务完成'), true],
          ['status detail displays receipt path', statusDetail.includes('work/note.txt'), true],
          ['persisted outcome is task-complete', persisted?.outcome, 'task-complete'],
          ['persisted result is absent', persisted?.result, undefined],
          ['persisted receipt path is work/note.txt', persisted?.effectReceipts?.[0]?.path, 'work/note.txt'],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('S1-cancel-queued', '排队中取消：cancelled+cancelled，not-started，不创建 Agent', 'fixed-R12', async () => {
  return withTemp('s1', async dir => {
    const sent = []
    const handles = []
    const runner = makeRunner({
      sent, settings: { maxConcurrent: 1 },
      launchAgent: async () => { const box = scriptedHandle('s-s1-' + handles.length); handles.push(box); return box.handle },
    })
    try {
      await runner.start()
      const first = await submit(runner, '占住执行位（合成）')
      const t1 = runner.tasks.get(first.taskId)
      await deadline(handles[0].started, 2000, 'start')
      const second = await submit(runner, '排队后在开始前取消（合成）')
      const t2 = runner.tasks.get(second.taskId)
      const cancel = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel ' + t2.id })
      const seq = { seq: 1 }
      emit(runner, 's-s1-0', seq, turnStart())
      emit(runner, 's-s1-0', seq, asst('第一件完成'))
      emit(runner, 's-s1-0', seq, turnEnd('completed'))
      handles[0].idle.resolve({ kind: 'completed' })
      await settleTask(t1)
      await runner.flush()
      return {
        observations: {
          cancelReply: { ok: cancel.ok, status: cancel.status }, second: taskSnapshot(t2), first: taskSnapshot(t1),
          launches: handles.length, secondNotification: notificationsOf(sent, t2.id)[0] || '',
        },
        checks: makeChecks([
          ['cancel accepted', cancel.ok, true],
          ['queued cancel status is cancelled', t2.status, 'cancelled'],
          ['queued cancel outcome is cancelled', t2.outcome, 'cancelled'],
          ['queued cancel effectStatus is not-started', t2.effectStatus, 'not-started'],
          ['only one agent was launched', handles.length, 1],
          ['first task status is completed', t1.status, 'completed'],
          ['first task outcome is chat-complete', t1.outcome, 'chat-complete'],
          ['second notification starts with cancelled notice', (notificationsOf(sent, t2.id)[0] || '').startsWith('🛑 后台任务 [' + t2.id + '] 已取消'), true],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('S2-cancel-running-partial-write', '运行中已发生部分写入后取消：cancelled+cancelled，effectStatus unknown，不丢磁盘证据', 'fixed-R12', async () => {
  return withTemp('s2', async dir => {
    const stateFile = join(dir, 'tasks.json')
    const sent = []
    const target = join(dir, 'a.txt')
    let handleBox
    const runner = makeRunner({ stateFile, sent, launchAgent: async () => (handleBox = scriptedHandle('s-s2')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '修改两个文件（合成取消场景）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      await writeFile(target, 'after-a', 'utf8')
      const seq = { seq: 1 }
      emit(runner, 's-s2', seq, turnStart())
      emit(runner, 's-s2', seq, stepStart())
      emit(runner, 's-s2', seq, toolCall('call-s2', 'apply_patch'))
      const cancel = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel ' + task.id })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      const persisted = await persistedTask(stateFile, task.id)
      return {
        observations: {
          cancelReply: { ok: cancel.ok, status: cancel.status }, task: taskSnapshot(task), notification: notif,
          diskAfterCancel: await readFile(target, 'utf8'), persistedStatus: persisted?.status, persistedOutcome: persisted?.outcome,
        },
        checks: makeChecks([
          ['cancel reply is cancelling', cancel.status, 'cancelling'],
          ['task.status is cancelled', task.status, 'cancelled'],
          ['outcome is cancelled', task.outcome, 'cancelled'],
          ['effectStatus is unknown', task.effectStatus, 'unknown'],
          ['notification starts with cancelled notice', notif.startsWith('🛑 后台任务 [' + task.id + '] 已取消'), true],
          ['notification mentions actual result must be checked', notif.includes('实际操作结果待核对'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
          ['first file write remains on disk', await readFile(target, 'utf8'), 'after-a'],
          ['persisted outcome is cancelled', persisted?.outcome, 'cancelled'],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('S3-turn-error', '回合 error：failed+failed + effectStatus unknown + ❌ 失败通知', 'fixed-R12', async () => {
  return withTemp('s3', async dir => {
    const sent = []
    let handleBox
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-s3')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '触发模型回合失败（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-s3', seq, turnStart())
      emit(runner, 's-s3', seq, turnEnd({ kind: 'error', error: { message: 'simulated boom' } }))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      return {
        observations: { task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task.status is failed', task.status, 'failed'],
          ['outcome is failed', task.outcome, 'failed'],
          ['error is propagated', task.error, 'simulated boom'],
          ['effectStatus is unknown', task.effectStatus, 'unknown'],
          ['notification starts with failure notice', notif.startsWith('❌ 后台任务 [' + task.id + '] 执行失败'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('S4-timeout', '执行超时（R15-D06 修订：已派发后副作用未知 => failed+unknown，不再归为普通失败）', 'R15-updated-fixture', async () => {
  return withTemp('s4', async dir => {
    const sent = []
    let handleBox
    const runner = makeRunner({ sent, settings: { timeoutMs: 60 }, launchAgent: async () => (handleBox = scriptedHandle('s-s4')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '超时场景（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      return {
        observations: { task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task.status is failed', task.status, 'failed'],
          ['outcome is unknown (dispatched side effects unknown)', task.outcome, 'unknown'],
          ['error starts with timeout label', String(task.error || '').startsWith('后台任务超时（60ms）'), true],
          ['effectStatus is unknown', task.effectStatus, 'unknown'],
          ['notification starts with unknown-result notice', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification has actual-effect caveat', notif.includes('实际操作结果待核对'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('S5-delivery-outcome-unknown', '通知发送抛错：deliveryState outcome-unknown，不自动重发/不重复发送，判定不被通知失败改写', 'fixed-R12', async () => {
  return withTemp('s5', async dir => {
    const stateFile = join(dir, 'tasks.json')
    const sent = []
    let calls = 0
    let handleBox
    const runner = makeRunner({
      stateFile, sent,
      sendToChat: async (chatId, text) => {
        calls += 1
        if (calls === 1) { sent.push({ chatId, text }); return ['receipt'] }
        throw new Error('simulated transport down')
      },
      launchAgent: async () => (handleBox = scriptedHandle('s-s5')).handle,
    })
    try {
      await runner.start()
      const accepted = await submit(runner, '通知结果未知场景（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-s5', seq, turnStart())
      emit(runner, 's-s5', seq, asst('通知失败场景的文本回复'))
      emit(runner, 's-s5', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const callsAfterDone = calls
      await runner.notifyPending()
      await runner.notifyPending()
      const persisted = await persistedTask(stateFile, task.id)
      return {
        observations: {
          task: taskSnapshot(task), callsAfterDone, callsAfterNotifyPending: calls,
          persistedOutcome: persisted?.outcome, persistedDeliveryState: persisted?.deliveryState,
        },
        checks: makeChecks([
          ['task.status is completed', task.status, 'completed'],
          ['outcome remains chat-complete', task.outcome, 'chat-complete'],
          ['deliveryState is outcome-unknown', task.deliveryState, 'outcome-unknown'],
          ['notified flag stays true (no blind resend)', task.notified, true],
          ['notifyPending does not resend', calls, callsAfterDone],
          ['persisted outcome remains chat-complete', persisted?.outcome, 'chat-complete'],
          ['persisted deliveryState is outcome-unknown', persisted?.deliveryState, 'outcome-unknown'],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('S6-whenIdle-throws', 'whenIdle 抛错：failed+unknown + effectStatus unknown，不伪造失败归因或成功', 'fixed-R12', async () => {
  return withTemp('s6', async dir => {
    const sent = []
    const runner = makeRunner({
      sent,
      launchAgent: async () => ({
        sessionId: 's-s6', start() {}, async whenIdle() { throw new Error('idle boom') }, cancel() {}, dispose() {},
      }),
    })
    try {
      await runner.start()
      const accepted = await submit(runner, 'whenIdle 抛错场景（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      return {
        observations: { task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task.status is failed', task.status, 'failed'],
          ['outcome is unknown after dispatch', task.outcome, 'unknown'],
          ['error includes idle boom', String(task.error || '').includes('idle boom'), true],
          ['effectStatus is unknown', task.effectStatus, 'unknown'],
          ['notification starts with unknown notice', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('P1-restart-no-resume', '重启恢复：旧 running→failed+unknown 不重放；queued 继续；旧通知补发一次；无步骤级续做', 'fixed-R12', async () => {
  return withTemp('p1', async dir => {
    const stateFile = join(dir, 'tasks.json')
    const now = Date.now()
    await writeFile(stateFile, JSON.stringify({
      version: 1, nextSeq: 3,
      tasks: [
        { id: 'T1', chatId: CHAT, ownerId: OWNER, prompt: '旧的运行中任务（合成）', status: 'running', createdAt: now - 5000, updatedAt: now - 100, startedAt: now - 4000, attempts: 1, notified: false, delivery: 'none', deliveryState: 'pending', toolCalls: 1, turnsStarted: 1 },
        { id: 'T2', chatId: CHAT, ownerId: OWNER, prompt: '排队任务（合成）', status: 'queued', createdAt: now - 3000, updatedAt: now - 3000, notified: false, delivery: 'none', deliveryState: 'pending' },
      ],
    }), 'utf8')
    const sent = []
    const launched = []
    let handleBox
    const runner = makeRunner({
      stateFile, sent,
      launchAgent: async task => { launched.push(task.id); handleBox = scriptedHandle('s-' + task.id); return handleBox.handle },
    })
    try {
      await runner.start()
      const t1 = runner.tasks.get('T1')
      const t2 = runner.tasks.get('T2')
      await deadline(handleBox.started, 2000, 'start T2')
      const seq = { seq: 1 }
      emit(runner, 's-T2', seq, turnStart())
      emit(runner, 's-T2', seq, asst('T2 完成'))
      emit(runner, 's-T2', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(t2)
      await runner.flush()
      await runner.notifyPending()
      const sentAfterFirstPending = sent.length
      await runner.notifyPending()
      const t1Notes = notificationsOf(sent, 'T1')
      const persisted = JSON.parse(await readFile(stateFile, 'utf8'))
      const p1 = persisted.tasks.find(t => t.id === 'T1')
      const p2 = persisted.tasks.find(t => t.id === 'T2')
      const resumeKeys = Object.keys(p1).filter(k => /^(steps?|goal|revision|completionSpec|evidence|checkpoint|resume|progress)/i.test(k))
      return {
        observations: {
          launched, t1: taskSnapshot(t1), t2: taskSnapshot(t2),
          t1NotificationCount: t1Notes.length, t1Notification: t1Notes[0] || '',
          sentStableAfterSecondPending: sent.length === sentAfterFirstPending,
          persisted: { T1: { status: p1.status, outcome: p1.outcome, effectStatus: p1.effectStatus, error: p1.error }, T2: { status: p2.status, outcome: p2.outcome } },
          persistedT1Keys: Object.keys(p1), resumeKeys,
        },
        checks: makeChecks([
          ['only T2 was launched (no replay)', JSON.stringify(launched), JSON.stringify(['T2'])],
          ['T1 failed on restore', t1.status, 'failed'],
          ['T1 outcome is unknown', t1.outcome, 'unknown'],
          ['T1 error mentions host restart', String(t1.error || '').includes('宿主重载或重启时任务尚未完成'), true],
          ['T1 effectStatus is unknown', t1.effectStatus, 'unknown'],
          ['T2 resumed from queue and completed', t2.status, 'completed'],
          ['T2 outcome is chat-complete', t2.outcome, 'chat-complete'],
          ['T1 had no step/resume checkpoint fields', resumeKeys.length, 0],
          ['T1 notification sent exactly once', t1Notes.length, 1],
          ['T1 notification starts with unknown notice', (t1Notes[0] || '').startsWith('⚠️ 后台任务 [T1] 执行结果未知'), true],
          ['T1 notification has no success marker', hasSuccessWord(t1Notes[0] || ''), false],
          ['T2 notification starts with pure-dialogue notice', (notificationsOf(sent, 'T2')[0] || '').startsWith('💬 后台任务 [T2] 纯对话回复'), true],
          ['second notifyPending is idempotent', sent.length === sentAfterFirstPending, true],
          ['persisted T1 status is failed', p1.status, 'failed'],
          ['persisted T1 outcome is unknown', p1.outcome, 'unknown'],
          ['persisted T1 effectStatus is unknown', p1.effectStatus, 'unknown'],
          ['persisted T2 outcome is chat-complete', p2.outcome, 'chat-complete'],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('P2-duplicate-identical-requests', '相同提示词重复 /task：仍创建两个独立任务并各执行一次（不引入请求去重）', 'fixed-R12', async () => {
  return withTemp('p2', async dir => {
    const sent = []
    const boxes = []
    const runner = makeRunner({
      sent, settings: { maxConcurrent: 2 },
      launchAgent: async task => { const box = scriptedHandle('s-p2-' + task.id); boxes.push(box); return box.handle },
    })
    try {
      await runner.start()
      const a = await submit(runner, '完全相同的任务请求（合成）')
      const b = await submit(runner, '完全相同的任务请求（合成）')
      await deadline(Promise.all(boxes.map(box => box.started)), 2000, 'start both')
      for (const box of boxes) {
        const seq = { seq: 1 }
        emit(runner, box.handle.sessionId, seq, turnStart())
        emit(runner, box.handle.sessionId, seq, asst('完成'))
        emit(runner, box.handle.sessionId, seq, turnEnd('completed'))
        box.idle.resolve({ kind: 'completed' })
      }
      const ta = runner.tasks.get(a.taskId)
      const tb = runner.tasks.get(b.taskId)
      await Promise.all([settleTask(ta), settleTask(tb)])
      await runner.flush()
      return {
        observations: {
          taskIds: [a.taskId, b.taskId], launches: boxes.length,
          statuses: [ta.status, tb.status], outcomes: [ta.outcome, tb.outcome],
          notifications: boxes.map(box => notificationsOf(sent, box.handle.sessionId.replace('s-p2-', '')).length),
        },
        checks: makeChecks([
          ['two distinct task ids created', a.taskId !== b.taskId, true],
          ['two launches occurred', boxes.length, 2],
          ['both tasks completed lifecycle', ta.status + ',' + tb.status, 'completed,completed'],
          ['both outcomes are chat-complete', ta.outcome + ',' + tb.outcome, 'chat-complete,chat-complete'],
          ['both notifications have no success marker', notificationsOf(sent, ta.id).every(n => !hasSuccessWord(n)) && notificationsOf(sent, tb.id).every(n => !hasSuccessWord(n)), true],
        ]),
      }
    } finally { await runner.stop() }
  })
})

// ------------------------------------------------------------ added scenarios
await record('N1-normal-text-reply', '正常文本回复（单回合多段文本，无工具）：纯对话完成且展示正常文本', 'added', async () => {
  return withTemp('n1', async dir => {
    const sent = []
    let handleBox
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-n1')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '解释为什么天空是蓝色的')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-n1', seq, turnStart())
      emit(runner, 's-n1', seq, stepStart())
      emit(runner, 's-n1', seq, asst('先给结论：瑞利散射。'))
      emit(runner, 's-n1', seq, asst('短波蓝光更容易被大气散射，所以天空看起来是蓝色的。'))
      emit(runner, 's-n1', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      return {
        observations: { task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task status is completed', task.status, 'completed'],
          ['outcome is chat-complete', task.outcome, 'chat-complete'],
          ['hasVisibleText is true', task.hasVisibleText, true],
          ['result keeps latest visible text', task.result, '短波蓝光更容易被大气散射，所以天空看起来是蓝色的。'],
          ['notification shows the reply text', notif.includes('短波蓝光更容易被大气散射，所以天空看起来是蓝色的。'), true],
          ['notification starts with pure-dialogue notice', notif.startsWith('💬 后台任务 [' + task.id + '] 纯对话回复'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('N2-real-tool-receipt-success', '真实配对工具成功回执 + 文本：outcome=task-complete，正常 ✅ 完成通知', 'added', async () => {
  return withTemp('n2', async dir => {
    const sent = []
    let handleBox
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-n2')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '读取配置文件并汇报')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-n2', seq, turnStart())
      emit(runner, 's-n2', seq, stepStart())
      emit(runner, 's-n2', seq, toolCall('call-n2', 'read_file'))
      emit(runner, 's-n2', seq, toolResult('call-n2', false))
      emit(runner, 's-n2', seq, asst('已读取配置：两项均为默认值。'))
      emit(runner, 's-n2', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      const statusReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + task.id })
      const statusDetail = sent.at(-1)?.text || ''
      return {
        observations: { task: taskSnapshot(task), notification: notif, statusDetail },
        checks: makeChecks([
          ['task status is completed', task.status, 'completed'],
          ['outcome is task-complete', task.outcome, 'task-complete'],
          ['toolPaired is 1', task.toolPaired, 1],
          ['toolErrors is 0', task.toolErrors, 0],
          ['evidenceKind is tool-observed', task.evidenceKind, 'tool-observed'],
          ['notification starts with verified completion notice', notif.startsWith('✅ 后台任务 [' + task.id + '] 已完成'), true],
          ['notification includes model text', notif.includes('已读取配置：两项均为默认值。'), true],
          ['notification does not claim no execution evidence', notif.includes('无实际执行证据'), false],
          ['status query keeps task-complete', statusReply.task?.outcome, 'task-complete'],
          ['status detail states task-complete basis', statusDetail.includes('完成判定：实际任务完成'), true],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('N3-partial-execution', '部分执行（一成一败+真实文件回执）：outcome=partial，中性告警并展示回执', 'added', async () => {
  return withTemp('n3', async dir => {
    const stateFile = join(dir, 'tasks.json')
    const sent = []
    const session = { id: 's-n3' }
    let handleBox
    const runner = makeRunner({ stateFile, sent, launchAgent: async () => (handleBox = scriptedHandle('s-n3', { agent: { session } })).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '修改 b.txt 并同步另一文件（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const receiptAccepted = runner.recordFsObservation(
        { displayPath: 'work/b.txt' }, { kind: 'present', version: 'v-n3' },
        { name: 'apply_patch', callId: 'call-ok', agent: { session } },
      )
      const seq = { seq: 1 }
      emit(runner, 's-n3', seq, turnStart())
      emit(runner, 's-n3', seq, stepStart())
      emit(runner, 's-n3', seq, toolCall('call-ok', 'apply_patch'))
      emit(runner, 's-n3', seq, toolResult('call-ok', false))
      emit(runner, 's-n3', seq, toolCall('call-bad', 'apply_patch'))
      emit(runner, 's-n3', seq, toolResult('call-bad', true))
      emit(runner, 's-n3', seq, asst('已修改 b.txt，另一个操作失败。'))
      emit(runner, 's-n3', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      const statusReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + task.id })
      const statusDetail = sent.at(-1)?.text || ''
      const persisted = await persistedTask(stateFile, task.id)
      return {
        observations: { receiptAccepted, task: taskSnapshot(task), notification: notif, statusDetail, persistedOutcome: persisted?.outcome },
        checks: makeChecks([
          ['receiptAccepted is true', receiptAccepted, true],
          ['task status is completed lifecycle', task.status, 'completed'],
          ['outcome is partial', task.outcome, 'partial'],
          ['toolPaired is 2 (one success, one error)', task.toolPaired, 2],
          ['toolErrors is 1', task.toolErrors, 1],
          ['toolUnpaired is 0', task.toolUnpaired, 0],
          ['effectReceiptCount is 1', task.effectReceiptCount, 1],
          ['notification uses T06 neutral caveat', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结束，实际结果待核对（工具调用报错）'), true],
          ['notification displays host file receipt', notif.includes('宿主文件观察回执') && notif.includes('work/b.txt'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
          ['status query keeps partial outcome', statusReply.task?.outcome, 'partial'],
          ['status detail states partial basis', statusDetail.includes('完成判定：部分完成'), true],
          ['status detail displays receipt path', statusDetail.includes('work/b.txt'), true],
          ['persisted outcome is partial', persisted?.outcome, 'partial'],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('N4-unknown-result-recovery', 'DSH ToolCallRecovery TOOL_OUTCOME_UNKNOWN：失败/未知，不判成功', 'added', async () => {
  return withTemp('n4', async dir => {
    const stateFile = join(dir, 'tasks.json')
    const sent = []
    let handleBox
    const runner = makeRunner({ stateFile, sent, launchAgent: async () => (handleBox = scriptedHandle('s-n4')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '工具结果未持久化的恢复场景（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-n4', seq, turnStart())
      emit(runner, 's-n4', seq, { type: 'assistant/message', data: { message: { content: [{ type: 'tool-call', id: 'call-rec', name: 'apply_patch' }] } } })
      emit(runner, 's-n4', seq, toolCall('call-rec', 'apply_patch'))
      emit(runner, 's-n4', seq, {
        type: 'tool/result',
        data: {
          message: { id: 'interrupted-tool-result-call-rec-4', source: { kind: 'tool', callId: 'call-rec' }, toolCallId: 'call-rec', isError: true },
          error: { name: 'ToolOutcomeUnknownError', code: 'TOOL_OUTCOME_UNKNOWN' },
        },
      })
      emit(runner, 's-n4', seq, asst('应该已经处理好了。'))
      emit(runner, 's-n4', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      const persisted = await persistedTask(stateFile, task.id)
      return {
        observations: { task: taskSnapshot(task), notification: notif, persistedOutcome: persisted?.outcome, persistedToolOutcomeUnknown: persisted?.toolOutcomeUnknown },
        checks: makeChecks([
          ['task status is failed', task.status, 'failed'],
          ['outcome is unknown', task.outcome, 'unknown'],
          ['toolOutcomeUnknown is true', task.toolOutcomeUnknown, true],
          ['toolPaired is 0', task.toolPaired, 0],
          ['toolUnpaired is 0', task.toolUnpaired, 0],
          ['notification starts with unknown notice', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification references TOOL_OUTCOME_UNKNOWN', notif.includes('TOOL_OUTCOME_UNKNOWN'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
          ['persisted outcome is unknown', persisted?.outcome, 'unknown'],
          ['persisted toolOutcomeUnknown is true', persisted?.toolOutcomeUnknown, true],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('N5-tool-not-started-recovery', 'DSH ToolCallRecovery TOOL_NOT_STARTED：归为部分完成告警，不判实际任务完成', 'added', async () => {
  return withTemp('n5', async dir => {
    const sent = []
    let handleBox
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-n5')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '工具未启动的恢复场景（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-n5', seq, turnStart())
      emit(runner, 's-n5', seq, { type: 'assistant/message', data: { message: { content: [{ type: 'tool-call', id: 'call-ns', name: 'apply_patch' }] } } })
      emit(runner, 's-n5', seq, {
        type: 'tool/result',
        data: {
          message: { id: 'forked-tool-result-call-ns-5', source: { kind: 'tool', callId: 'call-ns' }, toolCallId: 'call-ns', isError: true },
          error: { name: 'ToolNotStartedError', code: 'TOOL_NOT_STARTED' },
        },
      })
      emit(runner, 's-n5', seq, asst('只完成了文字部分。'))
      emit(runner, 's-n5', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      return {
        observations: { task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task status is completed lifecycle', task.status, 'completed'],
          ['outcome is partial', task.outcome, 'partial'],
          ['toolNotStarted is 1', task.toolNotStarted, 1],
          ['toolCalls is 0', task.toolCalls, 0],
          ['toolResults is 1', task.toolResults, 1],
          ['notification starts with warning notice', notif.startsWith('⚠️ 后台任务 [' + task.id + ']'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('N6-restart-verified-restore', '重启恢复已验证完成记录：outcome/证据/回执/状态查询一致，不重新派发', 'added', async () => {
  return withTemp('n6', async dir => {
    const stateFile = join(dir, 'tasks.json')
    const sent1 = []
    const session = { id: 's-n6' }
    let handleBox
    const runner1 = makeRunner({ stateFile, sent: sent1, launchAgent: async () => (handleBox = scriptedHandle('s-n6', { agent: { session } })).handle })
    let taskId
    try {
      await runner1.start()
      const accepted = await submit(runner1, '生成 out/result.txt（合成）')
      taskId = accepted.taskId
      const task = runner1.tasks.get(taskId)
      await deadline(handleBox.started, 2000, 'start')
      assertTrue(runner1.recordFsObservation(
        { displayPath: 'out/result.txt' }, { kind: 'present', version: 'v-n6' },
        { name: 'apply_patch', callId: 'call-n6', agent: { session } },
      ), 'receipt accepted')
      const seq = { seq: 1 }
      emit(runner1, 's-n6', seq, turnStart())
      emit(runner1, 's-n6', seq, toolCall('call-n6', 'apply_patch'))
      emit(runner1, 's-n6', seq, toolResult('call-n6', false))
      emit(runner1, 's-n6', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner1.flush()
      await runner1.stop()
    } finally { await runner1.stop() }
    const sent2 = []
    let relaunches = 0
    const runner2 = makeRunner({
      stateFile, sent: sent2,
      launchAgent: async () => { relaunches += 1; throw new Error('must never relaunch') },
    })
    try {
      await runner2.start()
      const restored = runner2.tasks.get(taskId)
      const statusReply = await runner2.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + taskId })
      const statusDetail = sent2.at(-1)?.text || ''
      return {
        observations: {
          relaunches, restored: taskSnapshot(restored), statusDetail,
          statusQuery: { status: statusReply.task?.status, outcome: statusReply.task?.outcome },
          redispatched: relaunches,
        },
        checks: makeChecks([
          ['no relaunch after restart', relaunches, 0],
          ['restored status is completed', restored.status, 'completed'],
          ['restored outcome is task-complete', restored.outcome, 'task-complete'],
          ['restored turnEndReason is completed', restored.turnEndReason, 'completed'],
          ['restored evidenceKind is tool-observed', restored.evidenceKind, 'tool-observed'],
          ['restored toolPaired is 1', restored.toolPaired, 1],
          ['restored effectReceiptCount is 1', restored.effectReceiptCount, 1],
          ['restored receipt path preserved', restored.effectReceipts?.[0]?.path, 'out/result.txt'],
          ['restored result is absent', restored.result, undefined],
          ['status query keeps task-complete', statusReply.task?.outcome, 'task-complete'],
          ['status detail states task-complete basis', statusDetail.includes('完成判定：实际任务完成'), true],
          ['status detail displays restored receipt', statusDetail.includes('out/result.txt'), true],
        ]),
      }
    } finally { await runner2.stop() }
  })
})

await record('N7-notification-failure-task-complete', '实际任务完成但通知失败：outcome=task-complete 保持，deliveryState outcome-unknown，绝不重发', 'added', async () => {
  return withTemp('n7', async dir => {
    const stateFile = join(dir, 'tasks.json')
    const sent = []
    let calls = 0
    let handleBox
    const runner = makeRunner({
      stateFile, sent,
      sendToChat: async (chatId, text) => {
        calls += 1
        if (calls === 1) { sent.push({ chatId, text }); return ['receipt'] }
        throw new Error('simulated notification down')
      },
      launchAgent: async () => (handleBox = scriptedHandle('s-n7')).handle,
    })
    try {
      await runner.start()
      const accepted = await submit(runner, '读取文件并返回结果（通知失败场景）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-n7', seq, turnStart())
      emit(runner, 's-n7', seq, toolCall('call-n7', 'read_file'))
      emit(runner, 's-n7', seq, toolResult('call-n7', false))
      emit(runner, 's-n7', seq, asst('读取结果正常。'))
      emit(runner, 's-n7', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const callsAfterDone = calls
      await runner.notifyPending()
      await runner.notifyPending()
      const persisted = await persistedTask(stateFile, task.id)
      return {
        observations: {
          task: taskSnapshot(task), callsAfterDone, callsAfterNotifyPending: calls,
          persistedOutcome: persisted?.outcome, persistedDeliveryState: persisted?.deliveryState,
        },
        checks: makeChecks([
          ['task status is completed', task.status, 'completed'],
          ['outcome remains task-complete', task.outcome, 'task-complete'],
          ['deliveryState is outcome-unknown', task.deliveryState, 'outcome-unknown'],
          ['notified flag stays true', task.notified, true],
          ['notifyPending never resends', calls, callsAfterDone],
          ['persisted outcome remains task-complete', persisted?.outcome, 'task-complete'],
          ['persisted deliveryState is outcome-unknown', persisted?.deliveryState, 'outcome-unknown'],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('N8-followup-turn-missing-end', 'follow-up 第二回合无 turn/end：不得继承上一回合 completed，判未知', 'added', async () => {
  return withTemp('n8', async dir => {
    const sent = []
    let handleBox
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-n8')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '多回合任务（第二回合缺结束事件）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-n8', seq, turnStart())
      emit(runner, 's-n8', seq, asst('第一回合回复'))
      emit(runner, 's-n8', seq, turnEnd('completed'))
      emit(runner, 's-n8', seq, turnStart())
      emit(runner, 's-n8', seq, asst('第二回合没有结束事件'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      return {
        observations: { task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task status is failed', task.status, 'failed'],
          ['outcome is unknown', task.outcome, 'unknown'],
          ['turnEndReason is missing', task.turnEndReason, 'missing'],
          ['turnsStarted is 2', task.turnsStarted, 2],
          ['result is undefined', task.result, undefined],
          ['notification starts with unknown notice', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
        ]),
      }
    } finally { await runner.stop() }
  })
})

await record('N9-permission-guard-boundary', '相邻回归：管理员私聊边界保持，非管理员/群聊不派发、不回执', 'added', async () => {
  const sent = []
  let launches = 0
  const runner = makeRunner({
    sent,
    launchAgent: async () => { launches += 1; return scriptedHandle('s-n9').handle },
  })
  try {
    await runner.start()
    const group = await runner.handleCommand({ chatId: 'group:10001', userId: OWNER, text: '/task 越权吗' })
    const nonAdmin = await runner.handleCommand({ chatId: 'private:30003', userId: '30003', text: '/task hi' })
    const wrongOwner = await runner.handleCommand({ chatId: 'private:20002', userId: '20002', text: '/task hi' })
    const isAdmin = runner.isAdminPrivate('private:10001', OWNER)
    const isNotAdmin = runner.isAdminPrivate('private:20002', OWNER)
    return {
      observations: { group, nonAdmin, wrongOwner, isAdmin, isNotAdmin, launches, sentCount: sent.length },
      checks: makeChecks([
        ['group rejected', JSON.stringify([group.handled, group.ok]), JSON.stringify([true, false])],
        ['non-admin private rejected', nonAdmin.ok, false],
        ['non-admin chat rejected', wrongOwner.ok, false],
        ['owner admin private recognized', isAdmin, true],
        ['other admin chat cannot be impersonated', isNotAdmin, false],
        ['no agent launched', launches, 0],
        ['no reply sent', sent.length, 0],
      ]),
    }
  } finally { await runner.stop() }
})

await record('N10-mismatched-tool-result-callid', '相邻回归：tool/result 的 callId 不匹配不得算配对，判未知', 'added', async () => {
  return withTemp('n10', async dir => {
    const sent = []
    let handleBox
    const runner = makeRunner({ sent, launchAgent: async () => (handleBox = scriptedHandle('s-n10')).handle })
    try {
      await runner.start()
      const accepted = await submit(runner, '工具结果 callId 错配场景（合成）')
      const task = runner.tasks.get(accepted.taskId)
      await deadline(handleBox.started, 2000, 'start')
      const seq = { seq: 1 }
      emit(runner, 's-n10', seq, turnStart())
      emit(runner, 's-n10', seq, toolCall('call-a', 'read_file'))
      emit(runner, 's-n10', seq, toolResult('call-b', false))
      emit(runner, 's-n10', seq, asst('已读取。'))
      emit(runner, 's-n10', seq, turnEnd('completed'))
      handleBox.idle.resolve({ kind: 'completed' })
      await settleTask(task)
      await runner.flush()
      const notif = notificationsOf(sent, task.id)[0] || ''
      return {
        observations: { task: taskSnapshot(task), notification: notif },
        checks: makeChecks([
          ['task status is failed', task.status, 'failed'],
          ['outcome is unknown', task.outcome, 'unknown'],
          ['toolPaired is 0', task.toolPaired, 0],
          ['toolUnpaired is 1', task.toolUnpaired, 1],
          ['toolCalls is 1', task.toolCalls, 1],
          ['toolResults is 1', task.toolResults, 1],
          ['notification starts with unknown notice', notif.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true],
          ['notification has no success marker', hasSuccessWord(notif), false],
        ]),
      }
    } finally { await runner.stop() }
  })
})

// ------------------------------------------------------------ output
function assertTrue(value, label) {
  if (value !== true) throw new Error('assertion failed: ' + label + ' actual=' + JSON.stringify(value))
}

const failed = scenarios.filter(s => !s.pass)
const evidence = {
  schema: 1,
  task: 'R13-D06-TASK-EVIDENCE',
  generatedAt: new Date().toISOString(),
  startedAt: startedAtIso,
  environment: {
    platform: process.platform,
    node: process.version,
    hostNote: 'synthetic isolated local probe; scripted host events + fake launchAgent handle + real temporary files for receipt scenarios; NOT real Host/QQ/model',
  },
  candidate: args.candidate || '(unspecified)',
  runner: {
    file: 'overlay/dsh-onebot-qq/lib/async-task-runner.js',
    sha256: runnerSha256,
    bytes: Buffer.byteLength(runnerText),
  },
  summary: { total: scenarios.length, passed: scenarios.length - failed.length, failed: failed.length },
  scenarios,
}
const json = JSON.stringify(evidence, null, 2)
if (args.out) {
  await mkdir(dirname(resolve(args.out)), { recursive: true })
  await writeFile(resolve(args.out), json + '\n', 'utf8')
}
for (const s of scenarios) {
  console.log((s.pass ? 'PASS' : 'FAIL') + ' ' + s.id + (s.error ? ' :: ' + s.error.split('\n')[0] : ''))
  for (const c of (s.checks || []).filter(c => !c.ok)) {
    console.log('   check failed: ' + c.label + ' actual=' + JSON.stringify(c.actual) + ' expected=' + JSON.stringify(c.expected))
  }
}
console.log('SUMMARY ' + JSON.stringify(evidence.summary) + ' runnerSha256=' + runnerSha256)
process.exitCode = failed.length > 0 ? 1 : 0
