/**
 * dsh-onebot — 配置定义/校验元数据唯一来源（无宿主依赖，可在宿主与测试侧直接导入）。
 *
 * 从 lib/settings-remote.js 抽出：SCHEMA_DEFAULTS 默认值与各键类型/范围/分组清单
 * 同时供 lib/index.js（Config schema 默认值）与 lib/settings-remote.js（快照合并、
 * patch 校验、设置页分组）引用，避免两处默认值/键清单漂移。
 * 本模块只含纯常量，不导入 node:*、宿主服务、浏览器 UI 或同包其他模块。
 */
/** 设置页 UI 六组 71 键（T5：键表对齐贡献者 0.9.19 版——connection 14 /
 *  permissions 15 / behavior 10 / session 5 / media 15 / diagnostics 7；T6 media
 *  组尾增 gifFramesEnabled、T7 behavior 组尾增 inboxQueueEnabled/
 *  inboxQueueDelayMs、T11 组尾增 sidebarEntryEnabled、T24 behavior 组尾增
 *  titleSyncEnabled；0.10.0 重排：connection 6 键（通道配置）、
 *  workspacePath/groupWorkspacePath/forceSessionId/dmPromptFile/groupPromptFile
 *  归 session（6→10）、allowPrivateHosts 归 media（17）、ignoreSelf/
 *  sidebarEntryEnabled 归 behavior（12→14）；与
 *  src/index.ts Config schema 一一对应，未入库功能的键
 *  先行进表、schema 定义随后批接上，见 PENDING_SCHEMA_KEYS）。T1 四组 29 键
 *  仍为前四组前缀，旧面板（lib/client.js 手写真相源，T8 重写）继续可渲染。
 *  分组沿用 W6 取舍：diagnostics 组 = 观测/调试面开关；session/media 两组来自
 *  贡献者键表（T4 提示词/记忆文件、T5 媒体限额键的 UI 归属）。gifFramesEnabled
 *  为本仓 T6 批次自有开关（贡献者无对应键），归入 media 组。 */
export const SETTINGS_GROUPS = {
    // 0.10.0 重排（用户裁定方案 A）：连接=通道配置 6 键；工作区/强制会话/提示词文件
    // 归 session；allowPrivateHosts 归 media；ignoreSelf/sidebarEntryEnabled 归 behavior。
    connection: ['mode', 'host', 'port', 'url', 'accessToken', 'botQQ'],
    permissions: ['requireMention', 'memberTools', 'adminUsers', 'dmPolicy', 'groupPolicy', 'allowAllUsers', 'allowFrom', 'groupAllowFrom', 'wakeNamesAdmin', 'wakeNamesMember', 'replyCountsAsMention', 'atAllCountsAsMention', 'reactionOnMention', 'reactionEmoji', 'faceStyle', 'pokeEnabled', 'restrictedMemberPrefix', 'sensitivePatterns', 'napcatApiAllow', 'napcatApiFileRoots'],
    behavior: ['interimMessages', 'interimRecall', 'interimRecallMs', 'sendErrorNotice', 'unknownCommand', 'rateLimitPerMinute', 'newMessagePolicy', 'autoSteerPolicy', 'deferredTimeoutMs', 'inboxQueueEnabled', 'inboxQueueDelayMs', 'inboxQueueMaxWaitMs', 'titleSyncEnabled', 'ignoreSelf', 'sidebarEntryEnabled'],
    // #58 群聊旁观：默认全关/空（enabled=false 时其余四键零行为）。
    bystander: ['bystanderEnabled', 'bystanderCapacity', 'bystanderCooldownMinutes', 'bystanderDailyLimit', 'bystanderTopics', 'bystanderHighTopics', 'bystanderInterestOnly', 'bystanderHourlyHighLimit', 'bystanderHourlyNormalLimit'],
    session: ['newSessionGreeting', 'firstMessageAsUser', 'memoryFilesEnabled', 'memoryFiles', 'agentPreset', 'asyncTaskAgentPreset', 'workspacePath', 'groupWorkspacePath', 'forceSessionId', 'dmPromptFile', 'groupPromptFile', 'startupResumeEnabled', 'promptStyle'],
    media: ['sttEnabled', 'sttEngine', 'sttCommand', 'sttArgs', 'sttModel', 'textImageEnabled', 'textImageThreshold', 'cardFooter', 'fontFiles', 'fontFamilies', 'outboundImageMaxBytes', 'maxVoiceBytes', 'maxFileBytes', 'inboundImageMaxPx', 'inboundFileMaxBytes', 'gifFramesEnabled', 'allowPrivateHosts'],
    diagnostics: ['actionAuditEnabled', 'traceEnabled', 'recordInbound', 'inboxRedact', 'injectEnabled', 'injectDryRun', 'logLevel'],
};
/** schema 默认值（摘自 src/index.ts Config schema 默认值），快照生效值的底层。
 *  T5：默认值翻转 10 处（用户裁定①，含安全面项 allowPrivateHosts/injectEnabled/
 *  injectDryRun）+ 键表扩到 66 键（贡献者 0.9.19 批次）。其中 injectEnabled/
 *  injectDryRun 已改回默认关 + 干跑（注入通道仅调试用，见 src/inject.ts 头注释）。
 *  与贡献者取值的偏差（本仓已拍板事实优先）：dmPromptFile/groupPromptFile 默认
 *  ''（T4 拍板默认关，贡献者为 ~/.dsh 路径）、memoryFilesEnabled 默认 false
 *  （同 T4，贡献者 true）、notices 无 newSession 键（我们 schema 无该键）。 */
export const SCHEMA_DEFAULTS = {
    mode: 'forward',
    host: '127.0.0.1',
    port: 8643,
    url: 'ws://127.0.0.1:3001',
    accessToken: '',
    botQQ: '',
    // W7：会话默认工作区路径（schema 默认 ''，src/index.ts:287——留空 = 宿主进程 cwd）。
    workspacePath: '',
    // T3：群聊会话默认工作区路径（schema 默认 ''，留空 = 跟随 workspacePath）。
    groupWorkspacePath: '',
    // PENDING（未入库功能键）：强制会话 id（schema 定义后批接上；贡献者组内列出但缺默认，此处补 ''）。
    forceSessionId: '',
    // PENDING：私聊/群聊提示词文件（贡献者默认 ~/.dsh 路径；本仓 T4 拍板默认关 = ''）。
    dmPromptFile: '',
    groupPromptFile: '',
    // T5 翻转：下载 SSRF 防护逃生门（原 false）。
    allowPrivateHosts: true,
    ignoreSelf: true,
    // T11：DSH 首页左侧边栏「QQ 机器人」入口开关（用户裁定默认开；客户端按
    // 当前快照条件注册，false 时侧边栏入口与配对 main 面板 slot 均不注册）。
    sidebarEntryEnabled: true,
    requireMention: true,
    // A2 (#59)：成员档位工具权限默认关（fail-closed，与 schema 默认一致）。
    memberTools: 'none',
    // #58 群聊旁观（默认关；与 schema 默认逐项一致）。
    bystanderEnabled: false,
    bystanderCapacity: 50,
    bystanderHighTopics: [],
    bystanderInterestOnly: false,
    bystanderCooldownMinutes: 45,
    bystanderDailyLimit: 20,
    bystanderHourlyHighLimit: 0,
    bystanderHourlyNormalLimit: 0,
    bystanderTopics: [],
    adminUsers: [],
    dmPolicy: 'open',
    groupPolicy: 'open',
    allowAllUsers: false,
    allowFrom: [],
    groupAllowFrom: [],
    wakeNamesAdmin: [],
    wakeNamesMember: [],
    replyCountsAsMention: false,
    atAllCountsAsMention: false,
    // 群聊 @ 表情回执（默认关；仅 NapCat/SnowLuma 支持 set_msg_emoji_like）。
    reactionOnMention: false,
    reactionEmoji: 178,
    // T6 转正：@ 消息样式（name=显示名字，emoji=仅表情）。
    faceStyle: 'name',
    // T6 (PR port GIF 分帧)：开关默认 false，关闭时不装依赖也不触碰 FS（上游等价）。
    gifFramesEnabled: false,
    pokeEnabled: true,
    restrictedMemberPrefix: true,
    sensitivePatterns: [],
    // qq_napcat_api 放行规则：白名单缺省 = 原先写死的 15 个（与 src/napcat-api.ts
    // DEFAULT_NAPCAT_API_ALLOW 逐项同序）；本机文件放行目录缺省空 = 不检查。
    napcatApiAllow: ['get_group_member_list', 'get_group_member_info', 'get_stranger_info', 'get_forward_msg', 'get_record', 'get_file', 'upload_group_file', 'upload_private_file', 'get_group_root_files', 'get_group_files_by_folder', 'get_group_file_url', 'get_private_file_url', 'ocr_image', 'get_ai_characters', 'send_group_ai_record'],
    napcatApiFileRoots: [],
    interimMessages: true,
    interimRecall: false,
    interimRecallMs: 90_000,
    sendErrorNotice: false,
    unknownCommand: 'intercept',
    rateLimitPerMinute: 30,
    // T2 (P1)：任务运行中的新消息处理策略（steer=插话默认；queue=排队）。
    newMessagePolicy: 'steer',
    // T9-B (用户裁决 2026-10-12)：自动插话资格档位（admin=仅管理员默认；all=不限）。
    autoSteerPolicy: 'admin',
    // T3 (P2)：等待模型回复超时阈值（毫秒；0=关闭超时补发）。
    deferredTimeoutMs: 600_000,
    // T7 (PR port 入站连发合并)：开关默认关（关侧与上游逐字节等价）；合并窗口
    // 600ms（首条起最多 3000ms 封顶，常量在 src/inbound-queue.ts）。
    inboxQueueEnabled: false,
    inboxQueueDelayMs: 600,
    inboxQueueMaxWaitMs: 3000,
    // T24 (PR port 会话标题同步)：开关默认关（裁定口径；钉住态标题永不覆盖）。
    titleSyncEnabled: false,
    // PENDING：新会话欢迎语/首条消息按用户身份发送。
    newSessionGreeting: true,
    firstMessageAsUser: true,
    // #61 建议 2：启动恢复会话开关（默认开 = 既有启动 resume 行为，零变化）。
    startupResumeEnabled: true,
    // 入站消息格式（默认 tag = 既有 <user_message> 写法，逐字节不变；plain = 自然语言）。
    promptStyle: 'tag',
    // T4：会话记忆文件（本仓 T4 拍板默认关；贡献者 true）。
    memoryFilesEnabled: false,
    memoryFiles: [],
    agentPreset: '',
    asyncTaskAgentPreset: '',
    sttEnabled: true,
    sttEngine: 'auto',
    sttCommand: '',
    sttArgs: [],
    sttModel: 'small',
    // PENDING：正文渲染文字图卡片开关（textImageThreshold 已翻转，开关键后批接上）。
    textImageEnabled: true,
    // T5 翻转：正文超 350 字符（原 150）渲染文字图卡片。
    textImageThreshold: 350,
    // T5 翻转：文字图卡片页脚品牌文字（原 'dsh'）。
    cardFooter: 'OneBot',
    fontFiles: [],
    fontFamilies: [],
    // 媒体限额（与 src/media.ts 常量及 schema 默认一致）。
    outboundImageMaxBytes: 8 * 1024 * 1024,
    maxVoiceBytes: 15 * 1024 * 1024,
    maxFileBytes: 20 * 1024 * 1024,
    inboundImageMaxPx: 2048,
    inboundFileMaxBytes: 20 * 1024 * 1024,
    chatIdleEvictDays: 7,
    // W6：W1/W2 可观测/调试布尔键 + T5 翻转（inboxRedact）；注入通道默认关 + 干跑。
    actionAuditEnabled: true,
    traceEnabled: false,
    recordInbound: false,
    inboxRedact: true,
    injectEnabled: false,
    injectDryRun: true,
    logLevel: 'info',
    // 通知开关（schema 默认全 true；单独校验通道见 validatePatch）。
    notices: { steerAccepted: true, queue: true, answerAccepted: true, deferredTimeout: true, rateLimited: true },
};
/** notices 对象的合法子键（我们 schema 无贡献者的 newSession，故 5 键）。 */
export const NOTICE_KEYS = ['steerAccepted', 'queue', 'answerAccepted', 'deferredTimeout', 'rateLimited'];
/** T7 键表先行、schema 定义后批接上的键（T7 落地前，完整性测试豁免）。
 *  faceStyle 已随 T6 官方表情名表批次转正（src/index.ts schema 已定义）。 */
export const PENDING_SCHEMA_KEYS = ['forceSessionId', 'newSessionGreeting', 'firstMessageAsUser', 'textImageEnabled'];
/** 快照返回侧脱敏的键（T1 §3 敏感字段行；写入侧明文落盘属宿主既有行为）。 */
export const SECRET_KEYS = ['accessToken'];
export const ENUM_KEYS = {
    mode: ['reverse', 'forward'],
    dmPolicy: ['open', 'allowlist', 'disabled'],
    groupPolicy: ['open', 'allowlist', 'disabled'],
    unknownCommand: ['intercept', 'passthrough'],
    // T2 (P1)：steer=插话（默认）；queue=排队。
    newMessagePolicy: ['queue', 'steer'],
    // T9-B (用户裁决 2026-10-12)：admin=仅管理员（默认）；all=不限。
    autoSteerPolicy: ['admin', 'all'],
    // A2 (#59)：成员档位工具权限——none=禁用全部（默认）；send=仅发送类；all=不限。
    memberTools: ['none', 'send', 'all'],
    // T5 键表新增：@ 样式 / 日志级别 / 语音转写引擎。
    faceStyle: ['name', 'emoji'],
    logLevel: ['debug', 'info', 'warn', 'error'],
    sttEngine: ['auto', 'openai', 'whisper-cpp', 'custom', 'dsh'],
    // 入站消息格式：tag（默认）/ plain。
    promptStyle: ['tag', 'plain'],
};
export const NUMBER_KEYS = ['port', 'interimRecallMs', 'rateLimitPerMinute', 'deferredTimeoutMs', 'textImageThreshold', 'chatIdleEvictDays', 'outboundImageMaxBytes', 'maxVoiceBytes', 'maxFileBytes', 'inboundImageMaxPx', 'inboundFileMaxBytes', 'inboxQueueDelayMs', 'inboxQueueMaxWaitMs', 'bystanderCapacity', 'bystanderCooldownMinutes', 'bystanderDailyLimit', 'bystanderHourlyHighLimit', 'bystanderHourlyNormalLimit', 'reactionEmoji'];
/** 数字键取值范围（评审 B4：port 1–65535、时长/频控 ≥0；越界在 Remote 层拒绝，不再只依赖宿主回滚兜底）。 */
export const NUMBER_RANGE = {
    port: [1, 65535],
    interimRecallMs: [0, undefined],
    rateLimitPerMinute: [0, undefined],
    deferredTimeoutMs: [0, undefined],
    textImageThreshold: [0, undefined],
    chatIdleEvictDays: [0, undefined],
    outboundImageMaxBytes: [1, 104857600],
    maxVoiceBytes: [1, 52428800],
    maxFileBytes: [1, 4294967296],
    inboundImageMaxPx: [0, undefined],
    inboundFileMaxBytes: [0, undefined],
    // T7：合并窗口毫秒数（≥0；0=立即投递，等同关闭合并但串行链仍生效）；总封顶毫秒数（0=不封顶）。
    inboxQueueDelayMs: [0, undefined],
    inboxQueueMaxWaitMs: [0, undefined],
    // #58 旁观：容量条数 / 冷却分钟 / 每日上限。
    bystanderCapacity: [5, 500],
    bystanderCooldownMinutes: [0, 1440],
    bystanderDailyLimit: [0, 200],
    bystanderHourlyHighLimit: [0, 100],
    bystanderHourlyNormalLimit: [0, 100],
    // 群聊 @ 表情回执：表情 ID（非负整数）。
    reactionEmoji: [0, undefined],
};
/** 布尔键白名单（T1 §4 + W6 + T5 键表 22 键 + T6 gifFramesEnabled + T7
 *  inboxQueueEnabled + T11 sidebarEntryEnabled + T24 titleSyncEnabled + #61 建议 2
 *  startupResumeEnabled：29 键）。 */
export const BOOLEAN_KEYS = [
    'requireMention', 'allowAllUsers', 'interimMessages', 'interimRecall', 'sendErrorNotice',
    'newSessionGreeting', 'replyCountsAsMention', 'atAllCountsAsMention', 'reactionOnMention',
    'actionAuditEnabled', 'traceEnabled', 'recordInbound', 'inboxRedact', 'injectEnabled', 'injectDryRun',
    'textImageEnabled', 'pokeEnabled', 'firstMessageAsUser', 'memoryFilesEnabled', 'ignoreSelf',
    'sttEnabled', 'restrictedMemberPrefix', 'allowPrivateHosts', 'gifFramesEnabled', 'inboxQueueEnabled',
    'sidebarEntryEnabled', 'titleSyncEnabled', 'bystanderEnabled', 'bystanderInterestOnly', 'startupResumeEnabled',
];
export const STRING_KEYS = ['host', 'url', 'accessToken', 'botQQ', 'workspacePath', 'groupWorkspacePath', 'forceSessionId', 'dmPromptFile', 'groupPromptFile', 'cardFooter', 'agentPreset', 'sttCommand', 'sttModel'];
export const STRING_ARRAY_KEYS = ['adminUsers', 'allowFrom', 'groupAllowFrom', 'wakeNamesAdmin', 'wakeNamesMember', 'memoryFiles', 'sensitivePatterns', 'sttArgs', 'fontFiles', 'fontFamilies', 'bystanderTopics', 'bystanderHighTopics', 'napcatApiAllow', 'napcatApiFileRoots'];
/** 全部 71 键（校验与快照的唯一键集；9 枚举 + 12 数字 + 29 布尔 + 13 字符串 +
 *  10 字符串数组 + notices 单独通道；T6 新增 gifFramesEnabled、T7 新增
 *  inboxQueueEnabled/inboxQueueDelayMs、T11 新增 sidebarEntryEnabled、T24 新增
 *  titleSyncEnabled、T1 reaction 新增 reactionOnMention/reactionEmoji、#61 建议 2
 *  新增 startupResumeEnabled、消息格式新增 promptStyle（枚举），实际键数以
 *  ALL_KEYS 数组为准）。 */
export const ALL_KEYS = [
    ...Object.keys(ENUM_KEYS), ...NUMBER_KEYS, ...BOOLEAN_KEYS, ...STRING_KEYS, ...STRING_ARRAY_KEYS, 'notices',
];
