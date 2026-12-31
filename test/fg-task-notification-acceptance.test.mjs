// R3 F 验收探针：真实 AsyncTaskRunner / ChatBridge 任务装配 / OutboundPipeline，
// 模拟 OneBot transport + 临时持久化目录 + 可控 handle。不连接真实 QQ，不发真实消息。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'
import { createRuntimeContextV1 } from '../shared/runtime-context.mjs'
import { loadOutboundSandbox } from './helpers/onebot-outbound-sandbox.mjs'

const { OutboundPipeline } = await loadOutboundSandbox()
const OWNER = '10001'
const CHAT = 'private:' + OWNER
const ACCOUNT_A = '50001'
const ACCOUNT_B = '60002'

async function loadChatBridge() {
  const url = new URL('../overlay/dsh-onebot-qq/lib/bridge.js', import.meta.url)
  const source = readFileSync(url, 'utf8')
  const keep = new Set(['./task-profile.js', './task-workspace.js', './async-task-runner.js'])
  const stubs = new Map()
  for (const [, names, spec] of source.matchAll(/^(?:import|export)\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/gm)) {
    if (spec.startsWith('node:') || keep.has(spec)) continue
    if (!stubs.has(spec)) stubs.set(spec, new Set())
    for (const name of names.split(',')) {
      const exported = name.trim().split(/\s+as\s+/)[0]
      if (exported) stubs.get(spec).add(exported)
    }
  }
  const runtimeContextUrl = new URL('../shared/runtime-context.mjs', import.meta.url).href
  const hook = registerHooks({
    resolve(spec, context, next) {
      if (spec.endsWith('/shared/runtime-context.mjs') || spec === '../../../../../shared/runtime-context.mjs')
        return { shortCircuit: true, url: runtimeContextUrl }
      if (context.parentURL !== url.href || !stubs.has(spec)) return next(spec, context)
      const moduleSource = [...stubs.get(spec)].map(name => {
        if (name === 'SessionId') return 'export const SessionId = id => id'
        if (name === 'createUserMessage') return 'export const createUserMessage = spec => spec'
        if (name === 'installModelSelection') return 'export function installModelSelection() {}'
        return 'export function ' + name + '() { throw Error("unexpected peripheral dependency during FG acceptance") }'
      }).join('\n')
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(moduleSource) }
    },
  })
  try { return (await import(url.href)).ChatBridge } finally { hook.deregister() }
}
const ChatBridge = await loadChatBridge()

class FakeOneBotTransport {
  constructor(accountId = ACCOUNT_A) {
    this.connected = true
    this.selfId = accountId
    this.accountGeneration = 1
    this.socket = { id: 'synthetic-socket-' + this.accountGeneration }
    this.calls = []
    this.manual = false
    this.omitMessageIdOnce = false
    this.pending = []
    this.nextMessageId = 1
  }
  call(action, params) {
    if (!this.connected) return Promise.reject(new Error('synthetic OneBot transport offline'))
    const record = { action, params, accountId: this.selfId, accountGeneration: this.accountGeneration }
    this.calls.push(record)
    if (action !== 'send_msg') return Promise.resolve({})
    if (this.manual) return new Promise((resolve, reject) => this.pending.push({ resolve, reject, record }))
    if (this.omitMessageIdOnce) { this.omitMessageIdOnce = false; return Promise.resolve({}) }
    return Promise.resolve({ message_id: this.nextMessageId++ })
  }
  switchAccount(accountId) {
    this.accountGeneration += 1
    this.selfId = accountId
    this.socket = { id: 'synthetic-socket-' + this.accountGeneration }
  }
  disconnect() {
    this.connected = false
    this.accountGeneration += 1
    this.socket = undefined
    const pending = this.pending.splice(0)
    for (const item of pending) item.reject(new Error('synthetic OneBot WS closed while awaiting receipt'))
  }
  reconnect(accountId = this.selfId) {
    this.accountGeneration += 1
    this.connected = true
    this.selfId = accountId
    this.socket = { id: 'synthetic-socket-' + this.accountGeneration }
  }
}

function createOutbound(transport) {
  return new OutboundPipeline({
    getChat: () => undefined,
    connected: () => transport.connected,
    selfId: () => transport.selfId,
    call: (action, params) => transport.call(action, params),
    recovery: undefined,
    groupMaySend: () => true,
    onGroupSendFailure: () => {},
    isStopping: () => false,
    log: () => {},
    trace: () => {},
    config: { outboundDefenseEnabled: false, textImageThreshold: 0, sensitivePatterns: [] },
  })
}

function makeBridgeRunner({ dir, transport, outbound, launchAgent, overrides = {} }) {
  const deps = {
    config: {
      mediaDir: dir, botQQ: transport.selfId,
      asyncTasksEnabled: true, asyncTasksMaxConcurrent: 1, asyncTasksMaxQueued: 2,
      asyncTasksTimeoutMs: 60_000, asyncTasksMaxPromptChars: 8000, asyncTasksMaxResultChars: 3500,
      ...overrides,
    },
    policy: { adminUsers: [OWNER] },
    connection: transport,
    log: () => {},
  }
  const bridge = Object.assign(Object.create(ChatBridge.prototype), { deps, stopping: false })
  bridge.sendToChat = (chatId, text, options) => outbound.sendToChat(chatId, text, options)
  bridge.asyncTasks = bridge.createAsyncTaskRunner()
  // The real launchTaskAgent issues RuntimeContextV1 after Agent creation. The
  // synthetic handle stands in for Step 4's Agent, so attach the same trusted
  // envelope here to keep the bridge's real event validator in the probe.
  bridge.launchTaskAgent = async task => {
    const handle = await launchAgent(task)
    task.runtimeContext = createRuntimeContextV1({
      actor: { id: task.ownerId, source: 'qq-private' },
      channel: 'qq',
      conversation: { id: task.chatId, kind: 'private' },
      account: { id: transport.selfId, generation: transport.accountGeneration },
      session: { id: handle.sessionId, generation: 1 },
      task: { id: task.id, createdAt: task.createdAt, deadlineAt: task.timeoutAt },
      lifecycle: 'running',
    })
    return handle
  }
  return { bridge, runner: bridge.asyncTasks }
}

function controlledHandle(sessionId) {
  const idle = Promise.withResolvers()
  return {
    sessionId,
    started: false,
    cancelled: [],
    disposed: 0,
    start() { this.started = true },
    whenIdle() { return idle.promise },
    cancel(cause) { this.cancelled.push(cause); idle.resolve() },
    finish() { idle.resolve() },
    async dispose() { this.disposed += 1 },
  }
}

const tick = () => new Promise(resolve => setImmediate(resolve))
async function waitFor(condition, label, timeoutMs = 2500) {
  const started = Date.now()
  while (!condition()) {
    if (Date.now() - started > timeoutMs) throw new Error('timeout waiting for ' + label)
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}
const sendText = record => (Array.isArray(record.params?.message) ? record.params.message : [])
  .filter(segment => segment?.type === 'text').map(segment => String(segment.data?.text ?? '')).join('')
const sends = transport => transport.calls.filter(record => record.action === 'send_msg')
  .map(record => ({ ...record, text: sendText(record) }))
const notifications = transport => sends(transport).filter(record => /后台任务 \[T\d+\]/.test(record.text))
async function readTask(stateFile, id = 'T1') {
  const state = JSON.parse(await readFile(stateFile, 'utf8'))
  return state.tasks.find(item => item.id === id)
}
async function cleanup(runner, dir) {
  try { await runner?.stop() } catch {}
  await rm(dir, { recursive: true, force: true })
}
async function startTask(runner, handleOrGetter, prompt = '合成任务输入') {
  const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + prompt })
  assert.equal(accepted.ok, true, 'synthetic task accepted')
  const handle = typeof handleOrGetter === 'function' ? handleOrGetter() : handleOrGetter
  await waitFor(() => handle.started, 'synthetic handle start')
  return runner.tasks.get(accepted.taskId)
}

test('F01 正常任务完成通知：真实 runner→outbound→模拟 transport，并落盘 sent-confirmed', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f01-'))
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f01')
  const { runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = await startTask(runner, handle)
  runner.onSessionEvent(handle.sessionId, { seq: 1, type: 'turn/start', data: { turn: 1 } })
  runner.onSessionEvent(handle.sessionId, { seq: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '合成完成结果-42' }] } } })
  runner.onSessionEvent(handle.sessionId, { seq: 3, type: 'turn/end', data: { reason: { kind: 'completed' } } })
  handle.finish()
  await waitFor(() => task.deliveryState === 'sent-confirmed', 'F01 sent-confirmed')
  await runner.flush()
  const notes = notifications(transport)
  assert.equal(notes.length, 1)
  assert.equal(notes[0].accountId, ACCOUNT_A)
  assert.match(notes[0].text, /后台任务 \[T1\] 纯对话回复/)
  assert.match(notes[0].text, /合成完成结果-42/)
  assert.deepEqual(sends(transport).map(item => item.text.includes('已接单') ? 'receipt' : 'notification'), ['receipt', 'notification'])
  assert.equal(task.status, 'completed')
  assert.equal(task.outcome, 'chat-complete')
  assert.equal(task.delivery, 'sent')
  assert.equal(task.notified, true)
  const disk = await readTask(join(dir, 'onebot-async-tasks.json'))
  assert.equal(disk.status, 'completed')
  assert.equal(disk.deliveryState, 'sent-confirmed')
  assert.equal(disk.notified, true)
})

test('F02 任务取消通知：运行中取消→cancelled→一条取消通知', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f02-'))
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f02')
  const { runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = await startTask(runner, handle, '合成可取消任务')
  const reply = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel T1' })
  assert.equal(reply.ok, true)
  assert.equal(reply.status, 'cancelling')
  await task._done
  await waitFor(() => task.deliveryState === 'sent-confirmed', 'F02 sent-confirmed')
  await runner.flush()
  assert.equal(task.status, 'cancelled')
  assert.equal(handle.cancelled.length, 1)
  assert.equal(handle.cancelled[0].kind, 'user')
  const notes = notifications(transport)
  assert.equal(notes.length, 1)
  assert.match(notes[0].text, /后台任务 \[T1\] 已取消/)
  const disk = await readTask(join(dir, 'onebot-async-tasks.json'))
  assert.equal(disk.status, 'cancelled')
  assert.equal(disk.deliveryState, 'sent-confirmed')
})

test('F03 任务失败通知：turn/end error→failed→一条失败通知', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f03-'))
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f03')
  const { runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = await startTask(runner, handle, '合成失败任务')
  runner.onSessionEvent(handle.sessionId, { seq: 1, type: 'turn/end', data: { reason: { kind: 'error', error: { message: '合成上游错误-503' } } } })
  handle.finish()
  await waitFor(() => task.deliveryState === 'sent-confirmed', 'F03 sent-confirmed')
  await runner.flush()
  assert.equal(task.status, 'failed')
  assert.equal(task.notified, true)
  const notes = notifications(transport)
  assert.equal(notes.length, 1)
  assert.match(notes[0].text, /后台任务 \[T1\] 执行失败/)
  assert.match(notes[0].text, /合成上游错误-503/)
  const disk = await readTask(join(dir, 'onebot-async-tasks.json'))
  assert.equal(disk.status, 'failed')
  assert.equal(disk.deliveryState, 'sent-confirmed')
})

test('F04 发送前撤销管理员：claim 期间撤权，真实 transport 不收到通知并落盘 suppressed-policy', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f04-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f04')
  const { bridge, runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = await startTask(runner, handle, '合成撤权任务')
  runner.onSessionEvent(handle.sessionId, { seq: 1, type: 'turn/start', data: { turn: 1 } })
  runner.onSessionEvent(handle.sessionId, { seq: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '撤权后不应发出的结果' }] } } })
  runner.onSessionEvent(handle.sessionId, { seq: 3, type: 'turn/end', data: { reason: { kind: 'completed' } } })
  const gate = Promise.withResolvers()
  const entered = Promise.withResolvers()
  const originalPersist = runner._persistNow.bind(runner)
  let paused = false
  runner._persistNow = async () => {
    if (!paused && task.deliveryState === 'claimed') { paused = true; entered.resolve(); await gate.promise }
    return originalPersist()
  }
  handle.finish()
  await entered.promise
  assert.equal(task.deliveryState, 'claimed')
  bridge.deps.policy.adminUsers = []
  gate.resolve()
  await task._done
  await waitFor(() => task.deliveryState === 'suppressed-policy', 'F04 suppressed-policy')
  await runner.flush()
  assert.equal(task.status, 'completed')
  assert.deepEqual(notifications(transport), [])
  assert.equal(sends(transport).length, 1, 'only the earlier receipt was sent')
  const disk = await readTask(stateFile)
  assert.equal(disk.deliveryState, 'suppressed-policy')
  assert.equal(disk.delivery, 'blocked')
  assert.equal(disk.notified, true)
})

test('F05 发送过程中连接断开：在途 send_msg 失联→outcome-unknown，重连不自动重发', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f05-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f05')
  const { runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = await startTask(runner, handle, '合成断线任务')
  runner.onSessionEvent(handle.sessionId, { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '断线时的完成结果' }] } } })
  transport.manual = true
  handle.finish()
  await waitFor(() => transport.pending.length === 1, 'F05 in-flight send_msg')
  assert.equal(transport.pending[0].record.accountId, ACCOUNT_A)
  await runner.flush()
  assert.equal((await readTask(stateFile)).deliveryState, 'claimed', 'claim is durable before transport receipt')
  transport.disconnect()
  await task._done
  await waitFor(() => task.deliveryState === 'outcome-unknown', 'F05 outcome-unknown')
  await runner.flush()
  assert.equal(task.delivery, 'failed')
  assert.equal(task.notified, true)
  const callsBefore = transport.calls.length
  assert.equal(sends(transport).length, 2, 'receipt + one uncertain notification attempt')
  transport.manual = false
  transport.reconnect(ACCOUNT_A)
  await runner.notifyPending()
  await runner.notifyPending()
  assert.equal(transport.calls.length, callsBefore)
  const disk = await readTask(stateFile)
  assert.equal(disk.deliveryState, 'outcome-unknown')
  assert.equal(disk.notified, true)
})

test('F06a 通知发送前切换账号（claim 持久化期间）：必须抑制，不得由新账号发送', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f06a-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f06a')
  const { runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = await startTask(runner, handle, '合成切号前任务')
  runner.onSessionEvent(handle.sessionId, { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '旧账号任务结果-F06A' }] } } })
  const gate = Promise.withResolvers()
  const entered = Promise.withResolvers()
  const originalPersist = runner._persistNow.bind(runner)
  let paused = false
  runner._persistNow = async () => {
    if (!paused && task.deliveryState === 'claimed') { paused = true; entered.resolve(); await gate.promise }
    return originalPersist()
  }
  handle.finish()
  await entered.promise
  transport.switchAccount(ACCOUNT_B)
  gate.resolve()
  await task._done
  await waitFor(() => task.deliveryState === 'suppressed-policy', 'F06a suppressed-policy')
  await runner.flush()
  const recorded = sends(transport)
  assert.equal(recorded.filter(item => /后台任务 \[T1\]/.test(item.text)).length, 0)
  assert.ok(recorded.every(item => item.accountId === ACCOUNT_A), 'no message may be sent through the new account')
  const disk = await readTask(stateFile)
  assert.equal(disk.deliveryState, 'suppressed-policy')
  assert.equal(disk.notified, true)
  assert.equal(task.accountId, ACCOUNT_A, 'task must capture its originating bot account')
})

test('F06b 通知发送在途时切换账号：旧回执不得记为 sent-confirmed，保持 outcome-unknown 不重发', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f06b-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f06b')
  const { runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = await startTask(runner, handle, '合成切号在途任务')
  runner.onSessionEvent(handle.sessionId, { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '旧账号任务结果-F06B' }] } } })
  transport.manual = true
  handle.finish()
  await waitFor(() => transport.pending.length === 1, 'F06b in-flight send_msg')
  assert.equal(transport.pending[0].record.accountId, ACCOUNT_A)
  transport.switchAccount(ACCOUNT_B)
  transport.pending.shift().resolve({ message_id: 'late-old-account-ack' })
  await task._done
  await waitFor(() => task.deliveryState === 'outcome-unknown', 'F06b outcome-unknown')
  await runner.flush()
  assert.ok(sends(transport).every(item => item.accountId === ACCOUNT_A))
  assert.equal(sends(transport).length, 2)
  transport.manual = false
  const before = transport.calls.length
  await runner.notifyPending()
  await runner.notifyPending()
  assert.equal(transport.calls.length, before)
  const disk = await readTask(stateFile)
  assert.equal(disk.deliveryState, 'outcome-unknown')
  assert.equal(disk.notified, true)
})

test('F06c 通知已进入出站链但尚未提交：outbound 在 send_msg 提交前复核来源账号，拒绝经新账号发送', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f06c-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f06c')
  const { bridge, runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = await startTask(runner, handle, '合成出站队列切号任务')
  runner.onSessionEvent(handle.sessionId, { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '旧账号任务结果-F06C' }] } } })
  let switched = false
  const baseSend = bridge.sendToChat
  bridge.sendToChat = (chatId, text, options) => {
    const pendingSend = baseSend(chatId, text, options)
    if (!switched && options?.expectedAccountId === ACCOUNT_A) {
      switched = true
      // The per-chat outbound chain commits on a later microtask. Switch after
      // runner handed off the text but before outbound reaches send_msg.
      transport.switchAccount(ACCOUNT_B)
    }
    return pendingSend
  }
  handle.finish()
  await task._done
  await waitFor(() => task.deliveryState === 'outcome-unknown', 'F06c outbound account fence')
  await runner.flush()
  assert.equal(switched, true, 'synthetic switch happened after handoff and before outbound commit')
  assert.equal(sends(transport).length, 1, 'only the A-account receipt may reach transport')
  assert.ok(sends(transport).every(item => item.accountId === ACCOUNT_A))
  assert.equal(task.deliveryState, 'outcome-unknown')
  assert.equal(task.notified, true)
  const disk = await readTask(stateFile)
  assert.equal(disk.deliveryState, 'outcome-unknown')
  await runner.notifyPending()
  assert.equal(sends(transport).length, 1)
})

test('F07 消息回执缺失：transport 返回无 message_id→outcome-unknown，不伪造成功', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f07-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f07')
  const { runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = await startTask(runner, handle, '合成缺回执任务')
  runner.onSessionEvent(handle.sessionId, { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '回执缺失时的结果' }] } } })
  transport.omitMessageIdOnce = true
  handle.finish()
  await waitFor(() => task.deliveryState === 'outcome-unknown', 'F07 outcome-unknown')
  await runner.flush()
  assert.equal(sends(transport).length, 2, 'notification was attempted once')
  assert.equal(task.deliveryState, 'outcome-unknown')
  assert.equal(task.delivery, 'failed')
  assert.equal(task.notified, true)
  const disk = await readTask(stateFile)
  assert.equal(disk.deliveryState, 'outcome-unknown')
  assert.equal(disk.notified, true)
})

test('F08 发送结果未知不盲目重发：并发 notify、重连及重启恢复均不再调用 transport', { timeout: 10000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f08-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f08')
  const first = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  let second
  t.after(async () => { await cleanup(second?.runner, dir) })
  await first.runner.start()
  const task = await startTask(first.runner, handle, '合成未知结果任务')
  first.runner.onSessionEvent(handle.sessionId, { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '可能已到达的结果' }] } } })
  transport.manual = true
  handle.finish()
  await waitFor(() => transport.pending.length === 1, 'F08 in-flight send_msg')
  transport.pending.shift().reject(new Error('synthetic receipt timeout after transport accepted bytes'))
  await task._done
  await waitFor(() => task.deliveryState === 'outcome-unknown', 'F08 outcome-unknown')
  await first.runner.flush()
  const afterUnknown = transport.calls.length
  assert.equal(sends(transport).length, 2)
  transport.manual = false
  await Promise.all([first.runner.notifyPending(), first.runner.notifyPending(), first.runner.notifyPending()])
  assert.equal(transport.calls.length, afterUnknown)
  await first.runner.stop()
  second = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => { throw new Error('must not relaunch') } })
  await second.runner.start()
  assert.equal(second.runner.tasks.get('T1').deliveryState, 'outcome-unknown')
  await Promise.all([second.runner.notifyPending(), second.runner.notifyPending()])
  await second.runner.notifyPending()
  assert.equal(transport.calls.length, afterUnknown)
  assert.equal(sends(transport).length, 2)
  const disk = await readTask(stateFile)
  assert.equal(disk.deliveryState, 'outcome-unknown')
  assert.equal(disk.notified, true)
})

test('F09 claim 持久化后模拟宿主崩溃：真实子进程退出，恢复为 outcome-unknown 且不再发送', { timeout: 12000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f09-'))
  const stateFile = join(dir, 'tasks.json')
  const marker = join(dir, 'claim-observed.json')
  const childFile = join(dir, 'crash-child.mjs')
  const runnerUrl = new URL('../overlay/dsh-onebot-qq/lib/async-task-runner.js', import.meta.url).href
  const seed = {
    version: 1, nextSeq: 2, tasks: [{
      id: 'T1', chatId: CHAT, ownerId: OWNER, prompt: '合成崩溃恢复任务', executionMode: 'standard',
      status: 'completed', createdAt: 1000, updatedAt: 1500, finishedAt: 1500, startedAt: 1100,
      result: '合成崩溃恢复结果', attempts: 1, notified: false, delivery: 'none', deliveryState: 'pending',
      turnsStarted: 1, modelSteps: 1, toolCalls: 1, toolResults: 1, toolErrors: 0,
      outcome: 'task-complete', turnEndReason: 'completed', hasVisibleText: true, evidenceKind: 'tool-observed', toolPaired: 1,
    }],
  }
  const childSource = [
    'import { readFile, writeFile } from "node:fs/promises"',
    'import { AsyncTaskRunner } from ' + JSON.stringify(runnerUrl),
    'const [stateFile, marker] = process.argv.slice(2)',
    'const runner = new AsyncTaskRunner({',
    '  adminUsers: [' + JSON.stringify(OWNER) + '], stateFile, now: () => 2000, log() {},',
    '  sendToChat: async (chatId, text) => {',
    '    const disk = JSON.parse(await readFile(stateFile, "utf8"))',
    '    await writeFile(marker, JSON.stringify({ chatId, text, disk: disk.tasks.find(item => item.id === "T1") }))',
    '    process.exit(0) // abrupt host crash while transport outcome is unknown',
    '  },',
    '})',
    'await runner.start()',
    'await runner.notifyPending()',
  ].join('\n')
  let recovered
  t.after(async () => { await cleanup(recovered, dir) })
  await writeFile(stateFile, JSON.stringify(seed, null, 2))
  await writeFile(childFile, childSource)
  const child = spawnSync(process.execPath, [childFile, stateFile, marker], { encoding: 'utf8', timeout: 8000, windowsHide: true })
  assert.equal(child.status, 0, 'child status=' + child.status + ' stderr=' + child.stderr)
  const observed = JSON.parse(await readFile(marker, 'utf8'))
  assert.equal(observed.chatId, CHAT)
  assert.match(observed.text, /后台任务 \[T1\] 已完成/)
  assert.equal(observed.disk.deliveryState, 'claimed', 'claim was already on disk when transport was invoked')
  assert.equal(observed.disk.delivery, 'claimed')
  assert.equal(observed.disk.notified, true)
  const afterCrash = await readTask(stateFile)
  assert.equal(afterCrash.deliveryState, 'claimed')
  const recoveredSends = []
  recovered = new AsyncTaskRunner({
    adminUsers: [OWNER], stateFile, log() {}, now: () => 3000,
    sendToChat: async (chatId, text) => { recoveredSends.push({ chatId, text }); return ['must-not-send'] },
    launchAgent: async () => { throw new Error('restored terminal task must not relaunch') },
  })
  await recovered.start()
  const restored = recovered.tasks.get('T1')
  assert.equal(restored.status, 'completed')
  assert.equal(restored.result, '合成崩溃恢复结果')
  assert.equal(restored.deliveryState, 'outcome-unknown')
  assert.equal(restored.delivery, 'failed')
  assert.equal(restored.notified, true)
  const onDisk = await readTask(stateFile)
  assert.equal(onDisk.deliveryState, 'outcome-unknown')
  await Promise.all([recovered.notifyPending(), recovered.notifyPending()])
  await recovered.notifyPending()
  assert.deepEqual(recoveredSends, [])
})

test('F10 重复事件与重复恢复不重复通知：seq 去重、并发 notify 与多次重启只发一条完成通知', { timeout: 12000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f10-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f10')
  const first = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  const runners = [first.runner]
  t.after(async () => { for (const runner of runners) { try { await runner.stop() } catch {} } await rm(dir, { recursive: true, force: true }) })
  await first.runner.start()
  const task = await startTask(first.runner, handle, '合成重复事件任务')
  const message = { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '第一次且唯一的结果' }] } } }
  first.runner.onSessionEvent(handle.sessionId, { seq: 0, type: 'turn/start', data: { turn: 1 } })
  first.runner.onSessionEvent(handle.sessionId, message)
  first.runner.onSessionEvent(handle.sessionId, message)
  first.runner.onSessionEvent(handle.sessionId, { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '重复序号但不同正文' }] } } })
  first.runner.onSessionEvent(handle.sessionId, { seq: 2, type: 'turn/end', data: { reason: { kind: 'completed' } } })
  first.runner.onSessionEvent(handle.sessionId, { seq: 2, type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'stale duplicate' } } } })
  handle.finish()
  await waitFor(() => task.deliveryState === 'sent-confirmed', 'F10 sent-confirmed')
  await first.runner.flush()
  assert.equal(task.result, '第一次且唯一的结果')
  assert.equal(task.status, 'completed')
  first.runner.onSessionEvent(handle.sessionId, message)
  await Promise.all([first.runner.notifyPending(), first.runner.notifyPending(), first.runner.notifyPending()])
  await first.runner.flush()
  assert.equal(notifications(transport).length, 1)
  assert.equal(notifications(transport)[0].text.includes('第一次且唯一的结果'), true)
  assert.equal(notifications(transport)[0].text.includes('重复序号但不同正文'), false)
  for (let i = 0; i < 2; i += 1) {
    const next = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => { throw new Error('must not relaunch') } })
    runners.push(next.runner)
    await Promise.all([next.runner.start(), next.runner.start()])
    assert.equal(next.runner.tasks.get('T1').deliveryState, 'sent-confirmed')
    await Promise.all([next.runner.notifyPending(), next.runner.notifyPending()])
    assert.equal(notifications(transport).length, 1)
  }
  assert.equal(sends(transport).length, 2, 'one receipt + one completion notification total')
  const disk = await readTask(stateFile)
  assert.equal(disk.deliveryState, 'sent-confirmed')
})

test('F10b 同账号持久化 pending 恢复仍恰好通知一次：账号绑定不误伤重连/重启补发', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f10b-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport(ACCOUNT_A)
  const saved = {
    version: 1, nextSeq: 2, tasks: [{
      id: 'T1', chatId: CHAT, ownerId: OWNER, accountId: ACCOUNT_A, prompt: '合成同账号恢复任务',
      status: 'completed', result: '同账号待通知结果-恢复一次', createdAt: 1000, updatedAt: 1500, finishedAt: 1500,
      delivery: 'none', deliveryState: 'pending', notified: false, attempts: 1,
      turnsStarted: 1, modelSteps: 1, toolCalls: 0, toolResults: 0, toolErrors: 0,
      outcome: 'chat-complete', turnEndReason: 'completed', hasVisibleText: true, evidenceKind: 'text-only',
    }],
  }
  await writeFile(stateFile, JSON.stringify(saved, null, 2))
  const { runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => { throw new Error('must not relaunch') } })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = runner.tasks.get('T1')
  assert.equal(task.accountId, ACCOUNT_A)
  await Promise.all([runner.notifyPending(), runner.notifyPending()])
  await runner.flush()
  assert.equal(task.deliveryState, 'sent-confirmed')
  const notes = notifications(transport)
  assert.equal(notes.length, 1)
  assert.equal(notes[0].accountId, ACCOUNT_A)
  assert.match(notes[0].text, /同账号待通知结果-恢复一次/)
  await runner.notifyPending()
  assert.equal(notifications(transport).length, 1)
  const disk = await readTask(stateFile)
  assert.equal(disk.deliveryState, 'sent-confirmed')
  assert.equal(disk.notified, true)
})

test('F11a 旧账号结果不进入新账号上下文：B 下看不到旧任务结果，完成也不得由 B 通知', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f11a-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f11a')
  const { runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = await startTask(runner, handle, '合成旧账号机密任务')
  runner.onSessionEvent(handle.sessionId, { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '旧账号A机密结果-XYZZY' }] } } })
  transport.switchAccount(ACCOUNT_B)
  const status = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task status T1' })
  assert.equal(status.handled, true)
  assert.equal(status.ok, false, 'old-account task is not visible as a current task')
  assert.equal(JSON.stringify(status).includes('XYZZY'), false, 'status reply must not expose old account result')
  const statusTexts = sends(transport).slice(-1).map(item => item.text)
  assert.ok(statusTexts.every(text => !text.includes('XYZZY') && !text.includes('旧账号A机密结果')))
  handle.finish()
  await task._done
  await runner.flush()
  assert.equal(task.status, 'cancelled', 'task completion under a different bot account is not accepted')
  assert.equal(task.result, undefined)
  assert.equal(task.deliveryState, 'suppressed-policy')
  assert.equal(sends(transport).filter(item => /XYZZY|旧账号A机密结果/.test(item.text)).length, 0)
  assert.equal(sends(transport).filter(item => item.accountId === ACCOUNT_B && /后台任务 \[T1\]|XYZZY|旧账号A机密结果/.test(item.text)).length, 0, 'account B carries no old task result or notification')
  const disk = await readTask(stateFile)
  assert.equal(disk.status, 'cancelled')
  assert.equal(disk.deliveryState, 'suppressed-policy')
  assert.equal(disk.result, undefined)
  assert.equal(JSON.stringify(disk).includes('XYZZY'), false)
  assert.equal(task.accountId, ACCOUNT_A)
})

test('F11b 切账号后旧账号排队任务不得在新账号执行或通知', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f11b-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport()
  const handles = []
  const launchAgent = async () => {
    const handle = controlledHandle('fg-session-f11b-' + (handles.length + 1))
    handles.push(handle)
    return handle
  }
  const { runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const first = await startTask(runner, () => handles[0], '合成旧账号运行中任务')
  const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task 合成旧账号排队任务' })
  assert.equal(accepted.ok, true)
  const second = runner.tasks.get(accepted.taskId)
  assert.equal(second.status, 'queued')
  assert.equal(handles.length, 1)
  runner.onSessionEvent(handles[0].sessionId, { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '旧账号机密结果-QWERTY' }] } } })
  transport.switchAccount(ACCOUNT_B)
  handles[0].finish()
  await first._done
  await runner.flush()
  await tick()
  assert.equal(handles.length, 1, 'queued old-account task must not launch under account B')
  assert.equal(first.status, 'cancelled')
  assert.equal(first.deliveryState, 'suppressed-policy')
  assert.equal(second.status, 'cancelled')
  assert.equal(second.deliveryState, 'suppressed-policy')
  assert.equal(second.result, undefined)
  assert.equal(sends(transport).filter(item => /QWERTY|旧账号机密结果/.test(item.text)).length, 0)
  assert.ok(sends(transport).every(item => item.accountId === ACCOUNT_A))
  const disk = await readFile(stateFile, 'utf8')
  assert.equal(disk.includes('QWERTY'), false)
  const saved = JSON.parse(disk)
  assert.equal(saved.tasks.find(item => item.id === 'T1').accountId, ACCOUNT_A)
  assert.equal(saved.tasks.find(item => item.id === 'T2').accountId, ACCOUNT_A)
  assert.equal(saved.tasks.find(item => item.id === 'T2').deliveryState, 'suppressed-policy')
})

test('F11c 旧账号已持久化待通知任务在新账号恢复时不补发', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f11c-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport(ACCOUNT_B)
  const saved = {
    version: 1, nextSeq: 2, tasks: [{
      id: 'T1', chatId: CHAT, ownerId: OWNER, accountId: ACCOUNT_A, prompt: '合成旧账号已落盘任务',
      status: 'completed', result: '旧账号已落盘机密-ZXCV', createdAt: 1000, updatedAt: 1500, finishedAt: 1500,
      delivery: 'none', deliveryState: 'pending', notified: false, attempts: 1,
      turnsStarted: 1, modelSteps: 1, toolCalls: 0, toolResults: 0, toolErrors: 0,
    }],
  }
  await writeFile(stateFile, JSON.stringify(saved, null, 2))
  const { runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => { throw new Error('must not relaunch') } })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = runner.tasks.get('T1')
  await runner.notifyPending()
  await runner.notifyPending()
  await runner.flush()
  assert.equal(sends(transport).length, 0, 'account B must not deliver account A pending result')
  assert.equal(task.deliveryState, 'suppressed-policy')
  const disk = await readTask(stateFile)
  assert.equal(disk.deliveryState, 'suppressed-policy')
  assert.equal(disk.accountId, ACCOUNT_A)
  assert.equal(disk.notified, true)
  assert.equal(task.accountId, ACCOUNT_A)
})


test('account-bound forward dispatch refuses a changed account', async () => {
  const transport = new FakeOneBotTransport(ACCOUNT_B)
  const outbound = createOutbound(transport)
  await assert.rejects(outbound.dispatchForward(CHAT, [], { expectedAccountId: ACCOUNT_A }), /account changed/)
  assert.equal(transport.calls.length, 0)
})

test('account-bound offline sends never enter unscoped replay queue', async () => {
  const transport = new FakeOneBotTransport(ACCOUNT_A)
  const outbound = createOutbound(transport)
  transport.connected = false
  await assert.rejects(outbound.sendToChat(CHAT, 'synthetic result', { expectedAccountId: ACCOUNT_A, queuable: true }))
  assert.equal(outbound.pendingSends.size, 0)
  assert.equal(transport.calls.length, 0)
})

test('F06d 通知已进入出站链但尚未提交：outbound 在 send_msg 提交前复核动态授权，撤权后禁止发送', { timeout: 8000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-f06d-'))
  const stateFile = join(dir, 'onebot-async-tasks.json')
  const transport = new FakeOneBotTransport()
  const handle = controlledHandle('fg-session-f06d')
  const { bridge, runner } = makeBridgeRunner({ dir, transport, outbound: createOutbound(transport), launchAgent: async () => handle })
  t.after(() => cleanup(runner, dir))
  await runner.start()
  const task = await startTask(runner, handle, '合成出站队列切号任务')
  runner.onSessionEvent(handle.sessionId, { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '旧账号任务结果-F06C' }] } } })
  let switched = false
  const baseSend = bridge.sendToChat
  bridge.sendToChat = (chatId, text, options) => {
    const pendingSend = baseSend(chatId, text, options)
    if (!switched && options?.expectedAccountId === ACCOUNT_A) {
      switched = true
      // The per-chat outbound chain commits on a later microtask. Revoke after
      // runner handed off the text but before outbound reaches send_msg.
      bridge.deps.policy.adminUsers = []
    }
    return pendingSend
  }
  handle.finish()
  await task._done
  await waitFor(() => task.deliveryState === 'outcome-unknown', 'F06d outbound authority fence')
  await runner.flush()
  assert.equal(switched, true, 'synthetic revocation happened after handoff and before outbound commit')
  assert.equal(sends(transport).length, 1, 'only the A-account receipt may reach transport')
  assert.ok(sends(transport).every(item => item.accountId === ACCOUNT_A))
  assert.equal(task.deliveryState, 'outcome-unknown')
  assert.equal(task.notified, true)
  const disk = await readTask(stateFile)
  assert.equal(disk.deliveryState, 'outcome-unknown')
  await runner.notifyPending()
  assert.equal(sends(transport).length, 1)
})

