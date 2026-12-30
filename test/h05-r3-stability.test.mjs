import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import {
  GROUPS,
  NativeOutputValidationError,
  buildLabelIndex,
  scoreGroups,
  validateCompleteEvents,
} from '../scripts/h05-r3/run-benchmark.mjs'
import {
  STABILITY_DEFAULTS,
  analyzeStability,
  linearSlope,
  parseStabilityArgs,
  stabilityExitCode,
} from '../scripts/h05-r3/run-stability.mjs'
import {
  LIFECYCLE_DEFAULTS,
  isPidAlive,
  parseLifecycleArgs,
} from '../scripts/h05-r3/run-worker-lifecycle.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const readRepo = path => readFileSync(join(repoRoot, path), 'utf8')
const MIB = 1024 * 1024
const integrationReady = process.platform === 'win32' && Boolean(
  process.env.H05_R3_RUNTIME_DIR &&
  process.env.H05_R3_AUDIO_DIR &&
  process.env.H05_R3_RESULTS_DIR &&
  existsSync(join(process.env.H05_R3_AUDIO_DIR, 'dataset.json')),
)

function sampleLabelIndex() {
  return buildLabelIndex([
    { index: 0, mid: '/m/speech', name: 'Speech' },
    { index: 1, mid: '/m/music', name: 'Music' },
    { index: 2, mid: '/m/static', name: 'Static' },
  ])
}

test('label index validation enforces unique complete contiguous indexes and names', () => {
  const labels = buildLabelIndex(Array.from({ length: 527 }, (_, index) => ({
    index,
    mid: '/m/synthetic' + index,
    name: index === 0 ? 'Speech' : (index === 137 ? 'Music' : 'Synthetic label ' + index),
  })))
  assert.equal(labels.labelCount, 527)
  assert.equal(new Set(labels.namesByIndex).size, 527)
  assert.deepEqual(labels.namesByIndex.map((_, index) => index), Array.from({ length: 527 }, (_, index) => index))
  assert.equal(labels.namesByIndex[0], 'Speech')
  assert.equal(labels.namesByIndex[137], 'Music')
  assert.throws(() => buildLabelIndex([
    { index: 0, mid: '/m/a', name: 'A' },
    { index: 0, mid: '/m/b', name: 'B' },
  ]), /duplicate label index/)
  assert.throws(() => buildLabelIndex([
    { index: 0, mid: '/m/a', name: 'A' },
    { index: 2, mid: '/m/c', name: 'C' },
  ]), /out of range/)
  assert.throws(() => buildLabelIndex([
    { index: 0, mid: '/m/a', name: 'A' },
    { index: 1, mid: '/m/b', name: 'A' },
  ]), /duplicate label display name/)
})

test('complete class validation requires all indexes exactly once with matching label names', () => {
  const labels = sampleLabelIndex()
  const complete = [
    { index: 2, name: 'Static', prob: 0.1 },
    { index: 0, name: 'Speech', prob: 0.6 },
    { index: 1, name: 'Music', prob: 0.3 },
  ]
  const validated = validateCompleteEvents(complete, labels)
  assert.deepEqual(validated.map(event => event.index), [0, 1, 2])
  assert.deepEqual(validated.map(event => event.name), ['Speech', 'Music', 'Static'])

  const missing = complete.slice(0, 2)
  assert.throws(() => validateCompleteEvents(missing, labels), error => (
    error instanceof NativeOutputValidationError && error.code === 'incomplete-events'
  ))
  const duplicateIndex = [
    { index: 0, name: 'Speech', prob: 0.6 },
    { index: 0, name: 'Music', prob: 0.3 },
    { index: 2, name: 'Static', prob: 0.1 },
  ]
  assert.throws(() => validateCompleteEvents(duplicateIndex, labels), error => (
    error instanceof NativeOutputValidationError && error.code === 'duplicate-event-index'
  ))
  const outOfRange = [
    { index: 0, name: 'Speech', prob: 0.6 },
    { index: 1, name: 'Music', prob: 0.3 },
    { index: 3, name: 'Static', prob: 0.1 },
  ]
  assert.throws(() => validateCompleteEvents(outOfRange, labels), error => (
    error instanceof NativeOutputValidationError && error.code === 'class-index-out-of-range'
  ))
  const mismatchedName = [
    { index: 0, name: 'Speech', prob: 0.6 },
    { index: 1, name: 'Static', prob: 0.3 },
    { index: 2, name: 'Music', prob: 0.1 },
  ]
  assert.throws(() => validateCompleteEvents(mismatchedName, labels), error => (
    error instanceof NativeOutputValidationError && error.code === 'label-name-index-mismatch'
  ))
  const nonFinite = [
    { index: 0, name: 'Speech', prob: 0.6 },
    { index: 1, name: 'Music', prob: NaN },
    { index: 2, name: 'Static', prob: 0.1 },
  ]
  assert.throws(() => validateCompleteEvents(nonFinite, labels), error => (
    error instanceof NativeOutputValidationError && error.code === 'non-finite-probability'
  ))
  const nullProbability = [
    { index: 0, name: 'Speech', prob: 0.6 },
    { index: 1, name: 'Music', prob: null },
    { index: 2, name: 'Static', prob: 0.1 },
  ]
  assert.throws(() => validateCompleteEvents(nullProbability, labels), error => (
    error instanceof NativeOutputValidationError && error.code === 'invalid-probability-type'
  ))
})

test('missing or abnormal scores stay unknown and are never coerced to numeric scores', () => {
  const invalid = scoreGroups([
    { index: 0, name: 'Music', prob: NaN },
    { index: 1, name: 'Static', prob: 0.8 },
  ], 527)
  assert.equal(invalid.scores.music, null)
  assert.equal(invalid.scoreStatus.music, 'invalid-score-in-output')
  assert.ok(invalid.unknownScoreGroups.includes('music'))
  assert.equal(invalid.completeClassScores, false)

  const outOfRange = scoreGroups([
    { index: 0, name: 'Speech', prob: 1.5 },
    { index: 1, name: 'Music', prob: 0.2 },
  ], 527)
  assert.equal(outOfRange.scores.speech, null)
  assert.ok(outOfRange.unknownScoreGroups.includes('speech'))
  assert.equal(outOfRange.scores.music, 0.2)
  assert.equal(outOfRange.completeClassScores, false)

  const nullProbability = scoreGroups([
    { index: 0, name: 'Music', prob: null },
  ], 527)
  assert.equal(nullProbability.scores.music, null)
  assert.ok(nullProbability.unknownScoreGroups.includes('music'))

  const missing = scoreGroups([
    { index: 0, name: 'Music', prob: 0.2 },
  ], 527)
  for (const group of GROUPS) {
    if (group === 'music') continue
    assert.equal(missing.scores[group], null)
  }
  assert.ok(!missing.unknownScoreGroups.includes('music'))
  assert.equal(missing.completeClassScores, false)
})

test('stability CLI defaults support >=2000 inferences or a 2-hour bound and reject unsafe configs', () => {
  assert.deepEqual(parseStabilityArgs([]), STABILITY_DEFAULTS)
  assert.ok(STABILITY_DEFAULTS.iterations >= 2000)
  assert.ok(STABILITY_DEFAULTS.maxHours >= 2)
  const custom = parseStabilityArgs([
    '--iterations=3000', '--max-hours', '0', '--interval-ms', '50', '--threads', '2',
    '--max-rss-mb', '2048', '--output', 'out.json',
  ])
  assert.equal(custom.iterations, 3000)
  assert.equal(custom.maxHours, 0)
  assert.equal(custom.intervalMs, 50)
  assert.equal(custom.threads, 2)
  assert.equal(custom.maxRssMb, 2048)
  assert.equal(custom.output, 'out.json')
  assert.equal(parseStabilityArgs(['--iterations', '0', '--max-hours', '2']).iterations, 0)
  assert.throws(() => parseStabilityArgs(['--iterations', '0', '--max-hours', '0']), /at least one/)
  assert.throws(() => parseStabilityArgs(['--iterations', '-1']), /iterations/)
  assert.throws(() => parseStabilityArgs(['--threads', '0']), /threads/)
  assert.throws(() => parseStabilityArgs(['--interval-ms', '1.5']), /integer/)
  assert.throws(() => parseStabilityArgs(['--unknown-option', '1']), /unknown/)
})

test('stability slope and plateau analysis distinguish growth, flattening and short windows', () => {
  assert.equal(linearSlope([5]), null)
  const flat = Array.from({ length: 100 }, (_, index) => ({
    iteration: index + 1, atMs: index * 1000, rssBytes: 500 * MIB, valid: true,
  }))
  const flatAnalysis = analyzeStability(flat)
  assert.equal(flatAnalysis.fullSlopeBytesPerCall, 0)
  assert.equal(flatAnalysis.fullNetGrowthBytes, 0)
  assert.equal(flatAnalysis.plateauDetected, true)
  assert.equal(flatAnalysis.tailWindow.reliable, true)
  assert.equal(flatAnalysis.tailWindow.count, 25)

  const growing = Array.from({ length: 100 }, (_, index) => ({
    iteration: index + 1, atMs: index * 1000, rssBytes: 400 * MIB + index * MIB, valid: true,
  }))
  const growingAnalysis = analyzeStability(growing)
  assert.ok(Math.abs(growingAnalysis.fullSlopeBytesPerCall - MIB) < 1)
  assert.equal(growingAnalysis.fullNetGrowthBytes, 99 * MIB)
  assert.equal(growingAnalysis.plateauDetected, false)
  assert.equal(growingAnalysis.growthCounts.increasing, 99)

  const flattening = Array.from({ length: 100 }, (_, index) => ({
    iteration: index + 1, atMs: index * 1000, rssBytes: 400 * MIB + Math.min(index, 59) * MIB, valid: true,
  }))
  const flatteningAnalysis = analyzeStability(flattening)
  assert.ok(flatteningAnalysis.fullSlopeBytesPerCall > 0)
  assert.equal(flatteningAnalysis.tailWindow.netGrowthBytes, 0)
  assert.equal(flatteningAnalysis.tailWindow.slopeBytesPerCall, 0)
  assert.equal(flatteningAnalysis.plateauDetected, true)

  const short = Array.from({ length: 10 }, (_, index) => ({
    iteration: index + 1, atMs: index * 1000, rssBytes: 500 * MIB, valid: true,
  }))
  assert.equal(analyzeStability(short).plateauDetected, false)
  assert.equal(analyzeStability(short).tailWindow.reliable, false)
  assert.equal(analyzeStability([]).sampleCount, 0)
  assert.equal(analyzeStability(undefined).plateauDetected, false)
})

test('stability exit codes distinguish normal completion from safety stops and invalid scores', () => {
  assert.equal(stabilityExitCode({ stopReason: 'iterations', completedIterations: 2000, invalidScoreIterations: 0 }), 0)
  assert.equal(stabilityExitCode({ stopReason: 'max-hours', completedIterations: 1, invalidScoreIterations: 0 }), 0)
  assert.equal(stabilityExitCode({ stopReason: 'iterations', completedIterations: 10, invalidScoreIterations: 1 }), 2)
  assert.equal(stabilityExitCode({ stopReason: 'max-rss-exceeded', completedIterations: 10, invalidScoreIterations: 0 }), 2)
  assert.equal(stabilityExitCode({ stopReason: 'signal-SIGINT', completedIterations: 10, invalidScoreIterations: 0 }), 2)
  assert.equal(stabilityExitCode(null), 1)
})

test('lifecycle CLI defaults and PID helper are bounded and fail closed', () => {
  assert.deepEqual(parseLifecycleArgs([]), LIFECYCLE_DEFAULTS)
  assert.ok(LIFECYCLE_DEFAULTS.cycles >= 2)
  const custom = parseLifecycleArgs(['--cycles', '3', '--inferences-per-worker', '2', '--threads', '4', '--max-parent-growth-mb', '32'])
  assert.equal(custom.cycles, 3)
  assert.equal(custom.inferencesPerWorker, 2)
  assert.equal(custom.threads, 4)
  assert.equal(custom.maxParentGrowthMb, 32)
  assert.throws(() => parseLifecycleArgs(['--cycles', '0']), /cycles/)
  assert.throws(() => parseLifecycleArgs(['--cycles', '1.5']), /integer/)
  assert.throws(() => parseLifecycleArgs(['--nope', '1']), /unknown/)
  assert.equal(isPidAlive(0), false)
  assert.equal(isPidAlive(process.pid), true)
})

test('the runner requests the full label count and the fixed CI no longer uses runner context at job env level', () => {
  const bench = readRepo('scripts/h05-r3/run-benchmark.mjs')
  assert.match(bench, /tagger\.compute\(stream, labelIndex\.labelCount\)/)
  assert.ok(!bench.includes('tagger.compute(stream, -1)'))
  assert.match(bench, /validateCompleteEvents\(events, labelIndex\)/)
  const ci = readRepo('.github/workflows/ci.yml')
  assert.ok(!/H05_R3_WORK_DIR:\s*\$\{\{\s*runner\.temp/.test(ci))
  assert.match(ci, /H05_R3_WORK_DIR:\s*\$\{\{\s*github\.workspace \}\}/)
  const indexScript = readRepo('scripts/h05-r3/run-stability.mjs')
  assert.match(indexScript, /iterations:\s*2000/)
  assert.match(indexScript, /maxHours:\s*2/)
  assert.ok(readRepo('scripts/h05-r3/run-stability.ps1').includes('Windows PowerShell 5.1'))
  assert.ok(readRepo('scripts/h05-r3/run-worker-lifecycle.mjs').includes('pidAbsentAfterExit'))
})

test('real-model stability smoke records per-call RSS and slope when a prepared workdir is supplied', {
  skip: integrationReady ? false : 'requires prepared Windows H05-R3 workdir (H05_R3_RUNTIME_DIR/AUDIO_DIR/RESULTS_DIR)',
  timeout: 90000,
}, () => {
  const output = join(tmpdir(), 'h05-r3-stability-smoke-' + process.pid + '.json')
  const partials = output.replace(/\.json$/i, '') + '.samples.jsonl'
  try {
    const run = spawnSync(process.execPath, [
      'scripts/h05-r3/run-stability.mjs', '--iterations', '5', '--max-hours', '0',
      '--interval-ms', '0', '--output', output,
    ], { cwd: repoRoot, encoding: 'utf8', timeout: 90000 })
    assert.equal(run.status, 0, run.stderr + run.stdout)
    const result = JSON.parse(readFileSync(output, 'utf8'))
    assert.equal(result.stopReason, 'iterations')
    assert.equal(result.completedIterations, 5)
    assert.equal(result.invalidScoreIterations, 0)
    assert.equal(result.modelLabelCount, 527)
    assert.equal(result.samples.length, 5)
    assert.equal(result.analysis.sampleCount, 5)
    assert.ok(result.analysis.fullSlopeBytesPerCall !== null)
    assert.ok(result.samples.every(sample => Number.isFinite(sample.rssBytes) && sample.rssBytes > 0))
    assert.ok(result.samples.every(sample => sample.returnedEventCount === 527 && sample.valid === true))
  } finally {
    rmSync(output, { force: true })
    rmSync(partials, { force: true })
  }
})

test('real-model workers exit repeatedly and release their PID and parent memory when a prepared workdir is supplied', {
  skip: integrationReady ? false : 'requires prepared Windows H05-R3 workdir (H05_R3_RUNTIME_DIR/AUDIO_DIR/RESULTS_DIR)',
  timeout: 120000,
}, () => {
  const output = join(tmpdir(), 'h05-r3-lifecycle-smoke-' + process.pid + '.json')
  try {
    const run = spawnSync(process.execPath, [
      'scripts/h05-r3/run-worker-lifecycle.mjs', '--cycles', '2', '--inferences-per-worker', '1',
      '--per-worker-timeout-seconds', '60', '--output', output,
    ], { cwd: repoRoot, encoding: 'utf8', timeout: 120000 })
    assert.equal(run.status, 0, run.stderr + run.stdout)
    const result = JSON.parse(readFileSync(output, 'utf8'))
    assert.equal(result.verdict, 'pass')
    assert.equal(result.cycles.length, 2)
    assert.equal(result.summary.allExitZero, true)
    assert.equal(result.summary.allPidsAbsentAfterExit, true)
    assert.equal(result.summary.allTelemetryValid, true)
    assert.equal(result.summary.parentGrowthWithinLimit, true)
  } finally {
    rmSync(output, { force: true })
  }
})
