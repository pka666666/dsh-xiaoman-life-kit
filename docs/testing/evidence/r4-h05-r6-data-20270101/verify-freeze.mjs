// Freeze integrity verification for R4-H05-R6-DATA material prep.
// Run: node verify-freeze.mjs <data-root>   (data-root = local isolated experiment dir)
// Checks (desensitized output):
//  1. every blind input file exists and SHA-256 matches the manifest
//  2. every input row has exactly one truth row with matching split (truth file read locally only)
//  3. no lineage crosses calibration/test split
//  4. blind inputs contain no truth fields
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
import { createHash } from 'node:crypto';
const B = process.argv[2] || '.';
const gi = require(B + '/manifests/blind-inputs.json').inputs;
const gt = require(B + '/truth/blind-truth.json').rows;
const gm = require(B + '/manifests/group-manifest.json').groups;
const tm = Object.fromEntries(gt.map((r) => [r.blindId, r]));
const errs = [];
for (const i of gi) {
  const p = B + '/derived/' + i.file;
  if (!existsSync(p)) errs.push('missing file ' + i.file);
  else {
    const h = createHash('sha256').update(readFileSync(p)).digest('hex');
    if (h !== i.sha256) errs.push('sha mismatch ' + i.file);
  }
  const r = tm[i.blindId];
  if (!r) errs.push('no truth row ' + i.blindId);
  else if (r.split !== i.split) errs.push('split mismatch ' + i.blindId);
}
for (const r of gt) {
  if (!r.lineage) continue;
  const sps = new Set(r.lineage.map((g) => { const gr = gm.find((x) => x.sourceGroupId === g); return gr ? gr.split : '?'; }));
  if (sps.size > 1) errs.push('cross-split lineage ' + r.blindId);
}
if (/classTruth|groundTruthSource|reviewA/.test(readFileSync(B + '/manifests/blind-inputs.json', 'utf8'))) errs.push('truth fields leaked into blind inputs');
if (gt.length !== gi.length) errs.push('truth rows != inputs');
console.log('inputs:', gi.length, 'truth:', gt.length, 'groups:', gm.length);
console.log(errs.length ? 'ERRORS: ' + errs.slice(0, 10).join('; ') : 'ALL CHECKS PASS');
process.exit(errs.length ? 1 : 0);
