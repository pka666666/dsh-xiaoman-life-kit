import test from 'node:test'
import assert from 'node:assert/strict'
import { createRuntimeContextV1, validateRuntimeContextV1, transitionRuntimeContextV1 } from '../shared/runtime-context.mjs'

function fixture() {
  return createRuntimeContextV1({
    contextId: 'ctx-1', traceId: 'trace-1',
    actor: { id: '10001', source: 'qq-private' },
    channel: 'qq',
    conversation: { id: 'private:10001', kind: 'private' },
    account: { id: 'bot-01', generation: 3 },
    session: { id: 'session-1', generation: 1 },
    turn: { id: 'turn-1', messageId: 'message-1' },
    task: { id: 'T1', createdAt: 100, deadlineAt: 1000 },
    lifecycle: 'running',
  })
}

test('RuntimeContextV1 is deeply immutable and validates exact identity bindings', () => {
  const context = fixture()
  assert.equal(Object.isFrozen(context), true)
  assert.equal(Object.isFrozen(context.actor), true)
  assert.equal(Object.isFrozen(context.account), true)
  assert.deepEqual(validateRuntimeContextV1(context, {
    channel: 'qq', actorId: '10001', conversationId: 'private:10001',
    accountId: 'bot-01', accountGeneration: 3, sessionId: 'session-1',
    taskId: 'T1', lifecycle: 'running',
  }), { ok: true, reason: 'allow' })
  assert.equal(validateRuntimeContextV1(context, { accountGeneration: 4 }).reason, 'account-generation-changed')
  assert.equal(validateRuntimeContextV1(context, { actorId: '20002' }).reason, 'actor-mismatch')
  assert.equal(validateRuntimeContextV1(context, { sessionId: 'other' }).reason, 'session-mismatch')
})

test('RuntimeContextV1 lifecycle transitions return new immutable snapshots', () => {
  const running = fixture()
  const completed = transitionRuntimeContextV1(running, 'completed')
  assert.equal(running.lifecycle, 'running')
  assert.equal(completed.lifecycle, 'completed')
  assert.notEqual(running, completed)
  assert.equal(Object.isFrozen(completed.task), true)
  assert.throws(() => transitionRuntimeContextV1(completed, 'running'), /invalid runtime context transition/)
})

test('RuntimeContextV1 rejects malformed or ambiguous identities', () => {
  const base = {
    actor: { id: '10001', source: 'qq-private' }, channel: 'qq',
    conversation: { id: 'private:10001', kind: 'private' },
    account: { id: 'bot-01', generation: 0 }, session: { id: 'session-1', generation: 1 },
    task: { id: 'T1', createdAt: 100, deadlineAt: 1000 },
  }
  assert.throws(() => createRuntimeContextV1(base), /invalid runtime account/)
  assert.throws(() => createRuntimeContextV1({ ...base, account: null, actor: { id: '', source: 'qq-private' } }), /invalid runtime actor/)
  assert.throws(() => createRuntimeContextV1({ ...base, account: null, actor: { id: '10001', source: 'bili-owner' } }), /source does not match/)
  assert.throws(() => createRuntimeContextV1({ ...base, account: null, conversation: { id: 'private:20002', kind: 'private' } }), /source does not match/)
  assert.throws(() => createRuntimeContextV1({ ...base, account: null, task: { id: 'T1', createdAt: 1000, deadlineAt: 100 } }), /invalid runtime task/)
})


test('RuntimeContext rejects copied and deserialized authority snapshots', () => {
  const context = fixture()
  for (const forged of [{ ...context }, JSON.parse(JSON.stringify(context)), Object.freeze({ ...context })]) {
    assert.equal(validateRuntimeContextV1(forged).reason, 'unknown-context')
    assert.throws(() => transitionRuntimeContextV1(forged, 'completed'), /invalid runtime context/)
  }
  const next = transitionRuntimeContextV1(context, 'cancelling')
  assert.equal(validateRuntimeContextV1(next).ok, true)
})

test('RuntimeContext validates the exact session generation', () => {
  const context = fixture()
  assert.equal(validateRuntimeContextV1(context, { sessionGeneration: 1 }).ok, true)
  assert.equal(validateRuntimeContextV1(context, { sessionGeneration: 2 }).reason, 'session-generation-changed')
})


test('superseded runtime snapshots cannot authorize or fork lifecycle', () => {
  const running = fixture()
  const cancelling = transitionRuntimeContextV1(running, 'cancelling')
  assert.equal(running.lifecycle, 'running')
  assert.equal(validateRuntimeContextV1(running).ok, false)
  assert.throws(() => transitionRuntimeContextV1(running, 'completed'), /invalid runtime context/)
  const cancelled = transitionRuntimeContextV1(cancelling, 'cancelled')
  assert.equal(validateRuntimeContextV1(cancelling).ok, false)
  assert.equal(validateRuntimeContextV1(cancelled, { lifecycle: 'cancelled' }).ok, true)
})
