#!/usr/bin/env node
import { createRuntimeContextV1, validateRuntimeContextV1 } from '../shared/runtime-context.mjs'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const [onebot, modules] = process.argv.slice(2)
if (!onebot || !modules) throw Error('usage: node verify-task-guard-host.mjs <onebot-root> <DSH-node_modules>')
const load = (...parts) => import(pathToFileURL(join(...parts)).href)
const sdk = name => load(modules, '@deepseek-ai', name, 'lib', 'index.js')
const { Context } = await sdk('cordis')
const { createScope } = await sdk('dsh-scope')
const { ToolsService, defineTool } = await sdk('dsh-tools')
const native = await sdk('dsh-tool-registry-native')
const { createTaskRuntimeGuard } = await load(onebot, 'lib', 'task-profile.js')

const ctx = new Context()
ctx.provide('systemPrompt', { tools() {} })
const service = ctx.plugin(ToolsService)
const registry = ctx.plugin(native)
const scopes = []
const executed = []
const cleanup = []
let admins = ['10001', '20002']
const connection = { selfId: 'bot-01', socket: { id: 'probe-socket-1' }, accountGeneration: 1 }
let sequence = 0
function setup(ownerId) {
  const sessionId = 'onebot-task-' + ownerId
  const agent = { id: sessionId, session: { id: sessionId } }
  const scope = createScope(ctx, agent)
  scopes.push(scope)
  const createdAt = Date.now()
  const task = { id: 'job-' + ownerId, ownerId, chatId: 'private:' + ownerId,
    status: 'running', cancelRequested: false, createdAt, timeoutAt: createdAt + 60_000 }
  const runtimeContext = createRuntimeContextV1({
    actor: { id: ownerId, source: 'qq-private' }, channel: 'qq',
    conversation: { id: task.chatId, kind: 'private' },
    account: { id: connection.selfId, generation: connection.accountGeneration },
    session: { id: sessionId, generation: 1 }, turn: null,
    task: { id: task.id, createdAt, deadlineAt: task.timeoutAt }, lifecycle: 'running',
  })
  scope.ctx.get('tools').guard(createTaskRuntimeGuard({
    task, sessionId, expectedBotId: connection.selfId, expectedConnection: connection.socket,
    runtimeContext, validateRuntimeContext: validateRuntimeContextV1,
    expectedAccountGeneration: connection.accountGeneration,
    getCurrentAccountGeneration: () => connection.accountGeneration,
    getCurrentConnection: () => connection.socket,
    getCurrentBotId: () => connection.selfId,
    getAdminUsers: () => admins, isStopping: () => false,
  }))
  return agent
}
const dispatch = agent => ctx.tools.execute({
  agent, calls: [{ id: 'probe-' + ++sequence, name: 'probe_noop', arguments: '{}' }],
  signal: new AbortController().signal,
})
try {
  await service.await()
  await registry.await()
  cleanup.push(ctx.tools.register(defineTool({
    name: 'probe_noop', description: 'Offline test only', parameters: {},
    output: { schema: { type: 'object', additionalProperties: true },
      render: () => [{ type: 'text', text: 'probe-ok' }] },
    execute(args, exec) { executed.push(exec.agent.id); return { ok: true } },
  })))
  const a = setup('10001'), b = setup('20002')
  async function check(agent, allowed) {
    const before = executed.length
    const { results } = await dispatch(agent)
    assert.equal(results.length, 1)
    const { result } = results[0]
    assert.equal(result.isError, !allowed)
    if (allowed) assert.equal(result.value.ok, true)
    else assert.match(result.error.message, /管理员权限/)
    assert.deepEqual(executed.slice(before), allowed ? [agent.id] : [])
  }
  await check(a, true)
  await check(b, true)
  // Change policy inside the actual DSH pipeline, after the call was submitted.
  let revoke = true
  cleanup.push(ctx.on('tools/pre-execute', (exec, next) => {
    if (revoke && exec.agent === a) {
      admins = ['20002']
      revoke = false
    }
    return next()
  }))
  await check(a, false)
  assert.equal(revoke, false)
  await check(b, true)
  await check(a, false)
  admins = ['10001']
  await check(b, false)
  await check(a, true)
  assert.deepEqual(executed, [a.id, b.id, b.id, a.id])
} finally {
  for (const dispose of cleanup.reverse()) await dispose()
  for (const scope of scopes.reverse()) await scope.dispose()
  await registry.dispose()
  await service.dispose()
}
console.log('[task-guard-host] DSH native pipeline verified 7 calls, 4 executions, 3 denied')
