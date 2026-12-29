# T01 架构审计（2026-12-30 续作）

> 范围：继续剩余模块职责分类；建立持久化状态写入者、配置来源与消费位置、运行时资源注册/释放及旧路径清单；调查剩余两组 Life 循环依赖根因与拆分候选。
> 工作分支：`codex/t01-arch-audit-20261230`，基线 `d30d185679c58243110dc1a0e48c91e1ac89925a`（集成分支 `codex/t04-t05-t06-integration-20261229`）。
> 本文件只记录静态证据与候选方案：**未实施核心存储重构**，未改运行时、overlay、发行补丁、锁定设计或配置默认值。

## 0. 方法与证据边界

1. 源码依据为 pinned 发行包（Life 2.8.7、OneBot 0.12.1）按 base → overlay-sync → final-sync 应用后的最终源码树，与 `verify-patch-apply.mjs` 的实际发行重建一致；依赖关系依据 `dependency-inventory-ast.json`（Acorn AST，440 节点 / 1107 内部边 / 666 外部 / 0 未解析 / 4 动态 / 2 SCC）。
2. 分类逐模块核对：模块头注释与职责声明、导出符号（`export` 行）、相对导入与绑定名、AST 入边调用者；没有仅凭文件名或目录位置分类。层名只使用 `scripts/architecture-boundaries.mjs` 已有 11 个取值。
3. 清单为静态扫描与关键调用链阅读结果：写入者扫描覆盖 `pinned-src/{life,onebot,shared}` 中所有含文件写调用的模块（156 个，含临时文件、导出与日志）；下表按持久状态域归并，不把“扫描到写调用”等同于“唯一写入者已证明”。
4. 未执行真实 Host、真实 QQ/B 站/模型调用；未修改任何业务代码或存储格式；未将本审计结果标为 T01 整项完成。

## 1. 模块分类增量（97 个，累计 132/440）

本次新增分类：OneBot 39 个、Life 58 个。累计已分类 132、未分类 308、缺失登记 0；已分类边界违规 0、历史循环无扩张；两组 Life 历史 SCC 保持原登记（见 §4）。
层分布（全部 132）：`channel` 54、`behavior-application` 17、`runtime-config` 15、`infra` 14、`observability` 12、`privacy-policy` 8、`bridge-protocol` 3、`runtime-contract` 3、`behavior-kernel` 3、`runtime-identity` 2、`memory-kernel` 1。

### 1.1 OneBot（39 个，`scripts/architecture-boundaries.mjs`）

| 层 | 模块 |
|---|---|
| `channel` | `ask-foreground.js`（宿主问答前台等待适配，hold/release abort）、`ask-tool.js`（`ask_user` 工具注册与超时/问题校验）、`bystander.js`（群聊旁观环形缓冲/触发规则/回顾上下文）、`card-relay.js`（宿主 tool-call/plan/question 卡片转 QQ 文本）、`chat-tails.js`（`/new` 后上下尾巴，写 `chat-tails.json`）、`chat.js`（chat-id、会话 id、DM/群/@ 纯策略）、`commands.js`（斜杠命令分发）、`connection.js`（OneBot 11 WS 反向/正向传输、echo/心跳/重连与 stop 清理）、`correction-cancel.js`（显式纠正口令取消运行回合；内联 `adminUsers` 判断记录为权限入口分散）、`cq.js`（CQ 码/段解析与 @ 检测，纯函数）、`deferred.js`（超时结果补发登记，写 `deferred-delivery.jsonl`）、`gif-sheet.js`（GIF 抽帧长图，可选依赖失败静默，写新图片）、`image-shrink.js`（入站图缩放，写新文件不覆盖原图）、`inbound-queue.js`（每会话串行链与连发合并，内存态）、`interim.js`（中间消息/沉默哨兵/召回与 t2i 输出）、`media.js`（入站下载/临时目录 6h 清理/出站 base64）、`notices.js`（notices 配置值→文案统一解释）、`poke.js`（戳一戳过滤/节流/伪事件）、`qq-faces.js`（QQ 官方表情静态表）、`question-answer.js`（问答文本回复纯解析）、`split.js`（Markdown 整形/转发块/敏感软审计）、`stt.js`（SILK/ffmpeg 转 WAV + whisper 子进程串行超时）、`t2i/*`（`parser/measure/fonts/canvas/elements/index`，纯布局/字体/画布渲染与入口）、`commands.js` 已列、`task-workspace.js` 另列 |
| `behavior-application` | `async-task-runner.js`（后台任务受理/排队/超时/取消/回执状态与持久化，属任务应用层；物理仍在 QQ 包，迁移归 T06）、`task-profile.js`（任务复杂度建议分类、任务提示与运行期守卫） |
| `observability` | `health.js`（脱敏健康快照与诊断 ZIP 导出，写导出文件）、`trace.js`（逐消息 traceId 与决策 JSONL 轮转写入，后台队列）、`record.js`（入站事件脱敏 JSONL 录制/轮转）、`inject.js`（默认关闭的调试注入通道，轮询文件并复用真实入站管线）、`ref.js`（故障参考号生成与内存有界登记，无正文） |
| `infra` | `errors.js`（错误链格式化与日志 stack 纯函数）、`task-workspace.js`（宿主 WorkspaceRegistry 严格绑定/释放适配；不属行为内核，按独立审查意见不登记为 `behavior-kernel`） |
| `runtime-config` | `napcat-api.js`（`qq_napcat_api` 动作白名单/硬禁区/允许目录解析与运行期规则）、`settings-remote.js`（`onebotSettings` 设置远程服务、键清单/默认值/校验与配置编辑） |

OneBot 仍待审（4 个）：`index.js`（850 行插件装配/生命周期/配置 schema，不整文件豁免）、`registry.js`（1484 行会话映射/恢复/退休/模型选择混合）、`replay.js`（离线回放入口，属测试工具，现有层表无工具层）、`client.js`（浏览器设置面板 bundle，无 UI/客户端层，仅确认其静态依赖与 fallback 契约）。

### 1.2 Life（58 个）

| 层 | 模块（主要职责） |
|---|---|
| `infra` | `durable-file-lock.mjs`（跨进程 JSON 事务锁/实例租约）、`context-budget.mjs`（仅提示词的文本/JSON 有界裁剪，纯函数）、`cold-restore-fence.mjs`（冷恢复/救援标记启动栅栏，只读抛错）、`instance-shutdown.mjs`（插件作用域停止协调、子进程/定时器跟踪；不宣称进程级静默）、`storage-layout.mjs`（存储域布局/迁移路径唯一解析，含迁移与返乡执行）、`backup-directory.mjs`（用户备份目录校验与 gzip JSON 写出）、`http-json-body.mjs`（请求体 UTF-8 单次解码与 strict 模式）、`life-public-read-coalescer.mjs`（同账号同视频短期合并/内存有界缓存）、`dm-detail-singleflight.mjs`（同请求在途合并，不缓存结果）、`network-poll-backoff.mjs`（持久化只读轮询退避，走文件锁） |
| `channel` | `dm-delta.mjs`（B 站 `new_sessions` 发现提示归一）、`social-person-identity.mjs`（平台人物引用；兼画像展示预算，混合）、`life-public-capabilities.mjs`（只读创作者/评论者公开作品读取适配）、`life-public-metadata.mjs`（公开视频元数据校验与失败代码归一）、`local-life-source.mjs`（本地观看/评论→生命事件适配）、`bv-to-av.mjs`（BV/AV 纯转换）、`bili-content-ref.mjs`（内容引用类型化校验/URL）、`comment-meme-prompt.mjs`（梗图提示词构造）、`comment-root-resolver.mjs`（评论线程根/发送目标坐标解析）、`notification-receive-lifecycle.mjs`（可信接收适配器的租约/凭据/发现状态机） |
| `behavior-application` | `claim-provenance.mjs`（无证据第一人称/观看/作者声明文本守卫）、`friend-relationships.mjs`（好友关系增长台账，写 `friend-relationship-observations.json`，自带持久化需关注）、`favorite-style.mjs`（人格/兴趣公开线索）、`life-home-feed-evidence.mjs`（首页结果脱敏摘要与开场 episode）、`life-episode-value.mjs`（证据新颖度资源信号）、`conversation-topic-state.mjs`（模型自评话题状态归一）、`life-public-discussion-window.mjs`（进程内 10 分钟公共讨论窗口）、`social-autonomy-contract.mjs`（纯社交决策契约/动作提案校验）、`dm-life-readiness.mjs`（只读等待 Life 考虑结束的有界提示）、`owner-dm-preferences.mjs`（主人私聊推荐反馈捕获，经 `friend-learning` 写入观察状态） |
| `behavior-kernel` | `life-action-protocol.mjs`（共享 Life 行动契约：观察/意图/一次性证据/结果，纯函数）、`todo-lineage.mjs`（已接受 TODO 血缘与来源一致性，不作授权） |
| `runtime-config` | `state.mjs`（数据家目录/配置读写/家文件引导，混合）、`life-settings-control.mjs`（Life 设置 v2 映射、节奏/活动时段、旧视频补丁兼容断言）、`model-routing.mjs`（有效模型选择与任务路由，纯配置解析）、`owner-contact-policy.mjs`（联系窗口/配额预设与判定）、`mentions.mjs`（@ 配置解析与提及策略）、`life-pace-policy.mjs`（节奏与视频闸门）、`uid-labels.mjs`（白名单 UID|备注解析）、`private-conversation-limits.mjs`（私聊采集上限常量，无 schema 校验入口）、`comment-meme-rules.mjs`（主人可编辑词法梗规则校验与读写）、`runtime-controls.mjs`（运行控制投影/主暂停计划，纯计算） |
| `runtime-contract` | `recall-request.mjs`（只读回忆请求/时间表达归一与资格过滤）、`active-recall-contract.mjs`（跨渠道回忆查询/细节选择/上下文拼接契约） |
| `runtime-identity` | `life-willingness-scope.mjs`（账户/本地意愿作用域解析，纯函数） |
| `privacy-policy` | `interaction-privacy.mjs`（B 站私密边界提示与诊断白名单）、`account-memory-boundary.mjs`（当前账号事实不得被历史账号记忆冒充）、`social-tier.mjs`（社交层级能力上限；兼线程 ID/措辞启发式，混合）、`local-owner-contact-scope.mjs`（本地主人联系窄作用域，默认值不等于授权）、`video-scene-cues.mjs`（不可信视觉模型输出的受限场景注记/注入过滤）、`dm-context-retention.mjs`（每收件人短期私聊上下文裁剪，不碰回执/配额）、`life-shared-link-policy.mjs`（既有分享链接的当前读取许可复核） |
| `observability` | `model-failure-diagnostics.mjs`（稳定失败指纹，不含正文/密钥/URL）、`model-task-usage.mjs`（任务启动计数 JSONL，非 token 账单）、`video-launch-reason.mjs`（视频启动失败稳定类别）、`life-planner-status.mjs`（管理只读投影聚合，逐项降级）、`vision-production-status.mjs`（最近真实视觉尝试只读投影，防伪造/符号链接）、`life-management-events.mjs`（本地管理台 SSE 变更提示，内存态） |

Life 仍待审：`index.js`（13875 行装配）、`long-term-memory.mjs`、`life-memory-gateway.mjs`、`life-willingness.mjs`、`life-opportunities.mjs`、`lcb` 系列（`life-reflection`、`autonomous-planner` 已分类但 `life-continuation`、`interaction-*` 未分类）、`data-backup.mjs`、`cold-state-snapshot.mjs`、`portable-disaster-queue.mjs`、`storage-migration-queue.mjs`、记忆/情景/社交/视频其余模块等 308 个；其中循环涉及模块按 §4 单独审查，不在本次按主职责贴层。

### 1.3 本次分类发现的职责/边界记录（只记录，未修复）

- `state.mjs` 混合数据目录解析、配置读写与默认文件落地；`friend-relationships.mjs` 在业务文件中直接写持久台账；`comment-meme-rules.mjs` 直接读写规则文件——三者均与“唯一存储/配置入口”目标有距离。
- `correction-cancel.js` 内联 `adminUsers` 判断与 `xiaoman-qq-authority.js` 并存（首批已记录，本次复核确认仍存在）。
- `task-workspace.js` 是宿主 WorkspaceRegistry 严格适配，登记 `infra` 而非 `behavior-kernel`；`async-task-runner.js` 为任务应用层，但剩余依赖仍指向 QQ bridge 注入，归 T06 处理。
- 本批新增分类命中 0 条现有规则违规；这只说明规则覆盖的边无违规，不代表模块内部职责或存储所有权合格。

## 2. 持久化状态及写入者清单

路径均相对 Life 数据根（默认 `$DSH_HOME/bili-duty`，可经 `.bili-duty-location-v1.json` 重定位）或 QQ `mediaDir`。写入机制来自源码写调用扫描（`writeFileSync/appendFileSync/renameSync/writeFile/SQLite` 等）。

### 2.1 Life 身份、记忆与人格

| 状态/文件 | 写入模块（入口） | 机制/约束 | 读取与备注 |
|---|---|---|---|
| `long-term-memory/dafeiyu.json`（身份记忆，`IDENTITY_FILE`） | `identity-memory-store.mjs`（`save`）、`long-term-memory.mjs` 委托 | 临时文件 `0o600` + `renameSync` | 记忆内核；外部旧 `fish-memory/*.json` 由 `long-term-memory.mjs:764` 显式导入，只读源文件 |
| `life-memory/episodic.json`、`episodic-v1.sqlite3`、`episodic-cutover-v1.json` | `episodic-cutover.mjs`、`episodic-sqlite-migration.mjs`（`candidate.sqlite3` 构建后切换）、`episodic-startup.mjs` 启动编排 | 候选构建、`cold-restore-fence` 栅栏、`durable-file-lock` | `episodic-authority.mjs` 校验；`long-term-memory`/`life-memory-gateway` 经权威接口访问 |
| `life-memory/emotional-state.json` | `emotional-state.mjs` | 有界 512KB / 100 历史 / 4000 key | 情绪状态唯一模块 |
| `life-memory/interests.json`、`interests.json` | `life-interests.mjs` | 文件写入（上界见模块） | 兴趣状态；与人格/成长投影共用 |
| `life-memory/candidates.json` | `life-reflection.mjs`、`emotion-recall.mjs`（追加候选） | 8MB 上限 | 反思/回忆候选队列；`emotion-recall.json` 由 `emotion-recall.mjs` 写 |
| `life-memory/event-outbox.json` | `life-memory-coordinator.mjs` | 与 `life-memory-gateway`/`long-term-memory` 协作 | 记忆事件发件箱；`life-memory-gateway` 另写 `private-insights.json` |
| `life-memory/private-conversation-buffer.json` | `private-conversation-experiences.mjs` | 文件写入 | 私聊片段临时经历；非人格长期记忆 |
| `personality-evolution/v1.json`、`persona-growth` 的 `v1.json`/`previous.json` | `personality-evolution.mjs`、`persona-growth.mjs` | 文件写入 | `data-backup`、`memory-files-backup` 列入备份清单 |
| `character-identity.json`、`life-memory/…` 等整体快照 | `cold-state-snapshot.mjs`（33 处写调用）、`portable-disaster-queue.mjs`、`data-backup.mjs`、`memory-files-backup.mjs`、`portable-backup-rescue.mjs` | 离线停机/恢复事务，锁 + 冷恢复栅栏 | 恢复与备份写入者多，但都要求停机；仍非单一写入模块 |
| `memory/` 神经投影、`embedding` 索引 `manifest.json` | `memory-neural-projection.mjs`、`embedding-memory-index.mjs`、`embedding-runtime-manager.mjs` | 文件/模型缓存写入 | 索引可由源记忆重建 |

### 2.2 约定、意愿、计划与任务

| 状态/文件 | 写入模块 | 机制/约束 | 备注 |
|---|---|---|---|
| `owner-agreements.json`（另有 `.simulation.json`） | `life-agreement-kernel.mjs`（`change`/`retainOpportunity` 私有 `save`） | 事务锁校验上下文 → `wx` 临时文件 `0o600` → `renameSync` | 约定唯一写入者；`life-agreement-application` 只编排 |
| `life-willingness-admission.json` | `life-willingness-admission.mjs` | `withLifeWillingnessLedgerLock` + `wx` 临时文件 + rename | 与 `life-planner-atomic` 共用锁；`autonomous-planner`/`life-willingness` 读写 |
| `owner-todos.json`、`owner-todo-followups.json` | `life-plan-store.mjs` | 独立锁 `.owner-todos-write.lock` + 大小上限 + 临时文件 rename | 计划唯一持久写入；`owner-todos.mjs`/`owner-todo-followup.mjs` 经其读写 |
| `autonomous-planner.json` | `autonomous-planner.mjs` 及 `life-willingness.mjs` 写回片段 | 临时文件/原子写 | 计划器状态与意愿状态同文件，写入者需进一步核对是否唯一 |
| `social-intentions.json`、`video-recommendations.json` | `social-intentions.mjs`、`video-recommendations.mjs` | 文件写入 | 社交意图与推荐候选 |
| `social-cognition.json`、`social-rhythm.json`、`social-grants.json`、`life-account-scope.json` | `social-cognition.mjs`、`social-interaction-rhythm.mjs`、`account-social-grants.mjs`、`account-life-scope.mjs` | 文件写入 | 账户作用域/授权与社交节律 |
| `session-integration-v1.json`、`life-action-records.json`、`unified-life-dm-owner-cutover.json` | `session-integration-policy.mjs`、`life-action-records.mjs`、`unified-dm-cutover.mjs` | 文件写入 | 模式投影/行动记录/一次切换标记 |

### 2.3 B 站社交、私信、评论与发送事务

| 状态/文件 | 写入模块 | 机制/约束 | 备注 |
|---|---|---|---|
| `social-send-transactions/…/state.json`、`outbox.json` | `social-send-transaction.mjs`、`social-interaction-coordinator.mjs` | 事务目录逐级安全校验（非符号链接/大小上限）+ rename 占位 | 外发前占位、未知结果留待人工复核，不自动重试 |
| `owner-dm-agent.json`、`owner-dm-actions.json`、`dm-autoreply-state.json`、`comment-interact-state.json`、`owner-comment-agent.json` | `owner-dm-agent.mjs`（14 处写）、`owner-dm-actions.mjs`、`dm-autoreply.mjs`、`comment-interact.mjs`、`owner-comment-agent.mjs` | 文件写入/append；`account-binding.mjs` 引用同名文件做绑定/迁移校验 | 多模块状态集中在少数 JSON；`account-binding.mjs` 也写 `account-binding.json` 并列出上述文件 |
| `friend-interest-observations.json`、`friend-relationship-observations.json` | `friend-learning.mjs`、`friend-relationships.mjs` | 文件写入（关系台账 1MB/1800 事件窗口） | `owner-dm-preferences` 经 `friend-learning` 写入 |
| `qq-bridge.sqlite`（`owner_journal`/`group_journal`/`outbox`/`meta`） | `qq-durable-store.mjs`（`node:sqlite` `DatabaseSync`） | 单库读写，裁剪保留上限 | Life 侧 QQ 主人共享通道持久层；保留窗口裁剪，不是全量聊天镜像 |
| `dm-detail-queue.json`、`dm-poll-cursor.json`、`dm-life-inbox.json`、`confirmed-comment-recipients.json`、`interaction-network-backoff.json` | `dm-detail-queue.mjs`、`dm-poll-cursor.mjs`、`dm-life-inbox.mjs`、`confirmed-comment-recipients.mjs`、`network-poll-backoff.mjs` | 文件写入/临时文件 rename；退避文件走 `withDurableFileLock` | 轮询游标、确认收件人、退避状态 |
| `social-relationship` SQLite（`relationships.sqlite3`、`evidence.sqlite3`、`evidence-v1.json`） | `social-relationship-index.mjs`、`social-relationship-channels.mjs`、`social-portrait-gateway.mjs` | SQLite/文件写入 | 旧全局关系索引与按账户渠道证据并存；仅新证据可建立主动私聊资格 |
| 历史评论/私信抓取缓存 | `recent-comments.mjs`（`seen.md`、`comment-ledger-import-v1.json` 等）、`dm.mjs`、`comment-inbox.mjs` | 文件/游标写入 | 属渠道读取缓存，不等同记忆内核 |
| 视频行动/历史 | `portable-history.mjs`（`video-actions.sqlite3`、`session-watch-receipts-v1.json`）、`video-owned-ledger.mjs`、`life-video-gallery.mjs`（`manifest.json`） | SQLite/文件写入 | 冷恢复需激活（`cold-state-snapshot.mjs:12` 导入激活器） |

### 2.4 存储布局、迁移、备份与恢复事务文件

| 状态/文件 | 写入模块 | 机制/约束 |
|---|---|---|
| `.bili-duty-location-v1.json`（根指针）、`.bili-duty-migration-v1.json`（目标凭据） | `storage-location.mjs`（`migrateStorageOffline`） | 离线、`cold-restore-fence`、路径校验、临时文件 rename；管理 HTTP 不直接迁移 |
| `storage-layout-v1.json`、`.dafeiyu-storage-domain-v1.json` | `storage-layout.mjs`（20 处写调用）、`storage-life-retained.mjs`、`storage-maintenance.mjs`、`storage-large-data-v2.json` 等 | 域布局与迁移；`storage-layout.mjs` 为布局唯一解析者，但布局变更路径散在多个 storage-* 模块 |
| `.dafeiyu-domain-migration-job-v1.json`、`.dafeiyu-domain-migration-cancel-v1.json` | `storage-migration-queue.mjs` | 锁 + 原子写 + 离线 worker 子进程；只允许大型数据迁移，旧版迁移已移除 |
| `.dafeiyu-model-cleanup-job-v1.json`、`.dafeiyu-life-cleanup-job-v1.json`、`.dafeiyu-life-cleanup-v1.json`、`.dafeiyu-model-cleanup-v1.json` | `storage-cleanup-queue.mjs`、`storage-life-cleanup-queue.mjs`、`storage-maintenance.mjs`、`storage-life-retained.mjs` | 队列状态文件；迁移前断言不得有等待/运行中的清理 |
| 便携灾难恢复：`.portable-disaster-*.json/html/cmd`、`offline-reservation.lock`、job 锁 | `portable-disaster-queue.mjs`（6 处写）、`cold-state-snapshot.mjs`（恢复实现） | 离线预约、锁、维护租约、状态页与回滚脚本；恢复主体在 `cold-state-snapshot` |
| `.dafeiyu-life-return-evidence-v1.json`、`.dafeiyu-migration-maintenance-v1.json`、`.dafeiyu-main-deps-receipt-v1.json` | `storage-life-return-evidence.mjs`、`storage-migration-maintenance-state.mjs`、`main-dependency-update.mjs` | 维护证据/回执 |
| 用户备份目录（`requireBackupDirectory`） | `backup-directory.mjs`（`saveBackupJson`）、`data-backup.mjs`、`backup-rotation.mjs` | 用户显式选择的绝对路径；gzip JSON；非内部状态根 |
| 诊断导出 ZIP/日志（管理端触发） | `management-diagnostics.mjs`、`runtime-log-archive.mjs`、`runtime-log-retention.mjs` | 只读聚合导出或日志轮转，不算业务状态写入者 |
| `first-start-v1.json`、`host-model-verified-v1.json`、`bili_credential.json` | `first-start.mjs`、`host-model-verification.mjs`、`login.mjs`/`state.mjs`/`verify.mjs`/`uid.mjs` | 首启/模型验证/凭据；`bili_credential.json` 由多个认证模块写，属认证域，需在 T03/凭据专项核对唯一写入 |

### 2.5 QQ OneBot 渠道状态（`mediaDir` 或注入路径）

| 状态/文件 | 写入模块 | 机制/约束 | 备注 |
|---|---|---|---|
| `onebot-async-tasks.json` | `async-task-runner.js`（`stateFile` 由 `bridge.js:395` 注入） | 临时文件 + `rename`（async）；与内存任务表同步 | 任务状态机权威之一，T06 范围 |
| `chat-sessions.json`、`retired-sessions.json`、`switchable-sessions.json`、`session.jsonl` | `registry.js`（`ChatRegistry`） | 多处以唯一临时文件 + rename 原子写；`session.jsonl` 随宿主会话目录 | 1484 行混合模块，写入者集中但职责待细分 |
| `qq-inbox.jsonl`（轮转 `qq-inbox.<gen>.jsonl`） | `record.js`（`InboundRecorder`） | 独立串行异步 writer，2MB 轮转保留 2，入站正文脱敏 `redactDigits/redactFrame` | 可选录制（默认开关注释需按配置） |
| `qq-trace.jsonl`（轮转） | `trace.js`（`TraceSink`） | 内存队列 1000 + 单异步 writer，4MB 轮转保留 2 | 决策事件非正文；`replay.js` 回放时也写 trace |
| `deferred-delivery.jsonl` | `deferred.js`（`DeferredDelivery`） | 追加 JSONL，200 条上限，24h 清理 | 超时补发登记；有重试上限 3 及退避 |
| `chat-tails.json` | `chat-tails.js` | 800ms 防抖写 + stop 强制落盘 | `/new` 后 8 条尾巴 |
| `qq-actions.log` | `outbound.js` | 追加审计日志 | 动作审计 |
| `reload-doctor.log` | `reload-doctor.js` | 追加诊断日志 | 热重载清理元数据 |
| 媒体临时文件、`-sheet.png` 等 | `media.js`、`gif-sheet.js`、`image-shrink.js`、`stt.js`（`audio.wav`） | 新文件、TTL 清理、不覆盖原图 | 非领域状态 |
| 配置与密钥（宿主 profile） | `settings-remote.js` 经宿主 config editor 写入；`index.js` 只读 `Config` | 见 §3.1 | 插件不自写 profile 文件 |

**唯一写入者核对结论（静态）**：`owner-agreements.json`（kernel 私有 save）、`owner-todos.json`/`owner-todo-followups.json`（`life-plan-store` 锁内）、`social-send-transactions`（事务目录锁/占位）、`onebot-async-tasks.json`（runner 守卫）呈现清楚的单入口写入结构；`config.json` 同时被 `state.mjs`、`vision-environment-maintenance.mjs`、`storage-migration-queue.mjs`、`legacy-video-report-retirement.mjs` 等引用/写入，`character-identity.json` 被备份/快照/成长多模块写入，`account-binding` 与 `owner-dm-agent` 等同名状态存在跨模块协调，**尚未证明唯一写入者**；其余 156 个写调用模块中的临时文件/日志/导出未逐一纳入唯一写入审计。

## 3. 配置来源与消费位置清单

### 3.1 QQ（`dsh-onebot-qq`）

| 配置组 | 唯一 schema/默认值来源 | 生效前的兼容/归一 | 主要消费位置 |
|---|---|---|---|
| 连接：`mode/host/port/url/accessToken/reconnectMaxAttempts` | `lib/index.js:94` `Config`（zod） | `index.js:445` `resolveDeprecatedConfig`（仅 `maxImageBytes/imageMaxSize/maxInboundFileBytes` 旧别名） | `index.js:490` 构造 `OneBotConnection`；`connection.js` |
| 访问与身份：`dmPolicy/groupPolicy/allowFrom/groupAllowFrom/adminUsers/lifeOwnerQQ/allowAllUsers/requireMention/...` | 同上 schema | 无 | `index.js` policy → `bridge.js`（`ChatBridge`）、`chat.js` 纯策略、`xiaoman-qq-authority.js`（权威解析）、`commands.js` |
| 群聊行为：`bystander*/groupFollowup*/groupTopic*/groupSticker*/groupVision*/groupSendRecovery*/groupBackoff*/groupImageVision*` | 同上 schema | `notices` 由 `notices.js` 解释布尔/字符串 | `bridge.js` 装配并传各模块工厂；`group-*.js` |
| 会话与任务：`asyncTask*/taskReceiptEnabled/newMessagePolicy/autoSteerPolicy/agentPreset*/workspacePath*/streamFirstReply*/inboxQueue*/startupResumeEnabled/sessionAutoRecover` | 同上 schema | 无 | `bridge.js`、`async-task-runner.js`、`task-profile.js`、`stream-first-reply.js`、`inbound-queue.js`、`registry.js` |
| 媒体/语音/渲染：`mediaDir/tempTtlHours/outboundImageMaxBytes/inboundImageMaxPx/inboundFileMaxBytes/maxVoiceBytes/maxFileBytes/stt*/textImageThreshold/cardFooter/font*/gifFramesEnabled` | 同上 schema（`maxImageBytes`、`imageMaxSize`、`maxInboundFileBytes` 已 deprecated） | `resolveDeprecatedConfig` 新名优先 | `media.js`、`image-shrink.js`、`stt.js`、`interim.js`/`t2i/*`、`gif-sheet.js` |
| 提示词/记忆注入：`promptStyle/dmPromptFile/groupPromptFile/memoryFilesEnabled/wakeNames*/restrictedMemberPrefix/sensitivePatterns/rateLimitPerMinute/notices` | 同上 schema | `notices.js` 统一文案语义 | `prompt.js`、`prompt-setup.js`、`outbound.js`、`bridge.js`、`commands.js` |
| 设置页远程编辑：`SCHEMA_DEFAULTS` / `ALL_KEYS` / `NOTICE_KEYS` / `PENDING_SCHEMA_KEYS` / `SECRET_KEYS` | `lib/settings-remote.js:86/277`（另一份键清单与默认值） | `updateSettings` 校验未知键整单拒绝、revision 乐观锁 | 宿主 `onebotSettings` 远程服务 → 宿主 config editor；**与 `index.js` zod schema 平行维护，存在默认值漂移风险，需后续以单一 schema 生成/校验** |
| 管理前端 | `lib/client.js` 设置面板（T1 契约） | 无 | 通过 `onebotSettings` 远程服务读写，不直接读 profile |

### 3.2 Life（`dsh-dafeiyu-life`）

| 来源层 | 位置/入口 | 消费与投影 |
|---|---|---|
| 宿主 DSH 配置层 | `config-precedence.mjs`：`readHostConfigValue`、`normalizeHostConfig`、`findPluginSettingsRow(rows,'dafeiyu-life')`、`resolveConfigPrecedence` | `index.js:1314/1366/1392` 合并宿主配置、已保存本地配置与用户触碰键，生成生效 `cfg` |
| 插件默认值与本地覆盖 | `index.js:1020` `DEFAULTS` + `readLocalConfig(cfgFile)`（`state.mjs`）+ host settings 行；`SETTINGS_NAMESPACE='dafeiyu-life'`（`index.js:1294`） | `refreshCfg()`/`cfg` 是运行期读取入口；`legacyInstall` 分支保留旧安装默认值（`index.js:1268-1295`） |
| Life 生活设置 v2 | `life-settings-control.mjs`：`FIELDS` 12 项、`PACE`（quiet/natural/lively）、`lifeActivityWindows`/`validateLifeActivityWindows`、`lifeSettingsV2`/`planLifeSettingsV2`、`lifeDriverOwnership`、`assertLegacy*PatchCompatible` | `life-settings-projection.mjs` 投影给管理页；`autonomous-planner.mjs:787/1628`、`life-transition-readiness.mjs:12`、`quick-setup-options.mjs`、`runtime-controls.mjs`、`main-session-bridge.mjs`/`owner-dm-agent.mjs`（联系策略） |
| 配额/节奏/联系策略 | `life-quota-policy.mjs`（`LIFE_DECISION_QUOTA` 0–500 默认 24；`SOCIAL_ATTENTION_QUOTA` 0–288 默认 288/回退 24）、`life-pace-policy.mjs`（间隔 1–1440 分钟、视频闸门）、`owner-contact-policy.mjs`（quiet/natural/lively/custom 窗口与冷却）、`private-conversation-limits.mjs`（四上限常量） | 规划器、互动调度、私聊/评论代理、私聊采集；`owner-contact-policy` 被 `main-session-bridge.mjs:628/809`、`owner-dm-agent.mjs:644` 消费 |
| 模型路由 | `model-routing.mjs`（`effectiveModelSelection`/`configuredTaskModelRoute`/`withDefaultModelEffort`）、`host-model-image-settings.mjs` | `index.js:866/5196/5206/5233/5309/5345` 各任务路由；`host-model-call.mjs` 调用与 usage 采集 |
| 旧配置兼容/迁移 | `index.js:1047` `retireVideoReportConfig`（`legacy-video-report-retirement.mjs` 写回 config.json）；`index.js:1319` `retireLegacyVisionMode`；`index.js:1352-1355` 旧反思调度默认迁移；`index.js:1288-1292` 触碰键判定豁免旧默认；`legacyVideoTimerAllowed=>false`、`peakValley` 仅兼容；`dmMode/dmUid` 退役报错（`index.js:2125`）；`friend-directory.mjs` 旧三名单合并/导出 | 启动/设置读取时在内存或 config.json 上迁移；**`retireVideoReportConfig` 与 `storage-migration-queue`、`vision-environment-maintenance` 都可能改写 `config.json`，是潜在多写入点** |
| 运行期控制投影 | `runtime-controls.mjs`（`lifeSettingsV2` + `interactionRepliesEnabled` + `visionEnabled` + ready/masterAvailable → 24 位 revision）、`life-planner-status.mjs` 只读诊断 | 管理页 `/api/bili-duty/...` 与 Health；`index.js:12983` 等 |

**配置差距记录**：`settings-remote.js` 的 `SCHEMA_DEFAULTS/ALL_KEYS` 与 `index.js` zod schema 双份维护；`private-conversation-limits.mjs` 只有集中常量无 schema 校验；`napcat-api.js` 白名单/禁区与 `DEFAULTS` 的默认值需防止双写；Life 局部模块直接读取 `cfg` 字段（如 `cfg.dmOwnerUid`、`cfg.incomingImageRecognitionEnabled`）走单例 `getConfig`，未发现新的独立配置副本，但未做全量字段级覆盖证明。

## 4. 运行时资源注册、释放与旧调用路径清单

### 4.1 Life 生命周期（`index.js`）

- 实例租约与停机协调：入口 `claimSharedInstance(bootRoot,{managed:true})`（`index.js:714`，`shared-instance.mjs`）；失败分支只注册 `announcements.stop` effect 后返回（`index.js:720`）。正常路径建立 `instanceShutdown=sharedInstance.shutdown`，最后 `instanceShutdown.seal()`（`index.js:13869` 之前）。停止协调通过 `ctx.effect(()=>()=>instanceShutdown.stop(), ...)` 兜底（`index.js:733/7411/13869`）。
- `instanceShutdown.register(...)` 登记参与者（释放时按逆序）：`developer-announcements`（724）、`admitted-work`（729，`instanceWork.closeAndWait()` + `pauseableHostModels.abort()`）、`direct-children-snapshot`（730）、`automatic-session-scope`（803）、`life-resource`（840，`lifeResourceScheduler.closeAndWait`）、`shared-mcp`（2212）、`plugin-upgrade`（4027）、`interaction-scheduler`/`interaction-batcher`（6930-6931）、`native-notification-receive`（7392）、`embedding-runtime`（7409）、`emotion-wake-timers`（7475，清全部 timeout）、`reflection-periodic`（7537）、`private-conversation-periodic`（7572）、`memory-outbox-snapshot`（7603）、`video-action-bridge`（7951）、`main-session-bridge`（8972）、`emotion-recall-periodic`（8994）、`daily-dynamic-periodic`（9070）、`meme-learning-periodic`（9110）、`development-social-workbench`（9897）、`runtime-report-download`（9904）。
- `ctx.effect` 直接释放（主要项）：管理事件流 `lifeManagementEvents.close()`（993）、关系索引 `socialRelationships.close()`（1432）、渠道证据索引 `scopedChannels.close()`（1449）、公开回复唤醒 timer（1976）、社交唤醒 timers（4492）、社会邀请小时定时器（5624）、互动调度 stop（6932）、`dutyChild` 子进程 kill（6935）、管理单页 `tapIndex` disposer（6951）、只读内存 FTS close（7369）、语义模型健康检查 interval（7396）、长期记忆 stop（7450）、反思 stop（7538）、私聊片段 stop（7573）、历史推荐补录 interval（7597）、记忆协调器 stop（7599）、社交协调器 stop（7611）、凝练 interval（7615）、视频行动桥 stop（7952）、自主调度 stop（8761）、本地经历收集 interval（8777）、主 Session 桥/压缩器 stop（8973）、情绪回忆 stop（8995）、动态/梗学习 stop（9071/9111）、日志保留/视频缓存/每日备份/记忆文件备份 timers（9770-9819）、HTTP 路由 `ctx.webServer.register(...)`（13739/13746/13756，返回 disposer 交给 effect）、QQ 主人共享通道 `release`（13857-13859：清 interval、`uninstall`、`detach`、`bridge.close`）、`globalThis.__xiaomanLifeInvokeModelForMemes` 删除（13867）。
- 工具注册：`const tool = spec => ctx.tools.register(defineTool({...}))`（`index.js:2438`），注册返回值未在入口显式保存 disposer，依赖 Cordis 插件作用域回收；后续需在真实宿主重载中核对工具是否彻底注销。
- 资源风险：大量 `setInterval`/`setTimeout` 中部分只 `unref` 未登记统一释放（如 `semanticAssetTimer` 已登记、临时子进程超时定时器通常随 Promise 完成清除）；`ctx.effect` 内异步失败回滚路径已覆盖；`instanceShutdown` 只覆盖注册参与者与 effect，不能证明所有第三方 host 资源已静默。

### 4.2 QQ OneBot（`lib/index.js` 与 `bridge.js`）

- `apply(ctx, config)` 在挂载期构造：`OneBotConnection`（`index.js:490`）、`MediaStore`、可选 `TraceSink`/`InboundRecorder`/`InjectChannel`、`Transcriber`、`createPokeHandler` 及 `ChatBridge`；`reload-doctor` 通过动态 import 取得 `releaseStaleOnebotFibers`（`index.js:53`），启动前清理同名旧 fiber 与孤儿 Agent（`index.js:794`）。
- 唯一生命周期 effect（`index.js:778` async effect）：启动顺序 `releaseStaleOnebotFibers → bridge.start() → connection.start() → injectChannel.start()`；失败时逆序 `injectChannel.stop → bridge.stop → connection.stop`；成功后订阅 Life 共享通道 `subscribeOwnerTransport`（`index.js:835`），返回 disposer：`transportGeneration++`、`releaseLifeChannel()`、`injectChannel?.stop()`、`bridge.stop()`、`connection.stop()`。
- `ChatBridge.stop()`（`bridge.js:695-721`）释放：`foregroundUsage.dispose()`、`inboundQueue.stop()`、`streamReply.stop()`、`asyncTasks.stop()`、`registry.stop()`、`tails.stop()` 等；`agent` handle 在任务结束/替换时 `handle.dispose()`（`bridge.js:568/685`），`hold?.release()`（`bridge.js:1683`）。
- `OneBotConnection.stop()`（`connection.js:179-243`）：清 reconnect/selfHeal/reverseRetry 定时器，关 socket/server，fail 全部 pending 调用。
- 工具注册：`tools.js` 使用宿主 `defineTool` + 插件作用域注册；`tools.registerTaskFollowupTool` 的 disposer 未显式保存（台账既有记录）。`reload-doctor` 强依赖 Cordis 内部结构（`registry.values()`、`fiber._disposables`、`Symbol.for('cordis.effect')` 等），宿主升级可能静默失效，已 try/catch + 日志兜底。
- 任务资源：`async-task-runner.js` 的 stop/dispose 防重、超时 timer、`task._dispose`、取消后等宽限 2s 再 dispose（`async-task-runner.js:535/548-557/762-770`）；与 `task-workspace.js` 的 WorkspaceRegistry attach/detach 配对。

### 4.3 旧调用路径与兼容层清单

| 旧路径/兼容项 | 证据位置 | 退出条件/风险 |
|---|---|---|
| OneBot 配置旧别名 `maxImageBytes`/`imageMaxSize`/`maxInboundFileBytes` → 新名 | `onebot/lib/index.js:388-410`、`:445`（每次加载 warn 一次） | 一个发行周期后移除；`client.js`/`settings-remote` 不应再写旧名 |
| QQ 会话启动恢复/退休旧会话逻辑 | `onebot/lib/registry.js`（`chat-sessions.json`、`retired-sessions.json`、`switchable-sessions.json`）、`index.js:330` 描述 | 旧会话映射需保留兼容；`registry.js` 待逐段审 |
| QQ 任务工作区旧兼容 `ChatRegistry.attachToWorkspace` 吞异常路径 | `task-workspace.js` 头注释对比 | 任务 Agent 已走严格 `attachTaskToWorkspace`；旧聊天恢复路径保留 |
| 热重载旧 fiber 清理依赖宿主内部结构 | `onebot/lib/reload-doctor.js:74-158` | 仅启动期兜底；宿主 API 变化时失效 |
| Life 旧视频定时驱动/私有视频报告 | `life-settings-control.mjs`（`legacyVideoTimerAllowed=()=>false`、`assertLegacyVideoPatchCompatible`）、`life/index.js:332`、`:2125`、`legacy-video-report-retirement.mjs` | 旧字段保留备份可读，不再运行；`retireVideoReportConfig` 仍会写 `config.json`，退出条件是旧配置字段全部消失后删除迁移写入 |
| Life 旧 `visionMode`/MCP 视觉路由 | `index.js:1319-1327` `retireLegacyVisionMode`、`:1094` `visionBoardTiles` 固定 12 | 旧模式不自动转为付费 DSH 调用；待旧配置清空退出 |
| Life 旧反思调度默认值迁移 | `index.js:1286-1292`、`:1352-1355`、`:1352` 豁免逻辑 | 旧默认值仅启动时迁移一次；被触碰键保留用户值 |
| Life 旧好友名录三名单合并/导出 | `friend-directory.mjs`（`mergeLegacyFriendLists`/`directoryToLegacy`）、`index.js:2128` | 兼容旧配置写回；新入口统一 `friendDirectory` |
| Life 旧全局关系索引（仅历史可读） | `index.js:1439`、`:1504`、`:1805` | 不再向模型提供上下文，仅历史熟悉度读取；按 dev.74 保留读兼容 |
| Life 旧版存储迁移移除（只允许大型数据迁移） | `storage-migration-queue.mjs:107`（`if(domain!=='large'||returnHome)throw ...`） | 旧 domain 迁移入口报错；保留大型数据统一迁移 |
| Life 旧版本地 owner/意愿作用域 | `local-owner-contact-scope.mjs`、`life-willingness-scope.mjs`、`index.js:121-122` | 本地模式仍支持，需与账户作用域并行验收 |
| Life `dm:`/旧私信路径 | 过往记录称主动分享曾用 `dm:`，现 OneBot chat id 规范 `private:`/`group:`；本次未在静态检查中发现新的 `dm:` 输出路径（`chat.js` 构造 `private:`），但真实投递未验证 | 保持以实际发送验证为准 |

## 5. 剩余两组 Life 循环依赖：根因与拆分候选（不实施）

### 5.1 SCC A：`cold-state-snapshot.mjs ↔ portable-disaster-queue.mjs ↔ storage-migration-queue.mjs`

实际边（AST 行号）：
- `cold-state-snapshot.mjs → storage-migration-queue.mjs@22`：`assertMigrationStartupSafe`（用于 `:386` 启动恢复检查、`:1133/1150/1155/1190` 恢复流程）。
- `portable-disaster-queue.mjs → storage-migration-queue.mjs@12`：`readMigrationJob`（用于 `:295/:338` 预约/执行前互斥检查）。
- `storage-migration-queue.mjs → portable-disaster-queue.mjs@16`：`offlineReservationLock`（`:107/:110` 迁移队列锁）、`readPortableDisasterJob`（`:108/:111` 互斥检查）。
- `portable-disaster-queue.mjs → cold-state-snapshot.mjs@14`：5 个恢复入口（`restorePortableDisaster`、`restorePortableMemoryRollback`、`rollbackSplitColdRestore`、`validatePortableMemoryRollback`、`businessMemoryRollbackSource`，用于 `:106/:239/:243/:348` 等）。

根因：
1. `storage-migration-queue.mjs` 同时承担“迁移作业文件所有者 + 启动安全断言提供者”，其 `assertMigrationStartupSafe`（`:99`）读迁移作业并检查 Life 清理；但它又依赖 portable 模块的预约锁与便携恢复作业只读查询，以及冷快照的恢复实现，形成事务互斥三向引用。
2. `portable-disaster-queue.mjs` 同时是“便携恢复作业文件所有者 + 恢复编排者”，需要读迁移作业状态与取共享锁；而 `cold-state-snapshot.mjs` 又反向依赖迁移启动断言，并把恢复实现（5 个导出）反向提供给 portable。
3. 本质是**存储维护事务状态（迁移/恢复/清理的作业文件、共享锁、启动断言）没有独立于执行模块的只读状态接口**，三个大模块互相读取对方的文件与锁；不是业务循环，而是存储事务模块边界未拆。

拆分候选（按风险从低到高，均需未来单独任务实施并补 pinned 发行验证）：
- **候选 A（推荐，行为保持）**：抽取纯只读“存储维护状态”模块（例如 `storage-maintenance-state.mjs`），集中：
  - `offlineReservationLock(root)`（当前 `portable-disaster-queue.mjs:17`）与 `readPortableDisasterJob(root)` 的文件路径/只读解析（`:246`，只 `lstat`/`readFileSync`，不含恢复动作）；
  - `readMigrationJob(root)`（当前 `storage-migration-queue.mjs:62`，纯只读）与 `MIGRATION_NAME`/取消文件路径常量；
  - 使 `portable → migration` 与 `migration → portable` 两条互读边改为都指向该状态模块；`storage-migration-queue` 和 `portable-disaster-queue` 不再互相 import。
- **候选 B（解除 `cold-state-snapshot` 反向边）**：把 `assertMigrationStartupSafe` 的启动栅栏逻辑放到新状态/栅栏模块（其仅依赖 `validateLocalDataPath`、`readMigrationJob`、清理状态文件校验），`cold-state-snapshot` 改引该模块（或统一由 `cold-restore-fence` 系列提供），使 `cold → migration` 边消失；`portable → cold` 的 5 个恢复入口保留（恢复实现仍归冷快照），SCC A 即被打破。若不想让 portable 依赖大文件 cold-state-snapshot，可再把 5 个恢复入口做成显式注入端口，由入口 `index.js`/`cold-maintenance.mjs` 装配；该方案改动调用链较大，列为备选。
- **禁止的做法**：不得把 `storage-migration-queue` 的读写职责整体塞进 `cold-state-snapshot`，也不得在 `architecture-boundaries.mjs` 里放宽或删除循环登记来“通过”门禁；拆分必须保持现有离线互斥、作业文件格式、锁顺序（`offlineReservationLock` → job lock）和失败不自动重试语义。

### 5.2 SCC B：`storage-location.mjs ↔ storage-vision-cache-access.mjs`

实际边：
- `storage-location.mjs → storage-vision-cache-access.mjs@11`：`probeVisionCacheAccess`，仅用于 `migrateStorageOffline` 内 `:135` `probeVisionCacheAccess(join(dest,'vision-cache'))`（目标目录写权限/原子替换探测）。
- `storage-vision-cache-access.mjs → storage-location.mjs@10`：`validateLocalDataPath`，用于 `:13` 及 mkdir 后 `:21` 复验。

根因：路径安全校验 `validateLocalDataPath`（`storage-location.mjs:33-48`，只依赖 `node:fs` 的 `lstatSync` 与 `node:path`）与位置/迁移逻辑同模块；视觉缓存探测模块需要同一路径校验，导致位置模块反向依赖探测模块，形成 2 节点环。

拆分候选（推荐，低风险）：
- 将 `validateLocalDataPath`、`storagePathEntry`（`storage-location.mjs:30-48`）及共享异常语义抽取到无反向依赖的纯路径校验模块（例如 `storage-path-policy.mjs`，仅 `node:fs`/`node:path`），`storage-location` 与 `storage-vision-cache-access` 均改引它；`storage-vision-cache-access` 不再 import `storage-location`，`storage-location → vision-cache-access` 保持单向（或进一步把探测调用者改为迁移编排层，但非必需）。须保留 UNC/设备路径拒绝、根目录拒绝、逐级符号链接/非目录检查、`allowMissing` 语义及在 mkdir 后复验调用；`storage-layout.mjs` 等 35 个现有调用者的导出兼容需由 `storage-location` re-export 维持。
- 注意：`storage-location` 另有多处 `storageLayout`/`storage-large-data-v2` 惰性/间接交互，拆环后需重跑 `XIAOMAN_AST_AUDIT=1 verify-patch-apply` 确认 SCC 数为 1 且无新增边/动态候选。

## 6. 风险、未验证事项与后续建议

1. 本审计全部为静态证据：未运行真实 Host、真实 QQ/B 站/模型、未做 staging/外发；不能替代 T03/T06/T07 真实验收。
2. 分类覆盖 132/440，剩余 308 个未分类；已分类模块也仅代表“当前主要职责”，混合职责、状态/配置所有权与生命周期释放尚未全部达标。
3. 写入者清单使用模块级扫描；`config.json`、`character-identity.json`、`account-binding`/`owner-dm-agent` 同名状态、`bili_credential.json` 存在多模块写入候选，唯一写入者未证明；QQ `async-task-runner.js`、Life `cold-state-snapshot`/`portable-disaster-queue`/`storage-*` 等大模块的锁与崩溃恢复路径仍需结合真实文件系统测试验证。
4. 配置层面存在双份 schema/默认值（QQ `index.js` vs `settings-remote.js`）与无校验常量（`private-conversation-limits`）；未擅自改默认值或策略。
5. 循环拆分仅是方案，未改任何存储文件；实施前需单独立项、记录迁移台账、补正反例与 pinned 补丁字节一致性验证，并确保不改变离线安全语义。
6. 运行时释放：`index.js` 工具注册 disposer 未显式保存、`reload-doctor` 依赖 Cordis 内部结构、部分 timer/子进程依赖宿主作用域；需在真实热重载测试中核验无泄漏。

## 7. 可复现验收命令（本机 Windows，Node 24）

```bash
node scripts/check-all.mjs
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned-tgz-dir>
```
预期（本次）：离线测试全部通过；OneBot 36/36、Life 54/54 逐字节一致；AST 图 440/1107/666/0/4/2；禁止边/扩张循环为空；分类 132、未分类 308、缺失分类 0；两组历史 SCC 仍登记。

## 8. 第三批分类与所有权深化（2026-12-30 后续，分支 codex/t01-arch-audit-p2-20261230）

- 基线 `c35dc88fb32d55c561ee4af9accfb380b756acf9`（已含上一轮 T01 审计）。
- 继续分类剩余模块：新增 Life **270** 个（详见 [T01_MODULE_CLASSIFICATION_BATCH3_20261230.md](T01_MODULE_CLASSIFICATION_BATCH3_20261230.md)），累计 **402/440**、未分类 **38**、缺失分类 **0**；层名只用既有 11 个。OneBot `index.js/registry.js/client.js/replay.js` 与 Life `index.js/long-term-memory.mjs/life-memory-gateway.mjs/data-backup.mjs/cold-state-snapshot.mjs`、两组 SCC 成员、`life-willingness.mjs`、`social-send-transaction.mjs`、UI bundle 与开发/离线脚本保留待审并在文档说明原因。
- AST 发行门禁：节点 440 / 边 1107 / 外部 666 / 未解析 0 / 动态 4 / 循环 2；已分类禁止边 **0**、循环扩张 **0**；未新增/放宽任何规则，未实施循环重构。
- 状态唯一写入者与配置唯一来源深化审查见 [T01_OWNERSHIP_DEEP_AUDIT_20261230.md](T01_OWNERSHIP_DEEP_AUDIT_20261230.md)：核查了 `config.json`（4 条运行期写路径 + 离线恢复路径）、`character-identity.json`、`account-binding.json` 与 6 个 transport 状态、`bili_credential.json`（含 Python MCP 直接写路径）、`autonomous-planner.json`（同一锁但双模块读写）；给出 QQ zod schema 136 键 vs `ALL_KEYS` 88 键的 53/5 差异清单、`SETTINGS_GROUPS/ALL_KEYS/PENDING` 不一致、notices 默认一致结论；Life `DEFAULTS` 与 `config-precedence/life-settings-control` 关系、账号社交授权双写覆盖层与默认值重复。
- 对前次清单的更正：`vision-environment-maintenance.mjs`、`storage-migration-queue.mjs` 对 `config.json` 只读；`storage-life-retained.mjs` 不读写 `config.json`（仅写清理 journal）。全部结论为静态证据，未跑真实 Host/实机并发或崩溃实验；未修改运行时、overlay、补丁、锁定设计或配置默认值。

## 9. 第四批收口、机械清单与门禁（分支 codex/t01-arch-t13-config-20261230，基线 c095870）

- 以集成分支 `c09587029e49a6ba87ed43ae483984eca30e0e14` 为基线新建独立分支/worktree；合并前置 p2 第三批成果后，完成最后 38 个模块分类：新增 `assembly`/`ui`/`tooling` 三个具名层并加入 `layerNames`，分类覆盖 440/440、未分类 0、缺失分类 0；**分类数量只是覆盖证据，不是架构验收**。
- 新增 6 份机器可检查清单（`scripts/architecture-manifests/`）：混合职责 18 项、持久化状态 53 域（多写 33、未解决 13）、配置来源 15 域（重复源 12）、运行时资源 45 项（未闭环 5）、动态 4 处 + 遗留路径 14 条、两组 SCC 拆分边界（均 `planned-not-implemented`）。详见 [T01_ARCHITECTURE_MANIFEST_20261230.md](T01_ARCHITECTURE_MANIFEST_20261230.md) 与 [T13_CONFIG_GOVERNANCE_AUDIT_20261230.md](T13_CONFIG_GOVERNANCE_AUDIT_20261230.md)。
- 新增 `scripts/architecture-gates.mjs` 并接入 `verify-patch-apply.mjs` 的 AST 分支；`enforceReleaseGraph` 将任何未分类节点视为回归；`boundaryViolations` 增加 assembly/ui/tooling 入边限制。`test/architecture-boundaries.test.mjs` 扩至 19 项（含清单正反例与未分类拒绝）。
- 本机离线验证：`node scripts/check-all.mjs` 4/4 门禁、58 文件 379/379 通过；`XIAOMAN_AST_AUDIT=1 verify-patch-apply --local-archives ...`：Life 54/OneBot 36 逐字节一致，AST 440/1107/666/0/4/2，禁止边 0、循环扩张 0、未分类 0、清单统计通过，两组 SCC 仍登记未放宽。未运行真实 Host/QQ/B站/模型；未改运行时、overlay、发行补丁、锁定设计、配置默认值；未实施存储拆分。
