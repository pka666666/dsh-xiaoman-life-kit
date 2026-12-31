// R4-H05-R5-R2 isolated adapter tests.
// Covers the revised code against independent acceptance F1-F8:
//   - PR #48 aligned threshold rule (quality.ok filter, precision floor, ties -> lowest threshold)
//   - strict score/manifest/metadata/coverage validation and corrected RTF/window duration
//   - runner argument/manifest validation + rotation/timeout/reclamation via fake worker
//   - real PR #45 contract fixtures (pinned SHA-256) + forged worker result rejection
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import {
  CANDIDATES, DescriptorError, resolveCandidate, buildModelConfig, LABELS_SHA256,
} from '../scripts/h05-r5/model-descriptors.mjs'
import {
  parseArgs, parseBlindManifest, validateBlindManifestObject, planWindows, estimatePlannedWindows,
  parseThreadList, parseCandidateList, runCoordinator, MEASURED_CANDIDATE_IDS,
} from '../scripts/h05-r5/run-compare.mjs'
import {
  EvaluationInputError, averagePrecision, calibrateThreshold, fitThreshold,
  confusion, evaluate, validateScoreFile, validateTruth, verifyManifestAudio,
} from '../scripts/h05-r5/evaluate-blind.mjs'
import {
  createAcousticProducer, validateWorkerResult, computeBindingDigest, computeScoresDigest,
  TicketRejected, EVIDENCE_KEYS, EVIDENCE_WRAPPER_KEYS,
} from '../scripts/h05-r5/ticket-binding.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const PR45 = join(HERE, 'fixtures', 'h05-r5', 'pr45-f1362d74')
const { buildLivePassiveObservation, createLivePassiveObservationPort } = await import(
  new URL('./fixtures/h05-r5/pr45-f1362d74/life-passive-observation-source.mjs', import.meta.url)
)
const { agreementScope } = await import(
  new URL('./fixtures/h05-r5/pr45-f1362d74/life-agreement-kernel.mjs', import.meta.url)
)

const sha256 = (data) => createHash('sha256').update(data).digest('hex')
const tmp = (t, prefix = 'h05-r5-r2-') => {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

// ---------- descriptors (unchanged pins) ----------
test('descriptors: every measured candidate pins a full model SHA and reuses the shared AudioSet label index', () => {
  assert.equal(LABELS_SHA256, 'cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429')
  assert.deepEqual([...MEASURED_CANDIDATE_IDS].sort(), ['ced-mini-int8', 'ced-small-int8', 'ced-tiny-int8', 'zipformer-small-int8'])
  for (const id of MEASURED_CANDIDATE_IDS) {
    const d = CANDIDATES[id]
    assert.match(d.modelSha256, /^[0-9a-f]{64}$/)
    assert.ok(d.modelBytes > 0)
  }
  assert.throws(() => parseCandidateList('ced-base-int8'), /not measured\/authorized/)
})

test('descriptors: zipformer uses object config, ced uses string path; both stay on runtime 1.13.8', () => {
  const z = buildModelConfig('zipformer-small-int8', 'C:/m/model.onnx', 2)
  assert.equal(z.model.zipformer.model, 'C:/m/model.onnx')
  assert.equal(z.model.numThreads, 2)
  assert.equal(z.model.debug, false)
  const c = buildModelConfig('ced-mini-int8', 'C:/m/model.onnx', 4)
  assert.equal(c.model.ced, 'C:/m/model.onnx')
  assert.equal(c.model.numThreads, 4)
  assert.equal(c.model.debug, false)
})

test('descriptors: resolveCandidate refuses a model whose bytes do not match the pin', (t) => {
  const dir = tmp(t)
  mkdirSync(join(dir, 'ced-mini-int8'))
  writeFileSync(join(dir, 'ced-mini-int8', 'model.int8.onnx'), 'not the real model')
  assert.throws(() => resolveCandidate('ced-mini-int8', dir), DescriptorError)
})

// ---------- runner argument + manifest allowlist ----------
test('run-compare: blind manifest uses a strict allowlist and rejects empty/bad/duplicate/extra rows', () => {
  const base = { schema: 'h05-r5.blind-input.v1', rows: [{ blindId: 'ID1', file: 'a.wav', sha256: 'a'.repeat(64), durationMs: 10000 }] }
  assert.equal(validateBlindManifestObject(base).rows.length, 1)
  for (const extra of [{ split: 'test' }, { expectedLabels: ['music'] }, { truth: true }, { scenario: 'x' }, { db: -12 }, { note: 'x' }]) {
    const bad = { ...base, rows: [{ ...base.rows[0], ...extra }] }
    assert.throws(() => validateBlindManifestObject(bad), /disallowed field/)
  }
  assert.throws(() => validateBlindManifestObject({ ...base, rows: [] }), /empty-blind-manifest/)
  assert.throws(() => validateBlindManifestObject({ ...base, extraTop: 1 }), /disallowed top-level field/)
  assert.throws(() => validateBlindManifestObject({ ...base, rows: [base.rows[0], base.rows[0]] }), /duplicate blindId/)
  assert.throws(() => validateBlindManifestObject({ ...base, rows: [{ ...base.rows[0], sha256: 'A'.repeat(64) }] }), /invalid sha256/)
  assert.throws(() => validateBlindManifestObject({ ...base, rows: [{ ...base.rows[0], sha256: 'abc' }] }), /invalid sha256/)
  assert.throws(() => validateBlindManifestObject({ ...base, rows: [{ ...base.rows[0], durationMs: 0 }] }), /invalid durationMs/)
  assert.throws(() => validateBlindManifestObject({ ...base, rows: [{ ...base.rows[0], durationMs: '10000' }] }), /invalid durationMs/)
  assert.throws(() => validateBlindManifestObject({ ...base, rows: [{ blindId: 'ID1', file: 'a.wav', sha256: 'a'.repeat(64) }] }), /missing durationMs/)
  assert.throws(() => validateBlindManifestObject({ ...base, rows: [{ ...base.rows[0], blindId: 'bad id' }] }), /invalid blindId/)
  assert.throws(() => validateBlindManifestObject({ ...base, schema: 'other' }), /schema/)
  assert.throws(() => validateBlindManifestObject(null), /JSON object/)
})

test('run-compare: parseArgs validates threads, TTL, call budget, window seconds and missing values', () => {
  const ok = parseArgs(['--manifest', 'm.json', '--model-dir', 'm', '--runtime-dir', 'r', '--out', 'o', '--threads', '1,2,4', '--window-seconds', '5', '--max-calls-per-worker', '2000', '--worker-ttl-seconds', '0.5'])
  assert.deepEqual(parseThreadList(ok.threads), [1, 2, 4])
  assert.equal(ok.windowSeconds, 5)
  assert.equal(ok.maxCallsPerWorker, 2000)
  assert.equal(ok.workerTtlSeconds, 0.5)
  for (const bad of [
    ['--threads', 'abc'], ['--threads', '0'], ['--threads', '-1'], ['--threads', '1,1'], ['--threads', '1,'], ['--threads', '65'],
    ['--window-seconds', '7'], ['--window-seconds', 'abc'],
    ['--max-calls-per-worker', '0'], ['--max-calls-per-worker', '-5'], ['--max-calls-per-worker', 'abc'], ['--max-calls-per-worker', '1.5'],
    ['--worker-ttl-seconds', '0'], ['--worker-ttl-seconds', '-1'], ['--worker-ttl-seconds', 'abc'], ['--worker-ttl-seconds', '4000'],
    ['--candidates', ''], ['--candidates', 'nope'], ['--candidates', 'ced-mini-int8,ced-mini-int8'],
    ['--unknown', '1'], ['--threads'], ['--window-seconds', '--worker-ttl-seconds', '5'],
  ]) {
    assert.throws(() => parseArgs(bad), Error, JSON.stringify(bad).slice(0, 200))
  }
  assert.throws(() => parseThreadList('abc'), /threads/)
})

test('run-compare: 50% hop windows, short audio partial window, tail overlap window, planned call estimate', () => {
  assert.deepEqual(planWindows(160000, 10), [{ start: 0, end: 160000, partial: false }])
  assert.deepEqual(planWindows(160000, 5), [
    { start: 0, end: 80000, partial: false },
    { start: 40000, end: 120000, partial: false },
    { start: 80000, end: 160000, partial: false },
  ])
  assert.equal(planWindows(160000, 2).length, 9)
  assert.deepEqual(planWindows(144000, 5), [
    { start: 0, end: 80000, partial: false },
    { start: 40000, end: 120000, partial: false },
    { start: 64000, end: 144000, partial: false, tailOverlap: true },
  ])
  assert.deepEqual(planWindows(8000, 10), [{ start: 0, end: 8000, partial: true }])
  assert.equal(estimatePlannedWindows([{ durationMs: 10000 }, { durationMs: 5000 }], 5), 4)
  assert.equal(estimatePlannedWindows([{ durationMs: 10000 }], 2), 9)
})

// ---------- evaluator: PR #48 aligned rule ----------
test('evaluate-blind: AP uses PR #48 tie-group definition', () => {
  assert.equal(averagePrecision([0.9, 0.8, 0.1], [true, false, true]), 0.833333)
  // Tied positive/negative at the same score form ONE step (both counted before precision).
  assert.equal(averagePrecision([0.5, 0.5], [true, false]), 0.5)
  assert.equal(averagePrecision([0.5, 0.5, 0.2], [true, false, true]), 0.583333)
  assert.equal(averagePrecision([0.1, 0.2], [false, false]), null)
})

test('evaluate-blind: threshold rule honours precision floor, insufficient support and lowest threshold on same recall', () => {
  const mk = (scores, truths, qualityOk = true) => scores.map((s, i) => ({ scores: { music: s }, truth: { music: truths[i] }, qualityOk }))
  // 9 positives at 0.9, 1 negative at 0.85, 10 negatives at 0.1:
  // thresholds 0.9 and 0.85 both reach recall 1.0; 0.85 keeps precision 9/10 = 0.90.
  // R5 picked the HIGHEST (0.9); PR #48 rule requires the LOWEST qualifying (0.85).
  const rows = mk(
    [...Array(9).fill(0.9), 0.85, ...Array(10).fill(0.1)],
    [...Array(9).fill(true), false, ...Array(10).fill(false)],
  )
  const fit = calibrateThreshold(rows, 'music')
  assert.equal(fit.threshold, 0.85)
  assert.equal(fit.calibrationPrecision, 0.9)
  assert.equal(fit.calibrationRecall, 1)
  assert.equal(fitThreshold(rows, 'music'), 0.85)
  // precision exactly 0.90 qualifies, and the lower threshold with the same recall is chosen.
  const exact = mk([...Array(9).fill(0.8), ...Array(10).fill(0.1), 0.7], [...Array(9).fill(true), ...Array(10).fill(false), false])
  const exactFit = calibrateThreshold(exact, 'music')
  assert.equal(exactFit.threshold, 0.7)
  assert.equal(exactFit.calibrationPrecision, 0.9)
  // insufficient calibration support.
  const tiny = mk([0.9, 0.8, 0.1, 0.05, 0.04, 0.03, 0.02], [true, true, false, false, false, false, false])
  const noSupport = calibrateThreshold(tiny, 'music')
  assert.equal(noSupport.threshold, null)
  assert.equal(noSupport.reason, 'insufficient-calibration-support')
  // no threshold meets precision floor: every threshold with tp>0 includes at least one negative.
  const noisy = mk([0.5, 0.4, 0.3, 0.2, 0.9, 0.8, 0.7, 0.6, 0.55, 0.5], [true, true, true, true, false, false, false, false, false, false])
  const none = calibrateThreshold(noisy, 'music')
  assert.equal(none.threshold, null)
  assert.match(none.reason, /no-threshold/)
})

test('evaluate-blind: null threshold confusion counts all quality-ok rows as not predicted', () => {
  const rows = [{ scores: { music: 0.2 }, truth: { music: true } }, { scores: { music: 0.3 }, truth: { music: false } }]
  assert.deepEqual(confusion(rows, 'music', null), {
    threshold: null, predictedPositive: 0, tp: 0, fp: 0, fn: 1, tn: 1, unknown: 0,
    precision: null, recall: 0, f1: 0,
  })
})

// ---------- synthetic fixture for full evaluate() ----------
function labelUniverse() {
  const labels = Array(527).fill('Unused').map((_, i) => 'Unused-' + i)
  labels[0] = 'Wind'; labels[1] = 'Rain'; labels[2] = 'Stream'; labels[3] = 'Speech'; labels[4] = 'Music'; labels[5] = 'Typing'
  return labels
}

function makeFixture(t, { windowSeconds = 10, candidate = 'ced-mini-int8', threads = 1, rows }) {
  const dir = tmp(t)
  const labels = labelUniverse()
  const tag = `${candidate}-t${threads}-w${windowSeconds}`
  const lines = []
  const truthRows = []
  const manifestRows = []
  for (const r of rows) {
    const sampleCount = r.sampleCount ?? 16000
    const full = Array(527).fill(0.001)
    full[0] = r.scores?.wind ?? 0.002
    full[1] = r.scores?.rain ?? 0.002
    full[2] = r.scores?.water ?? 0.002
    full[3] = r.scores?.speech ?? 0.002
    full[4] = r.scores?.music ?? 0.002
    full[5] = r.scores?.other ?? 0.002
    const groups = { wind: full[0], rain: full[1], water: full[2], speech: full[3], music: full[4], other: full[5] }
    const qualityOk = r.qualityOk !== false
    const windows = planWindows(sampleCount, windowSeconds).map(w => ({
      ...w, durationSeconds: Number(((w.end - w.start) / 16000).toFixed(6)), computeMs: r.computeMs ?? 100,
      rtf: Number(((r.computeMs ?? 100) / 1000 / ((w.end - w.start) / 16000)).toFixed(7)),
      full: r.fullOverride ?? full,
      groups: {
        scores: r.groupOverride ?? groups, scoreStatus: {}, unknownScoreGroups: [],
        returnedEventCount: r.returnedEventCount ?? 527, topKTruncated: false, completeClassScores: true,
      },
    }))
    lines.push({
      blindId: r.blindId, candidate: r.metaCandidate ?? candidate, threads: r.metaThreads ?? threads,
      windowSeconds: r.metaWindowSeconds ?? windowSeconds,
      quality: { ok: qualityOk, reasons: qualityOk ? [] : (r.reasons ?? ['synthetic-reject']), durationSeconds: Number((sampleCount / 16000).toFixed(3)) },
      sampleCount, windows,
      rss: r.rss ?? 100 * 1024 * 1024, rssAfterGc: r.rss === undefined ? 100 * 1024 * 1024 : null,
    })
    truthRows.push({
      blindId: r.blindId, split: r.split, expectedLabels: r.expectedLabels ?? [],
      scenario: r.scenario ?? 'synthetic-test', musicToBackgroundDb: r.db ?? null,
    })
    manifestRows.push({ blindId: r.blindId, file: join(dir, r.blindId + '.wav'), sha256: 'a'.repeat(64), durationMs: Number((sampleCount / 16).toFixed(3)) })
  }
  const jsonl = lines.map(l => JSON.stringify(l)).join('\n') + '\n'
  writeFileSync(join(dir, `scores-${tag}.jsonl`), jsonl)
  return { dir, labels, tag, windowSeconds, truth: { rows: truthRows }, manifest: { schema: 'h05-r5.blind-input.v1', rows: manifestRows } }
}

function baseRows() {
  return [
    { blindId: 'c1', split: 'calibration', expectedLabels: ['music'], scores: { music: 0.90 } },
    { blindId: 'c2', split: 'calibration', expectedLabels: ['music'], scores: { music: 0.80 } },
    { blindId: 'c3', split: 'calibration', expectedLabels: ['music'], scores: { music: 0.70 } },
    { blindId: 'c4', split: 'calibration', expectedLabels: ['music'], scores: { music: 0.99 }, qualityOk: false },
    { blindId: 'c5', split: 'calibration', expectedLabels: [], scores: { music: 0.65 } },
    { blindId: 'c6', split: 'calibration', expectedLabels: [], scores: { music: 0.60 } },
    { blindId: 'c7', split: 'calibration', expectedLabels: [], scores: { music: 0.50 } },
    { blindId: 'c8', split: 'calibration', expectedLabels: [], scores: { music: 0.40 } },
    { blindId: 'c9', split: 'calibration', expectedLabels: [], scores: { music: 0.30 } },
    { blindId: 'c10', split: 'calibration', expectedLabels: [], scores: { music: 0.20 } },
    { blindId: 'c11', split: 'calibration', expectedLabels: [], scores: { music: 0.10 } },
    { blindId: 'c12', split: 'calibration', expectedLabels: [], scores: { music: 0.09 } },
    { blindId: 'c13', split: 'calibration', expectedLabels: [], scores: { music: 0.08 } },
    { blindId: 'c14', split: 'calibration', expectedLabels: [], scores: { music: 0.07 } },
    { blindId: 't1', split: 'test', expectedLabels: ['music'], scores: { music: 0.75 } },
    { blindId: 't2', split: 'test', expectedLabels: ['music'], scores: { music: 0.65 } },
    { blindId: 't3', split: 'test', expectedLabels: [], scores: { music: 0.71 } },
    { blindId: 't4', split: 'test', expectedLabels: [], scores: { music: 0.10 } },
    { blindId: 't5', split: 'test', expectedLabels: ['music'], scores: { music: 0.99 }, qualityOk: false },
  ]
}

function rewriteFirstLine(f, mutate) {
  const p = join(f.dir, `scores-${f.tag}.jsonl`)
  const lines = readFileSync(p, 'utf8').trim().split('\n')
  const first = JSON.parse(lines[0])
  mutate(first)
  lines[0] = JSON.stringify(first)
  writeFileSync(p, lines.join('\n') + '\n')
}

test('evaluate-blind: quality.ok filter, PR #48 threshold/AP, strict validation metadata and partial-window RTF', (t) => {
  const f = makeFixture(t, { windowSeconds: 10, rows: baseRows() })
  const e = evaluate({ scoresDir: f.dir, tag: f.tag, truth: f.truth, manifest: f.manifest, labelNames: f.labels })
  assert.equal(e.rows.cal, 14)
  assert.equal(e.rows.test, 5)
  assert.equal(e.rows.calQualityRejected, 1)
  assert.equal(e.rows.testQualityRejected, 1)
  assert.deepEqual(e.rows.testQualityRejectedScenarios, ['synthetic-test'])
  const m = e.groups.music
  assert.equal(m.thresholdCal, 0.7)
  assert.equal(m.calibration.calibrationPrecision, 1)
  assert.equal(m.calibration.calibrationRecall, 1)
  assert.equal(m.testSupport, 2) // t5 quality-rejected excluded
  assert.deepEqual(
    { tp: m.test.tp, fp: m.test.fp, fn: m.test.fn, tn: m.test.tn, unknown: m.test.unknown, precision: m.test.precision, recall: m.test.recall, f1: m.test.f1 },
    { tp: 1, fp: 1, fn: 1, tn: 1, unknown: 0, precision: 0.5, recall: 0.5, f1: 0.5 },
  )
  assert.equal(m.apTest, 0.833333)
  // 1 s audio at w10 is a flagged partial window; RTF must use the 1 s actual duration (100 ms -> 0.1), not 10 s.
  assert.equal(e.validation.coverage.partialWindows, 19)
  assert.equal(e.validation.coverage.complete, true)
  assert.equal(e.validation.groupMappingChecked, true)
  assert.equal(e.validation.fullScoresChecked, 19 * 527)
  assert.equal(e.rtf.p50, 0.1)
  assert.equal(e.rtf.nominalWindowSeconds, 10)
  assert.equal(e.computeMs.n, 19)
})

test('evaluate-blind: w5 window duration/RTF is computed from the actual 5 s window (not hardcoded 10000 ms)', (t) => {
  const rows = [
    { blindId: 'a', split: 'calibration', expectedLabels: [], scores: { music: 0.1 }, sampleCount: 80000, computeMs: 100 },
    { blindId: 'b', split: 'calibration', expectedLabels: [], scores: { music: 0.2 }, sampleCount: 40000, computeMs: 100 },
  ]
  const f = makeFixture(t, { windowSeconds: 5, rows })
  const v = validateScoreFile({ scoresDir: f.dir, tag: f.tag, truthById: validateTruth(f.truth), manifestById: null, labelNames: f.labels })
  const wA = v.lines.find(r => r.blindId === 'a').windows[0]
  const wB = v.lines.find(r => r.blindId === 'b').windows[0]
  assert.equal(wA.durationSeconds, 5)
  assert.equal(wA.rtf, 0.02) // 100 ms / 1000 / 5 s
  assert.equal(wB.durationSeconds, 2.5)
  assert.equal(wB.partial, true)
  assert.equal(wB.rtf, 0.04) // 100 ms / 1000 / 2.5 s
})

test('evaluate-blind: missing, duplicate, metadata, full-score, group-map, coverage and quality violations fail closed', (t) => {
  const mutateCases = [
    ['missing-blind-rows', (p) => { const lines = readFileSync(p, 'utf8').trim().split('\n'); writeFileSync(p, lines.slice(0, -1).join('\n') + '\n') }],
    ['duplicate-blind-id', (p) => { const lines = readFileSync(p, 'utf8').trim().split('\n'); writeFileSync(p, lines.join('\n') + '\n' + lines[0] + '\n') }],
    ['metadata-mismatch', null],
    ['full-scores-incomplete', null],
    ['full-scores-invalid', null],
    ['group-score-mismatch', null],
    ['incomplete-window-coverage', null],
    ['window-plan-mismatch', null],
    ['class-coverage-incomplete', null],
    ['group-score-invalid', null],
    ['quality-flag-inconsistent', null],
    ['sample-count-duration-mismatch', null],
    ['quality-duration-mismatch', null],
    ['rss-metric-invalid', null],
  ]
  const lineMutations = {
    'metadata-mismatch': (o) => { o.threads = 2 },
    'full-scores-incomplete': (o) => { o.windows[0].full = o.windows[0].full.slice(0, 526) },
    'full-scores-invalid': (o) => { o.windows[0].full[10] = 1.5 },
    'group-score-mismatch': (o) => { o.windows[0].groups.scores.music = 0.5 },
    'incomplete-window-coverage': (o) => { o.windows[0].skipped = 'worker-call-budget' },
    'window-plan-mismatch': (o) => { o.windows.push(JSON.parse(JSON.stringify(o.windows[0]))) },
    'class-coverage-incomplete': (o) => { o.windows[0].groups.returnedEventCount = 526; o.windows[0].groups.completeClassScores = false },
    'group-score-invalid': (o) => { o.windows[0].groups.scores.wind = null },
    'quality-flag-inconsistent': (o) => { o.quality.ok = !o.quality.ok },
    'sample-count-duration-mismatch': (o) => { o.sampleCount = 32000 },
    'quality-duration-mismatch': (o) => { o.quality.durationSeconds = 9.9 },
    'rss-metric-invalid': (o) => { o.rss = 0 },
  }
  for (const [expectedCode, fileMutation] of mutateCases) {
    const f = makeFixture(t, { windowSeconds: 10, rows: baseRows() })
    const p = join(f.dir, `scores-${f.tag}.jsonl`)
    if (fileMutation) fileMutation(p)
    else rewriteFirstLine(f, lineMutations[expectedCode])
    assert.throws(
      () => evaluate({ scoresDir: f.dir, tag: f.tag, truth: f.truth, manifest: f.manifest, labelNames: f.labels }),
      (err) => err instanceof EvaluationInputError && err.code === expectedCode,
      expectedCode,
    )
  }
})

test('evaluate-blind: manifest audio SHA-256 and WAV existence are strictly verified', (t) => {
  const dir = tmp(t)
  const wav = join(dir, 'a.wav')
  writeFileSync(wav, 'fake-audio-bytes')
  const good = { schema: 'h05-r5.blind-input.v1', rows: [{ blindId: 'ID1', file: wav, sha256: sha256('fake-audio-bytes'), durationMs: 1000 }] }
  assert.deepEqual(verifyManifestAudio(good), { rows: 1, sha256Verified: 1, mismatches: 0 })
  const tampered = { ...good, rows: [{ ...good.rows[0], sha256: 'b'.repeat(64) }] }
  assert.throws(() => verifyManifestAudio(tampered), (e) => e.code === 'audio-sha256-mismatch')
  const missing = { ...good, rows: [{ ...good.rows[0], file: join(dir, 'missing.wav') }] }
  assert.throws(() => verifyManifestAudio(missing), (e) => e.code === 'audio-file-missing')
})

// ---------- runner coordinator: rotation/timeout/reclamation via fake worker ----------
test('run-compare coordinator: complete run writes scores; timeout kills+reclaims, discards partial output; bad output is rejected', async (t) => {
  const dir = tmp(t)
  const manifestPath = join(dir, 'blind.json')
  const rows = [
    { blindId: 'R1', file: join(dir, 'r1.wav'), sha256: 'a'.repeat(64), durationMs: 10000 },
    { blindId: 'R2', file: join(dir, 'r2.wav'), sha256: 'b'.repeat(64), durationMs: 10000 },
  ]
  writeFileSync(manifestPath, JSON.stringify({ schema: 'h05-r5.blind-input.v1', rows }))
  const fakeWorker = join(dir, 'fake-worker.mjs')
  writeFileSync(fakeWorker, `
    import { readFileSync, writeFileSync } from 'node:fs'
    const job = JSON.parse(readFileSync(process.argv[process.argv.indexOf('--worker') + 1], 'utf8'))
    const mode = process.env.H05_FAKE_WORKER_MODE
    const line = row => JSON.stringify({ blindId: row.blindId, candidate: job.candidate, threads: job.threads, windowSeconds: job.windowSeconds, windows: [{ start: 0, end: 1 }] })
    if (mode === 'hang') {
      process.stdout.write(line(job.rows[0]) + '\\n')
      setTimeout(() => {}, 60000)
    } else if (mode === 'extra') {
      for (const row of job.rows) process.stdout.write(line(row) + '\\n')
      process.stdout.write(JSON.stringify({ blindId: 'EXTRA', candidate: job.candidate, threads: job.threads, windowSeconds: job.windowSeconds, windows: [{ start: 0, end: 1 }] }) + '\\n')
      writeFileSync(job.workerReportPath, JSON.stringify({ complete: true }))
    } else {
      for (const row of job.rows) process.stdout.write(line(row) + '\\n')
      writeFileSync(job.workerReportPath, JSON.stringify({ complete: true, calls: job.rows.length, maxRssBytes: 1234 }))
    }
  `)
  const baseOpts = { manifest: manifestPath, modelDir: dir, runtimeDir: dir, candidates: 'ced-mini-int8', threads: '1', windowSeconds: 10, maxCallsPerWorker: 100, workerTtlSeconds: 5 }
  t.after(() => { delete process.env.H05_FAKE_WORKER_MODE })
  process.env.H05_FAKE_WORKER_MODE = 'success'
  const outOk = join(dir, 'out-ok')
  const okSummary = await runCoordinator({ ...baseOpts, out: outOk }, { workerScript: fakeWorker, workerNodeArgs: [], waitAfterExitMs: 100 })
  assert.equal(okSummary.schema, 'h05-r5.compare-summary.v2')
  assert.equal(okSummary.runs.length, 1)
  assert.equal(okSummary.runs[0].complete, true)
  assert.equal(okSummary.runs[0].rowsScored, 2)
  assert.equal(okSummary.runs[0].pidGone, true)
  assert.equal(existsSync(join(outOk, 'scores-ced-mini-int8-t1-w10.jsonl')), true)
  assert.equal(readFileSync(join(outOk, 'scores-ced-mini-int8-t1-w10.jsonl'), 'utf8').trim().split('\n').length, 2)

  // hard timeout: worker killed, PID gone, partial line discarded, no score file.
  process.env.H05_FAKE_WORKER_MODE = 'hang'
  const outHang = join(dir, 'out-hang')
  const hangSummary = await runCoordinator({ ...baseOpts, out: outHang, workerTtlSeconds: 0.15 }, { workerScript: fakeWorker, workerNodeArgs: [], waitAfterExitMs: 200 })
  const h = hangSummary.runs[0]
  assert.equal(h.killedByTimeout, true)
  assert.equal(h.pidGone, true)
  assert.equal(h.complete, false)
  assert.equal(h.partialOutputDiscarded, true)
  assert.equal(h.rowsScored, 1)
  assert.equal(existsSync(join(outHang, 'scores-ced-mini-int8-t1-w10.jsonl')), false)

  // extra row -> rejected, no score file.
  process.env.H05_FAKE_WORKER_MODE = 'extra'
  const outExtra = join(dir, 'out-extra')
  const extraSummary = await runCoordinator({ ...baseOpts, out: outExtra }, { workerScript: fakeWorker, workerNodeArgs: [], waitAfterExitMs: 100 })
  assert.equal(extraSummary.runs[0].complete, false)
  assert.ok(extraSummary.runs[0].outputErrors.some(e => e.startsWith('extra-rows')))
  assert.equal(existsSync(join(outExtra, 'scores-ced-mini-int8-t1-w10.jsonl')), false)

  // preflight budget refusal (3 windows needed per 10 s row at w5; 2 rows -> 6 > 2).
  await assert.rejects(
    () => runCoordinator({ ...baseOpts, windowSeconds: 5, maxCallsPerWorker: 2, out: join(dir, 'out-budget') }, { workerScript: fakeWorker, workerNodeArgs: [] }),
    /below planned window count/,
  )
})

// ---------- ticket binding: real PR #45 contract + forgery prevention ----------
test('ticket: PR #45 fixture copies match pinned source commit SHA-256 (no production file changed)', () => {
  const pin = JSON.parse(readFileSync(join(PR45, 'PIN.json'), 'utf8'))
  assert.equal(pin.sourceCommit, 'f1362d746851f9726c258e7598504b3d868f2cfb')
  for (const [name, info] of Object.entries(pin.files)) {
    assert.equal(sha256(readFileSync(join(PR45, name))), info.sha256, name)
  }
})

function validScores(seed = 0.01) {
  return Array(527).fill(seed)
}
function workerResultFor(request, scores, extra = {}) {
  const result = {
    requestId: request.requestId, scores,
    complete: true, modelSha256: request.modelSha256, audioSha256: request.audioSha256,
    ...extra,
  }
  if (!('bindingDigest' in extra)) result.bindingDigest = computeBindingDigest(request.bindingToken, result)
  return result
}

test('ticket: real PR #45 wrapper shape accepted by buildLivePassiveObservation and beginEvidence/finish/record chain', async () => {
  assert.deepEqual(EVIDENCE_WRAPPER_KEYS, ['visual', 'acoustic'])
  assert.deepEqual(EVIDENCE_KEYS, ['basis', 'evidenceId', 'bvid', 'analyzer', 'sounds', 'musicPresent', 'observedAt'])
  const accountTag = 'a'.repeat(16)
  const binding = {
    accountTag, characterId: 't05-loop', ownerUid: '123456', ownerQQ: '789012',
    generation: 1, policyRevision: 1, channel: { getOwnerTransportGeneration: () => 1 },
  }
  const scope = agreementScope(binding)
  assert.ok(scope)
  const BV = 'BV1xx411c7mD'
  const proof = { ok: true, bvid: BV, depth: 'standard', frameCount: 3, source: 'decoded-public-video', firstAtMs: 0, lastAtMs: 2000, cid: 'c'.repeat(64) }
  let clockWall = new Date(2026, 11, 31, 12, 0, 0).getTime()
  let mono = 1000
  const ref = { agreementId: 'agreement-1', revision: 1 }
  const port = createLivePassiveObservationPort({
    getBinding: () => binding,
    runtime: { currentAgreementRef: () => ref, observe: () => ({ ok: true, retained: true, quiet: false }) },
    now: () => clockWall,
  })
  const finish = port.begin(accountTag, () => true)
  assert.equal(typeof finish, 'function')
  const seal = finish.beginEvidence()
  assert.equal(typeof seal, 'function')

  let sealCalls = 0
  const producer = createAcousticProducer({
    seal: (evidence) => { sealCalls += 1; return seal(evidence) },
    agreementRef: ref, bvid: BV, analyzer: 'local-acoustic-v1', visualSubjects: ['空站台'],
    clock: () => ({ wall: (clockWall += 5), mono: (mono += 10) }),
  })
  assert.equal(producer.ok, true)
  assert.equal(typeof producer.complete, 'undefined') // no raw workerResult promotion API
  assert.equal('bindingToken' in producer.ticket, false)

  const audioSha = '1'.repeat(64)
  const modelSha = '2'.repeat(64)
  const scores = validScores(0.02); scores[4] = 0.9
  const submitted = await producer.submit({
    runWorker: async (request) => workerResultFor(request, scores),
    audioSha256: audioSha, modelSha256: modelSha, currentAgreementRef: ref,
    sounds: ['rain'], musicPresent: null,
  })
  assert.equal(submitted.ok, true)
  assert.equal(submitted.simulationOnly, true)
  assert.equal(sealCalls, 1)
  assert.deepEqual(Object.keys(submitted.evidence).sort(), ['acoustic', 'visual'])
  assert.deepEqual(Object.keys(submitted.evidence.acoustic).sort(), [...EVIDENCE_KEYS].sort())
  assert.deepEqual(submitted.evidence.visual, { subjects: ['空站台'] })
  assert.equal(submitted.evidence.acoustic.basis, 'verified-acoustic')
  assert.match(submitted.evidence.acoustic.evidenceId, /^ev_[0-9a-f]{32}$/)
  assert.equal(submitted.evidence.acoustic.musicPresent, null)

  const built = buildLivePassiveObservation({
    scope, result: { ok: true, bvid: BV, title: '空站台 风声', subtitle: '风声', asr_transcript: '风声' },
    proof, evidence: submitted.evidence, now: () => clockWall,
  })
  assert.equal(built.ok, true)
  assert.equal(built.observation.audio.evidenceId, submitted.evidence.acoustic.evidenceId)

  const result = {
    ok: true, bvid: BV, title: '空站台 风声 无配乐', subtitle: '风声', asr_transcript: '风声',
    observationReceipt: { kind: 'fresh', phase: 'global', accountTag, bvid: BV },
  }
  assert.equal(finish(result, proof, submitted.evidence), true)
  const recorded = port.record(result, proof, accountTag, () => true)
  assert.equal(recorded.ok, true)
  assert.equal(recorded.retained, true)

  // Old R5 flat 7-key evidence is rejected by real #45.
  const flat = buildLivePassiveObservation({
    scope, result: { ok: true, bvid: BV }, proof,
    evidence: { ...submitted.evidence.acoustic }, now: () => clockWall,
  })
  assert.equal(flat.ok, false)

  // ticket single-use
  await assert.rejects(
    () => producer.submit({ runWorker: async () => { throw new Error('should not run') }, audioSha256: audioSha, modelSha256: modelSha, currentAgreementRef: ref, sounds: ['rain'], musicPresent: null }),
    (e) => e instanceof TicketRejected && e.reason === 'ticket-already-used',
  )
})

test('ticket: forged, tampered, replayed or reserved-field worker results are rejected before seal', async () => {
  const ref = { agreementId: 'agreement-1', revision: 1 }
  const audioSha = '3'.repeat(64)
  const modelSha = '4'.repeat(64)
  const makeProducer = (seal) => {
    let tick = 0
    return createAcousticProducer({
      seal, agreementRef: ref, bvid: 'BV1xx411c7mD', analyzer: 'local-acoustic-v1', visualSubjects: ['空站台'],
      clock: () => ({ wall: 1700000000000 + (++tick) * 10, mono: 100 + tick * 10 }),
    })
  }
  const submitArgs = (runWorker, extra = {}) => ({
    runWorker, audioSha256: audioSha, modelSha256: modelSha, currentAgreementRef: ref,
    sounds: ['rain'], musicPresent: true, ...extra,
  })

  let seals = 0
  // 1) fabricated result with no binding digest
  const p1 = await makeProducer(() => { seals += 1; return true })
  await assert.rejects(
    () => p1.submit(submitArgs(async (req) => ({ requestId: req.requestId, scores: validScores(), complete: true, modelSha256: req.modelSha256, audioSha256: req.audioSha256 }))),
    (e) => e.reason === 'worker-binding-digest-missing',
  )
  // 2) valid digest computed then scores tampered before validation
  const p2 = await makeProducer(() => { seals += 1; return true })
  await assert.rejects(
    () => p2.submit(submitArgs(async (req) => {
      const r = workerResultFor(req, validScores(0.01))
      r.scores[4] = 0.99
      return r
    })),
    (e) => e.reason === 'worker-binding-digest-mismatch',
  )
  // 3) worker claims reserved field musicPresent=false
  const p3 = await makeProducer(() => { seals += 1; return true })
  await assert.rejects(
    () => p3.submit(submitArgs(async (req) => workerResultFor(req, validScores(), { musicPresent: false }))),
    (e) => e.reason.includes('worker-claims-reserved-field:musicPresent'),
  )
  // 4) worker tries to widen evidence fields
  const p4 = await makeProducer(() => { seals += 1; return true })
  await assert.rejects(
    () => p4.submit(submitArgs(async (req) => workerResultFor(req, validScores(), { evidence: { acoustic: {} } }))),
    (e) => e.reason.includes('worker-claims-reserved-field:evidence'),
  )
  // 5) incomplete scores / out-of-range / non-complete
  for (const mutate of [
    (r) => { r.scores = r.scores.slice(0, 526); return r },
    (r) => { r.scores[0] = 1.5; return r },
    (r) => { r.complete = false; return r },
    (r) => { r.timedOut = true; return r },
  ]) {
    const p = await makeProducer(() => { seals += 1; return true })
    await assert.rejects(
      () => p.submit(submitArgs(async (req) => {
        const r = workerResultFor(req, validScores())
        mutate(r)
        if (r.bindingDigest) r.bindingDigest = computeBindingDigest(req.bindingToken, r)
        return r
      })),
      (e) => e instanceof TicketRejected,
    )
  }
  // 6) request-id / audio / model identity mismatch
  for (const [mutate, reason] of [
    [(r, req) => { r.requestId = 'f'.repeat(32); r.bindingDigest = computeBindingDigest(req.bindingToken, r); return r }, 'request-id-mismatch'],
    [(r, req) => { r.audioSha256 = '9'.repeat(64); r.bindingDigest = computeBindingDigest(req.bindingToken, r); return r }, 'audio-identity-mismatch'],
    [(r, req) => { r.modelSha256 = '9'.repeat(64); r.bindingDigest = computeBindingDigest(req.bindingToken, r); return r }, 'model-pin-mismatch'],
  ]) {
    const p = await makeProducer(() => { seals += 1; return true })
    await assert.rejects(
      () => p.submit(submitArgs(async (req) => mutate(workerResultFor(req, validScores()), req))),
      (e) => e.reason === reason,
    )
  }
  // 7) stale replay of a result from another ticket (different requestId + token)
  const p5 = await makeProducer(() => { seals += 1; return true })
  let captured
  const pCapture = await makeProducer(() => { seals += 1; return true })
  await pCapture.submit(submitArgs(async (req) => { captured = workerResultFor(req, validScores()); return captured }))
  await assert.rejects(
    () => p5.submit(submitArgs(async () => captured)),
    (e) => ['request-id-mismatch', 'worker-binding-digest-mismatch'].includes(e.reason),
  )
  // 8) musicPresent=false is refused before the worker runs
  const p6 = await makeProducer(() => { seals += 1; return true })
  await assert.rejects(
    () => p6.submit(submitArgs(async () => { throw new Error('must not run') }, { musicPresent: false })),
    (e) => e.reason === 'music-present-false-not-allowed',
  )
  // 9) agreement revision changed during worker computation
  const mutableRef = { agreementId: 'agreement-1', revision: 1 }
  const p7 = await makeProducer(() => { seals += 1; return true })
  await assert.rejects(
    () => p7.submit({
      runWorker: async (req) => { mutableRef.revision = 2; return workerResultFor(req, validScores()) },
      audioSha256: audioSha, modelSha256: modelSha, currentAgreementRef: () => mutableRef,
      sounds: ['rain'], musicPresent: null,
    }),
    (e) => e.reason === 'agreement-revision-changed',
  )
  // 10) same wall millisecond / monotonic non-progress cannot be proven -> rejected
  const p8 = createAcousticProducer({
    seal: () => { seals += 1; return true }, agreementRef: ref, bvid: 'BV1xx411c7mD', analyzer: 'local-acoustic-v1',
    visualSubjects: ['空站台'], clock: () => ({ wall: 1000, mono: 1 }),
  })
  await assert.rejects(
    () => p8.submit(submitArgs(async (req) => workerResultFor(req, validScores()))),
    (e) => e.reason === 'same-millisecond-unprovable' || e.reason === 'monotonic-order-unprovable',
  )
  // 11) rejecting seal is surfaced, never bypassed
  let clockN = 0
  const p9 = createAcousticProducer({
    seal: () => false, agreementRef: ref, bvid: 'BV1xx411c7mD', analyzer: 'local-acoustic-v1',
    visualSubjects: ['空站台'], clock: () => ({ wall: 1000 + (++clockN) * 10, mono: 10 + clockN * 10 }),
  })
  await assert.rejects(
    () => p9.submit(submitArgs(async (req) => workerResultFor(req, validScores()))),
    (e) => e.reason === 'seal-rejected-by-observation-source',
  )
  // none of the rejected paths above called seal; only pCapture did.
  assert.equal(seals, 1)
})

test('ticket: evidenceId changes with any score change; binding digest covers all 527 scores', async () => {
  const ref = { agreementId: 'agreement-1', revision: 1 }
  const audioSha = '5'.repeat(64), modelSha = '6'.repeat(64)
  const fixedToken = '7'.repeat(64), fixedRequest = '8'.repeat(32)
  const run = async (scores) => {
    let n = 0
    const producer = createAcousticProducer({
      seal: () => true, agreementRef: ref, bvid: 'BV1xx411c7mD', analyzer: 'local-acoustic-v1', visualSubjects: ['空站台'],
      clock: () => ({ wall: 1000 + (++n) * 10, mono: 10 + n * 10 }),
      requestId: fixedRequest, bindingToken: fixedToken,
    })
    return producer.submit({
      runWorker: async (req) => workerResultFor(req, scores), audioSha256: audioSha, modelSha256: modelSha,
      currentAgreementRef: ref, sounds: ['rain'], musicPresent: null,
    })
  }
  const a = await run(validScores(0.01))
  const b = await run(validScores(0.01))
  assert.equal(a.evidence.acoustic.evidenceId, b.evidence.acoustic.evidenceId)
  assert.equal(a.scoresDigest, computeScoresDigest(validScores(0.01)))
  const changed = validScores(0.01); changed[526] = 0.02
  const d = await run(changed)
  assert.notEqual(d.scoresDigest, a.scoresDigest)
  assert.notEqual(d.evidence.acoustic.evidenceId, a.evidence.acoustic.evidenceId)
  assert.notEqual(
    computeBindingDigest(fixedToken, { requestId: fixedRequest, audioSha256: audioSha, modelSha256: modelSha, scores: validScores(0.01) }),
    computeBindingDigest(fixedToken, { requestId: fixedRequest, audioSha256: audioSha, modelSha256: modelSha, scores: changed }),
  )
  assert.equal(validateWorkerResult({ requestId: fixedRequest, scores: validScores(), complete: true, modelSha256: modelSha, audioSha256: audioSha, bindingDigest: '9'.repeat(64) }), null)
})
