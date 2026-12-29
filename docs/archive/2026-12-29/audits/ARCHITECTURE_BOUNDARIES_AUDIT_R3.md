# 小满架构边界审计与迁移基线

> 审计基准：PR #12 分支提交 `f4354ea4b788e48638cf257d15250dfb55f2b0a3`
> 本文提交分支：`codex/architecture-boundaries-audit`
> 状态：第一阶段审计记录；尚未执行模块迁移。

## 1. 目标与约束

本次模块化的目标是让人格、记忆、行为、接入和基础设施拥有稳定职责边界，而不是追求文件数量、目录层级或微服务化。

必须保持：

- `main` 不直接修改；所有改动在独立分支和 PR 中进行。
- 保留现有 DSH 插件加载方式、上游补丁生成/应用机制及 Windows 运行环境约束。
- 不改变既有配置、持久化格式、权限规则、人格行为和外部接口，除非有单独的兼容迁移设计。
- 不把此前搁置的 Life 额度策略 patch 覆盖问题混入本次工作。
- 每个迁移阶段独立测试；不能用静态检查替代真实 Windows/DSH/QQ/B站运行态验收。

## 2. 目标逻辑分层

以下是逻辑层，不要求独立部署，也不要求立即按目录重排。

| 层 | 所有权 | 不应承担 |
|---|---|---|
| 人格与状态 | 人格定义、情绪状态、关系状态、语言风格及成长状态 | 记忆存储、任务执行、渠道协议 |
| 记忆应用层 | 判断记什么、何时记、何时回忆、回忆内容选择、联想和自主回忆策略 | 直接操作底层文件/数据库 |
| 记忆内核层 | 记忆持久化、索引、检索原语、数据完整性、衰减归档、隐私与访问控制 | 决定角色应该想起什么 |
| 行为应用层 | 情境理解、目标形成、自主规划、行动选择、社交意图和行为编排 | 绕过权限门禁直接执行 |
| 行为内核层 | 执行器、权限校验、任务生命周期、并发/取消/超时、恢复和执行状态 | 决定小满想做什么 |
| 接入与适配层 | QQ、B站、DSH 主会话、模型和宿主工具的协议适配 | 承载跨渠道共享的领域规则 |
| 基础设施层 | 文件、SQLite、配置、日志、调度、备份和运行时 | 持有领域决策 |

建议依赖方向：

- 接入层调用应用层公开接口；应用层通过稳定接口调用内核。
- 人格与状态作为共享领域能力，被记忆/行为应用层读取；状态写入由明确的领域接口负责。
- 记忆和行为通过明确的数据契约/事件协作，不互相导入对方内部实现。
- 内核负责强制安全边界；应用层的判断不能替代权限和隐私校验。
- 基础设施由领域内核或适配器使用，不应反向依赖 Life/QQ 业务入口。

## 3. 当前文件职责初步映射

这是基于文件名、导入关系、导出接口和现有设计文档的初步归类。跨层模块标为“待拆分”，不能仅凭文件名视为已经满足目标边界。

### 3.1 人格与状态

| 文件 | 初步职责 | 处理 |
|---|---|---|
| `lib/emotional-state.mjs` | 情绪状态及持久化 | 保留为状态内核能力；提供稳定读写接口 |
| `lib/persona-default.mjs` | 默认人格内容 | 保留，核对是否存在重复人格源 |
| `lib/shared-persona.mjs` | 共享人格文件解析 | 保留为人格读取适配 |
| `lib/personality-evolution.mjs` | 人格演化/成长提议 | 与成长策略边界核对 |
| `lib/persona-growth.mjs` | 人格成长能力 | 与 evolution 合并职责审查，不预先合并 |
| `lib/qq-language-style.mjs` | QQ 语言风格表达 | 将风格模型/成长归属共享人格领域，QQ 只保留渠道适配 |

### 3.2 记忆

| 文件 | 初步职责 | 处理 |
|---|---|---|
| `lib/emotion-recall.mjs` | 情绪驱动自主回忆 | 归记忆应用层，保留其主动回忆语义 |
| `lib/memory-retriever.mjs` | 候选检索、排序、选择和关联提议 | 跨层；分离检索原语与回忆/选择策略 |
| `lib/life-memory-gateway.mjs` | 情景记忆统一入口、细节、衰减、关联、证据 | 保留门面；按职责将实现委派给内核子模块 |
| `lib/long-term-memory.mjs` | 长期事实读写、校验、迁移 | 记忆内核 |
| `lib/episodic-authority.mjs`、`lib/episodic-snapshot.mjs` | 情景记忆权威数据与快照 | 记忆内核 |
| `lib/life-memory-details.mjs` | 记忆细节数据管理 | 记忆内核 |
| `lib/life-memory-associations.mjs` | 记忆关联 | 关联生成策略与关联持久化待拆分 |
| `lib/hybrid-memory-search.mjs`、`lib/embedding-memory-index.mjs` | 检索/向量索引 | 记忆内核基础能力 |
| `lib/conservative-memory-guard.mjs` | 记忆隐私守门 | 安全边界；必须保持不可绕过 |
| `lib/memory-consolidation.mjs` | 记忆整合 | 先判定策略与持久化职责，再归层 |

### 3.3 行为

| 文件 | 初步职责 | 处理 |
|---|---|---|
| `lib/autonomous-planner.mjs` | 自主候选生成、决策校验、规划脉冲与行动编排 | 行为应用层核心；按阶段拆分，不做机械切文件 |
| `lib/life-opportunities.mjs` | 行为机会识别 | 行为应用层 |
| `lib/life-continuation.mjs`、`lib/life-pace-policy.mjs` | 行为延续与节奏策略 | 行为应用层 |
| `lib/life-willingness.mjs`、`lib/life-willingness-scope.mjs` | 意愿/行动倾向 | 行为应用层 |
| `lib/life-agent-read-runtime.mjs` | 运行时读取能力 | 核查应用接口与执行运行时边界 |
| `lib/life-planner-atomic.mjs` | 规划原子状态/一致性 | 行为内核候选 |
| `lib/read-action-execution-gate.mjs` | 只读动作的账户作用域、并发/重复请求准入 | 行为内核的读取协调能力；不等同外部写入权限门禁 |
| QQ `lib/async-task-runner.js`、`lib/task-workspace.js` | 后台任务执行与工作区 | 行为内核候选；核对与 Life 任务状态的所有权 |

### 3.4 接入与界面

| 文件/区域 | 初步职责 | 处理 |
|---|---|---|
| Life `index.js` | 插件启动、依赖装配、配置、Life/QQ 接线及大量业务调用 | 当前最高优先级审查对象；逐步成为 composition root |
| QQ `lib/bridge.js` | QQ 消息桥接与事件协调 | 保留桥接入口，继续委派给已有子模块 |
| QQ `lib/inbound.js`、`lib/outbound.js` | 入站/出站管线 | 边界基本清晰，优先补测试而非重写 |
| `shared/qq-bridge-channel.mjs` | Life 与 QQ 之间的共享协议 | 保留为显式端口/契约；避免新增隐式全局耦合 |
| Life `lib/qq-owner-bridge.mjs` | Life 领域与 QQ 主人私聊适配 | 保留适配职责，避免把 QQ 传输细节泄漏到记忆内核 |
| Life `management-console.js` | 管理控制台 | 后续按页面/操作用例拆分，领域服务不应依赖 UI |
| QQ `lib/client.js` | 设置界面/配置交互 | 后续按设置区域拆分，配置校验留在领域/配置接口 |

## 4. 已发现的边界风险

1. **Life 入口过度集中**：`index.js` 约 13,823 行，导入大量领域模块、存储/备份/运行时模块、社交模块和 UI/管理能力。目标是把它收敛为装配入口，不是一次性重写。
2. **自主规划器职责密集**：`autonomous-planner.mjs` 约 3,818 行，导入记忆检索、待办、机会识别、视频证据、执行契约、原子状态、资源调度等模块。需要用调用图确定它是否混合候选生成、决策、执行和持久化。
3. **记忆网关过于宽泛**：`life-memory-gateway.mjs` 约 1,567 行，涵盖情景事件、召回、衰减归档、视觉细节、关联和证据路径。应保持稳定门面，逐步委派给更小的内核模块。
4. **检索与回忆策略混合**：`memory-retriever.mjs` 同时导入 embedding index、recall contract、账户边界、视觉关联与提议处理；需要区分“检索数据”与“选择/使用记忆”。
5. **人格状态分散**：情绪、人格演化、persona growth、QQ 语言风格分布在不同模块。需要统一领域接口，不能建立多份可独立漂移的状态副本。
6. **QQ 桥接入口仍较大**：`bridge.js` 约 2,240 行，但已有入站/出站、群聊、纠正取消、任务执行等子模块；应先审查剩余协调逻辑和边界，不应推翻已拆分的管线。
7. **管理界面与业务装配**：`management-console.js` 和 QQ `client.js` 后续可按界面职责拆分，但优先级低于记忆/行为边界和安全门禁。
8. **后台任务异步启动竞态（已修复）**：原 `/task` 执行链在异步工作区准备后未再次检查管理员权限/取消/停止状态，存在权限撤销或宿主停止后迟到启动的窗口。本 PR 已增加动态管理员名单读取、启动前二次复核和已释放 Agent 的启动保护，并补充回归测试。
9. **反思证据私密读取依赖调用方（已修复）**：`reflectionEvidence()` 原先允许调用方用 `visibility`/`subjectUid` 选择私密交流，但没有在内核调用 `canReadPrivate()`。当前调用点只请求 `public-event`，尚未发现实际越权读取；现已要求显式域/角色/行为者授权，并验证低敏感级别及当前账号。

## 5. 必须保持的安全与数据所有权

- 管理员权限仍以 `adminUsers` 为准：所有配置管理员均可使用授权的后台任务高权限电脑控制能力；普通 QQ 私聊用户和群成员不得获得该能力。
- 行为应用层只能提交行动意图；行为内核必须再次执行身份、权限、作用域和工具准入检查。
- 记忆应用层不得绕过隐私守门器直接写入持久化层；记忆内核要对读写边界实施强制检查。
- 群聊记录与主人私有记忆保持隔离；渠道输入不得凭借共享接口获得越权读取。
- 现有 QQ Symbol 通道是明确的跨插件契约，迁移时保持绑定、释放、主人身份和传输生命周期语义。
- 记忆格式、SQLite schema、文件布局、备份兼容性和迁移语义必须保持向后兼容。

## 6. 现有测试基线

项目已有统一离线门禁：`node scripts/check-all.mjs`，包含：

1. overlay、shared、scripts、test 的 Node 语法检查；
2. `scripts/verify-patch-coverage.mjs` 补丁覆盖检查；
3. `scripts/privacy-scan.mjs --list` 隐私扫描；
4. `test/**/*.test.mjs` 全量离线测试。

CI 使用 Windows runner 和 Node.js 24，执行上述门禁，再运行 `scripts/verify-patch-apply.mjs` 应用上游补丁并比较 overlay。

与本次架构边界直接相关的既有测试包括：

- `test/conservative-memory-guard.test.mjs`：记忆敏感数据过滤、旧记录召回过滤、协调器和网关守门。
- `test/memory-backup.test.mjs`、`test/plugin-memory-backup.test.mjs`：记忆备份和插件备份兼容。
- `test/qq-channel.test.mjs`、`test/qq-owner-bridge.test.mjs`：跨插件通道、主人绑定、私聊读写和主动分享。
- `test/qq-language-style-growth.test.mjs`：语言风格成长。
- `test/async-task-admin.test.mjs`、`test/task-receipt.test.mjs`：管理员后台任务及生命周期。
- `test/onebot-group-safety.test.mjs`：群聊安全边界。
- `test/wiring.test.mjs`：插件入口接线。
- `test/qq-arch-upgrade.test.mjs`：QQ 架构相关回归。

**本轮 Windows CI 实际结果（提交 `58389a1`，Node.js 24）**：语法检查 96/96 通过；`verify-patch-coverage` 仍因 `overlay/dsh-dafeiyu-life/lib/life-quota-policy.mjs` 未进入 `patches/dsh-dafeiyu-life.patch` 失败；隐私扫描通过；离线测试 106/107 通过。唯一失败的 `life-quota-limit.test.mjs` 因缺少 `overlay/dsh-dafeiyu-life/lib/life-pace-policy.mjs` 无法加载。两个问题均属于既有 Life 额度/上游补丁覆盖范围，本轮不改额度逻辑。为避免一个门禁失败掩盖其它结果，`check-all.mjs` 已改为汇总独立检查结果并继续运行；因此本轮的后台任务竞态、反思证据权限、人格成长和语言风格测试均已实际执行并通过。由于总门禁仍失败，CI 的上游补丁应用/最终 overlay 对比步骤仍未执行。

## 7. 迁移阶段建议

### 阶段 A：架构边界与测试基线（当前）

- 建立职责映射、数据所有权清单和依赖方向。
- 生成静态 import 依赖图，检查循环依赖和跨层反向依赖。
- 补充边界测试：记忆应用层不得直写存储；行为应用层不能绕过执行门禁；人格状态单一所有者；QQ/群聊隔离。
- 在 Windows CI 运行完整基线，记录通过/失败与已知失败，不把历史失败混作本次回归。

### 阶段 B：人格与状态领域接口

- 先明确 persona、emotion、relationship、language style 的唯一数据源和写入者。
- 把 QQ 语言风格从渠道专属实现收敛为共享人格能力，保留 QQ 表达适配。
- 不改变成长算法或已保存状态格式。

### 阶段 C：记忆应用层/内核层

- 已形成设计契约草案：[`docs/MEMORY_PORT_CONTRACT.md`](../contracts/MEMORY_PORT_CONTRACT_R3.md)，明确区分 IdentityMemoryRepository 与 EpisodeRepository，不合并两种持久化数据。
- 下一步先把主 Session 工具注册/参数解析从 `long-term-memory.mjs` 拆到适配层；私密读取仍走现有 owner-turn + willingness 授权，再向内核传递受验证的短时 capability。
- 将情绪驱动回忆、记忆选择、关联激活和使用策略留在应用层；内核只负责数据访问、账号/域/角色/行为者校验及证据投影。
- 以兼容门面渐进迁移，不直接更改旧数据格式、SQLite schema、衰减常数或配额。

### 阶段 D：行为应用层/内核层

- 行为契约草案见 [`docs/BEHAVIOR_KERNEL_CONTRACT.md`](../contracts/BEHAVIOR_KERNEL_CONTRACT_R3.md)：区分 public-read、private-read、external-write、admin-task 四类动作。
- 规划器只产生经验证的类型化行动意图，不直接决定执行权限；模型意图、Life willingness、读预约、一次性写证明和平台回执不能互相替代。
- 行为内核统一负责身份/账号/会话复核、能力签发、并发、取消、超时、执行器注册、回执与恢复；平台适配器仍负责 API 权限和实际送达核验。
- 管理员高权限任务是独立 action class，授权规则由内核强制执行；运行中撤权仍需专项验证。

### 阶段 E：接入层与入口收敛

- QQ、B站和主会话适配只负责协议转换、身份映射和数据传递。
- Life `index.js` 最终只负责装配、生命周期、依赖注入和注册。
- 管理控制台与设置 UI 后续拆分，UI 仅调用应用服务。

## 8. 本轮调用链审计结果与后续任务

### 8.1 记忆读取边界

已检查 `conservative-memory-guard.mjs`、`long-term-memory.mjs`、Life `index.js` 和相关测试：

- `guardLongTermMemory()` 通过对象展开保留底层接口，再包装 `activeMemories()`、`selfRecallMemories()`、`listForVisualization()` 等面向普通召回/展示的读取接口；普通召回会过滤历史敏感记录。
- 原始 `list()` 没有被过滤包装，因此它仍是可读取完整历史数据的底层接口。当前找到的两个业务调用点是管理中心的记忆视图和管理 API；二者走管理路由的宿主认证/管理身份检查。另有底层守门器内部调用，用于级联遗忘和写入溯源。
- 当前没有找到原始 `list()` 被直接拼入模型普通提示词/回忆上下文的证据。因此不能把它直接定性为模型记忆泄漏，也不应贸然用过滤版替换管理界面需要的历史检查能力。
- `reflectionEvidence()` 是另一个返回经历正文的接口。此前它允许通过 `visibility`/`subjectUid` 选择 `private-social`，但没有在内核验证 `canReadPrivate()`。调用点审计发现 `index.js` 只请求 `public-event`，而 `personality-evolution.mjs` 确实需要读取主人私密风格证据及好友私密成长证据；本 PR 已将这些调用分别绑定到 `main-session/owner` 与 `bili-dm/friend`，并要求非公开读取显式传入 `domain`、`role`、`actorUid` 后通过 `canReadPrivate()`，同时检查 `sensitivity==='low'`、`privateInsightSafe()` 和当前账号归属。守门器原有 `guardGateway` 继续对输出执行敏感内容过滤。
- 现有 `conservative-memory-guard.test.mjs` 覆盖了 `activeMemories()` 对旧敏感记录的过滤，但没有明确测试“完整历史检查只能从受保护的管理入口访问”。

后续应把完整历史检查能力明确命名为特权检查接口（例如 `inspectAll`），让普通记忆应用层只依赖受守门的 recall/read 端口，并补充管理路由认证与模型上下文隔离测试。端口草案见 [`docs/MEMORY_PORT_CONTRACT.md`](../contracts/MEMORY_PORT_CONTRACT_R3.md)。`reflectionEvidence()` 已完成内核授权收紧；源代码契约测试、人格成长私密作用域测试和 `qq-language-style-growth` 现有回归测试均已通过。

进一步确认的私密读取路径：`accessible()`、`privateInsights()` 和 `privateInsightCandidates()` 在网关内部执行 `canReadPrivate()`，按域、角色、行为者和当前账号过滤。主 Session 的 `dafeiyu_life_recall` 被 `isPrivateSessionRead()` 登记为私密读取工具；`long-term-memory.mjs` 的工具挂载层会调用 `authorizePrivateRead`，再由 `executeMainSessionPrivateRead()` 校验当前主人轮次、读取声明和 `lifeWillingness` 决策。私密视觉回忆与深层视频读取回调位于这条工具链内。`inspectVideoDetails()`、`neuralEvidenceSnapshot()` 等管理读取由本地管理 API 调用，并受宿主管理认证及本机/同源访问限制。

### 8.2 行为应用层与执行内核

已追踪到的链路表明，当前系统并非只有一个通用“执行门”：

- `autonomous-planner.mjs` 负责情境规划、行动候选和编排，属于行为应用层；其规模和职责仍需继续拆分。
- `read-action-execution-gate.mjs` 配合 `readToolAction()` 处理只读动作的账户作用域、并发/重复请求准入及执行回执。它不是外部写入授权器，也不能替代底层平台权限。
- 只读工具仍需经过 Life `index.js` 的账户绑定、当前执行上下文和平台适配器检查。
- 外部写入路径由 `life-continuation-write.mjs` 校验当前会话/账户代次、意图、已选目标、视觉证据和具体候选动作；随后由 `life-willingness.mjs` 形成短时证明，再由 `life-video-action-bridge.mjs` 注册可信意图票据。实际发送仍由注册写入执行器和平台工具完成，并要求当前作用域与可核验回执。
- `owner-todos.mjs` 保存任务尝试状态；Life `executeOwnerTodo` 对写入待办再次检查 `ownerAuthorized`、当前任务尝试、账户和配置开关，并对不同写入类型执行专属条件。

结论：应用决策与底层执行授权已经有若干真实边界，但分散在 Planner、Life 装配入口、Willingness、Action Bridge、待办引擎和平台适配器中。后续应抽出统一的执行内核端口，而不是把现有多个 gate 简单合并成一个布尔开关。 `autonomous-planner.mjs` 仍同时承担机会/候选生成、决策验证、待办编排和部分执行协调；Life `index.js` 的 `executeOwnerTodo` 又承接账户/配置/任务尝试校验与实际工具派发。行为应用层最终应只输出类型化行动意图，由行为内核统一复核权限与作用域、调度执行器并保存回执。

### 8.3 QQ 高权限后台任务

已确认：

- `AsyncTaskRunner` 的命令入口要求 `chatId` 与 `userId` 一致，且该用户存在于 `adminUsers`；群聊一律拒绝。配置列表中的每位管理员均可使用，不限定唯一主人。
- 任务排队、启动前和 Agent 创建后均有权限复核。
- `launchTaskAgent()` 使用配置的后台任务预设，建立独立 Session，不安装 QQ 频道工具；工作区挂载要求宿主 `WorkspaceRegistry` 可用，并校验 Session 的实际 `cwd` 与请求会话工作区完全一致，结束时解绑。
- 本轮修复了工作区异步准备后缺少复核的问题：管理员名单改为动态读取；准备和 Token 检查完成后、调用 `start()` 前再次检查权限、取消和停止状态；已释放的 Agent 也拒绝启动。
- 新增两项测试覆盖管理员名单在准备期间被替换，以及宿主在准备期间停止的竞态。

仍需验证：管理员权限在任务已经开始运行后被撤销时，配置热更新/插件停止能否可靠终止在途 Agent；当前 Runner 的显式权限复核集中在启动阶段，尚未证明每次高权限工具调用都会重新读取管理员名单。

### 8.4 人格与状态的真实所有权

当前看到的是多个语义不同的状态源，不应合并成一个可独立漂移的“大人格文件”：

- `persona-growth/v1.json`：主人审核/批准的成长建议。`buildGrowthContext()` 目前只把已批准的 `style` 规则注入 duty/comment；兴趣、经历和关系类旧记录通过 `listLegacyLifeFacts()` 进入统一记忆检索。
- `personality-evolution/v1.json`：基于真实证据形成的性格倾向和语言风格。它通过 `reflectionEvidence()` 重新验证证据，不保存私密原句；QQ 与 B站共用同一份成长人格。`noteContextUsed()` 记录的是提示词注入，不代表行为成功。
- `emotional-state`：连续情绪状态的唯一来源，提供 `ownerContext()`/`styleHint()`；`dual-context-agency` 只读取情绪，不另存或改写情绪值。
- `dual-context-agency`：保存决策元数据、尝试次数和 AI 意愿记录，不是权限源。旧公式化 `decide()` 明确保留为兼容 API，生产链路不再调用；`assessReadExecution()` 也不会在模型已决定执行后再用本地分数二次否决。
- `lifeVoiceContext` 是 `index.js` 中的只读上下文装配器，组合基础人设/世界观、主人批准的成长规则、证据派生人格、当前情绪、关系、当前账号身份和主人日志；`composeLifeVoiceContext()` 本身是纯文本预算/组合函数，不拥有这些状态。

结论：这些数据源职责不同，应该由统一的 Persona Context 应用服务读取和组合，但保留各自唯一写入者与文件格式；不能把主人批准规则、证据派生人格、瞬时情绪和行为决策历史混成同一份记忆。

### 8.5 依赖图生成注意事项

仓库的 `overlay` 只保存本地覆盖文件，不包含全部运行时代码。已新增 [`docs/DEPENDENCY_GRAPH.md`](./DEPENDENCY_GRAPH.md)，基于当前 PR 分支枚举的 64 个 overlay JS/ESM 文件，检查了核心 Life 模块、其关键上游 Life 依赖，以及 QQ bridge/task 相关模块的静态导入。图中明确区分 overlay、固定上游、patch、单独安装的 `shared/qq-bridge-channel.mjs` 和运行时注入关系。当前已形成记忆/行为/人格/QQ 的第一版边界图，但还没有物化全部未覆盖上游文件的传递闭包，也没有做全仓库零循环证明。Life 上游 `v2.8.7` 源码可按固定 tag 检查；QQ 上游精确 npm `0.12.1` 的 GitHub ref 本轮无法解析，因此其未覆盖传递依赖仍需从对应 npm tarball 提取后复核。

### 8.6 下一步审计顺序

在任何业务文件移动前，继续完成：

1. 从实际安装用的 `dsh-onebot-qq@0.12.1` npm tarball 提取未覆盖上游源码，与 patch/overlay 合并，补全 QQ 及跨包静态导入传递闭包并做循环依赖检测。
2. 为 `long-term-memory.mjs` 与 `life-memory-gateway.mjs` 定义 `MemoryRecallPort`、`PrivateReadUseCase` 和 `MemoryKernel` 契约，保持现有数据格式与隐私策略。
3. 为 Planner → typed intent → behavior kernel → executor → receipt 定义统一契约，明确只读协调、私密读取和外部写入是不同能力。
4. 验证后台任务运行中的管理员撤权、配置热更新和宿主停止行为；启动前竞态已修复，运行中撤权仍待验证。
5. 基于本节状态所有权清单，确认人格/情绪/关系/语言风格的全部写入者及跨渠道上下文投影。
6. 完成边界测试后，再选最小迁移切片；本轮不提前移动业务文件。

