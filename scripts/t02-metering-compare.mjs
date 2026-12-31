#!/usr/bin/env node
// T02 固定对照工具：离线比较两份脱敏计量导出（QQ 前台快照 JSON / Life 调用日志 JSONL / 混合 JSONL）。
// 只输出聚合计数与差值；不回显原始行、账号、会话或正文；不计算或估算费用（cost 恒为 null/未知）。
// 不调用模型、不联网、不依赖 npm 包。
//
// 口径要点：
//  - 按 source + kind + granularity 分组归集；QQ 前台与 Life 日志粒度不同，禁止直接相加为总数。
//  - 跨来源合并仅在显式提供且通过校验的不重叠证明时允许；否则明确输出“不可合计/未证明不重叠”。
//  - 去重键包含 source + 有效 scope（QQ generation / Life accountTag）+ 记录标识；缺失/无效代际或 scope 的记录排除出确定去重结论。
//  - 同键不同数值记为冲突，列出冲突键与值，冲突记录不进入确定总数或对比结论（不采用先到值）。
//  - 区分“已观测样本用量（observed，仅覆盖有回执样本）”与“完整目标总消耗（target total，未完整覆盖时未知）”。
//  - 未知文档类型/kind/version/结构非法明确报错（非零退出或抛错），绝不静默解析为零记录。
//
// 用法：
//   node scripts/t02-metering-compare.mjs <left.json|jsonl> <right.json|jsonl> [--format table|json]
//        [--label-left 名称] [--label-right 名称]
//        [--left-proof <non-overlap-proof.json>] [--right-proof <non-overlap-proof.json>]
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { RETAINED_BOUNDARY } from './t02-retained-snapshot.mjs'

export const COVERAGE_QQ = 'qq-foreground-projection-delta'
export const COVERAGE_LIFE = 'host-model-call'
export const SOURCE_QQ = 'qq-foreground'
export const SOURCE_LIFE = 'life-journal'
export const KIND_QQ = 'qq-foreground-turn-sample'
export const KIND_LIFE = 'life-host-model-call'
export const GRANULARITY_QQ = 'per-turn-projection-delta'
export const GRANULARITY_LIFE = 'per-host-model-call'
export const CROSS_SOURCE_UNPROVEN = '不可合计/未证明不重叠'
export const NON_OVERLAP_PROOF_KIND = 't02-non-overlap-proof'
export const NON_OVERLAP_ASSERTION = 'mutually-exclusive-accounting-domains'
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
const QQ_STATUSES = new Set(['observed-delta', 'usage-not-reported', 'projection-unavailable-or-reset', 'projection-incomplete', 'ambiguous-event', 'scope-changed', 'interrupted'])
const OUTCOME_SET = new Set(['completed', 'cancelled', 'error', 'failed', 'unknown'])
const COST_NOTE = Object.freeze({ value: null, status: 'unknown-not-estimated', note: '未核对模型路由与价格，不输出或估算金额' })
const SUPPORTED_JSON_KINDS = Object.freeze({
  'qq-foreground-usage': 1,
  'life-invocation-journal': 1,
})
const SUPPORTED_FILE_EXTENSIONS = new Set(['.json', '.jsonl', '.ndjson'])
const LIFE_ACCOUNT_TAG = /^[a-f0-9]{16}$/
const UUID_PATTERN = /^[a-f0-9-]{36}$/i

const isCounter = n => Number.isSafeInteger(n) && n >= 0
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key)
const bump = (map, key) => { map[key] = (map[key] ?? 0) + 1 }
const so = (map) => Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)))

function scopeFromRow(row, source) {
  if (source === SOURCE_QQ) {
    const raw = own(row, 'generation') ? row.generation : (isPlainObject(row.scope) && own(row.scope, 'generation') ? row.scope.generation : undefined)
    if (!(Number.isSafeInteger(raw) && raw > 0)) return raw === undefined || raw === null ? { status: 'missing', key: null } : { status: 'invalid', key: null }
    // Optional writer scope (per meter process) distinguishes restarted processes whose
    // process-local sample counters restart at 1, while keeping the legacy key shape otherwise.
    const writerRaw = own(row, 'writer') ? row.writer : (isPlainObject(row.scope) && own(row.scope, 'writer') ? row.scope.writer : undefined)
    let writer = ''
    if (writerRaw !== undefined && writerRaw !== null) {
      if (typeof writerRaw !== 'string' || !/^[a-f0-9]{8}$/.test(writerRaw)) return { status: 'invalid', key: null }
      writer = `|writer=${writerRaw}`
    }
    const tag=own(row,'accountTag')?row.accountTag:(isPlainObject(row.scope)&&own(row.scope,'accountTag')?row.scope.accountTag:undefined)
    if(tag!==undefined&&(typeof tag!=='string'||!LIFE_ACCOUNT_TAG.test(tag)))return {status:'invalid',key:null}
    return { status: 'valid', key: `${SOURCE_QQ}|generation=${raw}${writer}${tag===undefined?'':`|accountTag=${tag}`}`, value: raw }
  }
  const raw = own(row, 'accountTag') ? row.accountTag : (isPlainObject(row.scope) && own(row.scope, 'accountTag') ? row.scope.accountTag : undefined)
  if (typeof raw === 'string' && LIFE_ACCOUNT_TAG.test(raw)) return { status: 'valid', key: `${SOURCE_LIFE}|accountTag=${raw}`, value: raw }
  if (raw === undefined || raw === null) return { status: 'missing', key: null }
  return { status: 'invalid', key: null }
}

function valueSummary(sample) {
  return {
    status: sample.status,
    outcome: sample.outcome,
    usage: sample.usage ? Object.fromEntries(COUNTER_FIELDS.map(field => [field, sample.usage[field] ?? null])) : null,
  }
}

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
  const scope = scopeFromRow(row, SOURCE_QQ)
  const recordKey = isCounter(row.sample) ? `sample=${row.sample}` : null
  const eventKey = scope.status === 'valid' && recordKey ? `${scope.key}|${recordKey}` : null
  return {
    sample: {
      source: SOURCE_QQ,
      kind: KIND_QQ,
      granularity: GRANULARITY_QQ,
      status: row.status,
      outcome: row.outcome,
      usage,
      eventKey,
      recordKey,
      dedupScopeStatus: scope.status,
      dedupScopeKey: scope.key,
    },
  }
}

/** 校验并从 Life 调用日志行提取规范样本。inputTokens 为未缓存输入（与缓存读写分离）。 */
export function adaptLifeRow(row) {
  if (!isPlainObject(row)) return { error: 'not-object' }
  if (row.coverage !== COVERAGE_LIFE) return { error: 'coverage-mismatch' }
  // Life 行没有费用字段；出现非 null cost，或非已知“未核对价格”的 costStatus，同样拒绝，避免把伪造费用带入统计。
  if (own(row, 'cost') && row.cost !== null) return { error: 'non-null-cost' }
  if (own(row, 'costStatus') && row.costStatus !== null && row.costStatus !== 'price-and-route-unverified') return { error: 'non-null-cost' }
  if (row.result !== 'completed' && row.result !== 'failed') return { error: 'unknown-result' }
  // 已知 Life 日志版本：2（无阶段耗时）与 3（当前）。无版本字段时保留历史兼容：
  // 精确旧格式（tokenUsage:'not-reported'）或带已识别 usageStatus 的既有兼容形状；
  // 显式未知版本（如未来 schemaVersion:999）拒绝，不能静默按当前字段语义汇总。
  const KNOWN_LIFE_SCHEMA_VERSIONS = new Set([2, 3])
  if (own(row, 'schemaVersion') && !(Number.isSafeInteger(row.schemaVersion) && KNOWN_LIFE_SCHEMA_VERSIONS.has(row.schemaVersion))) {
    return { error: 'unsupported-schema-version' }
  }
  const usageStatus = row.usageStatus
  // 旧版 Life 日志（无 schemaVersion/usageStatus/invocationId）只有字符串 tokenUsage:'not-reported'。
  // 仅这一精确形状映射为已声明的未上报，不把其他缺字段形状猜测为未上报或零。
  const legacyFormat = !own(row, 'usageStatus') && !own(row, 'schemaVersion') && row.tokenUsage === 'not-reported'
  let status
  if (usageStatus === 'reported') status = 'observed-delta'
  else if (usageStatus === 'not-reported') status = 'usage-not-reported'
  else if (usageStatus === 'unavailable-before-finish') status = 'unavailable-before-finish'
  else if (legacyFormat) status = 'usage-not-reported'
  else return { error: 'unknown-usage-status' }
  let usage = null
  let usageInconsistent = false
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
    // DSH provider 口径：inputTokens 为未缓存输入，cacheRead/cacheWrite 与之互斥；totalTokens 应等于四分量之和。
    // 四分量与 total 同时已知却不相等时标记不一致，由聚合与导出显式阻断（绝不静默按总量接受）。
    if (COMPONENT_FIELDS.every(field => isCounter(usage[field])) && isCounter(usage.totalTokens)) {
      const parts = COMPONENT_FIELDS.reduce((sum, field) => sum + usage[field], 0)
      if (!Number.isSafeInteger(parts) || parts !== usage.totalTokens) usageInconsistent = true
    }
  } else if (isPlainObject(row.tokenUsage)) {
    return { error: 'usage-status-inconsistent' }
  }
  const scope = scopeFromRow(row, SOURCE_LIFE)
  const id = typeof row.invocationId === 'string' && UUID_PATTERN.test(row.invocationId) ? row.invocationId.toLowerCase() : null
  const recordKey = id ? `invocationId=${id}` : null
  const eventKey = scope.status === 'valid' && recordKey ? `${scope.key}|${recordKey}` : null
  return {
    sample: {
      source: SOURCE_LIFE,
      kind: KIND_LIFE,
      granularity: GRANULARITY_LIFE,
      status,
      outcome: row.result === 'completed' ? 'completed' : 'failed',
      usage,
      eventKey,
      recordKey,
      dedupScopeStatus: scope.status,
      dedupScopeKey: scope.key,
      legacyFormat,
      usageInconsistent,
    },
  }
}

function parseJsonText(text) {
  try { return { ok: true, value: JSON.parse(text) } } catch (error) {
    return { ok: false, error }
  }
}
// 语义校验诊断不回显任何不可信字段值：只报告固定占位说明与 JS 类型名（typeof/Array/null），
// 不依赖字符串长度或字符集猜测私密性，也不回显字符串/数字原值。
function safeDiagnosticType(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

/** 解析一个文件文本为行记录。仅接受已知版本/结构的 JSON 计量文档或逐行对象的 JSONL；未知格式抛错而非零记录。 */
export function parseDocument(text, { sourceName } = {}) {
  const where = sourceName ? `（${sourceName}）` : ''
  const trimmed = String(text ?? '').replace(/^\uFEFF/, '').trim()
  if (!trimmed) throw Error(`计量文档为空或结构非法${where}：不能解析为零记录`)
  if (trimmed.startsWith('[')) {
    const parsed = parseJsonText(trimmed)
    if (!parsed.ok) throw Error(`计量文档 JSON 数组解析失败${where}：内容不是合法 JSON`)
    if (!Array.isArray(parsed.value)) throw Error(`计量文档 JSON 数组格式无效${where}`)
    return { rows: parsed.value, unparsedLines: 0 }
  }
  if (trimmed.startsWith('{')) {
    const whole = parseJsonText(trimmed)
    if (whole.ok) {
      const parsed = whole.value
      if (!isPlainObject(parsed)) throw Error(`不支持的 JSON 计量文档结构${where}：顶层不是对象`)
      if (own(parsed, 'kind')) {
        if (typeof parsed.kind !== 'string') throw Error(`不支持的计量文档 kind${where}：kind 不是字符串`)
        if (!own(SUPPORTED_JSON_KINDS, parsed.kind)) throw Error(`不支持的计量文档 kind${where}: 未知或不支持的 kind（字段值不回显，类型 ${safeDiagnosticType(parsed.kind)}）`)
        const expectedSchema = SUPPORTED_JSON_KINDS[parsed.kind]
        if (!own(parsed, 'schema') && !own(parsed, 'version')) throw Error(`不支持的计量文档版本${where}: 缺少 schema/version（期望 ${expectedSchema}）`)
        const versionField = own(parsed, 'schema') ? 'schema' : 'version'
        const version = own(parsed, 'schema') ? parsed.schema : parsed.version
        if (version !== expectedSchema) throw Error(`不支持的计量文档版本${where}: kind=${parsed.kind} ${versionField} 不受支持（字段值不回显，类型 ${safeDiagnosticType(version)}；期望 ${expectedSchema}）`)
        if (!Array.isArray(parsed.rows)) throw Error(`计量文档结构非法${where}: kind=${parsed.kind} 缺少 rows 数组`)
        const retainedWindow=parsed.coverageBoundary===RETAINED_BOUNDARY||['local-retained-ledger','local-journal-export'].includes(parsed.evidence)
        return { rows: retainedWindow?parsed.rows.map(row=>isPlainObject(row)?{...row,coverageBoundary:RETAINED_BOUNDARY}:row):parsed.rows, unparsedLines: 0, ...(retainedWindow?{retainedWindow:true}:{}) }
      }
      if (own(parsed, 'schema') || own(parsed, 'version')) {
        const versionField = own(parsed, 'schema') ? 'schema' : 'version'
        const version = own(parsed, 'schema') ? parsed.schema : parsed.version
        if (version !== 1) throw Error(`不支持的计量文档版本${where}: ${versionField} 不受支持（字段值不回显，类型 ${safeDiagnosticType(version)}；期望 1）`)
      }
      if (Array.isArray(parsed.rows)) return { rows: parsed.rows, unparsedLines: 0 }
      if (Array.isArray(parsed.records)) return { rows: parsed.records, unparsedLines: 0 }
      if (Array.isArray(parsed.samples)) return { rows: parsed.samples, unparsedLines: 0 }
      if (typeof parsed.coverage === 'string') return { rows: [parsed], unparsedLines: 0 }
      throw Error(`不支持的 JSON 计量文档${where}：缺少已知 kind/version 或 rows/records/samples 数组`)
    }
  }
  const lines = trimmed.split(/\r?\n/)
  const rows = []
  for (let index = 0; index < lines.length; index++) {
    const item = lines[index].trim()
    if (!item) continue
    const parsed = parseJsonText(item)
    if (!parsed.ok) throw Error(`计量文档 JSONL 第 ${index + 1} 行解析失败${where}：内容不是合法 JSON`)
    if (!isPlainObject(parsed.value)) throw Error(`计量文档 JSONL 第 ${index + 1} 行结构非法${where}：不是对象`)
    rows.push(parsed.value)
  }
  if (!rows.length) throw Error(`计量文档为空或结构非法${where}：不能解析为零记录`)
  return { rows, unparsedLines: 0 }
}

export function validateNonOverlapProof(proof, groups) {
  const errors = []
  if (!isPlainObject(proof)) return { valid: false, errors: ['proof-not-object'] }
  if (proof.kind !== NON_OVERLAP_PROOF_KIND) errors.push('kind-mismatch')
  if (proof.version !== 1) errors.push('version-unsupported')
  if (proof.assertion !== NON_OVERLAP_ASSERTION) errors.push('assertion-missing-or-invalid')
  if (typeof proof.method !== 'string' || !proof.method.trim()) errors.push('method-missing')
  if (typeof proof.evidenceRef !== 'string' || !proof.evidenceRef.trim()) errors.push('evidenceRef-missing')
  const presentSources = [...new Set(groups.map(group => group.source))].sort()
  const presentGranularities = [...new Set(groups.map(group => group.granularity))].sort()
  if (!Array.isArray(proof.sources)) errors.push('sources-missing')
  else {
    const listed = proof.sources.map(String)
    if (listed.length !== presentSources.length || new Set(listed).size !== listed.length || [...listed].sort().join(',') !== presentSources.join(',')) errors.push('sources-mismatch')
  }
  if (!Array.isArray(proof.granularities)) errors.push('granularities-missing')
  else {
    const listed = proof.granularities.map(String)
    if (listed.length !== presentGranularities.length || new Set(listed).size !== listed.length || [...listed].sort().join(',') !== presentGranularities.join(',')) errors.push('granularities-mismatch')
  }
  return { valid: errors.length === 0, errors }
}

const emptyStatusCounts = (value = 0) => Object.fromEntries(CANONICAL_STATUSES.map(status => [status, value]))
const emptyOutcomes = (value = 0) => ({ completed: value, cancelled: value, error: value, failed: value, unknown: value })
const nullTotals = () => Object.fromEntries(COUNTER_FIELDS.map(field => [field, null]))

function usageTotalMismatch(sample) {
  if (!sample?.usage) return false
  if (sample.usageInconsistent === true) return true
  if (!COMPONENT_FIELDS.every(field => isCounter(sample.usage[field])) || !isCounter(sample.usage.totalTokens)) return false
  const parts = COMPONENT_FIELDS.reduce((sum, field) => sum + sample.usage[field], 0)
  return !Number.isSafeInteger(parts) || parts !== sample.usage.totalTokens
}

function summarizeSamples(samples, { deterministic }) {
  const statusCounts = emptyStatusCounts()
  const outcomes = emptyOutcomes()
  for (const sample of samples) {
    statusCounts[sample.status] += 1
    outcomes[sample.outcome] += 1
  }
  const observedSamples = samples.filter(sample => sample.status === 'observed-delta')
  const fieldStats = {}
  const observedTotals = {}
  for (const field of COUNTER_FIELDS) {
    let known = 0, sum = 0, overflow = false
    for (const sample of observedSamples) {
      const value = sample.usage?.[field]
      if (isCounter(value)) { known += 1; sum += value; if (!Number.isSafeInteger(sum)) overflow = true }
    }
    const complete = deterministic && observedSamples.length > 0 && known === observedSamples.length && !overflow
    fieldStats[field] = { knownSamples: known, totalSamples: observedSamples.length, complete }
    observedTotals[field] = complete ? sum : null
  }
  const totalMismatchSamples = observedSamples.filter(usageTotalMismatch).length
  const cacheSample = (field, list) => list.filter(sample => isCounter(sample.usage?.[field])).length
  const cacheReadKnown = cacheSample('cacheReadTokens', observedSamples)
  const cacheWriteKnown = cacheSample('cacheWriteTokens', observedSamples)
  const cacheBothKnown = observedSamples.filter(sample => isCounter(sample.usage?.cacheReadTokens) && isCounter(sample.usage?.cacheWriteTokens)).length
  const unknown = samples.length - observedSamples.length
  return {
    observedSamples,
    statusCounts,
    outcomes,
    failures: outcomes.error + outcomes.failed,
    cancellations: outcomes.cancelled,
    coverage: { observed: observedSamples.length, unknown, rate: samples.length ? observedSamples.length / samples.length : null },
    cache: {
      read: { knownSamples: cacheReadKnown, unknownSamples: observedSamples.length - cacheReadKnown, total: observedTotals.cacheReadTokens },
      write: { knownSamples: cacheWriteKnown, unknownSamples: observedSamples.length - cacheWriteKnown, total: observedTotals.cacheWriteTokens },
      bothKnownSamples: cacheBothKnown,
    },
    observedUsage: {
      basis: 'observed-only-samples-with-receipt',
      samples: observedSamples.length,
      totals: observedTotals,
      totalsCompleteness: fieldStats,
    },
    totalMismatchSamples,
  }
}

function buildTargetTotal(summary, { deterministic, gaps, fieldStats }) {
  const reasons = []
  if(gaps.retainedWindow)reasons.push(RETAINED_BOUNDARY)
  if(gaps.identityMissingRecords>0)reasons.push('record-identity-missing')
  if (!deterministic) reasons.push('dedup-or-conflict-indeterminate')
  if (gaps.invalidRecords > 0) reasons.push('invalid-records-present')
  if (gaps.unparsedLines > 0) reasons.push('unparsed-lines-present')
  if (summary.coverage.observed + summary.coverage.unknown === 0) reasons.push('no-samples')
  if (summary.coverage.unknown > 0) reasons.push('coverage-gaps-unknown')
  if (summary.totalMismatchSamples > 0) reasons.push('total-usage-inconsistent')
  const completeCoverage = reasons.length === 0 && summary.coverage.observed > 0 && summary.coverage.observed === summary.coverage.observed + summary.coverage.unknown
  const value = {}
  for (const field of COUNTER_FIELDS) {
    const fieldComplete = completeCoverage && fieldStats[field].complete
    if (!fieldComplete && summary.coverage.observed > 0 && !fieldComplete) {
      if (!reasons.includes('field-usage-incomplete') && fieldStats[field].knownSamples < fieldStats[field].totalSamples) reasons.push('field-usage-incomplete')
    }
    value[field] = fieldComplete ? summary.observedUsage.totals[field] : null
  }
  const allFieldsKnown = COUNTER_FIELDS.every(field => value[field] !== null)
  return {
    status: completeCoverage && allFieldsKnown ? 'complete-coverage' : 'unknown',
    completeCoverage: completeCoverage && allFieldsKnown,
    value,
    fieldCompleteness: Object.fromEntries(COUNTER_FIELDS.map(field => [field, value[field] !== null])),
    reasons,
    note: '完整目标总消耗仅在所有样本均有完整回执且无缺口/冲突时可得；否则保持未知，不得用已观测样本量代替。',
  }
}

function finalizeGroup(bucket, { sideInvalidRecords, unparsedLines, retainedWindow }) {
  const uniqueMap = new Map()
  const conflictMap = new Map()
  const dedupScopeUnknownReasons = {}
  let duplicateRecords = 0
  let dedupScopeUnknownRecords = 0
  let identityMissingRecords = 0
  for (let index = 0; index < bucket.samples.length; index++) {
    const sample = bucket.samples[index]
    if (sample.dedupScopeStatus !== 'valid') {
      dedupScopeUnknownRecords += 1
      bump(dedupScopeUnknownReasons, sample.dedupScopeStatus)
      continue
    }
    let key = sample.eventKey
    if (!key) {
      identityMissingRecords += 1
      key = `#row:${bucket.source}:${index}`
    }
    const signature = JSON.stringify(valueSummary(sample))
    if (!uniqueMap.has(key)) {
      uniqueMap.set(key, { signature, sample })
      continue
    }
    duplicateRecords += 1
    const existing = uniqueMap.get(key)
    if (existing.signature !== signature) {
      if (!conflictMap.has(key)) {
        conflictMap.set(key, {
          key,
          source: bucket.source,
          kind: bucket.kind,
          granularity: bucket.granularity,
          values: new Map([[existing.signature, valueSummary(existing.sample)]]),
        })
      }
      const conflict = conflictMap.get(key)
      if (!conflict.values.has(signature)) conflict.values.set(signature, valueSummary(sample))
    }
  }
  const conflictKeys = [...conflictMap.keys()]
  const conflicts = [...conflictMap.values()].map(conflict => ({ ...conflict, values: [...conflict.values.values()] }))
  for (const key of conflictKeys) uniqueMap.delete(key)
  const samples = [...uniqueMap.values()].map(entry => entry.sample)
  const qqScopes=bucket.source===SOURCE_QQ?bucket.samples.filter(s=>s.dedupScopeStatus==='valid').map(s=>s.dedupScopeKey.includes('|accountTag=')):[]
  const mixedAccountScope=qqScopes.includes(true)&&qqScopes.includes(false)
  const totalMismatchSamples = samples.filter(usageTotalMismatch).length
  const deterministic = conflictKeys.length === 0 && dedupScopeUnknownRecords === 0 && !mixedAccountScope && identityMissingRecords === 0 && totalMismatchSamples === 0
  const inconclusiveReasons = []
  if (conflictKeys.length > 0) inconclusiveReasons.push('duplicate-conflict')
  if (dedupScopeUnknownRecords > 0) inconclusiveReasons.push('dedup-scope-unknown')
  if (identityMissingRecords > 0) inconclusiveReasons.push('record-identity-missing')
  if (totalMismatchSamples > 0) inconclusiveReasons.push('usage-total-inconsistent')
  if(mixedAccountScope)inconclusiveReasons.push('mixed-tagged-and-legacy-qq-scope')
  const summary = summarizeSamples(samples, { deterministic })
  const targetTotal = buildTargetTotal(summary, {
    deterministic,
    gaps: { invalidRecords: sideInvalidRecords, unparsedLines, retainedWindow, identityMissingRecords },
    fieldStats: summary.observedUsage.totalsCompleteness,
  })
  const groupInvalidRecords = bucket.invalidRecords
  return {
    groupKey: `${bucket.source}::${bucket.kind}::${bucket.granularity}`,
    source: bucket.source,
    kind: bucket.kind,
    granularity: bucket.granularity,
    dedupScope: bucket.source === SOURCE_QQ ? 'source+generation' : 'source+accountTag',
    inputRecords: bucket.inputRecords,
    invalidRecords: groupInvalidRecords,
    invalidReasons: so(bucket.invalidReasons),
    duplicateRecords,
    duplicateConflicts: conflictKeys.length,
    conflictKeys,
    conflicts,
    dedupScopeUnknownRecords,
    dedupScopeUnknownReasons: so(dedupScopeUnknownReasons),
    identityMissingRecords,
    legacyFormatRecords: samples.filter(sample => sample.legacyFormat === true).length,
    deterministic,
    conclusive: deterministic,
    inconclusiveReasons,
    uniqueSamples: samples.length,
    ...summary,
    targetTotal,
    cost: { ...COST_NOTE },
  }
}

const makeBucket = (source, kind, granularity) => ({
  source, kind, granularity,
  inputRecords: 0, invalidRecords: 0, invalidReasons: {}, samples: [],
})

/** 按来源分组的聚合结果；不同来源/粒度永不直接相加。仅当提供并通过校验的不重叠证明时生成 combined.metrics。 */
export function aggregateRows(rows, { unparsedLines = 0, nonOverlapProof, retainedWindow = false } = {}) {
  const invalidReasons = {}
  const buckets = new Map()
  let inputRecords = 0
  let invalidRecords = 0
  const bucketFor = (source, kind, granularity) => {
    if (!buckets.has(source)) buckets.set(source, makeBucket(source, kind, granularity))
    return buckets.get(source)
  }
  for (const row of rows ?? []) {
    inputRecords += 1
    if (!isPlainObject(row)) { invalidRecords += 1; bump(invalidReasons, 'not-object'); continue }
    if(row.coverageBoundary===RETAINED_BOUNDARY)retainedWindow=true
    if (row.coverage === COVERAGE_QQ) {
      const bucket = bucketFor(SOURCE_QQ, KIND_QQ, GRANULARITY_QQ)
      bucket.inputRecords += 1
      const adapted = adaptQqRow(row)
      if (adapted.error) { invalidRecords += 1; bucket.invalidRecords += 1; bump(invalidReasons, adapted.error); bump(bucket.invalidReasons, adapted.error); continue }
      bucket.samples.push(adapted.sample)
    } else if (row.coverage === COVERAGE_LIFE) {
      const bucket = bucketFor(SOURCE_LIFE, KIND_LIFE, GRANULARITY_LIFE)
      bucket.inputRecords += 1
      const adapted = adaptLifeRow(row)
      if (adapted.error) { invalidRecords += 1; bucket.invalidRecords += 1; bump(invalidReasons, adapted.error); bump(bucket.invalidReasons, adapted.error); continue }
      bucket.samples.push(adapted.sample)
    } else {
      invalidRecords += 1
      bump(invalidReasons, 'unsupported-coverage')
    }
  }
  const groups = {}
  for (const bucket of buckets.values()) {
    groups[bucket.source] = finalizeGroup(bucket, { sideInvalidRecords: invalidRecords, unparsedLines, retainedWindow })
  }
  const groupList = Object.values(groups)
  let combined
  if (groupList.length <= 1) {
    combined = { allowed: false, status: '不适用（单一来源，按来源分组输出）', reason: '仅含单一来源；不跨来源合计，按分组指标查看', metrics: null }
  } else if (!nonOverlapProof) {
    combined = { allowed: false, status: CROSS_SOURCE_UNPROVEN, reason: '缺少显式不重叠证明；不同来源/粒度不得直接相加', metrics: null }
  } else {
    const validation = validateNonOverlapProof(nonOverlapProof, groupList)
    if (!validation.valid) {
      combined = { allowed: false, status: CROSS_SOURCE_UNPROVEN, reason: '不重叠证明校验失败：' + validation.errors.join(','), proofErrors: validation.errors, metrics: null }
    } else {
      combined = {
        allowed: true,
        status: '已提供并验证不重叠证明（声明性证据，非运行时自动证明）',
        proof: {
          kind: nonOverlapProof.kind,
          version: nonOverlapProof.version,
          assertion: nonOverlapProof.assertion,
          method: nonOverlapProof.method,
          evidenceRef: nonOverlapProof.evidenceRef,
          sources: [...nonOverlapProof.sources],
          granularities: [...nonOverlapProof.granularities],
        },
        metrics: mergeGroupMetrics(groupList, nonOverlapProof),
      }
    }
  }
  return {
    inputRecords,
    unparsedLines,
    invalidRecords,
    invalidReasons: so(invalidReasons),
    sources: groupList.map(group => group.source),
    groups,
    combined,
  }
}

function mergeGroupMetrics(groups, proof) {
  const statusCounts = emptyStatusCounts(0)
  const outcomes = emptyOutcomes(0)
  const conflicts = []
  const conflictKeys = []
  const fieldStats = {}
  const observedTotals = {}
  let uniqueSamples = 0, observed = 0, unknown = 0, failures = 0, cancellations = 0
  let inputRecords = 0, invalidRecords = 0, duplicateRecords = 0, duplicateConflicts = 0, dedupScopeUnknownRecords = 0, totalMismatchSamples = 0
  let cacheRead = 0, cacheWrite = 0, cacheBoth = 0
  for (const group of groups) {
    uniqueSamples += group.uniqueSamples
    observed += group.coverage.observed
    unknown += group.coverage.unknown
    failures += group.failures
    cancellations += group.cancellations
    inputRecords += group.inputRecords
    invalidRecords += group.invalidRecords
    duplicateRecords += group.duplicateRecords
    duplicateConflicts += group.duplicateConflicts
    dedupScopeUnknownRecords += group.dedupScopeUnknownRecords
    totalMismatchSamples += group.totalMismatchSamples
    cacheRead += group.cache.read.knownSamples
    cacheWrite += group.cache.write.knownSamples
    cacheBoth += group.cache.bothKnownSamples
    for (const status of CANONICAL_STATUSES) statusCounts[status] += group.statusCounts[status]
    for (const key of Object.keys(outcomes)) outcomes[key] += group.outcomes[key]
    conflicts.push(...group.conflicts)
    conflictKeys.push(...group.conflictKeys)
  }
  let deterministic = groups.every(group => group.deterministic)
  for (const field of COUNTER_FIELDS) {
    let known = 0, sum = 0, complete = deterministic
    for (const group of groups) {
      const stats = group.observedUsage.totalsCompleteness[field]
      known += stats.knownSamples
      const total = group.observedUsage.totals[field]
      if (!stats.complete || total === null) complete = false
      else sum += total
      if (!Number.isSafeInteger(sum)) complete = false
    }
    fieldStats[field] = { knownSamples: known, totalSamples: observed, complete }
    observedTotals[field] = complete ? sum : null
  }
  const coverageRate = observed + unknown > 0 ? observed / (observed + unknown) : null
  const targetKnown = groups.every(group => group.targetTotal.completeCoverage)
  const targetValue = {}
  for (const field of COUNTER_FIELDS) {
    targetValue[field] = targetKnown ? groups.reduce((sum, group) => sum + group.targetTotal.value[field], 0) : null
  }
  const targetTotal = {
    status: targetKnown ? 'complete-coverage' : 'unknown',
    completeCoverage: targetKnown,
    value: targetValue,
    fieldCompleteness: Object.fromEntries(COUNTER_FIELDS.map(field => [field, targetValue[field] !== null])),
    reasons: targetKnown ? [] : ['merged-target-incomplete'],
    note: '仅在显式不重叠证明通过且各来源均有完整覆盖证据时，才可得跨来源完整目标总消耗。',
  }
  return {
    groupKey: 'combined::declared-non-overlapping',
    source: 'combined',
    kind: 'cross-source-merged',
    granularity: 'declared-non-overlapping',
    proof,
    inputRecords,
    invalidRecords,
    duplicateRecords,
    duplicateConflicts,
    conflictKeys,
    conflicts,
    dedupScopeUnknownRecords,
    deterministic,
    conclusive: deterministic,
    inconclusiveReasons: deterministic ? [] : ['dedup-or-conflict-indeterminate'],
    uniqueSamples,
    coverage: { observed, unknown, rate: coverageRate },
    statusCounts,
    outcomes,
    failures,
    cancellations,
    cache: {
      read: { knownSamples: cacheRead, unknownSamples: observed - cacheRead, total: observedTotals.cacheReadTokens },
      write: { knownSamples: cacheWrite, unknownSamples: observed - cacheWrite, total: observedTotals.cacheWriteTokens },
      bothKnownSamples: cacheBoth,
    },
    observedUsage: { basis: 'observed-only-samples-with-receipt', samples: observed, totals: observedTotals, totalsCompleteness: fieldStats },
    targetTotal,
    totalMismatchSamples,
    cost: { ...COST_NOTE },
  }
}

const deltaNum = (a, b) => (typeof a === 'number' && Number.isFinite(a) && typeof b === 'number' && Number.isFinite(b) ? b - a : null)
const round6 = value => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : null)

/** 计算同一来源分组的左右差值（右 - 左）。任一侧未知（null）或存在冲突/作用域未知时保持未知。 */
export function diffMetrics(left, right) {
  const deterministic = left.deterministic && right.deterministic
  const statusDelta = {}
  for (const status of CANONICAL_STATUSES) statusDelta[status] = deltaNum(left.statusCounts[status], right.statusCounts[status])
  const totalDelta = {}
  for (const field of COUNTER_FIELDS) {
    totalDelta[field] = deterministic ? deltaNum(left.observedUsage.totals[field], right.observedUsage.totals[field]) : null
  }
  const targetBothComplete = left.targetTotal.completeCoverage && right.targetTotal.completeCoverage
  const targetDelta = {}
  for (const field of COUNTER_FIELDS) {
    targetDelta[field] = targetBothComplete && deterministic ? deltaNum(left.targetTotal.value[field], right.targetTotal.value[field]) : null
  }
  const reasons = [...new Set([...(left.inconclusiveReasons ?? []), ...(right.inconclusiveReasons ?? [])])]
  return {
    status: deterministic ? 'comparable' : 'inconclusive',
    deterministic,
    inconclusiveReasons: reasons,
    inputRecords: deltaNum(left.inputRecords, right.inputRecords),
    invalidRecords: deltaNum(left.invalidRecords, right.invalidRecords),
    duplicateRecords: deltaNum(left.duplicateRecords, right.duplicateRecords),
    duplicateConflicts: deltaNum(left.duplicateConflicts, right.duplicateConflicts),
    dedupScopeUnknownRecords: deltaNum(left.dedupScopeUnknownRecords, right.dedupScopeUnknownRecords),
    uniqueSamples: deltaNum(left.uniqueSamples, right.uniqueSamples),
    observed: deltaNum(left.coverage.observed, right.coverage.observed),
    unknown: deltaNum(left.coverage.unknown, right.coverage.unknown),
    coverageRate: round6(deltaNum(left.coverage.rate, right.coverage.rate)),
    statuses: statusDelta,
    failures: deltaNum(left.failures, right.failures),
    cancellations: deltaNum(left.cancellations, right.cancellations),
    cacheReadKnownSamples: deltaNum(left.cache.read.knownSamples, right.cache.read.knownSamples),
    cacheWriteKnownSamples: deltaNum(left.cache.write.knownSamples, right.cache.write.knownSamples),
    observedUsage: {
      basis: 'observed-only-samples-with-receipt',
      totals: totalDelta,
    },
    targetTotal: {
      status: targetBothComplete && deterministic ? 'complete-coverage' : 'unknown',
      completeCoverage: targetBothComplete && deterministic,
      value: targetDelta,
      note: '未完整覆盖或存在冲突时不得宣称完整总消耗或节省。',
    },
    savings: {
      value: null,
      status: targetBothComplete && deterministic ? 'unknown-no-billing-evidence' : 'unknown-insufficient-coverage',
      note: '无真实供应商账单/价格证据，不估算也不宣称节省金额或完整节省量。',
    },
    totalMismatchSamples: deltaNum(left.totalMismatchSamples, right.totalMismatchSamples),
    cost: null,
  }
}

function emptyDiff(meta, leftPresent, rightPresent) {
  return {
    source: meta.source,
    kind: meta.kind,
    granularity: meta.granularity,
    status: 'unmatched',
    deterministic: false,
    leftPresent,
    rightPresent,
    inconclusiveReasons: ['source-missing-on-one-side'],
    inputRecords: null,
    invalidRecords: null,
    duplicateRecords: null,
    duplicateConflicts: null,
    dedupScopeUnknownRecords: null,
    uniqueSamples: null,
    observed: null,
    unknown: null,
    coverageRate: null,
    statuses: emptyStatusCounts(null),
    failures: null,
    cancellations: null,
    cacheReadKnownSamples: null,
    cacheWriteKnownSamples: null,
    observedUsage: { basis: 'observed-only-samples-with-receipt', totals: nullTotals() },
    targetTotal: { status: 'unknown', completeCoverage: false, value: nullTotals(), note: '一侧缺少该来源分组，无法比较。' },
    savings: { value: null, status: 'unknown-insufficient-coverage', note: '缺少同来源对照，不宣称节省。' },
    totalMismatchSamples: null,
    cost: null,
  }
}

export function compareMeasurements(leftDoc, rightDoc, { labelLeft = 'left', labelRight = 'right', leftProof, rightProof } = {}) {
  const left = aggregateRows(leftDoc.rows ?? [], { unparsedLines: leftDoc.unparsedLines ?? 0, nonOverlapProof: leftProof, retainedWindow:leftDoc.retainedWindow===true||leftDoc.coverageBoundary===RETAINED_BOUNDARY||['local-retained-ledger','local-journal-export'].includes(leftDoc.evidence) })
  const right = aggregateRows(rightDoc.rows ?? [], { unparsedLines: rightDoc.unparsedLines ?? 0, nonOverlapProof: rightProof, retainedWindow:rightDoc.retainedWindow===true||rightDoc.coverageBoundary===RETAINED_BOUNDARY||['local-retained-ledger','local-journal-export'].includes(rightDoc.evidence) })
  const sourceOrder = [...new Set([...left.sources, ...right.sources])]
  const diffGroups = {}
  for (const source of sourceOrder) {
    const L = left.groups[source]
    const R = right.groups[source]
    if (L && R) {
      const meta = { source, kind: L.kind, granularity: L.granularity }
      if (L.kind !== R.kind || L.granularity !== R.granularity) {
        diffGroups[source] = { ...emptyDiff(meta, true, true), status: 'granularity-mismatch', inconclusiveReasons: ['kind-or-granularity-mismatch'] }
      } else {
        diffGroups[source] = { ...meta, ...diffMetrics(L, R) }
      }
    } else {
      const meta = L ?? R
      diffGroups[source] = emptyDiff(meta, Boolean(L), Boolean(R))
    }
  }
  const multiSource = left.sources.length > 1 || right.sources.length > 1
  const sameSourceSet = left.sources.slice().sort().join(',') === right.sources.slice().sort().join(',')
  let crossSource
  if (!multiSource) {
    crossSource = { allowed: false, status: '不适用（单一来源，按来源分组对照）', reason: '左右均为单一来源；不跨来源合并，按分组 diff 查看', diff: null }
  } else if (left.combined.allowed && right.combined.allowed && sameSourceSet) {
    crossSource = {
      allowed: true,
      status: '已提供并验证不重叠证明，允许跨来源合并对照（声明性证据）',
      leftProof: left.combined.proof,
      rightProof: right.combined.proof,
      diff: diffMetrics(left.combined.metrics, right.combined.metrics),
    }
  } else {
    const reasons = []
    if (!left.combined.allowed) reasons.push('左侧：' + left.combined.reason)
    if (!right.combined.allowed) reasons.push('右侧：' + right.combined.reason)
    if (!sameSourceSet) reasons.push('左右来源集合不一致')
    crossSource = { allowed: false, status: CROSS_SOURCE_UNPROVEN, reason: reasons.join('；'), diff: null }
  }
  return {
    version: 2,
    kind: 't02-metering-compare',
    evidence: 'controlled-offline-aggregate-only',
    simulated: true,
    note: '仅为脱敏计量聚合对照；按 source+kind+granularity 分组，不同来源/粒度不得直接相加；已观测样本用量不等同完整目标总消耗；费用未知且不估算；不代表真实 Host、真实账单或真实供应商用量。',
    grouping: {
      by: ['source', 'kind', 'granularity'],
      sources: { [SOURCE_QQ]: { kind: KIND_QQ, granularity: GRANULARITY_QQ }, [SOURCE_LIFE]: { kind: KIND_LIFE, granularity: GRANULARITY_LIFE } },
      crossSourceRule: CROSS_SOURCE_UNPROVEN,
    },
    cost: { ...COST_NOTE },
    left: { label: labelLeft, ...left },
    right: { label: labelRight, ...right },
    diff: {
      comparable: sourceOrder.every(source => diffGroups[source].status === 'comparable'),
      sourceOrder,
      groups: diffGroups,
      crossSource,
    },
  }
}

const showNumber = value => (typeof value === 'number' && Number.isFinite(value) ? String(value) : '未知')
const showDelta = value => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '未知'
  return value > 0 ? `+${value}` : String(value)
}
const showRate = value => (typeof value === 'number' && Number.isFinite(value) ? value.toFixed(3) : '未知')
const showRateDelta = value => (typeof value === 'number' && Number.isFinite(value) ? (value > 0 ? '+' : '') + value.toFixed(3) : '未知')

/** 渲染为按来源分组的对照表。只含聚合量，不含原始行。 */
export function formatTable(report) {
  const lines = []
  lines.push('T02 计量对照表（按来源/kind/粒度分组；脱敏聚合；离线固定夹具；受控模拟，非真实 Host/账单）')
  lines.push('不同来源/粒度不得直接相加；已观测样本用量仅覆盖有回执样本；完整目标总消耗在未完整覆盖时未知；费用未知不估算。')
  lines.push('差异 = 右 - 左；任一侧未知显示“未知”；冲突/缺失代际不进入确定对比结论。')
  lines.push('')

  for (const source of report.diff.sourceOrder) {
    const D = report.diff.groups[source]
    const L = report.left.groups[source] ?? null
    const R = report.right.groups[source] ?? null
    const meta = L ?? R
    lines.push(`── 来源：${meta.source} ｜ kind：${meta.kind} ｜ 粒度：${meta.granularity} ──`)
    const rows = []
    const add = (label, l, r, d) => rows.push([label, l, r, d])
    const lObs = L?.coverage.observed, rObs = R?.coverage.observed
    const lUnknown = L?.coverage.unknown, rUnknown = R?.coverage.unknown
    const lRate = L?.coverage.rate, rRate = R?.coverage.rate
    add('覆盖率(已观测/唯一)', showRate(lRate), showRate(rRate), showRateDelta(D.coverageRate))
    add(' — 已观测样本 usage（仅含回执样本）', showNumber(lObs), showNumber(rObs), showDelta(D.observed))
    add(' — 未知合计（覆盖缺口/缺失，非 0）', showNumber(lUnknown), showNumber(rUnknown), showDelta(D.unknown))
    add('覆盖缺口：未上报 usage', showNumber(L?.statusCounts['usage-not-reported']), showNumber(R?.statusCounts['usage-not-reported']), showDelta(D.statuses['usage-not-reported']))
    add('重置：投影不可用/回退', showNumber(L?.statusCounts['projection-unavailable-or-reset']), showNumber(R?.statusCounts['projection-unavailable-or-reset']), showDelta(D.statuses['projection-unavailable-or-reset']))
    add('缺口：投影不完整(零增量)', showNumber(L?.statusCounts['projection-incomplete']), showNumber(R?.statusCounts['projection-incomplete']), showDelta(D.statuses['projection-incomplete']))
    add('缺口：时序/轮次不明', showNumber(L?.statusCounts['ambiguous-event']), showNumber(R?.statusCounts['ambiguous-event']), showDelta(D.statuses['ambiguous-event']))
    add('缺口：作用域改变', showNumber(L?.statusCounts['scope-changed']), showNumber(R?.statusCounts['scope-changed']), showDelta(D.statuses['scope-changed']))
    add('缺口：中断(换轮/移除/停止)', showNumber(L?.statusCounts['interrupted']), showNumber(R?.statusCounts['interrupted']), showDelta(D.statuses['interrupted']))
    add('缺口：结束前不可用(失败且无 usage)', showNumber(L?.statusCounts['unavailable-before-finish']), showNumber(R?.statusCounts['unavailable-before-finish']), showDelta(D.statuses['unavailable-before-finish']))
    add('失败(error/failed, 唯一)', showNumber(L?.failures), showNumber(R?.failures), showDelta(D.failures))
    add('取消(cancelled, 唯一)', showNumber(L?.cancellations), showNumber(R?.cancellations), showDelta(D.cancellations))
    add('重试重复记录(已去重, 不计入)', showNumber(L?.duplicateRecords), showNumber(R?.duplicateRecords), showDelta(D.duplicateRecords))
    add('冲突键(同来源同代际同键不同值，不计入)', showNumber(L?.duplicateConflicts), showNumber(R?.duplicateConflicts), showDelta(D.duplicateConflicts))
    add('去重作用域未知(缺失/无效代际或 scope)', showNumber(L?.dedupScopeUnknownRecords), showNumber(R?.dedupScopeUnknownRecords), showDelta(D.dedupScopeUnknownRecords))
    add('缓存读：已知样本数(已观测内)', showNumber(L?.cache.read.knownSamples), showNumber(R?.cache.read.knownSamples), showDelta(D.cacheReadKnownSamples))
    add('缓存写：已知样本数(已观测内)', showNumber(L?.cache.write.knownSamples), showNumber(R?.cache.write.knownSamples), showDelta(D.cacheWriteKnownSamples))
    add('已观测样本 uncachedInputTokens(仅含回执样本)', showNumber(L?.observedUsage.totals.uncachedInputTokens), showNumber(R?.observedUsage.totals.uncachedInputTokens), showDelta(D.observedUsage.totals.uncachedInputTokens))
    add('已观测样本 outputTokens(仅含回执样本)', showNumber(L?.observedUsage.totals.outputTokens), showNumber(R?.observedUsage.totals.outputTokens), showDelta(D.observedUsage.totals.outputTokens))
    add('已观测样本 cacheReadTokens(仅含回执样本)', showNumber(L?.observedUsage.totals.cacheReadTokens), showNumber(R?.observedUsage.totals.cacheReadTokens), showDelta(D.observedUsage.totals.cacheReadTokens))
    add('已观测样本 cacheWriteTokens(仅含回执样本)', showNumber(L?.observedUsage.totals.cacheWriteTokens), showNumber(R?.observedUsage.totals.cacheWriteTokens), showDelta(D.observedUsage.totals.cacheWriteTokens))
    add('已观测样本 totalTokens(仅含回执样本)', showNumber(L?.observedUsage.totals.totalTokens), showNumber(R?.observedUsage.totals.totalTokens), showDelta(D.observedUsage.totals.totalTokens))
    add('完整目标总消耗 totalTokens(未完整覆盖则未知)', showNumber(L?.targetTotal.value.totalTokens), showNumber(R?.targetTotal.value.totalTokens), showDelta(D.targetTotal.value.totalTokens))
    add('目标总消耗覆盖状态', L?.targetTotal.status ?? '未知', R?.targetTotal.status ?? '未知', D.targetTotal.status === 'complete-coverage' ? '完整覆盖' : '未知')
    add('节省/净变化(不估算，无账单证据)', '未知', '未知', D.savings.status === 'unknown-no-billing-evidence' ? '未知(无账单证据)' : '未知(覆盖不足)')
    add('totalTokens 与分量和不一致样本', showNumber(L?.totalMismatchSamples), showNumber(R?.totalMismatchSamples), showDelta(D.totalMismatchSamples))
    add('费用(不估算)', '未知', '未知', '不适用')
    add('输入记录 / 无效 / 去重作用域未知', L ? `${L.inputRecords}/${L.invalidRecords}/${L.dedupScopeUnknownRecords}` : '未知', R ? `${R.inputRecords}/${R.invalidRecords}/${R.dedupScopeUnknownRecords}` : '未知',
      D.status === 'unmatched' ? '未知' : showDelta(D.inputRecords) + ' / ' + showDelta(D.invalidRecords) + ' / ' + showDelta(D.dedupScopeUnknownRecords))
    add('唯一确定有效样本', showNumber(L?.uniqueSamples), showNumber(R?.uniqueSamples), showDelta(D.uniqueSamples))
    add('确定性(无冲突/作用域未知)', L ? (L.deterministic ? '是' : '否') : '未知', R ? (R.deterministic ? '是' : '否') : '未知', D.deterministic ? '是' : '否')

    const headers = ['场景/指标', `左：${report.left.label}`, `右：${report.right.label}`, '差异(右-左)']
    const all = [headers, ...rows]
    const widths = headers.map((_, column) => Math.max(...all.map(row => displayWidth(row[column]))))
    for (const row of all) {
      lines.push(row.map((cell, column) => padCell(cell, widths[column])).join(' | '))
      if (row === rows[0] || row === rows[1]) lines.push(widths.map(width => '-'.repeat(width)).join('-+-'))
    }
    const conflicts = [...(L?.conflicts ?? []), ...(R?.conflicts ?? [])]
    if (conflicts.length) {
      lines.push('冲突键与值（不作为确定值，不计入确定总数/对比结论）：')
      for (const conflict of conflicts) {
        lines.push(`  - ${conflict.key} => ${JSON.stringify(conflict.values)}`)
      }
    }
    lines.push('')
  }

  const cross = report.diff.crossSource
  const leftCombined = report.left.combined
  const rightCombined = report.right.combined
  lines.push('跨来源合计（QQ 前台 / Life 日志；不同粒度/来源禁止直接相加）')
  lines.push(`  左：${leftCombined.status} ｜ 右：${rightCombined.status} ｜ 合并对照：${cross.status}`)
  if (leftCombined.allowed && leftCombined.metrics) {
    lines.push(`  左侧已证明合并已观测样本 totalTokens：${showNumber(leftCombined.metrics.observedUsage.totals.totalTokens)}（仅声明性不重叠证明下允许）`)
  }
  if (rightCombined.allowed && rightCombined.metrics) {
    lines.push(`  右侧已证明合并已观测样本 totalTokens：${showNumber(rightCombined.metrics.observedUsage.totals.totalTokens)}（仅声明性不重叠证明下允许）`)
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
  const extension = path.extname(file).toLowerCase()
  if (!SUPPORTED_FILE_EXTENSIONS.has(extension)) {
    throw Error(`不支持的计量文件类型: ${extension || '(无扩展名)'}；仅支持 .json/.jsonl/.ndjson（不将未知文档解析为零记录）`)
  }
  const text = fs.readFileSync(file, 'utf8')
  return parseDocument(text, { sourceName: path.basename(file) })
}

function readProofFile(file) {
  let parsed
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    throw Error(`不重叠证明文件解析失败（${path.basename(file)}）：内容不是合法 JSON`)
  }
  return parsed
}

export function main(argv = process.argv.slice(2)) {
  const positional = []
  let format = 'table'
  let labelLeft
  let labelRight
  let leftProofFile
  let rightProofFile
  let optionValueMissing = null
  const takeValue = (index, options) => {
    const value = argv[index]
    if (value === undefined || value.startsWith('--')) {
      optionValueMissing = options.join(' ')
      return undefined
    }
    return value
  }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      console.log('用法: node scripts/t02-metering-compare.mjs <left> <right> [--format table|json] [--label-left 名称] [--label-right 名称] [--left-proof 证明.json] [--right-proof 证明.json]')
      return 0
    }
    if (arg === '--format') { format = takeValue(++i, ['--format']); continue }
    if (arg === '--label-left') { labelLeft = takeValue(++i, ['--label-left']); continue }
    if (arg === '--label-right') { labelRight = takeValue(++i, ['--label-right']); continue }
    if (arg === '--left-proof') { leftProofFile = takeValue(++i, ['--left-proof']); continue }
    if (arg === '--right-proof') { rightProofFile = takeValue(++i, ['--right-proof']); continue }
    if (arg.startsWith('--')) { console.error('未知参数: ' + arg); return 2 }
    positional.push(arg)
  }
  if (positional.length !== 2 || !['table', 'json'].includes(format) || optionValueMissing) {
    if (optionValueMissing) console.error('参数缺少值: ' + optionValueMissing)
    console.error('用法: node scripts/t02-metering-compare.mjs <left> <right> [--format table|json] [--label-left 名称] [--label-right 名称] [--left-proof 证明.json] [--right-proof 证明.json]')
    return 2
  }
  try {
    const [leftFile, rightFile] = positional
    const leftDoc = readSource(leftFile)
    const rightDoc = readSource(rightFile)
    const leftProof = leftProofFile ? readProofFile(leftProofFile) : undefined
    const rightProof = rightProofFile ? readProofFile(rightProofFile) : undefined
    const report = compareMeasurements(leftDoc, rightDoc, {
      labelLeft: labelLeft ?? path.basename(leftFile),
      labelRight: labelRight ?? path.basename(rightFile),
      leftProof,
      rightProof,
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

