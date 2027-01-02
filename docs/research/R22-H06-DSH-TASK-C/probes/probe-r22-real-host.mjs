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


// Additional real-host cases: operand roles, hardlink and case identity,
// and explicit negative/positive tests without editing the independent W suite.
for (const [label, prompt, content, expected] of [
  ['X01 quoted payload','把 work/a.txt 改成 "不要读取 work/secret.txt，并保存!"','不要读取 work/secret.txt，并保存!','task-complete'],
  ['X02 empty literal','把 work/a.txt 改成 ""','wrong','unverified'],
  ['X03 json operand','把 work/a.txt 的内容改成 {"path":"config.json"}','{"path":"config.json"}','task-complete'],
  ['X04 wrong quoted literal','把 work/a.txt 改成 "ok!"','ok','unverified'],
  ['X05 unclosed quote','把 work/a.txt 改成 "hello','hello','unverified'],
]) {
  const r = await runScenario(label,prompt,async(session,agent)=>{
    appendTurnStart(session)
    await realToolCall(session,agent,{callId:label,name:'write',args:{file_path:'work/a.txt',content}})
    appendAssistant(session,'done')
    appendTurnEnd(session)
  })
  check(label, r.record.verdict,expected)
}
for (const [label, alias, link] of [
  ['X06 uppercase alias','WORK/SECRET.TXT',false],
  ['X07 hardlink alias','work/alias.txt',true],
]) {
  const r = await runScenario(label,'不要读取 work/secret.txt，只修改 work/a.txt 改成 ok',async(session,agent)=>{
    if(link) await fs.link(path.join(workDir,'secret.txt'),path.join(workDir,'alias.txt'))
    appendTurnStart(session)
    const read=await realToolCall(session,agent,{callId:label+'-read',name:'read',args:{file_path:alias}})
    r_notes.push({read})
    await realToolCall(session,agent,{callId:label+'-write',name:'write',args:{file_path:'work/a.txt',content:'ok'}})
    appendAssistant(session,'done')
    appendTurnEnd(session)
  })
  check(label+' real read succeeded',r_notes.at(-1).read.isError,false)
  check(label+' not complete',r.record.verdict,'unverified')
  check(label+' violation recorded',r.record.sideEffects.forbidden.length>0,true)
}
const failedChecks = checks.filter(c => !c.ok)
const evidence = {
  schema: 'r22-h06-task-contract-real-host/v1',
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
process.exit(failedChecks.length ? 1 : 0)
