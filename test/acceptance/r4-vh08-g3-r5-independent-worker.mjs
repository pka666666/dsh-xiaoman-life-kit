// R4-VH08-G3-R5 独立复验：隔离 SQLite + 强制结束进程用子进程入口。
// 只操作调用方传入的临时数据库，不联网、不外发、不触碰生产数据。
import { DatabaseSync } from 'node:sqlite'
import { prepareRollback, reconcileRollback } from '../../scripts/rollback-prepare.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const action = process.env.IND_ACTION === 'prepare' ? 'prepare' : 'reconcile'
const file = process.env.IND_DB
const backupDir = process.env.IND_BACKUP || ''
const pauseStage = process.env.IND_PAUSE_STAGE || ''

// 模拟授权后的旧版运行：旧版打开会写回 user_version=1，并可能留下未结算 sending 行。
if (process.env.IND_SIM_OLD === '1' && file) {
  const db = new DatabaseSync(file)
  db.exec('BEGIN IMMEDIATE')
  db.exec('PRAGMA user_version = 1')
  if (process.env.IND_SIM_OLD_ROW) {
    db.prepare("UPDATE outbox SET state = 'sending', attempts = attempts + 1, lease_until = ? WHERE id = ?")
      .run(T0 + 9 * 60_000, process.env.IND_SIM_OLD_ROW)
  }
  db.exec('COMMIT')
  db.close()
}

function pause(stage) {
  process.stdout.write('IND_PAUSED ' + stage + '\n')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120_000)
}
const onStage = stage => { if (stage === pauseStage) pause(stage) }
const now = () => {
  if (process.env.IND_PAUSE_NOW === '1') pause('before-tighten')
  return T0 + 2 * 60_000
}

try {
  const result = action === 'prepare'
    ? prepareRollback(file, { backupDir, now: () => T0 + 60_000, onStage })
    : reconcileRollback(file, { now, onStage })
  process.stdout.write(JSON.stringify({
    ok: result.ok, action: result.action, cycleClosed: result.cycleClosed ?? null,
  }) + '\n')
} catch (error) {
  process.stdout.write(JSON.stringify({
    ok: false, phase: error?.phase, error: error?.message,
  }) + '\n')
  process.exitCode = 2
}
