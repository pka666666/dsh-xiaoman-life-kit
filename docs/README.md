# 小满 · 文档导航

**初次开发**　先读[项目 README](../README.md) 中的项目目标与开发规范，再通读四册设计文档。  
**继续任务**　先看[动态项目进度](PROJECT_PROGRESS.md)，再读 [R3 统一交接](HANDOFF-UNIFIED-20261229.md) 和 [Windows 分项证据](R3_WINDOWS_STAGING_ACCEPTANCE.md)。  
**准备验收**　按第 02 册确定范围，到下方查环境、计划与实测报告。历史结果只适用于记录中的版本和环境。

## 开工与项目基线

| 文档 | 什么时候查 |
|---|---|
| [项目工作约定](PROJECT_WORK_RULES.md) | 开工检查、验证与交付要求 |
| [01　总体架构设计](xiaoman/小满-01-总体架构设计.md) | 已锁定。产品目标与架构边界 |
| [02　整体任务与验收](xiaoman/小满-02-整体任务与验收.md) | 已锁定。T01–T16 依赖、S01–S16 场景与放行条件 |
| [设计基线锁定记录](xiaoman/设计基线锁定记录.md) | 第 01、02 册的锁定指纹与变更规则 |
| [动态项目进度](PROJECT_PROGRESS.md) | T01–T16 实际进度、证据、阻塞和下一步；可随开发更新 |
| [03　项目进度与执行交接](xiaoman/小满-03-项目进度与执行交接.md) | 批准摘要、历史进度与遗留风险 |
| [04　分层架构与模块化改造实施规范](xiaoman/小满-04-分层架构与模块化改造实施规范.md) | 渐进迁移、接口与结构验收 |

## R3 进度与历史交接

| 文档 | 什么时候查 |
|---|---|
| [R3 统一交接](HANDOFF-UNIFIED-20261229.md) | 本分支接手入口。结合最新提交核实状态 |
| [Windows 隔离验收报告](R3_WINDOWS_STAGING_ACCEPTANCE.md) | 核查 D04、D07 部分写入及 E01–E08 桌面阻塞等分项证据 |
| [12 月 29 日交接总览](FINAL_HANDOFF_20261229.md) | 追溯当时的工程状态和任务安排 |
| [R3 本地交付检查](R3_DELIVERY_SUMMARY_LOCAL.md) | 核对本地修复及提交范围 |
| [架构审计分支进度](HANDOFF_PROGRESS.md) | 旧分支的开发和跨模型交接历史 |

## 架构与模块契约

| 文档 | 什么时候查 |
|---|---|
| [架构路线](ARCHITECTURE_ROADMAP.md) | 追溯阶段划分与工程方案，当前任务顺序以第 02 册为准 |
| [架构边界审计](ARCHITECTURE_BOUNDARIES.md) | 职责、数据归属与迁移基线 |
| [运行时依赖图](DEPENDENCY_GRAPH.md) | 定制层与上游依赖关系 |
| [记忆接口契约](MEMORY_PORT_CONTRACT.md) | 身份、经历与记忆读写 |
| [行为内核契约](BEHAVIOR_KERNEL_CONTRACT.md) | 行为决策与执行边界 |
| [运行时上下文契约](RUNTIME_CONTEXT_CONTRACT.md) | 账号、会话、轮次与异步任务归属 |

## 测试与专项审计

| 文档 | 什么时候查 |
|---|---|
| [隔离验收环境](../scripts/staging/README.md) | Windows 环境准备与运行方法 |
| [QQ 后台任务验收](TASK_AGENT_HOST.md) | 在 DSH Agent 中验证任务隔离 |
| [P0 宿主验收清单](P0_HOST_RUNTIME_ACCEPTANCE.md) | 要检查的场景 |
| [P0 第三轮计划](P0_R3_REAL_HOST_ACCEPTANCE_PLAN.md) | 执行方法和前置条件 |
| [P0 第三轮报告](P0_HOST_RUNTIME_ACCEPTANCE_REPORT_R3_20261229.md) | 该轮实测结果与适用范围 |
| [P1 会话审计](P1_SESSION_RUNTIME_CONTEXT_AUDIT.md) | 会话与运行时上下文检查 |
| [P1 工具取消审计](P1_TOOL_CANCELLATION_AUDIT_20261229.md) | 取消时已经产生的实际影响 |
| [P1 连接隔离审计](P1_TRANSPORT_GENERATION_GUARD_20261229.md) | 断线重连后旧连接的处理 |

## 安全、维护与成本

| 文档 | 什么时候查 |
|---|---|
| [安全基线](SECURITY.md) | 隐私、权限与残余风险 |
| [记忆备份](MEMORY_BACKUP.md) | 每日备份范围和配置 |
| [Token 成本观测计划](TOKEN_COST_OBSERVABILITY_PLAN.md) | 用量采集与评估方法，实际费用另查测量记录 |
| [升级审查记录](UPGRADE_AUDIT.md) | 历史版本的兼容性审查 |
| [变更日志](../CHANGELOG.md) | 按版本查找改动和验证范围 |

## 使用说明、示例与上游记录

| 文档 | 什么时候查 |
|---|---|
| [项目首页](../README.md) | 安装、测试与使用说明 |
| [第三方出处](../NOTICE.md) | 项目来源与署名 |
| [角色示例](../examples/personas/xiaoman-full.md) | 小满的人设样例 |
| [QQ 群聊示例](../examples/prompts/xiaoman-qq-group-prompt.md) | 群聊提示词样例 |
| [Life dev.53](../overlay/dsh-dafeiyu-life/docs/architecture/2.7.1-dev53-semantic-recall-comment-health.md) | 语义回忆、评论审批与可观测性 |
| [Life dev.70](../overlay/dsh-dafeiyu-life/docs/architecture/2.7.1-dev70-dynamic-verification-and-visible-life-quotas.md) | 动态评论核验和额度边界 |
| [Life dev.73](../overlay/dsh-dafeiyu-life/docs/architecture/2.7.1-dev73-life-pace-and-decision-clarity.md) | 生活来源、考虑节奏与意愿回执 |

## 动态架构治理

- [架构迁移台账](ARCHITECTURE_MIGRATION_LEDGER.md)：职责迁移、旧路径退出、结构证据与待核查项。
- [项目工作约定 §8](PROJECT_WORK_RULES.md#8-架构治理与独立验收所有者批准2026-12-29)：独立审查、双重验收与门禁要求。

- [T04/T05/T06 R3 缺陷修复记录](T04_T05_T06_R3_REPAIR_LOG_20261229.md)：本轮修复范围、CI 证据和未关闭缺口。
