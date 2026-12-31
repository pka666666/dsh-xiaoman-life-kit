// R4-V02-RUNTIME independent Windows filesystem/concurrency/fault probe (synthetic only).
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, readdirSync, lstatSync, chmodSync, existsSync, truncateSync, statSync } from 'node:fs'
import { tmpdir, release } from 'node:os'
import { join, resolve } from 'node:path'
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'

const [rootArg, outArg] = process.argv.slice(2)
if (!rootArg || !outArg) throw Error('usage: node probe-fs.mjs <candidate-worktree> <out.json>')
const root = resolve(rootArg)
const meterUrl = pathToFileURL(join(root, 'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href
const { ForegroundUsageMeter } = await import(meterUrl)
const { exportQqForegroundLedger } = await import(pathToFileURL(join(root, 'scripts/t02-qq-foreground-export.mjs')).href)
const { parseDocument, compareMeasurements } = await import(pathToFileURL(join(root, 'scripts/t02-metering-compare.mjs')).href)

const ACCOUNT = 'SIM_FS_ACCOUNT'
const tag = createHash('sha256').update('xiaoman-qq-foreground-v1\0' + ACCOUNT).digest('hex').slice(0, 16)
const results = { meta: { node: process.version, os: 'Windows ' + release() }, scenarios: {}, findings: {} }
const tmp = p => mkdtempSync(join(tmpdir(), 'r4v02-fs-' + (p || '')))

// Worker: writes N completed turns into shared dataDir using its own unique writer id.
const workerCode = (mode) => `
import { ForegroundUsageMeter } from ${JSON.stringify(meterUrl)}
const [dataDir, account, writer, nStr, maxStr] = process.argv.slice(2)
const N=Number(nStr), maxFileBytes=Number(maxStr)
const scope={account,generation:1,connected:true,session:{id:'S-'+writer},agent:{id:'A-'+writer}}
let v={uncachedInputTokens:0,outputTokens:0,cacheReadTokens:0,cacheWriteTokens:0}, clock=Date.now(), seq=0, turn=0
const m=new ForegroundUsageMeter({read:()=>v,now:()=>clock++,dataDir,writer,maxFileBytes})
const writeTurn=()=>{turn++;m.observe('private:'+writer,scope,{seq:++seq,type:'turn/start',data:{turn}});m.observe('private:'+writer,scope,{seq:++seq,type:'assistant/message',data:{turn,usage:{inputTokens:1}}});v={uncachedInputTokens:v.uncachedInputTokens+1,outputTokens:v.outputTokens+1,cacheReadTokens:0,cacheWriteTokens:0};m.observe('private:'+writer,scope,{seq:++seq,type:'turn/end',data:{turn,reason:{kind:'completed'}}})}
${mode === 'loop' ? 'for(;;) writeTurn()' : 'for(let i=0;i<N;i++) writeTurn(); m.dispose()'}
`
function inspect(dir, account = ACCOUNT) {
  const t = createHash('sha256').update('xiaoman-qq-foreground-v1\0' + account).digest('hex').slice(0, 16)
  const ldir = join(dir, 'qq-foreground-usage')
  const out = { files: [], totalLines: 0, valid: 0, bad: 0, observed: 0, writers: distinctSet(), samples: [], badExamples: 0, totalTokensSum: 0, inconsistentTotals: 0 }
  if (!existsSync(ldir)) return out
  for (const f of readdirSync(ldir).sort()) {
    const p = join(ldir, f), st = lstatSync(p)
    const rec = { name: f.replace(t, '<tag>'), bytes: st.size, lines: 0, valid: 0, bad: 0, isFile: st.isFile() }
    if (st.isFile()) {
      const txt = readFileSync(p, 'utf8')
      for (const line of txt.split('\n')) {
        if (!line) continue
        rec.lines++; out.totalLines++
        try {
          const row = JSON.parse(line); rec.valid++; out.valid++
          if (out.writers) out.writers.add(row.writer)
          if (typeof row.sample === 'number') out.samples.push(row.sample)
          if (row.coverage === 'qq-foreground-projection-delta' && row.status === 'observed-delta' && row.usage) {
            out.observed++
            const parts = row.usage.uncachedInputTokens + row.usage.outputTokens + row.usage.cacheReadTokens + row.usage.cacheWriteTokens
            if (parts !== row.usage.totalTokens) out.inconsistentTotals++
            out.totalTokensSum += row.usage.totalTokens
          }
        } catch { rec.bad++; out.bad++; out.badExamples++ }
      }
    }
    out.files.push(rec)
  }
  return out
}
function distinctSet() { return new Set() }

function spawnWorker(dir, writer, n, maxBytes, mode = 'n') {
  const script = join(dir, '_worker.mjs')
  if (!existsSync(script)) writeFileSync(script, workerCode(mode))
  return spawn(process.execPath, [script, join(dir, 'data'), ACCOUNT, writer, String(n), String(maxBytes)], { stdio: ['ignore', 'ignore', 'pipe'] })
}
async function runWorkers(workers, n, maxBytes) {
  const dir = tmp('conc-')
  const procs = []
  for (let w = 0; w < workers; w++) {
    const writer = (0x11111111 + w).toString(16).padStart(8, '0')
    const p = spawnWorker(dir, writer, n, maxBytes)
    let err = ''; p.stderr.on('data', d => err += d)
    procs.push(new Promise(res => p.on('exit', code => res({ code, err: err.slice(0, 120) }))))
  }
  const exits = await Promise.all(procs)
  const info = inspect(join(dir, 'data'))
  return { dir, exits, info }
}

// S1 single-process rotation at production max (512 KiB), enough rows to exceed one file
{
  const dir = tmp('single-')
  const hscope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 'S' }, agent: { id: 'A' } }
  let v = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, clock = 1000
  const m = new ForegroundUsageMeter({ read: () => v, now: () => clock++, dataDir: join(dir, 'data'), writer: 'aaaa1111' })
  for (let i = 1; i <= 1800; i++) {
    m.observe('c', hscope, { seq: i * 3 - 2, type: 'turn/start', data: { turn: i } })
    m.observe('c', hscope, { seq: i * 3 - 1, type: 'assistant/message', data: { turn: i, usage: { inputTokens: 1 } } })
    v = { uncachedInputTokens: v.uncachedInputTokens + 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }
    m.observe('c', hscope, { seq: i * 3, type: 'turn/end', data: { turn: i, reason: { kind: 'completed' } } })
  }
  const info = inspect(join(dir, 'data'))
  results.scenarios.singleProcessRotation512KiB = { expectedRows: 1800, files: info.files, valid: info.valid, bad: info.bad, observed: info.observed, retainedSamples: [Math.min(...info.samples), Math.max(...info.samples)], totalTokensSum: info.totalTokensSum, summary: m.retainedSummary({ account: ACCOUNT }).samples }
  assert.equal(info.bad, 0); assert.equal(info.files.length, 2)
}

// S2 concurrency no rotation (512 KiB) 4 workers x 300 -> all rows should fit
results.scenarios.concurrentNoRotation = await (async () => {
  const { exits, info } = await runWorkers(4, 300, 512 * 1024)
  const r = { workers: 4, turnsPerWorker: 300, expectedRows: 1200, exitCodes: exits.map(e => e.code), stderrNonEmpty: exits.filter(e => e.err).length, files: info.files, valid: info.valid, bad: info.bad, observed: info.observed, writers: info.writers.size, totalTokensSum: info.totalTokensSum, inconsistentTotals: info.inconsistentTotals }
  assert.equal(r.valid, 1200); assert.equal(r.bad, 0)
  return r
})()

// S3 concurrency with rotation at 512 KiB (6 x 320 = 1920 rows ~700 KiB forces rotation)
results.scenarios.concurrentRotation512KiB = await (async () => {
  const { exits, info } = await runWorkers(6, 320, 512 * 1024)
  const r = { workers: 6, turnsPerWorker: 320, expectedRows: 1920, exitCodes: exits.map(e => e.code), stderrNonEmpty: exits.filter(e => e.err).length, files: info.files, valid: info.valid, bad: info.bad, observed: info.observed, writers: info.writers.size, inconsistentTotals: info.inconsistentTotals, maxObservedFileBytes: Math.max(0, ...info.files.map(f => f.bytes)), budgetBytes: 512 * 1024 }
  r.filesOverBudget = r.files.filter(f => f.bytes > 512 * 1024).length
  return r
})()

// S4 stress concurrency with tiny rotation budget (2 KiB x 6 x 150; 300 B x 4 x 60)
results.scenarios.concurrentTinyRotation = []
for (const [workers, n, budget] of [[6, 150, 2048], [4, 60, 300]]) {
  const { info } = await runWorkers(workers, n, budget)
  results.scenarios.concurrentTinyRotation.push({ workers, turnsPerWorker: n, budgetBytes: budget, expectedRows: workers * n, files: info.files, valid: info.valid, bad: info.bad, observed: info.observed, writers: info.writers.size, maxObservedFileBytes: Math.max(0, ...info.files.map(f => f.bytes)), filesOverBudget: info.files.filter(f => f.bytes > budget).length })
}

// S5 real forced termination of a busy writer (12 rounds): look for torn tails / unreadable lines
results.scenarios.forcedTermination = await (async () => {
  const rows = []
  for (let r = 0; r < 12; r++) {
    const dir = tmp('kill-')
    const budget = r % 2 ? 2048 : 512 * 1024
    const p = spawnWorker(dir, 'bbbb2222', 0, budget, 'loop')
    await new Promise(res => setTimeout(res, r % 2 ? 25 + Math.random() * 35 : 15 + Math.random() * 20))
    spawnSync('taskkill', ['/PID', String(p.pid), '/F', '/T'], { stdio: 'ignore' })
    await new Promise(res => p.on('exit', res))
    const info = inspect(join(dir, 'data'))
    const files = info.files
    let endsNL = true
    for (const f of files) { if (f.isFile && f.bytes > 0) { const txt = readFileSync(join(dir, 'data', 'qq-foreground-usage', f.name === '<tag>.jsonl' ? tag + '.jsonl' : tag + '.jsonl.old'), 'utf8'); if (!txt.endsWith('\n')) endsNL = false } }
    rows.push({ round: r, budget, files: files.length, bytes: files.map(f => f.bytes), valid: info.valid, bad: info.bad, observed: info.observed, allFilesEndWithNewline: endsNL })
  }
  return { rounds: rows.length, totalValid: rows.reduce((n, r) => n + r.valid, 0), totalBad: rows.reduce((n, r) => n + r.bad, 0), roundsWithoutTornTail: rows.filter(r => r.bad === 0 && r.allFilesEndWithNewline).length, rows }
})()

// S6 injected tail truncation (deterministic crash-during-write) + subsequent append
results.findings.injectedTornTail = await (async () => {
  const dir = tmp('tail-'), data = join(dir, 'data')
  const scope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 'S' }, agent: { id: 'A' } }
  let v = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, clock = 1000
  const m = new ForegroundUsageMeter({ read: () => v, now: () => clock++, dataDir: data, writer: 'aaaa1111' })
  const turn = () => { const t = clock; m.observe('c', scope, { seq: t, type: 'turn/start', data: { turn: t } }); m.observe('c', scope, { seq: t + 1, type: 'assistant/message', data: { turn: t, usage: { inputTokens: 1 } } }); v = { uncachedInputTokens: v.uncachedInputTokens + 1, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }; m.observe('c', scope, { seq: t + 2, type: 'turn/end', data: { turn: t, reason: { kind: 'completed' } } }); clock = t + 3 }
  turn(); turn()
  const file = join(data, 'qq-foreground-usage', tag + '.jsonl')
  const raw = readFileSync(file, 'utf8')
  truncateSync(file, Buffer.byteLength(raw) - 20)
  const afterCrash = m.retainedSummary({ account: ACCOUNT })
  turn() // new valid row appended onto partial line
  const afterAppend = m.retainedSummary({ account: ACCOUNT })
  let exportOutcome
  try { const d = exportQqForegroundLedger({ dataDir: data, account: ACCOUNT }); exportOutcome = { ok: true, rows: d.rows.length } } catch (e) { exportOutcome = { ok: false, error: e.message } }
  return { validRowsBeforeCrash: 2, afterCrashSummary: { samples: afterCrash.samples, observed: afterCrash.observed }, afterNextAppendSummary: { samples: afterAppend.samples, observed: afterAppend.observed, totals: afterAppend.totals }, inMemoryObserved: m.snapshot(scope).length, exportOutcome }
})()

// S7 fault injection: .old directory / oversized .old / unwritable current / junction dir
results.findings.faultInjection = await (async () => {
  const mk = (budget) => {
    const dir = tmp('fault-'), data = join(dir, 'data')
    const scope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 'S' }, agent: { id: 'A' } }
    let v = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, clock = 1000
    const m = new ForegroundUsageMeter({ read: () => v, now: () => clock++, dataDir: data, writer: 'aaaa1111', maxFileBytes: budget })
    const turn = () => { clock += 3; m.observe('c', scope, { seq: clock, type: 'turn/start', data: { turn: clock } }); m.observe('c', scope, { seq: clock + 1, type: 'assistant/message', data: { turn: clock, usage: { inputTokens: 1 } } }); v = { uncachedInputTokens: v.uncachedInputTokens + 1, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }; m.observe('c', scope, { seq: clock + 2, type: 'turn/end', data: { turn: clock, reason: { kind: 'completed' } } }) ; clock += 0 }
    // avoid duplicate seq: advance
    return { dir, data, m, scope, turn: () => { const t = ++turnCounter; m.observe('c', scope, { seq: t * 3 - 2, type: 'turn/start', data: { turn: t } }); m.observe('c', scope, { seq: t * 3 - 1, type: 'assistant/message', data: { turn: t, usage: { inputTokens: 1 } } }); v = { uncachedInputTokens: v.uncachedInputTokens + 1, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }; m.observe('c', scope, { seq: t * 3, type: 'turn/end', data: { turn: t, reason: { kind: 'completed' } } }) } }
  }
  let turnCounter = 0
  const out = {}
  // .old directory
  turnCounter = 0; let h = mk(200); h.turn()
  const ldir = join(h.data, 'qq-foreground-usage'), cur = join(ldir, tag + '.jsonl'), old = cur + '.jsonl.old'.replace('.jsonl.old', '.old')
  const oldPath = cur + '.old'
  mkdirSync(oldPath)
  const before = lstatSync(cur).size
  h.turn(); h.turn()
  out.oldDirectory = { currentBytesBefore: before, currentBytesAfter: lstatSync(cur).size, memoryRows: h.m.snapshot(h.scope).length, retainedSamples: h.m.retainedSummary({ account: ACCOUNT }).samples, retainedObserved: h.m.retainedSummary({ account: ACCOUNT }).observed }
  // oversized .old
  turnCounter = 0; h = mk(200); h.turn()
  const ldir2 = join(h.data, 'qq-foreground-usage'), cur2 = join(ldir2, tag + '.jsonl'), old2 = cur2 + '.old'
  writeFileSync(old2, 'x'.repeat(2 * 1024 * 1024 + 1))
  const before2 = lstatSync(cur2).size
  h.turn(); h.turn()
  out.oversizedOld = { oldBytes: lstatSync(old2).size, currentBytesBefore: before2, currentBytesAfter: lstatSync(cur2).size, memoryRows: h.m.snapshot(h.scope).length, retainedSamples: h.m.retainedSummary({ account: ACCOUNT }).samples }
  // read-only current file
  turnCounter = 0; h = mk(512 * 1024); h.turn()
  const ldir3 = join(h.data, 'qq-foreground-usage'), cur3 = join(ldir3, tag + '.jsonl')
  chmodSync(cur3, 0o444)
  h.turn(); h.turn()
  out.readOnlyCurrent = { memoryRows: h.m.snapshot(h.scope).length, retainedSamples: h.m.retainedSummary({ account: ACCOUNT }).samples, currentBytes: lstatSync(cur3).size }
  chmodSync(cur3, 0o666)
  // directory replaced by junction to outside target
  const dir4 = tmp('junc-'), outside = tmp('outside-'); mkdirSync(join(outside, 'target'), { recursive: true })
  const data4 = join(dir4, 'data'); mkdirSync(data4, { recursive: true })
  const j = spawnSync('cmd', ['/c', 'mklink', '/J', join(data4, 'qq-foreground-usage'), join(outside, 'target')], { encoding: 'utf8' })
  out.junction = { created: j.status === 0 }
  if (j.status === 0) {
    let v = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, clock = 1000
    const scope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 'S' }, agent: { id: 'A' } }
    const m = new ForegroundUsageMeter({ read: () => v, now: () => clock++, dataDir: data4, writer: 'aaaa1111' })
    m.observe('c', scope, { seq: 1, type: 'turn/start', data: { turn: 1 } }); m.observe('c', scope, { seq: 2, type: 'assistant/message', data: { turn: 1, usage: { inputTokens: 1 } } }); v = { uncachedInputTokens: 1, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }; m.observe('c', scope, { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
    out.junction = { created: true, outsideWrittenFiles: readdirSync(join(outside, 'target')).length, memoryRows: m.snapshot(scope).length, retainedSamples: m.retainedSummary({ account: ACCOUNT }).samples }
  }
  return out
})()

// S8 Windows permission reality: mode bits and inherited ACL summary (redacted)
results.findings.windowsPermissions = (() => {
  const dir = tmp('perm-'), data = join(dir, 'data')
  const scope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 'S' }, agent: { id: 'A' } }
  let v = { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, clock = 1000
  const m = new ForegroundUsageMeter({ read: () => v, now: () => clock++, dataDir: data, writer: 'aaaa1111' })
  m.observe('c', scope, { seq: 1, type: 'turn/start', data: { turn: 1 } }); m.observe('c', scope, { seq: 2, type: 'assistant/message', data: { turn: 1, usage: { inputTokens: 1 } } }); v = { uncachedInputTokens: 1, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }; m.observe('c', scope, { seq: 3, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  const ldir = join(data, 'qq-foreground-usage'), file = join(ldir, tag + '.jsonl')
  const dMode = (lstatSync(ldir).mode & 0o777).toString(8), fMode = (lstatSync(file).mode & 0o777).toString(8)
  const parseAcl = p => { const r = spawnSync('icacls', [p], { encoding: 'utf8' }); const lines = (r.stdout || '').split(/\r?\n/).filter(l => l.includes(':')); const aces = lines.slice(0, -1); return { aceCount: aces.length, hasInherited: r.stdout.includes('(I)'), nonOwnerAllowEntries: aces.filter(l => /\(F\)|\(M\)|\(W\)/.test(l)).length } }
  return { dirModeReportedByNode: dMode, fileModeReportedByNode: fMode, requestedModes: { dir: '0700', file: '0600' }, dirAcl: parseAcl(ldir), fileAcl: parseAcl(file), note: 'Node mode bits are 0666 on Windows; ACLs inherit parent directory ACEs; mode 0700/0600 are not enforced as POSIX ACLs' }
})()

// S9 reader/exporter during active rotation: only stable snapshot or generic retry errors
results.findings.readerRace = await (async () => {
  const dir = tmp('race-')
  const p = spawnWorker(dir, 'cccc3333', 0, 2048, 'loop')
  await new Promise(res => setTimeout(res, 150))
  const stats = { ok: 0, rotationRetry: 0, missingOrEmpty: 0, other: 0, maxRows: 0, otherMessages: [] }
  const t0 = Date.now()
  while (Date.now() - t0 < 700) {
    try { const d = exportQqForegroundLedger({ dataDir: join(dir, 'data'), account: ACCOUNT }); stats.ok++; stats.maxRows = Math.max(stats.maxRows, d.rows.length) }
    catch (e) {
      const m = e.message
      if (/读取期间变化|读取期间轮转/.test(m)) stats.rotationRetry++
      else if (/未找到|没有可导出/.test(m)) stats.missingOrEmpty++
      else { stats.other++; if (stats.otherMessages.length < 3) stats.otherMessages.push(m) }
    }
  }
  spawnSync('taskkill', ['/PID', String(p.pid), '/F', '/T'], { stdio: 'ignore' }); await new Promise(res => p.on('exit', res))
  return stats
})()

writeFileSync(outArg, JSON.stringify(results, null, 2))
console.log(JSON.stringify({ scenarios: Object.keys(results.scenarios).length, findings: Object.keys(results.findings).length, out: outArg }))
