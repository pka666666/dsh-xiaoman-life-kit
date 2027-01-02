// R4-VH08-G3-R5 独立复验探针（独立于候选新增 R5 探针）
// 真实隔离 SQLite（WAL）、真实固定旧版 C08 桥、真实子进程强制结束与真实事务失败注入；
// 不联网、不外发、不触碰生产数据、不修改候选代码。
//
// 覆盖：B1 崩溃/强杀事务回滚；B2 授权绑定/过期/重复；B3 收紧失败与无闸门窗口；
//      B4 归档预算与历史备份保护；B5 迁移前版本痕迹；以及旧进程停止的工具/运维边界。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { openQqDurableStore, QQ_STORE_SCHEMA_VERSION } from '../../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'
import { createLab, resolveC08Dir } from './r4-h08-g3-r3-rollback/legacy-harness.mjs'
import {
  ROLLBACK_GATE_KEYS, ROLLBACK_CYCLE_KEY, ROLLBACK_PREPARED_KEY,
  ROLLBACK_SNAPSHOT_BUDGET, prepareRollback, authorizeRollback, reconcileRollback,
  releaseRollbackGate, riskScan, checkWriteStop,
} from '../../scripts/rollback-prepare.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const MIN = 60_000
const BASIS = '["m-ref-ind-r5","' + 'c'.repeat(64) + '"]'
const REFLECTION_TEXT = '主人，小满刚才在 life 里有了个新念头，想告诉你：R5 独立复验反思。'
const here = path.dirname(fileURLToPath(import.meta.url))
const workerPath = path.join(here, 'r4-vh08-g3-r5-independent-worker.mjs')
const c08Dir = resolveC08Dir()

const tmpDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
const raw = (file, fn, options = {}) => { const db = new DatabaseSync(file, options); try { return fn(db) } finally { db.close() } }
const meta = (file, key) => raw(file, db => db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)
const putMeta = (file, key, value) => raw(file, db => { db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value)) })
const deleteMeta = (file, key) => raw(file, db => db.prepare('DELETE FROM meta WHERE key = ?').run(key))
const gateTriggerCount = file => Number(raw(file, db => db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'outbox_rollback_gate_%'").get().n))
const sha256File = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const row = (file, id) => raw(file, db => db.prepare('SELECT * FROM outbox WHERE id = ?').get(id))
const rawInsertOutbox = (file, id = 'ind-legacy-write') => raw(file, db => db.exec(
  `INSERT INTO outbox(id,text,reason,created_at,state) VALUES('${id}','主人，这是旧版试图写入的一行。','life-share',1,'pending')`))
const archiveFiles = backupDir => fs.readdirSync(backupDir)
  .filter(name => name.includes('.stale-cycle-')).map(name => path.join(backupDir, name)).sort()

function captureThrow(fn) {
  try { fn() } catch (error) { return error }
  assert.fail('expected function to throw')
}

function seededFixture(d, { authorize = true, at = T0 } = {}) {
  const file = path.join(d, 'qq-bridge.sqlite')
  const backupDir = path.join(d, 'snap')
  const store = openQqDurableStore({ dir: d, now: () => at })
  assert.equal(store.enqueueOutbox({ id: 'p1', text: '主人，这是一条等待回退后由旧版发出的普通分享。', reason: 'life-share', at }).queued, true)
  assert.equal(store.enqueueOutbox({ id: 'r1', text: REFLECTION_TEXT, reason: 'life-reflection', basis: BASIS, at: at + 1 }).queued, true)
  store.close()
  const prep = prepareRollback(file, { backupDir, now: () => at + MIN })
  assert.equal(prep.ok, true, JSON.stringify(prep))
  if (authorize) assert.equal(authorizeRollback(file).action, 'authorized')
  return { file, backupDir, snapshot: prep.snapshot, cycle: prep.cycle.id }
}

function startPausedChild(file, { action = 'reconcile', stage = '', backupDir = '', env = {} } = {}) {
  const childEnv = {
    ...process.env, IND_ACTION: action, IND_DB: file, IND_BACKUP: backupDir, IND_PAUSE_STAGE: stage, ...env,
  }
  delete childEnv.NODE_TEST_CONTEXT
  const child = spawn(process.execPath, [workerPath], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] })
  const state = { child, out: '', errOut: '', paused: false, code: null, signal: null }
  child.stdout.on('data', chunk => { state.out += chunk; if (state.out.includes('IND_PAUSED ')) state.paused = true })
  child.stderr.on('data', chunk => { state.errOut += chunk })
  const exited = new Promise(resolve => child.on('close', (code, signal) => { state.code = code; state.signal = signal; resolve(state) }))
  return {
    child,
    get exited() { return exited },
    get out() { return state.out },
    get errOut() { return state.errOut },
    get paused() { return state.paused },
    get code() { return state.code },
    get signal() { return state.signal },
    waitPaused: async () => {
      for (let i = 0; i < 400 && !state.paused; i++) await new Promise(resolve => setTimeout(resolve, 25))
      assert.equal(state.paused, true, '子进程未到达暂停阶段: ' + state.out + state.errOut)
    },
    kill: async () => { child.kill('SIGKILL'); return exited },
  }
}

function assertArmedUnauthorized(ctx, label = '') {
  const risk = riskScan(ctx.file)
  assert.equal(risk.gateArmed, true, label + ': 闸门标志保持武装')
  assert.equal(risk.rollbackAuthorized, false, label + ': 未授权')
  assert.equal(risk.gateTriggers.present, true, label + ': 三条触发器仍在')
  assert.equal(risk.gateTriggers.valid, true, label + ': 触发器结构有效')
  assert.equal(gateTriggerCount(ctx.file), 3, label + ': 触发器数量为 3')
  assert.equal(risk.rollbackCycle, ctx.cycle, label + ': 回退周期保留')
  assert.equal(risk.rollbackPrepared?.cycle, ctx.cycle, label + ': prepare 校验标记保留')
  assert.throws(() => rawInsertOutbox(ctx.file), /rollback-gate/, label + ': 旧版写入被闸门拒绝')
  assert.equal(sha256File(ctx.snapshot.path), ctx.snapshot.sha256, label + ': 原快照未被改写')
}

test('IND-R5-01 B1 强制结束真实子进程（解除未提交/重开未提交/核对完成未提交/收紧后）：库始终回滚为武装未授权', async () => {
  for (const stage of ['released-uncommitted', 'reopened-uncommitted', 'checks-done']) {
    const d = tmpDir('r5-ind-kill-')
    try {
      const ctx = seededFixture(d)
      if (stage === 'reopened-uncommitted') {
        // 授权后旧版运行：写回 user_version=1 并留下 sending（授权阶段允许）
        raw(ctx.file, db => {
          db.exec('BEGIN IMMEDIATE')
          db.exec('PRAGMA user_version = 1')
          db.prepare("UPDATE outbox SET state='sending', attempts=attempts+1, lease_until=? WHERE id='p1'").run(T0 + 9 * MIN)
          db.exec('COMMIT')
        })
      }
      const child = startPausedChild(ctx.file, { stage, env: stage === 'reopened-uncommitted' ? {} : {} })
      try {
        await child.waitPaused()
        const visible = riskScan(ctx.file)
        assert.equal(visible.gateArmed, true, stage + ': 事务外读到的仍是武装状态')
        assert.equal(visible.rollbackAuthorized, false, stage + ': 授权已撤销')
        assert.equal(visible.gateTriggers.present, true, stage + ': 未提交解除对外不可见')
      } finally {
        await child.kill()
      }
      assert.equal(child.signal, 'SIGKILL', stage + ': 子进程被 SIGKILL 强制结束')
      assertArmedUnauthorized(ctx, stage)
      if (stage === 'reopened-uncommitted') {
        assert.equal(row(ctx.file, 'p1').state, 'sending', stage + ': 未提交的隔离被回滚')
        assert.notEqual(row(ctx.file, 'p1').text, '', stage + ': 未提交的清正文被回滚')
        const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
        assert.equal(rec.ok, true, JSON.stringify(rec.issues))
        assert.equal(rec.oldCodeDetected, true)
        assert.ok(rec.newUnknownIds.includes('p1'))
        assert.equal(row(ctx.file, 'p1').state, 'failed')
        assert.equal(row(ctx.file, 'p1').error, 'outcome-unknown')
        assert.equal(row(ctx.file, 'p1').text, '')
        assert.equal(raw(ctx.file, db => db.prepare('PRAGMA user_version').get().user_version), QQ_STORE_SCHEMA_VERSION)
      } else {
        assert.equal(row(ctx.file, 'p1').state, 'pending')
        const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
        assert.equal(rec.ok, true, JSON.stringify(rec.issues))
        assert.equal(rec.cycleClosed, true)
      }
      const after = riskScan(ctx.file)
      assert.equal(after.gateArmed, false)
      assert.equal(after.rollbackAuthorized, false)
      assert.equal(after.rollbackCycle, null)
    } finally { cleanup(d) }
  }

  // 收紧事务已提交、核对事务尚未开始：库为武装未授权，重跑可完成
  const d = tmpDir('r5-ind-tighten-')
  try {
    const ctx = seededFixture(d)
    const child = startPausedChild(ctx.file, { stage: 'tightened' })
    try { await child.waitPaused() } finally { await child.kill() }
    assert.equal(child.signal, 'SIGKILL')
    assertArmedUnauthorized(ctx, 'tightened')
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
  } finally { cleanup(d) }

  // 边界（工具不掩盖）：收紧事务提交之前被强制结束，库保持调用前“已授权”状态；
  // 该窗口只能由运维停写前置条件约束，不属于工具可保证的原子收紧范围。
  const d2 = tmpDir('r5-ind-before-tighten-')
  try {
    const ctx = seededFixture(d2)
    const child = startPausedChild(ctx.file, { env: { IND_PAUSE_NOW: '1' } })
    try { await child.waitPaused() } finally { await child.kill() }
    assert.equal(child.signal, 'SIGKILL')
    const risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, true, '尚未进入收紧事务：状态与调用前一致')
    assert.equal(risk.rollbackCycle, ctx.cycle)
    rawInsertOutbox(ctx.file, 'boundary-prewrite') // 已授权状态下旧版写入行为与调用前相同
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
  } finally { cleanup(d2) }
})

test('IND-R5-02 B1 真实固定旧版 C08 桥：核对事务强杀后旧版入队/发送仍被闸门拒绝，重跑核对完成隔离', { skip: c08Dir ? false : '需要 R3_C08_DIR 指向固定旧版参考源' }, async t => {
  const lab = await createLab(t, { rootPrefix: 'r5-ind-c08-' })
  const v3 = await lab.openBridge('v3')
  assert.equal(v3.bridge.queueProactive('主人，这是回退前排队等待的普通分享。', { dedupeKey: 'ind-r5-share' }).queued, true)
  assert.equal(v3.bridge.queueProactive(REFLECTION_TEXT, { reason: 'life-reflection', basis: BASIS }).queued, true)
  const file = v3.file
  v3.close()
  const backupDir = path.join(lab.root, 'snap')
  const prep = prepareRollback(file, { backupDir, now: () => T0 + MIN })
  assert.equal(prep.ok, true, JSON.stringify(prep))
  assert.equal(authorizeRollback(file).action, 'authorized')
  const old = await lab.openBridge('c08')
  const attempt = async key => {
    let queued = null, sent = null, error = null
    try { queued = old.bridge.queueProactive('主人，这是旧版试图新增的分享。', { dedupeKey: key }).queued } catch (e) { error = String(e?.message || e) }
    try { sent = (await old.bridge.flushProactive()).sent } catch (e) { error = String(e?.message || e) }
    return { queued, sent, error }
  }
  try {
    assert.equal((await old.bridge.flushProactive()).sent, 1, '旧版发出 1 条合法普通分享')
    assert.equal(old.sent.length, 1)
    const child = startPausedChild(file, { stage: 'checks-done' })
    try {
      await child.waitPaused()
      const during = await attempt('ind-r5-during')
      assert.notEqual(during.queued, true, '核对事务期间旧版入队不得成功')
      assert.equal(during.sent, 0, '核对事务期间旧版不得发送')
      assert.equal(old.sent.length, 1)
    } finally { await child.kill() }
    assert.equal(child.signal, 'SIGKILL')
    const risk = riskScan(file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.valid, true)
    const afterKill = await attempt('ind-r5-after')
    assert.notEqual(afterKill.queued, true)
    assert.equal(afterKill.sent, 0)
    assert.match(String(afterKill.error), /rollback-gate/, '强杀后真实旧版写入被闸门拒绝')
    assert.equal(old.sent.length, 1, '强杀窗口内旧版没有发出新消息')
    assert.equal(raw(file, db => db.prepare('SELECT COUNT(*) AS n FROM outbox').get().n), 1, '只剩 held 反思')
    const rec = reconcileRollback(file, { now: () => T0 + 3 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
    assert.equal(old.seen().length, 1, 'seen 连续')
    assert.equal(Number(old.meta('outbox.dayCount')), 1, '额度连续')
  } finally { old.close() }
})

test('IND-R5-03 [阻断] 无闸门窗口后未重新 prepare 时 authorize 必须拒绝并不得放行旧版写入', () => {
  const d = tmpDir('r5-ind-window-auth-')
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const backupDir = path.join(d, 'snap')
    const store = openQqDurableStore({ dir: d, now: () => T0 })
    assert.equal(store.enqueueOutbox({ id: 'p1', text: '主人，这是停写前已有的待发普通分享。', reason: 'life-share', at: T0 }).queued, true)
    store.close()
    const prep = prepareRollback(file, { backupDir, now: () => T0 + MIN })
    assert.equal(prep.ok, true)
    // 模拟独立解除闸门（旧核对工具崩溃/人工解除后的状态）：周期仍活动、闸门不存在
    assert.equal(releaseRollbackGate(file).ok, true)
    const rec = reconcileRollback(file, { now: () => T0 + 2 * MIN })
    assert.equal(rec.ok, false)
    assert.equal(rec.action, 'unprotected-window')
    assert.equal(rec.safeStop.requiresFreshPrepare, true)
    assert.equal(rec.unprotectedWindow.persistedFlag, true)
    const afterWindow = riskScan(file)
    assert.equal(afterWindow.gateArmed, true)
    assert.equal(afterWindow.rollbackAuthorized, false)
    assert.equal(afterWindow.unprotectedWindow, true)

    // 记录实际行为：未重新 prepare 直接调用 authorize，再尝试旧版写入
    let authOutcome = null, authError = null
    try { const a = authorizeRollback(file); authOutcome = { ok: a.ok, action: a.action } } catch (e) { authError = { phase: e.phase, blockers: e.details?.blockers, message: e.message } }
    const afterAuth = riskScan(file)
    let prepareAfterAuth = null
    if (authOutcome?.ok) {
      try { const p = prepareRollback(file, { backupDir, now: () => T0 + 3 * MIN }); prepareAfterAuth = { ok: p.ok, action: p.action, alreadyAuthorized: p.alreadyAuthorized } } catch (e) { prepareAfterAuth = { phase: e.phase, error: e.message } }
    }
    let legacyWrite = null
    try { rawInsertOutbox(file, 'window-bypass-write'); legacyWrite = { accepted: true } } catch (e) { legacyWrite = { accepted: false, error: e.message } }
    const actual = {
      authError,
      authOutcome,
      rollbackAuthorizedAfterAuth: afterAuth.rollbackAuthorized,
      unprotectedWindowAfterAuth: afterAuth.unprotectedWindow,
      prepareAfterAuth,
      legacyWrite,
    }
    assert.ok(
      authError && authError.phase === 'authorize' && (authError.blockers || []).includes('unprotected-window'),
      '无闸门窗口标记仍为真且 requiresFreshPrepare=true 时，authorize 应拒绝（如 unprotected-window 阻断）；实际 ' + JSON.stringify(actual),
    )
  } finally { cleanup(d) }
})

test('IND-R5-04 B2 授权绑定/过期/重复：周期、校验标记、快照与状态漂移均拒绝；完成或中止后旧授权不可复用；重复授权幂等', () => {
  const d = tmpDir('r5-ind-bind-')
  try {
    const ctx = seededFixture(path.join(d, 'ok'), { authorize: false })
    const markerRaw = meta(ctx.file, ROLLBACK_PREPARED_KEY)
    const marker = JSON.parse(markerRaw)
    assert.equal(marker.cycle, ctx.cycle)
    assert.equal(marker.snapshot.sha256, ctx.snapshot.sha256)
    const refuse = (mutate, restore, blocker) => {
      mutate()
      const err = captureThrow(() => authorizeRollback(ctx.file))
      restore()
      assert.equal(err?.phase, 'authorize')
      assert.ok((err.details?.blockers || []).includes(blocker), blocker + ' not in ' + JSON.stringify(err.details?.blockers))
      assert.equal(riskScan(ctx.file).rollbackAuthorized, false)
    }
    refuse(() => deleteMeta(ctx.file, ROLLBACK_CYCLE_KEY), () => putMeta(ctx.file, ROLLBACK_CYCLE_KEY, ctx.cycle), 'no-active-rollback-cycle')
    refuse(() => deleteMeta(ctx.file, ROLLBACK_PREPARED_KEY), () => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, markerRaw), 'prepare-verification-missing')
    refuse(() => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, JSON.stringify({ ...marker, cycle: 'rc-ind-other' })), () => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, markerRaw), 'prepare-verification-cycle-mismatch')
    refuse(() => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, JSON.stringify({ ...marker, snapshot: null })), () => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, markerRaw), 'snapshot-binding-missing')
    refuse(() => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, JSON.stringify({ ...marker, snapshot: { ...marker.snapshot, sha256: 'f'.repeat(64) } })), () => putMeta(ctx.file, ROLLBACK_PREPARED_KEY, markerRaw), 'snapshot-changed')
    const snapPath = ctx.snapshot.path
    refuse(() => fs.renameSync(snapPath, snapPath + '.moved'), () => fs.renameSync(snapPath + '.moved', snapPath), 'snapshot-invalid')
    refuse(() => fs.writeFileSync(snapPath, Buffer.concat([fs.readFileSync(snapPath), Buffer.from([0])])), () => fs.writeFileSync(snapPath, Buffer.from(fs.readFileSync(snapPath).subarray(0, -1))), 'snapshot-changed')
    refuse(() => putMeta(ctx.file, 'outbox.dayCount', '99'), () => deleteMeta(ctx.file, 'outbox.dayCount'), 'prepared-state-drift')

    // 恢复后授权成功；重复授权幂等；快照未变
    const shaBefore = sha256File(snapPath)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    const dup = authorizeRollback(ctx.file)
    assert.equal(dup.ok, true)
    assert.equal(dup.action, 'already-authorized')
    assert.equal(riskScan(ctx.file).rollbackAuthorized, true)
    assert.equal(sha256File(snapPath), shaBefore)
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    const expired = captureThrow(() => authorizeRollback(ctx.file))
    assert.equal(expired?.phase, 'authorize')
    assert.ok((expired.details?.blockers || []).includes('gate-not-armed'), JSON.stringify(expired.details?.blockers))
    assert.equal(riskScan(ctx.file).rollbackAuthorized, false)

    // 装闸门后窗口写入中止周期 → 授权入口必须拒绝
    const d2 = path.join(d, 'aborted')
    fs.mkdirSync(d2)
    const file2 = path.join(d2, 'qq-bridge.sqlite')
    const s2 = openQqDurableStore({ dir: d2, now: () => T0 })
    assert.equal(s2.enqueueOutbox({ id: 'p0', text: '主人，这是停写前已有的待发普通分享。', reason: 'life-share', at: T0 }).queued, true)
    s2.close()
    raw(file2, db => {
      db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run('outbox.dayCount', '1')
      db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run(ROLLBACK_GATE_KEYS.gate, '0')
      db.exec(`CREATE TRIGGER ind_inject_after_gate AFTER UPDATE OF value ON meta
        WHEN NEW.key = '${ROLLBACK_GATE_KEYS.gate}' AND NEW.value = '1'
        BEGIN UPDATE meta SET value = '9' WHERE key = 'outbox.dayCount'; END`)
    })
    const prepErr = captureThrow(() => prepareRollback(file2, { backupDir: path.join(d2, 'snap'), now: () => T0 + MIN }))
    assert.equal(prepErr?.phase, 'stop-write')
    assert.equal(prepErr.details.stage, 'after-gate')
    assert.equal(prepErr.details.cycleAborted, true)
    assert.equal(meta(file2, ROLLBACK_CYCLE_KEY), undefined)
    assert.equal(meta(file2, ROLLBACK_PREPARED_KEY), undefined)
    const refusedAfterAbort = captureThrow(() => authorizeRollback(file2))
    assert.equal(refusedAfterAbort?.phase, 'authorize')
    assert.ok((refusedAfterAbort.details?.blockers || []).includes('no-active-rollback-cycle'))
    assert.ok((refusedAfterAbort.details?.blockers || []).includes('prepare-verification-missing'))
    assert.equal(riskScan(file2).rollbackAuthorized, false)
    assert.throws(() => rawInsertOutbox(file2), /rollback-gate/)
  } finally { cleanup(d) }
})

test('IND-R5-05 B3 收紧失败与核对失败如实报告并保持保护；无闸门窗口恢复未授权闸门并拒绝关闭', () => {
  const d = tmpDir('r5-ind-fail-')
  try {
    const ctx = seededFixture(d)
    raw(ctx.file, db => {
      db.exec('BEGIN IMMEDIATE')
      db.exec('PRAGMA user_version = 1')
      db.prepare("UPDATE outbox SET state='sending', attempts=attempts+1, lease_until=? WHERE id='p1'").run(T0 + 9 * MIN)
      db.exec('COMMIT')
      db.exec("CREATE TRIGGER ind_block_reopen BEFORE UPDATE ON outbox WHEN OLD.id = 'p1' AND NEW.state = 'failed' BEGIN SELECT RAISE(ABORT, 'ind-reopen-failure'); END")
    })
    const recErr = captureThrow(() => reconcileRollback(ctx.file, { now: () => T0 + 2 * MIN }))
    assert.equal(recErr?.phase, 'reconcile')
    assert.match(String(recErr.message), /ind-reopen-failure/)
    assert.equal(recErr.details.gateRestored, true)
    assert.equal(recErr.details.failClosed, true)
    assert.equal(recErr.details.requiresManualStop, false)
    assert.equal(recErr.details.gateRestoreError, null)
    assert.equal(gateTriggerCount(ctx.file), 3)
    assertArmedUnauthorized({ ...ctx, snapshot: ctx.snapshot }, 'reconcile-failure')
    assert.equal(row(ctx.file, 'p1').state, 'sending')
    assert.notEqual(row(ctx.file, 'p1').text, '')
    raw(ctx.file, db => db.exec('DROP TRIGGER ind_block_reopen'))
    const rec = reconcileRollback(ctx.file, { now: () => T0 + 3 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.oldCodeDetected, true)

    // 第二周期：收紧事务失败时如实报告 failClosed=false / requiresManualStop=true
    const s2 = openQqDurableStore({ dir: d, now: () => T0 + 5 * MIN })
    assert.equal(s2.enqueueOutbox({ id: 'p2', text: '主人，这是第二周期的普通分享。', reason: 'life-share', at: T0 + 5 * MIN }).queued, true)
    s2.close()
    const prep2 = prepareRollback(ctx.file, { backupDir: ctx.backupDir, now: () => T0 + 6 * MIN })
    assert.equal(prep2.ok, true)
    assert.equal(authorizeRollback(ctx.file).action, 'authorized')
    const cycle2 = meta(ctx.file, ROLLBACK_CYCLE_KEY)
    raw(ctx.file, db => db.exec(`CREATE TRIGGER ind_block_tighten BEFORE UPDATE ON meta
      WHEN NEW.key = '${ROLLBACK_GATE_KEYS.authorized}' AND NEW.value = '0'
      BEGIN SELECT RAISE(ABORT, 'ind-tighten-failure'); END`))
    const tightenErr = captureThrow(() => reconcileRollback(ctx.file, { now: () => T0 + 7 * MIN }))
    assert.equal(tightenErr?.phase, 'reconcile')
    assert.match(String(tightenErr.message), /ind-tighten-failure/)
    assert.equal(tightenErr.details.failClosed, false)
    assert.equal(tightenErr.details.requiresManualStop, true)
    assert.equal(tightenErr.details.gateRestored, false)
    let risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, true, '收紧事务失败时保持调用前状态')
    assert.equal(risk.rollbackCycle, cycle2)
    assert.equal(gateTriggerCount(ctx.file), 3)
    raw(ctx.file, db => db.exec('DROP TRIGGER ind_block_tighten'))
    const rec2 = reconcileRollback(ctx.file, { now: () => T0 + 8 * MIN })
    assert.equal(rec2.ok, true, JSON.stringify(rec2.issues))
    risk = riskScan(ctx.file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)

    // 无闸门窗口：首次 reconcile 登记并恢复未授权闸门，拒绝关闭周期；重复仍拒绝
    const d3 = path.join(d, 'window')
    fs.mkdirSync(d3)
    const ctx3 = seededFixture(d3, { authorize: false })
    assert.equal(releaseRollbackGate(ctx3.file).ok, true)
    const win = reconcileRollback(ctx3.file, { now: () => T0 + 2 * MIN })
    assert.equal(win.ok, false)
    assert.equal(win.action, 'unprotected-window')
    assert.equal(win.gateRestored, true)
    assert.equal(win.safeStop.failClosed, true)
    assert.equal(win.safeStop.requiresFreshPrepare, true)
    assert.equal(win.cycleClosed, false)
    risk = riskScan(ctx3.file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(risk.unprotectedWindow, true)
    assert.throws(() => rawInsertOutbox(ctx3.file), /rollback-gate/)
    const winAgain = reconcileRollback(ctx3.file, { now: () => T0 + 3 * MIN })
    assert.equal(winAgain.ok, false)
    assert.ok(winAgain.issues.some(issue => issue.name === 'unprotected-window-detected'))
    assert.equal(winAgain.cycleClosed, false)
    assert.equal(winAgain.safeStop.requiresFreshPrepare, true)
  } finally { cleanup(d) }
})

test('IND-R5-06 B4 快照归档预算（默认 7 份 / 1 GiB）：超限拒绝新周期、不绑定新周期、不删除历史备份；提高预算后可继续', () => {
  const d = tmpDir('r5-ind-budget-')
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const backupDir = path.join(d, 'snap')
    const first = openQqDurableStore({ dir: d, now: () => T0 })
    first.close()
    const snapPath = path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')
    let knownArchiveHashes = new Map()
    const runCycle = n => {
      const store = openQqDurableStore({ dir: d, now: () => T0 + n * MIN })
      assert.equal(store.enqueueOutbox({ id: 'p' + n, text: '主人，这是第 ' + n + ' 个周期的普通分享。', reason: 'life-share', at: T0 + n * MIN }).queued, true)
      store.close()
      const prep = prepareRollback(file, { backupDir, now: () => T0 + n * MIN + 1000 })
      assert.equal(prep.ok, true, JSON.stringify(prep))
      assert.equal(prep.snapshot.reused, false)
      assert.equal(authorizeRollback(file).action, 'authorized')
      const rec = reconcileRollback(file, { now: () => T0 + n * MIN + 2000 })
      assert.equal(rec.ok, true, JSON.stringify(rec.issues))
      return prep
    }
    for (let n = 1; n <= 8; n++) {
      runCycle(n)
      const files = archiveFiles(backupDir)
      assert.equal(files.length, n - 1, '第 ' + n + ' 个周期后应有 ' + (n - 1) + ' 份归档')
      for (const [archive, hash] of knownArchiveHashes) {
        assert.ok(fs.existsSync(archive), '历史归档未被删除: ' + path.basename(archive))
        assert.equal(sha256File(archive), hash, '历史归档未被改写: ' + path.basename(archive))
      }
      const nextKnown = new Map(knownArchiveHashes)
      for (const archive of files) if (!nextKnown.has(archive)) nextKnown.set(archive, sha256File(archive))
      knownArchiveHashes = nextKnown
    }
    assert.equal(archiveFiles(backupDir).length, 7, '默认预算下 8 个周期留下 7 份归档 + 1 份当前快照')
    const s9 = openQqDurableStore({ dir: d, now: () => T0 + 9 * MIN })
    assert.equal(s9.enqueueOutbox({ id: 'p9', text: '主人，这是第 9 个周期的普通分享。', reason: 'life-share', at: T0 + 9 * MIN }).queued, true)
    s9.close()
    const beforeArchives = archiveFiles(backupDir).map(f => [path.basename(f), sha256File(f)]).sort()
    const beforeSnapSha = sha256File(snapPath)
    const refused = captureThrow(() => prepareRollback(file, { backupDir, now: () => T0 + 9 * MIN + 1000 }))
    assert.equal(refused?.phase, 'snapshot-budget')
    assert.equal(refused.details.projected.archives, 8)
    assert.equal(refused.details.current.archives, 7)
    assert.equal(refused.details.budget.maxArchives, 7)
    assert.equal(refused.details.budget.maxArchiveBytes, 1024 * 1024 * 1024)
    assert.equal(refused.details.requiresOwnerDecision, true)
    const riskBefore = riskScan(file)
    assert.equal(riskBefore.rollbackCycle, null, '预算拒绝发生在绑定新周期之前')
    assert.equal(riskBefore.rollbackPrepared, null)
    assert.equal(riskBefore.gateArmed, false)
    assert.equal(riskBefore.rollbackAuthorized, false)
    assert.equal(sha256File(snapPath), beforeSnapSha, '当前快照未被归档/覆盖')
    assert.deepEqual(archiveFiles(backupDir).map(f => [path.basename(f), sha256File(f)]).sort(), beforeArchives, '历史备份一份未少、一字节未改')
    assert.deepEqual(fs.readdirSync(backupDir).filter(n => n.includes('.tmp-')), [])

    // 所有者显式提高预算后可继续；历史归档仍原样保留
    const prep9 = prepareRollback(file, { backupDir, now: () => T0 + 9 * MIN + 1000, budget: { ...ROLLBACK_SNAPSHOT_BUDGET, maxArchives: 8 } })
    assert.equal(prep9.ok, true, JSON.stringify(prep9))
    assert.equal(prep9.snapshot.reused, false)
    assert.equal(archiveFiles(backupDir).length, 8)
    for (const [name, hash] of beforeArchives) {
      assert.equal(sha256File(path.join(backupDir, name)), hash, '提高预算后历史归档仍未被改写: ' + name)
    }
    assert.equal(authorizeRollback(file).action, 'authorized')
    assert.equal(reconcileRollback(file, { now: () => T0 + 9 * MIN + 2000 }).ok, true)

    // 字节预算同样先于绑定新周期拒绝
    const s10 = openQqDurableStore({ dir: d, now: () => T0 + 10 * MIN })
    assert.equal(s10.enqueueOutbox({ id: 'p10', text: '主人，这是第 10 个周期的普通分享。', reason: 'life-share', at: T0 + 10 * MIN }).queued, true)
    s10.close()
    const beforeByte = archiveFiles(backupDir).map(f => [path.basename(f), sha256File(f)]).sort()
    const refusedBytes = captureThrow(() => prepareRollback(file, { backupDir, now: () => T0 + 10 * MIN + 1000, budget: { maxArchives: 99, maxArchiveBytes: 1 } }))
    assert.equal(refusedBytes?.phase, 'snapshot-budget')
    assert.equal(refusedBytes.details.projected.bytes > 1, true)
    assert.equal(riskScan(file).rollbackCycle, null)
    assert.deepEqual(archiveFiles(backupDir).map(f => [path.basename(f), sha256File(f)]).sort(), beforeByte)
  } finally { cleanup(d) }
})

test('IND-R5-07 B5 迁移前版本/结构痕迹：快照后纯 user_version 或 schemaFloor 变化即中止且不被迁移掩盖；快照前旧痕迹允许迁移并告警', () => {
  const seed = d => {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openQqDurableStore({ dir: d, now: () => T0 })
    assert.equal(s.enqueueOutbox({ id: 'p1', text: '主人，这是待发普通分享。', reason: 'life-share', at: T0 }).queued, true)
    s.close()
    return file
  }
  // 纯 user_version 覆盖
  const d1 = tmpDir('r5-ind-ver-')
  try {
    const file = seed(d1)
    const backupDir = path.join(d1, 'snap')
    let calls = 0
    const err = captureThrow(() => prepareRollback(file, {
      backupDir, now: () => { calls++; if (calls === 2) raw(file, db => db.exec('PRAGMA user_version = 1')); return T0 + MIN },
    }))
    assert.equal(err?.phase, 'stop-write')
    assert.equal(err.details.stage, 'before-migration')
    assert.deepEqual(err.details.differences.controlChanged, ['userVersion'])
    assert.equal(err.details.differences.control.live.userVersion, 1)
    assert.equal(err.details.differences.control.snapshot.userVersion, QQ_STORE_SCHEMA_VERSION)
    assert.equal(err.details.cycleAborted, true)
    const snap = err.details.snapshot
    assert.equal(raw(snap.path, db => db.prepare('PRAGMA user_version').get().user_version), QQ_STORE_SCHEMA_VERSION)
    const risk = riskScan(file)
    assert.equal(risk.userVersion, 1, '旧版痕迹保持可见')
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.rollbackCycle, null)
    assert.equal(meta(file, ROLLBACK_PREPARED_KEY), undefined)
    const authErr = captureThrow(() => authorizeRollback(file))
    assert.equal(authErr?.phase, 'authorize')
    assert.equal(riskScan(file).rollbackAuthorized, false)
    // 新周期按当前状态重新拍快照，迁移恢复 v3 并告警
    const warns = []
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 2 * MIN, warn: m => warns.push(String(m)) })
    assert.equal(prep.ok, true)
    assert.equal(prep.snapshot.userVersion, 1)
    assert.equal(prep.risk.userVersion, QQ_STORE_SCHEMA_VERSION)
    assert.ok(warns.some(m => m.includes('旧版代码打开过')))
    assert.equal(authorizeRollback(file).action, 'authorized')
    assert.equal(reconcileRollback(file, { now: () => T0 + 3 * MIN }).ok, true)
  } finally { cleanup(d1) }

  // 纯 schemaFloor 删除
  const d2 = tmpDir('r5-ind-floor-')
  try {
    const file = seed(d2)
    const backupDir = path.join(d2, 'snap')
    let calls = 0
    const err = captureThrow(() => prepareRollback(file, {
      backupDir, now: () => { calls++; if (calls === 2) raw(file, db => db.prepare("DELETE FROM meta WHERE key = 'outbox.schemaFloor'").run()); return T0 + MIN },
    }))
    assert.equal(err?.phase, 'stop-write')
    assert.equal(err.details.stage, 'before-migration')
    assert.deepEqual(err.details.differences.controlChanged, ['schemaFloor'])
    assert.equal(err.details.differences.control.live.schemaFloor, 0)
    assert.equal(err.details.differences.control.snapshot.schemaFloor, QQ_STORE_SCHEMA_VERSION)
    assert.equal(err.details.cycleAborted, true)
    assert.equal(riskScan(file).schemaFloor, 0)
    assert.equal(riskScan(file).gateArmed, false)
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 2 * MIN })
    assert.equal(prep.ok, true, JSON.stringify(prep))
    assert.equal(prep.risk.schemaFloor, QQ_STORE_SCHEMA_VERSION)
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d2) }

  // 快照前已存在的旧痕迹不算窗口写入：新快照记录 uv=1 后迁移修复并告警
  const d3 = tmpDir('r5-ind-preexisting-')
  try {
    const file = seed(d3)
    raw(file, db => db.exec('PRAGMA user_version = 1'))
    const warns = []
    const prep = prepareRollback(file, { backupDir: path.join(d3, 'snap'), now: () => T0 + MIN, warn: m => warns.push(String(m)) })
    assert.equal(prep.ok, true, JSON.stringify(prep))
    assert.equal(prep.snapshot.userVersion, 1)
    assert.equal(prep.risk.userVersion, QQ_STORE_SCHEMA_VERSION)
    assert.ok(warns.some(m => m.includes('旧版代码打开过')))
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d3) }
})

test('IND-R5-08 准备阶段失败与强杀恢复：武装前事务失败不授权、修复后复用快照并成功；武装后强杀保持武装未授权且可授权', async () => {
  const d = tmpDir('r5-ind-prepare-')
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const backupDir = path.join(d, 'snap')
    const store = openQqDurableStore({ dir: d, now: () => T0 })
    assert.equal(store.enqueueOutbox({ id: 'p1', text: '主人，这是待发普通分享。', reason: 'life-share', at: T0 }).queued, true)
    store.close()
    raw(file, db => db.exec(`CREATE TRIGGER ind_block_gate_insert BEFORE INSERT ON meta
      WHEN NEW.key = 'outbox.rollbackGate'
      BEGIN SELECT RAISE(ABORT, 'ind-gate-insert-fail'); END`))
    const err = captureThrow(() => prepareRollback(file, { backupDir, now: () => T0 + MIN }))
    assert.equal(err?.phase, 'gate')
    assert.match(String(err.message), /ind-gate-insert-fail/)
    let risk = riskScan(file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.gateTriggers.present, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.rollbackPrepared, null)
    assert.ok(typeof risk.rollbackCycle === 'string' && risk.rollbackCycle.length > 0)
    const snapPath = path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')
    assert.ok(fs.existsSync(snapPath))
    const snapSha = sha256File(snapPath)
    const authRefused = captureThrow(() => authorizeRollback(file))
    assert.equal(authRefused?.phase, 'authorize')
    assert.ok((authRefused.details?.blockers || []).includes('gate-not-armed'))
    assert.ok((authRefused.details?.blockers || []).includes('gate-triggers-missing-or-invalid'))
    assert.equal(riskScan(file).rollbackAuthorized, false)

    raw(file, db => db.exec('DROP TRIGGER ind_block_gate_insert'))
    const prep2 = prepareRollback(file, { backupDir, now: () => T0 + 2 * MIN })
    assert.equal(prep2.ok, true, JSON.stringify(prep2))
    assert.equal(prep2.snapshot.reused, true, '失败后重跑同周期复用原快照')
    assert.equal(prep2.snapshot.sha256, snapSha)
    assert.equal(authorizeRollback(file).action, 'authorized')
    assert.equal(reconcileRollback(file, { now: () => T0 + 3 * MIN }).ok, true)

    // 新周期：prepare 武装后子进程暂停并被强制结束 → 武装未授权、标记已落库、可继续授权
    const store2 = openQqDurableStore({ dir: d, now: () => T0 + 4 * MIN })
    assert.equal(store2.enqueueOutbox({ id: 'p2', text: '主人，这是第二周期普通分享。', reason: 'life-share', at: T0 + 4 * MIN }).queued, true)
    store2.close()
    const child = startPausedChild(file, { action: 'prepare', stage: 'gate-armed', backupDir })
    try { await child.waitPaused() } finally { await child.kill() }
    assert.equal(child.signal, 'SIGKILL')
    risk = riskScan(file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(gateTriggerCount(file), 3)
    assert.ok(typeof risk.rollbackCycle === 'string' && risk.rollbackCycle.length > 0)
    assert.equal(risk.rollbackPrepared?.cycle, risk.rollbackCycle)
    assert.throws(() => rawInsertOutbox(file), /rollback-gate/)
    assert.equal(authorizeRollback(file).action, 'authorized')
    assert.equal(reconcileRollback(file, { now: () => T0 + 5 * MIN }).ok, true)
  } finally { cleanup(d) }
})

test('IND-R5-09 工具/运维边界：checkWriteStop 不证明旧进程停止；空闲真实旧版桥存在时 prepare→authorize→reconcile 可完成，核对后未停止旧桥仍能写入并发送', { skip: c08Dir ? false : '需要 R3_C08_DIR 指向固定旧版参考源' }, async t => {
  const lab = await createLab(t, { rootPrefix: 'r5-ind-boundary-' })
  const v3 = await lab.openBridge('v3')
  assert.equal(v3.bridge.queueProactive('主人，这是回退前排队等待的普通分享。', { dedupeKey: 'ind-boundary-1' }).queued, true)
  const file = v3.file
  v3.close()
  const old = await lab.openBridge('c08') // 旧进程保持打开（空闲）
  try {
    assert.equal(old.db(db => db.prepare('PRAGMA user_version').get().user_version), 1, '旧版打开即写回 uv=1')
    const stop = checkWriteStop(file)
    assert.equal(stop.ok, true, '空闲旧连接不持有写锁，瞬时探测仍成功')
    assert.equal(stop.provesProcessesStopped, false, '显式声明不证明旧进程已停止')
    assert.equal(stop.scope, 'instantaneous-write-lock-check')
    const prep = prepareRollback(file, { backupDir: path.join(lab.root, 'snap'), now: () => T0 + MIN })
    assert.equal(prep.ok, true, JSON.stringify(prep))
    assert.equal(prep.stopWrite.provesProcessesStopped, false)
    assert.equal(prep.snapshot.userVersion, 1, '空闲旧进程打开痕迹被快照记录，未被视为停写变量证明')
    assert.ok(prep.migration.warns.some(m => m.includes('旧版代码打开过')))
    assert.equal(authorizeRollback(file).action, 'authorized')
    assert.equal((await old.bridge.flushProactive()).sent, 1)
    assert.equal(old.sent.length, 1)
    const rec = reconcileRollback(file, { now: () => T0 + 2 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.cycleClosed, true)
    // 工具无法停止旧进程：若运维未实际停止，旧桥仍可写入并在冷却后发送
    const queued = old.bridge.queueProactive('主人，这是旧版进程未实际停止时在核对后写入的新分享。', { dedupeKey: 'ind-boundary-2' })
    assert.equal(queued.queued, true, '核对成功后闸门已移除，未停止的旧进程仍可入队')
    lab.advance(10 * MIN)
    const flushed = await old.bridge.flushProactive()
    assert.equal(flushed.sent, 1, '未停止的旧进程仍可发送')
    assert.equal(old.sent.length, 2)
    assert.equal(old.seen().length, 2)
  } finally { old.close() }
})
