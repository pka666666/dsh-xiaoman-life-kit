// R4-H08-G3-R3 M2 存储防御补齐探针（真实 v3 SQLite 存储 API）。
// 覆盖：failOutbox 非 uncertain 在途守卫、settleInflightForHandover 单一事务语义、stats 显式回退字段。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openQqDurableStore } from '../../../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const BASIS = '["m-ref-1","' + 'b'.repeat(64) + '"]'
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'r3-rollback-store-'))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
const rowOf = (file, id) => {
  const db = new DatabaseSync(file, { readOnly: true })
  try { return db.prepare('SELECT * FROM outbox WHERE id = ?').get(id) } finally { db.close() }
}

function seedClaims(s) {
  assert.equal(s.enqueueOutbox({ id: 'A', text: '主人，已发起的普通分享。', reason: 'life-share', at: T0 }).queued, true)
  assert.equal(s.enqueueOutbox({ id: 'B', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：已发起反思。', reason: 'life-reflection', basis: BASIS, at: T0 + 1 }).queued, true)
  assert.equal(s.enqueueOutbox({ id: 'C', text: '主人，未发起的普通分享。', reason: 'life-share', at: T0 + 2 }).queued, true)
  assert.equal(s.enqueueOutbox({ id: 'D', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：已领取未发起反思。', reason: 'life-reflection', basis: BASIS, at: T0 + 3 }).queued, true)
  assert.equal(s.enqueueOutbox({ id: 'E', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：未领取反思。', reason: 'life-reflection', basis: BASIS, at: T0 + 4 }).queued, true)
  assert.equal(s.enqueueOutbox({ id: 'F', text: '主人，未领取的普通分享。', reason: 'life-share', at: T0 + 5 }).queued, true)
  assert.equal(s.claimNextOutbox({ at: T0 + 10 }).id, 'A')
  assert.equal(s.markOutboxDispatched('A', { at: T0 + 11 }), true)
  assert.equal(s.claimNextOutbox({ at: T0 + 20 }).id, 'B')
  assert.equal(s.markOutboxDispatched('B', { at: T0 + 21 }), true)
  assert.equal(s.claimNextOutbox({ at: T0 + 30 }).id, 'C')
  assert.equal(s.claimNextOutbox({ at: T0 + 40 }).id, 'D')
}

test('R3-T11 failOutbox 非 uncertain 在途守卫：已发起/未领取/已隔离行一律拒绝，不重置 dispatched_at，不退回待发', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openQqDurableStore({ dir: d, now: () => T0 + 1000 })
    seedClaims(s)
    // 已发起（sending/held）→ 拒绝
    assert.equal(s.failOutbox('A', { at: T0 + 50_000, error: 'timeout-before-receipt' }), false)
    assert.equal(s.failOutbox('B', { at: T0 + 50_000, error: 'timeout-before-receipt' }), false)
    let a = rowOf(file, 'A'), b = rowOf(file, 'B')
    assert.equal(a.state, 'sending'); assert.equal(a.dispatched_at, T0 + 11); assert.ok(a.text.length > 0)
    assert.equal(b.state, 'held'); assert.equal(b.dispatched_at, T0 + 21); assert.ok(b.text.length > 0)
    // 未领取 held（lease=0）与 pending 行 → 拒绝（非在途行不能由发送失败路径结算）
    assert.equal(s.failOutbox('E', { at: T0 + 50_000, error: 'x' }), false)
    assert.equal(s.failOutbox('F', { at: T0 + 50_000, error: 'x' }), false)
    assert.equal(rowOf(file, 'E').state, 'held'); assert.equal(rowOf(file, 'E').lease_until, 0); assert.equal(rowOf(file, 'E').next_attempt_at, 0)
    assert.equal(rowOf(file, 'F').state, 'pending'); assert.equal(rowOf(file, 'F').attempts, 0)
    // 不存在 → false
    assert.equal(s.failOutbox('missing', { at: T0 + 50_000, error: 'x' }), false)
    // 已领取但未发起：普通 sending → pending 退避；已领取 held → 保持 held 退避
    assert.equal(s.failOutbox('C', { at: T0 + 50_000, error: 'rpc-not-started' }), true)
    assert.equal(s.failOutbox('D', { at: T0 + 50_000, error: 'rpc-not-started' }), true)
    const c = rowOf(file, 'C'), dd = rowOf(file, 'D')
    assert.equal(c.state, 'pending'); assert.equal(c.dispatched_at, 0); assert.equal(c.lease_until, 0); assert.equal(c.error, 'rpc-not-started')
    assert.ok(c.next_attempt_at > T0 + 50_000, '必须退避，不能当场重发')
    assert.equal(dd.state, 'held'); assert.equal(dd.dispatched_at, 0); assert.equal(dd.lease_until, 0)
    assert.ok(dd.next_attempt_at > T0 + 50_000)
    assert.ok(dd.text.length > 0)
    // 已隔离 unknown → 拒绝，保持清正文
    assert.equal(s.failOutbox('A', { at: T0 + 51_000, uncertain: true }), true)
    assert.equal(s.failOutbox('A', { at: T0 + 52_000, error: 'late-failure' }), false)
    assert.equal(s.failOutbox('A', { at: T0 + 53_000, uncertain: true }), false)
    a = rowOf(file, 'A')
    assert.equal(a.state, 'failed'); assert.equal(a.error, 'outcome-unknown'); assert.equal(a.text, ''); assert.equal(a.dispatched_at, T0 + 11)
    s.close()
  } finally { cleanup(d) }
})

test('R3-T12 settleInflightForHandover：已发起→unknown（保留发起标记清正文）、未发起→退避、未领取 held 不动；幂等且不重发', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openQqDurableStore({ dir: d, now: () => T0 + 1000 })
    seedClaims(s)
    const out = s.settleInflightForHandover({ at: T0 + 50_000 })
    assert.deepEqual(out, { quarantinedUnknown: 2, returnedToPending: 1, releasedHeld: 1, quarantinedIds: ['A', 'B'] })
    const a = rowOf(file, 'A'), b = rowOf(file, 'B'), c = rowOf(file, 'C'), dd = rowOf(file, 'D'), e = rowOf(file, 'E'), f = rowOf(file, 'F')
    for (const [row, dispatchedAt] of [[a, T0 + 11], [b, T0 + 21]]) {
      assert.equal(row.state, 'failed'); assert.equal(row.error, 'outcome-unknown'); assert.equal(row.text, '')
      assert.equal(row.lease_until, 0); assert.equal(row.dispatched_at, dispatchedAt, '保留发起事实')
    }
    assert.equal(c.state, 'pending'); assert.equal(c.lease_until, 0); assert.equal(c.dispatched_at, 0)
    assert.equal(c.error, 'handover-undispatched'); assert.equal(c.next_attempt_at, T0 + 50_000 + 60_000); assert.equal(c.attempts, 1)
    assert.equal(dd.state, 'held'); assert.equal(dd.lease_until, 0); assert.equal(dd.dispatched_at, 0)
    assert.equal(dd.error, 'handover-undispatched'); assert.equal(dd.next_attempt_at, T0 + 50_000 + 60_000); assert.ok(dd.text.length > 0); assert.equal(dd.basis, BASIS)
    assert.equal(e.state, 'held'); assert.equal(e.lease_until, 0); assert.equal(e.error, ''); assert.equal(e.next_attempt_at, 0); assert.equal(e.attempts, 0)
    assert.equal(f.state, 'pending'); assert.equal(f.error, ''); assert.equal(f.attempts, 0); assert.equal(f.lease_until, 0)
    // 幂等：再次结算不改任何计数/字段
    const again = s.settleInflightForHandover({ at: T0 + 60_000 })
    assert.deepEqual(again, { quarantinedUnknown: 0, returnedToPending: 0, releasedHeld: 0, quarantinedIds: [] })
    assert.equal(rowOf(file, 'C').next_attempt_at, T0 + 50_000 + 60_000)
    assert.equal(rowOf(file, 'D').next_attempt_at, T0 + 50_000 + 60_000)
    // 之后恢复/领取绝不重发 unknown：按顺序只会领取 C、D、E、F
    assert.equal(s.recoverStaleOutbox({ at: T0 + 200_000 }).recovered, 0)
    assert.equal(s.recoverStaleOutbox({ at: T0 + 200_000 }).quarantinedUnknown, 0)
    const claimed = []
    for (let i = 0; i < 5; i++) claimed.push(s.claimNextOutbox({ at: T0 + 200_000 })?.id ?? null)
    assert.deepEqual(claimed, ['C', 'D', 'E', 'F', null])
    assert.deepEqual(s.stats().quarantinedUnknown, 2)
    assert.equal(s.stats().heldReflections, 2, 'D 与 E 仍未结算、保持 held（含被领取的 held）')
    s.close()
  } finally { cleanup(d) }
})

test('R3-T13 settleInflightForHandover 是单一事务：后续语句失败时已执行的隔离更新一并回滚', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    let s = openQqDurableStore({ dir: d, now: () => T0 + 1000 })
    seedClaims(s)
    s.close()
    const raw = new DatabaseSync(file)
    raw.exec(`CREATE TRIGGER test_block_handover BEFORE UPDATE ON outbox
      WHEN NEW.error = 'handover-undispatched'
      BEGIN SELECT RAISE(ABORT, 'simulated-handover-failure'); END`)
    raw.close()
    s = openQqDurableStore({ dir: d, now: () => T0 + 2000 })
    // 打开时 recoverStaleOutbox 不匹配任何行（租约都在未来且未过期）
    assert.throws(() => s.settleInflightForHandover({ at: T0 + 50_000 }), /simulated-handover-failure/)
    s.close()
    // 隔离更新（A、B）与退避更新（C）全部回滚：A 仍是 sending 且正文完整
    const a = rowOf(file, 'A'), b = rowOf(file, 'B'), c = rowOf(file, 'C'), dd = rowOf(file, 'D')
    assert.equal(a.state, 'sending'); assert.ok(a.text.length > 0); assert.equal(a.error, '')
    assert.equal(b.state, 'held'); assert.ok(b.text.length > 0); assert.equal(b.error, '')
    assert.equal(c.state, 'sending'); assert.equal(c.lease_until, T0 + 30 + 600_000); assert.equal(c.error, '')
    assert.equal(dd.state, 'held'); assert.equal(dd.lease_until, T0 + 40 + 600_000); assert.equal(dd.error, '')
    const raw2 = new DatabaseSync(file)
    raw2.exec('DROP TRIGGER test_block_handover')
    raw2.close()
    s = openQqDurableStore({ dir: d, now: () => T0 + 3000 })
    const out = s.settleInflightForHandover({ at: T0 + 50_000 })
    assert.equal(out.quarantinedUnknown, 2)
    assert.equal(out.returnedToPending, 1)
    assert.equal(out.releasedHeld, 1)
    s.close()
  } finally { cleanup(d) }
})

test('R3-T14 stats 显式暴露回退字段：fresh 库 reopenedByOldCode=false / legacyInFlightQuarantined=0；旧版重开后可读', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    let s = openQqDurableStore({ dir: d, now: () => T0 })
    const fresh = s.stats()
    assert.equal(fresh.reopenedByOldCode, false)
    assert.equal(fresh.legacyInFlightQuarantined, 0)
    assert.equal(fresh.schema, 3)
    assert.equal(fresh.schemaFloor, 3)
    // 构造旧版痕迹：降级 user_version 并留一条 v3 已迁移后的 sending（无发起标记）
    s.enqueueOutbox({ id: 'old-sending', text: '主人，旧版领取后崩溃的普通分享。', reason: 'life-share', at: T0 })
    s.close()
    const db = new DatabaseSync(file)
    db.exec('PRAGMA user_version = 1')
    db.prepare("UPDATE outbox SET state = 'sending', lease_until = ?, attempts = 1 WHERE id = 'old-sending'").run(T0 + 700_000)
    db.close()
    s = openQqDurableStore({ dir: d, now: () => T0 + 5000 })
    const st = s.stats()
    assert.equal(st.reopenedByOldCode, true)
    assert.equal(st.legacyInFlightQuarantined, 1)
    assert.equal(st.quarantinedUnknown, 1)
    assert.equal(st.schema, 3)
    assert.equal(st.schemaFloor, 3)
    s.close()
    const db2 = new DatabaseSync(file, { readOnly: true })
    const row = db2.prepare("SELECT state, text, error FROM outbox WHERE id = 'old-sending'").get()
    db2.close()
    assert.equal(row.state, 'failed'); assert.equal(row.text, ''); assert.equal(row.error, 'outcome-unknown')
  } finally { cleanup(d) }
})
