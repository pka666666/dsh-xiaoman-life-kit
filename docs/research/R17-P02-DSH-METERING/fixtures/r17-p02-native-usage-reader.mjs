// R17-P02-DSH-METERING isolated adapter prototype (read-only).
// Reuses the installed DSH native token meter (deriveTurnTokenUsage +
// tokenUsageProjectionDefinition) and the durable session event log.
// No product path, no writes during folding, no network, no model calls.
//
// Privacy: returned records contain only numeric counters, enums and
// truncated hashes. Message text, tool payloads, prompts, user/account ids
// and absolute paths never enter the records.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const BUCKETS = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'];
export const TURN_STATUS = ['provable', 'unknown'];
export const UNKNOWN_REASONS = [
  'incomplete-turn',
  'interrupted-turn',
  'empty-turn',
  'retry-attempt-without-usage',
  'assistant-without-usage',
  'no-assistant-attempt',
  'invalid-attempt-lifecycle',
  'invalid-or-contradictory-usage',
];

// ---------------------------------------------------------------- native meter
export async function loadNativeMeter({ dshRoot }) {
  if (!dshRoot) throw new Error('dshRoot is required');
  const pkgDir = path.join(dshRoot, 'node_modules', '@deepseek-ai', 'dsh-token-meter');
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  const base = pathToFileURL(path.join(pkgDir, 'lib', 'types') + path.sep).href;
  const [{ deriveTurnTokenUsage }, { tokenUsageProjectionDefinition }] = await Promise.all([
    import(base + 'client.js'),
    import(base + 'usage-projection.js'),
  ]);
  if (typeof deriveTurnTokenUsage !== 'function') throw new Error('native deriveTurnTokenUsage missing');
  if (!tokenUsageProjectionDefinition || tokenUsageProjectionDefinition.key !== 'tokenUsage') {
    throw new Error('native tokenUsage projection missing');
  }
  return {
    name: pkg.name,
    version: pkg.version,
    deriveTurnTokenUsage,
    tokenUsageProjectionDefinition,
  };
}

export function nativeFingerprint(native) {
  return {
    package: native.name,
    version: native.version,
    projectionKey: native.tokenUsageProjectionDefinition.key,
    projectionStateVersion: native.tokenUsageProjectionDefinition.stateVersion,
    projectionWireKeys: Object.keys(native.tokenUsageProjectionDefinition.wire.viewSchema.shape || {}),
  };
}

// --------------------------------------------------------------- session files
export function splitZstdFrames(buf) {
  const frames = [];
  let off = 0;
  while (off < buf.length) {
    if (buf[off] !== 0x28 || buf[off + 1] !== 0xb5 || buf[off + 2] !== 0x2f || buf[off + 3] !== 0xfd) {
      throw new Error('bad zstd magic at ' + off);
    }
    const start = off;
    off += 4;
    const fhd = buf[off++];
    const fcsFlag = fhd >> 6;
    const singleSegment = (fhd >> 5) & 1;
    const checksum = (fhd >> 2) & 1;
    const dictFlag = fhd & 3;
    if (!singleSegment) off += 1;
    off += [0, 1, 2, 4][dictFlag];
    off += [singleSegment ? 1 : 0, 2, 4, 8][fcsFlag];
    while (true) {
      const h = buf[off] | (buf[off + 1] << 8) | (buf[off + 2] << 16);
      off += 3;
      const last = h & 1;
      const type = (h >> 1) & 3;
      const size = h >> 3;
      if (type === 0 || type === 2) off += size;
      else if (type === 1) off += 1;
      else throw new Error('reserved zstd block type');
      if (last) break;
    }
    if (checksum) off += 4;
    if (off > buf.length) throw new Error('truncated zstd frame');
    frames.push(buf.subarray(start, off));
  }
  return frames;
}

export function decodeSessionBuffer(buf) {
  const isZstd = buf.length >= 4 && buf[0] === 0x28 && buf[1] === 0xb5 && buf[2] === 0x2f && buf[3] === 0xfd;
  let text;
  let frames = 0;
  if (isZstd) {
    const list = splitZstdFrames(buf);
    frames = list.length;
    const parts = [];
    for (const f of list) parts.push(zlib.zstdDecompressSync(f).toString('utf8'));
    text = parts.join('');
  } else {
    text = buf.toString('utf8');
  }
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) throw new Error('empty session file');
  const header = JSON.parse(lines[0]);
  const events = [];
  for (let i = 1; i < lines.length; i++) {
    try {
      events.push(JSON.parse(lines[i]));
    } catch {
      // A crash can leave a torn tail line. Native persistence recovers the
      // committed prefix; mirror that: stop at the first unreadable line and
      // report it instead of inventing an event.
      return { header, events, encoding: isZstd ? 'zstd' : 'jsonl', frames, tornTail: true };
    }
  }
  return { header, events, encoding: isZstd ? 'zstd' : 'jsonl', frames, tornTail: false };
}

export function readSessionFile(file) {
  return decodeSessionBuffer(fs.readFileSync(file));
}

// ------------------------------------------------------------- usage helpers
export function lastUsageChunk(stream) {
  if (!Array.isArray(stream)) return undefined;
  for (let i = stream.length - 1; i >= 0; i--) {
    const rec = stream[i];
    if (rec && rec.type === 'chunk' && rec.chunk && rec.chunk.type === 'usage' && rec.chunk.usage) {
      return rec.chunk.usage;
    }
  }
  return undefined;
}

export function usageSampleOf(event) {
  const d = event && event.data;
  if (!d || typeof d !== 'object') return undefined;
  if (event.type === 'assistant/message') return d.usage !== undefined ? d.usage : lastUsageChunk(d.stream);
  if (event.type === 'assistant/attempt') return lastUsageChunk(d.stream);
  return undefined;
}

export function usageFromSample(sample) {
  if (!sample || typeof sample !== 'object') return null;
  const int = (v) => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : undefined);
  const input = int(sample.inputTokens);
  const output = int(sample.outputTokens);
  if (input === undefined || output === undefined) return null;
  const out = { uncachedInputTokens: input, outputTokens: output };
  const total = int(sample.totalTokens);
  const cr = int(sample.cacheReadTokens);
  const cw = int(sample.cacheWriteTokens);
  const rs = int(sample.reasoningTokens);
  out.totalTokens = total !== undefined ? total : (cr !== undefined && cw !== undefined ? input + output + cr + cw : undefined);
  if (cr !== undefined) out.cacheReadTokens = cr;
  if (cw !== undefined) out.cacheWriteTokens = cw;
  if (rs !== undefined) out.reasoningTokens = rs;
  return out;
}

export function emptyBuckets() {
  return { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
}

function addTo(acc, usage) {
  for (const k of BUCKETS) {
    const v = usage[k];
    if (v !== undefined) acc[k] += v;
  }
  if (usage.totalTokens !== undefined) acc.totalTokens = (acc.totalTokens || 0) + usage.totalTokens;
}

function classifyUnknown(slice, closed) {
  if (!closed) return 'incomplete-turn';
  if (!slice.some((e) => e.type === 'step/start')) return 'empty-turn';
  const attempts = slice.filter((e) => e.type === 'assistant/attempt');
  const messages = slice.filter((e) => e.type === 'assistant/message');
  const retries = slice.filter((e) => e.type === 'llm/retry').length;
  const missingAttempt = attempts.some((e) => usageSampleOf(e) === undefined);
  const missingMessage = messages.some((e) => usageSampleOf(e) === undefined);
  if (retries > 0) {
    if (missingAttempt || missingMessage) return 'retry-attempt-without-usage';
    return 'invalid-attempt-lifecycle';
  }
  if (missingAttempt || missingMessage) return 'assistant-without-usage';
  if (attempts.length === 0 && messages.length === 0) return 'no-assistant-attempt';
  return 'invalid-or-contradictory-usage';
}

function routeOf(event) {
  if (event.type !== 'assistant/message') return undefined;
  const src = event.data && event.data.message && event.data.message.source;
  if (!src || typeof src.provider !== 'string' || typeof src.model !== 'string') return undefined;
  if (src.provider.length === 0 || src.model.length === 0) return undefined;
  return { provider: src.provider, model: src.model };
}

function attemptStats(slice) {
  let attemptsWithUsage = 0;
  let attemptsWithoutUsage = 0;
  for (const e of slice) {
    if (e.type !== 'assistant/attempt' && e.type !== 'assistant/message') continue;
    if (usageSampleOf(e) === undefined) attemptsWithoutUsage++;
    else attemptsWithUsage++;
  }
  return { attemptsWithUsage, attemptsWithoutUsage };
}

function normalizeRoutes(routes) {
  if (!Array.isArray(routes)) return null;
  return routes
    .filter((r) => r && typeof r.provider === 'string' && typeof r.model === 'string')
    .map((r) => ({ provider: r.provider.slice(0, 48), model: r.model.slice(0, 64) }));
}

// ------------------------------------------------------------------- folding
/**
 * Fold one session's events with the installed native definitions.
 * Pure function: creates no files, opens no sockets, keeps no module state.
 * @returns a sanitized, content-free record.
 */
export function foldSession({ header, events, tornTail = false, native, sessionSalt = 'r17-p02' }) {
  const proj = native.tokenUsageProjectionDefinition;
  const derive = native.deriveTurnTokenUsage;
  let state = proj.init();
  let openTurn = null;
  const turns = [];
  const compaction = { count: 0, withUsage: 0, withoutUsage: 0, usage: emptyBuckets(), routes: [] };
  const auxiliary = { titleLlmRequests: 0, webSearchLlmRequests: 0, unknownBilling: 0 };
  const orphanUsage = { count: 0, buckets: emptyBuckets() };
  let turnStarted = 0;
  let turnEnded = 0;
  let retryEvents = 0;
  let retryStartedEvents = 0;

  const closeTurn = (endIdx, closed, endTurnNo, interrupted = false) => {
    const slice = events.slice(openTurn.startIdx, endIdx + 1);
    const st = attemptStats(slice);
    const r = closed ? derive(slice) : undefined;
    const row = {
      turn: openTurn.turn,
      status: r === undefined ? 'unknown' : 'provable',
      usage: null,
      routes: null,
      attemptsWithUsage: st.attemptsWithUsage,
      attemptsWithoutUsage: st.attemptsWithoutUsage,
      retries: slice.filter((e) => e.type === 'llm/retry').length,
      reason: null,
    };
    if (r === undefined) {
      row.reason = !closed ? (interrupted ? 'interrupted-turn' : 'incomplete-turn') : classifyUnknown(slice, true);
      if (row.reason === 'invalid-attempt-lifecycle' && typeof endTurnNo === 'number' && endTurnNo !== openTurn.turn) {
        row.reason = 'invalid-attempt-lifecycle';
      }
    } else {
      row.usage = {
        uncachedInputTokens: r.uncachedInputTokens,
        outputTokens: r.outputTokens,
        totalTokens: r.totalTokens,
      };
      if (r.cacheReadTokens !== undefined) row.usage.cacheReadTokens = r.cacheReadTokens;
      if (r.cacheWriteTokens !== undefined) row.usage.cacheWriteTokens = r.cacheWriteTokens;
      if (r.reasoningTokens !== undefined) row.usage.reasoningTokens = r.reasoningTokens;
      if (Array.isArray(r.routes)) row.routes = normalizeRoutes(r.routes);
    }
    turns.push(row);
    openTurn = null;
  };

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!ev || typeof ev.type !== 'string') continue;
    try {
      state = proj.apply(state, ev);
    } catch {
      // Native projection rejects malformed events; ignore them like a
      // tolerant replay and keep the last good state.
    }
    if (ev.type === 'turn/start') {
      turnStarted++;
      if (openTurn) closeTurn(i - 1, false, undefined, true);
      openTurn = { turn: ev.data && typeof ev.data.turn === 'number' ? ev.data.turn : null, startIdx: i };
    } else if (ev.type === 'turn/end') {
      turnEnded++;
      if (openTurn) closeTurn(i, true, ev.data ? ev.data.turn : undefined);
    } else if (ev.type === 'llm/retry') {
      retryEvents++;
    } else if (ev.type === 'llm/retry-started') {
      retryStartedEvents++;
    } else if (ev.type === 'compaction/summary') {
      compaction.count++;
      const u = usageFromSample(ev.data && ev.data.usage);
      if (u) {
        compaction.withUsage++;
        addTo(compaction.usage, u);
        const provider = ev.data.provider;
        const model = ev.data.model;
        if (typeof provider === 'string' && typeof model === 'string') {
          const key = provider + '\0' + model;
          if (!compaction.routes.some((x) => x.key === key)) {
            compaction.routes.push({ key, provider: provider.slice(0, 48), model: model.slice(0, 64) });
          }
        }
      } else {
        compaction.withoutUsage++;
      }
    } else if (ev.type === 'session/title-llm-request') {
      auxiliary.titleLlmRequests++;
    } else if (ev.type === 'web/deepseek-search-llm-request') {
      auxiliary.webSearchLlmRequests++;
    } else if ((ev.type === 'assistant/message' || ev.type === 'assistant/attempt') && !openTurn) {
      const sample = usageSampleOf(ev);
      const u = usageFromSample(sample);
      if (u) {
        orphanUsage.count++;
        addTo(orphanUsage.buckets, u);
      }
    }
  }
  if (openTurn) closeTurn(events.length - 1, false, undefined);

  const projection = emptyBuckets();
  const totals = (state && state.totals) || projection;
  for (const k of BUCKETS) projection[k] = typeof totals[k] === 'number' ? totals[k] : 0;

  const provable = turns.filter((t) => t.status === 'provable');
  const provableTotals = {
    turns: provable.length,
    uncachedInputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    cacheReadTokens: null,
    cacheWriteTokens: null,
    reasoningTokens: null,
    cacheReadTurns: 0,
    cacheWriteTurns: 0,
    reasoningTurns: 0,
  };
  for (const t of provable) {
    provableTotals.uncachedInputTokens += t.usage.uncachedInputTokens;
    provableTotals.outputTokens += t.usage.outputTokens;
    provableTotals.totalTokens += t.usage.totalTokens;
    if (t.usage.cacheReadTokens !== undefined) provableTotals.cacheReadTurns++;
    if (t.usage.cacheWriteTokens !== undefined) provableTotals.cacheWriteTurns++;
    if (t.usage.reasoningTokens !== undefined) provableTotals.reasoningTurns++;
  }
  const sumOptional = (key, presentTurns) => {
    if (provable.length === 0 || presentTurns !== provable.length) return null;
    let s = 0;
    for (const t of provable) s += t.usage[key];
    return s;
  };
  provableTotals.cacheReadTokens = sumOptional('cacheReadTokens', provableTotals.cacheReadTurns);
  provableTotals.cacheWriteTokens = sumOptional('cacheWriteTokens', provableTotals.cacheWriteTurns);
  provableTotals.reasoningTokens = sumOptional('reasoningTokens', provableTotals.reasoningTurns);

  const remainder = {}; // projection minus provable turn sums; never added to either
  for (const k of BUCKETS) remainder[k] = projection[k] - provableTotals[k];

  const unknownReasons = {};
  for (const t of turns) {
    if (t.status === 'unknown') unknownReasons[t.reason] = (unknownReasons[t.reason] || 0) + 1;
  }

  const idHash = crypto.createHash('sha256').update(sessionSalt + '\0' + String(header && header.id)).digest('hex').slice(0, 12);
  return {
    sessionKey: idHash,
    header: {
      version: typeof header.version === 'number' ? header.version : null,
      agentPreset: typeof header.agentPreset === 'string' ? header.agentPreset.slice(0, 48) : null,
      delegationDepth: typeof header.delegationDepth === 'number' ? header.delegationDepth : null,
      hasParent: typeof header.parentSession === 'string' && header.parentSession.length > 0,
      origin: typeof header.origin === 'string' ? header.origin.slice(0, 24) : null,
    },
    eventCount: events.length,
    tornTail,
    turnsStarted: turnStarted,
    turnsEnded: turnEnded,
    turns,
    incompleteTurns: turns.filter((t) => t.status === 'unknown' && (t.reason === 'incomplete-turn' || t.reason === 'interrupted-turn')).length,
    provableTurns: provable.length,
    unknownTurns: turns.length - provable.length,
    unknownReasons,
    retryEvents,
    retryStartedEvents,
    projection,
    provableTotals,
    remainder,
    compaction: {
      count: compaction.count,
      withUsage: compaction.withUsage,
      withoutUsage: compaction.withoutUsage,
      usage: compaction.usage,
      routes: compaction.routes.map(({ provider, model }) => ({ provider, model })),
    },
    auxiliary: { ...auxiliary, unknownBilling: auxiliary.titleLlmRequests + auxiliary.webSearchLlmRequests + compaction.withoutUsage },
    orphanUsage,
  };
}

// -------------------------------------------------------- thin consumer views
export function buildForegroundRows(record, { scope } = {}) {
  // QQ/Life foreground chat: per-turn rows only. Unknown turns stay unknown and
  // are never zero-filled or replaced by a projection delta.
  const rows = [];
  for (const t of record.turns) {
    if (t.status === 'provable') {
      rows.push({
        kind: 'turn-usage',
        scope: scope || 'session-turn',
        sessionKey: record.sessionKey,
        turn: t.turn,
        coverage: 'native-turn-attempts',
        usage: t.usage,
        routes: t.routes,
        retries: t.retries,
        cost: null,
        costStatus: 'price-not-provided-by-dsh',
      });
    } else {
      rows.push({
        kind: 'turn-usage-unknown',
        scope: scope || 'session-turn',
        sessionKey: record.sessionKey,
        turn: t.turn,
        coverage: 'native-turn-attempts',
        usage: null,
        reason: t.reason,
        cost: null,
        costStatus: 'unknown',
      });
    }
  }
  return rows;
}

export function summarizeTaskSession(record, { scope = 'qq-task' } = {}) {
  // Background /task session: provable subtotal plus explicit completeness.
  const provable = record.provableTurns;
  return {
    kind: 'task-session-usage',
    scope,
    sessionKey: record.sessionKey,
    complete: record.unknownTurns === 0 && record.incompleteTurns === 0 && record.tornTail === false,
    provableTurns: provable,
    unknownTurns: record.unknownTurns,
    unknownReasons: record.unknownReasons,
    provableSubtotal: {
      uncachedInputTokens: record.provableTotals.uncachedInputTokens,
      outputTokens: record.provableTotals.outputTokens,
      totalTokens: record.provableTotals.totalTokens,
      cacheReadTokens: record.provableTotals.cacheReadTokens,
      cacheWriteTokens: record.provableTotals.cacheWriteTokens,
    },
  };
}

export function lifeHostCallNativeGap() {
  // Life host-model-call calls ctx.llm.stream directly without an owning DSH
  // session, so no native session event or projection exists for them.
  return {
    kind: 'life-host-model-call',
    nativeDurableSource: false,
    reason: 'host-model-call invokes llm.stream without a session; DSH emits no durable session usage event',
    existingProducer: 'model-invocation-journal (overlay/dsh-dafeiyu-life) observes the stream usage chunk itself',
    recommendation: 'keep producer-observed rows tagged coverage=host-model-call; never merge with session turnovers, do not rebuild session ledger',
  };
}

/**
 * Scope admission for a live observer (QQ account/generation/session/agent).
 * Offline log reads cannot prove account generation; they are labelled so.
 */
export function admitsScope(expected, observed) {
  if (!expected || !observed) return false;
  if (observed.connected !== true) return false;
  if (typeof observed.account !== 'string' || observed.account.length === 0) return false;
  if (!Number.isSafeInteger(observed.generation)) return false;
  if (observed.account !== expected.account) return false;
  if (observed.generation !== expected.generation) return false;
  if (observed.session !== expected.session) return false;
  if (observed.agent !== expected.agent) return false;
  return true;
}

// ------------------------------------------------------------------ real scan
export function aggregateScan(records, { files, decodeErrors = 0, dshFingerprint, scannedAt, rootLabel = 'sessions' }) {
  const evTypes = {};
  const out = {
    task: 'R17-P02-DSH-METERING',
    generatedAt: scannedAt,
    source: { kind: 'dsh-durable-session-log', rootLabel, files, decodeErrors, mode: 'read-only, aggregate only, no session ids' },
    native: dshFingerprint,
    sessions: records.length,
    sessionKinds: { zstd: 0, jsonl: 0, tornTail: 0 },
    events: 0,
    eventTypes: {},
    turns: { started: 0, ended: 0, provable: 0, unknown: 0, incomplete: 0, unknownReasons: {}, retries: 0, retryStarted: 0 },
    attempts: { withUsage: 0, withoutUsage: 0 },
    provableTurnTotals: { uncachedInputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: null, cacheWriteTokens: null, reasoningTokens: null, cacheReadTurns: 0, cacheWriteTurns: 0, reasoningTurns: 0, turns: 0 },
    projectionTotals: emptyBuckets(),
    projectionMinusProvableTurns: emptyBuckets(),
    compaction: { count: 0, withUsage: 0, withoutUsage: 0, usage: emptyBuckets(), routes: [] },
    auxiliary: { titleLlmRequests: 0, webSearchLlmRequests: 0, unknownBilling: 0 },
    orphanUsage: { count: 0, buckets: emptyBuckets() },
    sessionsAllTurnsProvable: 0,
    sessionsWithUnknownTurns: 0,
    sessionsNoTurns: 0,
    sessionsProjectionEqualsProvableTurns: 0,
    sessionsProjectionDiffersFromProvableTurns: 0,
    sessionsWithRetry: 0,
    sessionsWithAuxiliaryOnly: 0,
    headerKinds: { agentPreset: {}, delegationDepth: {}, origin: {}, hasParent: 0 },
    allTurnsProvable: false,
    billingNote: 'provableTurnTotals covers complete turns only; projectionTotals is the native session fold (assistant/message+attempt); they must not be added together. Costs are not provided by DSH.',
  };
  const cacheSums = { cr: 0, cw: 0, rs: 0 };
  for (const r of records) {
    out.events += r.eventCount;
    if (r.header.agentPreset !== null) out.headerKinds.agentPreset[r.header.agentPreset] = (out.headerKinds.agentPreset[r.header.agentPreset] || 0) + 1;
    if (r.header.delegationDepth !== null) out.headerKinds.delegationDepth[r.header.delegationDepth] = (out.headerKinds.delegationDepth[r.header.delegationDepth] || 0) + 1;
    if (r.header.origin !== null) out.headerKinds.origin[r.header.origin] = (out.headerKinds.origin[r.header.origin] || 0) + 1;
    if (r.header.hasParent) out.headerKinds.hasParent++;
    if (r.tornTail) out.sessionKinds.tornTail++;
    out.turns.started += r.turnsStarted;
    out.turns.ended += r.turnsEnded;
    out.turns.provable += r.provableTurns;
    out.turns.unknown += r.unknownTurns;
    out.turns.incomplete += r.incompleteTurns;
    out.turns.retries += r.retryEvents;
    out.turns.retryStarted += r.retryStartedEvents;
    if (r.retryEvents > 0) out.sessionsWithRetry++;
    for (const [k, v] of Object.entries(r.unknownReasons)) out.turns.unknownReasons[k] = (out.turns.unknownReasons[k] || 0) + v;
    for (const t of r.turns) {
      out.attempts.withUsage += t.attemptsWithUsage;
      out.attempts.withoutUsage += t.attemptsWithoutUsage;
    }
    out.provableTurnTotals.turns += r.provableTurns;
    out.provableTurnTotals.uncachedInputTokens += r.provableTotals.uncachedInputTokens;
    out.provableTurnTotals.outputTokens += r.provableTotals.outputTokens;
    out.provableTurnTotals.totalTokens += r.provableTotals.totalTokens;
    out.provableTurnTotals.cacheReadTurns += r.provableTotals.cacheReadTurns;
    out.provableTurnTotals.cacheWriteTurns += r.provableTotals.cacheWriteTurns;
    out.provableTurnTotals.reasoningTurns += r.provableTotals.reasoningTurns;
    cacheSums.cr += r.provableTotals.cacheReadTokens || 0;
    cacheSums.cw += r.provableTotals.cacheWriteTokens || 0;
    cacheSums.rs += r.provableTotals.reasoningTokens || 0;
    for (const k of BUCKETS) {
      out.projectionTotals[k] += r.projection[k];
      out.projectionMinusProvableTurns[k] += r.remainder[k];
    }
    out.compaction.count += r.compaction.count;
    out.compaction.withUsage += r.compaction.withUsage;
    out.compaction.withoutUsage += r.compaction.withoutUsage;
    addTo(out.compaction.usage, r.compaction.usage);
    for (const rt of r.compaction.routes) {
      if (!out.compaction.routes.some((x) => x.provider === rt.provider && x.model === rt.model)) out.compaction.routes.push(rt);
    }
    out.auxiliary.titleLlmRequests += r.auxiliary.titleLlmRequests;
    out.auxiliary.webSearchLlmRequests += r.auxiliary.webSearchLlmRequests;
    out.auxiliary.unknownBilling += r.auxiliary.unknownBilling;
    out.orphanUsage.count += r.orphanUsage.count;
    addTo(out.orphanUsage.buckets, r.orphanUsage.buckets);
    if (r.turnsStarted === 0) out.sessionsNoTurns++;
    else if (r.unknownTurns === 0 && !r.tornTail) out.sessionsAllTurnsProvable++;
    else out.sessionsWithUnknownTurns++;
    const same = BUCKETS.every((k) => r.projection[k] === r.provableTotals[k]) && r.turnsStarted > 0 && r.unknownTurns === 0;
    if (r.turnsStarted > 0 && r.unknownTurns === 0) {
      if (same) out.sessionsProjectionEqualsProvableTurns++;
      else out.sessionsProjectionDiffersFromProvableTurns++;
    }
    if (r.turnsStarted === 0 && (r.auxiliary.titleLlmRequests > 0 || r.compaction.count > 0)) out.sessionsWithAuxiliaryOnly++;
  }
  if (out.provableTurnTotals.turns > 0 && out.provableTurnTotals.cacheReadTurns === out.provableTurnTotals.turns) out.provableTurnTotals.cacheReadTokens = cacheSums.cr;
  if (out.provableTurnTotals.turns > 0 && out.provableTurnTotals.cacheWriteTurns === out.provableTurnTotals.turns) out.provableTurnTotals.cacheWriteTokens = cacheSums.cw;
  if (out.provableTurnTotals.turns > 0 && out.provableTurnTotals.reasoningTurns === out.provableTurnTotals.turns) out.provableTurnTotals.reasoningTokens = cacheSums.rs;
  out.allTurnsProvable = out.turns.unknown === 0 && out.turns.incomplete === 0;
  return out;
}
