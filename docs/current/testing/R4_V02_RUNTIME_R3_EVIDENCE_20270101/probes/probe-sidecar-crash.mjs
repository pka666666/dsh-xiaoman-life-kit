// Deterministic fault-injection probe for sidecar/main-ledger consistency after
// abnormal exit (kill during meta update / events compaction). Synthetic data only.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, readdirSync, lstatSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const tree = resolve(process.argv[2] || 'trees/pr78')
const meterUrl = pathToFileURL(join(tree, 'overlay', 'dsh-onebot-qq', 'lib', 'foreground-usage.js')).href
const worker = join(here, 'worker-turn.mjs')
const preload = join(here, 'fs-fault.cjs')
const ACCOUNT = 'SIM_SIDECAR_ACCOUNT_SECRET'
const tag = createHash('sha256').update('xiaoman-qq-foreground-v1\0' + ACCOUNT).digest('hex').slice(0, 16)
const paths = dir => ({
  ledgerDir: join(dir, 'qq-foreground-usage'), lockDir: join(dir, 'qq-foreground-usage-locks'), stateDir: join(dir, 'qq-foreground-usage-state'),
  ledger: join(dir, 'qq-foreground-usage', tag + '.jsonl'), lock: join(dir, 'qq-foreground-usage-locks', tag + '.lock'),
  meta: join(dir, 'qq-foreground-usage-state', tag + '.json'), events: join(dir, 'qq-foreground-usage-state', tag + '.events.jsonl'),
})

const { ForegroundUsageMeter, LEDGER_DIR } = await import(meterUrl)

function harness(dir, writer, nowStart = 1000) {
  let v = { uncachedInputTokens: 100, outputTokens: 20, cacheReadTokens: 10, cacheWriteTokens: 5 }
  let clock = nowStart
  const scope = { account: ACCOUNT, generation: 1, connected: true, session: { id: 'S' }, agent: { id: 'A' } }
  const m = new ForegroundUsageMeter({ read: () => v, now: () => clock++, dataDir: dir, writer })
  const turn = (base, turnNo) => {
    m.observe('private:c', scope, { seq: base, type: 'turn/start', data: { turn: turnNo } })
    m.observe('private:c', scope, { seq: base + 1, type: 'assistant/message', data: { turn: turnNo, usage: { inputTokens: 1 } } })
    v = { ...v, uncachedInputTokens: v.uncachedInputTokens + 5, outputTokens: v.outputTokens + 8 }
    m.observe('private:c', scope, { seq: base + 2, type: 'turn/end', data: { turn: turnNo, reason: { kind: 'completed' } } })
  }
  return { m, turn }
}

function runWorker(args, envExtra = {}) {
  return new Promise(resolveP => {
    const child = spawn(process.execPath, ['--require', preload, worker, meterUrl, ...args], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...envExtra } })
    let out = '', err = ''
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err += d })
    child.on('exit', (code, signal) => resolveP({ code, signal, out, err }))
  })
}

function inspect(dir) {
  const p = paths(dir)
  const names = existsSync(p.stateDir) ? readdirSync(p.stateDir).sort() : []
  const meta = existsSync(p.meta) ? JSON.parse(readFileSync(p.meta, 'utf8')) : null
  const inspector = new ForegroundUsageMeter({ read: () => null, dataDir: dir })
  const s = inspector.retainedSummary({ account: ACCOUNT })
  let ledgerRows = 0
  try { ledgerRows = readFileSync(p.ledger, 'utf8').trim().split('\n').filter(Boolean).length } catch {}
  return {
    ledgerLines: ledgerRows,
    stateFiles: names.map(n => n.startsWith(tag) ? 'tag' + n.slice(tag.length) : 'other'),
    meta: meta ? { writers: meta.writers, persistedSamples: meta.persistedSamples, skippedSamples: meta.skippedSamples } : null,
    summary: { state: s.state, samples: s.samples, observed: s.observed, totals: s.totals,
      integrity: { metadataState: s.integrity.metadataState, eventsState: s.integrity.eventsState, damagedLines: s.integrity.damagedLines },
      gaps: { persistedSamples: s.gaps.persistedSamples, retainedSamples: s.gaps.retainedSamples, skippedSamples: s.gaps.skippedSamples,
        evictedOrMissingSamples: s.gaps.evictedOrMissingSamples, knownMissingSamples: s.gaps.knownMissingSamples,
        metadataComplete: s.gaps.metadataComplete, missingSamplesUnknown: s.gaps.missingSamplesUnknown,
        unknownMissingReason: s.gaps.unknownMissingReason, basis: s.gaps.basis } },
  }
}

const out = {}

// SC1: crash after ledger append, before sidecar meta publish (second writer).
{
  const dir = mkdtempSync(join(tmpdir(), 'r3-sidecar-'))
  try {
    const h = harness(dir, 'aaaa0001'); h.turn(1, 1)
    const w = await runWorker([dir, ACCOUNT, 'bbbb0002', '1', '524288'], { R3_FAULTS: 'kill-before-meta-rename' })
    out.sc1 = { workerExit: w.code, workerSignal: w.signal, workerOut: w.out.trim().slice(0, 300), workerErr: w.err.trim().slice(0, 300), ...inspect(dir) }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

// SC2: durable lock-busy skip event, then crash during events compaction
// (after events file renamed to merge temp, before meta rename).
{
  const dir = mkdtempSync(join(tmpdir(), 'r3-sidecar-'))
  try {
    const p = paths(dir)
    const h = harness(dir, 'aaaa0003'); h.turn(1, 1)
    // Hold a maintenance-style legacy live-PID lock (probe process PID is alive)
    writeFileSync(p.lock, String(process.pid))
    h.turn(4, 2)
    const afterSkip = { gaps: h.m.persistenceGaps({ account: ACCOUNT }), eventsBytes: lstatSync(p.events).size }
    rmSync(p.lock, { force: true })
    const w = await runWorker([dir, ACCOUNT, 'cccc0004', '1', '524288'], { R3_FAULTS: 'kill-after-events-rename' })
    out.sc2 = { afterSkip, workerExit: w.code, workerSignal: w.signal, ...inspect(dir) }
  } finally { rmSync(dir, { recursive: true, force: true }) }
}

console.log(JSON.stringify(out, null, 2))
