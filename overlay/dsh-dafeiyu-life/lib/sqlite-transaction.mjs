// Execute one synchronous SQLite transaction and never hide rollback failure.
// The original operation error is retained as cause when rollback also fails.
export function runSqliteTransaction(db, operation) {
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = operation()
    db.exec('COMMIT')
    return result
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch (rollbackError) {
      const failure = new Error(
        'SQLite transaction failed and rollback also failed; the connection may still hold an open transaction. Stop writes and reopen/verify the database.',
        { cause: error },
      )
      failure.code = 'SQLITE_ROLLBACK_INCOMPLETE'
      failure.rollbackError = String(rollbackError?.message || rollbackError || 'unknown rollback error').slice(0, 300)
      throw failure
    }
    throw error
  }
}
