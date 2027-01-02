// R4-VH08-G3-R4 独立验收探针（独立于开发候选提交；位于独立验收证据分支）。
// 固定对象：PR #81 = 32d4b02c81aa16b8ec99c9c21ff08af7e8bd60f9；基线 PR #73 = 6069ccd55caf042d623d50267e29c4d1f8ed6df4；
// 上轮验收报告 = 7e15e1b6617f9050e6f759f6d29b804ddbfbef9c；S11 修复 PR #47 = 28baedc29dfd3abae94647c1df53ab135b702717；
// 批准回退方案 = 7a742768ba28e635a7aca99e9b0467d1d28ba043；固定旧版 C08 = cc63507703268756d1e9bd59f92fba08698e53ba。
// 仅使用临时目录真实 SQLite、真实 v3 存储/生产桥与固定 C08 生产桥；仅替换外部通道与时钟；不联网、不外发、不触碰生产数据。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import {
  ROLLBACK_GATE_KEYS, ROLLBACK_CYCLE_KEY,
  prepareRollback, authorizeRollback, reconcileRollback, releaseRollbackGate,
  riskScan, checkWriteStop, snapshotDatabase, migrateDatabase, settleInflightDatabase,
  armRollbackGate,
} from '../../scripts/rollback-prepare.mjs'
import { openQqDurableStore, QQ_STORE_SCHEMA_VERSION } from '../../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'
import { createLab, basisOf, T0 as LAB_T0 } from './r4-h08-g3-r3-rollback/legacy-harness.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const MIN = 60_000
const REFL_PREFIX = '主人，小满刚才在 life 里有了个新念头，想告诉你：'

const tmpDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
const sha256File = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const snap = (file, fn) => { const db = new DatabaseSync(file); try { return fn(db) } finally { db.close() } }
const rawMeta = (file, key) => snap(file, db => db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)
const rawRows = file => snap(file, db => db.prepare('SELECT * FROM outbox ORDER BY id ASC').all())
const rawRow = (file, id) => snap(file, db => db.prepare('SELECT * FROM outbox WHERE id = ?').get(id))
const rawSeen = file => snap(file, db => db.prepare('SELECT id, seen_at, outcome FROM outbox_seen ORDER BY id ASC').all())
const rawIds = file => rawRows(file).map(r => String(r.id))
const triggerCount = file => snap(file, db => Number(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger'").get().n))
const gateTriggerCount = file => snap(file, db => Number(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name IN ('outbox_rollback_gate_insert','outbox_rollback_gate_update','outbox_rollback_gate_delete')").get().n))
const snapshotFiles = dir => fs.existsSync(dir) ? fs.readdirSync(dir).filter(n => !n.includes('.tmp-')).sort() : []
const captureThrow = fn => { try { fn() } catch (error) { return error } assert.fail('expected to throw') }

function makeV3DB(prefix, seed) {
  const d = tmpDir(prefix)
  const s = openQqDurableStore({ dir: d, now: () => T0 })
  if (seed) seed(s, T0)
  s.close()
  return { d, file: path.join(d, 'qq-bridge.sqlite') }
}

test('IND-01 闸门解除后进程崩溃：数据库停在无闸门态，旧版 C08 可继续写入/外发；重跑 reconcile 仍报 ok', async t => {
  const lab = await createLab(t, { rootPrefix: 'r4-vh08-g3r4-ind01-' })
  const m1 = lab.addMemory('阳台的薄荷在风里长出了第三片新叶，小满想告诉主人。', 11)
  const b = await lab.openBridge('v3')
  const file = b.file
  const pText = '主人，这是回退前排队、回退后由旧版发送的普通分享。'
  assert.equal(b.bridge.queueProactive(pText, { dedupeKey: 'ind01-pending' }).queued, true)
  assert.equal(b.bridge.queueProactive(REFL_PREFIX + m1.text, { reason: 'life-reflection', basis: basisOf(m1) }).queued, true)
  b.close()
  const backupDir = path.join(lab.root, 'rollback-snapshots')
  const prep = prepareRollback(file, { backupDir, now: () => lab.t + MIN })
  assert.equal(prep.ok, true)
  assert.equal(authorizeRollback(file).action, 'authorized')
  const cycleId = rawMeta(file, ROLLBACK_CYCLE_KEY)
  const snapSha = sha256File(prep.snapshot.path)
  // 旧版 C08 合法运行一次（授权后），发掉唯一普通 pending；held 反思保持
  const c1 = await lab.openBridge('c08')
  const fl1 = await c1.bridge.flushProactive()
  assert.equal(fl1.sent, 1)
  assert.deepEqual(c1.sent, [pText])
  c1.close()
  // 模拟 reconcile 在 releaseRollbackGate 提交后、v3 重开之前进程被杀（无 catch/finally 可执行）
  lab.advance(6 * MIN)
  const released = releaseRollbackGate(file)
  assert.equal(released.ok, true)
  assert.equal(released.droppedTriggers.length, 3)
  // 崩溃后落盘状态：周期仍绑定、快照仍在，但闸门与授权键都已消失
  const afterCrash = riskScan(file)
  assert.equal(afterCrash.gateArmed, false)
  assert.equal(afterCrash.rollbackAuthorized, false)
  assert.equal(afterCrash.gateTriggers.present, false)
  assert.equal(afterCrash.gateTriggers.valid, false)
  assert.equal(triggerCount(file), 0)
  assert.equal(rawMeta(file, ROLLBACK_CYCLE_KEY), cycleId, '崩溃后回退周期保留')
  assert.equal(sha256File(prep.snapshot.path), snapSha, '崩溃后快照保留')
  // 同库在无闸门崩溃态：真实旧版 C08 可直接入队并外发新普通分享（fail-open 窗口）
  const c2 = await lab.openBridge('c08')
  const crashText = '主人，这是闸门解除后崩溃窗口内旧版新发的分享。'
  const queued = c2.bridge.queueProactive(crashText, { dedupeKey: 'ind01-crash-window' })
  assert.equal(queued.queued, true, '无闸门态旧版入队未受阻: ' + JSON.stringify(queued))
  const fl2 = await c2.bridge.flushProactive()
  assert.equal(fl2.sent, 1)
  assert.deepEqual(c2.sent, [crashText], '崩溃窗口内旧版 C08 成功外发（通道替身记录）')
  c2.close()
  // 事务在周期关闭前中断后重跑 reconcile：根因不阻断预期待核结果，仍返回 ok:true 并关闭周期
  const rec = reconcileRollback(file, { now: () => lab.t + 5 * MIN })
  assert.equal(rec.ok, true, JSON.stringify(rec.issues))
  assert.equal(rec.cycleClosed, true)
  assert.equal(rec.oldCodeDetected, true)
  assert.equal(rec.issues.length, 0)
  assert.equal(rawMeta(file, ROLLBACK_CYCLE_KEY), undefined)
  const risk = riskScan(file)
  assert.equal(risk.gateArmed, false)
  assert.equal(risk.rollbackAuthorized, false)
  // 崩溃窗口内的旧版发送留作 legacy seen 与额度，reconcile 未将其判为异常
  const seen = rawSeen(file)
  assert.equal(seen.length, 2)
  assert.ok(seen.every(s => s.outcome === 'legacy'))
})

test('IND-02 重新武装闸门失败：reconcile 如实返回 gateRestored:false，但数据库实际回落为无闸门（旧版可写）', () => {
  const { d, file } = makeV3DB('r4-vh08-g3r4-ind02-', (s, at) => {
    assert.equal(s.enqueueOutbox({ id: 'p1', text: '主人，这是重新武装失败探针的普通分享。', reason: 'life-share', at }).queued, true)
  })
  try {
    const backupDir = path.join(d, 'snap')
    const prep = prepareRollback(file, { backupDir, now: () => T0 + MIN })
    assert.equal(prep.ok, true)
    assert.equal(authorizeRollback(file).action, 'authorized')
    const cycleId = rawMeta(file, ROLLBACK_CYCLE_KEY)
    // 注入：任何写入 gate 标志的尝试都失败（模拟重武装阶段 meta 写入失败/存储故障）
    snap(file, db => db.exec(`CREATE TRIGGER ind02_block_rearm BEFORE INSERT ON meta
      WHEN NEW.key = '${ROLLBACK_GATE_KEYS.gate}' BEGIN SELECT RAISE(ABORT, 'simulated-rearm-failure'); END`))
    let mutated = false
    const rec = reconcileRollback(file, {
      now: () => {
        if (!mutated) {
          mutated = true
          snap(file, db => db.prepare("INSERT INTO meta(key,value) VALUES('outbox.dayCount','7') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run())
        }
        return T0 + 2 * MIN
      },
    })
    assert.equal(rec.ok, false)
    assert.ok(rec.issues.some(i => i.name === 'quota-continuous'))
    assert.equal(rec.gateRestored, false, '重武装失败必须如实报告')
    assert.match(String(rec.gateRestoreError), /simulated-rearm-failure/)
    assert.equal(rec.safeStop.failClosed, false)
    assert.equal(rec.safeStop.gateArmed, false)
    assert.equal(rec.cycleClosed, false)
    assert.equal(rawMeta(file, ROLLBACK_CYCLE_KEY), cycleId, '周期保留')
    // 失败后实际状态：三条触发器不存在、gate/授权键均不存在 → 旧版不再被数据库闸门约束
    const risk = riskScan(file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.present, false)
    assert.equal(gateTriggerCount(file), 0, '重武装事务回滚后不残留闸门触发器'); assert.equal(triggerCount(file), 1, '仅保留注入的阻塞触发器本身')
    snap(file, db => db.prepare("UPDATE outbox SET attempts=attempts+1 WHERE id='p1'").run())
    assert.equal(rawRow(file, 'p1').attempts, 1, '无闸门下裸 SQL 更新 outbox 成功（fail-open）')
  } finally { cleanup(d) }
})

test('IND-03 周期关闭失败：重新武装未授权闸门 fail-closed、保留周期/快照；移除故障后 reconcile 可完成', () => {
  const { d, file } = makeV3DB('r4-vh08-g3r4-ind03-', (s, at) => {
    assert.equal(s.enqueueOutbox({ id: 'p1', text: '主人，这是周期关闭失败探针的普通分享。', reason: 'life-share', at }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'r1', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：周期关闭失败时的反思。', reason: 'life-reflection', at: at + 1, basis: '["m-1","' + 'b'.repeat(64) + '"]' }).queued, true)
  })
  try {
    const backupDir = path.join(d, 'snap')
    const prep = prepareRollback(file, { backupDir, now: () => T0 + MIN })
    assert.equal(prep.ok, true)
    assert.equal(authorizeRollback(file).action, 'authorized')
    const cycleId = rawMeta(file, ROLLBACK_CYCLE_KEY)
    const snapSha = sha256File(prep.snapshot.path)
    // 旧版运行：仅普通 pending 可发（这里用裸 SQL 模拟旧版结算语义，不引入外发）
    snap(file, db => {
      db.exec('BEGIN IMMEDIATE')
      db.prepare("DELETE FROM outbox WHERE id='p1'").run()
      db.prepare("INSERT INTO outbox_seen(id,seen_at,outcome) VALUES('p1',?,'legacy')").run(T0 + 30_000)
      const put = db.prepare("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      put.run('outbox.lastSentAt', String(T0 + 30_000)); put.run('outbox.dayCount', '1')
      db.exec('COMMIT')
    })
    // 注入：删除周期键失败（仅阻止 cycle 删除，不影响 gate 键删除/重写）
    snap(file, db => db.exec(`CREATE TRIGGER ind03_block_close BEFORE DELETE ON meta
      WHEN OLD.key = '${ROLLBACK_CYCLE_KEY}' BEGIN SELECT RAISE(ABORT, 'simulated-cycle-close-failure'); END`))
    const rec = reconcileRollback(file, { now: () => T0 + 2 * MIN })
    assert.equal(rec.ok, false)
    assert.ok(rec.issues.some(i => i.name === 'cycle-close-failed'), JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, false)
    assert.equal(rec.gateRestored, true)
    assert.equal(rec.gateRestoreError, null)
    assert.equal(rec.safeStop.failClosed, true)
    assert.equal(rec.safeStop.gateArmed, true)
    assert.equal(rawMeta(file, ROLLBACK_CYCLE_KEY), cycleId, '周期保留')
    assert.equal(sha256File(prep.snapshot.path), snapSha, '快照保留')
    const risk = riskScan(file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(risk.heldReflections, 1)
    assert.equal(risk.quarantinedUnknown, 0)
    // 重新武装后的未授权闸门确实拒绝旧版写入
    assert.throws(() => snap(file, db => db.prepare("UPDATE outbox SET attempts=attempts+1 WHERE id='r1'").run()), /rollback-gate/)
    // 修复：移除阻塞触发器后重跑 reconcile 完整关闭周期
    snap(file, db => db.exec('DROP TRIGGER ind03_block_close'))
    const rec2 = reconcileRollback(file, { now: () => T0 + 3 * MIN })
    assert.equal(rec2.ok, true, JSON.stringify(rec2.issues))
    assert.equal(rec2.cycleClosed, true)
    assert.equal(rec2.gateRestored, false)
    assert.equal(rawMeta(file, ROLLBACK_CYCLE_KEY), undefined)
    const risk2 = riskScan(file)
    assert.equal(risk2.gateArmed, false)
    assert.equal(risk2.rollbackAuthorized, false)
    assert.equal(risk2.heldReflections, 1)
  } finally { cleanup(d) }
})

test('IND-04 装闸门后停写违规中止周期，但 authorize 入口无周期/校验标记约束，可直接授权', () => {
  const { d, file } = makeV3DB('r4-vh08-g3r4-ind04-', (s, at) => {
    assert.equal(s.enqueueOutbox({ id: 'p0', text: '主人，这是闸门武装后窗口注入探针的待发。', reason: 'life-share', at }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'r0', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：保持隔离的反思。', reason: 'life-reflection', at: at + 1, basis: '["m-2","' + 'c'.repeat(64) + '"]' }).queued, true)
  })
  try {
    // 与 R4-T11 同类注入：meta.gate=1 时篡改额度 → prepare 在 after-gate 检测到并中止周期，闸门保持武装未授权
    snap(file, db => {
      db.prepare('INSERT INTO meta(key,value) VALUES(?,?)').run(ROLLBACK_GATE_KEYS.gate, '0')
      db.prepare('INSERT INTO meta(key,value) VALUES(?,?)').run('outbox.dayCount', '1')
      db.exec(`CREATE TRIGGER ind04_inject AFTER UPDATE OF value ON meta WHEN NEW.key='${ROLLBACK_GATE_KEYS.gate}' AND NEW.value='1'
        BEGIN UPDATE meta SET value='9' WHERE key='outbox.dayCount'; END`)
    })
    const err = captureThrow(() => prepareRollback(file, { backupDir: path.join(d, 'snap'), now: () => T0 + MIN }))
    assert.equal(err.phase, 'stop-write')
    assert.equal(err.details.stage, 'after-gate')
    assert.equal(err.details.gateArmed, true)
    assert.equal(rawMeta(file, ROLLBACK_CYCLE_KEY), undefined, 'prepare 已中止本回退周期')
    assert.equal(riskScan(file).gateArmed, true)
    assert.equal(riskScan(file).rollbackAuthorized, false)
    // 关键：没有周期绑定、prepare 明确失败，直接调用 authorize 仍成功（不校验 rollbackCycle 或最近校验标记）
    const auth = authorizeRollback(file)
    assert.equal(auth.action, 'authorized')
    assert.equal(riskScan(file).rollbackAuthorized, true)
    // 授权后旧版写入/发送恢复；停写违规中止结果被授权入口绕过
    snap(file, db => db.prepare("UPDATE outbox SET attempts=attempts+1 WHERE id='p0'").run())
    assert.equal(rawRow(file, 'p0').attempts, 1)
    snap(file, db => db.exec('DROP TRIGGER ind04_inject'))
  } finally { cleanup(d) }
})

test('IND-05 停写窗口内仅旧版打开并覆盖 user_version：prepare 不中止，仍返回 ok:true（与报告“覆盖版本痕迹检测”不符）', () => {
  const { d, file } = makeV3DB('r4-vh08-g3r4-ind05-', (s, at) => {
    assert.equal(s.enqueueOutbox({ id: 'p0', text: '主人，这是版本痕迹窗口探针的待发。', reason: 'life-share', at }).queued, true)
  })
  try {
    let calls = 0
    const prep = prepareRollback(file, {
      backupDir: path.join(d, 'snap'),
      now: () => {
        calls += 1
        if (calls === 2) {
          // 快照之后、迁移之前：模拟旧版打开数据库只执行 PRAGMA user_version=1（旧版打开即写此值）
          snap(file, db => db.exec('PRAGMA user_version = 1'))
        }
        return T0 + MIN
      },
    })
    assert.equal(prep.ok, true, '仅版本痕迹覆盖未触发 stop-write 中止: ' + JSON.stringify(prep))
    assert.equal(prep.stopWrite.window.preSettlementStateMatched === true || prep.stopWrite.window.postSettlementStateMatched === true, true)
    assert.equal(prep.stopWrite.window.postSettlementStateMatched, true)
    assert.equal(prep.stopWrite.window.postGateStateMatched, true)
    assert.equal(prep.migration.stats.reopenedByOldCode, true, '旧版打开痕迹在迁移告警/统计中可见')
    assert.ok(prep.migration.warns.some(w => String(w).includes('旧版代码打开过')))
    assert.equal(riskScan(file).gateArmed, true)
    assert.equal(riskScan(file).rollbackAuthorized, false)
    assert.equal(rawMeta(file, ROLLBACK_CYCLE_KEY), prep.cycle.id, '周期未被中止')
  } finally { cleanup(d) }
})

test('IND-06 快照归档无保留上限/清理：每周期新增一个完整快照归档文件，失败周期也累积，且不复用旧快照', () => {
  const d = tmpDir('r4-vh08-g3r4-ind06-')
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const backupDir = path.join(d, 'snap')
    const cycles = 8
    let previousSha = null
    const seenHashes = new Set()
    for (let i = 1; i <= cycles; i++) {
      const s = openQqDurableStore({ dir: d, now: () => T0 + i * 10 * MIN })
      assert.equal(s.enqueueOutbox({ id: 'p' + i, text: '主人，这是第' + i + '个周期的普通分享。', reason: 'life-share', at: T0 + i * 10 * MIN }).queued, true)
      s.close()
      const prep = prepareRollback(file, { backupDir, now: () => T0 + i * 10 * MIN + 1000 })
      assert.equal(prep.ok, true, JSON.stringify(prep))
      assert.equal(prep.snapshot.reused, false, '新周期不得复用旧快照')
      assert.equal(prep.snapshot.sha256, sha256File(prep.snapshot.path))
      assert.notEqual(prep.snapshot.sha256, previousSha)
      assert.ok(!seenHashes.has(prep.snapshot.sha256))
      seenHashes.add(prep.snapshot.sha256)
      previousSha = prep.snapshot.sha256
      assert.deepEqual(rawIds(prep.snapshot.path), Array.from({ length: i }, (_, k) => 'p' + (k + 1)))
      const files = snapshotFiles(backupDir)
      assert.equal(files.length, i, `第 ${i} 周期后快照目录应累积 ${i} 个完整快照文件，实际 ${files.length}: ${files.join(',')}`)
      assert.equal(authorizeRollback(file).action, 'authorized')
      const rec = reconcileRollback(file, { now: () => T0 + i * 10 * MIN + 2000 })
      assert.equal(rec.ok, true, JSON.stringify(rec.issues))
      assert.equal(rec.cycleClosed, true)
    }
    assert.equal(snapshotFiles(backupDir).length, cycles)
    // 失败的中止周期同样多留一份归档 + 一份规范位置快照（不清理）
    const beforeAbort = snapshotFiles(backupDir).length
    snap(file, db => db.exec(`CREATE TRIGGER ind06_inject AFTER INSERT ON meta WHEN NEW.key='${ROLLBACK_CYCLE_KEY}'
      BEGIN INSERT INTO outbox(id,text,reason,created_at,state,basis,dispatched_at) VALUES('aborted-window','主人，这是周期绑定注入的窗口写入。','life-share',${T0 + 200 * MIN},'pending','',0); END`))
    const aborted = captureThrow(() => prepareRollback(file, { backupDir, now: () => T0 + 20 * MIN }))
    assert.equal(aborted.phase, 'stop-write')
    assert.equal(aborted.details.stage, 'before-snapshot')
    assert.equal(rawMeta(file, ROLLBACK_CYCLE_KEY), undefined)
    const afterAbort = snapshotFiles(backupDir)
    assert.equal(afterAbort.length, beforeAbort + 1, '中止周期归档旧件并保留新快照（净增一个完整文件）: ' + afterAbort.join(','))
    snap(file, db => db.exec('DROP TRIGGER ind06_inject'))
    const recovered = prepareRollback(file, { backupDir, now: () => T0 + 21 * MIN })
    assert.equal(recovered.ok, true)
    assert.equal(recovered.snapshot.reused, false)
    assert.ok(rawIds(recovered.snapshot.path).includes('aborted-window'))
    const all = snapshotFiles(backupDir)
    assert.ok(all.length >= cycles + 2)
    assert.deepEqual(all.filter(n => n.includes('.tmp-')), [])
    assert.ok(all.some(n => n.includes('.stale-cycle-')), '归档命名带旧周期标识且无清理上限')
  } finally { cleanup(d) }
})

test('IND-07 两轮真实旧版 C08 桥完整回退：多周期快照归档、held/unknown/seen/额度/日志连续、迟到回执拒绝且不复活', async t => {
  const lab = await createLab(t, { rootPrefix: 'r4-vh08-g3r4-ind07-' })
  const m1 = lab.addMemory('阳台的薄荷今天长出新叶，小满想告诉主人这个小发现。', 21)
  const m2 = lab.addMemory('傍晚散步时看见很圆的月亮，小满想记住这一刻。', 22)
  const b = await lab.openBridge('v3')
  const file = b.file
  const T = {
    pInFlight: '主人，这是周期一已发起但无回执的普通分享。',
    p1: '主人，这是周期一等待旧版发送的普通分享。',
    p3: '主人，这是周期二等待旧版发送的普通分享。',
    p4: '主人，这是周期二已发起但无回执的普通分享。',
  }
  assert.equal(b.bridge.queueProactive(T.pInFlight, { dedupeKey: 'ind07-pinflight' }).queued, true)
  assert.equal(b.bridge.queueProactive(T.p1, { dedupeKey: 'ind07-p1' }).queued, true)
  const rText1 = REFL_PREFIX + m1.text
  assert.equal(b.bridge.queueProactive(rText1, { reason: 'life-reflection', basis: basisOf(m1) }).queued, true)
  b.close()
  const allRows1 = rawRows(file)
  const idP1 = allRows1.find(r => r.text === T.p1).id
  const idPInFlight = allRows1.find(r => r.text === T.pInFlight).id
  const idR1 = allRows1.find(r => r.text === rText1).id
  // 将 pInFlight 变成已发起在途普通分享（dispatched_at>0, lease 未过期）
  const row = { id: idPInFlight }
  assert.ok(row.id)
  snap(file, db => db.prepare("UPDATE outbox SET state='sending', attempts=1, last_attempt_at=?, lease_until=?, dispatched_at=? WHERE id=?").run(lab.t - 1000, lab.t + 10 * MIN, lab.t - 1000, row.id))
  // 既有日志
  snap(file, db => {
    db.exec('BEGIN IMMEDIATE')
    db.prepare('INSERT INTO owner_journal(turn_key, at, message_id, user_hash, redacted, categories, user_text, assistant_text, created_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run('ind07-owner', T0, 'm-1', 'h-1', 0, '[]', '回退前主人私聊', '回退前小满回应', T0)
    db.prepare('INSERT INTO group_journal(group_id, at, redacted, categories, user_text, assistant_text, created_at) VALUES(?,?,?,?,?,?,?)')
      .run('12345', T0, 0, '[]', '回退前群聊', '回退前小满群回应', T0)
    db.exec('COMMIT')
  })
  const backupDir = path.join(lab.root, 'rollback-snapshots')
  const snapPath = path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')

  // ---- 周期一 ----
  const prep1 = prepareRollback(file, { backupDir, now: () => lab.t + MIN })
  assert.equal(prep1.ok, true, JSON.stringify(prep1))
  assert.equal(prep1.snapshot.reused, false)
  const cycle1 = prep1.cycle.id
  const snap1Sha = prep1.snapshot.sha256
  assert.equal(prep1.settlement.quarantinedUnknown, 1)
  assert.equal(prep1.risk.heldReflections, 1)
  assert.equal(prep1.risk.quarantinedUnknown, 1)
  assert.equal(prep1.risk.inflightDispatched, 0)
  assert.equal(rawRow(snapPath, row.id).state, 'sending', '周期一快照保留迁移前在途状态')
  assert.ok(rawRow(snapPath, row.id).text.length > 0)
  assert.equal(authorizeRollback(file).action, 'authorized')
  const c1 = await lab.openBridge('c08')
  const f1 = await c1.bridge.flushProactive()
  assert.equal(f1.sent, 1, JSON.stringify(f1))
  assert.deepEqual(c1.sent, [T.p1], '旧版只发送普通 pending，看不到 held/unknown')
  c1.close()
  lab.advance(2 * MIN)
  const rec1 = reconcileRollback(file, { now: () => lab.t })
  assert.equal(rec1.ok, true, JSON.stringify(rec1.issues))
  assert.equal(rec1.cycleClosed, true)
  assert.equal(rec1.oldCodeDetected, true)
  assert.equal(rec1.checks.heldPreserved, true)
  assert.equal(rec1.checks.unknownPreserved, true)
  assert.equal(rec1.checks.seenPreserved, true)
  assert.equal(rec1.checks.quotaContinuous, true)
  assert.equal(rec1.checks.journalsContinuous, true)
  assert.equal(rawSeen(file).length, 1)
  assert.equal(rawSeen(file)[0].id, idP1)
  assert.equal(rawSeen(file)[0].outcome, 'legacy')
  assert.equal(rawMeta(file, 'outbox.dayCount'), '1')
  assert.equal(snap(file, db => db.prepare('SELECT COUNT(*) AS n FROM owner_journal').get().n), 1)
  assert.equal(snap(file, db => db.prepare('SELECT COUNT(*) AS n FROM group_journal').get().n), 1)
  assert.deepEqual(rawIds(file).sort(), [idPInFlight, idR1].sort(), '周期一后剩 unknown + held（p1 已结算出队）')

  // ---- 周期二（v3 继续新增数据后第二次回退） ----
  lab.advance(10 * MIN)
  const s2 = openQqDurableStore({ dir: path.dirname(file), file: path.basename(file), now: () => lab.t })
  assert.equal(s2.enqueueOutbox({ id: 'ind07-p3', text: T.p3, reason: 'life-share', at: lab.t }).queued, true)
  assert.equal(s2.enqueueOutbox({ id: 'ind07-p4', text: T.p4, reason: 'life-share', at: lab.t + 1 }).queued, true)
  const rText2 = REFL_PREFIX + m2.text
  assert.equal(s2.enqueueOutbox({ id: 'ind07-r2', text: rText2, reason: 'life-reflection', at: lab.t + 2, basis: basisOf(m2) }).queued, true)
  s2.close()
  snap(file, db => db.prepare("UPDATE outbox SET state='sending', attempts=1, last_attempt_at=?, lease_until=?, dispatched_at=? WHERE id='ind07-p4'").run(lab.t - 1000, lab.t + 10 * MIN, lab.t - 1000))
  const prep2 = prepareRollback(file, { backupDir, now: () => lab.t + MIN })
  assert.equal(prep2.ok, true, JSON.stringify(prep2))
  assert.equal(prep2.snapshot.reused, false, '周期二必须新拍当前状态')
  assert.notEqual(prep2.cycle.id, cycle1)
  const snap2Sha = prep2.snapshot.sha256
  assert.equal(prep2.settlement.quarantinedUnknown, 1)
  assert.equal(prep2.risk.heldReflections, 2)
  assert.equal(prep2.risk.quarantinedUnknown, 2)
  const ids2 = rawIds(prep2.snapshot.path)
  assert.deepEqual(ids2.slice().sort(), ['ind07-p4', 'ind07-p3', 'ind07-r2', idPInFlight, idR1].sort(), '周期二快照包含当前全部未结算/未出队行')
  const archived1 = snapshotFiles(backupDir).find(n => n.includes(cycle1))
  assert.ok(archived1, '周期一快照已按旧周期标识归档')
  assert.equal(sha256File(path.join(backupDir, archived1)), snap1Sha, '归档哈希不变')
  assert.equal(authorizeRollback(file).action, 'authorized')
  const c2 = await lab.openBridge('c08')
  const f2 = await c2.bridge.flushProactive()
  assert.equal(f2.sent, 1, JSON.stringify(f2))
  assert.deepEqual(c2.sent, [T.p3], '周期二旧版只发送新普通 pending；不重发 unknown、不发 held')
  c2.close()
  lab.advance(2 * MIN)
  const rec2 = reconcileRollback(file, { now: () => lab.t })
  assert.equal(rec2.ok, true, JSON.stringify(rec2.issues))
  assert.equal(rec2.cycleClosed, true)
  assert.equal(rec2.oldCodeDetected, true)
  assert.equal(rec2.checks.heldPreserved, true)
  assert.equal(rec2.checks.unknownPreserved, true)
  assert.equal(rec2.checks.seenPreserved, true)
  assert.equal(rec2.checks.quotaContinuous, true)
  assert.equal(rec2.checks.noSilentOutboxLoss, true)
  assert.equal(rec2.checks.journalsContinuous, true)
  assert.equal(rawSeen(file).length, 2)
  assert.equal(rawMeta(file, 'outbox.dayCount'), '2')
  assert.ok(rec2.before.unknownIds.includes('ind07-p4') && rec2.after.unknownIds.includes('ind07-p4'))
  assert.equal(snapshotFiles(backupDir).length, 2, '两次周期共保留归档旧快照+当前规范快照')
  const unknowns = rawRows(file).filter(r => r.state === 'failed' && r.error === 'outcome-unknown')
  assert.equal(unknowns.length, 2)
  assert.ok(unknowns.every(r => r.text === ''))
  const heldRows = rawRows(file).filter(r => r.state === 'held')
  assert.equal(heldRows.length, 2)
  assert.ok(heldRows.some(r => r.text === rText1))
  assert.ok(heldRows.some(r => r.text === rText2))

  // ---- 迟到回执/重复入队：不再改写已隔离 unknown，不复活已发/已删内容 ----
  const beforeLate = JSON.stringify({ rows: rawRows(file), seen: rawSeen(file), quota: [rawMeta(file, 'outbox.day'), rawMeta(file, 'outbox.dayCount'), rawMeta(file, 'outbox.lastSentAt'), rawMeta(file, 'outbox.lastAttemptAt')] })
  const s3 = openQqDurableStore({ dir: path.dirname(file), file: path.basename(file), now: () => lab.t + 1000 })
  assert.equal(s3.completeOutbox(row.id, { at: lab.t + 1000, outcome: 'sent' }), false, 'unknown 行拒绝迟到 completed')
  assert.equal(s3.failOutbox(row.id, { at: lab.t + 1000, uncertain: true }), false, 'unknown 行拒绝迟到 uncertain')
  assert.equal(s3.completeOutbox('ind07-p4', { at: lab.t + 1000 }), false)
  assert.equal(s3.completeOutbox(idP1, { at: lab.t + 1000 }), false, '已发送行再次结算拒绝')
  assert.equal(s3.markOutboxDispatched(row.id, { at: lab.t + 1000 }), false)
  assert.equal(s3.enqueueOutbox({ id: idP1, text: '被删除内容不应复活', reason: 'life-share', at: lab.t + 1000 }).duplicate, true)
  const dupHeld = s3.enqueueOutbox({ id: idR1, text: rText1, reason: 'life-reflection', at: lab.t + 1000, basis: basisOf(m1) })
  assert.equal(dupHeld.duplicate, true, '同 id held 反思不得重复入队')
  s3.close()
  const afterLate = JSON.stringify({ rows: rawRows(file), seen: rawSeen(file), quota: [rawMeta(file, 'outbox.day'), rawMeta(file, 'outbox.dayCount'), rawMeta(file, 'outbox.lastSentAt'), rawMeta(file, 'outbox.lastAttemptAt')] })
  assert.equal(afterLate, beforeLate, '迟到回执/重复入队不改变 outbox/seen/额度')
  const riskEnd = riskScan(file)
  assert.equal(riskEnd.heldReflections, 2)
  assert.equal(riskEnd.quarantinedUnknown, 2)
  assert.equal(riskEnd.gateArmed, false)
})

test('IND-08 中断恢复：快照后已迁移+结算但未装闸门（精确中间态）重跑 prepare 复用原快照并成功武装授权', () => {
  const { d, file } = makeV3DB('r4-vh08-g3r4-ind08-', (s, at) => {
    assert.equal(s.enqueueOutbox({ id: 'p1', text: '主人，这是中间态恢复探针的普通分享。', reason: 'life-share', at }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'inflight', text: '主人，这是中间态已发起未结算的在途分享。', reason: 'life-share', at: at + 1 }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'r1', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：中间态反思。', reason: 'life-reflection', at: at + 2, basis: '["m-3","' + 'd'.repeat(64) + '"]' }).queued, true)
  })
  try {
    snap(file, db => db.prepare("UPDATE outbox SET state='sending', attempts=1, last_attempt_at=?, lease_until=?, dispatched_at=? WHERE id='inflight'").run(T0 - 1000, T0 + 10 * MIN, T0 - 1000))
    const backupDir = path.join(d, 'snap')
    const snapPath = path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')
    const snapRes = snapshotDatabase(file, snapPath)
    assert.equal(snapRes.reused, false)
    const cycleId = rawMeta(file, ROLLBACK_CYCLE_KEY)
    assert.equal(rawMeta(snapPath, ROLLBACK_CYCLE_KEY), cycleId)
    // 模拟 prepare 在快照之后已完成 v3 迁移与在途结算、但在 armRollbackGate 之前崩溃
    const mig = migrateDatabase(file, { now: () => T0 + 1000 })
    assert.equal(mig.ok, true)
    const settle = settleInflightDatabase(file, { now: () => T0 + 2000 })
    assert.equal(settle.settlement.quarantinedUnknown, 1)
    assert.equal(riskScan(file).gateArmed, false)
    assert.equal(triggerCount(file), 0)
    // 重跑 prepare：同周期复用原快照、无需再迁移/结算变更、成功武装闸门
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 3000 })
    assert.equal(prep.ok, true, JSON.stringify(prep))
    assert.equal(prep.snapshot.reused, true)
    assert.equal(prep.snapshot.sha256, snapRes.sha256)
    assert.equal(prep.cycle.id, cycleId)
    assert.equal(prep.settlement.quarantinedUnknown, 0, '结算已幂等完成')
    assert.equal(prep.risk.gateArmed, true)
    assert.equal(prep.risk.rollbackAuthorized, false)
    assert.equal(prep.risk.heldReflections, 1)
    assert.equal(prep.risk.quarantinedUnknown, 1)
    assert.equal(authorizeRollback(file).action, 'authorized')
    const rec = reconcileRollback(file, { now: () => T0 + 4000 })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.checks.heldPreserved, true)
    assert.equal(rec.checks.unknownPreserved, true)
    assert.equal(rec.cycleClosed, true)
  } finally { cleanup(d) }
})

test('IND-09 旧进程边界（真实 C08 桥）：空闲旧桥保持打开时 checkWriteStop/prepare 仍通过；武装未授权时旧桥写入被拒，授权后同一旧桥可发', async t => {
  const lab = await createLab(t, { rootPrefix: 'r4-vh08-g3r4-ind09-' })
  const m1 = lab.addMemory('窗台上的玻璃杯映着晨光，小满想记下这个安静的早上。', 31)
  const b = await lab.openBridge('v3')
  const file = b.file
  const pText = '主人，这是空闲旧进程边界探针的普通分享。'
  assert.equal(b.bridge.queueProactive(pText, { dedupeKey: 'ind09-pending' }).queued, true)
  assert.equal(b.bridge.queueProactive(REFL_PREFIX + m1.text, { reason: 'life-reflection', basis: basisOf(m1) }).queued, true)
  b.close()
  // 旧版 C08 桥在 prepare 之前打开并保持空闲（真实生产桥连接一直开着）
  const old = await lab.openBridge('c08')
  const stop = checkWriteStop(file)
  assert.equal(stop.ok, true)
  assert.equal(stop.provesProcessesStopped, false)
  const prep = prepareRollback(file, { backupDir: path.join(lab.root, 'snap'), now: () => lab.t + MIN })
  assert.equal(prep.ok, true, '空闲旧桥存在时 prepare 仍返回 ok（不证明旧进程已停止）: ' + JSON.stringify(prep))
  assert.equal(prep.stopWrite.provesProcessesStopped, false)
  assert.equal(prep.stopWrite.lockCheck.provesProcessesStopped, false)
  // 闸门武装未授权：保持打开的旧桥入队/发送被 SQLite 拒绝
  assert.throws(() => old.bridge.queueProactive('主人，这是旧桥在未授权闸门期间的入队尝试。', { dedupeKey: 'ind09-blocked' }), /rollback-gate/)
  let flushErr = null
  try { await old.bridge.flushProactive() } catch (error) { flushErr = error }
  assert.ok(flushErr && /rollback-gate/.test(String(flushErr.message || flushErr)), '未授权时旧桥 flush 应被闸门拒绝: ' + String(flushErr))
  assert.equal(old.sent.length, 0, '未授权期间旧桥零外发')
  assert.equal(rawRow(file, rawRows(file).find(r => r.text === pText).id).state, 'pending')
  // 授权后同一旧桥实例（从未重启）立即可以领取发送
  assert.equal(authorizeRollback(file).action, 'authorized')
  old.advance(6 * MIN)
  const fl = await old.bridge.flushProactive()
  assert.equal(fl.sent, 1, JSON.stringify(fl))
  assert.deepEqual(old.sent, [pText])
  old.close()
  // 旧版只发普通 pending，held 反思保留
  assert.equal(rawRows(file).filter(r => r.state === 'held').length, 1)
  assert.equal(riskScan(file).heldReflections, 1)
  const rec = reconcileRollback(file, { now: () => lab.t + 2 * MIN })
  assert.equal(rec.ok, true, JSON.stringify(rec.issues))
  assert.equal(rec.cycleClosed, true)
})
