// R4-H08-G3-R2: schema v3 outbox state machine — held reflection isolation,
// durable dispatch marker, crash boundary, late receipts and rollback support.
// Offline only: real node:sqlite + production store; no network, no outbound.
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
const reflection = (id, extra = {}) => ({
  id,
  text: '主人，小满刚才在 life 里有了个新念头，想告诉你：雨后的散步让我想起小巷里的暖色灯光。',
  reason: 'life-reflection',
  basis: BASIS,
  ...extra,
})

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
  ins.run('r-pending', '主人，小满刚才在 life 里有了个新念头，想告诉你：旧版待发反思。', 'life-reflection', 100, 'pending', 0, 0, 0, 0, '', BASIS)
  ins.run('r-sending', '主人，小满刚才在 life 里有了个新念头，想告诉你：旧版在途反思。', 'life-reflection', 101, 'sending', 1, 110, 0, 5000, '', BASIS)
  ins.run('r-failed', '', 'life-reflection', 102, 'failed', 1, 120, 0, 0, 'outcome-unknown', BASIS)
  ins.run('legacy-unbound', '主人，小满刚才在 life 里有了个新念头，想告诉你：旧版无依据反思。', 'life-reflection', 103, 'pending', 0, 0, 0, 0, '', '')
  ins.run('normal-pending', '主人，这是一条普通分享。', 'life-share', 104, 'pending', 0, 0, 0, 0, '', '')
  ins.run('normal-sending', '主人，这是旧版在途的普通分享。', 'life-share', 105, 'sending', 1, 115, 0, 5000, '', '')
  db.prepare("INSERT INTO outbox_seen(id,seen_at,outcome) VALUES('old-seen',90,'sent')").run()
  db.close()
  return file
}

test('G3-R2 v2→v3 迁移：带依据 pending 转 held；旧版在途无标记行按结果未知隔离；重复打开幂等', () => {
  const d = dir()
  try {
    const file = createV2Db(d)
    const warns = []
    const t = 10_000
    let s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000, warn: m => warns.push(String(m)) })
    assert.equal(QQ_STORE_SCHEMA_VERSION, 3)
    assert.equal(s.getMeta('outbox.schemaFloor'), '3')
    assert.equal(s.stats().schema, 3)
    assert.equal(s.stats().schemaFloor, 3)
    assert.equal(s.stats().heldReflections, 1)
    assert.equal(s.stats().pendingOutbox, 3, 'held + legacy unbound + ordinary pending')
    assert.equal(s.stats().quarantinedUnknown, 3, 'old r-failed + two legacy in-flight rows')
    assert.equal(s.stats().quarantinedOnOpen, 2)
    assert.equal(s.stats().recoveredOnOpen, 0)
    assert.ok(warns.some(w => w.includes('旧版在途') && w.includes('结果未知')))
    s.close()

    const raw = new DatabaseSync(file)
    const rows = Object.fromEntries(raw.prepare('SELECT id,state,text,error,dispatched_at FROM outbox').all().map(r => [r.id, r]))
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 3)
    assert.equal(rows['r-pending'].state, 'held')
    assert.notEqual(rows['r-pending'].text, '')
    assert.equal(rows['r-sending'].state, 'failed')
    assert.equal(rows['r-sending'].text, '', 'legacy in-flight reflection body cleared')
    assert.equal(rows['r-sending'].error, 'outcome-unknown')
    assert.equal(rows['normal-sending'].state, 'failed')
    assert.equal(rows['normal-sending'].text, '')
    assert.equal(rows['normal-sending'].error, 'outcome-unknown')
    assert.equal(rows['r-failed'].state, 'failed')
    assert.equal(rows['legacy-unbound'].state, 'pending')
    assert.equal(rows['normal-pending'].state, 'pending')
    assert.equal(raw.prepare('SELECT outcome FROM outbox_seen WHERE id=?').get('old-seen').outcome, 'sent')
    assert.ok(raw.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='outbox'").get().sql.includes("'held'"))
    raw.close()

    // Repeated starts stay idempotent and do not re-quarantine or re-warn.
    for (let i = 0; i < 3; i++) {
      const againWarns = []
      s = openQqDurableStore({ dir: d, now: () => t + 20_000 + i, leaseMs: 1000, retryMs: 2000, warn: m => againWarns.push(String(m)) })
      assert.equal(s.stats().pendingOutbox, 3)
      assert.equal(s.stats().quarantinedOnOpen, 0)
      assert.equal(s.stats().quarantinedUnknown, 3)
      assert.equal(s.stats().recoveredOnOpen, 0)
      assert.deepEqual(againWarns, [])
      s.close()
    }
  } finally { cleanup(d) }
})

test('G3-R2 回退可见性：旧版 SQL 只看到 pending/sending，看不到 held；降级重开告警且保持隔离', () => {
  const d = dir()
  try {
    const file = createV2Db(d)
    let s = openQqDurableStore({ dir: d, now: () => 10_000, leaseMs: 1000, retryMs: 2000 })
    s.close()

    // Simulate C08/v2 code opening the same database: stamp user_version, run its
    // queries, flush one ordinary row and write a legacy receipt.
    const old = new DatabaseSync(file)
    old.exec('PRAGMA user_version = 1')
    const legacyDue = old.prepare("SELECT id FROM outbox WHERE state IN ('pending','sending') AND next_attempt_at <= ? AND (state = 'pending' OR lease_until <= ?) ORDER BY created_at ASC, rowid ASC").all(100_000, 100_000).map(r => r.id)
    assert.equal(legacyDue.includes('r-pending'), false, 'held reflection invisible to old claim query')
    assert.deepEqual(legacyDue, ['legacy-unbound', 'normal-pending'])
    const oldCount = old.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state IN ('pending','sending')").get().n
    assert.equal(oldCount, 2)
    old.prepare("DELETE FROM outbox WHERE id = 'normal-pending'").run()
    old.prepare("INSERT OR IGNORE INTO outbox_seen(id, seen_at) VALUES('normal-pending', 105)").run()
    old.close()

    const warns = []
    s = openQqDurableStore({ dir: d, now: () => 100_000, leaseMs: 1000, retryMs: 2000, warn: m => warns.push(String(m)) })
    assert.ok(warns.some(w => w.includes('旧版代码')))
    assert.equal(s.getMeta('outbox.schemaFloor'), '3')
    assert.equal(s.stats().heldReflections, 1)
    assert.equal(s.stats().pendingOutbox, 2, 'held reflection + legacy unbound pending')
    const raw = new DatabaseSync(file)
    assert.equal(raw.prepare('PRAGMA user_version').get().user_version, 3)
    const held = raw.prepare("SELECT state,text FROM outbox WHERE id='r-pending'").get()
    assert.equal(held.state, 'held')
    assert.notEqual(held.text, '')
    assert.equal(raw.prepare("SELECT outcome FROM outbox_seen WHERE id='normal-pending'").get().outcome, 'legacy')
    raw.close()
    s.close()
  } finally { cleanup(d) }
})

test('G3-R2 崩溃边界：未写发起标记安全补发一次；已写标记隔离为结果未知且重复启动不重发', () => {
  const d = dir()
  try {
    let t = 50_000
    let s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ ...reflection('held-a'), at: t }).queued, true)
    const claimed = s.claimNextOutbox({ at: t })
    assert.equal(claimed.id, 'held-a')
    assert.equal(claimed.state, 'held', 'claimed reflection remains held so old code never sees it')
    assert.equal(claimed.attempts, 1)
    assert.equal(claimed.lease_until > t, true)
    s.close() // crash before marking dispatched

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
    assert.equal(s.claimNextOutbox({ at: t }), null, 'recovery waits retryMs before retrying')
    const again = s.claimNextOutbox({ at: t + 2000 })
    assert.equal(again.id, 'held-a')
    assert.equal(again.attempts, 2)
    assert.equal(s.markOutboxDispatched('held-a', { at: t + 2000 }), true)
    assert.equal(s.markOutboxDispatched('held-a', { at: t + 2000 }), false, 'one claim writes the marker once')
    assert.equal(s.completeOutbox('held-a', { at: t + 2001, outcome: 'sent' }), true)
    assert.equal(s.stats().pendingOutbox, 0)
    assert.equal(s.hasSeenOutbox('held-a'), true)
    s.close()

    // Crash after the marker: never auto-resend, stable across repeated starts.
    t = 80_000
    s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ ...reflection('held-b'), at: t }).queued, true)
    assert.equal(s.claimNextOutbox({ at: t }).id, 'held-b')
    assert.equal(s.markOutboxDispatched('held-b', { at: t + 1 }), true)
    s.close()
    t += 5000
    for (let i = 0; i < 3; i++) {
      s = openQqDurableStore({ dir: d, now: () => t + i * 10_000, leaseMs: 1000, retryMs: 2000 })
      assert.equal(s.stats().pendingOutbox, 0)
      assert.equal(s.stats().quarantinedUnknown, 1)
      assert.equal(s.stats().quarantinedOnOpen, i === 0 ? 1 : 0)
      raw = new DatabaseSync(s.file)
      row = raw.prepare("SELECT state,text,error,dispatched_at FROM outbox WHERE id='held-b'").get()
      raw.close()
      assert.equal(row.state, 'failed')
      assert.equal(row.text, '')
      assert.equal(row.error, 'outcome-unknown')
      assert.ok(row.dispatched_at > 0, 'dispatch fact retained for audit')
      assert.equal(s.claimNextOutbox({ at: t + i * 10_000 + 100_000 }), null, 'unknown result never re-claimed')
      assert.equal(s.failOutbox('held-b', { at: t + 1, uncertain: true }), false)
      assert.equal(s.failOutbox('held-b', { at: t + 1, error: 'late-failure' }), false, 'late failure must not resurrect failed row')
      s.close()
    }

    // Ordinary pending row unmarked crash returns to pending, not held.
    t = 200_000
    s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ id: 'normal-crash', text: '普通分享', reason: 'life-share', at: t }).queued, true)
    assert.equal(s.claimNextOutbox({ at: t }).state, 'sending')
    s.close()
    t += 5000
    s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.stats().recoveredOnOpen, 1)
    assert.equal(s.stats().quarantinedOnOpen, 0)
    raw = new DatabaseSync(s.file)
    row = raw.prepare("SELECT state,error FROM outbox WHERE id='normal-crash'").get()
    raw.close()
    assert.equal(row.state, 'pending')
    assert.equal(row.error, 'recovered-stale-lease')
    s.close()
  } finally { cleanup(d) }
})

test('G3-R2 迟到回执/失败：已隔离或未领取的行不能被改写为成功、失败或写 seen', () => {
  const d = dir()
  try {
    const t = 90_000
    const s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ ...reflection('late-1'), at: t }).queued, true)
    // Unclaimed held row: no settlement possible before a dispatch attempt.
    assert.equal(s.completeOutbox('late-1', { at: t, outcome: 'sent' }), false)
    assert.equal(s.failOutbox('late-1', { at: t, uncertain: true }), false)
    assert.equal(s.failOutbox('late-1', { at: t, error: 'nope' }), false)
    assert.equal(s.stats().pendingOutbox, 1)

    assert.equal(s.claimNextOutbox({ at: t }).id, 'late-1')
    assert.equal(s.markOutboxDispatched('late-1', { at: t + 1 }), true)
    assert.equal(s.failOutbox('late-1', { at: t + 2, uncertain: true }), true)
    assert.equal(s.completeOutbox('late-1', { at: t + 3, outcome: 'sent' }), false)
    assert.equal(s.completeOutbox('late-1', { at: t + 4, outcome: 'sent' }), false)
    assert.equal(s.hasSeenOutbox('late-1'), false)
    assert.equal(s.failOutbox('late-1', { at: t + 5, uncertain: true }), false)
    assert.equal(s.failOutbox('late-1', { at: t + 5, error: 'late-failure' }), false)
    assert.equal(s.outboxError('late-1'), 'outcome-unknown')
    assert.equal(s.stats().quarantinedUnknown, 1)
    assert.equal(s.stats().pendingOutbox, 0)

    // Unclaimed ordinary pending also rejects forged completion.
    assert.equal(s.enqueueOutbox({ id: 'late-2', text: '普通分享', reason: 'life-share', at: t }).queued, true)
    assert.equal(s.completeOutbox('late-2', { at: t + 6 }), false)
    assert.equal(s.stats().pendingOutbox, 1)
    s.close()
  } finally { cleanup(d) }
})

test('G3-R2 标记写入失败：抛错且不写 dispatched_at；移除故障后可重新领取并写入一次', () => {
  const d = dir()
  try {
    const t = 120_000
    const s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ ...reflection('mark-fail'), at: t }).queued, true)
    assert.equal(s.claimNextOutbox({ at: t }).id, 'mark-fail')
    const raw = new DatabaseSync(s.file)
    raw.exec("CREATE TRIGGER fail_dispatch_marker BEFORE UPDATE OF dispatched_at ON outbox WHEN NEW.dispatched_at > 0 BEGIN SELECT RAISE(ABORT, 'simulated-marker-write-failure'); END")
    raw.close()
    assert.throws(() => s.markOutboxDispatched('mark-fail', { at: t + 1 }), /simulated-marker-write-failure/)
    let check = new DatabaseSync(s.file)
    let row = check.prepare("SELECT state,dispatched_at FROM outbox WHERE id='mark-fail'").get()
    check.close()
    assert.equal(row.state, 'held')
    assert.equal(row.dispatched_at, 0)
    // Failure notification resets the claim into backoff with body kept.
    assert.equal(s.failOutbox('mark-fail', { at: t + 2, error: 'not-dispatched:mark-failed' }), true)
    assert.equal(s.outboxPendingCount(), 1)
    check = new DatabaseSync(s.file)
    row = check.prepare("SELECT state,text,dispatched_at,error FROM outbox WHERE id='mark-fail'").get()
    check.close()
    assert.equal(row.state, 'held'); assert.notEqual(row.text, ''); assert.equal(row.dispatched_at, 0)
    check = new DatabaseSync(s.file); check.exec('DROP TRIGGER fail_dispatch_marker'); check.close()
    const retry = s.claimNextOutbox({ at: t + 2 + 2000 })
    assert.equal(retry.id, 'mark-fail')
    assert.equal(s.markOutboxDispatched('mark-fail', { at: t + 2005 }), true)
    assert.equal(s.markOutboxDispatched('mark-fail', { at: t + 2006 }), false)
    assert.equal(s.completeOutbox('mark-fail', { at: t + 2007 }), true)
    s.close()
  } finally { cleanup(d) }
})

test('G3-R2 held 溢出语义：只淘汰未领取的 pending/held，不淘汰在途 held；drain 只退役未发起带依据反思', () => {
  const d = dir()
  try {
    const t = 200_000
    const s = openQqDurableStore({ dir: d, now: () => t, leaseMs: 1000, retryMs: 2000 })
    assert.equal(s.enqueueOutbox({ ...reflection('inflight'), at: t }).queued, true)
    assert.equal(s.claimNextOutbox({ at: t }).id, 'inflight')
    assert.equal(s.markOutboxDispatched('inflight', { at: t + 1 }), true)
    for (let i = 0; i < OUTBOX_MAX_PENDING + 5; i++) s.enqueueOutbox({ id: 'n' + i, text: '普通分享' + i, reason: 'life-share', at: t + 10 + i })
    assert.equal(s.outboxAttempts('inflight'), 1, 'in-flight held row still present')
    assert.equal(s.outboxPendingCount(), OUTBOX_MAX_PENDING + 1)
    assert.equal(s.stats().pendingOutbox, OUTBOX_MAX_PENDING + 1)

    // Drain helper: never touches in-flight marked rows, ordinary rows or legacy unbound rows.
    assert.equal(s.enqueueOutbox({ ...reflection('drain-held'), at: t + 100 }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'drain-legacy', text: '旧版无依据反思', reason: 'life-reflection', basis: '', at: t + 101 }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'drain-normal', text: '普通分享', reason: 'life-share', at: t + 102 }).queued, true)
    const drained = s.drainReflectionsForRollback({ at: t + 500 })
    assert.equal(drained, 1)
    assert.equal(s.outboxError('drain-held'), 'rollback-retired')
    assert.equal(s.outboxError('drain-legacy'), '')
    assert.equal(s.outboxError('drain-normal'), '')
    assert.equal(s.hasSeenOutbox('drain-held'), false)
    const raw = new DatabaseSync(s.file)
    const inflight = raw.prepare("SELECT state,text,dispatched_at FROM outbox WHERE id='inflight'").get()
    raw.close()
    assert.equal(inflight.state, 'held')
    assert.notEqual(inflight.text, '')
    assert.ok(inflight.dispatched_at > 0)
    s.close()
  } finally { cleanup(d) }
})
