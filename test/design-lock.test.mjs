import test from 'node:test'
import assert from 'node:assert/strict'
import { gitBlobSha, verifyLocked } from '../scripts/verify-design-lock.mjs'
test('design lock accepts original and rejects modified content', () => {
  const original = Buffer.from('hello\n')
  assert.equal(gitBlobSha(original), 'ce013625030ba8dba906f756967f9e9ca394464a')
  const expected = { design: gitBlobSha(original) }
  assert.deepEqual(verifyLocked(() => original, expected), [])
  assert.deepEqual(verifyLocked(() => Buffer.from('changed'), expected), ['design'])
})
