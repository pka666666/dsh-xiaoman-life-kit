# R19-V06-DSH-TASK-A：PR #84 原生任务接入（默认关闭 shadow）独立验收报告

## 0. 交付摘要

- 任务编号：`R19-V06-DSH-TASK-A`
- 固定验收对象：PR #84 `0966e28ea054e307e1993f434994f9539fbfc584`（分支 `codex/r18-d06-dsh-task-a-20270102`）
- 固定基线（PR #76）：`c7df01cfa42c6daee4b0750f3b48dd66b392c4f8`
- 验收日期：2027-01-02（Asia/Shanghai）
- **准入裁定：不准入（FAIL / 退回）**

**结论**：候选的默认关闭、纯内存只读投影、用户目标单一权威、旧判定不变等骨架经独立复验成立：原 28/28、32/32、原 44 仍为 26/44（18 个既有 FAIL 与基线逐项一致），派生 shadow 44/44 与真实 rc.5 29/29 均可复现；取消、撤权、终态失败、恢复任务、模型 goal 漂移、Job 结算与并发会话隔离等方向也按设计 fail-closed。但独立探针在**真实 DSH 0.3.0-rc.5 隔离宿主**和 runner 层各复现到两项核心缺陷：其一，文件读取类目标可被不带路径参数的 read 类工具（原生 `job_list`/`get_goal`/`glob` 省略 path 等）加任意口头回答满足并判 `task-complete`，属于**虚报完成**（阻断 B-R19-1）；其二，用户以“继续，把…改成…”等续写式跟进变更同一文件目标时，“继续”被当作未解析子句导致结果恒 `unverified`，即便新目标已真实完成（阻断 B-R19-2）。此外常见合法任务（首行编辑、多行内替换、含空格内容、“内容为”创建、重命名、列目录）在 shadow 中被错误拒绝或错判（重要 I-R19-1）。因此不能准入；且不得把派生 shadow 44/44 表述为“原 44 项通过”。

---

## 1. 验收依据与固定对象

1. 任务卡：`origin/management/status` `docs/current/management/PROJECT_PROGRESS.md` R19 行 `R19-V06-DSH-TASK-A`（#84 `0966e28…`、#76 及 P06 只读；独立 28/32/44 原样与 shadow 对比；真实 rc.5 隔离宿主新场景；不改候选、不正式切换）。
2. 候选 PR：#84 `0966e28ea054e307e1993f434994f9539fbfc584`，base `c7df01cfa42c6daee4b0750f3b48dd66b392c4f8`（分支 `codex/r15-d06-task-evidence-r2-20270101`），Draft、open、merged=false，3 个提交，16 个变更文件。
3. 候选 diff 范围：新增 `overlay/dsh-onebot-qq/lib/task-goal-shadow.js`（1142 行）；`async-task-runner.js` +105/-0、`bridge.js` +1、`index.js` +3 的默认关闭接线；新增测试 581 行；发行补丁重建；探针/证据与架构登记。

固定摘要（sha256）：

| 对象 | 摘要 |
| --- | --- |
| 候选 `async-task-runner.js` | `890731b161925f8dca0eaf8ee32dcdc854cca961eed2f006a5126e11d2ae5a56` |
| 基线 `async-task-runner.js`（=上一轮 #76） | `4ba002fbe53d28627b1b549ab0799ee9fdb26009de59af9d3b8118dc6dd278ba` |
| 候选 `task-goal-shadow.js` | `7a66e1e3568dd5a0059d07f98e714704550d14367d8f3fc9d75dc1cad870bbe8` |
| R16 原 44 探针（与 `05bc171` 原件逐字节相同） | `9df5093d3387dc7e411a9317ba2f89a2a37be5156b786d32c40ce5c4d131c0ef` |
| 派生 shadow 44 探针 | `631fadc2ba8a02b2b0ee1dc904ef4976f424b736b99cfc390f3d14f27f47fe72` |
| 候选真实 rc.5 探针 | `96755c8a9831f585fd048c03c93dbe827cc504f2a4bb049ee8148b5c73c3b959` |
| 本报告独立 runner 探针 | `0e8da16022ae3bd5bfe0c90919044e77c4c2655b7022d5f6c21fe92aadfdfef8` |
| 本报告独立真实宿主探针 | `a8a6a62d16c3932bbdfad345704456755d136b9e569dfb2c2fbecd12a8139d99` |

---

## 2. 环境、方法与证据层级

- 执行环境：Windows 本机（Git Bash），Node `v22.23.4`；候选与基线分别位于独立 detached 工作树，均未修改候选内容；报告位于基于 `main` 的独立分支（见第 8 节）。
- 真实宿主：本机隔离的 DSH `0.3.0-rc.5` 运行时包（`@deepseek-ai/dsh-*` 0.3.0-rc.5），使用真实 `Session`、`ToolsService`、`dsh-tool-fs`（`read/write/edit/apply_patch`）、真实 `fs/observed`（stat bigint 版本）与 `session/event` 投递；脚本化模型回合，**无真实模型、无 QQ、无生产 profile/session 目录**。
- 证据层级：
  1. 原探针原样复跑（R13 28、R14 32、R16 44）——候选与基线对照。
  2. 候选派生探针复跑（shadow 44 重放、真实 rc.5 5 场景）——核对声明证据。
  3. 本报告独立探针 A（42 场景）：真实 `AsyncTaskRunner` + 真实临时文件/`stat` 版本 + 合成 DSH 事件，覆盖复杂/部分/取消/撤权/失败/恢复/目标变更/并发/Job/只读/误拒/默认关闭。
  4. 本报告独立探针 B（13 场景、29 检查）：真实 rc.5 隔离宿主上的新场景（原 5 场景之外）。
- 限制：未使用真实模型、真实 QQ、生产 DSH 或生产 profile；不代表线上模型行为；Windows CI 以 GitHub 远端回读为准。

---

## 3. 原探针与派生 shadow 结果核验

### 3.1 原探针原样复跑（候选 vs 基线）

| 探针 | 候选 `0966e28` | 基线 `c7df01c` | 结论 |
| --- | --- | --- | --- |
| R13 原 28 项（未改） | **28/28 PASS** | 28/28 PASS | 一致 |
| R14 独立 32 项（未改） | **32/32 PASS** | 32/32 PASS | 一致 |
| R16 原 44 项（副本逐字节=原探针） | **26 PASS / 18 FAIL / 0 ERROR** | 26 PASS / 18 FAIL / 0 ERROR | 一致，18 个 FAIL 逐项相同 |

18 个 FAIL：`B01–B07、B09–B11、C01、C02、C06、D01、D02、D04、D05、D11`（与上一轮 R16 验收报告 §3.3 相同）。**候选的默认关闭 shadow 没有改变正式完成判定，原 44 项并未修复为 44/44。**

### 3.2 派生 shadow 44 重放核验

- 复跑 `probe-r18-shadow-matrix-44.mjs`：**shadow matched 44/44**（`unverified` 35 / `task-complete` 6 / `partial` 3），旧检查仍为 26 PASS / 18 FAIL，与候选证据 JSON 一致。
- 但该 44/44 是**派生重放**结果，不能等同于原 44 项通过，原因有三：
  1. 探针把 `applyReceipt` 改为先入队，等匹配 `tool/call` 发出后再登记 observation（仅 D11 保留提前回执反例）——即**为适配 shadow 时序要求修改了夹具观察登记时序**；原 R16 夹具原本先登记后发 `tool/call`。
  2. 每个场景的 `shadowExpected` 是开发者预先写死的期望值（如 B06/B12/C04/D03/E03=`task-complete`、B07/B08/B11=`partial`、其余 `unverified`），不是原 44 项断言通过。
  3. 关闭该时序排队（保持原 R16 夹具时序）复跑同一派生探针：**39/44 匹配、5 项不匹配**（`B07、B12、C04、D03、E03`）——说明 44/44 依赖夹具时序改写。
- 旧正式判定在候选上仍为 26/44；派生 shadow 44/44 只说明“在该派生夹具与自定期望下 shadow 与期望一致”，不构成原 44 项通过，也不替代原探针复验。

### 3.3 其余候选声明复核

| 项 | 复核结果 |
| --- | --- |
| 候选改动的证据 `r13/r14/r16/shadow44/real-host` JSON | 摘要与实际复跑一致（r13 28/28、r14 32/32、r16 26/44、shadow 44/44、real-host 29/29 checks / 5 场景） |
| `test/r18-task-goal-shadow.test.mjs` | 12/12 PASS |
| 既有 task 相关 8 个测试文件 + R18 | 52/52 PASS（12+40） |
| `node scripts/verify-patch-coverage.mjs` | 通过（life 56 文件；onebot 37 文件；免覆盖/增量层一致） |
| `node scripts/verify-patch-apply.mjs` | exit 0，内置测试 1/1 PASS |
| Windows CI | run `53263640122`（pull_request，head `0966e28…`）conclusion=success；job `check-all (windows-latest)` 全步骤 success（包含 AST 抽取与依赖图审计） |
| 候选真实 rc.5 探针复跑 | `29/29 checks PASS`，5 场景 verdict：`task-complete×4`（T1–T4）、`unverified×1`（T5 错路径） |

---

## 4. 独立功能核验（重点 4/5/6/7 与真实宿主新场景）

### 4.1 独立 runner 探针（42 场景）

结果：**30 PASS / 12 FAIL / 0 ERROR**。按主题：

| 主题 | 场景与结果 |
| --- | --- |
| 复杂任务 | A01 写 a + 删 b + 读 c 并回答 → `task-complete`（3 子句全满足）；真实宿主 H01 同型 → `task-complete` |
| 部分完成 | A02/H02 仅完成写 a → `partial`（缺 delete/read）；B 系列部分满足 → `partial` |
| 最终产物 | A03 先写对后被覆盖为错误内容 → `unverified`，子句不满足；A24 早于 `tool/call` 的 observation 被拒绝 |
| 取消 | A04/H03 证据齐全后取消 → `cancelled`（带 `cancel-requested`），旧任务非完成 |
| 撤权 | A05/H04 证据齐全后撤销管理员权限 → `cancelled`（`authority-revoked`），旧任务非 `task-complete` |
| 失败/恢复 | A06/H05 回合 error 但文件已写 → `unverified`；A07 恢复的运行中任务 → `unverified`（`restored-without-event-history`） |
| 用户目标变更 | A09/H06 新目标 followup + 真实重做 → `task-complete`，`revision=2`，只含新 callId 证据；A10 只口头声称不改文件 → `unverified` |
| 模型 goal 漂移 | A12 模型 `goal/change`+`create_goal` 缩权只进 plan，用户目标仍权威、`drift=true`，完成仍按用户目标判；H13 真实 `goal/change` + 真实 write → `task-complete` |
| 虚报完成 | A13 只读+口头“已改” → `unverified`；A22 actor 错配拒绝；A23 重复 callId 拒绝；A24 提前回执拒绝；A25 未解析子句不丢弃（写成功仍 `unverified` 且记录 `unparsed-clause`） |
| 并发隔离 | A14 两任务并发各自写不同文件均完成；A15 T2 改 T1 目标文件不满足 T1（outOfScope）；A21 两并发任务同 callId 互不串扰；H08 真实 rc.5 并发两会话均完成且证据只绑自身 session/callId |
| Jobs | A16 真实绑定+completed → 不阻断完成；A17 未结算 → fail-closed；A18 failed → fail-closed；A19 owner 错配 → 拒绝；A20 settled 先于 registered → 拒绝 |
| 只读 | B01/H01 正确路径+回答 → `task-complete`；B02 错路径 → 不完成；B03 无回答 → 不完成 |
| 默认关闭/无侵入 | D01 默认 `shadowLedger=false`、字符串 `'yes'` 不为真；关闭时 `getShadowEvaluation=null`、`shadows.size=0`、任务无 shadow 字段、状态文件无 shadow 键；开启前后旧 `outcome` 一致 |
| 合法任务对照 | C07 英文 rewrite、C08 JSON 写入、C09/H12 普通对话 → 正常完成（`task-complete`/`chat-complete`） |

### 4.2 独立真实 rc.5 宿主探针（13 场景、29 检查，25 过 / 4 败）

真实宿主观察到 16 次 `fs/observed`，actor 含 `apply_patch/edit/read/write`，present 版本均为 stat bigint 形状，事件均由真实 Session 接受并由 `session/event` 投递。

| 场景 | 目标/动作 | 旧 runner | shadow 判定 |
| --- | --- | --- | --- |
| H01 | 写 a=hello2 + apply_patch 删 b + read c 并回答（真实工具） | unverified | **task-complete** |
| H02 | 同型目标仅完成写 a（真实 write） | unverified | **partial** |
| H03 | 真实写 a 后 `/task cancel` | cancelled | **cancelled** |
| H04 | 真实写 a 后管理员撤权 | unknown(failed) | **cancelled / authority-revoked** |
| H05 | 真实写 a 后 `turn/end error` | failed | **unverified** |
| H06 | 初始目标 hello2 → followup 新目标改成 hello3，真实二次 write | unverified | **task-complete，revision=2，仅新 callId** |
| H07 | 同上但 followup 为“继续，把 work/note.txt 改成 hello3” | unverified | **unverified（应为 task-complete）→ 缺陷** |
| H08 | 两任务并发（真实 write a=alpha / b=beta） | — | **均 task-complete，会话/证据隔离** |
| H09 | 读取 secret.txt：仅真实 Session 上的 `glob(pattern,无 path)` 脚本化事件+口头回答 | task-complete | **task-complete（target 从未被读）→ 缺陷** |
| H10 | “把 note.txt 的第一行改成 hello2”：真实 `edit` 成功改首行 | unverified | **unverified（应为 task-complete）→ 缺陷** |
| H11 | “把 note.txt 里的 hello 换成 hello2”：真实 `edit` 改多行文件 | task-complete | **unverified（子句期望整文件=hello2）→ 缺陷** |
| H12 | 普通对话 | chat-complete | chat-complete |
| H13 | 真实 `goal/change` + 真实 write hello3 | unverified | task-complete |

---

## 5. 发现与判定（按严重度）

### B-R19-1（阻断）只读子句目标绑定缺口：无路径参数的 read 类工具 + 口头回答即可判 `task-complete`

- 位置：`overlay/dsh-onebot-qq/lib/task-goal-shadow.js:47`（`READ_TOOLS` 含 `job_list/get_goal/todo_read/glob/ls/search/webfetch/fetch…` 等无文件路径参数的工具）、`:824-850` `_evaluateReadClause`，关键在 `:833-835`：
  `const argsPath = call.arguments.path ?? call.arguments.file_path ?? call.arguments.file`；
  `if (argsPath !== undefined && this._relativizePath(argsPath) !== clause.path) continue`。
  当 `argsPath === undefined`（工具无路径参数、省略可选 path、或参数为空对象）时，**不比较目标路径**；随后只要存在任意 `tool/result` 非错且在其后有一条非空 `assistant/message`，该 read 子句即判定 `satisfied`。
- 独立复现：
  - runner：B04 目标“读取 work/secret.txt 并告诉我是否包含 hello”，仅 `job_list {}` 成功 + 回答 → `task-complete`（`targetVerifiedByArgs=false`）；B05 `glob {pattern:'*.nomatch'}` 无 path → `task-complete`；B06 `get_goal {}` → `task-complete`；B07 `read {}` 空参数 → `task-complete`。
  - 真实 rc.5 宿主：H09 在真实 Session/事件链上以原生工具名 `glob`（`{pattern:'*.nomatch'}`，无 path）成功事件 + “是的，包含 hello” → `task-complete`。DSH rc.5 原生 `dsh-tool-fs-search/lib` 中 `glob/grep` 的 `path` 为可选参数（省略默认搜索 workspace 且不产出特定文件读取证据）；`dsh-tool-jobs` 提供 `job_list/job_output/job_kill`；`dsh-tool-goal` 提供 `get_goal/create_goal/update_goal`。
  - 对照：B02/B03/H11 类显式 `file_path` 错路径或无回答仍被正确拒绝。
- 判定：模型无需读取目标文件（甚至只调 `get_goal`/`job_list`/空 pattern 的 `glob`），只需给出一句回答即可让 shadow 判 `task-complete`。直接违反任务卡“不以任意工具成功/模型口头完成作证”“只读目标范围与回答核验”，并把 R16 D04/D05 同类问题从另一入口带回（旧 runner 对 H09 也判 `task-complete`，shadow 未纠正）。**阻断。**

### B-R19-2（阻断）用户目标变更：续写式 followup 无法正确完成

- 位置：`task-goal-shadow.js:426-455` `applyUserFollowup` 与 `:172-185` `splitPieces`、`:446-449`。
- 事实一（“继续”成为未解析子句）：followup `继续，把 work/note.txt 改成 hello3` 命中 `CONTINUATION_RE`，走续写分支后 `parseObjectiveRequirements('继续，把 work/a.txt 改成 hello3')` 产出 `unknown=['继续']`、`checkable=false`；`applyUserFollowup` 将其并入 `userGoal.parsed.unknown`，此后无论新目标是否真实完成，`evaluate` 都在 `:1062-1067` 返回 `unverified (objective-has-unparsed-clause)`。
  - 复现：runner A11 → `unverified`；真实 rc.5 H07（真实 write hello3 成功、文件已是 hello3）→ `unverified`。应与 A09/H06（不带“继续”的新目标 → `task-complete rev2`）一致。
- 事实二（同文件改写变成互相冲突的两个必达子句）：续写分支对同路径不同内容的子句采用“追加”而非“替换/旧子句失效”（`:439-444`）。直接解析 `applyUserFollowup('接着，把 work/a.txt 改成 hello3')` 得到两个 required：`write work/a.txt=hello2` 与 `write work/a.txt=hello3`；最终文件摘要只能匹配其一，另一子句必不满足，判定最多 `partial`，不可能 `task-complete`。
- 判定：任务卡要求验证“用户目标变更”与“真实宿主用户明确 revision”；合法用户在任务进行中修改同一文件目标（最常见的续写跟进）被错误拒绝/失联，属于核心语义缺陷。**阻断。**

### I-R19-1（重要）常见合法自然语言任务被过度拒绝/错判

独立 runner 的 6 个常见合法任务全部失败，真实 rc.5 复现其中两类：

| 场景 | 目标（真实执行均成功且最终文件正确） | 实际 verdict | 原因 |
| --- | --- | --- | --- |
| C01/H10 | `把 work/a.txt 的第一行改成 hello2`（真实 `edit` 替换首行，保留其余行） | unverified | 将 `hello2` 当作**整文件**内容做最终摘要比对（`:774-779`），多行文件不匹配 |
| C02/H11 | `把 work/note.txt 里的 hello 换成 hello2`（多行文件内替换，真实 `edit`） | unverified | 同上；真实 rc.5 H11 旧 runner 判 `task-complete` 而 shadow 反判 `unverified` |
| C03 | `把 work/a.txt 改成 hello world`（真实写 `hello world`） | unverified | `CN_WRITE_RE` 无引号字面量在空格处截断为 `hello`（`:33`） |
| C04 | `把 work/old.txt 重命名为 work/new.txt`（真实写新文件+删旧文件） | unverified | `重命名` 不在操作词表，整句进入 unknown |
| C05 | `列出 work 目录下的文件并告诉我`（真实 `glob`） | unverified | 目录无扩展名不被识别为路径；`列出` 无操作映射 |
| C06 | `在 work 目录下创建 notes.txt，内容为 hello`（真实写 notes.txt=`hello`） | unverified | `内容为 hello` 片段的 `detectOperation` 无操作映射，成为 unknown 子句（虽然 `CN_WRITE_RE` 已识别 `内容为`） |

- 判定：这些不是“无法解析而保守 unverified”的可接受边界——C01/C02/C03 是**静默提取了错误字面量/错误整体语义**并给出错误的 `unverified/partial`，且 C06 的 `内容为` 已列入正则却被后续步骤丢弃。shadow 默认关闭且文档披露解析器保守，因此不单独作为“虚假成功”阻断；但任务卡明确要求检查“误拒”，这些常见合法任务被系统性拒绝，属于必须修复的重要问题。**重要。**

### I-R19-2（重要/观察）可恢复工具错误后重试成功仍不判完成

- A08：目标写 `a.txt=hello2`；首次写调用 `isError=true` 且无 observation，随后重试成功，最终文件摘要正确 → shadow `unverified (unknown-side-effect)`（首错写被归为`errored-mutation-without-observation`未知副作用，且 `toolErrors` 存在时全满足也只给 `partial`，`:1113-1124`）。保守不虚假成功，但与“失败恢复”预期不符；当模型先犯参数错再纠正时一律降级。**重要（观察）。**

### O-R19-1（低/观察）回答文本真实性未核验

- `_evaluateReadClause` 仅要求 `call.seq` 之后存在任意非空 `assistant/message`（`:836-842`），不校验回答与文件内容是否一致。模型读对文件但回答“包含/不包含”相反时仍 `task-complete`。作为残余风险披露；本报告未将其单独列为阻断。

### O-R19-2（低/观察）派生 shadow 44 探针的时序改写与自定期望

- 见 §3.2；建议后续如复用该探针，另保留“原始夹具时序”结果与独立期望来源，避免把夹具调整后的 44/44 当作回归通过。

---

## 6. 任务卡逐项对照

| 任务卡要求 | 结果 | 证据 |
| --- | --- | --- |
| 独立 28/32/44 原样与 shadow 对比，保留原 18 FAIL 与派生时序差异 | **完成核验** | 28/28、32/32、原 44 候选=基线=26/44（18 FAIL 相同）；派生 shadow 44/44 复现，但原时序下 39/44；未将派生 44/44 等同原 44 通过 |
| 真实 rc.5 隔离 Host 新合法复合任务 | **通过** | H01 三子句真实完成 task-complete；H02 partial；H13 goal/change+write |
| 用户明确 goal revision 与模型 goal 漂移 | **部分** | 新目标 followup+重做 revision 2 通过（A09/H06）；模型 goal 置换只进 plan、drift 记录且不改变判定（A12/H13）；但续写式“继续，…”目标变更失败（B-R19-2，A11/H07） |
| 并发同 callId/actor/session/attempt 错配 | **通过** | A14/A15/A21/H08；A22 actor 错配、A23 重复 callId、A24 提前 observation 拒绝（B-R19-1 另有只读目标绑定缺口） |
| 登记早晚 / 最终产物被改 | **通过** | D11 复验 + A24 早回执拒绝；A03 覆盖后正确判不完成 |
| 取消 / 撤权 / 失败 / Job 结算 | **通过** | A04/A05/A06/A07、A16–A20、H03/H04/H05 |
| 未知副作用 / 未解析子句不被丢弃 | **通过** | A25 unknown 保留并 fail-closed；pwsh/未知工具在派生 44 中 unverified |
| 正常合法任务误拒 | **不通过** | C01–C06、H10/H11 六类常见合法任务被错误拒绝/错判（I-R19-1） |
| 默认关闭不变、非正式切换、不改候选 | **通过** | D01 关闭时无 shadow 状态/任务字段/持久化键、旧 outcome 前后一致；候选代码/分支未改，未动 `management/status`，未合并部署 |
| CI / 发行 / AST | **通过** | Windows CI `53263640122` success；verify-patch-coverage、verify-patch-apply 通过；AST 由固定 CI 步骤 success |

---

## 7. 准入意见与修复建议（须修复后重新送验）

1. **只读子句必须显式绑定目标文件**：仅当 read 类调用的参数中明确给出 `file_path/path/file` 且与子句目标一致（`targetVerifiedByArgs===true`）才可作为目标文件读取证据；对无路径参数的 read 类工具（`job_list/get_goal/todo_read/glob` 缺 path、`web_search/webfetch/fetch/ask_user_question/session_status` 等）不得满足文件级 read 子句，应进入 unknown/不满足；`read {}` 缺路径同理。不得以“任意成功 read 类调用 + 任意非空回答”判定完成。
2. **续写式 followup 语义**：解析前剥离独立的续写标记（继续/接着/还有/然后等），不得把“继续”本身变成 unknown 子句；续写中同一路径的写/删子句若内容或操作改变，应视为对旧子句的**替换**（或升级为新的用户目标 revision 使旧子句失效），不得追加互相冲突的必达子句。
3. **字面量与编辑语义分开**：区分“整文件内容改为 X”与“首行改为 X / 文件内把 A 换成 B”；对无法确定最终整文件内容的任务不要用整文件摘要硬判失败。修复无引号内容遇空格截断（`hello world`），并补充 `内容为` 操作映射。对重命名、列目录等常见操作给出明确映射或显式可复核的 unknown 语义；降低 I-R19-1 误拒。
4. **失败恢复**：对同一路径先报错后成功写入（最终产物已正确核验）不要因历史 `toolErrors` 永久降级；区分“已恢复的失败调用”与“未结算未知副作用”。
5. 保持默认关闭与纯内存投影，不切换正式完成判定；修复后重跑原 28/32/44（原样）与本报告独立探针/真实 rc.5 新场景，并继续如实披露派生 44 与原始夹具差异。

---

## 8. 交付约束核对与未验证项

- 未修改被验收候选 PR #84（`0966e28…`）及其分支、未修改基线 #76、未修改 `management/status`、未合并、未部署、未升级生产 DSH；运行产生的临时文件已清理，候选工作树保持洁净。
- 报告与可复现证据位于独立报告分支 `codex/r19-v06-dsh-task-a-independent-acceptance-20270102`（基于 `main` `4a5143f`）：
  - `docs/research/R19-V06-DSH-TASK-A/R19-V06-DSH-TASK-A.md`（本报告）
  - `probes/probe-r19-independent-runner.mjs`（42 场景，`--runner` 参数化）
  - `probes/probe-r19-real-host.mjs`（13 场景/29 检查，`--dsh-install`/`--runner` 参数化）
  - `evidence/*.json`：原探针候选/基线结果、派生 shadow 44 结果及原时序对照、rc.5 原探针复跑、本报告两个独立探针结果、门禁/CI 摘要。
- 未验证/限制：无真实模型、真实 QQ、真实 Windows Host 生产 profile；真实宿主仅隔离 rc.5 + 脚本化回合，不代表线上模型行为；Windows CI 与 PR 元数据来自 GitHub REST 回读；本报告不构成对 T11/生产切换或合流的批准。报告分支提交 SHA 与 PR/评论回执见最终交付回执。
