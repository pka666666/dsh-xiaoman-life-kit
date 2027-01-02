// Independent R19-V02 probes against fixed PR #83 candidate (read-only).
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO = process.env.R19_CANDIDATE_ROOT;
const RUNTIME = process.env.DSH_RUNTIME_ROOT;
if (!REPO || !RUNTIME) throw new Error('R19_CANDIDATE_ROOT and DSH_RUNTIME_ROOT are required');
const mod = await import(pathToFileURL(path.join(REPO, 'overlay/dsh-onebot-qq/lib/native-metering-shadow.js')).href);
const {
  NativeMeteringShadow, loadNativeTokenMeterClient, analyzeSessionEvents,
  projectionRowFromSnapshot, summarizeTurnRows, summarizeSessionAnalysis,
  buildTaskSessionUsage, compareMeteringRows, compareSessionProjectionWithTurns,
} = mod;
const { tokenUsageProjectionDefinition } = await import(pathToFileURL(
  path.join(RUNTIME, 'node_modules/@deepseek-ai/dsh-token-meter/lib/types/usage-projection.js'),
).href);

const E = (seq, type, data = {}) => ({ seq, type, data });
const simpleTurn = (turn = 1, base = 1, usage = { inputTokens: 100, outputTokens: 10, totalTokens: 110, cacheReadTokens: 0, cacheWriteTokens: 0 }) => [
  E(base, 'turn/start', { turn }),
  E(base + 1, 'step/start', { turn, step: 1 }),
  E(base + 2, 'assistant/message', {
    turn, step: 1, usage,
    message: { source: { provider: 'deepseek', model: 'chat' }, content: [{ type: 'text', text: 'ok' }] },
  }),
  E(base + 3, 'step/end', { turn, step: 1 }),
  E(base + 4, 'turn/end', { turn, reason: { kind: 'completed' } }),
];
const realClient = loadNativeTokenMeterClient({ runtimeRoot: RUNTIME });
const results = {};

// 1) Static wiring / default-off inventory
const indexSrc = fs.readFileSync(path.join(REPO, 'overlay/dsh-onebot-qq/lib/index.js'), 'utf8');
const bridgeSrc = fs.readFileSync(path.join(REPO, 'overlay/dsh-onebot-qq/lib/bridge.js'), 'utf8');
const runnerSrc = fs.readFileSync(path.join(REPO, 'overlay/dsh-onebot-qq/lib/async-task-runner.js'), 'utf8');
const testSrc = fs.readFileSync(path.join(REPO, 'test/r18-d02-native-metering-shadow.test.mjs'), 'utf8');
const productionFiles = fs.readdirSync(path.join(REPO, 'overlay/dsh-onebot-qq/lib')).filter(name => name.endsWith('.js'));
const injectionRefs = [];
for (const name of productionFiles) {
  const src = fs.readFileSync(path.join(REPO, 'overlay/dsh-onebot-qq/lib', name), 'utf8');
  if (/nativeMeteringShadow|NativeMeteringShadow|loadNativeTokenMeterClient/.test(src)) injectionRefs.push(name);
}
results.wiring = {
  productionFilesReferencingShadow: injectionRefs.sort(),
  indexAssemblesShadow: /nativeMeteringShadow|NativeMeteringShadow|loadNativeTokenMeterClient/.test(indexSrc),
  indexLoadsClient: /dsh-token-meter/.test(indexSrc),
  bridgeCreatesShadow: /new\s+NativeMeteringShadow|createNativeMeteringShadow\(/.test(bridgeSrc),
  runnerCreatesShadow: /new\s+NativeMeteringShadow|createNativeMeteringShadow\(/.test(runnerSrc),
  testConstructsShadow: /new\s+NativeMeteringShadow/.test(testSrc),
  defaultBridgeSeamNull: /nativeMeteringShadow = deps\.nativeMeteringShadow \?\? null/.test(bridgeSrc),
  configKeysTouched: /nativeMetering|nativeMeteringShadow/.test(fs.readFileSync(path.join(REPO, 'scripts/architecture-manifests/config-sources.json'), 'utf8')),
  defaultOffDisabledObserve: (() => {
    const off = new NativeMeteringShadow();
    const scope = { account: 'A', generation: 1, connected: true, session: { id: 'S' }, agent: {}, role: 'foreground', chat: 'C' };
    return { enabled: off.enabled, status: off.status, observe: off.observe('C', scope, E(1, 'turn/start', { turn: 1 })), snapshotLen: off.snapshot().length, summaryStatus: off.summary(scope).status };
  })(),
};

// 2) Duplicate foreground compaction / auxiliary event (same seq) double-counts in shadow
const shadow = new NativeMeteringShadow({
  enabled: true,
  deriveTurnTokenUsage: realClient.deriveTurnTokenUsage,
  readProjection: () => ({
    asOfSeq: 5,
    values: { tokenUsage: { uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 } },
    meta: { tokenUsage: { stateVersion: 2 } },
  }),
});
const scope = { account: 'A', generation: 1, connected: true, session: { id: 'S-DUP', header: {} }, agent: {}, role: 'foreground', chat: 'private:C' };
for (const ev of simpleTurn(1, 1)) shadow.observe('private:C', scope, ev);
const compaction = { seq: 100, type: 'compaction/summary', data: { provider: 'deepseek', model: 'chat', usage: { inputTokens: 30, outputTokens: 4, totalTokens: 34, cacheReadTokens: 0, cacheWriteTokens: 0 }, summary: 'SECRET' } };
const compactionFirst = shadow.observe('private:C', scope, compaction);
const compactionSecond = shadow.observe('private:C', scope, compaction);
const title = { seq: 101, type: 'session/title-llm-request', data: { prompt: 'SECRET' } };
const titleFirst = shadow.observe('private:C', scope, title);
const titleSecond = shadow.observe('private:C', scope, title);
const search = { seq: 102, type: 'web/deepseek-search-llm-request', data: { query: 'SECRET' } };
const searchFirst = shadow.observe('private:C', scope, search);
const searchSecond = shadow.observe('private:C', scope, search);
// stale turn event duplicate gets deduped (contrast)
const staleTurnEnd = shadow.observe('private:C', scope, simpleTurn(1, 1)[4]);
const scoped = shadow.summary({ account: 'A', generation: 1, chat: 'private:C' });
const rowsAfterDup = shadow.snapshot({ account: 'A', generation: 1, chat: 'private:C' });
results.duplicateCompactionAux = {
  compactionFirst: compactionFirst.status,
  compactionSecond: compactionSecond.status,
  compactionRowsStored: rowsAfterDup.filter(r => r.kind.startsWith('native-compaction')).length,
  compactionUsageTotalTokensStored: rowsAfterDup.filter(r => r.kind === 'native-compaction-usage').reduce((n, r) => n + r.usage.totalTokens, 0),
  titleFirst: titleFirst.status,
  titleSecond: titleSecond.status,
  searchFirst: searchFirst.status,
  searchSecond: searchSecond.status,
  summaryAuxiliary: scoped.auxiliary,
  staleTurnEndStatus: staleTurnEnd.status,
  turnRowsStored: rowsAfterDup.filter(r => r.kind.startsWith('native-turn')).length,
  // Expected under no-double-count: 1 compaction row, 1 title, 1 search. Actual reveals duplicates:
  duplicateAccepted: compactionSecond.status === 'auxiliary' && titleSecond.status === 'auxiliary' && searchSecond.status === 'auxiliary',
};

// 3) scope-less summary/snapshot cross-account aggregation
const cross = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: realClient.deriveTurnTokenUsage });
const scopeA = { account: 'ACCOUNT-A', generation: 1, connected: true, session: { id: 'SA' }, agent: {}, role: 'foreground', chat: 'C1' };
const scopeB = { account: 'ACCOUNT-B', generation: 2, connected: true, session: { id: 'SB' }, agent: {}, role: 'foreground', chat: 'C2' };
for (const ev of simpleTurn(1, 1)) cross.observe('C1', scopeA, ev);
for (const ev of simpleTurn(1, 1)) cross.observe('C2', scopeB, ev);
const sumA = cross.summary({ account: 'ACCOUNT-A', generation: 1 });
const sumB = cross.summary({ account: 'ACCOUNT-B', generation: 2 });
const sumAll = cross.summary();
const snapAll = cross.snapshot();
results.crossAccountNoScope = {
  scopedA: { samples: sumA.samples, total: sumA.turns.provableSubtotal.totalTokens },
  scopedB: { samples: sumB.samples, total: sumB.turns.provableSubtotal.totalTokens },
  unscoped: { samples: sumAll.samples, total: sumAll.turns.provableSubtotal.totalTokens },
  unscopedSnapshotRows: snapAll.length,
  crossAccountAggregatedWhenScopeOmitted: sumAll.samples === 2 && sumAll.turns.provableSubtotal.totalTokens === 220,
};

// 4) inheritedTurnPrefix is min(turnCount, eventCount), not actual inherited turns
const inherited = analyzeSessionEvents({
  header: { id: 'FORK', isSeeded: true },
  events: [...simpleTurn(1, 1), ...simpleTurn(2, 6)],
  inheritedEventCount: 5, // exactly all 5 events of turn 1
  deriveTurnTokenUsage: realClient.deriveTurnTokenUsage,
});
const inheritedPartial = analyzeSessionEvents({
  header: { id: 'FORK2', isSeeded: true },
  events: [...simpleTurn(1, 1), ...simpleTurn(2, 6)],
  inheritedEventCount: 2, // only turn/start + step/start of turn 1
  deriveTurnTokenUsage: realClient.deriveTurnTokenUsage,
});
const inheritedAllEvents = analyzeSessionEvents({
  header: { id: 'FORK3', isSeeded: true },
  events: [...simpleTurn(1, 1), ...simpleTurn(2, 6)],
  inheritedEventCount: 10,
  deriveTurnTokenUsage: realClient.deriveTurnTokenUsage,
});
results.inheritedTurnPrefix = {
  turnCount: inherited.turns.length,
  inheritedEventCount5ExpectedInheritedTurns1: inherited.session.inheritedTurnPrefix,
  inheritedEventCount2ExpectedInheritedTurns0: inheritedPartial.session.inheritedTurnPrefix,
  inheritedEventCount10ExpectedInheritedTurns2: inheritedAllEvents.session.inheritedTurnPrefix,
};

// 5) Subagent events on unmapped sessions never reach bridge shadow; mapped header classifies
const { createHarness, loadChatBridge } = await import(pathToFileURL(path.join(REPO, 'test/helpers/ab-acceptance-harness.mjs')).href);
const ChatBridge = await loadChatBridge();
const harness = createHarness(ChatBridge);
const calls = [];
harness.bridge.nativeMeteringShadow = { observe(...args) { calls.push(args); return { recorded: true }; }, forget() {}, dispose() {} };
const subSession = { id: 'SUB-SESSION-UNMAPPED', header: { id: 'SUB-SESSION-UNMAPPED', origin: 'subagent', parentSession: 'PARENT', delegationDepth: 1 } };
for (const ev of simpleTurn(1, 1)) harness.bridge.onSessionEvent(subSession, ev);
const unmappedCalls = calls.length;
// map it manually as a chat to show adapter handles subagent header when caller supplies it
harness.bridge.registry.bySession.set(subSession.id, 'private:10001');
harness.bridge.registry.chats.set('private:10001', { chatId: 'private:10001', sessionId: subSession.id, agent: { session: subSession, ctx: {} } });
harness.bridge.onSessionEvent(subSession, { seq: 1, type: 'compaction/summary', data: { provider: 'deepseek', model: 'chat', usage: { inputTokens: 1, outputTokens: 1, totalTokens: 2 } } });
const mappedScope = calls.at(-1)?.[1];
results.subagentLiveWiring = {
  unmappedSessionEventsDeliveredToShadow: unmappedCalls,
  mappedObserved: calls.length,
  mappedCategoryCandidate: mappedScope?.session?.header?.origin,
  categoryWhenAnalyzed: analyzeSessionEvents({ header: subSession.header, events: simpleTurn(), deriveTurnTokenUsage: realClient.deriveTurnTokenUsage }).category,
};


// 5b) rc.5 SessionObservation is Disposable via Symbol.dispose ONLY (no .dispose method).
// Adapter calls observation?.dispose?.(), so the real lease is never released.
let symbolDisposeCalls = 0;
const rc5Observation = {
  projections: { asOfSeq: 5, values: { tokenUsage: { uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 } }, meta: { tokenUsage: { stateVersion: 2 } } },
  [Symbol.dispose]() { symbolDisposeCalls += 1; },
};
const rc5DisposeResult = await mod.analyzePersistedSession({
  sessionQuery: {
    async readSession(id) { return { session: { id, version: 4, isSeeded: false, delegationDepth: 0 }, inheritedEventCount: 0, events: simpleTurn() }; },
    async observeSession() { return rc5Observation; },
  },
  sessionId: 'RC5-OBS',
  deriveTurnTokenUsage: realClient.deriveTurnTokenUsage,
  role: 'foreground',
});
results.persistedObservationDispose = {
  observationHasDisposeMethod: typeof rc5Observation.dispose,
  observationHasSymbolDispose: typeof rc5Observation[Symbol.dispose],
  symbolDisposeCallsAfterAnalyze: symbolDisposeCalls,
  leaseReleased: symbolDisposeCalls === 1,
  analysisTurns: rc5DisposeResult.turns.length,
};

// 6) Real rc.5 client: real zero, absent optional buckets, real projection definition apply
const zeroEvents = simpleTurn(1, 1, { inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 });
const analyzeZero = analyzeSessionEvents({ header: { id: 'ZERO' }, events: zeroEvents, deriveTurnTokenUsage: realClient.deriveTurnTokenUsage, projectionSnapshot: { asOfSeq: 5, values: { tokenUsage: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 } }, meta: { tokenUsage: { stateVersion: 2 } } } });
const zeroNoCache = analyzeSessionEvents({ header: { id: 'ZERO-NOCACHE' }, events: simpleTurn(1, 1, { inputTokens: 0, outputTokens: 0, totalTokens: 0 }), deriveTurnTokenUsage: realClient.deriveTurnTokenUsage });
const absentUsage = analyzeSessionEvents({ header: { id: 'MISSING' }, events: simpleTurn(1, 1, null), deriveTurnTokenUsage: realClient.deriveTurnTokenUsage });
const realProjectionApply = (events) => {
  let state = tokenUsageProjectionDefinition.init({ id: 'P', version: 4, createdAt: 0, isSeeded: false, delegationDepth: 0 }, 0);
  for (const ev of events) state = tokenUsageProjectionDefinition.apply(state, ev);
  return {
    snapshot: { asOfSeq: events.at(-1)?.seq ?? -1, values: { tokenUsage: state.totals }, meta: { tokenUsage: { stateVersion: tokenUsageProjectionDefinition.stateVersion } } },
    state,
  };
};
const projectionTurn = realProjectionApply(simpleTurn(1, 1));
const retryEvents = (firstHasUsage) => [
  E(1, 'turn/start', { turn: 1 }),
  E(2, 'step/start', { turn: 1, step: 1 }),
  E(3, 'assistant/attempt', { turn: 1, step: 1, stream: firstHasUsage ? [{ type: 'chunk', chunk: { type: 'usage', usage: { inputTokens: 50, outputTokens: 5, totalTokens: 55, cacheReadTokens: 0, cacheWriteTokens: 0 } } }] : [] }),
  E(4, 'llm/retry', { turn: 1, step: 1 }),
  E(5, 'llm/retry-started', { turn: 1, step: 1 }),
  E(6, 'assistant/message', { turn: 1, step: 1, usage: { inputTokens: 70, outputTokens: 8, totalTokens: 78, cacheReadTokens: 0, cacheWriteTokens: 0 }, message: { source: { provider: 'deepseek', model: 'chat' } } }),
  E(7, 'step/end', { turn: 1, step: 1 }),
  E(8, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
];
const projectionRetry = realProjectionApply(retryEvents(true));
const projectionRetryMissing = realProjectionApply(retryEvents(false));
const projectionZero = realProjectionApply(zeroEvents);
const projectionMixed = realProjectionApply([
  ...simpleTurn(1, 1),
  E(6, 'compaction/summary', { compactionId: 'c1', provider: 'deepseek', model: 'chat', usage: { inputTokens: 30, outputTokens: 4, totalTokens: 34, cacheReadTokens: 0, cacheWriteTokens: 0 }, summary: [] }),
  E(7, 'session/title-llm-request', { titleProvider: 'x', messageSeqs: [], route: { provider: 'deepseek', model: 'chat' }, system: '', messages: [], maxTokens: 10 }),
]);
const realProjRow = projectionRowFromSnapshot(projectionMixed.snapshot, { sessionRef: 'r', category: 'foreground' });
results.realRc5Integration = {
  zeroTurn: { kind: analyzeZero.turns[0].kind, status: analyzeZero.turns[0].status, usage: analyzeZero.turns[0].usage, projectionStatus: analyzeZero.sessionProjection.status, projectionUsage: analyzeZero.sessionProjection.usage, equal: compareSessionProjectionWithTurns(analyzeZero).equal },
  zeroOptionalAbsent: { kind: zeroNoCache.turns[0].kind, usage: zeroNoCache.turns[0].usage, summary: summarizeTurnRows(zeroNoCache.turns).provableSubtotal },
  missingUsage: { kind: absentUsage.turns[0].kind, status: absentUsage.turns[0].status, usage: absentUsage.turns[0].usage, reason: absentUsage.turns[0].reason },
  realProjectionStateVersion: tokenUsageProjectionDefinition.stateVersion,
  projectionTurnTotals: projectionTurn.state.totals,
  projectionRetryBothTotals: projectionRetry.state.totals,
  projectionRetryMissingTotals: projectionRetryMissing.state.totals,
  projectionZeroTotals: projectionZero.state.totals,
  projectionMixedWithCompactionTotals: projectionMixed.state.totals,
  projectionRow: { kind: realProjRow.kind, status: realProjRow.status, usage: realProjRow.usage, stateVersion: realProjRow.stateVersion, source: realProjRow.source },
  retryMissingAnalyzed: (() => {
    const a = analyzeSessionEvents({ header: { id: 'RM' }, events: retryEvents(false), deriveTurnTokenUsage: realClient.deriveTurnTokenUsage, projectionSnapshot: projectionRetryMissing.snapshot });
    return { turnKind: a.turns[0].kind, turnUsage: a.turns[0].usage, reason: a.turns[0].reason, projectionTotal: a.sessionProjection.usage, compare: compareSessionProjectionWithTurns(a) };
  })(),
};

// 7) Concurrency stress across accounts/generations with identical seqs + disposal
const stress = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: realClient.deriveTurnTokenUsage, maxRows: 2000 });
const streams = [];
for (let i = 0; i < 16; i += 1) {
  streams.push({ account: `ACC-${i % 4}`, generation: 1 + Math.floor(i / 4), chat: `C-${i}`, session: { id: `S-${i}`, header: {} }, agent: { i }, role: 'foreground' });
}
for (let turn = 1; turn <= 2; turn += 1) {
  for (const ev of simpleTurn(turn, 1 + (turn - 1) * 5, { inputTokens: 10 * turn, outputTokens: 1, totalTokens: 10 * turn + 1, cacheReadTokens: 0, cacheWriteTokens: 0 })) {
    for (let i = 0; i < streams.length; i += 1) {
      const s = streams[i];
      stress.observe(s.chat, { account: s.account, generation: s.generation, connected: true, session: s.session, agent: s.agent, role: 'foreground', chat: s.chat }, ev);
    }
  }
}
let stressOk = true;
const mismatches = [];
for (let i = 0; i < streams.length; i += 1) {
  const s = streams[i];
  const sum = stress.summary({ account: s.account, generation: s.generation, chat: s.chat });
  const expected = 11 + 21; // turn1 10+1, turn2 20+1
  if (sum.samples !== 2 || sum.turns.provableTurns !== 2 || sum.turns.provableSubtotal.totalTokens !== expected) {
    stressOk = false;
    mismatches.push({ chat: s.chat, samples: sum.samples, total: sum.turns.provableSubtotal.totalTokens, expected });
  }
}
const beforeDispose = stress.diagnostics();
stress.dispose();
results.concurrencyStress = { streams: streams.length, stressOk, mismatches, beforeDispose, afterDispose: stress.diagnostics() };

// 8) Repeated start/stop cycles and forget/reuse
const cycles = new NativeMeteringShadow({ enabled: true, deriveTurnTokenUsage: realClient.deriveTurnTokenUsage });
const scopeCycle = { account: 'A', generation: 1, connected: true, session: { id: 'SC' }, agent: {}, role: 'foreground', chat: 'CC' };
cycles.observe('CC', scopeCycle, E(1, 'turn/start', { turn: 1 }));
cycles.dispose();
const activeAfterDispose = cycles.diagnostics().activeChats;
const afterDisposeRows = cycles.snapshot({ account: 'A', generation: 1, chat: 'CC' });
const restarted = cycles.observe('CC', scopeCycle, E(1, 'turn/start', { turn: 2 }));
const scopeCycle2 = { ...scopeCycle, chat: 'CC2' };
const beforeForget = cycles.observe('CC2', scopeCycle2, E(2, 'turn/start', { turn: 1 }));
const forgotten = cycles.forget('CC2');
results.reuseAndRelease = {
  activeAfterDispose,
  afterDisposeRows: afterDisposeRows.map(r => r.reason),
  restartSameSeqStatus: restarted.status,
  forgetRowReason: forgotten?.reason,
  activeBeforeForget: 2,
  beforeForgetStatus: beforeForget.status,
  activeAfterForget: cycles.diagnostics().activeChats,
  ccRemainingActive: [...cycles.snapshot({ account: 'A', generation: 1, chat: 'CC' })].map(r => r.reason),
};

// 9) Empty task analysis completeness and unknown task analysis
const emptyTask = analyzeSessionEvents({ header: { id: 'EMPTY' }, events: [], deriveTurnTokenUsage: realClient.deriveTurnTokenUsage });
const unknownTask = analyzeSessionEvents({ header: { id: 'U' }, events: null, role: 'background-task' });
results.taskEmptySemantics = {
  emptyAnalysisStatus: emptyTask.status,
  emptyTaskUsage: buildTaskSessionUsage(emptyTask),
  unknownAnalysisStatus: unknownTask.status,
  unknownTaskUsage: buildTaskSessionUsage(unknownTask),
};

// 10) projection equality zero / bucket coverage; comparator doesn't mutate
const legacyZero = [{ status: 'observed-delta', usage: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 } }];
const nativeZero = [{ kind: 'native-turn-usage', status: 'provable', usage: { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalTokens: 0 } }];
const cmpZero = compareMeteringRows({ legacyRows: legacyZero, nativeRows: nativeZero });
results.zeroComparison = { counts: cmpZero.counts, differences: cmpZero.differences, legacyUnchanged: legacyZero[0].usage.totalTokens === 0 };

console.log(JSON.stringify(results, null, 2));
if (process.env.R19_PROBE_OUT) fs.writeFileSync(process.env.R19_PROBE_OUT, JSON.stringify(results, null, 2));
