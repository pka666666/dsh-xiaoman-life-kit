import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir, cpus, totalmem, platform, release, arch } from 'node:os'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SCRIPT = fileURLToPath(import.meta.url)
const WORK_DIR = process.env.H05_R3_WORK_DIR || join(tmpdir(), 'xiaoman-h05-r3')
const MODEL_DIR = join(WORK_DIR, 'model')
const AUDIO_DIR = process.env.H05_R3_AUDIO_DIR || join(WORK_DIR, 'audio')
const RESULTS_DIR = process.env.H05_R3_RESULTS_DIR || join(WORK_DIR, 'results')
const RUNTIME_DIR = process.env.H05_R3_RUNTIME_DIR
const SAMPLE_RATE = 16000
const MODEL_PATH = join(MODEL_DIR, 'model.int8.onnx')
const LABELS_PATH = join(MODEL_DIR, 'class_labels_indices.csv')
const EXPECTED_MODEL_REPOSITORY = 'k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15'
const EXPECTED_MODEL_REVISION = 'c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95'
const EXPECTED_MODEL_SHA256 = '69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c'
const EXPECTED_LABELS_SHA256 = 'cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429'
export const EXPECTED_LABELS_SHA256_PIN = EXPECTED_LABELS_SHA256
const EXPECTED_RUNTIME_INTEGRITY = 'sha512-MsDMBdhLFTZ1GwvcGSSQhnS7g/EA8OMH6IYysCVUOM7j8Icty9KRc0E6YT1A5fWBsZwRfKOeh88QC95aRvS8ag=='
const EXPECTED_WINDOWS_NATIVE_INTEGRITY = 'sha512-oZF1c9VPOKtMwn83Bboc5XSWL+76BRoyB3eUuVnCknBKxwSULZU2Foia9VHWzU+n4I12rPsP6z6H9Rp1hD9o8g=='
const EXPLORATORY_CALIBRATION_PRECISION_FLOOR = 0.90
const DATASET_PATH = join(AUDIO_DIR, 'dataset.json')
export const MIN_COMPUTE_DURATION_SECONDS = 0.1
export const MIN_COMPUTE_SAMPLES = Math.round(SAMPLE_RATE * MIN_COMPUTE_DURATION_SECONDS)
const IS_DIRECT_ENTRY = Boolean(process.argv[1]) && (platform() === 'win32'
  ? resolve(process.argv[1]).toLowerCase() === SCRIPT.toLowerCase()
  : resolve(process.argv[1]) === SCRIPT)

export const GROUP_LABELS = {
  wind: ['Wind', 'Wind noise (microphone)', 'Rustling leaves'],
  rain: ['Rain', 'Raindrop', 'Rain on surface'],
  water: ['Water', 'Stream', 'Waterfall', 'Ocean', 'Waves, surf', 'Gurgling', 'Trickle, dribble', 'Liquid'],
  speech: ['Speech', 'Conversation', 'Narration, monologue', 'Male speech, man speaking', 'Female speech, woman speaking', 'Child speech, kid speaking'],
  music: ['Music', 'Background music', 'Song', 'Soundtrack music', 'Musical instrument', 'Piano', 'Guitar', 'Pop music', 'Rock music', 'Classical music'],
  other: ['Typing', 'Footsteps', 'Walk, footsteps', 'Door', 'Knock', 'Engine', 'Mechanical fan', 'Clapping', 'Applause'],
}
export const GROUPS = Object.keys(GROUP_LABELS)

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
}

function digest(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

export class InputValidationError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'InputValidationError'
    this.code = code
  }
}

export class NativeOutputValidationError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'NativeOutputValidationError'
    this.code = code
  }
}

export function classifyComputeInput(samples, sampleRate) {
  if (!samples || typeof samples.length !== 'number' || !Number.isInteger(samples.length) || samples.length < 0) {
    return { ok: false, code: 'invalid-samples-container' }
  }
  if (samples.length === 0) return { ok: false, code: 'empty-samples' }
  if (!Number.isFinite(sampleRate) || sampleRate !== SAMPLE_RATE) {
    return { ok: false, code: 'unsupported-sample-rate' }
  }
  if (samples.length < MIN_COMPUTE_SAMPLES) {
    return { ok: false, code: 'input-too-short', sampleCount: samples.length, minimumSamples: MIN_COMPUTE_SAMPLES, minimumDurationSeconds: MIN_COMPUTE_DURATION_SECONDS }
  }
  let nonFiniteSampleCount = 0
  for (let index = 0; index < samples.length; index += 1) {
    if (!Number.isFinite(samples[index])) nonFiniteSampleCount += 1
  }
  if (nonFiniteSampleCount > 0) return { ok: false, code: 'non-finite-samples', nonFiniteSampleCount }
  return {
    ok: true,
    sampleCount: samples.length,
    sampleRate,
    durationSeconds: samples.length / sampleRate,
    minimumDurationSeconds: MIN_COMPUTE_DURATION_SECONDS,
  }
}

export function assertComputeInput(samples, sampleRate) {
  const result = classifyComputeInput(samples, sampleRate)
  if (!result.ok) {
    throw new InputValidationError(result.code, 'compute input rejected before native call: ' + result.code)
  }
  return result
}

export function validateNativeEvents(events) {
  if (!Array.isArray(events) || events.length === 0) {
    throw new NativeOutputValidationError('empty-events', 'native compute returned no events')
  }
  const names = new Set()
  const normalized = []
  for (const event of events) {
    if (!event || typeof event.name !== 'string' || !event.name) {
      throw new NativeOutputValidationError('invalid-event-name', 'native compute returned an event without a label name')
    }
    if (names.has(event.name)) {
      throw new NativeOutputValidationError('duplicate-event-name', 'native compute returned a duplicate label name')
    }
    names.add(event.name)
    if (typeof event.prob !== 'number') {
      throw new NativeOutputValidationError('invalid-probability-type', 'native compute returned a non-numeric probability')
    }
    const prob = event.prob
    if (!Number.isFinite(prob)) {
      throw new NativeOutputValidationError('non-finite-probability', 'native compute returned a non-finite probability')
    }
    if (prob < -1e-6 || prob > 1.000001) {
      throw new NativeOutputValidationError('probability-out-of-range', 'native compute returned a probability outside [0, 1]')
    }
    const index = Number(event.index)
    if (!Number.isInteger(index) || index < 0) {
      throw new NativeOutputValidationError('invalid-event-index', 'native compute returned an invalid class index')
    }
    normalized.push({ index, name: event.name, prob })
  }
  return normalized
}

export function validateCompleteEvents(events, labelIndex) {
  if (!labelIndex || !Number.isInteger(labelIndex.labelCount) || !Array.isArray(labelIndex.namesByIndex)) {
    throw new NativeOutputValidationError('invalid-label-index', 'complete event validation requires a validated label index')
  }
  const normalized = validateNativeEvents(events)
  if (normalized.length !== labelIndex.labelCount) {
    throw new NativeOutputValidationError(
      'incomplete-events',
      'native compute returned ' + normalized.length + ' of ' + labelIndex.labelCount + ' expected class scores',
    )
  }
  const seenIndexes = new Set()
  const byIndex = new Array(labelIndex.labelCount)
  for (const event of normalized) {
    if (event.index >= labelIndex.labelCount) {
      throw new NativeOutputValidationError('class-index-out-of-range', 'native compute returned class index ' + event.index + ' outside 0..' + (labelIndex.labelCount - 1))
    }
    if (seenIndexes.has(event.index)) {
      throw new NativeOutputValidationError('duplicate-event-index', 'native compute returned duplicate class index ' + event.index)
    }
    seenIndexes.add(event.index)
    const expectedName = labelIndex.namesByIndex[event.index]
    if (event.name !== expectedName) {
      throw new NativeOutputValidationError('label-name-index-mismatch', 'native compute returned label ' + event.name + ' for class index ' + event.index + '; expected ' + expectedName)
    }
    byIndex[event.index] = event
  }
  for (let index = 0; index < labelIndex.labelCount; index += 1) {
    if (!byIndex[index]) {
      throw new NativeOutputValidationError('missing-class-index', 'native compute did not return class index ' + index)
    }
  }
  return byIndex
}

export function computeRtf(computeMs, durationSeconds) {
  if (!Number.isFinite(computeMs) || !Number.isFinite(durationSeconds) || durationSeconds <= 0) return null
  return Number((computeMs / 1000 / durationSeconds).toFixed(7))
}

export function maxRssToBytes(maxRssRaw) {
  if (!Number.isFinite(maxRssRaw) || maxRssRaw < 0) return null
  return maxRssRaw * 1024
}

function replaceInsensitive(source, search, replacement) {
  const lowerSource = source.toLowerCase()
  const lowerSearch = search.toLowerCase()
  let cursor = 0
  let index = lowerSource.indexOf(lowerSearch, cursor)
  let result = ''
  while (index >= 0) {
    result += source.slice(cursor, index) + replacement
    cursor = index + search.length
    index = lowerSource.indexOf(lowerSearch, cursor)
  }
  return result + source.slice(cursor)
}

export function redactLocalPaths(value) {
  let output = String(value || '')
  const roots = [WORK_DIR, MODEL_DIR, AUDIO_DIR, RESULTS_DIR, RUNTIME_DIR].filter(Boolean).sort((a, b) => b.length - a.length)
  for (const root of roots) {
    output = replaceInsensitive(output, root, '<H05_R3_LOCAL_PATH>')
    const slashRoot = root.split('\\').join('/')
    if (slashRoot !== root) output = replaceInsensitive(output, slashRoot, '<H05_R3_LOCAL_PATH>')
  }
  return output
}

function directoryBytes(path) {
  if (!existsSync(path)) return 0
  let total = 0
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = join(path, entry.name)
    total += entry.isDirectory() ? directoryBytes(child) : statSync(child).size
  }
  return total
}

export function assertWindowsX64() {
  if (platform() !== 'win32' || arch() !== 'x64') {
    throw new Error('H05-R3 model benchmark requires Windows x64; observed ' + platform() + '/' + arch())
  }
}

export function verifyAssets() {
  const manifest = readJson(join(RESULTS_DIR, 'assets-manifest.json'))
  if (manifest.repository !== EXPECTED_MODEL_REPOSITORY || manifest.revision !== EXPECTED_MODEL_REVISION) {
    throw new Error('model repository/revision does not match the approved pin')
  }
  if (manifest.assets.model.sha256 !== EXPECTED_MODEL_SHA256) {
    throw new Error('assets manifest model SHA-256 does not match the approved pin')
  }
  if (manifest.assets.labels?.sha256 !== EXPECTED_LABELS_SHA256 || manifest.assets.labels?.expectedSha256 !== EXPECTED_LABELS_SHA256) {
    throw new Error('assets manifest labels SHA-256 does not match the approved measured pin')
  }
  const actualModelSha256 = digest(MODEL_PATH)
  const actualLabelsSha256 = digest(LABELS_PATH)
  if (actualModelSha256 !== EXPECTED_MODEL_SHA256) {
    throw new Error('model SHA-256 changed after download: ' + actualModelSha256)
  }
  if (actualLabelsSha256 !== EXPECTED_LABELS_SHA256) {
    throw new Error('labels SHA-256 changed after download: ' + actualLabelsSha256)
  }
  return manifest
}

function parseCsvRow(line) {
  const fields = []
  let field = ''
  let quoted = false
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]
    if (character === '"' && quoted && line[index + 1] === '"') {
      field += '"'
      index += 1
    } else if (character === '"') {
      quoted = !quoted
    } else if (character === ',' && !quoted) {
      fields.push(field)
      field = ''
    } else {
      field += character
    }
  }
  fields.push(field)
  return fields
}

function parseLabelRows(text) {
  const lines = String(text).replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  if (!lines.length || lines[0].trim() !== 'index,mid,display_name') {
    throw new Error('unexpected AudioSet label file header')
  }
  return lines.slice(1).map((line, position) => {
    const fields = parseCsvRow(line)
    if (fields.length !== 3) throw new Error('invalid label row ' + (position + 2) + ': expected 3 fields')
    const rawIndex = fields[0].trim()
    if (!/^(0|[1-9][0-9]*)$/.test(rawIndex)) throw new Error('invalid label index in row ' + (position + 2))
    const mid = fields[1].trim()
    const name = fields[2].trim()
    if (!mid || !name) throw new Error('empty label mid/name in row ' + (position + 2))
    return { index: Number(rawIndex), mid, name }
  })
}

export function buildLabelIndex(rows) {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error('label index is empty')
  const byIndex = new Array(rows.length)
  const names = new Set()
  const mids = new Set()
  for (const row of rows) {
    if (!row || !Number.isInteger(row.index) || row.index < 0 || row.index >= rows.length) {
      throw new Error('label index out of range or not an integer: ' + row?.index)
    }
    if (byIndex[row.index]) throw new Error('duplicate label index: ' + row.index)
    if (typeof row.name !== 'string' || !row.name) throw new Error('empty label name for index ' + row.index)
    if (typeof row.mid !== 'string' || !row.mid) throw new Error('empty label mid for index ' + row.index)
    if (names.has(row.name)) throw new Error('duplicate label display name: ' + row.name)
    if (mids.has(row.mid)) throw new Error('duplicate label mid: ' + row.mid)
    names.add(row.name)
    mids.add(row.mid)
    byIndex[row.index] = { index: row.index, mid: row.mid, name: row.name }
  }
  for (let index = 0; index < rows.length; index += 1) {
    if (!byIndex[index]) throw new Error('missing label index: ' + index)
  }
  return {
    labelCount: rows.length,
    byIndex,
    namesByIndex: byIndex.map(row => row.name),
    indexByName: new Map(byIndex.map(row => [row.name, row.index])),
  }
}

export function loadLabelIndex() {
  return buildLabelIndex(parseLabelRows(readFileSync(LABELS_PATH, 'utf8')))
}

function validateLabelCoverage(labelIndex = loadLabelIndex()) {
  const available = new Set(labelIndex.namesByIndex)
  const groups = Object.fromEntries(GROUPS.map(group => {
    const matched = GROUP_LABELS[group].filter(label => available.has(label))
    const missing = GROUP_LABELS[group].filter(label => !available.has(label))
    return [group, { matched, missing }]
  }))
  const emptyGroups = Object.entries(groups).filter(([, value]) => value.matched.length === 0).map(([group]) => group)
  if (emptyGroups.length) throw new Error('no model labels matched required groups: ' + emptyGroups.join(', '))
  return { labelCount: labelIndex.labelCount, groups }
}

export function requireRuntime() {
  if (!RUNTIME_DIR) throw new Error('H05_R3_RUNTIME_DIR is required')
  const runtimePackagePath = join(RUNTIME_DIR, 'node_modules', 'sherpa-onnx-node', 'package.json')
  const runtimePackage = readJson(runtimePackagePath)
  if (runtimePackage.name !== 'sherpa-onnx-node' || runtimePackage.version !== '1.13.8') {
    throw new Error('unexpected sherpa-onnx-node package: ' + runtimePackage.name + '@' + runtimePackage.version)
  }
  const nativePackagePath = join(RUNTIME_DIR, 'node_modules', 'sherpa-onnx-win-x64', 'package.json')
  const nativePackage = readJson(nativePackagePath)
  if (nativePackage.name !== 'sherpa-onnx-win-x64' || nativePackage.version !== '1.13.8') {
    throw new Error('unexpected sherpa-onnx-win-x64 package: ' + nativePackage.name + '@' + nativePackage.version)
  }
  const runtimeLockPath = join(RUNTIME_DIR, 'package-lock.json')
  if (!existsSync(runtimeLockPath)) {
    throw new Error('runtime root package-lock.json is missing; root lock generation is required for integrity verification')
  }
  const runtimeLock = readJson(runtimeLockPath)
  if (!runtimeLock || typeof runtimeLock !== 'object' || runtimeLock.lockfileVersion === undefined) {
    throw new Error('runtime root package-lock.json is invalid')
  }
  const runtimeLockEntry = runtimeLock.packages?.['node_modules/sherpa-onnx-node']
  const nativeLockEntry = runtimeLock.packages?.['node_modules/sherpa-onnx-win-x64']
  if (runtimeLockEntry?.version !== '1.13.8' || runtimeLockEntry?.integrity !== EXPECTED_RUNTIME_INTEGRITY) {
    throw new Error('sherpa-onnx-node version/tarball integrity does not match the DSH Host lockfile')
  }
  if (nativeLockEntry?.version !== '1.13.8' || nativeLockEntry?.integrity !== EXPECTED_WINDOWS_NATIVE_INTEGRITY) {
    throw new Error('sherpa-onnx-win-x64 version/tarball integrity does not match the DSH Host lockfile')
  }
  const localRequire = createRequire(join(RUNTIME_DIR, 'package.json'))
  const sherpa = localRequire('sherpa-onnx-node')
  return sherpa
}

export function createTagger(sherpa, threads) {
  return new sherpa.AudioTagging({
    model: {
      zipformer: { model: MODEL_PATH },
      numThreads: threads,
      debug: false,
    },
    labels: LABELS_PATH,
  })
}

export function qualityOf(samples, sampleRate) {
  let sum = 0
  let peak = 0
  let clipped = 0
  let nonFiniteSampleCount = 0
  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index]
    if (!Number.isFinite(sample)) {
      nonFiniteSampleCount += 1
      continue
    }
    const value = Math.abs(sample)
    if (value > peak) peak = value
    if (value >= 0.985) clipped += 1
    sum += sample * sample
  }
  const rms = Math.sqrt(sum / Math.max(1, samples.length))
  const dbfs = rms > 0 ? 20 * Math.log10(rms) : -Infinity
  const duration = sampleRate > 0 ? samples.length / sampleRate : 0
  const clippedRatio = clipped / Math.max(1, samples.length)
  const reasons = []
  if (samples.length === 0) reasons.push('empty-samples')
  if (nonFiniteSampleCount > 0) reasons.push('non-finite-samples')
  if (sampleRate !== 16000) reasons.push('sample-rate-not-16khz')
  if (duration < 1) reasons.push('duration-under-1s')
  if (dbfs < -66) reasons.push('signal-below-quality-floor')
  if (clippedRatio > 0.01) reasons.push('clipping-over-1-percent')
  return {
    ok: reasons.length === 0,
    reasons,
    durationSeconds: Number(duration.toFixed(3)),
    rmsDbfs: Number.isFinite(dbfs) ? Number(dbfs.toFixed(2)) : null,
    peak: Number(peak.toFixed(5)),
    clippedRatio: Number(clippedRatio.toFixed(6)),
    nonFiniteSampleCount,
  }
}

export function scoreGroups(events, labelCount = null) {
  const safeEvents = Array.isArray(events) ? events : []
  const byName = new Map()
  const invalidNames = new Set()
  for (const event of safeEvents) {
    if (!event || typeof event.name !== 'string' || !event.name) continue
    const prob = typeof event.prob === 'number' ? event.prob : NaN
    if (!Number.isFinite(prob) || prob < -1e-6 || prob > 1.000001) {
      invalidNames.add(event.name)
      byName.delete(event.name)
      continue
    }
    if (!invalidNames.has(event.name)) byName.set(event.name, prob)
  }
  const scores = {}
  const scoreStatus = {}
  const unknownScoreGroups = []
  const unreturnedLabels = {}
  for (const [group, labels] of Object.entries(GROUP_LABELS)) {
    const invalidLabels = labels.filter(label => invalidNames.has(label))
    const returnedLabels = labels.filter(label => byName.has(label))
    unreturnedLabels[group] = labels.filter(label => !byName.has(label))
    if (invalidLabels.length > 0) {
      scores[group] = null
      scoreStatus[group] = 'invalid-score-in-output'
      unknownScoreGroups.push(group)
    } else if (returnedLabels.length === 0) {
      scores[group] = null
      scoreStatus[group] = 'not-returned-in-top-k'
      unknownScoreGroups.push(group)
    } else {
      scores[group] = Number(Math.max(...returnedLabels.map(label => byName.get(label))).toFixed(8))
      scoreStatus[group] = 'observed-in-returned-events'
    }
  }
  const returnedEventCount = safeEvents.length
  const completeClassScores = labelCount !== null && returnedEventCount === labelCount && invalidNames.size === 0 && new Set(safeEvents.map(event => event?.name)).size === returnedEventCount
  return {
    scores,
    scoreStatus,
    unknownScoreGroups,
    unreturnedLabels,
    returnedEventCount,
    topKTruncated: labelCount === null ? null : returnedEventCount < labelCount,
    completeClassScores,
  }
}

function unknownScoreResult(status) {
  return {
    scores: Object.fromEntries(GROUPS.map(group => [group, null])),
    scoreStatus: Object.fromEntries(GROUPS.map(group => [group, status])),
    unknownScoreGroups: [...GROUPS],
    unreturnedLabels: {},
    returnedEventCount: 0,
    topKTruncated: true,
    completeClassScores: false,
  }
}

export function computeOne(tagger, sherpa, samples, sampleRate, labelIndex) {
  assertComputeInput(samples, sampleRate)
  if (!labelIndex || !Number.isInteger(labelIndex.labelCount)) {
    throw new Error('computeOne requires a validated label index')
  }
  const stream = tagger.createStream()
  stream.acceptWaveform({ sampleRate, samples })
  const events = tagger.compute(stream, labelIndex.labelCount)
  return validateCompleteEvents(events, labelIndex)
}

export function percentile(values, fraction) {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1))
  return Number(sorted[index].toFixed(3))
}

const LABEL_TO_GROUP = {
  wind: 'wind',
  rain: 'rain',
  stream: 'water',
  water: 'water',
  speech: 'speech',
  music: 'music',
  other: 'other',
}

function expectedGroups(row) {
  return [...new Set(row.expectedLabels.map(label => LABEL_TO_GROUP[label]).filter(Boolean))]
}

function groupIsExpected(row, group) {
  return expectedGroups(row).includes(group)
}

export function hasObservedScore(row, group) {
  const score = row?.scores?.[group]
  return score !== null && score !== undefined && Number.isFinite(score)
}

function thresholdIsUsable(threshold) {
  return threshold !== null && threshold !== undefined && Number.isFinite(threshold)
}

export function calibrateThreshold(rows, group) {
  const samples = rows.filter(row => row.split === 'calibration' && row.quality.ok)
  const observedSamples = samples.filter(row => hasObservedScore(row, group))
  const positives = samples.filter(row => groupIsExpected(row, group)).length
  const negatives = samples.length - positives
  const unknownScoreRows = samples.length - observedSamples.length
  if (positives < 3 || negatives < 6) {
    return { threshold: null, reason: 'insufficient-calibration-support', positives, negatives, unknownScoreRows }
  }
  const candidates = [...new Set(observedSamples.map(row => row.scores[group]))].sort((a, b) => a - b)
  candidates.push(1.000001)
  let best = null
  for (const threshold of candidates) {
    let tp = 0
    let fp = 0
    let fn = 0
    for (const row of samples) {
      const predicted = hasObservedScore(row, group) && row.scores[group] >= threshold
      const expected = groupIsExpected(row, group)
      if (predicted && expected) tp += 1
      else if (predicted && !expected) fp += 1
      else if (!predicted && expected) fn += 1
    }
    const precision = tp + fp ? tp / (tp + fp) : 0
    const recall = tp + fn ? tp / (tp + fn) : 0
    if (precision >= EXPLORATORY_CALIBRATION_PRECISION_FLOOR && tp > 0 && (!best || recall > best.recall || (recall === best.recall && threshold < best.threshold))) {
      best = { threshold, precision, recall, tp, fp, fn }
    }
  }
  return best
    ? {
      threshold: Number(best.threshold.toFixed(8)),
      calibrationPrecision: Number(best.precision.toFixed(4)),
      calibrationRecall: Number(best.recall.toFixed(4)),
      positives,
      negatives,
      unknownScoreRows,
      observedScoreRows: observedSamples.length,
      rule: 'exploratory-only highest-recall threshold with calibration precision >= ' + EXPLORATORY_CALIBRATION_PRECISION_FLOOR,
    }
    : {
      threshold: null,
      reason: 'no-threshold-meets-exploratory-calibration-precision-floor',
      positives,
      negatives,
      unknownScoreRows,
      observedScoreRows: observedSamples.length,
    }
}

function precisionRecallAreas(rows, group) {
  const samples = rows.filter(row => row.quality.ok)
  const evaluated = samples.filter(row => hasObservedScore(row, group))
  const excludedUnknownScoreRows = samples.length - evaluated.length
  const positiveCount = evaluated.filter(row => groupIsExpected(row, group)).length
  if (positiveCount === 0 || positiveCount === evaluated.length) {
    return {
      prAuc: null,
      averagePrecision: null,
      positiveCount,
      negativeCount: evaluated.length - positiveCount,
      excludedUnknownScoreRows,
    }
  }
  const sorted = [...evaluated].sort((a, b) => b.scores[group] - a.scores[group])
  let tp = 0
  let fp = 0
  let previousRecall = 0
  let previousPrecision = 1
  let prAuc = 0
  let averagePrecision = 0
  let index = 0
  while (index < sorted.length) {
    const score = sorted[index].scores[group]
    while (index < sorted.length && sorted[index].scores[group] === score) {
      if (groupIsExpected(sorted[index], group)) tp += 1
      else fp += 1
      index += 1
    }
    const recall = tp / positiveCount
    const precision = tp / (tp + fp)
    const deltaRecall = recall - previousRecall
    prAuc += deltaRecall * (previousPrecision + precision) / 2
    averagePrecision += deltaRecall * precision
    previousRecall = recall
    previousPrecision = precision
  }
  return {
    prAuc: Number(prAuc.toFixed(6)),
    averagePrecision: Number(averagePrecision.toFixed(6)),
    positiveCount,
    negativeCount: evaluated.length - positiveCount,
    excludedUnknownScoreRows,
  }
}

export function evaluate(rows, thresholds) {
  const testRows = rows.filter(row => row.split === 'test')
  const metrics = {}
  for (const group of GROUPS) {
    let tp = 0
    let fp = 0
    let fn = 0
    let tn = 0
    for (const row of testRows) {
      const expected = groupIsExpected(row, group)
      const threshold = thresholds[group]?.threshold
      const predicted = row.quality.ok && thresholdIsUsable(threshold) && hasObservedScore(row, group) && row.scores[group] >= threshold
      if (predicted && expected) tp += 1
      else if (predicted && !expected) fp += 1
      else if (!predicted && expected) fn += 1
      else tn += 1
    }
    const precision = tp + fp ? tp / (tp + fp) : 0
    const recall = tp + fn ? tp / (tp + fn) : 0
    const falsePositiveRate = fp + tn ? fp / (fp + tn) : 0
    const falseNegativeRate = fn + tp ? fn / (fn + tp) : 0
    const confidenceRows = testRows.filter(row => row.quality.ok && hasObservedScore(row, group))
    const unknownScoreRows = testRows.filter(row => !hasObservedScore(row, group)).length
    const qualityRejectedRows = testRows.filter(row => !row.quality.ok).length
    let brierSum = 0
    const bins = Array.from({ length: 10 }, (_, index) => ({
      lower: index / 10,
      upper: (index + 1) / 10,
      count: 0,
      confidenceSum: 0,
      positiveCount: 0,
    }))
    for (const row of confidenceRows) {
      const confidence = Math.max(0, Math.min(1, row.scores[group]))
      const actual = groupIsExpected(row, group) ? 1 : 0
      brierSum += (confidence - actual) ** 2
      const binIndex = Math.min(9, Math.floor(confidence * 10))
      bins[binIndex].count += 1
      bins[binIndex].confidenceSum += confidence
      bins[binIndex].positiveCount += actual
    }
    const ece = confidenceRows.length
      ? bins.reduce((sum, bin) => sum + (bin.count / confidenceRows.length) * Math.abs(
        (bin.count ? bin.confidenceSum / bin.count : 0) -
        (bin.count ? bin.positiveCount / bin.count : 0)
      ), 0)
      : null
    const ranking = precisionRecallAreas(confidenceRows, group)
    metrics[group] = {
      threshold: thresholds[group]?.threshold ?? null,
      tp, fp, fn, tn,
      confusionMatrix: { truePositive: tp, falsePositive: fp, falseNegative: fn, trueNegative: tn },
      prAuc: ranking.prAuc,
      averagePrecision: ranking.averagePrecision,
      rankingSupport: {
        positives: ranking.positiveCount,
        negatives: ranking.negativeCount,
        excludedUnknownScoreRows: ranking.excludedUnknownScoreRows,
      },
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      falsePositiveRate: Number(falsePositiveRate.toFixed(4)),
      falseNegativeRate: Number(falseNegativeRate.toFixed(4)),
      f1: Number((precision + recall ? 2 * precision * recall / (precision + recall) : 0).toFixed(4)),
      brierScore: confidenceRows.length ? Number((brierSum / confidenceRows.length).toFixed(6)) : null,
      expectedCalibrationError: ece === null ? null : Number(ece.toFixed(6)),
      testConfidenceSupport: confidenceRows.length,
      unknownScoreRows,
      qualityRejectedRows,
      unknownScoreIsNotZeroProbability: true,
      calibrationRowsUsed: rows.filter(row => row.split === 'calibration' && row.quality.ok).length,
      reliabilityBins: bins.map(bin => ({
        lower: bin.lower,
        upper: bin.upper,
        count: bin.count,
        meanConfidence: bin.count ? Number((bin.confidenceSum / bin.count).toFixed(6)) : null,
        observedPositiveRate: bin.count ? Number((bin.positiveCount / bin.count).toFixed(6)) : null,
      })),
      support: tp + fn,
    }
  }
  const unknownRows = testRows.filter(row => expectedGroups(row).length === 0 || !row.quality.ok || row.scenario === 'digital-silence')
  const unknownRejected = unknownRows.filter(row => {
    if (!row.quality.ok) return true
    return !GROUPS.some(group => {
      const threshold = thresholds[group]?.threshold
      return thresholdIsUsable(threshold) && hasObservedScore(row, group) && row.scores[group] >= threshold
    })
  })
  const weakMusic = testRows.filter(row => row.scenario === 'weak-background-music')
  const weakMusicByDb = {}
  for (const db of [-12, -18, -24, -30, -36]) {
    const subset = weakMusic.filter(row => row.musicToBackgroundDb === db)
    const threshold = thresholds.music?.threshold
    const usableThreshold = thresholdIsUsable(threshold)
    let detected = 0
    let belowThreshold = 0
    let unknownScore = 0
    let qualityRejected = 0
    let thresholdUnavailable = 0
    for (const row of subset) {
      if (!row.quality.ok) {
        qualityRejected += 1
        continue
      }
      if (!hasObservedScore(row, 'music')) {
        unknownScore += 1
        continue
      }
      if (!usableThreshold) thresholdUnavailable += 1
      else if (row.scores.music >= threshold) detected += 1
      else belowThreshold += 1
    }
    const missed = subset.length - detected
    weakMusicByDb[String(db)] = {
      detected,
      missed,
      notDetected: missed,
      belowThreshold,
      unknownScore,
      qualityRejected,
      thresholdUnavailable,
      total: subset.length,
      recall: subset.length ? Number((detected / subset.length).toFixed(4)) : null,
      missRate: subset.length ? Number((missed / subset.length).toFixed(4)) : null,
      unknownScoreTreatedAsAbsence: false,
      note: 'A not-detected row includes unknown Music scores (missing/invalid output or quality-rejected); it is not evidence that music is absent.',
    }
  }
  const multiLabelRows = testRows.filter(row => expectedGroups(row).length > 1 && row.quality.ok)
  const multiLabelBothDetected = multiLabelRows.filter(row => expectedGroups(row).every(group => {
    const threshold = thresholds[group]?.threshold
    return thresholdIsUsable(threshold) && hasObservedScore(row, group) && row.scores[group] >= threshold
  })).length
  return {
    perGroup: metrics,
    unknown: {
      evaluated: unknownRows.length,
      rejectedOrUnknown: unknownRejected.length,
      rejectionRate: unknownRows.length ? Number((unknownRejected.length / unknownRows.length).toFixed(4)) : null,
      unknownScoreIsExplicitUnknown: true,
      noMusicConclusionEmitted: true,
    },
    weakBackgroundMusic: weakMusicByDb,
    mixedScenes: {
      evaluated: multiLabelRows.length,
      bothExpectedGroupsDetected: multiLabelBothDetected,
      bothDetectedRate: multiLabelRows.length ? Number((multiLabelBothDetected / multiLabelRows.length).toFixed(4)) : null,
    },
  }
}

export function buildDatasetCounts(dataset) {
  const rows = Array.isArray(dataset?.rows) ? dataset.rows : []
  return {
    total: rows.length,
    calibration: rows.filter(row => row.split === 'calibration').length,
    test: rows.filter(row => row.split === 'test').length,
    support: rows.filter(row => row.split === 'support').length,
    naturalFieldRecordings: rows.filter(row => row.isFieldRecording === true).length,
    ownerSuppliedAudioRows: rows.filter(row => row.ownerSupplied === true).length,
    thirdPartyAudioDownloaded: false,
    speechPositiveRows: rows.filter(row => row.expectedLabels?.includes('speech')).length,
    locallyGeneratedSpeechRows: rows.filter(row => row.scenario === 'windows-sapi-locally-generated-speech').length,
    syntheticOriginalMusicRows: rows.filter(row => row.expectedLabels?.includes('music') && row.syntheticOriginal === true && row.scenario !== 'weak-background-music').length,
    ownerSuppliedMusicRows: rows.filter(row => row.ownerSupplied === true && row.expectedLabels?.includes('music')).length,
    durationMetadataMissing: rows.filter(row => !Number.isFinite(row.durationSeconds) || row.durationSeconds <= 0).length,
  }
}

export function buildLimits(datasetCounts, options = {}) {
  const githubActions = options.githubActions === true
  return [
    datasetCounts.naturalFieldRecordings === 0
      ? 'No natural field recordings are included; synthetic stimuli do not establish field generalization.'
      : 'Includes ' + datasetCounts.naturalFieldRecordings + ' owner-declared natural field recording rows; their human labels and provenance remain owner-attested.',
    datasetCounts.ownerSuppliedAudioRows === 0
      ? 'No owner-supplied local audio rows are included in this run.'
      : 'Includes ' + datasetCounts.ownerSuppliedAudioRows + ' owner-supplied local audio rows; source WAVs remain local and are not uploaded.',
    'Full label-count scores (topK = 527 model classes) are requested per row. A top-K truncated list is never accepted as complete: missing, duplicate, mismatched or non-finite class scores fail closed to unknown (null), not probability zero; a missing or low Music score is never evidence that music is absent.',
    'No negative music conclusion is emitted. A low or unknown Music score remains unknown.',
    githubActions
      ? 'This run uses a GitHub-hosted Windows environment, not the owner workstation.'
      : 'This run uses a local Windows workstation; the harness does not independently verify the operator identity.',
    'No cooperative cancellation API is exposed by the tested synchronous Node AudioTagging wrapper; only worker-process hard termination is exercised.',
    'No production integration, Bilibili access, external audio transfer, paid API, or additional model runtime is used.',
  ]
}

async function worker(threads) {
  assertWindowsX64()
  verifyAssets()
  const labelIndex = loadLabelIndex()
  const labelCoverage = validateLabelCoverage(labelIndex)
  const preflightCases = [
    { name: 'empty-samples', samples: new Float32Array(0), sampleRate: SAMPLE_RATE },
    { name: 'one-sample', samples: new Float32Array([0.1]), sampleRate: SAMPLE_RATE },
    { name: 'non-finite-nan', samples: Float32Array.from({ length: MIN_COMPUTE_SAMPLES }, (_, index) => index === 0 ? NaN : 0.1), sampleRate: SAMPLE_RATE },
    { name: 'non-finite-infinity', samples: Float32Array.from({ length: MIN_COMPUTE_SAMPLES }, (_, index) => index === 0 ? Infinity : 0.1), sampleRate: SAMPLE_RATE },
    { name: 'unsupported-sample-rate-8khz', samples: new Float32Array(MIN_COMPUTE_SAMPLES).fill(0.1), sampleRate: 8000 },
  ]
  const preflightCheckCases = preflightCases.map(item => {
    const result = classifyComputeInput(item.samples, item.sampleRate)
    return { name: item.name, rejectedBeforeNativeCall: !result.ok, code: result.code || null }
  })
  const preflightChecks = {
    minimumDurationSeconds: MIN_COMPUTE_DURATION_SECONDS,
    minimumSamples: MIN_COMPUTE_SAMPLES,
    cases: preflightCheckCases,
    allRejectedBeforeNativeCall: preflightCheckCases.every(item => item.rejectedBeforeNativeCall),
  }
  const startLoad = process.hrtime.bigint()
  const sherpa = requireRuntime()
  const moduleLoadMs = Number(process.hrtime.bigint() - startLoad) / 1e6
  const modelStart = process.hrtime.bigint()
  const tagger = createTagger(sherpa, threads)
  const lifecycleProbeStream = tagger.createStream()
  const prototypeMethods = value => Object.getOwnPropertyNames(Object.getPrototypeOf(value))
    .filter(name => name !== 'constructor')
    .sort()
  const taggerMethods = prototypeMethods(tagger)
  const streamMethods = prototypeMethods(lifecycleProbeStream)
  const releaseMethodNames = ['close', 'destroy', 'dispose', 'free', 'delete', 'release']
  const nativeLifecycle = {
    audioTaggingPrototypeMethods: taggerMethods,
    offlineStreamPrototypeMethods: streamMethods,
    audioTaggingExplicitReleaseMethods: taggerMethods.filter(name => releaseMethodNames.includes(name)),
    offlineStreamExplicitReleaseMethods: streamMethods.filter(name => releaseMethodNames.includes(name)),
    computeIsSynchronous: true,
  }
  const modelInitMs = Number(process.hrtime.bigint() - modelStart) / 1e6
  const dataset = readJson(DATASET_PATH)
  const rows = dataset.rows.filter(row => row.split === 'calibration' || row.split === 'test')
  for (const row of rows) {
    if (!Number.isFinite(row.durationSeconds) || row.durationSeconds <= 0) {
      throw new Error('dataset row is missing a positive finite durationSeconds: ' + row.id)
    }
  }
  const results = []
  const latencies = []
  const cpuSamples = []
  let peakRssBytes = process.memoryUsage().rss

  const warmRow = rows.find(row => row.id === 'wind-test-01')
  if (!warmRow) throw new Error('dataset is missing warm-up row wind-test-01')
  const warm = sherpa.readWave(warmRow.file)
  let warmupRejection = null
  try {
    computeOne(tagger, sherpa, warm.samples, warm.sampleRate, labelIndex)
  } catch (error) {
    if (!(error instanceof InputValidationError) && !(error instanceof NativeOutputValidationError)) throw error
    warmupRejection = {
      code: error.code || 'invalid-model-output',
      errorName: error.name,
      message: error.message,
    }
  }

  for (const row of rows) {
    const decodeStart = process.hrtime.bigint()
    const wave = sherpa.readWave(row.file)
    const decodeMs = Number(process.hrtime.bigint() - decodeStart) / 1e6
    const quality = qualityOf(wave.samples, wave.sampleRate)
    const actualDurationSeconds = wave.sampleRate > 0 ? wave.samples.length / wave.sampleRate : 0
    let events = []
    let computeMs = null
    let cpuMs = null
    let computeRejection = null
    try {
      const cpuBefore = process.cpuUsage()
      const start = process.hrtime.bigint()
      events = computeOne(tagger, sherpa, wave.samples, wave.sampleRate, labelIndex)
      computeMs = Number(process.hrtime.bigint() - start) / 1e6
      const cpu = process.cpuUsage(cpuBefore)
      cpuMs = (cpu.user + cpu.system) / 1000
      latencies.push(computeMs)
      cpuSamples.push({ wallMs: computeMs, cpuMs })
    } catch (error) {
      if (!(error instanceof InputValidationError) && !(error instanceof NativeOutputValidationError)) throw error
      computeRejection = {
        code: error.code || 'invalid-model-output',
        errorName: error.name,
        rejectedBeforeNativeCompute: error instanceof InputValidationError,
        message: error.message,
      }
    }
    let scored
    if (computeRejection) {
      const status = computeRejection.rejectedBeforeNativeCompute ? 'unknown-input-rejected' : 'unknown-model-output-rejected'
      scored = unknownScoreResult(status)
    } else {
      scored = scoreGroups(events, labelCoverage.labelCount)
    }
    const rss = process.memoryUsage().rss
    peakRssBytes = Math.max(peakRssBytes, rss)
    results.push({
      id: row.id,
      split: row.split,
      scenario: row.scenario,
      expectedLabels: row.expectedLabels,
      durationSeconds: Number(actualDurationSeconds.toFixed(3)),
      declaredDurationSeconds: Number.isFinite(row.durationSeconds) ? row.durationSeconds : null,
      musicToBackgroundDb: row.musicToBackgroundDb ?? null,
      quality,
      decodeMs: Number(decodeMs.toFixed(3)),
      computeMs: computeMs === null ? null : Number(computeMs.toFixed(3)),
      cpuMs: cpuMs === null ? null : Number(cpuMs.toFixed(3)),
      rtf: computeMs === null ? null : computeRtf(computeMs, actualDurationSeconds),
      computeSkipped: Boolean(computeRejection),
      computeRejection,
      rssBytes: rss,
      returnedEventCount: scored.returnedEventCount,
      topKTruncated: scored.topKTruncated,
      completeClassScores: scored.completeClassScores,
      unknownScoreGroups: scored.unknownScoreGroups,
      scoreStatus: scored.scoreStatus,
      scores: scored.scores,
      events: events.map(event => ({ index: event.index, name: event.name, prob: Number(event.prob) })),
    })
  }

  const referenceRow = rows.find(row => row.id === 'wind-test-01')
  const referenceWave = sherpa.readWave(referenceRow.file)
  const referenceDurationSeconds = referenceWave.samples.length / referenceWave.sampleRate
  const repeatedLatencies = []
  const repeatedRss = []
  const repeatCpuBefore = process.cpuUsage()
  const repeatWallStart = process.hrtime.bigint()
  for (let i = 0; i < 20; i += 1) {
    const begin = process.hrtime.bigint()
    computeOne(tagger, sherpa, referenceWave.samples, referenceWave.sampleRate, labelIndex)
    repeatedLatencies.push(Number(process.hrtime.bigint() - begin) / 1e6)
    const rss = process.memoryUsage().rss
    repeatedRss.push(rss)
    peakRssBytes = Math.max(peakRssBytes, rss)
  }
  const repeatWallMs = Number(process.hrtime.bigint() - repeatWallStart) / 1e6
  const repeatCpu = process.cpuUsage(repeatCpuBefore)
  const repeatCpuMs = (repeatCpu.user + repeatCpu.system) / 1000

  const durationRows = results.filter(row => row.id.startsWith('wind-duration-'))
  const windowCoverage = []
  const windowSamples = SAMPLE_RATE * 10
  const windowHopSamples = SAMPLE_RATE * 5
  for (const sourceRow of rows.filter(row => row.split === 'test' && row.durationSeconds >= 10)) {
    const wave = sherpa.readWave(sourceRow.file)
    if (wave.samples.length < windowSamples) continue
    for (let offset = 0; offset + windowSamples <= wave.samples.length; offset += windowHopSamples) {
      const segment = wave.samples.subarray(offset, offset + windowSamples)
      const windowCpuBefore = process.cpuUsage()
      const windowStart = process.hrtime.bigint()
      let events = []
      let windowRejection = null
      try {
        events = computeOne(tagger, sherpa, segment, wave.sampleRate, labelIndex)
      } catch (error) {
        if (!(error instanceof InputValidationError) && !(error instanceof NativeOutputValidationError)) throw error
        windowRejection = {
          code: error.code || 'invalid-model-output',
          errorName: error.name,
          rejectedBeforeNativeCompute: error instanceof InputValidationError,
          message: error.message,
        }
      }
      const computeMs = Number(process.hrtime.bigint() - windowStart) / 1e6
      const windowCpu = process.cpuUsage(windowCpuBefore)
      const scored = windowRejection
        ? unknownScoreResult(windowRejection.rejectedBeforeNativeCompute ? 'unknown-input-rejected' : 'unknown-model-output-rejected')
        : scoreGroups(events, labelCoverage.labelCount)
      windowCoverage.push({
        id: sourceRow.id,
        split: sourceRow.split,
        scenario: sourceRow.scenario,
        expectedLabels: sourceRow.expectedLabels,
        startSeconds: Number((offset / wave.sampleRate).toFixed(3)),
        endSeconds: Number(((offset + windowSamples) / wave.sampleRate).toFixed(3)),
        windowDurationSeconds: 10,
        windowHopSeconds: 5,
        overlapRatio: 0.5,
        computeMs: Number(computeMs.toFixed(3)),
        cpuMs: Number(((windowCpu.user + windowCpu.system) / 1000).toFixed(3)),
        quality: qualityOf(segment, wave.sampleRate),
        computeRejection: windowRejection,
        returnedEventCount: scored.returnedEventCount,
        topKTruncated: scored.topKTruncated,
        completeClassScores: scored.completeClassScores,
        unknownScoreGroups: scored.unknownScoreGroups,
        scoreStatus: scored.scoreStatus,
        scores: scored.scores,
      })
    }
  }
  const totalComputeMs = latencies.reduce((sum, value) => sum + value, 0) + repeatedLatencies.reduce((sum, value) => sum + value, 0)
  const totalCpuMs = cpuSamples.reduce((sum, value) => sum + value.cpuMs, 0) + repeatCpuMs
  const totalWallMs = totalComputeMs
  const maxRssRaw = process.resourceUsage().maxRSS
  const maxRssBytes = maxRssToBytes(maxRssRaw)
  const computedResults = results.filter(row => !row.computeSkipped)
  const returnedEventCountsObserved = [...new Set(computedResults.map(row => row.returnedEventCount))].sort((a, b) => a - b)
  const output = {
    schema: 'h05-r3.worker-result.v1',
    threads,
    environment: {
      platform: platform(),
      osRelease: release(),
      arch: arch(),
      node: process.version,
      cpuModel: cpus()[0]?.model || null,
      logicalCpuCount: cpus().length,
      totalMemoryBytes: totalmem(),
    },
    nativeLifecycle,
    labelCoverage,
    preflightChecks,
    warmupRejection,
    scoreSemantics: {
      nativeComputeCall: 'AudioTagging.compute(stream, labelCount)',
      requestedTopK: labelIndex.labelCount,
      labelCount: labelCoverage.labelCount,
      expectedReturnedEventCount: labelCoverage.labelCount,
      returnedEventCountsObserved,
      completeClassScoresObserved: computedResults.length > 0 && computedResults.every(row => row.completeClassScores === true),
      topKTruncated: computedResults.some(row => row.topKTruncated !== false),
      rowsWithTruncatedEvents: computedResults.filter(row => row.topKTruncated).length,
      rowsWithIncompleteOrInvalidScores: results.filter(row => row.computeSkipped).length,
      classIndexUniquenessAndCompletenessValidated: true,
      classIndexValidationRule: 'every inference must return exactly one event for each class index 0..labelCount-1 with matching label name; missing, duplicate, out-of-range, mismatched or non-finite scores reject the row to unknown',
      absentLabelScoreMeaning: 'unknown; missing or invalid scores are never coerced to probability 0',
      groupScoreRule: 'maximum probability among labels from that group present in returned events; null if none present or any returned score for the group is invalid',
      unknownScoreEncoding: 'null in JSON; empty cell in scores.csv; group listed in unknown_score_groups',
      lowOrMissingMusicScoreIsNotAbsence: true,
      noMusicConclusionEmitted: true,
    },
    timing: {
      moduleLoadMs: Number(moduleLoadMs.toFixed(3)),
      modelInitMs: Number(modelInitMs.toFixed(3)),
      coldStartTotalMs: Number((moduleLoadMs + modelInitMs).toFixed(3)),
      datasetComputeP50Ms: percentile(latencies, 0.5),
      datasetComputeP95Ms: percentile(latencies, 0.95),
      repeated10sP50Ms: percentile(repeatedLatencies, 0.5),
      repeated10sP95Ms: percentile(repeatedLatencies, 0.95),
      repeated10sRtfP50: computeRtf(percentile(repeatedLatencies, 0.5), referenceDurationSeconds),
      repeated10sRtfP95: computeRtf(percentile(repeatedLatencies, 0.95), referenceDurationSeconds),
      repeated20WallMs: Number(repeatWallMs.toFixed(3)),
      repeatedReferenceDurationSeconds: Number(referenceDurationSeconds.toFixed(3)),
      rtfDefinition: 'RTF = computeMs / 1000 / decodedAudioDurationSeconds; >1 means slower than real time',
      datasetRowsComputed: latencies.length,
      datasetRowsPreflightRejected: results.length - latencies.length,
    },
    resources: {
      currentRssBytes: process.memoryUsage().rss,
      peakSampledRssBytes: peakRssBytes,
      processMaxRssBytes: maxRssBytes,
      processMaxRssRaw: maxRssRaw,
      processMaxRssRawUnit: 'kilobytes',
      processMaxRssUnit: 'bytes',
      processMaxRssFormula: 'process.resourceUsage().maxRSS is reported in kilobytes; bytes = raw * 1024',
      computeCpuMs: Number(totalCpuMs.toFixed(3)),
      computeWallMs: Number(totalWallMs.toFixed(3)),
      cpuSingleCoreEquivalentPercent: totalWallMs ? Number((totalCpuMs / totalWallMs * 100).toFixed(2)) : null,
      cpuMachineNormalizedPercent: totalWallMs ? Number((totalCpuMs / totalWallMs / cpus().length * 100).toFixed(2)) : null,
      cpuMeasurementScope: 'process CPU time during compute calls divided by compute wall time only; excludes model load, decode, dataset preparation and idle intervals',
      repeatedRssGrowthBytes: repeatedRss.length ? repeatedRss[repeatedRss.length - 1] - repeatedRss[0] : null,
      repeatedRssSamplesBytes: repeatedRss,
    },
    durationCoverage: durationRows.map(row => ({
      id: row.id,
      durationSeconds: row.durationSeconds,
      quality: row.quality,
      scores: row.scores,
      unknownScoreGroups: row.unknownScoreGroups,
      rtf: row.rtf,
    })),
    windowCoverage,
    rows: results,
    errorRecovery: null,
  }

  try {
    sherpa.readWave(join(AUDIO_DIR, 'missing-intentionally-invalid.wav'))
    output.errorRecovery = { invalidInputRejected: false, subsequentValidInference: false }
  } catch (error) {
    const check = sherpa.readWave(referenceRow.file)
    computeOne(tagger, sherpa, check.samples, check.sampleRate, labelIndex)
    output.errorRecovery = {
      invalidInputRejected: true,
      subsequentValidInference: true,
      errorName: error?.name || 'Error',
    }
  }

  const resultPath = join(RESULTS_DIR, 'worker-' + threads + '-threads.json')
  writeFileSync(resultPath, JSON.stringify(output, null, 2) + '\n')
  console.log('worker ' + threads + ' threads complete; p50=' + output.timing.repeated10sP50Ms + 'ms p95=' + output.timing.repeated10sP95Ms + 'ms')
}

function spawnWorker(threads) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, '--worker', String(threads)], {
      env: process.env,
      stdio: ['ignore', 'inherit', 'inherit'],
      windowsHide: true,
    })
    child.once('error', reject)
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('worker ' + threads + ' exited ' + code)))
  })
}

function spawnCancelWorker() {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [SCRIPT, '--cancel-worker'], {
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let ready = false
    let done = false
    let stdout = ''
    let stderr = ''
    let killRequested = false
    let startupTimeoutFired = false
    let settled = false
    const startupTimeoutMs = 120000
    const finish = result => {
      if (settled) return
      settled = true
      clearTimeout(timeout)
      resolve(result)
    }
    const timeout = setTimeout(() => {
      startupTimeoutFired = true
      if (!child.killed) killRequested = child.kill()
    }, startupTimeoutMs)
    child.once('error', error => {
      finish({
        ready,
        doneBeforeTermination: done,
        killRequested,
        startupTimeoutFired,
        exitCode: null,
        signal: null,
        errorName: error?.name || 'Error',
        stderr: redactLocalPaths(stderr).slice(-2000),
        outcome: 'spawn-error',
        cooperativeCancelApi: false,
      })
    })
    child.stdout.on('data', chunk => {
      stdout += chunk.toString()
      if (!ready && stdout.includes('READY')) {
        ready = true
        setTimeout(() => {
          if (!child.killed) killRequested = child.kill()
        }, 40)
      }
      if (stdout.includes('DONE')) done = true
    })
    child.stderr.on('data', chunk => { stderr += chunk.toString() })
    child.once('exit', (code, signal) => {
      finish({
        ready,
        doneBeforeTermination: done,
        killRequested,
        startupTimeoutFired,
        startupTimeoutMs,
        cancelDelayAfterReadyMs: 40,
        exitCode: code,
        signal,
        stderr: stderr.slice(-2000),
        outcome: done
          ? 'completed-before-hard-cancel'
          : (!ready && startupTimeoutFired
            ? 'startup-timeout-before-ready'
            : (killRequested ? 'hard-process-termination-requested' : 'child-exited-without-cancel')),
        cooperativeCancelApi: false,
      })
    })
  })
}

async function main() {
  mkdirSync(RESULTS_DIR, { recursive: true })
  for (const threads of [1, 2, 4]) await spawnWorker(threads)

  const workerResults = [1, 2, 4].map(threads => readJson(join(RESULTS_DIR, 'worker-' + threads + '-threads.json')))
  const reference = workerResults[0].rows
  const thresholds = {}
  for (const group of GROUPS) thresholds[group] = calibrateThreshold(reference, group)
  const evaluations = {}
  for (const workerResult of workerResults) {
    evaluations[String(workerResult.threads)] = evaluate(workerResult.rows, thresholds)
  }

  const cancellation = await spawnCancelWorker()
  const assetManifest = readJson(join(RESULTS_DIR, 'assets-manifest.json'))
  const dataset = readJson(DATASET_PATH)
  const datasetCounts = buildDatasetCounts(dataset)
  const returnedEventCountsObserved = [...new Set(workerResults.flatMap(result => result.scoreSemantics.returnedEventCountsObserved))].sort((a, b) => a - b)
  const completeClassScoresObserved = workerResults.every(result => result.scoreSemantics.completeClassScoresObserved === true)
  const rowsWithTruncatedEvents = workerResults.reduce((sum, result) => sum + result.scoreSemantics.rowsWithTruncatedEvents, 0)
  const rowsWithIncompleteOrInvalidScores = workerResults.reduce((sum, result) => sum + result.scoreSemantics.rowsWithIncompleteOrInvalidScores, 0)
  const summary = {
    schema: 'h05-r3.summary.v1',
    status: platform() !== 'win32' ? 'measured-on-non-windows-host' : (process.env.GITHUB_ACTIONS === 'true' ? 'measured-on-windows-github-hosted-runner' : 'measured-on-local-windows-workstation'),
    model: {
      repository: assetManifest.repository,
      revision: assetManifest.revision,
      modelSha256: assetManifest.assets.model.sha256,
      labelsSha256: assetManifest.assets.labels.sha256,
      modelBytes: assetManifest.assets.model.bytes,
      labelsBytes: assetManifest.assets.labels.bytes,
      labelCount: assetManifest.labelCount,
      license: assetManifest.license.declaredByModelCard,
    },
    runtime: { ...assetManifest.runtime, installedPackage: 'sherpa-onnx-node@1.13.8 (version and tarball integrity verified)', windowsNativePackage: 'sherpa-onnx-win-x64@1.13.8 (version and tarball integrity verified)' },
    labelCoverage: workerResults[0].labelCoverage,
    scoreSemantics: {
      ...workerResults[0].scoreSemantics,
      returnedEventCountsObserved,
      completeClassScoresObserved,
      topKTruncated: !completeClassScoresObserved,
      rowsWithTruncatedEvents,
      rowsWithIncompleteOrInvalidScores,
    },
    preflightChecks: workerResults.map(result => ({
      threads: result.threads,
      minimumDurationSeconds: result.preflightChecks.minimumDurationSeconds,
      minimumSamples: result.preflightChecks.minimumSamples,
      allRejectedBeforeNativeCall: result.preflightChecks.allRejectedBeforeNativeCall,
      cases: result.preflightChecks.cases,
    })),
    environment: workerResults[0].environment,
    storage: {
      modelDirectoryBytes: directoryBytes(MODEL_DIR),
      runtimeDirectoryBytes: directoryBytes(RUNTIME_DIR),
      audioDirectoryBytes: directoryBytes(AUDIO_DIR),
    },
    dataset: datasetCounts,
    thresholdPolicy: {
      calibrationPrecisionFloor: EXPLORATORY_CALIBRATION_PRECISION_FLOOR,
      purpose: 'exploratory diagnostic only; not an owner-approved production threshold or acceptance criterion',
    },
    calibrationThresholds: thresholds,
    evaluations,
    performance: workerResults.map(result => ({
      threads: result.threads,
      moduleLoadMs: result.timing.moduleLoadMs,
      modelInitMs: result.timing.modelInitMs,
      coldStartTotalMs: result.timing.coldStartTotalMs,
      repeated10sP50Ms: result.timing.repeated10sP50Ms,
      repeated10sP95Ms: result.timing.repeated10sP95Ms,
      repeated10sRtfP50: result.timing.repeated10sRtfP50,
      repeated10sRtfP95: result.timing.repeated10sRtfP95,
      peakSampledRssBytes: result.resources.peakSampledRssBytes,
      processMaxRssBytes: result.resources.processMaxRssBytes,
      processMaxRssRaw: result.resources.processMaxRssRaw,
      processMaxRssRawUnit: result.resources.processMaxRssRawUnit,
      processMaxRssUnit: result.resources.processMaxRssUnit,
      datasetRowsPreflightRejected: result.timing.datasetRowsPreflightRejected,
      preflightChecks: result.preflightChecks,
      cpuSingleCoreEquivalentPercent: result.resources.cpuSingleCoreEquivalentPercent,
      cpuMachineNormalizedPercent: result.resources.cpuMachineNormalizedPercent,
      cpuMeasurementScope: result.resources.cpuMeasurementScope,
      repeatedRssGrowthBytes: result.resources.repeatedRssGrowthBytes,
      errorRecovery: result.errorRecovery,
    })),
    timingSemantics: {
      rtfDefinition: 'RTF = computeMs / 1000 / decodedAudioDurationSeconds; >1 means slower than real time',
      maxRssDefinition: 'process.resourceUsage().maxRSS raw unit is kilobytes; processMaxRssBytes = raw * 1024',
    },
    cancellation,
    limits: buildLimits(datasetCounts, { githubActions: process.env.GITHUB_ACTIONS === 'true' }),
  }
  writeFileSync(join(RESULTS_DIR, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')

  const csv = ['threads,id,split,scenario,duration_seconds,quality_ok,quality_reasons,expected_labels,wind,rain,water,speech,music,other,unknown_score_groups,returned_event_count,top_k_truncated,compute_ms,cpu_ms,rtf']
  const csvCell = value => value === null || value === undefined ? '' : value
  for (const result of workerResults) {
    for (const row of result.rows) {
      csv.push([
        result.threads, row.id, row.split, row.scenario, row.durationSeconds, row.quality.ok,
        '"' + row.quality.reasons.join(';') + '"',
        '"' + row.expectedLabels.join(';') + '"',
        csvCell(row.scores.wind), csvCell(row.scores.rain), csvCell(row.scores.water), csvCell(row.scores.speech), csvCell(row.scores.music), csvCell(row.scores.other),
        '"' + row.unknownScoreGroups.join(';') + '"',
        row.returnedEventCount, row.topKTruncated,
        csvCell(row.computeMs), csvCell(row.cpuMs), csvCell(row.rtf),
      ].join(','))
    }
  }
  writeFileSync(join(RESULTS_DIR, 'scores.csv'), csv.join('\n') + '\n')

  const raw = []
  for (const result of workerResults) {
    for (const row of result.rows) {
      for (const event of row.events) {
        raw.push([result.threads, row.id, row.split, event.index, '"' + String(event.name).replace(/"/g, '""') + '"', event.prob].join(','))
      }
    }
  }
  writeFileSync(join(RESULTS_DIR, 'raw-events.csv'), ['threads,id,split,class_index,class_name,score', ...raw].join('\n') + '\n')
  console.log(JSON.stringify({
    event: 'h05-r3-benchmark-complete',
    resultDir: RESULTS_DIR,
    thresholds,
    performance: summary.performance,
    evaluationThread1: evaluations['1'],
    cancellation,
    note: 'A low Music score is not evidence of music absence.',
  }, null, 2))
}

function lifecycleWorker(threads, inferences) {
  assertWindowsX64()
  verifyAssets()
  const labelIndex = loadLabelIndex()
  const sherpa = requireRuntime()
  const tagger = createTagger(sherpa, threads)
  const taggerMethods = Object.getOwnPropertyNames(Object.getPrototypeOf(tagger))
    .filter(name => name !== 'constructor')
    .sort()
  const releaseMethodNames = ['close', 'destroy', 'dispose', 'free', 'delete', 'release']
  const dataset = readJson(DATASET_PATH)
  const row = dataset.rows.find(item => item.id === 'wind-test-01') || dataset.rows.find(item => Number.isFinite(item.durationSeconds) && item.durationSeconds >= MIN_COMPUTE_DURATION_SECONDS)
  if (!row) throw new Error('dataset has no usable reference row for lifecycle worker')
  const wave = sherpa.readWave(row.file)
  let peakSampledRssBytes = process.memoryUsage().rss
  const returnedEventCounts = []
  for (let index = 0; index < inferences; index += 1) {
    const events = computeOne(tagger, sherpa, wave.samples, wave.sampleRate, labelIndex)
    returnedEventCounts.push(events.length)
    peakSampledRssBytes = Math.max(peakSampledRssBytes, process.memoryUsage().rss)
  }
  const currentRssBytes = process.memoryUsage().rss
  const maxRssRaw = process.resourceUsage().maxRSS
  process.stdout.write('H05_LIFECYCLE ' + JSON.stringify({
    pid: process.pid,
    threads,
    inferences,
    labelCount: labelIndex.labelCount,
    returnedEventCounts,
    allInferencesReturnedCompleteClasses: returnedEventCounts.length === inferences && returnedEventCounts.every(count => count === labelIndex.labelCount),
    rssBytesAtExit: currentRssBytes,
    peakSampledRssBytes,
    processMaxRssBytes: maxRssToBytes(maxRssRaw),
    processMaxRssRaw: maxRssRaw,
    taggerPrototypeMethods: taggerMethods,
    explicitReleaseMethods: taggerMethods.filter(name => releaseMethodNames.includes(name)),
    releaseMechanism: 'worker-process-exit',
  }) + '\n')
}

if (IS_DIRECT_ENTRY) {
  if (process.argv[2] === '--worker') {
    await worker(Number(process.argv[3]))
  } else if (process.argv[2] === '--lifecycle-worker') {
    lifecycleWorker(Number(process.argv[3]) || 1, Math.max(1, Number(process.argv[4]) || 2))
  } else if (process.argv[2] === '--cancel-worker') {
    assertWindowsX64()
    verifyAssets()
    const labelIndex = loadLabelIndex()
    const sherpa = requireRuntime()
    const tagger = createTagger(sherpa, 1)
    const wave = sherpa.readWave(join(AUDIO_DIR, 'cancel-60s.wav'))
    process.stdout.write('READY\n')
    const events = computeOne(tagger, sherpa, wave.samples, wave.sampleRate, labelIndex)
    process.stdout.write('DONE ' + events.length + '\n')
  } else {
    await main()
  }
}
