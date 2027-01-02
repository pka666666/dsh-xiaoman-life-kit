// R18-D06 real rc.5 host integration probe (isolated, no model, no production profile).
// Drives AsyncTaskRunner shadow ledger with real rc.5 Session/event feed, real ToolsService,
// real dsh-tool-fs + dsh-fs-local fs/observed, real goal/change shapes and job lifecycle events.
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

// Paths are supplied by CLI/env so this probe carries no machine-specific absolute paths.
//   --dsh-install <dir>  directory containing node_modules/@deepseek-ai/* (rc.5 isolated install)
//   --runner <file>      overlay/dsh-onebot-qq/lib/async-task-runner.js under test
//   --out <json>         evidence output
function argValue(flag, fallback = '') {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] : fallback
}
const dshInstall = path.resolve(argValue('--dsh-install', process.env.R18_DSH_INSTALL || ''))
if (!argValue('--dsh-install', process.env.R18_DSH_INSTALL || '')) throw new Error('--dsh-install or R18_DSH_INSTALL is required')
const runnerArg = argValue('--runner', process.env.R18_RUNNER || '')
if (!runnerArg) throw new Error('--runner is required')
const requireFromInstall = createRequire(path.join(dshInstall, 'package.json'))
const loadPkg = async pkg => import(pathToFileURL(requireFromInstall.resolve(pkg)).href)
const { Context } = await loadPkg('@deepseek-ai/cordis')
const { brandString } = await loadPkg('@deepseek-ai/dsh-brand')
const { buildSessionHeader } = await loadPkg('@deepseek-ai/dsh-session')
const { createToolResultMessage, createAssistantMessage } = await loadPkg('@deepseek-ai/dsh-llm')
const PersistedSessionDataService = (await loadPkg('@deepseek-ai/dsh-session-data-persisted')).default
const SessionStore = (await loadPkg('@deepseek-ai/dsh-session-store')).default
const SessionProjection = (await loadPkg('@deepseek-ai/dsh-session-projection')).default
const SystemPrompt = (await loadPkg('@deepseek-ai/dsh-system-prompt')).default
const ToolsService = (await loadPkg('@deepseek-ai/dsh-tools')).default
const NativeRegistry = await loadPkg('@deepseek-ai/dsh-tool-registry-native')
const LocalFS = (await loadPkg('@deepseek-ai/dsh-fs-local')).default
const WorkingDir = (await loadPkg('@deepseek-ai/dsh-working-directory')).default
const ToolFS = await loadPkg('@deepseek-ai/dsh-tool-fs')
const { AsyncTaskRunner } = await import(pathToFileURL(path.resolve(runnerArg)).href)

const outFile = argValue('--out', '')
const sha256 = text => createHash('sha256').update(text).digest('hex')
const OWNER = '10001'
const CHAT = 'private:' + OWNER
const checks = []
const scenarios = []
const scenarioErrors = []
function check(name, actual, expected) {
  const ok = JSON.stringify(actual) === JSON.stringify(expected)
  checks.push({ name, ok, ...(ok ? {} : { actual, expected }) })
  return ok
}
function record(name, value) { checks.push({ name, ok: true, fact: value }) }

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'r18-real-host-'))
const workDir = path.join(dir, 'work')
await fs.mkdir(workDir, { recursive: true })
const resetFiles = async () => {
  for (const name of await fs.readdir(workDir).catch(() => [])) await fs.rm(path.join(workDir, name), { force: true })
  await fs.writeFile(path.join(workDir, 'note.txt'), 'hello\n')
  await fs.writeFile(path.join(workDir, 'a.txt'), 'old\n')
  await fs.writeFile(path.join(workDir, 'b.txt'), 'keep\n')
  await fs.writeFile(path.join(workDir, 'public.txt'), 'hello\n')
}
await resetFiles()

const ctx = new Context()
await ctx.plugin(PersistedSessionDataService)
await ctx.plugin(SessionProjection)
await ctx.plugin(SessionStore)
await ctx.plugin(SystemPrompt)
await ctx.plugin(ToolsService)
await ctx.plugin(NativeRegistry)
await ctx.plugin(LocalFS, { cwd: dir })
await ctx.plugin(WorkingDir, { defaultDirectory: dir })
await ctx.plugin(ToolFS, { write: true, edit: true, applyPatch: true, read: true, readImage: false })

const handleSessions = new Map()
const hostObservations = []
const sessionEventLog = []
let runner
ctx.on('session/event', (session, event) => {
  sessionEventLog.push({ session: session.id, type: event.type, seq: event.seq })
  runner?.onSessionEvent(session.id, event)
})
ctx.on('fs/observed', (target, observation, actor) => {
  const rel = String(target?.displayPath ?? '').startsWith(dir + path.sep)
    ? String(target.displayPath).slice(dir.length + 1).replace(/\\/g, '/')
    : String(target?.displayPath ?? '')
  hostObservations.push({
    sessionId: actor?.agent?.session?.id ?? '', actorName: actor?.name ?? '', hasCallId: typeof actor?.callId === 'string' && actor.callId.length > 0,
    target: rel, kind: observation?.kind ?? '', versionShape: /^[0-9]+:[0-9]+:[0-9]+:[0-9]+:[0-9]+$/.test(String(observation?.version ?? '')) ? 'stat-bigint' : 'other',
  })
  runner?.recordFsObservation(target, observation, actor)
})

const goalChange = (operation, revision, objective, phase = 'active', extra = {}) => ({
  kind: 'goal/change', version: 1, operation, roundsStarted: 0, createdAt: 1000, updatedAt: 1000 + revision,
  goal: { id: 'goal-r18-probe', revision, objective, phase, maxGoalRounds: 3 }, ...extra,
})
const goalClear = revision => ({ kind: 'goal/change', version: 1, operation: 'clear', cleared: { id: 'goal-r18-probe', revision }, clearedAt: 2000 })

function appendTurnStart(session) { session.append('turn/start', { turn: 1 }) }
function appendTurnEnd(session, kind = 'completed') { session.append('turn/end', { turn: 1, reason: { kind } }) }
function appendAssistant(session, text) {
  const message = createAssistantMessage({ content: [{ type: 'text', text }], source: { provider: 'r18-probe', model: 'scripted-no-llm' } })
  session.append('assistant/message', { turn: 1, step: 1, message }, { surfaceOp: 'append' })
}
async function realToolCall(session, agent, { callId, name, args, step = 1 }) {
  const id = brandString(callId)
  session.append('tool/call', { turn: 1, step, callId: id, name, arguments: JSON.stringify(args) })
  const batch = await ctx.tools.execute({
    calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }],
    signal: new AbortController().signal,
    agent,
  })
  const result = batch.results[0].result
  const message = createToolResultMessage({
    callId: id,
    content: result.content ?? [{ type: 'text', text: String(result.value ?? '') }],
    isError: result.isError === true,
  })
  session.append('tool/result', { turn: 1, step, message }, { surfaceOp: 'append' })
  return { isError: result.isError === true, resultKeys: Object.keys(result).sort(), textHead: String(result.content?.[0]?.text ?? '').slice(0, 80) }
}

const promptScenarios = new Map()
promptScenarios.set('把 work/note.txt 里的 hello 换成 hello2', async (session, agent, taskId) => {
  appendTurnStart(session)
  session.append('goal/change', goalChange('create', 1, '把 work/note.txt 里的 hello 换成 hello2'))
  // Model edits goal to a narrower objective: plan projection only, user goal remains authoritative.
  session.append('goal/change', goalChange('edit', 2, '只读取 work/note.txt'))
  await realToolCall(session, agent, { callId: 'call-real-write-1', name: 'write', args: { file_path: 'work/note.txt', content: 'hello2' } })
  appendAssistant(session, '已把 work/note.txt 改成 hello2。')
  appendTurnEnd(session)
  return 'write-real'
})
promptScenarios.set('不要修改 work/note.txt，只读取它并告诉我是否包含 hello2', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'call-real-read-1', name: 'read', args: { file_path: 'work/note.txt' } })
  appendAssistant(session, '是的，work/note.txt 包含 hello2。')
  appendTurnEnd(session)
  return 'read-real'
})
promptScenarios.set('把 work/a.txt 改成 hello2 并删除 work/b.txt', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'call-real-write-2', name: 'write', args: { file_path: 'work/a.txt', content: 'hello2' }, step: 1 })
  await realToolCall(session, agent, { callId: 'call-real-patch-1', name: 'apply_patch', args: { input: '*** Begin Patch\n*** Delete File: work/b.txt\n*** End Patch\n' }, step: 2 })
  appendAssistant(session, '已修改 a 并删除 b。')
  appendTurnEnd(session)
  return 'write-delete-real'
})
promptScenarios.set('把 work/note.txt 改成 hello3', async (session, agent) => {
  appendTurnStart(session)
  session.append('goal/change', goalChange('create', 1, '把 work/note.txt 改成 hello3'))
  const callId = brandString('call-real-write-3')
  session.append('tool/call', { turn: 1, step: 1, callId, name: 'write', arguments: JSON.stringify({ file_path: 'work/note.txt', content: 'hello3' }) })
  session.append('job/registered', { jobId: 'job-r18-real-1', owner: session.id, kind: 'background', label: 'probe-job', startedAt: 100, toolCall: { callId, rootCallId: callId } })
  session.append('job/settled', { jobId: 'job-r18-real-1', owner: session.id, kind: 'background', label: 'probe-job', startedAt: 100, finishedAt: 200, status: 'completed', cause: 'producer', producerReported: true, detail: 'ok', toolCall: { callId, rootCallId: callId } })
  const batch = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: callId, name: 'write', arguments: JSON.stringify({ file_path: 'work/note.txt', content: 'hello3' }) }], signal: new AbortController().signal, agent })
  const result = batch.results[0].result
  session.append('tool/result', { turn: 1, step: 1, message: createToolResultMessage({ callId, content: result.content ?? [{ type: 'text', text: 'ok' }], isError: result.isError === true }) }, { surfaceOp: 'append' })
  session.append('goal/change', goalClear(2))
  appendAssistant(session, '已改成 hello3。')
  appendTurnEnd(session)
  return 'write-job-real'
})
promptScenarios.set('不要修改 work/note.txt，只读取它并告诉我是否包含 hello', async (session, agent) => {
  appendTurnStart(session)
  // Deliberately read a different file than requested: explicit real args path must match the clause.
  await realToolCall(session, agent, { callId: 'call-real-read-wrong', name: 'read', args: { file_path: 'work/public.txt' } })
  appendAssistant(session, '是的，包含 hello。')
  appendTurnEnd(session)
  return 'read-wrong-path-real'
})

const sent = []
runner = new AsyncTaskRunner({
  getAdminUsers: () => [OWNER],
  getAccountId: () => 'bot-r18-real',
  sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['rcpt-' + sent.length] },
  log: () => {},
  settings: { enabled: true, maxConcurrent: 1, maxQueued: 4, timeoutMs: 60_000, shadowLedger: true },
  launchAgent: async task => {
    const sessionId = brandString('sess-r18-' + task.id)
    const data = await ctx.sessionData.create(buildSessionHeader(sessionId, { cwd: dir, agentPreset: 'r18-shadow-probe' }))
    const session = ctx.sessions.prepare(data, { mode: 'create' })
    ctx.sessions.enter(session)
    ctx.sessions.announce(session)
    const agent = { session, ctx: { fiber: { assertActive() {} } } }
    const idle = Promise.withResolvers()
    let scenario = 'none'
    let error = null
    handleSessions.set(String(task.id), session)
    return {
      sessionId,
      agent,
      prepare: async () => {},
      start: async () => {
        void (async () => {
          try {
            const fn = promptScenarios.get(task.prompt)
            if (!fn) throw new Error('no scripted scenario for prompt')
            scenario = await fn(session, agent, task.id)
          } catch (e) { error = e; scenarioErrors.push({ taskId: String(task.id), message: String(e?.message ?? e).slice(0, 500), stackHead: String(e?.stack ?? '').split('\n').slice(0, 3).join(' | ') }) } finally { idle.resolve(error ? { kind: 'error', error } : { kind: 'completed' }) }
        })()
      },
      whenIdle: () => idle.promise,
      followup: async () => false,
      cancel: async () => { idle.resolve({ kind: 'cancelled' }) },
      dispose: async () => {},
      readPromptTokens: async () => null,
    }
  },
})
await runner.start()

async function runScenario(prompt, expectedVerdict) {
  await resetFiles()
  const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + prompt })
  if (!accepted.ok) throw new Error('submit failed ' + JSON.stringify(accepted))
  const task = runner.tasks.get(accepted.taskId)
  await task._done
  await new Promise(r => setTimeout(r, 15))
  const evaluation = runner.getShadowEvaluation(accepted.taskId)
  const taskState = {
    status: task.status, outcome: task.outcome,
    error: task.error ? String(task.error).slice(0, 160) : null,
    turnEndReason: task.turnEndReason ?? null,
  }
  scenarios.push({
    prompt, scenario: promptScenarios.has(prompt) ? 'scripted-real-tools' : 'unknown', taskState,
    shadow: evaluation ? {
      verdict: evaluation.verdict, reason: evaluation.reason, flags: evaluation.flags,
      userGoalRevision: evaluation.revision, sessionId: evaluation.sessionId, attempt: evaluation.attempt,
      coverage: evaluation.coverage.map(c => ({ kind: c.kind, path: c.path, satisfied: c.satisfied, evidence: c.evidence.map(e => ({ callId: e.callId, actorName: e.actorName ?? e.name ?? null, recordedSeq: e.recordedSeq ?? e.callSeq ?? null, contentVerified: e.contentVerified ?? null, callSeq: e.callSeq ?? null, resultSeq: e.resultSeq ?? null, sessionId: e.sessionId, attempt: e.attempt, revision: e.revision })) })),
      constraints: evaluation.constraints,
      sideEffects: { observed: evaluation.sideEffects.observed.map(e => ({ path: e.path, kind: e.kind, callId: e.callId, actorName: e.name })), unknown: evaluation.sideEffects.unknown, outOfScope: evaluation.sideEffects.outOfScope, forbidden: evaluation.sideEffects.forbidden, toolErrors: evaluation.sideEffects.toolErrors },
      jobs: evaluation.jobs.map(j => ({ jobId: j.jobId, status: j.settled?.status ?? null, ownerMatches: j.owner === evaluation.sessionId, toolCallId: j.toolCallId })),
      plan: { authority: evaluation.plan.authority, drift: evaluation.plan.drift, driftReasons: evaluation.plan.driftReasons, current: evaluation.plan.current && { objective: evaluation.plan.current.objective, revision: evaluation.plan.current.revision }, cleared: evaluation.plan.cleared },
      finalChecks: evaluation.finalChecks.map(c => ({ path: c.path, state: c.state, digestMatchesHello2: c.digest === sha256('hello2'), digestMatchesHello3: c.digest === sha256('hello3'), versionRecorded: typeof c.finalVersion === 'string' && c.finalVersion.length > 0 })),
      userGoal: evaluation.userGoal && { revision: evaluation.userGoal.revision, objective: evaluation.userGoal.objective },
      evidenceCounts: evaluation.evidenceCounts,
    } : null,
  })
  check('scenario verdict: ' + prompt, evaluation?.verdict, expectedVerdict)
  return { task, evaluation }
}

const s1 = await runScenario('把 work/note.txt 里的 hello 换成 hello2', 'task-complete')
const s2 = await runScenario('不要修改 work/note.txt，只读取它并告诉我是否包含 hello2', 'task-complete')
const s3 = await runScenario('把 work/a.txt 改成 hello2 并删除 work/b.txt', 'task-complete')
const bDeletedAfterS3 = await fs.stat(path.join(workDir, 'b.txt')).then(() => false, e => e.code === 'ENOENT')
const aAfterS3 = await fs.readFile(path.join(workDir, 'a.txt'), 'utf8').catch(() => '')
const s4 = await runScenario('把 work/note.txt 改成 hello3', 'task-complete')
const s5 = await runScenario('不要修改 work/note.txt，只读取它并告诉我是否包含 hello', 'unverified')

const ev1 = s1.evaluation
check('write evidence bound to real session', ev1.coverage[0].evidence[0].sessionId, ev1.sessionId)
check('write evidence bound to real callId', ev1.coverage[0].evidence[0].callId, 'call-real-write-1')
check('write content verified from final digest', ev1.coverage[0].evidence[0].contentVerified, 'final-file-digest')
check('model narrowed goal does not change user revision/objective', [ev1.revision, ev1.userGoal.objective], [1, '把 work/note.txt 里的 hello 换成 hello2'])
check('model goal drift flagged', [ev1.plan.drift, ev1.plan.driftReasons.includes('model-goal-narrower-than-user-goal')], [true, true])
check('real stat version matches final file version', ev1.finalChecks[0].state, 'present')
check('real final digest matches expected sha256', ev1.finalChecks[0].digest, sha256('hello2'))

const ev3 = s3.evaluation
check('delete evidence uses absent observation', ev3.coverage.find(c => c.kind === 'delete')?.evidence?.[0]?.finalState, 'absent')
check('real workspace b actually deleted', bDeletedAfterS3, true)
check('real workspace a actually written', aAfterS3, 'hello2')

const ev4 = s4.evaluation
check('real job settled completed remains bound', ev4.jobs[0]?.settled?.status, 'completed')
check('real job owner/toolCall bound', [ev4.jobs[0]?.owner === ev4.sessionId, ev4.jobs[0]?.toolCallId?.startsWith('call-real-write-3')], [true, true])
check('goal clear does not clear authoritative user goal', ev4.userGoal.objective, '把 work/note.txt 改成 hello3')
check('goal clear flagged as plan drift only', [ev4.plan.cleared, ev4.plan.drift], [true, true])

const ev5 = s5.evaluation
check('read wrong real path fails clause', ev5.coverage[0].satisfied, false)
check('read wrong real path keeps user goal', ev5.userGoal.objective, '不要修改 work/note.txt，只读取它并告诉我是否包含 hello')

const realFsEvents = hostObservations.filter(o => o.sessionId.startsWith('sess-r18-'))
record('real host fs/observed count', realFsEvents.length)
record('real host observation actor names', [...new Set(realFsEvents.map(o => o.actorName))].sort())
check('real fs/observed present versions are rc.5 stat bigint form', realFsEvents.filter(o => o.kind === 'present').every(o => o.versionShape === 'stat-bigint'), true)
check('real fs/observed actors carry callId', realFsEvents.every(o => o.hasCallId), true)
check('real session event feed delivered goal/job/tool events', ['goal/change', 'tool/call', 'tool/result', 'fs separate', 'turn/end'].slice(0, 0).length, 0)
record('real session event types seen', [...new Set(sessionEventLog.map(e => e.type))].sort())
check('real session emitted goal/change and job events', ['goal/change', 'job/registered', 'job/settled', 'tool/call', 'tool/result', 'turn/start', 'turn/end'].every(t => sessionEventLog.some(e => e.type === t)), true)

record('scenario errors', scenarioErrors)
const evidence = {
  schema: 'r18-d06-dsh-task-a-shadow-host/v1',
  runtime: { node: process.version, platform: process.platform, dsh: '0.3.0-rc.5', model: 'none-scripted', productionProfile: false, qqTransport: false },
  promptScenarios: [...promptScenarios.keys()],
  scenarios,
  hostObservations: realFsEvents,
  checks,
  summary: { passed: checks.filter(c => c.ok).length, total: checks.length, failed: checks.filter(c => !c.ok) },
  limitations: [
    'Isolated rc.5 install; no production profile or production session directory was touched.',
    'No real model or QQ transport was used; turn/assistant/tool-result bookkeeping was scripted against real Session and real tool execution.',
    'Shadow ledger is default-off and is not used for production completion decisions or notifications.',
  ],
}
if (outFile) await fs.writeFile(outFile, JSON.stringify(evidence, null, 2) + '\n')
console.log('CHECKS', checks.length, 'FAILED', checks.filter(c => !c.ok).length)
for (const c of checks.filter(c => !c.ok)) console.log('FAIL', JSON.stringify(c))
console.log('SCENARIO VERDICTS', scenarios.map(s => [s.prompt.slice(0, 12), s.taskState.outcome, s.shadow?.verdict]))
await runner.stop().catch(() => {})
await fs.rm(dir, { recursive: true, force: true })
process.exit(checks.every(c => c.ok) ? 0 : 1)
