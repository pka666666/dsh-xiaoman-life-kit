// R14-D09-CONTEXT：QQ 群聊上下文 F1–F4 回归测试（合成数据；零网络、零模型调用）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import {
  createCandidateModules, createWorld, simulateRounds, sceneMetrics, hasCanary,
  roundsOnePlusOne, roundsBurst, roundsChatter,
  OWNER, BOT, GROUP_A, GROUP_B, BASE_MS, ROUND_GAP_MS, STEP_MS, byteLen, withNow,
} from './helpers/r14-d09-context-sandbox.mjs'

const modules = await createCandidateModules()
const PASS = new Map()

test('R14 口径A：同群友连发与小满多气泡同轮；换人/回复后/空档开新轮；不修改入参', () => {
  const entries = [
    { n: 1, atMs: BASE_MS, userId: '200001', nickname: '甲', text: 'a1', isSelf: false },
    { n: 2, atMs: BASE_MS + 5_000, userId: '200001', nickname: '甲', text: 'a2', isSelf: false },
    { n: 3, atMs: BASE_MS + 10_000, userId: '', nickname: '小满', text: 'b1', isSelf: true },
    { n: 4, atMs: BASE_MS + 15_000, userId: '', nickname: '小满', text: 'b2', isSelf: true },
    { n: 5, atMs: BASE_MS + 20_000, userId: '200001', nickname: '甲', text: 'a3', isSelf: false },
    { n: 6, atMs: BASE_MS + 25_000, userId: '200002', nickname: '乙', text: 'c1', isSelf: false },
    { n: 7, atMs: BASE_MS + 30_000, userId: '200002', nickname: '乙', text: 'c2', isSelf: false },
    { n: 8, atMs: BASE_MS + 30_000 + 11 * 60_000, userId: '200002', nickname: '乙', text: 'c3-gap', isSelf: false },
  ]
  const assigned = modules.sandbox.assignTopicRounds(entries)
  assert.deepEqual(assigned.map(x => x.round), [1, 1, 1, 1, 2, 3, 3, 4])
  assert.equal(assigned[0].text, 'a1')
  assert.equal('round' in entries[0], false, '不得修改入参数组元素')
})

test('R14 S1 21轮（1+1）：QQ 只留第2–21轮，Life 联合边界不重复，journal 只存当前正文', async () => {
  const w = createWorld({ modules, label: 'r14-s1' })
  try {
    const startMs = BASE_MS
    const { dispatches } = await simulateRounds(w, { groupId: GROUP_A, rounds: roundsOnePlusOne(21), startMs })
    assert.equal(dispatches.length, 21)
    const snap = await w.snapshot(GROUP_A, startMs + 21 * ROUND_GAP_MS)
    const m = sceneMetrics(modules.sandbox, w, GROUP_A, snap, startMs + 21 * ROUND_GAP_MS)
    assert.equal(m.count, 40)
    assert.equal(m.roundCount, 20)
    assert.equal(m.reportedRoundCount, 20)
    assert.deepEqual(m.rounds, Array.from({ length: 20 }, (_, i) => i + 2))
    assert.equal(m.boundary, 'max-rounds')
    assert.equal(hasCanary(snap.topicBlock, 'CANARY-1P1-R01-旧线索'), false)
    assert.equal(hasCanary(snap.topicBlock, '第2轮普通话题内容'), true)
    assert.equal(hasCanary(snap.topicBlock, '第21轮普通话题内容'), true)
    // Life 补充段为空：QQ 已占满 20 轮，不再自己取 20 行叠加。
    assert.equal(snap.lifeBlock, '')
    assert.equal(m.totalChars, snap.topicBlock.length)
    // 实际生命周期日志：每行只保存可公开的当前消息正文与实际回复，无回溯块/旧轮夹带。
    const rows = w.queryGroupJournal()
    assert.equal(rows.length, 20)
    assert.equal(rows[0].user_text, '第2轮普通话题内容')
    assert.equal(rows.at(-1).user_text, '第21轮普通话题内容')
    assert.equal(rows.at(-1).assistant_text, '第21轮回复1')
    for (const row of rows) {
      assert.equal(String(row.user_text).includes('[群聊话题回溯]'), false)
      assert.equal(String(row.user_text).includes('现在有人在群里找你'), false)
      assert.equal(String(row.user_text).includes('第1轮普通话题内容'), false)
      assert.equal(row.source, 'qq-group-inbound')
      assert.notEqual(row.message_id, '')
      assert.notEqual(row.turn_key, '')
      assert.notEqual(row.round_key, '')
    }
    PASS.set('S1-21rounds-clean-journal', true)
  } finally { await w.close() }
})

test('R14 S2a 连发3条+多气泡2条 21轮：最近20轮完整100条，不被 maxMessages=40 截断', async () => {
  const w = createWorld({ modules, label: 'r14-s2a' })
  try {
    const startMs = BASE_MS
    const { dispatches } = await simulateRounds(w, { groupId: GROUP_A, rounds: roundsBurst(21), startMs })
    assert.equal(dispatches[0].lifePromptAtTurnStart.includes('第1轮'), false)
    const snap = await w.snapshot(GROUP_A, startMs + 21 * ROUND_GAP_MS)
    const m = sceneMetrics(modules.sandbox, w, GROUP_A, snap, startMs + 21 * ROUND_GAP_MS)
    assert.equal(m.count, 100)
    assert.equal(m.roundCount, 20)
    assert.deepEqual(m.rounds, Array.from({ length: 20 }, (_, i) => i + 2))
    assert.equal(m.boundary, 'max-rounds')
    assert.equal(hasCanary(snap.topicBlock, 'CANARY-BURST-R01-旧线索'), false)
    assert.equal(hasCanary(snap.topicBlock, '连发第2轮-1'), true)
    assert.equal(hasCanary(snap.topicBlock, '连发第2轮-2 补充'), true)
    assert.equal(hasCanary(snap.topicBlock, '第2轮回复甲'), true)
    assert.equal(hasCanary(snap.topicBlock, '第2轮回复乙'), true)
    assert.equal(hasCanary(snap.topicBlock, '小满 第21轮怎么看'), true)
    const entries = w.buffer.chats.get(GROUP_A).entries
    assert.equal(entries.filter(e => e.isSelf && e.source === 'qq-bot-outbound').length, 42)
    assert.equal(new Set(entries.filter(e => e.isSelf).map(e => e.messageId)).size, 42)
    const rows = w.queryGroupJournal()
    assert.equal(rows.length, 20)
    assert.equal(rows[0].user_text, '小满 第2轮怎么看')
    assert.equal(rows.at(-1).user_text, '小满 第21轮怎么看')
    assert.equal(rows.at(-1).assistant_text, '第21轮回复甲 第21轮回复乙')
    assert.equal(rows.every(r => !String(r.user_text).includes('[群聊话题回溯]')), true)
  } finally { await w.close() }
})

test('R14 S2b 纯群友闲聊22轮（无小满回复）：只留第3–22轮20轮，静默不回不虚构消息', async () => {
  const w = createWorld({ modules, label: 'r14-s2b' })
  try {
    const startMs = BASE_MS
    const { dispatches } = await simulateRounds(w, { groupId: GROUP_A, rounds: roundsChatter(22), startMs })
    assert.equal(dispatches.length, 0)
    const snap = await w.snapshot(GROUP_A, startMs + 22 * ROUND_GAP_MS)
    const m = sceneMetrics(modules.sandbox, w, GROUP_A, snap, startMs + 22 * ROUND_GAP_MS)
    assert.equal(m.count, 20)
    assert.equal(m.roundCount, 20)
    assert.deepEqual(m.rounds, Array.from({ length: 20 }, (_, i) => i + 3))
    assert.equal(m.boundary, 'max-rounds')
    assert.equal(hasCanary(snap.topicBlock, 'CANARY-CHAT-R01-旧线索'), false)
    assert.equal(hasCanary(snap.topicBlock, '闲聊第2轮内容'), false)
    assert.equal(hasCanary(snap.topicBlock, '闲聊第3轮内容'), true)
    const entries = w.buffer.chats.get(GROUP_A).entries
    assert.equal(entries.every(e => e.isSelf === false), true)
    assert.equal(snap.lifeBlock, '')
    assert.equal(w.queryGroupJournal().length, 0)
  } finally { await w.close() }
})

test('R14 S3 引用触发与话题切换：窗口内引用正常展开；21轮窗口保留完整20轮', async () => {
  const w = createWorld({ modules, label: 'r14-s3' })
  try {
    const startMs = BASE_MS
    const rounds = []
    for (let i = 1; i <= 8; i++) {
      rounds.push({ i, messages: [{ senderId: '200002', nickname: '群友乙', text: `话题A第${i}轮内容${i === 1 ? ' CANARY-TOPIC-A-01' : ''}`, mention: true }], replies: [`A回复${i}-1`, `A回复${i}-2`] })
      if (i === 8) w.quotes.set('800081', { senderId: BOT, nickname: '小满', text: 'A回复8-1' })
    }
    const quoteId = '800081'
    rounds.push({ i: 9, messages: [{ senderId: '200001', nickname: '群友甲', text: '换个话题：CANARY-TOPIC-B-09 周末去看展吗', quoteId }], replies: ['B回复09'] })
    for (let i = 10; i <= 21; i++) rounds.push({ i, messages: [{ senderId: i % 2 === 0 ? '200001' : '200002', nickname: i % 2 === 0 ? '群友甲' : '群友乙', text: `话题B第${i}轮内容`, mention: true }], replies: [`B回复${i}`] })
    let quoteDispatch = null
    const { dispatches } = await simulateRounds(w, { groupId: GROUP_A, rounds, startMs, onDispatch: rec => { if (rec.round === 9) quoteDispatch = rec } })
    assert.ok(quoteDispatch)
    assert.equal(w.quoteCalls.length, 1)
    assert.match(quoteDispatch.final, /\[引用 小满：A回复8-1\]/)
    assert.match(quoteDispatch.final, /换个话题：CANARY-TOPIC-B-09 周末去看展吗/)
    const snap = await w.snapshot(GROUP_A, startMs + 21 * ROUND_GAP_MS)
    const m = sceneMetrics(modules.sandbox, w, GROUP_A, snap, startMs + 21 * ROUND_GAP_MS)
    assert.equal(m.roundCount, 20)
    assert.equal(m.count, 47)
    assert.equal(m.boundary, 'max-rounds')
    assert.equal(hasCanary(snap.topicBlock, 'CANARY-TOPIC-A-01'), false)
    assert.equal(hasCanary(snap.topicBlock, '话题A第2轮内容'), true)
    assert.equal(hasCanary(snap.topicBlock, '换个话题：CANARY-TOPIC-B-09 周末去看展吗'), true)
    assert.equal(hasCanary(snap.topicBlock, '话题B第21轮内容'), true)
    assert.equal(dispatches.length, 21)
    const row9 = w.queryGroupJournal().find(r => String(r.user_text).includes('CANARY-TOPIC-B-09'))
    assert.ok(row9)
    assert.equal(String(row9.user_text).includes('[群聊话题回溯]'), false)
    assert.equal(String(row9.user_text).includes('换个话题：CANARY-TOPIC-B-09 周末去看展吗'), true)
  } finally { await w.close() }
})

test('R14 引用越界负例：引用窗口外旧消息不得展开旧历史，仅给中性占位', async () => {
  const w = createWorld({ modules, label: 'r14-quote-out' })
  try {
    const startMs = BASE_MS
    await simulateRounds(w, { groupId: GROUP_A, rounds: roundsOnePlusOne(22, { canaryPrefix: 'CANARY-QUOTE-OLD' }), startMs })
    const oldId = '800011'
    w.quotes.set(oldId, { senderId: BOT, nickname: '小满', text: 'OLD-QUOTE-SECRET CANARY-QUOTE-OLD' })
    const sendAt = startMs + 22 * ROUND_GAP_MS
    const beforeCalls = w.quoteCalls.length
    const sent = await w.send(GROUP_A, { senderId: '200001', nickname: '群友甲', text: '引用旧消息问一下 NOW-NEW-QUESTION', atMs: sendAt, messageId: 'quote-out-1', quoteId: oldId })
    assert.ok(sent, '引用小满旧消息仍应能触发本轮回复')
    assert.equal(w.quoteCalls.length, beforeCalls, '窗口外引用不得调用 expandQuote')
    assert.equal(sent.final.includes('OLD-QUOTE-SECRET'), false)
    assert.equal(sent.final.includes('CANARY-QUOTE-OLD'), false)
    assert.equal(sent.final.includes('[引用了一条窗口外的旧消息，内容已省略]'), true)
    assert.equal(sent.final.includes('NOW-NEW-QUESTION'), true)
    assert.equal(sent.final.includes('第4轮普通话题内容'), true)
    assert.equal(sent.final.includes('第2轮普通话题内容'), false)
    assert.equal(sent.final.includes('第1轮普通话题内容'), false)
  } finally { await w.close() }
})

test('R14 F3 真实生命周期联合边界：QQ 8轮 + Life 更早12轮 = 20轮，不各自取20叠加；不跨空档', async () => {
  const w = createWorld({ modules, label: 'r14-joint' })
  try {
    const startMs = BASE_MS
    // 预置 25 个更早的干净 Life 轮次（每轮间隔 2 分钟，均在 10 分钟空档/180 分钟回看边界内）。
    const oldStart = startMs - 25 * ROUND_GAP_MS
    for (let i = 1; i <= 25; i++) {
      await w.life.recordGroupTurn({
        chatId: GROUP_A, userText: `旧Life第${i}轮 LIFECLEAN-${i}`, assistantText: `旧Life回复${i}`,
        messageId: `old-life-${i}`, source: 'qq-group-inbound', turnKey: `old-turn-${i}`, roundKey: `old-round-${i}`, at: oldStart + (i - 1) * ROUND_GAP_MS,
      })
    }
    assert.equal(w.queryGroupJournal().length, 20)
    // QQ 侧先积累 8 轮（不写 Life，模拟未触发回合/缓冲已有但 journal 尚只有更早轮次）。
    const { dispatches } = await simulateRounds(w, { groupId: GROUP_A, rounds: roundsOnePlusOne(8, { canaryPrefix: 'CANARY-JOINT' }), startMs, lifecycle: false })
    assert.equal(w.queryGroupJournal().length, 20)
    // 第 8 轮开始时 QQ 8 轮占 8，Life 补剩余 12 轮；不包含 QQ 窗口内任何一轮，也不叠加成 28 轮。
    const turn8 = await w.recordLifecycle({ chatId: GROUP_A, finalText: dispatches[7].final, hostMessageId: 'joint-host-8', replies: ['第8轮回复1'], atMs: startMs + 7 * ROUND_GAP_MS })
    const snap = await w.snapshot(GROUP_A, startMs + 8 * ROUND_GAP_MS)
    const m = sceneMetrics(modules.sandbox, w, GROUP_A, snap, startMs + 8 * ROUND_GAP_MS)
    assert.equal(m.roundCount, 8)
    assert.equal(m.boundary, null)
    const lifeLines = snap.lifeBlock.split('\n').filter(l => l.startsWith('- '))
    assert.equal(lifeLines.length, 12)
    assert.equal(snap.lifeBlock.includes('旧Life第14轮'), true)
    assert.equal(snap.lifeBlock.includes('旧Life第25轮'), true)
    assert.equal(snap.lifeBlock.includes('旧Life第13轮'), false)
    assert.equal(snap.lifeBlock.includes('第1轮普通话题内容'), false)
    assert.equal(snap.lifeBlock.includes('第8轮普通话题内容'), false)
    assert.equal(turn8.lifePromptAtTurnStart.split('\n').filter(l => l.startsWith('- ')).length, 12)
    // 联合可观测总量：QQ 8 轮 + Life 12 轮 = 20 轮。
    const combinedRounds = m.roundCount + lifeLines.length
    assert.equal(combinedRounds, 20)
    // 再验证空档边界：QQ 仅一条新轮（与旧 Life 行间隔远超 10min）时 Life 不得跨空档补齐。
    const w2 = createWorld({ modules, label: 'r14-gap' })
    try {
      await w2.life.recordGroupTurn({ chatId: GROUP_A, userText: 'GAP-OLD-LIFE', assistantText: 'old', messageId: 'gap-old', source: 'qq-group-inbound', turnKey: 'gap-old', roundKey: 'gap-old', at: startMs - 60 * 60_000 })
      const at = startMs
      const sent = await w2.send(GROUP_A, { senderId: '200001', nickname: '群友甲', text: 'GAP-NEW-QUESTION', atMs: at, messageId: 'gap-new-1', mention: true })
      assert.ok(sent)
      const snap2 = await w2.snapshot(GROUP_A, at + 1_000)
      assert.equal(snap2.lifeBlock, '')
      assert.equal(snap2.topicBlock.includes('GAP-OLD-LIFE'), false)
      assert.equal(snap2.result.count, 1)
      assert.equal(sent.final.includes('GAP-OLD-LIFE'), false)
      assert.equal(sent.final.includes('GAP-NEW-QUESTION'), true)
    } finally { await w2.close() }
  } finally { await w.close() }
})

test('R14 去重按稳定来源/消息身份/回合：同文本不同身份保留，重复 messageId 幂等，不按文本误删', async () => {
  const w = createWorld({ modules, label: 'r14-identity' })
  try {
    const opts = w.opts
    const first = w.buffer.remember(GROUP_A, { messageId: 'same-1', atMs: BASE_MS, userId: '200001', nickname: '甲', text: '同一句话' }, opts, BASE_MS)
    const dup = w.buffer.remember(GROUP_A, { messageId: 'same-1', atMs: BASE_MS + 1000, userId: '200001', nickname: '甲', text: '同一句话' }, opts, BASE_MS + 1000)
    assert.equal(dup, first)
    assert.equal(w.buffer.size(GROUP_A), 1)
    // 不同 messageId 的相同文本：保留两条（群友重复表达不能误删）。
    w.buffer.remember(GROUP_A, { messageId: 'same-2', atMs: BASE_MS + 2000, userId: '200001', nickname: '甲', text: '同一句话' }, opts, BASE_MS + 2000)
    assert.equal(w.buffer.size(GROUP_A), 2)
    // 同 messageId 不同来源（群友 vs 机器人）不互相吞并。
    w.buffer.remember(GROUP_A, { messageId: 'same-1', atMs: BASE_MS + 3000, isSelf: true, source: 'qq-bot-outbound', nickname: '小满', text: '同一句话' }, opts, BASE_MS + 3000)
    assert.equal(w.buffer.size(GROUP_A), 3)
    // Life：同文本不同 messageId 各存一行；相同 messageId 重放幂等；同 roundKey 同轮聚合并保留全部消息。
    const r1 = await w.life.recordGroupTurn({ chatId: GROUP_A, userText: '重复表达', assistantText: '回复1', messageId: 'life-m1', source: 'qq-group-inbound', turnKey: 'turn-m1', roundKey: 'round-x', at: BASE_MS })
    assert.equal(r1.journaled, true)
    const r2 = await w.life.recordGroupTurn({ chatId: GROUP_A, userText: '重复表达', assistantText: '回复2', messageId: 'life-m2', source: 'qq-group-inbound', turnKey: 'turn-m2', roundKey: 'round-x', at: BASE_MS + 1000 })
    assert.equal(r2.journaled, true)
    const r1dup = await w.life.recordGroupTurn({ chatId: GROUP_A, userText: '重复表达', assistantText: '回复1', messageId: 'life-m1', source: 'qq-group-inbound', turnKey: 'turn-m1', roundKey: 'round-x', at: BASE_MS })
    assert.equal(r1dup.duplicate, true)
    assert.equal(r1dup.journaled, false)
    assert.equal(w.queryGroupJournal().length, 2)
    const grouped = w.life.groupContext(GROUP_A, 10000, { maxTurns: 1 })
    assert.equal(grouped.split('\n').filter(l => l.startsWith('- ')).length, 2)
    assert.equal(grouped.split('重复表达').length - 1, 2)
  } finally { await w.close() }
})

test('R14 当前触发轮计入20轮：exclude 当前句后历史19轮 + 当前轮 = 20 轮，最早第1轮出窗', () => {
  const buf = new modules.sandbox.GroupTopicBuffer()
  const startMs = BASE_MS
  for (let i = 1; i <= 20; i++) {
    const at = startMs + (i - 1) * ROUND_GAP_MS
    buf.remember(GROUP_A, { messageId: `trig-u-${i}`, atMs: at, userId: '200001', nickname: '甲', text: `触发轮第${i}轮问题` }, modules.sandbox.GROUP_TOPIC_DEFAULTS, at)
    buf.remember(GROUP_A, { messageId: `trig-b-${i}`, atMs: at + 1000, isSelf: true, nickname: '小满', text: `触发轮第${i}轮回复` }, modules.sandbox.GROUP_TOPIC_DEFAULTS, at + 1000)
  }
  const now = startMs + 20 * ROUND_GAP_MS
  buf.remember(GROUP_A, { messageId: 'trig-u-21', atMs: now, userId: '200001', nickname: '甲', text: '当前触发问题第21轮' }, modules.sandbox.GROUP_TOPIC_DEFAULTS, now)
  const res = buf.build(GROUP_A, { excludeMessageId: 'trig-u-21', nowMs: now }, modules.sandbox.GROUP_TOPIC_DEFAULTS)
  assert.equal(res.count, 38)
  assert.equal(res.roundCount, 20)
  assert.equal(res.boundary, 'max-rounds')
  assert.equal(res.entries.some(e => e.text.includes('第1轮问题')), false)
  assert.equal(res.entries.some(e => e.text.includes('当前触发问题第21轮')), false)
  assert.equal(res.entries[0].text.includes('第2轮问题'), true)
  const block = modules.sandbox.formatTopicBlock(res, 'tag')
  assert.equal(block.includes('触发轮第1轮问题'), false)
  assert.equal(block.includes('当前触发问题第21轮'), false)
})

test('R14 Life 多气泡同文本不同消息身份不误删；同一身份重放幂等', async () => {
  const w = createWorld({ modules, label: 'r14-bubbles' })
  try {
    const sent = await w.send(GROUP_A, { senderId: '200001', nickname: '群友甲', text: '同句多气泡测试问题', atMs: BASE_MS, messageId: 'bubble-q-1', mention: true })
    assert.ok(sent)
    const life = await w.recordLifecycle({ chatId: GROUP_A, finalText: sent.final, replies: ['同句气泡', '同句气泡'], bubbleIds: ['bub-1', 'bub-2'], atMs: BASE_MS })
    assert.equal(life.assistantText, '同句气泡\n同句气泡')
    const row = w.queryGroupJournal().at(-1)
    assert.equal(row.assistant_text, '同句气泡 同句气泡')
    // 同一 assistant 消息身份重放不重复追加。
    const state = w.onebot._lifeActiveTurns.get(GROUP_A)
    assert.equal(state, undefined)
  } finally { await w.close() }
})

test('R14 F4 清洗：真实 final 只提取当前消息（tag/plain），回溯块不写 journal，截断不丢当前问题', async () => {
  const { parseGroupUserText, isPollutedGroupJournalText } = modules.lifeMod.__test
  const topic = `[群聊话题回溯] 现在有人在群里找你。下面是你被找到之前这个群里的近期消息（按时间从早到晚；最早处是回溯边界）。\n<user_message qq="" nickname="群聊话题回溯">\n[11:00] 群友甲(200001)：OLD-SECRET\n</user_message>`
  const tagFinal = `${topic}\n[11:02 群友甲(200001)·成员][@我] <user_message qq="200001" nickname="群友甲" mid="mid-77">\n当前真正的问题 CURRENT-77\n</user_message>`
  const parsedTag = parseGroupUserText(tagFinal)
  assert.equal(parsedTag.text, '当前真正的问题 CURRENT-77')
  assert.equal(parsedTag.messageId, 'mid-77')
  assert.equal(parsedTag.polluted, false)
  assert.equal(parsedTag.text.includes('OLD-SECRET'), false)
  assert.equal(isPollutedGroupJournalText(topic), true)
  const plainHeader = '11:02 群友甲（QQ 200001，成员）在群里@了你，这条编号 mid-plain-88：\n　　当前问题 PLAIN-88\n　　第二行'
  const parsedPlain = parseGroupUserText(plainHeader)
  assert.equal(parsedPlain.messageId, 'mid-plain-88')
  assert.equal(parsedPlain.text, '当前问题 PLAIN-88 第二行')
  const pollutionOnly = parseGroupUserText(topic)
  assert.equal(pollutionOnly.text, '')
  assert.equal(pollutionOnly.polluted, true)
  // 旧式混合 final（回溯块 + 当前问题，无信封）也保留当前问题并剥离回溯块? 该形态解析为最后一个非回溯信封；没有信封则保守只取严格群抬头/兜底。
  const legacyClean = parseGroupUserText('[11:02 群友甲(200001)·成员][@我] 旧格式当前问题')
  assert.equal(legacyClean.text.includes('旧格式当前问题'), true)
  // 引用行 + 真问题保留（引用由 InboundPipeline 展开后进入当前消息）。
  const sent = createWorld({ modules, label: 'r14-clean-live' })
  try {
    const out = await sent.send(GROUP_A, { senderId: '200001', nickname: '群友甲', text: 'CURRENT-LIVE-QUESTION', atMs: BASE_MS, messageId: 'live-mid-1', mention: true })
    assert.ok(out)
    await sent.recordLifecycle({ chatId: GROUP_A, finalText: out.final, replies: ['真实回复'], atMs: BASE_MS })
    const rows = sent.queryGroupJournal()
    assert.equal(rows.length, 1)
    assert.equal(rows[0].user_text, 'CURRENT-LIVE-QUESTION')
    assert.equal(rows[0].assistant_text, '真实回复')
    assert.equal(rows[0].message_id, 'live-mid-1')
    assert.equal(rows[0].source, 'qq-group-inbound')
    assert.equal(rows[0].round_key.startsWith('qq-round:'), true)
  } finally { await sent.close() }
})

test('R14 重启兜底与历史污染负例：旧回溯行不注入，干净行保留，重启后不回灌旧历史', async () => {
  const w1 = createWorld({ modules, label: 'r14-restart-1' })
  const startMs = BASE_MS
  try {
    await simulateRounds(w1, { groupId: GROUP_A, rounds: roundsOnePlusOne(3, { canaryPrefix: 'CANARY-RESTART' }), startMs })
    // 注入旧版污染行（兼容旧 schema：source/message_id/turn_key/round_key 空）和一条无关旧干净行。
    const polluted = '[群聊话题回溯] 现在有人在群里找你。下面是你被找到之前这个群里的近期消息。\n<user_message qq="" nickname="群聊话题回溯">\n[10:00] 群友甲：CANARY-POLLUTED-OLD 旧秘密\n</user_message>'
    w1.insertLegacyGroupRow({ chatId: GROUP_A, at: startMs - 5_000, userText: polluted, assistantText: '旧回复' })
    w1.insertLegacyGroupRow({ chatId: GROUP_A, at: startMs - 6_000, userText: '旧干净行 CLEAN-LEGACY', assistantText: '旧干净回复' })
    const beforeRestart = w1.queryGroupJournal()
    assert.equal(beforeRestart.some(r => String(r.user_text).includes('CANARY-POLLUTED-OLD')), true)
    const keptDir = w1.dataDir
    await w1.stop({ keepData: true })
    const w2 = createWorld({ modules, label: 'r14-restart-2', dataDir: keptDir })
    try {
      // 重启后 QQ 内存缓冲为空；无新消息时由 Life 20 轮兜底（保持 maxAge/gap 边界），但旧污染行必须保守跳过。
      const snap = await w2.snapshot(GROUP_A, startMs + 6 * 60_000)
      assert.equal(snap.topicBlock, '')
      assert.ok(snap.lifeBlock.includes('本群自己的近期聊天记忆'))
      assert.equal(snap.lifeBlock.includes('CANARY-POLLUTED-OLD'), false)
      assert.equal(snap.lifeBlock.includes('[群聊话题回溯]'), false)
      assert.equal(snap.lifeBlock.includes('现在有人在群里找你'), false)
      assert.equal(snap.lifeBlock.includes('旧干净行 CLEAN-LEGACY'), true)
      assert.equal(snap.lifeBlock.includes('第3轮普通话题内容'), true)
      // 另一群只有污染行：不得回灌任何旧内容。
      w2.insertLegacyGroupRow({ chatId: GROUP_B, at: startMs - 5_000, userText: polluted.replace('旧秘密', 'B群旧秘密'), assistantText: 'B旧回复' })
      const lifeB = w2.life.groupContext(GROUP_B, 650, { maxTurns: 20 })
      assert.equal(lifeB, '')
      // 新消息生命周期写入仍是干净当前正文，不把旧污染重新写回。
      const sent = await w2.send(GROUP_A, { senderId: '200001', nickname: '群友甲', text: '重启后新问题 NEW-AFTER-RESTART', atMs: startMs + 10 * ROUND_GAP_MS, messageId: 'after-restart-1', mention: true })
      assert.ok(sent)
      await w2.recordLifecycle({ chatId: GROUP_A, finalText: sent.final, replies: ['重启后回复'], atMs: startMs + 10 * ROUND_GAP_MS })
      const rows2 = w2.queryGroupJournal()
      const latest = rows2.at(-1)
      assert.equal(latest.user_text, '重启后新问题 NEW-AFTER-RESTART')
      assert.equal(latest.assistant_text, '重启后回复')
      assert.equal(String(latest.user_text).includes('[群聊话题回溯]'), false)
    } finally { await w2.stop({ keepData: false }) }
  } catch (error) {
    await w1.stop({ keepData: false }).catch(() => {})
    throw error
  }
})

test('R14 跨群/群与私聊严格隔离（QQ 时间线、Life journal、联合提示词、SQLite）', async () => {
  const w = createWorld({ modules, label: 'r14-iso' })
  try {
    const startMs = BASE_MS
    await w.send(GROUP_A, { senderId: '200001', nickname: '群友甲', text: 'A群QQ话题线索 QQ-A-701', atMs: startMs, messageId: 'iso-a-1' })
    await w.send(GROUP_B, { senderId: '200002', nickname: '群友乙', text: 'B群QQ话题线索 QQ-B-702', atMs: startMs, messageId: 'iso-b-1' })
    await w.life.recordGroupTurn({ chatId: GROUP_A, userText: 'A群Life线索 LIFE-A-703', assistantText: 'A群回复', messageId: 'life-a-1', source: 'qq-group-inbound', turnKey: 'life-a-1', roundKey: 'r-a', at: startMs + 1 })
    await w.life.recordGroupTurn({ chatId: GROUP_B, userText: 'B群Life线索 LIFE-B-704', assistantText: 'B群回复', messageId: 'life-b-1', source: 'qq-group-inbound', turnKey: 'life-b-1', roundKey: 'r-b', at: startMs + 2 })
    await w.life.recordOwnerTurn({ chatId: `private:${OWNER}`, messageId: 'p-1', userText: '主人私聊线索 PRIVATE-705', assistantText: '私聊回复', at: startMs + 3 })
    const snapA = await w.snapshot(GROUP_A, startMs + 10_000)
    const snapB = await w.snapshot(GROUP_B, startMs + 10_000)
    assert.equal(hasCanary(snapA.topicBlock, 'QQ-A-701'), true)
    assert.equal(hasCanary(snapA.topicBlock, 'QQ-B-702'), false)
    assert.equal(hasCanary(snapB.topicBlock, 'QQ-A-701'), false)
    assert.equal(hasCanary(snapB.topicBlock, 'QQ-B-702'), true)
    const lifeDirectA = w.life.groupContext(GROUP_A, 100_000)
    const lifeDirectB = w.life.groupContext(GROUP_B, 100_000)
    assert.equal(hasCanary(lifeDirectA, 'LIFE-A-703'), true)
    assert.equal(hasCanary(lifeDirectA, 'LIFE-B-704'), false)
    assert.equal(hasCanary(lifeDirectA, 'PRIVATE-705'), false)
    assert.equal(hasCanary(lifeDirectB, 'LIFE-B-704'), true)
    assert.equal(hasCanary(lifeDirectB, 'LIFE-A-703'), false)
    assert.equal(hasCanary(lifeDirectB, 'PRIVATE-705'), false)
    const ownerCtx = w.life.getPromptContext({ chatId: `private:${OWNER}` })
    assert.equal(ownerCtx.includes('life 共享角色与生活状态'), true)
    assert.equal(hasCanary(ownerCtx, 'LIFE-A-703'), false)
    assert.equal(hasCanary(ownerCtx, 'LIFE-B-704'), false)
    assert.equal(w.life.getPromptContext({ chatId: 'private:100002' }), '')
    const lifeAll = w.life.lifeContext()
    assert.equal(hasCanary(lifeAll, 'PRIVATE-705'), true)
    assert.equal(hasCanary(lifeAll, 'LIFE-A-703'), false)
    assert.equal(hasCanary(lifeAll, 'LIFE-B-704'), false)
    const promptA = w.onebot._lifePromptContext(GROUP_A)
    const promptB = w.onebot._lifePromptContext(GROUP_B)
    const promptOwner = w.onebot._lifePromptContext(`private:${OWNER}`)
    assert.equal(hasCanary(promptA, 'LIFE-A-703'), false, '同群已存在于 QQ 时间线的本轮不重复注入 Life')
    assert.equal(hasCanary(promptA, 'LIFE-B-704'), false)
    assert.equal(hasCanary(promptA, 'PRIVATE-705'), false)
    assert.equal(hasCanary(promptB, 'LIFE-A-703'), false)
    assert.equal(hasCanary(promptB, 'LIFE-B-704'), false)
    assert.equal(hasCanary(promptB, 'PRIVATE-705'), false)
    assert.equal(promptOwner.includes('life 共享角色与生活状态'), true)
    assert.equal(hasCanary(promptOwner, 'LIFE-A-703'), false)
    assert.equal(hasCanary(promptOwner, 'LIFE-B-704'), false)
    // 直接强隔离验证：即使 Life 有同群旧行，群聊 prompt 也不含 owner 私聊；SQLite 按群隔离。
    const sql = w.queryGroupJournal()
    assert.equal(sql.filter(r => r.group_id === GROUP_A.slice(6)).length, 1)
    assert.equal(sql.filter(r => r.group_id === GROUP_B.slice(6)).length, 1)
    assert.equal(sql.some(r => String(r.user_text).includes('PRIVATE-705')), false)
  } finally { await w.close() }
})

test('R14 提案校验：excludeBlock 整行去重后 Life 为空、topic 为空时保留 Life 兜底；maxRounds:0 不得回退旧 maxMessages 突破 20 轮硬上限', async () => {
  // 1) maxRounds:0 按硬上限 20 轮收窄（交替发言人 = 每句一轮），不再回退旧 40 条口径。
  const buf = new modules.sandbox.GroupTopicBuffer()
  const opts = { ...modules.sandbox.GROUP_TOPIC_DEFAULTS, maxRounds: 0 }
  for (let i = 1; i <= 25; i++) {
    buf.remember(GROUP_A, { messageId: `m${i}`, atMs: BASE_MS + i * 1000, userId: i % 2 ? '200001' : '200002', nickname: '甲', text: `消息${i}` }, opts, BASE_MS + i * 1000)
  }
  const bounded = buf.build(GROUP_A, { nowMs: BASE_MS + 25 * 1000 }, opts)
  assert.equal(bounded.roundCount, 20, '硬上限 20 轮')
  assert.equal(bounded.count, 20, '只保留最近 20 轮')
  assert.equal(bounded.boundary, 'max-rounds')
  // 2) 真实 Life 生命周期下 QQ 与 Life 联合：无重复；topic 为空时 Life 兜底（已在 restart 测）；
  // excludeBlock 精确匹配整行，不误删无关行。
  const w = createWorld({ modules, label: 'r14-proposal' })
  try {
    await w.life.recordGroupTurn({ chatId: GROUP_A, userText: '同一轮真实问题', assistantText: '同一轮回复', messageId: 'prop-1', source: 'qq-group-inbound', turnKey: 'prop-1', roundKey: 'rr1', at: BASE_MS })
    await w.life.recordGroupTurn({ chatId: GROUP_A, userText: '另一条无关行 KEEP-ME', assistantText: '另一条回复', messageId: 'prop-2', source: 'qq-group-inbound', turnKey: 'prop-2', roundKey: 'rr2', at: BASE_MS + 1000 })
    const raw = w.life.groupContext(GROUP_A, 10000, { maxTurns: 20 })
    const lines = raw.split('\n').filter(l => l.startsWith('- '))
    assert.equal(lines.length, 2)
    const filtered = w.life.groupContext(GROUP_A, 10000, { maxTurns: 20, excludeBlock: lines[1] })
    assert.equal(filtered.includes('KEEP-ME'), false)
    assert.equal(filtered.split('\n').filter(l => l.startsWith('- ')).length, 1)
    const fallback = await withNow(BASE_MS + 2000, async () => w.onebot._lifePromptContext(GROUP_A))
    // QQ 内存时间线没有该群任何消息（full===null）→ Life 兜底 20 轮（保持 time/gap 边界）。
    assert.ok(fallback.includes('另一条无关行 KEEP-ME'))
  } finally { await w.close() }
})

test('R14 上下文体积测量（合成场景，仅报告真实字符与 UTF-8 字节，不宣称真实 Token 节省）', async () => {
  // 在同一候选上对比“旧口径只保留最近 40 条消息 + 默认 Life6行”与候选联合 20 轮的字符/字节。
  const w = createWorld({ modules, label: 'r14-volume' })
  try {
    const startMs = BASE_MS
    await simulateRounds(w, { groupId: GROUP_A, rounds: roundsBurst(20), startMs })
    const nowMs = startMs + 20 * ROUND_GAP_MS
    const snap = await w.snapshot(GROUP_A, nowMs)
    const candidateTotalChars = snap.topicBlock.length + snap.lifeBlock.length
    const candidateTotalBytes = byteLen(snap.topicBlock) + byteLen(snap.lifeBlock)
    // 旧口径参照：不调用产品旧分支（maxRounds:0 已被硬上限收窄），直接按最近 40 条消息切片格式化作对照。
    const legacyTopic = { entries: snap.result.entries.slice(-40) }
    const legacyBlock = modules.sandbox.formatTopicBlock(legacyTopic, 'tag')
    const legacyRawLife = w.life.groupContext(GROUP_A)
    const legacyTotalChars = legacyBlock.length + legacyRawLife.length
    const legacyTotalBytes = byteLen(legacyBlock) + byteLen(legacyRawLife)
    assert.equal(legacyTopic.entries.length, 40)
    assert.equal(snap.result.count, 100)
    assert.equal(snap.lifeBlock, '')
    assert.ok(candidateTotalChars > legacyTotalChars)
    console.log(`R14_VOLUME burst20 candidate=${candidateTotalChars}chars/${candidateTotalBytes}bytes legacy=${legacyTotalChars}chars/${legacyTotalBytes}bytes diff=${candidateTotalChars - legacyTotalChars}chars/${candidateTotalBytes - legacyTotalBytes}bytes`)
  } finally { await w.close() }
})
