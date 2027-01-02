// R4-H08-G3-R5 “强制结束进程”验证用的独立子进程入口：在指定协议阶段暂停（阻塞在事务内），
// 由父进程强制结束后核对库状态。隔离 SQLite、不联网、不外发、不触碰生产数据。
import { DatabaseSync } from 'node:sqlite'
import { prepareRollback, reconcileRollback, ROLLBACK_PREPARED_KEY } from '../../../scripts/rollback-prepare.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const action = process.env.R5_ACTION
const file = process.env.R5_DB
const backupDir = process.env.R5_BACKUP
const pauseStage = process.env.R5_PAUSE_STAGE || ''
const pauseNow = process.env.R5_PAUSE_NOW === '1'

// 模拟旧版运行痕迹：旧版打开会把 user_version 写回 1，并可能留下未结算的 sending 行。
if (process.env.R5_SIM_OLD === '1' && file) {
  const db = new DatabaseSync(file)
  db.exec('BEGIN IMMEDIATE')
  db.exec('PRAGMA user_version = 1')
  if (process.env.R5_SIM_OLD_ROW) db.prepare("UPDATE outbox SET state='sending', attempts=attempts+1, lease_until=? WHERE id=?").run(T0 + 9 * 60_000, process.env.R5_SIM_OLD_ROW)
  db.exec('COMMIT')
  db.close()
}

function pause(stage) {
  process.stdout.write('PAUSED ' + stage + '\n')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600_000)
}
const onStage = stage => { if (stage === pauseStage) pause(stage) }
const now = () => { if (pauseNow) { pause('entry'); return T0 } return T0 + 2 * 60_000 }

try {
  const result = action === 'prepare'
    ? prepareRollback(file, { backupDir, now: () => T0 + 60_000, onStage })
    : reconcileRollback(file, { now, onStage })
  if (action === 'prepare') {
    const db = new DatabaseSync(file)
    process.stdout.write('MARKER ' + String(db.prepare('SELECT value FROM meta WHERE key = ?').get(ROLLBACK_PREPARED_KEY)?.value || '') + '\n')
    db.close()
  }
  process.stdout.write(JSON.stringify({ ok: result.ok, action: result.action, cycleClosed: result.cycleClosed }) + '\n')
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, phase: error?.phase, error: error?.message }) + '\n')
  process.exitCode = 2
}
