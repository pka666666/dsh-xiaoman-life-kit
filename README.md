# 小满项目

> [!IMPORTANT]
> **[开发者与 AI 请先读《小满 · 开发者须知》](AGENTS.md)**　开工前请读完前四册。架构疑问、交出与接手规范均见须知。
>
> [按用途查阅全部文档](docs/README.md) · [R3 统一交接](docs/HANDOFF-UNIFIED-20261229.md) · [Windows 验收报告](docs/R3_WINDOWS_STAGING_ACCEPTANCE.md)

小满是基于 **DeepSeek Harness（DSH）** 构建的个人 AI 助手项目。本仓库维护小满自身的人格、记忆、生活决策、QQ 交互与运行时扩展，并对接上游 `dsh-dafeiyu-life` 与 `dsh-onebot-qq` 的实现。上游插件是依赖与兼容目标，不是本项目的身份定义。

项目当前通过 overlay 维护对上游插件的定制：[`dsh-dafeiyu-life`](https://www.npmjs.com/package/dsh-dafeiyu-life) 与 [`dsh-onebot-qq`](https://github.com/mario841859784/dsh-onebot)——接到一起的一组实验性扩展：

**同一份角色文件 + 共享的生活记忆/情绪/反思 + 隔离的 QQ 群聊记忆 + 可审计的保守记忆守门 + SQLite 持久化的 QQ 桥 + QQ 流式首泡/显式后台任务/群聊安全发送与退避。**

> 本项目不是 DSH 上游插件的官方组成部分；overlay 会修改上游安装文件。升级上游前请先核对兼容版本、补丁应用结果与回滚备份。仓库内原创能力与上游依赖的边界见下文许可与目录说明。
>
> 版本变化、已验证/未验证项与已知限制见 [CHANGELOG.md](CHANGELOG.md)。

## 开发任务开始前必读（强制）

本仓库每次开始新的开发任务前，**必须先阅读 [docs/DESIGN.md](docs/DESIGN.md)**，确认小满原本的产品目标、人格/记忆/自主行为和任务流程，再阅读当前架构路线、相关契约及最新交接进度。不能以任务很小、只改文档、已有交接或使用子代理为由跳过。

开始修改前，必须对照原始目标、当前真实调用链、计划改动、需要保留的既有行为及验证方式；架构重构不得默默删减产品能力。所有子代理也必须遵守。完整规则见 [docs/PROJECT_WORK_RULES.md](docs/PROJECT_WORK_RULES.md)。

## 特性

### 1. 唯一角色文件（single source of truth）

- `dsh-persona-dafeiyu` 原生支持 `personaFile`：全局主会话/QQ 主提示直接读一份 Markdown。
- life 补丁新增 `personaFile`：每次加载/热刷新读取**同一个文件**，解析核心人设与世界观背景；清空 `config.json` 内联副本和 personas.json 导入副本，不再维护两份小满。

### 2. 保守记忆守门（life-memory）

在 life 原有存储/衰减之上加一层可关闭、可回滚的过滤：

- 来源分层与敏感内容分类；敏感内容不进入普通长期记忆/可衰减经历/反思原文，审计只写哈希和分类；
- 小满自己的推断/反思召回时标注“未独立核实”；
- 旧库高风险条目读时过滤；
- `forgetEpisodes` 与级联遗忘：长期事实 ↔ 原始经历双向闭包；向量索引待清理队列，重启补偿。

### 2.1 Life 决策额度硬上限 288→500（本机补丁，0.3.0 纳入）

- 安装版 `dsh-dafeiyu-life@2.8.7` 把生活决策额度 `autonomousPlannerDailyLimit` 运行时硬钳在 288；本套件在 **10 个文件**同步把上限放宽到 **500**：`index.js` 运行时钳制 1 处、`lib/autonomous-planner.mjs` 13 处 `bounds(...,0,500,24)`、`lib/life-experience-readiness.mjs` 就绪度、`lib/life-settings-control.mjs` 保存/恢复校验、`lib/life-settings-projection.mjs` 设置投影、`lib/management-console.{js,html}` 管理页输入/显示、以及 3 篇上游现行说明文档。
- **只改生活额度上限**：默认值 24、活跃度预设（安静/自然/活跃）、社交注意力 `autonomousSocialAttentionDailyLimit` 的默认与 0–288 钳制全部不动；仓库不内置任何本机实例额度值（本机配置 350 属个人数据）。
- `离线已验证`：`test/life-quota-limit.test.mjs` 静态核对 10 个文件/13 处钳制点、社交 288 未误改、示例无实力实例值；安装版 `verify_planner.mjs` 曾有 12 项行为 PASS、热重载后调度器接受 350 并实际继续运行（见 0.3.0 CHANGELOG；仓库内未重跑该需安装版的脚本）。`未验证`：本仓库 CI 中的真实调度器到 350 拒止边界的端到端。

### 3. QQ ↔ life 共享通道（主人私聊）

`dsh-onebot-qq` 继续做 QQ 传输（OneBot 11 / LLBot 实测），life 提供“脑子”和“生活”：

- **读**：主人 QQ 私聊每轮动态带上 life 当前声音（人设、成长风格、情绪、关系、最近 QQ 摘要）及预取的长期记忆 / QQ 私有经历；
- **写**：
  1. 正常主人私聊回合写入最多 40 轮的 QQ 摘要日志，进入 life 的私有上下文；
  2. 明确稳定事实触发词 → 经守门写同一长期记忆；
  3. 每轮异步模型语义提炼（最多 2 条**带主人原话连续子串证据**的稳定记忆）→ 同一长期记忆；同时更新小满自己的当前情绪（幂等事件键，固定枚举 + 1–3 整数强度）；
  4. 每轮写入 `private-social / owner-private` 可衰减经历，进入 life 原有反思候选、衰减、级联遗忘与人格证据门控。
- **持久化（v3）**：主人日志、各群日志、主动分享 outbox 落同一个 `memory-policy/qq-bridge.sqlite`（`node:sqlite`，WAL）。第一次打开自动导入旧版三个 JSON 文件，之后以 SQLite 为准；回合按 `turn_key` 幂等；outbox 是 `pending → sending → sent / pending(退避重试)` 状态机，带租约、启动回收、指数退避（封顶 30 分钟）与已发送 id 去重；
- **情绪与业务备份兼容（2.8.7）**：上游 2.8.7 放行了主会话合法的 `main-session` 情绪来源；overlay 沿用该修复，并把自己的 `qq-owner` 来源加入业务备份校验白名单——否则 QQ 私聊触发小满情绪变化后，手动/每日业务备份会报“情绪历史不合法”。来源枚举仍保持封闭，未知来源继续拒绝；
- **证据守门**：语义提炼返回的每条 memory 必须带 `evidence`，且 `evidence` 必须是主人原话清洗后的连续子串；改写、只出现在小满回复里、缺失证据、问句一律拒绝并计入 `semanticRejected`；
- **主动分享**：life 反思产生新长期记忆时入队，冷却/每日上限/敏感过滤后通过 onebot 只发主人私聊；出口走 Symbol 通道绑定到管理员 QQ；
- **群聊隔离**：白名单群只读写本群自己的最近 20 轮日志，不读主人私聊或 life 私密状态；群用收敛 `chat` 预设、只响应 @/回复、硬禁普通成员 `qq_*` 工具、限流、独立群规提示。默认 `bystanderEnabled: false`（不旁听插话）。
- **群聊主动插话（可选，按兴趣档位限额）**：打开 `bystanderEnabled` 后，未被 @ 的群消息先进每群旁听缓冲，命中触发条件才开一次回顾回合。`bystanderHourlyHighLimit`（非常感兴趣）与 `bystanderHourlyNormalLimit`（一般感兴趣）按 60 分钟滑动窗口限制**实际发出的**主动回复条数（每次发送前预占、发送失败/`[[不回]]`/空文释放，`0` = 不限额，默认 0）；`bystanderCooldownMinutes` / `bystanderDailyLimit` 可设为 0 关闭；`bystanderInterestOnly: true` 时普通提问与“群里热闹”不再触发，只按唤醒词与兴趣词。**兴趣画像 0.3.0 起实时读 Life**（经共享通道 `getGroupInterestProfile()`：配置 `coreInterestTopics` + Life 稳定/成长兴趣；Life 关闭或不可用为空表只剩叫名字触发），旧配置词表在兴趣模式下不参与。
- **群邀请自动同意（只认白名单群）**：`connection.js` 把 OneBot `post_type === 'request'` 事件抛给插件入口，`index.js` 的 `onRequest` 只对 `request_type: 'group'` + `sub_type: 'invite'` 且群号满足 `groupPolicy: 'open'` 或 `groupPolicy: 'allowlist'` + `groupAllowFrom` 命中的邀请调用 `set_group_add_request(approve: true)`；friend 请求、入群申请和其它 request 一律忽略，非白名单群只写日志。**不校验邀请人身份**——任何人把机器人拉进白名单群都会自动同意，所以 `groupAllowFrom` 请保持最小集合。
- **要不要先回一句——最终形态：主人私聊流式首泡（`streamFirstReplyEnabled`，默认开）**：0.2.1 的固定轻量模型回执（`taskReceiptEnabled` 默认开、`generateTaskReceipt`、兜底句、6 秒中止）已全部移除；其后短暂出现的 8 秒静默看门狗（`fastAck*`/`fast-ack.js`）已按主人要求撤回，不在本版本；model-decided-ack（让主模型先调 `qq_send_text` 预告）也已被本方案取代。现在插件订阅 DSH `agent/assistant-stream` 瞬态帧：只对**主人 QQ 私聊带真实来源消息 ID 的回合**签发 `chatId+sessionId+sourceMessageId+turn` 票据；只取模型可见 `text-delta`，**推理/工具调用不发**，第一个完整可见段（句号/问号/叹号/换行/双省略号；一直无标点则 `streamFirstReplyMaxChars` 默认 360 字兜底；短最终文在 `end` 帧整条）立即经原出站先发，随后 durable `assistant/message`/`turn/end` 按实际已送达片段前缀对齐只补尾段、不重复；**只有推理/工具没有可见文字时零发送，不伪造回执**。`friend_recall/group_recall`、`/stop` 等取消未送达内容；主人新消息不再把已绑定真实回合的 active 票据误取消（修复“任务结束不回复”：新消息被宿主作为补充指令插话进同一回合时，最终正文仍在 `turn/end` 对齐补发）。`taskReceiptEnabled` 仅保留为 schema 废弃兼容键（默认 false、不透传、不生效）；设置页不再有旧开关。群聊/非主人/旁观/问候/`/retry` 仍走原 interim/最终回复。`离线已验证`（见 `test/task-receipt.test.mjs`、`test/qq-arch-upgrade.test.mjs` A、`test/qq-stream-reply-drop.test.mjs`）；`未验证`：真实 QQ 自然长任务的到达时序、多段/代码块切分、活跃票据修复后的真实最终正文送达（详细见 CHANGELOG）。
- **显式后台长任务 `/task`（`asyncTasksEnabled`，默认开）**：仅**管理员本人私聊**（`private:<userId>` 且目标=发送者）可用；群聊即使管理员、非管理员私聊一律拒绝且不外溢提示。`/task <内容>` 先发零模型编号回执（`已接单 Tn，后台处理中…`），再用宿主 `ctx.agents.create` 新建独立 `onebot-task-*` session 在后台执行（配置 unrestricted 预设+默认模型，不装 QQ 工具、不占 chat↔session 映射），主对话照常收发；完成/失败/取消结果主动发回原管理员私聊。`/task status [Tn]` / `list`、`/task cancel Tn`、`/task help` 零模型。全局并发 2、排队 8、超时 30 分钟、内容 ≤8000 字、回传 ≤3500 字；状态原子落盘 `<media>/onebot/onebot-async-tasks.json`；重载/重启不重放运行中任务（标 failed），排队停止标 cancelled，终态未通知项连接可用后补发，通知先 claim 至多一次。没有进度流/`qq_async_task` 工具/部分结果续跑。`离线已验证`：`test/qq-arch-upgrade.test.mjs` B；`未验证`：真实 `/task` 跑完模型任务并主动回传的端到端（本机安装版重载后尚无真实 `/task` 记录）。
- **群发送发后回查（`groupSendRecoveryEnabled`，默认开）**：只对群 `send_msg` **纯文本**（可带前置 reply 引用）的歧义失败（retcode 241 / `result=241` / delivery not confirmed / 超时 / ECONNRESET / socket hang up / 连接断开 / 结果未知）做只读 `get_group_msg_history` 回查，默认延迟 250/650ms、count 12、总预算 4000ms；按 bot 账号+群+时间窗（开始前5s~当前后15s）+正文与引用 ID 精确指纹+未确认 ID 核对。命中即按成功返回该 ID 并走正常 `onMessageSent`（续期活跃期/话题记录），**绝不重发写请求**；未找到/历史不可用/形状不认识/媒体都保留原错误，不自动重发。永久错误 120/110/禁言/退群优先不回查并触发退避。已确认 ID 有界 LRU：≤200 个 `账号:群` 桶、每桶 ≤250。`离线已验证`：`test/qq-arch-upgrade.test.mjs` C（含真实 `OutboundPipeline.sendMsg` 离线集成）；`未验证`：真实 LLBot 241/歧义样本与历史延迟/字段形状。
- **群禁言/被踢/退群/120 退避（`groupBackoff*`）**：`connection.js` 放行 `group_ban/group_decrease/group_increase/group_recall/friend_recall` notice，`index.js::onNotice` 先交 bridge；只认目标为 bot 自身的 notice，缺时长禁言默认有界 5 分钟、所有退避封顶 24h 绝不永久静音。硬暂停（禁言窗口/不在群）时该群入站（含 @/命令）拦截、不喂旁观、不主动插话/接话，清空该群活跃期/旁观缓冲/入站合并槽/离线队列/deferred，出站暂停；私聊与其他群不受影响。`lift_ban`/到期/重新入群/发送遇 120 或 110 解除硬暂停后仍需一次**真正的 `@机器人` 段**（不含唤醒词/引用/戳一戳/@全体）才恢复主动发言。群发送 120 → 该群默认退避 60s；110 → notInGroup。状态仅内存，重载清空。`离线已验证`：`test/qq-arch-upgrade.test.mjs` D；`未验证`：真实禁言/被踢 notice 与恢复采样。
- **热重载后群会话陈旧写句柄自愈（`lib/reload-doctor.js`）**：修复群聊偶发“当前会话正被另一个实例占用…请重启 DSH 宿主后再试”。根因是旧实例遗留的 idle 孤儿 Agent（`onebot-*`）仍占宿主 session 写句柄；`index.js` 在 `bridge.start()` 前 `await releaseStaleOnebotFibers`，只对 runtime 名严格等于 `dsh-onebot` 的旧 fiber 调原生 `dispose()`，并把 `ctx.agents` 里遗留 `onebot-*` Agent 交回宿主自己的 `agentLoop.scope(id)` effect disposer 做原生 teardown（释放写句柄、detach），不删会话文件/映射、不动主 GUI/主会话/其它插件（避免误伤同包 `OnebotSettingsRemote`）；日志只写元数据到 `<media>/onebot/reload-doctor.log`。`离线已验证`：`test/reload-doctor.test.mjs`；`真实进程内已验证`：本机安装版 10:31 自愈后孤儿从 `agents` 消失、群与当前私聊写句柄由新实例正常持有、群会话恢复（未重启宿主）；`未验证`：重载后自然群消息完整回合仍未采样。
- **群聊接话活跃期 / 话题回溯 / 表情包 / Life 图片识别（0.3.0 一并纳入）**：`groupFollowupWindowSeconds`（默认 90，被叫到/机器人真实发言后窗口内未 @ 的普通群消息带提示交模型自判，不是就 `[[不回]]`，不续期系统提示）；`groupTopicContextEnabled`（每群内存时间线 160，被直接叫到时向上回溯，最多 40 条/约3000字/10分钟空档/180分钟回看，包在数据边界由模型判话题起点）；`groupStickerEnabled`+`groupStickerCatalogFile`+`groupStickerMaxPerReply`（只认本地 catalog 登记 ID，回复末行 `[[表情:ID]]`，文字后另发图，未知 ID 不发图，**不放开成员工具**）；`groupImageVisionEnabled`+`groupImageVisionMaxPerMessage` 2+`groupImageVisionPerMinute` 6（带图直答/活跃候选经共享通道 `describeQqImage` 调 Life 宿主视觉，结果作为不可信画面描述附在信封内，失败/限流不猜测）。详见 `docs/DESIGN.md` §6.3 与 CHANGELOG 0.3.0。

### 4. 跨插件 Symbol 通道（唯一共享实现，替代 `globalThis` 字符串桥）

唯一实现在 **`<DSH_HOME>/shared/`**：共享通道 [`shared/qq-bridge-channel.mjs`](shared/qq-bridge-channel.mjs) 与 QQ 任务运行时上下文 [`shared/runtime-context.mjs`](shared/runtime-context.mjs)；两个插件包内 `lib/qq-bridge-channel.mjs` 只是内容相同的 re-export 兼容垫片，生产代码（onebot 的 `bridge.js`/`index.js`/`group-vision.js`、life 的 `index.js`/`lib/qq-owner-bridge.mjs`）直接 import 共享文件。它用同一个 `Symbol.for('dsh.xiaoman.qqBridge.channel.v2')` 挂冻结对象，不出现在 `Object.keys` / JSON 里；暴露 `attachBridge / bindOwnerTransport / getOwnerId / sendOwnerPrivate / getPromptContext / prepareTurn / recordTurn / getGroupInterestProfile / describeQqImage` 白名单方法。onebot 侧把发送出口绑定到管理员 QQ（`bindOwnerTransport`），life 只认这一条绑定，卸载时只释放自己那一份。绑定后 life 只接受 `dm:<ownerQQ>` / `private:<ownerQQ>` 两种私聊键（dsh-onebot 传的是后者）。`scripts/install-overlay.mjs` 会同时把这两个共享模块写到 `<DSH_HOME>/shared/`；手动覆盖 overlay 时必须一并复制，否则插件加载报 `ERR_MODULE_NOT_FOUND`。

### 5. 主人显式纠正取消

管理员在运行中的会话发“不对 / 等等 / 别回 / 撤回 / 我说错了 / 刚才那句不算”等短口令（≤24 字、纯文本）时，入站层直接取消该会话在途回合：`agent.cancel({ kind: 'user' })`、清 loop 残料与排队角色位、停止 deferred 补发跟踪、放弃未答的 foreground 问题；该口令不再进入模型。普通群成员和带媒体/引用段的消息不会触发。

### 6. 每日记忆文件备份（内置于 life 插件 · 可在设置里配置时间与位置）

life 管理中心「数据备份」里新增「🗂️ 记忆文件每日备份」：开关、每天备份时间（HH:MM）、记忆文件备份目录（本机绝对路径，保存时自动验证可写）、保存并应用、立即备份一次、刷新状态。

- **插件进程内调度**：life 每 30 秒检查一次（挂载 15 秒后先检查一次）；到设定时间且当天还没尝试过就执行一次；如果到点时 DSH 没开，下一次可用时补跑一次；状态写入 `<stateDir>/memory-files-backup-state.json`（最近尝试/成功时间、结果、备份目录、失败原因）。
- **设置字段**：`memoryFilesBackupEnabled / memoryFilesBackupTime / memoryFilesBackupDirectory` 在 Config schema（默认 `false / '04:00' / ''`）、插件 config.json 与 DSH 原生设置镜像里生效；经 `/api/bili-duty/data-backup/memory-files/settings` 保存（同源本机校验 + `requireBackupDirectory` 可写验证），不会改动业务备份的目录。
- **备份内容**：动态按数据目录生成 25 个源——life-memory（含 episodic SQLite、archive、details、情绪、候选等）、long-term-memory、memory-policy（含 QQ 桥 `qq-bridge.sqlite`）、personality-evolution、social-relationships、life-episodes、life-episode-sessions、life-decision-traces、life-agent-events、life-opportunities、life-shared-bili-links、embedding-memory-index、main-session-memory.json、autonomous-planner.json、meme-memory.sqlite3、persona-memory、人设 Markdown 等；输出到 `<目录>/<YYYY-MM-DD_HHmmss>/files/...` + `manifest.json`（字节数、sha256、方法、跳过项、错误）。
- **保留最近 N 天**：设置里新增「保留最近天数」`memoryFilesBackupKeepDays`（默认 30，可设 1–3650，含今天）。每次备份成功后、以及保存设置时，自动删除目标目录里早于保留窗口的 `YYYY-MM-DD_HHmmss`（含 `-2` 等重名后缀）日期备份目录；手动创建的其他目录一律不碰，备份失败时不会删旧备份。
- **一致性**：SQLite 用 `node:sqlite` 在线 `backup()` 生成完整单文件快照（含 WAL 未 checkpoint 数据），不直接拷 `-wal/-shm`；先写 `.staging-*` 再原子改名；并发锁 + 陈旧锁回收。

详见 [docs/MEMORY_BACKUP.md](docs/MEMORY_BACKUP.md)。`scripts/memory-backup.mjs` 保留为可选独立 CLI（手动运行/旧式 Windows 任务，通常不需要），核心逻辑在 `lib/memory-files-backup.mjs`。

### 7. 发布门禁

- `scripts/check-all.mjs`：语法检查 → 隐私扫描 → 全量离线测试；
- `scripts/privacy-scan.mjs`：扫描本机用户路径、私钥头、高置信 API 令牌、凭据赋值、带密码 URL 与文档里的疑似真实 QQ/群号；
- `scripts/make-patches.mjs`：从上游解包目录生成完整 `patches/*.patch`；写入完整补丁时会清理临时的 `*-overlay-sync.patch` 增量层；
- `scripts/verify-patch-coverage.mjs`：离线联合检查基础补丁与 `*-overlay-sync.patch` 的文件覆盖、hunk 数量和层内重复路径；
- `scripts/verify-patch-apply.mjs`：CI 对固定 npm 上游版本依次应用基础补丁与增量同步层，并逐文件比对 overlay；出现漂移时输出差异上下文。
- `.github/workflows/ci.yml`：仅在 `windows-latest`、Node 24 跑 `check-all`（项目只支持 Windows；Linux 不作为验收平台）。

## 目录

```text
overlay/
  dsh-dafeiyu-life/           可直接覆盖安装的已修改文件（基于 2.8.7）
    lib/qq-owner-bridge.mjs   QQ ↔ life 共享桥（v3：SQLite / 证据守门 / Symbol 通道 / 群兴趣画像 / describeQqImage）
    lib/qq-durable-store.mjs  SQLite WAL 持久层：日志、群日志、outbox 状态机、旧 JSON 导入
    lib/qq-extraction-guard.mjs  语义提炼守门纯函数（证据子串 / 情绪 / 摘要）
    lib/qq-bridge-channel.mjs Symbol 通道兼容垫片（re-export ../../../../../shared/qq-bridge-channel.mjs）
    lib/data-backup.mjs       2.8.7 上游备份校验 + 放行 qq-owner 情绪来源（否则 QQ 情绪写回后业务备份会报“情绪历史不合法”）
    lib/memory-files-backup.mjs 记忆文件每日备份核心（源列表/配置/SQLite 快照/manifest/到期判定/状态）
    lib/management-console.html / management-console.js  数据备份页新增「记忆文件每日备份」设置面板；生活决策额度上限 500
    index.js / lib/autonomous-planner.mjs / lib/life-experience-readiness.mjs / lib/life-settings-control.mjs / lib/life-settings-projection.mjs  生活决策额度 288→500 的 10 个文件同步（含 3 篇上游 docs）
  dsh-onebot-qq/              可直接覆盖安装的已修改文件（基于 0.12.1）
    lib/bridge.js             life 接线、纠正取消、旁观额度、活跃期/话题/表情/视觉接线、流式首泡订阅与票据、/task 启动、群发后回查/退避接线、写句柄自愈调用顺序
    lib/bystander.js          群聊旁观：触发档位、每小时额度、兴趣词解析
    lib/client.js             设置页字段（兴趣触发模式/两档小时额度等；已无旧回执/看门狗开关）
    lib/connection.js         request 事件分发（onRequest）、notice 放行、OneBotActionError 保留 retcode/wording
    lib/index.js              传输绑定到共享 Symbol 通道、群邀请自动同意（白名单判定）、新配置 schema/透传、notice 路由、reload-doctor 接线；taskReceiptEnabled 仅 deprecated false
    lib/group-followup.js     群聊接话活跃期（默认 90s，被叫/真实发言后续期，模型自判）
    lib/group-topic.js        群聊话题回溯内存时间线（160 条/群，向上回溯 40 条/3000 字/10 分钟空档/180 分钟）
    lib/group-sticker.js      受控表情包 catalog 解析与 [[表情:ID]] 标记
    lib/group-vision.js       群图片/表情包经共享通道调 Life 视觉
    lib/stream-first-reply.js 主人私聊流式首泡票据/首段分界/尾段前缀对齐/取消
    lib/async-task-runner.js  显式 /task 独立后台任务：编号回执、并发/排队/超时/持久化/通知至多一次
    lib/group-send-recovery.js 群纯文本歧义失败只读 get_group_msg_history 回查与有界已确认 ID
    lib/group-availability.js 群禁言/离群/120/110 每群独立内存退避，恢复后等显式 @
    lib/reload-doctor.js      热重载后清理旧同名 fiber 与 onebot-* 孤儿 Agent 的原生 teardown
    lib/inbound.js / inbound-queue.js / outbound.js / prompt.js / tools.js / trace.js / types/*.d.ts  上述功能的管线接线与类型
    lib/interim.js            终稿发送完成后释放主动回复的活跃档位
    lib/settings-remote.js    设置读写范围（小时额度 0–100；冷却/每日上限可为 0；已无旧 taskReceipt/fastAck 开关）
    lib/correction-cancel.js  显式纠正/撤回口令判定与取消
    lib/qq-bridge-channel.mjs Symbol 通道兼容垫片（re-export ../../../../../shared/qq-bridge-channel.mjs）
shared/
  qq-bridge-channel.mjs       跨插件通道唯一实现（安装到 <DSH_HOME>/shared/qq-bridge-channel.mjs）
patches/
  dsh-dafeiyu-life.patch      上游 npm 包 2.8.7 → overlay 的完整 unified diff（含新增模块与额度补丁）
  dsh-onebot-qq.patch         上游 npm 包 0.12.1 → overlay 的完整 unified diff（含新增模块）
examples/
  personas/xiaoman-full.md    小满人设示例（可替换成你自己的角色）
  prompts/xiaoman-qq-group-prompt.md
  config/                     人设/QQ 配置示例（均为占位符，绝不含真实凭据）
scripts/
  install-overlay.mjs         把 overlay 复制到本机 DSH profile（自动备份到 node_modules 外）
  privacy-scan.mjs            发布前隐私/凭据扫描
  check-all.mjs               语法 + 隐私扫描 + 全量离线测试
  make-patches.mjs            上游解包目录 → patches/*.patch
  memory-backup.mjs           可选独立 CLI（核心逻辑来自 lib/memory-files-backup.mjs；自动备份已内置 life 插件）
test/                         零外网、零真实 QQ/存储的离线测试
docs/DESIGN.md                架构、数据流、安全边界与已知取舍
docs/SECURITY.md              威胁模型、残余风险与发布检查
docs/MEMORY_BACKUP.md         每日记忆文件备份的配置、命令、布局与恢复说明
CHANGELOG.md                  版本更新日志（含已验证 / 未验证项与已知限制）
third_party/                  上游许可证与出处
```

> `patches/` 是针对上游 npm 包 2.8.7 / 0.12.1 的完整 diff（含新增的 SQLite 持久化、证据守门、Symbol 共享通道、纠正取消、群聊额度/邀请、Life 额度补丁、流式首泡、`/task`、群发送回查、禁言退避、群会话自愈、活跃期/话题回溯/表情包/视觉模块），方便 review；仍以 `overlay/` 为安装来源。补丁按 **LF 归一**后的上游生成（上游 `dsh-dafeiyu-life/index.js` 发布包是 CRLF）：把官方 tarball 解包、换行转 LF 后 `git apply patches/dsh-onebot-qq.patch` 能逐字节还原 `overlay/`。升级上游前请用 `node scripts/make-patches.mjs --life-upstream <dir> --onebot-upstream <dir> --write` 重新比对并重新生成。`overlay/` 里的文本文件统一 LF，与安装目录只有换行符差别。**`shared/qq-bridge-channel.mjs` 不属于任一 npm 包**，由 `install-overlay.mjs` 单独安装到 `<DSH_HOME>/shared/`（仓库 0.3.0 已实测：安装版全部自改文件 LF 归一后与 overlay 的 SHA-256 一致；tarball+补丁则还原出不含 shared 的两包 overlay）。

## 快速开始（手动 / 自担风险）

环境：Node.js ≥ 24（`node:sqlite` 内置）、DSH desktop profile 已安装：

- `dsh-dafeiyu-life@2.8.7`
- `dsh-onebot-qq@0.12.1`

推荐先复制整个 profile 或备份两个插件目录。overlay 只包含改动文件，不改上游依赖和静态资源。

```powershell
# 1) 查看将覆盖哪些文件（默认 dry-run）
node scripts/install-overlay.mjs --profile "$env:DSH_PROFILE_DIR"

# 2) 真正安装：自动先把旧文件备份到 <profile>/life-kit-backup/<timestamp>/
node scripts/install-overlay.mjs --profile "$env:DSH_PROFILE_DIR" --apply
```

也可以直接手动把 `overlay/dsh-dafeiyu-life` 与 `overlay/dsh-onebot-qq` 下的文件复制到对应 `node_modules/<包名>/` 同名位置，并把仓库 `shared/qq-bridge-channel.mjs` 复制到 `<DSH_HOME>/shared/qq-bridge-channel.mjs`。应用后需要完整退出并重启 DSH（或经插件管理器可靠重载）。两个插件与共享通道必须**一起**更新（旧版字符串全局桥已被移除；包内垫片与生产入口都指向共享文件）。

接着按示例配置：

1. [examples/config/persona.patch.example.yml](examples/config/persona.patch.example.yml)：全局 persona 插件读共享 Markdown；
2. [examples/config/life.qq-share.example.json](examples/config/life.qq-share.example.json)：`bili-duty/config.json` 中需要合并的字段（路径换成你的）；
3. [examples/config/onebot.patch.example.yml](examples/config/onebot.patch.example.yml)：`cordis.patch.yml` 的 `dsh-onebot` 配置，替换 `<OWNER_QQ>`、`<GROUP_ID>`、`<WORKSPACE>`、`groupAllowFrom`；**不要提交真实 accessToken**；
4. 群聊需要先把机器人 QQ 拉进群，再把群号填进 `groupAllowFrom`，默认空数组意味着所有群仍拒绝（也不会自动同意任何群邀请）；进了白名单之后，任何人邀请机器人进这些群都会被自动同意。

## 本地测试与门禁

```powershell
node --test test/*.test.mjs      # 104 项离线测试（17 个测试文件）
node scripts/check-all.mjs       # 语法检查 + 隐私扫描 + 全量测试（CI 跑这个）
node scripts/privacy-scan.mjs --list   # 只跑隐私扫描；--json 可机读
```

测试全部离线：临时目录 + 假模型响应 + 假 chat/agent + 临时 SQLite，不访问网络、不连接真实 QQ、不读取真实存储。

## 安全与隐私（请先读）

- **不要提交真实配置**：DSH profile 的 `cordis.patch.yml`、`bili-duty/config.json`、`personas.json`、日志、人设私有内容等可能含 accessToken、QQ号、平台 UID、私聊或记忆。
- **QQ 私聊日志是明文的**：非敏感回合原文存放在 `memory-policy/qq-bridge.sqlite`（及 WAL/SHM 文件）里；敏感分类命中时不落原文。它不是端到端加密，也不是经过正式安全审计的隐私保证。旧版 JSON 文件首次导入后仍留作回滚备份，确认不需要可自行删除。
- **分类器是规则启发式，可能漏检/误检**；`evidence` 子串校验能挡住编造/改写，但判断不了是不是玩笑。重要秘密不要交给任何机器人。
- **语义提炼会把一轮对话（截断后）发给已配置的 life 模型路由**；不需要该功能可改配置/去掉调用。
- **outbox 至少一次**：已发出但未写回完成状态的消息，在租约回收后可能重发一次（详见 `docs/SECURITY.md`）。
- **不是操作系统沙箱**：Symbol 通道防枚举/误用，不对抗同进程恶意代码；真实权限边界是 DSH preset/工具注册与入站白名单。
- **新架构（0.3.0）的额外暴露面**：主人私聊回答会经宿主 `assistant-stream` 由插件先发首段（已发不可撤回）；`/task` 仅管理员本人私聊但继承 unrestricted 预设能力，任务状态文件含任务内容/结果摘要；群发后回查只读历史绝不重发写，退避状态仅内存且重载清空；写句柄自愈走宿主内部 effect disposer，只清旧 `dsh-onebot`/`onebot-*`；群话题/活跃期仅内存、每次 @ 增加历史 token；图片识别经 Life 宿主视觉，描述是不可信数据；表情包仅认 catalog ID。详见 [docs/SECURITY.md](docs/SECURITY.md)。
- QQ 是第三方 OneBot/LLBot 接入，存在账号风控；建议专用小号、只加可信群、白名单从空开始，不开放本地文件/终端给群聊成员。
- 直接覆盖 `node_modules` 与同进程通道属于原型做法，不是稳定上游 API；升级任一上游可能失效，需要重新审查补丁。

更完整的威胁模型、残余风险与发布检查见 [docs/SECURITY.md](docs/SECURITY.md)，数据流与取舍见 [docs/DESIGN.md](docs/DESIGN.md)。

## 目前还希望继续优化的点

1. **从 node_modules overlay 升级为上游友好的 DSH 插件/扩展点**：Symbol 通道已经比 `globalThis` 字符串桥干净，但仍是同进程私有约定；life 还没有公开的频道 API，希望抽成稳定服务/事件总线。
2. **首泡/回执的真实端到端验证**：主人私聊流式首泡已有 `chatId+sessionId+sourceMessageId+turn` 票据、前缀对齐与撤回取消（`lib/stream-first-reply.js`），但仍需真实 QQ 自然流量验证段落切分与到达时序；已发出的消息物理上无法撤回；`/task` 真实模型任务、真实 241 回查与禁言/退避 notice 也待在线采样。
3. **outbox 端到端去重**：当前是发送前去重 + 至少一次语义；若 OneBot 能返回可核对的发送回执/消息 id，可进一步做回执级去重。
4. **语义提炼可靠性**：已有原文子串证据校验与离线回放用例；还需评估真实模型对 `evidence` 字段的遵循率，可补小模型分类/批量合并/质量评估。
5. **人格成长的私密证据**：QQ 主人私聊已进入 life 反思候选，但上游人格成长对 private-social 证据非常保守，通常只能影响记忆/认识，未必形成 trait；需要更严谨且不被几句话操纵的设计。
6. **群聊隔离的长期记忆**：目前只有每群 20 轮短日志（SQLite）；如何做不泄露主人私密的跨群认人/群内长期记忆仍未做。
7. **安全审计与可移植性**：规则守门、提示注入、宿主工具权限、跨平台（非 Windows / 非 LLBot）需要真实环境验证；overlay 仍锁定 life 2.8.7 / onebot 0.12.1。

项目后续升级以小满自身的需求、数据安全和长期运行稳定性为优先；上游兼容性作为依赖维护事项单独验证。

## 许可与署名

- 本仓库原创的 QQ↔life 桥接、持久层、语义守门、Symbol 通道、纠正取消、隐私扫描、测试与文档：MIT（见 [LICENSE](LICENSE)）。
- `overlay/dsh-dafeiyu-life/` 是 [dsh-dafeiyu-life 2.8.7](https://www.npmjs.com/package/dsh-dafeiyu-life)（MIT）的修改衍生文件，保留上游版权；见 [third_party/dsh-dafeiyu-life.LICENSE](third_party/dsh-dafeiyu-life.LICENSE)。
- `overlay/dsh-onebot-qq/` 是 [dsh-onebot-qq 0.12.1](https://github.com/mario841859784/dsh-onebot)（BSD-3-Clause）的修改衍生文件（含群聊旁观额度/兴趣画像、群邀请自动处理、纠正取消、群接话活跃期、话题回溯/表情包/视觉、流式首泡、`/task`、群发送回查、禁言/离群退避、写句柄自愈等本地补丁的同步），保留上游版权；见 [third_party/dsh-onebot-qq.LICENSE](third_party/dsh-onebot-qq.LICENSE)。
- 设计上参考了社区项目 `agy-hakimipara` 的公开工程实践（原文证据、持久化状态机、隐私扫描、门禁等思路），**未复制其源码**；流式首泡/显式 `/task`/群发后回查/禁言退避四项为本机 MIT 项目的**净室重写**；其许可为 PolyForm Noncommercial 1.0.0。
- 本套件与上述上游项目、DeepSeek、腾讯 QQ、NapCat/SnowLuma/LLBot 均无隶属或授权关系；所有第三方名称仅用于说明兼容性与出处。
