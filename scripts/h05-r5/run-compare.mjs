// R4-H05-R5-R2 isolated acoustic comparison runner (research-only).
//
// Thin adapter over the PR #48 accepted tooling. Reuses, unchanged:
//   requireRuntime, assertComputeInput, computeOne (full 527 validation),
//   scoreGroups, qualityOf, buildLabelIndex, computeRtf, maxRssToBytes, GROUP_LABELS, redactLocalPaths.
// Only additions: candidate model descriptors, windowing, blind (truth-free) input
// manifest, per-candidate child-process isolation with PID/RSS reclamation checks.
//
// R2 revision (independent acceptance F1-F8):
//   - Blind manifest uses a strict ALLOWLIST per row: blindId/file/sha256/durationMs.
//     Empty manifests, duplicate IDs, malformed sha256/durationMs or ANY extra field fail closed.
//   - Options are strictly validated (threads, window seconds, max calls, TTL, candidates).
//   - Worker verifies audio SHA-256 against the manifest and sampleCount vs durationMs
//     before running native inference; call-budget exhaustion fails closed (no skipped windows).
//   - Worker report records true peak RSS (process.resourceUsage().maxRSS * 1024), not a
//     current-RSS snapshot, and per-window durationSeconds/rtf.
//   - Coordinator writes a score file ONLY for a complete, valid run (all rows present once,
//     metadata consistent, no skipped windows, worker report complete). Partial stdout from
//     failed/timed-out children is discarded, never promoted to a score file.
//   - Worker rotation (one child process per candidate x threads), hard TTL timeout and PID
//     reclamation checks are preserved.
//
// Blind protocol: the worker never sees truth. Input rows carry only blindId/file/sha256/durationMs.
// Truth lives in a separate file consumed by evaluate-blind.mjs after scores are frozen.
//
// Usage (coordinator):
//   node scripts/h05-r5/run-compare.mjs --manifest <blind.json> --model-dir <dir> \
//     --runtime-dir <dir-with-sherpa-onnx-node> --out <dir> [--candidates a,b] \
//     [--threads 1,2,4] [--window-seconds 10] [--max-calls-per-worker 10000] [--worker-ttl-seconds 300]
// Internal (do not call directly): --worker <job.json>

import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { platform, arch, release, cpus, totalmem } from 'node:os'
import { fileURLToPath } from 'node:url'
import { performance } from 'node:perf_hooks'
import { createHash } from 'node:crypto'
import {
  assertComputeInput, computeOne, scoreGroups, qualityOf, buildLabelIndex, computeRtf,
  maxRssToBytes, redactLocalPaths, GROUPS,
} from '../h05-r3/run-benchmark.mjs'
import {
  CANDIDATE_IDS, resolveCandidate, buildModelConfig, LABELS_SHA256, SAMPLE_RATE, sha256File,
} from './model-descriptors.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const IS_DIRECT_ENTRY = Boolean(process.argv[1]) && resolve(process.argv[1]).toLowerCase() === SCRIPT.toLowerCase()
const MIB = 1024 * 1024
// ced-base-int8 has no pinned SHA (R5 archive download incomplete) and can never be measured here.
export const MEASURED_CANDIDATE_IDS = Object.freeze(CANDIDATE_IDS.filter(id => id !== 'ced-base-int8'))
const MANIFEST_TOP_KEYS = ['schema', 'note', 'rows']
const MANIFEST_ROW_KEYS = ['blindId', 'file', 'sha256', 'durationMs']

export function parseThreadList(value) {
  const parts = String(value ?? '').split(',').map(s => s.trim())
  if (!parts.length || parts.some(s => !/^[1-9][0-9]*$/.test(s))) throw new Error('threads must be comma-separated positive integers: ' + value)
  const list = parts.map(Number)
  if (list.some(n => n < 1 || n > 64)) throw new Error('threads out of range 1..64: ' + value)
  if (new Set(list).size !== list.length) throw new Error('duplicate threads value: ' + value)
  return list
}

export function parseCandidateList(value) {
  const list = String(value ?? '').split(',').map(s => s.trim()).filter(Boolean)
  if (!list.length) throw new Error('candidates must not be empty')
  if (new Set(list).size !== list.length) throw new Error('duplicate candidate: ' + value)
  for (const id of list) {
    if (!CANDIDATE_IDS.includes(id)) throw new Error('unknown candidate ' + id)
    if (!MEASURED_CANDIDATE_IDS.includes(id)) throw new Error('candidate is not measured/authorized in this round: ' + id)
  }
  return list
}

export function parseArgs(argv) {
  const out = {
    manifest: null, modelDir: null, runtimeDir: null, out: null,
    candidates: MEASURED_CANDIDATE_IDS.join(','), threads: '1', windowSeconds: 10,
    maxCallsPerWorker: 10000, workerTtlSeconds: 300, worker: null,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (typeof token !== 'string' || !token.startsWith('--')) throw new Error('unexpected argument: ' + token)
    const eq = token.indexOf('=')
    const key = eq >= 0 ? token.slice(0, eq) : token
    let value
    if (eq >= 0) value = token.slice(eq + 1)
    else {
      if (i + 1 >= argv.length) throw new Error('missing value for ' + key)
      value = argv[++i]
      if (typeof value !== 'string' || value.startsWith('--')) throw new Error('missing value for ' + key)
    }
    if (value === '') throw new Error('empty value for ' + key)
    const name = key.slice(2).replace(/-([a-z])/g, (_, c) => c.toUpperCase())
    if (!(name in out)) throw new Error('unknown option: ' + key)
    if (name === 'worker') out[name] = value
    else if (['windowSeconds', 'maxCallsPerWorker', 'workerTtlSeconds'].includes(name)) out[name] = Number(value)
    else out[name] = value
  }
  if (![2, 5, 10].includes(out.windowSeconds)) throw new Error('window-seconds must be 2, 5 or 10')
  if (!Number.isInteger(out.maxCallsPerWorker) || out.maxCallsPerWorker < 1 || out.maxCallsPerWorker > 1_000_000) {
    throw new Error('max-calls-per-worker must be an integer in 1..1000000')
  }
  if (!Number.isFinite(out.workerTtlSeconds) || out.workerTtlSeconds <= 0 || out.workerTtlSeconds > 3600) {
    throw new Error('worker-ttl-seconds must be a finite number in (0, 3600]')
  }
  parseCandidateList(out.candidates)
  parseThreadList(out.threads)
  return out
}

// Strict allowlist validation. Returns a normalized deep copy.
export function validateBlindManifestObject(manifest) {
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('blind manifest must be a JSON object')
  for (const key of Object.keys(manifest)) {
    if (!MANIFEST_TOP_KEYS.includes(key)) throw new Error('blind manifest has disallowed top-level field: ' + key)
  }
  if (manifest.schema !== 'h05-r5.blind-input.v1') throw new Error('unexpected blind manifest schema')
  if (manifest.note !== undefined && typeof manifest.note !== 'string') throw new Error('blind manifest note must be a string')
  if (!Array.isArray(manifest.rows) || manifest.rows.length === 0) throw new Error('empty-blind-manifest: rows must be a non-empty array')
  const ids = new Set()
  const rows = manifest.rows.map((row, index) => {
    if (!row || typeof row !== 'object' || Array.isArray(row)) throw new Error(`blind row ${index} must be an object`)
    for (const key of Object.keys(row)) {
      if (!MANIFEST_ROW_KEYS.includes(key)) throw new Error(`blind row ${row?.blindId ?? index} has disallowed field: ${key}`)
    }
    for (const key of MANIFEST_ROW_KEYS) {
      if (!(key in row)) throw new Error(`blind row ${index} missing ${key}`)
    }
    if (typeof row.blindId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(row.blindId)) throw new Error(`blind row ${index} has invalid blindId`)
    if (ids.has(row.blindId)) throw new Error('duplicate blindId ' + row.blindId)
    if (typeof row.file !== 'string' || !row.file.trim()) throw new Error(`blind row ${row.blindId} has invalid file`)
    if (typeof row.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(row.sha256)) throw new Error(`blind row ${row.blindId} has invalid sha256 (expected 64 lowercase hex)`)
    if (typeof row.durationMs !== 'number' || !Number.isFinite(row.durationMs) || row.durationMs <= 0 || row.durationMs > 86_400_000) {
      throw new Error(`blind row ${row.blindId} has invalid durationMs`)
    }
    ids.add(row.blindId)
    return Object.freeze({ blindId: row.blindId, file: row.file, sha256: row.sha256, durationMs: row.durationMs })
  })
  return Object.freeze({ schema: manifest.schema, ...(manifest.note !== undefined ? { note: manifest.note } : {}), rows: Object.freeze(rows) })
}

export function parseBlindManifest(path) {
  let raw
  try { raw = JSON.parse(readFileSync(path, 'utf8')) } catch (error) { throw new Error('blind manifest unreadable/invalid JSON: ' + error.message) }
  return validateBlindManifestObject(raw)
}

// Windows of `windowSeconds` with 50% hop. Audio shorter than the window yields one
// flagged partial window; otherwise the final window is shifted back to the audio end
// (full size, flagged tailOverlap). No zero-padding or fabricated samples ever occur.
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

export function estimatePlannedWindows(rows, windowSeconds) {
  let total = 0
  for (const row of rows) {
    const samples = Math.max(1, Math.round(row.durationMs * SAMPLE_RATE / 1000))
    total += planWindows(samples, windowSeconds).length
  }
  return total
}

export async function runWorker(jobPath) {
  if (platform() !== 'win32' || arch() !== 'x64') throw new Error('isolated comparison requires Windows x64')
  const job = JSON.parse(readFileSync(jobPath, 'utf8'))
  if (!job || typeof job !== 'object') throw new Error('invalid worker job')
  if (!Array.isArray(job.rows) || job.rows.length === 0) throw new Error('worker job rows must be non-empty')
  if (![2, 5, 10].includes(job.windowSeconds)) throw new Error('worker job windowSeconds invalid')
  if (!Number.isInteger(job.maxCallsPerWorker) || job.maxCallsPerWorker < 1) throw new Error('worker job maxCallsPerWorker invalid')
  if (!Number.isInteger(job.threads) || job.threads < 1 || job.threads > 64) throw new Error('worker job threads invalid')
  for (const row of job.rows) {
    if (typeof row.blindId !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(row.blindId)) throw new Error('worker job blindId invalid')
    if (typeof row.file !== 'string' || !row.file) throw new Error('worker job file invalid')
    if (typeof row.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(row.sha256)) throw new Error('worker job sha256 invalid')
    if (typeof row.durationMs !== 'number' || !Number.isFinite(row.durationMs) || row.durationMs <= 0) throw new Error('worker job durationMs invalid')
  }
  const candidate = resolveCandidate(job.candidate, job.modelDir)
  // Dynamic import so the coordinator never loads the native runtime.
  const { requireRuntime } = await import('../h05-r3/run-benchmark.mjs')
  const sherpa = requireRuntime()
  const labelsPath = join(job.modelDir, job.candidate, 'class_labels_indices.csv')
  if (sha256File(labelsPath) !== LABELS_SHA256) throw new Error('candidate labels SHA-256 does not match the AudioSet index pin')
  const lines = readFileSync(labelsPath, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  const labelIndex = buildLabelIndex(lines.slice(1).map((line, position) => {
    const m = line.match(/^(\d+),([^,]+),(.*)$/)
    if (!m) throw new Error('invalid label row ' + (position + 2))
    return { index: Number(m[1]), mid: m[2].trim(), name: m[3].trim().replace(/^"|"$/g, '') }
  }))
  if (labelIndex.labelCount !== 527) throw new Error('expected 527 labels, got ' + labelIndex.labelCount)

  const planned = estimatePlannedWindows(job.rows, job.windowSeconds)
  if (planned > job.maxCallsPerWorker) {
    throw new Error(`worker-call-budget-exceeded: planned window calls ${planned} exceed maxCallsPerWorker ${job.maxCallsPerWorker}; refusing partial coverage`)
  }

  const coldStart = performance.now()
  const tagger = new sherpa.AudioTagging({ ...buildModelConfig(job.candidate, candidate.file, job.threads), labels: labelsPath })
  const coldMs = performance.now() - coldStart

  let calls = 0
  const rssAfterLoad = process.memoryUsage().rss
  for (const row of job.rows) {
    const actualSha = sha256File(row.file)
    if (actualSha !== row.sha256) throw new Error(`audio-sha256-mismatch: ${row.blindId}`)
    const wave = sherpa.readWave(row.file)
    assertComputeInput(wave.samples, wave.sampleRate)
    const durationMs = wave.samples.length / wave.sampleRate * 1000
    if (Math.abs(durationMs - row.durationMs) > 1) {
      throw new Error(`audio-duration-mismatch: ${row.blindId} wave=${durationMs.toFixed(3)}ms manifest=${row.durationMs}ms`)
    }
    const quality = qualityOf(wave.samples, wave.sampleRate)
    const windows = planWindows(wave.samples.length, job.windowSeconds)
    const perWindow = []
    for (const w of windows) {
      if (calls >= job.maxCallsPerWorker) throw new Error(`worker-call-budget-exceeded: budget ${job.maxCallsPerWorker} exhausted at ${row.blindId}`)
      const slice = w.start === 0 && w.end === wave.samples.length ? wave.samples : wave.samples.slice(w.start, w.end)
      const t0 = performance.now()
      const events = computeOne(tagger, sherpa, slice, wave.sampleRate, labelIndex)
      const computeMs = performance.now() - t0
      calls += 1
      const full = events.map(e => Number(e.prob.toFixed(8)))
      const durationSeconds = (w.end - w.start) / wave.sampleRate
      perWindow.push({
        ...w,
        durationSeconds: Number(durationSeconds.toFixed(6)),
        computeMs: Number(computeMs.toFixed(3)),
        rtf: computeRtf(computeMs, durationSeconds),
        full,
        groups: scoreGroups(events, labelIndex.labelCount),
      })
    }
    process.stdout.write(JSON.stringify({
      blindId: row.blindId, candidate: job.candidate, threads: job.threads, windowSeconds: job.windowSeconds,
      quality, sampleCount: wave.samples.length, windows: perWindow, rss: process.memoryUsage().rss,
      // Diagnostic only (--expose-gc on the worker): separates retained growth from garbage awaiting GC.
      rssAfterGc: typeof global.gc === 'function' ? (global.gc(), process.memoryUsage().rss) : null,
    }) + '\n')
  }
  const resource = process.resourceUsage()
  writeFileSync(job.workerReportPath, JSON.stringify({
    candidate: job.candidate, threads: job.threads, windowSeconds: job.windowSeconds,
    coldMs: Number(coldMs.toFixed(1)), calls, plannedCalls: planned, rowsScored: job.rows.length,
    rssAfterLoad, rssEnd: process.memoryUsage().rss,
    maxRssRawKb: resource.maxRSS,
    maxRssBytes: maxRssToBytes(resource.maxRSS),
    complete: true,
  }))
}

function pidAlive(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

function validateWorkerStdout(stdout, tagParts, manifestRows) {
  const errors = []
  const lines = stdout.split(/\r?\n/).filter(line => line.trim().length > 0)
  const seen = new Set()
  let duplicates = 0
  let metadataMismatch = 0
  let windowProblems = 0
  for (let index = 0; index < lines.length; index += 1) {
    let line
    try { line = JSON.parse(lines[index]) } catch { errors.push('json-invalid-line-' + (index + 1)); continue }
    if (!line || typeof line !== 'object') { errors.push('line-not-object-' + (index + 1)); continue }
    if (typeof line.blindId !== 'string') { errors.push('blind-id-missing-line-' + (index + 1)); continue }
    if (seen.has(line.blindId)) duplicates += 1
    seen.add(line.blindId)
    if (line.candidate !== tagParts.candidate || line.threads !== tagParts.threads || line.windowSeconds !== tagParts.windowSeconds) metadataMismatch += 1
    if (!Array.isArray(line.windows) || line.windows.length === 0 || line.windows.some(w => !w || w.skipped)) windowProblems += 1
  }
  const missing = manifestRows.filter(r => !seen.has(r.blindId)).length
  const extra = [...seen].filter(id => !manifestRows.some(r => r.blindId === id)).length
  if (duplicates) errors.push('duplicate-blind-ids:' + duplicates)
  if (metadataMismatch) errors.push('metadata-mismatch:' + metadataMismatch)
  if (windowProblems) errors.push('window-coverage-incomplete:' + windowProblems)
  if (missing) errors.push('missing-rows:' + missing)
  if (extra) errors.push('extra-rows:' + extra)
  return { lineCount: lines.length, errors, idsMatch: missing === 0 && extra === 0 && duplicates === 0 }
}

export async function runCoordinator(options, deps = {}) {
  const manifest = parseBlindManifest(options.manifest)
  const candidates = parseCandidateList(options.candidates)
  const threadsList = parseThreadList(options.threads)
  if (![2, 5, 10].includes(options.windowSeconds)) throw new Error('window-seconds must be 2, 5 or 10')
  if (!Number.isInteger(options.maxCallsPerWorker) || options.maxCallsPerWorker < 1) throw new Error('max-calls-per-worker invalid')
  if (!Number.isFinite(options.workerTtlSeconds) || options.workerTtlSeconds <= 0) throw new Error('worker-ttl-seconds invalid')
  const plannedCalls = estimatePlannedWindows(manifest.rows, options.windowSeconds)
  if (plannedCalls > options.maxCallsPerWorker) {
    throw new Error(`max-calls-per-worker (${options.maxCallsPerWorker}) is below planned window count (${plannedCalls}); refusing to start`)
  }
  const workerScript = deps.workerScript || SCRIPT
  const workerNodeArgs = deps.workerNodeArgs || ['--expose-gc']
  const waitAfterExitMs = deps.waitAfterExitMs ?? 300
  const spawnProcess = deps.spawnProcess || spawn
  mkdirSync(options.out, { recursive: true })
  const env = { ...process.env, H05_R3_RUNTIME_DIR: options.runtimeDir }
  const summaries = []
  for (const candidate of candidates) {
    for (const threads of threadsList) {
      const tag = `${candidate}-t${threads}-w${options.windowSeconds}`
      const tagParts = { candidate, threads, windowSeconds: options.windowSeconds }
      const jobPath = join(options.out, `job-${tag}.json`)
      const scoresPath = join(options.out, `scores-${tag}.jsonl`)
      const reportPath = join(options.out, `worker-${tag}.json`)
      for (const stale of [scoresPath, reportPath]) { if (existsSync(stale)) rmSync(stale, { force: true }) }
      const job = { candidate, threads, windowSeconds: options.windowSeconds, maxCallsPerWorker: options.maxCallsPerWorker, modelDir: options.modelDir, rows: manifest.rows, workerReportPath: reportPath }
      writeFileSync(jobPath, JSON.stringify(job))
      const parentRssBefore = process.memoryUsage().rss
      const t0 = performance.now()
      const child = spawnProcess(process.execPath, [...workerNodeArgs, workerScript, '--worker', jobPath], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
      let stdout = ''
      let stderr = ''
      let killed = false
      const timer = setTimeout(() => { killed = true; child.kill() }, options.workerTtlSeconds * 1000)
      child.stdout.on('data', d => { stdout += d })
      child.stderr.on('data', d => { stderr += d })
      const exit = await new Promise(res => child.on('exit', (code, signal) => res({ code, signal })))
      clearTimeout(timer)
      if (waitAfterExitMs > 0) await new Promise(r => setTimeout(r, waitAfterExitMs))
      const pidGone = !pidAlive(child.pid)
      const parentGrowth = process.memoryUsage().rss - parentRssBefore
      const report = existsSync(reportPath) ? JSON.parse(readFileSync(reportPath, 'utf8')) : null
      const outputCheck = validateWorkerStdout(stdout, tagParts, manifest.rows)
      const coverageComplete = outputCheck.lineCount === manifest.rows.length && outputCheck.idsMatch && outputCheck.errors.length === 0
      const complete = exit.code === 0 && exit.signal === null && !killed && pidGone && coverageComplete && outputCheck.lineCount === manifest.rows.length && report?.complete === true
      if (complete) {
        writeFileSync(scoresPath, stdout.endsWith('\n') || stdout.length === 0 ? stdout : stdout + '\n')
      } else if (existsSync(scoresPath)) {
        rmSync(scoresPath, { force: true })
      }
      const summary = {
        candidate, threads, windowSeconds: options.windowSeconds, tag,
        exitCode: exit.code, signal: exit.signal, killedByTimeout: killed, pidGone, workerPid: child.pid,
        rowsScored: outputCheck.lineCount, rowsRequested: manifest.rows.length,
        coverageComplete, complete, partialOutputDiscarded: !complete && outputCheck.lineCount > 0,
        outputErrors: outputCheck.errors.slice(0, 8),
        elapsedMs: Number((performance.now() - t0).toFixed(1)),
        parentRssGrowthMiB: Number((parentGrowth / MIB).toFixed(2)),
        worker: report,
        stderrTail: redactLocalPaths(stderr.slice(-600)),
      }
      summaries.push(summary)
      console.log(JSON.stringify(summary))
    }
  }
  const summary = {
    schema: 'h05-r5.compare-summary.v2', researchOnly: true, simulationOnly: false,
    host: { platform: platform(), arch, release, node: process.version, cpus: cpus().length, totalMemGiB: Number((totalmem() / 2 ** 30).toFixed(1)) },
    manifestSha256: createHash('sha256').update(readFileSync(options.manifest)).digest('hex'),
    plannedWindowCalls: plannedCalls,
    options: {
      candidates, threads: threadsList, windowSeconds: options.windowSeconds,
      maxCallsPerWorker: options.maxCallsPerWorker, workerTtlSeconds: options.workerTtlSeconds,
    },
    runs: summaries,
  }
  summary.complete = summaries.every(r => r.complete === true && r.exitCode === 0 && r.signal === null && r.killedByTimeout === false && r.pidGone === true)
  writeFileSync(join(options.out, 'compare-summary.json'), JSON.stringify(summary, null, 2))
  return summary
}

export const exportedForTest = {
  parseArgs, parseBlindManifest, validateBlindManifestObject, planWindows, estimatePlannedWindows,
  pidAlive, computeRtf, GROUPS, parseThreadList, parseCandidateList, runCoordinator, runWorker,
  validateWorkerStdout, MEASURED_CANDIDATE_IDS, SCRIPT,
}

if (IS_DIRECT_ENTRY) {
  const options = parseArgs(process.argv.slice(2))
  if (options.worker) {
    runWorker(options.worker).then(() => process.exit(0), (error) => { console.error(error?.stack || error); process.exit(2) })
  } else {
    for (const k of ['manifest', 'modelDir', 'runtimeDir', 'out']) if (!options[k]) throw new Error('--' + k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()) + ' is required')
    runCoordinator(options).then(
      s => process.exit(s.runs.every(r => r.complete === true && r.exitCode === 0 && r.signal === null && r.killedByTimeout === false && r.pidGone === true) ? 0 : 1),
      (e) => { console.error(e?.stack || e); process.exit(2) },
    )
  }
}
