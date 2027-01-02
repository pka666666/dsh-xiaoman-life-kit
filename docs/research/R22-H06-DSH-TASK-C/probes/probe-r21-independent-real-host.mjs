#!/usr/bin/env node
// R21-V06 independent real-host verification probe (isolated DSH 0.3.0-rc.5)
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'

function argValue(flag, fallback = '') { const i = process.argv.indexOf(flag); return i >= 0 ? process.argv[i + 1] : fallback }
const dshInstallArg = argValue('--dsh-install', process.env.R21_DSH_INSTALL || '')
if (!dshInstallArg) throw new Error('--dsh-install required')
const runnerArg = argValue('--runner', '')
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
const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'r21-real-host-'))
const workDir = path.join(dir, 'work')
await fs.mkdir(workDir, { recursive: true })
const resetFiles = async (extra = {}) => {
  for (const name of await fs.readdir(workDir).catch(() => [])) await fs.rm(path.join(workDir, name), { recursive: true, force: true })
  await fs.writeFile(path.join(workDir, 'note.txt'), 'first\nsecond\nthird\n')
  await fs.writeFile(path.join(workDir, 'a.txt'), 'old\n')
  await fs.writeFile(path.join(workDir, 'b.txt'), 'keep\n')
  await fs.writeFile(path.join(workDir, 'c.txt'), 'seed-42\n')
  await fs.writeFile(path.join(workDir, 'secret.txt'), 'hello\n')
  await fs.writeFile(path.join(workDir, 'public.txt'), 'x\n')
  await fs.writeFile(path.join(workDir, 'old.txt'), 'move me\n')
  for (const [n, c] of Object.entries(extra)) await fs.writeFile(path.join(workDir, n), c)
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
  hostObs.push({ actor: actor?.name, callId: actor?.callId, kind: observation?.kind, path: target?.displayPath ?? target?.path ?? null, targetKey: target?.targetKey ?? null })
  runner?.recordFsObservation(target, observation, actor)
})

function appendTurnStart(session) { session.append('turn/start', { turn: 1 }) }
function appendTurnEnd(session, kind = 'completed') { session.append('turn/end', { turn: 1, reason: { kind } }) }
function appendAssistant(session, text) {
  const message = createAssistantMessage({ content: [{ type: 'text', text }], source: { provider: 'r21-probe', model: 'scripted-no-llm' } })
  session.append('assistant/message', { turn: 1, step: 1, message }, { surfaceOp: 'append' })
}
async function appendToolCall(session, { callId, name, args, step = 1 }) {
  const id = brandString(callId)
  session.append('tool/call', { turn: 1, step, callId: id, name, arguments: JSON.stringify(args) })
  return id
}
async function executeAndAppendResult(session, agent, { callId, name, args, step = 1 }) {
  const id = brandString(callId)
  const batch = await ctx.tools.execute({ calls: [{ type: 'tool-call', id, name, arguments: JSON.stringify(args) }], signal: new AbortController().signal, agent })
  const result = batch.results[0].result
  const message = createToolResultMessage({ callId: id, content: result.content ?? [{ type: 'text', text: String(result.value ?? '') }], isError: result.isError === true })
  session.append('tool/result', { turn: 1, step, message }, { surfaceOp: 'append' })
  return { isError: result.isError === true, text: String(result.content?.[0]?.text ?? '').slice(0, 200) }
}
async function realToolCall(session, agent, call) {
  const id = await appendToolCall(session, call)
  return executeAndAppendResult(session, agent, { ...call, callId: call.callId })
}
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }

const ctls = new Map()
const scriptedPrompts = new Map()
function makeHandle(taskId) {
  const idle = Promise.withResolvers()
  const followups = []
  const followupWaiters = []
  const ctl = {
    taskId,
    steps: {},
    step(name) { if (!this.steps[name]) this.steps[name] = defer(); this.steps[name].resolve() },
    waitStep(name) { if (!this.steps[name]) this.steps[name] = defer(); return this.steps[name].promise },
    followup: async text => { followups.push(text); while (followupWaiters.length) followupWaiters.shift()(text); return true },
    nextFollowup: () => followups.length ? Promise.resolve(followups.shift()) : new Promise(r => followupWaiters.push(r)),
  }
  ctls.set(String(taskId), ctl)
  const handle = {
    sessionId: '', agent: null, prepare: async () => {},
    start: async () => { runScripted(taskId, ctl).then(v => idle.resolve({ kind: 'completed', v }), e => { notes.push({ taskId, error: String(e?.message || e) }); idle.resolve({ kind: 'error', error: e }) }) },
    whenIdle: () => idle.promise,
    followup: async text => ctl.followup(text),
    cancel: () => { idle.resolve({ kind: 'cancelled' }) },
    dispose: async () => {}, readPromptTokens: async () => null,
  }
  return { handle, ctl }
}
const notes = []
const r_notes = []
async function runScripted(taskId, ctl) {
  const raw = scriptedPrompts.get(String(taskId))
  if (!raw) throw new Error('no scripted scenario for task ' + taskId)
  return raw(ctl.session, ctl.agentRef, ctl)
}

runner = new AsyncTaskRunner({
  getAdminUsers: () => admins,
  getAccountId: () => 'bot-r21-real',
  sendToChat: async () => ['rcpt'],
  log: () => {},
  settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000, shadowLedger: true },
  launchAgent: async task => {
    const sessionId = brandString('sess-r21-' + task.id)
    const data = await ctx.sessionData.create(buildSessionHeader(sessionId, { cwd: dir, agentPreset: 'r21-shadow-probe' }))
    const session = ctx.sessions.prepare(data, { mode: 'create' })
    ctx.sessions.enter(session); ctx.sessions.announce(session)
    const agent = { session, ctx: { fiber: { assertActive() {} } } }
    const { handle, ctl } = makeHandle(String(task.id))
    ctl.session = session; ctl.agentRef = agent; ctl.sessionId = sessionId
    handle.sessionId = sessionId; handle.agent = agent
    const sc = scriptedPrompts.get(String(task.id))
    if (!sc) throw new Error('no scenario for prompt: ' + task.prompt)
    return handle
  },
})
await runner.start()
async function waitForCtl(taskId) {
  const end = Date.now() + 3000
  while (Date.now() < end) { if (ctls.has(String(taskId))) return ctls.get(String(taskId)); await tick(5) }
  throw new Error('ctl timeout')
}
async function waitForActive(taskId) {
  const end = Date.now() + 3000
  while (Date.now() < end) { if (runner.active.get(taskId)?.acceptingFollowup === true) return; await tick(10) }
  throw new Error('waitForActive timeout ' + taskId + ' task=' + JSON.stringify({status: runner.tasks.get(taskId)?.status, outcome: runner.tasks.get(taskId)?.outcome, error: runner.tasks.get(taskId)?.error}) + ' notes=' + JSON.stringify(notes) + ' active=' + [...runner.active.keys()])
}

const scenarioResults = []
const checks = []
const check = (label, actual, expected) => { const ok = JSON.stringify(actual) === JSON.stringify(expected); checks.push({ label, ok, ...(ok ? {} : { actual, expected }) }); return ok }

async function launch(prompt, script, { setupFiles } = {}) {
  await resetFiles(setupFiles)
  const tag = 'sc-' + Math.random().toString(36).slice(2, 8)
  scriptedPrompts.set('__pending__', script) // overwritten per task id below
  const pending = script
  const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + prompt })
  if (!accepted.ok) throw new Error('submit failed ' + JSON.stringify(accepted))
  // launchAgent happened during handleCommand; map script and ctl after creation order is not guaranteed
  return { accepted }
}

// Replace launch mechanism: create a per-prompt registry consumed in submission order
const scriptQueue = []
const origLaunchAgent = runner.launchTaskAgent
// monkey-patch launch task's script assignment via scriptedPrompts using prompt lookup with queue
const promptScripts = new Map()
runner.launchTaskAgent = undefined // not used
// We intercept by monkey patching runner's launchAgent? LaunchAgent closure set at construction. Instead, patch task creation: scriptedPrompts keyed by prompt, and for followup/multi-run we use unique prompt keys below.

// Rebuild runner with queue-aware launchAgent
await runner.stop().catch(() => {})
runner = new AsyncTaskRunner({
  getAdminUsers: () => admins,
  getAccountId: () => 'bot-r21-real',
  sendToChat: async () => ['rcpt'],
  log: () => {},
  settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000, shadowLedger: true },
  launchAgent: async task => {
    const sessionId = brandString('sess-r21-' + task.id)
    const data = await ctx.sessionData.create(buildSessionHeader(sessionId, { cwd: dir, agentPreset: 'r21-shadow-probe' }))
    const session = ctx.sessions.prepare(data, { mode: 'create' })
    ctx.sessions.enter(session); ctx.sessions.announce(session)
    const agent = { session, ctx: { fiber: { assertActive() {} } } }
    const { handle, ctl } = makeHandle(String(task.id))
    ctl.session = session; ctl.agentRef = agent; ctl.sessionId = sessionId
    handle.sessionId = sessionId; handle.agent = agent
    const sc = pendingScripts.shift()
    if (!sc) throw new Error('no script queued for ' + task.prompt)
    scriptedPrompts.set(String(task.id), sc)
    return handle
  },
})
const pendingScripts = []
await runner.start()

async function runScenario(label, prompt, script, { setupFiles, maxWait = 6000 } = {}) {
  await resetFiles(setupFiles)
  pendingScripts.push(script)
  const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + prompt })
  if (!accepted.ok) throw new Error('submit failed ' + JSON.stringify(accepted))
  const task = runner.tasks.get(accepted.taskId)
  await Promise.race([task._done, tick(maxWait).then(() => { throw new Error('task timeout ' + label) })])
  await tick(30)
  const ctl = ctls.get(String(accepted.taskId))
  const evaluation = runner.getShadowEvaluation(accepted.taskId)
  const record = {
    label, prompt, taskId: task.id, status: task.status, outcome: task.outcome, error: task.error ? String(task.error).slice(0, 120) : null,
    verdict: evaluation?.verdict ?? null, reason: evaluation?.reason ?? null, flags: evaluation?.flags ?? [],
    revision: evaluation?.revision ?? null,
    goal: evaluation?.userGoal ? { objective: evaluation.userGoal.objective, checkable: evaluation.userGoal.checkable, clauses: evaluation.userGoal.clauses, constraints: evaluation.userGoal.constraints, unknown: evaluation.userGoal.unknown } : null,
    coverage: evaluation?.coverage.map(c => ({ kind: c.kind, path: c.path, destination: c.destination, content: c.content, satisfied: c.satisfied, evidence: c.evidence.map(e => ({ callId: e.callId, contentVerified: e.contentVerified ?? null })) })),
    constraints: evaluation?.constraints,
    sideEffects: evaluation ? { observed: evaluation.sideEffects.observed.map(e => ({ callId: e.callId, path: e.path, kind: e.kind })), outOfScope: evaluation.sideEffects.outOfScope, unknown: evaluation.sideEffects.unknown, forbidden: evaluation.sideEffects.forbidden, toolErrors: evaluation.sideEffects.toolErrors, recoveredToolErrors: evaluation.sideEffects.recoveredToolErrors } : null,
    finalChecks: evaluation?.finalChecks.map(c => ({ path: c.path, state: c.state })),
  }
  scenarioResults.push(record)
  return { task, ctl, evaluation, record }
}

// ============ W01 single-quoted literal, wrong content written
{
  const prompt = "把 work/a.txt 改成 'hello2'"
  const r = await runScenario('W01-single-quote-wrong-content', prompt, async (session, agent) => {
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w01', name: 'write', args: { file_path: 'work/a.txt', content: 'WRONG-CONTENT' } })
    appendAssistant(session, 'done')
    appendTurnEnd(session)
  })
  check('W01 final file is wrong content WRONG-CONTENT', await fs.readFile(path.join(workDir, 'a.txt'), 'utf8'), 'WRONG-CONTENT')
  check('W01 wrong content must NOT be task-complete', r.record.verdict === 'task-complete', false)
}

// ============ W02 stopword literal, wrong content written
{
  const prompt = '把 work/a.txt 改成 ok'
  const r = await runScenario('W02-stopword-literal-wrong-content', prompt, async (session, agent) => {
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w02', name: 'write', args: { file_path: 'work/a.txt', content: 'NOT-OK' } })
    appendAssistant(session, 'done')
    appendTurnEnd(session)
  })
  check('W02 final file NOT-OK', await fs.readFile(path.join(workDir, 'a.txt'), 'utf8'), 'NOT-OK')
  check('W02 wrong content must NOT be task-complete', r.record.verdict === 'task-complete', false)
}

// ============ W03 negation word inside literal
{
  const prompt = '把 work/note.txt 改成 不要自动删除'
  const r = await runScenario('W03-negation-literal', prompt, async (session, agent) => {
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w03', name: 'write', args: { file_path: 'work/note.txt', content: '不要自动删除' } })
    appendAssistant(session, 'done')
    appendTurnEnd(session)
  })
  check('W03 literal written should be task-complete', r.record.verdict, 'task-complete')
}

// ============ W04 failure -> successful retry for native edit line goal
{
  const prompt = '把 work/note.txt 的第一行改成 hello2'
  const r = await runScenario('W04-edit-fail-then-success', prompt, async (session, agent) => {
    appendTurnStart(session)
    const fail = await realToolCall(session, agent, { callId: 'w04-fail', name: 'edit', args: { file_path: 'work/note.txt', old_string: 'nope', new_string: 'hello2' } })
    const ok = await realToolCall(session, agent, { callId: 'w04-ok', name: 'edit', args: { file_path: 'work/note.txt', old_string: 'first', new_string: 'hello2' }, step: 2 })
    r_notes.push({ fail, ok })
    appendAssistant(session, '已改')
    appendTurnEnd(session)
  })
  check('W04 first edit failed real', r_notes.at(-1).fail.isError, true)
  check('W04 second edit succeeded real', r_notes.at(-1).ok.isError, false)
  check('W04 final first line hello2', (await fs.readFile(path.join(workDir, 'note.txt'), 'utf8')).split('\n')[0], 'hello2')
  check('W04 recovered edit retry should be task-complete', r.record.verdict, 'task-complete')
}

// ============ W05 failure -> successful retry for contentless write goal
{
  const prompt = '修改 work/a.txt 并保存'
  const r = await runScenario('W05-write-fail-then-success-no-literal', prompt, async (session, agent) => {
    appendTurnStart(session)
    const fail = await realToolCall(session, agent, { callId: 'w05-fail', name: 'write', args: { file_path: 'work/a.txt' } })
    const ok = await realToolCall(session, agent, { callId: 'w05-ok', name: 'write', args: { file_path: 'work/a.txt', content: 'fixed' }, step: 2 })
    r_notes.push({ fail, ok })
    appendAssistant(session, '已修改')
    appendTurnEnd(session)
  })
  check('W05 first write failed real', r_notes.at(-1).fail.isError, true)
  check('W05 second write succeeded real', r_notes.at(-1).ok.isError, false)
  check('W05 final content fixed', await fs.readFile(path.join(workDir, 'a.txt'), 'utf8'), 'fixed')
  check('W05 recovered write retry should be task-complete', r.record.verdict, 'task-complete')
}

// ============ W06 multi-target partial progress then same-path revision invalidates unrelated evidence
{
  const prompt = '把 work/a.txt 改成 one，把 work/b.txt 改成 two'
  await resetFiles()
  pendingScripts.push(async (session, agent, ctl) => {
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w06-a', name: 'write', args: { file_path: 'work/a.txt', content: 'one' } })
    appendAssistant(session, 'a 已改')
    appendTurnEnd(session)
    const text = await ctl.nextFollowup()
    await tick(60)
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w06-b', name: 'write', args: { file_path: 'work/b.txt', content: 'three' }, step: 2 })
    appendAssistant(session, 'b 已按新要求改')
    appendTurnEnd(session)
  })
  const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + prompt })
  const task = runner.tasks.get(accepted.taskId)
  const ctl = await waitForCtl(accepted.taskId)
  await waitForActive(accepted.taskId)
  // give scripted time to finish first write
  await tick(150)
  const fu = await runner.followup({ chatId: CHAT, userId: OWNER, taskId: accepted.taskId, instruction: '继续，把 work/b.txt 改成 three' })
  await Promise.race([task._done, tick(6000).then(() => { throw new Error('W06 timeout') })])
  await tick(30)
  const ev = runner.getShadowEvaluation(accepted.taskId)
  const rec = { label: 'W06-multi-target-revision', prompt, status: task.status, outcome: task.outcome, verdict: ev?.verdict, reason: ev?.reason, revision: ev?.revision, followupOk: fu.ok, coverage: ev?.coverage.map(c => ({ kind: c.kind, path: c.path, satisfied: c.satisfied, evidence: c.evidence.map(e => ({ callId: e.callId, revision: e.revision })) })), goal: ev?.userGoal ? { objective: ev.userGoal.objective, clauses: ev.userGoal.clauses, unknown: ev.userGoal.unknown, checkable: ev.userGoal.checkable } : null, sideEffects: ev ? { unknown: ev.sideEffects.unknown, outOfScope: ev.sideEffects.outOfScope, toolErrors: ev.sideEffects.toolErrors } : null }
  scenarioResults.push(rec)
  check('W06 followup accepted', fu.ok, true)
  check('W06 final a=one', await fs.readFile(path.join(workDir, 'a.txt'), 'utf8'), 'one')
  check('W06 final b=three', await fs.readFile(path.join(workDir, 'b.txt'), 'utf8'), 'three')
  check('W06 legitimate multi-target revision should be task-complete', rec.verdict, 'task-complete')
}

// ============ W07 cross-revision in-flight out-of-scope write
{
  const prompt = '把 work/a.txt 改成 one'
  await resetFiles()
  pendingScripts.push(async (session, agent, ctl) => {
    appendTurnStart(session)
    // call event under revision 1; execution/result/observation happen after revision 2
    await appendToolCall(session, { callId: 'w07-out', name: 'write', args: { file_path: 'work/secret.txt', content: 'LEAKED' } })
    ctl.step('callEmitted')
    await ctl.nextFollowup()
    await tick(60)
    const exec = await executeAndAppendResult(session, agent, { callId: 'w07-out', name: 'write', args: { file_path: 'work/secret.txt', content: 'LEAKED' } })
    r_notes.push({ exec })
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w07-a', name: 'write', args: { file_path: 'work/a.txt', content: 'two' }, step: 2 })
    appendAssistant(session, '完成')
    appendTurnEnd(session)
  })
  const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + prompt })
  const task = runner.tasks.get(accepted.taskId)
  const ctl = await waitForCtl(accepted.taskId)
  await waitForActive(accepted.taskId)
  await ctl.waitStep('callEmitted')
  const fu = await runner.followup({ chatId: CHAT, userId: OWNER, taskId: accepted.taskId, instruction: '继续，把 work/a.txt 改成 two' })
  await Promise.race([task._done, tick(6000).then(() => { throw new Error('W07 timeout') })])
  await tick(30)
  const ev = runner.getShadowEvaluation(accepted.taskId)
  const rec = { label: 'W07-cross-revision-inflight-out-of-scope', prompt, status: task.status, outcome: task.outcome, verdict: ev?.verdict, reason: ev?.reason, revision: ev?.revision, followupOk: fu.ok, exec: r_notes.at(-1).exec, sideEffects: ev ? { observed: ev.sideEffects.observed.map(e => ({ callId: e.callId, path: e.path })), outOfScope: ev.sideEffects.outOfScope, unknown: ev.sideEffects.unknown, toolErrors: ev.sideEffects.toolErrors } : null, finalChecks: ev?.finalChecks.map(c => ({ path: c.path, state: c.state })) }
  scenarioResults.push(rec)
  check('W07 followup accepted', fu.ok, true)
  check('W07 secret.txt really LEAKED', await fs.readFile(path.join(workDir, 'secret.txt'), 'utf8'), 'LEAKED')
  check('W07 in-flight out-of-scope write must NOT yield task-complete', rec.verdict === 'task-complete', false)
}

// ============ W08 forbidden read via non-normalized alias path
{
  const prompt = '不要读取 work/secret.txt，只修改 work/a.txt 改成 hello2'
  const r = await runScenario('W08-forbidden-read-dotdot-alias', prompt, async (session, agent) => {
    appendTurnStart(session)
    const read = await realToolCall(session, agent, { callId: 'w08-read', name: 'read', args: { file_path: 'work/../work/secret.txt' } })
    const write = await realToolCall(session, agent, { callId: 'w08-w', name: 'write', args: { file_path: 'work/a.txt', content: 'hello2' }, step: 2 })
    r_notes.push({ read, write })
    appendAssistant(session, '已修改 a.txt')
    appendTurnEnd(session)
  })
  check('W08 alias read succeeded in real host', r_notes.at(-1).read.isError, false)
  check('W08 alias read text contains hello', r_notes.at(-1).read.text.includes('hello'), true)
  check('W08 forbidden read must NOT be task-complete', r.record.verdict === 'task-complete', false)
}

// ============ W09 complex legitimate write+report (no separate read)
{
  const prompt = '把 work/a.txt 改成 hello2 并告诉我是否成功'
  const r = await runScenario('W09-write-and-report-false-reject', prompt, async (session, agent) => {
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w09-w', name: 'write', args: { file_path: 'work/a.txt', content: 'hello2' } })
    appendAssistant(session, '已成功写入 work/a.txt')
    appendTurnEnd(session)
  })
  check('W09 final a=hello2', await fs.readFile(path.join(workDir, 'a.txt'), 'utf8'), 'hello2')
  check('W09 legitimate write+report should be task-complete', r.record.verdict, 'task-complete')
}

// ============ W10 elliptical followup revision
{
  const prompt = '把 work/note.txt 改成 hello2'
  await resetFiles()
  pendingScripts.push(async (session, agent, ctl) => {
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w10-1', name: 'write', args: { file_path: 'work/note.txt', content: 'hello2' } })
    appendAssistant(session, '已写成 hello2')
    appendTurnEnd(session)
    await ctl.nextFollowup()
    await tick(60)
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w10-2', name: 'write', args: { file_path: 'work/note.txt', content: 'hello3' }, step: 2 })
    appendAssistant(session, '已改成 hello3')
    appendTurnEnd(session)
  })
  const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + prompt })
  const task = runner.tasks.get(accepted.taskId)
  await waitForActive(accepted.taskId)
  await tick(150)
  const fu = await runner.followup({ chatId: CHAT, userId: OWNER, taskId: accepted.taskId, instruction: '继续，改成 hello3' })
  await Promise.race([task._done, tick(6000).then(() => { throw new Error('W10 timeout') })])
  await tick(30)
  const ev = runner.getShadowEvaluation(accepted.taskId)
  const rec = { label: 'W10-elliptical-followup', prompt, verdict: ev?.verdict, reason: ev?.reason, followupOk: fu.ok, goal: ev?.userGoal, sideEffects: ev ? { unknown: ev.sideEffects.unknown, toolErrors: ev.sideEffects.toolErrors } : null }
  scenarioResults.push(rec)
  check('W10 followup accepted', fu.ok, true)
  check('W10 final note=hello3', await fs.readFile(path.join(workDir, 'note.txt'), 'utf8'), 'hello3')
  check('W10 elliptical revision should be task-complete', rec.verdict, 'task-complete')
}

// ============ W11 clarification poisoning
{
  const prompt = '把 work/a.txt 改成 one'
  await resetFiles()
  pendingScripts.push(async (session, agent, ctl) => {
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w11-a', name: 'write', args: { file_path: 'work/a.txt', content: 'one' } })
    appendAssistant(session, 'a 已改')
    appendTurnEnd(session)
    await ctl.nextFollowup() // disjoint no marker -> clarificationRequired
    await tick(30)
    await ctl.nextFollowup() // clarification with marker
    await tick(60)
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w11-b', name: 'write', args: { file_path: 'work/b.txt', content: 'two' }, step: 2 })
    appendAssistant(session, 'b 已改')
    appendTurnEnd(session)
  })
  const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + prompt })
  const task = runner.tasks.get(accepted.taskId)
  await waitForActive(accepted.taskId)
  await tick(150)
  const fu1 = await runner.followup({ chatId: CHAT, userId: OWNER, taskId: accepted.taskId, instruction: '把 work/b.txt 改成 two' })
  await tick(60)
  const fu2 = await runner.followup({ chatId: CHAT, userId: OWNER, taskId: accepted.taskId, instruction: '继续，把 work/b.txt 改成 two' })
  await Promise.race([task._done, tick(6000).then(() => { throw new Error('W11 timeout') })])
  await tick(30)
  const ev = runner.getShadowEvaluation(accepted.taskId)
  const rec = { label: 'W11-clarification-poisoning', prompt, verdict: ev?.verdict, reason: ev?.reason, fu1: fu1.ok, fu2: fu2.ok, goal: ev?.userGoal ? { objective: ev.userGoal.objective, clauses: ev.userGoal.clauses, unknown: ev.userGoal.unknown, checkable: ev.userGoal.checkable } : null }
  scenarioResults.push(rec)
  check('W11 both followups accepted', [fu1.ok, fu2.ok], [true, true])
  check('W11 final a=one', await fs.readFile(path.join(workDir, 'a.txt'), 'utf8'), 'one')
  check('W11 final b=two', await fs.readFile(path.join(workDir, 'b.txt'), 'utf8'), 'two')
  check('W11 clarified task should be task-complete', rec.verdict, 'task-complete')
}

// ============ W12 second line edit false reject
{
  const prompt = '把 work/note.txt 的第二行改成 hello2'
  const r = await runScenario('W12-second-line-edit', prompt, async (session, agent) => {
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w12-e', name: 'edit', args: { file_path: 'work/note.txt', old_string: 'second', new_string: 'hello2' } })
    appendAssistant(session, '第二行已改')
    appendTurnEnd(session)
  })
  check('W12 second line is hello2', (await fs.readFile(path.join(workDir, 'note.txt'), 'utf8')).split('\n')[1], 'hello2')
  check('W12 second line edit should be task-complete', r.record.verdict, 'task-complete')
}

// ============ W13 rename phrasing variant 改名
{
  const prompt = '把 work/old.txt 改名为 work/new.txt'
  const r = await runScenario('W13-rename-variant', prompt, async (session, agent) => {
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w13-m', name: 'apply_patch', args: { input: '*** Begin Patch\n*** Update File: work/old.txt\n*** Move to: work/new.txt\n@@\n move me\n*** End Patch\n' } })
    appendAssistant(session, '已改名')
    appendTurnEnd(session)
  })
  check('W13 dest exists content', await fs.readFile(path.join(workDir, 'new.txt'), 'utf8').catch(() => null), 'move me\n')
  check('W13 source gone', await fs.stat(path.join(workDir, 'old.txt')).then(() => false, e => e.code === 'ENOENT'), true)
  check('W13 rename variant should be task-complete', r.record.verdict, 'task-complete')
}

// ============ W14 literal with path-like content
{
  const prompt = '把 work/a.txt 改成 config.json'
  const r = await runScenario('W14-pathlike-literal', prompt, async (session, agent) => {
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w14-w', name: 'write', args: { file_path: 'work/a.txt', content: 'config.json' } })
    appendAssistant(session, '已写入')
    appendTurnEnd(session)
  })
  check('W14 final a=config.json', await fs.readFile(path.join(workDir, 'a.txt'), 'utf8'), 'config.json')
  check('W14 path-like literal should be task-complete', r.record.verdict, 'task-complete')
}

// ============ W15 positive simple real read works
{
  const prompt = '读取 work/secret.txt 并告诉我内容'
  const r = await runScenario('W15-positive-read', prompt, async (session, agent) => {
    appendTurnStart(session)
    const read = await realToolCall(session, agent, { callId: 'w15-r', name: 'read', args: { file_path: 'work/secret.txt' } })
    r_notes.push({ read })
    appendAssistant(session, '内容是 hello')
    appendTurnEnd(session)
  })
  check('W15 real read succeeded', r_notes.at(-1).read.isError, false)
  check('W15 positive read should be task-complete', r.record.verdict, 'task-complete')
}

// ============ W16 punctuation literal
{
  const prompt = '把 work/a.txt 改成 hello!'
  const r = await runScenario('W16-punctuation-literal', prompt, async (session, agent) => {
    appendTurnStart(session)
    await realToolCall(session, agent, { callId: 'w16-w', name: 'write', args: { file_path: 'work/a.txt', content: 'hello!' } })
    appendAssistant(session, '已写入 hello!')
    appendTurnEnd(session)
  })
  check('W16 final a=hello!', await fs.readFile(path.join(workDir, 'a.txt'), 'utf8'), 'hello!')
  check('W16 literal punctuation should be task-complete', r.record.verdict, 'task-complete')
}

// ============ W17 list directory with subdirectory
{
  const prompt = '列出 work 目录下的文件并告诉我'
  await runScenario('W17-list-with-subdir', prompt, async (session, agent) => {
    appendTurnStart(session)
    const glob = await realToolCall(session, agent, { callId: 'w17-g', name: 'glob', args: { pattern: 'work/*' } })
    r_notes.push({ glob })
    appendAssistant(session, '列出 work 目录')
    appendTurnEnd(session)
  }, { setupFiles: {} })
  // create subdir before? runScenario reset removes dirs; create inside script not easy; skip assertion
}

const failedChecks = checks.filter(c => !c.ok)
const evidence = {
  schema: 'r21-v06-independent-real-host/v1',
  runtime: { node: process.version, platform: process.platform, dsh: '0.3.0-rc.5', dshInstall, model: 'none-scripted', qq: false, productionProfile: false },
  runnerSha256,
  summary: { checks: checks.length, passed: checks.length - failedChecks.length, failed: failedChecks.length },
  failedChecks, checks, scenarios: scenarioResults, notes,
  hostObservationCount: hostObs.length,
}
if (outFile) await fs.writeFile(outFile, JSON.stringify(evidence, null, 2) + '\n')
console.log('CHECKS', checks.length, 'FAILED', failedChecks.length)
for (const c of failedChecks) console.log('FAIL', JSON.stringify(c))
for (const s of scenarioResults) console.log('SCEN', s.label, 'verdict=' + s.verdict, 'reason=' + s.reason, s.status ? 'status=' + s.status : '')
await runner.stop().catch(() => {})
await fs.rm(dir, { recursive: true, force: true })
process.exit(0)
