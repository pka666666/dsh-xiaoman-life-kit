import test from 'node:test'
import assert from 'node:assert/strict'
import { TaskGoalShadow } from '../overlay/dsh-onebot-qq/lib/task-goal-shadow.js'

function ledger(prompt) {
  const l = new TaskGoalShadow({ taskId: 'contract' })
  const session = { id: 'session' }
  l.bindInitialInstruction(prompt)
  l.bindAttempt({ sessionId: session.id, handleSessionRef: session })
  let seq = 0
  const emit = (type, data) => l.ingest({ seq: ++seq, type, data })
  const call = (name, args) => emit('tool/call', { callId: 'c', name, arguments: args })
  const observe = (path, name = 'read') => l.recordObservation({ displayPath: path, targetKey: path },
    { kind: 'present', version: '1:2:3:4:5' }, { name, callId: 'c', agent: { session } })
  const result = text => emit('tool/result', { message: { toolCallId: 'c', isError: false, content: [{ type: 'text', text }] } })
  const answer = () => emit('assistant/message', { message: { content: [{ type: 'text', text: 'ok' }] } })
  const finish = () => { l.markTerminal({ status: 'completed' }); return l.evaluate() }
  return { l, emit, call, observe, result, answer, finish }
}
const output = path => '<path>' + path + '</path>\n<type>file</type>\n<content>\n1: hello\n\n(End of file - total 1 lines)\n</content>'

test('R20 native read needs bound resource, host receipt, complete result and subsequent answer', () => {
  for (const mode of ['correct', 'no-observation', 'wrong-observation', 'wrong-output', 'no-answer', 'early-answer', 'partial', 'wrong-tool']) {
    const h = ledger('读取 work/note.txt 并告诉我内容')
    h.call(mode === 'wrong-tool' ? 'job_list' : 'read', { file_path: 'work/note.txt' })
    if (mode !== 'no-observation') h.observe(mode === 'wrong-observation' ? 'work/other.txt' : 'work/note.txt', mode === 'wrong-tool' ? 'job_list' : 'read')
    if (mode === 'early-answer') h.answer()
    const body = output(mode === 'wrong-output' ? 'work/other.txt' : 'work/note.txt')
    h.result(mode === 'partial' ? body.replace('(End of file - total 1 lines)', '(Showing lines 1-1 of 2. Use offset=2 to continue.)') : body)
    if (!['no-answer', 'early-answer'].includes(mode)) h.answer()
    assert.equal(h.finish().verdict, mode === 'correct' ? 'task-complete' : 'unverified', mode)
  }
})

test('R20 owner followup appends distinct resources and revises conflicting resource without deleting other obligations', () => {
  const h = ledger('把 work/a.txt 改成 one，不要删除 work/keep.txt')
  const before = h.l.snapshot().userGoal
  assert.equal(h.l.applyUserFollowup('继续').revisionChanged, false)
  assert.equal(h.l.applyUserFollowup('继续，把 work/b.txt 改成 two').appended, 1)
  assert.deepEqual(h.l.snapshot().userGoal.clauses.map(c => c.path), ['work/a.txt', 'work/b.txt'])
  assert.equal(h.l.applyUserFollowup('接着，把 work/a.txt 改成 three').revisionChanged, true)
  const now = h.l.snapshot().userGoal
  assert.equal(now.revision, before.revision + 1)
  assert.deepEqual(now.clauses.map(c => [c.path, c.content]), [['work/b.txt', 'two'], ['work/a.txt', 'three']])
  assert.ok(now.constraints.some(c => c.path === 'work/keep.txt'))
  h.emit('goal/change', { operation: 'create', goal: { objective: '只读取 work/a.txt' } })
  assert.equal(h.l.snapshot().plan.modelGoalAuthority, 'plan-only')
  assert.deepEqual(h.l.snapshot().userGoal.clauses, now.clauses)
})

test('R20 unqualified disjoint followup is not authority to discard the old task', () => {
  const h = ledger('把 work/a.txt 改成 one')
  assert.equal(h.l.applyUserFollowup('把 work/b.txt 改成 two').clarificationRequired, true)
  assert.equal(h.l.snapshot().userGoal.clauses[0].path, 'work/a.txt')
  assert.equal(h.l.snapshot().userGoal.checkable, false)
})
