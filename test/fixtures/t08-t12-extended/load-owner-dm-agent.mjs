// 离线加载真实 owner-dm-agent.mjs（overlay 原字节），宿主/上游工具函数在 vm 中显式注入。
// 用于验证 B站私信入口 processMessage 的真实身份门控，而非静态源码正则。
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import crypto from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const OWNER_DM_AGENT_STUBS = [
  'withReadReason', 'ROLE_DISCLOSURE_EXPRESSION', 'autonomousLifeSessionIntegration', 'readSessionIntegration',
  'sameAutonomousLifeSessionIntegration', 'boundedJson', 'boundedText', 'verifyLifeOutbound', 'lifeFactsFromOwnerReads',
  'validateOwnerAiTodo', 'relevantSearchVideo', 'verifyOutboundVideoLinks', 'unsupportedVideoAuthorship',
  'unsupportedVideoExperience', 'groundedOwnerAnswer', 'ownerRecallEvidence', 'normalizeRecallQueries',
  'normalizeVisualDetailSelection', 'confirmedSharePromptContext', 'confirmedShareReplyMatches', 'subagentActionMenu',
  'normalizeMessageBurst', 'messageBurstInstruction', 'deliverMessageBurst', 'createNaturalExpressionOpportunity',
  'normalizeTopicState', 'mayUnpromptedContinue', 'TOPIC_STATE_INSTRUCTION', 'ownerContactPolicy',
  'normalizeDmContinuation', 'dmContinuationPrompt', 'parseDmContinuationReply', 'ownerDmAwaitsAnswer',
  'ownerDmReciprocityInstruction', 'ownerDmLimitBackToBackQuestions', 'extractBiliShareLinks',
]

export async function loadOwnerDmAgent({ filePath, realisticBurst = false } = {}) {
  const file = filePath || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'overlay', 'dsh-dafeiyu-life', 'lib', 'owner-dm-agent.mjs')
  const src = fs.readFileSync(file, 'utf8')
    .split(/\r?\n/)
    .filter(line => !line.trimStart().startsWith('import ') && !line.trimStart().startsWith('export {'))
    .join('\n')
    .replace(/^export\s+/gm, '') + '\nglobalThis.createOwnerDmAgent = createOwnerDmAgent;'
  const context = vm.createContext({
    existsSync: fs.existsSync, lstatSync: fs.lstatSync, readFileSync: fs.readFileSync, renameSync: fs.renameSync,
    writeFileSync: fs.writeFileSync, mkdirSync: fs.mkdirSync, join: path.join,
    randomUUID: crypto.randomUUID, createHash: crypto.createHash, process: { pid: process.pid },
    console: { warn() {}, log() {} },
    withReadReason: (_reason, fn) => fn(),
    ROLE_DISCLOSURE_EXPRESSION: '【角色表达】',
    autonomousLifeSessionIntegration: () => ({ mode: 'autonomous-life', revision: 1 }),
    readSessionIntegration: get => get(),
    sameAutonomousLifeSessionIntegration: () => true,
    boundedJson: (v, n) => JSON.stringify(v ?? {}).slice(0, n || 20000),
    boundedText: (v, n) => String(v ?? '').slice(0, n),
    verifyLifeOutbound: () => ({ ok: true }),
    lifeFactsFromOwnerReads: () => [],
    validateOwnerAiTodo: () => ({ ok: false }),
    relevantSearchVideo: () => false,
    verifyOutboundVideoLinks: x => realisticBurst ? {ok:true} : x,
    unsupportedVideoAuthorship: () => false,
    unsupportedVideoExperience: () => false,
    groundedOwnerAnswer: () => '好。',
    ownerRecallEvidence: rows => Array.isArray(rows) ? rows : [],
    normalizeRecallQueries: q => Array.isArray(q) ? q : [],
    normalizeVisualDetailSelection: () => null,
    confirmedSharePromptContext: () => '',
    confirmedShareReplyMatches: () => false,
    subagentActionMenu: ({ tools = [] } = {}) => [{ action: 'reply' }, ...(Array.isArray(tools) ? tools : []).map(action => ({ action }))],
    normalizeMessageBurst: (list, opts = {}) => (Array.isArray(list) ? list : [list]).map(x => String(x ?? '').trim().slice(0, Number(opts.maxChars) || 450)).filter(Boolean).slice(0, Number(opts.maxMessages) || 3),
    messageBurstInstruction: () => '',
    deliverMessageBurst: async ({ messages = [], beforeSend, send, onConfirmed } = {}) => {
      let confirmed = 0
      const confirmedMessages = [], receipts = []
      for (let i = 0; i < messages.length; i++) {
        if (typeof beforeSend === 'function') {
          const b = await beforeSend({ text: messages[i], index: i })
          if (b && b.ok === false) return { status: confirmed ? 'partial' : 'not-sent', confirmed, confirmedMessages, receipts }
        }
        const r = await send({ text: messages[i], index: i })
        if (r && r.ok === false) break
        confirmed++
        confirmedMessages.push(messages[i])
        receipts.push('r-' + i)
        await onConfirmed?.({ text: messages[i], index: i, confirmed })
      }
      return { status: confirmed === messages.length ? 'confirmed' : confirmed ? 'partial' : 'not-sent', confirmed, confirmedMessages, receipts }
    },
    createNaturalExpressionOpportunity: () => ({ prepare: () => ({ ok: false, reason: 'stub-disabled' }) }),
    normalizeTopicState: s => String(s || 'open'),
    mayUnpromptedContinue: s => String(s || 'open') === 'open',
    TOPIC_STATE_INSTRUCTION: '',
    ownerContactPolicy: () => ({ startHour: 9, endHour: 22, cooldownMinutes: 240, dailyLimit: 2, silenceMinutes: 45 }),
    normalizeDmContinuation: () => null,
    dmContinuationPrompt: () => '',
    parseDmContinuationReply: () => null,
    ownerDmAwaitsAnswer: () => false,
    ownerDmReciprocityInstruction: () => '',
    ownerDmLimitBackToBackQuestions: x => Array.isArray(x) ? x : [],
    extractBiliShareLinks: () => [],
  })
  vm.runInContext(src, context)
  return { createOwnerDmAgent: context.createOwnerDmAgent, stubs: OWNER_DM_AGENT_STUBS }
}
