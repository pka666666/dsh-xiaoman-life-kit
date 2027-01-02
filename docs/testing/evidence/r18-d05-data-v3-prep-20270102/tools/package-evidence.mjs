#!/usr/bin/env node
// R18-D05-DATA-V3-PREP / package-evidence.mjs
//
// Copies ONLY publishable aggregate evidence into the git evidence folder.
// Explicitly excludes: audio, id mapping, per-row truth, per-row predictions,
// raw score JSONL (keyed by pseudonyms but still row-level), and local paths.
//
// Usage:
//   node package-evidence.mjs --local <local-v3-dir> --evidence <git-evidence-dir>
//     [--model-dir <pinned-models>] [--runtime-dir <sherpa-runtime>]
//     [--runner-commit <sha>]

import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].slice(2)] = process.argv[i + 1];
if (!args.local || !args.evidence) throw new Error('--local and --evidence required');

const shaFile = (p) => createHash('sha256').update(readFileSync(p)).digest('hex');
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'));
const resultsDir = join(args.evidence, 'results');
const logsDir = join(args.evidence, 'logs');
mkdirSync(resultsDir, { recursive: true });
mkdirSync(logsDir, { recursive: true });

// Recursively remove machine-specific absolute paths from published JSON.
function scrub(value) {
  if (typeof value === 'string') {
    return value
      .replace(/[A-Za-z]:\\[^\s"']*/g, '[redacted-local-path]')
      .replace(/\/(?:Users|home)\/[^\s"']*/g, '[redacted-local-path]');
  }
  if (Array.isArray(value)) return value.map(scrub);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (/pid|token|password|authorization/i.test(k)) continue;
      out[k] = scrub(v);
    }
    return out;
  }
  return value;
}

// 1) prepare summary: counts/fingerprints only; drop group id lists so the
//    published artifact cannot be joined to old public group metadata.
const prep = readJson(join(args.local, 'prepare-summary.json'));
for (const axes of Object.values(prep.groupSupport || {})) {
  for (const a of Object.values(axes)) {
    delete a.presentGroupIds;
    delete a.absentGroupIds;
  }
}
if (prep.domainOverlap) delete prep.domainOverlap.detail;
writeFileSync(join(resultsDir, 'prepare-summary.json'), JSON.stringify(scrub(prep), null, 2) + '\n');

// 2) thresholds / metrics / recompute (aggregate, no row ids)
for (const [src, dst] of [
  ['thresholds.json', 'thresholds.json'],
  ['metrics.json', 'metrics.json'],
  ['recompute-check.json', 'recompute-check.json'],
]) {
  const p = join(args.local, src);
  if (existsSync(p)) writeFileSync(join(resultsDir, dst), JSON.stringify(scrub(readJson(p)), null, 2) + '\n');
}

// 3) compact run resource summary
const metrics = readJson(join(args.local, 'metrics.json'));
const resources = {
  schema: 'r18-d05.run-resources.v1',
  runnerCommit: args['runner-commit'] || null,
  candidates: {},
};
for (const [c, cand] of Object.entries(metrics.candidates || {})) {
  resources.candidates[c] = cand.runner || null;
}
writeFileSync(join(logsDir, 'windows-scoring-summary.json'), JSON.stringify(scrub(resources), null, 2) + '\n');

// 4) model + runtime fingerprints (full file hashes)
if (args['model-dir'] && existsSync(args['model-dir'])) {
  const models = {};
  for (const id of readdirSync(args['model-dir'])) {
    const dir = join(args['model-dir'], id);
    if (!existsSync(dir) || !readdirSync(dir).some((f) => f.endsWith('.onnx'))) continue;
    models[id] = {};
    for (const f of readdirSync(dir)) {
      if (f.endsWith('.onnx') || f.endsWith('.csv')) {
        models[id][f] = { bytes: readFileSync(join(dir, f)).length, sha256: shaFile(join(dir, f)) };
      }
    }
  }
  const fp = {
    schema: 'r18-d05.model-runtime-fingerprints.v1',
    runnerCommit: args['runner-commit'] || null,
    sherpaOnnxNode: null,
    models,
  };
  if (args['runtime-dir']) {
    const pkg = join(args['runtime-dir'], 'node_modules', 'sherpa-onnx-node', 'package.json');
    if (existsSync(pkg)) fp.sherpaOnnxNode = readJson(pkg).version;
  }
  writeFileSync(join(resultsDir, 'model-runtime-fingerprints.json'), JSON.stringify(fp, null, 2) + '\n');
}

console.log('packaged publishable evidence to', args.evidence);
