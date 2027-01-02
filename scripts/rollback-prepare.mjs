#!/usr/bin/env node
// 小满 · 主动分享安全回退准备工具（R4-H08-G3-R3 建立，R4-H08-G3-R4/R5/R6 完善；独立运维脚本，不随发行包分发）
//
// 所有者批准的流程：
//   停止新动作 → 创建快照 → 迁移旧状态并保留 held → 核对全部已发起的在途动作 → 风险扫描
//   → SQLite 存储层闸门 → 授权交接 → 旧版运行与再升级核对。
//
// 复用：
//   - overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs 的 v3 存储 API（openQqDurableStore /
//     settleInflightForHandover / stats）与全部 SQLite 事务语义；
//   - node:sqlite（Node ≥ 22.5）内置能力（VACUUM INTO / BEFORE 触发器 / RAISE(ABORT) /
//     BEGIN IMMEDIATE 写锁 / 未提交事务整体回滚）。
//
// 边界（如实声明）：
//   - 闸门只存在于“运行过本工具 prepare 的库”。从未迁移或未建立闸门的旧数据库，直接启动旧程序
//     无法由新版代码阻止；本工具不能预防，只能在协议覆盖的库上 fail-closed，并事后检测旧版痕迹。
//   - 停写（关闭新版进程、不再触发新动作）是运维前置条件；checkWriteStop 只是在探测瞬间取得/释放
//     SQLite 写锁，结果显式标记 provesProcessesStopped=false，不能识别空闲旧进程，也不能证明所有
//     旧进程已停止。prepare 另用「停写前逻辑状态指纹 vs 新快照」「迁移前版本/控制字段」「快照期望变换
//     vs 结算后/武装后实际状态」检测 prepare 窗口内可观察到的协议外写入（含纯 user_version 覆盖）；
//     检测到即中止本回退周期，不装闸门不授权。
//   - 快照按回退周期绑定：先在库 meta(outbox.rollbackCycle) 绑定周期，再拍快照（快照内嵌同一周期标识），
//     并把快照路径/哈希/周期登记到 meta(outbox.rollbackSnapshot)。同一周期中断重试复用原始快照；
//     reconcile 成功后关闭周期，下一次 prepare 归档旧快照并新拍当前状态。
//   - 快照归档有界：归档件的数量与总字节数受预算约束（默认见 ROLLBACK_SNAPSHOT_BUDGET，可由命令行调整）。
//     预算不足时拒绝开始新周期；本工具绝不删除历史备份，是否清理由所有者决定。
//   - 授权绑定：authorize 只在「存在活动回退周期 + 存在与该周期绑定的 prepare 校验标记 + 该周期快照
//     仍然有效（完整性/周期/哈希一致）+ 当前逻辑状态仍等于快照期望的结算后状态」时才写入授权标志。
//     prepare 的任何中止都在同一事务内清除周期与校验标记，异常中止后不能再用授权入口放行。
//   - 再升级核对不产生“已提交的无闸门状态”：reconcile 先在一个只收紧的事务内撤销授权，随后在同一个
//     未提交的写事务内解除闸门、执行 v3 重开迁移并完成全部连续性核对；全部通过才提交（解除闸门与
//     关闭周期原子生效）。任一失败或进程被强制结束都整体回滚到“闸门武装且未授权”。核对期间本工具
//     持有 SQLite 写锁，其他连接（含旧版）的写入由 SQLite 以 busy/locked 拒绝。
//   - 技术限制：若“撤销授权/恢复闸门”这一收紧事务本身因存储故障失败，库保持核对前的状态，本工具无法
//     单方面收紧，结果如实报告 failClosed=false 与 requiresManualStop；此时必须由运维实际停止全部
//     旧版进程并且不得启动旧版，排除存储故障后重跑。核对期间同样不得启动新版进程。
//   - 本工具不决定分享新鲜期、不决定确定拒绝后的重试策略，也不实际回退生产环境或外发消息。
//
// 用法（必须显式给出 --db，无默认生产路径）：
//   node scripts/rollback-prepare.mjs scan      --db <qq-bridge.sqlite>
//   node scripts/rollback-prepare.mjs prepare   --db <qq-bridge.sqlite> [--backup-dir <dir>] [--backup-file <file>]
//                                                         [--snapshot-max-archives <n>] [--snapshot-max-archive-bytes <n>]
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
// R5：prepare 校验标记（授权绑定活动周期与快照）、当前周期快照绑定、无闸门窗口标记。
// R6：无闸门窗口一经登记就在同一事务清除 prepare 校验标记与快照绑定；标记未清除前 authorize 一律拒绝，
// 已授权状态也不能让 prepare 返回 noop——必须完整重新校验成功并清除标记后才可重新授权。
export const ROLLBACK_PREPARED_KEY = 'outbox.rollbackPrepared'
export const ROLLBACK_SNAPSHOT_KEY = 'outbox.rollbackSnapshot'
export const ROLLBACK_UNPROTECTED_KEY = 'outbox.rollbackUnprotectedWindow'

// R5：快照归档预算（只约束归档件，当前周期快照不计入）。超出即拒绝开始新周期，不删除任何历史备份。
export const ROLLBACK_SNAPSHOT_BUDGET = Object.freeze({ maxArchives: 7, maxArchiveBytes: 1024 * 1024 * 1024 })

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

// 周期相关的全部控制键：关闭/中止周期时在同一事务内一起清除。
const CYCLE_META_KEYS = Object.freeze([ROLLBACK_CYCLE_KEY, ROLLBACK_PREPARED_KEY, ROLLBACK_SNAPSHOT_KEY, ROLLBACK_UNPROTECTED_KEY])
// 与 openQqDurableStore 默认值一致（prepare/reconcile 打开 store 时未传 retryMs）。
const STORE_DEFAULT_RETRY_MS = 60 * 1000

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
function metaValueOn(db, key) {
  if (!hasTable(db, 'meta')) return undefined
  try { return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value } catch { return undefined }
}
function metaPut(db, key, value) {
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value))
}
function metaDelete(db, keys) {
  if (!keys.length || !hasTable(db, 'meta')) return
  db.prepare('DELETE FROM meta WHERE key IN (' + keys.map(() => '?').join(', ') + ')').run(...keys)
}
function readControlOn(db) {
  return { userVersion: Number(db.prepare('PRAGMA user_version').get()?.user_version || 0), schemaFloor: Number(metaValueOn(db, 'outbox.schemaFloor') || 0) }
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

/** 在已开启的写事务内安装闸门（DDL + 结构校验 + 标志）；不改变已存在的授权标志。 */
function armGateOn(db) {
  db.exec(GATE_DDL)
  const gate = gateTriggerStatus(db)
  if (!gate.allValid) {
    const bad = Object.entries(gate.triggers).filter(([, v]) => !v.valid).map(([kind]) => kind)
    throw new Error('rollback-gate 触发器校验失败（存在同名冲突或结构不符）: ' + bad.join(','))
  }
  metaPut(db, ROLLBACK_GATE_KEYS.gate, '1')
  if (metaValueOn(db, ROLLBACK_GATE_KEYS.authorized) !== '1') metaPut(db, ROLLBACK_GATE_KEYS.authorized, '0')
}

/** 在已开启的写事务内解除闸门（删除三条触发器 + 两个 meta 键）。返回本次实际移除的名称。 */
function releaseGateOn(db) {
  const triggerNames = Object.values(ROLLBACK_GATE_TRIGGERS)
  const presentTriggers = db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name IN (?, ?, ?)").all(...triggerNames).map(row => row.name)
  const presentKeys = hasTable(db, 'meta')
    ? db.prepare('SELECT key FROM meta WHERE key IN (?, ?)').all(ROLLBACK_GATE_KEYS.gate, ROLLBACK_GATE_KEYS.authorized).map(row => row.key)
    : []
  for (const name of triggerNames) db.exec('DROP TRIGGER IF EXISTS ' + name)
  metaDelete(db, [ROLLBACK_GATE_KEYS.gate, ROLLBACK_GATE_KEYS.authorized])
  return { droppedTriggers: presentTriggers, removedKeys: presentKeys }
}

function snapshotBindingOn(db) {
  const raw = metaValueOn(db, ROLLBACK_SNAPSHOT_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && typeof parsed.path === 'string' && typeof parsed.sha256 === 'string'
      ? { path: parsed.path, sha256: parsed.sha256, cycleId: parsed.cycleId ?? null }
      : null
  } catch { return null }
}

/** 在已开启的写事务内写入 prepare 校验标记：绑定当前活动周期与该周期快照。 */
function writePreparedMarkerOn(db, { revalidated = false } = {}) {
  const cycle = metaValueOn(db, ROLLBACK_CYCLE_KEY) ?? null
  const snapshot = snapshotBindingOn(db)
  metaPut(db, ROLLBACK_PREPARED_KEY, JSON.stringify({ cycle, snapshot }))
  if (revalidated) metaDelete(db, [ROLLBACK_UNPROTECTED_KEY])
}

function preparedMarkerOn(db) {
  const raw = metaValueOn(db, ROLLBACK_PREPARED_KEY)
  if (raw === undefined || raw === null) return null
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' ? parsed : { invalid: raw }
  } catch { return { invalid: raw } }
}

/** 在已开启的写事务内关闭回退周期（清除周期、校验标记、快照绑定与无闸门窗口标记）。返回被清除的周期标识或 null。 */
function clearCycleOn(db) {
  const previous = metaValueOn(db, ROLLBACK_CYCLE_KEY) ?? null
  metaDelete(db, [...CYCLE_META_KEYS])
  return previous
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
  const metaValue = key => metaValueOn(db, key)
  const gate = tables.outbox && tables.meta ? gateTriggerStatus(db) : { triggers: {}, allPresent: false, allValid: false }
  const schemaFloorRaw = metaValue('outbox.schemaFloor')
  const prepared = tables.meta ? preparedMarkerOn(db) : null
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
    // R5：授权绑定摘要（不暴露本机快照路径）与无闸门窗口标记。
    rollbackPrepared: prepared ? {
      cycle: prepared.cycle ?? null,
      snapshotBound: Boolean(prepared.snapshot?.path),
      snapshotSha256: prepared.snapshot?.sha256 ?? null,
      invalid: prepared.invalid === true,
    } : null,
    unprotectedWindow: metaValue(ROLLBACK_UNPROTECTED_KEY) === '1',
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
  if (risk.inflightUndispatchedSending > 0) blockers.push('inflight-dispatched-sending')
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
      let cycleId = null
      if (hasTable(db, 'meta')) {
        try { cycleId = db.prepare('SELECT value FROM meta WHERE key = ?').get(ROLLBACK_CYCLE_KEY)?.value ?? null } catch { cycleId = null }
      }
      return { ok: integrity.length === 1 && integrity[0] === 'ok' && hasOutbox, integrity, hasOutbox, ...readControlOn(db), cycleId }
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

/** 关闭回退周期（仅在 prepare 中止或 reconcile 全部核对通过时调用）。返回被清除的周期标识或 null。 */
function clearRollbackCycle(file) {
  return withDb(file, { timeout: 5000 }, db => {
    db.exec('BEGIN IMMEDIATE')
    try { const previous = clearCycleOn(db); db.exec('COMMIT'); return previous }
    catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
  })
}

/** 把当前周期的快照（路径/哈希/周期）登记到库 meta，供授权时校验“有效快照”。 */
function bindSnapshotInMeta(file, snapshot) {
  try {
    withDb(file, { timeout: 5000 }, db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
        metaPut(db, ROLLBACK_SNAPSHOT_KEY, JSON.stringify({ path: path.resolve(snapshot.path), sha256: snapshot.sha256, cycleId: snapshot.cycleId }))
        db.exec('COMMIT')
      } catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
    })
  } catch (error) {
    if (error instanceof RollbackError) throw error
    throw new RollbackError('snapshot', '登记快照绑定失败（未进入迁移，不交接执行权）: ' + (error?.message || String(error)))
  }
}

/** 已归档的历史快照（本工具命名规则：<快照名>.stale-cycle-<周期>[-n]）。 */
function listArchivedSnapshots(backupFile) {
  const dir = path.dirname(backupFile)
  const base = path.basename(backupFile)
  const isSqlite = base.toLowerCase().endsWith('.sqlite')
  const stem = isSqlite ? base.slice(0, -7) : base
  const ext = isSqlite ? '.sqlite' : ''
  const prefix = stem + '.stale-cycle-'
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.startsWith(prefix) && entry.name.endsWith(ext))
    .map(entry => path.join(dir, entry.name))
}

/** 归档预算检查：再归档一份既有快照是否超出数量/字节预算。超出即拒绝，不删除任何历史备份。 */
function assertArchiveBudget(backupFile, budget) {
  const archives = listArchivedSnapshots(backupFile)
  const archivedBytes = archives.reduce((total, item) => { try { return total + fs.statSync(item).size } catch { return total } }, 0)
  const incomingBytes = fs.statSync(backupFile).size
  const projected = { archives: archives.length + 1, bytes: archivedBytes + incomingBytes }
  if (projected.archives > budget.maxArchives || projected.bytes > budget.maxArchiveBytes) {
    throw new RollbackError('snapshot-budget', '快照归档预算已满，拒绝开始新的回退周期（库未被修改；未删除任何历史备份）。请由所有者决定移走/清理历史归档，或显式提高预算后重试。', {
      backupFile,
      budget,
      current: { archives: archives.length, bytes: archivedBytes },
      projected,
      requiresOwnerDecision: true,
    })
  }
  return projected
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

const snapshotResult = (snapshotFile, checked, cycleId, reused) => ({
  path: snapshotFile, sha256: sha256File(snapshotFile), bytes: fs.statSync(snapshotFile).size, reused, integrity: 'ok',
  userVersion: checked.userVersion, schemaFloor: checked.schemaFloor, cycleId, snapshotCycleId: checked.cycleId,
})

/**
 * 创建（或同周期复用）SQLite 一致性快照：先绑定回退周期 → VACUUM INTO 临时文件 → integrity_check
 * 与内嵌周期标识校验 → 原子发布（硬链接不覆盖；不支持硬链接时回退 rename）→ 登记快照绑定 → 返回真实文件哈希。
 * 既有快照的周期标识与当前周期相同才复用（用于崩溃中断重试）；属于旧周期则先检查归档预算，
 * 预算允许才归档旧件并新拍当前状态；损坏或非法既有快照一律 fail-closed（不跳过、不覆盖）。
 */
export function snapshotDatabase(file, backupFile, { budget = ROLLBACK_SNAPSHOT_BUDGET } = {}) {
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
    // 预算预检（只读）：既有快照若不属于当前活动周期，则归档前先确认预算；不足时在绑定新周期之前拒绝。
    if (existing) {
      const activeCycle = riskScan(file).rollbackCycle ?? null
      if (existing.cycleId !== activeCycle) assertArchiveBudget(backupFile, budget)
    }
    const cycleId = ensureRollbackCycle(file)
    let snapshot
    if (existing && existing.cycleId === cycleId) {
      snapshot = snapshotResult(backupFile, existing, cycleId, true)
    } else {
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
      snapshot = null
      for (let attempt = 0; attempt < 8 && !snapshot; attempt++) {
        if (fs.existsSync(backupFile)) {
          const nowExisting = validateSnapshotFile(backupFile)
          if (!nowExisting.ok) throw new RollbackError('snapshot', '已存在的快照文件校验失败（不覆盖）: ' + (nowExisting.error || nowExisting.integrity?.join(',')))
          if (nowExisting.cycleId === cycleId) snapshot = snapshotResult(backupFile, nowExisting, cycleId, true)
          else archiveStaleSnapshot(backupFile, nowExisting.cycleId)
          continue
        }
        try {
          // linkSync 在同目录内原子创建且遇已存在失败（EEXIST），不会覆盖并发同周期发布者。
          fs.linkSync(temp, backupFile)
          snapshot = snapshotResult(backupFile, checked, cycleId, false)
        } catch (error) {
          if (error?.code === 'EEXIST') continue
          if (!fs.existsSync(backupFile)) {
            fs.renameSync(temp, backupFile)
            snapshot = snapshotResult(backupFile, checked, cycleId, false)
          }
        }
      }
      if (!snapshot) throw new Error('快照发布与并发更新冲突，未收敛')
    }
    if (temp) { try { if (fs.existsSync(temp)) fs.rmSync(temp, { force: true }) } catch { /* ignore */ } temp = null }
    bindSnapshotInMeta(file, snapshot)
    return snapshot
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
 * 安装 SQLite 存储层闸门并写入 prepare 校验标记（在单一写事务内完成 DDL + 标志 + 结构校验 + 周期/快照绑定）。
 * 任何冲突/失败整体回滚；不改变已存在的授权标志（prepare 在已授权时不会走到这里）。
 * revalidated=true 表示本次武装发生在 prepare 的全部窗口校验通过之后，可清除无闸门窗口标记。
 */
export function armRollbackGate(file, { revalidated = false } = {}) {
  assertInputFile(file)
  try {
    withDb(file, { timeout: 5000 }, db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        armGateOn(db)
        writePreparedMarkerOn(db, { revalidated })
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
 * outbox 行身份与内容投影、outbox_seen、额度 meta、日志表指纹，以及版本/控制字段
 * （user_version、outbox.schemaFloor）。用于停写窗口写入检测（含纯版本痕迹覆盖）。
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
  return { outbox, seen, quota, journals, control: readControlOn(db) }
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
    // 迁移后的版本/控制字段：user_version 恢复为 v3，schemaFloor 只升不降。
    const control = { userVersion: QQ_STORE_SCHEMA_VERSION, schemaFloor: Math.max(state.control.schemaFloor, QQ_STORE_SCHEMA_VERSION) }
    return { ...state, outbox, control }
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
  const controlChanged = Object.keys(expected.control || {}).filter(key => expected.control[key] !== actual.control?.[key]).sort()
  if (!addedIds.length && !removedIds.length && !changedIds.length && !seenAdded.length && !seenRemoved.length && !seenChanged.length && !quotaChanged.length && !journalsChanged && !controlChanged.length) return null
  return {
    outbox: { addedIds, removedIds, changedIds },
    seen: { addedIds: seenAdded, removedIds: seenRemoved, changedIds: seenChanged },
    quotaChanged,
    journalsChanged,
    controlChanged,
    control: { expected: expected.control, actual: actual.control },
  }
}

function verifySettledAgainstSnapshot(file, snapshotPath, db = null) {
  try {
    const expected = expectedSettledState(snapshotPath)
    const actual = db ? readCanonicalState(db) : readLogicalStateFile(file)
    const differences = diffLogicalStates(expected, actual)
    return { ok: differences === null, differences }
  } catch (error) {
    return { ok: false, differences: null, error: error?.message || String(error) }
  }
}

/** 迁移前的版本痕迹检查：旧版代码一旦在快照之后打开库，会把 user_version 写回自己的旧值（随后迁移会把它恢复为 v3 并掩盖痕迹）。
 * 只比较“快照 → 迁移前”这一窗口：低于快照记录的版本/结构下限即判定窗口被破坏；快照之前已存在的旧痕迹不算窗口写入，交由迁移修复。 */
function legacyVersionOverwrite(snapshot, liveControl) {
  const changed = []
  if (liveControl.userVersion < snapshot.userVersion) changed.push('userVersion')
  if (liveControl.schemaFloor < snapshot.schemaFloor) changed.push('schemaFloor')
  return changed.length ? { controlChanged: changed, control: { snapshot: { userVersion: snapshot.userVersion, schemaFloor: snapshot.schemaFloor }, live: liveControl } } : null
}

function abortRollbackCycle(file) {
  try { return { ok: true, clearedCycleId: clearRollbackCycle(file), error: null } }
  catch (error) { return { ok: false, clearedCycleId: null, error: error?.message || String(error) } }
}

/**
 * R6：存在无闸门窗口标记时，重新 prepare 之前先在单一写事务内收紧：
 * 保留窗口标记（直到完整重新校验成功才由 armRollbackGate(revalidated) 清除），
 * 清除旧 prepare 校验标记/快照绑定使旧资格彻底失效，并恢复未授权闸门，保证重新校验期间
 * 旧版对 outbox 的写入仍被 SQLite 触发器拒绝。任何失败整体回滚并如实抛出。
 */
function tightenStaleAuthorizationForPrepare(file, initialRisk) {
  try {
    withDb(file, { timeout: 5000 }, db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        metaPut(db, ROLLBACK_UNPROTECTED_KEY, '1')
        metaDelete(db, [ROLLBACK_PREPARED_KEY, ROLLBACK_SNAPSHOT_KEY])
        metaPut(db, ROLLBACK_GATE_KEYS.authorized, '0')
        armGateOn(db)
        db.exec('COMMIT')
      } catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
    })
  } catch (error) {
    if (error instanceof RollbackError) throw error
    const stillProtected = Boolean(initialRisk?.gateArmed && initialRisk?.rollbackAuthorized === false && initialRisk?.gateTriggers?.present && initialRisk?.gateTriggers?.valid)
    throw new RollbackError('gate', '无闸门窗口后重新校验前收紧事务失败（已整体回滚，未进入快照/迁移，不交接执行权；' + (stillProtected ? '库仍为武装未授权，旧版写入仍被拒绝' : '旧授权状态未能撤销，必须立即实际停止全部旧版并人工处理') + '）: ' + (error?.message || String(error)), { requiresFreshPrepare: true, failClosed: stillProtected, requiresManualStop: !stillProtected })
  }
}

/**
 * 回退准备：停写探测（只证明瞬时写锁）→ 绑定/复用回退周期 → 快照（同周期复用，新周期新拍）
 * → 停写窗口检查（快照前/迁移前版本痕迹/结算后/装闸门后检测协议外写入）→ v3 迁移（保留 held）→ 在途结算
 * （已发起→unknown；未发起→安全退避）→ 风险扫描（不通过则中止）→ 武装 SQLite 闸门（未授权）并写入校验标记。
 * 任一步失败都会抛出带 phase 的 RollbackError，且不会置授权标志；旧版在闸门武装后、授权前同样被拒绝。
 * 检测到停写窗口内协议外写入会中止当前回退周期（同一事务清除周期与校验标记，保留快照文件作审计），
 * 不装闸门不授权；已装闸门后发现的中止保持闸门武装未授权，且该状态不能被授权入口放行。
 */
export function prepareRollback(file, { backupDir, backupFile, now = () => Date.now(), warn = () => {}, timeout = 200, budget = ROLLBACK_SNAPSHOT_BUDGET, onStage = () => {} } = {}) {
  assertInputFile(file)
  const t = nowMs(now)
  let initialRisk
  try { initialRisk = riskScan(file) } catch (error) { if (error instanceof RollbackError) throw error; throw new RollbackError('input', error?.message || String(error)) }
  if (initialRisk.rollbackAuthorized && !initialRisk.unprotectedWindow) {
    return { ok: true, action: 'noop-already-authorized', file, alreadyAuthorized: true, snapshot: null, settlement: null, migration: null, risk: initialRisk, stopWrite: null, cycle: null }
  }
  // R6：已授权但遗留无闸门窗口标记时不得 noop 绕过重新校验：先撤销旧授权并恢复未授权闸门保护。
  if (initialRisk.unprotectedWindow) tightenStaleAuthorizationForPrepare(file, initialRisk)
  const preStopState = readLogicalStateFile(file)
  const stopCheck = checkWriteStop(file, { timeout })
  const snapshot = snapshotDatabase(file, backupFile || defaultSnapshotPath(file, backupDir), { budget })
  const snapshotMeta = { path: snapshot.path, sha256: snapshot.sha256, cycleId: snapshot.cycleId }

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
        stage: 'before-snapshot', differences: preSnapshotDiff, snapshot: snapshotMeta,
        cycleAborted: aborted.ok, cycleAbortError: aborted.error,
      })
    }
  }

  const t2 = nowMs(now)
  // 迁移前版本痕迹：旧版一旦在快照后打开库，user_version 会被写回旧值（随后迁移会把它恢复为 v3 并掩盖痕迹）。
  const versionTrace = legacyVersionOverwrite(snapshot, withDb(file, { timeout: 5000, readOnly: true }, readControlOn))
  if (versionTrace) {
    const aborted = abortRollbackCycle(file)
    throw new RollbackError('stop-write', '停写窗口被破坏：快照之后、迁移之前检测到旧版覆盖版本/控制字段痕迹（低于快照记录的版本或结构下限），已中止本回退周期（未迁移、未装闸门、未授权）', {
      stage: 'before-migration', differences: versionTrace, snapshot: snapshotMeta,
      cycleAborted: aborted.ok, cycleAbortError: aborted.error,
    })
  }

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
      snapshot: snapshotMeta, cycleAborted: aborted.ok, cycleAbortError: aborted.error,
    })
  }

  let risk = riskScan(file)
  const dataBlockers = handoverBlockers(risk, { requireGate: false })
  if (dataBlockers.length) {
    throw new RollbackError('risk', '风险扫描未通过，禁止安装闸门/交接: ' + dataBlockers.join(','), { blockers: dataBlockers, risk, settlement })
  }

  try { risk = armRollbackGate(file, { revalidated: true }) } catch (error) { if (error instanceof RollbackError) throw error; throw new RollbackError('gate', error?.message || String(error)) }
  try { onStage('gate-armed') } catch { /* 观察钩子不得影响协议 */ }
  const postArmCheck = verifySettledAgainstSnapshot(file, snapshot.path)
  if (!postArmCheck.ok) {
    const aborted = abortRollbackCycle(file)
    throw new RollbackError('stop-write', '闸门武装后仍检测到停写窗口内的协议外变化，回退周期已中止（闸门保持武装未授权，校验标记已清除，授权入口拒绝放行）', {
      stage: 'after-gate', differences: postArmCheck.differences, error: postArmCheck.error || null,
      snapshot: snapshotMeta, gateArmed: true, cycleAborted: aborted.ok, cycleAbortError: aborted.error,
    })
  }
  const finalBlockers = handoverBlockers(risk, { requireGate: true })
  if (finalBlockers.length) {
    const aborted = abortRollbackCycle(file)
    throw new RollbackError('gate', '闸门武装后校验未通过，中止交接: ' + finalBlockers.join(','), { blockers: finalBlockers, risk, gateArmed: risk.gateArmed, cycleAborted: aborted.ok, cycleAbortError: aborted.error })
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
        preMigrationControlMatched: true,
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
 * 授权交接：闸门已武装且结构有效、风险扫描无阻塞项（无暴露的带依据反思、无已发起/未结算在途）之外，
 * 还必须绑定到当前活动回退周期：存在与该周期一致的 prepare 校验标记、该周期的快照仍然有效
 * （完整性/周期/哈希一致）、且当前逻辑状态仍等于快照期望的结算后状态。任一不满足即拒绝，
 * 因此异常中止（周期已清除或状态已漂移）后不能复用旧授权。重复调用幂等。
 * 不得用 v3 store 打开，避免覆盖旧版版本痕迹。
 */
export function authorizeRollback(file) {
  assertInputFile(file)
  let result = null
  try {
    withDb(file, { timeout: 5000 }, db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const risk = riskScanOn(db)
        if (risk.rollbackAuthorized && !risk.unprotectedWindow) {
          result = { ok: true, action: 'already-authorized', file, alreadyAuthorized: true, risk }
          db.exec('COMMIT')
          return
        }
        const blockers = handoverBlockers(risk, { requireGate: true })
        if (blockers.length) {
          throw new RollbackError('authorize', '交接前风险核对未通过，拒绝授权旧版: ' + blockers.join(','), { blockers, risk })
        }
        const cycle = metaValueOn(db, ROLLBACK_CYCLE_KEY) ?? null
        const marker = preparedMarkerOn(db)
        const bindingBlockers = []
        // R6：无闸门窗口标记是硬阻断；旧 prepare 资格已失效，必须先完整重新 prepare 清除标记。
        if (risk.unprotectedWindow) bindingBlockers.push('unprotected-window')
        if (!cycle) bindingBlockers.push('no-active-rollback-cycle')
        if (!marker || marker.invalid === true) bindingBlockers.push('prepare-verification-missing')
        else if (marker.cycle !== cycle) bindingBlockers.push('prepare-verification-cycle-mismatch')
        const snapshot = marker && marker.invalid !== true && marker.snapshot && typeof marker.snapshot.path === 'string' ? marker.snapshot : null
        if (!snapshot) bindingBlockers.push('snapshot-binding-missing')
        let snapshotState = null
        let differences = null
        if (!bindingBlockers.length) {
          snapshotState = validateSnapshotFile(snapshot.path)
          if (!snapshotState.ok) bindingBlockers.push('snapshot-invalid')
          else {
            if (snapshotState.cycleId !== cycle) bindingBlockers.push('snapshot-cycle-mismatch')
            let actualSha256 = null
            try { actualSha256 = sha256File(snapshot.path) } catch { /* unreadable */ }
            if (actualSha256 !== snapshot.sha256) bindingBlockers.push('snapshot-changed')
          }
          if (!bindingBlockers.length) {
            try { differences = diffLogicalStates(expectedSettledState(snapshot.path), readCanonicalState(db)) } catch (error) { differences = { error: error?.message || String(error) } }
            if (differences) bindingBlockers.push('prepared-state-drift')
          }
        }
        const binding = {
          cycle, preparedCycle: marker && marker.invalid !== true ? marker.cycle ?? null : null,
          snapshotCycleId: snapshotState?.cycleId ?? null, snapshotSha256: snapshot?.sha256 ?? null, differences,
        }
        if (bindingBlockers.length) {
          throw new RollbackError('authorize', '拒绝授权：本库未绑定到已通过校验的活动回退周期与有效快照（异常中止后的授权不可复用）: ' + bindingBlockers.join(','), { blockers: bindingBlockers, binding, risk })
        }
        metaPut(db, ROLLBACK_GATE_KEYS.authorized, '1')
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

/** 解除闸门：删除三条触发器 + 两个 meta 键（同一事务，幂等）。
 * 注意：这是运维/测试用的独立维护接口。若在回退周期仍活动时调用，库将处于“无闸门且周期未关闭”状态，
 * 之后的 reconcile 会把它判定为无闸门窗口并拒绝关闭周期（见 reconcileRollback）。 */
export function releaseRollbackGate(file) {
  assertInputFile(file)
  try {
    return withDb(file, { timeout: 5000 }, db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        const released = releaseGateOn(db)
        db.exec('COMMIT')
        return { ok: true, ...released }
      } catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
    })
  } catch (error) {
    if (error instanceof RollbackError) throw error
    throw new RollbackError('gate-release', '解除闸门失败: ' + (error?.message || String(error)))
  }
}

function captureContinuityOn(db) {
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
    rollbackCycle: metaValue(ROLLBACK_CYCLE_KEY) ?? null,
    preparedMarker: metaValue(ROLLBACK_PREPARED_KEY) ?? null,
    unprotectedWindow: metaValue(ROLLBACK_UNPROTECTED_KEY) === '1',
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
}

const captureContinuity = file => withDb(file, { timeout: 5000, readOnly: true }, captureContinuityOn)

/**
 * 在核对事务内镜像 openQqDurableStore 打开一个 v3 形状库时会执行的全部写入（与 store 的打开路径逐条对应）：
 * 旧版遗留 sending → outcome-unknown；schemaFloor/user_version 恢复；过期租约恢复。必须与 store 实现同步修改。
 * 非 v3 形状（缺少 held/basis/dispatched_at）拒绝重建：这种情况只能重新 prepare。
 */
function applyV3ReopenOn(db, { at, warn }) {
  const outboxSql = hasTable(db, 'outbox') ? String(db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'outbox'").get()?.sql || '') : ''
  const outboxCols = tableColumns(db, 'outbox')
  if (!outboxSql.includes("'held'") || !outboxCols.has('basis') || !outboxCols.has('dispatched_at') || !tableColumns(db, 'outbox_seen').has('outcome')) {
    throw new Error('outbox/outbox_seen 结构不是 v3 形状，拒绝在核对事务内自动重建（须重新执行 prepare）')
  }
  const prevVersion = Number(db.prepare('PRAGMA user_version').get()?.user_version || 0)
  const prevFloor = Number(metaValueOn(db, 'outbox.schemaFloor') || 0)
  const reopenedByOldCode = prevFloor >= QQ_STORE_SCHEMA_VERSION && prevVersion < QQ_STORE_SCHEMA_VERSION
  let legacyInFlightQuarantined = 0
  if (prevVersion < QQ_STORE_SCHEMA_VERSION) {
    // 与 v3 store 一致：旧版在途 sending 缺少发起标记，按结果未知隔离，绝不重发。
    const r = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE state = 'sending'").run()
    legacyInFlightQuarantined = Number(r?.changes || 0)
  }
  const schemaFloor = Math.max(prevFloor, QQ_STORE_SCHEMA_VERSION)
  metaPut(db, 'outbox.schemaFloor', schemaFloor)
  db.exec('PRAGMA user_version = ' + QQ_STORE_SCHEMA_VERSION)
  // 与 v3 store 的 recoverStaleOutbox({ at }) 一致：已发起且租约过期 → unknown；未发起且租约过期 → 退回待发/释放租约。
  const t = Number(at)
  const qSending = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE dispatched_at > 0 AND lease_until > 0 AND lease_until <= ? AND state = 'sending'").run(t)
  const qHeld = db.prepare("UPDATE outbox SET state = 'failed', text = '', lease_until = 0, error = 'outcome-unknown' WHERE dispatched_at > 0 AND lease_until > 0 AND lease_until <= ? AND state = 'held'").run(t)
  const quarantinedUnknown = Number(qSending?.changes || 0) + Number(qHeld?.changes || 0)
  const rSending = db.prepare("UPDATE outbox SET state = 'pending', next_attempt_at = ?, lease_until = 0, error = 'recovered-stale-lease' WHERE state = 'sending' AND dispatched_at = 0 AND lease_until <= ?").run(t + STORE_DEFAULT_RETRY_MS, t)
  const rHeld = db.prepare("UPDATE outbox SET next_attempt_at = ?, lease_until = 0, error = 'recovered-stale-lease' WHERE state = 'held' AND dispatched_at = 0 AND lease_until > 0 AND lease_until <= ?").run(t + STORE_DEFAULT_RETRY_MS, t)
  const recoveredOnOpen = Number(rSending?.changes || 0) + Number(rHeld?.changes || 0)
  if (reopenedByOldCode) warn('检测到旧版代码打开过 QQ 持久库（库内版本 ' + prevVersion + '，当前要求 ' + QQ_STORE_SCHEMA_VERSION + '）；带依据反思仍处于隔离状态，已重新校验')
  if (legacyInFlightQuarantined > 0) warn('旧版在途消息缺少发起标记，' + legacyInFlightQuarantined + ' 条按结果未知保留，不自动重发')
  return { prevVersion, prevFloor, schemaFloor, userVersion: QQ_STORE_SCHEMA_VERSION, reopenedByOldCode, legacyInFlightQuarantined, recoveredOnOpen, quarantinedOnOpen: legacyInFlightQuarantined + quarantinedUnknown }
}

/** 与 openQqDurableStore().stats() 同形的只读统计（在核对事务内读取）。 */
function reopenStatsOn(db, file, reopen) {
  const n = sql => Number(db.prepare(sql).get()?.n || 0)
  return {
    file, mode: 'sqlite-wal', schema: QQ_STORE_SCHEMA_VERSION, schemaFloor: reopen.schemaFloor,
    ownerTurns: hasTable(db, 'owner_journal') ? n('SELECT COUNT(*) AS n FROM owner_journal') : 0,
    groups: hasTable(db, 'group_journal') ? n('SELECT COUNT(DISTINCT group_id) AS n FROM group_journal') : 0,
    pendingOutbox: n("SELECT COUNT(*) AS n FROM outbox WHERE state IN ('pending','sending','held')"),
    recoveredOnOpen: reopen.recoveredOnOpen, quarantinedOnOpen: reopen.quarantinedOnOpen,
    reopenedByOldCode: Boolean(reopen.reopenedByOldCode), legacyInFlightQuarantined: reopen.legacyInFlightQuarantined,
    sending: n("SELECT COUNT(*) AS n FROM outbox WHERE state = 'sending'"),
    heldReflections: n("SELECT COUNT(*) AS n FROM outbox WHERE state = 'held'"),
    quarantinedUnknown: n("SELECT COUNT(*) AS n FROM outbox WHERE state = 'failed' AND error = 'outcome-unknown'"),
  }
}

const preparedMarkerValue = c => c.preparedMarker !== null && c.preparedMarker !== undefined

const continuitySummary = c => ({
  userVersion: c.userVersion, schemaFloor: c.schemaFloor, counts: c.counts,
  heldIds: c.held.map(h => h.id), unknownIds: c.unknown.map(u => u.id), pendingIds: c.pending.map(p => p.id),
  seenByOutcome: c.seenByOutcome, quota: c.quota, journals: c.journals,
})

const UNPROTECTED_WINDOW_NOTE = '本回退周期内曾出现“周期仍活动但闸门不存在”的窗口（独立解除闸门或旧版核对工具崩溃留下），该窗口内的旧版写入无法被事后证明；旧 prepare 校验资格已失效，须重新执行完整 prepare 校验并清除标记后才能重新授权或关闭周期，期间不得启动旧版。'

/**
 * 旧版停用后的再升级核对（R5：全程不产生已提交的无闸门状态）：
 *   ① 采集核对前状态（只读）；
 *   ② 收紧事务：撤销授权（只收紧）。若进入时“周期仍活动但闸门不存在”，在同一事务内登记无闸门窗口标记并恢复未授权闸门；
 *   ③ 核对事务：在同一未提交写事务内解除闸门 → 镜像 v3 重开迁移 → 采集核对后状态 → 连续性核对；
 *      全部通过才提交（解除闸门 + 关闭周期原子生效），任一失败整体回滚，库回到“闸门武装且未授权”。
 * 进程在 ③ 内任一点被强制结束时，SQLite 丢弃未提交事务，结果同样是“闸门武装且未授权”。
 * 核对期间本工具持有写锁：其他连接（含旧版）的写入由 SQLite 拒绝。重复调用（已核对库）保持幂等。
 */
export function reconcileRollback(file, { now = () => Date.now(), warn = () => {}, onStage = () => {} } = {}) {
  assertInputFile(file)
  const warns = []
  const emitWarn = m => { warns.push(String(m)); try { warn(String(m)) } catch { /* ignore */ } }
  // 阶段通知（只观察、不改变协议；用于运维观测与“强制结束进程”验证）：entry → tightened → released-uncommitted
  // → reopened-uncommitted → checks-done。
  const stage = name => { try { onStage(name) } catch { /* 观察钩子不得影响协议 */ } }
  let before
  try { before = captureContinuity(file) } catch (error) {
    if (error instanceof RollbackError) throw error
    throw new RollbackError('reconcile', '再升级核对前状态采集失败: ' + (error?.message || String(error)))
  }
  // 从未运行过 v3/schemaFloor 的旧库不属于本协议覆盖范围：拒绝在此悄悄升级，避免冒充“已核对”。
  const gatePresentAtEntry = before.gate.armed || before.gate.triggers.some(t => t.present)
  if (!(before.schemaFloor >= QQ_STORE_SCHEMA_VERSION) && !gatePresentAtEntry) {
    throw new RollbackError('reconcile', '该库从未经过 v3 迁移或建立回退闸门，拒绝对未交接库执行再升级核对')
  }
  let t
  try { t = nowMs(now) } catch (error) {
    if (error instanceof RollbackError) throw error
    throw new RollbackError('reconcile', '再升级核对时间戳无效: ' + (error?.message || String(error)))
  }
  stage('entry')
  // 无闸门窗口：周期仍活动、闸门不存在，但本周期已到达“武装 + 校验标记”（说明闸门是在授权/交接后被解除而未完成核对）。
  // 仅当周期尚未完成 prepare（无闸门、无校验标记）时不算窗口，reconcile 直接拒绝并要求先完成 prepare。
  if (!gatePresentAtEntry && before.rollbackCycle && !preparedMarkerValue(before)) {
    throw new RollbackError('reconcile', '回退周期尚未完成 prepare（未武装闸门），拒绝对未交接库执行再升级核对；请先重新执行 prepare', {
      before: continuitySummary(before), cyclePreserved: true, requiresPrepare: true,
    })
  }
  const unprotectedAtEntry = Boolean(before.rollbackCycle) && !gatePresentAtEntry && !before.gate.authorized
  const safeRisk = () => { try { return riskScan(file) } catch { return null } }

  // ② 收紧事务
  try {
    withDb(file, { timeout: 5000 }, db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        if (unprotectedAtEntry) {
          metaPut(db, ROLLBACK_UNPROTECTED_KEY, '1')
          // R6：同一事务内使旧 prepare 校验资格失效（清除校验标记与快照绑定），
          // 避免无闸门窗口之后仍保留可被 authorize 复用的绑定。
          metaDelete(db, [ROLLBACK_PREPARED_KEY, ROLLBACK_SNAPSHOT_KEY])
          armGateOn(db)
        } else if (metaValueOn(db, ROLLBACK_GATE_KEYS.authorized) === '1') {
          db.prepare('UPDATE meta SET value = ? WHERE key = ?').run('0', ROLLBACK_GATE_KEYS.authorized)
        }
        db.exec('COMMIT')
      } catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
    })
  } catch (error) {
    const riskNow = safeRisk()
    throw new RollbackError('reconcile', (unprotectedAtEntry
      ? '无法为处于无闸门窗口的库恢复闸门（库仍无闸门保护，周期与快照未动）。必须立即由运维实际停止全部旧版进程并不得启动旧版，排除存储故障后重跑 reconcile；'
      : '无法在核对前撤销授权（库保持核对前的已授权状态，闸门未被解除）。必须立即由运维实际停止全部旧版进程并不得启动旧版，排除存储故障后重跑 reconcile；') + '存储错误: ' + (error?.message || String(error)), {
      before: continuitySummary(before),
      gate: { wasArmed: before.gate.armed, wasAuthorized: before.gate.authorized, committed: false },
      gateRestored: false,
      gateRestoreError: error?.message || String(error),
      riskAfterRestore: riskNow,
      cyclePreserved: true,
      snapshotPreserved: true,
      failClosed: false,
      requiresManualStop: true,
      warns,
    })
  }

  stage('tightened')
  if (unprotectedAtEntry) {
    const riskFinal = safeRisk()
    const armed = riskFinal?.gateArmed === true && riskFinal.rollbackAuthorized === false && riskFinal.gateTriggers.valid === true
    return {
      ok: false,
      action: 'unprotected-window',
      file,
      unprotectedWindow: { detected: true, persistedFlag: riskFinal?.unprotectedWindow === true, preparedInvalidated: true, gateReArmed: armed, requiresFreshPrepare: true },
      gate: { wasArmed: before.gate.armed, wasAuthorized: before.gate.authorized, droppedTriggers: [], removedKeys: [], committed: false, restored: armed },
      gateRestored: armed,
      gateRestoreError: armed ? null : '无闸门窗口已登记但闸门恢复未成功，库仍无闸门保护',
      cycleClosed: false,
      oldCodeDetected: null,
      before: continuitySummary(before),
      after: null,
      stats: null,
      warns,
      newUnknownIds: [],
      newSeenLegacy: [],
      checks: { protectedAtEntry: false },
      issues: [{ name: 'unprotected-window-detected', detail: { note: UNPROTECTED_WINDOW_NOTE, cycle: before.rollbackCycle } }],
      safeStop: {
        failClosed: armed, gateArmed: riskFinal?.gateArmed === true, rollbackAuthorized: riskFinal?.rollbackAuthorized === true,
        cyclePreserved: true, snapshotPreserved: true, cycleClosed: false, requiresFreshPrepare: true, requiresManualStop: !armed,
      },
      risk: riskFinal,
    }
  }

  // ③ 核对事务：解除闸门与全部核对都在同一未提交事务内完成。
  let captured = null
  let released = { droppedTriggers: [], removedKeys: [], committed: false }
  try {
    withDb(file, { timeout: 5000 }, db => {
      db.exec('BEGIN IMMEDIATE')
      try {
        released = releaseGateOn(db)
        stage('released-uncommitted')
        const reopen = applyV3ReopenOn(db, { at: t, warn: emitWarn })
        stage('reopened-uncommitted')
        const after = captureContinuityOn(db)
        const risk = riskScanOn(db)
        const stats = reopenStatsOn(db, file, reopen)
        const issues = []
        const check = (name, pass, detail) => { if (!pass) issues.push({ name, detail }); return pass }

        check('gate-released', !risk.gateArmed && !risk.rollbackAuthorized && !risk.gateTriggers.present && !risk.gateTriggers.valid, { riskGate: risk.gateTriggers })
        check('schema-at-v3', risk.userVersion === QQ_STORE_SCHEMA_VERSION && risk.schemaFloor >= QQ_STORE_SCHEMA_VERSION && reopen.userVersion === QQ_STORE_SCHEMA_VERSION, { userVersion: risk.userVersion, schemaFloor: risk.schemaFloor })
        check('no-sending-left', risk.inflightDispatched === 0 && risk.inflightUndispatchedSending === 0 && after.sending.length === 0, { inflightDispatched: risk.inflightDispatched, inflightUndispatchedSending: risk.inflightUndispatchedSending, sending: after.sending })
        check('held-preserved', JSON.stringify(before.held) === JSON.stringify(after.held), { beforeHeld: before.held.length, afterHeld: after.held.length })
        check('unknown-preserved', before.unknown.every(u => after.unknown.some(v => v.id === u.id && v.dispatched_at === u.dispatched_at)), { beforeUnknown: before.unknown.length, afterUnknown: after.unknown.length })
        check('unknown-body-cleared', after.unknownTextEmpty === true, { unknownTextEmpty: after.unknownTextEmpty })
        check('seen-preserved', before.seen.every(s => after.seen.some(a => a.id === s.id && a.seen_at === s.seen_at && a.outcome === s.outcome)), { beforeSeen: before.seen.length, afterSeen: after.seen.length })
        check('quota-continuous', JSON.stringify(before.quota) === JSON.stringify(after.quota), { before: before.quota, after: after.quota })
        check('journals-continuous', JSON.stringify(before.journals) === JSON.stringify(after.journals), { before: before.journals, after: after.journals })
        const afterIds = new Set(after.outboxIds)
        const seenIds = new Set(after.seen.map(s => s.id))
        const missingIds = before.outboxIds.filter(id => !afterIds.has(id) && !seenIds.has(id))
        check('no-silent-outbox-loss', missingIds.length === 0, { missingIds })
        if (before.unprotectedWindow || metaValueOn(db, ROLLBACK_UNPROTECTED_KEY) === '1') {
          issues.push({ name: 'unprotected-window-detected', detail: { note: UNPROTECTED_WINDOW_NOTE, cycle: before.rollbackCycle } })
        }

        let cycleClosed = false
        stage('checks-done')
        if (issues.length === 0) {
          clearCycleOn(db)
          cycleClosed = true
          released = { ...released, committed: true }
          db.exec('COMMIT')
        } else {
          db.exec('ROLLBACK')
        }
        captured = { released, reopen, after, risk, stats, issues, cycleClosed }
      } catch (error) { try { db.exec('ROLLBACK') } catch { /* ignore */ } throw error }
    })
  } catch (error) {
    const riskNow = safeRisk()
    const armed = riskNow?.gateArmed === true && riskNow.rollbackAuthorized === false && riskNow.gateTriggers.valid === true
    throw new RollbackError('reconcile', '再升级核对事务内失败（未提交的闸门解除已整体回滚，闸门保持武装未授权；保留周期与快照）: ' + (error?.message || String(error)), {
      before: continuitySummary(before),
      gate: { ...released, committed: false },
      gateRestored: armed,
      gateRestoreError: armed ? null : '闸门未处于武装未授权状态，必须立即由运维实际停止全部旧版进程并不得启动旧版',
      riskAfterRestore: riskNow,
      cyclePreserved: true,
      snapshotPreserved: true,
      failClosed: armed,
      requiresManualStop: !armed,
      warns,
    })
  }

  const { released: gateResult, reopen, after, risk, stats, issues, cycleClosed } = captured
  const beforeUnknownIds = new Set(before.unknown.map(u => u.id))
  const newUnknownIds = after.unknown.filter(u => !beforeUnknownIds.has(u.id)).map(u => u.id)
  const beforeSeenIds = new Set(before.seen.map(s => s.id))
  const newSeenLegacy = after.seen.filter(s => !beforeSeenIds.has(s.id) && s.outcome === 'legacy').map(s => s.id)
  const riskFinal = safeRisk() || risk
  const gateRestored = issues.length > 0
  const requiresFreshPrepare = issues.some(i => i.name === 'unprotected-window-detected')
  const safeStop = issues.length > 0
    ? {
        failClosed: true, gateArmed: riskFinal?.gateArmed === true, rollbackAuthorized: riskFinal?.rollbackAuthorized === true,
        cyclePreserved: true, snapshotPreserved: true, cycleClosed: false, requiresFreshPrepare,
      }
    : {
        failClosed: false, gateArmed: riskFinal?.gateArmed === true, rollbackAuthorized: riskFinal?.rollbackAuthorized === true,
        cyclePreserved: false, snapshotPreserved: true, cycleClosed,
      }

  return {
    ok: issues.length === 0,
    action: gatePresentAtEntry ? 'reconciled' : 'already-reconciled',
    file,
    gate: { wasArmed: before.gate.armed, wasAuthorized: before.gate.authorized, ...gateResult, restored: gateRestored },
    gateRestored,
    gateRestoreError: null,
    cycleClosed,
    oldCodeDetected: Boolean(reopen.reopenedByOldCode),
    before: continuitySummary(before),
    after: continuitySummary(after),
    stats,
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
      protectedWindow: !requiresFreshPrepare,
    },
    issues,
    safeStop,
    risk: riskFinal,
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

function parseBudget(options) {
  const budget = { ...ROLLBACK_SNAPSHOT_BUDGET }
  for (const [flag, key] of [['snapshot-max-archives', 'maxArchives'], ['snapshot-max-archive-bytes', 'maxArchiveBytes']]) {
    const raw = options[flag]
    if (raw === undefined) continue
    const value = Number(raw)
    if (!Number.isInteger(value) || value < 1) throw new RollbackError('input', '--' + flag + ' 必须是正整数')
    budget[key] = value
  }
  return budget
}

function main() {
  const { command, options } = parseCli(process.argv)
  const usage = 'usage: node scripts/rollback-prepare.mjs <scan|prepare|authorize|reconcile> --db <file> [--backup-dir <dir>] [--backup-file <file>] [--snapshot-max-archives <n>] [--snapshot-max-archive-bytes <n>]'
  if (!command || command === '--help' || !options.db) { console.log(usage); process.exitCode = 2; return }
  try {
    let result
    if (command === 'scan') result = riskScan(options.db)
    else if (command === 'prepare') result = prepareRollback(options.db, { backupDir: options['backup-dir'], backupFile: options['backup-file'], budget: parseBudget(options) })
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
