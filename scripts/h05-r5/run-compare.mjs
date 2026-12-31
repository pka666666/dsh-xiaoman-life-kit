// R4-H05-R5 isolated acoustic comparison runner (research-only).
//
// Thin adapter over the PR #48 accepted tooling. Reuses, unchanged:
//   requireRuntime, assertComputeInput, computeOne (full 527 validation),
//   scoreGroups, qualityOf, buildLabelIndex, computeRtf, GROUP_LABELS, redactLocalPaths.
// Only additions: candidate model descriptors, windowing, blind (truth-free) input
// manifest, per-candidate child-process isolation with PID/RSS reclamation checks.
//
// Blind protocol: the worker never sees truth. Input rows carry only blindId/file/sha256.
// Truth lives in a separate file consumed by evaluate-blind.mjs after scores are frozen.
//
// Usage (coordinator):
//   node scripts/h05-r5/run-compare.mjs --manifest <blind.json> --model-dir <dir> \
//     --runtime-dir <dir-with-sherpa-onnx-node> --out <dir> [--candidates a,b] \
//     [--threads 1,2,4] [--window-seconds 10] [--max-calls-per-worker 32] [--worker-ttl-seconds 60]
// Internal (do not call directly): --worker <job.json>

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join, resolve, dirname } from 'node:path'
import { platform, arch, release, cpus, totalmem } from 'node:os'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import {
  assertComputeInput, computeOne, scoreGroups, qualityOf, buildLabelIndex, computeRtf, redactLocalPaths, GROUPS,
} from '../h05-r3/run-benchmark.mjs'
import { CANDIDATE_IDS, resolveCandidate, buildModelConfig, LABELS_SHA256, SAMPLE_RATE } from './model-descriptors.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const IS_DIRECT_ENTRY = Boolean(process.argv[1]) && resolve(process.argv[1]).toLowerCase() === SCRIPT.toLowerCase()
const MIB = 1024 * 1024

export function parseArgs(argv) {
  const out = { manifest: null, modelDir: null, runtimeDir: null, out: null, candidates: CANDIDATE_IDS.join(','), threads: '1', windowSeconds: 10, maxCallsPerWorker: 32, workerTtlSeconds: 60, worker: null }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    const eq = token.indexOf('=')
    const key = eq >= 0 ? token.slice(0, eq) : token
    const value = eq >= 0 ? token.slice(eq + 1) : argv[++i]
    if (!key.startsWith('--')) throw new Error('unexpected argument: ' + token)
    const name = key.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
    if (!(name in out)) throw new Error('unknown option: ' + key)
    out[name] = value
  }
  for (const k of ['windowSeconds', 'maxCallsPerWorker', 'workerTtlSeconds']) out[k] = Number(out[k])
  if (![2, 5, 10].includes(out.windowSeconds)) throw new Error('window-seconds must be 2, 5 or 10')
  if (out.maxCallsPerWorker < 1 || out.maxCallsPerWorker > 10000) throw new Error('max-calls-per-worker out of range')
  return out
}

export function parseBlindManifest(path) {
  const manifest = JSON.parse(readFileSync(path, 'utf8'))
  if (manifest.schema !== 'h05-r5.blind-input.v1' || !Array.isArray(manifest.rows)) throw new Error('unexpected blind manifest schema')
  const ids = new Set()
  for (const row of manifest.rows) {
    for (const key of ['blindId', 'file', 'sha256']) if (typeof row[key] !== 'string' || !row[key]) throw new Error('blind row missing ' + key)
    if (ids.has(row.blindId)) throw new Error('duplicate blindId ' + row.blindId)
    if ('expectedLabels' in row || 'truth' in row || 'scenario' in row) throw new Error('blind row leaks truth/scenario field: ' + row.blindId)
    ids.add(row.blindId)
  }
  return manifest
}

// Windows of `windowSeconds` with 50% hop; final partial window kept and flagged.
export function planWindows(totalSamples, windowSeconds) {
  const size = Math.round(windowSeconds * SAMPLE_RATE)
  const hop = Math.floor(size / 2)
  const windows = []
  if (totalSamples <= size) return [{ start: 0, end: totalSamples, partial: totalSamples < size }]
  for (let start = 0; start + size <= totalSamples; start += hop) windows.push({ start, end: start + size, partial: false })
  const last = windows[windows.length - 1]
  if (last.end < totalSamples) windows.push({ start: totalSamples - size, end: totalSamples, partial: false, tailOverlap: true })
  return windows
}

export async function runWorker(jobPath) {
  if (platform() !== 'win32' || arch() !== 'x64') throw new Error('isolated comparison requires Windows x64')
  const job = JSON.parse(readFileSync(jobPath, 'utf8'))
  const candidate = resolveCandidate(job.candidate, job.modelDir)
  // Dynamic import so the coordinator never loads the native runtime.
  const { requireRuntime } = await import('../h05-r3/run-benchmark.mjs')
  const sherpa = requireRuntime()
  const labelsPath = join(job.modelDir, job.candidate, 'class_labels_indices.csv')
  const { sha256File } = await import('./model-descriptors.mjs')
  if (sha256File(labelsPath) !== LABELS_SHA256) throw new Error('candidate labels SHA-256 does not match the AudioSet index pin')
  const lines = readFileSync(labelsPath, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  const labelIndex = buildLabelIndex(lines.slice(1).map((line, position) => {
    const m = line.match(/^(\d+),([^,]+),(.*)$/)
    if (!m) throw new Error('invalid label row ' + (position + 2))
    return { index: Number(m[1]), mid: m[2].trim(), name: m[3].trim().replace(/^"|"$/g, '') }
  }))
  if (labelIndex.labelCount !== 527) throw new Error('expected 527 labels, got ' + labelIndex.labelCount)

  const coldStart = performance.now()
  const tagger = new sherpa.AudioTagging({ ...buildModelConfig(job.candidate, candidate.file, job.threads), labels: labelsPath })
  const coldMs = performance.now() - coldStart

  let calls = 0
  const rssAfterLoad = process.memoryUsage().rss
  for (const row of job.rows) {
    const wave = sherpa.readWave(row.file)
    assertComputeInput(wave.samples, wave.sampleRate)
    const quality = qualityOf(wave.samples, wave.sampleRate)
    const windows = planWindows(wave.samples.length, job.windowSeconds)
    const perWindow = []
    for (const w of windows) {
      if (calls >= job.maxCallsPerWorker) { perWindow.push({ ...w, skipped: 'worker-call-budget' }); continue }
      const slice = w.start === 0 && w.end === wave.samples.length ? wave.samples : wave.samples.slice(w.start, w.end)
      const t0 = performance.now()
      const events = computeOne(tagger, sherpa, slice, wave.sampleRate, labelIndex)
      const computeMs = performance.now() - t0
      calls += 1
      const full = events.map(e => Number(e.prob.toFixed(8)))
      perWindow.push({ ...w, computeMs: Number(computeMs.toFixed(3)), full, groups: scoreGroups(events, labelIndex.labelCount) })
    }
    process.stdout.write(JSON.stringify({
      blindId: row.blindId, candidate: job.candidate, threads: job.threads, windowSeconds: job.windowSeconds,
      quality, sampleCount: wave.samples.length, windows: perWindow, rss: process.memoryUsage().rss,
      // Diagnostic only (--expose-gc on the worker): separates retained growth from garbage awaiting GC.
      rssAfterGc: typeof global.gc === 'function' ? (global.gc(), process.memoryUsage().rss) : null,
    }) + '\n')
  }
  writeFileSync(job.workerReportPath, JSON.stringify({
    candidate: job.candidate, threads: job.threads, coldMs: Number(coldMs.toFixed(1)), calls,
    rssAfterLoad, rssEnd: process.memoryUsage().rss, maxRss: process.memoryUsage().rss,
  }))
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

export async function runCoordinator(options) {
  const manifest = parseBlindManifest(options.manifest)
  const candidates = options.candidates.split(',').map(s => s.trim()).filter(Boolean)
  const threadsList = options.threads.split(',').map(Number)
  for (const c of candidates) if (!CANDIDATE_IDS.includes(c)) throw new Error('unknown candidate ' + c)
  mkdirSync(options.out, { recursive: true })
  const env = { ...process.env, H05_R3_RUNTIME_DIR: options.runtimeDir }
  const summaries = []
  for (const candidate of candidates) {
    for (const threads of threadsList) {
      const tag = `${candidate}-t${threads}-w${options.windowSeconds}`
      const jobPath = join(options.out, `job-${tag}.json`)
      const scoresPath = join(options.out, `scores-${tag}.jsonl`)
      const reportPath = join(options.out, `worker-${tag}.json`)
      const job = { candidate, threads, windowSeconds: options.windowSeconds, maxCallsPerWorker: options.maxCallsPerWorker, modelDir: options.modelDir, rows: manifest.rows, workerReportPath: reportPath }
      writeFileSync(jobPath, JSON.stringify(job))
      const parentRssBefore = process.memoryUsage().rss
      const t0 = performance.now()
      const child = spawn(process.execPath, ['--expose-gc', SCRIPT, '--worker', jobPath], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      let stdout = ''
      let stderr = ''
      let killed = false
      const timer = setTimeout(() => { killed = true; child.kill() }, options.workerTtlSeconds * 1000 + 120000)
      child.stdout.on('data', d => { stdout += d })
      child.stderr.on('data', d => { stderr += d })
      const exit = await new Promise(res => child.on('exit', (code, signal) => res({ code, signal })))
      clearTimeout(timer)
      writeFileSync(scoresPath, stdout)
      await new Promise(r => setTimeout(r, 300))
      const pidGone = !pidAlive(child.pid)
      const parentGrowth = process.memoryUsage().rss - parentRssBefore
      const report = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : null
      const lineCount = stdout.split('\n').filter(Boolean).length
      summaries.push({
        candidate, threads, windowSeconds: options.windowSeconds, tag,
        exitCode: exit.code, signal: exit.signal, killedByTimeout: killed, pidGone,
        rowsScored: lineCount, rowsRequested: manifest.rows.length,
        elapsedMs: Number((performance.now() - t0).toFixed(1)),
        parentRssGrowthMiB: Number((parentGrowth / MIB).toFixed(2)),
        worker: report,
        stderrTail: redactLocalPaths(stderr.slice(-600)),
      })
      console.log(JSON.stringify(summaries[summaries.length - 1]))
    }
  }
  const summary = {
    schema: 'h05-r5.compare-summary.v1', researchOnly: true, simulationOnly: false,
    host: { platform: platform(), arch, release, node: process.version, cpus: cpus().length, totalMemGiB: Number((totalmem() / 2 ** 30).toFixed(1)) },
    manifestSha256: (await import('node:crypto')).createHash('sha256').update(readFileSync(options.manifest)).digest('hex'),
    options: { candidates, threads: threadsList, windowSeconds: options.windowSeconds, maxCallsPerWorker: options.maxCallsPerWorker },
    runs: summaries,
  }
  writeFileSync(join(options.out, 'compare-summary.json'), JSON.stringify(summary, null, 2))
  return summary
}

export const exportedForTest = { parseArgs, parseBlindManifest, planWindows, pidAlive, computeRtf, GROUPS }

if (IS_DIRECT_ENTRY) {
  const options = parseArgs(process.argv.slice(2))
  if (options.worker) {
    runWorker(options.worker).then(() => process.exit(0), (error) => { console.error(error?.stack || error); process.exit(2) })
  } else {
    for (const k of ['manifest', 'modelDir', 'runtimeDir', 'out']) if (!options[k]) throw new Error('--' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) + ' is required')
    runCoordinator(options).then(s => { process.exit(s.runs.every(r => r.exitCode === 0 && r.pidGone) ? 0 : 1) }, (e) => { console.error(e?.stack || e); process.exit(2) })
  }
}
