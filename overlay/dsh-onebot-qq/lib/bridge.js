/**
 * The chat↔agent bridge: one Agent per QQ chat, inbound message pipeline
 * (policy → parse → media → STT → quote/forward expansion → followup),
 * outbound delivery driven by session events (assistant/message, turn/end),
 * typing indicator, per-chat send ordering, and chat→session mapping
 * persistence for restart resume. Ported from the Hermes OneBotAdapter
 * gateway-interaction half onto the dsh headless-runner agent pattern.
 * @module dsh-onebot/bridge
 */
import { markOwnerTransportEvent, markDirectOwnerInput, takeDirectOwnerDispatch, createQQAgreementTurnTracker, createQQIngressFence, isDirectSourceCurrent } from './qq-agreement-owner-turn.js';
import { registerOwnerAgreementTool } from './tools.js';
import { registerTaskFollowupTool } from './tools.js';
import { createUserMessage } from '@deepseek-ai/dsh-llm';
import { installModelSelection } from '@deepseek-ai/dsh-agent';
import { SessionId as makeSessionId } from '@deepseek-ai/dsh-session';
import { randomBytes } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { buildChatId, classifyUserRole, splitChatId } from './chat.js';
import { buildPlatformPrompt } from './prompt.js';
import { PromptLoader } from './prompt-setup.js';
import { ChatTails, buildGreetingPrompt } from './chat-tails.js';
// T7 (PR port 入站连发合并)：排队+合并独立模块（开关关闭时不实例化）。
import { InboundScheduler } from './inbound-queue.js';
import { isSilenceText } from './interim.js';
import { registerTools } from './tools.js';
import { tryHandleCommand as routeCommand, STEER_ACCEPTED_NOTICE } from './commands.js';
import { resolveNoticeText } from './notices.js';
import { relayHostCards as relayCards } from './card-relay.js';
import { ASK_USER_TIMEOUT_SECONDS, registerAskUserTool } from './ask-tool.js';
import { holdForegroundWait } from './ask-foreground.js';
import { parseQuestionAnswer } from './question-answer.js';
import { OutboundPipeline } from './outbound.js';
// 群聊旁观 (#58)：未通过 @ 门控的群消息进旁听缓冲，规则触发回顾回合。
import { BystanderTracker, BYSTANDER_DEFAULTS, resolveInterestTopics } from './bystander.js';
// 群聊接话活跃期（本机补丁）：发言后短窗口内未 @ 的消息交给模型判断是否接话。
import { GroupFollowupWindow, GROUP_FOLLOWUP_DEFAULT_SECONDS } from './group-followup.js';
// 群聊话题回溯 + 表情包 + Life 图片识别（本机补丁 2026-12-28）。
import { GroupTopicBuffer, formatTopicBlock, GROUP_TOPIC_DEFAULTS } from './group-topic.js';
import { GroupStickerCatalog, parseStickerMarkers, buildStickerHint, GROUP_STICKER_DEFAULTS } from './group-sticker.js';
import { describeLocalImageViaLife } from './group-vision.js';
import { ChatRegistry, SessionWriteHandleOwnedError } from './registry.js';
import { InboundPipeline, normalizeOneBot11 } from './inbound.js';
import { InterimTracker } from './interim.js';
import { DeferredDelivery } from './deferred.js';
import { DEFAULT_DEFERRED_TIMEOUT_MS } from './deferred.js';
import { describeError, errorStack } from './errors.js';
import { currentTrace, newTraceId, runWithTrace, TRACE_REASONS } from './trace.js';
import { runInjectRound, currentInjectRound, isWriteAction, INTERCEPTED_MESSAGE_ID } from './inject.js';
import { healthReport, exportDiagnostics } from './health.js';
import { FailureRefRegistry, failureRefSuffix } from './ref.js';
import { readQQChannel } from '../../../../../shared/qq-bridge-channel.mjs';
import { resolveSessionAuthority, resolveToolTier, resolveMediaRootCandidates, enqueueTurnIdentity, activateTurnIdentity, isConfiguredLifeOwnerChat, resolveLifeOwnerId, createQqToolExecutionGuard, normalizeQqUserId } from './xiaoman-qq-authority.js';
import { createRuntimeContextV1, validateRuntimeContextV1, transitionRuntimeContextV1 } from '../../../../../shared/runtime-context.mjs';
import { applyExplicitCorrectionCancel } from './correction-cancel.js';
import { GroupAvailability } from './group-availability.js';
import { GroupSendRecovery } from './group-send-recovery.js';
import { AsyncTaskRunner } from './async-task-runner.js';
import { attachTaskToWorkspace, detachTaskFromWorkspace } from './task-workspace.js';
import { buildTaskExecutionPrompt, createTaskRuntimeGuard, hasTaskSkillTool, hasTaskSkillAuthoringTool, resolveTaskAgentPreset } from './task-profile.js';
import { StreamFirstReply } from './stream-first-reply.js';
import { ForegroundUsageMeter } from './foreground-usage.js';
/** T2 (P1): the queue notice sent to a chat when a message arrives while its
 * task is running under the default 'queue' policy — at most ONE per running
 * turn (the flag resets at turn/end) so a burst of queued messages never
 * spams the chat. Exported for the deterministic text wait in tests. */
export const QUEUE_NOTICE_TEXT = '⏳ 当前任务运行中，新消息已排队，将在当前任务结束后依次处理。';
/** T2-B2: how long a relayed ask_user_question batch stays interceptable —
 * after this the bridge stops treating plain replies as answers (the host's
 * continued-state question may still be answered from the Web card). */
export const QUESTION_TTL_MS = 15 * 60 * 1000;
/** T2-B3: the auto-receipt sent when a QQ reply settles an ask_user_question batch. */
export const ANSWER_ACCEPTED_NOTICE = '✔ 已提交回答';
/**
 * Bridge between OneBot events and dsh agents. Create via the constructor and
 * call start() from the plugin's effect; call stop() on disposal.
 */
/** #62: rate limit and user-visible message when a session write handle is
 * held by another instance (e.g. after hot reload). */
const WRITE_HANDLE_NOTICE_COOLDOWN_MS = 5 * 60 * 1000;
const WRITE_HANDLE_OWNED_NOTICE = '当前会话正被另一个实例占用，为避免丢失上下文未新建会话，请重启 DSH 宿主后再试。';
export class ChatBridge {
    deps;
    /** Outbound pipeline (D1-PR2): the same-name bridge methods below delegate here. */
    outbound;
    /** The chat↔session registry (D1-PR3): chats/bySession dual index, the
     * persistence pair, per-chat settings and the create/resume assembly. */
    registry;
    /** Inbound pipeline (D1-PR4): normalizeOneBot11 + the policy→media→quote→
     * dispatch path; the same-name bridge methods below delegate here. */
    inbound;
    /** Interim domain (D1-PR5): the assistant/message interim routing, the
     * per-message recall timers and the turn/end settlement. */
    interim;
    /** T3 (P2): the deferred-delivery tracker (超时补发) — timeout timers, the
     * JSONL registry, bounded send retries and restart recovery. */
    deferred;
    /** T4 (PR port 提示词文件/记忆文件)：dm/group 提示词文件与记忆文件的
     * 读取与组装（mtime 失效缓存；记忆只喂私聊）。 */
    prompts;
    /** T4 (PR port 上下文尾巴)：/new 前的上一会话尾巴（防抖落盘 mediaDir/
     * chat-tails.json；默认关）。 */
    tails;
    /** T7 (PR port 入站连发合并)：入站排队+合并调度器；开关关闭（默认）时为
     * undefined，handleInbound 保持既有路径（上游逐字节等价）。 */
    inboundQueue;
    /** T4 (P3): the bounded registry of recent fault references — every minted
     * QQ-CONN-/MF- number is recorded here for the /healthcheck report and the
     * diagnostics archive file name. */
    failureRefs = new FailureRefRegistry();
    /** Live registry indexes — the inbound/outbound/interim/turn links keep
     * reading them through these same-name views. */
    get chats() { return this.registry.chats; }
    get bySession() { return this.registry.bySession; }
    sessionEventOff;
    sessionFlushOff;
    /** W1: chat-level traceId association table — session events arrive on a
     * different async chain than the inbound pipeline, so dispatchFollowup
     * records the initiating traceId per chat here and onSessionEvent reads it
     * back (agent 回复事件归属发起 traceId). Last dispatch wins; entries are
     * dropped when the chat is removed. Not cleared at turn/end: the interim
     * settle loop sends the final reply AFTER turn/end, and clearing there
     * would orphan exactly that reply's outbound events. One entry per chat
     * id (bounded by the chat population), so growth is not a concern. */
    traceByChat = new Map();
    /** T3-board /silent: per-chat silence window (epoch-ms until; no entry =
     * not silenced). The Map is the hot-path READ cache (the QQ message probe
     * stays IO-free); the durable copy is ChatSettings.silentUntil (registry),
     * which rides chat-sessions.json — a restart re-arms a running window and
     * /new keeps it. Writes go through setSilentUntilImpl (memory + settings +
     * debounced save); a bare /silent clears both copies explicitly. */
    silentUntil = new Map();
    /** 群聊旁观 (#58)：每群旁听环形缓冲 + 冷却/每日上限记账。惰性判定，
     * 零定时器；缓冲不持久化（易失的「最近发生了什么」，重启后重新积累）。 */
    bystander = new BystanderTracker();
    /** 群聊接话活跃期（本机补丁）：每群一个过期时刻，惰性过期、零定时器；
     * 不持久化，重启后由下一次被叫到/发言重新进入。 */
    groupFollowup = new GroupFollowupWindow();
    /** 群聊话题时间线（本机补丁）：每群近期所有消息（含未 @ 的）与机器人发言，内存环形缓冲。 */
    groupTopics = new GroupTopicBuffer();
    /** 群聊表情包库加载器（按配置路径惰性创建，catalog mtime 变化自动重读）。 */
    stickerCatalog = null;
    stickerCatalogFile = '';
    /** 每群最近一次调用 Life 视觉识别的时间戳（每分钟限流用）。 */
    visionCallTimes = new Map();
    /** 当前群主动插话的档位（high=非常感兴趣/与自身相关，normal=一般感兴趣）。
     * 由旁观回合写入、普通 @/回复 回合清除，供 outbound 侧按实际发送条数计费。 */
    proactiveTiers = new Map();
    /** W1/T5: chatId → the traceId of the chat's unsettled INJECTED round
     * (independent of the trace sink, so the dry-run guard covers the async
     * agent reply even with tracing off). Cleared by a real dispatch to the
     * chat or when the chat is removed. */
    injectRoundByChat = new Map();
    /** T2 (P1): chats that already got the QUEUE_NOTICE_TEXT for their current
     * running turn (one notice per turn; cleared at turn/end and on chat
     * removal — bounded by the chat population). */
    queueNoticeChats = new Set();
    /** #62: per-chat last-sent timestamp for WRITE_HANDLE_OWNED_NOTICE. */
    writeHandleNoticeAt = new Map();
    /** T2-B2: the chat's outstanding ask_user_question batch, keyed by chat id
     * (memory only — a restart loses it and the model re-asks). Populated from
     * the card relay's onQuestionCall, consumed by interceptQuestionAnswer,
     * cleared on settle (user-question-reply event), chat removal and the TTL. */
    activeQuestion = new Map();
    /** T3-board: live foreground answerers keyed by callId — the
     * 'user-questions/request' waterfall listener waits on these for the QQ
     * answer (instant settle: the ask tool returns instead of timing out to
     * pending). Populated by onForegroundQuestionRequest, delivered by
     * interceptQuestionAnswer, cleared on settle, chat removal, bridge stop,
     * and each listener's own deadline/host-signal race. */
    foregroundWaits = new Map();
    /** Plugin version + git commit, read once for /ver. */
    pluginVersion;
    pluginCommit;
    stopping = false;
    _qqIngressFence = createQQIngressFence();
    /** T04: per-Agent owner-agreement tool registrations, always reconciled
     * against the current Life channel and its current schema. */
    _ownerAgreementTools;
    foregroundUsage = new ForegroundUsageMeter({read: ({agent,session}) => {
        const projections = agent.ctx?.sessionProjections ?? this.deps.ctx?.sessionProjections ??
            agent.ctx?.get?.('sessionProjections') ?? this.deps.ctx?.get?.('sessionProjections');
        return projections?.getProjections?.(session)?.values?.tokenUsage;
    }});
    /** 本机补丁：群禁言/离群退避（内存态）；首泡票据；后台任务；群文本回查。 */
    groupAvailability;
    streamReply;
    asyncTasks;
    recovery;
    streamEventOff;
    constructor(deps) {
        this.deps = deps;
        // T4 (PR port 提示词文件/上下文尾巴)：两个新域对象（都不碰网络行为）。
        this.prompts = new PromptLoader({ log: (level, message) => deps.log(level, message) });
        this.tails = new ChatTails({ mediaDir: deps.config.mediaDir, log: (level, message) => deps.log(level, message) });
        // T7 (PR port 入站连发合并)：开关开启才构造调度器（deliver 复用既有
        // handleInboundOnce；injectDeliver 与既有 handleInbound 的注入分支同一
        // 形态——注入回合 ALS 包裹后直通本会话串行链，不排队不合并）。
        this.inboundQueue = deps.config.inboxQueueEnabled === true
            ? new InboundScheduler({
                log: (level, message) => deps.log(level, message),
                deliver: event => this.handleInboundOnce(event, false),
                injectDeliver: event => runInjectRound({ traceId: newTraceId(), intercepted: 0 }, () => this.handleInboundOnce(event, true)),
                ...(deps.config.inboxQueueDelayMs !== undefined ? { mergeWindowMs: deps.config.inboxQueueDelayMs } : {}),
                ...(deps.config.inboxQueueMaxWaitMs !== undefined ? { mergeMaxWaitMs: deps.config.inboxQueueMaxWaitMs } : {}),
            })
            : undefined;
        this.registry = new ChatRegistry({
            agents: deps.agents,
            sessions: deps.sessions,
            sessionPersistence: deps.sessionPersistence,
            workspaceRegistry: deps.workspaceRegistry,
            agentPresets: deps.agentPresets,
            defaultModel: deps.defaultModel,
            dshHome: deps.dshHome,
            config: deps.config,
            log: (level, message) => deps.log(level, message),
            isStopping: () => this.stopping,
            onChatRemoved: chat => {
                this.foregroundUsage?.forget(chat.chatId);
                if (chat.chatId.startsWith('private:')) this._qqIngressFence?.forget(chat.chatId.slice(8));
                this._disposeOwnerAgreementTool(chat.agent?.ctx);
                this.stopTyping(chat);
                // W1/T5: forget the chat's injected round (and its trace mapping).
                this.deps.config.inject?.clearChat(chat.chatId);
                this.traceByChat.delete(chat.chatId);
                this._lifePendingTurns?.delete(chat.chatId);
                this._lifeActiveTurns?.delete(chat.chatId);
                this.injectRoundByChat.delete(chat.chatId);
                this.queueNoticeChats.delete(chat.chatId);
                this.activeQuestion.delete(chat.chatId);
                this.proactiveTiers.delete(chat.chatId);
                this.groupFollowup.clear(chat.chatId);
                this.groupTopics.clear(chat.chatId);
                this.visionCallTimes.delete(chat.chatId);
                this.streamReply?.cancelChat(chat.chatId, 'chat-removed');
                // T3-board: a removed chat cannot answer anymore — give up its
                // foreground waits (listeners release their claims and fall through
                // to the pending path).
                this.abandonForegroundWaits(chat.chatId);
            },
            installChannelScope: (agentCtx, chatId) => this.installChannelScope(agentCtx, chatId),
        });
        const cfg = deps.config;
        this.groupAvailability = new GroupAvailability({
            defaultBanMs: cfg.groupBackoffDefaultMs,
            sendErrorBackoffMs: cfg.groupSendErrorBackoffMs,
            maxBackoffMs: cfg.groupBackoffMaxMs,
        });
        // 群文本歧义回查：只读历史，绝不重发 send_msg；账号/群隔离的已确认 ID 有界保存。
        this.recovery = new GroupSendRecovery({
            call: (action, params, chatId) => this.guardedConnectionCall(action, params, chatId),
            selfId: () => this.deps.connection.selfId,
            settings: {
                enabled: cfg.groupSendRecoveryEnabled !== false,
                delaysMs: cfg.groupSendRecoveryDelaysMs,
                historyCount: cfg.groupSendRecoveryHistoryCount,
                probeTimeoutMs: cfg.groupSendRecoveryProbeTimeoutMs,
            },
            log: (level, message) => this.deps.log(level, message),
        });
        this.outbound = new OutboundPipeline({
            getChat: chatId => this.chats.get(chatId),
            connected: () => this.deps.connection.connected,
            selfId: () => this.deps.connection.selfId,
            call: (action, params, chatId) => this.guardedConnectionCall(action, params, chatId),
            recovery: this.recovery,
            groupMaySend: chatId => this.groupAvailability.maySend(chatId, Date.now()),
            onGroupSendFailure: (chatId, error) => this.handleGroupSendFailure(chatId, error),
            isStopping: () => this.stopping,
            log: (level, message) => this.deps.log(level, message),
            config: deps.config,
            // W1: outbound decision events ride the chat's initiating traceId; a
            // write with no mapped trace (proactive tool sends) starts a fresh one.
            trace: (chatId, event) => {
                const sink = deps.config.trace;
                if (sink === undefined || !sink.enabled)
                    return;
                const mapped = this.traceByChat.get(chatId);
                sink.emit({ traceId: mapped ?? newTraceId(sink.now()), chatId, ...event });
            },
            // 本机补丁：消息真正发出后给群聊接话活跃期续期，并把机器人发言记进群话题时间线。
            onMessageSent: (chatId, meta) => {
                this.noteBotMessageSent(chatId);
                this.rememberBotGroupMessage(chatId, meta);
            },
            // 本机补丁：群聊表情包标记（[[表情:ID]]）由桥校验图库并供图。
            takeStickerMarkers: (chatId, text) => this.takeGroupStickerMarkers(chatId, text),
            stickerFile: (chatId, id) => this.stickerFileFor(chatId, id),
        });
        // 流式首泡只对已绑定来源消息的主持人私聊回合启用；无可见文本增量时不伪造回执。
        this.streamReply = new StreamFirstReply({
            sendToChat: (chatId, text, options) => this.sendToChat(chatId, text, options),
            log: (level, message) => this.deps.log(level, message),
            isOwnerPrivate: chatId => this._isOwnerLifePrivateChat(chatId),
            isCurrent: ticket => {
                if (this.stopping) return false;
                const chat = this.chats.get(ticket.chatId);
                return chat !== undefined && chat.sessionId === ticket.sessionId && chat.agent?.session?.id === ticket.sessionId;
            },
            trace: (chatId, event) => {
                if (cfg.trace === undefined || !cfg.trace.enabled) return;
                const mapped = this.traceByChat.get(chatId);
                cfg.trace.emit({ traceId: mapped ?? newTraceId(cfg.trace.now()), chatId, ...event });
            },
            settings: { enabled: cfg.streamFirstReplyEnabled === true, maxFirstBubbleChars: cfg.streamFirstReplyMaxChars },
        });
        // 显式 /task 通道：独立后台 agent，不碰撞主聊天回合；结果主动回到原会话。
        this.asyncTasks = this.createAsyncTaskRunner();
        this.inbound = new InboundPipeline({
            call: (action, params) => this.guardedConnectionCall(action, params),
            selfId: () => this.deps.connection.selfId,
            policy: deps.policy,
            getChat: chatId => this.chats.get(chatId),
            getSettings: chatId => this.registry.getSettings(chatId),
            sweepIdleChats: () => this.registry.sweepIdleChats(),
            media: deps.media,
            transcriber: deps.transcriber,
            tryHandleCommand: (chatId, text, userId, nickname) => this.tryHandleCommand(chatId, text, userId, nickname),
            // T3-board /silent: silence-window probe (reads the in-memory cache
            // backfilled from the persisted ChatSettings at startup; expired
            // entries are pruned from the cache lazily on read — the durable copy
            // expires naturally and is dropped at persist time).
            isSilenced: chatId => {
                const until = this.silentUntil.get(chatId);
                if (until === undefined)
                    return false;
                if (until <= Date.now()) {
                    this.silentUntil.delete(chatId);
                    return false;
                }
                return true;
            },
            buildBody: (text, media, chatId) => this.buildBody(text, media, chatId),
            expandQuote: (messageId, verifiedData) => this.expandQuote(messageId, verifiedData),
            isGroupQuoteInWindow: (chatId, messageId) => this.isGroupQuoteInWindow(chatId, messageId),
            dispatchFollowup: (chatId, text, role, nickname, options) => this.dispatchFollowup(chatId, text, role, nickname, options),
            // 群聊旁观 (#58)：mention 门 drop 点喂缓冲；seam 可选（旧测试桩缺席 = 零行为）。
            feedBystander: (chatId, entry) => this.feedBystander(chatId, entry),
            // 群聊接话活跃期（本机补丁）：读剩余秒数 + 被直接叫到时预置窗口。
            groupFollowupRemaining: chatId => this.groupFollowupRemaining(chatId),
            armGroupFollowup: chatId => this.armGroupFollowup(chatId),
            // 群聊话题回溯 / 表情包提示 / Life 图片识别（本机补丁 2026-12-28）。
            rememberGroupMessage: (chatId, entry) => this.rememberGroupMessage(chatId, entry),
            getGroupTopicContext: (chatId, options) => this.getGroupTopicContext(chatId, options),
            describeInboundImages: (chatId, images) => this.describeInboundImages(chatId, images),
            buildGroupStickerHint: () => this.buildGroupStickerHint(),
            interceptBusyTurn: (chatId, text, role, nickname, plain, message) => this.interceptBusyTurn(chatId, text, role, nickname, plain, message),
            interceptQuestionAnswer: (chatId, text) => this.interceptQuestionAnswer(chatId, text),
            sendToChat: (chatId, text, options) => this.sendToChat(chatId, text, options),
            log: (level, message) => this.deps.log(level, message),
            config: deps.config,
        });
        this.interim = new InterimTracker({
            sendToChat: (chatId, text, options) => this.sendToChat(chatId, text, options),
            sendMsg: (chatId, segments, options) => this.sendMsg(chatId, segments, options),
            call: (action, params) => this.guardedConnectionCall(action, params),
            chainTail: chatId => this.outbound.chainTail(chatId),
            relayHostCards: (chatId, content) => this.relayHostCards(chatId, content),
            effectiveInterim: chatId => this.effectiveInterim(chatId),
            // 主动插话的终稿发出后解除档位，避免下一条普通回复误用未结算的旁观档位。
            onFinalSent: chatId => this.proactiveTiers.delete(chatId),
            log: (level, message) => this.deps.log(level, message),
            config: deps.config,
        });
        this.deferred = new DeferredDelivery({
            sendToChat: (chatId, text, options) => this.sendToChat(chatId, text, options),
            isTurnRunning: chatId => this.chats.get(chatId)?.agent.status === 'running',
            takePendingText: chatId => {
                const chat = this.chats.get(chatId);
                if (chat === undefined || chat.loopPending === null)
                    return null;
                const text = chat.loopPending;
                chat.loopPending = null;
                return text;
            },
            traceIdFor: chatId => this.traceByChat.get(chatId),
            log: (level, message) => this.deps.log(level, message),
            trace: (chatId, event) => {
                const sink = deps.config.trace;
                if (sink === undefined || !sink.enabled)
                    return;
                const mapped = this.traceByChat.get(chatId);
                sink.emit({ traceId: mapped ?? newTraceId(sink.now()), chatId, ...event });
            },
            mediaDir: deps.config.mediaDir,
            timeoutMs: deps.config.deferredTimeoutMs ?? DEFAULT_DEFERRED_TIMEOUT_MS,
            // T1 (#27): notices ride through so the timeout notice can be
            // switched/customized (notices.deferredTimeout).
            notices: deps.config.notices,
            isStopping: () => this.stopping,
        });
    }
    /** Build the explicit `/task` runner with the bridge's live policy and transport scope. */
    createAsyncTaskRunner() {
        const cfg = this.deps.config;
        return new AsyncTaskRunner({
            sendToChat: (chatId, text, options) => this.sendToChat(chatId, text, options),
            log: (level, message) => this.deps.log(level, message),
            stateFile: this.deps.config.mediaDir ? join(this.deps.config.mediaDir, 'onebot-async-tasks.json') : '',
            settings: {
                enabled: cfg.asyncTasksEnabled === true,
                maxConcurrent: cfg.asyncTasksMaxConcurrent,
                maxQueued: cfg.asyncTasksMaxQueued,
                timeoutMs: cfg.asyncTasksTimeoutMs,
                maxPromptChars: cfg.asyncTasksMaxPromptChars,
                maxResultChars: cfg.asyncTasksMaxResultChars,
            },
            getAdminUsers: () => this.deps.policy?.adminUsers ?? [],
            launchAgent: task => this.launchTaskAgent(task),
            canNotify: () => this.deps.connection.connected === true,
            getAccountId: () => String(this.deps.connection?.selfId ?? this.deps.config?.botQQ ?? '').trim(),
            transitionRuntimeContext: transitionRuntimeContextV1,
            validateEventContext: (context, task, sessionId) => {
                const connection = this.deps.connection;
                if (!connection?.connected || !connection.socket || !Number.isSafeInteger(connection.accountGeneration)) return false;
                const accountId = String(connection.selfId ?? '');
                if (!accountId) return false;
                return validateRuntimeContextV1(context, {
                    channel: 'qq', actorId: task.ownerId, conversationId: task.chatId,
                    sessionId, sessionGeneration: 1, taskId: task.id, lifecycle: 'running',
                    accountId, accountGeneration: connection.accountGeneration,
                }).ok;
            },
        });
    }
    /** Start listening: wire connection handlers and the session event feed. */
    start() {
        const { connection, ctx: sessionEvents } = this.deps;
        // T4 (PR port 上下文尾巴)：预热落盘缓存——不预热的话第一条 push 因缓存
        // 未加载被静默丢掉，首个 /new 必空尾（贡献者版本的移植缺陷，评审修正）。
        if (this.deps.config.chatTailsEnabled === true)
            this.tails.preload();
        connection.selfId = this.deps.config.botQQ;
        this.sessionEventOff = sessionEvents.on('session/event', (session, event) => {
            this.onSessionEvent(session, event);
        });
        this.sessionFlushOff = sessionEvents.on('session/flush', (session) => {
            void this.onSessionFlush(session);
        });
        // 宿主提供的瞬态模型可见文本增量（不是持久会话事件）。处理器内部完全兜底，
        // 订阅不存在也不影响原有 assistant/message 最终回复路径。
        if (typeof sessionEvents.on === 'function')
            this.streamEventOff = sessionEvents.on('agent/assistant-stream', (payload) => this.streamReply?.onAssistantStream(payload));
        connection.onStatus = (connected) => {
            this.deps.log(connected ? 'info' : 'warn', 'OneBot ' + (connected ? 'connected' : 'disconnected'));
            if (connected) {
                this.outbound.drainPendingSends();
                this.asyncTasks?.notifyPending();
            }
        };
        this.registry.mappingLoaded = this.ready().then(async () => {
            await this.registry.loadRetired();
            await this.registry.loadSwitchable();
            await this.registry.loadMapping();
            // T3-board /silent: replay the persisted still-open silence windows
            // into the in-memory read cache so a restart does not lift a running
            // mute (expired windows were already dropped by loadMapping).
            for (const { chatId, until } of this.registry.silenceWindows())
                this.silentUntil.set(chatId, until);
            // T3 (P2): restore deferred-delivery tracking（未完结条目在该会话的
            // 下一次 turn/end 兑现；损坏行降级跳过）。
            await this.deferred.loadPersisted();
            await this.asyncTasks?.start();
            if (this.deps.connection.connected === true)
                this.asyncTasks?.notifyPending();
        }).then(() => {
            if (this.stopping)
                return;
            this.deps.log('info', 'bridge ready (' + this.registry.chats.size + ' resumed chat(s))');
        });
    }
    /**
     * 为一个显式 /task 创建独立 agent/session。只挂配置的 unrestricted 预设与模型选择，
     * 不安装 QQ 频道工具、不占用 chat↔session 映射，因此主对话照常收发。
     */
    cancelOwnedJobs(agent, reason = 'task cancelled') {
        const ownerId = String(agent?.id ?? '');
        if (!ownerId) return 0;
        try {
            const jobs = this.deps.ctx?.get?.('jobs') ?? agent?.ctx?.get?.('jobs');
            if (!jobs || typeof jobs.list !== 'function' || typeof jobs.kill !== 'function') return 0;
            const owned = jobs.list(agent.id).filter(job =>
                job?.owner !== undefined && String(job.owner) === ownerId && job.status === 'running');
            let requested = 0;
            for (const job of owned) {
                try {
                    jobs.kill(job.id, agent.id, reason);
                    requested++;
                } catch (error) {
                    this.deps.log?.('warn', '后台任务取消所属 Job 失败: ' + describeError(error));
                }
            }
            return requested;
        } catch (error) {
            this.deps.log?.('warn', '后台任务读取所属 Job 失败: ' + describeError(error));
            return 0;
        }
    }
    async launchTaskAgent(task) {
        const cfg = this.deps.config;
        const ownerId = String(task?.ownerId ?? '').trim();
        const chatId = String(task?.chatId ?? '');
        if (!/^\d+$/.test(ownerId) || chatId !== 'private:' + ownerId)
            throw new Error('后台任务来源身份不匹配，拒绝创建执行会话。');
        const expectedBotId = String(this.deps.connection?.selfId ?? cfg.botQQ ?? '');
        // Bind this task to the authenticated WebSocket instance, not only self_id.
        // Reverse-mode socket replacement can keep the same bot ID and connected flag.
        const expectedConnection = this.deps.connection?.socket;
        const expectedAccountGeneration = this.deps.connection?.accountGeneration;
        const origin = Object.freeze({
            id: task.id, ownerId, chatId, timeoutAt: task.timeoutAt,
        });
        const presets = this.deps.agentPresets;
        const presetId = await resolveTaskAgentPreset(presets, {
            taskPreset: cfg.asyncTaskAgentPreset,
            chatPreset: cfg.agentPreset,
        });
        const sessionId = makeSessionId('onebot-task-' + Date.now().toString(36) + '-' + randomBytes(6).toString('hex'));
        const runtimeContext = createRuntimeContextV1({
            actor: { id: origin.ownerId, source: 'qq-private' },
            channel: 'qq',
            conversation: { id: origin.chatId, kind: 'private' },
            account: { id: expectedBotId, generation: expectedAccountGeneration },
            session: { id: String(sessionId), generation: 1 },
            turn: null,
            task: { id: origin.id, createdAt: Number.isSafeInteger(task.createdAt) ? task.createdAt : Date.now(), deadlineAt: Number(task.timeoutAt) },
            lifecycle: 'running',
        });
        task.runtimeContext = runtimeContext;
        const cwd = this.registry.effectiveCwd(origin.chatId);
        let guard;
        const meta = { cwd };
        if (presetId !== undefined) meta.agentPreset = presetId;
        const setup = async (agentCtx, agent) => {
            if (presets !== undefined && presetId !== undefined)
                await presets.mount(agentCtx, presetId);
            if (typeof agentCtx?.tools?.guard !== 'function')
                throw new Error('当前 DSH Agent 未提供作用域工具授权门禁，拒绝启动后台任务');
            const boundSessionId = String(agent?.session?.id ?? '');
            if (boundSessionId !== String(sessionId))
                throw new Error('后台任务 Agent Session 身份不匹配，拒绝启动');
            guard = createTaskRuntimeGuard({
                task,
                origin,
                sessionId: boundSessionId,
                expectedBotId,
                expectedConnection,
                runtimeContext,
                validateRuntimeContext: validateRuntimeContextV1,
                expectedAccountGeneration,
                getCurrentAccountGeneration: () => this.deps.connection?.accountGeneration,
                getAdminUsers: () => this.deps.policy?.adminUsers ?? [],
                getCurrentBotId: () => this.deps.connection?.selfId ?? this.deps.config?.botQQ ?? '',
                getCurrentConnection: () => this.deps.connection?.socket,
                isStopping: () => this.stopping,
            });
            agentCtx.tools.guard(guard);
            installModelSelection(agentCtx);
            // A task prompt cannot make Skills available by instruction alone:
            // verify the exact Agent-scoped model tool after preset composition.
            const skillAvailable = hasTaskSkillTool(agentCtx);
            const skillAuthoringAvailable = hasTaskSkillAuthoringTool(agentCtx);
            const presetLabel = presetId ? ' (preset ' + presetId + ')' : '';
            this.deps.log(skillAvailable ? 'debug' : 'warn',
                (skillAvailable ? '后台任务 Agent 已暴露 DSH Skill 加载工具' : '后台任务 Agent 当前未暴露 DSH Skill 加载工具；无法按需读取现有 Skill') + presetLabel);
            this.deps.log(skillAuthoringAvailable ? 'debug' : 'warn',
                (skillAuthoringAvailable ? '后台任务 Agent 已暴露文件写入/编辑工具，可按用户明确要求创建 Skill' : '后台任务 Agent 当前未暴露文件写入/编辑工具；不能创建或修改 Skill') + presetLabel);
        };
        const handle = await this.deps.agents.create({ sessionId, meta, agentOptions: this.registry.modelWiring(), setup });
        const agent = handle.agent;
        if (!guard || String(agent?.session?.id ?? '') !== String(sessionId)) {
            await handle.dispose();
            throw new Error('后台任务未安装授权门禁或 Agent Session 身份不匹配，拒绝启动');
        }
        let taskWorkspace;
        let preparePromise;
        let policyTimer;
        const stopWatching = () => {
            clearInterval(policyTimer);
            policyTimer = undefined;
        };
        // The host's tool guard covers dispatch. A long-running cooperative
        // tool also needs cancellation when policy changes during execution.
        const checkAuthority = () => {
            if (disposed || task.status !== 'running' || task.cancelRequested || this.stopping) {
                stopWatching();
                return false;
            }
            if (!guard({ agent })) return true;
            stopWatching();
            task.authorityLost = true;
            task.cancelRequested = true;
            try { task.runtimeContext = transitionRuntimeContextV1(task.runtimeContext, 'cancelling'); }
            catch { delete task.runtimeContext; }
            this.cancelOwnedJobs(agent, 'task authority revoked');
            try {
                Promise.resolve(agent.cancel({ kind: 'user' })).catch(() => this.deps.log('warn', '任务撤权取消失败'));
            } catch { this.deps.log('warn', '任务撤权取消失败'); }
            return false;
        };
        const prompt = buildTaskExecutionPrompt(task.prompt, task.executionMode);
        // DSH 原生 tokenMeter.contextPressure 读取最近一次供应商上报的提示词规模；累计用量另读 tokenUsage 投影。
        const tokenMeter = (() => {
            try { return agent.ctx?.get?.('tokenMeter') ?? this.deps.ctx?.get?.('tokenMeter'); }
            catch { return undefined; }
        })();
        const sessionProjections = (() => {
            try { return agent.ctx?.sessionProjections ?? this.deps.ctx?.sessionProjections ?? agent.ctx?.get?.('sessionProjections') ?? this.deps.ctx?.get?.('sessionProjections'); }
            catch { return undefined; }
        })();
        let disposed = false;
        return {
            sessionId: agent.session.id,
            agent,
            prepare: () => {
                if (disposed) return Promise.reject(new Error('后台任务 Agent 已释放，拒绝挂载工作区'));
                if (preparePromise === undefined) {
                    preparePromise = attachTaskToWorkspace({
                        workspaceRegistry: this.deps.workspaceRegistry,
                        sessionId: agent.session.id,
                        headerCwd: agent.session.header?.cwd,
                        expectedCwd: cwd,
                    }).then(async attachment => {
                        // A timeout/cancel can dispose the Agent while attachSession is
                        // still pending. If the late attach succeeds, immediately detach it.
                        if (disposed) {
                            await detachTaskFromWorkspace(attachment, agent.session.id, error =>
                                this.deps.log('warn', '迟到的后台任务工作区解绑失败: ' + describeError(error)));
                        } else {
                            taskWorkspace = attachment;
                        }
                    });
                }
                return preparePromise;
            },
            start: () => {
                if (disposed) throw new Error('后台任务 Agent 已释放，拒绝启动');
                if (!checkAuthority()) throw new Error('后台任务当前不可执行');
                policyTimer = setInterval(checkAuthority, 500);
                policyTimer.unref?.();
                agent.followup(createUserMessage({ content: [{ type: 'text', text: prompt }], source: { kind: 'plugin:dsh-onebot' } }));
            },
            followup: async instruction => {
                const text = String(instruction ?? '').trim();
                if (disposed || !checkAuthority() || task.status !== 'running' || task.cancelRequested || !text || text.length > 500)
                    return false;
                await Promise.resolve(agent.followup(createUserMessage({
                    content: [{ type: 'text', text: '当前任务委托人的补充要求。请在当前任务内处理，不要新建任务，不要扩大操作范围；若与任务无关，不要改变任务目标。\n\n' + text }],
                    source: { kind: 'plugin:dsh-onebot' },
                })));
                return true;
            },
            cancel: cause => {
                if (task.status === 'running') {
                    task.cancelRequested = true;
                    if (task.runtimeContext?.lifecycle === 'running') {
                        try { task.runtimeContext = transitionRuntimeContextV1(task.runtimeContext, 'cancelling'); }
                        catch { delete task.runtimeContext; }
                    }
                }
                this.cancelOwnedJobs(agent, 'task cancellation');
                return agent.cancel(cause);
            },
            whenIdle: async () => {
                try { return await agent.whenIdle(); }
                finally { checkAuthority(); stopWatching(); }
            },
            readPromptTokens: () => {
                if (typeof tokenMeter?.contextPressure !== 'function') return null;
                const measured = tokenMeter.contextPressure(agent.session);
                return Number.isSafeInteger(measured?.pressureTokens) && measured.pressureTokens >= 0
                    ? measured.pressureTokens : null;
            },
            readTokenUsage: () => {
                const usage = sessionProjections?.getProjections?.(agent.session)?.values?.tokenUsage;
                if (!usage) return null;
                return {
                    uncachedInputTokens: usage.uncachedInputTokens,
                    outputTokens: usage.outputTokens,
                    cacheReadTokens: usage.cacheReadTokens,
                    cacheWriteTokens: usage.cacheWriteTokens,
                };
            },
            dispose: async () => {
                if (disposed) return;
                disposed = true;
                stopWatching();
                const results = await Promise.allSettled([
                    Promise.resolve().then(() => handle.dispose()),
                    detachTaskFromWorkspace(taskWorkspace, agent.session.id, (error) =>
                        this.deps.log('warn', '后台任务工作区解绑失败: ' + describeError(error))),
                ]);
                const failed = results.find(result => result.status === 'rejected');
                if (failed?.status === 'rejected') throw failed.reason;
            },
        };
    }
    /** Stop everything: dispose agents, save mapping, cancel timers. */
    async stop() {
        this.stopping = true;
        this.foregroundUsage?.dispose();
        this._qqIngressFence?.clear();
        this._disposeAllOwnerAgreementTools();
        if (this.sessionEventOff !== undefined) {
            this.sessionEventOff();
            this.sessionEventOff = undefined;
        }
        if (this.sessionFlushOff !== undefined) {
            this.sessionFlushOff();
            this.sessionFlushOff = undefined;
        }
        if (this.streamEventOff !== undefined) {
            try { this.streamEventOff(); } catch { /* optional transient subscription */ }
            this.streamEventOff = undefined;
        }
        // T7 (PR port 入站连发合并)：连着发合并的定时器一并清掉，别在关闭途中
        // 再投递（开关关闭时本句为 no-op）。
        this.inboundQueue?.stop();
        await this.streamReply?.stop();
        await this.asyncTasks?.stop();
        await this.registry.stop();
        // T3 (P2): disarm the deferred silent-wait timers（pending 条目已落盘，
        // 重启后 loadPersisted 恢复跟踪续投）。
        this.deferred.stopAll();
        // T4 (PR port 上下文尾巴)：强制落盘最后的尾巴（清防抖定时器，别吞最后几句）。
        await this.tails.stop();
        // T3-board: release every foreground wait claim; the listeners fall
        // through (next() → NO_PROVIDER) and the host wait closes on its own
        // deadline → pending, the pre-T3 path. No claim may outlive the bridge.
    for (const wait of this.foregroundWaits.values())
            wait.resolve(undefined);
        this.foregroundWaits.clear();
        this.groupFollowup.clearAll();
        this.groupTopics.clearAll();
        this.visionCallTimes.clear();
    }
    /** Map an agent session id back to its chat (for model tools). */
    chatForSession(sessionId) {
        return this.bySession.get(sessionId);
    }
    /**
     * Resolve authority from a live local identity source. QQ turns use the
     * role frozen at turn/start but re-check adminUsers on every tool call so
     * revocation is immediate and mid-turn additions cannot elevate a member.
     * Non-QQ sessions are denied unless a trusted host adapter explicitly
     * registers them through deps.isTrustedHostSession.
     */
    currentSessionAuthority(sessionId) {
        if (typeof sessionId !== 'string' || sessionId === '')
            return 'none';
        const chatId = this.bySession.get(sessionId);
        const chat = chatId !== undefined ? this.chats.get(chatId) : undefined;
        const admins = Array.isArray(this.deps.policy?.adminUsers) ? this.deps.policy.adminUsers.map(String) : [];
        let currentAdmin = false;
        let trustedHost = false;
        if (chatId !== undefined) {
            try {
                const ref = splitChatId(chatId);
                let initiatorId = chat.activeTurnUserId;
                if ((initiatorId === undefined || initiatorId === null || initiatorId === '') && ref.kind === 'private') {
                    // For a host-originated private turn, hostTurnRole derives the
                    // role from the private chat owner; group host turns remain member.
                    initiatorId = ref.target;
                }
                const validInitiator = normalizeQqUserId(initiatorId) !== null;
                const matchesPrivateOwner = ref.kind !== 'private' || String(initiatorId) === String(ref.target);
                currentAdmin = validInitiator && matchesPrivateOwner && admins.includes(initiatorId);
            }
            catch {
                currentAdmin = false;
            }
        }
        else if (typeof this.deps.resolveTrustedHostUserId === 'function') {
            // A host-session trust marker alone is insufficient. The adapter
            // must resolve the authenticated user and that user must be in
            // adminUsers before host/web session authority can be elevated.
            try {
                const userId = this.deps.resolveTrustedHostUserId(sessionId);
                trustedHost = typeof userId === 'string' && normalizeQqUserId(userId) !== null;
                currentAdmin = trustedHost && admins.includes(userId);
            }
            catch {
                trustedHost = false;
                currentAdmin = false;
            }
        }
        return resolveSessionAuthority({ sessionId, chatId, chat, currentAdmin, trustedHost });
    }
    /** Whether the current session may perform file edits. Unknown origins fail closed. */
    canEditFiles(sessionId) {
        return this.currentSessionAuthority(sessionId) === 'admin';
    }
    /**
     * Per-tool-call tier. "all" in memberTools means all safe tools within the
     * current conversation, never admin-only account APIs or cross-chat access.
     */
    memberToolTier(sessionId) {
        const authority = this.currentSessionAuthority(sessionId);
        return resolveToolTier(authority, this.deps.config.permissions?.memberTools ?? 'none');
    }
    /**
     * Media roots are identity-scoped: admins and explicitly trusted host
     * sessions may use the workspace; members may use only the plugin media
     * directory; unknown callers receive no file roots.
     */
    async mediaSendRoots(sessionId) {
        const authority = this.currentSessionAuthority(sessionId);
        const tier = resolveToolTier(authority, this.deps.config.permissions?.memberTools ?? 'none');
        const isTurnAdmin = authority === 'admin';
        const chatId = typeof sessionId === 'string' ? this.bySession.get(sessionId) : undefined;
        const mediaDir = this.deps.config.mediaDir;
        let workspace;
        if (isTurnAdmin && chatId !== undefined) {
            try {
                workspace = this.effectiveCwd(chatId);
            }
            catch {
                // A missing workspace contributes no additional media root.
            }
        }
        const candidates = resolveMediaRootCandidates({ authority, tier, mediaDir, workspace });
        const roots = [];
        for (const root of candidates) {
            try {
                roots.push(await realpath(root));
            }
            catch {
                roots.push(root);
            }
        }
        return { roots, isTurnAdmin };
    }
    /** Whether the connection is usable for sends. */
    get connected() {
        return this.deps.connection.connected;
    }
    /**
     * Send plain text to a chat with the full outbound pipeline (forward
     * blocks, Markdown strip, sentence splitting).
     * @param chatId - target chat.
     * @param text - model-produced text.
     * @param options - optional reply target.
     * @returns the sent message ids.
     */
    sendToChat(chatId, text, options = {}) {
        return this.withProactiveQuota(chatId, [], () => this.outbound.sendToChat(chatId, text, options));
    }
    /**
     * Send raw OneBot segments (used by the media tools).
     * @param chatId - target chat.
     * @param segments - outbound segments.
     * @returns the sent message id.
     */
    sendSegments(chatId, segments) {
        return this.withProactiveQuota(chatId, undefined, () => this.outbound.sendSegments(chatId, segments));
    }
    /**
     * 群主动插话的出口闸：按实际发送条数原子预占该档位的小时额度；非主动回合直接放行。
     * 发送失败或没有真正发出消息时释放预占。
     */
    withProactiveQuota(chatId, deniedValue, send) {
        const tier = this.proactiveTiers.get(chatId);
        if (tier === undefined)
            return send();
        const settings = this.bystanderSettings();
        const token = this.bystander.claimReply(chatId, tier, settings, Date.now());
        if (token === null) {
            const limit = this.bystander.hourLimitFor(settings, tier);
            this.deps.log('info', '主动回复小时额度已用完，抑制本次发送: ' + chatId + ' (tier=' + tier + ', limit=' + limit + ')');
            return Promise.resolve(deniedValue);
        }
        return Promise.resolve().then(send).then(result => {
            const delivered = Array.isArray(result) ? result.length > 0 : result !== undefined && result !== null && result !== '';
            if (!delivered)
                this.bystander.releaseReply(chatId, token);
            return result;
        }, error => {
            this.bystander.releaseReply(chatId, token);
            throw error;
        });
    }
    /**
     * Wait for the loader's complete application (model selection, settings,
     * persistence) before reading the default model — the same gate the
     * headless runner uses, so the pinned selection is never a half-loaded
     * default.
     */
    async ready() {
        await this.deps.hostReady?.();
    }
    // ------------------------------------------------------------ inbound
    /**
     * Inbound OneBot message event → agent turn. All policy and media work is
     * contained: a failure here logs and drops the message, never the host.
     * W1: the whole inbound chain runs inside one trace scope (ALS), so every
     * pipeline decision point can attribute its event to this message's
     * traceId; disabled = no scope, no id, 0.6.0 behavior. W1/T5: injected
     * events (opts.injected) run inside their inject round (ALS) so the
     * dry-run guard covers the whole synchronous chain, and real events are
     * recorded by the inbound recorder when recordInbound is on (injected
     * events are never recorded — no inject→record→replay feedback loop).
     */
    async handleInbound(event, opts = {}) {
        // 小满：主人发来显式纠正/撤回口令（不对/等等/别回/我说错了…）时，取消正在生成的回合并吞掉这条口令。
        let ingressCurrent;
        if (opts.injected !== true) {
            // Invalidate the old claimed turn before correction/queue handling,
            // including private admins who have no Life owner binding.
            const uid = normalizeQqUserId(event?.user_id);
            const bot = normalizeQqUserId(this.deps.connection?.selfId);
            if (uid && bot && event?.post_type === 'message' && event.message_type === 'private' &&
                normalizeQqUserId(event.self_id) === bot) {
                if (!currentInjectRound()) ingressCurrent = this._qqIngressFence?.advance(event,{
                    ownerId:uid,botId:bot,generation:this.deps.connection?.accountGeneration,
                    adminUsers:this.deps.policy?.adminUsers,
                });
                const agent = this.chats.get('private:' + uid)?.agent;
                this._agreementTurnTrackers?.get(agent?.ctx)?.clear();
                if (agent !== undefined) this.syncOwnerAgreementTool(agent.ctx, 'private:' + uid);
            }
            try {
                if (this._maybeCancelByCorrection(event))
                    return;
            }
            catch (error) {
                this.deps.log('debug', '纠正取消判定失败: ' + describeError(error));
            }
            // 本机补丁：主持人私聊的新消息会改变原消息水位——旧首泡票据立即失效。
            if (event?.message_type === 'private' && event.message_id !== undefined && event.message_id !== null) {
                const uid = String(event.user_id ?? '');
                if (uid !== '')
                    this.streamReply?.noteIncoming({ chatId: buildChatId('private', uid), userId: uid, messageId: String(event.message_id) });
            }
        }
        // T7 (PR port): 连发合并开关开启时入站走排队+合并（注入直通不合并）；
        // 开关关闭（默认）走既有路径——不构造调度器，行为与上游逐字节等价。
        if (opts.injected !== true && !currentInjectRound()) {
            markOwnerTransportEvent(event, {
                ownerId: this.deps.policy?.adminUsers?.map(String).includes(String(event.user_id)) ? String(event.user_id) : '', botId: this.deps.connection?.selfId,
                generation: this.deps.connection?.accountGeneration, ingressCurrent,
            });
        }
        if (this.inboundQueue !== undefined)
            return this.inboundQueue.push(event, opts);
        const run = () => this.handleInboundOnce(event, opts.injected === true);
        return opts.injected === true
            ? runInjectRound({ traceId: newTraceId(), intercepted: 0 }, run)
            : run();
    }
    async handleInboundOnce(event, injected) {
        // Recording: skipped for injected events (they would otherwise feed the
        // injector again through replay) and skipped when no recorder exists.
        const recorder = injected ? undefined : this.deps.config.recorder;
        const session = recorder?.begin(event) ?? undefined;
        const trace = this.beginInboundTrace(event);
        const scope = trace !== undefined
            ? (session !== undefined ? session.wrapScope(trace) : trace)
            : session?.captureScope();
        try {
            await runWithTrace(scope, async () => {
                if (this.stopping) {
                    this.deps.log('debug', '插件停止中，入站消息丢弃');
                    scope?.emit('inbound', { ok: false, reason: TRACE_REASONS.inboundStopping });
                    return;
                }
                const inbound = normalizeOneBot11(event);
                if (inbound === null) {
                    this.deps.log('debug', '非聊天消息事件，不处理（post_type=' + String(event.post_type) + '）');
                    scope?.emit('normalize', { ok: false, reason: TRACE_REASONS.inboundNotChat });
                    return;
                }
                // No source ticket for injected, synthetic, quoted or expanded messages.
                if (injected === false && !currentInjectRound()) {
                    markDirectOwnerInput(inbound, event, {
                        ownerId: this.deps.policy?.adminUsers?.map(String).includes(String(event.user_id)) ? String(event.user_id) : '', botId: this.deps.connection?.selfId,
                        generation: this.deps.connection?.accountGeneration,
                    });
                }
                await this.processInbound(inbound);
            });
        }
        catch (error) {
            scope?.emit('dispatch', { ok: false, reason: '入站处理失败: ' + describeError(error) });
            this.deps.log('error', 'inbound handling failed: ' + describeError(error) + errorStack(error));
            if (error instanceof SessionWriteHandleOwnedError) {
                const now = Date.now();
                const lastAt = this.writeHandleNoticeAt.get(error.chatId) ?? 0;
                if (now - lastAt >= WRITE_HANDLE_NOTICE_COOLDOWN_MS) {
                    this.writeHandleNoticeAt.set(error.chatId, now);
                    try {
                        await this.sendMsg(error.chatId, [{ type: 'text', data: { text: WRITE_HANDLE_OWNED_NOTICE } }], { armFollowup: false });
                    }
                    catch (sendError) {
                        this.deps.log('warn', 'write-handle notice send failed for ' + error.chatId + ': ' + describeError(sendError));
                    }
                }
            }
        }
        finally {
            session?.end();
        }
    }
    /** W1: mint the inbound traceId + scope and record the first (收到消息)
     * event; undefined when tracing is off (zero overhead, zero difference).
     * W1/T5: an injected event REUSES its inject round's traceId, so the whole
     * injected round (pipeline decisions + intercepted outbound calls) shares
     * one traceId in the trace stream. */
    beginInboundTrace(event) {
        const sink = this.deps.config.trace;
        if (sink === undefined || !sink.enabled)
            return undefined;
        const kind = event.message_type === 'group' ? 'group' : event.message_type === 'private' ? 'private' : undefined;
        const chatId = kind !== undefined
            ? buildChatId(kind, String(kind === 'group' ? event.group_id ?? '' : event.user_id ?? ''))
            : '';
        const messageId = event.message_id === undefined || event.message_id === null ? undefined : String(event.message_id);
        const traceId = currentInjectRound()?.traceId ?? newTraceId(sink.now());
        const scope = sink.scope(traceId, chatId, messageId);
        sink.emit({ traceId: scope.traceId, stage: 'inbound', ok: true, chatId, messageId, data: { messageType: String(event.message_type ?? '') } });
        return scope;
    }
    async processInbound(inbound) {
        await this.inbound.processInbound(inbound);
    }
    /** Feed one user message into a chat's agent (create on demand). Records
     * the base text for /retry, queues the initiator's turn role, and applies
     * per-chat /goal + /plan prefixes. options.message = the inbound pipeline's
     * structured view of the message (InboundMessageInfo; only inbound
     * dispatches carry it — /retry, bystander reviews and the greeting turn do
     * not). It is not read here: it rides the call for plugins that take over
     * dispatch (wrapping this method), so they need not parse the text. */
    async dispatchFollowup(chatId, text, role, nickname, options) {
        if (options?.message !== undefined) {
            const userId = normalizeQqUserId(options.message?.senderId);
            if (userId === null || typeof chatId !== 'string' || (chatId.startsWith('private:') && chatId !== 'private:' + userId))
                return false;
        }
        // 禁言/离群硬暂停；解禁/回群后只放行带真实 @ 的入站，旁观与主动插话继续等。
        if (typeof chatId === 'string' && chatId.startsWith('group:')) {
            const gate = this.groupAvailability?.admitInbound(chatId, { explicitAt: options?.message?.explicitAt === true, now: Date.now() }) ?? { allow: true };
            if (!gate.allow) {
                this.deps.log('debug', '群聊退避闸拦住派发 (' + gate.reason + '): ' + chatId);
                return false;
            }
        }
        const final = this.prefixTurn(chatId, text);
        const isBystander = options?.bystander === true;
        // 记录本次派发的可信传输元数据（inbound 已校验的 messageId 等），供 Life
        // 回合追踪优先使用；不从用户正文反解析身份。
        this._noteGroupInboundMeta(chatId, final, options?.message);
        // 派发账本：统一标注这次派发的归属，Life 只按账本/可信 source 归属：
        // - 带 message 的真实入站（含忙时排队）：可信群友入站；
        // - 旁观回顾：非真实群友轮，绝不写群 journal；
        // - 问候等内部提示（recordTail=false）：内部轮，绝不写群 journal；
        // - /retry 等重新派发：按原入站文本归属（仍受正文转义与身份规则约束）。
        const dispatchMeta = isBystander
            ? { journalable: false, source: 'qq-bystander-review' }
            : (options?.message !== undefined
                ? { journalable: true, source: 'qq-group-inbound' }
                : (options?.recordTail === false
                    ? { journalable: false, source: 'internal-prompt' }
                    : { journalable: true, source: 'qq-group-inbound' }));
        this._noteGroupDispatchMeta(chatId, final, dispatchMeta);
        const fallback = this.chats.get(chatId)?.lastNickname ?? '';
        const chat = await this.ensureChat(chatId, nickname ?? fallback);
        // T04: reconcile the owner-private agreement tool with the current Life
        // channel/schema before a new message can start a new model turn.
        if (chatId.startsWith('private:')) this.syncOwnerAgreementTool(chat.agent.ctx, chatId);
        if (nickname !== undefined && nickname !== '')
            chat.lastNickname = nickname;
        // 是否需要先回一句由主模型根据上下文自行决定：它若决定先说一声，
        // 就把那句话和工具调用放在同一轮输出里，由 interimMessages 中间消息
        // 机制立刻发出；插件不再另起一次“耗时评估”预发固定回执。
        // #58 旁观回合不是用户发言：不写 lastFollowup（/retry 基底不被旁听
        // 回顾文本顶掉）、不记尾巴、不触发标题同步；队列/interim/followup 照常。
        if (isBystander) {
            this.proactiveTiers.set(chatId, options?.tier === 'high' ? 'high' : 'normal');
        }
        else {
            this.proactiveTiers.delete(chatId);
        }
        if (!isBystander)
            chat.lastFollowup = text;
        chat.lastActivityAt = Date.now();
        // M3-D2a: a dispatched user turn starts a fresh interim cycle (the
        // inbound residue reset already cleared the loop fields directly).
        this.interim.onNewUserTurn(chat);
        // Queue role and authenticated QQ sender together. Group adminUsers
        // members retain authority without treating the group ID as a sender.
        enqueueTurnIdentity(chat, chatId, role, options?.message?.senderId);
        // T4 (PR port 上下文尾巴)：记一条用户消息进尾巴（开关开启时）。问候回合
        // 的合成首轮用 recordTail:false 不记（否则问候会顶掉真正的尾巴）。
        if (options?.recordTail !== false && options?.bystander !== true && this.deps.config.chatTailsEnabled === true) {
            this.tails.push(chatId, 'user', text);
        }
        this.deps.log('info', 'followup from ' + chatId + ': ' + final.slice(0, 120));
        // 本机补丁：只在真实来源消息派发时签发票据；/retry、问候、旁观无票据走原路径。
        if (!isBystander && options?.message !== undefined) {
            try {
                this.streamReply?.arm({
                    chatId, sessionId: chat.sessionId,
                    sourceMessageId: options.message.messageId,
                    userId: options.message.senderId ?? splitChatId(chatId).target,
                    receivedAt: options.message.time !== undefined ? Number(options.message.time) * 1000 : Date.now(),
                });
            }
            catch (error) {
                this.deps.log('debug', '首泡票据签发失败（继续普通派发）: ' + describeError(error));
            }
        }
        // Plugin-originated user message: the session log attributes QQ inbound
        // messages to this plugin's own producer-owned source kind, keeping them
        // distinguishable from host/web UI inputs. The structured qqDispatch
        // provenance rides the host message source, so it survives hot reload,
        // restart and replay without relying on a volatile in-memory ledger or
        // user-forgeable body markers.
        const hostMessage = createUserMessage({
            content: [{ type: 'text', text: final }],
            source: this._groupDispatchSource(dispatchMeta),
        });
        const tracker = this._agreementTurnTrackers?.get(chat.agent.ctx);
        tracker?.clear();
        const source = !isBystander && !options?.queued && !currentInjectRound() &&
            chat.agent.status === 'idle' ? takeDirectOwnerDispatch(options?.message, text, {
                chatId, ownerId: chatId.slice('private:'.length), botId: this.deps.connection?.selfId,
                generation: this.deps.connection?.accountGeneration,
            }) : null;
        if (source && tracker) {
            const lifeBinding = this._ownerAgreementBinding();
            const current = () => isDirectSourceCurrent(source) && !this.stopping && this.chats.get(chatId) === chat &&
                chatId === 'private:' + source.owner &&
                this.deps.policy?.adminUsers?.map(String).includes(source.owner) === true &&
                this.deps.connection?.connected === true &&
                normalizeQqUserId(this.deps.connection?.selfId) === source.bot &&
                this.deps.connection?.accountGeneration === source.generation;
            tracker.prepare(source, hostMessage, current, {
                // The passive-agreement proof is bound to the exact Life channel
                // and schema present at dispatch; a Life reload invalidates it.
                // The generic task proof (forTask capture) ignores this gate.
                lifeCurrent: () => {
                    const live = this._ownerAgreementBinding();
                    return lifeBinding !== null && live !== null &&
                        live.channel === lifeBinding.channel && live.spec === lifeBinding.spec;
                },
            });
        }
        try { chat.agent.followup(hostMessage); }
        catch (error) { tracker?.clear(); throw error; }
        // W1 cross-stream join: the turn's session events arrive on a different
        // async chain, so record this dispatch's traceId per chat for
        // onSessionEvent to pick up (runs inside the inbound ALS scope — command
        // dispatches reach here through the same await chain).
        const trace = currentTrace();
        if (trace !== undefined) {
            this.traceByChat.set(chatId, trace.traceId);
            trace.emit('dispatch', { ok: true, reason: '消息已投递给模型' });
        }
        // W1/T5 inject bookkeeping: an injected dispatch registers its round for
        // this chat (the async reply stays attributable — INDEPENDENT of tracing,
        // so the dry-run guard also works with the trace sink off); a real
        // dispatch clears any leftover injected round so real users are never
        // collaterally intercepted by the dry-run guard.
        const injectedRound = currentInjectRound();
        if (injectedRound !== undefined)
            this.injectRoundByChat.set(chatId, injectedRound.traceId);
        else
            this.injectRoundByChat.delete(chatId);
        this.deps.config.inject?.noteDispatch(chatId);
        // T24 (PR port 会话标题同步)：派发回合后按开关门控触发宿主标题刷新
        // （#58 旁观回合不刷——标题不被旁听回顾文本带跑）。
        if (!isBystander)
            this.syncSessionTitle(chat);
        // 群聊 @ 表情回执：回合启动点（与 startTyping 同位）best-effort 贴一次
        // 表情——每条消息最多一次（调用点唯一、由 inbound 传 reactionMessageId）。
        if (options?.reactionMessageId !== undefined)
            this.sendReactionReceipt(chatId, options.reactionMessageId);
        this.startTyping(chat);
    }
    /** T24 (PR port 会话标题同步)：每条 QQ 用户消息派发回合后，让宿主标题
     * 服务为该会话重新生成标题（频率=每条消息，等价宿主 all-prompts 自动
     * 标题的原行为——QQ 派发的 source.kind 'plugin:dsh-onebot' 不进宿主
     * onUserMessage，QQ 会话原本永远拿不到自动标题）。门控与降级：
     * - titleSyncEnabled 关（默认）→ 不做任何事（零行为差异）；
     * - 服务按名可选读取（deps.sessionTitle 为 undefined，含宿主未部署标题
     *   插件）→ 跳过，不崩、不影响加载；
     * - 钉住态（snapshot.source.kind==='user'，用户在宿主里手动命名）→
     *   绝不 refresh——refresh 的语义就是故意解除钉住；跨进程竞态（refresh
     *   在途时用户在宿主 rename）由宿主 supersede 语义化解——rename 会中止
     *   该会话 in-flight 的标题生成，迟到的 provider 结果不提交；
     * - refresh 后台执行不 await 主流程；get/refresh 同步抛或拒绝都只
     *   warn（标题是辅助功能，失败静默降级，不冒泡进派发主流程）。 */
    syncSessionTitle(chat) {
        if (this.deps.config.titleSyncEnabled !== true)
            return;
        const service = this.deps.sessionTitle;
        if (service === undefined)
            return;
        const session = chat.agent.session;
        try {
            const snapshot = service.get(session);
            if (snapshot?.source?.kind === 'user')
                return;
            void service.refresh(session).catch((error) => {
                this.deps.log('warn', '会话标题刷新失败 (' + chat.sessionId + '): ' + describeError(error));
            });
        }
        catch (error) {
            this.deps.log('warn', '会话标题刷新失败 (' + chat.sessionId + '): ' + describeError(error));
        }
    }
    /**
     * 群聊旁观 (#58)：把一条未通过 @ 门控的群消息喂进旁听缓冲；规则触发命中
     * 且会话空闲时开一次回顾回合（角色固定 member——旁听内容源自群消息，不可信，
     * 绝不能拿 admin 档工具；与 memberTools='send' 档天然衔接）。
     * enabled=false 时本方法在入口即返回（管线挂点零行为）。
     */
    async feedBystander(chatId, entry) {
        if (this.groupAvailability?.maySend(chatId, Date.now()) === false)
            return;
        const settings = this.bystanderSettings();
        if (!settings.enabled)
            return;
        // 唤醒词走 gateConfig 的可选交叉成员（index.ts apply() spread 接线，
        // 见 InboundContext.config），BridgeConfig 类型不声明——同管线读法取值。
        const cfg = this.deps.config;
        const wakeNames = [...(cfg.wakeNamesAdmin ?? []), ...(cfg.wakeNamesMember ?? [])];
        const hit = this.bystander.feed(chatId, entry, settings, { wakeNames, nowMs: Date.now() });
        if (hit === null)
            return;
        // 忙回合跳过：运行中的回合不接受旁观回顾（插队语义混乱；冷却不消耗，
        // 空闲后的下一条消息会自然再触发）。
        const chat = this.chats.get(chatId);
        if (chat !== undefined && chat.agent.status === 'running') {
            this.deps.log('debug', '旁观触发跳过：回合进行中 ' + chatId + ' (' + hit.trigger + '/' + hit.tier + ')');
            return;
        }
        const nowMs = Date.now();
        const used = this.bystander.recentReplyCount(chatId, nowMs);
        const interestMode = settings.interestOnly === true
            || (settings.hourlyHighLimit ?? 0) > 0
            || (settings.hourlyNormalLimit ?? 0) > 0;
        const reviewText = this.bystander.buildReviewText(chatId, this.deps.config.promptStyle ?? 'tag', {
            tier: hit.tier,
            trigger: hit.trigger,
            used,
            limit: this.bystander.hourLimitFor(settings, hit.tier),
            highLimit: settings.hourlyHighLimit ?? 0,
            normalLimit: settings.hourlyNormalLimit ?? 0,
            interestMode,
        });
        if (reviewText === null)
            return;
        this.bystander.markDispatched(chatId, settings, nowMs);
        this.bystander.clearBuffer(chatId);
        this.deps.log('info', '旁观回顾回合 (' + hit.trigger + '/' + hit.tier + ', 本小时已发 ' + used + '): ' + chatId);
        await this.dispatchFollowup(chatId, reviewText, 'member', undefined, { bystander: true, tier: hit.tier });
    }
    /** 旁观参数聚合：bridge 扁平键逐项回落 BYSTANDER_DEFAULTS（absent = 默认关）。 */
    bystanderSettings() {
        const interestOnly = this.deps.config.bystanderInterestOnly === true;
        const lifeProfile = interestOnly ? this.readLifeGroupInterestProfile() : null;
        const interestTopics = resolveInterestTopics(this.deps.config, lifeProfile);
        return {
            enabled: this.deps.config.bystanderEnabled === true,
            capacity: this.deps.config.bystanderCapacity ?? BYSTANDER_DEFAULTS.capacity,
            ...interestTopics,
            cooldownMinutes: this.deps.config.bystanderCooldownMinutes ?? BYSTANDER_DEFAULTS.cooldownMinutes,
            dailyLimit: this.deps.config.bystanderDailyLimit ?? BYSTANDER_DEFAULTS.dailyLimit,
            hourlyHighLimit: this.deps.config.bystanderHourlyHighLimit ?? BYSTANDER_DEFAULTS.hourlyHighLimit,
            hourlyNormalLimit: this.deps.config.bystanderHourlyNormalLimit ?? BYSTANDER_DEFAULTS.hourlyNormalLimit,
        };
    }
    /** 兴趣触发模式的词表实时取自同进程 Life；读取失败则空表，不退回 OneBot 固定词汇。 */
    readLifeGroupInterestProfile() {
        try {
            const channel = readQQChannel();
            if (typeof channel?.getGroupInterestProfile !== 'function')
                return { high: [], normal: [] };
            const profile = channel.getGroupInterestProfile();
            return { high: profile?.high, normal: profile?.normal };
        }
        catch (error) {
            this.deps.log('debug', '读取 Life 群聊兴趣画像失败: ' + describeError(error));
            return { high: [], normal: [] };
        }
    }
    // ------------------------------------------------ 群聊接话活跃期（本机补丁）
    /** 群聊接话活跃期秒数；缺省 90，0/非法 = 关闭。只在群聊 @ 门开启时有意义。 */
    groupFollowupSeconds() {
        const raw = this.deps.config.groupFollowupWindowSeconds;
        const value = raw === undefined ? GROUP_FOLLOWUP_DEFAULT_SECONDS : Number(raw);
        return Number.isFinite(value) && value > 0 ? value : 0;
    }
    // ------------------------------------------------ 群禁言/离群退避（本机补丁）
    admitGroupInbound(chatId, { explicitAt = false, now = Date.now() } = {}) {
        const gate = this.groupAvailability.admitInbound(chatId, { explicitAt, now });
        if (gate.clearedMentionRequirement)
            this.deps.log('info', '群聊收到退避后的第一次显式 @，恢复正常派发: ' + chatId);
        return gate;
    }
    /** 硬暂停或刚恢复等待显式 @ 时，清掉该群未投递的合并槽、离线回复、超时补发和活跃窗口。 */
    clearGroupSuspended(chatId) {
        this.groupFollowup.clear(chatId);
        this.bystander.clearBuffer(chatId);
        this.inboundQueue?.dropPending(chatId);
        this.outbound?.pendingSends?.delete(chatId);
        this.deferred?.cancelChat(chatId);
    }
    handleGroupSendFailure(chatId, error) {
        const result = this.groupAvailability.noteSendFailure(chatId, error, Date.now());
        if (result.changed) {
            this.deps.log('info', '群发送永久错误触发退避: ' + chatId + ' action=' + result.action);
            if (result.restricted) this.clearGroupSuspended(chatId);
        }
        return result;
    }
    /** connection.onNotice routes group_ban/group_decrease/group_increase/recalls here. */
    handleNotice(event) {
        if (event === null || typeof event !== 'object' || event.post_type !== 'notice') return;
        try { this.streamReply?.noteRecall(event); }
        catch (error) { this.deps.log('debug', '首泡撤回通知处理失败: ' + describeError(error)); }
        if (!['group_ban', 'group_decrease', 'group_increase'].includes(event.notice_type)) return;
        const selfId = this.deps.connection?.selfId || this.deps.config.botQQ || '';
        const result = this.groupAvailability.applyNotice(event, { selfId, now: Date.now() });
        if (!result.changed) return;
        this.deps.log('info', '群可用状态变化: ' + result.action + ' chat=group:' + result.groupId + (result.until ? ' until=' + result.until : ''));
        if (result.restricted) {
            const chatId = 'group:' + result.groupId;
            this.clearGroupSuspended(chatId);
            this.streamReply?.noteGroupRestricted?.(chatId);
        }
    }
    /** 让某群的接话活跃期从现在起重新计时（仅群聊；私聊或关闭时不动作）。 */
    armGroupFollowup(chatId, nowMs = Date.now()) {
        if (typeof chatId !== 'string' || !chatId.startsWith('group:'))
            return;
        if (this.groupAvailability?.maySend(chatId, nowMs) === false)
            return;
        this.groupFollowup.arm(chatId, this.groupFollowupSeconds(), nowMs);
    }
    /** 机器人确实在群里发出了一条消息（最终回复/中间消息/任务回执/图片/合并转发等）：
     * 群聊接话窗口滑动续期。系统提示类出站带 armFollowup:false，不走这里。 */
    noteBotMessageSent(chatId, nowMs = Date.now()) {
        this.armGroupFollowup(chatId, nowMs);
    }
    /** 该群活跃期剩余秒数；0 = 不在活跃期 / 已过期 / 功能关闭。 */
    groupFollowupRemaining(chatId, nowMs = Date.now()) {
        if (typeof chatId !== 'string' || !chatId.startsWith('group:'))
            return 0;
        if (this.groupAvailability?.maySend(chatId, nowMs) === false)
            return 0;
        if (this.groupFollowupSeconds() <= 0)
            return 0;
        return this.groupFollowup.remainingSeconds(chatId, nowMs);
    }
    // ------------------------------------------------ 群聊话题回溯（本机补丁 2026-12-28）
    groupTopicOptions() {
        const c = this.deps.config;
        return {
            enabled: c.groupTopicContextEnabled !== false,
            maxRounds: GROUP_TOPIC_DEFAULTS.maxRounds,
            maxMessages: c.groupTopicMaxMessages ?? GROUP_TOPIC_DEFAULTS.maxMessages,
            maxChars: c.groupTopicMaxChars ?? GROUP_TOPIC_DEFAULTS.maxChars,
            gapMinutes: c.groupTopicGapMinutes ?? GROUP_TOPIC_DEFAULTS.gapMinutes,
            maxAgeMinutes: c.groupTopicMaxAgeMinutes ?? GROUP_TOPIC_DEFAULTS.maxAgeMinutes,
            capacity: GROUP_TOPIC_DEFAULTS.capacity,
        };
    }
    /** 记一条群消息（群友或小满自己）进该群的短期话题时间线（仅内存）。 */
    rememberGroupMessage(chatId, entry) {
        if (typeof chatId !== 'string' || !chatId.startsWith('group:'))
            return;
        const opts = this.groupTopicOptions();
        if (!opts.enabled)
            return;
        this.groupTopics.remember(chatId, entry, opts, Date.now());
    }
    /** 机器人真正发出群消息后，把这条发言也记进时间线（小满(我)）。 */
    rememberBotGroupMessage(chatId, meta) {
        if (typeof chatId !== 'string' || !chatId.startsWith('group:'))
            return;
        this.rememberGroupMessage(chatId, {
            messageId: meta?.messageId === undefined || meta?.messageId === null ? '' : String(meta.messageId),
            atMs: Date.now(),
            userId: '',
            nickname: '小满',
            text: meta?.text || '[发言]',
            isSelf: true,
            source: 'qq-bot-outbound',
        });
    }
    /** 群聊引用是否落在本群最近 20 轮可见窗口内（窗口外引用不能旁路带入旧历史）。 */
    isGroupQuoteInWindow(chatId, messageId) {
        if (typeof chatId !== 'string' || !chatId.startsWith('group:'))
            return false;
        // 运行时关闭群上下文后，旧内存时间线不再可见：不能借 isMessageInWindow
        // 放行引用展开（否则关闭功能后仍能从热缓冲召回旧消息内容）。功能关闭、
        // 时间线不可用或无法证明来源属于本群窗口，一律按窗口外阻断。
        if (!this.groupTopics)
            return false;
        const opts = this.groupTopicOptions();
        if (!opts.enabled)
            return false;
        return this.groupTopics.isMessageInWindow(chatId, messageId, opts, Date.now());
    }
    /** 被 @/引用/唤醒/戳一戳时：从当前这句往上回溯到边界，拼成给模型看的话题上下文。 */
    getGroupTopicContext(chatId, { excludeMessageId = '', nowMs = Date.now() } = {}) {
        if (typeof chatId !== 'string' || !chatId.startsWith('group:'))
            return '';
        const opts = this.groupTopicOptions();
        if (!opts.enabled)
            return '';
        const result = this.groupTopics.build(chatId, { excludeMessageId, nowMs }, opts);
        if (result === null)
            return '';
        const style = this.deps.config.promptStyle === 'plain' ? 'plain' : 'tag';
        const block = formatTopicBlock(result, style);
        this.deps.log('debug', '群聊话题回溯 ' + chatId + ': ' + result.count + ' 条 / ' + result.roundCount + ' 轮 / ' + result.chars + ' 字 / 边界=' + String(result.boundary));
        currentTrace()?.emit('topic', {
            ok: true,
            reason: TRACE_REASONS.topicContextAttached,
            data: { messages: result.count, rounds: result.roundCount, chars: result.chars, truncated: result.truncated, boundary: result.boundary },
        });
        return block;
    }
    // ------------------------------------------------ 群聊表情包（本机补丁 2026-12-28）
    groupStickerEnabled() {
        const c = this.deps.config;
        const max = Number(c.groupStickerMaxPerReply ?? GROUP_STICKER_DEFAULTS.maxPerReply);
        return c.groupStickerEnabled !== false && Number.isFinite(max) && max > 0;
    }
    /** 读 QQ 表情包库 catalog（默认 <workspacePath>/stickers/catalog.json）；不可用返回 []。 */
    groupStickerCatalog() {
        if (!this.groupStickerEnabled())
            return [];
        const c = this.deps.config;
        const file = typeof c.groupStickerCatalogFile === 'string' && c.groupStickerCatalogFile !== ''
            ? c.groupStickerCatalogFile
            : (typeof c.workspacePath === 'string' && c.workspacePath !== '' ? join(c.workspacePath, 'stickers', 'catalog.json') : '');
        if (file === '')
            return [];
        if (this.stickerCatalog === null || this.stickerCatalogFile !== file) {
            this.stickerCatalog = new GroupStickerCatalog({ file, log: (level, message) => this.deps.log(level, message) });
            this.stickerCatalogFile = file;
        }
        return this.stickerCatalog.load();
    }
    buildGroupStickerHint() {
        const items = this.groupStickerCatalog();
        if (items.length === 0)
            return '';
        const max = Number(this.deps.config.groupStickerMaxPrompt ?? GROUP_STICKER_DEFAULTS.maxPrompt);
        return buildStickerHint(items, { max: Number.isFinite(max) && max > 0 ? max : GROUP_STICKER_DEFAULTS.maxPrompt });
    }
    /** 出站解析模型回复里的 [[表情:ID]]：只认图库已有 ID，剥离标记。非群聊原样放行。 */
    takeGroupStickerMarkers(chatId, text) {
        if (typeof chatId !== 'string' || !chatId.startsWith('group:'))
            return { text, ids: [] };
        const items = this.groupStickerCatalog();
        if (items.length === 0)
            return { text, ids: [] };
        const max = Number(this.deps.config.groupStickerMaxPerReply ?? GROUP_STICKER_DEFAULTS.maxPerReply);
        return parseStickerMarkers(text, items.map(s => s.id), Number.isFinite(max) && max > 0 ? max : GROUP_STICKER_DEFAULTS.maxPerReply);
    }
    /** 把图库表情读成 OneBot 可直接发送的 base64:// 字符串；未知 ID / 非群聊返回空串。 */
    async stickerFileFor(chatId, id) {
        if (typeof chatId !== 'string' || !chatId.startsWith('group:'))
            return '';
        const item = this.groupStickerCatalog().find(s => s.id === id);
        if (item === undefined)
            return '';
        const data = await readFile(item.filePath);
        if (data.length === 0 || data.length > GROUP_STICKER_DEFAULTS.maxBytes)
            return '';
        return 'base64://' + data.toString('base64');
    }
    // ------------------------------------------------ 群聊图片识别（调用 Life 视觉，本机补丁 2026-12-28）
    /** 对一批已落地的本地图片调 Life 视觉，返回每张的观察结果（带序号/是否表情包/成败）。 */
    async describeInboundImages(chatId, images) {
        const c = this.deps.config;
        if (typeof chatId !== 'string' || !chatId.startsWith('group:') || c.groupImageVisionEnabled === false)
            return [];
        if (!Array.isArray(images) || images.length === 0)
            return [];
        const maxPerMessage = Math.max(0, Math.floor(Number(c.groupImageVisionMaxPerMessage ?? 2)));
        if (maxPerMessage === 0)
            return [];
        const perMinute = Math.max(0, Math.floor(Number(c.groupImageVisionPerMinute ?? 6)));
        const now = Date.now();
        const cutoff = now - 60_000;
        const times = (this.visionCallTimes.get(chatId) ?? []).filter(t => t > cutoff);
        const out = [];
        let index = 0;
        for (const image of images) {
            index += 1;
            if (index > maxPerMessage)
                break;
            const path = typeof image?.path === 'string' ? image.path : '';
            if (path === '')
                continue;
            const isSticker = image?.isSticker === true;
            if (perMinute > 0 && times.length >= perMinute) {
                out.push({ index, isSticker, ok: false, reason: 'rate-limited' });
                continue;
            }
            times.push(now);
            const result = await describeLocalImageViaLife({ chatId, path, isSticker });
            out.push({ index, isSticker, ok: result.ok === true, description: result.description, reason: result.reason });
            this.deps.log('debug', '群聊图片识别 ' + chatId + ' #' + index + ' ' + (result.ok === true ? 'ok' : '失败(' + String(result.reason ?? '') + ')'));
        }
        this.visionCallTimes.set(chatId, times);
        return out;
    }
    /** Prepend per-chat context directives (/goal reminder) to a turn's user
     * text. Plan mode is host-owned now (/plan forwards to the host command),
     * so the agent's own plan-mode instruction section governs planning. */
    prefixTurn(chatId, text) {
        let out = text;
        const goal = this.registry.getSettings(chatId).goal;
        if (goal !== undefined && goal.trim() !== '') {
            out = '【当前目标】' + goal + '\n' + out;
        }
        return out.trim();
    }
    /** Per-chat outbound-mode override (/mode), falling back to the global config. */
    effectiveInterim(chatId) {
        return this.registry.getSettings(chatId).interimOverride ?? this.deps.config.interimMessages;
    }
    /** Tool calls whose host-plane UI has no QQ equivalent; relay them to the chat. */
    relayHostCards(chatId, content) {
        relayCards(this.cardRelayCtx, chatId, content);
    }
    /** The CardRelayContext handed to the card relay (D1-PR2): the outbound
     * send path plus the bridge log — the only capabilities the relay touches.
     * T2-B2 adds onQuestionCall to record the outstanding batch. */
    get cardRelayCtx() {
        return {
            sendToChat: (chatId, text) => this.sendToChat(chatId, text),
            log: (level, message) => this.deps.log(level, message),
            onQuestionCall: (chatId, call) => {
                this.activeQuestion.set(chatId, { ...call, askedAt: Date.now() });
            },
        };
    }
    /** T2-B2: the chat's outstanding ask_user_question batch, or undefined when
     * there is none or the TTL (QUESTION_TTL_MS) has expired (expired entries
     * are dropped lazily — no timer needed). */
    activeQuestionFor(chatId) {
        const entry = this.activeQuestion.get(chatId);
        if (entry === undefined)
            return undefined;
        if (Date.now() - entry.askedAt > QUESTION_TTL_MS) {
            this.activeQuestion.delete(chatId);
            return undefined;
        }
        return entry;
    }
    /**
     * T2-B3: intercept a plain QQ message that parses as a reply to the chat's
     * outstanding ask_user_question batch (选项选择 / 答:前缀 / 跳过 — see
     * question-answer.ts) and settle it through the host userQuestions service
     * (the chat's live root agent). Runs in the inbound pipeline before the
     * busy-turn seam. Any failure — no active batch, not an answer shape, no
     * userQuestions service, BAD_ANSWER / REPLY_QUEUED / returned false —
     * falls through so the message reaches the conversation normally.
     * @param chatId - the chat the reply arrived in.
     * @param text - raw parsed inbound text.
     * @returns true when the message was consumed as an answer.
     */
    async interceptQuestionAnswer(chatId, text) {
        if (this.deps.userQuestions === undefined)
            return false;
        const entry = this.activeQuestionFor(chatId);
        if (entry === undefined)
            return false;
        const answers = parseQuestionAnswer(text, entry.questions);
        if (answers === undefined)
            return false;
        const chat = this.chats.get(chatId);
        if (chat === undefined)
            return false;
        // T3-board: a live foreground wait (the ask tool's waterfall answerer)
        // settles instantly — the tool is still in its wait window and receives
        // the result instead of timing out to pending. Falls through to the
        // answer() path when no wait matches (the pending state).
        if (this.deliverForegroundAnswer(chatId, answers)) {
            this.sendAnswerNotice(chatId);
            return true;
        }
        try {
            const settled = await this.deps.userQuestions.answer(chat.agent, entry.callId, { answers });
            if (settled !== true)
                return false;
        }
        catch (error) {
            // BAD_ANSWER / REPLY_QUEUED / callId no longer continued → not ours to
            // consume; the message continues into the conversation.
            this.deps.log('debug', 'question answer settle failed: ' + describeError(error));
            return false;
        }
        this.activeQuestion.delete(chatId);
        this.sendAnswerNotice(chatId);
        return true;
    }
    /** T1 (#27): the answer-accepted auto receipt — notices.answerAccepted
     * resolves the text (false/'' = not sent, string = custom text). */
    sendAnswerNotice(chatId) {
        const notice = resolveNoticeText(this.deps.config.notices?.answerAccepted, ANSWER_ACCEPTED_NOTICE);
        if (notice === null)
            return;
        this.sendToChat(chatId, notice, { armFollowup: false }).catch((error) => {
            this.deps.log('debug', '回答回执发送失败: ' + describeError(error));
        });
    }
    /** T3-board: the chat whose live root agent is `agent` (identity first,
     * then the session id as a defensive fallback). */
    chatIdForAgent(agent) {
        if (agent === undefined || agent === null)
            return undefined;
        for (const chat of this.chats.values()) {
            if (chat.agent === agent)
                return chat.chatId;
        }
        const sessionId = agent?.session?.id;
        if (typeof sessionId === 'string') {
            const chatId = this.bySession.get(sessionId);
            if (chatId !== undefined)
                return chatId;
        }
        return undefined;
    }
    /** T3-board: try to settle a live foreground wait with a parsed QQ answer
     * batch (instant settle). Only a wait whose question ids are exactly
     * covered by the parsed answers accepts the delivery; anything else stays
     * for the answer() (pending) path. */
    deliverForegroundAnswer(chatId, answers) {
        if (this.foregroundWaits.size === 0)
            return false;
        const byId = new Map(answers.map(answer => [answer.id, answer]));
        for (const [callId, wait] of this.foregroundWaits) {
            if (wait.chatId !== chatId)
                continue;
            const batch = wait.questions.map(question => byId.get(question.id));
            if (batch.some(answer => answer === undefined))
                continue;
            this.foregroundWaits.delete(callId);
            this.activeQuestion.delete(chatId);
            wait.resolve(batch);
            return true;
        }
        return false;
    }
    /** T3-board: resolve-and-drop every foreground wait belonging to `chatId`;
     * each listener sees undefined, releases its claim and falls through. */
    abandonForegroundWaits(chatId) {
        for (const [callId, wait] of this.foregroundWaits) {
            if (wait.chatId !== chatId)
                continue;
            this.foregroundWaits.delete(callId);
            wait.resolve(undefined);
        }
    }
    /**
     * T3-board: the per-agent 'user-questions/request' waterfall listener
     * (registered from installChannelScope). The host dispatches timed asks as
     * `{ ...request, agent, signal: wait.signal, wait: { callId, timed: true } }`
     * with the innermost noAnswerer (NO_PROVIDER) last; the Web forwarder is
     * the listener registered before us, so we only see asks the Web layer did
     * not settle. Answering = returning { answers } (vetoing next()); anything
     * else — not timed, no callId, no matching QQ chat, attach failed, deadline
     * reached, host wait closed, aborted — falls through via next() so the
     * existing 300s→pending→inbound answer() path stays intact (fail-open).
     */
    async onForegroundQuestionRequest(request, next) {
        const callId = request.wait?.callId;
        if (request.wait?.timed !== true || typeof callId !== 'string' || callId === '')
            return next();
        const chatId = this.chatIdForAgent(request.agent);
        if (chatId === undefined)
            return next();
        const questions = (Array.isArray(request.questions) ? request.questions : [])
            .map(question => (question !== null && typeof question === 'object' ? question.id : undefined))
            .filter((id) => typeof id === 'string');
        if (questions.length === 0)
            return next();
        // Without a host signal the wait cannot be bounded — never hold it.
        const signal = request.signal;
        if (signal === undefined)
            return next();
        // Hold the host's wait stream: the claim suppresses the host deadline
        // timer while we wait for the QQ answer. No hold (attach yielded no
        // frames / port lacks attachWait / attach threw) → the host timer keeps
        // running and the signal-abort race still bounds this listener.
        const service = this.deps.userQuestions;
        const attachPort = service !== undefined && typeof service.attachWait === 'function'
            ? service
            : undefined;
        // T1-board: register the wait SYNCHRONOUSLY, before the attach await.
        // The previous order (await attach → Map.set) left a window where a
        // settle (deliverForegroundAnswer) or a cleanup (abandonForegroundWaits
        // / stop) could run between the two steps and miss the listener
        // entirely. holdForegroundWait never throws (it catches internally) and
        // the finally below still owns the teardown, so the early entry cannot
        // leak; a settle or abandon landing during the attach await resolves the
        // delivery early and the race below picks it up unchanged.
        const delivery = Promise.withResolvers();
        this.foregroundWaits.set(callId, { chatId, questions: questions.map(id => ({ id })), resolve: delivery.resolve });
        let timer;
        let hold;
        try {
            hold = attachPort === undefined ? undefined : await holdForegroundWait(attachPort, request.agent, callId, signal);
            const giveUp = new Promise(resolve => {
                if (signal.aborted) {
                    resolve(undefined);
                    return;
                }
                signal.addEventListener('abort', () => resolve(undefined), { once: true });
                if (hold !== undefined) {
                    void hold.ended.then(() => resolve(undefined));
                    timer = setTimeout(() => resolve(undefined), hold.remainingMs);
                }
            });
            const winner = await Promise.race([delivery.promise, giveUp]);
            if (winner === undefined) {
                // Deadline reached / host closed the wait / aborted → release the
                // claim (the host timer re-arms and closes the wait with
                // ASK_TIMED_OUT → pending) and pass the request on; the innermost
                // noAnswerer rejects NO_PROVIDER and askTimed maps it to pending.
                return next();
            }
            return { answers: winner };
        }
        finally {
            if (timer !== undefined)
                clearTimeout(timer);
            this.foregroundWaits.delete(callId);
            hold?.release();
        }
    }
    /**
     * Slash-command router. Commands are admin-only (the Hermes member
     * slash-command block) and are matched on the first word; a leading
     * @mention glued to the command (QQ group at + text) is stripped first.
     * A path like /tmp/x is never a command (command words are
     * /[A-Za-z][A-Za-z0-9_-]* only). Unknown commands return false so the
     * message reaches the model, matching the Hermes "fall through" behavior.
     * @param chatId - the chat the command arrived in.
     * @param text - parsed inbound text.
     * @param userId - sender QQ number.
     * @param nickname - sender display name (pre-sanitized; T9-A /steer boundary).
     * @returns true when the message was consumed by a command.
     */
    tryHandleCommand(chatId, text, userId, nickname) {
        // 本机补丁：显式后台任务命令在命令路由最前拦截，0 模型调用即可回执/查询/取消。
        if (this.asyncTasks?.looksLikeCommand(text) === true) {
            void this.asyncTasks.tryHandleCommand({ chatId, userId, text, fromGroup: typeof chatId === 'string' && chatId.startsWith('group:') })
                .catch(error => this.deps.log('warn', '后台任务命令异常: ' + describeError(error)));
            return true;
        }
        return routeCommand(this.commandCtx, chatId, text, userId, nickname);
    }
    /**
     * The CommandContext handed to the command table (D1-PR1): exposes exactly
     * the bridge capabilities the routed commands use, resolved live per
     * invocation (the llm catalog especially must stay a live service lookup).
     */
    get commandCtx() {
        const bridge = this;
        return {
            sendToChat: (chatId, text) => bridge.sendToChat(chatId, text),
            log: (level, message) => bridge.deps.log(level, message),
            // T1 (#27): /steer 的命令确认文案取 notices.steerAccepted（自定义时）。
            notices: bridge.deps.config.notices,
            isAdmin: userId => classifyUserRole(userId, bridge.deps.policy.adminUsers) === 'admin',
            getChat: chatId => bridge.chats.get(chatId),
            hasChat: chatId => bridge.chats.has(chatId),
            resetChat: (chatId, options) => bridge.resetChat(chatId, options),
            dispatchFollowup: (chatId, text, role, nickname) => bridge.dispatchFollowup(chatId, text, role, nickname),
            // T3 (P2): /stop 也显式终止该聊天的超时补发跟踪（其他聊天不受影响）。
            stopDeferredTracking: chatId => bridge.deferred.cancelChat(chatId),
            // T2 (P1): /steer — the bridge-owned steer core keeps the createUserMessage
            // source write point in bridge.ts (producer-owned kind, session-v4 guard).
            steerRunningTurn: (chatId, text) => bridge.steerMessage(chatId, text, { journalable: false, source: 'qq-steer' }),
            effectiveCwd: chatId => bridge.effectiveCwd(chatId),
            sessionIdFromMapping: chatId => bridge.sessionIdFromMapping(chatId),
            resolvePresetId: chatId => bridge.resolvePresetId(chatId),
            // T3: /workspace persists with the chat mapping (debounced). When the
            // chat is not live, noteWorkspaceOverride snapshots it into the registry
            // so the flush actually reaches the mapping file instead of being
            // dropped by the chats/evictedChats-only rewrite.
            setChatWorkspacePath: (chatId, path) => {
                bridge.registry.getSettings(chatId).workspacePath = path;
                bridge.registry.noteWorkspaceOverride(chatId);
                bridge.registry.saveMappingDebounced();
            },
            presetOverride: chatId => bridge.registry.getSettings(chatId).presetOverride,
            setPresetOverride: (chatId, id) => { bridge.registry.getSettings(chatId).presetOverride = id; },
            hasPresetOverride: chatId => bridge.registry.getSettings(chatId).presetOverride !== undefined,
            interimOverride: chatId => bridge.registry.getSettings(chatId).interimOverride,
            // D4b: /mode and /goal persist with the chat mapping (debounced).
            setInterimOverride: (chatId, value) => { bridge.registry.getSettings(chatId).interimOverride = value; bridge.registry.saveMappingDebounced(); },
            goal: chatId => bridge.registry.getSettings(chatId).goal,
            setGoal: (chatId, value) => { bridge.registry.getSettings(chatId).goal = value; bridge.registry.saveMappingDebounced(); },
            deleteGoal: chatId => { bridge.registry.getSettings(chatId).goal = undefined; bridge.registry.saveMappingDebounced(); },
            lastImagePath: chatId => bridge.registry.getSettings(chatId).lastImagePath,
            // R2: pending serial-number selection snapshot (lazy TTL lives in commands).
            pendingSelection: chatId => bridge.registry.getSettings(chatId).pendingSelection,
            setPendingSelection: (chatId, value) => { bridge.registry.getSettings(chatId).pendingSelection = value; },
            // /session: the per-chat switchable history and the switch itself.
            switchableSessions: chatId => bridge.registry.switchableSessions(chatId),
            // T4 (#15): the run-scoped broken-session count (the retire record) so
            // the /session list can surface quarantined history.
            brokenSessionCount: () => bridge.registry.brokenSessionCount(),
            switchSession: (chatId, targetSessionId) => bridge.registry.switchSession(chatId, targetSessionId),
            // /session list previews: cold-read each retired session's first user
            // input through the persistence port (read handle, small prefix).
            sessionPersistence: bridge.deps.sessionPersistence,
            takePendingImageRef: chatId => {
                const settings = bridge.registry.getSettings(chatId);
                const ref = settings.pendingImageRef;
                if (ref !== undefined)
                    settings.pendingImageRef = undefined;
                return ref;
            },
            resolveMediaRef: (ref, chatId) => bridge.resolveMediaRef(ref, chatId),
            llmCatalog: bridge.deps.llmCatalog,
            workspaceRegistry: bridge.deps.workspaceRegistry,
            agentDefaultModel: bridge.deps.agentDefaultModel,
            agentPresets: bridge.deps.agentPresets,
            commands: bridge.deps.commands,
            connection: bridge.deps.connection,
            dshHome: bridge.deps.dshHome,
            // W1/T5: the healthcheck command renders/packs through the bridge.
            healthReport: () => bridge.buildHealthReport(),
            foregroundUsageReport: (chatId,userId) => bridge.sendForegroundUsageReport(chatId,userId),
            // T4 (P3): export takes an optional trigger reference (file-name stamp).
            exportDiagnostics: triggerRef => bridge.exportDiagnosticsPackage(triggerRef),
            // T4 (P3): command-plane failures (/retry) mint an MF- reference through
            // the bridge's single entry point (registry + trace + structured log).
            reportFailure: (chatId, stage, detail) => bridge.registerMessageFailure(chatId, stage, detail),
            // T3-board /silent: read the in-memory cache; writes sync both copies
            // (cache + durable ChatSettings field, debounced save).
            silentUntil: chatId => bridge.getSilentUntil(chatId),
            setSilentUntil: (chatId, untilMs) => bridge.setSilentUntilImpl(chatId, untilMs),
            config: { interimMessages: bridge.deps.config.interimMessages, maxImageBytes: bridge.deps.config.maxImageBytes, unknownCommand: bridge.deps.config.unknownCommand, promptStyle: bridge.deps.config.promptStyle },
        };
    }
    /** T3-board /silent: the chat's silence-window end (in-memory read cache). */
    getSilentUntil(chatId) {
        return this.silentUntil.get(chatId);
    }
    /** T3-board /silent: write BOTH copies of the silence window — the
     * in-memory hot-path cache and the durable ChatSettings.silentUntil (the
     * debounced mapping save; persistEntry drops already-expired values).
     * `undefined` clears. Survives /new (silence belongs to the chat, not the
     * session); a bare /silent clears both copies explicitly. */
    setSilentUntilImpl(chatId, untilMs) {
        if (untilMs === undefined)
            this.silentUntil.delete(chatId);
        else
            this.silentUntil.set(chatId, untilMs);
        const settings = this.registry.getSettings(chatId);
        if (untilMs === undefined) {
            if (settings.silentUntil !== undefined) {
                delete settings.silentUntil;
                this.registry.saveMappingDebounced();
            }
            return;
        }
        settings.silentUntil = untilMs;
        this.registry.saveMappingDebounced();
    }
    /** Read the chat→session mapping file (for /id and /status when no live chat). */
    async sessionIdFromMapping(chatId) {
        return this.registry.sessionIdFromMapping(chatId);
    }
    /**
     * Build the message body text: placeholders become annotated local paths
     * (images/voices/videos) and voice files are transcribed when enabled.
     */
    buildBody(text, media, chatId) {
        return this.inbound.buildBody(text, media, chatId);
    }
    /** Resolve one media ref to a text annotation with a local path. */
    resolveMediaRef(ref, chatId) {
        return this.inbound.resolveMediaRef(ref, chatId);
    }
    /** T2 (P1): the single agent.steer write point — one createUserMessage with
     * the producer-owned source kind (the session-v4 guard counts the source
     * write points; this and dispatchFollowup are the only two). Shared by the 'steer' policy and /steer.
     * Returns false when the chat has no live agent (nothing was steered). */
    steerMessage(chatId, text, options = {}) {
        const chat = this.chats.get(chatId);
        if (chat === undefined)
            return false;
        this._agreementTurnTrackers?.get(chat.agent.ctx)?.clear();
        // /steer 管理员补充指令不是群友发言：记入派发账本标为非 journal 归属
        // （source=qq-steer），宿主若为该 createUserMessage 发 user/message 事件
        // 也不能把它当成真实群消息写进 group journal；忙回合自动 steer 的入站
        // 文本由 interceptBusyTurn 显式标记为真实入站（并带可信 meta）。
        const dispatchMeta = {
            journalable: options?.journalable === true,
            source: options?.source || 'qq-steer',
        };
        this._noteGroupDispatchMeta(chatId, text, dispatchMeta);
        // 结构化来源元数据随宿主消息持久化：账本丢失、宿主事件重复投递或
        // 账本溢出时，Life 仍按这份可信 source 归属，不靠正文标记/关键词。
        chat.agent.steer(createUserMessage({
            content: [{ type: 'text', text }],
            source: this._groupDispatchSource(dispatchMeta),
        }));
        return true;
    }
    /**
     * T2 (P1): the busy-turn policy seam (inbound ctx.interceptBusyTurn).
     * Called for every non-command message AFTER all gates, only when deciding
     * what to do with it while the chat's task is running:
     * - no running turn → false (caller dispatches normally; the 0.8.1 path,
     *   byte-identical — also the path for newMessagePolicy缺省 idle traffic);
     * - 'steer' policy + plain text + non-restricted sender + autoSteerPolicy
     *   eligibility ('admin' 档缺省 = 仅管理员；'all' 档不限，T9-B 用户裁决
     *   2026-10-12) → the message is submitted into the running turn via the
     *   steerMessage kernel (consumed at the nearest step boundary, NO new turn)
     *   and a submit notice goes out;
     * - otherwise (queue policy default / media-quote-forward message /
     *   restricted group member / 不具备自动插话资格) → the 0.8.1 dispatch path
     *   (agent.followup queues it as the next turn: consumed after the current
     *   turn ends, in arrival order) plus the queue notice at most once per
     *   running turn.
     * The running check reads the agent's own lifecycle state — the same
     * authoritative signal /stop uses; chat.busy (turn/start..turn/end view)
     * can lag the host driver and is deliberately NOT consulted.
     */
    async interceptBusyTurn(chatId, text, role, nickname, plain, message) {
        const chat = this.chats.get(chatId);
        if (chat === undefined || chat.agent.status !== 'running')
            return false;
        // The restricted-member soft limit ([受限用户:仅问答]) is never widened by
        // the steer policy: restricted senders' messages queue like everyone
        // else's media. The condition mirrors the RESTRICTED_PREFIX application
        // in the inbound pipeline (group + non-admin + restrictedMemberPrefix).
        const restricted = splitChatId(chatId).kind === 'group'
            && role !== 'admin' && this.deps.config.restrictedMemberPrefix;
        // T9-B: auto-steer eligibility (user ruling 2026-10-12) — 'admin' (缺省)
        // = admins only; 'all' = anyone. Restricted members stay excluded under
        // both; /steer remains admin-only regardless of this knob; queue mode is
        // untouched.
        const autoSteerAllowed = (this.deps.config.autoSteerPolicy ?? 'admin') === 'all' || role === 'admin';
        if ((this.deps.config.newMessagePolicy ?? 'queue') === 'steer' && plain && !restricted && autoSteerAllowed) {
            // 真实入站消息被自动 steer：仍带可信传输元数据进入账本，后续若宿主流
            // 水线为它发 user/message，按真实群友轮归属；不因 steer 渠道丢失身份。
            this._noteGroupInboundMeta(chatId, text, message);
            this.steerMessage(chatId, text, { journalable: true, source: 'qq-group-inbound' });
            currentTrace()?.emit('dispatch', { ok: true, reason: TRACE_REASONS.busyTurnSteered });
            // T8/#27: the auto receipt is switchable and customizable
            // (notices.steerAccepted); the steer itself always happens.
            const steerNotice = resolveNoticeText(this.deps.config.notices?.steerAccepted, STEER_ACCEPTED_NOTICE);
            if (steerNotice !== null) {
                this.sendToChat(chatId, steerNotice, { armFollowup: false }).catch((error) => {
                    this.deps.log('debug', '插话提交提示发送失败: ' + describeError(error));
                    currentTrace()?.emit('notice', { ok: false, reason: '插话提交提示发送失败: ' + describeError(error) });
                });
            }
            return true;
        }
        await this.dispatchFollowup(chatId, text, role, nickname, message !== undefined ? { message, queued: true } : undefined);
        currentTrace()?.emit('dispatch', { ok: true, reason: TRACE_REASONS.busyTurnQueued });
        // T8/#27: the once-per-running-turn queue notice is switchable and
        // customizable (notices.queue); the queueing itself always happens and
        // the dedup (one notice per running turn) is unchanged.
        const queueNotice = resolveNoticeText(this.deps.config.notices?.queue, QUEUE_NOTICE_TEXT);
        if (queueNotice !== null && !this.queueNoticeChats.has(chatId)) {
            this.queueNoticeChats.add(chatId);
            this.sendToChat(chatId, queueNotice, { armFollowup: false }).catch((error) => {
                this.deps.log('debug', '排队提示发送失败: ' + describeError(error));
                currentTrace()?.emit('notice', { ok: false, reason: '排队提示发送失败: ' + describeError(error) });
            });
        }
        return true;
    }
    /** Expand a quote, forwarding a verified response without repeating get_msg. */
    expandQuote(messageId, verifiedData) {
        return this.inbound.expandQuote(messageId, verifiedData);
    }
    // ------------------------------------------------------------ outbound
    /** Send one message to a chat and return its message id. */
    async sendMsg(chatId, segments, options) {
        return this.outbound.sendMsg(chatId, segments, options);
    }
    /** Send qq_send_forward nodes (self-written or referenced by message id)
     * as a merged-forward message. */
    async sendForward(chatId, nodes) {
        return this.outbound.sendForward(chatId, nodes);
    }
    // ------------------------------------------------------------ inject dry-run guard
    /**
     * W1/T5: the single connection-call gate every bridge pipeline
     * (inbound/outbound/interim/typing) routes through. In inject dry-run
     * mode, WRITE actions of an injected round are intercepted at this
     * outbound action layer: counted, traced with the original text, resolved
     * with the marker message id — the real OneBot connection never sees them.
     * Attribution: (a) the synchronous chain via the inject round's ALS, (b)
     * the async agent reply via the chat→round association (injectRoundByChat,
     * independent of the trace sink), (c) recalls of already-intercepted sends
     * via the marker message id (a real OneBot id is never negative).
     */
    guardedConnectionCall(action, params, chatId) {
        const inject = this.deps.config.inject;
        if (inject === undefined || !inject.intercepting || !isWriteAction(action)) {
            return this.deps.connection.call(action, params);
        }
        const alsRound = currentInjectRound();
        if (alsRound !== undefined)
            return inject.intercept(alsRound, action, params);
        if (chatId !== undefined) {
            const round = inject.activeRoundFor(chatId);
            if (round !== undefined && this.injectRoundByChat.get(chatId) === round.traceId) {
                return inject.intercept(round, action, params);
            }
        }
        if (params.message_id === INTERCEPTED_MESSAGE_ID) {
            // Recall of an intercepted send (interim path has no chatId): count it
            // on the marker rule even without a resolvable round.
            return inject.intercept(undefined, action, params);
        }
        return this.deps.connection.call(action, params);
    }
    // ------------------------------------------------------------ health (W1/T5)
    /** The health deps the /healthcheck command renders from (resolved live). */
    healthDeps() {
        const conn = this.deps.connection;
        const transport = conn.config ?? {};
        const recorder = this.deps.config.recorder;
        const inject = this.deps.config.inject;
        return {
            mediaDir: this.deps.config.mediaDir,
            connection: { connected: this.deps.connection.connected, selfId: this.deps.connection.selfId },
            transport: { mode: String(transport.mode ?? '未知'), host: String(transport.host ?? ''), port: Number(transport.port ?? 0) },
            retryState: {
                reverseRetryAttempts: conn.reverseRetryAttempts,
                reconnectAttempts: conn.reconnectAttempts,
                selfHealing: conn.selfHealing,
            },
            dedup: {
                entries: this.inbound.dedupWindowEntries,
                // The W2-② window key rides as an optional intersection member.
                windowSeconds: this.deps.config.dedupWindowSeconds ?? 300,
            },
            writeGate: this.outbound.writeGateStats(),
            ...(recorder !== undefined
                ? { recorder: { enabled: true, redact: recorder.redact, written: recorder.getStats().written } }
                : {}),
            ...(inject !== undefined
                ? {
                    inject: {
                        enabled: true, dryRun: inject.intercepting,
                        consumed: inject.getStats().consumed, intercepted: inject.getStats().intercepted,
                        skippedHistory: inject.getStats().skippedHistory,
                    },
                }
                : {}),
            // #61: pass the live trace sink into the report (absent = trace off —
            // the report renders a visible off state instead of a silent absence).
            ...(this.deps.config.trace !== undefined ? { trace: this.deps.config.trace } : {}),
            configSnapshot: this.deps.configSnapshot?.() ?? {},
            // T4 (P3): the recent fault references for the report section.
            failureRefs: () => this.failureRefs.recent(),
            log: (level, message) => this.deps.log(level, message),
        };
    }
    /** Only a verified admin in that administrator's private chat may see current-account metering. */
    async sendForegroundUsageReport(chatId,userId) {
        const account=String(this.deps.connection?.selfId ?? '');
        const generation=this.deps.connection?.accountGeneration;
        const uid=normalizeQqUserId(userId);
        const canCommit=()=>uid !== null && chatId === 'private:'+uid &&
            Array.isArray(this.deps.policy?.adminUsers) && this.deps.policy.adminUsers.map(String).includes(uid) &&
            !this.stopping && account !== '' && this.deps.connection?.connected === true &&
            String(this.deps.connection?.selfId ?? '')===account &&
            this.deps.connection?.accountGeneration===generation;
        if (!canCommit() || !Number.isSafeInteger(generation)) return false;
        const report=this.foregroundUsage.summary({account,generation,chat:chatId});
        const n=value=>value===null?'未知':String(value);
        const text='QQ 前台逐轮观测（本私聊、本次连接代际，最近最多 512 轮）\n'+
            '样本 '+report.samples+'，可观测 '+report.observed+'，未知 '+report.unknown+'\n'+
            '输入 '+n(report.totals.uncachedInputTokens)+' · 输出 '+n(report.totals.outputTokens)+
            ' · 缓存读 '+n(report.totals.cacheReadTokens)+' · 缓存写 '+n(report.totals.cacheWriteTokens)+
            ' · 合计 '+n(report.totals.totalTokens)+' Token\n费用：未知（未核对模型路由和价格；缺失回执未估算）';
        try { const ids=await this.sendToChat(chatId,text,{armFollowup:false,expectedAccountId:account,canCommit});return Array.isArray(ids)&&ids.some(id=>typeof id==='string'&&id.length>0); }
        catch { return false; }
    }
    /** /healthcheck: render the health summary. */
    async buildHealthReport() {
        return healthReport(this.healthDeps());
    }
    /** /healthcheck export: a safe aggregate-only archive; the reference is
     * checked against recent local records, never copied into the ZIP name. */
    async exportDiagnosticsPackage(triggerRef) {
        const deps = this.healthDeps();
        return exportDiagnostics({ ...deps, triggerRef: triggerRef ?? this.failureRefs.recent(1)[0]?.ref });
    }
    // ------------------------------------------------------------ session events
    /**
     * T1 (PR port): 非插件 dispatch 的回合（后台/Web 输入，pendingTurnRoles
     * 队列为空）的回合角色判定。旧实现一律 fail-closed 为 member，管理员的
     * Web 回合也被当 member，qq_* 工具全拒；现对私聊按管理员名单判档，群聊
     * 维持 fail-closed member（群成员身份无法从宿主侧验证）。
     */
    hostTurnRole(chatId) {
        const ref = splitChatId(chatId);
        if (ref.kind !== 'private')
            return 'member';
        const admins = Array.isArray(this.deps.policy.adminUsers) ? this.deps.policy.adminUsers : [];
        return admins.map(String).includes(String(ref.target)) ? 'admin' : 'member';
    }
    onSessionEvent(session, event) {
        if (this.stopping)
            return;
        // 独立后台任务会话不在 chat 映射里；先交给 /task 执行器收集结果。
        this.asyncTasks?.onSessionEvent(session.id, event);
        const chatId = this.bySession.get(session.id);
        if (chatId === undefined) {
            // pipeline-hooks.md #20: non-QQ sessions (web/host) ride this same bus;
            // keep the early exit visible at debug without emitting any trace.
            this.deps.log('debug', 'session 事件早退：无 chat 映射（session=' + session.id + ' type=' + String(event.type) + '）');
            return;
        }
        const chat = this.chats.get(chatId);
        if (chat === undefined || chat.sessionId !== session.id)
            return;
        // Read only the cumulative Host projection at the actual turn boundaries.
        // No new model call, no identity or text in the recorded sample.
        this.foregroundUsage?.observe(chatId,{
            account: String(this.deps.connection?.selfId ?? ''),
            generation: this.deps.connection?.accountGeneration,
            connected: this.deps.connection?.connected,
            session, agent:chat.agent,
        },event);
        const trace = this.traceForChat(chatId);
        if (event.type === 'user/message') {
            // 小满 life 共享通道：仅主人私聊，记录本轮主人原文并预取 life 记忆；群聊不进入。
            this._lifeTrackUser(chatId, event);
            // T04: a host/web message in the owner session is also a new turn
            // boundary; refresh the Life-owned tool from the current channel.
            if (typeof chatId === 'string' && chatId.startsWith('private:'))
                this.syncOwnerAgreementTool(chat.agent.ctx, chatId);
            // T2-B2: a user-question-reply user message (this bridge's settled
            // answer, or a Web-side answer) means the outstanding batch is settled —
            // drop it so later plain text stops being intercepted as answers.
            const source = event.data.source;
            if (source?.kind === 'user-question-reply')
                this.activeQuestion.delete(chatId);
            return;
        }
        if (event.type === 'turn/start') {
            trace?.emit('agent', { ok: true, reason: '模型回合开始' });
            // 本机补丁：把本轮绑定到之前签发的首泡票据，并清理上一轮的中间态。
            this.streamReply?.onTurnStart(chatId, session.id, event);
            this._lifeActivateTurn(chatId);
            // T04: re-read the live Life channel/schema for the new turn.
            if (typeof chatId === 'string' && chatId.startsWith('private:'))
                this.syncOwnerAgreementTool(chat.agent.ctx, chatId);
            // B8: a new turn begins — prune the previous turn's recalled-id
            // residue (see InterimTracker.onTurnStart for the safety analysis).
            this.interim.onTurnStart(chat);
            // Freeze the running turn's initiator role from the dispatch FIFO
            // (M1-A2): turns the plugin did not dispatch (host/web input) find an
            // empty queue and fall back to the initiator-based判定（T1 PR port：
            // 私聊查管理员名单，群聊 fail-closed member）。
            // Freeze role and sender identity together at turn/start.
            // Host/Web group turns have no verified sender and remain members.
            activateTurnIdentity(chat, this.hostTurnRole(chatId));
            chat.lastActivityAt = Date.now();
            chat.busy = true;
            // T3 (P2): arm the deferred silent-wait window for this turn（每次模型
            // 输出重置；turn/end 解除；deferredTimeoutMs<=0 时为 no-op）。
            this.deferred.onTurnStart(chatId, session.id);
            return;
        }
        if (event.type === 'assistant/message') {
            // 小满 life 共享通道：收集主人私聊里小满的可见回复，回合结束后一起记入 QQ 日志。
            this._lifeTrackAssistant(chatId, event);
            // T4 (PR port 上下文尾巴)：模型输出也记进尾巴（开关开启时；沉默哨兵
            // 回合模型没公开说什么，不记）。放在 deferred 判断前——超时补发跟踪的
            // 消息同样是真实模型输出，尾巴照记。
            if (this.deps.config.chatTailsEnabled === true) {
                const tailText = event.data.message.content
                    .filter(block => block.type === 'text')
                    .map(block => block.text)
                    .join('');
                if (tailText !== '' && !isSilenceText(tailText))
                    this.tails.push(chatId, 'assistant', tailText);
            }
            // T3 (P2): a deferred-registered (timed-out) turn is muted — its text
            // messages are captured for the final补发 only（不插播 interim、不转
            // 审批/提问卡：超时后只补最终文字与终态通知）。
            if (this.deferred.onAssistantMessage(chatId, session.id, event.data.message)) {
                // 超时补发接管后不再走流式首泡/尾段，避免同一最终文本双发。
                this.streamReply?.yieldTurn(chatId, 'deferred-takeover');
                return;
            }
            // 本机补丁：主持人私聊有首泡票据时由流式交付器统一管文字，避免与 interim 双发；
            // 宿主卡片（计划/问答）仍按原路径转发。
            if (this.streamReply?.owns(chatId, session.id) === true) {
                this.relayHostCards(chatId, event.data.message.content);
                this.streamReply.onAssistantMessage(chatId, event.data.message, event.data);
                return;
            }
            this.interim.onAssistantMessage(chatId, chat, event.data.message);
            return;
        }
        if (event.type === 'turn/end') {
            this._agreementTurnTrackers?.get(chat.agent.ctx)?.clear();
            const reason = event.data.reason;
            // T4 (P3): a message-turn fault mints ONE MF- reference before any
            // consumer runs — the trace event (data.ref), the structured log line,
            // the ⚠️ notice tail and the deferred terminal text all carry the same
            // number. Normal (completed/cancelled) turns mint nothing.
            const errorRef = reason.kind === 'error'
                ? this.mintFailureRef('msg', 'agent', '模型回合出错: ' + reason.error.message, { chatId })
                : undefined;
            // T3 (P2): complete a deferred entry（补发异步进行）；true = the turn was
            // under deferred tracking — the terminal-state notice rides the补发
            // path, so the normal error notice below is suppressed（同一故障不双发）.
            const deferredTracked = this.deferred.onTurnEnd(chatId, session.id, reason, errorRef);
            const streamingOwned = this.streamReply?.onTurnEnd(chatId, session.id, event, event.data.turn) === true;
            if (!streamingOwned)
                this.interim.onTurnEnd(chatId, chat);
            if (reason.kind === 'error') {
                // T4: the ok:false agent event is emitted by mintFailureRef (with
                // data.ref) — no second event for the same decision point.
            }
            else {
                trace?.emit('agent', { ok: true, reason: '模型回合结束（' + reason.kind + '）' });
            }
            if (reason.kind === 'error') {
                const message = reason.error.message;
                // 基线语义保持：碰撞自愈原本挂在 sendErrorNotice 分支内；deferred
                // 回合的终态走补发通道，也必须自愈，故闸为 sendErrorNotice || deferredTracked。
                if ((this.deps.config.sendErrorNotice || deferredTracked)
                    && /persisted log on disk that does not match this live session|id collision/i.test(message)) {
                    void this.healSessionCollision(chatId);
                }
                if (!deferredTracked && this.deps.config.sendErrorNotice) {
                    this.sendToChat(chatId, '⚠️ 运行出错：' + message + failureRefSuffix(errorRef), { queuable: true, armFollowup: false }).catch((error) => {
                        // pipeline-hooks.md #21: the send failure used to be swallowed.
                        this.deps.log('debug', '错误通知发送失败: ' + describeError(error));
                        trace?.emit('notice', { ok: false, reason: TRACE_REASONS.noticeErrorSendFailed });
                    });
                }
            }
            // #4a: a 'blocked' turn claims the user's message then discards it in
            // the pre-step rejection — without a notice the user sees pure silence
            // and reads it as the bot ignoring them. Same fault-notice discipline
            // as the error branch above: queuable send; a deferred-tracked turn
            // keeps its single terminal notice on the补发 path instead.
            if (reason.kind === 'blocked' && !deferredTracked && this.deps.config.sendErrorNotice) {
                this.sendToChat(chatId, '⚠️ 该消息未生成回复：回合在开始处理前被系统拦截，请稍后重发。', { queuable: true, armFollowup: false }).catch((error) => {
                    this.deps.log('debug', '拦截提示发送失败: ' + describeError(error));
                    trace?.emit('notice', { ok: false, reason: TRACE_REASONS.noticeErrorSendFailed });
                });
            }
            this.stopTyping(chat);
            // 小满 life 共享通道：回合结束才落盘完整一问一答，不记录半截进度。
            this._lifeFinishTurn(chatId);
            chat.lastActivityAt = Date.now();
            chat.busy = false;
            chat.activeTurnRole = 'member';
            chat.activeTurnUserId = null;
            // T2 (P1): the turn that armed the queue notice is over — a later
            // running turn notifies again.
            this.queueNoticeChats.delete(chatId);
            this.deps.log('info', 'turn/end for ' + chatId + ': ' + event.data.reason.kind);
            // Durable: flush the session so a later restart can resume it.
            void this.deps.sessions.flush(chat.agent.session).catch((error) => {
                this.deps.log('warn', 'session flush failed: ' + String(error));
                trace?.emit('notice', { ok: false, reason: '会话落盘失败: ' + String(error) });
            });
            void this.saveMappingDebounced();
        }
    }
    /** W1: the trace scope for one chat's session events, resolved through the
     * chat-level association table; undefined when tracing is off or the chat
     * has no recorded dispatch (host-initiated turns stay untraced). */
    traceForChat(chatId) {
        const sink = this.deps.config.trace;
        if (sink === undefined || !sink.enabled)
            return undefined;
        const traceId = this.traceByChat.get(chatId);
        return traceId !== undefined ? sink.scope(traceId, chatId) : undefined;
    }
    // ------------------------------------------------------ failure references (W3/T4)
    /**
     * T4 (P3): the single fault-reference entry point. Mints one QQ-CONN-/MF-
     * number, records it in the bounded registry, emits the ok:false trace
     * event carrying `data.ref` (traceId = the chat's mapped id, or a fresh id
     * for chat-less connection faults), and writes the structured error log
     * line — every surface of the fault shares this one number. Called only on
     * fault events: normal traffic mints nothing (zero overhead).
     */
    mintFailureRef(kind, stage, detail, opts = {}) {
        const ref = this.failureRefs.mint(kind);
        const traceId = opts.chatId !== undefined ? this.traceByChat.get(opts.chatId) : undefined;
        this.failureRefs.record({ ref, kind, ts: Date.now(), stage, detail, traceId });
        const sink = this.deps.config.trace;
        if (sink !== undefined && sink.enabled) {
            sink.emit({
                traceId: traceId ?? newTraceId(sink.now()),
                chatId: opts.chatId,
                stage,
                ok: false,
                reason: detail,
                data: { ref, refKind: kind },
            });
        }
        this.deps.log('error', '故障参考号 ' + ref + ' [' + stage + ']: ' + detail);
        return ref;
    }
    /** T4: connection-fault reference entry (wired from index.ts via
     * `connection.onFailure`); the returned reference is appended to the
     * transport's own log line. */
    registerConnectionFailure(stage, detail) {
        return this.mintFailureRef('conn', 'connection', detail);
    }
    /** T4: message-fault reference entry for command-plane failures (e.g. the
     * /retry dispatch throw); the caller appends the returned reference to the
     * user-visible ⚠️ notice. */
    registerMessageFailure(chatId, stage, detail) {
        return this.mintFailureRef('msg', stage, detail, { chatId });
    }
    async onSessionFlush(session) {
        if (this.stopping)
            return;
        const chatId = this.bySession.get(session.id);
        if (chatId === undefined)
            return;
        // M1-E2: arbitrary session flushes debounce like turn/end — stop() still
        // forces the final saveMapping directly.
        this.saveMappingDebounced();
    }
    // ------------------------------------------------------------ registry facades
    /** Same-name delegations to the chat registry (D1-PR3): the command table's
     * ctx, the interim/turn event links and the outbound pipeline keep calling
     * the bridge exactly as before the split. */
    /** Get (or create) the agent for a chat. */
    ensureChat(chatId, nickname) {
        return this.registry.ensureChat(chatId, nickname);
    }
    effectiveCwd(chatId) {
        return this.registry.effectiveCwd(chatId);
    }
    resolvePresetId(chatId) {
        return this.registry.resolvePresetId(chatId);
    }
    saveMappingDebounced() {
        this.registry.saveMappingDebounced();
    }
    healSessionCollision(chatId) {
        return this.registry.healSessionCollision(chatId);
    }
    /**
     * /new: the registry disposes the agent and retires its session id so the
     * next inbound message creates a brand-new session (fresh history; the old
     * conversation stays on disk). The confirmation is sent directly through
     * the outbound pipeline since no agent is left to reply.
     */
    async resetChat(chatId, options) {
        // T4 (PR port 上下文尾巴)：只有确属用户主动 /new（withTail）且开关开启
        // 才抓尾巴——/workspace、/preset 等切档退役不带尾巴（窄化口径）。问候
        // 回合走 dispatchFollowup 的默认 source.kind 'plugin:dsh-onebot'（不冒充
        // user，评审修正②），档位降为 member（不硬编码 admin，评审修正①）。
        const withTail = options?.withTail === true && this.deps.config.chatTailsEnabled === true;
        const tail = withTail ? await this.tails.read(chatId) : [];
        await this.registry.resetChat(chatId);
        if (withTail) {
            this.tails.drop(chatId);
            // 评审修正：不裸 void——dispatchFollowup 内 await ensureChat（agent
            // 创建）可能抛错，此刻用户已收到「已开启新会话」确认；异常逃逸会成为
            // unhandled rejection 且问候回合静默丢失。捕获后 warn 可见，不静默也不崩。
            this.dispatchFollowup(chatId, buildGreetingPrompt(tail), 'member', undefined, { recordTail: false })
                .catch((error) => {
                this.deps.log('warn', '问候回合分发失败: ' + describeError(error));
            });
        }
        this.sendToChat(chatId, '✅ 已开启新会话，下一条消息将进入全新会话，旧对话历史保留在之前的会话中。').catch((error) => {
            this.deps.log('warn', 'reset notice send failed: ' + String(error));
        });
    }
    /**
     * Compose the QQ channel's scoped world for one agent: the QQ platform
     * prompt section and the qq_* tools. Registered on `agentCtx` (the agent's
     * own scope) instead of the plugin context, so Web/local sessions never see
     * the channel instructions or the media tools — they cannot (and should
     * not) push messages to QQ.
     */
    installChannelScope(agentCtx, chatId) {
        // Prepare the source/claim binding, without mounting an agreement tool.
        // If the host does not supply an exact ID/claim, capture remains null.
        if (chatId.startsWith('private:')) {
            const tracker = createQQAgreementTurnTracker();
            (this._agreementTurnTrackers ??= new WeakMap()).set(agentCtx, tracker);
            agentCtx.on('agent/inbox/inserted', payload => { tracker.inserted(payload); });
            agentCtx.on('agent/inbox/claimed', payload => { tracker.claim(payload); });
            // Releasing the Agent scope (or a bridge reload that disposes it)
            // must also drop its turn proof and agreement-tool registration.
            if (typeof agentCtx.effect === 'function') {
                agentCtx.effect(() => () => {
                    tracker.clear();
                    this._disposeOwnerAgreementTool(agentCtx);
                });
            }
            // Only this owner-private Agent may receive the Life-owned tool.
            // Registration itself conveys no authority and does not create local
            // agreement state; reconcile against the current Life channel now
            // and again on each new inbound/turn boundary.
            if (this._isOwnerLifePrivateChat(chatId)) this.syncOwnerAgreementTool(agentCtx, chatId);
        }

        // T03 P0: guard the complete DSH execution pipeline for this QQ Agent,
        // not only the qq_* tools registered below. Native tools (read/write/
        // edit/apply_patch/pwsh/job_*) are denied to members by the same live
        // identity policy; admins are revalidated on every invocation.
        agentCtx.tools.guard(createQqToolExecutionGuard({
            getTier: sessionId => this.memberToolTier(sessionId),
            getChatId: sessionId => this.chatForSession(sessionId),
        }));
        // T4 (PR port 提示词文件/记忆文件)：按 chat 类型组装附加设定（dm/group
        // 提示词文件）与记忆文本（只喂私聊），注入平台提示词段。
        agentCtx.systemPrompt.section({
            name: 'channel:dsh-onebot',
            order: 90,
            // 每次组装提示词时重新读文件/共享生活上下文：主人 QQ 私聊可拿到 life 的当前生活状态与记忆。
            text: () => {
                const { extra, memoryText } = this.prompts.build(chatId, this.deps.config);
                const base = buildPlatformPrompt(this.deps.config.restrictedMemberPrefix, extra, memoryText,
                    // 权限分档 A2 (#59): 成员档位工具权限档决定「·成员」段文案。
                    this.deps.config.permissions?.memberTools ?? 'none', this.deps.config.promptStyle ?? 'tag',
                    // 仅主人 QQ 私聊：先回一句走 qq_send_text 单独发、再继续工具（见 prompt.js）。
                    this._isOwnerLifePrivateChat(chatId));
                const life = this._lifePromptContext ? this._lifePromptContext(chatId) : '';
                return life ? base + '\n\n' + life : base;
            },
        });
        registerTools(agentCtx, this, this.deps.connection, {
            maxImageBytes: this.deps.config.maxImageBytes,
            maxVoiceBytes: this.deps.config.maxVoiceBytes,
            maxFileBytes: this.deps.config.maxFileBytes,
            promptStyle: this.deps.config.promptStyle ?? 'tag',
        }, (level, message) => this.deps.log(level, message));
        registerTaskFollowupTool(agentCtx, this);
        // T2-B1: expose ask_user_question to QQ sessions (timed variant, 300s
        // default). The host registers the tool only for preset/Web scopes, and
        // the platform prompt previously banned the call on QQ; now QQ sessions
        // get a scoped shadow whose pending/answer loop the bridge settles (B2/B3).
        registerAskUserTool(agentCtx, {
            timeoutSeconds: ASK_USER_TIMEOUT_SECONDS,
            log: (level, message) => this.deps.log(level, message),
        });
        agentCtx
            .on('user-questions/request', (request, next) => this.onForegroundQuestionRequest(request, next));
    }
    // ---- 小满 life 共享通道（主人私聊深度共享；allowlist 群只读写该群自己的隔离日志） ----
    _lifeOwnerBridge() {
        try {
            // 首选 Symbol 通道（life 与 onebot 同进程，通道对象冻结且只暴露白名单方法）。
            const channel = readQQChannel();
            if (channel && typeof channel.getPromptContext === 'function') return channel;
            return null;
        }
        catch { return null; }
    }
    /** T04: the current Life channel and its live agreement schema, never copied. */
    _ownerAgreementBinding() {
        try {
            const channel = this._lifeOwnerBridge();
            if (!channel || typeof channel.getOwnerAgreementTool !== 'function') return null;
            const configuredOwner = String(this.deps.policy?.lifeOwnerQQ ?? '').trim();
            const admins = Array.isArray(this.deps.policy?.adminUsers)
                ? this.deps.policy.adminUsers.map(String) : [];
            // Revocation (or a foreign-owner channel) removes the tool at the
            // next reconcile and never yields a usable binding.
            if (!configuredOwner || admins.includes(configuredOwner) !== true ||
                typeof channel.getOwnerId !== 'function' || channel.getOwnerId() !== configuredOwner) return null;
            const spec = channel.getOwnerAgreementTool();
            if (!spec || spec.name !== 'dafeiyu_owner_agreement' ||
                typeof spec.description !== 'string' || !spec.parameters) return null;
            return { channel, spec };
        }
        catch { return null; }
    }
    /** T04: reconcile one owner-private Agent's agreement tool with the current
     * Life channel/schema. The old exact registration is disposed before a new
     * one is mounted (the Host forbids same-scope duplicates and has no update
     * API), so a reloaded Life or changed schema never leaves the old
     * description executable on the new channel. Failures fail closed.
     */
    syncOwnerAgreementTool(agentCtx, chatId) {
        if (this.stopping === true) {
            if (this._ownerAgreementTools?.has(agentCtx)) this._disposeOwnerAgreementTool(agentCtx);
            return null;
        }
        const ownerChat = this._isOwnerLifePrivateChat(chatId);
        const existing = this._ownerAgreementTools?.get(agentCtx);
        if (!ownerChat) {
            if (existing !== undefined) this._disposeOwnerAgreementTool(agentCtx);
            return null;
        }
        if (!agentCtx || typeof agentCtx !== 'object') return null;
        try {
            if (existing !== undefined && existing.chatId !== chatId) {
                this._disposeOwnerAgreementTool(agentCtx);
            }
            const binding = this._ownerAgreementBinding();
            const configuredOwner = String(this.deps.policy?.lifeOwnerQQ ?? '').trim();
            const owned = binding !== null && typeof binding.channel.getOwnerId === 'function' &&
                binding.channel.getOwnerId() === configuredOwner;
            const current = this._ownerAgreementTools?.get(agentCtx);
            if (!owned) {
                if (current !== undefined) this._disposeOwnerAgreementTool(agentCtx);
                return null;
            }
            if (current !== undefined && current.channel === binding.channel && current.spec === binding.spec) {
                return current.dispose;
            }
            if (current !== undefined) this._disposeOwnerAgreementTool(agentCtx);
            const dispose = registerOwnerAgreementTool(agentCtx, this, binding.channel, binding.spec);
            if (typeof dispose !== 'function') return null;
            (this._ownerAgreementTools ??= new Map()).set(agentCtx, {
                chatId, channel: binding.channel, spec: binding.spec, dispose,
            });
            return dispose;
        }
        catch (error) {
            try { this.deps.log('debug', 'owner agreement tool sync failed: ' + describeError(error)); }
            catch { /* logging must not escape */ }
            return null;
        }
    }
    _disposeOwnerAgreementTool(agentCtx) {
        const tools = this._ownerAgreementTools;
        if (tools === undefined || agentCtx === undefined || agentCtx === null) return;
        const entry = tools.get(agentCtx);
        if (entry === undefined) return;
        tools.delete(agentCtx);
        try { entry.dispose?.(); }
        catch { /* the host scope may already be disposed */ }
    }
    _disposeAllOwnerAgreementTools() {
        const tools = this._ownerAgreementTools;
        if (tools === undefined) return;
        for (const agentCtx of [...tools.keys()]) this._disposeOwnerAgreementTool(agentCtx);
        tools.clear();
    }
    _maybeCancelByCorrection(event) {
        return applyExplicitCorrectionCancel({
            event,
            selfId: this.deps.connection?.selfId ?? this.deps.config?.botQQ ?? '',
            adminUsers: this.deps.policy?.adminUsers ?? [],
            chats: this.chats,
            buildChatId,
            stopDeferredTracking: chatId => this.deferred?.cancelChat?.(chatId),
            abandonForegroundWaits: chatId => this.abandonForegroundWaits?.(chatId),
            log: (level, message) => this.deps.log(level, message),
        });
    }
    _captureCurrentTurn(agent, forTask) {
        if (!agent || agent.status !== 'running') return null;
        const captured = this._agreementTurnTrackers?.get(agent.ctx)?.capture({ forTask });
        return captured?.() === true ? Object.assign(() => agent.status === 'running' && captured() === true, captured) : null;
    }
    captureTrustedAdminTurn(agent) {
        return this._captureCurrentTurn(agent, true);
    }
    // Life ownership is checked separately by invokeOwnerAgreement.
    captureAgreementOwnerTurn(agent) {
        return this._captureCurrentTurn(agent, false);
    }
    invokeOwnerAgreement(args, agent, channel, spec) {
        try {
            const current = this._lifeOwnerBridge();
            // A registered tool is bound to the exact Life channel/schema it was
            // built from. After a Life reload the old tool must fail closed, not
            // apply its stale description or cached schema to the new Life.
            if (!agent || agent.status !== 'running' || !channel ||
                current !== channel) {
                return { ok: false, reason: 'owner-agreement-context-unavailable' };
            }
            if (spec !== undefined) {
                const liveSpec = typeof channel.getOwnerAgreementTool === 'function'
                    ? channel.getOwnerAgreementTool() : null;
                if (liveSpec !== spec) {
                    return { ok: false, reason: 'owner-agreement-context-unavailable' };
                }
            }
            const chatId = this.chatForSession(String(agent.session?.id ?? ''));
            const configuredOwner = String(this.deps.policy?.lifeOwnerQQ ?? '').trim();
            if (!this._isOwnerLifePrivateChat(chatId) || typeof channel.getOwnerId !== 'function' ||
                channel.getOwnerId() !== configuredOwner) {
                return { ok: false, reason: 'owner-agreement-context-unavailable' };
            }
            const ownerTurn = this.captureAgreementOwnerTurn(agent);
            if (!ownerTurn || ownerTurn() !== true) {
                return { ok: false, reason: 'owner-agreement-context-unavailable' };
            }
            // Final live boundary re-check: the turn proof is bound to the Life
            // generation captured at dispatch, so a reload mid-turn rejects it.
            if (this._lifeOwnerBridge() !== channel || ownerTurn() !== true) {
                return { ok: false, reason: 'owner-agreement-context-unavailable' };
            }
            return channel.applyOwnerAgreement(args, ownerTurn);
        } catch {
            return { ok: false, reason: 'owner-agreement-context-unavailable' };
        }
    }
    _isOwnerLifePrivateChat(chatId) {
        const configuredOwner = String(this.deps.policy?.lifeOwnerQQ ?? '').trim();
        // A revoked lifeOwnerQQ (removed from adminUsers) is no longer an owner for
        // prompt context / private tracking either, matching canCommit and agreement tool.
        if (!resolveLifeOwnerId(configuredOwner, this.deps.policy?.adminUsers)) return false;
        return isConfiguredLifeOwnerChat(chatId, configuredOwner);
    }
    _isLifeTrackedChat(chatId) {
        if (this._isOwnerLifePrivateChat(chatId)) return true;
        // 群聊是否允许已由 onebot 的 groupPolicy/allowlist 在入站前硬门控；这里只接真正进入 agent 的群回合。
        return typeof chatId === 'string' && chatId.startsWith('group:');
    }
    _lifePromptContext(chatId) {
        if (!this._isLifeTrackedChat(chatId)) return '';
        const active = this._lifeActiveTurns?.get(chatId);
        const pending = this._lifePendingTurns?.get(chatId)?.[0];
        const state = active ?? pending;
        const args = { chatId, turnId: state?.turnId };
        // 群聊两条上下文路径共享同一个 20 轮联合边界：QQ 内存时间线先占满它
        // 最近覆盖的轮次；只有它没满、且未碰到空档/时长/字数边界时，Life 才
        // 用本群持久 journal 里更早的干净轮次补齐剩余名额，并按消息身份排除
        // 重叠行；不把两路各自 20 轮叠在一起，也不跨群/跨私聊取数。
        // 重启后 buffer 为空时，兜底读取使用与内存时间线相同的 now/maxAge/gap
        // 边界（当前轮窗口同样计入 20 轮硬上限），陈旧或断档历史不得回流。
        if (typeof chatId === 'string' && chatId.startsWith('group:') && this.groupTopics) {
            const opts = this.groupTopicOptions();
            if (opts.enabled) {
                const nowMs = Date.now();
                const defaults = GROUP_TOPIC_DEFAULTS && typeof GROUP_TOPIC_DEFAULTS === 'object' ? GROUP_TOPIC_DEFAULTS : {};
                const hardMaxRounds = Number.isFinite(Number(defaults.maxRounds)) && Number(defaults.maxRounds) > 0
                    ? Math.min(20, Math.floor(Number(defaults.maxRounds)))
                    : 20;
                const optRounds = Number(opts.maxRounds ?? defaults.maxRounds);
                const maxRounds = Number.isFinite(optRounds) && optRounds > 0
                    ? Math.min(hardMaxRounds, Math.max(1, Math.floor(optRounds)))
                    : hardMaxRounds;
                const gapMinutes = Math.max(0, Number(opts.gapMinutes ?? defaults.gapMinutes ?? 10) || 0);
                const maxAgeMinutes = Math.max(0, Number(opts.maxAgeMinutes ?? defaults.maxAgeMinutes ?? 180) || 0);
                args.maxChars = Math.max(650, Number(opts.maxChars ?? defaults.maxChars ?? 3000) || 3000);
                const full = this.groupTopics.windowInfo(chatId, { nowMs }, opts);
                if (full === null) {
                    args.maxTurns = maxRounds;
                    args.beforeAtMs = nowMs + 1;
                    args.gapMinutes = gapMinutes;
                    if (maxAgeMinutes > 0)
                        args.minAtMs = nowMs - maxAgeMinutes * 60_000;
                }
                else {
                    if (full.boundary !== null)
                        return '';
                    const remaining = Math.max(0, maxRounds - full.roundCount);
                    if (remaining <= 0)
                        return '';
                    args.maxTurns = remaining;
                    args.excludeMessageIds = full.entries.map(entry => String(entry.messageId ?? '')).filter(Boolean);
                    const oldest = full.entries[0];
                    if (oldest !== undefined) {
                        args.beforeAtMs = oldest.atMs;
                    }
                    else {
                        args.beforeAtMs = nowMs + 1;
                    }
                    args.gapMinutes = gapMinutes;
                    if (maxAgeMinutes > 0)
                        args.minAtMs = nowMs - maxAgeMinutes * 60_000;
                }
            }
        }
        try { return String(this._lifeOwnerBridge()?.getPromptContext(args) || ''); }
        catch (error) { this.deps.log('debug', 'life prompt context failed: ' + describeError(error)); return ''; }
    }
    /** 记录刚派发群消息的可信传输元数据（仅内存、随派发消费；不写入持久层）。 */
    _noteGroupInboundMeta(chatId, finalText, message) {
        if (typeof chatId !== 'string' || !chatId.startsWith('group:') || !message || typeof message !== 'object')
            return;
        if (message.kind !== undefined && message.kind !== 'group')
            return;
        const rawId = message.messageId;
        const messageId = rawId === undefined || rawId === null ? '' : String(rawId).trim();
        if (messageId === '')
            return;
        const map = (this._groupInboundMeta ??= new Map());
        const queue = map.get(chatId) ?? [];
        queue.push({ messageId, text: String(finalText ?? ''), senderId: String(message.senderId ?? ''), source: 'qq-group-inbound', at: Date.now() });
        while (queue.length > 8)
            queue.shift();
        map.set(chatId, queue);
    }
    _takeGroupInboundMeta(chatId, finalText) {
        const map = this._groupInboundMeta;
        if (!map)
            return null;
        const queue = map.get(chatId);
        if (!Array.isArray(queue))
            return null;
        const index = queue.findIndex(item => item.text === String(finalText ?? ''));
        if (index < 0)
            return null;
        const [item] = queue.splice(index, 1);
        if (queue.length === 0)
            map.delete(chatId);
        return item;
    }
    /** 构造宿主消息 source：kind 维持既有插件归属，qqDispatch 是随会话事件
     *  持久化的结构化派发归属（非正文标记，用户正文无法改写它）。 */
    _groupDispatchSource(meta = {}) {
        return {
            kind: 'plugin:dsh-onebot',
            qqDispatch: {
                journalable: meta?.journalable !== false,
                source: String(meta?.source || 'qq-group-inbound'),
            },
        };
    }
    /** 从宿主消息 source 读取结构化派发归属；只信任本插件的 plugin source。 */
    _groupDispatchMetaFromSource(source) {
        if (source === null || typeof source !== 'object' || source.kind !== 'plugin:dsh-onebot')
            return null;
        const raw = source.qqDispatch;
        if (raw === null || typeof raw !== 'object')
            return null;
        const journalable = raw.journalable === true;
        const rawSource = typeof raw.source === 'string' ? raw.source : '';
        const normalizedSource = journalable
            ? 'qq-group-inbound'
            : (rawSource === 'qq-steer' || rawSource === 'qq-bystander-review' || rawSource === 'internal-prompt'
                ? rawSource : 'internal-prompt');
        return { journalable, source: normalizedSource };
    }
    /** 派发账本：内存态、按 exact final 文本消费；记录本次派发的 journal 归属。 */
    _noteGroupDispatchMeta(chatId, finalText, meta = {}) {
        if (typeof chatId !== 'string' || !chatId.startsWith('group:'))
            return;
        const map = (this._groupDispatchMeta ??= new Map());
        const queue = map.get(chatId) ?? [];
        queue.push({
            text: String(finalText ?? ''),
            journalable: meta?.journalable !== false,
            source: String(meta?.source || 'qq-group-inbound'),
            at: Date.now(),
        });
        while (queue.length > 8)
            queue.shift();
        map.set(chatId, queue);
    }
    _takeGroupDispatchMeta(chatId, finalText) {
        const map = this._groupDispatchMeta;
        if (!map)
            return null;
        const queue = map.get(chatId);
        if (!Array.isArray(queue))
            return null;
        const index = queue.findIndex(item => item.text === String(finalText ?? ''));
        if (index < 0)
            return null;
        const [item] = queue.splice(index, 1);
        if (queue.length === 0)
            map.delete(chatId);
        return item;
    }
    /** 内部合成群文本的兜底签名（重启后派发账本丢失时仍不当作真实群友轮）。 */
    _internalSyntheticGroupSource(text) {
        const raw = String(text ?? '');
        const stripped = raw.replace(/^【当前目标】[^\n]*\n/, '');
        if (stripped.startsWith('[旁观回顾]')
            || stripped.startsWith('这是这个群里最近没人 @ 你时大家说的话，你没有被点名，只是旁听。')
            || stripped.includes('<user_message qq="" nickname="群聊旁听">')
            || stripped.includes('<user_message qq="" nickname="群聊旁听" '))
            return 'qq-bystander-review';
        if (stripped.startsWith('（刚开了一个新会话'))
            return 'internal-prompt';
        return '';
    }
    /** 从真实入站 final 框架元数据取当前群消息的 QQ message_id（跳过话题回溯虚拟信封）。 */
    _qqGroupMidFromText(text) {
        const re = /<user_message\b([^>]*)>([\s\S]*?)<\/user_message>/gi;
        const raw = String(text ?? '');
        let mid = '';
        let sawTagEnvelope = false;
        let match;
        while ((match = re.exec(raw)) !== null) {
            const attrs = match[1];
            if (/nickname=["']群聊话题回溯["']/i.test(attrs))
                continue;
            sawTagEnvelope = true;
            const id = /\bmid=["']([^"']*)["']/i.exec(attrs);
            if (id && id[1].trim() !== '')
                mid = id[1].trim();
            break;
        }
        if (sawTagEnvelope)
            return mid;
        // promptStyle=plain：只认顶格（未缩进）的框架群抬头末尾「，这条编号 <mid>：」。
        const plainRe = /^\d{2}:\d{2} [^（\n]{1,40}（QQ \d{1,20}(?:，(?:成员|管理员)(?:，只回答问题)?)?）在群里(?:说|@了你)(?:，这条编号 ([^\s：，]{1,40}))?：$/gm;
        while ((match = plainRe.exec(raw)) !== null) {
            if (match[1] && match[1].trim() !== '') {
                mid = match[1].trim();
                break;
            }
        }
        return mid;
    }
    _lifeTrackUser(chatId, event) {
        if (!this._isLifeTrackedChat(chatId)) return;
        const data = event?.data ?? {};
        const kind = data.source?.kind;
        if (kind !== 'plugin:dsh-onebot' && kind !== 'user') return;
        const content = Array.isArray(data.content) ? data.content : (Array.isArray(data.message?.content) ? data.message.content : []);
        const text = content.filter(block => block?.type === 'text').map(block => String(block.text ?? '')).join('\n').trim();
        if (!text) return;
        if (!this._lifePendingTurns) this._lifePendingTurns = new Map();
        if (!this._lifeActiveTurns) this._lifeActiveTurns = new Map();
        const messageId = String(data.id ?? data.message?.id ?? '');
        const turnId = messageId || 'qq-turn-' + String((this._lifeTurnSequence = (this._lifeTurnSequence ?? 0) + 1));
        const isGroup = typeof chatId === 'string' && chatId.startsWith('group:');
        // 统一可信传输归属：优先读取宿主消息 source 上的结构化派发元数据
        // （随会话事件持久化，热重载/重复投递/账本溢出仍可靠）；其次回退既有
        // 派发账本。只有 plugin:dsh-onebot 派发且未标成内部轮（旁观回顾/问候/
        // steer）的文本才按真实群友入站记录；host user 来源（Web/本地会话）
        // 不属于 QQ 群入站，绝不从字面信封/抬头解析 message_id。
        const sourceDispatchMeta = isGroup && kind === 'plugin:dsh-onebot'
            ? this._groupDispatchMetaFromSource(data.source) : null;
        const ledgerDispatchMeta = isGroup && kind === 'plugin:dsh-onebot'
            ? this._takeGroupDispatchMeta(chatId, text) : null;
        const dispatchMeta = sourceDispatchMeta ?? ledgerDispatchMeta;
        let journalable = true;
        let turnSource = '';
        let qqMessageId = '';
        if (isGroup) {
            if (kind === 'user') {
                journalable = true;
                turnSource = 'host-user';
                qqMessageId = '';
            }
            else {
                const syntheticSource = this._internalSyntheticGroupSource(text);
                const internalSource = dispatchMeta !== null && dispatchMeta.journalable === false
                    ? String(dispatchMeta.source || 'internal-prompt')
                    : syntheticSource;
                if (internalSource !== '') {
                    journalable = false;
                    turnSource = internalSource;
                    qqMessageId = '';
                }
                else {
                    journalable = true;
                    // 优先使用派发时携带的可信传输元数据；没有时（/retry、账本溢出/
                    // 重启后重放、宿主改写文本）只从框架写入的信封/抬头读取：入站已
                    // 转义用户正文的尖括号，正文里的伪装标签不能伪造这一层身份。
                    const trustedMeta = this._takeGroupInboundMeta(chatId, text);
                    turnSource = dispatchMeta?.source || 'qq-group-inbound';
                    qqMessageId = trustedMeta?.messageId || this._qqGroupMidFromText(text);
                }
            }
        }
        let roundKey = '';
        if (isGroup && journalable && qqMessageId !== '' && typeof this.groupTopics?.roundKeyForMessage === 'function') {
            try { roundKey = this.groupTopics.roundKeyForMessage(chatId, qqMessageId, this.groupTopicOptions()); }
            catch { /* non-fatal: fall back to message/turn identity */ }
        }
        const state = {
            turnId, userText: text, messageId, at: Date.now(), replyParts: [], replyIds: new Set(),
            qqMessageId, source: isGroup ? turnSource : '', journalable: isGroup ? journalable : true, roundKey,
        };
        const queue = this._lifePendingTurns.get(chatId) ?? [];
        if (this._lifeActiveTurns.has(chatId) || this.chats.get(chatId)?.busy !== true) {
            queue.push(state);
            this._lifePendingTurns.set(chatId, queue);
        } else {
            this._lifeActiveTurns.set(chatId, state);
        }
        const bridge = this._lifeOwnerBridge();
        const prepare = typeof bridge?.prepareTurn === 'function'
            ? () => bridge.prepareTurn({ chatId, text, turnId })
            : (this._isOwnerLifePrivateChat(chatId) && typeof bridge?.prepareOwnerTurn === 'function'
                ? () => bridge.prepareOwnerTurn({ chatId, text, turnId }) : null);
        if (prepare) {
            void Promise.resolve().then(prepare).catch(error => this.deps.log('debug', 'life prepare recall failed: ' + describeError(error)));
        }
    }
    _lifeActivateTurn(chatId) {
        if (!this._isLifeTrackedChat(chatId) || this._lifeActiveTurns?.has(chatId)) return;
        const queue = this._lifePendingTurns?.get(chatId);
        const state = queue?.shift();
        if (queue && queue.length === 0) this._lifePendingTurns.delete(chatId);
        if (state) this._lifeActiveTurns.set(chatId, state);
    }
    _lifeTrackAssistant(chatId, event) {
        if (!this._isLifeTrackedChat(chatId)) return;
        const content = event?.data?.message?.content ?? [];
        const text = content.filter(block => block?.type === 'text').map(block => String(block.text ?? '')).join('\n').trim();
        if (!text || isSilenceText(text)) return;
        const state = this._lifeActiveTurns?.get(chatId);
        if (!state) return;
        // 同一条 assistant 事件重放按消息身份去重；没有身份时保留每一泡，
        // 不用文本相等去重（允许小满连发两条一样的短气泡）。
        const replyId = String(event?.data?.message?.id ?? '');
        if (replyId !== '') {
            if (!(state.replyIds instanceof Set)) state.replyIds = new Set();
            if (state.replyIds.has(replyId)) return;
            state.replyIds.add(replyId);
        }
        state.replyParts.push(text);
    }
    _lifeFinishTurn(chatId) {
        if (!this._isLifeTrackedChat(chatId)) return;
        const state = this._lifeActiveTurns?.get(chatId);
        if (!state) return;
        this._lifeActiveTurns.delete(chatId);
        if (!state.userText || state.journalable === false) return;
        const bridge = this._lifeOwnerBridge();
        const isGroup = typeof chatId === 'string' && chatId.startsWith('group:');
        const input = {
            chatId,
            messageId: isGroup ? (state.qqMessageId || '') : (state.messageId || ''),
            userText: state.userText,
            assistantText: state.replyParts.join('\n').trim(), at: state.at,
        };
        if (isGroup) {
            input.source = state.source || 'qq-group-inbound';
            if (state.roundKey) input.roundKey = state.roundKey;
        }
        const record = typeof bridge?.recordTurn === 'function' ? () => bridge.recordTurn(input) : (this._isOwnerLifePrivateChat(chatId) && typeof bridge?.recordOwnerTurn === 'function' ? () => bridge.recordOwnerTurn(input) : null);
        if (!record) return;
        void Promise.resolve().then(record).catch(error => this.deps.log('debug', 'life record QQ turn failed: ' + describeError(error)));
    }
    // ------------------------------------------------------------ typing
    /**
     * 群聊 @ 表情回执：在触发回合的那条消息上贴一个表情（NapCat/SnowLuma 的
     * set_msg_emoji_like 扩展 action），补 QQ 群聊没有「正在输入」指示的空缺。
     * 门控与失败路径与 startTyping 对称：
     * - reactionOnMention 关（默认）→ 不做任何事（零行为差异）；
     * - 消息 id 非数字（理论上不会）→ 跳过；
     * - 实现不支持该 action（其他 OneBot 实现）→ 连接层报错，best-effort
     *   静默降级（debug 日志），绝不影响回复管线。
     */
    sendReactionReceipt(chatId, messageId) {
        const config = this.deps.config;
        if (config.reactionOnMention !== true)
            return;
        const id = Number(messageId);
        if (!Number.isFinite(id))
            return;
        void this.guardedConnectionCall('set_msg_emoji_like', {
            message_id: id,
            emoji_id: String(config.reactionEmoji ?? 178),
        }, chatId).catch((error) => {
            this.deps.log('debug', '表情回执失败（set_msg_emoji_like 不受支持或连接不可用）: ' + describeError(error));
        });
    }
    /** Start the NapCat typing indicator (private chats only). */
    startTyping(chat) {
        const ref = splitChatId(chat.chatId);
        if (ref.kind !== 'private')
            return;
        this.stopTyping(chat);
        const pulse = () => {
            if (this.stopping)
                return;
            void this.guardedConnectionCall('set_input_status', {
                user_id: Number(ref.target),
                event_type: 1,
            }, chat.chatId).catch(() => undefined);
        };
        pulse();
        chat.typingTimer = setInterval(pulse, 5_000).unref();
    }
    /** Stop the typing indicator. */
    stopTyping(chat) {
        if (chat.typingTimer !== undefined) {
            clearInterval(chat.typingTimer);
            chat.typingTimer = undefined;
        }
        const ref = splitChatId(chat.chatId);
        if (ref.kind !== 'private')
            return;
        void this.guardedConnectionCall('set_input_status', {
            user_id: Number(ref.target),
            event_type: 0,
        }, chat.chatId).catch(() => undefined);
    }
}
export { OneBotNotConnectedError, OneBotActionError } from './connection.js';
