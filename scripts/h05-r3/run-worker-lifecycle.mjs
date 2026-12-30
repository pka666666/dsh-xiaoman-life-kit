import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { tmpdir, platform, release, arch, cpus } from 'node:os'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(import.meta.url)
const BENCHMARK_SCRIPT = join(dirname(SCRIPT), 'run-benchmark.mjs')
const IS_DIRECT_ENTRY = Boolean(process.argv[1]) && (platform() === 'win32'
  ? resolve(process.argv[1]).toLowerCase() === SCRIPT.toLowerCase()
  : resolve(process.argv[1]) === SCRIPT)
const WORK_DIR = process.env.H05_R3_WORK_DIR || join(tmpdir(), 'xiaoman-h05-r3')
const RESULTS_DIR = process.env.H05_R3_RESULTS_DIR || join(WORK_DIR, 'results')
const MIB = 1024 * 1024

export const LIFECYCLE_DEFAULTS = Object.freeze({
  cycles: 6,
  inferencesPerWorker: 2,
  threads: 1,
  output: null,
  perWorkerTimeoutSeconds: 120,
  maxParentGrowthMb: 64,
})

const LIFECYCLE_KEYS = {
  '--cycles': ['cycles', 'integer'],
  '--inferences-per-worker': ['inferencesPerWorker', 'integer'],
  '--threads': ['threads', 'integer'],
  '--output': ['output', 'string'],
  '--per-worker-timeout-seconds': ['perWorkerTimeoutSeconds', 'integer'],
  '--max-parent-growth-mb': ['maxParentGrowthMb', 'integer'],
}

export function parseLifecycleArgs(argv) {
  const options = { ...LIFECYCLE_DEFAULTS }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (typeof token !== 'string' || !token.startsWith('--')) throw new Error('unexpected lifecycle argument: ' + String(token))
    const equals = token.indexOf('=')
    const key = equals >= 0 ? token.slice(0, equals) : token
    const rawValue = equals >= 0 ? token.slice(equals + 1) : argv[++index]
    const spec = LIFECYCLE_KEYS[key]
    if (!spec) throw new Error('unknown lifecycle option: ' + key)
    if (rawValue === undefined || rawValue === '') throw new Error('missing value for ' + key)
    const [name, type] = spec
    if (type === 'string') {
      options[name] = rawValue
    } else {
      const value = Number(rawValue)
      if (!Number.isInteger(value)) throw new Error(key + ' must be an integer')
      options[name] = value
    }
  }
  if (options.cycles < 1 || options.cycles > 100) throw new Error('cycles must be within [1, 100]')
  if (options.inferencesPerWorker < 1 || options.inferencesPerWorker > 100) throw new Error('inferences-per-worker must be within [1, 100]')
  if (options.threads < 1 || options.threads > 16) throw new Error('threads must be within [1, 16]')
  if (options.perWorkerTimeoutSeconds < 5 || options.perWorkerTimeoutSeconds > 3600) throw new Error('per-worker-timeout-seconds must be within [5, 3600]')
  if (options.maxParentGrowthMb < 0 || options.maxParentGrowthMb > 4096) throw new Error('max-parent-growth-mb must be within [0, 4096]')
  if (options.output !== null && typeof options.output !== 'string') throw new Error('output must be a path')
  return options
}

export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function waitForPidExit(pid, timeoutMs = 5000) {
  const start = Date.now()
  return new Promise(resolvePromise => {
    const check = () => {
      if (!isPidAlive(pid)) {
        resolvePromise({ absent: true, elapsedMs: Date.now() - start })
        return
      }
      if (Date.now() - start >= timeoutMs) {
        resolvePromise({ absent: false, elapsedMs: Date.now() - start })
        return
      }
      setTimeout(check, 20)
    }
    check()
  })
}

function runOneCycle(cycle, options) {
  return new Promise(resolvePromise => {
    const startedAtMs = Date.now()
    const child = spawn(process.execPath, [BENCHMARK_SCRIPT, '--lifecycle-worker', String(options.threads), String(options.inferencesPerWorker)], {
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    let timeoutFired = false
    let settled = false
    const timer = setTimeout(() => {
      timeoutFired = true
      try { child.kill('SIGTERM') } catch {}
    }, options.perWorkerTimeoutSeconds * 1000)
    const finish = async (exitCode, signal, error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      const exitedAtMs = Date.now()
      const telemetryLine = stdout.split(/\r?\n/).find(line => line.startsWith('H05_LIFECYCLE '))
      let telemetry = null
      let telemetryError = null
      if (telemetryLine) {
        try {
          telemetry = JSON.parse(telemetryLine.slice('H05_LIFECYCLE '.length))
        } catch (parseError) {
          telemetryError = parseError?.message || String(parseError)
        }
      }
      const childPid = child.pid || null
      const pidCheck = childPid ? await waitForPidExit(childPid) : { absent: false, elapsedMs: 0 }
      const returnedEventCounts = Array.isArray(telemetry?.returnedEventCounts) ? telemetry.returnedEventCounts : []
      const telemetryValid = Boolean(
        telemetry &&
        telemetry.pid === childPid &&
        Number.isInteger(telemetry.labelCount) &&
        telemetry.labelCount > 0 &&
        returnedEventCounts.length === options.inferencesPerWorker &&
        returnedEventCounts.every(count => count === telemetry.labelCount) &&
        telemetry.allInferencesReturnedCompleteClasses === true,
      )
      resolvePromise({
        cycle,
        pid: childPid,
        exitCode: exitCode === undefined ? null : exitCode,
        signal: signal || null,
        spawnErrorName: error?.name || null,
        timeoutFired,
        durationMs: exitedAtMs - startedAtMs,
        pidAbsentAfterExit: pidCheck.absent,
        pidReclaimedAfterMs: pidCheck.elapsedMs,
        telemetryValid,
        telemetryError,
        childRssBytesAtExit: Number.isFinite(telemetry?.rssBytesAtExit) ? telemetry.rssBytesAtExit : null,
        childPeakSampledRssBytes: Number.isFinite(telemetry?.peakSampledRssBytes) ? telemetry.peakSampledRssBytes : null,
        childProcessMaxRssBytes: Number.isFinite(telemetry?.processMaxRssBytes) ? telemetry.processMaxRssBytes : null,
        labelCount: Number.isFinite(telemetry?.labelCount) ? telemetry.labelCount : null,
        returnedEventCounts,
        taggerPrototypeMethods: Array.isArray(telemetry?.taggerPrototypeMethods) ? telemetry.taggerPrototypeMethods : [],
        explicitReleaseMethods: Array.isArray(telemetry?.explicitReleaseMethods) ? telemetry.explicitReleaseMethods : [],
        releaseMechanism: telemetry?.releaseMechanism || null,
        stderrTailOnFailure: exitCode === 0 && !timeoutFired && telemetryValid ? null : stderr.slice(-1000),
      })
    }
    child.once('error', error => { finish(null, null, error) })
    child.once('exit', (code, signal) => { finish(code, signal, null) })
    child.stdout.on('data', chunk => { stdout += chunk.toString() })
    child.stderr.on('data', chunk => { stderr += chunk.toString() })
  })
}

async function main(options) {
  const outputPath = resolve(options.output || join(RESULTS_DIR, 'worker-lifecycle.json'))
  mkdirSync(dirname(outputPath), { recursive: true })
  const parentRssBeforeBytes = process.memoryUsage().rss
  const cycles = []
  for (let cycle = 1; cycle <= options.cycles; cycle += 1) {
    const result = await runOneCycle(cycle, options)
    cycles.push({ ...result, parentRssBytesAfterCycle: process.memoryUsage().rss })
    process.stdout.write('lifecycle cycle ' + cycle + '/' + options.cycles + ' pid=' + result.pid + ' exit=' + result.exitCode + ' pidAbsent=' + result.pidAbsentAfterExit + ' telemetryValid=' + result.telemetryValid + '\n')
  }
  const parentRssAfterBytes = process.memoryUsage().rss
  const parentRssGrowthBytes = parentRssAfterBytes - parentRssBeforeBytes
  const maxParentGrowthBytes = options.maxParentGrowthMb * MIB
  const allExitZero = cycles.every(cycle => cycle.exitCode === 0 && !cycle.timeoutFired && !cycle.spawnErrorName)
  const allPidsAbsentAfterExit = cycles.every(cycle => cycle.pidAbsentAfterExit === true)
  const allTelemetryValid = cycles.every(cycle => cycle.telemetryValid === true)
  const parentGrowthWithinLimit = parentRssGrowthBytes <= maxParentGrowthBytes
  const verdict = allExitZero && allPidsAbsentAfterExit && allTelemetryValid && parentGrowthWithinLimit ? 'pass' : 'fail'
  const output = {
    schema: 'h05-r3.worker-lifecycle.v1',
    status: platform() !== 'win32' ? 'executed-on-non-windows-host' : (process.env.GITHUB_ACTIONS === 'true' ? 'executed-on-windows-github-hosted-runner' : 'executed-on-local-windows-workstation'),
    environment: {
      platform: platform(),
      osRelease: release(),
      arch: arch(),
      node: process.version,
      cpuModel: cpus()[0]?.model || null,
      logicalCpuCount: cpus().length,
    },
    settings: {
      cyclesRequested: options.cycles,
      inferencesPerWorker: options.inferencesPerWorker,
      threads: options.threads,
      perWorkerTimeoutSeconds: options.perWorkerTimeoutSeconds,
      maxParentGrowthBytes,
    },
    outputFile: basename(outputPath),
    cycles,
    summary: {
      cyclesCompleted: cycles.length,
      allExitZero,
      allPidsAbsentAfterExit,
      allTelemetryValid,
      parentRssBeforeBytes,
      parentRssAfterBytes,
      parentRssGrowthBytes,
      maxParentGrowthBytes,
      parentGrowthWithinLimit,
    },
    verdict,
    releaseNote: 'The tested AudioTagging wrapper exposes no explicit release/close method; each lifecycle worker relies on process exit for native resource reclamation, which this test checks by PID absence, exit code and parent RSS stability.',
  }
  writeFileSync(outputPath, JSON.stringify(output, null, 2) + '\n')
  console.log(JSON.stringify({ event: 'h05-r3-worker-lifecycle-complete', output: outputPath, verdict, summary: output.summary }, null, 2))
  return verdict === 'pass' ? 0 : 1
}

if (IS_DIRECT_ENTRY) {
  try {
    const options = parseLifecycleArgs(process.argv.slice(2))
    process.exitCode = await main(options)
  } catch (error) {
    console.error('h05-r3 worker lifecycle check failed: ' + (error?.stack || error))
    process.exitCode = 1
  }
}
