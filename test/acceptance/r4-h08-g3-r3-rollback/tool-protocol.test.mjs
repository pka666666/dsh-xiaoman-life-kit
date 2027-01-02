// R4-H08-G3-R3 回退准备工具（scripts/rollback-prepare.mjs）协议探针。
// L0：真实 node:sqlite 与真实 v3 存储 API；不联网、不外发、不触碰生产数据。
// 覆盖：快照先于迁移、迁移/结算/闸门/中途崩溃失败不交接、重复操作幂等、解除闸门与再升级核对。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { openQqDurableStore, QQ_STORE_SCHEMA_VERSION } from '../../../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'
import {
  ROLLBACK_GATE_KEYS, ROLLBACK_GATE_TRIGGERS, prepareRollback, authorizeRollback, reconcileRollback, releaseRollbackGate,
  riskScan, handoverBlockers, checkWriteStop, snapshotDatabase, migrateDatabase, settleInflightDatabase, armRollbackGate,
} from '../../../scripts/rollback-prepare.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const BASIS = '["m-ref-1","' + 'a'.repeat(64) + '"]'
const REFLECTION_TEXT = '主人，小满刚才在 life 里有了个新念头，想告诉你：窗台上的薄荷长出了新叶子。'
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'r3-rollback-tool-'))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
const raw = (file, fn) => { const db = new DatabaseSync(file); try { return fn(db) } finally { db.close() } }
function captureThrow(fn) {
  try { fn() } catch (error) { return error }
  assert.fail('expected function to throw')
}
function markOk(err, phase) {
  assert.equal(err?.name, 'RollbackError', '必须是带阶段的 RollbackError: ' + (err?.stack || err))
  assert.equal(err.phase, phase)
  return err
}

function createV2Db(d, { rows = [], seen = [], meta = {} } = {}) {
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
  for (const row of rows) {
    ins.run(row.id, row.text ?? '', row.reason ?? 'life-share', row.created_at ?? T0, row.state ?? 'pending',
      row.attempts ?? 0, row.last_attempt_at ?? 0, row.next_attempt_at ?? 0, row.lease_until ?? 0, row.error ?? '', row.basis ?? '')
  }
  for (const s of seen) db.prepare('INSERT INTO outbox_seen(id,seen_at,outcome) VALUES(?,?,?)').run(s.id, s.seen_at ?? T0 - 1000, s.outcome ?? 'sent')
  for (const [k, v] of Object.entries(meta)) db.prepare('INSERT INTO meta(key,value) VALUES(?,?)').run(k, String(v))
  db.close()
  return file
}

function v2Fixture(d, extra = {}) {
  return createV2Db(d, {
    rows: [
      { id: 'normal-pending', text: '主人，这是一条回退前排队等待的普通分享。', reason: 'life-share', created_at: T0 + 1 },
      { id: 'r-pending', text: REFLECTION_TEXT, reason: 'life-reflection', created_at: T0 + 2, basis: BASIS },
      { id: 'legacy-unbound', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：旧版无依据反思。', reason: 'life-reflection', created_at: T0 + 3 },
      { id: 'v2-sending', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：旧版在途反思。', reason: 'life-reflection', created_at: T0 + 4, state: 'sending', attempts: 1, last_attempt_at: T0 + 10, lease_until: 5000, basis: BASIS },
    ],
    seen: [{ id: 'old-seen', seen_at: T0 - 2000, outcome: 'sent' }],
    meta: { 'outbox.day': '2026-12-30', 'outbox.dayCount': '1', 'outbox.lastSentAt': String(T0 - 3600_000), 'outbox.lastAttemptAt': String(T0 - 3600_000) },
    ...extra,
  })
}

test('R3-T1 prepare（v2→v3）：快照先于迁移；held 保留；旧版在途隔离 unknown；风险清零；闸门未授权拒绝旧版写入；授权幂等', () => {
  const d = dir()
  try {
    const file = v2Fixture(d)
    const backupDir = path.join(d, 'backup')
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 30_000 })
    assert.equal(prep.ok, true)
    assert.equal(prep.action, 'prepared')

    // 1) 快照是“停止新动作后、迁移前”的 v2 状态，完整性校验通过且哈希可复算
    assert.equal(prep.snapshot.reused, false)
    assert.equal(prep.snapshot.integrity, 'ok')
    assert.equal(prep.snapshot.userVersion, 2)
    assert.equal(prep.snapshot.sha256.length, 64)
    assert.equal(prep.snapshot.bytes, fs.statSync(prep.snapshot.path).size)
    const snapRisk = riskScan(prep.snapshot.path)
    assert.equal(snapRisk.userVersion, 2)
    assert.equal(snapRisk.boundReflectionsPendingOrSending, 2, '快照里带依据反思仍处于 v2 pending/sending（迁移尚未发生）')
    assert.equal(snapRisk.gateArmed, false)
    assert.equal(snapRisk.columns.dispatched_at, false)

    // 2) 迁移：带依据 pending 进入 held，旧版无标记 sending 隔离 unknown，其它行与额度/seen 原样
    assert.equal(prep.migration.stats.schema, QQ_STORE_SCHEMA_VERSION)
    assert.equal(prep.migration.stats.heldReflections, 1)
    assert.equal(prep.migration.stats.quarantinedUnknown, 1)
    assert.equal(prep.migration.stats.legacyInFlightQuarantined, 1)
    assert.equal(prep.migration.stats.reopenedByOldCode, false)
    assert.ok(prep.migration.warns.some(w => w.includes('旧版在途')))
    assert.deepEqual(prep.settlement, { quarantinedUnknown: 0, returnedToPending: 0, releasedHeld: 0, quarantinedIds: [] },
      'v2 无发起标记的 sending 已在迁移阶段隔离，结算阶段不重复处理')

    const rows = Object.fromEntries(raw(file, db => db.prepare('SELECT * FROM outbox').all()).map(r => [r.id, r]))
    assert.equal(rows['r-pending'].state, 'held')
    assert.equal(rows['r-pending'].text, REFLECTION_TEXT)
    assert.equal(rows['r-pending'].basis, BASIS)
    assert.equal(rows['normal-pending'].state, 'pending')
    assert.equal(rows['legacy-unbound'].state, 'pending')
    assert.equal(rows['v2-sending'].state, 'failed')
    assert.equal(rows['v2-sending'].text, '')
    assert.equal(rows['v2-sending'].error, 'outcome-unknown')
    assert.equal(rows['v2-sending'].dispatched_at, 0)
    const meta = Object.fromEntries(raw(file, db => db.prepare('SELECT key,value FROM meta').all()).map(r => [r.key, r.value]))
    assert.equal(meta['outbox.day'], '2026-12-30')
    assert.equal(meta['outbox.dayCount'], '1')
    assert.equal(meta['outbox.lastSentAt'], String(T0 - 3600_000))
    assert.equal(meta['outbox.lastAttemptAt'], String(T0 - 3600_000))
    assert.equal(meta['outbox.schemaFloor'], '3')
    assert.equal(raw(file, db => db.prepare("SELECT outcome FROM outbox_seen WHERE id='old-seen'").get().outcome), 'sent')
    assert.equal(raw(file, db => db.prepare('PRAGMA user_version').get().user_version), 3)

    // 3) 风险扫描与闸门
    assert.equal(prep.risk.userVersion, 3)
    assert.equal(prep.risk.schemaFloor, 3)
    assert.equal(prep.risk.boundReflectionsPendingOrSending, 0)
    assert.equal(prep.risk.heldReflections, 1)
    assert.equal(prep.risk.inflightDispatched, 0)
    assert.equal(prep.risk.inflightUndispatchedSending, 0)
    assert.equal(prep.risk.quarantinedUnknown, 1)
    assert.equal(prep.risk.normalPending, 1)
    assert.equal(prep.risk.unboundReflections, 1)
    assert.equal(prep.risk.gateArmed, true)
    assert.equal(prep.risk.rollbackAuthorized, false)
    assert.equal(prep.risk.gateTriggers.present, true)
    assert.equal(prep.risk.gateTriggers.valid, true)
    assert.deepEqual(handoverBlockers(prep.risk, { requireGate: true }), [])

    // 未授权：旧版对 outbox 的一切写入由 SQLite 拒绝（INSERT/UPDATE/DELETE），且行保持不变
    for (const sql of [
      "INSERT INTO outbox(id,text,reason,created_at,state) VALUES('blocked','主人，未授权入队。','life-share',1,'pending')",
      "UPDATE outbox SET state='sending' WHERE id='normal-pending'",
      "DELETE FROM outbox WHERE id='normal-pending'",
    ]) {
      assert.throws(() => raw(file, db => db.exec(sql)), /rollback-gate/)
    }
    assert.equal(raw(file, db => db.prepare("SELECT state FROM outbox WHERE id='normal-pending'").get().state), 'pending')

    // 4) 授权交接：幂等；授权后旧版风格领取/入队恢复
    const auth = authorizeRollback(file)
    assert.equal(auth.ok, true)
    assert.equal(auth.action, 'authorized')
    assert.equal(auth.risk.rollbackAuthorized, true)
    assert.deepEqual(handoverBlockers(auth.risk, { requireGate: true }), [])
    const again = authorizeRollback(file)
    assert.equal(again.action, 'already-authorized')
    assert.equal(again.alreadyAuthorized, true)
    const claimed = raw(file, db => {
      db.exec('BEGIN IMMEDIATE')
      const r = db.prepare("UPDATE outbox SET state='sending', attempts=attempts+1 WHERE id='normal-pending' AND state='pending'").run()
      db.exec('COMMIT')
      return Number(r.changes)
    })
    assert.equal(claimed, 1, '授权后旧版可以领取普通 pending 行')

    // 5) 已授权后重复 prepare 是 no-op，不覆盖授权、不生成新快照
    const noop = prepareRollback(file, { backupDir, now: () => T0 + 40_000 })
    assert.equal(noop.action, 'noop-already-authorized')
    assert.equal(noop.alreadyAuthorized, true)
    assert.equal(riskScan(file).rollbackAuthorized, true)
  } finally { cleanup(d) }
})

test('R3-T2 快照失败不交接；修复后重跑幂等（复用快照）；授权后重复 prepare 不改状态', () => {
  const d = dir()
  try {
    const file = v2Fixture(d)
    const blocker = path.join(d, 'not-a-directory')
    fs.writeFileSync(blocker, 'x')
    const err = captureThrow(() => prepareRollback(file, { backupDir: blocker, now: () => T0 + 30_000 }))
    markOk(err, 'snapshot')
    // 快照失败时库完全未动（尚未迁移/未装闸门/未授权）
    const riskAfterFail = riskScan(file)
    assert.equal(riskAfterFail.userVersion, 2)
    assert.equal(riskAfterFail.gateArmed, false)
    assert.equal(riskAfterFail.rollbackAuthorized, false)
    assert.equal(riskAfterFail.boundReflectionsPendingOrSending, 2)
    assert.equal(riskAfterFail.columns.dispatched_at, false)
    const authErr = captureThrow(() => authorizeRollback(file))
    markOk(authErr, 'authorize')
    assert.ok(authErr.details.blockers.includes('gate-not-armed'))
    assert.ok(authErr.details.blockers.includes('user-version-not-v3'))
    assert.equal(riskScan(file).gateArmed, false)

    // 修复备份目录后重跑成功；再次 prepare 幂等复用同一 v2 快照
    const backupDir = path.join(d, 'backup')
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 31_000 })
    assert.equal(prep.ok, true)
    assert.equal(prep.snapshot.userVersion, 2)
    assert.equal(prep.snapshot.reused, false)
    const again = prepareRollback(file, { backupDir, now: () => T0 + 32_000 })
    assert.equal(again.ok, true)
    assert.equal(again.snapshot.reused, true)
    assert.equal(again.snapshot.sha256, prep.snapshot.sha256, '重复 prepare 不重拍迁移后的库，保留原 v2 快照')
    assert.equal(again.risk.gateArmed, true)
    assert.equal(again.risk.rollbackAuthorized, false)
    assert.equal(authorizeRollback(file).action, 'authorized')
    const noop = prepareRollback(file, { backupDir, now: () => T0 + 33_000 })
    assert.equal(noop.action, 'noop-already-authorized')
    assert.equal(riskScan(file).rollbackAuthorized, true)
  } finally { cleanup(d) }
})

test('R3-T3 迁移失败不交接（不装闸门/不授权）；移除冲突后重跑可完成', () => {
  const d = dir()
  try {
    const file = v2Fixture(d)
    raw(file, db => db.exec('CREATE VIEW outbox_v3 AS SELECT 1 AS x'))
    const backupDir = path.join(d, 'backup')
    const err = captureThrow(() => prepareRollback(file, { backupDir, now: () => T0 + 30_000 }))
    markOk(err, 'migration')
    assert.match(err.message, /outbox_v3|DROP VIEW|migration/i)
    // 迁移失败：未武装闸门、未授权；带依据反思仍暴露在旧表结构
    const risk = riskScan(file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.userVersion, 2, 'user_version 仅在迁移事务成功后推进')
    assert.equal(risk.schemaFloor, 0)
    assert.equal(risk.boundReflectionsPendingOrSending >= 1, true, 'held 未建立，带依据反思仍暴露')
    assert.equal(risk.columns.dispatched_at, true, 'additive 列已添加，但 v3 迁移未完成')
    const authErr = captureThrow(() => authorizeRollback(file))
    markOk(authErr, 'authorize')
    assert.ok(authErr.details.blockers.includes('gate-not-armed'))
    assert.equal(riskScan(file).gateArmed, false)
    // 快照已在迁移前成功落盘（v2 原有状态）
    const snapFiles = fs.readdirSync(backupDir)
    assert.equal(snapFiles.length, 1)
    const snapshot = path.join(backupDir, snapFiles[0])
    assert.equal(riskScan(snapshot).userVersion, 2)

    raw(file, db => db.exec('DROP VIEW outbox_v3'))
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 31_000 })
    assert.equal(prep.ok, true)
    assert.equal(prep.snapshot.reused, true, '重跑复用迁移前拍下的 v2 快照')
    assert.equal(prep.snapshot.userVersion, 2)
    assert.equal(prep.risk.heldReflections, 1)
    assert.equal(prep.risk.boundReflectionsPendingOrSending, 0)
    assert.equal(prep.risk.gateArmed, true)
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d) }
})

test('R3-T4 结算落库失败不交接（不装闸门/不授权、在途行原样保留）；修复后重跑隔离 unknown', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    let s = openQqDurableStore({ dir: d, now: () => T0 })
    assert.equal(s.enqueueOutbox({ id: 'normal-dispatched', text: '主人，这是一条已经在途的普通分享。', reason: 'life-share', at: T0 }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'held-dispatched', text: REFLECTION_TEXT, reason: 'life-reflection', basis: BASIS, at: T0 + 1 }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'held-idle', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：还没被领取的反思。', reason: 'life-reflection', basis: BASIS, at: T0 + 2 }).queued, true)
    assert.equal(s.claimNextOutbox({ at: T0 + 10 }).id, 'normal-dispatched')
    assert.equal(s.markOutboxDispatched('normal-dispatched', { at: T0 + 11 }), true)
    assert.equal(s.claimNextOutbox({ at: T0 + 12 }).id, 'held-dispatched')
    assert.equal(s.markOutboxDispatched('held-dispatched', { at: T0 + 13 }), true)
    s.close()

    // 分阶段：迁移已成功，但结算事务遇到真实 SQLite 故障（触发器模拟落库失败）
    assert.equal(migrateDatabase(file, { now: () => T0 + 1000 }).ok, true)
    raw(file, db => db.exec(`CREATE TRIGGER test_block_settle BEFORE UPDATE ON outbox
      WHEN OLD.dispatched_at > 0 AND NEW.error = 'outcome-unknown'
      BEGIN SELECT RAISE(ABORT, 'simulated-settle-storage-failure'); END`))
    const err = captureThrow(() => settleInflightDatabase(file, { now: () => T0 + 2000 }))
    markOk(err, 'settlement')
    assert.match(err.message, /simulated-settle-storage-failure/)
    // 事务回滚：两条已发起行原样保留（正文不清、状态不变），held-idle 不动
    let rows = Object.fromEntries(raw(file, db => db.prepare('SELECT * FROM outbox').all()).map(r => [r.id, r]))
    assert.equal(rows['normal-dispatched'].state, 'sending')
    assert.notEqual(rows['normal-dispatched'].text, '')
    assert.ok(rows['normal-dispatched'].dispatched_at > 0)
    assert.equal(rows['held-dispatched'].state, 'held')
    assert.notEqual(rows['held-dispatched'].text, '')
    assert.ok(rows['held-dispatched'].dispatched_at > 0)
    assert.equal(rows['held-idle'].state, 'held')
    assert.equal(rows['held-idle'].dispatched_at, 0)
    // 未装闸门、未授权：拒绝交接
    let risk = riskScan(file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.inflightDispatched, 2)
    const authErr = captureThrow(() => authorizeRollback(file))
    markOk(authErr, 'authorize')
    assert.ok(authErr.details.blockers.includes('inflight-dispatched-unknown'))
    assert.ok(authErr.details.blockers.includes('gate-not-armed'))

    raw(file, db => db.exec('DROP TRIGGER test_block_settle'))
    const backupDir = path.join(d, 'backup')
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 3000 })
    assert.equal(prep.ok, true)
    assert.equal(prep.settlement.quarantinedUnknown, 2)
    assert.equal(prep.settlement.returnedToPending, 0)
    assert.equal(prep.settlement.releasedHeld, 0)
    assert.deepEqual([...prep.settlement.quarantinedIds].sort(), ['held-dispatched', 'normal-dispatched'])
    rows = Object.fromEntries(raw(file, db => db.prepare('SELECT * FROM outbox').all()).map(r => [r.id, r]))
    for (const id of ['normal-dispatched', 'held-dispatched']) {
      assert.equal(rows[id].state, 'failed')
      assert.equal(rows[id].text, '', 'unknown 隔离必须清空正文')
      assert.equal(rows[id].error, 'outcome-unknown')
      assert.ok(rows[id].dispatched_at > 0, '保留发起事实')
    }
    assert.equal(rows['held-idle'].state, 'held')
    assert.notEqual(rows['held-idle'].text, '')
    assert.equal(prep.risk.inflightDispatched, 0)
    assert.equal(prep.risk.gateArmed, true)
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d) }
})

test('R3-T5 闸门建立失败不交接（事务回滚不留半套闸门/标志）；移除冲突后重跑成功', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openQqDurableStore({ dir: d, now: () => T0 })
    assert.equal(s.enqueueOutbox({ id: 'normal', text: '主人，这是一条普通分享。', reason: 'life-share', at: T0 }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'held-idle', text: REFLECTION_TEXT, reason: 'life-reflection', basis: BASIS, at: T0 + 1 }).queued, true)
    s.close()
    // 同名冲突触发器：CREATE IF NOT EXISTS 静默跳过 → 结构校验失败 → 整事务回滚
    raw(file, db => db.exec(`CREATE TRIGGER ${ROLLBACK_GATE_TRIGGERS.insert} BEFORE INSERT ON outbox BEGIN SELECT 1; END`))
    const backupDir = path.join(d, 'backup')
    const err = captureThrow(() => prepareRollback(file, { backupDir, now: () => T0 + 30_000 }))
    markOk(err, 'gate')
    let risk = riskScan(file)
    assert.equal(risk.gateArmed, false, '闸门标志未写入')
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.insert, true)
    assert.equal(risk.gateTriggers.update, false, '同事务创建的其余触发器已回滚')
    assert.equal(risk.gateTriggers.delete, false)
    assert.equal(risk.gateTriggers.valid, false)
    const authErr = captureThrow(() => authorizeRollback(file))
    markOk(authErr, 'authorize')
    assert.ok(authErr.details.blockers.includes('gate-not-armed'))
    assert.ok(authErr.details.blockers.includes('gate-triggers-missing-or-invalid'))

    raw(file, db => db.exec('DROP TRIGGER ' + ROLLBACK_GATE_TRIGGERS.insert))
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 31_000 })
    assert.equal(prep.ok, true)
    assert.equal(prep.snapshot.reused, true)
    risk = prep.risk
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d) }
})

test('R3-T6 中途崩溃停点不交接：只在闸门武装后才可授权；武装未授权期间旧版写入仍被拒绝；解除闸门幂等；周期活动时独立解除按无闸门窗口处理', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openQqDurableStore({ dir: d, now: () => T0 })
    // 先让一条带依据反思被领取并落盘发起标记（模拟已发起、缺回执），再放入未领取 held 与普通 pending
    assert.equal(s.enqueueOutbox({ id: 'held-dispatched', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：已发起但没回执。', reason: 'life-reflection', basis: BASIS, at: T0 }).queued, true)
    assert.equal(s.claimNextOutbox({ at: T0 + 10 }).id, 'held-dispatched')
    assert.equal(s.markOutboxDispatched('held-dispatched', { at: T0 + 11 }), true)
    assert.equal(s.enqueueOutbox({ id: 'held-idle', text: REFLECTION_TEXT, reason: 'life-reflection', basis: BASIS, at: T0 + 20 }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'normal', text: '主人，这是一条普通分享。', reason: 'life-share', at: T0 + 21 }).queued, true)
    s.close()

    const backupDir = path.join(d, 'backup')
    // 停点 1：仅停写检查+快照 → 无闸门 → 拒绝授权
    checkWriteStop(file)
    const snap = snapshotDatabase(file, path.join(backupDir, 'snap.sqlite'))
    assert.equal(snap.integrity, 'ok')
    let err = captureThrow(() => authorizeRollback(file))
    markOk(err, 'authorize')
    assert.ok(err.details.blockers.includes('gate-not-armed'))
    assert.equal(riskScan(file).gateArmed, false)
    // 停点 2：迁移完成但未结算 → 已发起在途仍阻塞授权
    assert.equal(migrateDatabase(file, { now: () => T0 + 30_000 }).ok, true)
    err = captureThrow(() => authorizeRollback(file))
    markOk(err, 'authorize')
    assert.ok(err.details.blockers.includes('inflight-dispatched-unknown'))
    assert.ok(err.details.blockers.includes('gate-not-armed'))
    // 停点 3：结算完成但未装闸门 → 仍拒绝授权
    const settled = settleInflightDatabase(file, { now: () => T0 + 31_000 })
    assert.equal(settled.settlement.quarantinedUnknown, 1)
    assert.equal(riskScan(file).inflightDispatched, 0)
    err = captureThrow(() => authorizeRollback(file))
    markOk(err, 'authorize')
    assert.deepEqual([...err.details.blockers].sort(), ['gate-not-armed', 'gate-triggers-missing-or-invalid'])
    // 停点 4：闸门已武装但授权前崩溃 → 旧版写入被 SQLite 拒绝（fail-closed）；授权可继续完成
    const armed = armRollbackGate(file)
    assert.equal(armed.gateArmed, true)
    assert.equal(armed.rollbackAuthorized, false)
    for (const sql of [
      "INSERT INTO outbox(id,text,reason,created_at,state) VALUES('blocked','主人，未授权入队。','life-share',1,'pending')",
      "UPDATE outbox SET attempts=attempts+1 WHERE id='normal'",
      "DELETE FROM outbox WHERE id='normal'",
    ]) assert.throws(() => raw(file, db => db.exec(sql)), /rollback-gate/)
    const auth = authorizeRollback(file)
    assert.equal(auth.action, 'authorized')
    assert.equal(auth.risk.rollbackAuthorized, true)

    // 解除闸门幂等：第一次删 3 触发器 + 2 meta 键；第二次为空操作
    const r1 = releaseRollbackGate(file)
    assert.deepEqual([...r1.droppedTriggers].sort(), Object.values(ROLLBACK_GATE_TRIGGERS).sort())
    assert.deepEqual([...r1.removedKeys].sort(), Object.values(ROLLBACK_GATE_KEYS).sort())
    const r2 = releaseRollbackGate(file)
    assert.deepEqual(r2.droppedTriggers, [])
    assert.deepEqual(r2.removedKeys, [])
    const afterRelease = riskScan(file)
    assert.equal(afterRelease.gateArmed, false)
    assert.equal(afterRelease.gateTriggers.present, false)
    assert.equal(afterRelease.gateTriggers.valid, false)
    // R5：回退周期仍活动时独立解除闸门 = 无闸门窗口。reconcile 不再把这种库当作可核对：
    // 登记无闸门窗口标记、恢复未授权闸门、拒绝关闭周期（窗口内的旧版写入无法事后证明）。
    const recWindow = reconcileRollback(file, { now: () => T0 + 40_000 })
    assert.equal(recWindow.ok, false)
    assert.equal(recWindow.action, 'unprotected-window')
    assert.ok(recWindow.issues.some(issue => issue.name === 'unprotected-window-detected'), JSON.stringify(recWindow.issues))
    assert.equal(recWindow.cycleClosed, false)
    assert.equal(recWindow.gateRestored, true)
    assert.equal(recWindow.safeStop.failClosed, true)
    assert.equal(recWindow.safeStop.requiresFreshPrepare, true)
    const riskAfterWindow = riskScan(file)
    assert.equal(riskAfterWindow.gateArmed, true, '无闸门窗口后恢复武装')
    assert.equal(riskAfterWindow.rollbackAuthorized, false, '恢复的闸门未授权')
    assert.equal(riskAfterWindow.gateTriggers.valid, true)
    assert.equal(riskAfterWindow.unprotectedWindow, true, '无闸门窗口标记已持久化')
    // 标记未清除前重复 reconcile 同样拒绝，不得把未经验证的窗口当作已核对
    const recStill = reconcileRollback(file, { now: () => T0 + 40_500 })
    assert.equal(recStill.ok, false)
    assert.ok(recStill.issues.some(issue => issue.name === 'unprotected-window-detected'))
    assert.equal(recStill.cycleClosed, false)
    // 重新 prepare：同一活动周期在默认快照路径重新拍当前状态并重新校验窗口（未运行旧版，状态一致）→ 清除标记；授权后核对通过
    const rePrep = prepareRollback(file, { backupDir, now: () => T0 + 41_000 })
    assert.equal(rePrep.ok, true)
    assert.equal(rePrep.snapshot.reused, false, '默认快照路径尚无快照：按当前状态新拍（独立路径的旧快照原样保留）')
    assert.equal(rePrep.snapshot.path, path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite'))
    assert.equal(rePrep.cycle.id, recWindow.issues[0].detail.cycle, '仍属于同一回退周期')
    assert.ok(fs.existsSync(path.join(backupDir, 'snap.sqlite')), '独立调用产生的旧快照未被删除')
    assert.equal(riskScan(file).unprotectedWindow, false, '重新校验通过后清除无闸门窗口标记')
    assert.equal(authorizeRollback(file).action, 'authorized')
    const rec = reconcileRollback(file, { now: () => T0 + 42_000 })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.action, 'reconciled')
    assert.equal(rec.oldCodeDetected, false)
    assert.equal(rec.checks.gateReleased, true)
    assert.equal(rec.checks.heldPreserved, true)
    assert.equal(rec.checks.unknownPreserved, true)
    assert.equal(rec.checks.quotaContinuous, true)
    assert.equal(rec.checks.noSilentOutboxLoss, true)
    assert.equal(rec.gate.droppedTriggers.length, 3, '恢复的未授权闸门在核对事务内解除并随核对通过一起提交')
    assert.equal(rec.gate.committed, true)
    assert.equal(rec.after.userVersion, 3)
    const recAgain = reconcileRollback(file, { now: () => T0 + 43_000 })
    assert.equal(recAgain.ok, true)
    assert.equal(recAgain.action, 'already-reconciled')
  } finally { cleanup(d) }
})

test('R3-T7 旧版运行痕迹与再升级核对：legacy seen/额度连续、迟到回执拒绝、核对幂等', () => {
  const d = dir()
  try {
    const file = v2Fixture(d)
    const backupDir = path.join(d, 'backup')
    prepareRollback(file, { backupDir, now: () => T0 + 30_000 })
    authorizeRollback(file)
    const beforeMeta = Object.fromEntries(raw(file, db => db.prepare('SELECT key,value FROM meta').all()).map(r => [r.key, r.value]))
    // 以真实 C08 的 SQL 形状模拟旧版运行：user_version=1；发送 normal-pending 并写 legacy seen、更新额度；r-pending(held) 与 failed 行不被触碰
    raw(file, db => {
      db.exec('PRAGMA user_version = 1')
      db.exec('BEGIN IMMEDIATE')
      db.prepare("DELETE FROM outbox WHERE id='normal-pending'").run()
      db.prepare("INSERT OR IGNORE INTO outbox_seen(id, seen_at) VALUES('normal-pending', ?)").run(T0 + 35_000)
      db.prepare("INSERT INTO meta(key,value) VALUES('outbox.lastSentAt',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(T0 + 35_000))
      db.prepare("INSERT INTO meta(key,value) VALUES('outbox.dayCount',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(Number(beforeMeta['outbox.dayCount']) + 1))
      db.exec('COMMIT')
    })
    assert.equal(riskScan(file).userVersion, 1, '旧版覆盖版本痕迹')
    const warns = []
    const rec = reconcileRollback(file, { now: () => T0 + 40_000, warn: m => warns.push(m) })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.action, 'reconciled')
    assert.equal(rec.oldCodeDetected, true)
    assert.ok(rec.warns.some(w => w.includes('旧版代码')), 'v3 重开必须给出旧版代码告警')
    assert.equal(rec.stats.reopenedByOldCode, true)
    assert.equal(rec.checks.gateReleased, true)
    assert.equal(rec.checks.schemaAtV3, true)
    assert.equal(rec.checks.heldPreserved, true)
    assert.equal(rec.checks.unknownPreserved, true)
    assert.equal(rec.checks.seenPreserved, true)
    assert.equal(rec.checks.quotaContinuous, true)
    assert.equal(rec.checks.journalsContinuous, true)
    assert.equal(rec.checks.noSilentOutboxLoss, true)
    assert.equal(rec.after.seenByOutcome.legacy, 1)
    assert.equal(rec.after.quota.dayCount, String(Number(beforeMeta['outbox.dayCount']) + 1))
    assert.equal(rec.after.quota.lastSentAt, String(T0 + 35_000))
    assert.equal(rec.risk.gateArmed, false)
    assert.equal(rec.risk.rollbackAuthorized, false)
    assert.equal(rec.risk.userVersion, 3)
    assert.deepEqual(fs.readdirSync(backupDir).filter(n => n.endsWith('.tmp')), [])
    // 再核对幂等
    const rec2 = reconcileRollback(file, { now: () => T0 + 41_000 })
    assert.equal(rec2.ok, true)
    assert.equal(rec2.action, 'already-reconciled')
    assert.equal(rec2.oldCodeDetected, false)
    assert.equal(rec2.before.userVersion, 3)

    // 迟到回执：已隔离 unknown 行不能改写成功、不能补写 seen/额度，也不能被非 uncertain 失败路径重置
    const unknownId = rec.after.unknownIds[0]
    assert.equal(unknownId, 'v2-sending')
    const store = openQqDurableStore({ dir: d, now: () => T0 + 50_000 })
    const seenBefore = rec.after.seenByOutcome
    assert.equal(store.completeOutbox(unknownId, { at: T0 + 50_000, outcome: 'sent' }), false)
    assert.equal(store.failOutbox(unknownId, { at: T0 + 50_001, error: 'late-failure' }), false)
    assert.equal(store.failOutbox(unknownId, { at: T0 + 50_002, uncertain: true }), false)
    assert.equal(store.hasSeenOutbox(unknownId), false)
    assert.equal(store.outboxError(unknownId), 'outcome-unknown')
    const quotaAfter = { dayCount: store.getMeta('outbox.dayCount'), lastSentAt: store.getMeta('outbox.lastSentAt') }
    assert.equal(quotaAfter.dayCount, rec.after.quota.dayCount)
    assert.equal(quotaAfter.lastSentAt, rec.after.quota.lastSentAt)
    assert.deepEqual(store.stats().quarantinedUnknown, 1)
    store.close()
    assert.deepEqual(seenBefore, rec.after.seenByOutcome)
  } finally { cleanup(d) }
})

test('R3-T8 旧版运行中途崩溃（遗留 sending）：再升级保守隔离 unknown，不重发、不静默丢行', () => {
  const d = dir()
  try {
    const file = v2Fixture(d)
    const backupDir = path.join(d, 'backup')
    prepareRollback(file, { backupDir, now: () => T0 + 30_000 })
    authorizeRollback(file)
    // 旧版领取了 normal-pending（UPDATE 成 sending，但旧版无发起标记）后崩溃
    raw(file, db => {
      db.exec('PRAGMA user_version = 1')
      db.exec('BEGIN IMMEDIATE')
      db.prepare("UPDATE outbox SET state='sending', attempts=attempts+1, lease_until=? WHERE id='normal-pending'").run(T0 + 700_000)
      db.exec('COMMIT')
    })
    const rec = reconcileRollback(file, { now: () => T0 + 40_000 })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.oldCodeDetected, true)
    assert.equal(rec.checks.noSendingLeft, true)
    assert.equal(rec.checks.noSilentOutboxLoss, true)
    assert.ok(rec.newUnknownIds.includes('normal-pending'))
    const row = raw(file, db => db.prepare("SELECT * FROM outbox WHERE id='normal-pending'").get())
    assert.equal(row.state, 'failed')
    assert.equal(row.text, '')
    assert.equal(row.error, 'outcome-unknown')
    assert.equal(rec.stats.legacyInFlightQuarantined, 1)
    assert.equal(rec.risk.inflightDispatched, 0)
    assert.equal(rec.risk.gateArmed, false)
  } finally { cleanup(d) }
})

test('R3-T9 v1（旧版 C08 形状）库直迁：additive 列/重建 held；风险清零后闸门与授权可用', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const db = new DatabaseSync(file)
    db.exec(`
      PRAGMA user_version = 1;
      CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE outbox (
        id TEXT PRIMARY KEY, text TEXT NOT NULL, reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL,
        state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','sending','sent','failed')),
        attempts INTEGER NOT NULL DEFAULT 0, last_attempt_at INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL DEFAULT 0,
        lease_until INTEGER NOT NULL DEFAULT 0, sent_at INTEGER NOT NULL DEFAULT 0, error TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE outbox_seen (id TEXT PRIMARY KEY, seen_at INTEGER NOT NULL);
    `)
    db.prepare('INSERT INTO outbox(id,text,reason,created_at,state) VALUES(?,?,?,?,?)').run('v1-pending', '主人，这是 v1 库里的普通分享。', 'life-share', T0, 'pending')
    db.prepare('INSERT INTO outbox_seen(id,seen_at) VALUES(?,?)').run('v1-seen', T0 - 1000)
    db.prepare("INSERT INTO meta(key,value) VALUES('outbox.dayCount','2')").run()
    db.close()
    const prep = prepareRollback(file, { backupDir: path.join(d, 'backup'), now: () => T0 + 30_000 })
    assert.equal(prep.ok, true)
    assert.equal(prep.snapshot.userVersion, 1)
    assert.equal(prep.risk.userVersion, 3)
    assert.equal(prep.risk.normalPending, 1)
    assert.equal(prep.risk.quarantinedUnknown, 0)
    assert.equal(prep.risk.gateArmed, true)
    assert.equal(authorizeRollback(file).risk.rollbackAuthorized, true)
    const rec = reconcileRollback(file, { now: () => T0 + 40_000 })
    assert.equal(rec.ok, true)
    assert.equal(rec.checks.seenPreserved, true)
    assert.equal(rec.after.seenByOutcome.legacy, 1, '旧 outbox_seen 迁移为 outcome=legacy，保持已发送记录')
  } finally { cleanup(d) }
})

test('R3-T10 停写检查：另一连接持有写事务时拒绝进入准备，不产生快照/迁移/闸门', () => {
  const d = dir()
  try {
    const file = v2Fixture(d)
    const holder = new DatabaseSync(file)
    holder.exec('BEGIN IMMEDIATE')
    let err
    try { err = captureThrow(() => prepareRollback(file, { backupDir: path.join(d, 'backup'), timeout: 80, now: () => T0 + 30_000 })) } finally { holder.exec('ROLLBACK'); holder.close() }
    markOk(err, 'stop-write')
    assert.equal(fs.existsSync(path.join(d, 'backup')), false, '停写检查失败时不得创建快照')
    const risk = riskScan(file)
    assert.equal(risk.userVersion, 2)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.boundReflectionsPendingOrSending, 2)
    assert.equal(captureThrow(() => authorizeRollback(file)).phase, 'authorize')
  } finally { cleanup(d) }
})
