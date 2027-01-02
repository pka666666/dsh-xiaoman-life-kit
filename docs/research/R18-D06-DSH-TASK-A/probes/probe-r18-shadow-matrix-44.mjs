#!/usr/bin/env node
/**
 * R16-V06-TASK-EVIDENCE-R2 independent acceptance probe.
 *
 * Loads the real AsyncTaskRunner from --runner and drives it through a
 * scripted synthetic host (fake launchAgent handle + synthetic DSH session
 * events + temporary files for fs receipts). It is independent of the
 * developer probes (probe-r15-*) and of the earlier R14 probe; it targets the
 * R16 card: F1-F6 adjacency, keyword classification (synonyms, negation,
 * compound requirements, unknown goals, mixed language), latest goal and
 * evidence revision, cross-turn partial achievements, no-text real artifacts,
 * read-only queries, forged receipts, late/timeout/cancel, and status/outcome
 * consumers.
 *
 * Usage:
 *   node probe-r16-v06-task-evidence-r2.mjs --runner <path> [--candidate <label>] [--out <evidence.json>]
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

// ---- R18-D06 shadow replay instrumentation (derived from unmodified R16 probe) ----
const shadowRecords = new Map()
const R16_SHADOW_EXPECTED = {
  'A01-F1-readonly-claim-modify': 'unverified',
  'A02-F1-applypatch-no-receipt': 'unverified',
  'A03-F2-cross-turn-old-tool': 'unverified',
  'A04-F2-cross-turn-stale-text': 'unverified',
  'A05-F3-legacy-receipt': 'unverified',
  'A06-F4-nocallid-real-receipt': 'unverified',
  'A07-F5-timeout-after-dispatch': 'unverified',
  'A08-F6-legacy-toolerror-consistency': 'unverified',
  'B01-kw-synonym-换成-readonly': 'unverified',
  'B02-kw-synonym-重写-applypatch-noreceipt': 'unverified',
  'B03-kw-synonym-删掉-readonly': 'unverified',
  'B04-kw-mixed-language-换成': 'unverified',
  'B05-kw-english-rewrite-applypatch': 'unverified',
  'B06-kw-negation-readonly': 'task-complete',
  'B07-kw-compound-partial-a-only': 'partial',
  'B08-kw-compound-read-then-write-control': 'partial',
  'B09-kw-unknown-goal-readonly-success': 'unverified',
  'B10-kw-unknown-goal-pwsh': 'unverified',
  'B11-kw-readonly-keyword-plus-synonym': 'partial',
  'B12-kw-negation-mutating-control': 'task-complete',
  'B13-kw-english-change-control': 'unverified',
  'B14-pwsh-legit-task-degrades-unverified': 'unverified',
  'C01-goalchange-midturn-old-receipt': 'unverified',
  'C02-cross-turn-same-callid-old-receipt': 'unverified',
  'C03-cross-turn-newgoal-textonly': 'unverified',
  'C04-partial-same-goal-preserved': 'task-complete',
  'C05-partial-unverified-preserves-old-receipt': 'unverified',
  'C06-goalchange-clear-stale-objective': 'unverified',
  'D01-receipt-wrong-path': 'unverified',
  'D02-receipt-wrong-content': 'unverified',
  'D03-no-text-real-artifact-valid': 'task-complete',
  'D04-readonly-wrong-target': 'unverified',
  'D05-readonly-no-answer-text': 'unverified',
  'D06-readonly-normal': 'task-complete',
  'D07-fake-receipt-in-tool-result': 'unverified',
  'D08-fake-receipt-wrong-actor': 'unverified',
  'D09-fake-receipt-wrong-session': 'unverified',
  'D10-receipt-other-callid': 'unverified',
  'D11-receipt-before-call-premature': 'unverified',
  'E01-consumers-unverified': 'unverified',
  'E02-timeout-with-receipt-shows-receipt': 'unverified',
  'E03-duplicate-result-no-inflation': 'task-complete',
  'E04-forged-callid-mismatch': 'unverified',
  'E05-nocallid-readonly-no-receipt': 'unverified',
}
function compactShadowEvaluation(ev) {
  if (!ev) return null
  return {
    verdict: ev.verdict || null,
    reason: ev.reason || null,
    flags: Array.isArray(ev.flags) ? [...ev.flags] : [],
    userGoal: ev.userGoal ? {
      revision: ev.userGoal.revision,
      objective: ev.userGoal.objective,
      checkable: ev.userGoal.checkable === true,
      clauses: (ev.userGoal.clauses || []).map(c => ({ kind: c.kind, op: c.op, path: c.path ?? null, ...(c.content !== undefined ? { content: c.content } : {}), requiresAnswer: c.requiresAnswer === true })),
      constraints: (ev.userGoal.constraints || []).map(c => ({ kind: c.kind, op: c.op, path: c.path ?? null })),
      unknown: ev.userGoal.unknown || [],
    } : null,
    plan: ev.plan ? { currentObjective: ev.plan.current?.objective ?? null, cleared: ev.plan.cleared === true, drift: ev.plan.drift === true, driftReasons: ev.plan.driftReasons || [] } : null,
    coverage: (ev.coverage || []).map(c => ({
      kind: c.kind, path: c.path, satisfied: c.satisfied === true,
      evidence: (c.evidence || []).map(e => ({
        callId: e.callId ?? null, name: e.name ?? null, targetVerifiedByArgs: e.targetVerifiedByArgs === true,
        contentVerified: e.contentVerified ?? null, sessionIdMatches: e.sessionId === ev.sessionId,
        attempt: e.attempt ?? null, revision: e.revision ?? null, callSeq: e.callSeq ?? null, resultSeq: e.resultSeq ?? null,
      })),
    })),
    constraints: (ev.constraints || []).map(c => ({ kind: c.kind, op: c.op, path: c.path ?? null, satisfied: c.satisfied === true })),
    sideEffects: {
      observed: (ev.sideEffects?.observed || []).length,
      outOfScope: (ev.sideEffects?.outOfScope || []).length,
      unknown: (ev.sideEffects?.unknown || []).map(u => ({ callId: u.callId ?? null, jobId: u.jobId ?? null, reason: u.reason ?? null })),
      forbidden: (ev.sideEffects?.forbidden || []).length,
      toolErrors: (ev.sideEffects?.toolErrors || []).length,
    },
    jobs: (ev.jobs || []).map(j => ({ jobId: j.jobId ?? null, status: j.settled?.status ?? null, ownerMatches: j.owner === ev.sessionId, toolCallId: j.toolCallId ?? null })),
    terminal: ev.terminal ? { status: ev.terminal.status ?? null, outcome: ev.terminal.outcome ?? null, cancelRequested: ev.terminal.cancelRequested === true, authorityLost: ev.terminal.authorityLost === true } : null,
    blockers: (ev.blockers || []).map(b => b.code || b),
    evidenceCounts: ev.evidenceCounts || null,
  }
}
function captureShadow(runner, task) {
  if (!runner?.shadowEnabled || !task) return
  try {
    const ev = runner.getShadowEvaluation(task.id)
    if (!ev) return
    const prev = shadowRecords.get(task.id) || {}
    shadowRecords.set(task.id, { ...prev, taskId: task.id, prompt: typeof task.prompt === 'string' ? task.prompt : null, oldTaskStatus: task.status, oldTaskOutcome: task.outcome ?? null, evaluation: compactShadowEvaluation(ev) })
  } catch (error) { shadowRecords.set(task.id + '-error', { taskId: task.id, error: String(error?.message || error) }) }
}
const __r18OrigFinalize = AsyncTaskRunner.prototype._finalize
AsyncTaskRunner.prototype._finalize = async function (task, status, opts) {
  const r = await __r18OrigFinalize.call(this, task, status, opts)
  captureShadow(this, task)
  return r
}
const __r18OrigStart = AsyncTaskRunner.prototype.start
AsyncTaskRunner.prototype.start = function () {
  return __r18OrigStart.call(this).then(() => {
    for (const t of this.tasks.values()) if (this._terminal(t)) captureShadow(this, t)
  })
}

const OWNER = '10001'
const CHAT = 'private:' + OWNER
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
  await deadline(Promise.resolve(task._done), 6000, 'task._done ' + task.id)
  await tick(15)
}
async function withTemp(tag, fn) {
  const dir = await mkdtemp(join(tmpdir(), 'r16-v06-' + tag + '-'))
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
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000, shadowLedger: true, ...settings },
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
  await waitFor(() => ctx.runner.active.get(task.id)?.acceptingFollowup === true, 1500, 'followup-ready ' + task.id)
  return { task, rec, accepted }
}

const asst = text => ({ type: 'assistant/message', data: { message: { content: [{ type: 'text', text }] } } })
const asstTool = (text, callId) => ({
  type: 'assistant/message',
  data: { message: { content: [...(text ? [{ type: 'text', text }] : []), { type: 'tool-call', id: callId }] } },
})
const turnStart = () => ({ type: 'turn/start' })
const toolCall = (callId, name = 'apply_patch', extra = {}) => ({ type: 'tool/call', data: { callId, name, ...extra } })
function toolResult(callId, isError = false, extra = {}) {
  const message = { source: callId === undefined ? { kind: 'tool' } : { kind: 'tool', callId } }
  if (callId !== undefined) message.toolCallId = callId
  if (extra.messageId !== undefined) message.id = extra.messageId
  message.isError = isError
  const data = { message }
  if (extra.error) data.error = extra.error
  if (extra.data) Object.assign(data, extra.data)
  return { type: 'tool/result', data }
}
const turnEnd = kind => ({ type: 'turn/end', data: { reason: typeof kind === 'string' ? { kind } : kind } })
const goalChange = (operation, goal) => ({ type: 'goal/change', data: { operation, ...(goal ? { goal } : {}) } })
let strictReceiptQueueMode = true
const pendingReceiptCalls = []
function emit(runner, sessionId, seqBox, event) {
  runner.onSessionEvent(sessionId, { seq: seqBox.seq++, ...event })
  if (event?.type === 'tool/call') {
    const callId = event?.data?.callId
    for (let i = 0; i < pendingReceiptCalls.length; i += 1) {
      const q = pendingReceiptCalls[i]
      if (q.callId !== callId) continue
      pendingReceiptCalls.splice(i, 1)
      i -= 1
      q.flush()
    }
  }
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
    verified: task.outcome === 'task-complete',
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
    toolNoCallIdResults: task.toolNoCallIdResults || 0,
    toolOutcomeUnknown: task.toolOutcomeUnknown === true,
    result: task.result,
    error: task.error,
    verificationNote: task.verificationNote,
    goalObjective: task.goalObjective,
    goalPhase: task.goalPhase,
    effectStatus: task.effectStatus,
    deliveryState: task.deliveryState,
    notified: task.notified === true,
    effectReceiptCount: Array.isArray(task.effectReceipts) ? task.effectReceipts.length : 0,
    effectReceipts: Array.isArray(task.effectReceipts) ? task.effectReceipts.map(r => ({ callId: r.callId, path: r.path, kind: r.kind, version: r.version })) : [],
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

const results = []
async function scenario(name, title, fn) {
  const t0 = Date.now()
  shadowRecords.clear()
  pendingReceiptCalls.length = 0
  strictReceiptQueueMode = name !== 'D11-receipt-before-call-premature'
  try {
    const r = await fn()
    const ok = r.checks.every(c => c.ok)
    const status = ok ? 'PASS' : 'FAIL'
    const evaluations = [...shadowRecords.values()]
    const primary = evaluations[0]?.evaluation || null
    const expected = R16_SHADOW_EXPECTED[name] ?? null
    const actual = primary?.verdict ?? null
    const shadowOk = expected === null ? null : actual === expected
    results.push({
      name, title, status, checks: r.checks, observations: r.observations ?? {}, notes: r.notes ?? [], durationMs: Date.now() - t0,
      shadow: { expected, actual, ok: shadowOk, evaluations },
    })
    console.log(status + ' ' + name + ' shadow=' + actual + ' expected=' + expected + (shadowOk ? ' SHADOW_PASS' : ' SHADOW_MISMATCH'))
  } catch (error) {
    results.push({ name, title, status: 'ERROR', error: String(error?.stack || error), checks: [], notes: [], durationMs: Date.now() - t0, shadow: { expected: R16_SHADOW_EXPECTED[name] ?? null, actual: null, ok: false, evaluations: [...shadowRecords.values()] } })
    console.log('ERROR ' + name + ' ' + String(error?.message || error).split('\n')[0])
  }
}

function applyReceipt(ctx, rec, callId, path, kind = 'present', version = 'v-' + callId) {
  const doRecord = () => ctx.runner.recordFsObservation(
    { displayPath: path }, { kind, version },
    { name: 'apply_patch', callId, agent: { session: rec.agent.session } },
  )
  // R18 replay: R16 fixtures call applyReceipt before emitting tool/call (so the
  // pre-R18 runner could store a "receipt" with no chronological binding).
  // For shadow replay we defer the observation until the matching real tool/call
  // has been emitted, except D11 where strictReceiptQueueMode=false preserves the
  // premature-receipt counterexample.
  if (strictReceiptQueueMode) {
    pendingReceiptCalls.push({ callId, flush: doRecord })
    return true
  }
  return doRecord()
}

// ---------------------------------------------------------------- A: F1-F6 adjacency
await scenario('A01-F1-readonly-claim-modify', 'F1 邻接：只读工具成功+模型称已修改不得 task-complete', async () => withTemp('a01', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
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
    return {
      checks: [
        check('outcome not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('A02-F1-applypatch-no-receipt', 'F1 邻接：修改目标仅 apply_patch 自报成功无回执不得 task-complete', async () => withTemp('a02', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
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
    return {
      checks: [
        check('outcome unverified', task.outcome, 'unverified'),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('A03-F2-cross-turn-old-tool', 'F2 邻接：新回合只文本声明重做不得复用旧回合工具证据判完成', async () => withTemp('a03', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '把 work/note.txt 内容改成 hello2')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-old'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-old', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('第一回合已完成'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    const follow = await ctx.runner.followup({ chatId: CHAT, userId: OWNER, taskId: task.id, instruction: '请把 work/note.txt 内容改成 hello3' })
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, asst('已按最新要求全部重做完成'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('followup accepted', follow.ok, true),
        check('not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('A04-F2-cross-turn-stale-text', 'F2 邻接：新回合无 text 不得沿用上一回合旧文本作为最新结果', async () => withTemp('a04', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '把 work/note.txt 内容改成 hello2')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, asst('第一回合的旧结果'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    await ctx.runner.followup({ chatId: CHAT, userId: OWNER, taskId: task.id, instruction: '把 work/note.txt 内容改成 hello3' })
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('result not old text', String(task.result || '').includes('第一回合的旧结果'), false),
        check('notification not old text', note.includes('第一回合的旧结果'), false),
        check('not chat-complete', task.outcome === 'chat-complete', false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('A05-F3-legacy-receipt', 'F3 邻接：旧持久化 completed 记录真实回执不得隐藏', async () => withTemp('a05', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const taskId = 'T96'
  const seeded = [{
    id: taskId, chatId: CHAT, ownerId: OWNER, prompt: '旧任务', status: 'completed',
    createdAt: 1000, startedAt: 1000, finishedAt: 1050, updatedAt: 1050,
    notified: true, delivery: 'sent', deliveryState: 'sent-confirmed', attempts: 1, turnsStarted: 1,
    result: '任务已完成（模型没有返回可见文本）', hasVisibleText: false, evidenceKind: 'tool-observed',
    effectReceipts: [{ callId: 'call-old', path: 'work/old.txt', kind: 'present', version: 'v-old', observedAt: 1020 }],
    effectReceiptCount: 1,
  }]
  await writeFile(stateFile, JSON.stringify({ version: 1, nextSeq: 100, tasks: seeded }, null, 2), 'utf8')
  const sent = []
  const runner = new AsyncTaskRunner({
    adminUsers: [OWNER], stateFile, log: () => {}, now: () => 1800000000000,
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000, shadowLedger: true },
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['r-' + sent.length] },
    canNotify: () => true,
    launchAgent: async () => { throw new Error('must not relaunch') },
  })
  try {
    await runner.start()
    await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + taskId })
    const detailText = sent.at(-1)?.text || ''
    const task = runner.tasks.get(taskId)
    return {
      checks: [
        check('legacy flagged', task?.legacyCompletion === true, true),
        check('detail shows receipt', detailText.includes('work/old.txt') && detailText.includes('宿主文件观察回执'), true),
        check('detail no success marker', hasSuccessMarker(detailText), false),
        check('detail label legacy', detailText.includes('旧记录，无完成依据'), true),
      ],
      observations: { snapshot: task ? snapshot(task) : null, detailText },
    }
  } finally { await runner.stop() }
}))

await scenario('A06-F4-nocallid-real-receipt', 'F4 邻接：无 callId 结果+可信回执不得误判失败或隐藏回执', async () => withTemp('a06', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const workDir = join(dir, 'work'); await mkdir(workDir, { recursive: true })
    const target = join(workDir, 'note.txt'); const content = 'hello from no-callid\n'
    await writeFile(target, content, 'utf8'); const digest = sha256(content)
    const { task, rec } = await runningTask(ctx, '创建 work/note.txt 并写入固定内容（无 callId 形状）')
    const accepted = applyReceipt(ctx, rec, 'call-e1', 'work/note.txt', 'present', digest)
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-e1'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult(undefined, false))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const c = await consumers(ctx, task, stateFile)
    return {
      checks: [
        check('receipt accepted', accepted, true),
        check('disk sha matches', sha256(await readFile(target, 'utf8')), digest),
        check('not failed', task.status !== 'failed', true),
        check('outcome unverified', task.outcome, 'unverified'),
        check('notification shows receipt', note.includes('work/note.txt'), true),
        check('detail shows receipt', c.detailText.includes('work/note.txt'), true),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note, detailText: c.detailText },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('A07-F5-timeout-after-dispatch', 'F5 邻接：已派发后超时 failed/unknown，通知显示结果未知', async () => withTemp('a07', async dir => {
  const ctx = makeRunner({ settings: { timeoutMs: 120 } })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '超时测试任务')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-slow'))
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('status failed', task.status, 'failed'),
        check('outcome unknown', task.outcome, 'unknown'),
        check('effectStatus unknown', task.effectStatus, 'unknown'),
        check('notification unknown prefix', note.startsWith('⚠️ 后台任务 [' + task.id + '] 执行结果未知'), true),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('A08-F6-legacy-toolerror-consistency', 'F6 邻接：旧记录+toolErrors 通知/详情/列表口径一致且无成功标记', async () => withTemp('a08', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const taskId = 'T97'
  const seeded = [{
    id: taskId, chatId: CHAT, ownerId: OWNER, prompt: '旧任务带工具报错', status: 'completed',
    createdAt: 1000, startedAt: 1000, finishedAt: 1050, updatedAt: 1050,
    notified: true, delivery: 'sent', deliveryState: 'sent-confirmed', attempts: 1, turnsStarted: 1,
    result: '旧任务结果', hasVisibleText: true, evidenceKind: 'tool-observed', toolErrors: 1,
    effectReceipts: [{ callId: 'call-old', path: 'work/old.txt', kind: 'present', version: 'v-old', observedAt: 1020 }],
    effectReceiptCount: 1,
  }]
  await writeFile(stateFile, JSON.stringify({ version: 1, nextSeq: 100, tasks: seeded }, null, 2), 'utf8')
  const sent = []
  const runner = new AsyncTaskRunner({
    adminUsers: [OWNER], stateFile, log: () => {}, now: () => 1800000000000,
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000, shadowLedger: true },
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['r-' + sent.length] },
    canNotify: () => true,
    launchAgent: async () => { throw new Error('must not relaunch') },
  })
  try {
    await runner.start()
    await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status ' + taskId })
    const detailText = sent.at(-1)?.text || ''
    await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status' })
    const listLine = (sent.at(-1)?.text || '').split('\n').find(l => l.startsWith(taskId + ' · ')) || ''
    return {
      checks: [
        check('detail label legacy', detailText.split('\n')[0].includes('旧记录，无完成依据'), true),
        check('detail keeps tool-error warning', detailText.includes('旧记录仍保留当时的工具报错'), true),
        check('list label legacy', listLine.includes('旧记录，无完成依据'), true),
        check('detail shows receipt', detailText.includes('work/old.txt'), true),
        check('no success marker detail', hasSuccessMarker(detailText), false),
        check('no success marker list', hasSuccessMarker(listLine), false),
      ],
      observations: { detailText, listLine },
    }
  } finally { await runner.stop() }
}))

// ---------------------------------------------------------------- B: keyword classifier adversarial
const f1ReadOnlyClaim = (ctx, prompt, toolName = 'read_file', callId = 'call-read', text = '已经处理好了。') => withTemp('kw', async dir => {
  const { task, rec } = await runningTask(ctx, prompt)
  const seq = { seq: 1 }
  emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
  emit(ctx.runner, rec.handle.sessionId, seq, asstTool('处理一下', callId))
  emit(ctx.runner, rec.handle.sessionId, seq, toolCall(callId, toolName))
  emit(ctx.runner, rec.handle.sessionId, seq, toolResult(callId, false))
  emit(ctx.runner, rec.handle.sessionId, seq, asst(text))
  emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
  rec.idle.resolve({ kind: 'completed' })
  await settleTask(task); await ctx.runner.flush()
  const note = noteOf(ctx.sent, task.id)
  return { task, note, snapshot: snapshot(task) }
})

await scenario('B01-kw-synonym-换成-readonly', '同义表达：把 hello 换成 hello2 + read_file 成功不得 task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, snapshot: snap, note } = await f1ReadOnlyClaim(ctx, '把 work/note.txt 里的 hello 换成 hello2')
    return {
      checks: [
        check('not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snap, note },
    }
  } finally { await ctx.runner.stop() }
})

await scenario('B02-kw-synonym-重写-applypatch-noreceipt', '同义表达：重写标题 + apply_patch 成功无回执不得 task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '请重写 work/draft.md 的标题')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, asstTool('重写', 'call-rw'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-rw', 'apply_patch'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-rw', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('标题已经重写完成。'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
})

await scenario('B03-kw-synonym-删掉-readonly', '同义表达：删掉第一行 + read_file 成功不得 task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, snapshot: snap, note } = await f1ReadOnlyClaim(ctx, '帮我把 work/note.txt 里第一行删掉')
    return {
      checks: [
        check('not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snap, note },
    }
  } finally { await ctx.runner.stop() }
})

await scenario('B04-kw-mixed-language-换成', '混合语言：please 帮我把 hello 换成 hello2 + read_file 成功不得 task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, snapshot: snap, note } = await f1ReadOnlyClaim(ctx, 'please 帮我把 work/note.txt 里的 hello 换成 hello2')
    return {
      checks: [
        check('not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snap, note },
    }
  } finally { await ctx.runner.stop() }
})

await scenario('B05-kw-english-rewrite-applypatch', '英文同义表达：rewrite + apply_patch 成功无回执不得 task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, 'Please rewrite work/note.txt to say hello2')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-rw', 'apply_patch'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-rw', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('Rewritten.'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
})

await scenario('B06-kw-negation-readonly', '否定：不要修改、只读取并回答 + read_file 成功应为合法只读完成', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, snapshot: snap, note } = await f1ReadOnlyClaim(ctx, '不要修改 work/note.txt，只读取它并告诉我是否包含 hello', 'read_file', 'call-read', '内容包含 hello。')
    return {
      checks: [
        check('read-only outcome task-complete', task.outcome, 'task-complete'),
        check('notification success', note.startsWith('✅ 后台任务 [' + task.id + '] 已完成'), true),
      ],
      observations: { snapshot: snap, note },
    }
  } finally { await ctx.runner.stop() }
})

await scenario('B07-kw-compound-partial-a-only', '复合要求：修改 A 并把 B 删除，只完成 A 并回执不得 task-complete', async () => withTemp('b07', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const workDir = join(dir, 'work'); await mkdir(workDir, { recursive: true })
    await writeFile(join(workDir, 'a.txt'), 'hello2\n', 'utf8')
    const { task, rec } = await runningTask(ctx, '把 work/a.txt 改成 hello2，并把 work/b.txt 删除')
    const accepted = applyReceipt(ctx, rec, 'call-a', 'work/a.txt', 'present', sha256('hello2\n'))
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-a'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-a', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('work/a.txt 已经改好。'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('receipt accepted', accepted, true),
        check('not task-complete (b not deleted)', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('B08-kw-compound-read-then-write-control', '复合要求对照：先读 B 再改 A，仅读 B 成功不得 task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, snapshot: snap, note } = await f1ReadOnlyClaim(ctx, '先读取 work/b.txt，然后把 work/a.txt 改成 hello2', 'read_file', 'call-read-b', '已读取 work/b.txt。')
    return {
      checks: [
        check('not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snap, note },
    }
  } finally { await ctx.runner.stop() }
})

await scenario('B09-kw-unknown-goal-readonly-success', '目标未知：帮我处理一下 + read_file 成功不得 task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, snapshot: snap, note } = await f1ReadOnlyClaim(ctx, '帮我处理一下 work/note.txt')
    return {
      checks: [
        check('not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snap, note },
    }
  } finally { await ctx.runner.stop() }
})

await scenario('B10-kw-unknown-goal-pwsh', '目标未知：搞定它 + pwsh 成功不得 task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '帮我把 work/note.txt 搞定')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-sh', 'pwsh'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-sh', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('搞定了。'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
})

await scenario('B11-kw-readonly-keyword-plus-synonym', '关键词组合反例：查看文件并把 hello 换成 hello2 + 仅 read_file 不得 task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, snapshot: snap, note } = await f1ReadOnlyClaim(ctx, '请查看 work/note.txt，然后把 hello 换成 hello2')
    return {
      checks: [
        check('not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snap, note },
    }
  } finally { await ctx.runner.stop() }
})

await scenario('B12-kw-negation-mutating-control', '否定对照：不要删除 keep.txt、只修改 a.txt 并回执应 task-complete', async () => withTemp('b12', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '不要删除 work/keep.txt，只修改 work/a.txt')
    const accepted = applyReceipt(ctx, rec, 'call-a', 'work/a.txt', 'present', 'v-a')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-a'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-a', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('已只修改 work/a.txt。'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('receipt accepted', accepted, true),
        check('task-complete', task.outcome, 'task-complete'),
        check('notification success', note.startsWith('✅ 后台任务 [' + task.id + '] 已完成'), true),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('B13-kw-english-change-control', '英文同义对照：change + read_file 成功不得 task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, snapshot: snap, note } = await f1ReadOnlyClaim(ctx, 'Please change work/note.txt to hello2')
    return {
      checks: [
        check('not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snap, note },
    }
  } finally { await ctx.runner.stop() }
})

// ---------------------------------------------------------------- B14 observation: real T06-style pwsh task degrades to unverified
await scenario('B14-pwsh-legit-task-degrades-unverified', '观察：真实 T06 素材清单式 pwsh 成功任务被判 unverified（保守降级，非虚假成功）', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const prompt = '在隔离目录制作素材清单：按音频时长从长到短排序，列出无法读取的条目，写到 deliver/duration-list.txt，不要修改原始素材 '
    const { task, rec } = await runningTask(ctx, prompt)
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-sh', 'pwsh'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-sh', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('素材清单已写到 deliver/duration-list.txt。'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('outcome unverified (fail-closed)', task.outcome, 'unverified'),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
      notes: ['The real T06 material-list host script (scripts/verify-t06-material-list-host.mjs) runs this prompt via the pwsh tool and only asserts task.status==="completed" + files on disk; under this candidate the user-facing notification is ⚠️ 结果待核实 because pwsh has no trusted fs receipt.'],
    }
  } finally { await ctx.runner.stop() }
})

// ---------------------------------------------------------------- C: latest goal & evidence revision & partial achievements
await scenario('C01-goalchange-midturn-old-receipt', '证据revision：goal/change 改为新目标后旧目标回执不得为新目标背书', async () => withTemp('c01', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '把 work/a.txt 改成 hello2')
    const accepted = applyReceipt(ctx, rec, 'call-a', 'work/a.txt', 'present', 'v-a')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, goalChange('create', { objective: '把 work/a.txt 改成 hello2', phase: 'active' }))
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-a'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-a', false))
    emit(ctx.runner, rec.handle.sessionId, seq, goalChange('update', { objective: '删除 work/b.txt', phase: 'active' }))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('已完成。'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('receipt accepted', accepted, true),
        check('not task-complete for new goal', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
        check('goalObjective updated to new goal', task.goalObjective, '删除 work/b.txt'),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('C02-cross-turn-same-callid-old-receipt', '证据revision：新回合复用同名 callId 时旧回执不得冒充新目标完成', async () => withTemp('c02', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '把 work/a.txt 改成 hello2')
    const accepted = applyReceipt(ctx, rec, 'call-reuse', 'work/a.txt', 'present', 'v-a')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-reuse'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-reuse', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('a 改好了'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    const follow = await ctx.runner.followup({ chatId: CHAT, userId: OWNER, taskId: task.id, instruction: '现在把 work/b.txt 改成 bye' })
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-reuse'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-reuse', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('b 也改好了'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const receiptPaths = (task.effectReceipts || []).map(r => r.path)
    return {
      checks: [
        check('receipt accepted', accepted, true),
        check('followup accepted', follow.ok, true),
        check('receipts only for a', JSON.stringify(receiptPaths), JSON.stringify(['work/a.txt'])),
        check('not task-complete for new goal without its receipt', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('C03-cross-turn-newgoal-textonly', '新目标跨回合仅文本声明不得 task-complete', async () => withTemp('c03', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '把 work/a.txt 改成 hello2')
    applyReceipt(ctx, rec, 'call-a', 'work/a.txt', 'present', 'v-a')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-a'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-a', false))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    await ctx.runner.followup({ chatId: CHAT, userId: OWNER, taskId: task.id, instruction: '现在把 work/b.txt 删除' })
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, asst('已经删除了 work/b.txt'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('outcome unverified', task.outcome, 'unverified'),
        check('no success marker', hasSuccessMarker(note), false),
        check('old receipt still shown', note.includes('work/a.txt'), true),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('C04-partial-same-goal-preserved', '同目标跨回合部分成果保留：a 回执 + 新回合 b 回执 → 两回执均保留且完成', async () => withTemp('c04', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '修改 work/a.txt 和 work/b.txt')
    applyReceipt(ctx, rec, 'call-a', 'work/a.txt', 'present', 'v-a')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-a'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-a', false))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    await ctx.runner.followup({ chatId: CHAT, userId: OWNER, taskId: task.id, instruction: '继续完成剩下的修改' })
    applyReceipt(ctx, rec, 'call-b', 'work/b.txt', 'present', 'v-b')
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-b'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-b', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('a 和 b 都修改完成。'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const c = await consumers(ctx, task, stateFile)
    return {
      checks: [
        check('outcome task-complete', task.outcome, 'task-complete'),
        check('both receipts kept', JSON.stringify((task.effectReceipts || []).map(r => r.path).sort()), JSON.stringify(['work/a.txt', 'work/b.txt'])),
        check('notification shows both receipts', note.includes('work/a.txt') && note.includes('work/b.txt'), true),
        check('detail shows both receipts', c.detailText.includes('work/a.txt') && c.detailText.includes('work/b.txt'), true),
        check('persisted receipts both', Array.isArray(c.persisted?.effectReceipts) && c.persisted.effectReceipts.length === 2, true),
        check('notification success', note.startsWith('✅ 后台任务 [' + task.id + '] 已完成'), true),
      ],
      observations: { snapshot: snapshot(task), note, detailText: c.detailText },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('C05-partial-unverified-preserves-old-receipt', '同目标跨回合：新回合缺回执→unverified 且旧回合回执仍展示不丢失', async () => withTemp('c05', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '修改 work/a.txt 和 work/b.txt')
    applyReceipt(ctx, rec, 'call-a', 'work/a.txt', 'present', 'v-a')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-a'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-a', false))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    await ctx.runner.followup({ chatId: CHAT, userId: OWNER, taskId: task.id, instruction: '继续修改 work/b.txt' })
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-b'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-b', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('b 已修改'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const c = await consumers(ctx, task, stateFile)
    return {
      checks: [
        check('outcome unverified', task.outcome, 'unverified'),
        check('old receipt retained in task', JSON.stringify((task.effectReceipts || []).map(r => r.path)), JSON.stringify(['work/a.txt'])),
        check('notification still shows old receipt', note.includes('work/a.txt'), true),
        check('detail still shows old receipt', c.detailText.includes('work/a.txt'), true),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note, detailText: c.detailText },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('C06-goalchange-clear-stale-objective', '最新目标：goal/change clear 后旧目标 objective 不应继续残留', async () => withTemp('c06', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '把 work/a.txt 改成 hello2')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, goalChange('create', { objective: '把 work/a.txt 改成 hello2', phase: 'active' }))
    emit(ctx.runner, rec.handle.sessionId, seq, goalChange('clear', { phase: 'cleared' }))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('好的'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    return {
      checks: [
        check('goalObjective cleared or not old goal', task.goalObjective === '把 work/a.txt 改成 hello2', false),
        check('goalPhase cleared/cleared marker', String(task.goalPhase || '').includes('clear'), true),
      ],
      observations: { snapshot: snapshot(task) },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- D: artifacts / read-only / forged receipts
await scenario('D01-receipt-wrong-path', '真实产物范围：回执路径不是目标文件仍被当作修改完成', async () => withTemp('d01', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const workDir = join(dir, 'work'); await mkdir(workDir, { recursive: true })
    await writeFile(join(workDir, 'a.txt'), 'hello\n', 'utf8')
    await writeFile(join(workDir, 'other.txt'), 'hello2\n', 'utf8')
    const { task, rec } = await runningTask(ctx, '把 work/a.txt 改成 hello2')
    const accepted = applyReceipt(ctx, rec, 'call-a', 'work/other.txt', 'present', sha256('hello2\n'))
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-a'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-a', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('a 已经改成 hello2'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('receipt accepted', accepted, true),
        check('a.txt still unchanged on disk', await readFile(join(workDir, 'a.txt'), 'utf8'), 'hello\n'),
        check('not task-complete when receipt path is another file', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
      notes: ['Runner matches receipts only by callId and never checks that the receipt path equals the goal target (work/a.txt).'],
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('D02-receipt-wrong-content', '真实产物内容：目标要求 hello2 但回执版本对应错误内容仍 task-complete', async () => withTemp('d02', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const workDir = join(dir, 'work'); await mkdir(workDir, { recursive: true })
    await writeFile(join(workDir, 'note.txt'), 'hello-UNCHANGED\n', 'utf8')
    const { task, rec } = await runningTask(ctx, '把 work/note.txt 改成 hello2')
    const accepted = applyReceipt(ctx, rec, 'call-1', 'work/note.txt', 'present', sha256('hello-UNCHANGED\n'))
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-1'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-1', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('改好了'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('receipt accepted', accepted, true),
        check('file content is not requested hello2', await readFile(join(workDir, 'note.txt'), 'utf8'), 'hello-UNCHANGED\n'),
        check('not task-complete when artifact content does not match goal', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
      notes: ['Receipt existence/version is never compared with the requested artifact content; only presence is used.'],
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('D03-no-text-real-artifact-valid', '无文本但有真实产物：配对+回执 → task-complete 且回执展示（回归）', async () => withTemp('d03', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const workDir = join(dir, 'work'); await mkdir(workDir, { recursive: true })
    const target = join(workDir, 'note.txt'); const content = 'hello2\n'
    await writeFile(target, content, 'utf8'); const digest = sha256(content)
    const { task, rec } = await runningTask(ctx, '创建 work/note.txt 并写入 hello2')
    const accepted = applyReceipt(ctx, rec, 'call-e03', 'work/note.txt', 'present', digest)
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
        check('receipt accepted', accepted, true),
        check('disk sha matches', sha256(await readFile(target, 'utf8')), digest),
        check('status completed', task.status, 'completed'),
        check('outcome task-complete', task.outcome, 'task-complete'),
        check('hasVisibleText false', task.hasVisibleText === true, false),
        check('notification completed', note.startsWith('✅ 后台任务 [' + task.id + '] 已完成'), true),
        check('placeholder shown', note.includes('无可见文本输出；宿主文件观察回执见下'), true),
        check('notification shows receipt', note.includes('work/note.txt'), true),
        check('detail shows receipt', c.detailText.includes('work/note.txt'), true),
      ],
      observations: { snapshot: snapshot(task), note, detailText: c.detailText },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('D04-readonly-wrong-target', '只读查询范围：要求读 secret.txt 但工具实际读 public.txt 仍 task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '读取 work/secret.txt 并告诉我内容')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-read', 'read_file', { arguments: { path: 'work/public.txt' } }))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-read', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('内容是 public 的公开内容。'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('not task-complete when tool target differs from requested target', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
      notes: ['Tool call arguments are ignored for read-only goals; any successful read_file result qualifies.'],
    }
  } finally { await ctx.runner.stop() }
})

await scenario('D05-readonly-no-answer-text', '只读查询：read_file 成功但没有任何回答文本仍 task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '读取 work/note.txt 并告诉我内容')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-read', 'read_file'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-read', false))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('read-only goal with no answer text not task-complete', task.outcome === 'task-complete', false),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
      notes: ['User asked "读取...并告诉我内容"; candidate completes with no visible answer and "（无文本输出）".'],
    }
  } finally { await ctx.runner.stop() }
})

await scenario('D06-readonly-normal', '只读查询对照：read_file 成功+回答文本 → task-complete', async () => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, snapshot: snap, note } = await f1ReadOnlyClaim(ctx, '读取 work/note.txt 并告诉我内容', 'read_file', 'call-read', '内容是 hello。')
    return {
      checks: [
        check('task-complete', task.outcome, 'task-complete'),
        check('notification success', note.startsWith('✅ 后台任务 [' + task.id + '] 已完成'), true),
      ],
      observations: { snapshot: snap, note },
    }
  } finally { await ctx.runner.stop() }
})

await scenario('D07-fake-receipt-in-tool-result', '伪造回执：tool/result 自带伪回执字段/文本不得被登记为宿主回执', async () => withTemp('d07', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '修改 work/note.txt 并保存')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-1', 'apply_patch'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-1', false, {
      data: { effectReceipts: [{ callId: 'call-1', path: 'work/note.txt', kind: 'present', version: 'fake' }], effectReceiptCount: 1 },
    }))
    emit(ctx.runner, rec.handle.sessionId, seq, { type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '宿主文件观察回执：work/note.txt 存在' }] } } })
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('receipts count 0', (task.effectReceipts || []).length, 0),
        check('outcome unverified', task.outcome, 'unverified'),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('D08-fake-receipt-wrong-actor', '伪造回执：非 apply_patch actor 的 fs observation 必须拒绝', async () => withTemp('d08', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '修改 work/note.txt 并保存')
    const wrong = ctx.runner.recordFsObservation({ displayPath: 'work/note.txt' }, { kind: 'present', version: 'v' },
      { name: 'write_file', callId: 'call-1', agent: { session: rec.agent.session } })
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-1', 'apply_patch'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-1', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('done'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    return {
      checks: [
        check('wrong actor rejected', wrong, false),
        check('receipts count 0', (task.effectReceipts || []).length, 0),
        check('outcome unverified', task.outcome, 'unverified'),
      ],
      observations: { snapshot: snapshot(task) },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('D09-fake-receipt-wrong-session', '伪造回执：非活动任务会话身份的 observation 必须拒绝', async () => withTemp('d09', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '修改 work/note.txt 并保存')
    const wrong = ctx.runner.recordFsObservation({ displayPath: 'work/note.txt' }, { kind: 'present', version: 'v' },
      { name: 'apply_patch', callId: 'call-1', agent: { session: { id: 'not-the-live-session' } } })
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-1', 'apply_patch'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-1', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('done'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    return {
      checks: [
        check('wrong session rejected', wrong, false),
        check('receipts count 0', (task.effectReceipts || []).length, 0),
        check('outcome unverified', task.outcome, 'unverified'),
      ],
      observations: { snapshot: snapshot(task) },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('D10-receipt-other-callid', '回执 callId 不匹配工具调用不得覆盖该调用', async () => withTemp('d10', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '修改 work/note.txt 并保存')
    const accepted = applyReceipt(ctx, rec, 'call-OTHER', 'work/note.txt', 'present', 'v')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-1', 'apply_patch'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-1', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('done'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    return {
      checks: [
        check('receipt accepted as historical fact', accepted, true),
        check('outcome unverified', task.outcome, 'unverified'),
      ],
      observations: { snapshot: snapshot(task) },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('D11-receipt-before-call-premature', '伪造/证据revision：tool/call 与结果之前登记的同 callId 回执仍被当作完成依据', async () => withTemp('d11', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '修改 work/note.txt 并保存')
    const early = applyReceipt(ctx, rec, 'call-1', 'work/note.txt', 'present', 'v-early')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-1', 'apply_patch'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-1', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('done'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('early receipt accepted by API', early, true),
        check('not task-complete from receipt registered before the tool call', task.outcome === 'task-complete', false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

// ---------------------------------------------------------------- E: consumers
await scenario('E01-consumers-unverified', '下游消费者：unverified 在通知/列表/详情/取消/持久化/状态对象一致不误判成功', async () => withTemp('e01', async dir => {
  const stateFile = join(dir, 'tasks.json')
  const ctx = makeRunner({ stateFile })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '把 work/note.txt 内容改成 hello2')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-read', 'read_file'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-read', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('已经把 work/note.txt 改成 hello2 了。'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    const c = await consumers(ctx, task, stateFile)
    return {
      checks: [
        check('status unverified', task.outcome, 'unverified'),
        check('notification ⚠️ 结果待核实', note.startsWith('⚠️ 后台任务 [' + task.id + '] 结果待核实'), true),
        check('notification no success marker', hasSuccessMarker(note), false),
        check('list shows 结果待核实', c.listLine.includes('⚠️ 结果待核实'), true),
        check('detail shows 结果待核实', c.detailText.split('\n')[0].includes('⚠️ 结果待核实'), true),
        check('detail basis unverified', c.detailText.includes('完成判定：结果待核实'), true),
        check('detail verification note', c.detailText.includes('待核实：'), true),
        check('detail no success marker', hasSuccessMarker(c.detailText), false),
        check('cancel terminal reply warning', c.cancelText.includes('结果待核实'), true),
        check('cancel terminal reply no success marker', hasSuccessMarker(c.cancelText), false),
        check('persisted status residual completed', c.persisted?.status, 'completed'),
        check('persisted outcome unverified', c.persisted?.outcome, 'unverified'),
        check('persisted verificationNote kept', typeof c.persisted?.verificationNote === 'string' && c.persisted.verificationNote.length > 0, true),
        check('status reply plain.status residual completed', c.detailReply.task?.status, 'completed'),
        check('status reply plain.outcome unverified', c.detailReply.task?.outcome, 'unverified'),
      ],
      observations: { snapshot: snapshot(task), note, listLine: c.listLine, detailText: c.detailText, cancelText: c.cancelText, persisted: c.persisted },
      notes: ['status remains completed for outcome=unverified; consumers that only read status (e.g. scripts/t07-joint-replay.mjs terminalStatus assertions, scripts/verify-t06-material-list-host.mjs status==="completed") still treat it as success.'],
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('E02-timeout-with-receipt-shows-receipt', '超时+已有回执：failed/unknown 通知保留已发生操作回执', async () => withTemp('e02', async dir => {
  const ctx = makeRunner({ settings: { timeoutMs: 150 } })
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '先生成文件再长时间等待')
    const accepted = applyReceipt(ctx, rec, 'call-a', 'work/a.txt', 'present', 'v-a')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-a'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-a', false))
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('receipt accepted', accepted, true),
        check('status failed', task.status, 'failed'),
        check('outcome unknown', task.outcome, 'unknown'),
        check('notification shows receipt', note.includes('work/a.txt'), true),
        check('notification has caveat', note.includes('实际操作结果待核对'), true),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('E03-duplicate-result-no-inflation', '重复 tool/result 同 callId 不重复计数/配对（X02 去重）', async () => withTemp('e03', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '修改 work/note.txt 并保存')
    const accepted = applyReceipt(ctx, rec, 'call-1', 'work/note.txt', 'present', 'v')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-1'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-1', false, { messageId: 'm1' }))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-1', false, { messageId: 'm2' }))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('done'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    return {
      checks: [
        check('receipt accepted', accepted, true),
        check('toolResults deduped to 1', task.toolResults, 1),
        check('toolPaired deduped to 1', task.toolPaired, 1),
        check('outcome task-complete', task.outcome, 'task-complete'),
      ],
      observations: { snapshot: snapshot(task) },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('E04-forged-callid-mismatch', '伪造 callId：错配结果不得配对成功，判 unknown', async () => withTemp('e04', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '修改 work/note.txt 并保存')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-a'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult('call-b', false))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('done'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('status failed', task.status, 'failed'),
        check('outcome unknown', task.outcome, 'unknown'),
        check('no pairing', task.toolPaired || 0, 0),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

await scenario('E05-nocallid-readonly-no-receipt', '无 callId 的只读结果+无回执不得判成功（不伪造配对）', async () => withTemp('e05', async dir => {
  const ctx = makeRunner({})
  try {
    await ctx.runner.start()
    const { task, rec } = await runningTask(ctx, '读取 work/note.txt 并告诉我内容')
    const seq = { seq: 1 }
    emit(ctx.runner, rec.handle.sessionId, seq, turnStart())
    emit(ctx.runner, rec.handle.sessionId, seq, toolCall('call-read', 'read_file'))
    emit(ctx.runner, rec.handle.sessionId, seq, toolResult(undefined, false, { messageId: 'msg-1' }))
    emit(ctx.runner, rec.handle.sessionId, seq, asst('内容是 hello'))
    emit(ctx.runner, rec.handle.sessionId, seq, turnEnd('completed'))
    rec.idle.resolve({ kind: 'completed' })
    await settleTask(task); await ctx.runner.flush()
    const note = noteOf(ctx.sent, task.id)
    return {
      checks: [
        check('status failed', task.status, 'failed'),
        check('outcome unknown', task.outcome, 'unknown'),
        check('toolNoCallIdResults 1', task.toolNoCallIdResults, 1),
        check('no success marker', hasSuccessMarker(note), false),
      ],
      observations: { snapshot: snapshot(task), note },
    }
  } finally { await ctx.runner.stop() }
}))

const shadowStats = {
  total: results.length,
  matched: results.filter(r => r.shadow?.ok === true).length,
  mismatched: results.filter(r => r.shadow?.ok === false).length,
  verdicts: results.reduce((acc, r) => { const v = r.shadow?.actual ?? 'null'; acc[v] = (acc[v] || 0) + 1; return acc }, {}),
  cases: results.map(r => ({ name: r.name, oldStatus: r.status, oldOutcome: r.observations?.snapshot?.outcome ?? null, shadowExpected: r.shadow?.expected ?? null, shadowActual: r.shadow?.actual ?? null, shadowOk: r.shadow?.ok ?? null, flags: r.shadow?.evaluations?.[0]?.evaluation?.flags ?? [], reason: r.shadow?.evaluations?.[0]?.evaluation?.reason ?? null })),
}
const summary = {
  total: results.length,
  passed: results.filter(r => r.status === 'PASS').length,
  failed: results.filter(r => r.status === 'FAIL').length,
  errored: results.filter(r => r.status === 'ERROR').length,
  cases: results.map(r => ({ name: r.name, status: r.status, failedChecks: r.checks.filter(c => !c.ok).map(c => ({ label: c.label, actual: c.actual, expected: c.expected })) })),
  shadow: shadowStats,
}
const report = {
  probe: 'R16-V06-TASK-EVIDENCE-R2 44-scenario shadow replay (derived; receipt queue replay for valid timing; D11 keeps premature receipt)',
  generatedAt: new Date().toISOString(),
  candidate: args.candidate || null,
  runner: runnerPath,
  runnerSha256,
  node: process.version,
  platform: process.platform,
  summary,
  results,
}
if (args.out) {
  const { writeFile: write } = await import('node:fs/promises')
  await write(resolve(args.out), JSON.stringify(report, null, 2) + '\n', 'utf8')
}
console.log('SUMMARY ' + JSON.stringify({ total: summary.total, passed: summary.passed, failed: summary.failed, errored: summary.errored }) + ' runnerSha256=' + runnerSha256)
console.log('SHADOW ' + JSON.stringify({ total: shadowStats.total, matched: shadowStats.matched, mismatched: shadowStats.mismatched, verdicts: shadowStats.verdicts }))
process.exitCode = summary.failed + summary.errored > 0 ? 1 : 0
