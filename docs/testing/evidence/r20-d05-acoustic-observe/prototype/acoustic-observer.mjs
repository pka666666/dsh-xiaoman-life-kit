#!/usr/bin/env node
// R20-D05-ACOUSTIC-OBSERVE standalone non-product prototype.
// Exploratory, one-shot, non-retained observation of suspected rain/wind.
// Music, water, speech, mechanical and other sounds always remain unknown.
//
// Design constraints enforced here:
//   - disabled by default; caller must explicitly pass --enable-exploratory / enabled:true
//   - reuses the pinned CED-Tiny int8 model, pinned AudioSet labels and
//     sherpa-onnx-node 1.13.8 already present on this Windows machine
//   - no training, no threshold tuning, no new runtime, no network, no downloads
//   - no file writes at runtime (only reads model/labels/runtime/audio; stdout/IPC only)
//   - produces no verified-acoustic artifact, proof, receipt, memory, share or archive state
//   - one bounded worker process per observation; cancel/close/timeout/failure waits for
//     worker exit before returning an unknown fallback result

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { fork } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, resolve, dirname } from 'node:path';
import { platform, arch } from 'node:os';
import { performance } from 'node:perf_hooks';

export const SCHEMA = 'r20.d05.acoustic-observe.v1';
export const PINNED = Object.freeze({
  candidateId: 'ced-tiny-int8',
  modelSha256: '73aa22e783115f6a4ae169b36089907e07d0fd44795595eddea9c1bfc74cc945',
  labelsSha256: 'cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429',
  runtimeVersion: '1.13.8',
  nativeRuntimeVersion: '1.13.8',
  sampleRate: 16000,
  windowSeconds: 10,
  hopSeconds: 5,
  threads: 1,
  labelCount: 527,
  rainThreshold: 0.05759272,
  windThreshold: 0.00100324,
  minAudioSeconds: 0.1,
  maxAudioSeconds: 120,
  defaultTimeoutMs: 5000,
});

export const CANDIDATE_LABELS = Object.freeze({
  rain: Object.freeze(['Rain', 'Raindrop', 'Rain on surface']),
  wind: Object.freeze(['Wind', 'Wind noise (microphone)', 'Rustling leaves']),
});

export const UNKNOWN_AXES = Object.freeze({
  music: 'unknown',
  water: 'unknown',
  speech: 'unknown',
  mechanical: 'unknown',
  other: 'unknown',
});

const NOTE = '仅疑似雨/风声为探索性观察；音乐、水声、语音、机械声及其他均保持未知；不构成可信声学证据，不写入记忆、分享队列或封存系统。';
const SCRIPT = fileURLToPath(import.meta.url);
const BASE_KEYS = Object.freeze(['schema', 'mode', 'productionEligible', 'retention', 'status', 'reason', 'candidates', 'unknown', 'windows', 'note']);
const ERROR_CODES = new Set([
  'audio-unreadable', 'audio-unsupported-sample-rate', 'audio-too-short', 'audio-too-long',
  'audio-invalid-samples', 'native-output-invalid', 'engine-failure', 'runtime-unavailable',
  'model-unavailable', 'model-integrity-failed', 'labels-unavailable', 'labels-integrity-failed',
  'labels-invalid', 'unsupported-platform', 'worker-exception',
]);

function round8(value) {
  return Number(Number(value).toFixed(8));
}

function baseResult() {
  return {
    schema: SCHEMA,
    mode: 'exploratory-non-retained',
    productionEligible: false,
    retention: 'none',
  };
}

function unknownResult(reason, windows = { planned: null, completed: 0 }) {
  return {
    ...baseResult(),
    status: 'unknown',
    reason,
    candidates: [],
    unknown: { ...UNKNOWN_AXES },
    windows,
    note: NOTE,
  };
}

function observedResult(rainScore, windScore, windows) {
  const candidates = [];
  if (rainScore >= PINNED.rainThreshold) {
    candidates.push({
      sound: 'rain',
      label: '疑似雨声（探索性观察）',
      tier: 'exploratory-suspect',
      confirmed: false,
      score: round8(rainScore),
      frozenThreshold: PINNED.rainThreshold,
    });
  }
  if (windScore >= PINNED.windThreshold) {
    candidates.push({
      sound: 'wind',
      label: '疑似风声（探索性观察）',
      tier: 'exploratory-suspect',
      confirmed: false,
      score: round8(windScore),
      frozenThreshold: PINNED.windThreshold,
    });
  }
  return {
    ...baseResult(),
    status: candidates.length ? 'exploratory-observation' : 'unknown',
    reason: candidates.length ? null : 'no-exploratory-candidate',
    candidates,
    unknown: { ...UNKNOWN_AXES },
    windows: { planned: windows.planned, completed: windows.completed },
    note: NOTE,
  };
}

function sha256File(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'EPERM';
  }
}

function classifyInputPath(inputPath) {
  if (typeof inputPath !== 'string' || !inputPath.trim()) return 'invalid-input';
  let stat;
  try {
    stat = statSync(inputPath);
  } catch {
    return 'input-missing';
  }
  if (!stat.isFile()) return 'input-not-file';
  return null;
}

function preflightEngine(options) {
  if (platform() !== 'win32' || arch() !== 'x64') return { ok: false, reason: 'unsupported-platform' };
  if (typeof options.runtimeDir !== 'string' || !options.runtimeDir) return { ok: false, reason: 'runtime-unavailable' };
  const runtimeRoot = resolve(options.runtimeDir);
  try {
    const runtimePkg = JSON.parse(readFileSync(join(runtimeRoot, 'node_modules', 'sherpa-onnx-node', 'package.json'), 'utf8'));
    const nativePkg = JSON.parse(readFileSync(join(runtimeRoot, 'node_modules', 'sherpa-onnx-win-x64', 'package.json'), 'utf8'));
    if (runtimePkg.name !== 'sherpa-onnx-node' || runtimePkg.version !== PINNED.runtimeVersion) {
      return { ok: false, reason: 'runtime-unavailable' };
    }
    if (nativePkg.name !== 'sherpa-onnx-win-x64' || nativePkg.version !== PINNED.nativeRuntimeVersion) {
      return { ok: false, reason: 'runtime-unavailable' };
    }
  } catch {
    return { ok: false, reason: 'runtime-unavailable' };
  }
  const modelPath = options.modelPath || (typeof options.modelDir === 'string' && options.modelDir
    ? join(resolve(options.modelDir), 'model.int8.onnx') : null);
  const labelsPath = options.labelsPath || (typeof options.modelDir === 'string' && options.modelDir
    ? join(resolve(options.modelDir), 'class_labels_indices.csv') : null);
  if (!modelPath || !existsSync(modelPath)) return { ok: false, reason: 'model-unavailable' };
  if (!labelsPath || !existsSync(labelsPath)) return { ok: false, reason: 'labels-unavailable' };
  let modelHash;
  let labelsHash;
  try {
    modelHash = sha256File(modelPath);
    labelsHash = sha256File(labelsPath);
  } catch {
    return { ok: false, reason: 'model-unavailable' };
  }
  if (modelHash !== PINNED.modelSha256) return { ok: false, reason: 'model-integrity-failed' };
  if (labelsHash !== PINNED.labelsSha256) return { ok: false, reason: 'labels-integrity-failed' };
  return { ok: true, runtimeRoot, modelPath: resolve(modelPath), labelsPath: resolve(labelsPath) };
}

function planWindows(totalSamples) {
  const size = Math.round(PINNED.windowSeconds * PINNED.sampleRate);
  const hop = Math.floor(size / 2);
  const windows = [];
  if (totalSamples <= size) return [{ start: 0, end: totalSamples, partial: totalSamples < size }];
  for (let start = 0; start + size <= totalSamples; start += hop) {
    windows.push({ start, end: start + size, partial: false });
  }
  const last = windows[windows.length - 1];
  if (last.end < totalSamples) windows.push({ start: totalSamples - size, end: totalSamples, partial: false, tailOverlap: true });
  return windows;
}

function parseCsvLine(line) {
  const fields = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"' && quoted && line[i + 1] === '"') {
      field += '"';
      i += 1;
    } else if (ch === '"') {
      quoted = !quoted;
    } else if (ch === ',' && !quoted) {
      fields.push(field);
      field = '';
    } else {
      field += ch;
    }
  }
  fields.push(field);
  return fields;
}

function loadLabelIndex(labelsPath) {
  const text = readFileSync(labelsPath, 'utf8').replace(/^\uFEFF/, '');
  const lines = text.trim().split(/\r?\n/);
  if (!lines.length || lines[0].trim() !== 'index,mid,display_name') throw new Error('labels-invalid');
  const rows = lines.slice(1).map(parseCsvLine);
  if (rows.length !== PINNED.labelCount) throw new Error('labels-invalid');
  const names = new Array(PINNED.labelCount);
  const idxByName = new Map();
  const seenIdx = new Set();
  const seenMid = new Set();
  for (const fields of rows) {
    if (fields.length !== 3) throw new Error('labels-invalid');
    const idx = Number(fields[0].trim());
    const mid = fields[1].trim();
    const name = fields[2].trim();
    if (!Number.isInteger(idx) || idx < 0 || idx >= PINNED.labelCount || seenIdx.has(idx) || !mid || !name || seenMid.has(mid) || idxByName.has(name)) {
      throw new Error('labels-invalid');
    }
    seenIdx.add(idx);
    seenMid.add(mid);
    names[idx] = name;
    idxByName.set(name, idx);
  }
  for (let i = 0; i < PINNED.labelCount; i += 1) {
    if (typeof names[i] !== 'string') throw new Error('labels-invalid');
  }
  for (const group of Object.values(CANDIDATE_LABELS)) {
    for (const label of group) {
      if (!idxByName.has(label)) throw new Error('labels-invalid');
    }
  }
  return { names, idxByName };
}

function validateEvents(events, labelIndex) {
  if (!Array.isArray(events) || events.length !== PINNED.labelCount) throw new Error('native-output-invalid');
  const byIndex = new Array(PINNED.labelCount);
  const seenIdx = new Set();
  const seenNames = new Set();
  for (const event of events) {
    if (!event || typeof event.name !== 'string' || !event.name) throw new Error('native-output-invalid');
    const prob = event.prob;
    if (typeof prob !== 'number' || !Number.isFinite(prob) || prob < -1e-6 || prob > 1.000001) throw new Error('native-output-invalid');
    const idx = Number(event.index);
    if (!Number.isInteger(idx) || idx < 0 || idx >= PINNED.labelCount || seenIdx.has(idx) || seenNames.has(event.name)) {
      throw new Error('native-output-invalid');
    }
    if (event.name !== labelIndex.names[idx]) throw new Error('native-output-invalid');
    seenIdx.add(idx);
    seenNames.add(event.name);
    byIndex[idx] = Number(prob.toFixed(8));
  }
  for (let i = 0; i < PINNED.labelCount; i += 1) {
    if (typeof byIndex[i] !== 'number') throw new Error('native-output-invalid');
  }
  return byIndex;
}

function groupScore(byIndex, labelIndex, group) {
  let max = -Infinity;
  for (const label of CANDIDATE_LABELS[group]) {
    const value = byIndex[labelIndex.idxByName.get(label)];
    if (value > max) max = value;
  }
  return round8(max);
}

function sendIpc(message) {
  return new Promise((resolveSend) => {
    if (!process.connected) {
      resolveSend(false);
      return;
    }
    process.send(message, (error) => resolveSend(!error));
  });
}

async function runWorkerMain(encodedJob) {
  let job;
  try {
    job = JSON.parse(Buffer.from(String(encodedJob || ''), 'base64').toString('utf8'));
  } catch {
    process.exit(2);
  }
  let cancelled = false;
  let controlResolver = null;
  let doneResolver = null;
  process.on('message', (message) => {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'cancel') {
      cancelled = true;
      if (controlResolver) {
        const fn = controlResolver;
        controlResolver = null;
        fn('cancel');
      }
    } else if (message.type === 'continue') {
      if (controlResolver) {
        const fn = controlResolver;
        controlResolver = null;
        fn('continue');
      }
    } else if (message.type === 'done') {
      if (doneResolver) doneResolver('done');
    }
  });
  process.on('disconnect', () => {
    cancelled = true;
    if (controlResolver) {
      const fn = controlResolver;
      controlResolver = null;
      fn('cancel');
    }
    if (doneResolver) doneResolver('disconnect');
  });

  const waitControl = () => {
    if (cancelled) return Promise.resolve('cancel');
    return new Promise((res) => {
      controlResolver = res;
    });
  };
  const waitForDone = () => new Promise((res) => {
    const timer = setTimeout(() => {
      doneResolver = null;
      res('ack-timeout');
    }, 1500);
    doneResolver = (value) => {
      clearTimeout(timer);
      doneResolver = null;
      res(value);
    };
  });
  const finish = async (message, exitCode) => {
    await sendIpc(message);
    await waitForDone();
    if (process.connected) {
      try { process.disconnect(); } catch { /* ignore */ }
    }
    process.exit(exitCode);
  };
  const fail = async (code) => {
    const safeCode = ERROR_CODES.has(code) ? code : 'worker-exception';
    await finish({ type: 'error', code: safeCode }, 1);
  };

  try {
    if (!job || typeof job !== 'object') return fail('worker-exception');
    const preflight = preflightEngine({
      runtimeDir: job.runtimeDir,
      modelPath: job.modelPath,
      labelsPath: job.labelsPath,
    });
    if (!preflight.ok) return fail(preflight.reason);

    let labelIndex;
    try {
      labelIndex = loadLabelIndex(preflight.labelsPath);
    } catch {
      return fail('labels-invalid');
    }

    let sherpa;
    try {
      const localRequire = createRequire(join(preflight.runtimeRoot, 'package.json'));
      sherpa = localRequire('sherpa-onnx-node');
    } catch {
      return fail('runtime-unavailable');
    }

    let wave;
    try {
      wave = sherpa.readWave(job.inputPath);
    } catch {
      return fail('audio-unreadable');
    }
    if (!wave || typeof wave.sampleRate !== 'number' || wave.sampleRate !== PINNED.sampleRate) {
      return fail('audio-unsupported-sample-rate');
    }
    if (!wave.samples || typeof wave.samples.length !== 'number' || wave.samples.length < Math.round(PINNED.minAudioSeconds * PINNED.sampleRate)) {
      return fail('audio-too-short');
    }
    if (wave.samples.length > PINNED.maxAudioSeconds * PINNED.sampleRate) {
      return fail('audio-too-long');
    }
    for (let i = 0; i < wave.samples.length; i += 1) {
      if (!Number.isFinite(wave.samples[i])) return fail('audio-invalid-samples');
    }
    const windows = planWindows(wave.samples.length);

    const loadStarted = performance.now();
    let tagger;
    try {
      tagger = new sherpa.AudioTagging({
        model: { ced: preflight.modelPath, numThreads: PINNED.threads, debug: false },
        labels: preflight.labelsPath,
      });
    } catch {
      return fail('engine-failure');
    }
    const loadMs = performance.now() - loadStarted;

    let maxRain = -Infinity;
    let maxWind = -Infinity;
    let computeMsTotal = 0;
    let completed = 0;

    for (let index = 0; index < windows.length; index += 1) {
      if (cancelled) {
        return finish({ type: 'cancelled', windowsCompleted: completed, plannedWindows: windows.length }, 0);
      }
      const w = windows[index];
      const slice = w.start === 0 && w.end === wave.samples.length ? wave.samples : wave.samples.slice(w.start, w.end);
      const computeStarted = performance.now();
      let events;
      try {
        const stream = tagger.createStream();
        stream.acceptWaveform({ sampleRate: PINNED.sampleRate, samples: slice });
        events = tagger.compute(stream, PINNED.labelCount);
      } catch {
        return fail('engine-failure');
      }
      const computeMs = performance.now() - computeStarted;
      computeMsTotal += computeMs;
      let byIndex;
      try {
        byIndex = validateEvents(events, labelIndex);
      } catch {
        return fail('native-output-invalid');
      }
      const rainScore = groupScore(byIndex, labelIndex, 'rain');
      const windScore = groupScore(byIndex, labelIndex, 'wind');
      if (rainScore > maxRain) maxRain = rainScore;
      if (windScore > maxWind) maxWind = windScore;
      completed = index + 1;

      await sendIpc({ type: 'window', index, planned: windows.length });
      if (index < windows.length - 1) {
        const control = await waitControl();
        if (control !== 'continue') {
          return finish({ type: 'cancelled', windowsCompleted: completed, plannedWindows: windows.length }, 0);
        }
      }
    }

    const resource = process.resourceUsage();
    return finish({
      type: 'result',
      plannedWindows: windows.length,
      windowsCompleted: completed,
      maxRainScore: round8(maxRain),
      maxWindScore: round8(maxWind),
      resource: {
        peakRssMiB: Number((resource.maxRSS / 1024).toFixed(2)),
        loadMs: Number(loadMs.toFixed(2)),
        computeMs: Number(computeMsTotal.toFixed(2)),
        windowsCompleted: completed,
      },
    }, 0);
  } catch {
    return fail('worker-exception');
  }
}

function validateFinalResult(message) {
  if (!message || message.type !== 'result') return null;
  if (!Number.isInteger(message.plannedWindows) || message.plannedWindows < 1 || message.plannedWindows > 16) return null;
  if (!Number.isInteger(message.windowsCompleted) || message.windowsCompleted !== message.plannedWindows) return null;
  for (const key of ['maxRainScore', 'maxWindScore']) {
    const value = message[key];
    if (typeof value !== 'number' || !Number.isFinite(value) || value < -1e-6 || value > 1.000001) return null;
  }
  return {
    planned: message.plannedWindows,
    completed: message.windowsCompleted,
    rain: message.maxRainScore,
    wind: message.maxWindScore,
  };
}

export class ExploratoryAcousticObserver {
  constructor(options = {}) {
    this.enabled = options.enabled === true;
    this.modelDir = typeof options.modelDir === 'string' ? options.modelDir : null;
    this.runtimeDir = typeof options.runtimeDir === 'string' ? options.runtimeDir : null;
    this.modelPath = typeof options.modelPath === 'string' ? options.modelPath : null;
    this.labelsPath = typeof options.labelsPath === 'string' ? options.labelsPath : null;
    this.timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs >= 1
      ? Math.min(Math.floor(options.timeoutMs), 60000)
      : PINNED.defaultTimeoutMs;
    this.closed = false;
    this._active = null;
    this._livingPids = new Set();
    this._stats = { spawnedWorkers: 0, exitedWorkers: 0 };
    this._lastWorker = null;
  }

  diagnostics() {
    const living = [...this._livingPids].filter((pid) => isPidAlive(pid)).length;
    return {
      enabled: this.enabled,
      closed: this.closed,
      activeWorkers: this._active ? 1 : 0,
      spawnedWorkers: this._stats.spawnedWorkers,
      exitedWorkers: this._stats.exitedWorkers,
      livingWorkerCount: living,
      lastWorker: this._lastWorker ? { ...this._lastWorker } : null,
    };
  }

  async observeFile(inputPath, options = {}) {
    if (!this.enabled) return unknownResult('disabled-by-default');
    if (this.closed) return unknownResult('engine-closed');
    const signal = options.signal;
    if (signal && signal.aborted) return unknownResult('cancelled');
    const pathError = classifyInputPath(inputPath);
    if (pathError) return unknownResult(pathError);
    if (this._active) return unknownResult('busy');
    const preflight = preflightEngine({
      runtimeDir: this.runtimeDir,
      modelDir: this.modelDir,
      modelPath: this.modelPath,
      labelsPath: this.labelsPath,
    });
    if (!preflight.ok) return unknownResult(preflight.reason);
    if (this.closed) return unknownResult('engine-closed');
    if (signal && signal.aborted) return unknownResult('cancelled');
    if (this._active) return unknownResult('busy');
    return this._runWorker({
      inputPath: resolve(inputPath),
      preflight,
      onProgress: typeof options.onProgress === 'function' ? options.onProgress : null,
      signal,
    });
  }

  _runWorker({ inputPath, preflight, onProgress, signal }) {
    const startedAt = performance.now();
    const job = {
      inputPath,
      runtimeDir: preflight.runtimeRoot,
      modelPath: preflight.modelPath,
      labelsPath: preflight.labelsPath,
    };
    const encoded = Buffer.from(JSON.stringify(job), 'utf8').toString('base64');
    let child;
    try {
      child = fork(SCRIPT, ['--worker', encoded], {
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        windowsHide: true,
        env: process.env,
      });
    } catch {
      return Promise.resolve(unknownResult('worker-spawn-failed'));
    }

    const pid = child.pid;
    this._stats.spawnedWorkers += 1;
    this._livingPids.add(pid);

    return new Promise((resolveResult) => {
      let finalMessage = null;
      let protocolError = false;
      let exitInfo = null;
      let settled = false;
      let plannedWindows = null;
      let completedWindows = 0;
      let killTimer = null;
      let timeoutTimer = null;

      const active = {
        pid,
        closeRequested: false,
        abortReason: null,
        timedOut: false,
        forcedKill: false,
        cancelSent: false,
        done: null,
      };
      let resolveDone;
      active.done = new Promise((r) => { resolveDone = r; });
      this._active = active;

      const send = (message) => {
        if (!child.connected) return false;
        try {
          child.send(message, () => {});
          return true;
        } catch {
          return false;
        }
      };

      const requestStop = (reason) => {
        if (!active.abortReason) active.abortReason = reason;
        if (!active.cancelSent) {
          active.cancelSent = true;
          send({ type: 'cancel' });
        }
        if (!killTimer) {
          killTimer = setTimeout(() => {
            if (!exitInfo) {
              active.forcedKill = true;
              try { child.kill('SIGKILL'); } catch { /* ignore */ }
            }
          }, 150);
        }
      };

      const onAbort = () => {
        if (settled) return;
        requestStop(this.closed ? 'engine-closed' : 'cancelled');
      };
      active.stop = (reason) => requestStop(reason);

      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      timeoutTimer = setTimeout(() => {
        if (settled) return;
        active.timedOut = true;
        requestStop('worker-timeout');
      }, this.timeoutMs);

      child.on('message', (message) => {
        if (settled || !message || typeof message !== 'object') {
          if (!settled) protocolError = true;
          return;
        }
        if (message.type === 'window') {
          if (!Number.isInteger(message.index) || !Number.isInteger(message.planned) || message.index < 0 || message.planned < 1) {
            protocolError = true;
            requestStop('cancelled');
            return;
          }
          plannedWindows = message.planned;
          if (message.index + 1 > completedWindows) completedWindows = message.index + 1;
          if (onProgress) {
            try {
              onProgress({ windowIndex: message.index, windowsPlanned: message.planned });
            } catch { /* callback errors do not change observation semantics */ }
          }
          if (this.closed || active.closeRequested) {
            requestStop('engine-closed');
          } else if (signal && signal.aborted) {
            requestStop('cancelled');
          } else if (active.timedOut) {
            requestStop('worker-timeout');
          } else if (active.abortReason) {
            requestStop(active.abortReason);
          } else {
            send({ type: 'continue' });
          }
          return;
        }
        if (message.type === 'result' || message.type === 'cancelled' || message.type === 'error') {
          finalMessage = message;
          if (!Number.isInteger(plannedWindows) && Number.isInteger(message.plannedWindows)) plannedWindows = message.plannedWindows;
          if (Number.isInteger(message.windowsCompleted) && message.windowsCompleted > completedWindows) completedWindows = message.windowsCompleted;
          send({ type: 'done' });
          return;
        }
        protocolError = true;
        requestStop('cancelled');
      });

      child.once('error', () => {
        if (!exitInfo && !settled) {
          protocolError = true;
          requestStop('cancelled');
          setTimeout(() => {
            if (!exitInfo) finish(null, null, true);
          }, 50);
        }
      });

      const finish = (code, exitSignal, fromError = false) => {
        if (settled) return;
        settled = true;
        exitInfo = { code, signal: exitSignal, fromError };
        clearTimeout(timeoutTimer);
        if (killTimer) clearTimeout(killTimer);
        if (signal) signal.removeEventListener('abort', onAbort);
        this._livingPids.delete(pid);
        this._stats.exitedWorkers += 1;
        if (this._active === active) this._active = null;

        let result;
        const windows = {
          planned: Number.isInteger(plannedWindows) ? plannedWindows : null,
          completed: Number.isInteger(completedWindows) ? completedWindows : 0,
        };
        if (active.timedOut) {
          result = unknownResult('worker-timeout', windows);
        } else if (active.closeRequested || active.abortReason === 'engine-closed' || (this.closed && active.abortReason === 'engine-closed')) {
          result = unknownResult('engine-closed', windows);
        } else if (active.abortReason === 'cancelled') {
          result = unknownResult('cancelled', windows);
        } else if (protocolError) {
          result = unknownResult('worker-protocol-error', windows);
        } else if (finalMessage?.type === 'error') {
          result = unknownResult(ERROR_CODES.has(finalMessage.code) ? finalMessage.code : 'engine-failure', windows);
        } else if (finalMessage?.type === 'cancelled') {
          result = unknownResult('cancelled', windows);
        } else if (finalMessage?.type === 'result') {
          const validated = validateFinalResult(finalMessage);
          if (!validated) {
            result = unknownResult('worker-protocol-error', windows);
          } else {
            result = observedResult(validated.rain, validated.wind, validated);
          }
        } else {
          result = unknownResult('worker-crashed', windows);
        }

        const resource = finalMessage?.type === 'result' && finalMessage.resource && typeof finalMessage.resource === 'object'
          ? finalMessage.resource : null;
        this._lastWorker = {
          exitConfirmed: !isPidAlive(pid),
          forcedKill: active.forcedKill,
          windowsCompleted: windows.completed,
          wallMs: Number((performance.now() - startedAt).toFixed(2)),
          peakRssMiB: resource && Number.isFinite(resource.peakRssMiB) ? resource.peakRssMiB : null,
          loadMs: resource && Number.isFinite(resource.loadMs) ? resource.loadMs : null,
          computeMs: resource && Number.isFinite(resource.computeMs) ? resource.computeMs : null,
        };
        resolveDone({ exited: true });
        resolveResult(result);
      };

      child.once('exit', (code, exitSignal) => finish(code, exitSignal, false));
    });
  }

  async close() {
    const alreadyClosed = this.closed;
    this.closed = true;
    const active = this._active;
    if (active) {
      active.closeRequested = true;
      active.stop('engine-closed');
      await active.done;
    }
    return { closed: true, alreadyClosed };
  }
}

function checkResultShape() {
  // Exposed for the test harness without loading native runtime.
  const sample = observedResult(0, 0, { planned: 1, completed: 1 });
  const keys = Object.keys(sample);
  const extra = keys.filter((key) => !BASE_KEYS.includes(key));
  return {
    ok: extra.length === 0 && sample.status === 'unknown' && sample.unknown.music === 'unknown',
    keys,
  };
}

export function inspectPrototypeContract() {
  return {
    schema: SCHEMA,
    pinned: { ...PINNED },
    unknownAxes: { ...UNKNOWN_AXES },
    shape: checkResultShape(),
    plan: {
      singleWindowFor10s: planWindows(PINNED.windowSeconds * PINNED.sampleRate).length,
      twoWindowsFor10sPlusTail: planWindows(PINNED.windowSeconds * PINNED.sampleRate + 48).length,
    },
  };
}

function parseCliArgs(argv) {
  const out = { enabled: false, modelDir: null, runtimeDir: null, input: null, timeoutMs: null };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--enable-exploratory') out.enabled = true;
    else if (token === '--help' || token === '-h') out.help = true;
    else if (token === '--model-dir' || token === '--runtime-dir' || token === '--input' || token === '--timeout-ms') {
      const value = argv[++i];
      if (typeof value !== 'string' || !value) throw new Error('invalid-arguments');
      if (token === '--model-dir') out.modelDir = value;
      else if (token === '--runtime-dir') out.runtimeDir = value;
      else if (token === '--input') out.input = value;
      else if (token === '--timeout-ms') {
        const parsed = Number(value);
        if (!Number.isFinite(parsed) || parsed < 1 || parsed > 60000) throw new Error('invalid-arguments');
        out.timeoutMs = Math.floor(parsed);
      }
    } else {
      throw new Error('invalid-arguments');
    }
  }
  return out;
}

const HELP = [
  'R20-D05-ACOUSTIC-OBSERVE exploratory non-retained acoustic prototype',
  'Usage:',
  '  node acoustic-observer.mjs --enable-exploratory --model-dir <dir> --runtime-dir <dir> --input <wav> [--timeout-ms <ms>]',
  'Without --enable-exploratory the prototype stays disabled and returns status=unknown; it does not touch model/runtime/audio.',
  'Output is one JSON object on stdout. The prototype never writes files, memory, share queues or archive state.',
].join('\n');

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === resolve(SCRIPT).toLowerCase()) {
  if (process.argv[2] === '--worker') {
    runWorkerMain(process.argv[3]);
  } else {
    (async () => {
      let args;
      try {
        args = parseCliArgs(process.argv.slice(2));
      } catch {
        process.stdout.write(JSON.stringify(unknownResult('invalid-arguments')) + '\n');
        process.exitCode = 2;
        return;
      }
      if (args.help) {
        process.stdout.write(HELP + '\n');
        return;
      }
      if (!args.enabled) {
        process.stdout.write(JSON.stringify(unknownResult('disabled-by-default')) + '\n');
        return;
      }
      const observer = new ExploratoryAcousticObserver({
        enabled: true,
        modelDir: args.modelDir,
        runtimeDir: args.runtimeDir,
        timeoutMs: args.timeoutMs ?? undefined,
      });
      try {
        const result = args.input ? await observer.observeFile(args.input) : unknownResult('invalid-input');
        process.stdout.write(JSON.stringify(result) + '\n');
      } finally {
        await observer.close();
      }
    })();
  }
}
