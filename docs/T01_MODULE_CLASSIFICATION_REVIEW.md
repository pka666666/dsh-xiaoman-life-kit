# T01 模块职责分类审查（第 1 批：45 个模块）

> 状态：审查记录，待架构验收 AI 统一审核并整合进分类表；本文件不修改 `scripts/architecture-boundaries.mjs`。
> 审查基线：`origin/codex/t04-t05-t06-integration-20261229` = `0444f560a0fd49ae5ac2aaf83a5393545d87bdc6`。
> 审查分支：`codex/t01-qq-cycle-module-review-20261229`（独立开发分支，未合并集成分支或 main）。
> 变基说明：任务起点为 `0444f56`；审查期间远端集成分支前进到 `67b6864`（T02/T06 计量改动），本分支已变基到 `67b6864`，所有验证数字均为变基后的实测值。审查所读源码为按 base → overlay-sync → final-sync 三层补丁生成的 pinned 最终源码树；本批 45 个模块在 `0444f56` 与 `67b6864` 上内容一致（`71f5aa8`/`7e2c4d3` 只涉及 `bridge.js`、`commands.js`、`qq-agreement-owner-turn.js`、新增 `foreground-usage.js`、补丁与文档）。
> 证据来源：pinned 发行包（`dsh-onebot-qq@0.12.1`、`dsh-dafeiyu-life@2.8.7`）按 base → overlay-sync → final-sync 三层补丁应用后的**最终源码树**，以及本轮（含任务一改动）的 AST 依赖清单 `dependency-inventory-ast.json`。

## 0. 方法与约束

1. 本批每个模块都逐一读取最终源码正文，再对照 AST 依赖清单核对导出符号、相对导入、外部依赖和入边调用者（含绑定名与行号）。**没有任何一条分类仅依据文件名或目录位置**。
2. 层名沿用 `scripts/architecture-boundaries.mjs` 既有 `classified` 表的取值（`channel`、`bridge-protocol`、`runtime-contract`、`runtime-identity`、`runtime-config`、`privacy-policy`、`memory-kernel`、`behavior-kernel`、`behavior-application`）；本批建议新增 5 个候选层名，是否合并由验收方决定：
   - `infra`（基础设施原语：路径/时间/错误/文件锁/恢复栅栏/运行时自检）
   - `observability`（诊断与可观测：参考号、稳定失败分类、只读状态投影；集成分支 `71f5aa8` 已用此层名登记 `foreground-usage.js`，故本批采用同名而非另拟 diagnostics）
   - `platform-adapter`（B站/本地源/平台身份与内容引用适配；属"接入与适配层"子类，若不想细分可并入 `channel`）
   - `memory-application`（记忆应用层：回忆请求契约与上下文拼装，不直接访问存储）
   - `management-ui`（本地管理台界面推送通道；若不想细分可并入 `platform-adapter`）
3. 状态写入权按"该模块自身是否直接改变持久状态或有副作用的运行态"判断：内存态 Map/缓存、写诊断日志、写新文件、写宿主注册表、触发取消/发送分别注明。
4. 修改边界遵守：未改动 `bridge.js`、`commands.js`、权限、任务执行、记忆内核、T02 前台计量与锁定设计文档；发现的越界/混合职责只记录证据，未在代码中修复。
5. 统计口径：任务起点基线（`0444f56`）AST 发行图为 438 节点 / 已分类 22 / 未分类 416。审查期间远端集成分支前进到 `67b6864`（`71f5aa8` 新增并分类 `dsh-onebot-qq/lib/foreground-usage.js` 为 `observability`，T02/T06 范围不在本任务内），本分支已变基到 `67b6864`；变基后加任务一新增的 `dsh-onebot-qq/lib/prompt-paths.js`，AST 发行图为 **440 节点 / 已分类 23 / 未分类 417**（本机验证 `ast-inventory {"nodes":440,"edges":1107,"unresolved":0,"external":666,"dynamic":4,"cycles":2}`，`architecture-classification {"classified":23,"unclassified":417,"missingClassified":0}`）。本批审查 45 个在 `67b6864` 上仍未分类的模块（OneBot 21、Life 24），**若全部采纳**：已分类 68、未分类 372。集成分支新增的 `foreground-usage.js` 属 T02 前台计量，按边界未纳入本批审查。

## 1. 分类汇总

| # | 模块（包/相对路径） | 建议层 | 状态写入权 | 混合职责 / 风险 |
|---|---|---|---|---|
| 1 | `dsh-onebot-qq/lib/prompt-paths.js` | `infra` | 无 | 无；任务一新建，叶子节点 |
| 2 | `dsh-onebot-qq/lib/prompt-setup.js` | `channel` | 仅进程内缓存 | 低度混合（选文件 + mtime 缓存 + 缩进处理） |
| 3 | `dsh-onebot-qq/lib/prompt.js` | `channel` | 无（只读 fs） | 混合（读盘 + 截断规则 + 提示词文案），拆分候选 |
| 4 | `dsh-onebot-qq/lib/group-availability.js` | `channel` | 有（内存态） | 无 |
| 5 | `dsh-onebot-qq/lib/correction-cancel.js` | `channel` | 有（chat 运行态 + agent.cancel） | 混合；模块内自行判管理员，权限入口分散 |
| 6 | `dsh-onebot-qq/lib/group-followup.js` | `channel` | 有（内存态） | 窗口 + 纯判定 + 提示文本，渠道内聚 |
| 7 | `dsh-onebot-qq/lib/group-vision.js` | `channel` | 无 | 无；跨插件仅经 shared 通道 |
| 8 | `dsh-onebot-qq/lib/group-send-recovery.js` | `channel` | 有（内存登记；只读历史，不二次发送） | 四职责合一（267 行），拆分候选 |
| 9 | `dsh-onebot-qq/lib/group-sticker.js` | `channel` | 无（只读 catalog/图片） | 目录安全校验 + 标记解析 + 提示文案 |
| 10 | `dsh-onebot-qq/lib/group-topic.js` | `channel` | 有（内存时间线） | 缓冲 + 边界格式化 + 视觉注记 |
| 11 | `dsh-onebot-qq/lib/task-workspace.js` | `behavior-kernel` | 有（Host WorkspaceRegistry） | 无；位于 QQ 包内的任务执行归属守卫 |
| 12 | `dsh-onebot-qq/lib/reload-doctor.js` | `infra` | 有（追加诊断日志 + 释放宿主对象） | 生命周期清理 + 日志；强依赖 Cordis 宿主内部结构 |
| 13 | `dsh-onebot-qq/lib/stream-first-reply.js` | `channel` | 有（内存票据 + sendToChat 副作用） | 纯切分函数与协调器同文件但已分离 |
| 14 | `dsh-onebot-qq/lib/ask-foreground.js` | `channel` | 无（持有订阅，release 即 abort） | 无 |
| 15 | `dsh-onebot-qq/lib/ref.js` | `observability` | 有（内存有界登记） | 无 |
| 16 | `dsh-onebot-qq/lib/split.js` | `channel` | 无 | 三子职责（整形/转发块/软审计），无状态 |
| 17 | `dsh-onebot-qq/lib/errors.js` | `infra` | 无 | 无；零依赖叶子，14 个调用者 |
| 18 | `dsh-onebot-qq/lib/notices.js` | `channel` | 无 | 无；配置值语义纯函数（口径可议见 §3.18） |
| 19 | `dsh-onebot-qq/lib/poke.js` | `channel` | 有（内存节流表） | 过滤 + 节流 + 伪事件合成 |
| 20 | `dsh-onebot-qq/lib/question-answer.js` | `channel` | 无 | 无；纯解析 |
| 21 | `dsh-onebot-qq/lib/image-shrink.js` | `channel` | 有（写新图片文件，不覆盖原图） | 无；含解码炸弹预检 |
| 22 | `dsh-dafeiyu-life/lib/bv-to-av.mjs` | `platform-adapter` | 无 | 无；平台编解码纯函数 |
| 23 | `dsh-dafeiyu-life/lib/log-time.mjs` | `infra` | 无 | 无 |
| 24 | `dsh-dafeiyu-life/lib/uid-labels.mjs` | `runtime-config` | 无 | 无；昵称明确不作鉴权身份 |
| 25 | `dsh-dafeiyu-life/lib/private-conversation-limits.mjs` | `runtime-config` | 无 | 仅常量；缺 schema 校验入口（与 T01 事实所有权有差距） |
| 26 | `dsh-dafeiyu-life/lib/durable-file-lock.mjs` | `infra` | 有（锁文件创建/删除） | 无；24 个调用者，方向为领域→infra |
| 27 | `dsh-dafeiyu-life/lib/cold-restore-fence.mjs` | `infra` | 无（只读检查并抛错） | 与 storage 目录/标记命名约定耦合，非反向依赖 |
| 28 | `dsh-dafeiyu-life/lib/conversation-topic-state.mjs` | `behavior-application` | 无 | 无 |
| 29 | `dsh-dafeiyu-life/lib/local-life-source.mjs` | `platform-adapter` | 无 | 无；事件来源适配，不决定记什么 |
| 30 | `dsh-dafeiyu-life/lib/local-owner-contact-scope.mjs` | `privacy-policy` | 无 | 无；显式区分 schema 默认值不是授权回执 |
| 31 | `dsh-dafeiyu-life/lib/life-public-discussion-window.mjs` | `behavior-application` | 有（闭包内存态，TTL） | 无；不落盘不进 trace |
| 32 | `dsh-dafeiyu-life/lib/bili-content-ref.mjs` | `platform-adapter` | 无 | 无；被记忆网关/反思共用的平台格式原语 |
| 33 | `dsh-dafeiyu-life/lib/social-tier.mjs` | `privacy-policy` | 无 | 混合（社交层级 / 评论线程 ID / 措辞启发式），拆分候选 |
| 34 | `dsh-dafeiyu-life/lib/dm-delta.mjs` | `platform-adapter` | 无 | 无；仅发现提示，不构成收件箱/回执 |
| 35 | `dsh-dafeiyu-life/lib/friend-directory.mjs` | `runtime-config` | 无（纯字符串函数） | 高扇入（13 导入者）；兼有主动外联授权名册语义，见 §3.35 |
| 36 | `dsh-dafeiyu-life/lib/life-willingness-scope.mjs` | `runtime-identity` | 无 | 无 |
| 37 | `dsh-dafeiyu-life/lib/todo-lineage.mjs` | `behavior-kernel` | 无 | 无；任务血缘/来源一致性，非授权来源 |
| 38 | `dsh-dafeiyu-life/lib/video-launch-reason.mjs` | `observability` | 无 | 无；白名单类别，拒绝原始路径入 trace |
| 39 | `dsh-dafeiyu-life/lib/social-person-identity.mjs` | `platform-adapter` | 无 | 混合（平台人物引用 + 画像深度展示预算） |
| 40 | `dsh-dafeiyu-life/lib/life-management-events.mjs` | `management-ui` | 有（SSE 连接集合，内存态） | 无；仅本地管理台提示 |
| 41 | `dsh-dafeiyu-life/lib/life-planner-status.mjs` | `observability` | 无（只读投影） | 聚合多个领域只读接口，属投影装配 |
| 42 | `dsh-dafeiyu-life/lib/active-recall-contract.mjs` | `memory-application` | 无 | 无；11 个调用者，不直接访问存储 |
| 43 | `dsh-dafeiyu-life/lib/owner-dm-preferences.mjs` | `behavior-application` | 有（经 friend-learning 写入学习观察） | 写入由 friend-learning 实际拥有，待核对其存储归属 |
| 44 | `dsh-dafeiyu-life/lib/vision-production-status.mjs` | `observability` | 无 | 无；严格白名单只读投影 |
| 45 | `dsh-dafeiyu-life/lib/life-evidence-contrast.mjs` | `behavior-application` | 无 | 无；对照探针不执行工具、不写记忆 |

按建议层分布：`channel` 16、`infra` 6、`observability` 4、`platform-adapter` 5、`runtime-config` 3、`privacy-policy` 2、`behavior-kernel` 2、`behavior-application` 4、`runtime-identity` 1、`memory-application` 1、`management-ui` 1（合计 45）。

---

## 2. OneBot 渠道包（21 个）

### 2.1 `dsh-onebot-qq/lib/prompt-paths.js`（19 行 / 594 B，任务一新建 overlay 文件）

- **公开接口**：`expandHome(file)`（函数）。无内部导入；外部 `node:os`、`node:path`。
- **调用者**：`lib/prompt-setup.js[expandHome]@17`、`lib/prompt.js[expandHome]@8`。
- **职责**：提示词/记忆文件路径的 `~/`（及裸 `~`）展开为 home 目录的唯一实现。
- **建议层**：`infra`。**状态写入权**：无（纯函数，只读 `homedir()`）。
- **违规/混合**：无。零内部依赖的叶子节点；全 lib 目录中仅此文件定义 `expandHome`（有回归测试断言）。
- **依据**：任务一把两处重复路径展开抽为独立职责后成为无反向依赖的共享原语，`prompt.js` 与 `prompt-setup.js` 都只单向依赖它；不承载任何提示词/记忆/隐私策略，故归基础设施而非 `channel`。

### 2.2 `dsh-onebot-qq/lib/prompt-setup.js`（65 行 / 2823 B，任务一纳入 overlay）

- **公开接口**：`expandHome`（re-export，兼容既有导入路径）、`stripPromptIndent(text)`、`PromptLoader`（`build(chatId, config)`）。
- **导入**：`./prompt-paths.js{expandHome}`、`./prompt.js{readMemoryFiles}`、`./errors.js{describeError}`；外部 `node:fs`。
- **调用者**：`lib/bridge.js[PromptLoader]@21`。
- **职责**：按配置为群聊/私聊选择提示词文件；仅私聊且 `memoryFilesEnabled === true` 时附加记忆文件；按 mtime/size 缓存读取（`readFileCached`），失败不阻断（warn 后跳过）；`stripPromptIndent` 去模板缩进。
- **建议层**：`channel`。**状态写入权**：仅实例级 `fileCache` 内存缓存；无持久写。
- **违规/混合**：无违规导入；不反向依赖 `bridge.js`/`commands.js`。职责轻度混合（选路策略 + 缓存 IO + 文本缩进），可在后续与 `prompt.js` 一并整理。
- **依据**：唯一消费者是 `bridge.js`（`this.prompts = new PromptLoader(...)`），输出为渠道系统提示词文本；读取记忆文件只是文本拼接，不改写任何记忆数据。任务一后对 `prompt.js` 的依赖是单向的，循环已消失。

### 2.3 `dsh-onebot-qq/lib/prompt.js`（150 行 / 8438 B）

- **公开接口**：`MEMORY_FILE_MAX_CHARS = 8000`、`MEMORY_TOTAL_MAX_CHARS = 12000`、`readMemoryFiles(files, log)`、`buildPlatformPrompt(restrictedMembers, extra, memoryText, memberTools, promptStyle, ownerPrivate)`。
- **导入**：`./prompt-paths.js{expandHome}`、`./errors.js{describeError}`；外部 `node:fs`。
- **调用者**：`lib/bridge.js[buildPlatformPrompt]@20`、`lib/prompt-setup.js[readMemoryFiles]@18`。
- **职责**：`readMemoryFiles` 展开路径、逐文件读取、单文件 8000 字符/total 12000 字符截断、空项和失败项跳过并 warn；`buildPlatformPrompt` 按 `tag`/`plain` 两种格式组装渠道提示词，区分群聊受限成员（`restrictedMembers`、`memberTools`）与主人私聊（`ownerPrivate`）。
- **建议层**：`channel`。**状态写入权**：无（只读 fs，返回字符串）。
- **违规/混合**：无违规导入。混合度较高：文件读取 IO + 截断规则 + 提示词文案三件事在同一文件；截断规则属"记忆文本消费侧"而非记忆内核，隐私隔离依靠调用方只传入允许文件（`prompt-setup` 仅在私聊注入 `memoryFiles`）。记录为拆分候选（例如 `readMemoryFiles` 可独立为提示词数据读取原语），本轮不改。
- **依据**：唯一入口是 `bridge.js:2304` 的 `this.prompts.build(...)` → `agentCtx.systemPrompt.section({ name: 'channel:dsh-onebot', order: 90, ... })`，属渠道提示词注入；不写任何持久状态。

### 2.4 `dsh-onebot-qq/lib/group-availability.js`（182 行 / 8764 B）

- **公开接口**：`GROUP_AVAILABILITY_DEFAULTS`、`GroupAvailability`（`record/refresh/hardBlocked/status/maySend/admitInbound/requireMention/applyNotice/noteSendFailure/clearGroup/clearAll`）。
- **导入**：`./group-send-recovery.js{classifyGroupSendFailure}`。**调用者**：`lib/bridge.js[GroupAvailability]@56`。
- **职责**：按群号维护可用性状态（`mutedUntil`、`notInGroup`、`requiresMention`、`reason`、`updatedAt`）：禁言/退群为硬暂停；解除后进入"需显式 @"的安静态，直到真实 @ 到来；`applyNotice` 处理 OneBot `group_ban`/`group_decrease`/`group_increase` 及其子类型；`noteSendFailure` 仅对 `permanent` 失败类别启用有界退避。
- **建议层**：`channel`。**状态写入权**：有（`groups` Map 内存态，按 group id 隔离，重启即清；无持久化）。
- **违规/混合**：无违规；对 `group-send-recovery` 是单向仅用分类函数，不构成循环；状态机、notice 解析与退避策略同文件但主题单一。
- **依据**：只服务群聊入站 @ 门与出站发送门（`maySend`/`admitInbound`），由 bridge 独占消费；缺失或畸形 notice 字段不会产生无限暂停（有最小/最大夹取）。

### 2.5 `dsh-onebot-qq/lib/correction-cancel.js`（74 行 / 3636 B）

- **公开接口**：`EXPLICIT_CORRECTION_RE`、`EXPLICIT_CORRECTION_MAX_CHARS = 24`、`isExplicitCorrectionCancelText(raw)`、`extractPlainTextFromEvent(event)`、`applyExplicitCorrectionCancel(input)`。
- **导入**：无。**调用者**：`lib/bridge.js[applyExplicitCorrectionCancel]@55`。
- **职责**：识别管理员整句纠正/撤回口令（≤24 字、非 slash、普通文本、无媒体/引用），若目标 chat 的 `agent.status === 'running'` 则 `chat.agent.cancel({ kind: 'user' })`，清 `chat.loopPending`、`chat.loopBuffer`、`chat.pendingTurnRoles`，并回调 `stopDeferredTracking`/`abandonForegroundWaits`；无运行回合时返回 false 放行正常流程。
- **建议层**：`channel`。**状态写入权**：有（写 `chat` 运行时字段并触发 `agent.cancel`）。
- **违规/混合**：无 import 违规。两点记录：(a) 纯文本判定与取消副作用混合；(b) 模块内第 55–56 行自行以 `adminUsers.includes(senderId)` 判管理员资格，与 `xiaoman-qq-authority.js` 的权限入口并存，**权限判定入口不唯一**（仅记录证据，本轮按边界不得修改权限模块）。另：注释声明"已提交进宿主队列的消息无法从桥接层撤销"，取消只清桥接自己的账。
- **依据**：只处理 OneBot `message` 事件与 `ChatBridge.chats` 结构，输出为 `boolean` 消费结果，语义是渠道交互（打断在途回复），不涉及领域记忆或任务状态。

### 2.6 `dsh-onebot-qq/lib/group-followup.js`（159 行 / 5082 B）

- **公开接口**：`GROUP_FOLLOWUP_DEFAULT_SECONDS = 90`、`GroupFollowupWindow`（`arm/remainingSeconds/isActive/clear/clearAll/activeCount`）、`looksLikeSlashCommand(text)`、`mentionsSomeoneElse(...)`、`mentionsBot(...)`、`isFollowupCandidate(inbound, opts)`、`buildFollowupNote(remainingSeconds)`。
- **导入**：无。**调用者**：`lib/bridge.js[GroupFollowupWindow, GROUP_FOLLOWUP_DEFAULT_SECONDS]@37`、`lib/inbound.js[buildFollowupNote, isFollowupCandidate]@25`。
- **职责**：群聊被叫到/发言后进入短时活跃期（惰性过期、滑动续期）；活跃期内未 @ 的普通群消息按纯规则筛为"可能接话"候选并附框架提示交模型判断；排除斜杠命令、引用他人、@ 他人或机器人自己的消息。
- **建议层**：`channel`。**状态写入权**：有（`expiresAt` Map 内存态；`windowSeconds <= 0` 视为关闭并清除）。
- **违规/混合**：无违规导入；状态窗口 + 纯判定 + 提示文案同文件，属渠道内聚；被 `bridge` 与 `inbound` 两个渠道管线共同消费，属渠道包内部共享而非跨层。
- **依据**：全部围绕 QQ 群 @ 门旁路，不调模型/网络，无持久化。

### 2.7 `dsh-onebot-qq/lib/group-vision.js`（62 行 / 2396 B）

- **公开接口**：`VISION_IMAGE_MIME`、`VISION_MAX_IMAGE_BYTES = 6 MiB`、`visionMimeForPath(path)`、`describeLocalImageViaLife({ chatId, path, isSticker, maxBytes })`。
- **导入**：`../../../../../shared/qq-bridge-channel.mjs{readQQChannel}`；外部 `node:fs/promises`、`node:path`。
- **调用者**：`lib/bridge.js[describeLocalImageViaLife]@41`。
- **职责**：校验图片类型与大小后读为 base64，经同进程 shared 通道调用 Life `describeQqImage`，返回 `{ok:true, description(≤160)}` 或 fail-closed 的 `{ok:false, reason}`。
- **建议层**：`channel`。**状态写入权**：无（只读文件、只经公开契约跨插件调用）。
- **违规/混合**：无。`channel → bridge-protocol` 方向合法；不 import Life 内部实现。
- **依据**：注释明确"不在这里直接调模型，不猜画面"，失败由上层注记"不能猜测"；属渠道到 Life 视觉能力的适配。

### 2.8 `dsh-onebot-qq/lib/group-send-recovery.js`（267 行 / 13233 B）

- **公开接口**：`GROUP_RECOVERY_DEFAULTS`、`normalizeGroupRecoverySettings(raw)`、`classifyGroupSendFailure(error)`、`isPlainTextGroupMessage(message)`、`messageFingerprint(message)`、`ConfirmedGroupMessages`、`matchRecoveredHistory({...})`、`GroupSendRecovery`（`markConfirmed/isConfirmed/recover`）。
- **导入**：无。**调用者**：`lib/bridge.js[GroupSendRecovery]@57`、`lib/group-availability.js[classifyGroupSendFailure]@9`、`lib/outbound.js[classifyGroupSendFailure, isPlainTextGroupMessage]@20`。
- **职责**：群文本发送歧义后的只读确认：把失败分为 `permanent`（muted=120 / kicked=110）、`ambiguous`（241/超时/连接中断等）与 `other`；为消息生成严格指纹（正文 + 引用 ID + 媒体类型）；`GroupSendRecovery.recover` 在预算内轮询 `get_group_msg_history`（只读），仅当 bot 自己、正文与引用 ID 完全一致且落在时间窗内才返回 `matched`；`ConfirmedGroupMessages` 为按 bot:group 隔离的有界登记表。**从不发起第二次发送**。
- **建议层**：`channel`。**状态写入权**：有（`ConfirmedGroupMessages` 内存登记 + `registry.mark`；只读历史查询，无外发写）。
- **违规/混合**：无违规依赖（无内部 import）。混合度：失败分类、指纹、登记表、回查编排四个职责合在 267 行，分类器/指纹本身被 `outbound`/`group-availability` 复用，拆分候选。
- **依据**：服务群聊出站送达确认，属渠道发送可靠性；占位注释"clean-room implementation"，未知结果不回滚不重发，符合 T06 未知结果纪律的渠道侧实现。

### 2.9 `dsh-onebot-qq/lib/group-sticker.js`（161 行 / 6730 B）

- **公开接口**：`GROUP_STICKER_DEFAULTS`（`enabled/maxPerReply/maxPrompt/maxBytes`）、`parseStickerMarkers(text, validIds, maxPerReply)`、`GroupStickerCatalog`（`load()`）、`buildStickerHint(items, opts)`。
- **导入**：无；外部 `node:fs`、`node:path`。**调用者**：`lib/bridge.js[GroupStickerCatalog, parseStickerMarkers, buildStickerHint, GROUP_STICKER_DEFAULTS]@40`。
- **职责**：读取主人维护的 `catalog.json`（mtime/size 缓存；词法边界 + 非符号链接 + `realpath` 真实目标双重校验；扩展名/大小限制；`maxBytes`）；剥除回复中的 `[[表情:ID]]` 标记且只接受已知 ID、受 `maxPerReply` 限制；生成"表情包库·可选"提示。
- **建议层**：`channel`。**状态写入权**：无（只读 catalog 与图片元数据，缓存仅内存）。
- **违规/混合**：无；目录加载的安全校验、标记解析、提示词模板同属群聊表情包出口，无状态。
- **依据**：注释明确"只做解析与目录加载，不直接发消息"；出站层用查询到的可信图库发送，不认模型自造路径/URL。

### 2.10 `dsh-onebot-qq/lib/group-topic.js`（214 行 / 7728 B）

- **公开接口**：`GROUP_TOPIC_DEFAULTS`、`normalizeTopicText(raw, maxChars)`、`GroupTopicBuffer`（`remember/build/clear/clearAll/size`）、`formatTopicBlock(result, style)`、`formatImageObservations(observations)`。
- **导入**：`./chat.js{formatClock, indentPlainBody, sanitizeNickname}`。**调用者**：`lib/bridge.js[GroupTopicBuffer, formatTopicBlock, GROUP_TOPIC_DEFAULTS]@39`、`lib/inbound.js[formatImageObservations]@27`。
- **职责**：每群短期消息时间线（内存、按容量与时长惰性裁剪），按 gap/条数/字数/回看时长回溯，输出带 `boundary`/`truncated` 的片段；格式化为不可伪造的 `<user_message qq="" nickname="群聊话题回溯">` 边界文本（尖括号已在上游替换为 `‹›`）；图片观察注记格式化。
- **建议层**：`channel`。**状态写入权**：有（`chats` Map 内存时间线；无持久化）。
- **违规/混合**：无；缓冲、边界格式化、视觉注记格式同属群聊上下文装配。
- **依据**：只被渠道管线（bridge/inbound）消费，输出为提示词片段；对 `chat.js` 的依赖为渠道包内单向。

### 2.11 `dsh-onebot-qq/lib/task-workspace.js`（37 行 / 2098 B）

- **公开接口**：`attachTaskToWorkspace({ workspaceRegistry, sessionId, headerCwd, expectedCwd })`、`detachTaskFromWorkspace(attachment, sessionId, onError)`。
- **导入**：无。**调用者**：`lib/bridge.js[attachTaskToWorkspace, detachTaskFromWorkspace]@59`。
- **职责**：后台任务 Session 的严格工作区归属：校验 sessionId/cwd 非空且 `headerCwd === expectedCwd`、`WorkspaceRegistry` 接口完整，`resolveByPath` 或 `create` 后 `attachSession`；释放时 best-effort `detachSession`，异常不影响 Agent 销毁。
- **建议层**：`behavior-kernel`（`docs/ARCHITECTURE_BOUNDARIES.md` §3.3 已将 `task-workspace.js` 列为行为内核候选；物理位置仍在 QQ 包，迁移不在本轮）。**状态写入权**：有（经 Host `WorkspaceRegistry` 修改 Session 的工作区归属）。
- **违规/混合**：无；fail-fast 抛错（注释明确区别于 `ChatRegistry.attachToWorkspace` 为兼容旧会话吞异常的路径）。
- **依据**：它是任务执行的资源归属守卫，不是消息渠道协议；与 `async-task-runner` 协同，服务于"行为内核/任务执行器拥有任务状态"的事实所有权。

### 2.12 `dsh-onebot-qq/lib/reload-doctor.js`（216 行 / 9800 B）

- **公开接口**：`releaseStaleOnebotFibers(ctx, options)`（返回纯元数据行，绝不向调用方抛出）。
- **导入**：无；外部 `node:fs`、`node:path`。**调用者**：`lib/index.js@53`。
- **职责**：热重载后在插件恢复会话之前：对 Cordis runtime 名严格等于 `dsh-onebot` 的其它 fiber 调 `dispose()` 并等待 inertia 落定（有超时）；对宿主 `ctx.agents` 中遗留的 `onebot-*` 孤儿 Agent 调用 `agentLoop.scope(<id>)` 的 effect disposer（按 `Symbol.for('cordis.effect')` label 精确匹配）执行原生 teardown，兜底 `agent.scope.dispose()`；把会话 id/状态/effect 标签等元数据追加到 `media/onebot/reload-doctor.log`。
- **建议层**：`infra`（运行时生命周期自检；诊断日志是其副产物，也可标 `observability`）。**状态写入权**：有（追加诊断日志文件；并触发宿主 fiber/Agent 释放，改变宿主运行时对象）。
- **违规/混合**：无跨层违规导入；但**强耦合 Cordis 宿主内部结构**：`ctx.registry.values()`、`runtime.fibers`、`fiber._disposables`、`wrapper[Symbol.for('cordis.effect')]`、`agent.loopCtx.fiber`、`agent.scope`（约 74–158 行）。宿主升级可能失效，已全程 try/catch 且不阻塞挂载；记录为升级风险，不在本轮改动。
- **依据**：只被插件入口 `index.js` 在启动阶段调用，属挂载期基础设施；不含业务规则、不写消息正文或密钥。

### 2.13 `dsh-onebot-qq/lib/stream-first-reply.js`（429 行 / 22640 B）

- **公开接口**：`normalizeStreamReplySettings(raw)`、`takeFirstStreamUnit(rawInput, maxChars)`、`alignFinalTail(finalRaw, sentRawTexts)`、`StreamFirstReply`（`arm/owns/ownsChat/noteIncoming/noteSourceRecalled/noteRecall/cancelChat/onTurnStart/yieldTurn/onAssistantStream/onAssistantMessage/onTurnEnd/drain/stop`）。
- **导入**：无。**调用者**：`lib/bridge.js[StreamFirstReply]@61`。
- **职责**：主人私聊干净回合的流式首泡：票据绑定 chat/session/turn/来源消息；按宿主 `agent/assistant-stream` 帧校验 revision/index 单调，取首个完整可见单元立即发送；最终持久文本用 `alignFinalTail` 扣掉已确认送达前缀，避免重放；`[[不回]]` 及控制标记不合成回复；新消息只取消尚未开票的 pending 票据，活动票据由召回/停止/重置/让出取消。
- **建议层**：`channel`。**状态写入权**：有（`pending/active/activeBySession/recent` 内存 Map；通过 `sendToChat` 触发出站发送副作用；每条票据有串行 `chain`）。
- **违规/混合**：无违规依赖（无 import）；纯函数（切分/对齐）与协调器已分区，协调器偏大（约 360 行）但职责单一（首泡投递仲裁），并有 2026-12-28 真实事故注释约束"活动票据不可被新消息取消"。
- **依据**：纯渠道流式呈现与送达对账逻辑，不持有领域状态；是否发送由 `sendToChat`（渠道出站）执行。

### 2.14 `dsh-onebot-qq/lib/ask-foreground.js`（56 行 / 2800 B）

- **公开接口**：`holdForegroundWait(service, agent, callId, requestSignal)`。
- **导入**：无。**调用者**：`lib/bridge.js[holdForegroundWait]@31`。
- **职责**：attach 宿主 `user-questions` 前台等待流并持有 claim（首帧 `remainingMs > 0` 才持有），返回 `{ remainingMs, release(), ended }`；无帧/异常/已中止时 fail-open 返回 `undefined`，回退到既有 pending 路径，等待仍受宿主超时约束。
- **建议层**：`channel`。**状态写入权**：无（仅持有 AbortController 与流订阅；`release` 即 abort，重新武装宿主计时器）。
- **违规/混合**：无；只调用公开的 `service.attachWait`。
- **依据**：宿主问答/工具等待协议在 QQ 渠道的桥接适配；不直接改问答状态，结算经宿主 `user-questions/request` 瀑布。

### 2.15 `dsh-onebot-qq/lib/ref.js`（82 行 / 3866 B）

- **公开接口**：`REF_PREFIXES`、`REF_RANDOM_CHARS = 4`、`FAILURE_REF_MAX = 10`、`FAILURE_REF_DETAIL_MAX = 160`、`newFailureRef(kind, options)`、`isFailureRef(value)`、`failureRefSuffix(ref)`、`FailureRefRegistry`（`mint/record/recent/snapshot`）。
- **导入**：无。**调用者**：`lib/bridge.js[FailureRefRegistry, failureRefSuffix]@51`、`lib/commands.js[failureRefSuffix, isFailureRef]@10`、`lib/deferred.js[failureRefSuffix]@30`。
- **职责**：故障参考号 `QQ-CONN-`/`MF-` + base36 时间戳 + 随机尾的生成与格式校验；用户可见错误尾注；最多 10 条、detail 截 160 字的内存有界登记。
- **建议层**：`observability`。**状态写入权**：有（`FailureRefRegistry.items` 内存有界；无磁盘持久化）。
- **违规/混合**：无；参考号只含时间戳与随机字符，不含用户内容。
- **依据**：横跨渠道、命令、延迟队列共用的诊断关联原语；不参与发送/权限/存储决策。

### 2.16 `dsh-onebot-qq/lib/split.js`（108 行 / 4601 B）

- **公开接口**：`stripMarkdown(text)`、`FORWARD_BLOCK_RE`（自 `cq.js` re-export 保持单源）、`extractForwardBlocks(text, defaultName)`、`scanSensitive(text, patterns)`。
- **导入**：`./cq.js{FORWARD_BLOCK_RE}`。**调用者**：`lib/outbound.js[extractForwardBlocks, scanSensitive, stripMarkdown]@16`、`lib/tools.js[stripMarkdown]@17`。
- **职责**：把模型输出的 Markdown 压成 QQ 纯文本（代码块/标题/强调/链接/表格/引用/分隔线）；解析 `[[qq_forward]]` 块为合并转发节点；按默认或配置模式做敏感意图 WARNING 软审计。
- **建议层**：`channel`。**状态写入权**：无（纯函数）。
- **违规/混合**：无违规；三个子职责（整形、块解析、审计扫描）同文件但均为出站文本无状态原语，拆分收益低，记录备查。
- **依据**：仅被渠道出站与渠道工具消费；`FORWARD_BLOCK_RE` 从 `cq.js` 单源引用，而非复制正则。

### 2.17 `dsh-onebot-qq/lib/errors.js`（30 行 / 1241 B）

- **公开接口**：`describeError(error, depth)`（Error message + `cause` 链，最多 5 层）、`errorStack(error)`。
- **导入**：无。**调用者**（14 个模块）：`ask-tool`、`bridge`、`chat-tails`、`commands`、`connection`、`deferred`、`inbound`、`index`、`interim`、`media`、`outbound`、`prompt-setup`、`prompt`、`registry`。
- **职责**：把任意抛出值格式化为日志安全字符串，及错误级日志的 stack 后缀。
- **建议层**：`infra`。**状态写入权**：无。
- **违规/混合**：无；零内部依赖叶子节点。
- **依据**：全包共用的日志基础设施；任务一后 `prompt.js`/`prompt-setup.js` 也直接依赖它，与 `prompt-paths.js` 同为叶子，不引入新边耦合。

### 2.18 `dsh-onebot-qq/lib/notices.js`（21 行 / 569 B）

- **公开接口**：`resolveNoticeText(value, defaultText)`。
- **导入**：无。**调用者**：`lib/bridge.js@28`、`lib/commands.js@11`、`lib/deferred.js@31`、`lib/inbound.js@21`。
- **职责**：notices 配置值到实际文案的统一语义：`false`/`""` → 不发（`null`）；`true`/缺省 → 默认文案；非空字符串 → 自定义文案。
- **建议层**：`channel`（纯函数、无依赖；若验收方按"配置值语义唯一入口"口径并入 `runtime-config`，同样不改变任何边界结论）。**状态写入权**：无。
- **违规/混合**：无。
- **依据**：该语义只作用于 QQ 的五个通知发送点，由渠道四个模块共用，统一避免了各发送点各自解释配置值。

### 2.19 `dsh-onebot-qq/lib/poke.js`（59 行 / 2191 B）

- **公开接口**：`POKE_THROTTLE_MS = 3000`、`POKE_THROTTLE_MAX = 200`、`POKE_THROTTLE_KEEP_MS = 60000`、`createPokeHandler(deps)`。
- **导入**：无。**调用者**：`lib/index.js[createPokeHandler]@11`。
- **职责**：过滤戳一戳事件（仅目标为机器人、非机器人自身）→ 按 `kind:group/user:发起者` 节流（3s）→ 合成带 `[戳一戳]` 文本段（群聊补指向本体的 `at` 段以过群 @ 门）的 OneBot `message` 伪事件，经 `deps.dispatch` 注入入站。
- **建议层**：`channel`。**状态写入权**：有（`throttle` Map 实例级；无持久化）。
- **违规/混合**：无；过滤、节流、伪事件合成均属渠道入站适配，合成事件是渠道内部输入格式而非跨层越权。
- **依据**：每个插件挂载创建一个 handler，直接对接 OneBot notice 事件，仅由入口装配。

### 2.20 `dsh-onebot-qq/lib/question-answer.js`（55 行 / 2295 B）

- **公开接口**：`parseQuestionAnswer(text, questions)`。
- **导入**：无。**调用者**：`lib/bridge.js[parseQuestionAnswer]@32`。
- **职责**：把 QQ 文本回复解析为对活跃问题批次的答案：`跳过/skip` → 全部 `selected: []`；`答:…/answer:…` → `custom`；单题批次的编号/字母选项映射；其余返回 `undefined` 让消息流入正常对话。
- **建议层**：`channel`。**状态写入权**：无（纯解析）。
- **违规/混合**：无。
- **依据**：纯文本→宿主问题答案结构，只被 bridge 消费。

### 2.21 `dsh-onebot-qq/lib/image-shrink.js`（157 行 / 6614 B）

- **公开接口**：`MAX_DECODE_EDGE = 8192`、`shrinkImage(src, maxSize)`。
- **导入**：无；外部 `node:fs/promises`、`@napi-rs/canvas`。**调用者**：`lib/media.js[shrinkImage]@11`。
- **职责**：入站图片长边超过上限时缩放；解码前解析 PNG IHDR / JPEG SOF0-2 头，声明尺寸超过 8192 直接放弃（防解码炸弹）；GIF 保持原样；输出 `<原名>-c<max>.jpg|png`，**不覆盖 `src`**。
- **建议层**：`channel`（媒体预处理；若按通用媒体基础能力口径可归 `infra`，不影响边界结论）。**状态写入权**：有（写出新的压缩图片文件到原目录；失败/放弃返回 `undefined`，调用方保留原图）。
- **违规/混合**：无。
- **依据**：只服务入站媒体准备（`media.js`），目的是让视觉模型读合理尺寸文件；无知识状态或权限逻辑。

---

## 3. Life 包（24 个）

### 3.22 `dsh-dafeiyu-life/lib/bv-to-av.mjs`（34 行 / 1150 B）

- **公开接口**：`bvToAv(bv)`、`avToBv(aid)`。
- **导入**：无。**调用者**：`lib/comment-inbox.mjs[avToBv, bvToAv]@9`、`lib/recent-comments.mjs[bvToAv]@8`。
- **职责**：B站 BV/AV 号互转（57 字符表、51 位掩码、异或常量；`avToBv` 以 `bvToAv(candidate) === aid` 往返校验，不猜 ID）。
- **建议层**：`platform-adapter`。**状态写入权**：无。
- **违规/混合**：无；文件注释限定"只用于展示，不改变发送和评论跳转协议"。
- **依据**：B站平台私有编解码纯函数，只被 B站评论类模块使用。

### 3.23 `dsh-dafeiyu-life/lib/log-time.mjs`（11 行 / 623 B）

- **公开接口**：`formatLocalLogTimestamp(date)`。
- **导入**：无。**调用者**：`lib/runtime-log-retention.mjs@7`。
- **职责**：`duty.log` 的人类可读本地时间（带毫秒与显式 UTC 偏移），不改状态/接口/配额的 UTC ISO 时间。
- **建议层**：`infra`。**状态写入权**：无。
- **违规/混合**：无；非法日期抛 `TypeError`。
- **依据**：日志格式化基础设施，单一调用点。

### 3.24 `dsh-dafeiyu-life/lib/uid-labels.mjs`（10 行 / 574 B）

- **公开接口**：`readUidList(value)`（返回 `Map<uid, label>`）、`normalizeUidList(value)`。
- **导入**：无。**调用者**：`lib/dm-inbox.mjs[readUidList]@1`、`lib/friend-directory.mjs[readUidList]@2`。
- **职责**：把 `UID|备注` 或空白/逗号分隔的白名单文本解析为 UID→备注（UID 必须 `/^[1-9]\d{18}$/` 内，备注去除 `<>` 与控制字符、截 40 字），并反向序列化。
- **建议层**：`runtime-config`（配置文本解析原语；或 `infra`）。**状态写入权**：无。
- **违规/混合**：无；注释明确"nickname never used as an auth identity"。
- **依据**：纯解析函数，只被配置/收件箱消费，不产生授权判断。

### 3.25 `dsh-dafeiyu-life/lib/private-conversation-limits.mjs`（5 行 / 291 B）

- **公开接口**：`PRIVATE_CONVERSATION_MAX_SEGMENTS = 120`、`PRIVATE_CONVERSATION_MAX_TURNS = 14`、`PRIVATE_CONVERSATION_MAX_CHARS = 6500`、`PRIVATE_CONVERSATION_MAX_MESSAGE_CHARS = 4000`。
- **导入**：无。**调用者**：`lib/main-session-bridge.mjs[SEGMENTS]@19`、`lib/main-session-recovery.mjs[全部 4 项]@11`、`lib/main-session-source.mjs[SEGMENTS]@5`、`lib/private-conversation-experiences.mjs[全部 4 项]@2`。
- **职责**：私聊对话采集（实时、恢复、源头、经历）共用的分段/轮数/总字数/单条字数上限常量。
- **建议层**：`runtime-config`。**状态写入权**：无。
- **违规/混合**：仅常量文件；与 T01 事实所有权"运行配置：唯一 schema、校验和读取入口"相比，这里只有集中常量而没有 schema/校验入口（消费方直接使用字面值），**存在配置入口不完整的差距**（记录证据，本轮不改；属主会话/记忆采集范围）。
- **依据**：四个采集/恢复模块共同的唯一上限来源，已消除散落魔法数，方向正确；归 `runtime-config` 与现有配额/设置投影一致。

### 3.26 `dsh-dafeiyu-life/lib/durable-file-lock.mjs`（110 行 / 4958 B）

- **公开接口**：`withDurableFileLock(file, fn, opts)`、`withDurableFileLockAsync(file, fn, opts)`、`retainDurableFileLockForProcess(file)`、`reserveDurableInstanceLease(file)`（返回带 `isCurrent` 的 `release` 闭包）。
- **导入**：无；外部 `node:fs`、`node:crypto`。**调用者（24 处）**：`index.js@105`、`bili-read-budget@11`、`cold-maintenance@8`、`cold-state-snapshot@13`、`data-backup@16`、`embedding-runtime-manager@18`、`emotional-state@8`、`episodic-cutover@11`、`episodic-sqlite-migration@14`、`episodic-startup@10`、`life-memory-coordinator@10`、`life-memory-details@11`、`life-memory-gateway@22`、`life-reflection@26`、`main-session-recovery@8`、`memory-neural-projection@9`、`model-preparation-intent@5`、`network-poll-backoff@9`、`portable-disaster-queue@15`、`runtime-log-retention@6`、`session-integration-policy@65`、`shared-instance@6`、`social-interaction-coordinator@6`、`storage-migration-queue@15`。
- **职责**：跨进程短期 JSON 事务锁（`O_EXCL` 创建写 pid/token/at，PID 存活检查 fail-closed，过期锁经 `.reclaim` 守卫串行回收，按 token 校验释放）；进程级实例租约（`reserveDurableInstanceLease` 仅持同一 token 的闭包可释放，PID 相同不作为回执）。
- **建议层**：`infra`。**状态写入权**：有（创建/删除锁文件并写入持有者元数据）。
- **违规/混合**：无违规；被多类领域/存储模块依赖，方向为领域→基础设施，符合建议依赖方向；未知 owner（非正整数 PID、EACCES/EPERM/Windows 歧义）一律 fail-closed。
- **依据**：通用并发原语，不表达任何业务决策；是本批中支撑"单一写入者"的关键基础设施之一。

### 3.27 `dsh-dafeiyu-life/lib/cold-restore-fence.mjs`（41 行 / 2545 B）

- **公开接口**：`OFFLINE_RESCUE_MARKER = 'offline-rescue-only.json'`、`assertOfflineImageClear(root)`、`coldRestoreFencePath(root)`、`coldCheckpointPath(root)`、`assertCheckpointClear(root)`、`assertCheckpointAncestorsClear(root)`、`assertColdRestoreClear(root)`。
- **导入**：无；外部 `node:fs`、`node:path`。**调用者（19 处）**：`cold-maintenance@6`、`cold-state-snapshot@26`、`data-backup@5`、`episodic-cutover@10`、`episodic-sqlite-migration@13`、`episodic-startup@6`、`life-planner-atomic@10`、`life-willingness-admission@8`、`main-session-recovery@9`、`portable-backup-rescue@9`、`portable-disaster-queue@10`、`state@19`、`storage-external-life-retired@6`、`storage-large-data-v2@10`、`storage-layout@6`、`storage-life-retained@6`、`storage-location@6`、`storage-maintenance@6`、`storage-migration-maintenance@9`，以及开发脚本 `tools/dev4-life-events-offline-review.mjs@5`。
- **职责**：启动/恢复安全栅栏：拒绝把冷快照/恢复事务保留目录或带 `offline-rescue-only.json` 的目录当作可启动角色数据；拒绝在停机封存检查点或未结算的冷恢复标记存在时启动或写入；同时检查核心迁移 marker 指向的原始目录。
- **建议层**：`infra`（启动安全栅栏原语）。**状态写入权**：无（只 `lstatSync`/`readFileSync` 并在命中时抛错，不创建/删除任何文件）。
- **违规/混合**：无跨层违规；与 storage 目录后缀和 marker 文件名约定耦合（`-v1.json` 等），属布局约定而非反向依赖；对 marker 做 `isFile()/isSymbolicLink()/size<=16384` 校验后再解析。
- **依据**：纯安全原语，为多类存储/恢复/静默状态模块提供 fail-closed 启动拦截；不持有领域状态。

### 3.28 `dsh-dafeiyu-life/lib/conversation-topic-state.mjs`（8 行 / 645 B）

- **公开接口**：`normalizeTopicState(value)`、`mayUnpromptedContinue(state)`、`TOPIC_STATE_INSTRUCTION`。
- **导入**：无。**调用者**：`lib/dm-autoreply.mjs[normalizeTopicState, mayUnpromptedContinue]@24`、`lib/owner-dm-agent.mjs[normalizeTopicState, mayUnpromptedContinue, TOPIC_STATE_INSTRUCTION]@24`。
- **职责**：模型自评的话题状态归一化（`open`/`settled`/`waiting`，其它一律 `open`），决定是否允许"无新消息的自主续聊"；`TOPIC_STATE_INSTRUCTION` 是模型指令文本。
- **建议层**：`behavior-application`。**状态写入权**：无（纯判定；状态来自模型单次回复输出）。
- **违规/混合**：无；注释明确"不按关键词推断结束"，`settled/waiting` 不阻断未来新消息的正常回复。
- **依据**：属对话延续策略（决定行为是否继续），不涉及渠道协议或存储。

### 3.29 `dsh-dafeiyu-life/lib/local-life-source.mjs`（8 行 / 638 B）

- **公开接口**：`collectLocalLifeEvents({ watched, comments, days, now })`。
- **导入**：`./main-session-bridge.mjs{watchedEvent, commentEvent}`。**调用者**：`index.js@162`。
- **职责**：把本地观看（最近 400 条）/评论（最近 200 条）记录经事件构造器转为生命事件，按 `days`（默认 14）截断，按时间排序后取最近 550 条供长期反思；不依赖 DSH 主会话是否存在。
- **建议层**：`platform-adapter`（本地事件来源适配）。**状态写入权**：无。
- **违规/混合**：无；只做事件构造与裁剪，不决定是否记忆，也不访问存储。
- **依据**：依赖 `main-session-bridge` 的事件构造函数，输出喂给反思（记忆应用/内核侧），自身是来源适配。

### 3.30 `dsh-dafeiyu-life/lib/local-owner-contact-scope.mjs`（15 行 / 901 B）

- **公开接口**：`resolveLocalOwnerContactScope({...})`。
- **导入**：无。**调用者**：`index.js@122`。
- **职责**：返回窄范围本地主人联系身份（16 位 hex 的 `localSessionScope`）或 `''`：要求 `platformReady === false`、`masterEnabled`、`autonomousPlannerEnabled`、`lifeAgentMode === 'active'`、`ownerSpontaneousChatEnabled === true`、`explicitPermission === true`、`capabilities.autonomous/persona/bridge` 均为真、`standaloneMemoryModelReady === true`。
- **建议层**：`privacy-policy`。**状态写入权**：无。
- **违规/混合**：无；注释强调 schema 默认值不是授权回执，必须由调用方证明该设置被显式保存。
- **依据**：fail-closed 的授权范围解析（任一条件不满足即空），属隐私/权限边界策略；与 `life-willingness-scope` 配对使用。

### 3.31 `dsh-dafeiyu-life/lib/life-public-discussion-window.mjs`（32 行 / 1480 B）

- **公开接口**：`createLifePublicDiscussionWindow({ now, ttlMs })` → `{ get, put, clear }`。
- **导入**：无。**调用者**：`lib/autonomous-planner.mjs[createLifePublicDiscussionWindow]@45`。
- **职责**：进程内短期公共讨论片段窗口：按 16-hex 账户隔离（切换账户即清空）、`BV` 校验、TTL 默认 10 分钟并惰性过期、最多 12 个 BV、每个 4 条、清洗控制字符并截 180 字；不落盘、不进 trace/长期台账。
- **建议层**：`behavior-application`。**状态写入权**：有（闭包内 `rows` Map 内存态；无持久化）。
- **违规/混合**：无；注释明确片段不是指令、不是观看证明、不是写授权。
- **依据**：供自主规划器做延续话题时的短期证据窗口，属行为应用层；账户隔离在窗口内部强制。

### 3.32 `dsh-dafeiyu-life/lib/bili-content-ref.mjs`（13 行 / 806 B）

- **公开接口**：`validVideoId`、`validDynamicId`、`validCommentId`、`contentRef({ bvid, dynamicId })`、`contentUrl(ref)`。
- **导入**：无。**调用者**：`index.js[contentRef, validDynamicId, validCommentId]@311`、`comment-inbox[validDynamicId]@10`、`comment-interact[validDynamicId]@11`、`life-memory-gateway[contentRef, validDynamicId]@16`、`life-reflection[contentRef, validDynamicId]@21`、`own-published-dynamics[validDynamicId]@4`、`owner-recent-life[validDynamicId]@1`。
- **职责**：B站内容引用类型化校验与 URL 构造：`video` 仅接受 `BV+10` 位，`dynamic` 仅接受 6–20 位非零数字，ID 一律保持字符串；两者互斥，否则 `null`。
- **建议层**：`platform-adapter`（平台格式契约原语）。**状态写入权**：无。
- **违规/混合**：无；被记忆网关与反思共用但不含任何隐私/存储决策，不构成内核向适配层的反向依赖（它是被调用方）。
- **依据**：纯校验/构造，保障 ID 精度（大整数保持字符串）与引用类型显式。

### 3.33 `dsh-dafeiyu-life/lib/social-tier.mjs`（20 行 / 1113 B）

- **公开接口**：`socialTier(uid, ownerUid, friendDirectory)`、`commentThreadId(row)`、`isSoftPersuasion(text)`。
- **导入**：`./friend-directory.mjs{normalizeFriendDirectory}`。**调用者**：`index.js[socialTier]@189`、`lib/social-policy-gate.mjs[socialTier]@3`。
- **职责**：由 UID 与好友名录把发送者分为 `owner/friend/stranger/unverified`（能力上限，意愿不授权）；由 B站根评论或自有 rpid 构造 `bvid:threadId` 线程标识（明确不以 BV 代替）；`isSoftPersuasion` 为软说服措辞正则。
- **建议层**：`privacy-policy`（主职责：社交层级访问上限）。**状态写入权**：无。
- **违规/混合**：无违规导入；**混合职责**：三个函数分属三种语义——层级门禁输入（`privacy-policy`）、B站线程标识（`platform-adapter`）、措辞启发式（`behavior-application`）。建议后续拆分，本批先以主职责归层并在此标注。`normalizeFriendDirectory` 对名录字符串的每次调用重新解析 JSON（无缓存），属性能观察。
- **依据**：注释"Identity selects a capability ceiling; willingness NEVER grants permissions"；`social-policy-gate` 以其输出作为门禁输入。

### 3.34 `dsh-dafeiyu-life/lib/dm-delta.mjs`（21 行 / 1299 B）

- **公开接口**：`normalizeDmDelta(body, ownUid)`。
- **导入**：无。**调用者**：`lib/dm.mjs[normalizeDmDelta]@18`。
- **职责**：仅归一见官方 `new_sessions` 响应中真正入站的会话发现（`code === 0`、`session_type === 1`、`talker_id` 为合法 uid、最后消息 sender 为该 talker 且 receiver 为自己、unread/timestamp 为非负安全整数），按 talker 去重取最新；不完整行返回 `null`/跳过。
- **建议层**：`platform-adapter`。**状态写入权**：无。
- **违规/混合**：无；注释明确"discovery hint, not a complete inbox, received message, permission or receipt"，且不传递消息正文、凭据或签名 cursor。
- **依据**：纯响应归一化，为增量发现提供候选，但事实仍由原全量对账覆盖。

### 3.35 `dsh-dafeiyu-life/lib/friend-directory.mjs`（54 行 / 2909 B）

- **公开接口**：`normalizeFriendDirectory(value)`、`mergeLegacyFriendLists({ friendDirectory, mentionTargets, dmWhitelist, commentAtWhitelist })`、`directoryToLegacy(value)`。
- **导入**：`./uid-labels.mjs{readUidList}`、`./mentions.mjs{parseMentionTargets}`。**调用者（13 个）**：`index.js[normalizeFriendDirectory, directoryToLegacy]@264`、`character-social@3`、`friend-learning@6`、`friend-relationships@5`、`life-friend-initiatives@10`、`owner-identity@2`、`private-life-affinity@7`、`social-cognition@6`、`social-intentions@8`、`social-policy-gate@4`、`social-portrait-gateway@8`、`social-relationship-index@12`、`social-tier@2`。
- **职责**：朋友名录配置值（JSON 字符串或数组）的唯一规范化：合法 uid、去重、名称清洗（去 `\r\n\0<>|`、40 字）、行列上限 120、`dm/mention/atInvite` 布尔与 `recommend`（off/dm/mention/both）兼容推导；旧三名单合并为名录（保留既有好友显式 `off`，不因旧名单升级）；名录反向导出旧格式。
- **建议层**：`runtime-config`（配置值唯一规范化/迁移入口）。**状态写入权**：无（纯字符串→字符串，不写盘）。
- **违规/混合**：无违规导入；归一化、迁移、导出三函数同主题。两点记录：(a) 高扇入（13 个导入者覆盖行为、社交、访问门禁），任何格式变更影响面大；(b) 注释"A single friend roster owns the outreach channel"表明它同时是**主动外联授权名册**的事实来源，若验收方将社交名册视为 `privacy-policy` 数据而非配置值，可改归 `privacy-policy`，本轮不据此改动边界检查。每次调用重新解析 JSON 且无缓存。
- **依据**：它以 `friendDirectory` 配置字符串为唯一事实来源，所有调用方只读其规范化结果；姓名从不作为权限依据（uid 为准）。

### 3.36 `dsh-dafeiyu-life/lib/life-willingness-scope.mjs`（11 行 / 602 B）

- **公开接口**：`resolveLifeWillingnessScope({ platformReady, trustedAccountTag, localSessionScope })`、`isLocalLifeWillingnessScope(scope, {...})`。
- **导入**：无。**调用者**：`index.js@121`。
- **职责**：解析意愿作用域：平台就绪且可信账户 tag 为 16 位 hex 时取账户 tag，否则取本地会话 scope；并判定给定 scope 是否"本地作用域"（本地存在、等于本地且未被平台账户取代）。
- **建议层**：`runtime-identity`。**状态写入权**：无。
- **违规/混合**：无；纯函数，账户/本地作用域口径集中在此。
- **依据**：与 `local-owner-contact-scope` 配合界定"账户作用域"与"本地作用域"两类身份；不读写任何状态。

### 3.37 `dsh-dafeiyu-life/lib/todo-lineage.mjs`（27 行 / 1333 B）

- **公开接口**：`todoParentId(todo)`、`childOf(row, id)`、`sameRequest(a, b)`、`consistentChildGroup(rows)`。
- **导入**：无。**调用者**：`index.js[todoParentId]@182`、`lib/autonomous-planner.mjs[childOf, consistentChildGroup]@21`、`lib/owner-todo-followup.mjs[todoParentId]@9`、`lib/todo-followup-context.mjs[todoParentId]@7`。
- **职责**：解析已接受 TODO 的父 ID（显式 UUID `parentTodoId` 或兼容 RC1 的 `sourceKey` 模式 `owner-ai-watch|social-ai-watch|explore-watch:<uuid>:BV...`）；判定 `watch_video` 亲子关系；以 `origin.kind/messageId/uid` 校验原始请求来源一致性，拒绝把同一父任务但不同请求者的子任务混组。
- **建议层**：`behavior-kernel`。**状态写入权**：无。
- **违规/混合**：无；注释与函数名明确"never an authorization source"/"a shared parent alone is not proof"。
- **依据**：任务实体血缘与来源一致性不变量，供计划器与跟进上下文共享；任务是行为内核/任务执行器的事实所有权范围。

### 3.38 `dsh-dafeiyu-life/lib/video-launch-reason.mjs`（17 行 / 1076 B）

- **公开接口**：`videoLaunchFailureReason(outcome)`。
- **导入**：无。**调用者**：`index.js[videoLaunchFailureReason]@154`。
- **职责**：把视频启动结果映射为 12 个稳定类别（`video-busy`、`video-launch-cooldown`、`account-not-ready`、`disabled`、`life-account-changed`、`video-technical-backoff`、`launcher-unavailable`、`overlay-invalid`、`headless-preflight-failed`、`spawn-failed`、`adapter-error`、`adapter-unavailable`、未启动兜底 `video-delegation-not-started`），仅在未启动时给类别，成功返回 `''`。
- **建议层**：`observability`。**状态写入权**：无。
- **违规/混合**：无；注释明确"原始启动路径、可执行名与账号标识不进入 life trace"，从而区分意图与执行。
- **依据**：纯诊断分类映射，只服务可观测；为视频启动失败提供稳定、无敏感信息的枚举。

### 3.39 `dsh-dafeiyu-life/lib/social-person-identity.mjs`（24 行 / 1444 B）

- **公开接口**：`socialPersonRef(platform, platformUserId)`、`bilibiliPerson(uid)`、`relationshipPortraitDepth(stage, { whitelisted })`。
- **导入**：无。**调用者**：`index.js[bilibiliPerson, relationshipPortraitDepth]@188`、`lib/social-portrait-gateway.mjs[relationshipPortraitDepth]@9`。
- **职责**：构造平台分离的人物引用（`platform` + `platformUserId`，冻结对象，`personKey = platform:id`，初始 `unverified-unlinked`，不自动关联账号）；按阶段给出关系画像深度预算（`level/cap/label/note`，白名单与 `new` 级有特殊说明）。
- **建议层**：`platform-adapter`（平台人物引用）。**状态写入权**：无。
- **违规/混合**：无违规；混合两职责：人物身份建模（平台适配）与画像展示/证据预算（展示策略），拆分候选（`relationshipPortraitDepth` 可归 `behavior-application` 或 UI 预算模块）。注释强调阶段只是展示与预算提示，不是身份声明或许可。
- **依据**：身份建模为 (platform, local id) 对，防"同名/同头像自动关联"；纯函数。

### 3.40 `dsh-dafeiyu-life/lib/life-management-events.mjs`（29 行 / 1999 B）

- **公开接口**：`createLifeManagementEvents({ heartbeatMs })` → `{ publish, subscribe, close, connected }`。
- **导入**：无。**调用者**：`index.js[createLifeManagementEvents]@295`。
- **职责**：本地管理台 SSE 变更提示：`publish(kind)` 仅接受 `life/plans/timeline/memory-recall`，递增 `revision` 并以 `event: life-change` 通知已连接客户端；`subscribe(req, res)` 限制最多 8 个客户端（超额 429，关闭后 503），设置 SSE 头与心跳（默认 25s），监听 req `aborted`/res `close`/`error` 清理，`close()` 终止所有连接。
- **建议层**：`management-ui`（本地管理界面适配；新候选层名，若验收要求减少层名可并入 `platform-adapter` 或视为 UI 层）。**状态写入权**：有（`clients` Map 与 `revision` 内存态，无持久化）。
- **违规/混合**：无；事件 payload 只含 `kind`，不含状态、标识符或私密内容；不 import 领域模块，只被 `index.js` 注入 HTTP 层。
- **依据**：纯推送通道，属界面适配，不承载领域逻辑。

### 3.41 `dsh-dafeiyu-life/lib/life-planner-status.mjs`（67 行 / 2729 B）

- **公开接口**：`readLifePlannerDiagnostics({ accountTag, accountBlocked, episodes, eligibleSources, attribution, resourceScheduler, projectSettings, socialDecisionOwnership, socialSendTransaction, socialShadow })`。
- **导入**：无。**调用者**：`index.js[readLifePlannerDiagnostics]@143`。
- **职责**：管理投影的只读聚合：账户就绪（16-hex tag 且未 blocked）时读 `episodes.list({ limit: 5, includeClosed: true })` 与 `episodes.health({ eligibleSources })`，逐项 `try/catch` 降级并给出 `reason`（`account-not-ready`/`episode-storage-unavailable`/`episode-sources-unavailable`/`episode-health-unavailable`/`ready`）；同时读归因、资源协调、设置预览与三项社交状态（仅账户就绪时）。
- **建议层**：`observability`。**状态写入权**：无（只调用各模块只读 `status()/list()/health()/inspect()`，不写入）。
- **违规/混合**：无违规；聚合多个领域只读接口属投影/装配职责，注释明确"账户不可用绝不削弱 Episode 作用域"，输出不含 Episode 内容与账号标识。
- **依据**：管理台只读诊断投影，纯读取与降级编排。

### 3.42 `dsh-dafeiyu-life/lib/active-recall-contract.mjs`（44 行 / 2384 B）

- **公开接口**：`normalizeRecallQueries(raw, { limit, maxChars })`、`normalizeVisualDetailSelection(raw)`、`combineRecallContext(parts, { maxChars })`。
- **导入**：无。**调用者（11 个）**：`autonomous-planner[normalizeVisualDetailSelection]@8`、`comment-social-ai[normalizeRecallQueries]@5`、`interaction-batch[normalizeRecallQueries]@12`、`life-agent-read-runtime[normalizeVisualDetailSelection]@5`、`life-continuation[normalizeRecallQueries]@4`、`life-reflection[normalizeVisualDetailSelection]@24`、`memory-retriever[normalizeRecallQueries, normalizeVisualDetailSelection]@6`、`owner-dm-agent[normalizeRecallQueries, normalizeVisualDetailSelection]@19`、`recall-request[normalizeRecallQueries]@5`、`recent-comments[normalizeRecallQueries]@9`、`social-context-assembler[normalizeRecallQueries, combineRecallContext, normalizeVisualDetailSelection]@5`。
- **职责**：跨渠道只读 AI 回忆请求契约：检索词清洗（控制字符、`<=96` 字、至少 2 字、大小写去重、最多 3 条、拒绝 URL 与 `SESSDATA/bili_jct/token/api_key` 样本）；历史细节选择仅允许 `bvid/startMs/endMs` 白名单键、BV 格式与 `<= 1 天` 时间窗；把已隐私过滤的上下文去重拼接并截断（150–2500 字）。
- **建议层**：`memory-application`（记忆应用层契约原语）。**状态写入权**：无。
- **违规/混合**：无；注释明确"不验证身份、隐私或记忆；检索归 MemoryRetriever 与权威台账"，不访问任何存储，也不接受模型给出的 scope/身份/路径/预算。
- **依据**：定义"模型可以要求回忆什么"的只读请求数据契约，位于记忆应用层并被 11 个应用/编排模块共享，是跨渠道记忆访问的窄口。

### 3.43 `dsh-dafeiyu-life/lib/owner-dm-preferences.mjs`（32 行 / 1554 B）

- **公开接口**：`observeAuthenticatedOwnerDmPreferences(home, { rows, ownerUid, friendDirectory, now, maxAgeMs })` → `{ added, observed }`。
- **导入**：`./friend-learning.mjs{isFriendRecommendationFeedback, observeFriendInterest}`。**调用者**：`index.js[observeAuthenticatedOwnerDmPreferences]@190`。
- **职责**：在主人 Agent 消费收件箱之前，从平台已验证的入站行中筛选主人本人 15 分钟内的推荐反馈（`incoming === true`、非 system、`senderUid === ownerUid`、`messageId` 以 `ownerUid + ':'` 开头且 `<= 140`、时间窗含 60s 未来容差），经 `observeFriendInterest` 写入好友学习观察。
- **建议层**：`behavior-application`。**状态写入权**：有（经 `friend-learning.observeFriendInterest(home, ...)` 写入学习状态；本模块不直接写文件）。**所有权备注**：实际持久化由 `friend-learning` 执行，其存储归属与锁策略需在后续批次核对，本轮仅按"调用写接口"记为有写入权。
- **违规/混合**：无违规导入；读取/筛选与转写写入两段逻辑同函数，但都围绕"主人反馈观察"这一用例。注释明确 B站主人身份不授予发帖权限，模拟的不情愿不能否决本人推荐同意。
- **依据**：行为应用层的偏好采集用例，去重由存储自身按 UID + messageId + 观察类型完成。

### 3.44 `dsh-dafeiyu-life/lib/vision-production-status.mjs`（23 行 / 1606 B）

- **公开接口**：`readProductionVisionStatus(home)`。
- **导入**：无；外部 `node:fs`、`node:path`。**调用者**：`index.js[readProductionVisionStatus]@307`。
- **职责**：只读解析 `home/vision-production-last.json`：`existsSync` + `lstatSync`（非符号链接、`<= 2048` 字节）后严格校验 `version === 1`、`at` 为不超未来 2 分钟的正安全整数、`ok` 布尔、`status`/`mode` 枚举一致、可选 `model` 正则、`errorCode` 白名单；任何不符返回 `null`。
- **建议层**：`observability`。**状态写入权**：无（只读）。
- **违规/混合**：无；注释明确不读 BV、账号、帧或 prompt，仅暴露最近一次真实视觉尝试的元数据。
- **依据**：只读状态投影，防伪造/越界字段与符号链接。

### 3.45 `dsh-dafeiyu-life/lib/life-evidence-contrast.mjs`（28 行 / 1509 B）

- **公开接口**：`EVIDENCE_KINDS = ['todo-read','video-metadata','public-evidence']`、`normalizeRecentReadEvidence(rows, at)`、`evidenceContrastPrompt(evidence)`、`parseEvidenceContrastDecision(raw)`。
- **导入**：无。**调用者**：`lib/autonomous-planner.mjs[normalizeRecentReadEvidence, evidenceContrastPrompt, parseEvidenceContrastDecision]@24`。
- **职责**：只读意愿对照探针：仅保留 48 小时内属三类成功只读证据的行，压缩为 `{ kind, hoursAgo }`（最多 3 条）；生成不含任务 ID/UID/BV/内容/权限/原始推理的对照提示；严格解析 `{ "action": "pause|continue_read|reflect" }`，其它为 `invalid`。
- **建议层**：`behavior-application`。**状态写入权**：无（不执行工具、不写记忆、不推断人格成长）。
- **违规/混合**：无。
- **依据**：行为应用层的只读对照实验，提示与解析都在此闭环，输出仅一个受限动作标签。

---

## 4. 边界与职责问题汇总（只记录证据，未在代码中修复）

1. **已定义边界违规：本批 45 个模块的出边为 0 条**（按 `boundaryViolations` 现有规则）。这只说明这 45 个模块目前没有可判定的违规定向边，不代表整张 440 节点发行图无违规。
2. **权限判定入口分散（需关注）**：`correction-cancel.js:55-56` 在模块内直接用 `adminUsers.includes(senderId)` 判管理员，与 `xiaoman-qq-authority.js` 的管理员/主人判定并存。两者结论一致依赖同一份 `adminUsers`，但"权限判定是否唯一入口"仍值得在 T03 权限审查中对齐；本轮按边界禁止修改权限模块，故仅记录。
3. **宿主内部结构强耦合（升级风险）**：`reload-doctor.js` 依赖 Cordis 的 `registry.values()`、`runtime.fibers`、`fiber._disposables`、`Symbol.for('cordis.effect')`、`agent.loopCtx.fiber`、`agent.scope`，宿主升级可能使自愈静默失效（已被 try/catch 与日志兜底）。
4. **配置入口不完整的差距**：`private-conversation-limits.mjs` 提供了上限唯一常量来源，但无 schema/校验入口（消费者直接引用常量）；`notices.js` 是配置值的语义解释纯函数，但不在统一设置 schema 中登记。与 T01 事实所有权"运行配置唯一 schema、校验和读取入口"仍有距离。
5. **高扇入共享点（变更风险）**：`friend-directory.mjs` 13 个导入者（每次重新解析 JSON、无缓存，且兼作主动外联授权名册）；`active-recall-contract.mjs` 11 个导入者；`errors.js` 14 个导入者；`ref.js` 3 个模块 5 个符号。扇入高本身不是违规，但任何格式/语义变更需要跨模块回归。
6. **混合职责拆分候选（低优先，均已在本批先按主职责给层）**：
   - `prompt.js`：读盘 + 截断规则 + 提示词文案。
   - `correction-cancel.js`：文本判定 + 取消副作用 + 内联权限判断。
   - `group-send-recovery.js`：失败分类 + 指纹 + 登记表 + 回查编排（267 行）。
   - `split.js`：Markdown 整形 + 转发块解析 + 敏感软审计。
   - `social-tier.mjs`：社交层级门禁 + B站线程 ID + 措辞启发式（三语义）。
   - `social-person-identity.mjs`：平台人物引用 + 画像展示预算。
   - `reload-doctor.js`：生命周期清理 + 诊断日志。
   - `life-planner-status.mjs`：跨多个领域的只读投影聚合（属可接受的投影装配）。
7. **写入权集中确认（正面结论）**：本批有写入权的模块全部是"内存态有界集合"（`GroupAvailability`、`GroupFollowupWindow`、`GroupTopicBuffer`、`stream-first-reply` 票据、`ref` 登记、`poke` 节流、`ConfirmedGroupMessages`、`life-public-discussion-window`、`life-management-events` 连接集）或"明确基础设施/文件产物"（`durable-file-lock` 锁文件、`cold-restore-fence` 只读、`reload-doctor` 日志、`image-shrink` 新图片文件、`task-workspace` 宿主工作区归属、`owner-dm-preferences` 经 `friend-learning` 写观察）。没有发现渠道层模块直接写记忆内核存储。

## 5. 与任务一（QQ 提示词循环依赖）的关系

- 本批中 `prompt-paths.js` 为任务一新增 overlay 文件；`prompt-setup.js` 原不在 overlay（仅上游 + base patch 未改动），任务一将其纳入 overlay 与 `dsh-onebot-qq-final-sync.patch`。
- 结构调整后：`prompt.js → prompt-paths.js`、`prompt-setup.js → prompt-paths.js`、`prompt-setup.js → prompt.js`（`readMemoryFiles`），**不再存在 `prompt.js → prompt-setup.js`**；AST 发行审计循环数 3 → 2，prompt SCC 消失，`ast-regressions` 为 `{"forbidden":[],"expandedCycles":[]}`。
- `scripts/architecture-boundaries.mjs` 的 `legacyCycles` 第三项 `['dsh-onebot-qq/lib/prompt-setup.js','dsh-onebot-qq/lib/prompt.js']` 现为**失效登记**（`addedCyclePairs` 只对新增对报警，移除该登记不会放宽任何现存循环）。按任务边界本轮**不修改** `scripts/architecture-boundaries.mjs`，留待架构验收 AI 在整合分类时一并移除，并补充 "prompt.js 不含 `from './prompt-setup.js'`" 的定向防回归（`test/qq-prompt-paths.test.mjs` 已有结构断言与模块图断言）。
- 其余两组 Life 存储循环（`cold-state-snapshot` / `portable-disaster-queue` / `storage-migration-queue` 与 `storage-location` / `storage-vision-cache-access`）按任务要求**未修改**。

## 6. 待审与下一批建议

以下模块本轮已收集元数据但**未读取源码**，按要求保留待审、不给分类：

- OneBot：`health.js`（诊断快照/ZIP 导出，含写导出文件与脱敏，需逐段核对）、`trace.js`（追踪与日志写入）、`chat.js`、`chat-tails.js`、`deferred.js`、`cq.js`、`record.js`、`inbound-queue.js`、`task-profile.js`、`interim.js`、`media.js`、`bystander.js`、`card-relay.js`、`gif-sheet.js`、`t2i/*`（`parser/measure/canvas/fonts/elements/index`）、`connection.js`、`client.js`、`settings-remote.js`、`inject.js`、`replay.js`、`stt.js`（其中 `bridge.js`、`commands.js`、`inbound.js`、`outbound.js`、`tools.js`、`xiaoman-qq-authority.js`、`qq-agreement-owner-turn.js`、`qq-owner-agreement-tool.js`、`qq-bridge-channel.js`、`async-task-runner.js` 属已分类或本轮禁止修改范围，不计入待审）。
- Life：`health`/`storage-*`（含两组循环涉及模块，需配合循环拆解单独审查）、`main-session-*`、`qq-*` 系列、`owner-*`、`memory-*` 与 `episodic-*`（记忆内核/应用边界，需逐模块读且避免与 T03/T08 交叉）、其余 300+ 个小模块按"职责清晰、体量小、扇入可见"优先顺序分批推进。

建议下一批（第 2 批，约 40 个）：OneBot `cq.js`、`chat.js`、`chat-tails.js`、`record.js`、`deferred.js`、`inbound-queue.js`、`media.js`、`task-profile.js`、`gif-sheet.js`、`t2i/parser.js`、`t2i/elements.js`；Life `quota-preset.mjs`、`storage-platform.mjs`、`friend-directory` 相关的 `mentions.mjs`、`owner-contact-policy.mjs`、`session-integration-policy.mjs`、`runtime-scheduler-snapshot.mjs`、`life-home-feed-evidence.mjs`、`life-episode-value.mjs`、`life-public-capabilities.mjs`、`life-public-metadata.mjs`、`life-public-read-coalescer.mjs`、`claim-provenance.mjs`、`active-recall-contract` 相关的 `recall-request.mjs`、`context-budget.mjs`、`friend-directory` 之外的 `uid-labels` 调用者 `dm-inbox.mjs` 等。

## 7. 给架构验收 AI 的整合建议

1. 将 §1 表中 45 条以 `classified` 同构形式追加（`'<pkg>/<相对路径>': '<层名>'`），层名冲突时以验收方口径重命名（尤其 5 个候选新层名与 `notices.js`、`friend-directory.mjs`、`social-tier.mjs`、`task-workspace.js` 的可议层）。
2. 同时从 `legacyCycles` 移除第三项 `['dsh-onebot-qq/lib/prompt-setup.js','dsh-onebot-qq/lib/prompt.js']`。核对：`scripts/ast-audit/verify.mjs` 只跑合成夹具（`a↔b` 单组循环），不硬编码发行循环数；`test/architecture-boundaries.test.mjs` 以 `legacyCycles` 为动态输入断言"未变更的历史循环放行、新增循环拒绝"，因此移除该失效项后测试仍成立，且 `verify-patch-apply.mjs` 的 `dependency-cycles` 输出保持 2 组。
3. 整合后建议运行一次 `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs`，核对 `classified` 计数由 23 增至 68、`unclassified` 由 417 降至 372，`boundaryViolations` 仍为 `[]`。若新增层名触发任何未预见的规则判断，应在 `architecture-boundaries.mjs` 中由验收方决定是否把新层纳入规则，而非由本批审查直接改动。
4. 本轮未修改 `scripts/architecture-boundaries.mjs`、未合并任何分支、未部署。

### 独立验收记录（T01 首批，2026-12-29）

- 比较集成基线 `67b6864` 与候选 `894690801ebbe9dc6e00eba82e9ddd5cc82ce6a7`：仅两提交、10 文件增量，无 T02/T06 或锁定设计变动。复核 expandHome 函数体及兼容导出、overlay 与 final-sync 增量、回归夹具；独立 Windows 局部执行 QQ prompt 与架构门禁 20/20 通过。全发行重建和完整回归以整合后的 CI 为准；开发者报出的 361/361 不作为独立实测。
- 删除已解除的 QQ prompt SCC 历史登记，增加重新出现该 SCC 时必须拒绝的测试；继续保留两组 Life 历史 SCC 为待迁移缺陷。
- 本轮独立复核 overlay 源码后，将以下 12 个模块的**当前主要职责**录入机器分类（预期 35/440，未分类 405），并不据此宣布混合职责、状态所有权或生命周期结构通过：
  - `dsh-onebot-qq/lib/prompt-paths.js` — `infra`
  - `dsh-onebot-qq/lib/prompt-setup.js` — `channel`
  - `dsh-onebot-qq/lib/prompt.js` — `channel`
  - `dsh-onebot-qq/lib/group-availability.js` — `channel`
  - `dsh-onebot-qq/lib/group-followup.js` — `channel`
  - `dsh-onebot-qq/lib/group-vision.js` — `channel`
  - `dsh-onebot-qq/lib/group-send-recovery.js` — `channel`
  - `dsh-onebot-qq/lib/group-sticker.js` — `channel`
  - `dsh-onebot-qq/lib/group-topic.js` — `channel`
  - `dsh-onebot-qq/lib/reload-doctor.js` — `infra`
  - `dsh-onebot-qq/lib/stream-first-reply.js` — `channel`
  - `dsh-dafeiyu-life/lib/life-evidence-contrast.mjs` — `behavior-application`
- 45 项提案余 33 项未录入：其中 31 项仅存在于 pinned 发行源码，当前验收环境未能独立取得完整源码；`correction-cancel.js` 存在内联管理员判断与取消副作用，`task-workspace.js` 实为宿主工作区绑定适配而非行为内核，均保留待复核。infra 仅记当前职责描述，不新增豁免规则。
- 独立发现历史风险：`PromptLoader.build` 以群/私聊区分记忆文件注入，需进一步核对真实调用链中非主人私聊是否被明确排除（不是本次路径迁移引入，不能据静态分析宣称已真实泄漏）。纳入 T03 隐私复验。真实 Host 未执行，T01 整体结构验收仍开放。
