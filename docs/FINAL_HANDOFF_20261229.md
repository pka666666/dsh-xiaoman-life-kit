# 小满项目 — 2026-12-29 交接总文档

> 交接目标：把当前可验证的工程状态、实际改动、测试证据和下一步任务交给后续 GPT-6.3 接手。
> 本文只记录已发生的工作；规划中的内容明确标为未实现/待验收。

## 1. 当前仓库状态

- Repository: pka666666/dsh-xiaoman-life-kit
- Working branch: codex/architecture-boundaries-audit
- PR: #13, Draft
- PR base: codex/whole-project-consistency-upgrade
- main 未修改、未合并、未部署生产。
- 生产 profile、配置、记忆未写入；没有绑定真实 QQ/Bilibili 账号，也没有执行真实平台发信或电脑控制。
- 当前工作重点：P0 R3 修复移植与 P1 /task Agent 工具授权边界；不是一次全量架构迁移。

## 2. 本轮已完成

### P0 — R3 本地私密记忆与配置安全修复

R3 修复包括：
1. 本地私密记忆 willingness 使用正确的 local Session scope，不再被 owner-contact/memory-foundation 门错误阻断。
2. 本地私密读取不再取得或残留外部 admission。
3. proof.verify 检查 expiresAt 与已签发记录完全一致，拒绝 expiry 篡改。
4. clampPatch 尊重宿主显式 false，不再强制把安全开关写回 true。

本地真实宿主验收：
- DSH @deepseek-ai/dsh@0.3.0-rc.5，Windows，Node v24.22.3。
- A1–A4 本地私密记忆授权/作用域/Proof/Receipt/非主人边界 PASS。
- B1–B4 首次启动/重启/配置优先级/安全 false 保留 PASS。
- 修复后本地 check-all 143/143 测试通过，patch apply 通过。
- staging 清理后进程数为 0；生产只读 marker scan 0 命中；未修改生产配置或记忆。
- 详细证据：P0_HOST_RUNTIME_ACCEPTANCE_REPORT_R3_20261229.md。

R3 已移植到 PR #13：
- 代码/测试移植最终提交：420f49bd063ea3c6c19bb9dbb6330b479c2c0e1c。
- Life 主 patch 按 dsh-dafeiyu-life 2.8.7 上游文件重新生成 index.js 与 life-willingness.mjs 的完整差异；不是在 patch 中追加重复路径。
- Windows Node 24 CI：143/143 离线测试；Life 45 文件 patch/overlay LF 归一逐字节一致；QQ 28 文件一致；native ESM memory runtime integration passed。
- 详细状态：R3_DELIVERY_SUMMARY_LOCAL.md。

### P1 — QQ /task Agent 每次工具调用授权

已实现第一版 per-Agent guard：
- 新增 createTaskRuntimeGuard()，位于 overlay/dsh-onebot-qq/lib/task-profile.js。
- ChatBridge.launchTaskAgent() 在 DSH setup(agentCtx, agent) 中注册 agentCtx.tools.guard()。
- Guard 每次工具 dispatch 前检查 exact Agent Session、task running/cancelled state、private chat 与 owner 匹配、当前 adminUsers、当前 QQ bot selfId、deadline 和 execution.signal。
- 若 DSH scoped guard 不存在或 Agent Session 不匹配，Agent setup fail-closed。
- task Agent 不注册 QQ 插件 qq_* tools；guard 约束其 DSH preset 工具，不扩大工具面。

测试：
- 新增 7 项 task runtime guard 测试，覆盖正常管理员、运行中撤权、非私聊/群聊/owner mismatch、错误 Session、AbortSignal、终态/取消/停止/超时、QQ bot identity 变化和 policy 不可用。
- Windows Node 24 CI 对提交 15f13b0e：150/150 测试通过，22 个测试文件；patch coverage/privacy scan 通过；Life 45 文件、QQ 28 文件 patch/overlay 一致；native ESM memory runtime integration passed。

P1 尚未完成：
- 尚未在隔离真实 DSH staging 中验证管理员在两次工具调用之间被撤权后的真实工具拒绝路径。
- Guard 阻止后续工具 dispatch，不会自动中断已经开始的工具调用；在途动作需要 Agent cancel/AbortSignal 的合作取消或可靠 policy-change hook。
- 这只是第一版 enforcement adapter，不等于完整 RuntimeContext 已落地。

## 3. 已新增/更新的架构交付文档

| 文档 | 内容 |
|---|---|
| ARCHITECTURE_BOUNDARIES.md | 当前边界、风险与代码映射 |
| ARCHITECTURE_ROADMAP.md | 全系统阶段路线、依赖顺序和退出条件 |
| BEHAVIOR_KERNEL_CONTRACT.md | 行为意图、权限类别、执行与回执契约 |
| DEPENDENCY_GRAPH.md | 静态依赖关系，含 task guard 和 token usage 补充 |
| MEMORY_PORT_CONTRACT.md | 记忆端口和身份/经历边界 |
| P0_HOST_RUNTIME_ACCEPTANCE_REPORT_R3_20261229.md | R3 真实 DSH 宿主验收证据 |
| R3_DELIVERY_SUMMARY_LOCAL.md | R3 本地提交与远端移植状态 |
| P1_SESSION_RUNTIME_CONTEXT_AUDIT.md | QQ task / Session 源码审查、guard 实现和待验收项 |
| RUNTIME_CONTEXT_CONTRACT.md | 完整 RuntimeContext 设计草案，尚未全量实现 |
| TOKEN_COST_OBSERVABILITY_PLAN.md | Provider usage 实际计量方案，不改调度 |
| HANDOFF_PROGRESS.md | 连续工作进度与详细交接 |

## 4. 关键遗留风险与下一步

### P0/P1 立即事项

1. 在 Windows staging profile 安装当前 PR 分支 overlay，使用 DSH 0.3.0-rc.5 真实 Agent 创建路径验证 agentCtx.tools.guard 生效。
2. 真实测试：管理员 A 发起 /task；第一项工具调用允许；在任务运行中从 adminUsers 移除 A；第二项工具调用必须被拒绝。
3. 同时测试管理员 B 不受 A 的 task context 影响；普通用户、群聊、owner/chat mismatch、Session mismatch 和 bot identity change 全部拒绝。
4. 验证在途长工具收到 Agent cancel/AbortSignal 后是否停止；如果 policy 更新没有可靠事件，评估受控的 policy-change cancellation 机制。
5. 验证 staging 清理：无孤儿 Agent、workspace attachment、计时器或遗留进程；生产 profile 保持只读。
6. 通过后再推进 RuntimeContext 的其余字段与边界，不能把第一版 guard 说成完整 P1。

### P1 后续治理

- 统一 actor/channel/conversation/account generation/session/turn/task/execution/trace。
- 统一任务通知状态，区分 definite rejection、outcome unknown、sent-confirmed；避免通知丢失或盲目重复。
- 修复 stale Life scope 的诊断 trace 无法结束的问题：授权仍 fail-closed，但旧 trace 应能关闭为 blocked。
- 修正 local memory read trace 的 delivery 标签，避免把本地读取标成 platform-confirmed。

### Token 成本测量（行为不变）

- 现有 Life model-invocation-journal 有 scene/trigger/provider/model/duration/result，但 tokenUsage 明确为 not-reported。
- model-usage 统计的是 task-launch 次数，不是 Provider API 请求数或 Token。
- DSH LLM StreamChunk 有 provider usage chunk；优先把已有 usage metadata 写入 journal，按每次 provider attempt 记录。
- 先采集至少 24–48 小时真实 usage 与可核实价格，再评估成本和体验价值。
- 不把周期性自主思考改成事件驱动，不减少情绪/兴趣/主动回忆，不降低模型或强制压缩必要推理。

## 5. 安全与发布边界

- Windows 是唯一目标平台。
- adminUsers 中所有管理员可用授权能力；非管理员和群成员不能获得高权限。
- 所有权限必须在工具/外部副作用执行边界校验，不能只依赖 prompt。
- 未知/过期/跨账号 Session fail-closed。
- 不直接修改 main，不自动部署生产。
- PR #13 保持 Draft，等待 P1 真实宿主验收和整体审查。

## 6. 后续接手者的第一步

先读取本文件，再读取 P1_SESSION_RUNTIME_CONTEXT_AUDIT.md、RUNTIME_CONTEXT_CONTRACT.md 和 TOKEN_COST_OBSERVABILITY_PLAN.md。先完成隔离真实 DSH staging 对 task guard 的验收；不要立即启动大规模重构，也不要改变 Life 自主行为频率。所有代码变更必须同步更新对应上游 patch、回归测试和交付文档。
