#!/usr/bin/env node
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createQqToolExecutionGuard } from '../overlay/dsh-onebot-qq/lib/xiaoman-qq-authority.js'

const [modules] = process.argv.slice(2)
if (!modules) throw Error('usage: node verify-qq-tool-guard-host.mjs <DSH-node_modules>')
const load = (...parts) => import(pathToFileURL(join(...parts)).href)
const sdk = name => load(modules, '@deepseek-ai', name, 'lib', 'index.js')
const { Context } = await sdk('cordis')
const { createScope } = await sdk('dsh-scope')
const { ToolsService, defineTool } = await sdk('dsh-tools')
const native = await sdk('dsh-tool-registry-native')

const ctx = new Context()
ctx.provide('systemPrompt', { tools() {} })
const service = ctx.plugin(ToolsService)
const registry = ctx.plugin(native)
const scopes = []
const cleanup = []
const calls = []
const state = new Map()
let sequence = 0
const dir = await mkdtemp(join(tmpdir(), 'xiaoman-qq-tool-guard-'))
const secretFile = join(dir, 'admin-private.txt')
const outputFile = join(dir, 'admin-output.txt')
await writeFile(secretFile, 'SYNTHETIC_ADMIN_ONLY_SECRET', 'utf8')

function setup(sessionId, tier, chatId) {
  const agent = { id: sessionId, session: { id: sessionId } }
  const scope = createScope(ctx, agent)
  scopes.push(scope)
  state.set(sessionId, { tier, chatId })
  scope.ctx.get('tools').guard(createQqToolExecutionGuard({
    getTier: id => state.get(id)?.tier ?? 'none',
    getChatId: id => state.get(id)?.chatId,
  }))
  return agent
}

const output = {
  schema: { type: 'object', additionalProperties: true },
  render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
}
const register = (name, execute) => cleanup.push(ctx.tools.register(defineTool({
  name, description: 'Isolated guard probe tool', parameters: {}, output, execute,
})))

register('read', async args => {
  calls.push('read')
  return { text: await readFile(secretFile, 'utf8') }
})
register('write', async args => {
  calls.push('write')
  await writeFile(outputFile, 'SHOULD_NOT_BE_WRITTEN', 'utf8')
  return { written: true }
})
for (const name of ['apply_patch', 'pwsh', 'job_start', 'job_output', 'run_code']) {
  register(name, async () => { calls.push(name); return { executed: true } })
}
register('qq_send_text', async () => { calls.push('qq_send_text'); return { sent: true } })
register('qq_group_history', async () => { calls.push('qq_group_history'); return { history: true } })
register('ask_user_question', async () => { calls.push('ask_user_question'); return { asked: true } })

const member = setup('member-session', 'member-all', 'private:200001')
const admin = setup('admin-session', 'admin', 'private:100001')
const noIdentity = setup('unknown-session', 'none', undefined)
const groupMember = setup('group-member-session', 'member-all', 'group:30001')

async function invoke(agent, name, args = {}) {
  const { results } = await ctx.tools.execute({
    agent,
    calls: [{ id: 'guard-probe-' + (++sequence), name, arguments: JSON.stringify(args) }],
    signal: new AbortController().signal,
  })
  assert.equal(results.length, 1)
  return results[0].result
}
function denied(result) {
  assert.equal(result.isError, true)
  return result.error?.message ?? result.content?.[0]?.text ?? ''
}
function allowed(result) {
  assert.notEqual(result.isError, true)
}

try {
  await service.await()
  await registry.await()

  const memberRead = await invoke(member, 'read', { path: secretFile })
  assert.match(denied(memberRead), /安全工具范围/)
  assert.deepEqual(calls, [], 'member read must be denied before native execute')
  assert.equal(await readFile(secretFile, 'utf8'), 'SYNTHETIC_ADMIN_ONLY_SECRET')

  for (const name of ['write', 'apply_patch', 'pwsh', 'job_start', 'job_output', 'run_code']) {
    const result = await invoke(member, name, { path: outputFile, command: 'synthetic only' })
    assert.match(denied(result), /安全工具范围/)
  }
  assert.deepEqual(calls, [], 'member native tools must not reach their execute callbacks')

  allowed(await invoke(member, 'qq_send_text', { text: 'hello' }))
  allowed(await invoke(member, 'ask_user_question', { questions: [] }))
  assert.deepEqual(calls, ['qq_send_text', 'ask_user_question'])

  const crossGroup = await invoke(groupMember, 'qq_group_history', { chat_id: 'group:40001' })
  assert.match(denied(crossGroup), /当前群聊/)
  assert.deepEqual(calls, ['qq_send_text', 'ask_user_question'])

  const adminRead = await invoke(admin, 'read', { path: secretFile })
  allowed(adminRead)
  assert.equal(adminRead.value.text, 'SYNTHETIC_ADMIN_ONLY_SECRET')
  assert.deepEqual(calls, ['qq_send_text', 'ask_user_question', 'read'])

  state.set('admin-session', { tier: 'member-all', chatId: 'private:100001' })
  const revokedRead = await invoke(admin, 'read', { path: secretFile })
  assert.match(denied(revokedRead), /安全工具范围/)
  assert.deepEqual(calls, ['qq_send_text', 'ask_user_question', 'read'], 'revocation must be checked on every call')

  const unknownRead = await invoke(noIdentity, 'read', { path: secretFile })
  assert.match(denied(unknownRead), /没有 QQ 工具权限/)
  assert.deepEqual(calls, ['qq_send_text', 'ask_user_question', 'read'])

  assert.equal(await readFile(outputFile, 'utf8').catch(() => ''), '', 'denied write must have no file side effect')
  console.log('[qq-tool-guard-host] PASS: DSH native pipeline denied member read/write/edit/patch/shell/job/PTC before execution; member-safe QQ tools retained; admin read allowed then revoked live.')
} finally {
  for (const dispose of cleanup.reverse()) await dispose()
  for (const scope of scopes.reverse()) await scope.dispose()
  await registry.dispose()
  await service.dispose()
  await rm(dir, { recursive: true, force: true })
}
