#!/usr/bin/env node
// Read-only combination probe: feed a PR78-shaped degraded export document into PR56's
// unchanged offline compare consumer (scripts/t02-metering-compare.mjs) and inspect whether
// the new state/integrity/gaps caveats survive. Does not modify either candidate tree.
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const root = process.argv[2]
const compareUrl = pathToFileURL(path.join(root, 'trees', 'pr56', 'scripts', 't02-metering-compare.mjs')).href
const { parseDocument, compareMeasurements } = await import(compareUrl)

const row = {
  accountTag: 'a'.repeat(16),
  at: '2026-12-30T01:00:00.000Z',
  generation: 1,
  writer: 'aaaa1111',
  sample: 1,
  coverage: 'qq-foreground-projection-delta',
  status: 'observed-delta',
  outcome: 'completed',
  durationMs: 2,
  usage: { uncachedInputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 7 },
  cost: null,
  costStatus: 'price-and-route-unverified',
  coverageBoundary: 'retained-window-not-complete-target',
}
const pr78Doc = {
  kind: 'qq-foreground-usage',
  schema: 1,
  evidence: 'local-retained-ledger',
  coverageBoundary: 'retained-window-not-complete-target',
  state: 'degraded',
  integrity: {
    readableFiles: 1, damagedFiles: 0, damagedLines: 0, invalidRows: 0, tornTail: false,
    unsafeFiles: 0, quarantinedFiles: 0, quarantinedBytes: 0, metadataState: 'ok', eventsState: 'ok',
    maintenanceRequired: false, lockState: 'ok', pathState: 'ok',
  },
  gaps: {
    basis: 'persisted-writer-registry', persistedSamples: 2, retainedSamples: 1,
    skippedSamples: 1, skippedByReason: { 'lock-busy': 1 }, knownMissingSamples: 1,
    unknownMissingSamples: null, missingSamplesUnknown: true, evictedSamples: 1,
    evictedOrMissingSamples: 1, metadataComplete: true, fullyEvictedWriters: [],
  },
  note: '来自 QQ 前台有界保留账本的脱敏导出；仅含投影差值样本，不是完整账单，费用未知。',
  rows: [row],
}
const parsed = parseDocument(JSON.stringify(pr78Doc))
const compared = compareMeasurements(parsed, parsed)
const text = JSON.stringify(compared)
const group = compared.left.groups['qq-foreground']
const result = {
  pr56_parseDocument_accepted: true,
  pr56_compare_retainedWindow: parsed.retainedWindow === true,
  pr56_output_mentions_state_degraded: text.includes('degraded'),
  pr56_output_mentions_skippedSamples: text.includes('skippedSamples') || text.includes('skipped'),
  pr56_output_mentions_knownMissing: text.includes('knownMissing'),
  pr56_output_mentions_gaps: text.includes('"gaps"'),
  pr56_group_targetCompleteCoverage: group.targetTotal.completeCoverage,
  pr56_group_targetReasons: group.targetTotal.reasons,
  pr56_output_has_rows: Array.isArray(compared.left?.groups?.['qq-foreground']?.samples),
}
console.log(JSON.stringify(result, null, 2))
