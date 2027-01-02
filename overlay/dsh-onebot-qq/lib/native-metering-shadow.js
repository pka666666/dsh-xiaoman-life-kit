// R18-D02 Phase A: isolated, read-only DSH native metering shadow adapter.
//
// Reuses DSH rc.5 public surfaces only:
//  - @deepseek-ai/dsh-token-meter/client deriveTurnTokenUsage(...)
//  - ctx.sessionProjections.getProjections(session, ['tokenUsage'])
//  - ctx.sessionQuery.readSession(...) / observeSession(...)
//  - durable session events delivered to the channel
//
// This module never writes files, never starts a model call, never consumes a
// lock or SQLite provider, and never changes existing Life/QQ metering values.
// It is disabled unless explicitly enabled by an injected caller. Unknown
// usage stays null/unknown and is never reported as zero.
import crypto from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';

export const NATIVE_SHADOW_SCHEMA = 1;
export const NATIVE_CLIENT_SPECIFIER = '@deepseek-ai/dsh-token-meter/client';
export const NATIVE_PACKAGE_SPECIFIER = '@deepseek-ai/dsh-token-meter/package.json';
export const NATIVE_EXPECTED_VERSION = '0.3.0-rc.5';
export const PROJECTION_KEY = 'tokenUsage';
export const TURN_BUCKETS = Object.freeze(['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']);
export const TURN_COVERAGE = 'native-turn-attempts';
export const SESSION_COVERAGE = 'native-session-cumulative';
export const LIFE_HOST_COVERAGE = 'host-model-call';
export const CATEGORIES = Object.freeze(['foreground', 'background-task', 'subagent', 'other']);
export const UNKNOWN_REASONS = Object.freeze([
    'incomplete-turn',
    'interrupted-turn',
    'empty-turn',
    'retry-attempt-without-usage',
    'assistant-without-usage',
    'no-assistant-attempt',
    'invalid-attempt-lifecycle',
    'invalid-or-contradictory-usage',
    'native-fold-error',
    'scope-changed',
    'invalid-event-sequence',
    'compaction-usage-missing',
    'compaction-usage-invalid',
    'projection-unavailable',
    'projection-error',
    'projection-invalid',
]);

const TURN_EVENT_TYPES = new Set([
    'turn/start', 'turn/end', 'step/start', 'step/end',
    'assistant/attempt', 'assistant/message',
    'llm/retry', 'llm/retry-started',
]);
const AUX_EVENT_TYPES = Object.freeze({
    'session/title-llm-request': 'titleLlmRequests',
    'web/deepseek-search-llm-request': 'webSearchLlmRequests',
});
const USAGE_KEYS = Object.freeze(['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'totalTokens']);
const OUTCOME_KINDS = new Set(['completed', 'max-tokens', 'aborted', 'cancelled', 'error', 'blocked', 'interrupted', 'forked']);
const COST_FIELDS = Object.freeze({ cost: null, costStatus: 'price-not-provided-by-dsh' });

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isCount = value => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const cloneUsage = usage => usage === null ? null : { ...usage };
const safeSum = values => {
    let total = 0;
    for (const value of values) {
        total += value;
        if (!Number.isSafeInteger(total)) return null;
    }
    return total;
};

/** Trim untrusted route labels to a bounded metadata token; empty means absent. */
function safeLabel(value, max) {
    return typeof value === 'string' && /^[A-Za-z0-9._:-]{1,128}$/.test(value) ? value.slice(0, max) : null;
}

function normalizeRoute(route) {
    if (!isObject(route)) return null;
    const provider = safeLabel(route.provider, 48);
    const model = safeLabel(route.model, 64);
    return provider !== null && model !== null ? { provider, model } : null;
}

function normalizeRoutes(routes) {
    if (!Array.isArray(routes) || routes.length === 0) return null;
    const seen = new Set();
    const out = [];
    for (const item of routes) {
        const route = normalizeRoute(item);
        if (!route) return null;
        const key = route.provider + '\0' + route.model;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(route);
    }
    return out.length > 0 ? out : null;
}

/** Validate one bucket-shaped native TokenUsageProjection view. Never zero-fills missing buckets. */
export function normalizeProjection(value) {
    if (!isObject(value)) return null;
    if (!TURN_BUCKETS.every(key => isCount(value[key]))) return null;
    return {
        uncachedInputTokens: value.uncachedInputTokens,
        outputTokens: value.outputTokens,
        cacheReadTokens: value.cacheReadTokens,
        cacheWriteTokens: value.cacheWriteTokens,
    };
}

/** Validate the native deriveTurnTokenUsage result; optional buckets remain absent, not zero. */
export function normalizeTurnUsage(value) {
    if (!isObject(value)) return null;
    if (!isCount(value.uncachedInputTokens) || !isCount(value.outputTokens) || !isCount(value.totalTokens)) return null;
    const usage = {
        uncachedInputTokens: value.uncachedInputTokens,
        outputTokens: value.outputTokens,
        totalTokens: value.totalTokens,
    };
    if (value.totalTokens < value.uncachedInputTokens + value.outputTokens) return null;
    for (const key of ['cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens']) {
        if (value[key] === undefined) continue;
        if (!isCount(value[key])) return null;
        usage[key] = value[key];
    }
    if (usage.reasoningTokens !== undefined && usage.reasoningTokens > usage.outputTokens) return null;
    const knownParts = [usage.uncachedInputTokens, usage.outputTokens, usage.cacheReadTokens, usage.cacheWriteTokens];
    if (usage.cacheReadTokens !== undefined && usage.cacheWriteTokens !== undefined) {
        const parts = knownParts.reduce((sum, item) => sum + item, 0);
        if (!Number.isSafeInteger(parts) || parts !== usage.totalTokens) return null;
    }
    return usage;
}

/** Copy only numeric usage fields; invalid present values become null so the native fold rejects them. */
function sanitizeUsageSample(sample) {
    if (!isObject(sample)) return null;
    const out = {};
    for (const key of USAGE_KEYS) {
        if (!own(sample, key)) continue;
        out[key] = isCount(sample[key]) ? sample[key] : null;
    }
    return out;
}

function sanitizeStream(stream) {
    if (!Array.isArray(stream)) return undefined;
    const out = [];
    for (const record of stream) {
        if (!isObject(record) || record.type !== 'chunk' || !isObject(record.chunk) || record.chunk.type !== 'usage') continue;
        const usage = sanitizeUsageSample(record.chunk.usage);
        if (usage !== null) out.push({ type: 'chunk', chunk: { type: 'usage', usage } });
    }
    return out;
}

function safeReasonKind(event) {
    const kind = event?.data?.reason?.kind;
    return typeof kind === 'string' && OUTCOME_KINDS.has(kind) ? kind : 'unknown';
}

function sanitizeEvent(event) {
    if (!isObject(event) || typeof event.type !== 'string') return null;
    const out = { type: event.type };
    if (isCount(event.seq)) out.seq = event.seq;
    if (event.type === 'turn/start') {
        out.data = { turn: isCount(event.data?.turn) ? event.data.turn : null };
    } else if (event.type === 'turn/end') {
        const kind = safeReasonKind(event);
        out.data = { turn: isCount(event.data?.turn) ? event.data.turn : null, reason: { kind } };
    } else if (event.type === 'step/start' || event.type === 'step/end') {
        out.data = {
            turn: isCount(event.data?.turn) ? event.data.turn : null,
            step: isCount(event.data?.step) ? event.data.step : null,
        };
    } else if (event.type === 'llm/retry' || event.type === 'llm/retry-started') {
        out.data = {
            turn: isCount(event.data?.turn) ? event.data.turn : null,
            step: isCount(event.data?.step) ? event.data.step : null,
        };
    } else if (event.type === 'assistant/attempt') {
        out.data = {
            turn: isCount(event.data?.turn) ? event.data.turn : null,
            step: isCount(event.data?.step) ? event.data.step : null,
        };
        // The public fold reads stream.length unconditionally; keep a dense array.
        out.data.stream = sanitizeStream(event.data?.stream) ?? [];
    } else if (event.type === 'assistant/message') {
        const data = {
            turn: isCount(event.data?.turn) ? event.data.turn : null,
            step: isCount(event.data?.step) ? event.data.step : null,
            message: { source: { provider: '', model: '' } },
        };
        if (own(event.data, 'usage')) {
            const usage = sanitizeUsageSample(event.data.usage);
            if (usage !== null) data.usage = usage;
        }
        // The public fold reads stream.length unconditionally; keep a dense array.
        data.stream = sanitizeStream(event.data?.stream) ?? [];
        const provider = safeLabel(event.data?.message?.source?.provider, 48);
        const model = safeLabel(event.data?.message?.source?.model, 64);
        if (provider !== null && model !== null) data.message.source = { provider, model };
        out.data = data;
    } else if (event.type === 'compaction/summary') {
        // Keep only the provider-reported numeric usage and bounded route labels.
        const data = {};
        if (own(event.data, 'usage')) {
            const usage = sanitizeUsageSample(event.data.usage);
            if (usage !== null) data.usage = usage;
        }
        const provider = safeLabel(event.data?.provider, 48);
        const model = safeLabel(event.data?.model, 64);
        if (provider !== null && model !== null) {
            data.provider = provider;
            data.model = model;
        }
        out.data = data;
    }
    return out;
}

function streamUsageSample(event) {
    if (!Array.isArray(event?.data?.stream)) return null;
    for (let index = event.data.stream.length - 1; index >= 0; index -= 1) {
        const record = event.data.stream[index];
        if (isObject(record) && record.type === 'chunk' && isObject(record.chunk) && record.chunk.type === 'usage' && isObject(record.chunk.usage)) {
            return sanitizeUsageSample(record.chunk.usage);
        }
    }
    return null;
}

function usageSampleOf(event) {
    if (!isObject(event)) return null;
    if (event.type === 'assistant/message') {
        if (isObject(event.data?.usage)) return sanitizeUsageSample(event.data.usage);
        return streamUsageSample(event);
    }
    if (event.type === 'assistant/attempt') return streamUsageSample(event);
    return null;
}

function attemptStats(slice) {
    let withUsage = 0;
    let withoutUsage = 0;
    for (const event of slice) {
        if (event.type !== 'assistant/attempt' && event.type !== 'assistant/message') continue;
        if (usageSampleOf(event) === null) withoutUsage += 1;
        else withUsage += 1;
    }
    return { withUsage, withoutUsage };
}

function countType(slice, type) {
    return slice.reduce((total, event) => total + (event.type === type ? 1 : 0), 0);
}

/** Explain why native deriveTurnTokenUsage returned undefined. Diagnostic labels only. */
export function classifyUnknownReason(slice, { closed = true, interrupted = false, threw = false } = {}) {
    if (!closed) return interrupted ? 'interrupted-turn' : 'incomplete-turn';
    if (threw) return 'native-fold-error';
    if (!slice.some(event => event.type === 'step/start')) return 'empty-turn';
    const attempts = slice.filter(event => event.type === 'assistant/attempt');
    const messages = slice.filter(event => event.type === 'assistant/message');
    const hasRetry = countType(slice, 'llm/retry') > 0 || countType(slice, 'llm/retry-started') > 0;
    const missingAttempt = attempts.some(event => usageSampleOf(event) === null);
    const missingMessage = messages.some(event => usageSampleOf(event) === null);
    if (hasRetry) {
        if (missingAttempt || missingMessage) return 'retry-attempt-without-usage';
        return 'invalid-attempt-lifecycle';
    }
    if (missingAttempt || missingMessage) return 'assistant-without-usage';
    if (attempts.length === 0 && messages.length === 0) return 'no-assistant-attempt';
    return 'invalid-or-contradictory-usage';
}

function normalizeOutcome(kind) {
    if (kind === 'completed' || kind === 'max-tokens') return 'completed';
    if (kind === 'aborted' || kind === 'cancelled') return 'cancelled';
    if (kind === 'error' || kind === 'blocked') return 'error';
    return 'unknown';
}

function hashSessionRef(sessionId) {
    const text = typeof sessionId === 'string' && sessionId.length > 0 ? sessionId : 'unidentified';
    return crypto.createHash('sha256').update('xiaoman-native-shadow-v1\0' + text).digest('hex').slice(0, 12);
}

/** Domain-separated safe stream reference for diagnostics; raw chat/session ids never leave the shadow. */
function hashStreamRef(streamKey) {
    const text = typeof streamKey === 'string' && streamKey.length > 0 ? streamKey : 'unidentified';
    return crypto.createHash('sha256').update('xiaoman-native-shadow-stream-v1\0' + text).digest('hex').slice(0, 12);
}

function observationIdentity(streamKey, scope) {
    const session = sessionIdentity(scope?.session);
    return [streamKey, String(scope?.account ?? ''), String(scope?.generation ?? ''),
        session === null ? '' : session, String(scope?.role ?? ''), String(scope?.key ?? '')].join('\0');
}

function sanitizeHeader(header, sessionId) {
    const origin = typeof header?.origin === 'string' && ['subagent', 'side', 'rewind'].includes(header.origin) ? header.origin : null;
    const depth = isCount(header?.delegationDepth) ? header.delegationDepth : null;
    const preset = safeLabel(header?.agentPreset, 48);
    return {
        sessionRef: hashSessionRef(typeof header?.id === 'string' && header.id ? header.id : sessionId),
        version: isCount(header?.version) ? header.version : null,
        origin,
        delegationDepth: depth,
        hasParent: typeof header?.parentSession === 'string' && header.parentSession.length > 0,
        parentSessionRef: typeof header?.parentSession === 'string' && header.parentSession.length > 0
            ? hashSessionRef(header.parentSession) : null,
        agentPreset: preset,
        subagent: origin === 'subagent' || (depth !== null && depth > 0),
    };
}

function parentSessionRefOf(scope) {
    const header = isObject(scope?.session?.header) ? scope.session.header : null;
    const parent = header && typeof header.parentSession === 'string' && header.parentSession.length > 0
        ? header.parentSession : null;
    return parent === null ? null : hashSessionRef(parent);
}

function resolveCategory(role, subagent) {
    if (subagent) return 'subagent';
    if (role === 'background-task') return 'background-task';
    if (role === 'foreground') return 'foreground';
    return 'other';
}

function contextScope(scope) {
    return {
        account: scope?.account,
        generation: scope?.generation,
        connected: scope?.connected,
        session: scope?.session,
        agent: scope?.agent,
        role: scope?.role,
        chat: scope?.chat,
        key: scope?.key,
    };
}

function sessionIdentity(session) {
    if (typeof session === 'string') return session;
    if (isObject(session) && typeof session.id === 'string') return session.id;
    return null;
}

function sameBinding(left, right) {
    if (!isObject(left) || !isObject(right)) return false;
    if (left.account !== right.account || left.generation !== right.generation) return false;
    if (left.connected !== true || right.connected !== true) return false;
    if (left.agent !== right.agent) return false;
    const leftId = sessionIdentity(left.session);
    const rightId = sessionIdentity(right.session);
    if (leftId !== null || rightId !== null) return leftId !== null && leftId === rightId;
    return left.session === right.session;
}

function bindingValid(scope) {
    return isObject(scope)
        && typeof scope.account === 'string' && scope.account.length > 0
        && Number.isSafeInteger(scope.generation) && scope.generation > 0
        && scope.connected === true
        && sessionIdentity(scope.session) !== null
        && scope.agent !== undefined && scope.agent !== null;
}

/**
 * Build one turn row from a sanitized turn slice. Native deriveTurnTokenUsage is
 * the only source of provable usage; projection deltas are never substituted.
 */
function evaluateTurnRow({ slice, turn, sessionRef, category, closed, interrupted = false, outcome = 'unknown', deriveTurnTokenUsage, parentSessionRef = null }) {
    const stats = attemptStats(slice);
    const retries = countType(slice, 'llm/retry');
    const row = {
        kind: 'native-turn-usage-unknown',
        sessionRef,
        turn: isCount(turn) ? turn : null,
        category,
        coverage: TURN_COVERAGE,
        status: 'unknown',
        usage: null,
        reason: null,
        outcome,
        retries,
        attempts: stats,
        ...(parentSessionRef ? { parentSessionRef } : {}),
        ...COST_FIELDS,
    };
    if (closed) {
        let derived;
        let threw = false;
        try {
            derived = typeof deriveTurnTokenUsage === 'function' ? deriveTurnTokenUsage(slice) : undefined;
        } catch {
            threw = true;
        }
        const usage = threw ? null : normalizeTurnUsage(derived);
        if (usage) {
            const routes = normalizeRoutes(derived.routes);
            return {
                ...row,
                kind: 'native-turn-usage',
                status: 'provable',
                usage,
                ...(routes ? { routes } : {}),
            };
        }
        row.reason = classifyUnknownReason(slice, { closed: true, threw });
    } else {
        row.reason = classifyUnknownReason(slice, { closed: false, interrupted });
    }
    return row;
}

/** Convert a provider TokenUsage sample (compaction) into a bucket row; unknown on anything malformed. */
export function normalizeCompactionUsage(sample) {
    if (!isObject(sample)) return null;
    if (!isCount(sample.inputTokens) || !isCount(sample.outputTokens)) return null;
    for (const key of ['cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'totalTokens']) {
        if (sample[key] !== undefined && !isCount(sample[key])) return null;
    }
    if (sample.reasoningTokens !== undefined && sample.reasoningTokens > sample.outputTokens) return null;
    const minimum = sample.inputTokens + sample.outputTokens;
    if (!Number.isSafeInteger(minimum)) return null;
    const usage = {
        uncachedInputTokens: sample.inputTokens,
        outputTokens: sample.outputTokens,
    };
    if (sample.cacheReadTokens !== undefined) usage.cacheReadTokens = sample.cacheReadTokens;
    if (sample.cacheWriteTokens !== undefined) usage.cacheWriteTokens = sample.cacheWriteTokens;
    if (sample.reasoningTokens !== undefined) usage.reasoningTokens = sample.reasoningTokens;
    if (sample.totalTokens !== undefined) {
        if (sample.totalTokens < minimum) return null;
        if (sample.cacheReadTokens !== undefined && sample.cacheWriteTokens !== undefined
            && sample.totalTokens !== minimum + sample.cacheReadTokens + sample.cacheWriteTokens) return null;
        usage.totalTokens = sample.totalTokens;
    } else if (sample.cacheReadTokens !== undefined && sample.cacheWriteTokens !== undefined) {
        const total = minimum + sample.cacheReadTokens + sample.cacheWriteTokens;
        if (!Number.isSafeInteger(total)) return null;
        usage.totalTokens = total;
    } else {
        return null;
    }
    return usage;
}

function compactionRow(event, index, sessionRef, category, parentSessionRef = null) {
    const route = normalizeRoute({ provider: event?.data?.provider, model: event?.data?.model });
    const usage = normalizeCompactionUsage(event?.data?.usage);
    if (usage !== null) {
        return {
            kind: 'native-compaction-usage',
            sessionRef,
            sequence: index,
            category,
            coverage: 'native-compaction-provider',
            status: 'provable',
            usage,
            reason: null,
            ...(parentSessionRef ? { parentSessionRef } : {}),
            ...(route ? { routes: [route] } : {}),
            ...COST_FIELDS,
        };
    }
    const hasUsage = isObject(event?.data?.usage);
    return {
        kind: 'native-compaction-usage-unknown',
        sessionRef,
        sequence: index,
        category,
        coverage: 'native-compaction-provider',
        status: 'unknown',
        usage: null,
        reason: hasUsage ? 'compaction-usage-invalid' : 'compaction-usage-missing',
        ...(parentSessionRef ? { parentSessionRef } : {}),
        ...(route ? { routes: [route] } : {}),
        ...COST_FIELDS,
    };
}

/** Read the public tokenUsage projection snapshot and keep it separate from turn rows. */
export function projectionRowFromSnapshot(snapshot, { sessionRef, category, source = 'sessionProjections.getProjections', projectionKey = PROJECTION_KEY } = {}) {
    if (!isObject(snapshot)) {
        return unknownProjectionRow({ sessionRef, category, source, reason: 'projection-unavailable' });
    }
    const meta = isObject(snapshot.meta) ? snapshot.meta[projectionKey] : undefined;
    const value = isObject(snapshot.values) ? snapshot.values[projectionKey] : undefined;
    if (snapshot.error !== undefined || meta?.error === true) {
        return unknownProjectionRow({ sessionRef, category, source, reason: 'projection-error' });
    }
    const usage = normalizeProjection(value);
    if (usage === null) {
        return unknownProjectionRow({ sessionRef, category, source, reason: 'projection-invalid' });
    }
    return {
        kind: 'native-session-projection',
        sessionRef,
        category,
        coverage: SESSION_COVERAGE,
        status: 'provable',
        usage,
        reason: null,
        source,
        asOfSeq: isCount(snapshot.asOfSeq) ? snapshot.asOfSeq : null,
        stateVersion: isCount(meta?.stateVersion) ? meta.stateVersion : null,
        note: 'session-cumulative-only; never a per-turn amount and never added to turn totals',
        ...COST_FIELDS,
    };
}

function unknownProjectionRow({ sessionRef, category, source, reason }) {
    return {
        kind: 'native-session-projection-unknown',
        sessionRef,
        category,
        coverage: SESSION_COVERAGE,
        status: 'unknown',
        usage: null,
        reason,
        source,
        asOfSeq: null,
        stateVersion: null,
        note: 'session-cumulative-only; never a per-turn amount and never added to turn totals',
        ...COST_FIELDS,
    };
}

function defaultProjectionRecord({ sessionRef, category, source, reason }) {
    return unknownProjectionRow({ sessionRef, category, source, reason });
}

/** Analyze a sanitized event list into turns, compaction and auxiliary categories. Pure function. */
export function analyzeSessionEvents({
    header = {},
    events = [],
    sessionId = null,
    inheritedEventCount = 0,
    tornTail = false,
    role = 'other',
    deriveTurnTokenUsage = null,
    projectionSnapshot = undefined,
    projectionSource = 'sessionProjections.getProjections',
    projectionKey = PROJECTION_KEY,
} = {}) {
    if (!Array.isArray(events)) {
        const session = sanitizeHeader(header, sessionId);
        const category = resolveCategory(role, session.subagent);
        return {
            kind: 'native-session-analysis',
            schema: NATIVE_SHADOW_SCHEMA,
            status: 'unknown',
            reason: 'events-unavailable',
            session,
            category,
            turns: [],
            sessionProjection: unknownProjectionRow({ sessionRef: session.sessionRef, category, source: projectionSource, reason: 'projection-unavailable' }),
            compaction: [],
            auxiliary: { titleLlmRequests: 0, webSearchLlmRequests: 0, unknownBilling: 0 },
            unattributed: { assistantEvents: 0, withUsage: 0, withoutUsage: 0 },
            tornTail: false,
            ...COST_FIELDS,
        };
    }
    const session = sanitizeHeader(header, sessionId);
    const category = resolveCategory(role, session.subagent);
    const sanitized = [];
    const turns = [];
    const turnRanges = [];
    const compaction = [];
    let titleLlmRequests = 0;
    let webSearchLlmRequests = 0;
    let compactionUnknown = 0;
    const unattributed = { assistantEvents: 0, withUsage: 0, withoutUsage: 0 };
    let open = null;

    const closeTurn = (slice, turn, { closed, interrupted = false, outcome = 'unknown', startIndex = -1, endIndex = -1 }) => {
        turnRanges.push({ startIndex, endIndex });
        turns.push(evaluateTurnRow({
            slice,
            turn,
            sessionRef: session.sessionRef,
            category,
            closed,
            interrupted,
            outcome,
            deriveTurnTokenUsage,
            parentSessionRef: session.parentSessionRef,
        }));
    };

    for (let index = 0; index < events.length; index += 1) {
        const event = sanitizeEvent(events[index]);
        if (!event) continue;
        sanitized.push(event);
        if (event.type === 'compaction/summary') {
            const row = compactionRow(event, compaction.length + 1, session.sessionRef, category, session.parentSessionRef);
            if (row.status === 'unknown') compactionUnknown += 1;
            compaction.push(row);
            continue;
        }
        if (AUX_EVENT_TYPES[event.type]) {
            if (AUX_EVENT_TYPES[event.type] === 'titleLlmRequests') titleLlmRequests += 1;
            else webSearchLlmRequests += 1;
            continue;
        }
        if (event.type === 'turn/start') {
            if (open) closeTurn(open.slice, open.turn, {
                closed: false, interrupted: true, startIndex: open.startIndex, endIndex: open.endIndex,
            });
            open = { turn: event.data?.turn, slice: [event], startIndex: index, endIndex: index };
            continue;
        }
        if (event.type === 'turn/end') {
            if (open) {
                open.slice.push(event);
                open.endIndex = index;
                const outcome = normalizeOutcome(event.data?.reason?.kind);
                closeTurn(open.slice, open.turn, {
                    closed: true, outcome, startIndex: open.startIndex, endIndex: open.endIndex,
                });
                open = null;
            }
            continue;
        }
        if (!open) {
            if (event.type === 'assistant/message' || event.type === 'assistant/attempt') {
                unattributed.assistantEvents += 1;
                if (usageSampleOf(event) === null) unattributed.withoutUsage += 1;
                else unattributed.withUsage += 1;
            }
            continue;
        }
        open.slice.push(event);
        open.endIndex = index;
    }
    if (open) closeTurn(open.slice, open.turn, {
        closed: false, startIndex: open.startIndex, endIndex: open.endIndex,
    });

    const projection = projectionSnapshot === undefined
        ? defaultProjectionRecord({ sessionRef: session.sessionRef, category, source: projectionSource, reason: 'projection-unavailable' })
        : projectionRowFromSnapshot(projectionSnapshot, { sessionRef: session.sessionRef, category, source: projectionSource, projectionKey });

    // Inherited prefix marker is derived from raw event intervals: a turn belongs
    // to the inherited fork seed only when its whole [start,end] range is inside
    // the first inheritedEventCount raw events. A partially copied turn is never
    // reported as inherited. Native projection/turn folds still cover the log.
    const inheritedTurns = isCount(inheritedEventCount) && inheritedEventCount > 0
        ? turnRanges.filter(range => range.startIndex >= 0 && range.endIndex >= range.startIndex
            && range.endIndex < inheritedEventCount).length: 0;

    return {
        kind: 'native-session-analysis',
        schema: NATIVE_SHADOW_SCHEMA,
        status: 'ok',
        session: {
            ...session,
            inheritedEventCount: isCount(inheritedEventCount) ? inheritedEventCount : 0,
            inheritedTurnPrefix: inheritedTurns,
        },
        category,
        role,
        tornTail: tornTail === true,
        eventCount: sanitized.length,
        turns,
        sessionProjection: projection,
        compaction,
        auxiliary: {
            titleLlmRequests,
            webSearchLlmRequests,
            unknownBilling: titleLlmRequests + webSearchLlmRequests + compactionUnknown,
        },
        unattributed,
        ...COST_FIELDS,
    };
}

/** Summarize turn rows; unknown turns are excluded from totals, never zero-filled. */
export function summarizeTurnRows(rows) {
    const list = Array.isArray(rows) ? rows : [];
    const provable = [];
    const unknownReasons = {};
    for (const row of list) {
        if (row.status === 'provable' && row.usage) provable.push(row);
        else {
            const reason = typeof row.reason === 'string' ? row.reason : 'unknown';
            unknownReasons[reason] = (unknownReasons[reason] || 0) + 1;
        }
    }
    const totals = {
        uncachedInputTokens: null,
        outputTokens: null,
        totalTokens: null,
        cacheReadTokens: null,
        cacheWriteTokens: null,
        reasoningTokens: null,
    };
    if (provable.length > 0) {
        totals.uncachedInputTokens = safeSum(provable.map(row => row.usage.uncachedInputTokens));
        totals.outputTokens = safeSum(provable.map(row => row.usage.outputTokens));
        totals.totalTokens = safeSum(provable.map(row => row.usage.totalTokens));
        const optional = key => provable.every(row => isCount(row.usage[key]))
            ? safeSum(provable.map(row => row.usage[key])) : null;
        totals.cacheReadTokens = optional('cacheReadTokens');
        totals.cacheWriteTokens = optional('cacheWriteTokens');
        totals.reasoningTokens = optional('reasoningTokens');
    }
    return {
        samples: list.length,
        provableTurns: provable.length,
        unknownTurns: list.length - provable.length,
        unknownReasons,
        provableSubtotal: totals,
        cost: null,
        costStatus: 'price-not-provided-by-dsh',
    };
}

/** Build a task-session view: provable turn subtotal + explicit completeness; never projection as task usage. */
export function buildTaskSessionUsage(analysis, { category = 'background-task' } = {}) {
    const summary = summarizeTurnRows(analysis?.turns ?? []);
    const status = typeof analysis?.status === 'string' ? analysis.status : 'unknown';
    const empty = status === 'ok' && summary.samples === 0;
    const complete = status === 'ok'
        && summary.samples > 0
        && summary.unknownTurns === 0
        && summary.provableTurns === summary.samples
        && analysis?.tornTail !== true;
    const completenessReason = complete ? null
        : status !== 'ok' ? (typeof analysis?.reason === 'string' ? analysis.reason : 'analysis-unavailable')
            : analysis?.tornTail === true ? 'torn-tail'
                : summary.samples === 0 ? 'no-turns'
                    : summary.unknownTurns > 0 ? 'unknown-turns-present'
                        : 'incomplete';
    return {
        kind: 'task-session-usage',
        schema: NATIVE_SHADOW_SCHEMA,
        category: analysis?.category === 'subagent' ? 'subagent' : category,
        sessionRef: analysis?.session?.sessionRef ?? null,
        complete,
        empty,
        completenessReason,
        provableTurns: summary.provableTurns,
        unknownTurns: summary.unknownTurns,
        unknownReasons: summary.unknownReasons,
        provableSubtotal: summary.provableSubtotal,
        sessionCumulativeSeparate: analysis?.sessionProjection ?? null,
        note: 'complete requires at least one provable turn and no unknown/torn turns; empty events are never complete and usage remains null, not zero; provableSubtotal covers complete provable turns only; sessionCumulativeSeparate is never task usage',
        cost: null,
        costStatus: 'price-not-provided-by-dsh',
    };
}

/** Summarize one session analysis; all categories remain separate and never cross-summed. */
export function summarizeSessionAnalysis(analysis) {
    const turns = summarizeTurnRows(analysis?.turns ?? []);
    const compactionSummary = summarizeTurnRows(analysis?.compaction ?? []);
    return {
        kind: 'native-session-summary',
        schema: NATIVE_SHADOW_SCHEMA,
        sessionRef: analysis?.session?.sessionRef ?? null,
        category: analysis?.category ?? 'other',
        subagent: analysis?.session?.subagent === true,
        tornTail: analysis?.tornTail === true,
        turns,
        sessionProjection: analysis?.sessionProjection ?? null,
        compaction: { ...compactionSummary, unknownBilling: compactionSummary.unknownTurns, rows: analysis?.compaction ?? [] },
        auxiliary: analysis?.auxiliary ?? { titleLlmRequests: 0, webSearchLlmRequests: 0, unknownBilling: 0 },
        unattributed: analysis?.unattributed ?? { assistantEvents: 0, withUsage: 0, withoutUsage: 0 },
        cost: null,
        costStatus: 'price-not-provided-by-dsh',
    };
}

/** Public rc.5 client loader. Uses the package public export; never copies upstream fold code. */
export function loadNativeTokenMeterClient({ runtimeRoot } = {}) {
    if (typeof runtimeRoot !== 'string' || runtimeRoot.length === 0) {
        throw new Error('runtimeRoot is required to resolve @deepseek-ai/dsh-token-meter/client');
    }
    const requireFromRuntime = createRequire(path.join(runtimeRoot, 'package.json'));
    const manifest = requireFromRuntime('@deepseek-ai/dsh-token-meter/package.json');
    if (!isObject(manifest) || manifest.version !== NATIVE_EXPECTED_VERSION) {
        throw new Error('unexpected @deepseek-ai/dsh-token-meter version');
    }
    const client = requireFromRuntime('@deepseek-ai/dsh-token-meter/client');
    if (!isObject(client) || typeof client.deriveTurnTokenUsage !== 'function') {
        throw new Error('deriveTurnTokenUsage export missing');
    }
    return Object.freeze({
        specifier: NATIVE_CLIENT_SPECIFIER,
        version: manifest.version,
        deriveTurnTokenUsage: client.deriveTurnTokenUsage,
    });
}

const NATIVE_METERING_SHADOW_ENV = 'XIAOMAN_NATIVE_METERING_SHADOW';
/** Explicit isolated opt-in only: no production config key and default off. */
export function isNativeMeteringShadowRequested(env = process.env) {
    return env?.[NATIVE_METERING_SHADOW_ENV] === '1'
        || env?.XIAOMAN_DSH_NATIVE_METERING_SHADOW === '1'
        || env?.DSH_NATIVE_METERING_SHADOW === '1';
}

export function resolveNativeMeteringRuntimeRoot(env = process.env) {
    const root = env?.DSH_RUNTIME_ROOT ?? env?.XIAOMAN_DSH_RUNTIME_ROOT ?? '';
    return typeof root === 'string' && root.trim() !== '' ? root.trim() : null;
}

/**
 * Build the real DSH rc.5 native metering shadow for isolated host verification.
 * Default returns null. Enable only with { enabled: true } or the explicit
 * isolated environment flag XIAOMAN_NATIVE_METERING_SHADOW=1 plus
 * DSH_RUNTIME_ROOT pointing at an installed 0.3.0-rc.5 runtime. Uses the public
 * @deepseek-ai/dsh-token-meter/client export and ctx.sessionProjections read.
 */
export function createNativeMeteringShadowAssembly(ctx, { env = process.env, enabled, runtimeRoot, log = () => {} } = {}) {
    const requested = enabled === true || (enabled !== false && isNativeMeteringShadowRequested(env));
    if (!requested) return null;
    const root = typeof runtimeRoot === 'string' && runtimeRoot.trim() !== '' ? runtimeRoot.trim() : resolveNativeMeteringRuntimeRoot(env);
    if (root === null) {
        log('warn', 'native metering shadow requested but DSH_RUNTIME_ROOT is missing; staying disabled');
        return null;
    }
    try {
        const client = loadNativeTokenMeterClient({ runtimeRoot: root });
        const resolveProjections = source => {
            if (!source || typeof source !== 'object') return null;
            const candidates = [source];
            try {
                const parent = source.ctx;
                if (parent && typeof parent === 'object' && parent !== source) candidates.push(parent);
            } catch { /* scoped context .ctx needs inject; get() below still works */ }
            for (const candidate of candidates) {
                try {
                    if (typeof candidate.get === 'function') {
                        const viaGet = candidate.get('sessionProjections');
                        if (viaGet && typeof viaGet.getProjections === 'function') return viaGet;
                    }
                } catch { /* scoped ctx property reads require inject; ctx.get remains available */ }
                try {
                    const direct = candidate.sessionProjections;
                    if (direct && typeof direct.getProjections === 'function') return direct;
                } catch { /* projection lookup is best effort */ }
            }
            return null;
        };
        const readProjection = ({ agent, session } = {}) => {
            if (!session || typeof session !== 'object') return null;
            const service = resolveProjections(agent) ?? resolveProjections(ctx);
            if (!service) return null;
            try {
                const snapshot = service.getProjections(session, [PROJECTION_KEY]);
                return snapshot && typeof snapshot === 'object' ? snapshot : null;
            } catch { return null; }
        };
        const shadow = new NativeMeteringShadow({
            enabled: true,
            deriveTurnTokenUsage: client.deriveTurnTokenUsage,
            readProjection,
        });
        log('info', 'native metering shadow enabled (isolated explicit opt-in, rc.5 client ' + client.version + ')');
        return shadow;
    } catch {
        log('warn', 'native metering shadow unavailable: rc.5 client/projection assembly failed; staying disabled');
        return null;
    }
}

/** Life host-model-call remains the existing producer-observed single source; never copied into sessions. */
export function lifeHostCallBoundary() {
    return Object.freeze({
        kind: 'life-host-model-call-boundary',
        coverage: LIFE_HOST_COVERAGE,
        nativeSessionFacts: false,
        existingProducer: 'model-invocation-journal',
        note: 'Host direct llm.stream calls have no DSH Session; keep the existing journal as the sole source and never copy its rows into native session turns.',
    });
}

/**
 * Async read-only adapter over public DSH Session Query. Reads header/events via
 * readSession and the cumulative projection via observeSession (or a live
 * session registry snapshot when supplied). No disk access, no writes.
 */
export async function analyzePersistedSession({
    sessionQuery,
    sessionId,
    deriveTurnTokenUsage,
    role = 'other',
    session = null,
    sessionProjections = null,
    signal,
} = {}) {
    if (!isObject(sessionQuery) || typeof sessionQuery.readSession !== 'function') {
        return analyzeSessionEvents({ events: null, sessionId, role, deriveTurnTokenUsage });
    }
    let snapshot;
    try {
        snapshot = await sessionQuery.readSession(sessionId);
    } catch {
        return analyzeSessionEvents({ events: null, sessionId, role, deriveTurnTokenUsage });
    }
    if (!isObject(snapshot) || !isObject(snapshot.session) || !Array.isArray(snapshot.events)) {
        return analyzeSessionEvents({ events: null, sessionId, role, deriveTurnTokenUsage });
    }
    let projectionSnapshot;
    let projectionSource = 'sessionQuery.observeSession';
    if (isObject(session) && sessionProjections && typeof sessionProjections.getProjections === 'function') {
        projectionSource = 'live.sessionProjections';
        try {
            projectionSnapshot = sessionProjections.getProjections(session, [PROJECTION_KEY]);
        } catch {
            projectionSnapshot = null;
        }
    } else if (typeof sessionQuery.observeSession === 'function') {
        let observation;
        try {
            observation = await sessionQuery.observeSession(sessionId, {
                projectionMode: 'all',
                ...(signal !== undefined ? { signal } : {}),
            });
            projectionSnapshot = observation?.projections;
        } catch {
            projectionSnapshot = null;
        } finally {
            // DSH rc.5 SessionObservation implements only [Symbol.dispose] (no .dispose method).
            // Release exactly once through the real disposable protocol; keep .dispose fallback for older doubles.
            try {
                if (observation !== null && observation !== undefined) {
                    const symbolDispose = observation[Symbol.dispose];
                    if (typeof symbolDispose === 'function') symbolDispose.call(observation);
                    else if (typeof observation.dispose === 'function') observation.dispose();
                }
            } catch { /* observation cleanup is best effort */ }
        }
    } else {
        projectionSnapshot = null;
    }
    const analysis = analyzeSessionEvents({
        header: snapshot.session,
        events: snapshot.events,
        sessionId,
        inheritedEventCount: snapshot.inheritedEventCount,
        role,
        deriveTurnTokenUsage,
        projectionSnapshot,
        projectionSource,
    });
    return {
        ...analysis,
        source: 'sessionQuery.readSession',
    };
}

/** Compare legacy in-memory rows with native shadow turn rows without replacing either side. */
export function compareMeteringRows({ legacyRows = [], nativeRows = [] } = {}) {
    const legacy = Array.isArray(legacyRows) ? legacyRows : [];
    const native = (Array.isArray(nativeRows) ? nativeRows : [])
        .filter(row => row?.kind === 'native-turn-usage' || row?.kind === 'native-turn-usage-unknown');
    const counts = {
        legacy: legacy.length,
        native: native.length,
        matched: 0,
        unmatchedLegacy: Math.max(0, legacy.length - native.length),
        unmatchedNative: Math.max(0, native.length - legacy.length),
        equal: 0,
        'value-diff': 0,
        'bucket-coverage-diff': 0,
        'native-unknown-legacy-reported': 0,
        'legacy-unknown-native-reported': 0,
        'both-unknown': 0,
        other: 0,
    };
    const differences = [];
    const pairs = Math.min(legacy.length, native.length);
    for (let index = 0; index < pairs; index += 1) {
        const oldRow = legacy[index] ?? {};
        const newRow = native[index] ?? {};
        counts.matched += 1;
        const oldReported = oldRow.status === 'observed-delta' && isObject(oldRow.usage);
        const newProvable = newRow.status === 'provable' && isObject(newRow.usage);
        let classification = 'other';
        let reason = null;
        let delta = null;
        if (oldReported && newProvable) {
            const fields = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'totalTokens'];
            const oldComplete = fields.every(key => isCount(oldRow.usage[key]));
            const newComplete = fields.every(key => isCount(newRow.usage[key]));
            if (!oldComplete || !newComplete) {
                classification = 'bucket-coverage-diff';
                reason = !newComplete ? 'native-optional-bucket-absent' : 'legacy-bucket-absent';
            } else {
                const bucketsEqual = fields.every(key => oldRow.usage[key] === newRow.usage[key]);
                if (bucketsEqual) classification = 'equal';
                else {
                    classification = 'value-diff';
                    reason = 'legacy-projection-delta-differs-from-native-turn-sums';
                    delta = Object.fromEntries(fields.map(key => [key, newRow.usage[key] - oldRow.usage[key]]));
                }
            }
        } else if (oldReported && !newProvable) {
            classification = 'native-unknown-legacy-reported';
            reason = typeof newRow.reason === 'string' ? newRow.reason : 'native-unknown';
        } else if (!oldReported && newProvable) {
            classification = 'legacy-unknown-native-reported';
            reason = typeof oldRow.status === 'string' ? oldRow.status : 'legacy-unknown';
        } else if (!oldReported && !newProvable) {
            classification = 'both-unknown';
            reason = `${typeof oldRow.status === 'string' ? oldRow.status : 'legacy-unknown'}|${typeof newRow.reason === 'string' ? newRow.reason : 'native-unknown'}`;
        }
        counts[classification] += 1;
        if (classification !== 'equal' && differences.length < 64) {
            differences.push({
                index,
                classification,
                reason,
                legacyStatus: typeof oldRow.status === 'string' ? oldRow.status : null,
                nativeStatus: typeof newRow.status === 'string' ? newRow.status : null,
                nativeReason: typeof newRow.reason === 'string' ? newRow.reason : null,
                ...(delta ? { nativeMinusLegacy: delta } : {}),
            });
        }
    }
    return {
        kind: 'native-metering-shadow-comparison',
        schema: NATIVE_SHADOW_SCHEMA,
        counts,
        differences,
        differencesTruncated: differences.length >= 64 && counts.matched - counts.equal > differences.length,
        legacyValuesUnchanged: true,
        note: 'Shadow comparison only; legacy rows remain authoritative externally and no cross-sum is produced.',
        cost: null,
        costStatus: 'price-not-provided-by-dsh',
    };
}

/** Compare one session's cumulative projection with provable turn totals; both remain separate. */
export function compareSessionProjectionWithTurns(analysis) {
    const projection = analysis?.sessionProjection;
    if (!isObject(projection) || projection.status !== 'provable' || !isObject(projection.usage)) {
        return {
            kind: 'projection-turn-comparison',
            schema: NATIVE_SHADOW_SCHEMA,
            comparable: false,
            equal: null,
            reason: typeof projection?.reason === 'string' ? projection.reason : 'projection-unavailable',
            projection: null,
            provableTurns: summarizeTurnRows(analysis?.turns ?? []).provableTurns,
            unknownTurns: summarizeTurnRows(analysis?.turns ?? []).unknownTurns,
            neverAdded: true,
        };
    }
    const summary = summarizeTurnRows(analysis?.turns ?? []);
    if (analysis?.tornTail === true || summary.unknownTurns > 0) {
        return {
            kind: 'projection-turn-comparison',
            schema: NATIVE_SHADOW_SCHEMA,
            comparable: false,
            equal: null,
            reason: analysis?.tornTail === true ? 'torn-tail' : 'unknown-turns-present',
            projection: cloneUsage(projection.usage),
            provableTurns: summary.provableTurns,
            unknownTurns: summary.unknownTurns,
            neverAdded: true,
        };
    }
    const totals = summary.provableSubtotal;
    const completeBuckets = TURN_BUCKETS.every(key => isCount(totals?.[key]));
    if (!completeBuckets) {
        return {
            kind: 'projection-turn-comparison',
            schema: NATIVE_SHADOW_SCHEMA,
            comparable: false,
            equal: null,
            reason: summary.provableTurns === 0 ? 'no-provable-turns' : 'optional-turn-bucket-absent',
            projection: cloneUsage(projection.usage),
            provableTurns: summary.provableTurns,
            unknownTurns: 0,
            neverAdded: true,
        };
    }
    const equal = TURN_BUCKETS.every(key => totals[key] === projection.usage[key]);
    return {
        kind: 'projection-turn-comparison',
        schema: NATIVE_SHADOW_SCHEMA,
        comparable: true,
        equal,
        reason: equal ? null : 'projection-differs-from-provable-turn-totals',
        projection: cloneUsage(projection.usage),
        provableTurns: summary.provableTurns,
        unknownTurns: 0,
        turnTotals: Object.fromEntries(TURN_BUCKETS.map(key => [key, totals[key]])),
        neverAdded: true,
    };
}

function cloneRow(row) {
    const copy = { ...row };
    if (isObject(copy.usage)) copy.usage = { ...copy.usage };
    if (Array.isArray(copy.attempts)) copy.attempts = copy.attempts.map(item => ({ ...item }));
    if (Array.isArray(copy.routes)) copy.routes = copy.routes.map(item => ({ ...item }));
    return copy;
}

/**
 * Default-off live shadow observer. Only constructed/activated when an injected
 * caller passes enabled:true and a native fold function. All failures are
 * swallowed as unknown/disabled diagnostics and never affect channel behavior.
 */
export class NativeMeteringShadow {
    #enabled;
    #derive;
    #readProjection;
    #now;
    #maxChats;
    #maxRows;
    #active = new Map();
    #observedSeq = new Map();
    #maxGeneration = new Map();
    #rows = [];
    #aux = [];
    #rejectedEvents = 0;
    #droppedRows = 0;
    #sequenceGaps = 0;
    #lastSequenceGap = null;

    constructor({
        enabled = false,
        deriveTurnTokenUsage = null,
        readProjection = null,
        now = Date.now,
        maxChats = 64,
        maxRows = 512,
    } = {}) {
        this.#enabled = enabled === true;
        this.#derive = typeof deriveTurnTokenUsage === 'function' ? deriveTurnTokenUsage : null;
        this.#readProjection = typeof readProjection === 'function' ? readProjection : null;
        this.#now = typeof now === 'function' ? now : Date.now;
        this.#maxChats = Number.isSafeInteger(maxChats) && maxChats > 0 ? maxChats : 64;
        this.#maxRows = Number.isSafeInteger(maxRows) && maxRows > 0 ? maxRows : 512;
    }

    get enabled() { return this.#enabled; }
    get status() {
        if (!this.#enabled) return 'disabled';
        return this.#derive ? 'active' : 'unavailable';
    }

    diagnostics() {
        return {
            status: this.status,
            activeChats: this.#active.size,
            retainedRows: this.#rows.length,
            retainedAuxiliary: this.#aux.length,
            rejectedEvents: this.#rejectedEvents,
            droppedRows: this.#droppedRows,
            sequenceGaps: this.#sequenceGaps,
            lastSequenceGap: this.#lastSequenceGap === null ? null : { ...this.#lastSequenceGap },
        };
    }

    #pushRow(chatId, scope, row) {
        this.#rows.push({
            chat: typeof scope.chat === 'string' ? scope.chat : chatId,
            account: scope.account,
            generation: scope.generation,
            row,
        });
        if (this.#rows.length > this.#maxRows) {
            this.#rows.shift();
            this.#droppedRows += 1;
        }
    }

    #pushAux(chatId, scope, type, category = 'other') {
        this.#aux.push({
            chat: typeof scope.chat === 'string' ? scope.chat : chatId,
            account: scope.account,
            generation: scope.generation,
            category,
            type,
        });
        if (this.#aux.length > 2048) this.#aux.shift();
    }

    #captureProjection(chatId, record, category) {
        const session = record.scope.session;
        const sessionRef = record.sessionRef;
        let snapshot = null;
        if (this.#readProjection) {
            try { snapshot = this.#readProjection({ agent: record.scope.agent, session }); } catch { snapshot = null; }
        }
        const row = projectionRowFromSnapshot(snapshot, { sessionRef, category });
        this.#pushRow(chatId, record.scope, row);
    }

    #finish(chatId, record, override = {}) {
        this.#active.delete(chatId);
        const header = isObject(record.scope.session?.header) ? record.scope.session.header : {};
        const subagent = header.origin === 'subagent' || (isCount(header.delegationDepth) && header.delegationDepth > 0);
        const category = resolveCategory(record.role, subagent);
        const parentSessionRef = parentSessionRefOf(record.scope);
        const unknownReason = override.reason ?? (record.invalid === true ? 'invalid-event-sequence' : null);
        let row;
        if (unknownReason) {
            row = {
                kind: 'native-turn-usage-unknown',
                sessionRef: record.sessionRef,
                turn: isCount(record.turn) ? record.turn : null,
                category,
                coverage: TURN_COVERAGE,
                status: 'unknown',
                usage: null,
                reason: unknownReason,
                outcome: override.outcome ?? 'unknown',
                retries: countType(record.slice, 'llm/retry'),
                attempts: attemptStats(record.slice),
                ...(parentSessionRef ? { parentSessionRef } : {}),
                ...COST_FIELDS,
            };
        } else {
            row = evaluateTurnRow({
                slice: record.slice,
                turn: record.turn,
                sessionRef: record.sessionRef,
                category,
                closed: override.closed === true,
                interrupted: override.interrupted === true,
                outcome: override.outcome ?? 'unknown',
                deriveTurnTokenUsage: this.#derive,
                parentSessionRef,
            });
        }
        this.#pushRow(chatId, record.scope, row);
        if (override.captureProjection === true) this.#captureProjection(chatId, record, category);
        return row;
    }

    #resolveFilter(scope) {
        if (scope === undefined || scope === null) {
            const keys = new Set();
            let sample = null;
            for (const entry of this.#rows) {
                if (sample === null) sample = entry;
                keys.add(String(entry.account) + '\0' + String(entry.generation));
            }
            for (const entry of this.#aux) {
                if (sample === null) sample = entry;
                keys.add(String(entry.account) + '\0' + String(entry.generation));
            }
            if (keys.size === 0) return { match: () => false, scopeRequired: false };
            if (keys.size > 1) return null;
            const account = sample.account;
            const generation = sample.generation;
            return {
                scopeRequired: false,
                match: entry => entry.account === account && entry.generation === generation,
            };
        }
        if (!isObject(scope)
            || typeof scope.account !== 'string' || scope.account.length === 0
            || !Number.isSafeInteger(scope.generation) || scope.generation <= 0) {
            return null;
        }
        const wantsChat = typeof scope.chat === 'string';
        return {
            scopeRequired: false,
            match: entry => entry.account === scope.account
                && entry.generation === scope.generation
                && (!wantsChat || entry.chat === scope.chat),
        };
    }

    #filtered(scope, { includeAux = false } = {}) {
        const filter = this.#resolveFilter(scope);
        if (filter === null) return { rows: [], aux: [], scopeRequired: true };
        const rows = this.#rows.filter(filter.match).map(entry => cloneRow(entry.row));
        if (!includeAux) return { rows, aux: [], scopeRequired: false };
        const aux = this.#aux.filter(filter.match).map(entry => ({ ...entry }));
        return { rows, aux, scopeRequired: false };
    }

    #generationKey(streamKey, snapshotScope) {
        return streamKey + '\0' + String(snapshotScope.account);
    }

    #isStaleGeneration(streamKey, snapshotScope) {
        if (!isCount(snapshotScope?.generation) || typeof snapshotScope?.account !== 'string') return false;
        const seen = this.#maxGeneration.get(this.#generationKey(streamKey, snapshotScope));
        return isCount(seen) && snapshotScope.generation < seen;
    }

    #noteGeneration(streamKey, snapshotScope) {
        if (!isCount(snapshotScope?.generation) || typeof snapshotScope?.account !== 'string') return;
        const key = this.#generationKey(streamKey, snapshotScope);
        const seen = this.#maxGeneration.get(key);
        if (isCount(seen) && seen >= snapshotScope.generation) return;
        if (seen === undefined && this.#maxGeneration.size >= 1024) {
            const oldest = this.#maxGeneration.keys().next().value;
            if (oldest !== undefined) this.#maxGeneration.delete(oldest);
        }
        this.#maxGeneration.set(key, snapshotScope.generation);
    }

    #admitObservedSequence(streamKey, snapshotScope, seq) {
        const identity = observationIdentity(streamKey, snapshotScope);
        let latest = this.#observedSeq.get(identity);
        if (latest && !sameBinding(latest.scope, snapshotScope)) {
            this.#observedSeq.delete(identity);
            latest = undefined;
        }
        let sequenceGap = 0;
        if (latest) {
            if (seq <= latest.seq) return { stale: true, sequenceGap: 0, latest: latest.seq };
            sequenceGap = seq - latest.seq - 1;
            if (sequenceGap > 0) {
                this.#sequenceGaps += sequenceGap;
                this.#lastSequenceGap = {
                    streamKey: hashStreamRef(streamKey),
                    fromSeq: latest.seq,
                    toSeq: seq,
                    missing: sequenceGap,
                };
            }
        } else if (this.#observedSeq.size >= 2048) {
            const oldest = this.#observedSeq.keys().next().value;
            if (oldest !== undefined) this.#observedSeq.delete(oldest);
        }
        this.#observedSeq.set(identity, { scope: snapshotScope, seq });
        return { stale: false, sequenceGap, latest: latest ? latest.seq : null };
    }

    #forgetObservedSequence(streamKey) {
        const prefix = streamKey + '\0';
        for (const key of [...this.#observedSeq.keys()]) {
            if (key.startsWith(prefix)) this.#observedSeq.delete(key);
        }
        for (const key of [...this.#maxGeneration.keys()]) {
            if (key.startsWith(prefix)) this.#maxGeneration.delete(key);
        }
    }

    observe(chatId, scope, event) {
        if (!this.#enabled || !this.#derive) return { recorded: false, status: this.status };
        if (typeof chatId !== 'string' || !isObject(event) || typeof event.type !== 'string') return { recorded: false, status: this.status };
        let streamKey = chatId;
        try {
            const type = event.type;
            const isCompaction = type === 'compaction/summary';
            const isAux = own(AUX_EVENT_TYPES, type);
            const relevant = TURN_EVENT_TYPES.has(type) || isCompaction || isAux;
            const snapshotScope = contextScope(scope);
            if (typeof snapshotScope.key === 'string' && snapshotScope.key.length > 0) streamKey = snapshotScope.key;
            const rowChat = typeof snapshotScope.chat === 'string' ? snapshotScope.chat : chatId;
            const valid = bindingValid(snapshotScope);
            let record = this.#active.get(streamKey);

            if (!relevant) {
                // Native sequence observation is separate from metering: a normal non-metering
                // event advances the trusted stream boundary but never creates rows or usage.
                if (!valid) return { recorded: false, status: this.status };
                const observedSeq = isCount(event.seq) ? event.seq : null;
                if (observedSeq === null) return { recorded: false, status: this.status };
                if (this.#isStaleGeneration(streamKey, snapshotScope)) {
                    this.#rejectedEvents += 1;
                    return { recorded: false, status: 'stale-generation' };
                }
                const admitted = this.#admitObservedSequence(streamKey, snapshotScope, observedSeq);
                if (admitted.stale) return { recorded: false, status: 'stale-sequence' };
                this.#noteGeneration(streamKey, snapshotScope);
                if (admitted.sequenceGap > 0) {
                    if (record && sameBinding(record.scope, snapshotScope)) record.invalid = true;
                    return { recorded: false, status: this.status, sequenceGap: admitted.sequenceGap };
                }
                return { recorded: false, status: this.status };
            }

            if (record && !sameBinding(record.scope, snapshotScope)) {
                const staleGeneration = record.scope?.account === snapshotScope.account
                    && isCount(record.scope?.generation) && isCount(snapshotScope.generation)
                    && snapshotScope.generation < record.scope.generation;
                if (staleGeneration) {
                    this.#rejectedEvents += 1;
                    return { recorded: false, status: 'stale-generation' };
                }
                this.#finish(streamKey, record, { reason: 'scope-changed' });
                record = this.#active.get(streamKey);
                if (type !== 'turn/start') return { recorded: true, status: 'scope-changed' };
            }

            if (!valid) {
                this.#rejectedEvents += 1;
                return { recorded: false, status: 'rejected-scope-or-sequence' };
            }

            const seq = isCount(event.seq) ? event.seq : null;
            if (seq === null) {
                if (record && type !== 'turn/start' && !isCompaction && !isAux) {
                    record.invalid = true;
                    if (type === 'turn/end') {
                        this.#finish(streamKey, record, { reason: 'invalid-event-sequence' });
                        return { recorded: true, status: 'unknown' };
                    }
                    return { recorded: true, status: 'invalid-sequence' };
                }
                this.#rejectedEvents += 1;
                return { recorded: false, status: 'rejected-scope-or-sequence' };
            }

            if (this.#isStaleGeneration(streamKey, snapshotScope)) {
                this.#rejectedEvents += 1;
                return { recorded: false, status: 'stale-generation' };
            }
            // Unified sequence admission for every classified event (turn, compaction, auxiliary);
            // non-metering events share the same trusted stream boundary.
            const admitted = this.#admitObservedSequence(streamKey, snapshotScope, seq);
            if (admitted.stale) return { recorded: false, status: 'stale-sequence' };
            this.#noteGeneration(streamKey, snapshotScope);
            const sequenceGap = admitted.sequenceGap;
            if (sequenceGap > 0 && record && sameBinding(record.scope, snapshotScope) && type !== 'turn/start') {
                record.invalid = true;
            }
            const withGap = result => sequenceGap > 0 ? { ...result, sequenceGap } : result;

            if (isCompaction || isAux) {
                const header = isObject(scope.session?.header) ? scope.session.header : {};
                const session = sanitizeHeader(header, sessionIdentity(scope.session));
                const category = resolveCategory(scope.role, session.subagent);
                if (isCompaction) {
                    const sanitized = sanitizeEvent(event);
                    const sequence = this.#rows.filter(entry =>
                        entry.chat === rowChat && (entry.row.kind === 'native-compaction-usage' || entry.row.kind === 'native-compaction-usage-unknown')).length + 1;
                    this.#pushRow(streamKey, snapshotScope, compactionRow(sanitized, sequence, session.sessionRef, category, session.parentSessionRef));
                } else {
                    this.#pushAux(streamKey, snapshotScope, AUX_EVENT_TYPES[type], category);
                }
                return withGap({ recorded: true, status: 'auxiliary' });
            }

            if (type === 'turn/start') {
                if (record) this.#finish(streamKey, record, { reason: 'interrupted-turn' });
                if (!isCount(event.data?.turn) || event.data.turn <= 0) {
                    this.#rejectedEvents += 1;
                    return { recorded: false, status: 'rejected-scope-or-sequence' };
                }
                if (this.#active.size >= this.#maxChats) {
                    this.#droppedRows += 1;
                    this.#rejectedEvents += 1;
                    return { recorded: false, status: 'active-capacity' };
                }
                const sanitized = sanitizeEvent(event);
                if (!sanitized) {
                    this.#rejectedEvents += 1;
                    return { recorded: false, status: 'rejected-scope-or-sequence' };
                }
                const sessionRef = hashSessionRef(sessionIdentity(scope.session));
                this.#active.set(streamKey, {
                    scope: snapshotScope,
                    role: typeof scope.role === 'string' ? scope.role : 'foreground',
                    turn: event.data.turn,
                    slice: [sanitized],
                    lastSeq: seq,
                    invalid: false,
                    startedAt: this.#now(),
                    sessionRef,
                });
                return withGap({ recorded: true, status: 'turn-started' });
            }

            if (!record) return { recorded: false, status: 'no-active-turn' };
            if (seq <= record.lastSeq) {
                record.invalid = true;
                if (type === 'turn/end') {
                    this.#finish(streamKey, record, { reason: 'invalid-event-sequence' });
                    return { recorded: true, status: 'unknown' };
                }
                return { recorded: true, status: 'invalid-sequence' };
            }
            record.lastSeq = seq;
            const sanitized = sanitizeEvent(event);
            if (sanitized) record.slice.push(sanitized);
            if (type === 'turn/end') {
                const outcome = normalizeOutcome(event.data?.reason?.kind);
                const row = this.#finish(streamKey, record, {
                    closed: true,
                    outcome,
                    captureProjection: valid,
                });
                return withGap({ recorded: true, status: row.status, row: cloneRow(row) });
            }
            return withGap({ recorded: true, status: 'buffered' });
        } catch {
            this.#active.delete(streamKey);
            this.#rejectedEvents += 1;
            return { recorded: false, status: 'observer-error' };
        }
    }

    forget(streamKey) {
        const record = this.#active.get(streamKey);
        this.#forgetObservedSequence(streamKey);
        if (!record) return null;
        try {
            return cloneRow(this.#finish(streamKey, record, { reason: 'interrupted-turn' }));
        } catch {
            this.#active.delete(streamKey);
            return null;
        }
    }

    dispose() {
        for (const chatId of [...this.#active.keys()]) this.forget(chatId);
        this.#active.clear();
        this.#observedSeq.clear();
        this.#maxGeneration.clear();
    }

    snapshot(scope) {
        if (!this.#enabled) return [];
        return this.#filtered(scope).rows;
    }

    summary(scope) {
        const base = {
            kind: 'native-metering-shadow-summary',
            schema: NATIVE_SHADOW_SCHEMA,
            status: this.status,
            cost: null,
            costStatus: 'price-not-provided-by-dsh',
        };
        if (!this.#enabled) return { ...base, samples: 0 };
        const emptyTurnSummary = summarizeTurnRows([]);
        const emptyByCategory = () => Object.fromEntries(CATEGORIES.map(category => [category, summarizeTurnRows([])]));
        const { rows, aux, scopeRequired } = this.#filtered(scope, { includeAux: true });
        if (scopeRequired) {
            return {
                ...base,
                scopeRequired: true,
                scopeError: 'scope-required',
                samples: 0,
                turns: emptyTurnSummary,
                byCategory: emptyByCategory(),
                subagent: emptyTurnSummary,
                subagentCompaction: { ...emptyTurnSummary, unknownBilling: 0 },
                subagentSessionProjections: [],
                sessionProjections: [],
                compaction: { ...emptyTurnSummary, unknownBilling: 0 },
                auxiliary: { titleLlmRequests: 0, webSearchLlmRequests: 0, unknownBilling: 0 },
                subagentAuxiliary: { titleLlmRequests: 0, webSearchLlmRequests: 0, unknownBilling: 0 },
                neverMerged: 'scope account+generation is required when multiple account/generation partitions exist; rows are never cross-summed',
            };
        }
        const turnRows = rows.filter(row => row.kind === 'native-turn-usage' || row.kind === 'native-turn-usage-unknown');
        const compactionRows = rows.filter(row => row.kind.startsWith('native-compaction'));
        const projectionRows = rows.filter(row => row.kind.startsWith('native-session-projection'));
        const subagentTurnRows = turnRows.filter(row => row.category === 'subagent');
        const parentTurnRows = turnRows.filter(row => row.category !== 'subagent');
        const subagentCompactionRows = compactionRows.filter(row => row.category === 'subagent');
        const parentCompactionRows = compactionRows.filter(row => row.category !== 'subagent');
        const subagentProjectionRows = projectionRows.filter(row => row.category === 'subagent');
        const parentProjectionRows = projectionRows.filter(row => row.category !== 'subagent');
        const byCategory = {};
        for (const category of CATEGORIES) {
            byCategory[category] = summarizeTurnRows(turnRows.filter(row => row.category === category));
        }
        const auxCounts = { titleLlmRequests: 0, webSearchLlmRequests: 0 };
        const subagentAuxCounts = { titleLlmRequests: 0, webSearchLlmRequests: 0 };
        for (const entry of aux) {
            const target = entry.category === 'subagent' ? subagentAuxCounts : auxCounts;
            if (entry.type === 'titleLlmRequests') target.titleLlmRequests += 1;
            else if (entry.type === 'webSearchLlmRequests') target.webSearchLlmRequests += 1;
        }
        const compactionSummary = summarizeTurnRows(parentCompactionRows);
        const subagentCompactionSummary = summarizeTurnRows(subagentCompactionRows);
        return {
            ...base,
            samples: parentTurnRows.length,
            turns: summarizeTurnRows(parentTurnRows),
            byCategory,
            subagent: summarizeTurnRows(subagentTurnRows),
            subagentCompaction: {
                ...subagentCompactionSummary,
                unknownBilling: subagentCompactionSummary.unknownTurns,
            },
            subagentSessionProjections: subagentProjectionRows,
            sessionProjections: parentProjectionRows,
            compaction: {
                ...compactionSummary,
                unknownBilling: compactionSummary.unknownTurns,
            },
            auxiliary: {
                ...auxCounts,
                unknownBilling: auxCounts.titleLlmRequests + auxCounts.webSearchLlmRequests + compactionSummary.unknownTurns,
            },
            subagentAuxiliary: {
                ...subagentAuxCounts,
                unknownBilling: subagentAuxCounts.titleLlmRequests + subagentAuxCounts.webSearchLlmRequests + subagentCompactionSummary.unknownTurns,
            },
            neverMerged: 'turn rows, session cumulative projection, compaction, auxiliary requests, subagent streams and Life host journal are kept separate',
        };
    }
}

/** Factory: disabled unless explicitly enabled with a native fold function. */
export function createNativeMeteringShadow(options = {}) {
    return new NativeMeteringShadow(options);
}
