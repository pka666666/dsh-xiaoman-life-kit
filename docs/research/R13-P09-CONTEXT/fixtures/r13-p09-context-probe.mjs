#!/usr/bin/env node
// R13-P09-CONTEXT 隔离探针 / 测试夹具（合成数据；不连接真实 QQ、不调用模型、不联网）
// 运行：
//   set R13_P09_SOURCE=D:\path\to\wt-54
//   node docs/research/R13-P09-CONTEXT/fixtures/r13-p09-context-probe.mjs
// 可选：R13_P09_COMPARE=<C08 工作树>  R13_P09_OUT=<evidence 目录>
// 说明：探针只读指定源码快照（#54 04912042...），在临时目录里按真实模块字节搭最小宿主，
//       复现 QQ 侧 group-topic（user 消息前缀）与 Life 侧 group_journal（system prompt 附加）两条路径。

import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { registerHooks } from 'node:module'
import { DatabaseSync } from 'node:sqlite'
import { assignRounds, buildRoundWindow, dedupeGroupContextBlock } from './round-window-proposal.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const REPORT_ROOT = path.resolve(HERE, '..')
const REPO_ROOT = path.resolve(HERE, '..', '..', '..', '..')
const SOURCE = path.resolve(process.env.R13_P09_SOURCE || REPO_ROOT)
const COMPARE = process.env.R13_P09_COMPARE ? path.resolve(process.env.R13_P09_COMPARE) : null
const OUT_DIR = path.resolve(process.env.R13_P09_OUT || path.join(REPORT_ROOT, 'evidence'))
const SAMPLE_DIR = path.join(OUT_DIR, 'samples')
const FIXED = {
  pr54: '04912042fe1a2b79d5c2881859bbeaef72d54058',
  c08: 'cc63507703268756d1e9bd59f92fba08698e53ba',
  report67: '32914a2c6d062428f47153a3f45bd0bb84e925a6',
  expectedBlobs: {
    'overlay/dsh-onebot-qq/lib/group-topic.js': 'fd0ff23748acf44a4b074b2aa0a8490ed2a239e1',
    'overlay/dsh-onebot-qq/lib/inbound.js': 'fe5a3e31c2258c69e0fe266a65014b00e6ea616e',
    'overlay/dsh-onebot-qq/lib/bridge.js': 'b31550e9bec97229f1daaa0ac7113ceb6357c770',
    'overlay/dsh-onebot-qq/lib/prompt.js': '9364456c93f647c1e7aa945608daeb744d35bd8f',
    'overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs': 'b314678b5a44d3abc29d61c4d430fabd1176281b',
    'overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs': '7bf11e732fac250a4ffcf83d6c16b6ec2df6c8c6',
    'shared/qq-bridge-channel.mjs': 'a59d9cc7779360d1f14c28ccace7097ffadf0597',
  },
  identicalInC08: ['overlay/dsh-onebot-qq/lib/group-topic.js', 'overlay/dsh-onebot-qq/lib/inbound.js', 'overlay/dsh-onebot-qq/lib/prompt.js', 'overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs', 'overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs', 'shared/qq-bridge-channel.mjs'],
}
const OWNER = '100001'
const BOT = '999'
const GROUP_A = 'group:9100001'
const GROUP_B = 'group:9100002'
const BASE_MS = new Date(2026, 11, 31, 11, 0, 0).getTime() // 本地时间固定，避免跨时区输出漂移
const ROUND_GAP_MS = 2 * 60_000
const STEP_MS = 5_000

let networkCalls = 0
globalThis.fetch = async () => { networkCalls += 1; throw new Error('R13-P09 探针禁止联网') }

const assertLog = []
function check(name, fn) {
  try { fn(); assertLog.push({ name, ok: true }); console.log('PASS', name) }
  catch (error) { assertLog.push({ name, ok: false, error: String(error?.message || error) }); console.log('FAIL', name, '-', error?.message || error); throw error }
}
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex')
const gitBlob = buf => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex')
const byteLen = s => Buffer.byteLength(String(s ?? ''), 'utf8')
const tick = ms => new Promise(resolve => setTimeout(resolve, ms))
async function withNow(ms, fn) { const real = Date.now; Date.now = () => ms; try { return await fn() } finally { Date.now = real } }

// ---------------------------------------------------------------------------
// 源码完整性（固定对象：PR #54 主口径；C08 只读对照）
// ---------------------------------------------------------------------------
function sourceIntegrity() {
  const out = { source: SOURCE.replaceAll('\\', '/'), compare: COMPARE ? COMPARE.replaceAll('\\', '/') : null, fixedCommits: { pr54: FIXED.pr54, c08: FIXED.c08, report67: FIXED.report67 }, files: {} }
  for (const rel of Object.keys(FIXED.expectedBlobs)) {
    const buf = fs.readFileSync(path.join(SOURCE, rel))
    out.files[rel] = { bytes: buf.length, gitBlob: gitBlob(buf), sha256: sha256(buf), matchesPR54: gitBlob(buf) === FIXED.expectedBlobs[rel] }
  }
  if (COMPARE) {
    out.compareFiles = {}
    for (const rel of Object.keys(FIXED.expectedBlobs)) {
      const buf = fs.readFileSync(path.join(COMPARE, rel))
      out.compareFiles[rel] = { bytes: buf.length, gitBlob: gitBlob(buf), sha256: sha256(buf), identicalToPR54: gitBlob(buf) === out.files[rel].gitBlob }
    }
  }
  return out
}

// ---------------------------------------------------------------------------
// QQ 侧隔离沙箱：真实 group-topic.js + inbound.js + 只读最小契约桩
// ---------------------------------------------------------------------------
function writeFileEnsure(file, content) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content) }
function copyFromSource(rel, destRoot) {
  const dest = path.join(destRoot, rel)
  fs.mkdirSync(path.dirname(dest), { recursive: true })
  fs.copyFileSync(path.join(SOURCE, rel), dest)
}

async function loadQqSandbox(tmpRoot) {
  const dir = path.join(tmpRoot, 'qq')
  for (const rel of ['overlay/dsh-onebot-qq/lib/group-topic.js', 'overlay/dsh-onebot-qq/lib/inbound.js', 'overlay/dsh-onebot-qq/lib/group-followup.js', 'overlay/dsh-onebot-qq/lib/xiaoman-qq-authority.js', 'overlay/dsh-onebot-qq/lib/qq-agreement-owner-turn.js']) copyFromSource(rel, dir)
  writeFileEnsure(path.join(dir, 'package.json'), '{"type":"module"}\n')
  writeFileEnsure(path.join(dir, 'overlay/dsh-onebot-qq/lib/media.js'), `export function extForInboundName(){ return '.bin' }\n`)
  writeFileEnsure(path.join(dir, 'overlay/dsh-onebot-qq/lib/stt.js'), `export function transcriptLabel(){ return '[语音]' }\n`)
  writeFileEnsure(path.join(dir, 'overlay/dsh-onebot-qq/lib/gif-sheet.js'), `export function gifFramesNote(){ return '' }\n`)
  writeFileEnsure(path.join(dir, 'overlay/dsh-onebot-qq/lib/notices.js'), `export function resolveNoticeText(){ return '' }\n`)
  writeFileEnsure(path.join(dir, 'overlay/dsh-onebot-qq/lib/errors.js'), `export function describeError(e){ return String(e?.message || e) }\n`)
  writeFileEnsure(path.join(dir, 'overlay/dsh-onebot-qq/lib/trace.js'), `export const TRACE_REASONS={quoteInvalidId:'quote_invalid_id',inboundReplyLookupFailed:'inbound_reply_lookup_failed',inboundReplyAuthorUnknown:'inbound_reply_author_unknown',inboundReplyOtherAuthor:'inbound_reply_other_author',inboundWakeName:'inbound_wake_name'}; export function currentTrace(){ return null }\n`)
  writeFileEnsure(path.join(dir, 'overlay/dsh-onebot-qq/lib/chat.js'), `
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
  writeFileEnsure(path.join(dir, 'overlay/dsh-onebot-qq/lib/cq.js'), `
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
  const topic = await import(pathToFileURL(path.join(dir, 'overlay/dsh-onebot-qq/lib/group-topic.js')).href)
  const inbound = await import(pathToFileURL(path.join(dir, 'overlay/dsh-onebot-qq/lib/inbound.js')).href)
  return { dir, GroupTopicBuffer: topic.GroupTopicBuffer, formatTopicBlock: topic.formatTopicBlock, GROUP_TOPIC_DEFAULTS: topic.GROUP_TOPIC_DEFAULTS, InboundPipeline: inbound.InboundPipeline, normalizeOneBot11: inbound.normalizeOneBot11 }
}

// ---------------------------------------------------------------------------
// Life 侧真实 qq-owner-bridge + 真实 shared channel
// ---------------------------------------------------------------------------
async function loadShared() {
  return import(pathToFileURL(path.join(SOURCE, 'shared/qq-bridge-channel.mjs')).href)
}
async function loadLifeModule() {
  const libDir = path.join(SOURCE, 'overlay/dsh-dafeiyu-life/lib')
  const lifeUrl = pathToFileURL(libDir).href
  const sharedUrl = pathToFileURL(path.join(SOURCE, 'shared/qq-bridge-channel.mjs')).href
  const stub = 'data:text/javascript,' + encodeURIComponent('export function listLifeInterests(){ return [] }\nexport function normalizeCoreInterestTopics(list){ return Array.isArray(list) ? list : [] }\n')
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.includes('shared/qq-bridge-channel.mjs')) return { shortCircuit: true, url: sharedUrl }
      if (specifier === './life-interests.mjs' && String(context.parentURL || '').startsWith(lifeUrl)) return { shortCircuit: true, url: stub }
      return nextResolve(specifier, context)
    },
  })
  try { return await import(pathToFileURL(path.join(libDir, 'qq-owner-bridge.mjs')).href) }
  finally { hook.deregister() }
}
// 与 test/helpers/chat-bridge-sandbox.mjs 同思路：加载真实 bridge.js，仅替换与本夹具无关的导入
async function loadChatBridge() {
  const libDir = path.join(SOURCE, 'overlay/dsh-onebot-qq/lib')
  const bridgePath = path.join(libDir, 'bridge.js')
  const source = fs.readFileSync(bridgePath, 'utf8')
  const imports = [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)].map(m => ({ names: m[1].split(',').map(s => s.trim().split(/\s+as\s+/)[0].trim()).filter(Boolean), spec: m[2] }))
  const real = new Set(['./xiaoman-qq-authority.js', './qq-agreement-owner-turn.js', './qq-owner-agreement-tool.js'])
  const stubs = new Map()
  for (const item of imports) {
    if (item.spec.startsWith('node:') || real.has(item.spec)) continue
    const body = item.names.map(name => `export function ${name}() { throw Error("unexpected adapter: ${name}") }`).join('\n')
    stubs.set(item.spec, 'data:text/javascript,' + encodeURIComponent(body))
  }
  const sharedUrl = pathToFileURL(path.join(SOURCE, 'shared/qq-bridge-channel.mjs')).href
  const runtimeUrl = pathToFileURL(path.join(SOURCE, 'shared/runtime-context.mjs')).href
  const hook = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (specifier.endsWith('shared/qq-bridge-channel.mjs')) return { shortCircuit: true, url: sharedUrl }
      if (specifier.endsWith('shared/runtime-context.mjs')) return { shortCircuit: true, url: runtimeUrl }
      if (context.parentURL === pathToFileURL(bridgePath).href && stubs.has(specifier)) return { shortCircuit: true, url: stubs.get(specifier) }
      return nextResolve(specifier, context)
    },
  })
  try {
    const mod = await import(pathToFileURL(bridgePath).href)
    return mod.ChatBridge
  } finally { hook.deregister() }
}

// ---------------------------------------------------------------------------
// 世界：一个群/多群的 真实 InboundPipeline + 真实 GroupTopicBuffer + 真实 ChatBridge 生命周期 + 真实 Life bridge
// ---------------------------------------------------------------------------
function createWorld({ sandbox, lifeMod, shared, ChatBridge, label }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), `r13-p09-${label}-`))
  const life = lifeMod.createQQOwnerBridge({
    dataDir,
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
  const buffer = new sandbox.GroupTopicBuffer()
  const opts = { enabled: true, ...sandbox.GROUP_TOPIC_DEFAULTS }
  const chats = new Map()
  const quotes = new Map()
  let dispatched = []
  const chatOf = chatId => {
    if (!chats.has(chatId)) chats.set(chatId, { chatId, policy: 'default', dispatchTimes: [], loopBuffer: [], loopPending: null, dispatchCount: 0 })
    return chats.get(chatId)
  }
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
    rememberGroupMessage: (chatId, entry) => { buffer.remember(chatId, entry, opts, Date.now()) },
    getGroupTopicContext: (chatId, { excludeMessageId = '', nowMs = Date.now() } = {}) => {
      const result = buffer.build(chatId, { excludeMessageId, nowMs }, opts)
      return result ? sandbox.formatTopicBlock(result, 'tag') : ''
    },
    dispatchFollowup: async (chatId, final, role, nickname, options = {}) => {
      const item = { chatId, final, role, nickname, message: options.message }
      dispatched.push(item)
      chatOf(chatId).dispatchCount += 1
      return { ok: true }
    },
    expandQuote: async replyId => {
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
    label, dataDir, life, onebot, buffer, opts, chats, quotes, pipeline,
    get dispatched() { return dispatched },
    async send(chatId, { senderId, nickname, text, atMs, messageId, mention = false, quoteId = null }) {
      const segments = []
      let raw = text
      if (mention) { segments.push({ type: 'at', data: { qq: BOT } }); raw = `@小满 ${text}` }
      if (quoteId) segments.push({ type: 'reply', data: { id: quoteId } })
      const kind = chatId.startsWith('group:') ? 'group' : 'private'
      const event = { message_type: kind, self_id: Number(BOT), user_id: Number(senderId), message_id: messageId, time: Math.floor(atMs / 1000), raw_message: raw, message: segments, sender: { user_id: Number(senderId), nickname }, ...(kind === 'group' ? { group_id: Number(chatId.split(':')[1]) } : {}) }
      dispatched = []
      await withNow(atMs, async () => {
        const normalized = sandbox.normalizeOneBot11(event)
        await pipeline.processInbound(normalized)
      })
      return dispatched[0] || null
    },
    rememberBotReply(chatId, text, atMs) {
      buffer.remember(chatId, { messageId: '', atMs, userId: '', nickname: '小满', text, isSelf: true }, opts, atMs)
    },
    async recordLifeFromFinal(chatId, messageId, finalText, replies, atMs) {
      await withNow(atMs, async () => {
        onebot._lifeTrackUser(chatId, { data: { id: messageId, source: { kind: 'plugin:dsh-onebot' }, content: [{ type: 'text', text: finalText }] } })
        onebot._lifeActivateTurn(chatId)
        const state = onebot._lifeActiveTurns.get(chatId)
        if (state) state.replyParts.push(...replies)
        onebot._lifeFinishTurn(chatId)
        await tick(20)
      })
    },
    async snapshot(chatId, nowMs) {
      const result = buffer.build(chatId, { nowMs }, opts)
      const topicBlock = result ? sandbox.formatTopicBlock(result, 'tag') : ''
      const lifeBlock = life.groupContext(chatId)
      return { result, topicBlock, lifeBlock }
    },
    queryGroupJournal() {
      const db = new DatabaseSync(path.join(dataDir, 'memory-policy', 'qq-bridge.sqlite'), { readOnly: true })
      try { return db.prepare('SELECT id, group_id, at, user_text, assistant_text, redacted FROM group_journal ORDER BY id').all() }
      finally { db.close() }
    },
    async close() {
      uninstall()
      detach()
      life.close()
      await tick(20)
      fs.rmSync(dataDir, { recursive: true, force: true })
    },
  }
  return world
}

// ---------------------------------------------------------------------------
// 合成对话轮：simulateRounds 使用真实入站事件走 inbound.js → dispatch final → 小满气泡 → Life 生命周期
// ---------------------------------------------------------------------------
async function simulateRounds(world, { groupId, rounds, startMs, onDispatch }) {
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
      const sent = await world.send(groupId, { senderId: message.senderId || '2000001', nickname: message.nickname || '群友甲', text: message.text, atMs, messageId: mid, mention: message.mention === true, quoteId: message.quoteId || null })
      if (sent) triggered = { message, atMs, messageId: mid, final: sent.final, role: sent.role }
    }
    if (triggered && round.replies?.length) {
      let replyAt = cursor
      for (const reply of round.replies) {
        world.rememberBotReply(groupId, reply, replyAt)
        replyAt += STEP_MS
      }
      if (round.lifecycle !== false) await world.recordLifeFromFinal(groupId, triggered.messageId, triggered.final, round.replies, triggered.atMs)
      const record = { round: round.i, messageId: triggered.messageId, atMs: triggered.atMs, final: triggered.final, replies: round.replies }
      dispatches.push(record)
      if (onDispatch) onDispatch(record)
    }
  }
  return { dispatches, endMs: startMs + rounds.length * ROUND_GAP_MS }
}

function roundsOnePlusOne(count, { prefix = '普通', canaryPrefix = 'CANARY-1P1', repliesPerRound = 1 } = {}) {
  const rounds = []
  for (let i = 1; i <= count; i++) {
    const canary = i === 1 ? ` ${canaryPrefix}-R01-旧线索` : ''
    rounds.push({
      i,
      messages: [{ senderId: '2000001', nickname: '群友甲', text: `第${i}轮${prefix}话题内容${canary}`, mention: true }],
      replies: Array.from({ length: repliesPerRound }, (_, k) => `第${i}轮回复${k + 1}`),
    })
  }
  return rounds
}
function roundsBurst(count, { canaryPrefix = 'CANARY-BURST' } = {}) {
  const rounds = []
  for (let i = 1; i <= count; i++) {
    const canary = i === 1 ? ` ${canaryPrefix}-R01-旧线索` : ''
    rounds.push({
      i,
      messages: [
        { senderId: '2000001', nickname: '群友甲', text: `连发第${i}轮-1${canary}` },
        { senderId: '2000001', nickname: '群友甲', text: `连发第${i}轮-2 补充` },
        { senderId: '2000001', nickname: '群友甲', text: `小满 第${i}轮怎么看`, mention: true },
      ],
      replies: [`第${i}轮回复甲`, `第${i}轮回复乙`],
    })
  }
  return rounds
}
function roundsChatter(count, { canaryPrefix = 'CANARY-CHAT' } = {}) {
  const rounds = []
  for (let i = 1; i <= count; i++) {
    const canary = i === 1 ? ` ${canaryPrefix}-R01-旧线索` : ''
    rounds.push({
      i,
      messages: [{ senderId: i % 2 === 1 ? '2000001' : '2000002', nickname: i % 2 === 1 ? '群友甲' : '群友乙', text: `闲聊第${i}轮内容${canary}` }],
      replies: [],
    })
  }
  return rounds
}
function roundMap(entries) {
  const assigned = assignRounds(entries)
  return new Map(assigned.map(e => [e.n, e.round]))
}
function roundsCovered(entries, resultEntries) {
  const map = roundMap(entries)
  return [...new Set((resultEntries || []).map(e => map.get(e.n)).filter(Boolean))].sort((a, b) => a - b)
}
function hasCanary(text, tag) { return String(text).includes(tag) }
function sceneMetrics(world, chatId, snapshot, nowMs) {
  const entries = world.buffer.chats.get(chatId)?.entries ?? []
  const assigned = assignRounds(entries)
  const current = {
    count: snapshot.result?.count ?? 0,
    rounds: roundsCovered(entries, snapshot.result?.entries),
    roundCount: new Set(roundsCovered(entries, snapshot.result?.entries)).size,
    boundary: snapshot.result?.boundary ?? null,
    topicChars: snapshot.topicBlock.length,
    topicBytes: byteLen(snapshot.topicBlock),
    lifeChars: snapshot.lifeBlock.length,
    lifeBytes: byteLen(snapshot.lifeBlock),
    totalChars: snapshot.topicBlock.length + snapshot.lifeBlock.length,
    totalBytes: byteLen(snapshot.topicBlock) + byteLen(snapshot.lifeBlock),
  }
  const proposedResult = buildRoundWindow(entries, { maxRounds: 20, maxChars: world.opts.maxChars, gapMinutes: world.opts.gapMinutes, maxAgeMinutes: world.opts.maxAgeMinutes, nowMs })
  const proposedBlock = proposedResult ? world.formatTopic(proposedResult) : ''
  const dedupe = dedupeGroupContextBlock(proposedBlock, snapshot.lifeBlock)
  const proposed = {
    count: proposedResult?.count ?? 0,
    roundCount: proposedResult?.roundCount ?? 0,
    boundary: proposedResult?.boundary ?? null,
    topicChars: proposedBlock.length,
    topicBytes: byteLen(proposedBlock),
    lifeAfterDedupeChars: dedupe.text.length,
    lifeAfterDedupeBytes: byteLen(dedupe.text),
    lifeDroppedLines: dedupe.droppedLines,
    lifeBeforeChars: dedupe.beforeChars,
    totalChars: proposedBlock.length + dedupe.text.length,
    totalBytes: byteLen(proposedBlock) + byteLen(dedupe.text),
  }
  return { current, proposed, proposedBlock, proposedResult }
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
async function main() {
  fs.mkdirSync(SAMPLE_DIR, { recursive: true })
  const integrity = sourceIntegrity()
  check('source #54 key files match fixed blob hashes', () => {
    for (const [rel, info] of Object.entries(integrity.files)) assert.equal(info.matchesPR54, true, `blob mismatch: ${rel}`)
  })
  if (COMPARE) {
    check('C08 read-only compare: context path files identical to PR54; bridge.js differs only in non-context hunks', () => {
      for (const rel of FIXED.identicalInC08) assert.equal(integrity.compareFiles[rel].identicalToPR54, true, `C08 mismatch: ${rel}`)
      assert.equal(integrity.compareFiles['overlay/dsh-onebot-qq/lib/bridge.js'].identicalToPR54, false)
    })
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'r13-p09-sandbox-'))
  const sandbox = await loadQqSandbox(tmpRoot)
  const shared = await loadShared()
  // 复用上游 #54 的 test/helpers/chat-bridge-sandbox.mjs（只桩仓库外宿主依赖；shared 通道指向同一真实字节）
  const helper = await import(pathToFileURL(path.join(SOURCE, 'test/helpers/chat-bridge-sandbox.mjs')).href)
  const lifeMod = await helper.loadLifeOwnerBridge()
  const ChatBridge = await helper.loadChatBridge({ libDir: path.join(SOURCE, 'overlay/dsh-onebot-qq/lib') })
  const results = { meta: { generatedAt: new Date().toISOString(), node: process.version, source: integrity, fixed: FIXED, defaults: sandbox.GROUP_TOPIC_DEFAULTS, networkCalls, modelCalls: 0, note: '合成数据；零网络；零模型调用' }, scenarios: {}, volume: {}, assertions: assertLog }

  const newWorld = label => {
    const w = createWorld({ sandbox, lifeMod, shared, ChatBridge, label })
    w.formatTopic = result => sandbox.formatTopicBlock(result, 'tag')
    return w
  }
  const sampleFile = (name, content) => fs.writeFileSync(path.join(SAMPLE_DIR, name), content)

  // === S1: 恰好 20 轮 与 第 21 轮（1 条群友 + 1 条小满 的常规模式）===
  {
    const w = newWorld('s1')
    try {
      const startMs = BASE_MS
      await simulateRounds(w, { groupId: GROUP_A, rounds: roundsOnePlusOne(20), startMs })
      const snap20Ms = startMs + 20 * ROUND_GAP_MS
      const snap20 = await w.snapshot(GROUP_A, snap20Ms)
      const m20 = sceneMetrics(w, GROUP_A, snap20, snap20Ms)
      sampleFile('s1-20rounds-topic-block.txt', snap20.topicBlock + '\n')
      sampleFile('s1-20rounds-life-block.txt', snap20.lifeBlock + '\n')
      check('S1a 20 轮（1+1 模式）→ QQ 回溯块 40 条=20 轮，第 1 轮 canary 仍在；Life journal 20 行', () => {
        assert.equal(snap20.result.count, 40)
        assert.equal(m20.current.roundCount, 20)
        assert.deepEqual(m20.current.rounds, Array.from({ length: 20 }, (_, i) => i + 1))
        assert.equal(hasCanary(snap20.topicBlock, 'CANARY-1P1-R01'), true)
        const rows = w.queryGroupJournal()
        assert.equal(rows.length, 20)
        assert.match(snap20.lifeBlock, /本群自己的近期聊天记忆/)
      })

      // 追加第 21 轮
      await simulateRounds(w, { groupId: GROUP_A, rounds: roundsOnePlusOne(21).slice(20), startMs })
      const snap21Ms = startMs + 21 * ROUND_GAP_MS
      const snap21 = await w.snapshot(GROUP_A, snap21Ms)
      const m21 = sceneMetrics(w, GROUP_A, snap21, snap21Ms)
      sampleFile('s1-21rounds-topic-block.txt', snap21.topicBlock + '\n')
      sampleFile('s1-21rounds-life-block.txt', snap21.lifeBlock + '\n')
      check('S1b 21 轮（1+1 模式）→ 现有 maxMessages=40 巧合地留下第 2–21 轮，R01 消失；Life journal 裁剪为 20 行', () => {
        assert.equal(snap21.result.count, 40)
        assert.equal(m21.current.roundCount, 20)
        assert.equal(m21.current.rounds[0], 2)
        assert.equal(m21.current.rounds.at(-1), 21)
        assert.equal(hasCanary(snap21.topicBlock, 'CANARY-1P1-R01'), false)
        assert.equal(hasCanary(snap21.topicBlock, '第2轮普通话题内容'), true)
        const rows = w.queryGroupJournal()
        assert.equal(rows.length, 20)
        assert.equal(String(rows[0].user_text).includes('第2轮普通话题内容'), true)
        assert.equal(String(rows.at(-1).user_text).startsWith('[群聊话题回溯]'), true)
        // 360 字截断后，最新一行的真实提问（第 21 轮）反而没被写进 journal
        assert.equal(String(rows.at(-1).user_text).includes('第21轮普通话题内容'), false)
        // 物理删除最旧一行后，第 1 轮文本仍被后续行的回溯前缀夹带保留
        assert.equal(rows.slice(1).some(r => String(r.user_text).includes('第1轮普通话题内容')), true)
      })
      check('S1 参考适配：20 轮/21 轮两种快照均按轮计数为 20 轮，且内容与预期一致', () => {
        assert.equal(m20.proposed.roundCount, 20)
        assert.equal(m20.proposed.count, 40)
        assert.equal(hasCanary(m20.proposedBlock, 'CANARY-1P1-R01'), true)
        assert.equal(m21.proposed.roundCount, 20)
        assert.equal(m21.proposed.count, 40)
        assert.equal(hasCanary(m21.proposedBlock, 'CANARY-1P1-R01'), false)
        assert.equal(hasCanary(m21.proposedBlock, '第2轮普通话题内容'), true)
      })
      results.scenarios.S1 = {
        title: '恰好20轮与第21轮（1条群友+1条小满/轮）',
        snapshot20: { current: m20.current, proposed: m20.proposed },
        snapshot21: { current: m21.current, proposed: m21.proposed },
        canaries20: { current_has_R01: hasCanary(snap20.topicBlock, 'CANARY-1P1-R01'), proposed_has_R01: hasCanary(m20.proposedBlock, 'CANARY-1P1-R01') },
        canaries21: { current_has_R01: hasCanary(snap21.topicBlock, 'CANARY-1P1-R01'), current_has_R02: hasCanary(snap21.topicBlock, '第2轮普通话题内容'), proposed_has_R01: hasCanary(m21.proposedBlock, 'CANARY-1P1-R01'), proposed_has_R02: hasCanary(m21.proposedBlock, '第2轮普通话题内容') },
      }
      results.volume.S1 = { snapshot20: { current: m20.current, proposed: m20.proposed }, snapshot21: { current: m21.current, proposed: m21.proposed } }
    } finally { await w.close() }
  }

  // === S2a: 群友连发 3 条 + 小满 2 气泡（每轮 5 条）===
  {
    const w = newWorld('s2a')
    try {
      const startMs = BASE_MS
      await simulateRounds(w, { groupId: GROUP_A, rounds: roundsBurst(20), startMs })
      const snap20Ms = startMs + 20 * ROUND_GAP_MS
      const snap20 = await w.snapshot(GROUP_A, snap20Ms)
      const m20 = sceneMetrics(w, GROUP_A, snap20, snap20Ms)
      sampleFile('s2-burst-20rounds-topic-block.txt', snap20.topicBlock + '\n')
      check('S2a 连发 20 轮（每轮 3 条群友+2 条小满=5 条）→ 现有 maxMessages=40 只剩 8 轮，削掉 12 轮必要上下文', () => {
        assert.equal(snap20.result.count, 40)
        assert.equal(m20.current.roundCount, 8)
        assert.deepEqual(m20.current.rounds, Array.from({ length: 8 }, (_, i) => i + 13))
        assert.equal(hasCanary(snap20.topicBlock, 'CANARY-BURST-R01'), false)
        assert.equal(hasCanary(snap20.topicBlock, '连发第2轮-1'), false)
        assert.equal(m20.current.boundary, 'max-messages')
      })
      check('S2a 参考适配：最近 20 轮完整保留（100 条消息，含连发 3 条与小满 2 气泡）', () => {
        assert.equal(m20.proposed.roundCount, 20)
        assert.equal(m20.proposed.count, 100)
        assert.equal(m20.proposed.boundary, null)
        assert.equal(hasCanary(m20.proposedBlock, 'CANARY-BURST-R01'), true)
        assert.equal(hasCanary(m20.proposedBlock, '连发第2轮-1'), true)
      })

      await simulateRounds(w, { groupId: GROUP_A, rounds: roundsBurst(21).slice(20), startMs })
      const snap21Ms = startMs + 21 * ROUND_GAP_MS
      const snap21 = await w.snapshot(GROUP_A, snap21Ms)
      const m21 = sceneMetrics(w, GROUP_A, snap21, snap21Ms)
      sampleFile('s2-burst-21rounds-topic-block.txt', snap21.topicBlock + '\n')
      check('S2a 连发 21 轮 → 现有实现只留第 14–21 轮（8 轮），第 2–13 轮必要上下文缺失，但第 1 轮 canary 恰好不在', () => {
        assert.equal(snap21.result.count, 40)
        assert.equal(m21.current.roundCount, 8)
        assert.deepEqual(m21.current.rounds, [14, 15, 16, 17, 18, 19, 20, 21])
        assert.equal(hasCanary(snap21.topicBlock, 'CANARY-BURST-R01'), false)
        assert.equal(hasCanary(snap21.topicBlock, '连发第2轮-1'), false)
      })
      check('S2a 参考适配：21 轮窗口 = 第 2–21 轮（20 轮 / 100 条），第 1 轮出窗', () => {
        assert.equal(m21.proposed.roundCount, 20)
        assert.equal(m21.proposed.count, 100)
        assert.equal(m21.proposed.boundary, 'max-rounds')
        assert.equal(hasCanary(m21.proposedBlock, 'CANARY-BURST-R01'), false)
        assert.equal(hasCanary(m21.proposedBlock, '连发第2轮-1'), true)
      })
      check('S2a Life journal 入口：21 轮写入后 SQLite 只留最近 20 行（最旧行=第 2 轮），但旧轮文本仍被后续行的回溯前缀夹带', () => {
        const rows = w.queryGroupJournal()
        assert.equal(rows.length, 20)
        assert.equal(String(rows[0].user_text).startsWith('[群聊话题回溯]'), true)
        assert.equal(String(rows[0].user_text).includes('连发第1轮'), true)
        assert.equal(String(rows[0].user_text).includes('连发第2轮'), false) // 360 字截断连本轮提问都没写入
        assert.equal(String(rows.at(-1).user_text).startsWith('[群聊话题回溯]'), true)
        assert.equal(String(rows.at(-1).user_text).includes('连发第21轮'), false)
        assert.equal(rows.slice(1).some(r => String(r.user_text).includes('连发第1轮')), true)
        assert.equal(rows.slice(1).every(r => String(r.user_text).startsWith('[群聊话题回溯]')), true)
      })
      results.scenarios.S2a = {
        title: '群友连发3条 + 小满2气泡/轮',
        snapshot20: { current: m20.current, proposed: m20.proposed, canaries: { current_R01: hasCanary(snap20.topicBlock, 'CANARY-BURST-R01'), current_R02: hasCanary(snap20.topicBlock, '连发第2轮-1'), proposed_R01: hasCanary(m20.proposedBlock, 'CANARY-BURST-R01'), proposed_R02: hasCanary(m20.proposedBlock, '连发第2轮-1') } },
        snapshot21: { current: m21.current, proposed: m21.proposed, canaries: { current_R01: hasCanary(snap21.topicBlock, 'CANARY-BURST-R01'), current_R02: hasCanary(snap21.topicBlock, '连发第2轮-1'), proposed_R01: hasCanary(m21.proposedBlock, 'CANARY-BURST-R01'), proposed_R02: hasCanary(m21.proposedBlock, '连发第2轮-1') } },
      }
      results.volume.S2a = { snapshot20: { current: m20.current, proposed: m20.proposed }, snapshot21: { current: m21.current, proposed: m21.proposed } }
    } finally { await w.close() }
  }

  // === S2b: 纯群友闲聊 22 轮（无小满回复）→ 复现“超过20轮” ===
  {
    const w = newWorld('s2b')
    try {
      const startMs = BASE_MS
      await simulateRounds(w, { groupId: GROUP_A, rounds: roundsChatter(22), startMs })
      const snapMs = startMs + 22 * ROUND_GAP_MS
      const snap = await w.snapshot(GROUP_A, snapMs)
      const m = sceneMetrics(w, GROUP_A, snap, snapMs)
      sampleFile('s2b-chatter-22rounds-topic-block.txt', snap.topicBlock + '\n')
      check('S2b 22 轮纯群友闲聊（无小满）→ 现有 group-topic 默认把 22 轮全部放进上下文，第 1 轮 canary 仍在（复现超 20 轮）', () => {
        assert.equal(snap.result.count, 22)
        assert.equal(m.current.roundCount, 22)
        assert.equal(hasCanary(snap.topicBlock, 'CANARY-CHAT-R01'), true)
        assert.equal(snap.lifeBlock, '')
        assert.equal(w.queryGroupJournal().length, 0)
      })
      check('S2b 参考适配：只保留最近 20 轮（第 3–22 轮），第 1、2 轮出窗', () => {
        assert.equal(m.proposed.roundCount, 20)
        assert.equal(m.proposed.count, 20)
        assert.equal(m.proposed.boundary, 'max-rounds')
        assert.equal(hasCanary(m.proposedBlock, 'CANARY-CHAT-R01'), false)
        assert.equal(hasCanary(m.proposedBlock, '闲聊第2轮内容'), false)
        assert.equal(hasCanary(m.proposedBlock, '闲聊第3轮内容'), true)
      })
      results.scenarios.S2b = { title: '纯群友闲聊 22 轮（无小满回复）', current: m.current, proposed: m.proposed, canaries: { current_R01: hasCanary(snap.topicBlock, 'CANARY-CHAT-R01'), proposed_R01: hasCanary(m.proposedBlock, 'CANARY-CHAT-R01'), proposed_R03: hasCanary(m.proposedBlock, '闲聊第3轮内容') } }
      results.volume.S2b = { current: m.current, proposed: m.proposed }
    } finally { await w.close() }
  }

  // === S3: 小满回复、引用、话题切换 ===
  {
    const w = newWorld('s3')
    try {
      const startMs = BASE_MS
      const rounds = []
      for (let i = 1; i <= 8; i++) {
        rounds.push({ i, messages: [{ senderId: '2000002', nickname: '群友乙', text: `话题A第${i}轮内容${i === 1 ? ' CANARY-TOPIC-A-01' : ''}`, mention: true }], replies: [`A回复${i}-1`, `A回复${i}-2`] })
        if (i === 8) w.quotes.set('800001', { senderId: BOT, nickname: '小满', text: 'A回复8-1' })
      }
      rounds.push({ i: 9, messages: [{ senderId: '2000001', nickname: '群友甲', text: '换个话题：CANARY-TOPIC-B-09 周末去看展吗', quoteId: '800001' }], replies: ['B回复09'] })
      for (let i = 10; i <= 21; i++) rounds.push({ i, messages: [{ senderId: i % 2 === 0 ? '2000001' : '2000002', nickname: i % 2 === 0 ? '群友甲' : '群友乙', text: `话题B第${i}轮内容`, mention: true }], replies: [`B回复${i}`] })
      let quoteDispatch = null
      await simulateRounds(w, { groupId: GROUP_A, rounds, startMs, onDispatch: rec => { if (rec.round === 9) quoteDispatch = rec } })
      const snapMs = startMs + 21 * ROUND_GAP_MS
      const snap = await w.snapshot(GROUP_A, snapMs)
      const m = sceneMetrics(w, GROUP_A, snap, snapMs)
      sampleFile('s3-quote-topic-switch-round9-final.txt', quoteDispatch?.final || '')
      sampleFile('s3-quote-topic-switch-21rounds-topic-block.txt', snap.topicBlock + '\n')
      check('S3 引用触发：引用小满消息无需显式 @ 也能触发本轮，final 带引用展开与话题B新内容', () => {
        assert.ok(quoteDispatch, 'round 9 should dispatch via quote')
        assert.match(quoteDispatch.final, /\[引用 小满：A回复8-1\]/)
        assert.match(quoteDispatch.final, /换个话题：CANARY-TOPIC-B-09 周末去看展吗/)
        assert.match(quoteDispatch.final, /小满/)
      })
      check('S3 21 轮含 2 气泡回复与引用后：现有 maxMessages=40 只从第 4 轮中间切入，第 2–4 轮必要上下文缺失；第 1 轮话题A旧线索不在', () => {
        assert.equal(snap.result.count, 40)
        assert.equal(m.current.roundCount, 18)
        assert.equal(m.current.boundary, 'max-messages')
        assert.equal(m.current.rounds[0], 4)
        assert.equal(hasCanary(snap.topicBlock, 'CANARY-TOPIC-A-01'), false)
        assert.equal(hasCanary(snap.topicBlock, '话题A第2轮内容'), false)
        assert.equal(hasCanary(snap.topicBlock, '话题B第21轮内容'), true)
      })
      check('S3 参考适配：最近 20 轮 = 第 2–21 轮完整保留；话题切换/引用所在轮与旧话题 2–8 轮都在窗口内，第 1 轮出窗', () => {
        assert.equal(m.proposed.roundCount, 20)
        assert.equal(m.proposed.count, 47)
        assert.equal(m.proposed.boundary, 'max-rounds')
        assert.equal(hasCanary(m.proposedBlock, 'CANARY-TOPIC-A-01'), false)
        assert.equal(hasCanary(m.proposedBlock, '话题A第2轮内容'), true)
        assert.equal(hasCanary(m.proposedBlock, '换个话题：CANARY-TOPIC-B-09 周末去看展吗'), true)
        assert.equal(hasCanary(m.proposedBlock, '话题B第21轮内容'), true)
      })
      check('S3 实际 Life 生命周期：第 9 轮（引用触发/话题切换）写入 group_journal 的 user_text 以“[群聊话题回溯]”开头，当前问题因 360 字截断未写入', () => {
        const rows = w.queryGroupJournal()
        assert.equal(rows.length, 20) // 21 rounds -> trimmed to last 20 (rounds 2..21)
        const row9 = rows[7] // rows[0] is round 2
        assert.ok(row9, 'round 9 row should exist')
        assert.equal(String(row9.user_text).startsWith('[群聊话题回溯]'), true)
        assert.equal(String(row9.user_text).slice(0, 80).includes('现在有人在群里找你'), true)
        assert.equal(String(row9.user_text).includes('换个话题：CANARY-TOPIC-B-09'), false)
      })
      results.scenarios.S3 = {
        title: '小满多气泡回复、引用触发、话题切换',
        quoteDispatch: { round: 9, sameFinalMatchesQuote: /\[引用 小满：A回复8-1\]/.test(quoteDispatch?.final || ''), finalHead: (quoteDispatch?.final || '').slice(0, 400) },
        snapshot21: { current: m.current, proposed: m.proposed, canaries: { current_A01: hasCanary(snap.topicBlock, 'CANARY-TOPIC-A-01'), current_A02: hasCanary(snap.topicBlock, '话题A第2轮内容'), proposed_A01: hasCanary(m.proposedBlock, 'CANARY-TOPIC-A-01'), proposed_A02: hasCanary(m.proposedBlock, '话题A第2轮内容'), proposed_B09: hasCanary(m.proposedBlock, '换个话题：CANARY-TOPIC-B-09 周末去看展吗'), proposed_B21: hasCanary(m.proposedBlock, '话题B第21轮内容') } },
      }
      results.volume.S3 = { current: m.current, proposed: m.proposed }
    } finally { await w.close() }
  }

  // === S4: 跨群 / 私聊 / 群聊隔离 ===
  {
    const w = newWorld('s4')
    try {
      const startMs = BASE_MS
      for (const [chatId, text, sender] of [[GROUP_A, 'A群QQ话题线索 QQ-A-701', '2000001'], [GROUP_B, 'B群QQ话题线索 QQ-B-702', '2000002']]) {
        await w.send(chatId, { senderId: sender, nickname: sender === '2000001' ? '群友甲' : '群友乙', text, atMs: startMs, messageId: `iso-${chatId.slice(-1)}-1` })
      }
      await w.life.recordGroupTurn({ chatId: GROUP_A, userText: 'A群Life线索 LIFE-A-703', assistantText: 'A群回复', at: startMs + 1 })
      await w.life.recordGroupTurn({ chatId: GROUP_B, userText: 'B群Life线索 LIFE-B-704', assistantText: 'B群回复', at: startMs + 2 })
      await w.life.recordOwnerTurn({ chatId: `private:${OWNER}`, messageId: 'p-1', userText: '主人私聊线索 PRIVATE-705', assistantText: '私聊回复', at: startMs + 3 })
      // 再给 A 群一条带 Life 的内容用于确认 ChatBridge._lifePromptContext
      const snapA = await w.snapshot(GROUP_A, startMs + 10_000)
      const snapB = await w.snapshot(GROUP_B, startMs + 10_000)
      const lifeA = w.life.groupContext(GROUP_A, 100_000)
      const lifeB = w.life.groupContext(GROUP_B, 100_000)
      const lifePrivateOwner = w.life.getPromptContext({ chatId: `private:${OWNER}` })
      const lifePrivateStranger = w.life.getPromptContext({ chatId: 'private:100002' })
      const lifeAll = w.life.lifeContext()
      const bridgePromptA = w.onebot._lifePromptContext(GROUP_A)
      const bridgePromptPrivate = w.onebot._lifePromptContext(`private:${OWNER}`)
      const sqlGroups = w.queryGroupJournal()
      sampleFile('s4-isolation-groupA-topic-block.txt', snapA.topicBlock + '\n')
      sampleFile('s4-isolation-groupA-life-block.txt', lifeA + '\n')
      sampleFile('s4-isolation-owner-private-context.txt', lifePrivateOwner + '\n')
      check('S4 跨群/私聊隔离（QQ 回溯块、Life 群 journal、owner 私聊、ChatBridge 注入点）', () => {
        assert.equal(hasCanary(snapA.topicBlock, 'QQ-A-701'), true)
        assert.equal(hasCanary(snapA.topicBlock, 'QQ-B-702'), false)
        assert.equal(hasCanary(snapB.topicBlock, 'QQ-A-701'), false)
        assert.equal(hasCanary(snapB.topicBlock, 'QQ-B-702'), true)
        assert.equal(hasCanary(lifeA, 'LIFE-A-703'), true)
        assert.equal(hasCanary(lifeA, 'LIFE-B-704'), false)
        assert.equal(hasCanary(lifeA, 'PRIVATE-705'), false)
        assert.equal(hasCanary(lifeB, 'LIFE-B-704'), true)
        assert.equal(hasCanary(lifeB, 'LIFE-A-703'), false)
        assert.equal(hasCanary(lifeB, 'PRIVATE-705'), false)
        assert.equal(hasCanary(lifePrivateOwner, 'LIFE-A-703'), false)
        assert.equal(hasCanary(lifePrivateOwner, 'LIFE-B-704'), false)
        assert.equal(lifePrivateOwner.includes('life 共享角色与生活状态'), true)
        assert.equal(lifePrivateStranger, '')
        assert.equal(hasCanary(lifeAll, 'PRIVATE-705'), true)
        assert.equal(hasCanary(lifeAll, 'LIFE-A-703'), false)
        assert.equal(hasCanary(lifeAll, 'LIFE-B-704'), false)
        assert.equal(hasCanary(bridgePromptA, 'LIFE-A-703'), true)
        assert.equal(hasCanary(bridgePromptA, 'PRIVATE-705'), false)
        assert.equal(hasCanary(bridgePromptA, 'LIFE-B-704'), false)
        assert.equal(bridgePromptPrivate.includes('life 共享角色与生活状态'), true)
        assert.equal(hasCanary(bridgePromptPrivate, 'LIFE-A-703'), false)
        assert.equal(hasCanary(bridgePromptPrivate, 'LIFE-B-704'), false)
        const countA = sqlGroups.filter(r => r.group_id === GROUP_A.slice(6)).length
        const countB = sqlGroups.filter(r => r.group_id === GROUP_B.slice(6)).length
        assert.equal(countA, 1)
        assert.equal(countB, 1)
      })
      results.scenarios.S4 = {
        title: '跨群 / 私聊 / 群聊隔离',
        checks: { topicA_A701: hasCanary(snapA.topicBlock, 'QQ-A-701'), topicA_B702: hasCanary(snapA.topicBlock, 'QQ-B-702'), lifeA_A703: hasCanary(lifeA, 'LIFE-A-703'), lifeA_B704: hasCanary(lifeA, 'LIFE-B-704'), lifeA_PRIVATE705: hasCanary(lifeA, 'PRIVATE-705'), ownerLifeContextHasPrivate705: hasCanary(lifeAll, 'PRIVATE-705'), ownerLifeContextHasGroupA: hasCanary(lifeAll, 'LIFE-A-703'), privatePromptHeaderOnly: lifePrivateOwner.includes('life 共享角色与生活状态') && !hasCanary(lifePrivateOwner, 'LIFE-A-703'), strangerPrivateEmpty: lifePrivateStranger === '', sqlGroupCounts: { A: sqlGroups.filter(r => r.group_id === GROUP_A.slice(6)).length, B: sqlGroups.filter(r => r.group_id === GROUP_B.slice(6)).length } },
        isolated: true,
      }
    } finally { await w.close() }
  }

  // === S5: 同一对话重复注入（实际生命周期 vs 干净 journal 基线）+ 去重 ===
  {
    const wActual = newWorld('s5-actual')
    try {
      const startMs = BASE_MS
      const rounds = roundsOnePlusOne(8, { canaryPrefix: 'CANARY-DEDUPE' })
      const { dispatches } = await simulateRounds(wActual, { groupId: GROUP_A, rounds, startMs })
      // 第 9 轮实际召唤：真实 inbound final + 之前 8 轮的 Life groupContext（turn 结束前读取）
      const snapMs = startMs + 8 * ROUND_GAP_MS
      const snap = await wActual.snapshot(GROUP_A, snapMs)
      const summonAt = snapMs
      const summon = await wActual.send(GROUP_A, { senderId: '2000001', nickname: '群友甲', text: '第9轮召唤 看看重复', atMs: summonAt, messageId: 's5-summon-9', mention: true })
      const lifeBeforeSummon = wActual.life.groupContext(GROUP_A)
      const dedupeActual = dedupeGroupContextBlock(snap.topicBlock, lifeBeforeSummon)
      sampleFile('s5-actual-round9-final.txt', summon?.final || '')
      sampleFile('s5-actual-topic-block.txt', snap.topicBlock + '\n')
      sampleFile('s5-actual-life-block.txt', lifeBeforeSummon + '\n')
      sampleFile('s5-dedupe-after.txt', dedupeActual.text || '（去重后为空）\n')
      const rows = wActual.queryGroupJournal()
      check('S5 实际生命周期：第 2–8 轮写入 group_journal 的 user_text 均以“[群聊话题回溯]”开头（把回溯块当成群友原文），Life groupContext 4 行（650 字上限）全是回溯题头、不含真实群聊内容；去重 4 行后为空', () => {
        assert.equal(rows.length, 8)
        assert.equal(rows.slice(1).every(r => String(r.user_text).startsWith('[群聊话题回溯]')), true)
        assert.equal(rows.slice(1).every(r => String(r.user_text).includes('现在有人在群里找你')), true)
        const lines = lifeBeforeSummon.split('\n').filter(l => l.startsWith('- '))
        assert.equal(lines.length, 4)
        assert.equal(lines.every(l => l.includes('[群聊话题回溯] 现在有人在群里找你')), true)
        assert.equal(lifeBeforeSummon.includes('第8轮普通话题内容'), false)
        assert.equal(dedupeActual.droppedLines, 4)
        assert.equal(dedupeActual.keptLines, 0)
        assert.equal(dedupeActual.text, '')
        assert.ok(summon?.final.includes('第9轮召唤 看看重复'))
        assert.ok(summon?.final.includes('第8轮普通话题内容'))
      })
      results.scenarios.S5_actual = {
        title: '实际生命周期（final 进入 Life journal）',
        journalRows: rows.length,
        rowsWithTopicHeader: rows.filter(r => String(r.user_text).startsWith('[群聊话题回溯]')).length,
        sampleRowUserText: String(rows[7]?.user_text || '').slice(0, 260),
        lifeBlockChars: lifeBeforeSummon.length,
        lifeBlockLines: 4,
        duplicateDroppedLines: dedupeActual.droppedLines,
        dedupeAfterChars: dedupeActual.text.length,
        lifeContainsRealGroupText: lifeBeforeSummon.includes('第8轮普通话题内容'),
      }
      results.volume.S5_actual = { topicChars: snap.topicBlock.length, topicBytes: byteLen(snap.topicBlock), lifeChars: lifeBeforeSummon.length, lifeBytes: byteLen(lifeBeforeSummon), totalBefore: snap.topicBlock.length + lifeBeforeSummon.length, totalBeforeBytes: byteLen(snap.topicBlock) + byteLen(lifeBeforeSummon), afterDedupe: snap.topicBlock.length + dedupeActual.text.length, afterDedupeBytes: byteLen(snap.topicBlock) + byteLen(dedupeActual.text) }
    } finally { await wActual.close() }

    // 干净 journal 基线：直接向 Life 写与 QQ 相同的轮文本（现有单测用法），量化语义重复
    const wClean = newWorld('s5-clean')
    try {
      const startMs = BASE_MS
      const rounds = roundsOnePlusOne(8, { canaryPrefix: 'CANARY-DEDUPE-CLEAN' })
      // 只走 QQ 侧入站，不触发 Life 生命周期，避免脏数据；再手工写入干净 Life 行
      for (const round of rounds) {
        for (let k = 0; k < round.messages.length; k++) {
          const m = round.messages[k]
          await wClean.send(GROUP_A, { senderId: m.senderId, nickname: m.nickname, text: m.text, atMs: startMs + (round.i - 1) * ROUND_GAP_MS, messageId: `clean-r${round.i}-m${k + 1}-${Date.now()}`, mention: false })
        }
        // 上面未 mention 不会 dispatch；手工补记小满回复到 buffer 与 Life
        const replyAt = startMs + (round.i - 1) * ROUND_GAP_MS + 10_000
        wClean.rememberBotReply(GROUP_A, round.replies[0], replyAt)
        await wClean.life.recordGroupTurn({ chatId: GROUP_A, userText: round.messages[0].text, assistantText: round.replies[0], at: startMs + (round.i - 1) * ROUND_GAP_MS })
      }
      const snapMs = startMs + 8 * ROUND_GAP_MS
      const snap = await wClean.snapshot(GROUP_A, snapMs)
      const lifeClean = wClean.life.groupContext(GROUP_A)
      const dedupeClean = dedupeGroupContextBlock(snap.topicBlock, lifeClean)
      const dedupeFallback = dedupeGroupContextBlock('', lifeClean)
      sampleFile('s5-clean-life-block.txt', lifeClean + '\n')
      sampleFile('s5-clean-topic-block.txt', snap.topicBlock + '\n')
      sampleFile('s5-clean-dedupe-after.txt', dedupeClean.text || '（去重后为空）\n')
      check('S5 干净 journal 基线：Life 6 行全部是 QQ 回溯块里已出现的同一批轮次（6 轮语义重复），去重后 6 行全删；topic 为空时保留 Life 兜底', () => {
        const lines = lifeClean.split('\n').filter(l => l.startsWith('- '))
        assert.equal(lines.length, 6)
        assert.equal(dedupeClean.droppedLines, 6)
        assert.equal(dedupeClean.keptLines, 0)
        assert.equal(dedupeClean.text, '')
        assert.ok(lifeClean.includes('第8轮普通话题内容'))
        assert.ok(snap.topicBlock.includes('第8轮普通话题内容'))
        assert.equal(dedupeFallback.text, lifeClean)
        assert.equal(dedupeFallback.droppedLines, 0)
      })
      results.scenarios.S5_clean = {
        title: '干净 journal 基线（Life 行文本 = 原文）',
        topicChars: snap.topicBlock.length,
        lifeBlockChars: lifeClean.length,
        duplicateTurns: 6,
        duplicateDroppedLines: dedupeClean.droppedLines,
        dedupeAfterChars: dedupeClean.text.length,
        dedupeRatio: `${dedupeClean.droppedLines}/6`,
        topicBlockHasAllSix: true,
      }
      results.volume.S5_clean = { topicChars: snap.topicBlock.length, topicBytes: byteLen(snap.topicBlock), lifeChars: lifeClean.length, lifeBytes: byteLen(lifeClean), totalBefore: snap.topicBlock.length + lifeClean.length, totalBeforeBytes: byteLen(snap.topicBlock) + byteLen(lifeClean), afterDedupe: snap.topicBlock.length + dedupeClean.text.length, afterDedupeBytes: byteLen(snap.topicBlock) + byteLen(dedupeClean.text), savedChars: lifeClean.length, savedBytes: byteLen(lifeClean) }
    } finally { await wClean.close() }
  }

  // 写证据
  results.assertions = assertLog
  results.fixedMeta = { fixedCommits: FIXED, sourceIntegrity: integrity }
  fs.writeFileSync(path.join(OUT_DIR, 'r13-p09-results.json'), JSON.stringify(results, null, 2) + '\n')
  fs.writeFileSync(path.join(OUT_DIR, 'source-integrity.json'), JSON.stringify(integrity, null, 2) + '\n')
  console.log(`\nDONE: ${assertLog.length} checks passed; networkCalls=${networkCalls}; modelCalls=0`)
  console.log(`evidence -> ${path.join(OUT_DIR, 'r13-p09-results.json')}`)
  fs.rmSync(tmpRoot, { recursive: true, force: true })
}

main().catch(error => { console.error('PROBE FAILED:', error); process.exitCode = 1 })
