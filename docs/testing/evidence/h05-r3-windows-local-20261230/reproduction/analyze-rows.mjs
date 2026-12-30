import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const EV = process.env.H05_R3_EVIDENCE_DIR || dirname(fileURLToPath(import.meta.url))
const RES = join(EV, 'raw-results-run3')
const AUDIO = join(process.env.H05_R3_WORK_DIR || '', 'audio')
if (!process.env.H05_R3_WORK_DIR) throw new Error('H05_R3_WORK_DIR is required')
const read = p => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''))
const s = read(join(RES, 'summary.json'))
const w1 = read(join(RES, 'worker-1-threads.json'))
const w2 = read(join(RES, 'worker-2-threads.json'))
const w4 = read(join(RES, 'worker-4-threads.json'))
const ds = read(join(AUDIO, 'dataset.json'))
const dsRows = ds.rows
const th = s.calibrationThresholds
const out = []

// dataset composition
const comp = {}
for (const r of dsRows) {
  const key = `${r.split}|${r.scenario}`
  comp[key] = comp[key] || { count: 0, expected: new Set(), durationSec: [], qualityReasons: {} }
  comp[key].count += 1
  comp[key].expected.add(r.expectedLabels.join('+'))
  comp[key].durationSec.push(r.durationSeconds)
}
out.push('=== dataset composition ===')
for (const [k, v] of Object.entries(comp)) out.push(`${k}: n=${v.count} expected=${[...v.expected].join(',')} dur=${Math.min(...v.durationSec)}..${Math.max(...v.durationSec)}s`)

function fmtRow(r) {
  return `${r.id} split=${r.split} sc=${r.scenario} exp=${r.expectedLabels.join('+')} dur=${r.durationSeconds} qok=${r.quality.ok} q=${r.quality.reasons.join(';') || '-'} rms=${r.quality.rmsDbfs} cfg=${r.musicToBackgroundDb ?? '-'} scores=${JSON.stringify(r.scores)} top=${[...r.events].sort((a, b) => b.prob - a.prob).slice(0, 4).map(e => e.name + ':' + e.prob.toFixed(3)).join(' | ')}`
}

// predictions per group thresholds
function pred(g, row) { const t = th[g]?.threshold; return t != null && row.quality.ok && row.scores[g] >= t }

out.push('', '=== quality / unknown rows (support + non-ok in test/cal) ===')
for (const r of w1.rows) {
  if (!r.quality.ok || r.split === 'support' || r.scenario === 'digital-silence') out.push(fmtRow(r))
}

out.push('', '=== test rows by scenario: correctness per group ===')
const groups = ['wind', 'rain', 'water', 'speech', 'music', 'other']
const scenAgg = {}
for (const r of w1.rows.filter(x => x.split === 'test')) {
  const key = r.scenario + ' [' + r.expectedLabels.join('+') + ']'
  const a = scenAgg[key] = scenAgg[key] || { n: 0, detected: {}, scoresByGroup: {} }
  a.n += 1
  for (const g of groups) {
    if (pred(g, r)) a.detected[g] = (a.detected[g] || 0) + 1
    ;(a.scoresByGroup[g] = a.scoresByGroup[g] || []).push(r.scores[g])
  }
}
for (const [k, a] of Object.entries(scenAgg)) {
  const stats = {}
  for (const g of groups) {
    const arr = [...a.scoresByGroup[g]].sort((x, y) => x - y)
    stats[g] = `min=${arr[0].toFixed(4)} med=${arr[Math.floor(arr.length / 2)].toFixed(4)} max=${arr[arr.length - 1].toFixed(4)} thr=${th[g]?.threshold ?? 'null'}`
  }
  out.push(`${k}: n=${a.n} detected=${JSON.stringify(a.detected)}`)
  for (const g of groups) out.push(`    ${g}: ${stats[g]}`)
}

out.push('', '=== weak background music per-row (thread1) ===')
for (const r of w1.rows.filter(x => x.scenario === 'weak-background-music').sort((a, b) => b.musicToBackgroundDb - a.musicToBackgroundDb)) out.push(fmtRow(r))

out.push('', '=== mixed scenes per-row (thread1) ===')
for (const r of w1.rows.filter(x => x.split === 'test' && x.expectedLabels.length > 1)) out.push(fmtRow(r))

out.push('', '=== all test music-positive rows (thread1) ===')
for (const r of w1.rows.filter(x => x.split === 'test' && x.expectedLabels.includes('music'))) out.push(fmtRow(r))

out.push('', '=== all test speech-positive rows (thread1) ===')
for (const r of w1.rows.filter(x => x.split === 'test' && x.expectedLabels.includes('speech'))) out.push(fmtRow(r))

out.push('', '=== duration coverage (thread1) ===')
for (const d of w1.durationCoverage) out.push(JSON.stringify(d))

out.push('', '=== window coverage (thread1): n=' + w1.windowCoverage.length + ' ===')
const winAgg = {}
for (const w of w1.windowCoverage) {
  const key = w.scenario + ' [' + w.expectedLabels.join('+') + ']'
  const a = winAgg[key] = winAgg[key] || { n: 0, detected: {}, scoreSums: {} }
  a.n += 1
  for (const g of groups) {
    if (th[g]?.threshold != null && w.quality.ok && w.scores[g] >= th[g].threshold) a.detected[g] = (a.detected[g] || 0) + 1
  }
}
for (const [k, a] of Object.entries(winAgg)) out.push(`${k}: n=${a.n} detected=${JSON.stringify(a.detected)}`)

out.push('', '=== repeated 10s RSS samples (bytes) & latency ===')
for (const w of [w1, w2, w4]) out.push(`threads=${w.threads} rss=${JSON.stringify(w.resources.repeatedRssSamplesBytes)} growth=${w.resources.repeatedRssGrowthBytes} wall=${w.timing.repeated20WallMs} cpuMs=${w.resources.computeCpuMs} wallMs=${w.resources.computeWallMs}`)

out.push('', '=== thread consistency (scores identical across threads?) ===')
const scoreKeys = new Map(w1.rows.map(r => [r.id, r]))
let diffs = 0, maxDiff = 0
for (const w of [w2, w4]) for (const r of w.rows) { const b = scoreKeys.get(r.id); for (const g of groups) { const d = Math.abs(b.scores[g] - r.scores[g]); if (d > 1e-6) diffs += 1; if (d > maxDiff) maxDiff = d } }
out.push(`diffs=${diffs} maxDiff=${maxDiff}`)

out.push('', '=== native lifecycle & errorRecovery ===')
out.push(JSON.stringify(w1.nativeLifecycle))
out.push('errorRecovery thread1=' + JSON.stringify(w1.errorRecovery))

writeFileSync(join(EV, 'rows-analysis.txt'), out.join('\n') + '\n', 'utf8')
console.log('written rows-analysis.txt lines=' + out.length)
