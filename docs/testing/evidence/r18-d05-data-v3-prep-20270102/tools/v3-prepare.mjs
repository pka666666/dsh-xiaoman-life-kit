#!/usr/bin/env node
// R18-D05-DATA-V3-PREP / v3-prepare.mjs
//
// Local-only V3 derivation from the FROZEN v2 packet. This script never modifies
// v1/v2 files, never uploads audio/truth/mapping, and never uses model scores.
//
// It produces, under a local output directory:
//   audio/<v3Id>.wav        copied audio under fresh random pseudonyms
//   run-manifest.json       strict h05-r5 runner manifest (blindId/file/sha256/durationMs)
//   v3-truth.json           tri-state labels + provenance + quality/scenario (KEYED BY v3Id)
//   id-mapping.json         old<->new random mapping (LOCAL ONLY, never committed)
//   qc-flags.json           per-row DSP/defect detail (LOCAL ONLY)
//   prepare-summary.json    aggregate counts + fingerprints (safe to publish)
//
// Truth policy (frozen BEFORE any v3 model inference; owner authorization
// 2027-01-02 on management/status, section "简化声学实验验收"):
//   * present: verifiable mix/stem construction for controlled rows, or the
//     frozen curated source-group class for solo rows (same source records used
//     by v2 present cells; v2 file is not rewritten).
//   * absent: ONLY (a) no target stem in a constructed mix graph plus a curated
//     non-target source package record, or (b) dry isolated libraries for
//     cross-environment negatives. Bare titles of field recordings are NOT used
//     to claim cross-class absence; catch-all G-O groups and nature field
//     recordings stay uncertain for other environment classes.
//   * uncertain otherwise. Uncertain is never a negative.
//   * mechanical is its own lineage-derived axis; it is never aliased to other.
//
// Usage:
//   node v3-prepare.mjs --v2-root <local-v2-packet> --out <local-v3-dir>
//     [--audio-dir <v2-derived-wav-dir>] [--r17-audit <audit-output.json>]

import { createHash, randomBytes } from 'node:crypto';
import {
  readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, rmSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const FIXED = Object.freeze({
  auditCommit: '4bc45804b125e3e3abb38657d2b35d2eedce22d4',
  dataV2Commit: '97df2f4fee6f6172238bf0424227223bae11257e',
  windowsCommit: '136382801f670335d798210fc445be0136987138',
  evaluatorCommit: 'a8f86219a4c9a31839b541a5dac46c6b242206c7',
});

const CLASSES = ['wind', 'rain', 'water', 'speech', 'music', 'other'];
const AXES = [...CLASSES, 'mechanical'];
const NEAR_FULLSCALE_DBFS = -0.05; // R17 definition: peak >= -0.05 dBFS
const SHORT_CLIP_SECONDS = 9.5;
const MUSIC_GATE_TIERS = [-6, -12, -18, -24];
const MUSIC_DESCRIPTIVE_TIERS = [-30, -36];

function parseArgs(argv) {
  const a = {};
  for (let i = 2; i < argv.length; i += 1) {
    const t = argv[i];
    if (t.startsWith('--')) a[t.slice(2)] = argv[++i];
  }
  if (!a['v2-root'] || !a.out) throw new Error('required: --v2-root --out');
  a.audioDir ||= join(a['v2-root'], 'derived');
  return a;
}
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');
const loadJson = (p) => JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, ''));

// Minimal PCM16 WAV parser (the frozen packet is 16 kHz mono PCM16; we still
// parse headers rather than assume). Returns samples as Int16Array + format.
export function parseWav(buf) {
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('not a RIFF/WAVE file');
  }
  let offset = 12;
  let fmt = null;
  let dataOffset = -1;
  let dataLength = 0;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === 'fmt ') {
      fmt = {
        audioFormat: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        byteRate: buf.readUInt32LE(body + 8),
        bitsPerSample: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      dataOffset = body;
      dataLength = Math.min(size, buf.length - body);
    }
    offset = body + size + (size % 2);
  }
  if (!fmt || dataOffset < 0) throw new Error('missing fmt/data chunk');
  if (fmt.audioFormat !== 1 || fmt.bitsPerSample !== 16) {
    throw new Error(`unsupported WAV format ${fmt.audioFormat}/${fmt.bitsPerSample}`);
  }
  const sampleCount = Math.floor(dataLength / 2);
  const samples = new Int16Array(sampleCount);
  for (let i = 0; i < sampleCount; i += 1) samples[i] = buf.readInt16LE(dataOffset + i * 2);
  const durationMs = (dataLength / fmt.byteRate) * 1000;
  return { ...fmt, samples, durationMs, dataLength };
}

function dsp(samples) {
  let peak = 0;
  let sumSq = 0;
  let clipped = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i];
    const a = Math.abs(v);
    if (a > peak) peak = a;
    if (a >= 32767) clipped += 1; // Int16 rails: +32767 / -32768
    sumSq += v * v;
  }
  const peakDbfs = peak === 0 ? -Infinity : 20 * Math.log10(peak / 32768);
  const rms = Math.sqrt(sumSq / Math.max(1, samples.length));
  const rmsDbfs = rms === 0 ? -Infinity : 20 * Math.log10(rms / 32768);
  return { peakAbs: peak, peakDbfs: Number(peakDbfs.toFixed(6)), rmsDbfs: Number(rmsDbfs.toFixed(6)), clippedSamples: clipped };
}

// Dry isolated libraries: produced voice/foley/mechanical loops where cross-class
// environmental content is not expected. Nature field recordings are deliberately
// excluded (birds, speech, weather overlap is documented in R17 findings).
function sourceKind(group, licenseByGroup) {
  const lic = licenseByGroup.get(group.sourceGroupId) || [];
  const hay = [
    group.assetClass,
    ...lic.flatMap((e) => [e.artist, e.title, e.archiveEntry, e.sourceUrl, e.platform, e.usageTerms]),
  ].filter(Boolean).join(' | ');
  if (group.assetClass === 'other' || /^G-O/.test(group.sourceGroupId)) return 'unverified-catchall';
  if (group.assetClass === 'speech') return 'dry-speech';
  if (/Kenney|Voiceover|LibriSpeech|OpenSLR|SLR12|spoken wikipedia|Spoken Wikipedia/i.test(hay)) return 'dry-speech';
  if (/Gravity Sound|OLPC|Dr\. Richard Boulanger|ambient machinery|machinery|foley|Footstep|tap|Jump into Water|hose|drain/i.test(hay)) {
    return 'dry-foley-mechanical';
  }
  if (/opengameart|wikimedia|commons|australwaves|ambience|rain|water|wind|stream|waves/i.test(hay)) return 'nature-or-ambience-field';
  return 'curated-other';
}

function scenarioOf(row) {
  const src = row.groundTruthSource || '';
  if (row.recordingType === 'real-source-derived') return 'solo-source';
  if (/short \d+\s*s music/.test(src)) return 'music-short-insert';
  if (row.musicToBackgroundDb != null && Number.isFinite(row.musicToBackgroundDb)) return 'music-full-mix';
  if (/cross-mix/.test(src)) return 'env-cross-mix';
  return 'controlled-other';
}

function tierOf(row) {
  const db = row.musicToBackgroundDb;
  return typeof db === 'number' && Number.isFinite(db) ? db : null;
}

export { scenarioOf, tierOf, sourceKind, NEAR_FULLSCALE_DBFS, SHORT_CLIP_SECONDS };

function main() {
  const args = parseArgs(process.argv);
  const v2Root = resolve(args['v2-root']);
  const audioDir = resolve(args.audioDir);
  const outDir = resolve(args.out);
  rmSync(join(outDir, 'audio'), { recursive: true, force: true });
  mkdirSync(join(outDir, 'audio'), { recursive: true });

  const inputsDoc = loadJson(join(v2Root, 'manifests', 'blind-inputs.json'));
  const groupsDoc = loadJson(join(v2Root, 'manifests', 'group-manifest.json'));
  const truthDoc = loadJson(join(v2Root, 'truth', 'blind-truth.json'));
  const license = loadJson(join(v2Root, 'manifests', 'license-ledger.json'));
  const freezePath = join(v2Root, 'evidence', 'FREEZE.json');
  const freeze = existsSync(freezePath) ? loadJson(freezePath) : null;

  const inputs = inputsDoc.inputs;
  const truthRows = truthDoc.rows;
  const groups = groupsDoc.groups;
  const groupById = new Map(groups.map((g) => [g.sourceGroupId, g]));
  const truthById = new Map(truthRows.map((r) => [r.blindId, r]));
  const licenseByGroup = new Map();
  for (const e of license) {
    if (!licenseByGroup.has(e.sourceGroupId)) licenseByGroup.set(e.sourceGroupId, []);
    licenseByGroup.get(e.sourceGroupId).push(e);
  }
  const kindByGroup = new Map(groups.map((g) => [g.sourceGroupId, sourceKind(g, licenseByGroup)]));

  // ---- pass 1: audio integrity + DSP -------------------------------------
  const qc = new Map(); // oldId -> qc
  const hashClusters = new Map();
  let processed = 0;
  for (const input of inputs) {
    const wavPath = join(audioDir, input.file);
    const buf = readFileSync(wavPath);
    const fileSha = sha256(buf);
    if (fileSha !== input.sha256) throw new Error(`sha mismatch for ${input.blindId}`);
    const wav = parseWav(buf);
    const levels = dsp(wav.samples);
    const durationMs = wav.durationMs;
    const flags = [];
    if (levels.clippedSamples > 0) flags.push('hard-clip');
    if (levels.peakDbfs >= NEAR_FULLSCALE_DBFS) flags.push('near-full-scale');
    if (durationMs / 1000 < SHORT_CLIP_SECONDS) flags.push('short-clip');
    qc.set(input.blindId, {
      file: input.file, sha256: fileSha, durationMs: Number(durationMs.toFixed(3)),
      sampleRate: wav.sampleRate, channels: wav.channels, ...levels, flags,
      manifestPeakDbfs: input.peakDbfs, manifestRmsDbfs: input.rmsDbfs,
      peakMatchesManifest: Math.abs(levels.peakDbfs - input.peakDbfs) < 0.02,
    });
    if (!hashClusters.has(fileSha)) hashClusters.set(fileSha, []);
    hashClusters.get(fileSha).push(input.blindId);
    processed += 1;
  }

  // byte-identical clusters (duplicate content / failed renders)
  const duplicateClusters = [...hashClusters.entries()]
    .filter(([, ids]) => ids.length > 1)
    .map(([sha, ids]) => ({ sha256: sha, ids }));
  const duplicateIds = new Set(duplicateClusters.flatMap((c) => c.ids));

  // Defective music mixes detected from construction + byte equality:
  // a row constructed as a music mix whose PCM is byte-identical to a solo
  // background window contains no added music.
  const defectiveMixIds = new Set();
  for (const cluster of duplicateClusters) {
    for (const id of cluster.ids) {
      const t = truthById.get(id);
      if (!t) continue;
      const isMix = t.recordingType === 'real-controlled-mix'
        && (t.musicToBackgroundDb != null || /mix/i.test(t.groundTruthSource || ''));
      const hasMusicStem = (t.lineage || []).some((g) => groupById.get(g)?.assetClass === 'music' || /^G-MU/.test(g));
      if (isMix && hasMusicStem) defectiveMixIds.add(id);
    }
  }

  // ---- optional cross-check against published R17 audit ------------------
  let r17CrossCheck = null;
  if (args['r17-audit'] && existsSync(args['r17-audit'])) {
    const r17 = loadJson(args['r17-audit']);
    const expectedFull = new Set(r17.qualityIssueIds?.fullScale || []);
    const actualFull = new Set([...qc].filter(([, q]) => q.flags.includes('near-full-scale')).map(([id]) => id));
    const expectedClip = r17.counts?.audio?.hardClippedInt16Rows;
    const actualClip = [...qc.values()].filter((q) => q.flags.includes('hard-clip')).length;
    r17CrossCheck = {
      r17Commit: FIXED.auditCommit,
      expectedNearFullScale: expectedFull.size,
      actualNearFullScale: actualFull.size,
      idSetMatch: expectedFull.size === actualFull.size && [...expectedFull].every((x) => actualFull.has(x)),
      expectedHardClip: expectedClip,
      actualHardClip: actualClip,
      duplicateClusterMatch: r17.counts?.audio?.duplicateHashClusters === duplicateClusters.length,
    };
  }

  // ---- random mapping + copy under new ids --------------------------------
  // Reuse an existing mapping on reruns so generated ids stay stable (scores
  // are keyed by them). First run generates fresh CSPRNG ids.
  const priorMappingPath = join(outDir, 'id-mapping.json');
  const priorMapping = existsSync(priorMappingPath) ? loadJson(priorMappingPath) : null;
  const priorByOld = new Map((priorMapping?.rows || []).map((r) => [r.oldBlindId, r.v3Id]));
  const mappingRows = [];
  const newIdByOld = new Map();
  for (const input of inputs) {
    let v3Id = priorByOld.get(input.blindId);
    if (!v3Id) {
      v3Id = `V3${randomBytes(12).toString('hex')}`; // 96 random bits; no metadata encoded
      if ([...newIdByOld.values()].includes(v3Id)) throw new Error('id collision');
    }
    if (newIdByOld.has(v3Id)) throw new Error('id collision');
    newIdByOld.set(input.blindId, v3Id);
    mappingRows.push({
      v3Id, oldBlindId: input.blindId, split: input.split,
      sha256: input.sha256, durationMs: qc.get(input.blindId).durationMs,
    });
    copyFileSync(join(audioDir, input.file), join(outDir, 'audio', `${v3Id}.wav`));
  }
  const mapping = {
    schema: 'r18-d05.id-mapping.local-only.v1',
    generatedAt: new Date().toISOString(),
    randomness: 'crypto.randomBytes(12), per-id; no metadata encoded',
    rowCount: mappingRows.length,
    rows: mappingRows,
  };

  // ---- tri-state truth derivation ----------------------------------------
  const truthV3Rows = [];
  const labelMatrix = {}; // split -> axis -> {present,absent,uncertain}
  const groupSupport = {}; // split -> axis -> {pos:Set, neg:Set}
  const bump = (split, axis, state) => {
    labelMatrix[split] ||= {};
    labelMatrix[split][axis] ||= { present: 0, absent: 0, uncertain: 0 };
    labelMatrix[split][axis][state] += 1;
  };
  const support = (split, axis, polarity, groupIds) => {
    groupSupport[split] ||= {};
    groupSupport[split][axis] ||= { posGroups: new Set(), negGroups: new Set() };
    const bucket = polarity === 'present' ? 'posGroups' : 'negGroups';
    for (const g of groupIds || []) {
      if (g) groupSupport[split][axis][bucket].add(g);
    }
  };

  for (const input of inputs) {
    const oldId = input.blindId;
    const t = truthById.get(oldId);
    if (!t) throw new Error(`missing truth ${oldId}`);
    const split = input.split;
    const lineage = t.lineage || [];
    const stemClasses = lineage.map((g) => {
      const grp = groupById.get(g);
      let cls = grp?.assetClass || 'unknown';
      if (cls === 'music' || /^G-MU/.test(g)) cls = 'music';
      if (cls === 'mechanical' || /^G-M(?!U)/.test(g)) cls = 'mechanical';
      return { groupId: g, cls, sourceKind: kindByGroup.get(g) || 'unknown' };
    });
    const classesPresent = new Set(stemClasses.map((s) => s.cls).filter((c) => AXES.includes(c)));

    const labels = {};
    for (const axis of AXES) {
      let state = 'uncertain';
      let provenance = 'unconfirmed';
      let presentGroups = [];
      let absentGroups = [];
      const stemGroupsOfClass = (cls) => stemClasses.filter((s) => s.cls === cls).map((s) => s.groupId);
      if (axis === 'other') {
        // Catch-all: retain frozen v2 present cells only; never auto-negate and
        // never equate with mechanical lineage.
        if (t.classTruth?.other === 'present') {
          state = 'present';
          provenance = 'v2-frozen-present:other';
          // Descriptive attribution only: non-music lineage (includes the
          // historical mechanical-as-other encoding; not an alias decision).
          presentGroups = stemClasses.filter((s) => s.cls !== 'music').map((s) => s.groupId);
        } else {
          provenance = 'catch-all-no-verified-absence';
        }
      } else if (axis === 'mechanical') {
        const mechStems = stemGroupsOfClass('mechanical');
        if (mechStems.length) {
          state = 'present';
          provenance = 'lineage-mechanical-stem';
          presentGroups = mechStems;
        } else {
          const dryNonMech = stemClasses.filter((s) => s.sourceKind.startsWith('dry-') && s.cls !== 'mechanical');
          const eligible = stemClasses.length > 0
            && stemClasses.every((s) => s.sourceKind.startsWith('dry-'));
          if (eligible) {
            state = 'absent';
            provenance = 'dry-library-no-mechanical-stem';
            absentGroups = dryNonMech.map((s) => s.groupId);
          } else {
            provenance = 'mechanical-absence-unverified-field-or-catchall';
          }
        }
      } else if (axis === 'music') {
        const musicStems = stemGroupsOfClass('music');
        if (musicStems.length) {
          state = 'present';
          provenance = 'construction-music-stem';
          presentGroups = musicStems;
        } else if (defectiveMixIds.has(oldId)) {
          state = 'uncertain';
          provenance = 'defective-mix-quarantined-intended-positive-not-truth';
        } else {
          // No music stem in construction + curated non-music package record.
          const eligible = stemClasses.length > 0
            && stemClasses.every((s) => s.sourceKind !== 'unverified-catchall' && s.sourceKind !== 'unknown')
            && stemClasses.every((s) => s.cls !== 'music');
          if (eligible) {
            const anyField = stemClasses.some((s) => s.sourceKind === 'nature-or-ambience-field');
            state = 'absent';
            provenance = anyField
              ? 'source-package-non-music-ambience-medium-confidence'
              : 'source-package-non-music-dry-high-confidence';
            absentGroups = stemClasses.map((s) => s.groupId);
          } else {
            provenance = 'music-absence-unverified';
          }
        }
      } else {
        // wind/rain/water/speech
        const envStems = stemGroupsOfClass(axis);
        if (envStems.length) {
          state = 'present';
          provenance = t.recordingType === 'real-controlled-mix'
            ? 'construction-environment-stem'
            : 'curated-source-group-class';
          presentGroups = envStems;
        } else {
          const dryCross = stemClasses.filter((s) => s.sourceKind.startsWith('dry-') && s.cls !== axis);
          const eligible = stemClasses.length > 0
            && dryCross.length === stemClasses.length;
          if (eligible) {
            state = 'absent';
            provenance = 'dry-library-cross-class-absence';
            absentGroups = dryCross.map((s) => s.groupId);
          } else {
            provenance = 'cross-class-absence-unverified-field-recording';
          }
        }
      }
      labels[axis] = {
        state,
        provenance,
        groups: state === 'present' ? presentGroups : state === 'absent' ? absentGroups : [],
      };
      bump(split, axis, state);
      if (state === 'present') support(split, axis, 'present', presentGroups);
      if (state === 'absent') support(split, axis, 'absent', absentGroups);
    }

    const q = qc.get(oldId);
    const qualityReasons = [...q.flags];
    if (defectiveMixIds.has(oldId)) qualityReasons.push('defective-mix-no-music-render');
    if (duplicateIds.has(oldId)) qualityReasons.push('duplicate-content-cluster');
    const eligible = !qualityReasons.some((r) => (
      r === 'hard-clip' || r === 'near-full-scale' ||
      r === 'defective-mix-no-music-render' || r === 'duplicate-content-cluster'
    ));

    truthV3Rows.push({
      v3Id: newIdByOld.get(oldId),
      split,
      scenario: scenarioOf(t),
      musicGainDb: tierOf(t),
      musicTimeRangesMs: t.musicTimeRangesMs ?? null,
      lineageGroupCount: lineage.length,
      groupIds: lineage,
      stemClasses: stemClasses.map((s) => ({ cls: s.cls, sourceKind: s.sourceKind })),
      labels,
      quality: {
        eligibleForPrimaryMetrics: eligible,
        reasons: qualityReasons,
        durationMs: q.durationMs,
        peakDbfs: q.peakDbfs,
        clippedSamples: q.clippedSamples,
      },
    });
  }

  // ---- runner manifest (strict 4-key rows, new ids) -----------------------
  const runManifest = {
    schema: 'h05-r5.blind-input.v1',
    note: 'R18-D05 V3 anonymized local manifest; audio is pseudonymized; no truth fields.',
    rows: mappingRows.map((m) => ({
      blindId: m.v3Id,
      file: `audio/${m.v3Id}.wav`,
      sha256: m.sha256,
      durationMs: Math.round(m.durationMs),
    })),
  };

  // ---- domain overlap summary (counts only; names already public in R17) --
  const domain = { crossSplitArchives: 0, crossSplitArtists: 0, detail: [] };
  const archiveSplits = new Map();
  const artistSplits = new Map();
  for (const g of groups) {
    const entries = licenseByGroup.get(g.sourceGroupId) || [];
    const archives = new Set(entries.map((e) => e.sourceUrl || e.descUrl || e.archiveEntry).filter(Boolean));
    const artists = new Set(entries.map((e) => e.artist).filter(Boolean));
    for (const a of archives) {
      if (!archiveSplits.has(a)) archiveSplits.set(a, new Set());
      archiveSplits.get(a).add(g.split);
    }
    for (const a of artists) {
      if (!artistSplits.has(a)) artistSplits.set(a, new Set());
      artistSplits.get(a).add(g.split);
    }
  }
  for (const [, splits] of archiveSplits) if (splits.size > 1) domain.crossSplitArchives += 1;
  for (const [, splits] of artistSplits) if (splits.size > 1) domain.crossSplitArtists += 1;

  // ---- serialize -----------------------------------------------------------
  const truthV3 = {
    schema: 'r18-d05.v3-truth.local-only.v1',
    generatedAt: new Date().toISOString(),
    fixedRefs: FIXED,
    source: {
      blindInputsSchema: inputsDoc.schema,
      truthSchema: truthDoc.schema,
      inputCount: inputs.length,
      v2Freeze: freeze?.sha256 || freeze,
    },
    policy: {
      nearFullScaleDbfsGte: NEAR_FULLSCALE_DBFS,
      shortClipSecondsLt: SHORT_CLIP_SECONDS,
      primaryExclusions: ['hard-clip', 'near-full-scale', 'defective-mix-no-music-render', 'duplicate-content-cluster'],
      musicGateTiersDb: MUSIC_GATE_TIERS,
      musicDescriptiveTiersDb: MUSIC_DESCRIPTIVE_TIERS,
      minIndependentGroupsPerPolarity: 2,
      unknownIsNeverNegative: true,
      mechanicalNotAliasedToOther: true,
      splitPolicy: 'retain frozen calibration/test assignment; no score-based relabeling',
    },
    rows: truthV3Rows,
  };

  const manifestText = JSON.stringify(runManifest, null, 2);
  const truthText = JSON.stringify(truthV3, null, 2);
  const mappingText = JSON.stringify(mapping, null, 2);
  writeFileSync(join(outDir, 'run-manifest.json'), manifestText);
  writeFileSync(join(outDir, 'v3-truth.json'), truthText);
  writeFileSync(join(outDir, 'id-mapping.json'), mappingText);
  writeFileSync(join(outDir, 'qc-flags.json'), JSON.stringify({
    schema: 'r18-d05.qc.local-only.v1',
    duplicateClusters,
    defectiveMixIds: [...defectiveMixIds],
    rows: [...qc.entries()].map(([oldBlindId, q]) => ({ oldBlindId, ...q })),
  }, null, 2));

  const groupSupportJson = {};
  for (const [split, axes] of Object.entries(groupSupport)) {
    groupSupportJson[split] = {};
    for (const [axis, sets] of Object.entries(axes)) {
      groupSupportJson[split][axis] = {
        presentGroups: sets.posGroups.size,
        absentGroups: sets.negGroups.size,
        presentGroupIds: [...sets.posGroups].sort(),
        absentGroupIds: [...sets.negGroups].sort(),
      };
    }
  }

  const countBy = (arr, keyFn) => arr.reduce((m, x) => {
    const k = keyFn(x); m[k] = (m[k] || 0) + 1; return m;
  }, {});

  const summary = {
    schema: 'r18-d05.prepare-summary.v1',
    generatedAt: truthV3.generatedAt,
    fixedRefs: FIXED,
    fingerprints: {
      v2BlindInputsSha256: sha256(readFileSync(join(v2Root, 'manifests', 'blind-inputs.json'))),
      v2GroupManifestSha256: sha256(readFileSync(join(v2Root, 'manifests', 'group-manifest.json'))),
      v2LicenseLedgerSha256: sha256(readFileSync(join(v2Root, 'manifests', 'license-ledger.json'))),
      v2TruthSha256: sha256(readFileSync(join(v2Root, 'truth', 'blind-truth.json'))),
      v3TruthSha256: sha256(Buffer.from(truthText)),
      runManifestSha256: sha256(Buffer.from(manifestText)),
      idMappingSha256: sha256(Buffer.from(mappingText)),
    },
    rows: processed,
    splits: countBy(truthV3Rows, (r) => r.split),
    scenarios: countBy(truthV3Rows, (r) => `${r.split}:${r.scenario}`),
    musicTiers: countBy(truthV3Rows, (r) => `${r.split}:${r.musicGainDb ?? 'none'}`),
    quality: {
      hardClip: [...qc.values()].filter((q) => q.flags.includes('hard-clip')).length,
      nearFullScale: [...qc.values()].filter((q) => q.flags.includes('near-full-scale')).length,
      shortClip: [...qc.values()].filter((q) => q.flags.includes('short-clip')).length,
      duplicateClusters: duplicateClusters.length,
      duplicateRows: duplicateIds.size,
      defectiveMixes: defectiveMixIds.size,
      primaryExcluded: truthV3Rows.filter((r) => !r.quality.eligibleForPrimaryMetrics).length,
      primaryEligible: truthV3Rows.filter((r) => r.quality.eligibleForPrimaryMetrics).length,
      allQualityFlags: countBy(
        truthV3Rows.flatMap((r) => r.quality.reasons),
        (x) => x,
      ),
      exclusionReasonCounts: countBy(
        truthV3Rows.filter((r) => !r.quality.eligibleForPrimaryMetrics).flatMap((r) => r.quality.reasons),
        (x) => x,
      ),
      peakManifestMismatches: [...qc.values()].filter((q) => !q.peakMatchesManifest).length,
    },
    labels: labelMatrix,
    groupSupport: groupSupportJson,
    domainOverlap: domain,
    r17CrossCheck,
    notes: [
      'Absence labels are source/construction verified, not human listening; residual incidental-content risk is disclosed per provenance.',
      'G-O catch-all groups and nature field recordings are not used for cross-class absence claims.',
      'Mechanical is tracked as its own axis; v2 other labels are preserved without aliasing.',
      'Short clips are flagged but remain metric-eligible; the runner plans partial windows without padding.',
    ],
  };
  writeFileSync(join(outDir, 'prepare-summary.json'), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify(summary, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
