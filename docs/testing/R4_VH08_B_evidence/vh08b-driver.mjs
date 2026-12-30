// R4-VH08-B 独立验收驱动（验收者自写，非实施者测试文件）
// 加载真实 owner-dm-agent.mjs 字节（候选或基线），驱动真实 processMessage/considerSilence/processMessages。
// 输出观察事实 JSON；判定由 vh08b-check.mjs 按版本分别断言。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

const STUBS = [
  'withReadReason', 'ROLE_DISCLOSURE_EXPRESSION', 'autonomousLifeSessionIntegration', 'readSessionIntegration',
  'sameAutonomousLifeIntegration', 'sameAutonomousLifeSessionIntegration', 'boundedJson', 'boundedText',
  'verifyLifeOutbound', 'lifeFactsFromOwnerReads', 'validateOwnerAiTodo', 'relevantSearchVideo',
  'verifyOutboundVideoLinks', 'unsupportedVideoAuthorship', 'unsupportedVideoExperience',
  'groundedOwnerAnswer', 'ownerRecallEvidence', 'normalizeRecallQueries', 'normalizeVisualDetailSelection',
  'confirmedSharePromptContext', 'confirmedShareReplyMatches', 'subagentActionMenu',
  'normalizeMessageBurst', 'messageBurstInstruction', 'deliverMessageBurst', 'createNaturalExpressionOpportunity',
  'normalizeTopicState', 'mayUnpromptedContinue', 'TOPIC_STATE_INSTRUCTION', 'ownerContactPolicy',
  'normalizeDmContinuation', 'dmContinuationPrompt', 'parseDmContinuationReply', 'ownerDmAwaitsAnswer',
  'ownerDmReciprocityInstruction', 'ownerDmLimitBackToBackQuestions', 'extractBiliShareLinks',
]

// 真实上游 deliverMessageBurst 语义（node_modules @2.8.7 字节核对）：逐气泡 beforeSend -> send，confirmed 计数。
function realBurst({ messages = [], beforeSend, send, onConfirmed } = {}) {
  return (async () => {
    let confirmed = 0; const confirmedMessages = [], receipts = []
    for (let i = 0; i < messages.length; i++) {
      if (typeof beforeSend === 'function') {
        const gate = await beforeSend({ text: messages[i], index: i })
        if (gate === false || gate?.ok === false)
          return { status: confirmed ? 'partial' : 'not-sent', planned: messages.length, attempted: i, confirmed, confirmedMessages, receipts, stopReason: gate?.reason || 'blocked' }
      }
      let r
      try { r = await send({ text: messages[i], index: i }) } catch (e) {
        return { status: confirmed ? 'partial-unknown' : 'unknown', planned: messages.length, attempted: i + 1, confirmed, confirmedMessages, receipts, stopReason: String(e?.message || e) }
      }
      if (r !== true && r?.ok !== true)
        return { status: confirmed ? 'partial-unknown' : 'unknown', planned: messages.length, attempted: i + 1, confirmed, confirmedMessages, receipts, stopReason: r?.error || r?.reason || 'send-failed' }
      confirmed++; confirmedMessages.push(messages[i]); receipts.push('rcpt-' + i)
      await onConfirmed?.({ text: messages[i], index: i, confirmed })
    }
    return { status: 'confirmed', planned: messages.length, attempted: messages.length, confirmed, confirmedMessages, receipts }
  })()
}

export async function loadAgent(filePath) {
  const src = fs.readFileSync(filePath, 'utf8')
    .split(/\r?\n/)
    .filter(l => !l.trimStart().startsWith('import ') && !l.trimStart().startsWith('export {'))
    .join('\n').replace(/^export\s+/gm, '') + '\nglobalThis.createOwnerDmAgent = createOwnerDmAgent;'
  const context = vm.createContext({
    existsSync: fs.existsSync, lstatSync: fs.lstatSync, readFileSync: fs.readFileSync,
    renameSync: fs.renameSync, writeFileSync: fs.writeFileSync, mkdirSync: fs.mkdirSync,
    join: path.join, randomUUID: crypto.randomUUID, createHash: crypto.createHash,
    process: { pid: process.pid }, console: { warn() {}, log() {} },
    withReadReason: (_r, fn) => fn(),
    ROLE_DISCLOSURE_EXPRESSION: '【角色表达】',
    autonomousLifeSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }),
    readSessionIntegration: g => g(),
    sameAutonomousLifeSessionIntegration: () => true,
    sameAutonomousLifeIntegration: () => true,
    boundedJson: (v, n) => JSON.stringify(v ?? {}).slice(0, n || 20000),
    boundedText: (v, n) => String(v ?? '').slice(0, n),
    verifyLifeOutbound: () => ({ ok: true }),
    lifeFactsFromOwnerReads: () => [],
    validateOwnerAiTodo: () => ({ ok: false }),
    relevantSearchVideo: () => false,
    verifyOutboundVideoLinks: () => ({ ok: true }),
    unsupportedVideoAuthorship: () => false,
    unsupportedVideoExperience: () => false,
    groundedOwnerAnswer: () => '好。',
    ownerRecallEvidence: r => Array.isArray(r) ? r : [],
    normalizeRecallQueries: q => Array.isArray(q) ? q : [],
    normalizeVisualDetailSelection: () => null,
    confirmedSharePromptContext: () => '',
    confirmedShareReplyMatches: () => false,
    subagentActionMenu: ({ tools = [] } = {}) => [{ action: 'reply' }, ...tools.map(action => ({ action }))],
    normalizeMessageBurst: (list, o = {}) => (Array.isArray(list) ? list : [list]).map(x => String(x ?? '').trim().slice(0, Number(o.maxChars) || 450)).filter(Boolean).slice(0, Number(o.maxMessages) || 3),
    messageBurstInstruction: () => '',
    deliverMessageBurst: realBurst,
    createNaturalExpressionOpportunity: () => ({ prepare: () => ({ ok: false, reason: 'stub-disabled' }) }),
    normalizeTopicState: s => String(s || 'open'),
    mayUnpromptedContinue: s => String(s || 'open') === 'open',
    TOPIC_STATE_INSTRUCTION: '',
    ownerContactPolicy: () => ({ startHour: 0, endHour: 23, cooldownMinutes: 0, dailyLimit: 99, silenceMinutes: 0 }),
    normalizeDmContinuation: () => null,
    dmContinuationPrompt: () => '',
    parseDmContinuationReply: () => null,
    ownerDmAwaitsAnswer: () => false,
    ownerDmReciprocityInstruction: () => '',
    ownerDmLimitBackToBackQuestions: x => Array.isArray(x) ? x : [],
    extractBiliShareLinks: () => [],
  })
  vm.runInContext(src, context)
  return context.createOwnerDmAgent
}

const A = 'a1b2c3d4e5f60718', B = 'b1b2c3d4e5f60718', UID = '888888'

export function makeWorld({ filePath, mode }) {
  // mode: 'normal' | 'flip-tag' | 'flip-epoch' | 'flip-both'
  // flipPoint: 'model' | 'write' | 'probe' | 'after-first-confirmed' | 'between-groups' | 'never'
  return async ({ flipPoint = 'never', write = false, multi = false, silence = false,
    twoGroups = false, writeResult = { ok: true, summary: '已确认点赞' }, lateReceipt = false } = {}) => {
    const createOwnerDmAgent = await loadAgent(filePath)
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vh08b-'))
    let tag = A, epoch = 1, clock = Date.now()
    const sent = [], writes = [], projections = []
    let flipped = false
    const flip = () => { if (flipped) return; flipped = true;
      if (mode === 'flip-tag' || mode === 'flip-both') tag = B
      if (mode === 'flip-epoch' || mode === 'flip-both') epoch++ }
    const shouldFlip = p => mode !== 'normal' && flipPoint === p
    const cfg = { masterEnabled: true, dmWatch: true, ownerDmAgentEnabled: true, dmOwnerUid: UID,
      dmP6Enabled: true, dmP6MaxBubbles: 3, ownerDmActionsEnabled: true, ownerDmLikeEnabled: true,
      lifeAgentMode: 'active', ownerSpontaneousChatEnabled: true, ownerDmSilenceFollowupEnabled: true }
    const sentUnderForeignAccount = () => sent.filter(s => s.tag !== A || s.epoch !== 1)
    const agent = createOwnerDmAgent({
      dataDir, getConfig: () => cfg, getAccountTag: () => tag, getAccountEpoch: () => epoch, now: () => clock,
      invokeModel: async () => { if (shouldFlip('model')) flip();
        return JSON.stringify(write ? { action: 'like', bvid: 'BV1000000001' } : { action: 'reply', topicState: 'open', messages: multi ? ['第一条。', '第二条。'] : ['好呀。'], text: '好呀。' }) },
      executeRead: async () => ({ ok: true }),
      executeWrite: async (step) => { writes.push({ tag, epoch, isCurrentFn: typeof step.isCurrent === 'function', isCurrentNow: typeof step.isCurrent === 'function' ? step.isCurrent() : null }); if (shouldFlip('write')) flip(); return writeResult },      probeOwnerIncoming: async () => { if (shouldFlip('probe')) flip(); return [] },
      send: async ({ text }) => { const at = { text, tag, epoch }; if (shouldFlip('send')) flip(); sent.push(at); if (lateReceipt) return { ok: false, uncertain: true, error: 'wire-timeout' }; return { ok: true, receiptId: 'r-' + sent.length } },
      onConfirmedReply: async (e) => { projections.push({ kind: 'reply', flippedAtCall: flipped, currentNow: e.isCurrent ? e.isCurrent() : null }) },
      onPrivateExperience: async (e) => { projections.push({ kind: 'experience', flippedAtCall: flipped, currentNow: e.isCurrent ? e.isCurrent() : null }) },
      reserveOwnerContact: () => ({ ok: true }), settleOwnerContact: () => ({ ok: true }), logger: { warn() {} },
    })
    agent.primeInbox([])
    let result
    if (twoGroups) {
      const rs = await agent.processMessages([
        { incoming: true, senderUid: UID, messageId: 'm1', timestampMs: clock - 2000, text: '第一句' },
        { incoming: true, senderUid: UID, messageId: 'm2', timestampMs: clock - 1000, text: '第二句' },
      ])
      result = { batch: rs.map(r => ({ ok: r.ok, skipped: r.skipped, handled: r.handled })) }
    } else if (silence) {
      await agent.processMessage({ incoming: true, senderUid: UID, messageId: 'm0', timestampMs: clock - 4000, text: '在吗' })
      sent.length = 0; projections.length = 0; writes.length = 0
      clock += 60 * 60 * 1000
      result = await agent.considerSilence()
    } else {
      result = await agent.processMessage({ incoming: true, senderUid: UID, messageId: 'm1', timestampMs: clock - 1000, text: write ? '给 BV1000000001 点赞' : '今天有点累' })
    }
    fs.rmSync(dataDir, { recursive: true, force: true })
    return { sent, writes, projections, result, sentUnderForeignAccount: sentUnderForeignAccount() }
  }
}

export const PATHS = {
  candidate: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'candidate', 'overlay', 'dsh-dafeiyu-life', 'lib', 'owner-dm-agent.mjs'),
  baseline: path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'baseline-owner-dm-agent.mjs'),
}
