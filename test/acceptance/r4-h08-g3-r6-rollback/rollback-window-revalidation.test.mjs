// R4-H08-G3-R6 N1 阻断修复回归探针：无闸门窗口后旧 prepare 资格失效、禁止重新授权、
// 已授权状态不得 noop 绕过重新校验、恢复保护后旧版进程仍不得违规写入、完整重新校验成功后才可合法授权。
// 真实隔离 SQLite（WAL）+ 真实事务失败注入 + 真实子进程 SIGKILL +（可选）真实固定旧版 C08 桥；
// 不联网、不外发、不触碰生产数据、不执行生产回退。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { openQqDurableStore } from '../../../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'
import { createLab, resolveC08Dir } from '../r4-h08-g3-r3-rollback/legacy-harness.mjs'
import {
  ROLLBACK_PREPARED_KEY, ROLLBACK_SNAPSHOT_KEY, ROLLBACK_UNPROTECTED_KEY,
  prepareRollback, authorizeRollback, reconcileRollback, releaseRollbackGate, riskScan,
} from '../../../scripts/rollback-prepare.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const MIN = 60_000
const here = path.dirname(fileURLToPath(import.meta.url))
const workerPath = path.join(here, 'rollback-window-worker.mjs')
const c08Dir = resolveC08Dir()

const tmpDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
const raw = (file, fn, options = {}) => { const db = new DatabaseSync(file, options); try { return fn(db) } finally { db.close() } }
const meta = (file, key) => raw(file, db => db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)
const putMeta = (file, key, value) => raw(file, db => { db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value)) })
const gateTriggerCount = file => Number(raw(file, db => db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'outbox_rollback_gate_%'").get().n))
const sha256File = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
// 旧版风格的 outbox 写入：不依赖既有行，未授权武装闸门下必然触发 BEFORE INSERT。
const rawOutboxWrite = (file, id = 'r6-legacy-write') => raw(file, db => db.exec(
  `INSERT INTO outbox(id,text,reason,created_at,state) VALUES('${id}','主人，这是旧版试图写入的一行。','life-share',1,'pending')`))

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

function preparedFixture(d) {
  const { file, backupDir } = seedV3(d)
  const prep = prepareRollback(file, { backupDir, now: () => T0 + MIN })
  assert.equal(prep.ok, true, JSON.stringify(prep))
  return { file, backupDir, snapshot: prep.snapshot, cycle: prep.cycle.id }
}

/** prepare →（可选 authorize）→ 独立解除闸门 → reconcile 进入已登记的无闸门窗口状态。 */
function unprotectedWindowFixture(d) {
  const ctx = preparedFixture(d)
  assert.equal(releaseRollbackGate(ctx.file).ok, true)
  const rec = reconcileRollback(ctx.file, { now: () => T0 + 2 * MIN })
  assert.equal(rec.ok, false)
  assert.equal(rec.action, 'unprotected-window')
  assert.equal(rec.cycleClosed, false)
  return { ...ctx, rec }
}

function startPausedChild(file, { action = 'prepare', stage, backupDir }) {
  const childEnv = { ...process.env, R6_ACTION: action, R6_DB: file, R6_BACKUP: backupDir || '', R6_PAUSE_STAGE: stage || '' }
  delete childEnv.NODE_TEST_CONTEXT
  const child = spawn(process.execPath, [workerPath], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  const state = { out: '', errOut: '', paused: false, exitCode: null, signal: null }
  child.stdout.on('data', chunk => { state.out += chunk; if (state.out.includes('PAUSED ')) state.paused = true })
  child.stderr.on('data', chunk => { state.errOut += chunk })
  const exited = new Promise(resolve => child.on('close', (code, signal) => { state.exitCode = code; state.signal = signal; resolve(state) }))
  return {
    get exited() { return exited },
    get out() { return state.out },
    get errOut() { return state.errOut },
    get paused() { return state.paused },
    get exitCode() { return state.exitCode },
    get signal() { return state.signal },
    waitPaused: async () => {
      for (let i = 0; i < 500 && !state.paused; i++) await new Promise(resolve => setTimeout(resolve, 25))
      assert.equal(state.paused, true, '子进程未到达暂停阶段: ' + state.out + state.errOut)
    },
    kill: async () => { child.kill('SIGKILL'); return exited },
  }
}

function assertWindowStateProtected(ctx, label, { snapshotBindingCleared = true } = {}) {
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
  if (snapshotBindingCleared) assert.equal(meta(ctx.file, ROLLBACK_SNAPSHOT_KEY), undefined, label + ': 快照绑定键已清除')
  assert.throws(() => rawOutboxWrite(ctx.file), /rollback-gate/, label + ': 旧版写入被闸门拒绝')
  assert.equal(sha256File(ctx.snapshot.path), ctx.snapshot.sha256, label + ': 原快照未被改动')
}

test('R6-T1 N1：无闸门窗口后旧 prepare 资格失效，重复 authorize/reconcile/prepare 均不得绕过，完整重新 prepare 后才可合法授权并关闭周期', () => {
  const d = tmpDir('r6-g3-window-')
  try {
    const ctx = unprotectedWindowFixture(d)
    assert.equal(ctx.rec.safeStop.requiresFreshPrepare, true)
    assert.equal(ctx.rec.safeStop.failClosed, true)
    assert.equal(ctx.rec.unprotectedWindow.detected, true)
    assert.equal(ctx.rec.unprotectedWindow.persistedFlag, true)
    assert.equal(ctx.rec.unprotectedWindow.preparedInvalidated, true)
    assert.equal(ctx.rec.unprotectedWindow.gateReArmed, true)
    assertWindowStateProtected(ctx, 'reconcile 后')

    // 未重新 prepare：重复 authorize 一律拒绝，且不改变未授权状态、不放行旧版写入
    for (let i = 0; i < 3; i++) {
      const err = captureThrow(() => authorizeRollback(ctx.file))
      assert.equal(err?.phase, 'authorize')
      assert.ok((err.details?.blockers || []).includes('unprotected-window'), '第 ' + (i + 1) + ' 次授权拒绝码: ' + JSON.stringify(err.details?.blockers))
      assert.ok((err.details?.blockers || []).includes('prepare-verification-missing'))
      assert.ok((err.details?.blockers || []).includes('snapshot-binding-missing'))
      assertWindowStateProtected(ctx, 'authorize 第 ' + (i + 1) + ' 次拒绝后')
    }
    // 重复 reconcile 仍拒绝关闭周期，保持标记、闸门与旧版禁写
    for (let i = 0; i < 2; i++) {
      const again = reconcileRollback(ctx.file, { now: () => T0 + (3 + i) * MIN })
      assert.equal(again.ok, false)
      assert.ok(again.issues.some(issue => issue.name === 'unprotected-window-detected'))
      assert.equal(again.cycleClosed, false)
      assert.equal(again.safeStop.requiresFreshPrepare, true)
      assertWindowStateProtected(ctx, 'reconcile 第 ' + (i + 1) + ' 次重复后')
    }

    // 完整重新 prepare：同周期复用原快照、重新执行全部窗口核对，成功后才清除标记并重新写入校验标记
    const prep2 = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 6 * MIN })
    assert.equal(prep2.ok, true, JSON.stringify(prep2))
    assert.equal(prep2.action, 'prepared', '重新校验后仍未授权，不能直接给出已授权状态')
    assert.equal(prep2.snapshot.reused, true, '同周期复用已绑定快照')
    assert.equal(prep2.snapshot.sha256, ctx.snapshot.sha256)
    assert.equal(prep2.stopWrite.window.postGateStateMatched, true)
    let risk = riskScan(ctx.file)
    assert.equal(risk.unprotectedWindow, false, '完整重新校验成功后才清除窗口标记')
    assert.equal(risk.rollbackAuthorized, false, '重新 prepare 后仍为武装未授权')
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackCycle, ctx.cycle)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle)
    assert.equal(risk.rollbackPrepared?.snapshotBound, true)
    assert.throws(() => rawOutboxWrite(ctx.file), /rollback-gate/, '未重新授权前旧版写入仍被拒绝')

    // 重复 prepare（已重新校验、未授权）不会破坏标记/保护
    const prep2b = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 7 * MIN })
    assert.equal(prep2b.ok, true)
    assert.equal(prep2b.action, 'prepared')
    assert.equal(prep2b.snapshot.reused, true)
    assert.equal(riskScan(ctx.file).unprotectedWindow, false)

    // 此时才允许合法恢复授权；重复授权幂等；随后核对关闭周期
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    assert.equal(authorizeRollback(ctx.file).action, 'already-authorized')
    risk = riskScan(ctx.file)
    assert.equal(risk.rollbackAuthorized, true)
    assert.equal(risk.gateArmed, true)
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 8 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
    risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.unprotectedWindow, false)
    assert.equal(risk.rollbackCycle, null)
  } finally { cleanup(d) }
})

test('R6-T2 N1：已授权状态携带无闸门窗口标记时，prepare 不得 noop 绕过且必须先撤销旧授权并完整重新校验', () => {
  const d = tmpDir('r6-g3-authorized-flag-')
  try {
    const ctx = preparedFixture(d)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    // 复现 N1 缺陷遗留的库状态：已授权 + 无闸门窗口标记同时存在（旧实现 allow 该组合）。
    putMeta(ctx.file, ROLLBACK_UNPROTECTED_KEY, '1')
    let risk = riskScan(ctx.file)
    assert.equal(risk.rollbackAuthorized, true)
    assert.equal(risk.unprotectedWindow, true)
    assert.ok(risk.rollbackPrepared?.cycle, '旧实现遗留的旧校验标记仍在')

    // prepare 必须先收紧（撤销授权/恢复未授权闸门）再完整校验：在第 2 次 now 回调（迁移前）旧版写入必须已被拒绝。
    let nowCalls = 0
    let blockedDuringRevalidation = null
    const prep = prepareRollback(ctx.file, {
      backupDir: ctx.backupDir,
      now: () => {
        nowCalls++
        if (nowCalls === 2 && blockedDuringRevalidation === null) {
          try { rawOutboxWrite(ctx.file); blockedDuringRevalidation = false } catch (error) { blockedDuringRevalidation = /rollback-gate/.test(String(error?.message || error)) }
        }
        return T0 + 2 * MIN
      },
    })
    assert.equal(blockedDuringRevalidation, true, '重新校验期间旧授权已撤销，旧版写入被闸门拒绝')
    assert.equal(prep.ok, true, JSON.stringify(prep))
    assert.notEqual(prep.action, 'noop-already-authorized', '不得以已授权 noop 绕过重新校验')
    assert.notEqual(prep.alreadyAuthorized, true)
    assert.equal(prep.action, 'prepared', '完整重新校验成功后撤销旧授权，需显式 authorize 才恢复')
    assert.equal(prep.snapshot.reused, true)
    assert.equal(prep.snapshot.sha256, ctx.snapshot.sha256)
    risk = riskScan(ctx.file)
    assert.equal(risk.unprotectedWindow, false, '完整重新校验成功后才清除标记')
    assert.equal(risk.rollbackAuthorized, false, '旧授权不可保留')
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle)
    assert.throws(() => rawOutboxWrite(ctx.file), /rollback-gate/, '未重新授权前旧版写入仍被拒绝')

    // 只有重新 prepare 成功后才可合法授权；之后的已授权调用恢复既有 noop 语义
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    const noop = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 3 * MIN })
    assert.equal(noop.action, 'noop-already-authorized')
    assert.equal(noop.alreadyAuthorized, true)
    assert.equal(authorizeRollback(ctx.file).action, 'already-authorized')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 4 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
  } finally { cleanup(d) }
})

test('R6-T3 N1：真实 SQLite 事务失败——窗口登记失效事务失败整体回滚并如实报告；重新 prepare 武装事务失败保留标记与未授权闸门；修复后重试成功', () => {
  const d = tmpDir('r6-g3-tx-fail-')
  try {
    // A. reconcile 的无闸门窗口收紧事务内清除旧校验标记失败：整体回滚（未留下半套标记/闸门），如实报告 failClosed=false / requiresManualStop=true
    const ctx = preparedFixture(d)
    assert.equal(releaseRollbackGate(ctx.file).ok, true)
    raw(ctx.file, db => db.exec(`CREATE TRIGGER r6_block_invalidate BEFORE DELETE ON meta
      WHEN OLD.key = '${ROLLBACK_PREPARED_KEY}' BEGIN SELECT RAISE(ABORT, 'r6-invalidate-failure'); END`))
    const fail = captureThrow(() => reconcileRollback(ctx.file, { now: () => T0 + 2 * MIN }))
    assert.equal(fail?.phase, 'reconcile')
    assert.match(String(fail.message), /r6-invalidate-failure/)
    assert.equal(fail.details.failClosed, false, '收紧事务失败不宣称 fail-closed')
    assert.equal(fail.details.requiresManualStop, true)
    assert.equal(fail.details.gateRestored, false)
    let risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, false, '失败事务整体回滚，未提交任何部分恢复')
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.unprotectedWindow, false, '窗口标记随失败事务回滚')
    assert.equal(risk.rollbackCycle, ctx.cycle)
    assert.ok(risk.rollbackPrepared?.cycle, '旧校验标记未被部分删除')
    raw(ctx.file, db => db.exec('DROP TRIGGER r6_block_invalidate'))

    // 排除故障后重跑：检测窗口、恢复未授权闸门并在同一事务使旧资格失效
    const win = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(win.ok, false)
    assert.equal(win.action, 'unprotected-window')
    assert.equal(win.gateRestored, true)
    assertWindowStateProtected(ctx, '故障排除后窗口登记')

    // B. 重新 prepare 的武装/写校验标记事务失败：窗口标记保留、校验标记不出现、闸门保持武装未授权，旧版写入仍被拒
    raw(ctx.file, db => db.exec(`CREATE TRIGGER r6_block_prepared BEFORE INSERT ON meta
      WHEN NEW.key = '${ROLLBACK_PREPARED_KEY}' BEGIN SELECT RAISE(ABORT, 'r6-arm-marker-failure'); END`))
    const armErr = captureThrow(() => prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 4 * MIN }))
    assert.equal(armErr?.phase, 'gate')
    assert.match(String(armErr.message), /r6-arm-marker-failure/)
    // 此处快照绑定已由 prepare 较早的 snapshotDatabase 事务重新登记，但没有校验标记仍不可授权。
    assertWindowStateProtected(ctx, '重新 prepare 武装事务失败后', { snapshotBindingCleared: false })
    const authErr = captureThrow(() => authorizeRollback(ctx.file))
    assert.equal(authErr?.phase, 'authorize')
    assert.ok((authErr.details?.blockers || []).includes('unprotected-window'))
    raw(ctx.file, db => db.exec('DROP TRIGGER r6_block_prepared'))

    // 重试成功：标记仅在完整重新校验成功后写入并清除窗口标记，之后授权与核对成功
    const prep = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 5 * MIN })
    assert.equal(prep.ok, true, JSON.stringify(prep))
    assert.equal(prep.action, 'prepared')
    assert.equal(prep.snapshot.reused, true)
    risk = riskScan(ctx.file)
    assert.equal(risk.unprotectedWindow, false)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 6 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
  } finally { cleanup(d) }
})

test('R6-T4 N1：强制结束真实子进程——无闸门窗口后重新 prepare 在闸门武装后暂停并被 SIGKILL，库保持武装未授权/旧版禁写，随后仅可合法授权', async () => {
  const d = tmpDir('r6-g3-kill-')
  try {
    const ctx = unprotectedWindowFixture(d)
    const child = startPausedChild(ctx.file, { action: 'prepare', stage: 'gate-armed', backupDir: ctx.backupDir })
    try { await child.waitPaused() } finally { await child.kill() }
    assert.equal(child.signal, 'SIGKILL', '子进程被 SIGKILL 强制结束')
    assert.equal(child.exitCode, null, '无正常退出码')
    assert.equal(child.out.includes('PAUSED gate-armed'), true)
    // 子进程在 armRollbackGate 事务提交后暂停：标记与清除窗口标记已同事务落盘，但尚未授权。
    const risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, false, '强杀后仍为未授权')
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(gateTriggerCount(ctx.file), 3)
    assert.equal(risk.unprotectedWindow, false, '完整校验通过后标记与校验标记同事务清除')
    assert.equal(risk.rollbackCycle, ctx.cycle)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle, '重新校验产生的新校验标记已落库')
    assert.equal(risk.rollbackPrepared?.snapshotBound, true)
    assert.throws(() => rawOutboxWrite(ctx.file), /rollback-gate/, '强杀后旧版写入仍被拒绝')
    const refusedBeforeAuth = authorizeRollback(ctx.file)
    assert.equal(refusedBeforeAuth.action, 'authorized', '重新校验完成后的合法授权入口可用（与 R5-T11/IND-R5-08 既有协议一致）')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
  } finally { cleanup(d) }
})

test('R6-T6 N1：遗留“已授权+窗口标记”态在重新 prepare 收紧事务失败时如实报告 failClosed=false/requiresManualStop=true，修复后重新校验并走合法授权', () => {
  const d = tmpDir('r6-g3-tighten-fail-')
  try {
    const ctx = preparedFixture(d)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    putMeta(ctx.file, ROLLBACK_UNPROTECTED_KEY, '1')
    raw(ctx.file, db => db.exec(`CREATE TRIGGER r6_block_tighten BEFORE DELETE ON meta
      WHEN OLD.key = '${ROLLBACK_PREPARED_KEY}' BEGIN SELECT RAISE(ABORT, 'r6-tighten-failure'); END`))
    const err = captureThrow(() => prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 2 * MIN }))
    assert.equal(err?.phase, 'gate')
    assert.match(String(err.message), /r6-tighten-failure/)
    assert.equal(err.details.requiresFreshPrepare, true)
    assert.equal(err.details.failClosed, false, '收紧事务无法撤销遗留已授权，必须如实声明未 fail-closed')
    assert.equal(err.details.requiresManualStop, true)
    // 失败事务整体回滚：原有遗留状态原样保留供审计，不产生半套标记/快照绑定。
    let risk = riskScan(ctx.file)
    assert.equal(risk.rollbackAuthorized, true)
    assert.equal(risk.unprotectedWindow, true)
    assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle)
    raw(ctx.file, db => db.exec('DROP TRIGGER r6_block_tighten'))
    const prep = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 3 * MIN })
    assert.equal(prep.ok, true, JSON.stringify(prep))
    assert.equal(prep.action, 'prepared')
    assert.equal(prep.snapshot.reused, true)
    risk = riskScan(ctx.file)
    assert.equal(risk.unprotectedWindow, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateArmed, true)
    assert.throws(() => rawOutboxWrite(ctx.file), /rollback-gate/)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 4 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
  } finally { cleanup(d) }
})

test('R6-T5 N1：真实固定旧版 C08 桥——无闸门窗口恢复保护后旧版入队/发送被拒，未重新 prepare 前 authorize 拒绝，完整重新 prepare 后才合法授权', { skip: c08Dir ? false : '需要 R3_C08_DIR 指向固定旧版参考源' }, async t => {
  const lab = await createLab(t, { rootPrefix: 'r6-g3-c08-' })
  const v3 = await lab.openBridge('v3')
  assert.equal(v3.bridge.queueProactive('主人，这是回退前排队等待的普通分享。', { dedupeKey: 'r6-old-share' }).queued, true)
  const file = v3.file
  v3.close()
  // 空闲旧版进程在 prepare 前已打开：其打开痕迹（user_version=1）被快照如实记录，迁移后保持打开以验证闸门拦截。
  const old = await lab.openBridge('c08')
  const backupDir = path.join(lab.root, 'snap')
  const prep = prepareRollback(file, { backupDir, now: () => T0 + MIN })
  assert.equal(prep.ok, true, JSON.stringify(prep))
  assert.equal(prep.snapshot.userVersion, 1)
  assert.equal(authorizeRollback(file).action, 'authorized')
  const attempt = async key => {
    let queued = null
    let sent = 0
    let error = null
    try { queued = old.bridge.queueProactive('主人，这是旧版试图新增的分享。', { dedupeKey: key }).queued } catch (e) { error = String(e?.message || e) }
    try { sent = (await old.bridge.flushProactive()).sent ?? 0 } catch (e) { error = String(e?.message || e) }
    return { queued, sent, error }
  }
  try {
    // 模拟无闸门窗口：独立解除闸门，reconcile 发现并恢复未授权闸门 + 使旧 prepare 资格失效。
    assert.equal(releaseRollbackGate(file).ok, true)
    const win = reconcileRollback(file, { now: () => T0 + 2 * MIN })
    assert.equal(win.ok, false)
    assert.equal(win.action, 'unprotected-window')
    assert.equal(win.gateRestored, true)
    let risk = riskScan(file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.unprotectedWindow, true)
    assert.equal(risk.rollbackPrepared, null)

    // 恢复保护后旧版进程（连接仍打开）不得入队/发送；直接 authorize 必须拒绝。
    const blocked = await attempt('r6-during-window')
    assert.notEqual(blocked.queued, true, '恢复保护后旧版入队不得成功')
    assert.equal(blocked.sent, 0, '恢复保护后旧版不得发送')
    assert.match(String(blocked.error), /rollback-gate/, '真实旧版写入被闸门触发器拒绝')
    assert.equal(old.sent.length, 0)
    const authErr = captureThrow(() => authorizeRollback(file))
    assert.equal(authErr?.phase, 'authorize')
    assert.ok((authErr.details?.blockers || []).includes('unprotected-window'))
    assert.equal(riskScan(file).rollbackAuthorized, false)
    const blockedAgain = await attempt('r6-after-auth-refusal')
    assert.notEqual(blockedAgain.queued, true)
    assert.equal(blockedAgain.sent, 0)
    assert.equal(old.sent.length, 0)

    // 旧版尝试虽被闸门拒绝入队/发送，但其对额度 meta 的尝试性写入被完整重新 prepare 的
    // “快照期望态 vs 实际态”核对检出：不能修复为已校验，必须中止旧周期、保留未授权闸门。
    const prepErr = captureThrow(() => prepareRollback(file, { backupDir, now: () => T0 + 3 * MIN }))
    assert.equal(prepErr?.phase, 'stop-write')
    assert.equal(prepErr.details.stage, 'after-settlement')
    assert.equal(prepErr.details.cycleAborted, true)
    assert.equal(prepErr.details.differences.quotaChanged.includes('day'), true, '旧版尝试改写的额度 meta 被检出')
    risk = riskScan(file)
    assert.equal(risk.gateArmed, true, '中止周期后闸门仍保持武装')
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(gateTriggerCount(file), 3)
    assert.equal(risk.rollbackCycle, null, '旧周期已中止')
    assert.equal(risk.rollbackPrepared, null, '旧 prepare 校验标记已清除')
    assert.throws(() => rawOutboxWrite(file, 'r6-after-abort'), /rollback-gate/, '中止周期后旧版写入仍被未授权闸门拒绝')

    // 之后从当前真实状态开始全新周期：完整 prepare 成功后才允许授权；旧版未发送任何消息，seen/额度连续。
    const prep3 = prepareRollback(file, { backupDir, now: () => T0 + 4 * MIN })
    assert.equal(prep3.ok, true, JSON.stringify(prep3))
    assert.equal(prep3.action, 'prepared')
    assert.equal(prep3.snapshot.reused, false)
    risk = riskScan(file)
    assert.equal(risk.unprotectedWindow, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateArmed, true)
    assert.throws(() => rawOutboxWrite(file, 'r6-after-new-cycle-prepare'), /rollback-gate/)
    assert.equal(authorizeRollback(file).action, 'authorized')
    const rec = reconcileRollback(file, { now: () => T0 + 5 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
    assert.equal(old.seen().length, 0)
    assert.equal(old.sent.length, 0)
  } finally { old.close() }
})
