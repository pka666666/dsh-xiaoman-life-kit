// R14-D09-CONTEXT 离线沙箱：真实 group-topic.js / inbound.js / bridge.js / qq-owner-bridge.mjs / SQLite，
// 仅桩掉宿主适配器；零网络、零模型调用。用于候选验证测试与证据探针共用。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { loadLifeOwnerBridge, loadChatBridge } from './chat-bridge-sandbox.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..', '..')
const lib = path.join(repoRoot, 'overlay', 'dsh-onebot-qq', 'lib')

function writeFileEnsure(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

export async function loadQqCandidateSandbox() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r14-d09-qq-'))
  process.on('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }) } catch {} })
  for (const rel of ['group-topic.js', 'inbound.js']) {
    fs.copyFileSync(path.join(lib, rel), path.join(dir, rel))
  }
  for (const rel of ['group-followup.js', 'xiaoman-qq-authority.js', 'qq-agreement-owner-turn.js']) {
    fs.copyFileSync(path.join(lib, rel), path.join(dir, rel))
  }
  writeFileEnsure(path.join(dir, 'package.json'), '{"type":"module"}\n')
  writeFileEnsure(path.join(dir, 'media.js'), `export function extForInboundName(){ return '.bin' }\n`)
  writeFileEnsure(path.join(dir, 'stt.js'), `export function transcriptLabel(){ return '[语音]' }\n`)
  writeFileEnsure(path.join(dir, 'gif-sheet.js'), `export function gifFramesNote(){ return '' }\n`)
  writeFileEnsure(path.join(dir, 'notices.js'), `export function resolveNoticeText(){ return '' }\n`)
  writeFileEnsure(path.join(dir, 'errors.js'), `export function describeError(e){ return String(e?.message || e) }\n`)
  writeFileEnsure(path.join(dir, 'trace.js'), `export const TRACE_REASONS={quoteInvalidId:'quote_invalid_id',inboundReplyLookupFailed:'inbound_reply_lookup_failed',inboundReplyAuthorUnknown:'inbound_reply_author_unknown',inboundReplyOtherAuthor:'inbound_reply_other_author',inboundWakeName:'inbound_wake_name',quoteWindowBlocked:'quote_window_blocked'}; export function currentTrace(){ return null }\n`)
  writeFileEnsure(path.join(dir, 'chat.js'), `
export function buildChatId(kind, target) { return kind + ':' + target }
export function splitChatId(chatId) { const i = String(chatId).indexOf(':'); return { kind: String(chatId).slice(0, i), target: String(chatId).slice(i + 1) } }
export function classifyUserRole(userId, adminUsers = []) { return (adminUsers || []).map(String).includes(String(userId)) ? 'admin' : 'member' }
export function dmAllowed() { return true }
export function groupAllowed() { return true }
export function sanitizeNickname(nickname) {
  const printable = String(nickname ?? '').replace(/[\\u0000-\\u001f\\u007f-\\u009f<>&"']/g, '')
  const collapsed = printable.replace(/\\s+/g, ' ').trim()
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
  return '[' + formatClock(seconds) + ' ' + sanitizeNickname(nickname) + '(' + userId + ')·' + tier + ']' + mention + ' '
}
export const RESTRICTED_PREFIX = '[受限用户:仅问答] '
export function wrapUserMessage(content, userId, nickname, messageId) {
  const mid = messageId === undefined || messageId === '' ? '' : ' mid="' + sanitizeNickname(messageId) + '"'
  return '<user_message qq="' + String(userId ?? '') + '" nickname="' + sanitizeNickname(nickname ?? '') + '"' + mid + '>\\n' + content + '\\n</user_message>'
}
export function buildPlainDirectHeader() { return '【私聊】' }
export function buildPlainGroupHeader() { return '【群聊】' }
export function indentPlainBody(content) { return String(content).split('\\n').map(line => '　　' + line).join('\\n') }
export function wrapPlainMessage(header, content) { return header + '\\n' + indentPlainBody(content) }
`)
  writeFileEnsure(path.join(dir, 'cq.js'), `
export const cqUnescape = value => String(value ?? '')
export function detectExplicitMention(segments, raw, selfId = '', botQQ = '') {
  const ids = [selfId, botQQ].filter(Boolean).map(String)
  return Array.isArray(segments) && segments.some(s => s?.type === 'at' && ids.includes(String(s?.data?.qq)))
}
export function detectMention(segments, raw, selfId, botQQ) { return detectExplicitMention(segments, raw, selfId, botQQ) }
export function detectWakeName() { return false }
export function parseMessage(segments, raw) {
  const reply = Array.isArray(segments) ? segments.find(s => s?.type === 'reply') : undefined
  const text = String(raw ?? '').replace(/^@(小满|\\d+)\\s+/, '')
  return { text, media: [], replyId: reply?.data?.id, forwardId: undefined }
}
export function segmentText(segments, raw) { return String(raw ?? '').replace(/^@(小满|\\d+)\\s+/, '') }
export function stripLeadingBotMention(text) { return String(text ?? '').replace(/^@(小满|\\d+)\\s+/, '') }
`)
  const topic = await import(pathToFileURL(path.join(dir, 'group-topic.js')).href)
  const inbound = await import(pathToFileURL(path.join(dir, 'inbound.js')).href)
  return { dir, topic, InboundPipeline: inbound.InboundPipeline, normalizeOneBot11: inbound.normalizeOneBot11, GroupTopicBuffer: topic.GroupTopicBuffer, formatTopicBlock: topic.formatTopicBlock, GROUP_TOPIC_DEFAULTS: topic.GROUP_TOPIC_DEFAULTS, assignTopicRounds: topic.assignTopicRounds }
}

export const OWNER = '100001'
export const BOT = '999'
export const GROUP_A = 'group:91001'
export const GROUP_B = 'group:91002'
export const BASE_MS = new Date(2026, 11, 31, 11, 0, 0).getTime()
export const ROUND_GAP_MS = 2 * 60_000
export const STEP_MS = 5_000
export const tick = ms => new Promise(resolve => setTimeout(resolve, ms))
export async function withNow(ms, fn) { const real = Date.now; Date.now = () => ms; try { return await fn() } finally { Date.now = real } }
export const byteLen = s => Buffer.byteLength(String(s ?? ''), 'utf8')

export async function createCandidateModules() {
  const sandbox = await loadQqCandidateSandbox()
  const lifeMod = await loadLifeOwnerBridge()
  const ChatBridge = await loadChatBridge()
  const shared = await import(pathToFileURL(path.join(repoRoot, 'shared', 'qq-bridge-channel.mjs')).href)
  return { sandbox, lifeMod, ChatBridge, shared }
}

export function createWorld({ modules, label = 'r14', dataDir = null } = {}) {
  const { sandbox, lifeMod, ChatBridge, shared } = modules
  const ownData = !dataDir
  const dir = dataDir || fs.mkdtempSync(path.join(os.tmpdir(), `r14-d09-${label}-`))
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
  onebot.deps = { log: () => {}, config: {}, policy: { lifeOwnerQQ: OWNER, adminUsers: [OWNER] } }
  onebot.registry = { chats: new Map(), bySession: new Map() }
  onebot.groupTopics = new sandbox.GroupTopicBuffer()
  onebot._lifePendingTurns = new Map()
  onebot._lifeActiveTurns = new Map()
  onebot._lifeTurnSequence = 0
  const chats = new Map()
  const quotes = new Map()
  const quoteCalls = []
  let lastDispatch = null
  let botSeq = 0
  const chatOf = chatId => {
    if (!chats.has(chatId)) chats.set(chatId, { chatId, policy: 'default', busy: false, dispatchTimes: [], loopBuffer: [], loopPending: null, dispatchCount: 0 })
    return chats.get(chatId)
  }
  const opts = { enabled: true, ...sandbox.GROUP_TOPIC_DEFAULTS }
  // 使用真实 bridge 的配置读取（缺省字段由 GroupTopicBuffer 逐项兜底）。
  const effectiveOpts = () => onebot.groupTopicOptions()
  const ctx = {
    config: { ignoreSelf: false, dedupWindowSeconds: 0, replyCountsAsMention: false, atAllCountsAsMention: false, requireMention: true, botQQ: BOT, wakeNamesAdmin: [], wakeNamesMember: [], rateLimitPerMinute: 0, promptStyle: 'tag', restrictedMemberPrefix: false },
    policy: { adminUsers: [OWNER] },
    selfId: () => BOT,
    log: () => {},
    sweepIdleChats: async () => {},
    getChat: chatId => chatOf(chatId),
    media: { cleanupExpired: async () => {} },
    getSettings: () => ({}),
    tryHandleCommand: async () => false,
    isSilenced: () => false,
    buildBody: async text => text,
    interceptQuestionAnswer: async () => false,
    interceptBusyTurn: async () => false,
    rememberGroupMessage: (chatId, entry) => onebot.rememberGroupMessage(chatId, entry),
    getGroupTopicContext: (chatId, { excludeMessageId = '', nowMs = Date.now() } = {}) => {
      const result = onebot.groupTopics.build(chatId, { excludeMessageId, nowMs }, effectiveOpts())
      return result ? sandbox.formatTopicBlock(result, 'tag') : ''
    },
    isGroupQuoteInWindow: (chatId, messageId) => onebot.isGroupQuoteInWindow(chatId, messageId),
    dispatchFollowup: async (chatId, final, role, nickname, options = {}) => {
      const item = { chatId, final, role, nickname, message: options.message, atMs: Date.now() }
      lastDispatch = item
      chatOf(chatId).dispatchCount += 1
      return { ok: true }
    },
    expandQuote: async replyId => {
      quoteCalls.push(String(replyId))
      const q = quotes.get(String(replyId))
      return q ? `[引用 ${q.nickname || q.senderId}：${q.text}]` : ''
    },
    call: async (action, params) => {
      if (action === 'get_msg') {
        const q = quotes.get(String(params.message_id))
        return { sender: { user_id: q ? String(q.senderId) : OWNER }, message_id: params.message_id }
      }
      return { ok: true }
    },
  }
  const pipeline = new sandbox.InboundPipeline(ctx)
  const world = {
    label, dataDir: dir, ownData, life, onebot, buffer: onebot.groupTopics, opts, effectiveOpts, chats, quotes, pipeline, quoteCalls,
    get lastDispatch() { return lastDispatch },
    async send(chatId, { senderId, nickname, text, atMs, messageId, mention = false, quoteId = null }) {
      const segments = []
      let raw = text
      if (mention) { segments.push({ type: 'at', data: { qq: BOT } }); raw = `@小满 ${text}` }
      if (quoteId) segments.push({ type: 'reply', data: { id: quoteId } })
      const kind = chatId.startsWith('group:') ? 'group' : 'private'
      const event = { message_type: kind, self_id: Number(BOT), user_id: Number(senderId), message_id: messageId, time: Math.floor(atMs / 1000), raw_message: raw, message: segments, sender: { user_id: Number(senderId), nickname }, ...(kind === 'group' ? { group_id: Number(chatId.split(':')[1]) } : {}) }
      lastDispatch = null
      await withNow(atMs, async () => {
        const normalized = sandbox.normalizeOneBot11(event)
        await pipeline.processInbound(normalized)
      })
      return lastDispatch
    },
    async rememberBotReply(chatId, text, atMs, messageId = '') {
      const mid = messageId || `${label}-bot-${++botSeq}`
      await withNow(atMs, async () => {
        onebot.rememberBotGroupMessage(chatId, { messageId: mid, text })
      })
      return mid
    },
    /**
     * 走真实 ChatBridge 生命周期：user/message（携带最终入站文本）→ turn/start → 捕获本轮
     * Life prompt 上下文 → assistant/message（逐个气泡身份）→ turn/end 落 journal。
     */
    async recordLifecycle({ chatId, finalText, hostMessageId = '', replies = [], bubbleIds = [], atMs, capturePrompt = true }) {
      const hostId = hostMessageId || `${label}-host-${++botSeq}`
      const replyItems = replies.map((text, k) => typeof text === 'string' ? { id: bubbleIds[k] || `${label}-bubble-${hostId}-${k + 1}`, text } : text)
      let captured = ''
      await withNow(atMs, async () => {
        onebot._lifeTrackUser(chatId, { type: 'user/message', data: { id: hostId, source: { kind: 'plugin:dsh-onebot' }, content: [{ type: 'text', text: finalText }] } })
        onebot._lifeActivateTurn(chatId)
        if (capturePrompt) captured = onebot._lifePromptContext(chatId)
        for (const item of replyItems) {
          onebot._lifeTrackAssistant(chatId, { type: 'assistant/message', data: { message: { id: item.id, content: [{ type: 'text', text: item.text }] } } })
        }
        onebot._lifeFinishTurn(chatId)
        await tick(18)
      })
      return { lifePromptAtTurnStart: captured, assistantText: replyItems.map(x => x.text).join('\n') }
    },
    async snapshot(chatId, nowMs) {
      return withNow(nowMs, async () => {
        const optsNow = effectiveOpts()
        const result = onebot.groupTopics.build(chatId, { nowMs }, optsNow)
        const topicBlock = result ? sandbox.formatTopicBlock(result, 'tag') : ''
        const lifeBlock = onebot._lifePromptContext(chatId)
        const rawLife = life.groupContext(chatId)
        return { result, topicBlock, lifeBlock, rawLife }
      })
    },
    queryGroupJournal() {
      const db = new DatabaseSync(path.join(dir, 'memory-policy', 'qq-bridge.sqlite'), { readOnly: true })
      try { return db.prepare('SELECT id, group_id, at, source, message_id, turn_key, round_key, user_text, assistant_text, redacted FROM group_journal ORDER BY id').all() }
      finally { db.close() }
    },
    insertLegacyGroupRow({ chatId, at, userText, assistantText = '', redacted = false }) {
      const db = new DatabaseSync(path.join(dir, 'memory-policy', 'qq-bridge.sqlite'))
      try {
        db.prepare('INSERT INTO group_journal(group_id, at, redacted, categories, user_text, assistant_text, created_at) VALUES(?,?,?,?,?,?,?)')
          .run(chatId.slice(6), at, redacted ? 1 : 0, '[]', userText, assistantText, at)
      } finally { db.close() }
    },
    async stop({ keepData = false } = {}) {
      uninstall()
      detach()
      life.close()
      await tick(18)
      if (!keepData && ownData) fs.rmSync(dir, { recursive: true, force: true })
    },
    async close() {
      await world.stop({ keepData: false })
    },
  }
  return world
}

export function hasCanary(text, tag) { return String(text).includes(tag) }

export function roundsCovered(sandbox, entries, resultEntries) {
  const assigned = sandbox.assignTopicRounds(entries)
  const map = new Map(assigned.map(e => [e.n, e.round]))
  return [...new Set((resultEntries || []).map(e => map.get(e.n)).filter(Boolean))].sort((a, b) => a - b)
}

export function roundsOnePlusOne(count, { prefix = '普通', canaryPrefix = 'CANARY-1P1', repliesPerRound = 1 } = {}) {
  const rounds = []
  for (let i = 1; i <= count; i++) {
    const canary = i === 1 ? ` ${canaryPrefix}-R01-旧线索` : ''
    rounds.push({
      i,
      messages: [{ senderId: '200001', nickname: '群友甲', text: `第${i}轮${prefix}话题内容${canary}`, mention: true }],
      replies: Array.from({ length: repliesPerRound }, (_, k) => `第${i}轮回复${k + 1}`),
    })
  }
  return rounds
}
export function roundsBurst(count, { canaryPrefix = 'CANARY-BURST' } = {}) {
  const rounds = []
  for (let i = 1; i <= count; i++) {
    const canary = i === 1 ? ` ${canaryPrefix}-R01-旧线索` : ''
    rounds.push({
      i,
      messages: [
        { senderId: '200001', nickname: '群友甲', text: `连发第${i}轮-1${canary}` },
        { senderId: '200001', nickname: '群友甲', text: `连发第${i}轮-2 补充` },
        { senderId: '200001', nickname: '群友甲', text: `小满 第${i}轮怎么看`, mention: true },
      ],
      replies: [`第${i}轮回复甲`, `第${i}轮回复乙`],
    })
  }
  return rounds
}
export function roundsChatter(count, { canaryPrefix = 'CANARY-CHAT' } = {}) {
  const rounds = []
  for (let i = 1; i <= count; i++) {
    const canary = i === 1 ? ` ${canaryPrefix}-R01-旧线索` : ''
    rounds.push({
      i,
      messages: [{ senderId: i % 2 === 1 ? '200001' : '200002', nickname: i % 2 === 1 ? '群友甲' : '群友乙', text: `闲聊第${i}轮内容${canary}` }],
      replies: [],
    })
  }
  return rounds
}

export async function simulateRounds(world, { groupId, rounds, startMs, onDispatch, lifecycle = true }) {
  const dispatches = []
  for (const round of rounds) {
    let cursor = startMs + (round.i - 1) * ROUND_GAP_MS
    let triggered = null
    const msgIds = []
    for (const message of round.messages) {
      const atMs = cursor
      cursor += STEP_MS
      const mid = message.messageId || `${world.label}-${groupId.split(':')[1]}-r${round.i}-m${msgIds.length + 1}`
      msgIds.push(mid)
      if (message.quoteId && !world.quotes.has(String(message.quoteId))) world.quotes.set(String(message.quoteId), { senderId: BOT, nickname: '小满', text: message.quoteText || '被引用的小满回复' })
      const sent = await world.send(groupId, { senderId: message.senderId || '200001', nickname: message.nickname || '群友甲', text: message.text, atMs, messageId: mid, mention: message.mention === true, quoteId: message.quoteId || null })
      if (sent) triggered = { message, atMs, messageId: mid, final: sent.final, role: sent.role }
    }
    if (triggered && round.replies?.length) {
      let lifeInfo = { lifePromptAtTurnStart: '' }
      if (round.lifecycle !== false && lifecycle) {
        lifeInfo = await world.recordLifecycle({ chatId: groupId, finalText: triggered.final, hostMessageId: `host-${triggered.messageId}`, replies: round.replies, bubbleIds: round.bubbleIds, atMs: triggered.atMs })
      }
      let replyAt = cursor
      const bubbleIds = []
      for (let k = 0; k < round.replies.length; k++) {
        // OneBot/QQ 消息 ID 为数字；与字数场景一致，按世界内轮次稳定生成。
        const id = String(800000 + round.i * 10 + k + 1)
        bubbleIds.push(id)
        await world.rememberBotReply(groupId, round.replies[k], replyAt, id)
        replyAt += STEP_MS
      }
      const record = { round: round.i, messageId: triggered.messageId, atMs: triggered.atMs, final: triggered.final, replies: round.replies, bubbleIds, lifePromptAtTurnStart: lifeInfo.lifePromptAtTurnStart }
      dispatches.push(record)
      if (onDispatch) onDispatch(record)
    }
  }
  return { dispatches, endMs: startMs + rounds.length * ROUND_GAP_MS }
}

export function sceneMetrics(sandbox, world, chatId, snapshot, nowMs) {
  const entries = world.buffer.chats.get(chatId)?.entries ?? []
  const rounds = roundsCovered(sandbox, entries, snapshot.result?.entries)
  return {
    count: snapshot.result?.count ?? 0,
    rounds,
    roundCount: new Set(rounds).size,
    reportedRoundCount: snapshot.result?.roundCount ?? 0,
    boundary: snapshot.result?.boundary ?? null,
    topicChars: snapshot.topicBlock.length,
    topicBytes: byteLen(snapshot.topicBlock),
    lifeChars: snapshot.lifeBlock.length,
    lifeBytes: byteLen(snapshot.lifeBlock),
    rawLifeChars: snapshot.rawLife.length,
    totalChars: snapshot.topicBlock.length + snapshot.lifeBlock.length,
    totalBytes: byteLen(snapshot.topicBlock) + byteLen(snapshot.lifeBlock),
  }
}
