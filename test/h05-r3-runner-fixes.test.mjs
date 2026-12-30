import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  EXPECTED_LABELS_SHA256_PIN,
  GROUPS,
  InputValidationError,
  MIN_COMPUTE_SAMPLES,
  NativeOutputValidationError,
  assertComputeInput,
  buildDatasetCounts,
  buildLimits,
  classifyComputeInput,
  computeRtf,
  evaluate,
  maxRssToBytes,
  qualityOf,
  scoreGroups,
  validateNativeEvents,
} from '../scripts/h05-r3/run-benchmark.mjs'

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const readRepo = path => readFileSync(join(repoRoot, path), 'utf8')

test('RTF converts compute milliseconds to seconds before dividing by audio duration', () => {
  assert.equal(computeRtf(127.754, 10), 0.0127754)
  assert.equal(computeRtf(68105, 10), 6.8105)
  assert.equal(computeRtf(5000, 10), 0.5)
  assert.equal(computeRtf(127.754, 0), null)
})

test('maxRSS kilobytes are converted to bytes instead of being labelled as bytes raw', () => {
  assert.equal(maxRssToBytes(621572), 636489728)
  assert.equal(maxRssToBytes(0), 0)
  assert.equal(maxRssToBytes(-1), null)
})

test('preflight rejects empty, too-short, wrong-rate and non-finite inputs before native compute', () => {
  assert.equal(classifyComputeInput(new Float32Array(0), 16000).code, 'empty-samples')
  assert.equal(classifyComputeInput(new Float32Array([0.1]), 16000).code, 'input-too-short')
  assert.equal(classifyComputeInput(new Float32Array(MIN_COMPUTE_SAMPLES).fill(0.1), 8000).code, 'unsupported-sample-rate')
  const nanSamples = new Float32Array(MIN_COMPUTE_SAMPLES).fill(0.1)
  nanSamples[7] = NaN
  assert.equal(classifyComputeInput(nanSamples, 16000).code, 'non-finite-samples')
  const infSamples = new Float32Array(MIN_COMPUTE_SAMPLES).fill(0.1)
  infSamples[9] = Infinity
  assert.equal(classifyComputeInput(infSamples, 16000).code, 'non-finite-samples')
  assert.throws(() => assertComputeInput(nanSamples, 16000), error => (
    error instanceof InputValidationError && error.code === 'non-finite-samples'
  ))
  const valid = classifyComputeInput(new Float32Array(MIN_COMPUTE_SAMPLES).fill(0.1), 16000)
  assert.equal(valid.ok, true)
  assert.equal(valid.durationSeconds, 0.1)
})

test('quality gate explicitly marks non-finite and empty samples as not ok', () => {
  const nanSamples = new Float32Array(16000).fill(0.1)
  nanSamples[3] = NaN
  const nanQuality = qualityOf(nanSamples, 16000)
  assert.equal(nanQuality.ok, false)
  assert.ok(nanQuality.reasons.includes('non-finite-samples'))
  assert.equal(nanQuality.nonFiniteSampleCount, 1)
  const emptyQuality = qualityOf(new Float32Array(0), 16000)
  assert.equal(emptyQuality.ok, false)
  assert.ok(emptyQuality.reasons.includes('empty-samples'))
})

test('native output validation rejects empty or non-finite probabilities', () => {
  assert.deepEqual(validateNativeEvents([{ index: 1, name: 'Music', prob: 0.5 }]), [{ index: 1, name: 'Music', prob: 0.5 }])
  assert.throws(() => validateNativeEvents([]), NativeOutputValidationError)
  assert.throws(() => validateNativeEvents([{ index: 1, name: 'Music', prob: NaN }]), error => (
    error instanceof NativeOutputValidationError && error.code === 'non-finite-probability'
  ))
  assert.throws(() => validateNativeEvents([{ index: 1, name: 'Music', prob: Infinity }]), NativeOutputValidationError)
  assert.throws(() => validateNativeEvents([{ index: 1, name: 'Music', prob: 1.5 }]), NativeOutputValidationError)
  assert.throws(() => validateNativeEvents([{ index: 1, prob: 0.5 }]), NativeOutputValidationError)
})

test('top-K truncation records absent label groups as null unknown scores, never zero', () => {
  const truncated = scoreGroups([
    { index: 0, name: 'Static', prob: 0.8 },
    { index: 1, name: 'White noise', prob: 0.6 },
  ], 527)
  for (const group of GROUPS) assert.equal(truncated.scores[group], null)
  assert.deepEqual([...truncated.unknownScoreGroups].sort(), [...GROUPS].sort())
  assert.equal(truncated.returnedEventCount, 2)
  assert.equal(truncated.topKTruncated, true)
  assert.ok(truncated.unreturnedLabels.music.includes('Music'))
  assert.equal(truncated.scoreStatus.music, 'not-returned-in-top-k')

  const observed = scoreGroups([
    { index: 0, name: 'Music', prob: 0.7 },
    { index: 1, name: 'Speech', prob: 0.2 },
  ], 527)
  assert.equal(observed.scores.music, 0.7)
  assert.equal(observed.scores.speech, 0.2)
  assert.equal(observed.scores.wind, null)
  assert.ok(!observed.unknownScoreGroups.includes('music'))
  assert.equal(observed.topKTruncated, true)
})

test('evaluation does not coerce null scores to zero or claim absence of music', () => {
  const nullScores = Object.fromEntries(GROUPS.map(group => [group, null]))
  const row = {
    id: 'weak-music-unknown-score',
    split: 'test',
    scenario: 'weak-background-music',
    expectedLabels: ['music'],
    musicToBackgroundDb: -12,
    quality: { ok: true, reasons: [] },
    scores: nullScores,
  }
  const thresholds = Object.fromEntries(GROUPS.map(group => [group, { threshold: null }]))
  thresholds.wind = { threshold: 0 }
  thresholds.music = { threshold: 0.5 }
  const result = evaluate([row], thresholds)
  assert.equal(result.perGroup.wind.fp, 0)
  assert.equal(result.perGroup.wind.tp, 0)
  assert.equal(result.perGroup.wind.unknownScoreRows, 1)
  assert.equal(result.perGroup.music.tp, 0)
  assert.equal(result.perGroup.music.fn, 1)
  assert.equal(result.perGroup.music.unknownScoreRows, 1)
  assert.equal(result.perGroup.music.prAuc, null)
  const weak = result.weakBackgroundMusic['-12']
  assert.equal(weak.detected, 0)
  assert.equal(weak.missed, 1)
  assert.equal(weak.notDetected, 1)
  assert.equal(weak.unknownScore, 1)
  assert.equal(weak.belowThreshold, 0)
  assert.equal(weak.unknownScoreTreatedAsAbsence, false)
  assert.equal(result.unknown.noMusicConclusionEmitted, true)
})

test('limits use computed dataset counts and never print undefined', () => {
  const zeroDataset = { rows: [] }
  const zeroCounts = buildDatasetCounts(zeroDataset)
  assert.equal(zeroCounts.naturalFieldRecordings, 0)
  assert.equal(zeroCounts.ownerSuppliedAudioRows, 0)
  const zeroText = buildLimits(zeroCounts).join('\n')
  assert.ok(!zeroText.includes('undefined'))
  assert.ok(zeroText.includes('No natural field recordings are included'))
  assert.ok(zeroText.includes('No owner-supplied local audio rows are included'))
  assert.ok(zeroText.includes('top-K truncated'))
  assert.ok(zeroText.includes('never evidence that music is absent'))

  const counts = buildDatasetCounts({
    rows: [
      { split: 'test', expectedLabels: ['wind'], durationSeconds: 10 },
      { split: 'test', expectedLabels: ['music'], isFieldRecording: true, ownerSupplied: true, syntheticOriginal: false },
    ],
  })
  assert.equal(counts.naturalFieldRecordings, 1)
  assert.equal(counts.ownerSuppliedAudioRows, 1)
  assert.equal(counts.durationMetadataMissing, 1)
  const text = buildLimits(counts).join('\n')
  assert.ok(!text.includes('undefined'))
  assert.ok(text.includes('Includes 1 owner-declared natural field recording rows'))
  assert.ok(text.includes('Includes 1 owner-supplied local audio rows'))
})

test('isolated runner fixes pin labels SHA and remove --no-save root-lock failure', () => {
  assert.equal(EXPECTED_LABELS_SHA256_PIN, 'cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429')
  const download = readRepo('scripts/h05-r3/download-assets.mjs')
  assert.match(download, /LABELS_SHA256\s*=\s*'cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429'/)
  assert.match(download, /ensureAsset\('class_labels_indices\.csv',[^\n]+LABELS_SHA256\)/)
  const runLocal = readRepo('scripts/h05-r3/run-local.ps1')
  assert.ok(!runLocal.includes('--no-save'))
  assert.match(runLocal, /package-lock\.json/)
  assert.match(runLocal, /'sherpa-onnx-node'\s*=\s*'1\.13\.8'/)
  const ci = readRepo('.github/workflows/ci.yml')
  assert.ok(!ci.includes('--no-save'))
  const speech = readRepo('scripts/h05-r3/generate-speech.ps1')
  assert.match(speech, /durationSeconds\s*=\s*Get-PcmWavDurationSeconds/)
})
