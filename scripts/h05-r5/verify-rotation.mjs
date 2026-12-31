// R4-H05-R5-R2 worker-rotation / reclamation evidence driver (research-only).
//
// Runs complete isolated comparison rounds on a small manifest subset, one fresh
// coordinator+worker process per round, and records process reclamation (pidGone),
// complete coverage, worker PID churn and coordinator RSS growth.
//
// Usage:
//   node scripts/h05-r5/verify-rotation.mjs --manifest <subset.json> --model-dir <dir> \
//     --runtime-dir <dir> --out <dir> [--candidates ced-mini-int8,zipformer-small-int8] \
//     [--rounds 8] [--window-seconds 10] [--max-calls-per-worker 64] [--worker-ttl-seconds 60]

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(import.meta.url)
const RUNNER = join(dirname(SCRIPT), 'run-compare.mjs')
const MIB = 1024 * 1024

function parse(argv) {
  const out = { manifest: null, modelDir: null, runtimeDir: null, outDir: null, candidates: 'ced-mini-int8,zipformer-small-int8', rounds: 8, windowSeconds: 10, maxCallsPerWorker: 64, workerTtlSeconds: 60 }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (!token.startsWith('--')) throw new Error('unexpected argument: ' + token)
    const eq = token.indexOf('=')
    const key = eq >= 0 ? token.slice(0, eq) : token
    const value = eq >= 0 ? token.slice(eq + 1) : argv[++i]
    if (value === undefined || value === '' || value.startsWith('--')) throw new Error('missing value for ' + key)
    const lname = key.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
    const name = lname === 'out' ? 'outDir' : lname
    if (!(name in out)) throw new Error('unknown option: ' + key)
    out[name] = ['rounds', 'windowSeconds', 'maxCallsPerWorker', 'workerTtlSeconds'].includes(name) ? Number(value) : value
  }
  for (const k of ['manifest', 'modelDir', 'runtimeDir', 'outDir']) if (!out[k]) throw new Error('--' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()).replace('out-dir', 'out') + ' is required')
  if (!Number.isInteger(out.rounds) || out.rounds < 1 || out.rounds > 64) throw new Error('rounds invalid')
  if (!Number.isInteger(out.maxCallsPerWorker) || out.maxCallsPerWorker < 1) throw new Error('max-calls-per-worker invalid')
  if (!Number.isFinite(out.workerTtlSeconds) || out.workerTtlSeconds <= 0) throw new Error('worker-ttl-seconds invalid')
  if (![2, 5, 10].includes(out.windowSeconds)) throw new Error('window-seconds invalid')
  return out
}

function main() {
  const options = parse(process.argv.slice(2))
  const candidates = options.candidates.split(',').map(s => s.trim()).filter(Boolean)
  if (candidates.length === 0) throw new Error('candidates empty')
  mkdirSync(options.outDir, { recursive: true })
  const driverRssStart = process.memoryUsage().rss
  const runs = []
  const seenWorkerPids = new Map()
  for (let round = 0; round < options.rounds; round += 1) {
    for (const candidate of candidates) {
      const roundDir = join(options.outDir, `${candidate}-${round}`)
      if (existsSync(roundDir)) throw new Error('rotation round dir already exists: ' + roundDir)
      const before = process.memoryUsage().rss
      const t0 = performance.now()
      const child = spawnSync(process.execPath, [
        RUNNER,
        '--manifest', options.manifest, '--model-dir', options.modelDir, '--runtime-dir', options.runtimeDir,
        '--out', roundDir, '--candidates', candidate, '--threads', '1',
        '--window-seconds', String(options.windowSeconds),
        '--max-calls-per-worker', String(options.maxCallsPerWorker),
        '--worker-ttl-seconds', String(options.workerTtlSeconds),
      ], { encoding: 'utf8', windowsHide: true, timeout: Math.ceil((options.workerTtlSeconds + 30) * 1000) })
      const elapsedMs = Number((performance.now() - t0).toFixed(1))
      const parentGrowthMiB = Number(((process.memoryUsage().rss - before) / MIB).toFixed(2))
      const summaryPath = join(roundDir, 'compare-summary.json')
      if (!existsSync(summaryPath)) throw new Error(`round ${candidate}-${round} produced no summary (status ${child.status})`)
      const summary = JSON.parse(readFileSync(summaryPath, 'utf8'))
      const r = summary.runs && summary.runs[0]
      if (!r || summary.complete !== true || r.complete !== true) throw new Error(`round ${candidate}-${round} incomplete`)
      if (seenWorkerPids.has(r.workerPid)) throw new Error(`worker pid reused/replayed across rounds: ${r.workerPid}`)
      seenWorkerPids.set(r.workerPid, `${candidate}-${round}`)
      runs.push({
        cand: candidate, round, exit: r.exitCode, pidGone: r.pidGone, workerPid: r.workerPid,
        calls: r.worker?.calls ?? null, plannedCalls: summary.plannedWindowCalls,
        complete: r.complete, coverageComplete: r.coverageComplete, partialOutputDiscarded: r.partialOutputDiscarded,
        rowsScored: r.rowsScored, rowsRequested: r.rowsRequested,
        parentGrowthMiB, workerRssEndMiB: Number(((r.worker?.rssEnd ?? 0) / MIB).toFixed(1)),
        workerMaxRssMiB: Number(((r.worker?.maxRssBytes ?? 0) / MIB).toFixed(1)),
        elapsedMs,
      })
    }
  }
  const driverRssEnd = process.memoryUsage().rss
  const out = {
    schema: 'h05-r5.rotation.v2',
    researchOnly: true,
    simulationOnly: false,
    manifestSha256: createHash('sha256').update(readFileSync(options.manifest)).digest('hex'),
    rounds: runs.length,
    perCandidateRounds: options.rounds,
    uniqueWorkerPids: seenWorkerPids.size,
    coordinatorRssGrowthMiB: Number(((driverRssEnd - driverRssStart) / MIB).toFixed(2)),
    allComplete: runs.every(r => r.complete && r.pidGone && r.exit === 0),
    runs,
  }
  writeFileSync(join(options.outDir, 'rotation-summary.json'), JSON.stringify(out, null, 2) + '\n')
  console.log(JSON.stringify({ ok: true, rounds: runs.length, uniqueWorkerPids: out.uniqueWorkerPids, coordinatorRssGrowthMiB: out.coordinatorRssGrowthMiB }))
}

main()
