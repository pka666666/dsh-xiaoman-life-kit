#!/usr/bin/env node
// T04 real-host acceptance. Loads the installed DSH 0.3.0-rc.5 Cordis runtime
// (SystemPrompt, ToolsService, native tool registry, dsh-scope) and the
// release-patched dsh-onebot-qq package (real bridge/tools/turn tracker),
// then drives the owner agreement tool lifecycle across Life start/reload,
// turn boundaries, revocation and resource release through the real host
// tool pipeline. No network, model call or production profile is touched.
//
// usage: node verify-t04-owner-agreement-host.mjs <patched-onebot-root> <DSH-node_modules>
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { createRequire, registerHooks } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'

const [onebotArg, modulesArg] = process.argv.slice(2)
if (!onebotArg || !modulesArg) throw Error('usage: node verify-t04-owner-agreement-host.mjs <patched-onebot-root> <DSH-node_modules>')
const onebotRoot = resolve(onebotArg)
const modules = resolve(modulesArg)
const repo = resolve(fileURLToPath(new URL('..', import.meta.url)))
const sdk = name => import(pathToFileURL(join(modules, '@deepseek-ai', name, 'lib/index.js')).href)
const require = createRequire(resolve(modules, '../package.json'))
const stub = code => ({ shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) })

const hook = registerHooks({
  resolve(spec, context, next) {
    if (spec === 'ws') return stub("export default class Disabled { constructor(){throw Error('no network')} } export {Disabled as WebSocketServer}")
    if (spec.startsWith('@deepseek-ai/') && context.parentURL?.startsWith(pathToFileURL(onebotRoot).href + '/')) {
      return { shortCircuit: true, url: pathToFileURL(require.resolve(spec)).href }
    }
    if (spec === '@napi-rs/canvas') return stub("export const GlobalFonts = {}; export function createCanvas(){throw Error('no rendering')} export {createCanvas as loadImage}")
    return next(spec, context)
  },
})

const { ChatBridge } = await import(pathToFileURL(join(onebotRoot, 'lib/bridge.js')).href)
const { markOwnerTransportEvent, markDirectOwnerInput, markDirectOwnerDispatch } =
  await import(pathToFileURL(join(onebotRoot, 'lib/qq-agreement-owner-turn.js')).href)
const { createQQChannel, installQQChannel, readQQChannel } =
  await import(pathToFileURL(join(onebotRoot, '../../../../shared/qq-bridge-channel.mjs')).href)
const { createQQOwnerAgreementGate } =
  await import(pathToFileURL(join(repo, 'overlay/dsh-dafeiyu-life/lib/qq-owner-agreement-gate.mjs')).href)
const { ownerAgreementTool, createOwnerAgreementApplication } =
  await import(pathToFileURL(join(repo, 'overlay/dsh-dafeiyu-life/lib/life-agreement-application.mjs')).href)
const { agreementScope, createLifeAgreementKernel } =
  await import(pathToFileURL(join(repo, 'overlay/dsh-dafeiyu-life/lib/life-agreement-kernel.mjs')).href)
const { createPassiveObservationLedger, PASSIVE_OBSERVATION_FILE } =
  await import(pathToFileURL(join(repo, 'overlay/dsh-dafeiyu-life/lib/life-passive-observation-ledger.mjs')).href)
const { createPassiveAgreementRuntime } =
  await import(pathToFileURL(join(repo, 'overlay/dsh-dafeiyu-life/lib/life-passive-agreement-runtime.mjs')).href)
const { buildLivePassiveObservation } =
  await import(pathToFileURL(join(repo, 'overlay/dsh-dafeiyu-life/lib/life-passive-observation-source.mjs')).href)

const { Context } = await sdk('cordis')
const { createScope } = await sdk('dsh-scope')
const ctx = new Context()
const hostFibers = []
for (const name of ['dsh-session-data-persisted', 'dsh-session-store', 'dsh-session-projection', 'dsh-agent',
  'dsh-system-prompt', 'dsh-tools', 'dsh-tool-registry-native']) {
  const mod = await sdk(name)
  const fiber = ctx.plugin(mod.default ?? mod)
  hostFibers.push(fiber)
  await fiber.await()
}

const OWNER = '123456'
const OTHER = '654321'
const BOT = '900001'
const CHAT = 'private:' + OWNER
const OTHER_CHAT = 'private:' + OTHER
const GROUP = 'group:555666'
const NAME = 'dafeiyu_owner_agreement'
let changeEvents = 0
ctx.on('tools/change', () => { changeEvents++ })

const report = []
const pass = (name, detail) => {
  report.push(name)
  console.log('[t04-owner-agreement-host] PASS ' + name + (detail ? ': ' + detail : ''))
}

/** Simulated Life instance built on the real frozen shared channel + real gate. */
function makeLife({ ownerId = OWNER, spec, tag }) {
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
      detach()
      releaseInstall()
    },
  }
}


/** Real Life T04/T05 modules over a disposable data directory, still driven by
 * the real host tool pipeline and real shared QQ channel. No model/network. */
function makeRealLife({ dataDir, spec = ownerAgreementTool }) {
  const channel = createQQChannel()
  const state = { closed: false, spec }
  const binding = { accountTag: 'a'.repeat(16), characterId: 't04-real-host', ownerUid: OWNER, ownerQQ: OWNER,
    generation: 1, policyRevision: 1 }
  const kernel = createLifeAgreementKernel({ dataDir, withLock: fn => fn(), validateDataPath: () => dataDir })
  const ledger = createPassiveObservationLedger({ dataDir, withLock: fn => fn(), validateDataPath: () => dataDir })
  const runtime = createPassiveAgreementRuntime({ kernel, ledger })
  const application = createOwnerAgreementApplication({ kernel, getBinding: () => binding })
  const scope = agreementScope(binding)
  const context = { scope, isCurrent: () => !state.closed }
  channel.bindOwnerTransport({ ownerId: OWNER, sendOwnerPrivate: async () => ({ ok: true }) })
  const gate = createQQOwnerAgreementGate({
    isEnabled: () => !state.closed,
    isClosed: () => state.closed,
    getOwnerId: () => channel.getOwnerId(),
    isOwnerChat: chatId => chatId === 'private:' + channel.getOwnerId(),
    apply: (args, turn) => application(args, turn),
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
    channel, kernel, ledger, runtime, application, context, scope, binding, state,
    close() {
      if (closed) return
      closed = true
      state.closed = true
      detach()
      releaseInstall()
    },
  }
}

let msgSeq = 100
let turnSeq = 0

async function run() {
  await ctx.inject(['tools', 'systemPrompt'], async c => {
    function makeAgent({ sessionId, chatId }) {
      const agent = { id: sessionId, session: { id: sessionId }, status: 'idle', followups: [] }
      const scope = createScope(c, agent)
      agent.ctx = scope.ctx
      agent.scope = scope
      agent.followup = message => { agent.followups.push(message); return Promise.resolve() }
      const chat = {
        chatId, sessionId, agent, nickname: '', lastActivityAt: 0, busy: false,
        pendingTurnRoles: [], pendingTurnUserIds: [],
      }
      return { agent, chat, scope, ctx: scope.ctx }
    }

    function createBridge(agents, policy) {
      const registry = { chats: new Map(), bySession: new Map(), stop: async () => {} }
      const taskFollowups = []
      const bridge = Object.assign(Object.create(ChatBridge.prototype), {
        deps: {
          connection: { selfId: BOT, connected: true, accountGeneration: 1 },
          policy,
          config: {
            restrictedMemberPrefix: '', permissions: { memberTools: 'none' },
            maxImageBytes: 1, maxVoiceBytes: 1, maxFileBytes: 1,
          },
          log: () => {},
        },
        registry,
        injectRoundByChat: new Map(),
        prompts: { build: () => ({ extra: '', memoryText: '' }) },
        proactiveTiers: new Map(),
        interim: { onNewUserTurn() {} },
        tails: { push() {}, drop() {}, stop: async () => {} },
        deferred: { stopAll() {} },
        foregroundWaits: new Map(),
        groupFollowup: { clearAll() {} },
        groupTopics: { clearAll() {} },
        visionCallTimes: new Map(),
        asyncTasks: {
          stop: async () => {},
          followup: async input => { taskFollowups.push(input); return { ok: true, taskId: input.taskId || 'T1' } },
        },
        prefixTurn: (_chatId, text) => text,
        syncSessionTitle: () => {},
        startTyping: () => {},
        memberToolTier: sessionId => (sessionId === 's-owner' || sessionId === 's-other' ? 'admin' : 'none'),
      })
      for (const { chat } of agents) {
        registry.chats.set(chat.chatId, chat)
        registry.bySession.set(chat.sessionId, chat.chatId)
      }
      bridge.ensureChat = async chatId => bridge.chats.get(chatId)
      return { bridge, taskFollowups }
    }

    async function dispatchOwner(bridge, target, { request, owner = OWNER, turn = ++turnSeq } = {}) {
      const { agent, ctx: agentCtx } = target
      agent.status = 'idle'
      const messageId = ++msgSeq
      const event = {
        post_type: 'message', message_type: 'private', user_id: owner, self_id: BOT,
        message_id: messageId, message: [{ type: 'text', data: { text: request } }],
      }
      const binding = { ownerId: owner, botId: BOT, generation: 1, ingressCurrent: () => true }
      assert.equal(markOwnerTransportEvent(event, binding), true)
      const inbound = { chatId: 'private:' + owner, userId: owner, messageId: String(messageId), media: [] }
      assert.equal(markDirectOwnerInput(inbound, event, binding), true)
      const dispatched = { kind: 'private', senderId: owner, messageId: String(messageId) }
      assert.equal(markDirectOwnerDispatch(inbound, dispatched, request), true)
      await bridge.dispatchFollowup('private:' + owner, request, 'admin', 'owner', { message: dispatched })
      const message = agent.followups.at(-1)
      assert.ok(message, 'dispatch must reach the real createUserMessage output')
      agentCtx.emit('agent/inbox/inserted', { message })
      agentCtx.emit('agent/inbox/claimed', { turn, message })
      agent.status = 'running'
      return message
    }

    async function callTool(agent, name, args) {
      const { results } = await ctx.tools.execute({
        agent,
        calls: [{ id: 't04-host-' + (++msgSeq), name, arguments: JSON.stringify(args) }],
        signal: new AbortController().signal,
      })
      assert.equal(results.length, 1)
      return results[0].result
    }
    const hasTool = (agent, name = NAME) => ctx.tools.get(name, agent) !== undefined
    const toolNames = agent => ctx.tools.getAll(agent).map(tool => tool.name)
    const liveTools = agent => toolNames(agent).filter(name => name === NAME)

    // ---- Case 1: Agent before Life, task credential independence, owner-only scopes ----
    {
      const owner = makeAgent({ sessionId: 's-owner', chatId: CHAT })
      const other = makeAgent({ sessionId: 's-other', chatId: OTHER_CHAT })
      const group = makeAgent({ sessionId: 's-group', chatId: GROUP })
      const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER] }
      const { bridge, taskFollowups } = createBridge([owner, other, group], policy)
      let life
      try {
        assert.equal(readQQChannel(), null)
        bridge.installChannelScope(owner.ctx, CHAT)
        bridge.installChannelScope(other.ctx, OTHER_CHAT)
        bridge.installChannelScope(group.ctx, GROUP)
        assert.equal(hasTool(owner.agent), false, 'no agreement tool without a Life channel')
        assert.equal(hasTool(other.agent), false)
        assert.equal(hasTool(group.agent), false)
        assert.ok(hasTool(owner.agent, 'qq_task_followup'), 'admin task tool is registered independently of Life')
        assert.ok(toolNames(owner.agent).includes('qq_send_text'), 'real qq tools registered in the real host scope')

        // Before Life exists: a new owner turn can still use the generic admin task proof.
        const request = '请把当前任务的第二步提前'
        await dispatchOwner(bridge, owner, { request })
        assert.equal(bridge.captureAgreementOwnerTurn(owner.agent), null, 'no passive agreement proof without Life')
        const taskResult = await callTool(owner.agent, 'qq_task_followup', { instruction: request })
        assert.equal(taskResult.isError ?? false, false, JSON.stringify(taskResult))
        assert.equal(taskResult.value.ok, true)
        assert.equal(taskFollowups.length, 1)
        assert.equal(taskFollowups[0].chatId, CHAT)
        assert.equal(taskFollowups[0].userId, OWNER)
        assert.equal(taskFollowups[0].instruction, request)

        // Life starts after the QQ Agent already exists (real schema object).
        life = makeLife({ spec: ownerAgreementTool, tag: 'A' })
        assert.equal(readQQChannel(), life.channel)
        assert.equal(hasTool(owner.agent), false, 'idle agent table is reconciled on the next turn boundary')
        // New owner turn: tool appears in the real host registry with Life's exact schema.
        const request2 = '以后看到站台素材帮我留一下，无配乐'
        await dispatchOwner(bridge, owner, { request: request2, turn: 9 })
        const definition = ctx.tools.get(NAME, owner.agent)
        assert.ok(definition, 'next dispatch registers the agreement tool in the real host scope')
        assert.equal(definition.description, ownerAgreementTool.description)
        // The real host conversion keeps every Life parameter name.
        assert.deepEqual(Object.keys(definition.parameters?.properties ?? {}).sort(),
          Object.keys(ownerAgreementTool.parameters).sort(), 'schema stays the Life single source')
        const proof = bridge.captureAgreementOwnerTurn(owner.agent)
        assert.ok(proof, 'claimed Host turn proof is available')
        assert.equal(proof(), true)
        const result = await callTool(owner.agent, NAME, { action: 'status' })
        assert.equal(result.isError ?? false, false, JSON.stringify(result))
        assert.equal(result.value.ok, true)
        assert.equal(result.value.tag, 'A')
        assert.equal(life.calls.length, 1)

        // Other admin and group scopes never receive the tool; host rejects by UNKNOWN_TOOL.
        assert.equal(hasTool(other.agent), false)
        assert.equal(hasTool(group.agent), false)
        assert.deepEqual(liveTools(other.agent), [])
        assert.deepEqual(liveTools(group.agent), [])
        other.agent.status = 'running'
        const wrongAdmin = await callTool(other.agent, NAME, { action: 'status' })
        assert.equal(wrongAdmin.isError, true)
        assert.equal(life.calls.length, 1, 'rejected scope never reaches Life')
        const wrongGroup = await callTool(group.agent, NAME, { action: 'status' })
        assert.equal(wrongGroup.isError, true)
        assert.equal(life.calls.length, 1)
        pass('agent-before-life', 'next owner dispatch mounts the exact Life schema in the real host; task proof independent; other scopes denied')
      } finally {
        life?.close()
        await bridge.stop()
        await owner.scope.dispose(); await other.scope.dispose(); await group.scope.dispose()
      }
    }
    assert.equal(readQQChannel(), null)

    // ---- Case 2: Life reload with changed schema; old proof/tool fail closed; next turn re-registers ----
    {
      const owner = makeAgent({ sessionId: 's-owner', chatId: CHAT })
      const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER] }
      const { bridge } = createBridge([owner], policy)
      const lifeA = makeLife({ spec: ownerAgreementTool, tag: 'A' })
      const specB = {
        ...ownerAgreementTool,
        description: ownerAgreementTool.description + ' [rev B]',
        parameters: {
          ...ownerAgreementTool.parameters,
          subject: { type: 'string', description: 'B: changed subject description' },
          revisedNote: { type: 'string', description: 'B only note' },
        },
      }
      let lifeB
      try {
        bridge.installChannelScope(owner.ctx, CHAT)
        await dispatchOwner(bridge, owner, { request: '以后看到站台素材帮我留一下', turn: 21 })
        const oldTool = ctx.tools.get(NAME, owner.agent)
        assert.ok(oldTool)
        assert.equal(oldTool.description, ownerAgreementTool.description)
        const oldProof = bridge.captureAgreementOwnerTurn(owner.agent)
        assert.equal(oldProof(), true)
        const beforeChanges = changeEvents
        // Life reloads: old channel dead, new channel with revised schema replaces the slot.
        lifeA.close()
        lifeB = makeLife({ spec: specB, tag: 'B' })
        assert.equal(readQQChannel(), lifeB.channel)
        assert.equal(oldProof(), false, 'old turn proof must not cross a Life reload')
        assert.equal(bridge.captureAgreementOwnerTurn(owner.agent), null)
        // Before the next dispatch the old tool object is still in the host table,
        // but every execution is rejected against the live channel/schema.
        const stale = await callTool(owner.agent, NAME, { action: 'status' })
        assert.equal(stale.isError ?? false, false, JSON.stringify(stale))
        assert.equal(stale.value.ok, false)
        assert.equal(stale.value.reason, 'owner-agreement-context-unavailable')
        assert.equal(lifeB.calls.length, 0, 'stale tool must not apply its old description to new Life')
        // Next turn reconciles: exact old disposer first, then new registration (no duplicate error).
        await dispatchOwner(bridge, owner, { request: '改一下，只看站台，保留风声', turn: 22 })
        const newTool = ctx.tools.get(NAME, owner.agent)
        assert.ok(newTool)
        assert.equal(newTool.description, specB.description)
        assert.ok(newTool.parameters.properties.revisedNote, 'new schema is visible to the next model step')
        assert.deepEqual(Object.keys(newTool.parameters.properties).sort(), Object.keys(specB.parameters).sort())
        assert.deepEqual(liveTools(owner.agent), [NAME])
        assert.ok(changeEvents >= beforeChanges + 2, 'register/dispose emitted tools/change')
        const fresh = await callTool(owner.agent, NAME, { action: 'status' })
        assert.equal(fresh.isError ?? false, false, JSON.stringify(fresh))
        assert.equal(fresh.value.ok, true)
        assert.equal(fresh.value.tag, 'B')
        assert.equal(lifeB.calls.length, 1)
        // Calling the old tool definition directly still fails closed (stale channel/spec snapshot).
        const direct = await oldTool.execute({ action: 'status' }, { agent: owner.agent, signal: new AbortController().signal })
        assert.equal(direct.ok, false)
        assert.equal(lifeB.calls.length, 1)
        pass('life-reload-schema-change', 'old proof dead; stale tool fail-closed with zero Life calls; next turn replaces registration with new schema and succeeds')
      } finally {
        lifeA.close(); lifeB?.close()
        await bridge.stop()
        await owner.scope.dispose()
      }
    }
    assert.equal(readQQChannel(), null)

    // ---- Case 3: mid-turn Life reload with identical schema but new channel instance ----
    {
      const owner = makeAgent({ sessionId: 's-owner', chatId: CHAT })
      const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER] }
      const { bridge } = createBridge([owner], policy)
      const lifeB = makeLife({ spec: ownerAgreementTool, tag: 'B' })
      let lifeC
      try {
        bridge.installChannelScope(owner.ctx, CHAT)
        await dispatchOwner(bridge, owner, { request: '以后看到站台素材帮我留一下', turn: 31 })
        const proofB = bridge.captureAgreementOwnerTurn(owner.agent)
        assert.equal(proofB(), true)
        assert.equal((await callTool(owner.agent, NAME, { action: 'status' })).value.tag, 'B')
        // Reload in the middle of the running turn; same schema object, new channel object.
        lifeB.close()
        lifeC = makeLife({ spec: ownerAgreementTool, tag: 'C' })
        assert.equal(proofB(), false, 'mid-turn reload kills the active proof')
        const stale = await callTool(owner.agent, NAME, { action: 'status' })
        assert.equal(stale.isError ?? false, false, JSON.stringify(stale))
        assert.equal(stale.value.ok, false)
        assert.equal(lifeC.calls.length, 0)
        // Next turn re-mounts because the channel identity changed even though the schema did not.
        await dispatchOwner(bridge, owner, { request: '继续', turn: 32 })
        assert.deepEqual(liveTools(owner.agent), [NAME])
        const fresh = await callTool(owner.agent, NAME, { action: 'status' })
        assert.equal(fresh.isError ?? false, false, JSON.stringify(fresh))
        assert.equal(fresh.value.ok, true)
        assert.equal(fresh.value.tag, 'C')
        assert.equal(lifeC.calls.length, 1)
        pass('mid-turn-reload', 'active proof dies immediately; stale call makes zero Life calls; next turn mounts the new channel even with unchanged schema')
      } finally {
        lifeB.close(); lifeC?.close()
        await bridge.stop()
        await owner.scope.dispose()
      }
    }
    assert.equal(readQQChannel(), null)

    // ---- Case 4: revocation (admin list), foreign-owner Life channel, missing schema ----
    {
      const owner = makeAgent({ sessionId: 's-owner', chatId: CHAT })
      const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER] }
      const { bridge } = createBridge([owner], policy)
      const life = makeLife({ spec: ownerAgreementTool, tag: 'R' })
      try {
        bridge.installChannelScope(owner.ctx, CHAT)
        await dispatchOwner(bridge, owner, { request: '以后看到站台素材帮我留一下', turn: 41 })
        const proof = bridge.captureAgreementOwnerTurn(owner.agent)
        assert.equal(proof(), true)
        assert.equal((await callTool(owner.agent, NAME, { action: 'status' })).value.ok, true)
        // Revocation takes effect on the next call; no new turn needed.
        policy.adminUsers = []
        assert.equal(proof(), false)
        const revoked = await callTool(owner.agent, NAME, { action: 'status' })
        assert.equal(revoked.isError ?? false, false, JSON.stringify(revoked))
        assert.equal(revoked.value.ok, false)
        assert.equal(life.calls.length, 1, 'revoked call must not reach Life')
        bridge.syncOwnerAgreementTool(owner.ctx, CHAT)
        assert.equal(hasTool(owner.agent), false, 'reconcile removes the registration after revocation')
        // Restore; a Life channel owned by another account never mounts on the owner scope.
        policy.adminUsers = [OWNER]
        life.close()
        const foreign = makeLife({ ownerId: OTHER, spec: ownerAgreementTool, tag: 'F' })
        try {
          bridge.syncOwnerAgreementTool(owner.ctx, CHAT)
          assert.equal(hasTool(owner.agent), false)
          await dispatchOwner(bridge, owner, { request: '以后看到站台素材帮我留一下', turn: 42 })
          assert.equal(hasTool(owner.agent), false, 'foreign-owner channel must not mount the tool')
          assert.equal(bridge.captureAgreementOwnerTurn(owner.agent), null)
          const denied = await callTool(owner.agent, NAME, { action: 'status' })
          assert.equal(denied.isError, true)
          assert.equal(foreign.calls.length, 0)
        } finally { foreign.close() }
        // Correct owner channel but the Life side exposes no schema: unmount and fail closed.
        const noSchema = makeLife({ spec: null, tag: 'N' })
        try {
          bridge.syncOwnerAgreementTool(owner.ctx, CHAT)
          assert.equal(hasTool(owner.agent), false)
          await dispatchOwner(bridge, owner, { request: '再看一下状态', turn: 43 })
          assert.equal(hasTool(owner.agent), false)
          assert.equal(bridge.captureAgreementOwnerTurn(owner.agent), null)
          const none = await callTool(owner.agent, NAME, { action: 'status' })
          assert.equal(none.isError, true)
          assert.equal(noSchema.calls.length, 0)
        } finally { noSchema.close() }
        pass('revocation-foreign-missing-schema', 'admin revocation fails closed immediately and unmounts; foreign-owner and schema-less Life never mount')
      } finally {
        life.close()
        await bridge.stop()
        await owner.scope.dispose()
      }
    }
    assert.equal(readQQChannel(), null)

    // ---- Case 5: resource release through real scope disposal and bridge.stop() ----
    {
      const owner = makeAgent({ sessionId: 's-owner', chatId: CHAT })
      const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER] }
      const { bridge } = createBridge([owner], policy)
      const life = makeLife({ spec: ownerAgreementTool, tag: 'S' })
      try {
        bridge.installChannelScope(owner.ctx, CHAT)
        await dispatchOwner(bridge, owner, { request: '以后看到站台素材帮我留一下', turn: 51 })
        const proof = bridge.captureAgreementOwnerTurn(owner.agent)
        assert.equal(proof(), true)
        assert.equal(hasTool(owner.agent), true)
        // Real host scope disposal removes the registration owned by that scope.
        await owner.scope.dispose()
        assert.equal((() => { try { return hasTool(owner.agent) } catch { return false } })(), false)
        assert.equal((() => { try { return liveTools(owner.agent).length } catch { return 0 } })(), 0)
        const afterDispose = await ctx.tools.execute({
          agent: owner.agent,
          calls: [{ id: 't04-host-after-dispose', name: NAME, arguments: '{"action":"status"}' }],
          signal: new AbortController().signal,
        })
        assert.equal(afterDispose.results[0].result.isError, true)
        assert.equal(life.calls.length, 0)
        assert.equal(proof(), false, 'disposed scope invalidates the proof closure')
        // bridge.stop() after the scope is gone must stay safe and idempotent.
        await bridge.stop()
        bridge._disposeAllOwnerAgreementTools()
        assert.equal(life.calls.length, 0)
        pass('scope-dispose-release', 'real scope dispose removes the tool and proof; host returns UNKNOWN_TOOL; bridge stop is idempotent')
      } finally {
        life.close()
        await bridge.stop()
        try { await owner.scope.dispose() } catch { /* already disposed */ }
      }
    }
    assert.equal(readQQChannel(), null)

    // ---- Case 6: bridge.stop() with a live scope releases the exact registration ----
    {
      const owner = makeAgent({ sessionId: 's-owner', chatId: CHAT })
      const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER] }
      const { bridge } = createBridge([owner], policy)
      const life = makeLife({ spec: ownerAgreementTool, tag: 'T' })
      try {
        bridge.installChannelScope(owner.ctx, CHAT)
        await dispatchOwner(bridge, owner, { request: '以后看到站台素材帮我留一下', turn: 61 })
        assert.equal(hasTool(owner.agent), true)
        const before = changeEvents
        await bridge.stop()
        assert.ok(changeEvents > before, 'disposing emits tools/change')
        assert.equal(hasTool(owner.agent), false, 'stop releases the host registration while the scope is alive')
        const stopped = await callTool(owner.agent, NAME, { action: 'status' })
        assert.equal(stopped.isError, true)
        // Later reconcile on the stopped bridge must not re-register.
        bridge.syncOwnerAgreementTool(owner.ctx, CHAT)
        assert.equal(hasTool(owner.agent), false)
        assert.equal(life.calls.length, 0)
        pass('stop-release', 'bridge.stop releases the live host registration; no post-stop registration; zero Life calls')
      } finally {
        life.close()
        try { await bridge.stop() } catch { /* already stopped */ }
        await owner.scope.dispose()
      }
    }

    // ---- Case 7: real T04 kernel/application + real T05 port through the real host pipeline ----
    {
      const dataDir = mkdtempSync(join(tmpdir(), 'xiaoman-t04-realkernel-'))
      const owner = makeAgent({ sessionId: 's-owner', chatId: CHAT })
      const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER] }
      const { bridge } = createBridge([owner], policy)
      let life = makeRealLife({ dataDir })
      try {
        bridge.installChannelScope(owner.ctx, CHAT)
        const acceptRequest = '以后看到空站台风声无配乐的素材帮我留一个，今晚别推视频'
        await dispatchOwner(bridge, owner, { request: acceptRequest, turn: 71 })
        assert.equal((await callTool(owner.agent, NAME, { action: 'status' })).value.agreement, null)
        const accepted = await callTool(owner.agent, NAME, { action: 'accept', expectedRevision: 0,
          subject: '空站台', sound: '风声', music: 'exclude', quietChange: 'pause-tonight', evidence: acceptRequest })
        assert.equal(accepted.value.ok, true, JSON.stringify(accepted.value))
        assert.equal(accepted.value.revision, 1)
        assert.equal(accepted.value.status, 'active')
        const file = join(dataDir, 'owner-agreements.json')
        assert.equal(existsSync(file), true)
        if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600)
        const status1 = await callTool(owner.agent, NAME, { action: 'status' })
        assert.equal(status1.value.agreement.subject, '空站台')
        assert.equal(status1.value.agreement.sound, '风声')
        assert.equal(status1.value.agreement.excludeMusic, true)
        assert.equal(status1.value.agreement.revision, 1)
        // T05: verified live observation (fixture artifacts, same trusted shape)
        // is admitted against the real current kernel and stored locally.
        const bvid = 'BV1xx411c7mD'
        const proof = { ok: true, bvid, depth: 'standard', frameCount: 3, source: 'decoded-public-video',
          firstAtMs: 0, lastAtMs: 2000, cid: 'c'.repeat(64) }
        const build = (sounds, musicPresent, evidenceId) => buildLivePassiveObservation({
          scope: life.scope, result: { ok: true, bvid }, proof,
          evidence: { visual: { subjects: ['空站台'] }, acoustic: { basis: 'verified-acoustic', evidenceId, bvid,
            analyzer: 'local-acoustic-v1', sounds, musicPresent, observedAt: Date.now() } } })
        const wind = build(['风声'], false, 'acoustic-wind')
        assert.equal(wind.ok, true)
        const retained1 = life.runtime.observe(life.context, wind.observation)
        assert.equal(retained1.ok, true, JSON.stringify(retained1))
        assert.equal(retained1.retained, true)
        assert.equal('maySend' in retained1, false)
        const id = accepted.value.id
        assert.equal(life.kernel.currentCandidates(life.context, { agreementId: id, revision: 1 }).candidates.length, 1)
        assert.equal(existsSync(join(dataDir, PASSIVE_OBSERVATION_FILE)), true)
        // QQ revise invalidates the previous candidate and old labels cannot match.
        const reviseRequest = '改成雨声，其他照旧'
        await dispatchOwner(bridge, owner, { request: reviseRequest, turn: 72 })
        const revised = await callTool(owner.agent, NAME, { action: 'revise', expectedRevision: 1,
          sound: '雨声', evidence: '改成雨声' })
        assert.equal(revised.value.ok, true, JSON.stringify(revised.value))
        assert.equal(revised.value.revision, 2)
        assert.equal(life.kernel.currentCandidates(life.context, { agreementId: id, revision: 1 }).ok, false)
        assert.deepEqual(life.kernel.currentCandidates(life.context, { agreementId: id, revision: 2 }).candidates, [])
        assert.equal(life.runtime.observe(life.context, wind.observation).reason, 'observation-no-match')
        const rain = build(['雨声'], false, 'acoustic-rain')
        assert.equal(life.runtime.observe(life.context, rain.observation).retained, true)
        assert.equal(life.kernel.currentCandidates(life.context, { agreementId: id, revision: 2 }).candidates.length, 1)
        // Cross-restart retention through the real host tool pipeline.
        life.close()
        life = makeRealLife({ dataDir })
        await dispatchOwner(bridge, owner, { request: '现在约定是什么', turn: 73 })
        const reopened = await callTool(owner.agent, NAME, { action: 'status' })
        assert.equal(reopened.value.ok, true, JSON.stringify(reopened.value))
        assert.equal(reopened.value.agreement.revision, 2)
        assert.equal(reopened.value.agreement.sound, '雨声')
        assert.equal(life.kernel.currentCandidates(life.context, { agreementId: id, revision: 2 }).candidates.length, 1)
        // Main Session and QQ use the same application, kernel, scope and file.
        const mainTurn = request => {
          const turn = () => true
          return Object.assign(turn, { mode: 'life', channel: 'main', messageId: 'main-' + request, request, ownerId: OWNER })
        }
        const mainRevise = life.application({ action: 'revise', expectedRevision: 2, sound: '风声',
          evidence: '改成风声' }, mainTurn('改成风声'))
        assert.equal(mainRevise.ok, true, JSON.stringify(mainRevise))
        assert.equal(mainRevise.revision, 3)
        await dispatchOwner(bridge, owner, { request: '再确认一下', turn: 74 })
        const crossChannel = await callTool(owner.agent, NAME, { action: 'status' })
        assert.equal(crossChannel.value.agreement.revision, 3)
        assert.equal(crossChannel.value.agreement.sound, '风声')
        assert.equal(life.kernel.currentCandidates(life.context, { agreementId: id, revision: 2 }).ok, false)
        // Revoke from the main channel is immediate for the QQ tool and kills
        // old candidate references; the old observation cannot revive them.
        const mainRevoke = life.application({ action: 'revoke', expectedRevision: 3, evidence: '不用留了' },
          mainTurn('不用留了'))
        assert.equal(mainRevoke.ok, true, JSON.stringify(mainRevoke))
        assert.equal(mainRevoke.status, 'revoked')
        await dispatchOwner(bridge, owner, { request: '还在吗', turn: 75 })
        const revokedStatus = await callTool(owner.agent, NAME, { action: 'status' })
        assert.equal(revokedStatus.value.agreement.status, 'revoked')
        assert.equal(revokedStatus.value.agreement.revision, 4)
        assert.equal(life.kernel.currentCandidates(life.context, { agreementId: id, revision: 3 }).ok, false)
        assert.deepEqual(life.runtime.observe(life.context, rain.observation),
          { ok: true, retained: false, reason: 'no-active-agreement' })
        // Cross-restart after revocation cannot resurrect the agreement.
        life.close()
        life = makeRealLife({ dataDir })
        await dispatchOwner(bridge, owner, { request: '最后确认', turn: 76 })
        const finalStatus = await callTool(owner.agent, NAME, { action: 'status' })
        assert.equal(finalStatus.value.agreement.status, 'revoked')
        assert.equal(finalStatus.value.agreement.revision, 4)
        assert.equal(readQQChannel(), life.channel)
        pass('real-kernel-lifecycle', 'real tools -> real gate/application/kernel: status/accept/revise/revoke, quiet, cross-restart, candidate invalidation, main+QQ one kernel')
      } finally {
        life.close()
        await bridge.stop()
        await owner.scope.dispose()
        rmSync(dataDir, { recursive: true, force: true })
      }
    }
    assert.equal(readQQChannel(), null)
  })
}

try {
  await run()
  console.log('[t04-owner-agreement-host] PASS all ' + report.length + ' real-host cases: ' + report.join(', '))
} finally {
  for (const fiber of hostFibers.reverse()) {
    try { await fiber.dispose() } catch { /* best-effort */ }
  }
  hook.deregister()
}
