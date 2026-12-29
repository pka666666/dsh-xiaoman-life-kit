# 小满 R3 P1 Windows 验收最终交接（2026-12-29，最新，覆盖旧段“staging 未执行”）

> 本段是最新实际验收结果，位于文首；其下所有旧段保留为历史，其中“真实 DSH staging 仍未执行 / 真实宿主待跑 / CI 覆盖某旧 head”等描述不再代表当前状态。本轮只在独立验收仓库 `r3-acceptance\repo` 的本地测试分支工作；未触碰生产、main、远端或其它 lane，未 push、未开 PR、未部署，未更新生产 `XIAOMAN_FEATURES.md`。

## 结论

- 验收日期窗口：2026-12-29 08:50–09:30（Asia/Shanghai；文档与最终复核随后完成）。完整报告：`docs/R3_WINDOWS_STAGING_ACCEPTANCE.md`（2026-12-29 集成最终版，含 66 项逐项表、命令退出码、缺陷根因、三类证据独立统计、风险）。
- **已实现的 QQ `/task` slice：通过其隔离真实宿主与受控/离线验收。** 真实 Windows DSH 0.3.0-rc.5 官方 `stage_cli.py` exit0 且集成后多次复跑稳定（真实 ToolsService guard、AgentRegistry/AgentLoop/ChatBridge/Jobs、两次独立 CLI、身份记忆跨进程 `duplicateOnEntry=false→true`、释放一致）；A/B 受控宿主 23/23 PASS；真实 Windows 工具 C 10/10 PASS；F 修复后 11/11；G 7/7（合成 usage/微基准）。
- **完整 P1 exit criteria：未满足。** 真实 Windows `apply_patch` 的 **D04/D07 仍 FAIL**（上游 DSH `dsh-tools` pipeline 在 aborted 时丢失部分完成报告：首文件已落盘却只向调用方报 `Error: tool call aborted`，无 value/cancelled/operations/affectedPaths）；**E01–E08 全部 BLOCKED**（隔离 CUA helper `NATIVE_IO`，未做任何窗口/输入实测）；真实 QQ/NapCat/模型/供应商计费/配置热重载未端到端；验收分支无直接 CI。
- **P2：保守判断不具备直接进入完整 P2 的条件。** P2 要统一外部副作用的幂等/执行/回执/取消，D04/D07 正落在“部分副作用已发生但回执不可信”，须先有上游修复+回归或可验证的宿主层补偿/限制；E 的 CUA 实机路径也未建立。阻断解除前仅适合做不依赖 P2 副作用/CUA/真实账号通知的独立任务（文档、审计、观测离线补齐、上游修复设计与测试）。
- **生产部署：否。** D04/D07 是真实数据完整性风险；E 未实机；真实账号/模型/网络未验；分支仅本地未 push/PR/合并、无直接 CI、未做生产备份/回滚/灰度；生产保持预检前状态。

## 实际测试代码、最终 HEAD 与提交列表

- 开发分支最新 SHA（预检时测试分支本地/远端一致）：`b01d00daa2de1be1e9d4ce20bf9da23eb800e874`，开发/测试分支 `codex/xiaoman-r3-unified-20261229`；**PR 目标分支：`codex/xiaoman-r3-unified-20261229`**。
- 验收（测试）分支：`codex/r3-p1-windows-acceptance-20261229`（仅本地测试分支，未 push）。
- 测试代码基线：**`2e16f2679f2cff07e52a468cf44aeed4dffff9dd`**。相对 `b01d00d` 的 7 个本地集成提交（自下而上）：
  1. `310ac8f4adbfe6db1e134f7c0f9df0f629c437e9` fix(staging): align task-agent host probe with bridge handle contract（探针对象/过期期望修复）
  2. `b445e76a36ecf4702450411bc668968e72f80f5a` fix(p1): keep timed-out tasks failed and fail closed on guard validator errors（A12/D1 + B03/D2，重生成 OneBot 补丁）
  3. `8d58eb8b6bb628cd524b624eb1defae94667e2dd` fix(scripts): skip linked-worktree .git pointer in privacy scan
  4. `07bc2cb846c19d0b50e8ec3a2d3f95463a23363e` test(p1): cover A/B runtime-context and task-lifecycle acceptance
  5. `d82e51f54ca8a704b1fbe425357d98f17659c5c5` fix(qq): fence task notifications by originating account（FG-D1；OneBot overlay 重生成）
  6. `e0d893905c089d0dc7729315180da8082d05e6f2` fix(privacy-scan): skip .git pointer files in linked worktrees（统一实现+两套回归）
  7. `2e16f2679f2cff07e52a468cf44aeed4dffff9dd` test(acceptance): add isolated Windows host probes for CDE cancellation and side effects
- 本轮验收追加、仅测试脚本/文档的本地提交：
  8. `94c61a1e2780f78c351ef425dc98714a7c519e98` fix(acceptance): locate r3 root from CDE probe script in repo and lane layouts（`scripts/run-cde-acceptance.mjs` 基于脚本自身位置向上找 r3-acceptance root，兼容 `lanes/<lane>/scripts` 与 `repo/scripts`；`scripts/verify-cde-runtime.mjs` C03 静态备注按实测标签更新；不改产品 overlay/shared/patches）
  9. `315cf670c332ba88e8bdbfc01ec23ff16f7c5080` docs(acceptance): add R3 P1 Windows staging acceptance final report
  10. 本交接段所在的文档提交（`docs(handoff): record final R3 P1 Windows acceptance results`）。
- **最终 HEAD：即包含本段的最新文档提交（分支 HEAD，`git log -1` / 最终汇报给出完整 SHA）**；相对 `b01d00d` 共 10 个本地提交。产品代码基线为 `2e16f267` + `94c61a1`（后者仅改验收探针），`315cf67` 与其后仅改 docs。工作树 clean、未 push。

## 最终测试与退出码（原始日志在 `r3-acceptance\artifacts\logs`）

| 项 | 最终实测（均 Asia/Shanghai 2026-12-29） |
|---|---|
| 官方真实宿主 staging（真实 DSH Desktop/runtime 0.3.0-rc.5，隔离合成模型/账号） | `python scripts/staging/stage_cli.py`：**exit0**。预检未修探针 exit1（`verify-task-agent-host.mjs:150` TypeError）→ 修复 `310ac8f` 后 3 轮 exit0（4067/4057/4062 ms）。集成 `2e16f267` 测试 exit0 记录 3.5228 s（测试日志 `stage_cli-20261229-091350-integrated.stdout.log`）；最终代码 `94c61a1` 复核 exit0 4048 ms（测试日志 `stage_cli-20261229-091809-final.stdout.log`，stdout 2429 B/stderr 0）。每次两行 `STAGE_READY`：`duplicateOnEntry=false→true`、`duplicate=true`、`effects=83/released=83`、`errors=[]`、`tools=45 routes=3 handlers=4 prompts=7 memoryContracts=3`；`task-guard-host` 7 calls/4 executions/3 denied；`task-agent-host` 3 agents/8 calls/3 allowed/5 denied/2 invalid origins/1 in-flight policy cancel zero commits/1 Agent-owned job killed+awaited/cleanup passed；overlay 78/78。预检 MinGit 2.56.1 三次 `git apply` exit1 属工具兼容问题，实际通过使用 Codex Git 2.56.0.windows.4；复跑需固定该 Git。 |
| `node scripts/check-all.mjs` | 预检 clone 基线 exit0、syntax128/34 文件 **210/210**；AB 修复后 exit0、syntax131/36 文件 **235/235**；FG 修复后 **233/233** 但 lane 隐私仅 `.git` 指针命中 exit1；集成 `2e16f267` exit0、syntax135/**38 文件 259/259**、privacy174。最终代码 `94c61a1` exit0 12,132 ms 测试日志 `check-all-final-20261229-091740.stdout.log`（259/259、privacy174）。加入本报告 `315cf67` 后复核 exit0 测试日志 **`check-all-final-20261229-092138.stdout.log`**：syntax135、privacy **175** 文本文件通过、**38 文件 259/259 pass / 0 fail / 0 cancelled / 0 skipped / 0 todo**、stderr 0。全部门禁通过。 |
| `node scripts/verify-patch-apply.mjs --local-archives <r3-acceptance\upstream-downloads>` | 预检、AB/FG lane、集成、最终均 **exit0**；Life 2.8.7 **50** 文件、OneBot 0.12.1 **28** 文件逐字节 LF 归一一致；memory runtime passed；rebind 1/1。最终代码 `94c61a1` 测试日志 `verify-patch-apply-final-20261229-091754.stdout.log`；加入本报告后复核 exit0 1012 ms 测试日志 `verify-patch-apply-final-20261229-092150.stdout.log`。集成后 OneBot 独立 overlay-sync 已并入重生成的 `patches/dsh-onebot-qq.patch` 并被生成器删除。 |
| `node scripts/run-cde-acceptance.mjs`（真实 Windows 工具 C/D） | lane 原始 cde 最终 exit1（仅 D04/D07 FAIL）。集成 `2e16f267` 上未修路径 exit1：`upstream copy not found: ...\default-workspace\upstream\onebot-0.12.1\package`，未创建 scratch（`artifacts\logs\cde-final-integrated-prefix-path-error.log`）。`94c61a1` 修复后最终集成测试重跑 `--run-id cde-final-integrated-20261229-091621`：**exit1 仅因 D04/D07**，40,427 ms，C 子进程 exit0 **C01–C10 全 PASS**，D 子进程 exit1 **D01/D02/D03/D05/D06 PASS、D04/D07 FAIL**，`scratchRemoved=true residual=0`、`forcedKilledOwnProbe=[]`、`finalResidual=[]`；stderr 0 B。日志目录 `artifacts\logs\cde-final-integrated-20261229-091621\`（`summary-C.json`、`summary-D.json`、`run-summary.json`、`events-*.jsonl`、`environment.json`、`preserved-*`）。首次集成重跑 `...-091524` 结果相同（对照复现）。 |
| 集成后 CDE 与 lane 差异 | C01–C10 仍全部 PASS，D04/D07 仍 FAIL，E 仍 BLOCKED；**唯一行为变化**：C03 的终态标签因合并 D2/B03 修复从 lane 基线 `cancelled` 变为 `failed`、error `后台任务超时（3.5s）；已请求取消`；进程仍在 deadline 后约 12ms 全部退出、心跳冻结，故 C03 仍 PASS。C03 探针备注已同步更正。未发现 AB/FG 集成引入的新 CDE 缺陷。 |
| `node scripts/verify-cde-runtime.mjs` E 隔离尝试 | lane 已做；E01–E08 **8 BLOCKED**。原生 `dsh-cua`/`dsh-cua-windows` 0.3.0-rc.5 包与 helper 存在、raw provider 可挂载且 `cua` 工具可见，但真实 `getCapabilities`/`listApps` 均返回 `NATIVE_IO: Writing a helper request failed`；未发送任何鼠标/键盘/截图/窗口激活请求，生产 helper 未触碰。本次集成重跑只执行 C,D，E 保持 BLOCKED，未用模拟补位。 |

### 逐项计数（严格 PASS/FAIL/BLOCKED/NOT RUN；详表见报告 §3）

| 模块 | 结果 |
|---|---|
| A RuntimeContext/权限 A01–A12 | **12/12 PASS**（受控宿主：真实模块+确定性 fake host/model；修复后 A12 通过） |
| B 生命周期/清理 B01–B11 | **11/11 PASS**（受控宿主；B03 修复后通过；B06 仅离线 stop/恢复，真实配置热重载 NOT RUN；B11 有集成真实宿主 cleanup passed 旁证） |
| C 真实 Windows shell/Job C01–C10 | **10/10 PASS**（真实安装版 DSH 工具+真实 powershell/node 进程树；合成 LLM/QQ stub） |
| D 真实 Windows 文件副作用 D01–D07 | **5 PASS / 2 FAIL**：D04 FAIL（部分提交后取消，a 已改 b 未改，无回滚，但外层只报泛化 `tool call aborted`、`value=null`、无 operations/affectedPaths）；D07 FAIL（同一根因：报告与实际磁盘不一致） |
| E DSH CUA E01–E08 | **8 BLOCKED**（NATIVE_IO，未到窗口/输入阶段） |
| F 通知/异常恢复/账号围栏 F01–F11 | **11/11 PASS（修复后）**（真实模块+合成 transport+真实临时 tasks.json/子进程；修复前 F06a/b、F11a/b/c 失败；非真实 QQ/WS） |
| G Token/性能 G01–G07 | **7/7 PASS**（真实观测模块+**全部合成 usage**；G07 本机微基准观察性：空函数中位 4.263 ns/op，guard 中位 354.557 ns/op，约 +0.35 µs/次，模型调用 0；不是实盘计费/端到端耗时） |
| **合计** | **66 项：56 PASS / 2 FAIL / 8 BLOCKED / 0 NOT RUN**。PASS 数跨证据等级，**不等于 56 项真实宿主端到端通过**。 |

### 本轮修复前后（详见报告 §4）

- **D1（A12）**：`task-profile.js` guard 调校验器无 try/catch，异常从 500ms `checkAuthority` 逸出。`b445e76` 捕获并 fail-closed（异常/缺失/畸形返回均拒）。前：A 探针 11 PASS/1 FAIL，`Error: validator unavailable`；后：A/B 新探针 24/24 PASS。
- **D2（B03）**：runner 超时分支被 bridge handle 设置的 `cancelRequested` 误分人工取消。`b445e76` 用 `timeoutRequested !== true` 区分。前：B03 实际 `cancelled`；后：`failed` + 超时文案，通知 `超时`，Agent cancel/dispose 各 1、无残留。集成交叉：C03 标签同步由 `cancelled` 变 `failed`，仍 PASS。
- **D3（工具链）**：隐私扫描只跳过 `.git` 目录，worktree `.git` 指针文件命中本机路径。AB `8d58eb8` 与 CDE `e0d8939` 等价修复合并统一（先 symlink fail-closed 再按 `SKIP_DIRS`）。前：210/210 测试通过但 check-all exit1；后：最终 259/259、隐私 174→175 文件通过、exit0。
- **FG-D1（高）**：任务记录无 `accountId`、通知 `canNotify` 只看 connected、outbound 提交点无复核，导致切号下 F06/F11 泄漏/误报。`d82e51f`（6 文件，重生成 OneBot 补丁）：任务持久化 accountId；账号不符时状态/列表隐藏、排队取消、admission/事件/idle 拒绝、通知 claim 前/持久化后/发送前/发送后复核，切号后保持 outcome-unknown；outbound `assertExpectedAccount` 在 enqueue 与每次 `send_msg` 前核 `ctx.selfId()`。前：14 探针 9 PASS/5 FAIL；后：F16+G7=23/23 PASS。边界：真实 WS/模型未跑；身份只靠 `connection.selfId`，非 socket 对象/durable generation；同账号重连/恢复仍可恰好补发一次（F10b）；旧无 accountId 任务 fail-closed 不补发，生产迁移未测。
- **r3-stage 探针**：`b.agent.id` 把 `ReactLoopAgent` 当 handle，裸 Agent 无 dispose，过期 executed 期望。`310ac8f` 改 `b.id`、走 `handles[1].cancel/dispose`、期望 `[a,b]`、新增只加严断言；不改产品/门禁。前：stage exit1 TypeError 约 2s；后：连续 3 轮 + 集成 + 最终复核均 exit0（每轮两 STAGE_READY/effects83/released83）。
- **CDE 探针路径**：`R3=resolve(LANE,'..','..')` 在 repo 布局算到 default-workspace 上层。`94c61a1` 从脚本位置向上找含 `upstream/onebot-0.12.1/package`+`artifacts` 的祖先；兼容 lane 与 repo。前：exit1 找不到 upstream，无 scratch；后：集成真实重跑 C 全 PASS、D 仅 D04/D07 FAIL、scratch 清理/残留 0。C03 备注同步。
- **D04/D07（未修上游，保持 FAIL）**：`dsh-tool-fs` 的 `commitPatch` 顺序提交无回滚，首文件完成后 `fs/observed` 回调取消，内层返回 `cancelled=true` 与 completed/skipped（render 本可告知 `Patch stopped after 1 of 2 operations`）；但 `dsh-tools` 的 `pipeline.ts::dispatchToolBody` 在 signal 已 aborted 时用 `toolAbortedResult(prior)` 替换正常返回，只留 additionalContexts，丢 value/content/meta，统一 `Error: tool call aborted`。首选修复上游保留部分结果或以 typed Partial/OutcomeUnknown 透传；临时可让 apply_patch 抛带 render 的 `HarnessError(PATCH_PARTIAL)`；宿主层不得把未知写成未执行/已回滚。**本验收分支未改 `D:\AI\resources\app\dsh\node_modules` 或任何上游源码，不把建议算修复。**

## 真实宿主 / 离线 / GitHub CI 分开看

- **真实宿主直接**：官方 `stage_cli.py`（真实 DSH runtime，但模型/账号为隔离合成，不是真实 QQ/模型）exit0；C/D 真实 Windows 工具 C 10/10 PASS、D 5 PASS/2 FAIL；E 尝试 BLOCKED。真实宿主不包含 F/G 的实际账号/模型/费用。A/B 的 23/23 是受控宿主，但集成后真实 `stage_cli` 的 guard/撤权/Job kill/cleanup 是其交集旁证。
- **模拟/离线/受控**：A/B 24 新测试（含桥停止订阅）全过；F 16 个相关探针 + G 7 =23/23；G 全合成 usage/微基准；`check-all` 38 文件 259/259 全离线，仅离线门禁与静态语法，CDE 探针只被语法检查不被 check-all 执行。
- **GitHub Actions（预检 API 快照，非新 CI）**：#489（测试运行 id `52419975972`，`pull_request`，completed/success）实际 head 是父提交 `9d441a28ace98e575f69d2bafdf111617acea9c4`，不是 `b01d00d`；对 `b01d00d` 的 check-runs `total_count=0`、combined status 0；验收分支全部提交仅本地、未 push/PR，**没有任何直接 CI 结果，待主代理推送后以真实 HEAD 复核**。不得把 #489 或旧 head 成功写成验收分支 CI 绿。

## 未完成、风险与后续优先

1. **最高优先——D04/D07 上游修复**：在固定 DSH 0.3.0-rc.5+ 版本让 cancelled/partial patch 报告可达调用方并加自动化回归（正常未取消 patch 也必须过）；在此之前任何会调用真实 `apply_patch` 的写入都按“结果未知、可能部分应用”处理，不宣称 P1 完整通过、不进生产。
2. **E CUA**：在可信隔离桌面让同版本 helper 完成 handshake，排查 NATIVE_IO，随后用无害测试窗口重跑 E01–E08；不要触碰生产 helper、不要用模拟补位。
3. **CI/合并测试流程**：主代理 push 验收测试分支、对 `codex/xiaoman-r3-unified-20261229` 开/更新 PR，核对最终推送 HEAD 的 Windows CI（非父提交）后再决定合并；README/复跑说明固定 Git 2.56.0 或修 MinGit，避免 staging `git apply` exit128 重现。
4. **P1 剩余真实边界**：真实 QQ/NapCat reverse/forward WS 重连与切号时序、真实配置热重载（B06 仅离线）、旧 socket 迟到 message 帧可能进 `onFrame`（仅代码观察未修）、selfId 账号身份竞态/durable 代际、遗留无 accountId pending 迁移、真实模型/供应商 usage 与迟到计费、24–48h 观测窗口、全模型入口覆盖、CUA 实机均未验。
5. **范围提醒**：RuntimeContext 仅 QQ `/task` per-Agent slice，`turn=null`，accountGeneration 仅进程内，未覆盖 Life/B站/父子上下文/所有 privileged boundaries；guard 仅阻止新 dispatch，合作取消不能撤销已发生动作。G 全是合成 usage，不是真实费用；G07 仅本机微基准。生产 `XIAOMAN_FEATURES.md` 未改，未部署。

---

# 小满开发交接 · 2026-12-29 07:57 北京时间

## 接手方式

使用本交接文档所在的 GitHub 分支。基于 PR #13 的 8a70630，已含本地 390ae5b、合并 7355d3b、683621b、983c23e 和 629c124 的内容。GitHub 采用快照提交，提交号不同，以文件树一致为准。不再从旧 PR 或 main 直接开发。同一机器上的 kit 工作区分支 integration/r3-unified 有完整分步历史。先比对树和 git status，再新建独立开发分支，避免覆盖别的会话。

本次开发已暂停交接，无后台续接任务。未合并 main，未部署生产。用户优先架构、部件优化和真实费用测量，真人感后置。不降低模型或削减自主生活。允许并行开发，指定每份文件唯一写入人，补丁由主代理集中生成。

## 验收与限制

- 上游 R3 的本地私密记忆与配置修复已合入。原验收证据见 P0_HOST_RUNTIME_ACCEPTANCE_REPORT_R3_20261229.md。合并版未完整重跑原报告所有 A/B 场景。
- Windows Node 24 本地 check-all 31 个文件、191 通过、零失败跳过。发行包 Life 2.8.7 的 50 个与 OneBot 0.12.1 的 28 个文件一致。未把本地结果当作远程 CI。
- 真实 DSH 0.3.0-rc.5 AgentRegistry、AgentLoop、ChatBridge 与原生工具分发，5 个 Agent 共 8 次调用，2 成功、5 拒绝、1 自动撤权取消，长工具未提交。另有原生分发 7 次和两次独立 CLI 启动测试。使用离线模型、模拟策略和测试工具，不连接真实账号。见 TASK_AGENT_HOST.md 和 ../scripts/staging/README.md。
- 任务开始前固定来源，工具调用时复核，运行时每 500 毫秒检查。合作取消存在检测延迟，不能撤销已经执行的动作。任务截断不报成功，未确认送达不盲目重发。旧会话迟到消息与记忆写入受隔离。失效的本地读取诊断收尾为 blocked，不误报平台送达。
- 记忆和互动的单次宿主调用已接通 usage 回调和账号分区日志，缺失计数留空，重复快照不累加。未改推理、调度、提示词或自主频率。当前未覆盖全部入口、宿主内部重试及真实费用。TOKEN_COST_OBSERVABILITY_PLAN.md 的部分现状描述已过时。

## 下一批执行清单

1. 先在新分支复跑 node scripts/check-all.mjs 和 node scripts/verify-patch-apply.mjs。可用 --local-archives 指定可信 tgz 所在目录。按 scripts/staging/README.md 运行隔离验收，记录版本与失败项。禁止复用生产数据。更新 overlay 后先预览 scripts/update-life-sections.mjs 再 --write，同时核对 Life overlay-sync 层。
2. P1 收尾。复测真实配置热更新是否使 guard 立即取得最新管理员名单、账号重新登录和同 ID 新 generation。核对轮询与任务超时竞态，检查非合作工具提交前最后一次权限判断。补通知在账号切换、断线和发送中崩溃场景，明确送达未知不重发。补联想令牌五分钟到期前后测试。
3. 成本观测。用真实 SDK 离线流穿过 index.js 到 journal 验证成功、取消、缺失和账号切换。补每次尝试 ID、调用关联、重试拆分、普通 QQ 和视觉覆盖。禁记正文及凭据。获准采样后收集 24–48 小时，区分开发、日常和自主任务，核实价格后再归因。不能用缓存占比直接折算费用。
4. P2 将统一授权、幂等、执行、回执、取消接入外部副作用入口。P3 梳理认知与行为职责。P4 先以模拟调度器复测暂停日常样例，原 58.292 秒、16 轮、27 次工具。保留备份与核验，减少重复检索和文档编辑。不得操作真实计划任务。
5. 后续按 ARCHITECTURE_ROADMAP.md 的 P5–P9 推进生命周期、人格成长、记忆、恢复和能力扩展。每批小提交、同步交接和验收证据。上线前备份、核对生产差异和回滚方案，未经用户安排不发布生产。


## 本轮接续进展（2026-12-29）

- 已复核指定分支 HEAD 与 PR #13 基线：指定分支从 PR #13 head `8a70630` 建立，未修改 main，也未修改 PR #13 原 head 分支。
- P1 新发现：原 guard 仅比较 QQ `self_id`，无法识别同一账号的 reverse WebSocket 替换；替换时 `connectedFlag` 可保持 true，状态回调不会必然产生新的 true 边沿。
- 已在 /task 创建时捕获当前 `connection.socket` 对象，并在每次 Agent 工具 dispatch 时校验仍是同一连接对象；缺失/变化/读取异常均 fail closed。
- 已新增纯 guard 与 bridge 集成回归，覆盖 self_id 不变但 socket 已替换的场景。
- 已同步修改 OneBot overlay 和 `patches/dsh-onebot-qq.patch`，未改变上游安装文件的归属方式。
- 新增 `docs/P1_TRANSPORT_GENERATION_GUARD_20261229.md`；更新架构路线中的 P1 状态。
- 修正 `TOKEN_COST_OBSERVABILITY_PLAN.md` 过时描述：Life Host usage chunk、schemaVersion 2 账号分区 journal 与相应离线测试已存在；仍缺 provider 内部重试拆分、QQ foreground 完整覆盖、稳定 attempt/call correlation、完整价格表和观测窗口。
- 增量 Draft PR #15 已建立，Windows Node 24 CI 对提交 `4a43408` 验收成功：124 个文件语法检查、4/4 门禁、195/195 离线测试、隐私扫描、Life 50 文件与 QQ 28 文件 patch/overlay 逐字节一致、native ESM memory runtime integration 全部通过。真实 DSH staging 尚未执行。


## RuntimeContextV1 首轮实现（2026-12-29）

- 新增 `shared/runtime-context.mjs`：可信工厂、深冻结的 V1 上下文、actor-source/channel/conversation 一致性检查、身份预期校验及合法 lifecycle transition。
- `OneBotConnection.accountGeneration` 进程内单调递增：forward socket bind、reverse attach/replacement、当前 socket close、stop 时递增；旧 socket 的迟到 close 不会污染新代际。
- QQ `/task` 在 `launchTaskAgent` 捕获 bot ID、socket 对象、accountGeneration（均在异步 preset resolve 前），构造 QQ-private RuntimeContext，绑定准确 Agent Session、task ID、创建时间和 deadline。
- Agent 工具 guard 每次 dispatch 校验 RuntimeContext、当前 accountGeneration、socket 引用、self_id、adminUsers、task lifecycle、Agent Session、取消和 deadline。
- AsyncTaskRunner 的 Session event ingestion 只接收匹配当前内存 RuntimeContext 的事件；task terminalization 更新上下文 lifecycle snapshot。RuntimeContext 不作为重启后的授权依据，running task 仍不 replay。
- `install-overlay.mjs` 安装 `shared/runtime-context.mjs`；`verify-patch-apply.mjs` 的临时 OneBot 包目录已调整为真实 DSH 层级，以便相对路径能正确解析 `<DSH_HOME>/shared/`。
- 新增纯 RuntimeContext 测试、真实 OneBotConnection socket generation 测试、bridge/guard 集成测试；OneBot 改动通过 `dsh-onebot-qq-overlay-sync.patch` 增量交付，原始上游版本基线未改变。

### 仍待验证/实现

- 目前只有 QQ OneBot transport generation，进程重启后计数从新实例重新开始；尚不是 Life/Bilibili 共用的 durable accountGeneration。
- `/task` 尚未传入经过验证的入站 message/turn ID，RuntimeContext.turn 暂为 null。
- 尚未把 RuntimeContext 推广到 Life 主 Session、Bilibili 登录绑定、子 Agent/continuation、模型 usage 与所有外部副作用入口。
- 工具 guard 只阻止新的 dispatch；已经开始的 shell/文件/桌面副作用仍依赖具体工具合作取消和最终提交点复核。
- GitHub Windows CI 必须以包含最新 overlay-sync patch 的最终提交通过；随后仍需在隔离 Windows DSH 0.3.0-rc.5 staging 执行真实 AgentRegistry/AgentLoop 测试。CI 不等于 staging。


## RuntimeContextV1 Windows CI 结果（最新，2026-12-29）

最新发行补丁同步提交 `372ed003e6ca26743af477a5cb6f22a523d9e07c` 已通过 Windows Node 24 GitHub Actions：

- 127 个 JS/MJS 文件语法检查通过；
- `check-all` 4/4 门禁通过；
- 201/201 离线测试通过，0 failed / 0 skipped；
- 隐私扫描通过；
- Life 2.8.7 补丁应用成功，50 个 overlay 文件逐字节 LF 归一一致；
- OneBot 0.12.1 主补丁 + overlay-sync 应用成功，28 个 overlay 文件逐字节 LF 归一一致；
- native ESM memory runtime integration 与 cross-session rebind integration 通过。

此证据仅覆盖 Windows CI、离线行为与发行补丁一致性。真实 DSH 0.3.0-rc.5 staging 仍 NOT RUN；生产未部署。PR #15 保持 Draft，等待后续完整 RuntimeContext/副作用取消审计与隔离宿主验收。


## RuntimeContextV1 生命周期与真实宿主探针更新（2026-12-29）

- RuntimeContext lifecycle 现在由 `AsyncTaskRunner` 注入共享 transition helper 管理：用户取消、超时、stop、Agent 创建期间撤权进入 `cancelling`；完成/失败/取消进入对应终态。Bridge 的 500ms 权限监测在运行中撤权时也同步转入 `cancelling`。
- 工具 guard 先检查 execution signal、宿主停止、task 当前状态/取消，再验证 RuntimeContext 的 `running` lifecycle，确保取消反馈优先且新 dispatch 被拒绝。
- 新增 runner 生命周期测试，覆盖 `running -> cancelling -> cancelled`；bridge 集成测试覆盖 live revoke/bot change/idle-before-poll 的 context transition。
- QQ task origin 在 Agent 创建前强制校验 `ownerId` 为数字 QQ ID 且 `chatId === private:<ownerId>`；RuntimeContext factory 同时约束 QQ private/group 的 conversation ID 形状。群聊与 owner/chat 不一致不再创建 Agent。
- 更新 `verify-task-agent-host.mjs` 与 `verify-task-guard-host.mjs`，两者都能提供 RuntimeContext；高层宿主探针覆盖账号代际变化、同账号 socket 替换、invalid origin pre-create rejection 和在途撤权。
- `scripts/staging/stage_cli.py` 已自动运行两份宿主探针，再执行隔离 DSH CLI 的两次进程重启验收。该脚本仍需本机的 `XIAOMAN_UPSTREAM` 原版 npm 解包目录和 `DSH_RUNTIME_DIR`。

### 最新 Windows CI 证据

最新提交 `e7732bfc1b15487dce1dd1ed0938aac66c571b8b` 的 Windows Node 24 CI 成功：128 个 JS/MJS 文件语法检查、4/4 `check-all` 门禁、203/203 离线测试（34 个测试文件，0 failed / 0 skipped）、隐私扫描、Life 2.8.7 发行补丁应用与 50 文件逐字节 LF 归一一致、OneBot 0.12.1 主补丁 + overlay-sync 应用与 28 文件逐字节 LF 归一一致、native ESM memory runtime integration、cross-session rebind integration 全部通过。

真实 Windows DSH 0.3.0-rc.5 staging 尚未执行，生产未部署。下一步不是继续扩展抽象，而是运行 `python scripts/staging/stage_cli.py` 验证真实 AgentRegistry/AgentLoop、DSH ToolsService guard、Agent cancel 与两次独立 CLI 进程。执行说明见 `scripts/staging/README.md`。


## RuntimeContext 可信快照补强

共享模块新增进程内 WeakSet 签发记录；普通复制、JSON 反序列化或自行冻结的对象不再通过 live context validator。合法生命周期转换会签发新快照。新增 sessionGeneration 预期校验及两项回归。此机制不替代调用方授权，不防御已能执行任意宿主代码的攻击者，也不提供跨进程授权。尚未将 sessionGeneration 接入所有调用方。新增测试待 CI；真实宿主 staging 仍未执行。代码提交 `05dfc55`，测试提交 `d13ce0d`。


## 生命周期快照失效补强

上一批可信签发代码及新增测试所在完整提交 `0c4b4ae` 的 Windows CI 已成功。本轮发现合法转换后旧快照仍在签发集合内，可能被再次验证或派生不同终态。共享模块现于成功转换后撤销旧快照的 live 验证资格，旧字段仍可供诊断读取。新增回归覆盖 running -> cancelling -> cancelled 与禁止旧快照分叉。代码 `50be7c0`，测试 `22b4f43`，本轮 CI 待确认。QQ task 每次创建独立 Session，当前 generation 固定为 1；不能将其误报为通用 Session 重绑定代际。真实宿主 staging 和在途副作用验收仍待执行。


## QQ 任务事件接收授权

事件入口已检查当前管理员、取消、撤权、停止状态。生产 Bridge 额外注入共享 RuntimeContext 验证器，检查可信签发、当前账号及 transport generation、独立 Session 与 task 绑定；验证异常或拒绝均不写入任务事件数据。独立 runner 测试适配器保留可选注入。上一批提交 `381b8ad` 的 CI 成功；本批代码、发行补丁及新增回归尚待 CI。事件过滤不代表完整费用观测，撤权后迟到 usage 应在独立诊断路径归档，不能恢复业务授权。真实宿主 staging 未运行。


## P1 RuntimeContext 与工具取消最新状态（2026-12-29，覆盖此前较早 CI 计数）

- RuntimeContextV1 现在使用进程内 WeakSet 记录可信签发对象；复制、JSON 反序列化或手工冻结对象不再通过 live validator。合法 lifecycle transition 会撤销旧快照的 live 验证资格，避免旧 running 快照分叉出不同终态。
- QQ `/task` 的 dispatch guard 和 Session event ingestion 都使用共享 validator。事件入口重新验证当前 adminUsers、当前 bot account、当前 OneBot accountGeneration、独立 Session generation、task ID、lifecycle 和可信签发；验证异常/拒绝时不更新任务统计、输出或 usage。
- 任务生命周期通过共享 transition helper 更新：user cancel、timeout、stop、live authority revoke -> cancelling -> terminal。取消检查优先于 stale lifecycle 错误，拒绝新的工具 dispatch。
- DSH 0.3.0-rc.5 的 run_in_background 使用 Agent-owned JobRegistry；小满现在在 user cancel/timeout/stop/authority revoke 时先只 kill 当前 Agent owner 的 running jobs，排除 foreign/unowned/stopping jobs，再取消 Agent。Agent dispose 的 JobRegistry owner cleanup 仍负责最终 await。
- 更新 DSH host probe：加载 dsh-jobs-local 与 dsh-tool-jobs，为 Agent 创建合成后台 Job，验证取消信号到达且 Job wait 到 killed；不执行真实 shell 命令。FS/CUA/Bash 的固定版本源代码审计见 `docs/P1_TOOL_CANCELLATION_AUDIT_20261229.md`。
- QQ 私聊来源在 Agent 创建前校验 ownerId/chatId 一致；不匹配或群聊不创建 Agent。

### 最新 Windows Node 24 CI

PR #15 最新 head `3632a430b121a38e0062d6d01297b0f715a86925` 已通过 Windows Node 24 CI：128 个 JS/MJS 文件语法检查；4/4 check-all 门禁；210/210 离线测试（34 个测试文件，0 failed / 0 skipped）；隐私扫描；Life 2.8.7 发行补丁应用及 50 个文件逐字节 LF 归一一致；OneBot 0.12.1 主补丁 + overlay-sync 应用及 28 个文件逐字节 LF 归一一致；native ESM memory runtime integration 与 cross-session rebind integration 通过。

真实 Windows DSH 0.3.0-rc.5 staging 仍未执行。CI 没有启动真实 DSH Desktop、没有使用生产账号，也没有验证 Windows shell 进程树/真实文件 provider/CUA 设备的中途取消。下一步由本机运行 `python scripts/staging/stage_cli.py`，需要可信原版 npm 解包目录和 DSH_RUNTIME_DIR；执行步骤见 `scripts/staging/README.md`。


### 最终文档快照 CI 确认

包含本次工具取消审计、staging 说明和架构路线更新的 PR head `3c8c2f175e3c61ba6673a15e2dd5b2d76d69d22b` 也已通过 Windows Node 24 CI。测试/补丁指标与上一节相同；因此最新 handoff 与代码快照均有 CI 证据。真实 DSH 本机 staging 仍待执行。


### PR 16 review and integration
- Reviewed Windows acceptance report and product diffs; exact head `42f4861ec6c1f0309d7adbb4f3b51b3c5035d834` Windows CI success. Merged into R3 at `cd6a136d9524f3b22e815b309c1af81338619b6b`, not main.
- Added account fence at forward dispatch, preserved send options for stickers, prohibited account-bound sends from entering unscoped reconnect queue; synchronized release patch and added two regression tests. No real QQ send performed.
- Two earlier CI runs failed on second same-second memory backup; diagnostic assertion added, subsequent two heads passed. Root cause remains unknown; do not classify as fixed.
- P1 remains open: D04/D07 partial patch result lost by upstream pipeline; E01–E08 native helper NATIVE_IO; real QQ/provider and remaining RuntimeContext boundaries not accepted. No production deployment.


## P1 upstream cancellation contract follow-up (2026-12-29)

- Source rechecked at deepseek-ai/deepseek-harness tag dsh-v0.3.0-rc.5: packages/core/tools/src/pipeline.ts blob ee7afdb3706bd5eb336fe0fe16ed10cdaadd895c. dispatchToolBody validates and renders the returned value, then toolAbortedResult(result) discards value, content and meta when the fused signal is aborted. complete() can also supersede a successful post-execute result on caller cancellation. Both paths must be covered; changing only dispatchToolBody is insufficient.
- packages/fs/tool-fs/src/apply-patch.ts explicitly documents ordered writes without rollback and re-reading affected files before retry. Preserve that contract. Do not globally convert cancelled calls to success or bypass guards. Preserve validated partial evidence separately from success, distinguish before-dispatch cancellation from started/unknown outcome, and never automatically retry an uncertain mutation. Review normalization, materialization, post-execute policy and final observers before selecting the upstream result schema; policy-blocked content must not leak.
- Required regression matrix: cancellation before body (no writes), cancellation after first of two writes (first committed, second absent, partial evidence survives), cancellation during uncertain provider commit (unknown, no blind retry), cancellation during post-execute, wrapper signal cancellation, policy block, normal success, and invalid output. D04/D07 remain FAIL until real isolated Windows provider acceptance. E01–E08 remain BLOCKED. No new executable code or tests in this documentation-only change; no production deployment. Continue independent offline transport and usage work while upstream fix is pending.


## 2026-12-29 continuation — cost-observability work queue

- Updated `docs/TOKEN_COST_OBSERVABILITY_PLAN.md` with an offline-only implementation batch: stable invocation/attempt identity only where the provider boundary proves it, concurrent journal/rotation/account-generation tests, source-semantic audit of QQ usage, and an explicit evidence-level matrix.
- Hard constraints reiterated: no changes to model route/reasoning effort/prompts/autonomy cadence/personality/memory depth; no fabricated per-attempt rows from cumulative snapshots; no missing-to-zero coercion; no prompt/reply/tool-argument/credential logging; no live 24–48h collection without explicit authorization.
- This batch is currently a measurement plan, not code implementation. The current GitHub integration can fetch known paths and update text files but did not expose repository directory listing or a usable code-search index for locating the usage implementation. Avoid speculative source-path edits. Next safe action: recover exact source paths from the repo's own imports/CI scripts or an attached working tree, then inspect DSH 0.3.0-rc.5 usage semantics before coding.
- No functional code, tests, deployment or main-branch changes in this continuation. Keep provider retry coverage and QQ per-attempt semantics marked unknown until source evidence exists.


## Pinned DSH usage-source audit result (2026-12-29)

- Corrected the cost plan after direct inspection of DSH 0.3.0-rc.5 source. DSH provides durable per-attempt usage semantics: `assistant/attempt` and `assistant/message` usage samples are replacement-scoped by turn/step; `llm/retry-started` closes the prior sample slot so a retry adds a separate billed attempt. `deriveTurnTokenUsage(events)` folds a complete turn and fails closed on incomplete lifecycle/invalid or contradictory counts. See `docs/TOKEN_COST_OBSERVABILITY_PLAN.md` section 9.
- Upstream evidence: `packages/llm/llm/src/types.ts` blob `75beaf5e7f6ead08d6da96b7dfc63a03ebfe0b73`; `packages/llm/token-meter/src/usage-projection.ts` blob `4efc2d103bbbf9ce916027456575d3b7a0bd7a56`; `packages/llm/token-meter/src/turn-usage.ts` blob `56c1adc54bca2673d563da9d4313b5fed2ec6d21`; README blob `8848121fa6b1891a83fa5fb74a83e8e7ea2529b6`.
- Remaining XiaoMan-specific blocker: verify token-meter/session projection service is mounted and exposed on the QQ Agent Sessions actually created by the pinned DSH runtime, then bind a complete Turn aggregate to task/session/account-generation. Do not infer per-attempt usage from a final cumulative `readTokenUsage()` snapshot. If the durable event/service path is unavailable, keep usage unknown.
- Plan commit: `7546a0cf83fe755313027684318bc15ac5b6da30`. This is source-audit evidence, not XiaoMan runtime integration or Windows staging evidence.


## QQ task usage integration audit correction (2026-12-29)

- Corrected the previous handoff's remaining-blocker description: the QQ task bridge already reads DSH's native `sessionProjections.values.tokenUsage` for the task Agent's own Session. The task runner marks usage on that Session's `assistant/attempt` / `assistant/message` events, then reads cumulative disjoint buckets after idle and derives total. A dedicated Agent Session scopes the cumulative projection to the task; no parallel per-attempt ledger is needed.
- Source: `overlay/dsh-onebot-qq/lib/bridge.js` blob `4587c3251f4ccbd5efb6055036a1d46d87d79d03`; `overlay/dsh-onebot-qq/lib/async-task-runner.js` blob `b95841b6f95039292ee918fcf47278d92c74eba3`.
- Existing `test/fg-token-observability-acceptance.test.mjs` covers synthetic Host usage, QQ runner usage after failure/cancel, missing usage, late event rejection after admin/account generation change, and journal scope. It uses a controlled fake task handle, not a real DSH token-meter projection/Agent Session.
- Remaining validation gap: add a deterministic source-faithful DSH projection test plus bridge Session-isolation test; prove retry sample replacement/addition, multiple-turn aggregation, unknown optional cache buckets, absent projection returns null, and no cross-Session usage contamination. No production code change warranted until tests reveal a defect.
- Plan update commit: `669f4135387c57d599f98d834935e59c7af51929`. This is code audit and plan correction, not live DSH staging acceptance.


## DSH usage precision follow-up (2026-12-29)

- Further audited pinned DSH 0.3.0-rc.5 source: tokenUsageProjectionDefinition is a Session-wide aggregate with per-turn/step sample replacement and retry-slot clearing. Its bucketsFrom() explicitly converts absent optional cache-read/cache-write buckets to zero, so the projection cannot distinguish omitted from explicitly reported zero.
- This differs materially from deriveTurnTokenUsage(events): the latter is a strict complete-Turn fold that rejects missing/incomplete lifecycle/usage, validates totals and contradictions, and only includes optional cache/reasoning sums when every attempt reports them.
- Correct terminology: QQ /task currently persists a Session aggregate from its dedicated Agent Session; it is NOT an exact per-provider-attempt ledger and does not currently call the exact Turn fold. Do not overstate the quality of its cache bucket attribution. Keep exact per-attempt cost unknown until the exact fold is integrated or independently proven.
- Safe next step: verify whether the installed DSH build exports deriveTurnTokenUsage through a public package entrypoint and whether a complete Turn-local durable event slice is available to the QQ bridge without private APIs. If not, keep existing Session aggregate but label it accurately; no speculative production change.
- Plan correction commit: 5dfd2efbeb933006f89e0c3617ad4841ae83785d. No runtime code changed; no tests or Windows staging claimed.


## Token Meter public API boundary check (2026-12-29)

- Checked DSH 0.3.0-rc.5 `packages/llm/token-meter/package.json` and `src/index.ts`: package root exports `TokenMeter` and types, and internally registers the Session `tokenUsage` projection. The exact `deriveTurnTokenUsage` helper lives in `src/turn-usage.ts` but is not exported from the root entrypoint; do not treat it as a supported runtime API or import internal TS source into XiaoMan production code without upstream contract confirmation.
- `./src/*` package export mapping exists, but it does not establish a stable compiled public API for the helper. Safer direction: keep the QQ Session projection as an explicitly labeled aggregate, or request upstream to expose a tested versioned Turn usage API. Avoid vendoring/copying source into XiaoMan absent a deliberate maintenance decision and parity tests.
- Plan update commit: c03ff11abea11c360cea5fb6b9e8fb1b9fd0798e. No production code changed; no tests or Windows staging claimed.


## Life model-call coverage audit (2026-12-29)

- Audited `index.js` wrappers and planner/reflection call sites. Main Life Host model paths are centralized through `hostText` / `runHostModelText`; memory uses `invokeMemoryPrompt`; social, owner-DM, comment, reflection, behavior-decision and video-summary paths use `invokeInteractionPrompt`. Planner continuations/retries and reflection follow-ups route through these wrappers. They capture usage snapshot, scene/trigger, route, reasoning effort, wrapper duration, admission and account scope.
- Coverage exceptions/limits: configured-model self-tests are deliberately excluded from normal telemetry; meme-rule update uses low-level `hostText` directly and is not journaled. QQ `/task` has a separate Session aggregate and must not be merged into Host journal without source/granularity-aware deduplication.
- Existing daily summary has broad category counts and aggregate token totals only. It lacks per-scene/per-route usage summaries and phase-separated scheduler wait vs provider execution. `durationMs` is wrapper duration, not provider-only latency. Retention is bounded (current + one rotated file), so coverage is retained Host-wrapper coverage, not a lifetime/global ledger.
- Detailed evidence and next passive-only instrumentation slice recorded in `docs/TOKEN_COST_OBSERVABILITY_PLAN.md` section 13. No model route/reasoning/prompt/scheduler/autonomy/memory changes. No runtime code or tests changed in this audit.
- Plan update commit: `aa8932307040f08dfd85e69a2b25e55b3d5afafb`.


## Passive usage-summary implementation (2026-12-29)

- Added bounded per-scene and per-route usage summaries to `overlay/dsh-dafeiyu-life/lib/model-invocation-journal.mjs`, preserving the existing daily-summary top-level contract. Each group includes completed/failed counts, reported/missing usage, per-field samples/totals, and wrapper-duration count/sum/max/fixed histogram.
- Group cardinality is capped at 12 and keys pass the SAFE identifier check; overflow folds into `other`. Missing values remain null/unknown, observed zero is distinguished by sample count, and aggregate overflow stays null.
- Added assertions in `test/model-usage-journal.test.mjs` for grouping and duration histogram. Commits: `f768922` initial aggregation, `50a3add` sample counter initialization, `b7141cd` tests, `becadb8` default scene expectation, `ad3d116` overflow safety. Plan documentation commit `137a104`.
- Validation is NOT complete: GitHub source updates succeeded, but Node tests/Windows CI have not been run in this environment. Do not claim passing tests until CI result is checked. Current duration metric is wrapper duration, not provider-only execution or queue wait. QQ task Session aggregate remains a separate source and must not be added into this Host journal summary.
- No changes to prompts, model route/reasoning effort, scheduler/admission, Life autonomy cadence, emotions/interests, memory or production deployment.


## CI failure found and route-key fix (2026-12-29)

- Checked Windows Actions run `run-A` for the previous PR merge head: syntax 135 files, patch coverage and privacy scan passed; offline tests were 260/261. The sole failure was `test/model-usage-journal.test.mjs`: `byRoute.unavailable` was undefined because the composite `provider/model` key contains `/`, while grouping validation only allowed the single-identifier SAFE pattern.
- Fixed grouping validation to accept a slash only as a separator between two independently SAFE provider/model identifiers; unsafe arbitrary strings still fold into `other`. Updated the test to expect the explicit `unavailable/unavailable` route bucket. Commits: `a862863` (route-key validator), `38046d1` (test expectation).
- These fixes are not yet CI-verified. Re-run Windows PR CI and require all gates green before treating the summary implementation as validated. The failure was in the new test/aggregation key validation, not existing Life behavior. No main merge or deployment.


## Follow-up hardening for passive usage group summaries (2026-12-29)

- Beyond the initial route-key failure, review found the 12-key bound could become 13 when `other` was inserted after 12 distinct keys. Fixed the cap to reserve one bucket for overflow and reject prototype-sensitive names (`__proto__`, `constructor`, `toString`, etc.) into `other`.
- Added regression test with 20 route/scene values, asserting exactly 12 buckets and correct overflow aggregation. Commits: `01e4d4b`, `9811ec7`, `b16d73a` (alongside prior route correction `a862863`, `38046d1`).
- The latest commit `b16d73a` currently has no GitHub Actions run; all these corrections remain unverified until Windows Node 24 CI runs. Do not mark the summary implementation complete or merge/deploy based on static review alone.


## Meme-rule usage telemetry coverage (2026-12-29)

- Added the previously identified `memeRules` Host-call exception to the existing account-scoped model invocation journal. It captures resolved provider/model, provider usage snapshot, wrapper duration and terminal result without recording prompt/reply or making another model call.
- `dailySummary()` now exposes `memeRules`; this is an overlapping subcategory of legacy `professional`, not a bucket to add to the total. Added route/scene usage assertions. Commits: `e3b73de`, `0052172`, `5cfe203`.
- The earlier Windows run `run-B` began before this slice. The latest PR head still needs a fresh Windows CI run; do not treat the memeRules code as validated yet.


## CI follow-up — route regex syntax correction (2026-12-29)

- Windows CI `run-B` failed in syntax validation on `model-invocation-journal.mjs`: the composite route regex had a doubled backslash before `/`, invalid in a JavaScript regex literal. No unit tests ran in that job.
- Fixed the separator escape and committed `72462f3f0c3be5da7f8e6f2bb3577d444b144eaa`. Fresh Windows CI run `run-C` is queued/in progress. This is not yet a passing validation.


## Phase-timing prototype deferred — restored known-good patch baseline (2026-12-29)

- Attempted a passive timing extension (invocation IDs, scheduler wait, Host preparation, first stream chunk, stream lifetime). It was reverted before acceptance because regenerating the Life patch from the GitHub `v2.8.7` tag did not apply to the actual pinned npm `dsh-dafeiyu-life@2.8.7` tarball. This confirms those sources are not interchangeable for patch generation.
- Restored the last known-good overlay, tests and `patches/dsh-dafeiyu-life.patch`. No timing prototype remains in distributable code. No model/personality/memory/autonomy behavior changed.
- The previous green run validates the prior baseline, not the current restoration commit. Require a fresh Windows CI run. Future patch work must use the exact npm tarball/gitHead used by `verify-patch-apply.mjs`, never assume the GitHub tag is byte-identical.


## Phase timing implementation restored and passed implementation CI (2026-12-29)

- Recovered the exact 2.8.7 source base at `f51b0e4be73e8995395e95dfa8e7a5ee6da63a4a` (`package.json` version 2.8.7). Rebuilt the affected Life patch sections against this exact base and fixed the patch generator's synthetic trailing-empty-line issue.
- Phase timing is back in overlay and release patch: UUID per retained wrapper invocation (not provider-attempt), scheduler admission wait, Host helper preparation, first stream chunk latency, and exposed DSH stream wall duration. Nullable/bounded values only; no prompt/reply content; observer failure is isolated. Stream wall duration is not provider internal compute time.
- Windows CI run 583 passed: syntax 135 files, patch coverage Life 49 / OneBot 28, privacy scan clean, offline tests **265/265**, exact patch apply Life 50 / OneBot 28 files byte-identical after LF normalization.
- Temporary diagnostic code in `scripts/verify-patch-apply.mjs` was removed after the successful run. Run clean CI once more on the final head before merge/deploy. No model route, reasoning effort, prompt, scheduler policy, autonomy cadence, memory or persona behavior changed.


## Final clean CI after phase timing changes (2026-12-29)

- Clean Windows Node 24 CI run 586 passed after temporary diagnostic output was removed from `verify-patch-apply.mjs`.
- Syntax 135 files; patch coverage Life 49 / OneBot 28; privacy scan clean; offline tests **265/265**; pinned patch apply Life 50 / OneBot 28 files byte-identical after LF normalization.
- Timing code/test/release patch is validated. Remaining evidence gaps: real provider usage/timing, provider-internal retries, price matching, QQ foreground per-turn usage, and 24–48h real-use observation. No production deployment or main merge.


## QQ foreground token coverage audit (2026-12-29)

- Pinned DSH token-meter source confirms `tokenUsage` is cumulative per Session, with same-turn/step sample replacement and explicit retry-slot reset. A settled delta across `turn/start` → `turn/end` can represent a per-turn aggregate only if Session/account generation is unchanged and all counters remain monotonic. It is not a provider-attempt ledger.
- `/task` currently reads the final cumulative projection from its isolated task Session after idle. Main QQ `ChatBridge.onSessionEvent()` does not currently retain usage for ordinary foreground turns; this is the remaining QQ coverage gap.
- Next safe implementation: per-turn baseline/final snapshot delta, fail closed to unknown on missing/reset/decrease/rebind, persist only bounded privacy-safe counters and explicitly label granularity. No QQ production code changed yet. Establish exact npm 0.12.1 source base before editing OneBot release patch.


## Latest CI and next gap (2026-12-29)

- Windows Node 24 CI run 593 passed after the failed-stream timing regression and QQ usage source audit: syntax 135 files; patch coverage Life 49 / OneBot 28; privacy scan clean; offline tests **265/265**; exact patch application Life 50 / OneBot 28 files byte-identical after LF normalization.
- Timing observer tests cover success/failure streams, observer isolation, UUID uniqueness, phase aggregation and invalid values. QQ foreground per-turn usage remains unimplemented; the next slice is a privacy-safe delta journal based on stable same-session cumulative projection snapshots, using the exact published OneBot 0.12.1 source base.


---

## 最新接手记录（2026-12-29，T01 首轮基线审计）

### 当前开发状态

- 开发分支：`codex/xiaoman-r3-unified-20261229`
- 候选代码基线：`fa417327ebf17223250f135bd1ac3e688add44de`（从 GitHub branch ref 读取）
- 本轮新增审计文档提交：`7aae51f060cf649555643e57148e9f4ea57a4d3b`
- 动态进度更新提交：`0421fd1cc23cf9e2e7142e21827f11acf5774b34`
- 当前 HEAD 应以分支 ref 实时查询为准；以上为本轮连续提交记录。
- 新增 `docs/T01_BASELINE_AUDIT_20261229.md`，初步登记唯一事实来源、S01–S16 历史证据映射、身份测试对象、环境限制和未决项。
- `docs/PROJECT_PROGRESS.md` 已将 T01 更新为“进行中”，未将任何任务提前标记完成。

### 本轮实际执行

- 阅读 README、四册设计文档、锁定指纹、项目工作约定、动态进度、R3 统一交接、R3 Windows staging 报告，以及架构边界、依赖图、RuntimeContext/Memory/Behavior 契约。
- 核对第 01、02 册锁定 blob SHA 与锁定记录一致；没有修改锁定文档。
- 固定候选 HEAD `fa417327ebf17223250f135bd1ac3e688add44de`。该 SHA 的 commit status 与 push workflow 查询未返回直接 CI 记录。
- 历史证据仍按环境等级分开：R3 66 项 56 PASS / 2 FAIL / 8 BLOCKED；D04/D07 仍 FAIL，E01–E08 仍 BLOCKED。
- 本轮只新增/更新审计与进度文档；没有修改运行时代码、发行 patch、生产配置或数据；没有执行 Node、Windows、DSH staging、真实 QQ/B站/模型或生产动作。

### 当前限制与下一步

- 当前会话只有 GitHub 远端接口，没有本机 Windows/PowerShell/Node/DSH staging 执行能力。不能声称已运行候选 HEAD 的 Windows CI 或宿主验收。
- T01 尚未完成：对照版本尚未固定，S01–S16 仅完成历史证据初步映射，Windows 隔离环境与逐项场景回放未执行。
- 下一步先在可运行 Windows Node 24 的隔离工作区确认候选 SHA、精确上游 npm tarball、DSH 版本和 profile；固定合格对照版本；执行无副作用基线回放。
- 随后按锁定依赖推进 T02 普通 QQ 前台 Token 计量与 T03 身份/隐私矩阵。不得把 Life 周期性自主生活改成事件驱动，不降低模型或推理，不削弱记忆。
- D04/D07、E01–E08 继续隔离在其专项范围内；不阻断无关只读清单与文档/观测工作。

## T03 身份与隐私边界审查（2026-12-29，进行中）

- 新分支：`codex/t03-identity-boundary-audit-20261229`，基于锁定开发基线 `codex/xiaoman-r3-unified-20261229`；未修改 main。
- 新增 `docs/T03_IDENTITY_BOUNDARY_AUDIT_20261229.md`，记录本轮范围、实现、测试和未完成项。
- 新增 QQ Session authority resolver：只信任仍映射到同一 Session ID 的会话；QQ 管理员权限要求当前回合的已验证发言人属于 adminUsers：私聊按目标 QQ 确认，群聊把 OneBot senderId 与角色一起按 FIFO 冻结到 turn/start；群 ID 不作为发言人身份。每次工具调用重新检查当前 adminUsers，回合中途新增管理员不升权。 Life 私聊上下文另外只认显式 lifeOwnerQQ，不因其他管理员拥有高权限而开放主人记忆。
- 非 QQ Session 默认无高权限。若未来宿主提供身份解析，必须返回经过认证的用户 ID 且该 ID 当前属于 adminUsers；单纯 trusted-session 布尔标志不足以授权。
- 新增成员工具目标范围：send/all 都不能跨会话；群历史仅当前群；NapCat API 和合并转发管理员专用；成员媒体仅插件媒体目录，未知身份没有媒体根目录。
- 新增 lifeOwnerQQ 独立配置，不再以 adminUsers[0] 推断主人；必须同时是合法 QQ ID 且存在于 adminUsers。未绑定时 Life QQ 私有记忆通道 fail-closed。旧配置迁移影响需在隔离环境验证。
- 新增诊断配置脱敏，覆盖管理员/白名单 QQ、主人 QQ、机器人 QQ、连接地址、媒体与工作区路径。
- 新增 `test/identity-boundary.test.mjs`，覆盖身份、管理员变更、已验证群管理员、成员工具范围、媒体根目录、主人绑定和诊断脱敏。
- Windows CI #744 已通过：语法、patch coverage、privacy scan、277/277 离线测试；Life 2.8.7 50/50 与 OneBot 0.12.1 29/29 npm patch parity 通过，session-rebind 集成探针通过。身份与工具范围策略统一放在 xiaoman-qq-authority.js，避免覆盖上游已有的 tool-scope.js。
- 重要：真实 DSH Host staging、QQ/群/Web 身份矩阵、管理员变化/账号切换、旧配置迁移及 Windows 文件/桌面控制验收尚未完成。不得部署、不得合并 main，也不得将 T03 标为已完成。
- 下一步：按 `docs/testing/T03_IDENTITY_HOST_STAGING.md` 在隔离 DSH profile 验证真实 QQ 私聊/群/Web 身份矩阵、管理员增删、账号切换/重连、lifeOwnerQQ 旧配置迁移及文件/桌面控制边界。


## 2026-12-29 M09 与诊断导出修复（待独立复验）

- **范围：T03 / S05。** 接手基线 `c53309f4ede46a41ce351e40feb722245c05695c`，候选代码提交 `e1d38f057ed59eec27025ce80af718f039184a2b`（远端 Git tree 与本机测试树完全一致）。修复的是实机报告的两项 FAIL，未改变 01/02 锁定基线。
- M09：`normalizeQqUserId` 统一原有 QQ 用户 ID 格式；真实 OneBot 规范化、直接 normalized 入站、dispatch、FIFO 和 authority 层拒绝非法/非标 sender。非法显式 sender 不等同于无 sender 的既有群宿主/旁观回合，不获得成员工具档；既有合法成员、管理员与中途撤权路径保留。
- 诊断：将 pinned OneBot 0.12.1 的实际 `health.js` 纳入 overlay，复用原 ZIP writer。导出只含 `health-report.txt`（固定标签、状态、计数和文件大小）与 `config-snapshot.json`（明确白名单，配置状态/枚举/布尔值）。不读取或打包原始/轮转 trace、actions、inbox；不含账号、主机地址、凭据、路径、自由文本、完整原配置或故障详情。指定参考号仅匹配本地近期记录，不进入 ZIP 文件名/内容；同秒文件不覆盖。正常 /doctor 摘要也采用相同隐私边界，命令反馈只给文件名和固定错误提示，原始文件仍由原模块本地管理。诊断细节减少是出于安全边界的有意取舍，不是删除本地诊断能力。
- 一并修复低风险卫生残留：/stop 同时清 role 与 sender FIFO；connection.stop 将 connected 状态明确置 false。新增对应测试。不修改人格、记忆、自主生活、模型路由或 Token 策略。
- **离线 Linux Node v24.24.0：** `node scripts/check-all.mjs` 141 文件语法、发行补丁覆盖、隐私扫描均通过；282 个测试中 280 PASS / 2 FAIL，失败均为既有 Windows 绝对路径/计划任务 wrapper 用例（test/memory-backup、test/plugin-memory-backup），原始 `c53309f` 工作树独立复跑同两项失败（9/11 PASS）。不能把 Linux 全量写成通过；目标 Windows CI 必须独立完成。
- **精确 npm parity：** 使用两套 pinned npm tarball，`node scripts/verify-patch-apply.mjs --local-archives <dir>` PASS：Life 50/50、OneBot 31/31 逐字节 LF 一致；native ESM memory runtime、Session rebind 1/1 PASS。OneBot 增量同步补丁从真正的 0.12.1 npm 包 + 原 base patch 重建。专项测试使用真实候选模块与模拟周边服务，覆盖非法 sender 入站/FIFO/工具拒绝、ZIP 实际生成与 CRC 检查、嵌套和未知配置 canary、原始与轮转日志原样保留、同秒导出、命令路径泄露和 /stop、断开状态。
- **未完成：** Windows CI 当前尚未取得结果；真实 DSH Host M09 与诊断 canary 复验尚未执行，原报告 FAIL 不因离线回归抹去。必须以该新候选在临时隔离 profile 中重新验证合法与非法身份矩阵、真实原生工具/PTC 旧回归、/doctor 和实际 ZIP 每个 entry（含轮转与嵌套凭据）、/stop、热重载/断开、Life 主人共享通道。真实桌面 CUA/QQ 外发仍未执行；不得部署、合并 main 或放行 T03。
- 回退：保留 `c53309f` 的历史证据；如新实现出现问题，应保持受影响的工具/导出关闭并继续修复，不回退到已知越权或泄漏路径。

### Windows CI 复核（代码候选 e1d38f057ed5）

[Windows Node 24 CI #767](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52504573648) 已完成 SUCCESS。读取[实际 job 日志](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52504573648/job/162434797703)确认：282/282 PASS、0 FAIL；全部 check-all 门禁通过；Life 50/50、OneBot 31/31 精确 npm patch parity，native ESM memory runtime 与 Session rebind probe PASS。前一段 Linux 路径失败为目标平台差异，保留原结果，不修改 Windows 用例。现仅待独立隔离真实 Host M09、诊断 ZIP canary 和受影响路径复验；仍不宣称 T03 通过。

## T04 独立隔离推进（2026-12-29）

- **候选分支** `codex/t04-current-state-agreements-20261229`，PR #22 Draft，基线 `79296a625bb9`；T03 Host 独立复验并行且保留其自身分支。候选 `b0fbec2cefae`，详细记录见 [T04 专项](T04_CURRENT_AGREEMENT_20261229.md)。
- 实际新增一条有条件的被动素材约定内核和主 Session 当轮自选工具；原待办执行器、记忆、人格、自主生活频率、模型、推理及高权限规则不变。一次改口保留未修改条件，撤销后旧候选/旧事件无法恢复。无额外模型调用、无外部动作。
- 回归：6/6 模块；pinned Life 52/52、OneBot 31/31 及受控主 Session/真实上游事务锁探针通过。全量初次发现继承报告 CI 号误报及旧接线断言，修正后语法/覆盖/隐私通过，Linux 287/289（两项既有 Windows 路径用例），Windows CI 待核验。
- 仍缺 QQ 可信原始纯文本/Host claim 绑定、记忆与任务引用、T05 模拟/实测机会留存与全链静默、实际双端模型验收、T13 备份/恢复。T04 部分完成；T05 仅接口准备。不要把标题/字幕/Whisper 当作音频证据，不提前开放 QQ 写约定、发送或其他生产路径。

- Windows CI #771 对 `bdb181ec9a1a` 实际日志 289/289 PASS、精确 npm parity、受控约定运行与 Session rebind PASS。后续复核发现撤回素材不能解除独立静默限制，已将静默截止跨撤回/重新接受保留，专项 7/7、实际 npm parity/受控探针再次 PASS，新候选 Windows CI 尚需核验。具体见 T04 专项补充。
- Windows CI #772 对最新静默修复代码 `c48493838d78` 实际日志 290/290、全门禁与精确 npm parity/受控探针 PASS；Linux 288/290，仅既有平台差异。T04 仍非完整验收通过。

### T04 增量：QQ 原始来源绑定 / 实机复验暂缓
按所有者要求继续开发。真实 handleInbound 在合并前签发 WeakMap 来源，正常派发绑定 Host 消息 ID/内容/producer origin，agent scope 的 exact claim 形成当轮可失效视图；绑定账号代际、主人和连接，拒绝不明来源。只新增内部 captureAgreementOwnerTurn，未挂载 QQ 工具、未接通跨插件或产生约定写入。4/4 模块自检、语法/patch coverage/privacy 通过；真实 Host 事件时序、实际 ID、停止/重载、Windows 全量与联合验收延后。详见 T04 专项增量。T05 独立 PR #24 已有候选持久留存增量，未整合；不得合并 main 或部署。


## 2026-12-29 T04 Windows CI 修复交接

- 当前开发分支：`codex/t04-current-state-agreements-20261229`；当前 head `b337ec9d19ac1cd0a3db5ed6b3b963e1b3ba3249`；PR #22 Draft。
- Windows CI #781（head `30e00937029b`）测试失败根因：临时 InboundPipeline 沙箱未复制新 helper；旧身份边界断言不再符合新增的 Life owner + adminUsers + 账号代际 + QQ channel 绑定校验。已由 `ef4070aa46eb`、`b337ec9d19ac` 修复，未修改运行时权限。
- Windows CI #782（[run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52518874620)，[job log](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52518874620/job/162482924648)）SUCCESS，测试、语法、隐私、patch coverage、Life/OneBot pinned parity 通过。
- 后续：仍需把 QQ 的可信 claim 视图接入与主 Session 相同的 T04 ownerAgreement application，并完成真实 Host 验证。当前只做了来源票据和 claim tracker 准备；没有 QQ 约定工具，没有真实双端验收，没有部署或 main 合并。


## 2026-12-29 T04 跨渠道幂等与文档隐私扫描交接

- 当前候选代码 head：`b902932d1c094a5649670b074b85a79d549e9d7b`。`createOwnerAgreementApplication` 按可信 turn 来源区分 `main:` / `qq:` 事件键；同数值 message ID 不跨渠道去重。新增回归并同步 Life overlay patch 元数据。
- Windows CI #785 的测试阶段通过，失败点是 `docs/PROJECT_PROGRESS.md` 裸写 Actions run/job 数字触发隐私扫描；已改为精确 Actions URL 引用。#785 不能记作完整通过；最新 head 的新 CI 待确认。
- T04 仍未接通 QQ ownerAgreement 工具，也未做真实 Host claim/ID/撤权/重连验证；不部署、不合并 main。


## 2026-12-29 T04 CI #786 后续交接

- T04 当前代码候选 `11e02220e5503101efb6c3280958db08c2553477` 的 Windows Node 24 CI [run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52519552149) SUCCESS；实际 [job log](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52519552149/job/162485215633) 的测试、语法、隐私、patch coverage 和 pinned overlay parity 门禁均成功。
- 进度与专项报告已更新。文档更新会产生新的 HEAD 并触发新 CI；必须以分支当前 HEAD 的最新 Actions 结果为准，不把代码提交 CI 自动套用到后续文档提交。
- 当前仍未完成：QQ 侧尚未注册窄 `dafeiyu_owner_agreement` 工具，也未调用 Life 侧同一个 `ownerAgreement` application；不可在 QQ 侧另建状态或存储。下一步先设计并实现通过 Symbol 通道的最小能力传递、owner Agent scope 工具注册与离线契约测试，所有未知 Host claim 一律 fail-closed。
- 真实 DSH Host/QQ 实机复验按用户安排暂缓；不部署、不合并 main，不修改锁定的第 01、02 册。


## T04/T05/T06 分支依赖复核（2026-12-29）

- 复核 PR #22/#24/#23 后发现：T05 PR #24 与 T06 PR #23 的共同 merge-base 仍为 `80a857e500ecd259487271a8b7ef3828ce036358`，而当前 T04 HEAD 已推进到 `0ee641773f895f221fdd9c4b1fd39d56daa18c61`；两条子分支相对当前 T04 均为 diverged，T05 ahead 4 / behind 16，T06 ahead 3 / behind 16，GitHub 当前 mergeable=false。
- T05 修改 `life-agreement-kernel.mjs` 与 Life overlay sync patch；T04 也持续修改 Life agreement 相关代码/patch。T06 修改 OneBot `async-task-runner.js` 与 OneBot overlay sync patch；T04 也修改 OneBot overlay sync patch。不能直接合并这两个 Draft PR，也不能只改 PR base 假装已完成 rebase。
- 下一步应在独立集成分支上以最新 T04 为基底，逐文件三方合并 T05/T06 的实现与发行 patch，再运行全量 Windows CI、Life/OneBot pinned npm parity 和专项回归；保留各原分支作为证据，不 force-push 覆盖历史。
- 这属于分支集成/发行补丁一致性风险，不是 T05/T06 功能测试已失败。PR #24/#23 当前各自旧基线 CI 成功，不可视为与最新 T04 联合通过。

## T04 QQ ownerAgreement 受控接线交接（2026-12-29）

- 当前实现：Life 持有唯一 ownerAgreement schema/application/kernel；QQ owner-private Agent scope 注册窄工具；每次调用重新 capture 精确 claimed-turn closure，经 QQ bridge 与 Life bridge 双重 fail-closed 校验后委托同一 Life application。
- 当前代码提交 3d85d36801bfc401555cd29493372841ec20177e 的 Windows Node 24 [CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52529956141) SUCCESS：299/299 离线测试，Life 2.8.7 53 文件、OneBot 0.12.1 33 文件 pinned patch parity，agreement/memory/Session rebind runtime probes PASS。
- T04 仍部分完成：真实 Host inbox/claimed 唯一关联、Steer/合并/重试/重连场景、QQ status/accept/revise/revoke 端到端与即时撤权仍需 Windows 实机复验。不得把 CI 结果写成实机通过。
- 下一步先核对 PR #22 最新 head 与当前 CI，再准备一份本地 AI 实机复验指令；实机验证未完成前不开放真实约定写入、不部署、不合并 main。
- T05/T06 仍从旧 T04 merge-base 分叉，继续保持隔离；先完成 T04 真实 Host 验证，再在新集成分支按文件三方合并，重新运行 Windows 全量门禁与 pinned npm parity。


## T04–T06 集成候选交接（2026-12-29）

- 当前联合开发基线：`codex/t04-t05-t06-integration-20261229`，Draft PR [#25](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/25)，父基线为最新 T04 branch head `a8f609e798c261a95487fbb8ee7672527254cb44`。PR #25 保持 Draft，未合并。
- T04：Life 唯一 ownerAgreement application/kernel；QQ owner-private Agent scope 工具；每次执行重新 capture claimed-turn closure，双侧 fail-closed 校验。真实 Host/QQ 仍待实机复验。
- T05：移植 live/simulation 隔离、可信观察证据准入、最多 16 个版本化候选引用、重复观察幂等和改口/撤回清理。未接真实声学/浏览 provider，不授予发送权。
- T06：移植中断后 outcome-unknown 和不自动重试策略；执行状态与通知送达分离。D04/D07 真实部分写入根因仍待解决，E01–E08 仍 BLOCKED。
- Windows Node 24 [CI #821](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52530754621) SUCCESS：310/310 离线测试；Life 2.8.7 54 文件、OneBot 0.12.1 33 文件 pinned patch apply/parity；agreement/memory/Session rebind runtime probes PASS。
- 下一步进入 T07 的隔离联合场景准备：先按锁定 S01–S06 编排单段模拟经历，明确每个事实、状态转移、实际动作、未执行动作和禁止结果；模拟/真实数据分开，不能用回放替代跨天真实体验。实机复验暂缓，不部署、不合并 main。


## T07 联合演示准备交接（2026-12-29）

- 已新增 [T07_JOINT_DEMO_PREPARATION_20261229.md](T07_JOINT_DEMO_PREPARATION_20261229.md)，逐项列出锁定 S01–S06 的操作顺序、必留证据、禁止结果和当前 readiness。
- T07 仍未执行。T04–T06 集成候选 Windows CI #821 的 310/310 离线测试和 pinned npm parity 不是联合演示证据。
- 当前主要缺口：S01 同一自然输入拆分约定与即时任务；S02 正在执行的任务接收自然语言 follow-up 并更新排序；S03/S04 真实观察或明确模拟经历接入现有 QQ 自然接话；S05 两管理员与普通成员跨群隔离联合演示；S06 真实 Windows Host 部分写入/通知失败/重启核对。
- 按锁定任务依赖，T07 前置 T02/T05/T06 仍未全部达到真实场景结束条件。实机复验暂缓时只准备隔离数据与脚本，不提前宣称 T07 通过，不进入 T08。

## T06/T07 S02 follow-up 路由增量（2026-12-29）

- 新增 AsyncTaskRunner.followup：管理员当前私聊、当前账号、仍运行任务的权限与归属检查；一个活动任务可省略 task_id，多任务时返回 ambiguous-task 并要求明确选择；完成/取消/权限撤销/账号变化均拒绝。
- task Agent handle 新增 guarded followup，向原 Agent session 投递最多 500 字补充要求，不创建新任务/新 Agent。QQ 主聊天 Agent 注册 admin-gated qq_task_followup 工具，chatId 从当前 session 映射，不接受模型提供的身份/账号/聊天 ID。
- 新增测试覆盖有效/无效/多任务歧义/指定 task_id。集成分支最新代码 head aa5b1fd759dc3d1533365c692094544fc02f05a4 的 Windows Node 24 [CI #835](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52533210519) SUCCESS：312/312；Life 2.8.7 54 文件、OneBot 0.12.1 33 文件 pinned npm patch parity；agreement/memory/Session rebind probes PASS。
- S02 仍需实机：真实 Host 主聊天模型调用工具、follow-up 进入原 task Agent、排序更新落实到文件、无关聊天不误触发。T06 D04/D07 根因仍未解决；T07 尚未执行。

### S02 最新集成复核

提交 `e0d355cdf0a7ff7fff181d8c6b036f592961840d` 的 [Windows CI #836](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52533574581) 已通过：312/312 离线测试，Life 54 文件、OneBot 33 文件发行补丁一致。重复工具注册与私聊 ID 正则修复已通过该候选门禁。真实 Host 任务追加、最终文件排序、撤权与自然语言误触发仍待验收；T07 不放行。下一步优先 T05 可信观察接线，不以标题或 ASR 冒充声学证据，不新增默认模型调用。

## T07 隔离联合 harness 交接（2026-12-29）

- 新增 test/t07-joint-simulation.test.mjs：S01–S04 在同一临时 owner/account 场景组合 Life agreement application、T05 simulation candidate retention、T06 same-task follow-up 和次日 QQ 渠道改口；S05 验证第二管理员不能跨私聊操作他人 task ID。
- 当前集成分支 head 的 Windows Node 24 [CI #839](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52534212402) SUCCESS：314/314 离线测试；Life 2.8.7 54 文件、OneBot 0.12.1 33 文件 pinned npm patch parity；agreement/memory/Session rebind probes PASS。
- 这是隔离 harness，不是完整 T07。真实 Host 自动拆意图、follow-up 工具调用、任务文件排序、真实声学观察、QQ 自然接话、群聊 20 轮和真实 Windows 部分副作用恢复仍待验证。PR #25 保持 Draft，不部署、不合并 main。
## S05 成员/群聊拒绝增量（2026-12-29）

- T07 harness 现在覆盖：原管理员任务只能由同一管理员私聊继续；另一管理员自己的私聊不能触达该 task ID；普通成员私聊和群聊均 fail-closed。
- Windows Node 24 [CI #842](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52534802480) SUCCESS：314/314 离线测试；Life 54 文件、OneBot 33 文件 pinned npm parity。
- 真实群聊 20 轮隔离和两管理员电脑控制仍待实机验收。