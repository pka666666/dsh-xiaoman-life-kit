# T06 执行缺陷 D04/D07 专项审计（2026-12-30）

## 结论先行

- **D04/D07 的真实根因仍在固定上游 DSH 0.3.0-rc.5**：`apply_patch` 首文件提交后取消会保留已落盘改动且不回滚；`dsh-tools` 的 aborted pipeline 又把内层部分结果（`value.cancelled`、`operations`、`affectedPaths`）替换成泛化 `ABORTED`。本分支未修改上游安装目录、未伪造生产补丁，也没有真实 DSH Host 可在本机重跑，因此**不宣称实机复现或 D04/D07 转 PASS**。
- 本仓库 OneBot/任务执行层对取消后的副作用边界**大体已经保守**：用户取消、超时、撤权、宿主停止时的已派发任务均落 `effectStatus=unknown`（不是 `not-started`），回执提示可能部分生效、先核对再补做；不自动重写任务、不重派、不重发已确认通知。新增 7 项离线受控回归全部通过。
- 发现并修复一处**本地回执层 D07 缺口**：任务出现工具报错后，模型仍可能以文本结束回合而被记为 `completed`；原回执只显示“✅ 已完成”，没有任何核对提示。现改为在 `completed` 且 `toolErrors > 0` 时，任务通知与 `/task status` 追加“工具调用报错、可能未完成或只部分生效，请先核对实际结果”的说明；不改变任务状态、结果、持久化字段、权限、取消流程或重试策略。
- 本地无法恢复 `affectedPaths` / `operations`：真实 DSH 外层把 `value` 置空，`tool/result` 会话事件仅有泛化错误文本；且取消后 `cancelRequested` 早退是有意的安全围栏，会丢弃迟到的 `tool/result` 观测。需要在固定上游提供 typed partial/unknown 结果并明确插件可读的事件契约后，再在本地持久化“已核实的部分证据”；本轮只提交证据与建议。

## 基线与提交

- 任务分支：`codex/t06-execution-defect-20261230`
- 起点基线：`d30d185679c58243110dc1a0e48c91e1ac89925a`
- 代码/测试/补丁候选提交：`6bbc9cc7731bdf352ed27a0b2cb668bd2a49c0fc`
- 本报告、迁移台账与项目进度为候选提交之后的文档提交；推送后最终 HEAD 见分支与提交记录。

## 1. D04/D07 事实链（读取既有实机证据与本地代码，不是本轮实机复现）

### 1.1 上游与真实 Windows 证据

既有真实 Windows 隔离验收（`docs/R3_WINDOWS_STAGING_ACCEPTANCE.md` §3.4、§4.3）显示：

1. `dsh-tool-fs` 的 `apply_patch` 顺序提交文件、无回滚；首文件提交后进入第二文件前被取消时，磁盘上 a 已改变、b 未变。
2. 内层本可给出 `cancelled=true`、`operations=[completed, skipped]`、`affectedPaths`。
3. `dsh-tools` 的 `pipeline.ts::dispatchToolBody` 在 signal 同时 aborted 时用 `toolAbortedResult(prior)` 替换正常返回，外层只剩 `isError=true`、`value=null`、`error.message="tool call aborted"`、`error.info.code="ABORTED"`、`text="Error: tool call aborted"`。
4. 结果：调用方/模型/宿主看不到首文件已修改（D04、D07 FAIL）。

`scripts/verify-cde-runtime.mjs` 的 D04 段用真实 `fs/observed` 注入取消并核对磁盘/结果；D07 段检查报告与磁盘一致性。该探针需要真实安装版 DSH runtime 0.3.0-rc.5 与隔离 scratch，本工作树/本机未运行，也不以模拟替代其结论。

### 1.2 本仓库执行层实际能看到什么、丢失什么

| 层次 | 能观察到 | 丢失/限制 |
|---|---|---|
| `overlay/dsh-onebot-qq/lib/bridge.js` `launchTaskAgent` | Agent 创建、工作区挂载、500ms 权限监视、`tools.guard`、取消时 `agent.cancel` 与己方后台 Job kill | 不解析工具结果业务值；没有 `operations` / `affectedPaths` 输入 |
| `AsyncTaskRunner.onSessionEvent` | `turn/start`、`step/start`、`tool/call`、`tool/result`（仅 `source.kind==='tool'` 的计数与 `isError`）、`assistant/message`、`turn/end`、usage 投影 | ① 只看计数，不保存工具结果详情；② `task.cancelRequested` 后任何会话事件早退，迟到的 `tool/result`（含取消后的 `isError=true`）不会进入计数；③ 真实 DSH 外层已把结构化部分结果丢弃，即使处理事件也拿不到 `value/affectedPaths` |
| 任务状态与持久化 | `effectStatus: unknown` / `not-started`、`error`、`deliveryState`、`attempts`、`toolCalls/toolResults/toolErrors` | 无 `partial` / `affectedPaths` 字段；不能从 `unknown` 推断哪个文件被写 |
| 回执与通知 | `effectNotice` 对 failed/cancelled 的 unknown 固定提示“可能部分生效、先核对实际结果”；`unknown` 不自动重试、不自动重派 | 修复前对 `completed` 且 `toolErrors>0` 的任务无任何提示 |

结论：本地执行层没有把 D04 部分写入误记成“成功”或 `not-started` 的现成路径；但“部分结果证据”在真实 DSH 外层已经被丢弃，本地不能凭磁盘猜测，否则会把未知写成确定。本轮可修的是本地回执对“已完成但曾工具报错”的盲区。

## 2. 离线受控复现与回归

新增 `test/t06-d04-d07-execution-defect.test.mjs`，**离线受控模拟，不是真实 Host**：

- 真实模块与真实本地 fs：真实 `AsyncTaskRunner`、真实 `ChatBridge.prototype.launchTaskAgent` / `onSessionEvent`、真实任务 guard、RuntimeContext、真实临时目录与 `tasks.json`。
- 受控模拟宿主：Agent/ToolsService/Jobs/OneBot 对端为确定性 fake；`simulatedDshApplyPatch` 明确标注为 DSH 0.3.0-rc.5 行为的本地模型（顺序写入、无回滚、首文件后等待 abort、内层 partial、外层 `toolAbortedResult` 丢弃 value/content/meta）。
- 每个用例结束删除临时目录；不联网、不调用真实模型或 QQ。

| 用例 | 模拟场景 | 断言结果 |
|---|---|---|
| 1 模拟宿主边界 | 首文件真实写入后 abort，第二文件跳过 | 磁盘 a 已改、b 未改；内层有 `cancelled=true`、`[completed, skipped]`、`affectedPaths=[a]`；外层只有 `ABORTED`、`value=undefined`、无 affectedPaths/操作状态 |
| 2 用户取消 | `/task cancel` 在模拟 patch 首文件提交后中止 signal | 任务 `cancelled` + `effectStatus=unknown`（非 `not-started`）；通知含“可能部分生效/先核对”；`/task status` 同；落盘 `unknown`；`attempts=1` 不重派；已确认通知不重发；重启不重跑 |
| 3 超时取消 | runner 超时触发 `handle.cancel` 中止工具 | `failed` + 超时文案 + `effectStatus=unknown`；通知有核对提示，不含“尚未开始执行”；磁盘保持部分写入事实；落盘 `unknown` |
| 4 管理员撤权 | 运行中撤权触发权限监视取消 | `cancelled` + `authorityLost=true` + `effectStatus=unknown`；仅原回执、通知按策略抑制；落盘 `unknown` |
| 5 宿主停止/恢复 | 工具进行中 `runner.stop()`，再用同一 `tasks.json` 恢复 | 停止后 `failed` + `effectStatus=unknown`，卸载期不通知；恢复实例只补发一次带核对提示的通知，不重派；再次 `notifyPending` 不重复 |
| 6 完成后工具报错的回执（D07 本地缺口修复） | 工具首文件写入后 aborted（外层 ABORTED），模型仍输出“两个文件都已经修改好了。”并以 completed 结束 | 状态仍 `completed`、结果文本保留、`toolErrors=1`、`attempts=1` 不重试；通知与 `/task status` 追加“工具调用报错/请先核对实际结果”；持久化保留 `toolErrors=1`；不重复通知 |
| 7 未启动取消 | `prepare` 阶段取消，未调用 `start` | `effectStatus=not-started`，通知“任务内容尚未开始执行”，目标文件不存在，不误报“可能部分生效” |

用例 6 在修改前会失败（旧通知无任何工具报错提示）；修改后通过。其余用例验证本地 runner/bridge 的保守边界，未发现 `not-started` 误判或自动重试。

## 3. 修改范围与行为变化

修改文件（候选提交 `6bbc9cc7731bdf352ed27a0b2cb668bd2a49c0fc`）：

- `overlay/dsh-onebot-qq/lib/async-task-runner.js`：新增 `completedCaveat(task)`，在 `_notificationText` 的 completed 分支与 `_statusDetail` 中追加提示；仅在 `status==='completed' && toolErrors>0` 时输出。
- `patches/dsh-onebot-qq-final-sync.patch`：同步 `lib/async-task-runner.js` 的 final-sync 增量（重新按 post-base+overlay-sync 内容生成该文件 hunk，其余补丁段落未变）。
- `test/t06-d04-d07-execution-defect.test.mjs`：新增上述 7 项离线受控回归。

边界保持：

- 未修改 `bridge.js`、`tools.js`、`task-profile.js`、T02 计量模块、T04 约定模块、`shared/` 契约、`scripts/architecture-boundaries.mjs` 的分类或规则。
- 不改变 task 状态机、取消流程、权限判定、guard、`attempts`/恢复/队列、通知 `deliveryState`、持久化 JSON schema；不新增字段，不自动重试。
- 行为差异仅为：当已完成任务的 `toolErrors > 0` 时，通知和状态查询多一行核对提示；`toolErrors === 0` 的正常完成输出逐字保持。

## 4. 实际验证结果（均本机 Windows Node v22.23.4 离线执行）

| 命令 | 结果 |
|---|---|
| `node --test test/t06-d04-d07-execution-defect.test.mjs` | exit 0；**7 tests / 7 pass / 0 fail**；临时目录自动清理 |
| `node scripts/check-all.mjs` | exit 0；语法 176 文件；补丁覆盖通过（OneBot 36 文件、Life 53 文件+1 原样）；隐私扫描通过；设计基线锁定检查通过；离线 **58 测试文件 / 369 tests / 369 pass / 0 fail / 0 cancelled / 0 skipped / 0 todo**（改动前基线 57 文件 / 362 tests / 362 pass） |
| `cd scripts/ast-audit && npm install --ignore-scripts --no-audit --no-fund --package-lock=false`（仅本地装 Acorn 8.15.0，`node_modules/` 已被忽略，不提交） | 成功；`node scripts/ast-audit/verify.mjs` 两组夹具通过 |
| `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives D:/WB/Temp/2026-12-30-00-11-52/local-archives` | exit 0；OneBot 0.12.1 **36** 文件、Life 2.8.7 **54** 文件逐字节 LF 归一一致；Agreement/memory runtime 通过；rebind 1/1；AST 图 **440 节点 / 1107 边 / 666 外部 / 0 未解析 / 4 动态 / 2 循环**；`ast-regressions={"forbidden":[],"expandedCycles":[]}`；分类 35、未分类 405、缺失分类 0；词法图 440/1106/667/0/6 |

命令（从仓库根执行）：

```bash
node --test test/t06-d04-d07-execution-defect.test.mjs
node scripts/check-all.mjs
cd scripts/ast-audit && npm install --ignore-scripts --no-audit --no-fund --package-lock=false && cd ../..
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives D:/WB/Temp/2026-12-30-00-11-52/local-archives
```

## 5. 风险、未验证与建议

1. **真实 Host 未运行**：本机没有真实 DSH 0.3.0-rc.5 Host/隔离 scratch；新测试全部是受控模拟 + 真实本地 fs，不可替代 `scripts/verify-cde-runtime.mjs` 的 D04/D07 实机结论。D04/D07 在实机验收中仍保持 FAIL。
2. **上游修复仍必需（建议，不在本轮实施）**：首选 `dsh-tools` 在 aborted 返回时保留内层已经明确返回的 partial/unknown 结果（至少保留 `value`/`content`/`meta`，或提供 typed `OutcomeUnknown/Partial`），并保证插件会话事件/工具结果路径可读取 `cancelled`、`operations`、`affectedPaths`；同时回归正常未取消 patch、刚提交后取消、提交中未知等矩阵。
3. **本地后续（需新契约，不在本轮实施）**：待上游 typed 结果可读后，在 `onSessionEvent` 的取消后事件路径上为“已核实部分证据”增加独立、受验证的只读采集与有界持久化，不把它写成成功，也不自动重试；当前取消后事件早退是安全围栏，不能直接放宽。
4. **新增提示的局限**：`completed` 仍可能被模型用错误文本包装；新增一行提示只解决“曾发生工具错误却完全无提示”，不能验证磁盘，也不能判断某次工具错误是否真的产生副作用。完成依据仍须 T06 实际任务场景与独立核验。
5. 未部署、未合并 main/集成分支、未改锁定设计文档、未改 `scripts/architecture-boundaries.mjs` classified、未触碰 T04/T02 与权限/任务核心状态机。
