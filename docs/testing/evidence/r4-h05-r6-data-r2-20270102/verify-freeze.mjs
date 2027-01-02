// Freeze integrity verification for R4-H05-R6-DATA-R2 material supplement (combined v2 corpus).
// Run: node verify-freeze.mjs <data-root> [--base <base-evidence-dir>]
// data-root = local isolated experiment dir (derived/, truth/, manifests/).
// Checks (desensitized output; no source paths or semantic labels printed):
//  1. every blind input file exists and SHA-256 matches blind-inputs.json
//  2. every input row has exactly one truth row with matching split
//  3. no lineage crosses calibration/test split; lineage groups all exist in group-manifest
//  4. blind inputs contain no truth fields
//  5. group-manifest has unique sourceGroupIds, one split per group, no duplicate source file hashes
//  6. base freeze preserved (when --base is supplied): every base input/group/truth row is unchanged
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

const args = process.argv.slice(2);
const B = args[0] || '.';
let BASE = null;
const bi = args.indexOf('--base');
if (bi >= 0) BASE = args[bi + 1];
const sha = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const gi = JSON.parse(readFileSync(B + '/manifests/blind-inputs.json', 'utf8')).inputs;
const gt = JSON.parse(readFileSync(B + '/truth/blind-truth.json', 'utf8')).rows;
const gm = JSON.parse(readFileSync(B + '/manifests/group-manifest.json', 'utf8')).groups;
const gmById = Object.fromEntries(gm.map((g) => [g.sourceGroupId, g]));
const tm = Object.fromEntries(gt.map((r) => [r.blindId, r]));
const errs = [];

// base inputs are byte-identical to the previously frozen v1 corpus; a few of them were already at full scale there
// and must not be altered. They are reported as info, while new inputs are held to the strict headroom rule.
let baseIds = new Set();
if (BASE) { try { baseIds = new Set(JSON.parse(readFileSync(BASE + '/blind-inputs.json', 'utf8')).inputs.map((x) => x.blindId)); } catch {} }
let baseFullScale = 0;

for (const i of gi) {
  const p = B + '/derived/' + i.file;
  if (!existsSync(p)) errs.push('missing file ' + i.file);
  else if (sha(p) !== i.sha256) errs.push('sha mismatch ' + i.file);
  const r = tm[i.blindId];
  if (!r) errs.push('no truth row ' + i.blindId);
  else if (r.split !== i.split) errs.push('split mismatch ' + i.blindId);
  const extraKeys = Object.keys(i).filter((k) => !['blindId', 'file', 'split', 'sha256', 'rmsDbfs', 'peakDbfs'].includes(k));
  if (extraKeys.length) errs.push('unexpected input fields ' + i.blindId + ':' + extraKeys.join(','));
  const isBase = baseIds.has(i.blindId);
  if (!(i.rmsDbfs < 0) || !Number.isFinite(i.peakDbfs) || i.peakDbfs > 0.01) errs.push('bad level ' + i.blindId);
  else if (i.peakDbfs > -0.05) {
    if (isBase) baseFullScale++;
    else errs.push('possible clipping ' + i.blindId);
  }
}
if (new Set(gi.map((x) => x.blindId)).size !== gi.length) errs.push('duplicate blindId in inputs');
let baseDupHashes = 0;
{
  const byHash = new Map();
  for (const x of gi) { if (!byHash.has(x.sha256)) byHash.set(x.sha256, []); byHash.get(x.sha256).push(x.blindId); }
  for (const [, ids] of byHash) {
    if (ids.length < 2) continue;
    if (ids.every((id) => baseIds.has(id))) baseDupHashes++;
    else errs.push('duplicate derived hash in inputs: ' + ids.join('/'));
  }
}
for (const r of gt) {
  if (!tm[r.blindId]) errs.push('truth row without input ' + r.blindId);
  if (!r.lineage || !r.lineage.length) continue;
  const sps = new Set(r.lineage.map((g) => { const gr = gmById[g]; return gr ? gr.split : '?'; }));
  if (sps.has('?')) errs.push('unknown lineage group ' + r.blindId);
  if (sps.size > 1) errs.push('cross-split lineage ' + r.blindId);
  if (!r.lineage.every((g) => gmById[g])) errs.push('lineage not in manifest ' + r.blindId);
}
const rawBlind = readFileSync(B + '/manifests/blind-inputs.json', 'utf8');
if (/classTruth|groundTruthSource|reviewA|reviewB|adjudication|lineage|mixtureSNRDb|musicTimeRangesMs/.test(rawBlind)) errs.push('truth fields leaked into blind inputs');
if (gt.length !== gi.length) errs.push('truth rows != inputs');

const gids = gm.map((g) => g.sourceGroupId);
if (new Set(gids).size !== gids.length) errs.push('duplicate sourceGroupId in manifest');
const seenHashes = new Map();
for (const g of gm) {
  if (!['calibration', 'test'].includes(g.split)) errs.push('bad split for ' + g.sourceGroupId);
  for (const f of g.sourceFiles || []) {
    if (!f.sha256) errs.push('missing source sha for ' + g.sourceGroupId);
    else if (seenHashes.has(f.sha256)) errs.push('duplicate source file hash across groups: ' + g.sourceGroupId + ' & ' + seenHashes.get(f.sha256));
    else seenHashes.set(f.sha256, g.sourceGroupId);
  }
}

let baseMsg = 'base: not checked (no --base)';
if (BASE) {
  const bgi = JSON.parse(readFileSync(BASE + '/blind-inputs.json', 'utf8')).inputs;
  const bgm = JSON.parse(readFileSync(BASE + '/group-manifest.json', 'utf8')).groups;
  const bgiBy = Object.fromEntries(bgi.map((x) => [x.blindId, x]));
  const curBy = Object.fromEntries(gi.map((x) => [x.blindId, x]));
  let miss = 0, diff = 0;
  for (const x of bgi) { const c = curBy[x.blindId]; if (!c) miss++; else if (c.file !== x.file || c.sha256 !== x.sha256 || c.split !== x.split || c.rmsDbfs !== x.rmsDbfs || c.peakDbfs !== x.peakDbfs) diff++; }
  const bgmBy = Object.fromEntries(bgm.map((g) => [g.sourceGroupId, g]));
  let gmiss = 0, gdiff = 0;
  for (const g of bgm) { const c = gmById[g.sourceGroupId]; if (!c) gmiss++; else if (JSON.stringify(c) !== JSON.stringify(g)) gdiff++; }
  if (miss || diff || gmiss || gdiff) errs.push(`base preservation failed: inputs missing=${miss} changed=${diff} groups missing=${gmiss} changed=${gdiff}`);
  baseMsg = `base: ${bgi.length} inputs / ${bgm.length} groups preserved byte-identical (missing=${miss}, changed=${diff}, groupMissing=${gmiss}, groupChanged=${gdiff})`;
}

const bySplit = { calibration: 0, test: 0 };
for (const i of gi) bySplit[i.split]++;
const byClass = {};
for (const g of gm) { byClass[g.assetClass] = byClass[g.assetClass] || { calibration: 0, test: 0 }; byClass[g.assetClass][g.split]++; }
console.log('inputs:', gi.length, 'truth:', gt.length, 'groups:', gm.length, 'bySplit:', JSON.stringify(bySplit));
console.log('groupsByClass:', JSON.stringify(byClass));
console.log(baseMsg);
console.log(`info: base inputs already at full scale in v1 (unchanged, not re-derived): ${baseFullScale}; duplicate hashes entirely within unchanged v1 base (known v1 defect, unchanged): ${baseDupHashes}; new-input issues: ${errs.filter((e) => e.startsWith('possible clipping')).length} clipping`);
console.log(errs.length ? 'ERRORS: ' + errs.slice(0, 12).join('; ') : 'ALL CHECKS PASS');
process.exit(errs.length ? 1 : 0);
