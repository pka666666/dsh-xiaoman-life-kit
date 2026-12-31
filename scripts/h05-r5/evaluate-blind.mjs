// R4-H05-R5-R2 blind evaluator (research-only, offline pure computation).
//
// Reads frozen score JSONL from run-compare.mjs plus a LOCAL truth file that the
// scoring worker never saw. Thresholds are fitted on `calibration` rows only and
// applied unchanged to `test` rows. AP is calibration-free ranking quality.
// `musicPresent=false` is never produced here: low music score => "not confirmed", not "absent".
//
// R2 revision (independent acceptance F1-F8):
//   - Strict input validation: complete 527-class scores, group mapping, sample counts,
//     duplicate IDs, missing/extra rows, window-plan/coverage, metadata and (when a
//     manifest is supplied) manifest duration + audio SHA-256 are verified before any
//     metric is emitted. Any violation fails closed with EvaluationInputError.
//   - Threshold rule aligned to the accepted PR #48 rule (only quality.ok rows;
//     calibration precision >= 0.90 with tp > 0; highest recall; same recall -> LOWEST
//     qualifying threshold; insufficient support -> null).
//   - AP uses PR #48's tie-group definition (averagePrecision in scripts/h05-r3).
//   - Test confusion/AP use quality.ok test rows only (same filter as calibration),
//     matching the independent acceptance h48Style reference.
//   - RTF is computed per window from actual window duration ((end-start)/sampleRate).

import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import {
  GROUP_LABELS, GROUPS as GROUP_NAMES, computeRtf, percentile,
} from '../h05-r3/run-benchmark.mjs'
import { planWindows, validateBlindManifestObject } from './run-compare.mjs'

export const GROUPS = GROUP_NAMES
export const PRECISION_FLOOR = 0.90
export const MIN_CAL_POSITIVES = 3
export const MIN_CAL_NEGATIVES = 6
export const LABEL_COUNT = 527
export const SAMPLE_RATE = 16000
// PR #48 dataset spells the water group as `stream`; keep the truth mapping explicit.
const TRUTH_ALIAS = { stream: 'water' }

export class EvaluationInputError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'EvaluationInputError'
    this.code = code
  }
}

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const round4 = (v) => (v === null || v === undefined ? null : Number(v.toFixed(4)))
const round6 = (v) => (v === null || v === undefined ? null : Number(v.toFixed(6)))
const round8 = (v) => Number(v.toFixed(8))

export function parseTag(tag) {
  const m = /^(.+)-t([1-9][0-9]*)-w(2|5|10)$/.exec(String(tag || ''))
  if (!m) throw new EvaluationInputError('invalid-tag', 'cannot parse evaluation tag: ' + tag)
  return { candidate: m[1], threads: Number(m[2]), windowSeconds: Number(m[3]) }
}

export function parseLabelsCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  if (lines.length !== LABEL_COUNT + 1) {
    throw new EvaluationInputError('labels-count-invalid', `expected ${LABEL_COUNT + 1} label lines, got ${lines.length}`)
  }
  const names = []
  for (let position = 1; position < lines.length; position += 1) {
    const m = lines[position].match(/^(\d+),([^,]+),(.*)$/)
    if (!m) throw new EvaluationInputError('labels-row-invalid', 'invalid label row ' + (position + 1))
    if (Number(m[1]) !== position - 1) throw new EvaluationInputError('labels-index-noncontiguous', 'label index mismatch at row ' + (position + 1))
    names.push(m[3].trim().replace(/^"|"$/g, ''))
  }
  if (names.length !== LABEL_COUNT) throw new EvaluationInputError('labels-count-invalid', 'label count mismatch')
  return names
}

export function buildGroupIndexes(labels) {
  if (!Array.isArray(labels) || labels.length !== LABEL_COUNT) {
    throw new EvaluationInputError('labels-invalid', 'labels must be an array of 527 names')
  }
  const indexes = {}
  for (const group of GROUPS) {
    const wanted = new Set(GROUP_LABELS[group])
    indexes[group] = []
    labels.forEach((name, index) => { if (wanted.has(name)) indexes[group].push(index) })
    if (indexes[group].length === 0) {
      throw new EvaluationInputError('labels-group-empty', 'no labels mapped for group ' + group)
    }
  }
  return indexes
}

export function validateTruth(truth) {
  if (!truth || typeof truth !== 'object' || !Array.isArray(truth.rows) || truth.rows.length === 0) {
    throw new EvaluationInputError('truth-invalid', 'truth must be an object with a non-empty rows array')
  }
  const byId = new Map()
  for (const row of truth.rows) {
    if (!row || typeof row !== 'object') throw new EvaluationInputError('truth-row-invalid', 'truth row is not an object')
    if (typeof row.blindId !== 'string' || !row.blindId) throw new EvaluationInputError('truth-row-invalid', 'truth row missing blindId')
    if (byId.has(row.blindId)) throw new EvaluationInputError('truth-duplicate-id', 'duplicate truth blindId ' + row.blindId)
    if (row.split !== 'calibration' && row.split !== 'test') {
      throw new EvaluationInputError('truth-split-invalid', 'truth split must be calibration|test for ' + row.blindId)
    }
    if (!Array.isArray(row.expectedLabels) || !row.expectedLabels.every(l => typeof l === 'string')) {
      throw new EvaluationInputError('truth-labels-invalid', 'truth expectedLabels invalid for ' + row.blindId)
    }
    for (const label of row.expectedLabels) {
      const mapped = TRUTH_ALIAS[label] ?? label
      if (!GROUPS.includes(mapped)) {
        throw new EvaluationInputError('truth-label-unknown', `unknown truth label ${label} for ${row.blindId}`)
      }
    }
    if (typeof row.scenario !== 'string' || !row.scenario) {
      throw new EvaluationInputError('truth-scenario-invalid', 'truth scenario missing for ' + row.blindId)
    }
    byId.set(row.blindId, row)
  }
  return byId
}

export function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex')
}

// Strict audio-SHA check for the blind manifest: every local audio file must hash
// to the pinned manifest value. Raw audio is never read into evidence or uploaded.
export function verifyManifestAudio(manifest) {
  const validated = validateBlindManifestObject(manifest)
  const mismatches = []
  const missing = []
  for (const row of validated.rows) {
    if (!existsSync(row.file)) { missing.push(row.blindId); continue }
    const actual = sha256File(row.file)
    if (actual !== row.sha256) mismatches.push({ blindId: row.blindId, expected: row.sha256, actual })
  }
  if (missing.length) throw new EvaluationInputError('audio-file-missing', `manifest audio missing for ${missing.length} rows: ${missing.slice(0, 5).join(',')}`)
  if (mismatches.length) throw new EvaluationInputError('audio-sha256-mismatch', `manifest audio SHA-256 mismatch for ${mismatches.length} rows: ${mismatches.slice(0, 5).map(m => m.blindId).join(',')}`)
  return { rows: validated.rows.length, sha256Verified: validated.rows.length, mismatches: 0 }
}

function validateQuality(line) {
  const q = line.quality
  if (!q || typeof q !== 'object' || Array.isArray(q)) throw new EvaluationInputError('quality-metadata-invalid', 'quality missing for ' + line.blindId)
  if (typeof q.ok !== 'boolean') throw new EvaluationInputError('quality-metadata-invalid', 'quality.ok must be boolean for ' + line.blindId)
  if (!Array.isArray(q.reasons) || !q.reasons.every(r => typeof r === 'string')) {
    throw new EvaluationInputError('quality-metadata-invalid', 'quality.reasons invalid for ' + line.blindId)
  }
  if (q.ok !== (q.reasons.length === 0)) throw new EvaluationInputError('quality-flag-inconsistent', 'quality.ok inconsistent with reasons for ' + line.blindId)
  if (!Number.isFinite(q.durationSeconds) || Math.abs(q.durationSeconds - line.sampleCount / SAMPLE_RATE) > 0.002) {
    throw new EvaluationInputError('quality-duration-mismatch', 'quality.durationSeconds does not match sampleCount for ' + line.blindId)
  }
}

// Validate one frozen score JSONL file against truth (+ optional manifest + labels).
// Returns normalized rows; throws EvaluationInputError on any structural violation.
export function validateScoreFile({ scoresDir, tag, truthById, manifestById = null, labelNames = null }) {
  const parts = parseTag(tag)
  const { candidate, threads, windowSeconds } = parts
  const scoresPath = join(scoresDir, `scores-${tag}.jsonl`)
  if (!existsSync(scoresPath)) throw new EvaluationInputError('score-file-missing', 'missing score file for ' + tag)
  const rawText = readFileSync(scoresPath, 'utf8')
  const fileSha256 = sha256(rawText)
  const text = rawText.replace(/^\uFEFF/, '')
  const rawLines = text.split(/\r?\n/).filter(line => line.trim().length > 0)
  if (rawLines.length === 0) throw new EvaluationInputError('score-file-empty', 'empty score file for ' + tag)
  const lines = rawLines.map((raw, index) => {
    try {
      const parsed = JSON.parse(raw)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('not an object')
      return parsed
    } catch (error) {
      throw new EvaluationInputError('score-line-json-invalid', `score line ${index + 1} invalid in ${tag}: ${error.message}`)
    }
  })
  const seen = new Set()
  const duplicates = []
  for (const line of lines) {
    if (typeof line.blindId !== 'string' || !line.blindId) throw new EvaluationInputError('blind-id-invalid', 'score line missing blindId in ' + tag)
    if (seen.has(line.blindId)) duplicates.push(line.blindId)
    seen.add(line.blindId)
  }
  if (duplicates.length) throw new EvaluationInputError('duplicate-blind-id', `duplicate blindId in ${tag}: ${duplicates.slice(0, 5).join(',')}`)
  const missing = [...truthById.keys()].filter(id => !seen.has(id))
  const extra = [...seen].filter(id => !truthById.has(id))
  if (missing.length) throw new EvaluationInputError('missing-blind-rows', `missing ${missing.length} truth rows in ${tag}: ${missing.slice(0, 5).join(',')}`)
  if (extra.length) throw new EvaluationInputError('unexpected-blind-rows', `unexpected ${extra.length} rows in ${tag}: ${extra.slice(0, 5).join(',')}`)
  if (lines.length !== truthById.size) throw new EvaluationInputError('score-row-count-mismatch', `${tag}: ${lines.length} rows vs ${truthById.size} truth rows`)

  const groupIndexes = labelNames ? buildGroupIndexes(labelNames) : null
  let partialWindows = 0
  let windowsScored = 0
  let fullScoresChecked = 0
  const normalized = []
  for (const line of lines) {
    if (line.candidate !== candidate) throw new EvaluationInputError('metadata-mismatch', `${tag}: candidate metadata ${line.candidate} != ${candidate} (${line.blindId})`)
    if (line.threads !== threads) throw new EvaluationInputError('metadata-mismatch', `${tag}: threads metadata ${line.threads} != ${threads} (${line.blindId})`)
    if (line.windowSeconds !== windowSeconds) throw new EvaluationInputError('metadata-mismatch', `${tag}: windowSeconds metadata ${line.windowSeconds} != ${windowSeconds} (${line.blindId})`)
    if (!Number.isSafeInteger(line.sampleCount) || line.sampleCount <= 0) throw new EvaluationInputError('sample-count-invalid', `${tag}: invalid sampleCount for ${line.blindId}`)
    if (!Number.isFinite(line.rss) || line.rss <= 0) throw new EvaluationInputError('rss-metric-invalid', `${tag}: invalid rss for ${line.blindId}`)
    if (line.rssAfterGc !== null && line.rssAfterGc !== undefined && (!Number.isFinite(line.rssAfterGc) || line.rssAfterGc <= 0)) {
      throw new EvaluationInputError('rss-metric-invalid', `${tag}: invalid rssAfterGc for ${line.blindId}`)
    }
    if (manifestById) {
      const m = manifestById.get(line.blindId)
      if (!m) throw new EvaluationInputError('manifest-missing-row', `${tag}: manifest missing row ${line.blindId}`)
      const expectedSamples = m.durationMs * SAMPLE_RATE / 1000
      if (Math.abs(line.sampleCount - expectedSamples) > SAMPLE_RATE / 1000 + 1e-6) {
        throw new EvaluationInputError('sample-count-duration-mismatch', `${tag}: sampleCount ${line.sampleCount} vs manifest durationMs ${m.durationMs} (${line.blindId})`)
      }
    }
    validateQuality(line)
    if (!Array.isArray(line.windows) || line.windows.length === 0) throw new EvaluationInputError('windows-missing', `${tag}: no windows for ${line.blindId}`)
    const expectedWindows = planWindows(line.sampleCount, windowSeconds)
    if (line.windows.length !== expectedWindows.length) {
      throw new EvaluationInputError('window-plan-mismatch', `${tag}: ${line.blindId} has ${line.windows.length} windows, expected ${expectedWindows.length}`)
    }
    const perWindow = []
    for (let wi = 0; wi < line.windows.length; wi += 1) {
      const w = line.windows[wi]
      const ew = expectedWindows[wi]
      if (!w || typeof w !== 'object') throw new EvaluationInputError('window-plan-mismatch', `${tag}: invalid window ${wi} for ${line.blindId}`)
      if (w.skipped) throw new EvaluationInputError('incomplete-window-coverage', `${tag}: skipped window (${w.skipped}) for ${line.blindId} window ${wi}`)
      if (w.start !== ew.start || w.end !== ew.end || Boolean(w.partial) !== Boolean(ew.partial) || Boolean(w.tailOverlap) !== Boolean(ew.tailOverlap)) {
        throw new EvaluationInputError('window-plan-mismatch', `${tag}: window ${wi} plan mismatch for ${line.blindId}`)
      }
      if (!Number.isFinite(w.computeMs) || w.computeMs <= 0) throw new EvaluationInputError('compute-ms-invalid', `${tag}: invalid computeMs for ${line.blindId} window ${wi}`)
      const durationSeconds = (w.end - w.start) / SAMPLE_RATE
      if (!(durationSeconds > 0)) throw new EvaluationInputError('window-duration-invalid', `${tag}: non-positive window duration for ${line.blindId}`)
      if (!Array.isArray(w.full) || w.full.length !== LABEL_COUNT) {
        throw new EvaluationInputError('full-scores-incomplete', `${tag}: ${line.blindId} window ${wi} full length ${Array.isArray(w.full) ? w.full.length : 'n/a'} != ${LABEL_COUNT}`)
      }
      if (!w.full.every(v => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1)) {
        throw new EvaluationInputError('full-scores-invalid', `${tag}: non-finite/out-of-range full score for ${line.blindId} window ${wi}`)
      }
      fullScoresChecked += w.full.length
      if (!w.groups || typeof w.groups !== 'object') throw new EvaluationInputError('group-scores-missing', `${tag}: group scores missing for ${line.blindId}`)
      if (w.groups.returnedEventCount !== LABEL_COUNT || w.groups.completeClassScores !== true || w.groups.topKTruncated !== false) {
        throw new EvaluationInputError('class-coverage-incomplete', `${tag}: incomplete class scores for ${line.blindId} window ${wi}`)
      }
      if (!w.groups.scores || typeof w.groups.scores !== 'object') throw new EvaluationInputError('group-scores-missing', `${tag}: group score object missing for ${line.blindId}`)
      for (const group of GROUPS) {
        const s = w.groups.scores[group]
        if (typeof s !== 'number' || !Number.isFinite(s) || s < 0 || s > 1) {
          throw new EvaluationInputError('group-score-invalid', `${tag}: ${group} score invalid for ${line.blindId} window ${wi}`)
        }
        if (groupIndexes) {
          const expected = round8(Math.max(...groupIndexes[group].map(i => w.full[i])))
          if (Math.abs(expected - s) > 2e-8) {
            throw new EvaluationInputError('group-score-mismatch', `${tag}: ${group} score ${s} != max(full)=${expected} for ${line.blindId} window ${wi}`)
          }
        }
      }
      const partial = Boolean(w.partial)
      if (partial) partialWindows += 1
      windowsScored += 1
      perWindow.push({
        ...w,
        durationSeconds: Number(durationSeconds.toFixed(6)),
        rtf: computeRtf(w.computeMs, durationSeconds),
      })
    }
    const scores = {}
    for (const group of GROUPS) scores[group] = Math.max(...perWindow.map(w => w.groups.scores[group]))
    const truthRow = truthById.get(line.blindId)
    const truth = {}
    for (const group of GROUPS) truth[group] = truthRow.expectedLabels.some(l => (TRUTH_ALIAS[l] ?? l) === group)
    normalized.push({
      blindId: line.blindId,
      split: truthRow.split,
      scenario: truthRow.scenario,
      db: truthRow.musicToBackgroundDb ?? null,
      qualityOk: line.quality.ok === true,
      qualityReasons: [...line.quality.reasons],
      truth,
      scores,
      windows: perWindow,
      sampleCount: line.sampleCount,
      partialWindows: perWindow.filter(w => w.partial).length,
      rss: line.rss,
      rssAfterGc: line.rssAfterGc ?? null,
    })
  }
  let skippedWindows = 0
  for (const line of lines) for (const w of line.windows) if (w.skipped) skippedWindows += 1
  return {
    tag, ...parts, fileSha256, lines: normalized,
    coverage: {
      rows: normalized.length,
      rowsWithZeroWindows: normalized.filter(r => r.windows.length === 0).length,
      rowsWithPartialWindows: normalized.filter(r => r.partialWindows > 0).length,
      windowsPlanned: normalized.reduce((n, r) => n + r.windows.length, 0),
      windowsScored,
      skippedWindows,
      partialWindows,
      complete: skippedWindows === 0 && normalized.every(r => r.windows.length > 0),
      fullScoresChecked,
      classScoresComplete: true,
      groupMappingChecked: Boolean(groupIndexes),
    },
  }
}

export function clipGroups(row) {
  // Clip-level group score = max over computed windows (strict validation rejects gaps).
  const out = {}
  const w = row.windows.filter(w => !w.skipped)
  for (const g of GROUPS) {
    const values = w.map(x => x.groups?.scores?.[g]).filter(v => typeof v === 'number' && Number.isFinite(v))
    out[g] = values.length ? Math.max(...values) : null
  }
  return out
}

// PR #48 tie-group average precision: items with equal scores are one threshold step.
export function averagePrecision(scores, labels) {
  const pairs = scores.map((s, i) => [s, labels[i]]).filter(([s]) => s !== null && Number.isFinite(s)).sort((a, b) => b[0] - a[0])
  const totalPos = pairs.filter(([, l]) => l).length
  if (!totalPos || !pairs.length) return null
  let tp = 0
  let fp = 0
  let previousTp = 0
  let ap = 0
  let index = 0
  while (index < pairs.length) {
    const score = pairs[index][0]
    while (index < pairs.length && pairs[index][0] === score) {
      if (pairs[index][1]) tp += 1
      else fp += 1
      index += 1
    }
    const precision = tp / (tp + fp)
    const recall = tp / totalPos
    ap += (recall - previousTp / totalPos) * precision
    previousTp = tp
  }
  return Number(ap.toFixed(6))
}

// PR #48 rule: quality.ok rows only (caller filters), calibration precision >= 0.90
// with tp > 0, highest recall, ties -> LOWEST threshold. Insufficient support -> null.
export function calibrateThreshold(rows, group) {
  const positives = rows.filter(r => r.truth[group]).length
  const negatives = rows.length - positives
  const observed = rows.filter(r => r.scores[group] !== null && Number.isFinite(r.scores[group]))
  const base = {
    positives, negatives,
    observedScoreRows: observed.length,
    unknownScoreRows: rows.length - observed.length,
  }
  if (positives < MIN_CAL_POSITIVES || negatives < MIN_CAL_NEGATIVES) {
    return { threshold: null, reason: 'insufficient-calibration-support', ...base }
  }
  const candidates = [...new Set(observed.map(r => r.scores[group]))].sort((a, b) => a - b)
  candidates.push(1.000001)
  let best = null
  for (const threshold of candidates) {
    let tp = 0
    let fp = 0
    let fn = 0
    for (const row of rows) {
      const s = row.scores[group]
      const predicted = s !== null && Number.isFinite(s) && s >= threshold
      const expected = row.truth[group]
      if (predicted && expected) tp += 1
      else if (predicted) fp += 1
      else if (expected) fn += 1
    }
    const precision = tp + fp > 0 ? tp / (tp + fp) : 0
    const recall = tp + fn > 0 ? tp / (tp + fn) : 0
    if (precision >= PRECISION_FLOOR && tp > 0) {
      if (!best || recall > best.recall || (recall === best.recall && threshold < best.threshold)) {
        best = { threshold, precision, recall, tp, fp, fn }
      }
    }
  }
  if (!best) {
    return { threshold: null, reason: 'no-threshold-meets-exploratory-calibration-precision-floor', ...base }
  }
  return {
    threshold: round8(best.threshold),
    calibrationPrecision: round4(best.precision),
    calibrationRecall: round4(best.recall),
    calibrationTp: best.tp,
    calibrationFp: best.fp,
    calibrationFn: best.fn,
    rule: 'h48-aligned: quality.ok rows; precision>=0.90 & tp>0; max recall; same recall -> lowest qualifying threshold',
    ...base,
  }
}

export function fitThreshold(rows, group) {
  return calibrateThreshold(rows, group).threshold
}

export function confusion(rows, group, threshold) {
  const usable = typeof threshold === 'number' && Number.isFinite(threshold)
  let tp = 0
  let fp = 0
  let fn = 0
  let tn = 0
  let unknown = 0
  for (const r of rows) {
    const s = r.scores[group]
    if (s === null || !Number.isFinite(s)) {
      unknown += 1
      if (r.truth[group]) fn += 1
      else tn += 1
      continue
    }
    const pos = usable && s >= threshold
    if (pos && r.truth[group]) tp += 1
    else if (pos) fp += 1
    else if (r.truth[group]) fn += 1
    else tn += 1
  }
  const precision = tp + fp > 0 ? round4(tp / (tp + fp)) : null
  const recall = tp + fn > 0 ? round4(tp / (tp + fn)) : null
  const f1 = precision !== null && recall !== null && precision + recall > 0
    ? round4(2 * precision * recall / (precision + recall))
    : (recall === null ? null : 0)
  return {
    threshold: usable ? threshold : null,
    predictedPositive: tp + fp,
    tp, fp, fn, tn, unknown,
    precision, recall, f1,
  }
}

export function pct(values, p) {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  return Number(s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(3))
}

function scoreDist(rows, group, expected) {
  const values = rows.filter(r => r.truth[group] === expected).map(r => r.scores[group]).filter(Number.isFinite)
  if (!values.length) return null
  return {
    n: values.length,
    min: Number(Math.min(...values).toFixed(6)),
    p50: pct(values, 0.5),
    p90: pct(values, 0.9),
    max: Number(Math.max(...values).toFixed(6)),
  }
}

export function evaluate({ scoresDir, tag, truth, manifest = null, labelNames = null }) {
  const truthById = validateTruth(truth)
  let manifestById = null
  if (manifest) {
    const validatedManifest = validateBlindManifestObject(manifest)
    const manifestIds = new Set(validatedManifest.rows.map(r => r.blindId))
    const missingInManifest = [...truthById.keys()].filter(id => !manifestIds.has(id))
    const extraInManifest = [...manifestIds].filter(id => !truthById.has(id))
    if (missingInManifest.length || extraInManifest.length) {
      throw new EvaluationInputError('manifest-truth-mismatch', `manifest/truth id mismatch: missing=${missingInManifest.length} extra=${extraInManifest.length}`)
    }
    manifestById = new Map(validatedManifest.rows.map(r => [r.blindId, r]))
  }
  const validated = validateScoreFile({ scoresDir, tag, truthById, manifestById, labelNames })
  const rows = validated.lines
  const calOk = rows.filter(r => r.split === 'calibration' && r.qualityOk)
  const testOk = rows.filter(r => r.split === 'test' && r.qualityOk)
  const calRejected = rows.filter(r => r.split === 'calibration' && !r.qualityOk)
  const testRejected = rows.filter(r => r.split === 'test' && !r.qualityOk)

  const perGroup = {}
  for (const group of GROUPS) {
    const calibration = calibrateThreshold(calOk, group)
    perGroup[group] = {
      apTest: averagePrecision(testOk.map(r => r.scores[group]), testOk.map(r => r.truth[group])),
      apCal: averagePrecision(calOk.map(r => r.scores[group]), calOk.map(r => r.truth[group])),
      testSupport: testOk.filter(r => r.truth[group]).length,
      calibrationSupport: calOk.filter(r => r.truth[group]).length,
      thresholdCal: calibration.threshold,
      calibration,
      test: confusion(testOk, group, calibration.threshold),
      positiveScoreDist: scoreDist(testOk, group, true),
      negativeScoreDist: scoreDist(testOk, group, false),
    }
  }

  // Weak background music: ranking vs clean synthetic background is NOT detection.
  const weakRows = rows.filter(r => r.split === 'test' && r.scenario === 'weak-background-music')
  const cleanBg = testOk.filter(r => ['wind-synthetic', 'rain-synthetic'].includes(r.scenario)).map(r => r.scores.music).filter(Number.isFinite)
  const cleanBgMax = cleanBg.length ? Math.max(...cleanBg) : null
  const allMusicNeg = rows.filter(r => r.split === 'test' && !r.truth.music).map(r => r.scores.music).filter(Number.isFinite)
  const okMusicNeg = testOk.filter(r => !r.truth.music).map(r => r.scores.music).filter(Number.isFinite)
  const allMusicNegMax = allMusicNeg.length ? Math.max(...allMusicNeg) : null
  const okMusicNegMax = okMusicNeg.length ? Math.max(...okMusicNeg) : null
  const musicThreshold = perGroup.music.thresholdCal
  const musicThresholdUsable = typeof musicThreshold === 'number' && Number.isFinite(musicThreshold)
  const weakByDb = {}
  let weakDetectedTotal = 0
  for (const db of [...new Set(weakRows.map(r => r.db))].sort((a, b) => b - a)) {
    const ws = weakRows.filter(r => r.db === db)
    const ok = ws.filter(r => r.qualityOk)
    const observed = ok.filter(r => Number.isFinite(r.scores.music))
    const scores = observed.map(r => r.scores.music)
    let detected = 0
    let below = 0
    let thresholdUnavailable = 0
    for (const r of observed) {
      if (!musicThresholdUsable) { thresholdUnavailable += 1; continue }
      if (r.scores.music >= musicThreshold) detected += 1
      else below += 1
    }
    weakDetectedTotal += detected
    weakByDb[String(db)] = {
      n: ws.length,
      qualityOk: ok.length,
      qualityRejected: ws.length - ok.length,
      unknownScore: ok.length - observed.length,
      thresholdUnavailable,
      detectedAtCalThreshold: detected,
      missed: ws.length - detected,
      belowThreshold: below,
      musicScoreMin: scores.length ? Number(Math.min(...scores).toFixed(6)) : null,
      musicScoreMedian: pct(scores, 0.5),
      musicScoreMax: scores.length ? Number(Math.max(...scores).toFixed(6)) : null,
      aboveCleanBackgroundMax: cleanBgMax === null ? null : `${observed.filter(r => r.scores.music > cleanBgMax).length}/${ws.length}`,
      aboveAllTestMusicNegativeMax: allMusicNegMax === null ? null : `${observed.filter(r => r.scores.music > allMusicNegMax).length}/${ws.length}`,
      aboveQualityOkTestMusicNegativeMax: okMusicNegMax === null ? null : `${observed.filter(r => r.scores.music > okMusicNegMax).length}/${ws.length}`,
    }
  }

  // Mixed scenes: both expected labels must clear their calibration thresholds.
  const mixed = {}
  for (const scenario of ['mixed-wind-rain', 'mixed-rain-speech', 'mixed-wind-music']) {
    const ms = rows.filter(r => r.split === 'test' && r.scenario === scenario)
    const labels = [...new Set(ms.flatMap(r => GROUPS.filter(g => r.truth[g])))].sort()
    const missingThresholdGroups = labels.filter(g => typeof perGroup[g].thresholdCal !== 'number' || !Number.isFinite(perGroup[g].thresholdCal))
    const bothDetected = ms.filter(r => r.qualityOk && labels.every(g => {
      const t = perGroup[g].thresholdCal
      return typeof t === 'number' && Number.isFinite(t) && r.scores[g] >= t
    })).length
    mixed[scenario] = {
      n: ms.length,
      qualityOk: ms.filter(r => r.qualityOk).length,
      labels,
      bothDetected,
      structurallyUndetectable: missingThresholdGroups.length > 0,
      missingThresholdGroups,
      note: missingThresholdGroups.length > 0
        ? `0/${ms.length} is structural: no calibration threshold exists for ${missingThresholdGroups.join(', ')}`
        : 'both expected groups have calibration thresholds',
    }
  }
  const multiLabelRows = testOk.filter(r => GROUPS.filter(g => r.truth[g]).length > 1)
  const multiLabelBoth = multiLabelRows.filter(r => GROUPS.filter(g => r.truth[g]).every(g => {
    const t = perGroup[g].thresholdCal
    return typeof t === 'number' && Number.isFinite(t) && r.scores[g] >= t
  })).length

  // Resource metrics from strictly validated per-window records.
  const allWindows = rows.flatMap(r => r.windows)
  const computeMsValues = allWindows.map(w => w.computeMs)
  const rtfValues = allWindows.map(w => w.rtf).filter(Number.isFinite)
  const rss = rows.map(r => r.rss)
  const rssGcAll = rows.map(r => r.rssAfterGc)
  const rssGc = rssGcAll.filter(v => typeof v === 'number' && Number.isFinite(v))
  const MiB = 1048576
  const slopeKiB = (arr) => arr.length > 1 ? Number(((arr[arr.length - 1] - arr[0]) / (arr.length - 1) / 1024).toFixed(1)) : null
  // GC rows are interleaved with non-GC rows; slope over all rows uses same X spacing.
  const gcSlope = rssGc.length > 1 ? Number(((rssGc[rssGc.length - 1] - rssGc[0]) / (rssGc.length - 1) / 1024).toFixed(1)) : null
  const rejectedScenarios = [...new Set(testRejected.map(r => r.scenario))].sort()

  return {
    tag,
    candidate: validated.candidate,
    threads: validated.threads,
    windowSeconds: validated.windowSeconds,
    researchOnly: true,
    dataset: 'SYNTHETIC CONTROL (PR #48 generated corpus) - not real-world evidence',
    validation: {
      scoreFileSha256: validated.fileSha256,
      rows: rows.length,
      idsMatchTruth: true,
      uniqueIds: true,
      metadataConsistent: true,
      sampleCountsConsistentWithManifest: Boolean(manifestById),
      groupMappingChecked: validated.coverage.groupMappingChecked,
      fullScoresChecked: validated.coverage.fullScoresChecked,
      coverage: validated.coverage,
    },
    rows: {
      total: rows.length,
      cal: rows.filter(r => r.split === 'calibration').length,
      test: rows.filter(r => r.split === 'test').length,
      calQualityOk: calOk.length,
      testQualityOk: testOk.length,
      calQualityRejected: calRejected.length,
      testQualityRejected: testRejected.length,
      testQualityRejectedScenarios: rejectedScenarios,
    },
    computeMs: { n: computeMsValues.length, p50: percentile(computeMsValues, 0.5), p95: percentile(computeMsValues, 0.95) },
    rtf: {
      definition: 'per-window: computeMs / 1000 / actual window duration ((end-start)/16000)',
      n: rtfValues.length,
      p50: percentile(rtfValues, 0.5),
      p95: percentile(rtfValues, 0.95),
      min: rtfValues.length ? Number(Math.min(...rtfValues).toFixed(7)) : null,
      max: rtfValues.length ? Number(Math.max(...rtfValues).toFixed(7)) : null,
      nominalWindowSeconds: validated.windowSeconds,
      partialWindowCount: validated.coverage.partialWindows,
    },
    rssMiB: {
      first: Number((rss[0] / MiB).toFixed(1)),
      last: Number((rss[rss.length - 1] / MiB).toFixed(1)),
      min: Number((Math.min(...rss) / MiB).toFixed(1)),
      max: Number((Math.max(...rss) / MiB).toFixed(1)),
      slopeKiBPerRow: slopeKiB(rss),
      gcFirst: rssGc.length ? Number((rssGc[0] / MiB).toFixed(1)) : null,
      gcLast: rssGc.length ? Number((rssGc[rssGc.length - 1] / MiB).toFixed(1)) : null,
      gcSlopeKiBPerRow: gcSlope,
      gcAvailable: rssGc.length > 0,
      gcRows: rssGc.length,
    },
    groups: perGroup,
    weakBackgroundMusic: {
      note: 'detection requires a quality.ok row, an observed music score and score >= calibration music threshold. Ranking above a clean synthetic background or above music negatives is NOT detection. A missed weak-music row is never evidence that music is absent.',
      musicThreshold: musicThresholdUsable ? musicThreshold : null,
      cleanBackgroundN: cleanBg.length,
      cleanBackgroundMax: cleanBgMax === null ? null : Number(cleanBgMax.toFixed(6)),
      allTestMusicNegativeN: allMusicNeg.length,
      allTestMusicNegativeMax: allMusicNegMax === null ? null : Number(allMusicNegMax.toFixed(6)),
      qualityOkTestMusicNegativeN: okMusicNeg.length,
      qualityOkTestMusicNegativeMax: okMusicNegMax === null ? null : Number(okMusicNegMax.toFixed(6)),
      byDb: weakByDb,
      totals: {
        n: weakRows.length,
        qualityOk: weakRows.filter(r => r.qualityOk).length,
        detectedAtCalThreshold: weakDetectedTotal,
        missed: weakRows.length - weakDetectedTotal,
      },
    },
    mixed,
    mixedScenes: {
      evaluated: multiLabelRows.length,
      bothDetected: multiLabelBoth,
      bothDetectedRate: multiLabelRows.length ? round4(multiLabelBoth / multiLabelRows.length) : null,
      note: 'mixed-wind-rain and mixed-wind-music are structurally 0 because no candidate has a wind calibration threshold; only mixed-rain-speech is informative.',
    },
  }
}

export function evaluateAll({ scoresDir, truthPath, manifestPath = null, labelsPath = null, tags = null }) {
  const truth = JSON.parse(readFileSync(truthPath, 'utf8'))
  const manifest = manifestPath ? JSON.parse(readFileSync(manifestPath, 'utf8')) : null
  const labelNames = labelsPath ? parseLabelsCsv(readFileSync(labelsPath, 'utf8')) : null
  const list = tags || readdirSync(scoresDir)
    .filter(f => f.startsWith('scores-') && f.endsWith('.jsonl'))
    .map(f => f.slice(7, -6))
    .sort()
  return list.map(tag => evaluate({ scoresDir, tag, truth, manifest, labelNames }))
}

export const exportedForTest = {
  parseTag, parseLabelsCsv, buildGroupIndexes, validateTruth, validateScoreFile, verifyManifestAudio,
  clipGroups, averagePrecision, calibrateThreshold, fitThreshold, confusion, pct,
}
