// 离线测试：QQ 桥持久层（SQLite WAL）——旧 JSON 迁移、日志裁剪、回合幂等、outbox 状态机与崩溃恢复。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL, fileURLToPath } from 'node:url'
import { mirrorOverlay } from './helpers/overlay-mirror.mjs'
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const mirror = mirrorOverlay('xiaoman-qq-store-mirror-')
const lifeLib = mirror.lifeLib
const { openQqDurableStore, OUTBOX_MAX_PENDING } = await import(pathToFileURL(path.join(lifeLib, 'qq-durable-store.mjs')).href)
const { createQQOwnerBridge } = await import(pathToFileURL(path.join(lifeLib, 'qq-owner-bridge.mjs')).href)
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-qq-store-'))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
const OWNER_CHAT = 'dm:100010001'


test('SQLite v1 → v2 迁移：旧 outbox 自动增加租约令牌列，旧待发消息仍可领取', () => {
  const d = dir()
  try {
    const db = new DatabaseSync(path.join(d, 'qq-bridge.sqlite'))
    db.exec(`
      CREATE TABLE outbox (
        id TEXT PRIMARY KEY, text TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '',
        created_at INTEGER NOT NULL, state TEXT NOT NULL DEFAULT 'pending',
        attempts INTEGER NOT NULL DEFAULT 0, last_attempt_at INTEGER NOT NULL DEFAULT 0,
        next_attempt_at INTEGER NOT NULL DEFAULT 0, lease_until INTEGER NOT NULL DEFAULT 0,
        sent_at INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT ''
      );
      INSERT INTO outbox(id, text, created_at) VALUES ('legacy-v1', 'old pending', 1000);
      PRAGMA user_version = 1;
    `)
    db.close()
    const s = openQqDurableStore({ dir: d, now: () => 2000 })
    assert.equal(s.stats().schema, 2)
    assert.equal(s.stats().synchronous, 2, 'WAL connection must use FULL synchronous commits')
    const claim = s.claimNextOutbox({ at: 2000 })
    assert.equal(claim.id, 'legacy-v1')
    assert.ok(claim.lease_token)
    assert.equal(s.completeOutbox('legacy-v1', { at: 2001, leaseToken: claim.lease_token }), true)
    s.close()
  } finally { cleanup(d) }
})

test('旧版 JSON 迁移进 SQLite：主人日志、群日志、outbox 与配额元数据不丢，重复打开不重复导入', async () => {
  const d = dir()
  try {
    const pd = path.join(d, 'memory-policy'); fs.mkdirSync(pd, { recursive: true })
    fs.writeFileSync(path.join(pd, 'qq-owner-journal.json'), JSON.stringify({ version: 1, turns: [
      { at: 1000, messageId: 'm1', userHash: 'h1', userText: '旧日志里的主人私聊原文', assistantText: '旧回复' },
      { at: 2000, redacted: true, categories: ['credentials'] },
    ] }))
    fs.writeFileSync(path.join(pd, 'qq-group-journals.json'), JSON.stringify({ version: 1, groups: { '123456789': [
      { at: 3000, userText: '旧群聊原文', assistantText: '群回复' },
      { at: 4000, redacted: true, categories: ['private'] },
    ] } }))
    fs.writeFileSync(path.join(pd, 'qq-owner-outbox.json'), JSON.stringify({ version: 1, pending: [{ id: 'old1', text: '旧的待发分享消息', reason: 'life-share', at: 5000 }], lastSentAt: 4000, lastAttemptAt: 4500, day: '2026-12-27', dayCount: 1 }))
    const f = { getConfig: () => ({ masterEnabled: true }), getVoice: () => 'voice', logger: { warn() {} } }
    const b = createQQOwnerBridge({ dataDir: d, ...f })
    assert.equal(b.status().storage, 'sqlite-wal')
    assert.equal(b.status().journalTurns, 2)
    assert.equal(b.status().groupCount, 1)
    assert.equal(b.status().pendingProactive, 1)
    assert.match(b.lifeContext(), /旧日志里的主人私聊原文/)
    assert.match(b.getPromptContext({ chatId: 'group:123456789' }), /旧群聊原文/)
    assert.doesNotMatch(b.getPromptContext({ chatId: 'group:123456789' }), /旧日志里的主人私聊原文/)
    b.close()
    const b2 = createQQOwnerBridge({ dataDir: d, ...f })
    assert.equal(b2.status().journalTurns, 2)
    assert.equal(b2.status().groupCount, 1)
    assert.equal(b2.status().pendingProactive, 1)
    assert.equal(b2.status().durable.mode, 'sqlite-wal')
    assert.ok(fs.existsSync(b2.status().storeFile))
    b2.close()
  } finally { cleanup(d) }
})

test('日志裁剪：主人日志最多 40 轮、每群最多 20 轮、最多保留 50 个群', () => {
  const d = dir()
  try {
    const store = openQqDurableStore({ dir: d, now: () => 1000 })
    for (let i = 1; i <= 45; i++) store.appendOwnerTurn({ turnKey: 'k' + i, at: i, userText: 'u' + i, assistantText: 'a' + i })
    assert.equal(store.ownerCount(), 40)
    assert.equal(store.recentOwnerTurns(40)[0].userText, 'u6')
    assert.equal(store.appendOwnerTurn({ turnKey: 'k45', at: 45, userText: 'dup' }), false) // 同 turn_key 幂等
    for (let i = 1; i <= 25; i++) store.appendGroupTurn('123456789', { at: i, userText: 'g' + i, assistantText: 'r' + i })
    const g = store.recentGroupTurns('123456789', 20)
    assert.equal(g.length, 20); assert.equal(g[0].userText, 'g6')
    for (let gi = 0; gi < 55; gi++) store.appendGroupTurn(String(200000000 + gi), { at: gi, userText: 'x', assistantText: 'y' })
    assert.equal(store.groupCount(), 50)
    assert.equal(store.recentGroupTurns('200000000').length, 0) // 最早的群被淘汰
    store.close()
  } finally { cleanup(d) }
})

test('outbox 状态机：幂等入队、上限 20、领用租约、崩溃回收、指数退避、发送后去重', () => {
  const d = dir()
  try {
    let t = 100_000
    const s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ id: 'a', text: 'hello', reason: 'r', at: t }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'a', text: 'hello', reason: 'r', at: t }).duplicate, true)
    const claimed = s.claimNextOutbox({ at: t })
    assert.equal(claimed.id, 'a'); assert.equal(claimed.attempts, 1)
    assert.equal(s.claimNextOutbox({ at: t }), null) // sending 且租约未过期
    assert.equal(s.stats().sending, 1)
    s.close() // 模拟崩溃：没发完也没回滚

    t += 5000
    const s2 = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s2.stats().recoveredOnOpen, 1)
    assert.equal(s2.claimNextOutbox({ at: t }), null) // 恢复后先等一个 retryMs，避免重启瞬间重发
    const again = s2.claimNextOutbox({ at: t + 2001 })
    assert.equal(again.id, 'a'); assert.equal(again.attempts, 2)
    s2.failOutbox('a', { at: t + 2001, error: 'network', leaseToken: again.lease_token })
    assert.equal(s2.outboxError('a'), 'network'); assert.equal(s2.outboxPendingCount(), 1)
    assert.equal(s2.claimNextOutbox({ at: t + 2002 }), null)
    const third = s2.claimNextOutbox({ at: t + 2001 + 4000 }) // attempts=2 → 退避 2000*2=4000
    assert.equal(third.attempts, 3)
    s2.completeOutbox('a', { at: t + 9000, leaseToken: third.lease_token })
    assert.equal(s2.outboxPendingCount(), 0)
    assert.equal(s2.enqueueOutbox({ id: 'a', text: 'hello' }).duplicate, true) // sent 过的 id 不再入队

    for (let i = 0; i < OUTBOX_MAX_PENDING + 5; i++) s2.enqueueOutbox({ id: 'b' + i, text: 'm' + i, at: t + 100 + i })
    assert.equal(s2.outboxPendingCount(), OUTBOX_MAX_PENDING)
    assert.equal(s2.claimNextOutbox({ at: t + 1000 }).id, 'b5') // 最旧的 5 条被淘汰
    s2.close()
  } finally { cleanup(d) }
})


test('outbox 租约栅栏：旧领取者不能确认/失败新领取者的消息，续租可阻止过早回收', () => {
  const d = dir()
  try {
    let t = 10_000
    const s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 500 })
    s.enqueueOutbox({ id: 'fenced', text: 'lease fenced message', at: t })
    const first = s.claimNextOutbox({ at: t })
    assert.ok(first.lease_token)
    assert.equal(s.renewOutboxLease('fenced', { at: t + 800, leaseToken: first.lease_token }), true)
    assert.equal(s.claimNextOutbox({ at: t + 1500 }), null) // 续租后的租约仍有效
    const second = s.claimNextOutbox({ at: t + 1900 })
    assert.ok(second)
    assert.notEqual(second.lease_token, first.lease_token)
    assert.equal(s.completeOutbox('fenced', { at: t + 1901, leaseToken: first.lease_token }), false)
    assert.equal(s.failOutbox('fenced', { at: t + 1901, error: 'stale sender', leaseToken: first.lease_token }), false)
    assert.equal(s.outboxPendingCount(), 1)
    assert.equal(s.completeOutbox('fenced', { at: t + 1902, leaseToken: second.lease_token }), true)
    assert.equal(s.outboxPendingCount(), 0)
    s.close()
  } finally { cleanup(d) }
})

test('回合写入幂等：同一 messageId+at+原文只记一次、只调一次提炼模型；重启后仍判重', async () => {
  const d = dir()
  try {
    const calls = { models: 0, manuals: [] }
    const f = {
      getConfig: () => ({ masterEnabled: true }), getVoice: () => 'voice', logger: { warn() {} },
      invokeModel: async () => { calls.models++; return JSON.stringify({ episodeSummary: '', memories: [], mood: null }) },
      getLongTermMemory: () => ({ addManual(text) { calls.manuals.push(text); return { ok: true, id: 'm' } } }),
      now: () => 5000,
    }
    const b = createQQOwnerBridge({ dataDir: d, ...f })
    const input = { chatId: OWNER_CHAT, messageId: 'same-msg', userText: '今天天气不错，我去散步了', assistantText: '嗯，散散步挺好。', at: 5000 }
    const r1 = await b.recordOwnerTurn(input)
    const r2 = await b.recordOwnerTurn(input)
    assert.equal(r1.journaled, true); assert.equal(r1.duplicate, undefined)
    assert.equal(r2.duplicate, true); assert.equal(r2.journaled, false)
    assert.equal(b.status().journalTurns, 1); assert.equal(b.status().duplicateTurns, 1)
    assert.equal(calls.models, 1)
    b.close()
    const b2 = createQQOwnerBridge({ dataDir: d, ...f })
    const r3 = await b2.recordOwnerTurn(input)
    assert.equal(r3.duplicate, true); assert.equal(calls.models, 1)
    b2.close()
  } finally { cleanup(d) }
})

test('主人私聊键兼容 private:<owner>（dsh-onebot 的 chatId）；未绑定主人时退回格式判断', async () => {
  const d = dir()
  try {
    const f = { getConfig: () => ({ masterEnabled: true }), getVoice: () => 'voice', logger: { warn() {} } }
    const b = createQQOwnerBridge({ dataDir: d, ...f })
    const r = await b.recordOwnerTurn({ chatId: 'private:100010001', messageId: 'p1', userText: '今天天气不错', assistantText: '是呀' })
    assert.equal(r.ok, true); assert.equal(r.journaled, true)
    assert.match(b.lifeContext(), /今天天气不错/)
    assert.equal((await b.recordTurn({ chatId: 'group:123456789', userText: '群里说话', assistantText: '嗯' })).group, true)
    b.close()
  } finally { cleanup(d) }
})
