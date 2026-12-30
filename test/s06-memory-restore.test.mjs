// S06/T13: current identity-memory deletion tombstones win over restored snapshots.
// Pure-rule regression; the real ordinary restore entry is exercised by scripts/verify-recovery.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeIdentityMemoryDeletionTombstones } from '../overlay/dsh-dafeiyu-life/lib/identity-memory-restore.mjs'

const row = id => ({ id, text: '隔离长期身份记忆 ' + id })
const identity = (memories, deleted = []) => ({ version: 3, memories, traces: [], deleted })

test('S06 旧备份不复活当前已删除身份记忆', () => {
  const incoming = identity([row('mem-deleted'), row('mem-keep')])
  const current = identity([row('mem-keep')], [row('mem-deleted')])
  const restored = mergeIdentityMemoryDeletionTombstones(current, incoming)
  assert.deepEqual(restored.memory.memories.map(m => m.id), ['mem-keep'])
  assert.deepEqual(restored.memory.deleted.map(m => m.id), ['mem-deleted'])
  assert.equal(restored.removedCount, 1)
})

test('S06 保留当前及备份双方的删除账本，并拒绝同 ID 复活', () => {
  const incoming = identity([row('mem-old-deleted'), row('mem-keep')], [row('mem-backup-deleted')])
  const current = identity([row('mem-current-deleted')], [row('mem-current-deleted'), row('mem-old-deleted')])
  const restored = mergeIdentityMemoryDeletionTombstones(current, incoming).memory
  assert.deepEqual(restored.memories.map(m => m.id), ['mem-keep'])
  assert.deepEqual(new Set(restored.deleted.map(m => m.id)), new Set(['mem-current-deleted', 'mem-old-deleted', 'mem-backup-deleted']))
})

test('S06 无当前删除记录时不改变旧备份，备份自身删除账本仍保留', () => {
  const incoming = identity([row('mem-keep')], [row('mem-backup-deleted')])
  const restored = mergeIdentityMemoryDeletionTombstones(identity([]), incoming).memory
  assert.deepEqual(restored.memories.map(m => m.id), ['mem-keep'])
  assert.deepEqual(restored.deleted.map(m => m.id), ['mem-backup-deleted'])
})

test('S06 旧格式无 ID 墓碑按规范化文本阻止同文复活', () => {
  const incoming = identity([{ text: '  已删除的   旧记忆  ' }])
  const current = identity([], [{ text: '已删除的 旧记忆', deletedAt: '2026-12-29T00:00:00Z' }])
  const restored = mergeIdentityMemoryDeletionTombstones(current, incoming).memory
  assert.deepEqual(restored.memories, [])
  assert.equal(restored.deleted.length, 1)
})
