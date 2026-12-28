/**
 * Group availability / backoff state, keyed strictly by group id (memory only).
 *
 * Hard pause: a live mute window or being outside the group. After the window
 * ends, or after a rejoin, the group stays in a quieter "explicit mention
 * required" state until a real @bot arrives. Missing or malformed notice
 * fields never create an unbounded pause.
 */
import { classifyGroupSendFailure } from './group-send-recovery.js';

export const GROUP_AVAILABILITY_DEFAULTS = Object.freeze({
    defaultBanMs: 5 * 60_000,
    sendErrorBackoffMs: 60_000,
    maxBackoffMs: 24 * 60 * 60_000,
});

function numericId(value) {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value);
    if (typeof value === 'string' && /^\d+$/.test(value.trim())) return value.trim();
    return '';
}
function groupIdOf(chatId) {
    const m = /^group:(\d+)$/.exec(typeof chatId === 'string' ? chatId : '');
    return m ? m[1] : '';
}

export class GroupAvailability {
    constructor(settings = {}) {
        this.defaultBanMs = Number.isFinite(Number(settings.defaultBanMs)) ? Math.max(1000, Number(settings.defaultBanMs)) : GROUP_AVAILABILITY_DEFAULTS.defaultBanMs;
        this.sendErrorBackoffMs = Number.isFinite(Number(settings.sendErrorBackoffMs)) ? Math.max(1000, Number(settings.sendErrorBackoffMs)) : GROUP_AVAILABILITY_DEFAULTS.sendErrorBackoffMs;
        this.maxBackoffMs = Number.isFinite(Number(settings.maxBackoffMs)) ? Math.max(1000, Number(settings.maxBackoffMs)) : GROUP_AVAILABILITY_DEFAULTS.maxBackoffMs;
        this.groups = new Map();
    }
    record(groupId, now) {
        let g = this.groups.get(groupId);
        if (g === undefined) {
            g = { mutedUntil: 0, notInGroup: false, requiresMention: false, reason: '', updatedAt: now };
            this.groups.set(groupId, g);
        }
        return g;
    }
    refresh(groupId, now) {
        const g = this.groups.get(groupId);
        if (g === undefined) return undefined;
        if (g.mutedUntil > 0 && g.mutedUntil <= now) {
            g.mutedUntil = 0;
            // Lifting a mute is not a licence to resume proactive chatter.
            g.requiresMention = true;
            g.reason = 'mute-expired';
            g.updatedAt = now;
        }
        return g;
    }
    hardBlocked(groupId, now = Date.now()) {
        const g = this.refresh(groupId, now);
        if (g === undefined) return null;
        if (g.notInGroup) return 'not-in-group';
        if (g.mutedUntil > now) return 'muted';
        return null;
    }
    status(chatId, now = Date.now()) {
        const gid = groupIdOf(chatId);
        if (!gid) return { group: false, blocked: false, requiresMention: false, maySend: true };
        const g = this.refresh(gid, now);
        const blockedBy = g === undefined ? null : (g.notInGroup ? 'not-in-group' : (g.mutedUntil > now ? 'muted' : null));
        const requiresMention = g?.requiresMention === true;
        return {
            group: true,
            groupId: gid,
            blocked: blockedBy !== null,
            blockedBy,
            requiresMention,
            maySend: blockedBy === null && !requiresMention,
            mutedUntil: g?.mutedUntil && g.mutedUntil > now ? g.mutedUntil : undefined,
            notInGroup: g?.notInGroup === true,
            reason: g?.reason ?? '',
        };
    }
    /** Outbound gate: hard pause OR waiting for the first explicit @ after recovery. */
    maySend(chatId, now = Date.now()) { return this.status(chatId, now).maySend; }
    /** Inbound gate. A genuine @ clears the quieter state only when not hard blocked. */
    admitInbound(chatId, { explicitAt = false, now = Date.now() } = {}) {
        const s = this.status(chatId, now);
        if (!s.group) return { allow: true, clearedMentionRequirement: false };
        if (s.blocked) return { allow: false, reason: s.blockedBy, clearedMentionRequirement: false };
        if (s.requiresMention && explicitAt !== true) return { allow: false, reason: 'explicit-mention-required', clearedMentionRequirement: false };
        if (s.requiresMention && explicitAt === true) {
            const g = this.groups.get(s.groupId);
            g.requiresMention = false;
            g.reason = 'explicit-mention-resumed';
            g.updatedAt = now;
            return { allow: true, clearedMentionRequirement: true };
        }
        return { allow: true, clearedMentionRequirement: false };
    }
    requireMention(groupId, reason, now) {
        const g = this.record(groupId, now);
        g.requiresMention = true;
        if (reason) g.reason = reason;
        g.updatedAt = now;
    }
    /** Apply OneBot notice variants (LLBot/NapCat). Returns what changed. */
    applyNotice(event, { selfId = '', now = Date.now() } = {}) {
        if (event === null || typeof event !== 'object' || event.post_type !== 'notice') return { changed: false };
        const type = String(event.notice_type ?? '');
        if (!['group_ban', 'group_decrease', 'group_increase'].includes(type)) return { changed: false };
        const groupId = numericId(event.group_id);
        const sid = String(selfId || event.self_id || '').trim();
        const target = numericId(event.user_id ?? event.target_id);
        if (!groupId) return { changed: false, reason: 'missing-group' };
        if (!sid || !target) return { changed: false, reason: 'missing-identity' };
        if (target !== sid) return { changed: false, reason: 'other-user' };
        if (type === 'group_ban') {
            const subType = typeof event.sub_type === 'string' ? event.sub_type.toLowerCase() : '';
            if (subType === 'lift_ban' || subType === 'unban') {
                const g = this.refresh(groupId, now);
                if (g !== undefined) {
                    g.mutedUntil = 0;
                    g.requiresMention = true;
                    g.reason = 'unmuted';
                    g.updatedAt = now;
                } else {
                    this.requireMention(groupId, 'unmuted', now);
                }
                return { changed: true, groupId, action: 'unmuted', restricted: false, cooldown: true };
            }
            const seconds = Number(event.duration);
            let ms = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : this.defaultBanMs;
            ms = Math.max(1000, Math.min(this.maxBackoffMs, ms));
            const g = this.record(groupId, now);
            g.mutedUntil = Math.max(g.mutedUntil || 0, now + ms);
            g.requiresMention = true;
            g.reason = 'muted';
            g.updatedAt = now;
            return { changed: true, groupId, action: 'muted', restricted: true, until: g.mutedUntil };
        }
        if (type === 'group_decrease') {
            const g = this.record(groupId, now);
            g.notInGroup = true;
            g.mutedUntil = 0;
            g.requiresMention = true;
            g.reason = 'not-in-group';
            g.updatedAt = now;
            return { changed: true, groupId, action: 'kicked', restricted: true };
        }
        // group_increase: the bot itself joined or came back.
        const g = this.record(groupId, now);
        g.notInGroup = false;
        g.mutedUntil = 0;
        g.requiresMention = true;
        g.reason = 'rejoined';
        g.updatedAt = now;
        return { changed: true, groupId, action: 'joined', restricted: false, cooldown: true };
    }
    /** A retcode 120/110 style send failure also arms the bounded backoff. */
    noteSendFailure(chatId, error, now = Date.now()) {
        const gid = groupIdOf(chatId);
        if (!gid) return { changed: false };
        const verdict = classifyGroupSendFailure(error);
        if (verdict.kind !== 'permanent') return { changed: false, verdict };
        const g = this.record(gid, now);
        if (verdict.category === 'kicked') {
            g.notInGroup = true;
            g.mutedUntil = 0;
            g.reason = 'send-not-in-group';
            g.requiresMention = true;
            g.updatedAt = now;
            return { changed: true, groupId: gid, action: 'kicked', restricted: true, verdict };
        }
        if (verdict.category === 'muted') {
            const ms = Math.max(1000, Math.min(this.maxBackoffMs, this.sendErrorBackoffMs));
            g.mutedUntil = Math.max(g.mutedUntil || 0, now + ms);
            g.requiresMention = true;
            g.reason = 'send-muted';
            g.updatedAt = now;
            return { changed: true, groupId: gid, action: 'muted', restricted: true, until: g.mutedUntil, verdict };
        }
        return { changed: false, verdict };
    }
    clearGroup(groupId) { this.groups.delete(String(groupId)); }
    clearAll() { this.groups.clear(); }
}
