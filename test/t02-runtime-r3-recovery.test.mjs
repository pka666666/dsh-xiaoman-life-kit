// R4-D02-RUNTIME-R3 计量故障恢复定向回归（受控离线，合成账号/事件/临时目录）。
// 覆盖 N1 异常锁/陈旧守卫/PID 复用、N2 计量失败跨重启可核实、
// N3 隔离修剪历史、N4 全淘汰 writer 缺口、N5 空账本 summary/export 口径一致。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, readdirSync,
  existsSync, linkSync, lstatSync,
} from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { ForegroundUsageMeter } from '../overlay/dsh-onebot-qq/lib/foreground-usage.js'
import { exportQqForegroundLedger } from '../scripts/t02-qq-foreground-export.mjs'

const ACCOUNT = 'SIM_R3_ACCOUNT_SECRET'
const CHAT = 'private:SIM_R3_CHAT_SECRET'
const proj = (i = 0, o = 0, r = 0, w = 0) => ({ uncachedInputTokens: i, outputTokens: o, cacheReadTokens: r, cacheWriteTokens: w })
const tagOf = account => createHash('sha256').update('xiaoman-qq-foreground-v1\0' + account).digest('hex').slice(0, 16)
const TAG = tagOf(ACCOUNT)
const tmp = t => { const dir = mkdtempSync(join(tmpdir(), 't02-r3-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir }
const ledgerDir = dir => join(dir, 'qq-foreground-usage')
const lockDir = dir => join(dir, 'qq-foreground-usage-locks')
const stateDir = dir => join(dir, 'qq-foreground-usage-state')
const ledgerFile = dir => join(ledgerDir(dir), TAG + '.jsonl')
const lockFile = dir => join(lockDir(dir), TAG + '.lock')

function harness(dir, { writer = 'aaaa1111', maxFileBytes } = {}) {
  let value = proj(100, 20, 10, 5), clock = 1000
  const scope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 'S' }, agent: { id: 'A' } }
  const meter = new ForegroundUsageMeter({ read: () => value, now: () => clock++, dataDir: dir, writer, maxFileBytes })
  const emit = (seq, type, turn, extra = {}) => meter.observe(CHAT, scope, { seq, type, data: { turn, ...extra } })
  const turn = (baseSeq, turnNo, delta = [5, 8, 3, 1]) => {
    emit(baseSeq, 'turn/start', turnNo)
    emit(baseSeq + 1, 'assistant/message', turnNo, { usage: { inputTokens: 1 } })
    value = proj(value.uncachedInputTokens + delta[0], value.outputTokens + delta[1], value.cacheReadTokens + delta[2], value.cacheWriteTokens + delta[3])
    emit(baseSeq + 2, 'turn/end', turnNo, { reason: { kind: 'completed' } })
  }
  return { meter, scope, emit, turn }
}
const restartSummary = dir => new ForegroundUsageMeter({ read: () => null, dataDir: dir }).retainedSummary({ account: ACCOUNT })

test('R3 N1 异常锁：空/畸形锁显式要求维护、不偷锁、不永久静默且缺口可跨重启核实', t => {
  for (const [name, content, reason] of [['empty', '', 'lock-empty'], ['malformed', '{"pid":1,"token":"ab', 'lock-malformed']]) {
    const dir = tmp(t)
    mkdirSync(ledgerDir(dir), { recursive: true })
    mkdirSync(lockDir(dir), { recursive: true })
    writeFileSync(lockFile(dir), content)
    const h = harness(dir, { writer: '11111111' })
    const t0 = Date.now()
    h.turn(1, 1)
    assert.ok(Date.now() - t0 < 1600, name + ':异常锁等待必须有界')
    assert.equal(readFileSync(lockFile(dir), 'utf8'), content, name + ':不删除、不猜测异常锁')
    assert.deepEqual(h.meter.persistenceGaps({ account: ACCOUNT }), { attempted: 1, persisted: 0, skipped: 1, reasons: { 'lock-busy': 1 } })
    const summary = h.meter.retainedSummary({ account: ACCOUNT })
    assert.equal(summary.state, 'maintenance')
    assert.equal(summary.reason, reason)
    assert.equal(summary.integrity.lockState, 'maintenance-needed')
    assert.equal(summary.integrity.lockReason, reason)
    assert.equal(summary.integrity.maintenanceRequired, true)
    // 重启后仍能看到显式维护要求与持久缺口，而不是 ok/0
    const restarted = restartSummary(dir)
    assert.equal(restarted.state, 'maintenance')
    assert.equal(restarted.integrity.lockState, 'maintenance-needed')
    assert.equal(restarted.integrity.maintenanceRequired, true)
    assert.equal(restarted.gaps.skippedSamples, 1)
    assert.deepEqual(restarted.gaps.skippedByReason, { 'lock-busy': 1 })
    assert.equal(restarted.gaps.missingSamplesUnknown, true)
    assert.equal(restarted.gaps.unknownMissingSamples, null)
  }
})

test('R3 N1 死 PID 锁：忽略陈旧 .reclaim 守卫可回收，硬链接守卫不跟随且外部内容不变', t => {
  for (const [name, guard] of [['deadpid', JSON.stringify({ pid: 2147483647, token: 'c'.repeat(32), at: 1 })], ['empty', ''], ['hardlink', null]]) {
    const dir = tmp(t)
    mkdirSync(ledgerDir(dir), { recursive: true })
    mkdirSync(lockDir(dir), { recursive: true })
    writeFileSync(lockFile(dir), JSON.stringify({ pid: 2147483647, token: 'b'.repeat(32), at: 1 }))
    const guardFile = lockFile(dir) + '.reclaim'
    let outside = null
    if (guard === null) {
      outside = join(dir, 'outside.txt')
      writeFileSync(outside, 'OUTSIDE_GUARD_KEEP')
      linkSync(outside, guardFile)
    } else writeFileSync(guardFile, guard)
    const h = harness(dir, { writer: '22222222' })
    const t0 = Date.now()
    h.turn(1, 1)
    assert.ok(Date.now() - t0 < 1600, name + ':恢复必须有界')
    assert.equal(h.meter.retainedSummary({ account: ACCOUNT }).samples, 1, name + ':死锁回收后可继续写入')
    assert.equal(existsSync(lockFile(dir)), false)
    assert.equal(existsSync(guardFile), false)
    assert.deepEqual(readdirSync(lockDir(dir)), [])
    if (outside) assert.equal(readFileSync(outside, 'utf8'), 'OUTSIDE_GUARD_KEEP', '硬链接外部目标内容不得被改写')
  }
})

test('R3 N1 PID 复用：存活 PID 的古早锁不偷取，显式维护并在重启后保留缺口', t => {
  const dir = tmp(t)
  mkdirSync(ledgerDir(dir), { recursive: true })
  mkdirSync(lockDir(dir), { recursive: true })
  harness(dir, { writer: '33333333' }).turn(1, 1)
  const reused = JSON.stringify({ pid: process.pid, token: 'a'.repeat(32), at: 1 })
  writeFileSync(lockFile(dir), reused)
  const h = harness(dir, { writer: '44444444' })
  const t0 = Date.now()
  h.turn(4, 2)
  assert.ok(Date.now() - t0 < 1600, 'PID 复用锁处理必须有界')
  assert.equal(readFileSync(lockFile(dir), 'utf8'), reused, '不得偷取可能属于活跃进程的锁')
  const summary = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(summary.samples, 1)
  assert.equal(summary.state, 'maintenance')
  assert.equal(summary.integrity.lockState, 'maintenance-needed')
  assert.equal(summary.gaps.skippedSamples, 1)
  assert.deepEqual(summary.gaps.skippedByReason, { 'lock-busy': 1 })
  const restarted = restartSummary(dir)
  assert.equal(restarted.state, 'maintenance')
  assert.equal(restarted.gaps.skippedSamples, 1)
  assert.deepEqual(restarted.gaps.fullyEvictedWriters, [], '仅跳过的 writer 不得误报为已淘汰')
})

test('R3 N2 活跃锁跳过写入：有界等待、不抢占，缺口跨重启在 summary/export 一致可见', async t => {
  const dir = tmp(t)
  mkdirSync(ledgerDir(dir), { recursive: true })
  mkdirSync(lockDir(dir), { recursive: true })
  harness(dir, { writer: '55555555' }).turn(1, 1)
  const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' })
  t.after(() => { try { child.kill('SIGKILL') } catch {} })
  const liveLock = JSON.stringify({ pid: child.pid, token: 'd'.repeat(32), at: Date.now() })
  writeFileSync(lockFile(dir), liveLock)
  const h = harness(dir, { writer: '66666666' })
  const t0 = Date.now()
  h.turn(4, 2)
  const elapsed = Date.now() - t0
  assert.ok(elapsed < 1800, '活跃锁等待有界: ' + elapsed + 'ms')
  assert.equal(readFileSync(lockFile(dir), 'utf8'), liveLock, '活跃锁不得被抢占')
  assert.equal(existsSync(ledgerFile(dir)), true)
  const summary = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(summary.samples, 1)
  assert.equal(summary.state, 'degraded')
  assert.equal(summary.integrity.lockState, 'busy')
  assert.equal(summary.gaps.skippedSamples, 1)
  assert.equal(summary.gaps.knownMissingSamples, 1)
  // 未知缺失不得伪称 0：仅持久可核实的已知缺失精确计数
  assert.equal(summary.gaps.missingSamplesUnknown, true)
  assert.equal(summary.gaps.unknownMissingSamples, null)
  assert.equal(summary.gaps.metadataComplete, true)
  assert.deepEqual(summary.gaps.skippedByReason, { 'lock-busy': 1 })
  const restarted = restartSummary(dir)
  assert.equal(restarted.gaps.skippedSamples, 1)
  assert.deepEqual(restarted.gaps.skippedByReason, { 'lock-busy': 1 })
  const doc = exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT })
  assert.equal(doc.state, summary.state)
  assert.equal(doc.integrity.lockState, summary.integrity.lockState)
  assert.equal(doc.gaps.skippedSamples, summary.gaps.skippedSamples)
  assert.equal(doc.gaps.knownMissingSamples, summary.gaps.knownMissingSamples)
  assert.deepEqual(doc.gaps.skippedByReason, summary.gaps.skippedByReason)
})

test('R3 N3 隔离修剪历史：累计与已修剪计数跨重启在 summary/export 一致可追溯', t => {
  const dir = tmp(t)
  const h = harness(dir, { writer: '77777777', maxFileBytes: 200 })
  h.turn(1, 1)
  const old = ledgerFile(dir) + '.old'
  for (let i = 0; i < 4; i++) {
    if (existsSync(old)) rmSync(old, { recursive: true, force: true })
    mkdirSync(old)
    writeFileSync(join(old, 'keep.txt'), 'x'.repeat(2 * 1024 * 1024))
    h.turn(1 + (i + 1) * 3, i + 2)
  }
  const summary = h.meter.retainedSummary({ account: ACCOUNT })
  const history = summary.integrity.quarantineHistory
  assert.equal(history.known, true)
  assert.equal(summary.integrity.quarantinedFiles, 2)
  assert.equal(history.totalFiles, 4)
  assert.equal(history.prunedFiles, 2)
  assert.equal(history.totalBytes, 4 * 2 * 1024 * 1024)
  assert.equal(history.prunedBytes, 2 * 2 * 1024 * 1024)
  assert.ok(history.firstQuarantinedAt && history.lastQuarantinedAt && history.lastPrunedAt)
  assert.equal(summary.integrity.quarantinedPrunedFiles, 2)
  assert.equal(summary.integrity.quarantinedPrunedBytes, 2 * 2 * 1024 * 1024)
  const restarted = restartSummary(dir)
  assert.deepEqual(restarted.integrity.quarantineHistory, history)
  const doc = exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT })
  assert.deepEqual(doc.integrity.quarantineHistory, history)
  assert.equal(doc.integrity.quarantinedPrunedFiles, 2)
})

test('R3 N4 全淘汰 writer：缺口计数准确且明确列出，summary/export 一致', t => {
  const dir = tmp(t)
  const h = harness(dir, { writer: 'aaaaaaaa', maxFileBytes: 400 })
  h.turn(1, 1)
  const h2 = harness(dir, { writer: 'bbbbbbbb', maxFileBytes: 400 })
  h2.turn(1, 1)
  h2.turn(4, 2)
  h2.turn(7, 3)
  const rows = h2.meter.retainedRows({ account: ACCOUNT })
  assert.deepEqual(rows.map(row => row.writer + ':' + row.sample), ['bbbbbbbb:2', 'bbbbbbbb:3'])
  const summary = h2.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(summary.gaps.evictedOrMissingSamples, 2, '实际缺失 2 条（含被整体淘汰 writer 的 1 条）')
  assert.equal(summary.gaps.evictedSamples, 2)
  assert.equal(summary.gaps.persistedSamples, 4)
  assert.equal(summary.gaps.basis, 'persisted-writer-registry')
  assert.deepEqual(summary.gaps.fullyEvictedWriters, ['aaaaaaaa'])
  assert.deepEqual(summary.gaps.evictedWriters, ['aaaaaaaa', 'bbbbbbbb'])
  const doc = exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT })
  assert.equal(doc.gaps.evictedOrMissingSamples, 2)
  assert.deepEqual(doc.gaps.fullyEvictedWriters, ['aaaaaaaa'])
  assert.deepEqual(doc.gaps.evictedWriters, ['aaaaaaaa', 'bbbbbbbb'])
  assert.equal(doc.gaps.basis, 'persisted-writer-registry')
})

test('R3 N5 空账本口径：summary 标记 empty、总量未知，export 明确拒绝而非零记录', t => {
  for (const content of ['', '\n\n']) {
    const dir = tmp(t)
    mkdirSync(ledgerDir(dir), { recursive: true })
    writeFileSync(ledgerFile(dir), content)
    const summary = restartSummary(dir)
    assert.equal(summary.state, 'empty')
    assert.equal(summary.samples, 0)
    assert.equal(summary.observed, 0)
    assert.equal(summary.unknown, 0)
    assert.equal(summary.totals.totalTokens, null)
    assert.throws(() => exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT }), /没有可导出/)
  }
  // 缺失目录与空账本保持可区分，均不伪称零消耗
  const missing = tmp(t)
  const summary = restartSummary(missing)
  assert.equal(summary.state, 'missing')
  assert.equal(summary.totals.totalTokens, null)
})


test('R3 N1 恶意 reclaim 认领路径：不跟随不删除、显式维护、有界失败并留下持久缺口', t => {
  const dir = tmp(t)
  mkdirSync(ledgerDir(dir), { recursive: true })
  mkdirSync(lockDir(dir), { recursive: true })
  const token = 'e'.repeat(32)
  writeFileSync(lockFile(dir), JSON.stringify({ pid: 2147483647, token, at: 1 }))
  const claim = lockFile(dir) + '.claim-' + token.slice(0, 12)
  mkdirSync(claim)
  writeFileSync(join(claim, 'keep.txt'), 'KEEP_CLAIM_DIR')
  const h = harness(dir, { writer: '12121212' })
  const t0 = Date.now()
  h.turn(1, 1)
  assert.ok(Date.now() - t0 < 1800, '恶意认领路径处理必须有界')
  assert.equal(lstatSync(claim).isDirectory(), true, '不得删除/替换恶意认领目录')
  assert.equal(readFileSync(join(claim, 'keep.txt'), 'utf8'), 'KEEP_CLAIM_DIR')
  assert.equal(existsSync(lockFile(dir)), true, '死锁不被偷取')
  const summary = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(summary.state, 'maintenance')
  assert.equal(summary.integrity.lockReason, 'lock-claim-unsafe')
  assert.equal(summary.integrity.maintenanceRequired, true)
  assert.equal(summary.gaps.skippedSamples, 1)
  assert.deepEqual(summary.gaps.skippedByReason, { 'lock-busy': 1 })
  const restarted = restartSummary(dir)
  assert.equal(restarted.state, 'maintenance')
  assert.equal(restarted.integrity.lockReason, 'lock-claim-unsafe')
  assert.equal(restarted.gaps.skippedSamples, 1)
})

test('R3 N2 ACL 无法验证：不绕过 ACL 写任何缺口文件，本进程 summary 降级且不伪称精确', t => {
  if (process.platform !== 'win32') { t.skip('Windows ACL 语义仅在 win32 验证'); return }
  const dir = tmp(t)
  const mock = fileURLToPath(new URL('./helpers/acl-spawn-mock.cjs', import.meta.url))
  const meterUrl = new URL('../overlay/dsh-onebot-qq/lib/foreground-usage.js', import.meta.url).href
  const runner = join(dir, 'acl-runner.mjs')
  writeFileSync(runner, `
import { ForegroundUsageMeter } from ${JSON.stringify(meterUrl)};
const [dataDir, writer] = process.argv.slice(2);
const account='SIM_R3_ACL_FAIL_ACCOUNT', scope={account,generation:1,connected:true,session:{id:'s'},agent:{id:'a'}};
let v={uncachedInputTokens:10,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0}, clock=1000;
const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir,writer});
m.observe('c',scope,{seq:1,type:'turn/start',data:{turn:1}});
m.observe('c',scope,{seq:2,type:'assistant/message',data:{turn:1,usage:{inputTokens:1}}});
v={uncachedInputTokens:15,outputTokens:2,cacheReadTokens:0,cacheWriteTokens:0};
m.observe('c',scope,{seq:3,type:'turn/end',data:{turn:1,reason:{kind:'completed'}}});
const s=m.retainedSummary({account});
console.log(JSON.stringify({persist:m.persistenceGaps({account}),state:s.state,reason:s.reason,samples:s.samples,
  totals:s.totals,gaps:s.gaps,integrity:s.integrity}));
`)
  const result = spawnSync(process.execPath, ['--require', mock, runner, dir, '34343434'], {
    encoding: 'utf8', timeout: 15000, env: { ...process.env, R4_ACL_MOCK: 'icacls-fail' },
  })
  assert.equal(result.status, 0, result.stderr || result.stdout)
  const report = JSON.parse((result.stdout || '').trim().split('\n').pop())
  assert.deepEqual(report.persist, { attempted: 1, persisted: 0, skipped: 1, reasons: { 'acl-unverified': 1 } })
  assert.equal(report.state, 'degraded')
  assert.equal(report.gaps.inProcessUnrecordedSamples, 1)
  assert.deepEqual(report.gaps.inProcessUnrecordedByReason, { 'acl-unverified': 1 })
  assert.equal(report.gaps.knownMissingSamples, 1)
  assert.equal(report.gaps.missingSamplesUnknown, true)
  assert.equal(report.gaps.unknownMissingSamples, null)
  assert.equal(report.totals.totalTokens, null)
  // 不绕过 ACL：账本与诊断侧车均不得出现任何文件
  for (const sub of ['qq-foreground-usage', 'qq-foreground-usage-state']) {
    const p = join(dir, sub)
    assert.equal(existsSync(p) ? readdirSync(p).filter(n => n.startsWith(TAG)).length : 0, 0, sub + ' 不得写入')
  }
  // 重启后不伪称精确缺失或健康：缺失数显式未知，且无持久记录可伪造
  const restarted = restartSummary(dir)
  assert.notEqual(restarted.state, 'ok')
  assert.equal(restarted.gaps.missingSamplesUnknown, true)
  assert.equal(restarted.gaps.unknownMissingSamples, null)
})

test('R3 N1 发布临时文件残留：死进程残留被清理、活进程等待者临时文件保留', async t => {
  const dir = tmp(t)
  mkdirSync(ledgerDir(dir), { recursive: true })
  mkdirSync(lockDir(dir), { recursive: true })
  const deadTmp = lockFile(dir) + '.tmp-deadbeef0000'
  writeFileSync(deadTmp, JSON.stringify({ v: 2, pid: 2147483647, token: 'd'.repeat(32), at: 1, startedAt: 1 }))
  const emptyTmp = lockFile(dir) + '.tmp-0badf00d0000'
  writeFileSync(emptyTmp, '')
  const partialTmp = lockFile(dir) + '.tmp-0badf00d0001'
  writeFileSync(partialTmp, '{"v":2,"pid":12')
  const sleeper = spawn(process.execPath, ['-e', 'setTimeout(()=>{},4000)'], { stdio: 'ignore' })
  t.after(() => { try { sleeper.kill('SIGKILL') } catch {} })
  const livePayload = JSON.stringify({ v: 2, pid: sleeper.pid, token: 'f'.repeat(32), at: Date.now(), startedAt: 1 })
  const liveTmp = lockFile(dir) + '.tmp-cafebabe0000'
  writeFileSync(liveTmp, livePayload)
  const h = harness(dir, { writer: '14141414' })
  h.turn(1, 1)
  assert.equal(existsSync(deadTmp), false, '死进程残留的发布临时文件应在下次加锁时清理')
  assert.equal(existsSync(emptyTmp), false, '空残留发布临时文件应被清理')
  assert.equal(existsSync(partialTmp), false, '半写残留发布临时文件应被清理')
  assert.equal(existsSync(liveTmp), true, '活进程等待者的发布临时文件不得被删除')
  assert.equal(readFileSync(liveTmp, 'utf8'), livePayload)
  const exited = new Promise(resolve => sleeper.once('exit', resolve))
  sleeper.kill('SIGKILL')
  await exited
  h.turn(4, 2)
  assert.equal(existsSync(liveTmp), false, '进程死亡后其残留发布临时文件应被清理')
  assert.deepEqual(readdirSync(lockDir(dir)), [], '恢复后锁目录不残留锁/临时文件')
  assert.equal(restartSummary(dir).samples, 2)
})
