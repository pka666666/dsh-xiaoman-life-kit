/**
 * Streaming first reply for clean owner-private turns (clean-room design).
 *
 * The host publishes transient `agent/assistant-stream` frames containing
 * visible text deltas. A ticket binds one dispatched source message to its
 * chat, session and turn; the first complete visible unit is sent at once.
 * Durable assistant text and turn/end are reconciled against what was really
 * accepted by the outbound pipeline, so the tail is never blindly replayed.
 * No visible text means no synthetic acknowledgement.
 */
const SILENCE = '[[不回]]';
const CLOSERS = new Set(['”', '’', '」', '』', '）', ')', '】', '》', '"', "'", '’', '…']);

export function normalizeStreamReplySettings(raw = {}) {
    const s = raw !== null && typeof raw === 'object' ? raw : {};
    const n = Number(s.maxFirstBubbleChars);
    return {
        enabled: s.enabled === true,
        maxFirstBubbleChars: Number.isFinite(n) ? Math.max(40, Math.min(1000, Math.round(n))) : 360,
    };
}

function stripForSilence(text) {
    return String(text ?? '').replace(/[\s\u3000"'\u0060\u201c\u201d\u2018\u2019\u300c\u300d\uff3b\uff3d]/g, '');
}
function isSilent(text) { return stripForSilence(text) === SILENCE; }
function startsWithSilent(text) { return String(text ?? '').trimStart().startsWith(SILENCE); }
function cleanPiece(text) { return String(text ?? '').trim(); }

/**
 * Inspect the current attempt text. Returns null while more characters are
 * needed, {kind:'silent'|'skip'} for control-only output, or
 * {kind:'bubble', raw, rest} for the first complete visible unit.
 */
export function takeFirstStreamUnit(rawInput, maxChars = 360) {
    const raw = typeof rawInput === 'string' ? rawInput : '';
    const leading = raw.match(/^\s*/)?.[0].length ?? 0;
    if (leading >= raw.length) return null;
    const pending = raw.slice(leading);
    if (pending.startsWith(SILENCE)) return { kind: 'silent' };
    if (pending.length < SILENCE.length && SILENCE.startsWith(pending.trimEnd())) return null;
    if (pending.startsWith('[[') && !pending.startsWith('[[reply:')) return { kind: 'skip' };
    let bodyStart = 0;
    if (pending.startsWith('[[reply:')) {
        const close = pending.indexOf(']]');
        if (close < 0) return null;
        bodyStart = close + 2;
        while (bodyStart < pending.length && /\s/.test(pending[bodyStart])) bodyStart += 1;
        if (bodyStart >= pending.length) return null;
    }
    let end = -1;
    const limit = Math.min(pending.length, bodyStart + maxChars + 80);
    for (let i = bodyStart; i < limit; i += 1) {
        const ch = pending[i];
        if (ch === '\r' || ch === '\n') { end = i + (ch === '\r' && pending[i + 1] === '\n' ? 2 : 1); break; }
        if ('。！？!?'.includes(ch)) {
            let j = i + 1;
            while (j < pending.length && CLOSERS.has(pending[j])) j += 1;
            // A punctuation mark at the current frontier is already a complete unit.
            end = j;
            break;
        }
        if (ch === '…' && pending[i + 1] === '…') { end = i + 2; break; }
    }
    const marker = pending.indexOf('[[', bodyStart);
    if (marker >= 0 && (end < 0 || marker < end)) {
        end = marker;
        if (end === bodyStart) return { kind: 'skip' };
    }
    if (end < 0) {
        if (pending.length - bodyStart < maxChars) return null;
        end = bodyStart + maxChars;
        for (let back = end; back > bodyStart + Math.floor(maxChars * 0.65); back -= 1) {
            if (/\s/.test(pending[back - 1] ?? '')) { end = back; break; }
        }
        // Do not cut a surrogate pair / emoji in half.
        const code = pending.charCodeAt(end - 1);
        if (code >= 0xD800 && code <= 0xDBFF) end -= 1;
    }
    const unit = cleanPiece(pending.slice(0, end));
    if (unit === '' || isSilent(unit)) return unit === '' ? null : { kind: 'silent' };
    if (startsWithSilent(unit)) return { kind: 'silent' };
    return { kind: 'bubble', raw: unit, rest: pending.slice(end) };
}

/**
 * Remove already-delivered prefix pieces from a durable final text. Returns
 * the unsent tail (trimmed), or '' when everything was already delivered.
 * If even the first piece does not match, the final text is treated as new.
 */
export function alignFinalTail(finalRaw, sentRawTexts = []) {
    const finalText = String(finalRaw ?? '');
    let rest = finalText.trimStart();
    if (rest === '') return '';
    let consumed = 0;
    for (const raw of Array.isArray(sentRawTexts) ? sentRawTexts : []) {
        const piece = cleanPiece(raw);
        if (piece === '') continue;
        if (!rest.startsWith(piece)) break;
        rest = rest.slice(piece.length).replace(/^\s+/, '');
        consumed += 1;
    }
    if (consumed === 0) return finalText.trim();
    return rest.trim();
}

export class StreamFirstReply {
    constructor({ sendToChat, log, isOwnerPrivate, isCurrent, trace, settings = {}, now = () => Date.now() } = {}) {
        this.sendToChat = sendToChat;
        this.log = log ?? (() => {});
        this.isOwnerPrivate = isOwnerPrivate ?? (() => false);
        this.isCurrent = isCurrent ?? (() => true);
        this.trace = trace;
        this.cfg = normalizeStreamReplySettings(settings);
        this.now = now;
        this.pending = new Map();       // chatId -> tickets waiting for turn/start
        this.active = new Map();        // chatId -> current ticket
        this.activeBySession = new Map();
        this.recent = [];
        this.seq = 0;
    }
    get enabled() { return this.cfg.enabled; }
    _ticketList(chatId) {
        return [...(this.pending.get(chatId) ?? []), ...(this.active.has(chatId) ? [this.active.get(chatId)] : [])];
    }
    _cancel(ticket, reason) {
        if (ticket === undefined || ticket === null) return;
        if (ticket.status === 'done') return;
        ticket.cancelled = true;
        ticket.cancelReason = reason;
        if (ticket.status === 'pending') ticket.status = 'cancelled';
        this.log('debug', '首泡票据取消: ' + ticket.id + ' reason=' + reason);
        this.trace?.(ticket.chatId, { stage: 'interim', ok: false, reason: '首泡票据取消（' + reason + '）' });
    }
    /** Arm a ticket only after a real clean owner-private message was dispatched. */
    arm({ chatId, sessionId, sourceMessageId, userId, receivedAt } = {}) {
        if (!this.cfg.enabled || !isNonEmpty(chatId) || !isNonEmpty(sessionId) || !isNonEmpty(sourceMessageId) || !this.isOwnerPrivate(chatId)) return null;
        if (String(chatId) !== 'private:' + String(userId ?? '')) return null;
        const ticket = {
            id: 'sr-' + (++this.seq), chatId: String(chatId), sessionId: String(sessionId),
            sourceMessageId: String(sourceMessageId).trim(), userId: String(userId), receivedAt: Number(receivedAt) || this.now(),
            status: 'pending', cancelled: false, cancelReason: '', turn: undefined,
            attempts: new Map(), latestByStep: new Map(), sentByStep: new Map(), firstSent: false,
            handledMessages: new Set(), final: undefined, delivered: [], chain: Promise.resolve(), createdAt: this.now(),
        };
        const list = this.pending.get(ticket.chatId) ?? [];
        list.push(ticket);
        this.pending.set(ticket.chatId, list);
        return ticket;
    }
    owns(chatId, sessionId) {
        const t = this.active.get(chatId);
        return t !== undefined && !t.yielded && (sessionId === undefined || t.sessionId === String(sessionId));
    }
    ownsChat(chatId) {
        const t = this.active.get(chatId);
        return t !== undefined && !t.yielded;
    }
    /** A newer owner message only supersedes tickets that have NOT started a turn yet.
     *  Once a ticket is active it is bound to a real host turn. A newer owner message
     *  arriving during that turn is queued or steered into the SAME turn by the host
     *  (bridge records that as 补充指令插话), so the active ticket must stay alive:
     *  onTurnEnd() still claims ownership of that turn, and cancelling it here made
     *  both paths skip the durable final text (2026-12-28 10:26:20 real incident:
     *  qq_send_text progress went out, final 278-char answer was dropped after a
     *  steered supplement cancelled sr-2 with source-changed).
     *  Pending tickets that are superseded are cancelled AND removed from the pending
     *  queue: if that older turn still starts, no ticket owns it and the normal
     *  interim/durable path delivers its reply instead of a cancelled ticket
     *  swallowing it. Active tickets are only cancelled by recall/stop/reset/yield. */
    noteIncoming({ chatId, userId, messageId } = {}) {
        if (!this.cfg.enabled || !this.isOwnerPrivate(chatId)) return;
        const ref = /^private:(\d+)$/.exec(String(chatId));
        if (!ref || ref[1] !== String(userId ?? '')) return;
        const mid = messageId === undefined || messageId === null ? '' : String(messageId);
        const list = this.pending.get(chatId);
        if (list === undefined || list.length === 0) return;
        const remaining = list.filter((ticket) => {
            if (mid !== '' && ticket.sourceMessageId === mid) return true;
            if (ticket.status !== 'pending') return true;
            this._cancel(ticket, 'source-changed');
            return false;
        });
        if (remaining.length === 0) this.pending.delete(chatId);
        else this.pending.set(chatId, remaining);
    }
    noteSourceRecalled(chatId, messageId) {
        if (!this.cfg.enabled) return;
        const mid = messageId === undefined || messageId === null ? '' : String(messageId);
        if (mid === '') return;
        for (const ticket of this._ticketList(chatId)) {
            if (ticket.sourceMessageId === mid) this._cancel(ticket, 'source-recalled');
        }
    }
    /** OneBot recall notices, private friend recall and group recall. */
    noteRecall(event) {
        if (!this.cfg.enabled || event === null || typeof event !== 'object' || event.post_type !== 'notice') return;
        const mid = event.message_id ?? event.msg_id;
        if (mid === undefined || mid === null) return;
        if (event.notice_type === 'friend_recall') {
            this.noteSourceRecalled('private:' + String(event.user_id ?? ''), mid);
        } else if (event.notice_type === 'group_recall') {
            this.noteSourceRecalled('group:' + String(event.group_id ?? ''), mid);
        }
    }
    cancelChat(chatId, reason = 'chat-removed') {
        for (const ticket of this._ticketList(chatId)) this._cancel(ticket, reason);
        const active = this.active.get(chatId);
        this.pending.delete(chatId);
        if (active !== undefined) {
            this.active.delete(chatId);
            if (this.activeBySession.get(active.sessionId) === active) this.activeBySession.delete(active.sessionId);
            active.status = 'done';
            this._remember(active);
        }
    }
    onTurnStart(chatId, sessionId, event) {
        if (!this.cfg.enabled) return false;
        const list = this.pending.get(chatId);
        if (list === undefined || list.length === 0) return false;
        const index = list.findIndex(t => t.sessionId === String(sessionId));
        if (index < 0) return false;
        const [ticket] = list.splice(index, 1);
        if (list.length === 0) this.pending.delete(chatId);
        const old = this.active.get(chatId);
        if (old !== undefined && old.status === 'active') this._cancel(old, 'turn-superseded');
        ticket.turn = event?.data?.turn ?? event?.turn;
        if (ticket.status !== 'cancelled') ticket.status = 'active';
        this.active.set(chatId, ticket);
        this.activeBySession.set(ticket.sessionId, ticket);
        return true;
    }
    yieldTurn(chatId, reason = 'deferred') {
        const t = this.active.get(chatId);
        if (t === undefined) return;
        t.yielded = true;
        t.status = 'done';
        this.active.delete(chatId);
        if (this.activeBySession.get(t.sessionId) === t) this.activeBySession.delete(t.sessionId);
        this._remember(t);
    }
    _remember(ticket) {
        this.recent.push({ id: ticket.id, chatId: ticket.chatId, cancelled: ticket.cancelled, cancelReason: ticket.cancelReason, delivered: [...ticket.delivered] });
        while (this.recent.length > 24) this.recent.shift();
    }
    _enqueue(ticket, job) {
        const run = ticket.chain.then(job, job).catch(error => {
            this.log('warn', '首泡投递任务异常 ' + ticket.id + ': ' + (error instanceof Error ? error.message : String(error)));
        });
        ticket.chain = run.catch(() => undefined);
        return run;
    }
    _canDeliver(ticket) {
        return this.cfg.enabled && ticket.status === 'active' && !ticket.cancelled && this.isCurrent(ticket);
    }
    async _sendPiece(ticket, state, rawText, { stepKey, final = false } = {}) {
        const piece = cleanPiece(rawText);
        if (piece === '' || isSilenceTextLocal(piece)) return false;
        if (!this._canDeliver(ticket, state)) return false;
        try {
            const ids = await this.sendToChat(ticket.chatId, piece, final ? { armFollowup: false, queuable: true } : { armFollowup: false });
            const delivered = Array.isArray(ids) ? ids.length > 0 : ids !== undefined && ids !== null && ids !== false;
            if (!delivered) return false;
            // Re-check only for bookkeeping; the send is already acknowledged and cannot be rolled back.
            const key = String(stepKey ?? state?.step ?? '0');
            const list = ticket.sentByStep.get(key) ?? [];
            list.push(piece);
            ticket.sentByStep.set(key, list);
            ticket.delivered.push({ piece, at: this.now(), final });
            if (state) state.sent.push(piece);
            ticket.firstSent = true;
            this.log('debug', '首泡已发送: ticket=' + ticket.id + ' chars=' + piece.length + ' final=' + final);
            if (this.trace) {
                try { this.trace(ticket.chatId, { stage: 'outbound', ok: true, reason: final ? '流式回复尾段已发送' : '首泡已抢占发送', data: { ticket: ticket.id, chars: piece.length } }); }
                catch { /* tracing is optional */ }
            }
            return true;
        } catch (error) {
            this.log('debug', '首泡发送失败（不回滚已确认内容，不自动重试）: ' + (error instanceof Error ? error.message : String(error)));
            return false;
        }
    }
    _scheduleFirst(ticket, state) {
        if (state.firstClaimed || state.invalid || state.poisoned || state.ended || !this._canDeliver(ticket)) return;
        const unit = takeFirstStreamUnit(state.raw, this.cfg.maxFirstBubbleChars);
        if (unit === null) return;
        if (unit.kind === 'silent' || unit.kind === 'skip') { state.poisoned = true; return; }
        state.firstClaimed = true;
        const raw = unit.raw;
        this._enqueue(ticket, async () => {
            if (!this._canDeliver(ticket)) return;
            await this._sendPiece(ticket, state, raw, { stepKey: state.step, final: false });
        });
    }
    /** Subscribe from bridge's ctx.on('agent/assistant-stream', payload). Never throw into host. */
    onAssistantStream(payload) {
        try {
            if (!this.cfg.enabled) return;
            const agent = payload?.agent;
            const frame = payload?.frame;
            const sid = String(agent?.session?.id ?? agent?.id ?? '');
            const ticket = this.activeBySession.get(sid);
            if (ticket === undefined || ticket.cancelled || ticket.yielded || ticket.status !== 'active') return;
            if (!frame || typeof frame !== 'object') return;
            this._onFrame(ticket, frame);
        } catch (error) {
            this.log('debug', '首泡流帧处理失败: ' + (error instanceof Error ? error.message : String(error)));
        }
    }
    _onFrame(ticket, frame) {
        if (ticket.turn !== undefined && frame.turn !== undefined && Number(frame.turn) !== Number(ticket.turn)) return;
        if (ticket.turn === undefined && Number.isFinite(Number(frame.turn))) ticket.turn = Number(frame.turn);
        const attemptId = String(frame.attemptId ?? '');
        if (attemptId === '') return;
        if (frame.type === 'start') {
            if (ticket.attempts.has(attemptId)) return;
            for (const old of ticket.attempts.values()) if (old.step === Number(frame.step) && !old.ended) old.invalid = true;
            const state = { id: attemptId, turn: frame.turn, step: Number.isFinite(Number(frame.step)) ? Number(frame.step) : 0, lastRevision: Number(frame.revision), nextIndex: 0, raw: '', hasToolCall: false, ended: false, invalid: false, poisoned: false, firstClaimed: false, sent: [] };
            ticket.attempts.set(attemptId, state);
            ticket.latestByStep.set(String(state.step), state);
            return;
        }
        const state = ticket.attempts.get(attemptId);
        if (state === undefined) return;
        if (!Number.isFinite(frame.revision) || frame.revision <= state.lastRevision) { state.invalid = true; return; }
        state.lastRevision = frame.revision;
        if (frame.type === 'chunk') {
            if (frame.index !== state.nextIndex) { state.invalid = true; return; }
            state.nextIndex += 1;
            const chunk = frame.chunk ?? {};
            if (chunk.type === 'text-delta' && typeof chunk.text === 'string') {
                state.raw += chunk.text;
                this._scheduleFirst(ticket, state);
            } else if (chunk.type === 'tool-call-delta' || (chunk.type === 'block-start' && chunk.blockType === 'tool-call') || (chunk.type === 'block-end' && chunk.block?.type === 'tool-call')) {
                state.hasToolCall = true;
            }
            return;
        }
        if (frame.type === 'end') {
            state.ended = true;
            if (state.invalid || state.poisoned) return;
            // A short finished message may have no punctuation/newline. Once the
            // attempt is settled, its complete text is a valid first bubble.
            if (state.raw.trim() !== '') {
                if (state.firstClaimed) return;
                if (isSilent(state.raw) || startsWithSilent(state.raw) || state.raw.trimStart().startsWith('[[') && !state.raw.trimStart().startsWith('[[reply:')) { state.poisoned = true; return; }
                state.firstClaimed = true;
                const raw = state.raw.trim();
                this._enqueue(ticket, async () => {
                    if (!this._canDeliver(ticket)) return;
                    await this._sendPiece(ticket, state, raw, { stepKey: state.step, final: false });
                });
            }
        }
    }
    /**
     * Called for durable assistant/message only when owns(chatId, sessionId)
     * is true. Returns true when this coordinator owns text delivery.
     */
    onAssistantMessage(chatId, message, eventData = {}) {
        const ticket = this.active.get(chatId);
        if (ticket === undefined || ticket.yielded || ticket.status !== 'active') return false;
        if (eventData.turn !== undefined && ticket.turn !== undefined && Number(eventData.turn) !== Number(ticket.turn)) return false;
        const mid = message?.id;
        const stepKey = String(eventData.step ?? ticket.latestByStep.keys().next().value ?? '0');
        const dedupeKey = mid !== undefined && mid !== null ? 'id:' + String(mid) : 'step:' + stepKey + ':' + this.now();
        if (ticket.handledMessages.has(dedupeKey)) return true;
        ticket.handledMessages.add(dedupeKey);
        const text = Array.isArray(message?.content) ? message.content.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('') : '';
        if (text === '') return true;
        const hasToolCall = Array.isArray(message?.content) && message.content.some(b => b?.type === 'tool-call');
        if (isSilent(text) || startsWithSilent(text)) return true;
        if (!hasToolCall) {
            ticket.final = { raw: text, stepKey, mid };
            return true;
        }
        this._enqueue(ticket, async () => {
            if (!this._canDeliver(ticket)) return;
            const sent = ticket.sentByStep.get(stepKey) ?? [];
            const tail = alignFinalTail(text, sent);
            if (tail === '' || isSilent(tail)) return;
            // Existing interim semantics: text accompanying a tool call is sent
            // immediately. Remove only what this step already delivered.
            await this._sendPiece(ticket, undefined, tail, { stepKey, final: false });
        });
        return true;
    }
    /** Returns true when a ticket owned the turn (even if cancelled), false for normal interim handling. */
    onTurnEnd(chatId, sessionId, event, turn) {
        if (!this.cfg.enabled) return false;
        const ticket = this.active.get(chatId);
        if (ticket === undefined) return false;
        if (ticket.sessionId !== String(sessionId)) return false;
        if (ticket.turn !== undefined && turn !== undefined && Number(turn) !== Number(ticket.turn)) return false;
        this._enqueue(ticket, async () => {
            try {
                if (this._canDeliver(ticket) && ticket.final !== undefined) {
                    const { raw, stepKey } = ticket.final;
                    if (!isSilent(raw) && !startsWithSilent(raw)) {
                        const tail = alignFinalTail(raw, ticket.sentByStep.get(stepKey) ?? []);
                        if (tail !== '' && !isSilent(tail)) await this._sendPiece(ticket, undefined, tail, { stepKey, final: true });
                    }
                }
            } finally {
                ticket.status = 'done';
                if (this.active.get(chatId) === ticket) this.active.delete(chatId);
                if (this.activeBySession.get(ticket.sessionId) === ticket) this.activeBySession.delete(ticket.sessionId);
                this._remember(ticket);
            }
        });
        return true;
    }
    async drain() {
        const chains = [];
        for (const t of [...this.pending.values()].flat()) chains.push(t.chain);
        for (const t of this.active.values()) chains.push(t.chain);
        for (const t of this.recent) void t;
        await Promise.allSettled(chains);
    }
    async stop() {
        for (const chatId of [...this.active.keys()]) this.cancelChat(chatId, 'bridge-stop');
        for (const chatId of [...this.pending.keys()]) this.cancelChat(chatId, 'bridge-stop');
        this.active.clear();
        this.activeBySession.clear();
    }
}

function isNonEmpty(v) { return typeof v === 'string' && v.trim() !== ''; }
function isSilenceTextLocal(text) { return stripForSilence(text) === SILENCE; }
