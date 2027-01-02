// R4-H08-G3-R6 “无闸门窗口后重新校验”子进程入口：在 prepare 的既定观察阶段暂停，
// 由父进程用 SIGKILL 强制结束后核对库状态。隔离 SQLite、不联网、不外发、不触碰生产数据。
import { prepareRollback, reconcileRollback } from '../../../scripts/rollback-prepare.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const action = process.env.R6_ACTION || 'prepare'
const file = process.env.R6_DB
const backupDir = process.env.R6_BACKUP || ''
const pauseStage = process.env.R6_PAUSE_STAGE || ''

function pause(stage) {
  process.stdout.write('PAUSED ' + stage + '\n')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 600_000)
}
const onStage = stage => { if (stage === pauseStage) pause(stage) }

try {
  const result = action === 'reconcile'
    ? reconcileRollback(file, { now: () => T0 + 2 * 60_000, onStage })
    : prepareRollback(file, { backupDir, now: () => T0 + 60_000, onStage })
  process.stdout.write(JSON.stringify({ ok: result.ok, action: result.action, cycleClosed: result.cycleClosed ?? null }) + '\n')
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, phase: error?.phase, error: error?.message }) + '\n')
  process.exitCode = 2
}
