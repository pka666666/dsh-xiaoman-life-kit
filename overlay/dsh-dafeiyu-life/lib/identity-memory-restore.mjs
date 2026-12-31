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

// Pre-versioned per-session stores legally omit version, traces and deleted.
// Everything else (capacity, row shape, tags) obeys the same strict rule, so a
// damaged legacy ledger fails closed instead of being quietly skipped.
export function validateLegacyIdentityMemoryStore(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !Array.isArray(raw.memories)) throw Error('长期记忆结构不兼容')
  if (raw.traces !== undefined && !Array.isArray(raw.traces)) throw Error('长期记忆结构不兼容')
  if (raw.deleted !== undefined && !Array.isArray(raw.deleted)) throw Error('长期记忆结构不兼容')
  return validateIdentityMemoryStructure({ ...raw, version: Number(raw.version) || 2, traces: raw.traces ?? [], deleted: raw.deleted ?? [] })
}

const collectTombstones = ledgers => {
  const tombstones = new Map()
  for (const row of ledgers.filter(Array.isArray).flat()) {
    if (!row || (!hasId(row) && !normalizeText(row.text))) continue
    const key = rowKey(row)
    if (!tombstones.has(key)) tombstones.set(key, row)
  }
  return [...tombstones.values()]
}

// The current-side snapshot a restore replays deletions from. The canonical
// store is the single current source once it exists; un-migrated per-session
// stores speak only while it is missing, and only through their deletion
// decisions: current memories are replaced by the backup in either case. Every
// source is validated whole and the union is validated again, so an
// over-capacity ledger is rejected here, never sliced into looking legal.
export function resolveIdentityMemoryRestoreCurrent(current, legacySessions = []) {
  if (current != null) return validateIdentityMemoryStructure(current)
  const legacy = legacySessions.map(validateLegacyIdentityMemoryStore)
  return validateIdentityMemoryStructure({ version: 3, scope: 'dafeiyu-identity', policy: {}, memories: [], traces: [], deleted: collectTombstones(legacy.map(store => store.deleted)) })
}

export function mergeIdentityMemoryDeletionTombstones(current, incoming) {
  const deleted = collectTombstones([current?.deleted, incoming?.deleted])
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
