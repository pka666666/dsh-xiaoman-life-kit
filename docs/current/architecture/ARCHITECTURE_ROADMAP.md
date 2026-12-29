# 小满全系统架构设计与开发路线

> 状态：项目级长期路线与当前执行基线
> 维护位置：PR #13 `codex/architecture-boundaries-audit`
> 关联文档：`ARCHITECTURE_BOUNDARIES.md`、`MEMORY_PORT_CONTRACT.md`、`BEHAVIOR_KERNEL_CONTRACT.md`、`DEPENDENCY_GRAPH.md`
> 适用范围：小满 Life、QQ 接入、B站/电脑等外部能力、DSH 宿主集成及其基础设施
> 本文是路线记录，不代表其中所有设计已经实现或通过运行态验收。

## 1. 项目目标

小满的目标不是单纯的模块化聊天机器人，而是一个具备以下连续能力的 AI 生命系统：

1. **稳定人格与身份**：在不同 Session、渠道和时间跨度中保持身份连续，同时允许情绪、关系和成长状态合理变化。
2. **连续记忆**：能够保存、整理、检索和使用身份事实与真实经历，并遵守隐私、可信度和数据所有权边界。
3. **认知与自主意愿**：能够理解情境、形成目标和意愿、规划行为，也能够选择暂不行动。
4. **可信行动**：每个行动都经过身份、权限、作用域和生命周期校验；系统能区分计划、授权、执行和真实结果。
5. **长期成长**：成长必须有证据、边界和可追溯性，不把模型临时生成的判断直接变成稳定人格事实。
6. **可持续工程运行**：在 Windows/DSH 环境下可升级、可恢复、可诊断，且兼容已有数据与外部接口。

架构治理的目的在于明确职责、状态所有权、依赖方向和安全边界，不以文件数量、目录层级或微服务化为目标。

## 2. 目标架构

以下是逻辑分层，不要求立即拆成独立进程或独立部署。Session/Runtime Context 与质量治理横跨所有层。

| 层 | 核心职责与所有权 | 明确不负责 |
|---|---|---|
| 人格与身份层 | Persona 定义、稳定身份、关系模型、情绪状态、语言风格、成长状态及其唯一写入者 | 记忆持久化、渠道协议、外部任务执行 |
| Session 与运行时上下文层 | 当前用户/账号/渠道/Session/轮次/任务身份、账号 generation、取消信号、生命周期与上下文有效性 | 人格决策、领域数据所有权 |
| 记忆应用层 | 决定记什么、何时记、何时回忆、选择/排序/联想/整合策略 | 绕过内核直接操作底层存储 |
| 记忆内核层 | 身份记忆和经历记忆各自的持久化、索引、数据完整性、迁移、备份、访问控制与检索原语 | 决定角色应该想起什么；合并两类存储所有权 |
| 认知与行为应用层 | 情境理解、机会识别、目标形成、Life willingness、行动意图、规划与行为编排 | 直接授予权限或绕过执行内核 |
| 权限与行为执行内核层 | 身份/权限/作用域复核、能力证明、执行器调度、并发/取消/超时、防重、回执、恢复 | 替角色决定想做什么 |
| 工具与渠道适配层 | DSH 主会话、QQ、B站、电脑等协议转换、身份映射、工具注册与结果映射 | 持有跨渠道领域规则或绕过权限 |
| 插件与基础设施层 | 插件生命周期、依赖装配、文件/SQLite/配置/日志/调度/备份和资源管理 | 持有领域决策 |
| 质量与可观测性层 | 跨层测试、诊断、日志、追踪、指标、故障恢复与兼容性验证 | 代替业务模块承担运行逻辑 |

### 2.1 依赖方向

- 接入/渠道适配层调用应用服务；应用服务通过稳定端口调用内核。
- 人格与状态由明确的领域服务持有唯一写入权；其他层只读取受控投影或调用写入用例。
- 身份记忆与经历记忆是两个独立存储所有者，不能因为统一检索入口而合并数据模型或生命周期。
- 记忆应用层负责“记什么/想起什么”；记忆内核负责“如何安全、可靠地存取”。
- 行为应用层负责“想做什么/为什么”；执行内核负责“是否允许、如何执行、结果如何”。
- 行为与记忆通过稳定数据契约或事件协作，不互相导入对方内部实现。
- 基础设施和宿主能力通过依赖注入提供；业务模块不反向依赖插件入口或管理 UI。
- Life `index.js` 的长期目标是 composition root（依赖装配与生命周期入口），而不是承载所有领域逻辑。

### 2.2 必须严格区分的语义

以下概念不得压缩成一个 boolean，也不得互相替代：

- 模型提出的意图；
- Life 的 willingness/意愿判断；
- 读取预约或短时读取 capability；
- 一次性外部写入授权证明；
- 管理员高权限 action class；
- 平台实际执行回执；
- 结果未知、待确认、失败、取消和成功等不同执行状态。

## 3. 全系统治理范围

### 3.1 人格、身份与成长

- 统一 Persona 的定义和读取入口，消除 DSH 与 Life 之间重复、漂移的人格源。
- 区分稳定身份、主人批准的成长规则、证据派生的人格倾向、瞬时情绪、关系状态和行为决策记录。
- 每类状态明确唯一写入者、持久化位置、读取投影和更新条件。
- QQ/B站等渠道共享人格语义，渠道只负责表达适配。
- 成长记录需要来源证据、可信度、审核/批准状态和可撤回/修正机制；提示词注入不等于行为成功。

### 3.2 Session 与运行时上下文

- 统一用户、账号、渠道、Session、轮次、任务和 Agent 的关联模型。
- 对异步操作绑定创建时上下文，并在真正执行前复核当前 Session、账号 generation、身份和权限。
- 处理 Session 切换、重启、并发、过期、取消、宿主停止和插件关闭。
- 阻止旧轮次迟到结果污染新轮次，阻止跨账号/跨渠道状态串用。
- 运行时上下文应由可信宿主/接入层构造，业务模块不能从普通用户参数自行声明管理员或主人身份。

### 3.3 记忆系统

- 身份记忆（Identity Memory）与经历记忆（Episodic Memory）保持独立存储所有者。
- 应用层负责记忆提议、回忆策略、排序、联想、整合和使用；内核负责存取、完整性、迁移、备份和强制访问策略。
- 区分明确事实、真实经历、推测、模型生成内容、临时资料和外部来源。
- 完善可信度、来源追踪、去重、覆盖/纠错、遗忘、过期、衰减、容量和 token 预算。
- 私密读取必须有当前轮次/身份/域/角色/行为者授权；普通召回与特权历史检查分离。
- 不改变既有 JSON、SQLite schema、记忆 ID、备份格式或迁移语义，除非先提供兼容迁移方案。

### 3.4 认知与自主行为

- 梳理机会识别、情境理解、目标形成、意愿、规划、待办、调度、执行协调、反思之间的职责。
- Planner 输出类型化行动意图，不直接操作平台或持有权限。
- 统一意图生命周期：提出、验证、排队、执行、等待、完成、失败、放弃、过期、中断和恢复。
- 支持用户打断、优先级变化、节奏控制、主动行为和不行动。
- 反思必须依据真实执行回执与可访问证据，不能把计划或提示词注入误记为已完成行为。

### 3.5 权限与执行内核

- 统一身份、管理员、账号、渠道、会话、资源和 action class 的校验接口。
- `adminUsers` 中所有配置管理员均按既有授权规则获得后台高权限电脑控制能力；普通用户、群成员不得越权。
- 读取权限、私密读取、外部写入和管理员任务使用不同能力/证明。
- 异步任务在创建、排队、执行前及必要的每次高权限动作时复核权限；运行中撤权、配置热更新和宿主停止必须有明确语义。
- 统一执行器注册、并发控制、幂等键、防重、超时、AbortSignal、重试策略、清理和插件关闭行为。
- 记录真实平台回执；不能确认是否送达时必须保留“结果未知”，不能伪报成功。
- 对不可逆外部动作使用短时、限定目标/动作/账号/轮次的一次性授权证明。

### 3.6 工具、渠道和界面适配

- DSH 主 Session 工具适配器只负责工具 schema、注册/注销、参数解析、应用服务调用和结果渲染。
- QQ、B站、电脑控制分别负责协议、平台身份映射、API 调用和平台回执验证。
- 渠道插件不持有共享记忆、人格和行为规则的第二份副本。
- 管理控制台和设置 UI 通过应用服务工作，不直接依赖内核内部结构。
- 保持现有工具名称、参数 schema、返回结构和外部接口兼容，除非单独设计版本迁移。

### 3.7 插件与基础设施

- 检查 DSH 上游插件加载、工具注册、事件订阅、Session 生命周期和资源清理能力，避免重复实现。
- 明确插件启动、依赖装配、注册、热更新、注销、关闭和异常退出的状态机。
- 任务、定时器、事件监听器、文件句柄和临时目录必须有明确所有者与释放责任。
- 为插件隔离故障，防止单个外部平台异常拖垮 Life 核心。
- 配置、存储、备份和迁移要有版本、校验、原子写入和恢复策略。

### 3.8 质量与可观测性

- 形成静态依赖图、循环依赖检查、边界测试和数据所有权检查。
- 统一结构化日志、任务 ID、Session/turn correlation、错误分类和关键动作审计。
- 覆盖正常路径、权限拒绝、过期上下文、并发、取消、超时、重启、插件关闭和平台结果未知。
- 按 Windows + Node 24 + 实际 DSH 上游依赖验收。
- 分开报告静态检查、离线单测、集成测试、Windows CI、DSH 运行态和真实平台验收；不得相互冒充。

## 4. 开发路线与优先级

优先级表示当前执行顺序，不代表其他层不重要。质量/安全/兼容要求从第一阶段起横向生效，不等到最后才补。

### P0：身份记忆内核拆分的真实集成验收（当前进行中）

目标：确认已拆出的 `identity-memory-store.mjs` 与 `long-term-memory.mjs` facade 在真实插件装配边界下正确工作。

工作项：
- 已定位生产入口 `index.js` 中真实 `createLongTermMemory` 创建点，并审计其 Session、账号作用域、私密读取授权、检索/经历、观察、附件和待办依赖注入。
- 新增 `scripts/verify-identity-memory-runtime.mjs`：在精确解包并应用补丁的 `dsh-dafeiyu-life@2.8.7` 包中，通过原生 Node ESM 加载真实插件 `index.js`（校验 `name`、`apply` 和 `inject`）、facade、identity kernel、主 Session adapter 和全部相对上游模块；只在 DSH Agent/ctx 宿主端口使用窄测试夹具，不伪称已执行真实宿主 `apply(ctx, config)`。
- 原生 ESM 验证覆盖：稳定事实写入/去重、自主经历写入与私密召回、willingness 拒绝、stale turn、AbortSignal、账号 generation 变化、备份恢复、Session 重绑定、插件停止清理、facade 重启、旧 Session JSON 迁移去重和损坏文件 fail closed。
- 增加 Windows 写入失败回归：模拟原子 rename 目标冲突，确认原目标保留且临时文件被清理；`writeStore` 已改为失败时清理临时文件。
- 增加生产 composition root 静态契约测试，核对真实 `index.js` 的运行时依赖注入及私密读取守门调用。
- 保持公共导出、工具协议、JSON schema、身份/经历双存储所有权、备份格式和历史迁移兼容。
- `verify-patch-apply.mjs` 在上游补丁应用和 overlay 对比后执行上述原生 ESM 集成测试；临时解包目录按插件相对路径重建 `shared/` 契约位置，避免测试布局偏离真实安装依赖。每次修改均核对最新 head 对应的 Windows CI。
- 真实 Windows DSH 宿主验收步骤记录在 [`P0_HOST_RUNTIME_ACCEPTANCE.md`](../testing/P0_HOST_RUNTIME_ACCEPTANCE.md)：必须使用隔离 staging profile，禁用外部自主动作；验证真实 `apply(ctx, config)`、工具注册、写入/召回、Session/账号作用域、重启和清理。

退出条件：原生 ESM 插件入口导入、facade/kernel/adapter 集成、生产 composition root 注入契约和关键安全/生命周期测试通过；patch/overlay 一致；最新 head 对应 Windows CI 成功。**真实 DSH 宿主调用 `apply(ctx, config)`、真实 Session/账号绑定及 QQ 会话运行态仍需单独验收**，不能由测试夹具或 CI 代替。

### P1：Session 与运行时上下文治理

本阶段源码审计见 [`P1_SESSION_RUNTIME_CONTEXT_AUDIT.md`](../../archive/2026-12-29/testing/P1_SESSION_RUNTIME_CONTEXT_AUDIT.md)，拟议接口契约见 [`RUNTIME_CONTEXT_CONTRACT.md`](../contracts/RUNTIME_CONTEXT_CONTRACT.md)。第一版 /task per-Agent 工具 guard 已实现并通过 Windows Node 24 CI；完整 RuntimeContext 与真实 DSH staging 仍未完成。成本测量先行方案见 [`TOKEN_COST_OBSERVABILITY_PLAN.md`](../observability/TOKEN_COST_OBSERVABILITY_PLAN.md)：只记录已有 Provider usage，不调整自主调度节奏。

目标：建立跨 Life、QQ、工具和异步任务共享的可信上下文边界。

工作项：
- 梳理 Session/Agent/账号/用户/渠道/轮次/task 的实际创建、传递和销毁路径。
- 定义只读 RuntimeContext 契约及可信构造入口。
- 统一账号 generation、turn identity、AbortSignal、任务关联 ID 和上下文有效性判断。
- 检查事件回调、后台任务、延迟 continuation、工具执行和跨插件桥接的上下文传递。
- 第一版 /task guard 已通过 DSH 0.3.0-rc.5 agent-scoped tools.guard 在每次工具 dispatch 前校验 exact Agent/Session、task lifecycle、owner adminUsers、private owner/chat、bot selfId、取消状态与 deadline；后续已增加 OneBot process-local accountGeneration 与 RuntimeContextV1。下一步在真实宿主验证跨插件代际、in-flight 工具取消和副作用提交点复核。
- 2026-12-29 补齐第一版传输连接代际绑定：任务创建时捕获 OneBot 当前 socket 对象引用，每次 dispatch 必须仍是同一引用；这覆盖同一 self_id 下 reverse WebSocket 替换但 connectedFlag 不变的情况。新增纯 guard 与 bridge 集成回归，Windows CI/真实 staging 待验。详见 [`P1_TRANSPORT_GENERATION_GUARD_20261229.md`](../../archive/2026-12-29/testing/P1_TRANSPORT_GENERATION_GUARD_20261229.md)。
- 2026-12-29 开始落地 RuntimeContextV1：新增共享不可变上下文工厂/校验器，OneBotConnection 增加 process-local accountGeneration；QQ /task 在 Agent 创建时绑定 actor/channel/conversation/account-generation/Session/task/deadline，并在每次工具 dispatch 校验上下文、当前代际和 socket 引用。install-overlay 与离线 staging 镜像已接入 shared/runtime-context.mjs。仍缺 Life/Bilibili 账号 generation 统一、可靠 turn/message ID、父子执行上下文、在途副作用取消合作性及真实 DSH staging。
- 核实 /task 独立 Agent 的真实工具面：当前 setup 不调用 QQ registerTools，不能把 memberToolTier 的未知 Session fallback 直接定性为任务 QQ 工具绕过；重点验证 DSH preset 暴露的 shell/文件/桌面能力是否在每次 dispatch 前复核当前 adminUsers。
- 定义任务通知的 at-most-once / at-least-once 语义，区分发送失败与结果未知，避免完成通知静默丢失或盲目重复。
- 补充 stale turn、Session 切换、账号切换、并发、运行中撤权、迟到事件和插件关闭测试。

退出条件：关键执行链使用同一套上下文语义；过期/跨账号上下文在执行边界被拒绝；无旧任务污染新 Session 的回归证据。

### P2：权限体系与统一行动执行内核

目标：把分散在入口、Willingness、各类 gate、待办和平台适配器中的安全责任形成可审计边界。

工作项：
- 定义身份、角色、作用域、action class、capability/一次性证明和执行回执契约。
- 分离 public-read、private-read、external-write、admin-task。
- 统一执行前权限复核、并发/防重、超时/取消、执行器生命周期和回执状态。
- 专项验证 adminUsers 多管理员、普通用户隔离、运行中撤权、配置热更新和宿主停止。
- 保留各平台 API 自身的授权校验；内核授权不能替代平台权限。

退出条件：任何外部写入和高权限任务都无法绕过内核门禁；运行中撤权和取消有确定、可测试的结果；成功/失败/未知回执不混淆。

### P3：自主行为与认知内核治理

目标：形成从意愿到真实行动结果的单一、清晰生命周期。

工作项：
- 审查 `autonomous-planner.mjs`、`life-willingness.mjs`、`life-action-protocol.mjs`、`life-agent-read-runtime.mjs`、`read-action-execution-gate.mjs`、`life-continuation-write.mjs`、`life-video-action-bridge.mjs`、`owner-todos.mjs`、`async-task-runner.js`。
- 分离机会识别、意图生成、意愿判断、执行授权、执行协调和平台执行。
- 统一任务/意图状态机、调度、用户打断、过期、失败恢复和反思证据。
- Planner 只产出类型化意图；执行内核按 P2 契约执行。

退出条件：一条可追踪的 Intent → Authorization → Execution → Receipt 生命周期；不存在 Planner 绕过内核直连外部写入的路径。

### P4：主 Session 工具适配器与渠道边界

目标：让工具注册层变成薄适配器。

工作项：
- 将 `dafeiyu_remember`、`dafeiyu_memory_recall`、`dafeiyu_life_recall` 等主 Session 工具的 schema、注册/注销、参数解析和输出渲染，与记忆应用/内核分离。
- 保持工具名称、参数 schema、返回结构和 DSH 调用习惯兼容。
- 梳理 QQ、B站、电脑能力适配器，只保留协议转换、身份映射和平台结果验证。
- 清除渠道层对领域内部实现的反向依赖。

退出条件：工具适配器不持有数据、不自行授予权限、不实现领域规则；关键渠道契约有回归测试。

### P5：插件生命周期与基础设施故障隔离

目标：插件可安全启动、停止、重载和恢复。

工作项：
- 检查 DSH 上游现有生命周期/资源管理能力。
- 梳理插件依赖图、composition root、注册/注销和关闭顺序。
- 统一任务、timer、listener、临时资源的清理责任。
- 增加插件异常、平台不可用、存储失败和进程重启的隔离/恢复测试。
- Life `index.js` 渐进收敛为装配入口，不进行一次性重写。

退出条件：插件停止后无残留任务/监听器；依赖失败能局部降级；数据写入和恢复路径可验证。

### P6：人格、状态与成长体系

目标：人格内容统一、状态所有权明确、成长有证据且跨渠道一致。

工作项：
- 梳理 Persona、emotional-state、relationship、persona-growth、personality-evolution、QQ language style 的唯一数据源和写入者。
- 建立 Persona Context 应用服务，组合稳定人格、批准规则、证据派生倾向、当前情绪和关系上下文。
- 将渠道表达差异留在适配层，不复制人格状态。
- 验证成长证据权限、审批/撤回、跨 Session/渠道一致性。

退出条件：每类状态只有明确写入者；人格上下文可追溯；QQ/B站/主 Session 不出现互相漂移的身份副本。

### P7：记忆系统深化

目标：在内核边界和运行时上下文稳定后，优化长期记忆质量。

工作项：
- 深化身份事实与经历的来源、可信度、证据、纠错和覆盖关系。
- 区分临时资料、会话上下文、持久经历和稳定身份事实。
- 优化召回排序、去重、关联激活、过期/衰减和容量/token 预算。
- 完善备份恢复、迁移、隐私检查和特权历史检查接口。
- 保持身份记忆和经历记忆的独立存储所有权。

退出条件：记忆生命周期规则有明确契约和覆盖测试；召回质量改进不牺牲隐私与兼容性。

### P8：全链路质量、诊断与恢复

目标：把质量验证从零散测试提升为可追踪的系统级工程能力。

工作项：
- 建立模块边界、依赖方向、循环依赖和关键数据所有权检查。
- 统一日志字段、trace/task/session/turn 关联、错误分类和执行审计。
- 建立升级迁移、备份恢复、异常退出、部分失败和真实平台回执的端到端测试。
- 建立清晰的发布门禁与验收报告。

退出条件：关键用户流程能从入口追踪到存储/执行回执；故障可定位、可恢复；发布状态有可复核证据。

### P9：高级能力扩展

仅在核心架构稳定后推进：
- 多模型协作和模型路由；
- 成本/资源账本；
- B站与电脑控制能力深化；
- 更丰富的感知、多模态体验和主动交互；
- 其他长期成长能力。

退出条件：新能力复用既有身份、上下文、记忆、权限、执行和诊断接口，不引入平行架构。

## 5. 跨阶段不可破坏的约束

1. 不直接修改 `main`；所有改动在 PR 开发分支进行。
2. 不合并 PR，不把 Draft 当稳定版本。
3. 项目运行平台以 Windows 为准，CI 使用 Windows + Node 24。
4. 从 PR #13 当前最新 head 继续；提交后必须核对最新 head 对应 CI，不得拿旧 commit 的成功结果冒充。
5. upstream package baseline + patch + overlay 机制必须保持；改动前辨别代码属于 upstream、patch 还是 overlay。
6. 保持 JSON/SQLite/备份/记忆 ID/召回/配额/衰减/隐私/权限兼容。
7. 所有 `adminUsers` 管理员按既有规则获得授权能力；普通用户不可越权；身份必须来自可信运行时。
8. 异步任务执行时重新验证上下文和权限，不能只在创建时检查。
9. 不把模型意图、Life willingness、读取授权、一次性外部写入证明和平台回执混成一个 boolean。
10. 不为了模块化而抽象，不重复实现 DSH 上游已经提供的能力。
11. 不做大规模一次性重写；按最小可验证切片迁移，保留兼容门面。
12. 测试结果分级记录：静态检查 ≠ 离线单测 ≠ 集成测试 ≠ Windows CI ≠ DSH/平台真实运行态。
13. Token 成本优化必须先收集 Provider 实际 usage 和可核实价格；不得仅凭 task 次数、prompt 长度或估算上下文决定减少 Life 周期思考、情绪/兴趣活动、主动回忆或降低模型质量。真实成本与体验价值评估前，保留现有自主生活节奏。

## 6. 工作推进规则

- 当前唯一执行主线是 P0；其他阶段进入有序路线，不并行扩张。
- 每个阶段开始前，先读取 PR 最新 head、现有文档、真实调用点和依赖关系。
- 每个改动切片先明确：问题证据、目标职责、数据所有权、接口契约、兼容风险、测试和回滚方式。
- 先补边界测试，再做最小代码迁移；不以“文件变小”作为成功标准。
- 阶段完成必须满足对应退出条件，并在路线文档中更新状态、证据、遗留问题和下一阶段。
- 只有遇到必须由用户决定的架构取舍、外部授权、不可逆操作或需要用户本地操作时才暂停；常规审计、测试和兼容修复连续推进。

## 7. 当前状态快照（2026-12-28）

- 当前工作 PR：[#13 — 小满架构边界审计与迁移基线](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/13)。
- 开发分支：`codex/architecture-boundaries-audit`；PR 保持 Draft，不合并。
- P0 已从 VM characterization 推进到真实上游包原生 ESM 集成验收；`scripts/verify-identity-memory-runtime.mjs` 由 `verify-patch-apply.mjs` 在精确应用上游补丁后执行，并加载完整 Life 插件入口 `index.js`。
- 最新已验证代码提交：`0d65b92`；Windows Node 24 CI run `52316896326` 成功：101 个文件语法检查通过、131/131 离线测试通过、隐私扫描和 patch coverage 通过、Life 44 个文件及 QQ 28 个文件 overlay 对比通过，完整插件入口 ESM 导入及 facade/kernel/adapter 原生集成通过。
- 原生集成测试覆盖稳定事实/自主经历写入与召回、私密读取授权/拒绝、stale turn、AbortSignal、账号 generation 变化、备份恢复、Session 重绑定/重启、插件停止清理、旧数据迁移、损坏文件 fail closed，以及原子写入失败后清理临时文件。
- `index.js` 的生产 composition root 依赖注入由边界测试逐项核对；插件入口的 `name`、`apply` 和 `inject` 已通过 ESM 加载检查，但尚未真实调用 `apply(ctx, config)`，也未在真实 DSH 宿主进程跑 QQ 会话。隔离 staging 验收清单已建立，P0 仍待真实宿主验收，不宣布完成。
- PR #13 已有架构边界清单、记忆端口契约、行为内核契约、第一版依赖图和全系统路线文档；继续以这些文档作为统一基线。
- 当前主线仍按 P0/P1 顺序推进：R3 已移植并通过 CI，P1 第一版 guard 已通过 CI但待真实宿主验收；不启动 P1-P9 并行大规模重构。

## 8. 文档关系与更新规则

- `ARCHITECTURE_BOUNDARIES.md`：现状文件映射、风险证据、调用链审计和边界问题清单。
- `MEMORY_PORT_CONTRACT.md`：身份记忆/经历记忆与记忆应用层的端口契约。
- `BEHAVIOR_KERNEL_CONTRACT.md`：行为意图、权限类别、执行内核和回执契约。
- `DEPENDENCY_GRAPH.md`：静态依赖图及其覆盖范围/局限。
- 本文 `ARCHITECTURE_ROADMAP.md`：全系统目标架构、统一治理范围、阶段优先级和执行规则。

当现状审计或新证据要求调整路线时，先记录证据和影响，再更新本文优先级；不能因为单个模块当前容易修改就跳过依赖顺序。


## 9. 当前推进补充（2026-12-29）

- R3 本地真实 DSH 宿主验收报告已纳入仓库：P0_HOST_RUNTIME_ACCEPTANCE_REPORT_R3_20261229.md；本地提交状态和未送达远端的事实见 R3_DELIVERY_SUMMARY_LOCAL.md。R3 的 143/143 Windows Node 24 离线测试与 staging PASS 不等于当前 PR 已包含 R3 修复；需基于当前 PR head 三方移植并重新生成 patch。
- P1 首轮 QQ task / Session 源码审计已建立，重点转向 DSH preset 的宿主高权限工具边界；没有把 QQ tool 未映射 fallback 误报为已证实的 /task 工具绕过。
- 已核对 DSH 0.3.0-rc.5 的 per-Agent setup、agentCtx.tools.guard、ToolExecution.agent/signal API；推荐通过任务 Agent scoped monotonic guard 实现每次 dispatch 的实时管理员与上下文校验。
- 新增 TOKEN_COST_OBSERVABILITY_PLAN.md。现有 Life model-invocation-journal 记录 scene/trigger/provider/model/duration/result，但 tokenUsage 明确为 not-reported；model-usage 仅是 task-launch 次数。DSH LLM StreamChunk 已有 provider usage chunk，优先补齐这一观察数据，不改变 scheduler/autonomy cadence。
- 当前分支包含 R3 修复和 P1 第一版 task Agent guard；提交 15f13b0e 的 Windows Node 24 CI 已通过 150/150 测试及两个上游包 patch/overlay 一致性。P1 仍待真实 DSH staging；任何后续代码改动必须同步更新上游 patch。
\n\n### R3 移植验收状态（2026-12-29）\n\nR3 的本地修复内容已移植到 PR #13 分支，最终提交 420f49bd063ea3c6c19bb9dbb6330b479c2c0e1c。Windows Node 24 GitHub Actions run the GitHub Actions run for commit 420f49bd SUCCESS：143/143 离线测试、Life 2.8.7 45 文件 patch/overlay 一致、QQ 0.12.1 28 文件 patch/overlay 一致、native ESM memory runtime integration 全部通过。真实宿主 staging 证据仍引用本地 R3 报告；PR 仍为 Draft，未合并 main/未部署。\n\n\n### P1 第一版 guard 状态（2026-12-29）\n\n提交 15f13b0e：150/150 离线测试通过；Life 45 文件、QQ 28 文件 patch/overlay 一致；native ESM memory runtime integration 通过。已完成代码级 dispatch guard，尚未完成真实 DSH staging 和完整 RuntimeContext。
- 2026-12-29 P1 工具取消补强：按固定 DSH 0.3.0-rc.5 审计 Bash background Job、JobRegistry owner disposal、FS signal forwarding 与 CUA cancel/held-input cleanup。QQ task 在 cancel/timeout/stop/authority revoke 时先 kill 当前 Agent owner 的 running Jobs（不触碰 foreign/unowned/stopping），再取消 Agent；Agent dispose 仍负责最终 await。真实 Windows shell/file provider/CUA 中途取消仍待本机 staging，详见 [`P1_TOOL_CANCELLATION_AUDIT_20261229.md`](../../archive/2026-12-29/testing/P1_TOOL_CANCELLATION_AUDIT_20261229.md)。