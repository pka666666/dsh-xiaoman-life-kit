#!/usr/bin/env node
// R17-V05 two-listener review merger + arbitration queue builder.
// Reads LOCAL listener CSVs and optionally the LOCAL construction truth.
// Never uploads inputs, responses, truth, or generated candidate files.
//
// Usage:
//   node adjudicate-reviews.mjs --a responses-A.csv --b responses-B.csv --out <dir>
//        [--truth blind-truth.json] [--arbitration decisions.csv] [--allow-incomplete]
//
// Policy (R4_P task card B1):
//  - uncertain is preserved; disagreement/uncertainty goes to arbitration.
//  - "absent" requires trusted continuous-source proof AND both explicit confirmations;
//    listening alone cannot prove absence of inaudible background music.
//  - Known stem/controlled mixes keep construction presence=true for music;
//    human audibility is recorded separately and does not override construction truth.
//  - This script never invents a third vote and never turns uncertainty into a label.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const CLASSES = ['wind', 'rain', 'water', 'speech', 'mechanical', 'music', 'other'];
const LABELS = ['present', 'absent', 'uncertain'];

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];
    if (inQuotes) {
      if (c === '"' && s[i + 1] === '"') { field += '"'; i += 1; }
      else if (c === '"') inQuotes = false;
      else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
    else if (c === '\r') { /* skip */ }
    else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  const header = rows.shift().map((h) => h.trim());
  return rows.filter((r) => r.some((x) => x.trim() !== '')).map((r) => Object.fromEntries(header.map((h, i) => [h, (r[i] || '').trim()])));
}

function kappa(matrix, labels) {
  const n = labels.reduce((a, l) => a + labels.reduce((b, m) => b + (matrix[l]?.[m] || 0), 0), 0);
  if (!n) return null;
  let po = 0;
  for (const l of labels) po += matrix[l]?.[l] || 0;
  po /= n;
  let pe = 0;
  for (const l of labels) {
    const rowSum = labels.reduce((b, m) => b + (matrix[l]?.[m] || 0), 0);
    const colSum = labels.reduce((b, m) => b + (matrix[m]?.[l] || 0), 0);
    pe += (rowSum / n) * (colSum / n);
  }
  if (pe === 1) return po === 1 ? 1 : 0;
  return (po - pe) / (1 - pe);
}

function parseArgs(argv) {
  const o = {};
  for (let i = 2; i < argv.length; i += 1) {
    if (argv[i].startsWith('--')) o[argv[i].slice(2)] = argv[++i];
  }
  if (!o.a || !o.b || !o.out) { console.error('required: --a --b --out [--truth] [--arbitration] [--allow-incomplete]'); process.exit(2); }
  return o;
}

const o = parseArgs(process.argv);
const A = parseCsv(readFileSync(resolve(o.a), 'utf8'));
const B = parseCsv(readFileSync(resolve(o.b), 'utf8'));
const byId = (rows) => new Map(rows.map((r) => [r.blindId, r]));
const ma = byId(A);
const mb = byId(B);
const ids = [...ma.keys()].sort();
const errors = [];
for (const id of ids) {
  if (!mb.has(id)) errors.push(`${id}: missing in B`);
  const a = ma.get(id);
  const b = mb.get(id);
  for (const c of CLASSES) {
    for (const [who, r] of [['A', a], ['B', b]]) {
      const v = r[`${c}Label`];
      if (!LABELS.includes(v)) {
        if (o['allow-incomplete'] && (v === '' || v === undefined)) continue;
        errors.push(`${id} listener${who} ${c} invalid label "${v}"`);
      }
    }
  }
}
for (const id of mb.keys()) if (!ma.has(id)) errors.push(`${id}: missing in A`);
if (errors.length) { console.error(errors.slice(0, 30).join('\n')); process.exit(1); }

let construction = new Map();
if (o.truth) {
  const truth = JSON.parse(readFileSync(resolve(o.truth), 'utf8'));
  for (const row of truth.rows) {
    const lockedMusic = row.classTruth?.music === 'present'
      && /controlled-mix-construction/.test(row.groundTruthSource || '');
    if (lockedMusic) construction.set(row.blindId, { musicConstructionLocked: true, source: row.groundTruthSource.slice(0, 240) });
  }
}

let decisions = new Map();
if (o.arbitration) {
  const drows = parseCsv(readFileSync(resolve(o.arbitration), 'utf8'));
  for (const d of drows) {
    if (!d.blindId || !d.class || !LABELS.includes(d.finalLabel)) continue;
    if (!d.arbiter1 || !d.arbiter2 || !d.rationale) { errors.push(`arbitration ${d.blindId}/${d.class} needs arbiter1,arbiter2,rationale`); continue; }
    decisions.set(`${d.blindId}|${d.class}`, d);
  }
  if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
}

const agreement = {};
const queue = [];
const candidateRows = [];
for (const c of CLASSES) {
  const matrix = Object.fromEntries(LABELS.map((l) => [l, Object.fromEntries(LABELS.map((m) => [m, 0]))]));
  let bothAnswered = 0;
  let agree = 0;
  let uncertainA = 0;
  let uncertainB = 0;
  for (const id of ids) {
    const va = ma.get(id)[`${c}Label`];
    const vb = mb.get(id)[`${c}Label`];
    if (!LABELS.includes(va) || !LABELS.includes(vb)) continue;
    bothAnswered += 1;
    matrix[va][vb] += 1;
    if (va === vb) agree += 1;
    if (va === 'uncertain') uncertainA += 1;
    if (vb === 'uncertain') uncertainB += 1;
  }
  agreement[c] = {
    n: bothAnswered,
    rawAgreement: bothAnswered ? Number((agree / bothAnswered).toFixed(4)) : null,
    cohenKappa3State: Number(kappa(matrix, LABELS).toFixed(4)),
    uncertainA, uncertainB, matrix,
  };
}

for (const id of ids) {
  const a = ma.get(id);
  const b = mb.get(id);
  const classes = {};
  for (const c of CLASSES) {
    const va = a[`${c}Label`] || null;
    const vb = b[`${c}Label`] || null;
    const key = `${id}|${c}`;
    const dec = decisions.get(key);
    const lock = c === 'music' ? construction.get(id) : null;
    let status;
    let proposed = null;
    let reason = '';

    if (dec) {
      status = 'adjudicated';
      proposed = dec.finalLabel;
      reason = 'signed arbitration decision applied';
    } else if (lock?.musicConstructionLocked) {
      status = 'construction-locked-present';
      proposed = 'present';
      reason = 'known stem/controlled mix: construction presence=true; listener audibility recorded separately and cannot overturn presence';
    } else if (va === 'uncertain' || vb === 'uncertain') {
      status = 'arbitration-required';
      reason = 'uncertain preserved; requires joint re-listen and evidence';
    } else if (va !== vb) {
      status = 'arbitration-required';
      reason = 'listener disagreement';
    } else if (va === 'absent') {
      const proof = /yes|trusted|stem|continuous-source/i.test(`${a.usedTrustedStemOrSource} ${b.usedTrustedStemOrSource} ${a.notes} ${b.notes}`);
      if (proof) { status = 'agreed-absent-pending-proof-review'; proposed = 'absent'; reason = 'both absent; verify trusted continuous-source proof before finalizing'; }
      else { status = 'absent-needs-source-proof'; reason = 'absent requires proven original continuous recording plus both explicit confirmations; otherwise keep uncertain'; }
    } else if (va === 'present') {
      status = 'agreed-present-pending-adjudication-record';
      proposed = 'present';
    } else {
      status = 'incomplete';
      reason = 'missing labels';
    }

    classes[c] = { listenerA: va, listenerB: vb, proposed, status, reason };

    const needsQueue = !dec && (
      status === 'arbitration-required'
      || status === 'absent-needs-source-proof'
      || status === 'agreed-absent-pending-proof-review'
      || (c === 'music' && a.musicAudibility !== b.musicAudibility)
    );
    if (needsQueue) {
      queue.push({
        blindId: id, class: c, listenerA: va, listenerB: vb,
        musicAudibilityA: a.musicAudibility || '', musicAudibilityB: b.musicAudibility || '',
        confidenceA: a.confidence1to3 || '', confidenceB: b.confidence1to3 || '',
        evidenceA: a.usedTrustedStemOrSource || '', evidenceB: b.usedTrustedStemOrSource || '',
        notesA: a.notes || '', notesB: b.notes || '',
        constructionLocked: lock ? 'yes' : 'no',
        arbitrationFinalLabel: '', evidenceUsed: '', arbiter1: '', arbiter2: '', rationale: '', resolvedAtIso: '',
      });
    }
  }
  candidateRows.push({ blindId: id, classes });
}

const outDir = resolve(o.out);
mkdirSync(outDir, { recursive: true });
const esc = (v) => `"${String(v ?? '').replaceAll('"', '""').replaceAll(/[\r\n]+/g, ' ')}"`;
const qHeader = ['blindId', 'class', 'listenerA', 'listenerB', 'musicAudibilityA', 'musicAudibilityB', 'confidenceA', 'confidenceB', 'evidenceA', 'evidenceB', 'notesA', 'notesB', 'constructionLocked', 'arbitrationFinalLabel', 'evidenceUsed', 'arbiter1', 'arbiter2', 'rationale', 'resolvedAtIso'];
const csv = [qHeader.join(',')].concat(queue.map((q) => qHeader.map((h) => esc(q[h])).join(','))).join('\n') + '\n';
writeFileSync(join(outDir, 'arbitration-queue.csv'), csv, 'utf8');
writeFileSync(join(outDir, 'agreement.json'), JSON.stringify({
  schema: 'r17-v05.listener-agreement.v1',
  generatedAt: new Date().toISOString(),
  listeners: { A: A.length, B: B.length, matchedIds: ids.length },
  classes: agreement,
  arbitrationQueueRows: queue.length,
  constructionLockedMusicRows: construction.size,
  note: 'Kappa is descriptive only; no label is finalized without arbitration/proof. This file is local-only and must not be uploaded with per-id labels.',
}, null, 2) + '\n', 'utf8');
writeFileSync(join(outDir, 'adjudicated-truth-candidate.json'), JSON.stringify({
  schema: 'r17-v05.adjudicated-truth-candidate.v1',
  status: 'PENDING_ARBITRATION',
  generatedAt: new Date().toISOString(),
  sourceTruthSha256: o.truth ? createHash('sha256').update(readFileSync(resolve(o.truth))).digest('hex') : null,
  rows: candidateRows,
}, null, 2) + '\n', 'utf8');

console.log(JSON.stringify({ ok: true, ids: ids.length, queue: queue.length, out: outDir }, null, 2));
