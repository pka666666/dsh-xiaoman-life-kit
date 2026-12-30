import { spawn } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir, cpus, totalmem, platform, release, arch } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  GROUPS,
  InputValidationError,
  MIN_COMPUTE_DURATION_SECONDS,
  NativeOutputValidationError,
  computeOne,
  createTagger,
  loadLabelIndex,
  maxRssToBytes,
  readJson,
  requireRuntime,
  scoreGroups,
  verifyAssets,
  assertWindowsX64,
} from './run-benchmark.mjs'

const SCRIPT = fileURLToPath(import.meta.url)
const IS_DIRECT_ENTRY = Boolean(process.argv[1]) && (platform() === 'win32'
  ? resolve(process.argv[1]).toLowerCase() === SCRIPT.toLowerCase()
  : resolve(process.argv[1]) === SCRIPT)
const WORK_DIR = process.env.H05_R3_WORK_DIR || join(tmpdir(), 'xiaoman-h05-r3')
const RESULTS_DIR = process.env.H05_R3_RESULTS_DIR || join(WORK_DIR, 'results')
const MIB = 1024 * 1024

export const STABILITY_DEFAULTS = Object.freeze({
  iterations: 2000,
  maxHours: 2,
  intervalMs: 0,
  threads: 1,
  maxRssMb: 4096,
  output: null,
  hardTimeoutSeconds: null,
})

const STABILITY_KEYS = {
  '--iterations': ['iterations', 'integer'],
  '--max-hours': ['maxHours', 'number'],
  '--interval-ms': ['intervalMs', 'integer'],
  '--threads': ['threads', 'integer'],
  '--max-rss-mb': ['maxRssMb', 'integer'],
  '--output': ['output', 'string'],
  '--hard-timeout-seconds': ['hardTimeoutSeconds', 'integer'],
}

export function parseStabilityArgs(argv) {
  const options = { ...STABILITY_DEFAULTS }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (typeof token !== 'string' || !token.startsWith('--')) {
      throw new Error('unexpected stability argument: ' + String(token))
    }
    const equals = token.indexOf('=')
    const key = equals >= 0 ? token.slice(0, equals) : token
    const rawValue = equals >= 0 ? token.slice(equals + 1) : argv[++index]
    const spec = STABILITY_KEYS[key]
    if (!spec) throw new Error('unknown stability option: ' + key)
    if (rawValue === undefined || rawValue === '') throw new Error('missing value for ' + key)
    const [name, type] = spec
    if (type === 'string') {
      options[name] = rawValue
    } else {
      const value = Number(rawValue)
      if (!Number.isFinite(value)) throw new Error(key + ' must be a finite number')
      if (type === 'integer' && !Number.isInteger(value)) throw new Error(key + ' must be an integer')
      options[name] = value
    }
  }
  if (!Number.isInteger(options.iterations) || options.iterations < 0) throw new Error('iterations must be an integer >= 0')
  if (options.iterations > 5000000) throw new Error('iterations must be <= 5000000')
  if (!Number.isFinite(options.maxHours) || options.maxHours < 0 || options.maxHours > 24) throw new Error('max-hours must be within [0, 24]')
  if (options.iterations === 0 && options.maxHours === 0) throw new Error('at least one of iterations > 0 or max-hours > 0 is required')
  if (!Number.isInteger(options.intervalMs) || options.intervalMs < 0 || options.intervalMs > 3600000) throw new Error('interval-ms must be an integer within [0, 3600000]')
  if (!Number.isInteger(options.threads) || options.threads < 1 || options.threads > 16) throw new Error('threads must be an integer within [1, 16]')
  if (!Number.isInteger(options.maxRssMb) || options.maxRssMb < 128) throw new Error('max-rss-mb must be an integer >= 128')
  if (options.hardTimeoutSeconds !== null && (!Number.isInteger(options.hardTimeoutSeconds) || options.hardTimeoutSeconds < 1)) throw new Error('hard-timeout-seconds must be an integer >= 1')
  if (options.output !== null && typeof options.output !== 'string') throw new Error('output must be a path')
  return options
}

export function defaultStabilityOutput(options) {
  return join(RESULTS_DIR, 'stability-' + options.threads + 'threads.json')
}

export function supervisorHardTimeoutMs(options) {
  if (options.hardTimeoutSeconds !== null && options.hardTimeoutSeconds !== undefined) return options.hardTimeoutSeconds * 1000
  const budgetMs = options.maxHours > 0 ? options.maxHours * 3600 * 1000 : 0
  const estimatedIterationMs = options.iterations > 0 ? options.iterations * (options.intervalMs + 1000) : 0
  return Math.max(120000, Math.max(budgetMs, estimatedIterationMs) + 120000)
}

export function linearSlope(values) {
  const n = Array.isArray(values) ? values.length : 0
  if (n < 2) return null
  const meanX = (n - 1) / 2
  let sumY = 0
  for (const value of values) sumY += value
  const meanY = sumY / n
  let numerator = 0
  let denominator = 0
  for (let index = 0; index < n; index += 1) {
    const dx = index - meanX
    numerator += dx * (values[index] - meanY)
    denominator += dx * dx
  }
  return denominator > 0 ? numerator / denominator : null
}

export function analyzeStability(samples) {
  const valid = (Array.isArray(samples) ? samples : []).filter(sample => sample && Number.isFinite(sample.rssBytes))
  const n = valid.length
  const emptyAnalysis = {
    sampleCount: 0,
    firstRssBytes: null,
    lastRssBytes: null,
    minRssBytes: null,
    maxRssBytes: null,
    meanRssBytes: null,
    fullNetGrowthBytes: null,
    fullSlopeBytesPerCall: null,
    fullSlopeMiBPerHour: null,
    elapsedMs: 0,
    elapsedHours: 0,
    tailWindow: { count: 0, startSampleIndex: null, reliable: false, netGrowthBytes: null, slopeBytesPerCall: null, meanRssBytes: null },
    plateauDetected: false,
    plateauCriteria: {
      toleranceBytes: 8 * MIB,
      slopeToleranceBytesPerCall: 1024,
      rule: 'plateau requires a reliable tail window (>=20 samples), |tail net growth| <= max(8 MiB, 1% of tail mean RSS), and |tail slope| <= max(1024 B/call, 0.001% of tail mean RSS per call)',
    },
    growthCounts: { increasing: 0, decreasing: 0, equal: 0 },
  }
  if (n === 0) return emptyAnalysis
  const rss = valid.map(sample => sample.rssBytes)
  const firstRssBytes = rss[0]
  const lastRssBytes = rss[n - 1]
  const fullNetGrowthBytes = lastRssBytes - firstRssBytes
  const fullSlopeBytesPerCall = linearSlope(rss)
  const elapsedMs = n > 1 ? Math.max(0, Number(valid[n - 1].atMs ?? n - 1) - Number(valid[0].atMs ?? 0)) : 0
  const elapsedHours = elapsedMs / 3600000
  const meanRssBytes = rss.reduce((sum, value) => sum + value, 0) / n
  const tailCount = n >= 20 ? Math.min(500, Math.max(20, Math.floor(n * 0.25))) : n
  const tail = rss.slice(n - tailCount)
  const tailNetGrowthBytes = tail[tail.length - 1] - tail[0]
  const tailSlopeBytesPerCall = linearSlope(tail)
  const tailMeanRssBytes = tail.reduce((sum, value) => sum + value, 0) / tailCount
  const plateauToleranceBytes = Math.max(8 * MIB, Math.floor(tailMeanRssBytes * 0.01))
  const plateauSlopeToleranceBytesPerCall = Math.max(1024, Math.floor(tailMeanRssBytes * 0.00001))
  const tailWindowReliable = tailCount >= 20
  const plateauDetected = Boolean(
    tailWindowReliable &&
    tailSlopeBytesPerCall !== null &&
    Math.abs(tailNetGrowthBytes) <= plateauToleranceBytes &&
    Math.abs(tailSlopeBytesPerCall) <= plateauSlopeToleranceBytesPerCall,
  )
  let increasing = 0
  let decreasing = 0
  let equal = 0
  for (let index = 1; index < n; index += 1) {
    if (rss[index] > rss[index - 1]) increasing += 1
    else if (rss[index] < rss[index - 1]) decreasing += 1
    else equal += 1
  }
  const callsPerHour = elapsedHours > 0 ? (n - 1) / elapsedHours : null
  return {
    sampleCount: n,
    firstRssBytes,
    lastRssBytes,
    minRssBytes: Math.min(...rss),
    maxRssBytes: Math.max(...rss),
    meanRssBytes: Math.round(meanRssBytes),
    fullNetGrowthBytes,
    fullSlopeBytesPerCall,
    fullSlopeMiBPerHour: callsPerHour !== null && fullSlopeBytesPerCall !== null ? Number((fullSlopeBytesPerCall * callsPerHour / MIB).toFixed(3)) : null,
    elapsedMs,
    elapsedHours: Number(elapsedHours.toFixed(6)),
    tailWindow: {
      count: tailCount,
      startSampleIndex: n - tailCount,
      reliable: tailWindowReliable,
      netGrowthBytes: tailNetGrowthBytes,
      slopeBytesPerCall: tailSlopeBytesPerCall,
      meanRssBytes: Math.round(tailMeanRssBytes),
    },
    plateauDetected,
    plateauCriteria: {
      toleranceBytes: plateauToleranceBytes,
      slopeToleranceBytesPerCall: plateauSlopeToleranceBytesPerCall,
      rule: 'plateau requires a reliable tail window (>=20 samples), |tail net growth| <= max(8 MiB, 1% of tail mean RSS), and |tail slope| <= max(1024 B/call, 0.001% of tail mean RSS per call)',
    },
    growthCounts: { increasing, decreasing, equal },
  }
}

export function stabilityExitCode(result) {
  if (!result) return 1
  const normalStop = result.stopReason === 'iterations' || result.stopReason === 'max-hours'
  if (normalStop && result.completedIterations > 0 && result.invalidScoreIterations === 0) return 0
  return 2
}

async function runWorker(options) {
  assertWindowsX64()
  verifyAssets()
  const labelIndex = loadLabelIndex()
  const sherpa = requireRuntime()
  const tagger = createTagger(sherpa, options.threads)
  const dataset = readJson(join(process.env.H05_R3_AUDIO_DIR || join(WORK_DIR, 'audio'), 'dataset.json'))
  const row = dataset.rows.find(item => item.id === 'wind-test-01') || dataset.rows.find(item => Number.isFinite(item.durationSeconds) && item.durationSeconds >= MIN_COMPUTE_DURATION_SECONDS)
  if (!row) throw new Error('dataset has no usable reference row for stability run')
  const wave = sherpa.readWave(row.file)
  const referenceDurationSeconds = wave.sampleRate > 0 ? wave.samples.length / wave.sampleRate : 0
  if (referenceDurationSeconds < MIN_COMPUTE_DURATION_SECONDS) throw new Error('stability reference row is too short')
  const outputPath = resolve(options.output || defaultStabilityOutput(options))
  mkdirSync(dirname(outputPath), { recursive: true })
  const samplesPath = outputPath.replace(/\.json$/i, '') + '.samples.jsonl'
  rmSync(samplesPath, { force: true })
  const startedAtMs = Date.now()
  const maxRssBytes = options.maxRssMb * MIB
  const maxElapsedMs = options.maxHours > 0 ? options.maxHours * 3600 * 1000 : Infinity
  const samples = []
  let completedIterations = 0
  let invalidScoreIterations = 0
  let stopReason = null
  let receivedSignal = null
  const onSignal = signal => { receivedSignal = signal }
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)
  try {
    while (true) {
      if (receivedSignal) { stopReason = 'signal-' + receivedSignal; break }
      if (process.memoryUsage().rss > maxRssBytes) { stopReason = 'max-rss-exceeded'; break }
      if (options.maxHours > 0 && Date.now() - startedAtMs >= maxElapsedMs) { stopReason = 'max-hours'; break }
      if (options.iterations > 0 && completedIterations >= options.iterations) { stopReason = 'iterations'; break }
      const callStartMs = Date.now()
      const timeStart = process.hrtime.bigint()
      const cpuBefore = process.cpuUsage()
      let events = []
      let valid = true
      let errorCode = null
      try {
        events = computeOne(tagger, sherpa, wave.samples, wave.sampleRate, labelIndex)
      } catch (error) {
        if (!(error instanceof InputValidationError) && !(error instanceof NativeOutputValidationError)) throw error
        valid = false
        errorCode = error.code || 'invalid-model-output'
      }
      const computeMs = Number(process.hrtime.bigint() - timeStart) / 1e6
      const cpu = process.cpuUsage(cpuBefore)
      const scored = valid ? scoreGroups(events, labelIndex.labelCount) : null
      if (!valid) invalidScoreIterations += 1
      completedIterations += 1
      const memory = process.memoryUsage()
      const sample = {
        iteration: completedIterations,
        atMs: Date.now() - startedAtMs,
        valid,
        errorCode,
        returnedEventCount: valid ? events.length : 0,
        completeClassScores: valid ? scored.completeClassScores : false,
        computeMs: Number(computeMs.toFixed(3)),
        cpuMs: Number(((cpu.user + cpu.system) / 1000).toFixed(3)),
        rtf: referenceDurationSeconds > 0 ? Number((computeMs / 1000 / referenceDurationSeconds).toFixed(7)) : null,
        rssBytes: memory.rss,
        heapUsedBytes: memory.heapUsed,
        externalBytes: memory.external,
        arrayBuffersBytes: memory.arrayBuffers,
        scores: scored ? scored.scores : Object.fromEntries(GROUPS.map(group => [group, null])),
        unknownScoreGroups: scored ? scored.unknownScoreGroups : [...GROUPS],
        top1: valid && events.length ? { index: events[0].index, name: events[0].name, prob: events[0].prob } : null,
        scoreSum: valid ? Number(events.reduce((sum, event) => sum + event.prob, 0).toFixed(6)) : null,
      }
      samples.push(sample)
      appendFileSync(samplesPath, JSON.stringify(sample) + '\n')
      if (completedIterations % 100 === 0) {
        process.stdout.write('stability progress ' + completedIterations + ' rssMiB=' + (memory.rss / MIB).toFixed(1) + '\n')
      }
      if (receivedSignal) { stopReason = 'signal-' + receivedSignal; break }
      if (process.memoryUsage().rss > maxRssBytes) { stopReason = 'max-rss-exceeded'; break }
      if (options.maxHours > 0 && Date.now() - startedAtMs >= maxElapsedMs) { stopReason = 'max-hours'; break }
      if (options.iterations > 0 && completedIterations >= options.iterations) { stopReason = 'iterations'; break }
      if (options.intervalMs > 0) {
        const waitMs = Math.max(0, options.intervalMs - (Date.now() - callStartMs))
        if (waitMs > 0) await new Promise(resolvePromise => setTimeout(resolvePromise, waitMs))
      }
    }
  } finally {
    process.removeListener('SIGINT', onSignal)
    process.removeListener('SIGTERM', onSignal)
  }
  const finishedAtMs = Date.now()
  const analysis = analyzeStability(samples)
  const result = {
    schema: 'h05-r3.stability.v1',
    status: platform() !== 'win32' ? 'executed-on-non-windows-host' : (process.env.GITHUB_ACTIONS === 'true' ? 'executed-on-windows-github-hosted-runner' : 'executed-on-local-windows-workstation'),
    environment: {
      platform: platform(),
      osRelease: release(),
      arch: arch(),
      node: process.version,
      cpuModel: cpus()[0]?.model || null,
      logicalCpuCount: cpus().length,
      totalMemoryBytes: totalmem(),
    },
    modelLabelCount: labelIndex.labelCount,
    settings: {
      iterationsRequested: options.iterations,
      maxHours: options.maxHours,
      intervalMs: options.intervalMs,
      threads: options.threads,
      maxRssMb: options.maxRssMb,
      maxRssBytes,
      referenceRowId: row.id,
      referenceDurationSeconds: Number(referenceDurationSeconds.toFixed(3)),
      rtfDefinition: 'RTF = computeMs / 1000 / decodedAudioDurationSeconds; >1 means slower than real time',
    },
    startedAtEpochMs: startedAtMs,
    finishedAtEpochMs: finishedAtMs,
    elapsedMs: finishedAtMs - startedAtMs,
    stopReason,
    completedIterations,
    validInferences: completedIterations - invalidScoreIterations,
    invalidScoreIterations,
    allInferencesReturnedCompleteClasses: invalidScoreIterations === 0 && completedIterations > 0,
    unknownScorePolicy: 'missing, duplicate, mismatched or non-finite native class scores never become a numeric score or absence conclusion; the iteration is recorded as unknown and the run exits with code 2',
    resourceGuard: {
      maxRssBytes,
      maxRssExceeded: stopReason === 'max-rss-exceeded',
      maxRunMs: Number.isFinite(maxElapsedMs) ? maxElapsedMs : null,
      signal: receivedSignal,
      processMaxRssBytes: maxRssToBytes(process.resourceUsage().maxRSS),
    },
    samplesFile: basename(samplesPath),
    analysis,
    samples,
  }
  writeFileSync(outputPath, JSON.stringify(result, null, 2) + '\n')
  console.log(JSON.stringify({
    event: 'h05-r3-stability-complete',
    output: outputPath,
    stopReason,
    completedIterations,
    validInferences: result.validInferences,
    invalidScoreIterations,
    analysis,
  }, null, 2))
  return stabilityExitCode(result)
}

function runSupervisor(options) {
  const outputPath = resolve(options.output || defaultStabilityOutput(options))
  const hardTimeoutMs = supervisorHardTimeoutMs(options)
  const childArgs = [
    SCRIPT, '--worker',
    '--iterations', String(options.iterations),
    '--max-hours', String(options.maxHours),
    '--interval-ms', String(options.intervalMs),
    '--threads', String(options.threads),
    '--max-rss-mb', String(options.maxRssMb),
    '--output', outputPath,
  ]
  return new Promise(resolvePromise => {
    const child = spawn(process.execPath, childArgs, {
      env: process.env,
      stdio: ['ignore', 'inherit', 'inherit'],
      windowsHide: true,
    })
    let hardTimeoutFired = false
    let forwardedSignal = null
    let settled = false
    let forceKillTimer = null
    const watchdog = setTimeout(() => {
      hardTimeoutFired = true
      try { child.kill('SIGTERM') } catch {}
      forceKillTimer = setTimeout(() => {
        if (!settled) {
          try { child.kill('SIGKILL') } catch {}
        }
      }, 5000)
    }, hardTimeoutMs)
    const forwardSignal = signal => {
      forwardedSignal = signal
      try { child.kill('SIGTERM') } catch {}
    }
    process.on('SIGINT', forwardSignal)
    process.on('SIGTERM', forwardSignal)
    const finish = (exitCode, signal, error) => {
      if (settled) return
      settled = true
      clearTimeout(watchdog)
      if (forceKillTimer) clearTimeout(forceKillTimer)
      process.removeListener('SIGINT', forwardSignal)
      process.removeListener('SIGTERM', forwardSignal)
      if (hardTimeoutFired || forwardedSignal || (exitCode !== 0 && exitCode !== 2)) {
        const supervisorPath = outputPath.replace(/\.json$/i, '') + '.supervisor.json'
        const samplesPath = outputPath.replace(/\.json$/i, '') + '.samples.jsonl'
        let partialSampleCount = 0
        if (existsSync(samplesPath)) {
          partialSampleCount = readFileSync(samplesPath, 'utf8').split(/\r?\n/).filter(Boolean).length
        }
        writeFileSync(supervisorPath, JSON.stringify({
          schema: 'h05-r3.stability-supervisor.v1',
          hardTimeoutFired,
          hardTimeoutMs,
          forwardedSignal,
          exitCode,
          signal: signal || null,
          errorName: error?.name || null,
          partialSampleCount,
          samplesFile: basename(samplesPath),
          outputFile: basename(outputPath),
        }, null, 2) + '\n')
        resolvePromise(hardTimeoutFired || forwardedSignal ? 2 : (exitCode || 1))
        return
      }
      resolvePromise(exitCode)
    }
    child.once('error', error => finish(null, null, error))
    child.once('exit', (code, signal) => finish(code, signal, null))
  })
}

if (IS_DIRECT_ENTRY) {
  const workerMode = process.argv[2] === '--worker'
  try {
    const options = parseStabilityArgs(process.argv.slice(workerMode ? 3 : 2))
    let code
    if (workerMode) {
      code = await runWorker(options)
    } else {
      code = await runSupervisor(options)
    }
    process.exitCode = code
  } catch (error) {
    console.error('h05-r3 stability failed: ' + (error?.stack || error))
    process.exitCode = 1
  }
}
