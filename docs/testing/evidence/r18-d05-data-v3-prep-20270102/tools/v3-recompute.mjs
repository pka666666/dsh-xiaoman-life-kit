#!/usr/bin/env node
// R18-D05-DATA-V3-PREP / v3-recompute.mjs
//
// Independent recomputation of the published metrics from frozen local
// artifacts. This file intentionally does NOT import v3-evaluate.mjs: the
// aggregation, masking and confusion logic are re-implemented here with plain
// loops, then compared field-by-field against metrics.json.
//
// Usage:
//   node v3-recompute.mjs --truth v3-truth.json --thresholds thresholds.json \
//     --scores-root scores --metrics metrics.json --out recompute-check.json

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].slice(2)] = process.argv[i + 1];
const load = (p) => JSON.parse(readFileSync(p, 'utf8'));
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

const truth = load(args.truth);
const thresholds = load(args.thresholds);
const published = load(args.metrics);

const MUSIC_TIERS = [-6, -12, -18, -24];
const HELD_TIERS = [-18, -24];

function maxScore(line, axis) {
  let m = -Infinity;
  for (const w of line.windows || []) {
    const v = w?.groups?.scores?.[axis];
    if (typeof v === 'number' && Number.isFinite(v) && v > m) m = v;
  }
  return m === -Infinity ? null : m;
}

function readScores(dir) {
  const map = new Map();
  for (const f of readdirSync(dir).filter((x) => /^scores-.*\.jsonl$/.test(x))) {
    for (const line of readFileSync(join(dir, f), 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const o = JSON.parse(line);
      map.set(o.blindId, o);
    }
  }
  return map;
}

function confusion(rows) {
  const c = { tp: 0, fp: 0, fn: 0, tn: 0, presentRows: 0, absentRows: 0 };
  const pg = new Set();
  const ng = new Set();
  for (const r of rows) {
    if (r.state === 'present') {
      c.presentRows += 1;
      (r.groups || []).forEach((g) => pg.add(g));
      if (r.pred) c.tp += 1; else c.fn += 1;
    } else if (r.state === 'absent') {
      c.absentRows += 1;
      (r.groups || []).forEach((g) => ng.add(g));
      if (r.pred) c.fp += 1; else c.tn += 1;
    }
  }
  c.presentGroups = pg.size;
  c.absentGroups = ng.size;
  c.precision = c.tp + c.fp ? c.tp / (c.tp + c.fp) : null;
  c.recall = c.tp + c.fn ? c.tp / (c.tp + c.fn) : null;
  return c;
}

function select(rows, scores, axis, split, { qualityMode = 'eligible', tiers = null, positivesOnly = false } = {}) {
  const out = [];
  for (const r of rows) {
    if (split && r.split !== split) continue;
    const reasons = r.quality?.reasons || [];
    if (qualityMode === 'eligible' && r.quality?.eligibleForPrimaryMetrics === false) continue;
    if (qualityMode === 'non-defective' && reasons.includes('defective-mix-no-music-render')) continue;
    const cell = r.labels?.[axis];
    if (!cell || (cell.state !== 'present' && cell.state !== 'absent')) continue;
    const raw = scores.get(r.v3Id);
    const score = raw ? maxScore(raw, axis) : null;
    if (score == null) continue;
    if (tiers && !(cell.state === 'present' && r.scenario === 'music-full-mix' && tiers.includes(r.musicGainDb))
        && !(tiers.negatives && cell.state === 'absent')) {
      // tier gate keeps tier positives and (when requested) all negatives
      if (!(tiers.negatives && cell.state === 'absent')) continue;
    }
    if (positivesOnly && cell.state !== 'present') continue;
    out.push({
      state: cell.state, score, groups: cell.groups || [],
      scenario: r.scenario, gainDb: r.musicGainDb,
    });
  }
  return out;
}

const checks = [];
const check = (name, actual, expected, tol = 1e-9) => {
  let match;
  if (typeof expected === 'number' && expected !== null) {
    match = typeof actual === 'number' && Math.abs(actual - expected) <= tol;
  } else {
    match = JSON.stringify(actual) === JSON.stringify(expected);
  }
  checks.push({ name, match, actual, expected });
  return match;
};

const scoreArtifacts = {};
let allMatch = true;

for (const candDir of readdirSync(args['scores-root'], { withFileTypes: true }).filter((d) => d.isDirectory())) {
  const cand = candDir.name;
  const dir = join(args['scores-root'], cand);
  const scores = readScores(dir);
  scoreArtifacts[cand] = {
    scoreRows: scores.size,
    scoreFiles: readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => ({
      file: f, sha256: sha(join(dir, f)),
    })),
  };
  const pub = published.candidates[cand];
  if (!pub) { checks.push({ name: `${cand}:published-present`, match: false }); allMatch = false; continue; }

  for (const axis of ['wind', 'rain', 'water', 'speech', 'music']) {
    const thr = thresholds.candidates[cand]?.[axis]?.threshold;
    const testRows = select(truth.rows, scores, axis, 'test').map((s) => ({ ...s, pred: s.score >= thr }));
    const calc = confusion(testRows);
    const p = pub.axes[axis].test;
    for (const k of ['tp', 'fp', 'fn', 'tn', 'presentRows', 'absentRows', 'presentGroups', 'absentGroups']) {
      check(`${cand}/${axis}/test/${k}`, calc[k], p?.[k]);
    }
    check(`${cand}/${axis}/test/precision`, calc.precision, p?.precision, 1e-12);
    check(`${cand}/${axis}/test/recall`, calc.recall, p?.recall, 1e-12);

    if (axis === 'music') {
      const heldPos = select(truth.rows, scores, axis, 'test', { tiers: HELD_TIERS }).filter((s) => s.state === 'present');
      const heldNeg = select(truth.rows, scores, axis, 'test').filter((s) => s.state === 'absent');
      const held = confusion([...heldPos, ...heldNeg].map((s) => ({ ...s, pred: s.score >= thr })));
      check(`${cand}/music/held/tp`, held.tp, pub.axes.music.musicGate.heldOutTest.tp);
      check(`${cand}/music/held/fn`, held.fn, pub.axes.music.musicGate.heldOutTest.fn);
      check(`${cand}/music/held/fp`, held.fp, pub.axes.music.musicGate.heldOutTest.fp);

      const poolPos = select(truth.rows, scores, axis, null, { tiers: MUSIC_TIERS }).filter((s) => s.state === 'present');
      const poolNeg = select(truth.rows, scores, axis, null).filter((s) => s.state === 'absent');
      const pool = confusion([...poolPos, ...poolNeg].map((s) => ({ ...s, pred: s.score >= thr })));
      check(`${cand}/music/pooled/tp`, pool.tp, pub.axes.music.musicGate.pooledEvidencedTiers.tp);
      check(`${cand}/music/pooled/fp`, pool.fp, pub.axes.music.musicGate.pooledEvidencedTiers.fp);
      check(`${cand}/music/pooled/fn`, pool.fn, pub.axes.music.musicGate.pooledEvidencedTiers.fn);
      check(`${cand}/music/pooled/tn`, pool.tn, pub.axes.music.musicGate.pooledEvidencedTiers.tn);
    }
  }
}

for (const c of checks) if (!c.match) allMatch = false;

const out = {
  schema: 'r18-d05.recompute-check.v1',
  generatedAt: new Date().toISOString(),
  independentImplementation: true,
  truthSha256: sha(args.truth),
  thresholdsSha256: sha(args.thresholds),
  metricsSha256: sha(args.metrics),
  scoreArtifacts,
  totalChecks: checks.length,
  failedChecks: checks.filter((c) => !c.match).length,
  allMatch,
  failures: checks.filter((c) => !c.match),
};
if (args.out) writeFileSync(args.out, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ allMatch, total: out.totalChecks, failed: out.failedChecks, scoreRows: Object.fromEntries(Object.entries(scoreArtifacts).map(([k, v]) => [k, v.scoreRows])) }, null, 2));
if (!allMatch) process.exit(1);
