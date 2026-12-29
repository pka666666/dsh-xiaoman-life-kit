# T02 专项验收记录：计量完善、覆盖缺口测试与固定对照工具（2026-12-30）

- 分支：`codex/t02-metering-20261230`（初版）→ 本修复分支 `codex/t02-metering-fix-20261230`（独立工作树，不合并 main / 集成分支，不部署）
- 基线提交：`c35dc88fb32d55c561ee4af9accfb380b756acf9`（最新远端集成）；已 cherry-pick 原 T02 代码/测试/夹具 `f7d00af60e602922e156b38116cf7be6c2733571` 与文档 `af80668404c67f81f59e717563f6fe300ce4f9ae`（台账/进度尾部冲突按保留集成既有内容并追加 T02 记录处理）
- 验收问题修复提交（对照工具/夹具/测试）：`0a812c4be2115b4d500d314ab23de9bcf1034659`
- 本验收文档与台账/进度追加提交：本分支最终 HEAD（最终 SHA 见 `git log -1` 与交付汇报）
- 证据等级：**受控离线模拟 / 单元与固定夹具（非实机）**。全部测试与对照工具只使用合成事件、合成投影、合成模型流、临时目录与桩模块；**未运行真实 Host、真实 QQ/Life 插件、真实供应商、真实账单、真实 Windows ACL 或真实跨进程锁竞争**。本记录中的“通过/修复”仅指离线模拟层面的单元与固定夹具结果，**不是实机或阶段验收通过，不得把模拟写成实机通过**。

## 1. 目标与设计依据

依据《小满-02-整体任务与验收》T02：

- 工作与交付：保留可复现的对照，按聊天、生活、记忆、任务拆分真实用量、费用、耗时与失败；建立可隔离回放的场景集，确定样本、计时起点和比较办法。
- 结束条件：可把一次请求及后续重试、投递、验证归回同一目标；未观测到的费用明确标缺失；计量不保留聊天正文或任务机密。

依据《小满-04-分层架构与模块化改造实施规范》：

- §1.2 计量接口：由已有调用提供计数来源、统计粒度、匿名关联、时序和结果分类；**仅追加有界记录；缺失值保留未知；观测失败不改变回复、权限或业务执行次数**；反例为“把会话累计量逐轮相加，或把表情规则子项再加进已有总量”。
- T02 结构验收：观测模块只收脱敏数据；关闭或故意使观测器失败，业务输出、权限、调度和真实动作次数不变；**三类用量粒度可区分，重复来源不相加**。
- §7 任务完成记录：离线测试、受控宿主、真实 Windows 工具、真实 QQ/B 站/模型与生产运行是不同证据等级，不能互相替代。

依据《PROJECT_WORK_RULES》§4、§5、§7：不虚构账单费用，不调整模型与自主生活策略，关键事实保持唯一来源；本次未改变任何模型路由、自主活动频率或额度策略。

## 2. 修改范围与行为变化

| 范围 | 文件 | 说明 |
|---|---|---|
| 新增离线对照工具 | `scripts/t02-metering-compare.mjs` | 纯 Node 内置模块，无 npm 依赖、不联网、不调用模型；输入两份脱敏计量导出（QQ 前台快照 JSON / Life journal JSONL / 混合 JSONL），按 source+kind+granularity 分组输出场景对照表或 JSON；禁止跨来源直接相加，跨来源合并仅接受显式不重叠证明；去重限定来源+有效代际/作用域；冲突列键值且不采用先到值；区分已观测样本用量与完整目标总消耗；未知 kind/version/结构/文件类型明确报错。 |
| 新增夹具生成器 | `test/helpers/t02-metering-scenarios.mjs` | 用真实 `ForegroundUsageMeter` 与真实 `createModelInvocationJournal`（npm 专属辅助模块用最小桩）在固定时钟下生成夹具；仅在导出/夹具层附加模拟 scope（QQ `generation=1`、Life `accountTag`）用于去重范围测试，不改运行时快照/落盘格式。 |
| 新增固定夹具 | `test/fixtures/t02-metering/qq-foreground-{baseline,candidate}.json`、`life-journal-{baseline,candidate}.jsonl`，以及 `counterexample-*.json/jsonl`、`non-overlap-proof-valid.json` | 固定对照场景输出逐字节可复现；反例夹具覆盖 12+12、12/22 冲突、跨代际/跨作用域同 id、缺失/无效代际、observed vs target、未知 kind/版本。 |
| 新增测试 | `test/t02-foreground-metering-gaps.test.mjs`（9）、`test/t02-host-usage-resilience.test.mjs`（5）、`test/t02-life-journal-metering.test.mjs`（13）、`test/t02-metering-compare.test.mjs`（13） | 共 4 文件 40 个测试（其中 compare 由 8 增至 13，新增 5 个直接对应验收反例的测试）。 |
| 文档 | `docs/T02_METERING_AUDIT_20261230.md`、`docs/ARCHITECTURE_MIGRATION_LEDGER.md`（追加）、`docs/PROJECT_PROGRESS.md`（追加） | 不重写既有记录。 |

**未修改**：`overlay/` 下任何运行时文件、`patches/`、`scripts/architecture-boundaries.mjs`（`classified` 与 `legacyCycles` 保持 T01 现状）、T04/T06 核心文件、锁定设计文档第 01–04 册。因此运行时行为、模型路由、自主生活策略、隐私权限、任务执行均无变化；发行补丁与 overlay 无需同步，发行校验结果应与基线一致（见 §5）。

审查结论：本次未发现必须立即修复且有清晰边界的运行时计量缺陷。审计中发现的若干夸大/口径风险（部分 usage 的 `usageStatus`、`dailySummary.totals` 为已知字段子集之和、journal 不按 `invocationId` 去重、读取路径会创建目录、任务计数目录默认权限等）记录于 §4/§6，留待独立评审，不在本分支做运行时改造。

## 3. 实际实现核查（按代码阅读）

### 3.1 QQ 前台计量

调用链与字段：

- 服务实现 `overlay/dsh-onebot-qq/lib/foreground-usage.js:1-116`，唯一写入者；`bridge.js:62` 导入，`:177-181` 构造并以 Host 投影读取函数注入，`:2065` 在 `onSessionEvent` 中仅对 `bySession` 有映射且 `chat.sessionId === session.id` 的会话调用 `observe`，`:217` 会话移除时 `forget`，`:697` `stop()` 时 `dispose`。
- 读取来源：`agent.ctx / deps.ctx` 的 `sessionProjections.getProjections(session).values.tokenUsage`（Host 累计投影）；`observe` 只处理 `turn/start`、`assistant/message`、`assistant/attempt`、`turn/end`。
- 合法回执：`data.usage` 或 `data.stream` 中 `type === 'usage'` 的 chunk；`knownUsage` 至少一个合法非负安全整数，`positiveUsage` 至少一个大于零。
- 计算：`turn/start` 记录 `baseline` 投影与 `seq/turn/start` 时刻；`turn/end` 读取 `end` 投影；仅在相同 `account/generation/session 对象/agent 对象/connected===true`、`seq` 严格递增、`turn` 不矛盾时计算四个分量的非负差值，`totalTokens` 为四分量之和；`status='observed-delta'`。
- 记录行字段：`sample`（进程内递增序号）、`coverage='qq-foreground-projection-delta'`、`status`、`outcome`（`completed/cancelled/error/unknown`）、`durationMs`（非负安全整数否则 `null`）、`usage`（五项）或 `null`、`cost:null`、`costStatus='price-and-route-unverified'`。快照不含 chat、账号、session、agent、模型、错误文本或正文。
- 状态分类：
  - `usage-not-reported`：结束前未见合法 usage 回执；
  - `projection-unavailable-or-reset`：起点/终点投影缺失、抛错、格式非法，或任一分量回退（重置/缓存回退）、基线不完整；
  - `projection-incomplete`：收到正回执但差值为零（如投影未更新或超出求和范围）；
  - `ambiguous-event`：`turn/end` 缺 `turn`、`seq` 非法、或此前出现轮次不匹配；
  - `scope-changed`：回合进行中账号/连接代际/会话对象/Agent 对象改变或连接断开；
  - `interrupted`：同一聊天新 `turn/start` 覆盖进行中回合、会话移除 `forget`、`stop()` 的 `dispose`；
  - 观察器整体 `try/catch`，投影读取、时钟、事件载荷异常均被吞掉；观察失败不抛给业务，不产生半条记录。
- 持久化：仅内存；`#rows` 最多 512 条（超出 `shift`），仅当前活动会话可继续；`dispose` 清空。重启即失，仅有 `/doctor usage` 的当前连接代际聚合视图，非 24–48 小时账本。
- `/doctor usage`：`commands.js:28` 仅管理员命令；`:604-607` 仅当 `ctx.foregroundUsageReport` 存在时调用；`bridge.js:2007-2026` `sendForegroundUsageReport` 先校验实时管理员、`private:<本人>`、连接与账号和代际未变，读取 `summary({account,generation,chat})`，再以 `sendToChat(..., { expectedAccountId, canCommit })` 在出站提交前复核；缺失字段显示“未知”，费用显示“未知（未核对模型路由和价格；缺失回执未估算）”。跨私聊不聚合（既有测试 + 本次无改动）。

### 3.2 QQ 后台任务计量（另一个粒度，不并入前台逐轮）

- `overlay/dsh-onebot-qq/lib/async-task-runner.js:673-683`：仅在任务曾收到 usage 回执（`_usageReported`，`:811-812`）且 `handle.readTokenUsage()` 四项均为合法非负整数时，于任务空闲时读取一次累计投影，生成 `task.tokenUsage`（四项 + `totalTokens` 之和）；随后持久化进任务状态（`:210`、`:267`），缺失时字段不存在（不写零）；`:397` 回报文案注明“仅含有用量回执的尝试”。
- 这是“每任务一次累计快照”，不是逐轮差值，也不是账单；后台任务会话不在 `bridge.bySession` 的聊天映射内，`onSessionEvent` 在计入前台计量前已分流（`bridge.js:2050-2070`），因此与 QQ 前台逐轮样本不重叠。

### 3.3 Life 后台计量

1. Host 调用边界 `overlay/dsh-dafeiyu-life/lib/host-model-call.mjs`
   - `usageSnapshot`（`:94-104`）只保留 `inputTokens`（未缓存输入）、`cacheReadTokens`、`cacheWriteTokens`、`outputTokens`、`totalTokens`，每项非法/缺失为 `null`，全为 null 时快照为 `null`；丢弃 `reasoningTokens` 与任何供应商私有字段。
   - `:159-171` usage chunk 视为快照而非增量（重复 chunk 后到覆盖先到）；`onUsage` 在 `finally`（`:201-205`）只调用一次，同步抛错、返回 rejected Promise、永不返回均被吞掉；`onTiming` 同样隔离。工具调用、超长输出、`max-tokens`、空结果仍按原逻辑失败，不受计量影响。
2. 调用日志 `overlay/dsh-dafeiyu-life/lib/model-invocation-journal.mjs`
   - 作用域：`dataDir/model-invocations/<account-tag>.jsonl`，`ACCOUNT=/^[a-f0-9]{16}$/`（`:29`，由 Life 账号 scope 派生，不存明文 UID）；`record` 校验 `expectedScope` 与当前 tag 一致，且失败/不一致时返回 `false`，不抛错。
   - 行字段：`at`、`invocationId`、`scene`、`trigger`、`provider`、`model`、`durationMs`、`result`、`errorKind`、`schemaVersion:3`、四个阶段耗时（`schedulerWaitMs/hostPreparationMs/timeToFirstChunkMs/providerStreamMs`）、`tokenUsage`、`usageStatus`、`usageSource`、`coverage:'host-model-call'`、可选 `purpose`（仅 `social-decision/expression-review`）、`admitted`、`reasoningEffort`。`scene/trigger/provider/model` 经 `SAFE=/^[A-Za-z0-9._-]{1,72}$/` 白名单，否则落为 `other/host/unavailable/unavailable`；非法 `invocationId` 改为随机 UUID；时长夹取到 0..1_800_000。
   - 状态分类：`usageStatus` 为 `reported`（`tokenUsage` 至少一个合法计数，其余分量可为 `null`）、`not-reported`（`tokenUsage:'not-reported'`）、`unavailable-before-finish`（失败且结束前无 usage）；`result` 为 `completed/failed`；`errorKind` 由 `modelFailureEvidence`（仅 invalid-request）与消息正则归为 `invalid-request/gateway-or-upstream/rate-limited/authentication/timeout/network/model-error`，不落原始错误文本。
   - 脱敏：不读取/不保存 prompt、回复、平台 UID、原始错误、token 或凭据；`safeUsage` 只拷贝四项 + `totalTokens`，仅当四分量齐全而 `totalTokens` 缺失时重建总数，供应商给出的总数原样保留。
   - 持久化：`withRuntimeLogLock(dataDir)` 内追加；`lstat` 拒绝符号链接/非普通文件/超过 2MB 文件；目录以 `recursive:true, mode:0o700` 创建（已存在时校验非链接目录）；文件以 `O_WRONLY|O_CREAT|O_APPEND|(O_NOFOLLOW||0)`、`mode:0o600` 打开；当前文件达到 512KB 时在下一次写入前 `renameSync` 为 `.old`（覆盖旧 `.old`，每账号最多两代，轮转竞争下优先丢诊断行而不影响调用）；`schemaVersion:3`。
   - 汇总：`recent()` 读取 `.old` 后 `current`，过滤 `coverage==='host-model-call'` 与 `result in [completed,failed]`，最多 100 行；`dailySummary()` 按本地日期聚合 `total/completed/failed`、阶段耗时、`usage.reported/missing/coverage`、每字段 `samples` 与 `totals`、场景/路由分组（每组含 `other` 最多 12 键）、`admitted` 与 `purpose` 分类。
   - 保留期：journal 自身不清理；pinned 包 `runtime-log-retention.mjs` 的 `pruneRuntimeLogs` 对 `model-invocations` 按 `modelInvocationDays:7` 天与 512KB 上限裁剪，对 `model-usage` 保留 24 个月。该维护模块不在 overlay 中，本次未修改、未实测其调度。
3. Life 其他模型相关模块（只在 pinned `dsh-dafeiyu-life@2.8.7` 内，不在 overlay）：
   - `model-task-usage.mjs`：`home/model-usage/YYYY-MM.jsonl` 追加 `{task,day,at}`，仅记录插件发起的模型任务启动次数与最近一次时间（`unit:'task-launch'`），其自身注释与返回说明明确“不等于 Provider 的真实 API 请求或 Token 消耗，连接测试不计入”；读取回看 24 个月、文件上限 2MB；`mkdirSync(dir,{recursive:true})` 未指定目录 mode，`appendFileSync` 创建时 `mode:0o600`。**不是 token 账单**。
   - `model-routing.mjs`：只做路由/思考深度选择与来源诊断（`configuredTaskModelRoute`、`withDefaultModelEffort`、`taskModelEffortSource`），不计量、不改用量。
   - `model-failure-diagnostics.mjs`：稳定失败指纹与说明文案，只分类不落盘；日志归类复用它识别 invalid-request。
   - `model-raw-debug.mjs`：独立的开发期原文诊断日志（`model-raw-debug.jsonl` + `.previous`，各上限 8MB，7 天清理，锁 + `O_NOFOLLOW` + `nlink===1` + `0o600`），仅在插件版本匹配 `-dev` 时由 `index.js:5180` 启用；**含模型原文/提示词/回复，不是脱敏计量，不进入任何计量统计**。
4. `index.js` 接线：`modelInvocationJournal` 创建于 `:5255`；在记忆调用 `:5295/:5299`、互动/决策调用 `:5335/:5338`、表情规则 `:5215/:5218` 的成功/失败分支按当前账号代际写入；读取接口 `/api/bili-duty/model-invocations` 返回 `dailySummary()` 与最多 40 条 `entries`，`/api/bili-duty/model-usage` 返回 `readModelTaskUsage`。均为既有管理接口，本次未改。

### 3.4 粒度与重复来源

| 粒度 | 来源 | 单位 | 落盘 | 覆盖范围 |
|---|---|---|---|---|
| QQ 前台逐轮 | `ForegroundUsageMeter` | 每回合投影差值 | 内存 512 条 | 仅 `bySession` 映射的 QQ 对话会话 |
| QQ 后台任务 | `AsyncTaskRunner.tokenUsage` | 每任务累计快照（任务结束/取消/失败时） | 任务状态 JSON | 仅 `/task` 启动的后台 Agent 会话 |
| Life Host 调用 | `model-invocation-journal` | 每次 `runHostModelText` 调用 | 每账号 16-hex tag JSONL（两代） | 仅 Life 自身发起的 Host 模型调用 |
| 任务启动计数 | `model-task-usage` | 每次模型任务启动 | 月度 JSONL | 仅计数，不含 token / 请求 |

三路 token 来源按调用路径互斥（QQ 聊天 / QQ 后台任务 / Life 调用），不得相加不同粒度；跨来源若未来共享调用，必须以 `coverage` 字段区分并去重。`model-task-usage` 不可与任何 token 合计混算。

## 4. 审计发现与风险（只记录，未改运行时）

1. `dailySummary().usage.totals`：journal 对每个字段只累计该字段已知样本；当某观察样本 usage 缺字段时（例如只报了 `inputTokens`），`usageStatus` 仍为 `reported`、`reported` 计数与 `coverage` 把该行算作已上报，但字段 `samples` 小于 `reported`，`totals[field]` 是已知子集之和而非完整合计。消费方必须同时看 `samples` 与 `reported`；本对照工具采取更严格规则：已观测样本中任一行缺该字段即把该字段合计标为未知（`null`）。
2. `usageStatus:'reported'` 语义是“至少一个计数合法”，不等于“五项齐全”。若把 `coverage` 当作完整账单覆盖率会高估；现有 `samples` 可揭示，但需要报告层避免单独引用 `coverage`。
3. journal 不按 `invocationId` 去重：同键重复写入会计入两条并重复进入其日汇总（本次测试固定该特征）。对照工具按“来源+有效代际/作用域（QQ `generation` / Life `accountTag`）+ `sample`/`invocationId`”限定去重域并统计重复/冲突；缺失/无效代际或作用域记录标未知并排除出确定去重结论；同键数值冲突列出冲突键与值且不采用先到值、不计入确定总数/对比结论。重复写入可能来自重试投递、双写或导出合并，需在采集/导出层保证或依赖对照工具去重。
4. 轮转与并发：代码注释明确跨进程轮转竞争时“丢失诊断行优于改变模型调用”；无跨进程实测。高并发下日记行可能丢失，不能用日记合计当作绝对调用次数。
5. `recent()/dailySummary()` 在目录不存在时会因 `paths()` 创建 `model-invocations`（读取带轻量副作用），不具备跨账号读取风险；未改。
6. `model-task-usage` 目录权限未指定 mode，且文件按月增长上限 2MB、保留 24 个月；属 pinned 上游代码，不在 overlay 修改范围。
7. `model-raw-debug` 含正文与原文，虽默认仅 `-dev` 启用且独立存储、7 天清理，仍应在任何导出/对照流程中显式排除；对照工具只接受 QQ 快照行与 `host-model-call` 行，其他 `coverage` 计为无效。
8. 费用：仓库内没有价格表、生效时间、路由定价或供应商账单导入。任何“费用/节省”数字都会是虚构。当前 `cost` 一律 `null`（QQ）/未定义（Life journal 无费用字段）/对照工具 `null + unknown-not-estimated`；不得用 token 乘单价替代真实账单。

## 5. 验证结果（本机 Windows，Node v22.23.4，2026-12-30）

| 检查 | 命令 | 结果 |
|---|---|---|
| 全部离线门禁 | `node scripts/check-all.mjs` | 4/4 门禁通过（语法、补丁覆盖、隐私扫描、设计锁定）；**61 个测试文件，404 tests / 404 pass / 0 fail**（本分支集成基线 `c35dc88` 为 57 文件 364 测试；纳入 T02 原 35 项并把 compare 扩至 13 项后共新增 40 项，其中 5 项为验收反例）。 |
| AST 发行校验 | `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives D:/WB/Temp/2026-12-30-00-11-52/local-archives` | 退出码 0。`dsh-dafeiyu-life@2.8.7` 54 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；`ast-inventory {"nodes":440,"edges":1107,"unresolved":0,"external":666,"dynamic":4,"cycles":2}`；`ast-regressions {"forbidden":[],"expandedCycles":[]}`；`architecture-classification {"classified":132,"unclassified":308,"missingClassified":0}`；`architecture-boundaries []`；`dependency-inventory {"nodes":440,"edges":1106,"unresolved":0,"external":667,"dynamic":6}`；循环仍仅 2 组既有 Life 存储 SCC。overlay 未修改，故补丁一致性与基线相同。本机在 `.gitignore` 忽略的 `scripts/ast-audit/node_modules` 安装 `acorn@8.15.0`（参照 CI，`--ignore-scripts --no-audit --no-fund --package-lock=false`），未引入运行时依赖；临时生成 `dependency-inventory*.json` 未提交。 |

说明：AST 校验所需的 `acorn` 仅在 `scripts/ast-audit/node_modules`（被 `.gitignore` 忽略）安装，参照 `.github/workflows/ci.yml`；未引入任何运行时依赖，新增测试与对照工具只用 Node 内置模块。运行 AST 校验在仓库根生成的 `dependency-inventory*.json` 为临时产物，未提交。

### 5.1 新增测试清单与受控模拟边界

| 测试文件 | 数量 | 覆盖点 | 受控/桩边界 |
|---|---|---|---|
| `test/t02-foreground-metering-gaps.test.mjs` | 9 | 覆盖缺口（未上报、投影读取抛错/null/非法字段、正回执零增量、缺 `turn`/轮次不匹配/缺 `seq`）；作用域改变（代际/账号/会话/Agent/断开）与新作用域重建；中断（新回合/forget/dispose）；重试重复事件不重复计数；缓存读写计入与缺失/非法/回退保持未知；token 重置与基线重建、无负值；观测失败（投影/时钟/载荷）不外溢；内存有界 512 与重建丢失的特征化 | 真实 `ForegroundUsageMeter`；合成事件与合成投影；时钟为测试闭包；不经过真实 `ChatBridge`/Host。测试名与注释均标注“受控”。 |
| `test/t02-host-usage-resilience.test.mjs` | 5 | `onUsage` 同步抛错/异步拒绝/永不返回/篡改快照不影响输出；`onTiming` 同理；缓存字段缺失保持 `null`、零值保留、非法单项为 `null`、总数不重算；usage 字段 getter 抛错被吞掉；usage 后失败/取消仍保留已上报快照；未上报保持 `null` | 真实 `runHostModelText`；`model-catalog.mjs` 为 data URL 桩（不出现在 overlay）；合成 `llm.stream` 异步生成器；无真实模型/网络。 |
| `test/t02-life-journal-metering.test.mjs` | 13 | 未上报/失败前不可用/部分 usage/缓存缺失与日汇总语义；零值与非法计数；失败分类且不落原始文本；仅 16 位小写 hex tag 可落盘、明文 UID/大小写变形拒绝且不建目录；脱敏 canary 与字段白名单；时长夹取/非法 invocationId/非法时间；进程内重建读取；目录/文件 mode 参数与 `O_NOFOLLOW|O_APPEND`、`nlink===1`；符号链接（当前文件/`.old`/目录链接）拒绝且不改目标；512KB 两代轮转与行数守恒/淘汰；锁内写入与 `LEDGER_BUSY` 失败不外溢；`invocationId` 不内置去重特征化；记录失败不外溢 | 真实 `createModelInvocationJournal`；`runtime-log-retention`（含锁）、`state.dayKey`、`model-failure-diagnostics` 为 data URL 桩；锁行为由测试钩子模拟（非 pinned `durable-file-lock` 的真实锁文件竞争）；`fs.openSync/mkdirSync` 通过 `syncBuiltinESMExports` 做参数级捕获；Windows 下仅验证传入的 0o700/0o600 参数，**NTFS ACL 未验证**；符号链接用例在无法创建链接时会显式诊断跳过。 |
| `test/t02-metering-compare.test.mjs` | 13 | 夹具逐字节可复现（含导出层 scope 标注）；QQ 固定对照按来源精确数值与差异；Life 固定对照（去重、缓存未知、部分 usage 未知、total 不一致样本）；相同输入零差异；去重与冲突；非法输入原因分类与解析边界；聚合输出不含原始行/账号/正文/金额字段；CLI JSON/表格/退出码/异常文件；验收反例 1–5（12+12 跨来源、跨代际/跨作用域、12/22 冲突、未知格式、observed vs target） | 真实对照脚本与固定夹具；CLI 用 `spawnSync` 本机离线运行；不联网、不调模型。 |

既有测试 `qq-foreground-usage.test.mjs`、`model-usage-journal.test.mjs`、`host-usage.test.mjs`、`fg-token-observability-acceptance.test.mjs`、`qq-task-followup-boundaries.test.mjs` 均保持通过，本次未修改它们。

### 5.2 固定对照场景与结果

固定场景由 `test/helpers/t02-metering-scenarios.mjs` 驱动真实计量器在固定时钟下生成，基线/候选共用脚本，候选侧按变体注入受控差异（仅用于验证对照表各列，不代表真实版本行为）：

- QQ 场景 01–13：正常回合（合成 attempt/message/重复同 seq）、未上报、投影读取抛错、投影回退重置、正回执零增量、缺 `turn`、代际改变、`forget` 中断、已观测错误结果、已观测取消、重置后基线重建（两回合）、重试重复事件（含乱序重放）、缓存零值。
  - 基线：14 样本，已观测 6、未知 8（未上报 1、投影不可用/重置 3、不完整 1、时序不明 1、作用域改变 1、中断 1），失败 1、取消 1；**已观测样本用量** `uncachedInputTokens 184 / outputTokens 42 / cacheReadTokens 48 / cacheWriteTokens 17 / totalTokens 291`；完整目标总消耗因未知 8 保持未知；费用 `null`。
  - 候选：15 样本，已观测 7、未知 8（投影不可用/重置 2、作用域改变 0、中断 3、其余同基线），取消 0；已观测样本用量 `229 / 55 / 44 / 19 / 347`；已观测差值 `+45 / +13 / -4 / +2 / +56`，覆盖率 6/14 → 7/15；完整目标总消耗仍未知，费用仍为未知。
- Life 场景 L1–L9：完整 usage（带阶段耗时与 `reasoningEffort`）、未上报、失败且无 usage（timeout）、上报后失败（429）、部分 usage（仅输入与缓存写）、全零、权威 total 与分量和不一致、无 total 由 journal 重建（候选缺缓存写）、候选追加失败无 usage（503）、候选重复投递同一 `invocationId`。
  - 基线：8 行，已观测 6、未知 2，失败 2；已观测样本用量中 `uncachedInputTokens 175`、`cacheWriteTokens 20` 已知，`outputTokens/cacheReadTokens/totalTokens` 因部分 usage 保持未知（`null`）；total 不一致样本 1；完整目标总消耗未知；费用不估算。
  - 候选：10 行去重后 9 样本（重复 1、冲突 0），已观测 7、未知 2，失败 3；已观测样本用量中 `uncachedInputTokens 187`、`cacheReadTokens 40` 已知，`cacheWriteTokens/outputTokens/totalTokens` 保持未知；完整目标总消耗未知；未上报 -1、结束前不可用 +1、失败 +1、输入 +12。
- 对照工具规则（修复后）：按 `source+kind+granularity` 分组，QQ 前台与 Life 日志各自输出、禁止直接相加；跨来源合并仅当左右两侧均提供并通过校验的声明性 `t02-non-overlap-proof`（字段与当前来源/粒度集合一致）时允许，否则输出“不可合计/未证明不重叠”；去重键包含来源+有效代际/作用域（QQ `generation` / Life `accountTag`）+ `sample`/`invocationId`，缺失/无效代际标未知并排除出确定结论；同键数值冲突列出冲突键与值、不采用先到值、不进入确定总数/对比结论；每组分别输出“已观测样本用量（observed，仅含回执样本）”与“完整目标总消耗（target total，未完整覆盖时未知）”；任一侧未知的差值保持 `null`；非 `null` 费用或非已知 `costStatus` 的行按 `non-null-cost` 拒收；`totalTokens` 与四分量之和不一致只报告不重算；不输出原始行、绝对路径或金额字段；输出恒含“受控模拟，非真实 Host/账单”，且无账单证据不宣称节省。

复现命令：

```bash
node scripts/t02-metering-compare.mjs \
  test/fixtures/t02-metering/qq-foreground-baseline.json \
  test/fixtures/t02-metering/qq-foreground-candidate.json --label-left 基线 --label-right 候选
node scripts/t02-metering-compare.mjs \
  test/fixtures/t02-metering/life-journal-baseline.jsonl \
  test/fixtures/t02-metering/life-journal-candidate.jsonl --label-left 基线 --label-right 候选
node scripts/t02-metering-compare.mjs <左> <右> --format json
node scripts/t02-metering-compare.mjs \
  test/fixtures/t02-metering/counterexample-mixed-12-12.jsonl \
  test/fixtures/t02-metering/counterexample-mixed-12-12.jsonl --format json
node scripts/t02-metering-compare.mjs \
  test/fixtures/t02-metering/counterexample-mixed-12-12.jsonl \
  test/fixtures/t02-metering/counterexample-mixed-12-12.jsonl \
  --left-proof test/fixtures/t02-metering/non-overlap-proof-valid.json \
  --right-proof test/fixtures/t02-metering/non-overlap-proof-valid.json --format json
```

### 5.3 验收反例夹具与受控结果（全部为合成数据）

| 夹具 | 覆盖问题 | 受控结果（离线模拟，非实机） |
|---|---|---|
| `counterexample-mixed-12-12.jsonl` | QQ 12 + Life 12 | 分组各自 `observedUsage.totalTokens=12`；`combined.allowed=false`、状态 `不可合计/未证明不重叠`、`combined.metrics=null`；不出现跨来源 24；仅当左右均提供并通过校验的声明性不重叠证明时才允许合并且为 24 |
| `counterexample-cross-scope.jsonl` | 跨代际/跨作用域同 id/sample | QQ 同 sample 不同 generation 2 条均保留（去重 0、unique 2）；Life 同 invocationId 不同 accountTag 2 条均保留；同来源同代际相同记录仍去重 |
| `counterexample-missing-generation.json` | 缺失/无效代际 | `dedupScopeUnknownRecords=2`（missing 1、invalid 1）；unique 0、observed 0、覆盖率未知；排除出确定去重/合计结论 |
| `counterexample-conflict-12-22.json` | 同键数值冲突 12/22 | `duplicateConflicts=1`，`conflicts[0]` 列出键 `qq-foreground\|generation=1\|sample=1` 与值 `[12,22]`；`observedUsage.totals` 与 `targetTotal.value` 均 null，先到 12 不成为结果，diff 亦不输出确定值 |
| `counterexample-observed-vs-target.json` | observed 与 target total | 已观测样本 totalTokens=12（1 条有回执）、未知覆盖 1（非 0）、完整目标总消耗未知/null、节省未知；即使全覆盖也因无账单证据不估算节省 |
| `counterexample-unknown-kind.json`、`counterexample-bad-version.json` | 未知 kind/版本 | `parseDocument` 抛明确错误，CLI 退出码 2 且不输出零记录表；未知扩展名/空文件/错误结构/坏 JSONL 行同样非零退出 |
| `non-overlap-proof-valid.json` | 显式不重叠证明 | 仅结构/来源/粒度集合匹配且声明字段齐全的模拟证明可让合并开关变为允许（声明性证据，非运行时自动证明） |

## 6. 持久化与统计方案评估（不改策略、不虚构费用）

现状差距：

1. **QQ 前台没有持久化**：仅内存有界 512 条且局限于当前连接代际；进程重启、重载或代际变化后历史不可得；`/doctor usage` 只能看当前窗口。无法独立支撑跨天用量观察或 24–48 小时账本，也无耗时/失败的长期分布。
2. **Life journal 是唯一的持久脱敏计量账本**：按账号 16-hex tag 分文件、两代 512KB、锁与 `O_NOFOLLOW`；但保留期受 pinned 维护策略限制（7 天）、字段合计在部分 usage 时只是已知样本和、不内置 `invocationId` 去重，也无费用、无供应商请求 ID 对账。`model-invocations` 文件按 tag 而非日期命名，日汇总需整读两代文件（上限约 1MB），不具备长期趋势查询。
3. **`model-task-usage` 只是任务启动计数**（按任务类型、日、最近启动时间，24 个月），不含 token、耗时或失败，不能当作 token 用量或费用；与 token 计量无法按请求关联。
4. **三路 token 粒度各自独立**（QQ 前台逐轮 / QQ 后台任务 / Life 每次调用），没有统一 `requestId/turnId` 贯穿“请求 + 重试 + 投递 + 验证”；当前的匿名关联仅到账号代际（QQ）或账号 tag（Life）与 `invocationId`（单次调用）。
5. **失败/重试归因不足**：QQ 只区分 outcome 与状态，不保留重试次数（重复事件被丢弃而非计为 retry）；Life journal 每个调用一行，重试表现为多行，无“同一逻辑目标”的父 ID；`usage-not-reported` 与失败原因有类别但无请求级关联。
6. **费用完全未知**：没有任何价格或账单来源；不能从 token 推算。

建议（均不调整模型/自主生活策略，不改现有触发频率；本分支未实现）：

1. **立即可用（流程层，零运行时代码）**：以本对照工具作为 T02/T14 固定比较方法。每次比较把原始脱敏导出（QQ 快照 JSON、Life JSONL）与工具输出一并留档；报告中并列覆盖率、未知项计数与缓存字段已知样本数，未知就不写金额。比较不同时间段时分别导出，不在工具外手工相加不同粒度。
2. **只做“有界追加”的持久化补充（建议后续独立任务评审后实施）**：为 QQ 前台增加按账号 16-hex tag 的每日只追加脱敏行或日桶 JSONL（仅字段：日、账号代际匿名序号、状态、outcome、时长、四项+总量或 unknown；不含 chat/session/正文），复用 journal 同款的 512KB×2 轮转、`O_NOFOLLOW`、锁与 7 天保留，写入失败不影响回复。需要先明确跨进程锁复用（`withRuntimeLogLock` 属 pinned 包，不在 overlay）与账本迁移路径；在此之前不声称具备该能力。
3. **统计口径修正（上游/小范围、需评审）**：让 journal 汇总显式区分“任一计数已上报”与“五项齐全”，或让消费端按 `samples/reported` 判定完整度；按 `invocationId` 去重或标重复计数；避免报告单独引用 `coverage`。对照工具已按严格口径展示，可作为消费端参考。
4. **失败/重试归因**：在 Life 调用入口记录逻辑目标/父调用 ID 并允许同一调用多次记录 attempt（或由 journal 生成关联 ID），QQ 至少保留“本轮被中断/替换”的原因；这属于运行时计量设计变更，超出本次“局部缺陷修复”范围，未实施。
5. **费用对账**：仅当获得真实供应商账单/用量导出且路由与价目表带生效时间后才可引入独立对账数据源与费用字段（遵守 04 册“增加一个模型用量来源”条款：新增来源映射、标记粒度与重叠，不在计量器里改路由或额外请求模型）；在此之前所有对外展示保持“费用未知”。
6. **保留期治理**：pinned `pruneRuntimeLogs` 的 7 天/24 个月策略不在 overlay，不能在本分支改变；若需要更长观察窗口，应在上游或正式补丁中评审后调整，并同步补丁与 overlay。

## 7. 风险与未验证事项

- 未在真实 Host / 真实 QQ / 真实 Life 运行时执行任何计量；QQ 桥接仅在既有测试中以夹具覆盖 `sendForegroundUsageReport` 权限，真实事件顺序（`turn/start`、`attempt`、`message`、`turn/end` 的投影更新时间、seq 语义）仍缺实测样本。
- 真实供应商 usage 字段完整性、`cacheReadTokens/cacheWriteTokens` 是否总是提供、`totalTokens` 与分量和是否一致、`usage-not-reported` 比例均未知；Life journal 的 `usageStatus`/合计语义在真实数据上可能高估覆盖率。
- 未验证真实 Windows NTFS ACL/继承与 `0o600/0o700` 的等效性；仅验证调用参数和普通文件属性。
- 未验证真实跨进程锁竞争（`withDurableFileLock` 为 pinned 模块，本地用桩模拟 `LEDGER_BUSY`）、真实锁文件陈旧回收、轮转竞争丢行规模；未验证 `pruneRuntimeLogs` 的定时调度与清理。
- 符号链接反例在能创建链接的环境执行；无法创建链接的环境会显式诊断跳过，不等于已验证。
- 对照工具的“不重叠证明”仅校验显式 JSON 证明的字段完整性、声明内容与当前来源/粒度集合匹配，是声明性证据，**不是运行时自动证明两个数据源绝无重叠**；实际跨来源合并仍需业务/采集层提供真实不重叠依据。
- QQ 运行时 `ForegroundUsageMeter.snapshot()` 按设计不含账号/代际字段；固定夹具在导出层模拟标注 `generation`，真实导出若缺少或提供无效代际，工具按“去重作用域未知”排除出确定结论，不能据此做确定去重。Life 固定夹具同样在导出层标注模拟 `accountTag`，真实 journal 行本身不含该字段。
- 未验证 `/api/bili-duty/model-invocations` 与 `/api/bili-duty/model-usage` 管理接口的鉴权与真实浏览器/控制台展示；本次只读代码确认接线。
- 未计算任何费用；未改模型路由、额度、生活频率；未改 T04/T06 核心文件；未改 `scripts/architecture-boundaries.mjs` 的分类（含已失效的 legacy cycle 清理，属 T01/架构验收）。
- 未做真实独立验收：本记录中的测试均为实施者自测，T02 仍需独立审查与真实费用/事件样本补证。

## 8. 结论

- 现有 QQ 前台与 Life 后台计量实现符合“仅追加有界、缺失保持未知、观测失败不改变业务、脱敏不含正文/账号明文”的已读代码事实；本次通过 40 个受控离线测试（含 5 个验收反例）与按来源分组的固定对照工具，把覆盖缺口、观测失败隔离、来源/代际限定去重、冲突处理、未知格式报错、observed 与 target total 区分、持久化/脱敏边界固定为可复现证据。
- 计量数据目前仍不具备真实费用口径与 QQ 跨重启持久化；在不改策略、不虚构费用的前提下，本记录给出差距清单与渐进建议，供后续独立任务和架构验收决定。
- 结构、安全、发行、真实环境、体验、成本分别结论：功能/测试（离线受控）通过本记录 §5；结构未变（overlay 零改动，AST 门禁与基线一致）；安全（脱敏/权限参数/链接防护）仅受控离线证据；发行补丁一致性已本机验证，CI 以远端为准；真实环境、体验与成本均未验证、不计通过。**以上全部为受控离线模拟结果，不是实机或阶段验收通过。**

## 9. 验收问题修复记录（2026-12-30 续作，仅离线工具/测试/夹具/文档）

修复提交：`0a812c4be2115b4d500d314ab23de9bcf1034659`（工具、夹具、测试）；本文件与台账/进度追加随文档提交。**未修改任何 QQ/Life 运行时计量代码、overlay、patches 或锁定设计文档；未虚构费用；所有结论仍为受控离线模拟，未在真实 Host/QQ/Life/供应商/账单上执行，不是实机通过。**

| 验收问题 | 修复 | 直接反例测试与结果（离线） |
|---|---|---|
| 1. QQ 与 Life 不同粒度直接相加 | `scripts/t02-metering-compare.mjs` 改为按 `source+kind+granularity` 分组输出 `groups`；跨来源默认 `combined.allowed=false` 且状态固定为“不可合计/未证明不重叠”；仅当左右均显式提供并校验通过声明性 `t02-non-overlap-proof`（kind/version/assertion/sources/granularities/method/evidenceRef 与当前分组匹配）才允许合并 | `T02 验收反例1`：混合 12+12 夹具分组各 12，无 24，`combined.metrics=null`；缺证明/证明缺字段/来源不匹配均拒绝；有效证明下才允许合并（24），并通过 CLI 验证；通过 |
| 2. 去重未限定来源与代际/作用域 | 去重键改为 `source + scope + recordKey`（QQ `generation`、Life `accountTag`）；跨代际/跨作用域同 sample/invocationId 不互相去重；缺失/无效代际标 `dedupScopeUnknown` 并排除出确定去重/合计/目标结论；夹具在导出层模拟标注 scope，不改运行时 | `T02 验收反例2`：跨代际 QQ 2 条、跨作用域 Life 2 条均保留且去重 0；同域重复仍去重；缺失/非法代际夹具 `dedupScopeUnknownRecords=2`、unique 0、合计与目标均 null；通过 |
| 3. 重复记录数值冲突采用先到值 | 同键不同内容进入 `conflicts`（列出键与各值摘要），冲突键不进入确定样本；存在冲突时整组 `deterministic=false`，已观测合计/目标/对比差值保持未知，不采用首条值 | `T02 验收反例3`：冲突夹具列出键 `qq-foreground\|generation=1\|sample=1` 与值 `[12,22]`；`observedUsage.totals.totalTokens=null`、`targetTotal.value=null`、diff 合计 null，先到 12 不成为结果；另有其他有效样本时也不输出确定合计；通过 |
| 4. 不支持的文档格式被静默解析为零记录 | `parseDocument` 拒绝空文档、未知 kind、缺失/不支持 schema/version、未知 JSON 结构、坏 JSONL 行/非对象行；CLI `readSource` 仅接受 `.json/.jsonl/.ndjson`，其余明确报错并退出 2；已知文档才可解析 | `T02 验收反例4` + CLI 测试：未知 kind、错误版本、未知扩展名、空文件、`{"rows":"not-array"}`、坏 JSONL 行、非对象 JSONL 行均抛错或退出码 2，stdout 为空不输出零记录表；通过 |
| 5. 未区分已观测用量与完整目标总消耗 | 每组输出 `observedUsage`（basis=`observed-only-samples-with-receipt`，仅覆盖有回执样本）与 `targetTotal`（仅完整覆盖且无缺口/冲突/非法记录时可得，否则 `status=unknown`、逐字段 null、列 reasons）；`savings.value` 恒 null，无账单证据不估算不宣称节省；diff 分别给出 observed 差与 target 差 | `T02 验收反例5`：1 条 observed=12 + 1 条未上报 → observed totalTokens=12、unknown=1（非 0）、target null/unknown、节省未知；全覆盖时 target 可标 complete-coverage，但 savings 仍 `unknown-no-billing-evidence`、value null；通过 |
| 6. 反例测试与夹具 | 固定夹具更新导出 scope 标注；新增 8 个反例/证明夹具与 5 个直接验收反例测试；原 35 项测试全部保留并按新语义调整预期，未删减覆盖 | 4 个 T02 测试文件 40/40 通过；全仓 `node scripts/check-all.mjs` 4/4 门禁、61 文件 404/404 通过；AST 发行校验退出码 0（Life 54 / QQ 36 一致，AST 440/1107/666/0/4/2，分类 132/308/0，边界与回归为空）；均为本机离线受控结果 |
