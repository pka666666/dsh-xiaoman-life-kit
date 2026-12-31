// S06/T13 R4-D06-R3 regression: ordinary restore, cold rollback and the public
// identity-memory facade share one deletion and strict row validation rule.
// Real data-backup entry points are exercised by scripts/verify-recovery.mjs.
import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { restoreIdentityMemorySnapshot, isIdentityMemoryExportPlaceholder } = await import(pathToFileURL(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/identity-memory-restore.mjs')).href)
const { createIdentityMemoryStoreKernel } = await import(pathToFileURL(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/identity-memory-store.mjs')).href)
const { isAuthoritativeEmptyIdentityLedger, DEFAULT_MEMORY_POLICY } = await import(pathToFileURL(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/identity-memory-store.mjs')).href)
const identityMemoryKernel = createIdentityMemoryStoreKernel({
  hasSelfMarker: () => false,
  isSelfRecord: () => false,
  validateSelfRecordRows: () => {},
  validEmotionImprint: value => value === undefined || value === null || typeof value === 'number' && Number.isFinite(value),
})
const { validateIdentityMemoryBackup } = identityMemoryKernel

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

// R4-D06-R5 (B-R4-1): the live reader and the backup adapter must enumerate
// archived session files with one locale-independent order and assign the same
// deterministic identities, otherwise a deletion made after one migration is
// missed by the other path and the deleted text returns from a legal backup.
const codeUnit = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

test('R4-D06-R5 旧 session 文件名按码元确定性排序，与区域设置和输入顺序无关', () => {
  const names = ['session-a.json', 'session-B.json', 'Z.json', 'a.json', 'session_1.json', 'session-1.json', 'A.json', 'a-b_c.json', 'a_b-c.json']
  const kernelOrder = identityMemoryKernel.listLegacySessionFiles(names)
  assert.deepEqual(kernelOrder, [...names].sort(codeUnit))
  for (const shuffled of [[...names].reverse(), [...names].sort((a, b) => a.localeCompare(b)), names.slice(3).concat(names.slice(0, 3))]) {
    assert.deepEqual(identityMemoryKernel.listLegacySessionFiles(shuffled), kernelOrder)
  }
  // Exactly the live reader's selection: canonical file, nested paths and
  // names outside the archived-session pattern never take part in migration.
  assert.deepEqual(identityMemoryKernel.listLegacySessionFiles(['dafeiyu.json', 'session-a.json', 'nested/session-b.json', 'session a.json', 'x.y.json', 'notes.txt', 'session-a.json']), ['session-a.json'])
  // The order differs from locale collation, which is why the two paths diverged.
  assert.notDeepEqual(kernelOrder, [...names].sort((a, b) => a.localeCompare(b)))
})

test('R4-D06-R5 旧 session 迁移身份确定：同文取排序首项，无 ID 行与重复 ID 获得稳定且不随机的 ID', () => {
  const legacy = (memories, deleted = []) => ({ version: 2, memories, deleted })
  const entries = identityMemoryKernel.listLegacySessionFiles(['session-a.json', 'session-B.json'])
    .map(name => [name, name === 'session-B.json'
      ? legacy([{ text: '同文不同来源', category: 'event' }, { ...row('dup'), text: '重复 ID 第一条' }], [])
      : legacy([{ text: '同文不同来源', category: 'event' }, { ...row('dup'), text: '重复 ID 第二条' }], [])])
  const first = identityMemoryKernel.normalizeLegacySessionStores(entries, {})
  const again = identityMemoryKernel.normalizeLegacySessionStores(structuredClone(entries), {})
  assert.deepEqual(first.memories.map(m => [m.id, m.text]), again.memories.map(m => [m.id, m.text]))
  assert.deepEqual(first.migration.legacySessionFiles, ['session-B.json', 'session-a.json'])
  assert.equal(first.memories.filter(m => m.text === '同文不同来源').length, 1)
  assert.deepEqual(first.memories.map(m => m.id).filter(id => id.startsWith('dup')).sort(), ['dup', 'dup-migrated-2'])
  const idless = first.memories.find(m => m.text === '同文不同来源').id
  assert.match(idless, /^migrated-[a-f0-9]{16}$/)
  // The same source position always yields the same identity, independent of time or randomness.
  const single = identityMemoryKernel.normalizeLegacySessionStores([['session-B.json', legacy([{ text: '同文不同来源', category: 'event' }])]], {})
  assert.equal(single.memories[0].id, idless)
  // An id-less row whose deterministic identity is tombstoned after migration stays deleted on replay.
  const deleted = identityMemoryKernel.normalizeLegacySessionStores([
    ['session-B.json', legacy([{ text: '同文不同来源', category: 'event' }], [{ ...row(idless), text: '同文不同来源', deletedAt: '2026-12-29T00:00:00.000Z' }])],
  ], {})
  assert.deepEqual(deleted.memories, [])
  assert.deepEqual(deleted.deleted.map(m => m.id), [idless])
})

test('R4-D06-R6 历史导出空占位与 store 写出的权威空账本按精确结构区分，未知空形状不误判', () => {
  const placeholder = {
    version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: [],
    migration: { legacySessionFiles: [] },
  }
  assert.equal(isIdentityMemoryExportPlaceholder(placeholder), true)
  assert.equal(isAuthoritativeEmptyIdentityLedger(placeholder), false)
  const policy = { ...DEFAULT_MEMORY_POLICY }
  const storeEmpty = {
    version: 3, scope: 'dafeiyu-identity', policy, memories: [], traces: [], deleted: [],
    migration: { legacySessionFiles: ['session-old.json'] }, pendingCandidates: [],
  }
  assert.equal(isAuthoritativeEmptyIdentityLedger(storeEmpty), true)
  assert.equal(isIdentityMemoryExportPlaceholder(storeEmpty), false)
  // Unknown/damaged empty shapes must not be accepted as either authority.
  const ambiguous = [
    { ...storeEmpty, pendingCandidates: undefined },
    { ...storeEmpty, policy: {} },
    { ...storeEmpty, policy: { maxItems: 6 } },
    { ...storeEmpty, extra: true },
    { ...placeholder, migration: { legacySessionFiles: ['session-old.json'] } },
    { ...storeEmpty, version: 2 },
  ]
  for (const raw of ambiguous) {
    assert.equal(isIdentityMemoryExportPlaceholder(raw), false)
    assert.equal(isAuthoritativeEmptyIdentityLedger(raw), false)
  }
  // Non-empty valid snapshots are never treated as empty authority or placeholder.
  const filled = { ...storeEmpty, memories: [row('keep', '独立记忆')] }
  assert.equal(isAuthoritativeEmptyIdentityLedger(filled), false)
  assert.equal(isIdentityMemoryExportPlaceholder(filled), false)
})
