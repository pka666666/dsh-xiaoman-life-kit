# R14-V06-TASK-EVIDENCE：PR #71 任务完成判定独立验收报告

- **任务编号：** R14-V06-TASK-EVIDENCE
- **会话工作名：** R14-V06-TASK-EVIDENCE｜任务完成判定独立验收（平台未提供会话改名接口；按管理规范以任务编号｜任务名作为工作会话标识，不声称平台会话名已被修改）
- **日期：** 2027-01-01
- **仓库：** `pka666666/dsh-xiaoman-life-kit`
- **固定验收候选：** PR #71，`66c09dd3c32b3259d50d1ae6df170726c1909101`（分支 `codex/r13-d06-task-evidence-` + 日期后缀 `2026-12-31`（年月日间无连字符），Draft；目标分支 `codex/r4-h07-r3-isolated-` + 同日期格式）
- **开发基线：** PR #56，`b32aad24f54a49064f06e785b1f38d6da1495c00`
- **前置核验报告：** R12-V11-PREP，`0587fd37d435f2786e8b93ccb1790623012bcec7`
- **管理 / 设计基线：** `main` `4a5143fd6176dbcc0b86119107a9f566186d3b60`
- **结论：** **独立验收不通过（退回补修）。** PR #71 已修复 R12 指出的大部分基础虚报路径（28/28、全量门禁、发行/AST/CI 均通过），但仍在“工具成功≠任务目标完成”、跨回合证据复用、旧记录真实回执展示、超时未知归类等明确验收条目上失败；不得据此放行 T06/T07，不合并、不部署。

## 1. 验收范围与依据

已对照以下锁定原文与任务卡：

- `docs/current/management/开发须知.md` §5（验收与状态）、§5.1（交付闭环）、§6（保留失败、隐私）。
- `docs/current/management/PROJECT_PROGRESS.md` 状态分支 R14 任务行：`#71 66c09dd…、#56 b32aad2…、前置报告 0587fd3…；独立复现28及相邻，确认所有status/outcome消费者、partial不误判成功、工具成功不等于任务目标达成、无文本回执、迟到/重启/取消/权限、测试skip不掩盖；Windows/发行/AST/CI，无代码修改。`
- 第 01 册总体架构设计：line 123（模型自述/聊天气泡不得覆盖执行事实）、line 139（任务结束要有证据）、line 147（“发给我”要有投递依据）、line 175（旧结果不能当成最新交付）、line 177（重启结果未知保留待确认、暂停可能重复动作）、line 262（任务至少区分已接受/执行中/等待必要信息/结果待核实/已验证完成/失败/取消）、**line 264（完成依据包括范围/排序/无法读取单列/原件未修改/交给正确的人；不能用“工具运行成功”替代这些条件）**。
- 第 02 册整体任务与验收：T06（line 94）、T07（line 95）、T11（line 106）、S02（line 146）、S06（line 150）、§4.1（line 171：任何一次虚报成功均退回相应能力）。
- R13-D06 开发者报告与探针：`docs/research/R13-D06-TASK-EVIDENCE/R13-D06-TASK-EVIDENCE.md`、`probe-r13-d06-task-evidence.mjs`；R12 原始报告与原始反例脚本 `docs/research/R12-V11-PREP/repro-r12-v11-prep.mjs`。

**约束遵守：** 仅读取和测试候选；未修改产品代码/测试/设计文档；未开发完整 T11；未合并或部署；未评论 PR、未 @ 用户、未添加 reviewer、未发送邮件。

## 2. 环境、证据层级与方法

- **环境：** Windows 11 家庭中文版 10.0.26100（Windows NT 10.0.26100.0）；Node.js `v22.23.2`；git `2.56.1.windows.2`；GitHub Actions `windows-latest`（PR #71 CI）。
- **证据层级：** 本报告属于 **L0/L1 孤立合成验证**：脚本化 Host 事件（`turn/start`、`turn/end`、`tool/call`、`tool/result`、`assistant/message`）+ fake launchAgent handle + 临时目录真实文件回执，直接加载候选的真实 `overlay/dsh-onebot-qq/lib/async-task-runner.js`。**不代表**真实 DSH Host、真实 QQ 收发、真实模型或生产验收（L2–L4 未执行）。
- **被测对象：** 两个独立 checkout 固定到候选 `66c09dd…` 与基线 `b32aad2…`，`git diff --quiet <sha> HEAD` 均为 exit 0；候选 runner sha256 `890f55fee8a06b15db4cdea958faa7089333967d3435d84602139e3a60d254fc`，基线 runner sha256 `638be43b84c66ca18966cf16842c48556acf0e60ecd3789cf38f53886f9cae65`。
- **独立探针：** 本报告新增 32 场景探针 `probe-r14-v06-task-evidence.mjs`（事件驱动真实 runner，非直接调用内部 helper 冒充入口；覆盖无事件/缺开始/异常结束/工具配对/恢复/取消/重启/通知/权限/回执/跨回合/重复/迟到/旧持久化/超时）、开发者 28 项探针复跑、原始 R12 18 项反例脚本复跑、`check-all`、发行 `verify-patch-apply`、AST 校验与发行审计、T07 联合回放、CI 核对。

复现命令（`<checkout-pr71>` / `<checkout-pr56>` 为对应固定 SHA 的干净 checkout；`<tmp>` 为独立临时输出目录）：

```bash
node docs/research/R13-D06-TASK-EVIDENCE/probe-r13-d06-task-evidence.mjs \
  --candidate 66c09dd3c32b3259d50d1ae6df170726c1909101 \
  --runner <checkout-pr71>/overlay/dsh-onebot-qq/lib/async-task-runner.js \
  --out <tmp>/evidence-pr71-rerun.json

node docs/research/R12-V11-PREP/repro-r12-v11-prep.mjs \
  --runner <checkout-pr71>/overlay/dsh-onebot-qq/lib/async-task-runner.js \
  --candidate 66c09dd3c32b3259d50d1ae6df170726c1909101 \
  --out <tmp>/r12-orig-on-pr71.json

node docs/research/R14-V06-TASK-EVIDENCE/probe-r14-v06-task-evidence.mjs \
  --runner <checkout-pr71>/overlay/dsh-onebot-qq/lib/async-task-runner.js \
  --candidate "PR#71 66c09dd3c32b3259d50d1ae6df170726c1909101" \
  --out <tmp>/independent-pr71.json
```

基线与上述相同命令，仅替换 `--runner` / `--candidate` 为 PR #56 `b32aad24f54a49064f06e785b1f38d6da1495c00`。

## 3. 总结论

**独立验收结论：不通过（退回）。**

- **已验证有效的部分：** 开发者 28 项探针在候选上复跑 28/28（基线 1/28，仅权限边界 N9 通过，证明行为差异真实）；`check-all`、发行补丁一致性、AST 校验/发行审计、CI `check-all (windows-latest)` 均通过；无回合/无结束事件、缺 `turn/start`、异常结束、工具未配对/错配、`TOOL_OUTCOME_UNKNOWN`/`interrupted-`/`forked-`、`partial` 的仓内全部人类可读展示（通知/列表/详情/取消终态回复/持久化/恢复）、排队与运行中取消、重启不重放、通知失败不盲重发、权限边界、迟到回执不追溯配对、纯对话不冒充实际任务等均通过独立探针。
- **阻断性缺口：** 完成判定仍把“任意配对工具结果（含只读工具）或仅工具自报成功”直接推为 `task-complete` 并发送 `✅ 已完成`（违反第 01 册 line 264 及 R14 任务卡“工具成功不等于任务目标达成”）；跨回合新要求复用旧回合工具证据/旧文本被判 `task-complete` 或把旧文本当最新结果；旧持久化 completed 记录含真实文件回执时回执在通知与状态查询中被隐藏；原始 R12 E1 事件形状仍被判 `failed/unknown`；派发后超时与停止/异常对结果未知的 `outcome` 归类不一致；旧记录+工具报错时通知与状态标签口径不一致。

## 4. 核验结果

### 4.1 开发者 28 项探针复跑

| 对象 | 结果 | runner sha256 |
|---|---|---|
| PR #71 `66c09dd…` | **28/28 PASS** | `890f55fe…` |
| PR #56 `b32aad2…` | 1/28 PASS（仅 `N9-permission-guard-boundary`） | `638be43b…` |

结论：开发者探针在固定候选上可复现 28/28，基线 27 项失败证明修复产生真实行为差异；N1–N10（文本/真实回执/部分执行/未知恢复/重启/通知失败/缺结束/权限/错配 callId）均通过该套夹具。**注意：** 该探针的“R12 18 项复验”夹具已按真实 DSH 语义补 `turn/start`、`source.callId` 等；它不等同于原始 R12 事件形状复跑（见 4.2）。

### 4.2 原始 R12 18 场景反例复跑（原始脚本与原始断言）

| 对象 | 结果 | 说明 |
|---|---|---|
| PR #56 基线 | **18/18 PASS**（旧缺陷全部复现） | 与 R12 报告一致 |
| PR #71 候选 | **8/18 PASS / 10 FAIL** | PASS 为 8 个旧控制项：`S1`–`S6`、`P1`、`P2`；FAIL 为 10 个旧缺陷断言因行为改变而失败：`R1`–`R7`、`C1`、`C2`、`E1` |

**差异解释（保留失败）：**

- `R1`–`R4`、`R6`、`R7`、`C1`、`C2`：旧断言期待 `completed`/成功通知，候选改为 `failed/unknown` 或 `chat-complete` 无成功标记，属于预期行为修复。
- `R5` 与 `E1`：原始夹具的 `tool/result` 仅有 `message.source.kind='tool'`、**没有 `source.callId`**；候选在 `tool/result` 中无法匹配 pending call，结算为 `toolUnpaired=1`，于是 `_completionDecision` 优先判 `failed/unknown`（R5 为 `status=failed,outcome=unknown,effectStatus=unknown`；E1 亦为 `status=failed,outcome=unknown`，但真实文件回执 `work/note.txt` 与磁盘 sha256 `144536e6…` 匹配，通知/详情仍展示回执、未隐藏）。
- 因此开发者报告与 PR 正文所称“R12 18 项复验 18/18”**只在改过夹具（补 `source.callId` 等）的 28 项探针内成立**，不能表述为原始 R12 18 场景/原始事件形状全部 18/18。真实 DSH `ToolResultMessage.source={kind:'tool',callId}` 有 callId，但验收明确要求独立复跑原始反例；原始 E1 形状仍被标 `failed`，且 R5 的工具报错未走到 `partial`。

### 4.3 独立 32 场景探针（候选 25 PASS / 7 FAIL；基线 2 PASS / 30 FAIL）

完整机器可读结果见 `evidence-pr71.json` / `evidence-baseline-pr56.json`。32 场景分组与观察：

| 组 | 场景 | 候选结果 |
|---|---|---|
| 回合与结束事件 | `C01` 无事件 idle；`C02` 缺 `turn/start`；`C03` 回合 `error`；`C04` followup 无结束；`C17` whenIdle 抛错 | 全部 PASS：`failed/unknown`、`effectStatus=unknown`、无成功标记；`C03` 失败通知带“实际操作结果待核对” |
| 工具配对与恢复语义 | `C05` 未配对；`C06` 错配 callId；`C07` `TOOL_OUTCOME_UNKNOWN`/`interrupted-`/`forked-`；`X01` 重复 callId 两 call 一结果；`X03` 迟到 result；`X04` 终态后文件回执 | 全部 PASS：均 `failed/unknown` 或拒绝登记，无成功误判；`X03` `toolPaired=0`；`X04` 终态不变 |
| `partial` 与下游展示 | `C08` `TOOL_NOT_STARTED`；`C09` `toolErrors>0`；`C13` 重启保留 `partial/chat-complete/task-complete` | 全部 PASS：`status=completed, outcome=partial` 时通知/列表/详情/取消终态回复/持久化/恢复均显示 `⚠️` 待核对，无 `✅/已完成` 成功标记，回执保留；**残余风险见 §5** |
| 取消/重启/权限/通知 | `C10` 排队取消；`C11` 运行中取消；`C12` 重启 running；`C14` 管理员私聊边界；`C15` 通知失败不重发；`C18` 宿主停止运行中 | 全部 PASS：取消效果状态正确（排队 not-started / 运行中 unknown），重启 `failed/unknown` 不重放只通知一次，权限拒绝非法入口且管理员私聊接受，通知失败 `deliveryState=outcome-unknown` 且重启不重发；`C18` 停止同样 `failed/unknown` |
| 纯对话与回执 | `E01` 纯文本；`E02` 操作提示词仅文本；`E03` 有 callId 真实回执+配对结果+无文本；`E04` 原始 R12 E1 形状（无 callId）；`E05` 工具成功≠目标完成 | `E01/E02/E03` PASS（纯对话无成功标记；`E03` `task-complete` + 回执展示 + 无固定空文本句）；`E04/E05` FAIL |
| 跨回合与旧记录 | `X02` 同 callId 重复 result；`X05` 旧工具证据覆盖新回合要求；`X06` 旧文本复用；`L01` 旧 completed 纯文本；`L02` 旧 completed+真实回执无文本；`L03` 旧 completed+toolErrors | `X02/X03/X04/L01` PASS（`X02` 记录 `toolResults=2/toolPaired=1` 仅计数虚增，无成功误判）；`X05/X06/L02/L03` FAIL |
| 超时与停止 | `C16` 派发后硬超时；`C17` whenIdle 抛错；`C18` stop | `C17/C18` PASS；`C16` FAIL（outcome 归类不一致） |

基线对照仅通过 `C14`（权限边界）与 `X04`（终态拒绝迟到回执），其余 30 项均暴露原缺陷或缺少 outcome 契约，说明探针区分度有效。

## 5. 发现与判定（按严重度）

### F1（阻断）`E05-tool-success-not-goal-complete`：工具成功/只读工具被当作任务目标完成

- **预期：** 只有工具结果不能证明用户目标完成；只读工具成功更不能证明文件被修改；无回执的 `apply_patch` 自报成功不应宣布 `✅ 已完成`。
- **观察（候选）：**
  1. 提示词要求“把 `work/note.txt` 内容改成 `hello2`”，事件仅 `tool/call(read_file)` + 成功 `tool/result` + 模型文本“已经把 work/note.txt 改成 hello2 了。”，无任何写操作或回执 → `status=completed, outcome=task-complete`，通知 `✅ 后台任务 [T1] 已完成`。
  2. 提示词要求修改 `work/report.md`，仅 `apply_patch` 工具结果成功（无文件回执） + 模型文本“已修改完成。” → `status=completed, outcome=task-complete`，通知 `✅ 已完成`。
- **代码原因：** `evidenceKindOf`（runner line 92–96）只要有任意 `toolResults>0` 或回执就判 `tool-observed`；`_completionDecision`（line 1130–1150）在无未配对/未知/报错时直接返回 `completed/task-complete`（line 1149）；通知 line 1207 一律 `✅ 已完成`。缺少基于用户目标条件的完成核验（范围、排序、无法读取单列、原件未修改、交给正确的人、实际文件变更及版本等）。
- **违反：** 第 01 册 line 123/262/264（不能用“工具运行成功”替代完成条件）；第 02 册 §4.1 line 171（虚报成功退回）；R14 任务卡“工具成功不等于任务目标达成”与验收条目 4。
- **影响：** T06/T07 的完成通知、状态详情与持久化仍可能对只读查询或仅自报成功的操作给出 `task-complete/✅`，是生产级误报风险；完整目标核验不能以“留待 T11”为由在 T06/T07 基础判定中放行，至少必须避免将未验证副作用/只读工具直接提升为 `task-complete`。

### F2（阻断）`X05` / `X06`：跨回合复用旧工具证据与旧文本

- **`X05` 观察：** 回合 1 `turn/start` → `tool/call` → 成功 `tool/result`（`callId` 配对）→ `turn/end completed`；followup 回合 2 仅 `turn/start` + assistant 文本“已按最新要求全部重做完成” + `turn/end completed`，无任何工具调用/回执。结果仍为 `status=completed, outcome=task-complete, turnsStarted=2`，通知 `✅ 已完成`。
- **`X06` 观察：** 回合 1 文本“第一回合的旧结果”；followup 回合 2 `turn/start` → 无 assistant 文本 → `turn/end completed`；结果沿用 `_lastText`/`hasVisibleText`，`outcome=chat-complete, result="第一回合的旧结果"`，通知 `💬 纯对话回复` 展示旧文本为最新结果。
- **代码原因：** `turn/start`（line 1047–1052）仅重置 `_turnEnded/_reason`；`toolCalls/toolResults/toolPaired/toolErrors/_pendingToolCalls/hasVisibleText/_lastText` 均跨回合累计且 `turn/start` 不清空（line 1067–1104）。`evidenceKindOf` 用整个任务累计计数，导致旧回合证据为新回合的新要求背书。
- **违反：** 第 01 册 line 175（旧结果不能当最新交付）；第 02 册 S02 line 146（旧结果覆盖新要求属直接退回）；R14 任务卡验收条目 7（跨回合复用）。
- **影响：** T07 S02 改口/顺序更新与 T11 多步多回合任务仍可能把旧结果/旧工具证据当最新完成；需要按回合隔离证据与输出，或在新回合缺少当前目标证据时降级为未知/待核实。

### F3（阻断）`L02-legacy-receipt-visibility`：旧持久化 completed 记录隐藏真实文件回执

- **观察：** 旧记录 `status=completed, result=固定空文本句, effectReceipts=[{callId:'call-old',path:'work/old.txt',kind:'present',...}], count=1`，无新 `outcome` 字段。恢复后 `legacyCompletion=true`，通知仅 `⚠️ 后台任务 [T96] 旧记录，无完成依据（耗时 50ms）`；`/task status T96` 仅显示“结果：（无文本输出）”，**通知与状态详情均不显示 `work/old.txt` 真实回执**。
- **代码原因：** `_restore` line 415–419 标 `legacyCompletion=true`；`effectNotice` line 60–68 仅对 `running`、`task-complete`、`partial`、`completedToolError` 或 `failed/cancelled` 返回回执；旧 `completed` 且无 outcome 时直接 `return ''`。通知 line 1188–1190 与状态详情 line 613 都调用它。
- **违反：** R14 任务卡验收条目 6/7（已有真实文件回执不得错误判定失败或隐藏回执；旧持久化记录）；第 01 册 line 262 将“结果待核实”与真实成果分别呈现的设计。
- **影响：** 升级后旧任务虽有可核实文件成果，用户却看不到回执，可能重复执行或误以为无产出；应在不宣称已验证完成的前提下展示真实回执（仅正向观察，不伪造成功）。

### F4（重要）`E04-original-E1-no-callid`：原始 R12 E1 形状仍被判 `failed/unknown`

- **观察：** 原始 R12 E1 事件 `tool/result` 无 `source.callId`，但临时目录真实写入 `work/note.txt`、文件版本 sha256 `144536e69d4bd11e0e6897292a5a679735cc39ebfc5061585f0f82ff3ff1c391` 与预期一致、`effectReceiptCount=1` 已登记。候选结果 `status=failed, outcome=unknown, toolResults=1, toolUnpaired=1, toolPaired=0`；通知/详情仍展示回执（不隐藏），但生命周期为失败。
- **代码原因：** `tool/result` 仅用 `source.callId`（回退 `toolCallId`）匹配 pending（line 1082–1095）；callId 缺失时 `matched=false`，`_settleToolPairing` 以 `calls - paired - recovered` 计 `toolUnpaired=1`；`_completionDecision` 首条即判 `failed/unknown`（line 1134）。真实 DSH `ToolResultMessage.source.callId` 合同可解释该夹具缺失，但原始反例复跑未通过，旧 `repro` 的 E1 形状仍应被明确处理或在报告中标为未修复（不能写“18/18”）。
- **影响：** T06/T07 升级旧夹具/事件丢失 callId 时对真实回执的归类；至少应在工具结果与真实回执可对应时避免把已验证产物笼统压成 failed，或明确记录契约前提并保留原始反例失败说明。

### F5（中）`C16-timeout-after-dispatch`：派发后超时的 `outcome` 归类与停止/异常不一致

- **观察：** 已 `turn/start` 且有 pending `tool/call` 后硬超时（120ms），任务 `status=failed, outcome=failed, effectStatus=unknown`；通知 `❌ 后台任务 [T1] 执行失败` + “实际操作结果待核对”。相同“已派发可能产生副作用”的 `stop()`（`C18`）、`whenIdle` 抛错（`C17`）为 `status=failed, outcome=unknown` 且通知 `⚠️ 执行结果未知`。
- **代码原因：** 超时分支 `_finalize(task,'failed',{error:...})`（line 945–949）未传 `outcome:'unknown'`；`_finalize` line 1168–1169 默认把 failed 设为 `outcome='failed'`。catch 分支 line 1008–1009 与 stopping 分支 line 963 显式传 `mayHaveRun ? 'unknown' : 'failed'` / `'unknown'`。
- **影响：** 验收条目 2/8、S06 停止与未知结果：下游仅读 `outcome` 时会把“可能已产生副作用”显示为普通失败而非结果未知；应与停止/异常统一为 `unknown`（`effectStatus` 已为 unknown）。

### F6（低）`L03-legacy-toolerror-consistency`：旧记录+工具报错通知与状态标签不一致

- **观察：** 旧 completed 记录 `toolErrors=1` + 回执恢复后，通知 `⚠️ 旧记录，无完成依据`（并显示回执）；`/task status` 首行却是 `⚠️ 执行结束，实际结果待核对（工具调用报错）`，完成判定行又写 `旧记录，无完成依据`。两处都无成功标记、都有回执，但口径不统一。
- **代码原因：** 通知 line 1188 优先 `legacyCompletion`；`_label` line 584–587 却优先 `completedToolError(task)`（line 586），再检查 `legacyCompletion`；`outcomeLabel` line 124 的 legacy 优先分支被 `_label` 短路。
- **影响：** 验收条目 8 一致性（低风险，不会误判成功但状态查询通知语言不一致）。

### F7（低/观察）`X02` 计数虚增与 `partial` 原始字段风险

- `X02`：同一 `callId` 收到重复 `tool/result` 时 `toolPaired` 保持 1（不会重复配对成功），但 `toolResults` 累计为 2，完成判定行/持久化的“结果”计数虚增；无成功误判，建议去重按 callId 只计一次。
- `C08`：`TOOL_NOT_STARTED` 的恢复结果同时 `isError=true` 递增 `toolErrors`，因此通知/标签走“执行结束，实际结果待核对（工具调用报错）”而非“部分完成”；仍为 `⚠️` 待核对、不误判成功，属文案/分类细化项。
- 开发者报告写 `check-all` 语法检查 207 个文件；干净候选 checkout 实为 204 个文件（72 测试文件 484 tests 一致），差异来自其本地 `scripts/ast-audit/node_modules` 下未跟踪 acorn 文件被 `list()` 计入。不影响门禁结论，但报告数字应与干净 checkout 一致。

## 6. 十项验收内容逐条对照

| # | 验收项 | 结论 | 依据/缺口 |
|---|---|---|---|
| 1 | 独立复跑 28 项定向探针及原始虚报反例 | **部分通过 / 保留失败** | 28 项候选 28/28、基线 1/28；原始 R12 脚本候选 8/18（旧断言 10 FAIL 属行为变化；但 E1/R5 原始无 callId 形状仍 `failed/unknown`），不能称原始 18/18 |
| 2 | 无回合、无结束、异常结束、工具未配对、结果未知、取消及重启 | **通过（除 C16 归类）** | C01–C07、C10–C12、C17、C18、X01、X03、X04 PASS；C16 超时 `outcome=failed` 与 stop/whenIdle 的 `unknown` 不一致（中风险） |
| 3 | `outcome=partial` 但 `status=completed` 时所有下游消费者不得误判成功 | **仓内人类可读消费者通过；原始状态字段有残余风险** | C08/C09/C13：通知、列表标签、详情、取消终态回复、持久化/恢复均按 outcome 显示 `⚠️` 待核对且保留回执；但 `/task status` 返回任务对象与持久化 JSON 的 `status` 仍为 `completed`，仅读 `status` 的外部/遗留消费者（或未来只断 terminalStatus 的脚本）仍有误判可能；`t07-joint-replay.mjs` S01–S06 只断言 `terminalStatus` 未断言 `outcome`，无 `partial` 场景 |
| 4 | 工具成功≠用户任务目标完成（只读不能证明修改成功） | **不通过（阻断）** | E05 两子例：`read_file` 成功+模型称已改、`apply_patch` 成功无回执 → 均 `completed/task-complete`、通知 `✅ 已完成`；违反 01 line 264 |
| 5 | 纯对话完成不得冒充实际外部任务完成 | **通过** | E01 纯文本 → `chat-complete`、💬 无 `✅`；E02 操作提示词仅文本 → `chat-complete` 明确“无实际执行证据”，不冒充完成；持久化/恢复一致。注意：一旦挂上只读工具就落入 E05 阻断缺口 |
| 6 | 真实文件回执但无聊天输出不得误判失败/隐藏回执 | **不通过（阻断）** | E03（有 callId）通过：`task-complete` + 占位句 + 回执展示；但 E04 原始无 callId 形状 → `failed/unknown`（回执未隐藏）；L02 旧持久化记录真实回执 → 通知与状态均隐藏；不满足“不得错误判定失败或隐藏回执”完整要求 |
| 7 | 重复 callId、迟到回执、跨回合复用、旧持久化记录及部分执行 | **不通过** | X01 重复 callId、X03 迟到 result、X04 终态回执 PASS；X02 仅计数虚增；X05/X06 跨回合复用 FAIL；L01 旧文本 PASS，但 L02/L03 旧记录 FAIL；C08/C09/C13 部分执行 PASS |
| 8 | 任务通知、状态查询与持久化一致性 | **基本通过 / 有 2 处不一致** | C08/C09/C13 通知/列表/详情/取消/持久化一致；L03 通知与详情首行标签不一致；C16 failed 通知 ❌ 与效果 unknown 及同类路径 ⚠️ unknown 不一致；E05 在所有消费者一致地“一致误报成功” |
| 9 | 管理员权限、取消、不盲目重发 | **通过** | C10 排队取消不启动；C11 运行中取消 effect unknown；C12 重启不重放只通知一次；C14 非管理员/群聊/错会话/错 user 拒绝、管理员私聊接受；C15 通知失败 `outcome-unknown` 不盲重发且重启不重发；C18 停止不重放 |
| 10 | 全量测试、发行、AST、CI 及 skip 合理性 | **通过** | 见 §7；skip 为 Windows 符号链接 EBADF 环境限制，基线同一测试同样失败，skip 合理；CI `check-all (windows-latest)` success（见 PR #71 checks）；开发者报告 207 vs 干净 204 为计数差异说明项 |

## 7. 全量测试、发行、AST、CI 与 skip 合理性

| 检查 | 命令 | 结果 |
|---|---|---|
| 一键门禁 | `node scripts/check-all.mjs`（PR #71） | **exit 0 / PASS**：语法检查 204 文件、patch 覆盖（dsh-dafeiyu-life 56 补丁文件，dsh-onebot-qq 36 补丁文件）、隐私扫描、设计基线锁定全部通过；72 测试文件 484 tests → **483 pass / 1 skipped / 0 fail** |
| Skip 合理性 | 候选 skip 项 + 基线 `node --test test/qq-arch-upgrade.test.mjs` | skip 项：`QQ 群表情包图库：拒绝指向图库外的符号链接，保留正常图片`，原因“当前 Windows 环境不允许创建符号链接”（`fs.symlink` 抛 `EBADF`）。基线单独运行同一测试：**17 pass / 1 fail（EBADF）**；候选仅在既有 skip 条件加入 `EBADF`，未删断言、未掩盖产品逻辑，skip 合理 |
| 发行补丁一致性 | `node scripts/verify-patch-apply.mjs` | **exit 0**：`dsh-dafeiyu-life@2.8.7` 57 文件、`dsh-onebot-qq@0.12.1` 36 文件 LF 归一后逐字节一致；agreement-runtime、memory-runtime 集成通过；dependency-inventory lexical `443 nodes / 1111 edges / 0 unresolved / 671 external / 6 dynamic / 2 cycles`；1 test pass |
| AST 校验 | `node scripts/ast-audit/verify.mjs` | **exit 0**：Acorn extraction fixtures passed；graph integration fixtures passed |
| AST 发行审计 | `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs`（先安装 acorn node_modules，未跟踪） | **exit 0**：`ast-inventory 443 nodes / 1112 edges / 0 unresolved / 670 external / 4 dynamic / 2 cycles`；`ast-regressions {"forbidden":[],"expandedCycles":[]}`；lexical vs ast 差异仅记录、无失败；1 test pass；与开发者报告数字一致 |
| T07 联合回放 | `node scripts/t07-joint-replay.mjs --cleanup` | **exit 0**：L1 isolated-simulation，S01 44/44、S02 32/32、S03 129/129、S04 149/149、S05 51/51、S06 68/68，6/6 PASS；输出 `T07 release status unchanged (NOT released)`。局限：只断言 `terminalStatus`，未覆盖 `outcome=partial` 判定 |
| Windows CI | PR #71 [checks](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/71/checks) | 页面确认 @ `66c09dd…`，job `check-all (windows-latest)` **success**（47s）；步骤含语法/覆盖/隐私、patch apply compare、AST install/extract/audit、dependency inventory artifact。CI 不替代本次独立探针；候选 Draft，不合并 |

## 8. 对 T06/T07 的影响与剩余缺口

PR #71 可以作为**基础证据分层与 fail-closed 恢复的部分改进**保留，但不能登记为 T06/T07 完成判定缺口已闭合，更不能据此放行 T06/T07 或合并部署。剩余缺口：

1. **任务目标条件核验（阻断 T06/T07）：** 当前只做到“观察到配对工具结果/文件回执”，未核验“范围正确、排序符合最新要求、无法读取单列、原件未修改、内容确实被修改、交给正确的人”。只读工具或工具自报成功会直接产生 `task-complete/✅`（E05）。T06 “按新排序交付准确清单且原件不变”、T07 S02 “旧结果不覆盖新要求”都要求目标级核验；至少 T06/T07 路径不能把只读/未证实副作用的工具结果当作任务完成。完整多步/技能规划属 T11，但基础完成判定的安全下限须先补齐。
2. **跨回合证据隔离（阻断 T07 S02 / T11）：** 新回合 `turn/start` 未隔离旧回合工具计数、回执与文本；followup 新要求仅文本声明重做即可被旧 `toolResults` 提升为 `task-complete/✅`（X05），空结束新回合会沿用旧文本作为最新结果（X06）。需按回合快照/重置当前回合证据，旧回合结果只能作为历史，不得为最新目标背书。
3. **旧持久化回执治理（阻断 T06/T07 恢复路径）：** 旧 completed 记录带真实文件回执但无文本时回执被隐藏（L02），且旧记录+工具报错通知与状态标签不一致（L03）。恢复展示应在“旧记录无完成依据”告警下仍列出 `effectReceipts` 正向观察，不伪造验证通过。
4. **原始反例形状与 callId 契约（重要）：** 原始 R12 E1（无 `source.callId`）仍判 `failed/unknown`（E04）；R5 原始夹具也因无 callId 进入未配对而非 `toolErrors>0 → partial`。需确认是否接受“缺 callId 即未配对未知”的合同并明确写入报告/测试，或按真实回执关联结果，避免升级/旧事件形状误杀。
5. **结果未知口径统一（中）：** 派发后硬超时应与 stop/whenIdle 一致为 `failed/unknown`（C16），避免通知 `❌ 执行失败` 与结果待核对并存；下游仅读 `outcome` 时不能把可能副作用当普通失败。
6. **下游契约残余风险（中）：** `outcome=partial` 时 `status` 仍为 `completed`；通知/列表/详情/取消/恢复等仓内可读消费者均正确显示 `⚠️` 不误判成功，但 `/task status` 返回对象、持久化 JSON 及未来只读 `status` 的消费者仍有误判空间；T07 联合回放只断言 `terminalStatus`、未断言 `outcome`，应补契约断言或让消费者强制读取 `outcome`。
7. **低风险修整：** 重复 result 计数去重（X02）；旧记录+toolErrors 标签统一（L03）；`TOOL_NOT_STARTED` 同时计 `toolErrors` 导致“部分完成”文案走工具报错分支（C08）；报告语法文件数 207 vs 干净 204 的表述修正。

## 9. 交付物与证据索引

- 本报告：`docs/research/R14-V06-TASK-EVIDENCE/R14-V06-TASK-EVIDENCE.md`
- 独立探针：`docs/research/R14-V06-TASK-EVIDENCE/probe-r14-v06-task-evidence.mjs`
- 候选独立探针输出（32 场景，25 PASS/7 FAIL，含逐检查 actual/expected/observations）：`evidence-pr71.json`
- 基线独立探针输出（32 场景，2 PASS/30 FAIL）：`evidence-baseline-pr56.json`
- 复跑/门禁/发行/AST/CI 摘要：`verification-summary.json`
- 开发者探针：`66c09dd…` 的 `docs/research/R13-D06-TASK-EVIDENCE/probe-r13-d06-task-evidence.mjs`；PR #71：https://github.com/pka666666/dsh-xiaoman-life-kit/pull/71
- 前置 R12 报告：https://github.com/pka666666/dsh-xiaoman-life-kit/blob/0587fd37d435f2786e8b93ccb1790623012bcec7/docs/research/R12-V11-PREP/R12-V11-PREP.md
- CI（PR #71 checks）：https://github.com/pka666666/dsh-xiaoman-life-kit/pull/71/checks

## 10. 未验证项与限制

- 未执行 L2 受控真实 DSH Host、L3 真实 Windows 工具目标任务、L4 真实 QQ 收发/模型生产验收；本报告的 PASS 仅限 L0/L1 合成 runner 场景，不推断等价于 L2–L4。
- 未验证真实 T06 素材清单产物的范围/排序/无法读取单列/原件 sha 全链路（需要 T06 既有 L3 宿主场景配合）；E05 已从判定逻辑层证明缺少目标条件核验。
- 未修改任何代码、测试或设计文档；未开发完整 T11；未合并、未部署、未真实外发。
- 所有本报告发现均保留失败；后续修复提交应使用新的候选完整 SHA 重新独立验收，本报告证据不自动继承到其他 SHA。
