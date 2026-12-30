import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir, cpus, totalmem, platform, release, arch } from 'node:os'
import { fileURLToPath } from 'node:url'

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
const EXPECTED_RUNTIME_INTEGRITY = 'sha512-MsDMBdhLFTZ1GwvcGSSQhnS7g/EA8OMH6IYysCVUOM7j8Icty9KRc0E6YT1A5fWBsZwRfKOeh88QC95aRvS8ag=='
const EXPECTED_WINDOWS_NATIVE_INTEGRITY = 'sha512-oZF1c9VPOKtMwn83Bboc5XSWL+76BRoyB3eUuVnCknBKxwSULZU2Foia9VHWzU+n4I12rPsP6z6H9Rp1hD9o8g=='
const EXPLORATORY_CALIBRATION_PRECISION_FLOOR = 0.90
const DATASET_PATH = join(AUDIO_DIR, 'dataset.json')

const GROUP_LABELS = {
  wind: ['Wind', 'Wind noise (microphone)', 'Rustling leaves'],
  rain: ['Rain', 'Raindrop', 'Rain on surface'],
  water: ['Water', 'Stream', 'Waterfall', 'Ocean', 'Waves, surf', 'Gurgling', 'Trickle, dribble', 'Liquid'],
  speech: ['Speech', 'Conversation', 'Narration, monologue', 'Male speech, man speaking', 'Female speech, woman speaking', 'Child speech, kid speaking'],
  music: ['Music', 'Background music', 'Song', 'Soundtrack music', 'Musical instrument', 'Piano', 'Guitar', 'Pop music', 'Rock music', 'Classical music'],
  other: ['Typing', 'Footsteps', 'Walk, footsteps', 'Door', 'Knock', 'Engine', 'Mechanical fan', 'Clapping', 'Applause'],
}
const GROUPS = Object.keys(GROUP_LABELS)

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8').replace(/^\uFEFF/, ''))
}

function digest(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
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

function redactLocalPaths(value) {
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

function assertWindowsX64() {
  if (platform() !== 'win32' || arch() !== 'x64') {
    throw new Error('H05-R3 model benchmark requires Windows x64; observed ' + platform() + '/' + arch())
  }
}

function verifyAssets() {
  const manifest = readJson(join(RESULTS_DIR, 'assets-manifest.json'))
  if (manifest.repository !== EXPECTED_MODEL_REPOSITORY || manifest.revision !== EXPECTED_MODEL_REVISION) {
    throw new Error('model repository/revision does not match the approved pin')
  }
  if (manifest.assets.model.sha256 !== EXPECTED_MODEL_SHA256) {
    throw new Error('assets manifest model SHA-256 does not match the approved pin')
  }
  const actualModelSha256 = digest(MODEL_PATH)
  const actualLabelsSha256 = digest(LABELS_PATH)
  if (actualModelSha256 !== manifest.assets.model.sha256) {
    throw new Error('model SHA-256 changed after download: ' + actualModelSha256)
  }
  if (actualLabelsSha256 !== manifest.assets.labels.sha256) {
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

function validateLabelCoverage() {
  const lines = readFileSync(LABELS_PATH, 'utf8').replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  const labelRows = lines.slice(1).map(parseCsvRow)
  const available = new Set(labelRows.map(row => row[2]).filter(Boolean))
  const groups = Object.fromEntries(GROUPS.map(group => {
    const matched = GROUP_LABELS[group].filter(label => available.has(label))
    const missing = GROUP_LABELS[group].filter(label => !available.has(label))
    return [group, { matched, missing }]
  }))
  const emptyGroups = Object.entries(groups).filter(([, value]) => value.matched.length === 0).map(([group]) => group)
  if (emptyGroups.length) throw new Error('no model labels matched required groups: ' + emptyGroups.join(', '))
  return { labelCount: available.size, groups }
}

function requireRuntime() {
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
  const runtimeLock = readJson(join(RUNTIME_DIR, 'package-lock.json'))
  const runtimeLockEntry = runtimeLock.packages?.['node_modules/sherpa-onnx-node']
  const nativeLockEntry = runtimeLock.packages?.['node_modules/sherpa-onnx-win-x64']
  if (runtimeLockEntry?.integrity !== EXPECTED_RUNTIME_INTEGRITY) {
    throw new Error('sherpa-onnx-node tarball integrity does not match the DSH Host lockfile')
  }
  if (nativeLockEntry?.integrity !== EXPECTED_WINDOWS_NATIVE_INTEGRITY) {
    throw new Error('sherpa-onnx-win-x64 tarball integrity does not match the DSH Host lockfile')
  }
  const localRequire = createRequire(join(RUNTIME_DIR, 'package.json'))
  const sherpa = localRequire('sherpa-onnx-node')
  return sherpa
}

function createTagger(sherpa, threads) {
  return new sherpa.AudioTagging({
    model: {
      zipformer: { model: MODEL_PATH },
      numThreads: threads,
      debug: false,
    },
    labels: LABELS_PATH,
  })
}

function qualityOf(samples, sampleRate) {
  let sum = 0
  let peak = 0
  let clipped = 0
  for (const sample of samples) {
    const value = Math.abs(sample)
    if (value > peak) peak = value
    if (value >= 0.985) clipped += 1
    sum += sample * sample
  }
  const rms = Math.sqrt(sum / Math.max(1, samples.length))
  const dbfs = rms > 0 ? 20 * Math.log10(rms) : -Infinity
  const duration = samples.length / sampleRate
  const clippedRatio = clipped / Math.max(1, samples.length)
  const reasons = []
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
  }
}

function scoreGroups(events) {
  const byName = new Map(events.map(event => [event.name, Number(event.prob)]))
  const scores = {}
  for (const [group, labels] of Object.entries(GROUP_LABELS)) {
    scores[group] = Number(Math.max(0, ...labels.map(label => byName.get(label) || 0)).toFixed(8))
  }
  return scores
}

function computeOne(tagger, sherpa, samples, sampleRate) {
  const stream = tagger.createStream()
  stream.acceptWaveform({ sampleRate, samples })
  return tagger.compute(stream, -1)
}

function percentile(values, fraction) {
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

function calibrateThreshold(rows, group) {
  const samples = rows.filter(row => row.split === 'calibration' && row.quality.ok)
  const positives = samples.filter(row => groupIsExpected(row, group)).length
  const negatives = samples.length - positives
  if (positives < 3 || negatives < 6) {
    return { threshold: null, reason: 'insufficient-calibration-support', positives, negatives }
  }
  const candidates = [...new Set(samples.map(row => row.scores[group]))].sort((a, b) => a - b)
  candidates.push(1.000001)
  let best = null
  for (const threshold of candidates) {
    let tp = 0
    let fp = 0
    let fn = 0
    for (const row of samples) {
      const predicted = row.scores[group] >= threshold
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
    ? { threshold: Number(best.threshold.toFixed(8)), calibrationPrecision: Number(best.precision.toFixed(4)), calibrationRecall: Number(best.recall.toFixed(4)), positives, negatives, rule: 'exploratory-only highest-recall threshold with calibration precision >= ' + EXPLORATORY_CALIBRATION_PRECISION_FLOOR }
    : { threshold: null, reason: 'no-threshold-meets-exploratory-calibration-precision-floor', positives, negatives }
}

function precisionRecallAreas(rows, group) {
  const samples = rows.filter(row => row.quality.ok)
  const positiveCount = samples.filter(row => groupIsExpected(row, group)).length
  if (positiveCount === 0 || positiveCount === samples.length) {
    return { prAuc: null, averagePrecision: null, positiveCount, negativeCount: samples.length - positiveCount }
  }
  const sorted = [...samples].sort((a, b) => b.scores[group] - a.scores[group])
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
    negativeCount: samples.length - positiveCount,
  }
}

function evaluate(rows, thresholds) {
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
      const predicted = row.quality.ok && threshold !== null && threshold !== undefined && row.scores[group] >= threshold
      if (predicted && expected) tp += 1
      else if (predicted && !expected) fp += 1
      else if (!predicted && expected) fn += 1
      else tn += 1
    }
    const precision = tp + fp ? tp / (tp + fp) : 0
    const recall = tp + fn ? tp / (tp + fn) : 0
    const falsePositiveRate = fp + tn ? fp / (fp + tn) : 0
    const falseNegativeRate = fn + tp ? fn / (fn + tp) : 0
    const confidenceRows = testRows.filter(row => row.quality.ok)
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
      rankingSupport: { positives: ranking.positiveCount, negatives: ranking.negativeCount },
      precision: Number(precision.toFixed(4)),
      recall: Number(recall.toFixed(4)),
      falsePositiveRate: Number(falsePositiveRate.toFixed(4)),
      falseNegativeRate: Number(falseNegativeRate.toFixed(4)),
      f1: Number((precision + recall ? 2 * precision * recall / (precision + recall) : 0).toFixed(4)),
      brierScore: confidenceRows.length ? Number((brierSum / confidenceRows.length).toFixed(6)) : null,
      expectedCalibrationError: ece === null ? null : Number(ece.toFixed(6)),
      testConfidenceSupport: confidenceRows.length,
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
    return !GROUPS.some(group => thresholds[group]?.threshold !== null && thresholds[group]?.threshold !== undefined && row.scores[group] >= thresholds[group].threshold)
  })
  const weakMusic = testRows.filter(row => row.scenario === 'weak-background-music')
  const weakMusicByDb = {}
  for (const db of [-12, -18, -24, -30, -36]) {
    const subset = weakMusic.filter(row => row.musicToBackgroundDb === db)
    const threshold = thresholds.music?.threshold
    const detected = subset.filter(row => threshold !== null && threshold !== undefined && row.quality.ok && row.scores.music >= threshold).length
    const missed = subset.length - detected
    weakMusicByDb[String(db)] = {
      detected,
      missed,
      total: subset.length,
      recall: subset.length ? Number((detected / subset.length).toFixed(4)) : null,
      missRate: subset.length ? Number((missed / subset.length).toFixed(4)) : null,
    }
  }
  const multiLabelRows = testRows.filter(row => expectedGroups(row).length > 1 && row.quality.ok)
  const multiLabelBothDetected = multiLabelRows.filter(row => expectedGroups(row).every(group => {
    const threshold = thresholds[group]?.threshold
    return threshold !== null && threshold !== undefined && row.scores[group] >= threshold
  })).length
  return {
    perGroup: metrics,
    unknown: {
      evaluated: unknownRows.length,
      rejectedOrUnknown: unknownRejected.length,
      rejectionRate: unknownRows.length ? Number((unknownRejected.length / unknownRows.length).toFixed(4)) : null,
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

async function worker(threads) {
  assertWindowsX64()
  verifyAssets()
  const labelCoverage = validateLabelCoverage()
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
  const results = []
  const latencies = []
  const cpuSamples = []
  let peakRssBytes = process.memoryUsage().rss

  const warm = sherpa.readWave(rows.find(row => row.id === 'wind-test-01').file)
  computeOne(tagger, sherpa, warm.samples, warm.sampleRate)

  for (const row of rows) {
    const decodeStart = process.hrtime.bigint()
    const wave = sherpa.readWave(row.file)
    const decodeMs = Number(process.hrtime.bigint() - decodeStart) / 1e6
    const quality = qualityOf(wave.samples, wave.sampleRate)
    const cpuBefore = process.cpuUsage()
    const start = process.hrtime.bigint()
    const events = computeOne(tagger, sherpa, wave.samples, wave.sampleRate)
    const computeMs = Number(process.hrtime.bigint() - start) / 1e6
    const cpu = process.cpuUsage(cpuBefore)
    const cpuMs = (cpu.user + cpu.system) / 1000
    const rss = process.memoryUsage().rss
    peakRssBytes = Math.max(peakRssBytes, rss)
    latencies.push(computeMs)
    cpuSamples.push({ wallMs: computeMs, cpuMs })
    results.push({
      id: row.id,
      split: row.split,
      scenario: row.scenario,
      expectedLabels: row.expectedLabels,
      durationSeconds: row.durationSeconds,
      musicToBackgroundDb: row.musicToBackgroundDb ?? null,
      quality,
      decodeMs: Number(decodeMs.toFixed(3)),
      computeMs: Number(computeMs.toFixed(3)),
      cpuMs: Number(cpuMs.toFixed(3)),
      rtf: Number((computeMs / Math.max(0.001, row.durationSeconds)).toFixed(5)),
      rssBytes: rss,
      scores: scoreGroups(events),
      events: events.map(event => ({ index: event.index, name: event.name, prob: Number(event.prob) })),
    })
  }

  const referenceRow = rows.find(row => row.id === 'wind-test-01')
  const referenceWave = sherpa.readWave(referenceRow.file)
  const repeatedLatencies = []
  const repeatedRss = []
  const repeatCpuBefore = process.cpuUsage()
  const repeatWallStart = process.hrtime.bigint()
  for (let i = 0; i < 20; i += 1) {
    const begin = process.hrtime.bigint()
    computeOne(tagger, sherpa, referenceWave.samples, referenceWave.sampleRate)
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
      const events = computeOne(tagger, sherpa, segment, wave.sampleRate)
      const computeMs = Number(process.hrtime.bigint() - windowStart) / 1e6
      const windowCpu = process.cpuUsage(windowCpuBefore)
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
        scores: scoreGroups(events),
      })
    }
  }
  const totalComputeMs = latencies.reduce((sum, value) => sum + value, 0) + repeatedLatencies.reduce((sum, value) => sum + value, 0)
  const totalCpuMs = cpuSamples.reduce((sum, value) => sum + value.cpuMs, 0) + repeatCpuMs
  const totalWallMs = totalComputeMs
  const maxRssRaw = process.resourceUsage().maxRSS
  const maxRssBytes = platform() === 'win32' ? maxRssRaw : maxRssRaw * 1024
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
    timing: {
      moduleLoadMs: Number(moduleLoadMs.toFixed(3)),
      modelInitMs: Number(modelInitMs.toFixed(3)),
      coldStartTotalMs: Number((moduleLoadMs + modelInitMs).toFixed(3)),
      datasetComputeP50Ms: percentile(latencies, 0.5),
      datasetComputeP95Ms: percentile(latencies, 0.95),
      repeated10sP50Ms: percentile(repeatedLatencies, 0.5),
      repeated10sP95Ms: percentile(repeatedLatencies, 0.95),
      repeated10sRtfP50: Number((percentile(repeatedLatencies, 0.5) / referenceRow.durationSeconds).toFixed(5)),
      repeated10sRtfP95: Number((percentile(repeatedLatencies, 0.95) / referenceRow.durationSeconds).toFixed(5)),
      repeated20WallMs: Number(repeatWallMs.toFixed(3)),
    },
    resources: {
      currentRssBytes: process.memoryUsage().rss,
      peakSampledRssBytes: peakRssBytes,
      processMaxRssBytes: maxRssBytes,
      processMaxRssRaw: maxRssRaw,
      processMaxRssUnit: platform() === 'win32' ? 'bytes' : 'kilobytes',
      computeCpuMs: Number(totalCpuMs.toFixed(3)),
      computeWallMs: Number(totalWallMs.toFixed(3)),
      cpuSingleCoreEquivalentPercent: totalWallMs ? Number((totalCpuMs / totalWallMs * 100).toFixed(2)) : null,
      cpuMachineNormalizedPercent: totalWallMs ? Number((totalCpuMs / totalWallMs / cpus().length * 100).toFixed(2)) : null,
      repeatedRssGrowthBytes: repeatedRss.length ? repeatedRss[repeatedRss.length - 1] - repeatedRss[0] : null,
      repeatedRssSamplesBytes: repeatedRss,
    },
    durationCoverage: durationRows.map(row => ({
      id: row.id,
      durationSeconds: row.durationSeconds,
      quality: row.quality,
      scores: row.scores,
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
    computeOne(tagger, sherpa, check.samples, check.sampleRate)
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
    environment: workerResults[0].environment,
    storage: {
      modelDirectoryBytes: directoryBytes(MODEL_DIR),
      runtimeDirectoryBytes: directoryBytes(RUNTIME_DIR),
      audioDirectoryBytes: directoryBytes(AUDIO_DIR),
    },
    dataset: {
      total: dataset.rows.length,
      calibration: dataset.rows.filter(row => row.split === 'calibration').length,
      test: dataset.rows.filter(row => row.split === 'test').length,
      support: dataset.rows.filter(row => row.split === 'support').length,
      naturalFieldRecordings: dataset.rows.filter(row => row.isFieldRecording === true).length,
      ownerSuppliedAudioRows: dataset.rows.filter(row => row.ownerSupplied === true).length,
      thirdPartyAudioDownloaded: false,
      speechPositiveRows: dataset.rows.filter(row => row.expectedLabels.includes('speech')).length,
      locallyGeneratedSpeechRows: dataset.rows.filter(row => row.scenario === 'windows-sapi-locally-generated-speech').length,
      syntheticOriginalMusicRows: dataset.rows.filter(row => row.expectedLabels.includes('music') && row.syntheticOriginal === true && row.scenario !== 'weak-background-music').length,
      ownerSuppliedMusicRows: dataset.rows.filter(row => row.ownerSupplied === true && row.expectedLabels.includes('music')).length,
    },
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
      cpuSingleCoreEquivalentPercent: result.resources.cpuSingleCoreEquivalentPercent,
      cpuMachineNormalizedPercent: result.resources.cpuMachineNormalizedPercent,
      repeatedRssGrowthBytes: result.resources.repeatedRssGrowthBytes,
      errorRecovery: result.errorRecovery,
    })),
    cancellation,
    limits: [
      dataset.naturalFieldRecordings === 0
        ? 'No natural field recordings are included; synthetic stimuli do not establish field generalization.'
        : 'Includes ' + dataset.naturalFieldRecordings + ' owner-declared natural field recording rows; their human labels and provenance remain owner-attested.',
      dataset.ownerSuppliedAudioRows === 0
        ? 'No owner-supplied local audio rows are included in this run.'
        : 'Includes ' + dataset.ownerSuppliedAudioRows + ' owner-supplied local audio rows; source WAVs remain local and are not uploaded.',
      'No negative music conclusion is emitted. A low Music score remains unknown.',
      process.env.GITHUB_ACTIONS === 'true'
        ? 'This run uses a GitHub-hosted Windows environment, not the owner workstation.'
        : 'This run uses a local Windows workstation; the harness does not independently verify the operator identity.',
      'No cooperative cancellation API is exposed by the tested synchronous Node AudioTagging wrapper; only worker-process hard termination is exercised.',
      'No production integration, Bilibili access, external audio transfer, paid API, or additional model runtime is used.',
    ],
  }
  writeFileSync(join(RESULTS_DIR, 'summary.json'), JSON.stringify(summary, null, 2) + '\n')

  const csv = ['threads,id,split,scenario,duration_seconds,quality_ok,quality_reasons,expected_labels,wind,rain,water,speech,music,other,compute_ms,cpu_ms,rtf']
  for (const result of workerResults) {
    for (const row of result.rows) {
      csv.push([
        result.threads, row.id, row.split, row.scenario, row.durationSeconds, row.quality.ok,
        '"' + row.quality.reasons.join(';') + '"',
        '"' + row.expectedLabels.join(';') + '"',
        row.scores.wind, row.scores.rain, row.scores.water, row.scores.speech, row.scores.music, row.scores.other,
        row.computeMs, row.cpuMs, row.rtf,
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

if (process.argv[2] === '--worker') {
  await worker(Number(process.argv[3]))
} else if (process.argv[2] === '--cancel-worker') {
  assertWindowsX64()
  verifyAssets()
  const sherpa = requireRuntime()
  const tagger = createTagger(sherpa, 1)
  const wave = sherpa.readWave(join(AUDIO_DIR, 'cancel-60s.wav'))
  process.stdout.write('READY\n')
  const events = computeOne(tagger, sherpa, wave.samples, wave.sampleRate)
  process.stdout.write('DONE ' + events.length + '\n')
} else {
  await main()
}
