// T02/T14：Life 脱敏调用日志只读导出器 + 旧版日志行显式映射测试（受控离线，合成数据）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { exportLifeJournal } from '../scripts/t02-life-journal-export.mjs'
import { adaptLifeRow, aggregateRows, parseDocument, SOURCE_LIFE, COVERAGE_LIFE } from '../scripts/t02-metering-compare.mjs'

const TAG = 'aaaaaaaaaaaaaaaa'
const OTHER_TAG = 'bbbbbbbbbbbbbbbb'
const ID = '00000000-0000-4000-8000-0000000000aa'
const REPO = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const SCRIPT = path.join(REPO, 'scripts', 't02-life-journal-export.mjs')

function tempDir(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 't02-life-export-' + name + '-'))
  return dir
}

const v3Reported = {
  at: '2026-12-29T16:00:00.000Z', invocationId: ID, scene: 'interaction', trigger: 'host',
  provider: 'synthetic-provider', model: 'synthetic-model', durationMs: 500, result: 'completed',
  errorKind: '', schemaVersion: 3, schedulerWaitMs: 10, hostPreparationMs: 20, timeToFirstChunkMs: 100,
  providerStreamMs: 300, tokenUsage: { inputTokens: 10, outputTokens: 4, cacheReadTokens: 3, cacheWriteTokens: 2, totalTokens: 19 },
  usageStatus: 'reported', usageSource: 'provider', coverage: 'host-model-call', admitted: true, reasoningEffort: null,
  prompt: 'RAW_CANARY_SHOULD_NOT_LEAVE',
}
const legacyRow = {
  at: '2026-12-26T10:00:00.000Z', scene: 'behaviorDecision', trigger: 'host', provider: 'synthetic-provider',
  model: 'synthetic-model', durationMs: 300, result: 'completed', errorKind: '', tokenUsage: 'not-reported',
  coverage: 'host-model-call', admitted: true, reasoningEffort: null, reply: 'RAW_REPLY_CANARY',
}
const v3NotReported = {
  at: '2026-12-29T16:01:00.000Z', invocationId: '00000000-0000-4000-8000-0000000000bb', scene: 'memory',
  trigger: 'memory', provider: 'synthetic-provider', model: 'synthetic-model', durationMs: 200, result: 'failed',
  errorKind: 'timeout', schemaVersion: 3, schedulerWaitMs: 0, hostPreparationMs: 0, timeToFirstChunkMs: 0,
  providerStreamMs: 0, tokenUsage: 'not-reported', usageStatus: 'unavailable-before-finish', coverage: 'host-model-call',
  admitted: true, reasoningEffort: null,
}

test('T02 Life 日志导出：从文件名取账号作用域、白名单字段、两代文件读取、旧行显式保留', () => {
  const dir = tempDir('ok')
  try {
    fs.writeFileSync(path.join(dir, TAG + '.jsonl'), [v3Reported, legacyRow, v3NotReported].map(row => JSON.stringify(row)).join('\n') + '\n')
    fs.writeFileSync(path.join(dir, TAG + '.jsonl.old'), JSON.stringify({ ...legacyRow, at: '2026-12-25T10:00:00.000Z' }) + '\n')
    const doc = exportLifeJournal({ journalDir: dir })
    assert.equal(doc.kind, 'life-invocation-journal')
    assert.equal(doc.schema, 1)
    assert.equal(doc.rows.length, 4)
    assert.equal(doc.rows.every(row => row.accountTag === TAG), true)
    const serialized = JSON.stringify(doc)
    assert.equal(serialized.includes('RAW_CANARY_SHOULD_NOT_LEAVE'), false, '白名单外字段不得导出')
    assert.equal(serialized.includes('RAW_REPLY_CANARY'), false, '白名单外字段不得导出')
    // 导出的文档可被对照工具严格解析
    const parsed = parseDocument(JSON.stringify(doc))
    assert.equal(parsed.rows.length, 4)
    const report = aggregateRows(parsed.rows)
    assert.equal(report.invalidRecords, 0)
    const g = report.groups[SOURCE_LIFE]
    assert.equal(g.inputRecords, 4)
    assert.equal(g.uniqueSamples, 4)
    assert.equal(g.dedupScopeUnknownRecords, 0)
    assert.equal(g.legacyFormatRecords, 2)
    assert.equal(g.statusCounts['observed-delta'], 1)
    assert.equal(g.statusCounts['usage-not-reported'], 2)
    assert.equal(g.statusCounts['unavailable-before-finish'], 1)
    // 旧格式行缺少 invocationId（旧格式兼容），组内存在缺身份记录时不得输出确定合计
    assert.equal(g.identityMissingRecords, 2)
    assert.equal(g.deterministic, false)
    assert.ok(g.inconclusiveReasons.includes('record-identity-missing'))
    assert.equal(g.observedUsage.totals.totalTokens, null)
    assert.equal(g.targetTotal.status, 'unknown')
    assert.equal(g.targetTotal.completeCoverage, false)
    assert.equal(g.targetTotal.value.totalTokens, null)
    assert.equal(g.cost.value, null)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})

test('T02 Life 旧版日志行仅精确形状映射为 usage-not-reported，其他缺 usageStatus 形状仍拒绝', () => {
  const legacy = adaptLifeRow(legacyRow)
  assert.equal(legacy.error, undefined)
  assert.equal(legacy.sample.status, 'usage-not-reported')
  assert.equal(legacy.sample.legacyFormat, true)
  assert.equal(legacy.sample.usage, null)
  // 缺 usageStatus 但仍带对象 tokenUsage 或带未知字符串：不猜测为未上报或零
  const unknownShapes = [
    { coverage: COVERAGE_LIFE, result: 'completed', tokenUsage: { inputTokens: 1 } },
    { coverage: COVERAGE_LIFE, result: 'completed', tokenUsage: 'not-reported', schemaVersion: 3 },
    { coverage: COVERAGE_LIFE, result: 'completed', tokenUsage: 'something-else' },
    { coverage: COVERAGE_LIFE, result: 'failed', tokenUsage: 'not-reported', usageStatus: 'bogus' },
  ]
  for (const row of unknownShapes) assert.equal(adaptLifeRow(row).error, 'unknown-usage-status')
  const agg = aggregateRows([{ ...legacyRow, accountTag: TAG }, { ...legacyRow, at: '2026-12-26T10:01:00.000Z', accountTag: TAG }, { coverage: COVERAGE_LIFE, result: 'completed', tokenUsage: { inputTokens: 1 } }])
  assert.equal(agg.invalidRecords, 1)
  assert.equal(agg.invalidReasons['unknown-usage-status'], 1)
  assert.equal(agg.groups[SOURCE_LIFE].legacyFormatRecords, 2)
})

test('T02 Life 日志导出：空/缺失/非法/多账号/损坏日志均报错，不输出零记录', () => {
  const empty = tempDir('empty')
  const multi = tempDir('multi')
  const bad = tempDir('bad')
  const nullRow = tempDir('nullrow')
  try {
    assert.throws(() => exportLifeJournal({ journalDir: path.join(empty, 'missing') }), /未找到/)
    assert.throws(() => exportLifeJournal({ journalDir: empty }), /没有可导出/)
    fs.writeFileSync(path.join(empty, TAG + '.jsonl'), '\n\n')
    assert.throws(() => exportLifeJournal({ journalDir: empty }), /为空或不存在/)
    fs.writeFileSync(path.join(multi, TAG + '.jsonl'), JSON.stringify(legacyRow) + '\n')
    fs.writeFileSync(path.join(multi, OTHER_TAG + '.jsonl'), JSON.stringify(legacyRow) + '\n')
    assert.throws(() => exportLifeJournal({ journalDir: multi }), /多个账号日志/)
    assert.equal(exportLifeJournal({ journalDir: multi, tag: OTHER_TAG }).rows[0].accountTag, OTHER_TAG)
    assert.throws(() => exportLifeJournal({ journalDir: multi, tag: 'not-a-tag' }), /16 位小写 hex/)
    assert.throws(() => exportLifeJournal({ journalDir: multi, tag: 'cccccccccccccccc' }), /为空或不存在/)
    fs.writeFileSync(path.join(bad, TAG + '.jsonl'), JSON.stringify(legacyRow) + '\nnot-json\n')
    assert.throws(() => exportLifeJournal({ journalDir: bad }), /第 2 行解析失败/)
    fs.writeFileSync(path.join(nullRow, TAG + '.jsonl'), '[]\n')
    assert.throws(() => exportLifeJournal({ journalDir: nullRow }), /不是对象/)
    fs.writeFileSync(path.join(nullRow, TAG + '.jsonl'), JSON.stringify({ ...legacyRow, coverage: 'other' }) + '\n')
    assert.throws(() => exportLifeJournal({ journalDir: nullRow }), /coverage 不受支持/)
    fs.writeFileSync(path.join(nullRow, TAG + '.jsonl'), JSON.stringify({ ...legacyRow, accountTag: OTHER_TAG }) + '\n')
    assert.throws(() => exportLifeJournal({ journalDir: nullRow }), /accountTag 与文件名不一致/)
  } finally {
    for (const dir of [empty, multi, bad, nullRow]) fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('T02 Life 日志导出 CLI：成功输出 JSON、失败退出码 2 且不打印原始行', () => {
  const dir = tempDir('cli')
  try {
    fs.writeFileSync(path.join(dir, TAG + '.jsonl'), JSON.stringify(legacyRow) + '\n')
    const ok = spawnSync(process.execPath, [SCRIPT, '--journal-dir', dir], { encoding: 'utf8' })
    assert.equal(ok.status, 0, ok.stderr)
    const doc = JSON.parse(ok.stdout)
    assert.equal(doc.rows.length, 1)
    assert.equal(ok.stdout.includes('RAW_REPLY_CANARY'), false)
    const missing = spawnSync(process.execPath, [SCRIPT, '--journal-dir', path.join(dir, 'missing')], { encoding: 'utf8' })
    assert.equal(missing.status, 2)
    assert.equal(missing.stdout, '')
    const unknown = spawnSync(process.execPath, [SCRIPT, '--bogus'], { encoding: 'utf8' })
    assert.equal(unknown.status, 2)
  } finally { fs.rmSync(dir, { recursive: true, force: true }) }
})
