// T02 计量账本恢复与边界反例（受控离线测试）：残行自愈、异常轮转目标隔离、
// 单文件损坏不隐藏有效行、摘要/导出分量校验一致、严格容量与缺口标记、
// 跨进程锁/强制终止/陈旧锁、Windows ACL 语义、generation 与超范围时钟。
// 仅使用合成账号/事件/临时目录，不连接真实 Host/QQ/模型，不产生费用。
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync, existsSync } from 'node:fs'
import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ForegroundUsageMeter } from '../overlay/dsh-onebot-qq/lib/foreground-usage.js'
import { exportQqForegroundLedger } from '../scripts/t02-qq-foreground-export.mjs'

const ACCOUNT = 'SIM_RECOVERY_ACCOUNT_SECRET'
const CHAT = 'private:SIM_RECOVERY_CHAT_SECRET'
const METER_URL = new URL('../overlay/dsh-onebot-qq/lib/foreground-usage.js', import.meta.url).href
const proj = (i = 0, o = 0, r = 0, w = 0) => ({ uncachedInputTokens: i, outputTokens: o, cacheReadTokens: r, cacheWriteTokens: w })
const tagOf = account => createHash('sha256').update('xiaoman-qq-foreground-v1\0' + account).digest('hex').slice(0, 16)
const tmp = t => { const dir = mkdtempSync(join(tmpdir(), 't02-ledger-recovery-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir }
const ledgerDir = dir => join(dir, 'qq-foreground-usage')
const ledgerFile = (dir, account = ACCOUNT) => join(ledgerDir(dir), tagOf(account) + '.jsonl')
const lockDirOf = dir => join(dir, 'qq-foreground-usage-locks')
const lockFileFor = dir => join(lockDirOf(dir), tagOf(ACCOUNT) + '.lock')

function harness(dir, { writer = 'aaaa1111', maxFileBytes, now } = {}) {
  let value = proj(100, 20, 10, 5), clock = 1000
  const scope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 'SIM_SESSION' }, agent: { id: 'SIM_AGENT' } }
  const meter = new ForegroundUsageMeter({ read: () => value, now: now ?? (() => clock++), dataDir: dir, writer, maxFileBytes })
  const emit = (seq, type, turn, extra = {}, binding = scope) => meter.observe(CHAT, binding, { seq, type, data: { turn, ...extra } })
  const turn = (baseSeq, turnNo, delta = [5, 8, 3, 1]) => {
    emit(baseSeq, 'turn/start', turnNo)
    emit(baseSeq + 1, 'assistant/message', turnNo, { usage: { inputTokens: 1 }, message: { content: 'SECRET_BODY' } })
    value = proj(value.uncachedInputTokens + delta[0], value.outputTokens + delta[1], value.cacheReadTokens + delta[2], value.cacheWriteTokens + delta[3])
    emit(baseSeq + 2, 'turn/end', turnNo, { reason: { kind: 'completed' } })
  }
  return { meter, scope, emit, turn }
}

function workerCode(mode) {
  return `
import { ForegroundUsageMeter } from ${JSON.stringify(METER_URL)};
const [dataDir, account, writer, nStr, maxStr] = process.argv.slice(2);
const N=Number(nStr), maxFileBytes=Number(maxStr);
const scope={account,generation:1,connected:true,session:{id:'S-'+writer},agent:{id:'A-'+writer}};
let v={uncachedInputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0}, clock=1000, seq=0, turn=0;
const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir,writer,maxFileBytes});
const writeTurn=()=>{
  turn++;
  m.observe('private:'+writer,scope,{seq:++seq,type:'turn/start',data:{turn}});
  m.observe('private:'+writer,scope,{seq:++seq,type:'assistant/message',data:{turn,usage:{inputTokens:1}}});
  v={uncachedInputTokens:v.uncachedInputTokens+1,outputTokens:v.outputTokens+2,cacheReadTokens:0,cacheWriteTokens:0};
  m.observe('private:'+writer,scope,{seq:++seq,type:'turn/end',data:{turn,reason:{kind:'completed'}}});
};
${mode === 'loop' ? 'for(;;) writeTurn()' : 'for(let i=0;i<N;i++) writeTurn(); m.dispose()'}
`
}
function spawnWorker(scriptDir, dataDir, writer, n, maxBytes, mode = 'n') {
  const script = join(scriptDir, '_worker_' + mode + '.mjs')
  if (!existsSync(script)) writeFileSync(script, workerCode(mode))
  const child = spawn(process.execPath, [script, dataDir, ACCOUNT, writer, String(n), String(maxBytes)], { stdio: ['ignore', 'ignore', 'pipe'] })
  const done = new Promise(resolve => {
    let stderr = ''
    child.stderr.on('data', chunk => { stderr += chunk })
    child.on('exit', code => resolve({ code, stderr }))
  })
  return { child, done }
}

test('T02 账本残行：未终止尾行不永久毒化后续追加，修复后新记录可读且缺口显式', t => {
  const dir = tmp(t), h = harness(dir, { writer: 'aaaa1111' })
  h.turn(1, 1)
  const file = ledgerFile(dir)
  const raw = readFileSync(file, 'utf8')
  writeFileSync(file, raw.slice(0, raw.length - 20))
  const before = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(before.samples, 0)
  assert.equal(before.integrity.tornTail, true)
  assert.ok(before.integrity.damagedLines >= 1)
  assert.equal(before.totals.totalTokens, null)
  assert.throws(() => exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT }), /解析失败/)
  h.turn(4, 2)
  const after = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(after.samples, 1)
  assert.equal(after.observed, 1)
  assert.equal(after.totals.totalTokens, 17)
  assert.equal(after.integrity.damagedLines, 0)
  assert.equal(after.integrity.invalidRows, 0)
  assert.ok(after.gaps.evictedOrMissingSamples >= 1)
  const doc = exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT })
  assert.equal(doc.rows.length, 1)
  assert.equal(doc.rows[0].usage.totalTokens, 17)
  // 缺少结尾换行的完整行应补换行保留，而不是被截断丢弃
  const dir2 = tmp(t), h2 = harness(dir2, { writer: 'bbbb2222' })
  h2.turn(1, 1)
  const file2 = ledgerFile(dir2)
  writeFileSync(file2, readFileSync(file2, 'utf8').trimEnd())
  h2.turn(4, 2)
  const s2 = h2.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(s2.samples, 2)
  assert.equal(s2.observed, 2)
  assert.equal(s2.totals.totalTokens, 34)
  assert.equal(s2.integrity.damagedLines, 0)
  assert.equal(exportQqForegroundLedger({ dataDir: dir2, account: ACCOUNT }).rows.length, 2)
})

test('T02 异常轮转目标：目录/超大旧文件被隔离而不停摆，读侧单文件损坏不隐藏有效数据', t => {
  const dir = tmp(t), h = harness(dir, { writer: 'cccc3333', maxFileBytes: 200 })
  h.turn(1, 1)
  const ld = ledgerDir(dir), cur = ledgerFile(dir), old = cur + '.old'
  mkdirSync(old)
  writeFileSync(join(old, 'keep.txt'), 'keep')
  const partial = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(partial.samples, 1)
  assert.equal(partial.observed, 1)
  assert.equal(partial.integrity.damagedFiles, 1)
  assert.equal(partial.totals.totalTokens, null)
  assert.equal(h.meter.retainedRows({ account: ACCOUNT }).length, 1)
  h.turn(4, 2)
  h.turn(7, 3)
  const files = readdirSync(ld)
  const quarantined = files.find(name => name.startsWith(tagOf(ACCOUNT) + '.jsonl.old.quarantine-'))
  assert.ok(quarantined, 'an abnormal .old directory is quarantined, not deleted')
  assert.equal(readFileSync(join(ld, quarantined, 'keep.txt'), 'utf8'), 'keep')
  assert.equal(lstatSync(old).isFile(), true)
  const after = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(after.samples, 2)
  assert.equal(after.observed, 2)
  assert.equal(after.totals.totalTokens, 34)
  assert.ok(after.integrity.quarantinedFiles >= 1)
  assert.equal(after.integrity.damagedFiles, 0)
  assert.equal(exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT }).rows.length, 2)

  const dir2 = tmp(t), h2 = harness(dir2, { writer: 'dddd4444', maxFileBytes: 200 })
  h2.turn(1, 1)
  const cur2 = ledgerFile(dir2), old2 = cur2 + '.old'
  writeFileSync(old2, Buffer.alloc(2 * 1024 * 1024 + 1, 0x78))
  const oversizeRead = h2.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(oversizeRead.samples, 1)
  assert.equal(oversizeRead.integrity.damagedFiles, 1)
  assert.equal(oversizeRead.totals.totalTokens, null)
  h2.turn(4, 2)
  const recovered = h2.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(recovered.samples, 2)
  assert.equal(recovered.totals.totalTokens, 34)
  assert.ok(recovered.integrity.quarantinedFiles >= 1)
  assert.ok(readdirSync(ledgerDir(dir2)).some(name => name.includes('.quarantine-')))

  const dir3 = tmp(t), h3 = harness(dir3, { writer: 'eeee6666' })
  h3.turn(1, 1)
  writeFileSync(ledgerFile(dir3) + '.old', '{broken\n')
  const contentDamaged = h3.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(contentDamaged.samples, 1)
  assert.equal(contentDamaged.integrity.damagedLines >= 1, true)
  assert.equal(contentDamaged.totals.totalTokens, null)
  assert.equal(h3.meter.retainedRows({ account: ACCOUNT }).length, 1)
})

test('T02 摘要与导出校验一致：分量总数不一致/篡改行不计入已观测合计', t => {
  const dir = tmp(t), h = harness(dir, { writer: 'ffff7777' })
  h.turn(1, 1)
  h.turn(4, 2)
  const file = ledgerFile(dir)
  const lines = readFileSync(file, 'utf8').trim().split('\n').map(line => JSON.parse(line))
  lines[0].usage.totalTokens = 999
  writeFileSync(file, lines.map(row => JSON.stringify(row)).join('\n') + '\n')
  const summary = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(summary.invalidRows ?? summary.integrity.invalidRows, 1)
  assert.equal(summary.observed, 1)
  assert.equal(summary.samples, 1)
  assert.equal(summary.totals.totalTokens, null)
  assert.throws(() => exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT }), /计量结构非法/)
  // 合法行仍可单独读取，不因另一行篡改而全部消失
  assert.equal(h.meter.retainedRows({ account: ACCOUNT }).length, 1)
})

test('T02 严格容量边界与淘汰缺口：预算内两代文件、样本连续范围与未知缺口标记', t => {
  const dir = tmp(t), h = harness(dir, { writer: '11112222', maxFileBytes: 800 })
  for (let i = 0; i < 8; i++) h.turn(1 + i * 3, i + 1)
  const ld = ledgerDir(dir)
  const files = readdirSync(ld).sort()
  assert.deepEqual(files, [tagOf(ACCOUNT) + '.jsonl', tagOf(ACCOUNT) + '.jsonl.old'])
  for (const name of files) assert.ok(lstatSync(join(ld, name)).size <= 800, 'strict per-file byte budget')
  const summary = h.meter.retainedSummary({ account: ACCOUNT })
  assert.equal(summary.samples, 4)
  assert.equal(summary.observed, 4)
  assert.equal(summary.totals.totalTokens, 4 * 17)
  assert.equal(summary.integrity.damagedLines, 0)
  assert.ok(summary.gaps.evictedOrMissingSamples >= 4)
  assert.equal(summary.gaps.windowComplete, false)
  assert.equal(summary.coverageBoundary, 'retained-window-not-complete-target')
  assert.equal(exportQqForegroundLedger({ dataDir: dir, account: ACCOUNT }).rows.length, 4)
})

test('T02 并发与锁：多进程写入不交错/不损坏，预算严格，陈旧锁可恢复，强杀后继续自愈', async t => {
  const dir = tmp(t)
  const writers = ['11111111', '22222222', '33333333', '44444444']
  const runs = writers.map(writer => spawnWorker(dir, dir, writer, 30, 512 * 1024))
  const exits = await Promise.all(runs.map(run => run.done))
  for (const exit of exits) {
    assert.equal(exit.code, 0)
    assert.equal(exit.stderr, '')
  }
  const inspector = new ForegroundUsageMeter({ read: () => null, dataDir: dir })
  const summary = inspector.retainedSummary({ account: ACCOUNT })
  assert.equal(summary.samples, 120)
  assert.equal(summary.observed, 120)
  assert.equal(summary.integrity.damagedLines, 0)
  assert.equal(summary.integrity.invalidRows, 0)
  assert.equal(summary.totals.uncachedInputTokens, 120)
  assert.equal(summary.totals.outputTokens, 240)
  assert.equal(summary.totals.totalTokens, 360)
  assert.equal(summary.gaps.evictedOrMissingSamples, 0)
  assert.equal(summary.gaps.duplicateSamples, 0)
  assert.equal(readdirSync(ledgerDir(dir)).filter(name => name.endsWith('.lock')).length, 0)
  assert.equal(existsSync(lockDirOf(dir)) ? readdirSync(lockDirOf(dir)).length : 0, 0)

  const dir2 = tmp(t)
  const runs2 = writers.slice(0, 2).map(writer => spawnWorker(dir2, dir2, writer, 20, 800))
  const exits2 = await Promise.all(runs2.map(run => run.done))
  for (const exit of exits2) assert.equal(exit.code, 0)
  const inspector2 = new ForegroundUsageMeter({ read: () => null, dataDir: dir2 })
  const summary2 = inspector2.retainedSummary({ account: ACCOUNT })
  assert.ok(summary2.samples >= 1 && summary2.observed === summary2.samples)
  assert.equal(summary2.integrity.damagedLines, 0)
  assert.ok(summary2.gaps.evictedOrMissingSamples > 0)
  for (const name of readdirSync(ledgerDir(dir2))) {
    assert.ok(lstatSync(join(ledgerDir(dir2), name)).size <= 800, 'strict budget under concurrent rotation')
  }

  // 已死进程 PID 的陈旧锁自动回收
  const dir3 = tmp(t), h3 = harness(dir3, { writer: '55555555' })
  mkdirSync(ledgerDir(dir3), { recursive: true })
  mkdirSync(lockDirOf(dir3), { recursive: true })
  const lock3 = lockFileFor(dir3)
  writeFileSync(lock3, '2147483647')
  h3.turn(1, 1)
  assert.equal(existsSync(lock3), false)
  assert.equal(h3.meter.retainedSummary({ account: ACCOUNT }).samples, 1)

  // 活跃锁下观测失败不阻塞业务，内存样本仍保留；锁释放后继续落盘
  const dir4 = tmp(t), h4 = harness(dir4, { writer: '66666666' })
  mkdirSync(ledgerDir(dir4), { recursive: true })
  mkdirSync(lockDirOf(dir4), { recursive: true })
  const lock4 = lockFileFor(dir4)
  writeFileSync(lock4, String(process.pid))
  const started = Date.now()
  h4.turn(1, 1)
  assert.ok(Date.now() - started < 1500, 'live lock timeout stays bounded')
  assert.equal(h4.meter.snapshot(h4.scope).length, 1)
  assert.equal(existsSync(ledgerFile(dir4)), false)
  rmSync(lock4, { force: true })
  h4.turn(4, 2)
  assert.equal(h4.meter.retainedSummary({ account: ACCOUNT }).samples, 1)

  // 真实强制终止循环写入进程后，新进程继续写入并读取，无永久毒化
  const dir5 = tmp(t)
  const loop = spawnWorker(dir5, dir5, '77777777', 0, 2048, 'loop')
  await new Promise(resolve => setTimeout(resolve, 60))
  loop.child.kill('SIGKILL')
  await loop.done
  const h5 = harness(dir5, { writer: '88888888' })
  h5.turn(1, 1)
  const summary5 = h5.meter.retainedSummary({ account: ACCOUNT })
  assert.ok(summary5.samples >= 1)
  assert.equal(summary5.integrity.damagedLines + summary5.integrity.invalidRows, 0)
  assert.ok(summary5.observed >= 1)
  assert.doesNotThrow(() => exportQqForegroundLedger({ dataDir: dir5, account: ACCOUNT }))
})

test('T02 Windows 权限语义：Node mode 不作为 ACL 证明，账本目录应用所有者 ACL', t => {
  if (process.platform !== 'win32') {
    t.skip('Windows ACL 语义仅在 win32 验证')
    return
  }
  const dir = tmp(t), h = harness(dir, { writer: '99999999' })
  h.turn(1, 1)
  const ld = ledgerDir(dir), file = ledgerFile(dir)
  const dirMode = lstatSync(ld).mode & 0o777
  assert.notEqual(dirMode & 0o077, 0, 'Node mode bits on Windows do not express POSIX 0700')
  const icacls = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'icacls.exe')
  const acl = target => {
    const result = spawnSync(icacls, [target], { encoding: 'utf8' })
    assert.equal(result.status, 0)
    return result.stdout
  }
  const dirAcl = acl(ld), fileAcl = acl(file)
  assert.doesNotMatch(dirAcl, /\(I\)/, 'directory inheritance is removed')
  assert.equal((dirAcl.match(/\(F\)/g) || []).length, 1, 'only the owner full-control ACE remains')
  assert.doesNotMatch(fileAcl, /\((M|W)\)/, 'file does not grant modify/write to other principals')
  assert.equal((fileAcl.match(/\(F\)/g) || []).length, 1)
})

test('T02 输入边界：generation 必须为正整数，超范围有限时钟保留内存样本并跳过非法落盘', t => {
  const dir = tmp(t), h = harness(dir, { writer: 'aaaaaaaa' })
  const scope0 = { ...h.scope, generation: 0 }
  h.meter.observe(CHAT, scope0, { seq: 1, type: 'turn/start', data: { turn: 1 } })
  h.meter.observe(CHAT, scope0, { seq: 2, type: 'assistant/message', data: { turn: 1, usage: { inputTokens: 1 } } })
  h.meter.observe(CHAT, scope0, { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  assert.equal(h.meter.snapshot(scope0).length, 0)
  assert.equal(existsSync(ledgerFile(dir)), false)
  for (const generation of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    const badScope = { ...h.scope, generation }
    h.meter.observe(CHAT, badScope, { seq: 1, type: 'turn/start', data: { turn: 1 } })
    h.meter.observe(CHAT, badScope, { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    assert.equal(h.meter.snapshot().filter(row => row.generation === generation).length, 0)
  }
  for (const badNow of [() => 1e20, () => Infinity, () => NaN]) {
    const dir2 = tmp(t), h2 = harness(dir2, { writer: 'bbbbbbbb', now: badNow })
    assert.doesNotThrow(() => h2.turn(1, 1))
    const rows = h2.meter.snapshot(h2.scope)
    assert.equal(rows.length, 1)
    assert.equal(rows[0].status, 'observed-delta')
    assert.equal(rows[0].usage.totalTokens, 17)
    assert.equal(h2.meter.retainedRows({ account: ACCOUNT }).length, 0)
    assert.equal(existsSync(ledgerFile(dir2)), false)
  }
})
