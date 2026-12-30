// Merge irreversible identity-memory deletion decisions into a restored snapshot.
// Pure and storage-agnostic so ordinary restore and cold rollback share one rule.
const normalizeText = value => String(value || '').trim().replace(/\s+/g, ' ').toLowerCase()
const rowKey = row => row?.id ? 'id:' + String(row.id) : 'text:' + normalizeText(row?.text)

export function mergeIdentityMemoryDeletionTombstones(current, incoming) {
  const tombstones = new Map()
  for (const row of [...(Array.isArray(current?.deleted) ? current.deleted : []), ...(Array.isArray(incoming?.deleted) ? incoming.deleted : [])]) {
    if (!row || (!row.id && !normalizeText(row.text))) continue
    const key = rowKey(row)
    if (!tombstones.has(key)) tombstones.set(key, row)
  }
  const deleted = [...tombstones.values()]
  const deletedIds = new Set(deleted.map(row => String(row.id || '')).filter(Boolean))
  const deletedTexts = new Set(deleted.map(row => normalizeText(row.text)).filter(Boolean))
  const memories = (Array.isArray(incoming?.memories) ? incoming.memories : []).filter(row => row &&
    !deletedIds.has(String(row.id || '')) &&
    !(normalizeText(row.text) && deletedTexts.has(normalizeText(row.text))))
  return { memory: { ...incoming, memories, deleted }, removedCount: (incoming?.memories?.length || 0) - memories.length }
}
