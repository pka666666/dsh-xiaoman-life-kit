// T06/S06 D04+D07 execution-defect regression (OFFLINE, CONTROLLED SIMULATION).
//
// Real modules: AsyncTaskRunner, ChatBridge.launchTaskAgent / onSessionEvent,
// task-profile guard, RuntimeContext transitions, real local fs + temp files.
// Simulated host: the Agent/ToolsService/Jobs/OneBot peer are deterministic
// fakes from test/helpers/ab-acceptance-harness.mjs. `simulatedDshApplyPatch`
// is a local model of the fixed DSH 0.3.0-rc.5 behavior documented in
// docs/R3_WINDOWS_STAGING_ACCEPTANCE.md §4.3: sequential writes with no
// rollback, abort between files, and dsh-tools dispatchToolBody replacing the
// returned partial value with a generic ABORTED error. THIS IS NOT THE REAL
// DSH HOST and cannot replace real Windows provider acceptance.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AsyncTaskRunner } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'
import { loadChatBridge, createHarness, waitFor, settle } from './helpers/ab-acceptance-harness.mjs'

const ChatBridge = await loadChatBridge()
const OWNER = '10001'
const CHAT = 'private:' + OWNER
const stateOf = async file => JSON.parse(await readFile(file, 'utf8'))

/**
 * Controlled simulation of DSH apply_patch + dsh-tools pipeline (NOT real Host).
 * Commits files in order with real local fs writes and no rollback. With
 * pauseUntilAbort it waits after the first file for the caller's signal, then
 * mirrors apply_patch's inner partial value and dsh-tools' outer replacement.
 */
async function simulatedDshApplyPatch(files, { signal, onFirstCommit, pauseUntilAbort = false } = {}) {
    const operations = []
    const committed = []
    if (signal?.aborted) {
        return {
            committed,
            inner: undefined,
            outer: { isError: true, value: undefined, error: { message: 'tool call aborted before dispatch', info: { code: 'ABORTED' } }, content: [{ type: 'text', text: 'Error: tool call aborted before dispatch' }], meta: null },
        }
    }
    for (let i = 0; i < files.length; i += 1) {
        const file = files[i]
        if (signal?.aborted) {
            operations.push({ kind: 'update', path: file.path, status: 'skipped' })
            continue
        }
        await writeFile(file.path, file.after, 'utf8')
        committed.push(file.path)
        operations.push({ kind: 'update', path: file.path, status: 'completed' })
        if (i === 0) {
            onFirstCommit?.()
            if (pauseUntilAbort && signal && !signal.aborted) {
                await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
            }
        }
    }
    if (!signal?.aborted) {
        const outer = { isError: false, value: { phase: 'commit', cancelled: false, operations, affectedPaths: committed }, content: [{ type: 'text', text: 'Success' }], meta: null }
        return { committed, inner: outer.value, outer }
    }
    const inner = { phase: 'commit', cancelled: true, operations, affectedPaths: committed }
    // dsh-tools pipeline: an already-aborted signal replaces the tool's normal
    // return with toolAbortedResult(prior), dropping value/content/meta.
    const outer = { isError: true, value: undefined, error: { message: 'tool call aborted', info: { code: 'ABORTED' } }, content: [{ type: 'text', text: 'Error: tool call aborted' }], meta: null }
    return { committed, inner, outer }
}

function toolResultEvent(seq, callId, outer) {
    return {
        seq,
        type: 'tool/result',
        data: {
            message: {
                role: 'tool',
                source: { kind: 'tool', callId },
                toolCallId: callId,
                isError: outer.isError === true,
                content: outer.content,
            },
        },
    }
}

test('T06 D04 simulated host boundary (NOT real DSH): first file commits, abort skips second, outer result loses inner partial evidence', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'xiaoman-t06-d04-host-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const a = join(dir, 'a.txt')
    const b = join(dir, 'b.txt')
    await writeFile(a, 'line-a1\nline-a2\n', 'utf8')
    await writeFile(b, 'line-b1\nline-b2\n', 'utf8')
    const controller = new AbortController()
    const firstCommitted = Promise.withResolvers()
    const pending = simulatedDshApplyPatch([
        { path: a, after: 'line-a1-changed\nline-a2\n' },
        { path: b, after: 'line-b1-changed\nline-b2\n' },
    ], { signal: controller.signal, pauseUntilAbort: true, onFirstCommit: () => firstCommitted.resolve() })
    await firstCommitted.promise
    controller.abort(new Error('simulated D04 abort after first file committed'))
    const { inner, outer, committed } = await pending
    // Disk truth: only the first file was modified; no rollback happened.
    assert.deepEqual(committed, [a])
    assert.equal(await readFile(a, 'utf8'), 'line-a1-changed\nline-a2\n')
    assert.equal(await readFile(b, 'utf8'), 'line-b1\nline-b2\n')
    // Inner tool result had the partial evidence the caller needs.
    assert.equal(inner.cancelled, true)
    assert.deepEqual(inner.operations.map(op => op.status), ['completed', 'skipped'])
    assert.deepEqual(inner.affectedPaths, [a])
    // Outer pipeline result is only the generic ABORTED error.
    assert.equal(outer.isError, true)
    assert.equal(outer.value, undefined)
    assert.equal(outer.meta, null)
    assert.equal(outer.error.message, 'tool call aborted')
    assert.equal(outer.error.info.code, 'ABORTED')
    assert.doesNotMatch(JSON.stringify(outer), /affectedPaths|completed|skipped|a\.txt/)
})

test('T06 D04/D07 user cancel during simulated multi-file patch: cancelled task is effectStatus unknown with caution, not not-started, and is never retried', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'xiaoman-t06-d04-cancel-'))
    const file = join(dir, 'tasks.json')
    const a = join(dir, 'a.txt')
    const b = join(dir, 'b.txt')
    await writeFile(a, 'line-a1\nline-a2\n', 'utf8')
    await writeFile(b, 'line-b1\nline-b2\n', 'utf8')
    const h = createHarness(ChatBridge, { timeoutMs: 60_000, stateFile: file })
    h.control.autoResolveOnCancel = false
    let rec
    let hostRun
    try {
        await h.runner.start()
        const accepted = await h.command('/task 修改两个文件')
        const task = h.task(accepted.taskId)
        await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'task agent started' })
        rec = h.records[0]
        h.emitTaskEvent(rec, { seq: 1, type: 'turn/start', data: { turn: 1 } })
        h.emitTaskEvent(rec, { seq: 2, type: 'tool/call', data: { callId: 'patch-d04', name: 'apply_patch' } })
        const firstCommitted = Promise.withResolvers()
        hostRun = simulatedDshApplyPatch([
            { path: a, after: 'line-a1-changed\nline-a2\n' },
            { path: b, after: 'line-b1-changed\nline-b2\n' },
        ], { signal: rec.abort.signal, pauseUntilAbort: true, onFirstCommit: () => {
            const session = h.runner.active.get(task.id)?.handle?.agent?.session
            assert.ok(session, 'active task Agent Session must be available for receipt correlation')
            assert.equal(h.runner.recordFsObservation(
                { displayPath: 'a.txt' },
                { kind: 'present', version: 'd04-version-a1' },
                { name: 'apply_patch', callId: 'patch-d04', agent: { session } },
            ), true)
            assert.equal(h.runner.recordFsObservation(
                { displayPath: 'b.txt' },
                { kind: 'present', version: 'must-ignore' },
                { name: 'read_file', callId: 'read-d04', agent: { session } },
            ), false, 'non-mutation tools are not filesystem mutation receipts')
            assert.equal(h.runner.recordFsObservation(
                { displayPath: 'foreign.txt' },
                { kind: 'present', version: 'must-ignore' },
                { name: 'apply_patch', callId: 'foreign-d04', agent: { session: {} } },
            ), false, 'another Agent Session cannot be attributed to this task')
            firstCommitted.resolve()
        } })
        await firstCommitted.promise
        assert.equal(await readFile(a, 'utf8'), 'line-a1-changed\nline-a2\n')
        assert.equal(await readFile(b, 'utf8'), 'line-b1\nline-b2\n')

        const cancel = await h.command('/task cancel ' + task.id)
        assert.equal(cancel.status, 'cancelling')
        const { outer, inner } = await hostRun
        assert.equal(inner.cancelled, true)
        assert.equal(outer.value, undefined)
        assert.equal(outer.error.info.code, 'ABORTED')
        // Deliver the only observable result (the generic outer error) to the
        // real bridge -> runner session-event path.
        h.emitTaskEvent(rec, toolResultEvent(3, 'patch-d04', outer))
        h.emitTaskEvent(rec, { seq: 4, type: 'turn/end', data: { reason: { kind: 'aborted', reason: { kind: 'user' } } } })
        rec.idle.resolve({ kind: 'cancelled' })
        await settle(task._done)

        assert.equal(task.status, 'cancelled')
        assert.equal(task.effectStatus, 'unknown', 'a started task with a possibly committed write must not be reported as not-started')
        assert.deepEqual(task.effectReceipts.map(item => item.path), ['a.txt'])
        assert.equal(task.effectReceiptCount, 1)
        assert.equal(task.attempts, 1)
        assert.equal(h.records.length, 1, 'cancelled task must not be redispatched')
        // Disk truth remains partial: the runner neither rolls back nor claims it did.
        assert.equal(await readFile(a, 'utf8'), 'line-a1-changed\nline-a2\n')
        assert.equal(await readFile(b, 'utf8'), 'line-b1\nline-b2\n')
        const notes = h.sent.filter(item => item.text.includes('[' + task.id + ']'))
        assert.equal(notes.length, 1)
        assert.match(notes[0].text, /已取消/)
        assert.match(notes[0].text, /可能部分生效/)
        assert.match(notes[0].text, /请先核对实际结果/)
        assert.match(notes[0].text, /宿主文件观察回执/)
        assert.match(notes[0].text, /a\.txt/)
        assert.match(notes[0].text, /未观察到回执的操作仍未知/)
        assert.doesNotMatch(notes[0].text, /b\.txt：操作后观察为/)
        assert.doesNotMatch(notes[0].text, /尚未开始执行/)
        assert.doesNotMatch(notes[0].text, /重新派发|自动重试|已恢复原样/)

        const saved = (await stateOf(file)).tasks.find(item => item.id === task.id)
        assert.equal(saved.status, 'cancelled')
        assert.equal(saved.effectStatus, 'unknown')
        assert.deepEqual(saved.effectReceipts.map(item => item.path), ['a.txt'])
        const status = await h.command('/task status ' + task.id)
        assert.equal(status.task.effectStatus, 'unknown')
        assert.deepEqual(status.task.effectReceipts.map(item => item.path), ['a.txt'])
        assert.match(h.sent.at(-1).text, /实际操作结果待核对/)
        assert.match(h.sent.at(-1).text, /a\.txt/)
        assert.equal(h.sent.filter(item => /^🛑 后台任务 \[/.test(item.text)).length, 1)

        // Restarting from the real persisted state must not replay the task or
        // resend the already confirmed notification.
        const restartedSent = []
        let relaunches = 0
        const restarted = new AsyncTaskRunner({
            adminUsers: [OWNER],
            stateFile: file,
            sendToChat: async (chatId, text) => { restartedSent.push({ chatId, text }); return ['msg'] },
            launchAgent: async () => { relaunches += 1; throw new Error('must never relaunch an interrupted task') },
        })
        try {
            await restarted.start()
            await restarted.notifyPending()
            const restored = restarted.tasks.get(task.id)
            assert.equal(restored.status, 'cancelled')
            assert.equal(restored.effectStatus, 'unknown')
            assert.deepEqual(restored.effectReceipts.map(item => item.path), ['a.txt'])
            assert.equal(restored.deliveryState, 'sent-confirmed')
            assert.equal(relaunches, 0)
            assert.deepEqual(restartedSent, [])
        } finally { await restarted.stop() }
    } finally {
        rec?.idle.resolve({ kind: 'cancelled' })
        await hostRun?.catch(() => {})
        await h.stop()
    }
})

test('T06 D04/D07 runner timeout abort during simulated patch: failed timeout + effectStatus unknown caution, no success claim', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'xiaoman-t06-d04-timeout-'))
    const file = join(dir, 'tasks.json')
    const a = join(dir, 'a.txt')
    const b = join(dir, 'b.txt')
    await writeFile(a, 'line-a1\n', 'utf8')
    await writeFile(b, 'line-b1\n', 'utf8')
    const h = createHarness(ChatBridge, { timeoutMs: 250, stateFile: file })
    h.control.autoResolveOnCancel = false
    let rec
    let hostRun
    try {
        await h.runner.start()
        const accepted = await h.command('/task 超时取消两个文件修改')
        const task = h.task(accepted.taskId)
        await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'task agent started' })
        rec = h.records[0]
        h.emitTaskEvent(rec, { seq: 1, type: 'turn/start', data: { turn: 1 } })
        h.emitTaskEvent(rec, { seq: 2, type: 'tool/call', data: { callId: 'patch-timeout', name: 'apply_patch' } })
        const firstCommitted = Promise.withResolvers()
        hostRun = simulatedDshApplyPatch([
            { path: a, after: 'line-a1-changed\n' },
            { path: b, after: 'line-b1-changed\n' },
        ], { signal: rec.abort.signal, pauseUntilAbort: true, onFirstCommit: () => firstCommitted.resolve() })
        await firstCommitted.promise
        await waitFor(() => rec.abort.signal.aborted, { timeout: 4000, label: 'runner timeout to abort the tool signal' })
        const { outer } = await hostRun
        assert.equal(outer.error.info.code, 'ABORTED')
        h.emitTaskEvent(rec, toolResultEvent(3, 'patch-timeout', outer))
        rec.idle.resolve({ kind: 'cancelled' })
        await settle(task._done)

        assert.equal(task.status, 'failed')
        assert.equal(task.outcome, 'unknown')
        assert.match(task.error, /超时/)
        assert.equal(task.effectStatus, 'unknown')
        assert.equal(task.attempts, 1)
        assert.equal(await readFile(a, 'utf8'), 'line-a1-changed\n')
        assert.equal(await readFile(b, 'utf8'), 'line-b1\n')
        const notes = h.sent.filter(item => item.text.includes('[' + task.id + ']'))
        assert.equal(notes.length, 1)
        // R15-D06: dispatch started before the timeout; classify the side effects as unknown.
        assert.match(notes[0].text, /^⚠️ 后台任务/)
        assert.match(notes[0].text, /执行结果未知/)
        assert.match(notes[0].text, /可能部分生效/)
        assert.match(notes[0].text, /请先核对实际结果/)
        assert.doesNotMatch(notes[0].text, /任务内容尚未开始执行/)
        assert.equal((await stateOf(file)).tasks.find(item => item.id === task.id).effectStatus, 'unknown')
    } finally {
        rec?.idle.resolve({ kind: 'cancelled' })
        await hostRun?.catch(() => {})
        await h.stop()
    }
})

test('T06 D04/D07 admin revocation during simulated patch: cancelled/unknown, not not-started, notification suppressed by policy', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'xiaoman-t06-d04-revoke-'))
    const file = join(dir, 'tasks.json')
    const a = join(dir, 'a.txt')
    const b = join(dir, 'b.txt')
    await writeFile(a, 'line-a1\n', 'utf8')
    await writeFile(b, 'line-b1\n', 'utf8')
    const h = createHarness(ChatBridge, { admins: [OWNER, '20002'], timeoutMs: 60_000, stateFile: file })
    h.control.autoResolveOnCancel = false
    let rec
    let hostRun
    try {
        await h.runner.start()
        const accepted = await h.command('/task 撤权时修改两个文件')
        const task = h.task(accepted.taskId)
        await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'task agent started' })
        rec = h.records[0]
        h.emitTaskEvent(rec, { seq: 1, type: 'turn/start', data: { turn: 1 } })
        h.emitTaskEvent(rec, { seq: 2, type: 'tool/call', data: { callId: 'patch-revoke', name: 'apply_patch' } })
        const firstCommitted = Promise.withResolvers()
        hostRun = simulatedDshApplyPatch([
            { path: a, after: 'line-a1-changed\n' },
            { path: b, after: 'line-b1-changed\n' },
        ], { signal: rec.abort.signal, pauseUntilAbort: true, onFirstCommit: () => firstCommitted.resolve() })
        await firstCommitted.promise
        h.deps.policy.adminUsers = ['20002']
        await waitFor(() => rec.abort.signal.aborted, { timeout: 4000, label: 'authority watcher to cancel the tool signal' })
        const { outer } = await hostRun
        assert.equal(outer.error.info.code, 'ABORTED')
        h.emitTaskEvent(rec, toolResultEvent(3, 'patch-revoke', outer))
        rec.idle.resolve({ kind: 'cancelled' })
        await settle(task._done)

        assert.equal(task.status, 'cancelled')
        assert.equal(task.authorityLost, true)
        assert.equal(task.effectStatus, 'unknown')
        assert.equal(task.attempts, 1)
        assert.equal(task.deliveryState, 'suppressed-policy')
        assert.equal(h.sent.length, 1, 'only the original receipt may be sent after authority loss')
        assert.equal(await readFile(a, 'utf8'), 'line-a1-changed\n')
        assert.equal(await readFile(b, 'utf8'), 'line-b1\n')
        assert.equal((await stateOf(file)).tasks.find(item => item.id === task.id).effectStatus, 'unknown')
    } finally {
        rec?.idle.resolve({ kind: 'cancelled' })
        await hostRun?.catch(() => {})
        await h.stop()
    }
})

test('T06 D04/D07 host stop during simulated patch persists unknown; restored runner only reports caution once and never replays', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'xiaoman-t06-d04-stop-'))
    const file = join(dir, 'tasks.json')
    const a = join(dir, 'a.txt')
    const b = join(dir, 'b.txt')
    await writeFile(a, 'line-a1\n', 'utf8')
    await writeFile(b, 'line-b1\n', 'utf8')
    const h = createHarness(ChatBridge, { timeoutMs: 60_000, stateFile: file })
    h.control.autoResolveOnCancel = false
    let rec
    let hostRun
    let taskId
    try {
        await h.runner.start()
        const accepted = await h.command('/task 停止时修改两个文件')
        taskId = accepted.taskId
        const task = h.task(taskId)
        await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'task agent started' })
        rec = h.records[0]
        h.emitTaskEvent(rec, { seq: 1, type: 'turn/start', data: { turn: 1 } })
        h.emitTaskEvent(rec, { seq: 2, type: 'tool/call', data: { callId: 'patch-stop', name: 'apply_patch' } })
        const firstCommitted = Promise.withResolvers()
        hostRun = simulatedDshApplyPatch([
            { path: a, after: 'line-a1-changed\n' },
            { path: b, after: 'line-b1-changed\n' },
        ], { signal: rec.abort.signal, pauseUntilAbort: true, onFirstCommit: () => firstCommitted.resolve() })
        await firstCommitted.promise
        await h.runner.stop()
        const { outer } = await hostRun
        assert.equal(outer.error.info.code, 'ABORTED')
        assert.equal(task.status, 'failed')
        assert.match(task.error, /宿主停止时任务已中断/)
        assert.equal(task.effectStatus, 'unknown')
        assert.equal(h.sent.length, 1, 'unload must not send a notification')
        assert.equal(await readFile(a, 'utf8'), 'line-a1-changed\n')
        assert.equal(await readFile(b, 'utf8'), 'line-b1\n')
        const saved = (await stateOf(file)).tasks.find(item => item.id === taskId)
        assert.equal(saved.status, 'failed')
        assert.equal(saved.effectStatus, 'unknown')
    } finally {
        rec?.idle.resolve({ kind: 'cancelled' })
        await hostRun?.catch(() => {})
        await h.stop()
    }

    const sent = []
    let relaunches = 0
    const restored = new AsyncTaskRunner({
        adminUsers: [OWNER],
        stateFile: file,
        sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['msg'] },
        launchAgent: async () => { relaunches += 1; throw new Error('must never replay a stopped task') },
    })
    try {
        await restored.start()
        await restored.notifyPending()
        const task = restored.tasks.get(taskId)
        assert.equal(task.status, 'failed')
        assert.equal(task.effectStatus, 'unknown')
        assert.equal(task.attempts, 1)
        assert.equal(relaunches, 0)
        assert.equal(sent.length, 1)
        assert.equal(sent[0].chatId, CHAT)
        assert.match(sent[0].text, /实际操作结果待核对/)
        assert.match(sent[0].text, /可能部分生效/)
        assert.equal(task.deliveryState, 'sent-confirmed')
        await restored.notifyPending()
        assert.equal(sent.length, 1)
    } finally { await restored.stop() }
})

test('T06 D07 completed turn after a tool error adds a verification caveat without changing status or retrying', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'xiaoman-t06-d07-completed-'))
    const file = join(dir, 'tasks.json')
    const a = join(dir, 'a.txt')
    const b = join(dir, 'b.txt')
    await writeFile(a, 'line-a1\n', 'utf8')
    await writeFile(b, 'line-b1\n', 'utf8')
    const h = createHarness(ChatBridge, { timeoutMs: 60_000, stateFile: file })
    let rec
    try {
        await h.runner.start()
        const accepted = await h.command('/task 修改并汇报结果')
        const task = h.task(accepted.taskId)
        await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'task agent started' })
        rec = h.records[0]
        h.emitTaskEvent(rec, { seq: 1, type: 'turn/start', data: { turn: 1 } })
        h.emitTaskEvent(rec, { seq: 2, type: 'tool/call', data: { callId: 'patch-complete', name: 'apply_patch' } })
        const toolController = new AbortController()
        const { outer, inner } = await simulatedDshApplyPatch([
            { path: a, after: 'line-a1-changed\n' },
            { path: b, after: 'line-b1-changed\n' },
        ], { signal: toolController.signal, onFirstCommit: () => {
            const session = h.runner.active.get(task.id)?.handle?.agent?.session
            assert.ok(session)
            assert.equal(h.runner.recordFsObservation(
                { displayPath: 'a.txt' },
                { kind: 'present', version: 'd07-version-a1' },
                { name: 'apply_patch', callId: 'patch-complete', agent: { session } },
            ), true)
            toolController.abort()
        } })
        assert.equal(inner.cancelled, true)
        assert.equal(outer.error.info.code, 'ABORTED')
        assert.equal(await readFile(a, 'utf8'), 'line-a1-changed\n')
        assert.equal(await readFile(b, 'utf8'), 'line-b1\n')
        // The model sees the generic error but still finishes its turn with text.
        h.emitTaskEvent(rec, toolResultEvent(3, 'patch-complete', outer))
        h.emitTaskEvent(rec, { seq: 4, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '两个文件都已经修改好了。' }] } } })
        h.emitTaskEvent(rec, { seq: 5, type: 'turn/end', data: { reason: { kind: 'completed' } } })
        rec.idle.resolve({ kind: 'completed' })
        await settle(task._done)

        assert.equal(task.status, 'completed')
        assert.equal(task.result, '两个文件都已经修改好了。')
        assert.equal(task.toolCalls, 1)
        assert.equal(task.toolResults, 1)
        assert.equal(task.toolErrors, 1)
        assert.equal(task.attempts, 1)
        assert.equal(h.records.length, 1, 'receipt caution must not trigger an automatic retry')
        const notes = h.sent.filter(item => item.text.includes('[' + task.id + ']'))
        assert.equal(notes.length, 1)
        // No success tick / unqualified success wording may appear anywhere.
        assert.match(notes[0].text, /^⚠️ 后台任务 /)
        assert.match(notes[0].text, /执行结束，实际结果待核对（工具调用报错）/)
        assert.match(notes[0].text, /两个文件都已经修改好了。/)
        assert.match(notes[0].text, /工具调用报错/)
        assert.match(notes[0].text, /以下模型输出不代表实际验收结果/)
        assert.match(notes[0].text, /请先核对实际结果/)
        assert.match(notes[0].text, /宿主文件观察回执/)
        assert.match(notes[0].text, /a\.txt/)
        assert.match(notes[0].text, /未观察到回执的操作仍未知/)
        assert.doesNotMatch(notes[0].text, /b\.txt：操作后观察为/)
        assert.doesNotMatch(notes[0].text, /✅|已完成（|任务已完成|尚未开始执行|(?:操作|文件)已回滚/)

        const status = await h.command('/task status ' + task.id)
        assert.equal(status.task.status, 'completed')
        assert.equal(status.task.toolErrors, 1)
        assert.equal(h.sent.at(-1).text.includes('[' + task.id + ']'), true)
        assert.match(h.sent.at(-1).text, /执行结束，实际结果待核对（工具调用报错）/)
        assert.match(h.sent.at(-1).text, /以下模型输出不代表实际验收结果/)
        assert.match(h.sent.at(-1).text, /两个文件都已经修改好了。/)
        assert.match(h.sent.at(-1).text, /请先核对实际结果/)
        assert.doesNotMatch(h.sent.at(-1).text, /✅|已完成/)

        const list = await h.command('/task status')
        assert.equal(list.ok, true)
        const listText = h.sent.at(-1).text
        assert.match(listText, new RegExp(task.id + ' · ⚠️ 执行结束，实际结果待核对（工具调用报错）'))
        assert.doesNotMatch(listText, /✅|已完成/)

        const saved = (await stateOf(file)).tasks.find(item => item.id === task.id)
        assert.equal(saved.status, 'completed')
        assert.equal(saved.toolErrors, 1)
        assert.deepEqual(saved.effectReceipts.map(item => item.path), ['a.txt'])
        assert.equal(saved.effectStatus, undefined)
        const sentBefore = h.sent.length
        await h.runner.notifyPending()
        assert.equal(h.sent.length, sentBefore)
    } finally {
        rec?.idle.resolve({ kind: 'cancelled' })
        await h.stop()
    }
})

test('T06 D07 normal completed task without toolErrors keeps the original success wording across notification, status and list', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'xiaoman-t06-d07-normal-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const h = createHarness(ChatBridge, { timeoutMs: 60_000 })
    let rec
    try {
        await h.runner.start()
        const accepted = await h.command('/task 汇总正常完成结果')
        const task = h.task(accepted.taskId)
        await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'task agent started' })
        rec = h.records[0]
        h.emitTaskEvent(rec, { seq: 1, type: 'turn/start', data: { turn: 1 } })
        h.emitTaskEvent(rec, { seq: 2, type: 'tool/call', data: { callId: 'patch-normal', name: 'apply_patch' } })
        const session = h.runner.active.get(task.id)?.handle?.agent?.session
        assert.ok(session)
        assert.equal(h.runner.recordFsObservation(
            { displayPath: 'normal-a.txt' },
            { kind: 'present', version: 'normal-version-a' },
            { name: 'apply_patch', callId: 'patch-normal', agent: { session } },
        ), true)
        assert.equal(h.runner.recordFsObservation(
            { displayPath: 'normal-b.txt' },
            { kind: 'present', version: 'normal-version-b' },
            { name: 'apply_patch', callId: 'patch-normal', agent: { session } },
        ), true)
        h.emitTaskEvent(rec, { seq: 3, type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'patch-normal' }, isError: false } } })
        h.emitTaskEvent(rec, { seq: 4, type: 'assistant/message', data: { message: { content: [{ type: 'text', text: '正常完成的结果文本。' }] } } })
        h.emitTaskEvent(rec, { seq: 5, type: 'turn/end', data: { reason: { kind: 'completed' } } })
        rec.idle.resolve({ kind: 'completed' })
        await settle(task._done)

        assert.equal(task.status, 'completed')
        assert.equal(task.toolErrors, 0)
        assert.deepEqual(task.effectReceipts.map(item => item.path), ['normal-a.txt', 'normal-b.txt'])
        assert.equal(task.effectReceiptCount, 2)
        const notes = h.sent.filter(item => item.text.includes('[' + task.id + ']'))
        assert.equal(notes.length, 1)
        assert.match(notes[0].text, /^✅ 后台任务 \[/ )
        assert.match(notes[0].text, /已完成（耗时 /)
        assert.match(notes[0].text, /正常完成的结果文本。/)
        assert.doesNotMatch(notes[0].text, /待核对|工具调用报错|不代表实际验收结果/)

        await h.command('/task status ' + task.id)
        assert.match(h.sent.at(-1).text, new RegExp('\\[' + task.id + '\\] 已完成 · 耗时 '))
        assert.match(h.sent.at(-1).text, /结果：正常完成的结果文本。/)
        assert.doesNotMatch(h.sent.at(-1).text, /待核对|工具调用报错|不代表实际验收结果/)

        await h.command('/task status')
        assert.match(h.sent.at(-1).text, new RegExp(task.id + ' · 已完成 · '))
        assert.doesNotMatch(h.sent.at(-1).text, /待核对|工具调用报错|不代表实际验收结果/)
    } finally {
        rec?.idle.resolve({ kind: 'cancelled' })
        await h.stop()
    }
})

test('T06 D07 completed tool-error task with no visible text never falls back to a success claim and rejects cancel as already terminal without success wording', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'xiaoman-t06-d07-empty-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const h = createHarness(ChatBridge, { timeoutMs: 60_000 })
    let rec
    try {
        await h.runner.start()
        const accepted = await h.command('/task 工具报错且无最终文本')
        const task = h.task(accepted.taskId)
        await waitFor(() => h.records.length === 1 && h.records[0].started, { label: 'task agent started' })
        rec = h.records[0]
        h.emitTaskEvent(rec, { seq: 1, type: 'turn/start', data: { turn: 1 } })
        h.emitTaskEvent(rec, { seq: 2, type: 'tool/call', data: { callId: 'patch-empty', name: 'apply_patch' } })
        h.emitTaskEvent(rec, { seq: 3, type: 'tool/result', data: { message: { source: { kind: 'tool', callId: 'patch-empty' }, isError: true } } })
        h.emitTaskEvent(rec, { seq: 4, type: 'turn/end', data: { reason: { kind: 'completed' } } })
        rec.idle.resolve({ kind: 'completed' })
        await settle(task._done)

        assert.equal(task.status, 'completed')
        assert.equal(task.toolErrors, 1)
        const note = h.sent.find(item => item.text.includes('[' + task.id + ']'))
        assert.match(note.text, /^⚠️ 后台任务 /)
        assert.match(note.text, /执行结束，实际结果待核对（工具调用报错）/)
        assert.match(note.text, /（无文本输出）/)
        assert.doesNotMatch(note.text, /✅|已完成（|任务已完成/)

        const detail = await h.command('/task status ' + task.id)
        assert.equal(detail.task.status, 'completed')
        assert.match(h.sent.at(-1).text, /执行结束，实际结果待核对（工具调用报错）/)
        assert.doesNotMatch(h.sent.at(-1).text, /✅|已完成（|任务已完成/)

        const cancel = await h.command('/task cancel ' + task.id)
        assert.equal(cancel.ok, false)
        assert.match(h.sent.at(-1).text, /执行结束，实际结果待核对（工具调用报错）/)
        assert.doesNotMatch(h.sent.at(-1).text, /已完成/)
    } finally {
        rec?.idle.resolve({ kind: 'cancelled' })
        await h.stop()
    }
})

test('T06 cancellation before dispatch/tool work remains not-started with no filesystem change', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'xiaoman-t06-not-started-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const target = join(dir, 'never-written.txt')
    const sent = []
    const prepareReady = Promise.withResolvers()
    const prepareGate = Promise.withResolvers()
    let starts = 0
    const runner = new AsyncTaskRunner({
        adminUsers: [OWNER],
        sendToChat: async (_chatId, text) => { sent.push(text); return ['receipt'] },
        launchAgent: async () => ({
            sessionId: 'prepare-only-t06',
            prepare() { prepareReady.resolve(); return prepareGate.promise },
            start() { starts += 1 },
            whenIdle: async () => {},
            cancel() { prepareGate.resolve() },
            dispose() {},
        }),
    })
    try {
        await runner.start()
        const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task 尚未开始的任务' })
        await prepareReady.promise
        const cancel = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel ' + accepted.taskId })
        assert.equal(cancel.status, 'cancelling')
        const task = runner.tasks.get(accepted.taskId)
        await task._done
        assert.equal(starts, 0)
        assert.equal(task.status, 'cancelled')
        assert.equal(task.effectStatus, 'not-started')
        assert.equal(sent.filter(text => text.includes('任务内容尚未开始执行')).length, 1)
        assert.equal(sent.some(text => text.includes('可能部分生效')), false)
        await assert.rejects(readFile(target, 'utf8'), /ENOENT/)
    } finally {
        prepareGate.resolve()
        await runner.stop()
    }
})
