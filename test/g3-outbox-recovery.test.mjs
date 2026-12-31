// R4-H08-G3-R2: schema v3 / outbox 崩溃边界、迟到回执、存储事实与回退隔离的离线测试。
// 只使用真实 SQLite（node:sqlite）与生产 qq-durable-store；不联网、不外发。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openQqDurableStore, QQ_STORE_SCHEMA_VERSION, OUTBOX_MAX_PENDING } from '../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-g3-store-'))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
const BASIS = '["m-ref-1","' + 'a'.repeat(64) + '"]'
const ROW = id => ({ id, text: '主人，小满刚才在 life 里有了个新念头，想告诉你：雨后的散步让我想起小巷里的暖色灯光。', reason: 'life-reflection', basis: BASIS })

function createV2Db(d) {
  const file = path.join(d, 'qq-bridge.sqlite')
  const db = new DatabaseSync(file)
  db.exec(`
    PRAGMA user_version = 2;
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE outbox (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','sent','failed')),
      attempts INTEGER NOT NULL DEFAULT 0,
      last_attempt_at INTEGER NOT NULL DEFAULT 0,
      next_attempt_at INTEGER NOT NULL DEFAULT 0,
      lease_until INTEGER NOT NULL DEFAULT 0,
      sent_at INTEGER NOT NULL DEFAULT 0,
      error TEXT NOT NULL DEFAULT '',
      basis TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE outbox_seen (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL, outcome TEXT NOT NULL DEFAULT 'legacy');
  `)
  const ins = db.prepare('INSERT INTO outbox(id,text,reason,created_at,state,attempts,last_attempt_at,next_attempt_at,lease_until,error,basis) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
  ins.run('r-pending', ROW('r-pending').text, 'life-reflection', 100, 'pending', 0, 0, 0, 0, '', BASIS)
  ins.run('r-sending', '主人，小满刚才在 life 里有了个新念头，想告诉你：旧版在途的反思。', 'life-reflection', 101, 'sending', 1, 110, 0, 5000, '', BASIS)
  ins.run('r-failed', '', 'life-reflection', 102, 'failed', 1, 120, 0, 0, 'outcome-unknown', BASIS)
  ins.run('legacy-unbound', '主人，小满刚才在 life 里有了个新念头，想告诉你：旧版无依据的反思。', 'life-reflection', 103, 'pending', 0, 0, 0, 0, '', '')
  ins.run('normal-pending', '主人，这是一条普通分享。', 'life-share', 104, 'pending', 0, 0, 0, 0, '', '')
  db.prepare("INSERT INTO outbox_seen(id,seen_at,outcome) VALUES('old-seen',90,'sent')").run()
  db.close()
  return file
}

test('G3-R2 存储 v3 从 v2 迁移：带依据 pending 转 held；旧版在途无标记行按结果未知隔离；普通项与 seen 保留且重复打开幂等', () => {
  const d = dir()
  try {
    const file = createV2Db(d)
    const warns = []
    const t = 10_000
    const s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000, warn: m => warns.push(String(m)) })
    assert.equal(QQ_STORE_SCHEMA_VERSION, 3)
    assert.equal(s.getMeta('outbox.schemaFloor'), '3')
    assert.equal(s.stats().schema, 3)
    assert.equal(s.stats().heldReflections, 1)
    assert.equal(s.stats().pendingOutbox, 3, 'held + 普通 pending + 旧版无依据 pending')
    assert.equal(s.stats().quarantinedUnknown, 2, '旧 v2 在途行 + 既有 unknown 行')
    assert.equal(s.stats().sending, 0)
    assert.ok(warns.some(w => w.includes('结果未知')))
    s.close()

    const raw = new DatabaseSync(file)
    const rows = Object.fromEntries(raw.prepare('SELECT id,state,text,error,dispatched_at FROM outbox').all().map(r => [r.id, r]))
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 3)
    assert.equal(rows['r-pending'].state, 'held')
    assert.notEqual(rows['r-pending'].text, '')
    assert.equal(rows['r-sending'].state, 'failed')
    assert.equal(rows['r-sending'].text, '', '旧版在途行无发起标记，不能保留正文等待重发')
    assert.equal(rows['r-sending'].error, 'outcome-unknown')
    assert.equal(rows['r-failed'].state, 'failed')
    assert.equal(rows['legacy-unbound'].state, 'pending')
    assert.equal(rows['normal-pending'].state, 'pending')
    assert.equal(raw.prepare("SELECT outcome FROM outbox_seen WHERE id='old-seen'").get().outcome, 'sent')
    assert.ok(raw.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='outbox'").get().sql.includes("'held'"))
    raw.close()

    // 重复启动：不重复迁移、不丢行、不重复产生隔离警告
    for (let i = 0; i < 3; i++) {
      const againWarns = []
      const s2 = openQqDurableStore({ dir: d, now: () => t + 20_000 + i, leaseMs: 1000, retryMs: 2000, warn: m => againWarns.push(String(m)) })
      assert.equal(s2.stats().pendingOutbox, 3)
      assert.equal(s2.stats().quarantinedOnOpen, 0)
      assert.equal(s2.stats().quarantinedUnknown, 2)
      assert.equal(s2.stats().recoveredOnOpen, 0)
      assert.deepEqual(againWarns, [])
      s2.close()
    }
  } finally { cleanup(d) }
})

test('G3-R2 回退保护：旧版只查 pending/sending，看不到 held；旧版 stamp 版本后重开只告警不破坏隔离', () => {
  const d = dir()
  try {
    const file = createV2Db(d)
    let s = openQqDurableStore({ dir: d, now: () => 10_000, leaseMs: 1000, retryMs: 2000 })
    s.close()

    // 旧版代码（C08/v1）会执行同形状的查询并把自己版本写回 user_version=1。
    const old = new DatabaseSync(file)
    old.exec('PRAGMA user_version = 1')
    const legacyDue = old.prepare(`SELECT id FROM outbox WHERE state IN ('pending','sending') AND next_attempt_at <= ? AND (state = 'pending' OR lease_until <= ?) ORDER BY created_at ASC, rowid ASC`).all(100_000, 100_000).map(r => r.id)
    assert.equal(legacyDue.includes('r-pending'), false, 'held 反思不会被旧版认领')
    assert.deepEqual(legacyDue, ['legacy-unbound', 'normal-pending'], '旧版只能看到旧版自己的 pending 行')
    // 旧版正常发送其中一条普通分享并写 legacy 去重回执。
    old.prepare("DELETE FROM outbox WHERE id = 'normal-pending'").run()
    old.prepare("INSERT OR IGNORE INTO outbox_seen(id, seen_at) VALUES('normal-pending', 105)").run()
    old.close()

    const warns = []
    s = openQqDurableStore({ dir: d, now: () => 100_000, leaseMs: 1000, retryMs: 2000, warn: m => warns.push(String(m)) })
    assert.ok(warns.some(w => w.includes('旧版代码')))
    assert.equal(s.getMeta('outbox.schemaFloor'), '3')
    assert.equal(s.stats().pendingOutbox, 2, 'held 反思 + 旧版无依据 pending 仍在')
    assert.equal(s.stats().heldReflections, 1)
    const raw = new DatabaseSync(file)
    const heldRow = raw.prepare("SELECT state,text FROM outbox WHERE id='r-pending'").get()
    assert.equal(heldRow.state, 'held')
    assert.notEqual(heldRow.text, '')
    assert.equal(raw.prepare("SELECT outcome FROM outbox_seen WHERE id='normal-pending'").get().outcome, 'legacy')
    raw.close()
    s.close()
  } finally { cleanup(d) }
})

test('G3-R2 崩溃边界：未写发起标记前崩溃安全补发一次；已写标记后崩溃隔离为结果未知且重复启动不重发', () => {
  const d = dir()
  try {
    let t = 50_000
    let s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ ...ROW('held-a'), at: t }).queued, true)
    const claimed = s.claimNextOutbox({ at: t })
    assert.equal(claimed.id, 'held-a')
    assert.equal(claimed.state, 'held')
    assert.equal(claimed.attempts, 1)
    s.close() // 模拟：尚未调用 markOutboxDispatched 即崩溃

    t += 5000
    s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.stats().recoveredOnOpen, 1)
    assert.equal(s.stats().quarantinedOnOpen, 0)
    let raw = new DatabaseSync(s.file)
    let row = raw.prepare("SELECT state,error,dispatched_at,attempts FROM outbox WHERE id='held-a'").get()
    raw.close()
    assert.equal(row.state, 'held')
    assert.equal(row.error, 'recovered-stale-lease')
    assert.equal(row.dispatched_at, 0)
    assert.equal(s.claimNextOutbox({ at: t }), null, '恢复后至少等待 retryMs')
    const again = s.claimNextOutbox({ at: t + 2000 })
    assert.equal(again.id, 'held-a')
    assert.equal(again.attempts, 2)
    assert.equal(s.markOutboxDispatched('held-a', { at: t + 2000 }), true)
    assert.equal(s.markOutboxDispatched('held-a', { at: t + 2000 }), false, '同一次 claim 只能记一次发起标记')
    assert.equal(s.completeOutbox('held-a', { at: t + 2001, outcome: 'sent' }), true)
    assert.equal(s.stats().pendingOutbox, 0)
    assert.equal(s.hasSeenOutbox('held-a'), true)
    s.close()

    // 已写发起标记：无回执的崩溃 -> 未知隔离，不自动重发，重复启动保持
    t = 80_000
    s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ ...ROW('held-b'), at: t }).queued, true)
    assert.equal(s.claimNextOutbox({ at: t }).id, 'held-b')
    assert.equal(s.markOutboxDispatched('held-b', { at: t + 1 }), true)
    s.close() // 模拟：RPC 已提交/可能已提交，回执未落账
    t += 5000
    for (let i = 0; i < 3; i++) {
      s = openQqDurableStore({ dir: d, now: () => t + i * 10_000, leaseMs: 1000, retryMs: 2000 })
      assert.equal(s.stats().pendingOutbox, 0)
      assert.equal(s.stats().quarantinedUnknown, 1)
      raw = new DatabaseSync(s.file)
      row = raw.prepare("SELECT state,text,error,dispatched_at FROM outbox WHERE id='held-b'").get()
      raw.close()
      assert.equal(row.state, 'failed')
      assert.equal(row.text, '')
      assert.equal(row.error, 'outcome-unknown')
      assert.ok(row.dispatched_at > 0)
      assert.equal(s.claimNextOutbox({ at: t + i * 10_000 + 100_000 }), null, '结果未知永不自动重发')
      s.close()
    }
  } finally { cleanup(d) }
})

test('G3-R2 迟到回执：已隔离 failed 行不能被 completeOutbox 改写为成功，也不产生 seen/额度', () => {
  const d = dir()
  try {
    let t = 90_000
    const s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ ...ROW('late-1'), at: t }).queued, true)
    assert.equal(s.claimNextOutbox({ at: t }).id, 'late-1')
    assert.equal(s.markOutboxDispatched('late-1', { at: t + 1 }), true)
    assert.equal(s.failOutbox('late-1', { at: t + 2, uncertain: true }), true)
    assert.equal(s.completeOutbox('late-1', { at: t + 3, outcome: 'sent' }), false)
    assert.equal(s.completeOutbox('late-1', { at: t + 4, outcome: 'sent' }), false)
    assert.equal(s.hasSeenOutbox('late-1'), false)
    assert.equal(s.failOutbox('late-1', { at: t + 5, uncertain: true }), false)
    assert.equal(s.stats().quarantinedUnknown, 1)
    assert.equal(s.outboxError('late-1'), 'outcome-unknown')
    assert.equal(s.stats().pendingOutbox, 0)
    // 未领取的 pending/held 也不能被直接 complete 伪造成功
    assert.equal(s.enqueueOutbox({ ...ROW('late-2'), at: t }).queued, true)
    assert.equal(s.completeOutbox('late-2', { at: t + 6 }), false)
    assert.equal(s.stats().pendingOutbox, 1)
    s.close()
  } finally { cleanup(d) }
})

test('G3-R2 drainReflectionsForRollback 是显式辅助而非唯一防线：只退役未发起的带依据 held，不覆盖已发起事实', () => {
  const d = dir()
  try {
    const t = 120_000
    const s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ ...ROW('drain-a'), at: t }).queued, true)
    assert.equal(s.enqueueOutbox({ ...ROW('drain-b'), at: t + 1 }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'normal-c', text: '普通分享', reason: 'life-share', at: t + 2 }).queued, true)
    // drain-b 已经被领取并写发起标记：不能按 rollback-retired 抹掉未知事实
    assert.equal(s.claimNextOutbox({ at: t + 10 }).id, 'drain-a')
    assert.equal(s.failOutbox('drain-a', { at: t + 11, error: 'not-dispatched:test' }), true)
    assert.equal(s.claimNextOutbox({ at: t + 20_000 }).id, 'drain-a') // 退避后再次领取，这回写标记
    assert.equal(s.markOutboxDispatched('drain-a', { at: t + 20_001 }), true)
    // 新开一个连接同一库不现实（单进程），这里直接在同一 store 上验证 drain 只处理未发起的行
    assert.equal(s.drainReflectionsForRollback({ at: t + 20_002 }), 1, '只退役未领取的 drain-b')
    assert.equal(s.outboxError('drain-b'), 'rollback-retired')
    assert.equal(s.hasSeenOutbox('drain-b'), false)
    const raw = new DatabaseSync(s.file)
    const inflight = raw.prepare("SELECT state,text,dispatched_at FROM outbox WHERE id='drain-a'").get()
    raw.close()
    assert.equal(inflight.state, 'held')
    assert.notEqual(inflight.text, '')
    assert.ok(inflight.dispatched_at > 0, '已发起行保持未知在途，不被 drain 覆盖')
    assert.equal(s.outboxError('normal-c'), '')
    s.close()
  } finally { cleanup(d) }
})

test('G3-R2 held 队列上限语义：溢出只淘汰未领取的 pending/held，不淘汰 sending 或已领取 held', () => {
  const d = dir()
  try {
    const t = 200_000
    const s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ ...ROW('inflight'), at: t }).queued, true)
    assert.equal(s.claimNextOutbox({ at: t }).id, 'inflight')
    assert.equal(s.markOutboxDispatched('inflight', { at: t + 1 }), true)
    for (let i = 0; i < OUTBOX_MAX_PENDING + 5; i++) s.enqueueOutbox({ id: 'n' + i, text: '普通分享' + i, reason: 'life-share', at: t + 10 + i })
    assert.equal(s.outboxAttempts('inflight'), 1, '在途行仍存在')
    assert.equal(s.outboxError('inflight'), '')
    assert.equal(s.outboxPendingCount(), OUTBOX_MAX_PENDING + 1, '20 个普通 pending + 1 个在途 held')
    s.close()
  } finally { cleanup(d) }
})
