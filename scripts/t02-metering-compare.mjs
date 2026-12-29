#!/usr/bin/env node
// T02 固定对照工具：离线比较两份脱敏计量导出（QQ 前台快照 JSON / Life 调用日志 JSONL / 混合 JSONL）。
// 只输出聚合计数与差值；不回显原始行、账号、会话或正文；不计算或估算费用（cost 恒为 null/未知）。
// 不调用模型、不联网、不依赖 npm 包。
//
// 用法：
//   node scripts/t02-metering-compare.mjs <left.json|jsonl> <right.json|jsonl> [--format table|json]
//        [--label-left 名称] [--label-right 名称]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const COVERAGE_QQ = 'qq-foreground-projection-delta'
export const COVERAGE_LIFE = 'host-model-call'
export const COUNTER_FIELDS = Object.freeze(['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'totalTokens'])
export const COMPONENT_FIELDS = Object.freeze(COUNTER_FIELDS.slice(0, 4))
export const CANONICAL_STATUSES = Object.freeze([
  'observed-delta',
  'usage-not-reported',
  'projection-unavailable-or-reset',
  'projection-incomplete',
  'ambiguous-event',
  'scope-changed',
  'interrupted',
  'unavailable-before-finish',
])
const STATUS_SET = new Set(CANONICAL_STATUSES)
const QQ_STATUSES = new Set(['observed-delta', 'usage-not-reported', 'projection-unavailable-or-reset', 'projection-incomplete', 'ambiguous-event', 'scope-changed', 'interrupted'])
const OUTCOME_SET = new Set(['completed', 'cancelled', 'error', 'failed', 'unknown'])
const COST_NOTE = Object.freeze({ value: null, status: 'unknown-not-estimated', note: '未核对模型路由与价格，不输出或估算金额' })

const isCounter = n => Number.isSafeInteger(n) && n >= 0
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)

/** 校验并从 QQ 前台快照行提取规范样本；失败返回 {error}。费用非 null 的行拒绝，避免把伪造费用带入统计。 */
export function adaptQqRow(row) {
  if (!isPlainObject(row)) return { error: 'not-object' }
  if (row.coverage !== COVERAGE_QQ) return { error: 'coverage-mismatch' }
  if (own(row, 'cost') && row.cost !== null) return { error: 'non-null-cost' }
  if (!QQ_STATUSES.has(row.status)) return { error: 'unknown-status' }
  if (!OUTCOME_SET.has(row.outcome)) return { error: 'unknown-outcome' }
  const rawUsage = row.usage
  let usage = null
  if (row.status === 'observed-delta') {
    if (!isPlainObject(rawUsage)) return { error: 'missing-usage' }
    usage = {}
    for (const field of COUNTER_FIELDS) {
      if (!isCounter(rawUsage[field])) return { error: 'malformed-usage' }
      usage[field] = rawUsage[field]
    }
    const sum = COMPONENT_FIELDS.reduce((n, field) => n + usage[field], 0)
    if (!isCounter(sum) || usage.totalTokens !== sum) return { error: 'usage-inconsistent' }
  } else if (rawUsage !== null && rawUsage !== undefined) {
    return { error: 'usage-on-unknown-status' }
  }
  const eventKey = isCounter(row.sample) ? `qq:${row.sample}` : null
  return { sample: { kind: 'qq-foreground', status: row.status, outcome: row.outcome, usage, eventKey } }
}

/** 校验并从 Life 调用日志行提取规范样本。inputTokens 为未缓存输入（与缓存读写分离）。 */
export function adaptLifeRow(row) {
  if (!isPlainObject(row)) return { error: 'not-object' }
  if (row.coverage !== COVERAGE_LIFE) return { error: 'coverage-mismatch' }
  // Life 行没有费用字段；出现非 null cost，或非已知“未核对价格”的 costStatus，同样拒绝，避免把伪造费用带入统计。
  if (own(row, 'cost') && row.cost !== null) return { error: 'non-null-cost' }
  if (own(row, 'costStatus') && row.costStatus !== null && row.costStatus !== 'price-and-route-unverified') return { error: 'non-null-cost' }
  if (row.result !== 'completed' && row.result !== 'failed') return { error: 'unknown-result' }
  const usageStatus = row.usageStatus
  let status
  if (usageStatus === 'reported') status = 'observed-delta'
  else if (usageStatus === 'not-reported') status = 'usage-not-reported'
  else if (usageStatus === 'unavailable-before-finish') status = 'unavailable-before-finish'
  else return { error: 'unknown-usage-status' }
  let usage = null
  if (status === 'observed-delta') {
    if (!isPlainObject(row.tokenUsage)) return { error: 'usage-status-inconsistent' }
    usage = {}
    for (const field of COUNTER_FIELDS) {
      const source = field === 'uncachedInputTokens' ? 'inputTokens' : field
      const value = row.tokenUsage[source]
      if (value === null || value === undefined) usage[field] = null
      else if (isCounter(value)) usage[field] = value
      else return { error: 'malformed-usage' }
    }
    if (COUNTER_FIELDS.every(field => usage[field] === null)) return { error: 'empty-reported-usage' }
  } else if (isPlainObject(row.tokenUsage)) {
    return { error: 'usage-status-inconsistent' }
  }
  const id = typeof row.invocationId === 'string' && /^[a-f0-9-]{36}$/i.test(row.invocationId) ? row.invocationId.toLowerCase() : null
  const eventKey = id ? `life:${id}` : null
  return { sample: { kind: 'life-journal', status, outcome: row.result === 'completed' ? 'completed' : 'failed', usage, eventKey } }
}

/** 解析一个文件文本为行记录。支持 QQ 快照 JSON 对象、JSON 数组与 JSONL。 */
export function parseDocument(text) {
  const trimmed = String(text ?? '').replace(/^\uFEFF/, '').trim()
  if (!trimmed) return { rows: [], unparsedLines: 0 }
  if (trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed)
    if (!Array.isArray(parsed)) throw Error('JSON 数组格式无效')
    return { rows: parsed, unparsedLines: 0 }
  }
  if (trimmed.startsWith('{')) {
    let parsed
    try { parsed = JSON.parse(trimmed) } catch { parsed = undefined }
    if (parsed !== undefined) {
      if (Array.isArray(parsed.rows)) return { rows: parsed.rows, unparsedLines: 0 }
      if (Array.isArray(parsed.records)) return { rows: parsed.records, unparsedLines: 0 }
      if (Array.isArray(parsed.samples)) return { rows: parsed.samples, unparsedLines: 0 }
      if (typeof parsed.coverage === 'string') return { rows: [parsed], unparsedLines: 0 }
      if (typeof parsed.kind === 'string') return { rows: [], unparsedLines: 0 }
      throw Error('不支持的 JSON 计量文档：缺少 rows/records/samples 数组')
    }
  }
  const rows = []
  let unparsedLines = 0
  for (const line of trimmed.split(/\r?\n/)) {
    const item = line.trim()
    if (!item) continue
    try { rows.push(JSON.parse(item)) } catch { unparsedLines += 1 }
  }
  return { rows, unparsedLines }
}

function adaptRow(row) {
  if (!isPlainObject(row)) return { error: 'not-object' }
  if (row.coverage === COVERAGE_QQ) return adaptQqRow(row)
  if (row.coverage === COVERAGE_LIFE) return adaptLifeRow(row)
  return { error: 'unsupported-coverage' }
}

const emptyStatusCounts = () => Object.fromEntries(CANONICAL_STATUSES.map(status => [status, 0]))
const emptyOutcomes = () => ({ completed: 0, cancelled: 0, error: 0, failed: 0, unknown: 0 })

/** 把解析出的行聚合为只含计数/总计的脱敏指标。重复 eventKey（sample / invocationId）只计一次并计入重试重复。 */
export function aggregateRows(rows, { unparsedLines = 0 } = {}) {
  const invalidReasons = {}
  const bump = (map, key) => { map[key] = (map[key] ?? 0) + 1 }
  const unique = new Map()
  let invalidRecords = 0
  let duplicateRecords = 0
  let duplicateConflicts = 0
  let inputRecords = 0
  for (let index = 0; index < rows.length; index++) {
    inputRecords += 1
    const adapted = adaptRow(rows[index])
    if (adapted.error) { invalidRecords += 1; bump(invalidReasons, adapted.error); continue }
    const sample = adapted.sample
    const key = sample.eventKey ?? `#row:${index}`
    if (unique.has(key)) {
      duplicateRecords += 1
      if (JSON.stringify(unique.get(key)) !== JSON.stringify(sample)) duplicateConflicts += 1
      continue
    }
    unique.set(key, sample)
  }
  const samples = [...unique.values()]
  const statusCounts = emptyStatusCounts()
  const outcomes = emptyOutcomes()
  for (const sample of samples) {
    statusCounts[sample.status] += 1
    outcomes[sample.outcome] += 1
  }
  const observedSamples = samples.filter(sample => sample.status === 'observed-delta')
  const fieldStats = {}
  const totals = {}
  for (const field of COUNTER_FIELDS) {
    let known = 0, sum = 0, overflow = false
    for (const sample of observedSamples) {
      const value = sample.usage?.[field]
      if (isCounter(value)) { known += 1; sum += value; if (!Number.isSafeInteger(sum)) overflow = true }
    }
    const complete = observedSamples.length > 0 && known === observedSamples.length && !overflow
    fieldStats[field] = { knownSamples: known, totalSamples: observedSamples.length, complete }
    totals[field] = complete ? sum : null
  }
  let totalMismatchSamples = 0
  for (const sample of observedSamples) {
    if (!sample.usage) continue
    if (COMPONENT_FIELDS.every(field => isCounter(sample.usage[field])) && isCounter(sample.usage.totalTokens)) {
      const parts = COMPONENT_FIELDS.reduce((n, field) => n + sample.usage[field], 0)
      if (parts !== sample.usage.totalTokens) totalMismatchSamples += 1
    }
  }
  const cacheSample = (field, list) => list.filter(sample => isCounter(sample.usage?.[field])).length
  const cacheReadKnown = cacheSample('cacheReadTokens', observedSamples)
  const cacheWriteKnown = cacheSample('cacheWriteTokens', observedSamples)
  const cacheBothKnown = observedSamples.filter(sample => isCounter(sample.usage?.cacheReadTokens) && isCounter(sample.usage?.cacheWriteTokens)).length
  const unknown = samples.length - observedSamples.length
  const failures = outcomes.error + outcomes.failed
  return {
    inputRecords,
    unparsedLines,
    invalidRecords,
    invalidReasons,
    duplicateRecords,
    duplicateConflicts,
    uniqueSamples: samples.length,
    coverage: { observed: observedSamples.length, unknown, rate: samples.length ? observedSamples.length / samples.length : null },
    statusCounts,
    outcomes,
    failures,
    cancellations: outcomes.cancelled,
    cache: {
      read: { knownSamples: cacheReadKnown, unknownSamples: observedSamples.length - cacheReadKnown, total: totals.cacheReadTokens },
      write: { knownSamples: cacheWriteKnown, unknownSamples: observedSamples.length - cacheWriteKnown, total: totals.cacheWriteTokens },
      bothKnownSamples: cacheBothKnown,
    },
    totals,
    totalsCompleteness: fieldStats,
    totalMismatchSamples,
    cost: { ...COST_NOTE },
  }
}

const deltaNum = (a, b) => (typeof a === 'number' && Number.isFinite(a) && typeof b === 'number' && Number.isFinite(b) ? b - a : null)
const round6 = value => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : null)

/** 计算左右两侧的差值（右 - 左）。任一侧未知（null）则差值保持 null。 */
export function diffMetrics(left, right) {
  const statusDelta = {}
  for (const status of CANONICAL_STATUSES) statusDelta[status] = deltaNum(left.statusCounts[status], right.statusCounts[status])
  const totalDelta = {}
  for (const field of COUNTER_FIELDS) totalDelta[field] = deltaNum(left.totals[field], right.totals[field])
  return {
    inputRecords: deltaNum(left.inputRecords, right.inputRecords),
    unparsedLines: deltaNum(left.unparsedLines, right.unparsedLines),
    invalidRecords: deltaNum(left.invalidRecords, right.invalidRecords),
    duplicateRecords: deltaNum(left.duplicateRecords, right.duplicateRecords),
    duplicateConflicts: deltaNum(left.duplicateConflicts, right.duplicateConflicts),
    uniqueSamples: deltaNum(left.uniqueSamples, right.uniqueSamples),
    observed: deltaNum(left.coverage.observed, right.coverage.observed),
    unknown: deltaNum(left.coverage.unknown, right.coverage.unknown),
    coverageRate: round6(deltaNum(left.coverage.rate, right.coverage.rate)),
    statuses: statusDelta,
    failures: deltaNum(left.failures, right.failures),
    cancellations: deltaNum(left.cancellations, right.cancellations),
    cacheReadKnownSamples: deltaNum(left.cache.read.knownSamples, right.cache.read.knownSamples),
    cacheWriteKnownSamples: deltaNum(left.cache.write.knownSamples, right.cache.write.knownSamples),
    totals: totalDelta,
    totalMismatchSamples: deltaNum(left.totalMismatchSamples, right.totalMismatchSamples),
    cost: null,
  }
}

export function compareMeasurements(leftDoc, rightDoc, { labelLeft = 'left', labelRight = 'right' } = {}) {
  const left = aggregateRows(leftDoc.rows ?? [], { unparsedLines: leftDoc.unparsedLines ?? 0 })
  const right = aggregateRows(rightDoc.rows ?? [], { unparsedLines: rightDoc.unparsedLines ?? 0 })
  return {
    version: 1,
    kind: 't02-metering-compare',
    evidence: 'controlled-offline-aggregate-only',
    note: '仅为脱敏计量聚合对照；费用未知且不估算；不代表真实 Host、真实账单或真实供应商用量。',
    cost: { ...COST_NOTE },
    left: { label: labelLeft, ...left },
    right: { label: labelRight, ...right },
    diff: diffMetrics(left, right),
  }
}

const showNumber = value => (typeof value === 'number' && Number.isFinite(value) ? String(value) : '未知')
const showDelta = value => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '未知'
  return value > 0 ? `+${value}` : String(value)
}
const showRate = value => (typeof value === 'number' && Number.isFinite(value) ? value.toFixed(3) : '未知')
const showRateDelta = value => (typeof value === 'number' && Number.isFinite(value) ? (value > 0 ? '+' : '') + value.toFixed(3) : '未知')

/** 渲染为三列（左/右/差）场景对照表。只含聚合量，不含原始行。 */
export function formatTable(report) {
  const L = report.left, R = report.right, D = report.diff
  const rows = []
  const add = (label, l, r, d) => rows.push([label, l, r, d])
  add('计量来源(仅方法提示)', '对照侧', '候选侧', '—')
  add('覆盖率(已观测/唯一)', showRate(L.coverage.rate), showRate(R.coverage.rate), showRateDelta(D.coverageRate))
  add(' — 已观测 usage 已知', showNumber(L.coverage.observed), showNumber(R.coverage.observed), showDelta(D.observed))
  add(' — 未知合计', showNumber(L.coverage.unknown), showNumber(R.coverage.unknown), showDelta(D.unknown))
  add('覆盖缺口：未上报 usage', showNumber(L.statusCounts['usage-not-reported']), showNumber(R.statusCounts['usage-not-reported']), showDelta(D.statuses['usage-not-reported']))
  add('重置：投影不可用/回退', showNumber(L.statusCounts['projection-unavailable-or-reset']), showNumber(R.statusCounts['projection-unavailable-or-reset']), showDelta(D.statuses['projection-unavailable-or-reset']))
  add('缺口：投影不完整(零增量)', showNumber(L.statusCounts['projection-incomplete']), showNumber(R.statusCounts['projection-incomplete']), showDelta(D.statuses['projection-incomplete']))
  add('缺口：时序/轮次不明', showNumber(L.statusCounts['ambiguous-event']), showNumber(R.statusCounts['ambiguous-event']), showDelta(D.statuses['ambiguous-event']))
  add('缺口：作用域改变', showNumber(L.statusCounts['scope-changed']), showNumber(R.statusCounts['scope-changed']), showDelta(D.statuses['scope-changed']))
  add('缺口：中断(换轮/移除/停止)', showNumber(L.statusCounts['interrupted']), showNumber(R.statusCounts['interrupted']), showDelta(D.statuses['interrupted']))
  add('缺口：结束前不可用(失败且无 usage)', showNumber(L.statusCounts['unavailable-before-finish']), showNumber(R.statusCounts['unavailable-before-finish']), showDelta(D.statuses['unavailable-before-finish']))
  add('失败(error/failed, 唯一)', showNumber(L.failures), showNumber(R.failures), showDelta(D.failures))
  add('取消(cancelled, 唯一)', showNumber(L.cancellations), showNumber(R.cancellations), showDelta(D.cancellations))
  add('重试重复记录(已去重, 不计入)', showNumber(L.duplicateRecords), showNumber(R.duplicateRecords), showDelta(D.duplicateRecords))
  add('重试重复冲突(同键不同内容)', showNumber(L.duplicateConflicts), showNumber(R.duplicateConflicts), showDelta(D.duplicateConflicts))
  add('缓存读：已知样本数(已观测内)', showNumber(L.cache.read.knownSamples), showNumber(R.cache.read.knownSamples), showDelta(D.cacheReadKnownSamples))
  add('缓存写：已知样本数(已观测内)', showNumber(L.cache.write.knownSamples), showNumber(R.cache.write.knownSamples), showDelta(D.cacheWriteKnownSamples))
  add('缓存读合计(cacheReadTokens)', showNumber(L.totals.cacheReadTokens), showNumber(R.totals.cacheReadTokens), showDelta(D.totals.cacheReadTokens))
  add('缓存写合计(cacheWriteTokens)', showNumber(L.totals.cacheWriteTokens), showNumber(R.totals.cacheWriteTokens), showDelta(D.totals.cacheWriteTokens))
  add('输入合计(uncachedInputTokens)', showNumber(L.totals.uncachedInputTokens), showNumber(R.totals.uncachedInputTokens), showDelta(D.totals.uncachedInputTokens))
  add('输出合计(outputTokens)', showNumber(L.totals.outputTokens), showNumber(R.totals.outputTokens), showDelta(D.totals.outputTokens))
  add('总量合计(报告值 totalTokens)', showNumber(L.totals.totalTokens), showNumber(R.totals.totalTokens), showDelta(D.totals.totalTokens))
  add('totalTokens 与分量和不一致样本', showNumber(L.totalMismatchSamples), showNumber(R.totalMismatchSamples), showDelta(D.totalMismatchSamples))
  add('费用(不估算)', '未知', '未知', '不适用')
  add('输入记录 / 无效 / 未解析行', `${L.inputRecords}/${L.invalidRecords}/${L.unparsedLines}`, `${R.inputRecords}/${R.invalidRecords}/${R.unparsedLines}`,
    showDelta(D.inputRecords) + ' / ' + showDelta(D.invalidRecords) + ' / ' + showDelta(D.unparsedLines))
  add('唯一有效样本', showNumber(L.uniqueSamples), showNumber(R.uniqueSamples), showDelta(D.uniqueSamples))

  const headers = ['场景/指标', `左：${L.label}`, `右：${R.label}`, '差异(右-左)']
  const all = [headers, ...rows]
  const widths = headers.map((_, column) => Math.max(...all.map(row => displayWidth(row[column]))))
  const lines = []
  lines.push('T02 计量对照表（脱敏聚合；离线固定夹具；受控模拟，非真实 Host/账单）')
  lines.push('差异 = 右 - 左；任一侧未知显示“未知”；重复重试只计一次；费用恒为 null/未知。')
  lines.push('')
  for (const row of all) {
    lines.push(row.map((cell, column) => padCell(cell, widths[column])).join(' | '))
    if (row === rows[0] || row === rows[1]) lines.push(widths.map(width => '-'.repeat(width)).join('-+-'))
  }
  return lines.join('\n')
}

// 中文字符占两个显示宽度，仅用于表格对齐。
function displayWidth(text) {
  let width = 0
  for (const ch of String(text)) width += /[\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ? 2 : 1
  return width
}
function padCell(text, width) {
  const value = String(text)
  return value + ' '.repeat(Math.max(0, width - displayWidth(value)))
}

function readSource(file) {
  const text = fs.readFileSync(file, 'utf8')
  return parseDocument(text)
}

export function main(argv = process.argv.slice(2)) {
  const positional = []
  let format = 'table'
  let labelLeft
  let labelRight
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') { console.log('用法: node scripts/t02-metering-compare.mjs <left> <right> [--format table|json] [--label-left 名称] [--label-right 名称]'); return 0 }
    if (arg === '--format') { format = argv[++i]; continue }
    if (arg === '--label-left') { labelLeft = argv[++i]; continue }
    if (arg === '--label-right') { labelRight = argv[++i]; continue }
    if (arg.startsWith('--')) { console.error('未知参数: ' + arg); return 2 }
    positional.push(arg)
  }
  if (positional.length !== 2 || !['table', 'json'].includes(format)) {
    console.error('用法: node scripts/t02-metering-compare.mjs <left> <right> [--format table|json] [--label-left 名称] [--label-right 名称]')
    return 2
  }
  try {
    const [leftFile, rightFile] = positional
    const leftDoc = readSource(leftFile)
    const rightDoc = readSource(rightFile)
    const report = compareMeasurements(leftDoc, rightDoc, {
      labelLeft: labelLeft ?? path.basename(leftFile),
      labelRight: labelRight ?? path.basename(rightFile),
    })
    console.log(format === 'json' ? JSON.stringify(report, null, 2) : formatTable(report))
    return 0
  } catch (error) {
    console.error('计量对照失败: ' + String(error?.message || error))
    return 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main()
}
