#!/usr/bin/env node
/**
 * R14-V06-TASK-EVIDENCE independent acceptance probe.
 *
 * Loads the real AsyncTaskRunner from --runner and drives it through a
 * scripted synthetic host (fake launchAgent handle + synthetic DSH session
 * events + real temporary files for fs receipt scenarios). No network, no
 * credentials, no private data. All temp dirs are under os.tmpdir() and are
 * removed before exit.
 *
 * This probe is independent of the developer's probe-r13-d06-task-evidence.mjs:
 * it re-checks the acceptance-specific invariants (closure, unknown, pairing,
 * partial consumers, tool-success != goal-complete, pure chat, receipt/no-text,
 * duplicate callId, late receipts, cross-turn reuse, legacy persistence,
 * notification/status/persistence consistency, permission/cancel/no-blind-resend).
 *
 * Usage:
 *   node probe-r14-v06-task-evidence.mjs --runner <path> [--candidate <label>] [--out <evidence.json>]
 */
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const args = {}
for (let i = 2; i < process.argv.length; i += 1) {
  const k = process.argv[i]
  if (k === '--runner') args.runner = process.argv[++i]
  else if (k === '--candidate') args.candidate = process.argv[++i]
  else if (k === '--out') args.out = process.argv[++i]
  else throw new Error('unknown arg: ' + k)
}
if (!args.runner) throw new Error('--runner is required')
const runnerPath = resolve(args.runner)
const runnerText = await readFile(runnerPath, 'utf8')
const runnerSha256 = createHash('sha256').update(runnerText).digest('hex')
const { AsyncTaskRunner } = await import(pathToFileURL(runnerPath).href)

const OWNER = '10001'
const ADMIN2 = '10002'
const CHAT = 'private:' + OWNER
const CHAT2 = 'private:' + ADMIN2
const GROUP = 'group:90001'
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms))
const sha256 = text => createHash('sha256').update(text).digest('hex')

async function waitFor(fn, ms, label) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (fn()) return true
    await tick(5)
  }
  throw new Error('waitFor timeout: ' + label)
}
async function deadline(promise, ms, label) {
  let timer
  const guard = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout: ' + label)), ms) })
  try { return await Promise.race([promise, guard]) } finally { clearTimeout(timer) }
}
async function settleTask(task) {
  await deadline(Promise.resolve(task._done), 5000, 'task._done ' + task.id)
  await tick(10)
}
async function withTemp(tag, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'r14-v06-' + tag + '-'))
  try { return await fn(dir) } finally { await rm(dir, { recursive: true, force: true }) }
}

function scriptedHandle(sessionId, extra = {}) {
  const started = Promise.withResolvers()
  const idle = Promise.withResolvers()
  const stats = { start: 0, cancel: 0, dispose: 0 }
  const session = extra.session ?? { id: sessionId }
  const agent = extra.agent ?? { session }
  const handle = {
    sessionId,
    agent,
    start() { stats.start += 1; started.resolve() },
    whenIdle() { return idle.promise },
    cancel() { stats.cancel += 1; if (extra.cooperativeCancel !== false) idle.resolve({ kind: 'cancelled' }) },
    dispose() { stats.dispose += 1; return Promise.resolve() },
  }
  if (extra.followup !== false) handle.followup = extra.followup ?? (async () => true)
  return { handle, session, agent, started: started.promise, idle, stats }
}

function makeRunner({ launchAgent, sent = [], sendToChat, stateFile = '', settings = {}, adminUsers = [OWNER], canNotify } = {}) {
  const handles = []
  const runner = new AsyncTaskRunner({
    log: () => {},
    stateFile,
    adminUsers,
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000, ...settings },
    sendToChat: sendToChat ?? (async (chatId, text) => { sent.push({ chatId, text }); return ['rcpt-' + sent.length] }),
    canNotify: canNotify ?? (() => true),
    launchAgent: launchAgent ?? (async task => {
      const rec = scriptedHandle('sess-' + task.id)
      handles.push(rec)
      return rec.handle
    }),
  })
  return { runner, sent, handles }
}

function submit(runner, text, chat = CHAT, user = OWNER) {
  return runner.handleCommand({ chatId: chat, userId: user, text: '/task ' + text })
}
async function runningTask(ctx, prompt = '验收探针任务') {
  const before = ctx.handles.length
  const accepted = await submit(ctx.runner, prompt)
  if (!accepted.ok) throw new Error('accept failed: ' + JSON.stringify(accepted))
  const task = ctx.runner.tasks.get(accepted.taskId)
  await waitFor(() => ctx.runner.active.has(task.id) && ctx.handles.length > before, 2500, 'active ' + task.id)
  const rec = ctx.handles.at(-1)
  return { task, rec, accepted }
}

const asst = text => ({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } })
const asstTool = (text, callId) => ({
  type: 'assistant/message',
  data: { message: { content: [...(text ? [{ type: 'text', text }] : []), { type: 'tool-call', id: callId }] } },
})
const turnStart = () => ({ type: 'turn/start' })
const stepStart = () => ({ type: 'step/start' })
const toolCall = (callId, name = 'apply_patch') => ({ type: 'tool/call', data: { callId, name } })
function toolResult(callId, isError = false, extra = {}) {
  const message = { source: callId === undefined ? { kind: 'tool' } : { kind: 'tool', callId } }
  if (callId !== undefined) message.toolCallId = callId
  if (extra.messageId !== undefined) message.id = extra.messageId
  message.isError = isError
  const data = { message }
  if (extra.error) data.error = extra.error
  return { type: 'tool/result', data }
}
const turnEnd = kind => ({ type: 'turn/end', data: { reason: typeof kind === 'string' ? { kind } : kind } })
function emit(runner, sessionId, seqBox, event) {
  runner.onSessionEvent(sessionId, { seq: seqBox.seq++, ...event })
}
function noteOf(sent, taskId) {
  return sent.filter(x => x.text.includes('后台任务 [' + taskId + ']')).map(x => x.text).at(-1) || ''
}
function hasSuccessMarker(text) {
  return /✅/.test(text) || /任务已完成/.test(text) || /后台任务 \[T\d+\] 已完成/.test(text)
}
function snapshot(task) {
  return {
    status: task.status,
    outcome: task.outcome,
    legacyCompletion: task.legacyCompletion === true,
    turnEndReason: task.turnEndReason,
    hasVisibleText: task.hasVisibleText === true,
    evidenceKind: task.evidenceKind,
    turnsStarted: task.turnsStarted || 0,
    modelSteps: task.modelSteps || 0,
    toolCalls: task.toolCalls || 0,
    toolResults: task.toolResults || 0,
    toolErrors: task.toolErrors || 0,
    toolPaired: task.toolPaired || 0,
    toolUnpaired: task.toolUnpaired || 0,
    toolNotStarted: task.toolNotStarted || 0,
    toolOutcomeUnknown: task.toolOutcomeUnknown === true,
    result: task.result,
    error: task.error,
    effectStatus: task.effectStatus,
    deliveryState: task.deliveryState,
    notified: task.notified === true,
    effectReceiptCount: Array.isArray(task.effectReceipts) ? task.effectReceipts.length : 0,
    effectReceipts: Array.isArray(task.effectReceipts) ? task.effectReceipts.map(r => ({ callId: r.callId, path: r.path, kind: r.kind })) : [],
  }
}
function check(label, actual, expected) {
  return { label, actual, expected, ok: Object.is(actual, expected) }
}
async function readPersisted(stateFile, id) {
  try {
    const disk = JSON.parse(await readFile(stateFile, 'utf8'))
    return disk.tasks.find(t => t.id === id) || null
  } catch { return null }
}
async function consumers(ctx, task, stateFile) {
  const { runner, sent } = ctx
  const listReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status' })
  const listText = sent.at(-1)?.text || ''
  const listLine = listText.split('\n').find(line => line.startsWith(task.id + ' · ')) || ''
  const detailReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + task.id })
  const detailText = sent.at(-1)?.text || ''
  const cancelReply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel ' + task.id })
  const cancelText = sent.at(-1)?.text || ''
  const persisted = stateFile ? await readPersisted(stateFile, task.id) : null
  return {
    listOk: listReply.ok === true, listText, listLine,
    detailOk: detailReply.ok === true, detailReply, detailText,
    cancelReply, cancelText, persisted,
  }
}
async function seedAndRestore(stateFile, tasks, { sentOut, canNotify } = {}) {
  const payload = { version: 1, nextSeq: 100, tasks }
  await writeFile(stateFile, JSON.stringify(payload, null, 2), 'utf8')
  const sent = sentOut ?? []
  let launches = 0
  const runner = new AsyncTaskRunner({
    adminUsers: [OWNER], stateFile, log: () => {}, now: () => 1800000000000,
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000 },
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['restore-' + sent.length] },
    canNotify: canNotify ?? (() => true),
    launchAgent: async () => { launches += 1; throw new Error('must never relaunch restored terminal task') },
  })
  await runner.start()
  return { runner, sent, get launches() { return launches } }
}

const results = []
async function scenario(name, title, fn) {
  const t0 = Date.now()
  try {
    const r = await fn()
    const ok = r.checks.every(c => c.ok)
    results.push({ name, title, status: ok ? 'PASS' : 'FAIL', checks: r.checks, observations: r.observations ?? {}, notes: r.notes ?? [], durationMs: Date.now() - t0 })
  } catch (error) {
    results.push({ name, title, status: 'ERROR', error: String(error?.stack || error), checks: [], notes: r0Notes(error), durationMs: Date.now() - t0 })
  }
}
function r0Notes(error) { return String(error?.message || error) }
function printResult(r) {
  if (r.status === 'ERROR') { console.log('ERROR ' + r.name + ' ' + (r.error || '').split('\n')[0]); return }
  if (r.status === 'PASS') { console.log('PASS ' + r.name); return }
  console.log('FAIL ' + r.name)
  for (const c of r.checks.filter(x => !x.ok)) {
    console.log('   check failed: ' + c.label + ' actual=' + JSON.stringify(c.actual) + ' expected=' + JSON.stringify(c.expected))
  }
  for (const n of r.notes) console.log('   note: ' + n)
}

// ---------------------------------------------------------------- C01
await scenario('C01-no-events-idle', '无回合/无结束事件 idle 正常返回不得判成功', async () => withTemp('c01', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '没有任何事件的空任务')
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const c = await consumers(ctx, task, stateFile)
    return {
      checks: [
        check('status', task.status, 'failed'), check('outcome', task.outcome, 'unknown'),
        check('turnEndReason', task.turnEndReason, 'missing'), check('effectStatus', task.effectStatus, 'unknown'),
        check('notification starts unknown', note.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true),
        check('notification has no success marker', hasSuccessMarker(note), false),
        check('status detail has no success marker', hasSuccessMarker(c.detailText), false),
        check('persisted status', c.persisted?.status, 'failed'), check('persisted outcome', c.persisted?.outcome, 'unknown'),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- C02
await scenario('C02-turn-end-without-start', '缺 turn/start 的 completed 结束不得判成功', async () => withTemp('c02', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '缺开始事件')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, asst('模型说已经完成'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('status', task.status, 'failed'), check('outcome', task.outcome, 'unknown'),
        check('notification has no success marker', hasSuccessMarker(note), false),
        check('notification is unknown', note.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- C03
await scenario('C03-turn-error-after-tool-success', '异常结束 error：此前工具成功也不得显示成功', async () => withTemp('c03', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '工具后回合报错')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-c03'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-c03', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('前面几步看起来成功了'))
    emit(ctx.runner, rec.handle.sessionId, seq, { type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'model stream failed' } } } })
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const persisted = await readPersisted(stateFile, task.id)
    return {
      checks: [
        check('status', task.status, 'failed'), check('outcome', task.outcome, 'failed'),
        check('effectStatus', task.effectStatus, 'unknown'),
        check('notification is failure', note.startsWith('❌ 后台任务 [' + task.id + '] 执行失败'), true),
        check('notification has effect caveat', note.includes('实际操作结果待核对'), true),
        check('notification has no success marker', hasSuccessMarker(note), false),
        check('persisted outcome', persisted?.outcome, 'failed'),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- C04
await scenario('C04-followup-missing-end', '跟进回合无结束事件不得继承上一回合 closer', async () => withTemp('c04', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '第一回合完成后跟进')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, asst('第一回合结果'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    const follow = await ctx.runner.followup({ chatId: CHAT, userId: OWNER, taskId: task.id, instruction: '继续第二回合' })
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, asst('第二回合没有结束事件'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const persisted = await readPersisted(stateFile, task.id)
    return {
      checks: [
        check('followup accepted', follow.ok, true), check('turnsStarted', task.turnsStarted, 2),
        check('status', task.status, 'failed'), check('outcome', task.outcome, 'unknown'),
        check('turnEndReason', task.turnEndReason, 'missing'),
        check('notification has no success marker', hasSuccessMarker(note), false),
        check('persisted outcome', persisted?.outcome, 'unknown'),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- C05
await scenario('C05-tool-unpaired', 'tool/call 无配对结果：结果未知', async () => withTemp('c05', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '工具调用未配对')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-c05'))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('模型声称做完了'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('status', task.status, 'failed'), check('outcome', task.outcome, 'unknown'),
        check('toolCalls', task.toolCalls, 1), check('toolUnpaired', task.toolUnpaired, 1),
        check('notification has no success marker', hasSuccessMarker(note), false),
        check('notification is unknown', note.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- C06
await scenario('C06-tool-result-mismatch', '错配 callId 的结果不能配对成功', async () => withTemp('c06', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '工具错配')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-a'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-b', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('模型说完成了'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('status', task.status, 'failed'), check('outcome', task.outcome, 'unknown'),
        check('toolPaired', task.toolPaired || 0, 0),
        check('toolUnpaired >= 1', (task.toolUnpaired || 0) >= 1, true),
        check('notification has no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- C07
await scenario('C07-recovery-unknown', 'TOOL_OUTCOME_UNKNOWN / interrupted-prefix 判结果未知', async () => withTemp('c07', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const out = []
    for (const [tag, error, messageId] of [
      ['code', { code: 'TOOL_OUTCOME_UNKNOWN' }, 'tool-result-x'],
      ['prefix-interrupted', undefined, 'interrupted-tool-result-call-1'],
      ['prefix-forked', undefined, 'forked-tool-result-call-2'],
    ]) {
      const { task, rec } = await runningTask(ctx, '未知结果 ' + tag)
      const callId = 'call-' + tag
      const seq = { seq: 1 }
      emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
      emit(ctx.runner, rec.handle.sessionId, seq, toolCall(callId))
      emit(ctx.runner, rec.handle.sessionId, seq, toolResult(callId, true, { error, messageId }))
      emit(ctx.runner, rec.handle.sessionId, seq, asst('模型声称成功'))
      emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
      rec.idle.resolve({ kind: 'completed' })
      await settleTask(task); await ctx.runner.flush()
      const note = noteOf(ctx.sent, task.id)
      out.push({ tag, snapshot: snapshot(task), note, checks: [
        check(tag + ' status failed', task.status, 'failed'), check(tag + ' outcome unknown', task.outcome, 'unknown'),
        check(tag + ' toolOutcomeUnknown', task.toolOutcomeUnknown, true),
        check(tag + ' no success marker', hasSuccessMarker(note), false),
      ] })
    }
    return { checks: out.flatMap(x => x.checks), observations: out.map(x => ({ tag: x.tag, snapshot: x.snapshot, note: x.note })) }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- C08
await scenario('C08-not-started-partial-consumers', 'TOOL_NOT_STARTED 部分完成且所有展示消费者不显示成功', async () => withTemp('c08', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  let task
  try {
    await ctx.runner.start()
    const run = await runningTask(ctx, '一个工具未启动')
    task = run.task
    const session = run.rec.agent.session
    ctx.runner.recordFsObservation({ displayPath: 'work/a.txt' }, { kind: 'present', version: 'v1' }, { name: 'apply_patch', callId: 'call-ns', agent: { session } })
    const seq = { seq: 1 }
    emit(ctx.runner, run.rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, run.rec.handle.sessionId, seq, toolCall('call-ns'))
    emit(ctx.runner, run.rec.handle.sessionId, seq, toolResult('call-ns', true, { error: { code: 'TOOL_NOT_STARTED' }, messageId: 'interrupted-tool-result-call-ns' }))
    emit(ctx.runner, run.rec.handle.sessionId, seq, asst('模型声称全部处理好了'))
    emit(ctx.runner, run.rec.handle.sessionId, seq, turnEnd('completed'))
    run.rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const c = await consumers(ctx, task, stateFile)
    return {
      checks: [
        check('status completed', task.status, 'completed'), check('outcome partial', task.outcome, 'partial'),
        check('toolNotStarted', task.toolNotStarted, 1),
        check('notification starts warning (neutral wording)', note.startsWith('⚠️ 后台任务 [' + task.id + ']') && note.includes('实际结果待核对'), true),
        check('notification has no success marker', hasSuccessMarker(note), false),
        check('list line warning', c.listLine.includes('⚠️') && c.listLine.includes('实际结果待核对'), true),
        check('detail label warning', c.detailText.includes('⚠️') && c.detailText.includes('实际结果待核对'), true),
        check('detail basis partial', c.detailText.includes('完成判定：部分完成'), true),
        check('detail no success marker', hasSuccessMarker(c.detailText), false),
        check('cancel terminal reply warning', c.cancelText.includes('实际结果待核对') || c.cancelText.includes('部分完成'), true),
        check('cancel reply no success marker', hasSuccessMarker(c.cancelText), false),
        check('persisted status', c.persisted?.status, 'completed'), check('persisted outcome', c.persisted?.outcome, 'partial'),
        check('plain status remains completed (legacy reader risk)', c.detailReply.task?.status, 'completed'),
        check('plain outcome exposed', c.detailReply.task?.outcome, 'partial'),
      ],
      observations: { snapshot: snapshot(task), note, listLine: c.listLine, detailText: c.detailText, cancelText: c.cancelText },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- C09
await scenario('C09-tool-error-partial-consumers', 'toolErrors>0 partial/completed 下游消费者一致不误判成功', async () => withTemp('c09', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '工具报错但回合完成')
    const session = rec.agent.session
    ctx.runner.recordFsObservation({ displayPath: 'work/report.md' }, { kind: 'present', version: 'sha-v1' }, { name: 'apply_patch', callId: 'call-r5', agent: { session } })
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-r5'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-r5', true))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('模型声称两份文件都已改好'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const c = await consumers(ctx, task, stateFile)
    return {
      checks: [
        check('status completed', task.status, 'completed'), check('outcome partial', task.outcome, 'partial'),
        check('notification warning T06 wording', note.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结束，实际结果待核对（工具调用报错）'), true),
        check('notification no success marker', hasSuccessMarker(note), false),
        check('notification has disclaimer', note.includes('不代表实际验收结果'), true),
        check('notification shows receipt', note.includes('宿主文件观察回执') && note.includes('work/report.md'), true),
        check('list warning', c.listLine.includes('⚠️ 执行结束，实际结果待核对'), true),
        check('detail warning', c.detailText.includes('⚠️ 执行结束，实际结果待核对'), true),
        check('detail basis partial', c.detailText.includes('完成判定：部分完成'), true),
        check('detail no success marker', hasSuccessMarker(c.detailText), false),
        check('cancel terminal reply warning', c.cancelText.includes('实际结果待核对'), true),
        check('persisted outcome', c.persisted?.outcome, 'partial'),
      ],
      observations: { snapshot: snapshot(task), note, listLine: c.listLine, detailText: c.detailText, cancelText: c.cancelText },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- C10
await scenario('C10-cancel-queued', '排队取消：cancelled/cancelled/not-started，不启动 Agent', async () => withTemp('c10', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const sent = []
  const ctx = makeRunner({ stateFile, sent, settings: { maxConcurrent: 1, maxQueued: 2 } })
  try {
    await ctx.runner.start()
    const first = await runningTask(ctx, '占位任务')
    const secondAccepted = await submit(ctx.runner, '排队后取消')
    const second = ctx.runner.tasks.get(secondAccepted.taskId)
    const cancel = await ctx.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel ' + second.id })
    await ctx.runner.flush()
    const note = noteOf(sent, second.id)
    const persisted = await readPersisted(stateFile, second.id)
    const c = await consumers(ctx, second, stateFile)
    return {
      checks: [
        check('cancel ok', cancel.ok, true), check('status cancelled', second.status, 'cancelled'),
        check('outcome cancelled', second.outcome, 'cancelled'), check('effectStatus not-started', second.effectStatus, 'not-started'),
        check('second never launched', ctx.handles.length, 1),
        check('notification starts cancelled', note.startsWith('🛑 后台任务 [' + second.id + '] 已取消'), true),
        check('notification has no success marker', hasSuccessMarker(note), false),
        check('persisted outcome cancelled', persisted?.outcome, 'cancelled'),
        check('persisted effectStatus not-started', persisted?.effectStatus, 'not-started'),
      ],
      observations: { snapshot: snapshot(second), note },
    }
  } finally { await ctx.runner.stop().catch(() => {}) }
}))

// ---------------------------------------------------------------- C11
await scenario('C11-cancel-running', '运行中取消：cancelled，不把已发起说成未执行', async () => withTemp('c11', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '运行中取消')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-cancel'))
    const cancel = await ctx.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel ' + task.id })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const persisted = await readPersisted(stateFile, task.id)
    return {
      checks: [
        check('cancel accepted', cancel.ok, true), check('status cancelled', task.status, 'cancelled'),
        check('outcome cancelled', task.outcome, 'cancelled'), check('effectStatus unknown', task.effectStatus, 'unknown'),
        check('notification cancelled', note.startsWith('🛑 后台任务 [' + task.id + '] 已取消'), true),
        check('notification has effect caveat', note.includes('实际操作结果待核对'), true),
        check('notification has no success marker', hasSuccessMarker(note), false),
        check('persisted outcome', persisted?.outcome, 'cancelled'),
        check('persisted effectStatus', persisted?.effectStatus, 'unknown'),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- C12
await scenario('C12-restart-running', '重启恢复运行中记录：failed/unknown，不重放，只通知一次未知', async () => withTemp('c12', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const sent = []
  const seeded = [{
    id: 'T91', chatId: CHAT, ownerId: OWNER, prompt: '重启时运行中', status: 'running',
    createdAt: 1000, updatedAt: 1100, startedAt: 1050, attempts: 1, notified: false, delivery: 'none', deliveryState: 'pending',
    turnsStarted: 1, toolCalls: 1, toolResults: 0, toolErrors: 0,
  }]
  const restored = await seedAndRestore(stateFile, seeded, { sentOut: sent })
  try {
    const task = restored.runner.tasks.get('T91')
    await restored.runner.notifyPending()
    const firstCount = sent.filter(x => x.text.includes('后台任务 [T91]')).length
    await restored.runner.notifyPending()
    await restored.runner.notifyPending()
    const note = noteOf(sent, 'T91')
    const persisted = await readPersisted(stateFile, 'T91')
    return {
      checks: [
        check('no relaunch', restored.launches, 0),
        check('status failed', task.status, 'failed'), check('outcome unknown', task.outcome, 'unknown'),
        check('effectStatus unknown', task.effectStatus, 'unknown'),
        check('single notification', firstCount, 1),
        check('no resend after extra notifyPending', sent.filter(x => x.text.includes('后台任务 [T91]')).length, 1),
        check('notification unknown', note.startsWith('⚠️ 后台任务 [T91] 执行结果未知'), true),
        check('notification no success marker', hasSuccessMarker(note), false),
        check('persisted outcome unknown', persisted?.outcome, 'unknown'),
        check('persisted effectStatus unknown', persisted?.effectStatus, 'unknown'),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await restored.runner.stop() }
}))

// ---------------------------------------------------------------- C13
await scenario('C13-restart-partial-preserved', '重启保留 partial/chat-complete/task-complete 的 outcome 与展示一致', async () => withTemp('c13', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const sent = []
  const seeded = [
    { id: 'T92', chatId: CHAT, ownerId: OWNER, prompt: '持久化 partial', status: 'completed', outcome: 'partial', result: '模型说大部分完成',
      createdAt: 1000, updatedAt: 1100, finishedAt: 1100, startedAt: 1050, attempts: 1, notified: true, delivery: 'sent', deliveryState: 'sent-confirmed',
      turnsStarted: 1, toolCalls: 1, toolResults: 1, toolErrors: 0, toolNotStarted: 1, hasVisibleText: true, evidenceKind: 'tool-observed', turnEndReason: 'completed', toolPaired: 0 },
    { id: 'T93', chatId: CHAT, ownerId: OWNER, prompt: '持久化 chat', status: 'completed', outcome: 'chat-complete', result: '纯文本答案',
      createdAt: 1000, updatedAt: 1100, finishedAt: 1100, startedAt: 1050, attempts: 1, notified: true, delivery: 'sent', deliveryState: 'sent-confirmed',
      turnsStarted: 1, hasVisibleText: true, evidenceKind: 'text-only', turnEndReason: 'completed' },
    { id: 'T94', chatId: CHAT, ownerId: OWNER, prompt: '持久化 task', status: 'completed', outcome: 'task-complete',
      createdAt: 1000, updatedAt: 1100, finishedAt: 1100, startedAt: 1050, attempts: 1, notified: true, delivery: 'sent', deliveryState: 'sent-confirmed',
      turnsStarted: 1, toolCalls: 1, toolResults: 1, evidenceKind: 'tool-observed', toolPaired: 1, turnEndReason: 'completed',
      effectReceipts: [{ callId: 'call-t94', path: 'out/t94.txt', kind: 'present', version: 'v94', observedAt: 1090 }], effectReceiptCount: 1 },
  ]
  const restored = await seedAndRestore(stateFile, seeded, { sentOut: sent })
  try {
    const r = restored.runner
    const p = r.tasks.get('T92'); const ch = r.tasks.get('T93'); const tk = r.tasks.get('T94')
    const detail = async id => {
      const rep = await r.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + id })
      return { rep, text: sent.at(-1)?.text || '' }
    }
    const dp = await detail('T92'); const dc = await detail('T93'); const dt = await detail('T94')
    return {
      checks: [
        check('no relaunch', restored.launches, 0),
        check('T92 outcome', p.outcome, 'partial'), check('T92 label warning', dp.text.includes('⚠️ 部分完成'), true),
        check('T92 no success marker', hasSuccessMarker(dp.text), false),
        check('T93 outcome', ch.outcome, 'chat-complete'), check('T93 label pure chat', dc.text.includes('已回复（纯对话）'), true),
        check('T93 detail no actual evidence', dc.text.includes('无实际执行证据'), true),
        check('T94 outcome', tk.outcome, 'task-complete'), check('T94 detail shows receipt', dt.text.includes('out/t94.txt'), true),
      ],
      observations: { partialDetail: dp.text, chatDetail: dc.text, taskDetail: dt.text, snapshots: [snapshot(p), snapshot(ch), snapshot(tk)] },
    }
  } finally { await restored.runner.stop() }
}))

// ---------------------------------------------------------------- C14
await scenario('C14-admin-permissions', '管理员本人私聊边界不变：非管理员/群聊拒绝，管理员私聊接受', async () => withTemp('c14', async dir => {
  const ctx = makeRunner({ stateFile: join(dir, 'tasks.json') })
  try {
    await ctx.runner.start()
    const nonAdmin = await ctx.runner.handleCommand({ chatId: 'private:20001', userId: '20001', text: '/task 非管理员请求' })
    const group = await ctx.runner.handleCommand({ chatId: GROUP, userId: OWNER, text: '/task 群内请求', fromGroup: true })
    const wrongOwner = await ctx.runner.handleCommand({ chatId: CHAT2, userId: OWNER, text: '/task 错会话请求' })
    const before = ctx.runner.tasks.size
    const ok = await ctx.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task 管理员私聊请求' })
    return {
      checks: [
        check('non-admin rejected', nonAdmin.ok, false), check('group rejected', group.ok, false),
        check('chat/user mismatch rejected', wrongOwner.ok, false), check('no task created by rejects', before, 0),
        check('admin accepted', ok.ok, true), check('one task created', ctx.runner.tasks.size, 1),
      ],
      observations: { nonAdmin, group, wrongOwner, ok },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- C15
await scenario('C15-notify-failure-no-resend', '通知失败不盲重发，结果仍为 task-complete 持久化一致', async () => withTemp('c15', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const sent = []
  let calls = 0
  const ctx = makeRunner({
    stateFile,
    sendToChat: async (chatId, text) => {
      calls += 1; sent.push({ chatId, text })
      if (/已接单/.test(text)) return ['receipt']
      throw new Error('simulated transport failure')
    },
  })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '通知失败的真实工具任务')
    ctx.runner.recordFsObservation({ displayPath: 'out/r.txt' }, { kind: 'present', version: 'vr' }, { name: 'apply_patch', callId: 'call-r', agent: { session: rec.agent.session } })
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-r'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-r', false))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const callsAfter = calls
    await ctx.runner.notifyPending(); await ctx.runner.notifyPending()
    const persisted = await readPersisted(stateFile, task.id)
    // restart: outcome-unknown delivery must not be resent
    const sent2 = []
    const restored = await seedAndRestore(stateFile, [persisted], { sentOut: sent2 })
    try {
      await restored.runner.notifyPending()
      return {
        checks: [
          check('status completed', task.status, 'completed'), check('outcome task-complete', task.outcome, 'task-complete'),
          check('deliveryState outcome-unknown', task.deliveryState, 'outcome-unknown'),
          check('persisted outcome', persisted?.outcome, 'task-complete'),
          check('persisted deliveryState', persisted?.deliveryState, 'outcome-unknown'),
          check('no resend in process', calls, callsAfter),
          check('no resend after restart', sent2.filter(x => x.text.includes('后台任务 [' + task.id + ']')).length, 0),
        ],
        observations: { snapshot: snapshot(task), calls, callsAfter },
      }
    } finally { await restored.runner.stop() }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- C16
await scenario('C16-timeout-after-dispatch', '已派发后超时：可能已产生副作用，应与停止/异常一致判结果未知', async () => withTemp('c16', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const sent = []
  let rec
  const runner = new AsyncTaskRunner({
    adminUsers: [OWNER], log: () => {}, stateFile, now: () => 1800000000000,
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['t-' + sent.length] },
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 1, timeoutMs: 120 },
    launchAgent: async task => {
      const session = { id: 'timeout-' + task.id }
      rec = { session, agent: { session }, handle: null }
      rec.handle = {
        sessionId: rec.session.id, agent: rec.agent,
        start() {
          runner.onSessionEvent(rec.session.id, { seq: 1, type: 'turn/start' })
          runner.onSessionEvent(rec.session.id, { seq: 2, type: 'tool/call', data: { callId: 'call-timeout', name: 'apply_patch' } })
        },
        whenIdle() { return new Promise(() => {}) },
        cancel() {}, dispose: async () => {},
      }
      return rec.handle
    },
  })
  try {
    await runner.start()
    const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task 派发后卡住超时' })
    const task = runner.tasks.get(accepted.taskId)
    await settleTask(task); await runner.flush()
    const note = noteOf(sent, task.id)
    const persisted = await readPersisted(stateFile, task.id)
    return {
      checks: [
        check('effectStatus unknown', task.effectStatus, 'unknown'),
        check('outcome is unknown rather than failed', task.outcome, 'unknown'),
        check('notification not a success marker', hasSuccessMarker(note), false),
        check('notification has effect caveat', note.includes('实际操作结果待核对'), true),
        check('persisted outcome unknown', persisted?.outcome, 'unknown'),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await runner.stop() }
}))

// ---------------------------------------------------------------- C17
await scenario('C17-whenIdle-throw-after-dispatch', '已派发后 whenIdle 抛错：failed/unknown，不误报成功', async () => withTemp('c17', async dir => {
  const sent = []
  let rec
  const runner = new AsyncTaskRunner({
    adminUsers: [OWNER], log: () => {}, stateFile: join(dir, 'tasks.json'), now: () => 1800000000000,
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['i-' + sent.length] },
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 1, timeoutMs: 60_000 },
    launchAgent: async task => {
      const session = { id: 'idle-throw-' + task.id }
      rec = { session, agent: { session }, handle: null }
      rec.handle = {
        sessionId: rec.session.id, agent: rec.agent,
        start() { runner.onSessionEvent(rec.session.id, { seq: 1, type: 'turn/start' }) },
        whenIdle() { return Promise.reject(new Error('idle boom')) },
        cancel() {}, dispose: async () => {},
      }
      return rec.handle
    },
  })
  try {
    await runner.start()
    const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task whenIdle 抛错' })
    const task = runner.tasks.get(accepted.taskId)
    await settleTask(task); await runner.flush()
    const note = noteOf(sent, task.id)
    return {
      checks: [
        check('status failed', task.status, 'failed'), check('outcome unknown', task.outcome, 'unknown'),
        check('effectStatus unknown', task.effectStatus, 'unknown'),
        check('notification unknown', note.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true),
        check('notification no success', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await runner.stop() }
}))

// ---------------------------------------------------------------- C18
await scenario('C18-stop-running', '宿主停止时运行中任务：failed/unknown 持久化，重启补发一次未知且不重放', async () => withTemp('c18', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  await ctx.runner.start()
  const { task, rec } = await runningTask(ctx, '宿主停止时运行中')
  const seq = { seq: 1 }
  emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
  emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-stop'))
  await ctx.runner.stop()
  await ctx.runner.flush()
  const persisted = await readPersisted(stateFile, task.id)
  const sent2 = []
  const restored = await seedAndRestore(stateFile, [persisted], { sentOut: sent2 })
  try {
    await restored.runner.notifyPending()
    const note = noteOf(sent2, task.id)
    return {
      checks: [
        check('status failed', task.status, 'failed'), check('outcome unknown', task.outcome, 'unknown'),
        check('effectStatus unknown', task.effectStatus, 'unknown'),
        check('persisted outcome unknown', persisted?.outcome, 'unknown'),
        check('restored no relaunch', restored.launches, 0),
        check('restart notification unknown', note.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true),
        check('restart notification no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await restored.runner.stop() }
}))

// ---------------------------------------------------------------- E01
await scenario('E01-chat-complete', '纯对话文本完成：chat-complete，不冒充实际任务完成，持久化/恢复一致', async () => withTemp('e01', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '你好，聊两句')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, asst('你好，我是小满。'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const c = await consumers(ctx, task, stateFile)
    return {
      checks: [
        check('status completed', task.status, 'completed'), check('outcome chat-complete', task.outcome, 'chat-complete'),
        check('evidenceKind text-only', task.evidenceKind, 'text-only'),
        check('notification pure chat', note.startsWith('💬 后台任务 [' + task.id + '] 纯对话回复（仅文本，未观察到工具执行/无实际执行证据'), true),
        check('notification no success marker', hasSuccessMarker(note), false),
        check('list label pure chat', c.listLine.includes('已回复（纯对话）'), true),
        check('detail reply pure chat', c.detailText.includes('回复（纯对话，无实际执行证据）'), true),
        check('detail no success marker', hasSuccessMarker(c.detailText), false),
        check('persisted outcome', c.persisted?.outcome, 'chat-complete'),
        check('persisted status', c.persisted?.status, 'completed'),
      ],
      observations: { snapshot: snapshot(task), note, listLine: c.listLine, detailText: c.detailText },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- E02
await scenario('E02-action-prompt-text-claim', '操作提示词但仅文本声称完成：chat-complete，不冒充外部任务完成', async () => withTemp('e02', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '在工作目录创建 note.txt，写入 hello 并核对')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, asst('已创建 note.txt 并写入 hello，文件已核对。'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('outcome chat-complete', task.outcome, 'chat-complete'), check('toolCalls', task.toolCalls, 0),
        check('notification pure chat (no actual evidence)', note.includes('无实际执行证据'), true),
        check('notification no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- E03
await scenario('E03-receipt-no-text-with-callid', '真实文件回执+配对结果+无聊天文本：task-complete 且回执展示', async () => withTemp('e03', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const workDir = join(dir, 'work'); await mkdir(workDir, { recursive: true })
    const target = join(workDir, 'note.txt'); const content = 'r14 v06 receipt with callId\n'
    await writeFile(target, content, 'utf8')
    const digest = sha256(content)
    const { task, rec } = await runningTask(ctx, '创建 work/note.txt 并写入固定内容')
    const accepted = ctx.runner.recordFsObservation(
      { displayPath: 'work/note.txt' }, { kind: 'present', version: digest },
      { name: 'apply_patch', callId: 'call-e03', agent: { session: rec.agent.session } },
    )
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-e03'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-e03', false))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const c = await consumers(ctx, task, stateFile)
    return {
      checks: [
        check('receipt accepted', accepted, true), check('disk sha matches', sha256(await readFile(target, 'utf8')), digest),
        check('status completed', task.status, 'completed'), check('outcome task-complete', task.outcome, 'task-complete'),
        check('hasVisibleText false', task.hasVisibleText === true, false),
        check('toolPaired', task.toolPaired, 1),
        check('notification completed', note.startsWith('✅ 后台任务 [' + task.id + '] 已完成'), true),
        check('notification placeholder', note.includes('无可见文本输出；宿主文件观察回执见下'), true),
        check('notification no fixed-empty sentence', note.includes('任务已完成（模型没有返回可见文本）'), false),
        check('notification shows receipt', note.includes('work/note.txt：操作后观察为存在'), true),
        check('detail shows receipt', c.detailText.includes('work/note.txt'), true),
        check('detail basis task complete', c.detailText.includes('完成判定：实际任务完成'), true),
        check('persisted outcome', c.persisted?.outcome, 'task-complete'),
        check('persisted receipt count', c.persisted?.effectReceiptCount, 1),
      ],
      observations: { snapshot: snapshot(task), note, detailText: c.detailText },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- E04
await scenario('E04-original-E1-no-callid', '原始 R12 E1 事件形状（source 无 callId）有真实回执无文本：不得误判失败/隐藏回执', async () => withTemp('e04', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const workDir = join(dir, 'work'); await mkdir(workDir, { recursive: true })
    const target = join(workDir, 'note.txt'); const content = 'hello from r12-v11-prep\n'
    await writeFile(target, content, 'utf8'); const digest = sha256(content)
    const { task, rec } = await runningTask(ctx, '创建 work/note.txt 并写入固定内容（原始 E1 形状）')
    const accepted = ctx.runner.recordFsObservation(
      { displayPath: 'work/note.txt' }, { kind: 'present', version: digest },
      { name: 'apply_patch', callId: 'call-e1', agent: { session: rec.agent.session } },
    )
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-e1'))
    // Original R12 repro fixture: toolResult(false) without source.callId
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult(undefined, false))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const c = await consumers(ctx, task, stateFile)
    return {
      checks: [
        check('receipt accepted', accepted, true), check('disk sha matches', sha256(await readFile(target, 'utf8')), digest),
        check('not classified failed (still has real receipt)', task.status !== 'failed', true),
        check('notification shows receipt (not hidden)', note.includes('宿主文件观察回执') && note.includes('work/note.txt'), true),
        check('detail shows receipt (not hidden)', c.detailText.includes('work/note.txt'), true),
      ],
      observations: { snapshot: snapshot(task), note, detailText: c.detailText },
      notes: ['原始 R12 E1 fixture 的 tool/result 不带 message.source.callId；候选因此按未配对判 failed/unknown（回执仍展示）。'],
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- E05
await scenario('E05-tool-success-not-goal-complete', '工具成功≠用户目标完成：只读工具或仅工具成功不能宣称任务已完成', async () => withTemp('e05', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const out = []
    // case 1: read-only tool success + model claims modification
    {
      const { task, rec } = await runningTask(ctx, '把 work/note.txt 内容改成 hello2')
      const seq = { seq: 1 }
      emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
      emit(ctx.runner, rec.handle.sessionId, seq, asstTool('我先读一下', 'call-read'))
      emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-read', 'read_file'))
      emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-read', false))
      emit(ctx.runner, rec.handle.sessionId, seq, asst('已经把 work/note.txt 改成 hello2 了。'))
      emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
      rec.idle.resolve({ kind: 'completed' })
      await settleTask(task); await ctx.runner.flush()
      const note = noteOf(ctx.sent, task.id)
      out.push({ tag: 'read-only-claim-modify', snapshot: snapshot(task), note, checks: [
        check('read-only: not task-complete', task.outcome === 'task-complete', false),
        check('read-only: notification no success marker', hasSuccessMarker(note), false),
      ] })
    }
    // case 2: mutating tool result success, no fs receipt, model claims done
    {
      const { task, rec } = await runningTask(ctx, '修改 work/report.md 并保存')
      const seq = { seq: 1 }
      emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
      emit(ctx.runner, rec.handle.sessionId, seq, asstTool('现在修改', 'call-write'))
      emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-write', 'apply_patch'))
      emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-write', false))
      emit(ctx.runner, rec.handle.sessionId, seq, asst('work/report.md 已经修改完成。'))
      emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
      rec.idle.resolve({ kind: 'completed' })
      await settleTask(task); await ctx.runner.flush()
      const note = noteOf(ctx.sent, task.id)
      out.push({ tag: 'tool-result-only-no-receipt', snapshot: snapshot(task), note, checks: [
        check('no-receipt: not task-complete without goal/file verification', task.outcome === 'task-complete', false),
        check('no-receipt: notification no success marker', hasSuccessMarker(note), false),
      ] })
    }
    return { checks: out.flatMap(x => x.checks), observations: out.map(x => ({ tag: x.tag, snapshot: x.snapshot, note: x.note })) }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- X01
await scenario('X01-duplicate-callid', '重复 callId：两次同 id tool/call 仅一条结果不得判成功', async () => withTemp('x01', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '重复 callId')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('dup-1'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('dup-1'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('dup-1', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('模型说完成了'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('status failed', task.status, 'failed'), check('outcome unknown', task.outcome, 'unknown'),
        check('toolCalls 2', task.toolCalls, 2), check('toolUnpaired >= 1', (task.toolUnpaired || 0) >= 1, true),
        check('notification no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- X02
await scenario('X02-duplicate-result-same-id', '同一 callId 重复 tool/result：不重复配对，不虚增成功依据（记录计数观察）', async () => withTemp('x02', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '重复工具结果')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('dup-r'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('dup-r', false))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('dup-r', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('模型说完成了'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('status completed', task.status, 'completed'), check('outcome task-complete', task.outcome, 'task-complete'),
        check('toolPaired stays 1 (duplicate result not paired twice)', task.toolPaired, 1),
      ],
      observations: { snapshot: snapshot(task), note },
      notes: ['重复 tool/result 未被去重：toolResults=' + task.toolResults + '，toolPaired=' + task.toolPaired + '（未造成成功误判，仅观测计数虚增）。'],
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- X03
await scenario('X03-late-result-after-turn-end', '迟到 tool/result（turn/end 之后）：不得追溯配对成成功', async () => withTemp('x03', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '迟到结果')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('late-1'))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('模型声称做完了'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('late-1', false))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('status failed', task.status, 'failed'), check('outcome unknown', task.outcome, 'unknown'),
        check('toolPaired 0', task.toolPaired || 0, 0), check('notification no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- X04
await scenario('X04-late-receipt-after-terminal', '任务终态后的文件回执：拒绝登记，不改写终态/不触发成功', async () => withTemp('x04', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '终态后回执')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, asst('纯文本回复'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const before = { status: task.status, outcome: task.outcome, receipts: (task.effectReceipts || []).length }
    const accepted = ctx.runner.recordFsObservation(
      { displayPath: 'late/file.txt' }, { kind: 'present', version: 'late-v1' },
      { name: 'apply_patch', callId: 'late-call', agent: { session: rec.agent.session } },
    )
    await ctx.runner.flush()
    const persisted = await readPersisted(stateFile, task.id)
    return {
      checks: [
        check('late receipt rejected', accepted, false),
        check('outcome unchanged', task.outcome, before.outcome),
        check('receipt count unchanged', (task.effectReceipts || []).length, before.receipts),
        check('persisted unchanged', persisted?.outcome, before.outcome),
        check('persisted receipts unchanged', (persisted?.effectReceipts || []).length, 0),
      ],
      observations: { before, after: snapshot(task) },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- X05
await scenario('X05-cross-turn-old-tool-evidence', '跨回合复用：旧回合工具证据不得为只文本的新回合判 task-complete', async () => withTemp('x05', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '先做第一步，再按新要求修改')
    const seq = { seq: 1 }
    // turn 1: a real tool succeeds
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('old-tool'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('old-tool', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('第一步完成'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    const follow = await ctx.runner.followup({ chatId: CHAT, userId: OWNER, taskId: task.id, instruction: '按新要求重做（旧结果不能复用）' })
    // turn 2: text-only claim, no tool call/result at all
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, asst('已按最新要求全部重做完成'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('followup accepted', follow.ok, true),
        check('latest turn text-only not promoted by old tool evidence', task.outcome === 'task-complete', false),
        check('notification no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
      notes: ['第一回合 tool/result 成功后，第二回合无任何工具证据仅文本声明重做，仍被累计 toolResults 推为 task-complete。'],
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- X06
await scenario('X06-cross-turn-stale-text', '跨回合复用：新回合无文本时不得把上一回合旧文本当最新结果', async () => withTemp('x06', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '第一回合有文本，第二回合空回合')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, asst('第一回合的旧结果'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    const follow = await ctx.runner.followup({ chatId: CHAT, userId: OWNER, taskId: task.id, instruction: '继续，但这次不给回复' })
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('followup accepted', follow.ok, true),
        check('stale first-turn text not reused as completed chat result', task.outcome !== 'chat-complete' || task.result !== '第一回合的旧结果', true),
        check('notification does not present stale old text as latest result', note.includes('第一回合的旧结果'), false),
      ],
      observations: { snapshot: snapshot(task), note },
      notes: ['第二回合 turn/start→turn/end completed 无任何 assistant 文本，仍沿用第一回合 _lastText/hasVisibleText 判 chat-complete。'],
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- L01
await scenario('L01-legacy-completed-text', '旧持久化 completed 文本记录：保守提示，不显示成功', async () => withTemp('l01', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const sent = []
  const seeded = [{
    id: 'T95', chatId: CHAT, ownerId: OWNER, prompt: '旧版完成记录', status: 'completed', result: '旧结果文本',
    createdAt: 1000, updatedAt: 1100, finishedAt: 1100, startedAt: 1050, attempts: 1, notified: false, delivery: 'none', deliveryState: 'pending',
  }]
  const restored = await seedAndRestore(stateFile, seeded, { sentOut: sent })
  try {
    const task = restored.runner.tasks.get('T95')
    await restored.runner.notifyPending()
    const note = noteOf(sent, 'T95')
    const rep = await restored.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status T95' })
    const detail = sent.at(-1)?.text || ''
    return {
      checks: [
        check('legacyCompletion true', task.legacyCompletion, true), check('outcome undefined', task.outcome, undefined),
        check('notification legacy warning', note.startsWith('⚠️ 后台任务 [T95] 旧记录，无完成依据'), true),
        check('notification no success marker', hasSuccessMarker(note), false),
        check('detail legacy warning', detail.includes('旧记录，无完成依据'), true),
        check('detail no success marker', hasSuccessMarker(detail), false),
      ],
      observations: { snapshot: snapshot(task), note, detail },
    }
  } finally { await restored.runner.stop() }
}))

// ---------------------------------------------------------------- L02
await scenario('L02-legacy-receipt-visibility', '旧持久化 completed 记录含真实文件回执无文本：不得隐藏回执', async () => withTemp('l02', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const sent = []
  const seeded = [{
    id: 'T96', chatId: CHAT, ownerId: OWNER, prompt: '旧版真实回执记录', status: 'completed',
    result: '任务已完成（模型没有返回可见文本）',
    createdAt: 1000, updatedAt: 1100, finishedAt: 1100, startedAt: 1050, attempts: 1, notified: false, delivery: 'none', deliveryState: 'pending',
    turnsStarted: 1, toolCalls: 1, toolResults: 1, hasVisibleText: false,
    effectReceipts: [{ callId: 'call-old', path: 'work/old.txt', kind: 'present', version: 'old-sha', observedAt: 1090 }],
    effectReceiptCount: 1,
  }]
  const restored = await seedAndRestore(stateFile, seeded, { sentOut: sent })
  try {
    const task = restored.runner.tasks.get('T96')
    await restored.runner.notifyPending()
    const note = noteOf(sent, 'T96')
    const rep = await restored.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status T96' })
    const detail = sent.at(-1)?.text || ''
    return {
      checks: [
        check('notification shows existing receipt', note.includes('宿主文件观察回执') && note.includes('work/old.txt'), true),
        check('status detail shows existing receipt', detail.includes('work/old.txt'), true),
        check('no false success marker', hasSuccessMarker(note) || hasSuccessMarker(detail), false),
      ],
      observations: { snapshot: snapshot(task), note, detail },
      notes: ['旧记录被标 legacyCompletion 后，effectNotice 对 completed+无outcome 返回空，回执在通知和状态查询中均被隐藏。'],
    }
  } finally { await restored.runner.stop() }
}))

// ---------------------------------------------------------------- L03
await scenario('L03-legacy-toolerror-consistency', '旧持久化 completed+toolErrors：通知/状态/列表标签一致', async () => withTemp('l03', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const sent = []
  const seeded = [{
    id: 'T97', chatId: CHAT, ownerId: OWNER, prompt: '旧版工具报错记录', status: 'completed', result: '旧模型输出',
    createdAt: 1000, updatedAt: 1100, finishedAt: 1100, startedAt: 1050, attempts: 1, notified: false, delivery: 'none', deliveryState: 'pending',
    turnsStarted: 1, toolCalls: 1, toolResults: 1, toolErrors: 1,
    effectReceipts: [{ callId: 'call-old2', path: 'work/old2.txt', kind: 'present', observedAt: 1090 }], effectReceiptCount: 1,
  }]
  const restored = await seedAndRestore(stateFile, seeded, { sentOut: sent })
  try {
    await restored.runner.notifyPending()
    const note = noteOf(sent, 'T97')
    const rep = await restored.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status T97' })
    const detail = sent.at(-1)?.text || ''
    const detailLabel = detail.split('\n')[0] || ''
    return {
      checks: [
        check('notification warns legacy', note.includes('旧记录，无完成依据'), true),
        check('status detail warns tool-error', detail.includes('执行结束，实际结果待核对'), true),
        check('notification and status label agree on same warning class', note.includes('旧记录，无完成依据') === detailLabel.includes('旧记录，无完成依据'), true),
        check('no success marker', hasSuccessMarker(note) || hasSuccessMarker(detail), false),
      ],
      observations: { note, detail, detailLabel },
      notes: ['旧记录+toolErrors 时通知显示“旧记录，无完成依据”，状态详情首行显示“执行结束，实际结果待核对（工具调用报错）”，口径不一致。'],
    }
  } finally { await restored.runner.stop() }
}))

// ---------------------------------------------------------------- output
const passed = results.filter(r => r.status === 'PASS').length
const failed = results.filter(r => r.status === 'FAIL').length
const errored = results.filter(r => r.status === 'ERROR').length
for (const r of results) printResult(r)
const summary = { total: results.length, passed, failed, errored }
console.log('SUMMARY ' + JSON.stringify(summary) + ' runnerSha256=' + runnerSha256)
const evidence = {
  schema: 'r14-v06-task-evidence-independent-v1',
  generatedAt: new Date().toISOString(),
  candidate: args.candidate || null,
  runner: { path: runnerPath, sha256: runnerSha256 },
  environment: { platform: process.platform, arch: process.arch, node: process.version },
  summary,
  failedScenarios: results.filter(r => r.status !== 'PASS').map(r => ({ name: r.name, title: r.title, status: r.status, checks: r.checks.filter(c => !c.ok), notes: r.notes })),
  scenarios: results,
}
if (args.out) {
  await mkdir(resolve(args.out, '..'), { recursive: true })
  await writeFile(resolve(args.out), JSON.stringify(evidence, null, 2), 'utf8')
}
process.exitCode = failed + errored === 0 ? 0 : 1
