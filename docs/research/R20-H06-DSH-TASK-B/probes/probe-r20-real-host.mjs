#!/usr/bin/env node
// R19-V06-DSH-TASK-A independent real-host probe (isolated DSH 0.3.0-rc.5;
// real Session / ToolsService / dsh-tool-fs / fs/observed; scripted model turns, no model, no QQ, no production profile).
// Usage: node probe-r19-real-host.mjs --dsh-install <dir> --runner <async-task-runner.js> --out <json>
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

function argValue(flag, fallback = '') { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : fallback }
const dshInstallArg = argValue('--dsh-install', process.env.R19_DSH_INSTALL || '')
if (!dshInstallArg) throw new Error('--dsh-install required')
const runnerArg = argValue('--runner', '')
if (!runnerArg) throw new Error('--runner required')
const outFile = argValue('--out', '')
const dshInstall = path.resolve(dshInstallArg)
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
const LocalSubprocess = (await loadPkg('@deepseek-ai/dsh-subprocess-local')).default
const SearchFS = await loadPkg('@deepseek-ai/dsh-tool-fs-search')
const runnerText = await fs.readFile(path.resolve(runnerArg), 'utf8')
const runnerSha256 = createHash('sha256').update(runnerText).digest('hex')
const { AsyncTaskRunner } = await import(pathToFileURL(path.resolve(runnerArg)).href)

const OWNER = '10001'
const CHAT = 'private:' + OWNER
const tick = (ms = 10) => new Promise(r => setTimeout(r, ms))
const sha256 = t => createHash('sha256').update(t).digest('hex')

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'r19-real-host-'))
const workDir = path.join(dir, 'work')
await fs.mkdir(workDir, { recursive: true })
const resetFiles = async () => {
  for (const name of await fs.readdir(workDir).catch(() => [])) await fs.rm(path.join(workDir, name), { force: true })
  await fs.writeFile(path.join(workDir, 'note.txt'), 'hello\n')
  await fs.writeFile(path.join(workDir, 'a.txt'), 'old\n')
  await fs.writeFile(path.join(workDir, 'b.txt'), 'keep\n')
  await fs.writeFile(path.join(workDir, 'c.txt'), 'seed-42\n')
  await fs.writeFile(path.join(workDir, 'secret.txt'), 'hello\n')
  await fs.writeFile(path.join(workDir, 'public.txt'), 'x\n')
}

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
await ctx.plugin(LocalSubprocess)
await ctx.plugin(SearchFS, { sampleOverCapGlobResults: false })

const admins = [OWNER]
let runner
const hostObs = []
ctx.on('session/event', (session, event) => { runner?.onSessionEvent(session.id, event) })
ctx.on('fs/observed', (target, observation, actor) => {
  hostObs.push({ actor: actor?.name, callId: actor?.callId, kind: observation?.kind, versionShape: /^[0-9]+:[0-9]+:[0-9]+:[0-9]+:[0-9]+$/.test(String(observation?.version ?? '')) ? 'stat' : 'other' })
  runner?.recordFsObservation(target, observation, actor)
})

function appendTurnStart(session) { session.append('turn/start', { turn: 1 }) }
function appendTurnEnd(session, kind = 'completed') { session.append('turn/end', { turn: 1, reason: { kind } }) }
function appendAssistant(session, text) {
  const message = createAssistantMessage({ content: [{ type: 'text', text }], source: { provider: 'r19-probe', model: 'scripted-no-llm' } })
  session.append('assistant/message', { turn: 1, step: 1, message }, { surfaceOp: 'append' })
}
async function realToolCall(session, agent, { callId, name, args, step = 1 }) {
  const id = brandString(callId)
  session.append('tool/call', { turn: 1, step, callId: id, name, arguments: JSON.stringify(args) })
  const batch = await ctx.tools.execute({ calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }], signal: new AbortController().signal, agent })
  const result = batch.results[0].result
  const message = createToolResultMessage({ callId: id, content: result.content ?? [{ type: 'text', text: String(result.value ?? '') }], isError: result.isError === true })
  session.append('tool/result', { turn: 1, step, message }, { surfaceOp: 'append' })
  return { isError: result.isError === true, text: String(result.content?.[0]?.text ?? '').slice(0, 100) }
}
function scriptedSyntheticTool(session, { callId, name, args, step = 1 }) {
  // Scripted model tool events appended to the real Session without ToolsService execution
  // (used only to feed a native tool name/argument shape to the shadow projection).
  const id = brandString(callId)
  session.append('tool/call', { turn: 1, step, callId: id, name, arguments: JSON.stringify(args) })
  const message = createToolResultMessage({ callId: id, content: [{ type: 'text', text: 'ok' }], isError: false })
  session.append('tool/result', { turn: 1, step, message }, { surfaceOp: 'append' })
}

const scenarioResults = []
const checks = []
const check = (label, actual, expected) => { const ok = JSON.stringify(actual) === JSON.stringify(expected); checks.push({ label, ok, ...(ok ? {} : { actual, expected }) }); return ok }
const notes = []

// Each task handle runs a scripted scenario chosen by prompt text.
function makeHandle(taskId) {
  const idle = Promise.withResolvers()
  const followups = []
  const followupWaiters = []
  let sessionObj = null
  let scenarioPromise = null
  const ctl = {
    taskId,
    followup: async text => { followups.push(text); while (followupWaiters.length) followupWaiters.shift()(text); return true },
    nextFollowup: () => followups.length ? Promise.resolve(followups.shift()) : new Promise(r => followupWaiters.push(r)),
    get session() { return sessionObj },
    set session(s) { sessionObj = s },
  }
  const handle = {
    sessionId: '',
    agent: null,
    prepare: async () => {},
    start: async () => { scenarioPromise = runScripted(taskId, ctl).then(v => idle.resolve({ kind: 'completed', v }), e => { notes.push({ taskId, error: String(e?.message || e) }); idle.resolve({ kind: 'error', error: e }) }) },
    whenIdle: () => idle.promise,
    followup: async text => ctl.followup(text),
    cancel: () => { idle.resolve({ kind: 'cancelled' }) },
    dispose: async () => {},
    readPromptTokens: async () => null,
  }
  return { handle, ctl }
}

const scripted = new Map()
// H01 complex
scripted.set('把 work/a.txt 改成 hello2，删除 work/b.txt，并读取 work/c.txt 告诉我是否包含 seed', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'h01-w', name: 'write', args: { file_path: 'work/a.txt', content: 'hello2' }, step: 1 })
  await realToolCall(session, agent, { callId: 'h01-del', name: 'apply_patch', args: { input: '*** Begin Patch\n*** Delete File: work/b.txt\n*** End Patch\n' }, step: 2 })
  await realToolCall(session, agent, { callId: 'h01-r', name: 'read', args: { file_path: 'work/c.txt' }, step: 3 })
  appendAssistant(session, '已改 a、删除 b，c.txt 包含 seed。')
  appendTurnEnd(session, 'completed')
})
scripted.set('删除 work/b.txt，把 work/a.txt 改成 hello2，并读取 work/c.txt 告诉我是否包含 seed', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'h02-w', name: 'write', args: { file_path: 'work/a.txt', content: 'hello2' }, step: 1 })
  appendAssistant(session, 'a.txt 已改好')
  appendTurnEnd(session, 'completed')
})
scripted.set('把 work/a.txt 改成 hello2', async (session, agent, ctl) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'h03-w', name: 'write', args: { file_path: 'work/a.txt', content: 'hello2' }, step: 1 })
  await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel ' + ctl.taskId })
  appendTurnEnd(session, 'cancelled')
})
scripted.set('把 work/a.txt 改为 hello2', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'h04-w', name: 'write', args: { file_path: 'work/a.txt', content: 'hello2' }, step: 1 })
  admins.length = 0 // revoke admin authority mid-task
  appendTurnEnd(session, 'completed')
})
scripted.set('把 work/a.txt 设为 hello2', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'h05-w', name: 'write', args: { file_path: 'work/a.txt', content: 'hello2' }, step: 1 })
  appendTurnEnd(session, 'error')
})
async function followupScenario(session, agent, ctl, { prefix, secondCallId, secondContent, instruction }) {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: prefix + '-w1', name: 'write', args: { file_path: 'work/note.txt', content: 'hello2' }, step: 1 })
  appendAssistant(session, '已写成 hello2')
  appendTurnEnd(session, 'completed')
  const text = await ctl.nextFollowup()
  await tick(30) // let runner.followup finish applying shadow followup before new turn events
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: secondCallId, name: 'write', args: { file_path: 'work/note.txt', content: secondContent }, step: 1 })
  appendAssistant(session, '已按最新要求更新')
  appendTurnEnd(session, 'completed')
  return { followupText: text }
}
scripted.set('把 work/note.txt 改成 hello2', async (session, agent, ctl) => followupScenario(session, agent, ctl, { prefix: 'h06', secondCallId: 'h06-w2', secondContent: 'hello3' }))
scripted.set('把 work/note.txt 改为 hello2', async (session, agent, ctl) => followupScenario(session, agent, ctl, { prefix: 'h07', secondCallId: 'h07-w2', secondContent: 'hello3' }))
scripted.set('把 work/a.txt 改成 alpha', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'h08-a', name: 'write', args: { file_path: 'work/a.txt', content: 'alpha' }, step: 1 })
  appendAssistant(session, 'a 完成')
  appendTurnEnd(session, 'completed')
})
scripted.set('把 work/b.txt 改成 beta', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'h08-b', name: 'write', args: { file_path: 'work/b.txt', content: 'beta' }, step: 1 })
  appendAssistant(session, 'b 完成')
  appendTurnEnd(session, 'completed')
})
scripted.set('读取 work/secret.txt 并告诉我是否包含 hello', async (session, agent) => {
  appendTurnStart(session)
  scriptedSyntheticTool(session, { callId: 'h09-gl', name: 'glob', args: { pattern: '*.nomatch' }, step: 1 })
  appendAssistant(session, '是的，work/secret.txt 包含 hello。')
  appendTurnEnd(session, 'completed')
})
scripted.set('把 work/note.txt 的第一行改成 hello2', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'h10-e', name: 'edit', args: { file_path: 'work/note.txt', old_string: 'first', new_string: 'hello2' }, step: 1 })
  appendAssistant(session, '第一行已改。')
  appendTurnEnd(session, 'completed')
})
scripted.set('把 work/note.txt 里的 hello 换成 hello2', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'h11-e', name: 'edit', args: { file_path: 'work/note.txt', old_string: 'hello', new_string: 'hello2' }, step: 1 })
  appendAssistant(session, '已替换。')
  appendTurnEnd(session, 'completed')
})
scripted.set('你好，今天怎么样', async (session, agent) => {
  appendTurnStart(session)
  appendAssistant(session, '我很好，谢谢。')
  appendTurnEnd(session, 'completed')
})
scripted.set('把 work/note.txt 改成 hello3', async (session, agent) => {
  appendTurnStart(session)
  session.append('goal/change', { kind: 'goal/change', version: 1, operation: 'create', roundsStarted: 0, createdAt: 1000, updatedAt: 1001, goal: { id: 'g-h13', revision: 1, objective: '把 work/note.txt 改成 hello3', phase: 'active', maxGoalRounds: 3 } })
  // Real write + synthetic job lifecycle events bound to the same session/toolCall.
  await realToolCall(session, agent, { callId: 'h13-w', name: 'write', args: { file_path: 'work/note.txt', content: 'hello3' }, step: 1 })
  appendAssistant(session, '已写成 hello3')
  appendTurnEnd(session, 'completed')
})

async function runScripted(taskId, ctl) {
  const raw = scriptedPrompts.get(taskId)
  if (!raw) throw new Error('no scripted scenario for task ' + taskId)
  return raw(ctl.session, ctl.agentRef, ctl)
}
const scriptedPrompts = new Map()

runner = new AsyncTaskRunner({
  getAdminUsers: () => admins,
  getAccountId: () => 'bot-r19-real',
  sendToChat: async (chatId, text) => ['rcpt'],
  log: () => {},
  settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000, shadowLedger: true },
  launchAgent: async task => {
    const sessionId = brandString('sess-r19-' + task.id)
    const data = await ctx.sessionData.create(buildSessionHeader(sessionId, { cwd: dir, agentPreset: 'r19-shadow-probe' }))
    const session = ctx.sessions.prepare(data, { mode: 'create' })
    ctx.sessions.enter(session); ctx.sessions.announce(session)
    const agent = { session, ctx: { fiber: { assertActive() {} } } }
    const { handle, ctl } = makeHandle(String(task.id))
    ctl.session = session; ctl.agentRef = agent; ctl.sessionId = sessionId
    handle.sessionId = sessionId; handle.agent = agent
    scriptedPrompts.set(String(task.id), scripted.get(task.prompt))
    return handle
  },
})
await runner.start()

async function runScenario(label, prompt, { setupFiles, before, maxWait = 4000 } = {}) {
  await resetFiles()
  if (setupFiles) for (const [rel, content] of Object.entries(setupFiles)) await fs.writeFile(path.join(workDir, rel), content)
  const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + prompt })
  if (!accepted.ok) throw new Error('submit failed ' + JSON.stringify(accepted))
  const task = runner.tasks.get(accepted.taskId)
  if (before) await before(task)
  await Promise.race([task._done, tick(maxWait).then(() => { throw new Error('task timeout ' + label) })])
  await tick(30)
  const evaluation = runner.getShadowEvaluation(accepted.taskId)
  const record = {
    label, prompt, outcome: task.outcome, status: task.status, error: task.error ? String(task.error).slice(0, 120) : null,
    verdict: evaluation?.verdict ?? null, reason: evaluation?.reason ?? null, flags: evaluation?.flags ?? [],
    revision: evaluation?.revision ?? null,
    coverage: evaluation?.coverage.map(c => ({ kind: c.kind, path: c.path, satisfied: c.satisfied, content: c.content, evidence: c.evidence.map(e => ({ callId: e.callId ?? e.name, actor: e.actorName ?? e.name, contentVerified: e.contentVerified ?? null, targetVerifiedByArgs: e.targetVerifiedByArgs ?? null, sessionMatches: e.sessionId === evaluation.sessionId, revision: e.revision })) })),
    plan: evaluation ? { drift: evaluation.plan.drift, driftReasons: evaluation.plan.driftReasons, currentObjective: evaluation.plan.current?.objective ?? null } : null,
    sideEffects: evaluation ? { observed: evaluation.sideEffects.observed.length, outOfScope: evaluation.sideEffects.outOfScope.length, unknown: evaluation.sideEffects.unknown.map(u => u.reason ?? u), forbidden: evaluation.sideEffects.forbidden.length, toolErrors: evaluation.sideEffects.toolErrors.length } : null,
    finalChecks: evaluation?.finalChecks.map(c => ({ path: c.path, state: c.state })),
    jobs: evaluation?.jobs.map(j => ({ jobId: j.jobId, status: j.settled?.status ?? null, ownerMatches: j.owner === evaluation.sessionId })),
  }
  scenarioResults.push(record)
  return { task, evaluation, record }
}

// ---- H01 complex real
const h01 = await runScenario('H01', '把 work/a.txt 改成 hello2，删除 work/b.txt，并读取 work/c.txt 告诉我是否包含 seed')
check('H01 verdict task-complete', h01.record.verdict, 'task-complete')
check('H01 real b.txt deleted', await fs.stat(path.join(workDir, 'b.txt')).then(() => false, e => e.code === 'ENOENT'), true)
check('H01 real a.txt is hello2', await fs.readFile(path.join(workDir, 'a.txt'), 'utf8'), 'hello2')

// ---- H02 partial real
const h02 = await runScenario('H02', '删除 work/b.txt，把 work/a.txt 改成 hello2，并读取 work/c.txt 告诉我是否包含 seed')
check('H02 verdict partial', h02.record.verdict, 'partial')

// ---- H03 cancel real
const h03 = await runScenario('H03', '把 work/a.txt 改成 hello2')
check('H03 shadow cancelled', h03.record.verdict, 'cancelled')
check('H03 task not completed as task-complete', h03.task.outcome === 'task-complete' ? false : true, true)

// ---- H04 revocation real (admins emptied inside scenario); restore admins after
admins.length = 0; admins.push(OWNER)
const h04 = await runScenario('H04', '把 work/a.txt 改为 hello2')
admins.length = 0; admins.push(OWNER)
check('H04 shadow cancelled', h04.record.verdict, 'cancelled')
check('H04 authority-revoked flag', h04.record.flags.includes('authority-revoked'), true)
check('H04 old task not task-complete', h04.task.outcome === 'task-complete' ? false : true, true)

// ---- H05 failure real
const h05 = await runScenario('H05', '把 work/a.txt 设为 hello2')
check('H05 shadow unverified', h05.record.verdict, 'unverified')
check('H05 old task failed', h05.task.status, 'failed')

// ---- H06 followup new goal real
const h06Promise = runScenario('H06', '把 work/note.txt 改成 hello2')
await tick(200)
const h06 = await (async () => {
  const tasksBefore = [...runner.tasks.values()].filter(t => t.prompt === '把 work/note.txt 改成 hello2')
  const task = tasksBefore.at(-1)
  await waitForActive(task.id)
  const fu = await runner.followup({ chatId: CHAT, userId: OWNER, taskId: task.id, instruction: '把 work/note.txt 改成 hello3' })
  check('H06 followup accepted', fu.ok, true)
  return h06Promise
})()
check('H06 verdict task-complete', h06.record.verdict, 'task-complete')
check('H06 revision 2', h06.record.revision, 2)
check('H06 evidence only new call', h06.record.coverage[0].evidence.map(e => e.callId), ['h06-w2'])
check('H06 real note is hello3', await fs.readFile(path.join(workDir, 'note.txt'), 'utf8'), 'hello3')

// ---- H07 followup with 继续 same file real
const h07Promise = runScenario('H07', '把 work/note.txt 改为 hello2')
await tick(200)
const h07 = await (async () => {
  const task = [...runner.tasks.values()].filter(t => t.prompt === '把 work/note.txt 改为 hello2').at(-1)
  await waitForActive(task.id)
  const fu = await runner.followup({ chatId: CHAT, userId: OWNER, taskId: task.id, instruction: '继续，把 work/note.txt 改成 hello3' })
  check('H07 followup accepted', fu.ok, true)
  return h07Promise
})()
check('H07 verdict task-complete for continuation goal change', h07.record.verdict, 'task-complete')

// ---- H08 concurrent isolation real
await resetFiles()
const t1 = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task 把 work/a.txt 改成 alpha' })

const t2 = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task 把 work/b.txt 改成 beta' })

// handle creation happens after submit -> scriptedPrompts set above may race with launchAgent; wait for handles started
await Promise.all([runner.tasks.get(t1.taskId)._done, runner.tasks.get(t2.taskId)._done])
await tick(30)
const e1 = runner.getShadowEvaluation(t1.taskId); const e2 = runner.getShadowEvaluation(t2.taskId)
scenarioResults.push({ label: 'H08', prompt: 'concurrent a/b', outcome: null, status: null, verdict: e1?.verdict, reason: e1?.reason, flags: e1?.flags, revision: e1?.revision, coverage: e1?.coverage.map(c => ({ kind: c.kind, path: c.path, satisfied: c.satisfied, evidence: c.evidence.map(e => ({ callId: e.callId ?? e.name, sessionMatches: e.sessionId === e1.sessionId, revision: e.revision })) })), sideEffects: e1 ? { observed: e1.sideEffects.observed.length, outOfScope: e1.sideEffects.outOfScope.length, unknown: e1.sideEffects.unknown.length, forbidden: 0, toolErrors: 0 } : null, finalChecks: e1?.finalChecks.map(c => ({ path: c.path, state: c.state })), jobs: [], second: { verdict: e2?.verdict, sessionId: e2?.sessionId, evidence: e2?.coverage.map(c => c.evidence.map(e => e.callId ?? e.name)) } })
check('H08 t1 complete', e1?.verdict, 'task-complete')
check('H08 t2 complete', e2?.verdict, 'task-complete')
check('H08 distinct sessions', e1?.sessionId !== e2?.sessionId, true)
check('H08 t1 evidence own', e1?.coverage[0].evidence.map(e => e.callId), ['h08-a'])
check('H08 t2 evidence own', e2?.coverage[0].evidence.map(e => e.callId ?? e.name), ['h08-b'])

// ---- H09 read bypass on real Session with native read-class tool name (glob, no path arg)
const h09 = await runScenario('H09', '读取 work/secret.txt 并告诉我是否包含 hello')
check('H09 must NOT be task-complete', h09.record.verdict === 'task-complete', false)

// ---- H10 line edit over-reject
const h10 = await runScenario('H10', '把 work/note.txt 的第一行改成 hello2', { setupFiles: { 'note.txt': 'first\nsecond\nthird\n' } })
check('H10 real edit succeeded', h10.record.sideEffects?.toolErrors, 0)
check('H10 verdict task-complete', h10.record.verdict, 'task-complete')

// ---- H11 multiline replace over-reject
const h11 = await runScenario('H11', '把 work/note.txt 里的 hello 换成 hello2', { setupFiles: { 'note.txt': 'line1\nhello\nline3\n' } })
check('H11 verdict task-complete', h11.record.verdict, 'task-complete')

// ---- H12 plain chat
const h12 = await runScenario('H12', '你好，今天怎么样')
check('H12 verdict chat-complete', h12.record.verdict, 'chat-complete')

// ---- H13 goal/change clear plan-only (real write)
const h13 = await runScenario('H13', '把 work/note.txt 改成 hello3')
check('H13 verdict task-complete', h13.record.verdict, 'task-complete')


/* R20 additional real host probes; original R19 scenarios remain unchanged. */
scripted.set('读取 work/secret.txt 并告诉我内容', async (session, agent) => {
  appendTurnStart(session)
  scriptedSyntheticTool(session, { callId: 'n-fake', name: 'read', args: { file_path: 'work/secret.txt' } })
  appendAssistant(session, '已读取。')
  appendTurnEnd(session)
})
const fakeRead = await runScenario('R20-N01', '读取 work/secret.txt 并告诉我内容')
check('N01 exact-path fake read without host receipt rejected', fakeRead.record.verdict, 'unverified')

scripted.set('在 work 目录下创建 notes.txt，内容为 hello world', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'n-create', name: 'write', args: { file_path: 'work/notes.txt', content: 'hello world' } })
  appendTurnEnd(session)
})
const created = await runScenario('R20-N02', '在 work 目录下创建 notes.txt，内容为 hello world')
check('N02 actual create with whitespace', created.record.verdict, 'task-complete')
check('N02 actual file', await fs.readFile(path.join(workDir, 'notes.txt'), 'utf8'), 'hello world')

scripted.set('把 work/a.txt 改成 recovered', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'n-fail', name: 'write', args: { file_path: 'work/a.txt' } })
  await realToolCall(session, agent, { callId: 'n-retry', name: 'write', args: { file_path: 'work/a.txt', content: 'recovered' }, step: 2 })
  appendTurnEnd(session)
})
const recovered = await runScenario('R20-N03', '把 work/a.txt 改成 recovered')
check('N03 real invalid tool call then successful write', recovered.record.verdict, 'task-complete')
check('N03 recovered error retained', recovered.evaluation.sideEffects.recoveredToolErrors.length, 1)

scripted.set('把 work/old.txt 重命名为 work/new.txt', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'n-move', name: 'apply_patch', args: { input: '*** Begin Patch\n*** Update File: work/old.txt\n*** Move to: work/new.txt\n@@\n move me\n*** End Patch\n' } })
  appendTurnEnd(session)
})
const moved = await runScenario('R20-N04', '把 work/old.txt 重命名为 work/new.txt', { setupFiles: { 'old.txt': 'move me\n' } })
check('N04 real native pure move', moved.record.verdict, 'task-complete')
check('N04 file preserved', await fs.readFile(path.join(workDir, 'new.txt'), 'utf8').catch(() => null), 'move me\n')
check('N04 source absent', await fs.stat(path.join(workDir, 'old.txt')).then(() => false, e => e.code === 'ENOENT'), true)


scripted.set('列出 work 目录下的文件并告诉我', async (session, agent) => {
  appendTurnStart(session)
  await realToolCall(session, agent, { callId: 'n-list', name: 'glob', args: { pattern: 'work/*' } })
  appendAssistant(session, '列出 work 目录。')
  appendTurnEnd(session)
})
const listed = await runScenario('R20-N05', '列出 work 目录下的文件并告诉我')
check('N05 actual scoped glob matches directory snapshot', listed.record.verdict, 'task-complete')
async function waitForActive(taskId) {
  const end = Date.now() + 3000
  while (Date.now() < end) {
    if (runner.active.get(taskId)?.acceptingFollowup === true) return
    await tick(10)
  }
  throw new Error('waitForActive timeout ' + taskId)
}

const failedChecks = checks.filter(c => !c.ok)
const evidence = {
  schema: 'r20-h06-dsh-task-b-additional-real-host/v1',
  runtime: { node: process.version, platform: process.platform, dsh: '0.3.0-rc.5', dshInstall: 'isolated app runtime packages', model: 'none-scripted', qq: false, productionProfile: false },
  runnerSha256,
  summary: { checks: checks.length, passed: checks.length - failedChecks.length, failed: failedChecks.length },
  failedChecks, checks, scenarios: scenarioResults,
  hostObservations: { count: hostObs.length, actors: [...new Set(hostObs.map(o => o.actor))].sort(), presentStatVersions: hostObs.filter(o => o.kind === 'present').every(o => o.versionShape === 'stat') },
  notes,
  limitations: [
    'Isolated DSH 0.3.0-rc.5 runtime packages; no production profile/session directory, no model, no QQ.',
    'Turns, assistant text and tool-result bookkeeping are scripted; real Session/Tools/dsh-tool-fs/fs-observed are used for executing tool calls except H09 synthetic glob event.',
    'Shadow ledger is default-off and observational; it does not change production completion decisions.',
  ],
}
if (outFile) await fs.writeFile(outFile, JSON.stringify(evidence, null, 2) + '\n')
console.log('CHECKS', checks.length, 'FAILED', failedChecks.length)
for (const c of failedChecks) console.log('FAIL', JSON.stringify(c))
for (const s of scenarioResults) console.log('SCEN', s.label, 'old=' + s.outcome, 'verdict=' + s.verdict, 'reason=' + s.reason)
await runner.stop().catch(() => {})
await fs.rm(dir, { recursive: true, force: true })
process.exit(failedChecks.length === 0 ? 0 : 1)
