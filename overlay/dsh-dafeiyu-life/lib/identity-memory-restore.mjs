// Merge irreversible identity-memory deletion decisions into a restored snapshot.
// Pure and storage-agnostic so ordinary restore, cold rollback and the public
// facade share one deletion and validation rule.
export const IDENTITY_MEMORY_MAX_BYTES = 8 * 1024 * 1024
export const IDENTITY_MEMORY_MAX_MEMORIES = 5000
export const IDENTITY_MEMORY_MAX_DELETED = 1500
export const IDENTITY_MEMORY_MAX_TRACES = 100
export const IDENTITY_MEMORY_MAX_ROW_TEXT = 3000

const normalizeText = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase()
const hasId = row => Boolean(row?.id)
const rowKey = row => hasId(row) ? 'id:' + String(row.id) : 'text:' + normalizeText(row?.text)

// One strict row-level schema for every restore entry. Callers must reject a
// damaged snapshot before merging, staging or writing anything.
export function validateIdentityMemoryStructure(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('不是有效的大肥鱼长期记忆备份')
  if (![2, 3].includes(Number(raw.version)) || !Array.isArray(raw.memories) || !Array.isArray(raw.traces) || !Array.isArray(raw.deleted)) throw Error('长期记忆结构不兼容')
  if (raw.memories.length > IDENTITY_MEMORY_MAX_MEMORIES || raw.deleted.length > IDENTITY_MEMORY_MAX_DELETED || raw.traces.length > IDENTITY_MEMORY_MAX_TRACES) throw Error('长期记忆条目数量超过安全限制')
  if (Buffer.byteLength(JSON.stringify(raw), 'utf8') > IDENTITY_MEMORY_MAX_BYTES) throw Error('长期记忆备份超过 8MB 安全上限')
  for (const row of [...raw.memories, ...raw.deleted]) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || typeof row.text !== 'string' || !row.text.trim() || row.text.length > IDENTITY_MEMORY_MAX_ROW_TEXT) throw Error('长期记忆条目内容不合法')
    if (row.tags !== undefined && (!Array.isArray(row.tags) || row.tags.length > 20 || row.tags.some(x => typeof x !== 'string' || x.length > 100))) throw Error('长期记忆标签不合法')
  }
  return raw
}

export function mergeIdentityMemoryDeletionTombstones(current, incoming) {
  const tombstones = new Map()
  for (const row of [...(Array.isArray(current?.deleted) ? current.deleted : []), ...(Array.isArray(incoming?.deleted) ? incoming.deleted : [])]) {
    if (!row || (!hasId(row) && !normalizeText(row.text))) continue
    const key = rowKey(row)
    if (!tombstones.has(key)) tombstones.set(key, row)
  }
  const deleted = [...tombstones.values()]
  const deletedIds = new Set(deleted.filter(hasId).map(row => String(row.id)))
  const legacyDeletedTexts = new Set(deleted.filter(row => !hasId(row)).map(row => normalizeText(row.text)).filter(Boolean))
  const allDeletedTexts = new Set(deleted.map(row => normalizeText(row.text)).filter(Boolean))
  const memories = (Array.isArray(incoming?.memories) ? incoming.memories : []).filter(row => {
    if (!row) return false
    const text = normalizeText(row.text)
    if (hasId(row)) {
      if (deletedIds.has(String(row.id))) return false
      // An id-bearing tombstone only matches its own id. Text is the fallback
      // only for legacy rows where at least one side has no id.
      return !(text && legacyDeletedTexts.has(text))
    }
    // Legacy row without id: normalized text is the only available key, even
    // when the matching tombstone has an id.
    return !(text && allDeletedTexts.has(text))
  })
  return { memory: { ...incoming, memories, deleted }, removedCount: (incoming?.memories?.length || 0) - memories.length }
}

// Historical exports wrote this exact export-only placeholder when a profile
// had no canonical identity file, even if legacy session sources were present
// in the same bundle. A real store-written empty ledger always carries the
// default policy and pendingCandidates. Keep the shape check exact so any
// unknown/ambiguous empty ledger can be rejected instead of guessed.
export function isIdentityMemoryExportPlaceholder(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
  if (Object.keys(raw).sort().join(',') !== 'deleted,memories,migration,policy,scope,traces,version') return false
  if (Number(raw.version) !== 3 || raw.scope !== 'dafeiyu-identity') return false
  if (!raw.policy || typeof raw.policy !== 'object' || Array.isArray(raw.policy) || Object.keys(raw.policy).length) return false
  if (!Array.isArray(raw.memories) || raw.memories.length || !Array.isArray(raw.traces) || raw.traces.length || !Array.isArray(raw.deleted) || raw.deleted.length) return false
  const migration = raw.migration
  if (!migration || typeof migration !== 'object' || Array.isArray(migration) || Object.keys(migration).join(',') !== 'legacySessionFiles') return false
  return Array.isArray(migration.legacySessionFiles) && migration.legacySessionFiles.length === 0
}

// The single restore rule shared by ordinary restore, cold rollback and the
// public identity-memory facade. Both sides are validated before merging; a
// missing current snapshot is treated as an empty deletion ledger, never as a
// reason to skip the incoming backup's own tombstones. The merged snapshot is
// validated again before any caller may stage or write it.
export function restoreIdentityMemorySnapshot(current, incoming) {
  const currentSnapshot = current == null ? null : validateIdentityMemoryStructure(current)
  const incomingSnapshot = validateIdentityMemoryStructure(incoming)
  const result = mergeIdentityMemoryDeletionTombstones(currentSnapshot || {}, incomingSnapshot)
  validateIdentityMemoryStructure(result.memory)
  return result
}
