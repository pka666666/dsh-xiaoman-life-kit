import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const EV = process.env.H05_R3_EVIDENCE_DIR || dirname(fileURLToPath(import.meta.url))
const RES = join(EV, 'raw-results-run3')
const read = name => JSON.parse(readFileSync(join(RES, name), 'utf8').replace(/^\uFEFF/, ''))
const s = read('summary.json')
const out = {}
out.status = s.status
out.environment = s.environment
out.model = s.model
out.runtime = s.runtime
out.storage = s.storage
out.dataset = s.dataset
out.labelCoverage = s.labelCoverage
out.thresholdPolicy = s.thresholdPolicy
out.calibrationThresholds = s.calibrationThresholds
out.performance = s.performance
out.cancellation = s.cancellation
out.limits = s.limits
out.evaluations = {}
for (const [threads, ev] of Object.entries(s.evaluations)) {
  out.evaluations[threads] = {
    unknown: ev.unknown,
    weakBackgroundMusic: ev.weakBackgroundMusic,
    mixedScenes: ev.mixedScenes,
    perGroup: Object.fromEntries(Object.entries(ev.perGroup).map(([g, m]) => [g, {
      tp: m.tp, fp: m.fp, fn: m.fn, tn: m.tn, precision: m.precision, recall: m.recall,
      f1: m.f1, falsePositiveRate: m.falsePositiveRate, falseNegativeRate: m.falseNegativeRate,
      prAuc: m.prAuc, averagePrecision: m.averagePrecision,
      brierScore: m.brierScore, expectedCalibrationError: m.expectedCalibrationError,
      threshold: m.threshold, support: m.support,
      reliabilityBins: m.reliabilityBins,
    }])),
  }
}
writeFileSync(join(EV, 'summary-extract.json'), JSON.stringify(out, null, 2) + '\n')
console.log(JSON.stringify({ status: out.status, environment: out.environment, model: out.model, storage: out.storage, dataset: out.dataset, calibrationThresholds: out.calibrationThresholds, performance: out.performance, cancellation: out.cancellation, unknown: out.evaluations['1'].unknown, weakMusic: out.evaluations['1'].weakBackgroundMusic, mixedScenes: out.evaluations['1'].mixedScenes }, null, 1))
console.log('--- perGroup (threads=1) ---')
for (const [g, m] of Object.entries(out.evaluations['1'].perGroup)) console.log(g, JSON.stringify({ tp: m.tp, fp: m.fp, fn: m.fn, tn: m.tn, precision: m.precision, recall: m.recall, f1: m.f1, fpr: m.falsePositiveRate, fnr: m.falseNegativeRate, prAuc: m.prAuc, ap: m.averagePrecision, brier: m.brierScore, ece: m.expectedCalibrationError, threshold: m.threshold }))
