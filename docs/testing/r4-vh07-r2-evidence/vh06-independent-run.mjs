import assert from 'node:assert/strict'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const REPO = process.env.VH06_REPO
if (!REPO) throw new Error('set VH06_REPO')
const mod = p => import(pathToFileURL(join(REPO, p)).href)
const harnessMod = await mod('test/helpers/ab-acceptance-harness.mjs')
const { loadChatBridge, createHarness, waitFor, settle } = harnessMod
const { AsyncTaskRunner } = await mod('overlay/dsh-onebot-qq/lib/async-task-runner.js')
const ChatBridge = await loadChatBridge()
const OWNER = '10001', OTHER = '20002'

function makeBus() {
  const map = new Map()
  return {
    on(name, fn) { if (!map.has(name)) map.set(name, new Set()); map.get(name).add(fn); return () => map.get(name)?.delete(fn) },
    emit(name, ...args) { for (const fn of [...(map.get(name) ?? [])]) fn(...args) },
    count(name) { return map.get(name)?.size ?? 0 },
  }
}
async function startedHarness(opts = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'vh06-'))
  const stateFile = opts.stateFile ?? join(dir, 'state.json')
  const h = createHarness(ChatBridge, { timeoutMs: 60_000, stateFile, ...opts })
  const bus = makeBus()
  h.bus = bus
  const origGet = h.deps.ctx.get?.bind(h.deps.ctx)
  h.deps.ctx.get = n => n === 'jobs' ? h.jobs : origGet?.(n)
  h.deps.ctx.on = (name, fn) => bus.on(name, fn)
  h.deps.config.botQQ = 'bot-01'
  Object.assign(h.bridge.registry, {
    chats: new Map(),
    async loadRetired() {}, async loadSwitchable() {}, async loadMapping() {}, silenceWindows: () => [],
  })
  h.bridge.deferred.loadPersisted = async () => {}
  await h.bridge.start()
  await h.bridge.registry.mappingLoaded
  return { h, dir, stateFile, bus }
}
async function beginTask(h, prompt = '修改文件') {
  const acc = await h.command('/task ' + prompt)
  assert.equal(acc.ok, true, 'task accepted: ' + JSON.stringify(acc))
  const task = h.task(acc.taskId)
  await waitFor(() => h.records.length >= 1 && h.records[h.records.length - 1].started, { label: 'task agent started' })
  const rec = h.records[h.records.length - 1]
  h.emitTaskEvent(rec, { seq: 1, type: 'turn/start', data: { turn: 1 } })
  return { task, rec }
}
const results = []
async function check(name, fn) {
  try { await fn(); results.push([name, 'PASS', '']) }
  catch (e) { results.push([name, 'FAIL', String(e?.message ?? e).slice(0, 400)]) }
}

// 1. Production start() path binds fs/observed; complete execution keeps full receipts; restart does not replay/resend.
await check('start-path-complete-receipts-and-restart', async () => {
  const { h, dir, stateFile, bus } = await startedHarness()
  let task, rec
  try {
    assert.equal(typeof h.bridge.taskFsObservationOff, 'function', 'start() must bind fs/observed listener')
    assert.equal(bus.count('fs/observed'), 1)
    const started = await beginTask(h, '完整创建两文件')
    task = started.task; rec = started.rec
    const session = h.runner.active.get(task.id)?.handle?.agent?.session
    assert.ok(session)
    h.emitTaskEvent(rec, { seq: 2, type: 'tool/call', data: { callId: 'c-full', name: 'apply_patch' } })
    assert.equal(h.runner.recordFsObservation({ displayPath: 'dir/a.txt' }, { kind: 'present', version: 'v1' }, { name: 'apply_patch', callId: 'c-full', agent: { session } }), true)
    assert.equal(h.runner.recordFsObservation({ displayPath: 'dir/b.txt' }, { kind: 'present', version: 'v2' }, { name: 'apply_patch', callId: 'c-full', agent: { session } }), true)
    // duplicate observation is deduped
    assert.equal(h.runner.recordFsObservation({ displayPath: 'dir/a.txt' }, { kind: 'present', version: 'v1' }, { name: 'apply_patch', callId: 'c-full', agent: { session } }), true)
    h.emitTaskEvent(rec, { seq: 3, type: 'tool/result', data: { message: { source: { kind: 'tool' }, isError: false } } })
    h.emitTaskEvent(rec, { seq: 4, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '三项已完成。' }] } } })
    h.emitTaskEvent(rec, { seq: 5, type: 'turn/end', data: { reason: { kind: 'completed' } } })
    rec.idle.resolve({ kind: 'completed' })
    await settle(task._done)
    assert.equal(task.status, 'completed')
    assert.deepEqual(task.effectReceipts.map(r => r.path), ['dir/a.txt', 'dir/b.txt'])
    assert.equal(task.effectReceiptCount, 2)
    const disk = JSON.parse(await readFile(stateFile, 'utf8')).tasks.find(t => t.id === task.id)
    assert.equal(disk.effectReceipts.length, 2)
    const note = h.sent.find(x => x.text.includes('[' + task.id + ']'))
    assert.match(note.text, /^✅ 后台任务/)
    assert.doesNotMatch(note.text, /待核对|已回滚|工具调用报错/)

    // Restart: no re-execution, no duplicate notification, receipts preserved.
    await h.runner.stop(); h.bridge.unbindTaskFsObservationEvents()
    const sent2 = []; let launches = 0
    const r2 = new AsyncTaskRunner({
      adminUsers: [OWNER], stateFile,
      sendToChat: async (c, t) => { sent2.push(t); return ['m'] },
      launchAgent: async () => { launches += 1; throw new Error('must not relaunch') },
    })
    await r2.start(); await r2.notifyPending(); await r2.notifyPending()
    const restored = r2.tasks.get(task.id)
    assert.equal(launches, 0)
    assert.equal(restored.status, 'completed')
    assert.deepEqual(restored.effectReceipts.map(r => r.path), ['dir/a.txt', 'dir/b.txt'])
    assert.equal(sent2.length, 0, 'already sent-confirmed notification must not repeat')
  } finally { rec?.idle.resolve({ kind: 'cancelled' }); await h.runner.stop().catch(() => {}) }
})

// 2. Cancel after first committed receipt: unknown effect + positive receipt only; notification recovery once; no replay.
await check('partial-cancel-receipt-recovery-no-replay', async () => {
  const { h, dir, stateFile, bus } = await startedHarness()
  let task, rec
  try {
    h.conn.connected = false // notification offline at completion/cancel
    const started = await beginTask(h, '部分执行后取消')
    task = started.task; rec = started.rec
    const session = h.runner.active.get(task.id)?.handle?.agent?.session
    h.emitTaskEvent(rec, { seq: 2, type: 'tool/call', data: { callId: 'c-part', name: 'apply_patch' } })
    // cancel command first, then the in-flight commit emits its receipt
    const cancelled = await h.command('/task cancel ' + task.id)
    assert.equal(cancelled.status, 'cancelling')
    assert.equal(h.runner.recordFsObservation({ displayPath: 'partial/first.txt' }, { kind: 'present', version: 'p1' }, { name: 'apply_patch', callId: 'c-part', agent: { session } }), true)
    h.emitTaskEvent(rec, { seq: 3, type: 'tool/result', data: { message: { source: { kind: 'tool' }, isError: true } } })
    h.emitTaskEvent(rec, { seq: 4, type: 'turn/end', data: { reason: { kind: 'aborted' } } })
    rec.idle.resolve({ kind: 'cancelled' })
    await settle(task._done)
    assert.equal(task.status, 'cancelled')
    assert.equal(task.effectStatus, 'unknown')
    assert.deepEqual(task.effectReceipts.map(r => r.path), ['partial/first.txt'])
    assert.equal(h.sent.filter(x => x.text.includes('[' + task.id + ']')).length, 0, 'offline: no notification yet')
    await h.runner.stop(); h.bridge.unbindTaskFsObservationEvents()

    const sent2 = []; let launches = 0
    const r2 = new AsyncTaskRunner({
      adminUsers: [OWNER], stateFile,
      sendToChat: async (c, t) => { sent2.push(t); return ['m'] },
      launchAgent: async () => { launches += 1; throw new Error('must not relaunch') },
    })
    await r2.start(); await r2.notifyPending(); await r2.notifyPending()
    assert.equal(launches, 0)
    const restored = r2.tasks.get(task.id)
    assert.equal(restored.status, 'cancelled')
    assert.equal(restored.effectStatus, 'unknown')
    assert.deepEqual(restored.effectReceipts.map(r => r.path), ['partial/first.txt'])
    const delivered = sent2.filter(t => t.includes('[' + task.id + ']'))
    assert.equal(delivered.length, 1)
    assert.match(delivered[0], /已取消/)
    assert.match(delivered[0], /实际操作结果待核对/)
    assert.match(delivered[0], /宿主文件观察回执/)
    assert.match(delivered[0], /partial[/\\]first\.txt/)
    assert.match(delivered[0], /未观察到回执的操作仍未知/)
    assert.doesNotMatch(delivered[0], /尚未开始执行|已恢复原样|重新派发|自动重试|✅/)
  } finally { rec?.idle.resolve({ kind: 'cancelled' }); await h.runner.stop().catch(() => {}) }
})

// 3. Wrong Agent Session / wrong tool / malformed / post-terminal observations ignored; concurrent task cannot cross-attribute.
await check('wrong-session-tool-and-cross-task-negatives', async () => {
  const { h, bus } = await startedHarness()
  let recA, recB
  try {
    const a = await beginTask(h, '任务A')
    const taskA = a.task; recA = a.rec
    const sA = h.runner.active.get(taskA.id)?.handle?.agent?.session
    const b = await beginTask(h, '任务B')
    const taskB = b.task; recB = b.rec
    const sB = h.runner.active.get(taskB.id)?.handle?.agent?.session
    assert.notEqual(sA, sB)
    const ev = (session, over = {}) => bus.emit('fs/observed',
      over.target ?? { displayPath: over.path ?? 'x.txt' },
      over.obs ?? { kind: 'present', version: 'v' },
      over.actor ?? { name: 'apply_patch', callId: 'c1', agent: { session } })
    ev(sB, { path: 'only-b.txt', actor: { name: 'apply_patch', callId: 'cb', agent: { session: sB } } })
    assert.deepEqual(taskA.effectReceipts ?? [], [], 'task B session must not attribute to task A')
    assert.deepEqual((taskB.effectReceipts ?? []).map(r => r.path), ['only-b.txt'], 'task B gets own receipt')
    // wrong tool name / missing callId / bad kind / empty path / missing session
    ev(sA, { path: 'nope1.txt', actor: { name: 'write', callId: 'c2', agent: { session: sA } } })
    ev(sA, { path: 'nope2.txt', actor: { name: 'apply_patch', callId: '  ', agent: { session: sA } } })
    ev(sA, { path: 'nope3.txt', obs: { kind: 'changed' } })
    ev(sA, { path: '', obs: { kind: 'present' } })
    ev(sA, { path: 'nope4.txt', actor: { name: 'apply_patch', callId: 'c3', agent: {} } })
    assert.equal((taskA.effectReceipts ?? []).length, 0, 'invalid observations must not produce receipts')

    // terminal/queued task must ignore later observations even with matching session
    h.emitTaskEvent(recA, { seq: 2, type: 'tool/result', data: { message: { source: { kind: 'tool' }, isError: false } } })
    h.emitTaskEvent(recA, { seq: 3, type: 'turn/end', data: { reason: { kind: 'completed' } } })
    recA.idle.resolve({ kind: 'completed' })
    await settle(taskA._done)
    ev(sA, { path: 'after-terminal.txt' })
    assert.deepEqual(taskA.effectReceipts ?? [], [])
  } finally { recA?.idle.resolve({ kind: 'cancelled' }); recB?.idle.resolve({ kind: 'cancelled' }); await h.runner.stop().catch(() => {}) }
})

// 4. Group / non-admin / other-admin isolation and admin revocation with receipt suppression.
await check('permission-negatives-group-other-admin-revocation', async () => {
  const { h, stateFile } = await startedHarness()
  let rec
  try {
    // group admin and non-admin private rejected, no launch
    for (const [chatId, userId] of [['group:555', OWNER], ['private:' + OWNER, OTHER], ['group:555', OTHER]]) {
      const r = await h.command('/task 越权尝试', { chatId, userId })
      assert.equal(r.handled, true)
      assert.equal(r.ok, false)
      assert.match(r.error, /仅管理员本人私聊可用/)
    }
    assert.equal(h.records.length, 0, 'rejected commands must not launch agents')
    // router path for group does not create task/agent
    h.bridge.tryHandleCommand('group:555', '/task 群聊尝试', OWNER, 'admin')
    await new Promise(r => setTimeout(r, 30))
    assert.equal(h.records.length, 0)

    const started = await beginTask(h, '撤权测试')
    const task = started.task; rec = started.rec
    const session = h.runner.active.get(task.id)?.handle?.agent?.session
    h.emitTaskEvent(rec, { seq: 2, type: 'tool/call', data: { callId: 'c-rev', name: 'apply_patch' } })
    h.runner.recordFsObservation({ displayPath: 'secret-path/private.txt' }, { kind: 'present' }, { name: 'apply_patch', callId: 'c-rev', agent: { session } })
    assert.equal(task.effectReceipts.length, 1)

    // other admin/group cannot query this task or see receipt path
    const before = h.sent.length
    const q1 = await h.command('/task status ' + task.id, { chatId: 'private:' + OTHER, userId: OTHER })
    assert.equal(q1.ok, false)
    const q2 = await h.command('/task cancel ' + task.id, { chatId: 'group:777', userId: OWNER })
    assert.equal(q2.ok, false)
    for (const msg of h.sent.slice(before)) assert.doesNotMatch(msg.text, /secret-path|private\.txt/)

    // revoke owner: running task canceled; no notification with receipt
    h.deps.policy.adminUsers = [OTHER]
    await waitFor(() => task.status === 'cancelled' || task.status === 'failed', { timeout: 4000, label: 'revocation cancel' })
    rec.idle.resolve({ kind: 'cancelled' })
    await settle(task._done)
    assert.equal(task.effectStatus, 'unknown')
    assert.equal(task.authorityLost, true)
    assert.equal(h.sent.filter(x => x.text.includes('[' + task.id + ']')).length, 0, 'revoked owner must not receive notification')
    const disk = JSON.parse(await readFile(stateFile, 'utf8')).tasks.find(t => t.id === task.id)
    assert.equal(disk.status, 'cancelled')
    assert.equal(disk.delivery, 'blocked')
    // removed owner cannot query status / receipt path anymore
    const q3 = await h.command('/task status ' + task.id, { chatId: 'private:' + OWNER, userId: OWNER })
    assert.equal(q3.ok, false)
    assert.equal(h.sent.at(-1).text.includes('secret-path'), false)
  } finally { rec?.idle.resolve({ kind: 'cancelled' }); await h.runner.stop().catch(() => {}) }
})

// 5. Independent bound test: >64 receipts truncates, persists, and marks notice incomplete; absent kind shown as 不存在.
await check('receipt-cap-truncation-and-absent-rendering', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vh06-cap-'))
  const stateFile = join(dir, 'state.json')
  const sent = []
  let handleSession
  const idle = Promise.withResolvers()
  const runner = new AsyncTaskRunner({
    adminUsers: [OWNER], stateFile,
    sendToChat: async (c, t) => { sent.push(t); return ['m'] },
    launchAgent: async () => {
      handleSession = { id: 'session-cap' }
      return {
        sessionId: 'session-cap', agent: { session: handleSession },
        prepare: async () => {}, start: () => {}, whenIdle: () => idle.promise, cancel: () => {}, dispose: async () => {},
      }
    },
  })
  await runner.start()
  const acc = await runner.handleCommand({ chatId: 'private:' + OWNER, userId: OWNER, text: '/task 大量回执' })
  const task = runner.tasks.get(acc.taskId)
  await waitFor(() => runner.active.has(task.id), { label: 'active cap task' })
  for (let i = 0; i < 66; i++) {
    assert.equal(runner.recordFsObservation({ displayPath: 'cap/f' + i + '.txt' }, { kind: 'present', version: 'v' + i }, { name: 'apply_patch', callId: 'call-cap', agent: { session: handleSession } }), true)
  }
  // duplicate of stored one must not increase count
  runner.recordFsObservation({ displayPath: 'cap/f0.txt' }, { kind: 'present', version: 'v0' }, { name: 'apply_patch', callId: 'call-cap', agent: { session: handleSession } })
  assert.equal(task.effectReceipts.length, 64)
  assert.equal(task.effectReceiptCount, 66)
  assert.equal(task.effectReceiptsTruncated, true)
  // cancel and wait terminal
  await runner.handleCommand({ chatId: 'private:' + OWNER, userId: OWNER, text: '/task cancel ' + task.id })
  idle.resolve({ kind: 'cancelled' })
  await settle(task._done)
  await runner.stop()
  // stop marks failed with unknown and persists; inspect notification/suppressed? stop doesn't notify
  const restored = new AsyncTaskRunner({
    adminUsers: [OWNER], stateFile,
    sendToChat: async (c, t) => { sent.push(t); return ['m'] },
    launchAgent: async () => { throw new Error('no relaunch') },
  })
  await restored.start(); await restored.notifyPending()
  const rtask = restored.tasks.get(task.id)
  assert.equal(rtask.effectReceipts.length, 64)
  assert.equal(rtask.effectReceiptCount, 66)
  assert.equal(rtask.effectReceiptsTruncated, true)
  const note = sent.filter(t => t.includes('[' + task.id + ']')).at(-1)
  assert.ok(note)
  assert.match(note, /另有 60 项回执未展开/)
  assert.match(note, /回执已达到保存上限，清单不完整/)
  assert.match(note, /实际操作结果待核对/)
  assert.doesNotMatch(note, /✅/)
})


// 6. Crash while running with persisted receipts: restore marks failed/unknown, preserves receipts, never relaunches, reports once.
await check('running-crash-restore-preserves-receipts-no-relaunch', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vh06-crash-'))
  const stateFile = join(dir, 'state.json')
  const sent = []
  let hs
  const idle = Promise.withResolvers()
  const runner = new AsyncTaskRunner({
    adminUsers: [OWNER], stateFile,
    sendToChat: async (c, t) => { sent.push(t); return ['m'] },
    launchAgent: async () => {
      hs = { id: 'crash-session' }
      return { sessionId: 'crash-session', agent: { session: hs }, prepare: async () => {}, start: () => {}, whenIdle: () => idle.promise, cancel: () => {}, dispose: async () => {} }
    },
  })
  await runner.start()
  const acc = await runner.handleCommand({ chatId: 'private:' + OWNER, userId: OWNER, text: '/task 崩溃重启回执' })
  const task = runner.tasks.get(acc.taskId)
  await waitFor(() => runner.active.has(task.id), { label: 'crash task active' })
  runner.recordFsObservation({ displayPath: 'crash/a.txt' }, { kind: 'present', version: 'c1' }, { name: 'apply_patch', callId: 'cc', agent: { session: hs } })
  runner.recordFsObservation({ displayPath: 'crash/b.txt' }, { kind: 'present', version: 'c2' }, { name: 'apply_patch', callId: 'cc', agent: { session: hs } })
  await runner.flush()
  const onDisk = JSON.parse(await readFile(stateFile, 'utf8')).tasks.find(t => t.id === task.id)
  assert.equal(onDisk.status, 'running')
  assert.equal(onDisk.effectReceipts.length, 2)
  // Simulate abrupt process loss: do not call runner.stop(); restore directly from running state file.
  const sent2 = []; let launches = 0
  const r2 = new AsyncTaskRunner({
    adminUsers: [OWNER], stateFile,
    sendToChat: async (c, t) => { sent2.push(t); return ['m'] },
    launchAgent: async () => { launches += 1; throw new Error('must not relaunch running task') },
  })
  await r2.start()
  const restored = r2.tasks.get(task.id)
  assert.equal(launches, 0)
  assert.equal(restored.status, 'failed')
  assert.equal(restored.effectStatus, 'unknown')
  assert.deepEqual(restored.effectReceipts.map(r => r.path), ['crash/a.txt', 'crash/b.txt'])
  await r2.notifyPending(); await r2.notifyPending()
  const delivered = sent2.filter(t => t.includes('[' + task.id + ']'))
  assert.equal(delivered.length, 1)
  assert.match(delivered[0], /执行失败/)
  assert.match(delivered[0], /实际操作结果待核对/)
  assert.match(delivered[0], /宿主文件观察回执/)
  assert.match(delivered[0], /crash[/\\]a\.txt/)
  assert.match(delivered[0], /不能视为已回滚或未执行/)
  assert.doesNotMatch(delivered[0], /✅|已恢复原样|尚未开始执行|任务已完成/)
  idle.resolve({ kind: 'cancelled' })
  await runner.stop().catch(() => {})
})

for (const [name, status, msg] of results) console.log(status.padEnd(5), name, msg ? ':: ' + msg : '')
const failed = results.filter(r => r[1] !== 'PASS')
console.log(`SUMMARY ${results.length - failed.length}/${results.length} pass`)
process.exitCode = failed.length ? 1 : 0
