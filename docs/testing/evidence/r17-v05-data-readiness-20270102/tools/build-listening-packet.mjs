#!/usr/bin/env node
// R17-V05 local human-listening packet builder.
// Reads ONLY the public blind-inputs manifest + derived audio. Never reads truth,
// split labels, SNR, lineage, rms/peak. Output is local-only and must NOT be uploaded.
//
// Usage:
//   node build-listening-packet.mjs --data-root <v2 root> --out <local packet dir>
//        --listener A|B [--salt <string>] [--split all|calibration|test]
//        [--mode copy|hardlink] [--allow-git-dir]

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';

const LABEL_COLUMNS = ['wind', 'rain', 'water', 'speech', 'mechanical', 'music', 'other'];

function args(argv) {
  const o = { split: 'all', salt: 'r17-v05-listening-v1', mode: 'copy' };
  for (let i = 2; i < argv.length; i += 1) {
    const k = argv[i];
    if (k.startsWith('--')) o[k.slice(2)] = argv[++i];
  }
  if (!o['data-root'] || !o.out || !o.listener) {
    console.error('required: --data-root --out --listener A|B [--split all] [--salt] [--mode copy|hardlink] [--allow-git-dir]');
    process.exit(2);
  }
  return o;
}

function durationMs(file) {
  const buf = readFileSync(file);
  if (buf.toString('ascii', 0, 4) !== 'RIFF') return null;
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'data') return Math.round((size / 2 / 16000) * 1000);
    off += 8 + size + (size % 2);
  }
  return null;
}

function insideGitWorktree(p) {
  let cur = resolve(p);
  for (let i = 0; i < 12; i += 1) {
    if (existsSync(join(cur, '.git'))) return cur;
    const parent = dirname(cur);
    if (parent === cur) return null;
    cur = parent;
  }
  return null;
}

const o = args(process.argv);
const root = resolve(o['data-root']);
const out = resolve(o.out);
if (!existsSync(join(root, 'manifests', 'blind-inputs.json'))) throw new Error('blind-inputs.json not found under data root');
if (existsSync(out) && statSync(out).isDirectory() && readdirSafe(out).length && !o['allow-existing']) {
  throw new Error('output directory not empty (use a fresh dir or --allow-existing)');
}
function readdirSafe(p) { try { return readdirSync(p); } catch { return []; } }

const gitRoot = insideGitWorktree(out);
if (gitRoot && !o['allow-git-dir']) {
  throw new Error(`output is inside a git worktree (${gitRoot}); audio packets must never be committed. Re-run outside repos or pass --allow-git-dir after confirming ignore rules.`);
}

const manifest = JSON.parse(readFileSync(join(root, 'manifests', 'blind-inputs.json'), 'utf8'));
let rows = manifest.inputs;
if (o.split !== 'all') rows = rows.filter((r) => r.split === o.split);
if (!rows.length) throw new Error('no rows for split selection');

mkdirSync(join(out, 'audio'), { recursive: true });
const order = rows
  .map((r) => ({ r, sort: createHash('sha256').update(`${o.salt}|listener-${o.listener}|${r.blindId}`).digest('hex') }))
  .sort((a, b) => a.sort.localeCompare(b.sort))
  .map((x, i) => ({ orderIndex: i + 1, ...x.r }));

const playlistHeader = 'orderIndex,blindId,audioFile,durationMs';
const playlistLines = [playlistHeader];
const responseHeader = [
  'orderIndex', 'blindId',
  ...LABEL_COLUMNS.map((c) => `${c}Label`),
  'musicAudibility', 'musicTimeRangesMs', 'confidence1to3', 'usedTrustedStemOrSource', 'notes',
  'reviewerId', 'startedAtIso', 'finishedAtIso',
].join(',');
const responseLines = [responseHeader];

for (const row of order) {
  const src = join(root, 'derived', row.file);
  if (!existsSync(src)) throw new Error(`missing audio for ${row.blindId}`);
  const dstName = `${String(row.orderIndex).padStart(3, '0')}_${row.file}`;
  const dst = join(out, 'audio', dstName);
  if (!existsSync(dst)) {
    if (o.mode === 'hardlink') { try { linkSync(src, dst); } catch { copyFileSync(src, dst); } }
    else copyFileSync(src, dst);
  }
  const dur = durationMs(src) ?? '';
  playlistLines.push([row.orderIndex, row.blindId, `audio/${dstName}`, dur].join(','));
  responseLines.push([row.orderIndex, row.blindId, ...LABEL_COLUMNS.map(() => ''), '', '', '', '', '', `listener-${o.listener}`, '', ''].join(','));
}

writeFileSync(join(out, `playlist-listener-${o.listener}.csv`), playlistLines.join('\n') + '\n', 'utf8');
writeFileSync(join(out, `responses-listener-${o.listener}.csv`), responseLines.join('\n') + '\n', 'utf8');
writeFileSync(join(out, 'PACKET-LOCAL-ONLY.txt'), [
  'R17-V05 local listening packet. Generated from blind-inputs only.',
  `listener=${o.listener} rows=${order.length} splitSelection=${o.split}`,
  'Do NOT upload this directory, responses, or any audio to GitHub/chat/email.',
  'Fill responses CSV locally; return only the CSV to the local adjudicator.',
  'Labels: present / absent / uncertain per class. musicAudibility: audible / inaudible / uncertain / not-applicable.',
  'If uncertain, keep uncertain. Listening alone cannot prove absence of continuous background music.',
].join('\n') + '\n', 'utf8');

console.log(JSON.stringify({ ok: true, listener: o.listener, rows: order.length, out, playlist: `playlist-listener-${o.listener}.csv`, responses: `responses-listener-${o.listener}.csv` }, null, 2));
