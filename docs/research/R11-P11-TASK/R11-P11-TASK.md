# R11-P11-TASK｜复杂任务与轻量 Skill 成熟方案选型
日期：2026-12-31（中国时间）｜性质：选型、独立合成夹具；非实施、非验收、非放行。

## 1. 任务卡与固定对照
- 管理 main：`bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f`，管理 §7 已生效；状态 `management/status@9c6936774576918e453dff9fd71d5b3a169d53c3` 的 R11-P11-TASK 卡。读 AGENTS、开发须知、状态、设计锁定记录、01 §9–10、02 T11/S12/S13/§3.1/§4/§5、04 职责/接口/权限/迁移/T11、安全规范。01/02 当前 blob 与锁定指纹分别为 `8b87958f6ece32057a82e15c7af890ee0e6745ad`、`75aaffc5c27c726ce166f43613b59173701d7937`；04 当前 blob `bc4e08132316cb94053024abafadac53a4d5a9fa`。
- 代码对照：[PR #37](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/2b5b2b52367c17ebcb15b478d497f3ae26cb755d) 与 [PR #56](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/b32aad24f54a49064f06e785b1f38d6da1495c00)。四个相关文件在二者 blob 一致：async-task-runner.js `427eaff7d531ab572bc9d949ad8709d33c92f836`、task-profile.js `dd4fe076fcd9eff2258c1f237ed7272ac5fd08a0`、task-workspace.js `04b2ccb18a0fc00ff856d72f8d113611ff3fa182`、test/t11-complex-task-skill-prep.test.mjs `b27c878e7d3f6510d03fb4dec4ee74411c6baf0a`。本机既有 #56 对照副本四文件 hash-object 与远端一致，仅只读访问；未更改别人工作区。#56 仅固定对照，不是正式集成或已放行基线。
- T11 依赖 T07，状态仍阻塞；本轮仅获准调查、合成验证，不安装、不运行新增外部组件/资产，不接账号，不做真实高权限动作，不改生产源码、CI、设计、全局状态。交付仅研究分支，主控决定后续正式开发任务卡。建议会话名即本标题；当前未找到会话改名接口。

## 2. 现有执行路径：优先复用，不另起框架
| 源码/证据（#56） | 直接保留 | 尚未闭合 |
|---|---|---|
| overlay/dsh-onebot-qq/lib/async-task-runner.js:145–419,434–655 | /task 接单、同管理员私聊/账号任务隔离、队列、默认并发2、持久化、状态查询、取消；followup 针对活动任务，歧义多任务要求选 ID | followup 只是补充文本，无可核验的目标版本、依赖图、步骤证据和等待必要输入状态；运行中重启判 failed/unknown，不重放，正确保守但不支持细粒度续做。持久化失败与未知状态需进一步失效封锁 |
| bridge.js:502–703；tools.js:521 | launchTaskAgent 复用 DSH 真实 Agent、preset、scope guard、现有模型；绑定一次可信 origin、账号/连接代际、工作区；独立短生命周期 Session；取消走 handle.cancel 并清理所属 jobs；500ms authority watcher | 每次真实副作用/提交之前仍须复核最新目标和当前身份；现有检查主要在 dispatch/watch，不能保证非合作工具在副作用边界及时停止，旧版本迟到结果必须拒绝；长任务不能仅等整个 Agent idle |
| task-profile.js / task-workspace.js | 分级只是提示，模型自行选择工具/执行器；提示一次全局判断后局部调整；检查实际 skill/write/edit 工具；WorkspaceRegistry 严格 cwd/挂载/解绑 | 技能文本提示不等于内容/来源/权限校验；检测工具存在不等于 provider 能发现新目录/文件；缺输入时低风险假设与需要澄清须用任务完成标准区分，不能把无法验证的猜测当事实 |
| runner.js:182–227,310–327,895–1013 | effectReceipts 记录操作后 present/absent/版本；delivery 独立、claim 后未知不盲重发，结果私有范围与当前身份复核 | 64 条收据上限、128 字符 callId恢复限制、其他工具副作用未知（#37 独立报告有明确保留）；文件存在≠内容正确，工具无报错≠任务完成；运行 idle 时默认 completed 即使没证据（见 §6 实测） |
| test/t11-complex-task-skill-prep.test.mjs | 4 个预备测试：prompt、单任务 followup、workspace、runtime guard | 只证明预备契约，不证明实际 Agent 采用改序/只重做失效步骤，不证明真实 Skill 生成、自动发现、恶意内容拒绝，也不是完整 S12/S13 |

#37 的 [Host 专项](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/2b5b2b52367c17ebcb15b478d497f3ae26cb755d/docs/T06_T11_REAL_HOST_VERIFICATION_20261230.md) 与 [#56 Host 说明](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/b32aad24f54a49064f06e785b1f38d6da1495c00/docs/TASK_AGENT_HOST.md) 已覆盖受控真实 DSH Agent、作用域 guard、所属 Job 清理等。对照使用 DSH 0.3.0-rc.5、OneBot 0.12.1，现地隔离 Host 包清单确认 @deepseek-ai/dsh-jobs、dsh-jobs-local、dsh-tool-jobs 均 0.3.0-rc.5；该最小 Host 未见 Skill/Todo/Goal 包，不得推断生产 preset 缺失或已安装。#37 文档中的 E01–E08、真实 QQ/模型和其他工具回执等缺证继续保留。本轮未复跑真实 Host。

## 3. 上游已有实现与规划
DSH 上游 [deepseek-ai/deepseek-harness 固定源码](https://github.com/deepseek-ai/deepseek-harness/tree/c66d0951286d8351e85186dc50d660ae2703ba4c)（master 2026-12-29，MIT LICENSE，开发预览兼容性会变；这个源码提交不等于本机 rc.5）。以下为该提交的 README/设计记录现场核对，非生产版本能力承诺。

| 上游模块（以下链接全固定上述 SHA） | 功能和边界 | 选型 |
|---|---|---|
| [jobs/jobs-local/tool-jobs](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/jobs/README.md) | owning Agent Session 隔离、等待、取消、完成通知；[jobs-local](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/jobs/jobs-local/README.md) 是进程内记录，重启丢失，stopping 要等 producer settle 才回收容量 | **直接复用** 已有宿主 jobs；不将其当持久工作流，runner 保存任务/步骤事实 |
| [tool-todo](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/todo/tool-todo/README.md) | Session 日志中的整单替换、可持久恢复、可并行标记、reminder 默认关。模型写的 todo 只是计划/展示 | 若 preset 实际可用则复用计划展示/投影，禁止作为执行收据或第二状态写入者 |
| [interaction](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/interaction/README.md) | user-questions、ask_user_question、一次审批与 commands；问题在 agent 中暂停 | 有相容 QQ answerer 才适配；否则用已有同一 taskId followup 处理必要字段，后台无阻塞问答、其它独立步骤继续。答案不授予权限 |
| [goal/goal-round-driver](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/goal/README.md)、[plan](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/plan/README.md)、[subagent](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/subagent/README.md) | goal 有持久目标/可选自动 rounds；plan 模式指导而非限制工具；subagents 独立/继承历史/外部进程委派 | goal 可投影，不开自动 round driver，不把 plan 当 guard；只在单 Agent 与确定性工具确有不足且获得实际成本/效果证据后选择局部子代理，不默认多模型重复规划或主会话继承全史 |
| [skill registry](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/skill/skill/README.md)、[filesystem](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/skill/skill-filesystem/README.md)、[tool-skill](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/packages/skill/tool-skill/README.md) | 单 catalog、provider 注册/注销、按名加载、项目根优先于用户根、watch、动态目录摘要/按需正文、区分模型/用户可调用及 incomplete discovery。provider 保留 symlink 路径，因此不是安全沙箱 | **直接复用** registry/provider/loader，针对当前 scoped preset 验证实际 mounts/版本；只补生成及读取边界和验收，不新建 Skill 库或 watcher |
| [Task Surface 提案](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/.agents/notes/proposed/feature/2026-08-04-task-surface.md)、[取消传播提案](https://github.com/deepseek-ai/deepseek-harness/blob/c66d0951286d8351e85186dc50d660ae2703ba4c/.agents/notes/proposed/architecture/2026-07-19-required-cancellation-through-tool-capability-seams.md) | 均标 proposed。前者结构化 Web 问答，不是后台权限；后者明确下游异步 capability 可丢失 signal，拟逐 seam 强制传播 | 跟踪上游，不等同已交付；局部验证现有实际工具 cancellation/settle，不抢做完整 DSH 框架 |

该提交上游 MIT 许可与各依赖及实际发布包仍须分别核对；待主控授权才更新 DSH 版本。实际 Skill 兼容应先测试 rc.5 的当前 preset，若缺功能先考虑同版已存在插件或最小适配，不盲升 master。

## 4. 成熟开源横向选型（固定可复现引用）
版本是选型研究锚点，不是推荐直接安装的最新版本；核对 GitHub commit、源码、许可证/包声明，未执行第三方库、未测试 Windows 包安装或安全漏洞数据库。成熟度以公开源码/API/发行历史及已有生产用途形态定性，不凭 stars 或宣称本机验证。

| 方案、版本及许可 | 可复用能力 | 适配代价与裁决 |
|---|---|---|
| [p-queue v8.1.0](https://github.com/sindresorhus/p-queue/tree/70dd11f35ae1853f002e017f3ed06a2497715d99)，MIT，Node>=18，ESM；成熟单目的 Promise 队列 | 并发限制、排队/优先级、AbortSignal、队列空闲等，无 LLM/常驻服务 | **仅备用局部适配**。runner 已具队列且 DSH jobs 已管理执行。固定源码 source/index.ts 的 abort race 可能在底层还运行时释放队列 slot；不能用 onIdle 推断真实 quiescence。无持久依赖/证据/授权。Windows 理论 Node 兼容，需实际负例/压力验证后才能替换队列内部实现 |
| [XState 5.19.0](https://github.com/statelyai/xstate/tree/65088b6a595a0c69f312fec5f91916e1dbc81b46)，MIT；成熟 statechart/actor 库 | 状态转换、guards、并行状态及 persisted snapshot/restore。可把接受、运行、等待、待核实、完成、失败、取消转换表示为纯确定式状态 | **条件备用**：若现有状态转换已变复杂，复用纯 transition 或 actor logic，单一 ledger 仍行为内核写入。restore 不是副作用幂等/实际证据；恢复调用或 actor 重启可能重跑效果，先核对未知。小步状态不值得先引库；低运行开销预期而非实测 |
| [LangGraph.js 0.2.67](https://github.com/langchain-ai/langgraphjs/tree/6359dc9ca76c0d099da38bd6db857a3ed273c641)，MIT，Node>=18，成熟 Agent graph/checkpoint/HITL 工具族 | graph 节点/边、checkpoint、interrupt/resume、并发分支；固定源码 libs/langgraph/src/interrupt.ts 可核。节点恢复可能重新运行前部，必须把写操作拆成幂等节点或独立 claim | **机制参考、不接入**。需另一运行时/持久 checkpointer，若用 agent 节点易叠加模型和重复状态，不能自动证明产物、撤权、送达。无必要全量换 DSH |
| [Temporal TypeScript SDK v1.12.1](https://github.com/temporalio/sdk-typescript/tree/8d489e33b2994438fbaed2c9354d99be1449dd82)，MIT（LICENSE.md），成熟持久工作流/Worker SDK | 确定性 replay、活动重试/心跳、signals、等待、补偿；活动须幂等并应明确取消/结果未知 | **参考** claim/checkpoint/幂等/确定退回模式，不引服务。需 Temporal 服务及 worker/native 环境、持久库/历史版本维护；本地 Windows 个人助理过重。非合作活动无法被魔法撤销，不能以工作流成功代替核验或授权 |
| [Agent Skills 开放规范](https://github.com/agentskills/agentskills/tree/83021e2be457a9b6679148719c1f6074f0ad975e)，Apache-2.0（仓库），固定 docs/specification.mdx | Markdown + YAML metadata、按需加载、目录包、脚本/资源是可选项；名称、描述限制与目录一致 | **直接采用兼容子集**，由 DSH 原生 registry 执行发现/读取；单独核对外部 Skill 内容、资产许可；不下载社区技能、不允许运行未经审查脚本、不给 Skill 注册永久权限。不另建自动学习系统 |

参考文档（补充解释，不取代上述固定源码）：[Temporal Activities](https://docs.temporal.io/activities)、[Temporal TS cancellation](https://docs.temporal.io/develop/typescript/workflows/cancellation)、[LangGraph Interrupts](https://docs.langchain.com/oss/javascript/langgraph/interrupts)、[XState Persistence](https://stately.ai/docs/persistence)。当前网页可能描述更新版本，不能直接套用至固定研究版本。

### 选择矩阵（定性比较，尚无真实性能/账单）
| 方案 | 真实完成可核验 | 首次动作/交付与准确率 | 状态/资源 | 模型与维护 |
|---|---|---|---|---|
| 原 runner + DSH + 局部补足（推荐） | 可绑定新 verifier；当前 idle 假完成须修 | 无需等待第二规划；只重做失效步骤可减少浪费，实际质量待验证 | 同一进程、同一存储所有者；少量有界元数据 | 原模型智力/必要推理不变；新增最小接口和 tests，维护低—中 |
| p-queue / XState | 都不自带业务证据 | 本地确定性操作低开销预期；无准确率保证 | 单进程；snapshot 不能替代动作 ledger | 零框架模型调用；引新版本与迁移成本，只有基线队列/状态复杂度证实值得才接 |
| LangGraph | checkpoint 不等于成果 | 恢复有用，但节点边界不当重做；需实测 | 持久 checkpointer + 图状态 | 可零新增 LLM，但 agent 模式易变双重规划与第二写入者，维护高 |
| Temporal | activity receipt 仍需核验 | 工作流恢复强；本机额外 IPC/服务开销未量化 | Server/worker/storage、环境维护高 | 不要求 LLM，却不是 DSH Agent 替代，额外运维明显 |
| DSH Skill + Agent Skills | 复用方法不复用完成 | 可缩短重复操作规划；加载正文需 Token，不必每轮加载 | 现有 provider 和受限目录 | 无自动学习、无需二次模型规划 |

结论不是某库缺功能就自建完整替代品，而是优先合并**已具备**的零新增依赖能力，行为内核仅补小满特有目标/证据/授权缺口。p-queue/XState 暂不依赖，LangGraph/Temporal 只取机制；不把成熟框架的成熟度等同锁定场景验收。

## 5. 最小接入方案（未来获准实施；字段/接口是拟议名称）
### 所有权与执行边界
QQ/channel adapter 解析可信 actor、账号/会话、消息 ID；任务控制（改口/取消/状态/澄清）走确定入口，不等聊天模型。行为应用只确定目标、必要输入、验收条件、可复用步骤；已有任务 Agent 使用原 model/preset 规划一次。行为内核是 taskId / revision / ledger / steps / effect / delivery 的唯一写入者；底层 DSH Agent、Jobs、文件执行器只提供结果事实；todo/goal 仅展示投影，Skill 目录由既有 provider 拥有。不能建立第二个任务数据库、永久权限缓存、竞争的调度器或把 task transcript 复制到 Life Memory。普通聊天通道不等待任务；状态查询/停止不需要模型；私人结果按接收者实时授权。单机仍保留既有 Windows 运行环境和生命活动。

拟议接口（用现有同语义接口就不重复新增）： 
| 接口 | 责任与关键字段 |
|---|---|
| accept/change/cancel/query(taskId, expectedRevision, requestId, intent, trustedContext) | 行为内核以消息事件 ID 防重；变更原子提升 revision，same taskId，不开新 Agent；取消/撤权优先。缺少 taskId 的多活动任务不猜 |
| registerPlan(taskId, currentRevision, stepDefs) | 行为应用提交 DAG（stepId, dependsOn, inputKeys, completionSpec, executorRef, requiredInputs）；内核验证循环/缺节点、工具范围、非空核验标准；仅本任务可编辑 |
| prepareStep/execute/observe/reconcile | 内核发行窄 scope 的 attempt（taskId, revision, stepId, generation, inputHash, effectId, deadline，当前 authorizationRef/AbortSignal）；实际 side-effect owner 开始/提交前校验，工具只返回 typed observation。禁止从 model payload 取 actor 或 auth；未知结果先人工/确定性读回核对，不能盲重试 |
| commitEvidence/verifyGoal | source、scope、输入/上游证据 hash、artifact/operation ID、实际状态/大小/内容 hash 或外部确认、timestamp、verifier 版本、失败条目；内核检查当前版本、目标、权限和证据足够性。结果可分别 partial/unverified/verified；核验失败不可 completed。模型文本只作解释 |
| requestClarification/answer | 仅缺失且会改变正确性/有实际影响字段时，记录 questionId、taskId、revision、必要字段、可信私聊。独立 ready 节点仍可推进；答复仅撤销对应等待，不启动第二任务、不授予权限；允许 cancel/followup，过时回答拒收 |
| read/generateSkill | 复用实际 DSH skill loader；生成仅在显式授权时，参数化方法与验证策略。返回 method digest、provider/scope、验证/发现状态；当前调用重新绑定工作区、目标、权限。不得把旧回执与身份当作 Skill 元数据 |

### 细粒度状态与失效
任务级：accepted/queued、running、waiting-input（存在独立 ready 步骤时仍可以 running + blocked step）、awaiting-verification/unknown、verified-completed、failed/partial、cancelled。步骤级：ready、blocked、running、effect-unknown、verified、failed、cancelled/stale。任务完成依据为最新 revision 的所有必要完成条件，不是 Agent idle、工具 success、todo/goal done 或模型文字；目标若明确要求实际送达才把送达列入完成条件，否则独立 delivery。

每步骤保存最小 input fingerprint（参数、依赖成果 digest、工作区/范围、验证器语义版本）。变更时先计算具体影响键及依赖传递闭包，仅重算受影响节点；已验证且仍有用的成果保留，旧 attempt 在最新 revision 检查下不得提交或交付。如果改变身份、权限、工作区、来源版本、删除状态或原材料内容，相关证据不能直接复用；必要时重新读核，而不是照搬旧 receipt。对新发现但难以表达影响的动态依赖明确标 unknown，保守核对相关步骤；确需重新全局判断才调用原模型。旧未结束独立步骤若仅版本变化未影响其输入，也是先 fence/核对后重新绑定结果，不能让旧票据继续执行。验收要测“改排序”复用时长读取，只重做 sort/render，不能因改一个字段把整个 workflow 重放。

### 幂等、实际完成、恢复与并行
用稳定 effectId（taskId、stepId、effect generation/输入 basis、操作种类、目标）与内部 attemptId 区别。同一实际效果的重试不更换 effectId；新的意图才分配新 generation。先持久化 claim（含 intent/expected evidence）成功才允许执行，之后保存 observation，核验后才标 verified；若 claim 失败停相关动作。崩溃/撤权/工具超时发生在发起之后一律 unknown，查原目标或提供方 receipts；只有明确证明未发生、当前条件仍有效且可安全重复时才重试。外部无法查证时保持 unknown，提示停/人工处理；不声称 exactly-once 或全撤销。收据上限与生命周期：展示可以截断，防重/未知 ledger 不可因截断丢掉有效键；过长 callId 使用稳定不可碰撞的内部标识或显式拒绝，仍保存可追溯引用。原件不变、内容 hash 和顺序、失败条目、收件人各自独立核验。通知失败只补确定未投递的通知；未知送达先查，不重新制作。

并发沿用 runner maxConcurrent 与 DSH jobs：仅依赖满足且不冲突的读取/独立步骤并行，共用可冲突资源串行（同目标文件/账户/工作区副作用）；不默认另起子 agent，不额外模型判断权限。停止/撤权/换号时立刻关闭 dispatch/commit fence，传播 AbortSignal 给所有子工具/Job；活动必须 settle/join 后释放资源并记录实际部分影响。取消不能逆转已发生的动作；对不合作的工具保持隔离和 unknown，并限制后续同资源动作，绝不宣称已停止真实写入或直接抢占槽位。DSH 原 handle.cancel/dispose 不绕过，不能仅 agent.cancel。普通聊天、模型不可用时状态查询和停止照常；避免在任务运行锁内 await notice/question 或持有全局聊天锁。

### Skill 的最小生成及发现
用户明确要求生成/修改才允许：完成并有证据后提炼可复用步骤、变量和校验标准，不自动沉淀、扫描或学习；S13 首次完成后在显式任务要求中生成。沿用 .dsh/skills/<name>/SKILL.md、必要时 .agents/skills，使用现成 YAML schema/provider；禁止从前一个任务带入 owner/account/授权、路径、凭据、私密片段、完成结论。示例只用变量与虚构值。不默认创建脚本，外部 Skill 脚本/远程来源必须另审授权和危险行为。生成应经过本地 schema 验证、路径/目录 containment（含 Windows junction/reparse/symlink 和真实路径检查）、名字冲突与原子写入，不覆盖未批准已有 Skill；对自然语言私人信息不能声称 regex 能识别全部，应作来源最小化、模板/人工审查与负例。创建后重新读取原文件、检查 hash/frontmatter、provider 实际 list 中出现相同名字及正确来源，随后 scoped skill 工具精确名称 load，核对正文；目录未发现或 provider incomplete 不能说可用。读取旧 Skill 在新任务中只提供做法，所有工具再走 live guard，目录可见性也必须按 actor/scope 过滤，旧 catalog/cwd 变更及时失效。删除/改名/重复名称、目录刷新滞后都要检验。任何身份/路径、命令或文件副作用必须受当前任务权限约束；Skill 内容不能当系统命令或凭据。

## 6. 本轮合成隔离验证（可复现，不算 T11）
环境 Windows / Node v24.22.3；无网络模型、无新安装依赖、无真实账户、无高权限操作。使用 Node 内置 test/crypto/fs，唯一写入为专用临时合成文件，测试结束清理；旧候选只读。
- 先核对上述四个 #37/#56 相同 blob（git hash-object）。在 #56 只读对照目录执行 `node --test test/t11-complex-task-skill-prep.test.mjs`：4/4 PASS，约 104ms（仅测试套件时间）。
- 附件 [r11-p11-task-probe.mjs](r11-p11-task-probe.mjs) 是合成契约夹具（Git blob `3d4b16722096cad482632e4085de997acbc4da73`）。执行 `node --test r11-p11-task-probe.mjs` 默认六条合成检查、跳过可选基线观察。完整运行：PowerShell `$env:XM_COMPARE_ROOT='<固定 #37 或 #56 的隔离 checkout>'; node --test r11-p11-task-probe.mjs`。本轮用 #56 已核对文件副本执行，7/7 PASS，84.6ms（非端到端任务性能）。
| 检查 | 实际观察 | 结论 |
|---|---|---|
| S12 缺字段、独立读取、改排序 | 读取先完成；仅 sort/render 失效，旧票据 commit 拒绝；缺 label 时不完成，补输入后才完成 | 合成 PASS |
| 失败与无变化 | 无证据 commit false、后继阻塞、独立 label 保留；相同指令不增加 rev | 合成 PASS |
| S12/S05 权限 | wrong actor/account/workspace、撤权拒绝；取消后不 claim，已有 evidence 保留 | 合成 PASS |
| 并行 chat/取消 | 挂起 synthetic worker，chat 回调先运行；发信号并释放 worker，0 commit | 合成 PASS（协作工具，不是真 QQ/OS） |
| unknown 恢复 | claim 持久化后独占创建合成文件，模拟重启读取 ledger，拒重复 claim；hash 核对才结算，通知未知，事后内容变化不盲重试 | 合成 PASS（不模拟真实原子 crash 或外部投递） |
| S13 | 严格示例 allowlist 拒旧 owner/私有路径/步骤；新 actor+scope 方可申请，新任务没有旧证据，撤权拒提交 | 合成 PASS（非通用 sanitizer、非真实 DSH Skill provider） |
| 实际对照反例 | 真实 AsyncTaskRunner，fake launch/idle、0 toolCalls、无输出，被记录 completed 且 result 含“模型没有返回可见文本” | **已复现基线缺口**，测试 PASS 表示反例成立，不是功能 PASS |

合成夹具只是机制假设验证，未直接使用 XState/p-queue/LangGraph/Temporal/DSH Skill provider，也不代表生产能力、并发原子性、Windows 实际桌面工具、真实撤权传播、QQ/模型/Token 或 T11 已通过。对照代码既有 completion caveat 不能替代目标 verifier。合成夹具采用保守每 revision fence，未实现对独立在途产物的自动 rebind、通用 DAG 或持久事务；正式实施不应直接复制夹具。

## 7. 后续验证、授权与回退
按顺序（前置 T07 放行并由主控固定候选后）：
1. **P0 复用与缺口复验**：同固定环境复跑 #37/#56 T06/T11 预备、人造空 idle 反例；实际 DSH preset scope 中检查 jobs、todo、ask_user_question、skill、writer，确认 provider/list/get/watch 及 exact tool 身份、当前 cwd。无现成方案的才补。
2. **P1 仅补行为内核事实**：在同一个 runner/ledger 增加目标版本、必要字段、步骤依赖指纹、证据/unknown 状态及独立 delivery；先保持旧 reader 兼容且 fail closed。S12：缺路径、可独立步骤、工具失败、改排序，人工核验清单、原件 hash、失败项和实际操作数。每类工具用真实入口的替身，再获准后用隔离 Windows 工具，断点包括 claim 前/后、操作前/后、结果持久化前/后、通知前/后；非可核对操作不得重试。并行同路径冲突、长步骤中普通聊天及时响应、旧版本迟到、热重载、超过64条和长 callId、防重复动作分别实测。
3. **P2 S13**：显式生成虚构方法，读取并验证实际 watch/provider 及 Agent 工具；重新进入不同隔离 cwd、换两个测试管理员、未知身份、非管理员、群聊、撤权/恢复、恶意 Skill/旧路径、同名覆盖、路径穿越/junction、读取或写入失败；授权和正文均不泄露。唯一 owner 不能混淆 Life 主人与管理员。非管理员实际工具调用与私有上下文/投递必须为零，失败关闭能力而不是聊天。
4. **P3 兼容/回退**：已有 S01–S06、S12/S13、§3.1、S15/S16 相关回归，结构门禁、overlay/patch parity，真实 Host、模型和 QQ 需分别获准；T11 正式验收按锁定原文，不把 P11 研究结果当放行。实验不修改门禁。
5. **真实配对计量（待证）**：保持相同高能力模型、必要推理、同一输入/工具与验收。简单任务、复杂缺输入/改口/故障任务分别测从请求到首次有效动作（不计接单文本）、目标已核验时间、通知时间、等待用户/队列/工具耗时、模型调用数和实际 token/cost（cache、失败、重试、验证分别记）、峰值 RAM/CPU、有效请求全部为分母的独立准确率、部分完成/失败/取消分列、重做步骤数与重复副作用数、忙时聊天延迟/体验。先固定样本和可接受波动；中位数、慢样本，样本足够才 P95；实际账单缺失记未知。没有真实性能结果，不承诺百分比节约，不降级模型或削必要推理。比较选用新依赖前后净收益、安装/升级、许可证与持久化迁移复杂度；若无明确收益保留旧机制补足验收即可。

许可待确认：DSH MIT、三个研究库 MIT、Temporal SDK MIT、Agent Skills 规范仓库 Apache-2.0 已核对固定源码（p-queue license、XState LICENSE、LangGraph LICENSE、Temporal LICENSE.md、Agent Skills LICENSE）。这不是所有第三方依赖、技能资产、发行目录、商标或云服务的许可结论。实际安装/发行前固定包版本、registry integrity/hash、SBOM/许可证/NOTICE、维护与漏洞复核；外部服务、下载第三方资产、引入依赖、真实机器权能、QQ/模型实测、对外提交与产品合流各需相应授权，未获准不执行。本轮未下载包或模型、未使用云工作流。模型/平台配置不变。

回退：不要迁移成第二写入者；新状态格式带 schemaVersion。先停止新 dispatch、停止/等待所有 owned Job、核对在途 claim/外部实际事实/结果未知/送达；保留老证据、撤权/删除与幂等 tombstone，迁移前备份并隔离演练兼容读取。旧 reader 若不能表达 waiting/unknown/新版本 fence，不允许直接启动旧路径，先只读/停用相关能力并核证可安全转换；不得丢掉 unknown 或恢复旧授权。切回确认合格的一条实际执行路径，已产生外部作用不能靠代码回滚撤销。删除新适配开关/临时 facade 并撤注册，保留原 DSH provider/任务查询；新依赖若未必要，直接不引入。若回退旧路径仍存在虚报完成或越权风险，关闭受影响能力、公开聊天继续。

**最终裁决**：选型完成并附合成证据；推荐 DSH 原生执行器、jobs 与 Skill registry/provider/loader 优先，现有行为内核按 S12/S13 补最小版本、步骤依赖/证据、澄清/恢复与取消提交 fence。p-queue/XState 条件备用；LangGraph/Temporal 仅机制参考。不新增自动学习、多模型重复规划或全量工作流服务。授权未扩大，产品、main、锁定设计、全局状态未改；正式 T11/S12/S13 未执行/未放行。主控核对研究成果并安排 T07 前置达成后的实施与独立验收。

