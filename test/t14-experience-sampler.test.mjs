// T14 固定体验/性能采样工具测试（受控离线；合成样本；不调用模型、不联网、不产生费用）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import {
  parseSamples, validateSample, validateJudgments, buildSamplingReport, compareSamplingReports,
  formatTable, main, COUNTER_FIELDS,
} from '../scripts/t14-experience-sampler.mjs'
import { buildT14SampleDoc, buildT14JudgmentDoc } from './helpers/t14-experience-scenarios.mjs'

const repo = fileURLToPath(new URL('..', import.meta.url))
const dir = join(repo, 'test', 'fixtures', 't14-experience')
const file = name => join(dir, name)
const script = join(repo, 'scripts', 't14-experience-sampler.mjs')
const read = name => parseSamples(readFileSync(file(name), 'utf8'), { sourceName: name })

test('T14 固定采样夹具可复现：由脚本生成且与提交文件逐字节一致，不含正文/金额/真实标识', () => {
  assert.equal(readFileSync(file('baseline.json'), 'utf8'), JSON.stringify(buildT14SampleDoc('baseline'), null, 2) + '\n')
  assert.equal(readFileSync(file('candidate.json'), 'utf8'), JSON.stringify(buildT14SampleDoc('candidate'), null, 2) + '\n')
  assert.equal(readFileSync(file('judgments.json'), 'utf8'), JSON.stringify(buildT14JudgmentDoc(), null, 2) + '\n')
  for (const name of ['baseline.json', 'candidate.json']) {
    const text = readFileSync(file(name), 'utf8')
    assert.equal(text.includes('"cost"'), false)
    assert.equal(text.includes('"billing"'), false)
    const doc = read(name)
    assert.equal(doc.evidence, 'controlled-simulation')
    assert.ok(doc.samples.every(sample => sample.evidence === 'controlled-simulation'))
  }
})

test('T14 基线采样：按用途统计计时/质量/重复/重试/空转，已观测用量与未知严格区分', () => {
  const report = buildSamplingReport(read('baseline.json'), { label: '基线' })
  const m = report.overall
  assert.equal(m.samples, 7)
  assert.equal(m.calls, 14)
  assert.deepEqual(m.qualities, { 'verified-pass': 7, partial: 0, fail: 0, cancelled: 0, unknown: 0 })
  assert.equal(m.accuracy, 1)
  assert.deepEqual(m.timing.firstEffectiveActionMs, { count: 5, median: 200, min: 100, max: 650 })
  assert.deepEqual(m.timing.firstActionAfterClarificationMs, { count: 5, median: 150, min: 100, max: 400 })
  assert.deepEqual(m.timing.clarificationMs, { count: 7, median: 0, min: 0, max: 500 })
  assert.deepEqual(m.timing.completionMs, { count: 4, median: 700, min: 300, max: 1400 })
  assert.deepEqual(m.timing.deliveryMs, { count: 4, median: 100, min: 100, max: 200 })
  assert.equal(m.duplicateContextCalls, 4)
  assert.equal(m.repeatedPlanningCalls, 4)
  assert.equal(m.invalidRetries, 2)
  assert.equal(m.noOpCalls, 1)
  assert.deepEqual(m.repeatedContextTokens, { knownCalls: 14, unknownCalls: 0, observedTotal: 390 })
  // s04 有一条未上报调用：完整覆盖合计保持未知；已知字段样本和单独列示
  assert.deepEqual(m.observedUsage.totals, { uncachedInputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null })
  assert.deepEqual(m.observedUsage.knownSums, { uncachedInputTokens: 1140, outputTokens: 223, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 1363 })
  assert.equal(m.unknownUsageCalls, 1)
  assert.ok(COUNTER_FIELDS.every(field => m.observedUsage.fieldCompleteness[field].complete === false))
  assert.equal(m.observedUsage.fieldCompleteness.uncachedInputTokens.knownCalls, 13)
  assert.equal(m.observedUsage.fieldCompleteness.uncachedInputTokens.totalCalls, 14)
  assert.equal(m.cost.value, null)
  assert.equal(m.cost.status, 'unknown-not-estimated')
  assert.equal(m.savings.value, null)
  assert.equal(m.savings.status, 'unknown-no-billing-evidence')
  // 用途分组独立，不跨用途合计（样本数 1+2+1+3=7）
  assert.deepEqual(Object.keys(report.groups), ['chat', 'life', 'memory', 'task'])
  assert.deepEqual(Object.fromEntries(Object.entries(report.groups).map(([k, v]) => [k, [v.samples, v.calls]])), {
    chat: [1, 2], life: [2, 3], memory: [1, 2], task: [3, 7],
  })
  assert.equal(report.groups.life.timing.firstEffectiveActionMs.count, 0)
  assert.equal(report.groups.life.timing.firstEffectiveActionMs.median, null)
  assert.equal(report.groups.task.accuracy, 1)
  assert.equal(report.scenarios['task::make-list'].invalidRetries, 1)
  assert.equal(report.scenarios['memory::recall-explicit'].observedUsage.totals.totalTokens, null)
  assert.equal(report.scenarios['memory::recall-explicit'].observedUsage.knownSums.totalTokens, 38)
})

test('T14 候选采样：受控移除重复上下文/规划/无效重试/空转；质量退化单列且准确率按全样本分母', () => {
  const report = buildSamplingReport(read('candidate.json'), { label: '候选' })
  const m = report.overall
  assert.equal(m.samples, 7)
  assert.equal(m.calls, 10)
  assert.deepEqual(m.qualities, { 'verified-pass': 6, partial: 0, fail: 1, cancelled: 0, unknown: 0 })
  assert.equal(m.accuracy, 6 / 7)
  assert.deepEqual(m.timing.firstEffectiveActionMs, { count: 5, median: 50, min: 30, max: 550 })
  assert.deepEqual(m.timing.firstActionAfterClarificationMs, { count: 5, median: 50, min: 30, max: 50 })
  assert.deepEqual(m.timing.completionMs, { count: 4, median: 600, min: 200, max: 1000 })
  assert.deepEqual(m.timing.deliveryMs, { count: 4, median: 100, min: 50, max: 200 })
  assert.equal(m.duplicateContextCalls, 0)
  assert.equal(m.repeatedPlanningCalls, 0)
  assert.equal(m.invalidRetries, 0)
  assert.equal(m.noOpCalls, 0)
  assert.deepEqual(m.repeatedContextTokens, { knownCalls: 10, unknownCalls: 0, observedTotal: 0 })
  assert.deepEqual(m.observedUsage.totals, { uncachedInputTokens: 580, outputTokens: 158, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 738 })
  assert.equal(m.unknownUsageCalls, 0)
  assert.equal(report.groups.task.samples, 3)
  assert.equal(report.groups.task.accuracy, 2 / 3)
  assert.equal(report.groups.task.qualities.fail, 1)
  assert.equal(report.groups.chat.accuracy, 1)
  assert.equal(report.groups.life.accuracy, 1)
})

test('T14 固定对照：场景与模型档位一致时输出指标差；质量退化阻断收益资格且节省/费用恒未知', () => {
  const left = read('baseline.json')
  const right = read('candidate.json')
  const judgments = validateJudgments(JSON.parse(readFileSync(file('judgments.json'), 'utf8')))
  const report = compareSamplingReports(left, right, { labelLeft: '基线', labelRight: '候选', judgments })
  assert.equal(report.scenarioParity, true)
  assert.equal(report.modelTierParity, true)
  const d = report.diff.overall
  assert.equal(d.samples, 0)
  assert.equal(d.calls, -4)
  assert.equal(d.accuracy, -0.142857)
  assert.equal(d.qualityVerdict, 'left-better')
  assert.equal(d.qualities.fail, 1)
  assert.equal(d.medianFirstEffectiveActionMs, -150)
  assert.equal(d.medianFirstActionAfterClarificationMs, -100)
  assert.equal(d.medianCompletionMs, -100)
  assert.equal(d.medianDeliveryMs, 0)
  assert.equal(d.duplicateContextCalls, -4)
  assert.equal(d.repeatedPlanningCalls, -4)
  assert.equal(d.invalidRetries, -2)
  assert.equal(d.noOpCalls, -1)
  assert.equal(d.repeatedContextTokens, -390)
  // 基线用量不完整，已观测用量差值保持未知
  assert.deepEqual(d.observedUsageTotals, { uncachedInputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null })
  assert.equal(d.savings.value, null)
  assert.equal(d.savings.status, 'unknown-no-billing-evidence')
  assert.equal(report.savings.value, null)
  assert.equal(report.savings.status, 'unknown-no-billing-evidence')
  assert.equal(report.savings.eligibleForReview, false, '质量退化不得计为收益')
  assert.equal(report.cost.value, null)
  assert.equal(report.cost.status, 'unknown-not-estimated')
  // 体验维度：隐藏方案名称的配对判断汇总，不自动宣称更像小满
  assert.equal(report.experience.blinded, true)
  assert.equal(report.experience.dimensions.continuity.verdict, 'right-better')
  assert.equal(report.experience.dimensions.subjectivity.verdict, 'left-better')
  assert.equal(report.experience.dimensions.tact.verdict, 'tie')
  assert.equal(report.experience.dimensions.identity.verdict, 'right-better')
  assert.equal(report.experience.dimensions['task-presence'].verdict, 'insufficient')
  assert.deepEqual(report.experience.dimensions['task-presence'].counts, { left: 0, right: 0, tie: 1, insufficient: 1 })
})

test('T14 对照：质量保持且模型档位相同时仅标记可复核，仍不输出金额或节省结论；档位不同不可计收益', () => {
  const left = read('baseline.json')
  const right = read('candidate.json')
  const preserved = structuredClone(right)
  preserved.samples.find(s => s.sampleId === 's06').quality = 'verified-pass'
  preserved.samples.find(s => s.sampleId === 's06').model.tier = 'standard'
  const ok = compareSamplingReports(left, preserved)
  assert.equal(ok.diff.overall.qualityVerdict, 'equal')
  assert.equal(ok.savings.eligibleForReview, true)
  assert.equal(ok.savings.value, null)
  assert.equal(ok.savings.status, 'unknown-no-billing-evidence')
  // 模型档位不同：不可作为节省候选（也不降低模型；仅如实标记）
  const tierChanged = structuredClone(preserved)
  for (const sample of tierChanged.samples) sample.model.tier = 'premium'
  const tier = compareSamplingReports(left, tierChanged)
  assert.equal(tier.modelTierParity, false)
  assert.equal(tier.savings.eligibleForReview, false)
  assert.equal(tier.savings.value, null)
  // 场景集合不同：标记不可比
  const other = structuredClone(preserved)
  other.samples = other.samples.filter(s => s.sampleId !== 's07')
  const missing = compareSamplingReports(left, other)
  assert.equal(missing.scenarioParity, false)
  assert.equal(missing.savings.eligibleForReview, false)
  assert.equal(missing.diff.groups.life.medianFirstEffectiveActionMs, null)
})

test('T14 严格输入校验：未知文档/空样本/重复样本/正文或金额字段/非法计时与 usage 均报错而非零记录', () => {
  assert.throws(() => parseSamples('{"kind":"other","schema":1,"samples":[{}]}'), /kind/)
  assert.throws(() => parseSamples('{"foo":"bar"}'), /kind/)
  assert.throws(() => parseSamples('{"kind":"t14-experience-samples","schema":2,"samples":[{}]}'), /schema/)
  assert.throws(() => parseSamples('{"kind":"t14-experience-samples","schema":1,"samples":[]}'), /为空或缺失/)
  assert.throws(() => parseSamples('not json'), /解析失败/)
  const valid = buildT14SampleDoc('baseline').samples[0]
  const doc = samples => JSON.stringify({ kind: 't14-experience-samples', schema: 1, samples })
  assert.throws(() => parseSamples(doc([valid, { ...valid }])), /重复 sampleId/)
  assert.throws(() => validateSample({ ...valid, text: 'secret' }), /禁止字段/)
  assert.throws(() => validateSample({ ...valid, cost: 1.2 }), /禁止字段/)
  assert.throws(() => validateSample({ ...valid, billing: { amount: 1 } }), /禁止字段/)
  assert.throws(() => validateSample({ ...valid, receivedAt: -1 }), /receivedAt/)
  assert.throws(() => validateSample({ ...valid, taskCompletedAt: 500 }), /taskCompletedAt/)
  assert.throws(() => validateSample({ ...valid, clarificationMs: -1 }), /clarificationMs/)
  assert.throws(() => validateSample({ ...valid, model: { tier: 'standard', reasoningEffort: 'high low' } }), /reasoningEffort/)
  assert.throws(() => validateSample(structuredClone({ ...valid, calls: [{ ...valid.calls[0], usageStatus: 'not-reported' }] })), /不应携带 usage/)
  assert.throws(() => validateSample(structuredClone({ ...valid, calls: [{ ...valid.calls[0], usageStatus: 'reported', usage: null }] })), /缺少 usage/)
  assert.throws(() => validateSample(structuredClone({ ...valid, calls: [{ ...valid.calls[0], usage: { uncachedInputTokens: -1, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null } }] })), /usage.uncachedInputTokens/)
  assert.throws(() => validateSample(structuredClone({ ...valid, calls: [{ ...valid.calls[0], retry: 'yes' }] })), /retry 必须是布尔值/)
  assert.throws(() => validateSample(structuredClone({ ...valid, calls: [{ ...valid.calls[0], at: 1 }] })), /at 非法/)
  assert.throws(() => validateJudgments({ kind: 't14-experience-judgments', schema: 1, judgments: [{ pairId: 'p1', dimension: 'tact', preferred: 'tie', blinded: false }] }), /blinded/)
  assert.throws(() => validateJudgments({ kind: 'other', schema: 1, judgments: [] }), /结构非法/)
})

test('T14 聚合边界：零报告不伪造零，重复规划需在无状态变化间重复，重复上下文 Token 不完整保持未知', () => {
  const base = buildT14SampleDoc('candidate').samples[0]
  const withCalls = calls => parseSamples(JSON.stringify({
    kind: 't14-experience-samples', schema: 1,
    samples: [{ ...structuredClone(base), calls }],
  })).samples[0]
  // 同一 planHash 但中间有 stateChanged=true：不判为重复规划
  const changed = withCalls([
    { ...base.calls[0], planHash: 'same', stateChanged: true, at: 1050 },
  ])
  let report = buildSamplingReport({ kind: 't14-experience-samples', schema: 1, evidence: 'controlled-simulation', samples: [changed] })
  assert.equal(report.overall.repeatedPlanningCalls, 0)
  // 重复 planHash 且中间无状态变化：计重复规划
  const repeated = withCalls([
    { ...base.calls[0], planHash: 'same', stateChanged: false, effectiveAction: false, at: 1050, repeatedContextTokens: null },
    { ...base.calls[0], planHash: 'same', stateChanged: false, effectiveAction: false, at: 1060, repeatedContextTokens: null },
  ])
  report = buildSamplingReport({ kind: 't14-experience-samples', schema: 1, evidence: 'controlled-simulation', samples: [repeated] })
  assert.equal(report.overall.repeatedPlanningCalls, 1)
  assert.deepEqual(report.overall.repeatedContextTokens, { knownCalls: 0, unknownCalls: 2, observedTotal: null })
  assert.equal(report.overall.timing.firstEffectiveActionMs.count, 0)
  assert.equal(report.overall.timing.firstEffectiveActionMs.median, null)
  assert.equal(report.overall.observedUsage.totals.totalTokens, 240)
  // 非受控证据等级原样标注，不升级为真实证据
  const real = structuredClone(withCalls([base.calls[0]]))
  real.evidence = 'real-model'
  const realReport = buildSamplingReport({ kind: 't14-experience-samples', schema: 1, evidence: 'real-model', samples: [real] })
  assert.deepEqual(realReport.overall.evidenceLevels, { 'real-model': 1 })
  assert.equal(realReport.overall.savings.value, null)
})

test('T14 CLI：单份/对照表格与 JSON 输出、退出码、非法文件与判断参数', () => {
  const single = spawnSync(process.execPath, [script, file('baseline.json'), '--format', 'json'], { encoding: 'utf8' })
  assert.equal(single.status, 0)
  const parsed = JSON.parse(single.stdout)
  assert.equal(parsed.kind, 't14-experience-report')
  assert.equal(parsed.overall.samples, 7)
  assert.equal(parsed.cost.value, null)
  const tableRun = spawnSync(process.execPath, [script, file('baseline.json'), '--compare', file('candidate.json'), '--format', 'table'], { encoding: 'utf8' })
  assert.equal(tableRun.status, 0)
  assert.match(tableRun.stdout, /T14 体验与性能采样表/)
  const compare = spawnSync(process.execPath, [script, file('baseline.json'), '--compare', file('candidate.json'), '--judgments', file('judgments.json'), '--format', 'json'], { encoding: 'utf8' })
  assert.equal(compare.status, 0)
  const cmp = JSON.parse(compare.stdout)
  assert.equal(cmp.kind, 't14-experience-compare')
  assert.equal(cmp.savings.value, null)
  assert.equal(cmp.experience.dimensions.continuity.verdict, 'right-better')
  const tableCompare = spawnSync(process.execPath, [script, file('baseline.json'), '--compare', file('candidate.json'), '--judgments', file('judgments.json')], { encoding: 'utf8' })
  assert.equal(tableCompare.status, 0)
  assert.match(tableCompare.stdout, /节省：unknown-no-billing-evidence/)
  const bad = spawnSync(process.execPath, [script, file('judgments.json')], { encoding: 'utf8' })
  assert.equal(bad.status, 2)
  assert.match(bad.stderr, /T14 采样失败/)
  const badArg = spawnSync(process.execPath, [script, file('baseline.json'), '--judgments', file('judgments.json')], { encoding: 'utf8' })
  assert.equal(badArg.status, 2)
  assert.equal(main(['--help']), 0)
})
