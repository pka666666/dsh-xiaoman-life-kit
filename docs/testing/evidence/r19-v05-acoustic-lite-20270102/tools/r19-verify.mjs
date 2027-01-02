#!/usr/bin/env node
// R19-V05-ACOUSTIC-LITE / r19-verify.mjs
//
// Independent re-verification of the R18-D05-DATA-V3-PREP aggregation and its
// 228-item recompute claim, written from scratch (no import of v3-evaluate.mjs
// or v3-recompute.mjs). Reads only local frozen artifacts; emits aggregate
// results (no per-row truth labels or IDs).
//
// Usage:
//   node r19-verify.mjs --local <v3-local-dir> --published <evidence/results-dir> --out <json> [--checks-out <json>]

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].slice(2)] = process.argv[i + 1];
const load = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const round = (x) => (typeof x === 'number' ? Math.abs(x) < 1e-12 ? 0 : x : x);
const near = (a, b, tol = 1e-12) => {
  if (typeof b === 'number' && typeof a === 'number') return Math.abs(a - b) <= tol;
  return JSON.stringify(a) === JSON.stringify(b);
};

const localDir = args.local;
const pubDir = args.published;
const truth = load(join(localDir, 'v3-truth.json'));
const thresholds = load(join(localDir, 'thresholds.json'));
const localMetrics = load(join(localDir, 'metrics.json'));
const localSummary = load(join(localDir, 'prepare-summary.json'));
const pubMetrics = load(join(pubDir, 'metrics.json'));
const pubThresholds = load(join(pubDir, 'thresholds.json'));
const pubSummary = load(join(pubDir, 'prepare-summary.json'));
const pubRecompute = load(join(pubDir, 'recompute-check.json'));

const SCORE_AXES = ['wind', 'rain', 'water', 'speech', 'music', 'other'];
const TRUTH_AXES = ['wind', 'rain', 'water', 'speech', 'music', 'other', 'mechanical'];
const ENV_GATE = { precision: 0.8, recall: 0.7 };
const MUSIC_GATE = { precision: 0.8, recall: 0.8 };
const MUSIC_TIERS = [-6, -12, -18, -24];
const HELD_TIERS = [-18, -24];
const MIN_GROUPS = 2;

const out = { schema: 'r19-v05.acoustic-lite.verify.v1', checks: {} };
const results = [];
const addCheck = (group, name, ok, detail) => results.push({ group, name, ok: !!ok, ...(detail === undefined ? {} : { detail }) });

// ---------- 1. artifact hashes ------------------------------------------------
const hashes = {
  truth: sha(join(localDir, 'v3-truth.json')),
  thresholds: sha(join(localDir, 'thresholds.json')),
  metrics: sha(join(localDir, 'metrics.json')),
};
addCheck('hash', 'truthSha256==recompute-check.truthSha256', hashes.truth === pubRecompute.truthSha256, { local: hashes.truth, published: pubRecompute.truthSha256 });
addCheck('hash', 'thresholdsSha256==recompute-check.thresholdsSha256', hashes.thresholds === pubRecompute.thresholdsSha256, { local: hashes.thresholds, published: pubRecompute.thresholdsSha256 });
addCheck('hash', 'metricsSha256==recompute-check.metricsSha256', hashes.metrics === pubRecompute.metricsSha256, { local: hashes.metrics, published: pubRecompute.metricsSha256 });
addCheck('hash', 'published metrics equals local (trimmed)', JSON.stringify(localMetrics) === JSON.stringify(pubMetrics));
addCheck('hash', 'published thresholds equals local', JSON.stringify(thresholds) === JSON.stringify(pubThresholds));

// prepare-summary: published strips local-only group id detail + domainOverlap.detail
const stripLocalOnly = (s) => {
  const c = JSON.parse(JSON.stringify(s));
  for (const split of Object.keys(c.groupSupport || {})) {
    for (const axis of Object.keys(c.groupSupport[split] || {})) {
      delete c.groupSupport[split][axis].presentGroupIds;
      delete c.groupSupport[split][axis].absentGroupIds;
    }
  }
  if (c.domainOverlap && Array.isArray(c.domainOverlap.detail)) delete c.domainOverlap.detail;
  return c;
};
addCheck('hash', 'published prepare-summary equals local minus stripped local-only fields', JSON.stringify(stripLocalOnly(localSummary)) === JSON.stringify(pubSummary));

// score files: hash vs recompute-check.scoreArtifacts, row count 227 each
const scoresRoot = join(localDir, 'scores');
const scoreByCand = new Map();
const scoreMeta = {};
for (const d of readdirSync(scoresRoot).filter((n) => statSync(join(scoresRoot, n)).isDirectory()).sort()) {
  const files = readdirSync(join(scoresRoot, d)).filter((f) => /^scores-.*\.jsonl$/.test(f)).sort();
  const map = new Map();
  const fileInfo = [];
  let dup = 0;
  for (const f of files) {
    fileInfo.push({ file: f, sha256: sha(join(scoresRoot, d, f)) });
    for (const line of readFileSync(join(scoresRoot, d, f), 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const o = JSON.parse(line);
      if (map.has(o.blindId)) dup += 1;
      map.set(o.blindId, o);
    }
  }
  scoreByCand.set(d, map);
  scoreMeta[d] = { rows: map.size, dup, files: fileInfo };
  const pub = pubRecompute.scoreArtifacts?.[d];
  addCheck('scores', `${d}: rows==227`, map.size === 227, { rows: map.size, dup });
  addCheck('scores', `${d}: published recompute scoreRows & file sha256 match`, !!pub && pub.scoreRows === map.size && JSON.stringify(pub.scoreFiles) === JSON.stringify(fileInfo));
}
addCheck('scores', '4 candidates present', scoreByCand.size === 4, [...scoreByCand.keys()]);

// ---------- 2. independent recompute (228 checks) ----------------------------
function maxScore(line, axis) {
  let m = -Infinity;
  for (const w of line.windows || []) {
    const v = w?.groups?.scores?.[axis];
    if (typeof v === 'number' && Number.isFinite(v) && v > m) m = v;
  }
  return m === -Infinity ? null : m;
}

function selectSamples(split, axis, byId, opts = {}) {
  const { qualityMode = 'eligible', musicTiers = null, negatives = true } = opts;
  const rows = [];
  let maskedUnknown = 0, excludedQuality = 0, missing = 0, total = 0;
  for (const r of truth.rows) {
    if (split && r.split !== split) continue;
    total += 1;
    const reasons = r.quality?.reasons || [];
    let blocked;
    if (qualityMode === 'eligible') blocked = r.quality?.eligibleForPrimaryMetrics === false;
    else blocked = reasons.includes('defective-mix-no-music-render');
    if (blocked) { excludedQuality += 1; continue; }
    const cell = r.labels?.[axis];
    if (!cell || cell.state === 'uncertain' || (cell.state !== 'present' && cell.state !== 'absent')) { maskedUnknown += 1; continue; }
    const raw = byId.get(r.v3Id);
    const score = raw ? maxScore(raw, axis) : null;
    if (score === null) { missing += 1; continue; }
    const sample = { state: cell.state, score, groups: cell.groups || [], groupIds: r.groupIds || [], scenario: r.scenario, gainDb: r.musicGainDb };
    if (musicTiers) {
      const isPos = sample.state === 'present' && r.scenario === 'music-full-mix' && musicTiers.includes(r.musicGainDb);
      const isNeg = negatives && sample.state === 'absent';
      if (!isPos && !isNeg) continue;
    }
    rows.push(sample);
  }
  return { rows, maskedUnknown, excludedQuality, missing, total };
}

function confusion(samples, thr) {
  const c = { tp: 0, fp: 0, fn: 0, tn: 0 };
  const pg = new Set(); const ng = new Set();
  let pRows = 0, aRows = 0;
  for (const s of samples) {
    if (s.state === 'present') { pRows += 1; for (const g of s.groups) pg.add(g); if (s.score >= thr) c.tp += 1; else c.fn += 1; }
    else if (s.state === 'absent') { aRows += 1; for (const g of s.groups) ng.add(g); if (s.score >= thr) c.fp += 1; else c.tn += 1; }
  }
  const precision = c.tp + c.fp ? c.tp / (c.tp + c.fp) : null;
  const recall = c.tp + c.fn ? c.tp / (c.tp + c.fn) : null;
  const f1 = precision != null && recall != null && precision + recall > 0 ? 2 * precision * recall / (precision + recall) : null;
  return { ...c, precision, recall, f1, presentRows: pRows, absentRows: aRows, presentGroups: pg.size, absentGroups: ng.size };
}

function fitThreshold(samples) {
  const pos = samples.filter((s) => s.state === 'present');
  const neg = samples.filter((s) => s.state === 'absent');
  if (!pos.length || !neg.length) return null;
  const cuts = [...new Set(samples.map((s) => s.score))].sort((a, b) => a - b);
  let best = null;
  for (const t of cuts) {
    let tp = 0, fp = 0, fn = 0, tn = 0;
    for (const s of samples) {
      const pred = s.score >= t;
      if (s.state === 'present') { if (pred) tp += 1; else fn += 1; } else if (pred) fp += 1; else tn += 1;
    }
    const precision = tp + fp ? tp / (tp + fp) : 0;
    const recall = tp + fn ? tp / (tp + fn) : 0;
    const f1 = precision + recall ? 2 * precision * recall / (precision + recall) : 0;
    if (!best || f1 > best.f1 + 1e-12 || (Math.abs(f1 - best.f1) <= 1e-12 && t > best.threshold)) best = { threshold: t, tp, fp, fn, tn, precision, recall, f1 };
  }
  return best;
}

const checkList = [];
const expect = (group, name, actual, expected, tol = 1e-9) => {
  let ok;
  if (typeof expected === 'number' && typeof actual === 'number') ok = Math.abs(actual - expected) <= tol;
  else ok = JSON.stringify(actual) === JSON.stringify(expected);
  checkList.push({ group, name, ok, actual: round(actual), expected: round(expected) });
  return ok;
};
const expectExtra = (group, name, actual, expected, tol = 1e-9) => {
  let ok;
  if (typeof expected === 'number' && typeof actual === 'number') ok = Math.abs(actual - expected) <= tol;
  else ok = JSON.stringify(actual) === JSON.stringify(expected);
  addCheck(group, name, ok, ok ? undefined : { actual: round(actual), expected: round(expected) });
};

const fitFindings = {};
for (const [cand, byId] of scoreByCand) {
  const pubC = pubMetrics.candidates[cand];
  const thrC = thresholds.candidates[cand];
  fitFindings[cand] = {};
  for (const axis of ['wind', 'rain', 'water', 'speech', 'music']) {
    const thr = thrC?.[axis]?.threshold;
    const sel = selectSamples('test', axis, byId);
    const calc = confusion(sel.rows, thr);
    const p = pubC.axes[axis].test;
    for (const k of ['tp', 'fp', 'fn', 'tn', 'presentRows', 'absentRows', 'presentGroups', 'absentGroups']) expect(`${cand}/${axis}`, k, calc[k], p?.[k]);
    expect(`${cand}/${axis}`, 'precision', calc.precision, p?.precision, 1e-12);
    expect(`${cand}/${axis}`, 'recall', calc.recall, p?.recall, 1e-12);

    // tri-state accounting against published metrics
    expectExtra(`${cand}/${axis}`, 'testMaskedUnknown', sel.maskedUnknown, pubC.axes[axis].testMaskedUnknown);
    expectExtra(`${cand}/${axis}`, 'testExcludedQuality', sel.excludedQuality, pubC.axes[axis].testExcludedQuality);
    expectExtra(`${cand}/${axis}`, 'testMissingScore', sel.missing, pubC.axes[axis].testMissingScore);

    // independent calibration refit (no test data)
    const calSel = selectSamples('calibration', axis, byId);
    const fit = fitThreshold(calSel.rows);
    const pubFit = thrC?.[axis]?.fit;
    expectExtra(`${cand}/${axis}`, 'cal-refit threshold', fit?.threshold ?? null, thr, 1e-15);
    expectExtra(`${cand}/${axis}`, 'cal-refit f1', fit?.f1 ?? null, pubFit?.f1 ?? null, 1e-12);
    expectExtra(`${cand}/${axis}`, 'cal-refit tp/fp/fn/tn', fit ? `${fit.tp}/${fit.fp}/${fit.fn}/${fit.tn}` : null, pubFit ? `${pubFit.tp}/${pubFit.fp}/${pubFit.fn}/${pubFit.tn}` : null);

    // sensitivity (include clipped/loud/duplicate; drop only failed-mix renders)
    const sensSel = selectSamples('test', axis, byId, { qualityMode: 'non-defective' });
    const sens = confusion(sensSel.rows, thr);
    const ps = pubC.axes[axis].testSensitivityIncludeQualityFlagged;
    expectExtra(`${cand}/${axis}`, 'sensitivity tp/fp/fn/tn', `${sens.tp}/${sens.fp}/${sens.fn}/${sens.tn}`, ps ? `${ps.tp}/${ps.fp}/${ps.fn}/${ps.tn}` : null);

    // support gate matches
    const calGroups = { present: new Set(calSel.rows.filter((s) => s.state === 'present').flatMap((s) => s.groups)).size, absent: new Set(calSel.rows.filter((s) => s.state === 'absent').flatMap((s) => s.groups)).size };
    const testGroups = { present: calc.presentGroups, absent: calc.absentGroups };
    const enough = calGroups.present >= MIN_GROUPS && calGroups.absent >= MIN_GROUPS && testGroups.present >= MIN_GROUPS && testGroups.absent >= MIN_GROUPS;
    expectExtra(`${cand}/${axis}`, 'support.enough', enough, pubC.axes[axis].support?.enough);

    if (axis === 'music') {
      const held = confusion(selectSamples('test', axis, byId, { musicTiers: HELD_TIERS }).rows, thr);
      const pooled = confusion(selectSamples(null, axis, byId, { musicTiers: MUSIC_TIERS }).rows, thr);
      const hg = pubC.axes.music.musicGate.heldOutTest;
      const pg = pubC.axes.music.musicGate.pooledEvidencedTiers;
      expect(`${cand}/music`, 'held tp', held.tp, hg.tp);
      expect(`${cand}/music`, 'held fn', held.fn, hg.fn);
      expect(`${cand}/music`, 'held fp', held.fp, hg.fp);
      expect(`${cand}/music`, 'pooled tp', pooled.tp, pg.tp);
      expect(`${cand}/music`, 'pooled fp', pooled.fp, pg.fp);
      expect(`${cand}/music`, 'pooled fn', pooled.fn, pg.fn);
      expect(`${cand}/music`, 'pooled tn', pooled.tn, pg.tn);
    }
  }
}
addCheck('recompute', '228-check list length', checkList.length === 228, { count: checkList.length });
const failed = checkList.filter((c) => !c.ok);
addCheck('recompute', '228 independent checks all match', failed.length === 0 && pubRecompute.totalChecks === 228 && pubRecompute.allMatch === true, { failed: failed.length, failures: failed.slice(0, 12) });

// ---------- 3. tri-state truth table -----------------------------------------
const truthTable = {};
const truthTableEligible = {};
for (const split of ['calibration', 'test', 'all']) {
  truthTable[split] = {};
  truthTableEligible[split] = {};
  for (const axis of TRUTH_AXES) {
    const c = { present: 0, absent: 0, uncertain: 0 };
    const e = { present: 0, absent: 0, uncertain: 0, qualityExcluded: 0 };
    for (const r of truth.rows) {
      if (split !== 'all' && r.split !== split) continue;
      const st = r.labels?.[axis]?.state;
      if (st in c) c[st] += 1; else c.other = (c.other || 0) + 1;
      if (r.quality?.eligibleForPrimaryMetrics === false) { e.qualityExcluded += 1; continue; }
      if (st in e) e[st] += 1; else e.other = (e.other || 0) + 1;
    }
    truthTable[split][axis] = c;
    truthTableEligible[split][axis] = e;
  }
}
out.truthTable = truthTable;
out.truthTableEligible = truthTableEligible;

// absent provenance breakdown (why absence is verifiable)
const absentProv = {};
for (const r of truth.rows) {
  for (const axis of TRUTH_AXES) {
    const cell = r.labels?.[axis];
    if (cell?.state === 'absent') {
      absentProv[axis] ??= {};
      absentProv[axis][cell.provenance || 'none'] = (absentProv[axis][cell.provenance || 'none'] || 0) + 1;
    }
  }
}
out.absentProvenance = absentProv;

// verify every metric's absentRows equals only state==='absent' eligible rows; uncertain never negative
addCheck('tristate', 'test truth includes absent cells (V3 provides verified absence)', truthTable.test.rain.absent > 0 && truthTable.test.speech.absent > 0 && truthTable.test.music.absent > 0, truthTable.test);
const sampleSumCheck = [];
for (const [cand, byId] of scoreByCand) {
  for (const axis of ['wind', 'rain', 'water', 'speech', 'music']) {
    const sel = selectSamples('test', axis, byId);
    const evalRows = sel.rows.length;
    const te = truthTableEligible.test[axis];
    const t = truthTable.test[axis];
    const ok = evalRows === te.present + te.absent && sel.maskedUnknown === te.uncertain && sel.missing === 0
      && sel.total === t.present + t.absent + t.uncertain && sel.excludedQuality === te.qualityExcluded;
    sampleSumCheck.push({ cand, axis, ok, evalRows, present: te.present, absent: te.absent, uncertain: te.uncertain, maskedUnknown: sel.maskedUnknown, excludedQuality: sel.excludedQuality, missing: sel.missing });
  }
}
addCheck('tristate', 'evaluated rows == eligible present+absent; maskedUnknown == eligible uncertain; excludedQuality == quality-excluded rows; missingScore == 0 for all candidate/axis', sampleSumCheck.every((x) => x.ok), sampleSumCheck.filter((x) => !x.ok));

// mechanical unsupported + other insufficient across all candidates
const verdictSummary = {};
for (const [cand, byId] of scoreByCand) {
  const c = pubMetrics.candidates[cand];
  verdictSummary[cand] = { axes: {}, music: c.axes.music.verdict };
  for (const axis of TRUTH_AXES) verdictSummary[cand].axes[axis] = c.axes[axis].verdict?.status;
  addCheck('verdict', `${cand}: mechanical UNSUPPORTED`, c.axes.mechanical.verdict.status === 'UNSUPPORTED-NO-MODEL-HEAD');
  addCheck('verdict', `${cand}: other INSUFFICIENT (no absent groups)`, c.axes.other.verdict.status === 'INSUFFICIENT' && c.axes.other.support?.testAbsentGroups === 0 && c.axes.other.support?.calibrationAbsentGroups === 0);
}
out.verdicts = verdictSummary;

// threshold leakage counterfactual: how many thresholds would change if fit on
// calibration+test pooled instead of calibration only (quantifies whether the
// published thresholds look test-fitted -- rule says calibration only).
const leak = {};
let leakChanged = 0, leakTotal = 0;
for (const [cand, byId] of scoreByCand) {
  leak[cand] = {};
  for (const axis of ['wind', 'rain', 'water', 'speech', 'music']) {
    const pubThr = thresholds.candidates[cand]?.[axis]?.threshold;
    const cal = selectSamples('calibration', axis, byId).rows;
    const both = [...cal, ...selectSamples('test', axis, byId).rows];
    const fBoth = fitThreshold(both);
    leakTotal += 1;
    const changed = fBoth && pubThr != null && Math.abs(fBoth.threshold - pubThr) > 1e-15;
    if (changed) leakChanged += 1;
    leak[cand][axis] = { published: pubThr, pooledFit: fBoth?.threshold ?? null, changed };
  }
}
out.pooledFitCounterfactual = { total: leakTotal, changed: leakChanged, detail: leak };

out.summary = {
  totalChecks: results.length,
  failedChecks: results.filter((c) => !c.ok).length,
  recompute228: { count: checkList.length, failed: failed.length },
  allPass: results.every((c) => c.ok),
};
out.checks = results;
if (args.out) writeFileSync(args.out, JSON.stringify(out, null, 2));
if (args['checks-out']) writeFileSync(args['checks-out'], JSON.stringify({ schema: 'r19-v05.recompute-228.v1', totalChecks: checkList.length, failedChecks: failed.length, allMatch: failed.length === 0, checks: checkList }, null, 2));
console.log(JSON.stringify(out.summary, null, 2));
console.log(JSON.stringify(results.filter((c) => !c.ok), null, 2).slice(0, 2000));
if (!out.summary.allPass) process.exit(1);
