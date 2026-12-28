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
| `lib/read-action-execution-gate.mjs` | 行动执行准入 | 行为内核安全边界 |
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

**本次仅检查了测试文件和门禁脚本，没有在此步骤声称全量测试已运行或通过。** 迁移开始前应在 Windows CI 取得基线结果；后续每阶段对照相同门禁。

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

- 先定义内核端口：`read`、`recallCandidates`、`write`、`update`、`forget`、`inspect`，以及访问范围/来源契约。
- 将情绪驱动回忆、记忆选择、关联激活和使用策略留在应用层。
- 将持久化、索引、衰减、归档、去重、隐私与完整性留在内核层。
- 以兼容门面渐进迁移，不直接更改旧数据格式。

### 阶段 D：行为应用层/内核层

- 规划器只产生经验证的行动意图，不直接调用具体宿主执行器。
- 行为内核统一负责权限、作用域、并发、取消、超时、执行回执和恢复。
- 管理员高权限任务的授权规则必须由内核强制执行。

### 阶段 E：接入层与入口收敛

- QQ、B站和主会话适配只负责协议转换、身份映射和数据传递。
- Life `index.js` 最终只负责装配、生命周期、依赖注入和注册。
- 管理控制台与设置 UI 后续拆分，UI 仅调用应用服务。

## 8. 下一步审计任务

在任何业务文件移动前，继续完成：

1. 对 overlay 全部本地模块生成静态 import 图，识别循环依赖、跨插件相互依赖和从内核反向依赖入口的问题。
2. 跟踪记忆数据的实际读写入口，明确每类数据的唯一 owner、守门器位置及所有调用方。
3. 跟踪行动从 planner 到 gate、executor、task store 的完整调用链，验证权限门禁是否不可绕过。
4. 跟踪人格/情绪/关系/语言风格的读写者，识别重复状态源。
5. 对以上链路建立边界测试后，再选择最小迁移切片。

