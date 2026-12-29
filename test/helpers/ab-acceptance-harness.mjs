// Deterministic acceptance harness for RuntimeContext / background task A+B.
// Real modules: shared/runtime-context.mjs, overlay bridge.js, task-profile.js,
// task-workspace.js, async-task-runner.js, connection.js. Only the DSH host
// (AgentRegistry / ToolsService / JobRegistry / WorkspaceRegistry / model) and
// the OneBot transport peer are controlled fakes.
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { AsyncTaskRunner } from '../../overlay/dsh-onebot-qq/lib/async-task-runner.js'
import { createRuntimeContextV1, validateRuntimeContextV1, transitionRuntimeContextV1 } from '../../shared/runtime-context.mjs'

export { createRuntimeContextV1, validateRuntimeContextV1, transitionRuntimeContextV1 }

export async function loadChatBridge() {
  const url = new URL('../../overlay/dsh-onebot-qq/lib/bridge.js', import.meta.url)
  const stubs = new Map()
  for (const [, names, spec] of readFileSync(url, 'utf8').matchAll(/^(?:import|export)\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/gm)) {
    if (spec.startsWith('node:') || ['./task-profile.js', './task-workspace.js'].includes(spec)) continue
    if (!stubs.has(spec)) stubs.set(spec, new Set())
    for (const name of names.split(',')) {
      const exported = name.trim().split(/\s+as\s+/)[0]
      if (exported) stubs.get(spec).add(exported)
    }
  }
  const runtimeContextUrl = new URL('../../shared/runtime-context.mjs', import.meta.url).href
  const hook = registerHooks({
    resolve(spec, context, next) {
      if (spec.endsWith('/shared/runtime-context.mjs') || spec === '../../../../../shared/runtime-context.mjs')
        return { shortCircuit: true, url: runtimeContextUrl }
      if (context.parentURL !== url.href || !stubs.has(spec)) return next(spec, context)
      const source = [...stubs.get(spec)].map(name => {
        if (name === 'SessionId') return 'export const SessionId = id => id'
        if (name === 'createUserMessage') return 'export const createUserMessage = spec => spec'
        if (name === 'installModelSelection') return 'export function installModelSelection() {}'
        return 'export function ' + name + '() { throw Error("unexpected dependency") }'
      }).join('\n')
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) }
    },
  })
  try { return (await import(url.href)).ChatBridge } finally { hook.deregister() }
}

export function deferred() { return Promise.withResolvers() }
export async function flush(turns = 8) { for (let i = 0; i < turns; i++) await new Promise(resolve => setImmediate(resolve)) }
export async function waitFor(predicate, { timeout = 3000, label = 'condition' } = {}) {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeout) throw new Error('timeout waiting for ' + label)
    await new Promise(resolve => setTimeout(resolve, 2))
  }
}
export function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)) }
// Runner timers are unref'd (host-friendly). Keep the event loop alive only
// while a test awaits a runner timer-driven outcome.
export async function settle(promise) {
  const keep = setInterval(() => {}, 50)
  try { return await promise } finally { clearInterval(keep) }
}

let nextSocketId = 1
export function makeSocket() {
  const sent = []
  const socket = {
    id: 'socket-' + (nextSocketId++),
    readyState: 1,
    sent,
    lastEcho: '',
    send(raw) { sent.push(raw); try { this.lastEcho = JSON.parse(raw).echo } catch {} },
    close() { this.readyState = 2 },
    terminate() { this.readyState = 3 },
  }
  return socket
}

/**
 * Build a real ChatBridge prototype instance + real AsyncTaskRunner wiring
 * copied from the bridge constructor (asserted by the wiring regression).
 */
export function createHarness(ChatBridge, { admins = ['10001', '20002'], timeoutMs = 60_000, maxConcurrent = 2, maxQueued = 8, stateFile = '', connection, now } = {}) {
  const cwd = process.cwd()
  const logs = []
  const sent = []
  const jobKills = []
  const jobLists = []
  const records = []
  const workspace = {
    attached: new Set(),
    attachCalls: 0, detachCalls: 0,
    attachSession(id) { this.attachCalls++; this.attached.add(id) },
    detachSession(id) { this.detachCalls++; this.attached.delete(id) },
  }
  const control = { createGate: null, autoResolveOnCancel: true }
  const killedJobs = new Set()
  const jobs = {
    list(owner) {
      jobLists.push(owner)
      // Mirrors LocalJobRegistry.kill: a requested running Job moves to stopping.
      return [
        { id: 'owned-job', owner, status: killedJobs.has('owned-job') ? 'stopping' : 'running' },
        { id: 'foreign-job', owner: 'other-session', status: 'running' },
        { id: 'unowned-job', status: 'running' },
        { id: 'stopping-job', owner, status: 'stopping' },
      ]
    },
    kill(id, owner, reason) { killedJobs.add(id); jobKills.push({ id, owner, reason }); return 'requested' },
  }
  const conn = connection ?? { selfId: 'bot-01', socket: makeSocket(), accountGeneration: 7, connected: true }
  const deps = {
    config: { asyncTasksEnabled: true, asyncTasksTimeoutMs: timeoutMs, asyncTasksMaxConcurrent: maxConcurrent, asyncTasksMaxQueued: maxQueued, mediaDir: '' },
    policy: { adminUsers: [...admins] },
    connection: conn,
    ctx: { get(name) { return name === 'jobs' ? jobs : undefined } },
    log(level, message) { logs.push({ level, message }) },
    agents: {
      async create({ sessionId, setup }) {
        if (control.createGate) await control.createGate.promise
        const rec = {
          sessionId, agent: null, guards: [], followups: 0, lastMessage: null, cancels: [], disposed: 0,
          started: false, abort: new AbortController(), idle: deferred(), guardDisposeCalls: 0,
        }
        const agent = {
          id: 'agent-' + sessionId,
          session: { id: sessionId, header: { cwd } },
          ctx: { get(name) { return name === 'jobs' ? jobs : undefined } },
          followup(message) { rec.started = true; rec.followups += 1; rec.lastMessage = message },
          whenIdle() { return rec.idle.promise },
          cancel(cause) {
            rec.cancels.push(cause)
            try { rec.abort.abort(cause) } catch {}
            // Cooperative fake Agent: cancellation settles the idle wait.
            if (control.autoResolveOnCancel !== false) rec.idle.resolve({ kind: 'cancelled' })
            return Promise.resolve()
          },
        }
        rec.agent = agent
        if (typeof now === 'function') rec.createdAt = now()
        const agentCtx = {
          tools: {
            get() { return undefined },
            guard(fn) { rec.guards.push(fn); return () => { rec.guardDisposeCalls += 1 } },
          },
        }
        records.push(rec)
        await setup(agentCtx, agent)
        rec.handle = { agent, dispose: async () => { rec.disposed += 1 } }
        return rec.handle
      },
    },
    workspaceRegistry: {
      async resolveByPath(p) { if (p !== cwd) return undefined; return workspace },
      async create() { throw new Error('unexpected workspace create') },
    },
  }
  const bridge = Object.assign(Object.create(ChatBridge.prototype), {
    deps, stopping: false,
    registry: { effectiveCwd: () => cwd, modelWiring: () => ({}), chats: new Map(), bySession: new Map(), async stop() { this.stopped = true } },
    sendToChat: async (chatId, text, options) => { sent.push({ chatId, text, options }); return ['msg-' + sent.length] },
    // Minimal stop() collaborators for prototype instances (constructor not run).
    deferred: { stopAll() {} },
    tails: { stop: async () => {} },
    groupFollowup: { clearAll() {} },
    groupTopics: { clearAll() {} },
    visionCallTimes: new Map(),
  })
  if (typeof now === 'function') bridge.asyncTasksNow = now
  // Same options as the production bridge constructor (see bridge.js).
  bridge.asyncTasks = new AsyncTaskRunner({
    sendToChat: (chatId, text, options) => bridge.sendToChat(chatId, text, options),
    log: (level, message) => deps.log(level, message),
    stateFile: stateFile || (deps.config.mediaDir ? join(deps.config.mediaDir, 'onebot-async-tasks.json') : ''),
    settings: {
      enabled: deps.config.asyncTasksEnabled === true,
      maxConcurrent: deps.config.asyncTasksMaxConcurrent,
      maxQueued: deps.config.asyncTasksMaxQueued,
      timeoutMs: deps.config.asyncTasksTimeoutMs,
      maxPromptChars: deps.config.asyncTasksMaxPromptChars,
      maxResultChars: deps.config.asyncTasksMaxResultChars,
    },
    getAdminUsers: () => deps.policy?.adminUsers ?? [],
    launchAgent: task => bridge.launchTaskAgent(task),
    canNotify: () => deps.connection.connected === true,
    transitionRuntimeContext: transitionRuntimeContextV1,
    validateEventContext: (context, task, sessionId) => {
      const c = deps.connection
      if (!c?.connected || !c.socket || !Number.isSafeInteger(c.accountGeneration)) return false
      const accountId = String(c.selfId ?? '')
      if (!accountId) return false
      return validateRuntimeContextV1(context, {
        channel: 'qq', actorId: task.ownerId, conversationId: task.chatId,
        sessionId, sessionGeneration: 1, taskId: task.id, lifecycle: 'running',
        accountId, accountGeneration: c.accountGeneration,
      }).ok
    },
    ...(typeof now === 'function' ? { now } : {}),
  })
  const launchTaskAgent = bridge.launchTaskAgent.bind(bridge)
  bridge.launchTaskAgent = async task => {
    const handle = await launchTaskAgent(task)
    const rec = records.find(item => item.sessionId === handle.sessionId)
    if (rec) rec.bridgeHandle = handle
    return handle
  }

  const harness = {
    bridge, deps, conn, workspace, jobs, logs, sent, jobKills, jobLists, records, control, cwd,
    runner: bridge.asyncTasks,
    command(text, { chatId = 'private:10001', userId = '10001' } = {}) {
      return bridge.asyncTasks.tryHandleCommand({ chatId, userId, text, fromGroup: String(chatId).startsWith('group:') })
    },
    commandThroughRouter(text, { chatId = 'private:10001', userId = '10001', nickname = 'tester' } = {}) {
      return bridge.tryHandleCommand(chatId, text, userId, nickname)
    },
    dispatch(rec, { signal, agent } = {}) {
      const exec = { agent: agent ?? rec.agent, signal: signal ?? rec.abort.signal }
      for (const guard of rec.guards) {
        const denial = guard(exec)
        if (denial !== undefined) return denial
      }
      return undefined
    },
    emitTaskEvent(rec, event) {
      bridge.onSessionEvent({ id: rec.sessionId }, event)
    },
    task(id) { return bridge.asyncTasks.tasks.get(id) },
    async stop() {
      await bridge.asyncTasks.stop()
      for (const rec of records) if (rec.idle && !rec.cancelled) rec.idle.resolve({ kind: 'cancelled' })
    },
  }
  return harness
}
