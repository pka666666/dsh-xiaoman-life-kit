#!/usr/bin/env node
// R17-V05-DATA-READINESS independent acoustic data readiness auditor.
// Read-only. Node >=18 built-ins only. Does NOT upload audio or truth.
//
// Usage:
//   node audit-readiness.mjs --data-root <local h05-r6-data-v2 root>
//        [--base-root <v1 root>] [--public-dir <97df2f4 evidence dir>]
//        [--out <sanitized-json-path>]
//
// Output is aggregate-only: no per-row classTruth / lineage / SNR mapping.
// Anonymous blindIds and groupIds are retained only where they already appear
// in public manifests or are pure audio-quality flags (peak / duplicate hash).

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';

const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

function parseArgs(argv) {
  const a = {};
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i] === '--data-root') a.dataRoot = argv[++i];
    else if (argv[i] === '--base-root') a.baseRoot = argv[++i];
    else if (argv[i] === '--public-dir') a.publicDir = argv[++i];
    else if (argv[i] === '--out') a.out = argv[++i];
    else if (argv[i] === '--csv-out') a.csvOut = argv[++i];
  }
  a.dataRoot ||= process.env.R17_DATA_ROOT;
  a.baseRoot ||= process.env.R17_BASE_ROOT;
  a.publicDir ||= process.env.R17_PUBLIC_DIR;
  return a;
}

function wavInfo(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return { ok: false, reason: 'not-riff-wave' };
  }
  let off = 12;
  let fmt = null;
  let dataSize = null;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'fmt ') {
      fmt = {
        format: buf.readUInt16LE(off + 8),
        channels: buf.readUInt16LE(off + 10),
        rate: buf.readUInt32LE(off + 12),
        bits: buf.readUInt16LE(off + 22),
      };
    } else if (id === 'data') {
      dataSize = size;
      break;
    }
    off += 8 + size + (size % 2);
  }
  if (!fmt || dataSize === null) return { ok: false, reason: 'missing-fmt-data' };
  const samples = Math.floor(dataSize / 2);
  let peak = 0;
  let clipSamples = 0;
  let sumSq = 0;
  const step = 1; // Int16LE mono; scan every sample
  for (let i = 0; i + 1 < dataSize; i += 2 * step) {
    const s = buf.readInt16LE(off + 8 + i);
    const a = Math.abs(s);
    if (a > peak) peak = a;
    if (s === 32767 || s === -32768) clipSamples += 1;
    sumSq += s * s;
  }
  const rms = samples ? Math.sqrt(sumSq / samples) : 0;
  return {
    ok: true,
    format: fmt.format,
    channels: fmt.channels,
    rate: fmt.rate,
    bits: fmt.bits,
    samples,
    durationSec: samples / fmt.rate,
    peakInt: peak,
    clipSamples,
    rmsDbfs: rms > 0 ? 20 * Math.log10(rms / 32768) : -Infinity,
    peakDbfs: peak > 0 ? 20 * Math.log10(peak / 32768) : -Infinity,
  };
}

function emptyResult() {
  return {
    schema: 'r17-v05.data-readiness-audit.v1',
    generatedAt: new Date().toISOString(),
    fixedRefs: {
      latestMaterialReport: '97df2f4fee6f6172238bf0424227223bae11257e',
      windowsReport: '136382801f670335d798210fc445be0136987138',
      experimentPlan: 'dc8236dcc07a5d983556d7629c601521afd68f4b',
      v1DataFreeze: 'dbfd282b531c76f2461cf20a946e9ee14f59c155',
    },
    fingerprints: {},
    counts: {},
    checks: [],
    findings: [],
    gaps: {},
    interfaceCompatibility: {},
    overall: null,
  };
}

function addCheck(r, id, status, detail) {
  r.checks.push({ id, status, ...detail });
}
function addFinding(r, severity, area, message, extra = {}) {
  r.findings.push({ severity, area, message, ...extra });
}

const GROUP_CLASSES = ['wind', 'rain', 'water', 'speech', 'mechanical', 'music', 'other'];
// Implemented truth vocabulary (frozen v1/v2). NOTE: the B1 task-card taxonomy
// names "mechanical/设备声" while the frozen schema uses a broader "other";
// the mismatch is reported as an interface decision, never auto-remapped.
const EVALUATOR_LABELS = ['wind', 'rain', 'water', 'speech', 'mechanical', 'music'];
const TRUTH_VALUES = new Set(['present', 'absent', 'uncertain']);
const INPUT_KEYS = ['blindId', 'file', 'split', 'sha256', 'rmsDbfs', 'peakDbfs'].sort();
const TRUTH_KEYS = ['blindId', 'split', 'classTruth', 'recordingType', 'lineage',
  'sourceFileSha256', 'windowStartMs', 'windowEndMs', 'groundTruthSource',
  'musicTimeRangesMs', 'mixtureSNRDb', 'reviewA', 'reviewB', 'adjudication'];
const FORBIDDEN_PUBLIC_KEYS = [
  'classTruth', 'expectedLabels', 'reviewA', 'reviewB', 'adjudication',
  'groundTruthSource', 'mixtureSNRDb', 'musicToBackgroundDb', 'musicTimeRangesMs',
  'lineage', 'windowStartMs', 'windowEndMs',
];

function auditData(root, r) {
  const mDir = join(root, 'manifests');
  const tDir = join(root, 'truth');
  const dDir = join(root, 'derived');
  const freezeP = join(mDir, 'FREEZE.json');
  const groupP = join(mDir, 'group-manifest.json');
  const inputP = join(mDir, 'blind-inputs.json');
  const licP = join(mDir, 'license-ledger.json');
  const truthP = join(tDir, 'blind-truth.json');

  for (const [k, p] of Object.entries({ freeze: freezeP, groupManifest: groupP, blindInputs: inputP, licenseLedger: licP, blindTruthLocalOnly: truthP })) {
    if (!existsSync(p)) { addCheck(r, `file.${k}`, 'FAIL', { exists: false }); addFinding(r, 'BLOCKER', 'integrity', `missing ${k}`); return; }
    r.fingerprints[k] = sha256(readFileSync(p));
  }

  const freeze = readJson(freezeP);
  const groups = readJson(groupP).groups;
  const inputs = readJson(inputP).inputs;
  const ledger = readJson(licP);
  const truth = readJson(truthP).rows;

  // ---- freeze fingerprints ----
  const expected = freeze.manifests || {};
  const fpMap = { groupManifest: expected.groupManifest, blindInputs: expected.blindInputs, licenseLedger: expected.licenseLedger, blindTruthLocalOnly: expected.blindTruth };
  for (const [k, want] of Object.entries(fpMap)) {
    addCheck(r, `freeze-hash.${k}`, r.fingerprints[k] === want ? 'PASS' : 'FAIL', { expected: want, actual: r.fingerprints[k] });
    if (want && r.fingerprints[k] !== want) addFinding(r, 'BLOCKER', 'integrity', `hash mismatch for ${k}`);
  }

  // ---- counts ----
  r.counts.freeze = freeze.counts;
  r.counts.actual = {
    sourceGroups: groups.length,
    derivedInputs: inputs.length,
    truthRows: truth.length,
    licenseEntries: ledger.length,
    bySplit: inputs.reduce((a, x) => { a[x.split] = (a[x.split] || 0) + 1; return a; }, {}),
    byClassGroups: Object.fromEntries(GROUP_CLASSES.map((c) => [c, {
      calibration: groups.filter((g) => g.assetClass === c && g.split === 'calibration').length,
      test: groups.filter((g) => g.assetClass === c && g.split === 'test').length,
    }])),
  };
  const c = freeze.counts || {};
  const countMismatch = [];
  if (c.sourceGroups !== groups.length) countMismatch.push(['sourceGroups', c.sourceGroups, groups.length]);
  if (c.derivedInputs !== inputs.length) countMismatch.push(['derivedInputs', c.derivedInputs, inputs.length]);
  if (c.bySplit?.calibration !== r.counts.actual.bySplit.calibration) countMismatch.push(['calibration', c.bySplit?.calibration, r.counts.actual.bySplit.calibration]);
  if (c.bySplit?.test !== r.counts.actual.bySplit.test) countMismatch.push(['test', c.bySplit?.test, r.counts.actual.bySplit.test]);
  addCheck(r, 'counts.freeze-vs-actual', countMismatch.length ? 'FAIL' : 'PASS', { mismatches: countMismatch });

  // ---- input rows + audio ----
  const ids = new Set();
  const dupSha = new Map();
  const fullScale = [];
  const shortClips = [];
  const badFormat = [];
  const hashMismatch = [];
  const levelMismatch = [];
  let clipRows = 0;
  for (const row of inputs) {
    const keys = Object.keys(row).sort();
    if (keys.join(',') !== INPUT_KEYS.join(',')) {
      addFinding(r, 'MAJOR', 'schema', `blind input row key mismatch for ${row.blindId ?? 'unknown'}`, { keys });
    }
    if (!/^B[0-9a-f]{10}$/.test(row.blindId || '')) addFinding(r, 'MAJOR', 'anonymization', `non-canonical blindId ${row.blindId}`);
    if (ids.has(row.blindId)) addFinding(r, 'BLOCKER', 'integrity', `duplicate blindId ${row.blindId}`);
    ids.add(row.blindId);
    dupSha.set(row.sha256, [...(dupSha.get(row.sha256) || []), row.blindId]);

    const fp = join(dDir, row.file);
    if (!existsSync(fp)) { hashMismatch.push({ blindId: row.blindId, reason: 'missing-file' }); continue; }
    const buf = readFileSync(fp);
    if (sha256(buf) !== row.sha256) hashMismatch.push({ blindId: row.blindId, reason: 'sha256' });
    const w = wavInfo(buf);
    if (!w.ok || w.format !== 1 || w.channels !== 1 || w.rate !== 16000 || w.bits !== 16) {
      badFormat.push({ blindId: row.blindId, reason: w.reason || `fmt=${w.format}/${w.channels}/${w.rate}/${w.bits}` });
    } else {
      if (Math.abs(w.peakDbfs - row.peakDbfs) > 0.02) levelMismatch.push({ blindId: row.blindId, field: 'peakDbfs', manifest: row.peakDbfs, actual: Number(w.peakDbfs.toFixed(4)) });
      if (Number.isFinite(w.rmsDbfs) && Math.abs(w.rmsDbfs - row.rmsDbfs) > 0.05) levelMismatch.push({ blindId: row.blindId, field: 'rmsDbfs', manifest: row.rmsDbfs, actual: Number(w.rmsDbfs.toFixed(4)) });
      // Historical "25 full-scale" count corresponds to peak >= -0.05 dBFS
      // (near saturation); a stricter count also records hard int16 clipping.
      if (row.peakDbfs >= -0.05) {
        fullScale.push({ blindId: row.blindId, split: row.split, peakDbfs: Number(w.peakDbfs.toFixed(3)), clipSamples: w.clipSamples, hardClip: w.peakInt >= 32767 });
      }
      if (w.durationSec < 9.5) shortClips.push({ blindId: row.blindId, split: row.split, durationSec: Number(w.durationSec.toFixed(3)) });
      if (w.clipSamples > 0) clipRows += 1;
    }
  }
  const duplicateClusters = [...dupSha.entries()].filter(([, v]) => v.length > 1).map(([sha, bIds]) => ({ sha256: sha, blindIds: bIds }));
  addCheck(r, 'audio.sha256', hashMismatch.length ? 'FAIL' : 'PASS', { checked: inputs.length, mismatches: hashMismatch.length });
  addCheck(r, 'audio.format', badFormat.length ? 'FAIL' : 'PASS', { bad: badFormat.length });
  addCheck(r, 'audio.levels-recompute', levelMismatch.length ? 'WARN' : 'PASS', { mismatches: levelMismatch.length });
  addCheck(r, 'audio.full-scale', 'WARN', { nearFullScaleGteMinus0_05dB: fullScale.length, hardClippedInt16Rows: clipRows, historicalClaim: 25 });
  addCheck(r, 'audio.duplicate-content', duplicateClusters.length ? 'WARN' : 'PASS', { clusters: duplicateClusters.length });
  addCheck(r, 'audio.short-clips', shortClips.length ? 'WARN' : 'PASS', { count: shortClips.length });
  const durationBins = { under2s: 0, s2to6: 0, s6to9_5: 0, s9_5to9_9: 0, approx10s: 0 };
  for (const row of inputs) {
    const fp = join(dDir, row.file);
    if (!existsSync(fp)) continue;
    const w = wavInfo(readFileSync(fp));
    if (!w.ok) continue;
    if (w.durationSec < 2) durationBins.under2s += 1;
    else if (w.durationSec < 6) durationBins.s2to6 += 1;
    else if (w.durationSec < 9.5) durationBins.s6to9_5 += 1;
    else if (w.durationSec < 9.9) durationBins.s9_5to9_9 += 1;
    else durationBins.approx10s += 1;
  }
  r.counts.audio = {
    nearFullScaleRows: fullScale.length,
    hardClippedInt16Rows: clipRows,
    duplicateHashClusters: duplicateClusters.length,
    shortClipsUnder9_5s: shortClips.length,
    durationBins,
    shortClipIds: shortClips.map((x) => x.blindId),
  };
  r.qualityIssueIds = {
    fullScale: fullScale.map((x) => x.blindId),
    duplicateClusters,
  };
  if (fullScale.length) addFinding(r, 'MAJOR', 'audio-quality', `${fullScale.length} inputs at/near 0 dBFS full scale (known v1 defect; preserve frozen files; assess before scoring)`, { count: fullScale.length });
  if (duplicateClusters.length) addFinding(r, 'MAJOR', 'duplicates', `${duplicateClusters.length} byte-identical audio cluster(s); includes the two v1 mixes that contain no music stem (quarantine before metrics; do not rewrite frozen evidence)`, { clusters: duplicateClusters.length });
  if (shortClips.length) addFinding(r, 'MINOR', 'audio-quality', `${shortClips.length} inputs shorter than 9.5 s; runner handles partial windows, but they deviate from the 10 s target and should be disclosed`, { count: shortClips.length });
  if (hashMismatch.length || badFormat.length) addFinding(r, 'BLOCKER', 'integrity', 'audio hash/format failures', { hashMismatch: hashMismatch.length, badFormat: badFormat.length });

  // ---- groups / lineage domains ----
  const gIds = new Set();
  const groupSplit = new Map();
  const groupClass = new Map();
  const sourceHashOwners = new Map();
  const crossGroupHash = [];
  const groupProblems = [];
  for (const g of groups) {
    if (gIds.has(g.sourceGroupId)) groupProblems.push(['duplicate-group', g.sourceGroupId]);
    gIds.add(g.sourceGroupId);
    if (!GROUP_CLASSES.includes(g.assetClass)) groupProblems.push(['bad-class', g.sourceGroupId, g.assetClass]);
    if (!['calibration', 'test'].includes(g.split)) groupProblems.push(['bad-split', g.sourceGroupId, g.split]);
    groupSplit.set(g.sourceGroupId, g.split);
    groupClass.set(g.sourceGroupId, g.assetClass);
    if (!Number.isInteger(g.derivation?.windowsPerGroup) || g.derivation.windowsPerGroup <= 0) {
      groupProblems.push(['bad-windowsPerGroup', g.sourceGroupId]);
    }
    for (const sf of g.sourceFiles || []) {
      const h = sf.sourceSha256 || sf.sha256;
      if (!h) continue;
      const owner = sourceHashOwners.get(h);
      if (owner && owner.group !== g.sourceGroupId) {
        crossGroupHash.push({ sha256: h, groups: [owner.group, g.sourceGroupId], splits: [owner.split, g.split] });
      } else {
        sourceHashOwners.set(h, { group: g.sourceGroupId, split: g.split });
      }
    }
  }
  addCheck(r, 'groups.schema-unique', groupProblems.length ? 'FAIL' : 'PASS', { problems: groupProblems.length });
  addCheck(r, 'groups.source-hash-cross-group', crossGroupHash.length ? 'FAIL' : 'PASS', { overlaps: crossGroupHash.length });
  if (crossGroupHash.length) addFinding(r, 'BLOCKER', 'isolation', 'same source file hash assigned to multiple groups', { overlaps: crossGroupHash.length });

  // duplicate source URLs / titles (possible repeated collection under new ids)
  const urlOwners = new Map();
  const urlDup = [];
  for (const e of ledger) {
    const u = e.sourceUrl || e.descUrl;
    if (!u) continue;
    const key = String(u).split('?')[0];
    const owner = urlOwners.get(key);
    if (owner && owner !== e.sourceGroupId) urlDup.push({ url: key, groups: [owner, e.sourceGroupId] });
    else urlOwners.set(key, e.sourceGroupId);
  }
  if (urlDup.length) addFinding(r, 'MINOR', 'derivation', `${urlDup.length} source URL(s) referenced by multiple group ids; verify intentional multi-file collection vs duplicate group`, { sample: urlDup.slice(0, 5) });

  // author / archive collection domain overlap across splits
  const urlGroups = new Map();
  for (const e of ledger) {
    const u = (e.sourceUrl || e.descUrl || '').split('?')[0];
    if (!u) continue;
    if (!urlGroups.has(u)) urlGroups.set(u, new Set());
    urlGroups.get(u).add(e.sourceGroupId);
  }
  const crossSplitArchives = [];
  for (const [u, gs] of urlGroups) {
    const splits = new Set([...gs].map((id) => groupSplit.get(id)));
    if (splits.size > 1) crossSplitArchives.push({ url: u, groups: [...gs], splits: [...splits] });
  }
  const artistSplits = new Map();
  for (const e of ledger) {
    const a = (e.artist || '').trim();
    if (!a) continue;
    if (!artistSplits.has(a)) artistSplits.set(a, new Map());
    const m = artistSplits.get(a);
    m.set(groupSplit.get(e.sourceGroupId), (m.get(groupSplit.get(e.sourceGroupId)) || new Set()).add(e.sourceGroupId));
  }
  const crossSplitArtists = [...artistSplits.entries()]
    .filter(([, m]) => m.size > 1)
    .map(([artist, m]) => ({ artist, splits: [...m.keys()], groups: [...new Set([...m.values()].flatMap((s) => [...s]))] }));
  r.counts.domainOverlap = { crossSplitArchives: crossSplitArchives.length, crossSplitArtists: crossSplitArtists.length };
  if (crossSplitArchives.length || crossSplitArtists.length) {
    addFinding(r, 'MAJOR', 'isolation-domain',
      `${crossSplitArchives.length} archive URL(s) and ${crossSplitArtists.length} artist(s)/uploader(s) appear in both calibration and test. File hashes and group ids do not cross, but author/session/collection-domain independence is incomplete; owner must explicitly accept different recordings from same source domain or re-split before formal test.`,
      { archives: crossSplitArchives, artists: crossSplitArtists });
  }

  // ---- license ledger ----
  const licGroups = new Set();
  const licProblems = [];
  const licenseCounts = {};
  let attributionRequired = 0;
  let attributionTextMissing = 0;
  let evidenceMissing = 0;
  let urlMissing = 0;
  const musicLicenses = new Set();
  for (const e of ledger) {
    licGroups.add(e.sourceGroupId);
    licenseCounts[e.license] = (licenseCounts[e.license] || 0) + 1;
    if (!e.license || !e.usageTerms || !e.title || !e.descUrl) licProblems.push({ group: e.sourceGroupId, problem: 'missing-core-field' });
    if (!e.sha256 || !/^[0-9a-f]{64}$/.test(e.sha256)) licProblems.push({ group: e.sourceGroupId, problem: 'missing-sha256' });
    if (!e.licenseUrl) urlMissing += 1;
    const req = e.attributionRequired === true || e.attributionRequired === 'true';
    if (req) {
      attributionRequired += 1;
      if (!e.attributionText) attributionTextMissing += 1;
    }
    // v2 entries (with fileLabel) carry stronger evidence fields
    if (e.fileLabel) {
      if (!e.licenseEvidence) evidenceMissing += 1;
      if (!e.hashScope) licProblems.push({ group: e.sourceGroupId, problem: 'v2-missing-hashScope' });
    }
    if (e.cls === 'music') musicLicenses.add(e.license);
  }
  const groupsWithoutLicense = groups.map((g) => g.sourceGroupId).filter((id) => !licGroups.has(id));
  addCheck(r, 'license.group-coverage', groupsWithoutLicense.length ? 'FAIL' : 'PASS', { groupsWithoutLicense });
  addCheck(r, 'license.fields', licProblems.length || attributionTextMissing || evidenceMissing ? 'WARN' : 'PASS', {
    problems: licProblems.length, attributionRequired, attributionTextMissing, evidenceMissing, licenseUrlMissing: urlMissing,
  });
  addCheck(r, 'license.music-rights', [...musicLicenses].every((x) => /CC0|Public Domain|PD/i.test(x)) ? 'PASS' : 'FAIL', { licenses: [...musicLicenses] });
  r.counts.licenses = licenseCounts;
  if (groupsWithoutLicense.length) addFinding(r, 'BLOCKER', 'license', 'groups without license ledger entries', { groups: groupsWithoutLicense });
  if (attributionTextMissing) addFinding(r, 'MAJOR', 'license', `${attributionTextMissing} attribution-required entries lack attributionText`);
  if (urlMissing) addFinding(r, 'MINOR', 'license', `${urlMissing} entries lack licenseUrl (historical v1 entries; descUrl/terms retained; do not backfill silently in frozen file)`);
  if (![...musicLicenses].every((x) => /CC0|Public Domain|PD/i.test(x))) addFinding(r, 'BLOCKER', 'license', 'non-PD/CC0 music license present');
  const stringBool = ledger.filter((e) => typeof e.attributionRequired === 'string').length;
  if (stringBool) addFinding(r, 'MINOR', 'license-schema', `${stringBool}/${ledger.length} attributionRequired values are strings ("true"/"false"), not booleans; normalize in a future schema version, preserve frozen file for now`);
  const licenseVariants = new Set(ledger.map((e) => e.license));
  if ([...licenseVariants].some((x) => /CC BY/i.test(x))) addFinding(r, 'MINOR', 'license-schema', 'license naming not normalized ("CC BY 4.0" vs "CC-BY 4.0", "CC BY-SA" vs "CC-BY-SA"); normalize in future ledger version for automated checks');

  // ---- truth <-> inputs / isolation / review state ----
  const truthIds = new Set();
  let splitMismatch = 0;
  let lineageMissing = 0;
  let lineageCrossSplit = 0;
  let badClassTruth = 0;
  let absentCells = 0;
  let humanConfirmed = 0;
  let truthVocab = null;
  let vocabInconsistentRows = 0;
  let mechanicalLineageRows = 0;
  let mechanicalKeyPresent = 0;
  let otherLabeledMechanicalLineage = 0;
  const reviewStates = { reviewA: {}, reviewB: {}, adjudication: {} };
  const recTypes = {};
  const tierCounts = {};
  let shortInserts = 0;
  let musicConstructivePending = 0;
  for (const row of truth) {
    truthIds.add(row.blindId);
    const inputRow = inputs.find((x) => x.blindId === row.blindId);
    if (!inputRow || inputRow.split !== row.split) splitMismatch += 1;
    const keys = Object.keys(row.classTruth || {}).sort();
    if (!truthVocab) truthVocab = keys;
    else if (keys.join('|') !== truthVocab.join('|')) vocabInconsistentRows += 1;
    for (const k of keys) {
      if (!TRUTH_VALUES.has(row.classTruth[k])) badClassTruth += 1;
      if (row.classTruth[k] === 'absent') absentCells += 1;
    }
    const lineageClasses = (row.lineage || []).map((lg) => groupClass.get(lg));
    if (lineageClasses.includes('mechanical')) {
      mechanicalLineageRows += 1;
      if ('mechanical' in (row.classTruth || {})) mechanicalKeyPresent += 1;
      if (row.classTruth?.other === 'present') otherLabeledMechanicalLineage += 1;
    }
    recTypes[row.recordingType] = (recTypes[row.recordingType] || 0) + 1;
    for (const f of ['reviewA', 'reviewB', 'adjudication']) {
      reviewStates[f][row[f]] = (reviewStates[f][row[f]] || 0) + 1;
      if (row[f] && !/pending|not-assigned/i.test(String(row[f]))) humanConfirmed += 1;
    }
    for (const lg of row.lineage || []) {
      if (!groupSplit.has(lg)) { lineageMissing += 1; continue; }
      if (groupSplit.get(lg) !== row.split) lineageCrossSplit += 1;
    }
    const gain = row.musicToBackgroundDb ?? row.mixtureSNRDb;
    if (row.recordingType === 'real-controlled-mix' && typeof gain === 'number') {
      tierCounts[gain] = (tierCounts[gain] || 0) + 1;
    }
    if (Array.isArray(row.musicTimeRangesMs) && row.musicTimeRangesMs.length) shortInserts += 1;
    if (row.classTruth?.music === 'present' && /controlled-mix-construction/.test(row.groundTruthSource || '') && /pending/.test(row.adjudication || '')) {
      musicConstructivePending += 1;
    }
  }
  const missingTruth = [...ids].filter((x) => !truthIds.has(x));
  const extraTruth = [...truthIds].filter((x) => !ids.has(x));
  addCheck(r, 'truth.id-set', missingTruth.length || extraTruth.length ? 'FAIL' : 'PASS', { missingTruth: missingTruth.length, extraTruth: extraTruth.length });
  addCheck(r, 'truth.split-consistency', splitMismatch ? 'FAIL' : 'PASS', { mismatches: splitMismatch });
  addCheck(r, 'truth.lineage-isolation', lineageMissing || lineageCrossSplit ? 'FAIL' : 'PASS', { missingGroups: lineageMissing, crossSplit: lineageCrossSplit });
  addCheck(r, 'truth.value-domain', badClassTruth || vocabInconsistentRows ? 'FAIL' : 'PASS', { invalidCells: badClassTruth, vocabInconsistentRows, vocabulary: truthVocab });
  addCheck(r, 'truth.label-taxonomy', EVALUATOR_LABELS.every((k) => truthVocab?.includes(k)) ? 'PASS' : 'BLOCKED', {
    frozenTruthVocabulary: truthVocab,
    evaluatorVocabulary: EVALUATOR_LABELS,
    mechanicalLineageRows,
    mechanicalKeyPresent,
    otherLabeledMechanicalLineage,
  });
  addCheck(r, 'truth.human-review', humanConfirmed === 0 ? 'BLOCKED' : 'WARN', { humanConfirmedRows: humanConfirmed, absentCells, reviewStates });
  r.counts.truth = {
    recordingTypes: recTypes,
    reviewStates,
    absentCells,
    humanConfirmedRows: humanConfirmed,
    musicGainTiers: tierCounts,
    shortInsertRows: shortInserts,
    constructiveMusicRowsPendingReview: musicConstructivePending,
    vocabulary: truthVocab,
    mechanicalLineageRows,
    otherLabeledMechanicalLineage,
  };
  if (!EVALUATOR_LABELS.every((k) => truthVocab?.includes(k))) {
    addFinding(r, 'BLOCKER', 'interface', `label vocabulary divergence: frozen truth uses [${truthVocab?.join(',')}] while pinned evaluator expects [${EVALUATOR_LABELS.join(',')}]; ${otherLabeledMechanicalLineage} mechanical-lineage rows are encoded as "other". Requires explicit taxonomy decision; do not silently alias because "other" also contains non-mechanical material.`);
  }
  if (humanConfirmed === 0) addFinding(r, 'BLOCKER', 'human-review', '0/227 rows have completed two-listener review and adjudication; all labels remain constructive/pending; no formal blind-test metric is valid');
  if (absentCells === 0) addFinding(r, 'BLOCKER', 'label-support', '0 verified absent labels across all classes; precision/calibration thresholds cannot be fitted without converting uncertainty into negatives (forbidden)');
  if (lineageCrossSplit) addFinding(r, 'BLOCKER', 'isolation', `${lineageCrossSplit} truth rows reference a lineage group from another split`);

  // ---- B2 gaps (source groups vs task-card minima) ----
  const TARGET = { calibration: 12, test: 30 };
  r.gaps.groupTargets = {};
  for (const c of GROUP_CLASSES) {
    const cal = r.counts.actual.byClassGroups[c].calibration;
    const test = r.counts.actual.byClassGroups[c].test;
    if (c === 'other') {
      r.gaps.groupTargets[c] = { calibration: { have: cal, target: null }, test: { have: test, target: null }, note: 'catch-all; B2 12/30 minima apply to six detection classes pending taxonomy decision' };
      continue;
    }
    r.gaps.groupTargets[c] = {
      calibration: { have: cal, target: TARGET.calibration, short: Math.max(0, TARGET.calibration - cal) },
      test: { have: test, target: TARGET.test, short: Math.max(0, TARGET.test - test) },
    };
  }
  const pairTiers = { calibration: {}, test: {}, all: {} };
  for (const row of truth) {
    const gain = row.musicToBackgroundDb ?? row.mixtureSNRDb;
    if (row.recordingType === 'real-controlled-mix' && typeof gain === 'number' && (row.lineage || []).length === 2) {
      const key = `${[...row.lineage].sort().join('+')}@${gain}`;
      for (const scope of ['all', row.split]) {
        if (!pairTiers[scope][gain]) pairTiers[scope][gain] = new Set();
        pairTiers[scope][gain].add(key);
      }
    }
  }
  const setsToCounts = (o) => Object.fromEntries(Object.entries(o).map(([k, set]) => [k, set.size]));
  r.gaps.controlledMixUniquePairPerTier = {
    all: setsToCounts(pairTiers.all),
    calibration: setsToCounts(pairTiers.calibration),
    test: setsToCounts(pairTiers.test),
  };
  r.gaps.controlledMixTargetPerTier = { independentPairsPerTier: 60, plannedTiersDb: [-6, -12, -18, -24, -30, -36], note: 'unique source-pair per gain tier; repeated windows of the same pair are not independent N. Task card B2 target wording applies to the formal test matrix; owner must confirm split allocation.' };
  r.gaps.verifiedNoMusicGroups = { have: 0, targetTestGroups: 30 };
  r.gaps.musicPositiveCombinationsTest = { constructiveOnly: true, verifiedByHuman: 0, target: 60 };
  if (!('-36' in r.gaps.controlledMixUniquePairPerTier.all)) {
    addFinding(r, 'MAJOR', 'sample-gap', 'no -36 dB music-to-background tier exists; plan B2 lists -6/-12/-18/-24/-30/-36');
  }
  for (const [c, g] of Object.entries(r.gaps.groupTargets)) {
    if (c === 'other') {
      addFinding(r, 'INFO', 'sample-gap', `other/catch-all has ${g.calibration.have} calibration and ${g.test.have} test groups; B2 numeric minima target the six detection classes, so no 12/30 quota is auto-applied until owner confirms other scope`);
      continue;
    }
    if (g.calibration.short > 0 || g.test.short > 0) {
      addFinding(r, 'BLOCKER', 'sample-gap', `${c}: ${g.calibration.have}/${TARGET.calibration} calibration groups and ${g.test.have}/${TARGET.test} test groups (short ${g.calibration.short}/${g.test.short})`);
    }
  }
}

function auditBase(root, r) {
  if (!root) { addCheck(r, 'base.v1-preservation', 'SKIP', { reason: 'no --base-root' }); return; }
  const inP = join(root, 'manifests', 'blind-inputs.json');
  const gP = join(root, 'manifests', 'group-manifest.json');
  const tP = join(root, 'truth', 'blind-truth.json');
  if (!existsSync(inP) || !existsSync(gP)) { addCheck(r, 'base.v1-preservation', 'SKIP', { reason: 'v1 manifests not found' }); return; }
  const v1Inputs = readJson(inP).inputs;
  const v1Groups = readJson(gP).groups;
  const v2Inputs = new Map(readJson(join(r._dataRoot, 'manifests', 'blind-inputs.json')).inputs.map((x) => [x.blindId, x]));
  const v2Groups = new Map(readJson(join(r._dataRoot, 'manifests', 'group-manifest.json')).groups.map((x) => [x.sourceGroupId, x]));
  let changedInputs = 0;
  let missingInputs = 0;
  for (const x of v1Inputs) {
    const y = v2Inputs.get(x.blindId);
    if (!y) { missingInputs += 1; continue; }
    if (y.sha256 !== x.sha256 || y.split !== x.split) changedInputs += 1;
  }
  let changedGroups = 0;
  let missingGroups = 0;
  for (const g of v1Groups) {
    const y = v2Groups.get(g.sourceGroupId);
    if (!y) { missingGroups += 1; continue; }
    if (JSON.stringify(y) !== JSON.stringify(g)) changedGroups += 1;
  }
  addCheck(r, 'base.v1-preservation', (!changedInputs && !missingInputs && !changedGroups && !missingGroups) ? 'PASS' : 'FAIL', {
    v1Inputs: v1Inputs.length, missingInputs, changedInputs, v1Groups: v1Groups.length, missingGroups, changedGroups,
  });
  if (existsSync(tP)) {
    r.fingerprints.v1BlindTruthLocalOnly = sha256(readFileSync(tP));
    addCheck(r, 'base.v1-truth-hash', r.fingerprints.v1BlindTruthLocalOnly === '8b0078977d361df61116b2c3176d4fe922cd64c6fd25bfafe689eeb62988196d' ? 'PASS' : 'WARN', {
      expectedFromWinReport: '8b0078977d361df61116b2c3176d4fe922cd64c6fd25bfafe689eeb62988196d',
    });
  }
}

function auditPublicDir(dir, r) {
  if (!dir) { addCheck(r, 'anonymization.public-scan', 'SKIP', { reason: 'no --public-dir' }); return; }
  if (!existsSync(dir)) { addCheck(r, 'anonymization.public-scan', 'SKIP', { reason: 'dir missing' }); return; }
  const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  const leaks = [];
  const inputIds = new Set();
  const inP = join(r._dataRoot, 'manifests', 'blind-inputs.json');
  if (existsSync(inP)) for (const x of readJson(inP).inputs) inputIds.add(x.blindId);
  for (const f of files) {
    const text = readFileSync(join(dir, f), 'utf8');
    for (const key of FORBIDDEN_PUBLIC_KEYS) {
      const re = new RegExp(`"${key}"\\s*:`);
      if (re.test(text)) leaks.push({ file: f, key });
    }
    // blindId join keys must not appear inside group/license ledgers
    if (/group-manifest|license-ledger/.test(f)) {
      for (const id of inputIds) if (text.includes(id)) leaks.push({ file: f, key: 'blindId-cross-reference', id });
    }
  }
  addCheck(r, 'anonymization.public-json-truth-leak', leaks.length ? 'FAIL' : 'PASS', { scannedFiles: files.length, leaks: leaks.slice(0, 20), leakCount: leaks.length });
  if (leaks.length) addFinding(r, 'BLOCKER', 'anonymization', 'public evidence JSON contains truth fields or blindId↔group join keys', { leakCount: leaks.length });
}

function interfaceMatrix(r) {
  // Contracts pinned at candidate a8f86219, scripts/h05-r5/{run-compare,evaluate-blind}.mjs
  r.interfaceCompatibility = {
    pinnedCandidateCommit: 'a8f86219a4c9a31839b541a5dac46c6b242206c7',
    runnerChunkManifest: {
      expectedSchema: 'h05-r5.blind-input.v1',
      topKeys: ['schema', 'note?', 'rows'],
      rowKeys: ['blindId', 'file', 'sha256', 'durationMs'],
      v2DirectlyAccepted: false,
      reason: 'v2 file uses schema h05-r6-data.blind-inputs.v2, top key "inputs", 6 row keys (adds split/rmsDbfs/peakDbfs); needs local adaptation and WAV-derived durationMs.',
    },
    pilotOrchestrator: {
      file: 'tools/run-blind-pilot.mjs @1363828',
      blockersFor227: [
        'hard-codes inputs.length === 101',
        'hard-codes exact 6-key row allowlist (matches v2 keys, but count guard fails)',
        'chunk size <=32 planned calls/worker and 1-thread budget remain reusable',
      ],
    },
    evaluatorTruth: {
      expectedRowKeys: ['blindId', 'split', 'expectedLabels[]', 'scenario'],
      optionalKeys: ['musicToBackgroundDb'],
      v2DirectlyAccepted: false,
      missingFields: ['expectedLabels', 'scenario'],
      semanticBlocker: 'evaluate-blind.mjs/independent-recompute.py treat expectedLabels membership as binary truth and every unlisted class as negative; v2 classTruth is tri-state with 0 verified absent and all rows pending. An adapter that omits uncertain labels would silently count unknown as negative and is forbidden.',
      taxonomyBlocker: 'frozen truth keys are wind/rain/water/speech/music/other; evaluator GROUPS are wind/rain/water/speech/mechanical/music. Mechanical source groups (and possibly non-mechanical "other" material) require an explicit owner taxonomy decision and a versioned mapping; do not hard-code other=mechanical.',
    },
    scoreQcTool: {
      file: 'tools/analyze_scores.py @1363828',
      compatible: true,
      note: 'reads blind-inputs and frozen scores only, never truth; reusable for structural/descriptive QC, not metrics.',
    },
    requiredBeforeMetrics: [
      'two-listener review + arbitration producing confirmed present and verified-absent labels (or explicit per-class unknown masking in a NEW evaluator)',
      'scenario mapping from recordingType/construction metadata (real-source-derived / real-controlled-mix / equal-gain-cross-mix / short-insert)',
      'quarantine of defective mixes and full-scale quality decisions',
      'new frozen data version; do not rewrite v2 freeze or reuse locked test scores as independent confirmation after label changes',
    ],
    syntheticProbe: {
      v2TruthRow: 'REJECTED truth-labels-invalid (expectedLabels missing) — same code path as interface-compatibility.json @1363828',
      adaptedRunnerRow: 'ACCEPTED shape {blindId,file,sha256,durationMs} (synthetic only; no real audio/truth used)',
    },
  };
  addFinding(r, 'BLOCKER', 'interface', 'v2 truth/input manifests are not directly compatible with the pinned runner/evaluator; adapter and unknown-masking semantics required before any metric run');
}

function conclude(r) {
  const blockers = r.findings.filter((f) => f.severity === 'BLOCKER');
  r.overall = {
    readiness: 'INSUFFICIENT',
    formalBlindTest: 'NO-GO',
    blockers: blockers.length,
    statement: 'Data quality review completed without model runs or human listening. Formal blind test, threshold fitting and metric evaluation remain blocked by: incomplete two-listener adjudication, zero verified negatives, source-group shortfalls vs B2, known defective mixes/full-scale audio, and evaluator schema/semantic incompatibility. Historical frozen evidence is preserved; no old file was modified.',
    necessaryConditions: [
      'Complete independent reviewA/reviewB for all 227 rows by two real listeners and arbitration; keep uncertain when criteria for verified absent are unmet.',
      'Quarantine (do not delete/rewrite) the two no-music rendered mixes and assess/re-derive the 25 full-scale rows in a new data version/freeze.',
      'Reach B2 minimum group/pair targets or obtain explicit owner-approved revised targets; do not silently lower N.',
      'Ship reviewed truth v3 with expectedLabels/scenario adapter or a new unknown-masking evaluator; re-freeze and re-run only on newly locked scores.',
      'Verify license attribution packaging for redistribution if ever shared beyond local isolated use.',
    ],
  };
}

function main() {
  const args = parseArgs(process.argv);
  const r = emptyResult();
  r._dataRoot = args.dataRoot;
  if (!args.dataRoot || !existsSync(args.dataRoot)) {
    console.error('usage: audit-readiness.mjs --data-root <root> [--base-root <v1>] [--public-dir <dir>] [--out file]');
    process.exit(2);
  }
  auditData(args.dataRoot, r);
  auditBase(args.baseRoot, r);
  auditPublicDir(args.publicDir, r);
  interfaceMatrix(r);
  conclude(r);
  delete r._dataRoot;
  const json = JSON.stringify(r, null, 2);
  if (args.out) writeFileSync(args.out, json + '\n', 'utf8');
  if (args.csvOut) {
    const esc = (v) => `"${String(v ?? '').replaceAll('"', '""').replaceAll(/[\r\n]+/g, ' ')}"`;
    const lines = ['severity,area,message,count'];
    for (const f of r.findings) {
      const count = f.count ?? f.counts?.total ?? '';
      lines.push([f.severity, f.area, f.message, count].map(esc).join(','));
    }
    writeFileSync(args.csvOut, lines.join('\n') + '\n', 'utf8');
  }
  process.stdout.write(json + '\n');
}

main();
