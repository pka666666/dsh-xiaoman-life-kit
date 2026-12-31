import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'

const [root, outFile] = process.argv.slice(2)
const { ForegroundUsageMeter } = await import(pathToFileURL(path.join(root, 'overlay/dsh-onebot-qq/lib/foreground-usage.js')).href)
const { exportQqForegroundLedger } = await import(pathToFileURL(path.join(root, 'scripts/t02-qq-foreground-export.mjs')).href)
const ACCOUNT = 'synthetic-account'
const CHAT = 'private:10001'
const TAG = crypto.createHash('sha256').update('xiaoman-qq-foreground-v1\0' + ACCOUNT).digest('hex').slice(0, 16)
const ledgerDir = dataDir => path.join(dataDir, 'qq-foreground-usage')
const lockDir = dataDir => path.join(dataDir, 'qq-foreground-usage-locks')
const ledgerFile = dataDir => path.join(ledgerDir(dataDir), TAG + '.jsonl')
const oldFile = dataDir => ledgerFile(dataDir) + '.old'
const projection = u => ({ uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, ...u })

function makeMeter(dataDir, opts = {}) {
  let proj = projection()
  let now = 1700000000000
  const meter = new ForegroundUsageMeter({
    read: () => proj, dataDir, writer: opts.writer ?? 'abcdef01', maxFileBytes: opts.maxFileBytes ?? 512 * 1024,
    now: opts.now ?? (() => now += 1000), ...(opts.extra ?? {}),
  })
  const scope = { account: opts.account ?? ACCOUNT, generation: 1, connected: true, session: { id: 'synthetic-session' }, agent: { id: 'synthetic-agent' } }
  let seq = opts.seqStart ?? 0
  const turn = (turns = 1) => {
    for (let i = 0; i < turns; i++) {
      const turnNo = Math.floor(seq / 10) + 1
      seq += 1
      meter.observe(opts.chat ?? CHAT, scope, { seq, type: 'turn/start', data: { turn: turnNo } })
      proj = projection({ uncachedInputTokens: 5, outputTokens: 8, cacheReadTokens: 3, cacheWriteTokens: 1 })
      seq += 1
      meter.observe(opts.chat ?? CHAT, scope, { seq, type: 'assistant/message', data: { turn: turnNo, usage: { inputTokens: 5, outputTokens: 8, cacheReadTokens: 3, cacheWriteTokens: 1 } } })
      seq += 1
      meter.observe(opts.chat ?? CHAT, scope, { seq, type: 'turn/end', data: { turn: turnNo, reason: { kind: 'completed' } } })
      proj = projection()
    }
  }
  return { meter, scope, turn }
}
const summarize = m => {
  const s = m.retainedSummary({ account: ACCOUNT })
  return {
    samples: s.samples, observed: s.observed, unknown: s.unknown,
    totals: s.totals, damaged: s.damaged, integrity: s.integrity, gaps: s.gaps,
    cost: s.cost, coverage: s.coverage, coverageBoundary: s.coverageBoundary,
  }
}
const exportTry = (dataDir, account = ACCOUNT) => {
  try {
    const e = exportQqForegroundLedger({ dataDir, account })
    const observed = e.rows.filter(r => r.status === 'observed-delta')
    const exportedTotalTokens = observed.reduce((n, r) => n + r.usage.totalTokens, 0)
    return { ok: true, rows: e.rows.length, observed: observed.length, exportedTotalTokens: observed.length ? exportedTotalTokens : null, coverageBoundary: e.coverageBoundary, keys: Object.keys(e).sort() }
  }
  catch (e) { return { ok: false, error: String(e?.message || e).slice(0, 180) } }
}
const out = { meta: { node: process.version, platform: process.platform, osRelease: os.release() }, cases: {} }
const tmpBase = name => fs.mkdtempSync(path.join(os.tmpdir(), 'r4-fs-' + name + '-'))

// 1. Torn tail + repair + gaps + restart
{
  const tmp = tmpBase('torn'), dataDir = path.join(tmp, 'data')
  const h = makeMeter(dataDir, { writer: 'aaaa0001' }); h.turn(2)
  const file = ledgerFile(dataDir)
  const full = fs.readFileSync(file)
  fs.truncateSync(file, full.length - 20)
  const before = { summary: summarize(h.meter), memoryRows: h.meter.snapshot(h.scope).length, export: exportTry(dataDir) }
  h.turn(1)
  const after3 = { summary: summarize(h.meter), memoryRows: h.meter.snapshot(h.scope).length, export: exportTry(dataDir), fileLines: fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).length }
  const restarted = makeMeter(dataDir, { writer: 'bbbb0002' }); restarted.turn(1)
  const afterRestart = { summary: summarize(restarted.meter), export: exportTry(dataDir) }
  out.cases.tornTailRepair = { beforeTruncateBytes: full.length, truncatedTo: full.length - 20, before, afterNextAppend: after3, afterRestart }
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 2. Complete row without trailing newline
{
  const tmp = tmpBase('nonl'), dataDir = path.join(tmp, 'data')
  const h = makeMeter(dataDir, { writer: 'aaaa0001' }); h.turn(1)
  const file = ledgerFile(dataDir)
  const buf = fs.readFileSync(file)
  fs.writeFileSync(file, buf.subarray(0, buf.length - 1))
  const before = { summary: summarize(h.meter), export: exportTry(dataDir), size: fs.statSync(file).size }
  h.turn(1)
  const after = { summary: summarize(h.meter), export: exportTry(dataDir), endsWithNewline: fs.readFileSync(file, 'utf8').endsWith('\n') }
  out.cases.completeRowNoNewline = { beforeNextAppend: before, afterNextAppend: after }
  fs.writeFileSync(file, '')
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 3. Corrupt middle line / invalid UTF-8
{
  const tmp = tmpBase('mid'), dataDir = path.join(tmp, 'data')
  const h = makeMeter(dataDir, { writer: 'aaaa0001' }); h.turn(1)
  fs.appendFileSync(ledgerFile(dataDir), '{"broken"\n')
  h.turn(1)
  const mid = { summary: summarize(h.meter), export: exportTry(dataDir), nonEmptyLines: fs.readFileSync(ledgerFile(dataDir), 'utf8').split('\n').filter(Boolean).length }
  h.turn(1)
  const midAgain = { summary: summarize(h.meter), export: exportTry(dataDir) }
  const tmp2 = tmpBase('utf8'), data2 = path.join(tmp2, 'data')
  fs.mkdirSync(ledgerDir(data2), { recursive: true })
  fs.writeFileSync(ledgerFile(data2), Buffer.from([0xff, 0xfe, 0x0a]))
  const badUtf8 = { summary: summarize(new ForegroundUsageMeter({ read: () => null, dataDir: data2 })), export: exportTry(data2) }
  out.cases.corruptLines = { middleLineAfterAppend: mid, middleLineAfterMoreAppends: midAgain, invalidUtf8: badUtf8 }
  fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(tmp2, { recursive: true, force: true })
}

// 4. Oversized current file => quarantine; summary/export behavior
{
  const tmp = tmpBase('bigcur'), dataDir = path.join(tmp, 'data')
  fs.mkdirSync(ledgerDir(dataDir), { recursive: true })
  const line = JSON.stringify({ at: '2026-12-31T00:00:00.000Z', accountTag: TAG, generation: 1, writer: 'cccc0003', sample: 1, coverage: 'qq-foreground-projection-delta', status: 'observed-delta', outcome: 'completed', durationMs: 10, usage: { uncachedInputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4, totalTokens: 10 }, cost: null, costStatus: 'price-and-route-unverified' }) + '\n'
  const repeat = Math.ceil((2 * 1024 * 1024 + 1000) / line.length)
  fs.writeFileSync(ledgerFile(dataDir), line.repeat(repeat))
  const before = { bytes: fs.statSync(ledgerFile(dataDir)).size, summary: summarize(new ForegroundUsageMeter({ read: () => null, dataDir })), export: exportTry(dataDir) }
  const h = makeMeter(dataDir, { writer: 'dddd0004' }); h.turn(1)
  const entries = fs.readdirSync(ledgerDir(dataDir)).map(n => ({ kind: n.includes('.quarantine-') ? 'quarantine' : n.endsWith('.old') ? 'old' : 'current', size: fs.statSync(path.join(ledgerDir(dataDir), n)).size }))
  const after = { summary: summarize(h.meter), export: exportTry(dataDir), entries }
  out.cases.oversizedCurrentQuarantine = { before, afterNextPersist: after }
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 5. Quarantine accumulation with repeated oversized .old targets
{
  const tmp = tmpBase('accum'), dataDir = path.join(tmp, 'data')
  const h = makeMeter(dataDir, { writer: 'eeee0005', maxFileBytes: 300 })
  h.turn(1)
  const big = 'X'.repeat(2 * 1024 * 1024 + 1000)
  const rounds = []
  for (let i = 0; i < 5; i++) {
    fs.rmSync(oldFile(dataDir), { force: true })
    fs.writeFileSync(oldFile(dataDir), big)
    h.turn(1)
    const entries = fs.readdirSync(ledgerDir(dataDir))
    const quarantines = entries.filter(n => n.includes('.quarantine-'))
    rounds.push({ turn: i + 2, entries: entries.length, quarantines: quarantines.length, quarantineBytes: quarantines.reduce((n, f) => n + fs.statSync(path.join(ledgerDir(dataDir), f)).size, 0), currentBytes: fs.existsSync(ledgerFile(dataDir)) ? fs.statSync(ledgerFile(dataDir)).size : null, oldBytes: fs.existsSync(oldFile(dataDir)) ? fs.statSync(oldFile(dataDir)).size : null })
  }
  const finalFiles = fs.readdirSync(ledgerDir(dataDir)).map(n => ({ kind: n.includes('.quarantine-') ? 'quarantine' : n.endsWith('.old') ? 'old' : 'current', size: fs.statSync(path.join(ledgerDir(dataDir), n)).size }))
  out.cases.quarantineAccumulation = { finalSummary: summarize(h.meter), finalExport: exportTry(dataDir), finalFiles, rounds }
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 6. Path traversal / invalid writer / junctions / hard link
{
  const tmp = tmpBase('paths'), dataDir = path.join(tmp, 'data')
  const accounts = ['..\\..\\escape-account', 'C:\\Users\\synthetic\\x', 'a/b/c', 'ACCOUNT_SECRET_9f3a', 'x'.repeat(2000), '\u0000bad']
  let writerSeen = []
  accounts.forEach((account, i) => {
    const h = makeMeter(dataDir, { account, chat: 'private:' + (20000 + i), writer: i === 0 ? '../../evil' : 'abcdef01' })
    h.turn(1)
    writerSeen.push(h.meter.retainedRows({ account })[0]?.writer ?? null)
  })
  const names = fs.readdirSync(ledgerDir(dataDir)).sort()
  const outsideBefore = fs.existsSync(path.join(tmp, 'escape')) ? fs.readdirSync(path.join(tmp, 'escape')) : []

  const tmpJ = tmpBase('junction'), outside = path.join(tmpJ, 'outside'); fs.mkdirSync(outside)
  const results = {}
  // ledger dir junction
  {
    const d = path.join(tmpJ, 'd1'); fs.mkdirSync(d, { recursive: true }); fs.symlinkSync(outside, ledgerDir(d), 'junction')
    const h = makeMeter(d, { writer: '11110001' }); h.turn(1)
    results.ledgerDirJunction = { memoryRows: h.meter.snapshot(h.scope).length, outsideEntries: fs.readdirSync(outside).length, summary: summarize(h.meter), export: exportTry(d), ledgerStillJunction: fs.lstatSync(ledgerDir(d)).isSymbolicLink() }
  }
  // lock dir junction
  {
    const d = path.join(tmpJ, 'd2'); fs.mkdirSync(ledgerDir(d), { recursive: true }); fs.symlinkSync(outside, lockDir(d), 'junction')
    const h = makeMeter(d, { writer: '22220002' }); h.turn(1)
    results.lockDirJunction = { memoryRows: h.meter.snapshot(h.scope).length, outsideEntries: fs.readdirSync(outside).length, ledgerEntries: fs.readdirSync(ledgerDir(d)), summary: summarize(h.meter), export: exportTry(d) }
  }
  // .old junction
  {
    const d = path.join(tmpJ, 'd3'); fs.mkdirSync(ledgerDir(d), { recursive: true }); fs.symlinkSync(outside, oldFile(d), 'junction')
    const h = makeMeter(d, { writer: '33330003', maxFileBytes: 300 }); h.turn(2)
    results.oldJunction = { memoryRows: h.meter.snapshot(h.scope).length, outsideEntries: fs.readdirSync(outside).length, ledgerEntries: fs.readdirSync(ledgerDir(d)).map(n => ({ kind: n.includes('.quarantine-') ? 'quarantine' : n.endsWith('.old') ? 'old' : 'current', isLink: fs.lstatSync(path.join(ledgerDir(d), n)).isSymbolicLink(), size: fs.lstatSync(path.join(ledgerDir(d), n)).size })), summary: summarize(h.meter), export: exportTry(d) }
  }
  // current junction
  {
    const d = path.join(tmpJ, 'd4'); fs.mkdirSync(ledgerDir(d), { recursive: true }); fs.symlinkSync(outside, ledgerFile(d), 'junction')
    const h = makeMeter(d, { writer: '44440004' }); h.turn(1)
    results.currentJunction = { memoryRows: h.meter.snapshot(h.scope).length, outsideEntries: fs.readdirSync(outside).length, ledgerEntries: fs.readdirSync(ledgerDir(d)).map(n => ({ kind: n.includes('.quarantine-') ? 'quarantine' : n.endsWith('.old') ? 'old' : 'current', isLink: fs.lstatSync(path.join(ledgerDir(d), n)).isSymbolicLink(), size: fs.lstatSync(path.join(ledgerDir(d), n)).size })), summary: summarize(h.meter), export: exportTry(d) }
  }
  // hard link current to outside regular file
  {
    const d = path.join(tmpJ, 'd5'); fs.mkdirSync(ledgerDir(d), { recursive: true }); const target = path.join(outside, 'hard-target.txt'); fs.writeFileSync(target, 'ORIGINAL\n'); fs.linkSync(target, ledgerFile(d))
    const h = makeMeter(d, { writer: '55550005' }); h.turn(1)
    results.hardLinkCurrent = { memoryRows: h.meter.snapshot(h.scope).length, outsideBytes: fs.statSync(target).size, outsidePrefixOriginal: fs.readFileSync(target, 'utf8').startsWith('ORIGINAL\n'), outsideNowHasLedgerRow: fs.readFileSync(target, 'utf8').includes('"coverage":"qq-foreground-projection-delta"'), summary: summarize(h.meter) }
  }
  out.cases.paths = { accountFilenameChecks: { ledgerNames: names, allNamesAreTagJsonl: names.every(n => /^[a-f0-9]{16}\.jsonl$/.test(n)), outsideEntries: outsideBefore.length, writerSeen, allWritersValid: writerSeen.every(w => typeof w === 'string' && /^[a-f0-9]{8}$/.test(w)) }, ...results }
  fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(tmpJ, { recursive: true, force: true })
}

// 7. Privacy: no secrets in any bytes and no console output during observation/persistence
{
  const tmp = tmpBase('privacy'), dataDir = path.join(tmp, 'data')
  const secrets = { account: 'ACCOUNT_SECRET_9f3a', chat: 'private:CHAT_SECRET_5b2c', session: 'SESSION_SECRET_1d4e', agent: 'AGENT_SECRET_6a7b', body: 'BODY_SECRET_2c8d', text: 'TEXT_SECRET_8e9f', error: 'ERROR_SECRET_7a6b', model: 'MODEL_SECRET_3f2a' }
  const consoleCalls = []
  const original = {}; for (const k of ['log', 'error', 'warn', 'info', 'debug']) { original[k] = console[k]; console[k] = (...a) => consoleCalls.push({ k, s: JSON.stringify(a).slice(0, 100) }) }
  let proj = projection()
  const meter = new ForegroundUsageMeter({ read: () => proj, dataDir, writer: '77770007', now: () => 1700000000000 })
  const scope = { account: secrets.account, generation: 1, connected: true, session: { id: secrets.session }, agent: { id: secrets.agent } }
  meter.observe(secrets.chat, scope, { seq: 1, type: 'user/message', data: { text: secrets.body } })
  meter.observe(secrets.chat, scope, { seq: 2, type: 'turn/start', data: { turn: 1 } })
  proj = projection({ uncachedInputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 })
  meter.observe(secrets.chat, scope, { seq: 3, type: 'assistant/message', data: { turn: 1, text: secrets.text, model: secrets.model, error: secrets.error, usage: { inputTokens: 1, outputTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4 } } })
  meter.observe(secrets.chat, scope, { seq: 4, type: 'turn/end', data: { turn: 1, reason: { kind: 'error', error: secrets.error } } })
  // Trigger failure paths too (invalid dataDir) with secrets present in memory
  const failMeter = new ForegroundUsageMeter({ read: () => projection({ uncachedInputTokens: 1 }), dataDir: path.join(tmp, 'no-such-parent', '\u0000bad'), writer: '88880008' })
  failMeter.observe(secrets.chat, scope, { seq: 1, type: 'turn/start', data: { turn: 1 } })
  failMeter.observe(secrets.chat, scope, { seq: 2, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  for (const k of Object.keys(original)) console[k] = original[k]
  const files = []
  const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, e.name); if (e.isDirectory()) walk(full); else files.push(full) } }
  walk(dataDir)
  const hits = []
  for (const f of files) {
    const buf = fs.readFileSync(f)
    for (const [name, value] of Object.entries(secrets)) if (buf.includes(Buffer.from(value))) hits.push({ rel: path.relative(dataDir, f).replace(/[a-f0-9]{16}/, '<tag>'), secret: name })
  }
  const row = meter.retainedRows({ account: secrets.account })[0] ?? null
  const exp = exportTry(dataDir, secrets.account)
  let exportSecretsHit = null
  try { const e = exportQqForegroundLedger({ dataDir, account: secrets.account }); exportSecretsHit = Object.values(secrets).some(v => JSON.stringify(e).includes(v)) } catch { exportSecretsHit = false }
  const expText = fs.existsSync(ledgerFile(dataDir)) ? fs.readFileSync(ledgerFile(dataDir), 'utf8') : ''
  out.cases.privacy = {
    files: files.map(f => ({ rel: path.relative(dataDir, f).replace(/[a-f0-9]{16}/, '<tag>'), bytes: fs.statSync(f).size })),
    secretHitsInFiles: hits, consoleCalls: consoleCalls.length,
    retainedRowKeys: row ? Object.keys(row).sort() : null,
    retainedRowUsageKeys: row?.usage ? Object.keys(row.usage).sort() : null,
    exportResult: exp,
    exportContainsAnySecret: exportSecretsHit,
    ledgerHasPlaintextAccount: expText.includes(secrets.account),
    ledgerHasChat: expText.includes(secrets.chat),
    ledgerHasBody: expText.includes(secrets.body),
    failMeterMemoryRows: failMeter.snapshot(scope).length,
  }
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 8. Active lock timeout timing; PID-reuse/live PID age steal; dead PID recovery
{
  const tmp = tmpBase('lock'), dataDir = path.join(tmp, 'data')
  const h = makeMeter(dataDir, { writer: '99990009' })
  fs.mkdirSync(ledgerDir(dataDir), { recursive: true }); fs.mkdirSync(lockDir(dataDir), { recursive: true })
  const lock = path.join(lockDir(dataDir), TAG + '.lock')
  // fresh lock owned by live process (this probe)
  fs.writeFileSync(lock, String(process.pid))
  const t0 = performance.now(); h.turn(1); const liveMs = Math.round(performance.now() - t0)
  const liveCase = { durationMs: liveMs, memoryRows: h.meter.snapshot(h.scope).length, ledgerExists: fs.existsSync(ledgerFile(dataDir)), lockExists: fs.existsSync(lock) }
  // same live PID but mtime > 30s: lock is stolen/removed despite live owner
  const old = new Date(Date.now() - 31000); fs.utimesSync(lock, old, old)
  const t1 = performance.now(); h.turn(1); const agedMs = Math.round(performance.now() - t1)
  const agedCase = { durationMs: agedMs, memoryRows: h.meter.snapshot(h.scope).length, ledgerExists: fs.existsSync(ledgerFile(dataDir)), lockExists: fs.existsSync(lock), summary: summarize(h.meter) }
  // fresh dead PID lock: recovered immediately
  fs.writeFileSync(lock, '2147483647')
  const t2 = performance.now(); const h2 = makeMeter(dataDir, { writer: 'aaaa1111', chat: 'private:10002' }); h2.turn(1); const deadMs = Math.round(performance.now() - t2)
  const deadCase = { durationMs: deadMs, lockExists: fs.existsSync(lock), summary: summarize(h2.meter) }
  out.cases.lockPidCases = { freshLivePidLock: liveCase, agedLivePidLockStolen: agedCase, freshDeadPidLockRecovered: deadCase }
  fs.rmSync(tmp, { recursive: true, force: true })
}

// 9. Rotation retention + budget behavior (single line bigger than budget vs budget sufficient)
{
  const tmp = tmpBase('rot'), dataDir = path.join(tmp, 'data')
  const h = makeMeter(dataDir, { writer: 'bbbb2222', maxFileBytes: 2000 })
  h.turn(15)
  const files = fs.readdirSync(ledgerDir(dataDir)).map(n => ({ kind: n.endsWith('.old') ? 'old' : 'current', size: fs.statSync(path.join(ledgerDir(dataDir), n)).size }))
  const rot = { files, allWithinBudget: files.every(f => f.size <= 2000), summary: summarize(h.meter), export: exportTry(dataDir) }
  const tmp2 = tmpBase('tiny'), data2 = path.join(tmp2, 'data')
  const tiny = makeMeter(data2, { writer: 'cccc3333', maxFileBytes: 128 }); tiny.turn(2)
  const tinyFiles = fs.readdirSync(ledgerDir(data2)).map(n => ({ kind: n.endsWith('.old') ? 'old' : 'current', size: fs.statSync(path.join(ledgerDir(data2), n)).size }))
  const tinyCase = { budget: 128, files: tinyFiles, singleLineExceedsBudget: tinyFiles.every(f => f.size > 128), summary: summarize(tiny.meter), export: exportTry(data2) }
  out.cases.rotation = { budget2000: rot, budgetTiny: tinyCase }
  fs.rmSync(tmp, { recursive: true, force: true }); fs.rmSync(tmp2, { recursive: true, force: true })
}

const text = JSON.stringify(out, null, 2) + '\n'
if (outFile) fs.writeFileSync(outFile, text)
console.log(JSON.stringify({ ok: true, cases: Object.keys(out.cases) }, null, 2))
