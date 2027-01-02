// R18-D09-CONTEXT-R3 离线沙箱：真实 group-topic.js / inbound.js / bystander.js /
// commands.js / bridge.js / qq-owner-bridge.mjs / SQLite；仅桩掉宿主/上游非仓库文件。
// 零网络、零模型调用，合成数据。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { loadChatBridge, loadLifeOwnerBridge } from './chat-bridge-sandbox.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const lib = path.join(repoRoot, 'overlay', 'dsh-onebot-qq', 'lib')

export const OWNER = '100001'
export const BOT = '999'
export const GROUP_A = 'group:91001'
export const GROUP_B = 'group:91002'
export const BASE_MS = new Date(2026, 11, 31, 11, 0, 0).getTime()
export const ROUND_GAP_MS = 2 * 60_000
export const tick = ms => new Promise(resolve => setTimeout(resolve, ms))
export async function withNow(ms, fn) { const real = Date.now; Date.now = () => ms; try { return await fn() } finally { Date.now = real } }

function writeFileEnsure(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

const CHAT_STUB = String.raw`export function buildChatId(kind, target) { return kind === 'private' ? 'private:' + target : 'group:' + target }
export function splitChatId(chatId) {
    const idx = String(chatId).indexOf(':')
    if (idx > 0) {
        const kind = String(chatId).slice(0, idx)
        const target = String(chatId).slice(idx + 1)
        if (kind === 'private' || kind === 'group') return { kind, target }
    }
    return { kind: 'private', target: String(chatId) }
}
export function classifyUserRole(userId, adminUsers = []) { return (adminUsers || []).map(String).includes(String(userId)) ? 'admin' : 'member' }
export function dmAllowed() { return true }
export function groupAllowed() { return true }
export function sanitizeNickname(nickname) {
    const printable = String(nickname ?? '').replace(/[\u0000-\u001f\u007f-\u009f<>&"']/g, '')
    const collapsed = printable.replace(/\s+/g, ' ').trim()
    const chars = [...collapsed]
    return chars.length <= 32 ? collapsed : chars.slice(0, 32).join('')
}
export function formatClock(seconds) {
    const sec = Number(seconds)
    const date = Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000) : new Date()
    return String(date.getHours()).padStart(2, '0') + ':' + String(date.getMinutes()).padStart(2, '0')
}
export function buildDirectMessagePrefix(seconds) { return '[' + formatClock(seconds) + '] ' }
export function buildGroupMessagePrefix(nickname, userId, mentioned, role, seconds) {
    const mention = mentioned ? '[@我]' : ''
    const tier = role === 'admin' ? '管理员' : '成员'
    return '[' + formatClock(seconds) + ' ' + nickname + '(' + userId + ')·' + tier + ']' + mention + ' '
}
export const RESTRICTED_PREFIX = '[受限用户:仅问答] '
export function wrapUserMessage(content, userId, nickname, messageId) {
    const mid = messageId === undefined || messageId === '' ? '' : ' mid="' + sanitizeNickname(messageId) + '"'
    return '<user_message qq="' + userId + '" nickname="' + sanitizeNickname(nickname) + '"' + mid + '>\n' + content + '\n</user_message>'
}
export const PLAIN_INDENT = String.fromCharCode(0x3000, 0x3000)
export const PLAIN_HEADER_RE = /^\d{2}:\d{2} [^（\n]{1,40}（QQ \d{1,20}(?:，(?:成员|管理员)(?:，只回答问题)?)?）(?:私聊你|在群里说|在群里@了你)(?:，这条编号 [^\s：，]{1,40})?：$/
function plainNickname(nickname) {
    const name = sanitizeNickname(String(nickname ?? '').replace(/[（）]/g, ''))
    return name === '' ? '无昵称' : name
}
function plainMessageId(messageId) {
    if (messageId === undefined || messageId === '') return ''
    const id = sanitizeNickname(messageId).replace(/[\s：，]/g, '')
    return id === '' ? '' : '，这条编号 ' + id
}
export function buildPlainDirectHeader(nickname, userId, seconds, messageId) {
    return formatClock(seconds) + ' ' + plainNickname(nickname) + '（QQ ' + userId + '）私聊你' + plainMessageId(messageId) + '：'
}
export function buildPlainGroupHeader(nickname, userId, mentioned, role, restricted, seconds, messageId) {
    const tier = role === 'admin' ? '管理员' : '成员'
    return formatClock(seconds) + ' ' + plainNickname(nickname) + '（QQ ' + userId + '，' + tier + (restricted ? '，只回答问题' : '') + '）'
        + (mentioned ? '在群里@了你' : '在群里说') + plainMessageId(messageId) + '：'
}
export function indentPlainBody(content) {
    return String(content ?? '').split(/\r\n?|\n|[\u0085\u2028\u2029]/).map(line => PLAIN_INDENT + line).join('\n')
}
export function wrapPlainMessage(header, content) { return header + '\n' + indentPlainBody(content) }
export function parsePlainEnvelope(text) {
    const lines = String(text ?? '').split('\n')
    if (lines.length < 2 || !PLAIN_HEADER_RE.test(lines[0])) return null
    const rest = lines.slice(1)
    if (!rest.every(line => line === '' || line.startsWith(PLAIN_INDENT))) return null
    return { header: lines[0], body: rest.map(line => line.startsWith(PLAIN_INDENT) ? line.slice(PLAIN_INDENT.length) : line).join('\n') }
}
`

const CQ_STUB = String.raw`export const cqUnescape = value => String(value ?? '')
export function detectExplicitMention(segments, raw, selfId = '', botQQ = '') {
    const ids = [selfId, botQQ].filter(Boolean).map(String)
    return Array.isArray(segments) && segments.some(s => s?.type === 'at' && ids.includes(String(s?.data?.qq)))
}
export function detectMention(segments, raw, selfId, botQQ) { return detectExplicitMention(segments, raw, selfId, botQQ) }
export function detectWakeName() { return false }
export function parseMessage(segments, raw) {
    const reply = Array.isArray(segments) ? segments.find(s => s?.type === 'reply') : undefined
    const text = String(raw ?? '').replace(/^@(小满|\d+)\s+/, '')
    return { text, media: [], replyId: reply?.data?.id, forwardId: undefined }
}
export function segmentText(segments, raw) { return String(raw ?? '').replace(/^@(小满|\d+)\s+/, '') }
export function stripLeadingBotMention(text) { return String(text ?? '').replace(/^@(小满|\d+)\s+/, '') }
`

export async function loadR18ContextSandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r18-d09-qq-'))
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch {} })
  for (const rel of ['group-topic.js', 'inbound.js', 'group-followup.js', 'xiaoman-qq-authority.js', 'qq-agreement-owner-turn.js', 'bystander.js', 'commands.js']) {
    fs.copyFileSync(path.join(lib, rel), path.join(dir, rel))
  }
  writeFileEnsure(path.join(dir, 'package.json'), '{"type":"module"}\n')
  writeFileEnsure(path.join(dir, 'node_modules', '@deepseek-ai', 'dsh-session', 'package.json'), '{"type":"module","exports":"./index.js"}\n')
  writeFileEnsure(path.join(dir, 'node_modules', '@deepseek-ai', 'dsh-session', 'index.js'), 'export const SessionId = v => String(v)\n')
  writeFileEnsure(path.join(dir, 'chat.js'), CHAT_STUB)
  writeFileEnsure(path.join(dir, 'cq.js'), CQ_STUB)
  writeFileEnsure(path.join(dir, 'media.js'), `export function extForInboundName(){ return '.bin' }\nexport async function fileToBase64(){ return '' }\n`)
  writeFileEnsure(path.join(dir, 'stt.js'), `export function transcriptLabel(){ return '[语音]' }\n`)
  writeFileEnsure(path.join(dir, 'gif-sheet.js'), `export async function gifFramesNote(){ return '' }\n`)
  writeFileEnsure(path.join(dir, 'notices.js'), `export function resolveNoticeText(value, fallback){ return typeof value === 'string' ? value : fallback }\n`)
  writeFileEnsure(path.join(dir, 'errors.js'), `export function describeError(e){ return String(e?.message || e) }\n`)
  writeFileEnsure(path.join(dir, 'ref.js'), `export function failureRefSuffix(){ return '' }\nexport function isFailureRef(){ return false }\n`)
  writeFileEnsure(path.join(dir, 'trace.js'), `export const TRACE_REASONS = new Proxy({}, { get: (_t, k) => String(k) })\nexport function currentTrace(){ return undefined }\n`)
  const topic = await import(pathToFileURL(path.join(dir, 'group-topic.js')).href)
  const inbound = await import(pathToFileURL(path.join(dir, 'inbound.js')).href)
  const bystander = await import(pathToFileURL(path.join(dir, 'bystander.js')).href)
  const commands = await import(pathToFileURL(path.join(dir, 'commands.js')).href)
  return {
    dir,
    topic,
    InboundPipeline: inbound.InboundPipeline,
    normalizeOneBot11: inbound.normalizeOneBot11,
    GroupTopicBuffer: topic.GroupTopicBuffer,
    formatTopicBlock: topic.formatTopicBlock,
    GROUP_TOPIC_DEFAULTS: topic.GROUP_TOPIC_DEFAULTS,
    assignTopicRounds: topic.assignTopicRounds,
    escapeEnvelopeText: topic.escapeEnvelopeText,
    BystanderTracker: bystander.BystanderTracker,
    tryHandleCommand: commands.tryHandleCommand,
    STEER_ACCEPTED_NOTICE: commands.STEER_ACCEPTED_NOTICE,
  }
}

export async function loadR18ContextModules() {
  const sandbox = await loadR18ContextSandbox()
  const lifeMod = await loadLifeOwnerBridge()
  const ChatBridge = await loadChatBridge()
  const shared = await import(pathToFileURL(path.join(repoRoot, 'shared', 'qq-bridge-channel.mjs')).href)
  return { sandbox, lifeMod, ChatBridge, shared }
}

export function createR18ContextWorld({ modules, label = 'r18', dataDir = null, promptStyle = 'tag', config = {} } = {}) {
  const { sandbox, lifeMod, ChatBridge, shared } = modules
  const ownData = !dataDir
  const dir = dataDir || fs.mkdtempSync(path.join(os.tmpdir(), `r18-d09-${label}-`))
  const life = lifeMod.createQQOwnerBridge({
    dataDir: dir,
    getConfig: () => ({ masterEnabled: true, qqOwnerShareEnabled: true }),
    getOwnerId: () => OWNER,
    getVoice: () => '',
    logger: { warn() {} },
  })
  const channel = shared.createQQChannel()
  const detach = channel.attachBridge(life)
  const uninstall = shared.installQQChannel(channel, globalThis)
  const onebot = Object.create(ChatBridge.prototype)
  onebot.deps = { log: () => {}, config: { promptStyle, chatTailsEnabled: false, ...config }, policy: { lifeOwnerQQ: OWNER, adminUsers: [OWNER] } }
  onebot.registry = { chats: new Map(), bySession: new Map(), getSettings: () => ({}) }
  onebot.groupTopics = new sandbox.GroupTopicBuffer()
  onebot.bystander = new sandbox.BystanderTracker()
  onebot.proactiveTiers = new Map()
  onebot.tails = { push() {}, read: async () => [], drop() {} }
  onebot.injectRoundByChat = new Map()
  onebot.traceByChat = new Map()
  onebot.interim = { onNewUserTurn() {} }
  onebot._lifePendingTurns = new Map()
  onebot._lifeActiveTurns = new Map()
  onebot._lifeTurnSequence = 0
  onebot.prompts = { build: () => ({ extra: '__R18_BASE_PROMPT__', memoryText: '' }) }
  const chats = onebot.chats
  const quotes = new Map()
  const quoteCalls = []
  const sentNotices = []
  let lastDispatch = null
  let seq = 0
  const chatOf = chatId => {
    if (!chats.has(chatId)) {
      const c = {
        chatId, sessionId: 'sess-' + chatId, policy: 'default', busy: false, dispatchTimes: [], loopBuffer: [], loopPending: null,
        dispatchCount: 0, lastNickname: '', lastActivityAt: 0, hosts: [], steered: [], pendingTurnRoles: [], pendingTurnUserIds: [],
        agent: { status: 'idle', ctx: {}, followup(msg) { c.hosts.push(msg) }, steer(msg) { c.steered.push(msg) }, cancel() {} },
      }
      chats.set(chatId, c)
    }
    return chats.get(chatId)
  }
  onebot.ensureChat = async (chatId, nickname) => {
    const c = chatOf(chatId)
    if (nickname !== undefined && nickname !== '') c.lastNickname = nickname
    return c
  }
  onebot.sendToChat = async (chatId, text) => { sentNotices.push({ chatId, text }); return { ok: true } }
  onebot.startTyping = () => {}
  onebot.stopTyping = () => {}
  const world = { label, dataDir: dir, ownData, life, onebot, buffer: onebot.groupTopics, chats, quotes, quoteCalls, sentNotices, chatOf, get lastDispatch() { return lastDispatch } }
  const makeCommandCtx = style => ({
    config: { promptStyle: style, ...config },
    policy: { adminUsers: [OWNER] },
    isAdmin: userId => String(userId) === OWNER,
    log: () => {},
    getChat: chatId => chats.get(chatId),
    steerRunningTurn: (chatId, text) => onebot.steerMessage(chatId, text, { journalable: false, source: 'qq-steer' }),
    sendToChat: async (chatId, text) => { sentNotices.push({ chatId, text }); return { ok: true } },
    stopDeferredTracking: () => {},
    notices: { steerAccepted: false },
    configRef: () => onebot.deps.config,
  })
  const ctx = {
    config: { ignoreSelf: false, dedupWindowSeconds: 0, replyCountsAsMention: false, atAllCountsAsMention: false, requireMention: true, botQQ: BOT, wakeNamesAdmin: [], wakeNamesMember: [], rateLimitPerMinute: 0, promptStyle, restrictedMemberPrefix: false, ...config },
    policy: { adminUsers: [OWNER] },
    selfId: () => BOT,
    log: () => {},
    sweepIdleChats: async () => {},
    getChat: chatId => chats.get(chatId),
    media: { cleanupExpired: async () => {} },
    getSettings: () => ({}),
    tryHandleCommand: async (chatId, text, userId, nickname) => sandbox.tryHandleCommand(makeCommandCtx(promptStyle), chatId, text, userId, nickname),
    isSilenced: () => false,
    buildBody: async text => text,
    interceptQuestionAnswer: async () => false,
    interceptBusyTurn: (chatId, text, role, nickname, plain, message) => onebot.interceptBusyTurn(chatId, text, role, nickname, plain, message),
    rememberGroupMessage: (chatId, entry) => onebot.rememberGroupMessage(chatId, entry),
    getGroupTopicContext: (chatId, { excludeMessageId = '', nowMs = Date.now() } = {}) => onebot.getGroupTopicContext(chatId, { excludeMessageId, nowMs }),
    isGroupQuoteInWindow: (chatId, messageId) => onebot.isGroupQuoteInWindow(chatId, messageId),
    feedBystander: async (chatId, entry) => onebot.feedBystander(chatId, entry),
    expandQuote: async replyId => {
      quoteCalls.push(String(replyId))
      const q = quotes.get(String(replyId))
      return q ? `[引用 ${q.nickname || q.senderId}：${q.text}]` : ''
    },
    dispatchFollowup: async (chatId, final, role, nickname, options = {}) => {
      const chat = chatOf(chatId)
      const before = chat.hosts.length
      const ret = await onebot.dispatchFollowup(chatId, final, role, nickname, options)
      const hostMessage = chat.hosts.length > before ? chat.hosts[chat.hosts.length - 1] : undefined
      const item = { chatId, rawFinal: final, final: hostMessage?.content?.[0]?.text ?? final, role, nickname, message: options.message, hostMessage, ret, atMs: Date.now() }
      lastDispatch = item
      chat.dispatchCount += 1
      return item
    },
    call: async (action, params) => {
      if (action === 'get_msg') {
        const q = quotes.get(String(params.message_id))
        return { sender: { user_id: q ? String(q.senderId) : OWNER }, message_id: params.message_id }
      }
      return { ok: true }
    },
  }
  world.ctx = ctx
  world.pipeline = new sandbox.InboundPipeline(ctx)
  world.makeCommandCtx = makeCommandCtx
  world.seedQuote = (id, { senderId = BOT, nickname = '小满', text = '被引用内容' } = {}) => { quotes.set(String(id), { senderId, nickname, text }) }
  world.send = async (chatId, { senderId, nickname, text, atMs, messageId, mention = false, quoteId = null, rawMessage = null }) => {
    const segments = []
    let raw = rawMessage ?? text
    if (mention) { segments.push({ type: 'at', data: { qq: BOT } }); if (rawMessage === null) raw = `@小满 ${text}` }
    if (quoteId) segments.push({ type: 'reply', data: { id: quoteId } })
    const kind = chatId.startsWith('group:') ? 'group' : 'private'
    const event = {
      message_type: kind, self_id: Number(BOT), user_id: Number(senderId), message_id: messageId,
      time: Math.floor(atMs / 1000), raw_message: raw, message: segments,
      sender: { user_id: Number(senderId), nickname },
      ...(kind === 'group' ? { group_id: Number(chatId.split(':')[1]) } : {}),
    }
    lastDispatch = null
    await withNow(atMs, async () => {
      const normalized = sandbox.normalizeOneBot11(event)
      await world.pipeline.processInbound(normalized)
    })
    return lastDispatch
  }
  world.emitTurn = async ({ chatId, hostMessage, atMs, replies = [], capturePrompt = true, emitUserEvent = true, hostKind = null, hostText = null }) => {
    let captured = ''
    const hostId = hostMessage?.id || `r18-host-${++seq}`
    const replyItems = replies.map((text, k) => typeof text === 'string' ? { id: `r18-bub-${hostId}-${k + 1}`, text } : text)
    await withNow(atMs, async () => {
      if (emitUserEvent) {
        const source = hostKind !== null ? { kind: hostKind } : (hostMessage?.source ?? { kind: 'plugin:dsh-onebot' })
        const text = hostText !== null ? hostText : (hostMessage?.content?.[0]?.text ?? '')
        onebot._lifeTrackUser(chatId, { type: 'user/message', data: { id: hostId, source, content: [{ type: 'text', text }] } })
      }
      onebot._lifeActivateTurn(chatId)
      if (capturePrompt) captured = onebot._lifePromptContext(chatId)
      for (const item of replyItems) onebot._lifeTrackAssistant(chatId, { type: 'assistant/message', data: { message: { id: item.id, content: [{ type: 'text', text: item.text }] } } })
      onebot._lifeFinishTurn(chatId)
      await tick(25)
    })
    return { lifePromptAtTurnStart: captured }
  }
  world.snapshot = async (chatId, nowMs) => withNow(nowMs, async () => {
    const optsNow = onebot.groupTopicOptions()
    const result = onebot.groupTopics.build(chatId, { nowMs }, optsNow)
    const topicBlock = result ? sandbox.formatTopicBlock(result, 'tag') : ''
    const lifeBlock = onebot._lifePromptContext(chatId)
    const rawLife = life.groupContext(chatId)
    return { result, topicBlock, lifeBlock, rawLife }
  })
  world.queryGroupJournal = () => {
    const db = new DatabaseSync(path.join(dir, 'memory-policy', 'qq-bridge.sqlite'), { readOnly: true })
    try { return db.prepare('SELECT id, group_id, at, source, message_id, turn_key, round_key, user_text, assistant_text, redacted FROM group_journal ORDER BY id').all() } finally { db.close() }
  }
  world.queueLen = chatId => onebot._groupInboundMeta?.get(chatId)?.length ?? 0
  world.dispatchQueueLen = chatId => onebot._groupDispatchMeta?.get(chatId)?.length ?? 0
  world.rememberBotReply = (chatId, text, atMs, messageId) => withNow(atMs, () => onebot.rememberBotGroupMessage(chatId, { messageId, text }))
  world.stop = async ({ keepData = false } = {}) => {
    uninstall(); detach(); life.close(); await tick(20)
    if (!keepData && ownData) fs.rmSync(dir, { recursive: true, force: true })
  }
  try {
    const agentCtx = { tools: { register: () => () => {}, guard: () => () => {} }, systemPrompt: { section: spec => spec, on: () => {}, effect: () => {} }, on: () => {}, effect: () => {} }
    onebot.installChannelScope(agentCtx, GROUP_A)
  } catch { /* optional channel scope */ }
  return world
}
