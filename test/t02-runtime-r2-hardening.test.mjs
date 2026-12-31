// R4-D02-RUNTIME-R2 运行时计量加固定向测试（受控离线，合成账号/事件/临时目录）。
// 覆盖：B1 多进程竞争零丢失、B2 异常锁路径有界失败且不抢占活跃锁、
// B3 Windows ACL 失败/超时停止不安全写入并记录缺口、B4 quarantine 严格有界且
// summary/export 不遗漏缺口元数据、B5 缺失/不安全/损坏/隔离/未知/零值语义区分、
// 以及 summary/reader/export 统一白名单（额外字段永不输出）。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, readdirSync,
  lstatSync, existsSync, symlinkSync, linkSync,
} from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import {
  ForegroundUsageMeter, parseStoredRow,
  LEDGER_QUARANTINE_MAX_FILES, LEDGER_QUARANTINE_MAX_BYTES,
} from '../overlay/dsh-onebot-qq/lib/foreground-usage.js'
import { exportQqForegroundLedger } from '../scripts/t02-qq-foreground-export.mjs'

const ACCOUNT = 'SIM_R2_ACCOUNT_SECRET'
const CHAT = 'private:SIM_R2_CHAT_SECRET'
const METER_URL = new URL('../overlay/dsh-onebot-qq/lib/foreground-usage.js', import.meta.url).href
const ACL_MOCK = fileURLToPath(new URL('./helpers/acl-spawn-mock.cjs', import.meta.url))
const proj = (i = 0, o = 0, r = 0, w = 0) => ({ uncachedInputTokens: i, outputTokens: o, cacheReadTokens: r, cacheWriteTokens: w })
const tagOf = account => createHash('sha256').update('xiaoman-qq-foreground-v1\0' + account).digest('hex').slice(0, 16)
const TAG = tagOf(ACCOUNT)
const tmp = t => { const dir = mkdtempSync(join(tmpdir(), 't02-r2-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir }
const ledgerDir = dir => join(dir, 'qq-foreground-usage')
const lockDir = dir => join(dir, 'qq-foreground-usage-locks')
const ledgerFile = dir => join(ledgerDir(dir), TAG + '.jsonl')
const lockFile = dir => join(lockDir(dir), TAG + '.lock')
const keysOf = value => Object.keys(value).sort()

function harness(dir, { writer = 'aaaa1111', maxFileBytes, now } = {}) {
  let value = proj(100, 20, 10, 5), clock = 1000
  const scope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 'SIM_SESSION' }, agent: { id: 'SIM_AGENT' } }
  const meter = new ForegroundUsageMeter({ read: () => value, now: now ?? (() => clock++), dataDir: dir, writer, maxFileBytes })
  const emit = (seq, type, turn, extra = {}, binding = scope) => meter.observe(CHAT, binding, { seq, type, data: { turn, ...extra } })
  const turn = (baseSeq, turnNo, delta = [5, 8, 3, 1]) => {
    emit(baseSeq, 'turn/start', turnNo)
    emit(baseSeq + 1, 'assistant/message', turnNo, { usage: { inputTokens: 1 } })
    value = proj(value.uncachedInputTokens + delta[0], value.outputTokens + delta[1], value.cacheReadTokens + delta[2], value.cacheWriteTokens + delta[3])
    emit(baseSeq + 2, 'turn/end', turnNo, { reason: { kind: 'completed' } })
  }
  return { meter, scope, emit, turn }
}

function validRow(overrides = {}) {
  return {
    at: '2026-12-30T01:00:00.000Z', accountTag: TAG, generation: 1, writer: 'aaaa1111', sample: 1,
    coverage: 'qq-foreground-projection-delta', status: 'observed-delta', outcome: 'completed',
    durationMs: 2,
    usage: { uncachedInputTokens: 5, outputTokens: 2, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 7 },
    cost: null, costStatus: 'price-and-route-unverified', ...overrides,
  }
}
const writeRows = (dir, rows) => {
  mkdirSync(ledgerDir(dir), { recursive: true })
  writeFileSync(ledgerFile(dir), rows.map(row => JSON.stringify(row)).join('\n') + '\n')
}

test('R2 锁路径异常：目录/硬链接锁有界失败并记录缺口，摘要与导出一致拒绝', t => {
  for (const kind of ['directory', 'hardlink']) {
    const dir = tmp(t)
    mkdirSync(ledgerDir(dir), { recursive: true })
    mkdirSync(lockDir(dir), { recursive: true })
    let outside = null
    if (kind === 'directory') mkdirSync(lockFile(dir))
    else {
      outside = join(dir, 'outside.txt')
      writeFileSync(outside, 'outside-original')
      linkSync(outside, lockFile(dir))
    }
    const h = harness(dir, { writer: 'bbbb2222' })
    const started = Date.now()
    h.turn(1, 1)
    const elapsed = Date.now() - started
    assert.ok(elapsed < 1600, `异常锁路径禁止挂死 (${kind}: ${elapsed}ms)`)
    assert.equal(h.meter.snapshot(h.scope).length, 1, '内存样本仍保留')
    assert.equal(existsSync(ledgerFile(dir)), false, '异常锁路径下不得写入账本')
    assert.deepEqual(h.meter.persistenceGaps({ account: ACCOUNT }), { attempted: 1, persisted: 0, skipped: 1, reasons: { 'lock-path-unsafe': 1 } })
    const summary = h.meter.retainedSummary({ account: ACCOUNT })
    assert.equal(summary.state, 'unsafe')
    assert.equal(summary.reason, 'lock-path-unsafe')
    assert.equal(summary.integrity.lockState, 'unsafe')
    assert.equal(summary.integrity.pathState, 'ok')
    assert.equal(summary.samples, 0)
    assert.equal(summary.totals.totalTokens, null)
    assert.throws(() => exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT }), /锁路径不安全/)
    if (kind === 'hardlink') {
      assert.equal(lstatSync(lockFile(dir)).isFile(), true)
      assert.equal(readFileSync(outside, 'utf8'), 'outside-original', '硬链接外部目标不得被改写')
    }
  }
})

test('R2 活跃锁与畸形锁不被抢占：等待有界并记录 lock-busy，死 PID 锁仍可恢复', t => {
  const dir = tmp(t)
  mkdirSync(ledgerDir(dir), { recursive: true })
  mkdirSync(lockDir(dir), { recursive: true })
  const liveAged = { pid: process.pid, token: 'a'.repeat(32), at: 1 }
  writeFileSync(lockFile(dir), JSON.stringify(liveAged))
  const h = harness(dir, { writer: 'cccc3333' })
  const started = Date.now()
  h.turn(1, 1)
  const elapsed = Date.now() - started
  assert.ok(elapsed < 1600, '活跃锁等待必须有界: ' + elapsed + 'ms')
  assert.equal(existsSync(ledgerFile(dir)), false)
  assert.equal(existsSync(lockFile(dir)), true, '活跃 PID 的旧锁不得被偷')
  assert.equal(readFileSync(lockFile(dir), 'utf8'), JSON.stringify(liveAged))
  assert.deepEqual(h.meter.persistenceGaps({ account: ACCOUNT }).reasons, { 'lock-busy': 1 })
  // R3：无法核实归属的锁显式标记全部维护要求（不再以 missing 掩盖）
  assert.equal(h.meter.retainedSummary({ account: ACCOUNT }).state, 'maintenance')

  // 畸形锁内容：不删除、不猜测归属，有界失败并记录缺口
  const dir2 = tmp(t)
  mkdirSync(ledgerDir(dir2), { recursive: true })
  mkdirSync(lockDir(dir2), { recursive: true })
  writeFileSync(lockFile(dir2), '{broken-lock')
  const h2 = harness(dir2, { writer: 'dddd4444' })
  const started2 = Date.now()
  h2.turn(1, 1)
  assert.ok(Date.now() - started2 < 1600)
  assert.equal(readFileSync(lockFile(dir2), 'utf8'), '{broken-lock')
  assert.deepEqual(h2.meter.persistenceGaps({ account: ACCOUNT }).reasons, { 'lock-busy': 1 })

  // 确认已死 PID 的 JSON 锁可回收
  const dir3 = tmp(t)
  mkdirSync(ledgerDir(dir3), { recursive: true })
  mkdirSync(lockDir(dir3), { recursive: true })
  writeFileSync(lockFile(dir3), JSON.stringify({ pid: 2147483647, token: 'b'.repeat(32), at: 1 }))
  const h3 = harness(dir3, { writer: 'eeee5555' })
  h3.turn(1, 1)
  assert.equal(existsSync(lockFile(dir3)), false)
  assert.deepEqual(h3.meter.persistenceGaps({ account: ACCOUNT }), { attempted: 1, persisted: 1, skipped: 0, reasons: {} })
  assert.equal(h3.meter.retainedSummary({ account: ACCOUNT }).samples, 1)
})

test('R2 Windows ACL：icacls 失败或超时时停止不安全写入并明确记录缺口', t => {
  if (process.platform !== 'win32') { t.skip('Windows ACL 语义仅在 win32 验证'); return }
  const runner = join(tmp(t), 'runner.mjs')
  writeFileSync(runner, `
import { ForegroundUsageMeter } from ${JSON.stringify(METER_URL)};
const [dataDir, writer] = process.argv.slice(2);
const account='SIM_ACL_FAIL_ACCOUNT', scope={account,generation:1,connected:true,session:{id:'s'},agent:{id:'a'}};
let v={uncachedInputTokens:10,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0}, clock=1000;
const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir,writer});
const t0=performance.now();
m.observe('c',scope,{seq:1,type:'turn/start',data:{turn:1}});
m.observe('c',scope,{seq:2,type:'assistant/message',data:{turn:1,usage:{inputTokens:1}}});
v={uncachedInputTokens:15,outputTokens:2,cacheReadTokens:0,cacheWriteTokens:0};
m.observe('c',scope,{seq:3,type:'turn/end',data:{turn:1,reason:{kind:'completed'}}});
const turnMs=Math.round(performance.now()-t0);
const s=m.retainedSummary({account});
console.log(JSON.stringify({memoryRows:m.snapshot(scope).length,turnMs,persist:m.persistenceGaps({account}),state:s.state,totals:s.totals,samples:s.samples,integrity:s.integrity}));
`)
  for (const mode of ['icacls-fail', 'icacls-hang', 'whoami-missing']) {
    const dir = tmp(t)
    const result = spawnSync(process.execPath, ['--require', ACL_MOCK, runner, dir, 'ffff6666'], {
      encoding: 'utf8', timeout: 15000, env: { ...process.env, R4_ACL_MOCK: mode },
    })
    assert.equal(result.status, 0, mode + ': ' + (result.stderr || result.stdout))
    const report = JSON.parse((result.stdout || '').trim().split('\n').pop())
    assert.equal(report.memoryRows, 1, mode + ': 内存样本保留')
    assert.ok(report.turnMs < 2200, mode + ': ACL 失败等待有界 ' + report.turnMs + 'ms')
    assert.deepEqual(report.persist, { attempted: 1, persisted: 0, skipped: 1, reasons: { 'acl-unverified': 1 } }, mode)
    assert.equal(report.samples, 0)
    assert.equal(report.totals.totalTokens, null)
    assert.equal(existsSync(join(dir, 'qq-foreground-usage', tagOf('SIM_ACL_FAIL_ACCOUNT') + '.jsonl')), false, mode + ': ACL 未验证不得写账本')
  }
})

test('R2 quarantine 有界且摘要/导出包含隔离与缺口元数据；超大异常文件拒绝隔离并记缺口', t => {
  const dir = tmp(t)
  const h = harness(dir, { writer: '12345678', maxFileBytes: 200 })
  h.turn(1, 1)
  const ld = ledgerDir(dir), old = ledgerFile(dir) + '.old'
  for (let i = 0; i < 6; i++) {
    if (existsSync(old)) rmSync(old, { recursive: true, force: true })
    mkdirSync(old)
    writeFileSync(join(old, 'keep.txt'), 'keep-' + i)
    h.turn(1 + (i + 1) * 3, i + 2)
    const quarantines = readdirSync(ld).filter(name => name.includes('.quarantine-'))
    assert.ok(quarantines.length <= LEDGER_QUARANTINE_MAX_FILES, 'quarantine 文件数有界')
    for (const name of quarantines) {
      const st = lstatSync(join(ld, name))
      assert.equal(st.isSymbolicLink(), false)
      assert.ok(st.isDirectory())
    }
  }
  const summary = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(summary.state, 'quarantined')
  assert.ok(summary.integrity.quarantinedFiles >= 1 && summary.integrity.quarantinedFiles <= LEDGER_QUARANTINE_MAX_FILES)
  assert.ok(summary.integrity.quarantinedBytes <= LEDGER_QUARANTINE_MAX_BYTES)
  assert.equal(summary.integrity.quarantineLimitFiles, LEDGER_QUARANTINE_MAX_FILES)
  assert.equal(summary.integrity.quarantineLimitBytes, LEDGER_QUARANTINE_MAX_BYTES)
  assert.ok(summary.gaps.evictedOrMissingSamples > 0)
  assert.equal(summary.samples, 2)
  const doc = exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT })
  assert.equal(doc.state, 'quarantined')
  assert.equal(doc.integrity.quarantinedFiles, summary.integrity.quarantinedFiles)
  assert.equal(doc.integrity.quarantinedBytes, summary.integrity.quarantinedBytes)
  assert.equal(doc.gaps.evictedOrMissingSamples, summary.gaps.evictedOrMissingSamples)
  assert.equal(doc.gaps.windowComplete, false)
  assert.equal(doc.rows.length, summary.samples)

  // 单条目超过 quarantine 字节上限：拒绝隔离，不累积，明确记录 quarantine-limit
  const dir2 = tmp(t)
  const h2 = harness(dir2, { writer: '22334455' })
  mkdirSync(ledgerDir(dir2), { recursive: true })
  writeFileSync(ledgerFile(dir2), Buffer.alloc(LEDGER_QUARANTINE_MAX_BYTES + 1, 0x78))
  h2.turn(1, 1)
  assert.equal(h2.meter.snapshot(h2.scope).length, 1)
  assert.deepEqual(h2.meter.persistenceGaps({ account: ACCOUNT }).reasons, { 'quarantine-limit': 1 })
  assert.equal(readdirSync(ledgerDir(dir2)).filter(name => name.includes('.quarantine-')).length, 0)
  const s2 = h2.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(s2.state, 'damaged')
  assert.equal(s2.totals.totalTokens, null)
  assert.ok(s2.integrity.damagedFiles >= 1)
  assert.throws(() => exportQqForegroundLedger({ dataDir: dir2, account: ACCOUNT }), /上限/)
})

test('R2 统一白名单与语义区分：额外字段不输出，缺失/不安全/损坏/隔离/未知/零值互不混淆', t => {
  // 额外字段（顶层与 usage）输入可校验但永不投影到输出
  const dirty = validRow({ extraTop: 'PRIVATE_CANARY', usage: { ...validRow().usage, raw: 'PRIVATE_CANARY' } })
  const parsed = parseStoredRow({ ...dirty, also: 1 }, TAG)
  assert.equal(parsed.ok, true)
  assert.deepEqual(keysOf(parsed.row), ['accountTag', 'at', 'cost', 'costStatus', 'coverage', 'durationMs', 'generation', 'outcome', 'sample', 'status', 'usage', 'writer'])
  assert.deepEqual(keysOf(parsed.row.usage), ['cacheReadTokens', 'cacheWriteTokens', 'outputTokens', 'totalTokens', 'uncachedInputTokens'])
  const dir = tmp(t)
  writeRows(dir, [dirty])
  const meter = new ForegroundUsageMeter({ read: () => null, dataDir: dir })
  const rows = meter.retainedRows({ account: ACCOUNT })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].extraTop, undefined)
  assert.equal(rows[0].usage.raw, undefined)
  const doc = exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT })
  assert.doesNotMatch(JSON.stringify(rows) + JSON.stringify(doc), /PRIVATE_CANARY/)
  assert.equal(doc.rows[0].extraTop, undefined)
  assert.equal(doc.rows[0].usage.raw, undefined)
  assert.ok(Object.keys(doc.rows[0]).every(key => ['accountTag', 'at', 'cost', 'costStatus', 'coverage', 'coverageBoundary', 'durationMs', 'generation', 'outcome', 'sample', 'status', 'usage', 'writer'].includes(key)))
  assert.deepEqual(keysOf(doc), ['coverageBoundary', 'evidence', 'gaps', 'integrity', 'kind', 'note', 'rows', 'schema', 'state'])

  // 缺失：目录不存在 → missing，不能被当成零消耗
  const missingDir = tmp(t)
  const missing = new ForegroundUsageMeter({ read: () => null, dataDir: missingDir }).retainedSummary({ account: ACCOUNT })
  assert.equal(missing.state, 'missing')
  assert.equal(missing.samples, 0)
  assert.equal(missing.totals.totalTokens, null)
  assert.throws(() => exportQqForegroundLedger({ dataDir: missingDir, account: ACCOUNT }), /未找到/)

  // 不安全：账本目录为 junction → unsafe，总量未知，导出拒绝
  const unsafeRoot = tmp(t), outside = tmp(t)
  mkdirSync(join(outside, 'target'), { recursive: true })
  try {
    symlinkSync(join(outside, 'target'), ledgerDir(unsafeRoot), 'junction')
  } catch (error) {
    t.diagnostic('受控环境无法创建目录 junction，跳过不安全路径子断言：' + String(error?.code || error))
  }
  if (existsSync(ledgerDir(unsafeRoot))) {
    const unsafe = new ForegroundUsageMeter({ read: () => null, dataDir: unsafeRoot }).retainedSummary({ account: ACCOUNT })
    assert.equal(unsafe.state, 'unsafe')
    assert.equal(unsafe.integrity.unsafeFiles, 1)
    assert.equal(unsafe.totals.totalTokens, null)
    assert.throws(() => exportQqForegroundLedger({ dataDir: unsafeRoot, account: ACCOUNT }), /不是普通目录/)
  }

  // 损坏：中间坏行 → damaged，totals 未知，导出拒绝且不静默丢弃
  const damagedDir = tmp(t)
  writeRows(damagedDir, [validRow()])
  writeFileSync(ledgerFile(damagedDir), readFileSync(ledgerFile(damagedDir), 'utf8') + 'broken\n')
  const damaged = new ForegroundUsageMeter({ read: () => null, dataDir: damagedDir }).retainedSummary({ account: ACCOUNT })
  assert.equal(damaged.state, 'damaged')
  assert.ok(damaged.damaged >= 1)
  assert.equal(damaged.totals.totalTokens, null)
  assert.throws(() => exportQqForegroundLedger({ dataDir: damagedDir, account: ACCOUNT }), /解析失败/)

  // 未知 vs 实际零消耗：两者 status/totals 语义不同
  const unknownDir = tmp(t)
  writeRows(unknownDir, [validRow({ sample: 1, status: 'usage-not-reported', usage: null })])
  const unknown = new ForegroundUsageMeter({ read: () => null, dataDir: unknownDir }).retainedSummary({ account: ACCOUNT })
  assert.equal(unknown.state, 'ok')
  assert.equal(unknown.observed, 0)
  assert.equal(unknown.unknown, 1)
  assert.equal(unknown.totals.totalTokens, null)

  const zeroDir = tmp(t)
  writeRows(zeroDir, [validRow({ sample: 1, usage: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 } })])
  const zero = new ForegroundUsageMeter({ read: () => null, dataDir: zeroDir }).retainedSummary({ account: ACCOUNT })
  assert.equal(zero.state, 'ok')
  assert.equal(zero.observed, 1)
  assert.equal(zero.unknown, 0)
  assert.equal(zero.totals.totalTokens, 0)
  assert.equal(zero.totals.uncachedInputTokens, 0)
})

test('R2 真实强制终止循环写入进程后：陈旧锁回收、残尾修复并可继续追加读取', async t => {
  const dir = tmp(t)
  const worker = join(dir, '_loop.mjs')
  writeFileSync(worker, `
import { ForegroundUsageMeter } from ${JSON.stringify(METER_URL)};
const [dataDir, account, writer] = process.argv.slice(2);
const scope={account,generation:1,connected:true,session:{id:'S'},agent:{id:'A'}};
let v={uncachedInputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0}, clock=1000, seq=0, turn=0;
const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir,writer,maxFileBytes:512*1024});
for(;;){
  turn++;
  m.observe('c',scope,{seq:++seq,type:'turn/start',data:{turn}});
  m.observe('c',scope,{seq:++seq,type:'assistant/message',data:{turn,usage:{inputTokens:1}}});
  v={uncachedInputTokens:v.uncachedInputTokens+1,outputTokens:v.outputTokens+2,cacheReadTokens:0,cacheWriteTokens:0};
  m.observe('c',scope,{seq:++seq,type:'turn/end',data:{turn,reason:{kind:'completed'}}});
}
`)
  const child = spawn(process.execPath, [worker, dir, ACCOUNT, '77778888'], { stdio: ['ignore', 'ignore', 'pipe'] })
  t.after(() => { try { child.kill('SIGKILL') } catch {} })
  const file = ledgerFile(dir)
  const deadline = Date.now() + 6000
  let size = 0
  while (Date.now() < deadline) {
    const st = lstatSync(file, { throwIfNoEntry: false })
    if (st && st.size > 760) { size = st.size; break }
    await new Promise(resolve => setTimeout(resolve, 25))
  }
  assert.ok(size > 760, '循环写入进程应在强杀前已落盘至少两行')
  child.kill('SIGKILL')
  await new Promise(resolve => child.on('exit', resolve))
  assert.ok(existsSync(file), '强杀后账本文件存在')
  const h = harness(dir, { writer: '99990000' })
  h.turn(1, 1)
  const summary = h.meter.retainedSummary({ account: ACCOUNT })
  assert.ok(summary.samples >= 3, '强杀残留的有效行与新行均可读')
  assert.equal(summary.integrity.damagedLines, 0)
  assert.equal(summary.integrity.invalidRows, 0)
  assert.equal(summary.integrity.tornTail, false)
  assert.ok(summary.totals.totalTokens > 0)
  const doc = exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT })
  assert.equal(doc.rows.length, summary.samples)
  assert.equal(existsSync(lockDir(dir)) ? readdirSync(lockDir(dir)).length : 0, 0)
})

test('R2 多进程竞争压力：4 进程 × 40 回合全部落盘且无缺口/坏行', async t => {
  const dir = tmp(t)
  const worker = join(dir, '_worker.mjs')
  writeFileSync(worker, `
import { ForegroundUsageMeter } from ${JSON.stringify(METER_URL)};
const [dataDir, account, writer, nStr] = process.argv.slice(2);
const N=Number(nStr);
const scope={account,generation:1,connected:true,session:{id:'S-'+writer},agent:{id:'A-'+writer}};
let v={uncachedInputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0}, clock=1000, seq=0, turn=0;
const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir,writer,maxFileBytes:512*1024});
for(let i=0;i<N;i++){
  turn++;
  m.observe('private:'+writer,scope,{seq:++seq,type:'turn/start',data:{turn}});
  m.observe('private:'+writer,scope,{seq:++seq,type:'assistant/message',data:{turn,usage:{inputTokens:1}}});
  v={uncachedInputTokens:v.uncachedInputTokens+1,outputTokens:v.outputTokens+2,cacheReadTokens:0,cacheWriteTokens:0};
  m.observe('private:'+writer,scope,{seq:++seq,type:'turn/end',data:{turn,reason:{kind:'completed'}}});
}
m.dispose();
console.log(JSON.stringify(m.persistenceGaps({account})));
`)
  const writers = ['11111111', '22222222', '33333333', '44444444']
  const results = await Promise.all(writers.map(writer => new Promise(resolve => {
    const child = spawn(process.execPath, [worker, dir, ACCOUNT, writer, '40'], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    child.stdout.on('data', chunk => { out += chunk })
    child.stderr.on('data', chunk => { err += chunk })
    child.on('exit', code => resolve({ code, err, out: out.trim() }))
  })))
  for (const result of results) {
    assert.equal(result.code, 0, result.err)
    assert.equal(result.err, '')
    assert.deepEqual(JSON.parse(result.out), { attempted: 40, persisted: 40, skipped: 0, reasons: {} })
  }
  const summary = new ForegroundUsageMeter({ read: () => null, dataDir: dir }).retainedSummary({ account: ACCOUNT })
  assert.equal(summary.samples, 160)
  assert.equal(summary.observed, 160)
  assert.equal(summary.totals.uncachedInputTokens, 160)
  assert.equal(summary.totals.outputTokens, 320)
  assert.equal(summary.totals.totalTokens, 480)
  assert.equal(summary.integrity.damagedLines, 0)
  assert.equal(summary.integrity.invalidRows, 0)
  assert.equal(summary.gaps.evictedOrMissingSamples, 0)
  assert.equal(summary.gaps.duplicateSamples, 0)
  assert.equal(existsSync(lockDir(dir)) ? readdirSync(lockDir(dir)).length : 0, 0)
  const doc = exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT })
  assert.equal(doc.rows.length, 160)
  assert.equal(doc.integrity.damagedLines, 0)
  assert.equal(doc.gaps.evictedOrMissingSamples, 0)
})
