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
//   - 停写（关闭新版进程、不再触发新动作）是运维前置条件；checkWriteStop 只是在探测瞬间取得/释放
//     SQLite 写锁，结果显式标记 provesProcessesStopped=false，不能识别空闲旧进程，也不能证明所有
//     旧进程已停止。prepare 另用「停写前逻辑状态指纹 vs 新快照」与「快照期望变换 vs 结算后/武装后
//     实际状态」检测 prepare 窗口内可观察到的协议外写入；检测到即中止本回退周期，不装闸门不授权。
//   - 快照按回退周期绑定：先在库 meta(outbox.rollbackCycle) 绑定周期，再拍快照（快照内嵌同一周期标识）。
//     同一周期中断重试复用原始快照；reconcile 成功后关闭周期，下一次 prepare 归档旧快照并新拍当前状态。
//   - 再升级核对解除闸门后任何失败（重开失败/一致性检查失败）都会自动重新武装未授权闸门（fail-closed），
//     保留回退周期与快照；修复后重跑 reconcile 可继续完成。
//   - 本工具不决定分享新鲜期、不决定确定拒绝后的重试策略，也不实际回退生产环境或外发消息。
//
// 用法（必须显式给出 --db，无默认生产路径）：
//   node scripts/rollback-prepare.mjs scan      --db <qq-bridge.sqlite>
//   node scripts/rollback-prepare.mjs prepare   --db <qq-bridge.sqlite> [--backup-dir <dir>] [--backup-file <file>]
//   node scripts/rollback-prepare.mjs authorize --db <qq-bridge.sqlite>
//   node scripts/rollback-prepare.mjs reconcile --db <qq-bridge.sqlite>
import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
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

// 回退周期标识（写在本库 meta；先绑定周期再拍快照，快照内嵌同一周期标识用于校验）。
export const ROLLBACK_CYCLE_KEY = 'outbox.rollbackCycle'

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
const newRollbackCycleId = () => 'rc-' + Date.now().toString(36) + '-' + randomBytes(4).toString('hex')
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
    rollbackCycle: metaValue(ROLLBACK_CYCLE_KEY) ?? null,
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
 * 停写检查（运维前置步骤的客观部分）：尝试短暂取得 SQLite 写锁后立即释放。
 * 任一其他连接正持有写事务（或未停止写入）则失败，不允许进入快照之后的任何步骤。
 * 返回对象显式声明边界：只证明探测瞬间没有其他写事务，provesProcessesStopped 恒为 false，
 * 空闲旧进程、未停止的新动作或探测之后的写入都不在本次检查证明范围内。
 */
export function checkWriteStop(file, { timeout = 200 } = {}) {
  assertInputFile(file)
  let db
  try {
    db = new DatabaseSync(file, { timeout })
    db.exec('BEGIN IMMEDIATE')
    db.exec('ROLLBACK')
    return {
      ok: true,
      writeLockAcquired: true,
      checkedAt: Date.now(),
      mechanism: 'sqlite-begin-immediate-rollback-probe',
      scope: 'instantaneous-write-lock-check',
      provesProcessesStopped: false,
      provesNewActionsStopped: false,
      limitation: '仅证明本次探测瞬间没有其他连接持有写事务；无法发现空闲旧进程、未停止的新动作或探测之后的写入。停写须由运维确认全部旧进程已停止并停止新动作。',
    }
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
      let cycleId = null
      if (hasTable(db, 'meta')) {
        try { cycleId = db.prepare('SELECT value FROM meta WHERE key = ?').get(ROLLBACK_CYCLE_KEY)?.value ?? null } catch { cycleId = null }
      }
      return { ok: integrity.length === 1 && integrity[0] === 'ok' && hasOutbox, integrity, hasOutbox, userVersion, cycleId }
    })
  } catch (error) { return { ok: false, error: error?.message || String(error) } }
}

/**
 * 绑定或复用回退周期：同一周期中断重试返回同一标识；reconcile 成功后周期关闭，下次 prepare 生成新标识。
 * 在单一写事务内读取/写入，串行化并发 prepare 的首次绑定。
 */
function ensureRollbackCycle(file) {
  try {
    return withDb(file, { timeout: 5000 }, db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
        const existing = db.prepare('SELECT value FROM meta WHERE key = ?').get(ROLLBACK_CYCLE_KEY)?.value
        if (existing) { db.exec('COMMIT'); return String(existing) }
        const id = newRollbackCycleId()
        db.prepare('INSERT INTO meta(key, value) VALUES(?, ?)').run(ROLLBACK_CYCLE_KEY, id)
        db.exec('COMMIT')
        return id
      } catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
    })
  } catch (error) {
    if (error instanceof RollbackError) throw error
    throw new RollbackError('snapshot', '绑定回退周期失败（未进入迁移，不交接执行权）: ' + (error?.message || String(error)))
  }
}

/** 关闭回退周期（仅在 reconcile 全部核对通过后调用）。返回被清除的周期标识或 null。 */
function clearRollbackCycle(file) {
  return withDb(file, { timeout: 5000 }, db => {
    db.exec('BEGIN IMMEDIATE')
    try {
      let previous = null
      if (hasTable(db, 'meta')) {
        try { previous = db.prepare('SELECT value FROM meta WHERE key = ?').get(ROLLBACK_CYCLE_KEY)?.value ?? null } catch { previous = null }
        if (previous !== null) db.prepare('DELETE FROM meta WHERE key = ?').run(ROLLBACK_CYCLE_KEY)
      }
      db.exec('COMMIT')
      return previous
    } catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
  })
}

/** 已存在但不属于当前周期的快照：改名归档保留（绝不静默复用或覆盖），文件名带原周期标识。 */
function archiveStaleSnapshot(backupFile, staleCycleId) {
  const tag = /^[A-Za-z0-9_-]{1,64}$/.test(String(staleCycleId || '')) ? String(staleCycleId) : 'unbound'
  const dir = path.dirname(backupFile)
  const base = path.basename(backupFile)
  const isSqlite = base.toLowerCase().endsWith('.sqlite')
  const stem = isSqlite ? base.slice(0, -7) : base
  const ext = isSqlite ? '.sqlite' : ''
  for (let n = 1; n <= 1000; n++) {
    const candidate = path.join(dir, stem + '.stale-cycle-' + tag + (n === 1 ? '' : '-' + n) + ext)
    if (fs.existsSync(candidate)) continue
    try { fs.renameSync(backupFile, candidate); return candidate } catch (error) {
      if (error?.code === 'ENOENT') return null
      if (fs.existsSync(candidate)) continue
      throw error
    }
  }
  throw new Error('无法归档旧周期快照（归档文件名耗尽）')
}

/**
 * 创建（或同周期复用）SQLite 一致性快照：先绑定回退周期 → VACUUM INTO 临时文件 → integrity_check
 * 与内嵌周期标识校验 → 原子发布（硬链接不覆盖；不支持硬链接时回退 rename）→ 返回真实文件哈希。
 * 既有快照的周期标识与当前周期相同才复用（用于崩溃中断重试）；属于旧周期则归档旧件后新拍当前状态，
 * 损坏或非法既有快照一律 fail-closed（不跳过、不覆盖）。
 */
export function snapshotDatabase(file, backupFile) {
  assertInputFile(file)
  if (!backupFile) throw new RollbackError('snapshot', '需要快照文件路径')
  if (path.resolve(backupFile) === path.resolve(file)) throw new RollbackError('snapshot', '快照路径不能与源数据库相同')
  let temp = null
  try {
    fs.mkdirSync(path.dirname(backupFile), { recursive: true })
    let existing = null
    if (fs.existsSync(backupFile)) {
      existing = validateSnapshotFile(backupFile)
      if (!existing.ok) {
        // 并发窗口：另一进程可能刚把旧周期快照改名归档移走；确认不存在后按无既有快照继续，否则 fail-closed。
        if (fs.existsSync(backupFile)) throw new RollbackError('snapshot', '已存在的快照文件校验失败（不覆盖）: ' + (existing.error || existing.integrity?.join(',')))
        existing = null
      }
    }
    const cycleId = ensureRollbackCycle(file)
    if (existing && existing.cycleId === cycleId) {
      return { path: backupFile, sha256: sha256File(backupFile), bytes: fs.statSync(backupFile).size, reused: true, integrity: 'ok', userVersion: existing.userVersion, cycleId, snapshotCycleId: existing.cycleId }
    }
    if (existing) {
      const archived = archiveStaleSnapshot(backupFile, existing.cycleId)
      if (archived === null && fs.existsSync(backupFile)) throw new Error('旧周期快照归档未完成')
    }
    temp = backupFile + '.tmp-' + process.pid + '-' + randomBytes(4).toString('hex')
    if (fs.existsSync(temp)) fs.rmSync(temp, { force: true })
    withDb(file, { timeout: 5000 }, db => { db.exec("VACUUM INTO '" + temp.replaceAll("'", "''") + "'") })
    const checked = validateSnapshotFile(temp)
    if (!checked.ok) throw new RollbackError('snapshot', '快照校验失败: ' + (checked.error || checked.integrity?.join(',')))
    if (checked.cycleId !== cycleId) throw new RollbackError('snapshot', '新快照未绑定当前回退周期，拒绝发布')
    for (let attempt = 0; attempt < 8; attempt++) {
      if (fs.existsSync(backupFile)) {
        const nowExisting = validateSnapshotFile(backupFile)
        if (!nowExisting.ok) throw new RollbackError('snapshot', '已存在的快照文件校验失败（不覆盖）: ' + (nowExisting.error || nowExisting.integrity?.join(',')))
        if (nowExisting.cycleId === cycleId) {
          try { if (fs.existsSync(temp)) fs.rmSync(temp, { force: true }) } catch { /* ignore */ }
          temp = null
          return { path: backupFile, sha256: sha256File(backupFile), bytes: fs.statSync(backupFile).size, reused: true, integrity: 'ok', userVersion: nowExisting.userVersion, cycleId, snapshotCycleId: nowExisting.cycleId }
        }
        archiveStaleSnapshot(backupFile, nowExisting.cycleId)
        continue
      }
      try {
        // linkSync 在同目录内原子创建且遇已存在失败（EEXIST），不会覆盖并发同周期发布者。
        fs.linkSync(temp, backupFile)
        if (fs.existsSync(temp)) fs.rmSync(temp, { force: true })
        temp = null
        return { path: backupFile, sha256: sha256File(backupFile), bytes: fs.statSync(backupFile).size, reused: false, integrity: 'ok', userVersion: checked.userVersion, cycleId, snapshotCycleId: checked.cycleId }
      } catch (error) {
        if (error?.code === 'EEXIST') continue
        if (!fs.existsSync(backupFile)) {
          fs.renameSync(temp, backupFile)
          temp = null
          return { path: backupFile, sha256: sha256File(backupFile), bytes: fs.statSync(backupFile).size, reused: false, integrity: 'ok', userVersion: checked.userVersion, cycleId, snapshotCycleId: checked.cycleId }
        }
      }
    }
    throw new Error('快照发布与并发更新冲突，未收敛')
  } catch (error) {
    if (temp) { try { if (fs.existsSync(temp)) fs.rmSync(temp, { force: true }) } catch { /* ignore */ } }
    if (error instanceof RollbackError) throw error
    throw new RollbackError('snapshot', '创建一致性快照失败（未进入迁移，不交接执行权）: ' + (error?.message || String(error)), { backupFile })
  }
}

function openStoreForFile(file, { now, warn }) {
  return openQqDurableStore({ dir: path.dirname(file), file: path.basename(file), now: () => now, warn: m => { try { warn(String(m)) } catch { /* ignore */ } } })
}

function isSqliteBusyError(error) {
  const text = String(error?.message || error || '')
  return /database is locked|database table is locked|SQLITE_BUSY|SQLITE_LOCKED|\bbusy\b/i.test(text)
}

function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms) } catch { /* ignore */ }
}

/**
 * 打开 v3 存储并允许有界退避重试瞬时 SQLITE_BUSY/LOCKED：
 * v3 store 在设置 busy_timeout 前先执行 PRAGMA journal_mode=WAL，并发进程同时打开时可能立即返回 locked；
 * 迁移/结算阶段仍由 SQLite 事务与 busy_timeout 保证串行与幂等。仅对明确的锁冲突重试，其他错误立即抛出。
 */
function openStoreWithRetry(file, { now, warn, attempts = 40 } = {}) {
  let lastError = null
  for (let i = 0; i < attempts; i++) {
    try { return openStoreForFile(file, { now, warn }) } catch (error) {
      lastError = error
      if (!isSqliteBusyError(error) || i === attempts - 1) throw error
      sleepSync(Math.min(120, 15 + i * 5 + Math.floor(Math.random() * 20)))
    }
  }
  throw lastError
}

/** 仅执行 v3 迁移打开（真实 openQqDurableStore）并立即关闭；供分阶段验证与复用。 */
export function migrateDatabase(file, { now = () => Date.now(), warn = () => {} } = {}) {
  assertInputFile(file)
  const t = nowMs(now)
  const warns = []
  let store = null
  try {
    store = openStoreWithRetry(file, { now: t, warn: m => { warns.push(m); warn(m) } })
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
    store = openStoreWithRetry(file, { now: t, warn: m => { warns.push(m); warn(m) } })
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
 * 读取逻辑状态（不依赖 rowid/租约/错误文案等易变字段）：
 * outbox 行身份与内容投影、outbox_seen、额度 meta 与日志表指纹。用于停写窗口写入检测。
 */
function readCanonicalState(db) {
  const tables = { meta: hasTable(db, 'meta'), outbox: hasTable(db, 'outbox'), seen: hasTable(db, 'outbox_seen') }
  const outboxCols = tables.outbox ? tableColumns(db, 'outbox') : new Set()
  const basisExpr = outboxCols.has('basis') ? 'basis' : "'' AS basis"
  const dispatchExpr = outboxCols.has('dispatched_at') ? 'dispatched_at' : '0 AS dispatched_at'
  const outbox = tables.outbox
    ? db.prepare(`SELECT id, reason, created_at, state, text, attempts, ${basisExpr}, ${dispatchExpr} FROM outbox ORDER BY id ASC`).all().map(r => ({
        id: String(r.id), reason: String(r.reason ?? ''), created_at: Number(r.created_at || 0), state: String(r.state ?? ''),
        text: String(r.text ?? ''), attempts: Number(r.attempts || 0), basis: String(r.basis ?? ''), dispatched_at: Number(r.dispatched_at || 0),
      }))
    : []
  const seenCols = tables.seen ? tableColumns(db, 'outbox_seen') : new Set()
  const outcomeExpr = seenCols.has('outcome') ? 'outcome' : "'legacy' AS outcome"
  const seen = tables.seen
    ? db.prepare(`SELECT id, seen_at, ${outcomeExpr} FROM outbox_seen ORDER BY id ASC`).all().map(r => ({
        id: String(r.id), seen_at: Number(r.seen_at || 0), outcome: String(r.outcome ?? 'legacy'),
      }))
    : []
  const metaValue = key => tables.meta ? (db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null) : null
  const quota = {
    day: metaValue('outbox.day'), dayCount: metaValue('outbox.dayCount'),
    lastSentAt: metaValue('outbox.lastSentAt'), lastAttemptAt: metaValue('outbox.lastAttemptAt'),
  }
  const journalSig = name => {
    if (!hasTable(db, name)) return { n: 0, maxId: 0, sumId: 0 }
    const r = db.prepare(`SELECT COUNT(*) AS n, COALESCE(MAX(id), 0) AS maxId, COALESCE(SUM(id), 0) AS sumId FROM ${name}`).get()
    return { n: Number(r?.n || 0), maxId: Number(r?.maxId || 0), sumId: Number(r?.sumId || 0) }
  }
  const journals = { owner: journalSig('owner_journal'), group: journalSig('group_journal') }
  return { outbox, seen, quota, journals }
}

function readLogicalStateFile(file) {
  return withDb(file, { timeout: 5000, readOnly: true }, readCanonicalState)
}

/** 计算「快照按已批准协议迁移+结算后应有的最终逻辑状态」（不依赖 now/租约等易变字段）。 */
function expectedSettledState(snapshotFile) {
  return withDb(snapshotFile, { timeout: 5000, readOnly: true }, db => {
    const userVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version || 0)
    const outboxSql = hasTable(db, 'outbox') ? String(db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'outbox'").get()?.sql || '') : ''
    const hasHeldDdl = outboxSql.includes("'held'")
    const state = readCanonicalState(db)
    const outbox = state.outbox.map(row => {
      let nextState = row.state
      let text = row.text
      if (userVersion < QQ_STORE_SCHEMA_VERSION && nextState === 'sending') { nextState = 'failed'; text = '' }
      if (!hasHeldDdl && nextState === 'pending' && row.reason === 'life-reflection' && row.basis !== '') nextState = 'held'
      if ((nextState === 'sending' || nextState === 'held') && row.dispatched_at > 0) { nextState = 'failed'; text = '' }
      else if (nextState === 'sending') nextState = 'pending'
      return { ...row, state: nextState, text }
    })
    return { ...state, outbox }
  })
}

/** expected 为期望状态、actual 为实际状态；完全一致返回 null，否则返回差异明细。 */
function diffLogicalStates(expected, actual) {
  const expOutbox = new Map(expected.outbox.map(r => [r.id, r]))
  const actOutbox = new Map(actual.outbox.map(r => [r.id, r]))
  const addedIds = [...actOutbox.keys()].filter(id => !expOutbox.has(id)).sort()
  const removedIds = [...expOutbox.keys()].filter(id => !actOutbox.has(id)).sort()
  const changedIds = []
  for (const [id, exp] of expOutbox) {
    const act = actOutbox.get(id)
    if (!act) continue
    for (const key of Object.keys(exp)) { if (exp[key] !== act[key]) { changedIds.push(id); break } }
  }
  changedIds.sort()
  const expSeen = new Map(expected.seen.map(r => [r.id, r]))
  const actSeen = new Map(actual.seen.map(r => [r.id, r]))
  const seenAdded = [...actSeen.keys()].filter(id => !expSeen.has(id)).sort()
  const seenRemoved = [...expSeen.keys()].filter(id => !actSeen.has(id)).sort()
  const seenChanged = []
  for (const [id, e] of expSeen) {
    const a = actSeen.get(id)
    if (a && (e.seen_at !== a.seen_at || e.outcome !== a.outcome)) seenChanged.push(id)
  }
  seenChanged.sort()
  const quotaChanged = Object.keys(expected.quota).filter(key => expected.quota[key] !== actual.quota[key]).sort()
  const journalsChanged = JSON.stringify(expected.journals) !== JSON.stringify(actual.journals)
  if (!addedIds.length && !removedIds.length && !changedIds.length && !seenAdded.length && !seenRemoved.length && !seenChanged.length && !quotaChanged.length && !journalsChanged) return null
  return {
    outbox: { addedIds, removedIds, changedIds },
    seen: { addedIds: seenAdded, removedIds: seenRemoved, changedIds: seenChanged },
    quotaChanged,
    journalsChanged,
  }
}

function verifySettledAgainstSnapshot(file, snapshotPath) {
  try {
    const expected = expectedSettledState(snapshotPath)
    const actual = readLogicalStateFile(file)
    const differences = diffLogicalStates(expected, actual)
    return { ok: differences === null, differences }
  } catch (error) {
    return { ok: false, differences: null, error: error?.message || String(error) }
  }
}

function abortRollbackCycle(file) {
  try { return { ok: true, clearedCycleId: clearRollbackCycle(file), error: null } }
  catch (error) { return { ok: false, clearedCycleId: null, error: error?.message || String(error) } }
}

/**
 * 回退准备：停写探测（只证明瞬时写锁）→ 绑定/复用回退周期 → 快照（同周期复用，新周期新拍）
 * → 停写窗口检查（快照前/快照后/装闸门后检测协议外写入）→ v3 迁移（保留 held）→ 在途结算
 * （已发起→unknown；未发起→安全退避）→ 风险扫描（不通过则中止）→ 武装 SQLite 闸门（未授权）。
 * 任一步失败都会抛出带 phase 的 RollbackError，且不会置授权标志；旧版在闸门武装后、授权前同样被拒绝。
 * 检测到停写窗口内协议外写入会中止当前回退周期（清除周期绑定，保留快照文件作审计），不装闸门不授权。
 */
export function prepareRollback(file, { backupDir, backupFile, now = () => Date.now(), warn = () => {}, timeout = 200 } = {}) {
  assertInputFile(file)
  const t = nowMs(now)
  let initialRisk
  try { initialRisk = riskScan(file) } catch (error) { if (error instanceof RollbackError) throw error; throw new RollbackError('input', error?.message || String(error)) }
  if (initialRisk.rollbackAuthorized) {
    return { ok: true, action: 'noop-already-authorized', file, alreadyAuthorized: true, snapshot: null, settlement: null, migration: null, risk: initialRisk, stopWrite: null, cycle: null }
  }
  const preStopState = readLogicalStateFile(file)
  const stopCheck = checkWriteStop(file, { timeout })
  const snapshot = snapshotDatabase(file, backupFile || defaultSnapshotPath(file, backupDir))

  if (!snapshot.reused) {
    let snapshotState
    try { snapshotState = readLogicalStateFile(snapshot.path) } catch (error) {
      const aborted = abortRollbackCycle(file)
      throw new RollbackError('snapshot', '无法读取新快照校验停写窗口: ' + (error?.message || String(error)), { cycleAborted: aborted.ok, cycleAbortError: aborted.error })
    }
    const preSnapshotDiff = diffLogicalStates(preStopState, snapshotState)
    if (preSnapshotDiff) {
      const aborted = abortRollbackCycle(file)
      throw new RollbackError('stop-write', '停写窗口被破坏：停写检查与快照之间检测到协议外写入，已中止本回退周期（未迁移、未装闸门、未授权）', {
        stage: 'before-snapshot', differences: preSnapshotDiff, snapshot: { path: snapshot.path, sha256: snapshot.sha256 },
        cycleAborted: aborted.ok, cycleAbortError: aborted.error,
      })
    }
  }

  const t2 = nowMs(now)
  const warns = []
  let migrationStats = null
  let settlement = null
  let store = null
  try {
    try {
      store = openStoreWithRetry(file, { now: t2, warn: m => { warns.push(m); try { warn(m) } catch { /* ignore */ } } })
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

  const settledCheck = verifySettledAgainstSnapshot(file, snapshot.path)
  if (!settledCheck.ok) {
    const aborted = abortRollbackCycle(file)
    throw new RollbackError('stop-write', '停写窗口被破坏：快照之后检测到协议外的写入/状态变化，禁止安装闸门与交接（已中止本回退周期）', {
      stage: 'after-settlement', differences: settledCheck.differences, error: settledCheck.error || null,
      snapshot: { path: snapshot.path, sha256: snapshot.sha256, cycleId: snapshot.cycleId },
      cycleAborted: aborted.ok, cycleAbortError: aborted.error,
    })
  }

  let risk = riskScan(file)
  const dataBlockers = handoverBlockers(risk, { requireGate: false })
  if (dataBlockers.length) {
    throw new RollbackError('risk', '风险扫描未通过，禁止安装闸门/交接: ' + dataBlockers.join(','), { blockers: dataBlockers, risk, settlement })
  }

  try { risk = armRollbackGate(file) } catch (error) { if (error instanceof RollbackError) throw error; throw new RollbackError('gate', error?.message || String(error)) }
  const postArmCheck = verifySettledAgainstSnapshot(file, snapshot.path)
  if (!postArmCheck.ok) {
    const aborted = abortRollbackCycle(file)
    throw new RollbackError('stop-write', '闸门武装后仍检测到停写窗口内的协议外变化，回退周期已中止（闸门保持武装未授权，fail-closed）', {
      stage: 'after-gate', differences: postArmCheck.differences, error: postArmCheck.error || null,
      snapshot: { path: snapshot.path, sha256: snapshot.sha256, cycleId: snapshot.cycleId },
      gateArmed: true, cycleAborted: aborted.ok, cycleAbortError: aborted.error,
    })
  }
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
    cycle: { id: snapshot.cycleId, snapshotBound: true },
    stopWrite: {
      lockCheck: stopCheck,
      window: {
        preSnapshotStateMatched: snapshot.reused ? null : true,
        postSettlementStateMatched: true,
        postGateStateMatched: true,
      },
      provesProcessesStopped: false,
      scope: 'instantaneous-write-lock-probe-plus-window-write-detection',
      limitation: '瞬时写锁探测不证明所有旧进程已停止；本工具只检测 prepare 窗口内可观察到的协议外写入，无法发现未产生写入的空闲进程。停写仍需运维确认全部旧进程已退出并停止新动作。',
    },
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
 * 任一失败（重开异常或一致性 issues）都会重新武装未授权闸门（fail-closed），保留回退周期与原快照；
 * 仅全部检查通过才关闭回退周期（清除周期绑定）。重复调用（已核对库）保持幂等。
 */
export function reconcileRollback(file, { now = () => Date.now(), warn = () => {} } = {}) {
  assertInputFile(file)
  let before
  try { before = captureContinuity(file) } catch (error) {
    if (error instanceof RollbackError) throw error
    throw new RollbackError('reconcile', '再升级核对前状态采集失败: ' + (error?.message || String(error)))
  }
  // 从未运行过 v3/schemaFloor 的旧库不属于本协议覆盖范围：拒绝在此悄悄升级，避免冒充“已核对”。
  if (!(before.schemaFloor >= QQ_STORE_SCHEMA_VERSION) && !(before.gate.armed || before.gate.triggers.some(t => t.present))) {
    throw new RollbackError('reconcile', '该库从未经过 v3 迁移或建立回退闸门，拒绝对未交接库执行再升级核对')
  }
  let released
  try { released = releaseRollbackGate(file) } catch (error) { if (error instanceof RollbackError) throw error; throw new RollbackError('reconcile', error?.message || String(error)) }

  const restoreGateAfterFailure = () => {
    const restore = { attempted: true, ok: false, error: null, risk: null }
    try { restore.risk = armRollbackGate(file); restore.ok = true }
    catch (error) { restore.error = error?.message || String(error); try { restore.risk = riskScan(file) } catch { /* ignore */ } }
    return restore
  }
  const failClosed = error => {
    const restore = restoreGateAfterFailure()
    const wrapped = error instanceof RollbackError && error.phase === 'reconcile'
      ? error
      : new RollbackError('reconcile', '再升级核对失败: ' + (error?.message || String(error)), error instanceof RollbackError ? (error.details || {}) : {})
    wrapped.details = {
      ...(wrapped.details || {}),
      gate: wrapped.details?.gate || released,
      gateRestored: restore.ok,
      gateRestoreError: restore.error,
      riskAfterRestore: restore.risk,
      cyclePreserved: true,
      snapshotPreserved: true,
    }
    return wrapped
  }

  let t
  try { t = nowMs(now) } catch (error) { throw failClosed(error) }
  const warns = []
  let statsAfter = null
  let store = null
  try {
    try {
      store = openStoreWithRetry(file, { now: t, warn: m => { warns.push(m); try { warn(m) } catch { /* ignore */ } } })
      statsAfter = store.stats()
    } catch (error) {
      throw new RollbackError('reconcile', '解除闸门后 v3 重开失败（已恢复未授权闸门 fail-closed，保留快照与回退周期）: ' + (error?.message || String(error)), { before, gate: released, warns })
    }
  } catch (error) {
    throw failClosed(error)
  } finally { try { store?.close() } catch { /* ignore */ } }

  let output
  try {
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

    let cycleClosed = false
    if (issues.length === 0) {
      try { clearRollbackCycle(file); cycleClosed = true }
      catch (error) { issues.push({ name: 'cycle-close-failed', detail: String(error?.message || error) }) }
    }
    let gateRestored = false
    let gateRestoreError = null
    let riskFinal = risk
    let safeStop
    if (issues.length > 0) {
      const restore = restoreGateAfterFailure()
      gateRestored = restore.ok
      gateRestoreError = restore.error
      if (restore.risk) riskFinal = restore.risk
      else { try { riskFinal = riskScan(file) } catch { /* keep */ } }
      safeStop = {
        failClosed: restore.ok, gateArmed: riskFinal?.gateArmed === true, rollbackAuthorized: riskFinal?.rollbackAuthorized === true,
        cyclePreserved: true, snapshotPreserved: true, cycleClosed: false,
      }
    } else {
      try { riskFinal = riskScan(file) } catch { /* keep */ }
      safeStop = {
        failClosed: false, gateArmed: riskFinal?.gateArmed === true, rollbackAuthorized: riskFinal?.rollbackAuthorized === true,
        cyclePreserved: false, snapshotPreserved: true, cycleClosed,
      }
    }

    output = {
      ok: issues.length === 0,
      action: before.gate.armed || before.gate.triggers.some(t => t.present) ? 'reconciled' : 'already-reconciled',
      file,
      gate: { wasArmed: before.gate.armed, wasAuthorized: before.gate.authorized, ...released, restored: gateRestored },
      gateRestored,
      gateRestoreError,
      cycleClosed,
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
      safeStop,
      risk: riskFinal,
    }
  } catch (error) {
    throw failClosed(error)
  }
  return output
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
