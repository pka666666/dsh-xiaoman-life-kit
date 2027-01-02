// R4-H08-G3-R4 回退机制完善：回退周期/快照绑定、停写窗口边界、再升级失败安全停留、
// 多周期与并发真实隔离 SQLite 探针（l0：不联网、不外发、不触碰生产数据）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { openQqDurableStore, QQ_STORE_SCHEMA_VERSION } from '../../../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'
import {
  ROLLBACK_GATE_KEYS, ROLLBACK_GATE_TRIGGERS, prepareRollback, authorizeRollback, reconcileRollback, releaseRollbackGate,
  riskScan, handoverBlockers, checkWriteStop, snapshotDatabase, migrateDatabase, settleInflightDatabase, armRollbackGate,
  RollbackError,
} from '../../../scripts/rollback-prepare.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const MIN = 60_000
const BASIS = '["m-ref-1","' + 'a'.repeat(64) + '"]'
const REFLECTION_TEXT = '主人，小满刚才在 life 里有了个新念头，想告诉你：窗台上的薄荷长出了新叶子。'
const CYCLE_KEY = 'outbox.rollbackCycle'
const here = path.dirname(fileURLToPath(import.meta.url))

const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'r4-g3-rollback-'))
const cleanup = d => { try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* ignore */ } }
const raw = (file, fn) => { const db = new DatabaseSync(file); try { return fn(db) } finally { db.close() } }
const sha256File = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const rawMeta = (file, key) => raw(file, db => db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value)
const rawIds = file => raw(file, db => db.prepare('SELECT id FROM outbox ORDER BY id ASC').all().map(row => String(row.id)))
const rawRow = (file, id) => raw(file, db => db.prepare('SELECT * FROM outbox WHERE id = ?').get(id))
const userVersion = file => raw(file, db => Number(db.prepare('PRAGMA user_version').get()?.user_version || 0))
const triggerNames = file => raw(file, db => db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name").all().map(row => row.name))
const openStore = (d, at = T0) => openQqDurableStore({ dir: d, now: () => at })

function captureThrow(fn) {
  try { fn() } catch (error) { return error }
  assert.fail('expected function to throw')
}
function markPhase(err, phase) {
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

function v2Fixture(d) {
  return createV2Db(d, {
    rows: [
      { id: 'normal-pending', text: '主人，这是一条回退前排队等待的普通分享。', reason: 'life-share', created_at: T0 + 1 },
      { id: 'r-pending', text: REFLECTION_TEXT, reason: 'life-reflection', created_at: T0 + 2, basis: BASIS },
      { id: 'legacy-unbound', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：旧版无依据反思。', reason: 'life-reflection', created_at: T0 + 3 },
      { id: 'v2-sending', text: '主人，小满刚才在 life 里有了个新念头，想告诉你：旧版在途反思。', reason: 'life-reflection', created_at: T0 + 4, state: 'sending', attempts: 1, last_attempt_at: T0 + 10, lease_until: 5000, basis: BASIS },
    ],
    seen: [{ id: 'old-seen', seen_at: T0 - 2000, outcome: 'sent' }],
    meta: { 'outbox.day': '2026-12-30', 'outbox.dayCount': '1', 'outbox.lastSentAt': String(T0 - 3600_000), 'outbox.lastAttemptAt': String(T0 - 3600_000) },
  })
}

const workerPath = path.join(here, 'rollback-child-worker.mjs')

function runChild(action, file, backupDir) {
  return new Promise(resolve => {
    const env = { ...process.env, R4_ACTION: action, R4_DB: file, R4_BACKUP: backupDir }
    delete env.NODE_TEST_CONTEXT
    const child = spawn(process.execPath, [workerPath], {
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    let errOut = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { errOut += chunk })
    child.on('error', error => resolve({ code: -1, out, errOut: errOut + String(error?.stack || error), parsed: null }))
    child.on('close', code => {
      let parsed = null
      try { parsed = JSON.parse(out.trim().split(/\r?\n/).pop()) } catch { /* keep null */ }
      resolve({ code, out, errOut, parsed })
    })
  })
}

test('R4-T1 快照按回退周期绑定：同周期重试复用原快照；reconcile 后新周期新拍当前状态并归档旧快照', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    let s = openStore(d, T0)
    assert.equal(s.enqueueOutbox({ id: 'a', text: '主人，这是周期一已有数据。', reason: 'life-share', at: T0 }).queued, true)
    s.close()
    const backupDir = path.join(d, 'snapshots')
    const snapPath = path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')
    const first = snapshotDatabase(file, snapPath)
    assert.equal(first.reused, false)
    assert.equal(first.userVersion, QQ_STORE_SCHEMA_VERSION)
    const cycle1 = rawMeta(file, CYCLE_KEY)
    assert.ok(typeof cycle1 === 'string' && cycle1.length > 0, '拍快照时绑定回退周期')
    assert.equal(rawMeta(snapPath, CYCLE_KEY), cycle1, '快照内嵌同一周期标识')
    // 同周期内重复调用：复用原快照（崩溃重试语义）
    const second = snapshotDatabase(file, snapPath)
    assert.equal(second.reused, true)
    assert.equal(second.sha256, first.sha256)
    assert.deepEqual(rawIds(snapPath), ['a'])
    const prep1 = prepareRollback(file, { backupDir, now: () => T0 + MIN })
    assert.equal(prep1.ok, true)
    assert.equal(prep1.snapshot.reused, true)
    assert.equal(prep1.snapshot.sha256, first.sha256)
    assert.equal(prep1.cycle.id, cycle1)
    assert.equal(authorizeRollback(file).action, 'authorized')
    const rec1 = reconcileRollback(file, { now: () => T0 + 2 * MIN })
    assert.equal(rec1.ok, true, JSON.stringify(rec1.issues))
    assert.equal(rec1.cycleClosed, true)
    assert.equal(rawMeta(file, CYCLE_KEY), undefined, 'reconcile 成功后关闭回退周期')
    // 周期二：新增数据后再次 prepare 必须新拍当前状态（旧快照只有 a，当前库 a+b）
    s = openStore(d, T0 + 3 * MIN)
    assert.equal(s.enqueueOutbox({ id: 'b', text: '主人，这是第二个回退周期新增的数据。', reason: 'life-share', at: T0 + 3 * MIN }).queued, true)
    s.close()
    const prep2 = prepareRollback(file, { backupDir, now: () => T0 + 4 * MIN })
    assert.equal(prep2.ok, true)
    assert.equal(prep2.snapshot.reused, false, '新周期必须新拍快照，不得复用旧周期快照')
    assert.notEqual(prep2.snapshot.sha256, first.sha256)
    assert.equal(prep2.snapshot.path, snapPath)
    assert.deepEqual(rawIds(snapPath), ['a', 'b'], '新周期快照必须对应当前库状态')
    const archived = fs.readdirSync(backupDir).filter(n => n !== path.basename(snapPath)).map(n => path.join(backupDir, n))
    assert.ok(archived.some(f => sha256File(f) === first.sha256), '旧周期快照归档保留且内容不变')
    assert.ok(archived.some(f => path.basename(f).includes(cycle1)), '归档文件名带旧周期标识')
    assert.deepEqual(fs.readdirSync(backupDir).filter(n => n.includes('.tmp-')), [])
  } finally { cleanup(d) }
})

test('R4-T2 同周期崩溃中断重试保留原始快照（快照后崩溃/结算后/闸门武装未授权重跑）', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openStore(d, T0)
    assert.equal(s.enqueueOutbox({ id: 'n1', text: '主人，这是待发普通分享。', reason: 'life-share', at: T0 }).queued, true)
    assert.equal(s.claimNextOutbox({ at: T0 + 10 }).id, 'n1')
    assert.equal(s.markOutboxDispatched('n1', { at: T0 + 11 }), true)
    assert.equal(s.enqueueOutbox({ id: 'r1', text: REFLECTION_TEXT, reason: 'life-reflection', basis: BASIS, at: T0 + 20 }).queued, true)
    s.close()
    const backupDir = path.join(d, 'snap')
    const snapPath = path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')
    // 模拟快照完成后立即崩溃（第二次取 now 时进程消失）
    let calls = 0
    const crash = captureThrow(() => prepareRollback(file, {
      backupDir,
      now: () => { calls++; if (calls === 2) throw new Error('simulated-crash-after-snapshot'); return T0 + 1000 },
    }))
    assert.match(String(crash?.message), /simulated-crash-after-snapshot/)
    assert.equal(fs.existsSync(snapPath), true)
    const snapSha = sha256File(snapPath)
    assert.deepEqual(rawIds(snapPath), ['n1', 'r1'])
    assert.equal(rawMeta(file, ROLLBACK_GATE_KEYS.gate), undefined)
    assert.equal(riskScan(file).rollbackAuthorized, false)
    // 同周期重试：复用原快照，原始 v3 状态（sending dispatched>0 / held）未被覆盖
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 2 * MIN })
    assert.equal(prep.ok, true)
    assert.equal(prep.snapshot.reused, true)
    assert.equal(prep.snapshot.sha256, snapSha)
    assert.deepEqual(rawIds(snapPath), ['n1', 'r1'])
    const snapRow = rawRow(snapPath, 'n1')
    assert.equal(snapRow.state, 'sending')
    assert.ok(Number(snapRow.dispatched_at) > 0)
    assert.notEqual(snapRow.text, '', '原快照必须仍是迁移前状态')
    assert.equal(prep.risk.heldReflections, 1)
    assert.equal(prep.risk.inflightDispatched, 0)
    assert.equal(prep.settlement.quarantinedUnknown, 1)
    // 已结算/已装闸门未授权后再次重跑：幂等且仍复用同一快照
    const prepAgain = prepareRollback(file, { backupDir, now: () => T0 + 3 * MIN })
    assert.equal(prepAgain.ok, true)
    assert.equal(prepAgain.action, 'prepared')
    assert.equal(prepAgain.snapshot.reused, true)
    assert.equal(prepAgain.snapshot.sha256, snapSha)
    assert.equal(triggerNames(file).length, 3)
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d) }
})

test('R4-T3 停写探测语义：checkWriteStop 显式声明只证明瞬时写锁；空闲连接存在时 prepare 不冒充旧进程已停止', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openStore(d, T0)
    assert.equal(s.enqueueOutbox({ id: 'p1', text: '主人，这是空闲连接期间的待发。', reason: 'life-share', at: T0 }).queued, true)
    s.close()
    const idle = new DatabaseSync(file)
    try {
      const stop = checkWriteStop(file)
      assert.equal(stop.ok, true)
      assert.equal(stop.writeLockAcquired, true)
      assert.equal(stop.provesProcessesStopped, false)
      assert.equal(stop.provesNewActionsStopped, false)
      assert.equal(stop.scope, 'instantaneous-write-lock-check')
      assert.ok(String(stop.limitation).includes('停写'))
      const prep = prepareRollback(file, { backupDir: path.join(d, 'snap'), now: () => T0 + MIN })
      assert.equal(prep.ok, true)
      assert.equal(prep.stopWrite.provesProcessesStopped, false)
      assert.equal(prep.stopWrite.lockCheck.ok, true)
      assert.equal(prep.stopWrite.lockCheck.provesProcessesStopped, false)
      assert.equal(prep.stopWrite.window.postSettlementStateMatched, true)
      assert.equal(prep.stopWrite.window.postGateStateMatched, true)
      assert.equal(prep.stopWrite.scope, 'instantaneous-write-lock-probe-plus-window-write-detection')
    } finally { idle.close() }
    const holder = new DatabaseSync(file)
    holder.exec('BEGIN IMMEDIATE')
    try {
      const err = captureThrow(() => checkWriteStop(file, { timeout: 50 }))
      markPhase(err, 'stop-write')
    } finally { holder.exec('ROLLBACK'); holder.close() }
  } finally { cleanup(d) }
})

test('R4-T4 停写窗口（快照后新写入）：prepare 拒绝且不装闸门，中止本周期；停写恢复后新周期按当前状态成功', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openStore(d, T0)
    assert.equal(s.enqueueOutbox({ id: 'p0', text: '主人，这是停写前已有的待发。', reason: 'life-share', at: T0 }).queued, true)
    s.close()
    const backupDir = path.join(d, 'snap')
    const snapPath = path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')
    let calls = 0
    const err = captureThrow(() => prepareRollback(file, {
      backupDir,
      now: () => {
        calls++
        if (calls === 2) {
          raw(file, db => {
            db.exec('BEGIN IMMEDIATE')
            db.prepare("INSERT INTO outbox(id,text,reason,created_at,state,basis,dispatched_at) VALUES(?,?,?,?,?,?,?)")
              .run('after-stop', '主人，这是停写检查之后才产生的新动作。', 'life-share', T0 + 5, 'pending', '', 0)
            db.exec('COMMIT')
          })
        }
        return T0 + 1000
      },
    }))
    markPhase(err, 'stop-write')
    assert.equal(err.details.stage, 'after-settlement')
    assert.deepEqual(err.details.differences.outbox.addedIds, ['after-stop'])
    assert.equal(err.details.cycleAborted, true)
    const risk = riskScan(file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.present, false)
    assert.equal(triggerNames(file).length, 0)
    assert.equal(rawMeta(file, CYCLE_KEY), undefined, '停写窗口被破坏后周期绑定已解除')
    assert.equal(fs.existsSync(snapPath), true, '快照文件保留作审计')
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 2 * MIN })
    assert.equal(prep.ok, true)
    assert.equal(prep.snapshot.reused, false, '新周期必须新拍当前状态')
    assert.deepEqual(rawIds(prep.snapshot.path), ['after-stop', 'p0'])
    assert.equal(prep.risk.normalPending, 2)
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d) }
})

test('R4-T5 停写窗口（旧版窗口内外发并覆盖版本痕迹）：迁移前版本痕迹检查即中止，拒绝装闸门，不伪造交接', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openStore(d, T0)
    assert.equal(s.enqueueOutbox({ id: 'p-window', text: '主人，这是旧进程在 prepare 窗口外发的待发。', reason: 'life-share', at: T0 }).queued, true)
    s.close()
    const backupDir = path.join(d, 'snap')
    const snapPath = path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')
    let calls = 0
    const firstWarns = []
    const err = captureThrow(() => prepareRollback(file, {
      backupDir,
      warn: message => { firstWarns.push(String(message)) },
      now: () => {
        calls++
        if (calls === 2) {
          raw(file, db => {
            db.exec('BEGIN IMMEDIATE')
            db.prepare("DELETE FROM outbox WHERE id = 'p-window'").run()
            db.prepare("INSERT OR IGNORE INTO outbox_seen(id,seen_at,outcome) VALUES('p-window', ?, 'legacy')").run(T0 + 50)
            const put = db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
            put.run('outbox.lastSentAt', String(T0 + 50))
            put.run('outbox.lastAttemptAt', String(T0 + 50))
            put.run('outbox.day', '2026-12-30')
            put.run('outbox.dayCount', '1')
            db.exec('PRAGMA user_version = 1')
            db.exec('COMMIT')
          })
        }
        return T0 + MIN
      },
    }))
    markPhase(err, 'stop-write')
    // R5：旧版在同一窗口写回 user_version=1。迁移前的版本痕迹检查先于结算后比对发现并中止，
    // 痕迹不再被随后的 v3 迁移恢复所掩盖（旧断言为 after-settlement 阶段才中止）。
    assert.equal(err.details.stage, 'before-migration')
    assert.deepEqual(err.details.differences.controlChanged, ['userVersion'])
    assert.equal(err.details.differences.control.live.userVersion, 1)
    assert.equal(err.details.differences.control.snapshot.userVersion, QQ_STORE_SCHEMA_VERSION)
    assert.equal(err.details.cycleAborted, true)
    const risk = riskScan(file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.userVersion, 1, '中止发生在迁移之前，旧版覆盖的版本痕迹保持可见，不被迁移恢复掩盖')
    assert.equal(rawMeta(file, CYCLE_KEY), undefined)
    assert.deepEqual(rawIds(snapPath), ['p-window'], '原快照保留窗口前状态')
    assert.deepEqual(firstWarns, [], '未进入迁移，不产生迁移告警')
    // 新周期：快照记录的是当前（已被旧版覆盖的）版本，迁移前不再有新的覆盖 → 允许继续，由迁移恢复 v3
    const secondWarns = []
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 2 * MIN, warn: message => secondWarns.push(String(message)) })
    assert.equal(prep.ok, true)
    assert.equal(prep.snapshot.reused, false)
    assert.equal(prep.snapshot.userVersion, 1, '新周期快照如实记录迁移前的旧版版本痕迹')
    assert.deepEqual(rawIds(prep.snapshot.path), [], '新周期快照对应当前库状态（行已发出）')
    assert.equal(raw(prep.snapshot.path, db => db.prepare("SELECT COUNT(*) AS n FROM outbox_seen WHERE id = 'p-window'").get().n), 1)
    assert.equal(prep.risk.quarantinedUnknown, 0)
    assert.equal(prep.risk.userVersion, QQ_STORE_SCHEMA_VERSION, '新周期迁移把旧版覆盖的版本恢复为 v3')
    assert.ok(secondWarns.some(message => message.includes('旧版代码打开过')), '迁移告警中可见旧版代码打开痕迹')
    assert.equal(rawMeta(file, 'outbox.dayCount'), '1', '额度变化保留（不伪造也不丢失）')
    assert.equal(rawMeta(file, 'outbox.lastSentAt'), String(T0 + 50))
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d) }
})

test('R4-T6 停写窗口（停写探测与快照之间）：通过 meta 触发器注入写入 → 快照前指纹比对发现并中止', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openStore(d, T0)
    assert.equal(s.enqueueOutbox({ id: 'p0', text: '主人，这是已有待发。', reason: 'life-share', at: T0 }).queued, true)
    s.close()
    raw(file, db => db.exec(`CREATE TRIGGER test_inject_window AFTER INSERT ON meta WHEN NEW.key = '${CYCLE_KEY}'
      BEGIN INSERT INTO outbox(id,text,reason,created_at,state,basis,dispatched_at) VALUES('meta-injected','主人，这是周期绑定注入的写入。','life-share',${T0 + 5},'pending','',0); END`))
    const backupDir = path.join(d, 'snap')
    const err = captureThrow(() => prepareRollback(file, { backupDir, now: () => T0 + MIN }))
    markPhase(err, 'stop-write')
    assert.equal(err.details.stage, 'before-snapshot')
    assert.deepEqual(err.details.differences.outbox.addedIds, ['meta-injected'])
    assert.equal(err.details.cycleAborted, true)
    const risk = riskScan(file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(rawMeta(file, CYCLE_KEY), undefined)
    assert.equal(triggerNames(file).includes('test_inject_window'), true)
    raw(file, db => db.exec('DROP TRIGGER test_inject_window'))
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 2 * MIN })
    assert.equal(prep.ok, true)
    assert.equal(prep.snapshot.reused, false)
    assert.deepEqual(rawIds(prep.snapshot.path), ['meta-injected', 'p0'])
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d) }
})

test('R4-T7 再升级重开失败安全停留：自动恢复未授权闸门（fail-closed）、保留周期与原快照；修复后可完成 reconcile', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openStore(d, T0)
    assert.equal(s.enqueueOutbox({ id: 'p1', text: '主人，这是旧版可能领取的普通分享。', reason: 'life-share', at: T0 }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'r1', text: REFLECTION_TEXT, reason: 'life-reflection', basis: BASIS, at: T0 + 1 }).queued, true)
    s.close()
    const backupDir = path.join(d, 'snap')
    const prep = prepareRollback(file, { backupDir, now: () => T0 + MIN })
    assert.equal(prep.ok, true)
    assert.equal(authorizeRollback(file).action, 'authorized')
    const cycleId = rawMeta(file, CYCLE_KEY)
    const snapSha = sha256File(prep.snapshot.path)
    // 模拟旧版运行：user_version 被改回 1，并留下未结算 sending
    raw(file, db => {
      db.exec('BEGIN IMMEDIATE')
      db.exec('PRAGMA user_version = 1')
      db.prepare("UPDATE outbox SET state='sending', attempts=attempts+1, lease_until=? WHERE id='p1'").run(T0 + 9 * MIN)
      db.exec('COMMIT')
    })
    raw(file, db => db.exec("CREATE TRIGGER test_block_reopen BEFORE UPDATE ON outbox WHEN OLD.id = 'p1' AND NEW.state = 'failed' BEGIN SELECT RAISE(ABORT, 'simulated-reopen-failure'); END"))
    const err = captureThrow(() => reconcileRollback(file, { now: () => T0 + 2 * MIN }))
    markPhase(err, 'reconcile')
    assert.equal(err.details.gateRestored, true)
    assert.equal(err.details.gateRestoreError, null)
    let risk = riskScan(file)
    assert.equal(risk.gateArmed, true, '重开失败后闸门自动恢复武装')
    assert.equal(risk.rollbackAuthorized, false, '恢复后的闸门未授权 fail-closed')
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(rawMeta(file, ROLLBACK_GATE_KEYS.authorized), '0')
    assert.equal(rawMeta(file, CYCLE_KEY), cycleId, '回退周期保留')
    assert.equal(sha256File(prep.snapshot.path), snapSha, '原快照保留')
    const row = rawRow(file, 'p1')
    assert.equal(row.state, 'sending')
    assert.notEqual(row.text, '')
    assert.throws(() => raw(file, db => db.exec("UPDATE outbox SET attempts=attempts+1 WHERE id='r1'")), /rollback-gate/)
    raw(file, db => db.exec('DROP TRIGGER test_block_reopen'))
    const rec = reconcileRollback(file, { now: () => T0 + 3 * MIN })
    assert.equal(rec.ok, true, JSON.stringify(rec.issues))
    assert.equal(rec.oldCodeDetected, true)
    assert.equal(rec.gateRestored, false)
    assert.equal(rec.cycleClosed, true)
    assert.ok(rec.newUnknownIds.includes('p1'))
    risk = riskScan(file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(rawMeta(file, CYCLE_KEY), undefined)
    const afterRow = rawRow(file, 'p1')
    assert.equal(afterRow.state, 'failed')
    assert.equal(afterRow.text, '')
    assert.equal(afterRow.error, 'outcome-unknown')
  } finally { cleanup(d) }
})

test('R4-T8 再升级核对不一致安全停留：ok=false 时重新武装未授权闸门并保留周期/快照；复核通过后关闭周期', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openStore(d, T0)
    assert.equal(s.enqueueOutbox({ id: 'p1', text: '主人，这是待发普通分享。', reason: 'life-share', at: T0 }).queued, true)
    s.close()
    const prep = prepareRollback(file, { backupDir: path.join(d, 'snap'), now: () => T0 + MIN })
    assert.equal(prep.ok, true)
    assert.equal(authorizeRollback(file).action, 'authorized')
    const cycleId = rawMeta(file, CYCLE_KEY)
    const snapSha = sha256File(prep.snapshot.path)
    let mutated = false
    const rec = reconcileRollback(file, {
      now: () => {
        if (!mutated) {
          mutated = true
          raw(file, db => {
            const put = db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
            put.run('outbox.dayCount', '7')
            put.run('outbox.lastSentAt', String(T0 + 5000))
          })
        }
        return T0 + 2 * MIN
      },
    })
    assert.equal(rec.ok, false)
    assert.ok(rec.issues.some(issue => issue.name === 'quota-continuous'))
    assert.equal(rec.gateRestored, true)
    assert.equal(rec.gateRestoreError, null)
    assert.equal(rec.cycleClosed, false)
    assert.equal(rec.safeStop.failClosed, true)
    assert.equal(rec.safeStop.gateArmed, true)
    let risk = riskScan(file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(rawMeta(file, CYCLE_KEY), cycleId)
    assert.equal(sha256File(prep.snapshot.path), snapSha)
    assert.throws(() => raw(file, db => db.exec("UPDATE outbox SET attempts=attempts+1 WHERE id='p1'")), /rollback-gate/)
    const rec2 = reconcileRollback(file, { now: () => T0 + 3 * MIN })
    assert.equal(rec2.ok, true, JSON.stringify(rec2.issues))
    assert.equal(rec2.cycleClosed, true)
    assert.equal(rec2.gateRestored, false)
    risk = riskScan(file)
    assert.equal(risk.gateArmed, false)
    assert.equal(rawMeta(file, CYCLE_KEY), undefined)
  } finally { cleanup(d) }
})

test('R4-T9 多周期完整生命周期：v2→v3→旧版→再升级→周期二→周期三，held/unknown/在途语义保持且每周期独立快照', () => {
  const d = dir()
  try {
    const file = v2Fixture(d)
    const backupDir = path.join(d, 'snap')
    const snapPath = path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')
    // 周期一：v2 迁移 + 结算 + 闸门 + 旧版运行 + 再升级核对
    const prep1 = prepareRollback(file, { backupDir, now: () => T0 + MIN })
    assert.equal(prep1.ok, true)
    assert.equal(prep1.snapshot.reused, false)
    assert.equal(prep1.snapshot.userVersion, 2)
    assert.deepEqual(rawIds(prep1.snapshot.path), ['legacy-unbound', 'normal-pending', 'r-pending', 'v2-sending'])
    assert.equal(prep1.migration.stats.heldReflections, 1)
    assert.equal(prep1.migration.stats.quarantinedUnknown, 1)
    assert.equal(prep1.migration.stats.legacyInFlightQuarantined, 1)
    assert.equal(prep1.risk.heldReflections, 1)
    assert.equal(prep1.risk.quarantinedUnknown, 1)
    assert.equal(prep1.risk.gateArmed, true)
    assert.equal(prep1.risk.rollbackAuthorized, false)
    assert.deepEqual(handoverBlockers(prep1.risk, { requireGate: true }), [])
    const sha1 = prep1.snapshot.sha256
    assert.equal(authorizeRollback(file).action, 'authorized')
    raw(file, db => {
      db.exec('PRAGMA user_version = 1')
      db.exec('BEGIN IMMEDIATE')
      db.prepare("DELETE FROM outbox WHERE id='normal-pending'").run()
      db.prepare("INSERT OR IGNORE INTO outbox_seen(id, seen_at, outcome) VALUES('normal-pending', ?, 'legacy')").run(T0 + 35_000)
      const put = db.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      put.run('outbox.lastSentAt', String(T0 + 35_000))
      put.run('outbox.dayCount', '2')
      db.exec('COMMIT')
    })
    const rec1 = reconcileRollback(file, { now: () => T0 + 2 * MIN })
    assert.equal(rec1.ok, true, JSON.stringify(rec1.issues))
    assert.equal(rec1.oldCodeDetected, true)
    assert.equal(rec1.checks.heldPreserved, true)
    assert.equal(rec1.checks.unknownPreserved, true)
    assert.equal(rec1.checks.seenPreserved, true)
    assert.equal(rec1.checks.quotaContinuous, true)
    assert.equal(rec1.checks.noSilentOutboxLoss, true)
    assert.equal(rec1.after.counts.held, 1)
    assert.equal(rec1.after.counts.unknown, 1)
    assert.equal(rawMeta(file, CYCLE_KEY), undefined)
    assert.equal(sha256File(snapPath), sha1, '周期一快照仍在归档前原路径，直到周期二替换归档')
    // 周期二：新增普通/held/已发起在途
    const s2 = openStore(d, T0 + 45 * 1000)
    assert.equal(s2.enqueueOutbox({ id: 'c2-normal', text: '主人，这是周期二普通分享。', reason: 'life-share', at: T0 + 41_000 }).queued, true)
    assert.equal(s2.enqueueOutbox({ id: 'c2-held', text: REFLECTION_TEXT, reason: 'life-reflection', basis: BASIS, at: T0 + 42_000 }).queued, true)
    assert.equal(s2.enqueueOutbox({ id: 'c2-inflight', text: '主人，这是周期二已发起在途分享。', reason: 'life-share', at: T0 + 43_000 }).queued, true)
    s2.close()
    raw(file, db => db.prepare("UPDATE outbox SET state='sending', attempts=1, last_attempt_at=?, lease_until=?, dispatched_at=? WHERE id='c2-inflight'").run(T0 + 44_000, T0 + 10 * MIN, T0 + 44_000))
    const prep2 = prepareRollback(file, { backupDir, now: () => T0 + 50 * 1000 })
    assert.equal(prep2.ok, true)
    assert.equal(prep2.snapshot.reused, false, '周期二必须新拍当前状态')
    assert.notEqual(prep2.snapshot.sha256, sha1)
    assert.equal(prep2.snapshot.userVersion, QQ_STORE_SCHEMA_VERSION)
    const ids2 = rawIds(prep2.snapshot.path)
    assert.deepEqual(ids2, ['c2-held', 'c2-inflight', 'c2-normal', 'legacy-unbound', 'r-pending', 'v2-sending'], '周期二快照包含当前全部行（含旧 unknown/held）')
    assert.equal(rawRow(prep2.snapshot.path, 'c2-inflight').state, 'sending', '快照是迁移结算前状态')
    assert.equal(rawRow(prep2.snapshot.path, 'c2-inflight').dispatched_at, T0 + 44_000)
    assert.equal(prep2.settlement.quarantinedUnknown, 1)
    assert.equal(prep2.risk.heldReflections, 2)
    assert.equal(prep2.risk.quarantinedUnknown, 2)
    assert.equal(prep2.risk.inflightDispatched, 0)
    assert.equal(prep2.risk.gateArmed, true)
    assert.equal(authorizeRollback(file).action, 'authorized')
    const c08Visible = raw(file, db => Number(db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE state IN ('pending','sending')").get().n))
    assert.equal(c08Visible, 2, '旧版只能看到普通 pending（legacy-unbound 与 c2-normal），看不到 held/unknown')
    assert.equal(raw(file, db => Number(db.prepare("SELECT COUNT(*) AS n FROM outbox WHERE id IN ('c2-held','r-pending','c2-inflight','v2-sending') AND state IN ('pending','sending')").get().n)), 0, 'held 与已隔离 unknown 对旧版不可见')
    const sha2 = prep2.snapshot.sha256
    const rec2 = reconcileRollback(file, { now: () => T0 + 55 * 1000 })
    assert.equal(rec2.ok, true, JSON.stringify(rec2.issues))
    assert.equal(rec2.checks.heldPreserved, true)
    assert.equal(rec2.checks.unknownPreserved, true)
    assert.equal(rec2.checks.noSilentOutboxLoss, true)
    assert.equal(rec2.before.unknownIds.includes('c2-inflight'), true)
    assert.equal(rec2.after.unknownIds.includes('c2-inflight'), true)
    assert.equal(rec2.after.counts.held, 2)
    assert.equal(rec2.after.counts.unknown, 2)
    assert.equal(rawMeta(file, CYCLE_KEY), undefined)
    // 周期三
    const s3 = openStore(d, T0 + 70 * 1000)
    assert.equal(s3.enqueueOutbox({ id: 'c3-normal', text: '主人，这是周期三普通分享。', reason: 'life-share', at: T0 + 71_000 }).queued, true)
    assert.equal(s3.enqueueOutbox({ id: 'c3-held', text: REFLECTION_TEXT, reason: 'life-reflection', basis: BASIS, at: T0 + 72_000 }).queued, true)
    s3.close()
    const prep3 = prepareRollback(file, { backupDir, now: () => T0 + 80 * 1000 })
    assert.equal(prep3.ok, true)
    assert.equal(prep3.snapshot.reused, false)
    assert.ok(![sha1, sha2].includes(prep3.snapshot.sha256))
    assert.deepEqual(rawIds(prep3.snapshot.path), ['c2-held', 'c2-inflight', 'c2-normal', 'c3-held', 'c3-normal', 'legacy-unbound', 'r-pending', 'v2-sending'])
    assert.equal(prep3.risk.heldReflections, 3)
    assert.equal(prep3.risk.quarantinedUnknown, 2)
    assert.equal(authorizeRollback(file).action, 'authorized')
    const rec3 = reconcileRollback(file, { now: () => T0 + 90 * 1000 })
    assert.equal(rec3.ok, true, JSON.stringify(rec3.issues))
    assert.equal(rec3.after.counts.held, 3)
    assert.equal(rec3.after.counts.unknown, 2)
    const archivedFiles = fs.readdirSync(backupDir).filter(n => n !== path.basename(snapPath)).map(n => path.join(backupDir, n))
    assert.ok(archivedFiles.some(f => sha256File(f) === sha1), '周期一快照已归档且哈希不变')
    assert.ok(archivedFiles.some(f => sha256File(f) === sha2), '周期二快照已归档且哈希不变')
    assert.equal(sha256File(snapPath), prep3.snapshot.sha256, '规范路径对应最新周期三快照')
    assert.deepEqual(fs.readdirSync(backupDir).filter(n => n.includes('.tmp-')), [])
  } finally { cleanup(d) }
})

test('R4-T11 停写窗口（闸门武装后）：meta 触发器在装闸门时改动额度 → 装闸门后状态比对发现并中止周期（闸门保持武装未授权），修复后新周期成功', () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    const s = openStore(d, T0)
    assert.equal(s.enqueueOutbox({ id: 'p0', text: '主人，这是停写前已有的待发。', reason: 'life-share', at: T0 }).queued, true)
    s.close()
    raw(file, db => {
      db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run(ROLLBACK_GATE_KEYS.gate, '0')
      db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run('outbox.dayCount', '1')
      db.exec(`CREATE TRIGGER test_inject_after_gate AFTER UPDATE OF value ON meta WHEN NEW.key = '${ROLLBACK_GATE_KEYS.gate}' AND NEW.value = '1'
        BEGIN UPDATE meta SET value = '9' WHERE key = 'outbox.dayCount'; END`)
    })
    const backupDir = path.join(d, 'snap')
    const err = captureThrow(() => prepareRollback(file, { backupDir, now: () => T0 + MIN }))
    markPhase(err, 'stop-write')
    assert.equal(err.details.stage, 'after-gate')
    assert.deepEqual(err.details.differences.quotaChanged, ['dayCount'])
    assert.equal(err.details.gateArmed, true)
    assert.equal(err.details.cycleAborted, true)
    const risk = riskScan(file)
    assert.equal(risk.gateArmed, true, '装闸门后检测到窗口写入时闸门保持武装未授权 fail-closed')
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(rawMeta(file, CYCLE_KEY), undefined, '本回退周期已中止')
    assert.equal(rawMeta(file, 'outbox.dayCount'), '9')
    raw(file, db => db.exec('DROP TRIGGER test_inject_after_gate'))
    const prep = prepareRollback(file, { backupDir, now: () => T0 + 2 * MIN })
    assert.equal(prep.ok, true)
    assert.equal(prep.snapshot.reused, false)
    assert.deepEqual(rawIds(prep.snapshot.path), ['p0'])
    assert.equal(prep.risk.gateArmed, true)
    assert.equal(prep.risk.rollbackAuthorized, false)
    assert.equal(authorizeRollback(file).action, 'authorized')
  } finally { cleanup(d) }
})

test('R4-T10 真实并发与重复执行：并发 prepare/authorize/reconcile 收敛；跨周期重复执行状态正确', async () => {
  const d = dir()
  try {
    const file = path.join(d, 'qq-bridge.sqlite')
    let s = openStore(d, T0)
    assert.equal(s.enqueueOutbox({ id: 'p1', text: '主人，这是并发准备时的普通分享。', reason: 'life-share', at: T0 }).queued, true)
    assert.equal(s.enqueueOutbox({ id: 'r1', text: REFLECTION_TEXT, reason: 'life-reflection', basis: BASIS, at: T0 + 1 }).queued, true)
    s.close()
    const backupDir = path.join(d, 'snap')
    const [p1, p2] = await Promise.all([runChild('prepare', file, backupDir), runChild('prepare', file, backupDir)])
    for (const r of [p1, p2]) {
      assert.equal(r.code, 0, '子进程 prepare 失败: ' + (r.errOut || r.out))
      assert.equal(r.parsed?.ok, true, r.out)
      assert.equal(r.parsed.action, 'prepared')
    }
    assert.equal(p1.parsed.snapshot.sha256, p2.parsed.snapshot.sha256, '并发 prepare 收敛到同一份快照')
    assert.equal(p1.parsed.snapshot.path, p2.parsed.snapshot.path)
    assert.deepEqual([p1.parsed.snapshot.reused, p2.parsed.snapshot.reused].sort(), [false, true], '恰好一个发布新快照、另一个复用')
    const snapSha = p1.parsed.snapshot.sha256
    assert.deepEqual(rawIds(path.join(backupDir, 'qq-bridge.sqlite.rollback-snapshot.sqlite')), ['p1', 'r1'])
    assert.deepEqual(fs.readdirSync(backupDir).filter(n => n.includes('.tmp-')), [])
    let risk = riskScan(file)
    assert.equal(risk.gateArmed, true)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(risk.gateTriggers.valid, true)
    assert.equal(triggerNames(file).length, 3)
    assert.ok(typeof rawMeta(file, CYCLE_KEY) === 'string')
    const [a1, a2] = await Promise.all([runChild('authorize', file, backupDir), runChild('authorize', file, backupDir)])
    for (const r of [a1, a2]) assert.equal(r.code, 0, r.errOut || r.out)
    assert.deepEqual([a1.parsed.action, a2.parsed.action].sort(), ['already-authorized', 'authorized'])
    assert.equal(riskScan(file).rollbackAuthorized, true)
    const [c1, c2] = await Promise.all([runChild('reconcile', file, backupDir), runChild('reconcile', file, backupDir)])
    for (const r of [c1, c2]) {
      assert.equal(r.code, 0, '子进程 reconcile 失败: ' + (r.errOut || r.out))
      assert.equal(r.parsed.ok, true, JSON.stringify(r.parsed.issues || r.out))
    }
    assert.ok([c1.parsed.action, c2.parsed.action].every(x => x === 'reconciled' || x === 'already-reconciled'))
    risk = riskScan(file)
    assert.equal(risk.gateArmed, false)
    assert.equal(risk.rollbackAuthorized, false)
    assert.equal(rawMeta(file, CYCLE_KEY), undefined, '并发 reconcile 后周期已关闭')
    // 重复执行与下一周期
    s = openStore(d, T0 + 2 * MIN)
    assert.equal(s.enqueueOutbox({ id: 'p2', text: '主人，这是第二轮重复执行的普通分享。', reason: 'life-share', at: T0 + 2 * MIN }).queued, true)
    s.close()
    const q1 = prepareRollback(file, { backupDir, now: () => T0 + 3 * MIN })
    const q2 = prepareRollback(file, { backupDir, now: () => T0 + 3 * MIN + 1 })
    assert.equal(q1.ok, true)
    assert.equal(q1.snapshot.reused, false)
    assert.notEqual(q1.snapshot.sha256, snapSha)
    assert.deepEqual(rawIds(q1.snapshot.path), ['p1', 'p2', 'r1'])
    assert.equal(q2.snapshot.reused, true)
    assert.equal(q2.snapshot.sha256, q1.snapshot.sha256)
    assert.equal(authorizeRollback(file).action, 'authorized')
    assert.equal(authorizeRollback(file).action, 'already-authorized')
    const rc1 = reconcileRollback(file, { now: () => T0 + 4 * MIN })
    const rc2 = reconcileRollback(file, { now: () => T0 + 4 * MIN + 1 })
    assert.equal(rc1.ok, true, JSON.stringify(rc1.issues))
    assert.equal(rc2.ok, true, JSON.stringify(rc2.issues))
    assert.ok(['reconciled', 'already-reconciled'].includes(rc1.action))
    assert.equal(rc2.action, 'already-reconciled')
    assert.equal(rawMeta(file, CYCLE_KEY), undefined)
    const archived = fs.readdirSync(backupDir).filter(n => !n.startsWith('qq-bridge.sqlite.rollback-snapshot.sqlite')).map(n => path.join(backupDir, n))
    assert.ok(archived.some(f => sha256File(f) === snapSha), '并发周期快照归档保留')
    assert.deepEqual(fs.readdirSync(backupDir).filter(n => n.includes('.tmp-')), [])
  } finally { cleanup(d) }
})
