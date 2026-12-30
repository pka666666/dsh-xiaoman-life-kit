import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
const EV = process.env.H05_R3_EVIDENCE_DIR || dirname(fileURLToPath(import.meta.url))
const read = (run, name) => JSON.parse(readFileSync(join(EV, 'raw-results-' + run, name), 'utf8').replace(/^\uFEFF/, ''))
const a = read('run3', 'summary.json'), b = read('run4', 'summary.json')
const out = {}
out.modelIdentical = JSON.stringify(a.model) === JSON.stringify(b.model)
out.assetsIdentical = a.model.modelSha256 === b.model.modelSha256 && a.model.labelsSha256 === b.model.labelsSha256
out.thresholdsIdentical = JSON.stringify(a.calibrationThresholds) === JSON.stringify(b.calibrationThresholds)
out.evaluationsIdentical = JSON.stringify(a.evaluations) === JSON.stringify(b.evaluations)
out.storage = { run3: a.storage, run4: b.storage }
out.performance = { run3: a.performance, run4: b.performance }
out.cancellation = { run3: a.cancellation, run4: b.cancellation }
out.threadConsistency = {}
for (const run of ['run3', 'run4']) {
  const w1 = read(run, 'worker-1-threads.json'), w2 = read(run, 'worker-2-threads.json'), w4 = read(run, 'worker-4-threads.json')
  let diffs = 0
  for (const [wa, wb] of [[w1, w2], [w1, w4]]) for (const r of wa.rows) { const o = wb.rows.find(x => x.id === r.id); for (const g of Object.keys(r.scores)) if (Math.abs(o.scores[g] - r.scores[g]) > 1e-9) diffs += 1 }
  out.threadConsistency[run] = diffs
}
writeFileSync(join(EV, 'run3-vs-run4.json'), JSON.stringify(out, null, 2) + '\n')
console.log(JSON.stringify({ modelIdentical: out.modelIdentical, thresholdsIdentical: out.thresholdsIdentical, evaluationsIdentical: out.evaluationsIdentical, threadScoreDiffs: out.threadConsistency, storage: out.storage }, null, 1))
console.log('--- performance run4 ---')
for (const p of b.performance) console.log(JSON.stringify({ threads: p.threads, moduleLoadMs: p.moduleLoadMs, modelInitMs: p.modelInitMs, coldStartTotalMs: p.coldStartTotalMs, p50: p.repeated10sP50Ms, p95: p.repeated10sP95Ms, rtf50: p.repeated10sRtfP50, rtf95: p.repeated10sRtfP95, peakRss: p.peakSampledRssBytes, maxRss: p.processMaxRssBytes, cpu1: p.cpuSingleCoreEquivalentPercent, cpuNorm: p.cpuMachineNormalizedPercent, growth: p.repeatedRssGrowthBytes }))
console.log('cancel run4:', JSON.stringify(b.cancellation))
console.log('--- performance run3 ---')
for (const p of a.performance) console.log(JSON.stringify({ threads: p.threads, moduleLoadMs: p.moduleLoadMs, modelInitMs: p.modelInitMs, coldStartTotalMs: p.coldStartTotalMs, p50: p.repeated10sP50Ms, p95: p.repeated10sP95Ms, rtf50: p.repeated10sRtfP50, rtf95: p.repeated10sRtfP95, peakRss: p.peakSampledRssBytes, maxRss: p.processMaxRssBytes, cpu1: p.cpuSingleCoreEquivalentPercent, cpuNorm: p.cpuMachineNormalizedPercent, growth: p.repeatedRssGrowthBytes }))
