// R4-VH08-G3-R6 独立验收探针（针对 PR #90 固定 head 8c88a3fa 的 N1 阻断修复）
// 独立于候选新增 R6 探针；真实隔离 SQLite（WAL）、真实事务失败注入、真实子进程 SIGKILL、
// 真实固定旧版 C08 桥；仅替换消息通道与时钟，不联网、不外发、不触碰生产数据。
//
// 覆盖：旧 prepare 资格失效；无保护窗口后的授权拒绝；事务原子性；异常退出；
//      重复调用；窗口内写入后的重新校验；重新校验完成后的合法授权。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { openQqDurableStore } from '../../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'
import { createLab, resolveC08Dir } from './r4-h08-g3-r3-rollback/legacy-harness.mjs'
import {
  ROLLBACK_GATE_KEYS, ROLLBACK_GATE_TRIGGERS, ROLLBACK_CYCLE_KEY, ROLLBACK_PREPARED_KEY,
  ROLLBACK_SNAPSHOT_KEY, ROLLBACK_UNPROTECTED_KEY,
  prepareRollback, authorizeRollback, reconcileRollback, releaseRollbackGate, riskScan,
} from '../../scripts/rollback-prepare.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const MIN = 60_000
const here = path.dirname(fileURLToPath(import.meta.url))
const workerPath = path.join(here, 'r4-vh08-g3-r6-independent-worker.mjs')
const c08Dir = resolveC08Dir()

const tmpDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
const raw = (file, fn, options = {}) => { const db = new DatabaseSync(file, options); try { return fn(db) } finally { db.close() } }
const meta = (file, key) => raw(file, db => db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)
const putMeta = (file, key, value) => raw(file, db => { db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value)) })
const gateTriggerCount = file => Number(raw(file, db => db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'outbox_rollback_gate_%'").get().n))
const sha256File = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const row = (file, id) => raw(file, db => db.prepare('SELECT * FROM outbox WHERE id = ?').get(id))
const outboxCount = file => Number(raw(file, db => db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n))
const rawInsertOutbox = (file, id = 'ind6-legacy-write') => raw(file, db => db.exec(
  `INSERT INTO outbox(id,text,reason,created_at,state) VALUES('${id}','主人，这是旧版试图写入的一行。','life-share',1,'pending')`))
const rawUpdateOutbox = file => raw(file, db => db.prepare("UPDATE outbox SET state = 'sending' WHERE id = 'p1'").run())
const rawDeleteOutbox = file => raw(file, db => db.prepare("DELETE FROM outbox WHERE id = 'p1'").run())

function captureThrow(fn) {
  try { fn() } catch (error) { return error }
  assert.fail('expected function to throw')
}

function seedV3(d, { at = T0 } = {}) {
  const file = path.join(d, 'qq-bridge.sqlite')
  const backupDir = path.join(d, 'snap')
  const store = openQqDurableStore({ dir: d, now: () => at })
  assert.equal(store.enqueueOutbox({ id: 'p1', text: '主人，这是一条等待回退后由旧版发出的普通分享。', reason: 'life-share', at }).queued, true)
  store.close()
  return { file, backupDir }
}

function preparedFixture(d, { authorize = false } = {}) {
  const { file, backupDir } = seedV3(d)
  const prep = prepareRollback(file, { backupDir, now: () => T0 + MIN })
  assert.equal(prep.ok, true, JSON.stringify(prep))
  if (authorize === true) assert.equal(authorizeRollback(file).action, 'authorized')
  return {
    file, backupDir, snapshot: prep.snapshot, cycle: prep.cycle.id,
    markerRaw: meta(file, ROLLBACK_PREPARED_KEY), snapshotBindingRaw: meta(file, ROLLBACK_SNAPSHOT_KEY),
  }
}

function unprotectedWindowFixture(d, options = {}) {
  const ctx = preparedFixture(d, options)
  assert.ok(ctx.markerRaw, 'prepare 后应存在校验标记')
  assert.ok(ctx.snapshotBindingRaw, 'prepare 后应存在快照绑定')
  assert.equal(releaseRollbackGate(ctx.file).ok, true)
  const rec = reconcileRollback(ctx.file, { now: () => T0 + 2 * MIN })
  assert.equal(rec.ok, false)
  assert.equal(rec.action, 'unprotected-window')
  assert.equal(rec.cycleClosed, false)
  return { ...ctx, rec }
}

function assertProtectedWindowState(ctx, label) {
  const risk = riskScan(ctx.file)
  assert.equal(risk.gateArmed, true, label + ': 闸门武装')
  assert.equal(risk.rollbackAuthorized, false, label + ': 未授权')
  assert.equal(risk.gateTriggers.present, true, label + ': 三条触发器存在')
  assert.equal(risk.gateTriggers.valid, true, label + ': 触发器有效')
  assert.equal(gateTriggerCount(ctx.file), 3, label + ': 触发器数量为 3')
  assert.equal(risk.unprotectedWindow, true, label + ': 无闸门窗口标记保留')
  assert.equal(risk.rollbackCycle, ctx.cycle, label + ': 活动周期保留')
  assert.equal(risk.rollbackPrepared, null, label + ': 旧 prepare 校验资格已失效')
  assert.equal(meta(ctx.file, ROLLBACK_PREPARED_KEY), undefined, label + ': 校验标记键已清除')
  assert.equal(meta(ctx.file, ROLLBACK_SNAPSHOT_KEY), undefined, label + ': 快照绑定键已清除')
  assert.throws(() => rawInsertOutbox(ctx.file), /rollback-gate/, label + ': 旧版 INSERT 被闸门拒绝')
  assert.throws(() => rawUpdateOutbox(ctx.file), /rollback-gate/, label + ': 旧版 UPDATE 被闸门拒绝')
  assert.throws(() => rawDeleteOutbox(ctx.file), /rollback-gate/, label + ': 旧版 DELETE 被闸门拒绝')
  assert.equal(sha256File(ctx.snapshot.path), ctx.snapshot.sha256, label + ': 原快照未被改动')
}

function assertAuthorizeRefused(file, expectedBlockers, label) {
  const err = captureThrow(() => authorizeRollback(file))
  assert.equal(err?.phase, 'authorize', label + ': phase=authorize')
  for (const blocker of expectedBlockers) {
    assert.ok((err.details?.blockers || []).includes(blocker), label + ': 缺少拒绝码 ' + blocker + '；实际 ' + JSON.stringify(err.details?.blockers))
  }
  return err
}

function startPausedChild(file, { action, stage = '', pauseNowCall = 0, backupDir = '' }) {
  const childEnv = {
    ...process.env, IND6_ACTION: action, IND6_DB: file, IND6_BACKUP: backupDir,
    IND6_PAUSE_STAGE: stage, IND6_PAUSE_NOW_CALL: String(pauseNowCall),
  }
  delete childEnv.NODE_TEST_CONTEXT
  const child = spawn(process.execPath, [workerPath], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  const state = { out: '', errOut: '', paused: false, exitCode: null, signal: null }
  child.stdout.on('data', chunk => { state.out += chunk; if (state.out.includes('IND6_PAUSED ')) state.paused = true })
  child.stderr.on('data', chunk => { state.errOut += chunk })
  const exited = new Promise(resolve => child.on('close', (code, signal) => { state.exitCode = code; state.signal = signal; resolve() }))
  return {
    get out() { return state.out },
    get errOut() { return state.errOut },
    get paused() { return state.paused },
    get exitCode() { return state.exitCode },
    get signal() { return state.signal },
    waitPaused: async label => {
      for (let i = 0; i < 600 && !state.paused; i++) await new Promise(resolve => setTimeout(resolve, 20))
      assert.equal(state.paused, true, label + ': 子进程未暂停: ' + state.out + state.errOut)
      assert.ok(state.out.includes('IND6_PAUSED ' + label), label + ': 暂停阶段不符: ' + state.out)
    },
    kill: async () => { child.kill('SIGKILL'); await exited; return { exitCode: state.exitCode, signal: state.signal } },
  }
}

test('IND-R6-01 旧 prepare 资格失效：窗口登记同事务清除标记/绑定；重复 authorize/reconcile 拒绝；即使旧标记被篡改保留也被硬阻断；重新校验后可合法授权', () => {
  const d = tmpDir('ind6-r6-01-')
  try {
    const ctx = unprotectedWindowFixture(d)
    assert.equal(ctx.rec.unprotectedWindow.persistedFlag, true)
    assert.equal(ctx.rec.unprotectedWindow.preparedInvalidated, true)
    assert.equal(ctx.rec.unprotectedWindow.gateReArmed, true)
    assert.equal(ctx.rec.safeStop.failClosed, true)
    assert.equal(ctx.rec.safeStop.requiresFreshPrepare, true)
    assert.equal(ctx.rec.safeStop.requiresManualStop, false)
    assertProtectedWindowState(ctx, '窗口登记后')

    // 重复 authorize：始终拒绝且不改变未授权/受保护状态
    for (let i = 1; i <= 4; i++) {
      assertAuthorizeRefused(ctx.file, ['unprotected-window', 'prepare-verification-missing', 'snapshot-binding-missing'], 'authorize 第 ' + i + ' 次')
      assertProtectedWindowState(ctx, 'authorize 第 ' + i + ' 次拒绝后')
    }

    // 重复 reconcile：不关闭周期、不清标记、不放松保护
    for (let i = 1; i <= 2; i++) {
      const again = reconcileRollback(ctx.file, { now: () => T0 + (2 + i) * MIN })
      assert.equal(again.ok, false, '重复 reconcile 第 ' + i + ' 次应拒绝关闭')
      assert.ok(again.issues.some(issue => issue.name === 'unprotected-window-detected'))
      assert.equal(again.cycleClosed, false)
      assert.equal(again.safeStop.requiresFreshPrepare, true)
      assertProtectedWindowState(ctx, '重复 reconcile 第 ' + i + ' 次后')
    }

    // 即使把旧 prepare 标记与快照绑定重新篡改写入（模拟遗留/手工恢复），unprotected-window 仍为硬阻断
    putMeta(ctx.file, ROLLBACK_PREPARED_KEY, ctx.markerRaw)
    putMeta(ctx.file, ROLLBACK_SNAPSHOT_KEY, ctx.snapshotBindingRaw)
    const tampered = riskScan(ctx.file)
    assert.equal(tampered.unprotectedWindow, true)
    assert.equal(tampered.rollbackAuthorized, false)
    assert.equal(tampered.rollbackPrepared?.cycle, ctx.cycle)
    assert.equal(tampered.rollbackPrepared?.snapshotBound, true)
    assertAuthorizeRefused(ctx.file, ['unprotected-window'], '篡改保留旧标记后 authorize')
    assert.equal(riskScan(ctx.file).rollbackAuthorized, false)
    assert.throws(() => rawInsertOutbox(ctx.file), /rollback-gate/)

    // 完整重新 prepare：不是 noop，清除窗口标记并写入新校验标记，但仍为武装未授权
    const prep2 = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 5 * MIN })
    assert.equal(prep2.ok, true, JSON.stringify(prep2))
    assert.equal(prep2.action, 'prepared')
    assert.notEqual(prep2.action, 'noop-already-authorized')
    assert.equal(prep2.snapshot.reused, true)
    assert.equal(prep2.snapshot.sha256, ctx.snapshot.sha256)
    let risk = riskScan(ctx.file)
    assert.equal(risk.unprotectedWindow, false, '完整重新校验成功后才清除窗口标记')
    assert.equal(risk.rollbackAuthorized, false, '重新校验后仍需显式授权')
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(risk.rollbackCycle, ctx.cycle)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle)
    assert.equal(risk.rollbackPrepared?.snapshotBound, true)
    assert.throws(() => rawInsertOutbox(ctx.file), /rollback-gate/, '未重新授权前旧版仍被拒绝')

    // 重复 prepare：保持未授权与标记有效；随后合法授权幂等，旧授权态 noop 语义恢复
    const prep3 = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 6 * MIN })
    assert.equal(prep3.ok, true, JSON.stringify(prep3))
    assert.equal(prep3.action, 'prepared')
    assert.equal(prep3.snapshot.reused, true)
    risk = riskScan(ctx.file)
    assert.equal(risk.unprotectedWindow, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle)

    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    assert.equal(authorizeRollback(ctx.file).action, 'already-authorized')
    const noop = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 7 * MIN })
    assert.equal(noop.action, 'noop-already-authorized')
    assert.equal(noop.alreadyAuthorized, true)
    risk = riskScan(ctx.file)
    assert.equal(risk.rollbackAuthorized, true)
    assert.equal(risk.unprotectedWindow, false)

    // 合法授权后旧版写入恢复（仅普通 pending 行），核对可正常关闭周期且不丢数据
    rawInsertOutbox(ctx.file, 'ind6-after-legal-auth')
    assert.equal(row(ctx.file, 'ind6-after-legal-auth').state, 'pending')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 8 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
    risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.rollbackCycle, null)
    assert.equal(risk.unprotectedWindow, false)
    assert.equal(outboxCount(ctx.file), 2, '原有待发行与合法授权后写入行均保留')
  } finally { cleanup(d) }
})

test('IND-R6-02 事务原子性：窗口登记失效事务失败整体回滚；冲突闸门失败回滚；遗留已授权收紧失败如实报告；重新 prepare 武装失败保留窗口标记', () => {
  // A. 窗口登记事务内删除旧校验标记失败：窗口标记不得残留、旧标记/绑定完整、闸门仍按进入前状态
  const d1 = tmpDir('ind6-r6-02a-')
  try {
    const ctx = preparedFixture(d1)
    assert.equal(releaseRollbackGate(ctx.file).ok, true)
    raw(ctx.file, db => db.exec(`CREATE TRIGGER ind6_block_delete BEFORE DELETE ON meta
      WHEN OLD.key = '${ROLLBACK_PREPARED_KEY}' BEGIN SELECT RAISE(ABORT, 'ind6-invalidate-fail'); END`))
    const err = captureThrow(() => reconcileRollback(ctx.file, { now: () => T0 + 2 * MIN }))
    assert.equal(err?.phase, 'reconcile')
    assert.match(String(err.message), /ind6-invalidate-fail/)
    assert.equal(err.details.failClosed, false)
    assert.equal(err.details.requiresManualStop, true)
    assert.equal(err.details.gateRestored, false)
    let risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, false, '失败事务未留下半套闸门')
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.unprotectedWindow, false, '窗口标记随事务回滚')
    assert.equal(risk.rollbackCycle, ctx.cycle)
    assert.equal(meta(ctx.file, ROLLBACK_PREPARED_KEY), ctx.markerRaw, '旧校验标记原样保留')
    assert.equal(meta(ctx.file, ROLLBACK_SNAPSHOT_KEY), ctx.snapshotBindingRaw, '旧快照绑定原样保留')
    assert.equal(sha256File(ctx.snapshot.path), ctx.snapshot.sha256)
    raw(ctx.file, db => db.exec('DROP TRIGGER ind6_block_delete'))
    const win = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(win.action, 'unprotected-window')
    assertProtectedWindowState(ctx, '故障移除后窗口登记')
  } finally { cleanup(d1) }

  // B. 窗口登记事务在清除旧标记并安装闸门 DDL 后写闸门标志失败：DDL、删除与窗口标记一并回滚
  const d2 = tmpDir('ind6-r6-02b-')
  try {
    const ctx = preparedFixture(d2)
    assert.equal(releaseRollbackGate(ctx.file).ok, true)
    raw(ctx.file, db => db.exec(`CREATE TRIGGER ind6_block_gate_meta BEFORE INSERT ON meta
      WHEN NEW.key = '${ROLLBACK_GATE_KEYS.gate}' BEGIN SELECT RAISE(ABORT, 'ind6-gate-meta-fail'); END`))
    const err = captureThrow(() => reconcileRollback(ctx.file, { now: () => T0 + 2 * MIN }))
    assert.equal(err?.phase, 'reconcile')
    assert.match(String(err.message), /ind6-gate-meta-fail/)
    assert.equal(err.details.failClosed, false)
    assert.equal(err.details.requiresManualStop, true)
    assert.equal(err.details.gateRestored, false)
    const risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.unprotectedWindow, false, '窗口标记不应部分提交')
    assert.equal(risk.rollbackCycle, ctx.cycle)
    assert.equal(meta(ctx.file, ROLLBACK_PREPARED_KEY), ctx.markerRaw, '删除标记应随事务回滚恢复')
    assert.equal(meta(ctx.file, ROLLBACK_SNAPSHOT_KEY), ctx.snapshotBindingRaw, '删除绑定应随事务回滚恢复')
    assert.equal(gateTriggerCount(ctx.file), 0, '事务内创建的三条闸门触发器应随回滚全部撤销')
    raw(ctx.file, db => db.exec('DROP TRIGGER ind6_block_gate_meta'))
    const win = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(win.action, 'unprotected-window')
    assertProtectedWindowState(ctx, '故障移除后窗口登记')
  } finally { cleanup(d2) }

  // C. 遗留“已授权 + 窗口标记”状态：prepare 收紧事务失败时整体回滚并如实声明 failClosed=false
  const d3 = tmpDir('ind6-r6-02c-')
  try {
    const ctx = preparedFixture(d3, { authorize: true })
    putMeta(ctx.file, ROLLBACK_UNPROTECTED_KEY, '1')
    raw(ctx.file, db => db.exec(`CREATE TRIGGER ind6_block_revoke BEFORE UPDATE ON meta
      WHEN NEW.key = '${ROLLBACK_GATE_KEYS.authorized}' AND NEW.value = '0'
      BEGIN SELECT RAISE(ABORT, 'ind6-tighten-fail'); END`))
    const err = captureThrow(() => prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 2 * MIN }))
    assert.equal(err?.phase, 'gate')
    assert.match(String(err.message), /ind6-tighten-fail/)
    assert.equal(err.details.failClosed, false)
    assert.equal(err.details.requiresManualStop, true)
    assert.equal(err.details.requiresFreshPrepare, true)
    let risk = riskScan(ctx.file)
    assert.equal(risk.rollbackAuthorized, true, '失败事务回滚，遗留授权状态原样保留')
    assert.equal(risk.unprotectedWindow, true)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle)
    assert.equal(meta(ctx.file, ROLLBACK_PREPARED_KEY), ctx.markerRaw)
    assert.equal(meta(ctx.file, ROLLBACK_SNAPSHOT_KEY), ctx.snapshotBindingRaw)
    assert.equal(sha256File(ctx.snapshot.path), ctx.snapshot.sha256)
    raw(ctx.file, db => db.exec('DROP TRIGGER ind6_block_revoke'))
    const prep = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 3 * MIN })
    assert.equal(prep.ok, true, JSON.stringify(prep))
    assert.equal(prep.action, 'prepared')
    assert.equal(prep.snapshot.reused, true)
    risk = riskScan(ctx.file)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.unprotectedWindow, false)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle)
    assert.throws(() => rawInsertOutbox(ctx.file), /rollback-gate/)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 4 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
  } finally { cleanup(d3) }

  // D. 窗口后重新 prepare 的武装事务写新校验标记失败：窗口标记保留、校验标记不出现、保持武装未授权
  const d4 = tmpDir('ind6-r6-02d-')
  try {
    const ctx = unprotectedWindowFixture(d4)
    raw(ctx.file, db => db.exec(`CREATE TRIGGER ind6_block_marker BEFORE INSERT ON meta
      WHEN NEW.key = '${ROLLBACK_PREPARED_KEY}' BEGIN SELECT RAISE(ABORT, 'ind6-arm-fail'); END`))
    const err = captureThrow(() => prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 4 * MIN }))
    assert.equal(err?.phase, 'gate')
    assert.match(String(err.message), /ind6-arm-fail/)
    const risk = riskScan(ctx.file)
    assert.equal(risk.unprotectedWindow, true, '武装事务失败时窗口标记必须保留')
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(risk.rollbackPrepared, null, '新校验标记不得出现')
    assert.equal(risk.rollbackCycle, ctx.cycle)
    assert.ok(meta(ctx.file, ROLLBACK_SNAPSHOT_KEY), '准备早期重新登记的绑定存在，但无校验标记仍不可授权')
    assert.throws(() => rawInsertOutbox(ctx.file), /rollback-gate/)
    assertAuthorizeRefused(ctx.file, ['unprotected-window', 'prepare-verification-missing'], '武装失败后 authorize')
    raw(ctx.file, db => db.exec('DROP TRIGGER ind6_block_marker'))
    const prep = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 5 * MIN })
    assert.equal(prep.ok, true, JSON.stringify(prep))
    assert.equal(prep.action, 'prepared')
    assert.equal(prep.snapshot.reused, true)
    assert.equal(riskScan(ctx.file).unprotectedWindow, false)
    assert.equal(riskScan(ctx.file).rollbackPrepared?.cycle, ctx.cycle)
    assert.equal(riskScan(ctx.file).rollbackAuthorized, false)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 6 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
  } finally { cleanup(d4) }
})

test('IND-R6-03 异常退出（真实子进程 SIGKILL）：窗口收紧后重新校验中途、窗口登记提交后、武装提交后均保持可恢复的安全状态', async () => {
  // A. 窗口后 prepare 在 now 第 2 次调用（收紧与快照之后、迁移之前）被强杀：窗口标记仍在，不可授权
  const d1 = tmpDir('ind6-r6-03a-')
  try {
    const ctx = unprotectedWindowFixture(d1)
    const childA = startPausedChild(ctx.file, { action: 'prepare', backupDir: ctx.backupDir, pauseNowCall: 2 })
    await childA.waitPaused('now-2')
    const killed = await childA.kill()
    assert.equal(killed.signal, 'SIGKILL')
    assert.equal(killed.exitCode, null)
    let risk = riskScan(ctx.file)
    assert.equal(risk.unprotectedWindow, true, '未完成完整重新校验前窗口标记保留')
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(risk.rollbackPrepared, null, '校验标记尚未写入')
    assert.equal(risk.rollbackCycle, ctx.cycle)
    assert.ok(meta(ctx.file, ROLLBACK_SNAPSHOT_KEY), '快照绑定已由快照步骤重新登记')
    assert.throws(() => rawInsertOutbox(ctx.file), /rollback-gate/)
    assertAuthorizeRefused(ctx.file, ['unprotected-window', 'prepare-verification-missing'], '强杀后 authorize')
    const prep = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 4 * MIN })
    assert.equal(prep.ok, true, JSON.stringify(prep))
    assert.equal(prep.action, 'prepared')
    assert.equal(prep.snapshot.reused, true)
    risk = riskScan(ctx.file)
    assert.equal(risk.unprotectedWindow, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 5 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
  } finally { cleanup(d1) }

  // B. 无闸门窗口 reconcile 在 tightened 阶段（窗口登记事务已提交、结果未返回）被强杀：窗口状态完整且受保护
  const d2 = tmpDir('ind6-r6-03b-')
  try {
    const ctx = preparedFixture(d2)
    assert.equal(releaseRollbackGate(ctx.file).ok, true)
    const childB = startPausedChild(ctx.file, { action: 'reconcile', stage: 'tightened' })
    await childB.waitPaused('tightened')
    const killed = await childB.kill()
    assert.equal(killed.signal, 'SIGKILL')
    assert.equal(killed.exitCode, null)
    assertProtectedWindowState(ctx, 'reconcile 提交后强杀')
    assertAuthorizeRefused(ctx.file, ['unprotected-window', 'prepare-verification-missing', 'snapshot-binding-missing'], '强杀后 authorize')
    const again = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(again.ok, false)
    assert.ok(again.issues.some(issue => issue.name === 'unprotected-window-detected'))
    assert.equal(again.cycleClosed, false)
    assertProtectedWindowState(ctx, '强杀后重复 reconcile')
    const prep = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 4 * MIN })
    assert.equal(prep.ok, true, JSON.stringify(prep))
    assert.equal(prep.action, 'prepared')
    assert.equal(prep.snapshot.reused, true)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 5 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
  } finally { cleanup(d2) }

  // C. 窗口后 prepare 在 gate-armed 阶段（武装事务已提交）被强杀：武装未授权、标记已绑定、窗口标记已清除
  const d3 = tmpDir('ind6-r6-03c-')
  try {
    const ctx = unprotectedWindowFixture(d3)
    const childC = startPausedChild(ctx.file, { action: 'prepare', stage: 'gate-armed', backupDir: ctx.backupDir })
    await childC.waitPaused('gate-armed')
    const killed = await childC.kill()
    assert.equal(killed.signal, 'SIGKILL')
    assert.equal(killed.exitCode, null)
    const risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, false, '武装后仍不得自动授权')
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(risk.unprotectedWindow, false, '完整校验通过后的武装事务已原子清除窗口标记')
    assert.equal(risk.rollbackCycle, ctx.cycle)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle)
    assert.equal(risk.rollbackPrepared?.snapshotBound, true)
    assert.throws(() => rawInsertOutbox(ctx.file), /rollback-gate/)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 4 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
  } finally { cleanup(d3) }
})

test('IND-R6-04 窗口内旧版真实写入后的重新校验：必须检出漂移并中止旧周期，不得把窗口写入洗成合法状态；新周期按当前状态重新校验后可合法授权', () => {
  const d = tmpDir('ind6-r6-04-')
  try {
    const ctx = preparedFixture(d)
    assert.equal(releaseRollbackGate(ctx.file).ok, true)
    // 闸门已被独立解除的真实无保护窗口：旧版写入 pending 行成功（无触发器）
    rawInsertOutbox(ctx.file, 'ind6-window-write')
    assert.equal(row(ctx.file, 'ind6-window-write').state, 'pending')
    const win = reconcileRollback(ctx.file, { now: () => T0 + 2 * MIN })
    assert.equal(win.ok, false)
    assert.equal(win.action, 'unprotected-window')
    assertProtectedWindowState(ctx, '窗口写入后 reconcile 恢复保护')
    assertAuthorizeRefused(ctx.file, ['unprotected-window', 'prepare-verification-missing', 'snapshot-binding-missing'], '窗口写入后 authorize')

    // 同一周期重新 prepare：原快照缺少窗口写入 -> 检出 after-settlement 漂移并中止旧周期，闸门保持武装未授权
    const prepErr = captureThrow(() => prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 3 * MIN }))
    assert.equal(prepErr?.phase, 'stop-write')
    assert.equal(prepErr.details.stage, 'after-settlement')
    assert.equal(prepErr.details.cycleAborted, true)
    assert.equal(prepErr.details.cycleAbortError, null)
    assert.ok((prepErr.details.differences?.outbox?.addedIds || []).includes('ind6-window-write'), '漂移应列出窗口写入行')
    let risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, true, '中止周期后闸门保持武装')
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(gateTriggerCount(ctx.file), 3)
    assert.equal(risk.rollbackCycle, null, '旧周期已中止')
    assert.equal(risk.rollbackPrepared, null)
    assert.equal(risk.unprotectedWindow, false, '周期控制键随中止一起清除')
    assert.throws(() => rawInsertOutbox(ctx.file, 'ind6-after-abort'), /rollback-gate/)
    assert.equal(fs.existsSync(ctx.snapshot.path), true, '旧周期快照文件保留作审计')
    assert.equal(sha256File(ctx.snapshot.path), ctx.snapshot.sha256)
    assertAuthorizeRefused(ctx.file, ['no-active-rollback-cycle', 'prepare-verification-missing'], '中止周期后 authorize')

    // 全新周期从当前真实状态重新快照并完整校验：旧快照归档、当前状态包含两条 pending，合法授权后关闭
    const prepNew = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 4 * MIN })
    assert.equal(prepNew.ok, true, JSON.stringify(prepNew))
    assert.equal(prepNew.action, 'prepared')
    assert.equal(prepNew.snapshot.reused, false)
    assert.notEqual(prepNew.cycle.id, ctx.cycle)
    assert.equal(prepNew.snapshot.userVersion, 3)
    risk = riskScan(ctx.file)
    assert.equal(risk.unprotectedWindow, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackPrepared?.cycle, prepNew.cycle.id)
    assert.notEqual(sha256File(ctx.snapshot.path), ctx.snapshot.sha256, '原路径已替换为当前状态的新快照')
    const archives = fs.readdirSync(ctx.backupDir).filter(n => n.includes('.stale-cycle-'))
    assert.equal(archives.length, 1, '旧周期快照已归档保留')
    assert.equal(sha256File(path.join(ctx.backupDir, archives[0])), ctx.snapshot.sha256, '归档件哈希等于旧周期原快照')
    assert.throws(() => rawInsertOutbox(ctx.file, 'ind6-before-auth'), /rollback-gate/)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 5 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
    assert.equal(row(ctx.file, 'p1').state, 'pending')
    assert.equal(row(ctx.file, 'ind6-window-write').state, 'pending', '窗口内真实写入行保留，不静默丢失')
    assert.equal(outboxCount(ctx.file), 2)
    assert.equal(raw(ctx.file, db => db.prepare('SELECT COUNT(*) AS n FROM outbox_seen').get().n), 0)
  } finally { cleanup(d) }
})

test('IND-R6-05 重新校验后的合法授权（真实固定旧版 C08 桥）：窗口期间旧版入队/发送被拒；重新 prepare 成功后显式授权，旧版恰发 1 条合法普通分享', { skip: c08Dir ? false : '需要 R3_C08_DIR 指向固定旧版参考源' }, async t => {
  const lab = await createLab(t, { rootPrefix: 'ind6-c08-' })
  const v3 = await lab.openBridge('v3')
  assert.equal(v3.bridge.queueProactive('主人，这是停写前排队等待的普通分享。', { dedupeKey: 'ind6-old-share' }).queued, true)
  const file = v3.file
  const today = new Date(T0).toLocaleDateString('en-CA', { timeZone: 'Asia/Shanghai' })
  v3.db(db => {
    const put = db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    put.run('outbox.day', today)
    put.run('outbox.dayCount', '0')
  })
  v3.close()
  // 空闲旧版进程在 prepare 前已打开并保持连接：其旧版版本痕迹由快照如实记录，迁移后仍保持打开
  const old = await lab.openBridge('c08')
  assert.equal(old.sent.length, 0)
  const backupDir = path.join(lab.root, 'snap')
  const prep = prepareRollback(file, { backupDir, now: () => T0 + MIN })
  assert.equal(prep.ok, true, JSON.stringify(prep))
  assert.equal(prep.snapshot.userVersion, 1)
  try {
    // 授权前模拟无闸门窗口：独立解除闸门 → reconcile 登记窗口、使旧 prepare 资格失效并恢复未授权闸门
    assert.equal(releaseRollbackGate(file).ok, true)
    const win = reconcileRollback(file, { now: () => T0 + 2 * MIN })
    assert.equal(win.ok, false)
    assert.equal(win.action, 'unprotected-window')
    assert.equal(win.gateRestored, true)
    assert.equal(win.unprotectedWindow.preparedInvalidated, true)
    let risk = riskScan(file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.unprotectedWindow, true)
    assert.equal(risk.rollbackPrepared, null)
    assert.equal(gateTriggerCount(file), 3)

    // 真实旧版桥（连接仍打开）在窗口保护下入队失败；无任何外发，额度未被改写
    let queued = null
    let error = null
    try { queued = old.bridge.queueProactive('主人，这是旧版试图新增的分享。', { dedupeKey: 'ind6-window-new' }).queued } catch (e) { error = String(e?.message || e) }
    assert.notEqual(queued, true, '窗口恢复保护后旧版入队不得成功')
    assert.match(String(error), /rollback-gate/, '真实旧版入队被闸门触发器拒绝')
    assert.equal(outboxCount(file), 1, '仅保留 prepare 前已有的一条普通分享')
    assert.equal(old.sent.length, 0)
    assert.equal(old.seen().length, 0)
    assertAuthorizeRefused(file, ['unprotected-window', 'prepare-verification-missing', 'snapshot-binding-missing'], '窗口后直接 authorize')
    assert.equal(riskScan(file).rollbackAuthorized, false)

    // 完整重新 prepare（同一周期、原快照复用）：成功后仅清窗口标记，仍需显式授权
    const prep2 = prepareRollback(file, { backupDir, now: () => T0 + 3 * MIN })
    assert.equal(prep2.ok, true, JSON.stringify(prep2))
    assert.equal(prep2.action, 'prepared')
    assert.equal(prep2.snapshot.reused, true)
    assert.equal(prep2.snapshot.sha256, prep.snapshot.sha256)
    risk = riskScan(file)
    assert.equal(risk.unprotectedWindow, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackPrepared?.cycle, prep.cycle.id)
    assert.equal(gateTriggerCount(file), 3)

    // 显式合法授权：真实旧版桥恰发 1 条合法普通分享；重复 flush 不重复发送；再升级核对通过且 seen/额度连续
    assert.equal(authorizeRollback(file).action, 'authorized')
    const sent = await old.bridge.flushProactive()
    assert.equal(sent.sent, 1)
    assert.equal(old.sent.length, 1)
    assert.equal(outboxCount(file), 0)
    assert.equal(old.seen().length, 1)
    assert.equal(Number(old.meta('outbox.dayCount')), 1)
    const again = await old.bridge.flushProactive()
    assert.equal(again.sent ?? 0, 0)
    assert.equal(old.sent.length, 1)
    const rec = reconcileRollback(file, { now: () => T0 + 4 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
    assert.equal(old.seen().length, 1, 'seen 连续')
    assert.equal(Number(old.meta('outbox.dayCount')), 1, '额度连续')
    risk = riskScan(file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackCycle, null)
  } finally { old.close() }
})

test('IND-R6-06 遗留“已授权 + 无闸门窗口标记”状态：authorize 不再返回 already-authorized；prepare 必须立即收紧（迁移前旧版写入被拒）并完整重新校验后才可重新授权', () => {
  const d = tmpDir('ind6-r6-06-')
  try {
    const ctx = preparedFixture(d, { authorize: true })
    putMeta(ctx.file, ROLLBACK_UNPROTECTED_KEY, '1')
    assert.equal(meta(ctx.file, ROLLBACK_PREPARED_KEY), ctx.markerRaw)
    assert.equal(meta(ctx.file, ROLLBACK_SNAPSHOT_KEY), ctx.snapshotBindingRaw)

    // 遗留已授权 + 窗口标记：authorize 必须拒绝（不得走 already-authorized 快速路径），且不改变既有标记/绑定/快照
    const err = captureThrow(() => authorizeRollback(ctx.file))
    assert.equal(err?.phase, 'authorize')
    assert.ok((err.details?.blockers || []).includes('unprotected-window'), JSON.stringify(err.details?.blockers))
    assert.equal(err.details.risk?.rollbackAuthorized, true)
    assert.equal(err.details.risk?.unprotectedWindow, true)
    let risk = riskScan(ctx.file)
    assert.equal(risk.rollbackAuthorized, true, '拒绝调用本身不回滚/清除既有遗留授权标志（边界：保护恢复须由 prepare/reconcile 收紧）')
    assert.equal(risk.unprotectedWindow, true)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle)
    assert.equal(meta(ctx.file, ROLLBACK_PREPARED_KEY), ctx.markerRaw)
    assert.equal(meta(ctx.file, ROLLBACK_SNAPSHOT_KEY), ctx.snapshotBindingRaw)
    assert.equal(sha256File(ctx.snapshot.path), ctx.snapshot.sha256)

    // prepare 不得 noop：在快照/迁移前先撤销旧授权、清除旧资格并恢复未授权闸门；第 2 次 now（迁移前）旧版写入必须被拒
    let nowCalls = 0
    let blockedDuringRevalidation = null
    const prep = prepareRollback(ctx.file, {
      backupDir: ctx.backupDir,
      now: () => {
        nowCalls++
        if (nowCalls === 2 && blockedDuringRevalidation === null) {
          try { rawInsertOutbox(ctx.file, 'ind6-during-revalidation'); blockedDuringRevalidation = false } catch (e) { blockedDuringRevalidation = /rollback-gate/.test(String(e?.message || e)) }
        }
        return T0 + 2 * MIN
      },
    })
    assert.equal(blockedDuringRevalidation, true, '重新校验期间旧版写入应已被收紧后的未授权闸门拒绝')
    assert.equal(prep.ok, true, JSON.stringify(prep))
    assert.notEqual(prep.action, 'noop-already-authorized')
    assert.notEqual(prep.alreadyAuthorized, true)
    assert.equal(prep.action, 'prepared')
    assert.equal(prep.snapshot.reused, true)
    assert.equal(prep.snapshot.sha256, ctx.snapshot.sha256)
    risk = riskScan(ctx.file)
    assert.equal(risk.unprotectedWindow, false)
    assert.equal(risk.rollbackAuthorized, false, '旧遗留授权已撤销，不得自动恢复')
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle)
    assert.equal(risk.rollbackPrepared?.snapshotBound, true)
    assert.throws(() => rawInsertOutbox(ctx.file), /rollback-gate/)

    // 完整重新校验成功后仍需显式授权；合法授权后旧版写入恢复，核对关闭周期
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    assert.equal(authorizeRollback(ctx.file).action, 'already-authorized')
    rawInsertOutbox(ctx.file, 'ind6-after-reauth')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
    assert.equal(outboxCount(ctx.file), 2)
  } finally { cleanup(d) }
})
