import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const EV = process.env.H05_R3_EVIDENCE_DIR || dirname(fileURLToPath(import.meta.url))
const read = (run, name) => JSON.parse(readFileSync(join(EV, 'raw-results-' + run, name), 'utf8').replace(/^\uFEFF/, ''))
const s = read('run3', 'summary.json')
const w1 = read('run3', 'worker-1-threads.json')
const meta = read('run3', 'assets-manifest.json')
const th = s.calibrationThresholds
const groups = ['wind', 'rain', 'water', 'speech', 'music', 'other']
const out = {}
// per-row/mixed detail
const fmt = r => ({ id: r.id, scenario: r.scenario, expected: r.expectedLabels.join('+'), scores: r.scores, top: [...r.events].sort((a, b) => b.prob - a.prob).slice(0, 4).map(e => `${e.name}:${e.prob.toFixed(3)}`) })
out.mixedWindMusic = w1.rows.filter(r => r.scenario === 'mixed-wind-music').map(fmt)
out.mixedRainSpeech = w1.rows.filter(r => r.scenario === 'mixed-rain-speech').map(fmt)
out.mixedWindRain = w1.rows.filter(r => r.scenario === 'mixed-wind-rain').map(fmt)
out.localized = w1.rows.filter(r => r.scenario.startsWith('localized-')).map(fmt)
// calibration positives score ranges
out.calibrationPositiveRanges = {}
for (const g of groups) {
  const vals = w1.rows.filter(r => r.split === 'calibration' && r.quality.ok && r.expectedLabels.some(l => ({ wind: 'wind', rain: 'rain', stream: 'water', water: 'water', speech: 'speech', music: 'music', other: 'other' }[l] === g))).map(r => r.scores[g]).sort((a, b) => a - b)
  const neg = w1.rows.filter(r => r.split === 'calibration' && r.quality.ok && !r.expectedLabels.some(l => ({ wind: 'wind', rain: 'rain', stream: 'water', water: 'water', speech: 'speech', music: 'music', other: 'other' }[l] === g))).map(r => r.scores[g]).sort((a, b) => b - a)
  out.calibrationPositiveRanges[g] = { positives: vals.length, posMin: vals[0], posMax: vals[vals.length - 1], posValues: [...new Set(vals)].slice(0, 12), negatives: neg.length, negTop5: neg.slice(0, 5), threshold: th[g]?.threshold ?? null }
}
// whole-test unknown ratio (predicted unknown = no group above threshold or quality not ok)
function predictedGroups(r) { return groups.filter(g => r.quality.ok && th[g]?.threshold != null && r.scores[g] >= th[g].threshold) }
const test = w1.rows.filter(r => r.split === 'test')
const anyDetected = test.filter(r => predictedGroups(r).length > 0)
out.testUnknownRatio = { testRows: test.length, predictedUnknown: test.filter(r => predictedGroups(r).length === 0).length, anyDetected: anyDetected.length, rate: Number((test.filter(r => predictedGroups(r).length === 0).length / test.length).toFixed(4)) }
out.testPerScenarioPrediction = {}
for (const r of test) { const k = r.scenario + ' [' + r.expectedLabels.join('+') + ']'; const a = out.testPerScenarioPrediction[k] = out.testPerScenarioPrediction[k] || { n: 0, predictedUnknown: 0, detected: {} }; a.n += 1; const pg = predictedGroups(r); if (!pg.length) a.predictedUnknown += 1; for (const g of pg) a.detected[g] = (a.detected[g] || 0) + 1 }
// per-thread metric comparison
out.threadMetrics = {}
for (const t of ['1', '2', '4']) { const e = s.evaluations[t]; out.threadMetrics[t] = { perGroup: Object.fromEntries(groups.map(g => [g, { tp: e.perGroup[g].tp, fp: e.perGroup[g].fp, fn: e.perGroup[g].fn, tn: e.perGroup[g].tn, precision: e.perGroup[g].precision, recall: e.perGroup[g].recall, f1: e.perGroup[g].f1, fpr: e.perGroup[g].falsePositiveRate, prAuc: e.perGroup[g].prAuc }])), unknown: e.unknown, mixed: e.mixedScenes } }
// reliability bins for speech/water/music (thread1)
out.reliability = {}
for (const g of ['water', 'speech', 'music']) out.reliability[g] = s.evaluations['1'].perGroup[g].reliabilityBins.filter(b => b.count > 0)
// quality rows and model top for unknowns
out.unknownRows = w1.rows.filter(r => r.split === 'test' && (!r.quality.ok || r.expectedLabels.length === 0 || r.scenario === 'digital-silence')).map(r => ({ ...fmt(r), qualityOk: r.quality.ok, qualityReasons: r.quality.reasons, rmsDbfs: r.quality.rmsDbfs }))
// dataset speech duration bug
out.speechDurationBug = { note: 'SAPI speech manifest rows have no durationSeconds field; qualityOf() in run-benchmark computes real duration from samples. Dataset overview counts only.' }
// assets manifest
out.assetsManifest = meta
// run-local wall time (from logs/manual) noted separately
writeFileSync(join(EV, 'report-data.json'), JSON.stringify(out, null, 2) + '\n')
console.log(JSON.stringify({ testUnknownRatio: out.testUnknownRatio, calibrationPositiveRanges: out.calibrationPositiveRanges, mixedWindMusic: out.mixedWindMusic.map(r => ({ id: r.id, music: r.scores.music, wind: r.scores.wind, top: r.top.slice(0, 2) })), mixedRainSpeech: out.mixedRainSpeech.map(r => ({ id: r.id, speech: r.scores.speech, rain: r.scores.rain })), localized: out.localized.map(r => ({ id: r.id, scores: r.scores })), reliability: out.reliability, threadMetricsKeys: Object.keys(out.threadMetrics) }, null, 1))
