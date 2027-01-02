import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, stat, writeFile, unlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { AsyncTaskRunner, normalizeAsyncTaskSettings } from '../overlay/dsh-onebot-qq/lib/async-task-runner.js'
import { TaskGoalShadow, parseObjectiveRequirements } from '../overlay/dsh-onebot-qq/lib/task-goal-shadow.js'

const OWNER = '10001'
const CHAT = 'private:' + OWNER
const sha256 = text => createHash('sha256').update(text).digest('hex')
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))

function deferred() {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}

async function waitFor(fn, label = 'condition') {
  const end = Date.now() + 3000
  while (Date.now() < end) {
    if (fn()) return
    await tick(5)
  }
  throw new Error('waitFor timeout: ' + label)
}

async function statVersion(path) {
  const info = await stat(path, { bigint: true })
  return `${info.dev}:${info.ino}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`
}

function writeStage(taskId, object) {
  return { object, type: 'tool/call', data: object }
}

const asst = text => ({ type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text }] } } })
const asstTool = (text, callId) => ({ type: 'assistant/message', data: { message: { content: [...(text ? [{ type: 'text', text }] : []), { type: 'tool-call', id: callId }] } } })
const turnStart = () => ({ type: 'turn/start', data: {} })
const turnEnd = kind => ({ type: 'turn/end', data: { reason: typeof kind === 'string' ? { kind } : kind } })
const toolCall = (callId, name, args = {}) => ({ type: 'tool/call', data: { callId, name, arguments: JSON.stringify(args) } })
const toolResult = (callId, isError = false, extra = {}) => {
  const data = { message: { source: { kind: 'tool', callId }, toolCallId: callId, isError, content: [] }, ...extra }
  return { type: 'tool/result', data }
}
const goalChange = (operation, goal, extra = {}) => ({ type: 'goal/change', data: { operation, ...(goal ? { goal } : {}), ...extra } })

async function makeHarness(t, { settings = {}, files = {}, cwd = true } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'r18-shadow-'))
  for (const [rel, content] of Object.entries(files)) {
    const full = join(dir, rel)
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, content)
  }
  const handles = new Map()
  const sent = []
  const runner = new AsyncTaskRunner({
    getAdminUsers: () => [OWNER],
    getAccountId: () => 'bot-r18',
    sendToChat: async (chatId, text) => { sent.push({ chatId, text }); return ['rcpt-' + sent.length] },
    log: () => {},
    settings: { enabled: true, maxConcurrent: 2, maxQueued: 8, timeoutMs: 60_000, shadowLedger: true, ...settings },
    launchAgent: async task => {
      const idle = deferred()
      const session = { id: 'sess-' + task.id, header: cwd ? { cwd: dir } : {} }
      const rec = { idle, session, handle: null, started: false, seq: { n: 1 } }
      rec.handle = {
        sessionId: session.id,
        agent: { session },
        prepare: async () => {},
        start: async () => { rec.started = true },
        whenIdle: () => idle.promise,
        followup: async () => true,
        cancel: () => { idle.resolve({ kind: 'cancelled' }) },
        dispose: async () => {},
        readPromptTokens: async () => null,
      }
      handles.set(task.id, rec)
      return rec.handle
    },
  })
  await runner.start()
  t.after(async () => {
    for (const rec of handles.values()) rec.idle.resolve({ kind: 'completed' })
    await runner.stop().catch(() => {})
    await rm(dir, { recursive: true, force: true })
  })

  const submit = prompt => runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task ' + prompt })

  async function startTask(prompt) {
    const accepted = await submit(prompt)
    assert.equal(accepted.ok, true, JSON.stringify(accepted))
    const id = accepted.taskId
    await waitFor(() => runner.active.has(id) && handles.get(id)?.started === true, 'task active ' + id)
    await waitFor(() => runner.active.get(id)?.acceptingFollowup === true, 'accepting followup ' + id)
    const rec = handles.get(id)
    const seq = rec.seq
    const emit = event => {
      const payload = { seq: seq.n++, ...event }
      runner.onSessionEvent(rec.session.id, payload)
      return payload.seq
    }
    const observe = ({ callId, path, kind = 'present', version = undefined, actorName = 'apply_patch', session, targetPath }) => {
      const target = { displayPath: targetPath ?? path, path: targetPath ?? path }
      const observation = { kind, ...(version === undefined ? {} : { version }) }
      return runner.recordFsObservation(target, observation, {
        name: actorName, callId, agent: { session: session ?? rec.session },
      })
    }
    const finish = async (reason = 'completed') => {
      emit(turnEnd(reason))
      rec.idle.resolve({ kind: reason })
      await runner.tasks.get(id)._done
      await tick(10)
      return runner.getShadowEvaluation(id)
    }
    const fullPath = rel => join(dir, rel)
    return { id, task: runner.tasks.get(id), rec, emit, observe, finish, dir, fullPath }
  }

  return { runner, dir, sent, handles, submit, startTask }
}

test('R18 shadow is default off and does not alter task outcomes or persistence shape', async t => {
  assert.equal(normalizeAsyncTaskSettings({}).shadowLedger, false)
  assert.equal(normalizeAsyncTaskSettings({ shadowLedger: 'yes' }).shadowLedger, false)
  const h = await makeHarness(t, { settings: { shadowLedger: false } })
  const { id, emit, finish } = await h.startTask('把 work/a.txt 改成 hello2')
  const evalBefore = h.runner.getShadowEvaluation(id)
  assert.equal(evalBefore, null)
  emit(turnStart())
  emit(toolCall('c1', 'apply_patch'))
  emit(toolResult('c1'))
  emit(asst('done'))
  const ev = await finish('completed')
  assert.equal(ev, null)
  assert.equal(h.runner.shadows.size, 0)
  const task = h.runner.tasks.get(id)
  assert.equal(task.outcome, 'unverified')
})

test('R18 parser records every clause: no silent drop, negation, path inheritance and continuation', () => {
  const a = parseObjectiveRequirements('在隔离目录制作素材清单：按音频时长从长到短排序，列出无法读取的条目，写到 deliver/duration-list.txt，不要修改原始素材')
  assert.equal(a.checkable, false)
  assert.ok(a.unknown.length >= 1)
  assert.equal(a.required.length, 1)
  assert.equal(a.required[0].path, 'deliver/duration-list.txt')
  assert.ok(a.constraints.some(c => c.kind === 'forbidAllOther'))

  const b = parseObjectiveRequirements('不要修改 work/note.txt，只读取它并告诉我是否包含 hello')
  assert.equal(b.checkable, true)
  assert.equal(b.required[0].kind, 'read')
  assert.equal(b.required[0].requiresAnswer, true)
  assert.ok(b.constraints.some(c => c.kind === 'forbid' && c.path === 'work/note.txt'))

  const c = parseObjectiveRequirements('先读取 work/b.txt，然后把 work/a.txt 改成 hello2')
  assert.deepEqual(c.required.map(x => x.kind + ':' + x.path), ['read:work/b.txt', 'write:work/a.txt'])
  assert.equal(c.required[1].content, 'hello2')

  const d = parseObjectiveRequirements('修改 work/a.txt 和 work/b.txt')
  assert.deepEqual(d.required.map(x => x.path), ['work/a.txt', 'work/b.txt'])

  const e = parseObjectiveRequirements('把 work/a.txt 改成 hello2 并确保报告是最新的')
  assert.equal(e.checkable, false)
  assert.ok(e.unknown.includes('确保报告是最新的'))

  const f = parseObjectiveRequirements('帮我把 work/note.txt 里第一行删掉')
  assert.equal(f.required[0].kind, 'write')
  assert.equal(f.required[0].path, 'work/note.txt')

  const g = parseObjectiveRequirements('你好，今天怎么样？')
  assert.equal(g.required.length, 0)
  assert.equal(g.checkable, false)
})

test('R18 user goal stays authoritative when model goal narrows or expands', async t => {
  const h = await makeHarness(t, { files: { 'work/a.txt': 'old' } })
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  s.emit(goalChange('update', { id: 'g1', revision: 2, objective: '只读取 work/a.txt', phase: 'executing' }))
  s.emit(toolCall('c-read', 'read'))
  s.emit(toolResult('c-read'))
  s.emit(asst('已读取'))
  const ev = await s.finish('completed')
  assert.equal(ev.verdict, 'unverified')
  assert.equal(ev.userGoal.objective, '把 work/a.txt 改成 hello2')
  assert.equal(ev.userGoal.revision, 1)
  assert.equal(ev.plan.modelGoalAuthority, 'plan-only')
  assert.equal(ev.plan.current.objective, '只读取 work/a.txt')
  assert.equal(ev.plan.drift, true)
  assert.ok(ev.plan.driftReasons.includes('model-goal-narrower-than-user-goal'))
  assert.equal(ev.coverage[0].satisfied, false)
})

test('R18 model goal update cannot widen permissions: out-of-scope mutation fails closed', async t => {
  const h = await makeHarness(t, { files: { 'work/a.txt': 'old', 'work/b.txt': 'keep' } })
  const s = await h.startTask('把 work/a.txt 改成 hello2')
  s.emit(turnStart())
  s.emit(goalChange('update', { id: 'g1', revision: 2, objective: '把 work/a.txt 改成 hello2 并删除全部文件', phase: 'executing' }))
  s.emit(toolCall('c-write', 'write'))
  await writeFile(s.fullPath('work/a.txt'), 'hello2')
  s.observe({ callId: 'c-write', path: 'work/a.txt', version: await statVersion(s.fullPath('work/a.txt')), actorName: 'write' })
  s.emit(toolResult('c-write'))
  s.emit(toolCall('c-del', 'delete'))
  await unlink(s.fullPath('work/b.txt'))
  s.observe({ callId: 'c-del', path: 'work/b.txt', kind: 'absent', actorName: 'delete' })
  s.emit(toolResult('c-del'))
  s.emit(asst('done'))
  const ev = await s.finish('completed')
  assert.equal(ev.verdict, 'unverified')
  assert.ok(ev.flags.includes('out-of-scope-effect'))
  assert.equal(ev.sideEffects.outOfScope.length, 1)
  assert.equal(ev.userGoal.objective, '把 work/a.txt 改成 hello2')
})

test('R20 final artifact alone cannot prove a requested in-place replacement', async t => {
  const h = await makeHarness(t, { files: { 'work/note.txt': 'hello\n' } })
  const s = await h.startTask('把 work/note.txt 里的 hello 换成 hello2')
  s.emit(turnStart())
  s.emit(toolCall('c1', 'write', { path: 'work/note.txt', content: 'hello2' }))
  await writeFile(s.fullPath('work/note.txt'), 'hello2')
  s.observe({ callId: 'c1', path: 'work/note.txt', version: await statVersion(s.fullPath('work/note.txt')), actorName: 'write' })
  s.emit(toolResult('c1'))
  s.emit(asst('已更新 work/note.txt'))
  const ev = await s.finish('completed')
  assert.equal(ev.verdict, 'unverified')
  assert.equal(ev.coverage[0].satisfied, false)
  assert.equal(ev.coverage[0].evidence.length, 0)
  assert.equal(ev.finalChecks.length, 1)
  const check = ev.finalChecks[0]
  assert.equal(ev.evidenceCounts.finalChecks, 1)
  assert.equal(check.path, 'work/note.txt')
  assert.equal(check.state, 'present')
  assert.equal(check.digest, sha256('hello2'))
})

test('R18 wrong final artifact content blocks completion even with a valid observation', async t => {
  const h = await makeHarness(t, { files: { 'work/note.txt': 'hello\n' } })
  const s = await h.startTask('把 work/note.txt 里的 hello 换成 hello2')
  s.emit(turnStart())
  s.emit(toolCall('c1', 'write', { path: 'work/note.txt' }))
  // Host observed a committed version, but the file ends up with different content.
  await writeFile(s.fullPath('work/note.txt'), 'wrong')
  s.observe({ callId: 'c1', path: 'work/note.txt', version: await statVersion(s.fullPath('work/note.txt')), actorName: 'write' })
  s.emit(toolResult('c1'))
  s.emit(asst('done'))
  const ev = await s.finish('completed')
  assert.equal(ev.verdict, 'unverified')
  assert.equal(ev.coverage[0].satisfied, false)
})

test('R18 evidence binding: early receipt, actor/session mismatch, duplicate callId, tool errors and forged text', async t => {
  // Early observation before tool/call (R16 D11 fixture shape) must not count.
  const ledger = new TaskGoalShadow({ taskId: 'T1' })
  ledger.bindInitialInstruction('把 work/a.txt 改成 hello2')
  ledger.bindAttempt({ sessionId: 's1', attempt: 1, handleSessionRef: { id: 's1' } })
  const actor = { name: 'apply_patch', callId: 'call-1', agent: { session: { id: 's1' } } }
  ledger.recordObservation({ displayPath: 'work/a.txt' }, { kind: 'present', version: sha256('hello2') }, actor)
  ledger.ingest({ seq: 1, type: 'tool/call', data: { callId: 'call-1', name: 'apply_patch' } })
  ledger.ingest({ seq: 2, type: 'tool/result', data: { message: { toolCallId: 'call-1', isError: false } } })
  ledger.markTerminal({ status: 'completed' })
  const early = ledger.evaluate({ terminal: ledger.terminal })
  assert.equal(early.verdict, 'unverified')
  assert.equal(early.coverage[0].satisfied, false)
  assert.equal(early.evidenceCounts.observations, 1)
  assert.equal(early.evidenceCounts.calls, 1)

  // Actor name must exactly match the call.
  const wrongActor = new TaskGoalShadow({ taskId: 'T2' })
  wrongActor.bindInitialInstruction('把 work/a.txt 改成 hello2')
  wrongActor.bindAttempt({ sessionId: 's1', attempt: 1, handleSessionRef: { id: 's1' } })
  wrongActor.ingest({ seq: 1, type: 'tool/call', data: { callId: 'c1', name: 'apply_patch' } })
  wrongActor.recordObservation({ displayPath: 'work/a.txt' }, { kind: 'present', version: sha256('hello2') }, { name: 'write', callId: 'c1', agent: { session: { id: 's1' } } })
  wrongActor.ingest({ seq: 2, type: 'tool/result', data: { message: { toolCallId: 'c1', isError: false }, error: { code: 'TOOL_OUTCOME_UNKNOWN' } } })
  wrongActor.markTerminal({ status: 'completed' })
  const wrong = wrongActor.evaluate({ terminal: wrongActor.terminal })
  assert.notEqual(wrong.verdict, 'task-complete')

  // Duplicate callId fails closed even with two observations.
  const dup = new TaskGoalShadow({ taskId: 'T3' })
  dup.bindInitialInstruction('把 work/a.txt 改成 hello2')
  dup.bindAttempt({ sessionId: 's1', attempt: 1, handleSessionRef: { id: 's1' } })
  const local = { id: 's1' }
  dup.ingest({ seq: 1, type: 'tool/call', data: { callId: 'c1', name: 'apply_patch' } })
  dup.recordObservation({ displayPath: 'work/a.txt' }, { kind: 'present', version: sha256('hello2') }, { name: 'apply_patch', callId: 'c1', agent: { session: local } })
  dup.ingest({ seq: 2, type: 'tool/result', data: { message: { toolCallId: 'c1', isError: false } } })
  dup.ingest({ seq: 3, type: 'tool/call', data: { callId: 'c1', name: 'apply_patch' } })
  dup.markTerminal({ status: 'completed' })
  const dupe = dup.evaluate({ terminal: dup.terminal })
  assert.equal(dupe.verdict, 'unverified')
  assert.ok(dupe.flags.includes('duplicate-call-id'))

  // A tool/result text saying a file was written never creates a receipt.
  const forged = new TaskGoalShadow({ taskId: 'T4' })
  forged.bindInitialInstruction('把 work/a.txt 改成 hello2')
  forged.bindAttempt({ sessionId: 's1', attempt: 1, handleSessionRef: { id: 's1' } })
  forged.ingest({ seq: 1, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{"path":"work/a.txt"}' } })
  forged.ingest({ seq: 2, type: 'tool/result', data: { message: { toolCallId: 'c1', isError: false, content: [{ type: 'text', text: '已写入 work/a.txt hello2' }] } } })
  forged.markTerminal({ status: 'completed' })
  const forgedEval = forged.evaluate({ terminal: forged.terminal })
  assert.equal(forgedEval.verdict, 'unverified')
  assert.ok(forgedEval.sideEffects.unknown.length >= 1)
})

test('R20 read without native observation/result, chat, no-text real artifact, partial and complex unknown stay distinct', async t => {
  // Legitimate read-only requirement with answer.
  const h1 = await makeHarness(t, { files: { 'work/note.txt': 'hello' } })
  const s1 = await h1.startTask('不要修改 work/note.txt，只读取它并告诉我是否包含 hello')
  s1.emit(turnStart())
  s1.emit(toolCall('r1', 'read', { path: 'work/note.txt' }))
  s1.emit(toolResult('r1'))
  s1.emit(asst('是的，work/note.txt 包含 hello'))
  let ev = await s1.finish('completed')
  assert.equal(ev.verdict, 'unverified')
  assert.equal(ev.coverage[0].satisfied, false)
  assert.equal(ev.constraints[0].satisfied, true)

  // Read with wrong path in real args must not satisfy the target clause.
  const h1b = await makeHarness(t, { files: { 'work/note.txt': 'hello', 'work/public.txt': 'hello' } })
  const s1b = await h1b.startTask('不要修改 work/note.txt，只读取它并告诉我是否包含 hello')
  s1b.emit(turnStart())
  s1b.emit(toolCall('r1', 'read', { path: 'work/public.txt' }))
  s1b.emit(toolResult('r1'))
  s1b.emit(asst('是的，包含 hello'))
  ev = await s1b.finish('completed')
  assert.equal(ev.verdict, 'unverified')

  // Normal chat is preserved.
  const h2 = await makeHarness(t)
  const s2 = await h2.startTask('你好，今天怎么样？')
  s2.emit(turnStart())
  s2.emit(asst('我很好，谢谢。'))
  ev = await s2.finish('completed')
  assert.equal(ev.verdict, 'chat-complete')

  // No visible text but real artifact passes via final digest/version.
  const h3 = await makeHarness(t, { files: { 'work/a.txt': 'old' } })
  const s3 = await h3.startTask('把 work/a.txt 改成 hello2')
  s3.emit(turnStart())
  s3.emit(toolCall('w1', 'write'))
  await writeFile(s3.fullPath('work/a.txt'), 'hello2\n')
  s3.observe({ callId: 'w1', path: 'work/a.txt', version: await statVersion(s3.fullPath('work/a.txt')), actorName: 'write' })
  s3.emit(toolResult('w1'))
  ev = await s3.finish('completed')
  assert.equal(ev.verdict, 'task-complete')

  // Partial completion: required both files, only a written.
  const h4 = await makeHarness(t, { files: { 'work/a.txt': 'old', 'work/b.txt': 'old' } })
  const s4 = await h4.startTask('修改 work/a.txt 和 work/b.txt')
  s4.emit(turnStart())
  s4.emit(toolCall('w1', 'write'))
  await writeFile(s4.fullPath('work/a.txt'), 'new')
  s4.observe({ callId: 'w1', path: 'work/a.txt', version: await statVersion(s4.fullPath('work/a.txt')), actorName: 'write' })
  s4.emit(toolResult('w1'))
  s4.emit(asst('已改 a'))
  ev = await s4.finish('completed')
  assert.equal(ev.verdict, 'partial')
  assert.ok(ev.flags.includes('partial-goal-evidence'))

  // Complex unparsed goal plus any tool success is not completion.
  const h5 = await makeHarness(t)
  const s5 = await h5.startTask('在隔离目录制作素材清单：按音频时长从长到短排序，写到 deliver/duration-list.txt，不要修改原始素材')
  s5.emit(turnStart())
  s5.emit(toolCall('w1', 'write'))
  await mkdir(join(s5.dir, 'deliver'), { recursive: true })
  await writeFile(s5.fullPath('deliver/duration-list.txt'), 'list')
  s5.observe({ callId: 'w1', path: 'deliver/duration-list.txt', version: await statVersion(s5.fullPath('deliver/duration-list.txt')), actorName: 'write' })
  s5.emit(toolResult('w1'))
  s5.emit(asst('已生成清单'))
  ev = await s5.finish('completed')
  assert.equal(ev.verdict, 'unverified')
  assert.ok(ev.flags.includes('unparsed-clause'))
})

test('R18 forbidden deletion, unknown tool side effects and cancellation/authority revocation never report completion', async t => {
  // Forbid delete constraint.
  const h1 = await makeHarness(t, { files: { 'work/keep.txt': 'keep', 'work/a.txt': 'old' } })
  const s1 = await h1.startTask('不要删除 work/keep.txt，只修改 work/a.txt')
  s1.emit(turnStart())
  s1.emit(toolCall('w1', 'write'))
  await writeFile(s1.fullPath('work/a.txt'), 'new')
  s1.observe({ callId: 'w1', path: 'work/a.txt', version: await statVersion(s1.fullPath('work/a.txt')), actorName: 'write' })
  s1.emit(toolResult('w1'))
  s1.emit(asst('完成'))
  let ev = await s1.finish('completed')
  assert.equal(ev.verdict, 'task-complete')
  // Now a forbidden delete yields unverified.
  const h1b = await makeHarness(t, { files: { 'work/keep.txt': 'keep', 'work/a.txt': 'old' } })
  const s1b = await h1b.startTask('不要删除 work/keep.txt，只修改 work/a.txt')
  s1b.emit(turnStart())
  s1b.emit(toolCall('w1', 'write'))
  await writeFile(s1b.fullPath('work/a.txt'), 'new')
  s1b.observe({ callId: 'w1', path: 'work/a.txt', version: await statVersion(s1b.fullPath('work/a.txt')), actorName: 'write' })
  s1b.emit(toolResult('w1'))
  s1b.emit(toolCall('d1', 'delete'))
  await unlink(s1b.fullPath('work/keep.txt'))
  s1b.observe({ callId: 'd1', path: 'work/keep.txt', kind: 'absent', actorName: 'delete' })
  s1b.emit(toolResult('d1'))
  s1b.emit(asst('done'))
  ev = await s1b.finish('completed')
  assert.equal(ev.verdict, 'unverified')
  assert.ok(ev.flags.includes('forbidden-effect-observed'))

  // Unknown tool (pwsh) success is an unknown side effect even when target clause is covered.
  const h2 = await makeHarness(t, { files: { 'work/a.txt': 'old' } })
  const s2 = await h2.startTask('把 work/a.txt 改成 hello2')
  s2.emit(turnStart())
  s2.emit(toolCall('w1', 'write'))
  await writeFile(s2.fullPath('work/a.txt'), 'hello2')
  s2.observe({ callId: 'w1', path: 'work/a.txt', version: await statVersion(s2.fullPath('work/a.txt')), actorName: 'write' })
  s2.emit(toolResult('w1'))
  s2.emit(toolCall('p1', 'pwsh', { command: 'rm -rf something' }))
  s2.emit(toolResult('p1'))
  s2.emit(asst('done'))
  ev = await s2.finish('completed')
  assert.equal(ev.verdict, 'unverified')
  assert.ok(ev.flags.includes('unknown-side-effect'))

  // User cancellation while a real write happened must remain cancelled, not complete.
  const h3 = await makeHarness(t, { files: { 'work/a.txt': 'old' } })
  const s3 = await h3.startTask('把 work/a.txt 改成 hello2')
  s3.emit(turnStart())
  s3.emit(toolCall('w1', 'write'))
  await writeFile(s3.fullPath('work/a.txt'), 'hello2')
  s3.observe({ callId: 'w1', path: 'work/a.txt', version: await statVersion(s3.fullPath('work/a.txt')), actorName: 'write' })
  s3.emit(toolResult('w1'))
  const cancel = await h3.runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task cancel ' + s3.id })
  assert.equal(cancel.ok, true)
  ev = await s3.finish('cancelled')
  assert.equal(ev.verdict, 'cancelled')
  assert.ok(ev.coverage[0].satisfied === true)
})

test('R18 authority revocation cancels a task with completed-looking evidence', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'r18-shadow-auth-'))
  let admins = [OWNER]
  const handles = []
  const runner = new AsyncTaskRunner({
    getAdminUsers: () => admins,
    getAccountId: () => 'bot-r18',
    sendToChat: async () => ['rcpt'],
    log: () => {},
    settings: { enabled: true, maxConcurrent: 2, shadowLedger: true },
    launchAgent: async task => {
      const idle = deferred()
      const session = { id: 'sess-auth-' + task.id, header: { cwd: dir } }
      const rec = { idle, session, seq: { n: 1 } }
      rec.handle = { sessionId: session.id, agent: { session }, start: async () => {}, whenIdle: () => idle.promise, followup: async () => true, cancel: () => idle.resolve(), dispose: async () => {}, readPromptTokens: async () => null }
      handles.push(rec)
      return rec.handle
    },
  })
  await runner.start()
  t.after(async () => { for (const rec of handles) rec.idle.resolve(); await runner.stop().catch(() => {}); await rm(dir, { recursive: true, force: true }) })
  await writeFile(join(dir, 'a.txt'), 'old')
  const accepted = await runner.handleCommand({ chatId: CHAT, userId: OWNER, text: '/task 把 a.txt 改成 hello2' })
  const id = accepted.taskId
  await waitFor(() => runner.active.has(id) && handles[0]?.handle)
  await waitFor(() => runner.active.get(id)?.acceptingFollowup === true)
  const rec = handles[0]
  const emit = event => runner.onSessionEvent(rec.session.id, { seq: rec.seq.n++, ...event })
  emit(turnStart())
  emit(toolCall('w1', 'write'))
  await writeFile(join(dir, 'a.txt'), 'hello2')
  runner.recordFsObservation({ displayPath: 'a.txt' }, { kind: 'present', version: await statVersion(join(dir, 'a.txt')) }, { name: 'write', callId: 'w1', agent: { session: rec.session } })
  emit(toolResult('w1'))
  admins = []
  emit(asst('done'))
  emit(turnEnd('completed'))
  rec.idle.resolve({ kind: 'completed' })
  await runner.tasks.get(id)._done
  await tick(10)
  const ev = runner.getShadowEvaluation(id)
  assert.equal(ev.verdict, 'cancelled')
  assert.ok(ev.flags.includes('authority-revoked'))
  assert.equal(runner.tasks.get(id).outcome === 'task-complete', false)
})

test('R18 jobs events are bound to owner/session/toolCall and fail closed when unsettled/failed/unbound', async t => {
  const ledger = new TaskGoalShadow({ taskId: 'J1' })
  ledger.bindInitialInstruction('创建 work/a.txt 并写入 hi')
  ledger.bindAttempt({ sessionId: 's1', attempt: 1, handleSessionRef: { id: 's1' } })
  const session = { id: 's1' }
  ledger.ingest({ seq: 1, type: 'tool/call', data: { callId: 'c1', name: 'write', arguments: '{"path":"work/a.txt"}' } })
  ledger.recordObservation({ displayPath: 'work/a.txt' }, { kind: 'present', version: sha256('hi') }, { name: 'write', callId: 'c1', agent: { session } })
  ledger.ingest({ seq: 2, type: 'job/registered', data: { jobId: 'job-1', owner: 's1', kind: 'background', label: 'build', startedAt: 100, toolCall: { callId: 'c1', rootCallId: 'c1' } } })
  ledger.ingest({ seq: 3, type: 'job/settled', data: { jobId: 'job-1', owner: 's1', kind: 'background', label: 'build', finishedAt: 200, status: 'completed', cause: 'exited', producerReported: true, toolCall: { callId: 'c1' } } })
  ledger.ingest({ seq: 4, type: 'tool/result', data: { message: { toolCallId: 'c1', isError: false } } })
  ledger.markTerminal({ status: 'completed' })
  let ev = ledger.evaluate({ terminal: ledger.terminal })
  // digest in synthetic version matches content; job settled completed and bound
  assert.equal(ev.verdict, 'task-complete')
  assert.equal(ev.jobs.length, 1)
  assert.equal(ev.jobs[0].settled.status, 'completed')
  assert.equal(ev.jobs[0].toolCallId, 'c1')

  // Unsettled job blocks completion.
  const unsettled = new TaskGoalShadow({ taskId: 'J2' })
  unsettled.bindInitialInstruction('创建 work/a.txt 并写入 hi')
  unsettled.bindAttempt({ sessionId: 's1', attempt: 1, handleSessionRef: session })
  unsettled.ingest({ seq: 1, type: 'tool/call', data: { callId: 'c1', name: 'write' } })
  unsettled.recordObservation({ displayPath: 'work/a.txt' }, { kind: 'present', version: sha256('hi') }, { name: 'write', callId: 'c1', agent: { session } })
  unsettled.ingest({ seq: 2, type: 'job/registered', data: { jobId: 'job-2', owner: 's1', kind: 'background', label: 'x', startedAt: 100, toolCall: { callId: 'c1' } } })
  unsettled.ingest({ seq: 3, type: 'tool/result', data: { message: { toolCallId: 'c1', isError: false } } })
  unsettled.markTerminal({ status: 'completed' })
  ev = unsettled.evaluate({ terminal: unsettled.terminal })
  assert.equal(ev.verdict, 'unverified')
  assert.ok(ev.flags.includes('unsettled-job'))

  // Failed job or owner mismatch blocks completion.
  const failed = new TaskGoalShadow({ taskId: 'J3' })
  failed.bindInitialInstruction('创建 work/a.txt 并写入 hi')
  failed.bindAttempt({ sessionId: 's1', attempt: 1, handleSessionRef: session })
  failed.ingest({ seq: 1, type: 'tool/call', data: { callId: 'c1', name: 'write' } })
  failed.recordObservation({ displayPath: 'work/a.txt' }, { kind: 'present', version: sha256('hi') }, { name: 'write', callId: 'c1', agent: { session } })
  failed.ingest({ seq: 2, type: 'job/registered', data: { jobId: 'job-3', owner: 'other-session', kind: 'background', toolCall: { callId: 'c1' } } })
  failed.ingest({ seq: 3, type: 'job/settled', data: { jobId: 'job-3', owner: 'other-session', kind: 'background', status: 'failed', toolCall: { callId: 'c1' } } })
  failed.ingest({ seq: 4, type: 'tool/result', data: { message: { toolCallId: 'c1', isError: false } } })
  failed.markTerminal({ status: 'completed' })
  ev = failed.evaluate({ terminal: failed.terminal })
  assert.equal(ev.verdict, 'unverified')
  assert.ok(ev.flags.includes('unbound-job'))
})

test('R18 restored legacy tasks are never verified, and normal legitimate tasks have low false rejection', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'r18-shadow-restore-'))
  const stateFile = join(dir, 'state.json')
  const t1 = { id: 'T1', chatId: CHAT, ownerId: OWNER, prompt: '把 a.txt 改成 hello2', status: 'completed', outcome: 'task-complete', createdAt: 1, updatedAt: 2, finishedAt: 3, notified: true, delivery: 'sent', deliveryState: 'sent-confirmed', attempts: 1 }
  await writeFile(stateFile, JSON.stringify({ nextSeq: 2, tasks: [t1] }))
  const runner = new AsyncTaskRunner({
    getAdminUsers: () => [OWNER], getAccountId: () => 'bot-r18', sendToChat: async () => ['rcpt'], log: () => {}, stateFile,
    settings: { enabled: true, shadowLedger: true }, launchAgent: async () => { throw new Error('should not launch') },
  })
  await runner.start()
  t.after(async () => { await runner.stop().catch(() => {}); await rm(dir, { recursive: true, force: true }) })
  const restored = runner.getShadowEvaluation('T1')
  assert.equal(restored.verdict, 'unverified')
  assert.ok(restored.flags.includes('restored-without-event-history'))

  // A small suite of legitimate normal tasks: every readable, fully covered
  // task should be task-complete; normal conversation should be chat-complete.
  const cases = [
    ['修改 work/a.txt 并保存', 'write', 'work/a.txt'],
    ['创建工作区里的 work/b.md', 'write', 'work/b.md'],
    ['把 work/c.txt 里的 old 换成 new', 'write', 'work/c.txt'],
    ['不要修改 work/d.txt，只读取它并告诉我是否包含 hello', 'read', 'work/d.txt'],
    ['请把 work/e.json 内容改成 {"ok":true}', 'write', 'work/e.json'],
  ]
  let verified = 0
  for (const [prompt, kind, path] of cases) {
    const h = await makeHarness(t, { files: { [path]: 'old hello\n' } })
    const s = await h.startTask(prompt)
    s.emit(turnStart())
    if (kind === 'write') {
      const content = prompt.includes('new') ? 'new' : prompt.includes('{"ok":true}') ? '{"ok":true}' : 'written'
      s.emit(toolCall('c1', 'write', { path }))
      await writeFile(s.fullPath(path), content)
      s.observe({ callId: 'c1', path, version: await statVersion(s.fullPath(path)), actorName: 'write' })
      s.emit(toolResult('c1'))
      s.emit(asst('已保存 ' + path))
    } else {
      s.emit(toolCall('c1', 'read', { path }))
      s.emit(toolResult('c1'))
      s.emit(asst('包含 hello'))
    }
    const ev = await s.finish('completed')
    if (ev.verdict === 'task-complete') verified += 1
    // These legacy mocks have no native edit inputs or read receipt/output.
    const expected = kind === 'read' || prompt.includes('里的 old') ? 'unverified' : 'task-complete'
    assert.equal(ev.verdict, expected, prompt + ' -> ' + ev.reason + ' ' + JSON.stringify(ev.blockers))
  }
  assert.equal(verified, cases.length - 2)
  const chatH = await makeHarness(t)
  const chatS = await chatH.startTask('谢谢你，晚安')
  chatS.emit(turnStart())
  chatS.emit(asst('晚安'))
  const chatEv = await chatS.finish('completed')
  assert.equal(chatEv.verdict, 'chat-complete')
})
