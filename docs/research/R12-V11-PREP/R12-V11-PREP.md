# R12-V11-PREP｜复杂任务执行器前置核验

日期：2026-12-31（UTC+8）｜性质：只读独立核验 + 合成隔离复现；**未修改产品代码、未启动 T11 重构、未运行真实 Host / QQ / 模型**。

## 0. 结论先行

1. **问题确认（基础完成判定缺口）**：在固定候选 #56（`b32aad24…`）与 #37（`2b5b2b52…`）的同一 `async-task-runner.js`（git blob `427eaff7…`）上，用真实 `AsyncTaskRunner` 复现：**没有启动任何回合（0 事件）、或只有 `turn/end completed` 而 0 工具调用 0 文本、或模型只输出“已创建…”文本但未调用任何工具、或 `turn/end` 原因为 `interrupted`/`forked`/扩展未知 kind、或工具调用没有配对结果时，任务仍被判 `status='completed'`，并发送 `✅ 后台任务 [T1] 已完成 … 任务已完成（模型没有返回可见文本）`。** 18 个合成场景中 10 个为缺陷复现、8 个为对照/边界回归，全部按现状断言通过（见 §2 与 `evidence-pr56.json`、`evidence-pr37.json`）。
2. **根因定位**：`async-task-runner.js:862–878` 的结束分类把除 error/aborted|cancelled/max-tokens/blocked 之外的**一切**（包括 `reason === undefined`、DSH 真实存在的 `interrupted`、`forked` 及插件扩展 kind）落入 `else` → `_finalize(task,'completed')`；`whenIdle()` 在 DSH 中只表示“活动已结束”，不是成功信号；`onSessionEvent` 只记 `_reason`、`_lastText` 与少量计数，**没有完成证据字段或配对校验**；T06 的 `completedToolError` 只改展示文案不改 `task.status`；正常 completed 路径不展示已有 `effectReceipts`；DSH 也不提供任务级的成果核验器。
3. **最小必要修复（基础问题，建议单独立缺陷修复卡）**：① 结束分类 fail-closed（只认显式 `turn/end completed`，缺事件/`interrupted`/`forked`/未知 kind 不得 completed）；② 持久化最小证据字段（`turnEndReason`、`hasVisibleText`、`evidenceKind: none|text-only|tool-observed`），复用已有 `toolCalls/toolResults/toolErrors/effectReceipts`；③ 完成文案分层：无证据不得显示 `✅ 已完成`；无文本但有文件/工具回执不得判失败，也不得写成“模型没有返回可见文本”并隐藏回执；④ `/task status` 与通知同步展示；⑤ 新增负例回归并更新依赖“idle 无 turn/end 即 completed”的旧合成夹具。**不动权限/guard、不加依赖/框架、不改 DSH 上游。**
4. **与 T06/T07 的关系**：**不推翻 #56 已测场景的限定结论**（其材料清单等探针均有真实工具调用 `toolCalls=1`，未走空 idle 路径），但**直接违反 T06 的“交付实际结果和验证依据”与 §4.1“虚报成功即退回相应能力”红线**，也影响 T07/S06 对“哪个动作真正发生”的联合回放解释力；**修复前不得宣称 T06/T07 的完成判定通过**。T06 的 D04/D07 仍 FAIL、E01–E08 仍 BLOCKED、真实 QQ/模型未运行等既有边界不变。
5. **DSH 上游**：有可复用的原语（`turn/end` 显式 reason、`ToolCallRecovery`/`TOOL_OUTCOME_UNKNOWN`、会话事件、fs 观察事件），**没有**任务目标级“完成核验”服务（goal 是模型/用户声明的持久目标；todo 是计划；jobs 的 completed 只代表进程结束）。应复用原语、在 runner 内补小判定，不入 goal-round-driver、不造新执行框架。
6. 建议会话名称：`R12-V11-PREP｜复杂任务执行器前置核验`（平台未提供本会话改名接口，未臆称已改）。

---

## 1. 任务卡、固定对象与读取依据

- 管理 main `bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f`（含 §7 成熟方案复用规范）；已读 `docs/current/management/开发须知.md`（blob `c34583fa4e445bd127cff922aedc14f89435d40e`）、`管理/状态` `management/status@7588abaa843364a94373e08f769a3441455fa831` 的 R12-V11-PREP 任务卡；设计锁定记录与 01/02/04 当前 blob 与锁定指纹一致：01 `8b87958f6ece32057a82e15c7af890ee0e6745ad`、02 `75aaffc5c27c726ce166f43613b59173701d7937`、04 `bc4e08132316cb94053024abafadac53a4d5a9fa`。重点读取 02 T11/S12/S13/§3.1/§4.1、01 §9.1、04 职责/接口/权限/T11。
- 固定参考对象：
  - R11-P11-TASK 选型报告：`b138c2e584af5d9794259543ee112b1acf45eaf9`（`docs/research/R11-P11-TASK/R11-P11-TASK.md`，父提交即 main `bfa9eeb`）。
  - PR #56：`b32aad24f54a49064f06e785b1f38d6da1495c00`（Draft，base `codex/r4-h07-r2-isolated-20261231`）。
  - PR #37：`2b5b2b52367c17ebcb15b478d497f3ae26cb755d`（Draft，base `codex/t06-verify-20261230`）。
  - 四个相关文件在 #37/#56 blob 完全一致（本机复核）：`async-task-runner.js`=`427eaff7d531ab572bc9d949ad8709d33c92f836`、`task-profile.js`=`dd4fe076fcd9eff2258c1f237ed7272ac5fd08a0`、`task-workspace.js`=`04b2ccb18a0fc00ff856d72f8d113611ff3fa182`、`test/t11-complex-task-skill-prep.test.mjs`=`b27c878e7d3f6510d03fb4dec4ee74411c6baf0a`。被核 `async-task-runner.js` 63947 字节，sha256 `638be43b84c66ca18966cf16842c48556acf0e60ecd3789cf38f53886f9cae65`。
  - 参考说明：main 上的同名 runner 是旧版（blob `753b31712a711a51d904f44b486fd31cbc810f56`），同样存在 else→completed 兜底，但缺 #37/#56 的回执与 T06 文案；本轮**只按固定对象 #56/#37 下结论**，未改 main。
- 上游 DSH 对照：本地安装的 `@deepseek-ai/*` 0.3.0-rc.5（源码只读，用于核对 0.3.0-rc.5 的 `dsh-session/src/types.ts`、`dsh-agent-loop/src/agent.ts` 与相关 README）；GitHub 固定 `deepseek-ai/deepseek-harness@c66d0951286d8351e85186dc50d660ae2703ba4c`（2026-12-29，0.4.1-alpha.1）确认 `TurnEndReasonMap` 相同；**未运行上游**。
- 本机环境：Windows / Node v22.23.2（x64），git 为 `D:\AI\p0-acceptance-20261229-r3\tools\mingit\cmd\git.exe`；无网络模型、无新安装依赖、无真实账号操作。

## 2. 复现方法、证据等级与结果

**证据等级：合成隔离（synthetic isolated）**。脚本 `docs/research/R12-V11-PREP/repro-r12-v11-prep.mjs` 只读导入固定候选的真实 `AsyncTaskRunner`；`launchAgent` 为受控脚本句柄（模拟 DSH handle 生命周期 + 合成 `session/event`），临时文件写在 OS 临时目录并在结束时删除。**不是真实 Host、不是真实 QQ、不是真实模型**；结论限于 runner 的完成判定逻辑。

复跑命令（本轮实际执行）：

```powershell
node docs/research/R12-V11-PREP/repro-r12-v11-prep.mjs `
  --runner <固定#56或#37的>/overlay/dsh-onebot-qq/lib/async-task-runner.js `
  --candidate "PR#56 b32aad24..." --out docs/research/R12-V11-PREP/evidence-pr56.json
```

- #56 与 #37 两棵只读 worktree 各跑一遍：均 **18/18 PASS**（PASS=断言成立；`kind=repro` 的断言成立代表“缺陷可复现”，不是功能通过），runner sha256 两者相同 `638be43b…`。耗时约 1.4s/轮（Windows Node 22.23.2，非性能结论）。
- 同时重跑固定候选自带的 12 个任务相关测试文件（`qq-task-outcome` 4、`qq-task-interrupted-effects` 4、`qq-task-runtime-context` 3、`async-task-runner-followup` 2、`qq-task-followup-boundaries` 5、`async-task-admin` 4、`task-runtime-guard` 12、`acceptance-ab-task-lifecycle` 12、`task-guard-integration` 15、`qq-task-late-handle` 6、`t11-complex-task-skill-prep` 4、`t06-d04-d07-execution-defect` 9）：**80/80 PASS**。说明现有套件没有覆盖“空 idle / 无工具无成果”的负例，且部分合成夹具本身依赖旧默认（见 §9.4）。

| 场景 ID（类型） | 合成输入 | 实际观察（#56 与 #37 完全一致） | 判定 |
|---|---|---|---|
| `R1-idle-no-events`（repro） | handle `whenIdle` 立即返回；**0 条 session 事件** | `status=completed`；`toolCalls=0 toolResults=0 toolErrors=0 turnsStarted=0`；`result="任务已完成（模型没有返回可见文本）"`；通知 `✅ 后台任务 [T1] 已完成（耗时 1ms）…`；`/task status` 返回 `completed`；持久化 `status=completed`；二次 `_finalize` 被忽略 | **缺陷复现**：无回合、无工具、无成果仍完成 |
| `R2-text-only-operation-prompt`（repro） | 操作类 prompt；`turn/start`+`step/start`+assistant 文本“已创建 note.txt 并写入 hello，文件已核对。”+`turn/end completed`；**0 tool** | `status=completed`，`toolCalls=0 toolResults=0`，通知 `✅ … 已完成` + 模型文本 | **缺陷复现**：模型文字被当作成功 |
| `R3-empty-completed-turn`（repro） | 空回合：只 `turn/start`+`step/start`+`turn/end completed` | `status=completed`，`result` 为固定句“任务已完成（模型没有返回可见文本）”，通知 `✅` | **缺陷复现** |
| `R4-unhandled-turn-end-reasons`（repro） | `turn/end` reason = `interrupted` / `forked` / 扩展未知 `plugin-extended-stop` | 三种均 `status=completed`，`result` 固定完成句，通知 `✅` | **缺陷复现**（DSH 真实 `TurnEndReasonMap` 含 interrupted/forked） |
| `R5-tool-error-completed-status`（repro） | `tool/call`+`tool/result isError=true`+文本+`turn/end completed` | 通知已按 T06 修复为 `⚠️ … 执行结束，实际结果待核对（工具调用报错）…`；但 `task.status`、持久化 `status`、`/task status` 返回的 `task.status` 仍全为 `completed`，无完成依据字段 | **T06 只改展示不改状态/依据**（残留缺口） |
| `R6-tool-call-without-result`（repro） | 1 次 `tool/call`、0 次 `tool/result`、文本“完成了。”、`turn/end completed` | `status=completed`，`toolCalls=1 toolResults=0 toolErrors=0`，通知 `✅ … 已完成` | **缺陷复现**：未配对调用仍成功 |
| `R7-uncorrelated-session-events`（repro） | handle `sessionId=''`；`onSessionEvent` 收到 error `turn/end`（被 bySession 丢） | `still completed`，`turnsStarted=0`，通知 `✅` + 固定句 | **缺陷复现**：事件关联丢失后静默判完成 |
| `C1-pure-chat-text-reply`（control） | 纯对话 prompt；文本回复+`turn/end completed`；0 tool | `completed`，`✅`，`toolCalls=0` | 对照：纯对话文本完成合理 |
| `C2-action-prompt-no-evidence-fields`（repro） | 操作 prompt + 仅文本“已完成。”；查 `_plain` 字段 | `completed`；持久化 keys 中无任何 `verif/evidence/goal/criteria/requires/completionBasis/revision` 字段（`executionMode=complex` 只是关键词分级） | **无任务类型/证据维度字段** |
| `E1-verified-file-no-visible-text`（repro） | 真实临时文件写入 `work/note.txt`（sha256 `144536e6…` 与实际一致）；`recordFsObservation present, version=sha` 返回 true；`tool/call apply_patch`+`tool/result ok`+`turn/end completed`；**无 assistant 文本** | `status=completed`，`toolCalls=1 toolResults=1`，`effectReceipts=[{path:'work/note.txt', kind:'present', version:sha}]` 已持久化；但 `result="任务已完成（模型没有返回可见文本）"`，通知与 `/task status` 均为该句，**通知/详单均不含“宿主文件观察回执”** | **缺陷复现**：有已验证产物却写成“没有返回可见文本”，回执被隐藏；若仅按“无文本→失败”修会错杀此场景 |
| `S1-cancel-queued`（control） | 并发 1；第二个排队取消 | `cancelled`+`effectStatus=not-started`；仅启动 1 个 Agent；首任务正常 `completed` | 正常 |
| `S2-cancel-running-partial-write`（control） | 运行中已写 `a.txt`、1 次 tool/call 后 `/task cancel` | `cancelled`+`effectStatus=unknown`；通知 `🛑 … 实际操作结果待核对…`；文件 `after-a` 仍在盘上 | 正常（保守） |
| `S3-turn-error`（control） | `turn/end error`“simulated boom” | `failed`，`error=simulated boom`，`effectStatus=unknown`，通知 `❌ …执行失败` | 正常 |
| `S4-timeout`（control） | `timeoutMs=60`，whenIdle 不返回 | `failed`，`error="后台任务超时（60ms）；已请求取消"`，`effectStatus=unknown` | 正常 |
| `S5-delivery-outcome-unknown`（control） | 通知发送抛错（回执成功、通知失败） | `deliveryState=outcome-unknown`，`notified=true`；`notifyPending()` 不再重发（调用数 2→2） | 正常（不盲重发） |
| `S6-whenIdle-throws`（control） | `whenIdle()` reject “idle boom” | `failed`，`error=idle boom`，`effectStatus=unknown` | 正常 |
| `P1-restart-no-resume`（control） | 预置状态文件：T1 `running`（toolCalls=1）、T2 `queued`；新 runner 启动 | 仅启动 `['T2']`；T1 `failed`（“宿主重载或重启时任务尚未完成，已中断。”）+`effectStatus=unknown`；T2 走 `turn/end completed` 后 `completed`；T1 通知补发恰好 1 次、第二次 `notifyPending` 幂等；T1 持久化 keys 无任何 step/goal/resume 字段 | 正常（不重放、无断点续做） |
| `P2-duplicate-identical-requests`（repro） | 相同 prompt 连发 2 次 `/task` | 创建 `['T1','T2']` 两个任务、2 次 launch、均 completed；无请求幂等键/去重 | 现状记录（显式两次 `/task`；重复执行防护仅覆盖重放/终态） |

## 3. 根因定位（固定候选 #56/#37 同 blob）

### 3.1 结束分类 fail-open

`overlay/dsh-onebot-qq/lib/async-task-runner.js:862–878`：

```js
const reason = task._reason;
...
} else if (reason?.kind === 'error') { ...failed... }
} else if (reason?.kind === 'cancelled' || reason?.kind === 'aborted') { ...cancelled... }
} else if (reason?.kind === 'max-tokens') { ...failed... }
} else if (reason?.kind === 'blocked') { ...failed... }
} else {
  const result = String(task._lastText || '').trim();
  await this._finalize(task, 'completed', { result: result || '任务已完成（模型没有返回可见文本）' });
}
```

- `_reason` 只在 `onSessionEvent` 收到 `turn/end` 时赋值（`:937–939`），从未被观察时是 `undefined` → 落入 `else`。
- DSH `TurnEndReasonMap`（rc.5 `dsh-session/src/types.ts:201–230`，上游 `c66d095` 同）还有 `interrupted`（崩溃孤儿回合被补写 closer）与 `forked`（fork seed 闭合）以及插件扩展 kind；这些全部落入 `else` → `completed`。
- `whenIdle()` 在 DSH 中只等 `activityDone`（`dsh-agent-loop/src/agent.ts:256–261`），且 `kick()` 把失败/取消都吞在驱动边界（`agent.ts:271–284`），**不返回成功信息**；`bridge.js:690–693` 的 `whenIdle` 包装器仅 `finally { checkAuthority(); stopWatching() }`，也不产生 reason。因此“idle 返回”不能作为完成证据。
- 还有三条“事件被静默丢弃但 idle 照常返回”的路径：`sessionId` 为空（`sessionOf(handle)` `:661`，`bySession` 不登记，`:752–755`）；`validateEventContext` 因账号/连接/上下文瞬时不符返回 false（`:901–910`）；`cancelRequested`/`authorityLost`/非管理员等过滤（`:899`）。任一情况下 `_reason` 永远为 undefined → `completed`（`R7`）。

### 3.2 `completed` 的语义不是“目标达成”

- DSH 的 `turn/end {kind:'completed'}` 只表示 agent loop 正常结束当前回合（模型某一步未再发起 tool call 或显式停止）；它**不检查任务目标、产物或回执**。runner 也没有做任何额外检查。固定候选源码 `:69–72` 的 T06 注释自己写明：“A completed turn only proves the agent stopped…Persisted task.status stays 'completed'; only display strings are neutral.”——即候选作者已知道该语义，只是把 T06 修复限制在展示层。
- 不能以“工具运行成功”替代目标核验（01 §9.1），但当前连“是否发生过工具调用/是否有回执/是否与目标有关”都不区分。
- `completedToolError()`（`:74–76`）只按 `toolErrors > 0` 修改展示文案（`_label` `:501`、`_statusDetail` `:514–517`、`_notificationText` `:961–965`），`task.status`、持久化 `status`、`/task status` 返回的 `status` 仍是 `completed`；`effectStatus` 仅在 failed/cancelled 写（`_finalize` `:944`、`_plain` `:382`）。
- 正常 completed 路径 `_notificationText` `:966` 用 `resultForDisplay`（含固定句）且不附回执：`effectNotice` 对 completed 只在 `completedToolError` 为真时返回 receipts（`:60–68`）；所以 E1 的 1 条 `present` 回执被隐藏，展示成“模型没有返回可见文本”。
- 无 `toolCalls` 与 `toolResults` 配对校验：`toolCalls=1/toolResults=0` 仍 `completed`（R6）；DSH 对未回答的 tool call 本来有 `TOOL_OUTCOME_UNKNOWN`/`TOOL_NOT_STARTED` 语义（见 §7），runner 未对齐。

### 3.3 状态/持久化里没有可承载“完成依据”的字段

`_plain`（`:365–391`）与 `_restore`（`:271–354`）只恢复/持久化 5 个 lifecycle 状态与计数、`result`/`error`、`effectStatus`（仅 failed/cancelled）、`effectReceipts` 等；没有 `turnEndReason`、`hasVisibleText`、`evidenceKind`/`completionSpec`/`revision`/`goal`。因此即使想改展示，也没有可回放、可审计的“为什么判完成”的字段。

## 4. 现有执行器、任务状态、回执与 Skill 入口审查

| 层 | 现状（#56/#37） | 与完成判定的关系 |
|---|---|---|
| 执行器 | `AsyncTaskRunner`（`/task` 接单、队列、并发默认 2、超时、持久化 `onebot-async-tasks.json`、取消、followup、通知独立投递）；`bridge.launchTaskAgent`（`bridge.js:525–723`）复用真实 DSH Agent/preset/工具 guard/工作区，`handle.cancel` 清 owned jobs + 500ms 权限检查；`task-profile.js` 提供 `classifyTaskComplexity`（`standard/complex`，仅提示）、`buildTaskExecutionPrompt`、`createTaskRuntimeGuard`；`task-workspace.js` 严格挂载/解绑 | 完成判定只发生在 `AsyncTaskRunner._run` 收尾（`else` 兜底），没有独立 verifier；`whenIdle`/`turn/end` 是唯一输入，且 fail-open |
| 任务状态 | `queued → running → completed｜failed｜cancelled`（`_terminal` `:355`）；`_restore` 仅接受这 5 个（`:292`）；`attempts` 恒为 1（无重试/重放） | 01 §9.1 要求至少区分“已接受、执行中、等待必要信息、结果待核实、已验证完成、失败和取消”；当前缺 `waiting-input`、`awaiting-verification`、`verified-completed`/partial，且 `completed` 混用“回合结束”与“已完成” |
| 接单回执 | `_handleStart` `:488–491`：发送“已接单 Tn…”并记 `receiptMessageId`（值为 `'sent'` 占位） | 只证明已受理，不是完成证据 |
| 结果回执 | `recordFsObservation`（`:182–228`）：仅接受 `actor.name==='apply_patch'`、有 `callId`、`actor.agent.session` 与运行中任务 handle 同一对象、`present/absent` 且 path≤1024；最多保存 64 条（超出 `effectReceiptsTruncated`）；恢复时 `callId≤128` 过滤（`:310–326`）。`effectStatus` 仅 failed/cancelled，值 `unknown`/`not-started`（`:43–47`）。`deliveryState` 六态（`:17–24`）独立于结果 | 回执只在 `completedToolError`/failed/cancelled 展示（`:60–68`），**从不参与完成判定**；正常 completed 隐藏回执；没有“回执→完成依据”的绑定/核对 |
| 通知投递 | `_deliverNotification` `:973–1008`：claim→发送→`sent-confirmed`/`outcome-unknown`；`outcome-unknown` 不重发；`notifyPending` 仅补未通知终态 | 与结果分开是对的（S5/P1 验证）；不影响完成判定缺陷 |
| Skill 入口 | `buildTaskExecutionPrompt`（task-profile.js:13）：只在提示词层指导按需调用 `skill` 工具、显式请求才轻量创建 Skill、Skill 不等于权限；`hasTaskSkillTool`/`hasTaskSkillAuthoringTool`（:25/:34）检查实际工具视图；bridge `:585–593` 记录可用性；t11 预备测试 4/4。DSH `dsh-skill`/`dsh-skill-filesystem` 目录发现 + 按需加载（T06/T11 报告 §4） | 无任务 ledger 中的 Skill 字段/来源/验证证据；完成判定与 Skill 无耦合；符合既有 T11 前置范围，但不补完成判定缺口 |
| 任务所有权/完成判定所有权 | 当前“完成”由 `AsyncTaskRunner` 在收尾时根据单条 `turn/end` 原因/缺省推断；DSH 只提供事件事实；`task-profile`/bridge 不参与；无独立核验者 | 唯一写入者仍是 runner；修复只需在同文件收口，无需新组件；T11 再引入 `completionSpec/verifyGoal` 的正式所有权划分 |

## 5. 纯对话任务 vs 需要实际外部操作；无可见输出 vs 无执行证据

| 情形 | 场景/实测 | 应有判定（最小语义） | 当前判定 |
|---|---|---|---|
| 纯对话任务（无需外部操作），有文本回复 | `C1`：`turn/end completed`+文本+0 tool | 可视为已完成（回复型）；不应强迫工具调用 | `completed`（合理） |
| 需要外部操作，但模型只输出“已创建…”文本、0 tool call/0 回执 | `R2`、`C2` | **不得**称“已完成/有实际效果”；只能显示“仅文本、无实际执行证据，待核实” | `completed`+`✅ 已完成`（**错**） |
| 空回合/空 idle（无文本、无工具、无回合或回合空转） | `R1`、`R3`、`R7` | 不是完成；应 failed/未知待核实 | `completed`+固定句（**错**） |
| 已验证文件成功生成，但**无聊天文本** | `E1`：真实临时文件 sha256 与 `effectReceipts.version` 一致、`toolResults=1`、`present` 回执 1 条 | **不得判失败**；状态可为 completed，但必须展示“无文本输出 + 已有回执/版本”，不能写成“模型没有返回可见文本”，也不能隐藏回执 | `completed` 但 `result`/通知=`任务已完成（模型没有返回可见文本）`、无回执展示（**表达错**） |
| 有工具报错 | `R5` | 不显示成功；待核对（T06 已做展示）；状态/依据应可区分 | 通知已中性，但 status 仍 `completed` 且无证据字段（**半修**） |
| 工具调用未配对结果 | `R6` | 至少 `unknown/待核实`（对齐 DSH `TOOL_OUTCOME_UNKNOWN`），不得 ✅ | `completed`+`✅`（**错**） |

关键点：**不能用“要求必须 toolCalls>0”一刀切**（纯对话无工具是正常路径，会错杀 C1）；**也不能用“必须有可见文本”**（E1 有真实产物无文本，会错杀）。最小修复用**证据类型分层**（none / text-only / tool-observed）而非提示词关键词分类；显式“任务完成标准/纯对话声明”留给 T11 的 `completionSpec`。

## 6. 取消、失败、超时、未知结果、重复执行、断点续做

| 维度 | 实测 | 结论/缺口 |
|---|---|---|
| 取消 | S1 排队取消 `cancelled+not-started`、不建 Agent；S2 运行中工具已写盘后取消 `cancelled+unknown`、通知“可能部分生效…先核对”、盘上保留写入 | 行为正确（保守）；不宣称回滚 |
| 失败 | S3 `turn/end error`→`failed`+`unknown`+错误传播；S6 `whenIdle` 抛错→`failed`+`unknown` | 正常 |
| 超时 | S4 `60ms`→`failed`（后台任务超时）+`unknown`，handle.cancel 被调 | 正常 |
| 未知结果 | `unknown` 仅覆盖 failed/cancelled 的 `effectStatus`；`turn/end interrupted/forked/未知 kind` 与“无证据 completed”不标 unknown（R4/R1/R3）；`deliveryState=outcome-unknown`（S5）正确不重发 | **缺口**：完成判定侧的 unknown 缺失 |
| 重复执行 | 重启：running→failed+unknown，**不重放**（P1）；重复 `_finalize` 幂等（R1）；`notifyPending` 幂等一次（P1）；迟到 handle/会话占用/迟到事件由既有测试 6/6 覆盖；相同 prompt 两次 `/task` 产生两个独立任务、无请求幂等键（P2） | 重放防护正常；重复 `/task` 为显式两任务（现状记录）；无重试即无重复副作用路径 |
| 断点续做 | 无 step/checkpoint 字段（P1 `resumeKeys=[]`）；重启 running 直接 failed+unknown；followup 仅运行中同任务追加文本（T07 已做） | **未实现，属 T11 范围**（步骤/修订/证据恢复；不盲重试） |

## 7. 是否影响现有 T06/T07 验收

- **T06 验收原文**（02 §T 表）：在隔离素材目录完成按时长清单，“**交付实际结果和验证依据**”；通过依据含“原件不变，顺序正确，失败条目明确，向正确对象交付。结果生成与通知失败可以分别恢复”。§4.1 明确：**任何一次虚报成功**都退回相应能力，缺证单列、不能折算部分通过。
- #56 已有 T06 证据（`docs/T06_T11_REAL_HOST_VERIFICATION_20261230.md`、`docs/T07_JOINT_REPLAY_20261230.md` §3.2）：`verify-t06-material-list-host.mjs pass=true`（4 子项）——材料清单任务真实走 pwsh/ffmpeg，**`toolCalls=1, toolErrors=0`**；取消/effectStatus unknown、followup、通知恢复均只在被测路径成立。它们**没有**覆盖“空 idle / 0 工具 / 无文本 / interrupted 原因”的负例，因此**与本次缺陷不矛盾，但也不构成完成判定通过的证据**。
- **影响结论**：
  1. **T06**：完成判定缺口直接落在 T06 的“验证依据”和“虚报成功=退回”红线内，属于 **T06 验收前必须补的负例门禁**（离线 + 真实 Host 脚本化 LLM 各一）。修复前 T06 只能按“已测场景限定通过”，不能宣称完成判定通过。
  2. **T07**：S06“停止与未知结果”要求“取消有效、能区分已做和未做；已完成只补通知，结果不明先核对；不把‘不知道’说成成功”；T07 通过依据要求“能完整解释…哪个动作真正发生、为什么没有重复或越界”。当前 runner 会在无动作时报告“已完成”，使联合回放的结论链不可信。现有 L1 联合回放脚本大多数任务显式发 `turn/end completed`（`scripts/t07-joint-replay.mjs:295–296, 369–370, 1108–1109`），正例不受直接影响；但“终态 completed”的期望（`docs/fixtures/t07/expected/s01,s02,s06-expected.json`）在修复后需确认仍由真实 turn/end 支撑，且须新增无证据负例。T11 依赖 T07，**完成判定基础缺口应在 T11 前闭合**。
  3. **不改变**：T06 的 D04/D07 仍 FAIL（上游 pipeline 丢弃部分结果）、E01–E08 仍 BLOCKED、真实 QQ/模型/T07 放行等既有结论均不变；#56 其它组合验收（A01/T02 离线链等）不受本缺陷推翻。

## 8. DSH 上游现有解决机制调查（固定上游 c66d095 / 本机 rc.5）

| 上游机制（证据来源） | 语义/边界 | 对本案的复用裁决 |
|---|---|---|
| `turn/end` + `TurnEndReasonMap`：`completed / aborted / blocked / error / max-tokens / interrupted / forked`（rc.5 `dsh-session/src/types.ts:198–233`；上游 c66d095 同文件） | 回合结束的显式、可持久事件；`interrupted` 是崩溃孤儿回合被恢复补写的 closer；`completed` 仅表示本次回合正常收尾（模型后续不再调用工具/停止），**不是目标达成** | **直接复用**。runner 应以“观察到 `turn/end` 且 reason 属于明确集合”为边界；`interrupted`/`forked`/未知 kind/缺失一律不判完成。`turnEndReason` 持久化 |
| `whenIdle()`（rc.5 `dsh-agent-loop/src/agent.ts:256–261`、`kick()` `:271–284`） | 仅等待 `activityDone`，错误/取消在驱动边界被包含；resolve `void`，不携带原因 | **不得当成功信号**；只用于收尾清理（现 runner 却把无 reason 的 idle 当 completed） |
| `ToolCallRecovery` / `TOOL_OUTCOME_UNKNOWN` / `TOOL_NOT_STARTED`（rc.5 `dsh-session/README.md:138–144, 221`；`dsh-agent-loop/README.md:121`） | DSH 已对“记录了 tool/call 但无 result”给出 outcome unknown 文案；不自动重试有副作用的操作 | **直接复用其语义/词汇**：runner 判完成时若 `toolCalls>toolResults` 或缺少 tool/result，按 unknown/待核实处理，不判成功（最小修复只做配对/计数与展示，不改 DSH） |
| `dsh-goal` / `dsh-tool-goal` / `dsh-goal-round-driver`（rc.5 README；上游 `packages/goal/*`） | 单 session 一个持久目标（active/paused/blocked/complete）；complete/block 由模型或用户通过工具声明；服务本身“不调度工作”；自动 round driver 另有包 | **不作完成核验器**：goal=模型/用户声明，不是证据。T11 可考虑只读投影目标，不引入自动 round driver；当前不接 |
| `dsh-tool-todo`（rc.5 README 61/65/113 行） | 模型整单替换的任务列表，`pending/in_progress/completed` 是展示/计划快照，`todo/write` 只是会话事件 | 仅计划展示；**禁止作为执行收据或完成依据** |
| `dsh-jobs` / `dsh-jobs-local` / `dsh-tool-jobs`（rc.5 README 32 行） | 进程内后台 Job 注册表；终态 `completed/killed/failed` 表示 producer settle/退出；重启丢失 | 可复用于并发/取消清理（现有）；**不是任务成果核验** |
| `dsh-skill` / `dsh-skill-filesystem` / `dsh-tool-skill`（rc.5 README；T06/T11 报告 §4） | 发现/加载 `SKILL.md` 正文；方法文本，不带权限 | **已是当前 Skill 入口**（S13 仍待 T11）；与完成判定无关 |
| `dsh-user-questions` / `ask_user_question` | 回合内向人提问/阻断等待 | T11 的 waiting-input/澄清可参考；非完成证据 |
| `dsh-session-checkpoint-policy` | 模型请求与工具副作用前的语义持久化点 | 不是完成核验；T11 的持久化恢复可参考 |
| `dsh-experimental-auto-review` | 按工具的 LLM 权限复核（Auto 预设） | 不相关（且不引入额外 LLM 调用） |

**结论**：DSH 上游不存在“任务完成/成果核验”现成服务；最接近的只是 `turn/end` 原因与 `TOOL_OUTCOME_UNKNOWN` 语义。可行路线是**不加新依赖/框架**，在现有 runner 内补 fail-closed 判定与证据分层，直接复用已订阅的 session events 与 #37 的 `effectReceipts`（fs/observed 正向回执）——这也是 §9 的推荐。

**许可记录**：本项目 LICENSE 为 MIT；`NOTICE.md` 记 `dsh-onebot-qq` 0.12.1 BSD-3-Clause、`dsh-dafeiyu-life` 2.8.6 MIT（全文在 `third_party/`）；本地 DSH 0.3.0-rc.5 各包 `package.json` `license: MIT`（dsh-agent-loop/dsh-session/dsh-goal/dsh-jobs/dsh-tool-todo/dsh-skill）；R11 报告记上游 fixed commit `c66d095` 为 MIT。许可暂不作为技术选型淘汰条件；若要实际复用/再分发上游 0.4.1-alpha.1 代码，需在固定版本下复核其 LICENSE/NOTICE、依赖许可与预览版兼容承诺（本轮未下载/再分发任何上游新包）。

## 9. 最小必要修复方案（建议，未实施）

### 9.1 现在必须修（当前基础问题）：范围限定在一个文件 + 测试

1. **结束分类 fail-closed**（`async-task-runner.js:862–878`）：
   - 仅当 `reason?.kind === 'completed'` 进入“完成候选”；`error/aborted/cancelled/max-tokens/blocked` 保持现有 failed/cancelled 分类；
   - `reason === undefined`（idle 无结束事件）→ **不得 completed**：`_finalize(task,'failed',{error:'未观察到回合结束事件，结果待核实（不视为已完成）'})`（或 T11 引入的 unknown 终态；最小修复先用既有 failed 字段承载，effectStatus 由现有 `interruptedEffect` 得 `unknown`）；
   - `interrupted` → failed/unknown “回合被中断（崩溃/恢复标记），结果待核实”；`forked` 与未知扩展 kind → 同样非 completed；`turnEndReason` 原样/归一化记录。
2. **持久化最小完成依据字段**（`_plain` 增可选字段，旧 reader 忽略；`_restore` 兼容旧记录缺失→按最保守展示）：
   - `turnEndReason: 'completed'|'error'|'aborted'|'blocked'|'max-tokens'|'interrupted'|'forked'|'missing'|string`
   - `hasVisibleText: boolean`（记录是否看到非空 assistant text；不要从 `result` fallback 反推）
   - `evidenceKind: 'none' | 'text-only' | 'tool-observed'`（派生：有 `toolResults>0` 或 `effectReceipts`>0 为 tool-observed；否则有文本为 text-only；否则 none。若 `toolCalls>toolResults` 标记 `toolUnpaired:true`）
   - 复用现有 `toolCalls/toolResults/toolErrors/effectReceiptCount/effectReceipts`；**不要**把 `decideCompletion` 放到 display 层。
3. **完成展示分层**（`_label`、`_statusDetail`、`_notificationText`；`resultForDisplay`）：
   - `completed` + `evidenceKind==='none'`：`_label='⚠️ 执行结束，无执行证据'`；通知不得含 `✅|已完成`；详单写明“无可见输出，且未观察到工具调用或文件回执，不能视为已完成”；`result` 不再写固定句。
   - `completed` + `evidenceKind==='text-only'`（无声明任务类型时）：通知标题“已回复（仅文本，未观察到实际执行）”，不写 `✅ 已完成`、不宣称外部效果；纯对话（C1）可保留文本与 completed 生命周期。
   - `completed` + `evidenceKind==='tool-observed'` 且 `toolErrors===0`：可显示成功/执行结束，并**附已有 `effectReceiptNotice`**；无文本时写“执行结束（无文本输出）；已有 N 项工具/文件回执”，**不得**写“模型没有返回可见文本”；有 `toolErrors>0` 走 T06 现文案不变。
   - `toolUnpaired`（`toolCalls>toolResults`）→ 按待核实/unknown，不得 `✅`。
   - `/task status` 的 `task` 返回对象与 `_statusDetail` 同步输出这些字段/文案；`/task cancel` 已终态文案同步（沿用 completedToolError 分支模式）。
4. **兼容与回归夹具**：
   - 旧持久化记录（无新字段）在恢复时：若 `status==='completed'`，展示按“旧记录，无完成依据”保守标注，不迁移推断为 verified；
   - 更新现有合成夹具：`test/qq-task-late-handle.test.mjs`（3 处 `idle.resolve()` 无 turn/end）、`test/acceptance-ab-task-lifecycle.test.mjs`（B07 的 `whenIdle: async()=>{}`、B11 的仅 `assistant/message` 文本）、以及 `t06-d04-d07-execution-defect.test.mjs`/其它直接 `whenIdle: async()=>{}` 且期望 completed 的用例：**补发显式 `turn/end {kind:'completed'}`**（或按新语义改期望），不得放宽产品判定迁就测试；
   - 新增 `test/r12-v11-completion-evidence.test.mjs` 固化 R1/R2/R3/R4/R5/R6/R7/E1/C1/P1 观测；
   - 重新生成 `patches/dsh-onebot-qq-final-sync.patch` 对应段并跑 `scripts/verify-patch-apply.mjs` 逐字节。
5. **不改**：权限/guard、`createTaskRuntimeGuard`、`classifyTaskComplexity`、队列/并发/超时/取消/投递状态机、`effectStatus` 既有取值、DSH 版本与上游源码、`/task` 命令语法；不新增依赖、模型调用、存储或新调度器。

### 9.2 明确留待 T11 正式开发（不在本基础修复内）

- `revision`/`completionSpec`/`verifyGoal`/`commitEvidence` 证据账本与目标核验（多步 DAG、输入指纹、失效重算、部分完成、`verified-completed`/`awaiting-verification`/`partial` 状态）。
- `waiting-input` + `requestClarification/answer`；followup 的版本化与失效；步骤级 `effectId/attemptId/claim` 幂等与**断点续做**（先核对 unknown 再决定，不盲重试）。
- 显式任务类型/验收标准声明（纯对话 vs 外部操作），内容级验证（排序/原件 hash/失败条目/收件人）、S13 Skill 生成/复用绑定与权限、并发取消 fence。
- 全状态机扩展（01 §9.1 七态）与 UI/命令文案体系；真实 Host/QQ/模型端到端验证。

## 10. 基础问题 vs T11 边界一览

| 项 | 当前基础问题（建议本轮修） | T11 正式开发 |
|---|---|---|
| 结束证据 | fail-closed：缺/`interrupted`/`forked`/未知 kind 不判完成；持久化 `turnEndReason` | 目标/修订版本与完成条件 `completionSpec` |
| 结果证据 | `hasVisibleText`/`evidenceKind`；回执在 completed 展示；未配对 tool call→待核实 | 证据账本、内容 hash/排序/失败项等实质核验、`verified-completed` |
| 状态语义 | 不改 5 态生命周期；仅分离展示/依据字段 | 7 态与步骤级状态、部分完成、等待输入 |
| 恢复 | 保持“重启 running→failed+unknown、不重放” | 断点续做、步骤级恢复/重算、claim/attempt 幂等 |
| 任务类型 | 不靠关键词硬分；按证据类型分层展示 | 显式完成标准/纯对话声明、计划注册 |
| Skill | 现状保留（提示词 + 工具检查） | S13 生成/读取/绑定与验证 |
| 测试 | 新增负例 + 更新旧夹具 | 多步/并发/撤权/真实 Host 联合验收 |

## 11. 建议开发任务卡与验收标准

已另存：`docs/research/R12-V11-PREP/R12-V11-PREP-task-card.md`（可直接转主控立项）。摘要：

- **建议编号**：`R12-V11-FIX`（名称待主控定）；**类型**：基础缺陷修复（不做 T11 重构）。
- **固定基线**：#56 `b32aad24…`（或 #37 `2b5b2b52…`；runner blob `427eaff7…`）；单分支小改；允许改 `overlay/dsh-onebot-qq/lib/async-task-runner.js`、对应 `patches/dsh-onebot-qq-final-sync.patch` 段、`test/*`、文档；不得改权限/guard/上游/其它候选/设计。
- **交付**：实现 + 新回归测试 + 更新夹具 + 补丁一致性 + 报告；**不得**用模拟结果冒充真实 Host。
- **核心验收（AC，详见任务卡）**：
  - AC1 无回合/无事件 idle → 非 completed、通知/状态无 `✅/已完成`、`turnEndReason='missing'`；
  - AC2 操作 prompt 仅文本 0 tool → 不显示 ✅/已完成，显示无实际执行证据；
  - AC3 纯对话文本回复 → 可 completed/已回复，不判失败；
  - AC4 真实临时文件 sha 与回执 version 一致但无文本 → completed，不出现“模型没有返回可见文本”作为结果说明，通知/详单展示 1 项回执；
  - AC5 `interrupted`/`forked`/未知 kind → 不 completed且保留原因；
  - AC6 `toolErrors>0` 保持 T06 中性文案（不回归）；未配对 tool call → 待核实/unknown；
  - AC7 sessionId 缺失/事件失联 → 不 completed；
  - AC8 既有 12 文件 80 项 + 新增全部通过；`check-all` 与 patch-apply 通过；
  - AC9 取消/失败/超时/unknown/delivery/重启不回归（S1–S6、P1）；
  - AC10 真实 Host 脚本化 LLM 空回合复核不得判完成、既有 material-list host probe 仍 pass；未执行真实 QQ/模型需如实声明。

## 12. 未执行 / 不宣称 / 回退说明

- **未执行**：真实 Host 探针（DSH 0.3.0-rc.5）、真实 QQ、真实模型、端到端；未运行 `node scripts/check-all.mjs` 全量（只跑 12 个任务测试文件 80/80）；未改任何产品代码/补丁/设计/main/PR；未提 PR（仅新增研究分支及一次 #56 汇总评论，按任务卡要求）。
- **不宣称**：18/18 仅为合成断言成立（其中 10 项是缺陷复现，不是功能通过）；不宣称 T06/T07/T11 已通过或已放行；不宣称“验证已生成文件=任务目标已完成”（`effectReceipts` 只证明文件 `present` 与版本观察，不等于内容/目标正确——与 #37/T06 既有保留一致）。
- **回退**：本交付仅为 docs/research 下的报告、脚本与合成证据（新分支 `codex/r12-v11-prep-20261231`）；不触运行态/生产，无回退动作；若不采用，直接丢弃该研究分支即可。

---

### 附：证据文件

- `docs/research/R12-V11-PREP/repro-r12-v11-prep.mjs` — 可复跑脚本（18 场景，check 断言，`--runner/--candidate/--out`）。
- `docs/research/R12-V11-PREP/evidence-pr56.json` — #56 固定候选 18/18 合成证据（含 runner sha256、逐场景 observations/checks）。
- `docs/research/R12-V11-PREP/evidence-pr37.json` — #37 固定候选 18/18 合成证据（runner sha256 同 #56）。
- `docs/research/R12-V11-PREP/R12-V11-PREP-task-card.md` — 建议开发任务卡与 AC。
