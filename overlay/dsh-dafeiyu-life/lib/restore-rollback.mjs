// Run committed restore rollbacks in reverse order and retain every failure.
// A caller must not report an ordinary restore error when any rollback failed.
export function rollbackCommittedWrites(committed, rollbackRow) {
  const failures = []
  for (const row of [...committed].reverse()) {
    try {
      rollbackRow(row)
    } catch (error) {
      failures.push({
        path: String(row?.path || ''),
        error: String(error?.message || error || 'unknown rollback error').slice(0, 300),
      })
    }
  }
  return failures
}
