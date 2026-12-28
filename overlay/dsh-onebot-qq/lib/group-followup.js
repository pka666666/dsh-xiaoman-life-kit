/**
 * 群聊接话活跃期（follow-up window，本机补丁 2026-12-27）。
 *
 * 问题：requireMention=true 时，群友 @ 机器人之后紧接着发的补充/追问（不再 @）
 * 会被 @ 门直接丢进旁听缓冲；兴趣旁听只在命中兴趣词/唤醒词时才回顾，日常
 * 追问就漏掉了，表现为「@ 之后只回那一句，后续补充不理」。
 *
 * 方案（参考 nonebot-plugin-hermes 的群活跃态：@ 后进入窗口、由模型决定接不接、
 * 每次插话续期；以及 QQ 官方机器人续聊窗口「窗口内群消息按场景判断是否回复」）：
 * - 群里被直接叫到（@ / 引用机器人 / 唤醒词 / 戳一戳伪消息）或机器人真正发言
 *   → 该群进入短时活跃期（默认 90 秒，可配 groupFollowupWindowSeconds）；
 * - 活跃期内没 @ 的普通群消息不直接丢弃，带「群聊活跃期」框架提示交给模型，
 *   由模型判断是不是在对它说：是就自然接话，不是就输出 [[不回]]（既有沉默哨兵）；
 * - 机器人每次真正发出消息都会把窗口重新计时（滑动续期）；模型沉默不续期；
 * - 斜杠命令、引用他人消息、显式 @ 了别人的消息、空消息不进入候选；
 * - 状态只在内存里，重启即清空，下次被叫到会重新进入。
 *
 * 本模块只做状态与纯判定，不触碰网络/模型调用。
 * @module dsh-onebot/group-followup
 */

/** 默认活跃期秒数（schema 默认值的镜像；bridge 缺字段时兜底用）。 */
export const GROUP_FOLLOWUP_DEFAULT_SECONDS = 90;

/** 活跃期状态：chatId → 过期时刻（epoch ms）。惰性过期，零定时器。 */
export class GroupFollowupWindow {
    /** @type {Map<string, number>} */
    expiresAt = new Map();

    /**
     * 把某群窗口延续到 nowMs + windowSeconds 秒（覆盖旧值 = 滑动续期）。
     * windowSeconds<=0 视为关闭，同时清掉旧窗口。
     * @param chatId - 群聊 chatId（group:<群号>）。
     * @param windowSeconds - 活跃期秒数。
     * @param nowMs - 当前时刻（epoch 毫秒；测试注入假时钟）。
     * @returns 新的过期时刻；未开启返回 0。
     */
    arm(chatId, windowSeconds, nowMs) {
        const seconds = Number(windowSeconds);
        if (!Number.isFinite(seconds) || seconds <= 0) {
            this.expiresAt.delete(chatId);
            return 0;
        }
        const until = nowMs + Math.round(seconds * 1000);
        this.expiresAt.set(chatId, until);
        return until;
    }

    /**
     * 剩余秒数（向上取整）。未开启或已过期返回 0，顺带清掉过期项。
     * @returns 剩余秒数；0 = 不在活跃期。
     */
    remainingSeconds(chatId, nowMs) {
        const until = this.expiresAt.get(chatId);
        if (until === undefined)
            return 0;
        const left = until - nowMs;
        if (left <= 0) {
            this.expiresAt.delete(chatId);
            return 0;
        }
        return Math.ceil(left / 1000);
    }

    isActive(chatId, nowMs) {
        return this.remainingSeconds(chatId, nowMs) > 0;
    }

    clear(chatId) {
        this.expiresAt.delete(chatId);
    }

    clearAll() {
        this.expiresAt.clear();
    }

    /** 调试/观测：当前未过期的群数（顺便清掉过期项）。 */
    activeCount(nowMs) {
        for (const chatId of [...this.expiresAt.keys()])
            this.remainingSeconds(chatId, nowMs);
        return this.expiresAt.size;
    }
}

/**
 * 是否以斜杠命令开头（与 commands.tryHandleCommand 的首词口径一致：
 * /[A-Za-z][A-Za-z0-9_-]*；/tmp/x 这类路径不算命令）。活跃期的旁路不能
 * 让没 @ 的斜杠命令绕过 @ 门。
 */
export function looksLikeSlashCommand(text) {
    const first = (String(text ?? '').split(/\s+/, 1)[0] ?? '').trim();
    return /^\/[A-Za-z][A-Za-z0-9_-]*$/.test(first);
}

/**
 * 是否显式 @ 了别人（含 @全体，不含机器人自己）。这类消息是冲着别人说的，
 * 即使处于活跃期也不该当作「接话候选」。
 */
export function mentionsSomeoneElse(segments, raw, selfId, botQQ) {
    const bot = selfId !== undefined && selfId !== null && String(selfId) !== '' ? String(selfId) : String(botQQ ?? '');
    if (Array.isArray(segments)) {
        return segments.some(seg => seg?.type === 'at'
            && String(seg.data?.qq ?? '') !== ''
            && String(seg.data?.qq ?? '') !== bot);
    }
    const source = String(raw ?? '');
    for (const m of source.matchAll(/\[CQ:at,qq=([^,\]]+)\]/g)) {
        if (m[1] !== bot)
            return true;
    }
    return false;
}

/** 是否显式 @ 了机器人自己（候选只收没有 @ 机器人的消息；@ 机器人的走正常直答）。 */
export function mentionsBot(segments, raw, selfId, botQQ) {
    const bot = selfId !== undefined && selfId !== null && String(selfId) !== '' ? String(selfId) : String(botQQ ?? '');
    if (bot === '')
        return false;
    if (Array.isArray(segments)) {
        return segments.some(seg => seg?.type === 'at' && String(seg.data?.qq ?? '') === bot);
    }
    const source = String(raw ?? '');
    for (const m of source.matchAll(/\[CQ:at,qq=([^,\]]+)\]/g)) {
        if (m[1] === bot)
            return true;
    }
    return false;
}

/**
 * 活跃期内一条未通过 @ 门的群消息，是否值得作为「可能是接话」交给模型判断。
 * 纯规则、不调模型：排除斜杠命令、引用了别人消息的回复（引用作者已由 @ 门核实，
 * 不是机器人就是冲着别人）、显式 @ 了别人或机器人自己的消息、以及既无文字也无媒体的空消息。
 */
export function isFollowupCandidate(inbound, opts = {}) {
    if (inbound?.kind !== 'group')
        return false;
    if (inbound.replyId !== undefined)
        return false;
    if (looksLikeSlashCommand(inbound.text))
        return false;
    if (mentionsBot(inbound.segments, inbound.raw, opts.selfId, opts.botQQ))
        return false;
    if (mentionsSomeoneElse(inbound.segments, inbound.raw, opts.selfId, opts.botQQ))
        return false;
    const hasText = String(inbound.text ?? '').trim() !== '';
    const hasMedia = Array.isArray(inbound.media) && inbound.media.length > 0;
    return hasText || hasMedia;
}

/**
 * 交给模型看的「群聊活跃期」框架提示。由插件生成、放在 <user_message> 边界之外，
 * 属于可信元数据；告诉模型这条没有 @ 它、可能是在接话，最终接不接由模型自己判断。
 */
export function buildFollowupNote(remainingSeconds) {
    const left = Math.max(1, Math.ceil(Number(remainingSeconds) || 0));
    return '[群聊活跃期] 你刚在这个群里说过话（活跃期还剩约 ' + left + ' 秒）。这条新消息没有 @ 或引用你，可能是群友顺着话头补充、追问或回应你。'
        + '先判断它是不是在对你说：是就自然接话；如果只是群友之间在聊别的、不是在对你说话，整条回复只输出 [[不回]]，别硬接，也别解释为什么不出声。';
}
