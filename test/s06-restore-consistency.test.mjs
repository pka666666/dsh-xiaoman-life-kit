// S06/T13 R4-D06-R3 regression: ordinary restore, cold rollback and the public
// identity-memory facade share one deletion and strict row validation rule.
// R4-D06-R4: they also share one read-only current-state reader. Real
// data-backup entry points are exercised by scripts/verify-recovery.mjs and
// scripts/verify-identity-restore-consistency.mjs against an isolated stage.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const { restoreIdentityMemorySnapshot, resolveIdentityMemoryRestoreCurrent, validateLegacyIdentityMemoryStore, IDENTITY_MEMORY_MAX_DELETED } = await import(pathToFileURL(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/identity-memory-restore.mjs')).href)
const { createIdentityMemoryStoreKernel, IDENTITY_FILE } = await import(pathToFileURL(path.join(repoRoot, 'overlay/dsh-dafeiyu-life/lib/identity-memory-store.mjs')).href)
const kernel = createIdentityMemoryStoreKernel({
  hasSelfMarker: () => false,
  isSelfRecord: () => false,
  validateSelfRecordRows: () => {},
  validEmotionImprint: value => value === undefined || value === null || typeof value === 'number' && Number.isFinite(value),
})
const { validateIdentityMemoryBackup, readRestoreState } = kernel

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

// ---- R4-D06-R4: one read-only current-state reader for every restore entry ----

const tempStore = fn => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'xiaoman-restore-state-'))
  try { return fn(dir) } finally { fs.rmSync(dir, { recursive: true, force: true }) }
}
const canonicalPath = dir => path.join(dir, IDENTITY_FILE)
const badFact = (id = 'bad-det') => ({ ...row(id, '主人喜欢「什么」'), source: 'owner-deterministic', 事实键: '主人.偏好.饮料' })

test('R4-D06-R4 恢复用当前侧解析：canonical 存在即唯一来源；缺失时仅合并旧 session 删除决定并去重', () => {
  const canonical = identity([row('c', '当前记忆')], [tomb('c-del', '当前删除')])
  assert.equal(resolveIdentityMemoryRestoreCurrent(canonical, [identity([], [tomb('legacy', '旧删除')])]), canonical)
  const legacyA = { memories: [row('a', '旧会话记忆')], deleted: [tomb('shared', '同文删除'), tomb('a-del', 'A 删除')] }
  const legacyB = { version: 2, memories: [], deleted: [{ ...tomb('shared', '同文删除'), deletedAt: '2026-12-30T00:00:00.000Z' }, { text: ' 无 ID 旧墓碑 ', deletedAt: '2026-12-30T00:00:00Z' }] }
  const resolved = resolveIdentityMemoryRestoreCurrent(null, [legacyA, legacyB])
  assert.deepEqual(resolved.memories, [])
  assert.deepEqual(resolved.deleted.map(m => m.id ?? m.text), ['shared', 'a-del', ' 无 ID 旧墓碑 '])
  assert.deepEqual(resolveIdentityMemoryRestoreCurrent(null).deleted, [])
})

test('R4-D06-R4 恢复用当前侧解析：旧 session 合法缺省 version/traces/deleted，其余结构与容量同样严格', () => {
  assert.equal(validateLegacyIdentityMemoryStore({ memories: [row('a', '旧会话')] }).version, 2)
  assert.deepEqual(validateLegacyIdentityMemoryStore({ memories: [], deleted: [tomb('d', '删除')] }).traces, [])
  assert.throws(() => validateLegacyIdentityMemoryStore({ deleted: [tomb('d', '删除')] }), /结构不兼容/)
  assert.throws(() => validateLegacyIdentityMemoryStore({ memories: [], deleted: {} }), /结构不兼容/)
  assert.throws(() => validateLegacyIdentityMemoryStore({ memories: [{ id: 'bad', text: '  ' }] }), /条目内容不合法/)
  assert.throws(() => validateLegacyIdentityMemoryStore({ memories: [], deleted: Array.from({ length: IDENTITY_MEMORY_MAX_DELETED + 1 }, (_, i) => tomb('t' + i, '超限 ' + i)) }), /超过安全限制/)
  // Two legal ledgers whose union exceeds capacity are rejected, never sliced.
  const half = n => Array.from({ length: n }, (_, i) => tomb('u' + i, '并集 ' + i))
  assert.throws(() => resolveIdentityMemoryRestoreCurrent(null, [
    { memories: [], deleted: half(IDENTITY_MEMORY_MAX_DELETED) }, { memories: [], deleted: half(IDENTITY_MEMORY_MAX_DELETED).map(m => ({ ...m, id: m.id + 'x' })) },
  ]), /超过安全限制/)
})

test('R4-D06-R4 内核恢复读取器只读：不截断、不迁移写盘、不修复写盘，严格校验先于任何处理', () => {
  tempStore(dir => {
    // Over-capacity canonical ledger: fail closed, bytes and directory untouched.
    const over = JSON.stringify(identity([], Array.from({ length: IDENTITY_MEMORY_MAX_DELETED + 1 }, (_, i) => tomb('t' + i, '超限 ' + i))), null, 2) + '\n'
    fs.writeFileSync(canonicalPath(dir), over)
    assert.throws(() => readRestoreState(dir), /超过安全限制/)
    assert.equal(fs.readFileSync(canonicalPath(dir), 'utf8'), over)
    // Malformed row: the repairable fact next to it is not repaired on disk.
    const malformed = JSON.stringify(identity([row('keep', '保留'), badFact(), { id: 'bad-empty', text: '  ' }]), null, 2) + '\n'
    fs.writeFileSync(canonicalPath(dir), malformed)
    assert.throws(() => readRestoreState(dir), /条目内容不合法/)
    assert.equal(fs.readFileSync(canonicalPath(dir), 'utf8'), malformed)
    assert.deepEqual(fs.readdirSync(dir), [IDENTITY_FILE])
    // Repairable current: repaired in memory only; the write belongs to restore.
    const repairable = JSON.stringify(identity([row('keep', '保留'), badFact()]), null, 2) + '\n'
    fs.writeFileSync(canonicalPath(dir), repairable)
    const state = readRestoreState(dir)
    assert.deepEqual(state.snapshot.memories.map(m => m.id), ['keep'])
    assert.deepEqual(state.snapshot.deleted.map(m => m.id), ['bad-det'])
    assert.deepEqual(state.legacySessionFiles, [])
    assert.equal(fs.readFileSync(canonicalPath(dir), 'utf8'), repairable)
  })
})

test('R4-D06-R4 内核恢复读取器：修复导致账本越界时拒绝，而不是挤掉最旧墓碑', () => {
  tempStore(dir => {
    const full = identity([row('keep', '保留'), badFact()], Array.from({ length: IDENTITY_MEMORY_MAX_DELETED }, (_, i) => tomb('t' + i, '已删除 ' + i)))
    fs.writeFileSync(canonicalPath(dir), JSON.stringify(full))
    assert.throws(() => readRestoreState(dir), /超过安全限制/)
  })
})

test('R4-D06-R4 内核恢复读取器：canonical 缺失时读取旧 session；非 store 文件跳过，损坏候选 fail-closed', () => {
  tempStore(dir => {
    const legacy = { memories: [row('legacy-keep', '旧会话保留')], deleted: [tomb('legacy-del', '旧会话已删除')] }
    fs.writeFileSync(path.join(dir, 'session-a.json'), JSON.stringify(legacy))
    fs.writeFileSync(path.join(dir, 'notes.json'), JSON.stringify({ note: '不是记忆 store' }))
    const state = readRestoreState(dir)
    assert.deepEqual(state.legacySessionFiles, ['session-a.json'])
    assert.deepEqual(state.snapshot.deleted.map(m => m.id), ['legacy-del'])
    assert.equal(fs.existsSync(canonicalPath(dir)), false)
    assert.deepEqual(fs.readdirSync(dir).sort(), ['notes.json', 'session-a.json'])
    // Once the canonical store exists, legacy files are already migrated.
    fs.writeFileSync(canonicalPath(dir), JSON.stringify(identity([row('c', '当前')])))
    const canonical = readRestoreState(dir)
    assert.deepEqual(canonical.legacySessionFiles, [])
    assert.deepEqual(canonical.snapshot.deleted, [])
    fs.rmSync(canonicalPath(dir))
    // A candidate that cannot be parsed may hold deletion evidence: refuse.
    fs.writeFileSync(path.join(dir, 'session-broken.json'), '{not json')
    assert.throws(() => readRestoreState(dir), /格式损坏/)
  })
})
