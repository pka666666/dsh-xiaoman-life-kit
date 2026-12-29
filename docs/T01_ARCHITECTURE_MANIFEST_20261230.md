# T01 最终架构清单与门禁交付（2026-12-30）

> 本文件是 T01（静态架构审计与基线）在分支 `codex/t01-arch-t13-config-20261230` 上的收口记录，并包含 T13 独立配置治理调查的输入。
> **结论边界**：本交付全部为静态代码、AST 与离线夹具证据；未运行真实 Host、真实 QQ、B站或模型，未实施 Life 存储循环拆分，未修改运行时、overlay、发行补丁、锁定设计或配置默认值。**440/440 分类只是覆盖证据，不是架构验收。**

## 0. 分支与基线

- 分支：`codex/t01-arch-t13-config-20261230`（独立 git worktree：`D:/WB/Temp/.../wt-t01`）。
- 集成分支基线：`origin/codex/t04-t05-t06-integration-20261229` = `c09587029e49a6ba87ed43ce483984eca30e0e14`（PR #25，Draft）。
- 本分支前置：无提交 cherry-pick 自 `codex/t01-arch-audit-p2-20261230@7ee7ddd`（第三批 270 个分类、状态/配置深化报告与测试），再叠加本会话第四批 38 个分类、机械清单、门禁、测试与文档。
- 未修改 `main` 或集成分支，未合并、未部署、未发布。

## 1. 模块分类（覆盖补全）

- 第四批 38 个模块全部赋予具名层；模块分类 `classified` 440 项，与 AST 图 440 节点一致；未分类 0、缺失分类 0。
- 新增 3 个具名层并进入 `layerNames`：`assembly`（宿主装配）、`ui`（浏览器 bundle）、`tooling`（离线脚本/工具/自检）。
- 新增边界规则：
  - 仅 `tooling` / `assembly` 可以依赖 `tooling`；
  - 仅 `ui` / `assembly` / `tooling` 可以依赖 `ui`；
  - 仅 `assembly` / `tooling` 可以依赖 `assembly`。
- 混合大模块按当前主要职责归层，并在 `scripts/architecture-manifests/mixed-responsibilities.json` 登记拆分候选，**不豁免其内部业务逻辑**。
- 440/440 仅说明每个节点都有明确层记录，不代表分层正确性、状态所有权、权限隔离或生命周期已验收。

## 2. 混合职责模块与拆分候选（18 项）

机器清单：`scripts/architecture-manifests/mixed-responsibilities.json`（每项含 `primaryLayer`、`responsibilities`、`splitCandidates`、`status: open`）。

| 模块 | 当前层 | 主要混合职责 / 拆分方向 |
|---|---|---|
| `dsh-dafeiyu-life/index.js` | assembly | 宿主装配/生命周期、Config 与 DEFAULTS 镜像、HTTP 管理路由、工具处理体、定时器、内嵌业务分支 → 入口只保留构造/注册/dispose；处理体移 behavior-application，配置单一来源，生命周期统一注册表 |
| `dsh-onebot-qq/lib/index.js` | assembly | 插件装配、Config、连接/桥接/消息处理编排 → 入口只装配，业务编排移 channel 模块 |
| `dsh-onebot-qq/lib/registry.js` | channel | 会话注册表与文件恢复/退休、切换逻辑 → 恢复/退休策略移 infra |
| `dsh-dafeiyu-life/lib/long-term-memory.mjs` | behavior-application | 长期记忆读写与业务消费 → 存储访问下沉 memory-kernel |
| `dsh-dafeiyu-life/lib/life-memory-gateway.mjs` | behavior-application | 记忆门面与情景权威存储直写、策略判断 → 写路径归 memory-kernel / episodic authority |
| `dsh-dafeiyu-life/lib/life-willingness.mjs` | behavior-application | 意愿判定与 planner ledger 共用锁写 → 读写拆分，ledger 写入唯一 owner |
| `dsh-dafeiyu-life/lib/data-backup.mjs` | infra | 备份打包、文件遍历、校验与清单 → 拆出只读快照与校验策略 |
| `dsh-dafeiyu-life/lib/cold-state-snapshot.mjs` | infra | 冷快照读写、离线恢复、配置/凭据重写、启动检查 → 恢复编排与状态文件事务拆分（SCC A 成员） |
| `dsh-dafeiyu-life/lib/portable-disaster-queue.mjs` | infra | 便携恢复作业文件、锁、恢复编排 → 只读作业访问器抽至共享模块；保留恢复编排（SCC A 成员） |
| `dsh-dafeiyu-life/lib/storage-migration-queue.mjs` | infra | 迁移作业文件、取消文件、启动断言、队列执行 → 作业读取与启动栅栏抽离（SCC A 成员） |
| `dsh-dafeiyu-life/lib/storage-location.mjs` | infra | 路径安全校验、存储布局、迁移编排 → 纯路径校验抽离（SCC B 成员） |
| `dsh-dafeiyu-life/lib/social-send-transaction.mjs` | channel | 发送事务状态与渠道发送适配 → 事务状态归 infra |
| `dsh-dafeiyu-life/lib/outbound-test-journal.mjs` | infra | 测试发送记录文件与回放逻辑 → 回放/诊断拆出 |
| `dsh-dafeiyu-life/lib/state.mjs` | runtime-config | 配置读写原子文件、覆盖层、投影 → 文件 IO 原语与配置策略分离 |
| `dsh-dafeiyu-life/lib/friend-relationships.mjs` | behavior-application | 关系推导与持久化索引读写 → 索引写入归 memory-kernel |
| `dsh-dafeiyu-life/lib/comment-meme-rules.mjs` | runtime-config | 规则默认值/解析与评论梗判定 → 策略判定移 behavior-kernel |
| `dsh-dafeiyu-life/lib/autonomous-planner.mjs` | behavior-application | 计划调度与 planner ledger 文件读写/校验/迁移 → ledger 存储下沉 infra，唯一写入者 |
| `dsh-dafeiyu-life/lib/life-memory-coordinator.mjs` | behavior-application | 跨记忆协调与存储写入 → 写路径收敛到各 memory-kernel owner |

## 3. 持久化状态写入者 / 读取者清单（53 个状态域）

机器清单：`scripts/architecture-manifests/state-ownership.json`。每个条目记录 `domain`、`paths`、`writerModules`、`readerModules`、`mechanism`、`status`、`evidence`；写者/读取者为模块级静态扫描 + 关键调用链人工核对，不等同于运行期写权限证明。

状态枚举与数量：

| status | 数量 | 含义 |
|---|---:|---|
| `single-owner` | 20 | 单一模块写者（清单内 20 项，仍需运行期验证） |
| `partitioned-owners` | 15 | 同一逻辑域按文件/实体分区，每分区单 owner |
| `locked-multi-module` | 1 | 多模块写同一状态但共享锁（`life.autonomous-planner`） |
| `multi-writer-unproven` | 2 | 多模块写且未证明互斥/协调安全（`life.config`、`life.bili-credential`） |
| `offline-override` | 9 | 离线恢复/运维工具绕过运行期 owner 直接写或替换 |
| `coordinated-cutover` | 1 | 候选构建后受控切换（`life.episodic-memory`） |
| `derived-rebuildable` | 2 | 可派生重建 |
| `append-only-log` | 2 | 仅追加日志 |
| `user-artifact` | 1 | 用户产物 |

多写入者（`writerModules.length > 1`）：33 项（含上述所有非 single-owner 多写项与部分 partitioned/derived/append/user 项），由 `multiWriterStateIds` 自动生成并校验。

### 3.1 尚未解决的状态所有权（13 项，`unresolvedMultiWriterIds`）

1. `life.config`（`multi-writer-unproven`）：`index.js`（启动/首装/面板 `persistCfg`，`state.writeLocalConfig` 临时文件+wx+rename，无跨进程锁）、`legacy-video-report-retirement.mjs`（退休字段写回）、`cold-state-snapshot.mjs`（停机离线恢复直接重写）三类写者。
2. `life.bili-credential`（`multi-writer-unproven`）：`account-binding.mjs` 受控写、`cold-state-snapshot.mjs` 离线恢复、Python `vendor/bilibili-mcp/mcp_server.py` 的 `bili_login_check` 直接 `os.replace`（绕过确认状态机，工具面可达性未实机验证）；`login.mjs saveCredential` 为无调用者死代码。
3. `life.autonomous-planner`（`locked-multi-module`）：`autonomous-planner.mjs` 与 `life-willingness.mjs` 均经同一 `withPlannerLedgerLock` 写 `autonomous-planner.json`；锁内串行但 schema/行校验/迁移逻辑重复。
4. `life.episodic-memory`（`coordinated-cutover`）：`life-memory-gateway.mjs` 经 `episodic-authority.mjs` 写权威 episodic 存储；`episodic-cutover.mjs` / `episodic-sqlite-migration.mjs` 在候选构建/切换时写。
5. `life.character-identity`、`life.account-binding`、`life.first-start`、`life.account-social-overlays`、`life.storage-pointer`、`life.storage-layout`、`life.portable-disaster`、`life.cold-snapshot`、`life.backup-restore`（`offline-override`）：离线冷/便携恢复与备份恢复直接写/替换运行期 owner 所管文件，需受控停机门与恢复后一致化。

### 3.2 已识别的其他多写/分区事实

- `life.owner-dm-transport` 含 6 个文件（`owner-dm-agent.json`、`owner-dm-actions.json`、`dm-autoreply-state.json`、`owner-comment-agent.json`、`comment-interact-state.json`、`owner-todo-followups.json`），各自单 owner，`partitioned-owners`；`account-binding.mjs` 仅在 `generation=1` 迁移旧根目录文件。
- 单 owner 例子：`life.identity-memory`（`identity-memory-store.mjs`）、`life.agreements`（`life-agreement-kernel.mjs`）、`life.owner-todos`（`life-plan-store.mjs`）、`onebot.async-tasks`（`async-task-runner.js`）。
- 审计范围限制：清单覆盖关键状态域与 156 个写调用模块的静态扫描/人工复核，但未对每个 JSONL/缓存/临时文件逐一证明唯一 writer；`multi-writer-unproven` 与 `offline-override` 项不得按“已解决”对待。

## 4. 配置来源、默认值、schema 与消费位置（15 个来源域）

机器清单：`scripts/architecture-manifests/config-sources.json`；T13 专题见 [T13_CONFIG_GOVERNANCE_AUDIT_20261230.md](T13_CONFIG_GOVERNANCE_AUDIT_20261230.md)。

| 域 id | 状态 | 重复源 | 核心来源/消费 |
|---|---|---:|---|
| `qq-settings` | two-parallel-sources | 是 | `dsh-onebot-qq/lib/index.js` zod `Config`（约 136 个顶层键）vs `settings-remote.js` 的 `SCHEMA_DEFAULTS/ALL_KEYS/SETTINGS_GROUPS/NUMBER_RANGE`（88/89 键）；`client.js` 浏览器 bundle 还有第三份 `DEFAULTS/configSchema/patchSchema` |
| `qq-notices` | two-parallel-sources | 是 | `notices.js` 5 个提示键默认 `true` 与 `index.js` Config 重复；无 schema 校验 |
| `qq-async-task-agent-preset` | inconsistent-metadata | 是 | `SETTINGS_GROUPS.session` 含 `asyncTaskAgentPreset`，但不在 `ALL_KEYS`：配置页隐藏且按未知键拒绝 |
| `qq-napcat-api` | two-parallel-sources | 是 | 运行时导入 `DEFAULT_NAPCAT_API_ALLOW`，`settings-remote.js` 另有字面量默认表，需手工同步 |
| `qq-task-limits` | single-source | 否 | 仅 `index.js` Config：`asyncTasks*`（enabled=true、maxConcurrent=2、maxQueued=8、timeoutMs=1,800,000、maxPromptChars=8000、maxResultChars=3500）；未进入 `ALL_KEYS`，配置页不可编辑 |
| `life-host-schema-vs-defaults` | schema-and-defaults-duplicate | 是 | `dsh-dafeiyu-life/index.js` 同时定义 schemastery `Config` 与 `DEFAULTS`（兼默认值/白名单/类型表），另有 `legacyExperienceDefaults` / `legacySocialRecommendationDefaults` 旧安装默认集 |
| `life-decision-quota` | two-parallel-sources | 是 | `life-quota-policy.mjs` `LIFE_DECISION_QUOTA={min:0,max:500,default:24}` 与 `life-settings-control.mjs` `PACE`（quiet/natural/lively 的 dailyLimit 160/200/250，`DEFAULT_LIFE_PACE=natural`）并行；`Config.autonomousPlannerDailyLimit`、`DEFAULTS` 引用 natural=200，而 `legacyExperienceDefaults` 与 `normalizeLifeDecisionQuota` fallback 用 24 — **同字段两套默认值（24 vs 200）** |
| `life-social-attention-quota` | single-source | 否 | `SOCIAL_ATTENTION_QUOTA={min:0,max:288,default:288,runtimeFallback:24}` 单常量；有意保留 default 与 runtimeFallback 差异 |
| `memory-limits` | shared-constants-no-schema | 是 | `private-conversation-limits.mjs` 导出 `PRIVATE_CONVERSATION_MAX_SEGMENTS=120`、`MAX_TURNS=14`、`MAX_CHARS=6500`、`MAX_MESSAGE_CHARS=4000` 无 schema 校验；`index.js` 的 `mainSessionMemory*`（half-life 30d、threshold 0.35、maxItems 8、maxChars 1200、factsMax 2 等）、`ownerDmAgentContextTurns=6`、`ownerDmAgentContextChars=1500`、`dmContextMessages=40` 在 `Config` 与 `DEFAULTS` 重复声明，`clampPatch` 另有钳制/默认重复 |
| `life-model-routing` | schema-and-defaults-duplicate | 是 | `model-routing.mjs`（`effectiveModelSelection`、`withDefaultModelEffort`、`configuredTaskModelRoute`、`taskModelEffortSource`）；任务路由字段在 Config 与 DEFAULTS 各声明一份默认 `''`；`behaviorDecision` 继承 `interaction`；`main/video/videoSummary` 共用 `video` 路由；`vision-model-route.mjs`、`host-model-image-settings.mjs` 另成模块 |
| `life-task-limits` | schema-and-defaults-duplicate | 是 | `ownerTodoFollowupDailyLimit=12`、`ownerTodoFollowupCooldownMinutes=60`、`dailyDynamicDailyLimit=1`、`commentReplyPerDay=1000` 等在 Config/DEFAULTS 重复，`clampPatch` 重复范围/默认；无统一 task-limit registry |
| `life-pace-policy` | two-parallel-sources | 是 | `PACE` / `LEGACY_PACE` / `quick-setup-options` / `recommended-experience-settings` / `quota-preset` 各自维护数值集合 |
| `life-contact-policy` | two-parallel-sources | 是 | `owner-contact-policy.mjs` 的 `OWNER_CONTACT_PRESETS`（natural: 9–22、cooldown 240m、dailyLimit 2、silence 45m）与 `index.js` Config/DEFAULTS `ownerContact*` 重复；custom fallback 又重复同组值 |
| `life-social-grants` | two-parallel-sources | 是 | `account-social-grants.mjs` 自有 16 键 `KEYS` 与 `DEFAULTS`（多数 false），与 `index.js` 全局 DEFAULTS（多数 true）不同；持久化同时在 `config.json` 与 `accounts/<uid>/social-grants.json`，运行期覆盖层生效，含 `legacyOriginalAccount` 一次性迁移 — 重复配置中风险最高 |
| `life-retired-compat` | legacy-compat | 否 | `peakValley` 等退役字段、`legacyVideoTimerAllowed=()=>false`、`retireVideoReportConfig` 写 `config.json`、`dmMode/dmUid` 拒绝、`friend-directory.mjs` 旧三名单合并/导出 |

## 5. 运行时资源注册与释放（45 项，5 项未闭环）

机器清单：`scripts/architecture-manifests/runtime-resources.json`（kind：lease / shutdown-participant / effect / timer / interval / child-process / socket / http-route / tool-registration / sqlite / watcher / subscription / cache / global-hook；status：paired-static / scope-dependent / disposer-not-retained / host-internal-coupled / timer-unref-only）。

已配对资源（40 项 `paired-static`）包括：Life shared-instance lease、`instanceShutdown` 注册的各类 participant（admitted-work、automatic-session-scope、life-resource-scheduler、shared-mcp、plugin-upgrade、interaction scheduler/batcher、native-notification-receive、embedding-runtime、emotion-wake-timers、reflection-periodic、private-conversation-periodic、memory-outbox-snapshot、video-action-bridge、main-session-bridge、emotion-recall-periodic、daily-dynamic-periodic、meme-learning-periodic、development-social-workbench 等）、`ctx.effect` 管理的 SSE / SQLite 关系与证据索引 / 公共与社交唤醒定时器、`dutyChild` 子进程、管理 HTTP 路由 disposer、日志/备份定时器、QQ owner 共享通道、`globalThis.__xiaomanLifeInvokeModelForMemes` hook；QQ 侧 `OneBotConnection`、Life transport 订阅、`ChatBridge.stop()`、agreement tool 注册（T04 scope dispose）、`AsyncTaskRunner` stop/dispose、`WorkspaceRegistry` attach/detach、`InjectChannel`、Trace/Record/Deferred writers、`foregroundUsage` dispose、registry stop。

未闭环（`unresolvedResourceIds`，5 项）：

1. `life.tools-registration`（`disposer-not-retained`）：`life/index.js` 的 `ctx.tools.register(defineTool(...))` 返回值未显式保存，依赖 Cordis 插件作用域回收。
2. `life.scope-effects-timers`（`scope-dependent`）：大量 timer 只 `unref` 或随 Promise 完成，没有集中跟踪/显式清理，依赖宿主作用域或进程退出。
3. `qq.followup-tool-disposer`（`disposer-not-retained`）：`qq/tools.js` 的 `registerTaskFollowupTool` 返回 disposer 未显式保存。
4. `qq.reload-doctor-internals`（`host-internal-coupled`）：`reload-doctor.js` 使用 Cordis 内部结构（`registry.values()`、`fiber._disposables`、`Symbol.for('cordis.effect')`）清理旧 fiber，try/catch + 日志兜底，宿主升级可能静默失效。
5. `qq.client-host-primitives`（`host-internal-coupled`）：`qq/client.js` 动态 require 宿主前端 UI primitives（七组件契约 + 本地 fallback）。

## 6. 动态依赖、历史兼容路径与旧入口

机器清单：`scripts/architecture-manifests/legacy-and-dynamic.json`。

动态加载 4 处，与 AST `dynamic` 完全一致，作为白名单校验（新增/变更即失败，允许删除）：

1. `dsh-dafeiyu-life/lib/hostdeps.mjs` `import(url)` — 宿主依赖 ESM 模块 URL 探测；缺失显式报错。
2. `dsh-dafeiyu-life/selfcheck.mjs` `import(TemplateLiteral)` — 离线预检加载构建入口；仅 tooling。
3. `dsh-onebot-qq/lib/client.js` `require(HOST_PRIMITIVES_ID)` — 宿主前端 static seed `@deepseek-ai/dsh-client-ui-primitives`，7 组件契约 fallback。
4. `dsh-onebot-qq/lib/gif-sheet.js` `require(name)` — 可选依赖 `gifuct-js`，缺失静默降级。

遗留/兼容路径 14 项：`active-compat` 10 项（OneBot 旧配置别名 `maxImageBytes/imageMaxSize/maxInboundFileBytes` → `resolveDeprecatedConfig`；OneBot session 恢复/退休文件 `chat-sessions.json`、`retired-sessions.json`、`switchable-sessions.json`、`session.jsonl`；`task-workspace.js` 旧容忍 attach；`reload-doctor.js` 宿主内部耦合；Life `legacy-vision-mode`、`legacy-reflection-defaults`、`legacy-friend-lists`、`legacy-global-relationship-index`（只读历史熟悉度，禁止恢复为 outreach 授权）、`local-owner-willingness-scope`、`unified-dm-cutover-marker`、`pending-legacy-config-fields`）；`retired-error` 2 项（`life.video-report-timer` — `legacyVideoTimerAllowed=()=>false`、`retireVideoReportConfig`、`assertLegacyVideoPatchCompatible`；`life.retired-domain-migration-entry` — `queueDomainMigration` 仅允许 `large` 且 `returnHome=false`）；`watch-only` 1 项（`life.dm-prefix-check` — 静态未发现新的 `dm:` 通道发出，真实 QQ 未验）。每项均登记了证据与退出条件（详见清单）。

## 7. 自动化架构门禁

- `scripts/architecture-gates.mjs`：
  - `loadArchitectureManifests()` 读取 6 份 JSON 清单；
  - `validateArchitectureManifests({classified,nodes,edges,dynamic,cycles,legacyCycles,manifests})` 做结构、引用、枚举与图事实一致性校验（分类完整性/层名、混合职责字段、状态写者数与 multi/unresolved 集合、配置必需域与重复标记、资源配对、动态白名单与 legacy 状态、循环拆边界新模块/边/成员与当前 AST 循环成员集一致）；
  - `assertArchitectureManifests()` 失败时抛出 `architecture manifest regression`。
- 已接入 `scripts/verify-patch-apply.mjs` 的 `XIAOMAN_AST_AUDIT=1` 分支：在 AST 依赖图、`enforceReleaseGraph(ast)` 之后调用 `assertArchitectureManifests({classified,nodes:ast.nodes,edges:ast.edges,dynamic:ast.dynamic,cycles:ast.cycles,legacyCycles})`，并打印 `[architecture-manifests]` 统计。
- `scripts/architecture-boundaries.mjs`：`enforceReleaseGraph` 现把 `unclassified` 纳入失败集合；`boundaryViolations` 增加 `assembly/ui/tooling` 规则；`layerNames` 导出 14 层。
- `test/architecture-boundaries.test.mjs` 19 项：包含旧边界/循环/覆盖测试、第四批分类与层名测试、assembly/ui/tooling 正反例、未分类节点拒绝、清单正向统计校验（18/53/33/15/12/45/5/14/4/2）、清单负向漂移（状态写者/路径/锁说明、配置消费/重复/必需域、资源配对、混合候选、legacy 退出条件、循环移除边/新模块/成员、动态站点、`assertArchitectureManifests` 抛错）。
- 本机测试：`node scripts/check-all.mjs` 4/4 门禁、58 个测试文件、379/379 通过。
- 远端 Windows CI：[run 52575540462](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52575540462)（提交 `fb0426360bbf2e7f9ffd79bb8f38bfa7c99991fe`，`check-all (windows-latest)`）SUCCESS；Draft PR：[pka666666/dsh-xiaoman-life-kit#29](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/29)（目标集成分支 `codex/t04-t05-t06-integration-20261229`，未合并）。
- 本机发行 AST：`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned-archives>`：Life 54/54、OneBot 36/36 逐字节一致；AST 节点 440、边 1107、外部 666、未解析 0、动态 4、循环 2；`[ast-regressions] {"forbidden":[],"expandedCycles":[]}`；`[architecture-classification] {"classified":440,"unclassified":0,"missingClassified":0}`；`[architecture-boundaries] []`；`[architecture-manifests]` 统计与上一致；`[ast-differences]` 未作为失败条件（与既有基线一致）。环境为 Windows + Node v22.23.4（CI 使用 Node 24），无真实宿主/QQ/B站/模型参与；CI 结果以推送后的远端运行为准。

## 8. 两组剩余 Life 存储循环的具体拆分边界（仅方案，未实施）

机器清单：`scripts/architecture-manifests/storage-cycle-boundaries.json`（两组均为 `planned-not-implemented`；当前 AST 仍存在两组 SCC，`legacyCycles` 未放宽/删除）。以下为精确边界；不得把本方案视为已实施。

### 8.1 组 A `life-storage-maintenance-cycle`

成员：`cold-state-snapshot.mjs`、`portable-disaster-queue.mjs`、`storage-migration-queue.mjs`。

当前边（均已在 AST 与清单中核对）：
- `cold-state-snapshot → storage-migration-queue`：`assertMigrationStartupSafe`（import 行 22；调用 386/1133/1150/1155/1190 等）
- `portable-disaster-queue → storage-migration-queue`：`readMigrationJob`（import 行 12）
- `storage-migration-queue → portable-disaster-queue`：`offlineReservationLock`、`readPortableDisasterJob`（import 行 16）
- `portable-disaster-queue → cold-state-snapshot`：`restorePortableDisaster`、`restorePortableMemoryRollback`、`rollbackSplitColdRestore`、`validatePortableMemoryRollback`、`businessMemoryRollbackSource`（import 行 14）

提议新模块（均 `infra`、只读）：
1. `dsh-dafeiyu-life/lib/storage-maintenance-jobs.mjs`：导出 `offlineReservationLock`、`readMigrationJob`、`readMigrationCancellation`、`readPortableDisasterJob`、`MIGRATION_JOB_NAME`、`MIGRATION_CANCEL_NAME`；仅依赖 `storage-location.mjs`（组 B 拆后可为 `storage-path-policy.mjs`）路径校验。
2. `dsh-dafeiyu-life/lib/storage-startup-fence.mjs`：导出 `assertMigrationStartupSafe`、`assertNoLifeCleanup`；依赖 `storage-maintenance-jobs.mjs` 与 `storage-location.mjs` 的 `storagePathEntry`。

边变更：
- 移除：`cold → storage-migration-queue`、`portable → storage-migration-queue`、`storage-migration-queue → portable`；
- 新增：`cold → storage-startup-fence`（`assertMigrationStartupSafe`）；`portable → storage-maintenance-jobs`（`readMigrationJob`、`offlineReservationLock`、`readPortableDisasterJob`）；`storage-migration-queue → storage-maintenance-jobs`（`readMigrationJob`、`readMigrationCancellation`、`offlineReservationLock`、`readPortableDisasterJob`）与 `storage-migration-queue → storage-startup-fence`（`assertMigrationStartupSafe`、`assertNoLifeCleanup`）；
- 保留：`portable → cold-state-snapshot` 单向恢复编排边（拆后不再成环）。

兼容性：`storage-migration-queue.mjs` re-export `readMigrationJob`、`readMigrationCancellation`、`assertMigrationStartupSafe` 供现有调用者（`episodic-startup`、`storage-external-life-retired`、`storage-life-cleanup-queue`、`storage-migration-maintenance`、`vision-environment-maintenance`、`cold-state-snapshot`、维护模块等）；`portable-disaster-queue.mjs` re-export `offlineReservationLock`、`readPortableDisasterJob` 供 `cold-maintenance`、`episodic-startup`、`storage-migration-maintenance` 等；job/取消文件名、JSON schema、错误文案、锁文件名不变。

不变量：锁顺序 `offlineReservationLock` → job lock；存在 waiting/running 迁移或 Life 清理作业时启动 fail-closed；过期 waiting/running 迁移不自动重试；取消保持独立原子文件；离线恢复仍需 stopped 确认与 cold-restore fence；不新增写入或模型调用。

验收：AST SCC 数由 2 降为 1 且该成员集不再出现在 cycle 列表；re-export 与现有测试保留并通过；pinned 补丁重建逐字节一致 + Windows CI；独立审查确认离线安全语义未变。

### 8.2 组 B `life-storage-location-cycle`

成员：`storage-location.mjs`、`storage-vision-cache-access.mjs`。

当前边：
- `storage-location → storage-vision-cache-access`：`probeVisionCacheAccess`（import 行 11；仅用于 `migrateStorageOffline` 内探测目标 `vision-cache`）
- `storage-vision-cache-access → storage-location`：`validateLocalDataPath`（import 行 10；行 13 及 mkdir 后行 21 复验）

提议新模块：`dsh-dafeiyu-life/lib/storage-path-policy.mjs`（`infra`，纯路径校验，仅 `node:fs` / `node:path`）；原样抽出 `storagePathEntry`、`validateLocalDataPath`，两边均改为引用它；保留 `storage-location → storage-vision-cache-access` 单向探测边，移除 `storage-vision-cache-access → storage-location`。

兼容性：`storage-location.mjs` 继续 re-export 同名同引用 `storagePathEntry`、`validateLocalDataPath`（35 个现有调用者）；拒绝语义/错误文案不变（相对路径、控制字符、win32 UNC/设备路径、磁盘根、符号链接/非目录段；`allowMissing` 语义；mkdir 后复验；探针仅操作自生成文件并清理）。

验收：AST cycle 移除且无新增 dynamic/unresolved；re-export 与调用测试通过；Windows `probe cache` 脚本通过；pinned 补丁逐字节一致 + 独立审查。

## 9. 未解决问题与后续建议

1. **T01 未验收**：本交付只是静态盘点、清单与门禁；440/440 分类不是架构验收。仍需独立审查、真实 Host/Windows 热重载与资源释放实测，以及后续对混合大模块的逐段拆分。
2. **状态所有权**：`life.config`、`life.bili-credential`（含 Python MCP 旁路）、`life.autonomous-planner` 及 9 个离线覆盖状态尚未收敛到唯一/受控写入口；T13 实施时应优先确认写者清单与锁协议，本分支未修改核心存储/权限。
3. **配置重复**：12 个重复配置源中，QQ 双份 schema、Life `DEFAULTS` 与 schemastery `Config`、`life-decision-quota` 的 24 vs 200 默认值、`life-social-grants` 双持久化与覆盖层风险最高。本分支未修改任何运行时/overlay/配置默认值；跨分支候选 `codex/t01-config-unify-candidate-20261230`（含 `a9c1890`）未被合入，需在 T13 中基于最新集成分支重做并重跑 pinned 补丁一致性。见 [T13_CONFIG_GOVERNANCE_AUDIT_20261230.md](T13_CONFIG_GOVERNANCE_AUDIT_20261230.md)。
4. **运行时资源**：5 项未闭环（工具 disposer 未保存 ×2、作用域定时器、reload-doctor Cordis 内部结构、QQ client 宿主 UI primitives）；需真实热重载/泄漏测试验证。
5. **循环拆分**：两组 SCC 仅有具体边界方案，尚未实施；实施需独立任务、逐字节 pinned 校验与 Windows CI，且不得放宽门禁或改变离线互斥/失败语义。
6. **动态/遗留**：4 处动态加载、14 条遗留路径均有退出条件；其中 `life.dm-prefix-check` 仅静态观察、真实 QQ 未验。
7. **测试与 CI**：本地离线 379/379 通过；推送后需在远端 Windows CI（Node 24）复核 `check-all` 与 `XIAOMAN_AST_AUDIT=1` 发行校验，并补 CI 链接。
