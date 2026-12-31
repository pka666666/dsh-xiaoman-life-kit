// R4-H08-G3-R3-P · 回退安全协议「夹具级」可执行原型（不是产品代码，不进入任何候选）。
// 目的：把报告中的 停写→快照→迁移/结算→风险检测→闸门→授权旧版→恢复核对 流程
// 在真实 SQLite 上跑通，证明其可执行性与 fail-closed 边界。
// 正式回退策略（是否 drain、新鲜期、拒绝重试、真实回查）仍待所有者裁定；
// 本原型把 migrate/drain 作为两种可选模式并列演示，不替所有者做选择。
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { storeModule, sha256File } from './lab-harness.mjs'

const GATE_KEYS = { gate: 'outbox.rollbackGate', authorized: 'outbox.rollbackAuthorized' }

// 闸门触发器：由 SQLite 本身执行，因此不认识新代码的旧版本同样受约束。
// 未授权时阻止 outbox 的一切 INSERT/UPDATE/DELETE（旧版领取/回收/结算/入队全部失败）。
const GATE_DDL = `
  CREATE TRIGGER IF NOT EXISTS r3p_rollback_gate_insert BEFORE INSERT ON outbox
  WHEN (SELECT value FROM meta WHERE key = '${GATE_KEYS.gate}') = '1'
   AND IFNULL((SELECT value FROM meta WHERE key = '${GATE_KEYS.authorized}'), '0') <> '1'
  BEGIN SELECT RAISE(ABORT, 'rollback-gate: 回退未授权，禁止旧版写入 outbox'); END;
  CREATE TRIGGER IF NOT EXISTS r3p_rollback_gate_update BEFORE UPDATE ON outbox
  WHEN (SELECT value FROM meta WHERE key = '${GATE_KEYS.gate}') = '1'
   AND IFNULL((SELECT value FROM meta WHERE key = '${GATE_KEYS.authorized}'), '0') <> '1'
  BEGIN SELECT RAISE(ABORT, 'rollback-gate: 回退未授权，禁止旧版写入 outbox'); END;
  CREATE TRIGGER IF NOT EXISTS r3p_rollback_gate_delete BEFORE DELETE ON outbox
  WHEN (SELECT value FROM meta WHERE key = '${GATE_KEYS.gate}') = '1'
   AND IFNULL((SELECT value FROM meta WHERE key = '${GATE_KEYS.authorized}'), '0') <> '1'
  BEGIN SELECT RAISE(ABORT, 'rollback-gate: 回退未授权，禁止旧版写入 outbox'); END;
`

function rawExec(file, fn) {
  const d = new DatabaseSync(file)
  try { return fn(d) } finally { d.close() }
}

/** 风险检测：只读扫描，输出交接前必须核对的事实。兼容 v1/v2/v3 列差异。 */
export function riskScan(file) {
  return rawExec(file, d => {
    const n = sql => Number(d.prepare(sql).get()?.n || 0)
    const cols = new Set(d.prepare('PRAGMA table_info(outbox)').all().map(c => c.name))
    const hasBasis = cols.has('basis')
    const hasDispatched = cols.has('dispatched_at')
    const bound = hasBasis ? "basis <> ''" : '0'
    const unbound = hasBasis ? "basis = ''" : '1'
    const dispatched = hasDispatched ? 'dispatched_at' : '0'
    return {
      userVersion: d.prepare('PRAGMA user_version').get().user_version,
      schemaFloor: d.prepare("SELECT value FROM meta WHERE key = 'outbox.schemaFloor'").get()?.value || '0',
      columns: { basis: hasBasis, dispatched_at: hasDispatched },
      boundReflectionsPendingOrSending: n(`SELECT COUNT(*) AS n FROM outbox WHERE reason = 'life-reflection' AND ${bound} AND state IN ('pending','sending')`),
      heldReflections: n("SELECT COUNT(*) AS n FROM outbox WHERE state = 'held'"),
      unboundReflections: n(`SELECT COUNT(*) AS n FROM outbox WHERE reason = 'life-reflection' AND ${unbound} AND state IN ('pending','sending')`),
      inflightDispatched: n(`SELECT COUNT(*) AS n FROM outbox WHERE state IN ('sending','held') AND ${dispatched} > 0`),
      inflightUndispatchedSending: n(`SELECT COUNT(*) AS n FROM outbox WHERE state = 'sending' AND ${dispatched} = 0`),
      quarantinedUnknown: n("SELECT COUNT(*) AS n FROM outbox WHERE state = 'failed' AND error = 'outcome-unknown'"),
      normalPending: n("SELECT COUNT(*) AS n FROM outbox WHERE state = 'pending' AND reason <> 'life-reflection'"),
      gateArmed: d.prepare("SELECT value FROM meta WHERE key = ?").get(GATE_KEYS.gate)?.value === '1',
      rollbackAuthorized: d.prepare("SELECT value FROM meta WHERE key = ?").get(GATE_KEYS.authorized)?.value === '1',
    }
  })
}

/**
 * 准备回退（由「认识新 schema 的一侧」执行，v3 存储代码或运维工具）。
 * mode='migrate'：仅迁移+结算在途，held 反思保留给再升级（数据不丢）。
 * mode='drain'   ：额外显式退役所有未发起的带依据反思（放弃待发反思，需所有者裁定）。
 * 步骤：v3 打开迁移 → 结算一切 dispatched_at>0 的在途行 → （可选 drain）→
 *       风险扫描 → 备份快照（VACUUM INTO）→ 武装闸门（未授权）。
 */
export async function prepareRollback({ file, backupDir, mode = 'migrate', now }) {
  if (!['migrate', 'drain'].includes(mode)) throw new TypeError('mode 必须是 migrate 或 drain')
  const dir = path.dirname(file)
  const v3 = await storeModule('v3')
  const warns = []
  const store = v3.openQqDurableStore({ dir, now, warn: m => warns.push(String(m)) })
  // 结算在途：已发起但回执未知的行（含普通分享）一律隔离 unknown，禁止旧版回收重发。
  // 未发起的 sending 由 v3 恢复退回 pending（安全：外部写入从未开始）。
  const inflight = rawExec(file, d => d.prepare("SELECT id FROM outbox WHERE state IN ('sending','held') AND dispatched_at > 0").all())
  let settledInflight = 0
  for (const r of inflight) if (store.failOutbox(r.id, { uncertain: true })) settledInflight++
  let drained = 0
  if (mode === 'drain') drained = store.drainReflectionsForRollback({ at: now?.() })
  const riskBeforeGate = riskScan(file)
  // 备份快照（真实 SQLite 一致性快照，含 WAL 内容）。
  fs.mkdirSync(backupDir, { recursive: true })
  const backup = path.join(backupDir, 'qq-bridge.rollback-backup.sqlite')
  if (fs.existsSync(backup)) fs.rmSync(backup)
  rawExec(file, d => d.exec("VACUUM INTO '" + backup.replaceAll("'", "''") + "'"))
  const backupSha256 = sha256File(backup)
  // 武装闸门：此后任何未授权写入（包括旧版）都会被 SQLite 拒绝。
  rawExec(file, d => {
    d.exec(GATE_DDL)
    d.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(GATE_KEYS.gate, '1')
    d.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(GATE_KEYS.authorized, '0')
  })
  store.close()
  return { mode, warns, settledInflight, drained, risk: riskScan(file), riskBeforeGate, backup, backupSha256 }
}

/** 运维核对风险报告后显式授权旧版写入（只改 meta，不得用 v3 打开库以免覆盖版本痕迹）。 */
export function setAuthorization(file, authorized) {
  rawExec(file, d => {
    d.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(GATE_KEYS.authorized, authorized ? '1' : '0')
  })
  return riskScan(file)
}
export function authorizeOldVersion(file) { return setAuthorization(file, true) }

/** 旧版运行结束、交还执行权前的恢复核对：解除闸门 → v3 重开 → 收集告警与状态。 */
export async function reconcileAfterRollback({ file, now }) {
  rawExec(file, d => {
    d.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(GATE_KEYS.gate, '0')
    d.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(GATE_KEYS.authorized, '0')
  })
  const v3 = await storeModule('v3')
  const warns = []
  const store = v3.openQqDurableStore({ dir: path.dirname(file), now, warn: m => warns.push(String(m)) })
  const stats = store.stats()
  const seen = rawExec(file, d => d.prepare('SELECT outcome, COUNT(*) AS n FROM outbox_seen GROUP BY outcome').all())
  const dayCount = store.getMeta('outbox.dayCount', '0')
  store.close()
  return { warns, stats, seenByOutcome: seen, dayCount, risk: riskScan(file), oldCodeDetected: warns.some(w => w.includes('旧版代码')) }
}