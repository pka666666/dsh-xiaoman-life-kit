// Merge irreversible identity-memory deletion decisions into a restored snapshot.
// Pure and storage-agnostic so ordinary restore and cold rollback share one rule.
const normalizeText = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase()
const hasId = row => Boolean(row?.id)
const rowKey = row => hasId(row) ? 'id:' + String(row.id) : 'text:' + normalizeText(row?.text)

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
