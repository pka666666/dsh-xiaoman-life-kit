// T02 计量完善：固定对照夹具可复现性与 scripts/t02-metering-compare.mjs 离线对照工具测试。
// 全部为受控离线模拟数据；不调用模型、不联网、不读取真实 Host/账单；费用恒为 null/未知。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  compareMeasurements, parseDocument, aggregateRows, adaptQqRow, adaptLifeRow, formatTable, main,
  COVERAGE_QQ, COVERAGE_LIFE, COUNTER_FIELDS,
  SOURCE_QQ, SOURCE_LIFE, KIND_QQ, KIND_LIFE, GRANULARITY_QQ, GRANULARITY_LIFE, CROSS_SOURCE_UNPROVEN,
} from '../scripts/t02-metering-compare.mjs'
import { buildQqForegroundFixture, buildLifeJournalFixture, LIFE_ACCOUNT_TAG } from './helpers/t02-metering-scenarios.mjs'

const repo = fileURLToPath(new URL('..', import.meta.url))
const fixtureDir = join(repo, 'test', 'fixtures', 't02-metering')
const fixturePath = name => join(fixtureDir, name)
const script = join(repo, 'scripts', 't02-metering-compare.mjs')
const ID = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const qqObserved = (sample, input, output, read, write, extra = {}) => ({
  sample, coverage: COVERAGE_QQ, status: 'observed-delta', outcome: 'completed', generation: 1,
  usage: { uncachedInputTokens: input, outputTokens: output, cacheReadTokens: read, cacheWriteTokens: write, totalTokens: input + output + read + write },
  cost: null, costStatus: 'price-and-route-unverified', ...extra,
})
const lifeRow = (id, input, extra = {}) => ({
  at: '2026-12-29T02:00:00.000Z', invocationId: id, scene: 'interaction', result: 'completed',
  usageStatus: 'reported', coverage: COVERAGE_LIFE, accountTag: LIFE_ACCOUNT_TAG,
  tokenUsage: { inputTokens: input, cacheReadTokens: 1, cacheWriteTokens: 1, outputTokens: 1, totalTokens: input + 3 }, ...extra,
})
const qqGroup = result => result.groups[SOURCE_QQ]
const lifeGroup = result => result.groups[SOURCE_LIFE]
const readFixture = name => parseDocument(readFileSync(fixturePath(name), 'utf8'))

test('T02 固定夹具可复现：由真实计量器在受控模拟下生成的夹具与提交文件逐字节一致', () => {
  for (const variant of ['baseline', 'candidate']) {
    const qq = buildQqForegroundFixture(variant)
    assert.equal(readFileSync(fixturePath(`qq-foreground-${variant}.json`), 'utf8'), JSON.stringify(qq, null, 2) + '\n')
    assert.equal(qq.evidence, 'controlled-simulation')
    assert.match(qq.note, /受控离线模拟/)
    assert.ok(qq.rows.every(row => row.generation === 1), '固定夹具包含导出层模拟代际 scope')
    const life = buildLifeJournalFixture(variant)
    assert.equal(readFileSync(fixturePath(`life-journal-${variant}.jsonl`), 'utf8'), life.text)
    assert.equal(life.tag.length, 16)
    assert.ok(life.rows.every(row => row.coverage === COVERAGE_LIFE))
    assert.ok(life.rows.every(row => row.accountTag === LIFE_ACCOUNT_TAG), '固定夹具包含导出层模拟账号 scope')
  }
  for (const name of ['qq-foreground-baseline.json', 'qq-foreground-candidate.json', 'life-journal-baseline.jsonl', 'life-journal-candidate.jsonl']) {
    const text = readFileSync(fixturePath(name), 'utf8')
    assert.doesNotMatch(text, /PRIVATE_ACCOUNT|SIM_CHAT|SIM_ACCOUNT|synthetic body omitted|synthetic error text/)
  }
})

test('T02 QQ 前台固定对照：按来源分组、覆盖/未知/失败/重试/缓存/重置与已观测用量精确可复算', () => {
  const leftDoc = readFixture('qq-foreground-baseline.json')
  const rightDoc = readFixture('qq-foreground-candidate.json')
  const report = compareMeasurements(leftDoc, rightDoc, { labelLeft: 'QQ基线', labelRight: 'QQ候选' })
  const L = qqGroup(report.left), R = qqGroup(report.right), D = report.diff.groups[SOURCE_QQ]
  assert.equal(report.version, 2)
  assert.equal(report.simulated, true)
  assert.equal(report.cost.value, null)
  assert.equal(report.cost.status, 'unknown-not-estimated')
  assert.equal(report.grouping.crossSourceRule, CROSS_SOURCE_UNPROVEN)
  assert.deepEqual([L.source, L.kind, L.granularity], [SOURCE_QQ, KIND_QQ, GRANULARITY_QQ])
  assert.deepEqual([R.source, R.kind, R.granularity], [SOURCE_QQ, KIND_QQ, GRANULARITY_QQ])
  assert.equal(report.left.combined.allowed, false)
  assert.equal(report.left.combined.metrics, null)

  assert.deepEqual([L.inputRecords, L.invalidRecords, L.duplicateRecords, L.duplicateConflicts, L.dedupScopeUnknownRecords, L.uniqueSamples], [14, 0, 0, 0, 0, 14])
  assert.deepEqual([R.inputRecords, R.invalidRecords, R.duplicateRecords, R.duplicateConflicts, R.dedupScopeUnknownRecords, R.uniqueSamples], [15, 0, 0, 0, 0, 15])
  assert.equal(L.deterministic, true)
  assert.equal(R.deterministic, true)
  assert.deepEqual([L.coverage.observed, L.coverage.unknown], [6, 8])
  assert.deepEqual([R.coverage.observed, R.coverage.unknown], [7, 8])
  assert.equal(L.coverage.rate, 6 / 14)
  assert.equal(R.coverage.rate, 7 / 15)
  assert.deepEqual(L.statusCounts, {
    'observed-delta': 6, 'usage-not-reported': 1, 'projection-unavailable-or-reset': 3, 'projection-incomplete': 1,
    'ambiguous-event': 1, 'scope-changed': 1, 'interrupted': 1, 'unavailable-before-finish': 0,
  })
  assert.deepEqual(R.statusCounts, {
    'observed-delta': 7, 'usage-not-reported': 1, 'projection-unavailable-or-reset': 2, 'projection-incomplete': 1,
    'ambiguous-event': 1, 'scope-changed': 0, 'interrupted': 3, 'unavailable-before-finish': 0,
  })
  // scope-changed/interrupted 由 meter 以默认 outcome=unknown 结算；被新回合替换的 cancelled/error 不重复计入
  assert.deepEqual(L.outcomes, { completed: 10, cancelled: 1, error: 1, failed: 0, unknown: 2 })
  assert.deepEqual(R.outcomes, { completed: 11, cancelled: 0, error: 1, failed: 0, unknown: 3 })
  assert.equal(L.failures, 1)
  assert.equal(R.failures, 1)
  assert.equal(L.cancellations, 1)
  assert.equal(R.cancellations, 0)
  assert.deepEqual(L.observedUsage.totals, { uncachedInputTokens: 184, outputTokens: 42, cacheReadTokens: 48, cacheWriteTokens: 17, totalTokens: 291 })
  assert.deepEqual(R.observedUsage.totals, { uncachedInputTokens: 229, outputTokens: 55, cacheReadTokens: 44, cacheWriteTokens: 19, totalTokens: 347 })
  assert.deepEqual(L.cache, { read: { knownSamples: 6, unknownSamples: 0, total: 48 }, write: { knownSamples: 6, unknownSamples: 0, total: 17 }, bothKnownSamples: 6 })
  assert.deepEqual(R.cache, { read: { knownSamples: 7, unknownSamples: 0, total: 44 }, write: { knownSamples: 7, unknownSamples: 0, total: 19 }, bothKnownSamples: 7 })
  assert.equal(L.totalMismatchSamples, 0)
  assert.equal(R.totalMismatchSamples, 0)
  assert.ok(COUNTER_FIELDS.every(field => L.observedUsage.totalsCompleteness[field].complete && R.observedUsage.totalsCompleteness[field].complete))
  // 覆盖缺口存在：完整目标总消耗保持未知，不能把已观测样本量当成目标总量
  for (const group of [L, R]) {
    assert.equal(group.targetTotal.completeCoverage, false)
    assert.equal(group.targetTotal.status, 'unknown')
    assert.ok(COUNTER_FIELDS.every(field => group.targetTotal.value[field] === null))
    assert.ok(group.targetTotal.reasons.includes('coverage-gaps-unknown'))
  }

  assert.equal(D.deterministic, true)
  assert.equal(D.observed, 1)
  assert.equal(D.unknown, 0)
  assert.equal(D.coverageRate, 0.038095)
  assert.deepEqual(D.statuses, {
    'observed-delta': 1, 'usage-not-reported': 0, 'projection-unavailable-or-reset': -1, 'projection-incomplete': 0,
    'ambiguous-event': 0, 'scope-changed': -1, 'interrupted': 2, 'unavailable-before-finish': 0,
  })
  assert.equal(D.failures, 0)
  assert.equal(D.cancellations, -1)
  assert.equal(D.duplicateRecords, 0)
  assert.equal(D.cacheReadKnownSamples, 1)
  assert.equal(D.cacheWriteKnownSamples, 1)
  assert.deepEqual(D.observedUsage.totals, { uncachedInputTokens: 45, outputTokens: 13, cacheReadTokens: -4, cacheWriteTokens: 2, totalTokens: 56 })
  assert.equal(D.targetTotal.completeCoverage, false)
  assert.ok(COUNTER_FIELDS.every(field => D.targetTotal.value[field] === null))
  assert.equal(D.savings.value, null)
  assert.equal(D.savings.status, 'unknown-insufficient-coverage')
  assert.equal(D.cost, null)
  assert.equal(L.cost.value, null)
  assert.equal(R.cost.value, null)

  // 对照工具拒绝伪造费用：非 null cost 行记无效且不参与统计
  const withCost = structuredClone(leftDoc.rows)
  withCost[0].cost = 0.42
  const rejected = aggregateRows(withCost)
  assert.equal(rejected.invalidRecords, 1)
  assert.equal(rejected.invalidReasons['non-null-cost'], 1)
  const rejectedGroup = qqGroup(rejected)
  assert.equal(rejectedGroup.invalidRecords, 1)
  assert.equal(rejectedGroup.coverage.observed, 5)
  assert.equal(rejectedGroup.observedUsage.totals.totalTokens, 291 - 162)
  assert.equal(rejectedGroup.targetTotal.completeCoverage, false)
  assert.deepEqual(rejectedGroup.cost, { value: null, status: 'unknown-not-estimated', note: '未核对模型路由与价格，不输出或估算金额' })
})

test('T02 Life 后台固定对照：去重重试、缓存缺失未知、部分 usage 不计为完整合计或目标总消耗', () => {
  const leftDoc = readFixture('life-journal-baseline.jsonl')
  const rightDoc = readFixture('life-journal-candidate.jsonl')
  const report = compareMeasurements(leftDoc, rightDoc, { labelLeft: 'Life基线', labelRight: 'Life候选' })
  const L = lifeGroup(report.left), R = lifeGroup(report.right), D = report.diff.groups[SOURCE_LIFE]
  assert.deepEqual([L.source, L.kind, L.granularity], [SOURCE_LIFE, KIND_LIFE, GRANULARITY_LIFE])
  assert.deepEqual([L.inputRecords, L.invalidRecords, L.duplicateRecords, L.uniqueSamples], [8, 0, 0, 8])
  assert.deepEqual([R.inputRecords, R.invalidRecords, R.duplicateRecords, R.duplicateConflicts, R.uniqueSamples], [10, 0, 1, 0, 9])
  assert.deepEqual([L.coverage.observed, L.coverage.unknown, L.coverage.rate], [6, 2, 0.75])
  assert.equal(R.coverage.observed, 7)
  assert.equal(R.coverage.unknown, 2)
  assert.equal(R.coverage.rate, 7 / 9)
  assert.deepEqual(L.statusCounts, {
    'observed-delta': 6, 'usage-not-reported': 1, 'projection-unavailable-or-reset': 0, 'projection-incomplete': 0,
    'ambiguous-event': 0, 'scope-changed': 0, 'interrupted': 0, 'unavailable-before-finish': 1,
  })
  assert.deepEqual(R.statusCounts, {
    'observed-delta': 7, 'usage-not-reported': 0, 'projection-unavailable-or-reset': 0, 'projection-incomplete': 0,
    'ambiguous-event': 0, 'scope-changed': 0, 'interrupted': 0, 'unavailable-before-finish': 2,
  })
  assert.equal(L.failures, 2)
  assert.equal(R.failures, 3)
  assert.equal(L.totalMismatchSamples, 1)
  assert.equal(R.totalMismatchSamples, 1)
  // totalTokens 与四分量之和不一致（夹具含一例）使分组不确定；部分 usage 也保持未知，不得按完整确定值输出
  assert.equal(L.deterministic, false)
  assert.equal(R.deterministic, false)
  assert.ok(L.inconclusiveReasons.includes('usage-total-inconsistent'))
  assert.ok(R.inconclusiveReasons.includes('usage-total-inconsistent'))
  assert.deepEqual(L.observedUsage.totals, { uncachedInputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null })
  assert.deepEqual(R.observedUsage.totals, { uncachedInputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null })
  assert.deepEqual(L.observedUsage.totalsCompleteness.outputTokens, { knownSamples: 5, totalSamples: 6, complete: false })
  assert.deepEqual(R.observedUsage.totalsCompleteness.cacheWriteTokens, { knownSamples: 6, totalSamples: 7, complete: false })
  assert.deepEqual(R.observedUsage.totalsCompleteness.cacheReadTokens, { knownSamples: 7, totalSamples: 7, complete: false })
  assert.equal(L.cache.read.knownSamples, 5)
  assert.equal(R.cache.read.knownSamples, 7)
  assert.equal(L.cache.write.total, null)
  assert.equal(R.cache.write.total, null)
  assert.equal(R.cache.read.total, null)
  for (const group of [L, R]) {
    assert.equal(group.targetTotal.completeCoverage, false)
    assert.equal(group.targetTotal.status, 'unknown')
    assert.ok(COUNTER_FIELDS.every(field => group.targetTotal.value[field] === null))
  }

  assert.equal(D.duplicateRecords, 1)
  assert.equal(D.uniqueSamples, 1)
  assert.equal(D.observed, 1)
  assert.equal(D.unknown, 0)
  assert.equal(D.coverageRate, 0.027778)
  assert.equal(D.failures, 1)
  assert.equal(D.statuses['usage-not-reported'], -1)
  assert.equal(D.statuses['unavailable-before-finish'], 1)
  assert.equal(D.cacheReadKnownSamples, 2)
  assert.equal(D.cacheWriteKnownSamples, 0)
  assert.equal(D.deterministic, false)
  assert.deepEqual(D.observedUsage.totals, { uncachedInputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null })
  assert.equal(D.targetTotal.completeCoverage, false)
  assert.ok(COUNTER_FIELDS.every(field => D.targetTotal.value[field] === null))
  assert.equal(D.savings.value, null)
  assert.equal(D.savings.status, 'unknown-insufficient-coverage')
  assert.equal(D.totalMismatchSamples, 0)
  assert.equal(D.cost, null)
})

test('T02 对照相同输入时所有差异为零或未知，不产生正负偏差', () => {
  for (const [name, source] of [['qq-foreground-baseline.json', SOURCE_QQ], ['life-journal-baseline.jsonl', SOURCE_LIFE]]) {
    const doc = readFixture(name)
    const report = compareMeasurements(doc, doc)
    const L = report.left.groups[source], R = report.right.groups[source], D = report.diff.groups[source]
    for (const key of ['inputRecords', 'invalidRecords', 'duplicateRecords', 'duplicateConflicts', 'dedupScopeUnknownRecords', 'uniqueSamples', 'observed', 'unknown', 'coverageRate', 'failures', 'cancellations', 'cacheReadKnownSamples', 'cacheWriteKnownSamples', 'totalMismatchSamples']) {
      assert.equal(D[key], 0, key)
    }
    assert.ok(Object.values(D.statuses).every(value => value === 0))
    for (const field of COUNTER_FIELDS) {
      assert.equal(D.observedUsage.totals[field], L.observedUsage.totals[field] === null ? null : 0, field)
      assert.equal(D.targetTotal.value[field], L.targetTotal.value[field] === null ? null : 0, field)
    }
    assert.deepEqual(L.observedUsage, R.observedUsage)
    assert.deepEqual(L.targetTotal, R.targetTotal)
    assert.equal(D.cost, null)
    assert.equal(D.savings.value, null)
  }
})

test('T02 重试去重与冲突：相同事件键不重复计数；同键不同内容列出冲突且不计入确定结果', () => {
  const rows = [
    qqObserved(1, 10, 2, 3, 1),
    qqObserved(1, 10, 2, 3, 1), // 完全重复的导出记录
    qqObserved(1, 99, 9, 9, 9), // 同 sample 不同内容：冲突
    qqObserved(2, 5, 1, 0, 0),
    { coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'completed', usage: null, cost: null, generation: 1 }, // 无 sample，不去重
    { coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'completed', usage: null, cost: null, generation: 1 },
  ]
  const a = aggregateRows(rows)
  const G = qqGroup(a)
  assert.equal(G.inputRecords, 6)
  assert.equal(G.duplicateRecords, 2)
  assert.equal(G.duplicateConflicts, 1)
  assert.equal(G.conflictKeys.length, 1)
  assert.deepEqual(G.conflicts[0].values.map(value => value.usage.totalTokens), [16, 126])
  assert.equal(G.deterministic, false)
  assert.ok(G.inconclusiveReasons.includes('duplicate-conflict'))
  assert.equal(G.uniqueSamples, 3)
  assert.equal(G.identityMissingRecords, 2)
  assert.equal(G.coverage.observed, 1)
  assert.equal(G.coverage.unknown, 2)
  assert.equal(G.observedUsage.totals.totalTokens, null, '冲突存在时不输出确定合计')
  assert.equal(G.targetTotal.completeCoverage, false)
  assert.equal(G.targetTotal.value.totalTokens, null)

  const b = aggregateRows([lifeRow(ID(1), 10), lifeRow(ID(1), 10), lifeRow(ID(2), 5)])
  const B = lifeGroup(b)
  assert.equal(B.duplicateRecords, 1)
  assert.equal(B.duplicateConflicts, 0)
  assert.equal(B.uniqueSamples, 2)
  assert.equal(B.deterministic, true)
  assert.equal(B.observedUsage.totals.totalTokens, 21)
  assert.equal(B.observedUsage.totals.inputTokens, undefined, 'Life inputTokens 统一映射为 uncachedInputTokens')
  assert.equal(B.observedUsage.totals.uncachedInputTokens, 15)
  assert.equal(B.targetTotal.completeCoverage, true)
  assert.equal(B.targetTotal.value.totalTokens, 21)
})

test('T02 输入校验：非法状态/usage/费用/coverage/解析失败按原因计数并排除，不抛错、不伪造值', () => {
  const bad = [
    { coverage: COVERAGE_QQ, status: 'observed-delta', outcome: 'completed', usage: { uncachedInputTokens: 1, outputTokens: 1, cacheReadTokens: 1, cacheWriteTokens: 1, totalTokens: 5 }, cost: null }, // total 不一致
    { coverage: COVERAGE_QQ, status: 'observed-delta', outcome: 'completed', usage: { uncachedInputTokens: 1, outputTokens: 1, cacheReadTokens: 1 }, cost: null }, // 缺缓存写
    { coverage: COVERAGE_QQ, status: 'observed-delta', outcome: 'completed', usage: null, cost: null }, // 缺 usage
    { coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'completed', usage: { uncachedInputTokens: 1 }, cost: null }, // 未知状态带 usage
    { coverage: COVERAGE_QQ, status: 'made-up-status', outcome: 'completed', usage: null, cost: null },
    { coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'made-up', usage: null, cost: null },
    { coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'completed', usage: null, cost: 1 },
    { coverage: 'unknown-coverage', status: 'observed-delta', usage: null },
    { coverage: COVERAGE_LIFE, result: 'completed', usageStatus: 'reported', tokenUsage: 'not-reported' },
    { coverage: COVERAGE_LIFE, result: 'completed', usageStatus: 'reported', tokenUsage: { inputTokens: -1, outputTokens: '2' } },
    { coverage: COVERAGE_LIFE, result: 'completed', usageStatus: 'reported', tokenUsage: { inputTokens: null } },
    { coverage: COVERAGE_LIFE, result: 'completed', usageStatus: 'unknown', tokenUsage: 'not-reported' },
    { coverage: COVERAGE_LIFE, result: 'exploded', usageStatus: 'not-reported' },
    { coverage: COVERAGE_LIFE, result: 'completed', usageStatus: 'not-reported', tokenUsage: { inputTokens: 1 } },
    { coverage: COVERAGE_LIFE, result: 'failed', usageStatus: 'unavailable-before-finish', tokenUsage: 'not-reported', cost: null, costStatus: 'estimated-usd' },
    null,
    'not-an-object',
  ]
  const a = aggregateRows(bad)
  assert.equal(a.inputRecords, bad.length)
  assert.equal(a.uniqueSamples, undefined, '不提供跨来源合计字段')
  assert.equal(a.invalidRecords, bad.length)
  assert.equal(a.groups[SOURCE_QQ].uniqueSamples, 0)
  assert.equal(a.groups[SOURCE_QQ].invalidRecords, 7)
  assert.equal(a.groups[SOURCE_LIFE].uniqueSamples, 0)
  assert.equal(a.groups[SOURCE_LIFE].invalidRecords, 7)
  assert.equal(a.groups[SOURCE_QQ].coverage.rate, null, '没有有效样本时覆盖率未知，而不是 0')
  assert.equal(a.groups[SOURCE_QQ].observedUsage.totals.totalTokens, null)

  // 缺少/非法 sample（QQ）或 invocationId（Life）只是没有去重键，不会使记录本身无效，也不会互相去重
  const noKey = [
    { coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'completed', usage: null, cost: null, generation: 1, sample: -1 },
    { coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'completed', usage: null, cost: null, generation: 1, sample: -1 },
  ]
  const nk = aggregateRows(noKey)
  const NK = qqGroup(nk)
  assert.equal(nk.invalidRecords, 0)
  assert.equal(NK.uniqueSamples, 2)
  assert.equal(NK.duplicateRecords, 0)
  assert.equal(NK.identityMissingRecords, 2)
  assert.deepEqual(a.invalidReasons, {
    'usage-inconsistent': 1, 'malformed-usage': 2, 'missing-usage': 1, 'usage-on-unknown-status': 1,
    'unknown-status': 1, 'unknown-outcome': 1, 'non-null-cost': 2, 'unsupported-coverage': 1,
    'usage-status-inconsistent': 2, 'empty-reported-usage': 1, 'unknown-usage-status': 1,
    'unknown-result': 1, 'not-object': 2,
  })
  assert.deepEqual(a.groups[SOURCE_QQ].observedUsage.totals, { uncachedInputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null })
  assert.deepEqual(a.groups[SOURCE_LIFE].observedUsage.totals, { uncachedInputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null })

  // 解析：JSON 数组、wrapper、单行对象、已知 kind/version；空文档/未知 kind/错误版本/坏行/未知结构均明确抛错
  assert.equal(parseDocument('[{"coverage":"x"}]').rows.length, 1)
  assert.equal(parseDocument('{"rows":[{"a":1}]}').rows.length, 1)
  assert.equal(parseDocument('{"records":[{"a":1}]}').rows.length, 1)
  assert.equal(parseDocument('{"samples":[{"a":1}]}').rows.length, 1)
  assert.equal(parseDocument('{"coverage":"x","a":1}').rows.length, 1)
  assert.deepEqual(parseDocument('{"kind":"qq-foreground-usage","schema":1,"rows":[]}'), { rows: [], unparsedLines: 0 })
  assert.throws(() => parseDocument(''), /计量文档为空/)
  assert.throws(() => parseDocument('{"kind":"unknown-kind","schema":1,"rows":[]}'), /不支持的计量文档 kind/)
  assert.throws(() => parseDocument('{"kind":"qq-foreground-usage","rows":[]}'), /缺少 schema\/version/)
  assert.throws(() => parseDocument('{"kind":"qq-foreground-usage","schema":2,"rows":[]}'), /不支持的计量文档版本/)
  assert.throws(() => parseDocument('{"hello":"world"}'), /不支持的 JSON 计量文档/)
  assert.throws(() => parseDocument('{"rows":"not-array"}'), /不支持的 JSON 计量文档/)
  const jsonl = parseDocument('{"coverage":"x"}\n\n{"coverage":"y"}\n')
  assert.equal(jsonl.rows.length, 2)
  assert.equal(jsonl.unparsedLines, 0)
  assert.throws(() => parseDocument('{"coverage":"x"}\nnot-json\n'), /第 2 行解析失败/)
  assert.throws(() => parseDocument('123\n'), /第 1 行结构非法/)

  // 直接调用适配器
  const adaptedQq = adaptQqRow(qqObserved(9, 1, 1, 0, 0))
  assert.equal(adaptedQq.sample.status, 'observed-delta')
  assert.deepEqual([adaptedQq.sample.source, adaptedQq.sample.kind, adaptedQq.sample.granularity], [SOURCE_QQ, KIND_QQ, GRANULARITY_QQ])
  assert.equal(adaptedQq.sample.eventKey, 'qq-foreground|generation=1|sample=9')
  const adaptedLife = adaptLifeRow(lifeRow(ID(1).toUpperCase(), 1))
  assert.equal(adaptedLife.sample.eventKey, `life-journal|accountTag=${LIFE_ACCOUNT_TAG}|invocationId=${ID(1)}`)
  const unavailableLife = adaptLifeRow({ coverage: COVERAGE_LIFE, result: 'failed', usageStatus: 'unavailable-before-finish' })
  assert.equal(unavailableLife.sample.status, 'unavailable-before-finish')
  assert.equal(unavailableLife.sample.outcome, 'failed')
  assert.equal(unavailableLife.sample.usage, null)
  assert.equal(unavailableLife.sample.eventKey, null)
  assert.equal(unavailableLife.sample.dedupScopeStatus, 'missing')
})

test('T02 对照输出只含聚合量：不回显原始行、账号、会话或正文，不含任何金额字段', () => {
  const rows = [
    qqObserved(1, 11, 3, 2, 1, { chat: 'RAW_CHAT_CANARY', account: 'RAW_ACCOUNT_CANARY', sessionId: 'RAW_SESSION_CANARY', text: 'RAW_TEXT_CANARY' }),
    { coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'completed', usage: null, cost: null, generation: 1, chat: 'RAW_CHAT_CANARY_2' },
    { ...lifeRow(ID(1), 4), prompt: 'RAW_PROMPT_CANARY', reply: 'RAW_REPLY_CANARY' },
  ]
  const report = compareMeasurements({ rows }, { rows: [qqObserved(2, 8, 2, 1, 1)] })
  const serialized = JSON.stringify(report)
  for (const canary of ['RAW_CHAT_CANARY', 'RAW_ACCOUNT_CANARY', 'RAW_SESSION_CANARY', 'RAW_TEXT_CANARY', 'RAW_PROMPT_CANARY', 'RAW_REPLY_CANARY']) {
    assert.equal(serialized.includes(canary), false, '聚合结果泄漏 ' + canary)
  }
  assert.equal(Object.hasOwn(report.left, 'rows'), false)
  assert.equal(Object.hasOwn(report.right, 'rows'), false)
  assert.equal(report.cost.value, null)
  assert.equal(report.left.groups[SOURCE_QQ].cost.value, null)
  assert.equal(report.left.groups[SOURCE_LIFE].cost.value, null)
  assert.equal(report.diff.groups[SOURCE_QQ].cost, null)
  assert.equal(/usd|cny|amount|priceUsd|estimatedCost/i.test(serialized), false, '不得出现金额/估价字段')
  const table = formatTable(report)
  for (const canary of ['RAW_CHAT_CANARY', 'RAW_PROMPT_CANARY', 'RAW_REPLY_CANARY']) assert.equal(table.includes(canary), false)
  assert.match(table, /费用\(不估算\)/)
  assert.match(table, /受控模拟，非真实 Host\/账单/)
  assert.match(table, /来源：qq-foreground/)
  assert.match(table, /来源：life-journal/)
  assert.match(table, /跨来源合计/)
  assert.match(table, /不可合计\/未证明不重叠/)
})

test('T02 CLI：离线运行固定夹具，JSON 与表格输出一致；非法输入/未知格式退出码 2；不读取网络或模型', () => {
  const run = args => spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8' })
  const left = fixturePath('qq-foreground-baseline.json')
  const right = fixturePath('qq-foreground-candidate.json')
  const json = run([left, right, '--format', 'json', '--label-left', '基线', '--label-right', '候选'])
  assert.equal(json.status, 0, json.stderr)
  const report = JSON.parse(json.stdout)
  assert.equal(report.kind, 't02-metering-compare')
  assert.equal(report.left.label, '基线')
  assert.equal(report.right.label, '候选')
  assert.equal(report.left.groups[SOURCE_QQ].coverage.observed, 6)
  assert.equal(report.right.groups[SOURCE_QQ].coverage.observed, 7)
  assert.equal(report.diff.groups[SOURCE_QQ].observedUsage.totals.totalTokens, 56)
  assert.equal(report.diff.groups[SOURCE_QQ].targetTotal.value.totalTokens, null)
  assert.equal(report.cost.value, null)
  assert.equal(report.diff.groups[SOURCE_QQ].cost, null)

  const table = run([left, right])
  assert.equal(table.status, 0, table.stderr)
  assert.match(table.stdout, /T02 计量对照表/)
  assert.match(table.stdout, /费用\(不估算\)\s*\|\s*未知\s*\|\s*未知\s*\|\s*不适用/)
  assert.match(table.stdout, /已观测样本 totalTokens\(仅含回执样本\)\s*\|\s*291\s*\|\s*347\s*\|\s*\+56/)
  assert.match(table.stdout, /完整目标总消耗 totalTokens\(未完整覆盖则未知\)\s*\|\s*未知\s*\|\s*未知\s*\|\s*未知/)
  assert.match(table.stdout, /── 来源：qq-foreground ｜ kind：qq-foreground-turn-sample ｜ 粒度：per-turn-projection-delta ──/)
  assert.equal(table.stdout.includes('"usage"'), false)
  assert.equal(table.stdout.includes(fixtureDir), false, '表格只显示文件名标签，不输出绝对路径')

  const life = run([fixturePath('life-journal-baseline.jsonl'), fixturePath('life-journal-candidate.jsonl'), '--format', 'json'])
  assert.equal(life.status, 0, life.stderr)
  const lifeReport = JSON.parse(life.stdout)
  assert.equal(lifeReport.diff.groups[SOURCE_LIFE].duplicateRecords, 1)
  assert.equal(lifeReport.left.groups[SOURCE_LIFE].observedUsage.totals.totalTokens, null)
  assert.equal(lifeReport.right.groups[SOURCE_LIFE].observedUsage.totals.cacheWriteTokens, null)
  assert.equal(lifeReport.right.groups[SOURCE_LIFE].observedUsage.totals.cacheReadTokens, null)
  assert.equal(lifeReport.right.groups[SOURCE_LIFE].cache.read.knownSamples, 7)
  assert.equal(lifeReport.right.groups[SOURCE_LIFE].deterministic, false)

  assert.equal(run(['--help']).status, 0)
  assert.equal(run([]).status, 2)
  assert.equal(run([left]).status, 2)
  assert.equal(run([left, right, '--format', 'xml']).status, 2)
  assert.equal(run([left, right, '--bogus']).status, 2)
  assert.equal(run([left, right, '--format']).status, 2)
  assert.equal(run([left, right, '--left-proof']).status, 2)
  assert.equal(run([left, join(tmpdir(), 'definitely-missing-t02-fixture.json')]).status, 2)

  const dir = mkdtempSync(join(tmpdir(), 't02-compare-cli-'))
  try {
    const junk = join(dir, 'junk.json')
    writeFileSync(junk, '{"hello":"world"}')
    const bad = run([junk, right])
    assert.equal(bad.status, 2)
    assert.match(bad.stderr, /计量对照失败/)
    assert.match(bad.stderr, /不支持的 JSON 计量文档/)

    const unknownKind = run([fixturePath('counterexample-unknown-kind.json'), right])
    assert.equal(unknownKind.status, 2)
    assert.match(unknownKind.stderr, /不支持的计量文档 kind/)

    const badVersion = run([fixturePath('counterexample-bad-version.json'), right])
    assert.equal(badVersion.status, 2)
    assert.match(badVersion.stderr, /不支持的计量文档版本/)

    const wrongExt = join(dir, 'notes.txt')
    writeFileSync(wrongExt, readFileSync(left, 'utf8'))
    const wrongType = run([wrongExt, right])
    assert.equal(wrongType.status, 2)
    assert.match(wrongType.stderr, /不支持的计量文件类型/)

    const empty = join(dir, 'empty.json')
    writeFileSync(empty, '   \n')
    const emptyRun = run([empty, right])
    assert.equal(emptyRun.status, 2)
    assert.match(emptyRun.stderr, /计量文档为空/)

    const malformed = join(dir, 'bad.jsonl')
    writeFileSync(malformed, '{"coverage":"x"}\nnot-json\n')
    const malformedRun = run([malformed, right])
    assert.equal(malformedRun.status, 2)
    assert.match(malformedRun.stderr, /第 2 行解析失败/)

    const badProof = join(dir, 'bad-proof.json')
    writeFileSync(badProof, '{not-json')
    const badProofRun = run([left, right, '--left-proof', badProof])
    assert.equal(badProofRun.status, 2)
    assert.match(badProofRun.stderr, /不重叠证明文件解析失败/)

    // 表格式与进程内 main 的返回码一致
    const original = console.log
    const lines = []
    console.log = (...args) => lines.push(args.join(' '))
    let code
    try { code = main([left, right]) } finally { console.log = original }
    assert.equal(code, 0)
    assert.equal(lines.join('\n').trimEnd(), table.stdout.trimEnd())
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('T02 验收反例1：QQ 12 + Life 12 不得直接合计为 24；跨来源仅在显式提供并验证不重叠证明后允许', () => {
  const mixedDoc = readFixture('counterexample-mixed-12-12.jsonl')
  const run = args => spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8' })
  const mixedPath = fixturePath('counterexample-mixed-12-12.jsonl')
  const proofPath = fixturePath('non-overlap-proof-valid.json')
  const proof = JSON.parse(readFileSync(proofPath, 'utf8'))

  const agg = aggregateRows(mixedDoc.rows)
  assert.deepEqual([...agg.sources].sort(), [SOURCE_LIFE, SOURCE_QQ].sort())
  assert.equal(qqGroup(agg).observedUsage.totals.totalTokens, 12)
  assert.equal(lifeGroup(agg).observedUsage.totals.totalTokens, 12)
  assert.equal(qqGroup(agg).source, SOURCE_QQ)
  assert.equal(lifeGroup(agg).source, SOURCE_LIFE)
  assert.equal(agg.combined.allowed, false)
  assert.equal(agg.combined.status, CROSS_SOURCE_UNPROVEN)
  assert.equal(agg.combined.metrics, null)
  assert.equal(JSON.stringify(agg).includes('"24"'), false, '未经证明不得出现跨来源合计 24')

  const report = compareMeasurements(mixedDoc, mixedDoc, { labelLeft: '混合左', labelRight: '混合右' })
  assert.equal(report.diff.groups[SOURCE_QQ].observedUsage.totals.totalTokens, 0)
  assert.equal(report.diff.groups[SOURCE_LIFE].observedUsage.totals.totalTokens, 0)
  assert.equal(report.diff.crossSource.allowed, false)
  assert.equal(report.diff.crossSource.status, CROSS_SOURCE_UNPROVEN)
  assert.equal(report.diff.crossSource.diff, null)
  assert.equal(JSON.stringify(report.diff.crossSource).includes('"24"'), false)

  const cliNoProof = run([mixedPath, mixedPath, '--format', 'json'])
  assert.equal(cliNoProof.status, 0, cliNoProof.stderr)
  const cliReport = JSON.parse(cliNoProof.stdout)
  assert.equal(cliReport.left.combined.allowed, false)
  assert.equal(cliReport.left.combined.metrics, null)
  assert.equal(cliReport.left.combined.status, CROSS_SOURCE_UNPROVEN)
  assert.equal(cliReport.diff.crossSource.status, CROSS_SOURCE_UNPROVEN)
  const cliTable = run([mixedPath, mixedPath])
  assert.equal(cliTable.status, 0, cliTable.stderr)
  assert.match(cliTable.stdout, /不可合计\/未证明不重叠/)

  // 显式提供并通过校验的声明性不重叠证明后，才允许跨来源合并（24 仅在此时出现）
  const withProof = aggregateRows(mixedDoc.rows, { nonOverlapProof: proof })
  assert.equal(withProof.combined.allowed, true)
  assert.equal(withProof.combined.metrics.uniqueSamples, 2)
  assert.equal(withProof.combined.metrics.observedUsage.totals.totalTokens, 24)
  assert.equal(withProof.combined.proof.method, proof.method)
  const reportWithProof = compareMeasurements(mixedDoc, mixedDoc, { leftProof: proof, rightProof: proof })
  assert.equal(reportWithProof.diff.crossSource.allowed, true)
  assert.equal(reportWithProof.diff.crossSource.diff.observedUsage.totals.totalTokens, 0)
  assert.equal(reportWithProof.diff.crossSource.diff.targetTotal.completeCoverage, true)
  const cliWithProof = run([mixedPath, mixedPath, '--format', 'json', '--left-proof', proofPath, '--right-proof', proofPath])
  assert.equal(cliWithProof.status, 0, cliWithProof.stderr)
  assert.equal(JSON.parse(cliWithProof.stdout).diff.crossSource.allowed, true)

  // 不完整/来源不匹配的证明仍不可合计
  const badProofMissing = { ...proof }
  delete badProofMissing.method
  const denied = aggregateRows(mixedDoc.rows, { nonOverlapProof: badProofMissing })
  assert.equal(denied.combined.allowed, false)
  assert.equal(denied.combined.status, CROSS_SOURCE_UNPROVEN)
  assert.ok(denied.combined.proofErrors.includes('method-missing'))
  assert.equal(denied.combined.metrics, null)
  const badProofSources = aggregateRows(mixedDoc.rows, { nonOverlapProof: { ...proof, sources: [SOURCE_QQ] } })
  assert.equal(badProofSources.combined.allowed, false)
  assert.ok(badProofSources.combined.proofErrors.includes('sources-mismatch'))
  assert.equal(badProofSources.combined.metrics, null)
  const oneSideProof = compareMeasurements(mixedDoc, mixedDoc, { leftProof: proof })
  assert.equal(oneSideProof.diff.crossSource.allowed, false)
  assert.equal(oneSideProof.diff.crossSource.status, CROSS_SOURCE_UNPROVEN)
})

test('T02 验收反例2：去重限定来源+有效代际/作用域；跨代际/跨来源同 id 不互相去重；缺失/无效代际排除出确定结论', () => {
  const doc = readFixture('counterexample-cross-scope.jsonl')
  const agg = aggregateRows(doc.rows)
  const qq = qqGroup(agg), life = lifeGroup(agg)
  assert.deepEqual([qq.inputRecords, qq.duplicateRecords, qq.duplicateConflicts, qq.dedupScopeUnknownRecords, qq.uniqueSamples], [2, 0, 0, 0, 2])
  assert.deepEqual([life.inputRecords, life.duplicateRecords, life.duplicateConflicts, life.dedupScopeUnknownRecords, life.uniqueSamples], [2, 0, 0, 0, 2])
  assert.equal(qq.observedUsage.totals.totalTokens, 24)
  assert.equal(life.observedUsage.totals.totalTokens, 24)
  assert.equal(qq.deterministic, true)
  assert.equal(life.deterministic, true)

  // 同来源同代际重复仍去重
  const same = aggregateRows([qqObserved(1, 12, 0, 0, 0), qqObserved(1, 12, 0, 0, 0)])
  const sameQq = qqGroup(same)
  assert.equal(sameQq.duplicateRecords, 1)
  assert.equal(sameQq.duplicateConflicts, 0)
  assert.equal(sameQq.uniqueSamples, 1)
  assert.equal(sameQq.observedUsage.totals.totalTokens, 12)

  // 缺失或非法代际的记录标为作用域未知并排除出确定去重/合计结论（不计为非法记录，但不纳入确定样本）
  const missingDoc = readFixture('counterexample-missing-generation.json')
  const missingAgg = aggregateRows(missingDoc.rows)
  const missingQq = qqGroup(missingAgg)
  assert.equal(missingAgg.invalidRecords, 0)
  assert.equal(missingQq.dedupScopeUnknownRecords, 2)
  assert.deepEqual(missingQq.dedupScopeUnknownReasons, { invalid: 1, missing: 1 })
  assert.equal(missingQq.uniqueSamples, 0)
  assert.equal(missingQq.coverage.observed, 0)
  assert.equal(missingQq.coverage.unknown, 0)
  assert.equal(missingQq.coverage.rate, null)
  assert.equal(missingQq.deterministic, false)
  assert.ok(missingQq.inconclusiveReasons.includes('dedup-scope-unknown'))
  assert.equal(missingQq.observedUsage.totals.totalTokens, null)
  assert.equal(missingQq.targetTotal.completeCoverage, false)
  assert.equal(missingQq.targetTotal.value.totalTokens, null)
})

test('T02 验收反例3：同键数值冲突 12/22 列出冲突键与值，不采用先到值、不计入确定总数或对比结论', () => {
  const doc = readFixture('counterexample-conflict-12-22.json')
  const agg = aggregateRows(doc.rows)
  const group = qqGroup(agg)
  assert.equal(group.duplicateRecords, 1)
  assert.equal(group.duplicateConflicts, 1)
  assert.equal(group.conflictKeys.length, 1)
  assert.match(group.conflictKeys[0], /^qq-foreground\|generation=1\|sample=1$/)
  const conflict = group.conflicts[0]
  assert.equal(conflict.source, SOURCE_QQ)
  assert.equal(conflict.kind, KIND_QQ)
  assert.equal(conflict.granularity, GRANULARITY_QQ)
  assert.deepEqual(conflict.values.map(value => value.usage.totalTokens), [12, 22])
  assert.equal(group.deterministic, false)
  assert.ok(group.inconclusiveReasons.includes('duplicate-conflict'))
  assert.equal(group.uniqueSamples, 0)
  assert.equal(group.coverage.observed, 0)
  assert.equal(group.coverage.unknown, 0)
  assert.notEqual(group.observedUsage.totals.totalTokens, 12, '不得把先到的 12 当成确定值')
  assert.equal(group.observedUsage.totals.totalTokens, null)
  assert.equal(group.targetTotal.value.totalTokens, null)
  assert.equal(group.targetTotal.completeCoverage, false)

  const report = compareMeasurements(doc, doc)
  const D = report.diff.groups[SOURCE_QQ]
  assert.equal(D.deterministic, false)
  assert.equal(D.duplicateConflicts, 0, '两侧各有同一冲突键，计数差为 0 但确定性仍为否')
  assert.equal(D.observedUsage.totals.totalTokens, null)
  assert.equal(D.targetTotal.value.totalTokens, null)
  assert.equal(D.savings.value, null)
  assert.equal(qqGroup(report.left).observedUsage.totals.totalTokens, null)
  const table = formatTable(report)
  assert.match(table, /冲突键与值/)
  assert.match(table, /qq-foreground\|generation=1\|sample=1/)
  assert.match(table, /12/)
  assert.match(table, /22/)

  // 即使另有有效样本，冲突键值仍被排除且整个分组不输出确定合计（不会把 12 或 22 计入）
  const withOther = aggregateRows([...doc.rows, qqObserved(2, 5, 1, 0, 0)])
  const otherGroup = qqGroup(withOther)
  assert.equal(otherGroup.uniqueSamples, 1)
  assert.equal(otherGroup.duplicateConflicts, 1)
  assert.equal(otherGroup.observedUsage.totals.totalTokens, null)
  assert.equal(otherGroup.observedUsage.totals.uncachedInputTokens, null)
  assert.equal(otherGroup.deterministic, false)
})

test('T02 验收反例4：未知 kind/版本/结构/文件类型明确报错（非零退出/抛错），不静默解析为零记录', () => {
  const run = args => spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8' })
  const unknownKindFile = fixturePath('counterexample-unknown-kind.json')
  assert.throws(
    () => parseDocument(readFileSync(unknownKindFile, 'utf8')),
    error => /不支持的计量文档 kind/.test(error.message) && !error.message.includes('unknown-metering-export'),
  )
  assert.throws(() => parseDocument(readFileSync(fixturePath('counterexample-bad-version.json'), 'utf8')), /不支持的计量文档版本/)
  const right = fixturePath('qq-foreground-candidate.json')
  const cliUnknown = run([unknownKindFile, right])
  assert.equal(cliUnknown.status, 2)
  assert.match(cliUnknown.stderr, /计量对照失败/)
  assert.match(cliUnknown.stderr, /不支持的计量文档 kind/)
  assert.equal(cliUnknown.stderr.includes('unknown-metering-export'), false, 'CLI stderr 不回显未知 kind 原值')
  assert.equal(cliUnknown.stdout.trim(), '', '错误文档不得输出零记录对照表')
  const cliBadVersion = run([fixturePath('counterexample-bad-version.json'), right])
  assert.equal(cliBadVersion.status, 2)
  assert.match(cliBadVersion.stderr, /不支持的计量文档版本/)
  const dir = mkdtempSync(join(tmpdir(), 't02-compare-format-'))
  try {
    const cases = [
      ['unknown.txt', readFileSync(fixturePath('qq-foreground-baseline.json'), 'utf8'), /不支持的计量文件类型/],
      ['empty.json', '', /计量文档为空/],
      ['bad-structure.json', '{"rows":"not-array"}', /不支持的 JSON 计量文档/],
      ['bad-kind.json', '{"kind":"mystery","version":1,"rows":[]}', /不支持的计量文档 kind/],
      ['bad-version.json', '{"kind":"qq-foreground-usage","schema":0,"rows":[]}', /不支持的计量文档版本/],
      ['malformed.jsonl', 'not-json\n', /第 1 行解析失败/],
      ['non-object.jsonl', '123\n', /第 1 行结构非法/],
    ]
    for (const [name, content, pattern] of cases) {
      const file = join(dir, name)
      writeFileSync(file, content)
      const result = run([file, right])
      assert.equal(result.status, 2, name)
      assert.match(result.stderr, pattern, name)
      assert.equal(result.stdout.trim(), '', name)
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('T02 验收反例5：区分已观测样本用量与完整目标总消耗；缺口未知不计为 0，不宣称 complete total/节省', () => {
  const doc = readFixture('counterexample-observed-vs-target.json')
  const agg = aggregateRows(doc.rows)
  const group = qqGroup(agg)
  assert.deepEqual([group.coverage.observed, group.coverage.unknown, group.coverage.rate], [1, 1, 0.5])
  assert.equal(group.observedUsage.basis, 'observed-only-samples-with-receipt')
  assert.equal(group.observedUsage.samples, 1)
  assert.equal(group.observedUsage.totals.totalTokens, 12)
  assert.deepEqual(group.observedUsage.totalsCompleteness.totalTokens, { knownSamples: 1, totalSamples: 1, complete: true })
  assert.equal(group.statusCounts['usage-not-reported'], 1)
  assert.equal(group.targetTotal.status, 'unknown')
  assert.equal(group.targetTotal.completeCoverage, false)
  assert.equal(group.targetTotal.value.totalTokens, null)
  assert.ok(group.targetTotal.reasons.includes('coverage-gaps-unknown'))
  assert.equal(group.cost.value, null)

  const report = compareMeasurements(doc, doc)
  const D = report.diff.groups[SOURCE_QQ]
  assert.equal(D.observedUsage.basis, 'observed-only-samples-with-receipt')
  assert.equal(D.observedUsage.totals.totalTokens, 0)
  assert.equal(D.targetTotal.completeCoverage, false)
  assert.equal(D.targetTotal.value.totalTokens, null)
  assert.equal(D.savings.value, null)
  assert.equal(D.savings.status, 'unknown-insufficient-coverage')
  const table = formatTable(report)
  assert.match(table, /已观测样本 totalTokens\(仅含回执样本\)\s*\|\s*12\s*\|\s*12\s*\|\s*0/)
  assert.match(table, /完整目标总消耗 totalTokens\(未完整覆盖则未知\)\s*\|\s*未知\s*\|\s*未知\s*\|\s*未知/)
  assert.match(table, /节省\/净变化\(不估算，无账单证据\)\s*\|\s*未知\s*\|\s*未知\s*\|\s*未知\(覆盖不足\)/)

  // 全部样本均有完整回执时可标注完整覆盖（仅该分组），但没有任何账单证据故节省仍为未知
  const fullLeft = aggregateRows([qqObserved(1, 12, 0, 0, 0)])
  const fullRight = aggregateRows([qqObserved(1, 24, 0, 0, 0)])
  const FL = qqGroup(fullLeft), FR = qqGroup(fullRight)
  assert.equal(FL.targetTotal.completeCoverage, true)
  assert.equal(FL.targetTotal.status, 'complete-coverage')
  assert.equal(FL.targetTotal.value.totalTokens, 12)
  assert.equal(FR.targetTotal.value.totalTokens, 24)
  const fullReport = compareMeasurements({ rows: [qqObserved(1, 12, 0, 0, 0)] }, { rows: [qqObserved(1, 24, 0, 0, 0)] })
  const FD = fullReport.diff.groups[SOURCE_QQ]
  assert.equal(FD.targetTotal.completeCoverage, true)
  assert.equal(FD.targetTotal.value.totalTokens, 12)
  assert.equal(FD.savings.value, null)
  assert.equal(FD.savings.status, 'unknown-no-billing-evidence')
  assert.equal(fullReport.cost.value, null)
})
