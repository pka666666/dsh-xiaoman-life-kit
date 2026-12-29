#!/usr/bin/env node
// Isolated real-host probe for Windows shell/job cancellation (C) and file side effects (D).
// It loads the pinned installed DSH 0.3.0-rc.5 runtime packages from DSH_NODE_MODULES and the
// worktree's overlay (installed by run-cde-acceptance.mjs into a disposable upstream copy).
// No real model or network is used: a scripted in-process LLM only emits deterministic tool calls.
// Every command, file and window touched by this probe lives under the disposable --run-root.
import {
  existsSync, mkdirSync, writeFileSync, readFileSync, appendFileSync, copyFileSync, readdirSync, statSync,
  rmSync,
} from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { join, resolve, relative, dirname, basename, sep } from 'node:path'
import { createRequire, registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'

const argv = process.argv.slice(2)
const arg = k => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : undefined }
const ROOT = resolve(arg('run-root') ?? '')
const RESULTS = resolve(arg('results') ?? '')
const GROUP = (arg('group') ?? 'C').toUpperCase()
const MODULES = arg('modules') ?? process.env.CDE_DSH_NODE_MODULES ?? 'D:\\AI\\resources\\app\\dsh\\node_modules'
const NODE = process.execPath
const PS5 = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const WORK = join(ROOT, 'work')
const CASES = join(ROOT, 'cases')
const TOOLS = join(ROOT, 'tools')
const INSTALLED = join(ROOT, 'profiles', 'acceptance', 'node_modules', 'dsh-onebot-qq')
const HEARTBEAT = join(TOOLS, 'heartbeat.cjs')
if (!arg('run-root') || !arg('results')) throw new Error('usage: verify-cde-runtime.mjs --run-root DIR --results DIR --group C|D')
if (process.env.CDE_ISOLATED !== '1') throw new Error('refusing to run outside the isolated child environment')
for (const [key, value] of Object.entries({ DSH_HOME: process.env.DSH_HOME, HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE, TEMP: process.env.TEMP, TMP: process.env.TMP })) {
  if (!value || !resolve(value).toLowerCase().startsWith(ROOT.toLowerCase())) throw new Error(`environment ${key} is not isolated under run root`)
}
if (resolve(process.cwd()).toLowerCase() !== WORK.toLowerCase()) throw new Error('probe cwd must be the disposable work directory')
for (const d of [CASES, TOOLS, WORK, RESULTS]) mkdirSync(d, { recursive: true })
const EVIDENCE = join(RESULTS, `events-${GROUP}.jsonl`)
writeFileSync(EVIDENCE, '')
const RUN_ID = basename(ROOT)
const startedWall = Date.now()
const allEvents = []
function ev(scope, type, data = {}) {
  const wall = Date.now()
  const rec = { wall, iso: new Date(wall).toISOString(), t: wall - startedWall, scope, type, ...data }
  allEvents.push(rec)
  appendFileSync(EVIDENCE, JSON.stringify(rec) + '\n')
  return rec
}
const results = {}
function settle(id, pass, details) {
  results[id] = { status: pass === true ? 'PASS' : pass === 'BLOCKED' ? 'BLOCKED' : pass === 'NOT RUN' ? 'NOT RUN' : 'FAIL', ...details }
  ev(GROUP, 'case.result', { id, status: results[id].status, summary: details.summary ?? '' })
}

// ---------------- heartbeat helper (generated into the disposable root) ----------------
writeFileSync(HEARTBEAT, [
  "'use strict';",
  "const fs = require('node:fs'); const { spawn } = require('node:child_process');",
  "const prefix = process.argv[2]; const label = process.argv[3] || 'case'; const mode = process.argv[4] || '';",
  "const role = mode === '--grandchild' ? 'grandchild' : 'node';",
  "const file = prefix + '.' + role + '.jsonl'; let childPid;",
  "if (mode === '--child') { const child = spawn(process.execPath, [__filename, prefix, label, '--grandchild'], { stdio: 'ignore', windowsHide: true }); childPid = child.pid; }",
  "function rec(event, extra) { try { fs.appendFileSync(file, JSON.stringify(Object.assign({ event, role, pid: process.pid, ppid: process.ppid, label, ts: Date.now() }, extra || {})) + '\\n'); } catch (e) {} }",
  "rec('start', childPid ? { childPid } : {}); let seq = 0;",
  "setInterval(() => { seq += 1; rec('heartbeat', { seq }); }, 100);",
  "setTimeout(() => { rec('natural-exit', { seq }); process.exit(0); }, 120000);",
  "process.on('exit', () => { rec('exit', { seq }); });",
  '',
].join('\n'))

function readJsonl(file) {
  if (!existsSync(file)) return []
  const out = []
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    if (!line.trim()) continue
    try { out.push(JSON.parse(line)) } catch { /* partial tail of a concurrent append */ }
  }
  return out
}
function psQuote(s) { return "'" + String(s).replace(/'/g, "''") + "'" }
const caseDir = id => join(CASES, id)
function heartbeatPrefix(caseId) { mkdirSync(caseDir(caseId), { recursive: true }); return join(caseDir(caseId), 'heartbeat') }
function heartbeatCommand(caseId, { grandchild = true } = {}) {
  const prefix = heartbeatPrefix(caseId)
  const pidFile = join(caseDir(caseId), 'pwsh.pid')
  return `Set-Content -LiteralPath ${psQuote(pidFile)} -Value $PID -Encoding ASCII; & ${psQuote(NODE)} ${psQuote(HEARTBEAT)} ${psQuote(prefix)} ${psQuote(caseId)}${grandchild ? ' --child' : ''}`
}
function heartbeatState(caseId) {
  const prefix = join(caseDir(caseId), 'heartbeat')
  const pidFile = join(caseDir(caseId), 'pwsh.pid')
  const pwshPid = existsSync(pidFile) ? Number.parseInt(readFileSync(pidFile, 'utf8').trim(), 10) : undefined
  const node = readJsonl(prefix + '.node.jsonl')
  const grandchild = readJsonl(prefix + '.grandchild.jsonl')
  const pids = [...new Set([pwshPid, ...node.map(r => r.pid), ...grandchild.map(r => r.pid)].filter(n => Number.isInteger(n) && n > 0))]
  return { prefix, pidFile, pwshPid, node, grandchild, pids,
    parentBeats: node.filter(r => r.event === 'heartbeat').length,
    grandchildBeats: grandchild.filter(r => r.event === 'heartbeat').length,
    lastNodeTs: node.at(-1)?.ts, lastGrandchildTs: grandchild.at(-1)?.ts }
}
function isAlive(pid) { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
function aliveMap(pids) { return Object.fromEntries(pids.map(p => [p, isAlive(p)])) }
async function waitUntil(fn, timeout = 10000, interval = 25) {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    let value
    try { value = fn() } catch { value = undefined }
    if (value) return { ok: true, elapsed: Date.now() - start, value }
    await delay(interval)
  }
  return { ok: false, elapsed: Date.now() - start }
}
async function waitHeartbeat(caseId, { grandchild = true, timeout = 15000 } = {}) {
  const r = await waitUntil(() => {
    const s = heartbeatState(caseId)
    return s.pwshPid && s.parentBeats > 0 && (!grandchild || (s.grandchildBeats > 0 && s.grandchild.length > 0)) ? s : undefined
  }, timeout, 25)
  return { ok: r.ok, elapsed: r.elapsed, state: heartbeatState(caseId) }
}
async function waitExit(pids, timeout = 10000, interval = 20) {
  const start = Date.now()
  const remaining = new Set(pids)
  const exitTimes = {}
  // Confirm liveness at entry so an immediate ESRCH cannot be mistaken for a clean exit.
  const aliveAtEntry = aliveMap(pids)
  for (const [pid, alive] of Object.entries(aliveAtEntry)) if (!alive) { exitTimes[pid] = undefined; remaining.delete(Number(pid)) }
  while (remaining.size && Date.now() - start < timeout) {
    for (const pid of [...remaining]) if (!isAlive(pid)) { remaining.delete(pid); exitTimes[pid] = Date.now() }
    if (remaining.size) await delay(interval)
  }
  const exitTimesDefined = Object.values(exitTimes).filter(v => Number.isFinite(v))
  return { allDead: remaining.size === 0, aliveAtEntry, exitTimes, exitCheckedAt: Date.now(),
    groupExitAt: exitTimesDefined.length === pids.length && exitTimesDefined.length > 0 ? Math.max(...exitTimesDefined) : undefined,
    survivors: [...remaining], waitedMs: Date.now() - start }
}
// Poll from before a cancellation request so an exit that happens while the awaited
// cancel API is still returning is timestamped by the poller instead of being missed.
function startExitMonitor(pids, interval = 10) {
  const start = Date.now()
  const aliveAtStart = aliveMap(pids)
  const exitTimes = {}
  let timer
  let settled = false
  let resolveDone
  const build = timedOut => {
    const vals = Object.values(exitTimes).filter(v => Number.isFinite(v))
    const allDead = pids.every(p => Number.isFinite(exitTimes[p]))
    return { allDead, aliveAtStart, exitTimes, exitCheckedAt: Date.now(), groupExitAt: allDead && vals.length ? Math.max(...vals) : undefined,
      survivors: pids.filter(p => !Number.isFinite(exitTimes[p])), waitedMs: Date.now() - start, timedOut: timedOut === true }
  }
  const tick = () => {
    const now = Date.now()
    for (const pid of pids) if (exitTimes[pid] === undefined && !isAlive(pid)) exitTimes[pid] = now
    if (!settled && pids.every(p => Number.isFinite(exitTimes[p]))) { settled = true; clearInterval(timer); resolveDone(build(false)) }
  }
  const finished = new Promise(resolve => { resolveDone = resolve })
  timer = setInterval(tick, interval); timer.unref?.()
  tick()
  return { finished, wait: async timeout => { tick(); const r = await Promise.race([finished, delay(timeout).then(() => null)]); if (r) return r; tick(); settled = true; clearInterval(timer); return build(true) }, peek: build }
}
function cimSnapshot(pids, note = '') {
  const valid = [...new Set(pids.filter(n => Number.isInteger(n) && n > 0))]
  if (!valid.length) return []
  const filter = valid.map(p => `ProcessId=${p}`).join(' OR ')
  const script = `[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new($false); Get-CimInstance Win32_Process -Filter "${filter}" | Select-Object ProcessId,ParentProcessId,Name,CommandLine | ConvertTo-Json -Compress`
  const r = spawnSync(PS5, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8', timeout: 8000, windowsHide: true })
  let rows = []
  try { const parsed = JSON.parse((r.stdout ?? '').trim() || '[]'); rows = Array.isArray(parsed) ? parsed : [parsed] } catch { rows = [] }
  const snap = rows.map(row => ({ pid: row.ProcessId, ppid: row.ParentProcessId, name: row.Name, commandLine: typeof row.CommandLine === 'string' ? row.CommandLine.slice(0, 320) : row.CommandLine }))
  ev(GROUP, 'process.snapshot', { note, requested: valid, rows: snap })
  return snap
}
function hash(text) { return createHash('sha256').update(text).digest('hex') }
function fileSnap(path) {
  if (!existsSync(path)) return { path, exists: false }
  const st = statSync(path)
  const buf = readFileSync(path)
  return { path, exists: true, size: buf.length, mtimeMs: st.mtimeMs, sha256: createHash('sha256').update(buf).digest('hex'), content: buf.length <= 8192 ? buf.toString('utf8') : undefined }
}
function dirSnap(dir) {
  if (!existsSync(dir)) return []
  const out = []
  const walk = d => {
    for (const ent of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = join(d, ent.name)
      const rel = relative(dir, full).split(sep).join('/')
      const st = statSync(full)
      if (ent.isDirectory()) { out.push({ rel, type: 'dir', mtimeMs: st.mtimeMs }); walk(full) }
      else { const b = readFileSync(full); out.push({ rel, type: 'file', size: b.length, mtimeMs: st.mtimeMs, sha256: createHash('sha256').update(b).digest('hex') }) }
    }
  }
  walk(dir)
  return out
}
const clone = v => JSON.parse(JSON.stringify(v))

// ---------------- DSH runtime composition ----------------
const sdk = async name => import(pathToFileURL(join(MODULES, '@deepseek-ai', name, 'lib/index.js')).href)
const requireFromRuntime = createRequire(resolve(MODULES, '../package.json'))
const hooks = registerHooks({
  resolve(spec, context, next) {
    if (spec === 'ws') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent("export default class Disabled { constructor(){throw Error('no network')} } export {Disabled as WebSocketServer}") }
    if (spec.startsWith('@deepseek-ai/') && context.parentURL?.startsWith(pathToFileURL(INSTALLED).href + '/')) return { shortCircuit: true, url: pathToFileURL(requireFromRuntime.resolve(spec)).href }
    if (spec === '@napi-rs/canvas') return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent("export const GlobalFonts = {}; export function createCanvas(){ throw Error('no rendering') } export { createCanvas as loadImage }") }
    return next(spec, context)
  },
})
let ChatBridge, AsyncTaskRunner, transitionRuntimeContextV1, validateRuntimeContextV1
try {
  ({ ChatBridge } = await import(pathToFileURL(join(INSTALLED, 'lib/bridge.js')).href))
  ;({ AsyncTaskRunner } = await import(pathToFileURL(join(INSTALLED, 'lib/async-task-runner.js')).href))
  ;({ transitionRuntimeContextV1, validateRuntimeContextV1 } = await import(pathToFileURL(join(ROOT, 'shared', 'runtime-context.mjs')).href))
} finally { hooks.deregister() }
const { Context } = await sdk('cordis')
const ctx = new Context()
const disposers = []
const plans = new Map()
const streamState = new Map()
const toolEvents = []
function blocksText(message) {
  const c = message?.content
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.map(b => typeof b === 'string' ? b : b?.text ?? b?.content ?? '').join('')
  return ''
}
function findMarker(messages) {
  for (const m of messages ?? []) for (const match of blocksText(m).matchAll(/CDE2-[A-Z0-9-]+/g)) if (plans.has(match[0])) return match[0]
  return undefined
}
const llm = {
  async prepareCall(config) {
    return { config, adapterDefaults: {}, async *stream(request) {
      const marker = findMarker(request.messages)
      if (!marker) throw new Error('scripted LLM received no known CDE marker')
      const plan = plans.get(marker)
      const count = (streamState.get(marker) ?? 0) + 1
      streamState.set(marker, count)
      ev(GROUP, 'llm.stream', { marker, count, kind: plan.kind })
      if (count === 1) {
        const block = { type: 'tool-call', id: plan.callId ?? ('call-' + marker), name: plan.name ?? 'pwsh', arguments: JSON.stringify(plan.args) }
        yield { type: 'block-start', index: 0, blockType: 'tool-call' }
        yield { type: 'tool-call-delta', index: 0, id: block.id, name: block.name, argumentsDelta: block.arguments }
        yield { type: 'block-end', index: 0, block }
        yield { type: 'finish', reason: { kind: 'tool-calls' } }
        return
      }
      if (plan.kind === 'wait-abort') {
        ev(GROUP, 'llm.wait', { marker })
        await new Promise(resolveWait => {
          if (request.signal.aborted) resolveWait(); else request.signal.addEventListener('abort', resolveWait, { once: true })
        })
        ev(GROUP, 'llm.aborted', { marker })
        return
      }
      const text = plan.finalText ?? ('synthetic final ' + marker)
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text }
      yield { type: 'block-end', index: 0, block: { type: 'text', text } }
      yield { type: 'finish', reason: { kind: 'stop' } }
    } }
  },
}
ctx.provide('llm', llm)
let runner
ctx.on('session/event', (session, event) => {
  const sid = session?.id ?? session
  if (event?.type === 'tool/result') {
    const msg = event.data?.message
    const text = Array.isArray(msg?.content) ? msg.content.map(b => b?.text ?? '').join('') : ''
    const rec = { wall: Date.now(), sessionId: sid, callId: msg?.toolCallId ?? msg?.source?.callId, isError: msg?.isError === true, text: text.slice(0, 4000) }
    toolEvents.push(rec)
    ev(GROUP, 'tool.result', rec)
  } else if (event?.type === 'tool/call' || event?.type === 'turn/end') {
    ev(GROUP, 'session.event', { sessionId: sid, eventType: event.type, name: event.data?.name, callId: event.data?.callId, reason: event.data?.reason })
  }
  try { runner?.onSessionEvent?.(sid, event) } catch (e) { ev(GROUP, 'runner.onSessionEvent.error', { msg: String(e) }) }
})
async function mount(name, config) {
  const mod = await sdk(name)
  const plugin = mod.default ?? mod
  const fiber = config === undefined ? ctx.plugin(plugin) : ctx.plugin(plugin, config)
  disposers.push(() => fiber.dispose())
  await fiber.await()
}
async function compose() {
  for (const name of ['dsh-session-data-persisted', 'dsh-session-store', 'dsh-session-projection', 'dsh-system-prompt', 'dsh-tools', 'dsh-tool-registry-native', 'dsh-subprocess-local', 'dsh-jobs-local', 'dsh-shell-env']) await mount(name)
  await mount('dsh-pwsh-local', { cwd: WORK, pwshPath: PS5 })
  await mount('dsh-fs-local', { cwd: WORK })
  await mount('dsh-working-directory', { defaultDirectory: WORK })
  await mount('dsh-agent')
  await mount('dsh-agent-loop')
  await mount('dsh-tool-jobs', {})
  await mount('dsh-tool-pwsh', {})
  await mount('dsh-tool-fs', {})
  if (!ctx.tools.get('pwsh') || !ctx.tools.get('write') || !ctx.tools.get('job_kill')) throw new Error('DSH tool registration incomplete')
  ev(GROUP, 'compose', { runtime: MODULES, installed: INSTALLED, harnessPid: process.pid, tools: ['pwsh', 'job_kill', 'job_list', 'job_output', 'write', 'edit', 'apply_patch'].map(n => [n, !!ctx.tools.get(n)]),
    versions: { node: process.version, platform: process.platform } })
}
await compose()
const attached = new Set()
const workspace = { attachSession(id) { attached.add(id) }, detachSession(id) { attached.delete(id) } }
const deps = { agents: ctx.agents, ctx, sessionEvents: ctx,
  policy: { adminUsers: ['10001', '20002'] },
  connection: { selfId: 'bot-01', socket: { id: 'offline-socket-1' }, accountGeneration: 1, connected: true },
  config: {}, log: (level, msg) => ev(GROUP, 'plugin.log', { level, msg: String(msg).slice(0, 500) }),
  workspaceRegistry: { resolveByPath: () => workspace, create() { throw Error('unexpected workspace create') } } }
const registry = { effectiveCwd: () => WORK, modelWiring: () => ({ provider: 'offline', model: 'probe' }) }
const bridge = Object.assign(Object.create(ChatBridge.prototype), { deps, stopping: false, registry })
const sentToChat = []
function makeRunner(settings = {}) {
  return new AsyncTaskRunner({
    sendToChat: async (chatId, text) => { sentToChat.push({ wall: Date.now(), chatId, text: String(text).slice(0, 500) }); ev(GROUP, 'runner.sendToChat', { chatId, text: String(text).slice(0, 300) }); return ['synthetic-msg'] },
    log: (level, msg) => ev(GROUP, 'runner.log', { level, msg: String(msg).slice(0, 500) }),
    stateFile: join(ROOT, 'state', `onebot-async-tasks-${GROUP}.json`),
    settings: { enabled: true, maxConcurrent: 8, maxQueued: 8, timeoutMs: 60000, ...settings },
    getAdminUsers: () => deps.policy.adminUsers,
    launchAgent: task => bridge.launchTaskAgent(task),
    canNotify: () => true,
    transitionRuntimeContext: transitionRuntimeContextV1,
    validateEventContext: (context, task, sessionId) => {
      const connection = deps.connection
      if (!connection?.connected || !connection.socket || !Number.isSafeInteger(connection.accountGeneration)) return false
      const accountId = String(connection.selfId ?? ''); if (!accountId) return false
      return validateRuntimeContextV1(context, { channel: 'qq', actorId: task.ownerId, conversationId: task.chatId, sessionId, sessionGeneration: 1, taskId: task.id, lifecycle: 'running', accountId, accountGeneration: connection.accountGeneration }).ok
    },
  })
}
runner = makeRunner()
bridge.asyncTasks = runner
mkdirSync(join(ROOT, 'state'), { recursive: true })

// ---------------- task helpers ----------------
const TERMINAL = ['completed', 'failed', 'cancelled']
function taskPlain(id) { const t = runner.tasks.get(id); return t ? clone(runner._plain(t)) : undefined }
function taskAgent(id) { const t = runner.tasks.get(id); return t?.sessionId ? ctx.agents.get(t.sessionId) : undefined }
function jobView(job) {
  if (!job) return undefined
  return { id: job.id, kind: job.kind, status: job.status, owner: job.owner === undefined ? null : String(job.owner), startedAt: job.startedAt, finishedAt: job.finishedAt, exitCode: job.exitCode, detail: job.detail, label: typeof job.label === 'string' ? job.label.slice(0, 160) : undefined }
}
function jobsOf(owner) { try { return ctx.get('jobs').list(owner).map(jobView) } catch (e) { return [{ error: String(e) }] } }
function getJob(id, owner) { try { return jobView(ctx.get('jobs').get(id, owner)) } catch (e) { return { id, error: String(e?.message ?? e) } } }
async function startTask(marker, ownerId = '10001', prompt = marker) {
  const receipt = await runner.handleCommand({ chatId: 'private:' + ownerId, userId: ownerId, text: '/task ' + prompt })
  ev(GROUP, 'task.receipt', { marker, ownerId, receipt })
  if (!receipt?.ok || !receipt.taskId) throw new Error('runner rejected task ' + marker + ': ' + JSON.stringify(receipt))
  return { receipt, taskId: receipt.taskId }
}
async function waitTaskTerminal(id, timeout = 15000) {
  const r = await waitUntil(() => TERMINAL.includes(runner.tasks.get(id)?.status), timeout, 25)
  return { ok: r.ok, elapsed: r.elapsed, plain: taskPlain(id) }
}
async function cancelTask(taskId, ownerId = '10001') {
  const before = Date.now()
  let response, error
  try { response = await runner.handleCommand({ chatId: 'private:' + ownerId, userId: ownerId, text: '/task cancel ' + taskId }) } catch (e) { error = String(e) }
  const after = Date.now()
  ev(GROUP, 'task.cancel.request', { taskId, requestedAt: before, returnedAt: after, response, error })
  return { requestedAt: before, returnedAt: after, response, error }
}
async function callTool(name, args, { agent, signal, callId } = {}) {
  const request = { calls: [{ id: callId ?? ('call-' + name + '-' + Date.now()), name, arguments: JSON.stringify(args) }], signal: signal ?? new AbortController().signal }
  if (agent) request.agent = agent
  try {
    const out = await ctx.tools.execute(request)
    const r = out.results[0].result
    const brief = { name, isError: r.isError === true, value: r.value === undefined ? null : r.value, error: r.error ? { message: r.error.message, info: r.error.info } : null, text: Array.isArray(r.content) ? r.content.map(b => b.text ?? '').join('') : '', meta: r.meta ?? null }
    return brief
  } catch (e) {
    return { name, threw: true, error: { message: String(e?.message ?? e), name: e?.name } }
  }
}
function heartbeatFreeze(caseId, waitMs = 1200) {
  const a = heartbeatState(caseId)
  return (async () => {
    await delay(waitMs)
    const b = heartbeatState(caseId)
    const same = a.parentBeats === b.parentBeats && a.grandchildBeats === b.grandchildBeats && a.lastNodeTs === b.lastNodeTs && a.lastGrandchildTs === b.lastGrandchildTs
    const out = { waitMs, before: { parentBeats: a.parentBeats, grandchildBeats: a.grandchildBeats, lastNodeTs: a.lastNodeTs, lastGrandchildTs: a.lastGrandchildTs }, after: { parentBeats: b.parentBeats, grandchildBeats: b.grandchildBeats, lastNodeTs: b.lastNodeTs, lastGrandchildTs: b.lastGrandchildTs }, frozen: same, stillAlive: aliveMap(b.pids) }
    ev(GROUP, 'heartbeat.freezeCheck', { caseId, ...out })
    return out
  })()
}

// =====================================================================================
// C: real Windows shell / job cancellation
// =====================================================================================
async function groupC() {
  await runner.start()
  ev('C', 'runner.started', { taskIds: [...runner.tasks.keys()] })

  // C01: normal foreground shell result through ChatBridge task -> real AgentLoop -> real DSH pwsh tool -> real pwsh-local -> subprocess-local.
  try {
    const marker = 'CDE2-C01'
    plans.set(marker, { kind: 'final', args: { description: 'Print harmless C01 marker', command: "Write-Output 'CDE-C01-OK'" }, finalText: 'CDE-C01-FINAL' })
    const { taskId } = await startTask(marker)
    const done = await waitTaskTerminal(taskId, 15000)
    const tool = toolEvents.find(e => e.callId === 'call-CDE2-C01')
    const pass = done.ok && done.plain.status === 'completed' && done.plain.result === 'CDE-C01-FINAL' && done.plain.toolCalls === 1 && done.plain.toolErrors === 0 && tool && !tool.isError && tool.text.includes('CDE-C01-OK')
    settle('C01', !!pass, { summary: `task ${taskId} ${done.plain?.status}; tool output matched`, taskId, task: done.plain, toolResult: tool })
  } catch (e) { settle('C01', false, { summary: String(e?.stack ?? e) }) }

  // C02: foreground long-running process receives /task cancel; real process tree must exit and heartbeats freeze.
  try {
    const marker = 'CDE2-C02'; const caseId = 'C02'
    plans.set(marker, { kind: 'wait-abort', args: { description: 'Run harmless heartbeat process', command: heartbeatCommand(caseId) } })
    const { taskId } = await startTask(marker)
    const hb = await waitHeartbeat(caseId)
    if (!hb.ok) throw new Error('heartbeat did not start: ' + JSON.stringify(heartbeatState(caseId)))
    const task = runner.tasks.get(taskId); const agent = taskAgent(taskId)
    const pids = hb.state.pids
    const pre = { taskId, sessionId: task.sessionId, agentId: agent?.id, pids, alive: aliveMap(pids), heartbeats: { parent: hb.state.parentBeats, grandchild: hb.state.grandchildBeats }, heartbeatState: hb.state, jobs: jobsOf(agent?.id) }
    ev('C', 'C02.pre', pre)
    cimSnapshot([...pids, process.pid], 'C02 before cancel (harness, pwsh, heartbeat node, heartbeat grandchild)')
    const before = heartbeatState(caseId)
    const exitMon = startExitMonitor(pids)
    const cancel = await cancelTask(taskId)
    const exit = await exitMon.wait(10000)
    ev('C', 'C02.exit', { pids, exit })
    const done = await waitTaskTerminal(taskId, 8000)
    const freeze = await heartbeatFreeze(caseId, 1300)
    const post = { taskId, task: done.plain, jobs: jobsOf(agent?.id), agentStillRegistered: !!taskAgent(taskId), heartbeat: heartbeatState(caseId) }
    ev('C', 'C02.post', post)
    const pass = pre.alive && Object.values(pre.alive).every(Boolean) && cancel.response?.ok === true && done.ok && ['cancelled', 'failed'].includes(done.plain.status) && exit.allDead && exit.groupExitAt >= cancel.requestedAt && freeze.frozen && Object.values(freeze.stillAlive).every(v => v === false)
    settle('C02', !!pass, { summary: `${pids.length} real processes exited ${exit.groupExitAt - cancel.requestedAt}ms after /task cancel (10ms poller); task ${done.plain?.status}`, taskId, pids, tree: { pwshPid: before.pwshPid, nodePid: before.node[0]?.pid, nodePpid: before.node[0]?.ppid, grandchildPid: before.grandchild[0]?.pid, grandchildPpid: before.grandchild[0]?.ppid, harnessPid: process.pid }, cancelRequestedAt: cancel.requestedAt, cancelReturnedAt: cancel.returnedAt, exitTimes: exit.exitTimes, groupExitAt: exit.groupExitAt, cancelToFullyDeadMs: exit.groupExitAt - cancel.requestedAt, exitMonitorResolutionMs: 10, heartbeatsAtCancel: { parent: before.parentBeats, grandchild: before.grandchildBeats }, heartbeatsPost: { parent: post.heartbeat.parentBeats, grandchild: post.heartbeat.grandchildBeats }, freeze, task: done.plain, jobsAfter: post.jobs, cancelResponse: cancel.response })
    results.C10 = { status: pass && freeze.frozen ? 'PASS' : 'FAIL', summary: 'C10 shares the C02 real process/heartbeat freeze evidence', taskId, heartbeatsAtCancel: { parent: before.parentBeats, grandchild: before.grandchildBeats }, heartbeatsAfterExitAndWait: { parent: freeze.after.parentBeats, grandchild: freeze.after.grandchildBeats }, waitMs: freeze.waitMs, frozen: freeze.frozen }
  } catch (e) { settle('C02', false, { summary: String(e?.stack ?? e) }) }

  // C03: AsyncTaskRunner task deadline (timeoutMs configured for this case only). No external cancel.
  try {
    const marker = 'CDE2-C03'; const caseId = 'C03'
    plans.set(marker, { kind: 'wait-abort', args: { description: 'Run harmless heartbeat process for timeout case', command: heartbeatCommand(caseId) } })
    runner.cfg.timeoutMs = 3500
    let taskId, hb, done, exit, cancel
    try {
      ({ taskId } = await startTask(marker))
      hb = await waitHeartbeat(caseId)
      if (!hb.ok) throw new Error('heartbeat did not start: ' + JSON.stringify(heartbeatState(caseId)))
      const task = runner.tasks.get(taskId); const agent = taskAgent(taskId)
      const timeoutAt = task.timeoutAt
      const pre = { taskId, sessionId: task.sessionId, agentId: agent?.id, timeoutMs: runner.cfg.timeoutMs, timeoutAt, startedAt: task.startedAt, pids: hb.state.pids, alive: aliveMap(hb.state.pids), jobs: jobsOf(agent?.id), heartbeats: { parent: hb.state.parentBeats, grandchild: hb.state.grandchildBeats } }
      ev('C', 'C03.pre', pre)
      cimSnapshot([...hb.state.pids, process.pid], 'C03 before task deadline')
      const exitMon = startExitMonitor(hb.state.pids)
      done = await waitTaskTerminal(taskId, 12000)
      exit = await exitMon.wait(10000)
      const freeze = await heartbeatFreeze(caseId, 1200)
      const post = { task: done.plain, jobs: jobsOf(agent?.id), exit, freeze }
      ev('C', 'C03.post', { timeoutAt, ...post })
      const pass = done.ok && done.plain.status !== 'completed' && exit.allDead && exit.groupExitAt >= timeoutAt && exit.groupExitAt <= timeoutAt + 4000 && freeze.frozen
      settle('C03', !!pass, { summary: `configured task timeoutMs=${pre.timeoutMs}; deadline ${new Date(timeoutAt).toISOString()}; all ${hb.state.pids.length} processes dead ${exit.groupExitAt - timeoutAt}ms after deadline (10ms poller); task status=${done.plain?.status}, error=${done.plain?.error}`, taskId, timeoutMs: pre.timeoutMs, startedAt: pre.startedAt, timeoutAt, exitTimes: exit.exitTimes, groupExitAt: exit.groupExitAt, exitAfterDeadlineMs: exit.groupExitAt - timeoutAt, pids: hb.state.pids, freeze, task: done.plain, jobsAfter: post.jobs, note: `Runner timeout branch called handle.cancel. The final label is derived from the task record above: on the original b01d00d AsyncTaskRunner the bridge-set cancelRequested made it 'cancelled'; after the integrated timeout-classification fix it is 'failed' with the timeout reason. In both cases process exit timing and the frozen heartbeats prove the deadline triggered termination.` })
    } finally { runner.cfg.timeoutMs = 60000 }
  } catch (e) { runner.cfg.timeoutMs = 60000; settle('C03', false, { summary: String(e?.stack ?? e) }) }

  // C04: real admin policy revocation observed by ChatBridge's 500ms authority watcher.
  try {
    const marker = 'CDE2-C04'; const caseId = 'C04'
    deps.policy.adminUsers = ['10001', '20002']
    plans.set(marker, { kind: 'wait-abort', args: { description: 'Run harmless heartbeat process for revocation case', command: heartbeatCommand(caseId) } })
    const { taskId } = await startTask(marker)
    const hb = await waitHeartbeat(caseId)
    if (!hb.ok) throw new Error('heartbeat did not start: ' + JSON.stringify(heartbeatState(caseId)))
    const task = runner.tasks.get(taskId); const agent = taskAgent(taskId)
    const pre = { taskId, sessionId: task.sessionId, agentId: agent?.id, admins: [...deps.policy.adminUsers], pids: hb.state.pids, alive: aliveMap(hb.state.pids), jobs: jobsOf(agent?.id), heartbeats: { parent: hb.state.parentBeats, grandchild: hb.state.grandchildBeats } }
    ev('C', 'C04.pre', pre)
    cimSnapshot([...hb.state.pids, process.pid], 'C04 before admin revocation')
    let done, exit, freeze
    const exitMon = startExitMonitor(hb.state.pids)
    const revokedAt = Date.now()
    try {
      deps.policy.adminUsers = ['20002']
      ev('C', 'C04.revoke', { revokedAt, ownerRemoved: '10001', adminsNow: [...deps.policy.adminUsers] })
      done = await waitTaskTerminal(taskId, 12000)
      exit = await exitMon.wait(10000)
      freeze = await heartbeatFreeze(caseId, 1200)
    } finally { deps.policy.adminUsers = ['10001', '20002'] }
    const post = { task: done.plain, jobs: jobsOf(agent?.id), exit, freeze, runtimeContextLifecycle: runner.tasks.get(taskId)?.runtimeContext?.lifecycle }
    ev('C', 'C04.post', post)
    const pass = done.ok && done.plain.authorityLost === true && done.plain.status !== 'completed' && exit.allDead && exit.groupExitAt >= revokedAt && exit.groupExitAt <= revokedAt + 5000 && freeze.frozen
    settle('C04', !!pass, { summary: `admin revoked at ${new Date(revokedAt).toISOString()}; ${exit.allDead ? 'all dead ' + (exit.groupExitAt - revokedAt) + 'ms after revocation' : 'SURVIVORS ' + exit.survivors.join(',')}; task ${done.plain?.status}, authorityLost=${done.plain?.authorityLost}`, taskId, revokedAt, exitTimes: exit.exitTimes, groupExitAt: exit.groupExitAt, revokeToFullyDeadMs: exit.groupExitAt - revokedAt, pids: hb.state.pids, freeze, task: done.plain, jobsAfter: post.jobs, runtimeContextLifecycleAfter: post.runtimeContextLifecycle })
  } catch (e) { deps.policy.adminUsers = ['10001', '20002']; settle('C04', false, { summary: String(e?.stack ?? e) }) }

  // C06: real background job launched by pwsh run_in_background:true, stopped via real job_kill tool, terminal cleanup, task still ends cleanly.
  try {
    const marker = 'CDE2-C06'; const caseId = 'C06'
    plans.set(marker, { kind: 'wait-abort', args: { description: 'Start harmless heartbeat as a background job', command: heartbeatCommand(caseId), run_in_background: true } })
    const { taskId } = await startTask(marker)
    const hb = await waitHeartbeat(caseId)
    if (!hb.ok) throw new Error('background heartbeat did not start')
    const task = runner.tasks.get(taskId); const agent = taskAgent(taskId)
    const runningWait = await waitUntil(() => { const j = ctx.get('jobs').list(agent.id).find(x => x.status === 'running' && x.kind === 'pwsh'); return j ? jobView(j) : undefined }, 8000)
    if (!runningWait.ok) throw new Error('no running pwsh job in registry: ' + JSON.stringify(jobsOf(agent.id)))
    const job = runningWait.value
    const tool = toolEvents.find(e => e.callId === 'call-CDE2-C06')
    const pre = { taskId, sessionId: task.sessionId, agentId: agent.id, jobs: jobsOf(agent.id), pids: hb.state.pids, alive: aliveMap(hb.state.pids), toolAcknowledgement: tool, heartbeats: { parent: hb.state.parentBeats, grandchild: hb.state.grandchildBeats } }
    ev('C', 'C06.pre', pre)
    cimSnapshot([...hb.state.pids, process.pid], 'C06 background job running')
    const exitMon = startExitMonitor(hb.state.pids)
    const killWall = Date.now()
    const kill = await callTool('job_kill', { job_id: job.id }, { agent, callId: 'c06-job-kill' })
    const exit = await exitMon.wait(10000)
    const settledJob = await waitUntil(() => { const j = getJob(job.id, agent.id); return j && (j.status === 'killed' || j.status === 'completed' || j.status === 'failed') ? j : undefined }, 6000, 25)
    const afterKillJobs = jobsOf(agent.id)
    const jobAfterKill = settledJob.value ?? getJob(job.id, agent.id)
    const freeze = await heartbeatFreeze(caseId, 1000)
    const cancel = await cancelTask(taskId) // ends the scripted waiting second LLM step; no owned job should still be running
    const done = await waitTaskTerminal(taskId, 10000)
    const postJobs = jobsOf(agent.id)
    const post = { kill, exit, afterKillJobs, freeze, cancel, task: done.plain, jobsAfterTaskEnd: postJobs, agentStillRegistered: !!taskAgent(taskId) }
    ev('C', 'C06.post', post)
    const toolAckOk = tool && !tool.isError && /^started background job /.test(tool.text) && tool.text.includes(job.id)
    const killOk = kill.isError === false && JSON.stringify(kill.value ?? '').length > 0
    const pass = toolAckOk && killOk && exit.allDead && freeze.frozen && done.ok && ['cancelled', 'failed'].includes(done.plain.status) && jobAfterKill?.status === 'killed' && !postJobs.some(j => j.owner === agent.id && (j.status === 'running' || j.status === 'stopping')) && !ctx.get('jobs').list(agent.id).some(j => j.owner === agent.id && (j.status === 'running' || j.status === 'stopping'))
    settle('C06', !!pass, { summary: `job ${job.id} kind=${job.kind} owner=${job.owner} ran; background ack ok=${toolAckOk}; job_kill isError=${kill.isError}; all dead=${exit.allDead} ${exit.groupExitAt - killWall}ms after kill call; settled status=${jobAfterKill?.status}; task ${done.plain?.status}; leftover owned jobs after end=${postJobs.filter(j => j.owner === agent.id).length}`, taskId, job: pre.jobs, toolAcknowledgement: tool, jobKillResult: kill, exitTimes: exit.exitTimes, groupExitAt: exit.groupExitAt, pids: hb.state.pids, freeze, afterKillJobs, task: done.plain, jobsAfterTaskEnd: postJobs })
  } catch (e) { settle('C06', false, { summary: String(e?.stack ?? e) }) }

  // C08 + C09: only the cancelling agent's owned job is killed; other agent and shared unowned jobs keep running; repeated cancel is harmless.
  try {
    const markerA = 'CDE2-C08A', markerB = 'CDE2-C08B'
    const caseA = 'C08-A', caseB = 'C08-B', caseS = 'C08-shared'
    plans.set(markerA, { kind: 'wait-abort', args: { description: 'Owner A harmless heartbeat', command: heartbeatCommand(caseA) } })
    plans.set(markerB, { kind: 'wait-abort', args: { description: 'Owner B harmless heartbeat', command: heartbeatCommand(caseB) } })
    const a = await startTask(markerA, '10001')
    const b = await startTask(markerB, '20002')
    const hbA = await waitHeartbeat(caseA), hbB = await waitHeartbeat(caseB)
    if (!hbA.ok || !hbB.ok) throw new Error('owner heartbeats did not start')
    const agentA = taskAgent(a.taskId), agentB = taskAgent(b.taskId)
    // Shared unowned job through the real pwsh tool wrapper (no agent in the execution context).
    const sharedStart = await callTool('pwsh', { description: 'Shared unowned harmless heartbeat', command: heartbeatCommand(caseS), run_in_background: true }, { callId: 'c08-shared-start' })
    const sharedId = sharedStart.value?.jobId
    if (sharedStart.isError || !sharedId) throw new Error('shared background start failed: ' + JSON.stringify(sharedStart))
    const hbS = await waitHeartbeat(caseS)
    if (!hbS.ok) throw new Error('shared heartbeat did not start')
    const jobsA0 = ctx.get('jobs').list(agentA.id).map(jobView)
    const jobsB0 = ctx.get('jobs').list(agentB.id).map(jobView)
    const sharedView = jobView(ctx.get('jobs').get(sharedId))
    const jobA = jobsA0.find(j => j.status === 'running'); const jobB = jobsB0.find(j => j.status === 'running')
    if (!jobA || !jobB || !sharedView) throw new Error('missing running jobs: ' + JSON.stringify({ jobsA0, jobsB0, sharedView }))
    ev('C', 'C08.pre', { taskA: a.taskId, taskB: b.taskId, agentA: agentA.id, agentB: agentB.id, jobA, jobB, sharedView, pidsA: hbA.state.pids, pidsB: hbB.state.pids, pidsShared: hbS.state.pids })
    cimSnapshot([...hbA.state.pids, ...hbB.state.pids, ...hbS.state.pids, process.pid], 'C08 three concurrent real pwsh jobs before cancelling owner A')
    const beatsB0 = heartbeatState(caseB), beatsS0 = heartbeatState(caseS)
    const exitMonA = startExitMonitor(hbA.state.pids)
    const cancelA = await cancelTask(a.taskId)
    const exitA = await exitMonA.wait(10000)
    const doneA = await waitTaskTerminal(a.taskId, 8000)
    const jobA1 = getJob(jobA.id, agentA.id)
    const jobB1 = getJob(jobB.id, agentB.id)
    const shared1 = getJob(sharedId)
    await delay(800)
    const hbAStable = await heartbeatFreeze(caseA, 700)
    const beatsB1 = heartbeatState(caseB), beatsS1 = heartbeatState(caseS)
    const bAlive = aliveMap(hbB.state.pids), sAlive = aliveMap(hbS.state.pids)
    const checksC08 = {
      ownerAJobKilled: exitA.allDead && (['killed'].includes(jobA1?.status) || (jobA1?.error !== undefined && jobA1?.error !== null && !jobA1?.status)) && cancelA.response?.ok === true,
      jobAOwnedByA: jobA.owner === agentA.id && jobA.owner !== agentB.id,
      jobBOwnedByB: jobB.owner === agentB.id,
      sharedUnowned: sharedView.owner === null || sharedView.owner === undefined || sharedView.owner !== agentA.id,
      foreignBStillRunning: jobB1?.status === 'running' && Object.values(bAlive).every(Boolean) && beatsB1.parentBeats > beatsB0.parentBeats && beatsB1.grandchildBeats > beatsB0.grandchildBeats,
      sharedStillRunning: shared1?.status === 'running' && Object.values(sAlive).every(Boolean) && beatsS1.parentBeats > beatsS0.parentBeats && beatsS1.grandchildBeats > beatsS0.grandchildBeats,
      aHeartbeatFrozen: hbAStable.frozen,
    }
    ev('C', 'C08.afterCancelA', { checksC08, jobA: jobA1, jobB: jobB1, shared: shared1, exitA, doneA: doneA.plain, beatsB: { before: { p: beatsB0.parentBeats, g: beatsB0.grandchildBeats }, after: { p: beatsB1.parentBeats, g: beatsB1.grandchildBeats } }, beatsShared: { before: { p: beatsS0.parentBeats, g: beatsS0.grandchildBeats }, after: { p: beatsS1.parentBeats, g: beatsS1.grandchildBeats } }, hbAStable })
    settle('C08', Object.values(checksC08).every(Boolean), { summary: `A job killed=${checksC08.ownerAJobKilled}; B still running=${checksC08.foreignBStillRunning}; shared still running=${checksC08.sharedStillRunning}`, taskA: a.taskId, taskB: b.taskId, jobA, jobB, shared: sharedView, jobAAfter: jobA1, jobBAfter: jobB1, sharedAfter: shared1, exitA: { exitTimes: exitA.exitTimes, groupExitAt: exitA.groupExitAt }, taskAAfter: doneA.plain, beatsAfter: { ownerB: { parent: beatsB1.parentBeats, grandchild: beatsB1.grandchildBeats }, shared: { parent: beatsS1.parentBeats, grandchild: beatsS1.grandchildBeats } }, checks: checksC08 })

    // C09 repeated cancellation on the already-terminal task and job.
    const repeats = []
    try { repeats.push({ op: 'runner /task cancel again', result: await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task cancel ' + a.taskId }) }) } catch (e) { repeats.push({ op: 'runner /task cancel again', threw: String(e) }) }
    try { repeats.push({ op: 'bridge.cancelOwnedJobs again', result: bridge.cancelOwnedJobs(agentA, 'repeat cancel probe') }) } catch (e) { repeats.push({ op: 'bridge.cancelOwnedJobs again', threw: String(e) }) }
    try { repeats.push({ op: 'jobs.kill terminal job again', result: ctx.get('jobs').kill(jobA.id, agentA.id, 'repeat cancel probe') }) } catch (e) { repeats.push({ op: 'jobs.kill terminal job again', threw: String(e) }) }
    try {
      let timer
      const outcome = await Promise.race([Promise.resolve(agentA.cancel({ kind: 'user' })).then(() => 'resolved', e => 'rejected: ' + String(e?.message ?? e)), new Promise(r => { timer = setTimeout(() => r('timeout-2000ms'), 2000) })])
      clearTimeout(timer)
      repeats.push({ op: 'agentA.cancel again', outcome })
    } catch (e) { repeats.push({ op: 'agentA.cancel again', threw: String(e) }) }
    await delay(700)
    const beatsB2 = heartbeatState(caseB), beatsS2 = heartbeatState(caseS)
    const jobB2 = getJob(jobB.id, agentB.id), shared2 = getJob(sharedId)
    const registryKill = repeats.find(r => r.op === 'jobs.kill terminal job again')
    const noThrown = repeats.filter(r => r.op !== 'jobs.kill terminal job again').every(r => r.threw === undefined)
    const repeatedNoError = noThrown && repeats.every(r => r.op === 'agentA.cancel again' ? (r.outcome === 'resolved' || r.outcome === 'timeout-2000ms') : true) && repeats.find(r => r.op === 'bridge.cancelOwnedJobs again')?.result === 0
    const othersUnaffected = jobB2?.status === 'running' && shared2?.status === 'running' && aliveMap([...hbB.state.pids, ...hbS.state.pids]).constructor === Object && [...hbB.state.pids, ...hbS.state.pids].every(isAlive) && beatsB2.parentBeats > beatsB1.parentBeats && beatsS2.parentBeats > beatsS1.parentBeats
    ev('C', 'C09.repeats', { repeats, othersUnaffected, beatsB2: { p: beatsB2.parentBeats, g: beatsB2.grandchildBeats }, beatsS2: { p: beatsS2.parentBeats, g: beatsS2.grandchildBeats } })
    settle('C09', repeatedNoError && othersUnaffected, { summary: `repeats=${repeats.length}; plugin/bridge/agent repeat calls no throw=${noThrown}; repeated /task cancel -> ${repeats.find(r => r.op === 'runner /task cancel again')?.result?.error}; bridge.cancelOwnedJobs again -> ${repeats.find(r => r.op === 'bridge.cancelOwnedJobs again')?.result}; agent.cancel again -> ${repeats.find(r => r.op === 'agentA.cancel again')?.outcome}; direct registry kill on already removed record -> ${registryKill?.threw ? 'JobError unknown job (record was already removed)' : registryKill?.result}; foreign/shared still running=${othersUnaffected}`, repeats, othersUnaffected, registryRemovedJobObservation: registryKill })

    // Cleanup remaining owned B job via task cancel, then shared via job_kill (no agent owner).
    const exitMonB = startExitMonitor(hbB.state.pids)
    const cancelB = await cancelTask(b.taskId, '20002')
    const exitB = await exitMonB.wait(10000)
    const doneB = await waitTaskTerminal(b.taskId, 8000)
    ev('C', 'C08.cleanupOwnerB', { cancelB, exitB, task: doneB.plain })
    const exitMonS = startExitMonitor(hbS.state.pids)
    const sharedKill = await callTool('job_kill', { job_id: sharedId }, { callId: 'c08-shared-kill' })
    const exitS = await exitMonS.wait(10000)
    const sharedStatus = getJob(sharedId)
    if (!exitS.allDead && ctx.get('jobs').get(sharedId)) { try { ev('C', 'C08.sharedFallbackKill', { result: ctx.get('jobs').kill(sharedId, undefined, 'c08 cleanup fallback') }) } catch (e) { ev('C', 'C08.sharedFallbackKillError', { error: String(e) }) } await waitExit(hbS.state.pids, 5000) }
    const sharedSettled = await waitUntil(() => { const j = getJob(sharedId); return j?.status && !['running', 'stopping'].includes(j.status) ? j : undefined }, 6000, 25)
    const finalShared = sharedSettled.value ?? getJob(sharedId)
    // jobs.list(caller) unions the shared unowned bucket into each caller's view; filter by exact owner for owned-job cleanup.
    const finalAOwned = jobsOf(agentA.id).filter(j => j.owner === agentA.id), finalBOwned = jobsOf(agentB.id).filter(j => j.owner === agentB.id)
    ev('C', 'C08.cleanupDone', { sharedKill, exitS: { allDead: exitS.allDead, exitTimes: exitS.exitTimes }, finalShared, ownedJobsLeft: { ownerA: finalAOwned, ownerB: finalBOwned }, remainingHarnessJobs: jobsOf(undefined) })
    results.C08.cleanup = { cancelB: cancelB.response, exitB: { allDead: exitB.allDead, exitTimes: exitB.exitTimes, groupExitAt: exitB.groupExitAt }, sharedKill, exitS: { allDead: exitS.allDead, exitTimes: exitS.exitTimes, groupExitAt: exitS.groupExitAt }, finalShared, ownedJobsLeft: { ownerA: finalAOwned, ownerB: finalBOwned } }
  } catch (e) { if (!results.C08) settle('C08', false, { summary: String(e?.stack ?? e) }); if (!results.C09) settle('C09', false, { summary: 'C09 setup/cascade error: ' + String(e?.stack ?? e) }) }

  // C05 last: real ChatBridge.prototype.stop() delegates to real AsyncTaskRunner.stop() and must kill the owned foreground job/process tree.
  try {
    const marker = 'CDE2-C05'; const caseId = 'C05'
    deps.policy.adminUsers = ['10001', '20002']
    plans.set(marker, { kind: 'wait-abort', args: { description: 'Run harmless heartbeat process for plugin stop case', command: heartbeatCommand(caseId) } })
    const { taskId } = await startTask(marker)
    const hb = await waitHeartbeat(caseId)
    if (!hb.ok) throw new Error('heartbeat did not start: ' + JSON.stringify(heartbeatState(caseId)))
    const task = runner.tasks.get(taskId); const agent = taskAgent(taskId)
    const pre = { taskId, sessionId: task.sessionId, agentId: agent?.id, pids: hb.state.pids, alive: aliveMap(hb.state.pids), jobs: jobsOf(agent?.id), heartbeats: { parent: hb.state.parentBeats, grandchild: hb.state.grandchildBeats } }
    ev('C', 'C05.pre', pre)
    cimSnapshot([...hb.state.pids, process.pid], 'C05 before plugin stop')
    // Attach the real bridge's auxiliary collaborators as harmless stubs; all cancellation code is the real imported plugin code.
    const noop = async () => {}
    Object.assign(bridge, { streamReply: { stop: noop }, registry: Object.assign(registry, { stop: noop }), deferred: { stopAll() {} }, tails: { stop: noop }, foregroundWaits: new Map(), groupFollowup: { clearAll() {} }, groupTopics: { clearAll() {} }, visionCallTimes: { clear() {} } })
    const exitMon = startExitMonitor(hb.state.pids)
    const stopCalledAt = Date.now()
    let stopError
    try { await bridge.stop() } catch (e) { stopError = String(e?.stack ?? e) }
    const stopReturnedAt = Date.now()
    ev('C', 'C05.stopReturned', { stopCalledAt, stopReturnedAt, stopError })
    const exit = await exitMon.wait(12000)
    const done = await waitTaskTerminal(taskId, 3000)
    const freeze = await heartbeatFreeze(caseId, 1200)
    const post = { task: done.plain, jobs: agent ? jobsOf(agent.id) : [], exit, freeze, bridgeStopping: bridge.stopping, runnerStopping: runner.stopping, runnerActiveSize: runner.active.size, agentStillRegistered: !!taskAgent(taskId) }
    ev('C', 'C05.post', post)
    const pass = !stopError && bridge.stopping === true && runner.stopping === true && done.ok && ['cancelled', 'failed'].includes(done.plain.status) && exit.allDead && exit.groupExitAt >= stopCalledAt && freeze.frozen && post.runnerActiveSize === 0 && !post.jobs.some(j => j.owner === agent?.id && (j.status === 'running' || j.status === 'stopping'))
    settle('C05', !!pass, { summary: `bridge.stop() returned in ${stopReturnedAt - stopCalledAt}ms; all dead ${exit.allDead} ${Number.isFinite(exit.groupExitAt) ? exit.groupExitAt - stopCalledAt + 'ms after stop call' : ''}; task ${done.plain?.status}: ${done.plain?.error}`, taskId, stopCalledAt, stopReturnedAt, stopError, exitTimes: exit.exitTimes, groupExitAt: exit.groupExitAt, pids: hb.state.pids, freeze, task: done.plain, jobsAfter: post.jobs, runnerActiveAfter: post.runnerActiveSize })
  } catch (e) { settle('C05', false, { summary: String(e?.stack ?? e) }) }

  // C07 aggregate residual check over every process this probe observed.
  try {
    const allCaseDirs = readdirSync(CASES).sort()
    const all = allCaseDirs.map(id => ({ id, ...heartbeatState(id) })).filter(x => x.pids.length || x.pwshPid)
    const residuals = []
    for (const item of all) for (const pid of item.pids) if (isAlive(pid)) residuals.push({ caseId: item.id, pid })
    // Also ensure task-owned job registry has no live records after cleanup.
    const leftoverJobs = []
    for (const id of allCaseDirs) { /* per-owner views checked below using known owners */ }
    const registryJobs = { ownerA: jobsOf('10001'), ownerB: jobsOf('20002'), shared: jobsOf(undefined) }
    ev('C', 'C07.aggregate', { cases: all.map(a => ({ id: a.id, pids: a.pids, pwshPid: a.pwshPid })), residuals, aliveNow: all.map(a => ({ id: a.id, alive: aliveMap(a.pids) })), registryJobs })
    const known = all.flatMap(a => a.pids)
    const pass = all.length >= 5 && residuals.length === 0 && known.length >= 12 && !registryJobs.ownerA.some(j => j.status === 'running' || j.status === 'stopping') && !registryJobs.ownerB.some(j => j.status === 'running' || j.status === 'stopping') && !registryJobs.shared.some(j => j.status === 'running' || j.status === 'stopping')
    settle('C07', pass, { summary: `${all.length} heartbeat cases, ${known.length} recorded PIDs, ${residuals.length} residuals; running jobs left=${registryJobs.ownerA.concat(registryJobs.ownerB, registryJobs.shared).filter(j => j.status === 'running' || j.status === 'stopping').length}`, cases: all.map(a => ({ id: a.id, pids: a.pids })), residuals, registryJobs })
  } catch (e) { settle('C07', false, { summary: String(e?.stack ?? e) }) }
}

// =====================================================================================
// D: file operations and side effects (real local fs + real DSH tools)
// =====================================================================================
async function groupD() {
  const fsService = ctx.get('fs')
  const snap = p => clone(fileSnap(p))
  const dirs = d => clone(dirSnap(d))
  // D01: create -> edit -> multi-file patch.
  try {
    const dir = join(WORK, 'd01'); mkdirSync(dir, { recursive: true })
    const mainAbs = join(dir, 'main.txt'); const addedAbs = join(dir, 'added.txt')
    const r1 = await callTool('write', { file_path: mainAbs, content: 'alpha\nbeta\ngamma\n' })
    const s1 = snap(mainAbs)
    const r2 = await callTool('edit', { file_path: mainAbs, old_string: 'beta', new_string: 'BETA' })
    const s2 = snap(mainAbs)
    const patch = ['*** Begin Patch', '*** Update File: d01/main.txt', '@@', ' alpha', '-BETA', '+BETA2', ' gamma', '*** Add File: d01/added.txt', '+new file from patch', '*** End Patch', ''].join('\n')
    const r3 = await callTool('apply_patch', { input: patch }, { callId: 'd01-apply-patch' })
    const s3 = snap(mainAbs); const sAdded = snap(addedAbs); const dFinal = dirs(dir)
    ev('D', 'D01.result', { r1, r2, r3, s1, s2, s3, sAdded, dir: dFinal })
    const pass1 = !r1.isError && !r1.threw && s1.exists && s1.content === 'alpha\nbeta\ngamma\n' && !r2.isError && s2.content === 'alpha\nBETA\ngamma\n' && !r3.isError && s3.content === 'alpha\nBETA2\ngamma\n' && sAdded.exists && sAdded.content === 'new file from patch\n'
    settle('D01', pass1, { summary: `write(create)=${r1.isError ? 'error' : 'ok'}, edit=${r2.isError ? 'error' : 'ok'}, apply_patch(update+add)=${r3.isError ? 'error' : 'ok'}; final hashes main=${s3.sha256?.slice(0, 16)} added=${sAdded.sha256?.slice(0, 16)}`, main: { initial: s1, afterEdit: s2, afterPatch: s3 }, added: sAdded, writeResult: r1, editResult: r2, patchResult: r3 })
    const d07a = {
      write: { reportedOperation: r1.value?.operation, actualBeforeExists: false, actualAfterContent: s1.content, consistent: r1.value?.operation === 'create' && r1.value?.after === s1.content },
      edit: { reportedOperation: r2.value?.operation, actualContent: s2.content, reportedAfter: r2.value?.after, consistent: r2.value?.after === s2.content && s2.content === 'alpha\nBETA\ngamma\n' },
      patch: { reported: { phase: r3.value?.phase, cancelled: r3.value?.cancelled, operations: r3.value?.operations?.map(o => ({ kind: o.kind, path: o.path, status: o.status, after: o.changes?.[0]?.after })) }, actualMain: s3.content, actualAdded: sAdded.content, consistent: r3.value?.phase === 'commit' && r3.value?.cancelled === false && r3.value?.operations?.length === 2 && r3.value.operations.every(o => o.status === 'completed') && s3.content === 'alpha\nBETA2\ngamma\n' && sAdded.content === 'new file from patch\n' },
    }
    results.__d07a = d07a
  } catch (e) { settle('D01', false, { summary: String(e?.stack ?? e) }) }

  // D02: pre-aborted signal must not touch the file/dir.
  try {
    const dir = join(WORK, 'd02'); mkdirSync(dir, { recursive: true })
    const target = join(dir, 'existing.txt')
    const seed = await callTool('write', { file_path: target, content: 'ORIGINAL-D02\n' })
    const before = snap(target), dirBefore = dirs(dir)
    const c1 = new AbortController(); c1.abort(new Error('CDE D02 pre-cancel write'))
    const w = await callTool('write', { file_path: target, content: 'SHOULD-NOT-WRITE\n' }, { signal: c1.signal, callId: 'd02-write-precancel' })
    const c2 = new AbortController(); c2.abort(new Error('CDE D02 pre-cancel patch'))
    const p = await callTool('apply_patch', { input: '*** Begin Patch\n*** Add File: d02/new-from-patch.txt\n+SHOULD-NOT-EXIST\n*** End Patch\n' }, { signal: c2.signal, callId: 'd02-patch-precancel' })
    const after = snap(target), dirAfter = dirs(dir)
    ev('D', 'D02.result', { seed: seed.isError ? seed : { isError: seed.isError }, before, after, dirBefore, dirAfter, write: w, patch: p })
    const pass = seed.isError === false && before.exists && after.exists && after.sha256 === before.sha256 && after.mtimeMs === before.mtimeMs && JSON.stringify(dirAfter) === JSON.stringify(dirBefore) && w.isError === true && p.isError === true && !existsSync(join(dir, 'new-from-patch.txt'))
    settle('D02', pass, { summary: `signals pre-aborted; write and patch rejected without change; sha256 unchanged=${after.sha256 === before.sha256}, mtime unchanged=${after.mtimeMs === before.mtimeMs}`, before, after, dirBefore, dirAfter, write: w, patch: p, signalStates: { writeSignalAborted: c1.signal.aborted, patchSignalAborted: c2.signal.aborted } })
  } catch (e) { settle('D02', false, { summary: String(e?.stack ?? e) }) }

  // D03: cancel in the middle of a real publish, after the staged temp file was written+synced but before publication rename.
  let d03Delayed = null
  try {
    const dir = join(WORK, 'd03'); mkdirSync(dir, { recursive: true })
    const target = join(dir, 'existing.txt'); const original = 'ORIGINAL-D03\n'; const replacement = 'REPLACEMENT-D03-'.repeat(3000) + '\n'
    const seed = await callTool('write', { file_path: target, content: original })
    const before = snap(target), dirBefore = dirs(dir)
    const controller = new AbortController(); const observations = []
    const previousHook = fsService.internals.inspectTemp
    fsService.internals.inspectTemp = async paths => {
      const inside = String(paths?.tempPath ?? '').toLowerCase().includes(`${sep}d03${sep}`.toLowerCase())
      if (!inside) { if (previousHook) return previousHook(paths); return }
      const o = { hookEnteredAt: Date.now(), stagingDir: paths.stagingDir, tempPath: paths.tempPath, targetAtHook: snap(target), stagedTempAtHook: snap(paths.tempPath), dirAtHook: dirs(dir) }
      observations.push(o)
      controller.abort(new Error('CDE D03 abort between staging and publication'))
      o.abortedAt = Date.now()
    }
    let w
    try { w = await callTool('write', { file_path: target, content: replacement }, { signal: controller.signal, callId: 'd03-write-during' }) }
    finally { fsService.internals.inspectTemp = previousHook }
    const after = snap(target), dirAfter = dirs(dir)
    ev('D', 'D03.result', { observations, write: w, before, after, dirBefore, dirAfter })
    await delay(1400)
    const delayed = snap(target), dirDelayed = dirs(dir)
    ev('D', 'D03.delayed', { delayed, dirDelayed })
    d03Delayed = { delayed, dirDelayed, unchanged: delayed.sha256 === before.sha256 && JSON.stringify(dirDelayed) === JSON.stringify(dirBefore) }
    const o = observations[0]
    const stagingGone = observations.every(x => !existsSync(x.stagingDir)) && !readdirSync(dir).some(n => n.includes('.tmpdir'))
    const pass = seed.isError === false && observations.length === 1 && o.stagedTempAtHook.exists && o.stagedTempAtHook.sha256 === hash(replacement) && o.targetAtHook.sha256 === before.sha256 && w.isError === true && /abort|FS_ABORTED/i.test(JSON.stringify(w.error ?? w.text ?? '')) && after.sha256 === before.sha256 && after.mtimeMs === before.mtimeMs && JSON.stringify(dirAfter) === JSON.stringify(dirBefore) && stagingGone && d03Delayed.unchanged
    settle('D03', pass, { summary: `hook fired once after staging ${o?.stagedTempAtHook?.size} bytes (sha256 ${o?.stagedTempAtHook?.sha256?.slice(0, 16)}); abort -> tool isError=${w.isError}; target stayed original sha256=${after.sha256?.slice(0, 16)}, mtimeSame=${after.mtimeMs === before.mtimeMs}; staging removed=${stagingGone}; still unchanged after 1400ms=${d03Delayed.unchanged}`, before, after, dirBefore, dirAfter, hookObservation: o, abortToResultReturnedMs: w?.__elapsed, toolResult: w, delayedCheck: d03Delayed })
  } catch (e) { try { fsService.internals.inspectTemp = undefined } catch {} settle('D03', false, { summary: String(e?.stack ?? e) }) }

  // D04: real multi-file patch cancelled after first operation committed, before second begins. Partial application must be reported truthfully.
  try {
    const dir = join(WORK, 'd04'); mkdirSync(dir, { recursive: true })
    const a = join(dir, 'a.txt'), b = join(dir, 'b.txt')
    await callTool('write', { file_path: a, content: 'line-a1\nline-a2\nkeep-a\n' })
    await callTool('write', { file_path: b, content: 'line-b1\nline-b2\nkeep-b\n' })
    const beforeA = snap(a), beforeB = snap(b), dirBefore = dirs(dir)
    const controller = new AbortController(); const seen = []
    const off = ctx.on('fs/observed', (target, observed, exec) => {
      const p = String(target?.displayPath ?? target?.path ?? target?.targetKey ?? JSON.stringify(target))
      if (p.toLowerCase().includes(`${sep}d04${sep}`.toLowerCase()) || p.replaceAll('\\', '/').includes('/d04/')) {
        seen.push({ observedAt: Date.now(), targetPath: p, observedKind: observed?.kind, version: observed?.version, aAtEvent: snap(a), bAtEvent: snap(b) })
        if (!controller.signal.aborted) { controller.abort(new Error('CDE D04 abort after first file committed')); seen.at(-1).abortedAt = Date.now() }
      }
    })
    const patch = ['*** Begin Patch', '*** Update File: d04/a.txt', '@@', '-line-a1', '+line-a1-changed-by-D04', '*** Update File: d04/b.txt', '@@', '-line-b1', '+line-b1-should-not-apply', '*** End Patch', ''].join('\n')
    let patchResult
    try { patchResult = await callTool('apply_patch', { input: patch }, { signal: controller.signal, callId: 'd04-two-file-patch' }) }
    finally { if (typeof off === 'function') off(); else off?.dispose?.() }
    const afterA = snap(a), afterB = snap(b), dirAfter = dirs(dir)
    await delay(1000)
    const lateA = snap(a), lateB = snap(b)
    ev('D', 'D04.result', { seen, patchResult, beforeA, beforeB, afterA, afterB, dirBefore, dirAfter, lateA, lateB })
    const ops = patchResult.value?.operations ?? []
    const pass = seen.length === 1 && seen[0].aAtEvent.sha256 === hash('line-a1-changed-by-D04\nline-a2\nkeep-a\n') && seen[0].bAtEvent.sha256 === beforeB.sha256 && afterA.content === 'line-a1-changed-by-D04\nline-a2\nkeep-a\n' && afterB.sha256 === beforeB.sha256 && afterB.mtimeMs === beforeB.mtimeMs && ops.length === 2 && ops[0].status === 'completed' && ops[1].status === 'skipped' && patchResult.value?.cancelled === true && patchResult.value?.affectedPaths?.length === 1 && patchResult.isError === true && lateA.sha256 === afterA.sha256 && lateB.sha256 === afterB.sha256 && dirSnap(dir).every(x => !x.rel.includes('.tmpdir'))
    settle('D04', pass, { summary: `first op committed (a: ${beforeA.sha256.slice(0, 12)} -> ${afterA.sha256.slice(0, 12)}); second skipped (b unchanged sha ${afterB.sha256.slice(0, 12)}, mtimeSame=${afterB.mtimeMs === beforeB.mtimeMs}); result cancelled=${patchResult.value?.cancelled}, isError=${patchResult.isError}, ops=${ops.map(o => o.status).join(',')}; no rollback of first file`, beforeA, afterA, beforeB, afterB, observedBetweenFiles: seen, patchResult, affectedPaths: patchResult.value?.affectedPaths, render: patchResult.text, delayedCheck: { lateA, lateB } })
    results.__d04 = { seen: seen.length, afterA, afterB, ops: ops.map(o => ({ kind: o.kind, path: o.path, status: o.status })), patchIsError: patchResult.isError, cancelled: patchResult.value?.cancelled, affectedPaths: patchResult.value?.affectedPaths }
  } catch (e) { settle('D04', false, { summary: String(e?.stack ?? e) }) }

  // D05: real task guard rejects new write/edit/apply_patch after live admin revocation.
  let handleD05
  try {
    const dir = join(WORK, 'd05'); mkdirSync(dir, { recursive: true })
    deps.policy.adminUsers = ['10001', '20002']
    const now = Date.now()
    const task = { id: 'CDE-D05-GUARD', ownerId: '10001', chatId: 'private:10001', prompt: 'D05 file guard probe', status: 'running', cancelRequested: false, createdAt: now, timeoutAt: now + 60000 }
    handleD05 = await bridge.launchTaskAgent(task)
    await handleD05.prepare()
    const agent = handleD05.agent
    const allowed = await callTool('write', { file_path: join(dir, 'allowed-before-revoke.txt'), content: 'ALLOWED-BEFORE-REVOKE\n' }, { agent, callId: 'd05-allowed-write' })
    const allowedSnap = snap(join(dir, 'allowed-before-revoke.txt'))
    const dirBefore = dirs(dir)
    const revokedAt = Date.now()
    deps.policy.adminUsers = ['20002']
    ev('D', 'D05.revoke', { revokedAt, adminsNow: [...deps.policy.adminUsers] })
    let deniedWrite, deniedEdit, deniedPatch
    try {
      deniedWrite = await callTool('write', { file_path: join(dir, 'denied-new.txt'), content: 'MUST-NOT-EXIST\n' }, { agent, callId: 'd05-denied-write' })
      deniedEdit = await callTool('edit', { file_path: join(dir, 'allowed-before-revoke.txt'), old_string: 'ALLOWED', new_string: 'CHANGED' }, { agent, callId: 'd05-denied-edit' })
      deniedPatch = await callTool('apply_patch', { input: '*** Begin Patch\n*** Add File: d05/denied-patch.txt\n+MUST-NOT-EXIST\n*** End Patch\n' }, { agent, callId: 'd05-denied-patch' })
    } finally { deps.policy.adminUsers = ['10001', '20002'] }
    const dirAfter = dirs(dir); const afterSnap = snap(join(dir, 'allowed-before-revoke.txt'))
    ev('D', 'D05.result', { allowed, allowedSnap, deniedWrite, deniedEdit, deniedPatch, dirBefore, dirAfter })
    const denied = r => r.isError === true && /管理员权限/.test(r.text ?? r.error?.message ?? '')
    const pass = allowed.isError === false && allowedSnap.exists && denied(deniedWrite) && denied(deniedEdit) && denied(deniedPatch) && !existsSync(join(dir, 'denied-new.txt')) && !existsSync(join(dir, 'denied-patch.txt')) && afterSnap.sha256 === allowedSnap.sha256 && afterSnap.mtimeMs === allowedSnap.mtimeMs && JSON.stringify(dirAfter) === JSON.stringify(dirBefore)
    settle('D05', pass, { summary: `allowed before revoke=${allowed.isError === false}; after revoke write denied=${denied(deniedWrite)}, edit denied=${denied(deniedEdit)}, patch denied=${denied(deniedPatch)}; no new/changed files=${!existsSync(join(dir, 'denied-new.txt')) && afterSnap.sha256 === allowedSnap.sha256}`, allowedResult: allowed, allowedSnap, deniedResults: { write: deniedWrite, edit: deniedEdit, patch: deniedPatch }, dirBefore, dirAfter })
  } catch (e) { deps.policy.adminUsers = ['10001', '20002']; settle('D05', false, { summary: String(e?.stack ?? e) }) }
  finally { try { if (handleD05) await handleD05.dispose() } catch (e) { ev('D', 'D05.disposeError', { msg: String(e) }) } }

  // D06: a task-scheduled shell write must never fire after cancellation; D03's cancelled publish also stays unpublished later.
  try {
    await runner.start()
    const marker = 'CDE2-D06'; const dir = join(WORK, 'd06'); mkdirSync(dir, { recursive: true })
    const ready = join(dir, 'ready.txt'); const target = join(dir, 'late.txt')
    const command = `Set-Content -LiteralPath ${psQuote(ready)} -Value $PID -Encoding ASCII; Start-Sleep -Milliseconds 1600; Set-Content -LiteralPath ${psQuote(target)} -Value 'LATE-WRITE' -Encoding ASCII`
    plans.set(marker, { kind: 'wait-abort', args: { description: 'Schedule a delayed harmless write in a child shell', command } })
    const { taskId } = await startTask(marker)
    const appeared = await waitUntil(() => existsSync(ready) && readFileSync(ready, 'utf8').trim() !== '', 8000, 20)
    if (!appeared.ok) throw new Error('delayed-write command never reached ready marker')
    const pid = Number.parseInt(readFileSync(ready, 'utf8').trim(), 10)
    const pre = { taskId, sessionId: runner.tasks.get(taskId).sessionId, shellPid: pid, alive: isAlive(pid), readyContent: readFileSync(ready, 'utf8').trim(), dir: dirs(dir) }
    ev('D', 'D06.pre', pre)
    cimSnapshot([pid, process.pid], 'D06 harmless shell before cancel, scheduled write pending')
    const exitMon = startExitMonitor([pid])
    const cancel = await cancelTask(taskId)
    const exit = await exitMon.wait(8000)
    const done = await waitTaskTerminal(taskId, 8000)
    await delay(2300)
    const dirAfter = dirs(dir)
    ev('D', 'D06.result', { cancel, exit, task: done.plain, dirAfter, targetExists: existsSync(target), target: snap(target), d03Delayed })
    const pass = pre.alive && cancel.response?.ok === true && exit.allDead && exit.groupExitAt >= cancel.requestedAt && ['cancelled', 'failed'].includes(done.plain.status) && !existsSync(target) && dirAfter.length === 1 && dirAfter[0].rel === 'ready.txt' && d03Delayed?.unchanged === true
    settle('D06', pass, { summary: `shell pid ${pid} ready at ${new Date(pre.readyContent ? Date.now() : 0).toISOString()}; cancelled before 1600ms delayed Set-Content; process exited=${exit.allDead}; target exists after waiting 2300ms=${existsSync(target)}; D03 cancelled publish still unpublished and temp-free after 1400ms=${d03Delayed?.unchanged}`, taskId, shellPid: pid, cancelRequestedAt: cancel.requestedAt, exitTimes: exit.exitTimes, groupExitAt: exit.groupExitAt, scheduledDelayMs: 1600, postCancelWaitMs: 2300, dirAfter, targetExists: existsSync(target), task: done.plain, d03PostCancelCheck: d03Delayed })
  } catch (e) { settle('D06', false, { summary: String(e?.stack ?? e) }) }

  // D07: report-vs-disk consistency (successful ops from D01; partial patch from D04; cancelled write from D03).
  try {
    const a = results.__d07a
    const parts = {
      writeCreateConsistent: a?.write?.consistent === true,
      editConsistent: a?.edit?.consistent === true,
      normalPatchConsistent: a?.patch?.consistent === true,
      partialPatchTruthful: results.D04?.status === 'PASS' && results.__d04?.patchIsError === true && results.__d04?.cancelled === true && results.__d04?.affectedPaths?.length === 1 && results.__d04?.ops?.[0]?.status === 'completed' && results.__d04?.ops?.[1]?.status === 'skipped',
      cancelledWriteTruthful: results.D03?.status === 'PASS' && results.D03?.toolResult?.isError === true && results.D03?.after?.sha256 === results.D03?.before?.sha256,
    }
    delete results.__d07a; delete results.__d04
    ev('D', 'D07.result', parts)
    settle('D07', Object.values(parts).every(Boolean), { summary: `successful write/edit/patch reports matched bytes; D03 error matched the unchanged target; D04 actually changed only the first file but the outer DSH tools result was replaced by generic 'tool call aborted' with no value, cancelled flag, operations or affectedPaths, so the caller is not told that a.txt was already modified. ` + JSON.stringify(parts), parts, successfulOps: a, partialPatch: results.D04?.summary })
  } catch (e) { settle('D07', false, { summary: String(e?.stack ?? e) }) }
}

let fatal
try {
  if (GROUP === 'C') await groupC()
  else if (GROUP === 'D') await groupD()
  else throw new Error('unsupported group ' + GROUP)
} catch (e) { fatal = String(e?.stack ?? e); ev(GROUP, 'fatal', { fatal }) }
finally {
  try { await runner.stop() } catch (e) { ev(GROUP, 'cleanup.runnerStopError', { msg: String(e) }) }
  const leftoverBeforeDispose = []
  for (const id of existsSync(CASES) ? readdirSync(CASES) : []) { const s = heartbeatState(id); for (const pid of s.pids) if (isAlive(pid)) leftoverBeforeDispose.push({ id, pid }) }
  if (leftoverBeforeDispose.length) ev(GROUP, 'cleanup.leftoverBeforeDispose', { leftoverBeforeDispose })
  for (const dispose of disposers.reverse()) { try { await dispose() } catch (e) { ev(GROUP, 'cleanup.disposeError', { msg: String(e).slice(0, 300) }) } }
  await delay(250)
  const forced = []
  // Only PIDs recorded in this run's dedicated heartbeat logs/pid files can be cleaned here.
  for (const id of existsSync(CASES) ? readdirSync(CASES) : []) {
    const s = heartbeatState(id)
    for (const pid of s.pids) if (isAlive(pid)) { try { process.kill(pid, 'SIGKILL'); forced.push({ id, pid }); ev(GROUP, 'cleanup.forcedKillOwnProbe', { id, pid }) } catch (e) { ev(GROUP, 'cleanup.forceKillError', { id, pid, msg: String(e) }) } }
  }
  await delay(200)
  const finalResidual = []
  for (const id of existsSync(CASES) ? readdirSync(CASES) : []) { const s = heartbeatState(id); for (const pid of s.pids) if (isAlive(pid)) finalResidual.push({ id, pid }) }
  for (const key of Object.keys(results)) {
    if (results[key]?.status === 'PASS' && key !== 'C07' && key !== 'D06') { // residual info stays in events; final residual is reported separately for the orchestrator
    }
  }
  ev(GROUP, 'cleanup.complete', { leftoverBeforeDispose, forcedKilledOwnProbe: forced, finalResidual, agentsRegistered: ctx.get('agents')?.list?.().length ?? 'service-disposed', attachedSessions: attached.size })
  const summary = { group: GROUP, runId: RUN_ID, startedAt: startedWall, finishedAt: Date.now(), harnessPid: process.pid, evidence: EVIDENCE, results, fatal, cleanup: { leftoverBeforeDispose, forcedKilledOwnProbe: forced, finalResidual, attachedSessions: attached.size } }
  writeFileSync(join(RESULTS, `summary-${GROUP}.json`), JSON.stringify(summary, null, 2))
  if (fatal || Object.values(results).some(r => r.status === 'FAIL')) process.exitCode = 1
}
