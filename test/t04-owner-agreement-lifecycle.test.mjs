import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  markOwnerTransportEvent, markDirectOwnerInput, markDirectOwnerDispatch,
} from '../overlay/dsh-onebot-qq/lib/qq-agreement-owner-turn.js'
import { createQQChannel, installQQChannel, readQQChannel } from '../shared/qq-bridge-channel.mjs'
import { createQQOwnerAgreementGate } from '../overlay/dsh-dafeiyu-life/lib/qq-owner-agreement-gate.mjs'

// T04 lifecycle regression: the real bridge/tools/turn tracker with a small
// in-memory Host tool registry (same rules as pinned DSH: register returns an
// exact disposer, same-scope duplicate names throw, no update API) and real
// shared-channel owner bridges driven like Life boot/reload.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const overlayLib = path.join(repoRoot, 'overlay/dsh-onebot-qq/lib')
const sharedChannelUrl = pathToFileURL(path.join(repoRoot, 'shared/qq-bridge-channel.mjs')).href
const realSpecs = new Set([
  './tools.js', './xiaoman-qq-authority.js', './qq-agreement-owner-turn.js', './qq-owner-agreement-tool.js',
])

async function loadChatBridge() {
  const urls = ['bridge.js', 'tools.js'].map(name => pathToFileURL(path.join(overlayLib, name)).href)
  const stubs = new Map()
  for (const url of urls) {
    const source = readFileSync(new URL(url), 'utf8')
    for (const [, names, spec] of source.matchAll(/^(?:import|export)\s*\{([^}]+)\}\s*from\s*['"]([^'"]+)['"]/gm)) {
      if (spec.startsWith('node:') || realSpecs.has(spec)) continue
      if (!stubs.has(spec)) stubs.set(spec, new Set())
      for (const name of names.split(',')) {
        const exported = name.trim().split(/\s+as\s+/)[0]
        if (exported) stubs.get(spec).add(exported)
      }
    }
  }
  const expressions = {
    defineTool: 'value => value',
    currentInjectRound: '() => undefined',
    currentTrace: '() => undefined',
    describeError: 'error => String(error?.message ?? error)',
    errorStack: '() => ""',
    TRACE_REASONS: 'new Proxy({}, { get: (_target, key) => String(key) })',
    ASK_USER_TIMEOUT_SECONDS: '300',
    registerAskUserTool: '() => {}',
    createUserMessage: 'input => ({ id: "host-" + (globalThis.__t04HostSeq = (globalThis.__t04HostSeq ?? 0) + 1), role: "user", content: input?.content, source: input?.source })',
    napcatApiRules: '() => ({ legacy: false })',
    napcatToolDescription: '() => "napcat"',
    napcatActionDescription: '() => "action"',
    NAPCAT_API_LIST_ACTION: '"list"',
    napcatApiListing: '() => ({})',
    checkNapcatAction: '() => undefined',
    checkNapcatParamPaths: 'async () => undefined',
  }
  const hook = registerHooks({
    resolve(spec, ctx, next) {
      if (spec.endsWith('shared/qq-bridge-channel.mjs')) {
        return { shortCircuit: true, url: sharedChannelUrl }
      }
      if (!urls.includes(ctx.parentURL) || !stubs.has(spec)) return next(spec, ctx)
      const source = [...stubs.get(spec)].map(name => expressions[name] !== undefined
        ? 'export const ' + name + ' = ' + expressions[name]
        : 'export function ' + name + '() { throw Error("unexpected adapter: ' + name + '") }').join('\n')
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) }
    },
  })
  try { return await Promise.all(urls.map(url => import(url))) }
  finally { hook.deregister() }
}
const [{ ChatBridge }] = await loadChatBridge()

const OWNER = '123456'
const OTHER = '654321'
const BOT = '900001'
const CHAT = 'private:' + OWNER

const specA = {
  name: 'dafeiyu_owner_agreement',
  description: 'A: current-turn owner agreement only',
  parameters: {
    action: { type: 'string', required: true, description: 'A action' },
    expectedRevision: { type: 'number', description: 'A revision' },
  },
}
const specB = {
  name: 'dafeiyu_owner_agreement',
  description: 'B: revised schema after Life reload',
  parameters: {
    action: { type: 'string', required: true, description: 'B action' },
    subject: { type: 'string', description: 'B subject' },
  },
}

function createHost() {
  const scopes = new Map()
  const changes = []
  return {
    changes,
    register(ctx, tool) {
      let scope = scopes.get(ctx)
      if (scope === undefined) { scope = new Map(); scopes.set(ctx, scope) }
      if (scope.has(tool.name)) throw new Error('tool "' + tool.name + '" is already registered in this scope')
      scope.set(tool.name, tool)
      changes.push({ type: 'register', ctx, name: tool.name })
      let active = true
      return () => {
        if (!active) return
        active = false
        if (scope.get(tool.name) === tool) {
          scope.delete(tool.name)
          changes.push({ type: 'dispose', ctx, name: tool.name })
        }
      }
    },
    tool(ctx, name) { return scopes.get(ctx)?.get(name) },
    names(ctx) { return [...(scopes.get(ctx)?.keys() ?? [])] },
  }
}

function createCtx(host, label) {
  const listeners = new Map()
  const guards = []
  const sections = []
  const ctx = {
    label,
    tools: {
      register: tool => host.register(ctx, tool),
      guard: fn => { guards.push(fn); return () => { const i = guards.indexOf(fn); if (i >= 0) guards.splice(i, 1) } },
    },
    systemPrompt: { section: def => { sections.push(def); return () => {} } },
    on(name, fn) {
      const list = listeners.get(name) ?? []
      list.push(fn)
      listeners.set(name, list)
      let active = true
      return () => {
        if (!active) return
        active = false
        const current = listeners.get(name) ?? []
        const i = current.indexOf(fn)
        if (i >= 0) current.splice(i, 1)
      }
    },
  }
  ctx.__emit = (name, payload) => { for (const fn of [...(listeners.get(name) ?? [])]) fn(payload) }
  ctx.__guards = guards
  ctx.__sections = sections
  return ctx
}

function createAgent(host, { sessionId, chatId }) {
  const ctx = createCtx(host, chatId)
  const agent = {
    session: { id: sessionId },
    ctx,
    status: 'idle',
    followups: [],
  }
  agent.followup = message => { agent.followups.push(message); return Promise.resolve() }
  const chat = {
    chatId,
    sessionId,
    agent,
    nickname: '',
    lastActivityAt: 0,
    busy: false,
    pendingTurnRoles: [],
    pendingTurnUserIds: [],
  }
  return { agent, chat, ctx }
}

function createBridge(host, agents, policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER] }) {
  const registry = { chats: new Map(), bySession: new Map() }
  const bridge = Object.assign(Object.create(ChatBridge.prototype), {
    deps: {
      connection: { selfId: BOT, connected: true, accountGeneration: 1 },
      policy,
      config: {
        restrictedMemberPrefix: '',
        permissions: { memberTools: 'none' },
        maxImageBytes: 1, maxVoiceBytes: 1, maxFileBytes: 1,
      },
      log: () => {},
    },
    registry,
    injectRoundByChat: new Map(),
    prompts: { build: () => ({ extra: '', memoryText: '' }) },
    proactiveTiers: new Map(),
    interim: { onNewUserTurn() {} },
    tails: { push() {}, drop() {} },
    prefixTurn: (_chatId, text) => text,
    syncSessionTitle: () => {},
    startTyping: () => {},
    memberToolTier: () => 'admin',
  })
  for (const { chat } of agents) {
    bridge.chats.set(chat.chatId, chat)
    bridge.bySession.set(chat.sessionId, chat.chatId)
  }
  bridge.ensureChat = async chatId => bridge.chats.get(chatId)
  return bridge
}

/** A Life instance simulated through the real frozen shared channel + gate. */
function makeLife({ ownerId = OWNER, spec, tag = 'life' }) {
  const channel = createQQChannel()
  const state = { closed: false, spec }
  const calls = []
  channel.bindOwnerTransport({ ownerId, sendOwnerPrivate: async () => ({ ok: true }) })
  const gate = createQQOwnerAgreementGate({
    isEnabled: () => !state.closed,
    isClosed: () => state.closed,
    getOwnerId: () => channel.getOwnerId(),
    isOwnerChat: chatId => chatId === 'private:' + channel.getOwnerId(),
    apply: (args, turn) => {
      calls.push({ args, turn })
      return { ok: true, tag, revision: calls.length }
    },
  })
  const ownerBridge = {
    getOwnerAgreementTool: () => state.spec,
    applyOwnerAgreement: (args, turn) => gate(args, turn),
    getPromptContext: () => '',
  }
  const detach = channel.attachBridge(ownerBridge)
  const releaseInstall = installQQChannel(channel, globalThis)
  let closed = false
  return {
    channel, calls, state,
    setSpec(next) { state.spec = next },
    close() {
      if (closed) return
      closed = true
      state.closed = true
      // Life release: clear its bridge reference on the shared channel, then
      // uninstall the channel slot (old channel keeps existing but is dead).
      detach()
      releaseInstall()
    },
  }
}

let mid = 100
async function dispatchOwnerMessage(bridge, host, { agent, ctx, request, owner = OWNER, generation = 1, turn = 1 }) {
  agent.status = 'idle'
  const messageId = ++mid
  const event = {
    post_type: 'message', message_type: 'private', user_id: owner, self_id: BOT,
    message_id: messageId, message: [{ type: 'text', data: { text: request } }],
  }
  const binding = { ownerId: owner, botId: BOT, generation, ingressCurrent: () => true }
  assert.equal(markOwnerTransportEvent(event, binding), true)
  const inbound = { chatId: 'private:' + owner, userId: owner, messageId: String(messageId), media: [] }
  assert.equal(markDirectOwnerInput(inbound, event, binding), true)
  const dispatched = { kind: 'private', senderId: owner, messageId: String(messageId) }
  assert.equal(markDirectOwnerDispatch(inbound, dispatched, request), true)
  await bridge.dispatchFollowup('private:' + owner, request, 'admin', 'owner', { message: dispatched })
  const message = agent.followups.at(-1)
  assert.ok(message, 'dispatch must reach the agent')
  ctx.__emit('agent/inbox/inserted', { message })
  ctx.__emit('agent/inbox/claimed', { turn, message })
  agent.status = 'running'
  return message
}

test('T04 Life first: owner Agent registers the exact current schema; group and non-owner scopes never do', () => {
  const life = makeLife({ spec: specA, tag: 'A' })
  assert.equal(readQQChannel(), life.channel)
  const host = createHost()
  const owner = createAgent(host, { sessionId: 's-owner', chatId: CHAT })
  const otherAdmin = createAgent(host, { sessionId: 's-other', chatId: 'private:' + OTHER })
  const group = createAgent(host, { sessionId: 's-group', chatId: 'group:555666' })
  const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER] }
  const bridge = createBridge(host, [owner, otherAdmin, group], policy)
  try {
    bridge.installChannelScope(owner.ctx, CHAT)
    bridge.installChannelScope(otherAdmin.ctx, 'private:' + OTHER)
    bridge.installChannelScope(group.ctx, 'group:555666')
    const tool = host.tool(owner.ctx, 'dafeiyu_owner_agreement')
    assert.ok(tool)
    assert.equal(tool.description, specA.description)
    assert.equal(tool.parameters, specA.parameters, 'schema stays the Life single source')
    assert.equal(host.tool(otherAdmin.ctx, 'dafeiyu_owner_agreement'), undefined)
    assert.equal(host.tool(group.ctx, 'dafeiyu_owner_agreement'), undefined)
    // Another administrator's running session is not the owner chat.
    otherAdmin.agent.status = 'running'
    const wrong = bridge.invokeOwnerAgreement({ action: 'status' }, otherAdmin.agent, life.channel, specA)
    assert.equal(wrong.ok, false)
    assert.equal(life.calls.length, 0)
  }
  finally { life.close() }
})

test('T04 Life after Agent: an existing owner Agent gains the tool on the next dispatch and can execute it', async () => {
  const host = createHost()
  const owner = createAgent(host, { sessionId: 's-owner', chatId: CHAT })
  const bridge = createBridge(host, [owner])
  assert.equal(readQQChannel(), null)
  try {
    bridge.installChannelScope(owner.ctx, CHAT)
    assert.equal(host.tool(owner.ctx, 'dafeiyu_owner_agreement'), undefined)
    // A turn that began before Life existed cannot carry an agreement proof
    // into a later Life generation.
    await dispatchOwnerMessage(bridge, host, { agent: owner.agent, ctx: owner.ctx, request: 'Life 启动前的旧消息', turn: 1 })
    assert.equal(bridge.captureAgreementOwnerTurn(owner.agent), null)
    // Life starts after the QQ Agent already exists.
    const life = makeLife({ spec: specA, tag: 'A' })
    try {
      assert.equal(host.tool(owner.ctx, 'dafeiyu_owner_agreement'), undefined,
        'installing a channel alone does not mutate an idle Agent tool table')
      await dispatchOwnerMessage(bridge, host, { agent: owner.agent, ctx: owner.ctx, request: '帮我留空站台，风声，无配乐', turn: 2 })
      const tool = host.tool(owner.ctx, 'dafeiyu_owner_agreement')
      assert.ok(tool, 'new dispatch must reconcile the tool with the new Life channel')
      assert.equal(tool.description, specA.description)
      assert.equal(tool.parameters, specA.parameters)
      const result = await tool.execute({ action: 'status' }, { agent: owner.agent })
      assert.equal(result.ok, true)
      assert.equal(result.tag, 'A')
      assert.equal(life.calls.length, 1)
    }
    finally { life.close() }
  }
  finally { assert.equal(readQQChannel(), null) }
})

test('T04 Life reload: old tool and old turn proof fail closed; next dispatch mounts the new schema and channel', async () => {
  const host = createHost()
  const owner = createAgent(host, { sessionId: 's-owner', chatId: CHAT })
  const bridge = createBridge(host, [owner])
  const lifeA = makeLife({ spec: specA, tag: 'A' })
  let lifeB
  try {
    bridge.installChannelScope(owner.ctx, CHAT)
    await dispatchOwnerMessage(bridge, host, { agent: owner.agent, ctx: owner.ctx, request: '帮我留空站台，风声，无配乐', turn: 1 })
    const oldTool = host.tool(owner.ctx, 'dafeiyu_owner_agreement')
    assert.ok(oldTool)
    assert.equal(oldTool.parameters, specA.parameters)
    const oldProof = bridge.captureAgreementOwnerTurn(owner.agent)
    assert.ok(oldProof)
    assert.equal(oldProof(), true)
    const taskProof = bridge.captureTrustedAdminTurn(owner.agent)
    assert.ok(taskProof)
    assert.equal(taskProof(), true)
    assert.equal((await oldTool.execute({ action: 'status' }, { agent: owner.agent })).tag, 'A')
    assert.equal(lifeA.calls.length, 1)

    // Life reload: old channel loses its bridge/tool and a new channel+schema boots.
    lifeA.close()
    lifeB = makeLife({ spec: specB, tag: 'B' })
    assert.equal(readQQChannel(), lifeB.channel)
    assert.equal(lifeA.channel.getOwnerAgreementTool(), null)

    // No new message yet: the old registration is still mounted, but must not
    // execute its old description against the new Life.
    assert.equal(host.tool(owner.ctx, 'dafeiyu_owner_agreement'), oldTool)
    assert.equal(oldProof(), false, 'old agreement proof must not survive a Life reload')
    assert.equal(taskProof(), true, 'generic admin task proof stays independent of Life')
    const stale = await oldTool.execute({ action: 'revise', subject: '空站台' }, { agent: owner.agent })
    assert.equal(stale.ok, false)
    assert.equal(stale.reason, 'owner-agreement-context-unavailable')
    assert.equal(lifeB.calls.length, 0)
    assert.equal(lifeA.calls.length, 1)

    // A new owner message is a new turn boundary: it re-reads the live channel
    // and swaps the tool to the new single-source schema.
    const previousDisposals = host.changes.filter(change => change.type === 'dispose').length
    await dispatchOwnerMessage(bridge, host, { agent: owner.agent, ctx: owner.ctx, request: '改成雨声', turn: 2 })
    const newTool = host.tool(owner.ctx, 'dafeiyu_owner_agreement')
    assert.ok(newTool)
    assert.notEqual(newTool, oldTool)
    assert.equal(newTool.description, specB.description)
    assert.equal(newTool.parameters, specB.parameters)
    assert.equal(host.changes.filter(change => change.type === 'dispose').length, previousDisposals + 1)
    assert.equal(host.tool(owner.ctx, 'dafeiyu_owner_agreement'), newTool)
    // The stale tool object still cannot execute after the swap.
    assert.equal((await oldTool.execute({ action: 'status' }, { agent: owner.agent })).ok, false)
    assert.equal(lifeB.calls.length, 0)

    const nextProof = bridge.captureAgreementOwnerTurn(owner.agent)
    assert.ok(nextProof)
    assert.equal(nextProof(), true)
    const result = await newTool.execute({ action: 'revise', subject: '空站台' }, { agent: owner.agent })
    assert.equal(result.ok, true)
    assert.equal(result.tag, 'B')
    assert.equal(lifeB.calls.length, 1)
    assert.equal(lifeA.calls.length, 1)
  }
  finally {
    lifeA.close()
    lifeB?.close()
  }
  assert.equal(readQQChannel(), null)
})

test('T04 mid-turn reload invalidates the current claim; owner-only and revocation checks; task followup unaffected', async () => {
  const host = createHost()
  const owner = createAgent(host, { sessionId: 's-owner', chatId: CHAT })
  const bridge = createBridge(host, [owner])
  const followups = []
  bridge.asyncTasks = { followup: async value => { followups.push(value); return { ok: true } } }
  const lifeA = makeLife({ spec: specA, tag: 'A' })
  let lifeB
  try {
    bridge.installChannelScope(owner.ctx, CHAT)
    await dispatchOwnerMessage(bridge, host, { agent: owner.agent, ctx: owner.ctx, request: '请把T12放在前面', turn: 1 })
    const tool = host.tool(owner.ctx, 'dafeiyu_owner_agreement')
    const proof = bridge.captureAgreementOwnerTurn(owner.agent)
    const taskTool = host.tool(owner.ctx, 'qq_task_followup')
    assert.ok(taskTool)
    assert.equal(proof(), true)

    // Task follow-up works while Life is present (uses the generic admin proof).
    assert.equal((await taskTool.execute({ instruction: '请把T12放在前面' }, { agent: owner.agent })).ok, true)
    assert.equal(followups.length, 1)

    lifeA.close()
    lifeB = makeLife({ spec: specB, tag: 'B' })
    // Same turn's old agreement proof is dead; the generic task proof is not.
    assert.equal(proof(), false)
    assert.equal((await tool.execute({ action: 'status' }, { agent: owner.agent })).ok, false)
    assert.equal((await taskTool.execute({ instruction: '请把T12放在前面' }, { agent: owner.agent })).ok, false)

    // A new turn after reload: agreement proof binds the new channel, and the
    // task follow-up still works without consulting the Life channel.
    const fresh = await dispatchOwnerMessage(bridge, host, { agent: owner.agent, ctx: owner.ctx, request: 'T12 短的放前面', turn: 2 })
    assert.ok(fresh)
    const freshProof = bridge.captureAgreementOwnerTurn(owner.agent)
    assert.equal(freshProof(), true)
    assert.equal((await taskTool.execute({ instruction: 'T12 短的放前面' }, { agent: owner.agent })).ok, true)
    assert.equal(followups.length, 2)
    const newTool = host.tool(owner.ctx, 'dafeiyu_owner_agreement')
    assert.equal(newTool.parameters, specB.parameters)

    // Revocation: removing the owner from adminUsers kills the live proof.
    bridge.deps.policy.adminUsers = []
    assert.equal(freshProof(), false)
    assert.equal((await newTool.execute({ action: 'revoke' }, { agent: owner.agent })).ok, false)
    assert.equal(lifeB.calls.length, 0)

    // Policy change: the configured Life owner no longer matches this chat ->
    // the next reconcile removes the tool registration entirely.
    bridge.deps.policy.adminUsers = [OWNER]
    bridge.deps.policy.lifeOwnerQQ = OTHER
    bridge.syncOwnerAgreementTool(owner.ctx, CHAT)
    assert.equal(host.tool(owner.ctx, 'dafeiyu_owner_agreement'), undefined)
    assert.equal((await newTool.execute({ action: 'status' }, { agent: owner.agent })).ok, false)

    // A Life channel bound to a different owner never gets a mounted tool.
    const lifeWrongOwner = makeLife({ ownerId: OTHER, spec: specA, tag: 'wrong' })
    try {
      bridge.deps.policy.lifeOwnerQQ = OWNER
      bridge.syncOwnerAgreementTool(owner.ctx, CHAT)
      assert.equal(host.tool(owner.ctx, 'dafeiyu_owner_agreement'), undefined)
    }
    finally { lifeWrongOwner.close() }
  }
  finally {
    lifeA.close()
    lifeB?.close()
  }
  assert.equal(readQQChannel(), null)
})

test('T04 resource release: stop and chat removal dispose the exact registration; stop blocks execution', async () => {
  const host = createHost()
  const owner = createAgent(host, { sessionId: 's-owner', chatId: CHAT })
  const bridge = createBridge(host, [owner])
  const life = makeLife({ spec: specA, tag: 'A' })
  try {
    bridge.installChannelScope(owner.ctx, CHAT)
    await dispatchOwnerMessage(bridge, host, { agent: owner.agent, ctx: owner.ctx, request: '帮我留空站台', turn: 1 })
    const tool = host.tool(owner.ctx, 'dafeiyu_owner_agreement')
    assert.ok(tool)
    const proof = bridge.captureAgreementOwnerTurn(owner.agent)
    assert.equal(proof(), true)
    // Simulate chat removal: only this agent's registration is released.
    bridge._disposeOwnerAgreementTool(owner.ctx)
    assert.equal(host.tool(owner.ctx, 'dafeiyu_owner_agreement'), undefined)
    // Reconcile mounts again; stop() releases everything and blocks execution.
    bridge.syncOwnerAgreementTool(owner.ctx, CHAT)
    const second = host.tool(owner.ctx, 'dafeiyu_owner_agreement')
    assert.ok(second)
    bridge.registry = { chats: bridge.chats, bySession: bridge.bySession, stop: async () => {} }
    bridge.deferred = { stopAll: () => {} }
    bridge.tails = { stop: async () => {} }
    bridge.foregroundWaits = new Map()
    bridge.groupFollowup = { clearAll: () => {} }
    bridge.groupTopics = { clearAll: () => {} }
    bridge.visionCallTimes = new Map()
    await bridge.stop()
    assert.equal(host.tool(owner.ctx, 'dafeiyu_owner_agreement'), undefined)
    assert.equal(proof(), false)
    assert.equal((await second.execute({ action: 'status' }, { agent: owner.agent })).ok, false)
    assert.equal(life.calls.length, 0)
  }
  finally { life.close() }
})

test('T04 schema change on the same Life channel fails closed until the next boundary re-registers it', async () => {
  const host = createHost()
  const owner = createAgent(host, { sessionId: 's-owner', chatId: CHAT })
  const bridge = createBridge(host, [owner])
  const life = makeLife({ spec: specA, tag: 'A' })
  try {
    bridge.installChannelScope(owner.ctx, CHAT)
    await dispatchOwnerMessage(bridge, host, { agent: owner.agent, ctx: owner.ctx, request: '帮我留空站台', turn: 1 })
    const oldTool = host.tool(owner.ctx, 'dafeiyu_owner_agreement')
    const oldProof = bridge.captureAgreementOwnerTurn(owner.agent)
    assert.equal(oldTool.parameters, specA.parameters)
    assert.equal(oldProof(), true)
    life.setSpec(specB)
    // The old description must not execute against the changed schema.
    assert.equal(oldProof(), false)
    assert.equal((await oldTool.execute({ action: 'status' }, { agent: owner.agent })).ok, false)
    assert.equal(life.calls.length, 0)
    await dispatchOwnerMessage(bridge, host, { agent: owner.agent, ctx: owner.ctx, request: '改成雨声', turn: 2 })
    const newTool = host.tool(owner.ctx, 'dafeiyu_owner_agreement')
    assert.notEqual(newTool, oldTool)
    assert.equal(newTool.description, specB.description)
    assert.equal(newTool.parameters, specB.parameters)
    const result = await newTool.execute({ action: 'revise', subject: '空站台' }, { agent: owner.agent })
    assert.equal(result.ok, true)
    assert.equal(life.calls.length, 1)
  }
  finally { life.close() }
  assert.equal(readQQChannel(), null)
})

test('T04 missing Life schema after reload unmounts the old tool and fails closed', async () => {
  const host = createHost()
  const owner = createAgent(host, { sessionId: 's-owner', chatId: CHAT })
  const bridge = createBridge(host, [owner])
  const lifeA = makeLife({ spec: specA, tag: 'A' })
  try {
    bridge.installChannelScope(owner.ctx, CHAT)
    await dispatchOwnerMessage(bridge, host, { agent: owner.agent, ctx: owner.ctx, request: '帮我留空站台', turn: 1 })
    const oldTool = host.tool(owner.ctx, 'dafeiyu_owner_agreement')
    assert.ok(oldTool)
    lifeA.close()
    const lifeNoSpec = makeLife({ spec: null, tag: 'none' })
    try {
      await dispatchOwnerMessage(bridge, host, { agent: owner.agent, ctx: owner.ctx, request: '再试一次', turn: 2 })
      assert.equal(host.tool(owner.ctx, 'dafeiyu_owner_agreement'), undefined)
      assert.equal((await oldTool.execute({ action: 'status' }, { agent: owner.agent })).ok, false)
      assert.equal(lifeNoSpec.calls.length, 0)
    }
    finally { lifeNoSpec.close() }
  }
  finally {
    lifeA.close()
  }
  assert.equal(readQQChannel(), null)
})

test('T04 old disposer is idempotent and never deletes a newer registration of the same name', () => {
  const host = createHost()
  const ctx = createCtx(host, 'scope')
  const first = host.register(ctx, { name: 'dafeiyu_owner_agreement' })
  first()
  const secondTool = { name: 'dafeiyu_owner_agreement' }
  host.register(ctx, secondTool)
  first()
  assert.equal(host.tool(ctx, 'dafeiyu_owner_agreement'), secondTool)
})

test('T04 static wiring: every new turn boundary reconciles, and release paths are wired', () => {
  const bridge = readFileSync(path.join(overlayLib, 'bridge.js'), 'utf8')
  assert.match(bridge, /if \(this\._isOwnerLifePrivateChat\(chatId\)\) this\.syncOwnerAgreementTool\(agentCtx, chatId\)/)
  assert.match(bridge, /if \(chatId\.startsWith\('private:'\)\) this\.syncOwnerAgreementTool\(chat\.agent\.ctx, chatId\)/)
  assert.match(bridge, /this\._disposeOwnerAgreementTool\(chat\.agent\?\.ctx\)/)
  assert.match(bridge, /this\._disposeAllOwnerAgreementTools\(\)/)
  assert.match(bridge, /registerOwnerAgreementTool\(agentCtx, this, binding\.channel, binding\.spec\)/)
  // The generic task proof closure must remain free of the Life channel gate.
  const current = bridge.slice(bridge.indexOf('const current = () => isDirectSourceCurrent(source)'), bridge.indexOf('tracker.prepare(source, hostMessage, current'))
  assert.equal(current.includes('_ownerAgreementBinding'), false)
  assert.equal(current.includes('_lifeOwnerBridge'), false)
  const tools = readFileSync(path.join(overlayLib, 'tools.js'), 'utf8')
  assert.match(tools, /invoke: \(args, agent\) => bridge\.invokeOwnerAgreement\(args, agent, channel, current\)/)
  const turn = readFileSync(path.join(overlayLib, 'qq-agreement-owner-turn.js'), 'utf8')
  assert.match(turn, /const current=forTask\?base:\(\)=>base\(\)&&\(typeof record\?\.lifeCurrent!=='function'\|\|currentProof\(record\.lifeCurrent\)\)/)
})
