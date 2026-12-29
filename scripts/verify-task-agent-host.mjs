#!/usr/bin/env node
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { createRequire, registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
const [onebot, modules] = process.argv.slice(2)
if (!onebot || !modules) throw Error('usage: node verify-task-agent-host.mjs <onebot-root> <DSH-node_modules>')
const sdk = async name => import(pathToFileURL(join(modules, '@deepseek-ai', name, 'lib/index.js')).href)
const require = createRequire(resolve(modules, '../package.json'))
const hook = registerHooks({
  resolve(spec, context, next) {
    if (spec === 'ws') return { shortCircuit:true, url:'data:text/javascript,' + encodeURIComponent("export default class Disabled { constructor(){throw Error('no network')} } export {Disabled as WebSocketServer}") }
    if (spec.startsWith('@deepseek-ai/') && context.parentURL?.startsWith(pathToFileURL(resolve(onebot)).href + '/')) {
      return { shortCircuit: true, url: pathToFileURL(require.resolve(spec)).href }
    }
    if (spec === '@napi-rs/canvas') return { shortCircuit:true, url:'data:text/javascript,' + encodeURIComponent("export const GlobalFonts = {}; export function createCanvas(){ throw Error('no rendering') } export { createCanvas as loadImage }") }
    return next(spec, context)
  },
})
const { ChatBridge } = await import(pathToFileURL(join(onebot, 'lib/bridge.js')).href).finally(() => hook.deregister())
const { Context } = await sdk('cordis')
const { defineTool } = await sdk('dsh-tools')
const ctx = new Context()
let streams = 0
ctx.provide('llm', {
  async prepareCall(config) {
    return { config, adapterDefaults:{}, async *stream() {
      assert.equal(++streams, 1)
      const block = { type:'tool-call', id:'waiting', name:'probe_wait', arguments:'{}' }
      yield { type:'block-start', index:0, blockType:'tool-call' }
      yield { type:'tool-call-delta', index:0, id:block.id, name:block.name, argumentsDelta:block.arguments }
      yield { type:'block-end', index:0, block }
      yield { type:'finish', reason:{kind:'tool-calls'} }
    }}
  }
})
const disposers = [], handles = [], executed = [], attached = new Set()
const cwd = await mkdtemp(join(tmpdir(), 'task-agent-'))
const workspace = {
  attachSession(id) { attached.add(id) },
  detachSession(id) { attached.delete(id) },
}
try {
  for (const name of ['dsh-session-data-persisted','dsh-session-store','dsh-session-projection','dsh-agent','dsh-jobs-local','dsh-system-prompt','dsh-tools','dsh-tool-registry-native','dsh-tool-jobs','dsh-agent-loop']) {
    const mod = await sdk(name)
    const fiber = ctx.plugin(mod.default ?? mod)
    disposers.push(() => fiber.dispose())
    await fiber.await()
  }
  disposers.push(ctx.tools.register(defineTool({
    name: 'probe_noop', description: 'In-memory test', parameters: {},
    output: { schema: { type:'object', additionalProperties:true }, render: () => [{type:'text',text:'ok'}] },
    execute(args, exec) { executed.push(exec.agent.id); return { ok:true } },
  })))
  const deps = {
    agents: ctx.agents, ctx, policy: { adminUsers:['10001','20002'] },
    connection: { selfId:'bot-01', socket:{ id:'offline-socket-1' }, accountGeneration:1 }, config:{}, log() {},
    workspaceRegistry: { resolveByPath: () => workspace, create() { throw Error('unexpected') } },
  }
  const originalSocket = deps.connection.socket
  const bridge = Object.assign(Object.create(ChatBridge.prototype), {
    deps, stopping: false, registry: { effectiveCwd: () => cwd, modelWiring: () => ({provider:'offline',model:'probe'}) },
  })
  const tasks = new Map()
  async function launch(id, chatId = 'private:' + id) {
    const createdAt = Date.now()
    const task = { id:'task-' + id, ownerId:id, chatId, prompt:'test',
      status:'running', createdAt, timeoutAt:createdAt + 60_000 }
    const handle = await bridge.launchTaskAgent(task)
    handles.push(handle)
    tasks.set(handle.agent, task)
    await handle.prepare()
    assert.equal(ctx.agents.get(handle.sessionId), handle.agent)
    assert(attached.has(handle.sessionId))
    return handle.agent
  }
  const a = await launch('10001'), b = await launch('20002')
  let serial = 0
  async function check(agent, denied) {
    const allowed = !denied
    const before = executed.length
    const { results } = await ctx.tools.execute({
      agent, calls: [{ id:'call-' + ++serial, name:'probe_noop', arguments:'{}' }],
      signal:new AbortController().signal,
    })
    const { result } = results[0]
    assert.equal(result.isError, !allowed)
    if (!allowed) assert.match(result.error.message, denied)
    assert.deepEqual(executed.slice(before), allowed ? [agent.id] : [])
  }
  const entered = Promise.withResolvers()
  const taskA = handles[0]
  let commits = 0
  let observedAbort = false
  disposers.push(ctx.tools.register(defineTool({
    name: 'probe_wait', description: 'Wait for cancellation without committing', parameters: {},
    output: { schema: { type:'object', additionalProperties:true }, render: () => [{type:'text',text:'ok'}] },
    async execute(args, exec) {
      assert.equal(exec.agent.id, a.id)
      assert.equal(exec.signal.aborted, false)
      entered.resolve()
      await new Promise(resolve => {
        const timer = setTimeout(resolve, 2500)
        exec.signal.addEventListener('abort', () => {
          clearTimeout(timer)
          resolve()
        }, {once:true})
      })
      observedAbort = exec.signal.aborted
      if (!observedAbort) commits++
      return { ok: !observedAbort }
    },
  })))
  await check(a)
  taskA.start()
  const waiting = taskA.whenIdle()
  await Promise.race([entered.promise, waiting.then(() => {throw Error('waiting tool did not start')})])
  // No direct cancel or abort in this fixture. The bridge observes the policy
  // change, cancels the ReactLoopAgent and the loop propagates its own signal.
  assert.equal(tasks.get(a).cancelRequested, undefined)
  deps.policy.adminUsers = ['20002']
  await waiting
  assert.equal(tasks.get(a).authorityLost, true)
  assert.equal(tasks.get(a).cancelRequested, true)
  assert.equal(tasks.get(a).runtimeContext.lifecycle, 'cancelling')
  assert.equal(streams, 1)
  assert.equal(observedAbort, true)
  assert.equal(commits, 0)
  await check(a, /取消/)
  await check(b)
  await check(await launch('30003'), /管理员权限/)
  await assert.rejects(launch('20002', 'group:90009'), /来源身份/)
  await assert.rejects(launch('20002', 'private:30003'), /来源身份/)
  deps.connection.accountGeneration++
  await check(b, /账号代际/)
  deps.connection.accountGeneration--
  deps.connection.socket = { id:'offline-socket-2' }
  await check(b, /连接代际/)
  deps.connection.socket = originalSocket
  deps.connection.selfId = 'bot-02'
  await check(b, /账号身份/)

  const jobs = ctx.get('jobs')
  assert(jobs && typeof jobs.start === 'function', 'DSH jobs registry must be mounted for background-job cancellation acceptance')
  const detachProbeController = jobs.attachController('xiaoman-task-host-probe')
  let backgroundJobAbortObserved = false
  const backgroundJobId = jobs.start({
    kind: 'probe', label: 'task-owned background cancellation', owner: b.agent.id,
    run() {
      const controller = new AbortController()
      const done = new Promise(resolve => controller.signal.addEventListener('abort', () => {
        backgroundJobAbortObserved = true
        resolve({ status: 'killed', detail: 'task cancellation observed' })
      }, { once: true }))
      return { cancel: reason => controller.abort(reason), done }
    },
  })
  assert.equal(jobs.get(backgroundJobId, b.agent.id).status, 'running')
  await b.cancel({ kind: 'user' })
  const backgroundJob = await jobs.wait(backgroundJobId, 5000, b.agent.id)
  assert.equal(backgroundJob.status, 'killed')
  assert.equal(backgroundJobAbortObserved, true)
  assert.equal(tasks.get(b).runtimeContext.lifecycle, 'cancelling')
  await b.dispose()
  detachProbeController()

  assert.equal(ctx.agents.list().length, handles.length - 1)
  assert.deepEqual(executed, [a.id,b.id,b.id])
} finally {
  try {
    for (const handle of handles.reverse()) {
      await handle.dispose()
      assert.equal(ctx.sessions.get(handle.sessionId), undefined)
      assert.equal(ctx.agents.get(handle.sessionId), undefined)
    }
    assert.equal(attached.size,0)
  } finally {
    for (const dispose of disposers.reverse()) await dispose()
    await rm(cwd, {recursive:true, force:true})
  }
}
console.log('[task-agent-host] real AgentRegistry, AgentLoop, ChatBridge: 3 agents, 8 calls, 3 allowed tool executions, 5 tool dispatches denied, 2 invalid origins rejected before Agent creation, 1 in-flight policy cancellation with zero commits, 1 Agent-owned background job killed and awaited, cleanup passed')
