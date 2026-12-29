# T06 执行结果表达修复 + 隔离真实 Host 复核 + T11 前置准备（2026-12-30）

- 分支：`codex/t06-verify-20261230`（独立 worktree，基线 `c095870` = 集成分支 `codex/t04-t05-t06-integration-20261229` 当前 HEAD）。
- 范围：仅修改 OneBot `async-task-runner.js` 及其发行补丁 `patches/dsh-onebot-qq-final-sync.patch` 对应段；新增两个离线测试与一个隔离 Host 探针；追加本报告与进度/台账记录。未改锁定设计、状态机字段、权限、重试、共享模块、T04 逻辑或 production 配置；未合并/部署。
- 结论先行：**completed 且 `toolErrors>0` 的用户可见文案已统一为“执行结束，实际结果待核对”**（离线 9 项回归通过）；**真实 Windows Host（脚本化 LLM，真实 DSH 0.3.0-rc.5 运行时与真实 shell/fs/ffmpeg）上素材清单任务与运行中取消已通过**；D04/D07 在真实隔离 Windows 环境仍 **FAIL**（上游 pipeline 丢弃部分完成报告，根因已有定位，不在本专项猜测修补）；E01–E08 **未重新执行，继续 BLOCKED**；真实模型/真实 QQ 端到端 **未运行**。

## 1. 必须修复：completed + toolErrors>0 的统一表达

实现（`overlay/dsh-onebot-qq/lib/async-task-runner.js`）：

- 新增 `completedToolError(task)`（`status === 'completed' && Number(task.toolErrors) > 0`）、`completedCaveat(task)`、`modelOutputNotice(task)`、`resultForDisplay(task,max)`。
- 任务列表 `_label`：优先取消态；否则 tool error 时 `⚠️ 执行结束，实际结果待核对（工具调用报错）`，不再显示“已完成”。
- 详细状态 `_statusDetail`：tool error 时输出“以下模型输出不代表实际验收结果，请先核对实际结果：”+ 结果文本（无“结果：”成功前缀，无“已完成”）；无可见文本时用 `（无文本输出）`。
- 通知 `_notificationText`：tool error 时 `⚠️ 后台任务 [id] 执行结束，实际结果待核对（工具调用报错） · 耗时 ...` + caveat + 提示 + 模型输出；正常 completed 保持原文 `✅ 后台任务 ... 已完成`。
- `/task cancel` 已终态且为 tool error 时回答“任务 id 已是执行结束，实际结果待核对（工具调用报错），无需取消。”不出现成功字样。
- 持久化 `task.status` 仍为 `completed`，不改状态机、权限、重试、投递字段；`notifyPending` 等恢复通知复用同一 `_notificationText`。

发行补丁：仅重生成 `patches/dsh-onebot-qq-final-sync.patch` 首段（`lib/async-task-runner.js`），其余段逐字保留；`node scripts/verify-patch-apply.mjs --local-archives <dir>` 通过（Life 54、OneBot 36 文件逐字节一致）。

回归（`test/t06-d04-d07-execution-defect.test.mjs`，9 项）：正常 completed（无 toolErrors）保持成功文案；列表/详单/通知/取消拒绝在 toolErrors>0 时均为“待核对”表达且不含 `✅|已完成|尚未开始执行|已回滚`；无可见文本时不回退成功文案；`/task status` 详单与列表一致。另从候选提交移植并扩展，避免基于旧基线覆盖集成分支已有 T04 改动。

## 2. 隔离真实 Host 复核（脚本化 LLM，非真实模型/QQ）

环境：本机已装 DSH 0.3.0-rc.5 运行时、DSH 自带 Node v24.22.3、真实 `dsh-pwsh-local`/`dsh-fs-local`/`dsh-tool-pwsh`/`dsh-tool-fs`/`dsh-agent-loop` 等模块；OneBot 包由原始 `onebot-0.12.1.tgz` 解包后顺序应用 base/overlay-sync/final-sync 三层补丁放入隔离根 `profiles/desktop/node_modules/dsh-onebot-qq`，`shared/` 复制自仓库；`ChatBridge.prototype.launchTaskAgent` 与 `AsyncTaskRunner` 为真实实现；LLM 为脚本化 provider；连接为离线 socket（无真实 QQ 网络）。所有写入都在一次性隔离根下，退出后保留该根作本地证据、未触碰 production profile 或其他会话 worktree。

新增探针：`scripts/verify-t06-material-list-host.mjs --run-root <隔离根> --modules <DSH node_modules> --ffmpeg <ffmpeg>`（路径均参数化）。运行结果 `pass=true, cleanupOk=true`：

- **素材清单任务（接收→开始→执行→校验→交付）**：隔离目录 `work/素材 目录/` 内合成 1s/2s/3s WAV 与一个非法 `broken.wav`；用户以管理员私聊 `/task ...` 提交，回执“已接单 T1”；真实 pwsh 调真实 ffmpeg 解析时长并写入 `work/deliver/duration-list.txt`；任务 `completed`、`toolCalls=1`、`toolErrors=0`、`attempts=1`，交付文本按长到短 `long 3000 / mid 2000 / short 1000`，`无法读取：broken.wav`，原始素材 sha256/mtime/大小快照前后完全一致，且仅向聊天发送 1 条完成通知。
- **运行中查进度 + 取消**：任务执行 `Start-Sleep 2500ms; Set-Content late-cancel.txt` 期间 `/task status` 立即返回“运行中…独立会话执行中，主对话不受影响。”；随后 `/task cancel` 返回 `cancelling`，终态 `cancelled`、`effectStatus=unknown`，等待后 `late-cancel.txt` 不存在，通知为“🛑 已取消。实际操作结果待核对：已发起的操作可能部分生效，不能视为已回滚或未执行…”。
- 说明：脚本化 LLM 仅为让真实工具链执行确定性命令，不是真实模型/QQ 验收；执行期间普通自然语言聊天、中途改排序/追加要求、真实通知失败与重启恢复未在本探针中端到端执行（`followup` 与 `notifyPending` 已有离线覆盖，见第 4 节）。

既有真实宿主探针（同一 Node 24 + DSH 模块重跑）：`verify-task-guard-host.mjs` 通过（7 calls / 4 executions / 3 denied）；`verify-qq-tool-guard-host.mjs` 通过；`verify-task-agent-host.mjs` 通过（3 agents、8 calls、3 allowed tool executions、5 denied、2 invalid origins、1 in-flight policy cancellation zero commits、1 Agent-owned job killed+awaited、cleanup passed）。

## 3. 取消/部分写入（D04/D07）与 E01–E08

`run-cde-acceptance.mjs --groups C,D` 在隔离验收根重跑（脚本化 LLM、真实 shell/fs）：

- C 组 C01–C10 全部 PASS；D01–D03、D05、D06 PASS。
- **D04 FAIL、D07 FAIL**（与历史 R3 一致）：取消发生在两个文件写入之间时，首文件已真实提交（sha 变化），第二文件未写；但返回给调用方的结果退化为 `Error: tool call aborted`（`isError=true`，`cancelled/operations/affectedPaths` 丢失），`partialPatchTruthful=false`；清理后 scratch 无残留。
- 根因（上游 DSH 0.3.0-rc.5）：`dsh-tool-fs` 的 `apply_patch` 顺序提交无回滚；`dsh-tools/src/pipeline.ts::dispatchToolBody` 在 signal 已 aborted 时用 `toolAbortedResult(prior)` 替换正常返回，丢弃 `value/content/meta`。本地不修改上游包；需以 typed partial 结果契约由架构/上游修复，本专项保留离线复现与证据。
- **E01–E08：本次未重新执行，保持 BLOCKED**。仅确认隔离目录内 `dsh-cua-windows.exe` 可启动并进行参数校验（`NATIVE_STARTUP: Option '--runtime-key' is required`），未连通 helper、未发送任何窗口/键鼠/截图请求；历史真实 Host 观测仍是首个请求即 `NATIVE_IO: Writing a helper request failed`。需在可信隔离桌面排查 helper handshake 后再跑 E01–E08，不以模拟补位。

## 4. T11 前置准备（不扩展 Skill 自动学习，不全面重构）

新增 `test/t11-complex-task-skill-prep.test.mjs`（4 项，离线）：

1. 复杂任务执行提示保持分阶段/验证/“不自动沉淀 Skill”/不可逆操作停止；`hasTaskSkillTool`/`hasTaskSkillAuthoringTool` 只认当前真实 tool view（异常→false）。
2. 条件变化后经 `runner.followup` 复用同一任务：`followupCount` 递增、仍只启动一个 Agent、`attempts=1`、原始任务文本不被覆盖，追加要求以 followup 文本传递。
3. `attachTaskToWorkspace` 拒绝空 sessionId、headerCwd 与期望 cwd 不一致、无 registry；成功后 attach/detach 各一次；新 cwd 必须走 `create` 而不复用旧 workspace。
4. `createTaskRuntimeGuard`：当前管理员放行；旧 session、撤权（账号代际/管理员集合变化）、连接代际变化、取消、无 agent 等上下文变化均拒绝，任务内复用旧权限/旧身份不通过。

Skill 现状（上游 `@deepseek-ai/dsh-skill` + `dsh-skill-filesystem`）：从项目根（最近含 `.git` 祖先）`.dsh/skills`、`.agents/skills`、custom、`$DSH_HOME/skills`、`~/.agents/skills` 发现 `SKILL.md`（frontmatter 需 `name`/`description`），热发现；Skill 只提供做法文本，不携带权限/身份，仍需通过上述 live guard 校验。未修改或扩展 Skill 系统；T07 未放行前不进行 T11 全面重构；任务核心状态机与上游 typed partial 契约问题保留根因与方案交由架构审查。

## 5. 门禁与剩余缺口

- 本地：`node scripts/check-all.mjs` 全部通过（60 个测试文件，386/386）；`node scripts/verify-patch-apply.mjs --local-archives <dir>` 通过（Life 54 / OneBot 36、rebind 1/1、agreement/memory 探针通过）。未生成新 CI：本机无 `gh` 且无法通过 API 查询 Actions，分支推送后由远端 CI 复核。
- 未完成/不宣称通过：真实模型与真实 QQ 端到端聊天/追加/改序/通知失败/重启恢复；真实 CUA 桌面任务（E01–E08）；D04/D07 上游修复；T07 联合回放与 T11 正式验收。
- 后续建议：在上游 `dsh-tools` pipeline 保留 typed partial 结果（取消后仍返回已提交/未提交明细）并在 `apply_patch` 增加事务/回滚边界；在隔离桌面修复 CUA helper handshake 后重跑 E01–E08；将本探针扩展为“执行中普通聊天 + 追加改序 + 通知失败/重启”联合回放。
