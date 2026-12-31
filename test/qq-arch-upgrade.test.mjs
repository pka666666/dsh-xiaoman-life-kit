// 0.3.0 QQ 架构升级离线回归（移植自 2026-12-28 安装版回归，只改导入路径，不改断言语义）：
// A 流式首泡票据/尾段对齐；B 显式 /task 独立后台任务；C 群发送只读回查/绝不重发；
// D 禁言/被踢/120 有界退避与恢复后等显式 @。
// 全程假发送/假 OneBot/假 agent/假时钟，不连接真实 QQ、不发任何真实消息。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { loadOutboundSandbox } from './helpers/onebot-outbound-sandbox.mjs'
import { loadInboundPipelineSandbox } from './helpers/inbound-pipeline-sandbox.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const OB = join(here, '..', 'overlay', 'dsh-onebot-qq', 'lib') + '/'
const imp = name => import(pathToFileURL(OB + name).href)
const { takeFirstStreamUnit, alignFinalTail, StreamFirstReply } = await imp('stream-first-reply.js')
const { AsyncTaskRunner } = await imp('async-task-runner.js')
const { GroupSendRecovery, classifyGroupSendFailure, messageFingerprint, ConfirmedGroupMessages } = await imp('group-send-recovery.js')
const { GroupAvailability } = await imp('group-availability.js')
const { GroupFollowupWindow, isFollowupCandidate, buildFollowupNote } = await imp('group-followup.js')
const sandbox = await loadOutboundSandbox()
const { OutboundPipeline } = sandbox
const { attachTaskToWorkspace, detachTaskFromWorkspace } = await imp('task-workspace.js')
const { classifyTaskComplexity, buildTaskExecutionPrompt, hasTaskSkillTool, hasTaskSkillAuthoringTool, resolveTaskAgentPreset } = await imp('task-profile.js')
const tick = async (ms = 0) => new Promise(r => setTimeout(r, ms))
async function waitUntil(fn, label, timeout = 1500) {
  const started = Date.now()
  while (!fn()) {
    if (Date.now() - started > timeout) throw new Error('waitUntil timeout: ' + label)
    await tick(5)
  }
}

test('A 流式首泡：分界、推理不外泄、无可见文字零发送、尾段对齐不重、撤回/改水位取消', async () => {
  assert.equal(takeFirstStreamUnit('', 360), null)
  assert.equal(takeFirstStreamUnit('还没说完', 360), null)
  assert.deepEqual(takeFirstStreamUnit('好的，我查一下。马上回来', 360), { kind: 'bubble', raw: '好的，我查一下。', rest: '马上回来' })
  assert.equal(takeFirstStreamUnit('[[不回]]', 360).kind, 'silent')
  assert.equal(takeFirstStreamUnit('[[不回', 360), null, '沉默哨兵分片时不能先发半截')
  assert.equal(alignFinalTail('好的，我查一下。马上回来', ['好的，我查一下。']), '马上回来')
  assert.equal(alignFinalTail('好的，我查一下。', ['好的，我查一下。']), '')
  assert.equal(alignFinalTail('重写后的完整最终答案', ['旧的草稿']), '重写后的完整最终答案')

  const sent = []
  const coord = new StreamFirstReply({
    sendToChat: async (_chat, text) => { sent.push(text); return ['fake-' + sent.length] },
    log: () => {}, isOwnerPrivate: id => id === 'private:10001', isCurrent: () => true,
    settings: { enabled: true, maxFirstBubbleChars: 360 }, now: () => 1000,
  })
  const agent = { session: { id: 'sess-main' } }
  const frame = (type, extra) => ({ agent, frame: { type, attemptId: 'a1', revision: extra.revision ?? 1, ...extra } })
  const t1 = coord.arm({ chatId: 'private:10001', sessionId: 'sess-main', sourceMessageId: 'src-1', userId: '10001', receivedAt: 900 })
  assert.ok(t1)
  assert.equal(coord.arm({ chatId: 'group:9', sessionId: 'g', sourceMessageId: 'x', userId: '1' }), null, '群聊不签发票据')
  coord.onTurnStart('private:10001', 'sess-main', { data: { turn: 7 } })
  coord.onAssistantStream(frame('start', { revision: 1, turn: 7, step: 0 }))
  coord.onAssistantStream(frame('chunk', { revision: 2, turn: 7, index: 0, chunk: { type: 'reasoning-delta', text: '不能外泄的思考' } }))
  assert.deepEqual(sent, [], 'reasoning 不算可见首泡')
  coord.onAssistantStream(frame('chunk', { revision: 3, turn: 7, index: 1, chunk: { type: 'text-delta', text: '好的，我查一下。' } }))
  await t1.chain
  assert.deepEqual(sent, ['好的，我查一下。'], '第一段一闭合就抢占发送')
  coord.onAssistantStream(frame('chunk', { revision: 4, turn: 7, index: 2, chunk: { type: 'text-delta', text: '马上回来，还有更多。' } }))
  coord.onAssistantStream(frame('end', { revision: 5, turn: 7, index: 3, outcome: { kind: 'committed' } }))
  assert.equal(coord.onAssistantMessage('private:10001', { id: 'am-1', content: [{ type: 'text', text: '好的，我查一下。马上回来，还有更多。' }] }, { turn: 7, step: 0 }), true)
  assert.equal(coord.onTurnEnd('private:10001', 'sess-main', { data: { reason: { kind: 'completed' } } }, 7), true)
  await t1.chain
  assert.deepEqual(sent, ['好的，我查一下。', '马上回来，还有更多。'], 'turn/end 只发未送达尾段，不重复首泡')
  assert.equal(t1.status, 'done')
  const beforeDup = sent.length
  coord.onAssistantStream(frame('chunk', { revision: 9, turn: 7, index: 99, chunk: { type: 'text-delta', text: '迟到重复帧。' } }))
  coord.onAssistantMessage('private:10001', { id: 'am-1', content: [{ type: 'text', text: '好的，我查一下。马上回来，还有更多。' }] }, { turn: 7, step: 0 })
  await tick(10)
  assert.equal(sent.length, beforeDup, '回合结束后迟到/重复事件不重发')

  // 二轮：带工具调用的可见文字。首段立即发；同一 durable 消息只补尾段。
  const t2 = coord.arm({ chatId: 'private:10001', sessionId: 'sess-main', sourceMessageId: 'src-2', userId: '10001', receivedAt: 1100 })
  coord.onTurnStart('private:10001', 'sess-main', { data: { turn: 8 } })
  const f2 = (type, extra) => ({ agent, frame: { type, attemptId: 'a2', revision: extra.revision, turn: 8, ...extra } })
  coord.onAssistantStream(f2('start', { revision: 1, step: 0 }))
  coord.onAssistantStream(f2('chunk', { revision: 2, index: 0, chunk: { type: 'text-delta', text: '正在查。' } }))
  await t2.chain
  coord.onAssistantStream(f2('chunk', { revision: 3, index: 1, chunk: { type: 'tool-call-delta', id: 'call1', name: 'read', argumentsDelta: '{}' } }))
  coord.onAssistantStream(f2('end', { revision: 4, index: 2, outcome: { kind: 'committed' } }))
  coord.onAssistantMessage('private:10001', { id: 'am-2', content: [{ type: 'text', text: '正在查。正在读文件。' }, { type: 'tool-call', id: 'call1', name: 'read' }] }, { turn: 8, step: 0 })
  await t2.chain
  assert.deepEqual(sent.slice(-2), ['正在查。', '正在读文件。'])
  coord.onTurnEnd('private:10001', 'sess-main', { data: { reason: { kind: 'completed' } } }, 8)
  await t2.chain
  assert.equal(sent.at(-1), '正在读文件。')

  // 原消息撤回在首泡真正送达前到达：已排队的发送任务也必须作废。
  const countBeforeRecall = sent.length
  const t3 = coord.arm({ chatId: 'private:10001', sessionId: 'sess-main', sourceMessageId: 'src-3', userId: '10001', receivedAt: 1200 })
  coord.onTurnStart('private:10001', 'sess-main', { data: { turn: 9 } })
  const f3 = (type, extra) => ({ agent, frame: { type, attemptId: 'a3', revision: extra.revision, turn: 9, ...extra } })
  coord.onAssistantStream(f3('start', { revision: 1, step: 0 }))
  coord.onAssistantStream(f3('chunk', { revision: 2, index: 0, chunk: { type: 'text-delta', text: '这条不该发出。' } }))
  coord.noteRecall({ post_type: 'notice', notice_type: 'friend_recall', user_id: '10001', message_id: 'src-3' })
  await t3.chain
  coord.onAssistantMessage('private:10001', { id: 'am-3', content: [{ type: 'text', text: '这条不该发出。也不要发尾段。' }] }, { turn: 9, step: 0 })
  coord.onTurnEnd('private:10001', 'sess-main', { data: { reason: { kind: 'cancelled' } } }, 9)
  await t3.chain
  assert.equal(sent.length, countBeforeRecall, '撤回后首泡和尾段都不发')
  assert.equal(t3.cancelled, true)

  // 主人又发新消息：尚未绑定回合的旧来源票据被顶掉，新消息自己的票据不受影响。
  const t4 = coord.arm({ chatId: 'private:10001', sessionId: 'sess-main', sourceMessageId: 'src-4', userId: '10001' })
  coord.noteIncoming({ chatId: 'private:10001', userId: '10001', messageId: 'src-5' })
  assert.equal(t4.cancelled, true)
  assert.equal(t4.cancelReason, 'source-changed')
  coord.pending.clear(); coord.active.clear(); coord.activeBySession.clear()

  // 只有工具调用/思考，没有模型可见文字：零发送，不写死任何回执。
  const sent2 = []
  const c2 = new StreamFirstReply({ sendToChat: async (_c, t) => { sent2.push(t); return ['id'] }, isOwnerPrivate: () => true, isCurrent: () => true, settings: { enabled: true }, log: () => {} })
  const t5 = c2.arm({ chatId: 'private:10001', sessionId: 's', sourceMessageId: 'src-6', userId: '10001' })
  c2.onTurnStart('private:10001', 's', { data: { turn: 1 } })
  const a5 = { agent: { session: { id: 's' } } }
  c2.onAssistantStream({ agent: a5.agent, frame: { type: 'start', attemptId: 'only-tools', revision: 1, turn: 1, step: 0 } })
  c2.onAssistantStream({ agent: a5.agent, frame: { type: 'chunk', attemptId: 'only-tools', revision: 2, turn: 1, index: 0, chunk: { type: 'tool-call-delta', id: 'x', name: 'bash', argumentsDelta: '{}' } } })
  c2.onAssistantStream({ agent: a5.agent, frame: { type: 'end', attemptId: 'only-tools', revision: 3, turn: 1, index: 1, outcome: { kind: 'committed' } } })
  c2.onAssistantMessage('private:10001', { id: 'am-6', content: [{ type: 'tool-call', id: 'x', name: 'bash' }] }, { turn: 1, step: 0 })
  c2.onTurnEnd('private:10001', 's', { data: { reason: { kind: 'completed' } } }, 1)
  await t5.chain; await tick(10)
  assert.deepEqual(sent2, [], '无模型可见文本时不伪造首泡或固定回执')
})

test('B 显式 /task：仅管理员本人私聊、编号回执、独立后台执行、状态/取消/并发/持久化恢复与通知不重复', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'onebot-task-test-'))
  const makeLauncher = () => {
    let seq = 0
    const launches = []
    const launchAgent = async task => {
      const sid = 'fake-task-session-' + (++seq)
      let resolveIdle
      const idle = new Promise(r => { resolveIdle = r })
      const rec = {
        task, sid, sessionId: sid, started: false, cancelled: false, cancelledCause: null, disposed: false, idle,
        contextSamples: task.prompt.includes('检查磁盘占用') ? [123, 456] : [],
        readPromptTokens() { return this.contextSamples.shift() ?? null },
        readTokenUsage() { return { uncachedInputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 1 } },
        start() { this.started = true },
        cancel(cause) { this.cancelled = true; this.cancelledCause = cause; resolveIdle() },
        whenIdle() { return idle },
        async dispose() { this.disposed = true },
        finish(reason = { kind: 'completed' }) { this.reason = reason; resolveIdle() },
      }
      launches.push(rec)
      return rec
    }
    return { launchAgent, launches }
  }
  try {
    const messages = []
    const launcher = makeLauncher()
    const runner = new AsyncTaskRunner({
      sendToChat: async (chatId, text) => { messages.push({ chatId, text }); return ['msg-' + messages.length] },
      log: () => {}, stateFile: join(dir, 'tasks.json'), adminUsers: ['10001', '20002'], launchAgent: launcher.launchAgent,
      settings: { enabled: true, maxConcurrent: 2, maxQueued: 3, timeoutMs: 50000, maxResultChars: 500 },
    })
    await runner.start()
    assert.deepEqual(await runner.handleCommand({ chatId: 'group:10001', userId: '10001', text: '/task 越权吗' }), { handled: true, ok: false, error: '仅管理员本人私聊可用' })
    assert.equal((await runner.handleCommand({ chatId: 'private:30003', userId: '30003', text: '/task hi' })).ok, false)
    assert.equal(launcher.launches.length, 0, '非管理员/群聊不启动 agent')
    assert.equal(runner.isAdminPrivate('private:20002', '20002'), true, 'adminUsers 中的第二位管理员也有后台任务权限')
    assert.equal(runner.isAdminPrivate('private:10001', '20002'), false, '管理员不能冒用另一位管理员的私聊会话')
    assert.equal(messages.length, 0, '拒绝不向群发回执')

    const r1 = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 检查磁盘占用' })
    assert.equal(r1.ok, true); assert.equal(r1.taskId, 'T1')
    assert.match(messages[0].text, /已接单 T1/)
    await tick(5)
    assert.equal(launcher.launches.length, 1)
    let rec = launcher.launches[0]
    assert.equal(rec.started, true); assert.match(rec.task.prompt, /检查磁盘占用/)
    runner.onSessionEvent(rec.sid, { seq: 1, type: 'turn/start', data: { turn: 1 } })
    runner.onSessionEvent(rec.sid, { seq: 2, type: 'step/start', data: { turn: 1, step: 1 } })
    runner.onSessionEvent(rec.sid, { seq: 3, type: 'tool/call', data: { turn: 1, step: 1, callId: 'call-1', name: 'read_file' } })
    runner.onSessionEvent(rec.sid, { seq: 4, type: 'tool/result', data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'call-1' }, toolCallId: 'call-1', isError: false } } })
    runner.onSessionEvent(rec.sid, { seq: 5, type: 'assistant/message', data: { usage: { inputTokens: 10, outputTokens: 5 }, message: { content: [{ type: 'reasoning', text: '内部推理不转发' }, { type: 'text', text: '磁盘可用 42GB。' }] } } })
    runner.onSessionEvent(rec.sid, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
    rec.finish()
    await waitUntil(() => runner.tasks.get('T1').delivery === 'sent', 'T1 completed notification')
    assert.equal(runner.tasks.get('T1').status, 'completed')
    assert.equal(runner.tasks.get('T1').turnsStarted, 1)
    assert.equal(runner.tasks.get('T1').modelSteps, 1)
    assert.equal(runner.tasks.get('T1').toolCalls, 1)
    assert.equal(runner.tasks.get('T1').toolResults, 1)
    assert.equal(runner.tasks.get('T1').toolErrors, 0)
    assert.equal(runner.tasks.get('T1').promptTokensStart, 123)
    assert.equal(runner.tasks.get('T1').promptTokensEnd, 456)
    assert.deepEqual(runner.tasks.get('T1').tokenUsage, { uncachedInputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 1, totalTokens: 18 })
    assert.equal(messages.length, 2)
    assert.match(messages[1].text, /后台任务 \[T1\] 已完成/)
    assert.match(messages[1].text, /磁盘可用 42GB。/)
    assert.doesNotMatch(messages[1].text, /内部推理/)
    await runner.notifyPending()
    await tick(20)
    assert.equal(messages.length, 2, '结果只通知一次')

    // 失败
    const rf = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 会失败的任务' })
    await tick(5)
    rec = launcher.launches.at(-1)
    runner.onSessionEvent(rec.sid, { type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'boom-test' } } } })
    rec.finish({ kind: 'error', error: new Error('boom-test') })
    await waitUntil(() => runner.tasks.get(rf.taskId).delivery === 'sent', 'failed notification')
    assert.equal(runner.tasks.get(rf.taskId).status, 'failed')
    assert.match(messages.at(-1).text, /执行失败.*boom-test/)

    // 取消运行中任务
    const rc = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 可以取消的任务' })
    await tick(5)
    rec = launcher.launches.at(-1)
    const cancelReply = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task cancel ' + rc.taskId })
    assert.equal(cancelReply.ok, true)
    assert.equal(rec.cancelled, true)
    await waitUntil(() => runner.tasks.get(rc.taskId).delivery === 'sent', 'cancel notification')
    assert.equal(runner.tasks.get(rc.taskId).status, 'cancelled')
    assert.match(messages.at(-1).text, new RegExp('后台任务 \\[' + rc.taskId + '\\] 已取消'))
    // 状态查询零模型
    const rs = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task status ' + rc.taskId })
    assert.equal(rs.ok, true); assert.equal(rs.task.status, 'cancelled')
    assert.match(messages.at(-1).text, /已取消/)

    // 第二位 adminUsers 管理员必须能完整派发并收到自己的任务结果。
    const admin2 = await runner.handleCommand({ chatId: 'private:20002', userId: '20002', text: '/task 第二位管理员执行任务' })
    assert.equal(admin2.ok, true)
    await tick(5)
    rec = launcher.launches.at(-1)
    runner.onSessionEvent(rec.sid, { seq: 1, type: 'turn/start', data: { turn: 1 } })
    runner.onSessionEvent(rec.sid, { seq: 2, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '第二位管理员的任务已完成。' }] } } })
    runner.onSessionEvent(rec.sid, { seq: 3, type: 'turn/end', data: { reason: { kind: 'completed' } } })
    rec.finish()
    await waitUntil(() => runner.tasks.get(admin2.taskId).delivery === 'sent', 'second admin task notification')
    assert.equal(runner.tasks.get(admin2.taskId).status, 'completed')
    assert.equal(runner.tasks.get(admin2.taskId).tokenUsage, undefined, '没有供应商用量事件时不得伪造零 Token')
    assert.equal(messages.at(-1).chatId, 'private:20002', '结果只回到派发任务的管理员私聊')
    assert.match(messages.at(-1).text, /第二位管理员的任务已完成/)

    await runner.stop()
    const disk = JSON.parse(await readFile(join(dir, 'tasks.json'), 'utf8'))
    assert.ok(Array.isArray(disk.tasks) && disk.tasks.some(t => t.id === 'T1' && t.status === 'completed'))

    // 重启恢复：运行中的任务不自动重放；终态未通知的结果在连接可用后只补发一次。
    const launcher2 = makeLauncher()
    const state2 = join(dir, 'restart.json')
    const runnerA = new AsyncTaskRunner({
      sendToChat: async () => ['x'], log: () => {}, stateFile: state2, adminUsers: ['10001'], launchAgent: launcher2.launchAgent,
      settings: { enabled: true, maxConcurrent: 1, maxQueued: 2, timeoutMs: 50000 },
    })
    await runnerA.start()
    await runnerA.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 重启前运行中' })
    await tick(5)
    await runnerA.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 重启前排队' })
    assert.equal(launcher2.launches.length, 1)
    await runnerA.stop()
    assert.equal(runnerA.tasks.get('T1').status, 'failed')
    const restored = []
    const runnerB = new AsyncTaskRunner({
      sendToChat: async (_c, text) => { restored.push(text); return ['y'] }, log: () => {}, stateFile: state2, adminUsers: ['10001'], launchAgent: async () => { throw new Error('restored tasks must not relaunch') },
      settings: { enabled: true, maxConcurrent: 1, maxQueued: 2, timeoutMs: 50000 },
    })
    await runnerB.start()
    await tick(20)
    assert.equal(restored.length, 0, '自动恢复不重放，等通知条件满足')
    await runnerB.notifyPending()
    await waitUntil(() => restored.length >= 2, 'restart notifications')
    assert.equal(restored.filter(t => /T1/.test(t) && /尚未完成|中断/.test(t)).length, 1)
    assert.equal(restored.filter(t => /T2/.test(t) && /已取消/.test(t)).length, 1)
    assert.equal(runnerB.tasks.get('T1').status, 'failed')
    assert.equal(runnerB.tasks.get('T2').status, 'cancelled')
    await runnerB.notifyPending()
    await tick(20)
    assert.equal(restored.length, 2, '重启补发防重复')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('后台任务执行画像只提供粗略规模提示，Skill 与执行器由模型自主选择', async () => {
  assert.equal(classifyTaskComplexity('查一下 D 盘剩余空间'), 'standard')
  assert.equal(classifyTaskComplexity('计算 128 * 37'), 'standard')
  assert.equal(classifyTaskComplexity('帮我看看这个报错'), 'standard')
  assert.equal(classifyTaskComplexity('读取文件并总结'), 'standard')
  assert.equal(classifyTaskComplexity('打开浏览器搜索天气'), 'standard')
  assert.equal(classifyTaskComplexity('分析并重构 QQ 任务系统'), 'complex')
  assert.equal(classifyTaskComplexity('删除旧备份并部署新版本'), 'complex')
  const prompt = buildTaskExecutionPrompt('计算 128 * 37', 'standard')
  assert.match(prompt, /首次规划允许投入足够思考时间/)
  assert.match(prompt, /进入执行后，以真实结果驱动局部调整/)
  assert.match(prompt, /Skills|Skill 目录/)
  assert.match(prompt, /由你根据任务目标/)
  assert.match(prompt, /调用 skill 工具加载完整说明/)
  assert.match(prompt, /agent\/pre-step 自动注入/)
  assert.match(prompt, /用户明确要求创建或修改 Skill/)
  assert.match(prompt, /\.dsh\/skills/)
  assert.match(prompt, /\.agents\/skills/)
  assert.match(prompt, /合法的 name 和 description/)
  assert.match(prompt, /普通任务不自动沉淀为 Skill/)
  assert.match(prompt, /Skill 是流程与知识说明，不是执行权限/)
  assert.match(prompt, /实际文件、命令、网络及外部操作仍必须通过当前真实可用且已授权的工具完成/)
  assert.match(prompt, /没有 Skill 目录\/skill 工具/)
  assert.match(prompt, /避免每一步都重新长篇规划/)
  assert.match(prompt, /任务内容：/)

  const resolve = async id => ({ id })
  assert.equal(await resolveTaskAgentPreset({ resolve, defaultId: 'router-flash' }, {
    taskPreset: 'task-lean', chatPreset: 'chat-main',
  }), 'task-lean')
  assert.equal(await resolveTaskAgentPreset({ resolve, defaultId: 'router-flash' }, {
    taskPreset: '', chatPreset: 'chat-main',
  }), 'chat-main')
  assert.equal(await resolveTaskAgentPreset({ resolve, defaultId: 'router-flash' }, {}), 'router-flash')
  await assert.rejects(() => resolveTaskAgentPreset({ resolve: async id => { if (!id) throw new Error('agent-preset/no-default') ; return { id } }, defaultId: undefined }, {}), /default|预设/i)
  await assert.rejects(() => resolveTaskAgentPreset({ resolve: async id => ({ id, broken: 'missing tool plugin' }) }, {
    taskPreset: 'broken-task',
  }), /预设不可用/)
})

test('后台任务区分 Skill 读取能力与显式 Skill 编写能力', async () => {
  assert.equal(hasTaskSkillTool({ tools: { get: name => name === 'skill' ? { name } : undefined } }), true)
  assert.equal(hasTaskSkillTool({ tools: { get: () => undefined } }), false)
  assert.equal(hasTaskSkillTool({}), false)
  assert.equal(hasTaskSkillTool({ tools: { get: () => { throw new Error('tool registry unavailable') } } }), false)
  assert.equal(hasTaskSkillAuthoringTool({ tools: { get: name => name === 'write' ? { name } : undefined } }), true)
  assert.equal(hasTaskSkillAuthoringTool({ tools: { get: name => name === 'edit' ? { name } : undefined } }), true)
  assert.equal(hasTaskSkillAuthoringTool({ tools: { get: name => ['write', 'edit'].includes(name) ? { name } : undefined } }), true)
  assert.equal(hasTaskSkillAuthoringTool({ tools: { get: () => undefined } }), false)
  assert.equal(hasTaskSkillAuthoringTool({}), false)
  assert.equal(hasTaskSkillAuthoringTool({ tools: { get: () => { throw new Error('tool registry unavailable') } } }), false)
})

test('后台任务工作区：cwd 必须匹配，成功登记归属，失败时 fail closed 并可解绑', async () => {
  const calls = []
  const workspace = {
    attachSession: async id => { calls.push(['attach', id]) },
    detachSession: async id => { calls.push(['detach', id]) },
  }
  const registry = {
    resolveByPath: async path => { calls.push(['resolve', path]); return workspace },
    create: async path => { calls.push(['create', path]); return workspace },
  }
  const attached = await attachTaskToWorkspace({
    workspaceRegistry: registry, sessionId: 'task-session-1',
    headerCwd: 'D:\\work\\xiaoman', expectedCwd: 'D:\\work\\xiaoman',
  })
  assert.equal(attached.attached, true)
  await detachTaskFromWorkspace(attached, 'task-session-1')
  assert.deepEqual(calls, [
    ['resolve', 'D:\\work\\xiaoman'],
    ['attach', 'task-session-1'],
    ['detach', 'task-session-1'],
  ])

  let touched = false
  await assert.rejects(() => attachTaskToWorkspace({
    workspaceRegistry: { resolveByPath: async () => { touched = true } },
    sessionId: 'task-session-2',
    headerCwd: 'D:\\other', expectedCwd: 'D:\\work\\xiaoman',
  }), /工作目录.*不一致/)
  assert.equal(touched, false, 'cwd 不匹配时不得访问工作区注册表')

  await assert.rejects(() => attachTaskToWorkspace({
    workspaceRegistry: {
      resolveByPath: async () => workspace,
    },
    sessionId: 'task-session-3',
    headerCwd: 'D:\\work\\xiaoman', expectedCwd: 'D:\\work\\xiaoman',
  }), /WorkspaceRegistry 接口不完整/)

  await assert.rejects(() => attachTaskToWorkspace({
    workspaceRegistry: undefined,
    sessionId: 'task-session-missing-registry',
    headerCwd: 'D:\\\\work\\\\xiaoman', expectedCwd: 'D:\\\\work\\\\xiaoman',
  }), /WorkspaceRegistry 不可用/)

  const failingWorkspace = {
    attachSession: async () => { throw new Error('workspace already owned') },
    detachSession: async () => {},
  }
  await assert.rejects(() => attachTaskToWorkspace({
    workspaceRegistry: {
      resolveByPath: async () => failingWorkspace,
      create: async () => failingWorkspace,
    },
    sessionId: 'task-session-4',
    headerCwd: 'D:\\work\\xiaoman', expectedCwd: 'D:\\work\\xiaoman',
  }), /workspace already owned/)
})

test('后台任务硬超时：whenIdle 永不返回时取消/释放会话并继续队列', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'onebot-task-timeout-'))
  const launches = []
  const runner = new AsyncTaskRunner({
    sendToChat: async () => ['sent'],
    log: () => {},
    stateFile: join(dir, 'tasks.json'),
    adminUsers: ['10001'],
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 2, timeoutMs: 60 },
    launchAgent: async task => {
      const rec = {
        task, sessionId: 'timeout-session-' + (launches.length + 1),
        cancelled: false, disposed: false,
        start() {
          if (task.prompt.includes('卡住')) return
          runner.onSessionEvent(this.sessionId, { type: 'turn/start', seq: 1 })
          runner.onSessionEvent(this.sessionId, { type: 'assistant/message', seq: 2, data: { message: { content: [{ type: 'text', text: '后续任务完成' }] } } })
          runner.onSessionEvent(this.sessionId, { type: 'turn/end', seq: 3, data: { reason: { kind: 'completed' } } })
        },
        whenIdle() { return task.prompt.includes('卡住') ? new Promise(() => {}) : Promise.resolve() },
        cancel() { this.cancelled = true },
        dispose() { this.disposed = true },
      }
      launches.push(rec)
      return rec
    },
  })
  try {
    await runner.start()
    const first = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 卡住的工具调用' })
    const second = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 后续任务' })
    await waitUntil(() => runner.tasks.get(first.taskId)?.status === 'failed' && runner.tasks.get(second.taskId)?.status === 'completed', 'timeout releases task slot', 3000)
    assert.equal(launches.length, 2, '第一个任务超时后队列继续启动')
    assert.equal(launches[0].cancelled, true, '超时向 Agent 发出取消')
    assert.equal(launches[0].disposed, true, '不响应取消的会话仍被释放')
    assert.match(runner.tasks.get(first.taskId).error, /超时/)
    await runner.stop()
  } finally {
    await runner.stop()
    await rm(dir, { recursive: true, force: true })
  }
})

test('后台任务工作区挂载卡住也受硬超时约束，Agent 已可取消释放', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'onebot-task-workspace-timeout-'))
  const launches = []
  const runner = new AsyncTaskRunner({
    sendToChat: async () => ['sent'],
    log: () => {},
    stateFile: join(dir, 'tasks.json'),
    adminUsers: ['10001'],
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 2, timeoutMs: 60 },
    launchAgent: async task => {
      const rec = {
        task, sessionId: 'workspace-timeout-session-' + (launches.length + 1),
        started: false, cancelled: false, disposed: false,
        prepare() { return task.prompt.includes('挂载卡住') ? new Promise(() => {}) : Promise.resolve() },
        start() {
          this.started = true
          runner.onSessionEvent(this.sessionId, { type: 'turn/start', seq: 1 })
          runner.onSessionEvent(this.sessionId, { type: 'assistant/message', seq: 2, data: { message: { content: [{ type: 'text', text: '后续任务完成' }] } } })
          runner.onSessionEvent(this.sessionId, { type: 'turn/end', seq: 3, data: { reason: { kind: 'completed' } } })
        },
        whenIdle() { return Promise.resolve() },
        cancel() { this.cancelled = true },
        dispose() { this.disposed = true },
      }
      launches.push(rec)
      return rec
    },
  })
  try {
    await runner.start()
    const first = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 工作区挂载卡住' })
    const second = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 后续任务' })
    await waitUntil(() => runner.tasks.get(first.taskId)?.status === 'failed' && runner.tasks.get(second.taskId)?.status === 'completed', 'workspace timeout releases task slot', 3000)
    assert.equal(launches[0].started, false, '工作区未完成登记时不得启动模型')
    assert.equal(launches[0].cancelled, true, '工作区挂载超时会取消 Agent')
    assert.equal(launches[0].disposed, true, '工作区挂载超时会释放 Agent')
  } finally {
    await runner.stop()
    await rm(dir, { recursive: true, force: true })
  }
})


test('后台任务即使是简单计算也先交给模型判断，再由模型决定执行路径', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'onebot-task-model-route-'))
  const sent = []
  let launched = 0
  let started = 0
  let runner
  runner = new AsyncTaskRunner({
    sendToChat: async (_chatId, text) => { sent.push(text); return ['sent-' + sent.length] },
    log: () => {},
    stateFile: join(dir, 'tasks.json'),
    adminUsers: ['10001'],
    launchAgent: async task => {
      launched += 1
      assert.equal(task.executionMode, 'standard')
      return {
        sessionId: 'mock-model-task',
        prepare: async () => {},
        start: async () => {
          started += 1
          runner.onSessionEvent('mock-model-task', { type: 'turn/start', seq: 1, data: {} })
          runner.onSessionEvent('mock-model-task', { type: 'step/start', seq: 2, data: {} })
          runner.onSessionEvent('mock-model-task', { type: 'assistant/message', seq: 3, data: { message: { content: [{ type: 'text', text: '计算结果：4736' }] } } })
          runner.onSessionEvent('mock-model-task', { type: 'turn/end', seq: 4, data: { reason: { kind: 'completed' } } })
        },
        whenIdle: async () => {},
        dispose: async () => {},
      }
    },
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 1, timeoutMs: 5000 },
  })
  try {
    await runner.start()
    const accepted = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 计算 128 * 37' })
    assert.equal(accepted.ok, true)
    await waitUntil(() => runner.tasks.get(accepted.taskId)?.delivery === 'sent', 'model-routed task notification delivered')
    const task = runner.tasks.get(accepted.taskId)
    assert.equal(task.result, '计算结果：4736')
    assert.equal(task.turnsStarted, 1)
    assert.equal(task.modelSteps, 1)
    assert.equal(launched, 1)
    assert.equal(started, 1)
    assert.match(sent.at(-1), /计算结果：4736/)
  } finally {
    await runner.stop()
    await rm(dir, { recursive: true, force: true })
  }
})

test('旧版 quick 任务恢复后强制走模型执行路径，不再存在无模型快速通道', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'onebot-task-legacy-quick-'))
  const stateFile = join(dir, 'tasks.json')
  await writeFile(stateFile, JSON.stringify({
    version: 1,
    nextSeq: 2,
    tasks: [{
      id: 'T1', chatId: 'private:10001', ownerId: '10001',
      prompt: '计算 128 * 37', executionMode: 'quick', status: 'queued',
      createdAt: Date.now(), updatedAt: Date.now(), notified: true, delivery: 'sent',
    }],
  }), 'utf8')
  let observedMode
  const runner = new AsyncTaskRunner({
    sendToChat: async () => ['receipt'],
    log: () => {},
    stateFile,
    adminUsers: ['10001'],
    launchAgent: async task => {
      observedMode = task.executionMode
      throw new Error('stop after checking legacy migration')
    },
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 1, timeoutMs: 5000 },
  })
  try {
    await runner.start()
    await waitUntil(() => observedMode !== undefined, 'legacy quick task migrated to model route')
    assert.equal(observedMode, 'standard')
    assert.equal(runner.tasks.get('T1').executionMode, 'standard')
    await waitUntil(() => runner.tasks.get('T1')?.status === 'failed', 'legacy task launcher failure settled')
  } finally {
    await runner.stop()
    await rm(dir, { recursive: true, force: true })
  }
})

test('后台任务 Token Meter 卡住也受硬超时约束，不得阻塞后续任务', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'onebot-task-meter-timeout-'))
  const launches = []
  const runner = new AsyncTaskRunner({
    sendToChat: async () => ['sent'],
    log: () => {},
    stateFile: join(dir, 'tasks.json'),
    adminUsers: ['10001'],
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 2, timeoutMs: 60 },
    launchAgent: async task => {
      const rec = {
        task, sessionId: 'meter-timeout-session-' + (launches.length + 1),
        started: false, cancelled: false, disposed: false,
        readPromptTokens() { return task.prompt.includes('计量卡住') ? new Promise(() => {}) : null },
        start() {
          this.started = true
          runner.onSessionEvent(this.sessionId, { type: 'turn/start', seq: 1 })
          runner.onSessionEvent(this.sessionId, { type: 'assistant/message', seq: 2, data: { message: { content: [{ type: 'text', text: '后续任务完成' }] } } })
          runner.onSessionEvent(this.sessionId, { type: 'turn/end', seq: 3, data: { reason: { kind: 'completed' } } })
        },
        whenIdle() { return Promise.resolve() },
        cancel() { this.cancelled = true },
        dispose() { this.disposed = true },
      }
      launches.push(rec)
      return rec
    },
  })
  try {
    await runner.start()
    const first = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 计量卡住' })
    const second = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 后续任务' })
    await waitUntil(() => runner.tasks.get(first.taskId)?.status === 'failed' && runner.tasks.get(second.taskId)?.status === 'completed', 'meter timeout releases task slot', 3000)
    assert.equal(launches[0].started, false, '计量一直未返回时不启动模型任务')
    assert.equal(launches[0].cancelled, true, '计量超时会请求取消 Agent')
    assert.equal(launches[0].disposed, true, '计量超时会释放 Agent')
    assert.match(runner.tasks.get(first.taskId).error, /超时/)
  } finally {
    await runner.stop()
    await rm(dir, { recursive: true, force: true })
  }
})

test('后台任务创建 Agent 超时：未返回会话句柄也不能永久占用执行位', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'onebot-task-launch-timeout-'))
  const launches = []
  const runner = new AsyncTaskRunner({
    sendToChat: async () => ['sent'],
    log: () => {},
    stateFile: join(dir, 'tasks.json'),
    adminUsers: ['10001'],
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 2, timeoutMs: 60 },
    launchAgent: async task => {
      if (task.prompt.includes('创建阶段卡住')) return new Promise(() => {})
      const rec = {
        task, sessionId: 'launch-timeout-session-' + (launches.length + 1),
        start() {
          runner.onSessionEvent(this.sessionId, { type: 'turn/start', seq: 1 })
          runner.onSessionEvent(this.sessionId, { type: 'assistant/message', seq: 2, data: { message: { content: [{ type: 'text', text: '后续任务完成' }] } } })
          runner.onSessionEvent(this.sessionId, { type: 'turn/end', seq: 3, data: { reason: { kind: 'completed' } } })
        },
        whenIdle() { return Promise.resolve() },
        cancel() {}, dispose() {},
      }
      launches.push(rec)
      return rec
    },
  })
  try {
    await runner.start()
    const first = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 创建阶段卡住' })
    const second = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 后续正常任务' })
    await waitUntil(() => runner.tasks.get(first.taskId)?.status === 'failed' && runner.tasks.get(second.taskId)?.status === 'completed', 'launch timeout releases task slot', 3000)
    assert.equal(launches.length, 1, '创建超时的任务不启动 Agent，后续任务正常启动')
    assert.match(runner.tasks.get(first.taskId).error, /创建执行会话/)
  } finally {
    await runner.stop()
    await rm(dir, { recursive: true, force: true })
  }
})

test('C 群发送发后回查：永久错误优先、歧义只读 get_group_msg_history 指纹匹配、命中按成功、绝不重发写', async () => {
  assert.equal(classifyGroupSendFailure(Object.assign(new Error('OneBot action failed (retcode 120): 禁言'), { retcode: 120 })).category, 'muted')
  const retired = classifyGroupSendFailure(new Error('OneBot action failed (retcode 110): not in group'))
  assert.equal(retired.kind, 'permanent'); assert.equal(retired.category, 'kicked')
  for (const e of [{ retcode: 241 }, new Error('delivery was not confirmed'), new Error('OneBot action send_msg timed out after 30000ms'), new Error('socket hang up'), new Error('结果未知')]) {
    assert.equal(classifyGroupSendFailure(e).kind, 'ambiguous')
  }
  assert.equal(classifyGroupSendFailure(new Error('retcode 1404 bad request')).kind, 'other')
  assert.equal(classifyGroupSendFailure(new Error('retcode 120, then timeout')).category, 'muted', '永久错误优先于歧义字样')
  assert.deepEqual(messageFingerprint([{ type: 'reply', data: { id: 7 } }, { type: 'text', data: { text: '你好&#91;测试&#93;' } }]), { text: '你好[测试]', replyId: '7', mediaTypes: [], hasText: true })

  const now = 1800000000000
  let calls = []
  let slept = []
  let history = []
  let historyError = false
  const recovery = new GroupSendRecovery({
    selfId: () => '999', now: () => now, sleep: async d => { slept.push(d) }, log: () => {},
    settings: { delaysMs: [250, 650], historyCount: 12, probeTimeoutMs: 4000 },
    call: async (action, params) => {
      calls.push({ action, params })
      if (action !== 'get_group_msg_history') throw new Error('unexpected write action ' + action)
      if (historyError) throw new Error('unsupported action')
      return { messages: history }
    },
  })
  const target = [{ type: 'reply', data: { id: 7 } }, { type: 'text', data: { text: '你好[测试]' } }]
  history = [{ message_id: 501, time: Math.floor(now / 1000), user_id: 999, message: [{ type: 'reply', data: { id: 7 } }, { type: 'text', data: { text: '你好&#91;测试&#93;' } }] }]
  const hit = await recovery.recover({ groupId: '123456', message: target, startedAtMs: now })
  assert.deepEqual(hit, { status: 'matched', messageId: '501' })
  assert.equal(calls[0].action, 'get_group_msg_history'); assert.deepEqual(calls[0].params, { group_id: 123456, count: 12 })
  assert.deepEqual(slept, [250])
  assert.equal(calls.filter(c => c.action === 'send_msg').length, 0, '只读回查绝不重发写请求')
  assert.equal(recovery.registry.has('999', '123456', '501'), true)
  assert.equal(recovery.registry.has('998', '123456', '501'), false, '已确认 ID 按 bot 账号隔离')
  assert.equal(recovery.registry.has('999', '654321', '501'), false, '已确认 ID 按群隔离')
  // 同一历史命中已确认 ID 后不能再把它当作新回执。
  assert.notEqual((await recovery.recover({ groupId: '123456', message: target, startedAtMs: now })).status, 'matched')
  const reg = new ConfirmedGroupMessages({ maxGroups: 2, maxPerGroup: 2 })
  reg.mark('a', 'g1', '1'); reg.mark('a', 'g1', '2'); reg.mark('a', 'g1', '3'); assert.equal(reg.has('a', 'g1', '1'), false); assert.equal(reg.size, 2)
  reg.mark('a', 'g2', '1'); reg.mark('a', 'g3', '1'); assert.equal(reg.has('a', 'g1', '3'), false, '群桶有界 LRU')

  // 确认未送达：两次有效历史都无匹配 => not-found，仍不重发。
  calls = []; slept = []; history = []
  const miss = await recovery.recover({ groupId: '123456', message: target, startedAtMs: now })
  assert.equal(miss.status, 'not-found'); assert.deepEqual(slept, [250, 650]); assert.equal(calls.length, 2)
  // 无历史接口/异常去重形状：降级不确认、不抛写错误。
  calls = []; slept = []; historyError = true
  const unavailable = await recovery.recover({ groupId: '123456', message: target, startedAtMs: now })
  assert.equal(unavailable.status, 'unavailable'); assert.ok(calls.every(c => c.action === 'get_group_msg_history'))
  historyError = false

  // Outbound 集成：歧义已送达→按成功返回；只尝试一次 send_msg。
  const integration = async ({ sendError, historyResult }) => {
    const trace = []; const delivered = []; const failures = []
    let writeCalls = 0; let histCalls = 0
    const rec = new GroupSendRecovery({
      selfId: () => '999', now: () => now, sleep: async () => {}, log: () => {},
      settings: { delaysMs: [250, 650], historyCount: 12, probeTimeoutMs: 4000 },
      call: async (action) => {
        if (action !== 'get_group_msg_history') throw new Error('unexpected action')
        histCalls += 1
        if (historyResult instanceof Error) throw historyResult
        return historyResult
      },
    })
    const pipe = new OutboundPipeline({
      connected: () => true, config: {}, selfId: () => '999',
      call: async (action) => {
        if (action === 'send_msg') { writeCalls += 1; throw sendError }
        throw new Error('unexpected ctx action ' + action)
      },
      trace: (_c, e) => trace.push(e), onMessageSent: (c, m) => delivered.push({ c, m }), onGroupSendFailure: (c, e) => failures.push({ c, e }), log: () => {},
    }, { now: () => now, recovery: rec })
    let result; let error
    try { result = await pipe.sendMsg('group:123456', target, {}); } catch (e) { error = e; }
    return { result, error, writeCalls, histCalls, trace, delivered, failures }
  }
  const err241 = new Error('OneBot action failed (retcode 241): delivery was not confirmed')
  const ok = await integration({ sendError: err241, historyResult: { messages: [{ message_id: 'm-ok', time: Math.floor(now / 1000), sender: { user_id: 999 }, message: target }] } })
  assert.equal(ok.result, 'm-ok'); assert.equal(ok.error, undefined); assert.equal(ok.writeCalls, 1); assert.equal(ok.histCalls, 1); assert.equal(ok.delivered.length, 1); assert.equal(ok.trace.some(t => /确认已送达/.test(t.reason)), true)

  const notSent = await integration({ sendError: err241, historyResult: { messages: [] } })
  assert.ok(notSent.error); assert.equal(notSent.writeCalls, 1); assert.equal(notSent.histCalls, 2); assert.equal(notSent.delivered.length, 0); assert.equal(notSent.trace.some(t => /不自动重发/.test(t.reason)), true)

  const permanent = await integration({ sendError: Object.assign(new Error('OneBot action failed (retcode 120): muted'), { retcode: 120 }), historyResult: { messages: [] } })
  assert.ok(permanent.error); assert.equal(permanent.writeCalls, 1); assert.equal(permanent.histCalls, 0, '120 永久错误不回查'); assert.equal(permanent.failures.length, 1)

  const noHistory = await integration({ sendError: err241, historyResult: new Error('unsupported history action') })
  assert.ok(noHistory.error); assert.equal(noHistory.writeCalls, 1); assert.equal(noHistory.histCalls, 2); assert.equal(noHistory.delivered.length, 0, '无历史接口降级失败且不重发')

  const mediaPipe = await (async () => {
    let w = 0; let h = 0
    const rec = new GroupSendRecovery({ selfId: () => '999', now: () => now, sleep: async () => {}, settings: {}, call: async () => { h += 1; return { messages: [] } } })
    const pipe = new OutboundPipeline({ connected: () => true, config: {}, call: async () => { w += 1; throw err241 }, log: () => {} }, { now: () => now, recovery: rec })
    let error; try { await pipe.sendMsg('group:123456', [{ type: 'image', data: { file: 'base64://AA==' } }], {}); } catch (e) { error = e; }
    return { error, w, h }
  })()
  assert.ok(mediaPipe.error); assert.equal(mediaPipe.w, 1); assert.equal(mediaPipe.h, 0, '媒体歧义保守不自动恢复/重发')
})

test('群聊活跃期接话候选：普通续聊可交模型判断，命令/引用/@对象不绕过触发门', () => {
  const now = 1_000_000
  const window = new GroupFollowupWindow()
  const group = 'group:12345'
  assert.equal(window.arm(group, 90, now), now + 90_000)
  assert.equal(window.remainingSeconds(group, now + 1), 90)
  assert.equal(window.remainingSeconds(group, now + 90_000), 0)

  const base = { kind: 'group', text: '刚才你说的方案我还有个问题', segments: [{ type: 'text', data: { text: '刚才你说的方案我还有个问题' } }], raw: '', media: [] }
  assert.equal(isFollowupCandidate(base, { selfId: '999', botQQ: '999' }), true)
  assert.equal(isFollowupCandidate({ ...base, text: '', media: [{ kind: 'image' }] }), true, '纯图片补充仍可交模型判断')
  assert.equal(isFollowupCandidate({ ...base, replyId: '88' }), false, '引用消息不走活跃期旁路')
  assert.equal(isFollowupCandidate({ ...base, text: '/help' }), false, '斜杠命令不绕过 @ 门')
  assert.equal(isFollowupCandidate({ ...base, segments: [{ type: 'at', data: { qq: '888' } }] }, { selfId: '999' }), false, '@其他人不当作对小满接话')
  assert.equal(isFollowupCandidate({ ...base, segments: [{ type: 'at', data: { qq: '999' } }] }, { selfId: '999' }), false, '@小满走正常直接触发路径，不重复进入候选')
  assert.equal(isFollowupCandidate({ ...base, kind: 'private' }), false)
  const note = buildFollowupNote(30)
  assert.match(note, /可能是群友顺着话头补充/)
  assert.match(note, /\[\[不回\]\]/, '是否接话交给模型判断，不由规则自动回复')
})

test('QQ 入站调用顺序：命令先于限频，忙回合拦截只发生在全部门控之后', async () => {
  const source = await readFile(join(here, '..', 'overlay', 'dsh-onebot-qq', 'lib', 'inbound.js'), 'utf8')
  const start = source.indexOf('async processInbound(inbound)')
  assert.ok(start >= 0)
  const command = source.indexOf('await this.ctx.tryHandleCommand', start)
  const rateLimit = source.indexOf('this.rateLimited(chatId)', start)
  const question = source.indexOf('await this.ctx.interceptQuestionAnswer', start)
  const busy = source.indexOf('await this.ctx.interceptBusyTurn', start)
  const dispatch = source.indexOf('await this.ctx.dispatchFollowup', start)
  assert.ok(command > start && rateLimit > command, '命令不应被普通消息限频/静音误拦')
  assert.ok(question > rateLimit && busy > question && dispatch > busy, '问答与忙回合处理不得绕过前置策略门')
})

test('真实 InboundPipeline：OneBot 私聊消息完成规范化和派发，命令不消耗普通消息限频额度', async () => {
  const { InboundPipeline, normalizeOneBot11 } = await loadInboundPipelineSandbox()
  const dispatched = []
  const commands = []
  const chat = { dispatchTimes: [], loopBuffer: [], loopPending: null }
  const ctx = {
    config: {
      ignoreSelf: false, dedupWindowSeconds: 0, replyCountsAsMention: false,
      atAllCountsAsMention: false, requireMention: true, botQQ: '999',
      wakeNamesAdmin: [], wakeNamesMember: [], rateLimitPerMinute: 1,
      promptStyle: 'tag', restrictedMemberPrefix: false,
    },
    policy: { adminUsers: ['100001'] },
    selfId: () => '999',
    log: () => {},
    sweepIdleChats: async () => {},
    getChat: () => chat,
    media: { cleanupExpired: async () => {} },
    getSettings: () => ({}),
    tryHandleCommand: async (_chatId, text) => { commands.push(text); return text === '/help' },
    isSilenced: () => false,
    buildBody: async text => text,
    interceptQuestionAnswer: async () => false,
    interceptBusyTurn: async () => false,
    dispatchFollowup: async (...args) => { dispatched.push(args) },
  }
  const pipeline = new InboundPipeline(ctx)
  const first = normalizeOneBot11({
    message_type: 'private', user_id: '100001', message: [],
    raw_message: '你好，小满', message_id: 101, sender: { nickname: '测试用户' },
  })
  assert.equal(first.chatId, 'private:100001')
  assert.equal(first.text, '你好，小满')
  await pipeline.processInbound(first)
  assert.equal(dispatched.length, 1)
  assert.match(dispatched[0][1], /你好，小满/)
  assert.equal(chat.dispatchTimes.length, 1, '普通消息占用一个限频额度')

  const command = normalizeOneBot11({
    message_type: 'private', user_id: '100001', message: [],
    raw_message: '/help', message_id: 102, sender: { nickname: '测试用户' },
  })
  await pipeline.processInbound(command)
  assert.deepEqual(commands, ['你好，小满', '/help'])
  assert.equal(dispatched.length, 1, '命令由命令路由消费，不进入普通派发')
  assert.equal(chat.dispatchTimes.length, 1, '命令在限频之前被处理，不额外消耗额度')

  const groupChat = { dispatchTimes: [], loopBuffer: [], loopPending: null }
  const groupDispatched = []
  const groupCtx = {
    ...ctx,
    config: { ...ctx.config, rateLimitPerMinute: 0 },
    getChat: () => groupChat,
    groupFollowupRemaining: () => 30,
    dispatchFollowup: async (...args) => { groupDispatched.push(args) },
  }
  const groupPipeline = new InboundPipeline(groupCtx)
  const followup = normalizeOneBot11({
    message_type: 'group', group_id: '20001', user_id: '100001', message: [],
    raw_message: '刚才你说的方案我还有个问题', message_id: 201,
    sender: { nickname: '测试用户' },
  })
  await groupPipeline.processInbound(followup)
  assert.equal(groupDispatched.length, 1, '活跃期内未 @ 的自然续聊进入模型判断')
  assert.match(groupDispatched[0][1], /群聊活跃期/)
  assert.equal(groupDispatched[0][4].message.activeFollowup, true)
  assert.equal(groupDispatched[0][4].message.mentioned, false)
  // M09: malformed identity never gets a command, group buffer or turn slot.
  const before = groupDispatched.length
  for (const user_id of ['bad-sender', ' 100001', {}, ['100001'], false, null, 100001.25]) {
    assert.equal(normalizeOneBot11({
      message_type: 'group', group_id: '20001', user_id, raw_message: '/doctor export',
    }), null)
    await groupPipeline.processInbound({ ...followup, userId: user_id, text: '/doctor export' })
  }
  assert.equal(groupDispatched.length, before)
  assert.deepEqual(commands, ['你好，小满', '/help', '刚才你说的方案我还有个问题'])

})

test('D 禁言/解禁/被踢/回群/120/110 有界退避：仅目标为 bot 的群 notice、恢复后等真实 @、私聊不受影响', () => {
  const now = 2000000
  const av = new GroupAvailability({ defaultBanMs: 5000, sendErrorBackoffMs: 2000, maxBackoffMs: 10000 })
  const G = 'group:12345'
  assert.equal(av.maySend(G, now), true)
  let r = av.applyNotice({ post_type: 'notice', notice_type: 'group_ban', sub_type: 'ban', self_id: 999, group_id: '12345', user_id: 999, duration: 60 }, { selfId: '999', now })
  assert.equal(r.restricted, true); assert.equal(r.action, 'muted'); assert.equal(r.until, now + 10000, '超长禁言按上限有界退避')
  assert.equal(av.maySend(G, now), false); assert.equal(av.status(G, now).blockedBy, 'muted')
  assert.equal(av.admitInbound(G, { explicitAt: true, now }).allow, false, '禁言期间即使 @ 也不派发')
  assert.equal(av.maySend('group:99999', now), true, '群之间隔离')
  assert.equal(av.maySend('private:999', now), true, '私聊永不受群禁言影响')
  r = av.applyNotice({ post_type: 'notice', notice_type: 'group_ban', sub_type: 'lift_ban', self_id: 999, group_id: 12345, user_id: 999, duration: 0 }, { selfId: '999', now: now + 1000 })
  assert.equal(r.action, 'unmuted'); assert.equal(av.maySend(G, now + 1000), false, '解禁后先冷却，等显式 @')
  const before = av.admitInbound(G, { explicitAt: false, now: now + 1100 })
  assert.equal(before.allow, false); assert.equal(before.reason, 'explicit-mention-required')
  const after = av.admitInbound(G, { explicitAt: true, now: now + 1200 })
  assert.equal(after.allow, true); assert.equal(after.clearedMentionRequirement, true)
  assert.equal(av.maySend(G, now + 1200), true)

  // 到期自动解除硬暂停，但进入等 @ 状态；不是永久静音。
  av.applyNotice({ post_type: 'notice', notice_type: 'group_ban', sub_type: 'ban', group_id: '12345', user_id: '999', duration: '2' }, { selfId: '999', now })
  assert.equal(av.status(G, now + 1000).blocked, true)
  const expired = av.status(G, now + 2000)
  assert.equal(expired.blocked, false); assert.equal(expired.requiresMention, true); assert.equal(expired.maySend, false)
  assert.equal(av.maySend(G, now + 2000), false)
  assert.equal(av.admitInbound(G, { explicitAt: false, now: now + 2000 }).allow, false)
  assert.equal(av.admitInbound(G, { explicitAt: true, now: now + 2001 }).allow, true)

  // 被踢 -> 不在群硬暂停；重新加入 -> 先等一次显式 @。
  r = av.applyNotice({ post_type: 'notice', notice_type: 'group_decrease', sub_type: 'kick_me', group_id: '12345', user_id: '999', operator_id: '1' }, { selfId: '999', now: now + 3000 })
  assert.equal(r.restricted, true); assert.equal(r.action, 'kicked'); assert.equal(av.status(G, now + 3000).blockedBy, 'not-in-group')
  assert.equal(av.maySend(G, now + 999999), false, '离群不会随时间自动视为在群')
  assert.equal(av.maySend('private:999', now + 3000), true)
  r = av.applyNotice({ post_type: 'notice', notice_type: 'group_increase', sub_type: 'invite', group_id: '12345', user_id: '999' }, { selfId: '999', now: now + 4000 })
  assert.equal(r.action, 'joined'); assert.equal(av.status(G, now + 4000).blocked, false); assert.equal(av.maySend(G, now + 4000), false)
  assert.equal(av.admitInbound(G, { explicitAt: true, now: now + 4001 }).allow, true)

  // 字段异常/别的用户被禁/别的用户退群：不误伤机器人，不产生永久静音。
  for (const bad of [
    { notice_type: 'group_ban', sub_type: 'ban', group_id: '12345', user_id: '777', duration: 100 },
    { notice_type: 'group_ban', sub_type: 'ban', group_id: '12345', user_id: '999' },
    { notice_type: 'group_ban', sub_type: 'ban', group_id: 'bad', user_id: '999', duration: 100 },
    { notice_type: 'group_decrease', sub_type: 'kick', group_id: '12345', user_id: '777' },
  ]) {
    const beforeState = av.status(G, now + 5000)
    av.applyNotice({ post_type: 'notice', ...bad }, { selfId: '999', now: now + 5000 })
    if (bad.user_id === '999' && bad.notice_type === 'group_ban' && bad.group_id === '12345') {
      assert.equal(av.status(G, now + 5000).blocked, true); assert.ok(av.status(G, now + 5000).mutedUntil <= now + 5000 + 5000, '缺时长用有界默认值')
      av.applyNotice({ post_type: 'notice', notice_type: 'group_ban', sub_type: 'lift_ban', group_id: '12345', user_id: '999' }, { selfId: '999', now: now + 5001 })
      av.admitInbound(G, { explicitAt: true, now: now + 5002 })
    } else {
      assert.equal(av.status(G, now + 5000).blocked, beforeState.blocked, '异常/非本人 notice 不改变机器人状态')
    }
  }
  av.applyNotice({ post_type: 'notice', notice_type: 'group_ban', sub_type: 'ban', group_id: '12345', user_id: '999', duration: '999999999999999999999' }, { selfId: '999', now })
  assert.equal(av.status(G, now).mutedUntil, now + 10000, '异常大时长仍被上限截断，不会永久静音')
  av.admitInbound(G, { explicitAt: true, now: now + 10001 })

  // 群发送 retcode 120 也走同一退避；110 按被移出群处理；非永久错误不误退避。
  let r120 = av.noteSendFailure(G, Object.assign(new Error('OneBot action failed (retcode 120): 禁言'), { retcode: 120 }), now + 20000)
  assert.equal(r120.changed, true); assert.equal(r120.action, 'muted'); assert.equal(av.maySend(G, now + 20000), false)
  assert.equal(av.status(G, now + 21999).blocked, true); assert.equal(av.maySend(G, now + 22000), false, '120 退避到点仍需等显式 @')
  assert.equal(av.admitInbound(G, { explicitAt: true, now: now + 22001 }).allow, true)
  assert.equal(av.noteSendFailure(G, new Error('retcode 1404 bad'), now + 22002).changed, false)
  let r110 = av.noteSendFailure(G, Object.assign(new Error('retcode 110: not in group'), { retcode: 110 }), now + 22003)
  assert.equal(r110.action, 'kicked'); assert.equal(av.status(G, now + 22003).blockedBy, 'not-in-group')
  // 不存在的/私聊 chat 不记录群状态。
  assert.equal(av.noteSendFailure('private:999', Object.assign(new Error('retcode 120'), { retcode: 120 }), now).changed, false)
})


test('后台任务恢复与关闭：撤权任务不重放，卡住的 Agent 在 stop 宽限期后强制释放', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'qq-task-revoke-'))
  try {
    const stateFile = join(dir, 'queued.json')
    await writeFile(stateFile, JSON.stringify({ version: 1, nextSeq: 2, tasks: [{
      id: 'T1', chatId: 'private:10001', ownerId: '10001', prompt: '撤权后不得执行',
      status: 'queued', createdAt: 1, updatedAt: 1, notified: false, delivery: 'none', attempts: 0,
    }] }), 'utf8')
    let launches = 0
    const restored = new AsyncTaskRunner({
      sendToChat: async () => ['sent'], log: () => {}, stateFile, adminUsers: [],
      launchAgent: async () => { launches++; throw new Error('must not launch') },
      settings: { enabled: true, maxConcurrent: 1, maxQueued: 2 },
    })
    await restored.start()
    assert.equal(restored.tasks.get('T1').status, 'cancelled')
    assert.equal(launches, 0, '恢复时已撤权的 queued 任务不能启动')
    await restored.stop()

    const stopFile = join(dir, 'stop.json')
    let disposed = 0, cancelled = 0
    const runner = new AsyncTaskRunner({
      sendToChat: async () => ['receipt'], log: () => {}, stateFile: stopFile, adminUsers: ['10001'],
      launchAgent: async () => ({
        sessionId: 'stuck-session',
        async prepare() {},
        async start() {},
        whenIdle() { return new Promise(() => {}) },
        cancel() { cancelled++ },
        async dispose() { disposed++ },
      }),
      settings: { enabled: true, maxConcurrent: 1, maxQueued: 1, timeoutMs: 60000 },
    })
    await runner.start()
    const accepted = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task 测试停止时释放' })
    assert.equal(accepted.ok, true, JSON.stringify(accepted))
    await waitUntil(() => runner.active.has(accepted.taskId) || runner.tasks.get(accepted.taskId)?.status === 'failed', 'stuck agent active', 5000)
    assert.equal(runner.tasks.get(accepted.taskId).status, 'running')
    await runner.stop()
    assert.ok(cancelled >= 1, 'stop 首先请求协作取消')
    assert.equal(disposed, 1, 'stop 超时后释放 Agent，且 _run finally 不重复释放')
    assert.equal(runner.active.size, 0)
    assert.equal(runner.bySession.size, 0)
  } finally { await rm(dir, { recursive: true, force: true }) }
})


test('QQ 群表情包图库：拒绝指向图库外的符号链接，保留正常图片', async t => {
  const { GroupStickerCatalog } = await imp('group-sticker.js')
  const workspace = await mkdtemp(join(tmpdir(), 'qq-sticker-workspace-'))
  const outside = await mkdtemp(join(tmpdir(), 'qq-sticker-outside-'))
  try {
    const stickerDir = join(workspace, 'stickers')
    await mkdir(stickerDir, { recursive: true })
    const validFile = join(stickerDir, 'valid.png')
    const outsideFile = join(outside, 'outside.png')
    const escapedLink = join(stickerDir, 'escaped.png')
    await writeFile(validFile, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    await writeFile(outsideFile, Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    try {
      await symlink(outsideFile, escapedLink, 'file')
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP', 'UNKNOWN', 'EBADF'].includes(error?.code)) {
        t.skip('当前 Windows 环境不允许创建符号链接')
        return
      }
      throw error
    }
    const catalogFile = join(stickerDir, 'catalog.json')
    await writeFile(catalogFile, JSON.stringify({ stickers: [
      { id: 'valid', file: 'stickers/valid.png', description: '正常图片' },
      { id: 'escape', file: 'stickers/escaped.png', description: '越界链接' },
    ] }), 'utf8')
    const catalog = new GroupStickerCatalog({ file: catalogFile })
    const items = catalog.load()
    assert.deepEqual(items.map(item => item.id), ['valid'], '图库外目标不能进入可发送 catalog')
    assert.equal(items[0].filePath, validFile)
  } finally {
    await rm(workspace, { recursive: true, force: true })
    await rm(outside, { recursive: true, force: true })
  }
})
