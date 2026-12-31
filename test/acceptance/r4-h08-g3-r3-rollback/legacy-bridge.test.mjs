// R4-H08-G3-R3 全链路隔离实验：真实 v3 生产桥 + 真实固定旧版 C08 生产桥 + 真实 guarded 长期记忆。
// 流程：v3 停写 → prepare（快照→迁移保留 held→在途结算→风险→SQLite 闸门）→ authorize → C08 运行
// → reconcile 再升级 → v3 复核/退役/补发。仅替换外部通道与时钟；不真实外发。
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createLab, resolveC08Dir, basisOf, hangAfterDispatch, holdSender, waitFor, snapDb, T0, minute, FIXED } from './legacy-harness.mjs'
import { prepareRollback, authorizeRollback, reconcileRollback, riskScan, handoverBlockers } from '../../../scripts/rollback-prepare.mjs'
import { openQqDurableStore } from '../../../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'

const c08Dir = resolveC08Dir()
const REFL_PREFIX = '主人，小满刚才在 life 里有了个新念头，想告诉你：'
const M = {
  inflight: '窗台上的薄荷在夜风里轻轻摇，小满想记住这个安静的瞬间。',
  deleted: '雨后走过的小路很安静，树叶还挂着水滴。',
  withdrawn: '傍晚的风把窗帘吹起来，想起小时候的夏天。',
  valid: '今天学会了慢慢把话说清楚，心里松快了很多。',
}
const T = {
  sent: '主人，这是回退前已经发出的一条普通分享。',
  inflightOrd: '主人，这是一条已经发起但没有回执的在途普通分享。',
  oldShare: '主人，这是一条等待回退后由旧版发出的普通分享。',
}
const rowById = (rows, id) => rows.find(r => String(r.id) === String(id))

test('R3-L1 全链路（真实 C08 生产桥）：v3 停写→prepare/authorize→C08 仅发普通分享→reconcile 再升级→删除/撤回反思退役、有效反思恰好一次、unknown 不重发', { skip: c08Dir ? false : 'C08 参考源不可用（设 R3_C08_DIR）' }, async t => {
  const lab = await createLab(t, { rootPrefix: 'r3-g3-l1-' })
  const mInflight = lab.addMemory(M.inflight, 1)
  const mDeleted = lab.addMemory(M.deleted, 2)
  const mWithdrawn = lab.addMemory(M.withdrawn, 3)
  const mValid = lab.addMemory(M.valid, 4)
  for (const m of [mInflight, mDeleted, mWithdrawn, mValid]) {
    assert.equal(lab.memory.readReflectionShareBasis(m.id).status, 'valid', '初始记忆依据有效: ' + m.id)
    assert.equal(m.source, 'life-reflection')
  }

  // ---- 阶段 A：v3 生产运行期（回退前） ----
  const b1 = await lab.openBridge('v3')
  assert.equal(b1.bridge.queueProactive(T.sent, { dedupeKey: 'l1-sent' }).queued, true)
  const firstFlush = await b1.bridge.flushProactive()
  assert.equal(firstFlush.sent, 1)
  assert.deepEqual(b1.sent, [T.sent])
  const file = b1.file
  assert.equal(b1.meta('outbox.dayCount'), '1')
  lab.advance(6 * minute) // 越过 5 分钟冷却与 60 秒重试等待

  // 已发起的在途普通分享：#onDispatched 落盘后通道挂起（无回执），随即停进程
  b1.setSender(hangAfterDispatch)
  assert.equal(b1.bridge.queueProactive(T.inflightOrd, { dedupeKey: 'l1-inflight-ordinary' }).queued, true)
  void b1.bridge.flushProactive()
  const inflightOrdRow = await waitFor(() => {
    const row = b1.rows().find(r => r.text === T.inflightOrd)
    return row && row.state === 'sending' && row.dispatched_at > 0 ? row : null
  }, 'ordinary in-flight dispatched')
  assert.ok(inflightOrdRow.lease_until > lab.t)
  assert.deepEqual(b1.sent, [T.sent], '挂起通道未产生可信回执')
  b1.close()

  const b2 = await lab.openBridge('v3')
  assert.equal(b2.file, file)
  // 依次入队：在途反思（最早写入，稍后被领取）、删除/撤回/有效反思（held）、旧版将发送的普通分享
  assert.equal(b2.bridge.queueProactive(REFL_PREFIX + mInflight.text, { reason: 'life-reflection', basis: basisOf(mInflight) }).queued, true)
  assert.equal(b2.bridge.queueProactive(REFL_PREFIX + mDeleted.text, { reason: 'life-reflection', basis: basisOf(mDeleted) }).queued, true)
  assert.equal(b2.bridge.queueProactive(REFL_PREFIX + mWithdrawn.text, { reason: 'life-reflection', basis: basisOf(mWithdrawn) }).queued, true)
  assert.equal(b2.bridge.queueProactive(REFL_PREFIX + mValid.text, { reason: 'life-reflection', basis: basisOf(mValid) }).queued, true)
  assert.equal(b2.bridge.queueProactive(T.oldShare, { dedupeKey: 'l1-old-share' }).queued, true)
  let rows = b2.rows()
  const byBasis = m => rows.find(r => r.basis === basisOf(m))
  const idInflightRefl = byBasis(mInflight)?.id
  const idDeleted = byBasis(mDeleted)?.id
  const idWithdrawn = byBasis(mWithdrawn)?.id
  const idValid = byBasis(mValid)?.id
  const idOldShare = rows.find(r => r.text === T.oldShare)?.id
  assert.ok(idInflightRefl && idDeleted && idWithdrawn && idValid && idOldShare)
  for (const [id, m] of [[idInflightRefl, mInflight], [idDeleted, mDeleted], [idWithdrawn, mWithdrawn], [idValid, mValid]]) {
    const row = rowById(rows, id)
    assert.equal(row.reason, 'life-reflection'); assert.equal(row.state, 'held'); assert.equal(row.basis, basisOf(m)); assert.equal(row.dispatched_at, 0)
    assert.equal(row.text, REFL_PREFIX + m.text)
  }
  assert.equal(rowById(rows, idOldShare).state, 'pending')

  // 在途反思：held 被领取 → onDispatched 落盘 → 通道挂起无回执 → 停进程
  lab.advance(6 * minute)
  b2.setSender(hangAfterDispatch)
  void b2.bridge.flushProactive()
  const inflightReflRow = await waitFor(() => {
    const row = rowById(b2.rows(), idInflightRefl)
    return row && row.state === 'held' && row.dispatched_at > 0 ? row : null
  }, 'reflection in-flight dispatched')
  assert.ok(inflightReflRow.lease_until > lab.t)
  assert.equal(b2.meta('outbox.dayCount'), '1', '在途未结算不占额度')
  const metaBefore = {
    day: b2.meta('outbox.day'), dayCount: b2.meta('outbox.dayCount'),
    lastSentAt: b2.meta('outbox.lastSentAt'), lastAttemptAt: b2.meta('outbox.lastAttemptAt'),
  }
  assert.equal(metaBefore.day, '2026-12-30'); assert.equal(metaBefore.dayCount, '1')
  b2.close()

  // ---- 阶段 B：回退前决策与记录（删除 / 撤回决定）+ 既有日志 ----
  assert.equal(lab.memory.remove(mDeleted.id), true, '删除记录（guard 级联遗忘，tombstone 保留）')
  lab.withdrawDecision(mWithdrawn.id, '主人撤回该决定')
  assert.equal(lab.memory.readReflectionShareBasis(mDeleted.id).status, 'invalid')
  assert.equal(lab.memory.readReflectionShareBasis(mWithdrawn.id).status, 'invalid')
  assert.equal(lab.memory.readReflectionShareBasis(mValid.id).status, 'valid')
  snapDb(file, db => {
    db.exec('BEGIN IMMEDIATE')
    db.prepare('INSERT INTO owner_journal(turn_key, at, message_id, user_hash, redacted, categories, user_text, assistant_text, created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run('l1-owner-j1', T0, 'm-1', 'h-1', 0, '[]', '回退前的主人私聊', '回退前的小满回应', T0)
    db.prepare('INSERT INTO group_journal(group_id, at, redacted, categories, user_text, assistant_text, created_at) VALUES(?,?,?,?,?,?,?)')
      .run('g-1', T0, 0, '[]', '回退前的群聊提问', '回退前的群聊回应', T0)
    db.exec('COMMIT')
  })

  // ---- 阶段 C：回退准备（停写检查已由“所有桥已关闭”前提保证）与授权 ----
  const backupDir = path.join(lab.root, 'rollback-snapshots')
  const prep = prepareRollback(file, { backupDir, now: () => lab.t + minute })
  assert.equal(prep.ok, true)
  assert.equal(prep.action, 'prepared')
  assert.equal(prep.snapshot.userVersion, 3, 'v3 库快照保留迁移前状态')
  assert.equal(prep.migration.stats.reopenedByOldCode, false)
  assert.equal(prep.migration.stats.legacyInFlightQuarantined, 0)
  assert.equal(prep.migration.stats.heldReflections, 4, '迁移刚完成时 3 条未领取 held + 1 条已发起 held')
  assert.equal(prep.settlement.quarantinedUnknown, 2)
  assert.equal(prep.settlement.returnedToPending, 0)
  assert.equal(prep.settlement.releasedHeld, 0)
  assert.deepEqual([...prep.settlement.quarantinedIds].sort(), [inflightOrdRow.id, idInflightRefl].sort())
  assert.equal(prep.risk.boundReflectionsPendingOrSending, 0)
  assert.equal(prep.risk.heldReflections, 3)
  assert.equal(prep.risk.inflightDispatched, 0)
  assert.equal(prep.risk.inflightUndispatchedSending, 0)
  assert.equal(prep.risk.quarantinedUnknown, 2)
  assert.equal(prep.risk.normalPending, 1)
  assert.equal(prep.risk.gateArmed, true)
  assert.equal(prep.risk.rollbackAuthorized, false)
  assert.equal(prep.risk.gateTriggers.valid, true)
  assert.deepEqual(handoverBlockers(prep.risk, { requireGate: true }), [])
  rows = snapDb(file, db => db.prepare('SELECT * FROM outbox ORDER BY created_at, rowid').all())
  for (const id of [inflightOrdRow.id, idInflightRefl]) {
    const row = rowById(rows, id)
    assert.equal(row.state, 'failed'); assert.equal(row.error, 'outcome-unknown'); assert.equal(row.text, '')
    assert.ok(row.dispatched_at > 0, '保留发起事实')
  }
  for (const [id, m] of [[idDeleted, mDeleted], [idWithdrawn, mWithdrawn], [idValid, mValid]]) {
    const row = rowById(rows, id)
    assert.equal(row.state, 'held'); assert.equal(row.text, REFL_PREFIX + m.text); assert.equal(row.basis, basisOf(m)); assert.equal(row.dispatched_at, 0)
  }
  assert.equal(rowById(rows, idOldShare).state, 'pending')
  // 闸门武装但未授权：旧版风格写入被 SQLite 拒绝
  assert.throws(() => snapDb(file, db => db.exec("UPDATE outbox SET attempts = attempts + 1 WHERE id = '" + idOldShare + "'")), /rollback-gate/)
  const auth = authorizeRollback(file)
  assert.equal(auth.action, 'authorized')
  assert.equal(auth.risk.rollbackAuthorized, true)

  // ---- 阶段 D：真实旧版 C08 生产桥运行 ----
  lab.advance(4 * minute) // 越过 C08 的 60 秒 retry-wait 与冷却
  const old = await lab.openBridge('c08')
  assert.equal(old.file, file, 'C08 与 v3 共用同一 SQLite 文件')
  const oldRes = await old.bridge.flushProactive()
  assert.equal(oldRes.sent, 1)
  assert.deepEqual(old.sent, [T.oldShare], 'C08 只发出普通分享')
  assert.equal(old.sent.some(x => x.includes('小满刚才在 life') || x.includes(M.deleted) || x.includes(M.withdrawn) || x.includes(M.valid) || x.includes(M.inflight)), false)
  rows = old.rows()
  for (const [id, m] of [[idDeleted, mDeleted], [idWithdrawn, mWithdrawn], [idValid, mValid]]) {
    const row = rowById(rows, id)
    assert.equal(row.state, 'held', 'held 对 C08 不可见且保持原样')
    assert.equal(row.text, REFL_PREFIX + m.text)
    assert.equal(row.basis, basisOf(m))
  }
  assert.equal(rowById(rows, idInflightRefl).state, 'failed')
  assert.equal(rowById(rows, inflightOrdRow.id).state, 'failed')
  assert.equal(rowById(rows, idOldShare), undefined, '旧版发送后删除 outbox 行')
  const seenAfterOld = old.seen()
  assert.equal(seenAfterOld.filter(s => s.outcome === 'legacy').length, 1)
  assert.equal(seenAfterOld.filter(s => s.outcome === 'sent').length, 1)
  const oldDayCount = old.meta('outbox.dayCount')
  const oldLastSentAt = old.meta('outbox.lastSentAt')
  assert.equal(oldDayCount, '2', '旧版发送使额度从 1 连续递增到 2')
  assert.equal(oldLastSentAt, String(lab.t))
  assert.equal(snapDb(file, db => db.prepare('PRAGMA user_version').get().user_version), 1, '旧版把 user_version 写回 1')
  assert.equal(old.meta('outbox.schemaFloor'), '3', 'schemaFloor 只增不减')
  lab.advance(6 * minute)
  const oldRes2 = await old.bridge.flushProactive()
  assert.equal(oldRes2.sent, 0, '无新动作时旧版不重复发送')
  assert.equal(old.sent.length, 1)

  // 旧版运行后重复 prepare/authorize：幂等 no-op，不覆盖旧版痕迹
  const prepAgain = prepareRollback(file, { backupDir, now: () => lab.t })
  assert.equal(prepAgain.action, 'noop-already-authorized')
  assert.equal(prepAgain.snapshot, null)
  const authAgain = authorizeRollback(file)
  assert.equal(authAgain.action, 'already-authorized')
  assert.equal(snapDb(file, db => db.prepare('PRAGMA user_version').get().user_version), 1)
  old.close()

  // ---- 阶段 E：再升级核对（解除闸门 + v3 重开） ----
  const warns = []
  const rec = reconcileRollback(file, { now: () => lab.t, warn: m => warns.push(m) })
  assert.equal(rec.ok, true, JSON.stringify(rec.issues))
  assert.equal(rec.action, 'reconciled')
  assert.equal(rec.oldCodeDetected, true)
  assert.ok(rec.warns.some(w => w.includes('旧版代码')), '必须告警旧版打开过')
  assert.equal(rec.gate.wasArmed, true); assert.equal(rec.gate.wasAuthorized, true)
  assert.equal(rec.gate.droppedTriggers.length, 3); assert.equal(rec.gate.removedKeys.length, 2)
  for (const k of ['gateReleased', 'schemaAtV3', 'noSendingLeft', 'heldPreserved', 'unknownPreserved', 'unknownBodyCleared', 'seenPreserved', 'quotaContinuous', 'journalsContinuous', 'noSilentOutboxLoss']) {
    assert.equal(rec.checks[k], true, 'reconcile 检查 ' + k + ' 应为 true: ' + JSON.stringify(rec.issues))
  }
  assert.equal(rec.stats.reopenedByOldCode, true)
  assert.deepEqual(rec.after.seenByOutcome, { legacy: 1, sent: 1 })
  assert.equal(rec.after.quota.dayCount, oldDayCount)
  assert.equal(rec.after.quota.lastSentAt, oldLastSentAt)
  assert.equal(rec.after.journals.ownerTurns, 1); assert.equal(rec.after.journals.groups, 1)
  assert.equal(rec.risk.gateArmed, false); assert.equal(rec.risk.rollbackAuthorized, false)
  assert.equal(snapDb(file, db => db.prepare('PRAGMA user_version').get().user_version), 3)
  assert.equal(snapDb(file, db => db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'outbox_rollback_gate_%'").get().n), 0)
  const rec2 = reconcileRollback(file, { now: () => lab.t })
  assert.equal(rec2.ok, true); assert.equal(rec2.action, 'already-reconciled'); assert.equal(rec2.oldCodeDetected, false)

  // ---- 阶段 F：再升级后 v3 生产运行 ----
  lab.advance(2 * minute)
  const b3 = await lab.openBridge('v3')
  // 第一次：最早 held = 已删除记忆的反思 → basis-invalid 退役，不外发不占额度
  const r1 = await b3.bridge.flushProactive()
  assert.equal(r1.sent, 0); assert.equal(r1.skipped, 'basis-no-longer-valid')
  assert.equal(b3.sent.length, 0)
  assert.equal(b3.meta('outbox.dayCount'), '2', '退役不占额度')
  lab.advance(61_000)
  // 第二次：已撤回决定的记忆反思 → basis-invalid 退役
  const r2 = await b3.bridge.flushProactive()
  assert.equal(r2.sent, 0); assert.equal(r2.skipped, 'basis-no-longer-valid')
  assert.equal(b3.sent.length, 0)
  lab.advance(61_000)
  // 第三次：有效反思恰好发送一次
  const r3 = await b3.bridge.flushProactive()
  assert.equal(r3.sent, 1)
  assert.equal(b3.sent.length, 1)
  assert.ok(b3.sent[0].includes(M.valid))
  assert.equal(b3.sent.some(x => x.includes(M.deleted) || x.includes(M.withdrawn) || x.includes(M.inflight) || x.includes(T.inflightOrd)), false)
  assert.equal(b3.meta('outbox.dayCount'), '3', '额度跨回退/再升级连续：1 → 2(旧版) → 3(有效反思)')
  const lastSentAtAfterValid = b3.meta('outbox.lastSentAt')
  assert.equal(lastSentAtAfterValid, String(lab.t))
  const seenFinal = b3.seen()
  assert.equal(seenFinal.filter(s => s.outcome === 'sent').length, 2, '普通#1 与有效反思各一条 sent')
  assert.equal(seenFinal.filter(s => s.outcome === 'legacy').length, 1, '旧版发送记录保留为 legacy')
  assert.equal(seenFinal.filter(s => s.outcome === 'basis-invalid').length, 2, '删除与撤回依据各一条 basis-invalid 退役')
  assert.equal(seenFinal.some(s => s.outcome && String(s.outcome).startsWith('sent-basis')), false)
  lab.advance(61_000)
  const r4 = await b3.bridge.flushProactive()
  assert.equal(r4.sent, 0, '没有可重发的行')
  assert.equal(b3.sent.length, 1, '有效反思绝不重复外发，unknown 不盲发')
  const finalRows = b3.rows()
  assert.equal(finalRows.length, 2, '仅剩两条 unknown 隔离行')
  assert.ok(finalRows.every(r => r.state === 'failed' && r.error === 'outcome-unknown' && r.text === '' && r.dispatched_at > 0))
  assert.equal(snapDb(file, db => db.prepare('SELECT COUNT(*) AS n FROM owner_journal WHERE turn_key = ?').get('l1-owner-j1').n), 1)
  assert.equal(snapDb(file, db => db.prepare('SELECT COUNT(DISTINCT group_id) AS n FROM group_journal').get().n), 1)
  b3.close()

  // ---- 阶段 G：迟到回执（unknown 行不得被改写成功、不补记 seen/额度、不能被重置重发） ----
  const store = openQqDurableStore({ dir: path.dirname(file), now: () => lab.t + minute })
  const seenCountBefore = store.stats().quarantinedUnknown
  assert.equal(seenCountBefore, 2)
  for (const id of [inflightOrdRow.id, idInflightRefl]) {
    assert.equal(store.completeOutbox(id, { at: lab.t, outcome: 'sent' }), false)
    assert.equal(store.failOutbox(id, { at: lab.t, error: 'late-failure' }), false)
    assert.equal(store.failOutbox(id, { at: lab.t, uncertain: true }), false)
    assert.equal(store.hasSeenOutbox(id), false)
    assert.equal(store.outboxError(id), 'outcome-unknown')
  }
  assert.equal(store.getMeta('outbox.dayCount'), '3')
  assert.equal(store.getMeta('outbox.lastSentAt'), lastSentAtAfterValid, '迟到回执不改变额度连续性')
  assert.equal(store.stats().quarantinedUnknown, 2)
  store.close()
  assert.equal(snapDb(file, db => db.prepare('SELECT COUNT(*) AS n FROM outbox_seen').get().n), 5)
})

test('R3-L2 明确边界（RED by design）：从未迁移/未建闸门的旧库直接启动 C08，新版代码无法阻止其发送', { skip: c08Dir ? false : 'C08 参考源不可用（设 R3_C08_DIR）' }, async t => {
  const lab = await createLab(t, { rootPrefix: 'r3-g3-l2-' })
  const old = await lab.openBridge('c08')
  const file = old.file
  assert.equal(old.bridge.queueProactive('主人，这是一条在未准备旧库上直接启动旧版发出的普通分享。', { dedupeKey: 'l2-fresh' }).queued, true)
  const res = await old.bridge.flushProactive()
  assert.equal(res.sent, 1, '旧版在从未迁移/建闸门的库上不受新版代码约束')
  assert.equal(old.sent.length, 1)
  const risk = riskScan(file)
  assert.equal(risk.userVersion, 1)
  assert.equal(risk.schemaFloor, 0)
  assert.equal(risk.gateArmed, false)
  assert.equal(risk.gateTriggers.present, false)
  const blockers = handoverBlockers(risk, { requireGate: true })
  assert.ok(blockers.includes('user-version-not-v3'))
  assert.ok(blockers.includes('gate-not-armed'))
  old.close()
  // 事后可检测旧版痕迹（v3 首次打开该库会迁移并告警），但无法追溯撤回已发出的消息
  const s = openQqDurableStore({ dir: path.dirname(file), now: () => lab.t })
  const st = s.stats()
  assert.equal(st.schemaFloor, 3)
  assert.equal(st.reopenedByOldCode, false, '从未经过 v3 的库首次 v3 迁移不算 reopenedByOldCode，但 schemaFloor 记录覆盖事实')
  assert.equal(st.ownerTurns, 0)
  s.close()
})
