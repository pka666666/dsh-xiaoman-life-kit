#!/usr/bin/env node
// R17-P02-DSH-METERING isolated probe.
//   node r17-p02-native-usage-probe.mjs --dsh-root <DSH_INSTALL_ROOT> --selftest [--json out.json]
//   node r17-p02-native-usage-probe.mjs --dsh-root <DSH_INSTALL_ROOT> --sessions <DSH_HOME/sessions> [--json out.json]
// Read-only against DSH installation and session logs. --json only writes the
// explicit output path given by the caller.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  loadNativeMeter, nativeFingerprint, decodeSessionBuffer, readSessionFile, foldSession,
  buildForegroundRows, summarizeTaskSession, lifeHostCallNativeGap, admitsScope, aggregateScan,
  emptyBuckets, BUCKETS,
} from './r17-p02-native-usage-reader.mjs';

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) out[k] = true;
      else { out[k] = next; i++; }
    } else out._.push(a);
  }
  return out;
}

// ------------------------------------------------------------------ fixtures
const CANARY = 'CANARY_R17_P02_SENTINEL_DO_NOT_ECHO_7f3a9c';
const T0 = Date.UTC(2027, 0, 1, 0, 0, 0);
const SOURCE = { kind: 'assistant', provider: 'deepseek-account', model: 'deepseek-flash' };

const U = (input, output, cr = 0, cw = 0) => ({
  inputTokens: input, outputTokens: output, cacheReadTokens: cr, cacheWriteTokens: cw,
  totalTokens: input + output + cr + cw,
});
const U0 = (input, output) => ({ inputTokens: input, outputTokens: output, totalTokens: input + output });

function usageChunkRecord(usage) {
  return { type: 'chunk', chunk: { type: 'usage', usage } };
}

function makeBuilder(id, headerExtra = {}) {
  let seq = 0;
  const events = [];
  const push = (type, data) => {
    const ev = { type, seq: ++seq, time: new Date(T0 + seq * 1000).toISOString(), data };
    events.push(ev);
    return ev;
  };
  return {
    header: {
      type: 'session', version: 4, id, createdAt: new Date(T0).toISOString(), cwd: '<fixture>',
      isSeeded: false, delegationDepth: 0, agentPreset: 'standard', ...headerExtra,
    },
    events,
    raw: push,
    turnStart: (turn) => push('turn/start', { turn }),
    turnEnd: (turn, reason = 'completed') => push('turn/end', { turn, reason }),
    stepStart: (turn, step) => push('step/start', { turn, step }),
    stepEnd: (turn, step) => push('step/end', { turn, step }),
    retry: (turn, step, n = 1) => push('llm/retry', {
      retryId: `r-${turn}-${step}-${n}`, turn, step, provider: 'deepseek-account', mode: 'auto',
      policyKey: 'default', retry: n, maxRetries: 3, delayMs: 50, failure: { code: 'overloaded' },
    }),
    retryStarted: (turn, step, n = 1) => push('llm/retry-started', { retryId: `r-${turn}-${step}-${n}`, turn, step, retry: n }),
    message(turn, step, o = {}) {
      const stream = [];
      if (o.text !== undefined) stream.push({ type: 'text-chunks', text: o.text });
      if (o.reasoningText !== undefined) stream.push({ type: 'reasoning-chunks', text: o.reasoningText });
      if (o.streamUsage !== undefined) stream.push(usageChunkRecord(o.streamUsage));
      stream.push({ type: 'chunk', chunk: { type: 'finish' } });
      const data = {
        turn, step,
        message: {
          role: 'assistant', source: o.source || SOURCE,
          content: [{ type: 'text', text: o.text !== undefined ? o.text : 'reply' }],
        },
        stream,
      };
      if (o.usage !== undefined) data.usage = o.usage;
      return push('assistant/message', data);
    },
    attempt(turn, step, o = {}) {
      const stream = [];
      if (o.text !== undefined) stream.push({ type: 'text-chunks', text: o.text });
      if (o.streamUsage !== undefined) stream.push(usageChunkRecord(o.streamUsage));
      stream.push({ type: 'chunk', chunk: { type: 'finish' } });
      return push('assistant/attempt', { turn, step, stream });
    },
  };
}

function simpleStep(b, turn, step, o = {}) {
  b.stepStart(turn, step);
  b.message(turn, step, o);
  b.stepEnd(turn, step);
}

function linesOf(header, events) {
  return [JSON.stringify(header), ...events.map((e) => JSON.stringify(e))];
}

function encodeZstdFrames(lines, batch = 3) {
  const frames = [];
  for (let i = 0; i < lines.length; i += batch) {
    frames.push(zlib.zstdCompressSync(Buffer.from(lines.slice(i, i + batch).join('\n') + '\n', 'utf8')));
  }
  return Buffer.concat(frames);
}

function sumBuckets(records, pick) {
  const acc = emptyBuckets();
  acc.totalTokens = 0;
  for (const r of records) {
    const u = pick(r);
    if (!u) continue;
    for (const k of BUCKETS) if (u[k] !== undefined) acc[k] += u[k];
    if (u.totalTokens !== undefined) acc.totalTokens += u.totalTokens;
  }
  return acc;
}

// ------------------------------------------------------------------ selftest
function runSelftest(native) {
  const results = [];
  const check = (name, fn) => {
    try {
      const detail = fn();
      results.push({ name, status: 'PASS', detail: detail === undefined ? null : detail });
    } catch (err) {
      results.push({ name, status: 'FAIL', error: String(err && err.stack ? err.stack.split('\n').slice(0, 3).join(' | ') : err) });
    }
  };
  const canon = (v) => (Array.isArray(v) ? v.map(canon)
    : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
  const eq = (actual, expected, msg) => {
    const a = JSON.stringify(canon(actual));
    const e = JSON.stringify(canon(expected));
    if (a !== e) throw new Error(`${msg || 'equal'}: expected ${e} got ${a}`);
  };
  const ok = (cond, msg) => { if (!cond) throw new Error(msg || 'assertion failed'); };
  const fold = (b, opts = {}) => foldSession({ header: b.header, events: b.events, native, ...opts });

  check('native-imports-and-baseline', () => {
    const fp = nativeFingerprint(native);
    eq(fp.package, '@deepseek-ai/dsh-token-meter', 'package');
    eq(fp.version, '0.3.0-rc.5', 'installed version under test');
    eq(fp.projectionKey, 'tokenUsage', 'projection key');
    eq(fp.projectionStateVersion, 2, 'rc.5 projection stateVersion');
    eq(fp.projectionWireKeys, BUCKETS, 'wire keys');
    eq(typeof native.deriveTurnTokenUsage, 'function', 'derive fn');
    return fp;
  });

  check('T02-complete-turn-two-steps', () => {
    const b = makeBuilder('fixture-complete');
    b.turnStart(1);
    simpleStep(b, 1, 1, { usage: U(100, 20, 1000, 0), text: 'hello' });
    simpleStep(b, 1, 2, { streamUsage: U(200, 30, 2000, 0) }); // usage chunk only, no data.usage
    b.turnEnd(1);
    const r = fold(b);
    eq(r.turns.length, 1, 'turns');
    const t = r.turns[0];
    eq(t.status, 'provable', 'status');
    eq(t.usage, { uncachedInputTokens: 300, outputTokens: 50, cacheReadTokens: 3000, cacheWriteTokens: 0, totalTokens: 3350 }, 'usage');
    eq(t.routes, [{ provider: 'deepseek-account', model: 'deepseek-flash' }], 'routes');
    eq(t.attemptsWithUsage, 2, 'attemptsWithUsage');
    eq(t.attemptsWithoutUsage, 0, 'attemptsWithoutUsage');
    eq(r.projection, { uncachedInputTokens: 300, outputTokens: 50, cacheReadTokens: 3000, cacheWriteTokens: 0 }, 'projection');
    eq(r.remainder, { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, 'remainder');
    eq(r.provableTotals.reasoningTokens, null, 'reasoning missing on all attempts -> null');
    return { usage: t.usage, projection: r.projection, remainder: r.remainder };
  });

  check('T03-optional-cache-fields-only-when-all-attempts-report', () => {
    const b = makeBuilder('fixture-optional');
    b.turnStart(1);
    simpleStep(b, 1, 1, { usage: U0(50, 10) });
    b.turnEnd(1);
    const r = fold(b);
    const t = r.turns[0];
    eq(t.status, 'provable', 'status');
    ok(!('cacheReadTokens' in t.usage) && !('cacheWriteTokens' in t.usage), 'optional cache must be absent, not zero');
    eq(t.usage, { uncachedInputTokens: 50, outputTokens: 10, totalTokens: 60 }, 'usage');
    eq(r.provableTotals.cacheReadTokens, null, 'aggregate optional cache');
    eq(r.provableTotals.cacheReadTurns, 0, 'cacheReadTurns');
    eq(r.projection.cacheReadTokens, 0, 'projection normalizes missing cache to 0');
    return { usage: t.usage, projection: r.projection };
  });

  check('T04-retry-with-usage-on-both-attempts-is-provable', () => {
    const b = makeBuilder('fixture-retry-ok');
    b.turnStart(1);
    b.stepStart(1, 1);
    b.attempt(1, 1, { streamUsage: U(100, 5, 0, 0) });
    b.retry(1, 1, 1);
    b.retryStarted(1, 1, 1);
    b.message(1, 1, { usage: U(100, 8, 0, 0) });
    b.stepEnd(1, 1);
    b.turnEnd(1);
    const r = fold(b);
    const t = r.turns[0];
    eq(t.status, 'provable', 'status');
    eq(t.usage, { uncachedInputTokens: 200, outputTokens: 13, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 213 }, 'usage counts both attempts');
    eq(t.retries, 1, 'retries');
    eq(t.attemptsWithUsage, 2, 'attempts');
    eq(r.retryEvents, 1, 'retryEvents');
    eq(r.retryStartedEvents, 1, 'retryStartedEvents');
    eq(r.remainder, { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, 'remainder');
    eq(r.projection.uncachedInputTokens, 200, 'projection includes both attempts via retry-started slot reset');
    return { usage: t.usage, projection: r.projection };
  });

  check('T05-retry-attempt-without-usage-is-unknown-and-projection-not-ledger', () => {
    const b = makeBuilder('fixture-retry-missing');
    b.turnStart(1);
    b.stepStart(1, 1);
    b.attempt(1, 1, {}); // no usage chunk: matches real-world majority of assistant/attempt
    b.retry(1, 1, 1);
    b.retryStarted(1, 1, 1);
    b.message(1, 1, { usage: U(100, 8, 0, 0) });
    b.stepEnd(1, 1);
    b.turnEnd(1);
    const r = fold(b);
    const t = r.turns[0];
    eq(t.status, 'unknown', 'status');
    eq(t.usage, null, 'unknown usage must be null, never zero');
    eq(t.reason, 'retry-attempt-without-usage', 'reason');
    eq(t.attemptsWithUsage, 1, 'with');
    eq(t.attemptsWithoutUsage, 1, 'without');
    eq(r.projection, { uncachedInputTokens: 100, outputTokens: 8, cacheReadTokens: 0, cacheWriteTokens: 0 }, 'projection sees only reported settlement');
    eq(r.remainder, { uncachedInputTokens: 100, outputTokens: 8, cacheReadTokens: 0, cacheWriteTokens: 0 }, 'remainder');
    eq(r.provableTotals.totalTokens, 0, 'no provable usage');
    const rows = buildForegroundRows(r);
    eq(rows, [{ kind: 'turn-usage-unknown', scope: 'session-turn', sessionKey: r.sessionKey, turn: 1, coverage: 'native-turn-attempts', usage: null, reason: 'retry-attempt-without-usage', cost: null, costStatus: 'unknown' }], 'foreground row');
    return { reason: t.reason, projection: r.projection, provableTurns: r.provableTurns };
  });

  check('T06-message-without-usage-is-unknown', () => {
    const b = makeBuilder('fixture-msg-missing');
    b.turnStart(1);
    simpleStep(b, 1, 1, { text: 'no usage anywhere' });
    b.turnEnd(1);
    const r = fold(b);
    const t = r.turns[0];
    eq(t.status, 'unknown', 'status');
    eq(t.reason, 'assistant-without-usage', 'reason');
    eq(r.projection, { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, 'projection zero');
    eq(r.remainder, { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, 'remainder zero');
    ok(JSON.stringify(r).includes('"usage":null') || r.turns[0].usage === null, 'null usage');
    return { reason: t.reason };
  });

  check('T07-empty-turn-and-no-assistant-attempt', () => {
    const b = makeBuilder('fixture-empty');
    b.turnStart(1); b.turnEnd(1);
    b.turnStart(2); b.stepStart(2, 1); b.stepEnd(2, 1); b.turnEnd(2);
    const r = fold(b);
    eq(r.turns.map((t) => [t.turn, t.status, t.reason]), [
      [1, 'unknown', 'empty-turn'],
      [2, 'unknown', 'no-assistant-attempt'],
    ], 'reasons');
    eq(r.provableTurns, 0, 'provable');
    eq(r.unknownTurns, 2, 'unknown');
    return r.unknownReasons;
  });

  check('T08-incomplete-turn-crash-tail-and-torn-jsonl', () => {
    const b = makeBuilder('fixture-crash');
    b.turnStart(1);
    b.stepStart(1, 1);
    b.message(1, 1, { usage: U(400, 40, 0, 0) });
    // crash before step/end and turn/end
    const r = fold(b);
    const t = r.turns[0];
    eq(t.status, 'unknown', 'status');
    eq(t.reason, 'incomplete-turn', 'reason');
    eq(r.incompleteTurns, 1, 'incompleteTurns');
    eq(r.projection.uncachedInputTokens, 400, 'projection still counts durable sample');
    eq(r.remainder.uncachedInputTokens, 400, 'remainder');
    // torn tail line: native recovery keeps committed prefix and reports it
    const lines = linesOf(b.header, b.events);
    const torn = [...lines.slice(0, 2), lines[2].slice(0, 25)].join('\n') + '\n';
    const dec = decodeSessionBuffer(Buffer.from(torn, 'utf8'));
    eq(dec.tornTail, true, 'tornTail');
    eq(dec.events.length, 1, 'only complete committed events survive');
    const r2 = foldSession({ header: dec.header, events: dec.events, tornTail: dec.tornTail, native });
    eq(r2.turns[0].status, 'unknown', 'torn turn unknown');
    eq(r2.turns[0].reason, 'incomplete-turn', 'torn turn reason');
    return { turns: r.turns.map((x) => [x.status, x.reason]), tornTailEvents: dec.events.length };
  });

  check('T09-restart-recovery-closers-equivalence', () => {
    const b = makeBuilder('fixture-recovery');
    b.turnStart(1);
    b.stepStart(1, 1);
    b.message(1, 1, { usage: U(400, 40, 0, 0) });
    // native persistence appends synthetic closers on recovery: step/end, turn/end
    b.stepEnd(1, 1); b.turnEnd(1);
    const r = fold(b);
    eq(r.turns[0].status, 'provable', 'status after recovery closers');
    eq(r.turns[0].usage.uncachedInputTokens, 400, 'usage recovered');
    eq(r.remainder.uncachedInputTokens, 0, 'remainder cleared');
    // same events folded twice are identical (stateless derivation)
    eq(JSON.stringify(fold(b)), JSON.stringify(r), 'idempotent fold');
    return { restartedUsage: r.turns[0].usage };
  });

  check('T10-interrupted-turn-overlap-stays-unknown', () => {
    const b = makeBuilder('fixture-overlap');
    b.turnStart(1); b.stepStart(1, 1); b.message(1, 1, { usage: U(10, 1, 0, 0) });
    b.turnStart(2); b.stepStart(2, 1); b.message(2, 1, { usage: U(20, 2, 0, 0) }); b.stepEnd(2, 1); b.turnEnd(2);
    const r = fold(b);
    eq(r.turns.map((t) => [t.turn, t.status, t.reason]), [[1, 'unknown', 'interrupted-turn'], [2, 'provable', null]], 'turns');
    eq(r.provableTotals.totalTokens, 22, 'turn 2 only');
    eq(r.projection, { uncachedInputTokens: 30, outputTokens: 3, cacheReadTokens: 0, cacheWriteTokens: 0 }, 'projection includes both');
    eq(r.remainder.uncachedInputTokens, 10, 'remainder holds turn 1 sample');
    return { turns: r.turns.map((t) => [t.turn, t.status, t.reason]) };
  });

  check('T11-compaction-and-auxiliary-usage-are-separate-and-unknown-billing', () => {
    const b = makeBuilder('fixture-compaction');
    b.turnStart(1); simpleStep(b, 1, 1, { usage: U(100, 10, 0, 0) }); b.turnEnd(1);
    b.raw('compaction/summary', {
      compactionId: 'c1', summary: CANARY, rawOutput: CANARY, llmStreamCall: {}, shadowedRange: [1, 2],
      shadowedSeqs: [1, 2], shadowedTokenCount: 99, provider: 'deepseek-account', model: 'deepseek-flash',
      maxTokens: 1000, usage: U(5000, 300, 0, 0),
    });
    b.raw('compaction/summary', { compactionId: 'c2', summary: CANARY, provider: 'deepseek-account', model: 'deepseek-flash' });
    b.raw('session/title-llm-request', { titleProvider: 'deepseek-account', messageSeqs: [1], route: { provider: 'deepseek-account', model: 'deepseek-flash' }, system: CANARY, messages: [{ role: 'user', content: CANARY }], maxTokens: 64, reasoningEffort: 'low' });
    for (let i = 0; i < 3; i++) b.raw('web/deepseek-search-llm-request', { endpoint: '<fixture-endpoint>', apiVersion: 'v1', body: { query: CANARY } });
    const r = fold(b);
    eq(r.compaction.count, 2, 'compaction count');
    eq(r.compaction.withUsage, 1, 'compaction with usage');
    eq(r.compaction.withoutUsage, 1, 'compaction without usage');
    eq(r.compaction.usage, { uncachedInputTokens: 5000, outputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 5300 }, 'compaction usage');
    eq(r.compaction.routes, [{ provider: 'deepseek-account', model: 'deepseek-flash' }], 'compaction routes');
    eq(r.auxiliary.titleLlmRequests, 1, 'title');
    eq(r.auxiliary.webSearchLlmRequests, 3, 'web search');
    eq(r.auxiliary.unknownBilling, 5, 'title+web+compaction-without-usage');
    eq(r.projection, { uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 }, 'projection excludes compaction/aux');
    eq(r.provableTotals.totalTokens, 110, 'provable turns');
    eq(r.remainder, { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }, 'remainder');
    // session with no turn at all, only auxiliary
    const b2 = makeBuilder('fixture-aux-only');
    b2.raw('compaction/summary', { compactionId: 'c3', summary: CANARY, provider: 'deepseek-account', model: 'deepseek-flash', usage: U(700, 70, 0, 0) });
    b2.raw('session/title-llm-request', { titleProvider: 'deepseek-account', messageSeqs: [1], route: {}, system: CANARY, messages: [], maxTokens: 64 });
    const r2 = fold(b2);
    eq(r2.turns.length, 0, 'no turns');
    eq(buildForegroundRows(r2).length, 0, 'no foreground rows');
    eq(r2.compaction.usage.uncachedInputTokens, 700, 'compaction still observable outside turn');
    const agg = aggregateScan([r, r2], { files: 2, dshFingerprint: nativeFingerprint(native), scannedAt: '<selftest>' });
    eq(agg.sessionsWithAuxiliaryOnly, 1, 'aux-only sessions');
    eq(agg.sessionsNoTurns, 1, 'no-turn sessions');
    eq(agg.projectionTotals.uncachedInputTokens, 100, 'aggregate projection excludes aux-only compaction');
    eq(agg.compaction.usage.uncachedInputTokens, 5700, 'aggregate compaction usage');
    return { compaction: r.compaction.usage, auxiliary: r.auxiliary, projection: r.projection };
  });

  check('T12-foreground-and-task-views-never-fill-unknown-or-sum-projection', () => {
    const b = makeBuilder('fixture-views');
    b.turnStart(1); simpleStep(b, 1, 1, { usage: U(100, 10, 0, 0) }); b.turnEnd(1);
    b.turnStart(2); simpleStep(b, 2, 1, { usage: U(200, 20, 0, 0) }); b.turnEnd(2);
    b.turnStart(3); b.stepStart(3, 1); b.attempt(3, 1, {}); b.retry(3, 1, 1); b.retryStarted(3, 1, 1); b.message(3, 1, { usage: U(300, 30, 0, 0) }); b.stepEnd(3, 1); b.turnEnd(3);
    const r = fold(b);
    const rows = buildForegroundRows(r, { scope: 'qq-foreground' });
    eq(rows.map((x) => [x.kind, x.turn, x.usage === null ? null : x.usage.totalTokens]), [
      ['turn-usage', 1, 110], ['turn-usage', 2, 220], ['turn-usage-unknown', 3, null],
    ], 'foreground rows');
    eq(rows[0].cost, null, 'no cost');
    eq(rows[0].costStatus, 'price-not-provided-by-dsh', 'cost status');
    const task = summarizeTaskSession(r);
    eq(task.complete, false, 'task complete');
    eq(task.provableTurns, 2, 'provable turns');
    eq(task.unknownTurns, 1, 'unknown turns');
    eq(task.unknownReasons, { 'retry-attempt-without-usage': 1 }, 'unknown reasons');
    eq(task.provableSubtotal.totalTokens, 330, 'subtotal excludes unknown turn and projection remainder');
    const b2 = makeBuilder('fixture-task-ok');
    b2.turnStart(1); simpleStep(b2, 1, 1, { usage: U(100, 10, 0, 0) }); b2.turnEnd(1);
    eq(summarizeTaskSession(fold(b2)).complete, true, 'complete task');
    const agg = aggregateScan([r, fold(b2)], { files: 2, dshFingerprint: nativeFingerprint(native), scannedAt: '<selftest>' });
    eq(agg.allTurnsProvable, false, 'aggregate allTurnsProvable');
    eq(agg.provableTurnTotals.totalTokens, 440, 'aggregate provable');
    eq(agg.projectionTotals.uncachedInputTokens, 100 + 200 + 300 + 100, 'aggregate projection');
    eq(agg.projectionMinusProvableTurns.uncachedInputTokens, 300, 'aggregate remainder');
    return { task, aggregate: { provable: agg.provableTurnTotals.totalTokens, projectionUncachedInput: agg.projectionTotals.uncachedInputTokens, remainderUncachedInput: agg.projectionMinusProvableTurns.uncachedInputTokens } };
  });

  check('T13-scope-generation-admission', () => {
    const exp = { account: 'acct-1', generation: 7, session: 's-1', agent: 'a-1' };
    const base = { account: 'acct-1', generation: 7, session: 's-1', agent: 'a-1', connected: true };
    eq(admitsScope(exp, base), true, 'exact match');
    eq(admitsScope(exp, { ...base, generation: 6 }), false, 'stale generation');
    eq(admitsScope(exp, { ...base, connected: false }), false, 'disconnected');
    eq(admitsScope(exp, { ...base, account: '' }), false, 'empty account');
    eq(admitsScope(exp, { ...base, session: 's-2' }), false, 'other session');
    eq(admitsScope(exp, { ...base, agent: 'a-2' }), false, 'other agent');
    eq(admitsScope(exp, { ...base, generation: undefined }), false, 'missing generation');
    eq(admitsScope(null, base), false, 'missing expected');
    return { admissionTable: 'exact=true; stale-generation/disconnected/empty-account/other-session/other-agent/missing-generation/missing-expected=false' };
  });

  check('T14-privacy-canary-and-whitelist', () => {
    const b = makeBuilder('fixture-privacy');
    b.raw('user/message', { role: 'user', content: [{ type: 'text', text: CANARY }] });
    b.turnStart(1);
    b.stepStart(1, 1);
    b.message(1, 1, { usage: U(10, 2, 0, 0), text: CANARY, reasoningText: CANARY });
    b.raw('tool/call', { turn: 1, step: 1, tool: 'demo', args: { secret: CANARY } });
    b.raw('tool/result', { turn: 1, step: 1, tool: 'demo', result: CANARY });
    b.stepEnd(1, 1);
    b.turnEnd(1);
    b.raw('compaction/summary', { compactionId: 'c', summary: CANARY, rawOutput: CANARY, provider: 'deepseek-account', model: 'deepseek-flash', usage: U(5, 1, 0, 0) });
    b.raw('session/title-llm-request', { titleProvider: 'deepseek-account', messageSeqs: [1], route: {}, system: CANARY, messages: [{ role: 'user', content: CANARY }], maxTokens: 32 });
    const r = fold(b);
    const blob = JSON.stringify({ r, rows: buildForegroundRows(r), task: summarizeTaskSession(r), gap: lifeHostCallNativeGap() });
    ok(!blob.includes(CANARY), 'canary leaked into output');
    ok(!blob.includes('fixture-privacy'), 'raw session id must not leak');
    ok(!blob.includes('acct-1'), 'account must not leak');
    // key whitelist on usage rows
    const allowedRow = new Set(['kind', 'scope', 'sessionKey', 'turn', 'coverage', 'usage', 'routes', 'retries', 'cost', 'costStatus', 'reason']);
    for (const row of buildForegroundRows(r)) for (const k of Object.keys(row)) ok(allowedRow.has(k), 'unexpected row key ' + k);
    eq(Object.keys(r).includes('events'), false, 'no raw events carried');
    return { outputBytes: blob.length, canaryLeaked: false };
  });

  check('T15-zstd-multiframe-and-plain-jsonl-roundtrip', () => {
    const b = makeBuilder('fixture-encoding');
    b.turnStart(1); simpleStep(b, 1, 1, { usage: U(100, 10, 50, 0) }); b.turnEnd(1);
    const lines = linesOf(b.header, b.events);
    const z = encodeZstdFrames(lines, 2);
    ok(z[0] === 0x28 && z[1] === 0xb5 && z[2] === 0x2f && z[3] === 0xfd, 'zstd magic');
    const dz = decodeSessionBuffer(z);
    eq(dz.encoding, 'zstd', 'encoding');
    ok(dz.frames >= 2, 'multi frame');
    eq(dz.header.id, b.header.id, 'header');
    eq(dz.events.length, b.events.length, 'event count');
    const rz = foldSession({ header: dz.header, events: dz.events, native });
    const dp = decodeSessionBuffer(Buffer.from(lines.join('\n') + '\n', 'utf8'));
    const rp = foldSession({ header: dp.header, events: dp.events, native });
    eq(JSON.stringify(rz), JSON.stringify(rp), 'zstd and jsonl folds equal');
    eq(rz.turns[0].usage.totalTokens, 160, 'total');
    return { frames: dz.frames, events: dz.events.length };
  });

  check('T16-read-only-fold-creates-no-files', () => {
    const b = makeBuilder('fixture-ro');
    b.turnStart(1); simpleStep(b, 1, 1, { usage: U(1, 1, 0, 0) }); b.turnEnd(1);
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'r17-p02-'));
    const before = fs.readdirSync(tmp);
    const scratch = process.cwd();
    const cwdBefore = fs.readdirSync(scratch);
    foldSession({ header: b.header, events: b.events, native });
    buildForegroundRows(fold(b));
    const after = fs.readdirSync(tmp);
    const cwdAfter = fs.readdirSync(scratch);
    fs.rmdirSync(tmp);
    eq(after, before, 'temp dir unchanged');
    eq(cwdAfter, cwdBefore, 'cwd unchanged');
    return { filesCreated: 0 };
  });

  check('T17-life-host-model-call-native-gap-marked', () => {
    const gap = lifeHostCallNativeGap();
    eq(gap.nativeDurableSource, false, 'no native durable source');
    ok(/model-invocation-journal/.test(gap.existingProducer), 'existing producer named');
    ok(/never merge/.test(gap.recommendation), 'keep separate from session turnovers');
    return gap;
  });

  check('T18-real-log-shape-regression', () => {
    // Observed on this host's 103-session corpus (see real-sessions-summary.json):
    // assistant/attempt mostly lacks usage, so retry turns are usually unknown.
    const b = makeBuilder('fixture-real-shape');
    b.turnStart(1);
    b.stepStart(1, 1);
    b.attempt(1, 1, { streamUsage: undefined }); // 47/48 observed attempts look like this
    b.retry(1, 1, 1);
    b.retryStarted(1, 1, 1);
    b.message(1, 1, { usage: U(1000, 100, 9000, 0) });
    b.stepEnd(1, 1);
    b.turnEnd(1);
    const r = fold(b);
    eq(r.turns[0].status, 'unknown', 'retry turn with unreported attempt is unknown');
    eq(r.turns[0].reason, 'retry-attempt-without-usage', 'reason');
    eq(r.projection, { uncachedInputTokens: 1000, outputTokens: 100, cacheReadTokens: 9000, cacheWriteTokens: 0 }, 'projection');
    eq(r.provableTotals.totalTokens, 0, 'provable zero');
    return { status: r.turns[0].status, reason: r.turns[0].reason, remainder: r.remainder };
  });

  return results;
}

// ------------------------------------------------------------------ real scan
function scanSessionsRoot(root, native, label) {
  const files = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/session(\.v\d+)?\.jsonl(\.zstd)?$/.test(e.name)) files.push(p);
    }
  })(root);
  const records = [];
  const eventTypes = {};
  let zstd = 0; let jsonl = 0; let decodeErrors = 0; let events = 0;
  for (const file of files) {
    let dec;
    try { dec = readSessionFile(file); } catch (e) { decodeErrors++; continue; }
    if (dec.encoding === 'zstd') zstd++; else jsonl++;
    for (const ev of dec.events) eventTypes[ev.type] = (eventTypes[ev.type] || 0) + 1;
    events += dec.events.length;
    records.push(foldSession({ header: dec.header, events: dec.events, tornTail: dec.tornTail, native }));
  }
  const agg = aggregateScan(records, { files: files.length, decodeErrors, dshFingerprint: nativeFingerprint(native), scannedAt: new Date().toISOString(), rootLabel: label });
  agg.events = events;
  agg.eventTypes = Object.fromEntries(Object.entries(eventTypes).sort((a, b) => b[1] - a[1]));
  agg.sessionKinds = { zstd, jsonl, tornTail: agg.sessionKinds.tornTail };
  agg.scanStats = { files: files.length, decoded: records.length, decodeErrors };
  return agg;
}

// ---------------------------------------------------------------------- main
const args = parseArgs(process.argv.slice(2));
const dshRoot = args['dsh-root'];
if (!dshRoot) {
  console.error('usage: --dsh-root <DSH_INSTALL_ROOT> (--selftest | --sessions <DIR>) [--json <OUT>] [--label <TEXT>]');
  process.exit(2);
}
const native = await loadNativeMeter({ dshRoot });
if (args.selftest) {
  const results = runSelftest(native);
  const pass = results.filter((r) => r.status === 'PASS').length;
  const fail = results.length - pass;
  const out = {
    task: 'R17-P02-DSH-METERING',
    probe: 'r17-p02-native-usage-probe.mjs --selftest',
    generatedAt: new Date().toISOString(),
    native: nativeFingerprint(native),
    summary: { total: results.length, pass, fail },
    results,
  };
  if (args.json) fs.writeFileSync(args.json, JSON.stringify(out, null, 2) + '\n', 'utf8');
  console.log('R17-P02 native usage probe selftest');
  console.log('native:', JSON.stringify(out.native));
  for (const r of results) {
    console.log(`${r.status}  ${r.name}${r.error ? '  ' + r.error : ''}`);
  }
  console.log(`TOTAL ${results.length}  PASS ${pass}  FAIL ${fail}`);
  process.exit(fail === 0 ? 0 : 1);
} else if (args.sessions) {
  const agg = scanSessionsRoot(args.sessions, native, args.label || 'sessions');
  if (args.json) fs.writeFileSync(args.json, JSON.stringify(agg, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({ native: agg.native, scanStats: agg.scanStats, sessions: agg.sessions, events: agg.events, turns: agg.turns, provableTurnTotals: agg.provableTurnTotals, projectionTotals: agg.projectionTotals, projectionMinusProvableTurns: agg.projectionMinusProvableTurns, compaction: agg.compaction, auxiliary: agg.auxiliary, orphanUsage: agg.orphanUsage, sessionsAllTurnsProvable: agg.sessionsAllTurnsProvable, sessionsWithUnknownTurns: agg.sessionsWithUnknownTurns, sessionsProjectionEqualsProvableTurns: agg.sessionsProjectionEqualsProvableTurns, sessionsProjectionDiffersFromProvableTurns: agg.sessionsProjectionDiffersFromProvableTurns }, null, 2));
} else {
  console.error('choose --selftest or --sessions <DIR>');
  process.exit(2);
}
