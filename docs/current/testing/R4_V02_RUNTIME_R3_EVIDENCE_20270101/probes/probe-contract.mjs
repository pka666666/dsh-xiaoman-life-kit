// Contract probe: real zero vs unknown vs durably known gap, empty/missing,
// maintenance locks, N4 fully-evicted writer accounting, generation filter,
// legacy metadata-missing, quarantine history across restart/export.
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, renameSync, readdirSync, existsSync, lstatSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const tree = resolve(process.argv[2] || 'trees/pr78')
const meterUrl = pathToFileURL(join(tree, 'overlay', 'dsh-onebot-qq', 'lib', 'foreground-usage.js')).href
const exportUrl = pathToFileURL(join(tree, 'scripts', 't02-qq-foreground-export.mjs')).href
const { ForegroundUsageMeter } = await import(meterUrl)
const { exportQqForegroundLedger } = await import(exportUrl)
const ACCOUNT = 'SIM_CONTRACT_ACCOUNT_SECRET'
const tag = createHash('sha256').update('xiaoman-qq-foreground-v1\0' + ACCOUNT).digest('hex').slice(0, 16)
const temp = () => mkdtempSync(join(tmpdir(), 'r3-contract-'))
const dirs = []
const mk = () => { const d = temp(); dirs.push(d); return d }
const P = (dir, sub) => join(dir, sub)
const ledgerDir = d => P(d, 'qq-foreground-usage')
const lockDir = d => P(d, 'qq-foreground-usage-locks')
const stateDir = d => P(d, 'qq-foreground-usage-state')
const ledgerFile = d => join(ledgerDir(d), tag + '.jsonl')
const lockFile = d => join(lockDir(d), tag + '.lock')
const scopeOf = generation => ({ account: ACCOUNT, generation, connected: true, session: { id: 'S' }, agent: { id: 'A' } })

function meterFor(dir, writer, { maxFileBytes, zero = false, clockStart = 1000 } = {}) {
  let v = zero ? { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
    : { uncachedInputTokens: 100, outputTokens: 20, cacheReadTokens: 10, cacheWriteTokens: 5 }
  let clock = clockStart, seq = 0, turn = 0
  const m = new ForegroundUsageMeter({ read: () => v, now: () => clock++, dataDir: dir, writer, maxFileBytes })
  const turnOnce = (gen = 1, { report = 'usage', delta = true } = {}) => {
    turn++
    const scope = scopeOf(gen)
    m.observe('private:c', scope, { seq: ++seq, type: 'turn/start', data: { turn } })
    if (report === 'usage') m.observe('private:c', scope, { seq: ++seq, type: 'assistant/message', data: { turn, usage: { inputTokens: zero ? 0 : 1 } } })
    if (delta && !zero) v = { ...v, uncachedInputTokens: v.uncachedInputTokens + 5, outputTokens: v.outputTokens + 8 }
    m.observe('private:c', scope, { seq: ++seq, type: 'turn/end', data: { turn, reason: { kind: 'completed' } } })
  }
  return { m, turnOnce, scopeOf }
}
const gapsLite = g => ({ persistedSamples: g.persistedSamples, retainedSamples: g.retainedSamples, skippedSamples: g.skippedSamples,
  skippedByReason: g.skippedByReason, evictedSamples: g.evictedSamples, evictedOrMissingSamples: g.evictedOrMissingSamples,
  knownMissingSamples: g.knownMissingSamples, missingSamplesUnknown: g.missingSamplesUnknown, unknownMissingReason: g.unknownMissingReason,
  metadataComplete: g.metadataComplete, fullyEvictedWriters: g.fullyEvictedWriters, evictedWriters: g.evictedWriters,
  inProcessUnrecordedSamples: g.inProcessUnrecordedSamples, basis: g.basis })
const sumLite = (s, m) => ({ state: s.state, reason: s.reason, samples: s.samples, observed: s.observed, unknown: s.unknown, totals: s.totals,
  cost: s.cost, integrity: { metadataState: s.integrity.metadataState, eventsState: s.integrity.eventsState, lockState: s.integrity.lockState,
    lockReason: s.integrity.lockReason, maintenanceRequired: s.integrity.maintenanceRequired, quarantinedFiles: s.integrity.quarantinedFiles,
    quarantinedBytes: s.integrity.quarantinedBytes, quarantineHistory: s.integrity.quarantineHistory },
  gaps: gapsLite(s.gaps), persistence: m ? m.persistenceGaps({ account: ACCOUNT }) : undefined })
const exportTry = args => { try { const d = exportQqForegroundLedger({ account: ACCOUNT, ...args }); return { ok: true, state: d.state, rows: d.rows.length, gaps: gapsLite(d.gaps),
  quarantineHistory: d.integrity.quarantineHistory, lockState: d.integrity.lockState, lockReason: d.integrity.lockReason } } catch (e) { return { ok: false, error: String(e.message) } } }
const out = {}

// 1. Real zero / unknown / durably known gap
{
  const d = mk(); const { m, turnOnce } = meterFor(d, 'aaaa0001', { zero: true }); turnOnce(); 
  out.zero = { summary: sumLite(m.retainedSummary({ account: ACCOUNT }), m), export: exportTry({ dataDir: d }) }
  const d2 = mk(); const h2 = meterFor(d2, 'aaaa0002'); h2.turnOnce(1, { report: 'none' });
  out.unknown = { summary: sumLite(h2.m.retainedSummary({ account: ACCOUNT }), h2.m), export: exportTry({ dataDir: d2 }) }
  const d3 = mk(); const h3 = meterFor(d3, 'aaaa0003'); h3.turnOnce(); mkdirSync(lockDir(d3), { recursive: true }); writeFileSync(lockFile(d3), String(process.pid));
  const t0 = Date.now(); h3.turnOnce(); const busyMs = Date.now() - t0; rmSync(lockFile(d3), { force: true }); h3.turnOnce();
  const restarted = new ForegroundUsageMeter({ read: () => null, dataDir: d3 });
  out.knownGap = { busyMs, inProcess: sumLite(h3.m.retainedSummary({ account: ACCOUNT }), h3.m), restarted: sumLite(restarted.retainedSummary({ account: ACCOUNT })), export: exportTry({ dataDir: d3 }) }
}

// 2. Missing dir vs empty ledger file
{
  const d = mk(); const m = new ForegroundUsageMeter({ read: () => null, dataDir: d });
  out.missing = { summary: sumLite(m.retainedSummary({ account: ACCOUNT })), export: exportTry({ dataDir: d }) }
  const d2 = mk(); mkdirSync(ledgerDir(d2), { recursive: true }); writeFileSync(ledgerFile(d2), '');
  const m2 = new ForegroundUsageMeter({ read: () => null, dataDir: d2 });
  out.empty = { summary: sumLite(m2.retainedSummary({ account: ACCOUNT })), export: exportTry({ dataDir: d2 }) }
}

// 3. Maintenance lock states (empty / truncated / aged live PID)
{
  const d = mk(); const h = meterFor(d, 'aaaa0004'); h.turnOnce(); writeFileSync(lockFile(d), '');
  const m = new ForegroundUsageMeter({ read: () => null, dataDir: d });
  out.maintenanceEmptyWithRows = { summary: sumLite(m.retainedSummary({ account: ACCOUNT })), export: exportTry({ dataDir: d }) }
  const d2 = mk(); mkdirSync(ledgerDir(d2), { recursive: true }); mkdirSync(lockDir(d2), { recursive: true }); writeFileSync(lockFile(d2), '{"v":2');
  out.maintenanceMalformedNoRows = { summary: sumLite(new ForegroundUsageMeter({ read: () => null, dataDir: d2 }).retainedSummary({ account: ACCOUNT })), export: exportTry({ dataDir: d2 }) }
  const d3 = mk(); mkdirSync(ledgerDir(d3), { recursive: true }); mkdirSync(lockDir(d3), { recursive: true });
  writeFileSync(lockFile(d3), JSON.stringify({ v: 2, pid: process.pid, token: 'b'.repeat(32), at: Date.now() - 60000, startedAt: Date.now() - 120000 }));
  out.maintenanceAgedLivePid = { summary: sumLite(new ForegroundUsageMeter({ read: () => null, dataDir: d3 }).retainedSummary({ account: ACCOUNT })) }
}

// 4. N4 eviction: 4 writers x 60 samples, 1600-byte budget; fully-evicted writer
{
  const d = mk(); const writers = ['a1a1a1a1', 'b2b2b2b2', 'c3c3c3c3', 'd4d4d4d4']; const hs = []
  for (const w of writers) { const h = meterFor(d, w, { maxFileBytes: 1600 }); hs.push(h); for (let i = 0; i < 60; i++) h.turnOnce() }
  const m = new ForegroundUsageMeter({ read: () => null, dataDir: d }); const s = m.retainedSummary({ account: ACCOUNT })
  const dirNames = readdirSync(ledgerDir(d)).filter(n => n === tag + '.jsonl' || n === tag + '.jsonl.old')
  out.eviction4x60 = { summary: sumLite(s), ledgerFiles: dirNames.map(n => n.slice(tag.length)), sizes: dirNames.map(n => lstatSync(join(ledgerDir(d), n)).size) }
  const d2 = mk(); const a = meterFor(d2, 'aaaaaaaa', { maxFileBytes: 400 }); for (let i = 0; i < 3; i++) a.turnOnce()
  const b = meterFor(d2, 'bbbbbbbb', { maxFileBytes: 400 }); for (let i = 0; i < 4; i++) b.turnOnce()
  const m2 = new ForegroundUsageMeter({ read: () => null, dataDir: d2 }); out.fullyEvictedWriter = { summary: sumLite(m2.retainedSummary({ account: ACCOUNT })) }
}

// 5. Generation-scoped summary/export vs account-wide registry
{
  const d = mk(); const h = meterFor(d, 'aaaa5555'); h.turnOnce(1); h.turnOnce(2)
  const s1 = new ForegroundUsageMeter({ read: () => null, dataDir: d }).retainedSummary({ account: ACCOUNT, generation: 1 })
  out.generationFilter = { generation1Summary: sumLite(s1), generation1Export: exportTry({ dataDir: d, generation: 1 }),
    generation2Export: exportTry({ dataDir: d, generation: 2 }) }
}

// 6. Legacy ledger without sidecar metadata
{
  const d = mk(); const h = meterFor(d, 'aaaa6666'); h.turnOnce(); rmSync(stateDir(d), { recursive: true, force: true })
  const m = new ForegroundUsageMeter({ read: () => null, dataDir: d }); out.legacyNoMeta = { summary: sumLite(m.retainedSummary({ account: ACCOUNT })), export: exportTry({ dataDir: d }) }
}

// 7. Quarantine history across restarts (4 abnormal previous targets, limit 2)
{
  const d = mk(); const h = meterFor(d, 'aaaa7777', { maxFileBytes: 400 });
  h.turnOnce(); h.turnOnce()
  const old = ledgerFile(d) + '.old'
  for (let i = 0; i < 4; i++) {
    rmSync(old, { recursive: true, force: true }); mkdirSync(old)
    h.turnOnce()
  }
  const m = new ForegroundUsageMeter({ read: () => null, dataDir: d }); const s = m.retainedSummary({ account: ACCOUNT })
  const qNames = readdirSync(ledgerDir(d)).filter(n => n.includes('.quarantine-')).map(n => n.slice(tag.length).replace(/-[0-9a-f]+-/g, '-…-'))
  const mRestart = new ForegroundUsageMeter({ read: () => null, dataDir: d }); const sRestart = mRestart.retainedSummary({ account: ACCOUNT })
  out.quarantineHistory = { summary: sumLite(s), restartSummary: sumLite(sRestart), export: exportTry({ dataDir: d }), quarantined: qNames.length }
}

for (const d of dirs) rmSync(d, { recursive: true, force: true })
console.log(JSON.stringify(out, null, 2))
