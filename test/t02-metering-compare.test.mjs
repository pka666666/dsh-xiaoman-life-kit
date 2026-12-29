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
} from '../scripts/t02-metering-compare.mjs'
import { buildQqForegroundFixture, buildLifeJournalFixture } from './helpers/t02-metering-scenarios.mjs'

const repo = fileURLToPath(new URL('..', import.meta.url))
const fixtureDir = join(repo, 'test', 'fixtures', 't02-metering')
const fixturePath = name => join(fixtureDir, name)
const script = join(repo, 'scripts', 't02-metering-compare.mjs')
const ID = n => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const qqObserved = (sample, input, output, read, write, extra = {}) => ({
  sample, coverage: COVERAGE_QQ, status: 'observed-delta', outcome: 'completed',
  usage: { uncachedInputTokens: input, outputTokens: output, cacheReadTokens: read, cacheWriteTokens: write, totalTokens: input + output + read + write },
  cost: null, costStatus: 'price-and-route-unverified', ...extra,
})

test('T02 固定夹具可复现：由真实计量器在受控模拟下生成的夹具与提交文件逐字节一致', () => {
  for (const variant of ['baseline', 'candidate']) {
    const qq = buildQqForegroundFixture(variant)
    assert.equal(readFileSync(fixturePath(`qq-foreground-${variant}.json`), 'utf8'), JSON.stringify(qq, null, 2) + '\n')
    assert.equal(qq.evidence, 'controlled-simulation')
    assert.match(qq.note, /受控离线模拟/)
    const life = buildLifeJournalFixture(variant)
    assert.equal(readFileSync(fixturePath(`life-journal-${variant}.jsonl`), 'utf8'), life.text)
    assert.equal(life.tag.length, 16)
    assert.ok(life.rows.every(row => row.coverage === COVERAGE_LIFE))
  }
  for (const name of ['qq-foreground-baseline.json', 'qq-foreground-candidate.json', 'life-journal-baseline.jsonl', 'life-journal-candidate.jsonl']) {
    const text = readFileSync(fixturePath(name), 'utf8')
    assert.doesNotMatch(text, /PRIVATE_ACCOUNT|SIM_CHAT|SIM_ACCOUNT|synthetic body omitted|synthetic error text/)
  }
})

test('T02 QQ 前台固定对照：覆盖/未知/失败/重试/缓存/重置与总计差异精确可复算', () => {
  const leftDoc = parseDocument(readFileSync(fixturePath('qq-foreground-baseline.json'), 'utf8'))
  const rightDoc = parseDocument(readFileSync(fixturePath('qq-foreground-candidate.json'), 'utf8'))
  const report = compareMeasurements(leftDoc, rightDoc, { labelLeft: 'QQ基线', labelRight: 'QQ候选' })
  const { left: L, right: R, diff: D } = report
  assert.equal(report.cost.value, null)
  assert.equal(report.cost.status, 'unknown-not-estimated')
  assert.equal(L.evidence ?? report.evidence, 'controlled-offline-aggregate-only')

  assert.deepEqual([L.inputRecords, L.invalidRecords, L.unparsedLines, L.duplicateRecords, L.duplicateConflicts, L.uniqueSamples], [14, 0, 0, 0, 0, 14])
  assert.deepEqual([R.inputRecords, R.invalidRecords, R.unparsedLines, R.duplicateRecords, R.duplicateConflicts, R.uniqueSamples], [15, 0, 0, 0, 0, 15])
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
  assert.deepEqual(L.totals, { uncachedInputTokens: 184, outputTokens: 42, cacheReadTokens: 48, cacheWriteTokens: 17, totalTokens: 291 })
  assert.deepEqual(R.totals, { uncachedInputTokens: 229, outputTokens: 55, cacheReadTokens: 44, cacheWriteTokens: 19, totalTokens: 347 })
  assert.deepEqual(L.cache, { read: { knownSamples: 6, unknownSamples: 0, total: 48 }, write: { knownSamples: 6, unknownSamples: 0, total: 17 }, bothKnownSamples: 6 })
  assert.deepEqual(R.cache, { read: { knownSamples: 7, unknownSamples: 0, total: 44 }, write: { knownSamples: 7, unknownSamples: 0, total: 19 }, bothKnownSamples: 7 })
  assert.equal(L.totalMismatchSamples, 0)
  assert.equal(R.totalMismatchSamples, 0)
  assert.ok(COUNTER_FIELDS.every(field => L.totalsCompleteness[field].complete && R.totalsCompleteness[field].complete))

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
  assert.deepEqual(D.totals, { uncachedInputTokens: 45, outputTokens: 13, cacheReadTokens: -4, cacheWriteTokens: 2, totalTokens: 56 })
  assert.equal(D.cost, null)
  assert.equal(L.cost.value, null)
  assert.equal(R.cost.value, null)

  // 对照工具拒绝伪造费用：非 null cost 行记无效且不参与统计
  const withCost = structuredClone(leftDoc.rows)
  withCost[0].cost = 0.42
  const rejected = aggregateRows(withCost)
  assert.equal(rejected.invalidRecords, 1)
  assert.equal(rejected.invalidReasons['non-null-cost'], 1)
  assert.equal(rejected.coverage.observed, 5)
  assert.equal(rejected.totals.totalTokens, 291 - 162)
  assert.deepEqual(rejected.cost, { value: null, status: 'unknown-not-estimated', note: '未核对模型路由与价格，不输出或估算金额' })
})

test('T02 Life 后台固定对照：去重重试、缓存缺失未知、部分 usage 不计为完整合计', () => {
  const leftDoc = parseDocument(readFileSync(fixturePath('life-journal-baseline.jsonl'), 'utf8'))
  const rightDoc = parseDocument(readFileSync(fixturePath('life-journal-candidate.jsonl'), 'utf8'))
  const report = compareMeasurements(leftDoc, rightDoc, { labelLeft: 'Life基线', labelRight: 'Life候选' })
  const { left: L, right: R, diff: D } = report
  assert.deepEqual([L.inputRecords, L.invalidRecords, L.unparsedLines, L.duplicateRecords, L.uniqueSamples], [8, 0, 0, 0, 8])
  assert.deepEqual([R.inputRecords, R.invalidRecords, R.unparsedLines, R.duplicateRecords, R.duplicateConflicts, R.uniqueSamples], [10, 0, 0, 1, 0, 9])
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
  // 部分 usage 使相应字段合计保持未知（null），而不把已知子集当作完整合计
  assert.deepEqual(L.totals, { uncachedInputTokens: 175, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: 20, totalTokens: null })
  assert.deepEqual(R.totals, { uncachedInputTokens: 187, outputTokens: null, cacheReadTokens: 40, cacheWriteTokens: null, totalTokens: null })
  assert.deepEqual(L.totalsCompleteness.outputTokens, { knownSamples: 5, totalSamples: 6, complete: false })
  assert.deepEqual(R.totalsCompleteness.cacheWriteTokens, { knownSamples: 6, totalSamples: 7, complete: false })
  assert.deepEqual(R.totalsCompleteness.cacheReadTokens, { knownSamples: 7, totalSamples: 7, complete: true })
  assert.equal(L.cache.read.knownSamples, 5)
  assert.equal(R.cache.read.knownSamples, 7)
  assert.equal(L.cache.write.total, 20)
  assert.equal(R.cache.write.total, null)
  assert.equal(R.cache.read.total, 40)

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
  assert.deepEqual(D.totals, { uncachedInputTokens: 12, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null })
  assert.equal(D.totalMismatchSamples, 0)
  assert.equal(D.cost, null)
})

test('T02 对照相同输入时所有差异为零或未知，不产生正负偏差', () => {
  for (const name of ['qq-foreground-baseline.json', 'life-journal-baseline.jsonl']) {
    const doc = parseDocument(readFileSync(fixturePath(name), 'utf8'))
    const report = compareMeasurements(doc, doc)
    const { diff: D, left: L, right: R } = report
    for (const key of ['inputRecords', 'invalidRecords', 'unparsedLines', 'duplicateRecords', 'duplicateConflicts', 'uniqueSamples', 'observed', 'unknown', 'coverageRate', 'failures', 'cancellations', 'cacheReadKnownSamples', 'cacheWriteKnownSamples', 'totalMismatchSamples']) {
      assert.equal(D[key], 0, key)
    }
    assert.ok(Object.values(D.statuses).every(value => value === 0))
    for (const field of COUNTER_FIELDS) assert.equal(D.totals[field], L.totals[field] === null ? null : 0, field)
    assert.deepEqual(L.totals, R.totals)
    assert.equal(D.cost, null)
  }
})

test('T02 重试去重与冲突：相同事件键不重复计数；同键不同内容计入冲突但仍只保留首条', () => {
  const rows = [
    qqObserved(1, 10, 2, 3, 1),
    qqObserved(1, 10, 2, 3, 1), // 完全重复的导出记录
    qqObserved(1, 99, 9, 9, 9), // 同 sample 不同内容：冲突
    qqObserved(2, 5, 1, 0, 0),
    { coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'completed', usage: null, cost: null }, // 无 sample，不去重
    { coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'completed', usage: null, cost: null },
  ]
  const a = aggregateRows(rows)
  assert.equal(a.duplicateRecords, 2)
  assert.equal(a.duplicateConflicts, 1)
  assert.equal(a.uniqueSamples, 4)
  assert.equal(a.coverage.observed, 2)
  assert.deepEqual(a.totals, { uncachedInputTokens: 15, outputTokens: 3, cacheReadTokens: 3, cacheWriteTokens: 1, totalTokens: 22 })

  const lifeRow = (id, input) => ({ at: '2026-12-29T02:00:00.000Z', invocationId: id, scene: 'interaction', result: 'completed', usageStatus: 'reported', coverage: COVERAGE_LIFE, tokenUsage: { inputTokens: input, cacheReadTokens: 1, cacheWriteTokens: 1, outputTokens: 1, totalTokens: input + 3 } })
  const b = aggregateRows([lifeRow(ID(1), 10), lifeRow(ID(1), 10), lifeRow(ID(2), 5)])
  assert.equal(b.duplicateRecords, 1)
  assert.equal(b.duplicateConflicts, 0)
  assert.equal(b.uniqueSamples, 2)
  assert.equal(b.totals.totalTokens, 21)
  assert.equal(b.totals.inputTokens, undefined, 'Life inputTokens 统一映射为 uncachedInputTokens')
  assert.equal(b.totals.uncachedInputTokens, 15)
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
  assert.equal(a.uniqueSamples, 0)
  assert.equal(a.invalidRecords, bad.length)
  assert.equal(a.duplicateRecords, 0)
  // 缺少/非法 sample（QQ）或 invocationId（Life）只是没有去重键，不会使记录本身无效，也不会互相去重
  const noKey = [{ coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'completed', usage: null, cost: null, sample: -1 }, { coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'completed', usage: null, cost: null, sample: -1 }]
  const nk = aggregateRows(noKey)
  assert.equal(nk.invalidRecords, 0)
  assert.equal(nk.uniqueSamples, 2)
  assert.equal(nk.duplicateRecords, 0)
  assert.deepEqual(a.invalidReasons, {
    'usage-inconsistent': 1, 'malformed-usage': 2, 'missing-usage': 1, 'usage-on-unknown-status': 1,
    'unknown-status': 1, 'unknown-outcome': 1, 'non-null-cost': 2, 'unsupported-coverage': 1,
    'usage-status-inconsistent': 2, 'empty-reported-usage': 1, 'unknown-usage-status': 1,
    'unknown-result': 1, 'not-object': 2,
  })
  assert.deepEqual(a.totals, { uncachedInputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null })
  assert.equal(a.coverage.observed, 0)
  assert.equal(a.coverage.rate, null, '没有有效样本时覆盖率未知，而不是 0')

  // 解析：JSON 数组、rows/records/samples 包装、单行对象、空文件、坏行
  assert.equal(parseDocument('[{"coverage":"x"}]').rows.length, 1)
  assert.equal(parseDocument('{"rows":[{"a":1}]}').rows.length, 1)
  assert.equal(parseDocument('{"records":[{"a":1}]}').rows.length, 1)
  assert.equal(parseDocument('{"samples":[{"a":1}]}').rows.length, 1)
  assert.equal(parseDocument('{"coverage":"x","a":1}').rows.length, 1)
  assert.deepEqual(parseDocument(''), { rows: [], unparsedLines: 0 })
  assert.deepEqual(parseDocument('{"kind":"qq-foreground-usage","rows":[]}'), { rows: [], unparsedLines: 0 })
  const jsonl = parseDocument('{"coverage":"x"}\nnot-json\n\n{"coverage":"y"}\n')
  assert.equal(jsonl.rows.length, 2)
  assert.equal(jsonl.unparsedLines, 1)
  assert.throws(() => parseDocument('{"hello":"world"}'), /不支持的 JSON 计量文档/)

  // 直接调用适配器
  assert.equal(adaptQqRow(qqObserved(9, 1, 1, 0, 0)).sample.status, 'observed-delta')
  assert.equal(adaptLifeRow({ coverage: COVERAGE_LIFE, result: 'completed', usageStatus: 'reported', invocationId: ID(1).toUpperCase(), tokenUsage: { inputTokens: 1 } }).sample.eventKey, 'life:' + ID(1))
  assert.deepEqual(adaptLifeRow({ coverage: COVERAGE_LIFE, result: 'failed', usageStatus: 'unavailable-before-finish' }).sample, { kind: 'life-journal', status: 'unavailable-before-finish', outcome: 'failed', usage: null, eventKey: null })
})

test('T02 对照输出只含聚合量：不回显原始行、账号、会话或正文，不含任何金额字段', () => {
  const rows = [
    qqObserved(1, 11, 3, 2, 1, { chat: 'RAW_CHAT_CANARY', account: 'RAW_ACCOUNT_CANARY', sessionId: 'RAW_SESSION_CANARY', text: 'RAW_TEXT_CANARY' }),
    { coverage: COVERAGE_QQ, status: 'usage-not-reported', outcome: 'completed', usage: null, cost: null, chat: 'RAW_CHAT_CANARY_2' },
    { at: '2026-12-29T02:00:00.000Z', invocationId: ID(1), scene: 'interaction', result: 'completed', usageStatus: 'reported', coverage: COVERAGE_LIFE, tokenUsage: { inputTokens: 4, cacheReadTokens: 0, cacheWriteTokens: 0, outputTokens: 2 }, prompt: 'RAW_PROMPT_CANARY', reply: 'RAW_REPLY_CANARY' },
  ]
  const report = compareMeasurements({ rows }, { rows: [qqObserved(2, 8, 2, 1, 1)] })
  const serialized = JSON.stringify(report)
  for (const canary of ['RAW_CHAT_CANARY', 'RAW_ACCOUNT_CANARY', 'RAW_SESSION_CANARY', 'RAW_TEXT_CANARY', 'RAW_PROMPT_CANARY', 'RAW_REPLY_CANARY']) {
    assert.equal(serialized.includes(canary), false, '聚合结果泄漏 ' + canary)
  }
  assert.equal(Object.hasOwn(report.left, 'rows'), false)
  assert.equal(Object.hasOwn(report.right, 'rows'), false)
  assert.equal(report.cost.value, null)
  assert.equal(report.left.cost.value, null)
  assert.equal(report.right.cost.value, null)
  assert.equal(report.diff.cost, null)
  assert.equal(/usd|cny|amount|priceUsd|estimatedCost/i.test(serialized), false, '不得出现金额/估价字段')
  const table = formatTable(report)
  for (const canary of ['RAW_CHAT_CANARY', 'RAW_PROMPT_CANARY', 'RAW_REPLY_CANARY']) assert.equal(table.includes(canary), false)
  assert.match(table, /费用\(不估算\)/)
  assert.match(table, /受控模拟，非真实 Host\/账单/)
})

test('T02 CLI：离线运行固定夹具，JSON 与表格输出一致；非法输入退出码 2；不读取网络或模型', () => {
  const run = args => spawnSync(process.execPath, [script, ...args], { cwd: repo, encoding: 'utf8' })
  const left = fixturePath('qq-foreground-baseline.json')
  const right = fixturePath('qq-foreground-candidate.json')
  const json = run([left, right, '--format', 'json', '--label-left', '基线', '--label-right', '候选'])
  assert.equal(json.status, 0, json.stderr)
  const report = JSON.parse(json.stdout)
  assert.equal(report.kind, 't02-metering-compare')
  assert.equal(report.left.label, '基线')
  assert.equal(report.right.label, '候选')
  assert.equal(report.left.coverage.observed, 6)
  assert.equal(report.right.coverage.observed, 7)
  assert.equal(report.diff.totals.totalTokens, 56)
  assert.equal(report.cost.value, null)
  assert.equal(report.diff.cost, null)

  const table = run([left, right])
  assert.equal(table.status, 0, table.stderr)
  assert.match(table.stdout, /T02 计量对照表/)
  assert.match(table.stdout, /费用\(不估算\)\s*\|\s*未知\s*\|\s*未知\s*\|\s*不适用/)
  assert.match(table.stdout, /总量合计\(报告值 totalTokens\)\s*\|\s*291\s*\|\s*347\s*\|\s*\+56/)
  assert.equal(table.stdout.includes('"usage"'), false)
  assert.equal(table.stdout.includes(fixtureDir), false, '表格只显示文件名标签，不输出绝对路径')

  const life = run([fixturePath('life-journal-baseline.jsonl'), fixturePath('life-journal-candidate.jsonl'), '--format', 'json'])
  assert.equal(life.status, 0, life.stderr)
  const lifeReport = JSON.parse(life.stdout)
  assert.equal(lifeReport.diff.duplicateRecords, 1)
  assert.equal(lifeReport.left.totals.totalTokens, null)
  assert.equal(lifeReport.right.totals.cacheWriteTokens, null)
  assert.equal(lifeReport.right.totals.cacheReadTokens, 40)

  assert.equal(run(['--help']).status, 0)
  assert.equal(run([]).status, 2)
  assert.equal(run([left]).status, 2)
  assert.equal(run([left, right, '--format', 'xml']).status, 2)
  assert.equal(run([left, right, '--bogus']).status, 2)
  assert.equal(run([left, join(tmpdir(), 'definitely-missing-t02-fixture.json')]).status, 2)

  // 临时非计量 JSON 文件：CLI 明确失败而不是静默输出空表
  const dir = mkdtempSync(join(tmpdir(), 't02-compare-cli-'))
  try {
    const junk = join(dir, 'junk.json')
    writeFileSync(junk, '{"hello":"world"}')
    const bad = run([junk, right])
    assert.equal(bad.status, 2)
    assert.match(bad.stderr, /计量对照失败/)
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
