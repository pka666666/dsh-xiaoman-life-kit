# R13-D06-TASK-EVIDENCE：AsyncTaskRunner 任务完成判定修复报告

- **任务编号：** R13-D06-TASK-EVIDENCE
- **会话工作名：** R13-D06-TASK-EVIDENCE｜任务完成判定修复（平台未提供会话改名接口；按管理规范以任务编号｜任务名作为工作会话标识，不声称平台会话名已被修改）
- **日期：** 2026-12-31
- **仓库：** `pka666666/dsh-xiaoman-life-kit`
- **候选分支：** `codex/r13-d06-task-evidence-20261231`
- **固定开发基线（PR #56）：** `b32aad24f54a49064f06e785b1f38d6da1495c00`
- **只读对照（PR #37）：** `2b5b2b52367c17ebcb15b478d497f3ae26cb755d`
- **R12 前置核验报告：** `0587fd37d435f2786e8b93ccb1790623012bcec7`
- **候选性质：** 独立 Draft 候选；未修改 PR #56 原分支，未与 T02 候选合流，未放行 T06/T07/T11，未合并、部署或发送真实消息。

## 1. 开工核对与范围

已核对固定基线与以下规范/输入：

- 管理分支最新 `docs/current/management/开发须知.md`（v2，含 §5 验收与状态、§5.1 交付闭环）及 `PROJECT_PROGRESS.md` 的 R13 调度条目。
- 锁定设计第 01 册总体目标与安全边界、第 02 册 §4.1 T06/T07/T11、第 04 册分层与模块化实施规范、设计基线锁定记录（工作树内 `docs/xiaoman/` 副本与基线一致）。
- R12-V11-PREP 独立报告 `0587fd37d435f2786e8b93ccb1790623012bcec7` 的 18 场景（`R1–R7, C1, C2, E1, S1–S6, P1, P2`）、缺陷复现与最小修复建议。
- 本地 DSH 会话层源码（只读核对，不改第三方包）：
  - `TurnEndReason` 的 kind 至少包括 `completed / error / aborted / cancelled / max-tokens / blocked / interrupted / forked` 及插件扩展 kind；
  - `ToolResultMessage.source = { kind: 'tool', callId }`；
  - `ToolCallRecovery` 合成结果：错误码 `TOOL_OUTCOME_UNKNOWN` 与 `TOOL_NOT_STARTED`，`message.id` 前缀 `interrupted-tool-result-` / `forked-tool-result-`，`message.source.callId` / `toolCallId` 与 `isError`；
  - `whenIdle()` 只表示活动结束，不是成功信号。

**范围限制（遵守任务卡）：** 本任务只修复 `AsyncTaskRunner` 基础完成判定缺陷；不开发完整 T11，不引入新 Agent 框架、工作流框架或额外模型调用，不改变管理员权限、既有 guard、任务取消与“不盲目重发”原则，不放行任何 T 状态。

## 2. 缺陷与根因

固定 PR #56 基线 runner（sha256 `638be43b84c66ca18966cf16842c48556acf0e60ecd3789cf38f53886f9cae65`，63947 字节）的判定缺陷：

1. `whenIdle()` resolve 且没有异常时，直接走 `completed` 兜底；空 idle、未启动回合、没有 `turn/end` 都可能宣告完成。
2. `turn/end` 只显式处理 `error / cancelled / aborted / max-tokens / blocked`，其余 kind（`interrupted`、`forked`、扩展未知 kind）落入 else 当作 `completed`。
3. 没有检查 `turn/start` 是否存在；follow-up 开启新回合但没有最终结束时，旧回合的 `turn/end` 仍可能被沿用。
4. `tool/call` 与 `tool/result` 只累计数量，不按 `callId` 配对；有调用无结果仍可 completed。
5. 没有识别 `ToolCallRecovery` 合成结果；`TOOL_OUTCOME_UNKNOWN` / `TOOL_NOT_STARTED` 被当成普通工具结果计数。
6. 没有区分纯对话完成与实际任务完成；模型仅声称“已完成”但无工具/回执证据时与真实任务完成同为成功通知。
7. 有真实 `effectReceipts` 但无可见文本时，写入固定句“任务已完成（模型没有返回可见文本）”，完成通知与状态查询不展示已有有效回执。

## 3. 实现结论

### 3.1 完成分类与状态生命周期分离

保留原有 5 态持久化 `status`（`queued / running / completed / failed / cancelled`）以兼容既有持久化和界面，同时新增独立的 `outcome` 六分类：

| `outcome` | 含义 | 典型 `status` | 通知/状态展示 |
|---|---|---|---|
| `chat-complete` | 纯对话完成：只有文本回复，无工具/回执等实际执行证据 | `completed` | `💬 后台任务 [Tn] 纯对话回复（仅文本，未观察到工具执行/无实际执行证据…）`；状态标签 `已回复（纯对话）` |
| `task-complete` | 实际任务完成：有配对工具结果或正向文件观察回执，且有明确 `turn/start` + `turn/end completed` | `completed` | `✅ 后台任务 [Tn] 已完成…`；状态标签 `已完成`；有回执时展示宿主文件观察回执 |
| `partial` | 部分完成：回合正常结束，但存在工具报错或 `TOOL_NOT_STARTED` | `completed` | 工具报错保留 T06 精确文案 `⚠️ 后台任务 [Tn] 执行结束，实际结果待核对（工具调用报错）`；其他 partial 为 `⚠️ 后台任务 [Tn] 部分完成（实际结果待核对）`；状态标签同名告警，不放行成功 |
| `failed` | 失败：回合 `error / max-tokens / blocked`、超时、派发前失败等 | `failed` | `❌ 后台任务 [Tn] 执行失败…`；状态标签 `失败` |
| `cancelled` | 已取消：排队取消、运行中取消、回合 `cancelled / aborted`、策略/权限取消 | `cancelled` | `🛑 后台任务 [Tn] 已取消。`；状态标签 `已取消` |
| `unknown` | 执行结果未知：无回合/无结束事件、缺 `turn/start`、`interrupted / forked`/扩展未知 kind、工具未配对、`TOOL_OUTCOME_UNKNOWN`、重启中断、`whenIdle` 抛错等 | `failed`（重启/中断保持失败生命周期，但结果未知） | `⚠️ 后台任务 [Tn] 执行结果未知（耗时…）：原因…`；状态标签 `⚠️ 执行结果未知` |

`/task status` 详单新增 `完成判定：…` 行，展示 outcome、回合结束原因 `turnEndReason`、是否有可见文本、`evidenceKind`、已配对/未配对工具结果数、ToolCallRecovery 语义计数；旧版持久化 `completed` 记录没有 outcome 证据字段时标记 `legacyCompletion=true`，通知与状态标签显示 `⚠️ 旧记录，无完成依据`，不迁移推断为已验证完成。

### 3.2 证据来源与判定矩阵（fail-closed）

只复用 DSH 现有 `turn/start`、`turn/end`、`assistant/message`、`tool/call`、`tool/result`、ToolCallRecovery 与 `effectReceipts`，不新增模型调用：

- **回合开始：** 收到 `turn/start` 才增加 `turnsStarted`；`turn/end completed` 但 `turnsStarted === 0` 判 `failed/unknown`。每次 `turn/start` 重置本回合结束状态，follow-up 新回合必须有自己的 `turn/end`。
- **回合结束：** 未观察到 `turn/end`（idle 直接返回、sessionId 为空导致事件失联等）判 `failed/unknown`，`turnEndReason='missing'`。
- **结束原因：** `completed` 才进入完成判定；`error / max-tokens / blocked` → `failed/failed`；`cancelled / aborted` → `cancelled/cancelled`；`interrupted`、`forked`、其他未知或无效 kind → `failed/unknown`，明确写“执行结果未知，不能判定为成功”。
- **工具配对：** `assistant/message` 中 `tool-call` 块（id）与 `tool/call` 登记 pending；`tool/result` 按 `source.callId`（回退 `toolCallId`）配对；未配对或 callId 错配 → `failed/unknown`，不因模型文本声称完成而放行。
- **ToolCallRecovery：** `data.error.code === 'TOOL_OUTCOME_UNKNOWN'` 或合成 `message.id` 前缀 `interrupted-tool-result-` / `forked-tool-result-` → 标记 `toolOutcomeUnknown=true`，不计入成功配对，最终 `failed/unknown`；`TOOL_NOT_STARTED` → `toolNotStarted` 计数，最终 `partial` 告警。合成错误结果仍保留 `toolErrors` 统计。
- **完成判定优先级（`_completionDecision`）：**
  1. `toolUnpaired > 0` → `failed / unknown`；
  2. `toolOutcomeUnknown === true` → `failed / unknown`；
  3. `toolErrors > 0 || toolNotStarted > 0` → `completed / partial`；
  4. `evidenceKind === 'none'`（无可见文本、无配对工具结果、无正向回执）→ `failed / unknown`；
  5. `evidenceKind === 'text-only'` → `completed / chat-complete`；
  6. `evidenceKind === 'tool-observed'`（工具结果或正向回执）→ `completed / task-complete`。
- **最终收口兜底：** `_finalize(status='completed')` 也必须重新走 `_completionDecision`，任何外部直接传入的 completed 都不能绕过证据判定（迟到/重复终态不能改写已终态任务）。
- **无可见文本不误杀真实成果：** `task-complete` 且已有回执时 `result` 不写固定空文本句；通知与状态查询展示 `（无可见文本输出；宿主文件观察回执见下）` 与完整 `effectReceipts` 正向观察回执。
- **纯对话 vs 实际任务：** 没有工具调用/回执的文本回复统一归 `chat-complete`，通知明确“未观察到工具执行/无实际执行证据”，不显示 `✅`/“已完成”；操作类 prompt 仅模型自称完成但没有工具证据时同样只算 `chat-complete`，不冒充 `task-complete`。不引入语义意图分类或额外模型调用。

### 3.3 持久化、通知与查询一致性

`_plain` 持久化并在 `_restore` 恢复的新字段：`outcome`、`turnEndReason`、`hasVisibleText`、`evidenceKind`、`toolPaired`、`toolUnpaired`、`toolNotStarted`、`toolOutcomeUnknown`、`legacyCompletion`。完成通知、`/task list` 标签、`/task status` 详单都读取同一 task 对象字段：

- 正常 `task-complete` 仍保持 T06 契约的正常完成文案（`✅ 后台任务 … 已完成`、`[T1] 已完成 · 耗时`、`T1 · 已完成 · `），不出现 `/待核对|工具调用报错|不代表实际验收结果/`。
- 工具报错 partial 保留 T06 精确告警前缀与 `⚠️` 列表/状态标签，不显示 `✅` 或成功“已完成”标签。
- unknown / failed / cancelled 的通知与状态标签不含成功标记，原因与 `turnEndReason` 写入持久化记录。
- 旧版 `completed` 记录只在展示层保守标 `⚠️ 旧记录，无完成依据`，不改变磁盘 status 为验证通过，也不伪造回执。

### 3.4 保留边界与相邻行为

- **管理员权限与 guard：** 未改 `isAdminPrivate` / `adminUsers` 判断、群聊/非管理员拒绝、任务 owner 绑定与账号策略；排队任务恢复时权限复核保持原逻辑并补充 `outcome='cancelled'`。
- **取消：** 排队取消仍 `cancelled + effectStatus=not-started`；运行中取消仍 `cancelled + effectStatus=unknown`（已有调用可能部分生效），通知提示实际操作结果待核对；回合 `cancelled/aborted` 仍为取消。
- **不盲目重发：** 通知发送失败仍 `notified=true`、`deliveryState=outcome-unknown`，`notifyPending` 不重发；该失败不改写已完成任务的 outcome/证据。
- **重启：** 旧 `running` 任务恢复为 `failed/unknown`（`effectStatus=unknown`），不重新派发、不自动重放；队列任务按原规则恢复；`whenIdle` 抛错在已派发后归 `failed/unknown`。
- **既有 guard/通知策略：** `canNotify`、authority-loss、账号变化抑制/取消逻辑未改变；故障/停止路径只补 outcome 标记。
- **T07 预备脚本：** `scripts/t07-joint-replay.mjs` 只对齐模拟 host 事件语义（补 `turn/start`、修正模拟 control runner 绑定），未改 T07 任何放行状态、expected 文件或开关；T07 仍未放行。
- **既有 T06/T11 测试契约：** T06 正常完成与工具报错文案、T11 prep 测试均通过。

## 4. 改动文件

| 文件 | 改动 |
|---|---|
| `overlay/dsh-onebot-qq/lib/async-task-runner.js` | 核心完成判定、六分类 outcome、证据/配对/ToolCallRecovery/回执展示、持久化与通知/状态一致性（最终 sha256 `890f55fee8a06b15db4cdea958faa7089333967d3435d84602139e3a60d254fc`，81006 字节） |
| `patches/dsh-onebot-qq-final-sync.patch` | 更新 `lib/async-task-runner.js` 段为 pre-final-sync → 新 runner 的 diff；其他文件段不变；逐字节发行一致性通过 |
| `test/r13-d06-task-evidence.test.mjs` | 新增 7 组定向回归（空 idle/无结束、纯对话分层、结束原因 fail-closed、工具配对/回执/partial/E1、ToolCallRecovery、重启/旧记录/取消、通知失败/超时/whenIdle） |
| `docs/research/R13-D06-TASK-EVIDENCE/probe-r13-d06-task-evidence.mjs` | 独立探针：真实导入候选 runner、合成受控 host，覆盖 18 复验 + 10 新增场景 |
| `docs/research/R13-D06-TASK-EVIDENCE/evidence-pr13.json` | 候选 28 场景原始证据（含 runner sha256、逐场景 observations/checks） |
| `docs/research/R13-D06-TASK-EVIDENCE/evidence-baseline-pr56.json` | 同一探针对固定 PR #56 基线的只读对照证据 |
| `docs/research/R13-D06-TASK-EVIDENCE/R13-D06-TASK-EVIDENCE.md` | 本报告 |
| `scripts/t07-joint-replay.mjs`、`scripts/verify-session-rebind.mjs` | 仅补全模拟 DSH 事件语义（`turn/start` / `turn/end completed`、control runner 绑定），不放宽产品判定 |
| `test/acceptance-ab-task-lifecycle.test.mjs`、`test/acceptance-ab-runtime-context.test.mjs`、`test/fg-task-notification-acceptance.test.mjs`、`test/qq-arch-upgrade.test.mjs`、`test/qq-task-late-handle.test.mjs`、`test/t06-d04-d07-execution-defect.test.mjs` | 既有夹具按真实 DSH 事件语义补 `source.callId`、`turn/start`、`turn/end completed` 及已持久化验证记录字段；`qq-arch-upgrade` 现有 Windows 符号链接测试补 `EBADF` 到既有 skip 条件（基线在此机器同样因 EBADF 无法创建符号链接） |

未修改 PR #56 原分支、PR #37 或 T02 候选；未新增依赖或模型调用。

## 5. 验证结果

环境：Windows NT 10.0.26100.0；Node.js v22.23.4；git 2.56.1.windows.2；全部门禁为本地隔离/离线合成验证（探针使用脚本化 host 事件 + fake launchAgent handle + 临时真实文件回执，不代表真实 Host/QQ/模型验收）。

| 验证 | 命令 | 结果 |
|---|---|---|
| 一键门禁 | `node scripts/check-all.mjs` | **PASS**：语法检查（207 个文件）、patch 覆盖、隐私扫描、设计基线锁定均通过；72 个测试文件共 484 tests，483 pass、1 skipped、0 fail（skip 为当前 Windows 环境无法创建符号链接的既有环境用例 EBADF，与基线一致） |
| 新增定向测试 | `node --test test/r13-d06-task-evidence.test.mjs` | **PASS**：7/7 |
| 发行一致性 | `node scripts/verify-patch-apply.mjs` | **PASS**：`dsh-dafeiyu-life@2.8.7` 57 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；agreement-runtime / memory-runtime / session-rebind 通过 |
| AST 解析器自检 | `node scripts/ast-audit/verify.mjs` | **PASS**：Acorn extraction fixtures 与 graph integration fixtures 通过 |
| AST 发行图审计 | `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs` | **PASS**：nodes 443、edges 1112、unresolved 0、external 670、dynamic 4、cycles 2；`ast-regressions` 为 `{"forbidden":[],"expandedCycles":[]}`；逐字节发行一致性通过 |
| 独立探针（候选） | `node docs/research/R13-D06-TASK-EVIDENCE/probe-r13-d06-task-evidence.mjs --candidate codex/r13-d06-task-evidence-20261231 --out docs/research/R13-D06-TASK-EVIDENCE/evidence-pr13.json` | **PASS**：28/28（R12 18 项复验 18/18 + 新增 10 项 10/10）；runner sha256 `890f55fee8a06b15db4cdea958faa7089333967d3435d84602139e3a60d254fc` |
| 基线对照探针（只读 PR #56） | 同一探针 `--runner <wt-56>/overlay/dsh-onebot-qq/lib/async-task-runner.js --candidate b32aad24...` | **RED**：1/28 仅新增权限边界 N9 通过；R12 18 场景按新完成契约全部失败（runner sha256 `638be43b...`，与 R12 证据一致）；证明修复有实际行为差异 |
| Windows CI | GitHub Actions `check-all (windows-latest)`（Draft PR） | 推送后对同一候选提交执行；最终结果与运行链接见交付回执 / Draft PR checks（本文不预称通过） |

### 5.1 R12 18 项场景复验（探针 `--kind fixed-R12`）

| 场景 | 复验结论（候选） |
|---|---|
| R1 空 idle 无事件 | failed/unknown，turnEndReason=missing，无结果；通知/状态查询/磁盘一致，重复 finalize 不可改写 |
| R2 操作 prompt 仅文本声称完成 | completed/chat-complete，evidenceKind=text-only，通知 💬 纯对话并注明无实际执行证据，无 ✅ |
| R3 空 completed 回合 | failed/unknown，evidenceKind=none，无固定“已完成”句，通知 ⚠️ 未知 |
| R4 interrupted / forked / 扩展未知 kind | 三者均 failed/unknown，原 kind 保留，通知 ⚠️ 未知，无成功标记 |
| R5 工具报错 | completed/partial，保留 T06 精确告警文案，持久化 outcome=partial，无成功标记 |
| R6 tool/call 无配对结果 | failed/unknown，toolUnpaired=1，通知提示未获得配对结果 |
| R7 sessionId 为空事件失联 | failed/unknown，turnEndReason=missing，turnsStarted=0，不因 idle 判完成 |
| C1 纯对话文本 | completed/chat-complete，💬 纯对话回复，状态标签已回复（纯对话） |
| C2 操作 prompt 无证据字段 | 持久化新增 outcome/证据字段；实际为 chat-complete，不是 task-complete |
| E1 真实文件回执无可见文本 | completed/task-complete，回执 accepted 且磁盘 sha 匹配；通知 ✅ 且展示“无可见文本输出；宿主文件观察回执见下”和路径，不再输出旧空文本固定句；状态详单展示完成判定与实际任务完成/回执 |
| S1 排队取消 | cancelled/cancelled，effectStatus=not-started，不创建 Agent |
| S2 运行中取消部分写入 | cancelled/cancelled，effectStatus=unknown，磁盘部分写入保留，通知提示实际操作结果待核对 |
| S3 回合 error | failed/failed，effectStatus=unknown，❌ 失败通知 |
| S4 超时 | failed/failed，超时错误，effectStatus=unknown，❌ 失败通知 |
| S5 通知发送抛错 | outcome 保持 chat-complete，deliveryState=outcome-unknown，notified=true，notifyPending 不重发，持久化一致 |
| S6 whenIdle 抛错 | failed/unknown，effectStatus=unknown，⚠️ 未知通知，不伪造成功或普通失败归因 |
| P1 重启恢复 | 旧 running 不重放→failed/unknown，queued 正常恢复完成，通知各一次且第二次 notifyPending 幂等，无续做 checkpoint 字段 |
| P2 相同请求重复 | 仍创建两个独立任务并各执行一次，两者 chat-complete，未引入请求幂等去重 |

### 5.2 新增场景（探针 `--kind added`）

| 场景 | 覆盖点与结论 |
|---|---|
| N1 正常文本回复 | 多段文本正常展示，completed/chat-complete，💬 通知，无成功标记 |
| N2 真实工具回执成功 | 配对 tool/result 成功 + 文本 → task-complete，✅ 完成通知与文本展示，状态详单 task-complete |
| N3 部分执行 | 一成一败两个配对结果 + 真实文件回执 → completed/partial，T06 告警 + 回执展示，持久化 partial |
| N4 未知结果（ToolCallRecovery） | `TOOL_OUTCOME_UNKNOWN` 合成结果 → failed/unknown，toolOutcomeUnknown=true，不判成功 |
| N5 未启动工具恢复 | `TOOL_NOT_STARTED` 合成结果 → completed/partial，toolNotStarted=1，告警不成功 |
| N6 重启已验证完成记录 | 重启后 task-complete/证据/回执/状态查询一致，不重新派发，无伪造空文本句 |
| N7 实际任务完成但通知失败 | outcome 保持 task-complete，deliveryState=outcome-unknown，多次 notifyPending 不重发，持久化一致 |
| N8 follow-up 第二回合无 turn/end | 不继承上一回合 closer，failed/unknown、turnEndReason=missing，turnsStarted=2 |
| N9 管理员/私聊权限边界 | 群聊/非管理员拒绝、不派发不回执；管理员私聊识别正确（相邻回归） |
| N10 tool/result callId 错配 | 不配对，toolUnpaired=1，failed/unknown，不显示成功（相邻回归） |

## 6. 未验证项与残余风险

- 本报告与探针只证明隔离合成事件下的 runner 完成判定与离线门禁通过；**未执行**真实 DSH Host、真实 QQ、真实模型、真实网络渠道或真实 Windows 工具副作用验收，不构成 T06/T07/T11 放行。
- 未实现完整 T11（任务断点续做、工作流编排、Skill 执行器等均未开发）；未引入新框架或额外模型调用。
- 完成分类基于已观察 DSH 事件与回执，不做任务提示词的语义目标识别：操作类 prompt 若模型没有任何工具调用/回执，只能归为 `chat-complete` 并明确无实际执行证据，不会冒充 `task-complete`。
- 旧版持久化 `completed` 记录仍保留原 status 可读，但展示为“旧记录，无完成依据”，不迁移为已验证；是否需要对历史记录做后续治理不在本任务范围。
- 工具错误但回合正常完成的 `partial` 仍保持 `status=completed` 生命周期（T06 既有契约），通过 `outcome=partial` 与中性告警/状态标签区分，不视为实际任务完成。
- `toolPaired` 统计所有已配对 `tool/result`（含 isError=true 的失败结果），成功/失败由 `toolErrors` 与 outcome 区分。
- Windows 环境既有符号链接测试因当前主机返回 EBADF 跳过（基线同样失败，已仅将 EBADF 加入既有 skip 条件），未改变产品代码或门禁覆盖。
- 平台未提供当前 AI 会话改名接口；以任务编号｜任务名作为工作会话标识，并在首条/本报告/交付说明中如实说明，未声称平台改名成功。
- Windows CI 需推送 Draft 分支后由 GitHub Actions 对最终提交执行；最终结论与报告链接、完整 SHA 一并在交付回执中回读确认。未重复评论、未主动 @ 用户、未添加 reviewer、未发送邮件。

## 7. 交付状态

- 候选与报告/探针/证据均已提交至独立分支 `codex/r13-d06-task-evidence-20261231`（草稿 PR），未修改 PR #56 原分支、未与 T02 合流、未放行 T06/T07/T11。
- 最终交付回执（报告链接、完整提交 SHA、Windows CI 实际结论）见会话最终回复与 Draft PR 的仓库回读结果。
