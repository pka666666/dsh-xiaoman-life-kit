# 建议开发任务卡：AsyncTaskRunner 完成判定 fail-closed 与无证据成功展示修复

| 字段 | 内容 |
|---|---|
| 建议编号 | `R12-V11-FIX`（编号/名称由主控确定） |
| 来源 | `R12-V11-PREP`（报告：`docs/research/R12-V11-PREP/R12-V11-PREP.md`） |
| 类型 | 基础完成判定缺陷修复（小改；**不是** T11 正式重构） |
| 固定基线 | PR #56 `b32aad24f54a49064f06e785b1f38d6da1495c00`（PR #37 `2b5b2b52367c17ebcb15b478d497f3ae26cb755d` 同一 runner blob `427eaff7d531ab572bc9d949ad8709d33c92f836`）；从该基线切新分支，不覆盖 #56/#37 候选 |
| 涉及文件（允许） | `overlay/dsh-onebot-qq/lib/async-task-runner.js`；`patches/dsh-onebot-qq-final-sync.patch`（仅对应段）；`test/*`（新增回归 + 既有夹具同步）；`docs/*`（报告） |
| 禁止 | 不改权限/授权/`createTaskRuntimeGuard`/任务 guard；不改 `task-profile.js` 的工具白名单或 Skill 行为；不改队列/并发/超时/取消的既有语义或 `effectStatus` 取值；不引入依赖/新 Agent 框架/新模型调用/新存储；不改 DSH 上游；不改 main/设计锁定文件；不改 T06/T07 其它结论；不触生产/部署 |
| 预估规模 | ≤ 1 个主实现文件 + 测试；建议 ≤ 250 行生产代码变更 |
| 交付物 | 代码修复 + `test/r12-v11-completion-evidence.test.mjs`（或并入既有测试）+ 既有夹具更新 + 补丁一致性 + 修复报告（含未执行项） |

## 背景（为什么现在做）

固定候选 #56/#37 的 `AsyncTaskRunner._run`（`async-task-runner.js:862–878`）在以下情况仍判 `status='completed'` 并通知 `✅ 后台任务 [T1] 已完成 … 任务已完成（模型没有返回可见文本）`：

- `whenIdle()` 返回但**从未观察到 `turn/end`**（0 事件、会话关联丢失、上下文校验失败、事件被过滤）；
- `turn/end` 的 reason 是 DSH 真实存在的 `interrupted`/`forked` 或扩展未知 kind（落入 `else` 兜底）；
- 回合 `completed`，但 **0 工具调用、0 文本**；或只有模型文本“已创建…”而**无任何工具执行**；
- 有 `tool/call` 但**无 `tool/result`**。

同时，若任务**已真实写盘并登记了 `effectReceipts`** 但**没有聊天文本**，现状虽为 completed，却把结果写成“任务已完成（模型没有返回可见文本）”，且通知/`/task status` 不展示已存在的回执。这两类问题必须一起修：**不得把“无可见输出”与“无实际执行证据”混为一谈**——有回执的无文本任务不得被改判失败，无证据的任务不得被展示为已完成。

本缺陷属于当前基础问题，直接违反 02 §4.1“虚报成功即退回相应能力”与 T06“交付实际结果和验证依据”；影响 T06/T07 的完成判定与联合回放解释力，应在 T11 正式开发前闭合。

## 任务要求（实现范围）

1. **结束分类 fail-closed**（`async-task-runner.js` `_run`）：
   - 只有观察到 `turn/end` 且 `reason.kind === 'completed'` 才可进入 completed 分支；
   - `reason === undefined` → 非 completed（用既有 failed 终态承载，错误文案“未观察到回合结束事件，结果待核实（不视为已完成）”；`effectStatus` 走 `interruptedEffect`）；
   - `error`/`aborted`（含既有 `cancelled` 兼容）/`max-tokens`/`blocked` 保持现有分类；
   - `interrupted` → 非 completed（如“回合被中断，结果待核实”）；`forked` 与未知扩展 kind → 非 completed，并保留原 kind 到 `turnEndReason`。
2. **最小完成依据字段（持久化、可恢复、向后兼容）**：
   - `turnEndReason`：`'completed'|'error'|'aborted'|'blocked'|'max-tokens'|'interrupted'|'forked'|'missing'` 或扩展原值；
   - `hasVisibleText: boolean`（是否观察到非空 assistant 文本，不从未知 fallback 反推）；
   - `evidenceKind: 'none'|'text-only'|'tool-observed'`（`toolResults>0` 或 `effectReceipts.length>0` → `tool-observed`；否则有可见文本 → `text-only`；否则 `none`）；
   - `toolUnpaired: boolean`（`toolCalls > toolResults`）；
   - 复用 `toolCalls/toolResults/toolErrors/effectReceiptCount/effectReceipts`；
   - 旧持久化记录缺新字段时按最保守语义展示（不推断 verified），不迁移报错。
3. **展示与状态读取**（`_label` / `_statusDetail` / `_notificationText` / `resultForDisplay` / `/task status` 返回的 task 对象同步）：
   - `completed` + `evidenceKind==='none'`：`_label` 为 `⚠️ 执行结束，无执行证据`；通知/详单不含 `✅`、不得出现“已完成”；说明“无可见输出，且未观察到工具调用或文件回执，不能视为已完成”；
   - `completed` + `evidenceKind==='text-only'`：通知标题“已回复（仅文本，未观察到实际执行）”（不写 `✅ 已完成`，不宣称外部效果）；纯对话任务保留 completed 生命周期；
   - `completed` + `evidenceKind==='tool-observed'` + `toolErrors===0`：可显示完成/执行结束，且**展示已有 `effectReceiptNotice`**；无文本时写“执行结束（无文本输出）；已有 N 项工具/文件回执”，**不得**写“模型没有返回可见文本”；`toolErrors>0` 沿用 T06 的 `⚠️ 执行结束，实际结果待核对（工具调用报错）` 不变；
   - `toolUnpaired===true`：按待核实/unknown 展示，不得 `✅ 已完成`；
   - `effectStatus` 仍仅在 failed/cancelled 写入，取值不变；`deliveryState` 语义不动。
4. **测试**：
   - 新增回归测试固化报告场景（R1/R2/R3/R4/R5/R6/R7/E1/C1/P1；至少覆盖 AC1–AC9）；
   - 更新依赖旧默认的既有合成夹具（**补发显式 `turn/end {kind:'completed'}`** 而不是放宽判定）：`test/qq-task-late-handle.test.mjs`（3 处 idle-only completion）、`test/acceptance-ab-task-lifecycle.test.mjs`（B07 `whenIdle: async()=>{}`、B11 仅 `assistant/message` 无 turn/end）及其它直接 `whenIdle: async()=>{}` 且期望 completed 的用例（`t06-d04-d07-execution-defect.test.mjs` 等按实际需要）；
   - 重新生成补丁对应段，`node scripts/verify-patch-apply.mjs` 通过。
5. **文档**：修复报告列明变更点、测试输出、合成 vs 真实 Host 边界、仍留 T11 的事项。

## 不在本卡范围（T11 正式开发）

- `revision`/`completionSpec`/`verifyGoal`/`commitEvidence` 证据账本与目标核验、`verified-completed`/`awaiting-verification`/`partial` 状态、步骤 DAG 与失效重算。
- `waiting-input`/澄清（`requestClarification/answer`）、followup 版本化、步骤级 `effectId/attemptId/claim` 幂等与**断点续做**。
- 显式任务类型/验收标准声明（纯对话 vs 外部操作）；内容级验证（排序/原件 hash/失败条目/收件人）。
- S13 Skill 生成/复用绑定与权限；并发取消 fence；全状态机七态改造；真实 QQ/模型端到端。

## 验收标准（AC）

| # | 验收项（在固定基线的真实 `AsyncTaskRunner` 上） | 通过条件 |
|---|---|---|
| AC1 | 空 idle：`launchAgent` 返回的 handle `whenIdle` 立即 resolve，**0 条 session 事件** | 终态不得为 `completed`；通知/详单/`/task status` 不含 `✅` 或“已完成”；`turnEndReason==='missing'` 持久化；`effectStatus` 按既有规则为 `unknown`（已 dispatch） |
| AC2 | 操作类 prompt：`turn/end completed` + 文本“已创建…” + 0 tool/0 receipt | 不显示 `✅ 已完成`；展示“无实际执行证据/待核实”；`evidenceKind==='text-only'` 持久化 |
| AC3 | 纯对话（无外部操作）文本回复 + `turn/end completed` | 生命周期 `completed` 可保留；不判失败；展示为文本回复语义（不宣称外部执行） |
| AC4 | 已验证产物无文本：真实临时文件写入 + `recordFsObservation(present, version=sha256)` + `toolResult ok` + `turn/end completed` + 0 assistant 文本 | `status==='completed'`；`result`/通知/详单**不得出现**“模型没有返回可见文本”作为结果说明；必须展示“无文本输出 + 已有 1 项回执”及路径/版本；`/task status` 同样展示；磁盘 hash 与回执 version 一致 |
| AC5 | `turn/end` reason = `interrupted` / `forked` / 未知扩展 kind | 均不得 `completed`；`turnEndReason` 保留原值（或归一化原 kind 可追溯） |
| AC6 | `toolErrors>0`（T06 回归） + 未配对 tool call | `toolErrors>0` 保持现有 `⚠️ …实际结果待核对（工具调用报错）` 文案且不回归；`toolCalls=1, toolResults=0` 不得 `✅ 已完成`（待核实/unknown，`toolUnpaired:true`） |
| AC7 | handle `sessionId===''` / 事件被上下文过滤失联 | 不得 `completed`（`turnEndReason==='missing'`） |
| AC8 | 回归与工程一致性 | 既有 12 个任务测试文件 80 项 + 新增测试全部通过；`node scripts/check-all.mjs` 通过；`node scripts/verify-patch-apply.mjs` 通过；runner blob 变更范围可审 |
| AC9 | 取消/失败/超时/unknown/delivery/重启不回归 | S1 排队取消 `cancelled+not-started`、S2 运行中取消 `cancelled+unknown`、S3/S6 failed+unknown、S4 超时 failed+unknown、S5 `outcome-unknown` 不重发、P1 重启 running→failed+unknown 且不重放/通知只补一次，全部保持 |
| AC10 | 真实 Host（另行、不得用模拟替代） | 真实 Host 脚本化模型“空回合/0 工具”不得判 completed；既有 material-list host probe 仍 pass；未执行的真实 QQ/模型必须如实写“未执行” |

## 参考复跑方式

```powershell
# 复现（固定候选只读 worktree 的 runner 路径）
node docs/research/R12-V11-PREP/repro-r12-v11-prep.mjs `
  --runner <fixed-worktree>/overlay/dsh-onebot-qq/lib/async-task-runner.js `
  --candidate "PR#56 b32aad24..." --out evidence-pr56.json
# 修复后：同一脚本对新 runner 运行，应当 R1/R2/R4/R6/R7/E1 等场景的现状断言失败（因为缺陷已被修），
# 并在新回归测试中以“修复后期望”断言通过。
```

## 风险与回退

- 风险：修改后依赖旧默认的合成夹具会失败（属预期，需同步补 `turn/end completed`）；旧持久化记录无新字段需保守展示；`patches/dsh-onebot-qq-final-sync.patch` 必须同步重生成。
- 回退：单文件小改；出问题可 revert 提交，不影响数据格式（新增字段可选、旧 reader 忽略）。
