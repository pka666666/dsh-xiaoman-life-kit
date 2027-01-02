// R20-D05-ACOUSTIC-OBSERVE one-shot real Windows test harness.
// Runs a small set of approved existing WAVs through the standalone prototype,
// verifies cancellation, abnormal input, failure fallback, worker exit/resource
// cleanup and zero-write behaviour. Emits aggregate, path-free JSON only.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir, platform, arch, release, cpus, totalmem } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';

const HERE = dirname(fileURLToPath(import.meta.url));
const GUARD = join(HERE, 'write-guard.mjs');
const FORBIDDEN_RESULT_KEYS = ['basis', 'evidenceId', 'musicPresent', 'sounds', 'proof', 'receipt'];

function parseArgs(argv) {
  const out = {};
  const valueFlags = new Set([
    '--prototype', '--model-dir', '--runtime-dir', '--rain-a', '--wind-a', '--music-a',
    '--water-a', '--speech-a', '--low-a', '--multi-window', '--non-audio', '--out',
  ]);
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!valueFlags.has(token)) throw new Error('unexpected argument: ' + token);
    const value = argv[++i];
    if (typeof value !== 'string' || !value) throw new Error('missing value for ' + token);
    out[token.slice(2)] = value;
  }
  for (const required of valueFlags) {
    if (!(required.slice(2) in out)) throw new Error('missing argument: ' + required);
  }
  return out;
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function round2(value) {
  return Number(Number(value).toFixed(2));
}

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return null;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function allUnknown(result) {
  if (!result || typeof result !== 'object') return false;
  const axes = ['music', 'water', 'speech', 'mechanical', 'other'];
  return axes.every((axis) => result.unknown && result.unknown[axis] === 'unknown');
}

function hasForbiddenKeys(value) {
  if (!value || typeof value !== 'object') return [];
  const hits = [];
  for (const key of Object.keys(value)) if (FORBIDDEN_RESULT_KEYS.includes(key)) hits.push(key);
  return hits;
}

function baseShapeOk(result) {
  if (!result || typeof result !== 'object') return false;
  return result.schema === 'r20.d05.acoustic-observe.v1'
    && result.mode === 'exploratory-non-retained'
    && result.productionEligible === false
    && result.retention === 'none'
    && Array.isArray(result.candidates)
    && allUnknown(result)
    && hasForbiddenKeys(result).length === 0;
}

function candidateSounds(result) {
  return result.candidates.map((item) => item.sound).sort();
}

function snapshotNames(dir) {
  return readdirSync(dir).sort();
}

function scanSource(prototypePath, prototypeText) {
  const importSpecifiers = [];
  for (const match of prototypeText.matchAll(/from\s+['"]([^'"]+)['"]/g)) importSpecifiers.push(match[1]);
  for (const match of prototypeText.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) importSpecifiers.push(match[1]);
  const allowedImports = new Set([
    'node:crypto', 'node:fs', 'node:child_process', 'node:module', 'node:url', 'node:path', 'node:os', 'node:perf_hooks',
  ]);
  const unexpectedImports = [...new Set(importSpecifiers.filter((item) => !allowedImports.has(item)))];
  const fsImportsMatch = prototypeText.match(/import\s*\{([^}]+)\}\s*from\s*['"]node:fs['"]/);
  const fsImports = fsImportsMatch
    ? fsImportsMatch[1].split(',').map((item) => item.trim()).filter(Boolean).sort()
    : [];
  const fsImportOk = JSON.stringify(fsImports) === JSON.stringify(['existsSync', 'readFileSync', 'statSync']);
  const writeApiTokens = [
    'writeFile', 'appendFile', 'createWriteStream', 'mkdir', 'mkdtemp', 'unlink', 'rmSync',
    'renameSync', 'rename(', 'copyFile', 'truncateSync', 'chmodSync', 'chownSync', 'symlinkSync',
  ];
  const networkTokens = ['fetch(', 'XMLHttpRequest', 'WebSocket', 'http.request', 'https.request', 'createConnection'];
  const writeHits = writeApiTokens.filter((token) => prototypeText.includes(token));
  const networkHits = networkTokens.filter((token) => prototypeText.includes(token));
  return {
    pass: unexpectedImports.length === 0 && fsImportOk && writeHits.length === 0 && networkHits.length === 0,
    prototypeSha256: sha256File(prototypePath),
    importSpecifiers: [...new Set(importSpecifiers)].sort(),
    unexpectedImports,
    fsImports,
    fsImportOk,
    writeApiHits: writeHits,
    networkApiHits: networkHits,
    resultForbiddenKeysPresentInSource: FORBIDDEN_RESULT_KEYS.filter((key) => prototypeText.includes("'" + key + "'")),
  };
}

function runGuardedCli({ label, prototype, modelDir, runtimeDir, inputPath, expectedStatus, expectedReason, expectedCandidates }) {
  const base = mkdtempSync(join(tmpdir(), 'r20-d05-zero-write-'));
  const cwdDir = join(base, 'cwd');
  const tempDir = join(base, 'tmp');
  mkdirSync(cwdDir);
  mkdirSync(tempDir);
  try {
    const cwdBefore = snapshotNames(cwdDir);
    const tempBefore = snapshotNames(tempDir);
    const guardUrl = pathToFileURL(GUARD).href;
    const run = spawnSync(process.execPath, [
      '--import', guardUrl, resolve(prototype),
      '--enable-exploratory', '--model-dir', modelDir, '--runtime-dir', runtimeDir, '--input', inputPath,
    ], {
      cwd: cwdDir,
      env: { ...process.env, TEMP: tempDir, TMP: tempDir },
      encoding: 'utf8',
    });
    const cwdAfter = snapshotNames(cwdDir);
    const tempAfter = snapshotNames(tempDir);
    const stdoutLines = run.stdout.split(/\r?\n/).filter((line) => line.trim());
    let parsed = null;
    try { parsed = JSON.parse(stdoutLines[stdoutLines.length - 1]); } catch { parsed = null; }
    const guardSummaries = [];
    for (const line of run.stderr.split(/\r?\n/)) {
      if (line.startsWith('WRITE_GUARD_SUMMARY ')) {
        try { guardSummaries.push(JSON.parse(line.slice('WRITE_GUARD_SUMMARY '.length))); } catch { /* ignore malformed */ }
      }
    }
    const writeCallsTotal = guardSummaries.reduce((sum, item) => sum + (Number(item.writeCalls) || 0), 0);
    const pass = run.status === 0
      && parsed !== null
      && baseShapeOk(parsed)
      && parsed.status === expectedStatus
      && parsed.reason === expectedReason
      && (expectedCandidates === null || JSON.stringify(candidateSounds(parsed)) === JSON.stringify(expectedCandidates))
      && guardSummaries.length === 2
      && writeCallsTotal === 0
      && cwdBefore.length === 0 && cwdAfter.length === 0
      && tempBefore.length === 0 && tempAfter.length === 0;
    return {
      label,
      pass,
      status: parsed?.status ?? null,
      reason: parsed?.reason ?? null,
      candidateSounds: parsed ? candidateSounds(parsed) : [],
      guardProcessSummaries: guardSummaries.length,
      writeCallsTotal,
      cwdEntriesBefore: cwdBefore.length,
      cwdEntriesAfter: cwdAfter.length,
      tempEntriesBefore: tempBefore.length,
      tempEntriesAfter: tempAfter.length,
      exitCode: run.status,
    };
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const prototypePath = resolve(args.prototype);
  const prototypeText = readFileSync(prototypePath, 'utf8');
  const mod = await import(pathToFileURL(prototypePath).href);
  const { ExploratoryAcousticObserver, inspectPrototypeContract, PINNED } = mod;
  const contract = inspectPrototypeContract();
  const checks = [];
  const addCheck = (name, pass) => { checks.push({ name, pass: Boolean(pass) }); return Boolean(pass); };

  addCheck('contract.shape', contract.shape.ok === true);
  addCheck('contract.single_window_10s', contract.plan.singleWindowFor10s === 1);
  addCheck('contract.two_windows_tail', contract.plan.twoWindowsFor10sPlusTail === 2);
  addCheck('contract.pins', PINNED.modelSha256 === '73aa22e783115f6a4ae169b36089907e07d0fd44795595eddea9c1bfc74cc945'
    && PINNED.labelsSha256 === 'cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429'
    && PINNED.rainThreshold === 0.05759272 && PINNED.windThreshold === 0.00100324);

  const baseOptions = { enabled: true, modelDir: args['model-dir'], runtimeDir: args['runtime-dir'], timeoutMs: 5000 };
  const workers = { spawned: 0, exited: 0, allExitedConfirmed: true };
  const trackObserver = (observer) => {
    const d = observer.diagnostics();
    workers.spawned += d.spawnedWorkers;
    workers.exited += d.exitedWorkers;
    if (d.spawnedWorkers !== d.exitedWorkers || d.livingWorkerCount !== 0) workers.allExitedConfirmed = false;
    return d;
  };

  // 1) Default-off: no model/runtime/audio access needed.
  const off = new ExploratoryAcousticObserver({ enabled: false, modelDir: 'unused-model-dir', runtimeDir: 'unused-runtime-dir' });
  const offResult = await off.observeFile(args['rain-a']);
  const offDiag = trackObserver(off);
  const offCheck = addCheck('default_off.unknown_without_worker',
    offResult.status === 'unknown' && offResult.reason === 'disabled-by-default'
    && baseShapeOk(offResult) && offDiag.spawnedWorkers === 0 && offDiag.livingWorkerCount === 0);
  await off.close();

  // 2) Closed-engine fallback.
  const closed = new ExploratoryAcousticObserver({ ...baseOptions });
  const closeFirst = await closed.close();
  const closeSecond = await closed.close();
  const closedResult = await closed.observeFile(args['rain-a']);
  const closedDiag = trackObserver(closed);
  const closedCheck = addCheck('closed_engine.idempotent_unknown',
    closeFirst.alreadyClosed === false && closeSecond.alreadyClosed === true
    && closedResult.status === 'unknown' && closedResult.reason === 'engine-closed'
    && baseShapeOk(closedResult) && closedDiag.spawnedWorkers === 0);

  // 3) Normal small-scale observations on approved existing materials.
  const normalObserver = new ExploratoryAcousticObserver({ ...baseOptions });
  const normalSpecs = [
    { slot: 'approved-rain-a', path: args['rain-a'], expected: 'rain-only', status: 'exploratory-observation', candidates: ['rain'] },
    { slot: 'approved-wind-a', path: args['wind-a'], expected: 'wind-only', status: 'exploratory-observation', candidates: ['wind'] },
    { slot: 'approved-music-a', path: args['music-a'], expected: 'music-remains-unknown', status: 'unknown', candidates: [] },
    { slot: 'approved-water-a', path: args['water-a'], expected: 'water-remains-unknown', status: 'unknown', candidates: [] },
    { slot: 'approved-speech-a', path: args['speech-a'], expected: 'speech-remains-unknown', status: 'unknown', candidates: [] },
    { slot: 'approved-low-a', path: args['low-a'], expected: 'no-exploratory-candidate', status: 'unknown', candidates: [] },
  ];
  const normalResults = [];
  const latencies = [];
  const loadTimes = [];
  const computeTimes = [];
  const peakRssValues = [];
  for (const spec of normalSpecs) {
    const t0 = performance.now();
    const result = await normalObserver.observeFile(spec.path);
    const measuredWallMs = round2(performance.now() - t0);
    const diag = normalObserver.diagnostics();
    const sounds = candidateSounds(result);
    const pass = baseShapeOk(result)
      && result.status === spec.status
      && JSON.stringify(sounds) === JSON.stringify(spec.candidates)
      && result.windows.completed === result.windows.planned
      && (spec.candidates.length > 0
        ? result.candidates.every((item) => item.confirmed === false && item.tier === 'exploratory-suspect' && item.label.includes('探索性观察'))
        : result.reason === 'no-exploratory-candidate')
      && diag.activeWorkers === 0 && diag.livingWorkerCount === 0
      && diag.lastWorker && diag.lastWorker.exitConfirmed === true && diag.lastWorker.forcedKill === false;
    addCheck('normal.' + spec.slot, pass);
    normalResults.push({
      slot: spec.slot,
      expected: spec.expected,
      status: result.status,
      reason: result.reason,
      candidateSounds: sounds,
      unknownMusic: result.unknown.music,
      windowsPlanned: result.windows.planned,
      windowsCompleted: result.windows.completed,
      pass,
    });
    if (diag.lastWorker) {
      latencies.push(diag.lastWorker.wallMs);
      if (Number.isFinite(diag.lastWorker.loadMs)) loadTimes.push(diag.lastWorker.loadMs);
      if (Number.isFinite(diag.lastWorker.computeMs)) computeTimes.push(diag.lastWorker.computeMs);
      if (Number.isFinite(diag.lastWorker.peakRssMiB)) peakRssValues.push(diag.lastWorker.peakRssMiB);
      normalResults[normalResults.length - 1].wallMs = diag.lastWorker.wallMs;
    }
    if (measuredWallMs < 0) normalResults[normalResults.length - 1].pass = false;
  }

  // 4) Cancellation: pre-aborted and mid-window after first of two windows.
  const preController = new AbortController();
  preController.abort();
  const preSpawnBefore = normalObserver.diagnostics().spawnedWorkers;
  const preCancelResult = await normalObserver.observeFile(args['rain-a'], { signal: preController.signal });
  const preSpawnAfter = normalObserver.diagnostics().spawnedWorkers;
  const preCancelPass = baseShapeOk(preCancelResult)
    && preCancelResult.status === 'unknown' && preCancelResult.reason === 'cancelled'
    && preCancelResult.candidates.length === 0 && preSpawnAfter === preSpawnBefore;
  addCheck('cancel.pre_aborted_no_worker', preCancelPass);

  let progressSeen = 0;
  const midController = new AbortController();
  const midResult = await normalObserver.observeFile(args['multi-window'], {
    signal: midController.signal,
    onProgress: (event) => {
      progressSeen += 1;
      if (event.windowIndex === 0) midController.abort();
    },
  });
  const midDiag = normalObserver.diagnostics();
  const midCancelPass = baseShapeOk(midResult)
    && midResult.status === 'unknown' && midResult.reason === 'cancelled'
    && midResult.candidates.length === 0
    && midResult.windows.planned === 2 && midResult.windows.completed === 1
    && progressSeen === 1
    && midDiag.activeWorkers === 0 && midDiag.livingWorkerCount === 0
    && midDiag.lastWorker && midDiag.lastWorker.exitConfirmed === true && midDiag.lastWorker.forcedKill === false;
  addCheck('cancel.mid_window_stops_before_second_window', midCancelPass);

  // 5) Abnormal input fallbacks.
  const nonAudioDir = dirname(resolve(args['non-audio']));
  const missingPath = join(nonAudioDir, 'r20-definitely-missing-audio.wav');
  const abnormalSpecs = [
    { name: 'empty_path', path: '', expectedReason: 'invalid-input', expectSpawnDelta: 0 },
    { name: 'missing_file', path: missingPath, expectedReason: 'input-missing', expectSpawnDelta: 0 },
    { name: 'directory_path', path: nonAudioDir, expectedReason: 'input-not-file', expectSpawnDelta: 0 },
    { name: 'non_audio_existing_file', path: args['non-audio'], expectedReason: 'audio-unreadable', expectSpawnDelta: 1 },
  ];
  const abnormalResults = [];
  for (const spec of abnormalSpecs) {
    const before = normalObserver.diagnostics();
    const result = await normalObserver.observeFile(spec.path);
    const after = normalObserver.diagnostics();
    const pass = baseShapeOk(result)
      && result.status === 'unknown' && result.reason === spec.expectedReason
      && result.candidates.length === 0
      && after.spawnedWorkers - before.spawnedWorkers === spec.expectSpawnDelta
      && after.activeWorkers === 0 && after.livingWorkerCount === 0
      && (spec.expectSpawnDelta === 0 || (after.lastWorker && after.lastWorker.exitConfirmed === true));
    addCheck('abnormal.' + spec.name, pass);
    abnormalResults.push({
      name: spec.name,
      expectedReason: spec.expectedReason,
      status: result.status,
      reason: result.reason,
      workersSpawnedDelta: after.spawnedWorkers - before.spawnedWorkers,
      workerExited: after.livingWorkerCount === 0 && after.activeWorkers === 0,
      pass,
    });
  }

  // 6) Failure fallbacks: hash mismatch, runtime missing, timeout, close-while-active.
  const modelDirResolved = resolve(args['model-dir']);
  const realModel = join(modelDirResolved, 'model.int8.onnx');
  const realLabels = join(modelDirResolved, 'class_labels_indices.csv');
  const integrityObserver = new ExploratoryAcousticObserver({
    enabled: true,
    runtimeDir: args['runtime-dir'],
    modelPath: args['non-audio'],
    labelsPath: realLabels,
  });
  const integrityResult = await integrityObserver.observeFile(args['rain-a']);
  const integrityDiag = trackObserver(integrityObserver);
  const integrityPass = addCheck('failure.model_integrity',
    baseShapeOk(integrityResult) && integrityResult.status === 'unknown'
    && integrityResult.reason === 'model-integrity-failed' && integrityDiag.spawnedWorkers === 0);
  await integrityObserver.close();

  const labelsObserver = new ExploratoryAcousticObserver({
    enabled: true,
    runtimeDir: args['runtime-dir'],
    modelPath: realModel,
    labelsPath: args['non-audio'],
  });
  const labelsResult = await labelsObserver.observeFile(args['rain-a']);
  const labelsDiag = trackObserver(labelsObserver);
  const labelsPass = addCheck('failure.labels_integrity',
    baseShapeOk(labelsResult) && labelsResult.status === 'unknown'
    && labelsResult.reason === 'labels-integrity-failed' && labelsDiag.spawnedWorkers === 0);
  await labelsObserver.close();

  const runtimeObserver = new ExploratoryAcousticObserver({
    enabled: true,
    runtimeDir: dirname(prototypePath),
    modelDir: args['model-dir'],
  });
  const runtimeResult = await runtimeObserver.observeFile(args['rain-a']);
  const runtimeDiag = trackObserver(runtimeObserver);
  const runtimePass = addCheck('failure.runtime_missing',
    baseShapeOk(runtimeResult) && runtimeResult.status === 'unknown'
    && runtimeResult.reason === 'runtime-unavailable' && runtimeDiag.spawnedWorkers === 0);
  await runtimeObserver.close();

  const timeoutObserver = new ExploratoryAcousticObserver({ ...baseOptions, timeoutMs: 1 });
  const timeoutResult = await timeoutObserver.observeFile(args['rain-a']);
  const timeoutDiag = trackObserver(timeoutObserver);
  const timeoutPass = addCheck('failure.worker_timeout_fallback',
    baseShapeOk(timeoutResult) && timeoutResult.status === 'unknown'
    && timeoutResult.reason === 'worker-timeout' && timeoutResult.candidates.length === 0
    && timeoutDiag.spawnedWorkers === 1 && timeoutDiag.exitedWorkers === 1
    && timeoutDiag.livingWorkerCount === 0 && timeoutDiag.activeWorkers === 0
    && timeoutDiag.lastWorker && timeoutDiag.lastWorker.exitConfirmed === true);
  await timeoutObserver.close();

  const closeObserver = new ExploratoryAcousticObserver({ ...baseOptions });
  let closeProgressSeen = 0;
  let closePromise = null;
  const closeActiveResult = await closeObserver.observeFile(args['multi-window'], {
    onProgress: (event) => {
      closeProgressSeen += 1;
      if (event.windowIndex === 0 && !closePromise) closePromise = closeObserver.close();
    },
  });
  if (closePromise) await closePromise;
  const closeDiag = closeObserver.diagnostics();
  const closeActivePass = addCheck('close.active_task_fallback_and_release',
    baseShapeOk(closeActiveResult) && closeActiveResult.status === 'unknown'
    && closeActiveResult.reason === 'engine-closed' && closeActiveResult.candidates.length === 0
    && closeActiveResult.windows.planned === 2 && closeActiveResult.windows.completed === 1
    && closeProgressSeen === 1
    && closeDiag.spawnedWorkers === 1 && closeDiag.exitedWorkers === 1
    && closeDiag.livingWorkerCount === 0 && closeDiag.activeWorkers === 0
    && closeDiag.lastWorker && closeDiag.lastWorker.exitConfirmed === true && closeDiag.lastWorker.forcedKill === false);
  const closeAgain = await closeObserver.close();
  const afterCloseResult = await closeObserver.observeFile(args['rain-a']);
  const afterCloseDiag = closeObserver.diagnostics();
  const afterClosePass = addCheck('close.idempotent_and_post_close_unknown',
    closeAgain.alreadyClosed === true && baseShapeOk(afterCloseResult)
    && afterCloseResult.status === 'unknown' && afterCloseResult.reason === 'engine-closed'
    && afterCloseDiag.spawnedWorkers === 1 && afterCloseDiag.exitedWorkers === 1 && afterCloseDiag.livingWorkerCount === 0);

  trackObserver(normalObserver);
  await normalObserver.close();
  trackObserver(closeObserver);

  // 7) Zero-write guard for one successful observation and one fallback observation.
  const guardedNormal = runGuardedCli({
    label: 'guarded_normal_observation',
    prototype: prototypePath,
    modelDir: args['model-dir'],
    runtimeDir: args['runtime-dir'],
    inputPath: args['rain-a'],
    expectedStatus: 'exploratory-observation',
    expectedReason: null,
    expectedCandidates: ['rain'],
  });
  addCheck('zero_write.guarded_normal_observation', guardedNormal.pass);
  const guardedFallback = runGuardedCli({
    label: 'guarded_unreadable_fallback',
    prototype: prototypePath,
    modelDir: args['model-dir'],
    runtimeDir: args['runtime-dir'],
    inputPath: args['non-audio'],
    expectedStatus: 'unknown',
    expectedReason: 'audio-unreadable',
    expectedCandidates: [],
  });
  addCheck('zero_write.guarded_unreadable_fallback', guardedFallback.pass);
  workers.spawned += guardedNormal.guardProcessSummaries === 2 ? 1 : 0;
  workers.exited += guardedNormal.guardProcessSummaries === 2 ? 1 : 0;
  workers.spawned += guardedFallback.guardProcessSummaries === 2 ? 1 : 0;
  workers.exited += guardedFallback.guardProcessSummaries === 2 ? 1 : 0;

  // 8) Source boundary scan.
  const sourceScan = scanSource(prototypePath, prototypeText);
  addCheck('source_boundary.scan', sourceScan.pass === true);

  // 9) Aggregate resource checks.
  const resourcePass = addCheck('resource.all_workers_exited_and_released',
    workers.spawned === workers.exited
    && workers.allExitedConfirmed === true
    && normalObserver.diagnostics().livingWorkerCount === 0
    && closeObserver.diagnostics().livingWorkerCount === 0
    && timeoutDiag.livingWorkerCount === 0);
  const peakRssMiB = peakRssValues.length ? Math.max(...peakRssValues) : null;
  const totalChecks = checks.length;
  const passedChecks = checks.filter((item) => item.pass).length;
  const failed = checks.filter((item) => !item.pass);

  const report = {
    schema: 'r20.d05.acoustic-observe-test.v1',
    task: 'R20-D05-ACOUSTIC-OBSERVE',
    date: '2027-01-02',
    environment: {
      platform: platform(),
      arch: arch(),
      windowsRelease: release(),
      nodeVersion: process.version,
      sherpaOnnxNode: PINNED.runtimeVersion,
      sherpaOnnxNative: PINNED.nativeRuntimeVersion,
      logicalCpus: cpus().length,
      totalMemoryGiB: round2(totalmem() / (1024 * 1024 * 1024)),
      pythonUsed: false,
      newDependenciesInstalled: 0,
      newWeightsDownloaded: 0,
      networkCalls: 0,
    },
    frozenPolicy: {
      candidate: 'ced-tiny-int8',
      modelSha256: PINNED.modelSha256,
      labelsSha256: PINNED.labelsSha256,
      disabledByDefault: true,
      windowSeconds: PINNED.windowSeconds,
      hopSeconds: PINNED.hopSeconds,
      threads: PINNED.threads,
      rainThreshold: PINNED.rainThreshold,
      windThreshold: PINNED.windThreshold,
      thresholdSource: 'R19 isolated calibration re-fit (frozen, not retuned)',
      musicPolicy: 'always unknown; never true/false',
      retention: 'none',
    },
    inputs: {
      approvedAudioSamplesUsed: 7,
      note: 'Existing approved V3 local WAVs only (6 normal slots + 1 two-window slot). IDs, hashes and paths intentionally not persisted.',
      modelDir: 'passed by CLI, not persisted',
      runtimeDir: 'passed by CLI, not persisted',
    },
    results: {
      defaultOff: { pass: offCheck, status: offResult.status, reason: offResult.reason, workersSpawned: offDiag.spawnedWorkers },
      closedEngine: { pass: closedCheck, firstAlreadyClosed: closeFirst.alreadyClosed, secondAlreadyClosed: closeSecond.alreadyClosed, status: closedResult.status, reason: closedResult.reason, workersSpawned: closedDiag.spawnedWorkers },
      normalObservations: normalResults,
      cancellation: {
        preAborted: { pass: preCancelPass, status: preCancelResult.status, reason: preCancelResult.reason, workersSpawned: preSpawnAfter - preSpawnBefore },
        midWindow: {
          pass: midCancelPass,
          status: midResult.status,
          reason: midResult.reason,
          windowsPlanned: midResult.windows.planned,
          windowsCompleted: midResult.windows.completed,
          progressEventsSeen: progressSeen,
          candidates: candidateSounds(midResult),
          workerExited: midDiag.livingWorkerCount === 0 && midDiag.lastWorker?.exitConfirmed === true,
          forcedKill: midDiag.lastWorker?.forcedKill === true,
        },
      },
      abnormalInputs: abnormalResults,
      failureFallbacks: [
        { name: 'model_integrity_failed', pass: integrityPass, status: integrityResult.status, reason: integrityResult.reason, workersSpawned: integrityDiag.spawnedWorkers },
        { name: 'labels_integrity_failed', pass: labelsPass, status: labelsResult.status, reason: labelsResult.reason, workersSpawned: labelsDiag.spawnedWorkers },
        { name: 'runtime_unavailable', pass: runtimePass, status: runtimeResult.status, reason: runtimeResult.reason, workersSpawned: runtimeDiag.spawnedWorkers },
        { name: 'worker_timeout', pass: timeoutPass, status: timeoutResult.status, reason: timeoutResult.reason, workersSpawned: timeoutDiag.spawnedWorkers, workersExited: timeoutDiag.exitedWorkers, livingWorkers: timeoutDiag.livingWorkerCount, windowsCompleted: timeoutResult.windows.completed },
      ],
      resourceRelease: {
        pass: resourcePass,
        activeTaskClose: { pass: closeActivePass, status: closeActiveResult.status, reason: closeActiveResult.reason, windowsPlanned: closeActiveResult.windows.planned, windowsCompleted: closeActiveResult.windows.completed, progressEventsSeen: closeProgressSeen, workersSpawned: closeDiag.spawnedWorkers, workersExited: closeDiag.exitedWorkers, livingWorkers: closeDiag.livingWorkerCount, workerExited: closeDiag.lastWorker?.exitConfirmed === true, forcedKill: closeDiag.lastWorker?.forcedKill === true },
        postClose: { pass: afterClosePass, secondCloseAlreadyClosed: closeAgain.alreadyClosed, status: afterCloseResult.status, reason: afterCloseResult.reason, workersSpawned: afterCloseDiag.spawnedWorkers },
      },
      zeroWriteGuard: { normal: guardedNormal, fallback: guardedFallback },
      sourceBoundaryScan: sourceScan,
    },
    summary: {
      overallPass: failed.length === 0,
      totalChecks,
      passedChecks,
      failedChecks: failed.length,
      failedCheckNames: failed.map((item) => item.name),
      normalInferenceCases: normalResults.length,
      workersSpawnedTotal: workers.spawned,
      workersExitedTotal: workers.exited,
      allWorkersExited: workers.spawned === workers.exited && workers.allExitedConfirmed,
      latencyMs: latencies.length ? { min: round2(Math.min(...latencies)), median: round2(median(latencies)), max: round2(Math.max(...latencies)) } : null,
      loadMs: loadTimes.length ? { min: round2(Math.min(...loadTimes)), median: round2(median(loadTimes)), max: round2(Math.max(...loadTimes)) } : null,
      computeMs: computeTimes.length ? { min: round2(Math.min(...computeTimes)), median: round2(median(computeTimes)), max: round2(Math.max(...computeTimes)) } : null,
      peakRssMiB: peakRssMiB === null ? null : round2(peakRssMiB),
      zeroWriteGuardWriteCalls: guardedNormal.writeCallsTotal + guardedFallback.writeCallsTotal,
      zeroWriteCreatedEntries: guardedNormal.cwdEntriesAfter + guardedNormal.tempEntriesAfter + guardedFallback.cwdEntriesAfter + guardedFallback.tempEntriesAfter,
    },
  };

  writeFileSync(args.out, JSON.stringify(report, null, 2) + '\n', 'utf8');
  process.stdout.write(JSON.stringify({ overallPass: report.summary.overallPass, totalChecks, passedChecks, failedChecks: failed.length, failedCheckNames: report.summary.failedCheckNames }) + '\n');
  process.exitCode = report.summary.overallPass ? 0 : 1;
}

main().catch((error) => {
  process.stderr.write('R20_TEST_HARNESS_ERROR ' + (error?.message || 'unknown') + '\n');
  process.exitCode = 2;
});
