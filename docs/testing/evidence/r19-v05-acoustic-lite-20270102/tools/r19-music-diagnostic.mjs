#!/usr/bin/env node
// R19-V05-ACOUSTIC-LITE / r19-music-diagnostic.mjs
//
// Small, bounded feasibility check on EXISTING local score artifacts only:
//   * verifies that the stored 527-class vector ("full") aligns with the pinned
//     AudioSet labels CSV and that max over the frozen 10-label music group
//     equals groups.scores.music (227/227 rows per candidate);
//   * compares threshold-free AUC (Mann-Whitney) of the frozen group score with
//     a few alternative music aggregations over the same stored 527-class
//     vectors (core music labels, all music/instrument labels, genre subset).
// NO new inference, NO new dependency, NO threshold tuning: AUC is reported
// only to judge whether existing scores could support a more dedicated music
// aggregation at all.
//
// Usage:
//   node r19-music-diagnostic.mjs --local <v3-local> --labels <class_labels_indices.csv> \
//     --isolation <isolation-analysis.json> --out <music-diagnostic.json>

import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].slice(2)] = process.argv[i + 1];
const load = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^\uFEFF/, ''));
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');

const localDir = args.local;
const labelsPath = args.labels;
const iso = load(args.isolation);
const ov = new Set(iso.overlap.overlapGroups);

const csvLines = readFileSync(labelsPath, 'utf8').trim().split(/\r?\n/).slice(1);
const names = csvLines.map((l) => {
  const i1 = l.indexOf(',');
  const rest = l.slice(i1 + 1);
  let name;
  if (rest.startsWith('"')) {
    const i2 = rest.indexOf('",');
    name = rest.slice(i2 + 2).replace(/^"|"$/g, '');
  } else {
    const i2 = rest.indexOf(',');
    name = rest.slice(i2 + 1).replace(/^"|"$/g, '');
  }
  return name;
});
const idx = (n) => names.indexOf(n);

const MUSIC10 = ['Music', 'Background music', 'Song', 'Soundtrack music', 'Musical instrument', 'Piano', 'Guitar', 'Pop music', 'Rock music', 'Classical music'];
const CORE = ['Music', 'Background music', 'Song', 'Soundtrack music', 'Theme music', 'Jingle (music)', 'Lullaby', 'Video game music', 'Christmas music', 'Dance music', 'Wedding music', 'Happy music', 'Funny music', 'Sad music', 'Tender music', 'Exciting music', 'Angry music', 'Scary music'];
const GENRES = names.map((n, i) => ({ n, i })).filter(({ n }) => /music|Song|Lullaby|Jingle|Rock and roll|Rhythm and blues|Reggae|Country|Swing|Funk|Jazz|Blues|Gospel|Carnatic|Bollywood/.test(n) && !/instrument|vocalization|synthesizer|tuner/i.test(n)).map((x) => x.i);
const ALLMUSIC = [...new Set([...CORE, ...GENRES.map((i) => names[i]), 'Musical instrument', 'Piano', 'Guitar', 'Electric guitar', 'Bass guitar', 'Acoustic guitar', 'Keyboard (musical)', 'Electric piano', 'Organ', 'Synthesizer', 'Drum kit', 'Drum machine', 'Drum', 'Violin', 'Trumpet', 'Saxophone', 'Flute', 'Harp', 'Singing', 'Choir', 'Male singing', 'Female singing', 'Rapping'])].map(idx).filter((i) => i >= 0);
const SETS = {
  frozen10: MUSIC10.map(idx).filter((i) => i >= 0),
  coreMusic: CORE.map(idx).filter((i) => i >= 0),
  allMusicInstrument: ALLMUSIC,
  genresOnly: GENRES,
};

function auc(pos, neg) {
  const all = [...pos.map((s) => ({ s, y: 1 })), ...neg.map((s) => ({ s, y: 0 }))].sort((a, b) => a.s - b.s);
  let sumPosRanks = 0, i = 0;
  while (i < all.length) {
    let j = i; while (j < all.length && all[j].s === all[i].s) j += 1;
    const avgRank = (i + 1 + j) / 2;
    for (let k = i; k < j; k += 1) if (all[k].y === 1) sumPosRanks += avgRank;
    i = j;
  }
  const nP = pos.length, nN = neg.length;
  return (sumPosRanks - nP * (nP + 1) / 2) / (nP * nN);
}

const out = {
  schema: 'r19-v05.acoustic-lite.music-diagnostic.v1',
  note: 'Existing 527-class vectors only; no new inference; AUC threshold-free; no threshold tuning. Feasibility diagnostic only.',
  labelsFileSha256: sha(labelsPath),
  labelSetSizes: Object.fromEntries(Object.entries(SETS).map(([k, v]) => [k, v.length])),
  alignment: {},
  candidates: {},
};
if (out.labelsFileSha256 !== 'cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429') {
  throw new Error('labels CSV sha256 differs from pinned EXPECTED_LABELS_SHA256');
}

const truth = load(join(localDir, 'v3-truth.json'));
const scoresRoot = join(localDir, 'scores');
for (const cand of ['ced-tiny-int8', 'ced-mini-int8', 'ced-small-int8', 'zipformer-small-int8']) {
  const file = join(scoresRoot, cand, `scores-${cand}-t1-w10.jsonl`);
  const rows = readFileSync(file, 'utf8').trim().split(/\r?\n/).map((l) => JSON.parse(l));
  let alignOk = 0, alignBad = 0, lenBad = 0, windows = 0;
  const scores = new Map();
  for (const o of rows) {
    let max10 = -1, fullOk = true;
    for (const w of o.windows || []) {
      windows += 1;
      if (!Array.isArray(w.full) || w.full.length !== 527) { lenBad += 1; fullOk = false; continue; }
      const m10 = Math.max(...MUSIC10.map((n) => w.full[idx(n)]));
      max10 = Math.max(max10, m10);
    }
    const gs = Math.max(...(o.windows || []).map((w) => w?.groups?.scores?.music ?? -1));
    const rowAlign = fullOk && max10 >= 0 && Math.abs(max10 - gs) < 1e-6;
    if (rowAlign) alignOk += 1; else alignBad += 1;
    const agg = (list) => {
      let m = -1;
      for (const w of o.windows || []) for (const i of list) if (typeof w.full?.[i] === 'number' && w.full[i] > m) m = w.full[i];
      return m;
    };
    scores.set(o.blindId, {
      frozen10: gs,
      coreMusic: agg(SETS.coreMusic),
      allMusicInstrument: agg(SETS.allMusicInstrument),
      genresOnly: agg(SETS.genresOnly),
    });
    if (!rowAlign) throw new Error(`full-vector alignment failed for ${cand} ${o.blindId}`);
  }
  out.alignment[cand] = { rows: rows.length, windows, alignOk, alignBad, lenBad };

  const sets = { testAllEligible: [], testIsolated: [] };
  for (const r of truth.rows) {
    if (r.split !== 'test' || r.quality?.eligibleForPrimaryMetrics === false) continue;
    const st = r.labels?.music?.state;
    if (st !== 'present' && st !== 'absent') continue;
    const sc = scores.get(r.v3Id);
    if (!sc) continue;
    const row = { ...sc, state: st };
    sets.testAllEligible.push(row);
    if (!(r.groupIds || []).some((g) => ov.has(g))) sets.testIsolated.push(row);
  }
  out.candidates[cand] = {};
  for (const [setName, set] of Object.entries(sets)) {
    const pos = set.filter((x) => x.state === 'present');
    const neg = set.filter((x) => x.state === 'absent');
    const entry = { n: { pos: pos.length, neg: neg.length }, auc: {}, mean: {} };
    for (const key of Object.keys(SETS)) {
      entry.auc[key] = Number(auc(pos.map((x) => x[key]), neg.map((x) => x[key])).toFixed(4));
      entry.mean[key] = {
        pos: Number((pos.reduce((t, x) => t + x[key], 0) / pos.length).toFixed(4)),
        neg: Number((neg.reduce((t, x) => t + x[key], 0) / neg.length).toFixed(4)),
      };
    }
    out.candidates[cand][setName] = entry;
  }
}
if (args.out) writeFileSync(args.out, JSON.stringify(out, null, 2));
console.log(JSON.stringify({ alignment: out.alignment, tiny: out.candidates['ced-tiny-int8'] }, null, 2));
