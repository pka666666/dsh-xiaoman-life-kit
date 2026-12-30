// R4-D02：修复 R4-V02 独立验收发现的计量缺陷（受控离线合成夹具）。
// 覆盖五项失败反例：D1a/D1b 用量不一致、D2 解析错误回显原文、D3 缺身份重复记录差值、D4 未知 schemaVersion。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { exportLifeJournal } from '../scripts/t02-life-journal-export.mjs'
import {
  adaptLifeRow, aggregateRows, compareMeasurements, parseDocument, COVERAGE_LIFE, SOURCE_LIFE,
} from '../scripts/t02-metering-compare.mjs'

const REPO = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const COMPARE_SCRIPT = path.join(REPO, 'scripts', 't02-metering-compare.mjs')
const TAG = 'aaaaaaaaaaaaaaaa'
const ID = '00000000-0000-4000-8000-0000000000aa'

function tempDir(t, name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `t02-r4-d02-${name}-`))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

const validLifeRow = (overrides = {}) => ({
  at: '2026-12-30T01:00:00.000Z',
  invocationId: ID,
  scene: 'interaction',
  trigger: 'host',
  provider: 'synthetic-provider',
  model: 'synthetic-model',
  durationMs: 100,
  result: 'completed',
  errorKind: '',
  schemaVersion: 3,
  tokenUsage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 7 },
  usageStatus: 'reported',
  coverage: COVERAGE_LIFE,
  accountTag: TAG,
  ...overrides,
})

test('R4-D02 D1a：Life totalTokens 与缓存/分类分量不一致时导出拒绝，不导出矛盾用量', t => {
  const dir = tempDir(t, 'd1a')
  const mismatch = validLifeRow({
    tokenUsage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 500 },
  })
  fs.writeFileSync(path.join(dir, TAG + '.jsonl'), JSON.stringify(mismatch) + '\n')
  assert.throws(() => exportLifeJournal({ journalDir: dir, tag: TAG }), /计量结构非法|不一致/)
  // 对照：包含缓存明细的合法 totalTokens（5+0+0+2）仍可导出
  const valid = validLifeRow({
    tokenUsage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 3, cacheWriteTokens: 2, totalTokens: 19 },
  })
  fs.writeFileSync(path.join(dir, TAG + '.jsonl'), JSON.stringify(valid) + '\n')
  const doc = exportLifeJournal({ journalDir: dir, tag: TAG })
  assert.equal(doc.rows.length, 1)
  assert.equal(doc.rows[0].tokenUsage.totalTokens, 19)
})

test('R4-D02 D1b：Life totalTokens 与分量不一致不得形成完整、确定的统计结果', () => {
  const mismatch = validLifeRow({
    tokenUsage: { inputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 500 },
  })
  const g = aggregateRows([mismatch]).groups[SOURCE_LIFE]
  assert.equal(g.totalMismatchSamples, 1)
  assert.equal(g.deterministic, false)
  assert.ok(g.inconclusiveReasons.includes('usage-total-inconsistent'))
  assert.equal(g.observedUsage.totals.totalTokens, null)
  assert.equal(g.targetTotal.completeCoverage, false)
  assert.equal(g.targetTotal.status, 'unknown')
  assert.equal(g.targetTotal.value.totalTokens, null)
  assert.ok(g.targetTotal.reasons.includes('total-usage-inconsistent'))

  // 仅把缓存明细排除在 totalTokens 之外同样属于不一致，不得按完整总量处理
  const cacheExcluded = validLifeRow({
    tokenUsage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 3, cacheWriteTokens: 2, totalTokens: 14 },
  })
  const aggCache = aggregateRows([cacheExcluded])
  assert.equal(aggCache.groups[SOURCE_LIFE].totalMismatchSamples, 1)
  assert.equal(aggCache.groups[SOURCE_LIFE].observedUsage.totals.totalTokens, null)
  assert.equal(aggCache.groups[SOURCE_LIFE].targetTotal.completeCoverage, false)

  // 口径一致的 Life 行（totalTokens = uncached input + cache read + cache write + output）仍为完整可核对样本
  const consistent = validLifeRow({
    tokenUsage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 3, cacheWriteTokens: 2, totalTokens: 19 },
  })
  const ok = aggregateRows([consistent]).groups[SOURCE_LIFE]
  assert.equal(ok.totalMismatchSamples, 0)
  assert.equal(ok.deterministic, true)
  assert.equal(ok.observedUsage.totals.totalTokens, 19)
  assert.equal(ok.targetTotal.completeCoverage, true)
  assert.equal(ok.targetTotal.value.totalTokens, 19)
})

test('R4-D02 D2：JSON/JSONL 解析错误不回显私密原文到 Error.message 或 CLI stderr', t => {
  const dir = tempDir(t, 'd2')
  const privateText = '秘密约会地点在巴黎'
  const shortToken = 's3cr3t_value'
  const malformedObject = `{"msg": ${privateText}, "token": ${shortToken}}`
  for (const content of [
    malformedObject + '\n',
    `[{"msg": "${privateText}"}\n`,
    `[{"msg": "${privateText}", "token": "${shortToken}"\n`,
    `{"msg": "${privateText}" "token": "${shortToken}"}\n`,
  ]) {
    let caught = null
    try { parseDocument(content, { sourceName: 'bad.jsonl' }) } catch (error) { caught = error }
    assert.ok(caught, '非法文档必须抛错')
    assert.equal(String(caught.message).includes(privateText), false, 'Error.message 不得回显中文私密原文')
    assert.equal(String(caught.message).includes(shortToken), false, 'Error.message 不得回显短 token 片段')
  }

  for (const [name, content] of [
    ['bad.jsonl', malformedObject + '\n'],
    ['bad-array.json', `[{"msg": "${privateText}"}\n`],
  ]) {
    const file = path.join(dir, name)
    fs.writeFileSync(file, content)
    const result = spawnSync(process.execPath, [COMPARE_SCRIPT, file, file], { encoding: 'utf8' })
    assert.equal(result.status, 2)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /计量对照失败/)
    assert.equal(result.stderr.includes(privateText), false, 'CLI stderr 不得回显中文私密原文')
    assert.equal(result.stderr.includes(shortToken), false, 'CLI stderr 不得回显短 token 片段')
    assert.equal(result.stderr.includes('Unexpected token'), false, 'CLI stderr 不得拼接原生 SyntaxError 文本')
  }

  const proof = path.join(dir, 'bad-proof.json')
  fs.writeFileSync(proof, `{"note": "${privateText}", "token": "${shortToken}"`)
  const left = path.join(dir, 'left.json')
  const right = path.join(dir, 'right.json')
  fs.writeFileSync(left, JSON.stringify(validLifeRow()))
  fs.writeFileSync(right, JSON.stringify(validLifeRow()))
  const proofRun = spawnSync(process.execPath, [COMPARE_SCRIPT, left, right, '--left-proof', proof], { encoding: 'utf8' })
  assert.equal(proofRun.status, 2)
  assert.match(proofRun.stderr, /不重叠证明文件解析失败/)
  assert.equal(proofRun.stderr.includes(privateText), false)
  assert.equal(proofRun.stderr.includes(shortToken), false)
})

test('R4-D02 D3：缺少 invocationId 的记录不得产生确定的用量差值', () => {
  const noId = validLifeRow()
  delete noId.invocationId
  const left = aggregateRows([noId])
  const right = aggregateRows([noId, { ...noId }])
  const L = left.groups[SOURCE_LIFE]
  const R = right.groups[SOURCE_LIFE]
  assert.equal(L.identityMissingRecords, 1)
  assert.equal(R.identityMissingRecords, 2)
  assert.equal(L.deterministic, false)
  assert.equal(R.deterministic, false)
  assert.ok(L.inconclusiveReasons.includes('record-identity-missing'))
  assert.ok(R.inconclusiveReasons.includes('record-identity-missing'))
  assert.equal(L.observedUsage.totals.totalTokens, null)
  assert.equal(R.observedUsage.totals.totalTokens, null)
  assert.equal(L.targetTotal.completeCoverage, false)
  assert.equal(R.targetTotal.completeCoverage, false)

  const report = compareMeasurements({ rows: [noId] }, { rows: [noId, { ...noId }] })
  const D = report.diff.groups[SOURCE_LIFE]
  assert.equal(D.deterministic, false)
  assert.equal(D.observedUsage.totals.totalTokens, null)
  assert.equal(D.targetTotal.completeCoverage, false)
  assert.equal(D.targetTotal.value.totalTokens, null)
  assert.equal(D.totalMismatchSamples, 0)

  // 有稳定 invocationId 的重复重试仍可去重并形成确定结果
  const withId = aggregateRows([validLifeRow(), validLifeRow()]).groups[SOURCE_LIFE]
  assert.equal(withId.duplicateRecords, 1)
  assert.equal(withId.deterministic, true)
  assert.equal(withId.observedUsage.totals.totalTokens, 7)
})

test('R4-D02 D4：未知 schemaVersion 显式拒绝，已知旧版本与精确旧格式仍兼容', t => {
  const unknown3 = validLifeRow({ schemaVersion: 999 })
  const adapted = adaptLifeRow(unknown3)
  assert.equal(adapted.error, 'unsupported-schema-version')
  const agg = aggregateRows([unknown3])
  assert.equal(agg.invalidRecords, 1)
  assert.equal(agg.invalidReasons['unsupported-schema-version'], 1)
  assert.equal(agg.groups[SOURCE_LIFE].uniqueSamples, 0)

  const dir = tempDir(t, 'd4')
  fs.writeFileSync(path.join(dir, TAG + '.jsonl'), JSON.stringify(unknown3) + '\n')
  assert.throws(() => exportLifeJournal({ journalDir: dir, tag: TAG }), /计量结构非法|schemaVersion|版本/)

  // schemaVersion 2 已知旧版本仍可读取
  const v2 = validLifeRow({ schemaVersion: 2 })
  const v2Adapted = adaptLifeRow(v2)
  assert.equal(v2Adapted.error, undefined)
  assert.equal(v2Adapted.sample.status, 'observed-delta')
  assert.equal(aggregateRows([v2]).groups[SOURCE_LIFE].totalMismatchSamples, 0)

  // 历史无版本旧格式（无 schemaVersion/usageStatus/invocationId，tokenUsage:'not-reported'）仍显式映射为未上报
  const legacy = {
    at: '2026-12-26T10:00:00.000Z', scene: 'behaviorDecision', trigger: 'host', provider: 'synthetic-provider',
    model: 'synthetic-model', durationMs: 300, result: 'completed', errorKind: '', tokenUsage: 'not-reported',
    coverage: COVERAGE_LIFE, admitted: true, reasoningEffort: null, accountTag: TAG,
  }
  const legacyAdapted = adaptLifeRow(legacy)
  assert.equal(legacyAdapted.error, undefined)
  assert.equal(legacyAdapted.sample.status, 'usage-not-reported')
  assert.equal(legacyAdapted.sample.legacyFormat, true)
  fs.writeFileSync(path.join(dir, TAG + '.jsonl'), JSON.stringify(legacy) + '\n')
  const doc = exportLifeJournal({ journalDir: dir, tag: TAG })
  assert.equal(doc.rows.length, 1)
  assert.equal(doc.rows[0].tokenUsage, 'not-reported')
  assert.equal(doc.rows[0].schemaVersion, undefined)
})
