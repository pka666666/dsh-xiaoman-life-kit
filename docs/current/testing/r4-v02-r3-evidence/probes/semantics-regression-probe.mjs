// Independent R4-V02-R3 semantics regression probe.
// Usage: node semantics-regression-probe.mjs <worktree> [output.json]
// Captures normalized outputs for token precision, coverage gaps, legacy format,
// cost-unknown semantics and dedupe/retained boundaries. Candidate and baseline
// outputs are expected to be identical because only semantic-error text changed.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const WT = path.resolve(process.argv[2])
const OUT = process.argv[3] ? path.resolve(process.argv[3]) : null
const imp = rel => import(pathToFileURL(path.join(WT, rel)).href)
const cmp = await imp('scripts/t02-metering-compare.mjs')
const lj = await imp('scripts/t02-life-journal-export.mjs')
const qqexp = await imp('scripts/t02-qq-foreground-export.mjs')

const TAG_A = 'aaaaaaaaaaaaaaaa'
const TAG_B = 'bbbbbbbbbbbbbbbb'
const raw = { tagA: TAG_A, tagB: TAG_B }
const ID1 = '00000000-0000-4000-8000-0000000000a1'
const ID2 = '00000000-0000-4000-8000-0000000000a2'
const lifeRow = (over = {}) => ({
  at: '2026-12-30T01:00:00.000Z', invocationId: ID1, scene: 'interaction', trigger: 'host',
  provider: 'synthetic-provider', model: 'synthetic-model', durationMs: 100, result: 'completed',
  errorKind: '', schemaVersion: 3,
  tokenUsage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 7 },
  usageStatus: 'reported', usageSource: 'provider', coverage: 'host-model-call', accountTag: TAG_A,
  ...over,
})
const qqRow = (over = {}) => ({
  accountTag: TAG_A, at: '2026-12-30T01:00:00.000Z', generation: 1, writer: 'aaaa1111', sample: 1,
  coverage: 'qq-foreground-projection-delta', status: 'observed-delta', outcome: 'completed', durationMs: 2,
  usage: { uncachedInputTokens: 5, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 1, totalTokens: 11 },
  cost: null, costStatus: 'price-and-route-unverified',
  ...over,
})
const stripRaw = value => JSON.parse(JSON.stringify(value, (key, v) => v), (key, v) => v)

const snap = {}
snap.adapters = {
  lifeValid: cmp.adaptLifeRow(lifeRow()),
  lifeV2: cmp.adaptLifeRow(lifeRow({ schemaVersion: 2 })),
  lifeLegacy: cmp.adaptLifeRow({ at: '2026-12-26T10:00:00.000Z', scene: 'behaviorDecision', trigger: 'host', provider: 'synthetic-provider', model: 'synthetic-model', durationMs: 300, result: 'completed', errorKind: '', tokenUsage: 'not-reported', coverage: 'host-model-call', admitted: true, reasoningEffort: null, accountTag: TAG_A }),
  lifeUnknownVersion: cmp.adaptLifeRow(lifeRow({ schemaVersion: 999 })),
  lifeUnknownVersions: [1, 0, 4, -1, '3', null].map(v => cmp.adaptLifeRow(lifeRow({ schemaVersion: v }))),
  lifeMissingUsage: cmp.adaptLifeRow(lifeRow({ usageStatus: 'reported', tokenUsage: null })),
  lifeMalformedUsage: cmp.adaptLifeRow(lifeRow({ tokenUsage: { ...lifeRow().tokenUsage, inputTokens: -1 } })),
  lifeNonIntegerUsage: cmp.adaptLifeRow(lifeRow({ tokenUsage: { ...lifeRow().tokenUsage, inputTokens: 1.5 } })),
  lifeInconsistentTotal: cmp.adaptLifeRow(lifeRow({ tokenUsage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 500 } })),
  lifeCostNonEmpty: cmp.adaptLifeRow(lifeRow({ cost: 1 })),
  qqValid: cmp.adaptQqRow(qqRow()),
  qqMissingCache: cmp.adaptQqRow({ ...qqRow(), usage: { ...qqRow().usage, cacheReadTokens: null } }),
  qqInconsistentTotal: cmp.adaptQqRow(qqRow({ usage: { ...qqRow().usage, totalTokens: 5 } })),
  qqCostNonEmpty: cmp.adaptQqRow(qqRow({ cost: 0.5 })),
}

const lifeTotals = over => cmp.aggregateRows([lifeRow(over)]).groups[cmp.SOURCE_LIFE]
snap.groups = {
  full: lifeTotals({}),
  fullCache: lifeTotals({ tokenUsage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 3, cacheWriteTokens: 2, totalTokens: 19 } }),
  missingCache: lifeTotals({ tokenUsage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null } }),
  inconsistent: lifeTotals({ tokenUsage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 500 } }),
  largePrecision: lifeTotals({ tokenUsage: { inputTokens: 9007199254740000, outputTokens: 900, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 9007199254740900 } }),
  largeOverflow: cmp.aggregateRows([
    lifeRow({ invocationId: ID1, tokenUsage: { inputTokens: 9007199254740000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 9007199254740000 } }),
    lifeRow({ invocationId: ID2, tokenUsage: { inputTokens: 9007199254740000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 9007199254740000 } }),
  ]).groups[cmp.SOURCE_LIFE],
  coverageGap: cmp.aggregateRows([lifeRow({}), lifeRow({ invocationId: ID2, usageStatus: 'not-reported', tokenUsage: 'not-reported', usageSource: null })]).groups[cmp.SOURCE_LIFE],
  legacyOnly: cmp.aggregateRows([{ at: '2026-12-26T10:00:00.000Z', scene: 'behaviorDecision', trigger: 'host', provider: 'synthetic-provider', model: 'synthetic-model', durationMs: 300, result: 'completed', errorKind: '', tokenUsage: 'not-reported', coverage: 'host-model-call', admitted: true, reasoningEffort: null, accountTag: TAG_A }]).groups[cmp.SOURCE_LIFE],
  missingIdentity: cmp.aggregateRows([(() => { const r = lifeRow(); delete r.invocationId; return r })()]).groups[cmp.SOURCE_LIFE],
}

const leftDoc = { rows: [lifeRow(), lifeRow({ invocationId: ID2 })], unparsedLines: 0 }
const rightDoc = { rows: [lifeRow(), lifeRow({ invocationId: ID2, tokenUsage: { inputTokens: 8, outputTokens: 3, cacheReadTokens: 1, cacheWriteTokens: 1, totalTokens: 13 } })], unparsedLines: 0 }
const report = cmp.compareMeasurements(leftDoc, rightDoc, { labelLeft: 'left', labelRight: 'right' })
snap.compare = {
  cost: report.cost, leftCost: report.left.groups[cmp.SOURCE_LIFE].cost, rightCost: report.right.groups[cmp.SOURCE_LIFE].cost,
  diffCost: report.diff.groups[cmp.SOURCE_LIFE].cost, savings: report.diff.groups[cmp.SOURCE_LIFE].savings,
  leftTotals: report.left.groups[cmp.SOURCE_LIFE].observedUsage.totals,
  rightTotals: report.right.groups[cmp.SOURCE_LIFE].observedUsage.totals,
  diffTotals: report.diff.groups[cmp.SOURCE_LIFE].observedUsage.totals,
  diffStatus: report.diff.groups[cmp.SOURCE_LIFE].status,
  diffDeterministic: report.diff.groups[cmp.SOURCE_LIFE].deterministic,
  crossSource: report.diff.crossSource,
  tableCostLine: cmp.formatTable(report).split('\n').filter(line => /节省|费用|账单|未知/.test(line)).slice(0, 8),
}

// Retained boundary + coverage: export docs must remain incomplete target and cost unknown.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'r3-sem-'))
try {
  const ldir = path.join(dir, 'life'); fs.mkdirSync(ldir)
  const qdir = path.join(dir, 'qq-foreground-usage'); fs.mkdirSync(qdir)
  fs.writeFileSync(path.join(ldir, TAG_A + '.jsonl'), [
    JSON.stringify(lifeRow()),
    JSON.stringify(lifeRow({ invocationId: ID2, schemaVersion: 2 })),
    JSON.stringify({ at: '2026-12-26T10:00:00.000Z', scene: 'behaviorDecision', trigger: 'host', provider: 'synthetic-provider', model: 'synthetic-model', durationMs: 300, result: 'completed', errorKind: '', tokenUsage: 'not-reported', coverage: 'host-model-call', admitted: true, reasoningEffort: null, accountTag: TAG_A }),
  ].join('\n') + '\n')
  fs.writeFileSync(path.join(qdir, TAG_A + '.jsonl'), JSON.stringify(qqRow()) + '\n')
  const ldoc = lj.exportLifeJournal({ journalDir: ldir, tag: TAG_A })
  const qdoc = qqexp.exportQqForegroundLedger({ dataDir: dir, tag: TAG_A })
  const lp = cmp.parseDocument(JSON.stringify(ldoc), { sourceName: 'life-export.json' })
  const qp = cmp.parseDocument(JSON.stringify(qdoc), { sourceName: 'qq-export.json' })
  const lr = cmp.compareMeasurements(lp, qp)
  snap.exports = {
    lifeDoc: ldoc, qqDoc: qdoc,
    compareCost: lr.cost, leftCost: lr.left.groups[cmp.SOURCE_LIFE].cost, rightCost: lr.right.groups[cmp.SOURCE_QQ].cost,
    leftTarget: lr.left.groups[cmp.SOURCE_LIFE].targetTotal,
    rightTarget: lr.right.groups[cmp.SOURCE_QQ].targetTotal,
    leftObserved: lr.left.groups[cmp.SOURCE_LIFE].observedUsage.totals,
    rightObserved: lr.right.groups[cmp.SOURCE_QQ].observedUsage.totals,
    leftStatusCounts: lr.left.groups[cmp.SOURCE_LIFE].statusCounts,
    leftLegacyCount: lr.left.groups[cmp.SOURCE_LIFE].legacyFormatRecords,
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}

// Parse-document valid forms and unknown versions (only semantic output, not diagnostic text).
snap.parseValid = {
  life: cmp.parseDocument(JSON.stringify({ kind: 'life-invocation-journal', schema: 1, rows: [lifeRow()] })),
  qq: cmp.parseDocument(JSON.stringify({ kind: 'qq-foreground-usage', schema: 1, rows: [qqRow()] })),
  legacyMeta: cmp.parseDocument(JSON.stringify({ kind: 'qq-foreground-usage', schema: 1, evidence: 'local-retained-ledger', rows: [qqRow()] })),
}
snap.parseErrorFlags = {}
for (const [name, text] of [
  ['unknownKind', JSON.stringify({ kind: 'x', schema: 1, rows: [] })],
  ['badSchema', JSON.stringify({ kind: 'qq-foreground-usage', schema: 2, rows: [] })],
  ['badVersion', JSON.stringify({ version: 2, rows: [] })],
]) {
  try { cmp.parseDocument(text); snap.parseErrorFlags[name] = 'NO-ERROR' } catch (e) { snap.parseErrorFlags[name] = /不支持的计量文档/.test(String(e.message)) ? 'rejected-fixed-category' : 'rejected-other' }
}

const normalized = JSON.stringify(snap, (key, value) => {
  // Keep raw account tags stable across runs without exposing anything real (all synthetic here).
  return value
})
const parsedSnap = JSON.parse(normalized)
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ target: WT, runtime: process.version, snapshot: parsedSnap }, null, 2))
console.log(JSON.stringify({ target: WT, runtime: process.version, sections: Object.keys(snap), costStatus: snap.compare.cost?.status, savingsStatus: snap.compare.savings?.status }, null, 2))
