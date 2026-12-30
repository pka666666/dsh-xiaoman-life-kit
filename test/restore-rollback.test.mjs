import test from 'node:test'
import assert from 'node:assert/strict'
import { rollbackCommittedWrites } from '../overlay/dsh-dafeiyu-life/lib/restore-rollback.mjs'

test('restore rollback runs in reverse commit order and reports every rollback failure', () => {
  const committed = [{ path: 'a.json' }, { path: 'b.json' }, { path: 'c.json' }]
  const visited = []
  const failures = rollbackCommittedWrites(committed, row => {
    visited.push(row.path)
    if (row.path !== 'b.json') throw new Error('simulated rollback failure: ' + row.path)
  })
  assert.deepEqual(visited, ['c.json', 'b.json', 'a.json'])
  assert.deepEqual(failures, [
    { path: 'c.json', error: 'simulated rollback failure: c.json' },
    { path: 'a.json', error: 'simulated rollback failure: a.json' },
  ])
})

test('restore rollback continues after a failed rollback so earlier commits are still attempted', () => {
  const committed = [{ path: 'first' }, { path: 'second' }]
  const visited = []
  const failures = rollbackCommittedWrites(committed, row => {
    visited.push(row.path)
    throw new Error('blocked')
  })
  assert.deepEqual(visited, ['second', 'first'])
  assert.equal(failures.length, 2)
  assert.deepEqual(failures.map(x => x.path), ['second', 'first'])
})
