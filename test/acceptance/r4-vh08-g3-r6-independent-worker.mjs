// R4-VH08-G3-R6 独立验收：用于真实子进程强制结束（SIGKILL）的隔离 worker。
// 仅操作调用方传入的临时 SQLite 文件，不联网、不外发、不触碰生产数据。
import { prepareRollback, reconcileRollback } from '../../scripts/rollback-prepare.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const MIN = 60_000
const action = process.env.IND6_ACTION || 'prepare'
const file = process.env.IND6_DB
const backupDir = process.env.IND6_BACKUP || ''
const pauseStage = process.env.IND6_PAUSE_STAGE || ''
const pauseNowCall = Number(process.env.IND6_PAUSE_NOW_CALL || '0')

function pause(label) {
  process.stdout.write('IND6_PAUSED ' + label + '\n')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 120_000)
}
const onStage = stage => { if (stage === pauseStage) pause(stage) }
let nowCalls = 0
const now = () => {
  nowCalls++
  if (pauseNowCall && nowCalls === pauseNowCall) pause('now-' + nowCalls)
  return action === 'prepare' ? T0 + MIN : T0 + 2 * MIN
}

try {
  const result = action === 'prepare'
    ? prepareRollback(file, { backupDir, now, onStage })
    : reconcileRollback(file, { now, onStage })
  process.stdout.write(JSON.stringify({ ok: result.ok, action: result.action, cycleClosed: result.cycleClosed ?? null }) + '\n')
} catch (error) {
  process.stdout.write(JSON.stringify({ ok: false, phase: error?.phase, error: cleanupMessage(error?.message) }) + '\n')
  process.exitCode = 2
}

function cleanupMessage(message) {
  return String(message || '').replace(/\/tmp\/[^\s'"]+/g, '<tmp>')
}
