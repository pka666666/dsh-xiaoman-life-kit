// R4-H05-R5 blind evaluator (research-only, offline pure computation).
// Reads frozen score JSONL from run-compare.mjs plus a LOCAL truth file that the
// scoring worker never saw. Thresholds are fitted on `calibration` rows only and
// applied unchanged to `test` rows. AP is calibration-free ranking quality.
// `musicPresent=false` is never produced here: low music score => "not confirmed", not "absent".

import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export const GROUPS = ['wind', 'rain', 'water', 'speech', 'music', 'other']
// PR #48 dataset spells the water group as `stream`; keep the truth mapping explicit.
const TRUTH_ALIAS = { stream: 'water' }
const PRECISION_FLOOR = 0.90

export function clipGroups(row) {
  // Clip-level group score = max over windows (coverage reported separately).
  const out = {}
  const w = row.windows.filter(w => !w.skipped)
  for (const g of GROUPS) out[g] = w.length ? Math.max(...w.map(x => x.groups.scores[g] ?? -1)) : null
  return out
}

export function averagePrecision(scores, labels) {
  const pairs = scores.map((s, i) => [s, labels[i]]).filter(([s]) => s !== null && Number.isFinite(s)).sort((a, b) => b[0] - a[0])
  const totalPos = pairs.filter(([, l]) => l).length
  if (!totalPos || !pairs.length) return null
  let hit = 0, sum = 0
  pairs.forEach(([, l], i) => { if (l) { hit += 1; sum += hit / (i + 1) } })
  return Number((sum / totalPos).toFixed(6))
}

export function fitThreshold(rows, group) {
  // Highest threshold whose calibration precision >= floor with recall maximised. null if none.
  const cands = [...new Set(rows.map(r => r.scores[group]).filter(v => v !== null && Number.isFinite(v)))].sort((a, b) => a - b)
  let best = null
  for (const t of cands) {
    const pred = rows.filter(r => r.scores[group] !== null && r.scores[group] >= t)
    const tp = pred.filter(r => r.truth[group]).length
    if (tp / pred.length >= PRECISION_FLOOR && (!best || tp > best.tp || (tp === best.tp && t > best.t))) best = { t, tp }
  }
  return best ? best.t : null
}

export function confusion(rows, group, threshold) {
  if (threshold === null) return { threshold: null, predictedPositive: 0, note: 'no calibration threshold meets precision floor' }
  let tp = 0, fp = 0, fn = 0, tn = 0, unknown = 0
  for (const r of rows) {
    const s = r.scores[group]
    if (s === null) { unknown += 1; if (r.truth[group]) fn += 1; continue }
    const pos = s >= threshold
    if (pos && r.truth[group]) tp += 1
    else if (pos) fp += 1
    else if (r.truth[group]) fn += 1
    else tn += 1
  }
  return { threshold, tp, fp, fn, tn, unknown, precision: tp + fp ? Number((tp / (tp + fp)).toFixed(3)) : null, recall: tp + fn ? Number((tp / (tp + fn)).toFixed(3)) : null }
}

export function pct(values, p) {
  if (!values.length) return null
  const s = [...values].sort((a, b) => a - b)
  return Number(s[Math.min(s.length - 1, Math.floor(p * s.length))].toFixed(3))
}

export function evaluate({ scoresDir, tag, truth }) {
  const truthById = new Map(truth.rows.map(r => [r.blindId, r]))
  const lines = readFileSync(join(scoresDir, `scores-${tag}.jsonl`), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))
  const rows = lines.map(l => {
    const t = truthById.get(l.blindId)
    if (!t) throw new Error('no truth for ' + l.blindId)
    const truthGroups = Object.fromEntries(GROUPS.map(g => [g, t.expectedLabels.some(l => (TRUTH_ALIAS[l] ?? l) === g)]))
    return { blindId: l.blindId, split: t.split, scenario: t.scenario, db: t.musicToBackgroundDb, truth: truthGroups, scores: clipGroups(l), _l: l }
  })
  const cal = rows.filter(r => r.split === 'calibration'), test = rows.filter(r => r.split === 'test')
  const perGroup = {}
  for (const g of GROUPS) {
    perGroup[g] = {
      apTest: averagePrecision(test.map(r => r.scores[g]), test.map(r => r.truth[g])),
      apCal: averagePrecision(cal.map(r => r.scores[g]), cal.map(r => r.truth[g])),
      testSupport: test.filter(r => r.truth[g]).length,
      thresholdCal: fitThreshold(cal, g),
      test: confusion(test, g, fitThreshold(cal, g)),
      positiveScoreDist: { min: Math.min(...test.filter(r => r.truth[g]).map(r => r.scores[g]).filter(Number.isFinite)), median: pct(test.filter(r => r.truth[g]).map(r => r.scores[g]).filter(Number.isFinite), 0.5), max: Math.max(...test.filter(r => r.truth[g]).map(r => r.scores[g]).filter(Number.isFinite)) },
      negativeScoreDist: { p90: pct(test.filter(r => !r.truth[g]).map(r => r.scores[g]).filter(Number.isFinite), 0.9), max: Math.max(...test.filter(r => !r.truth[g]).map(r => r.scores[g]).filter(Number.isFinite)) },
    }
  }
  // Weak background music by relative level: can the model RANK faint music above clean background?
  const weak = test.filter(r => r.db !== null && r.db !== undefined)
  const weakByDb = {}
  for (const db of [...new Set(weak.map(r => r.db))].sort((a, b) => b - a)) {
    const ws = weak.filter(r => r.db === db).map(r => r.scores.music).filter(Number.isFinite)
    const bg = test.filter(r => ['wind-synthetic', 'rain-synthetic'].includes(r.scenario)).map(r => r.scores.music).filter(Number.isFinite)
    weakByDb[db] = { n: ws.length, musicScoreMin: Math.min(...ws), musicScoreMedian: pct(ws, 0.5), musicScoreMax: Math.max(...ws), cleanBackgroundMusicScoreP50: pct(bg, 0.5), cleanBackgroundMusicScoreMax: Math.max(...bg), aboveCleanBackgroundMax: ws.filter(v => v > Math.max(...bg)).length + '/' + ws.length }
  }
  // Mixed scenes: both expected labels must clear their calibration thresholds.
  const mixed = {}
  for (const sc of ['mixed-wind-rain', 'mixed-rain-speech', 'mixed-wind-music']) {
    const ms = test.filter(r => r.scenario === sc)
    const labels = [...new Set(ms.flatMap(r => Object.keys(r.truth).filter(g => r.truth[g])))]
    const both = ms.filter(r => labels.every(g => { const t = perGroup[g].thresholdCal; return t !== null && r.scores[g] >= t })).length
    mixed[sc] = { n: ms.length, labels, bothDetected: both }
  }
  const cms = lines.flatMap(l => l.windows.filter(w => !w.skipped).map(w => w.computeMs))
  const rss = lines.map(l => l.rss), rssGc = lines.map(l => l.rssAfterGc).filter(v => v !== null)
  const MiB = 1048576
  const slope = (arr) => arr.length > 1 ? Number(((arr[arr.length - 1] - arr[0]) / (arr.length - 1) / 1024).toFixed(1)) : null
  return {
    tag, researchOnly: true, dataset: 'SYNTHETIC CONTROL (PR #48 generated corpus) - not real-world evidence',
    rows: { cal: cal.length, test: test.length }, computeMs: { n: cms.length, p50: pct(cms, 0.5), p95: pct(cms, 0.95) }, rtfP50: Number((pct(cms, 0.5) / 10000).toFixed(5)),
    rssMiB: { first: Number((rss[0] / MiB).toFixed(1)), last: Number((rss[rss.length - 1] / MiB).toFixed(1)), slopeKiBPerRow: slope(rss), gcFirst: rssGc.length ? Number((rssGc[0] / MiB).toFixed(1)) : null, gcLast: rssGc.length ? Number((rssGc[rssGc.length - 1] / MiB).toFixed(1)) : null, gcSlopeKiBPerRow: slope(rssGc), gcAvailable: rssGc.length > 0 },
    perGroup, weakBackgroundMusic: weakByDb, mixed,
  }
}

export function evaluateAll({ scoresDir, truthPath, tags }) {
  const truth = JSON.parse(readFileSync(truthPath, 'utf8'))
  const list = tags || readdirSync(scoresDir).filter(f => f.startsWith('scores-') && f.endsWith('.jsonl')).map(f => f.slice(7, -6))
  return list.map(tag => evaluate({ scoresDir, tag, truth }))
}

export const exportedForTest = { clipGroups, averagePrecision, fitThreshold, confusion, pct }
