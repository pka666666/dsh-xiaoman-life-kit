// R4-T10 并发测试用的独立子进程入口：每个子进程独立打开同一隔离 SQLite 文件。
import {
  prepareRollback, authorizeRollback, reconcileRollback,
} from '../../../scripts/rollback-prepare.mjs'

const T0 = Date.parse('2026-12-30T02:00:00Z')
const action = process.env.R4_ACTION
const file = process.env.R4_DB
const backupDir = process.env.R4_BACKUP
try {
  const result = action === 'prepare'
    ? prepareRollback(file, { backupDir, now: () => T0 + 1000 })
    : action === 'authorize'
      ? authorizeRollback(file)
      : reconcileRollback(file, { now: () => T0 + 1000 })
  process.stdout.write(JSON.stringify(result) + '\n')
} catch (error) {
  process.stderr.write((error?.stack || String(error)) + '\n')
  process.exitCode = 2
}
