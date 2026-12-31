// S06/T13 R4-D06-R3 regression: ordinary restore, cold rollback and the public
// identity-memory facade share one deletion and strict row validation rule.
// Real data-backup entry points are exercised by scripts/verify-recovery.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { restoreIdentityMemorySnapshot } = await import(pathToFileURL(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/identity-memory-restore.mjs')).href)
const { createIdentityMemoryStoreKernel } = await import(pathToFileURL(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/identity-memory-store.mjs')).href)
const { validateIdentityMemoryBackup } = createIdentityMemoryStoreKernel({
  hasSelfMarker: () => false,
  isSelfRecord: () => false,
  validateSelfRecordRows: () => {},
  validEmotionImprint: value => value === undefined || value === null || typeof value === 'number' && Number.isFinite(value),
})

const row = (id, text) => ({
  id, text, at: '2026-12-28T00:00:00.000Z', createdAt: '2026-12-28T00:00:00.000Z',
  category: 'event', importance: 0.5, tags: [], source: 'owner', sourceKey: '', evidenceKeys: [],
})
const tomb = (id, text) => ({ ...row(id, text), deletedAt: '2026-12-29T00:00:00.000Z' })
const identity = (memories, deleted = [], version = 3) => ({
  version, scope: 'dafeiyu-identity', policy: {}, memories, traces: [], deleted,
  migration: { legacySessionFiles: [] },
})

test('R4-D06-R3 备份自身删除账本在缺当前快照或当前账本为空时仍生效，不误删同文不同 ID', () => {
  const sameText = '备份自身账本同文不同 ID 的合法记忆'
  const incoming = identity(
    [row('own-deleted', sameText), row('own-other', sameText), row('own-keep', '独立保留项')],
    [tomb('own-deleted', sameText)],
  )
  for (const current of [null, undefined, identity([], [])]) {
    const restored = restoreIdentityMemorySnapshot(current, incoming)
    assert.deepEqual(restored.memory.memories.map(m => m.id).sort(), ['own-keep', 'own-other'])
    assert.deepEqual(restored.memory.deleted.map(m => m.id), ['own-deleted'])
    assert.equal(restored.removedCount, 1)
  }
})

test('R4-D06-R3 统一校验拒绝空文本、缺字段、null、超长与非法 tags 的身份行', () => {
  const variants = [
    [{ id: 'bad-empty', text: '  ' }],
    [{ id: 'bad-missing' }],
    [null],
    [{ id: 'bad-long', text: 'x'.repeat(3001) }],
    [{ id: 'bad-tags', text: '标签无效', tags: 'no' }],
    [{ id: 'bad-array', text: '数组条目', tags: ['ok', 1] }],
  ]
  for (const badMemories of variants) {
    const raw = identity([...badMemories, row('keep', '保留项')])
    assert.throws(() => restoreIdentityMemorySnapshot(null, raw), /条目内容不合法|标签不合法/)
    assert.throws(() => validateIdentityMemoryBackup(raw), /条目内容不合法|标签不合法/)
    // A damaged current snapshot must also fail closed, never be skipped.
    const current = identity([...badMemories, row('keep', '保留项')])
    assert.throws(() => restoreIdentityMemorySnapshot(current, identity([row('incoming', '新记录')])), /条目内容不合法|标签不合法/)
  }
  const badDeleted = identity([row('keep', '保留项')], [null])
  assert.throws(() => restoreIdentityMemorySnapshot(null, badDeleted), /条目内容不合法/)
  assert.throws(() => validateIdentityMemoryBackup(badDeleted), /条目内容不合法/)
})

test('R4-D06-R3 合法旧格式（version 2、无 ID、无 tags、无 ID 墓碑）保持兼容', () => {
  const legacyIncoming = identity([
    { text: '旧格式  已删除', category: 'event' },
    { ...row('legacy-same-text', '旧格式 已删除'), tags: undefined },
    { ...row('legacy-keep', '旧格式保留'), tags: undefined },
  ], [], 2)
  const current = identity([], [{ text: ' 旧格式 已删除 ', deletedAt: '2026-12-29T00:00:00Z' }], 3)
  const restored = restoreIdentityMemorySnapshot(current, legacyIncoming)
  assert.equal(restored.memory.version, 2)
  assert.deepEqual(restored.memory.memories.map(m => m.id), ['legacy-keep'])
  assert.equal(restored.memory.deleted.length, 1)
  assert.equal(restored.memory.deleted[0].id, undefined)

  const checked = validateIdentityMemoryBackup(legacyIncoming)
  assert.equal(checked.summary.total, 3)
  assert.equal(checked.summary.deleted, 0)
})
