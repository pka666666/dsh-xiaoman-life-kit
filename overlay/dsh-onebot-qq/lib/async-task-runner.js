/**
 * Explicit owner-private background tasks (`/task ...`).
 *
 * This is a task channel, not an automatic acknowledgement for normal chat:
 * only a real `/task` command gets the deterministic receipt. Each accepted
 * task runs in its own agent/session and reports once to its origin chat.
 */
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { classifyTaskComplexity } from './task-profile.js';
import { TaskGoalShadow } from './task-goal-shadow.js';

const MAX_EFFECT_RECEIPTS = 64;
const MAX_EFFECT_RECEIPT_PATH = 1024;

// Keep legacy fields readable by earlier runners. Only pre-dispatch failures
// and never-attempted notifications may be retried after reconnect.
const deliveryStates = Object.freeze({
    pending: ['none', false, '待发送'],
    claimed: ['claimed', true, '发送中'],
    'rejected-definite': ['none', false, '尚未发送，等待重试'],
    'sent-confirmed': ['sent', true, '已确认发送'],
    'outcome-unknown': ['failed', true, '送达状态未知，不自动重发'],
    'suppressed-policy': ['blocked', true, '权限已失效，停止通知'],
});
function setDelivery(task, state) {
    task.deliveryState = state;
    [task.delivery, task.notified] = deliveryStates[state];
}
function restoredDelivery(item) {
    if (item.delivery === 'sent') return 'sent-confirmed';
    if (item.authorityLost === true || item.delivery === 'blocked') return 'suppressed-policy';
    // A persisted claim may have reached the transport before a crash.
    if ((item.notified !== undefined && item.notified !== false) ||
        (item.delivery !== undefined && item.delivery !== 'none')) return 'outcome-unknown';
    if (item.deliveryState === undefined || item.deliveryState === 'pending') return 'pending';
    if (item.deliveryState === 'rejected-definite') return 'rejected-definite';
    return 'outcome-unknown';
}

// Execution interruption and notification delivery are different facts.
// DSH may return ABORTED after a filesystem operation already committed.
// Without a verified per-operation receipt, never infer rollback/no change.
function interruptedEffect(task) {
    if (task.effectStatus === 'unknown' || task._executionDispatched === true || task.toolCalls > 0 || task.turnsStarted > 0) return 'unknown';
    if (task.effectStatus === 'not-started' || task._executionDispatched === false) return 'not-started';
    return 'unknown'; // legacy persisted started task; provenance is unavailable
}
function effectReceiptNotice(task) {
    const receipts = Array.isArray(task?.effectReceipts) ? task.effectReceipts : [];
    if (receipts.length === 0) return '';
    const count = Number.isSafeInteger(task.effectReceiptCount) && task.effectReceiptCount >= receipts.length
        ? task.effectReceiptCount : receipts.length;
    const shown = receipts.slice(0, 6).map(receipt =>
        '· ' + oneLine(receipt.path, 160) + '：操作后观察为' + (receipt.kind === 'present' ? '存在' : '不存在'));
    const omitted = count > shown.length ? '\n另有 ' + (count - shown.length) + ' 项回执未展开。' : '';
    const truncated = task.effectReceiptsTruncated === true ? '\n回执已达到保存上限，清单不完整。' : '';
    return '宿主文件观察回执（仅正向证据）：\n' + shown.join('\n') + omitted + truncated +
        '\n未观察到回执的操作仍未知；不能据此推断其实际状态，也不要直接再次执行。';
}
function effectNotice(task) {
    const receipts = effectReceiptNotice(task);
    // Completed records without a verified outcome (including legacy
    // persistence) still show every trusted receipt that exists; receipts are
    // independent facts and must never be hidden by the completion verdict.
    if (task?.legacyCompletion === true) return receipts;
    if (completedToolError(task) || task.status === 'running' || task.outcome === 'task-complete' ||
        task.outcome === 'partial' || task.outcome === 'unverified') return receipts;
    if (!['failed', 'cancelled'].includes(task.status)) return receipts;
    const base = interruptedEffect(task) === 'unknown'
        ? '实际操作结果待核对：已发起的操作可能部分生效，不能视为已回滚或未执行。请先核对实际结果，再决定是否补做。'
        : '任务内容尚未开始执行。';
    return receipts ? base + '\n' + receipts : base;
}
// Completion semantics are separate from the 5-state lifecycle stored in
// task.status. Only evidence observed from DSH events/receipts can produce a
// completed outcome; whenIdle() and model prose alone never do.
const TASK_OUTCOME_VALUES = new Set(['chat-complete', 'task-complete', 'partial', 'unverified', 'failed', 'cancelled', 'unknown']);
const OUTCOME_NAMES = Object.freeze({
    'chat-complete': '纯对话完成',
    'task-complete': '实际任务完成',
    partial: '部分完成',
    unverified: '结果待核实',
    failed: '失败',
    cancelled: '已取消',
    unknown: '执行结果未知',
});
const EMPTY_TEXT_RESULT = '任务已完成（模型没有返回可见文本）';
const RECOVERY_UNKNOWN_PREFIXES = ['interrupted-tool-result-', 'forked-tool-result-'];
const READ_ONLY_TOOL_NAMES = /^(?:read|read_file|read_image|view|glob|grep|ls|list|list_dir|search|find|get_goal|web_search|webfetch|fetch|present|stat|cat|head|tail)$/;
const MUTATING_TOOL_NAMES = /^(?:write|write_file|edit|apply_patch|str_replace_editor|delete|remove|rename|move|copy|mkdir|touch|patch|create|append|insert|replace)$/;
const MUTATING_INTENT = /(?:修改|改成|改为|改写|写入|写文件|创建|新建|生成|保存|删除|移除|重命名|移动|复制|替换|更新|修复|重构|追加|清空|覆盖|\b(?:write|edit|modify|update|change|create|delete|remove|rename|move|copy|save|patch|append|replace|fix|refactor)\b)/i;
const READ_ONLY_INTENT = /(?:读取|查看|检查|列出|统计|汇总|分析|解释|说明|搜索|查找|报告|回答|核对|有哪些|是什么|为什么|多少|\b(?:read|list|show|check|inspect|search|find|summari[sz]e|count|analy[sz]e|explain|report|describe)\b)/i;
// DSH notifies goal state through goal/change events; the goal objective is a
// statement of the user's goal, never a proof that the goal was achieved.
function goalIntentOf(text) {
    const s = String(text ?? '');
    if (s.trim() === '') return 'unknown';
    if (MUTATING_INTENT.test(s)) return 'mutating';
    if (READ_ONLY_INTENT.test(s)) return 'read-only';
    return 'unknown';
}
// Classify a DSH tool name by its observable effect. Unknown tools (bash/pwsh/
// external MCP tools) may mutate state outside the trusted fs receipts, so they
// are never treated as read-only proof.
function toolEffectClass(name) {
    const raw = String(name ?? '').trim().toLowerCase();
    if (raw === '') return 'unknown';
    const leaf = raw.replace(/^.*__/, '');
    if (MUTATING_TOOL_NAMES.test(leaf) || MUTATING_TOOL_NAMES.test(raw)) return 'mutating';
    if (READ_ONLY_TOOL_NAMES.test(leaf) || READ_ONLY_TOOL_NAMES.test(raw)) return 'read-only';
    if (/(?:^|_)(?:read|read_file|read_image|get_goal)$/.test(leaf)) return 'read-only';
    if (/(?:^|_)(?:write|write_file|apply_patch|delete|remove|rename|create)$/.test(leaf)) return 'mutating';
    return 'unknown';
}
function newTurnEvidence() {
    return {
        text: '', hasText: false,
        calls: [], callIds: new Set(), callCount: 0,
        resolved: new Map(), successPairedIds: new Set(),
        paired: 0, recoveredCount: 0, errors: 0, notStarted: 0,
        outcomeUnknown: false, noCallIdResults: 0, mismatchedResults: 0, duplicateResults: 0,
        goalObjective: '', goalOperation: '', goalPhase: '',
    };
}
function turnEvidenceOf(task) {
    return task && task._turn && typeof task._turn === 'object' ? task._turn : null;
}
function turnReceiptCount(task, turn) {
    const receipts = Array.isArray(task?.effectReceipts) ? task.effectReceipts : [];
    if (receipts.length === 0) return 0;
    if (!turn || !(turn.callIds instanceof Set)) return receipts.length;
    let n = 0;
    for (const receipt of receipts) if (turn.callIds.has(receipt.callId)) n += 1;
    return n;
}
function normalizeTurnEndKind(reason) {
    const kind = reason && typeof reason === 'object' ? reason.kind : undefined;
    return typeof kind === 'string' && kind.trim() !== '' ? kind.trim().slice(0, 64) : '';
}
function effectReceiptsCount(task) {
    const receipts = Array.isArray(task?.effectReceipts) ? task.effectReceipts.length : 0;
    const count = Number.isSafeInteger(task?.effectReceiptCount) && task.effectReceiptCount > 0 ? task.effectReceiptCount : 0;
    return Math.max(receipts, count);
}
function evidenceKindOf(task) {
    const turn = turnEvidenceOf(task);
    if (turn) {
        if (turn.paired > 0 || turn.noCallIdResults > 0 || turnReceiptCount(task, turn) > 0) return 'tool-observed';
        if (turn.hasText === true) return 'text-only';
        return 'none';
    }
    if (Number(task?.toolResults) > 0 || effectReceiptsCount(task) > 0) return 'tool-observed';
    if (task?.hasVisibleText === true) return 'text-only';
    return 'none';
}
// A completed turn only proves the agent stopped. A tool that reported an
// error may still have committed a partial write (DSH can replace an aborted
// apply_patch result with a generic error); never present that as clean success.
// Persisted task.status stays 'completed' with outcome 'partial'; display
// strings stay neutral and match the T06 wording.
const COMPLETED_TOOL_ERROR_LABEL = '执行结束，实际结果待核对（工具调用报错）';
function completedToolError(task) {
    return task?.status === 'completed' && Number(task.toolErrors) > 0;
}
function completedCaveat(task) {
    if (!completedToolError(task)) return '';
    const base = '执行结束，实际结果待核对（工具调用报错）：本次任务执行期间有工具调用报错，相关操作可能未完成或只部分生效，请先核对实际结果，不要仅凭任务文本认定成功。';
    const receipts = effectReceiptNotice(task);
    return receipts ? base + '\n' + receipts : base;
}
function modelOutputNotice(task) {
    if (!completedToolError(task)) return '';
    return '以下模型输出不代表实际验收结果，请先核对实际结果：';
}
function resultForDisplay(task, max) {
    const hideFixedEmpty = task?.result === EMPTY_TEXT_RESULT && (completedToolError(task) || task?.outcome === 'task-complete' || task?.outcome === 'partial' || task?.outcome === 'unverified' || task?.legacyCompletion === true);
    const raw = hideFixedEmpty ? '' : task?.result;
    if (raw) return truncate(raw, max);
    if ((task?.outcome === 'task-complete' || task?.outcome === 'unverified') && effectReceiptsCount(task) > 0) return '（无可见文本输出；宿主文件观察回执见下）';
    return '（无文本输出）';
}
function outcomeLabel(task) {
    if (task.legacyCompletion === true) return '⚠️ 旧记录，无完成依据';
    if (task.outcome === 'chat-complete') return '已回复（纯对话）';
    if (task.outcome === 'task-complete') return '已完成';
    if (task.outcome === 'partial') return Number(task.toolErrors) > 0 ? '⚠️ ' + COMPLETED_TOOL_ERROR_LABEL : '⚠️ 部分完成（实际结果待核对）';
    if (task.outcome === 'unverified') return '⚠️ 结果待核实';
    if (task.outcome === 'unknown') return '⚠️ 执行结果未知';
    if (task.outcome === 'failed') return '失败';
    if (task.outcome === 'cancelled') return '已取消';
    if (completedToolError(task)) return '⚠️ ' + COMPLETED_TOOL_ERROR_LABEL;
    if (task.status === 'completed') return '⚠️ 旧记录，无完成依据';
    return ({ queued: '排队中', running: '运行中', failed: '失败', cancelled: '已取消' })[task.status] || task.status;
}
function completionBasisLine(task) {
    if (task.legacyCompletion === true) return '完成判定：旧记录，无完成依据（不迁移推断为已验证完成）';
    if (!task.outcome) return '';
    const parts = [];
    if (task.turnEndReason !== undefined) parts.push('回合结束=' + task.turnEndReason);
    if (task.hasVisibleText === true) parts.push('有可见文本');
    else if (task.status === 'completed' || task.outcome === 'unknown') parts.push('无可见文本');
    if (task.evidenceKind !== undefined) parts.push('证据=' + ({ none: '无', 'text-only': '仅文本', 'tool-observed': '工具/文件回执' }[task.evidenceKind] || task.evidenceKind));
    if (Number(task.toolPaired) > 0) parts.push('已配对工具结果=' + task.toolPaired);
    if (Number(task.toolUnpaired) > 0) parts.push('未配对工具调用=' + task.toolUnpaired);
    if (Number(task.toolNoCallIdResults) > 0) parts.push('缺少callId的结果=' + task.toolNoCallIdResults + '（未配对）');
    if (task.toolOutcomeUnknown === true) parts.push('工具结果未知=TOOL_OUTCOME_UNKNOWN');
    if (Number(task.toolNotStarted) > 0) parts.push('工具未启动=' + task.toolNotStarted);
    if (typeof task.goalPhase === 'string' && task.goalPhase !== '') parts.push('目标阶段=' + task.goalPhase);
    if (typeof task.verificationNote === 'string' && task.verificationNote !== '') parts.push('待核实原因=' + task.verificationNote);
    return '完成判定：' + (OUTCOME_NAMES[task.outcome] || '未判定') + '（' + parts.join('；') + '）';
}

export const ASYNC_TASK_DEFAULTS = Object.freeze({
    enabled: true,
    maxConcurrent: 2,
    maxQueued: 8,
    timeoutMs: 30 * 60_000,
    maxPromptChars: 8000,
    maxResultChars: 3500,
    maxHistory: 80,
    shadowLedger: false,
});

export function normalizeAsyncTaskSettings(raw = {}) {
    const s = raw !== null && typeof raw === 'object' ? raw : {};
    const boundedInt = (v, min, max, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : d; };
    return {
        enabled: s.enabled !== false,
        maxConcurrent: boundedInt(s.maxConcurrent, 1, 8, ASYNC_TASK_DEFAULTS.maxConcurrent),
        maxQueued: boundedInt(s.maxQueued, 0, 50, ASYNC_TASK_DEFAULTS.maxQueued),
        timeoutMs: boundedInt(s.timeoutMs, 50, 24 * 60 * 60_000, ASYNC_TASK_DEFAULTS.timeoutMs),
        maxPromptChars: boundedInt(s.maxPromptChars, 16, 20000, ASYNC_TASK_DEFAULTS.maxPromptChars),
        maxResultChars: boundedInt(s.maxResultChars, 100, 10000, ASYNC_TASK_DEFAULTS.maxResultChars),
        maxHistory: boundedInt(s.maxHistory, 10, 500, ASYNC_TASK_DEFAULTS.maxHistory),
        shadowLedger: s.shadowLedger === true,
    };
}

export function parseTaskCommand(text) {
    if (typeof text !== 'string') return null;
    const m = /^\s*[\/／]task(?:\s+([\s\S]*))?$/i.exec(text);
    if (m === null) return null;
    const rest = String(m[1] ?? '').trim();
    if (rest === '' || /^(?:help|帮助|用法|\?)$/i.test(rest)) return { action: 'help' };
    let a = /^(?:status|状态|list|列表)(?:\s+(\S+))?\s*$/i.exec(rest);
    if (a !== null) return { action: 'status', id: a[1] ? a[1].toUpperCase() : '' };
    a = /^(?:cancel|stop|取消|停止)(?:\s+(\S+))?\s*$/i.exec(rest);
    if (a !== null) return { action: 'cancel', id: a[1] ? a[1].toUpperCase() : '' };
    return { action: 'start', prompt: rest };
}

function truncate(text, max) {
    const s = String(text ?? '');
    return s.length > max ? s.slice(0, Math.max(0, max - 1)) + '…' : s;
}
function oneLine(text, max) {
    return truncate(String(text ?? '').replace(/\s+/g, ' ').trim(), max);
}
function seconds(ms) {
    return ms < 1000 ? Math.max(0, Math.round(ms)) + 'ms' : (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + 's';
}
function assistantVisibleText(message) {
    if (!message || !Array.isArray(message.content)) return '';
    return message.content.filter(block => block?.type === 'text' && typeof block.text === 'string').map(block => block.text).join('');
}
function realDelay(ms) { return new Promise(resolve => { const t = setTimeout(resolve, ms); t.unref?.(); }); }

export class AsyncTaskRunner {
    constructor({ sendToChat, log, stateFile = '', settings = {}, adminUsers = [], getAdminUsers = () => adminUsers, getAccountId, now = () => Date.now(), newId, launchAgent, canNotify, transitionRuntimeContext, validateEventContext } = {}) {
        this.sendToChat = sendToChat;
        this.log = log ?? (() => {});
        this.stateFile = stateFile;
        this.cfg = normalizeAsyncTaskSettings(settings);
        this.getAdminUsers = getAdminUsers;
        this.getAccountId = getAccountId;
        this.now = now;
        this.newId = newId;
        this.launchAgent = launchAgent;
        this.canNotify = canNotify;
        this.transitionRuntimeContext = transitionRuntimeContext;
        this.validateEventContext = validateEventContext;
        this.tasks = new Map();
        this.bySession = new Map();
        this.active = new Map();
        this.nextSeq = 1;
        this.started = false;
        this.startPromise = null;
        this.stopping = false;
        this.writeChain = Promise.resolve();
        this.shadowEnabled = this.cfg.shadowLedger === true;
        this.shadows = new Map();
    }
    _initShadow(task, restored = false) {
        if (!this.shadowEnabled || !task || this.shadows.has(task.id)) return this.shadows.get(task?.id);
        try {
            const ledger = new TaskGoalShadow({ taskId: task.id, ownerId: task.ownerId, restored: restored === true, now: this.now });
            if (typeof task.prompt === 'string') ledger.bindInitialInstruction(task.prompt);
            const entry = { ledger, cwd: '', evaluation: null };
            this.shadows.set(task.id, entry);
            return entry;
        } catch { return undefined; }
    }
    _bindShadowAttempt(task, handle) {
        if (!this.shadowEnabled) return;
        const entry = this.shadows.get(task.id) || this._initShadow(task, false);
        if (!entry) return;
        const handleSession = handle?.agent?.session && typeof handle.agent.session === 'object' ? handle.agent.session : null;
        const cwd = typeof handleSession?.header?.cwd === 'string' && handleSession.header.cwd.trim() !== ''
            ? handleSession.header.cwd.trim() : '';
        entry.cwd = cwd;
        try {
            entry.ledger.bindAttempt({ sessionId: typeof task.sessionId === 'string' ? task.sessionId : '', attempt: task.attempts || 1, handleSessionRef: handleSession, cwd });
        } catch {}
    }
    _shadowRecordObservation(target, observation, actor) {
        if (!this.shadowEnabled) return;
        try {
            let task;
            const actorSession = actor?.agent?.session;
            if (actorSession && typeof actorSession === 'object') {
                for (const [id, live] of this.active) {
                    if (live?.handle?.agent?.session === actorSession) { task = this.tasks.get(id); break; }
                }
                if (!task) {
                    const sid = String(actorSession.id ?? '');
                    const id = sid === '' ? undefined : this.bySession.get(sid);
                    if (id !== undefined) task = this.tasks.get(id);
                }
            }
            if (!task) return;
            const entry = this.shadows.get(task.id);
            if (!entry || entry.evaluation) return;
            entry.ledger.recordObservation(target, observation, actor, { recordedAt: this.now() });
        } catch {}
    }
    async _finalizeShadow(task, status, { error, outcome, turnEndReason } = {}) {
        if (!this.shadowEnabled) return;
        const entry = this.shadows.get(task.id);
        if (!entry) return;
        try {
            if (entry.cwd && !task.authorityLost && this.isAdminPrivate(task.chatId, task.ownerId) && this._accountAllows(task)) {
                try { await entry.ledger.captureFinalState(entry.cwd, { checkedAt: this.now(), isAuthorized: () => !task.authorityLost && this.isAdminPrivate(task.chatId, task.ownerId) && this._accountAllows(task) }); } catch {}
            }
            entry.ledger.markTerminal({
                status, outcome: outcome ?? task.outcome ?? '', error: typeof error === 'string' ? error : (task.error ?? ''),
                cancelRequested: task.cancelRequested === true,
                authorityLost: task.authorityLost === true || !this.isAdminPrivate(task.chatId, task.ownerId) || !this._accountAllows(task),
                timeoutRequested: task.timeoutRequested === true,
                stopping: this.stopping,
                turnEndReason: turnEndReason ?? task.turnEndReason ?? '',
            });
            entry.evaluation = entry.ledger.evaluate({ terminal: entry.ledger.terminal });
        } catch (e) {
            this.log('debug', '后台任务影子核验失败 ' + task.id + ': ' + this._err(e));
        }
    }
    getShadowEvaluation(taskId) {
        if (!this.shadowEnabled) return null;
        const entry = this.shadows.get(String(taskId ?? ''));
        if (!entry) return null;
        if (entry.evaluation) return JSON.parse(JSON.stringify(entry.evaluation));
        const task = this.tasks.get(String(taskId ?? ''));
        const terminal = {
            status: task?.status ?? '', outcome: task?.outcome ?? '',
            error: typeof task?.error === 'string' ? task.error : '',
            cancelRequested: task?.cancelRequested === true,
            authorityLost: task?.authorityLost === true,
            timeoutRequested: task?.timeoutRequested === true,
            stopping: this.stopping,
            turnEndReason: typeof task?.turnEndReason === 'string' ? task.turnEndReason : '',
        };
        entry.ledger.markTerminal(terminal);
        return entry.ledger.evaluate({ terminal: entry.ledger.terminal });
    }
    _transitionContext(task, nextLifecycle) {
        if (!task?.runtimeContext) return;
        if (task.runtimeContext.lifecycle === nextLifecycle) return;
        try {
            if (typeof this.transitionRuntimeContext !== 'function') throw new Error('RuntimeContext transition adapter unavailable');
            task.runtimeContext = this.transitionRuntimeContext(task.runtimeContext, nextLifecycle);
        } catch { delete task.runtimeContext; }
    }
    /**
     * Record only positive filesystem observations emitted after a committed
     * apply_patch operation. The actor's Agent Session object is correlated by
     * identity with an active task handle; no session id, targetKey, file read,
     * permission escalation, or retry is introduced here.
     */
    recordFsObservation(target, observation, actor) {
        if (this.shadowEnabled) this._shadowRecordObservation(target, observation, actor);
        try {
            if (actor?.name !== 'apply_patch' || typeof actor.callId !== 'string' || actor.callId.trim() === '') return false;
            const actorSession = actor?.agent?.session;
            if (!actorSession || typeof actorSession !== 'object') return false;
            const displayPath = typeof target?.displayPath === 'string' ? target.displayPath : '';
            if (displayPath === '' || displayPath.length > MAX_EFFECT_RECEIPT_PATH) return false;
            const kind = observation?.kind;
            if (kind !== 'present' && kind !== 'absent') return false;
            let task;
            for (const [id, live] of this.active) {
                if (live?.handle?.agent?.session === actorSession) {
                    task = this.tasks.get(id);
                    break;
                }
            }
            // Keep accepting observations while a task is cancelling: the
            // already-authorized tool body may still be finishing a write.
            if (!task || task.status !== 'running') return false;
            const version = typeof observation.version === 'string' && observation.version.length <= 512
                ? observation.version : undefined;
            const receipts = Array.isArray(task.effectReceipts) ? task.effectReceipts : [];
            if (receipts.some(item => item.callId === actor.callId && item.path === displayPath &&
                item.kind === kind && (item.version ?? '') === (version ?? ''))) return true;
            task.effectReceiptCount = (Number.isSafeInteger(task.effectReceiptCount) && task.effectReceiptCount >= 0
                ? task.effectReceiptCount : receipts.length) + 1;
            if (receipts.length < MAX_EFFECT_RECEIPTS) {
                receipts.push({
                    callId: actor.callId,
                    path: displayPath,
                    kind,
                    ...(version === undefined ? {} : { version }),
                    observedAt: this.now(),
                });
            } else {
                task.effectReceiptsTruncated = true;
            }
            task.effectReceipts = receipts;
            task.updatedAt = this.now();
            // Best-effort persistence must never delay or throw through the
            // upstream synchronous fs/observed event emitter.
            try { void this._persistNow().catch(() => {}); } catch {}
            return true;
        } catch {
            return false;
        }
    }
    looksLikeCommand(text) { return parseTaskCommand(text) !== null; }
    isAdminPrivate(chatId, userId) {
        const m = /^private:(\d+)$/.exec(typeof chatId === 'string' ? chatId : '');
        if (m === null) return false;
        const uid = String(userId ?? '').trim();
        let admins;
        try { admins = this.getAdminUsers?.(); } catch { return false; }
        return uid !== '' && m[1] === uid && Array.isArray(admins) && admins.map(String).includes(uid);
    }
    _currentAccount() {
        if (typeof this.getAccountId !== 'function') return { enforced: false, id: '' };
        try {
            const value = this.getAccountId();
            return { enforced: true, id: typeof value === 'string' ? value.trim() : String(value ?? '').trim() };
        } catch {
            return { enforced: true, id: '' };
        }
    }
    _accountAllows(task) {
        const current = this._currentAccount();
        if (!current.enforced) return true;
        return current.id !== '' && typeof task?.accountId === 'string' && task.accountId !== '' && task.accountId === current.id;
    }
    start() {
        if (this.startPromise) return this.startPromise;
        this.startPromise = this._restore().then(async () => {
            this.started = true;
            await this._persistNow();
            if (!this.stopping) this._pump();
        }).catch(error => { this.log('warn', '后台任务状态恢复失败: ' + this._err(error)); });
        return this.startPromise;
    }
    /** Called when the transport is ready; restored terminal tasks report exactly once. */
    notifyPending() {
        const pending = [];
        for (const task of this.tasks.values()) {
            if (this._terminal(task) && task.notified !== true && task.delivery !== 'claimed') {
                pending.push(this._deliverNotification(task));
            }
        }
        return Promise.all(pending);
    }
    async _restore() {
        if (!this.stateFile) return;
        let raw;
        try { raw = await readFile(this.stateFile, 'utf8'); }
        catch (error) { if (error?.code !== 'ENOENT') this.log('warn', '读取后台任务状态失败: ' + this._err(error)); return; }
        let parsed;
        try { parsed = JSON.parse(raw); }
        catch { this.log('warn', '后台任务状态文件损坏，已忽略'); return; }
        if (!parsed || typeof parsed !== 'object') return;
        const list = Array.isArray(parsed.tasks) ? parsed.tasks : [];
        for (const item of list) {
            if (!item || typeof item !== 'object') continue;
            const id = String(item.id ?? '').trim();
            const chatId = String(item.chatId ?? '');
            const ownerId = String(item.ownerId ?? '');
            if (!/^T\d+$/.test(id) || !/^private:\d+$/.test(chatId) || !ownerId || typeof item.prompt !== 'string') continue;
            if (this.tasks.has(id)) continue;
            const task = {
                id, chatId, ownerId, prompt: item.prompt,
                ...(typeof item.accountId === 'string' && item.accountId.trim() !== '' ? { accountId: item.accountId.trim().slice(0, 128) } : {}),
                executionMode: item.executionMode === 'complex' ? 'complex' : 'standard',
                status: ['queued', 'running', 'completed', 'failed', 'cancelled'].includes(item.status) ? item.status : 'failed',
                createdAt: Number(item.createdAt) || this.now(), updatedAt: Number(item.updatedAt) || this.now(),
                authorityLost: item.authorityLost === true,
                attempts: Number(item.attempts) || 0,
                turnsStarted: Number.isSafeInteger(item.turnsStarted) && item.turnsStarted >= 0 ? item.turnsStarted : 0,
                modelSteps: Number.isSafeInteger(item.modelSteps) && item.modelSteps >= 0 ? item.modelSteps : 0,
                toolCalls: Number.isSafeInteger(item.toolCalls) && item.toolCalls >= 0 ? item.toolCalls : 0,
                toolResults: Number.isSafeInteger(item.toolResults) && item.toolResults >= 0 ? item.toolResults : 0,
                toolErrors: Number.isSafeInteger(item.toolErrors) && item.toolErrors >= 0 ? item.toolErrors : 0,
                promptTokensStart: Number.isSafeInteger(item.promptTokensStart) && item.promptTokensStart >= 0 ? item.promptTokensStart : undefined,
                promptTokensEnd: Number.isSafeInteger(item.promptTokensEnd) && item.promptTokensEnd >= 0 ? item.promptTokensEnd : undefined,
                tokenUsage: item.tokenUsage && ['uncachedInputTokens','outputTokens','cacheReadTokens','cacheWriteTokens','totalTokens'].every(key => Number.isSafeInteger(item.tokenUsage[key]) && item.tokenUsage[key] >= 0) ? { ...item.tokenUsage } : undefined,
            };
            if (Number.isFinite(Number(item.startedAt))) task.startedAt = Number(item.startedAt);
            if (Number.isFinite(Number(item.finishedAt))) task.finishedAt = Number(item.finishedAt);
            if (typeof item.result === 'string') task.result = item.result;
            if (typeof item.error === 'string') task.error = item.error;
            if (['unknown', 'not-started'].includes(item.effectStatus)) task.effectStatus = item.effectStatus;
            const effectReceipts = Array.isArray(item.effectReceipts) ? item.effectReceipts.filter(receipt =>
                receipt && typeof receipt === 'object' &&
                typeof receipt.callId === 'string' && receipt.callId.length > 0 && receipt.callId.length <= 128 &&
                typeof receipt.path === 'string' && receipt.path.length > 0 && receipt.path.length <= MAX_EFFECT_RECEIPT_PATH &&
                (receipt.kind === 'present' || receipt.kind === 'absent') &&
                Number.isFinite(Number(receipt.observedAt)) &&
                (receipt.version === undefined || (typeof receipt.version === 'string' && receipt.version.length <= 512))
            ).slice(0, MAX_EFFECT_RECEIPTS).map(receipt => ({
                callId: receipt.callId, path: receipt.path, kind: receipt.kind,
                ...(typeof receipt.version === 'string' ? { version: receipt.version } : {}),
                observedAt: Number(receipt.observedAt),
            })) : [];
            if (effectReceipts.length > 0) task.effectReceipts = effectReceipts;
            if (Number.isSafeInteger(item.effectReceiptCount) && item.effectReceiptCount >= effectReceipts.length)
                task.effectReceiptCount = item.effectReceiptCount;
            else if (effectReceipts.length > 0) task.effectReceiptCount = effectReceipts.length;
            if (item.effectReceiptsTruncated === true) task.effectReceiptsTruncated = true;
            if (typeof item.sessionId === 'string') task.sessionId = item.sessionId;
            if (typeof item.receiptMessageId === 'string') task.receiptMessageId = item.receiptMessageId;
            if (typeof item.hasVisibleText === 'boolean') task.hasVisibleText = item.hasVisibleText;
            if (Number.isSafeInteger(item.toolPaired) && item.toolPaired >= 0) task.toolPaired = item.toolPaired;
            if (Number.isSafeInteger(item.toolUnpaired) && item.toolUnpaired >= 0) task.toolUnpaired = item.toolUnpaired;
            if (Number.isSafeInteger(item.toolNotStarted) && item.toolNotStarted >= 0) task.toolNotStarted = item.toolNotStarted;
            if (item.toolOutcomeUnknown === true) task.toolOutcomeUnknown = true;
            if (typeof item.turnEndReason === 'string' && item.turnEndReason.length > 0 && item.turnEndReason.length <= 64) task.turnEndReason = item.turnEndReason;
            if (['none', 'text-only', 'tool-observed'].includes(item.evidenceKind)) task.evidenceKind = item.evidenceKind;
            if (Number.isSafeInteger(item.toolNoCallIdResults) && item.toolNoCallIdResults >= 0) task.toolNoCallIdResults = item.toolNoCallIdResults;
            if (typeof item.goalPhase === 'string' && item.goalPhase.length > 0 && item.goalPhase.length <= 32) task.goalPhase = item.goalPhase;
            if (typeof item.goalObjective === 'string' && item.goalObjective.length > 0 && item.goalObjective.length <= 240) task.goalObjective = item.goalObjective;
            if (typeof item.verificationNote === 'string' && item.verificationNote.length > 0 && item.verificationNote.length <= 400) task.verificationNote = item.verificationNote;
            const restoredOutcome = TASK_OUTCOME_VALUES.has(item.outcome) ? item.outcome : undefined;
            if (restoredOutcome !== undefined) task.outcome = restoredOutcome;
            setDelivery(task, restoredDelivery(item));
            if (task.status === 'queued' && (task.authorityLost || !this.isAdminPrivate(task.chatId, task.ownerId))) {
                task.status = 'cancelled';
                task.error = '任务所有者已不再具备管理员权限，恢复时已取消。';
                task.effectStatus = 'not-started';
                task.outcome = 'cancelled';
                task.finishedAt = this.now();
                task.updatedAt = task.finishedAt;
                setDelivery(task, 'suppressed-policy');
            }
            if (task.status === 'running') {
                // Side effects may already have happened: never replay a running turn.
                task.status = 'failed';
                task.error = '宿主重载或重启时任务尚未完成，已中断。';
                task.effectStatus = 'unknown';
                task.outcome = 'unknown';
                task.finishedAt = this.now();
                task.updatedAt = task.finishedAt;
            }
            if (task.status === 'completed' && restoredOutcome === undefined && task.legacyCompletion !== true) {
                // Legacy completed records carry no evidence fields; keep them
                // readable but never promote them to a verified completion.
                task.legacyCompletion = true;
            }
            if (task.status === 'failed' && task.outcome === undefined) task.outcome = 'failed';
            if (task.status === 'cancelled' && task.outcome === undefined) task.outcome = 'cancelled';
            if (['failed', 'cancelled'].includes(task.status)) task.effectStatus = interruptedEffect(task);
            this.tasks.set(id, task);
            if (this.shadowEnabled) this._initShadow(task, true);
            const seq = Number(id.slice(1));
            if (Number.isSafeInteger(seq) && seq >= this.nextSeq) this.nextSeq = seq + 1;
        }
        const fileSeq = Number(parsed.nextSeq);
        if (Number.isSafeInteger(fileSeq) && fileSeq > this.nextSeq) this.nextSeq = fileSeq;
        this._prune();
    }
    _terminal(task) { return ['completed', 'failed', 'cancelled'].includes(task.status); }
    _err(error) { return error instanceof Error ? error.message : String(error); }
    _allocId() {
        if (typeof this.newId === 'function') {
            const id = String(this.newId(this.nextSeq) || '').toUpperCase();
            this.nextSeq += 1;
            return id;
        }
        return 'T' + String(this.nextSeq++);
    }
    _plain(task) {
        return {
            id: task.id, chatId: task.chatId, ownerId: task.ownerId, prompt: task.prompt, executionMode: task.executionMode || classifyTaskComplexity(task.prompt), status: task.status,
            ...(typeof task.accountId === 'string' && task.accountId !== '' ? { accountId: task.accountId } : {}),
            createdAt: task.createdAt, updatedAt: task.updatedAt, notified: task.notified === true,
            delivery: task.delivery || 'none', attempts: task.attempts || 0,
            deliveryState: task.deliveryState ?? 'pending',
            ...(task.authorityLost === true ? { authorityLost: true } : {}),
            turnsStarted: task.turnsStarted || 0, modelSteps: task.modelSteps || 0,
            toolCalls: task.toolCalls || 0, toolResults: task.toolResults || 0, toolErrors: task.toolErrors || 0,
            ...(Number.isSafeInteger(task.promptTokensStart) ? { promptTokensStart: task.promptTokensStart } : {}),
            ...(Number.isSafeInteger(task.promptTokensEnd) ? { promptTokensEnd: task.promptTokensEnd } : {}),
            ...(task.tokenUsage ? { tokenUsage: { ...task.tokenUsage } } : {}),
            ...(task.startedAt !== undefined ? { startedAt: task.startedAt } : {}),
            ...(task.finishedAt !== undefined ? { finishedAt: task.finishedAt } : {}),
            ...(task.result !== undefined ? { result: task.result } : {}),
            ...(task.error !== undefined ? { error: task.error } : {}),
            ...(['failed', 'cancelled'].includes(task.status) ? { effectStatus: interruptedEffect(task) } : {}),
            ...(Array.isArray(task.effectReceipts) && task.effectReceipts.length > 0
                ? { effectReceipts: task.effectReceipts.slice(0, MAX_EFFECT_RECEIPTS).map(receipt => ({ ...receipt })) } : {}),
            ...(Number.isSafeInteger(task.effectReceiptCount) && task.effectReceiptCount > 0
                ? { effectReceiptCount: task.effectReceiptCount } : {}),
            ...(task.effectReceiptsTruncated === true ? { effectReceiptsTruncated: true } : {}),
            ...(task.outcome !== undefined && TASK_OUTCOME_VALUES.has(task.outcome) ? { outcome: task.outcome } : {}),
            ...(typeof task.turnEndReason === 'string' && task.turnEndReason !== '' ? { turnEndReason: task.turnEndReason } : {}),
            ...(typeof task.hasVisibleText === 'boolean' ? { hasVisibleText: task.hasVisibleText } : {}),
            ...(['none', 'text-only', 'tool-observed'].includes(task.evidenceKind) ? { evidenceKind: task.evidenceKind } : {}),
            ...(Number.isSafeInteger(task.toolPaired) && task.toolPaired > 0 ? { toolPaired: task.toolPaired } : {}),
            ...(Number.isSafeInteger(task.toolUnpaired) && task.toolUnpaired > 0 ? { toolUnpaired: task.toolUnpaired } : {}),
            ...(Number.isSafeInteger(task.toolNotStarted) && task.toolNotStarted > 0 ? { toolNotStarted: task.toolNotStarted } : {}),
            ...(Number.isSafeInteger(task.toolNoCallIdResults) && task.toolNoCallIdResults > 0 ? { toolNoCallIdResults: task.toolNoCallIdResults } : {}),
            ...(task.toolOutcomeUnknown === true ? { toolOutcomeUnknown: true } : {}),
            ...(typeof task.goalPhase === 'string' && task.goalPhase !== '' ? { goalPhase: task.goalPhase } : {}),
            ...(typeof task.goalObjective === 'string' && task.goalObjective !== '' ? { goalObjective: task.goalObjective } : {}),
            ...(typeof task.verificationNote === 'string' && task.verificationNote !== '' ? { verificationNote: task.verificationNote } : {}),
            ...(task.legacyCompletion === true ? { legacyCompletion: true } : {}),
            ...(task.sessionId !== undefined ? { sessionId: task.sessionId } : {}),
            ...(task.receiptMessageId !== undefined ? { receiptMessageId: task.receiptMessageId } : {}),
        };
    }
    _prune() {
        const terminal = [...this.tasks.values()].filter(t => this._terminal(t)).sort((a, b) => (a.finishedAt || a.updatedAt) - (b.finishedAt || b.updatedAt));
        while (terminal.length > this.cfg.maxHistory) {
            const drop = terminal.shift();
            this.tasks.delete(drop.id);
        }
        while (this.tasks.size > this.cfg.maxHistory + this.cfg.maxConcurrent + this.cfg.maxQueued + 8) {
            const victim = [...this.tasks.values()].filter(t => this._terminal(t)).sort((a, b) => (a.finishedAt || a.updatedAt) - (b.finishedAt || b.updatedAt))[0];
            if (!victim) break;
            this.tasks.delete(victim.id);
        }
    }
    _persistNow() {
        if (!this.stateFile) return Promise.resolve();
        const file = this.stateFile;
        const payload = JSON.stringify({ version: 1, nextSeq: this.nextSeq, tasks: [...this.tasks.values()].map(t => this._plain(t)) }, null, 2);
        const work = async () => {
            try {
                await mkdir(dirname(file), { recursive: true });
                const tmp = file + '.tmp-' + process.pid;
                await writeFile(tmp, payload, 'utf8');
                await rename(tmp, file);
            } catch (error) { this.log('warn', '写入后台任务状态失败: ' + this._err(error)); return false; }
        };
        this.writeChain = this.writeChain.then(work, work);
        return this.writeChain;
    }
    async flush() { await this.startPromise; await this.writeChain; }
    async _send(chatId, text) {
        try {
            const account = this._currentAccount();
            const ownerId = /^private:(\d+)$/.exec(chatId)?.[1];
            const canCommit = () => !this.stopping && this.isAdminPrivate(chatId, ownerId) &&
                this._accountAllows({ accountId: account.id });
            if (!canCommit()) return false;
            const ids = await this.sendToChat(chatId, text, { armFollowup: false, canCommit });
            return Array.isArray(ids) ? ids.length > 0 : ids !== undefined && ids !== null && ids !== false;
        } catch (error) {
            this.log('warn', '后台任务通知发送失败: ' + this._err(error));
            return false;
        }
    }
    async handleCommand({ chatId, userId, text, fromGroup = false } = {}) {
        const parsed = parseTaskCommand(text);
        if (parsed === null) return { handled: false };
        if (!this.isAdminPrivate(chatId, userId) || chatId.startsWith('group:')) {
            this.log('debug', '后台任务命令拒绝：仅管理员本人私聊可用');
            return { handled: true, ok: false, error: '仅管理员本人私聊可用' };
        }
        await this.start();
        if (this.stopping) return { handled: true, ok: false, error: '通道正在停止' };
        if (!this.cfg.enabled) {
            await this._send(chatId, '后台任务通道当前未启用。');
            return { handled: true, ok: false, error: 'disabled' };
        }
        if (parsed.action === 'help') {
            await this._send(chatId, this._helpText());
            return { handled: true, ok: true, action: 'help' };
        }
        if (parsed.action === 'start') return this._handleStart(chatId, userId, parsed.prompt);
        if (parsed.action === 'status') return this._handleStatus(chatId, parsed.id);
        if (parsed.action === 'cancel') return this._handleCancel(chatId, parsed.id);
        return { handled: true, ok: false };
    }
    async tryHandleCommand(args) {
        try { return await this.handleCommand(args); }
        catch (error) { this.log('warn', '后台任务命令处理失败: ' + this._err(error)); return { handled: true, ok: false, error: 'internal-error' }; }
    }
    _helpText() {
        return '后台任务（仅管理员本人私聊）：\n/task <内容> — 立即回执并在独立会话后台执行，结果主动发回这里\n/task status [T编号] — 查看近期任务或单个任务\n/task cancel <T编号> — 取消等待中或运行中的任务\n/task help — 本帮助';
    }
    _countPending() { let n = 0; for (const t of this.tasks.values()) if (!this._terminal(t)) n += 1; return n; }
    async _handleStart(chatId, userId, rawPrompt) {
        const prompt = String(rawPrompt ?? '').trim();
        if (prompt === '') {
            await this._send(chatId, '用法：/task <要后台处理的内容>；/task help 查看说明。');
            return { handled: true, ok: false, error: 'empty' };
        }
        if (prompt.length > this.cfg.maxPromptChars) {
            await this._send(chatId, '任务内容太长（最多 ' + this.cfg.maxPromptChars + ' 字），请精简后重发。');
            return { handled: true, ok: false, error: 'too-long' };
        }
        if (this._countPending() >= this.cfg.maxConcurrent + this.cfg.maxQueued) {
            await this._send(chatId, '后台任务排队已满，请稍后再试，或用 /task status 查看进度。');
            return { handled: true, ok: false, error: 'queue-full' };
        }
        const account = this._currentAccount();
        if (account.enforced && account.id === '') {
            this.log('warn', '后台任务拒绝派发：无法确认当前 QQ 账号');
            return { handled: true, ok: false, error: 'account-unavailable' };
        }
        const id = this._allocId();
        if (this.tasks.has(id)) return { handled: true, ok: false, error: 'id-collision' };
        const task = { id, chatId, ownerId: String(userId), prompt, executionMode: classifyTaskComplexity(prompt), status: 'queued', createdAt: this.now(), updatedAt: this.now(), notified: false, delivery: 'none', attempts: 0, turnsStarted: 0, modelSteps: 0, toolCalls: 0, toolResults: 0, toolErrors: 0, hasVisibleText: false, toolPaired: 0, toolUnpaired: 0, toolNotStarted: 0, ...(account.enforced ? { accountId: account.id } : {}) };
        setDelivery(task, 'pending');
        this.tasks.set(id, task);
        if (this.shadowEnabled) this._initShadow(task, false);
        const receipt = '已接单 ' + id + '，后台处理中。完成后结果会发到这里；/task status ' + id + ' 可查看进度。';
        await this._persistNow();
        const sent = await this._send(chatId, receipt);
        if (sent && task.receiptMessageId === undefined) task.receiptMessageId = 'sent';
        await this._persistNow();
        this._pump();
        return { handled: true, ok: true, action: 'start', taskId: id, status: task.status, receipt };
    }
    _visibleTasks(chatId) {
        return [...this.tasks.values()].filter(t => t.chatId === chatId && this._accountAllows(t)).sort((a, b) => b.createdAt - a.createdAt || (Number(b.id.slice(1)) || 0) - (Number(a.id.slice(1)) || 0));
    }
    _label(task) {
        if (task.cancelRequested && task.status === 'running') return '取消中';
        // Legacy records and explicit outcomes share one label vocabulary with
        // notifications; partial/tool-error wording stays in outcomeLabel().
        if (task.outcome !== undefined || task.legacyCompletion === true) return outcomeLabel(task);
        if (completedToolError(task)) return '⚠️ ' + COMPLETED_TOOL_ERROR_LABEL;
        return ({ queued: '排队中', running: '运行中', completed: '已完成', failed: '失败', cancelled: '已取消' })[task.status] || task.status;
    }
    _statusDetail(task) {
        const start = task.startedAt ?? task.createdAt;
        const elapsed = (task.finishedAt ?? this.now()) - start;
        const lines = ['[' + task.id + '] ' + this._label(task) + ' · 耗时 ' + seconds(elapsed) + ' · 尝试 ' + (task.attempts || 0) + ' 次'];
        lines.push('内容：' + oneLine(task.prompt, 120));
        if (this._terminal(task)) lines.push('通知：' + deliveryStates[task.deliveryState ?? 'pending'][2]);
        lines.push('执行模式：' + ({ quick: '快速单步', standard: '常规', complex: '复杂任务' }[task.executionMode] || '常规'));
        lines.push('执行观测：回合 ' + (task.turnsStarted || 0) + ' · 模型步骤 ' + (task.modelSteps || 0) + ' · 工具调用 ' + (task.toolCalls || 0) + '（结果 ' + (task.toolResults || 0) + '，错误 ' + (task.toolErrors || 0) + '）');
        const basis = completionBasisLine(task);
        if (basis) lines.push(basis);
        if (task.legacyCompletion === true && completedToolError(task)) lines.push('⚠️ ' + COMPLETED_TOOL_ERROR_LABEL + '：旧记录仍保留当时的工具报错，实际结果无法据此确认。');
        lines.push('最近一次请求提示词 Token：' + (Number.isSafeInteger(task.promptTokensStart) ? task.promptTokensStart : '不可用') + ' → ' + (Number.isSafeInteger(task.promptTokensEnd) ? task.promptTokensEnd : '不可用') + '（供应商上报）');
        lines.push(task.tokenUsage ? '供应商上报用量：输入 ' + task.tokenUsage.uncachedInputTokens + ' · 输出 ' + task.tokenUsage.outputTokens + ' · 缓存读 ' + task.tokenUsage.cacheReadTokens + ' · 缓存写 ' + task.tokenUsage.cacheWriteTokens + ' · 合计 ' + task.tokenUsage.totalTokens + ' Token（仅含有用量回执的尝试）' : '供应商累计用量：未上报');
        if (task.status === 'completed' && task.outcome === 'unverified') {
            lines.push('待核实：' + (task.verificationNote || '无法确认用户目标已完成，请核对实际结果。'));
            lines.push('以下模型输出不代表实际验收结果：' + resultForDisplay(task, 300));
        }
        else if (task.status === 'completed' && completedToolError(task)) {
            lines.push(modelOutputNotice(task));
            lines.push(resultForDisplay(task, 300));
        }
        else if (task.status === 'completed' && task.outcome === 'chat-complete') {
            lines.push('回复（纯对话，无实际执行证据）：' + resultForDisplay(task, 300));
        }
        else if (task.status === 'completed') lines.push('结果：' + resultForDisplay(task, 300));
        else if (task.status === 'failed') lines.push('原因：' + truncate(task.error || '未知错误', 300));
        else if (task.status === 'queued') lines.push('正在等待空闲的后台执行位。');
        else if (task.status === 'running') lines.push(task.cancelRequested ? '已请求取消，等待当前工具步骤安全停下。' : '独立会话执行中，主对话不受影响。');
        const effects = effectNotice(task);
        if (effects) lines.push(effects);
        return lines.join('\n');
    }
    async _handleStatus(chatId, id) {
        if (id) {
            const task = this.tasks.get(id);
            if (!task || task.chatId !== chatId || !this._accountAllows(task)) {
                await this._send(chatId, '没有找到属于本会话的任务 ' + id + '。');
                return { handled: true, ok: false, error: 'not-found', taskId: id };
            }
            await this._send(chatId, this._statusDetail(task));
            return { handled: true, ok: true, action: 'status', taskId: id, task: this._plain(task) };
        }
        const list = this._visibleTasks(chatId).slice(0, 10);
        if (list.length === 0) {
            await this._send(chatId, '还没有后台任务。发 /task <内容> 派发一个。');
            return { handled: true, ok: true, action: 'status', tasks: [] };
        }
        const lines = ['本会话近期后台任务（最多显示 10 条）：'];
        for (const t of list) lines.push(t.id + ' · ' + this._label(t) + ' · ' + seconds((t.finishedAt ?? this.now()) - (t.startedAt ?? t.createdAt)) + ' · ' + oneLine(t.prompt, 36));
        await this._send(chatId, lines.join('\n'));
        return { handled: true, ok: true, action: 'status', tasks: list.map(t => this._plain(t)) };
    }
    /** Deliver a bounded follow-up to the one active task in this exact owner-private chat.
     * The caller is the foreground Agent; no new task/session is created.
     */
    async followup({ chatId, userId, taskId = '', instruction } = {}) {
        const owner = String(userId ?? '').trim();
        if (!this.isAdminPrivate(chatId, owner))
            return { ok: false, reason: 'unauthorized' };
        const text = String(instruction ?? '').trim();
        if (!text || text.length > 500)
            return { ok: false, reason: 'invalid-instruction' };
        const active = this._visibleTasks(chatId).filter(task =>
            task.status === 'running' && task.cancelRequested !== true &&
            task.authorityLost !== true && task.ownerId === owner);
        let task;
        if (taskId) {
            task = active.find(item => item.id === String(taskId).toUpperCase());
            if (!task) return { ok: false, reason: 'task-not-running' };
        } else {
            if (active.length === 0) return { ok: false, reason: 'no-active-task' };
            if (active.length > 1)
                return { ok: false, reason: 'ambiguous-task', taskIds: active.map(item => item.id) };
            [task] = active;
        }
        if (!this._accountAllows(task)) return { ok: false, reason: 'account-changed' };
        const entry = this.active.get(task.id);
        // The handle is visible early for cancellation and late for cleanup.
        // Only the interval between successful start and idle accepts input.
        if (this.stopping || task.timeoutRequested || entry?.acceptingFollowup !== true)
            return { ok: false, reason: 'followup-unavailable' };
        const handle = entry.handle;
        if (typeof handle?.followup !== 'function')
            return { ok: false, reason: 'followup-unavailable' };
        let accepted = false;
        try { accepted = await handle.followup(text) === true; }
        catch { accepted = false; }
        if (!accepted) return { ok: false, reason: 'followup-rejected' };
        task.followupCount = Math.min(1000, (Number(task.followupCount) || 0) + 1);
        task._followupInstruction = text;
        if (this.shadowEnabled) {
            const shadowEntry = this.shadows.get(task.id);
            if (shadowEntry && !shadowEntry.evaluation) {
                try { shadowEntry.ledger.applyUserFollowup(text); } catch {}
            }
        }
        task.updatedAt = this.now();
        await this._persistNow();
        return { ok: true, taskId: task.id, followupCount: task.followupCount };
    }
    async _handleCancel(chatId, id) {
        if (!id) {
            await this._send(chatId, '请带任务编号：/task cancel T1');
            return { handled: true, ok: false, error: 'missing-id' };
        }
        const task = this.tasks.get(id);
        if (!task || task.chatId !== chatId || !this._accountAllows(task)) {
            await this._send(chatId, '没有找到属于本会话的任务 ' + id + '。');
            return { handled: true, ok: false, error: 'not-found', taskId: id };
        }
        if (this._terminal(task)) {
            if (completedToolError(task)) await this._send(chatId, '任务 ' + id + ' 已是' + COMPLETED_TOOL_ERROR_LABEL + '，无需取消。');
            else await this._send(chatId, '任务 ' + id + ' 已经是' + this._label(task) + '状态，无需取消。');
            return { handled: true, ok: false, error: 'already-terminal', taskId: id, status: task.status };
        }
        if (task.status === 'queued') {
            task.status = 'cancelled';
            task.error = '已取消（尚未开始执行）';
            task.effectStatus = 'not-started';
            task.outcome = 'cancelled';
            task.finishedAt = this.now();
            task.updatedAt = task.finishedAt;
            await this._finishNotification(task);
            return { handled: true, ok: true, action: 'cancel', taskId: id, status: 'cancelled' };
        }
        if (task.cancelRequested) return { handled: true, ok: true, action: 'cancel', taskId: id, status: 'cancelling' };
        task.cancelRequested = true;
        this._transitionContext(task, 'cancelling');
        task.updatedAt = this.now();
        await this._persistNow();
        const live = this.active.get(id);
        try { live?.handle?.cancel?.({ kind: 'user' }); }
        catch (error) { this.log('warn', '取消后台任务失败: ' + this._err(error)); }
        return { handled: true, ok: true, action: 'cancel', taskId: id, status: 'cancelling' };
    }
    _pump() {
        if (this.stopping || !this.cfg.enabled) return;
        let running = 0;
        for (const t of this.tasks.values()) if (t.status === 'running') running += 1;
        for (const task of [...this.tasks.values()].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))) {
            if (running >= this.cfg.maxConcurrent) break;
            if (task.status !== 'queued') continue;
            const accountAllowed = this._accountAllows(task);
            if (!this.isAdminPrivate(task.chatId, task.ownerId) || !accountAllowed) {
                task.status = 'cancelled';
                task.error = accountAllowed ? '任务所有者已不再具备管理员权限，派发前已取消。' : '任务绑定的 QQ 账号已变化，派发前已取消。';
                task.effectStatus = 'not-started';
                task.outcome = 'cancelled';
                task.finishedAt = this.now();
                task.updatedAt = task.finishedAt;
                if (!accountAllowed) {
                    task.authorityLost = true;
                    setDelivery(task, 'suppressed-policy');
                }
                void this._persistNow();
                continue;
            }
            task.status = 'running';
            task._executionDispatched = false;
            task.startedAt = this.now();
            task.updatedAt = task.startedAt;
            task.attempts = (task.attempts || 0) + 1;
            task.timeoutAt = task.startedAt + this.cfg.timeoutMs;
            running += 1;
            const token = {};
            task._token = token;
            task._done = this._run(task, token).catch(error => this.log('error', '后台任务执行器异常 ' + task.id + ': ' + this._err(error)));
            void this._persistNow();
        }
    }
    _clearRuntime(task) {
        if (task._timeoutTimer !== undefined) { clearTimeout(task._timeoutTimer); task._timeoutTimer = undefined; }
    }
    async _run(task, token) {
        let handle;
        let registeredSession;
        const sessionOf = value => String(value?.sessionId ?? value?.agent?.session?.id ?? task.sessionId ?? '');
        const sharesActiveAgent = value => {
            const owner = this.bySession.get(sessionOf(value));
            const live = this.active.get(owner)?.handle;
            return !!live && (live === value || (live.agent && live.agent === value?.agent));
        };
        let timeoutTimer;
        let disposePromise;
        const dispose = target => {
            const current = target ?? handle;
            if (disposePromise) return disposePromise;
            if (typeof current?.dispose !== 'function') return Promise.resolve();
            disposePromise = Promise.resolve().then(() => current.dispose()).catch(error => {
                this.log('debug', '后台任务会话清理失败: ' + this._err(error));
            });
            return disposePromise;
        };
        task._dispose = dispose;
        const deadline = new Promise(resolve => {
            const remainingMs = Math.max(0, Number(task.timeoutAt ?? (this.now() + this.cfg.timeoutMs)) - this.now());
            timeoutTimer = setTimeout(() => resolve({ kind: 'timeout' }), remainingMs);
            timeoutTimer.unref?.();
            task._timeoutTimer = timeoutTimer;
        });
        const stoppedSignal = new Promise(resolve => { task._stopResolve = () => resolve({ kind: 'stopped' }); });
        try {
            if (typeof this.launchAgent !== 'function') throw new Error('后台执行器不可用');
            const launchPromise = Promise.resolve().then(() => {
                if (!this._accountAllows(task)) task.authorityLost = true;
                if (this.stopping || task.cancelRequested || !this.isAdminPrivate(task.chatId, task.ownerId) || !this._accountAllows(task)) {
                    throw new Error('任务所有者已失去管理员权限或执行通道正在停止，拒绝启动。');
                }
                return this.launchAgent(task);
            });
            const launched = await Promise.race([
                launchPromise.then(value => ({ kind: 'launched', value }), error => ({ kind: 'error', error })),
                deadline,
                stoppedSignal,
            ]);
            if (launched.kind === 'stopped') {
                void launchPromise.then(async lateHandle => {
                    if (sharesActiveAgent(lateHandle)) return;
                    try { lateHandle?.cancel?.({ kind: 'user' }); } catch { /* best effort */ }
                    await Promise.race([dispose(lateHandle), realDelay(2000)]);
                }, () => {});
                if (!this._terminal(task)) await this._finalize(task, 'failed', { error: '宿主停止期间执行会话仍在创建，任务已中断。' });
                return;
            }
            if (launched.kind === 'timeout') {
                task.timeoutRequested = true;
                this._transitionContext(task, 'cancelling');
                task.updatedAt = this.now();
                this.log('warn', '后台任务 ' + task.id + ' 在创建执行会话时超时');
                // If session creation finishes late, immediately cancel and dispose it.
                void launchPromise.then(async lateHandle => {
                    if (sharesActiveAgent(lateHandle)) return;
                    try { lateHandle?.cancel?.({ kind: 'user' }); } catch { /* best effort */ }
                    await Promise.race([dispose(lateHandle), realDelay(2000)]);
                }, () => {});
                await this._finalize(task, 'failed', { error: '后台任务超时（' + seconds(this.cfg.timeoutMs) + '）：创建执行会话未能及时完成' });
                return;
            }
            if (launched.kind === 'error') throw launched.error;
            handle = launched.value;
            const sid = sessionOf(handle);
            if (sid && this.bySession.has(sid)) {
                // The original task owns this event stream. Never release its agent.
                if (sharesActiveAgent(handle)) handle = undefined;
                throw new Error('后台任务会话已被其他任务占用，拒绝重复绑定。');
            }
            if (task._token !== token || this._terminal(task)) { await dispose(); return; }
            const accountAllowed = this._accountAllows(task);
            if (!accountAllowed) task.authorityLost = true;
            if (!this.isAdminPrivate(task.chatId, task.ownerId) || !accountAllowed) {
                this._transitionContext(task, 'cancelling');
                try { handle?.cancel?.({ kind: 'user' }); } catch { /* best effort */ }
                await Promise.race([dispose(), realDelay(2000)]);
                await this._finalize(task, 'cancelled', { error: accountAllowed ? '任务创建执行会话期间管理员权限已撤销，未开始执行。' : '任务创建执行会话期间 QQ 账号已变化，未开始执行。' });
                return;
            }
            if (task.cancelRequested || this.stopping) {
                this._transitionContext(task, 'cancelling');
                try { handle?.cancel?.({ kind: 'user' }); } catch { /* best effort */ }
                await Promise.race([dispose(), realDelay(2000)]);
                if (!this._terminal(task)) {
                    await this._finalize(task, task.cancelRequested ? 'cancelled' : 'failed', {
                        error: task.cancelRequested ? '已在创建执行会话期间取消' : '宿主停止期间创建执行会话，任务已中断',
                    });
                }
                return;
            }
            if (sid) {
                registeredSession = task.sessionId = sid;
                this.bySession.set(sid, task.id);
            }
            const entry = { handle, acceptingFollowup: false };
            this.active.set(task.id, entry);
            if (this.shadowEnabled) this._bindShadowAttempt(task, handle);
            this.log('info', '后台任务 ' + task.id + ' 开始执行' + (sid ? ' (session ' + sid + ')' : ''));
            const readPromptTokens = async () => {
                if (typeof handle.readPromptTokens !== 'function') return null;
                try {
                    const value = await handle.readPromptTokens();
                    return Number.isSafeInteger(value) && value >= 0 ? value : null;
                } catch (error) {
                    this.log('debug', '后台任务提示词 Token 计量不可用 ' + task.id + ': ' + this._err(error));
                    return null;
                }
            };
            const execution = (async () => {
                await handle.prepare?.();
                const admissionState = () => {
                    if (this.stopping) return 'stopped';
                    if (task.cancelRequested) return 'cancelled';
                    if (this._terminal(task)) return 'cancelled';
                    if (!this.isAdminPrivate(task.chatId, task.ownerId)) return 'admin-revoked';
                    if (!this._accountAllows(task)) return 'account-changed';
                    return '';
                };
                let admission = admissionState();
                if (admission) return { kind: admission };
                task.promptTokensStart = await readPromptTokens();
                // Workspace preparation and token inspection are asynchronous. Recheck
                // the live admin policy and task lifecycle immediately before start().
                admission = admissionState();
                if (admission) return { kind: admission };
                // Mark before calling start: a thrown/aborted call is not proof
                // that the host or a tool performed no operation.
                task._executionDispatched = true;
                await handle.start();
                entry.acceptingFollowup = true;
                try { await handle.whenIdle(); }
                finally { entry.acceptingFollowup = false; }
                task.promptTokensEnd = await readPromptTokens();
                if (task._usageReported && typeof handle.readTokenUsage === 'function') {
                    try {
                        const usage = handle.readTokenUsage();
                        const keys = ['uncachedInputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'];
                        if (usage && keys.every(key => Number.isSafeInteger(usage[key]) && usage[key] >= 0)) {
                            const totalTokens = keys.reduce((sum, key) => sum + usage[key], 0);
                            if (Number.isSafeInteger(totalTokens)) task.tokenUsage = { ...Object.fromEntries(keys.map(key => [key, usage[key]])), totalTokens };
                        }
                    } catch (error) {
                        this.log('debug', '后台任务供应商 Token 用量读取不可用 ' + task.id + ': ' + this._err(error));
                    }
                }
                return { kind: 'idle' };
            })().catch(error => ({ kind: 'error', error }));
            const outcome = await Promise.race([execution, deadline, stoppedSignal]);
            if (outcome.kind === 'stopped') {
                this._transitionContext(task, 'cancelling');
                try { handle.cancel?.({ kind: 'user' }); } catch { /* best effort */ }
                await Promise.race([dispose(), realDelay(2000)]);
                if (!this._terminal(task)) {
                    const mayHaveRun = task._executionDispatched === true || (task.turnsStarted || 0) > 0 || (task.toolCalls || 0) > 0;
                    await this._finalize(task, 'failed', {
                        error: '宿主停止时任务已中断并释放执行会话。',
                        outcome: mayHaveRun ? 'unknown' : 'failed',
                    });
                }
                return;
            }
            if (outcome.kind === 'cancelled' || outcome.kind === 'admin-revoked' || outcome.kind === 'account-changed') {
                this._transitionContext(task, 'cancelling');
                if (outcome.kind === 'account-changed') task.authorityLost = true;
                try { handle.cancel?.({ kind: 'user' }); } catch { /* best effort */ }
                await Promise.race([dispose(), realDelay(2000)]);
                if (!this._terminal(task)) {
                    const error = outcome.kind === 'account-changed'
                        ? '工作区准备期间 QQ 账号已变化，后台任务未启动。'
                        : outcome.kind === 'admin-revoked'
                            ? '工作区准备期间管理员权限已撤销，后台任务未启动。'
                            : '后台任务在启动前已取消，未执行任务内容。';
                    await this._finalize(task, 'cancelled', { error });
                }
                return;
            }
            if (outcome.kind === 'timeout') {
                task.timeoutRequested = true;
                this._transitionContext(task, 'cancelling');
                task.updatedAt = this.now();
                this.log('warn', '后台任务 ' + task.id + ' 超时，正在取消');
                try { handle.cancel?.({ kind: 'user' }); } catch { /* best effort */ }
                // Give cooperative cancellation a short grace period, then dispose the
                // agent handle with a bound. A stuck tool must not hold the queue forever.
                const stopped = await Promise.race([execution.then(() => true), realDelay(2000).then(() => false)]);
                await Promise.race([dispose(), realDelay(2000)]);
                if (!this._terminal(task)) {
                    // A runner-driven timeout asks the bridge handle to cancel, which
                    // marks cancelRequested for the dispatch guard. That flag must not
                    // reclassify a deadline as a user cancellation.
                    const cancelled = task.cancelRequested === true && task.timeoutRequested !== true;
                    // Once the execution session was dispatched its side effects are
                    // unknown; a timeout is not proof that nothing happened.
                    const mayHaveRun = task._executionDispatched === true || (task.turnsStarted || 0) > 0 || (task.toolCalls || 0) > 0;
                    await this._finalize(task, cancelled ? 'cancelled' : 'failed', {
                        error: cancelled
                            ? '已请求取消；执行器未能及时结束，已请求释放会话'
                            : '后台任务超时（' + seconds(this.cfg.timeoutMs) + '）；已请求取消' + (stopped ? '' : '，执行器未在宽限期内停止并已释放会话'),
                        ...(cancelled ? {} : { outcome: mayHaveRun ? 'unknown' : 'failed' }),
                    });
                }
                return;
            }
            if (outcome.kind === 'error') throw outcome.error;
            if (this._terminal(task)) return;
            if (!this._accountAllows(task)) {
                task.authorityLost = true;
                this._transitionContext(task, 'cancelling');
                await this._finalize(task, 'cancelled', { error: '任务执行期间 QQ 账号已变化，结果已拦截。' });
                return;
            }
            const reason = task._reason;
            if (this.stopping && task.cancelRequested !== true) {
                await this._finalize(task, 'failed', { error: '宿主重载或停止时任务尚未完成，已中断。', outcome: 'unknown' });
            } else if (task.cancelRequested) {
                await this._finalize(task, 'cancelled', { error: '已由主人取消' });
            } else if (task._turnEnded !== true) {
                await this._finalize(task, 'failed', {
                    error: '未观察到回合结束事件（turn/end），执行结果未知，不能判定为成功。',
                    outcome: 'unknown',
                    turnEndReason: 'missing',
                });
            } else {
                const kind = normalizeTurnEndKind(reason);
                task.turnEndReason = kind || 'unknown';
                if (!kind) {
                    await this._finalize(task, 'failed', { error: '回合结束原因缺失或格式无效，执行结果未知，不能判定为成功。', outcome: 'unknown' });
                } else if (kind === 'completed') {
                    if (!((task.turnsStarted || 0) > 0)) {
                        await this._finalize(task, 'failed', { error: '未观察到回合开始事件（turn/start），不能确认回合结果。', outcome: 'unknown' });
                    } else {
                        const decision = this._completionDecision(task);
                        if (decision.status === 'completed') {
                            await this._finalize(task, 'completed', { result: decision.result, outcome: decision.outcome });
                        } else {
                            await this._finalize(task, 'failed', { error: decision.error, outcome: decision.outcome });
                        }
                    }
                } else if (kind === 'error') {
                    await this._finalize(task, 'failed', { error: reason.error?.message || '模型回合出错' });
                } else if (kind === 'cancelled' || kind === 'aborted') {
                    await this._finalize(task, 'cancelled', { error: '回合被取消' });
                } else if (kind === 'max-tokens') {
                    await this._finalize(task, 'failed', { error: '模型输出达到上限，任务结果不完整。' });
                } else if (kind === 'blocked') {
                    await this._finalize(task, 'failed', { error: '回合在开始前被系统拦截' });
                } else {
                    const why = kind === 'interrupted'
                        ? '回合被中断（DSH interrupted）'
                        : kind === 'forked'
                            ? '回合因分支闭合（DSH forked）'
                            : '回合结束原因未知（' + kind + '）';
                    await this._finalize(task, 'failed', { error: why + '，执行结果未知，不能判定为成功。', outcome: 'unknown' });
                }
            }
        } catch (error) {
            if (!this._accountAllows(task)) task.authorityLost = true;
            if (!this._terminal(task)) {
                const mayHaveRun = task._executionDispatched === true || (task.turnsStarted || 0) > 0 || (task.toolCalls || 0) > 0;
                await this._finalize(task, 'failed', { error: this._err(error) || '后台执行失败', outcome: mayHaveRun ? 'unknown' : 'failed' });
            }
        } finally {
            if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
            this.active.delete(task.id);
            if (registeredSession && this.bySession.get(registeredSession) === task.id) {
                this.bySession.delete(registeredSession);
            }
            this._clearRuntime(task);
            delete task._dispose;
            delete task._stopResolve;
            await dispose();
        }
    }
    /** Called by bridge's existing host 'session/event' subscription for task sessions. */
    onSessionEvent(sessionId, event) {
        const id = this.bySession.get(String(sessionId));
        if (id === undefined) return;
        const task = this.tasks.get(id);
        if (this.shadowEnabled && task && task.status === 'running' && event && typeof event.type === 'string') {
            const shadowEntry = this.shadows.get(task.id);
            if (shadowEntry && !shadowEntry.evaluation && shadowEntry.ledger.terminal === null &&
                String(sessionId) === String(task.sessionId ?? '')) {
                try { shadowEntry.ledger.ingest(event); } catch {}
            }
        }
        if (!task || task.status !== 'running' || task.cancelRequested || task.authorityLost || this.stopping || !this.isAdminPrivate(task.chatId, task.ownerId) || !this._accountAllows(task)) return;
        const context = task.runtimeContext;
        if (this.validateEventContext) {
            try { if (this.validateEventContext(context, task, String(sessionId)) !== true) return; }
            catch { return; }
        }
        // Production bridge tasks carry RuntimeContextV1. Keep the runner's
        // isolated unit/adapter contract usable without that optional envelope;
        // bySession still supplies the exact Session correlation in that case.
        if (context && (context.version !== 1 || context.channel !== 'qq' || context.lifecycle !== 'running' ||
            context.actor?.id !== String(task.ownerId) || context.conversation?.id !== task.chatId ||
            context.session?.id !== String(sessionId) || context.task?.id !== task.id)) return;
        // Session event seq is the host's durable event identity. Ignore duplicate
        // callbacks when it is present; older/test adapters without seq still work.
        if (Number.isSafeInteger(event?.seq) && event.seq >= 0) {
            if (task._lastEventSeq !== undefined && event.seq <= task._lastEventSeq) return;
            task._lastEventSeq = event.seq;
        }
        const data = event?.data ?? {};
        if (event?.type === 'turn/start') {
            task.turnsStarted = (task.turnsStarted || 0) + 1;
            // A followup opens a new goal round. Turn-local evidence/text must
            // never be inherited from an earlier turn; cumulative counts and
            // trusted receipts stay available as historical operation facts.
            task._turnEnded = false;
            task._reason = undefined;
            task._turn = newTurnEvidence();
            task._lastText = '';
            task.hasVisibleText = false;
            this._pendingToolCalls(task).clear();
        } else if (event?.type === 'step/start') {
            task.modelSteps = (task.modelSteps || 0) + 1;
        } else if (event?.type === 'assistant/message' || event?.type === 'assistant/attempt') {
            if (data.usage !== undefined || (Array.isArray(data.stream) && data.stream.some(chunk => chunk?.type === 'usage')))
                task._usageReported = true;
            if (event.type === 'assistant/attempt') return;
            const turn = this._ensureTurn(task);
            if (Array.isArray(data.message?.content)) {
                for (const block of data.message.content) {
                    if (block?.type === 'tool-call' && typeof block.id === 'string' && block.id !== '') {
                        const pending = this._pendingToolCalls(task);
                        if (!pending.has(block.id)) pending.set(block.id, { called: false });
                    }
                }
            }
            const text = assistantVisibleText(data.message);
            if (text.trim() !== '') { turn.text = text; turn.hasText = true; task._lastText = text; task.hasVisibleText = true; }
        } else if (event?.type === 'tool/call') {
            if (typeof data.callId === 'string' && data.callId !== '' && typeof data.name === 'string' && data.name !== '') {
                const turn = this._ensureTurn(task);
                task.toolCalls = (task.toolCalls || 0) + 1;
                turn.callCount += 1;
                turn.callIds.add(data.callId);
                turn.calls.push({ callId: data.callId, name: data.name });
                this._rememberToolCall(task, data.callId);
                const pending = this._pendingToolCalls(task);
                const entry = pending.get(data.callId) || {};
                entry.called = true;
                entry.name = data.name;
                pending.set(data.callId, entry);
                // DSH goal tools carry the objective/phase in tool arguments.
                if (data.name === 'create_goal' || data.name === 'update_goal') this._recordGoalArgs(task, turn, data.arguments);
            }
        } else if (event?.type === 'tool/result') {
            const message = data.message;
            if (message?.source?.kind === 'tool') this._recordToolResult(task, data, message);
        } else if (event?.type === 'goal/change' || event?.kind === 'goal/change') {
            // Reuse DSH goal primitives (goal/change operation + GoalSnapshot).
            // The goal objective identifies the goal; 'complete' is only a
            // model-level claim and never substitutes for execution evidence.
            const goal = data.goal && typeof data.goal === 'object' ? data.goal : null;
            const objective = typeof goal?.objective === 'string' ? oneLine(goal.objective, 240) : '';
            const operation = typeof data.operation === 'string' ? data.operation.slice(0, 32) : '';
            const phase = typeof goal?.phase === 'string' ? goal.phase.slice(0, 32) : (operation === 'clear' ? 'cleared' : '');
            if (objective !== '') task.goalObjective = objective;
            if (operation !== '') task.goalOperation = operation;
            if (phase !== '') task.goalPhase = phase;
            const turn = turnEvidenceOf(task);
            if (turn) {
                if (objective !== '') turn.goalObjective = objective;
                if (operation !== '') turn.goalOperation = operation;
                if (phase !== '') turn.goalPhase = phase;
            }
        } else if (event?.type === 'turn/end') {
            task._reason = data.reason;
            task._turnEnded = true;
            const kind = normalizeTurnEndKind(data.reason);
            task.turnEndReason = kind || 'unknown';
            this._settleToolPairing(task);
        }
    }
    _ensureTurn(task) {
        if (!(task._turn && typeof task._turn === 'object')) task._turn = newTurnEvidence();
        return task._turn;
    }
    _rememberToolCall(task, callId) {
        if (!(task._knownCallIds instanceof Set)) task._knownCallIds = new Set();
        task._knownCallIds.add(callId);
    }
    _recordGoalArgs(task, turn, rawArguments) {
        let args = rawArguments;
        if (typeof args === 'string') {
            try { args = JSON.parse(args); } catch { return; }
        }
        if (!args || typeof args !== 'object') return;
        const objective = typeof args.objective === 'string' ? oneLine(args.objective, 240) : '';
        if (objective !== '') { task.goalObjective = objective; if (turn) turn.goalObjective = objective; }
        const phase = typeof args.phase === 'string' ? args.phase.slice(0, 32) : (typeof args.status === 'string' ? args.status.slice(0, 32) : '');
        if (phase !== '') { task.goalPhase = phase; if (turn) turn.goalPhase = phase; }
    }
    _recordToolResult(task, data, message) {
        const turn = this._ensureTurn(task);
        const isError = message.isError === true;
        const callId = typeof message.source.callId === 'string' && message.source.callId !== ''
            ? message.source.callId
            : (typeof message.toolCallId === 'string' ? message.toolCallId : '');
        const errorCode = data.error && typeof data.error === 'object' ? data.error.code : undefined;
        const messageId = typeof message.id === 'string' ? message.id : '';
        // Align with DSH ToolCallRecovery: synthetic closer results are not
        // evidence of a completed tool. TOOL_OUTCOME_UNKNOWN is an unknown
        // outcome; TOOL_NOT_STARTED means the call never ran.
        let recovery = '';
        if (errorCode === 'TOOL_NOT_STARTED') recovery = 'not-started';
        else if (errorCode === 'TOOL_OUTCOME_UNKNOWN' || RECOVERY_UNKNOWN_PREFIXES.some(prefix => messageId.startsWith(prefix))) recovery = 'unknown';
        const pending = this._pendingToolCalls(task);
        if (callId !== '') {
            // Duplicate or late results (same callId after it was already
            // resolved, or after turn/end settled the call) must never inflate
            // counts or create a second success proof.
            const alreadyResolved = turn.resolved.has(callId);
            const lateKnown = !pending.has(callId) && task._knownCallIds instanceof Set && task._knownCallIds.has(callId);
            if (alreadyResolved || lateKnown) {
                turn.duplicateResults += 1;
                return;
            }
            task.toolResults = (task.toolResults || 0) + 1;
            if (isError) task.toolErrors = (task.toolErrors || 0) + 1;
            const matched = pending.has(callId);
            if (matched) pending.delete(callId);
            if (recovery === 'unknown') {
                task.toolOutcomeUnknown = true;
                turn.outcomeUnknown = true;
                if (matched) {
                    task._toolRecoveryCount = (task._toolRecoveryCount || 0) + 1;
                    turn.recoveredCount += 1;
                    turn.resolved.set(callId, 'recovery-unknown');
                }
            } else if (recovery === 'not-started') {
                task.toolNotStarted = (task.toolNotStarted || 0) + 1;
                turn.notStarted += 1;
                if (matched) {
                    task._toolRecoveryCount = (task._toolRecoveryCount || 0) + 1;
                    turn.recoveredCount += 1;
                    turn.resolved.set(callId, 'recovery-not-started');
                }
            } else if (matched) {
                task.toolPaired = (task.toolPaired || 0) + 1;
                turn.paired += 1;
                if (isError) {
                    turn.errors += 1;
                    turn.resolved.set(callId, 'error');
                } else {
                    turn.successPairedIds.add(callId);
                    turn.resolved.set(callId, 'paired');
                }
            } else {
                // A result for a different callId must not be paired with an
                // unrelated pending call; the pending call stays unresolved.
                turn.mismatchedResults += 1;
            }
            return;
        }
        // No callId: never fake a tool pairing. Record the result separately so
        // trusted file receipts and unknown operations remain distinguishable.
        if (messageId !== '') {
            if (!(task._seenNoCallIdResultIds instanceof Set)) task._seenNoCallIdResultIds = new Set();
            if (task._seenNoCallIdResultIds.has(messageId)) { turn.duplicateResults += 1; return; }
            task._seenNoCallIdResultIds.add(messageId);
        }
        task.toolResults = (task.toolResults || 0) + 1;
        if (isError) task.toolErrors = (task.toolErrors || 0) + 1;
        task.toolNoCallIdResults = (Number(task.toolNoCallIdResults) || 0) + 1;
        turn.noCallIdResults += 1;
        if (recovery === 'unknown') {
            task.toolOutcomeUnknown = true;
            turn.outcomeUnknown = true;
        } else if (recovery === 'not-started') {
            task.toolNotStarted = (task.toolNotStarted || 0) + 1;
            turn.notStarted += 1;
        }
    }
    _pendingToolCalls(task) {
        if (!(task._pendingToolCalls instanceof Map)) task._pendingToolCalls = new Map();
        return task._pendingToolCalls;
    }
    _settleToolPairing(task) {
        const pending = task._pendingToolCalls;
        if (pending instanceof Map && pending.size > 0) {
            task.toolUnpaired = (Number(task.toolUnpaired) || 0) + pending.size;
            pending.clear();
        }
        const calls = Number(task.toolCalls) || 0;
        const paired = Number(task.toolPaired) || 0;
        const recovered = Number(task._toolRecoveryCount) || 0;
        const unresolved = Math.max(0, calls - paired - recovered);
        if (unresolved > 0 && (Number(task.toolUnpaired) || 0) < unresolved) task.toolUnpaired = unresolved;
    }
    _completionDecision(task) {
        this._settleToolPairing(task);
        const turn = turnEvidenceOf(task);
        const evidenceKind = evidenceKindOf(task);
        task.evidenceKind = evidenceKind;
        const receipts = Array.isArray(task.effectReceipts) ? task.effectReceipts : [];
        // Only the latest turn's paired calls count. Earlier turns stay in the
        // cumulative counters/receipts as historical operation facts.
        const unresolvedCallIds = [];
        if (turn) {
            const seen = new Set();
            for (const call of turn.calls) {
                if (!turn.resolved.has(call.callId) && !seen.has(call.callId)) {
                    seen.add(call.callId);
                    unresolvedCallIds.push(call.callId);
                }
            }
        }
        const unresolved = turn
            ? Math.max(0, turn.callCount - turn.paired - turn.recoveredCount)
            : (Number(task.toolUnpaired) || 0);
        const receiptCovers = callId => receipts.some(receipt => receipt.callId === callId);
        const latestText = turn ? String(turn.text || '').trim() : String(task._lastText || '').trim();
        if (task.toolOutcomeUnknown === true) {
            return { status: 'failed', outcome: 'unknown', error: '存在工具调用结果未知（DSH TOOL_OUTCOME_UNKNOWN），实际执行结果未知，不能判定为成功。' };
        }
        if (unresolved > 0) {
            // Missing callId is never fabricated into a pairing. When every
            // unresolved call is covered by an independent trusted file
            // receipt, keep the real receipt visible under 待核实 instead of
            // declaring total failure or success.
            const missingCallIdCovered = turn && turn.noCallIdResults > 0 && unresolvedCallIds.length > 0 &&
                unresolvedCallIds.every(callId => receiptCovers(callId));
            if (missingCallIdCovered) {
                return {
                    status: 'completed', outcome: 'unverified', result: latestText || undefined,
                    verificationNote: '存在缺少 callId 的工具结果，未将其伪造为配对成功；另有 ' + unresolvedCallIds.length +
                        ' 项工具调用未获得配对结果（未知操作）。已登记的可信宿主文件观察回执单独列在下方。',
                };
            }
            return { status: 'failed', outcome: 'unknown', error: '存在 ' + (task.toolUnpaired || unresolved) + ' 项工具调用未获得配对结果，实际执行结果未知，不能判定为成功。' };
        }
        if (Number(task.toolErrors) > 0 || Number(task.toolNotStarted) > 0) {
            return { status: 'completed', outcome: 'partial', result: latestText || undefined };
        }
        if (evidenceKind === 'none') {
            return { status: 'failed', outcome: 'unknown', error: '回合已正常结束，但未观察到可见文本、配对工具结果或文件回执，无法确认实际成果，不能判定为成功。' };
        }
        if (evidenceKind === 'text-only') {
            if ((Number(task.toolCalls) || 0) > 0) {
                return {
                    status: 'completed', outcome: 'unverified', result: latestText || undefined,
                    verificationNote: '最新回合只有文本，没有新的工具执行结果或文件回执；此前回合的操作事实保留在任务记录中，但不能作为本次目标完成的依据。',
                };
            }
            return { status: 'completed', outcome: 'chat-complete', result: latestText };
        }
        // Latest turn observed tools/receipts. Match each paired call against
        // the trusted fs observations by callId; tool success alone is never
        // treated as proof that the user's goal was achieved.
        const pairedCalls = [];
        if (turn) {
            const seen = new Set();
            for (const call of turn.calls) {
                if (turn.successPairedIds.has(call.callId) && !seen.has(call.callId)) {
                    seen.add(call.callId);
                    pairedCalls.push(call);
                }
            }
        }
        const mutatingPaired = pairedCalls.filter(call => toolEffectClass(call.name) !== 'read-only');
        const allMutatingConfirmed = mutatingPaired.length > 0 && mutatingPaired.every(call => receiptCovers(call.callId));
        // Goal primitives (DSH goal/change objective) and the latest followup
        // instruction define the latest goal; fall back to the task prompt.
        const goalText = (turn && turn.goalObjective) || task._followupInstruction || task.goalObjective || task.prompt;
        const intent = goalIntentOf(goalText);
        if (pairedCalls.length === 0) {
            return {
                status: 'completed', outcome: 'unverified', result: latestText || undefined,
                verificationNote: '最新回合未观察到可确认成功的配对工具结果，也缺少能证明目标达成的可信回执。',
            };
        }
        if (intent === 'mutating') {
            // Mutation goals require the matching trusted file receipt; a
            // successful read or an unconfirmed write only yields 待核实.
            if (!allMutatingConfirmed) {
                return {
                    status: 'completed', outcome: 'unverified', result: latestText || undefined,
                    verificationNote: mutatingPaired.length === 0
                        ? '只读工具的成功结果不能证明文件修改/写入目标已完成，且未观察到可信的宿主文件观察回执。'
                        : '存在未获得可信宿主文件观察回执的修改类工具调用，无法确认目标文件实际已修改。',
                };
            }
            return { status: 'completed', outcome: 'task-complete', result: latestText || undefined };
        }
        if (intent === 'read-only') {
            // Legitimate read-only goals may complete through real paired
            // read results. A mutating tool inside such a goal still needs a
            // receipt before it can be treated as verified.
            if (mutatingPaired.length > 0 && !allMutatingConfirmed) {
                return {
                    status: 'completed', outcome: 'unverified', result: latestText || undefined,
                    verificationNote: '读取/检查目标伴随未获得可信宿主文件观察回执的修改类工具调用，实际结果待核实。',
                };
            }
            return { status: 'completed', outcome: 'task-complete', result: latestText || undefined };
        }
        // No explicit state-changing goal: paired successful tool results
        // remain the observed execution basis (receipts shown separately).
        return { status: 'completed', outcome: 'task-complete', result: latestText || undefined };
    }
    async _finalize(task, status, { result, error, outcome, turnEndReason } = {}) {
        if (this._terminal(task)) return;
        if (turnEndReason !== undefined) task.turnEndReason = turnEndReason;
        this._settleToolPairing(task);
        if (task.evidenceKind === undefined) task.evidenceKind = evidenceKindOf(task);
        if (status === 'completed') {
            const decision = this._completionDecision(task);
            if (decision.status === 'completed') {
                task.outcome = decision.outcome;
                if (typeof decision.verificationNote === 'string' && decision.verificationNote !== '') task.verificationNote = decision.verificationNote;
                if (result === undefined) result = decision.result;
            } else {
                status = 'failed';
                error = decision.error;
                task.outcome = decision.outcome;
            }
        } else if (TASK_OUTCOME_VALUES.has(outcome)) {
            task.outcome = outcome;
        } else if (!TASK_OUTCOME_VALUES.has(task.outcome)) {
            task.outcome = status === 'cancelled' ? 'cancelled' : status === 'failed' ? 'failed' : 'unknown';
        }
        task.status = status;
        if (['failed', 'cancelled'].includes(status)) task.effectStatus = interruptedEffect(task);
        if (['completed', 'failed', 'cancelled'].includes(status)) this._transitionContext(task, status);
        task.finishedAt = this.now();
        task.updatedAt = task.finishedAt;
        if (result !== undefined) task.result = truncate(result, Math.max(this.cfg.maxResultChars * 2, 8000));
        if (error !== undefined) task.error = truncate(error, 2000);
        if (this.shadowEnabled) await this._finalizeShadow(task, status, { error, outcome: task.outcome, turnEndReason });
        delete task.cancelRequested;
        delete task.timeoutRequested;
        this._clearRuntime(task);
        this.log('info', '后台任务 ' + task.id + ' ' + status + (task.outcome ? '/' + task.outcome : ''));
        await this._persistNow();
        await this._deliverNotification(task);
        this._pump();
    }
    _notificationText(task) {
        const duration = seconds((task.finishedAt ?? this.now()) - (task.startedAt ?? task.createdAt));
        if (task.legacyCompletion === true) {
            const effects = effectNotice(task);
            const toolWarn = completedToolError(task) ? '\n⚠️ ' + COMPLETED_TOOL_ERROR_LABEL + '：旧记录仍保留当时的工具报错。' : '';
            return '⚠️ 后台任务 [' + task.id + '] 旧记录，无完成依据（耗时 ' + duration + '）' + toolWarn + (effects ? '\n' + effects : '');
        }
        if (task.status === 'completed') {
            if (task.outcome === 'chat-complete') {
                return '💬 后台任务 [' + task.id + '] 纯对话回复（仅文本，未观察到工具执行/无实际执行证据，耗时 ' + duration + '）\n\n' + resultForDisplay(task, this.cfg.maxResultChars);
            }
            if (task.outcome === 'unverified') {
                const receipts = effectReceiptNotice(task);
                return '⚠️ 后台任务 [' + task.id + '] 结果待核实（耗时 ' + duration + '）\n\n' +
                    (task.verificationNote || '无法确认用户目标已完成，请核对实际结果。') + '\n' +
                    '以下模型输出不代表实际验收结果：\n' +
                    resultForDisplay(task, this.cfg.maxResultChars) +
                    (receipts ? '\n' + receipts : '');
            }
            if (completedToolError(task)) {
                return '⚠️ 后台任务 [' + task.id + '] ' + COMPLETED_TOOL_ERROR_LABEL + ' · 耗时 ' + duration + '\n\n' +
                    completedCaveat(task) + '\n' + modelOutputNotice(task) + '\n' +
                    resultForDisplay(task, this.cfg.maxResultChars);
            }
            if (task.outcome === 'partial') {
                return '⚠️ 后台任务 [' + task.id + '] 部分完成（实际结果待核对）· 耗时 ' + duration + '\n\n' +
                    '部分工具调用未启动或结果不完整，请先核对实际结果，不要仅凭任务文本认定成功。\n以下模型输出不代表实际验收结果：\n' +
                    resultForDisplay(task, this.cfg.maxResultChars);
            }
            const receipts = effectReceiptNotice(task);
            return '✅ 后台任务 [' + task.id + '] 已完成（耗时 ' + duration + '）\n\n' + resultForDisplay(task, this.cfg.maxResultChars) +
                (receipts ? '\n' + receipts : '');
        }
        const effects = effectNotice(task);
        const suffix = effects ? '\n' + effects : '';
        if (task.status === 'cancelled') return '🛑 后台任务 [' + task.id + '] 已取消。' + suffix;
        if (task.outcome === 'unknown') return '⚠️ 后台任务 [' + task.id + '] 执行结果未知（耗时 ' + duration + '）：' + truncate(task.error || '未能确认执行结果', 1200) + suffix;
        return '❌ 后台任务 [' + task.id + '] 执行失败（耗时 ' + duration + '）：' + truncate(task.error || '未知错误', 1200) + suffix;
    }
    async _deliverNotification(task) {
        if (task.notified === true || task.delivery === 'claimed') return false;
        const { chatId, ownerId } = task;
        const authorized = () => task.authorityLost !== true && task.chatId === chatId &&
            task.ownerId === ownerId && this.isAdminPrivate(chatId, ownerId) && this._accountAllows(task);
        const online = () => {
            try { return !this.stopping && (typeof this.canNotify !== 'function' || this.canNotify() === true); }
            catch { return false; }
        };
        const finish = async state => {
            setDelivery(task, state);
            task.updatedAt = this.now();
            await this._persistNow();
            return state === 'sent-confirmed';
        };
        if (!authorized()) return finish('suppressed-policy');
        if (!online()) return false;
        setDelivery(task, 'claimed');
        const persisted = await this._persistNow();
        if (!authorized()) return finish('suppressed-policy');
        if (persisted === false || !online()) return finish('rejected-definite');
        // OneBot can return an empty list even after accepting a send without
        // a message_id. A thrown error also cannot rule out partial delivery.
        let confirmed = false;
        try {
            const sendOptions = { armFollowup: false, canCommit: () => authorized() && online() };
            if (typeof this.getAccountId === 'function' && typeof task.accountId === 'string' && task.accountId !== '')
                sendOptions.expectedAccountId = task.accountId;
            const ids = await this.sendToChat(chatId, this._notificationText(task), sendOptions);
            confirmed = Array.isArray(ids) && ids.some(id => typeof id === 'string' && id.trim() !== '');
        } catch {
            this.log('warn', '后台任务 ' + task.id + ' 通知结果未知，不自动重发');
        }
        if (!this._accountAllows(task)) return finish('outcome-unknown');
        return finish(confirmed ? 'sent-confirmed' : 'outcome-unknown');
    }
    async _finishNotification(task) {
        await this._persistNow();
        await this._deliverNotification(task);
        this._pump();
    }
    async stop() {
        if (this.stopping) { await this.writeChain; return; }
        this.stopping = true;
        await this.startPromise;
        const live = [...this.active.entries()];
        for (const [id, { handle }] of live) {
            this._transitionContext(this.tasks.get(id), 'cancelling');
            try { handle.cancel?.({ kind: 'user' }); } catch {}
        }
        for (const task of this.tasks.values()) task._stopResolve?.();
        if (live.length > 0) {
            await Promise.race([
                Promise.allSettled(live.map(([id]) => this.tasks.get(id)?._done).filter(Boolean)),
                realDelay(2500),
            ]);
        }
        // Cancellation is cooperative; after the grace period, force-dispose every
        // handle that was already launched. _run() shares the same idempotent promise.
        const disposals = [];
        for (const [id, liveTask] of this.tasks) {
            const liveHandle = this.active.get(id)?.handle;
            if (!liveHandle) continue;
            try { liveHandle.cancel?.({ kind: 'user' }); } catch { /* best effort */ }
            if (typeof liveTask._dispose === 'function') disposals.push(liveTask._dispose());
        }
        if (disposals.length) await Promise.race([Promise.allSettled(disposals), realDelay(2000)]);
        for (const task of this.tasks.values()) {
            if (this._terminal(task)) continue;
            this._clearRuntime(task);
            this._settleToolPairing(task);
            if (task.evidenceKind === undefined) task.evidenceKind = evidenceKindOf(task);
            if (task.status === 'queued') {
                task.status = 'cancelled'; task.error = '插件停止前已取消等待'; task.effectStatus = 'not-started'; task.outcome = 'cancelled';
            } else {
                task.status = 'failed'; task.error = '宿主重载或停止时任务尚未完成，已中断。';
                const mayHaveRun = task._executionDispatched === true || (task.turnsStarted || 0) > 0 || (task.toolCalls || 0) > 0;
                task.outcome = mayHaveRun ? 'unknown' : 'failed';
            }
            task.effectStatus = interruptedEffect(task);
            task.finishedAt = this.now(); task.updatedAt = task.finishedAt;
            this._transitionContext(task, task.status);
            // Do not notify during unload: the next instance restores this terminal state and reports once.
            task.notified = task.notified === true;
            delete task.cancelRequested; delete task.timeoutRequested;
        }
        await this._persistNow();
        this.active.clear();
        this.bySession.clear();
    }
}
