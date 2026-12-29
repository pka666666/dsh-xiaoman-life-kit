// T02 计量完善：QQ 前台跨重启脱敏有界账本（受控离线测试）。
// 使用真实 ForegroundUsageMeter 与临时目录；合成事件/投影；不连接真实 Host/QQ/模型，不产生费用。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, existsSync, lstatSync, readdirSync, mkdirSync, symlinkSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForegroundUsageMeter } from '../overlay/dsh-onebot-qq/lib/foreground-usage.js'
import { aggregateRows, parseDocument, compareMeasurements } from '../scripts/t02-metering-compare.mjs'
import { exportQqForegroundLedger } from '../scripts/t02-qq-foreground-export.mjs'

const ACCOUNT = 'SIM_QQ_ACCOUNT_SECRET'
const CHAT = 'private:SIM_CHAT_SECRET'
const proj = (i = 0, o = 0, r = 0, w = 0) => ({ uncachedInputTokens: i, outputTokens: o, cacheReadTokens: r, cacheWriteTokens: w })
const tagOf = account => createHash('sha256').update('xiaoman-qq-foreground-v1\0' + account).digest('hex').slice(0, 16)
const tmp = t => { const dir = mkdtempSync(join(tmpdir(), 't02-foreground-ledger-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir }

function harness(dir, { writer = 'aaaa1111', maxFileBytes, startClock = 1000 } = {}) {
  let value = proj(100, 20, 10, 5)
  let clock = startClock
  const session = { id: 'SIM_SESSION_SECRET' }
  const agent = { id: 'SIM_AGENT_SECRET' }
  const scope = { account: ACCOUNT, generation: 1, connected: true, session, agent }
  const meter = new ForegroundUsageMeter({ read: () => value, now: () => clock++, dataDir: dir, writer, maxFileBytes })
  const emit = (seq, type, turn, extra = {}, binding = scope) => meter.observe(CHAT, binding, { seq, type, data: { turn, ...extra } })
  const turn = (baseSeq, turnNo, delta = [5, 8, 3, 1]) => {
    emit(baseSeq, 'turn/start', turnNo)
    emit(baseSeq + 1, 'assistant/message', turnNo, { usage: { outputTokens: 8 }, message: { content: 'SECRET_BODY' } })
    value = proj(value.uncachedInputTokens + delta[0], value.outputTokens + delta[1], value.cacheReadTokens + delta[2], value.cacheWriteTokens + delta[3])
    emit(baseSeq + 2, 'turn/end', turnNo, { reason: { kind: 'completed' } })
  }
  return { meter, scope, emit, turn, set: v => { value = v }, get value() { return value } }
}
const ledgerFile = (dir, account = ACCOUNT) => join(dir, 'qq-foreground-usage', tagOf(account) + '.jsonl')

test('T02 QQ 前台保留账本：跨重启读回脱敏聚合，文件不含明文账号/会话/正文且字段白名单', t => {
  const dir = tmp(t)
  const first = harness(dir, { writer: 'aaaa1111' })
  first.turn(1, 1)
  // 未上报的回合也应作为未知样本保留（不估算）
  first.emit(4, 'turn/start', 2)
  first.emit(5, 'turn/end', 2, { reason: { kind: 'completed' } })
  first.meter.dispose()
  const file = ledgerFile(dir)
  assert.equal(existsSync(file), true)
  const raw = readFileSync(file, 'utf8')
  assert.doesNotMatch(raw, new RegExp([ACCOUNT, 'SIM_CHAT_SECRET', 'SIM_SESSION_SECRET', 'SIM_AGENT_SECRET', 'SECRET_BODY'].join('|')))
  const lines = raw.trim().split('\n').map(line => JSON.parse(line))
  assert.equal(lines.length, 2)
  const allowed = new Set(['at', 'accountTag', 'generation', 'writer', 'sample', 'coverage', 'status', 'outcome', 'durationMs', 'usage', 'cost', 'costStatus'])
  for (const row of lines) {
    assert.ok(Object.keys(row).every(key => allowed.has(key)))
    assert.match(row.accountTag, /^[a-f0-9]{16}$/)
    assert.equal(row.accountTag, tagOf(ACCOUNT))
    assert.equal(row.writer, 'aaaa1111')
    assert.equal(row.generation, 1)
    assert.equal(row.cost, null)
  }
  assert.equal(lines[0].status, 'observed-delta')
  assert.deepEqual(lines[0].usage, { uncachedInputTokens: 5, outputTokens: 8, cacheReadTokens: 3, cacheWriteTokens: 1, totalTokens: 17 })
  assert.equal(lines[1].status, 'usage-not-reported')
  assert.equal(lines[1].usage, null)

  // 模拟重启：新计量器（新 writer）内存为空，但可按账号读回有界保留聚合
  const second = harness(dir, { writer: 'bbbb2222' })
  assert.equal(second.meter.snapshot(second.scope).length, 0)
  const summary = second.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(summary.samples, 2)
  assert.equal(summary.observed, 1)
  assert.equal(summary.unknown, 1)
  assert.equal(summary.totals.totalTokens, 17)
  assert.equal(summary.cost, null)
  assert.deepEqual(summary.retention, { filesAtMostPerAccount: 2, maxFileBytes: 512 * 1024 })
  assert.equal(second.meter.retainedRows({ account: ACCOUNT }).length, 2)
  assert.equal(second.meter.retainedRows({ account: ACCOUNT, generation: 2 }).length, 0)
  // 读回结果不暴露任何原始标识
  assert.doesNotMatch(JSON.stringify(summary), /SIM_QQ_ACCOUNT_SECRET|SIM_CHAT_SECRET|SIM_SESSION_SECRET/)
  // 新进程写入后追加，旧记录仍在（最多两代文件内）
  second.turn(1, 1, [2, 3, 1, 0])
  const after = second.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(after.samples, 3)
  assert.equal(after.observed, 2)
  assert.equal(after.totals.totalTokens, 17 + 6)
  // 不同账号 tag 隔离，不串读
  assert.equal(second.meter.retainedRows({ account: 'OTHER_ACCOUNT' }).length, 0)
})

test('T02 QQ 前台保留账本：按大小两代轮转有界，旧记录被淘汰且不产生第三文件', t => {
  const dir = tmp(t)
  const h = harness(dir, { writer: 'cccc3333', maxFileBytes: 160 })
  for (let i = 0; i < 6; i++) h.turn(1 + i * 3, i + 1)
  const ledgerDir = join(dir, 'qq-foreground-usage')
  const files = readdirSync(ledgerDir).sort()
  assert.deepEqual(files, [tagOf(ACCOUNT) + '.jsonl', tagOf(ACCOUNT) + '.jsonl.old'])
  for (const name of files) {
    const stat = lstatSync(join(ledgerDir, name))
    assert.equal(stat.isFile(), true)
    assert.ok(stat.size < 1024, 'bounded ledger file size')
  }
  // 每次写前轮转：最多保留最近两条样本
  const retained = h.meter.retainedRows({ account: ACCOUNT })
  assert.equal(retained.length, 2)
  assert.deepEqual(retained.map(row => row.sample), [5, 6])
  const summary = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(summary.samples, 2)
  assert.equal(summary.observed, 2)
  assert.equal(summary.totals.totalTokens, 34)
  // 内存快照仍按 512 条窗口独立有界
  assert.equal(h.meter.snapshot(h.scope).length, 6)
})

test('T02 QQ 前台保留账本：路径异常/写入失败不影响观察、回复与内存记录', t => {
  const dir = tmp(t)
  const blocker = join(dir, 'blocked')
  writeFileSync(blocker, 'not a directory')
  const h = harness(blocker, { writer: 'dddd4444' })
  h.turn(1, 1)
  const rows = h.meter.snapshot(h.scope)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].status, 'observed-delta')
  assert.equal(rows[0].usage.totalTokens, 17)
  assert.equal(h.meter.retainedRows({ account: ACCOUNT }).length, 0)
  assert.equal(h.meter.retainedSummary({ account: ACCOUNT }).samples, 0)
  assert.equal(h.meter.retainedSummary({ account: ACCOUNT }).totals.totalTokens, null)

  // 账本目录被替换成符号链接时拒绝写入/读取（无法创建链接的环境显式跳过反例）
  const dir2 = tmp(t)
  const outside = tmp(t)
  try {
    mkdirSync(join(outside, 'target'), { recursive: true })
    symlinkSync(join(outside, 'target'), join(dir2, 'qq-foreground-usage'), 'junction')
  } catch (error) {
    t.diagnostic('受控环境无法创建目录链接，跳过分隔反例：' + String(error?.code || error))
    return
  }
  const s = harness(dir2, { writer: 'eeee5555' })
  s.turn(1, 1)
  assert.equal(s.meter.snapshot(s.scope).length, 1)
  assert.equal(readdirSync(join(outside, 'target')).length, 0, '链接目标不得被写入')
  assert.equal(s.meter.retainedRows({ account: ACCOUNT }).length, 0)
})

test('T02 去重作用域：相同代际下不同 writer 的 sample 不互相去重，同 writer 重复才去重', () => {
  const base = { coverage: 'qq-foreground-projection-delta', status: 'observed-delta', outcome: 'completed', durationMs: 1, cost: null, costStatus: 'price-and-route-unverified' }
  const usage = n => ({ uncachedInputTokens: n, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: n })
  const rows = [
    { ...base, sample: 1, generation: 1, writer: 'aaaa1111', usage: usage(12) },
    { ...base, sample: 1, generation: 1, writer: 'bbbb2222', usage: usage(22) },
  ]
  const grouped = aggregateRows(rows)
  const group = grouped.groups['qq-foreground']
  assert.equal(group.uniqueSamples, 2)
  assert.equal(group.duplicateRecords, 0)
  assert.equal(group.duplicateConflicts, 0)
  assert.equal(group.observedUsage.totals.totalTokens, 34)
  const conflict = aggregateRows([
    { ...base, sample: 1, generation: 1, writer: 'aaaa1111', usage: usage(12) },
    { ...base, sample: 1, generation: 1, writer: 'aaaa1111', usage: usage(22) },
  ])
  const cg = conflict.groups['qq-foreground']
  assert.equal(cg.duplicateConflicts, 1)
  assert.equal(cg.observedUsage.totals.totalTokens, null)
  assert.equal(cg.targetTotal.value.totalTokens, null)
  assert.match(cg.conflictKeys[0], /writer=aaaa1111/)
  // 非法 writer 视为作用域未知，不进入确定去重结论
  const bad = aggregateRows([{ ...base, sample: 1, generation: 1, writer: 'NOT_HEX!!', usage: usage(12) }]).groups['qq-foreground']
  assert.equal(bad.dedupScopeUnknownRecords, 1)
  assert.equal(bad.observedUsage.totals.totalTokens, null)
})

test('T02/T14 采样导出：保留账本可导出为脱敏快照供对照工具使用，且拒绝空账本/非法参数/目录链接', t => {
  const dir = tmp(t)
  const h = harness(dir, { writer: 'ffff6666' })
  h.turn(1, 1)
  h.meter.dispose()
  const doc = exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT })
  assert.equal(doc.kind, 'qq-foreground-usage')
  assert.equal(doc.schema, 1)
  assert.equal(doc.evidence, 'local-retained-ledger')
  assert.equal(doc.rows.length, 1)
  assert.equal(doc.rows[0].status, 'observed-delta')
  assert.equal(doc.rows[0].generation, 1)
  assert.equal(doc.rows[0].writer, 'ffff6666')
  assert.equal(doc.rows[0].usage.totalTokens, 17)
  assert.doesNotMatch(JSON.stringify(doc), new RegExp([ACCOUNT, 'SIM_CHAT_SECRET', 'SIM_SESSION_SECRET'].join('|')))
  // 可直接被对照工具解析，并作为同一来源比较
  const parsed = parseDocument(JSON.stringify(doc))
  const report = compareMeasurements(parsed, parsed, { labelLeft: 'A', labelRight: 'B' })
  const group = report.left.groups['qq-foreground']
  assert.equal(group.uniqueSamples, 1)
  assert.equal(group.observedUsage.totals.totalTokens, 17)
  // 导出按代际筛选
  assert.throws(() => exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT, generation: 2 }), /没有可导出/)
  // 未知账号/空目录报错，不静默输出零记录
  assert.throws(() => exportQqForegroundLedger({ dataDir: dir, account: 'OTHER_ACCOUNT' }), /没有可导出/)
  assert.throws(() => exportQqForegroundLedger({ dataDir: dir, tag: 'BAD' }), /16 位/)
  assert.throws(() => exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT, generation: 0 }), /正整数/)
  assert.throws(() => exportQqForegroundLedger({ dataDir: join(dir, 'missing'), account: ACCOUNT }), /未找到/)
  // 目录链接拒绝读取（无法创建链接的环境显式跳过反例）
  const linkRoot = tmp(t), target = tmp(t)
  try {
    mkdirSync(join(target, 'qq-foreground-usage'), { recursive: true })
    writeFileSync(join(target, 'qq-foreground-usage', tagOf(ACCOUNT) + '.jsonl'), '')
    symlinkSync(join(target, 'qq-foreground-usage'), join(linkRoot, 'qq-foreground-usage'), 'junction')
  } catch (error) {
    t.diagnostic('受控环境无法创建目录链接，跳过导出链接反例：' + String(error?.code || error))
    return
  }
  assert.throws(() => exportQqForegroundLedger({ dataDir: linkRoot, account: ACCOUNT }), /不是普通目录/)
})
