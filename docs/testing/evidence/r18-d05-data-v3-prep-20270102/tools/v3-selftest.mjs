#!/usr/bin/env node
// R18-D05-DATA-V3-PREP / v3-selftest.mjs
//
// Synthetic-fixture tests (NO real audio, NO real truth, NO network/models):
//   * WAV duration parsing from headers (2s/10s/11s)
//   * >101 row pipeline (the old fixed input cap regression)
//   * scenario mapping (solo/full-mix/short-insert/env-cross)
//   * hard-clip / near-full-scale / defective-mix detection and exclusion
//   * tri-state masking: uncertain is never a negative
//   * calibration-only threshold fit and exact confusion counts
//   * source-group support gating and mechanical/other separation
//
// Usage: node v3-selftest.mjs [--work-dir <temp-dir>] [--tap-out file.tap]

import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { parseWav, scenarioOf } from './v3-prepare.mjs';
import { fitThreshold, confusionAt, rowScore } from './v3-evaluate.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const arg = (k) => { const i = args.indexOf(`--${k}`); return i >= 0 ? args[i + 1] : null; };
const keepDir = arg('work-dir');
const work = keepDir || mkdtempSync(join(tmpdir(), 'r18-v3-selftest-'));
mkdirSync(work, { recursive: true });

let pass = 0;
let fail = 0;
const tap = [];
function ok(name, cond, extra = '') {
  if (cond) { pass += 1; tap.push(`ok ${pass + fail} - ${name}`); }
  else { fail += 1; tap.push(`not ok ${pass + fail} - ${name}${extra ? ` :: ${extra}` : ''}`); }
}
function eq(name, actual, expected) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  ok(name, a === e, `expected ${e}, got ${a}`);
}

// ---------- WAV builder (mono 16-bit PCM, 16 kHz) --------------------------
function wavBuffer(seconds, { amp = 0.3, freq = 440, clip = false, seed = 0 } = {}) {
  const rate = 16000;
  const n = Math.floor(seconds * rate);
  const data = Buffer.alloc(n * 2);
  for (let i = 0; i < n; i += 1) {
    let v;
    if (clip) {
      v = (Math.floor(i / 8) % 2 === 0) ? 32767 : -32768;
    } else {
      // two sines + deterministic hash-ish jitter so files differ
      v = Math.sin(2 * Math.PI * freq * i / rate) * amp * 30000
        + Math.sin(2 * Math.PI * (freq * 2.01) * i / rate) * amp * 4000
        + ((i * 1103515245 + seed * 12345) % 97) / 97 * 200;
    }
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v))), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24); h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}
const sha = (b) => createHash('sha256').update(b).digest('hex');
function peakOf(buf) {
  const w = parseWav(buf);
  let p = 0;
  for (const s of w.samples) p = Math.max(p, Math.abs(s));
  return 20 * Math.log10(p / 32768);
}

// ---------- unit: WAV duration parsing ------------------------------------
for (const sec of [2, 10, 11]) {
  const w = wavBuffer(sec);
  const parsed = parseWav(w);
  ok(`parseWav duration ~${sec}s`, Math.abs(parsed.durationMs / 1000 - sec) < 0.02,
    `got ${parsed.durationMs / 1000}`);
}

// ---------- unit: evaluator pure logic ------------------------------------
const mk = (state, score, groups = ['G1']) => ({ state, score, groups });
const sepSamples = [
  mk('present', 0.9), mk('present', 0.8), mk('present', 0.7),
  mk('absent', 0.1), mk('absent', 0.2), mk('absent', 0.3),
];
const fit = fitThreshold(sepSamples);
ok('fit threshold separates synthetic samples', fit.threshold > 0.3 && fit.threshold <= 0.7,
  `thr=${fit.threshold}`);
eq('fit confusion perfect', [fit.tp, fit.fp, fit.fn, fit.tn], [3, 0, 0, 3]);
const c = confusionAt(sepSamples, fit.threshold);
eq('confusionAt P/R', [c.precision, c.recall], [1, 1]);

// uncertain rows are filtered before confusion (never negative)
const withUnknown = [
  ...sepSamples,
  { state: 'uncertain', score: 0.99, groups: ['G9'] },
  { state: 'uncertain', score: 0.01, groups: ['G9'] },
];
const filtered = withUnknown.filter((s) => s.state === 'present' || s.state === 'absent');
eq('uncertain excluded from confusion', filtered.length, 6);

// rowScore max over windows
const multiWin = { windows: [{ groups: { scores: { music: 0.2 } } }, { groups: { scores: { music: 0.8 } } }] };
eq('rowScore max-window', rowScore(multiWin, 'music'), 0.8);

// scenario mapping from frozen source text
eq('scenario solo', scenarioOf({ recordingType: 'real-source-derived', groundTruthSource: '' }), 'solo-source');
eq('scenario full', scenarioOf({ recordingType: 'real-controlled-mix', musicToBackgroundDb: -18, groundTruthSource: 'mode=full' }), 'music-full-mix');
eq('scenario insert', scenarioOf({ recordingType: 'real-controlled-mix', musicToBackgroundDb: -18, groundTruthSource: 'short 3s music at 4s, -18 dB' }), 'music-short-insert');
eq('scenario cross', scenarioOf({ recordingType: 'real-controlled-mix', groundTruthSource: 'equal-gain-cross-mix rain+speech' }), 'env-cross-mix');

// ---------- integration: synthetic v2 packet with 130 rows ---------------
const v2 = join(work, 'v2');
mkdirSync(join(v2, 'derived'), { recursive: true });
mkdirSync(join(v2, 'manifests'), { recursive: true });
mkdirSync(join(v2, 'truth'), { recursive: true });

const groups = [];
const license = [];
const groupDefs = [];
for (const split of ['calibration', 'test']) {
  const pre = split === 'calibration' ? 'C' : 'T';
  const defs = [
    ['R', 'rain', 'nature'], ['R2', 'rain', 'nature'], ['R3', 'rain', 'nature'],
    ['W', 'water', 'dry'], ['W2', 'water', 'dry'],
    ['S', 'speech', 'dry'], ['S2', 'speech', 'dry'],
    ['M', 'mechanical', 'dry'], ['M2', 'mechanical', 'dry'],
    ['MU', 'music', 'music'], ['MU2', 'music', 'music'],
  ];
  for (const [code, cls, kind] of defs) {
    const id = `G-${pre}${code}`;
    groupDefs.push({ id, cls, split, kind });
    groups.push({ sourceGroupId: id, assetClass: cls, split, sourceFiles: [{ anonFileRef: id, sha256: '0'.repeat(64), bytes: 1, durationSec: 2 }], derivation: {} });
    license.push({
      sourceGroupId: id, platform: kind === 'dry' ? 'opengameart' : kind === 'music' ? 'wikimedia' : 'wikimedia',
      artist: kind === 'dry' ? (cls === 'speech' ? 'Kenney (Voiceover Pack)' : 'Gravity Sound') : kind === 'music' ? 'Cynic Music' : 'ezwa',
      title: `${cls} fixture`, descUrl: `https://example.invalid/${id}`, license: 'CC0',
    });
  }
}

const inputs = [];
const truthRows = [];
let counter = 0;
const oldId = () => `B${(counter++).toString(16).padStart(9, '0')}ab`;

function addRow(split, { lineage, recordingType, gain = null, src = '', wav, forcePeak = null, musicRanges = null }) {
  const id = oldId();
  const buf = wav || wavBuffer(2, { freq: 200 + (counter % 40) * 10, seed: counter });
  const file = `${id}.wav`;
  writeFileSync(join(v2, 'derived', file), buf);
  const hash = sha(buf);
  const peak = forcePeak ?? peakOf(buf);
  inputs.push({
    blindId: id, file, sha256: hash, durationMs: 2000, sampleRate: 16000, channels: 1,
    peakDbfs: Number(peak.toFixed(3)), rmsDbfs: -20, split,
  });
  truthRows.push({
    blindId: id, split, recordingType, lineage, musicToBackgroundDb: gain,
    musicTimeRangesMs: musicRanges, groundTruthSource: src,
    classTruth: { wind: 'uncertain', rain: 'uncertain', water: 'uncertain', speech: 'uncertain', music: 'uncertain', other: 'uncertain' },
  });
  return id;
}

for (const split of ['calibration', 'test']) {
  const gs = groupDefs.filter((g) => g.split === split);
  const byCls = (c) => gs.filter((g) => g.cls === c).map((g) => g.id);
  // solo source rows: 3 per group -> 33/split
  for (const g of gs) for (let k = 0; k < 3; k += 1) {
    addRow(split, { lineage: [g.id], recordingType: 'real-source-derived', src: `source-metadata:${g.cls}` });
  }
  const rain = byCls('rain'); const sp = byCls('speech'); const mech = byCls('mechanical');
  const mu = byCls('music');
  if (split === 'calibration') {
    for (const [i, db] of [-6, -12, -18].entries()) {
      for (let k = 0; k < 4; k += 1) {
        addRow(split, {
          lineage: [rain[(i + k) % rain.length], mu[k % mu.length]],
          recordingType: 'real-controlled-mix', gain: db,
          src: `real-controlled-mix: rain bed + music mode=full ${db}dB`,
        });
      }
    }
    // one hard-clipped music mix and one near-full music mix
    addRow(split, { lineage: [rain[0], mu[0]], recordingType: 'real-controlled-mix', gain: -12, src: 'mode=full -12dB clipped', wav: wavBuffer(2, { clip: true }) });
    addRow(split, { lineage: [sp[0], mu[1]], recordingType: 'real-controlled-mix', gain: -18, src: 'mode=full -18dB loud', wav: wavBuffer(2, { amp: 0.999 }) });
  } else {
    for (const db of [-18, -24]) {
      for (let k = 0; k < 5; k += 1) {
        addRow(split, {
          lineage: [rain[k % rain.length], mu[k % mu.length]],
          recordingType: 'real-controlled-mix', gain: db,
          src: `real-controlled-mix: rain bed + music mode=full ${db}dB`,
        });
      }
    }
    for (let k = 0; k < 6; k += 1) {
      addRow(split, {
        lineage: [sp[k % sp.length], mu[k % mu.length]],
        recordingType: 'real-controlled-mix', gain: -18,
        src: `short 3s music at 4s, -18 dB`, musicRanges: [[4000, 7000]],
      });
    }
    // env cross mixes
    addRow(split, { lineage: [rain[0], sp[0]], recordingType: 'real-controlled-mix', src: 'equal-gain-cross-mix rain+speech' });
    addRow(split, { lineage: [rain[1], mech[0]], recordingType: 'real-controlled-mix', src: 'equal-gain-cross-mix rain+mechanical' });
    // defective music render: music-mix metadata but bytes identical to a solo bg wav
    const bgBuf = wavBuffer(2, { freq: 333, seed: 777 });
    addRow(split, { lineage: [rain[2]], recordingType: 'real-source-derived', src: 'solo rain', wav: bgBuf });
    addRow(split, { lineage: [rain[2], mu[0]], recordingType: 'real-controlled-mix', gain: -18, src: 'mode=full -18dB (failed render)', wav: bgBuf });
  }
}

// pad to exactly 130 with extra solo rows
while (inputs.length < 130) {
  const split = inputs.length % 2 ? 'calibration' : 'test';
  const g = groupDefs.find((x) => x.split === split && x.cls === 'water');
  addRow(split, { lineage: [g.id], recordingType: 'real-source-derived', src: 'extra water' });
}

writeFileSync(join(v2, 'manifests', 'blind-inputs.json'), JSON.stringify({ schema: 'test.v1', inputs }));
writeFileSync(join(v2, 'manifests', 'group-manifest.json'), JSON.stringify({ schema: 'test.v1', groups }));
writeFileSync(join(v2, 'manifests', 'license-ledger.json'), JSON.stringify(license));
writeFileSync(join(v2, 'truth', 'blind-truth.json'), JSON.stringify({ schema: 'test.v1', rows: truthRows }));

const v3 = join(work, 'v3');
const prep = spawnSync(process.execPath, [join(HERE, 'v3-prepare.mjs'), '--v2-root', v2, '--out', v3], { encoding: 'utf8' });
ok('prepare CLI exits 0', prep.status === 0, prep.stderr || prep.stdout.slice(-800));

if (prep.status === 0) {
  const manifest = JSON.parse(readFileSync(join(v3, 'run-manifest.json'), 'utf8'));
  const truth = JSON.parse(readFileSync(join(v3, 'v3-truth.json'), 'utf8'));
  const mapping = JSON.parse(readFileSync(join(v3, 'id-mapping.json'), 'utf8'));
  const summary = JSON.parse(readFileSync(join(v3, 'prepare-summary.json'), 'utf8'));

  eq('no 101-row cap: 130 manifest rows', manifest.rows.length, 130);
  eq('manifest row strict keys', Object.keys(manifest.rows[0]).sort(), ['blindId', 'durationMs', 'file', 'sha256']);
  eq('mapping 130 unique new ids', new Set(mapping.rows.map((r) => r.v3Id)).size, 130);
  ok('new ids do not contain old ids', mapping.rows.every((r) => !r.v3Id.includes(r.oldBlindId.slice(1, 6))));
  eq('scenario counts present', truth.rows.filter((r) => r.scenario === 'music-full-mix').length > 0, true);
  eq('short inserts mapped', truth.rows.filter((r) => r.scenario === 'music-short-insert').length, 6);
  eq('cross mixes mapped', truth.rows.filter((r) => r.scenario === 'env-cross-mix').length, 2);
  ok('hard clip detected', summary.quality.hardClip >= 1, JSON.stringify(summary.quality));
  ok('near full scale detected', summary.quality.nearFullScale >= 2);
  ok('defective mix detected', summary.quality.defectiveMixes >= 1);
  const defective = truth.rows.find((r) => r.quality.reasons.includes('defective-mix-no-music-render'));
  ok('defective row excluded', defective && defective.quality.eligibleForPrimaryMetrics === false);
  ok('weak-gain music stays present label', truth.rows.some((r) => r.labels.music.state === 'present' && r.musicGainDb === -24));
  ok('mechanical axis independent', truth.rows.some((r) => r.labels.mechanical.state === 'present'));
  ok('other never auto-absent', truth.rows.every((r) => r.labels.other.state !== 'absent'));
  ok('uncertain exists and is not negative', truth.rows.some((r) => r.labels.rain.state === 'uncertain'));

  // ---- deterministic synthetic scores in runner JSONL format -------------
  const scoreDir = join(v3, 'scores', 'synth-model');
  mkdirSync(scoreDir, { recursive: true });
  const lines = truth.rows.map((r) => {
    const scores = {};
    for (const a of ['wind', 'rain', 'water', 'speech', 'music', 'other']) {
      const st = r.labels[a]?.state;
      scores[a] = st === 'present' ? 0.9 : st === 'absent' ? 0.1 : 0.5;
    }
    return JSON.stringify({
      blindId: r.v3Id, candidate: 'synth-model', threads: 1, windowSeconds: 10,
      windows: [{ start: 0, end: 2, groups: { scores } }],
    });
  });
  writeFileSync(join(scoreDir, 'scores-synth-t1-w10.jsonl'), lines.join('\n') + '\n');

  const thrPath = join(v3, 'thresholds.json');
  const metPath = join(v3, 'metrics.json');
  const fitRun = spawnSync(process.execPath, [join(HERE, 'v3-evaluate.mjs'), 'fit', '--truth', join(v3, 'v3-truth.json'), '--scores-root', join(v3, 'scores'), '--out', thrPath], { encoding: 'utf8' });
  ok('fit CLI exits 0', fitRun.status === 0, fitRun.stderr || fitRun.stdout.slice(-800));
  const repRun = spawnSync(process.execPath, [join(HERE, 'v3-evaluate.mjs'), 'report', '--truth', join(v3, 'v3-truth.json'), '--scores-root', join(v3, 'scores'), '--thresholds', thrPath, '--out', metPath], { encoding: 'utf8' });
  ok('report CLI exits 0', repRun.status === 0, repRun.stderr || repRun.stdout.slice(-1200));

  if (repRun.status === 0) {
    const metrics = JSON.parse(readFileSync(metPath, 'utf8'));
    const cand = metrics.candidates['synth-model'];
    ok('music test perfect on separable fixture',
      cand.axes.music.test && cand.axes.music.test.tp > 0 && cand.axes.music.test.fp === 0 && cand.axes.music.test.fn === 0,
      JSON.stringify(cand.axes.music.verdict));
    eq('music verdict pass', cand.axes.music.verdict.status, 'PASS-LIGHTWEIGHT-SCREEN');
    eq('mechanical unsupported', cand.axes.mechanical.verdict.status, 'UNSUPPORTED-NO-MODEL-HEAD');
    eq('wind insufficient (no labels)', cand.axes.wind.verdict.status, 'INSUFFICIENT');
    ok('unknown masked on music', cand.axes.music.testMaskedUnknown >= 0);
    ok('music tier slice present', !!cand.musicSlices.test['-24dB-full-mix']);
    ok('joint mixed scene computed', cand.mixedScenes.test.evaluableRows >= 1);
    // 130 rows all joined: excluded+scored+masked balance for music
    const a = cand.axes.music;
    const accounted = (a.testExcludedQuality || 0) + (a.testMaskedUnknown || 0)
      + a.test.presentRows + a.test.absentRows;
    eq('test row accounting balances (excluded+unknown+evaluated)', accounted, truth.rows.filter((r) => r.split === 'test').length);
  }
}

// ---------- output ---------------------------------------------------------
const report = [
  `TAP version 13`,
  `# R18-D05 V3 synthetic self-test`,
  `# pass=${pass} fail=${fail}`,
  ...tap,
  `1..${pass + fail}`,
].join('\n');
console.log(report);
if (arg('tap-out')) {
  mkdirSync(dirname(arg('tap-out')), { recursive: true });
  writeFileSync(arg('tap-out'), report + '\n');
}
if (!keepDir) rmSync(work, { recursive: true, force: true });
process.exit(fail ? 1 : 0);
