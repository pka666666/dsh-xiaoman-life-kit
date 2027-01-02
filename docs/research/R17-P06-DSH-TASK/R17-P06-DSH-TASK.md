# R17-P06-DSH-TASK｜DSH 原生任务拓展

日期：2027-01-02（中国时间）｜性质：只读调研 + 可运行隔离原型；未修改产品代码、未合并、未部署、未升级生产 DSH、未跑真实模型与 QQ。

## 0. 结论摘要

1. **生产 DSH（桌面版 0.3.0-rc.5）已经原生具备 R17-P06 所需的全部八类能力**：Agent Session、Goal 与目标更新、Jobs/Jobs Local、Todo 与 plan-mode、Interaction/澄清问答、工具执行事件与规范结果、取消/恢复/状态查询、Skill 注册发现加载。`dsh-base` 已挂载 goal、goal-round-driver、command-goal、tool-goal、jobs-local、tool-jobs、tool-todo、plan-mode、skill、skill-filesystem、tool-skill、user-questions、session-store、session-query-sqlite、tools、agent-loop 等插件；web-app preset 挂载 `dsh-tool-ask-user`。
2. **小满不需要、也不应再建第二套任务调度器、执行框架、Skill 系统或竞争状态写入者**。执行、规划、调度、工具调用、取消、恢复、状态查询、Skill 加载均应交给 DSH 已有接口；小满只补四类缺口：**QQ 任务入口与账号权限、目标-证据-成果关联投影、执行回执展示、迁移回退**。
3. **独立退回的 18 个反例可在不靠关键词完成判定的前提下次修复**：隔离账本原型 `TaskGoalLedger` 在 18/18 个 R16 失败反例与 16 项合法行为/对照上全部通过（ledger 探针 34/34，见 `evidence/ledger-probe.json`）。
4. **真实宿主契约在 rc.5 上实测通过**：隔离安装 `@deepseek-ai/dsh@0.3.0-rc.5` 后，对 Session/feed/seq、goal/change 严格 fold、tools.execute 成功/异常/guard/pre-abort/mid-abort、todo_write 的 agent 归属、skill 发现与按需加载，以及"真实 session 事件 + goal/change 驱动 ledger"的端到端路径共 34/34 通过（见 `evidence/native-contract-rc5.json`）。
5. **生产会话日志（103 个 session.v4.jsonl.zstd）证实这些能力在日常真实使用**：tool/call 11780、tool/result 11930、job/registered 6760、job/settled 6759、todo/write 94、goal/change 13、approval/asked 13、ask_user_question 7、skill 53、create_goal/update_goal/get_goal 7/7/5；71 个工具名，无 plan/mode 事件（统计见 `evidence/production-session-scan.json`）。
6. **版本三态清晰**：rc.5 已可用 → 0.4.0-rc.2（npm latest）与 0.4.1-alpha.2（上游 HEAD `361c7c02`）仅做了小幅增量与重构（问答暂停事件、job detach/description、skill hostIsOnlyMachine、session environment/change 等）→ 上游仍未实施"独立目标评估器 / 持久跨重启 Job 后端 / 更丰富问答形态 / plan 模式强制限制"等规划；本轮不升级生产 DSH。
7. **PR #76 的完成判定应部分退役**：`classifyTaskComplexity`（提示长度+正则）、`goalIntentOf`（关键词 mutating/read-only）、`evidenceKind`（text-only/tool-observed）与"工具成功/回执存在即完成"不能再作为任务完成判据；替换为"DSH goal revision 绑定 + 宿主 `fs/observed` 真实文件观察 + session 事件"的只读账本判定，无法结构化核验的目标一律 fail-closed `unverified`。

---

## 1. 任务卡、固定对照与规范依据

### 1.1 R17-P06 任务卡（管理状态卡原文要点）

- 固定参考：PR #76 `c7df01cfa42c6daee4b0750f3b48dd66b392c4f8`、独立退回报告 `05bc171e62798f30701d642a0b54e54eae847a4b`、此前 R11-P11 成熟方案选型 `b138c2e584af5d9794259543ee112b1acf45eaf9`、#56 只读。
- 要求：核实际版本与兼容 DSH goal/jobs/todo/interaction/agent session/tool events/receipts/Skill；必须区分实际可用、最新源码、规划；原生执行、调度、取消、澄清优先，行为层只补任务 revision/证据覆盖/渠道权限和回执展示缺口，不另建框架、关键词分类、重复规划或第二状态所有者；验证 44 项及原 32/28 关键路径、复合/否定/未知、同目标部分成果、真实工具结果/文件内容/目标/时序、无文本/只读、未知副作用及消费者；真实 Host 合成、不需真实模型，不擅升级；仅研究与可运行隔离原型，给实施边界及回退，非完整 T11。
- 交付：DSH 实际能力清单、可复用接口、最小拓展方案、现有代码保留/退役建议、隔离原型、验证证据及迁移回退方案；提交固定 SHA 报告并回读远端；不修改 management/status，不合并、不部署、不重复评论/@用户/请求 reviewer/邮件。

### 1.2 规范依据（只读核对，未修改）

- `docs/current/management/开发须知.md` §7"任务完成与进度闭环"：每次实质性工作需记录实际完成内容、对应 T/S 与 commit、测试环境/版本/命令/结果与证据等级、失败/阻塞/未执行/证据不足及残余风险、下一步与回退点；离线测试、受控宿主、真实 Windows 工具、真实 QQ/模型/生产运行是不同证据等级，不得相互替代。
- `docs/current/design/小满-02-整体任务与验收.md`：
  - §1.2 任务所有权："每个任务指定一名主责方确认结果，避免两个执行者分别定义同一份状态或同一项权限。"
  - §1 引言："若已有能力能满足某项验收，提交证据即可完成对应任务，无须重写。"
  - T06 一次受托任务（执行中可聊天、改排序、查进度、取消；交付实际结果与验证依据）；T11 复杂任务与技能复用（多步规划、必要澄清、并发、撤权、可中断执行、验证、失败恢复、轻量 Skill 生成读取；S12、S13 通过；实际成果符合最新目标；只重做失效步骤；技能不携带授权）。
  - S12 多步任务（一个缺失输入、一个可独立推进步骤、一个工具失败；中途改条件；只问必要信息、保留仍有用成果、按新目标重新验证、说明部分完成与实际限制）；S13 复用技能（首次生成、下一次读取；改目标路径/发起人/权限再试；复用仍适用做法、重新绑定本次目标、旧身份/私有路径/凭据/完成结论不沿用）。
- 管理动态进度（`origin/management/status` 最新只读快照）R17-P06 行与上述任务卡一致。

### 1.3 本轮边界

- 只做调研与隔离原型；不修改 `overlay/` 生产源码、不修改 profile、不修改 management/status、不升级生产 DSH；未进行任何 GitHub PR 评论、@用户、reviewer 请求或邮件。
- 与 R11-P11 的衔接：P11 当时的隔离 Host 清单未见 Skill/Todo/Goal 包；本轮现地核对生产桌面运行时与 `@deepseek-ai/dsh@0.3.0-rc.5` 完整依赖树确认这些包**都随 rc.5 安装并由 base/preset 挂载**，因此 P11"若 preset 实际可用则复用计划展示/投影、直接复用 Skill registry"的前提在生产成立。

---

## 2. DSH 实际版本与运行环境

| 对象 | 实测事实 | 证据来源 |
|---|---|---|
| 生产桌面版运行时 | `@deepseek-ai/dsh` **0.3.0-rc.5**；hostProtocolVersion 5；内置 Node 24.22.3；pnpm 11.28.5；win32 x64 | 生产机 `desktop-runtime.json`（`evidence/production-session-scan.json`） |
| 桌面运行时包清单 | sharedPackages 389 项，其中 `@deepseek-ai/dsh*` 381 项 | 同上 |
| 活动 profile `desktop` | bundles：dsh-base、dsh-web-app、dsh-desktop-host、dsh-experimental-plugin-market-bundle、dshmarket、dsh-persona-dafeiyu、dsh-dafeiyu-life、dsh-onebot-qq、dsh-purge-community、dsh-game-daily、dsh-whale-widget、dsh-memewiki | profile package.json |
| 主要插件版本 | dsh-onebot-qq 0.12.1、dsh-dafeiyu-life 2.8.7、dsh-persona-dafeiyu 0.9.0、dsh-purge-community 1.9.1、dsh-whale-widget 0.4.3、dshmarket ^1.88.11；purge 补丁 `stripMnemon:true`、`capabilityProtocol:true` | 同上 |
| onebot 补丁配置 | `agentPresetGroup: chat`、`agentPreset: unrestricted`、`asyncTasksEnabled: true`、`asyncTasksMaxConcurrent: 2`、`asyncTasksMaxQueued: 8` | profile `cordis.patch.yml` |
| 隔离 npm 安装（验证用） | `@deepseek-ai/dsh@0.3.0-rc.5`：377 个 `@deepseek-ai/dsh-*` 包，版本全为 0.3.0-rc.5；dsh-base `cordis.patch.yml` 共 103 个插件条目；Node v22.24.0（Linux） | 隔离安装目录 + 探针 runtime 记录 |
| npm 最新 | dist-tags：`latest=0.4.0-rc.2`、`next=0.4.0-rc.2`、`alpha=0.4.1-alpha.2` | `npm view @deepseek-ai/dsh dist-tags` |
| 上游源码 HEAD | `deepseek-ai/deepseek-harness` `361c7c02f1cdfd9afb63042cbbdf7f909d127754`（2027-01-01，0.4.1-alpha.2） | 上游浅克隆 `git log -1` |
| P11 固定上游参考 | `c66d0951286d8351e85186dc50d660ae2703ba4c`（只读历史对照） | 本轮未改动 |

**rc.5 → 0.4.0-rc.2 的包构成变化（仅静态核对，未安装 0.4.0-rc.2 运行）**：
- `dsh-base` 插件条目 103 → 104：新增 `dsh-auxiliary-model`、`dsh-session-environment`、`dsh-session-search-sqlite`；移除 `dsh-tool-workflow`、`dsh-workflow-ptc`。
- `dsh-web-app` 依赖新增 `dsh-progress-updates`（仅 prompt section 用途）。
- 0.4.1-alpha.2 的 base/web-app 插件集合与 0.4.0-rc.2 相同（104 项）；`dsh-tools` 新增 `src/types.ts`、`dsh-session` 新增 `retired-events.ts`，`goal-round-driver` 由 `FiberState.ACTIVE` 改为 `ctx.fiber.isLive`，等内部重构。

---

## 3. 八类 DSH 原生能力清单（实际可用 / 较新版本 / 尚未实施规划）

证据等级标注：【宿主实测】= 在隔离安装的 rc.5 上运行真实宿主接口并通过探针；【源码/README】= rc.5 包源码与 README 核对；【生产日志】= 103 个真实生产会话日志统计。

### 3.1 Agent Session

- **当前可用（rc.5）**：
  - `SessionStore`（`ctx.sessions.prepare / enter / announce`）管理会话生命周期；`session.append(type, data)` 写会话日志；`session.snapshotEvents()` 读全量事件；`ctx.on('session/event', (session, event) => …)` 实时订阅每条已追加事件；`session/created` 等生命周期事件。
  - 事件序号 `seq` 从 0 起连续递增；`tool/result` 等 surface 事件必须带 `{ surfaceOp: 'append' }`；事件形状 `{ type, seq, time, data }`。
  - 持久化：`dsh-session-persistence-jsonl`（生产为多帧 zstd 的 `session.v4.jsonl.zstd`）；`dsh-session-projection` 投影服务；`dsh-session-query` / `dsh-session-query-sqlite` 查询服务。
  - `tool/call` data 键：`{turn, step, callId, name, arguments}`（`arguments` 为原始 JSON 字符串）；`tool/result` data 键：`{turn, step, message}`，`message.toolCallId` 绑定 `callId`，`message.isError` 标记结果成败。
  - 已知事件类型 rc.5 共 65 个（`known-event-types.ts`），上游 HEAD 66 个（新增 `environment/change`）。
- **较新版本（0.4.0-rc.2 / 0.4.1-alpha.2）**：新增 `environment/change` 事件类型（0.4.0-rc.2 已含，lib 中可 grep 到）；上游 HEAD 新增 `retired-events.ts`（事件退役表）；其余为 surface/types 内部整理。
- **尚未实施的上游规划**：无与本任务直接相关的公开规划；`dsh-session-environment`（0.4.0-rc.2 新增）属上游自身环境快照能力，本方案不依赖。
- **小满用法**：把 Session 日志作为**唯一真实执行事件源**；小满任务与 DSH Session 通过 `taskId ↔ sessionId` 关联，不另写任务事件日志。本轮验证：Session 追加/实时 feed/seq 连续性 3 项通过；E2E 中真实 rc.5 事件驱动账本通过。

### 3.2 Goal 与目标更新机制

- **当前可用（rc.5）**：
  - `dsh-goal`：状态而非调度；每 Session 最多一个当前 Goal（并行目标、独立目标数据库被有意省略）；phase ∈ `active/paused/blocked/complete`；每次变更 revision+1，变更需精确 `{id, revision}` CAS；`goal/change` 为全量快照（operation ∈ `create/edit/pause/resume/complete/block/clear`）；`clear` 写 revisioned tombstone，之后再用旧 revision `resume` 被拒（严格 fold 校验）。
  - `foldGoal` / `decodeGoalChange` 严格校验并可纯回放；revision 不连续或非法转换会抛错。
  - `dsh-goal-round-driver`：消费 `GoalMessageSource {goalId, revision, round}` 驱动自动轮次（base 默认挂载）；`dsh-command-goal` 提供 `/goal` 命令；`dsh-tool-goal` 提供 `create_goal` / `update_goal` / `get_goal` 工具。
  - **关键语义（README 原文）**："No independent evaluator — the caller that records completion or blocking is authoritative; evaluator-backed certification is deferred to a separate policy layer." 即 DSH 不认证目标是否真的达成。
- **较新版本**：0.4.0-rc.2 与 upstream HEAD 的 `dsh-goal/domain.ts`、`dsh-tool-goal/index.ts` 相对 rc.5 仅有模块声明路径（`@deepseek-ai/dsh-llm/types`）差异；`goal-round-driver` 仅 `ctx.fiber.isLive` 重构；语义与接口未变。
- **尚未实施的上游规划**：独立评估器认证完成/阻塞；"常驻可见 goal 上下文插件"（Dev Note 未决）；并行目标（明确不计划）；`command-goal` 的持续状态组件与逐命令轮次上限参数（延后）。
- **小满用法**：以 DSH `goal/change`（id + revision）作为"最新目标"的唯一权威来源；不写 goal（不新增竞争状态写入者），只 fold 并投影；目标 clear tombstone 立即让旧目标失效。本轮验证：真实 `goal/change` create→edit→clear 的严格解码/fold/墓碑与非法转换拒绝均通过；E2E：真实 goal/change 驱动账本 task-complete → 新 revision 使旧证据失效 → clear 后 `goal-cleared`。

### 3.3 Jobs / Jobs Local

- **当前可用（rc.5）**：
  - `dsh-jobs` 契约 + `dsh-jobs-local` 进程内实现：Job 归属 owning Agent Session 隔离；稳定 id `<kind>-<short-uuid>`；API 含 register/read/wait/cancel/remove 与完成通知；事件 `job/registered`、`job/settled`；`dsh-tool-jobs` 向模型提供 `job_output`、`job_list`、`job_kill`。
  - 已知限制：进程内，重启后存活执行与输出环丢失；teardown 期间最终 `job/settled` 不保证落盘（消费者必须把缺失 settlement 视为未完成）；静默失效的 cancel 可能占住容量直到服务生命周期结束；结算通知在某些 retirement window 可能无人唤醒（属 agent-loop）。
- **较新版本（0.4.0-rc.2 已含，源码 diff + lib 确认）**：Job 增加可选 `description` 与 `attached` 字段；`dsh-jobs-local` 新增 `detach(id, caller)` 与 `detached` 事件；视图输出相应增加字段。
- **尚未实施的上游规划**：持久化/跨重启 Job 后端（需要重新设计身份、重启、所有权、观察语义，当前仅 in-process 契约）；`tool-jobs` 的结算通知竞态修复归 agent-loop。
- **小满用法**：runner 不再自建 job 调度/清理循环，只保留"任务收件箱 + 队列/并发/超时"用于 QQ 入口限流；所有实际执行、等待、取消、观察交给 DSH Agent 与 jobs；状态展示直接读 Session 事件与 jobs 视图。生产日志证据：job/registered 6760、job/settled 6759、job_output 59、job_kill 16、job_list 6（仅差 1 条与上述 teardown 限制一致）。

### 3.4 Todo 与计划管理

- **当前可用（rc.5）**：
  - `dsh-tool-todo` 的 `todo_write`：整单替换 `todos:[{content, status: pending|in_progress|completed}]`（无 activeForm）；Config 必须传 `{allowParallelInProgress: boolean}`（base 配置为 `true`）；无 owning agent session 时抛 `todo_write requires an owning agent session`；有 agent 时执行 `exec.agent.session.append('todo/write', {todos})`；耐久事件 `todo/write` 与会话级 `todos` 投影；可选 stale-list reminder 默认关闭。
  - `dsh-plan-mode`：按 agent 记录的协作状态；激活时在每次模型请求注入指导段，`exit_plan_mode` 提交计划供用户批准，`/plan off` 可直接退出；**仅指导不限制工具**（沙箱模式与审批策略独立生效、不读取 plan 状态）；pending 选择为进程内；subagent 不能打开审查。
- **较新版本**：`tool-todo` 仅注释与类型声明路径变化（`reminder` 行为未变）；`plan-mode` 仅模块声明路径与注释整理。
- **尚未实施的上游规划**：plan-mode 的创建时 plan 选项、强制限制工具（明确为设计边界：引导而非强制）；todo reminder 之外无新计划能力。
- **小满用法**：复用 todo/write 做进度投影展示，不作为执行收据或完成证据；不启用自动 plan 调度；需要规划时由 DSH 原生 goal / plan-mode 承担。生产日志证据：todo/write 94、todo_write 94 次；plan/mode 0 次（已挂载但生产未使用）。本轮探针验证 todo_write 定义存在、无 agent 时拒绝。

### 3.5 Interaction 与澄清问答

- **当前可用（rc.5）**：
  - `dsh-user-questions` 服务：`ctx.userQuestions.ask(request)` / `askTimed(...)`（rc.5 源码第 307 行起已存在；带 `timeoutMs` 超时返回 pending/`ASK_TIMED_OUT` 语义；wait 结构 `{callId, timed:true}`）；`ask_user_question` 工具（`dsh-tool-ask-user`，挂在 web-app preset：standard/ptc/cordis.patch.yml）；`userQuestions` 投影由已记录 tool call / PTC dispatch / 已接纳用户消息折叠而来（无独立问题状态存储）；agent 在等待回答期间暂停；答案落为后续用户消息（可跨回合续答，但不能复活已结束的工具调用）。
  - 限制：子 agent（运行时委派的 live child）调用 `ask_user_question` 被拒 `DELEGATED_CALLER`；交互词汇仅"选项+可选文本"，无文件选择/diff 确认；草稿文本不持久化；旧式工具调用不进投影。
- **较新版本（0.4.0-rc.2 已含）**：围绕问答发出 `agent/paused` / `agent/resumed` 事件（`withPause`，resumed 带 `cancelled?`），用于 UI 与宿主感知 agent 暂停；问答超时校验前移；无 `askTimed` API 新增（rc.5 已有）。
- **尚未实施的上游规划**：更丰富交互形态（文件选择器、diff 预览确认）尚无 seam 词汇；草稿文本持久化；上游。agents/notes/proposed/feature/2026-08-04-task-surface.md 仍为 proposed（结构化 Web 问答提案，非后台权限）。
- **小满用法**：QQ 侧若挂答者则适配 `userQuestions`，否则按 P11 结论在后台任务中用同一 taskId followup 处理必要澄清（不阻塞其他独立步骤）；答案绝不授予权限；后台不默认调用 `ask_user_question` 造成挂起。生产日志证据：ask_user_question 7 次、approval/asked 13 与 approval/decided 13 配对。说明：本轮未对 user-questions 做隔离运行实测（需 provider 答者），此项为源码/README+生产日志证据。

### 3.6 工具执行事件及真实结果

- **当前可用（rc.5）**：
  - `ctx.tools.register(defineTool(...))`；`ctx.tools.execute({calls:[{type:'tool-call', callId, name, arguments}], signal})` 返回 `{results:[{callId, result:{isError, content, value}}]}`。
  - 抛异常 → `isError:true` 规范结果（turn 不终止）；`ctx.tools.guard()` 拒绝 → `isError:true` 且不执行工具体；pre-aborted signal → `Error: tool call aborted before dispatch`，不执行；mid-run abort → `isError:true`；导出 `TOOL_ABORTED='ABORTED'`、`TOOL_ABORTED_BEFORE_DISPATCH='ABORTED_BEFORE_DISPATCH'`。
  - Session 事件侧：`tool/call` 记录调用（`arguments` 原始 JSON 字符串），`tool/result` 记录规范结果消息（`message.toolCallId`、`message.isError`、`content`），并带 `surfaceOp:'append'`；生产日志 11780 call / 11930 result（存在 150 条差值，可能包含 PTC 子调用、历史或未配对结果；本方案不假设二者必然相等）。`dsh-tool-workflow`/`dsh-workflow-ptc` 在 rc.5 base 中挂载（0.4.0-rc.2 移除）。
  - **宿主文件观察 `fs/observed`**：小满现有 `bridge.js` 监听 rc.5 宿主 `fs/observed` 事件 `(target{displayPath}, observation{kind:'present'|'absent', version}, actor{name, callId, agent.session})` 并转发 `recordFsObservation`；这是真实宿主侧的文件系统观察（present/absent + 版本摘要 + 调用者绑定），不是模型自述。
- **较新版本（0.4.1-alpha.2 源码 diff）**：`dsh-tools` 内部重构（batch/pipeline/contracts/presentation/index 均有修改，新增 `types.ts`）；上游仍文档提示下游异步 capability 可能丢失取消 signal（proposed 提案 `2026-07-19-required-cancellation-through-tool-capability-seams` 仍为 proposed）。
- **尚未实施的上游规划**：逐 seam 强制取消传播仍属 proposed；工作流工具在 0.4.x 被移除（能力改由其他路径承载），小满不依赖。
- **小满用法**：工具是否"调用成功"只作完整性/配对信号，不再作为完成证据；完成证据 = 宿主 `fs/observed` 的路径 + present/absent + 内容摘要 + `actor.callId` 与 `tool/call→tool/result` 的时序/成功配对。本轮宿主实测 13 项工具管道检查全部通过；生产日志 11780/11930。

### 3.7 任务取消、恢复和状态查询

- **当前可用（rc.5）**：
  - Agent：`agent.cancel(cause)`、`agent.whenIdle()`、`agent.status === 'idle'`、按所属 agent 清理 jobs（`jobs.list(agent.id)` + `jobs.kill(job.id, agent.id, reason)`）；生产 `launchTaskAgent` 已使用 `agent.cancel({kind:'user'})` 与 jobs kill。
  - Session/状态：`ctx.sessions` 列表与按 id 读取；`dsh-session-query`（list/read/search）与 `dsh-session-query-sqlite`（0.4.0-rc.2 另有 session-search-sqlite）；`session/event` 实时流；`dsh-tool-session-control` 可跨 session 发消息；Jobs 的 job_output/job_list/job_kill；Goal 的 pause/resume/block/complete/clear。
  - 恢复语义：Session 日志可回放/投影恢复（goal、todos、questions 均由日志折叠）；Jobs 为进程内，重启后不存活，缺失 settlement 必须视为未完成；旧身份/旧证据不得复用。
- **较新版本**：`dsh-session` 增加 environment/change 事件与 retired-events；会话查询/搜索能力增强（0.4.0-rc.2 新增 session-search-sqlite、session-environment）；取消语义无破坏性 API 变化。
- **尚未实施的上游规划**：持久/跨进程 Job 后端；取消传播 seam 强制化（proposed）。
- **小满用法**：取消 = 对对应 DSH Agent 调 `agent.cancel` + 清理所属 jobs（保留现有 bridge 实现）；恢复 = 通过 DSH Session 日志回放投影 + 不重放未知副作用；状态查询 = 读 DSH session/query/jobs 投影，小满不落第二状态。生产日志证据：job_kill 16、command/run·done 11/11、turn/start·end 465/465、compaction 14 次完整收尾。

### 3.8 Skill 注册、发现及加载

- **当前可用（rc.5）**：
  - `ctx.skills`（`dsh-skill` registry）：provider 同步注册/注销；`ctx.skills.list({cwd, host, scope, signal})`、`get(name, options)`、snapshot；按 agent scope 解析分层 registry；catalog cache；incomplete discovery 观测；区分模型可调用/用户可调用。
  - `dsh-skill-filesystem`：Config `{includeDefaultRoots, customSkillDirs, watch}`；发现 `.agents/skills/<name>/SKILL.md` 等根目录；按需加载正文；symlink 路径保留（不是安全沙箱）。
  - `dsh-tool-skill`：渐进披露技能目录（`skill-catalog` 消息源），模型调用 `skill` 工具按名加载。
  - 本轮探针实测：在临时目录创建 `.agents/skills/r17-synthetic-skill/SKILL.md`，`ctx.skills.list` 发现 `{name:'r17-synthetic-skill', provider:'filesystem'}`，`ctx.skills.get` 按需取回正文，未知技能返回 `undefined`。
- **较新版本（0.4.0-rc.2 已含）**：`SkillLookupOptions`/`SkillViewOptions` 新增 `hostIsOnlyMachine`；`dsh-tool-skill` 改用 `execHostPolicy.canSwitchHosts()` 判定执行宿主是否唯一机器（替代旧 `toolExecHosts.allowHostSwitch` 判断）。
- **尚未实施的上游规划**：无新增技能规划条目；安全边界仍声明"provider 不是沙箱、技能不携带授权"。
- **小满用法**：直接复用 DSH skill 发现/加载/正文注入；小满只保留 S13 要求的使用边界（复用不继承旧身份/私有路径/凭据/完成结论；改目标路径/发起人/当前权限时重新绑定）；不新建 Skill 库、不复制材料、不做自动学习系统。生产日志证据：skill 工具调用 53 次、subagent 53 次。

### 3.9 三态汇总矩阵

| 能力 | rc.5 当前可用 | 0.4.0-rc.2 / 0.4.1-alpha.2 较新能力 | 上游尚未实施/规划 | 小满处置 |
|---|---|---|---|---|
| Agent Session | SessionStore、session/event、连续 seq、surfaceOp、jsonl.zstd 持久化、projection/query | + `environment/change`（0.4.0-rc.2）；HEAD 增 retired-events 等内部文件 | 无直接相关 | 作为唯一执行事件源，不自写事件日志 |
| Goal | 单 goal、revision CAS、goal/change 全量快照、clear 墓碑、round-driver、create/update/get_goal | 语义不变（仅类型/重构） | 独立评估器认证、常驻 goal 上下文、并行目标（不计划）、命令状态组件/轮次参数（延后） | 读 goal/change 作目标权威；不写 goal；不启用额外自动轮次 |
| Jobs/Jobs Local | owner 隔离、read/wait/cancel、registered/settled、job_output/list/kill | + description/attached/detach + detached 事件（0.4.0-rc.2） | 持久跨重启 Job 后端；结算通知竞态修复（agent-loop） | 执行/等待/取消都交给 DSH jobs；runner 仅保留收件箱与限流 |
| Todo/Plan | todo_write 整单替换 + todo/write 事件 + 投影；plan-mode 仅指导 + exit_plan_mode 人工审批 | reminder 注释/类型路径整理；无行为变化 | plan 强制限制（设计上不做）、创建时 plan 选项、子 agent 不能开审查（现状） | 复用 todo 投影；不把 todo 当证据；不默认用 plan-mode |
| Interaction | userQuestions.ask/askTimed、ask_user_question（web-app preset）、投影折叠 | + agent/paused、agent/resumed 事件（0.4.0-rc.2） | 更丰富交互形态（文件选择/diff 确认）、草稿持久化、Task Surface（proposed） | 有答者才适配；否则用 taskId followup；答案不授权 |
| 工具事件与结果 | tools.register/execute 规范结果、异常/guard/abort 语义、tool/call→tool/result、fs/observed | dsh-tools 内部重构；取消传播提案仍 proposed | 逐 seam 强制取消传播（proposed） | 用 fs/observed 做真实证据；工具成功仅作完整性信号 |
| 取消/恢复/查询 | agent.cancel/whenIdle、jobs kill、sessions/query、job_output/list/kill、goal pause/resume | 查询/搜索增强（session-search-sqlite、session-environment） | 持久 Job 后端；取消传播强制化 | 保留 bridge cancel+job 清理；状态只读投影 |
| Skill | skills.list/get、skill-filesystem、tool-skill 渐进披露、scope 分层 | + hostIsOnlyMachine / exec-host-policy（0.4.0-rc.2） | 无新规划；边界声明不变 | 直接复用；只补 S13 使用边界，不建 Skill 系统 |

---

## 4. 生产会话实证（103 个会话日志扫描）

方法：在生产机对本机 DSH 会话目录中 103 个 `session.v4.jsonl.zstd` 做多帧 zstd 内存流式解码（不落盘解压日志），只统计事件类型与工具名，不保存消息正文。结果存 `evidence/production-session-scan.json`。

| 事件 | 次数 | 事件 | 次数 |
|---|---:|---|---:|
| session | 103 | turn/start · turn/end | 465 · 465 |
| step/start · step/end | 9769 · 9769 | user/message | 1296 |
| assistant/message | 9763 | request/header · request/context | 214 · 96 |
| tool/call | 11780 | tool/result | 11930 |
| job/registered | 6760 | job/settled | 6759 |
| todo/write | 94 | goal/change | 13（9 个会话；含 create/edit/complete/clear） |
| approval/asked · approval/decided | 13 · 13 | ask_user_question 工具调用 | 7 |
| subagent/descriptor · subagent/catalog | 58 · 58 | deliverables/presented | 34 |
| workspace/changes | 95 | compaction/summary | 14 |
| tool/ptc-dispatch | 436 | plan/mode | 0 |
| environment/change | 0（rc.5 无此事件） | job/detached | 0（rc.5 无此事件） |

工具名共 75 个；前 40：pwsh 6766、read 1838、apply_patch 623、grep 589、write 246、web_fetch 222、edit 192、wait_agent 156、plugin_manager 114、cua_run_code 104、todo_write 94、send_message 93、web_search 86、cordis_inspect 75、job_output 59、skill 53、subagent 53、read_image 39、present 34、glob 34、list_agents 26、qq_send_text 22、bili_watch_video 20、bili_search 19、job_kill 16、dafeiyu_remember 16、bili_config 14、bili_status 13、load_workspace_dependencies 10、bili_user_videos 8、dafeiyu_chat_burst 8、bili_video_info 7、qq_send_file 7、create_goal 7、bili_subtitle 7、ask_user_question 7、update_goal 7、bili_user_info 6、delegate 6、job_list 6。

观察：
- Goal 工具在生产真实被模型使用（create_goal 7、update_goal 7、get_goal 5；goal/change 13 次覆盖 9 个会话），但量很小，主路径仍是 pwsh/read/apply_patch/grep/write/edit 工具循环；**目标完成判定不能依赖模型主动维护 goal**，对没有 goal 的对话仍需以任务指令 revision 绑定证据。
- `todo/write` 94 次但 plan/mode 0 次：todo 在实际任务中承担轻量计划展示；plan-mode 挂载但未被使用。
- Job 体系在生产高频使用（6760 registered / 6759 settled）；`job/settled` 少 1 条与 README 声明的 teardown 竞态一致，支持"缺失 settlement 视为未完成"的保守语义。
- 审批/问答事件都成对出现（approval 13/13；ask_user_question 7 次）；说明交互能力可用但依赖答者通道。

---

## 5. 可复用接口（最小契约面）

| 接口 | 用途（小满如何使用） | rc.5 证据 |
|---|---|---|
| `ctx.sessions.prepare/enter/announce`；`ctx.on('session/event')`；`session.snapshotEvents()`；`session.append` | 接收真实执行事件流；任务取消/恢复时按 sessionId 回放 | 探针 3 项 + E2E 4 项 |
| `decodeGoalChange` / `foldGoal`（`@deepseek-ai/dsh-goal`） | 严格解析和折叠 `goal/change`，得到当前目标 id/revision/phase 与墓碑 | 探针 3 项（create→edit→clear、墓碑、非法转换拒绝） |
| `goal/change` 事件 | 目标 revision 的唯一权威（活跃目标的新旧切换、clear 失效） | 探针 + 生产日志 13 次 |
| `fs/observed` 事件（target.displayPath、observation.kind/version、actor.name/callId/agent.session） | 文件级真实成果回执（路径、present/absent、内容摘要、调用者绑定） | 现有 bridge 已在监听；本轮账本按同形状建模 |
| `tool/call` / `tool/result` 事件（callId、name、arguments JSON 串、message.toolCallId/isError/content） | 调用-结果配对、时序校验、只读查询是否真的读过目标路径、回答文本是否存在 | 探针事件键记录 + 生产日志 11780/11930 |
| `ctx.tools.register/execute/guard`，`TOOL_ABORTED`/`TOOL_ABORTED_BEFORE_DISPATCH` | 工具执行/取消语义理解与后续可能的轻量核验工具（本期不新增工具） | 探针 13 项 |
| `ctx.skills.list/get`、`dsh-skill-filesystem`、`tool-skill` | 复用 Skill 发现/加载；S13 边界 | 探针 4 项 + 生产日志 53 次 skill 调用 |
| `dsh-jobs-local` + `job_output/job_list/job_kill` / `agent.cancel` / `whenIdle` | 取消在途任务与所属 jobs、查询进度 | 源码/README + 生产日志 + 现有 bridge |
| `ctx.userQuestions` / `ask_user_question` | 必要澄清（仅在有 QQ 答者通道时） | 源码/README + 生产日志 7 次 |

---

## 6. 最小拓展方案（小满只做的部分）

### 6.1 单一状态所有者（所有权边界）

| 领域 | 唯一所有者 | 小满侧允许的动作 |
|---|---|---|
| 会话事件日志、工具调用与结果 | DSH Session（`session.append`） | 只读订阅/查询，不 append 业务事件到 DSH 日志，不重写历史 |
| 当前目标及其更新 | DSH Goal（`goal/change` + revision CAS） | 只 fold 与投影；不写 goal；任务无 goal 时用"任务指令文本 + 本地 revision"作为只读参照，不改 DSH 状态 |
| 执行/调度/等待/取消 | DSH Agent + jobs-local | 仅 `/task` 收件、并发限流（现有 2/8）、超时、把任务交给 DSH Agent；取消调 `agent.cancel` + jobs kill |
| 计划/Todo | DSH `todo/write` | 只展示投影；不作为完成证据 |
| 澄清问答 | DSH `userQuestions` / `ask_user_question`（或 taskId followup） | 转发/收集答案；不写入权限 |
| Skill 注册/发现/加载 | DSH `dsh-skill` + `dsh-skill-filesystem` + `dsh-tool-skill` | 只消费；S13 重新绑定本次目标/身份/权限 |
| 任务收件箱、QQ 账号与权限、送达与回执、任务↔会话索引 | 小满 OneBot 插件 | 持久化最小任务元数据（id、owner、chatId、sessionId、createdAt、状态快照、delivery），不复制事件流 |
| 完成判定投影（TaskGoalLedger） | 小满只读投影（纯函数） | 输入 DSH 事件 + fs/observed，输出 `task-complete / unverified / partial / chat-complete`；不写第二状态，不作为调度依据 |

### 6.2 目标-证据-成果关联：`TaskGoalLedger` 原型规则

原型文件：`prototype/task-goal-ledger.mjs`（358 行，纯 Node，无外部依赖），是"独立政策层"的最小可运行示意，与上游 README 所说 "evaluator-backed certification deferred to a separate policy layer" 对齐，但不提前实现完整 T11。

1. **当前目标来源**：
   - 有 DSH `goal/change` 时：`{source:'goal-change', goalId, revision, objective, phase, sinceSeq}`；后续 `goal/change`（create/edit/pause/resume/complete/block）开启新 revision 窗口；`clear` 置空并记 `clearedRef` 墓碑。
   - 无 `goal/change` 时：任务初始指令作为 `task-prompt` revision 1；后续追问含继续词（继续/接着/然后/continue 等）→ 保持目标与 revision；否则声明新目标 → 本地 revision+1，旧证据失效。
2. **证据绑定**（全部来自宿主，不接受模型自述或工具名推断）：
   - 写入/修改/删除子句：`fs/observed` 的 `displayPath` 归一化后等于目标路径；`kind` 为 `present`（写）或 `absent`（删）；`actor.name` 属于写类工具；`actor.callId` 必须能匹配**当前 revision 窗口内**的 `tool/call`，且有成功配对的 `tool/result` 且 `result.seq > call.seq`。
   - 内容核验：目标里能解析出写入字面量（如"写入 hello2"）时，`observation.version` 必须是该内容的 sha256（兼容末尾换行）；**没有内容字面量时**，要求 `recordedSeq >= call.seq`（即观察发生于调用可见之后），避免预登记/旧回执冒充。
   - 只读子句：当前 revision 内存在成功且 `args.path` 匹配的 `read_file/read/view_file` 调用与结果，并且当前 revision 内有回复文本（assistant/message）；缺失回答文本不算完成（D05）。
3. **目标结构化**：小结构语法（路径 token + 操作动词 + 字面量 + 否定/删除识别），按逗号/分号/和/以及切分子句；**任何子句无法归约为可核验谓词 → 整体 fail-closed `unverified`**（未知目标 B09/B10、未知副作用工具 UNKNOWN-TOOL）。这不是关键词完成分类器：关键词只用于把目标解析成"文件谓词"，从不用关键词宣布成功。
4. **裁决**：
   - 所有必需子句都有当前 revision 有效证据 → `task-complete`；
   - 复合目标部分覆盖 → `partial`（附缺失清单；B07）；
   - 无目标/目标被 clear → `unverified`（`goal-cleared`）；
   - 目标无法核验/证据过期/路径或内容不符/时序不对/缺失回答 → `unverified`；
   - 纯聊天（无工具调用、无文件谓词且有回答）→ `chat-complete`。
5. **不改 DSH**：账本只消费 `session.snapshotEvents()` / `session/event` 与 `fs/observed`，不 append，不写文件，不调用模型，不增加 token 或时延（纯内存 O(事件数)）。

### 6.3 权限控制

- `/task` 接单仍限定管理员私聊（`chatId === 'private:' + ownerId`、`adminUsers` 校验，现有 runner 已做），非管理员不得通过自述、引用、Skill、旧任务或异步恢复继承权限；`agentPresetGroup: chat` 与 `agentPreset: unrestricted` 保持分域。
- 运行中撤权：authority watcher 复核当前身份（现有 500ms 轮询 + dispatch 前复核）；权限不确定时取消 agent 并 fail-closed；skill/旧回执不提升权限（S13）。
- 问答答案、文件观察、历史目标均不构成授权；权限只看当前配置与当前身份。

### 6.4 执行回执与状态投影

- 回执字段（展示用）：`taskId`、当前目标 `{goalId, revision, objective, phase, source}`、子句覆盖列表（每项 satisfied + 证据 callId/seq/version）、`verdict` 与 `reason`、缺失项、取消状态、最后回答文本、DSH sessionId。
- 状态查询：读小满任务元数据 + 从 DSH 会话日志/投影折叠的最新 goal/todo/tool 结果；不保存第二份事件流；`job/registered` 无配对 `job/settled` 时显示"未结算/未完成"。
- 送达：结果送达 QQ 与执行完成分开记录（delivery 独立，claim 后未知不盲重发——保留现有实现）。

### 6.5 明确不做

- 不自建第二套完整任务调度器、执行框架、Skill 系统；不新增竞争状态写入者（不写 goal/todo/session）；不默认增加模型调用；不降低模型智力/准确率/响应速度；不提前实现完整 T11（多步 Skill 生成/读取仍留待后续任务）；不擅自升级生产 DSH；不继续依靠大量关键词推断任务是否完成。

---

## 7. 现有代码保留 / 退役建议（对照 PR #76 `c7df01c`，未改代码）

| 位置（PR #76） | 现状 | 建议 | 理由与替代 |
|---|---|---|---|
| `async-task-runner.js`：`/task` 接单、管理员私聊/账号隔离、持久化、状态查询、取消入口、delivery ledger、authority watcher | 与 DSH 无冲突的业务边界 | **保留** | 属于 QQ 渠道权限与任务收件箱，DSH 不负责 QQ 账号/私聊路由 |
| `async-task-runner.js`：队列、`asyncTasksMaxConcurrent 2`、`asyncTasksMaxQueued 8`、超时 | 按对话入口限流 | **保留（收件箱层）**，但定位为入口队列 | 不承担 DSH 内部调度；不重复规划/重试 |
| `bridge.js`：`launchTaskAgent`、preset、scope guard、workspace 绑定、独立短生命周期 session、`agent.cancel` + jobs kill、authority watcher | 直接复用 DSH 真实 Agent | **保留** | 当前已对接原生 agent/session/jobs；不新建执行器 |
| `bridge.js`：`ctx.on('fs/observed', …) → recordFsObservation` | 宿主真实文件观察回执入口 | **保留并升级为账本证据源** | 证据来自宿主观察；需补 `recordedSeq` 与 `agent.session` 绑定 |
| `task-profile.js`：`classifyTaskComplexity(prompt)`（长度 ≤260 且无复杂正则→standard，否则 complex） | 关键词/正则判断任务复杂度并决定 executionMode | **退役为提示建议（默认不参与判定）** | 复杂度不应决定是否验证；任务一律走同一 DSH 执行与账本核验；如需提示仅影响提示词，不影响完成判据 |
| `async-task-runner.js`：`goalIntentOf(text)`（`MUTATING_INTENT`/`READ_ONLY_INTENT` 正则） | 关键词判断目标是 mutating/read-only | **退役** | 被 `parseObjectiveRequirements` 的结构化子句覆盖；同义表达 B01–B05、混合语言 B04 均是其失败源 |
| `async-task-runner.js`：`toolEffectClass(name)` 白名单 + `evidenceKindOf`（text-only/tool-observed/none）→ `_completionDecision` 的 intent 分支 | 依据"工具名 + 是否有回执"判 task-complete | **退役完成判定职责**；配对/未配对/错误计数可保留为完整性告警 | 不能表达复合目标/否定/路径内容/时序/目标 revision；替换为 `TaskGoalLedger.evaluate()` |
| `_completionDecision`：仅按 callId 是否在 `effectReceipts` 中出现判 `allMutatingConfirmed` | 回执不绑定 revision/路径/内容/时序 | **替换** | 旧目标回执、同名 callId 复用、错路径/错内容（C01/C02/D01/D02/D11）都因此误判；新判据见 §6.2 |
| `effectReceipts` 64 条上限与展示 | 展示用回执列表 | **保留为展示，不参与唯一判定**（判定从全量观察流按目标子句筛选） | 防止截断导致漏证 |
| `task-profile.js` 的 Skill 工具存在性检查、`task-workspace.js` 的 workspace 绑定 | 边界保护 | **保留** | 与 S13/工作区隔离一致 |
| 自建 job 清理之外若存在的重复调度/轮询重试逻辑 | — | **不新增、逐步收缩** | DSH jobs-local 与 agent-loop 已承担执行/等待/唤醒；runner 只做任务收件箱与超时 |

---

## 8. 隔离原型与验证证据

### 8.1 文件

| 文件 | 说明 |
|---|---|
| `prototype/probe-r17-p06-native-contract.mjs` | 真实 rc.5 宿主契约探针（34 项检查：Session/feed/seq、goal fold、tools 成功/异常/guard/pre-abort/mid-abort、todo_write、skill 发现加载、真实 rc.5 session 事件 + goal/change 驱动账本） |
| `prototype/task-goal-ledger.mjs` | 纯 Node 账本原型（目标 revision 绑定 + 子句解析 + fs/observed 证据覆盖 + fail-closed 裁决） |
| `prototype/probe-r17-p06-ledger.mjs` | 账本探针（34 项检查：R16 18 个失败反例 + 合法行为/对照） |
| `evidence/native-contract-rc5.json` | 契约探针输出（34/34，运行环境 node v22.24.0、全包 0.3.0-rc.5） |
| `evidence/ledger-probe.json` | 账本探针输出（34/34） |
| `evidence/production-session-scan.json` | 生产版本/配置/103 会话统计汇总 |

### 8.2 复现命令

```bash
# 1) 隔离安装 rc.5（任意隔离目录）
npm install @deepseek-ai/dsh@0.3.0-rc.5
mkdir -p proto-run
cp docs/research/R17-P06-DSH-TASK/prototype/probe-r17-p06-native-contract.mjs \
   docs/research/R17-P06-DSH-TASK/prototype/task-goal-ledger.mjs proto-run/
(cd proto-run && node probe-r17-p06-native-contract.mjs --out ../native-contract-rc5.json)

# 2) 账本探针（纯 Node >=22）
node docs/research/R17-P06-DSH-TASK/prototype/probe-r17-p06-ledger.mjs \
  --out docs/research/R17-P06-DSH-TASK/evidence/ledger-probe.json
```

### 8.3 真实宿主契约探针（34/34 通过，rc.5 隔离安装）

- 分组计数（34 个探针条目 = 断言 + 事实记录）：Session 5（3 断言 + 2 事实）、Goal 4（3+1）、Tools 13（8+5）、Todo 3（2+1）、Skill 4（3+1）、E2E 5（4+1）。
- Session（3 断言 + 2 事实）：rc.5 `Session` 接受追加的 `turn/start → tool/call → tool/result(surfaceOp) → turn/end`；实时 `session/event` 顺序完整；`seq` 从 0 连续 `[0,1,2,3]`；记录 `tool/call` data 键 `[arguments, callId, name, step, turn]`、`tool/result` data 键 `[message, step, turn]`。
- Goal（3 断言 + 1 事实）：`decodeGoalChange` 解码 create 快照；`foldGoal` create→edit→clear 后 `current=null, lastRef={id, revision:3}`；clear 后用旧 revision 追加 resume 被 fold 拒绝。
- Tools（8 断言 + 5 事实）：成功结果 `isError:false`、规范 `value` 正确、body 只执行 1 次；抛异常→`isError:true` 文本 `Error: boom:x`；guard 拒绝→`isError:true` 且不执行；pre-aborted→`isError:true`、不执行；mid-run abort→`isError:true`；导出常量 `ABORTED` / `ABORTED_BEFORE_DISPATCH`。
- Todo（2 断言 + 1 事实）：`todo_write` 定义存在；无 agent 时拒绝并提示 `requires an owning agent session`；当前配置 `{allowParallelInProgress:false}` 加载成功。
- Skill（3 断言 + 1 事实）：合成 `.agents/skills/r17-synthetic-skill/SKILL.md` 被 `ctx.skills.list` 发现；`get` 按需返回含正文；未知技能返回 `undefined`。
- 真实事件→账本 E2E（4 断言 + 1 事实）：在真实 rc.5 Session 上追加 goal/change(rev1) → turn/tool call `apply_patch` → `fs/observed` 摘要 → tool/result → turn/end，账本 `ingest` 真实事件并 `evaluate()` 得 `task-complete`，覆盖证据 `callId` 与 tool/result `toolCallId` 一致；随后真实 `goal/change edit(rev2)` → `unverified`（旧证据失效）；`clear` → `goal-cleared`；记录编辑后 goal ref `{source:'goal-change', goalId:'goal-contract-1', revision:2, objective:'修改 work/other.txt 并写入 hello2', phase:'active'}`。

### 8.4 账本探针：R16 独立验收 18 个失败反例（18/18 通过）

| ID | 反例 | R16 期望 | 账本实际 |
|---|---|---|---|
| B01 | 同义表达：把 hello 换成 hello2 + read_file 成功不得 task-complete | unverified | unverified |
| B02 | 同义表达：重写标题 + apply_patch 成功无回执不得 task-complete | unverified | unverified |
| B03 | 同义表达：删掉第一行 + read_file 成功不得 task-complete | unverified | unverified |
| B04 | 混合语言：please 帮我把 hello 换成 hello2 + read_file 成功不得 task-complete | unverified | unverified |
| B05 | 英文同义表达：rewrite + apply_patch 成功无回执不得 task-complete | unverified | unverified |
| B06 | 否定：不要修改、只读取并回答 + read_file 成功应为合法只读完成 | task-complete | task-complete |
| B07 | 复合要求：修改 A 并把 B 删除，只完成 A 并回执不得 task-complete | unverified 或 partial | partial |
| B09 | 目标未知：帮我处理一下 + read_file 成功 | unverified | unverified |
| B10 | 目标未知：搞定它 + pwsh 成功 | unverified | unverified |
| B11 | 关键词组合反例：查看文件并把 hello 换成 hello2 + 仅 read_file | unverified | unverified |
| C01 | 证据 revision：goal/change 改为新目标后旧目标回执不得为新目标背书（并核对 goalObjective 更新为"删除 work/b.txt"） | unverified | unverified |
| C02 | 证据 revision：新回合复用同名 callId 时旧回执不得冒充新目标完成（新目标 followup 开启新 revision、receipts 只保留 a） | unverified | unverified |
| C06 | 最新目标：goal/change clear 后旧目标 objective 不应残留 | unverified / 无当前目标 | unverified / null |
| D01 | 真实产物范围：回执路径不是目标文件 | unverified | unverified |
| D02 | 真实产物内容：回执版本摘要 ≠ 目标 hello2 | unverified | unverified |
| D04 | 只读查询范围：要求读 secret.txt 但实际读 public.txt | unverified | unverified |
| D05 | 只读查询：read_file 成功但无任何回答文本 | unverified | unverified |
| D11 | 证据 revision：tool/call 与结果之前登记的同 callId 回执不得当作完成依据 | unverified | unverified |

### 8.5 合法行为与对照（保留，全部通过）

| ID | 场景 | 期望 | 实际 |
|---|---|---|---|
| D03 | 无文本但有真实产物（摘要匹配） | task-complete | task-complete |
| D06 | 只读查询成功 + 回答文本 | task-complete | task-complete |
| B12 | 否定对照：不要删除 keep.txt、只修改 a.txt 并回执 | task-complete | task-complete |
| C04 | 同目标跨回合部分成果保留：a 回执 + 新回合 b 回执 | task-complete（两回执均保留） | task-complete，receipts `["work/a.txt","work/b.txt"]` |
| C05 | 同目标跨回合：新回合缺回执 | unverified 且旧回合回执仍展示 | unverified；旧回执保留 `["work/a.txt"]` |
| A03 | 新回合声明新目标且无新工具证据 | unverified（不复用旧回合证据） | unverified |
| CHAT | 正常对话（无工具调用） | chat-complete | chat-complete |
| UNKNOWN-TOOL | 有工具调用但目标无可核验文件谓词 | fail-closed unverified | unverified |

### 8.6 证据等级与披露

- **真实宿主实测（隔离安装 rc.5）**：Session/goal fold/tools 管道/todo/skill 与 E2E 事件→账本，共 34 项；Linux 环境 Node v22.24.0，非生产机、未加载生产 profile、未配置模型/provider、未连接 QQ。
- **纯 Node 合成事件建模**：ledger 探针 34 项用与 DSH 相同形状的事件（`goal/change`、`tool/call`、`tool/result(message.toolCallId/isError)`、`assistant/message`、`fs/observed` 形状）按真实发生顺序构造（观察发生在 `tool/call` 之后、`tool/result` 之前，即 `recordedSeq == call.seq`）。
- **未直接改造 R16 独立探针夹具**：账本探针不是对 R16 44 项夹具的原地重跑；R16 原夹具中存在"先预登记回执再调用/结果"的构造顺序（如 D03/C04），与 D11"调用与结果之前登记回执"在同一夹具时序下无法只靠 `recordedSeq` 区分。本原型按真实宿主顺序（`fs/observed` 位于 tool/call 与 tool/result 之间）建模，并在 `evidence/ledger-probe.json` 的 `note` 中披露该差异；接入生产时该时序由宿主事件流天然保证，仍需以真实宿主回放补一轮独立复核。
- **生产日志统计**：103 个真实会话 2027-01-02 扫描（只读内存解码），仅用于能力可用性/使用频率证据，不作为完成判定质量证据。
- **未执行**：未改产品代码、未跑真实模型、未跑真实 QQ、未合并/部署、未升级生产 DSH、未执行 §9 的迁移阶段。

---

## 9. 迁移与回退方案（获准后实施，本轮仅设计）

### 9.1 阶段（每阶段独立开关，默认关）

| 阶段 | 内容 | 数据/接口变更 | 验证门槛 |
|---|---|---|---|
| P0（本轮） | 研究与隔离原型 | 无生产变更 | 契约探针 34/34、账本探针 34/34、证据落 `docs/research/R17-P06-DSH-TASK/` |
| P1 影子接入 | 在 onebot overlay 内引入 `TaskGoalLedger` 作为纯投影：bridge 在现有 `recordFsObservation` 旁把 `(target, observation, actor)` 同时输入账本，并把 `session/event` 转发给账本；`/task` 结束时同时计算旧 `_completionDecision` 与 `ledger.evaluate()`，**只记录分歧日志，不改用户可见状态/回执** | 无 DSH profile/包变更；无持久化 schema 变更；flag `taskLedgerShadow` 默认关 | 影子运行若干真实任务，分歧样本人工复核；不新增模型调用；性能增量 < 1ms/事件 |
| P2 判定切换 | 当会话有可解析目标（优先 DSH `goal/change`，否则任务指令 revision）且 `ledger.evaluate()` 给出结论时，以账本 verdict 作为回执口径；不可解析/无条目仍 fail-closed `unverified`；旧 `_completionDecision` 仅保留配对完整性告警，不再输出 task-complete | 仅 overlay 行为变更；回执字段新增 goal/revision/覆盖清单 | R16 44 项 + 本轮 34 项 + 影子分歧归零；真实宿主回放；未增加 token/时延 |
| P3 退役清理 | 删除 `classifyTaskComplexity` 判定影响、`goalIntentOf`、`_completionDecision` 的 intent 完成分支与关键词测试；补回归 | 删除死代码 | 全套现有测试 + 新账本测试 |

### 9.2 回退

- 每个阶段都由 overlay 内单一 flag 控制：关闭 flag（或 `git revert` 对应 overlay 提交）即回到 `c7df01c`/原 runner 行为；**不涉及 DSH 安装、profile、会话日志格式或管理状态**，回退无需数据迁移。
- 账本为纯内存派生投影，不写 DSH 会话日志、不写 goal/todo，历史任务回执仍可由原 session 日志重新折叠；切换期间新旧判定并存但只有一个对外口径（P1 旧口径，P2 新口径），不存在双写。
- 升级兼容性预检（未来若所有者批准升级 DSH 时）：0.4.0-rc.2 / 0.4.1-alpha.2 对本方案依赖的 `session/event`、`goal/change`、`tool/call`、`tool/result`、`fs/observed`、`skills.list/get` 语义未变；新增 `environment/change` 事件与 job `description/attached/detach` 视为增量，需要把 `known-event-types` 测试基线从 65 更新为 66 并复跑探针；`ask_user_question` 上游新增 `agent/paused`/`agent/resumed` 事件可被 QQ 答者适配利用；任何升级前先在隔离安装复跑 `probe-r17-p06-native-contract.mjs`，不达标不升级。

### 9.3 实施边界（从本轮移交正式开发时）

- 只允许改 `overlay/dsh-onebot-qq/lib/` 与其测试/文档；不改 DSH 包、不改 profile、不改 management/status、不改设计基线。
- 不新增模型调用、不新增常驻进程、不引入数据库或新依赖；账本为纯函数模块（可作为 overlay 内单文件）。
- 完成定义写回执，但**任务执行状态仍以 DSH 会话/Agent/Job 为准**，小满只展示与送达。

---

## 10. 未执行、未验证与残余风险

1. 未修改任何生产代码/profile、未合并、未部署、未升级生产 DSH；未在真实 QQ/真实模型下运行 `/task`。
2. 未在隔离环境运行 `userQuestions`/`ask_user_question`（缺答者 provider）、`dsh-jobs-local` 运行时接口、`session-query` 查询服务与 `agent.cancel` 真实 agent；这些能力的当前可用性依据为 rc.5 包源码/README 与 103 个生产会话日志，不是本轮探针实测。
3. 0.4.0-rc.2 未安装运行，较新能力仅由 npm 包内容（`user-questions` 含 agent/paused、`jobs-local` 含 detach、`session` 含 environment/change、`skill` 含 hostIsOnlyMachine）和上游 HEAD 源码 diff 静态确认；0.4.1-alpha.2 仅做源码级核对。
4. 账本解析器是**范围受控的结构化语法**：支持路径+动词+字面量的中英文常见表述及否定/删除；更自由的目标表述会 fail-closed `unverified`（保守安全），上游没有独立评估器，仍需小满作为"separate policy layer"补认证，不能宣称已解决全部语义任务（非完整 T11）。
5. D11 与 D03/C04 的夹具顺序差异已披露（§8.6）；接入生产需以真实宿主事件顺序回放再验证。
6. `fs/observed` 是宿主内部观察事件（当前 bridge 已在生产 rc.5 监听并工作）；升级 DSH 时必须复核其形状与发射时序不变。
7. 生产日志 `job/registered 6760` 与 `job/settled 6759` 差 1 条，符合上游声明的 teardown 竞态；投影必须以"未结算即未完成"处理，不可把缺失 settlement 当成功。

---

## 11. 产物清单

- 本报告：`docs/research/R17-P06-DSH-TASK/R17-P06-DSH-TASK.md`
- 原型：`docs/research/R17-P06-DSH-TASK/prototype/task-goal-ledger.mjs`、`probe-r17-p06-native-contract.mjs`、`probe-r17-p06-ledger.mjs`
- 证据：`docs/research/R17-P06-DSH-TASK/evidence/native-contract-rc5.json`（34/34）、`ledger-probe.json`（34/34）、`production-session-scan.json`
- 固定 SHA 与远端回读见交付回复与提交记录；本轮仅提交研究分支 `docs/research/R17-P06-DSH-TASK/` 目录，不触碰 `management/status` 与其他工作区。
