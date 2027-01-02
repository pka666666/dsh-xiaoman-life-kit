#!/usr/bin/env node
// R18-D05-DATA-V3-PREP / v3-evaluate.mjs
//
// Tri-state, group-aware evaluator for V3 truth + pinned sherpa-onnx scores.
// Fixes the R17 evaluator defects:
//   * no fixed 101-row input cap (streams JSONL; any N);
//   * duration comes from WAV-derived manifest/truth, not hard-coded 10s;
//   * scenarios come from frozen V3 construction mapping, not name regexes;
//   * uncertain labels are masked per class and are NEVER counted as negatives;
//   * mechanical and other are separate axes (no alias);
//   * thresholds are fit on calibration only and applied once to test;
//   * source-group support and music gain tiers are reported explicitly.
//
// Subcommands:
//   fit     --truth v3-truth.json --scores-root <dir> --out thresholds.json
//   report  --truth ... --scores-root ... --thresholds thresholds.json --out metrics.json
//              [--predictions-dir <local-dir>]
//
// Scores layout: <scores-root>/<candidate>/scores-*.jsonl (runner output).
// Research-only lightweight engineering screen; not a statistical certification.

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

export const SCORE_AXES = ['wind', 'rain', 'water', 'speech', 'music', 'other'];
export const TRUTH_AXES = [...SCORE_AXES, 'mechanical'];
export const ENV_GATE = { precision: 0.8, recall: 0.7 };
export const MUSIC_GATE = { precision: 0.8, recall: 0.8 };
export const MUSIC_GATE_TIERS = [-6, -12, -18, -24];
export const MUSIC_DESCRIPTIVE_TIERS = [-30, -36];
export const MIN_GROUPS = 2;

const loadJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, ''));
const sha256File = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

// ---- score aggregation ----------------------------------------------------
// One row may have multiple windows; the row score is the max window score
// (same rule as the frozen R5 blind evaluator). Exported for independent
// recompute tests.
export function rowScore(scoreRow, axis) {
  const windows = Array.isArray(scoreRow?.windows) ? scoreRow.windows : [];
  let best = -Infinity;
  for (const w of windows) {
    const s = w?.groups?.scores?.[axis];
    if (typeof s === 'number' && Number.isFinite(s) && s > best) best = s;
  }
  return best === -Infinity ? null : best;
}

export function loadScores(scoresRoot) {
  // candidate -> Map(v3Id -> raw score line)
  const out = new Map();
  if (!existsSync(scoresRoot)) throw new Error(`scores root missing: ${scoresRoot}`);
  for (const candDir of readdirSync(scoresRoot, { withFileTypes: true })) {
    if (!candDir.isDirectory()) continue;
    const dir = join(scoresRoot, candDir.name);
    const files = readdirSync(dir).filter((f) => /^scores-.*\.jsonl$/.test(f)).sort();
    if (!files.length) continue;
    const byId = new Map();
    for (const f of files) {
      const text = readFileSync(join(dir, f), 'utf8');
      for (const line of text.split(/\r?\n/)) {
        const t = line.trim();
        if (!t) continue;
        const obj = JSON.parse(t);
        if (!obj.blindId) continue;
        if (byId.has(obj.blindId)) throw new Error(`duplicate score id ${obj.blindId} in ${f}`);
        byId.set(obj.blindId, obj);
      }
    }
    out.set(candDir.name, byId);
  }
  return out;
}

// ---- sample selection -----------------------------------------------------
// qualityMode:
//   'eligible'      primary: exclude all QC-isolated rows (clipping/near-full/
//                   defective render/duplicate cluster)
//   'non-defective' sensitivity: retain clipped/loud/duplicate rows, exclude
//                   only constructions whose label is invalid (failed mix)
function qualityBlocked(r, qualityMode) {
  const reasons = r.quality?.reasons || [];
  if (qualityMode === 'non-defective') {
    return reasons.includes('defective-mix-no-music-render');
  }
  return r.quality?.eligibleForPrimaryMetrics === false;
}

function axisSamples(truthRows, scoreById, axis, { split, qualityMode = 'eligible' } = {}) {
  const samples = [];
  let maskedUnknown = 0;
  let excludedQuality = 0;
  let missingScore = 0;
  let splitCount = 0;
  for (const r of truthRows) {
    if (split && r.split !== split) continue;
    splitCount += 1;
    if (qualityBlocked(r, qualityMode)) { excludedQuality += 1; continue; }
    const cell = r.labels?.[axis];
    if (!cell || cell.state === 'uncertain') { maskedUnknown += 1; continue; }
    if (cell.state !== 'present' && cell.state !== 'absent') { maskedUnknown += 1; continue; }
    const raw = scoreById?.get(r.v3Id);
    const score = raw ? rowScore(raw, axis === 'mechanical' ? null : axis) : null;
    if (score === null) { missingScore += 1; continue; }
    // Groups are the label-contributing source groups recorded by prepare
    // (stem groups for presents, verified source groups for absences), not
    // every lineage id.
    const groups = Array.isArray(cell.groups) && cell.groups.length
      ? cell.groups
      : (Array.isArray(r.groupIds) ? r.groupIds : []);
    samples.push({
      id: r.v3Id,
      state: cell.state,
      score,
      groups,
      scenario: r.scenario,
      gainDb: r.musicGainDb,
      split: r.split,
    });
  }
  return { samples, maskedUnknown, excludedQuality, missingScore, splitCount };
}

function groupCounts(samples, polarity) {
  const set = new Set();
  for (const s of samples) {
    if (polarity === 'present' && s.state === 'present') s.groups.forEach((g) => set.add(g));
    if (polarity === 'absent' && s.state === 'absent') s.groups.forEach((g) => set.add(g));
  }
  return set.size;
}

// ---- threshold fitting (calibration only) ---------------------------------
// Maximize F1 over observed score cut points; ties choose the HIGHER threshold
// (precision-oriented, bounded false triggers). Returns null when support is
// insufficient; never looks at test data.
export function fitThreshold(samples) {
  const pos = samples.filter((s) => s.state === 'present');
  const neg = samples.filter((s) => s.state === 'absent');
  if (!pos.length || !neg.length) return null;
  const cutPoints = [...new Set(samples.map((s) => s.score))].sort((a, b) => a - b);
  let best = null;
  for (const thr of cutPoints) {
    let tp = 0, fp = 0, fn = 0, tn = 0;
    for (const s of samples) {
      const pred = s.score >= thr;
      if (s.state === 'present' && pred) tp += 1;
      else if (s.state === 'present') fn += 1;
      else if (s.state === 'absent' && pred) fp += 1;
      else tn += 1;
    }
    const precision = tp + fp ? tp / (tp + fp) : 0;
    const recall = tp + fn ? tp / (tp + fn) : 0;
    const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
    const cand = { threshold: thr, tp, fp, fn, tn, precision, recall, f1 };
    if (!best
      || f1 > best.f1 + 1e-12
      || (Math.abs(f1 - best.f1) <= 1e-12 && thr > best.threshold)) {
      best = cand;
    }
  }
  return best;
}

export function confusionAt(samples, threshold) {
  const c = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const s of samples) {
    const pred = s.score >= threshold;
    if (s.state === 'present' && pred) c.tp += 1;
    else if (s.state === 'present') c.fn += 1;
    else if (s.state === 'absent' && pred) c.fp += 1;
    else c.tn += 1;
  }
  c.precision = c.tp + c.fp ? c.tp / (c.tp + c.fp) : null;
  c.recall = c.tp + c.fn ? c.tp / (c.tp + c.fn) : null;
  c.f1 = c.precision != null && c.recall != null && c.precision + c.recall > 0
    ? (2 * c.precision * c.recall) / (c.precision + c.recall) : null;
  c.presentGroups = groupCounts(samples, 'present');
  c.absentGroups = groupCounts(samples, 'absent');
  c.presentRows = samples.filter((s) => s.state === 'present').length;
  c.absentRows = samples.filter((s) => s.state === 'absent').length;
  return c;
}

function supportStatus(calGroups, testGroups) {
  const calPosG = calGroups?.present ?? 0;
  const calNegG = calGroups?.absent ?? 0;
  const testPosG = testGroups?.present ?? 0;
  const testNegG = testGroups?.absent ?? 0;
  const enough = calPosG >= MIN_GROUPS && calNegG >= MIN_GROUPS
    && testPosG >= MIN_GROUPS && testNegG >= MIN_GROUPS;
  return {
    enough,
    calibrationPresentGroups: calPosG,
    calibrationAbsentGroups: calNegG,
    testPresentGroups: testPosG,
    testAbsentGroups: testNegG,
  };
}

function groupsOf(samples) {
  return { present: groupCounts(samples, 'present'), absent: groupCounts(samples, 'absent') };
}

// Music gate slice: evidenced full-bed tiers plus verified negatives.
function musicGateConfusion(sel, threshold, tiers) {
  if (threshold == null) return null;
  const pos = sel.samples.filter((s) => s.state === 'present'
    && s.scenario === 'music-full-mix' && tiers.includes(s.gainDb));
  const neg = sel.samples.filter((s) => s.state === 'absent');
  return confusionAt([...pos, ...neg], threshold);
}

function rowSupportWarning(metrics) {
  if (!metrics) return null;
  const n = (metrics.presentRows || 0) + (metrics.absentRows || 0);
  if (metrics.presentRows < 10 || metrics.absentRows < 10 || n < 20) {
    return `VERY-SMALL-ROW-N: ${metrics.presentRows} positive / ${metrics.absentRows} negative eligible rows; group minimum met but estimate is unstable`;
  }
  return null;
}

function gateVerdict(axis, metrics, support, thresholds) {
  if (axis === 'mechanical') {
    return { status: 'UNSUPPORTED-NO-MODEL-HEAD', reason: 'pinned AudioSet group scorer has no mechanical output; labels retained separately, no P/R claim' };
  }
  if (!thresholds?.[axis]) return { status: 'INSUFFICIENT', reason: 'no calibration threshold (missing positives/negatives/groups)' };
  if (!support.enough) return { status: 'INSUFFICIENT', reason: 'fewer than 2 independent source groups per polarity in calibration or test', support };
  if (!metrics || metrics.precision == null || metrics.recall == null) {
    return { status: 'INSUFFICIENT', reason: 'zero evaluable test rows after masking/exclusions' };
  }
  const gate = axis === 'music' ? MUSIC_GATE : ENV_GATE;
  const pass = metrics.precision >= gate.precision && metrics.recall >= gate.recall;
  return {
    status: pass ? 'PASS-LIGHTWEIGHT-SCREEN' : 'FAIL-LIGHTWEIGHT-SCREEN',
    gate,
    precision: metrics.precision,
    recall: metrics.recall,
    note: 'small-sample engineering screen only; not a statistical certification or generalization claim',
  };
}

// ---- per-tier / scenario slices -------------------------------------------
function sliceMetrics(samples, threshold, predicate) {
  const sub = samples.filter(predicate);
  if (!sub.length || threshold == null) return null;
  const c = confusionAt(sub, threshold);
  return { rows: sub.length, ...c };
}

function musicSlices(samples, threshold) {
  const out = {};
  for (const db of [...MUSIC_GATE_TIERS, ...MUSIC_DESCRIPTIVE_TIERS]) {
    const m = sliceMetrics(
      samples.filter((s) => s.state === 'present'),
      threshold,
      (s) => s.scenario === 'music-full-mix' && s.gainDb === db,
    );
    if (m) out[`${db}dB-full-mix`] = m;
    const ins = sliceMetrics(
      samples.filter((s) => s.state === 'present'),
      threshold,
      (s) => s.scenario === 'music-short-insert' && s.gainDb === db,
    );
    if (ins) out[`${db}dB-short-insert`] = ins;
  }
  return out;
}

// Mixed-scene joint recall is computed at report level where every axis has
// its own frozen threshold (see computeJointScenes).
function computeJointScenes(truthRows, scoreById, thresholds, split) {
  const rows = truthRows.filter((r) => r.split === split
    && r.scenario === 'env-cross-mix'
    && r.quality?.eligibleForPrimaryMetrics !== false);
  let jointHits = 0;
  let evaluable = 0;
  const perRow = [];
  for (const r of rows) {
    const required = SCORE_AXES.filter((a) => r.labels?.[a]?.state === 'present');
    if (!required.length || required.some((a) => !thresholds[a])) continue;
    const raw = scoreById.get(r.v3Id);
    if (!raw) continue;
    evaluable += 1;
    const hits = {};
    let all = true;
    for (const a of required) {
      const score = rowScore(raw, a);
      const hit = score != null && score >= thresholds[a];
      hits[a] = hit;
      if (!hit) all = false;
    }
    if (all) jointHits += 1;
    perRow.push({ scenario: r.scenario, required, allDetected: all, hits });
  }
  return { evaluableRows: evaluable, jointRecall: evaluable ? jointHits / evaluable : null, jointHits, detail: perRow };
}

// ---- phases ---------------------------------------------------------------
function phaseFit(truth, scoresRoot) {
  const scores = loadScores(scoresRoot);
  const thresholds = { schema: 'r18-d05.thresholds.v1', fitSplit: 'calibration', candidates: {} };
  for (const [candidate, byId] of scores) {
    thresholds.candidates[candidate] = {};
    for (const axis of SCORE_AXES) {
      const sel = axisSamples(truth.rows, byId, axis, { split: 'calibration' });
      const fit = fitThreshold(sel.samples);
      const presentGroups = groupCounts(sel.samples, 'present');
      const absentGroups = groupCounts(sel.samples, 'absent');
      thresholds.candidates[candidate][axis] = {
        threshold: fit?.threshold ?? null,
        fit: fit ? {
          tp: fit.tp, fp: fit.fp, fn: fit.fn, tn: fit.tn,
          precision: fit.precision, recall: fit.recall, f1: fit.f1,
        } : null,
        presentRows: sel.samples.filter((s) => s.state === 'present').length,
        absentRows: sel.samples.filter((s) => s.state === 'absent').length,
        presentGroups,
        absentGroups,
        maskedUnknown: sel.maskedUnknown,
        excludedQuality: sel.excludedQuality,
        missingScore: sel.missingScore,
        fitEligible: presentGroups >= MIN_GROUPS && absentGroups >= MIN_GROUPS && !!fit,
      };
    }
  }
  return thresholds;
}

function phaseReport(truth, scoresRoot, thresholdsDoc, predictionsDir) {
  const scores = loadScores(scoresRoot);
  const report = {
    schema: 'r18-d05.metrics.v1',
    generatedAt: new Date().toISOString(),
    fixedRefs: truth.fixedRefs,
    policy: truth.policy,
    gateTargets: { env: ENV_GATE, music: MUSIC_GATE, minGroupsPerPolarity: MIN_GROUPS },
    candidates: {},
  };
  if (predictionsDir) mkdirSync(predictionsDir, { recursive: true });

  for (const [candidate, byId] of scores) {
    const thrAll = thresholdsDoc.candidates?.[candidate] || {};
    const cand = { axes: {}, musicSlices: {}, mixedScenes: {}, runner: null };

    for (const axis of TRUTH_AXES) {
      if (axis === 'mechanical') {
        cand.axes[axis] = {
          support: null,
          verdict: gateVerdict(axis),
          note: 'mechanical labels are preserved on a separate axis; pinned scorer has no mechanical head',
        };
        continue;
      }
      const thrInfo = thrAll[axis];
      const threshold = thrInfo?.threshold ?? null;
      const testSel = axisSamples(truth.rows, byId, axis, { split: 'test' });
      const calSel = axisSamples(truth.rows, byId, axis, { split: 'calibration' });
      const sensSel = axisSamples(truth.rows, byId, axis, { split: 'test', qualityMode: 'non-defective' });
      const allSel = axisSamples(truth.rows, byId, axis, {});
      const testGroups = groupsOf(testSel.samples);
      const calGroups = groupsOf(calSel.samples);
      const support = supportStatus(calGroups, testGroups);
      const testMetrics = threshold != null ? confusionAt(testSel.samples, threshold) : null;
      const calMetrics = threshold != null ? confusionAt(calSel.samples, threshold) : null;
      const sensitivityMetrics = threshold != null ? confusionAt(sensSel.samples, threshold) : null;

      const base = {
        threshold,
        thresholdFit: thrInfo?.fit ?? null,
        support,
        test: testMetrics,
        calibrationInSample: calMetrics,
        testSensitivityIncludeQualityFlagged: sensitivityMetrics,
        testMaskedUnknown: testSel.maskedUnknown,
        testExcludedQuality: testSel.excludedQuality,
        testMissingScore: testSel.missingScore,
      };

      if (axis === 'music') {
        const heldOutGate = musicGateConfusion(testSel, threshold, [-18, -24]);
        const pooledGate = musicGateConfusion(allSel, threshold, MUSIC_GATE_TIERS);
        const sensitivityGate = musicGateConfusion(sensSel, threshold, [-18, -24]);
        let status;
        if (!support.enough || !thrInfo?.fitEligible || !pooledGate || !heldOutGate) {
          status = 'INSUFFICIENT';
        } else {
          const pooledPass = pooledGate.precision >= MUSIC_GATE.precision && pooledGate.recall >= MUSIC_GATE.recall;
          const heldPass = heldOutGate.precision >= MUSIC_GATE.precision && heldOutGate.recall >= MUSIC_GATE.recall;
          // Conservative: pass only when both the owner-specified pooled
          // evidenced-tier gate and the untouched held-out test gate clear.
          status = pooledPass && heldPass ? 'PASS-LIGHTWEIGHT-SCREEN' : 'FAIL-LIGHTWEIGHT-SCREEN';
        }
        cand.axes[axis] = {
          ...base,
          musicGate: {
            target: MUSIC_GATE,
            pooledEvidencedTiers: { scope: 'cal+test full mixes -6/-12/-18/-24 dB + verified negatives', ...pooledGate },
            heldOutTest: { scope: 'test full mixes -18/-24 dB + verified negatives', ...heldOutGate },
            sensitivityIncludeQualityFlagged: { scope: 'same held-out scope, clipped/loud rows retained except invalid renders', ...sensitivityGate },
          },
          verdict: {
            status,
            gate: MUSIC_GATE,
            precision: pooledGate?.precision ?? null,
            recall: pooledGate?.recall ?? null,
            heldOutPrecision: heldOutGate?.precision ?? null,
            heldOutRecall: heldOutGate?.recall ?? null,
            rowSupportWarning: rowSupportWarning(heldOutGate),
            note: 'pooled owner gate plus held-out confirmation; inserts and -30/-36 dB are descriptive only',
          },
        };
        cand.musicSlices = {
          test: musicSlices(testSel.samples, threshold),
          pooledEvidencedTiers: pooledGate,
        };
      } else {
        const verdict = (!support.enough || !thrInfo?.fitEligible)
          ? { status: 'INSUFFICIENT', reason: 'fewer than 2 independent source groups per polarity in calibration/test or no fitted threshold', support }
          : gateVerdict(axis, testMetrics, support, { [axis]: threshold });
        const smallN = rowSupportWarning(testMetrics);
        if (smallN && verdict.status !== 'INSUFFICIENT') verdict.rowSupportWarning = smallN;
        cand.axes[axis] = { ...base, verdict };
      }

      if (predictionsDir && threshold != null) {
        const lines = [];
        for (const s of testSel.samples) {
          lines.push(JSON.stringify({ v3Id: s.id, axis, truth: s.state, score: s.score, threshold, predictedPositive: s.score >= threshold }));
        }
        writeFileSync(join(predictionsDir, `${candidate}__${axis}__test-predictions.jsonl`), lines.join('\n') + '\n');
      }
    }

    cand.mixedScenes.test = computeJointScenes(truth.rows, byId, Object.fromEntries(
      SCORE_AXES.map((a) => [a, thrAll[a]?.threshold ?? null]),
    ), 'test');

    // runner resource summary if present
    const rs = join(scoresRoot, candidate, 'compare-summary.json');
    if (existsSync(rs)) {
      try {
        const doc = loadJson(rs);
        cand.runner = {
          complete: doc.complete,
          plannedWindowCalls: doc.plannedWindowCalls,
          host: doc.host,
          runs: (doc.runs || []).map((r) => ({
            tag: r.tag, complete: r.complete, rowsScored: r.rowsScored,
            rowsRequested: r.rowsRequested, elapsedMs: r.elapsedMs,
            parentRssGrowthMiB: r.parentRssGrowthMiB,
            workerRssEndMiB: r.worker?.rssEnd ? Number((r.worker.rssEnd / 2 ** 20).toFixed(1)) : null,
            workerRssPeakMiB: r.worker?.maxRssBytes
              ? Number((r.worker.maxRssBytes / 2 ** 20).toFixed(1))
              : (r.worker?.rssPeakMiB ?? null),
            computeCalls: r.worker?.calls ?? null,
            coldMs: r.worker?.coldMs ?? null,
            outputErrors: r.outputErrors,
            stderrTail: r.stderrTail,
          })),
        };
      } catch { /* summary optional */ }
    }
    report.candidates[candidate] = cand;
  }
  return report;
}

function parseCli(argv) {
  const [cmd, ...rest] = argv;
  const a = { _: cmd };
  for (let i = 0; i < rest.length; i += 1) {
    if (rest[i].startsWith('--')) a[rest[i].slice(2)] = rest[++i];
  }
  return a;
}

function main() {
  const a = parseCli(process.argv.slice(2));
  if (!a.truth || !a['scores-root']) throw new Error('--truth and --scores-root required');
  const truth = loadJson(a.truth);
  if (a._ === 'fit') {
    if (!a.out) throw new Error('--out required');
    const doc = phaseFit(truth, a['scores-root']);
    doc.truthSha256 = sha256File(a.truth);
    writeFileSync(a.out, JSON.stringify(doc, null, 2));
    console.log(JSON.stringify(doc, null, 2));
  } else if (a._ === 'report') {
    if (!a.thresholds || !a.out) throw new Error('--thresholds and --out required');
    const thresholds = loadJson(a.thresholds);
    const doc = phaseReport(truth, a['scores-root'], thresholds, a['predictions-dir']);
    doc.truthSha256 = sha256File(a.truth);
    doc.thresholdsSha256 = sha256File(a.thresholds);
    writeFileSync(a.out, JSON.stringify(doc, null, 2));
    console.log(JSON.stringify(doc, null, 2));
  } else {
    throw new Error(`unknown subcommand ${a._}; use fit|report`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
