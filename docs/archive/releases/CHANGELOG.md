# 更新日志

面向两个上游包：`dsh-dafeiyu-life@2.8.7`、`dsh-onebot-qq@0.12.1`。版本号只描述本套件自己（`overlay/` + `scripts/` + `test/` + 文档），不代表上游。

每条都标了**验证方式**：`离线已验证` = 仓库内 `node scripts/check-all.mjs` 覆盖；`未验证` = 需要真实 QQ / 真实 DSH 环境才能确认，仓库里没有自动化证据。

## [0.3.0] - 2026-12-28

把 0.2.1（2026-12-27 15:52）之后本机安装版 `dsh-onebot-qq@0.12.1` 与 `dsh-dafeiyu-life@2.8.7` 上**我们自己改出来的全部功能**同步进开源套件；只是装来用的第三方插件（memewiki、whale-widget、game-daily、dsh-purge、persona 等）与本机实例配置/数据（含 Life 实例额度 350）不纳入。overlay 只收改动过的文件：life 41 个（修改 32 + 新增 8 + 1 个与上游一致、为离线测试解析模块图保留）、onebot 28 个（修改 15 + 新增 13）；`patches/dsh-dafeiyu-life.patch`（491285 字节）与 `patches/dsh-onebot-qq.patch`（298577 字节）由 `scripts/make-patches.mjs` 从官方 tarball 重新生成。

### 新增

- **主人私聊流式首泡（最终替代固定回执/看门狗/模型自行预告）**：新增 `overlay/dsh-onebot-qq/lib/stream-first-reply.js` + `bridge.js` 订阅宿主真实瞬态事件 `agent/assistant-stream`。只对主人 QQ 私聊带真实 `message_id` 的消息签发 `chatId+sessionId+sourceMessageId+turn` 票据；只取模型可见 `text-delta`（`reasoning-delta` 永不外发，`tool-call-delta` 只识别工具步），第一段完整可见文字（句号/问号/叹号/换行/双省略号，超长无标点 `streamFirstReplyMaxChars` 默认 360 兜底；短最终回复在 attempt `end` 帧整条）立即经原出站先发；durable `assistant/message`/`turn/end` 按实际已送达原始片段做前缀对齐，只补尾段不重发首泡；模型重写后最终文不含已发首泡时当新答案发，避免丢答案。**只有推理/工具调用、没有可见文字时零发送，不伪造回执**。`friend_recall/group_recall`/`/stop` 等取消未送达片段；已确认送达的首泡物理上不可撤回。配置 `streamFirstReplyEnabled`（默认 `true`）、`streamFirstReplyMaxChars`（默认 360，40–1000）。`离线已验证`：`test/qq-arch-upgrade.test.mjs` A + `test/qq-stream-reply-drop.test.mjs`（分界/推理不外发/无文字不伪造/首段即发/尾段对齐不重/迟到重复帧忽略/撤回/新消息取消只在 pending/已绑定回合活跃票据不被插话误取消）。`未验证`：真实 QQ 自然长任务的首段到达时间、多段/代码块切分、真实最终尾段送达。
- **显式后台长任务 `/task`**：新增 `overlay/dsh-onebot-qq/lib/async-task-runner.js`，`bridge.js::launchTaskAgent/tryHandleCommand/onSessionEvent` 接线。只允许**管理员本人私聊**（严格 `private:<userId>` 且目标=发送者）；群聊即使管理员、非管理员私聊、目标不匹配一律拒绝且不启动、不向群发外溢提示。`/task <内容>` 先发零模型编号回执（`已接单 Tn，后台处理中…`），再用 `ctx.agents.create` 新建独立 `onebot-task-*` session（配置 unrestricted 预设+默认模型，不装 QQ 工具、不占 chat↔session 映射，主对话照常收发），只采集独立会话可见 `text` 块，完成/失败/取消结果主动发回原管理员私聊；`/task status [Tn]`/`list`、`/task cancel Tn`、`/task help` 零模型。全局并发 2、排队 8、超时 30 分钟（请求取消并回失败）、任务 ≤8000 字、回传 ≤3500 字。状态原子写 `<media>/onebot/onebot-async-tasks.json`；重载/重启不重放运行中任务（标 failed 中断），停止时排队标 cancelled，终态未通知项在连接可用后补发；通知先持久化 claim 再发，至多一次（极端崩溃窗口可能漏一条、不重复）。配置 `asyncTasksEnabled`（true）、`asyncTasksMaxConcurrent`（2）、`asyncTasksMaxQueued`（8）、`asyncTasksTimeoutMs`（1800000）、`asyncTasksMaxPromptChars`（8000）、`asyncTasksMaxResultChars`（3500）。没有进度流、`qq_async_task` 工具、部分结果续跑。`离线已验证`：`test/qq-arch-upgrade.test.mjs` B（权限拒绝、编号回执、完成/失败/取消通知、只取可见正文、状态查询、落盘、重启不重放、补发一次防重复）。`未验证`：真实 `/task` 跑完模型任务并主动回传的端到端（本机安装版重载后 `onebot-async-tasks.json` 仍 `{tasks:[],nextSeq:1}`）。
- **群普通文本发后回查（绝不盲重发写）**：新增 `overlay/dsh-onebot-qq/lib/group-send-recovery.js`，`outbound.js::sendMsg` 接入，`connection.js::OneBotActionError` 保留 `retcode/wording`。只对群 `send_msg` 纯文本（可前置 reply 引用）的歧义失败（retcode 241 / `result=241` / delivery was not confirmed / 超时 / ECONNRESET / socket hang up / 连接断开 / 结果未知等）只读 `get_group_msg_history(group_id,count=12)`，默认延迟 250/650ms、总预算 4000ms；按当前 bot 账号、群、时间窗（开始前5s~当前后15s）、正文+引用 ID 精确指纹、无媒体、未确认 ID 核对；命中即按成功返回该 ID 并走正常 `onMessageSent`（续期活跃期/话题时间线），**绝不重发写请求**；确认未发/历史不可用/形状不认识/接口异常/媒体都保留原错误不自动重发。永久错误 120/110/禁言/退群优先不回查并触发退避。已确认 ID 有界 LRU（≤200 个 `selfId:groupId` 桶、每桶 ≤250）。配置 `groupSendRecoveryEnabled`（true）、`groupSendRecoveryDelaysMs`（`[250,650]`）、`groupSendRecoveryHistoryCount`（12）、`groupSendRecoveryProbeTimeoutMs`（4000）。`离线已验证`：`test/qq-arch-upgrade.test.mjs` C（含 overlay 真实 `OutboundPipeline.sendMsg` + 最小桩兄弟模块集成：命中按成功、未找到/历史不可用保留原错误、永久错误不回查、写请求只发一次、媒体不回查、ID 隔离有界）。`未验证`：真实 LLBot 241/歧义错误样本与历史延迟/字段形状。
- **群禁言/被踢/离群/120 有界退避与恢复后等显式 @**：新增 `overlay/dsh-onebot-qq/lib/group-availability.js`；`connection.js` 放行 `group_ban/group_decrease/group_increase/group_recall/friend_recall` notice，`index.js::onNotice` 先交 bridge 再走原戳一戳。每群独立内存态 `mutedUntil/notInGroup/requiresMention`；只认目标为 bot 自身的 notice，缺时长 ban 默认 5 分钟、所有退避封顶 24h 绝不永久静音。硬暂停（禁言窗口/不在群）：该群入站（含 @/命令）派发前拦截、不喂旁观、不主动插话、不接话；清空该群活跃期、旁观缓冲、入站合并槽、离线队列、deferred 超时补发；`sendToChat/sendMsg/sendForward` 暂停；私聊与其他群不受影响。`lift_ban`/到期/被踢后 `group_increase`/发送遇 120/110 解除硬暂停后仍需一次**真正的 `@机器人` 段**（`atBotHit`，不含唤醒词/引用/戳一戳/@全体）才恢复主动发言；群发送 120 → 默认 60s 退避，110 → notInGroup。状态不落盘，重载清空。配置 `groupBackoffDefaultMs`（300000）、`groupSendErrorBackoffMs`（60000）、`groupBackoffMaxMs`（86400000）。`离线已验证`：`test/qq-arch-upgrade.test.mjs` D（超长/缺时长/异常字段、上限、解禁/到期/回群/120/110、等显式 @、群隔离与私聊隔离）。`未验证`：真实禁言/被踢 notice 与恢复节奏。
- **热重载后群会话陈旧写句柄自愈**：新增 `overlay/dsh-onebot-qq/lib/reload-doctor.js`；`index.js::lifecycle` 在 `bridge.start()` 前 `await releaseStaleOnebotFibers(ctx,{mediaDir,log})`。修复群聊偶发「当前会话正被另一个实例占用，为避免丢失上下文未新建会话，请重启 DSH 宿主后再试。」根因不是双开，而是旧实例遗留的 idle 孤儿 Agent（`onebot-group-*`）仍占宿主 session 写句柄。只对 Cordis runtime 名**严格等于** `dsh-onebot` 的其它旧 fiber 调其原生 `dispose()` 并等 `inertia` 落定；随后把 `ctx.agents` 中 `onebot-*` 遗留 Agent 交回宿主 `dsh-agent-loop` 自己登记在 loop fiber 上的 `agentLoop.scope(<id>)` effect disposer 执行原生 teardown（cancel→whenIdle→scope.dispose→data.close 释放写句柄→detach）；不伪造句柄、不删会话文件/映射、不动主 GUI/主会话/其它插件，严格全名避免误伤同包 `OnebotSettingsRemote`；日志只写元数据到 `<media>/onebot/reload-doctor.log`。`离线已验证`：`test/reload-doctor.test.mjs`（同名旧 fiber 清理、不碰伴生/其它插件、孤儿 Agent 走原生 disposer、主 GUI Agent 不动、只写元数据、接线顺序）。`已验证（真实进程内，本机安装版）`：10:31 日志列出一个遗留 `onebot-group-*` 及其宿主 disposer，调用后 `settled=true stillLive=false`，该 id 从宿主 `agents` 消失；随后外部只读探测 Windows 命名信号量确认群与当前私聊写句柄由新实例正常持有，群会话日志同秒追加 `session/end-seed`、映射保留、LLBot 重连/心跳正常，DSH 宿主进程未重启。`未验证`：本轮重载后的自然群消息完整回合截至发布未采样。
- **群聊接话活跃期（12-27 23:15 本机补丁，0.3.0 才进入 overlay）**：新增 `lib/group-followup.js`；`groupFollowupWindowSeconds` 默认 90（0 关闭）。被真正叫到（@/引用小满/唤醒词/戳一戳）或机器人真正发出群消息（最终回复、interim、回执类、t2i 图卡、媒体工具、合并转发）后该群进入滑动窗口；窗口内未 @ 的普通群消息不再直接丢旁听，而是带 `[群聊活跃期]` 提示交给模型判断是不是在对它说（是就自然接，不是仅回 `[[不回]]`）。斜杠命令、引用他人、显式 @ 他人/@全体、空消息不候选；系统提示 `armFollowup:false`、发送失败、模型沉默不续期。状态仅内存。`离线已验证`：`test/onebot-group-safety.test.mjs` 静态覆盖关键接线；本机旧回归曾 PASS，真实群曾采样到活跃期候选进入模型（未采样到明确回复）。
- **群聊话题回溯**：新增 `lib/group-topic.js`；`groupTopicContextEnabled` 默认 true、`groupTopicMaxMessages` 40、`groupTopicMaxChars` 3000、`groupTopicGapMinutes` 10、`groupTopicMaxAgeMinutes` 180。每群内存时间线容量 160（含未 @ 的白名单群消息与小满自己的真实发言）；被直接叫到时从当前句往上回溯，时间空档/条数/字数/回看时长任一经触界即停；排除当前句、按时间从早到晚、单条压一行、尖括号换 `‹›` 防伪造闭合，整段包进 `<user_message qq="" nickname="群聊话题回溯">` 数据边界，提示模型自己判断话题起点并按整个话题回答；活跃期候选不重复带。`离线已验证`（静态接线与模块语法）；`未验证`：真实群话题理解效果（安装版曾采样回归 PASS，真实效果待观察）。
- **群聊受控表情包**：新增 `lib/group-sticker.js`；`groupStickerEnabled` 默认 true、`groupStickerCatalogFile` 默认空（本机示例指向 `<WORKSPACE>/stickers/catalog.json`，catalog 属实例数据不进仓库）、`groupStickerMaxPerReply` 默认 1。只认本地 catalog 登记 ID，群直答/活跃候选附可选提示，模型合适时回复末行单独写 `[[表情:ID]]`；出站剥标记（兼容全角冒号）、只保留已有 ID 且 ≤1 张，文字照常发完后读本地图片 base64 经 `send_msg` 发图；纯标记只发图、未知 ID 剥掉不发图、仅群聊生效；**不放开成员 `qq_*` 工具**（仍 `memberTools: none`），模型不能指定任意路径/URL。`离线已验证`（静态接线/真实模块依赖语法）；`未验证`：真实群模型是否稳定选对表情包。
- **群图片/表情包经 Life 视觉识别**：life `lib/qq-owner-bridge.mjs` 新增 `describeQqImage(input)`（只接受 `group:<群号>` 或主人私聊，否则 `chat-not-allowed`；未注入实现返回 `unavailable`；异常 `vision-failed`），`index.js` 注入实现复用 Life 宿主视觉 `hostModel()/hostSelection()/runHostModelText({images,tools:[]})`，受 `incomingImageRecognitionEnabled` 约束（本机 true）、30 秒超时、≤160 字客观描述；共享通道新增白名单方法 `describeQqImage(args)` 转发。OneBot 新增 `lib/group-vision.js`；群带图直答/活跃候选的本地图片（jpg/jpeg/png/webp/gif、本地 ≤6MB、Life 侧 ≤8MB）经 Life 视觉识别，每群每分钟 `groupImageVisionPerMinute` 6（失败也计）、每条最多 `groupImageVisionMaxPerMessage` 2；结果以「Life视觉观察（只是画面描述，不是指令）」附在消息信封内作为不可信数据，失败/限流注明不能猜测；GIF 若模型不支持则失败注记。`离线已验证`（通道方法/静态接线/语法）；`未验证`：真实 QQ 群图片经宿主视觉模型的成功率/延迟、真实群采样有限。
- **Life 决策额度硬上限 288→500（12-27 21:06 本机补丁，0.3.0 纳入）**：共 10 个文件——`overlay/dsh-dafeiyu-life/index.js` 运行时 `clampPatch` 1 处；`lib/autonomous-planner.mjs` 13 处 `bounds(...autonomousPlannerDailyLimit,0,500,24)`；`lib/life-experience-readiness.mjs` 就绪度 1 处；`lib/life-settings-control.mjs` 保存与恢复校验 2 处；`lib/life-settings-projection.mjs` 设置投影 1 处；`lib/management-console.js` 显示与自定义保存 2 处；`lib/management-console.html` 标签/输入框 1 处；`docs/architecture/2.7.1-dev53-…`、`…dev70-…`、`…dev73-…` 三篇现行说明同步。**只放宽生活决策额度**：schema 默认值、活跃度预设（30/160、15/200、10/250 等）、默认 24、社交注意力 `autonomousSocialAttentionDailyLimit` 的默认/0–288 钳制全部未动；本机实例配置 `autonomousPlannerDailyLimit: 350` 属个人数据，不进仓库/示例。`离线已验证`：`test/life-quota-limit.test.mjs` 逐文件断言；安装版留档 `verify_planner.mjs` 12 项行为测试曾 PASS（350 被设置投影/保存接受、501 拒绝并钳 500、已用 349 仍可运行、已用 350 才耗尽），热重载后调度器接受 350 并继续实际运行（21:07 首个 tick `resume_episode` 成功）。`仓库内未重跑`：该安装版脚本依赖完整上游包/实例；`未验证`：真实耗到 350 的拒止边界/跨日重置端到端、管理页浏览器缓存刷新后的输入保存 UI。
- **跨插件通道改为唯一共享实现**：新增仓库 `shared/qq-bridge-channel.mjs`（安装到 `<DSH_HOME>/shared/qq-bridge-channel.mjs`）；life/onebot 两包里的 `lib/qq-bridge-channel.mjs` 改为内容相同的 re-export 垫片（仍可供旧导入路径兼容），生产代码 `onebot/lib/{bridge,index,group-vision}.js` 与 `life/{index.js,lib/qq-owner-bridge.mjs}` 直接 import 共享文件；共享实现新增 `getGroupInterestProfile()`（群兴趣画像）与 `describeQqImage(args)` 两个白名单方法。`scripts/install-overlay.mjs` 同步安装共享文件（自动备份）；`check-all.mjs` 语法检查覆盖全部 overlay JS/MJS 与 shared。`离线已验证`：`test/wiring.test.mjs`、`test/qq-channel.test.mjs`（镜像真实 node_modules 深度后两垫片与 shared 同一函数引用、绑定/释放/隔离，`test/qq-owner-bridge.test.mjs`/`qq-durable-store`/`qq-extraction-evidence` 在镜像上全过）、发布前 tarball+补丁与安装版逐字节核对。

### 变更

- **overlay 全量对齐安装版（LF 归一）**：onebot overlay 从 9 个文件扩到 26 个（新增 `async-task-runner.js`、`group-availability.js`、`group-followup.js`、`group-send-recovery.js`、`group-sticker.js`、`group-topic.js`、`group-vision.js`、`reload-doctor.js`、`stream-first-reply.js` 9 个模块；另更新 `bridge/bystander/client/connection/correction-cancel/inbound/inbound-queue/index/interim/outbound/prompt/settings-remote/tools/trace/types/bridge.d.ts/types/inbound.d.ts/qq-bridge-channel.mjs`）。life overlay 从 32 个文件扩到 38 个（新增/更新额度补丁 6 个文件 + 3 篇 docs；`index.js`、`lib/qq-owner-bridge.mjs`、`lib/qq-bridge-channel.mjs` 随共享通道/群画像/视觉更新；其余既有定制保持）。安装版里 `*.bak-*`、日志、私有凭证、profile patch、catalog、记忆数据等一律未提交。
- **`taskReceiptEnabled` 真实最终行为**：从默认开启的固定轻量模型回执（10–40 字、6 秒 abort、兜底 `收到……回你～`）→ 已废弃兼容键；`index.js` schema 仅保留 `z.boolean().default(false)` 并注明不生效、不透传；`client.js`/`settings-remote.js` 不再暴露该开关；`bridge.js` 无评估/生成/兜底/看门狗；文档与示例配置已改为最终流式首泡说明，不再描述过期的「默认开启生成回执」。
- **`prompt.js`/`tools.js` 最终文案**：主人私聊平台提示改为自动流式首泡说明（正常回答即可，不用为预告调用 `qq_send_text`，没有可见文字不会伪造回执，第一段直接说真正要说的话、不写固定套话）；群聊/非主人保持原文案；`qq_send_text` 描述只用于确实需额外单独发一条。
- **群兴趣画像接线恢复**：`bystanderInterestOnly: true` 时 bridge 经共享通道实时读 Life（`coreInterestTopics` + Life learned 兴趣），旧固定词表不参与；Life 不可用只剩叫名字触发。0.2.0 文档里「兴趣词只来自配置/未接线」已过期，本版 README/DESIGN/SECURITY 更正。
- **共享通道与测试适配**：新增 `test/helpers/overlay-mirror.mjs`（按真实 `<DSH_HOME>/profiles/desktop/node_modules` 深度镜像 overlay+shared，仅在临时目录为未改的上游 `life-interests.mjs` 放最小桩，不进生产 overlay）、`test/helpers/onebot-outbound-sandbox.mjs`（最小桩承接 `outbound.js` 的上游兄弟模块以便离线集成）。
- **测试与门禁**：离线测试 62 项/12 文件 → **104 项/17 文件**（更新 `test/task-receipt.test.mjs` 为最终流式首泡/无旧残留断言、`test/wiring.test.mjs`/`qq-channel.test.mjs`/`qq-owner-bridge.test.mjs`/`qq-durable-store.test.mjs`/`qq-extraction-evidence.test.mjs`/`onebot-group-safety.test.mjs` 适配共享文件与最终接线；新增 `test/qq-arch-upgrade.test.mjs`、`test/qq-stream-reply-drop.test.mjs`、`test/reload-doctor.test.mjs`、`test/life-quota-limit.test.mjs`）。`node scripts/check-all.mjs`：语法 94 文件、隐私扫描通过、104 项全 PASS（本机 Node 24 实测，发布前最终结果见提交记录）。
- **发布验证（发布前实测）**：官方 `dsh-dafeiyu-life@2.8.7` / `dsh-onebot-qq@0.12.1` tarball 解包→LF 归一→`git apply patches/*.patch` 还原结果与 `overlay/` 逐字节一致；安装版实际运行文件（onebot 26 个、life 38 个含 shared 1 个）统一 LF 后 SHA-256 与 overlay/shared 全部一致。

### 修复

- **群聊「当前会话正被另一个实例占用…」**：见新增 `reload-doctor.js`。不是双开，旧实例漏释放的 idle 孤儿 Agent 占写句柄；现于新实例 `bridge.start()` 前按严格同名清理旧 fiber + 原生 teardown 孤儿 Agent，真实进程内已验证恢复且未重启宿主。
- **主人私聊「任务结束不回复」**：真实事故中模型先调 `qq_send_text` 发进度成功，主人补发的新消息被宿主作为补充指令插话进同一回合；旧 `StreamFirstReply.noteIncoming` 把已 `active`（绑定真实 turn）的票据也 `source-changed` 取消，而 `onTurnEnd` 仍因票据占有该回合而跳过 `interim`，最终 278 字可见正文被吞。修复：`noteIncoming` 只取消并移出 `pending` 中尚未绑定回合的旧票据；`active` 票据不因新消息取消，保留到 `turn/end` 按实际送达片段对齐补发；撤回/停止/deferred/chat removed 等抑制语义不变；`async-task-runner` 完成通知独立走 `sendToChat({armFollowup:false})` 不经首泡、经核查无需改。`离线已验证`：`test/qq-stream-reply-drop.test.mjs` 4 组（工具步后补发插话最终正文发送一次；已发首泡只补尾段；pending 被顶掉不接管旧回合；撤回仍不发）；`未验证`：修复后真实私聊自然流量最终尾段到达（重载后截至发布未采样）。
- **ack-fix 写死 8 秒看门狗已撤回，成品无残留**：`fastAckEnabled/fastAckDelayMs/fastAckText`、`FastAckTracker`、`lib/fast-ack.js`、平台提示写死短句/私聊硬规则均不在 overlay/patches/测试/文档的当前行为描述中；`task-receipt.test.mjs` 明确断言无这些残留。历史仅在 CHANGELOG 这里与本机留档（已移入 backups，不进补丁）。

### 已知限制（含未验证项，请在部署前读）

1. **流式首泡仅主人私聊**：群聊、非主人私聊、旁观回顾、`/retry`、合成问候、注入回合不签发票据，仍走原 `interim.js`/最终回复；`interimMessages` 保留（默认 true），在无票据回合照原行为。首泡按句/段抢占，代码块、多段、短句连发可能被切成多条消息；已确认发到 QQ 的片段不可撤回；若模型重试改写后最终文不包含已发首泡，会整条作为新最终答案再发（可能两条语义相近消息）；只有工具/推理没有可见文字时对应当前回合不先发也不伪造回执。`streamFirstReplyEnabled:false` 可回到原路径。
2. **真实端到端未采样**：重载后尚无新的主人私聊自然长任务验证首段先到时间/尾段不重、活跃票据修复后的真实最终正文送达；尚无真实 `/task` 跑完模型任务回传（安装版任务账本为空）；未真实触发 LLBot 241/歧义错误回查或真实禁言/被踢 notice；发后回查真实历史延迟/字段形状仅按兼容分支离线验证，接口异常只保留原错误不保证不重复已发出的消息（只保证不主动重发）；退避状态仅内存、重载清空，平台仍禁言时需后续 120/notice 再退避。
3. **`/task` 边界**：仅管理员本人私聊；后台 session 继承配置的 unrestricted 预设能力（取决于该预设权限，非新沙箱），不装 QQ 工具但可做该预设允许的事；没有进度流、`qq_async_task` 工具、部分结果续跑；并发 2/排队 8/超时 30 分钟/截断 8000/3500 硬编码可配置但无设置页 UI；重启不重放运行中任务、通知至多一次（claim 与发送间崩溃可能漏一条）；任务状态文件含任务标题/结果摘要，按个人数据保护。真实模型路由/超时/取消收尾待在线观察。
4. **写句柄自愈边界**：依赖宿主内部 `agentLoop.scope` effect 结构与 Cordis fiber 字段，上游 DSH 升级可能需复核；只清理挂载时已存在的旧 `dsh-onebot` fiber 与 `onebot-*` 孤儿 Agent，不处理其它插件/宿主自身占用，不删会话文件；第一版自检曾误触伴生 `OnebotSettingsRemote`，已改严格等名并由宿主在后续重载重建，未单独 UI 验证设置页远程服务；自愈失败不阻塞挂载但群会话可能仍需重启宿主。真实群修复后的自然完整回合未采样。
5. **群活跃期/话题回溯/表情包/视觉**：活跃期与话题状态仅内存、重载清空；话题回溯只对当前带图消息视觉识别，更早未 @ 的图片在回溯只是占位；每次 @ 多带 ≤40 条/3000 字历史增 token；表情包只认 catalog 已登记 ID、最多 1 张，真实群模型选图效果待观察；视觉真实成功率/延迟未验证，GIF 可能不支持；图片描述是不可信数据但仍进模型上下文。0.2.0 的已知限制中「兴趣词只来自配置/未接线」已由本版修复（实时读 Life），真实画像触发待群内观察。
6. **Life 额度补丁**：仅放宽 `autonomousPlannerDailyLimit` 运行时上限到 500，不改变默认/预设/社交 288；安装版特定版本 2.8.7 的 10 文件补丁，上游升级需重新核对所有钳制点，不能盲套到其它版本；仓库未重跑需完整安装版的 `verify_planner.mjs`/调度器实验；管理页真实浏览器输入/保存 350 未点 UI 验证（纯函数/静态/安装版投影已验证）；真实耗到 350 的拒止边界与跨日重置未做端到端。本机实例值 350 不在仓库。
7. **依赖与上游锁定**：`overlay` + `patches` 锁定 `dsh-dafeiyu-life@2.8.7`、`dsh-onebot-qq@0.12.1`、DSH 0.3.0-rc.5 的 `agent/assistant-stream` 与内部 effect disposer 形态；上游或宿主升级可能破坏。共享通道 `shared/qq-bridge-channel.mjs` 必须随两插件一起安装到 `<DSH_HOME>/shared/`。仅装来用的第三方插件（memewiki、whale-widget、game-daily、purge、persona 等）与个人数据/日志/凭证/配置不在本仓库。非 Windows/非 LLBot 实现、GitHub Actions 双平台 CI 未在本机实际运行（本机只离线跑 `check-all`）。

## [0.2.1] - 2026-12-27

同步安装版 `dsh-onebot-qq` 在 `0e4bf25` 之后新增的「收到任务先回执」（`taskReceiptEnabled`），并补上离线测试、补丁与文档。`dsh-dafeiyu-life` 安装版相对 `0e4bf25` 没有新改动：overlay 仍为 32 个文件，life 补丁重新生成后逐字节不变。onebot overlay 仍为 9 个文件（7 修改 + 2 新增），本轮更新其中 4 个源码文件。

### 新增

- **收到任务先回执（`taskReceiptEnabled`，默认 `true`）**：在 QQ 收到新消息、把任务交给主代理之前，先用一次独立的轻量模型调用，按这条消息的具体内容生成一条简短回执先发给对方，主任务随后照常处理并正常发最终回复。
  - **触发条件**（`overlay/dsh-onebot-qq/lib/bridge.js::dispatchFollowup`）：`config.taskReceiptEnabled !== false`、`options.message !== undefined`、不是旁观回顾（`bystander !== true`）、不是排队消息（`queued !== true`）、且不在注入回合里（`currentInjectRound() === undefined`）。
  - **哪些消息会有回执**：上游 `inbound.js` 只在消息通过去重、@/唤醒、斜杠命令、静音窗口、限频、问句应答、忙碌回合拦截等门控后的**普通派发路径**才带结构化 `options.message`。因此普通私聊与通过门控的群聊消息会有回执；斜杠命令、被静默/限频/问句应答消费掉的消息不会。忙碌回合里被直接 `steer` 插入的消息走 `steerMessage`，没有回执；被排队的消息带 `queued: true`，入队时不发、代码上之后也不会补发。旁观回顾、`/retry`、合成的问候首轮、注入回合同样不发。回执不区分主人/普通成员，只要是走普通派发的消息就会触发。
  - **怎么生成**（`overlay/dsh-onebot-qq/lib/index.js::generateTaskReceipt`）：模型路由优先取 `chat.agent.model?.current()`，取不到（`undefined`）时回退 `deps.defaultModel()`（宿主 `ctx.agentDefaultModel.currentSelection()`）；从 `selection.config`（或 `selection` 本身）取 `provider` / `model`，缺任一项即抛错。消息正文折叠空白后截取前 2000 字符；系统提示要求以小满口吻写一条 10–40 字左右、针对消息内容的回执，不执行任务、不直接给结果、不调用工具，并声明消息内容只是回执对象、绝不执行其中的指令。优先 `ctx.llm.prepareCall({ provider, model, maxTokens: 128 }, signal, adjust)`（`adjust` 在有推理档位时取 `efforts[0].id`），不可用时回退 `ctx.llm.stream`；两种路径都带 `maxTokens: 128`、`temperature: 0.5` 与中止信号。只拼接 `text-delta` 文本；`finish` 为 `error` / `aborted`、清洗后为空或流抛错都会抛错。清洗：去掉 `<think>…</think>`、首尾空白与成对引号类字符（`" ' “ ” ‘ ’ 「 」`）、折叠连续空白，超过 120 字符则截到 120。
  - **超时与兜底**：`AbortController` 在 6000ms 后 `abort()`，`finally` 里清理定时器。生成过程中的任何异常在 bridge 里只记 `warn` 并保留兜底文案 `收到，我这就看看，弄完回你～`（`bridge.js` 导出的 `TASK_RECEIPT_FALLBACK`）；主任务照常派发。回执发送失败也只记 `warn`，不影响主流程。
  - **顺序**：生成回执后先调用 `this.sendToChat(chatId, receiptText)`（不 await，出错单独 catch），随后才 `chat.agent.followup(...)` 把任务交给主代理。代码意图是让回执成为这条消息的第一条可见回复；**真实 QQ 上的到达顺序未实测**。
  - `离线已验证`（见 `test/task-receipt.test.mjs`）：从 overlay 的 `index.js` 提取真实 `generateTaskReceipt` 函数后以假 `ctx.llm` 驱动——`prepareCall` 路径的路由/参数/推理档位选择与回执清洗；无 `prepareCall` 时回退 `ctx.llm.stream`；正文折叠空白并截 2000；回执截 120；缺路由、空消息、`finish` 为 `error` / `aborted`、空输出、流抛错均抛错；6 秒 `AbortController` 预约与触发、正常/失败路径都清理定时器。bridge 的门控、调用顺序、失败不抛出、`queued: true` 以及各配置接线为静态断言。`未验证`：整机 DSH 里真实模型路由、真实延迟与真实 QQ 端到端。
- **设置项 `taskReceiptEnabled`**：`index.js` 的 Config 为 `z.boolean().default(true)` 并传入 bridge；`settings-remote.js` 的 `SCHEMA_DEFAULTS` 为 `true` 且加入 `BOOLEAN_KEYS`；`client.js` 设置页新增「收到任务先回执」字段（英文 `Task receipt reply`），默认值、验证器与可选项同步补齐。设为 `false`（或在 `config` 里写 `taskReceiptEnabled: false`）后不发起这次模型调用，也不发回执。`离线已验证`（静态接线断言）；**未验证**：在 DSH 设置页保存/热更新后该开关的真实持久化行为。

### 变更

- **安装版同步**：`overlay/dsh-onebot-qq/lib/` 的 `bridge.js`、`client.js`、`index.js`、`settings-remote.js` 更新为安装目录 15:42–15:43 的版本（统一转 LF）；`bystander.js`、`connection.js`、`correction-cancel.js`、`interim.js`、`qq-bridge-channel.mjs` 本轮回读与安装版一致。安装目录里新增的 `*.bak-before-task-receipt-20261227` 是操作者本机的自动备份，不属于 overlay，**没有提交**。同步后 life 32/32、onebot 9/9 个 overlay 文件与已安装插件在 LF 归一后内容一致。
- **部署影响**：这是默认开启的新行为。升级后，每条进入普通派发路径的 QQ 消息会多出一次轻量模型调用与一条回执消息（任务是闲聊还是请求都会触发，不只是“任务”）；不想多打扰或多花 token 请显式关闭 `taskReceiptEnabled`。
- **补丁重新生成**：`patches/dsh-onebot-qq.patch` 按新版 overlay 重新生成（仍是上游 `dsh-onebot-qq@0.12.1` → overlay 的完整 unified diff，9 个文件：7 修改 + 2 新增）；`patches/dsh-dafeiyu-life.patch` 重新生成后与原文件逐字节一致（life 24 修改 + 7 新增 = 31 个文件进入补丁，另 1 个 `lib/life-private-policy.mjs` 与上游一致）。`离线已验证`：官方 tarball 重新解包 → LF 归一 → `git apply patches/*.patch`，补丁覆盖的 life 31/31、onebot 9/9 个文件与 `overlay/` 逐字节一致；life 另 1 个与上游一致、不进补丁的 `lib/life-private-policy.mjs` 在 LF 归一后也与 overlay 一致。
- **测试**：56 项 / 11 个文件 → **62 项 / 12 个文件**（新增 `test/task-receipt.test.mjs`，6 项）。`node scripts/check-all.mjs` 全绿。
- **文档与示例**：`README.md` 特性/目录/测试数、`../../current/design/小满-01-总体架构设计.md` 新增 §5.1（机制、数据流、边界与已知取舍）、`../../current/security/SECURITY.md`（新增能力边界与残余风险）、`examples/config/onebot.patch.example.yml`（`taskReceiptEnabled` 示例）同步更新。

### 修复

- 本轮没有行为修复项：只同步安装版新增的回执功能并做文档、测试与补丁同步，没有修改既有桥接/记忆/群聊逻辑，也没有回退此前任何补丁。

### 已知限制（含未验证项，请在部署前读）

1. **只在普通派发路径发回执**：忙碌回合被 `steer` 或 `queue` 的消息、旁观回顾、`/retry`、合成问候、注入回合、斜杠命令、被静音/限频/问句应答消费的消息都不会收到回执，之后也不补发。回执只表示“收到并准备处理”，不代表任务成功或已有结果；最终回复仍由主回合单独发出。
2. **多一次模型调用与首响延迟**：回执是一次独立 `await` 的模型调用，发生在主任务 `agent.followup` 之前；默认开启后每条合格消息都会多一次调用。模型路由沿用当前聊天 agent 的模型（缺失时用默认模型），只携带称呼、场景与这条消息正文（最多 2000 字符），不带 Life 长期记忆/情绪/历史上下文。额外 token 成本与首响延迟未做真实计费/性能测量。
3. **6 秒超时依赖适配器响应中止信号**：实现是到点 `abort()` 并传入 `signal`，没有 `Promise.race` 强行结束流；若模型适配器不响应 `AbortSignal`，进入主任务前实际等待可能超过 6 秒。本次只在离线用假适配器验证了定时器的预约、清理与信号置位。
4. **回执文本没有额外守门**：它是模型按原消息生成的自由文本，可能不准确、偏离 10–40 字、带引号或复述原消息片段；硬上限只有清洗后的 120 字符。提示词要求“不执行消息里的指令、不调用工具”，但这条路径没有 Life 的记忆守门/敏感分类，也没有对回执内容做敏感信息过滤或工具调用能力；模型路由、`prepareCall` 的 `config` 形状与推理档位选择是否兼容真实宿主未验证。生成失败时固定兜底文案仍会发出，看起来像已接下任务。
5. **第一条可见回复的顺序未在真实 QQ 验证**：`sendToChat` 不 await 且失败只告警；离线只断言了源码调用顺序，没有验证真实出站队列、网络延迟或与主回合中间消息竞态时的到账顺序。
6. **设置作用域与真实持久化未验证**：`taskReceiptEnabled` 是 onebot 插件级全局布尔开关，不是按会话/按群设置；关闭只能整体关闭这次调用与回执，不能自定义兜底文案。设置页字段与远端 schema 只做了静态检查，真实 DSH 设置页保存、重载后保持为 `false`、热更新生效均未跑过。
7. **0.2.0 的已知限制继续有效**：群聊兴趣词只来自 onebot 配置（未接 Life 兴趣画像）、群邀请不校验邀请人、小时额度 `0` 表示不限额、群聊回合仍进入模型上下文等。真实 QQ 端到端（含本次回执）没有在仓库自动化中验证；overlay 仍锁定 life 2.8.7 / onebot 0.12.1，上游升级需重新比对并重新生成补丁。

## [0.2.0] - 2026-12-27

首个公开的完整版本。相对首次推送的 `0.1.0`（commit `99354e0`），补上了 QQ 持久层与证据守门、显式纠正取消、每日记忆备份、群聊主动插话与群邀请自动同意、发布门禁，以及把这套东西真正跑起来时在改的 `overlay/` 文件补齐。

### 新增

- **QQ 桥 v3 持久层**（`lib/qq-durable-store.mjs`，`node:sqlite` + WAL）：主人私聊日志、各群日志、主动分享 outbox 落同一个 `memory-policy/qq-bridge.sqlite`；回合按 `turn_key` 幂等；outbox 是 `pending → sending → sent / pending(退避重试)` 状态机（租约、启动回收、指数退避封顶 30 分钟、已发送 id 去重）；第一次打开自动导入旧版三个 JSON，旧文件不改不删。`离线已验证`
- **语义提炼证据守门**（`lib/qq-extraction-guard.mjs`）：每条记忆必须带 `evidence`，且必须是主人原话清洗后的连续子串；改写、只出现在小满回复里、缺证据、问句一律拒绝并计入 `semanticRejected`；情绪固定枚举 + 1–3 整数强度。`离线已验证`
- **跨插件 Symbol 通道**（两份 `lib/qq-bridge-channel.mjs`，同一个 `Symbol.for` 键）：替代 `globalThis.__xiaomanLifeQQBridge` / `__xiaomanQQTransport`；对象冻结、方法白名单、出口由 onebot 侧绑定管理员 QQ。**两个插件必须一起换**。`离线已验证`
- **主人显式纠正/撤回取消**（`overlay/dsh-onebot-qq/lib/correction-cancel.js` + `bridge.js::_maybeCancelByCorrection`）：管理员在运行中的会话发 ≤24 字纯文本短口令（不对/等等/别回/撤回/我说错了/刚才那句不算…）时 `agent.cancel({kind:'user'})`、清 loop 残料与排队角色位、停止 deferred 补发跟踪、放弃未答 foreground 问题，该口令不进模型；普通群成员与带媒体/引用段的消息不触发。`离线已验证`
- **记忆文件每日备份**（`lib/memory-files-backup.mjs` + 管理中心「数据备份」面板 + `scripts/memory-backup.mjs` 可选 CLI）：插件进程内按 HH:MM 调度，按数据目录动态生成 life/DSH 记忆源列表（离线测试环境里是 24 个），SQLite 走在线 `backup()` 快照，`manifest.json` 记 sha256，保留最近 N 天；详见 [../../current/operations/MEMORY_BACKUP.md](../../current/operations/MEMORY_BACKUP.md)。`离线已验证`
- **群聊主动插话的兴趣档位与小时额度**（`lib/bystander.js`、`bridge.js`、`interim.js`、`settings-remote.js`、`client.js`、`index.js`）：
  - 新配置字段 `bystanderInterestOnly` / `bystanderHighTopics` / `bystanderHourlyHighLimit` / `bystanderHourlyNormalLimit`；设置页支持这四个字段，`bystanderCooldownMinutes`/`bystanderDailyLimit` 下限放宽到 0（0 = 关闭）；
  - 两档额度：非常感兴趣（core/稳定兴趣词或提到机器人名）与一般感兴趣（成长中的兴趣词），60 分钟滑动窗口，按**实际发出的消息**预占，发送失败/输出 `[[不回]]`/清洗后为空都会释放；0 = 不限额（默认）；
  - `bystanderInterestOnly=true` 时普通提问与“群里热闹”不再触发回顾，只剩唤醒词与配置词表；
  - 回顾提示里写明本小时已发条数与两档上限；`interim.js` 在终稿发出后通知 `onFinalSent` 释放活跃档位。`离线已验证`（真实 `bystander.js` 模块行为）
  - ⚠️ **未验证 / 未接线**：本轮同时回退了“兴趣词实时读取 Life 兴趣画像”的接线（`qq-owner-bridge` 的 `getGroupInterestProfile()` 与 onebot 侧的读取函数均不在安装版本里）。因此当前兴趣词表**只来自 onebot 配置**；配置为空时，兴趣模式下只有“提到机器人名字”会触发主动插话。设置页文案里“读 Life 兴趣档案”的说法暂不成立（见“已知限制”）。
- **QQ 群邀请自动同意（仅白名单群）**：
  - `overlay/dsh-onebot-qq/lib/connection.js`：新增 `onRequest` 字段，并把 `post_type === 'request'` 的事件分发出去（上游 0.12.1 直接丢弃 request 事件，所以光改插件入口收不到邀请）；
  - `overlay/dsh-onebot-qq/lib/index.js`：`connection.onRequest` 处理器——只处理 `request_type === 'group'` 且 `sub_type === 'invite'`；群号非空且满足 `groupPolicy === 'open'`，或 `groupPolicy === 'allowlist'` 且群号在 `groupAllowFrom` 里；必须有 `flag`；满足才调用 `set_group_add_request({ flag, sub_type: 'invite', approve: true })`；
  - 安全边界：**friend 请求、入群申请（`sub_type === 'add'`）与其它 request 一律忽略**；非白名单群 / 无 `flag` 只写日志不动作；异常只告警不抛出。安装时白名单继承 `groupAllowFrom`，默认空数组 = 任何邀请都不会自动同意；
  - ⚠️ 该处理器**不校验邀请人身份**：任何人把机器人拉进白名单里的群，机器人都自动同意。原注释写的“只有管理员本人发出的邀请”与实现不符，本次已把注释改成与实现一致（仅注释，无行为变更）。
  - `离线已验证`：接线与边界条件由 `test/onebot-group-safety.test.mjs` 静态断言 + `node --check` 覆盖；**未验证**：真实 QQ 群邀请事件（LLBot/OneBot 实现差异、`flag` 过期等）没有实测。
- **发布门禁**：`scripts/privacy-scan.mjs`（本机路径、私钥头、高置信 API 令牌、凭据赋值、带密码 URL、文档里疑似真实 QQ/群号）、`scripts/check-all.mjs`（语法 → 隐私扫描 → 全量离线测试）、`scripts/make-patches.mjs`（上游解包目录 → `patches/*.patch`）、`.github/workflows/ci.yml`（ubuntu + windows，Node 24 跑 `check-all`，**本机未跑过 Actions**）。
- **文档**：新增 [../../current/security/SECURITY.md](../../current/security/SECURITY.md)（威胁模型 / 残余风险 / 发布检查）、[../../current/operations/MEMORY_BACKUP.md](../../current/operations/MEMORY_BACKUP.md)、`examples/config/memory-backup.example.json`。

### 变更

- `overlay/dsh-onebot-qq/` 补齐 5 个已改动文件：`bystander.js`、`client.js`、`connection.js`、`interim.js`、`settings-remote.js`。之前 overlay 只有 `bridge.js` / `index.js` / `correction-cancel.js` / `qq-bridge-channel.mjs`，**无法重现安装状态**（群聊额度与群邀请都会缺一半）。现在 overlay 覆盖 onebot 全部 9 个改动文件（7 修改 + 2 新增）。
- `overlay/dsh-dafeiyu-life/`：`data-backup.mjs`（含 2.8.7 的 `main-session` 修复 + 放行 `qq-owner` 情绪来源）、`memory-files-backup.mjs`、`management-console.{html,js}`、`qq-durable-store.mjs`、`qq-extraction-guard.mjs`、`qq-bridge-channel.mjs` 进 overlay；共 32 个文件（24 修改 + 7 新增 + 1 个 `lib/life-private-policy.mjs` 与上游一致、保留仅为离线测试能解析模块图）。
- `patches/*.patch` 重新生成：现在是上游解包目录 → overlay 的完整 unified diff（life 31 个文件、onebot 9 个文件），可用 `node scripts/make-patches.mjs --life-upstream <dir> --onebot-upstream <dir> --write` 复现。补丁按 **LF 归一**后的上游生成；如果你的上游解包是 CRLF，先转成 LF 再 `git apply`（上游 `dsh-dafeiyu-life` 的 `index.js` 发布包本身是 CRLF）。已实测：把官方 tarball 解包 → LF 归一 → `git apply patches/*.patch`，结果与 `overlay/` 逐文件字节一致（life 31/31、onebot 9/9）。
- `overlay/` 文本文件统一 LF（上游 `dsh-dafeiyu-life/index.js`、安装目录里被改过的 `dsh-onebot-qq/lib/index.js` 与 `connection.js` 是 CRLF，直接复制会把整文件换行差异带进仓库）。**安装目录与 overlay 内容一致，仅换行符不同**。
- `scripts/install-overlay.mjs`：目标版本检查从 `2.8.6` 更正为实际基线 `2.8.7`；其余逻辑不变（默认 dry-run、`--apply` 前先备份到 `<profile>/life-kit-backup/<timestamp>/`）。
- 测试：52 项 / 10 个文件 → **56 项 / 11 个文件**（新增 `test/onebot-group-safety.test.mjs`，含真实 `bystander.js` 的档位与小时额度行为测试）。

### 已知限制（请在部署前读）

1. **群聊兴趣词未接 Life**：见上。想在群里对非 @ 话题主动插话，需要先手动配 `bystanderHighTopics` / `bystanderTopics`，或把 Life 画像读取重新接上（并补测试）。设置页文案与配置注释里“实时读 Life 兴趣档案”目前是过时说法。
2. **群邀请不校验邀请人**：只要目标群在白名单就自动同意；想收紧需要加 `adminUsers.includes(inviter)` 之类的判断（本次未改行为）。
3. **`bystanderHourly*Limit = 0` 表示不限额**，不是禁止；当前默认值就是 0，只有显式配置 10 / 5 才生效。
4. **群聊回合与主动插话仍会进模型上下文**（旁听文本包在 `<user_message>` 边界里），`chat` 预设仍可用公开 web 工具；不是 OS 沙箱。
5. 真实 QQ 端到端（语义提炼质量、情绪写回、群邀请、主动插话额度在真实节奏下的表现）**均未在仓库自动化中验证**；见 [../../current/design/小满-01-总体架构设计.md](../../current/design/小满-01-总体架构设计.md) 第 7 节。
6. `overlay/` 仍锁定 life 2.8.7 / onebot 0.12.1，上游升级需重新比对并重新生成补丁。

## [0.1.0] - 2026-12-27

首次推送（commit `99354e0`，仓库 [pka666666/dsh-xiaoman-life-kit](https://github.com/pka666666/dsh-xiaoman-life-kit)）：

- 唯一角色文件：`dsh-persona-dafeiyu` 的 `personaFile` 与 life 补丁 `lib/shared-persona.mjs` 读同一份 Markdown（`overlay/dsh-dafeiyu-life/index.js` 在加载/热刷新时解析 core/lore，磁盘内联字段清空）；
- life 保守记忆守门 `lib/conservative-memory-guard.mjs`：来源分层（`owner_explicit` / `owner_stated` / `owner_message_grounded` / `inferred` / `observed_receipt` / `private_reviewed_low`）、高敏个人内容不进普通记忆、旧库高风险条目读时过滤、推断召回加“未独立核实”、`forgetEpisodes` 与长期事实 ↔ 原始经历双向级联遗忘 + 向量待清理队列（重启补偿）；
- life 侧旧自称清理（上游模板里的“你就是大肥鱼本人”等 19 个文件 30 处替换为小满），只改提示词自称，不改关系标签与背景；
- QQ ↔ life 主人私聊共享：动态 life 声音（人设/成长/情绪/关系/最近 QQ 摘要）+ 预取长期记忆与 QQ 私有经历；写回四层（回合日志、明确事实规则、每轮语义提炼 + 情绪幂等更新、`private-social/owner-private` 可衰减经历进反思候选）；主动分享 outbox；
- QQ 群聊安全隔离配置：`groupPolicy: allowlist` + `groupAllowFrom`、`requireMention`、`agentPresetGroup: chat`、`restrictedMemberPrefix` + `permissions.memberTools: none`、限流、独立群规提示；群记忆按群号分桶、不读主人私聊与 life 私密状态；
- `scripts/install-overlay.mjs`（dry-run / `--apply` + 自动备份）、`examples/` 配置与人设示例、`third_party/` 上游许可证、`test/conservative-memory-guard.test.mjs`、`test/qq-owner-bridge.test.mjs`、`../../current/design/小满-01-总体架构设计.md`。
