#!/usr/bin/env node
// R14-D09-CONTEXT 候选隔离探针（合成数据；零网络；零模型调用）。
// 复用真实 overlay group-topic.js / inbound.js / bridge.js / qq-owner-bridge.mjs / qq-durable-store.mjs，
// 覆盖 F1–F4、候选口径 A、联合 20 轮、引用越界、重启/历史污染、跨群/私聊与字符/字节量测。
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  createCandidateModules, createWorld, simulateRounds, sceneMetrics, hasCanary, byteLen,
  roundsOnePlusOne, roundsBurst, roundsChatter,
  OWNER, BOT, GROUP_A, GROUP_B, BASE_MS, ROUND_GAP_MS, STEP_MS, withNow,
} from '../../../../test/helpers/r14-d09-context-sandbox.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const OUT_DIR = path.resolve(process.env.R14_D09_OUT || path.join(HERE, '..', 'evidence'))
const SAMPLE_DIR = path.join(OUT_DIR, 'samples')
const REPO_ROOT = path.resolve(HERE, '..', '..', '..', '..')
let networkCalls = 0
globalThis.fetch = async () => { networkCalls += 1; throw new Error('R14-D09 探针禁止联网') }
const assertLog = []
function check(name, fn) {
  try { fn(); assertLog.push({ name, ok: true }); console.log('PASS', name) }
  catch (error) { assertLog.push({ name, ok: false, error: String(error?.message || error) }); console.log('FAIL', name, '-', error?.message || error); throw error }
}
const sha256 = buf => crypto.createHash('sha256').update(buf).digest('hex')
const gitBlob = buf => crypto.createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex')
const KEY_FILES = [
  'overlay/dsh-onebot-qq/lib/group-topic.js',
  'overlay/dsh-onebot-qq/lib/inbound.js',
  'overlay/dsh-onebot-qq/lib/trace.js',
  'overlay/dsh-onebot-qq/lib/bridge.js',
  'overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs',
  'overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs',
]
function sourceManifest() {
  const files = {}
  for (const rel of KEY_FILES) {
    const buf = fs.readFileSync(path.join(REPO_ROOT, rel))
    files[rel] = { bytes: buf.length, gitBlob: gitBlob(buf), sha256: sha256(buf) }
  }
  return { root: REPO_ROOT.replaceAll('\\', '/'), files }
}
const sampleFile = (name, content) => fs.writeFileSync(path.join(SAMPLE_DIR, name), content)

const modules = await createCandidateModules()
const { sandbox, lifeMod } = modules
const results = {
  meta: {
    task: 'R14-D09-CONTEXT', generatedAt: new Date().toISOString(), node: process.version,
    source: sourceManifest(), networkCalls, modelCalls: 0,
    note: '合成数据；零网络；零模型调用；字符/字节为实测字符串长度，不推断真实 Token 节省',
  },
  assertions: assertLog, scenarios: {}, volume: {}, newChecks: {},
}

fs.mkdirSync(SAMPLE_DIR, { recursive: true })

check('R14-C01 候选源码清单可读且默认 maxRounds=20；未新增模型调用入口', () => {
  const m = sourceManifest()
  assert.equal(Object.keys(m.files).length, KEY_FILES.length)
  assert.equal(sandbox.GROUP_TOPIC_DEFAULTS.maxRounds, 20)
  assert.equal(typeof sandbox.assignTopicRounds, 'function')
  const bridgeSrc = fs.readFileSync(path.join(REPO_ROOT, 'overlay/dsh-onebot-qq/lib/bridge.js'), 'utf8')
  assert.equal(/invokeModel|generateText|fetch\(/.test(bridgeSrc.replace(/invokeModel\(prompt, 1600\)/g, '')), false)
})

function metricsOf(w, chatId, snap, nowMs) {
  return sceneMetrics(sandbox, w, chatId, snap, nowMs)
}

// --- S1: 20 / 21 轮（1+1） ---
{
  const w = createWorld({ modules, label: 'r14-probe-s1' })
  try {
    const startMs = BASE_MS
    await simulateRounds(w, { groupId: GROUP_A, rounds: roundsOnePlusOne(20), startMs })
    const snap20Ms = startMs + 20 * ROUND_GAP_MS
    const snap20 = await w.snapshot(GROUP_A, snap20Ms)
    const m20 = metricsOf(w, GROUP_A, snap20, snap20Ms)
    sampleFile('s1-20rounds-topic-block.txt', snap20.topicBlock + '\n')
    sampleFile('s1-20rounds-life-block.txt', snap20.lifeBlock + '\n')
    check('R14-C02 S1a 20轮（1+1）→ QQ 40条/20轮含第1轮 canary，Life 联合段 0 行，journal 20 行干净正文', () => {
      assert.equal(m20.count, 40)
      assert.equal(m20.roundCount, 20)
      assert.equal(m20.reportedRoundCount, 20)
      assert.equal(m20.boundary, null)
      assert.equal(hasCanary(snap20.topicBlock, 'CANARY-1P1-R01-旧线索'), true)
      assert.equal(snap20.lifeBlock, '')
      const rows = w.queryGroupJournal()
      assert.equal(rows.length, 20)
      for (const row of rows) {
        assert.equal(String(row.user_text).includes('[群聊话题回溯]'), false)
        assert.equal(String(row.user_text).includes('现在有人在群里找你'), false)
        assert.equal(row.source, 'qq-group-inbound')
        assert.notEqual(row.message_id, '')
        assert.notEqual(row.turn_key, '')
        assert.notEqual(row.round_key, '')
      }
      assert.equal(rows[0].user_text, '第1轮普通话题内容 CANARY-1P1-R01-旧线索')
      assert.equal(rows.at(-1).user_text, '第20轮普通话题内容')
    })
    await simulateRounds(w, { groupId: GROUP_A, rounds: roundsOnePlusOne(21).slice(20), startMs })
    const snap21Ms = startMs + 21 * ROUND_GAP_MS
    const snap21 = await w.snapshot(GROUP_A, snap21Ms)
    const m21 = metricsOf(w, GROUP_A, snap21, snap21Ms)
    sampleFile('s1-21rounds-topic-block.txt', snap21.topicBlock + '\n')
    sampleFile('s1-21rounds-life-block.txt', snap21.lifeBlock + '\n')
    check('R14-C03 S1b 21轮（1+1）→ QQ 第2–21轮/40条/20轮，第1轮出窗，Life不重复，journal最新行为第21轮正文', () => {
      assert.equal(m21.count, 40)
      assert.equal(m21.roundCount, 20)
      assert.deepEqual(m21.rounds, Array.from({ length: 20 }, (_, i) => i + 2))
      assert.equal(m21.boundary, 'max-rounds')
      assert.equal(hasCanary(snap21.topicBlock, 'CANARY-1P1-R01-旧线索'), false)
      assert.equal(hasCanary(snap21.topicBlock, '第2轮普通话题内容'), true)
      assert.equal(hasCanary(snap21.topicBlock, '第21轮普通话题内容'), true)
      assert.equal(snap21.lifeBlock, '')
      const rows = w.queryGroupJournal()
      assert.equal(rows.length, 20)
      assert.equal(rows[0].user_text, '第2轮普通话题内容')
      assert.equal(rows.at(-1).user_text, '第21轮普通话题内容')
      assert.equal(rows.every(r => !String(r.user_text).includes('第1轮普通话题内容')), true)
    })
    results.scenarios.S1 = { snapshot20: m20, snapshot21: m21 }
    results.volume.S1 = { snapshot20: { topicChars: snap20.topicBlock.length, topicBytes: byteLen(snap20.topicBlock), lifeChars: snap20.lifeBlock.length, lifeBytes: byteLen(snap20.lifeBlock), totalChars: m20.totalChars, totalBytes: m20.totalBytes }, snapshot21: { topicChars: snap21.topicBlock.length, topicBytes: byteLen(snap21.topicBlock), lifeChars: snap21.lifeBlock.length, lifeBytes: byteLen(snap21.lifeBlock), totalChars: m21.totalChars, totalBytes: m21.totalBytes } }
  } finally { await w.close() }
}

// --- S2a: 连发 + 多气泡 20 / 21 轮 ---
{
  const w = createWorld({ modules, label: 'r14-probe-s2a' })
  try {
    const startMs = BASE_MS
    await simulateRounds(w, { groupId: GROUP_A, rounds: roundsBurst(20), startMs })
    const snap20Ms = startMs + 20 * ROUND_GAP_MS
    const snap20 = await w.snapshot(GROUP_A, snap20Ms)
    const m20 = metricsOf(w, GROUP_A, snap20, snap20Ms)
    sampleFile('s2-burst-20rounds-topic-block.txt', snap20.topicBlock + '\n')
    sampleFile('s2-burst-20rounds-life-block.txt', snap20.lifeBlock + '\n')
    check('R14-C04 S2a 连发20轮（3群友+2气泡=5条/轮）→ 100条/20轮全保留，无 max-messages 截断，Life不重复', () => {
      assert.equal(m20.count, 100)
      assert.equal(m20.roundCount, 20)
      assert.equal(m20.boundary, null)
      assert.equal(hasCanary(snap20.topicBlock, 'CANARY-BURST-R01-旧线索'), true)
      assert.equal(hasCanary(snap20.topicBlock, '连发第2轮-1'), true)
      assert.equal(hasCanary(snap20.topicBlock, '第20轮回复甲'), true)
      assert.equal(hasCanary(snap20.topicBlock, '第20轮回复乙'), true)
      assert.equal(snap20.lifeBlock, '')
    })
    await simulateRounds(w, { groupId: GROUP_A, rounds: roundsBurst(21).slice(20), startMs })
    const snap21Ms = startMs + 21 * ROUND_GAP_MS
    const snap21 = await w.snapshot(GROUP_A, snap21Ms)
    const m21 = metricsOf(w, GROUP_A, snap21, snap21Ms)
    sampleFile('s2-burst-21rounds-topic-block.txt', snap21.topicBlock + '\n')
    sampleFile('s2-burst-21rounds-life-block.txt', snap21.lifeBlock + '\n')
    check('R14-C05 S2a 连发21轮 → 第2–21轮/100条/20轮，boundary=max-rounds，第1轮出窗，第2轮连发与多气泡完整', () => {
      assert.equal(m21.count, 100)
      assert.equal(m21.roundCount, 20)
      assert.deepEqual(m21.rounds, Array.from({ length: 20 }, (_, i) => i + 2))
      assert.equal(m21.boundary, 'max-rounds')
      assert.equal(hasCanary(snap21.topicBlock, 'CANARY-BURST-R01-旧线索'), false)
      assert.equal(hasCanary(snap21.topicBlock, '连发第2轮-1'), true)
      assert.equal(hasCanary(snap21.topicBlock, '小满 第21轮怎么看'), true)
      assert.equal(snap21.lifeBlock, '')
    })
    check('R14-C06 S2a Life journal 入口：21轮仅留最近20行，每行仅当前消息正文+实际多气泡回复，不夹带旧轮', () => {
      const rows = w.queryGroupJournal()
      assert.equal(rows.length, 20)
      assert.equal(rows[0].user_text, '小满 第2轮怎么看')
      assert.equal(rows.at(-1).user_text, '小满 第21轮怎么看')
      assert.equal(rows.at(-1).assistant_text, '第21轮回复甲 第21轮回复乙')
      assert.equal(rows.every(r => !String(r.user_text).includes('[群聊话题回溯]') && !String(r.user_text).includes('第1轮')), true)
      const outBubbles = w.buffer.chats.get(GROUP_A).entries.filter(e => e.isSelf)
      assert.equal(outBubbles.length, 42)
      assert.equal(new Set(outBubbles.map(e => e.messageId)).size, 42)
      assert.equal(outBubbles.every(e => e.source === 'qq-bot-outbound'), true)
    })
    results.scenarios.S2a = { snapshot20: m20, snapshot21: m21 }
    results.volume.S2a = { snapshot20: { topicChars: snap20.topicBlock.length, topicBytes: byteLen(snap20.topicBlock), lifeChars: snap20.lifeBlock.length, lifeBytes: byteLen(snap20.lifeBlock), totalChars: m20.totalChars, totalBytes: m20.totalBytes }, snapshot21: { topicChars: snap21.topicBlock.length, topicBytes: byteLen(snap21.topicBlock), lifeChars: snap21.lifeBlock.length, lifeBytes: byteLen(snap21.lifeBlock), totalChars: m21.totalChars, totalBytes: m21.totalBytes } }
  } finally { await w.close() }
}

// --- S2b: 纯群友闲聊 22 轮 ---
{
  const w = createWorld({ modules, label: 'r14-probe-s2b' })
  try {
    const startMs = BASE_MS
    const { dispatches } = await simulateRounds(w, { groupId: GROUP_A, rounds: roundsChatter(22), startMs })
    const nowMs = startMs + 22 * ROUND_GAP_MS
    const snap = await w.snapshot(GROUP_A, nowMs)
    const m = metricsOf(w, GROUP_A, snap, nowMs)
    sampleFile('s2b-chatter-22rounds-topic-block.txt', snap.topicBlock + '\n')
    check('R14-C07 S2b 22轮纯闲聊（无小满）→ 第3–22轮/20条，第1、2轮出窗；无虚构回复、无 journal 写入', () => {
      assert.equal(dispatches.length, 0)
      assert.equal(m.count, 20)
      assert.equal(m.roundCount, 20)
      assert.equal(m.boundary, 'max-rounds')
      assert.equal(hasCanary(snap.topicBlock, 'CANARY-CHAT-R01-旧线索'), false)
      assert.equal(hasCanary(snap.topicBlock, '闲聊第2轮内容'), false)
      assert.equal(hasCanary(snap.topicBlock, '闲聊第3轮内容'), true)
      assert.equal(hasCanary(snap.topicBlock, '闲聊第22轮内容'), true)
      assert.equal(w.buffer.chats.get(GROUP_A).entries.every(e => e.isSelf === false), true)
      assert.equal(snap.lifeBlock, '')
      assert.equal(w.queryGroupJournal().length, 0)
    })
    results.scenarios.S2b = m
    results.volume.S2b = { topicChars: snap.topicBlock.length, topicBytes: byteLen(snap.topicBlock), lifeChars: snap.lifeBlock.length, lifeBytes: byteLen(snap.lifeBlock), totalChars: m.totalChars, totalBytes: m.totalBytes }
  } finally { await w.close() }
}

// --- S3: 引用 / 话题切换 / 21 轮 ---
{
  const w = createWorld({ modules, label: 'r14-probe-s3' })
  try {
    const startMs = BASE_MS
    const rounds = []
    for (let i = 1; i <= 8; i++) {
      rounds.push({ i, messages: [{ senderId: '200002', nickname: '群友乙', text: `话题A第${i}轮内容${i === 1 ? ' CANARY-TOPIC-A-01' : ''}`, mention: true }], replies: [`A回复${i}-1`, `A回复${i}-2`] })
      if (i === 8) w.quotes.set('800081', { senderId: BOT, nickname: '小满', text: 'A回复8-1' })
    }
    rounds.push({ i: 9, messages: [{ senderId: '200001', nickname: '群友甲', text: '换个话题：CANARY-TOPIC-B-09 周末去看展吗', quoteId: '800081' }], replies: ['B回复09'] })
    for (let i = 10; i <= 21; i++) rounds.push({ i, messages: [{ senderId: i % 2 === 0 ? '200001' : '200002', nickname: i % 2 === 0 ? '群友甲' : '群友乙', text: `话题B第${i}轮内容`, mention: true }], replies: [`B回复${i}`] })
    let quoteDispatch = null
    await simulateRounds(w, { groupId: GROUP_A, rounds, startMs, onDispatch: rec => { if (rec.round === 9) quoteDispatch = rec } })
    const nowMs = startMs + 21 * ROUND_GAP_MS
    const snap = await w.snapshot(GROUP_A, nowMs)
    const m = metricsOf(w, GROUP_A, snap, nowMs)
    sampleFile('s3-quote-topic-switch-round9-final.txt', quoteDispatch?.final || '')
    sampleFile('s3-quote-topic-switch-21rounds-topic-block.txt', snap.topicBlock + '\n')
    check('R14-C08 S3 引用触发：引用小满消息无需 @ 触发本轮，final 带引用展开与话题B新内容', () => {
      assert.ok(quoteDispatch)
      assert.equal(w.quoteCalls.length, 1)
      assert.match(quoteDispatch.final, /\[引用 小满：A回复8-1\]/)
      assert.match(quoteDispatch.final, /换个话题：CANARY-TOPIC-B-09 周末去看展吗/)
    })
    check('R14-C09 S3 21轮含多气泡/引用切换：第2–21轮/47条/20轮完整，话题A2–8在窗口内，第1轮出窗，Life不重复', () => {
      assert.equal(snap.result.count, 47)
      assert.equal(m.roundCount, 20)
      assert.equal(m.boundary, 'max-rounds')
      assert.equal(hasCanary(snap.topicBlock, 'CANARY-TOPIC-A-01'), false)
      assert.equal(hasCanary(snap.topicBlock, '话题A第2轮内容'), true)
      assert.equal(hasCanary(snap.topicBlock, '换个话题：CANARY-TOPIC-B-09 周末去看展吗'), true)
      assert.equal(hasCanary(snap.topicBlock, '话题B第21轮内容'), true)
      assert.equal(snap.lifeBlock, '')
    })
    check('R14-C10 S3 实际 Life 生命周期：第9轮 journal 为当前切话题问题+引用，不含回溯块/旧话题', () => {
      const rows = w.queryGroupJournal()
      assert.equal(rows.length, 20)
      const row9 = rows.find(r => String(r.user_text).includes('CANARY-TOPIC-B-09'))
      assert.ok(row9)
      assert.equal(String(row9.user_text).includes('[群聊话题回溯]'), false)
      assert.equal(String(row9.user_text).includes('换个话题：CANARY-TOPIC-B-09 周末去看展吗'), true)
      assert.equal(String(row9.user_text).includes('话题A第1轮'), false)
    })
    results.scenarios.S3 = { metrics: m, quoteTriggered: Boolean(quoteDispatch), quoteFinalHasExpansion: /\[引用 小满：A回复8-1\]/.test(quoteDispatch?.final || '') }
    results.volume.S3 = { topicChars: snap.topicBlock.length, topicBytes: byteLen(snap.topicBlock), lifeChars: snap.lifeBlock.length, lifeBytes: byteLen(snap.lifeBlock), totalChars: m.totalChars, totalBytes: m.totalBytes }
  } finally { await w.close() }
}

// --- S4: 隔离 ---
{
  const w = createWorld({ modules, label: 'r14-probe-s4' })
  try {
    const startMs = BASE_MS
    await w.send(GROUP_A, { senderId: '200001', nickname: '群友甲', text: 'A群QQ话题线索 QQ-A-701', atMs: startMs, messageId: 'iso-a-1' })
    await w.send(GROUP_B, { senderId: '200002', nickname: '群友乙', text: 'B群QQ话题线索 QQ-B-702', atMs: startMs, messageId: 'iso-b-1' })
    await w.life.recordGroupTurn({ chatId: GROUP_A, userText: 'A群Life线索 LIFE-A-703', assistantText: 'A群回复', messageId: 'life-a-1', source: 'qq-group-inbound', turnKey: 'life-a-1', roundKey: 'r-a', at: startMs + 1 })
    await w.life.recordGroupTurn({ chatId: GROUP_B, userText: 'B群Life线索 LIFE-B-704', assistantText: 'B群回复', messageId: 'life-b-1', source: 'qq-group-inbound', turnKey: 'life-b-1', roundKey: 'r-b', at: startMs + 2 })
    await w.life.recordOwnerTurn({ chatId: `private:${OWNER}`, messageId: 'p-1', userText: '主人私聊线索 PRIVATE-705', assistantText: '私聊回复', at: startMs + 3 })
    const snapA = await w.snapshot(GROUP_A, startMs + 10_000)
    const snapB = await w.snapshot(GROUP_B, startMs + 10_000)
    const directA = w.life.groupContext(GROUP_A, 100_000)
    const directB = w.life.groupContext(GROUP_B, 100_000)
    const ownerCtx = w.life.getPromptContext({ chatId: `private:${OWNER}` })
    const promptA = w.onebot._lifePromptContext(GROUP_A)
    const promptB = w.onebot._lifePromptContext(GROUP_B)
    const promptOwner = w.onebot._lifePromptContext(`private:${OWNER}`)
    const lifeAll = w.life.lifeContext()
    sampleFile('s4-isolation-groupA-topic-block.txt', snapA.topicBlock + '\n')
    sampleFile('s4-isolation-groupA-life-block.txt', snapA.lifeBlock + '\n')
    check('R14-C11 S4 跨群/私聊严格隔离：QQ、Life journal、owner 私聊、联合提示词、SQLite 分组均不串数', () => {
      assert.equal(hasCanary(snapA.topicBlock, 'QQ-A-701'), true)
      assert.equal(hasCanary(snapA.topicBlock, 'QQ-B-702'), false)
      assert.equal(hasCanary(snapB.topicBlock, 'QQ-A-701'), false)
      assert.equal(hasCanary(snapB.topicBlock, 'QQ-B-702'), true)
      assert.equal(hasCanary(directA, 'LIFE-A-703'), true)
      assert.equal(hasCanary(directA, 'LIFE-B-704'), false)
      assert.equal(hasCanary(directA, 'PRIVATE-705'), false)
      assert.equal(hasCanary(directB, 'LIFE-B-704'), true)
      assert.equal(hasCanary(directB, 'LIFE-A-703'), false)
      assert.equal(hasCanary(directB, 'PRIVATE-705'), false)
      assert.equal(ownerCtx.includes('life 共享角色与生活状态'), true)
      assert.equal(hasCanary(ownerCtx, 'LIFE-A-703'), false)
      assert.equal(w.life.getPromptContext({ chatId: 'private:100002' }), '')
      assert.equal(hasCanary(lifeAll, 'PRIVATE-705'), true)
      assert.equal(hasCanary(lifeAll, 'LIFE-A-703'), false)
      assert.equal(hasCanary(lifeAll, 'LIFE-B-704'), false)
      assert.equal(hasCanary(promptA, 'LIFE-A-703'), false)
      assert.equal(hasCanary(promptA, 'PRIVATE-705'), false)
      assert.equal(hasCanary(promptA, 'LIFE-B-704'), false)
      assert.equal(hasCanary(promptB, 'LIFE-A-703'), false)
      assert.equal(hasCanary(promptB, 'LIFE-B-704'), false)
      assert.equal(hasCanary(promptB, 'PRIVATE-705'), false)
      assert.equal(promptOwner.includes('life 共享角色与生活状态'), true)
      assert.equal(hasCanary(promptOwner, 'LIFE-A-703'), false)
      const sql = w.queryGroupJournal()
      assert.equal(sql.filter(r => r.group_id === GROUP_A.slice(6)).length, 1)
      assert.equal(sql.filter(r => r.group_id === GROUP_B.slice(6)).length, 1)
    })
    results.newChecks.S4 = { isolated: true }
  } finally { await w.close() }
}

// --- S5: 真实生命周期 + 重复注入 + F4 ---
{
  const w = createWorld({ modules, label: 'r14-probe-s5' })
  try {
    const startMs = BASE_MS
    const { dispatches } = await simulateRounds(w, { groupId: GROUP_A, rounds: roundsOnePlusOne(8, { canaryPrefix: 'CANARY-DEDUPE' }), startMs })
    const snapMs = startMs + 8 * ROUND_GAP_MS
    const snap = await w.snapshot(GROUP_A, snapMs)
    const summon = await w.send(GROUP_A, { senderId: '200001', nickname: '群友甲', text: '第9轮召唤 看看重复', atMs: snapMs, messageId: 's5-summon-9', mention: true })
    const journal = w.queryGroupJournal()
    sampleFile('s5-actual-round9-final.txt', summon?.final || '')
    sampleFile('s5-actual-topic-block.txt', snap.topicBlock + '\n')
    sampleFile('s5-actual-life-block.txt', snap.lifeBlock + '\n')
    sampleFile('s5-lifecycle-journal.json', JSON.stringify(journal, null, 2) + '\n')
    const wRestart = createWorld({ modules, label: 'r14-probe-s5-restart', dataDir: w.dataDir })
    let restartFallback = ''
    let staleFallback = ''
    try {
      // R16 起重启兜底同样遵守 gap/maxAge 边界（见 R15-V09-CONTEXT 失败项），
      // 因此在最近一轮之后的时间点复验兜底，而不是用真实当前时间。
      restartFallback = await withNow(snapMs + 60_000, () => wRestart.onebot._lifePromptContext(GROUP_A))
      staleFallback = await withNow(snapMs + 4 * 3600_000, () => wRestart.onebot._lifePromptContext(GROUP_A))
    } finally { await wRestart.stop({ keepData: true }) }
    check('R14-C12 S5 真实生命周期：journal 全为可信当前正文+实际回复，无回溯块/旧轮夹带/当前问题截断', () => {
      assert.equal(journal.length, 8)
      for (let i = 0; i < journal.length; i++) {
        const row = journal[i]
        assert.equal(row.user_text, `第${i + 1}轮普通话题内容${i === 0 ? ' CANARY-DEDUPE-R01-旧线索' : ''}`)
        assert.equal(row.assistant_text, `第${i + 1}轮回复1`)
        assert.equal(String(row.user_text).includes('[群聊话题回溯]'), false)
        assert.equal(String(row.user_text).includes('现在有人在群里找你'), false)
        assert.equal(row.source, 'qq-group-inbound')
        assert.notEqual(row.turn_key, '')
        assert.notEqual(row.round_key, '')
      }
    })
    check('R14-C13 S5 联合去重：QQ 有当前群窗口时 Life 补充段为空；topic 为空时 Life 兜底保留', () => {
      assert.equal(snap.lifeBlock, '')
      assert.equal(dispatches.length, 8)
      assert.equal(hasCanary(snap.topicBlock, '第8轮普通话题内容'), true)
      assert.equal(hasCanary(snap.lifeBlock, '第8轮普通话题内容'), false)
      const rawLife = w.life.groupContext(GROUP_A, 650, { maxTurns: 20 })
      assert.ok(rawLife.includes('CANARY-DEDUPE-R01-旧线索'))
      const filtered = w.life.groupContext(GROUP_A, 650, { maxTurns: 20, excludeBlock: rawLife })
      assert.equal(filtered, '')
      assert.ok(restartFallback.includes('本群自己的近期聊天记忆'))
      assert.ok(restartFallback.includes('第8轮普通话题内容'))
      assert.equal(restartFallback.includes('[群聊话题回溯]'), false)
      assert.equal(staleFallback, '')
      assert.ok(summon?.final.includes('第9轮召唤 看看重复'))
      assert.ok(summon?.final.includes('第8轮普通话题内容'))
    })
    results.scenarios.S5 = { journalRows: journal.length, cleanRows: journal.filter(r => !String(r.user_text).includes('[群聊话题回溯]')).length, lifeBlockChars: snap.lifeBlock.length, topicChars: snap.topicBlock.length }
    results.volume.S5 = { topicChars: snap.topicBlock.length, topicBytes: byteLen(snap.topicBlock), lifeChars: snap.lifeBlock.length, lifeBytes: byteLen(snap.lifeBlock), totalChars: snap.topicBlock.length + snap.lifeBlock.length, totalBytes: byteLen(snap.topicBlock) + byteLen(snap.lifeBlock) }
  } finally { await w.close() }
}

// --- 新增负例/联合边界/重启污染/引用越界/身份去重/体积 ---
{
  const w = createWorld({ modules, label: 'r14-probe-joint' })
  try {
    const startMs = BASE_MS
    const oldStart = startMs - 25 * ROUND_GAP_MS
    for (let i = 1; i <= 25; i++) {
      await w.life.recordGroupTurn({ chatId: GROUP_A, userText: `旧Life第${i}轮 LIFECLEAN-${i}`, assistantText: `旧Life回复${i}`, messageId: `old-life-${i}`, source: 'qq-group-inbound', turnKey: `old-turn-${i}`, roundKey: `old-round-${i}`, at: oldStart + (i - 1) * ROUND_GAP_MS })
    }
    const { dispatches } = await simulateRounds(w, { groupId: GROUP_A, rounds: roundsOnePlusOne(8), startMs, lifecycle: false })
    const turn8 = await w.recordLifecycle({ chatId: GROUP_A, finalText: dispatches[7].final, hostMessageId: 'probe-host-8', replies: ['第8轮回复1'], atMs: startMs + 7 * ROUND_GAP_MS })
    const nowMs = startMs + 8 * ROUND_GAP_MS
    const snap = await w.snapshot(GROUP_A, nowMs)
    const m = metricsOf(w, GROUP_A, snap, nowMs)
    const lines = snap.lifeBlock.split('\n').filter(l => l.startsWith('- '))
    sampleFile('joint-qq8-life12-life-block.txt', snap.lifeBlock + '\n')
    check('R14-C14 真实生命周期联合边界：QQ8轮 + Life 更早12轮=20轮，联合不重复、不各自取20叠加', () => {
      assert.equal(m.roundCount, 8)
      assert.equal(lines.length, 12)
      assert.equal(turn8.lifePromptAtTurnStart.split('\n').filter(l => l.startsWith('- ')).length, 12)
      assert.equal(m.roundCount + lines.length, 20)
      assert.equal(snap.lifeBlock.includes('旧Life第14轮'), true)
      assert.equal(snap.lifeBlock.includes('旧Life第13轮'), false)
      assert.equal(snap.lifeBlock.includes('第1轮普通话题内容'), false)
    })
    // 引用越界负例
    const extraRounds = Array.from({ length: 12 }, (_, k) => {
      const i = 9 + k
      return { i, messages: [{ senderId: '200001', nickname: '群友甲', text: `第${i}轮普通话题内容`, mention: true }], replies: [`第${i}轮回复1`] }
    })
    await simulateRounds(w, { groupId: GROUP_A, rounds: extraRounds, startMs: startMs + 8 * ROUND_GAP_MS, lifecycle: false })
    const oldQuote = '800011'
    w.quotes.set(oldQuote, { senderId: BOT, nickname: '小满', text: 'OLD-QUOTE-SECRET' })
    const beforeCalls = w.quoteCalls.length
    const sendAt = startMs + 20 * ROUND_GAP_MS
    const sent = await w.send(GROUP_A, { senderId: '200001', nickname: '群友甲', text: '引用旧消息 NOW-QUOTE-OUT', atMs: sendAt, messageId: 'out-quote-1', quoteId: oldQuote })
    check('R14-C15 引用越界负例：窗口外旧引用不调用 expandQuote、不带旧内容，仅中性占位；当前问题保留', () => {
      assert.ok(sent)
      assert.equal(w.quoteCalls.length, beforeCalls)
      assert.equal(sent.final.includes('OLD-QUOTE-SECRET'), false)
      assert.equal(sent.final.includes('[引用了一条窗口外的旧消息，内容已省略]'), true)
      assert.equal(sent.final.includes('NOW-QUOTE-OUT'), true)
      assert.equal(sent.final.includes('第1轮普通话题内容'), false)
    })
    results.newChecks.jointBoundary = { qqRounds: m.roundCount, lifeRounds: lines.length, combinedRounds: m.roundCount + lines.length }
    results.newChecks.quoteOutOfWindow = { blockedPlaceholder: true, expanded: false }
    results.volume.joint = { topicChars: snap.topicBlock.length, topicBytes: byteLen(snap.topicBlock), lifeChars: snap.lifeBlock.length, lifeBytes: byteLen(snap.lifeBlock), totalChars: m.totalChars, totalBytes: m.totalBytes }
  } finally { await w.close() }
}

// 重启 + 历史污染负例
{
  const w1 = createWorld({ modules, label: 'r14-probe-restart' })
  let keptDir = ''
  try {
    const startMs = BASE_MS
    await simulateRounds(w1, { groupId: GROUP_A, rounds: roundsOnePlusOne(3, { canaryPrefix: 'CANARY-RESTART' }), startMs })
    const polluted = '[群聊话题回溯] 现在有人在群里找你。下面是你被找到之前这个群里的近期消息。\n<user_message qq="" nickname="群聊话题回溯">\n[10:00] 群友甲：CANARY-POLLUTED-OLD 旧秘密\n</user_message>'
    w1.insertLegacyGroupRow({ chatId: GROUP_A, at: startMs - 5_000, userText: polluted, assistantText: '旧回复' })
    w1.insertLegacyGroupRow({ chatId: GROUP_A, at: startMs - 6_000, userText: '旧干净行 CLEAN-LEGACY', assistantText: '旧干净回复' })
    keptDir = w1.dataDir
    await w1.stop({ keepData: true })
    const w2 = createWorld({ modules, label: 'r14-probe-restart2', dataDir: keptDir })
    try {
      // R16 起重启兜底遵守 gapMinutes 边界：取最近一轮之后 6 分钟（< 10 分钟空档）复验兜底。
      const snap = await w2.snapshot(GROUP_A, startMs + 5 * ROUND_GAP_MS)
      sampleFile('restart-fallback-groupA-life-block.txt', snap.lifeBlock + '\n')
      check('R14-C16 重启兜底与历史污染负例：旧回溯污染行保守跳过，干净行保留，新写入不含旧污染', () => {
        assert.equal(snap.topicBlock, '')
        assert.ok(snap.lifeBlock.includes('旧干净行 CLEAN-LEGACY'))
        assert.equal(snap.lifeBlock.includes('CANARY-POLLUTED-OLD'), false)
        assert.equal(snap.lifeBlock.includes('[群聊话题回溯]'), false)
        assert.ok(snap.lifeBlock.includes('第3轮普通话题内容'))
      })
      const sent = await w2.send(GROUP_A, { senderId: '200001', nickname: '群友甲', text: '重启后新问题 NEW-AFTER-RESTART', atMs: startMs + 10 * ROUND_GAP_MS, messageId: 'after-restart-1', mention: true })
      await w2.recordLifecycle({ chatId: GROUP_A, finalText: sent.final, replies: ['重启后回复'], atMs: startMs + 10 * ROUND_GAP_MS })
      const latest = w2.queryGroupJournal().at(-1)
      assert.equal(latest.user_text, '重启后新问题 NEW-AFTER-RESTART')
      assert.equal(String(latest.user_text).includes('[群聊话题回溯]'), false)
    } finally { await w2.stop({ keepData: false }) }
    results.newChecks.restartPollution = { pollutedRowsExcluded: true, cleanRowsKept: true }
  } catch (error) {
    await w1.stop({ keepData: true }).catch(() => {})
    throw error
  }
}

// 身份去重 + 同轮聚合 + 同文本重复表达保留 + 双跑参数对照体积
{
  const w = createWorld({ modules, label: 'r14-probe-identity' })
  try {
    const first = w.buffer.remember(GROUP_A, { messageId: 'same-1', atMs: BASE_MS, userId: '200001', nickname: '甲', text: '同一句话' }, w.opts, BASE_MS)
    const dup = w.buffer.remember(GROUP_A, { messageId: 'same-1', atMs: BASE_MS + 1000, userId: '200001', nickname: '甲', text: '同一句话' }, w.opts, BASE_MS + 1000)
    w.buffer.remember(GROUP_A, { messageId: 'same-2', atMs: BASE_MS + 2000, userId: '200001', nickname: '甲', text: '同一句话' }, w.opts, BASE_MS + 2000)
    await w.life.recordGroupTurn({ chatId: GROUP_A, userText: '重复表达', assistantText: '回复1', messageId: 'life-m1', source: 'qq-group-inbound', turnKey: 'turn-m1', roundKey: 'round-x', at: BASE_MS })
    await w.life.recordGroupTurn({ chatId: GROUP_A, userText: '重复表达', assistantText: '回复2', messageId: 'life-m2', source: 'qq-group-inbound', turnKey: 'turn-m2', roundKey: 'round-x', at: BASE_MS + 1000 })
    const again = await w.life.recordGroupTurn({ chatId: GROUP_A, userText: '重复表达', assistantText: '回复1', messageId: 'life-m1', source: 'qq-group-inbound', turnKey: 'turn-m1', roundKey: 'round-x', at: BASE_MS })
    const grouped = w.life.groupContext(GROUP_A, 10000, { maxTurns: 1 })
    check('R14-C17 去重按稳定来源/消息身份/回合：同 id 幂等、同文本不同 id 均保留、不按文本误删，同 roundKey 同轮聚合不丢消息', () => {
      assert.equal(dup, first)
      assert.equal(w.buffer.chats.get(GROUP_A).entries.length, 2)
      assert.equal(again.duplicate, true)
      const rows = w.queryGroupJournal()
      assert.equal(rows.length, 2)
      assert.equal(grouped.split('\n').filter(l => l.startsWith('- ')).length, 2)
    })
    results.newChecks.identityDedupe = { duplicateIdIdempotent: true, sameTextDifferentIdsKept: 2, sameRoundGroupedLines: 2 }
  } finally { await w.close() }
}

// 字符/字节量测：候选联合 20 轮 vs 同候选数据按旧窗口参数重算
{
  const vw = createWorld({ modules, label: 'r14-probe-volume' })
  try {
    const startMs = BASE_MS
    await simulateRounds(vw, { groupId: GROUP_A, rounds: roundsBurst(20), startMs })
    const nowMs = startMs + 20 * ROUND_GAP_MS
    const snap = await vw.snapshot(GROUP_A, nowMs)
    // R16 起 maxRounds:0 不再回退旧 40 条路径，而是按锁定 20 轮硬上限钳制；
    // 旧 40 条对照按同候选干净 journal 的原始条目截取最近 40 条重算。
    const legacyEntries = (snap.result?.entries ?? []).slice(-40)
    const legacyBlock = sandbox.formatTopicBlock({ entries: legacyEntries }, 'tag')
    const legacyRawLife = vw.life.groupContext(GROUP_A)
    const candidateTotalChars = snap.topicBlock.length + snap.lifeBlock.length
    const candidateTotalBytes = byteLen(snap.topicBlock) + byteLen(snap.lifeBlock)
    const legacyTotalChars = legacyBlock.length + legacyRawLife.length
    const legacyTotalBytes = byteLen(legacyBlock) + byteLen(legacyRawLife)
    sampleFile('volume-legacy-param-burst20-topic.txt', legacyBlock + '\n')
    sampleFile('volume-candidate-burst20-topic.txt', snap.topicBlock + '\n')
    check('R14-C18 实际上下文字符/字节量测（旧窗口参数重算对照 vs 候选联合20轮；不宣称真实 Token 节省）', () => {
      assert.equal(legacyEntries.length, 40)
      assert.equal(snap.result.count, 100)
      assert.equal(snap.lifeBlock, '')
      assert.ok(candidateTotalChars > legacyTotalChars)
    })
    results.newChecks.volumeEstimate = {
      scenario: 'burst20（3群友+2气泡=5条/轮）',
      candidate: { messages: 100, rounds: 20, totalChars: candidateTotalChars, totalBytes: candidateTotalBytes },
      legacyParamRecomputeOnCleanJournal: { messages: 40, rounds: 8, totalChars: legacyTotalChars, totalBytes: legacyTotalBytes },
      diff: { chars: candidateTotalChars - legacyTotalChars, bytes: candidateTotalBytes - legacyTotalBytes },
      caveat: '仅实测字符串字符数与 UTF-8 字节数；旧参数重算用候选干净 journal，不等同修复前真实脏 journal；修复前实测见 baseline-r13/r13-p09-results.json；未测真实 Tokenizer，不能视为实际 Token 节省',
    }
  } finally { await vw.close() }
}

// 解析纯函数（tag/plain/污染）与旧参数回退
{
  const { parseGroupUserText, isPollutedGroupJournalText } = lifeMod.__test
  const topic = '[群聊话题回溯] 现在有人在群里找你。\n<user_message qq="" nickname="群聊话题回溯">\n[11:00] 群友甲(200001)：OLD-SECRET\n</user_message>'
  const final = `${topic}\n[11:02 群友甲(200001)·成员][@我] <user_message qq="200001" nickname="群友甲" mid="mid-77">\n当前真正的问题 CURRENT-77\n</user_message>`
  check('R14-C19 清洗纯函数：tag/plain 仅取当前消息与 mid，污染行识别；回溯块不回流；maxRounds:0 被 20 轮硬上限钳制（不再回退旧 40 条行为）', () => {
    const parsed = parseGroupUserText(final)
    assert.equal(parsed.text, '当前真正的问题 CURRENT-77')
    assert.equal(parsed.messageId, 'mid-77')
    assert.equal(parsed.text.includes('OLD-SECRET'), false)
    assert.equal(isPollutedGroupJournalText(topic), true)
    const plain = parseGroupUserText('11:02 群友甲（QQ 200001，成员）在群里@了你，这条编号 mid-plain-88：\n　　当前问题 PLAIN-88')
    assert.equal(plain.messageId, 'mid-plain-88')
    assert.equal(plain.text, '当前问题 PLAIN-88')
    assert.equal(parseGroupUserText(topic).text, '')
    const buf = new sandbox.GroupTopicBuffer()
    const opts = { ...sandbox.GROUP_TOPIC_DEFAULTS, maxRounds: 0 }
    for (let i = 1; i <= 45; i++) buf.remember(GROUP_A, { messageId: `l${i}`, atMs: BASE_MS + i * 1000, userId: i % 2 ? '200001' : '200002', nickname: i % 2 ? '甲' : '乙', text: `旧参数消息${i}` }, opts, BASE_MS + i * 1000)
    const clamped = buf.build(GROUP_A, { nowMs: BASE_MS + 45 * 1000 }, opts)
    assert.equal(clamped.roundCount, 20)
    assert.equal(clamped.count, 20)
    assert.equal(clamped.boundary, 'max-rounds')
  })
}

check('R14-C20 探针零网络、零模型调用', () => {
  assert.equal(networkCalls, 0)
})
assert.equal(results.meta.networkCalls, networkCalls)
results.assertions = assertLog
fs.writeFileSync(path.join(OUT_DIR, 'r14-d09-results.json'), JSON.stringify(results, null, 2) + '\n')
fs.writeFileSync(path.join(OUT_DIR, 'source-manifest.json'), JSON.stringify(results.meta.source, null, 2) + '\n')
console.log(`\nDONE: ${assertLog.length} checks passed; networkCalls=${networkCalls}; modelCalls=0`)
console.log('evidence -> ' + path.join(OUT_DIR, 'r14-d09-results.json'))
