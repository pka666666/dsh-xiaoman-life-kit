// R3 G 验收探针：真实 host-model-call / model-invocation-journal / AsyncTaskRunner /
// RuntimeContext / task-profile guard。全部使用合成流、合成 usage、临时目录，无真实模型调用。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, readdirSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { registerHooks } from 'node:module'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'
import { createTaskRuntimeGuard } from '../overlay/dsh-onebot-qq/lib/task-profile.js'
import { createRuntimeContextV1, validateRuntimeContextV1, transitionRuntimeContextV1 } from '../shared/runtime-context.mjs'

const hostEntry = new URL('../overlay/dsh-dafeiyu-life/lib/host-model-call.mjs', import.meta.url)
const hostHooks = registerHooks({
  resolve(id, ctx, next) {
    if (id !== './model-catalog.mjs' || ctx.parentURL !== hostEntry.href) return next(id, ctx)
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(
      'export let modelIds,modelReasoningEfforts,resolveHostModelInfo,hostProviderRegistered') }
  },
})
const { runHostModelText } = await import(hostEntry.href).finally(() => hostHooks.deregister())

const journalUrl = new URL('../overlay/dsh-dafeiyu-life/lib/model-invocation-journal.mjs', import.meta.url)
const helperStubs = new Map([
  ['./runtime-log-retention.mjs', 'export const withRuntimeLogLock = (_dir, fn) => fn()'],
  ['./state.mjs', 'export const dayKey = date => date.toISOString().slice(0, 10)'],
  ['./model-failure-diagnostics.mjs', 'export const modelFailureEvidence = () => ({})'],
])
const journalHooks = registerHooks({
  resolve(spec, ctx, next) {
    if (ctx.parentURL !== journalUrl.href || !helperStubs.has(spec)) return next(spec, ctx)
    return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(helperStubs.get(spec)) }
  },
})
const { createModelInvocationJournal } = await import(journalUrl.href).finally(() => journalHooks.deregister())

const NOW = Date.UTC(2026, 11, 29, 2, 0, 0)
const SCOPE_A = 'a'.repeat(16)
const SCOPE_B = 'b'.repeat(16)
const FULL = Object.freeze({ inputTokens: 11, cacheReadTokens: 20, cacheWriteTokens: 3, outputTokens: 7, totalTokens: 41 })
const END = Object.freeze([{ type: 'text-delta', text: ' 合成回复 ' }, { type: 'finish', reason: { kind: 'stop' } }])
const tempDir = t => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-token-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}
const fixedJournal = (dir, getScope, now = () => NOW) => createModelInvocationJournal({ dataDir: dir, getAccountTag: getScope, now })
function syntheticLlm(counter, script) {
  return { stream(request) { counter.streamCalls += 1; return script(request) } }
}
async function observedCall({ journal, llm, scene = 'memory', trigger = 'memory', prompt = '合成提示词正文', provider = 'synthetic', model = 'synthetic-model', signal, expectedScope, onSnapshot, shouldRecord = () => true }) {
  let tokenUsage = null
  const onUsage = usage => { tokenUsage = usage; onSnapshot?.(usage) }
  try {
    const output = await runHostModelText({ llm, prompt, selection: { provider, model }, signal, onUsage })
    if (shouldRecord()) journal.record({ scene, trigger, provider, model, durationMs: 5, at: NOW, tokenUsage, expectedScope })
    return { ok: true, output, tokenUsage }
  } catch (error) {
    if (shouldRecord()) journal.record({ scene, trigger, provider, model, durationMs: 5, at: NOW, tokenUsage, expectedScope, error })
    return { ok: false, error, tokenUsage }
  }
}
function controlledUsageHandle(sessionId, usage) {
  const idle = Promise.withResolvers()
  return {
    sessionId, usage,
    start() {}, whenIdle() { return idle.promise }, finish() { idle.resolve() },
    cancel() { idle.resolve() }, async dispose() {},
    readTokenUsage() { return this.usage },
  }
}
const waitTick = () => new Promise(resolve => setTimeout(resolve, 0))

test('G01/G02 每次合成模型调用记一条，disjoint usage 逐字段保留、权威 total 优先、缺失 total 仅在四分量齐全时重建', async t => {
  const dir = tempDir(t)
  const journal = fixedJournal(dir, () => SCOPE_A)
  const counter = { streamCalls: 0 }
  const rawSnapshots = []
  const makeCall = (script, scene = 'memory') => observedCall({
    journal, scene, expectedScope: SCOPE_A, llm: syntheticLlm(counter, script), onSnapshot: value => rawSnapshots.push(value),
  })
  const fromChunks = chunks => async function* () { for (const chunk of chunks) yield chunk }
  // 1) 重复 usage chunk 是快照，不是增量；reasoningTokens 与供应商额外私有字段不得二次计数或落盘。
  const fullProviderUsage = { type: 'usage', usage: { ...FULL, reasoningTokens: 5, providerPrivateExtra: 'PROVIDER_EXTRA_SECRET_GAMMA' } }
  const first = await makeCall(fromChunks([fullProviderUsage, fullProviderUsage, ...END]))
  // 2) 供应商未给 total，但四个 disjoint 分量都已知：宿主保留 total=null，journal 重建为 10。
  const noTotal = { type: 'usage', usage: { inputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 1, outputTokens: 3 } }
  const second = await makeCall(fromChunks([noTotal, ...END]), 'interaction')
  // 3) 供应商给了权威 total：即使不同于分量之和也原样保留，不擅自改写供应商总量。
  const authoritativeTotal = { type: 'usage', usage: { inputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1, outputTokens: 1, totalTokens: 9 } }
  const third = await makeCall(fromChunks([authoritativeTotal, ...END]))
  const results = [first, second, third]
  {
    assert.deepEqual(results.map(item => item.ok), [true, true, true])
    assert.equal(counter.streamCalls, 3, 'exactly three synthetic provider stream calls')
    assert.equal(rawSnapshots.length, 3, 'onUsage invoked once per call, not per duplicate chunk')
    assert.deepEqual(rawSnapshots[0], FULL)
    assert.equal(rawSnapshots[0].outputTokens, 7, 'reasoningTokens not added onto output')
    assert.equal(rawSnapshots[0].totalTokens, 41, 'authoritative total not inflated by reasoning/private extras')
    assert.equal(rawSnapshots[1].totalTokens, null, 'missing total stays unknown at host observer boundary')
    assert.equal(rawSnapshots[2].totalTokens, 9, 'authoritative total passed through unchanged')
    const rows = journal.recent()
    assert.equal(rows.length, 3, 'one journal row per model call')
    assert.equal(rows.length, counter.streamCalls)
    assert.deepEqual(rows[0].tokenUsage, FULL)
    assert.equal(rows[0].usageStatus, 'reported')
    assert.equal(rows[0].usageSource, 'provider')
    assert.equal(rows[0].coverage, 'host-model-call')
    assert.equal(rows[0].schemaVersion, 3)
    assert.deepEqual(rows[1].tokenUsage, { inputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 1, outputTokens: 3, totalTokens: 10 })
    assert.equal(rows[2].tokenUsage.totalTokens, 9)
    assert.ok(rows.every(row => row.result === 'completed'))
    const summary = journal.dailySummary()
    assert.equal(summary.total, 3)
    assert.equal(summary.completed, 3)
    assert.equal(summary.failed, 0)
    assert.equal(summary.usage.reported, 3)
    assert.equal(summary.usage.missing, 0)
    assert.equal(summary.usage.coverage, 1)
    assert.deepEqual(summary.usage.totals, { inputTokens: 16, cacheReadTokens: 23, cacheWriteTokens: 5, outputTokens: 11, totalTokens: 60 })
  }
})

test('G03 usage 缺失/格式非法保留未知不填零；合法零值仍记为 provider-reported', async t => {
  const dir = tempDir(t)
  const journal = fixedJournal(dir, () => SCOPE_A)
  const counter = { streamCalls: 0 }
  const snapshots = []
  const fromChunks = chunks => async function* () { for (const chunk of chunks) yield chunk }
  const run = (script, scene = 'memory') => observedCall({
    journal, scene, expectedScope: SCOPE_A, llm: syntheticLlm(counter, script), onSnapshot: value => snapshots.push(value),
  })
  const before = await run(fromChunks(END))
  assert.equal(before.ok, true)
  async function* failBeforeUsage() { throw new Error('synthetic failure before usage') }
  const failed = await run(failBeforeUsage())
  assert.equal(failed.ok, false)
  const partialUsage = { type: 'usage', usage: { inputTokens: 5, outputTokens: -1, cacheReadTokens: 2.25, cacheWriteTokens: '3', totalTokens: undefined } }
  const partial = await run(fromChunks([partialUsage, ...END]))
  assert.equal(partial.ok, true)
  const invalidUsage = { type: 'usage', usage: {
    inputTokens: Number.MAX_SAFE_INTEGER + 1, outputTokens: -1, cacheReadTokens: 2.25,
    cacheWriteTokens: null, totalTokens: 1.5,
  } }
  const invalid = await run(fromChunks([invalidUsage, ...END]), 'interaction')
  assert.equal(invalid.ok, true)
  let interim
  {
    // Read before introducing a valid all-zero sample so missing aggregate fields are still null.
    interim = journal.dailySummary()
  }
  assert.deepEqual(snapshots.slice(0, 4), [
    null,
    null,
    { inputTokens: 5, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: null, totalTokens: null },
    null,
  ])
  let rows = journal.recent()
  assert.equal(rows.length, 4)
  assert.equal(rows[0].tokenUsage, 'not-reported')
  assert.equal(rows[0].usageStatus, 'not-reported')
  assert.equal(rows[0].usageSource, null)
  assert.equal(rows[1].result, 'failed')
  assert.equal(rows[1].tokenUsage, 'not-reported')
  assert.equal(rows[1].usageStatus, 'unavailable-before-finish')
  assert.deepEqual(rows[2].tokenUsage, { inputTokens: 5, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: null, totalTokens: null })
  assert.equal(rows[2].usageStatus, 'reported')
  assert.equal(rows[3].tokenUsage, 'not-reported')
  assert.equal(rows[3].usageStatus, 'not-reported')
  assert.equal(rows.some(row => JSON.stringify(row).includes('"outputTokens":0')), false, 'no fake zero for missing output')
  assert.equal(interim.total, 4)
  assert.equal(interim.usage.reported, 1)
  assert.equal(interim.usage.missing, 3)
  assert.equal(interim.usage.coverage, 0.25)
  assert.equal(interim.usage.totals.inputTokens, 5)
  assert.equal(interim.usage.totals.cacheReadTokens, null)
  assert.equal(interim.usage.totals.cacheWriteTokens, null)
  assert.equal(interim.usage.totals.outputTokens, null)
  assert.equal(interim.usage.totals.totalTokens, null)
  const zeroUsage = { type: 'usage', usage: { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: 0 } }
  const zero = await run(fromChunks([zeroUsage, ...END]))
  assert.equal(zero.ok, true)
  assert.deepEqual(zero.tokenUsage, { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: 0 })
  rows = journal.recent()
  assert.deepEqual(rows[4].tokenUsage, { inputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: 0 })
  assert.equal(rows[4].usageStatus, 'reported')
  assert.equal(rows[4].usageSource, 'provider')
  const summary = journal.dailySummary()
  assert.equal(summary.usage.reported, 2)
  assert.equal(summary.usage.missing, 3)
  assert.deepEqual(summary.usage.totals, { inputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 0, totalTokens: 0 })
  assert.equal(counter.streamCalls, 5)
})

test('G04a Host 路径：失败、取消在已上报 usage 后发生仍记 provider usage；取消前无 usage 保持 unavailable', async t => {
  const dir = tempDir(t)
  const journal = fixedJournal(dir, () => SCOPE_A)
  const counter = { streamCalls: 0 }
  const usageChunk = { type: 'usage', usage: { ...FULL } }
  const errorAfterUsage = new Error('synthetic provider failure after usage')
  async function* failAfterUsage() { yield usageChunk; throw errorAfterUsage }
  const failed = await observedCall({ journal, expectedScope: SCOPE_A, llm: syntheticLlm(counter, failAfterUsage) })
  assert.equal(failed.ok, false)
  assert.equal(failed.error, errorAfterUsage)
  const cancelError = new Error('synthetic user cancellation')
  const controller = new AbortController()
  async function* cancelAfterUsage() { yield usageChunk; controller.abort(cancelError) }
  const cancelled = await observedCall({ journal, expectedScope: SCOPE_A, llm: syntheticLlm(counter, cancelAfterUsage), signal: controller.signal })
  assert.equal(cancelled.ok, false)
  assert.equal(cancelled.error, cancelError)
  const preAborted = new AbortController()
  preAborted.abort(new Error('synthetic already cancelled'))
  const neverStarted = await observedCall({ journal, expectedScope: SCOPE_A, llm: syntheticLlm(counter, async function* () { yield END[0] }), signal: preAborted.signal })
  assert.equal(neverStarted.ok, false)
  let rows = journal.recent()
  assert.equal(rows.length, 3)
  assert.equal(counter.streamCalls, 2, 'pre-aborted call never reached the provider stream')
  assert.equal(rows[0].result, 'failed')
  assert.equal(rows[0].usageStatus, 'reported')
  assert.equal(rows[0].usageSource, 'provider')
  assert.deepEqual(rows[0].tokenUsage, FULL)
  assert.equal(rows[1].result, 'failed')
  assert.equal(rows[1].usageStatus, 'reported')
  assert.equal(rows[1].usageSource, 'provider')
  assert.deepEqual(rows[1].tokenUsage, FULL)
  assert.equal(rows[2].result, 'failed')
  assert.equal(rows[2].tokenUsage, 'not-reported')
  assert.equal(rows[2].usageStatus, 'unavailable-before-finish')
  let summary = journal.dailySummary()
  assert.equal(summary.total, 3)
  assert.equal(summary.failed, 3)
  assert.equal(summary.usage.reported, 2)
  assert.equal(summary.usage.missing, 1)
  assert.equal(summary.usage.totals.inputTokens, 22)
  assert.equal(summary.usage.totals.outputTokens, 14)
  // Plus the normal successful call with reported usage: same observation path.
  const ok = await observedCall({ journal, expectedScope: SCOPE_A, llm: syntheticLlm(counter, async function* () { yield usageChunk; yield* END }) })
  assert.equal(ok.ok, true)
  summary = journal.dailySummary()
  assert.equal(summary.completed, 1)
  assert.equal(summary.failed, 3)
  assert.equal(summary.usage.reported, 3)
  assert.equal(summary.usage.totals.totalTokens, 123)
})

test('G04b QQ /task：已上报 usage 后取消/失败仍保留 tokenUsage 并落盘；未上报不写零', { timeout: 10000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), 'fg-g04b-'))
  const stateFile = join(dir, 'tasks.json')
  const handles = [
    controlledUsageHandle('fg-g04b-cancel', { uncachedInputTokens: 11, outputTokens: 7, cacheReadTokens: 20, cacheWriteTokens: 3 }),
    controlledUsageHandle('fg-g04b-fail', { uncachedInputTokens: 5, outputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 1 }),
    controlledUsageHandle('fg-g04b-missing', { uncachedInputTokens: 99, outputTokens: 88, cacheReadTokens: 7, cacheWriteTokens: 6 }),
  ]
  let nextHandle = 0
  const sent = []
  const runner = new AsyncTaskRunner({
    adminUsers: ['10001'], stateFile, now: () => 1800000000000, log() {},
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['synthetic-ack'] },
    settings: { enabled: true, maxConcurrent: 1, maxQueued: 2, timeoutMs: 60000 },
    launchAgent: async () => handles[nextHandle++],
  })
  t.after(async () => { await runner.stop().catch(() => {}); await rm(dir, { recursive: true, force: true }) })
  await runner.start()
  const submit = async (text, handle) => {
    const accepted = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task ' + text })
    assert.equal(accepted.ok, true)
    const task = runner.tasks.get(accepted.taskId)
    while (runner.bySession.get(handle.sessionId) !== task.id) await waitTick()
    return task
  }
  const cancelledTask = await submit('合成取消前已消耗 usage', handles[0])
  runner.onSessionEvent(handles[0].sessionId, { seq: 1, type: 'assistant/message', data: { usage: { inputTokens: 11, outputTokens: 7 }, message: { content: [{ type: 'text', text: '已生成部分输出' }] } } })
  const cancelReply = await runner.handleCommand({ chatId: 'private:10001', userId: '10001', text: '/task cancel ' + cancelledTask.id })
  assert.equal(cancelReply.ok, true)
  await cancelledTask._done
  assert.equal(cancelledTask.status, 'cancelled')
  assert.deepEqual(cancelledTask.tokenUsage, { uncachedInputTokens: 11, outputTokens: 7, cacheReadTokens: 20, cacheWriteTokens: 3, totalTokens: 41 })
  const failedTask = await submit('合成失败前已消耗 usage', handles[1])
  runner.onSessionEvent(handles[1].sessionId, { seq: 1, type: 'assistant/attempt', data: { usage: { inputTokens: 5, outputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 1 } } })
  runner.onSessionEvent(handles[1].sessionId, { seq: 2, type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'synthetic task failure after usage' } } } })
  handles[1].finish()
  await failedTask._done
  assert.equal(failedTask.status, 'failed')
  assert.deepEqual(failedTask.tokenUsage, { uncachedInputTokens: 5, outputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 1, totalTokens: 12 })
  const missingTask = await submit('合成没有 usage 上报的失败', handles[2])
  runner.onSessionEvent(handles[2].sessionId, { seq: 1, type: 'turn/end', data: { reason: { kind: 'error', error: { message: 'failed without provider usage' } } } })
  handles[2].finish()
  await missingTask._done
  assert.equal(missingTask.status, 'failed')
  assert.equal(missingTask.tokenUsage, undefined)
  await runner.flush()
  const state = JSON.parse(await readFile(stateFile, 'utf8'))
  assert.deepEqual(state.tasks.find(item => item.id === cancelledTask.id).tokenUsage, { uncachedInputTokens: 11, outputTokens: 7, cacheReadTokens: 20, cacheWriteTokens: 3, totalTokens: 41 })
  assert.deepEqual(state.tasks.find(item => item.id === failedTask.id).tokenUsage, { uncachedInputTokens: 5, outputTokens: 4, cacheReadTokens: 2, cacheWriteTokens: 1, totalTokens: 12 })
  const savedMissing = state.tasks.find(item => item.id === missingTask.id)
  assert.equal(Object.hasOwn(savedMissing, 'tokenUsage'), false, 'missing usage persisted as absent, not zeros')
  assert.equal(JSON.stringify(savedMissing).includes('"totalTokens":0'), false)
})

test('G05 撤权/账号代际变化后的迟到 usage 不更新任务、不恢复 guard 授权、不写入新账号账本', async t => {
  const now = 1800000000000
  const socket = { id: 'fg-synthetic-socket' }
  const live = { admins: ['10001'], botId: '50001', socket, generation: 7 }
  const makeTask = id => ({ id, chatId: 'private:10001', ownerId: '10001', status: 'running', timeoutAt: now + 60_000 })
  const makeContext = (task, sessionId) => createRuntimeContextV1({
    actor: { id: task.ownerId, source: 'qq-private' }, channel: 'qq', conversation: { id: task.chatId, kind: 'private' },
    account: { id: live.botId, generation: live.generation }, session: { id: sessionId, generation: 1 },
    task: { id: task.id, createdAt: task.createdAt ?? now, deadlineAt: task.timeoutAt }, lifecycle: 'running',
  })
  const makeGuard = (task, sessionId, runtimeContext) => createTaskRuntimeGuard({
    task, origin: task, sessionId, expectedBotId: live.botId, expectedConnection: live.socket, runtimeContext,
    validateRuntimeContext: validateRuntimeContextV1, expectedAccountGeneration: live.generation,
    getCurrentAccountGeneration: () => live.generation, getAdminUsers: () => live.admins,
    getCurrentBotId: () => live.botId, getCurrentConnection: () => live.socket, isStopping: () => false, now: () => now,
  })
  const runner = new AsyncTaskRunner({
    getAdminUsers: () => live.admins,
    getAccountId: () => live.botId,
    transitionRuntimeContext: transitionRuntimeContextV1,
    validateEventContext: (context, task, sessionId) => {
      if (!Number.isSafeInteger(live.generation) || !live.botId) return false
      return validateRuntimeContextV1(context, {
        channel: 'qq', actorId: task.ownerId, conversationId: task.chatId, sessionId, sessionGeneration: 1,
        taskId: task.id, lifecycle: 'running', accountId: live.botId, accountGeneration: live.generation,
      }).ok
    },
    sendToChat: async () => ['unused'],
  })
  const task = { ...makeTask('T1'), createdAt: now - 1000, accountId: '50001' }
  const context = makeContext(task, 'fg-session-g05')
  task.runtimeContext = context
  const guard = makeGuard(task, 'fg-session-g05', context)
  const execution = () => ({ agent: { session: { id: 'fg-session-g05' } }, signal: new AbortController().signal })
  runner.tasks.set(task.id, task)
  runner.bySession.set('fg-session-g05', task.id)
  assert.equal(guard(execution()), undefined)
  // Revoke admin. Late provider usage arrives with seq=1 while the task is being cancelled.
  live.admins = []
  assert.match(guard(execution()), /管理员权限/)
  task.authorityLost = true
  task.cancelRequested = true
  task.runtimeContext = transitionRuntimeContextV1(task.runtimeContext, 'cancelling')
  runner.onSessionEvent('fg-session-g05', { seq: 1, type: 'assistant/attempt', data: { usage: { inputTokens: 99, outputTokens: 88 } } })
  runner.onSessionEvent('fg-session-g05', { seq: 2, type: 'step/start', data: { turn: 1, step: 1 } })
  runner.onSessionEvent('fg-session-g05', { seq: 3, type: 'assistant/message', data: { usage: { inputTokens: 99 }, message: { content: [{ type: 'text', text: '撤权后的迟到正文' }] } } })
  assert.equal(task._usageReported, undefined)
  assert.equal(task.modelSteps, undefined)
  assert.equal(task.turnsStarted, undefined)
  assert.equal(task._lastText, undefined)
  assert.match(guard(execution()), /取消/)
  // Restoring the admin list does not restore this task's authority after revocation.
  live.admins = ['10001']
  assert.match(guard(execution()), /取消/)
  // Same admin, but account transport generation changed: late usage cannot enter the task or pass the guard.
  const task2 = { ...makeTask('T2'), createdAt: now - 1000, accountId: '50001' }
  const context2 = makeContext(task2, 'fg-session-g05-b')
  task2.runtimeContext = context2
  const guard2 = makeGuard(task2, 'fg-session-g05-b', context2)
  runner.tasks.set(task2.id, task2)
  runner.bySession.set('fg-session-g05-b', task2.id)
  assert.equal(guard2({ agent: { session: { id: 'fg-session-g05-b' } }, signal: new AbortController().signal }), undefined)
  live.generation = 8
  runner.onSessionEvent('fg-session-g05-b', { seq: 1, type: 'assistant/attempt', data: { usage: { inputTokens: 66, outputTokens: 55 } } })
  runner.onSessionEvent('fg-session-g05-b', { seq: 2, type: 'step/start', data: { turn: 1, step: 1 } })
  assert.equal(task2._usageReported, undefined)
  assert.equal(task2.modelSteps, undefined)
  assert.match(guard2({ agent: { session: { id: 'fg-session-g05-b' } }, signal: new AbortController().signal }), /账号代际/)
  // Journal side: account tag changed before the late usage was recorded. Old-scope late usage is not written to B either.
  let scope = SCOPE_A
  const dir = tempDir(t)
  const journal = fixedJournal(dir, () => scope)
  const usage = { inputTokens: 33, cacheReadTokens: 4, cacheWriteTokens: 2, outputTokens: 9, totalTokens: 48 }
  assert.equal(journal.record({ scene: 'interaction', trigger: 'incoming-dm', provider: 'synthetic', model: 'synthetic-model', at: NOW, expectedScope: SCOPE_A, tokenUsage: usage }), true)
  scope = SCOPE_B
  assert.equal(journal.record({ scene: 'interaction', trigger: 'incoming-dm', provider: 'synthetic', model: 'synthetic-model', at: NOW, expectedScope: SCOPE_A, tokenUsage: usage }), false)
  assert.equal(journal.recent().length, 0, 'new account journal contains no late old-scope usage')
  scope = SCOPE_A
  assert.equal(journal.recent().length, 1, 'old account retains only its earlier legitimate row')
})

test('G06 诊断记录隐私：journal 文件与 API 视图不含提示词、回复、原始错误、凭据或供应商额外字段', async t => {
  const dir = tempDir(t)
  const journal = fixedJournal(dir, () => SCOPE_A)
  const counter = { streamCalls: 0 }
  const canaries = [
    'PROMPT_CANARY_ALPHA_7f3a',
    'REPLY_CANARY_BETA_9c11',
    'PROVIDER_EXTRA_SECRET_GAMMA',
    'RAW_ERROR_CANARY_DELTA_404',
    'SESSION_TOKEN_CANARY_EPSILON_88',
  ]
  const providerPayload = { type: 'usage', usage: {
    ...FULL, reasoningTokens: 5, providerRawPayload: canaries[2], prompt: canaries[0],
  } }
  const ok = await observedCall({
    journal, expectedScope: SCOPE_A, prompt: '私聊正文 ' + canaries[0], provider: 'synthetic', model: 'synthetic-model',
    llm: syntheticLlm(counter, async function* () { yield providerPayload; yield { type: 'text-delta', text: canaries[1] }; yield END[1] }),
  })
  assert.equal(ok.ok, true)
  assert.equal(ok.output, canaries[1])
  async function* leakyFailure() {
    throw Object.assign(new Error('provider failed near ' + canaries[3] + ' accessToken=' + canaries[4]), { code: 'EFAIL' })
  }
  const failed = await observedCall({
    journal, expectedScope: SCOPE_A, prompt: '另一段私聊 ' + canaries[0], provider: 'bad provider with spaces ' + canaries[2],
    model: 'bad/model?token=' + canaries[4], llm: syntheticLlm(counter, leakyFailure),
  })
  assert.equal(failed.ok, false)
  const invocationDir = join(dir, 'model-invocations')
  const files = readdirSync(invocationDir)
  assert.deepEqual(files, [SCOPE_A + '.jsonl'])
  const raw = files.map(name => readFileSync(join(invocationDir, name), 'utf8')).join('\n')
  for (const canary of canaries) assert.equal(raw.includes(canary), false, 'raw journal leaked ' + canary)
  assert.doesNotMatch(raw, /reasoningTokens|providerRawPayload|accessToken|SESSION_TOKEN/i)
  const rows = journal.recent()
  const view = JSON.stringify({ rows, summary: journal.dailySummary() })
  for (const canary of canaries) assert.equal(view.includes(canary), false, 'API view leaked ' + canary)
  const allowedKeys = new Set(['at', 'invocationId', 'scene', 'trigger', 'provider', 'model', 'durationMs', 'schedulerWaitMs', 'hostPreparationMs', 'timeToFirstChunkMs', 'providerStreamMs', 'result', 'errorKind', 'schemaVersion', 'tokenUsage', 'usageStatus', 'usageSource', 'coverage', 'purpose', 'admitted', 'reasoningEffort'])
  for (const row of rows) {
    assert.ok(Object.keys(row).every(key => allowedKeys.has(key)), 'unexpected field in journal row: ' + Object.keys(row).join(','))
    assert.equal(Object.hasOwn(row, 'error'), false)
    assert.equal(Object.hasOwn(row, 'prompt'), false)
    assert.equal(Object.hasOwn(row, 'reply'), false)
  }
  assert.deepEqual(rows.map(row => row.result), ['completed', 'failed'])
  assert.equal(rows[1].errorKind, 'model-error')
  assert.equal(rows[1].provider, 'unavailable')
  assert.equal(rows[1].model, 'unavailable')
  assert.deepEqual(rows[0].tokenUsage, FULL)
  assert.equal(rows[1].tokenUsage, 'not-reported')
  assert.equal(rows[1].usageStatus, 'unavailable-before-finish')
  assert.equal(counter.streamCalls, 2)
})

test('G07 权限 guard 微基准：真实 signed RuntimeContext guard 对比空函数，仅观测本机粗测耗时与调用数', () => {
  const now = 1800000000000
  const task = { id: 'T-bench', chatId: 'private:10001', ownerId: '10001', status: 'running', createdAt: now - 1000, timeoutAt: now + 60000 }
  const socket = { id: 'bench-socket' }
  const live = { admins: ['10001'], botId: '50001', socket, generation: 7 }
  const context = createRuntimeContextV1({
    actor: { id: '10001', source: 'qq-private' }, channel: 'qq', conversation: { id: 'private:10001', kind: 'private' },
    account: { id: live.botId, generation: live.generation }, session: { id: 'bench-session', generation: 1 },
    task: { id: task.id, createdAt: task.createdAt, deadlineAt: task.timeoutAt }, lifecycle: 'running',
  })
  const guard = createTaskRuntimeGuard({
    task, origin: task, sessionId: 'bench-session', expectedBotId: live.botId, expectedConnection: live.socket, runtimeContext: context,
    validateRuntimeContext: validateRuntimeContextV1, expectedAccountGeneration: live.generation,
    getCurrentAccountGeneration: () => live.generation, getAdminUsers: () => live.admins,
    getCurrentBotId: () => live.botId, getCurrentConnection: () => live.socket, isStopping: () => false, now: () => now,
  })
  const execution = { agent: { session: { id: 'bench-session' } }, signal: new AbortController().signal }
  const noGuard = () => {}
  const modelCalls = { stream: 0 } // no model service is wired into either path; count stays zero
  assert.equal(guard(execution), undefined)
  const ITER = 30000, TRIALS = 7
  const measure = fn => {
    for (let i = 0; i < 2000; i++) fn()
    const samples = []
    for (let trial = 0; trial < TRIALS; trial++) {
      const cpu0 = process.cpuUsage()
      const start = process.hrtime.bigint()
      for (let i = 0; i < ITER; i++) fn()
      const wallNs = Number(process.hrtime.bigint() - start)
      const cpu = process.cpuUsage(cpu0)
      samples.push({ wallNsPerOp: wallNs / ITER, userNsPerOp: cpu.user * 1000 / ITER, systemNsPerOp: cpu.system * 1000 / ITER })
    }
    return samples
  }
  const median = values => { const sorted = [...values].sort((a, b) => a - b); return sorted[Math.floor(sorted.length / 2)] }
  const bare = measure(noGuard)
  const guarded = measure(() => guard(execution))
  assert.equal(modelCalls.stream, 0)
  const summarize = samples => ({
    medianWallNsPerOp: median(samples.map(item => item.wallNsPerOp)),
    minWallNsPerOp: Math.min(...samples.map(item => item.wallNsPerOp)),
    maxWallNsPerOp: Math.max(...samples.map(item => item.wallNsPerOp)),
    medianUserNsPerOp: median(samples.map(item => item.userNsPerOp)),
    medianSystemNsPerOp: median(samples.map(item => item.systemNsPerOp)),
  })
  const bareStats = summarize(bare)
  const guardStats = summarize(guarded)
  const result = {
    iterationsPerTrial: ITER, trials: TRIALS, warmupPerPath: 2000,
    node: process.version, platform: process.platform, arch: process.arch,
    guardModelStreamCalls: modelCalls.stream,
    bare: bareStats, guarded: guardStats,
    medianDeltaWallNsPerOp: guardStats.medianWallNsPerOp - bareStats.medianWallNsPerOp,
  }
  console.log('FG07_BENCH ' + JSON.stringify(result))
  assert.ok(Number.isFinite(guardStats.medianWallNsPerOp) && guardStats.medianWallNsPerOp >= 0)
  assert.equal(guard(execution), undefined, 'guard still allows the current signed context after benchmark')
  assert.equal(modelCalls.stream, 0, 'permission guard issued no model calls')
})

test('Host timing observer separates preparation, first chunk and stream lifetime without affecting output',async()=>{
  const timings=[]
  async function* delayedStream(){
    await waitTick()
    yield {type:'usage',usage:{inputTokens:2,outputTokens:1,totalTokens:3}}
    await waitTick()
    yield {type:'text-delta',text:'timed result'}
    yield {type:'finish',reason:{kind:'stop'}}
  }
  const output=await runHostModelText({
    llm:{stream:()=>delayedStream()},selection:{provider:'synthetic',model:'synthetic-model'},
    prompt:'synthetic timing prompt',onTiming:value=>timings.push(value),
  })
  assert.equal(output,'timed result')
  assert.equal(timings.length,1)
  assert.ok(Number.isSafeInteger(timings[0].hostPreparationMs)&&timings[0].hostPreparationMs>=0)
  assert.ok(Number.isSafeInteger(timings[0].providerStreamMs)&&timings[0].providerStreamMs>=0)
  assert.ok(Number.isSafeInteger(timings[0].timeToFirstChunkMs)&&timings[0].timeToFirstChunkMs>=0)
  assert.ok(timings[0].providerStreamMs>=timings[0].timeToFirstChunkMs)
  const safe=await runHostModelText({
    llm:{stream:async function*(){yield {type:'text-delta',text:'still works'};yield {type:'finish',reason:{kind:'stop'}}}},
    selection:{provider:'synthetic',model:'synthetic-model'},prompt:'synthetic observer isolation',
    onTiming:()=>{throw Error('observer failure must be isolated')},
  })
  assert.equal(safe,'still works')
  const failedTimings=[]
  async function* failedStream(){
    await waitTick()
    yield {type:'usage',usage:{inputTokens:1,outputTokens:1,totalTokens:2}}
    await waitTick()
    throw Error('synthetic stream failure')
  }
  await assert.rejects(runHostModelText({
    llm:{stream:()=>failedStream()},selection:{provider:'synthetic',model:'synthetic-model'},
    prompt:'synthetic failed timing',onTiming:value=>failedTimings.push(value),
  }),/synthetic stream failure/)
  assert.equal(failedTimings.length,1,'failed provider streams still produce phase timing')
  assert.ok(failedTimings[0].providerStreamMs>=0)
  assert.ok(failedTimings[0].timeToFirstChunkMs>=0)
})
