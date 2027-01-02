# R18-D06-DSH-TASK-A｜原生任务接入（默认关闭 shadow 适配）

- 任务编号：R18-D06-DSH-TASK-A
- 固定开发基线（PR #76，仅隔离实验基线，尚未获准组合）：`c7df01cfa42c6daee4b0750f3b48dd66b392c4f8`
- 原生任务研究及原型：`cc8026d3d49c6fdb74309f286435ae55db53384a`
- 上一轮独立验收报告：`05bc171e62798f30701d642a0b54e54eae847a4b`
- 候选分支：`codex/r18-d06-dsh-task-a-20270102`
- 性质：隔离 Draft PR；默认关闭的 shadow 适配；未切换正式完成判定、未修改 `management/status`、未合并、未部署、未升级生产 DSH
- 验证环境：Linux 云主机（Node v22.24.0，隔离安装的 DSH `0.3.0-rc.5`）；Windows CI 结果以 PR 检查为准；真实宿主验证不使用真实模型、真实 QQ 或生产 profile

## 1. 目标与边界

本轮只把 DSH 原生 Goal、Session、Jobs、工具事件与宿主 `fs/observed` 接入隔离候选，提供一个**默认关闭、纯内存、只读投影**的 `TaskGoalShadow`：

- DSH 仍是实际执行事实来源；小满只承担渠道交互与成果核验拓展。
- 用户最新明确目标（`/task` 初始指令或后续真实用户跟进）是唯一权威目标；模型 `goal/change` 或 goal 工具请求只进入 `plan` 投影，不修改 `userGoal`，负责记录漂移。
- 影子证据必须绑定到目标 revision、Session、actor、attempt、callId 与真实时序；工具自报成功、模型文本、工具结果文本、伪造字段均不能替代宿主观察回执。
- 核验实际文件内容、全部用户要求子句及最终产物；无法解析的子句进入 `unknown` 并使结果不可检查，不静默忽略，也不凭关键词或任意工具成功宣布完成。
- 正常对话、复杂任务、合法只读、无文本真实成果与部分完成保持区分。
- 不另建任务调度器、执行框架、Skill 系统或竞争任务持久化写入者；不默认开启自动 Goal 轮次或增加模型调用；不升级生产 DSH。

## 2. 改动范围

| 文件 | 变更 |
| --- | --- |
| `overlay/dsh-onebot-qq/lib/task-goal-shadow.js`（新增，1142 行） | `TaskGoalShadow` 影子投影：schema `r18-d06-dsh-task-shadow/v1`；目标解析、用户权威与 plan 投影、工具影响分类、事件时序绑定、`fs/observed` 观察、最终文件内容/stat 核验、Jobs 绑定与 shadow 判定 |
| `overlay/dsh-onebot-qq/lib/async-task-runner.js` | 默认关闭接线：`ASYNC_TASK_DEFAULTS.shadowLedger=false`；内存 `shadows` Map（不写入 task 字段、不持久化）；事件 ingest、观察登记、followup、finalize 捕获最终状态与 lazy 评估；`getShadowEvaluation(taskId)`；旧返回值/outcome/通知/持久化保持不变 |
| `overlay/dsh-onebot-qq/lib/index.js` | 配置 schema 新增 `asyncTasksShadowLedgerEnabled: z.boolean().default(false)` 并输出到 bridge config |
| `overlay/dsh-onebot-qq/lib/bridge.js` | 仅当 `cfg.asyncTasksShadowLedgerEnabled === true` 时向 runner 传入 `shadowLedger: true` |
| `test/r18-task-goal-shadow.test.mjs`（新增） | 12 个离线测试，覆盖默认关闭零变更、解析、权威、时序/伪造、最终产物、合法任务、取消/撤权、Jobs、恢复与低误拒 |
| `patches/dsh-onebot-qq-final-sync.patch` | 重新生成并包含上述新模块与接线；`verify-patch-coverage` 与 `verify-patch-apply` 通过 |
| `docs/research/R18-D06-DSH-TASK-A/` | 本报告、原探针副本、44 场景 shadow 重放探针、真实 rc.5 宿主探针与脱敏证据 JSON |

### 2.1 关键设计

**用户目标与解析**

- 初始 `/task` prompt 绑定为 revision 1；后续跟进区分“纯继续”（保留 revision，按 `sinceSeq` 追加新子句并去重）与“新目标”（revision+1，旧证据自动失效）。
- 解析器先保护引号与 `{...}` JSON 片段，再按标点/连接词拆分；支持 write/delete/read/forbid 约束、路径继承、否定禁改（路径禁令或 `forbidAllOther`）、中文“删掉第一行/改成/换成/重写/创建/写入/保存”与英文 change/modify/write/delete/create 等表达；`固定内容/指定内容` 占位不当作字面量；无法读取不当 read 正需求；所有未归类片段进入 `unknown` 并使 `checkable=false`。
- 模型 `goal/change` 及 goal 工具参数只进入 `plan`；`plan.drift` 记录 `objective-differs`、`plan-cleared-while-user-goal-active`、`model-goal-tool-request-differs`、`model-goal-narrower-than-user-goal`（启发式：用户有写动词且计划目标为只读/子串）。

**证据绑定**

- 工具分类：read 集（`read/read_file/read_image/view/view_file/cat/head/tail/stat/glob/grep/ls/list/list_dir/search/find/web_search/webfetch/fetch/get_goal/todo_read/job_list/job_output/ask_user_question`）；write 集（`apply_patch/write/write_file/edit/edit_file/delete/delete_file/remove/remove_file/str_replace_editor/move_file/rename_file`）；delete-capable 集（`apply_patch/delete/delete_file/remove/remove_file/str_replace_editor`）；control 集（`create_goal/update_goal/todo_write/job_kill/skill/compact/session_status`）；`pwsh/bash/shell` 等未知工具调用即产生 unknown 副作用。
- 按 `seq` 单调去重记录 `calls/results/answers/observations/jobs/turnEnds`；revision 绑定含 `{seq, sessionId, attempt, revision, at}`。
- 写/删成果需要：Session 匹配、callId 唯一、`call.name === actor.name`、`call.seq < obs.recordedSeq <= result.seq`、结果非错且 `result.seq > call.seq`、不早于子句 `sinceSeq`；`fs/observed` 的 write 类 actor 必须匹配、Session 同一、路径合法、kind 为 present/absent；真实绝对 `displayPath` 依据绑定 `cwd` 相对化后比对。
- finalize 只读 `stat/readFile` 观测到的文件路径：有指定内容时要求最终文件 SHA-256 摘要匹配（`final-file-digest`）；stat 版本与 `fs/observed` version 一致；删除要求 absent 观察且最终检查为 absent。
- Jobs：绑定 `jobId/owner/kind/label/toolCall{callId,rootCallId}/startedAt/finishedAt/status/cause/producerReported/detail`；owner/Session 不匹配、settled 先于 registered、未 settle、无绑定真实 tool/call、settled 非 completed 或 jobRejects 均进入 unknown/flag；job 完成不直接当用户目标完成。
- 判定：restored（无事件历史）→ `unverified`；无目标且取消/撤权→ `cancelled`；无 required 且无工具调用但有回答→ `chat-complete`；有未知子句/不可检查→ `unverified`；取消/撤权/terminal cancelled→ `cancelled` 且保留已有覆盖证据；terminal 非 completed→ `unverified`；全部 required 满足+约束满足+无 outOfScope/unknown/forbidden/toolErrors→ `task-complete`；部分满足或全满足但有 toolErrors→ `partial`；全缺→ `unverified`。

> 局限：解析器是保守的中文/英文规则解析器，不是通用语义理解器；无法可靠解析的任务会保守进入 `unverified`，不会猜测完成。shadow 仅作旁路观测，不影响旧完成判定、旧通知或持久化；其状态全在内存，重启/恢复任务恒为 `unverified`。

## 3. 验证结果

### 3.1 原有关键场景复验（默认关闭，原探针未修改）

| 探针 | 场景数 | 候选结果 | 说明 |
| --- | --- | --- | --- |
| R13 原探针（`docs/research/R13-D06-TASK-EVIDENCE/probe-r13-d06-task-evidence.mjs`，sha256 `717537e0…`） | 28 | **28/28 PASS** | 与基线一致；证据 `evidence/r13-28-candidate.json` |
| R14 独立 32 项（`docs/research/R15-D06-TASK-EVIDENCE-R2/probe-r14-independent-32.mjs`，sha256 `7a39192a…`） | 32 | **32/32 PASS** | 与基线一致；证据 `evidence/r14-32-candidate.json` |
| R16 原 44 项（副本 `probes/probe-r16-44.mjs`，sha256 `9df5093d…`，未修改） | 44 | **26/44 PASS，18 FAIL，0 ERROR** | 与上一轮基线 26/44 完全一致（18 项为已知旧判定缺陷，未被默认关闭影子改变）；证据 `evidence/r16-44-default-off-candidate.json` |

候选 runner SHA-256：`890731b161925f8dca0eaf8ee32dcdc854cca961eed2f006a5126e11d2ae5a56`。

### 3.2 44 场景 shadow 重放（原 44 项意图对照）

`probes/probe-r18-shadow-matrix-44.mjs` 由原 44 项探针派生，仅在副本中启用 `shadowLedger: true` 并记录每次 finalize 的 shadow 评估。**Fixture 时序说明**：原 R16 夹具在发出 `tool/call` 之前调用 `applyReceipt`（旧 runner 不校验时序）；为验证正确时序下的影子判定，派生重放对非 D11 场景将观察登记排队到匹配的真实 `tool/call` 事件之后执行，D11 保留“早于 tool/call 的回执”作为反例，验证严格拒绝。原探针本身未改，仍用于 3.1 的默认关闭复验。

结果：**44/44 与预期 shadow 判定一致**（旧检查仍 26 PASS/18 FAIL，与默认关闭基线一致）。分布：**task-complete 6、partial 3、unverified 35**。

主要新旧差异：

| 类型 | 场景 | 旧正式判定 | shadow 判定 |
| --- | --- | --- | --- |
| 旧误判成功 → 影子拒绝 | B01–B05（同义/混合语言/英文重写仅只读或无回执）、B07/B11（复合要求只完成一部分却判完成）、B09/B10（未知目标+任意工具成功）、C01（模型中途改目标后旧回执背书）、C02（跨回合复用旧 callId 回执）、D01/D02（错路径/错内容回执）、D04/D05（只读目标错路径/无回答）、D11（提前于 tool/call 的回执） | 多数 `task-complete`（B08/C06 等另有差异） | `unverified` 或 `partial` |
| 旧误判未完成 → 影子正确完成 | B06（否定修改 + 只读并回答） | `unverified` | `task-complete` |
| 部分完成单列 | B07/B08/B11 | `task-complete`/`unverified` | `partial` |
| 目标清晰但缺真实产物 | C05（跨回合 b 未回执）、C03/C06、A01–A08、E01/E02/E04/E05 等 | 旧为 `unverified`/`chat-complete`/`task-complete` 混合 | `unverified` |
| 保持一致 | B12、C04、D03、D06、E03（有真实/可信回执的合法任务） | `task-complete` | `task-complete` |

证据：`evidence/r18-shadow-matrix-44.json`（含 44 项 `oldStatus/oldOutcome/shadowExpected/shadowActual/flags/reason` 与详细 coverage/sideEffects/jobs/plan 投影）。

### 3.3 真实宿主 rc.5 集成验证（隔离、无模型、无 QQ、无生产 profile）

探针：`probes/probe-r18-real-host-rc5.mjs`（sha256 `96755c8a…`）。使用隔离安装的 `@deepseek-ai/cordis`、`dsh-session`、`dsh-session-data-persisted`、`dsh-session-store`、`dsh-session-projection`、`dsh-system-prompt`、`dsh-tools`、`dsh-tool-registry-native`、`dsh-fs-local`、`dsh-working-directory`、`dsh-tool-fs`，以 scripted turn 驱动真实 Session/Tools/fs 服务，不调用模型、不连接 QQ、不启动生产 profile。

**29/29 checks PASS，5 个场景**，证据 `evidence/real-host-rc5.json`：

| 场景 | 目标 | 真实宿主执行 | 旧 runner outcome | shadow verdict |
| --- | --- | --- | --- | --- |
| T1 | `把 work/note.txt 里的 hello 换成 hello2`，模型 `goal/change` 缩权为只读 | 真实 `write` 工具改文件 + 真实 `fs/observed`；模型 goal edit 仅进 plan | `unverified` | **task-complete**，coverage 证据 `callId=call-real-write-1`、`actorName=write`、`contentVerified=final-file-digest`、最终摘要匹配 `hello2`；plan drift 记录缩权 |
| T2 | 只读并回答是否包含 `hello2` | 真实 `read` 工具 + 真实回答 | `unverified` | **task-complete** |
| T3 | 修改 `work/a.txt` 为 `hello2` 并删除 `work/b.txt` | 真实 `write` + 真实 `apply_patch` 删除（b 最终 ENOENT） | `unverified` | **task-complete**，含 delete absent 证据 |
| T4 | 修改 `work/note.txt` 为 `hello3` | 真实 `write` + 真实 `job/registered`/`job/settled(completed)` + `goal/change(clear)` | `unverified` | **task-complete**；Jobs 绑定 owner/toolCall/status=completed；`goal/change(clear)` 只清 plan，不清用户目标并记录 drift |
| T5 | 只读取 `work/note.txt` 并回答 | 真实 `read` 但参数指向 `work/public.txt` | `unverified` | **unverified**（显式 args 路径不匹配） |

真实宿主探针核清并已落入实现的接口事实：

- `dsh-tool-fs` 工具真名 `read/write/edit/apply_patch/read_image`，路径参数为 `file_path`（不是 `path`）；`tools.execute` 的 call 对象用 `id`，执行 actor 带 `callId/name/agent`。
- 真实 `fs/observed` 的 `target.displayPath` 为绝对路径，`version` 为 stat bigint 形状（`dev:ino:size:mtimeNs:ctimeNs`），删除为 `{kind:'absent'}` 无 version；影子按绑定 `cwd` 相对化并校验最终 stat 版本。
- 真实 Session 事件形状：`goal/change` 带 `version/operation/roundsStarted/createdAt/updatedAt/goal{id,revision,objective,phase,maxGoalRounds}` 或 `clear/cleared{id,revision}`；`job/registered`/`job/settled` 带 `jobId/owner/kind/label/toolCall{callId,rootCallId}/status/cause/...`；`assistant/message` 与 `tool/result` append 需 `{surfaceOp:'append'}`。均已由真实 Session 接受并被影子正确绑定。

### 3.4 离线测试、全量门禁与隐私

- `node --test test/r18-task-goal-shadow.test.mjs`：**12/12 PASS**（含默认关闭零变更、解析不静默丢子句/否定/路径继承、模型缩权/扩权约束、最终内容与 stat 版本核验、错误最终内容拒绝、早回执/actor/Session 不匹配/重复 callId/伪造文本、合法只读/chat/无文本真实产物/partial/复杂未知、禁删/未知 pwsh/取消/撤权、Jobs 绑定与失败/未结算/owner 错配、restored 恒不可验证、5 个正常合法任务 + 普通对话低误拒）。
- 既有 task 相关测试（`async-task-admin`、`async-task-runner-followup`、`qq-task-outcome`、`qq-task-followup-boundaries`、`qq-task-interrupted-effects`、`qq-task-late-handle`、`qq-task-runtime-context`、`acceptance-ab-task-lifecycle`）：**40/40 PASS**。
- Linux `node scripts/check-all.mjs`：语法检查、补丁覆盖检查、隐私扫描（343 个文本文件，0 命中）、设计基线锁定全部通过；离线测试 **494/496 PASS**，仅 2 个已知 Windows 路径测试在 Linux 基线失败：`test/memory-backup.test.mjs:185`（期望 `D:\data\logs`，Linux 下生成相对 `.`）、`test/plugin-memory-backup.test.mjs:39`（Linux 将 Windows 风格绝对路径判为相对路径）；与本轮改动无关，Windows CI 应全部通过。
- `node scripts/verify-patch-apply.mjs`：**PASS**（dsh-dafeiyu-life@2.8.7 57 文件、dsh-onebot-qq@0.12.1 37 文件逐字节 LF 一致；内置 1/1 测试 PASS）。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs`：**PASS**（新增模块已登记为 `behavior-application`，AST 依赖图/架构门禁通过）。
- `node scripts/verify-patch-coverage.mjs`：通过（qq 37 个补丁文件覆盖新增模块与接线）。

### 3.5 正常任务误拒与取消/撤权/未知副作用

- 低误拒：离线 5 个正常合法任务（修改/创建/替换/否定只读/JSON 写入）全部 `task-complete`，普通对话 `chat-complete`；真实 rc.5 的 4 个合法任务全部 `task-complete`；44 重放中合法有据任务（B12/C04/D03/D06/E03）均 `task-complete`。
- 取消/撤权：离线测试覆盖取消与权限撤销，`cancelled` 保留已有覆盖证据且不输出完成；runner terminal 注入 `authorityLost = task.authorityLost || !isAdminPrivate || !_accountAllows`。
- 未知副作用：`pwsh` 等未知工具、无宿主观察的写调用、新路径写入、重复 callId、禁删命中均进入 `unknown/outOfScope/forbidden`，fail-closed 为 `unverified`/`partial`。
- Jobs 失败/未结算/owner 错配/无绑定 toolCall 均进入 unknown 并 fail-closed。

## 4. 回退方案

1. **首选（零代码回退）**：保持默认 `asyncTasksShadowLedgerEnabled=false`（`ASYNC_TASK_DEFAULTS.shadowLedger=false`、`shadowLedger` 仅显式 `true` 才启用）。影子不持久化任何 task 字段、不改变正式 outcome/通知、不升级 DSH；关闭即无行为变化。
2. **移除开关/代码**：删除 index/bridge 的配置传递与 runner 的 shadow 接线，删除 `overlay/dsh-onebot-qq/lib/task-goal-shadow.js` 与 `test/r18-task-goal-shadow.test.mjs`，重新运行 `scripts/verify-patch-coverage.mjs` 与 `scripts/verify-patch-apply.mjs` 重建 `patches/dsh-onebot-qq-final-sync.patch`。
3. **整提交回退**：`git revert <本 PR 候选提交>` 即可恢复至基线 `c7df01cfa42c6daee4b0750f3b48dd66b392c4f8` 的 overlay/补丁/测试；无持久化数据迁移、无生产 DSH 改动需要清理。

## 5. 限制披露与未做事项

- 未使用真实模型、真实 QQ 通道或生产 DSH；真实宿主验证仅隔离 rc.5 + scripted turn，不代表真实线上模型行为或真实 QQ 生产运行。
- 本轮只做默认关闭 shadow 适配；正式完成判定、任务持久化结构、通知文案与调度器均未切换；未默认开启自动 Goal 轮次或新增模型调用。
- 44 场景 shadow 重放为派生探针，并对非 D11 场景采用“等待匹配 `tool/call` 后登记观察”的排队重放以模拟真实时序（原 R16 夹具先登记后发 tool/call）；D11 保留提前回执反例。原探针未改并单独复验默认关闭行为；真实宿主与离线测试另行覆盖正确时序。
- Linux 全量测试仍有 2 个与 Windows 路径相关的既有基线失败；Windows CI 结果以 PR 检查记录为准。
- 未修改 `management/status`；未发 PR 评论、未 @ 用户、未请求 reviewer、未发邮件；未合并、未部署、未升级生产 DSH。
- 隔离 Draft PR：https://github.com/pka666666/dsh-xiaoman-life-kit/pull/84 （base 为 PR #76 的隔离基线分支 `codex/r15-d06-task-evidence-r2-20270101`，基线提交 `c7df01cfa42c6daee4b0750f3b48dd66b392c4f8`）；候选固定提交 SHA 与 Windows CI 最终结论以交付回执及 GitHub PR #84 检查记录为准。

## 6. 证据与探针清单

- `evidence/r13-28-candidate.json`：R13 28 项候选结果（28/28）。
- `evidence/r14-32-candidate.json`：R14 32 项候选结果（32/32）。
- `evidence/r16-44-default-off-candidate.json`：R16 原 44 项默认关闭复验（26 PASS/18 FAIL，与基线一致）。
- `evidence/r18-shadow-matrix-44.json`：44 场景 shadow 重放（shadow 44/44 预期匹配；含新旧判定差异详情）。
- `evidence/real-host-rc5.json`：真实 rc.5 宿主集成验证（29/29 checks PASS，5 场景）。
- `probes/probe-r16-44.mjs`：R16 原 44 项探针副本（未修改，sha256 `9df5093d…`）。
- `probes/probe-r18-shadow-matrix-44.mjs`：44 场景 shadow 重放派生探针（sha256 `631fadc2…`）。
- `probes/probe-r18-real-host-rc5.mjs`：真实 rc.5 宿主探针（sha256 `96755c8a…`；`--dsh-install`、`--runner`、`--out` 参数化，无本机绝对路径）。
