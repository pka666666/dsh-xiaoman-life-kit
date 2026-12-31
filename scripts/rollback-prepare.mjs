#!/usr/bin/env node
// 小满 · 主动分享安全回退准备工具（R4-H08-G3-R3，独立运维脚本，不随发行包分发）
//
// 所有者批准的流程：
//   停止新动作 → 创建快照 → 迁移旧状态并保留 held → 核对全部已发起的在途动作 → 风险扫描
//   → SQLite 存储层闸门 → 授权交接 → 旧版运行与再升级核对。
//
// 复用：
//   - overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs 的 v3 存储 API（openQqDurableStore /
//     settleInflightForHandover / stats）与全部 SQLite 事务语义；
//   - node:sqlite（Node ≥ 22.5）内置能力（VACUUM INTO / BEFORE 触发器 / RAISE(ABORT)）。
//
// 边界（如实声明）：
//   - 闸门只存在于“运行过本工具 prepare 的库”。从未迁移或未建立闸门的旧数据库，直接启动旧程序
//     无法由新版代码阻止；本工具不能预防，只能在协议覆盖的库上 fail-closed，并事后检测旧版痕迹。
//   - 停写（关闭新版进程、不再触发新动作）是运维前置条件；checkWriteStop 只能证明当下没有其他
//     写事务占锁，不能识别空闲的旧进程。
//   - 本工具不决定分享新鲜期、不决定确定拒绝后的重试策略，也不实际回退生产环境或外发消息。
//
// 用法（必须显式给出 --db，无默认生产路径）：
//   node scripts/rollback-prepare.mjs scan      --db <qq-bridge.sqlite>
//   node scripts/rollback-prepare.mjs prepare   --db <qq-bridge.sqlite> [--backup-dir <dir>] [--backup-file <file>]
//   node scripts/rollback-prepare.mjs authorize --db <qq-bridge.sqlite>
//   node scripts/rollback-prepare.mjs reconcile --db <qq-bridge.sqlite>
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { openQqDurableStore, QQ_STORE_SCHEMA_VERSION } from '../overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs'

export const ROLLBACK_GATE_KEYS = Object.freeze({
  gate: 'outbox.rollbackGate',
  authorized: 'outbox.rollbackAuthorized',
})

export const ROLLBACK_GATE_TRIGGERS = Object.freeze({
  insert: 'outbox_rollback_gate_insert',
  update: 'outbox_rollback_gate_update',
  delete: 'outbox_rollback_gate_delete',
})

const GATE_ERROR_MESSAGE = 'rollback-gate: 回退未授权，禁止旧版写入 outbox'
const GATE_WHEN = `(SELECT value FROM meta WHERE key = '${ROLLBACK_GATE_KEYS.gate}') = '1'
   AND IFNULL((SELECT value FROM meta WHERE key = '${ROLLBACK_GATE_KEYS.authorized}'), '0') <> '1'`

// 由 SQLite 引擎执行的闸门：不依赖旧版程序配合。
// 未武装或已授权时不触发；武装且未授权时，旧版对 outbox 的入队/领取/回收/结算/删除全部被拒绝。
const GATE_DDL = `
  CREATE TRIGGER IF NOT EXISTS ${ROLLBACK_GATE_TRIGGERS.insert} BEFORE INSERT ON outbox
  WHEN ${GATE_WHEN}
  BEGIN SELECT RAISE(ABORT, '${GATE_ERROR_MESSAGE}'); END;
  CREATE TRIGGER IF NOT EXISTS ${ROLLBACK_GATE_TRIGGERS.update} BEFORE UPDATE ON outbox
  WHEN ${GATE_WHEN}
  BEGIN SELECT RAISE(ABORT, '${GATE_ERROR_MESSAGE}'); END;
  CREATE TRIGGER IF NOT EXISTS ${ROLLBACK_GATE_TRIGGERS.delete} BEFORE DELETE ON outbox
  WHEN ${GATE_WHEN}
  BEGIN SELECT RAISE(ABORT, '${GATE_ERROR_MESSAGE}'); END;
`

export class RollbackError extends Error {
  constructor(phase, message, details = {}) {
    super(message)
    this.name = 'RollbackError'
    this.phase = phase
    this.details = details
  }
}

const sha256File = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')
const shortHash = text => createHash('sha256').update(String(text ?? '')).digest('hex').slice(0, 16)
const nowMs = now => {
  const value = typeof now === 'function' ? Number(now()) : now === undefined ? Date.now() : Number(now)
  if (!Number.isFinite(value)) throw new RollbackError('input', 'now 必须是有限毫秒时间戳')
  return Math.trunc(value)
}

function assertInputFile(file) {
  if (!file || typeof file !== 'string') throw new RollbackError('input', '需要显式传入 --db <qq-bridge.sqlite>')
  let stat
  try { stat = fs.statSync(file) } catch (error) { throw new RollbackError('input', '找不到数据库文件: ' + file) }
  if (!stat.isFile()) throw new RollbackError('input', '数据库路径不是普通文件: ' + file)
}

function withDb(file, { timeout = 5000, readOnly = false } = {}, fn) {
  const db = new DatabaseSync(file, { timeout, readOnly })
  try { return fn(db) } finally { try { db.close() } catch { /* ignore */ } }
}

function hasTable(db, name) {
  try { return Boolean(db.prepare("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1").get(name)) } catch { return false }
}
function tableColumns(db, table) {
  try { return new Set(db.prepare('PRAGMA table_info(' + table + ')').all().map(c => c.name)) } catch { return new Set() }
}

function triggerEvent(name) {
  if (name === ROLLBACK_GATE_TRIGGERS.insert) return 'INSERT'
  if (name === ROLLBACK_GATE_TRIGGERS.update) return 'UPDATE'
  return 'DELETE'
}
function triggerLooksValid(name, row) {
  if (!row || typeof row.sql !== 'string') return false
  const sql = row.sql
  const event = triggerEvent(name)
  return new RegExp('\\bBEFORE\\s+' + event + '\\s+ON\\s+outbox\\b', 'i').test(sql) &&
    sql.includes(ROLLBACK_GATE_KEYS.gate) && sql.includes(ROLLBACK_GATE_KEYS.authorized) &&
    /RAISE\s*\(\s*ABORT\s*,/i.test(sql)
}
function gateTriggerStatus(db) {
  const rows = db.prepare("SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'trigger' AND name IN (?, ?, ?)").all(
    ROLLBACK_GATE_TRIGGERS.insert, ROLLBACK_GATE_TRIGGERS.update, ROLLBACK_GATE_TRIGGERS.delete)
  const byName = new Map(rows.map(row => [row.name, row]))
  const state = {}
  let allPresent = true
  let allValid = true
  for (const [kind, name] of Object.entries(ROLLBACK_GATE_TRIGGERS)) {
    const row = byName.get(name)
    const present = Boolean(row)
    const valid = present && row.tbl_name === 'outbox' && triggerLooksValid(name, row)
    state[kind] = { name, present, valid }
    allPresent = allPresent && present
    allValid = allValid && valid
  }
  return { triggers: state, allPresent, allValid }
}

function riskScanOn(db) {
  const tables = {
    meta: hasTable(db, 'meta'), outbox: hasTable(db, 'outbox'), outboxSeen: hasTable(db, 'outbox_seen'),
  }
  const outboxCols = tables.outbox ? tableColumns(db, 'outbox') : new Set()
  const seenCols = tables.outboxSeen ? tableColumns(db, 'outbox_seen') : new Set()
  const hasBasis = outboxCols.has('basis')
  const hasDispatched = outboxCols.has('dispatched_at')
  const bound = hasBasis ? "basis <> ''" : '0'
  const unbound = hasBasis ? "basis = ''" : '1'
  const dispatched = hasDispatched ? 'dispatched_at' : '0'
  const n = sql => tables.outbox ? Number(db.prepare(sql).get()?.n || 0) : 0
  const metaValue = key => {
    if (!tables.meta) return undefined
    try { return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value } catch { return undefined }
  }
  const gate = tables.outbox && tables.meta ? gateTriggerStatus(db) : { triggers: {}, allPresent: false, allValid: false }
  const schemaFloorRaw = metaValue('outbox.schemaFloor')
  return {
    userVersion: Number(db.prepare('PRAGMA user_version').get()?.user_version || 0),
    schemaFloor: Number(schemaFloorRaw || 0),
    tables,
    columns: { basis: hasBasis, dispatched_at: hasDispatched, seenOutcome: seenCols.has('outcome') },
    boundReflectionsPendingOrSending: n(`SELECT COUNT(*) AS n FROM outbox WHERE reason = 'life-reflection' AND ${bound} AND state IN ('pending','sending')`),
    heldReflections: n("SELECT COUNT(*) AS n FROM outbox WHERE state = 'held'"),
    unboundReflections: n(`SELECT COUNT(*) AS n FROM outbox WHERE reason = 'life-reflection' AND ${unbound} AND state IN ('pending','sending')`),
    inflightDispatched: n(`SELECT COUNT(*) AS n FROM outbox WHERE state IN ('sending','held') AND ${dispatched} > 0`),
    inflightUndispatchedSending: n(`SELECT COUNT(*) AS n FROM outbox WHERE state = 'sending' AND ${dispatched} = 0`),
    quarantinedUnknown: n("SELECT COUNT(*) AS n FROM outbox WHERE state = 'failed' AND error = 'outcome-unknown'"),
    normalPending: n("SELECT COUNT(*) AS n FROM outbox WHERE state = 'pending' AND reason <> 'life-reflection'"),
    pendingOutbox: n("SELECT COUNT(*) AS n FROM outbox WHERE state IN ('pending','sending','held')"),
    gateArmed: metaValue(ROLLBACK_GATE_KEYS.gate) === '1',
    rollbackAuthorized: metaValue(ROLLBACK_GATE_KEYS.authorized) === '1',
    gateTriggers: {
      insert: gate.triggers.insert?.present === true,
      update: gate.triggers.update?.present === true,
      delete: gate.triggers.delete?.present === true,
      present: gate.allPresent,
      valid: gate.allValid,
    },
  }
}

/** 只读风险扫描：兼容 v1/v2/v3 列差异，绝不写库。 */
export function riskScan(file, { timeout = 5000 } = {}) {
  assertInputFile(file)
  try { return withDb(file, { timeout, readOnly: true }, riskScanOn) }
  catch (error) { if (error instanceof RollbackError) throw error; throw new RollbackError('risk', '风险扫描失败: ' + (error?.message || String(error))) }
}

/** 交接前必须为空/必须满足的条件。requireGate=true 用于 authorize（必须已有校验通过的闸门）。 */
export function handoverBlockers(risk, { requireGate = true } = {}) {
  const blockers = []
  if (!risk.tables?.outbox || !risk.tables?.meta) blockers.push('schema-missing')
  if (risk.userVersion !== QQ_STORE_SCHEMA_VERSION) blockers.push('user-version-not-v3')
  if (!(risk.schemaFloor >= QQ_STORE_SCHEMA_VERSION)) blockers.push('schema-floor-below-v3')
  if (!risk.columns?.basis || !risk.columns?.dispatched_at) blockers.push('outbox-columns-missing')
  if (risk.boundReflectionsPendingOrSending > 0) blockers.push('bound-reflections-exposed')
  if (risk.inflightDispatched > 0) blockers.push('inflight-dispatched-unknown')
  if (risk.inflightUndispatchedSending > 0) blockers.push('inflight-undispatched-sending')
  if (requireGate) {
    if (!risk.gateArmed) blockers.push('gate-not-armed')
    if (!risk.gateTriggers?.valid) blockers.push('gate-triggers-missing-or-invalid')
  }
  return blockers
}

/**
 * 停写检查（运维前置步骤的客观部分）：尝试短暂取得 SQLite 写锁。
 * 任一其他连接正持有写事务（或未停止写入）则失败，不允许进入快照之后的任何步骤。
 */
export function checkWriteStop(file, { timeout = 200 } = {}) {
  assertInputFile(file)
  let db
  try {
    db = new DatabaseSync(file, { timeout })
    db.exec('BEGIN IMMEDIATE')
    db.exec('ROLLBACK')
    return { ok: true, writeLockAcquired: true, checkedAt: Date.now() }
  } catch (error) {
    if (error instanceof RollbackError) throw error
    throw new RollbackError('stop-write', '无法取得写锁（仍有进程在写或未停止新动作，禁止进入回退准备）: ' + (error?.message || String(error)))
  } finally { try { db?.close() } catch { /* ignore */ } }
}

function validateSnapshotFile(file) {
  try {
    return withDb(file, { timeout: 5000, readOnly: true }, db => {
      const integrity = db.prepare('PRAGMA integrity_check').all().map(row => String(Object.values(row)[0]))
      const hasOutbox = hasTable(db, 'outbox')
      const userVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version || 0)
      return { ok: integrity.length === 1 && integrity[0] === 'ok' && hasOutbox, integrity, hasOutbox, userVersion }
    })
  } catch (error) { return { ok: false, error: error?.message || String(error) } }
}

/** 创建（或复用已存在的）SQLite 一致性快照：VACUUM INTO 后校验 integrity_check 再原子改名。 */
export function snapshotDatabase(file, backupFile) {
  assertInputFile(file)
  if (!backupFile) throw new RollbackError('snapshot', '需要快照文件路径')
  if (path.resolve(backupFile) === path.resolve(file)) throw new RollbackError('snapshot', '快照路径不能与源数据库相同')
  let temp = null
  try {
    fs.mkdirSync(path.dirname(backupFile), { recursive: true })
    if (fs.existsSync(backupFile)) {
      const existing = validateSnapshotFile(backupFile)
      if (!existing.ok) throw new Error('已存在的快照文件校验失败: ' + (existing.error || existing.integrity?.join(',')))
      return { path: backupFile, sha256: sha256File(backupFile), bytes: fs.statSync(backupFile).size, reused: true, integrity: 'ok', userVersion: existing.userVersion }
    }
    temp = backupFile + '.tmp-' + process.pid + '-' + Date.now().toString(36)
    if (fs.existsSync(temp)) fs.rmSync(temp, { force: true })
    withDb(file, { timeout: 5000 }, db => { db.exec("VACUUM INTO '" + temp.replaceAll("'", "''") + "'") })
    const checked = validateSnapshotFile(temp)
    if (!checked.ok) throw new Error('快照校验失败: ' + (checked.error || checked.integrity?.join(',')))
    const sha256 = sha256File(temp)
    const bytes = fs.statSync(temp).size
    fs.renameSync(temp, backupFile)
    return { path: backupFile, sha256, bytes, reused: false, integrity: 'ok', userVersion: checked.userVersion }
  } catch (error) {
    if (temp) { try { if (fs.existsSync(temp)) fs.rmSync(temp, { force: true }) } catch { /* ignore */ } }
    if (error instanceof RollbackError) throw error
    throw new RollbackError('snapshot', '创建一致性快照失败（未进入迁移，不交接执行权）: ' + (error?.message || String(error)), { backupFile })
  }
}

function openStoreForFile(file, { now, warn }) {
  return openQqDurableStore({ dir: path.dirname(file), file: path.basename(file), now: () => now, warn: m => { try { warn(String(m)) } catch { /* ignore */ } } })
}

/** 仅执行 v3 迁移打开（真实 openQqDurableStore）并立即关闭；供分阶段验证与复用。 */
export function migrateDatabase(file, { now = () => Date.now(), warn = () => {} } = {}) {
  assertInputFile(file)
  const t = nowMs(now)
  const warns = []
  let store = null
  try {
    store = openStoreForFile(file, { now: t, warn: m => { warns.push(m); warn(m) } })
    return { ok: true, warns, stats: store.stats() }
  } catch (error) {
    if (error instanceof RollbackError) throw error
    throw new RollbackError('migration', 'v3 迁移失败（不交接执行权）: ' + (error?.message || String(error)), { warns })
  } finally { try { store?.close() } catch { /* ignore */ } }
}

/** 仅执行 v3 在途结算（真实 v3 存储事务）并关闭；供分阶段验证与复用。 */
export function settleInflightDatabase(file, { now = () => Date.now(), warn = () => {} } = {}) {
  assertInputFile(file)
  const t = nowMs(now)
  const warns = []
  let store = null
  try {
    store = openStoreForFile(file, { now: t, warn: m => { warns.push(m); warn(m) } })
    const settlement = store.settleInflightForHandover({ at: t })
    return { ok: true, warns, settlement, stats: store.stats() }
  } catch (error) {
    if (error instanceof RollbackError) throw error
    throw new RollbackError('settlement', '在途结算落库失败（不交接执行权）: ' + (error?.message || String(error)), { warns })
  } finally { try { store?.close() } catch { /* ignore */ } }
}

/**
 * 安装 SQLite 存储层闸门（在单一写事务内完成 DDL + 标志 + 结构校验）。
 * 任何冲突/失败整体回滚；不改变已存在的授权标志（prepare 在已授权时不会走到这里）。
 */
export function armRollbackGate(file) {
  assertInputFile(file)
  try {
    withDb(file, { timeout: 5000 }, db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        db.exec(GATE_DDL)
        const gate = gateTriggerStatus(db)
        if (!gate.allValid) {
          const bad = Object.entries(gate.triggers).filter(([, v]) => !v.valid).map(([kind]) => kind)
          throw new Error('rollback-gate 触发器校验失败（存在同名冲突或结构不符）: ' + bad.join(','))
        }
        const read = db.prepare('SELECT value FROM meta WHERE key = ?')
        const put = db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        put.run(ROLLBACK_GATE_KEYS.gate, '1')
        if (read.get(ROLLBACK_GATE_KEYS.authorized)?.value !== '1') put.run(ROLLBACK_GATE_KEYS.authorized, '0')
        db.exec('COMMIT')
      } catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
    })
  } catch (error) {
    if (error instanceof RollbackError) throw error
    throw new RollbackError('gate', '安装 SQLite 存储层闸门失败（中止交接）: ' + (error?.message || String(error)))
  }
  return riskScan(file)
}

function defaultSnapshotPath(file, backupDir) {
  const dir = backupDir ? path.resolve(backupDir) : path.join(path.dirname(file), 'rollback-snapshots')
  return path.join(dir, path.basename(file) + '.rollback-snapshot.sqlite')
}

/**
 * 回退准备：停写检查 → 快照 → v3 迁移（保留 held）→ 在途结算（已发起→unknown；未发起→安全退避）
 * → 风险扫描（不通过则中止）→ 武装 SQLite 闸门（未授权）。
 * 任一步失败都会抛出带 phase 的 RollbackError，且不会置授权标志；旧版在闸门武装后、授权前同样被拒绝。
 */
export function prepareRollback(file, { backupDir, backupFile, now = () => Date.now(), warn = () => {}, timeout = 200 } = {}) {
  assertInputFile(file)
  const t = nowMs(now)
  let initialRisk
  try { initialRisk = riskScan(file) } catch (error) { if (error instanceof RollbackError) throw error; throw new RollbackError('input', error?.message || String(error)) }
  if (initialRisk.rollbackAuthorized) {
    return { ok: true, action: 'noop-already-authorized', file, alreadyAuthorized: true, snapshot: null, settlement: null, migration: null, risk: initialRisk }
  }
  checkWriteStop(file, { timeout })
  const snapshot = snapshotDatabase(file, backupFile || defaultSnapshotPath(file, backupDir))

  const t2 = nowMs(now)
  const warns = []
  let migrationStats = null
  let settlement = null
  let store = null
  try {
    try {
      store = openStoreForFile(file, { now: t2, warn: m => { warns.push(m); try { warn(m) } catch { /* ignore */ } } })
      migrationStats = store.stats()
    } catch (error) {
      throw new RollbackError('migration', 'v3 迁移失败（不交接执行权）: ' + (error?.message || String(error)), { warns })
    }
    try {
      settlement = store.settleInflightForHandover({ at: t2 })
    } catch (error) {
      throw new RollbackError('settlement', '在途结算落库失败（不交接执行权）: ' + (error?.message || String(error)), { warns })
    }
  } finally { try { store?.close() } catch { /* ignore */ } }

  let risk = riskScan(file)
  const dataBlockers = handoverBlockers(risk, { requireGate: false })
  if (dataBlockers.length) {
    throw new RollbackError('risk', '风险扫描未通过，禁止安装闸门/交接: ' + dataBlockers.join(','), { blockers: dataBlockers, risk, settlement })
  }

  try { risk = armRollbackGate(file) } catch (error) { if (error instanceof RollbackError) throw error; throw new RollbackError('gate', error?.message || String(error)) }
  const finalBlockers = handoverBlockers(risk, { requireGate: true })
  if (finalBlockers.length) {
    throw new RollbackError('gate', '闸门武装后校验未通过，中止交接: ' + finalBlockers.join(','), { blockers: finalBlockers, risk })
  }

  return {
    ok: true,
    action: risk.rollbackAuthorized ? 'revalidated' : 'prepared',
    file,
    snapshot,
    migration: { warns, stats: migrationStats },
    settlement,
    risk,
  }
}

/**
 * 授权交接：只有闸门已武装且结构有效、风险扫描无阻塞项（无暴露的带依据反思、无已发起/未结算在途）
 * 才把 outbox.rollbackAuthorized 置 1。重复调用幂等。不得用 v3 store 打开，避免覆盖旧版版本痕迹。
 */
export function authorizeRollback(file) {
  assertInputFile(file)
  let result = null
  try {
    withDb(file, { timeout: 5000 }, db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const risk = riskScanOn(db)
        if (risk.rollbackAuthorized) {
          result = { ok: true, action: 'already-authorized', file, alreadyAuthorized: true, risk }
          db.exec('COMMIT')
          return
        }
        const blockers = handoverBlockers(risk, { requireGate: true })
        if (blockers.length) {
          throw new RollbackError('authorize', '交接前风险核对未通过，拒绝授权旧版: ' + blockers.join(','), { blockers, risk })
        }
        db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(ROLLBACK_GATE_KEYS.authorized, '1')
        db.exec('COMMIT')
      } catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
    })
  } catch (error) {
    if (error instanceof RollbackError) throw error
    throw new RollbackError('authorize', '授权交接失败: ' + (error?.message || String(error)))
  }
  if (!result) result = { ok: true, action: 'authorized', file, risk: riskScan(file) }
  return result
}

/** 解除闸门：删除三条触发器 + 两个 meta 键（同一事务，幂等）。 */
export function releaseRollbackGate(file) {
  assertInputFile(file)
  try {
    return withDb(file, { timeout: 5000 }, db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const triggerNames = Object.values(ROLLBACK_GATE_TRIGGERS)
        const presentTriggers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name IN (?, ?, ?)").all(...triggerNames).map(row => row.name)
        const presentKeys = db.prepare('SELECT key FROM meta WHERE key IN (?, ?)').all(ROLLBACK_GATE_KEYS.gate, ROLLBACK_GATE_KEYS.authorized).map(row => row.key)
        for (const name of triggerNames) db.exec('DROP TRIGGER IF EXISTS ' + name)
        db.prepare('DELETE FROM meta WHERE key IN (?, ?)').run(ROLLBACK_GATE_KEYS.gate, ROLLBACK_GATE_KEYS.authorized)
        db.exec('COMMIT')
        return { ok: true, droppedTriggers: presentTriggers, removedKeys: presentKeys }
      } catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
    })
  } catch (error) {
    if (error instanceof RollbackError) throw error
    throw new RollbackError('gate-release', '解除闸门失败: ' + (error?.message || String(error)))
  }
}

function captureContinuity(file) {
  return withDb(file, { timeout: 5000, readOnly: true }, db => {
    const tables = { meta: hasTable(db, 'meta'), outbox: hasTable(db, 'outbox'), outboxSeen: hasTable(db, 'outbox_seen') }
    const outboxCols = tables.outbox ? tableColumns(db, 'outbox') : new Set()
    const seenCols = tables.outboxSeen ? tableColumns(db, 'outbox_seen') : new Set()
    const basisExpr = outboxCols.has('basis') ? 'basis' : "'' AS basis"
    const dispatchExpr = outboxCols.has('dispatched_at') ? 'dispatched_at' : '0 AS dispatched_at'
    const outcomeExpr = seenCols.has('outcome') ? 'outcome' : "'legacy' AS outcome"
    const rows = tables.outbox ? db.prepare(`SELECT id, state, text, reason, ${basisExpr}, ${dispatchExpr}, attempts, last_attempt_at, next_attempt_at, lease_until, error FROM outbox ORDER BY created_at ASC, rowid ASC`).all() : []
    const seenRows = tables.outboxSeen ? db.prepare(`SELECT id, seen_at, ${outcomeExpr} FROM outbox_seen ORDER BY seen_at ASC, id ASC`).all() : []
    const metaValue = key => tables.meta ? (db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null) : null
    const gate = tables.outbox && tables.meta ? gateTriggerStatus(db) : { triggers: {}, allPresent: false, allValid: false }
    const held = rows.filter(r => r.state === 'held').map(r => ({
      id: String(r.id), textHash: shortHash(r.text), basisHash: shortHash(r.basis), dispatched_at: Number(r.dispatched_at || 0), attempts: Number(r.attempts || 0),
    })).sort((a, b) => a.id.localeCompare(b.id))
    const unknown = rows.filter(r => r.state === 'failed' && r.error === 'outcome-unknown').map(r => ({
      id: String(r.id), dispatched_at: Number(r.dispatched_at || 0), last_attempt_at: Number(r.last_attempt_at || 0),
    })).sort((a, b) => a.id.localeCompare(b.id))
    const pending = rows.filter(r => r.state === 'pending').map(r => ({ id: String(r.id), textHash: shortHash(r.text), reason: String(r.reason || '') }))
    const sending = rows.filter(r => r.state === 'sending').map(r => String(r.id))
    const seenByOutcome = {}
    for (const row of seenRows) seenByOutcome[row.outcome] = (seenByOutcome[row.outcome] || 0) + 1
    return {
      userVersion: Number(db.prepare('PRAGMA user_version').get()?.user_version || 0),
      schemaFloor: Number(metaValue('outbox.schemaFloor') || 0),
      gate: {
        armed: metaValue(ROLLBACK_GATE_KEYS.gate) === '1',
        authorized: metaValue(ROLLBACK_GATE_KEYS.authorized) === '1',
        triggers: Object.entries(gate.triggers).map(([kind, v]) => ({ kind, present: v.present === true, valid: v.valid === true })),
      },
      counts: {
        outbox: rows.length, held: held.length, unknown: unknown.length, pending: pending.length, sending: sending.length,
        failedOther: rows.filter(r => r.state === 'failed' && r.error !== 'outcome-unknown').length,
      },
      held, unknown, pending, sending,
      outboxIds: rows.map(r => String(r.id)),
      unknownTextEmpty: rows.filter(r => r.state === 'failed' && r.error === 'outcome-unknown').every(r => String(r.text || '') === ''),
      seen: seenRows.map(r => ({ id: String(r.id), seen_at: Number(r.seen_at), outcome: String(r.outcome) })),
      seenByOutcome,
      quota: {
        day: metaValue('outbox.day'), dayCount: metaValue('outbox.dayCount'),
        lastSentAt: metaValue('outbox.lastSentAt'), lastAttemptAt: metaValue('outbox.lastAttemptAt'),
      },
      journals: {
        ownerTurns: hasTable(db, 'owner_journal') ? Number(db.prepare('SELECT COUNT(*) AS n FROM owner_journal').get()?.n || 0) : 0,
        groups: hasTable(db, 'group_journal') ? Number(db.prepare('SELECT COUNT(DISTINCT group_id) AS n FROM group_journal').get()?.n || 0) : 0,
      },
      tables,
    }
  })
}

/**
 * 旧版停用后的再升级核对：解除闸门（DROP 触发器 + 删 meta 键）→ 用 v3 store 重开迁移/检测
 * → 对比交接前后事实：held 正文、unknown 隔离、seen、额度、日志、且无静默丢行。
 * 任何不一致都会进入 issues 并使 ok=false（保留快照、停止交接、报主控）。
 */
export function reconcileRollback(file, { now = () => Date.now(), warn = () => {} } = {}) {
  assertInputFile(file)
  const before = captureContinuity(file)
  // 从未运行过 v3/schemaFloor 的旧库不属于本协议覆盖范围：拒绝在此悄悄升级，避免冒充“已核对”。
  if (!(before.schemaFloor >= QQ_STORE_SCHEMA_VERSION) && !(before.gate.armed || before.gate.triggers.some(t => t.present))) {
    throw new RollbackError('reconcile', '该库从未经过 v3 迁移或建立回退闸门，拒绝对未交接库执行再升级核对')
  }
  let released
  try { released = releaseRollbackGate(file) } catch (error) { if (error instanceof RollbackError) throw error; throw new RollbackError('reconcile', error?.message || String(error)) }

  const t = nowMs(now)
  const warns = []
  let statsAfter = null
  let store = null
  try {
    store = openStoreForFile(file, { now: t, warn: m => { warns.push(m); try { warn(m) } catch { /* ignore */ } } })
    statsAfter = store.stats()
  } catch (error) {
    throw new RollbackError('reconcile', '解除闸门后 v3 重开失败（停止交接，保留快照）: ' + (error?.message || String(error)), { before, gate: released, warns })
  } finally { try { store?.close() } catch { /* ignore */ } }

  const after = captureContinuity(file)
  const risk = riskScan(file)
  const issues = []
  const check = (name, pass, detail) => { if (!pass) issues.push({ name, detail }); return pass }

  check('gate-released', !risk.gateArmed && !risk.rollbackAuthorized && !risk.gateTriggers.present && !risk.gateTriggers.valid, { riskGate: risk.gateTriggers })
  check('schema-at-v3', risk.userVersion === QQ_STORE_SCHEMA_VERSION && risk.schemaFloor >= QQ_STORE_SCHEMA_VERSION && statsAfter.schema === QQ_STORE_SCHEMA_VERSION, { userVersion: risk.userVersion, schemaFloor: risk.schemaFloor })
  check('no-sending-left', risk.inflightDispatched === 0 && risk.inflightUndispatchedSending === 0 && after.sending.length === 0, { inflightDispatched: risk.inflightDispatched, inflightUndispatchedSending: risk.inflightUndispatchedSending, sending: after.sending })
  const heldBefore = JSON.stringify(before.held)
  const heldAfter = JSON.stringify(after.held)
  check('held-preserved', heldBefore === heldAfter, { beforeHeld: before.held.length, afterHeld: after.held.length })
  check('unknown-preserved', before.unknown.every(u => after.unknown.some(v => v.id === u.id && v.dispatched_at === u.dispatched_at)), { beforeUnknown: before.unknown.length, afterUnknown: after.unknown.length })
  check('unknown-body-cleared', after.unknownTextEmpty === true, { unknownTextEmpty: after.unknownTextEmpty })
  check('seen-preserved', before.seen.every(s => after.seen.some(a => a.id === s.id && a.seen_at === s.seen_at && a.outcome === s.outcome)), { beforeSeen: before.seen.length, afterSeen: after.seen.length })
  check('quota-continuous', JSON.stringify(before.quota) === JSON.stringify(after.quota), { before: before.quota, after: after.quota })
  check('journals-continuous', JSON.stringify(before.journals) === JSON.stringify(after.journals), { before: before.journals, after: after.journals })
  const afterIds = new Set(after.outboxIds)
  const seenIds = new Set(after.seen.map(s => s.id))
  const missingIds = before.outboxIds.filter(id => !afterIds.has(id) && !seenIds.has(id))
  check('no-silent-outbox-loss', missingIds.length === 0, { missingIds })
  const beforeUnknownIds = new Set(before.unknown.map(u => u.id))
  const newUnknownIds = after.unknown.filter(u => !beforeUnknownIds.has(u.id)).map(u => u.id)
  const beforeSeenIds = new Set(before.seen.map(s => s.id))
  const newSeenLegacy = after.seen.filter(s => !beforeSeenIds.has(s.id) && s.outcome === 'legacy').map(s => s.id)

  return {
    ok: issues.length === 0,
    action: before.gate.armed || before.gate.triggers.some(t => t.present) ? 'reconciled' : 'already-reconciled',
    file,
    gate: { wasArmed: before.gate.armed, wasAuthorized: before.gate.authorized, ...released },
    oldCodeDetected: Boolean(statsAfter.reopenedByOldCode),
    before: {
      userVersion: before.userVersion, schemaFloor: before.schemaFloor, counts: before.counts,
      heldIds: before.held.map(h => h.id), unknownIds: before.unknown.map(u => u.id), pendingIds: before.pending.map(p => p.id),
      seenByOutcome: before.seenByOutcome, quota: before.quota, journals: before.journals,
    },
    after: {
      userVersion: after.userVersion, schemaFloor: after.schemaFloor, counts: after.counts,
      heldIds: after.held.map(h => h.id), unknownIds: after.unknown.map(u => u.id), pendingIds: after.pending.map(p => p.id),
      seenByOutcome: after.seenByOutcome, quota: after.quota, journals: after.journals,
    },
    stats: statsAfter,
    warns,
    newUnknownIds,
    newSeenLegacy,
    checks: {
      gateReleased: !issues.some(i => i.name === 'gate-released'),
      schemaAtV3: !issues.some(i => i.name === 'schema-at-v3'),
      noSendingLeft: !issues.some(i => i.name === 'no-sending-left'),
      heldPreserved: !issues.some(i => i.name === 'held-preserved'),
      unknownPreserved: !issues.some(i => i.name === 'unknown-preserved'),
      unknownBodyCleared: !issues.some(i => i.name === 'unknown-body-cleared'),
      seenPreserved: !issues.some(i => i.name === 'seen-preserved'),
      quotaContinuous: !issues.some(i => i.name === 'quota-continuous'),
      journalsContinuous: !issues.some(i => i.name === 'journals-continuous'),
      noSilentOutboxLoss: !issues.some(i => i.name === 'no-silent-outbox-loss'),
    },
    issues,
    risk,
  }
}

function parseCli(argv) {
  const args = argv.slice(2)
  const command = args[0]
  const options = {}
  for (let i = 1; i < args.length; i++) {
    const key = args[i]
    if (!key.startsWith('--')) continue
    const name = key.slice(2)
    const next = args[i + 1]
    if (next === undefined || next.startsWith('--')) options[name] = 'true'
    else { options[name] = next; i++ }
  }
  return { command, options }
}

function main() {
  const { command, options } = parseCli(process.argv)
  const usage = 'usage: node scripts/rollback-prepare.mjs <scan|prepare|authorize|reconcile> --db <file> [--backup-dir <dir>] [--backup-file <file>]'
  if (!command || command === '--help' || !options.db) { console.log(usage); process.exitCode = 2; return }
  try {
    let result
    if (command === 'scan') result = riskScan(options.db)
    else if (command === 'prepare') result = prepareRollback(options.db, { backupDir: options['backup-dir'], backupFile: options['backup-file'] })
    else if (command === 'authorize') result = authorizeRollback(options.db)
    else if (command === 'reconcile') result = reconcileRollback(options.db)
    else { console.log(usage); process.exitCode = 2; return }
    console.log(JSON.stringify(result, null, 2))
    if (result && result.ok === false) process.exitCode = 1
  } catch (error) {
    console.log(JSON.stringify({ ok: false, phase: error?.phase || 'unknown', error: error?.message || String(error), details: error?.details || null }, null, 2))
    process.exitCode = 1
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) main()
