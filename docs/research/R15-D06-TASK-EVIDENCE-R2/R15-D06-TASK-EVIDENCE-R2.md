# R15-D06-TASK-EVIDENCE-R2｜任务目标完成判定修复报告

- 任务编号：R15-D06-TASK-EVIDENCE-R2
- 固定开发基线：PR #71 `66c09dd3c32b3259d50d1ae6df170726c1909101`
- 独立退回报告：`ee811ed8b099d09493deb44f792d7a3256003df0`
- PR #56：只读对照，未修改
- 候选分支：`codex/r15-d06-task-evidence-r2-20270101`
- 测试环境：Windows，Node v22.23.4；证据均为合成隔离宿主 / 受控事件脚本，不代表真实 QQ、真实模型或生产运行
- 性质：独立 Draft PR，未合并、未部署、未放行 T06/T07/T11

## 1. 目标与依据

对应第 01 册任务状态与完成判定约束（任务需区分已接受/执行中/等待必要信息/结果待核实/已验证完成/失败/取消；完成证据需对应范围、顺序、不可读项与交付对象，不能用“工具运行成功”替代），以及第 02 册 T06/T07/T11 与验收场景 S02/S12/S06、§4.1。

本次只修复完成判定与证据关联，不引入新 Agent 框架、不增加额外模型调用、不扩展为完整 T11 开发。

## 2. F1–F6 根因与修复

| 编号 | 退回问题 | 根因 | 修复 |
| --- | --- | --- | --- |
| F1 | 任意工具调用成功被误认为用户目标完成 | `evidenceKindOf` 只要 `toolResults > 0` 或存在回执就判 `task-complete`，完全不区分目标、工具类型与真实结果 | 新增目标判定与工具影响分类：修改/写入类目标必须有与该工具调用 `callId` 匹配的可信宿主文件观察回执；`read_file` 等只读工具成功不能证明文件被修改；合法只读目标可由真实配对只读结果完成；无法确认时统一为 `unverified`（结果待核实），模型文本不升级状态 |
| F2 | 旧回合工具证据及旧文本被当成最新结果 | 回合状态、`_lastText`、`hasVisibleText` 跨回合累计，跟进回合继承上一回合的文本与工具证据 | `turn/start` 重置回合级证据与文本；完成判定只看最新回合的配对结果、回执与文本；累计计数与历史回执保留为已发生操作事实；最新目标优先取 DSH `goal/change` 目标、最新 followup 指令、任务目标/提示词 |
| F3 | 旧持久化任务的真实文件回执被隐藏 | `effectNotice` 对 `completed` 且无 `outcome` 的旧记录返回空串 | 旧记录（及 `unverified`）始终展示已有 `effectReceipts`；通知、状态详情、持久化字段一致，旧记录不显示成功标记 |
| F4 | 缺少 `callId` 的事件与可信文件回执处理 | 无 `callId` 的 `tool/result` 无法配对，却把未配对调用直接判为 `failed/unknown` 或隐藏已有回执 | 无 `callId` 的结果不再伪造配对，单独计入 `toolNoCallIdResults` 并在判定依据/详情展示；未配对调用与可信回执分别展示。若未配对调用均有独立可信文件回执覆盖，则保留回执并判 `unverified` 而非失败；否则仍为 `unknown` |
| F5 | 已派发后超时被错误归类为普通失败 | 超时分支仅传 `failed`，未区分是否已派发 | 超时分支按 `_executionDispatched`/回合/工具调用判断是否可能已执行：已派发则 `failed` + `outcome=unknown`，通知“执行结果未知”并附“实际操作结果待核对”；创建会话阶段超时仍为普通失败 |
| F6 | 通知与任务状态对旧记录口径不一致 | `_label` 先判 `completedToolError`，通知先判 `legacyCompletion`，旧记录+工具报错时标签与通知文案冲突 | 统一 `outcomeLabel`/`_label`/`_notificationText`/`_statusDetail`/`/task cancel` 终态回复：旧记录优先“⚠️ 旧记录，无完成依据”，详情与通知同时保留当时的工具报错告警，不再显示成功标记 |

### 额外检查（要求 9）

- 重复 `tool/result`（同 `callId` 重复结果、或回合结束后迟到结果）不再重复计数、不重复配对、不虚增成功依据；`toolPaired` 保持一次。
- 无 `callId` 结果按 `message.id` 去重。
- 重复 `tool/call` 同 `callId` 仅一条结果时，仍未配对调用数保持 ≥1，判 `unknown`。

### DSH 原语复用

- 复用 DSH 会话事件：`turn/start`、`turn/end`、`assistant/message`、`tool/call`、`tool/result`、`goal/change`。
- 复用 DSH 可信文件观察回执：`fs/observed` → `recordFsObservation`（仅 `apply_patch` 且与活动任务会话身份匹配；任务终态后拒绝登记）。
- 复用 DSH ToolCallRecovery 语义：`TOOL_OUTCOME_UNKNOWN`、`interrupted-tool-result-*`/`forked-tool-result-*`、`TOOL_NOT_STARTED`。
- 复用 DSH 目标原语：`goal/change` 的 operation/GoalSnapshot 与 `create_goal`/`update_goal` 参数用于识别最新目标与阶段；模型的 `complete` 声明或口头声称均不单独作为完成证据。

### 判定规则摘要

| 最新回合观测 | 目标类型 | 判定 |
| --- | --- | --- |
| 未配对调用（无缺失 callId 回执覆盖）/ 结果未知恢复 | 任意 | `failed` + `unknown` |
| 工具报错 / 工具未启动 | 任意 | `completed` + `partial`（T06 中性文案保留） |
| 无文本、无配对结果、无回执 | 任意 | `failed` + `unknown` |
| 仅文本，且历史无工具调用 | 任意 | `completed` + `chat-complete`（纯对话） |
| 仅文本，但历史回合有工具操作 | 任意 | `completed` + `unverified`（待核实，保留历史操作事实） |
| 配对工具成功 | 修改/写入目标 | 仅当每个非只读配对调用都有匹配可信回执时 `task-complete`；只读工具或无回执 → `unverified` |
| 配对工具成功 | 只读目标 | 真实配对只读结果可 `task-complete`；伴随未获回执的修改类调用 → `unverified` |
| 配对工具成功 | 未识别具体状态变更目标 | 配对成功结果作为执行观测 → `task-complete`；回执另列 |
| 无 `callId` 结果 + 未配对调用均被可信回执覆盖 | 任意 | `completed` + `unverified`，配对不伪造，回执与未知操作分列 |

## 3. 改动范围

- `overlay/dsh-onebot-qq/lib/async-task-runner.js`：回合级证据、目标/意图分类、工具影响分类、`unverified` 结果、超时 unknown、旧记录回执可见与口径统一、重复结果去重、持久化字段 `toolNoCallIdResults`/`goalPhase`/`goalObjective`/`verificationNote` 及恢复校验。
- `patches/dsh-onebot-qq-final-sync.patch`：重新生成 `lib/async-task-runner.js` 层（相对上游前置层 `ce63126`，新 blob `65919a6`），其余补丁层未改。
- 旧夹具/测试更新（严格区分）：
  - `test/r13-d06-task-evidence.test.mjs`：超时断言由旧 `failed/failed` 缺陷复现更新为 R15 要求的 `failed/unknown`。
  - `test/acceptance-ab-task-lifecycle.test.mjs` B03：运行中超时通知由旧 `❌ 执行失败` 更新为 `⚠️ 执行结果未知` + `实际操作结果待核对`；创建阶段超时保持 `failed/failed` 并显式断言 outcome。
  - `test/t06-d04-d07-execution-defect.test.mjs`：超时通知与 outcome 同步更新。
  - `docs/research/R13-D06-TASK-EVIDENCE/probe-r13-d06-task-evidence.mjs`：仅 S4 超时场景更新为 R15 新行为（标记 `R15-updated-fixture`），其余 27 项保持。
- 新增 R15 证据与探针：
  - `docs/research/R15-D06-TASK-EVIDENCE-R2/probe-r15-original-18-shapes.mjs`：保留原 R12 18 项事件形状、改用新行为断言的探针。
  - `docs/research/R15-D06-TASK-EVIDENCE-R2/probe-r14-independent-32.mjs`：复制的独立 32 项探针（来源 `ee811ed8`，sha256 `7a39192a…`，未修改）。
  - `docs/research/R15-D06-TASK-EVIDENCE-R2/evidence/*.json`：候选、基线 `66c09dd`、PR #56 只读对照的运行证据。

行为保持：取消、权限（仅管理员本人私聊）、重启恢复、通知不盲重发、无自动重试、无步骤级续做、前端纯对话语义、T06 工具报错中性文案均保留。

## 4. 验证结果

### 4.1 独立 32 项（R14-V06 独立探针，本次复制未改断言）

| 对象 | runner sha256 | 结果 |
| --- | --- | --- |
| 候选（本分支） | `4ba002fbe53d28627b1b549ab0799ee9fdb26009de59af9d3b8118dc6dd278ba` | **32/32 PASS** |
| 基线 66c09dd（PR #71） | `890f55fee8a06b15db4cdea958faa7089333967d3435d84602139e3a60d254fc` | 25/32（7 项失败：C16、E04、E05、X05、X06、L02、L03，对应 F1–F6） |
| PR #56 只读对照 | `638be43b84c66ca18966cf16842c48556acf0e60ecd3789cf38f53886f9cae65` | 2/32 |

证据：`evidence/r14-independent-32.candidate.json`、`evidence/r14-independent-32.baseline-66c09dd.json`、`evidence/r14-independent-32.pr56-reference.json`。

### 4.2 原 28 项（R13 探针；仅 S4 超时断言按 R15 更新）

| 对象 | 结果 |
| --- | --- |
| 候选 | **28/28 PASS** |
| 基线 66c09dd | 27/28（仅 S4 失败：旧行为把已派发超时归为 `failed/failed`） |

证据：`evidence/r13-original-28.candidate.json`、`evidence/r13-original-28.baseline-66c09dd.json`。

### 4.3 原 18 项事件形状

严格区分两类断言：

1. **旧夹具缺陷复现断言**（`0587fd37` 的 `repro-r12-v11-prep.mjs`，断言旧缺陷行为，不修改）：
   - PR #56 只读对照：18/18（旧行为完整复现）。
   - 基线 66c09dd：8/18。
   - 候选：8/18；未通过的 10 项（R1–R7、C1、C2、E1）均为旧缺陷复现断言（完成句/成功通知/无证据完成/缺 callId 回执隐藏等），新行为下按设计不再成立，不是回归。
   - 证据：`evidence/original-18-old-fixture-defect-assertions.*.json`。
2. **原 18 项事件形状的新行为断言**（`probe-r15-original-18-shapes.mjs`，事件序列与提示词保持原样）：
   - 候选：**18/18 PASS**。
   - 基线 66c09dd：16/18（R5 缺 callId 结果被伪造配对/误判、S4 已派发超时归为普通失败）。
   - PR #56 只读对照：6/18。
   - 证据：`evidence/original-18-new-behavior.*.json`。

### 4.4 门禁与发行校验

- `node scripts/check-all.mjs`：通过（4/4 离线门禁，72 个测试文件；`node --test` 484 项全部通过，0 失败；含 patch 覆盖、隐私扫描、设计锁定）。
- `node scripts/verify-patch-apply.mjs`：通过（`dsh-dafeiyu-life@2.8.7` 57 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；会话重绑测试通过；架构边界 `[]`）。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs`：通过（exit 0；`ast-regressions` 为 `{"forbidden":[],"expandedCycles":[]}`；架构清单门禁通过）。
- Windows CI：由 GitHub Actions 在本 Draft 分支最终提交执行；实际结论在交付回执中按远端回读填写，不在此文档固化以免改写提交产生证据循环。

### 4.5 回归覆盖

- 真实文件回执：E03（配对+回执+无文本 → `task-complete` 且回执展示）、E04（缺 callId + 回执 → `unverified`、回执可见、不伪造配对）、L02（旧记录回执可见）。
- 改口/口头声称：E05（只读工具成功不能证修改；无回执的 apply_patch 不能证修改）、X05（旧回合工具证据不提升新回合）、X06（旧文本不作最新结果）、E02（仅文本仍纯对话）。
- 部分执行：C08/C09/N3（工具报错/未启动 → `partial`，所有消费者不显示成功）、D07 模拟局部分支。
- 超时：C16（已派发超时 → `failed/unknown` + 实际结果待核对 + 持久化一致）；创建阶段超时保持普通失败。
- 恢复：C12/C13/C18、N6（重启不重放、保留 outcome/回执、不重发通知）。
- 取消：C10/C11、S1/S2（排队/运行中/部分写入，不声称回滚）。
- 权限：C14/C15（管理员本人私聊边界、通知失败不盲重发）。
- 重复结果：X01（重复 callId 两调用一结果 → `unknown`）、X02（同 callId 重复结果不重复配对/计数）。

## 5. 残余风险与边界

- 所有证据为合成隔离宿主下的离线验证，未执行真实 QQ/模型/生产运行；独立验收仍需按 R15 流程由独立验收方判定。
- 目标类型识别在缺少 DSH `goal/change` 目标时回退到任务提示词/最新 followup 指令的确定性关键词分类；无法识别具体状态变更目标时保留“配对工具成功作为观测依据”的保守回退（X02 既有场景要求），并始终单独展示回执。
- 旧持久化记录不回填推断完成依据，保持“旧记录，无完成依据”提示；仅展示其已有真实回执并统一告警口径。
- 仅修正任务完成判定与证据消费者，未扩大到 T11 完整开发、其他模块或线上发布。

## 6. 交付约束核对

- 新建独立 Draft PR，不修改原候选 PR #71，不合并、不部署、不放行 T06/T07/T11。
- 未反复评论、未 @ 用户、未添加 reviewer、未发送邮件。
- 完整提交 SHA、报告链接、Windows CI 实际结论在最终交付回执中按远端回读提供。
