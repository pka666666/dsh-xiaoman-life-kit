import test from 'node:test'
import assert from 'node:assert/strict'
import { runSqliteTransaction } from '../overlay/dsh-dafeiyu-life/lib/sqlite-transaction.mjs'

function fakeDb({ failCommit = false, failRollback = false } = {}) {
  const calls = []
  return {
    calls,
    exec(sql) {
      calls.push(sql)
      if (sql === 'COMMIT' && failCommit) throw new Error('commit failed')
      if (sql === 'ROLLBACK' && failRollback) throw new Error('rollback failed')
    },
  }
}

test('SQLite transaction returns operation result and commits', () => {
  const db = fakeDb()
  assert.equal(runSqliteTransaction(db, () => 42), 42)
  assert.deepEqual(db.calls, ['BEGIN IMMEDIATE', 'COMMIT'])
})

test('SQLite transaction rolls back and preserves original error when rollback succeeds', () => {
  const db = fakeDb()
  assert.throws(() => runSqliteTransaction(db, () => { throw new Error('write failed') }), /write failed/)
  assert.deepEqual(db.calls, ['BEGIN IMMEDIATE', 'ROLLBACK'])
})

test('SQLite transaction surfaces rollback failure with original cause and recovery warning', () => {
  const db = fakeDb({ failCommit: true, failRollback: true })
  let failure
  try { runSqliteTransaction(db, () => 'ok') } catch (error) { failure = error }
  assert.equal(failure?.code, 'SQLITE_ROLLBACK_INCOMPLETE')
  assert.match(failure.message, /Stop writes/)
  assert.equal(failure.cause?.message, 'commit failed')
  assert.equal(failure.rollbackError, 'rollback failed')
  assert.deepEqual(db.calls, ['BEGIN IMMEDIATE', 'COMMIT', 'ROLLBACK'])
})
