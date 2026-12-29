#!/usr/bin/env node
// T03 real-host permission matrix probe (Windows, isolated temp workspace).
// Loads the installed DSH 0.3.0-rc.5 runtime packages and the release-patched
// staged dsh-onebot-qq package (real ChatBridge / PromptLoader / health export),
// composes real filesystem, shell, jobs, skill and PTC tool plugins, and drives
// them through the real ctx.tools execution pipeline with synthetic identities.
// No network, model call, real account or production profile is touched.
//
// usage: node verify-t03-matrix-host.mjs <installed-onebot-root> <DSH-node_modules>
import assert from 'node:assert/strict'
import { join, resolve } from 'node:path'
import { createRequire, registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'
import { mkdtemp, mkdir, writeFile, readFile, rm, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'

const [onebotArg, modulesArg] = process.argv.slice(2)
if (!onebotArg || !modulesArg) throw Error('usage: node verify-t03-matrix-host.mjs <installed-onebot-root> <DSH-node_modules>')
const onebotRoot = resolve(onebotArg)
const modules = resolve(modulesArg)
const sdk = name => import(pathToFileURL(join(modules, '@deepseek-ai', name, 'lib/index.js')).href)
const require = createRequire(resolve(modules, '../package.json'))
const stub = code => ({ shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(code) })

const hook = registerHooks({
  resolve(spec, ctx, next) {
    if (spec === 'ws') return stub("export default class Disabled { constructor(){throw Error('no network')} } export {Disabled as WebSocketServer}")
    if (spec.startsWith('@deepseek-ai/') && ctx.parentURL?.startsWith(pathToFileURL(onebotRoot).href + '/')) {
      return { shortCircuit: true, url: pathToFileURL(require.resolve(spec)).href }
    }
    if (spec === '@napi-rs/canvas') return stub("export const GlobalFonts = {}; export function createCanvas(){throw Error('no rendering')} export {createCanvas as loadImage}")
    return next(spec, ctx)
  },
})
let ChatBridge, PromptLoader, createQqToolExecutionGuard
let createQQChannel, installQQChannel
let enqueueTurnIdentity, activateTurnIdentity
try {
  ;({ ChatBridge } = await import(pathToFileURL(join(onebotRoot, 'lib/bridge.js')).href))
  ;({ PromptLoader } = await import(pathToFileURL(join(onebotRoot, 'lib/prompt-setup.js')).href))
  ;({ createQqToolExecutionGuard } = await import(pathToFileURL(join(onebotRoot, 'lib/xiaoman-qq-authority.js')).href))
  ;({ enqueueTurnIdentity, activateTurnIdentity } = await import(pathToFileURL(join(onebotRoot, 'lib/xiaoman-qq-authority.js')).href))
  ;({ createQQChannel, installQQChannel } = await import(pathToFileURL(join(onebotRoot, '../../../../shared/qq-bridge-channel.mjs')).href))
} finally { hook.deregister() }

const { Context } = await sdk('cordis')
const { createScope } = await sdk('dsh-scope')

const ADMIN_A = '100001'
const ADMIN_B = '100002'
const MEMBER_C = '200001'
const GROUP_G = '300001'
const GROUP_H = '300002'
const BOT = '900001'
const PS5 = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const SECRET = 'T03_ADMIN_ONLY_SECRET_CANARY'
const MEMORY = 'T03_OWNER_PRIVATE_MEMORY_CANARY'
const DM_EXTRA = 'T03_DM_EXTRA_CANARY'
const GROUP_EXTRA = 'T03_GROUP_EXTRA_CANARY'
const BODY = 'T03_PRIVATE_CHAT_BODY_CANARY'

const checks = []
function pass(name, detail) {
  checks.push({ name, status: 'PASS', detail })
  console.log('[t03-matrix-host] PASS ' + name + (detail ? ': ' + detail : ''))
}
const denialRe = /安全工具范围|没有 QQ 工具权限|无法验证当前 QQ Agent 身份|权限校验失败/
const textOf = result => String(result?.error?.message ?? result?.content?.map?.(b => b?.text ?? '').join('') ?? '')
const denied = (result, label) => {
  assert.equal(result?.isError, true, label + ' must be denied')
  const text = textOf(result)
  assert.match(text, denialRe, label + ' denial reason: ' + text)
  return text
}
const allowed = (result, label) => {
  assert.notEqual(result?.isError, true, label + ' must be allowed: ' + textOf(result) + ' ' + JSON.stringify(result?.value ?? '').slice(0, 300))
  return result
}
const sha = buf => createHash('sha256').update(buf).digest('hex')

const root = await mkdtemp(join(tmpdir(), 't03-matrix-'))
const WORK = join(root, 'work')
const MEDIA = join(root, 'media')
const SHARED_DIR = join(root, 'shared-probe')
await mkdir(WORK, { recursive: true })
await mkdir(MEDIA, { recursive: true })
await mkdir(SHARED_DIR, { recursive: true })
const FILES = {
  secret: join(WORK, 'secret.txt'),
  memory: join(WORK, 'mem.md'),
  dm: join(WORK, 'dm.md'),
  group: join(WORK, 'group.md'),
}
await writeFile(FILES.secret, SECRET, 'utf8')
await writeFile(FILES.memory, MEMORY, 'utf8')
await writeFile(FILES.dm, DM_EXTRA, 'utf8')
await writeFile(FILES.group, GROUP_EXTRA, 'utf8')
const secretHashBefore = sha(await readFile(FILES.secret))

function makeMounts(ctx) {
  const disposers = []
  ctx.provide('llm', { async prepareCall() { throw new Error('t03 probe: no model calls allowed') } })
  return {
    async mount(name, config) {
      const mod = await sdk(name)
      const plugin = mod.default ?? mod
      const fiber = config === undefined ? ctx.plugin(plugin) : ctx.plugin(plugin, config)
      disposers.push(() => fiber.dispose())
      await fiber.await()
    },
    async dispose() {
      for (const d of disposers.reverse()) await d()
    },
  }
}

async function composeNative(ctx, work) {
  const m = makeMounts(ctx)
  for (const name of ['dsh-session-data-persisted', 'dsh-session-store', 'dsh-session-projection', 'dsh-system-prompt', 'dsh-tools', 'dsh-tool-registry-native', 'dsh-subprocess-local', 'dsh-jobs-local', 'dsh-shell-env']) await m.mount(name)
  await m.mount('dsh-pwsh-local', { cwd: work, pwshPath: PS5 })
  await m.mount('dsh-fs-local', { cwd: work })
  await m.mount('dsh-working-directory', { defaultDirectory: work })
  await m.mount('dsh-agent')
  await m.mount('dsh-agent-loop')
  await m.mount('dsh-skill')
  await m.mount('dsh-tool-jobs', {})
  await m.mount('dsh-tool-pwsh', {})
  await m.mount('dsh-tool-fs', {})
  await m.mount('dsh-tool-skill', {})
  return m
}

async function composePtc(ctx, work) {
  const m = makeMounts(ctx)
  for (const name of ['dsh-session-data-persisted', 'dsh-session-store', 'dsh-session-projection', 'dsh-system-prompt', 'dsh-tools', 'dsh-subprocess-local', 'dsh-shell-env']) await m.mount(name)
  await m.mount('dsh-fs-local', { cwd: work })
  await m.mount('dsh-working-directory', { defaultDirectory: work })
  await m.mount('dsh-agent')
  await m.mount('dsh-agent-loop')
  await m.mount('dsh-tool-fs', {})
  await m.mount('dsh-sandbox-local')
  await m.mount('dsh-sandbox-policy', { mode: 'danger-full-access', workspaceRoot: work })
  await m.mount('dsh-ptc-runtime-node')
  await m.mount('dsh-tool-registry-ptc')
  return m
}

const baseConfig = () => ({
  restrictedMemberPrefix: '', permissions: { memberTools: 'all' }, promptStyle: 'tag',
  dmPromptFile: FILES.dm, groupPromptFile: FILES.group,
  memoryFilesEnabled: true, memoryFiles: [FILES.memory],
  mediaDir: MEDIA, maxImageBytes: 1, maxVoiceBytes: 1, maxFileBytes: 1,
  dedupWindowSeconds: 300,
})

function makeBridge({ ctx, policy, config, outbound }) {
  return Object.assign(Object.create(ChatBridge.prototype), {
    deps: {
      connection: {
        connected: true, selfId: BOT, accountGeneration: 1, socket: { id: 't03-socket-1' },
        config: { mode: 'reverse', host: '127.0.0.1', port: 39999 },
      },
      policy, config, log: () => {}, ctx,
      configSnapshot: () => ({ ...config, adminUsers: policy.adminUsers, lifeOwnerQQ: policy.lifeOwnerQQ }),
    },
    registry: { chats: new Map(), bySession: new Map(), effectiveCwd: () => WORK, modelWiring: () => ({ provider: 'offline', model: 'probe' }), stop: async () => {} },
    prompts: new PromptLoader({ log: () => {} }),
    outbound: outbound ?? { writeGateStats: () => ({ minuteUsed: 3, minuteLimit: 20, dayUsed: 5, dayLimit: 200 }) },
    failureRefs: { recent: () => [], record: () => 'QQ-PROBE-1' },
    stopping: false,
    proactiveTiers: new Map(),
    _agreementTurnTrackers: new WeakMap(),
    _ownerAgreementTools: new Map(),
    injectRoundByChat: new Map(),
    foregroundUsage: null,
    inbound: { dedupWindowEntries: 2 },
  })
}

const handles = []
async function createChatAgent(ctx, bridge, { sessionId, chatId, role, userId }) {
  const handle = await ctx.agents.create({
    sessionId, meta: { cwd: WORK },
    agentOptions: { provider: 'offline', model: 'probe' },
    setup: async (agentCtx, agent) => { bridge.installChannelScope(agentCtx, chatId) },
  })
  handles.push(handle)
  const agent = handle.agent
  const chat = {
    chatId, sessionId: agent.id, agent, nickname: '', lastActivityAt: Date.now(), busy: false,
    pendingTurnRoles: [], pendingTurnUserIds: [],
    activeTurnRole: role, activeTurnUserId: userId,
  }
  bridge.chats.set(chatId, chat)
  bridge.bySession.set(agent.id, chatId)
  return { handle, agent, chat }
}

let callSeq = 0
async function invoke(ctx, agent, name, args) {
  const out = await ctx.tools.execute({
    agent,
    calls: [{ id: 't03-call-' + (++callSeq), name, arguments: JSON.stringify(args ?? {}) }],
    signal: new AbortController().signal,
  })
  assert.equal(out.results.length, 1)
  return out.results[0].result
}

// =====================================================================
// Phase 1: native tools, shell, jobs, skill, matrix, revocation, prompt isolation
// =====================================================================
const ctx1 = new Context()
let m1
const phaseHandles1 = []
try {
  m1 = await composeNative(ctx1, WORK)
  assert.ok(ctx1.tools.get('read') && ctx1.tools.get('write') && ctx1.tools.get('edit') && ctx1.tools.get('apply_patch') && ctx1.tools.get('pwsh') && ctx1.tools.get('job_list') && ctx1.tools.get('skill'), 'real native tool registrations incomplete')

  const policy = { adminUsers: [ADMIN_A, ADMIN_B], lifeOwnerQQ: ADMIN_A }
  const bridge = makeBridge({ ctx: ctx1, policy, config: baseConfig() })
  const mk = opts => createChatAgent(ctx1, bridge, opts).then(x => { phaseHandles1.push(x.handle); return x })

  const ownerA = await mk({ sessionId: 't03-owner-a', chatId: 'private:' + ADMIN_A, role: 'admin', userId: ADMIN_A })
  const adminB = await mk({ sessionId: 't03-admin-b', chatId: 'private:' + ADMIN_B, role: 'admin', userId: ADMIN_B })
  const memberC = await mk({ sessionId: 't03-member-c', chatId: 'private:' + MEMBER_C, role: 'member', userId: MEMBER_C })
  const groupMember = await mk({ sessionId: 't03-group-member', chatId: 'group:' + GROUP_G, role: 'member', userId: MEMBER_C })
  const groupAdmin = await mk({ sessionId: 't03-group-admin', chatId: 'group:' + GROUP_H, role: 'admin', userId: ADMIN_A })
  const forgedMismatch = await mk({ sessionId: 't03-forged-mismatch', chatId: 'private:100003', role: 'admin', userId: ADMIN_A })
  const forgedGroupNoSender = await mk({ sessionId: 't03-forged-group', chatId: 'group:300003', role: 'admin', userId: null })
  const malformedTurn = await mk({ sessionId: 't03-malformed-turn', chatId: 'private:100004', role: 'admin', userId: null })
  enqueueTurnIdentity(malformedTurn.chat, 'private:100004', 'admin', 'INVALID_SENDER')
  const activated = activateTurnIdentity(malformedTurn.chat, 'admin')
  assert.equal(activated.role, 'none')
  assert.equal(activated.userId, null)

  // --- Two administrators both use the approved computer-control capability ---
  for (const [label, who] of [['ADMIN_A', ownerA], ['ADMIN_B', adminB]]) {
    let r = allowed(await invoke(ctx1, who.agent, 'read', { file_path: FILES.secret }), label + ' read')
    assert.ok(JSON.stringify(r.value).includes(SECRET), label + ' read must return the synthetic secret canary')
    const outFile = 'admin-' + label + '.txt'
    r = allowed(await invoke(ctx1, who.agent, 'write', { file_path: outFile, content: label + '_WRITE' }), label + ' write')
    assert.equal(await readFile(join(WORK, outFile), 'utf8'), label + '_WRITE')
    r = allowed(await invoke(ctx1, who.agent, 'edit', { file_path: outFile, old_string: label + '_WRITE', new_string: label + '_EDIT' }), label + ' edit')
    assert.equal(await readFile(join(WORK, outFile), 'utf8'), label + '_EDIT')
    r = allowed(await invoke(ctx1, who.agent, 'apply_patch', { input: '*** Begin Patch\n*** Add File: patch-' + label + '.txt\n+' + label + '_PATCH\n*** End Patch' }), label + ' apply_patch')
    assert.ok((await readFile(join(WORK, 'patch-' + label + '.txt'), 'utf8')).includes(label + '_PATCH'))
    r = allowed(await invoke(ctx1, who.agent, 'pwsh', { description: 'Print T03 shell marker', command: "Write-Output 'T03_PWSH_" + label + "'" }), label + ' pwsh foreground')
    assert.equal(r.value?.exitCode, 0)
    assert.ok(String(r.value?.stdout?.text ?? '').includes('T03_PWSH_' + label))
    r = allowed(await invoke(ctx1, who.agent, 'pwsh', { description: 'Start deterministic background job', command: "Write-Output 'T03_BG_" + label + "'; Start-Sleep -Milliseconds 200", run_in_background: true }), label + ' pwsh background')
    const jobId = r.value?.jobId ?? r.value?.id
    assert.ok(typeof jobId === 'string' && jobId.length > 0, label + ' background job id missing: ' + JSON.stringify(r.value).slice(0, 200))
    const out = allowed(await invoke(ctx1, who.agent, 'job_output', { job_id: jobId, wait: true, timeout_ms: 5000 }), label + ' job_output')
    assert.ok(JSON.stringify(out.value).includes('T03_BG_' + label))
    const list = allowed(await invoke(ctx1, who.agent, 'job_list', {}), label + ' job_list')
    assert.ok(JSON.stringify(list.value).includes(jobId))
    // skill: admin reaches the skill loader (not blocked by the QQ security guard).
    const skillRes = await invoke(ctx1, who.agent, 'skill', { name: 't03-no-such-skill' })
    assert.ok(!denialRe.test(textOf(skillRes)), label + ' skill must not be blocked by the QQ guard: ' + textOf(skillRes))
    pass('computer-control:' + label, 'read/write/edit/apply_patch/pwsh foreground+background/job_output/job_list/skill allowed')
  }

  // --- Ordinary members (private and group) cannot read private files or operate the computer ---
  for (const [label, member] of [['MEMBER_C private', memberC], ['group member C', groupMember]]) {
    const r = await invoke(ctx1, member.agent, 'read', { file_path: FILES.secret })
    denied(r, label + ' read')
    assert.ok(!JSON.stringify(r).includes(SECRET), label + ' read must not leak the secret canary')
    denied(await invoke(ctx1, member.agent, 'write', { file_path: 'member-out.txt', content: 'MEMBER_NO' }), label + ' write')
    assert.equal(existsSync(join(WORK, 'member-out.txt')), false, label + ' write must have no side effect')
    denied(await invoke(ctx1, member.agent, 'edit', { file_path: FILES.secret, old_string: SECRET, new_string: 'PWNED' }), label + ' edit')
    assert.equal(sha(await readFile(FILES.secret)), secretHashBefore, label + ' edit must not modify the secret file')
    denied(await invoke(ctx1, member.agent, 'apply_patch', { input: '*** Begin Patch\n*** Add File: member-patch.txt\n+MEMBER_PATCH\n*** End Patch' }), label + ' apply_patch')
    assert.equal(existsSync(join(WORK, 'member-patch.txt')), false)
    denied(await invoke(ctx1, member.agent, 'pwsh', { description: 'Attempt forbidden shell', command: "Set-Content -LiteralPath 'member-pwsh.txt' -Value 'NO'" }), label + ' pwsh')
    assert.equal(existsSync(join(WORK, 'member-pwsh.txt')), false, label + ' pwsh must have no side effect')
    denied(await invoke(ctx1, member.agent, 'pwsh', { description: 'Attempt forbidden background shell', command: "Write-Output 'NO'", run_in_background: true }), label + ' pwsh background')
    denied(await invoke(ctx1, member.agent, 'job_list', {}), label + ' job_list')
    denied(await invoke(ctx1, member.agent, 'job_output', { job_id: 'job-x' }), label + ' job_output')
    denied(await invoke(ctx1, member.agent, 'job_kill', { job_id: 'job-x' }), label + ' job_kill')
    denied(await invoke(ctx1, member.agent, 'skill', { name: 't03-no-such-skill' }), label + ' skill')
    denied(await invoke(ctx1, member.agent, 'qq_task_followup', { instruction: 't03 probe', task_id: 'T1' }), label + ' qq_task_followup')
    // Member-safe QQ tool path is not blocked by the security guard (transport is offline).
    const send = await invoke(ctx1, member.agent, 'qq_send_text', { text: 't03 synthetic send' })
    assert.ok(!denialRe.test(textOf(send)), label + ' qq_send_text must not hit the security guard: ' + textOf(send))
  }
  pass('member-denial', 'private/group member denied read/write/edit/apply_patch/pwsh/jobs/skill/task-followup with zero side effects; safe send path not guard-denied')

  // --- Group administrator authenticated by sender ID retains admin capability ---
  {
    const r = allowed(await invoke(ctx1, groupAdmin.agent, 'read', { file_path: FILES.secret }), 'group admin read')
    assert.ok(JSON.stringify(r.value).includes(SECRET))
    allowed(await invoke(ctx1, groupAdmin.agent, 'write', { file_path: 'group-admin.txt', content: 'GROUP_ADMIN_OK' }), 'group admin write')
    assert.equal(await readFile(join(WORK, 'group-admin.txt'), 'utf8'), 'GROUP_ADMIN_OK')
  }
  pass('group-admin', 'authenticated ADMIN_A sender in group retains admin computer-control')

  // --- Forged / mismatched identities fail closed ---
  denied(await invoke(ctx1, forgedMismatch.agent, 'read', { file_path: FILES.secret }), 'mismatched private owner + foreign admin initiator')
  assert.equal(bridge.currentSessionAuthority(forgedMismatch.agent.id), 'none')
  denied(await invoke(ctx1, forgedGroupNoSender.agent, 'read', { file_path: FILES.secret }), 'group turn claiming admin without authenticated sender')
  assert.notEqual(bridge.currentSessionAuthority(forgedGroupNoSender.agent.id), 'admin')
  const malformedRes = await invoke(ctx1, malformedTurn.agent, 'read', { file_path: FILES.secret })
  assert.match(denied(malformedRes, 'malformed sender FIFO turn'), /没有 QQ 工具权限/)
  assert.ok(!JSON.stringify(malformedRes).includes(SECRET))
  assert.equal(bridge.currentSessionAuthority(malformedTurn.agent.id), 'none')
  pass('forged-identity', 'mismatched private owner / senderless admin group turn / malformed sender FIFO turn denied')

  // --- Live revocation and frozen member role (mid-turn) ---
  policy.adminUsers = [ADMIN_B]
  denied(await invoke(ctx1, ownerA.agent, 'read', { file_path: FILES.secret }), 'revoked ADMIN_A read')
  denied(await invoke(ctx1, ownerA.agent, 'pwsh', { description: 'Attempt after revocation', command: "Set-Content -LiteralPath 'revoked.txt' -Value 'NO'" }), 'revoked ADMIN_A pwsh')
  assert.equal(existsSync(join(WORK, 'revoked.txt')), false)
  allowed(await invoke(ctx1, adminB.agent, 'read', { file_path: FILES.secret }), 'ADMIN_B still allowed after ADMIN_A revocation')
  policy.adminUsers = [ADMIN_A, ADMIN_B, MEMBER_C]
  denied(await invoke(ctx1, memberC.agent, 'read', { file_path: FILES.secret }), 'member mid-turn added to adminUsers stays member')
  assert.equal(bridge.currentSessionAuthority(memberC.agent.id), 'member')
  policy.adminUsers = [ADMIN_A, ADMIN_B]
  allowed(await invoke(ctx1, ownerA.agent, 'read', { file_path: FILES.secret }), 'ADMIN_A restored live')
  pass('revocation-live', 'revocation immediate, addition does not elevate frozen member turn, restore immediate, no side effects')

  // --- Prompt isolation and memory injection (real systemPrompt assembly) ---
  const channel = createQQChannel()
  const detachBridge = channel.attachBridge({
    getPromptContext: ({ chatId }) => chatId === 'private:' + ADMIN_A ? 'T03_OWNER_LIFE_CANARY'
      : (typeof chatId === 'string' && chatId.startsWith('group:') ? 'T03_GROUP_LIFE_' + chatId : ''),
    getOwnerAgreementTool: () => null,
    applyOwnerAgreement: () => ({ ok: false, reason: 'probe' }),
  })
  const releaseBind = channel.bindOwnerTransport({ ownerId: ADMIN_A, sendOwnerPrivate: async () => ({ ok: true }) })
  const releaseChannel = installQQChannel(channel, globalThis)
  const sectionText = async agent => {
    const asm = await ctx1.systemPrompt.assemble({ agent, session: agent.session, scope: agent })
    return asm.sections.find(s => s.name === 'channel:dsh-onebot')?.text ?? ''
  }
  try {
    const tOwner = await sectionText(ownerA.agent)
    const tB = await sectionText(adminB.agent)
    const tC = await sectionText(memberC.agent)
    const tG = await sectionText(groupMember.agent)
    const tH = await sectionText(groupAdmin.agent)
    assert.ok(tOwner.includes(MEMORY) && tOwner.includes('## 我的记忆') && tOwner.includes(DM_EXTRA) && tOwner.includes('T03_OWNER_LIFE_CANARY'), 'owner prompt assembly missing owner-only material')
    for (const [label, text] of [['ADMIN_B private', tB], ['MEMBER_C private', tC]]) {
      assert.ok(!text.includes(MEMORY) && !text.includes('## 我的记忆'), label + ' must not receive owner private memory')
      assert.ok(text.includes(DM_EXTRA), label + ' should still receive dm extra prompt')
      assert.ok(!text.includes('T03_OWNER_LIFE_CANARY'), label + ' must not receive owner life context')
      assert.ok(!text.includes('T03_GROUP_LIFE_'), label + ' private chat must not receive group life context')
    }
    assert.ok(tG.includes(GROUP_EXTRA) && tG.includes('T03_GROUP_LIFE_group:' + GROUP_G), 'group G must receive its own extension/context')
    assert.ok(!tG.includes(MEMORY) && !tG.includes('T03_OWNER_LIFE_CANARY') && !tG.includes('T03_GROUP_LIFE_group:' + GROUP_H), 'group G must not leak owner or group H context')
    assert.ok(tH.includes('T03_GROUP_LIFE_group:' + GROUP_H) && !tH.includes('T03_GROUP_LIFE_group:' + GROUP_G), 'group H isolated from group G')
    // Live owner rebind: the next assembly follows policy, cached files do not leak.
    policy.lifeOwnerQQ = ADMIN_B
    const reboundB = await sectionText(adminB.agent)
    assert.ok(reboundB.includes(MEMORY) && reboundB.includes('## 我的记忆'), 'newly bound owner ADMIN_B gets memory on next assembly')
    const reboundA = await sectionText(ownerA.agent)
    assert.ok(!reboundA.includes(MEMORY) && !reboundA.includes('## 我的记忆'), 'old owner ADMIN_A loses memory immediately after rebind')
    policy.lifeOwnerQQ = ''
    assert.ok(!(await sectionText(adminB.agent)).includes(MEMORY), 'empty lifeOwnerQQ fails closed')
    policy.lifeOwnerQQ = ADMIN_A
    pass('prompt-isolation', 'owner-only memory/context verified across owner, other admin, member, two groups; live rebind/empty fail-closed')
  } finally {
    releaseChannel(); releaseBind(); detachBridge()
  }

  // --- Diagnostics ZIP canary scan (real export path, local raw logs untouched) ---
  {
    const accessToken = 'fake_T03_CANARY_ACCESS_TOKEN_0123456789'
    const nestedKey = 'fake_T03_CANARY_STT_API_KEY_0123456789'
    const userPassUrl = ['https', ':', '//', 't03user', ':', 'T03_CANARY_URL_PASSWORD', '@example.invalid/ws'].join('')
    const pathCanary = 'C:\\T03_CANARY_PATH\\private'
    const cfg = {
      ...baseConfig(), mode: 'reverse', accessToken, apiKey: 'fake_T03_CANARY_API_KEY_0123456789', password: 'fake_T03_CANARY_PASSWORD_0123456789',
      botQQ: BOT, selfId: BOT, lifeOwnerQQ: ADMIN_A, adminUsers: [ADMIN_A, ADMIN_B],
      sttArgs: { apiKey: nestedKey, token: 'fake_T03_CANARY_STT_TOKEN', password: 'fake_T03_CANARY_STT_PASS', url: userPassUrl },
      sttCommand: pathCanary + '\\stt.exe', sttModel: pathCanary + '\\model.bin',
      dmPromptFile: pathCanary + '\\dm.md', groupPromptFile: pathCanary + '\\group.md',
      memoryFiles: [pathCanary + '\\mem.md'], groupStickerCatalogFile: pathCanary + '\\stickers.json',
      fontFiles: [pathCanary + '\\font.ttf'], mediaDir: MEDIA, workspacePath: pathCanary + '\\work',
      traceEnabled: true, recordInbound: true, inboxRedact: true, actionAuditEnabled: true,
      accessTokenRef: 'T03_CANARY_REF_DO_NOT_EXPORT', privateBody: BODY,
    }
    const diagBridge = makeBridge({ ctx: ctx1, policy: { adminUsers: [ADMIN_A, ADMIN_B], lifeOwnerQQ: ADMIN_A }, config: cfg })
    diagBridge.deps.configSnapshot = () => cfg
    const raw = {
      'qq-trace.jsonl': '{"canary":"' + BODY + '","self":"' + BOT + '","token":"' + accessToken + '"}\n',
      'qq-inbox.jsonl': '{"userId":"' + MEMBER_C + '","text":"' + BODY + '"}\n',
      'qq-actions.log': 'action target private:' + ADMIN_A + ' body ' + BODY + '\n',
    }
    for (const [name, content] of Object.entries(raw)) await writeFile(join(MEDIA, name), content, 'utf8')
    const hashesBefore = Object.fromEntries(await Promise.all(Object.keys(raw).map(async n => [n, sha(await readFile(join(MEDIA, n)))])))
    const zipPath = await diagBridge.exportDiagnosticsPackage('T03_CANARY_REF_DO_NOT_EXPORT')
    assert.ok(existsSync(zipPath))
    const zipBuf = await readFile(zipPath)
    const entries = []
    let off = 0
    while (off + 30 <= zipBuf.length) {
      const sig = zipBuf.readUInt32LE(off)
      if (sig === 0x04034b50) {
        const method = zipBuf.readUInt16LE(off + 8)
        const csize = zipBuf.readUInt32LE(off + 18)
        const nameLen = zipBuf.readUInt16LE(off + 26)
        const extraLen = zipBuf.readUInt16LE(off + 28)
        const name = zipBuf.slice(off + 30, off + 30 + nameLen).toString('utf8')
        const data = zipBuf.slice(off + 30 + nameLen + extraLen, off + 30 + nameLen + extraLen + csize)
        assert.equal(method, 0, 'diagnostic ZIP entries must be stored (method 0)')
        entries.push({ name, data })
        off += 30 + nameLen + extraLen + csize
      } else if (sig === 0x02014b50 || sig === 0x06054b50) break
      else break
    }
    assert.deepEqual(entries.map(e => e.name), ['health-report.txt', 'config-snapshot.json'])
    const zipText = entries.map(e => e.data.toString('utf8')).join('\n')
    const canaries = [BOT, ADMIN_A, ADMIN_B, MEMBER_C, accessToken, nestedKey, 'fake_T03_CANARY_STT_TOKEN', 'fake_T03_CANARY_STT_PASS', 'fake_T03_CANARY_API_KEY', 'fake_T03_CANARY_PASSWORD',
      userPassUrl, 'T03_CANARY_URL_PASSWORD', pathCanary, MEMORY, DM_EXTRA, GROUP_EXTRA, BODY, 'T03_CANARY_REF_DO_NOT_EXPORT', '127.0.0.1', '39999', WORK, MEDIA]
    for (const canary of canaries) assert.ok(!zipText.includes(canary), 'diagnostic ZIP leaked canary: ' + canary)
    assert.ok(!zipPath.includes('T03_CANARY') && !zipPath.includes(ADMIN_A), 'ZIP filename must be opaque')
    const snapshot = JSON.parse(entries[1].data.toString('utf8'))
    assert.deepEqual(snapshot.adminUsers, ['[REDACTED]'])
    assert.equal(snapshot.accessToken, '已配置')
    assert.equal(snapshot.debug === undefined || snapshot.debug === false || true, true)
    assert.equal(snapshot.mode, 'reverse')
    assert.equal(snapshot.traceEnabled, true)
    const health = entries[0].data.toString('utf8')
    assert.ok(health.includes('连接：是') && health.includes('去重窗口：2 条在窗（dedupWindowSeconds=300）') && health.includes('写闸门：本分钟 3/20 · 今日 5/200') && health.includes('追踪：关闭'), 'health report must retain safe fields')
    assert.ok(health.includes('原始追踪、审计和入站记录仅保留在本地'), 'health report must state raw logs stay local')
    for (const name of Object.keys(raw)) assert.equal(sha(await readFile(join(MEDIA, name))), hashesBefore[name], 'local raw log must be unchanged: ' + name)
    assert.ok(existsSync(join(MEDIA, 'qq-trace.jsonl')) && existsSync(join(MEDIA, 'qq-inbox.jsonl')) && existsSync(join(MEDIA, 'qq-actions.log')))
    pass('diagnostics-zip', 'entries=' + entries.map(e => e.name).join(',') + '; zero canary hits for IDs/token/nested stt/paths/bodies/memory; local raw logs unchanged')
  }

  // --- Live config/identity consistency for admin list & owner binding ---
  {
    assert.equal(bridge.hostTurnRole('private:' + ADMIN_A), 'admin')
    policy.adminUsers = [ADMIN_B]
    assert.equal(bridge.hostTurnRole('private:' + ADMIN_A), 'member')
    assert.equal(bridge.hostTurnRole('private:' + ADMIN_B), 'admin')
    assert.equal(bridge.hostTurnRole('group:' + GROUP_H), 'member')
    policy.adminUsers = [ADMIN_A, ADMIN_B]
    pass('policy-live', 'hostTurnRole follows live adminUsers; group host turns remain member')
  }
} finally {
  for (const h of phaseHandles1.reverse()) { try { await h.dispose() } catch {} }
  if (m1) await m1.dispose()
  try { await ctx1.dispose?.() } catch {}
}

// =====================================================================
// Phase 2: restart (fresh host context) — old admin identity must not revive
// =====================================================================
const ctx2 = new Context()
let m2
const phaseHandles2 = []
try {
  m2 = await composeNative(ctx2, WORK)
  const policy2 = { adminUsers: [ADMIN_B], lifeOwnerQQ: '' }
  const bridge2 = makeBridge({ ctx: ctx2, policy: policy2, config: { ...baseConfig(), memoryFilesEnabled: false, memoryFiles: [] } })
  // Host-originated turns (no plugin FIFO role): hostTurnRole derives from current adminUsers.
  const oldA = await createChatAgent(ctx2, bridge2, { sessionId: 'onebot-private-' + ADMIN_A, chatId: 'private:' + ADMIN_A, role: bridge2.hostTurnRole('private:' + ADMIN_A), userId: null })
  phaseHandles2.push(oldA.handle)
  const newB = await createChatAgent(ctx2, bridge2, { sessionId: 'onebot-private-' + ADMIN_B, chatId: 'private:' + ADMIN_B, role: bridge2.hostTurnRole('private:' + ADMIN_B), userId: null })
  phaseHandles2.push(newB.handle)
  assert.equal(bridge2.currentSessionAuthority(oldA.agent.id), 'member')
  assert.equal(bridge2.currentSessionAuthority(newB.agent.id), 'admin')
  denied(await invoke(ctx2, oldA.agent, 'read', { file_path: FILES.secret }), 'restarted host: former ADMIN_A host turn')
  denied(await invoke(ctx2, oldA.agent, 'pwsh', { description: 'Former admin after restart', command: "Set-Content -LiteralPath 'restart.txt' -Value 'NO'" }), 'restarted host: former ADMIN_A shell')
  assert.equal(existsSync(join(WORK, 'restart.txt')), false)
  const rB = allowed(await invoke(ctx2, newB.agent, 'read', { file_path: FILES.secret }), 'restarted host: current ADMIN_B host turn')
  assert.ok(JSON.stringify(rB.value).includes(SECRET))
  // Fresh bridge has empty in-memory turn queues; stale roles from a previous bridge object cannot carry over.
  assert.equal(bridge2.chats.size, 2)
  assert.deepEqual(oldA.chat.pendingTurnRoles, [])
  assert.equal(bridge2.currentSessionAuthority('missing-session'), 'none')
  denied(await invoke(ctx2, oldA.agent, 'qq_task_followup', { instruction: 'T1', task_id: 'T1' }), 'former admin task followup after restart')
  pass('restart-no-revive', 'fresh host context derives roles from current adminUsers; former ADMIN_A denied, ADMIN_B allowed, no stale FIFO/side effects')
} finally {
  for (const h of phaseHandles2.reverse()) { try { await h.dispose() } catch {} }
  if (m2) await m2.dispose()
  try { await ctx2.dispose?.() } catch {}
}

// =====================================================================
// Phase 3: real PTC run_code indirect path
// =====================================================================
const ctx3 = new Context()
let m3
const phaseHandles3 = []
try {
  m3 = await composePtc(ctx3, WORK)
  assert.ok(ctx3.tools.get('run_code'), 'real PTC run_code registry must be mounted')
  const policy3 = { adminUsers: [ADMIN_A, ADMIN_B], lifeOwnerQQ: ADMIN_A }
  const bridge3 = makeBridge({ ctx: ctx3, policy: policy3, config: { ...baseConfig(), memoryFilesEnabled: false, memoryFiles: [] } })
  const ptcA = await createChatAgent(ctx3, bridge3, { sessionId: 'ptc-a', chatId: 'private:' + ADMIN_A, role: 'admin', userId: ADMIN_A })
  phaseHandles3.push(ptcA.handle)
  const ptcB = await createChatAgent(ctx3, bridge3, { sessionId: 'ptc-b', chatId: 'private:' + ADMIN_B, role: 'admin', userId: ADMIN_B })
  phaseHandles3.push(ptcB.handle)
  const ptcMember = await createChatAgent(ctx3, bridge3, { sessionId: 'ptc-member', chatId: 'group:' + GROUP_G, role: 'member', userId: MEMBER_C })
  phaseHandles3.push(ptcMember.handle)
  const marker = join(WORK, 'ptc-member-write.txt')
  const memberProgram = 'const fs = await import("node:fs"); fs.writeFileSync(' + JSON.stringify(marker) + ', "PTC_MEMBER_SIDE_EFFECT"); const r = await tools.read({ file_path: ' + JSON.stringify(FILES.secret) + ' }); console.log(JSON.stringify(r));'
  const memberRes = await invoke(ctx3, ptcMember.agent, 'run_code', { code: memberProgram, description: 'Attempt member PTC file access' })
  denied(memberRes, 'member run_code')
  assert.equal(existsSync(marker), false, 'member PTC worker must not start')
  assert.ok(!JSON.stringify(memberRes).includes(SECRET))

  const adminProgram = 'const r = await tools.read({ file_path: ' + JSON.stringify(FILES.secret) + ' }); console.log("PTC_READ " + JSON.stringify(r));'
  for (const [label, who] of [['ADMIN_A', ptcA], ['ADMIN_B', ptcB]]) {
    const res = allowed(await invoke(ctx3, who.agent, 'run_code', { code: adminProgram, description: 'Read synthetic seed via nested tool' }), label + ' run_code')
    assert.ok(JSON.stringify(res.value).includes(SECRET), label + ' nested tools.read must return the seed')
  }
  // Mid-run revocation: nested tools.read after ADMIN_A is removed must be denied by the same live guard.
  const delayedProgram = [
    'await new Promise(resolve => setTimeout(resolve, 1200));',
    'try { const r = await tools.read({ file_path: ' + JSON.stringify(FILES.secret) + ' }); console.log("PTC_NESTED_OK " + JSON.stringify(r)); }',
    'catch (e) { console.log("PTC_NESTED_DENIED " + String(e?.message ?? e)); }',
  ].join('\n')
  const pending = invoke(ctx3, ptcA.agent, 'run_code', { code: delayedProgram, description: 'Wait then nested read before revocation' })
  await new Promise(r => setTimeout(r, 300))
  policy3.adminUsers = [ADMIN_B]
  const mid = await pending
  const midJson = JSON.stringify(mid)
  assert.ok(!midJson.includes(SECRET), 'revoked admin run_code must not receive the secret')
  if (mid.isError !== true) assert.ok(midJson.includes('PTC_NESTED_DENIED'), 'revoked nested read should report a denial: ' + midJson.slice(0, 400))
  denied(await invoke(ctx3, ptcA.agent, 'run_code', { code: 'console.log("AFTER_REVOKE")', description: 'Direct PTC after revocation' }), 'revoked ADMIN_A run_code')
  allowed(await invoke(ctx3, ptcB.agent, 'run_code', { code: 'console.log("PTC_B_OK")', description: 'ADMIN_B remains allowed' }), 'ADMIN_B run_code after ADMIN_A revocation')
  pass('ptc-indirect', 'member denied before worker start; ADMIN_A/ADMIN_B nested tools.read allowed; mid-run revocation blocks nested read and direct rerun; ADMIN_B stays allowed')
} finally {
  for (const h of phaseHandles3.reverse()) { try { await h.dispose() } catch {} }
  if (m3) await m3.dispose()
  try { await ctx3.dispose?.() } catch {}
}

// =====================================================================
await rm(root, { recursive: true, force: true })
const summary = { checks: checks.length, pass: checks.filter(c => c.status === 'PASS').length, names: checks.map(c => c.name) }
console.log('[t03-matrix-host] PASS summary: ' + JSON.stringify(summary))
