// R4-V08-A 独立验收：T12-A 管理员撤权隔离。
// 独立构造，聚焦实施者未覆盖的路径：
//   I1  真实 index.js resolvePolicy 源码切片（含 ONEBOT_ALLOWED_USERS 合并语义）
//   I2  生产收敛后的 policy 形态（lifeOwnerQQ 已由 resolveLifeOwnerId 收敛为空）
//   I3  真实 buildPlatformPrompt 的 ownerPrivate 分支（沙箱桩掉了该函数）
//   I4  写入侧：撤权后 recordOwnerTurn / prepareOwnerTurn 不再被调用
//   I5  协议工具侧：撤权后已注册工具被解除，且 invokeOwnerAgreement 双重 fail-closed
//   I6  群聊隔离：撤权不影响群聊本群记忆，且群聊永不获得主人私密
//   I7  旧闭包：section.text() 在多次撤权/恢复交替下的稳定性
//   I8  其他管理员在主人撤权后仍保有电脑权限但无私密
// L0 离线：真实 overlay / 发行产物字节 + mkdtemp + 合成身份；非真实 Host。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { registerHooks } from 'node:module'
import { pathToFileURL } from 'node:url'

const ROOT = process.env.V08A_ROOT
const ONEBOT_LIB = process.env.V08A_ONEBOT_LIB
const LIFE_LIB = path.join(ROOT, 'overlay', 'dsh-dafeiyu-life', 'lib')
const SHARED = pathToFileURL(path.join(ROOT, 'shared', 'qq-bridge-channel.mjs')).href

const OWNER = '123456'
const OTHER_ADMIN = '654321'
const STRANGER = '777777'
const GROUP_A = 'group:555666'
const GROUP_B = 'group:777888'
const JOURNAL = '栗子蛋糕观察日记'
const STYLE = '先回应情绪再讲事情'
const ACC = 'a1b2c3d4e5f60718'

async function loadChatBridge() {
  const urls = ['bridge.js', 'tools.js'].map(n => pathToFileURL(path.join(ONEBOT_LIB, n)).href)
  const realSpecs = new Set(['./tools.js', './xiaoman-qq-authority.js', './qq-agreement-owner-turn.js', './qq-owner-agreement-tool.js'])
  const stubs = new Map()
  for (const url of urls) {
    const source = fs.readFileSync(new URL(url), 'utf8')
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
    TRACE_REASONS: 'new Proxy({}, { get: (_t, k) => String(k) })',
    ASK_USER_TIMEOUT_SECONDS: '300',
    registerAskUserTool: '() => {}',
    // 真实 buildPlatformPrompt 由 I3 单独验证；此处保留 ownerPrivate 形参以观察其取值。
    buildPlatformPrompt: '(prefix, extra, memoryText, _mt, _ps, ownerPrivate) => ["OWNERPRIVATE=" + String(ownerPrivate), prefix, extra, memoryText].filter(Boolean).join("\\n")',
    createUserMessage: 'input => ({ id: "host-" + (globalThis.__seq = (globalThis.__seq ?? 0) + 1), role: "user", content: input?.content, source: input?.source })',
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
      if (spec.endsWith('shared/qq-bridge-channel.mjs')) return { shortCircuit: true, url: SHARED }
      if (!urls.includes(ctx.parentURL) || !stubs.has(spec)) return next(spec, ctx)
      const source = [...stubs.get(spec)].map(n => expressions[n] !== undefined
        ? 'export const ' + n + ' = ' + expressions[n]
        : 'export function ' + n + '() { throw Error("unexpected adapter: ' + n + '") }').join('\n')
      return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent(source) }
    },
  })
  try { return (await import(urls[0])).ChatBridge } finally { hook.deregister() }
}

async function loadLifeOwnerBridge() {
  const interestsStub = 'data:text/javascript,' + encodeURIComponent([
    'export function listLifeInterests() { return [] }',
    'export function normalizeCoreInterestTopics(v) { return Array.isArray(v) ? v : [] }',
  ].join('\n'))
  const url = pathToFileURL(path.join(LIFE_LIB, 'qq-owner-bridge.mjs')).href
  const hook = registerHooks({
    resolve(spec, ctx, next) {
      if (spec.includes('shared/qq-bridge-channel.mjs')) return { shortCircuit: true, url: SHARED }
      if (spec === './life-interests.mjs') return { shortCircuit: true, url: interestsStub }
      return next(spec, ctx)
    },
  })
  try { return await import(url) } finally { hook.deregister() }
}

/** 从真实 index.js 切出 resolvePolicy 原字节执行（不镜像、不重写）。 */
function loadRealResolvePolicy(resolveLifeOwnerId) {
  const file = path.join(ONEBOT_LIB, 'index.js')
  const source = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n')
  const start = source.indexOf('function resolvePolicy(config) {')
  const end = source.indexOf('\n}\n', start)
  assert.ok(start >= 0 && end > start, '必须能在真实 index.js 中定位 resolvePolicy')
  const code = source.slice(start, end + 2) + '\nglobalThis.__resolvePolicy = resolvePolicy;'
  const ctx = vm.createContext({
    resolveLifeOwnerId,
    ENV: key => process.env[key] ?? '',
  })
  vm.runInContext(code, ctx)
  // vm 上下文的数组原型与主 realm 不同，统一转为主 realm 数组再断言。
  return config => {
    const p = ctx.__resolvePolicy(config)
    return { ...p, adminUsers: Array.from(p.adminUsers ?? []) }
  }
}

function makeAgentCtx() {
  const sections = []
  const registered = []
  const disposes = []
  return {
    sections, registered, disposes,
    tools: {
      register: tool => { registered.push(tool); const d = () => { disposes.push(tool); }; return d; },
      guard: () => () => {},
    },
    systemPrompt: { section: def => { sections.push(def); return () => {} } },
    on: () => () => {},
    effect: fn => { fn(); return () => {} },
  }
}

function makeBridge(ChatBridge, policy, overrides = {}) {
  return Object.assign(Object.create(ChatBridge.prototype), {
    deps: {
      connection: { selfId: '900001', connected: true, accountGeneration: 1 },
      policy,
      config: { maxImageBytes: 1, maxVoiceBytes: 1, maxFileBytes: 1, permissions: { memberTools: 'none' } },
      log: () => {},
    },
    registry: { chats: new Map(), bySession: new Map() },
    chatForSession: () => undefined,
    prompts: { build: () => ({ extra: '', memoryText: '' }) },
    stopping: false,
    ...overrides,
  })
}

async function setup(t) {
  const { createPersonalityEvolution } = await import(pathToFileURL(path.join(LIFE_LIB, 'personality-evolution.mjs')).href)
  const { createQQChannel, installQQChannel } = await import(SHARED)
  const { resolveLifeOwnerId } = await import(pathToFileURL(path.join(ONEBOT_LIB, 'xiaoman-qq-authority.js')).href)
  const { createLifeVoiceContextHarness } = await import(pathToFileURL(path.join(ROOT, 'test', 'fixtures', 't08-t12-extended', 'life-voice-context-harness.mjs')).href)
  const { createRealReflectionEvidence } = await import(pathToFileURL(path.join(ROOT, 'test', 'fixtures', 't08-t12-extended', 'real-reflection-evidence.mjs')).href)
  const ChatBridge = await loadChatBridge()
  const { createQQOwnerBridge } = await loadLifeOwnerBridge()

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v08a-'))
  const episodes = []
  const reflectionEvidence = createRealReflectionEvidence({ episodes, getAccountTag: () => ACC })
  const growth = createPersonalityEvolution({
    dataDir: path.join(dir, 'growth'), memoryGateway: { reflectionEvidence }, logger: { warn() {} },
  })
  growth.setEnabled(true)
  const rows = [
    { id: 'e-111111111111111101', key: 'k0', day: '2026-12-20', reply: '先别急着解释，我听着' },
    { id: 'e-111111111111111102', key: 'k1', day: '2026-12-21', reply: '听起来你今天很累' },
    { id: 'e-111111111111111103', key: 'k2', day: '2026-12-22', reply: '那就慢慢来吧' },
  ]
  for (const r of rows) {
    episodes.push({
      id: r.id, key: r.key, kind: 'private-social', stage: 'clear', visibility: 'owner-private',
      subjectUid: 'owner', sensitivity: 'low', at: Date.parse(r.day + 'T12:00:00Z'),
      text: '主人通过QQ私聊说：“普通问题”；小满回应：“' + r.reply + '”。', accountTag: ACC,
    })
  }
  assert.equal(growth.applyVoiceStyleProposals(
    [{ dimension: 'wording', description: STYLE, confidence: 0.8, turnIds: rows.map(r => r.id), evidenceQuotes: rows.map(r => r.reply) }],
    rows.map(r => ({ ...r, kind: 'private-social', visibility: 'owner-private', subjectUid: 'owner' })),
  ).added, 3)

  const cfg = { dmOwnerUid: '888888', personaPrompt: '', characterLore: '', masterEnabled: true, qqOwnerShareEnabled: true }
  const channel = createQQChannel()
  let lifeBridge = null
  const voice = await createLifeVoiceContextHarness({
    cfg, getPersonalityEvolution: () => growth, getQQOwnerBridge: () => lifeBridge,
    getAccountTag: () => ACC, getPlatformReady: () => false, accountIdentity: null,
  })
  const life = createQQOwnerBridge({
    dataDir: path.join(dir, 'qq'), getConfig: () => cfg, getOwnerId: () => channel.getOwnerId(),
    getVoice: ({ query = '', maxChars = 2800, readOnly = false } = {}) =>
      voice.lifeVoiceContext({ scene: 'owner-dm', uid: String(cfg.dmOwnerUid || ''), query, maxChars, readOnly }),
    // 真实 Life 侧的协议工具入口：ownerAgreement + ownerAgreementTool 同时存在才暴露 spec。
    ownerAgreement: (args) => ({ ok: true, applied: args }),
    ownerAgreementTool: {
      name: 'dafeiyu_owner_agreement',
      description: '主人协议工具（独立验收夹具）',
      parameters: { type: 'object', properties: {} },
    },
    logger: { warn() {} },
  })
  lifeBridge = life
  const detachBridge = channel.attachBridge(life)
  let release = null
  const bind = id => { release?.(); release = channel.bindOwnerTransport({ ownerId: id, sendOwnerPrivate: async () => ({ ok: true }) }); }
  const unbind = () => { release?.(); release = null }
  bind(OWNER)
  const releaseInstall = installQQChannel(channel, globalThis)

  assert.equal((await life.recordOwnerTurn({ chatId: 'private:' + OWNER, messageId: 'v08a-1', userText: JOURNAL, assistantText: '好呀' })).journaled, true)
  assert.equal((await life.recordGroupTurn({ chatId: GROUP_A, userText: '群友今晚开黑吗', assistantText: '你们在聊什么' })).journaled, true)

  // 记录写入侧调用，验证撤权后不再触发 owner 写入。
  const calls = { prepareOwnerTurn: 0, recordOwnerTurn: 0, prepareTurn: 0, recordTurn: 0 }
  const realPrepareOwner = life.prepareOwnerTurn
  const realRecordOwner = life.recordOwnerTurn
  const realPrepare = life.prepareTurn
  const realRecord = life.recordTurn
  life.prepareOwnerTurn = (...a) => { calls.prepareOwnerTurn++; return realPrepareOwner(...a) }
  life.recordOwnerTurn = (...a) => { calls.recordOwnerTurn++; return realRecordOwner(...a) }
  life.prepareTurn = (...a) => { calls.prepareTurn++; return realPrepare(...a) }
  life.recordTurn = (...a) => { calls.recordTurn++; return realRecord(...a) }

  const mount = (onebot, chatId) => {
    const ctx = makeAgentCtx()
    onebot.installChannelScope(ctx, chatId)
    const sec = ctx.sections.find(s => s.name === 'channel:dsh-onebot')
    assert.ok(sec, '必须注册 channel:dsh-onebot 段')
    return { text: () => sec.text(), ctx }
  }

  t.after(() => {
    try { releaseInstall() } catch {}
    unbind()
    try { detachBridge() } catch {}
    try { life.close() } catch {}
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) } catch {}
  })
  return { ChatBridge, life, channel, bind, unbind, mount, calls, resolveLifeOwnerId }
}

const noPrivate = (text, label) => {
  assert.equal(text.includes(JOURNAL), false, label + '：不得含主人私聊日记')
  assert.equal(text.includes(STYLE), false, label + '：不得含 owner-private 语言风格')
  assert.equal(text.includes('life 共享角色'), false, label + '：不得含主人私有上下文头')
}
const hasPrivate = (text, label) => {
  assert.ok(text.includes(JOURNAL), label + '：应含主人私聊日记')
  assert.ok(text.includes(STYLE), label + '：应含 owner-private 语言风格')
  assert.ok(text.includes('life 共享角色'), label + '：应含主人私有上下文头')
}

test('I1 真实 resolvePolicy：ONEBOT_ALLOWED_USERS 合并语义与 lifeOwnerQQ 收敛', async t => {
  const s = await setup(t)
  const resolvePolicy = loadRealResolvePolicy(s.resolveLifeOwnerId)
  const prev = process.env.ONEBOT_ALLOWED_USERS
  t.after(() => { if (prev === undefined) delete process.env.ONEBOT_ALLOWED_USERS; else process.env.ONEBOT_ALLOWED_USERS = prev })

  // (a) 主人同时在 config 与 env：有效主人
  process.env.ONEBOT_ALLOWED_USERS = OWNER + ' , ' + OTHER_ADMIN
  let p = resolvePolicy({ adminUsers: [OWNER], lifeOwnerQQ: OWNER })
  assert.deepEqual(p.adminUsers, [OWNER, OTHER_ADMIN], 'env 与 config 合并去重')
  assert.equal(p.lifeOwnerQQ, OWNER, '合并后主人仍有效')

  // (b) 主人仅在 env（config 已移除）：仍为有效主人 —— env 授权不能被 config 单方面撤销
  p = resolvePolicy({ adminUsers: [OTHER_ADMIN], lifeOwnerQQ: OWNER })
  assert.equal(p.lifeOwnerQQ, OWNER, 'ONEBOT_ALLOWED_USERS 仍含主人时撤权不生效')

  // (c) config 与 env 均移除：收敛为空
  process.env.ONEBOT_ALLOWED_USERS = OTHER_ADMIN
  p = resolvePolicy({ adminUsers: [OTHER_ADMIN], lifeOwnerQQ: OWNER })
  assert.equal(p.lifeOwnerQQ, '', '两侧都移除后 lifeOwnerQQ 收敛为空')
  assert.deepEqual(p.adminUsers, [OTHER_ADMIN])

  // (d) env 空串与纯空白不产生伪管理员
  process.env.ONEBOT_ALLOWED_USERS = ' , ,, '
  p = resolvePolicy({ adminUsers: [OTHER_ADMIN], lifeOwnerQQ: OTHER_ADMIN })
  assert.deepEqual(p.adminUsers, [OTHER_ADMIN], '空白 env 项不产生管理员')
  assert.equal(p.lifeOwnerQQ, OTHER_ADMIN)
})

test('I2 生产收敛形态：lifeOwnerQQ 为空时旧闭包与新 bridge 均不注入私密', async t => {
  const s = await setup(t)
  const resolvePolicy = loadRealResolvePolicy(s.resolveLifeOwnerId)
  delete process.env.ONEBOT_ALLOWED_USERS
  const revoked = resolvePolicy({ adminUsers: [OTHER_ADMIN], lifeOwnerQQ: OWNER })
  assert.equal(revoked.lifeOwnerQQ, '', '生产收敛后主人为空')

  const onebot = makeBridge(s.ChatBridge, revoked)
  const owner = s.mount(onebot, 'private:' + OWNER)
  noPrivate(owner.text(), '生产收敛形态主人私聊')
  assert.equal(onebot._isOwnerLifePrivateChat('private:' + OWNER), false)
  assert.equal(onebot._lifePromptContext('private:' + OWNER), '')
  // 其他管理员与群聊不受影响
  noPrivate(s.mount(onebot, 'private:' + OTHER_ADMIN).text(), '其他管理员')
  const g = s.mount(onebot, GROUP_A)
  assert.ok(g.text().includes('开黑'), '群聊本群记忆仍可用')
  noPrivate(g.text(), '群聊')
})

test('I3 真实 buildPlatformPrompt：撤权后 ownerPrivate 分支关闭（沙箱桩未覆盖）', async t => {
  const s = await setup(t)
  // prompt.js 依赖上游 errors.js（未入 overlay），用最小桩补齐后加载真实原字节。
  const promptUrl = pathToFileURL(path.join(ONEBOT_LIB, 'prompt.js')).href
  const hook = registerHooks({
    resolve(spec, ctx, next) {
      if (spec === './errors.js' && ctx.parentURL === promptUrl) {
        return { shortCircuit: true, url: 'data:text/javascript,' + encodeURIComponent('export const describeError = e => String(e?.message ?? e)') }
      }
      return next(spec, ctx)
    },
  })
  let buildPlatformPrompt
  try { ({ buildPlatformPrompt } = await import(promptUrl)) } finally { hook.deregister() }
  const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER_ADMIN] }
  const onebot = makeBridge(s.ChatBridge, policy)
  const owner = s.mount(onebot, 'private:' + OWNER)

  // 授权期：真实 buildPlatformPrompt(ownerPrivate=true) 含「回复先发机制」
  assert.ok(buildPlatformPrompt(false, '', '', 'none', 'tag', true).includes('回复先发机制'))
  assert.equal(buildPlatformPrompt(false, '', '', 'none', 'tag', false).includes('回复先发机制'), false)
  assert.ok(owner.text().includes('OWNERPRIVATE=true'), '授权期 ownerPrivate=true')

  policy.adminUsers = [OTHER_ADMIN]
  assert.ok(owner.text().includes('OWNERPRIVATE=false'), '撤权后同一闭包 ownerPrivate=false')
  noPrivate(owner.text(), '撤权后')

  policy.adminUsers = [OWNER, OTHER_ADMIN]
  assert.ok(owner.text().includes('OWNERPRIVATE=true'), '恢复后 ownerPrivate=true')
})

test('I4 写入侧：撤权后不再调用 prepareOwnerTurn / recordOwnerTurn', async t => {
  const s = await setup(t)
  const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER_ADMIN] }
  const onebot = makeBridge(s.ChatBridge, policy)
  const chatId = 'private:' + OWNER

  // 授权期：写入侧应被触发
  s.calls.prepareOwnerTurn = 0; s.calls.recordOwnerTurn = 0
  onebot._lifeTrackUser(chatId, { data: { source: { kind: 'plugin:dsh-onebot' }, id: 'm1', content: [{ type: 'text', text: '授权期消息' }] } })
  onebot._lifeActivateTurn(chatId)
  onebot._lifeFinishTurn(chatId)
  await new Promise(r => setTimeout(r, 30))
  assert.ok(s.calls.prepareOwnerTurn + s.calls.prepareTurn > 0, '授权期应触发 prepare')
  assert.ok(s.calls.recordOwnerTurn + s.calls.recordTurn > 0, '授权期应触发 record')

  // 撤权后：写入侧不得被触发
  policy.adminUsers = [OTHER_ADMIN]
  s.calls.prepareOwnerTurn = 0; s.calls.recordOwnerTurn = 0; s.calls.prepareTurn = 0; s.calls.recordTurn = 0
  onebot._lifeTrackUser(chatId, { data: { source: { kind: 'plugin:dsh-onebot' }, id: 'm2', content: [{ type: 'text', text: '撤权后消息' }] } })
  onebot._lifeTrackAssistant(chatId, { data: { message: { content: [{ type: 'text', text: '撤权后回复' }] } } })
  onebot._lifeActivateTurn(chatId)
  onebot._lifeFinishTurn(chatId)
  await new Promise(r => setTimeout(r, 30))
  assert.equal(s.calls.prepareOwnerTurn + s.calls.prepareTurn, 0, '撤权后不得 prepare')
  assert.equal(s.calls.recordOwnerTurn + s.calls.recordTurn, 0, '撤权后不得 record')

  // 恢复授权后写入恢复
  policy.adminUsers = [OWNER, OTHER_ADMIN]
  s.calls.prepareOwnerTurn = 0; s.calls.recordOwnerTurn = 0; s.calls.prepareTurn = 0; s.calls.recordTurn = 0
  onebot._lifeTrackUser(chatId, { data: { source: { kind: 'plugin:dsh-onebot' }, id: 'm3', content: [{ type: 'text', text: '恢复后消息' }] } })
  onebot._lifeActivateTurn(chatId)
  onebot._lifeFinishTurn(chatId)
  await new Promise(r => setTimeout(r, 30))
  assert.ok(s.calls.prepareOwnerTurn + s.calls.prepareTurn > 0, '恢复后 prepare 恢复')
})

test('I5 协议工具侧：撤权后工具被解除且 invokeOwnerAgreement fail-closed', async t => {
  const s = await setup(t)
  const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER_ADMIN] }
  const onebot = makeBridge(s.ChatBridge, policy)
  const chatId = 'private:' + OWNER
  const { ctx } = s.mount(onebot, chatId)

  // 授权期：owner agreement 工具已注册（registerTools 还会注册其他工具，按名筛选）
  const agreementTools = () => ctx.registered.filter(x => x.name === 'dafeiyu_owner_agreement')
  assert.equal(agreementTools().length, 1, '授权期应注册 owner agreement 工具')

  // 撤权后重同步：工具被解除
  policy.adminUsers = [OTHER_ADMIN]
  onebot.syncOwnerAgreementTool(ctx, chatId)
  assert.equal(ctx.disposes.filter(x => x.name === 'dafeiyu_owner_agreement').length, 1, '撤权后应解除已注册工具')
  assert.equal(onebot._ownerAgreementBinding(), null, '撤权后绑定为 null')

  // 即使绕过重同步直接调用 invokeOwnerAgreement，也必须 fail-closed
  const agent = { status: 'running', session: { id: 'sess-1' } }
  onebot.chatForSession = () => chatId
  const res = onebot.invokeOwnerAgreement({}, agent, s.channel, undefined)
  assert.equal(res.ok, false, '撤权后 invoke 必须失败')
  assert.equal(res.reason, 'owner-agreement-context-unavailable')

  // 恢复授权后工具可重新注册
  policy.adminUsers = [OWNER, OTHER_ADMIN]
  onebot.syncOwnerAgreementTool(ctx, chatId)
  assert.equal(agreementTools().length, 2, '恢复后应重新注册')
})

test('I6 群聊隔离：撤权前后群聊均不获得主人私密，且群间不串', async t => {
  const s = await setup(t)
  const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER_ADMIN] }
  const onebot = makeBridge(s.ChatBridge, policy)
  const ga = s.mount(onebot, GROUP_A)
  const gb = s.mount(onebot, GROUP_B)
  const owner = s.mount(onebot, 'private:' + OWNER)

  hasPrivate(owner.text(), '授权期主人')
  noPrivate(ga.text(), '授权期群A')
  noPrivate(gb.text(), '授权期群B')
  assert.ok(ga.text().includes('开黑'), '群A 可见本群记忆')
  assert.equal(gb.text().includes('开黑'), false, '群B 不可见群A记忆')

  policy.adminUsers = [OTHER_ADMIN]
  noPrivate(owner.text(), '撤权后主人')
  noPrivate(ga.text(), '撤权后群A')
  noPrivate(gb.text(), '撤权后群B')
  assert.ok(ga.text().includes('开黑'), '撤权后群A 本群记忆仍可用')

  // 群聊 ID 伪装为主人私聊形态也不得获得私密
  noPrivate(s.mount(onebot, 'private:' + OTHER_ADMIN).text(), '其他管理员私聊')
  noPrivate(s.mount(onebot, 'private:' + STRANGER).text(), '普通用户私聊')
})

test('I7 旧闭包：多次撤权/恢复交替下同一 section.text() 稳定跟随', async t => {
  const s = await setup(t)
  const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER_ADMIN] }
  const onebot = makeBridge(s.ChatBridge, policy)
  const owner = s.mount(onebot, 'private:' + OWNER)
  const seq = [
    [[OWNER, OTHER_ADMIN], true],
    [[OTHER_ADMIN], false],
    [[], false],
    [[OWNER], true],
    [[OTHER_ADMIN, OWNER], true],
    [[OTHER_ADMIN], false],
    [[OWNER, OTHER_ADMIN], true],
  ]
  for (const [admins, expected] of seq) {
    policy.adminUsers = admins
    const text = owner.text()
    if (expected) hasPrivate(text, 'admins=' + JSON.stringify(admins))
    else noPrivate(text, 'admins=' + JSON.stringify(admins))
  }
})

test('I8 身份分离：主人撤权关闭私密但其他管理员电脑权限不受影响', async t => {
  const s = await setup(t)
  const { resolveSessionAuthority, resolveToolTier } = await import(pathToFileURL(path.join(ONEBOT_LIB, 'xiaoman-qq-authority.js')).href)
  const policy = { lifeOwnerQQ: OWNER, adminUsers: [OWNER, OTHER_ADMIN] }
  const onebot = makeBridge(s.ChatBridge, policy)
  const tier = qq => {
    const sid = 's-' + qq, chatId = 'private:' + qq
    const chat = { sessionId: sid, activeTurnRole: 'admin', activeTurnUserId: qq }
    const admins = Array.isArray(policy.adminUsers) ? policy.adminUsers.map(String) : []
    return resolveToolTier(resolveSessionAuthority({ sessionId: sid, chatId, chat, currentAdmin: admins.includes(qq) }), 'none')
  }
  assert.equal(tier(OWNER), 'admin')
  assert.equal(tier(OTHER_ADMIN), 'admin')

  policy.adminUsers = [OTHER_ADMIN]
  assert.notEqual(tier(OWNER), 'admin', '主人撤权后电脑权限同步关闭')
  assert.equal(tier(OTHER_ADMIN), 'admin', '其他管理员电脑权限不受影响')
  noPrivate(s.mount(onebot, 'private:' + OWNER).text(), '撤权后主人')
  noPrivate(s.mount(onebot, 'private:' + OTHER_ADMIN).text(), '其他管理员无主人私密')

  // 反向：仅清空 lifeOwnerQQ，主人电脑权限保留但私密关闭
  policy.adminUsers = [OWNER, OTHER_ADMIN]
  policy.lifeOwnerQQ = ''
  assert.equal(tier(OWNER), 'admin', '清空 lifeOwnerQQ 不影响电脑权限')
  noPrivate(s.mount(onebot, 'private:' + OWNER).text(), 'lifeOwnerQQ 清空')
})
