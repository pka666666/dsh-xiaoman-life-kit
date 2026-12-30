// Read-only aggregate probe of a local Life journal directory. Prints no tag, path details, rows or raw content.
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
const [wt, dir] = process.argv.slice(2)
const { exportLifeJournal } = await import(pathToFileURL(path.join(wt, 'scripts/t02-life-journal-export.mjs')).href)
const { aggregateRows } = await import(pathToFileURL(path.join(wt, 'scripts/t02-metering-compare.mjs')).href)
const out = { exists: fs.existsSync(dir), files: [], ok: false }
if (out.exists) {
  out.files = fs.readdirSync(dir).map(f => f.replace(/^[a-f0-9]{16}/, '<tag>')).sort()
  try {
    const doc = exportLifeJournal({ journalDir: dir })
    const agg = aggregateRows(doc.rows)
    const g = agg.groups['life-journal']
    out.ok = true
    out.exportedRows = doc.rows.length
    out.invalidRecords = agg.invalidRecords
    out.invalidReasons = agg.invalidReasons
    out.identityMissingRecords = g?.identityMissingRecords ?? null
    out.legacyFormatRecords = g?.legacyFormatRecords ?? null
    out.statusCounts = g?.statusCounts ?? null
    out.targetCompleteCoverage = g?.targetTotal?.completeCoverage ?? null
    out.targetReasons = g?.targetTotal?.reasons ?? null
    out.cost = g?.cost ?? null
    out.schemaVersions = [...new Set(doc.rows.map(r => r.schemaVersion ?? 'absent'))].map(String).sort()
  } catch (error) {
    out.error = String(error?.message || error).replace(/[a-f0-9]{16}/gi, '<redacted>')
  }
}
console.log(JSON.stringify(out, null, 2))
