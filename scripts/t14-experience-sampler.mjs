#!/usr/bin/env node
// T14 固定体验与性能采样/对照工具（离线，纯 Node 内置模块，不联网、不调用模型、不估算费用）。
// 输入为脱敏的逐请求采样文档（t14-experience-samples）；输出按用途（聊天/生活/记忆/任务）的
// 计时、质量、重复上下文、重复规划、无效重试、空转与已观测用量统计；缺失保持未知。
// 费用无真实账单证据时恒为未知；任何输入均不含聊天正文、提示词或任务机密。
//
// 用法：
//   node scripts/t14-experience-sampler.mjs <samples.json> [--format table|json] [--label 名称]
//   node scripts/t14-experience-sampler.mjs <left.json> --compare <right.json>
//        [--format table|json] [--label-left 名称] [--label-right 名称] [--judgments <judgments.json>]
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const SAMPLE_DOC_KIND = 't14-experience-samples'
export const SAMPLE_ROW_KIND = 't14-request-sample'
export const JUDGMENT_DOC_KIND = 't14-experience-judgments'
export const SAMPLE_SCHEMA = 1
export const PURPOSES = Object.freeze(['chat', 'life', 'memory', 'task'])
export const EVIDENCE_LEVELS = Object.freeze(['controlled-simulation', 'controlled-host', 'real-windows-tool', 'real-channel', 'real-model', 'production'])
export const QUALITIES = Object.freeze(['verified-pass', 'partial', 'fail', 'cancelled', 'unknown'])
export const CALL_KINDS = Object.freeze(['planning', 'response', 'tool-followup', 'background', 'memory', 'task-step'])
export const COUNTER_FIELDS = Object.freeze(['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'totalTokens'])
export const EXPERIENCE_DIMENSIONS = Object.freeze(['continuity', 'subjectivity', 'tact', 'identity', 'task-presence'])
const SAFE = /^[A-Za-z0-9._-]{1,64}$/
const COST_NOTE = Object.freeze({ value: null, status: 'unknown-not-estimated', note: '没有真实供应商账单与有效价目，不输出或估算金额' })
const SAVINGS_NOTE = Object.freeze({ value: null, status: 'unknown-no-billing-evidence', note: '无真实账单证据且需同等质量与模型档位，不宣称节省' })

const isCounter = n => Number.isSafeInteger(n) && n >= 0
const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k)
const bump = (map, key) => { map[key] = (map[key] ?? 0) + 1 }
const sortObj = map => Object.fromEntries(Object.entries(map).sort(([a], [b]) => a.localeCompare(b)))

function usageFromCall(call, index) {
  if (call.usageStatus === 'not-reported') {
    if (isPlainObject(call.usage)) throw Error(`call[${index}] usage-not-reported 不应携带 usage 对象`)
    return null
  }
  if (call.usageStatus !== 'reported') throw Error(`call[${index}] usageStatus 非法`)
  if (!isPlainObject(call.usage)) throw Error(`call[${index}] 缺少 usage 对象`)
  const usage = {}
  let known = 0
  for (const field of COUNTER_FIELDS) {
    const value = call.usage[field]
    if (value === null || value === undefined) usage[field] = null
    else if (isCounter(value)) { usage[field] = value; known += 1 }
    else throw Error(`call[${index}] usage.${field} 非法`)
  }
  if (!known) throw Error(`call[${index}] reported usage 至少需要一个合法计数`)
  return usage
}

/** 校验单个脱敏请求采样；不接受正文/金额字段。 */
export function validateSample(row, index = 0) {
  if (!isPlainObject(row)) throw Error(`sample[${index}] 不是对象`)
  if (row.kind !== SAMPLE_ROW_KIND || row.schema !== SAMPLE_SCHEMA) throw Error(`sample[${index}] kind/schema 不支持`)
  for (const forbidden of ['text', 'prompt', 'reply', 'content', 'messages', 'cost', 'billing']) {
    if (own(row, forbidden)) throw Error(`sample[${index}] 含禁止字段: ${forbidden}`)
  }
  if (typeof row.sampleId !== 'string' || !SAFE.test(row.sampleId)) throw Error(`sample[${index}] sampleId 非法`)
  if (!PURPOSES.includes(row.purpose)) throw Error(`sample[${index}] purpose 非法`)
  if (typeof row.scenario !== 'string' || !SAFE.test(row.scenario)) throw Error(`sample[${index}] scenario 非法`)
  if (!EVIDENCE_LEVELS.includes(row.evidence)) throw Error(`sample[${index}] evidence 非法`)
  if (!isCounter(row.receivedAt)) throw Error(`sample[${index}] receivedAt 非法`)
  if (!isCounter(row.clarificationMs)) throw Error(`sample[${index}] clarificationMs 非法`)
  for (const field of ['taskCompletedAt', 'deliveredAt']) {
    if (row[field] !== null && row[field] !== undefined && !isCounter(row[field])) throw Error(`sample[${index}] ${field} 非法`)
  }
  const completedAt = row.taskCompletedAt ?? null
  const deliveredAt = row.deliveredAt ?? null
  if (completedAt !== null && completedAt < row.receivedAt) throw Error(`sample[${index}] taskCompletedAt 早于 receivedAt`)
  if (deliveredAt !== null && completedAt !== null && deliveredAt < completedAt) throw Error(`sample[${index}] deliveredAt 早于 taskCompletedAt`)
  if (!QUALITIES.includes(row.quality)) throw Error(`sample[${index}] quality 非法`)
  if (!isPlainObject(row.model) || typeof row.model.tier !== 'string' || !SAFE.test(row.model.tier)) throw Error(`sample[${index}] model.tier 非法`)
  if (row.model.reasoningEffort !== null && row.model.reasoningEffort !== undefined &&
      (typeof row.model.reasoningEffort !== 'string' || !SAFE.test(row.model.reasoningEffort))) throw Error(`sample[${index}] model.reasoningEffort 非法`)
  if (!Array.isArray(row.calls)) throw Error(`sample[${index}] calls 必须是数组`)
  const calls = row.calls.map((call, callIndex) => {
    if (!isPlainObject(call)) throw Error(`sample[${index}].call[${callIndex}] 不是对象`)
    if (!isCounter(call.at) || call.at < row.receivedAt) throw Error(`sample[${index}].call[${callIndex}] at 非法`)
    if (!CALL_KINDS.includes(call.kind)) throw Error(`sample[${index}].call[${callIndex}] kind 非法`)
    for (const flag of ['effectiveAction', 'stateChanged', 'retry', 'retryWithNewInfo']) {
      if (typeof call[flag] !== 'boolean') throw Error(`sample[${index}].call[${callIndex}] ${flag} 必须是布尔值`)
    }
    for (const key of ['contextFingerprint', 'planHash']) {
      if (call[key] !== null && call[key] !== undefined && (typeof call[key] !== 'string' || !SAFE.test(call[key]))) {
        throw Error(`sample[${index}].call[${callIndex}] ${key} 非法`)
      }
    }
    if (call.repeatedContextTokens !== null && call.repeatedContextTokens !== undefined && !isCounter(call.repeatedContextTokens)) {
      throw Error(`sample[${index}].call[${callIndex}] repeatedContextTokens 非法`)
    }
    return {
      at: call.at,
      kind: call.kind,
      effectiveAction: call.effectiveAction,
      stateChanged: call.stateChanged,
      retry: call.retry,
      retryWithNewInfo: call.retryWithNewInfo,
      contextFingerprint: call.contextFingerprint ?? null,
      planHash: call.planHash ?? null,
      repeatedContextTokens: call.repeatedContextTokens ?? null,
      usage: usageFromCall(call, callIndex),
    }
  })
  return {
    sampleId: row.sampleId,
    purpose: row.purpose,
    scenario: row.scenario,
    evidence: row.evidence,
    receivedAt: row.receivedAt,
    clarificationMs: row.clarificationMs,
    taskCompletedAt: completedAt,
    deliveredAt,
    quality: row.quality,
    model: { tier: row.model.tier, reasoningEffort: row.model.reasoningEffort ?? null },
    calls,
  }
}

export function validateJudgments(doc) {
  if (!isPlainObject(doc) || doc.kind !== JUDGMENT_DOC_KIND || doc.schema !== 1 || !Array.isArray(doc.judgments)) {
    throw Error('体验配对判断文档结构非法或不是 t14-experience-judgments/schema 1')
  }
  const rows = doc.judgments.map((row, index) => {
    if (!isPlainObject(row)) throw Error(`judgment[${index}] 不是对象`)
    if (typeof row.pairId !== 'string' || !SAFE.test(row.pairId)) throw Error(`judgment[${index}] pairId 非法`)
    if (!EXPERIENCE_DIMENSIONS.includes(row.dimension)) throw Error(`judgment[${index}] dimension 非法`)
    if (!['left', 'right', 'tie', 'insufficient'].includes(row.preferred)) throw Error(`judgment[${index}] preferred 非法`)
    if (row.blinded !== true) throw Error(`judgment[${index}] 必须是隐藏方案名称的配对判断 (blinded:true)`)
    return { pairId: row.pairId, dimension: row.dimension, preferred: row.preferred }
  })
  return { label: typeof doc.label === 'string' && doc.label ? doc.label : 'hidden-paired', judgments: rows }
}

/** 严格解析采样文档；未知结构/空文档报错，不静默解释为零样本。 */
export function parseSamples(text, { sourceName } = {}) {
  let parsed
  try { parsed = JSON.parse(String(text ?? '').replace(/^\uFEFF/, '')) } catch (error) {
    throw Error(`T14 采样文档解析失败${sourceName ? '（' + sourceName + '）' : ''}: ${error.message}`)
  }
  if (!isPlainObject(parsed)) throw Error('T14 采样文档顶层必须是对象')
  if (parsed.kind !== SAMPLE_DOC_KIND) throw Error(`不支持的采样文档 kind: ${String(parsed.kind)}（期望 ${SAMPLE_DOC_KIND}）`)
  if (parsed.schema !== SAMPLE_SCHEMA) throw Error(`不支持的采样文档 schema: ${String(parsed.schema)}（期望 ${SAMPLE_SCHEMA}）`)
  if (!Array.isArray(parsed.samples) || parsed.samples.length === 0) throw Error('采样文档 samples 为空或缺失，不能解析为零样本')
  const seen = new Set()
  const samples = parsed.samples.map((row, index) => {
    const sample = validateSample(row, index)
    if (seen.has(sample.sampleId)) throw Error(`重复 sampleId: ${sample.sampleId}`)
    seen.add(sample.sampleId)
    return sample
  })
  return {
    kind: SAMPLE_DOC_KIND,
    schema: SAMPLE_SCHEMA,
    evidence: typeof parsed.evidence === 'string' ? parsed.evidence : 'unspecified',
    note: typeof parsed.note === 'string' ? parsed.note : '',
    samples,
  }
}

const median = values => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

function summarizeSample(sample) {
  let firstEffectiveActionAt = null
  const fingerprints = new Set()
  const planSeen = new Map()
  let duplicateContextCalls = 0
  let repeatedPlanningCalls = 0
  let invalidRetries = 0
  let noOpCalls = 0
  let repeatedContextKnown = 0
  let repeatedContextUnknown = 0
  let repeatedContextSum = 0
  let repeatedContextOverflow = false
  const usageKnown = Object.fromEntries(COUNTER_FIELDS.map(f => [f, 0]))
  const usageSum = Object.fromEntries(COUNTER_FIELDS.map(f => [f, 0]))
  const usageOverflow = Object.fromEntries(COUNTER_FIELDS.map(f => [f, false]))
  const pendingPlans = new Set()
  for (const call of sample.calls) {
    if (call.effectiveAction && (firstEffectiveActionAt === null || call.at < firstEffectiveActionAt)) firstEffectiveActionAt = call.at
    if (call.contextFingerprint !== null) {
      if (fingerprints.has(call.contextFingerprint)) duplicateContextCalls += 1
      else fingerprints.add(call.contextFingerprint)
    }
    if (call.planHash !== null) {
      const seenBefore = planSeen.get(call.planHash) ?? 0
      if (seenBefore && pendingPlans.has(call.planHash)) repeatedPlanningCalls += 1
      planSeen.set(call.planHash, seenBefore + 1)
      if (call.stateChanged) pendingPlans.delete(call.planHash)
      else pendingPlans.add(call.planHash)
    }
    if (call.retry && !call.retryWithNewInfo) invalidRetries += 1
    if (!call.stateChanged && !call.effectiveAction && (call.kind === 'tool-followup' || call.kind === 'task-step')) noOpCalls += 1
    if (call.repeatedContextTokens === null) repeatedContextUnknown += 1
    else {
      repeatedContextKnown += 1
      repeatedContextSum += call.repeatedContextTokens
      if (!Number.isSafeInteger(repeatedContextSum)) repeatedContextOverflow = true
    }
    if (call.usage) {
      for (const field of COUNTER_FIELDS) {
        const value = call.usage[field]
        if (isCounter(value)) {
          usageKnown[field] += 1
          usageSum[field] += value
          if (!Number.isSafeInteger(usageSum[field])) usageOverflow[field] = true
        }
      }
    }
  }
  const observedUsage = {}
  const usageCompleteness = {}
  for (const field of COUNTER_FIELDS) {
    const complete = sample.calls.length > 0 && usageKnown[field] === sample.calls.length && !usageOverflow[field]
    observedUsage[field] = complete ? usageSum[field] : null
    usageCompleteness[field] = { knownCalls: usageKnown[field], totalCalls: sample.calls.length, complete }
  }
  return {
    firstEffectiveActionMs: firstEffectiveActionAt === null ? null : firstEffectiveActionAt - sample.receivedAt,
    clarificationMs: sample.clarificationMs,
    completionMs: sample.taskCompletedAt === null ? null : sample.taskCompletedAt - sample.receivedAt,
    deliveryMs: sample.deliveredAt === null || sample.taskCompletedAt === null ? null : sample.deliveredAt - sample.taskCompletedAt,
    calls: sample.calls.length,
    duplicateContextCalls,
    repeatedPlanningCalls,
    invalidRetries,
    noOpCalls,
    repeatedContextTokens: {
      knownCalls: repeatedContextKnown,
      unknownCalls: repeatedContextUnknown,
      observedTotal: repeatedContextKnown > 0 && !repeatedContextOverflow ? repeatedContextSum : null,
      complete: sample.calls.length > 0 && repeatedContextUnknown === 0 && !repeatedContextOverflow,
    },
    observedUsage,
    usageCompleteness,
    unknownUsageCalls: sample.calls.filter(call => !call.usage || COUNTER_FIELDS.some(field => call.usage[field] === null)).length,
  }
}

function emptyMetrics() {
  return {
    samples: 0,
    calls: 0,
    qualities: Object.fromEntries(QUALITIES.map(q => [q, 0])),
    accuracy: null,
    timing: { firstEffectiveActionMs: { count: 0, median: null, min: null, max: null }, clarificationMs: { count: 0, median: null, min: null, max: null }, firstActionAfterClarificationMs: { count: 0, median: null, min: null, max: null }, completionMs: { count: 0, median: null, min: null, max: null }, deliveryMs: { count: 0, median: null, min: null, max: null } },
    duplicateContextCalls: 0,
    repeatedPlanningCalls: 0,
    invalidRetries: 0,
    noOpCalls: 0,
    repeatedContextTokens: { knownCalls: 0, unknownCalls: 0, observedTotal: null },
    observedUsage: { basis: 'known-fields-only', totals: null, knownSums: null, fieldCompleteness: {} },
    unknownUsageCalls: 0,
    evidenceLevels: {},
    modelTiers: {},
    cost: { ...COST_NOTE },
  }
}

function summarize(samples) {
  const out = emptyMetrics()
  out.samples = samples.length
  const derived = samples.map(sample => ({ sample, m: summarizeSample(sample) }))
  out.calls = derived.reduce((n, { m }) => n + m.calls, 0)
  const timingValues = { firstEffectiveActionMs: [], clarificationMs: [], firstActionAfterClarificationMs: [], completionMs: [], deliveryMs: [] }
  const usageKnown = Object.fromEntries(COUNTER_FIELDS.map(f => [f, 0]))
  const usageSum = Object.fromEntries(COUNTER_FIELDS.map(f => [f, 0]))
  const usageKnownSum = Object.fromEntries(COUNTER_FIELDS.map(f => [f, 0]))
  const usageOverflow = Object.fromEntries(COUNTER_FIELDS.map(f => [f, false]))
  let repKnown = 0, repUnknown = 0, repSum = 0, repOverflow = false
  for (const { sample, m } of derived) {
    bump(out.qualities, sample.quality)
    bump(out.evidenceLevels, sample.evidence)
    bump(out.modelTiers, sample.model.tier + '/' + (sample.model.reasoningEffort ?? 'unset'))
    for (const key of ['firstEffectiveActionMs', 'clarificationMs', 'completionMs', 'deliveryMs']) if (m[key] !== null) timingValues[key].push(m[key])
    if (m.firstEffectiveActionMs !== null) timingValues.firstActionAfterClarificationMs.push(m.firstEffectiveActionMs - m.clarificationMs)
    out.duplicateContextCalls += m.duplicateContextCalls
    out.repeatedPlanningCalls += m.repeatedPlanningCalls
    out.invalidRetries += m.invalidRetries
    out.noOpCalls += m.noOpCalls
    out.unknownUsageCalls += m.unknownUsageCalls
    repKnown += m.repeatedContextTokens.knownCalls
    repUnknown += m.repeatedContextTokens.unknownCalls
    if (m.repeatedContextTokens.observedTotal !== null) {
      repSum += m.repeatedContextTokens.observedTotal
      if (!Number.isSafeInteger(repSum)) repOverflow = true
    } else if (m.repeatedContextTokens.knownCalls > 0) repOverflow = true
    for (const field of COUNTER_FIELDS) {
      const stats = m.usageCompleteness[field]
      usageKnown[field] += stats.knownCalls
      for (const call of sample.calls) {
        const value = call.usage?.[field]
        if (isCounter(value)) {
          usageKnownSum[field] += value
          if (!Number.isSafeInteger(usageKnownSum[field])) usageOverflow[field] = true
        }
      }
      if (stats.complete && m.observedUsage[field] !== null) {
        usageSum[field] += m.observedUsage[field]
        if (!Number.isSafeInteger(usageSum[field])) usageOverflow[field] = true
      }
    }
  }
  for (const key of Object.keys(timingValues)) {
    const list = timingValues[key]
    out.timing[key] = { count: list.length, median: median(list), min: list.length ? Math.min(...list) : null, max: list.length ? Math.max(...list) : null }
  }
  out.accuracy = samples.length ? out.qualities['verified-pass'] / samples.length : null
  out.repeatedContextTokens = { knownCalls: repKnown, unknownCalls: repUnknown, observedTotal: repKnown > 0 && !repOverflow ? repSum : null }
  const totals = {}
  const knownSums = {}
  const completeness = {}
  for (const field of COUNTER_FIELDS) {
    const complete = out.calls > 0 && usageKnown[field] === out.calls && !usageOverflow[field]
    totals[field] = complete ? usageSum[field] : null
    knownSums[field] = usageKnown[field] > 0 && !usageOverflow[field] ? usageKnownSum[field] : null
    completeness[field] = { knownCalls: usageKnown[field], totalCalls: out.calls, complete }
  }
  out.observedUsage = { basis: 'known-fields-only', totals, knownSums, fieldCompleteness: completeness }
  out.evidenceLevels = sortObj(out.evidenceLevels)
  out.modelTiers = sortObj(out.modelTiers)
  out.savings = { ...SAVINGS_NOTE }
  return out
}

/** 生成单份采样报告；按用途分组，不同用途不混算。 */
export function buildSamplingReport(doc, { label = 'samples' } = {}) {
  const groups = {}
  for (const purpose of PURPOSES) {
    const list = doc.samples.filter(sample => sample.purpose === purpose)
    if (list.length) groups[purpose] = summarize(list)
  }
  const scenarios = {}
  const keys = [...new Set(doc.samples.map(sample => sample.purpose + '::' + sample.scenario))].sort()
  for (const key of keys) scenarios[key] = summarize(doc.samples.filter(sample => sample.purpose + '::' + sample.scenario === key))
  return {
    version: 1,
    kind: 't14-experience-report',
    evidence: doc.evidence,
    note: 'T14 采样聚合：计时/质量/浪费指标与已观测用量；缺失保持未知；费用无账单证据恒未知；不代表真实体验结论。',
    label,
    overall: summarize(doc.samples),
    groups,
    scenarios,
    cost: { ...COST_NOTE },
    savings: { ...SAVINGS_NOTE },
  }
}

const delta = (a, b) => (typeof a === 'number' && Number.isFinite(a) && typeof b === 'number' && Number.isFinite(b) ? b - a : null)
const round6 = v => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null)

function metricDelta(left, right) {
  const qualityDelta = delta(left.accuracy, right.accuracy)
  let verdict = 'insufficient'
  if (qualityDelta !== null) verdict = qualityDelta > 0 ? 'right-better' : qualityDelta < 0 ? 'left-better' : 'equal'
  return {
    samples: delta(left.samples, right.samples),
    calls: delta(left.calls, right.calls),
    accuracy: round6(qualityDelta),
    qualityVerdict: verdict,
    qualities: Object.fromEntries(QUALITIES.map(q => [q, delta(left.qualities[q], right.qualities[q])])),
    medianFirstEffectiveActionMs: delta(left.timing.firstEffectiveActionMs.median, right.timing.firstEffectiveActionMs.median),
    medianFirstActionAfterClarificationMs: delta(left.timing.firstActionAfterClarificationMs.median, right.timing.firstActionAfterClarificationMs.median),
    medianClarificationMs: delta(left.timing.clarificationMs.median, right.timing.clarificationMs.median),
    medianCompletionMs: delta(left.timing.completionMs.median, right.timing.completionMs.median),
    medianDeliveryMs: delta(left.timing.deliveryMs.median, right.timing.deliveryMs.median),
    duplicateContextCalls: delta(left.duplicateContextCalls, right.duplicateContextCalls),
    repeatedPlanningCalls: delta(left.repeatedPlanningCalls, right.repeatedPlanningCalls),
    invalidRetries: delta(left.invalidRetries, right.invalidRetries),
    noOpCalls: delta(left.noOpCalls, right.noOpCalls),
    repeatedContextTokens: delta(left.repeatedContextTokens.observedTotal, right.repeatedContextTokens.observedTotal),
    observedUsageTotals: Object.fromEntries(COUNTER_FIELDS.map(field => [field, delta(left.observedUsage.totals[field], right.observedUsage.totals[field])])),
    savings: { ...SAVINGS_NOTE },
    note: '质量退化或模型档位不同的变化不得计为收益；费用无账单证据保持未知。',
  }
}

/** 左右固定对照（同一组场景）；仅输出指标差值，不自动宣称体验或节省结论。 */
export function compareSamplingReports(leftDoc, rightDoc, { labelLeft = 'left', labelRight = 'right', judgments } = {}) {
  const left = buildSamplingReport(leftDoc, { label: labelLeft })
  const right = buildSamplingReport(rightDoc, { label: labelRight })
  const leftScenarios = Object.keys(left.scenarios).sort()
  const rightScenarios = Object.keys(right.scenarios).sort()
  const scenarioParity = leftScenarios.join(',') === rightScenarios.join(',')
  const leftTiers = Object.keys(left.overall.modelTiers).sort()
  const rightTiers = Object.keys(right.overall.modelTiers).sort()
  const modelTierParity = leftTiers.join(',') === rightTiers.join(',')
  const groups = {}
  for (const purpose of PURPOSES) {
    if (left.groups[purpose] && right.groups[purpose]) groups[purpose] = metricDelta(left.groups[purpose], right.groups[purpose])
  }
  let experience = null
  if (judgments) {
    const parsed = Array.isArray(judgments.judgments) ? judgments : validateJudgments(judgments)
    const dims = {}
    for (const dimension of EXPERIENCE_DIMENSIONS) {
      const list = parsed.judgments.filter(row => row.dimension === dimension)
      if (!list.length) continue
      const counts = { left: 0, right: 0, tie: 0, insufficient: 0 }
      for (const row of list) counts[row.preferred] += 1
      const decided = counts.left + counts.right
      dims[dimension] = {
        pairs: list.length,
        counts,
        verdict: decided > 0 ? (counts.left > counts.right ? 'left-better' : counts.right > counts.left ? 'right-better' : 'mixed') : (counts.tie > 0 && counts.insufficient === 0 ? 'tie' : 'insufficient'),
        note: '隐藏方案名称的观察者配对判断汇总；自动化不代替体验结论。',
      }
    }
    experience = { label: parsed.label ?? 'hidden-paired', blinded: true, dimensions: dims }
  }
  const qualityDelta = delta(left.overall.accuracy, right.overall.accuracy)
  const savingsEligible = scenarioParity && modelTierParity && qualityDelta !== null && qualityDelta >= 0 && left.overall.samples === right.overall.samples
  return {
    version: 1,
    kind: 't14-experience-compare',
    evidence: 'controlled-offline-sampling',
    note: 'T14 固定对照（采样工具）：质量/速度/浪费分别列示；模型档位不同或质量退化不计收益；费用未知。',
    cost: { ...COST_NOTE },
    scenarioParity,
    modelTierParity,
    left: { label: labelLeft, scenarioKeys: leftScenarios, modelTiers: leftTiers, overall: left.overall, groups: left.groups },
    right: { label: labelRight, scenarioKeys: rightScenarios, modelTiers: rightTiers, overall: right.overall, groups: right.groups },
    diff: { overall: metricDelta(left.overall, right.overall), groups },
    savings: {
      value: null,
      status: 'unknown-no-billing-evidence',
      eligibleForReview: savingsEligible,
      note: '无真实账单证据；即使指标改善也只标记可供复核，不输出金额或节省结论。',
    },
    experience,
  }
}

const showNum = v => (typeof v === 'number' && Number.isFinite(v) ? String(v) : '未知')
const showDelta = v => (typeof v !== 'number' || !Number.isFinite(v) ? '未知' : v > 0 ? '+' + v : String(v))
const showRate = v => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(3) : '未知')

function tableForMetrics(title, m) {
  const lines = [`── ${title}（样本 ${m.samples} / 调用 ${m.calls}）──`]
  lines.push(`  质量：verified-pass ${m.qualities['verified-pass']} · partial ${m.qualities.partial} · fail ${m.qualities.fail} · cancelled ${m.qualities.cancelled} · unknown ${m.qualities.unknown}；准确率(全样本分母) ${showRate(m.accuracy)}`)
  lines.push(`  首次有效动作 ms：中位 ${showNum(m.timing.firstEffectiveActionMs.median)} / 最小 ${showNum(m.timing.firstEffectiveActionMs.min)} / 最大 ${showNum(m.timing.firstEffectiveActionMs.max)}（count ${m.timing.firstEffectiveActionMs.count}）`)
  lines.push(`  必要澄清等待 ms：中位 ${showNum(m.timing.clarificationMs.median)}（count ${m.timing.clarificationMs.count}）；澄清后首次有效动作 ms：中位 ${showNum(m.timing.firstActionAfterClarificationMs.median)}（count ${m.timing.firstActionAfterClarificationMs.count}）`)
  lines.push(`  任务完成 ms：中位 ${showNum(m.timing.completionMs.median)}（count ${m.timing.completionMs.count}）；送达 ms：中位 ${showNum(m.timing.deliveryMs.median)}（count ${m.timing.deliveryMs.count}）`)
  lines.push(`  浪费指标：重复上下文调用 ${m.duplicateContextCalls} · 重复规划调用 ${m.repeatedPlanningCalls} · 无效重试 ${m.invalidRetries} · 无状态变化/无有效动作非回复调用(空转启发式) ${m.noOpCalls}`)
  lines.push(`  重复上下文 Token：已知调用 ${m.repeatedContextTokens.knownCalls} / 未知 ${m.repeatedContextTokens.unknownCalls}；观测合计 ${showNum(m.repeatedContextTokens.observedTotal)}（不完整即未知）`)
  lines.push(`  已观测用量(完整覆盖合计)：${COUNTER_FIELDS.map(f => f + '=' + showNum(m.observedUsage.totals[f])).join(' · ')}；已知字段样本和 ${COUNTER_FIELDS.map(f => f + '=' + showNum(m.observedUsage.knownSums?.[f])).join(' · ')}；未知/缺字段调用 ${m.unknownUsageCalls}`)
  lines.push(`  证据等级：${Object.entries(m.evidenceLevels).map(([k, v]) => k + '=' + v).join(', ') || '未知'}；模型档位/推理：${Object.entries(m.modelTiers).map(([k, v]) => k + '=' + v).join(', ') || '未知'}`)
  lines.push(`  费用：未知（无真实账单，不估算）；节省：${m.savings.status}`)
  return lines
}

export function formatTable(report) {
  const lines = ['T14 体验与性能采样表（脱敏聚合；离线工具；不是真实 Host/账单/长期体验结论）']
  if (report.kind === 't14-experience-compare') {
    lines.push(`对照：${report.left.label} → ${report.right.label}；场景集合一致=${report.scenarioParity ? '是' : '否'}；模型档位/推理一致=${report.modelTierParity ? '是' : '否'}`)
    lines.push('差异 = 右 - 左；未知保持未知；节省需同等质量+同档位+真实账单，当前无账单证据。')
    const d = report.diff.overall
    lines.push(`总体：准确率差 ${showRate(d.accuracy)}（${d.qualityVerdict}）；首次有效动作中位差 ${showDelta(d.medianFirstEffectiveActionMs)} ms；完成中位差 ${showDelta(d.medianCompletionMs)} ms`)
    lines.push(`总体浪费差值：重复上下文调用 ${showDelta(d.duplicateContextCalls)} · 重复规划 ${showDelta(d.repeatedPlanningCalls)} · 无效重试 ${showDelta(d.invalidRetries)} · 空转 ${showDelta(d.noOpCalls)} · 重复上下文 Token ${showDelta(d.repeatedContextTokens)}`)
    lines.push(`总体已观测用量差：${COUNTER_FIELDS.map(f => f + '=' + showDelta(d.observedUsageTotals[f])).join(' · ')}`)
    for (const [purpose, g] of Object.entries(report.diff.groups)) {
      lines.push(`  ${purpose}：准确率差 ${showRate(g.accuracy)}（${g.qualityVerdict}）· 首动作中位差 ${showDelta(g.medianFirstEffectiveActionMs)} ms · 完成中位差 ${showDelta(g.medianCompletionMs)} ms · 重复上下文 ${showDelta(g.duplicateContextCalls)} · 重复规划 ${showDelta(g.repeatedPlanningCalls)} · 无效重试 ${showDelta(g.invalidRetries)} · 空转 ${showDelta(g.noOpCalls)}`)
    }
    lines.push(`节省：${report.savings.status}（可供复核=${report.savings.eligibleForReview ? '是' : '否'}）；费用：未知`)
    if (report.experience) {
      lines.push(`体验配对判断（${report.experience.label}，隐藏方案名）：`)
      for (const [dimension, v] of Object.entries(report.experience.dimensions)) {
        lines.push(`  ${dimension}：${v.verdict}（left ${v.counts.left} / right ${v.counts.right} / tie ${v.counts.tie} / insufficient ${v.counts.insufficient}，pairs ${v.pairs}）`)
      }
    }
    lines.push('', ...tableForMetrics('左', report.left.overall), '', ...tableForMetrics('右', report.right.overall))
    return lines.join('\n')
  }
  lines.push(`标签：${report.label}；证据：${report.evidence}`)
  lines.push('按用途分组，不跨用途合计；计时仅基于已记录的有效动作/完成/送达时间戳。')
  lines.push('', ...tableForMetrics('总体', report.overall))
  for (const [purpose, m] of Object.entries(report.groups)) lines.push('', ...tableForMetrics('用途 ' + purpose, m))
  return lines.join('\n')
}

function readJson(file) {
  return fs.readFileSync(file, 'utf8')
}

export function main(argv = process.argv.slice(2)) {
  const positional = []
  let format = 'table'
  let label, labelLeft, labelRight, compareFile, judgmentsFile
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') {
      console.log('用法: node scripts/t14-experience-sampler.mjs <samples.json> [--compare <right.json>] [--judgments <judgments.json>] [--format table|json] [--label 名称] [--label-left 名称] [--label-right 名称]')
      return 0
    }
    if (arg === '--format') { format = argv[++i]; continue }
    if (arg === '--label') { label = argv[++i]; continue }
    if (arg === '--label-left') { labelLeft = argv[++i]; continue }
    if (arg === '--label-right') { labelRight = argv[++i]; continue }
    if (arg === '--compare') { compareFile = argv[++i]; continue }
    if (arg === '--judgments') { judgmentsFile = argv[++i]; continue }
    if (arg.startsWith('--')) { console.error('未知参数: ' + arg); return 2 }
    positional.push(arg)
  }
  if (positional.length !== 1 || !['table', 'json'].includes(format) || (judgmentsFile && !compareFile)) {
    console.error('用法: node scripts/t14-experience-sampler.mjs <samples.json> [--compare <right.json>] [--judgments <judgments.json>] [--format table|json]')
    return 2
  }
  try {
    const leftFile = positional[0]
    const leftDoc = parseSamples(readJson(leftFile), { sourceName: path.basename(leftFile) })
    let report
    if (compareFile) {
      const rightDoc = parseSamples(readJson(compareFile), { sourceName: path.basename(compareFile) })
      const judgments = judgmentsFile ? validateJudgments(JSON.parse(readJson(judgmentsFile))) : undefined
      report = compareSamplingReports(leftDoc, rightDoc, {
        labelLeft: labelLeft ?? path.basename(leftFile),
        labelRight: labelRight ?? path.basename(compareFile),
        judgments,
      })
    } else {
      report = buildSamplingReport(leftDoc, { label: label ?? path.basename(leftFile) })
    }
    console.log(format === 'json' ? JSON.stringify(report, null, 2) : formatTable(report))
    return 0
  } catch (error) {
    console.error('T14 采样失败: ' + String(error?.message || error))
    return 2
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  process.exitCode = main()
}
