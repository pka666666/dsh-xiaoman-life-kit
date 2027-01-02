// R4-H08-G3-R5 回退协议收尾：独立验收 B1–B5 的复验探针
// （真实隔离 SQLite、真实强制结束子进程、真实事务失败注入、真实固定旧版 C08 桥；l0：不联网、不外发、不触碰生产数据）。
//
//   B1 闸门解除后进程崩溃 → 核对全程不产生已提交的无闸门状态（R5-T1～T4、R5-T10）
//   B2 已中止回退周期仍可获得授权 → 授权绑定活动周期/有效快照/prepare 校验标记（R5-T6、R5-T11）
//   B3 重新武装闸门失败后变成无保护状态 → 不再需要重新武装；收紧事务失败如实报告 failClosed=false（R5-T5）
//   B4 快照归档无界增长 → 归档预算超出即拒绝新周期，不删除历史备份（R5-T7）
//   B5 旧版覆盖版本痕迹未被检测 → 迁移前版本/控制字段核对（R5-T8）
//   另：核对事务内的 v3 重开与真实 openQqDurableStore 打开等价（R5-T9）
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { openQqDurableStore, QQ_STORE_SCHEMA_VERSION } from '../../../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'
import { createLab, resolveC08Dir } from '../r4-h08-g3-r3-rollback/legacy-harness.mjs'
import {
  ROLLBACK_GATE_KEYS, ROLLBACK_CYCLE_KEY, ROLLBACK_PREPARED_KEY, ROLLBACK_SNAPSHOT_KEY, ROLLBACK_UNPROTECTED_KEY,
  ROLLBACK_SNAPSHOT_BUDGET, RollbackError,
  prepareRollback, authorizeRollback, reconcileRollback, riskScan, snapshotDatabase,
} from '../../../scripts/rollback-prepare.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const MIN = 60_000
const BASIS = '["m-ref-r5","' + 'b'.repeat(64) + '"]'
const REFLECTION_TEXT = '主人，小满刚才在 life 里有了个新念头，想告诉你：R5 隔离反思不应被旧版看到。'
const here = path.dirname(fileURLToPath(import.meta.url))
const workerPath = path.join(here, 'rollback-closeout-worker.mjs')
const c08Dir = resolveC08Dir()

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'r5-g3-closeout-'))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
const raw = (file, fn, options = {}) => { const db = new DatabaseSync(file, options); try { return fn(db) } finally { db.close() } }
const meta = (file, key) => raw(file, db => db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)
const putMeta = (file, key, value) => raw(file, db => { db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value)) })
const gateTriggerCount = file => Number(raw(file, db => db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'outbox_rollback_gate_%'").get().n))
const sha256File = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const row = (file, id) => raw(file, db => db.prepare('SELECT * FROM outbox WHERE id = ?').get(id))
const archiveFiles = backupDir => fs.readdirSync(backupDir).filter(name => name.includes('.stale-cycle-')).map(name => path.join(backupDir, name))
// 旧版风格的 outbox 写入（INSERT 不依赖既有行，一定触发闸门触发器）
const rawOutboxWrite = file => raw(file, db => db.exec("INSERT INTO outbox(id,text,reason,created_at,state) VALUES('r5-legacy-write','主人，这是旧版试图写入的一行。','life-share',1,'pending')"))
const userVersion = file => Number(raw(file, db => db.prepare('PRAGMA user_version').get().user_version))

/** 生成“v3 运行期 → prepare → authorize”的库：普通 pending p1、held 反思 r1。 */
function authorizedFixture(d, { at = T0, authorize = true } = {}) {
  const file = path.join(d, 'qq-bridge.sqlite')
  const backupDir = path.join(d, 'snap')
  const store = openQqDurableStore({ dir: d, now: () => at })
  assert.equal(store.enqueueOutbox({ id: 'p1', text: '主人，这是一条等待回退后由旧版发出的普通分享。', reason: 'life-share', at }).queued, true)
  assert.equal(store.enqueueOutbox({ id: 'r1', text: REFLECTION_TEXT, reason: 'life-reflection', basis: BASIS, at: at + 1 }).queued, true)
  store.close()
  const prep = prepareRollback(file, { backupDir, now: () => at + MIN })
  assert.equal(prep.ok, true)
  if (authorize) assert.equal(authorizeRollback(file).action, 'authorized')
  return { file, backupDir, snapshot: prep.snapshot, cycle: prep.cycle.id }
}

/** 启动子进程并在指定阶段暂停（阻塞在协议事务内），返回子进程句柄。 */
function startPausedChild(file, { action = 'reconcile', stage, backupDir, env = {} }) {
  const childEnv = { ...process.env, R5_ACTION: action, R5_DB: file, R5_BACKUP: backupDir || '', R5_PAUSE_STAGE: stage || '', ...env }
  delete childEnv.NODE_TEST_CONTEXT
  const child = spawn(process.execPath, [workerPath], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  const state = { child, out: '', errOut: '', paused: false, exitCode: null, signal: null }
  child.stdout.on('data', chunk => { state.out += chunk; if (state.out.includes('PAUSED ')) state.paused = true })
  child.stderr.on('data', chunk => { state.errOut += chunk })
  const exited = new Promise(resolve => { child.on('close', (code, signal) => { state.exitCode = code; state.signal = signal; resolve(state) }) })
  return {
    child,
    get exited() { return exited },
    get out() { return state.out },
    get errOut() { return state.errOut },
    get paused() { return state.paused },
    get exitCode() { return state.exitCode },
    get signal() { return state.signal },
    waitPaused: async () => {
      for (let i = 0; i < 400 && !state.paused; i++) await new Promise(resolve => setTimeout(resolve, 25))
      assert.equal(state.paused, true, '子进程未到达暂停阶段: ' + state.out + state.errOut)
    },
    kill: async () => { child.kill('SIGKILL'); return exited },
  }
}

function captureThrow(fn) {
  try { fn() } catch (error) { return error }
  assert.fail('expected function to throw')
}

/** 强制结束后必须成立的不变式：闸门武装未授权、周期/快照/校验标记保留、旧版写入被拒绝。 */
function assertProtectedAfterKill(ctx) {
  const risk = riskScan(ctx.file)
  assert.equal(risk.gateArmed, true, '闸门标志保持武装')
  assert.equal(risk.rollbackAuthorized, false, '未授权')
  assert.equal(risk.gateTriggers.present, true, '三条触发器仍在')
  assert.equal(risk.gateTriggers.valid, true)
  assert.equal(gateTriggerCount(ctx.file), 3)
  assert.equal(risk.rollbackCycle, ctx.cycle, '回退周期保留')
  assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle, 'prepare 校验标记保留')
  assert.throws(() => rawOutboxWrite(ctx.file), /rollback-gate/, '旧版对 outbox 的写入被闸门拒绝')
  assert.equal(sha256File(ctx.snapshot.path), ctx.snapshot.sha256, '原快照未被改动')
}

test('R5-T1 B1 强制结束进程（解除闸门未提交后 / 迁移未提交后 / 核对完成未提交前）：库始终处于“闸门武装且未授权”，无已提交的无闸门状态', async () => {
  for (const stage of ['released-uncommitted', 'reopened-uncommitted', 'checks-done']) {
    const d = dir()
    try {
      const ctx = authorizedFixture(d)
      assert.equal(reconcileRollback.length > 0, true)
      const child = startPausedChild(ctx.file, { stage })
      try {
        await child.waitPaused()
        // 子进程阻塞在核对事务内：已提交状态仍是武装未授权；本工具持有写锁，其他连接写入被 SQLite 拒绝。
        const visible = riskScan(ctx.file)
        assert.equal(visible.gateArmed, true, stage + ': 事务外的读者看到的仍是武装状态')
        assert.equal(visible.rollbackAuthorized, false, stage + ': 授权已在收紧事务中撤销并提交')
        assert.equal(visible.gateTriggers.present, true, stage + ': 未提交的解除对外不可见')
        assert.throws(() => rawOutboxWrite(ctx.file), /locked/i, stage + ': 核对期间其他连接写入被写锁拒绝')
        assert.equal(child.exitCode, null, stage + ': 子进程仍在核对事务内')
      } finally { await child.kill() }
      // R6：旧断言读取的是 startPausedChild 返回值里恒为 null 的静态副本，恒真而无效；
      // 现以 close 事件实时回调字段实证子进程确实被 SIGKILL 强制结束（无正常退出码）。
      assert.equal(child.signal, 'SIGKILL', stage + ': 子进程被 SIGKILL 强制结束')
      assert.equal(child.exitCode, null, stage + ': 被信号终止不产生正常退出码')
      assertProtectedAfterKill(ctx)
      assert.equal(row(ctx.file, 'p1').state, 'pending', stage + ': 未运行旧版，普通分享保持待发')
      // 重新核对：全部通过，解除闸门与关闭周期在同一事务提交
      const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
      assert.equal(rec.ok, true, stage + ': ' + JSON.stringify(rec.issues))
      assert.equal(rec.action, 'reconciled')
      assert.equal(rec.cycleClosed, true)
      assert.equal(rec.gate.committed, true)
      assert.equal(rec.gate.droppedTriggers.length, 3)
      const after = riskScan(ctx.file)
      assert.equal(after.gateArmed, false)
      assert.equal(after.rollbackAuthorized, false)
      assert.equal(after.rollbackCycle, null)
      assert.equal(after.rollbackPrepared, null)
      assert.equal(after.unprotectedWindow, false)
    } finally { cleanup(d) }
  }
})

test('R5-T2 B1 强制结束进程（收紧事务已提交、尚未解除闸门）：库为武装未授权；旧版写入被拒绝', async () => {
  const d = dir()
  try {
    const ctx = authorizedFixture(d)
    const child = startPausedChild(ctx.file, { stage: 'tightened' })
    try { await child.waitPaused() } finally { await child.kill() }
    assertProtectedAfterKill(ctx)
    assert.equal(meta(ctx.file, ROLLBACK_GATE_KEYS.authorized), '0')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.oldCodeDetected, false)
  } finally { cleanup(d) }
})

test('R5-T3 B1 强制结束进程（旧版运行后在核对事务内被结束）：未提交的隔离被丢弃，闸门保护旧版，重跑核对完成隔离', async () => {
  const d = dir()
  try {
    const ctx = authorizedFixture(d)
    const child = startPausedChild(ctx.file, { stage: 'reopened-uncommitted', env: { R5_SIM_OLD: '1', R5_SIM_OLD_ROW: 'p1' } })
    try { await child.waitPaused() } finally { await child.kill() }
    assertProtectedAfterKill(ctx)
    assert.equal(userVersion(ctx.file), 1, '未提交的版本恢复被丢弃，旧版痕迹仍可见')
    assert.equal(row(ctx.file, 'p1').state, 'sending', '未提交的 unknown 隔离被丢弃')
    assert.notEqual(row(ctx.file, 'p1').text, '')
    const warns = []
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN, warn: m => warns.push(String(m)) })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.oldCodeDetected, true)
    assert.ok(rec.newUnknownIds.includes('p1'))
    assert.ok(warns.some(w => w.includes('旧版代码')), '重开告警可见旧版代码痕迹')
    assert.equal(row(ctx.file, 'p1').state, 'failed')
    assert.equal(row(ctx.file, 'p1').error, 'outcome-unknown')
    assert.equal(userVersion(ctx.file), QQ_STORE_SCHEMA_VERSION)
  } finally { cleanup(d) }
})

test('R5-T4 边界：收紧事务提交之前被结束（尚未开始核对），库保持核对前的已授权状态；该状态由运维停写前置条件约束', async () => {
  const d = dir()
  try {
    const ctx = authorizedFixture(d)
    const child = startPausedChild(ctx.file, { env: { R5_PAUSE_NOW: '1' } })
    try { await child.waitPaused() } finally { await child.kill() }
    const risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, true, '核对尚未开始收紧：状态与调用前一致，未发生任何解除')
    assert.equal(risk.rollbackCycle, ctx.cycle)
    rawOutboxWrite(ctx.file) // 已授权状态下旧版可写（与调用 reconcile 之前相同）
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
  } finally { cleanup(d) }
})

test('R5-T5 B3 事务失败：核对事务内失败整体回滚且闸门从未失去保护；收紧事务失败如实报告 failClosed=false 与 requiresManualStop', () => {
  const d = dir()
  try {
    const ctx = authorizedFixture(d)
    // 旧版运行：user_version=1，留下未结算 sending
    raw(ctx.file, db => { db.exec('BEGIN IMMEDIATE'); db.exec('PRAGMA user_version = 1'); db.prepare("UPDATE outbox SET state='sending', attempts=attempts+1, lease_until=? WHERE id='p1'").run(T0 + 9 * MIN); db.exec('COMMIT') })
    // 注入：隔离 UPDATE 失败（与独立验收 IND-02 的“闸门标志写入失败”同类：存储故障落在核对路径上）
    raw(ctx.file, db => db.exec("CREATE TRIGGER test_block_reopen BEFORE UPDATE ON outbox WHEN OLD.id = 'p1' AND NEW.state = 'failed' BEGIN SELECT RAISE(ABORT, 'simulated-reopen-failure'); END"))
    const err = captureThrow(() => reconcileRollback(ctx.file, { now: () => T0 + 2 * MIN }))
    assert.equal(err?.phase, 'reconcile')
    assert.match(String(err.message), /simulated-reopen-failure/)
    assert.equal(err.details.gateRestored, true, '闸门保持武装（从未提交解除），无需重新武装')
    assert.equal(err.details.gateRestoreError, null)
    assert.equal(err.details.failClosed, true)
    assert.equal(err.details.requiresManualStop, false)
    assert.equal(gateTriggerCount(ctx.file), 3, '触发器从未被提交删除')
    assertProtectedAfterKill(ctx)
    assert.equal(row(ctx.file, 'p1').state, 'sending')
    assert.notEqual(row(ctx.file, 'p1').text, '')
    raw(ctx.file, db => db.exec('DROP TRIGGER test_block_reopen'))
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))

    // 新周期后注入收紧事务失败：无法撤销授权时如实报告，不宣称 fail-closed
    const store = openQqDurableStore({ dir: d, now: () => T0 + 5 * MIN })
    assert.equal(store.enqueueOutbox({ id: 'p2', text: '主人，这是第二个周期的普通分享。', reason: 'life-share', at: T0 + 5 * MIN }).queued, true)
    store.close()
    assert.equal(prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 6 * MIN }).ok, true)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    const cycle2 = meta(ctx.file, ROLLBACK_CYCLE_KEY)
    raw(ctx.file, db => db.exec(`CREATE TRIGGER test_block_tighten BEFORE UPDATE ON meta WHEN NEW.key = '${ROLLBACK_GATE_KEYS.authorized}' AND NEW.value = '0' BEGIN SELECT RAISE(ABORT, 'simulated-tighten-failure'); END`))
    const tightenErr = captureThrow(() => reconcileRollback(ctx.file, { now: () => T0 + 7 * MIN }))
    assert.equal(tightenErr?.phase, 'reconcile')
    assert.match(String(tightenErr.message), /simulated-tighten-failure/)
    assert.equal(tightenErr.details.failClosed, false, '无法收紧时如实报告，不宣称 fail-closed')
    assert.equal(tightenErr.details.requiresManualStop, true)
    assert.equal(tightenErr.details.gateRestored, false)
    let risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, true, '库保持核对前的已授权状态（技术限制：存储故障时无法单方面收紧）')
    assert.equal(risk.rollbackCycle, cycle2)
    assert.equal(gateTriggerCount(ctx.file), 3)
    raw(ctx.file, db => db.exec('DROP TRIGGER test_block_tighten'))
    const rec2 = reconcileRollback(ctx.file, { now: () => T0 + 8 * MIN })
    assert.equal(rec2.ok, true, JSON.stringify(rec2.issues))
    assert.equal(rec2.cycleClosed, true)
    risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)
  } finally { cleanup(d) }
})

test('R5-T6 B2 授权绑定：中止周期/标记不符/快照失效/状态漂移均拒绝授权；仅绑定有效快照的活动周期可授权', () => {
  const d = dir()
  try {
    // 场景 1（IND-04 复现）：装闸门后检测到窗口写入 → 周期中止、闸门保持武装未授权 → 授权入口必须拒绝
    const file = path.join(d, 'a', 'qq-bridge.sqlite')
    fs.mkdirSync(path.join(d, 'a'))
    let store = openQqDurableStore({ dir: path.join(d, 'a'), now: () => T0 })
    assert.equal(store.enqueueOutbox({ id: 'p0', text: '主人，这是停写前已有的待发。', reason: 'life-share', at: T0 }).queued, true)
    store.close()
    raw(file, db => {
      db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run('outbox.dayCount', '1')
      db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run(ROLLBACK_GATE_KEYS.gate, '0')
      db.exec(`CREATE TRIGGER test_inject_after_gate AFTER UPDATE OF value ON meta WHEN NEW.key = '${ROLLBACK_GATE_KEYS.gate}' AND NEW.value = '1'
        BEGIN UPDATE meta SET value = '9' WHERE key = 'outbox.dayCount'; END`)
    })
    const backupDir = path.join(d, 'a', 'snap')
    const err = captureThrow(() => prepareRollback(file, { backupDir, now: () => T0 + MIN }))
    assert.equal(err?.phase, 'stop-write')
    assert.equal(err.details.stage, 'after-gate')
    assert.equal(err.details.gateArmed, true)
    assert.equal(err.details.cycleAborted, true)
    assert.equal(meta(file, ROLLBACK_CYCLE_KEY), undefined, '周期已清除')
    assert.equal(meta(file, ROLLBACK_PREPARED_KEY), undefined, 'prepare 校验标记随中止一并清除')
    const refused = captureThrow(() => authorizeRollback(file))
    assert.equal(refused?.phase, 'authorize')
    assert.ok(refused.details.blockers.includes('no-active-rollback-cycle'), refused.details.blockers.join(','))
    assert.ok(refused.details.blockers.includes('prepare-verification-missing'), refused.details.blockers.join(','))
    assert.equal(riskScan(file).rollbackAuthorized, false, '已中止的周期不能被授权')
    assert.throws(() => rawOutboxWrite(file), /rollback-gate/)
    raw(file, db => db.exec('DROP TRIGGER test_inject_after_gate'))

    // 场景 2：正常 prepare 后逐项破坏绑定
    const ctx = authorizedFixture(path.join(d, 'b'), { authorize: false })
    const snapPath = ctx.snapshot.path
    const marker = JSON.parse(meta(ctx.file, ROLLBACK_PREPARED_KEY))
    assert.equal(marker.cycle, ctx.cycle)
    assert.equal(marker.snapshot.sha256, ctx.snapshot.sha256)
    assert.equal(riskScan(ctx.file).rollbackPrepared.snapshotBound, true)
    assert.equal('path' in riskScan(ctx.file).rollbackPrepared, false, '风险扫描摘要不暴露本机快照路径')
    const refuse = (mutate, restore, blocker) => {
      mutate()
      const e = captureThrow(() => authorizeRollback(ctx.file))
      restore()
      assert.equal(e?.phase, 'authorize')
      assert.ok(e.details.blockers.includes(blocker), blocker + ' not in ' + e.details.blockers.join(','))
      assert.equal(riskScan(ctx.file).rollbackAuthorized, false)
    }
    refuse(() => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, JSON.stringify({ ...marker, cycle: 'rc-other' })), () => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, JSON.stringify(marker)), 'prepare-verification-cycle-mismatch')
    refuse(() => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, JSON.stringify({ ...marker, snapshot: null })), () => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, JSON.stringify(marker)), 'snapshot-binding-missing')
    refuse(() => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, JSON.stringify({ ...marker, snapshot: { ...marker.snapshot, sha256: 'f'.repeat(64) } })), () => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, JSON.stringify(marker)), 'snapshot-changed')
    refuse(() => fs.renameSync(snapPath, snapPath + '.moved'), () => fs.renameSync(snapPath + '.moved', snapPath), 'snapshot-invalid')
    refuse(() => { fs.writeFileSync(snapPath, Buffer.concat([fs.readFileSync(snapPath), Buffer.from([0])])) }, () => fs.writeFileSync(snapPath, Buffer.from(fs.readFileSync(snapPath).subarray(0, -1))), 'snapshot-changed')
    // 当前逻辑状态相对快照期望发生漂移（闸门只拦 outbox，meta 额度仍可被改动）
    refuse(() => putMeta(ctx.file, 'outbox.dayCount', '99'), () => raw(ctx.file, db => db.prepare('DELETE FROM meta WHERE key = ?').run('outbox.dayCount')), 'prepared-state-drift')
    // 恢复后可授权；重复授权幂等
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    assert.equal(authorizeRollback(ctx.file).action, 'already-authorized')
    assert.equal(riskScan(ctx.file).rollbackAuthorized, true)
  } finally { cleanup(d) }
})

test('R5-T7 B4 快照归档预算：超出数量或字节预算即拒绝新周期（不绑定新周期、不删除任何历史备份）；提高预算后可继续', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const backupDir = path.join(d, 'snap')
    const snapPath = path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')
    let store = openQqDurableStore({ dir: d, now: () => T0 })
    store.close()
    const budget = { maxArchives: 2, maxArchiveBytes: ROLLBACK_SNAPSHOT_BUDGET.maxArchiveBytes }
    const runCycle = n => {
      store = openQqDurableStore({ dir: d, now: () => T0 + n * MIN })
      assert.equal(store.enqueueOutbox({ id: 'p' + n, text: '主人，这是第 ' + n + ' 个周期的普通分享。', reason: 'life-share', at: T0 + n * MIN }).queued, true)
      store.close()
      const prep = prepareRollback(file, { backupDir, now: () => T0 + n * MIN + 1000, budget })
      assert.equal(prep.ok, true)
      assert.equal(authorizeRollback(file).action, 'authorized')
      assert.equal(reconcileRollback(file, { now: () => T0 + n * MIN + 2000 }).ok, true)
    }
    runCycle(1)
    runCycle(2)
    runCycle(3)
    assert.equal(archiveFiles(backupDir).length, 2, '前三个周期留下 2 份归档（预算上限）')
    const before = archiveFiles(backupDir).map(f => [path.basename(f), sha256File(f)]).sort()
    const currentSha = sha256File(snapPath)
    store = openQqDurableStore({ dir: d, now: () => T0 + 4 * MIN })
    assert.equal(store.enqueueOutbox({ id: 'p4', text: '主人，这是第四个周期的普通分享。', reason: 'life-share', at: T0 + 4 * MIN }).queued, true)
    store.close()
    const refused = captureThrow(() => prepareRollback(file, { backupDir, now: () => T0 + 4 * MIN + 1000, budget }))
    assert.equal(refused?.phase, 'snapshot-budget')
    assert.equal(refused.details.projected.archives, 3)
    assert.equal(refused.details.current.archives, 2)
    assert.equal(refused.details.budget.maxArchives, 2)
    assert.equal(refused.details.requiresOwnerDecision, true)
    // 拒绝发生在绑定新周期与任何归档之前：库与备份目录完全不变
    assert.equal(meta(file, ROLLBACK_CYCLE_KEY), undefined, '未绑定新周期')
    assert.equal(riskScan(file).gateArmed, false)
    assert.equal(riskScan(file).rollbackAuthorized, false)
    assert.equal(sha256File(snapPath), currentSha, '当前快照未被归档或覆盖')
    assert.deepEqual(archiveFiles(backupDir).map(f => [path.basename(f), sha256File(f)]).sort(), before, '历史备份一份未少、一字节未改')
    assert.equal(meta(file, ROLLBACK_PREPARED_KEY), undefined)
    // 字节预算同样生效
    const refusedBytes = captureThrow(() => prepareRollback(file, { backupDir, now: () => T0 + 4 * MIN + 1000, budget: { maxArchives: 99, maxArchiveBytes: 1 } }))
    assert.equal(refusedBytes?.phase, 'snapshot-budget')
    // 所有者提高预算后继续；默认预算为 7 份
    assert.equal(ROLLBACK_SNAPSHOT_BUDGET.maxArchives, 7)
    const prep3 = prepareRollback(file, { backupDir, now: () => T0 + 4 * MIN + 1000, budget: { ...budget, maxArchives: 3 } })
    assert.equal(prep3.ok, true)
    assert.equal(prep3.snapshot.reused, false)
    assert.equal(archiveFiles(backupDir).length, 3)
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d) }
})

test('R5-T8 B5 纯版本痕迹：快照后旧版仅覆盖 user_version（无其他写入）→ 迁移前核对发现并中止，痕迹不被迁移掩盖', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const store = openQqDurableStore({ dir: d, now: () => T0 })
    assert.equal(store.enqueueOutbox({ id: 'p1', text: '主人，这是待发普通分享。', reason: 'life-share', at: T0 }).queued, true)
    store.close()
    const backupDir = path.join(d, 'snap')
    let calls = 0
    const err = captureThrow(() => prepareRollback(file, {
      backupDir, now: () => { calls++; if (calls === 2) raw(file, db => db.exec('PRAGMA user_version = 1')); return T0 + MIN },
    }))
    assert.equal(err?.phase, 'stop-write')
    assert.equal(err.details.stage, 'before-migration')
    assert.deepEqual(err.details.differences.controlChanged, ['userVersion'])
    assert.equal(err.details.differences.control.live.userVersion, 1)
    assert.equal(err.details.cycleAborted, true)
    assert.equal(userVersion(file), 1, '中止发生在迁移之前，旧版痕迹保持可见')
    const risk = riskScan(file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.rollbackCycle, null)
    assert.equal(meta(file, ROLLBACK_PREPARED_KEY), undefined)
    // 快照之前已存在的旧痕迹不算窗口写入：新周期允许继续，由迁移恢复版本并告警
    const warns = []
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 2 * MIN, warn: m => warns.push(String(m)) })
    assert.equal(prep.ok, true)
    assert.equal(prep.snapshot.userVersion, 1)
    assert.equal(prep.risk.userVersion, QQ_STORE_SCHEMA_VERSION)
    assert.equal(prep.stopWrite.window.preMigrationControlMatched, true)
    assert.ok(warns.some(w => w.includes('旧版代码打开过')))
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d) }
})

test('R5-T9 核对事务内的 v3 重开与真实 openQqDurableStore 打开等价（旧版遗留 sending / 过期租约 / 已发出记录）', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const t = T0 + 40 * MIN
    const store = openQqDurableStore({ dir: d, now: () => T0 })
    for (const item of [
      { id: 'old-sending', reason: 'life-share' }, // 旧版领取后未结算的 sending（无发起标记）
      { id: 'stale-held', reason: 'life-reflection', basis: BASIS }, // 过期租约的未发起 held
      { id: 'stale-pending', reason: 'life-share' }, // 过期租约的未发起 sending
      { id: 'kept-held', reason: 'life-reflection', basis: BASIS }, // 无租约的 held，保持不动
      { id: 'plain', reason: 'life-share' }, // 旧版已发出的普通分享
      { id: 'kept-pending', reason: 'life-share' }, // 普通 pending，保持不动
    ]) assert.equal(store.enqueueOutbox({ id: item.id, text: '主人，这是 ' + item.id + ' 的正文。', reason: item.reason, basis: item.basis, at: T0 }).queued, true)
    store.close()
    assert.equal(prepareRollback(file, { backupDir: path.join(d, 'snap'), now: () => T0 + MIN }).ok, true)
    assert.equal(authorizeRollback(file).action, 'authorized')
    // 旧版运行后的形状（授权后写入）：user_version=1；一条 sending；两条过期租约；一条普通已发出
    raw(file, db => {
      db.exec('BEGIN IMMEDIATE')
      db.exec('PRAGMA user_version = 1')
      db.prepare("UPDATE outbox SET state='sending', attempts=1, lease_until=? WHERE id='old-sending'").run(T0 + 1000)
      db.prepare("UPDATE outbox SET lease_until=?, next_attempt_at=0 WHERE id='stale-held'").run(T0 + 2000)
      db.prepare("UPDATE outbox SET state='sending', lease_until=? WHERE id='stale-pending'").run(T0 + 3000)
      db.prepare("DELETE FROM outbox WHERE id='plain'")
      db.prepare("INSERT INTO outbox_seen(id, seen_at, outcome) VALUES('plain', ?, 'legacy')").run(T0 + 4000)
      db.prepare("INSERT INTO meta(key, value) VALUES('outbox.dayCount','1') ON CONFLICT(key) DO UPDATE SET value=excluded.value").run()
      db.exec('COMMIT')
    })
    const copy = path.join(d, 'copy.sqlite')
    fs.copyFileSync(file, copy)
    const canonical = f => raw(f, db => ({
      rows: db.prepare('SELECT id, state, text, attempts, next_attempt_at, lease_until, error, dispatched_at FROM outbox ORDER BY id').all(),
      seen: db.prepare('SELECT id, seen_at, outcome FROM outbox_seen ORDER BY id').all(),
      control: [Number(db.prepare('PRAGMA user_version').get().user_version), db.prepare("SELECT value FROM meta WHERE key='outbox.schemaFloor'").get()?.value],
    }))
    const canonicalBefore = canonical(copy)
    const rec = reconcileRollback(file, { now: () => t })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.oldCodeDetected, true)
    assert.equal(rec.stats.reopenedByOldCode, true)
    assert.equal(rec.stats.legacyInFlightQuarantined, 2, '旧版遗留的两条 sending 均按结果未知隔离')
    assert.equal(rec.stats.recoveredOnOpen, 1)
    assert.equal(rec.checks.heldPreserved, true)
    assert.equal(rec.checks.seenPreserved, true)
    assert.equal(rec.checks.noSilentOutboxLoss, true)
    // 对照：同一库交给真实 v3 store 打开（新版启动时的真实路径），结果逐字段一致
    assert.deepEqual(canonical(copy), canonicalBefore, '对照副本未被核对触碰')
    const real = openQqDurableStore({ dir: d, file: 'copy.sqlite', now: () => t })
    assert.equal(real.stats().reopenedByOldCode, true)
    assert.equal(real.stats().legacyInFlightQuarantined, 2)
    assert.equal(real.stats().recoveredOnOpen, 1)
    real.close()
    assert.deepEqual(canonical(file), canonical(copy))
    const byId = Object.fromEntries(canonical(file).rows.map(r => [r.id, r]))
    assert.equal(byId['old-sending'].state, 'failed'); assert.equal(byId['old-sending'].error, 'outcome-unknown'); assert.equal(byId['old-sending'].text, '')
    assert.equal(byId['stale-pending'].state, 'failed'); assert.equal(byId['stale-pending'].error, 'outcome-unknown')
    assert.equal(byId['stale-held'].state, 'held'); assert.equal(byId['stale-held'].error, 'recovered-stale-lease')
    assert.equal(byId['kept-held'].state, 'held'); assert.equal(byId['kept-held'].error, '')
    assert.equal(byId['kept-pending'].state, 'pending')
    // 核对后的库再被真实 v3 打开：不再发生任何写入
    const after = canonical(file)
    const again = openQqDurableStore({ dir: d, now: () => t + MIN })
    assert.equal(again.stats().reopenedByOldCode, false)
    assert.equal(again.stats().legacyInFlightQuarantined, 0)
    assert.equal(again.stats().recoveredOnOpen, 0)
    again.close()
    assert.deepEqual(canonical(file), after)
  } finally { cleanup(d) }
})

test('R5-T10 真实固定旧版 C08 桥：核对事务被强制结束后旧版写入仍被闸门拒绝，重跑核对通过', { skip: c08Dir ? false : '需要 R3_C08_DIR 指向固定旧版参考源' }, async t => {
  const lab = await createLab(t, { rootPrefix: 'r5-g3-c08-' })
  const v3 = await lab.openBridge('v3')
  assert.equal(v3.bridge.queueProactive('主人，这是回退前排队等待的普通分享。', { dedupeKey: 'r5-old-share' }).queued, true)
  assert.equal(v3.bridge.queueProactive(REFLECTION_TEXT, { reason: 'life-reflection', basis: BASIS }).queued, true)
  const file = v3.file
  v3.close()
  const backupDir = path.join(lab.root, 'snap')
  const prep = prepareRollback(file, { backupDir, now: () => T0 + MIN })
  assert.equal(prep.ok, true)
  assert.equal(authorizeRollback(file).action, 'authorized')
  const old = await lab.openBridge('c08')
  // 旧版桥的一次“入队 + 发送”尝试：被闸门或写锁拒绝时可能返回 not queued / 抛错，均视为未写入
  const attempt = async key => {
    let queued = null
    let error = null
    try { queued = old.bridge.queueProactive('主人，这是旧版试图新增的分享。', { dedupeKey: key }).queued } catch (e) { error = String(e?.message || e) }
    let sent = null
    try { sent = (await old.bridge.flushProactive()).sent } catch (e) { error = String(e?.message || e) }
    return { queued, sent, error }
  }
  try {
    assert.equal((await old.bridge.flushProactive()).sent, 1, '旧版发出 1 条合法普通分享')
    assert.equal(old.sent.length, 1)
    assert.equal(old.seen().length, 1)
    const outboxCount = () => raw(file, db => db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n)
    assert.equal(outboxCount(), 1, '旧版发出普通分享后只剩 held 反思')
    const child = startPausedChild(file, { stage: 'released-uncommitted' })
    try {
      await child.waitPaused()
      // 核对期间：真实旧版桥的入队/发送被拒绝（本工具持有写锁），通道无新消息
      const during = await attempt('r5-during')
      assert.notEqual(during.queued, true)
      assert.equal(during.sent, 0)
      assert.equal(old.sent.length, 1)
    } finally { await child.kill() }
    // 强制结束后：闸门武装未授权，真实旧版桥仍不能写入
    const risk = riskScan(file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.valid, true)
    const afterKill = await attempt('r5-after')
    assert.notEqual(afterKill.queued, true)
    assert.equal(afterKill.sent, 0)
    assert.match(String(afterKill.error), /rollback-gate/, '真实旧版写入被闸门触发器拒绝')
    assert.equal(old.sent.length, 1, '崩溃窗口内旧版没有发出任何新消息')
    assert.equal(outboxCount(), 1, '崩溃前后 outbox 行数不变')
    const rec = reconcileRollback(file, { now: () => T0 + 3 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
    assert.equal(riskScan(file).gateArmed, false)
    assert.equal(old.seen().length, 1, 'seen 连续')
    assert.equal(old.meta('outbox.dayCount'), '1', '额度连续')
  } finally { old.close() }
})

test('R5-T11 B2 授权绑定 prepare 状态：prepare 在武装后崩溃仍可授权（标记与闸门同事务写入）；武装前崩溃不可授权', async () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const backupDir = path.join(d, 'snap')
    let store = openQqDurableStore({ dir: d, now: () => T0 })
    assert.equal(store.enqueueOutbox({ id: 'p1', text: '主人，这是待发普通分享。', reason: 'life-share', at: T0 }).queued, true)
    store.close()
    // 武装前崩溃（快照后、迁移前进程消失）
    let calls = 0
    assert.throws(() => prepareRollback(file, { backupDir, now: () => { calls++; if (calls === 2) throw new Error('simulated-crash-before-arm'); return T0 + MIN } }), /simulated-crash-before-arm/)
    assert.equal(gateTriggerCount(file), 0)
    assert.equal(meta(file, ROLLBACK_PREPARED_KEY), undefined)
    const early = captureThrow(() => authorizeRollback(file))
    assert.equal(early?.phase, 'authorize')
    assert.ok(early.details.blockers.includes('gate-not-armed'))
    // 武装后崩溃：子进程在 'gate-armed' 阶段暂停并被强制结束
    const child = startPausedChild(file, { action: 'prepare', stage: 'gate-armed', backupDir })
    try { await child.waitPaused() } finally { await child.kill() }
    const risk = riskScan(file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, false)
    assert.ok(risk.rollbackPrepared?.cycle, '校验标记与闸门在同一事务提交')
    assert.throws(() => rawOutboxWrite(file), /rollback-gate/)
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d) }
})
