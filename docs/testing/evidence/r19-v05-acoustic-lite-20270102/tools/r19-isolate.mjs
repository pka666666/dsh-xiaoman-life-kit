#!/usr/bin/env node
// R19-V05-ACOUSTIC-LITE / r19-isolate.mjs
//
// Conservative source-domain isolation re-analysis using ONLY existing local
// V3 scores + truth and the public V2 manifests. No new inference, no new
// material. Steps:
//   1. independently reconstruct cross-split artist / archive domains from the
//      public V2 license ledger + group manifest;
//   2. drop EVERY row whose lineage touches an overlapping domain (both splits)
//      in addition to the primary quality exclusions;
//   3. re-fit calibration thresholds on the isolated calibration rows with the
//      same frozen rule (max F1, ties -> higher threshold) and evaluate once on
//      the isolated test rows;
//   4. report post-hoc re-analysis numbers and whether the lightweight screen
//      verdict changes. THIS IS NOT A NEW BLIND TEST: the test rows and their
//      labels were already seen in R18.
//
// Usage: node r19-isolate.mjs --local <v3-local> --v2 <v2-data-local> --out <json>

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].slice(2)] = process.argv[i + 1];
const load = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));

const localDir = args.local;
const v2Dir = args.v2;
const truth = load(join(localDir, 'v3-truth.json'));
const idMap = load(join(localDir, 'id-mapping.json'));
const v2Truth = load(join(v2Dir, 'truth', 'blind-truth.json'));
const ledger = load(join(v2Dir, 'manifests', 'license-ledger.json'));
const manifest = load(join(v2Dir, 'manifests', 'group-manifest.json'));

const MIN_GROUPS = 2;
const ENV_GATE = { precision: 0.8, recall: 0.7 };
const MUSIC_GATE = { precision: 0.8, recall: 0.8 };
const MUSIC_TIERS = [-6, -12, -18, -24];
const HELD_TIERS = [-18, -24];
const AXES = ['wind', 'rain', 'water', 'speech', 'music'];

// -------- 1. domain overlap reconstruction ----------------------------------
const groupSplit = new Map();
for (const g of manifest.groups) groupSplit.set(g.sourceGroupId, g.split);
const lane = new Map(); // group -> lineage split set (from truth rows)
for (const r of truth.rows) for (const g of r.groupIds || []) {
  if (!lane.has(g)) lane.set(g, new Set());
  lane.get(g).add(r.split);
}
const lineageGroups = [...lane.keys()];
const groupReferencedInBothSplits = lineageGroups.filter((g) => lane.get(g).size > 1);

// ledger index
const ledgerByGroup = new Map();
const allArtists = new Set();
for (const e of ledger) {
  if (!ledgerByGroup.has(e.sourceGroupId)) ledgerByGroup.set(e.sourceGroupId, []);
  ledgerByGroup.get(e.sourceGroupId).push(e);
  if (e.artist) allArtists.add(e.artist);
}
// artists per group (a group may have multiple ledger rows / artists)
const artistsOfGroup = new Map();
const archiveOfGroup = new Map(); // group -> set of archive sourceUrl (zip entries)
const descUrlOfGroup = new Map();
for (const g of lineageGroups) {
  const entries = ledgerByGroup.get(g) || [];
  const artists = new Set();
  const archives = new Set();
  const descs = new Set();
  for (const e of entries) {
    if (e.artist) artists.add(e.artist);
    if (typeof e.sourceUrl === 'string' && /\.zip(\?|$)/i.test(e.sourceUrl)) archives.add(e.sourceUrl);
    if (e.descUrl) descs.add(e.descUrl);
  }
  artistsOfGroup.set(g, artists);
  archiveOfGroup.set(g, archives);
  descUrlOfGroup.set(g, descs);
}

function splitSetsFor(kind) {
  const map = new Map(); // key -> Set(group)
  for (const g of lineageGroups) {
    const keys = kind === 'artist' ? artistsOfGroup.get(g) : kind === 'archive' ? archiveOfGroup.get(g) : descUrlOfGroup.get(g);
    for (const k of keys) {
      if (!map.has(k)) map.set(k, new Set());
      map.get(k).add(g);
    }
  }
  const cross = [];
  for (const [k, gs] of map) {
    const splits = new Set([...gs].map((g) => groupSplit.get(g)));
    if (splits.size > 1) cross.push({ key: k, groups: [...gs].sort(), splits: [...splits].sort() });
  }
  return cross;
}
const crossArtists = splitSetsFor('artist');
const crossArchives = splitSetsFor('archive');
const crossDescUrls = splitSetsFor('descUrl');
// identical source file sha256 reuse across groups (should be 0)
const shaGroups = new Map();
for (const e of ledger) {
  if (!e.sha256) continue;
  if (!shaGroups.has(e.sha256)) shaGroups.set(e.sha256, new Set());
  shaGroups.get(e.sha256).add(e.sourceGroupId);
}
const sharedShaAcrossGroups = [...shaGroups.values()].filter((s) => s.size > 1).length;

const overlapGroupSet = new Set([
  ...crossArtists.flatMap((x) => x.groups),
  ...crossArchives.flatMap((x) => x.groups),
]);
const overlapGroups = [...overlapGroupSet].sort();

// cross-check against v2 blind truth row split for group membership
const v2ById = new Map(v2Truth.rows.map((r) => [r.blindId, r]));
const mapById = new Map(idMap.rows.map((r) => [r.v3Id, r]));
let mapJoinFailures = 0, lineageMismatch = 0;
for (const r of truth.rows) {
  const m = mapById.get(r.v3Id);
  const b = m && v2ById.get(m.oldBlindId);
  if (!b) { mapJoinFailures += 1; continue; }
  const a = [...(r.groupIds || [])].sort().join(',');
  const c = [...(b.lineage || [])].sort().join(',');
  if (a !== c) lineageMismatch += 1;
}

// -------- 2. classify rows ---------------------------------------------------
const rows = truth.rows.map((r) => {
  const gids = r.groupIds || [];
  const overlapHit = gids.some((g) => overlapGroupSet.has(g));
  const qualityOut = r.quality?.eligibleForPrimaryMetrics === false;
  return {
    v3Id: r.v3Id, split: r.split, scenario: r.scenario, gainDb: r.musicGainDb,
    groupIds: gids, labels: r.labels,
    overlapHit, qualityOut,
    eligible: !qualityOut,
    isolated: !qualityOut && !overlapHit,
  };
});

const rowCounts = {
  total: rows.length,
  bySplit: {},
  overlapAffected: { total: 0, calibration: 0, test: 0, qualityExcludedAlso: 0 },
  isolated: { total: 0, calibration: 0, test: 0 },
};
for (const r of rows) {
  rowCounts.bySplit[r.split] ??= { total: 0, overlapAffected: 0, isolated: 0, qualityOut: 0 };
  rowCounts.bySplit[r.split].total += 1;
  if (r.overlapHit) { rowCounts.overlapAffected.total += 1; rowCounts.overlapAffected[r.split] += 1; rowCounts.bySplit[r.split].overlapAffected += 1; if (r.qualityOut) rowCounts.overlapAffected.qualityExcludedAlso += 1; }
  if (r.qualityOut) rowCounts.bySplit[r.split].qualityOut += 1;
  if (r.isolated) { rowCounts.isolated.total += 1; rowCounts.isolated[r.split] += 1; rowCounts.bySplit[r.split].isolated += 1; }
}

// -------- 3. scores + refit/eval --------------------------------------------
const scoresRoot = join(localDir, 'scores');
const scoreByCand = new Map();
for (const d of readdirSync(scoresRoot).filter((n) => statSync(join(scoresRoot, n)).isDirectory()).sort()) {
  const map = new Map();
  for (const f of readdirSync(join(scoresRoot, d)).filter((x) => /^scores-.*\.jsonl$/.test(x)).sort()) {
    for (const line of readFileSync(join(scoresRoot, d, f), 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const o = JSON.parse(line);
      map.set(o.blindId, o);
    }
  }
  scoreByCand.set(d, map);
}
function maxScore(line, axis) {
  let m = -Infinity;
  for (const w of line.windows || []) {
    const v = w?.groups?.scores?.[axis];
    if (typeof v === 'number' && Number.isFinite(v) && v > m) m = v;
  }
  return m === -Infinity ? null : m;
}
function select(byId, split, axis, { isolatedOnly = true, tiers = null } = {}) {
  const out = [];
  for (const r of rows) {
    if (r.split !== split) continue;
    if (isolatedOnly && !r.isolated) continue;
    if (!isolatedOnly && !r.eligible) continue;
    const cell = r.labels?.[axis];
    if (!cell || (cell.state !== 'present' && cell.state !== 'absent')) continue;
    const raw = byId.get(r.v3Id);
    const score = raw ? maxScore(raw, axis) : null;
    if (score === null) continue;
    if (tiers) {
      const isPos = cell.state === 'present' && r.scenario === 'music-full-mix' && tiers.includes(r.gainDb);
      const isNeg = cell.state === 'absent';
      if (!isPos && !isNeg) continue;
    }
    out.push({ state: cell.state, score, groups: cell.groups || [], scenario: r.scenario, gainDb: r.gainDb, split: r.split });
  }
  return out;
}
function confusion(samples, thr) {
  const c = { tp: 0, fp: 0, fn: 0, tn: 0 };
  const pg = new Set(), ng = new Set();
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

const r18Metrics = load(join(localDir, 'metrics.json'));
const result = {};
for (const [cand, byId] of scoreByCand) {
  const out = { axes: {} };
  for (const axis of AXES) {
    const cal = select(byId, 'calibration', axis);
    const test = select(byId, 'test', axis);
    const calGroups = { present: new Set(cal.filter((s) => s.state === 'present').flatMap((s) => s.groups)).size, absent: new Set(cal.filter((s) => s.state === 'absent').flatMap((s) => s.groups)).size };
    const testGroups = { present: new Set(test.filter((s) => s.state === 'present').flatMap((s) => s.groups)).size, absent: new Set(test.filter((s) => s.state === 'absent').flatMap((s) => s.groups)).size };
    const fit = fitThreshold(cal);
    const enough = calGroups.present >= MIN_GROUPS && calGroups.absent >= MIN_GROUPS && testGroups.present >= MIN_GROUPS && testGroups.absent >= MIN_GROUPS;
    const thr = fit?.threshold ?? null;
    const testConf = thr != null ? confusion(test, thr) : null;
    const calConf = thr != null ? confusion(cal, thr) : null;
    const entry = {
      threshold: thr,
      support: { enough, calibrationPresentGroups: calGroups.present, calibrationAbsentGroups: calGroups.absent, testPresentGroups: testGroups.present, testAbsentGroups: testGroups.absent },
      calibrationFit: fit ? { ...fit } : null,
      calibrationInSample: calConf,
      test: testConf,
      calRows: cal.length, testRows: test.length,
    };
    if (axis === 'music') {
      const held = thr != null ? confusion(select(byId, 'test', 'music', { tiers: HELD_TIERS }), thr) : null;
      const pooled = thr != null ? confusion([...select(byId, 'calibration', 'music', { tiers: MUSIC_TIERS }), ...select(byId, 'test', 'music', { tiers: MUSIC_TIERS })], thr) : null;
      entry.musicGate = { heldOutTest: held, pooledEvidencedTiers: pooled };
      let status;
      if (!enough || !fit || !held || !pooled) status = 'INSUFFICIENT';
      else {
        const pp = pooled.precision >= MUSIC_GATE.precision && pooled.recall >= MUSIC_GATE.recall;
        const hp = held.precision >= MUSIC_GATE.precision && held.recall >= MUSIC_GATE.recall;
        status = pp && hp ? 'PASS-LIGHTWEIGHT-SCREEN' : 'FAIL-LIGHTWEIGHT-SCREEN';
      }
      entry.verdict = { status, pooledPrecision: pooled?.precision ?? null, pooledRecall: pooled?.recall ?? null, heldOutPrecision: held?.precision ?? null, heldOutRecall: held?.recall ?? null };
    } else {
      let status;
      if (!enough || !fit) status = 'INSUFFICIENT';
      else {
        const pass = testConf.precision != null && testConf.recall != null && testConf.precision >= ENV_GATE.precision && testConf.recall >= ENV_GATE.recall;
        status = pass ? 'PASS-LIGHTWEIGHT-SCREEN' : 'FAIL-LIGHTWEIGHT-SCREEN';
      }
      entry.verdict = { status, precision: testConf?.precision ?? null, recall: testConf?.recall ?? null };
      if (thr != null && testConf) {
        const n = (testConf.presentRows || 0) + (testConf.absentRows || 0);
        entry.rowSupportWarning = (testConf.presentRows < 10 || testConf.absentRows < 10 || n < 20) ? `VERY-SMALL-ROW-N: ${testConf.presentRows} positive / ${testConf.absentRows} negative eligible rows` : null;
      }
    }
    out.axes[axis] = entry;
  }
  out.r18 = {};
  for (const axis of AXES) out.r18[axis] = r18Metrics.candidates[cand].axes[axis].verdict.status ?? null;
  result[cand] = out;
}

const report = {
  schema: 'r19-v05.acoustic-lite.isolation.v1',
  note: 'Post-hoc conservative re-analysis on already-seen labels/scores. NOT a new blind test.',
  overlap: {
    crossSplitArtists: crossArtists.length,
    crossSplitArchives: crossArchives.length,
    crossSplitDescUrls: crossDescUrls.length,
    sharedShaAcrossGroups,
    groupReferencedInBothSplits: groupReferencedInBothSplits.length,
    overlapGroups,
    artistGroups: crossArtists.map((x) => ({ groups: x.groups, splits: x.splits })),
    archiveGroups: crossArchives.map((x) => ({ groups: x.groups, splits: x.splits })),
    descUrlGroups: crossDescUrls.length,
  },
  join: { mapJoinFailures, lineageMismatch },
  rowCounts,
  candidates: result,
};
writeFileSync(args.out, JSON.stringify(report, null, 2));
console.log(JSON.stringify({
  crossSplitArtists: crossArtists.length,
  crossSplitArchives: crossArchives.length,
  crossSplitDescUrls: crossDescUrls.length,
  sharedShaAcrossGroups,
  groupReferencedInBothSplits: groupReferencedInBothSplits.length,
  overlapGroupCount: overlapGroups.length,
  rowCounts,
  join: report.join,
}, null, 2));
for (const cand of Object.keys(result)) {
  const line = { cand };
  for (const axis of AXES) line[axis] = `${result[cand].r18[axis]} -> ${result[cand].axes[axis].verdict.status} (${result[cand].axes[axis].test ? `${result[cand].axes[axis].test.precision?.toFixed(3)}/${result[cand].axes[axis].test.recall?.toFixed(3)}` : 'no-thr'})`;
  console.log(JSON.stringify(line));
}
