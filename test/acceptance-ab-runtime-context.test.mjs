// R3 P1 A-module acceptance: RuntimeContext and permission isolation.
// Real shared/runtime-context.mjs, real bridge/task-profile/runner/connection.
// Controlled fakes: DSH AgentRegistry/ToolsService/WorkspaceRegistry/Jobs and
// the OneBot peer socket. No real QQ/B站/model/host is contacted.
import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { registerHooks } from 'node:module'
import {
  loadChatBridge, createHarness, makeSocket, waitFor, flush, settle, deferred,
  createRuntimeContextV1, validateRuntimeContextV1, transitionRuntimeContextV1,
} from './helpers/ab-acceptance-harness.mjs'
import { createTaskRuntimeGuard } from '../overlay/dsh-onebot-qq/lib/task-profile.js'

const ChatBridge = await loadChatBridge()

// Real OneBotConnection with a controlled ws peer (same stub as
// test/connection-generation.test.mjs).
const wsStub = 'class WebSocket {}\nWebSocket.OPEN = 1\nWebSocket.CLOSING = 2\nexport default WebSocket\nexport class WebSocketServer {}'
const connectionHook = registerHooks({
  resolve(spec, context, next) {
    if (spec === 'ws' && context.parentURL?.endsWith('/connection.js'))
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(wsStub) }
    if (spec === './errors.js' && context.parentURL?.endsWith('/connection.js'))
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const describeError = error => String(error); export const errorStack = () => "";') }
    return next(spec, context)
  },
})
const { OneBotConnection } = await import('../overlay/dsh-onebot-qq/lib/connection.js').finally(() => connectionHook.deregister())

class PeerSocket extends EventEmitter {
  constructor() { super(); this.readyState = 1; this.sent = []; this.closeArgs = [] }
  send(raw) { this.sent.push(raw) }
  close(code, reason) { this.closeArgs.push([code, reason]); this.readyState = 2 }
  terminate() { this.readyState = 3 }
}

function baseContext(overrides = {}) {
  return createRuntimeContextV1({
    actor: { id: '10001', source: 'qq-private' }, channel: 'qq',
    conversation: { id: 'private:10001', kind: 'private' },
    account: { id: 'bot-01', generation: 7 },
    session: { id: 'sess-1', generation: 1 },
    task: { id: 'T1', createdAt: 500, deadlineAt: 2000 },
    lifecycle: 'running',
    ...overrides,
  })
}

function makeGuard(overrides = {}) {
  const state = { admins: ['10001'], botId: 'bot-01', connection: { id: 'sock-1' }, generation: 7, stopping: false, now: 1000 }
  const task = overrides.task ?? { id: 'T1', ownerId: '10001', chatId: 'private:10001', status: 'running', cancelRequested: false, timeoutAt: 2000 }
  const runtimeContext = Object.prototype.hasOwnProperty.call(overrides, 'runtimeContext') ? overrides.runtimeContext : baseContext()
  const opts = {
    task, sessionId: 'sess-1', expectedBotId: 'bot-01', expectedConnection: state.connection, runtimeContext,
    validateRuntimeContext: validateRuntimeContextV1, expectedAccountGeneration: 7,
    getCurrentAccountGeneration: () => state.generation,
    getAdminUsers: () => state.admins,
    getCurrentBotId: () => state.botId,
    getCurrentConnection: () => state.connection,
    isStopping: () => state.stopping,
    now: () => state.now,
    ...overrides,
  }
  return { task, runtimeContext, state, guard: createTaskRuntimeGuard(opts), execution: { agent: { session: { id: 'sess-1' } }, signal: new AbortController().signal } }
}

// ---------------------------------------------------------------- A01
test('A01 合法管理员本人私聊可创建后台任务并通过工具 guard', async () => {
  const h = createHarness(ChatBridge)
  try {
    await h.runner.start()
    assert.equal(h.commandThroughRouter('/task 核对本次验收记录', { chatId: 'private:10001', userId: '10001', nickname: '管理员' }), true)
    await waitFor(() => h.runner.tasks.size === 1, { label: 'task accepted' })
    const task = [...h.runner.tasks.values()][0]
    assert.equal(task.status, 'running')
    assert.equal(task.ownerId, '10001')
    assert.equal(task.chatId, 'private:10001')
    await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'agent started' })
    const rec = h.records[0]
    assert.equal(rec.sessionId, task.sessionId)
    assert.equal(rec.guards.length, 1)
    assert.equal(h.dispatch(rec), undefined)
    assert.equal(task.runtimeContext.lifecycle, 'running')
    assert.equal(task.runtimeContext.channel, 'qq')
    assert.equal(task.runtimeContext.actor.id, '10001')
    assert.equal(task.runtimeContext.actor.source, 'qq-private')
    assert.equal(task.runtimeContext.conversation.id, 'private:10001')
    assert.equal(task.runtimeContext.conversation.kind, 'private')
    assert.equal(task.runtimeContext.account.id, 'bot-01')
    assert.equal(task.runtimeContext.account.generation, 7)
    assert.equal(task.runtimeContext.session.id, task.sessionId)
    assert.equal(task.runtimeContext.task.id, task.id)
    assert.equal(task.runtimeContext.task.deadlineAt, task.timeoutAt)
    assert.equal(h.sent.length, 1)
    assert.equal(h.sent[0].chatId, 'private:10001')
    assert.match(h.sent[0].text, /已接单 T1/)
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- A02
test('A02 配置中的其他管理员（含数字配置）同样有合法执行权限', async () => {
  for (const [admins, uid] of [[['10001', '20002'], '20002'], [['10001', 30003], '30003']]) {
    const h = createHarness(ChatBridge, { admins })
    try {
      await h.runner.start()
      assert.equal(h.commandThroughRouter('/task 第二位管理员的任务', { chatId: 'private:' + uid, userId: uid }), true)
      await waitFor(() => h.runner.tasks.size === 1, { label: 'task accepted for ' + uid })
      const task = [...h.runner.tasks.values()][0]
      await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'agent started for ' + uid })
      const rec = h.records[0]
      assert.equal(task.ownerId, String(uid))
      assert.equal(task.runtimeContext.actor.id, String(uid))
      assert.equal(task.runtimeContext.conversation.id, 'private:' + uid)
      assert.equal(h.dispatch(rec), undefined)
      assert.equal(h.sent[0].chatId, 'private:' + uid)
    } finally { await h.stop() }
  }
})

// ---------------------------------------------------------------- A03
test('A03 普通 QQ 私聊用户与身份错配者无法创建后台任务', async () => {
  const h = createHarness(ChatBridge, { admins: ['10001', '20002'] })
  try {
    await h.runner.start()
    const denied = await h.command('/task 帮我执行高权限操作', { chatId: 'private:30003', userId: '30003' })
    assert.equal(denied.handled, true)
    assert.equal(denied.ok, false)
    assert.equal(denied.error, '仅管理员本人私聊可用')
    // 管理员在别人的私聊窗口里发 /task：chat target 与 userId 不一致也必须拒绝。
    for (const args of [
      { chatId: 'private:20002', userId: '10001', text: '/task 伪造管理员私聊' },
      { chatId: 'private:10001', userId: '20002', text: '/task 错配私聊' },
    ]) {
      const result = await h.command(args.text, { chatId: args.chatId, userId: args.userId })
      assert.equal(result.ok, false)
      assert.equal(result.error, '仅管理员本人私聊可用')
    }
    // 真实路由入口同样只消费命令、不生成任务或 Agent。
    assert.equal(h.commandThroughRouter('/task 普通用户走路由', { chatId: 'private:30003', userId: '30003' }), true)
    await flush()
    assert.equal(h.runner.tasks.size, 0)
    assert.equal(h.records.length, 0)
    assert.equal(h.sent.length, 0)
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- A04
test('A04 群聊即使携带管理员 QQ 号也不能获得后台执行权限', async () => {
  const h = createHarness(ChatBridge, { admins: ['10001', '20002'] })
  try {
    await h.runner.start()
    for (const text of ['/task help', '/task 群聊里伪造管理员身份']) {
      const result = await h.command(text, { chatId: 'group:90001', userId: '10001' })
      assert.equal(result.handled, true)
      assert.equal(result.ok, false)
      assert.equal(result.error, '仅管理员本人私聊可用')
    }
    assert.equal(h.commandThroughRouter('/task 走群聊路由的管理员命令', { chatId: 'group:90001', userId: '10001', nickname: '10001' }), true)
    await flush()
    assert.equal(h.runner.tasks.size, 0)
    assert.equal(h.records.length, 0)
    assert.equal(h.sent.length, 0)
    // 绕过命令层直接进入 bridge：群聊或 owner/chat 不一致依然在创建 Agent 前拒绝。
    const createdAt = Date.now()
    await assert.rejects(h.bridge.launchTaskAgent({
      id: 'T1', ownerId: '10001', chatId: 'group:90001', prompt: 'x', status: 'running', createdAt, timeoutAt: createdAt + 60_000,
    }), /来源身份/)
    await assert.rejects(h.bridge.launchTaskAgent({
      id: 'T1', ownerId: '20002', chatId: 'private:10001', prompt: 'x', status: 'running', createdAt, timeoutAt: createdAt + 60_000,
    }), /来源身份/)
    assert.equal(h.records.length, 0)
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- A05
test('A05 ownerId 与 chatId 不匹配时在创建 Agent 前拒绝', async () => {
  const h = createHarness(ChatBridge, { admins: ['10001', '20002'] })
  try {
    const createdAt = Date.now()
    const bad = [
      ['10001', 'private:20002'], ['20002', 'private:10001'],
      ['10001', 'group:90001'], ['10001', 'private:10001x'], ['abc', 'private:abc'],
      ['10001', 'private:10001 '], ['', 'private:'],
    ]
    for (const [ownerId, chatId] of bad) {
      await assert.rejects(h.bridge.launchTaskAgent({ id: 'T1', ownerId, chatId, prompt: 'x', status: 'running', createdAt, timeoutAt: createdAt + 60_000 }), /来源身份/, ownerId + '|' + chatId)
    }
    assert.equal(h.records.length, 0)
    assert.equal(h.workspace.attachCalls, 0)
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- A06
test('A06 伪造、复制、反序列化 RuntimeContext 无法获得授权', async () => {
  const context = baseContext()
  for (const forged of [{ ...context }, JSON.parse(JSON.stringify(context)), Object.freeze({ ...context }), Object.create(Object.getPrototypeOf(context))]) {
    assert.equal(validateRuntimeContextV1(forged).ok, false)
    const f = makeGuard({ runtimeContext: forged })
    assert.match(f.guard(f.execution), /RuntimeContext 校验失败（unknown-context）/)
  }
  assert.equal(validateRuntimeContextV1(context).ok, true)
  assert.throws(() => { context.lifecycle = 'completed' }, TypeError)
  assert.throws(() => { context.actor.id = '20002' }, TypeError)
  // 验证器缺失或返回畸形结果都 fail closed。
  const noValidator = makeGuard({ validateRuntimeContext: undefined })
  assert.match(noValidator.guard(noValidator.execution), /validator-unavailable/)
  const badValidator = makeGuard({ validateRuntimeContext: () => true })
  assert.match(badValidator.guard(badValidator.execution), /RuntimeContext 校验失败/)
  // Bridge 不信任 task 对象上预先塞入的伪造上下文，而是覆盖为可信签发的新快照。
  const h = createHarness(ChatBridge)
  try {
    const createdAt = Date.now()
    const forged = { ...context }
    const task = { id: 'T1', ownerId: '10001', chatId: 'private:10001', prompt: 'x', status: 'running', createdAt, timeoutAt: createdAt + 60_000, runtimeContext: forged }
    const handle = await h.bridge.launchTaskAgent(task)
    assert.equal(h.records.length, 1)
    assert.notEqual(task.runtimeContext, forged)
    assert.equal(validateRuntimeContextV1(task.runtimeContext).ok, true)
    assert.equal(h.dispatch(h.records[0]), undefined)
    await handle.dispose()
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- A07
test('A07 旧生命周期快照不能继续授权或派生其他终态', async () => {
  const h = createHarness(ChatBridge, { timeoutMs: 60_000 })
  h.control.autoResolveOnCancel = false
  try {
    await h.runner.start()
    const accepted = await h.command('/task 验证旧快照失效')
    const task = h.task(accepted.taskId)
    await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'agent started' })
    const rec = h.records[0]
    const oldRunning = task.runtimeContext
    assert.equal(validateRuntimeContextV1(oldRunning, { lifecycle: 'running' }).ok, true)
    const cancel = await h.command('/task cancel ' + task.id)
    assert.equal(cancel.status, 'cancelling')
    assert.equal(task.runtimeContext.lifecycle, 'cancelling')
    assert.notEqual(task.runtimeContext, oldRunning)
    // 旧 running 快照已被撤销签发资格：诊断可读，但不能验证通过。
    assert.equal(oldRunning.lifecycle, 'running')
    assert.deepEqual(validateRuntimeContextV1(oldRunning), { ok: false, reason: 'unknown-context' })
    assert.throws(() => transitionRuntimeContextV1(oldRunning, 'completed'), /invalid runtime context/)
    // 即使把 task 表面字段改回 running，guard 捕获的旧快照仍然拒绝授权。
    const saved = { status: task.status, cancelRequested: task.cancelRequested }
    task.status = 'running'
    task.cancelRequested = false
    assert.match(h.dispatch(rec, { signal: new AbortController().signal }), /RuntimeContext 校验失败（unknown-context）/)
    task.status = saved.status
    task.cancelRequested = saved.cancelRequested
    rec.idle.resolve({ kind: 'cancelled' })
    await settle(task._done)
    assert.equal(task.status, 'cancelled')
    assert.equal(task.runtimeContext.lifecycle, 'cancelled')
    assert.equal(validateRuntimeContextV1(oldRunning).ok, false)
    // 纯状态机：被取代的 cancelling 快照也不能分叉出第二种终态。
    const running = baseContext()
    const cancelling = transitionRuntimeContextV1(running, 'cancelling')
    const cancelled = transitionRuntimeContextV1(cancelling, 'cancelled')
    assert.equal(validateRuntimeContextV1(cancelling).ok, false)
    assert.throws(() => transitionRuntimeContextV1(cancelling, 'failed'), /invalid runtime context/)
    assert.equal(validateRuntimeContextV1(cancelled, { lifecycle: 'cancelled' }).ok, true)
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- A08
test('A08 不同任务的 Session、RuntimeContext、工具权限不能串用', async () => {
  const h = createHarness(ChatBridge, { admins: ['10001', '20002'] })
  try {
    await h.runner.start()
    const a = await h.command('/task 任务甲', { chatId: 'private:10001', userId: '10001' })
    const b = await h.command('/task 任务乙', { chatId: 'private:20002', userId: '20002' })
    await waitFor(() => h.records.length === 2 && h.records.every(rec => rec.started), { label: 'two agents started' })
    const taskA = h.task(a.taskId), taskB = h.task(b.taskId)
    const recA = h.records.find(rec => rec.sessionId === taskA.sessionId)
    const recB = h.records.find(rec => rec.sessionId === taskB.sessionId)
    assert.notEqual(taskA.sessionId, taskB.sessionId)
    assert.notEqual(taskA.runtimeContext.contextId, taskB.runtimeContext.contextId)
    assert.equal(h.dispatch(recA), undefined)
    assert.equal(h.dispatch(recB), undefined)
    // 交叉使用 Agent/Session 被拒绝。
    assert.match(h.dispatch(recA, { agent: recB.agent }), /上下文不匹配/)
    assert.match(h.dispatch(recB, { agent: recA.agent }), /上下文不匹配/)
    // 交叉核对 RuntimeContext 身份被拒绝。
    const ctxA = taskA.runtimeContext
    assert.equal(validateRuntimeContextV1(ctxA, { actorId: '10001', conversationId: 'private:10001', sessionId: taskA.sessionId, taskId: taskA.id }).ok, true)
    assert.equal(validateRuntimeContextV1(ctxA, { sessionId: taskB.sessionId }).reason, 'session-mismatch')
    assert.equal(validateRuntimeContextV1(ctxA, { taskId: taskB.id }).reason, 'task-mismatch')
    assert.equal(validateRuntimeContextV1(ctxA, { actorId: '20002' }).reason, 'actor-mismatch')
    assert.equal(validateRuntimeContextV1(ctxA, { conversationId: 'private:20002' }).reason, 'conversation-mismatch')
    // 事件只写入所属任务。
    h.emitTaskEvent(recA, { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '甲的结果' }] } } })
    h.emitTaskEvent(recB, { seq: 0, type: 'turn/start', data: { turn: 1 } })
    h.emitTaskEvent(recB, { seq: 1, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '乙的结果' }] } } })
    h.emitTaskEvent(recB, { seq: 2, type: 'turn/end', data: { reason: { kind: 'completed' } } })
    assert.equal(taskA._lastText, '甲的结果')
    assert.equal(taskB._lastText, '乙的结果')
    // 取消甲不影响乙的授权与执行。
    const cancelA = await h.command('/task cancel ' + taskA.id, { chatId: 'private:10001', userId: '10001' })
    assert.equal(cancelA.ok, true)
    await settle(taskA._done)
    assert.equal(taskA.status, 'cancelled')
    assert.equal(taskB.status, 'running')
    assert.equal(recB.cancels.length, 0)
    assert.equal(h.dispatch(recB), undefined)
    recB.idle.resolve({ kind: 'completed' })
    await settle(taskB._done)
    assert.equal(taskB.status, 'completed')
    assert.equal(taskB.result, '乙的结果')
    assert.equal(h.sent.filter(item => item.chatId === 'private:20002' && /乙的结果/.test(item.text)).length, 1)
    assert.equal(h.sent.filter(item => item.chatId === 'private:10001' && /已取消/.test(item.text)).length, 1)
    assert.equal(h.runner.active.size + h.runner.bySession.size, 0)
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- A09
test('A09 任务运行期间移除管理员权限，后续工具调用被拒绝并触发协作取消', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] })
  const h = createHarness(ChatBridge, { admins: ['10001', '20002'] })
  try {
    await h.runner.start()
    const accepted = await h.command('/task 运行中撤权')
    const task = h.task(accepted.taskId)
    await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'agent started' })
    const rec = h.records[0]
    assert.equal(h.dispatch(rec), undefined)
    h.deps.policy.adminUsers = ['20002'] // 运行时热更新：替换实际名单
    assert.match(h.dispatch(rec), /管理员权限/)
    t.mock.timers.tick(500)
    assert.equal(task.authorityLost, true)
    assert.equal(task.cancelRequested, true)
    assert.equal(task.runtimeContext.lifecycle, 'cancelling')
    assert.equal(rec.cancels.length, 1)
    assert.deepEqual(h.jobKills.map(k => k.id), ['owned-job'])
    await settle(task._done)
    assert.equal(task.status, 'cancelled')
    assert.equal(task.runtimeContext.lifecycle, 'cancelled')
    assert.match(h.dispatch(rec), /已取消|已结束/)
    // 整个 policy 对象被替换也同样立即拒绝。
    const h2 = createHarness(ChatBridge, { admins: ['10001'] })
    const accepted2 = await h2.command('/task 替换 policy 对象')
    await waitFor(() => h2.records.length === 1 && h2.records[0].started, { label: 'second agent started' })
    h2.deps.policy = { adminUsers: [] }
    assert.match(h2.dispatch(h2.records[0]), /管理员权限/)
    await h2.stop()
  } finally { t.mock.timers.reset(); await h.stop() }
})

// ---------------------------------------------------------------- A10
test('A10 同一 QQ 账号重连产生新 transport generation 后旧任务授权失效，新任务使用新代际', async () => {
  const connection = new OneBotConnection({ mode: 'reverse', log() {}, callTimeoutMs: 5000 })
  connection.selfId = 'bot-01'
  const first = new PeerSocket()
  connection.attachSocket(first)
  assert.equal(connection.connected, true)
  const h = createHarness(ChatBridge, { connection })
  try {
    await h.runner.start()
    const old = await h.command('/task 重连前的任务')
    const oldTask = h.task(old.taskId)
    await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'old task started' })
    const oldRec = h.records[0]
    assert.equal(h.dispatch(oldRec), undefined)
    const genBefore = connection.accountGeneration
    const second = new PeerSocket()
    connection.attachSocket(second)
    assert.equal(connection.selfId, 'bot-01', 'same QQ account')
    assert.equal(connection.socket, second)
    assert.equal(connection.connected, true)
    assert.equal(connection.accountGeneration, genBefore + 1)
    assert.match(h.dispatch(oldRec), /连接代际|账号代际/)
    // 重连后的新任务持有新 generation，可以正常授权。
    const fresh = await h.command('/task 重连后的新任务')
    const freshTask = h.task(fresh.taskId)
    await waitFor(() => h.records.length === 2 && h.records[1].started, { label: 'fresh task started' })
    const freshRec = h.records[1]
    assert.equal(freshTask.runtimeContext.account.generation, genBefore + 1)
    assert.equal(h.dispatch(freshRec), undefined)
    // 即使 socket 对象不变，只要代际推进，旧授权仍旧失效。
    connection._advanceAccountGeneration()
    assert.match(h.dispatch(freshRec), /账号代际/)
    assert.match(h.dispatch(oldRec), /连接代际|账号代际/)
    assert.equal(oldTask.status === 'running' || oldTask.cancelRequested === true, true)
    assert.equal(freshTask.status, 'running')
  } finally { await h.stop() }
})

// ---------------------------------------------------------------- A11
test('A11 旧 socket 迟到关闭事件不能污染新连接状态、代际或新连接上的 pending 调用', async () => {
  const connection = new OneBotConnection({ mode: 'reverse', log() {}, callTimeoutMs: 5000 })
  const statuses = []
  connection.onStatus = connected => statuses.push(connected)
  const first = new PeerSocket()
  connection.attachSocket(first)
  assert.equal(connection.connected, true)
  assert.equal(connection.accountGeneration, 1)
  const firstCall = connection.call('get_status', {})
  const firstEcho = JSON.parse(first.sent.at(-1)).echo
  first.emit('message', Buffer.from(JSON.stringify({ status: 'ok', echo: firstEcho, data: { online: true } })))
  assert.deepEqual(await firstCall, { online: true })
  const second = new PeerSocket()
  connection.attachSocket(second)
  const genAfterReplace = connection.accountGeneration
  assert.equal(genAfterReplace, 2)
  assert.equal(connection.socket, second)
  assert.deepEqual(statuses, [true])
  // 旧 socket 的迟到 close：不影响新 socket、连接标志、代际与状态回调。
  first.emit('close', 4000, Buffer.from('replaced'))
  assert.equal(connection.socket, second)
  assert.equal(connection.connected, true)
  assert.equal(connection.connectedFlag, true)
  assert.equal(connection.accountGeneration, genAfterReplace)
  assert.deepEqual(statuses, [true])
  assert.equal(second.readyState, 1)
  // 新连接上的 pending 调用不被旧 close 失败掉。
  const freshPending = connection.call('get_friend_list', {})
  const freshEcho = JSON.parse(second.sent.at(-1)).echo
  first.emit('close', 4000, Buffer.from('late again'))
  assert.equal(connection.accountGeneration, genAfterReplace)
  second.emit('message', Buffer.from(JSON.stringify({ status: 'ok', echo: freshEcho, data: { friends: [] } })))
  assert.deepEqual(await freshPending, { friends: [] })
  // 当前 socket 关闭才推进代际；之后旧 socket 再迟到关闭也不能重复推进。
  second.emit('close', 1000, Buffer.from('closed'))
  assert.equal(connection.socket, undefined)
  assert.equal(connection.connected, false)
  assert.equal(connection.accountGeneration, genAfterReplace + 1)
  first.emit('close', 4000, Buffer.from('ancient'))
  assert.equal(connection.accountGeneration, genAfterReplace + 1)
  assert.equal(connection.connected, false)
  // 重新接入第三个 socket 后，前两个 socket 的迟到关闭都不污染新连接。
  const third = new PeerSocket()
  connection.attachSocket(third)
  const genAfterThird = connection.accountGeneration
  assert.equal(connection.connected, true)
  first.emit('close', 4000, Buffer.from('ancient'))
  second.emit('close', 1000, Buffer.from('late'))
  assert.equal(connection.socket, third)
  assert.equal(connection.connected, true)
  assert.equal(connection.accountGeneration, genAfterThird)
  await connection.stop()
  assert.equal(connection.socket, undefined)
})

// ---------------------------------------------------------------- A12
test('A12 权限检查异常或上下文缺失时默认拒绝', async () => {
  // 各类策略/宿主访问器抛错：一律返回拒绝理由，不能放行。
  const throwing = [
    ['getAdminUsers', /管理员名单/],
    ['getCurrentBotId', /QQ 账号/],
    ['getCurrentConnection', /连接代际/],
    ['getCurrentAccountGeneration', /账号代际/],
    ['isStopping', /生命周期/],
    ['now', /期限/],
  ]
  for (const [name, reason] of throwing) {
    const f = makeGuard({ [name]: () => { throw new Error(name + ' unavailable') } })
    assert.match(f.guard(f.execution), reason, name)
  }
  // 验证器抛错必须转成拒绝，而不是把异常抛给调用方（工具 guard / 500ms 监测）。
  const validatorThrows = makeGuard({ validateRuntimeContext: () => { throw new Error('validator unavailable') } })
  assert.equal(typeof validatorThrows.guard(validatorThrows.execution), 'string')
  assert.match(validatorThrows.guard(validatorThrows.execution), /权限校验异常|RuntimeContext/)
  // 缺失/畸形上下文与畸形返回值。
  const missing = makeGuard({ runtimeContext: undefined })
  assert.match(missing.guard(missing.execution), /RuntimeContext 校验失败/)
  const nullCtx = makeGuard({ runtimeContext: null })
  assert.match(nullCtx.guard(nullCtx.execution), /RuntimeContext 校验失败/)
  const nullTask = makeGuard({ task: null })
  assert.match(nullTask.guard(nullTask.execution), /已结束或正在取消|上下文不匹配|来源身份|期限|管理员|账号|连接/)
  for (const badAdmins of ['10001', null, undefined, { includes: () => true }]) {
    const f = makeGuard({ getAdminUsers: () => badAdmins })
    assert.match(f.guard(f.execution), /管理员权限/, String(badAdmins))
  }
  for (const badGeneration of ['7', NaN, undefined, null, 0, 8]) {
    const f = makeGuard({ getCurrentAccountGeneration: () => badGeneration })
    assert.match(f.guard(f.execution), /账号代际/, String(badGeneration))
  }
  for (const badBot of ['', undefined, null, 'bot-02']) {
    const f = makeGuard({ getCurrentBotId: () => badBot })
    assert.match(f.guard(f.execution), /QQ 账号身份/, String(badBot))
  }
  const badExpected = makeGuard({ expectedAccountGeneration: undefined })
  assert.match(badExpected.guard(badExpected.execution), /账号代际/)
  const badExpectedBot = makeGuard({ expectedBotId: '' })
  assert.match(badExpectedBot.guard(badExpectedBot.execution), /QQ 账号身份|account-mismatch/)
  const badNow = makeGuard({ now: () => NaN })
  assert.match(badNow.guard(badNow.execution), /期限/)
  // 缺失 execution / agent / session。
  const f = makeGuard()
  assert.match(f.guard(undefined), /上下文不匹配/)
  assert.match(f.guard({}), /上下文不匹配/)
  assert.match(f.guard({ agent: {}, signal: new AbortController().signal }), /上下文不匹配/)
  // 缺 signal 但其余完整不作为授权扩展：DSH 总是传 signal；此处只确认不误放行异常 agent。
  assert.equal(f.guard({ agent: { session: { id: 'sess-1' } }, signal: new AbortController().signal }), undefined)
})
