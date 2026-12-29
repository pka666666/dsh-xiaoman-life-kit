import { randomUUID } from 'node:crypto'

const CHANNELS = new Set(['qq', 'bili', 'web', 'host'])
const ACTOR_SOURCES = new Set(['qq-private', 'qq-group', 'bili-owner', 'web-user', 'host-system'])
const LIFECYCLES = new Set(['created', 'queued', 'starting', 'running', 'cancelling', 'completed', 'failed', 'cancelled'])
const TRANSITIONS = Object.freeze({
  created: new Set(['queued', 'starting', 'running', 'failed', 'cancelled']),
  queued: new Set(['starting', 'running', 'failed', 'cancelled']),
  starting: new Set(['running', 'cancelling', 'failed', 'cancelled']),
  running: new Set(['cancelling', 'completed', 'failed', 'cancelled']),
  cancelling: new Set(['failed', 'cancelled']),
  completed: new Set(),
  failed: new Set(),
  cancelled: new Set(),
})

const nonEmpty = value => typeof value === 'string' && value.trim() !== ''
const finiteTime = value => Number.isSafeInteger(value) && value >= 0
const freeze = value => Object.freeze(value)
// Only snapshots issued by this runtime instance can carry live authority.
const issuedContexts = new WeakSet()

function copyAndFreeze(context) {
  const snapshot = freeze({
    version: 1,
    contextId: context.contextId,
    traceId: context.traceId,
    actor: freeze({ id: context.actor.id, source: context.actor.source }),
    channel: context.channel,
    conversation: freeze({ id: context.conversation.id, kind: context.conversation.kind }),
    account: context.account === null ? null : freeze({ id: context.account.id, generation: context.account.generation }),
    session: freeze({ id: context.session.id, generation: context.session.generation }),
    turn: context.turn === null ? null : freeze({ id: context.turn.id, ...(context.turn.messageId ? { messageId: context.turn.messageId } : {}) }),
    task: context.task === null ? null : freeze({
      id: context.task.id, createdAt: context.task.createdAt, deadlineAt: context.task.deadlineAt,
    }),
    lifecycle: context.lifecycle,
  })
  issuedContexts.add(snapshot)
  return snapshot
}

/**
 * Construct a trusted RuntimeContextV1. Callers must be host/bridge code, never
 * model output, prompt parsing or arbitrary user arguments.
 */
export function createRuntimeContextV1(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('runtime context input must be an object')
  const actor = input.actor
  const conversation = input.conversation
  const account = input.account
  const session = input.session
  const turn = input.turn ?? null
  const task = input.task ?? null
  if (!actor || !nonEmpty(actor.id) || !ACTOR_SOURCES.has(actor.source)) throw new TypeError('invalid runtime actor')
  if (!CHANNELS.has(input.channel)) throw new TypeError('invalid runtime channel')
  if (!conversation || !nonEmpty(conversation.id) || !['private', 'group', 'session', 'system'].includes(conversation.kind)) throw new TypeError('invalid runtime conversation')
  if (account !== null && (!account || !nonEmpty(account.id) || !Number.isSafeInteger(account.generation) || account.generation < 1)) throw new TypeError('invalid runtime account')
  if (!session || !nonEmpty(session.id) || !Number.isSafeInteger(session.generation) || session.generation < 1) throw new TypeError('invalid runtime session')
  if (turn !== null && (!turn || !nonEmpty(turn.id) || (turn.messageId !== undefined && !nonEmpty(turn.messageId)))) throw new TypeError('invalid runtime turn')
  if (task !== null && (!task || !nonEmpty(task.id) || !finiteTime(task.createdAt) || !finiteTime(task.deadlineAt) || task.deadlineAt <= task.createdAt)) throw new TypeError('invalid runtime task')
  const sourceChannel = { 'qq-private': 'qq', 'qq-group': 'qq', 'bili-owner': 'bili', 'web-user': 'web', 'host-system': 'host' }
  if (sourceChannel[actor.source] !== input.channel || (actor.source === 'qq-private' && (conversation.kind !== 'private' || conversation.id !== 'private:' + actor.id)) || (actor.source === 'qq-group' && (conversation.kind !== 'group' || !/^group:\d+$/.test(conversation.id)))) throw new TypeError('runtime actor source does not match channel/conversation')
  const lifecycle = input.lifecycle ?? 'created'
  if (!LIFECYCLES.has(lifecycle)) throw new TypeError('invalid runtime lifecycle')
  const context = {
    version: 1,
    contextId: nonEmpty(input.contextId) ? input.contextId : randomUUID(),
    traceId: nonEmpty(input.traceId) ? input.traceId : randomUUID(),
    actor, channel: input.channel, conversation, account, session, turn, task, lifecycle,
  }
  if (!nonEmpty(context.contextId) || !nonEmpty(context.traceId)) throw new TypeError('invalid runtime correlation identity')
  return copyAndFreeze(context)
}

/** Validate a context without mutating it or consulting model/user-controlled data. */
export function validateRuntimeContextV1(context, expected = {}) {
  if (!context || typeof context !== 'object' || context.version !== 1 || !issuedContexts.has(context) ||
      !nonEmpty(context.contextId) || !nonEmpty(context.traceId) ||
      !context.actor || !nonEmpty(context.actor.id) || !ACTOR_SOURCES.has(context.actor.source) ||
      !CHANNELS.has(context.channel) || !context.conversation || !nonEmpty(context.conversation.id) ||
      !['private', 'group', 'session', 'system'].includes(context.conversation.kind) ||
      !context.session || !nonEmpty(context.session.id) || !Number.isSafeInteger(context.session.generation) ||
      context.session.generation < 1 || !LIFECYCLES.has(context.lifecycle)) {
    return { ok: false, reason: 'unknown-context' }
  }
  if (context.account !== null && (!context.account || !nonEmpty(context.account.id) ||
      !Number.isSafeInteger(context.account.generation) || context.account.generation < 1)) return { ok: false, reason: 'invalid-account' }
  const sourceChannel = { 'qq-private': 'qq', 'qq-group': 'qq', 'bili-owner': 'bili', 'web-user': 'web', 'host-system': 'host' }
  if (sourceChannel[context.actor.source] !== context.channel || (context.actor.source === 'qq-private' && (context.conversation.kind !== 'private' || context.conversation.id !== 'private:' + context.actor.id)) || (context.actor.source === 'qq-group' && (context.conversation.kind !== 'group' || !/^group:\d+$/.test(context.conversation.id)))) return { ok: false, reason: 'source-channel-mismatch' }
  if (context.turn !== null && (!context.turn || !nonEmpty(context.turn.id) || (context.turn.messageId !== undefined && !nonEmpty(context.turn.messageId)))) return { ok: false, reason: 'invalid-turn' }
  if (context.task !== null && (!context.task || !nonEmpty(context.task.id) || !finiteTime(context.task.createdAt) || !finiteTime(context.task.deadlineAt) || context.task.deadlineAt <= context.task.createdAt)) return { ok: false, reason: 'invalid-task' }
  if (expected.channel !== undefined && context.channel !== expected.channel) return { ok: false, reason: 'channel-mismatch' }
  if (expected.actorId !== undefined && context.actor.id !== String(expected.actorId)) return { ok: false, reason: 'actor-mismatch' }
  if (expected.conversationId !== undefined && context.conversation.id !== String(expected.conversationId)) return { ok: false, reason: 'conversation-mismatch' }
  if (expected.sessionId !== undefined && context.session.id !== String(expected.sessionId)) return { ok: false, reason: 'session-mismatch' }
  if (expected.sessionGeneration !== undefined && context.session.generation !== expected.sessionGeneration) return { ok: false, reason: 'session-generation-changed' }
  if (expected.accountId !== undefined && context.account?.id !== String(expected.accountId)) return { ok: false, reason: 'account-mismatch' }
  if (expected.accountGeneration !== undefined && context.account?.generation !== expected.accountGeneration) return { ok: false, reason: 'account-generation-changed' }
  if (expected.taskId !== undefined && context.task?.id !== String(expected.taskId)) return { ok: false, reason: 'task-mismatch' }
  if (expected.lifecycle !== undefined && context.lifecycle !== expected.lifecycle) return { ok: false, reason: 'lifecycle-mismatch' }
  return { ok: true, reason: 'allow' }
}

/** Return a new immutable context for a legal lifecycle transition. */
export function transitionRuntimeContextV1(context, nextLifecycle) {
  const valid = validateRuntimeContextV1(context)
  if (!valid.ok) throw new TypeError('cannot transition invalid runtime context: ' + valid.reason)
  if (!LIFECYCLES.has(nextLifecycle) || !TRANSITIONS[context.lifecycle].has(nextLifecycle)) {
    throw new Error('invalid runtime context transition: ' + context.lifecycle + ' -> ' + nextLifecycle)
  }
  const next = copyAndFreeze({ ...context, lifecycle: nextLifecycle })
  // Superseded snapshots remain readable for diagnostics, but cannot authorize
  // dispatch or fork the lifecycle into a second terminal outcome.
  issuedContexts.delete(context)
  return next
}
