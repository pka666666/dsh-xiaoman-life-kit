/**
 * Conservative group text recovery (clean-room implementation).
 *
 * A group send can fail ambiguously AFTER QQ accepted it.  The only repair is
 * to read recent history and recognise our own exact message; this module
 * never issues a second send write.  If history is unavailable, malformed or
 * inconclusive the caller keeps the original failure.
 */
const DEFAULT_DELAYS = Object.freeze([250, 650]);
const textOnlySegments = new Set(['text', 'reply']);

export const GROUP_RECOVERY_DEFAULTS = Object.freeze({
    enabled: true,
    delaysMs: DEFAULT_DELAYS,
    historyCount: 12,
    probeTimeoutMs: 4000,
});

export function normalizeGroupRecoverySettings(raw = {}) {
    const src = raw !== null && typeof raw === 'object' ? raw : {};
    const delays = Array.isArray(src.delaysMs)
        ? src.delaysMs.map(Number).filter(n => Number.isFinite(n) && n > 0).map(n => Math.max(50, Math.min(5000, Math.round(n)))).slice(0, 3)
        : [...DEFAULT_DELAYS];
    const count = Number(src.historyCount);
    const budget = Number(src.probeTimeoutMs);
    return {
        enabled: src.enabled !== false,
        delaysMs: delays.length > 0 ? delays : [...DEFAULT_DELAYS],
        historyCount: Number.isFinite(count) ? Math.max(4, Math.min(30, Math.round(count))) : GROUP_RECOVERY_DEFAULTS.historyCount,
        probeTimeoutMs: Number.isFinite(budget) ? Math.max(500, Math.min(15000, Math.round(budget))) : GROUP_RECOVERY_DEFAULTS.probeTimeoutMs,
    };
}

/** Classify a failure without sending anything. Permanent wins over vague text. */
export function classifyGroupSendFailure(error) {
    const rawCode = error?.retcode ?? error?.response?.retcode ?? error?.data?.retcode ?? error?.code;
    const retcode = Number.isFinite(Number(rawCode)) && rawCode !== '' && rawCode !== null ? Number(rawCode) : undefined;
    const text = [
        error instanceof Error ? error.message : (typeof error === 'string' ? error : ''),
        error?.wording,
        error?.response?.message,
        error?.response?.wording,
        error?.data?.message,
    ].filter(Boolean).join(' ');
    const c = retcode ?? (() => {
        const m = /\b(?:retcode|result|code)\b\D{0,8}(\d{1,6})/i.exec(text);
        return m ? Number(m[1]) : undefined;
    })();
    if (c === 120 || /禁言|muted|\bbanned\b/i.test(text)) {
        return { kind: 'permanent', category: 'muted', ...(c !== undefined ? { retcode: c } : {}) };
    }
    if (c === 110 || /not\s+in\s+group|不在该群|已退群|被移出|踢出|\bkicked\b/i.test(text)) {
        return { kind: 'permanent', category: 'kicked', ...(c !== undefined ? { retcode: c } : {}) };
    }
    if (c === 241 || /result\s*[=:]?\s*241\b|delivery\s+(?:was\s+)?not\s+confirmed|timed?\s*out|timeout|ETIMEDOUT|ECONNRESET|socket\s+hang\s+up|connection\s+(?:closed|lost)|websocket[^.]*\bclosed\b|结果未知|结果不确定|未确认|unknown\s+(?:result|outcome)/i.test(text)) {
        return { kind: 'ambiguous', category: 'ambiguous', ...(c !== undefined ? { retcode: c } : {}) };
    }
    return { kind: 'other', category: 'other', ...(c !== undefined ? { retcode: c } : {}) };
}

/** True only for ordinary text (optionally with one leading reply segment). */
export function isPlainTextGroupMessage(message) {
    if (!Array.isArray(message) || message.length === 0) return false;
    let sawText = false;
    for (let i = 0; i < message.length; i += 1) {
        const type = String(message[i]?.type ?? '').toLowerCase();
        if (type === 'reply' && i === 0) continue;
        if (type !== 'text') return false;
        if (String(message[i]?.data?.text ?? '') !== '') sawText = true;
    }
    return sawText;
}

function cqUnescape(s) {
    return String(s ?? '').replace(/&#91;/g, '[').replace(/&#93;/g, ']').replace(/&#44;/g, ',').replace(/&amp;/g, '&');
}

/**
 * Comparable content for structured segments or CQ/plain strings.  This is
 * intentionally stricter than a "contains" search: exact body + exact reply.
 */
export function messageFingerprint(message) {
    const texts = [];
    const media = [];
    let replyId = '';
    if (Array.isArray(message)) {
        for (const seg of message) {
            const type = String(seg?.type ?? '').toLowerCase();
            const data = seg?.data && typeof seg.data === 'object' ? seg.data : {};
            if (type === 'text') texts.push(String(data.text ?? ''));
            else if (type === 'reply') { if (!replyId && data.id != null) replyId = String(data.id).trim(); }
            else if (type === 'at') texts.push('@' + String(data.qq ?? '').trim());
            else if (['image', 'record', 'video', 'file', 'mface', 'face'].includes(type)) media.push(type);
        }
    } else if (typeof message === 'string') {
        let cursor = 0;
        const re = /\[CQ:([a-zA-Z0-9_-]+)([^\]]*)\]/g;
        let m;
        while ((m = re.exec(message)) !== null) {
            if (m.index > cursor) texts.push(message.slice(cursor, m.index));
            const type = m[1].toLowerCase();
            const attrs = m[2] ?? '';
            if (type === 'reply') { const r = /(?:^|,)id=([^,\]]+)/.exec(attrs.replace(/^,/, ',')); if (r && !replyId) replyId = cqUnescape(r[1]).trim(); }
            else if (type === 'at') { const a = /(?:^|,)qq=([^,\]]+)/.exec(attrs); if (a) texts.push('@' + cqUnescape(a[1]).trim()); }
            else if (['image', 'record', 'video', 'file', 'mface', 'face'].includes(type)) media.push(type);
            cursor = re.lastIndex;
        }
        if (cursor < message.length) texts.push(message.slice(cursor));
    }
    const text = cqUnescape(texts.join('')).replace(/\r\n?/g, '\n').trim();
    return { text, replyId, mediaTypes: media, hasText: text.length > 0 };
}

/** Bounded id memory, isolated by bot account then group. */
export class ConfirmedGroupMessages {
    constructor({ maxGroups = 200, maxPerGroup = 250 } = {}) {
        this.maxGroups = maxGroups;
        this.maxPerGroup = maxPerGroup;
        this.buckets = new Map();
    }
    key(selfId, groupId) { return String(selfId ?? '').trim() + ':' + String(groupId ?? '').trim(); }
    has(selfId, groupId, messageId) {
        const bucket = this.buckets.get(this.key(selfId, groupId));
        return bucket !== undefined && bucket.has(String(messageId ?? '').trim());
    }
    mark(selfId, groupId, messageId) {
        const sid = String(selfId ?? '').trim();
        const gid = String(groupId ?? '').trim();
        const mid = String(messageId ?? '').trim();
        if (!sid || !gid || !mid) return false;
        const key = this.key(sid, gid);
        let bucket = this.buckets.get(key);
        if (bucket === undefined) {
            bucket = new Set();
            this.buckets.set(key, bucket);
        } else {
            this.buckets.delete(key);
            this.buckets.set(key, bucket);
        }
        bucket.add(mid);
        while (bucket.size > this.maxPerGroup) bucket.delete(bucket.values().next().value);
        while (this.buckets.size > this.maxGroups) this.buckets.delete(this.buckets.keys().next().value);
        return true;
    }
    clear() { this.buckets.clear(); }
    get size() { let n = 0; for (const b of this.buckets.values()) n += b.size; return n; }
}

function toEpochMs(value) {
    const n = Number(value);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return n < 1e12 ? n * 1000 : n;
}

function historyList(response) {
    if (Array.isArray(response)) return response;
    if (response !== null && typeof response === 'object') {
        if (Array.isArray(response.messages)) return response.messages;
        if (response.data !== null && typeof response.data === 'object') {
            if (Array.isArray(response.data.messages)) return response.data.messages;
            if (Array.isArray(response.data)) return response.data;
        }
    }
    return null;
}

/**
 * Return {status:'matched', messageId} only when a bot-authored, exact body +
 * reply-id match falls in the bounded window. Last 5s accounts for clock skew;
 * future tolerance is small and bounded. Missing timestamps never confirm.
 */
export function matchRecoveredHistory({ history, selfId, groupId, message, startedAtMs, nowMs, registry }) {
    const sid = String(selfId ?? '').trim();
    const gid = String(groupId ?? '').trim();
    const target = messageFingerprint(message);
    if (!sid || !gid || !target.hasText || target.mediaTypes.length > 0) return { status: 'unavailable' };
    if (!Number.isFinite(startedAtMs) || !Number.isFinite(nowMs) || nowMs < startedAtMs - 1000) return { status: 'unavailable' };
    const minTime = startedAtMs - 5000;
    const maxTime = nowMs + 15000;
    const hits = [];
    for (const item of history) {
        if (item === null || typeof item !== 'object') continue;
        const author = String(item.user_id ?? item.sender?.user_id ?? '').trim();
        if (author !== sid) continue;
        const rawId = item.message_id;
        if (rawId === undefined || rawId === null || String(rawId).trim() === '') continue;
        const mid = String(rawId).trim();
        if (registry?.has(sid, gid, mid)) continue;
        const t = toEpochMs(item.time ?? item.timestamp ?? item.message_time);
        if (t <= 0 || t < minTime || t > maxTime) continue;
        const got = messageFingerprint(item.message ?? item.raw_message ?? '');
        if (!got.hasText || got.mediaTypes.length > 0 || got.text !== target.text) continue;
        if ((got.replyId || target.replyId) && got.replyId !== target.replyId) continue;
        hits.push({ messageId: mid, t });
    }
    if (hits.length === 0) return { status: 'not-found' };
    hits.sort((a, b) => b.t - a.t);
    return { status: 'matched', messageId: hits[0].messageId };
}

function wait(ms) { return new Promise(resolve => { const timer = setTimeout(resolve, ms); timer.unref?.(); }); }

function withDeadline(promise, ms) {
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('history probe timeout')), Math.max(1, ms)); timer.unref?.(); });
    return Promise.race([Promise.resolve(promise), timeout]).finally(() => clearTimeout(timer));
}

export class GroupSendRecovery {
    constructor({ call, selfId, settings = {}, now = () => Date.now(), sleep = wait, registry = new ConfirmedGroupMessages(), trace, log } = {}) {
        this.call = call;
        this.selfId = selfId;
        this.settings = normalizeGroupRecoverySettings(settings);
        this.now = now;
        this.sleep = sleep;
        this.registry = registry;
        this.trace = trace;
        this.log = log;
    }
    markConfirmed(groupId, messageId) {
        let sid = '';
        try { sid = String(this.selfId?.() ?? '').trim(); } catch { /* unavailable identity cannot key the registry */ }
        if (sid) return this.registry.mark(sid, groupId, messageId);
        return false;
    }
    isConfirmed(groupId, messageId) {
        let sid = '';
        try { sid = String(this.selfId?.() ?? '').trim(); } catch { /* ignore */ }
        return sid !== '' && this.registry.has(sid, groupId, messageId);
    }
    async recover({ groupId, message, startedAtMs }) {
        const cfg = this.settings;
        if (!cfg.enabled) return { status: 'disabled' };
        if (typeof this.call !== 'function') return { status: 'unavailable' };
        let sid = '';
        try { sid = String(await this.selfId?.() ?? '').trim(); } catch { sid = ''; }
        if (!sid || String(groupId ?? '').trim() === '') return { status: 'unavailable', reason: 'no-account' };
        const fp = messageFingerprint(message);
        if (!fp.hasText || fp.mediaTypes.length > 0) return { status: 'unavailable', reason: 'not-text' };
        const deadline = this.now() + cfg.probeTimeoutMs;
        let sawValidHistory = false;
        const numericGroup = Number(groupId);
        const gidParam = Number.isSafeInteger(numericGroup) && numericGroup > 0 ? numericGroup : groupId;
        for (let i = 0; i < cfg.delaysMs.length; i += 1) {
            const left = deadline - this.now();
            if (left <= 20) break;
            await this.sleep(Math.min(cfg.delaysMs[i], left));
            const remaining = deadline - this.now();
            if (remaining <= 20) break;
            try {
                const res = await withDeadline(this.call('get_group_msg_history', { group_id: gidParam, count: cfg.historyCount }), Math.min(remaining, cfg.probeTimeoutMs));
                const list = historyList(res);
                if (list === null) continue;
                sawValidHistory = true;
                const hit = matchRecoveredHistory({ history: list, selfId: sid, groupId: String(groupId), message, startedAtMs, nowMs: this.now(), registry: this.registry });
                if (hit.status === 'matched') {
                    this.registry.mark(sid, String(groupId), hit.messageId);
                    this.log?.('info', '群文本发送歧义已由历史确认送达: group=' + String(groupId) + ' message_id=' + hit.messageId);
                    return hit;
                }
            } catch (error) {
                this.log?.('debug', '群文本回查暂不可用: ' + (error instanceof Error ? error.message : String(error)));
            }
        }
        return { status: sawValidHistory ? 'not-found' : 'unavailable' };
    }
}
