# QQ 后台任务在 DSH Agent 中的隔离验收

在 Windows Node 24 下执行。第一个参数指向已应用发布补丁的 dsh-onebot-qq 0.12.1 临时包根目录，第二个参数指向 DSH 0.3.0-rc.5 的 node_modules。请勿以生产 profile 作为测试目录。

```powershell
node scripts/verify-task-agent-host.mjs $temporaryOneBotPackage $dshNodeModules
```

脚本在独立 Cordis 上下文中加载真实 SessionStore、内存模式的 PersistedSessionDataService、AgentRegistry、AgentLoop、ToolsService 和原生工具注册实现。通过真实 ChatBridge.launchTaskAgent 创建并挂载任务，跳过 QQ 连接、模型请求和真实工作区写入。仅在导入期间为未用到的画布及 WebSocket 接口提供拒绝访问的替身。工具为内存探针，账号、工作区归属和模型服务均为测试数据或最小接口。使用真实 SystemPrompt 和 AgentLoop。模型替身只发出一次固定的 probe_wait 工具请求，不注册外部模型适配器。

预期结果为 3 个 Agent、8 次工具调用：7 次 `probe_noop` 经 `ctx.tools.execute` 分发（A 成功一次、B 成功一次，其余 5 次被拒绝），另有 1 次真实 AgentLoop 按模型替身请求发出的 `probe_wait` 获准执行。A 被撤权后再次分发、非管理员、账号 generation 变化、同账号 socket 替换、bot self_id 变化共 5 次 `probe_noop` 分发被拒绝，未进入工具实现；群聊和 owner/chat 不一致的来源在 Agent 创建前直接拒绝。A 通过 handle.start() 开始真实模型回合，在 probe_wait 进入等待时将 A 从管理员列表中移除。由桥接层每 500 毫秒执行的权限检查触发 Agent.cancel，测试代码不直接调用取消或 AbortController。工具观察到 AbortSignal 后不执行模拟提交。若 2500 毫秒内信号未到，探针会增加内存计数并使验收失败。最后检查所有临时 Agent、Session 和工作区挂载均被释放。探针打印的计数由实际运行结果推导并附带 `serial=7 / executed=2 / handles=3` 自检，不再手写固定摘要。

本测试覆盖实际创建、RuntimeContextV1 构造、OneBot 账号代际绑定、作用域授权与工具分发。本次在合成策略源和本地模型替身下验证，未连接真实账号或外部服务，不能推断外部工具也支持取消。轮询检查有延迟，不能撤销已经发生的动作。


较低层的 DSH 原生 ToolsService 探针另见 `scripts/verify-task-guard-host.mjs`，它通过共享 RuntimeContextV1 工厂创建最小上下文并验证 guard 在原生分发边界拒绝越权调用。高层探针还会加载 DSH 0.3.0-rc.5 的 `dsh-jobs-local` 与 `dsh-tool-jobs`，创建一个归属 B Agent 的后台 Job，在任务取消时验证只杀掉该 Agent 自己的 running Job，并等待其 producer settle。该测试对应 DSH Bash `run_in_background` 的 JobRegistry 所有权清理路径；它不启动真实 shell 命令。两份脚本均需可信的 DSH 0.3.0-rc.5 安装依赖；不要把合成宿主探针当成真实账号验收。

注意 `bridge.launchTaskAgent()` 返回的是桥接 handle（`{ sessionId, agent, prepare, start, cancel, whenIdle, readPromptTokens, readTokenUsage, dispose }`），其中 `agent` 才是真实 `ReactLoopAgent`。Agent 没有 `.agent` 属性，`ReactLoopAgent.id` 等于其 session id；`jobs.start({ owner })`、`jobs.get/wait/list` 的 owner/caller 都使用这个 `agent.id`。用户/任务取消必须调用 `handle.cancel(cause)`：桥接层的 cancel 包装器负责把 RuntimeContext 迁移到 `cancelling` 并先执行 `cancelOwnedJobs(agent, 'task cancellation')`，然后才委派给 `agent.cancel(cause)`；直接调用 `agent.cancel()` 会绕过 owned-job 清理。探针断言被杀的 Job `detail` 带有桥接层传入的 `task cancellation` 原因。释放也必须走 `handle.dispose()`（`AgentRegistry.create()` 返回的 `{ agent, dispose }` 由 handle 持有并幂等），`ReactLoopAgent` 本身没有 `dispose()`；释放后由 DSH owner cleanup 移除该 Agent 的 Job 记录。
