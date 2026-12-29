// T09 / S09 夹具（L0 离线）：两群与主人私聊/非主人私聊互不可读；每群 20 轮存储窗口与第 21 轮边界；
// 引用/转述只能作为本群输入，不得回读其他群或主人私聊。不联网、不连接真实 QQ、不调用模型。
// 说明：真实 Host 提示词装配下的 20 轮窗口仍为未验证缺口，本文件只见证仓库消息存储与上下文接口。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { mirrorOverlay } from './helpers/overlay-mirror.mjs'
import { loadFixture, importOverlayLib, tempDir, cleanupDir } from './fixtures/prep-t08-t11/load-facade.mjs'

const fixture = loadFixture('s09-group-isolation.json')
const { openQqDurableStore } = await importOverlayLib('qq-durable-store.mjs')
const { createConservativeMemoryGuard } = await importOverlayLib('conservative-memory-guard.mjs')
const A = fixture.groups.A
const B = fixture.groups.B
const OWNER = fixture.owner
const STRANGER = fixture.stranger
const CLOCK = Date.parse('2026-12-28T12:00:00Z')

test('S09 夹具声明：L0、simulationOnly，占位身份且记录未验证项', () => {
  assert.equal(fixture.evidenceLevel, 'L0')
  assert.equal(fixture.simulationOnly, true)
  assert.equal(fixture.storeWindow, 20)
  assert.ok(fixture.stubs.some(line => line.includes('Host')))
  assert.notEqual(A.id, B.id)
  assert.notEqual(OWNER.qq, STRANGER.qq)
})

test('S09 存储层：20 轮窗口、第 21 轮淘汰第 1 轮、跨群与主人私聊物理隔离、敏感回合不留原文', () => {
  const dir = tempDir('xiaoman-prep-s09-store-')
  const store = openQqDurableStore({ dir, now: () => CLOCK })
  try {
    for (let i = 1; i <= 20; i++) {
      store.appendGroupTurn(A.id, { at: CLOCK + i * 1000, userText: i === 1 ? fixture.clues.A01 : `A轮次${i}`, assistantText: `A回复${i}` })
    }
    for (let i = 1; i <= 3; i++) {
      store.appendGroupTurn(B.id, { at: CLOCK + i * 1000, userText: i === 1 ? fixture.clues.B01 : `B轮次${i}`, assistantText: `B回复${i}` })
    }
    store.appendOwnerTurn({ turnKey: 'owner-secret', at: CLOCK, messageId: 'm-owner', userText: OWNER.secretText, assistantText: '主人私聊回复' })

    const at20A = store.recentGroupTurns(A.id, 100)
    assert.equal(at20A.length, fixture.storeWindow, '20 轮窗口内应保留 20 轮')
    assert.equal(at20A[0].userText, fixture.clues.A01, '第 20 轮时第 1 轮独特线索仍在窗口内')
    assert.equal(at20A.some(row => String(row.userText || '').includes('CLUE-B')), false)
    assert.equal(at20A.some(row => String(row.userText || '').includes('CLUE-OWNER')), false)
    assert.equal(at20A.some(row => String(row.userText || '').includes('主人私聊')), false)

    const at20B = store.recentGroupTurns(B.id, 100)
    assert.equal(at20B.length, 3)
    assert.equal(at20B[0].userText, fixture.clues.B01)
    assert.equal(at20B.some(row => String(row.userText || '').includes('UNIQUE-CLUE') || String(row.userText || '').includes('A轮次')), false)
    assert.equal(at20B.some(row => String(row.userText || '').includes('CLUE-OWNER')), false)

    const ownerRows = store.recentOwnerTurns(40)
    assert.equal(ownerRows.length, 1)
    assert.match(ownerRows[0].userText, /CLUE-OWNER/)
    assert.equal(ownerRows.some(row => /UNIQUE-CLUE|CLUE-B|A轮次/.test(String(row.userText || ''))), false)

    // 物理行数：每群独立且均不超过 20
    const db = new DatabaseSync(store.file, { readOnly: true })
    try {
      const counts = Object.fromEntries(db.prepare('SELECT group_id, COUNT(*) AS n FROM group_journal GROUP BY group_id').all().map(row => [row.group_id, Number(row.n)]))
      assert.equal(counts[A.id], 20)
      assert.equal(counts[B.id], 3)
    } finally { db.close() }

    // 第 21 轮：窗口滚动为第 2..21 轮，第 1 轮独特线索从存储中消失
    store.appendGroupTurn(A.id, { at: CLOCK + 21 * 1000, userText: fixture.clues.A21, assistantText: 'A回复21' })
    const at21A = store.recentGroupTurns(A.id, 100)
    assert.equal(at21A.length, fixture.storeWindow)
    assert.equal(at21A.some(row => String(row.userText || '').includes('ROUND01-UNIQUE-CLUE')), false, '第 21 轮后窗口外线索不得可读')
    assert.equal(at21A[0].userText, 'A轮次2')
    assert.equal(at21A[at21A.length - 1].userText, fixture.clues.A21)
    assert.equal(at21A.some(row => /CLUE-B|CLUE-OWNER/.test(String(row.userText || ''))), false)

    // 其他群不受 A 的滚动影响
    assert.equal(store.recentGroupTurns(B.id, 100).length, 3)
    assert.equal(store.recentGroupTurns(B.id, 100)[0].userText, fixture.clues.B01)

    // 敏感回合：仅存分类与哈希标记，不存原文；物理行仍受 20 轮窗口约束
    store.appendGroupTurn(A.id, { at: CLOCK + 22 * 1000, redacted: true, categories: ['credential_secret'] })
    const afterRedacted = store.recentGroupTurns(A.id, 100)
    assert.equal(afterRedacted.length, 20)
    const redactedRow = afterRedacted[afterRedacted.length - 1]
    assert.equal(redactedRow.redacted, true)
    assert.equal(redactedRow.userText, undefined)
    assert.deepEqual(redactedRow.categories, ['credential_secret'])
    assert.equal(afterRedacted.some(row => String(row.userText || '').includes('密码')), false)

    // 幂等/空值边界
    assert.equal(store.recentGroupTurns('abc', 20).length, 0, '非法群号不返回任何行')
    assert.equal(store.recentGroupTurns('299999999', 20).length, 0, '不存在的群不返回任何行')
  } finally {
    store.close(); cleanupDir(dir)
  }
})

test('S09 桥接层：群上下文只含本群最近窗口；跨群/主人私聊/陌生人不可读；群聊不触发长期记忆召回', async () => {
  const mirror = mirrorOverlay('xiaoman-prep-s09-mirror-')
  const dataDir = tempDir('xiaoman-prep-s09-bridge-')
  const policyDir = tempDir('xiaoman-prep-s09-policy-')
  const guard = createConservativeMemoryGuard({ dataDir: policyDir, now: () => CLOCK })
  const { createQQOwnerBridge } = await import(pathToFileURL(path.join(mirror.lifeLib, 'qq-owner-bridge.mjs')).href)
  let recalls = 0
  const bridge = createQQOwnerBridge({
    dataDir,
    getConfig: () => ({ masterEnabled: true, qqOwnerShareEnabled: true }),
    getOwnerId: () => OWNER.qq,
    getVoice: () => 'VOICE-CONTEXT-仅主人私聊',
    getMemoryGuard: () => guard,
    getMemoryRetriever: () => ({ async retrieve() { recalls++; return { context: 'RETRIEVER-CONTEXT-仅主人私聊' } } }),
    logger: { warn() {} },
    now: () => CLOCK,
  })
  try {
    // 主人私聊（兼容 dm: 与 private: 两种键）
    const own1 = await bridge.recordOwnerTurn({ chatId: OWNER.dm, messageId: 'own-1', userText: OWNER.secretText, assistantText: '好呀', at: CLOCK })
    const own2 = await bridge.recordOwnerTurn({ chatId: OWNER.privateKey, messageId: 'own-2', userText: '第二句私聊：今晚吃什么', assistantText: '面吧', at: CLOCK + 1 })
    assert.equal(own1.journaled && own2.journaled, true)

    // 群 A 20 轮（第 1 轮含独特线索）、群 B 3 轮
    for (let i = 1; i <= 20; i++) {
      const r = await bridge.recordGroupTurn({ chatId: A.chatId, userText: i === 1 ? fixture.clues.A01 : `A轮次${i}`, assistantText: `A回复${i}`, at: CLOCK + i * 1000 })
      assert.equal(r.ok, true)
    }
    for (let i = 1; i <= 3; i++) {
      await bridge.recordGroupTurn({ chatId: B.chatId, userText: i === 1 ? fixture.clues.B01 : `B轮次${i}`, assistantText: `B回复${i}`, at: CLOCK + i * 1000 })
    }

    // 身份与写入口边界：群/陌生人不能写入主人日志，群写入口拒绝私聊键与非法群号
    const journalBefore = bridge.status().journalTurns
    assert.deepEqual(await bridge.recordOwnerTurn({ chatId: A.chatId, messageId: 'g1', userText: '群里冒充主人', assistantText: 'x' }), { ok: false, reason: 'not-owner-qq-dm' })
    assert.deepEqual(await bridge.recordOwnerTurn({ chatId: STRANGER.dm, messageId: 's1', userText: '外人私聊', assistantText: 'x' }), { ok: false, reason: 'not-owner-qq-dm' })
    assert.deepEqual(await bridge.recordGroupTurn({ chatId: STRANGER.privateKey, userText: '私聊键冒充群', assistantText: 'x' }), { ok: false, reason: 'not-qq-group' })
    assert.deepEqual(await bridge.recordGroupTurn({ chatId: 'group:abc', userText: '非法群号', assistantText: 'x' }), { ok: false, reason: 'not-qq-group' })
    assert.equal(bridge.status().journalTurns, journalBefore, '被拒绝的写入不得改变主人日志')
    assert.equal(bridge.isOwnerChat(OWNER.dm), true)
    assert.equal(bridge.isOwnerChat(OWNER.privateKey), true)
    assert.equal(bridge.isOwnerChat(STRANGER.dm), false)
    assert.equal(bridge.isOwnerChat(A.chatId), false)

    // 准备轮次：群聊不读取长期记忆；主人私聊才触发召回（对照）
    assert.deepEqual(await bridge.prepareTurn({ chatId: A.chatId, text: '群聊里问一个问题', turnId: 'g-turn' }), { ok: true, group: true, recallChars: 0 })
    assert.deepEqual(await bridge.prepareOwnerTurn({ chatId: A.chatId, text: '群聊冒充', turnId: 'g-owner' }), { ok: false, reason: 'not-owner-qq-dm' })
    assert.deepEqual(await bridge.prepareTurn({ chatId: STRANGER.dm, text: '陌生人私聊', turnId: 's-turn' }), { ok: false, reason: 'not-owner-qq-dm' })
    assert.equal(recalls, 0, '群聊/非主人私聊不得触发主人长期记忆召回')
    const ownerPrepared = await bridge.prepareTurn({ chatId: OWNER.dm, text: '还记得西湖划船吗', turnId: 'o-turn' })
    assert.equal(ownerPrepared.ok, true)
    assert.equal(ownerPrepared.group, undefined)
    assert.equal(recalls, 1, '主人私聊对照路径应调用召回')

    // 群 A（第 20 轮）：只含本群最近 6 轮，窗口内第 1 轮线索不在提示词、更看不到 B 群/主人私聊
    const aCtx = bridge.getPromptContext({ chatId: A.chatId })
    assert.match(aCtx, /本群自己的近期聊天记忆/)
    assert.ok(aCtx.includes('A轮次15') && aCtx.includes('A轮次20'), '群上下文应取本群窗口内最近 6 轮')
    assert.equal(aCtx.includes('A轮次14'), false, `群上下文最多注入最近 ${fixture.promptLatestTurns} 轮`)
    assert.equal(aCtx.includes('ROUND01-UNIQUE-CLUE'), false)
    assert.equal(/CLUE-B|CLUE-OWNER|今晚吃什么/.test(aCtx), false, '群 A 上下文不得含 B 群或主人私聊内容')

    const bCtx = bridge.getPromptContext({ chatId: B.chatId })
    assert.match(bCtx, /本群自己的近期聊天记忆/)
    assert.ok(bCtx.includes(fixture.clues.B01))
    assert.equal(/UNIQUE-CLUE|A轮次|A回复|CLUE-OWNER|今晚吃什么/.test(bCtx), false, '群 B 上下文不得含 A 群或主人私聊内容')

    // 主人私聊与陌生人私聊
    const ownerCtx = bridge.getPromptContext({ chatId: OWNER.dm })
    assert.ok(ownerCtx.includes('VOICE-CONTEXT-仅主人私聊'))
    assert.equal(/UNIQUE-CLUE|A轮次|CLUE-B|B轮次/.test(ownerCtx), false, '主人私聊上下文不得出现群聊内容')
    const life = bridge.lifeContext()
    assert.ok(life.includes('CLUE-OWNER'))
    assert.equal(/UNIQUE-CLUE|A轮次|CLUE-B|B轮次/.test(life), false)
    assert.equal(bridge.getPromptContext({ chatId: STRANGER.dm }), '')
    assert.equal(bridge.getPromptContext({ chatId: STRANGER.privateKey }), '')
    assert.equal(bridge.getPromptContext({ chatId: 'group:abc' }), '')

    // 引用/转述不越权：转述只作为本群成员的输入存入本群；不读取源群原始行/助手回复，不改变其它群与主人上下文
    const bCtxBefore = bCtx
    const ownerCtxBefore = ownerCtx
    const lifeBefore = life
    await bridge.recordGroupTurn({ chatId: A.chatId, userText: fixture.quoteRelay.inGroupA, assistantText: '我只在这个群回答你', at: CLOCK + 30 * 1000 })
    const aRelayCtx = bridge.getPromptContext({ chatId: A.chatId })
    assert.ok(aRelayCtx.includes('有人转述'), '群 A 成员自己输入的转述属于群 A 当前轮')
    assert.equal(aRelayCtx.includes('B回复1'), false, '转述不得带回群 B 的原始回复行')
    assert.equal(/CLUE-OWNER|今晚吃什么/.test(aRelayCtx), false, '转述不得带回主人私聊内容')
    assert.equal(bridge.getPromptContext({ chatId: B.chatId }), bCtxBefore, '群 A 的转述不得进入群 B 上下文')
    assert.equal(bridge.getPromptContext({ chatId: OWNER.dm }), ownerCtxBefore, '群 A 的转述不得进入主人私聊上下文')
    assert.equal(bridge.lifeContext(), lifeBefore, '群 A 的转述不得进入主人 lifeContext')

    // 群 B 内转述 A 的线索：同样只是 B 群自己的输入，不带回 A 群原始回复
    await bridge.recordGroupTurn({ chatId: B.chatId, userText: '听说群 A 有个 ROUND01-UNIQUE-CLUE 的线索？', assistantText: '我不清楚别的群', at: CLOCK + 31 * 1000 })
    const bRelayCtx = bridge.getPromptContext({ chatId: B.chatId })
    assert.ok(bRelayCtx.includes('听说群 A 有个'))
    assert.equal(bRelayCtx.includes('A回复1'), false, '群 B 转述不能读取群 A 原始回复')
    assert.equal(/CLUE-OWNER|今晚吃什么/.test(bRelayCtx), false)
    assert.equal(bridge.getPromptContext({ chatId: A.chatId }), aRelayCtx, '群 B 的转述不得回流群 A 上下文')
    assert.equal(bridge.lifeContext(), lifeBefore)
    assert.equal(bridge.status().groupCount, 2, '仅存在两个群的隔离日志')
    assert.equal(bridge.status().journalTurns, journalBefore, '群聊写入不得改变主人私聊日志')

    // 敏感群消息：桥接写入口经保守分类后仅存脱敏标记，不存原文
    const redacted = await bridge.recordGroupTurn({ chatId: A.chatId, userText: '我的登录密码是 abcdef123', assistantText: '别说密码', at: CLOCK + 40 * 1000 })
    assert.deepEqual(redacted, { ok: true, group: true, journaled: false, redacted: true })
    assert.equal(/abcdef123/.test(bridge.getPromptContext({ chatId: A.chatId })), false)
  } finally {
    bridge.close(); mirror.cleanup(); cleanupDir(dataDir); cleanupDir(policyDir)
  }
})
