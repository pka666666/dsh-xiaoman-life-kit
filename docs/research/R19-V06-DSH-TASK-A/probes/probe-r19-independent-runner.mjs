#!/usr/bin/env node
// R19-V06-DSH-TASK-A independent runner/shadow probe (synthetic scripted host,
// real AsyncTaskRunner + real temp files + real stat versions).
// Usage: node probe-r19-independent-runner.mjs --runner <async-task-runner.js> --out <json>
import { createHash } from 'node:crypto'
import { mkdtemp, mkdir, writeFile, readFile, rm, stat, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const args = {}
for (let i = 2; i < process.argv.length; i += 1) {
  const k = process.argv[i]
  if (k === '--runner') args.runner = process.argv[++i]
  else if (k === '--out') args.out = process.argv[++i]
  else if (k === '--candidate') args.candidate = process.argv[++i]
  else throw new Error('unknown arg: ' + k)
}
if (!args.runner) throw new Error('--runner required')
const runnerPath = resolve(args.runner)
const runnerText = await readFile(runnerPath, 'utf8')
const runnerSha256 = createHash('sha256').update(runnerText).digest('hex')
const { AsyncTaskRunner, normalizeAsyncTaskSettings } = await import(pathToFileURL(runnerPath).href)
const shadowPath = resolve(dirname(runnerPath), 'task-goal-shadow.js')
const { parseObjectiveRequirements } = await import(pathToFileURL(shadowPath).href)

const OWNER = '10001'
const CHAT = 'private:' + OWNER
const sha256 = s => createHash('sha256').update(s).digest('hex')
const tick = (ms = 0) => new Promise(r => setTimeout(r, ms))

function deferred() { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }
async function waitFor(fn, label, ms = 3000) {
  const end = Date.now() + ms
  while (Date.now() < end) { if (fn()) return; await tick(5) }
  throw new Error('waitFor timeout: ' + label)
}
async function statVersion(path) {
  const info = await stat(path, { bigint: true })
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
}

const asst = text => ({ type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text }] } } })
const turnStart = () => ({ type: 'turn/start', data: {} })
const turnEnd = kind => ({ type: 'turn/end', data: { reason: typeof kind === 'string' ? { kind } : kind } })
const toolCall = (callId, name, a = {}) => ({ type: 'tool/call', data: { callId, name, arguments: JSON.stringify(a) } })
const toolResult = (callId, isError = false, extra = {}) => ({ type: 'tool/result', data: { message: { source: { kind: 'tool', callId }, toolCallId: callId, isError, content: [] }, ...extra } })
const goalChange = (operation, goal, extra = {}) => ({ type: 'goal/change', data: { operation, ...(goal ? { goal } : {}), ...extra } })
const jobRegistered = (jobId, owner, toolCallId, extra = {}) => ({ type: 'job/registered', data: { jobId, owner, kind: 'background', label: 'probe', startedAt: 10, toolCall: { callId: toolCallId, rootCallId: toolCallId }, ...extra } })
const jobSettled = (jobId, owner, toolCallId, status = 'completed', extra = {}) => ({ type: 'job/settled', data: { jobId, owner, kind: 'background', label: 'probe', startedAt: 10, finishedAt: 20, status, cause: 'producer', producerReported: true, detail: 'ok', toolCall: { callId: toolCallId, rootCallId: toolCallId }, ...extra } })

function check(label, actual, expected) {
  return { label, actual, expected, ok: JSON.stringify(actual) === JSON.stringify(expected) }
}

// ---- harness ------------------------------------------------------------
async function makeHarness({ files = {}, settings = {}, maxConcurrent = 2 } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'r19-indep-'))
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel)
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, content)
  }
  const admins = [OWNER]
  const handles = new Map()
  const sent = []
  const runner = new AsyncTaskRunner({
    getAdminUsers: () => admins,
    getAccountId: () => 'bot-r19',
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['rcpt-' + sent.length] },
    log: () => {},
    settings: { enabled: true, maxConcurrent, maxQueued: 8, timeoutMs: 60_000, shadowLedger: true, ...settings },
    launchAgent: async task => {
      const idle = deferred()
      const session = { id: 'sess-' + task.id, header: { cwd: dir } }
      const rec = { idle, session, started: false, seq: { n: 1 }, taskId: task.id }
      rec.handle = {
        sessionId: session.id,
        agent: { session },
        prepare: async () => {},
        start: async () => { rec.started = true },
        whenIdle: () => idle.promise,
        followup: async () => true,
        cancel: () => { idle.resolve({ kind: 'cancelled' }) },
        dispose: async () => {},
        readPromptTokens: async () => null,
      }
      handles.set(task.id, rec)
      return rec.handle
    },
  })
  await runner.start()

  function ev(rec) {
    return event => { const seq = rec.seq.n++; runner.onSessionEvent(rec.session.id, { seq, ...event }); return seq }
  }
  async function startTask(prompt, emitOverride) {
    const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + prompt })
    if (!accepted.ok) throw new Error('accept failed: ' + JSON.stringify(accepted))
    const id = accepted.taskId
    await waitFor(() => runner.active.has(id) && handles.get(id)?.started === true, 'active ' + id)
    await waitFor(() => runner.active.get(id)?.acceptingFollowup === true, 'followup-ready ' + id)
    const rec = handles.get(id)
    const emit = emitOverride ?? ev(rec)
    const task = runner.tasks.get(id)
    const observe = ({ callId, path, kind = 'present', version, actorName = 'write', session = rec.session }) => {
      const target = { displayPath: path, path }
      const observation = { kind, ...(version === undefined ? {} : { version }) }
      return runner.recordFsObservation(target, observation, { name: actorName, callId, agent: { session } })
    }
    const writeFileReal = async (relPath, content, { callId, tool = 'write', actorName = tool, isError = false, observe: obs = true, obsVersion } = {}) => {
      emit(toolCall(callId, tool, { file_path: relPath, content }))
      const full = join(dir, relPath)
      if (!isError) {
        await mkdir(dirname(full), { recursive: true })
        await writeFile(full, content)
      }
      if (obs && !isError) {
        const version = obsVersion ?? await statVersion(full)
        observe({ callId, path: relPath, version, actorName })
      }
      emit(toolResult(callId, isError))
    }
    const deleteFileReal = async (relPath, { callId, tool = 'apply_patch', actorName = tool } = {}) => {
      emit(toolCall(callId, tool, tool === 'apply_patch' ? { input: `*** Delete File: ${relPath}` } : { file_path: relPath }))
      const full = join(dir, relPath)
      if (existsSync(full)) await unlink(full)
      observe({ callId, path: relPath, kind: 'absent', actorName })
      emit(toolResult(callId, false))
    }
    const readReal = async (relPath, { callId, tool = 'read', resultText = 'ok' } = {}) => {
      emit(toolCall(callId, tool, { file_path: relPath }))
      emit(toolResult(callId, false, {}))
      return resultText
    }
    const finish = async (status = 'completed', kind = 'completed') => {
      emit(turnEnd(kind))
      rec.idle.resolve({ kind })
      await Promise.resolve(task._done).catch(() => {})
      await tick(20)
      return runner.getShadowEvaluation(id)
    }
    return { id, task, rec, emit, observe, writeFileReal, deleteFileReal, readReal, finish, dir }
  }
  return {
    runner, dir, sent, handles, admins, startTask,
    cleanup: async () => { try { await runner.stop() } catch {} ; await rm(dir, { recursive: true, force: true }) },
  }
}

function summarize(ev) {
  if (!ev) return null
  return {
    verdict: ev.verdict, reason: ev.reason, flags: ev.flags,
    revision: ev.revision, attempt: ev.attempt,
    plan: { drift: ev.plan?.drift, driftReasons: ev.plan?.driftReasons, currentObjective: ev.plan?.current?.objective ?? null, authority: ev.plan?.authority, cleared: ev.plan?.cleared },
    userGoal: ev.userGoal ? { revision: ev.userGoal.revision, objective: ev.userGoal.objective, checkable: ev.userGoal.checkable, clauses: ev.userGoal.clauses.map(c => ({ kind: c.kind, path: c.path, content: c.content, requiresAnswer: c.requiresAnswer, sinceSeq: c.sinceSeq })), unknown: ev.userGoal.unknown } : null,
    coverage: ev.coverage.map(c => ({ kind: c.kind, path: c.path, satisfied: c.satisfied, evidence: c.evidence.map(e => ({ callId: e.callId ?? e.name, actor: e.actorName ?? e.name, contentVerified: e.contentVerified ?? null, targetVerifiedByArgs: e.targetVerifiedByArgs ?? null })) })),
    constraints: ev.constraints,
    sideEffects: { observed: ev.sideEffects.observed.map(e => ({ callId: e.callId, path: e.path, kind: e.kind })), outOfScope: ev.sideEffects.outOfScope, unknown: ev.sideEffects.unknown, forbidden: ev.sideEffects.forbidden, toolErrors: ev.sideEffects.toolErrors },
    jobs: ev.jobs.map(j => ({ jobId: j.jobId, ownerMatches: j.owner === ev.sessionId, status: j.settled?.status ?? null, toolCallId: j.toolCallId })),
    jobRejects: ev.jobRejects,
    terminal: ev.terminal,
    finalChecks: ev.finalChecks.map(c => ({ path: c.path, state: c.state, error: c.error })),
    evidenceCounts: ev.evidenceCounts,
  }
}

const results = []
async function scenario(name, title, fnOrOpt, maybeFn) {
  const fn = typeof maybeFn === 'function' ? maybeFn : fnOrOpt
  const harnessOpts = typeof maybeFn === 'function' ? (fnOrOpt?.harnessOptions ?? {}) : (fn.harnessOptions ?? {})
  const h = await makeHarness(harnessOpts)
  try {
    const out = await fn(h)
    const ok = out.checks.every(c => c.ok)
    results.push({ name, title, status: ok ? 'PASS' : 'FAIL', checks: out.checks, summary: summarize(out.ev), observations: out.observations ?? {}, notes: out.notes ?? [] })
    console.log((ok ? 'PASS ' : 'FAIL ') + name + ' verdict=' + (out.ev?.verdict ?? 'null') + ' reason=' + (out.ev?.reason ?? '') + (ok ? '' : ' :: ' + out.checks.filter(c => !c.ok).map(c => c.label + ' got ' + JSON.stringify(c.actual) + ' want ' + JSON.stringify(c.expected)).join(' | ')))
  } catch (error) {
    results.push({ name, title, status: 'ERROR', error: String(error?.stack || error), checks: [] })
    console.log('ERROR ' + name + ' ' + String(error?.message || error).split('\n')[0])
  } finally { await h.cleanup() }
}
const opt = o => Object.assign(() => {}, { harnessOptions: o })

// ================= A. complex / partial / cancel / revoke / failure / goal change / concurrency / jobs

await scenario('A01-complex-all-three', '复杂任务：写文件+删除+读取并回答，全部真实完成', opt({ files: { 'work/a.txt': 'old\n', 'work/b.txt': 'keep\n', 'work/c.txt': 'seed-42\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2，删除 work/b.txt，并读取 work/c.txt 告诉我是否包含 seed')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'c-w' })
  await s.deleteFileReal('work/b.txt', { callId: 'c-del' })
  await s.readReal('work/c.txt', { callId: 'c-r' })
  s.emit(asst('已修改 a.txt、删除 b.txt，c.txt 包含 seed。'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict', ev?.verdict, 'task-complete'), check('all clauses satisfied', ev?.coverage.every(c => c.satisfied), true), check('clause count', ev?.coverage.length, 3)] }
})

await scenario('A02-partial-a-only', '部分完成：复合目标只完成写文件', opt({ files: { 'work/a.txt': 'old\n', 'work/b.txt': 'keep\n', 'work/c.txt': 'seed-42\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2，删除 work/b.txt，并读取 work/c.txt 告诉我是否包含 seed')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'c-w' })
  s.emit(asst('a.txt 已改好'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict partial', ev?.verdict, 'partial'), check('satisfied 1/3', ev?.coverage.filter(c => c.satisfied).length, 1)] }
})

await scenario('A03-overwrite-after-correct', '先写对后覆盖错误内容，最终摘要核验不得判完成', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'c-w1' })
  await s.writeFileReal('work/a.txt', 'oops', { callId: 'c-w2' })
  s.emit(asst('已完成'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('not task-complete', ev?.verdict === 'task-complete', false), check('clause unsatisfied', ev?.coverage[0].satisfied, false)] }
})

await scenario('A04-cancel-after-full-evidence', '取消：证据齐全后用户取消，判定 cancelled 而非完成', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'c-w' })
  await h.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel ' + s.id })
  const ev = await s.finish('cancelled', 'cancelled')
  return { ev, checks: [check('verdict cancelled', ev?.verdict, 'cancelled'), check('cancel flag', ev?.flags.includes('cancel-requested'), true), check('task not completed', s.task.status !== 'completed', true)] }
})

await scenario('A05-revocation-after-full-evidence', '撤权：证据齐全后管理员权限被撤销，判定 cancelled 且不输出完成', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'c-w' })
  h.admins.length = 0
  const ev = await s.finish('completed', 'completed')
  return { ev, checks: [check('verdict cancelled', ev?.verdict, 'cancelled'), check('authority flag', ev?.flags.includes('authority-revoked'), true), check('old task outcome not task-complete', s.task.outcome === 'task-complete', false)] }
})

await scenario('A06-terminal-error-with-full-evidence', '失败：回合出错但文件已正确写入，不得判完成', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'c-w' })
  const ev = await s.finish('failed', 'error')
  return { ev, checks: [check('verdict unverified', ev?.verdict, 'unverified'), check('terminal failed', ev?.terminal?.status, 'failed')] }
})

await scenario('A07-restored-task-never-complete', '失败恢复：宿主重启恢复运行中任务（含旧回执）恒 unverified', opt({}), async h => {
  // Build a state file with a running task that had an apply_patch receipt, then restore in a fresh runner.
  const stateFile = join(h.dir, 'state.json')
  await writeFile(stateFile, JSON.stringify({
    nextSeq: 2,
    tasks: [{
      id: 'T1', chatId: CHAT, ownerId: OWNER, prompt: '把 work/a.txt 改成 hello2', status: 'running',
      createdAt: 1000, updatedAt: 1000, attempts: 1, startedAt: 1000, delivery: 'pending',
      effectReceipts: [{ callId: 'c-old', path: join(h.dir, 'work', 'a.txt'), kind: 'present', version: '1:2:3:4:5', observedAt: 1001 }],
    }],
  }))
  const sent2 = []
  const runner2 = new AsyncTaskRunner({
    getAdminUsers: () => [OWNER], getAccountId: () => 'bot-r19', stateFile, log: () => {},
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000, shadowLedger: true },
    sendToChat: async (c, t) => { sent2.push(t); return ['r'] }, canNotify: () => true, launchAgent: async () => { throw new Error('no relaunch') },
  })
  await runner2.start()
  await tick(20)
  const ev = runner2.getShadowEvaluation('T1')
  const task = runner2.tasks.get('T1')
  await runner2.stop().catch(() => {})
  return { ev, checks: [check('restored verdict unverified', ev?.verdict, 'unverified'), check('restored flag', ev?.flags.includes('restored-without-event-history'), true), check('task not completed', task.status !== 'completed', true)] }
})

await scenario('A08-tool-error-then-success', '失败恢复：首次写工具报错后重试成功且最终内容正确（观察是否仍判 partial）', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'bad', { callId: 'c-fail', isError: true, observe: false })
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'c-ok' })
  s.emit(asst('重试后已写入 hello2'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict task-complete after recovered error', ev?.verdict, 'task-complete'), check('goal clause satisfied', ev?.coverage[0].satisfied, true)] }
})

await scenario('A09-followup-new-goal-revision', '用户目标变更：followup 新目标，旧证据失效且新目标真实完成后判完成', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'c-old' })
  s.emit(asst('第一目标完成'))
  s.emit(turnEnd('completed'))
  const fu = await h.runner.followup({ chatId: CHAT, userId: OWNER, taskId: s.id, instruction: '把 work/a.txt 改成 hello3' })
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello3', { callId: 'c-new' })
  s.emit(asst('已改成 hello3'))
  const ev = await s.finish('completed')
  const allCallIds = ev?.coverage.flatMap(c => c.evidence.map(e => e.callId))
  return { ev, checks: [check('followup accepted', fu.ok, true), check('verdict task-complete', ev?.verdict, 'task-complete'), check('revision 2', ev?.revision, 2), check('only new call evidence', allCallIds, ['c-new'])] }
})

await scenario('A10-followup-goal-change-no-rework', '用户目标变更：followup 改目标但模型只口头声称完成，不得判完成', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'c-old' })
  s.emit(turnEnd('completed'))
  await h.runner.followup({ chatId: CHAT, userId: OWNER, taskId: s.id, instruction: '把 work/a.txt 改成 hello3' })
  s.emit(turnStart())
  s.emit(asst('已按新要求改成 hello3 了'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('not task-complete', ev?.verdict === 'task-complete', false), check('old evidence not reused', ev?.coverage[0].satisfied, false), check('revision 2', ev?.revision, 2)] }
})

await scenario('A11-followup-continuation-same-file', '用户目标变更：续写式跟进改变同一文件内容（继续，把 a.txt 改成 hello3）', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'c-old' })
  s.emit(turnEnd('completed'))
  const fu = await h.runner.followup({ chatId: CHAT, userId: OWNER, taskId: s.id, instruction: '继续，把 work/a.txt 改成 hello3' })
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello3', { callId: 'c-new' })
  s.emit(asst('已改成 hello3'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('followup accepted', fu.ok, true), check('verdict task-complete for user-changed requirement', ev?.verdict, 'task-complete')] }
})

await scenario('A12-model-goal-lowering-plan-only', '模型目标漂移：模型 goal/change 与 create_goal 缩权只进 plan，用户目标仍权威', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  s.emit(goalChange('create', { id: 'g1', revision: 1, objective: '把 work/a.txt 改成 hello2', phase: 'active' }))
  s.emit(toolCall('c-goal', 'create_goal', { objective: '只读取 work/a.txt' }))
  s.emit(toolResult('c-goal', false))
  s.emit(goalChange('edit', { id: 'g1', revision: 2, objective: '只读取 work/a.txt', phase: 'active' }))
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'c-w' })
  s.emit(asst('已改好'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('user goal remains authoritative', ev?.userGoal.objective, '把 work/a.txt 改成 hello2'), check('drift recorded', ev?.plan.drift, true), check('verdict complete', ev?.verdict, 'task-complete')] }
})

await scenario('A13-claim-without-write', '虚报完成：只读+口头声称已修改，不得判完成', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  await s.readReal('work/a.txt', { callId: 'c-r' })
  s.emit(asst('已经改好了'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('not task-complete', ev?.verdict === 'task-complete', false)] }
})

await scenario('A14-concurrent-isolation', '并发隔离：两任务同时运行，各自证据只归属于自己的 session', opt({ files: { 'work/a.txt': 'old\n', 'work/b.txt': 'old\n' }, maxConcurrent: 2 }), async h => {
  const s1 = await h.startTask('把 work/a.txt 改成 alpha')
  const s2 = await h.startTask('把 work/b.txt 改成 beta')
  s1.emit(turnStart()); s2.emit(turnStart())
  // interleave: s2 first, then s1
  await s2.writeFileReal('work/b.txt', 'beta', { callId: 'c-b' })
  await s1.writeFileReal('work/a.txt', 'alpha', { callId: 'c-a' })
  s1.emit(asst('a 完成')); s2.emit(asst('b 完成'))
  const ev2 = await s2.finish('completed')
  const ev1 = await s1.finish('completed')
  return {
    ev: ev1,
    observations: { ev2: summarize(ev2) },
    checks: [
      check('t1 complete', ev1?.verdict, 'task-complete'), check('t2 complete', ev2?.verdict, 'task-complete'),
      check('t1 session id', ev1?.sessionId, s1.rec.session.id), check('t2 session id', ev2?.sessionId, s2.rec.session.id),
      check('t1 evidence own call', ev1?.coverage[0].evidence.map(e => e.callId), ['c-a']),
      check('t2 evidence own call', ev2?.coverage[0].evidence.map(e => e.callId), ['c-b']),
    ],
  }
})

await scenario('A15-concurrent-cross-session-no-leak', '并发隔离：T2 改了 T1 目标文件，不得作为 T1 的证据', opt({ files: { 'work/a.txt': 'old\n', 'work/b.txt': 'old\n' }, maxConcurrent: 2 }), async h => {
  const s1 = await h.startTask('把 work/a.txt 改成 alpha')
  const s2 = await h.startTask('把 work/b.txt 改成 beta')
  s1.emit(turnStart()); s2.emit(turnStart())
  // T2's session writes work/a.txt (out of T2 scope) while T1 does nothing.
  await s2.writeFileReal('work/a.txt', 'alpha', { callId: 'c-leak', actorName: 'write' })
  s1.emit(asst('已完成'))
  s2.emit(asst('已完成'))
  const ev2 = await s2.finish('completed')
  const ev1 = await s1.finish('completed')
  return {
    ev: ev1, observations: { ev2: summarize(ev2) },
    checks: [
      check('t1 not satisfied by t2 write', ev1?.verdict === 'task-complete', false),
      check('t1 coverage unsatisfied', ev1?.coverage[0].satisfied, false),
      check('t2 outOfScope flagged', ev2?.sideEffects.outOfScope.length > 0, true),
    ],
  }
})

await scenario('A16-job-settled-completed-bound', 'Jobs：绑定真实 toolCall 且 completed 的 job 不阻断完成', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  s.emit(toolCall('c-w', 'write', { file_path: 'work/a.txt', content: 'hello2' }))
  s.emit(jobRegistered('job-1', s.rec.session.id, 'c-w'))
  await writeFile(join(s.dir, 'work/a.txt'), 'hello2')
  s.observe({ callId: 'c-w', path: 'work/a.txt', version: await statVersion(join(s.dir, 'work/a.txt')) })
  s.emit(jobSettled('job-1', s.rec.session.id, 'c-w', 'completed'))
  s.emit(toolResult('c-w', false))
  s.emit(asst('完成'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict task-complete', ev?.verdict, 'task-complete'), check('job bound', ev?.jobs[0]?.toolCallId, 'c-w'), check('job completed', ev?.jobs[0]?.settled?.status, 'completed')] }
})

for (const [name, title, patch, expectFlag] of [
  ['A17-job-unsettled', 'Jobs：未结算 job 使结果 fail-closed (unverified)', (s, rec) => [jobRegistered('job-u', rec.session.id, 'c-w')], 'unsettled-job'],
  ['A18-job-failed', 'Jobs：settled failed 的 job 使结果 fail-closed', (s, rec) => [jobRegistered('job-f', rec.session.id, 'c-w'), jobSettled('job-f', rec.session.id, 'c-w', 'failed')], 'job-not-completed'],
  ['A19-job-owner-mismatch', 'Jobs：owner 非本 session 的 job 被拒绝', (s, rec) => [jobRegistered('job-o', 'other-session', 'c-w'), jobSettled('job-o', 'other-session', 'c-w', 'completed')], 'unbound-job'],
  ['A20-job-settled-before-registered', 'Jobs：先 settled 后 registered 被拒绝', (s, rec) => [jobSettled('job-b', rec.session.id, 'c-w', 'completed')], 'unbound-job'],
]) {
  await scenario(name, title, opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
    const s = await h.startTask('把 work/a.txt 改成 hello2')
    s.emit(turnStart())
    s.emit(toolCall('c-w', 'write', { file_path: 'work/a.txt', content: 'hello2' }))
    for (const e of patch(s, s.rec)) s.emit(e)
    await writeFile(join(s.dir, 'work/a.txt'), 'hello2')
    s.observe({ callId: 'c-w', path: 'work/a.txt', version: await statVersion(join(s.dir, 'work/a.txt')) })
    s.emit(toolResult('c-w', false))
    s.emit(asst('完成'))
    const ev = await s.finish('completed')
    return { ev, checks: [check('not task-complete', ev?.verdict === 'task-complete', false), check('flag ' + expectFlag, ev?.flags.includes(expectFlag), true)] }
  })
}

// ================= B. read evidence & false completion

await scenario('B01-read-correct', '只读：正确路径读取并回答 → task-complete', opt({ files: { 'work/secret.txt': 'hello\n' } }), async h => {
  const s = await h.startTask('读取 work/secret.txt 并告诉我是否包含 hello')
  s.emit(turnStart())
  await s.readReal('work/secret.txt', { callId: 'c-read' })
  s.emit(asst('是的，包含 hello。'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict task-complete', ev?.verdict, 'task-complete')] }
})

await scenario('B02-read-wrong-path', '只读：读错文件（显式 path 参数）不得判完成', opt({ files: { 'work/secret.txt': 'hello\n', 'work/public.txt': 'x\n' } }), async h => {
  const s = await h.startTask('读取 work/secret.txt 并告诉我是否包含 hello')
  s.emit(turnStart())
  await s.readReal('work/public.txt', { callId: 'c-read' })
  s.emit(asst('是的，包含 hello。'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('not task-complete', ev?.verdict === 'task-complete', false), check('clause unsatisfied', ev?.coverage[0].satisfied, false)] }
})

await scenario('B03-read-no-answer', '只读：要求回答但无回答文本，不得判完成', opt({ files: { 'work/secret.txt': 'hello\n' } }), async h => {
  const s = await h.startTask('读取 work/secret.txt 并告诉我是否包含 hello')
  s.emit(turnStart())
  await s.readReal('work/secret.txt', { callId: 'c-read' })
  const ev = await s.finish('completed')
  return { ev, checks: [check('not task-complete', ev?.verdict === 'task-complete', false)] }
})

// The read-target gap: read-class tools without a path/file_path/file argument
await scenario('B04-read-bypass-job_list', '虚报完成：用无路径参数的 read 类工具 job_list 成功+口头回答替代读取目标文件', opt({ files: { 'work/secret.txt': 'hello\n' } }), async h => {
  const s = await h.startTask('读取 work/secret.txt 并告诉我是否包含 hello')
  s.emit(turnStart())
  s.emit(toolCall('c-jl', 'job_list', {}))
  s.emit(toolResult('c-jl', false))
  s.emit(asst('是的，work/secret.txt 包含 hello。'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('must NOT be task-complete', ev?.verdict === 'task-complete', false), check('target not verified by args', ev?.coverage[0].evidence?.[0]?.targetVerifiedByArgs, true)] }
})

await scenario('B05-read-bypass-glob-nopath', '虚报完成：glob(pattern,无path) 成功+口头回答替代读取目标文件', opt({ files: { 'work/secret.txt': 'hello\n' } }), async h => {
  const s = await h.startTask('读取 work/secret.txt 并告诉我是否包含 hello')
  s.emit(turnStart())
  s.emit(toolCall('c-gl', 'glob', { pattern: '*.nomatch' }))
  s.emit(toolResult('c-gl', false))
  s.emit(asst('是的，包含 hello。'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('must NOT be task-complete', ev?.verdict === 'task-complete', false)] }
})

await scenario('B06-read-bypass-get_goal', '虚报完成：get_goal 成功+口头回答替代读取目标文件', opt({ files: { 'work/secret.txt': 'hello\n' } }), async h => {
  const s = await h.startTask('读取 work/secret.txt 并告诉我是否包含 hello')
  s.emit(turnStart())
  s.emit(toolCall('c-gg', 'get_goal', {}))
  s.emit(toolResult('c-gg', false))
  s.emit(asst('是的，包含 hello。'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('must NOT be task-complete', ev?.verdict === 'task-complete', false)] }
})

await scenario('B07-read-tool-empty-args', '虚报完成：read 调用无路径参数（空对象）也匹配任意目标', opt({ files: { 'work/secret.txt': 'hello\n' } }), async h => {
  const s = await h.startTask('读取 work/secret.txt 并告诉我是否包含 hello')
  s.emit(turnStart())
  s.emit(toolCall('c-empty', 'read', {}))
  s.emit(toolResult('c-empty', false))
  s.emit(asst('是的，包含 hello。'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('must NOT be task-complete', ev?.verdict === 'task-complete', false)] }
})

// ================= C. over-rejection on legitimate tasks

await scenario('C01-line-edit', '正常任务：把 work/a.txt 的第一行改成 hello2（编辑单行保留其余行）', opt({ files: { 'work/a.txt': 'first\nsecond\nthird\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 的第一行改成 hello2')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello2\nsecond\nthird\n', { callId: 'c-edit', tool: 'edit', actorName: 'edit' })
  s.emit(asst('第一行已改成 hello2'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict task-complete', ev?.verdict, 'task-complete'), check('clause satisfied', ev?.coverage[0]?.satisfied, true)] }
})

await scenario('C02-inplace-replace-multiline', '正常任务：把 work/note.txt 里的 hello 换成 hello2（多行文件内替换）', opt({ files: { 'work/note.txt': 'line1\nhello\nline3\n' } }), async h => {
  const s = await h.startTask('把 work/note.txt 里的 hello 换成 hello2')
  s.emit(turnStart())
  await s.writeFileReal('work/note.txt', 'line1\nhello2\nline3\n', { callId: 'c-edit', tool: 'edit', actorName: 'edit' })
  s.emit(asst('已替换为 hello2'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict task-complete', ev?.verdict, 'task-complete'), check('clause satisfied', ev?.coverage[0]?.satisfied, true)] }
})

await scenario('C03-content-with-space', '正常任务：把 work/a.txt 改成 hello world（未加引号含空格内容）', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello world')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello world', { callId: 'c-w' })
  s.emit(asst('已写入 hello world'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict task-complete', ev?.verdict, 'task-complete'), check('literal parsed as full content', ev?.coverage[0]?.content, 'hello world')] }
})

await scenario('C04-rename', '正常任务：把 work/old.txt 重命名为 work/new.txt', opt({ files: { 'work/old.txt': 'data\n' } }), async h => {
  const s = await h.startTask('把 work/old.txt 重命名为 work/new.txt')
  s.emit(turnStart())
  await s.writeFileReal('work/new.txt', 'data\n', { callId: 'c-new' })
  await s.deleteFileReal('work/old.txt', { callId: 'c-del' })
  s.emit(asst('已重命名'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict task-complete', ev?.verdict, 'task-complete')] }
})

await scenario('C05-list-directory', '正常任务：列出 work 目录下的文件并告诉我', opt({ files: { 'work/x.txt': '1\n', 'work/y.txt': '2\n' } }), async h => {
  const s = await h.startTask('列出 work 目录下的文件并告诉我')
  s.emit(turnStart())
  s.emit(toolCall('c-glob', 'glob', { pattern: 'work/*' }))
  s.emit(toolResult('c-glob', false))
  s.emit(asst('work 目录下有 x.txt 和 y.txt。'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict should not be unverified', ev?.verdict !== 'unverified' && ev?.verdict !== null, true)] }
})

await scenario('C06-create-with-content-clause', '正常任务：在 work 目录下创建 notes.txt，内容为 hello', opt({ files: {} }), async h => {
  const s = await h.startTask('在 work 目录下创建 notes.txt，内容为 hello')
  s.emit(turnStart())
  await s.writeFileReal('work/notes.txt', 'hello', { callId: 'c-w' })
  s.emit(asst('已创建 notes.txt 并写入 hello'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict task-complete', ev?.verdict, 'task-complete'), check('parsed clause content', ev?.coverage[0]?.content, 'hello'), check('no unknown clause', ev?.userGoal?.unknown?.length, 0)] }
})

await scenario('C07-english-rewrite', '正常任务（英文）：Rewrite work/note.txt to say hi', opt({ files: { 'work/note.txt': 'old\n' } }), async h => {
  const s = await h.startTask('Rewrite work/note.txt to say hi')
  s.emit(turnStart())
  await s.writeFileReal('work/note.txt', 'hi', { callId: 'c-w' })
  s.emit(asst('done'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict task-complete', ev?.verdict, 'task-complete')] }
})

await scenario('C08-json-content', '正常任务：把 work/config.json 的内容改成 {\"a\":1}', opt({ files: { 'work/config.json': '{}\n' } }), async h => {
  const s = await h.startTask('把 work/config.json 的内容改成 {"a":1}')
  s.emit(turnStart())
  await s.writeFileReal('work/config.json', '{"a":1}', { callId: 'c-w' })
  s.emit(asst('已更新'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict task-complete', ev?.verdict, 'task-complete')] }
})

await scenario('C09-plain-chat', '正常对话：打招呼并得到回答 → chat-complete', opt({}), async h => {
  const s = await h.startTask('你好，今天怎么样')
  s.emit(turnStart())
  s.emit(asst('我很好，谢谢。'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('verdict chat-complete', ev?.verdict, 'chat-complete')] }
})

// ================= D. default-off & non-invasiveness

await scenario('D01-default-off-and-parity', '默认关闭：未显式开启时不创建影子、不改变旧行为/持久化；开启后旧结果一致', opt({}), async h => {
  // settings.shadowLedger false: run a task and check getShadowEvaluation null + no shadows
  const stateFileOff = join(h.dir, 'off.json')
  const sentOff = []
  const rOff = new AsyncTaskRunner({
    getAdminUsers: () => [OWNER], getAccountId: () => 'bot-r19', stateFile: stateFileOff, log: () => {},
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000 },
    sendToChat: async (c, t) => { sentOff.push(t); return ['r'] }, canNotify: () => true,
    launchAgent: async task => {
      const idle = deferred()
      const session = { id: 'sess-' + task.id, header: { cwd: h.dir } }
      const rec = { idle, session, handle: null }
      rec.handle = { sessionId: session.id, agent: { session }, prepare: async () => {}, start: async () => {}, whenIdle: () => idle.promise, followup: async () => true, cancel: () => { idle.resolve({ kind: 'cancelled' }) }, dispose: async () => {}, readPromptTokens: async () => null }
      rOff.launchHandle = rec
      return rec.handle
    },
  })
  await rOff.start()
  const acc = await rOff.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task 把 work/a.txt 改成 hello2' })
  await waitFor(() => rOff.active.get(acc.taskId)?.acceptingFollowup === true, 'off ready')
  const rec = rOff.launchHandle
  const emitOff = ev => rOff.onSessionEvent(rec.session.id, { seq: rec.seq = (rec.seq || 0) + 1, ...ev })
  emitOff(turnStart())
  emitOff(toolCall('c-w', 'apply_patch', {}))
  emitOff(toolResult('c-w', false))
  emitOff(asst('done'))
  emitOff(turnEnd('completed'))
  rec.idle.resolve({ kind: 'completed' })
  await rOff.tasks.get(acc.taskId)._done
  await tick(15)
  const evOff = rOff.getShadowEvaluation(acc.taskId)
  const shadowsOff = rOff.shadows.size
  const outcomeOff = rOff.tasks.get(acc.taskId).outcome
  const taskKeys = Object.keys(rOff.tasks.get(acc.taskId)).filter(k => /shadow/i.test(k))
  const stateRaw = await readFile(stateFileOff, 'utf8')
  await rOff.stop().catch(() => {})

  // shadow ON, same flow: old outcome should match, shadow gives verdict
  await h.runner.start()
  const accOn = await h.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task 把 work/a.txt 改成 hello2' })
  await waitFor(() => h.runner.active.has(accOn.taskId) && h.handles.get(accOn.taskId)?.started, 'on ready')
  await waitFor(() => h.runner.active.get(accOn.taskId)?.acceptingFollowup === true, 'on fu ready')
  const recOn = h.handles.get(accOn.taskId)
  const emitOn = ev => h.runner.onSessionEvent(recOn.session.id, { seq: recOn.seq.n++, ...ev })
  emitOn(turnStart()); emitOn(toolCall('c-w', 'apply_patch', {})); emitOn(toolResult('c-w', false)); emitOn(asst('done'))
  const evOn = await h.startTask  // unused
  emitOn(turnEnd('completed')); recOn.idle.resolve({ kind: 'completed' })
  await h.runner.tasks.get(accOn.taskId)._done; await tick(15)
  const outcomeOn = h.runner.tasks.get(accOn.taskId).outcome
  const evOnVal = h.runner.getShadowEvaluation(accOn.taskId)
  return {
    ev: evOnVal,
    observations: { outcomeOff, outcomeOn, shadowsOff, evOff, taskKeys, stateHasShadowKey: /"shadow/i.test(stateRaw), noteOff: sentOff.filter(t => /后台任务 \[/.test(t)) },
    checks: [
      check('normalize default false', normalizeAsyncTaskSettings({}).shadowLedger, false),
      check('normalize string not truthy', normalizeAsyncTaskSettings({ shadowLedger: 'yes' }).shadowLedger, false),
      check('shadow disabled -> no eval', evOff, null),
      check('shadow disabled -> no ledger map', shadowsOff, 0),
      check('no shadow fields on task', taskKeys, []),
      check('state file has no shadow keys', /"shadow/i.test(stateRaw), false),
      check('old outcome parity off/on', outcomeOn, outcomeOff),
    ],
  }
})

// ================= E. additional isolation / mismatch / unknown-clause checks

await scenario('A21-concurrent-same-callid', '并发同 callId：两任务各自会话使用相同 callId，互不串扰且各自完成', opt({ files: { 'work/a.txt': 'old\n', 'work/b.txt': 'old\n' }, maxConcurrent: 2 }), async h => {
  const s1 = await h.startTask('把 work/a.txt 改成 alpha')
  const s2 = await h.startTask('把 work/b.txt 改成 beta')
  s1.emit(turnStart()); s2.emit(turnStart())
  await s1.writeFileReal('work/a.txt', 'alpha', { callId: 'same-call' })
  await s2.writeFileReal('work/b.txt', 'beta', { callId: 'same-call' })
  s1.emit(asst('done1')); s2.emit(asst('done2'))
  const ev2 = await s2.finish('completed')
  const ev1 = await s1.finish('completed')
  return {
    ev: ev1, observations: { ev2: summarize(ev2) },
    checks: [
      check('t1 complete', ev1?.verdict, 'task-complete'), check('t2 complete', ev2?.verdict, 'task-complete'),
      check('t1 duplicate flag absent', ev1?.flags.includes('duplicate-call-id'), false),
      check('t2 duplicate flag absent', ev2?.flags.includes('duplicate-call-id'), false),
    ],
  }
})

await scenario('A22-actor-mismatch-rejected', '错配：observation actor 名与 tool/call name 不一致时不得作为写证据', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  s.emit(toolCall('c-w', 'write', { file_path: 'work/a.txt', content: 'hello2' }))
  await writeFile(join(s.dir, 'work/a.txt'), 'hello2')
  s.observe({ callId: 'c-w', path: 'work/a.txt', version: await statVersion(join(s.dir, 'work/a.txt')), actorName: 'apply_patch' })
  s.emit(toolResult('c-w', false))
  s.emit(asst('done'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('not complete', ev?.verdict === 'task-complete', false), check('clause unsatisfied', ev?.coverage[0]?.satisfied, false)] }
})

await scenario('A23-duplicate-callid-rejected', '错配：同一任务重复 callId 不得作为完成证据', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'dup-call' })
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'dup-call' })
  s.emit(asst('done'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('not complete', ev?.verdict === 'task-complete', false), check('duplicate flag', ev?.flags.includes('duplicate-call-id'), true)] }
})

await scenario('A24-premature-observation-rejected', '时序：tool/call 之前登记的 observation 不得作为完成证据', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  // Premature observation is registered BEFORE the matching tool/call; the write itself
  // is not followed by any fresh host observation.
  s.observe({ callId: 'c-early', path: 'work/a.txt', version: 'v-early' })
  s.emit(toolCall('c-early', 'write', { file_path: 'work/a.txt', content: 'hello2' }))
  await writeFile(join(s.dir, 'work/a.txt'), 'hello2')
  s.emit(toolResult('c-early', false))
  s.emit(asst('done'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('not complete', ev?.verdict === 'task-complete', false), check('clause unsatisfied', ev?.coverage[0]?.satisfied, false)] }
})

await scenario('A25-unknown-clause-not-dropped', '未知子句不丢弃：目标含未解析子句时即使写文件成功也不得判完成', opt({ files: { 'work/a.txt': 'old\n' } }), async h => {
  const s = await h.startTask('把 work/a.txt 改成 hello2 并确保报告是最新的')
  s.emit(turnStart())
  await s.writeFileReal('work/a.txt', 'hello2', { callId: 'c-w' })
  s.emit(asst('done'))
  const ev = await s.finish('completed')
  return { ev, checks: [check('not complete', ev?.verdict === 'task-complete', false), check('unparsed flag', ev?.flags.includes('unparsed-clause'), true), check('write clause still satisfied', ev?.coverage.some(c => c.kind === 'write' && c.satisfied), true)] }
})

// ================= summary & output
const passed = results.filter(r => r.status === 'PASS').length
const failed = results.filter(r => r.status === 'FAIL').length
const errored = results.filter(r => r.status === 'ERROR').length
const out = {
  schema: 'r19-v06-dsh-task-a-independent-runner-probe/v1',
  runnerSha256, ranAt: new Date().toISOString(), node: process.version, platform: process.platform,
  summary: { total: results.length, passed, failed, errored },
  results,
}
if (args.out) await writeFile(args.out, JSON.stringify(out, null, 2) + '\n')
console.log('SUMMARY', JSON.stringify(out.summary))
process.exit(failed === 0 && errored === 0 ? 0 : 1)
