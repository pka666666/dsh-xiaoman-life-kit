# T04 真实 DSH 宿主验收记录（2026-12-30）

- 分支：`codex/t04-qq-agreement-life-reload-20261229`（基线 `67b6864`）
- 宿主：本机已安装的 DSH Desktop `0.3.0-rc.5` 运行时（`@deepseek-ai/dsh-tools`、`dsh-tool-registry-native`、`dsh-scope`、`dsh-system-prompt`、`cordis`），DSH 自带 Node `v24.22.3`，Windows。
- 被测包：由 pinned npm 归档 `dsh-onebot-qq@0.12.1` 依次应用 `patches/dsh-onebot-qq.patch` → `-overlay-sync.patch` → `-final-sync.patch` 生成的临时安装树，附仓库 `shared/`；不直接使用生产 profile 内已安装插件。
- 边界：未改生产 profile、未改生产插件目录、未发真实 QQ 消息、未调真实模型；验证进程内网络 stub 为拒绝。生产桌面实例保持运行且未重启。

## 1. 方法

`scripts/verify-t04-owner-agreement-host.mjs` 在独立 Node 进程内启动真实 Cordis `Context`，加载真实 `SystemPrompt`、`ToolsService`、原生工具注册表与会话依赖；用 `createScope(ctx, agent)` 为每个合成 QQ Agent 建立真实作用域，调用发布包的 `ChatBridge.installChannelScope`，使 `dafeiyu_owner_agreement` 的注册/卸载直接落在真实 DSH scope 与工具管线中：

- 工具存在性与 schema：`ctx.tools.get(name, agent)` / `ctx.tools.getAll(agent)`（模型步读取的同一注册表投影）。
- 工具调用：`ctx.tools.execute({ agent, calls, signal })` 走真实参数校验、`tools/guard`、原生 registry 与 `exec.agent`/`exec.signal`。
- Life 侧：真实冻结的 `shared/qq-bridge-channel.mjs`（`createQQChannel`/`installQQChannel`/`readQQChannel`）+ 真实 `createQQOwnerAgreementGate` + 真实 `ownerAgreementTool` schema 对象作为唯一 schema 来源；仅 agreement 应用结果用带 tag 的桩返回，便于断言命中了哪个 Life 实例。
- 消息与轮次：`dispatchFollowup` 使用真实 `@deepseek-ai/dsh-llm` 的 `createUserMessage` 产物，作用域事件用真实 `scope.ctx.emit('agent/inbox/inserted'|'agent/inbox/claimed')` 驱动；owner 工具调用只通过真实 `ctx.tools.execute`。

## 2. T04 真实宿主用例（6/6 通过）

| 用例 | 场景 | 关键实测 |
|---|---|---|
| `agent-before-life` | QQ Agent 先创建，Life 后启动 | 无 Life 时真实工具表无 `dafeiyu_owner_agreement`；`qq_task_followup` 存在且经真实管道执行成功（不依赖 Life）。Life A 安装后空闲表仍不变化；下一次主人 dispatch 后真实注册表出现工具，description/参数名与 Life 单源 schema 一致；`ctx.tools.execute` 返回 Life A 结果且 `captureAgreementOwnerTurn` 证明有效。其他管理员与群作用域无该工具，调用经真实管道返回 `UNKNOWN_TOOL`，Life 调用计数不增。 |
| `life-reload-schema-change` | 运行中 Life 重载且 schema 改版 | 旧轮次证明立即变 `false`，`captureAgreementOwnerTurn` 返回空；刷新前旧工具经真实 `ctx.tools.execute` 仍命中旧定义，但 `invokeOwnerAgreement` 以旧 channel/spec 不匹配拒绝（`owner-agreement-context-unavailable`），新 Life 调用计数为 0。下一次 dispatch 先卸旧注册再注册新 schema（同 scope 重名未抛错），真实表恰好一个该工具，`description`/参数表为 B 版并含新增字段，`tools/change` 增加，调用命中 Life B；旧工具定义直接调用仍 fail-closed。 |
| `mid-turn-reload` | 同轮运行中重载，schema 相同但 channel 实例更换 | 活跃轮次证明立即失效；旧工具调用 0 次到达新 Life；下一轮因 channel 身份变化仍重新注册并命中 Life C。 |
| `revocation-foreign-missing-schema` | 管理员撤权、他人 owner 通道、Life 无 schema | 从 `adminUsers` 移除 owner 后旧证明立即失效、真实管道调用被拒且 0 次到达 Life；对账后工具从真实表卸载。通道 ownerId 不等于配置 owner、或 `getOwnerAgreementTool()` 为空时均不注册、不产生证明、调用 `UNKNOWN_TOOL`。 |
| `scope-dispose-release` | 真实 Agent scope dispose | `scope.dispose()` 后真实表查询为空、`getAll` 不含该工具、`ctx.tools.execute` 返回 `UNKNOWN_TOOL`；作用域释放同时清空轮次证明；`bridge.stop()` 在其后幂等且不触达 Life。 |
| `stop-release` | 作用域仍存活时 `bridge.stop()` | 精确 disposer 从真实表移除工具并触发 `tools/change`；调用 `UNKNOWN_TOOL`；停止后再次对账不会重新注册；Life 调用计数为 0。 |

## 3. 同期真实宿主回归（DSH 自带 Node 24）

- `verify-qq-tool-guard-host.mjs`：`PASS` —— 原生管线拒绝成员 read/write/edit/patch/shell/job/PTC，保留成员安全 QQ 工具；管理员 read 允许后撤权即时拒绝。
- `verify-task-guard-host.mjs`：`DSH native pipeline verified 7 calls, 4 executions, 3 denied`。
- `verify-task-agent-host.mjs`：`3 agents, 8 calls, 3 allowed tool executions, 5 tool dispatches denied, 2 invalid origins rejected before Agent creation, 1 in-flight policy cancellation with zero commits, 1 Agent-owned background job killed and awaited, cleanup passed`。
- `verify-t04-owner-agreement-host.mjs`：6 个用例全部 PASS（见上）。

## 4. 离线与发行门禁

- `node scripts/check-all.mjs`：通过；语法、补丁覆盖、隐私扫描、设计锁定均通过；离线测试 361/361（57 个测试文件）。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned-tgz-dir>`：通过；`dsh-dafeiyu-life@2.8.7` 54 文件、`dsh-onebot-qq@0.12.1` 34 文件与 overlay 逐字节一致；agreement runtime、memory runtime、session rebind 探针通过；AST `nodes=439, edges=1106, external=666, unresolved=0, dynamic=4, cycles=3`，分类 `23/416`，与基线 `67b6864` 一致。

## 5. 本轮补充加固（相对首个提交 715cf5a）

- `_ownerAgreementBinding` 增加“配置 owner 当前仍在 `adminUsers`”与“通道 ownerId 等于配置 owner”校验：撤权或他人 owner 通道时下一个对账点卸载工具，也不会生成 dispatch 快照。
- `installChannelScope` 在真实 Cordis 作用域上注册清理 effect：scope 释放时清空 turn tracker 并释放该 scope 的约定工具注册；离线伪 ctx 无 `effect` 时自动跳过。
- 重新生成 `patches/dsh-onebot-qq-final-sync.patch`，以上改动已在补丁重放与真实宿主探针中验证。

## 6. 未完成与剩余风险

- **真实 QQ 端到端未执行**：生产 profile 目前仍运行 2026-12-28 的部署（不含 T04 分支），本轮未切换生产；QQ 账号真实消息→真实模型→工具→Life 约定落账链路需在部署本分支后另做验收。
- **真实模型未调用**：探针不经过模型规划，只验证宿主工具注册/校验/执行与 Life 委托边界。
- **工具表刷新时机**：Life 通道安装/重载不会同步通知 OneBot；空闲 Agent 的工具表在下一轮/入站边界更新，刷新前旧工具仍可能被模型看到但调用一律 fail-closed，不执行旧描述。
- **官方 staging 工具观察（未修改）**：`scripts/staging/prepare_stage.py` 目前只应用 `.patch` 与 `-overlay-sync.patch`，未应用本分支使用的 `-final-sync.patch`，因此 `scripts/staging/stage_cli.py` 会在 overlay 一致性预检处失败；这是既有工具缺口，与本轮 T04 代码无关。
