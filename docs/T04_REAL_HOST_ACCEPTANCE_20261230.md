# T04 真实 DSH 宿主验收记录（2026-12-30）

- 分支：`codex/t04-qq-agreement-life-reload-20261229`（基线 `67b6864`）
- 宿主：本机已安装的 DSH Desktop `0.3.0-rc.5` 运行时（`@deepseek-ai/dsh-tools`、`dsh-tool-registry-native`、`dsh-scope`、`dsh-system-prompt`、`cordis`），DSH 自带 Node `v24.22.3`，Windows。
- 被测包：由 pinned npm 归档 `dsh-onebot-qq@0.12.1` 依次应用 `patches/dsh-onebot-qq.patch` → `-overlay-sync.patch` → `-final-sync.patch` 生成的临时安装树，附仓库 `shared/`；不直接使用生产 profile 内已安装插件。
- 边界：本节（§1–§5）为独立探针阶段，未改生产 profile、未发真实 QQ 消息、未调真实模型；验证进程内网络 stub 为拒绝。生产切换与真实 QQ 端到端见 §7。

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

- **真实 QQ 端到端**：已完成，见 §7；真实模型、真实 QQ 发送与生产 Life 落账均已覆盖。
- **探针不经过模型规划**：§1–§5 只验证宿主工具注册/校验/执行与 Life 委托边界；模型选参与回复行为由 §7 覆盖。
- **工具表刷新时机**：Life 通道安装/重载不会同步通知 OneBot；空闲 Agent 的工具表在下一轮/入站边界更新，刷新前旧工具仍可能被模型看到但调用一律 fail-closed，不执行旧描述。
- **热重载下 OneBot 不重连（实机观察，未定位）**：改 `cordis.patch.yml` 触发热重载后 Life 正常重启，但 OneBot 旧连接断开后未重挂，需冷重启 DSH 才恢复；与 T04 代码无直接关系，属 T13 热重载/连接恢复范畴。
- **官方 staging 工具观察（未修改）**：`scripts/staging/prepare_stage.py` 目前只应用 `.patch` 与 `-overlay-sync.patch`，未应用本分支使用的 `-final-sync.patch`，因此 `scripts/staging/stage_cli.py` 会在 overlay 一致性预检处失败；这是既有工具缺口，与本轮 T04 代码无关。

## 7. 真实 QQ 端到端验收（2026-12-30 00:35–00:42，生产桌面实例）

**部署与恢复**

- 备份生产 profile、`shared/` 与 `cordis.patch.yml` 到 `<local-backup-root>/t04-real-e2e-20261230-0035/`；`scripts/install-overlay.mjs --apply` 覆盖 desktop profile（`dsh-onebot-qq`、`dsh-dafeiyu-life`）与 `shared/` 共 90 个文件。
- `cordis.patch.yml` 补 `lifeOwnerQQ`（取 `adminUsers` 首项）与 Life 块 `qqOwnerShareEnabled: true`；原配置缺少 `lifeOwnerQQ` 时约定工具不会进入绑定。
- 热重载观察：仅改 `cordis.patch.yml` 后宿主热重载只重挂了 Life，OneBot 旧连接于 00:35:12 断开后未重连（LLBot 无新连接、`qq-trace.jsonl` 停更、`reload-doctor.log` 无新条目）；冷重启 DSH 后 00:38:00 OneBot 建连、00:38:30 心跳恢复、00:37:59 Life 挂载。

**端到端证据（`media/onebot/qq-trace.jsonl`、会话 `onebot-private-<owner>` 与 LLBot 日志）**

- 轮次 86（00:39:06，内容不完整的约定口述）：请求头工具表 124 个，已含 `dafeiyu_owner_agreement`，developer 消息标记为 `tool-addition`——说明已有 Agent 在 Life 后启动/重载后的入站边界拿到了新注册工具，未重名报错。请求头里的 `description`/参数与生产 `dsh-dafeiyu-life/lib/life-agreement-application.mjs` 的 `description`/`parameters` 逐字一致（单源，未复制 schema）。模型调用 `action=status`，返回 `{"ok":true,"agreement":null}`：`ok:true` 只能由 `life-agreement-kernel.mjs` 的 `checked() → kernel.current` 产出，门控失败会返回 `owner-agreement-context-unavailable`、存储失败会返回 `agreement-storage-unavailable`，证明调用穿过 bridge、当前 channel 与 Life gate。模型因内容不足未 `accept`，回复追问约定内容。
- 轮次 87（00:41:22，完整约定「以后看到站台素材帮我留，不要配乐」）：模型调用 `action=accept, expectedRevision=0, subject=站台素材, sound=不要配乐, music=exclude, evidence=主人原话`，返回 `{"ok":true,"id":"agreement-<redacted>","revision":1,"status":"active"}`。同一秒 `<profile-data>/bili-duty/owner-agreements.json` 生成（452 字节，单 scope、revision 1、`excludeMusic:true`、`quietUntil:0`、含 proposal/event 哈希）；QQ 侧收到「记下了…」与「已经落成生效的约定了。」两条回复。
- 说明：本轮 trace 无出站行是 `TraceSink` 对同 stage+reason 的 5 分钟去重（轮次 86 已写过同名事件），不是丢写；LLBot `send_msg` 与 QQ 会话记录均确认送达。

**结论**：T04 目标链路在真实 QQ→OneBot→已有 Agent→真实 Host 工具表→bridge→当前 Life 通道→gate→kernel 落账全部打通；Life 晚于 Agent 启动/重载后工具自动补齐并成功调用，未出现旧 channel 或 `owner-agreement-context-unavailable`。

### 2026-12-30 独立审查与整合说明

- 核对独立分支 `ffa59ef661033e61be8a9b5ea5101e395fa29c78` 的三提交、工具注册/释放、live channel/schema 检查及管理员任务凭据独立性。候选报告包含真实 DSH runtime 独立探针 6/6（Life 应用结果为桩，非完整真实 Life 持久化），另有冷重启后生产 QQ status/accept 和真实落账的实施者记录；本轮未亲自重跑真实环境。冷重启后的真实 QQ 成功不单独证明热重载期间同一 Agent 无中断复用；真实端到端 revise/revoke、跨重启保留、受影响全链路仍待证。T04 生命周期候选代码进入集成，T04 整体及 T07 尚不放行。
- 以最新集成版本为基准只采用 T04 三个业务模块的发行补丁段，保留已通过 CI 的其他段及 T01 prompt-paths/分类工作，不用旧分支整包覆盖。完整 Windows CI 待证。
- 生产切换由实施者报告，非本轮验收执行/授权；报告中按 `adminUsers` 首项设置 `lifeOwnerQQ` 不能证明该身份是项目主人，需所有者核对并按明确授权决定恢复或保留。不能据此认定生产放行，不能再自动更改配置或发送真实消息。生产原始证据及备份留本地，不在仓库保存实际路径/标识。热重载后 OneBot 不重连作为 T13 缺陷；staging 最终补丁覆盖问题待独立修复。

- [Windows CI #949](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52567254572)（`4872835ce04166f49609bf0c894b6beacef98419`）SUCCESS：373/373（58 文件）；Life 54、OneBot 36 发行一致；AST 440/1107/666/0/4/2，分类 132/308/0，禁止边和扩张循环为空。独立离线/发行验收通过，已保留 T01 修复。真实 Host/QQ 结论以实际被测版本及原报告环境为限，非本次 CI 证据。

## 8. 2026-12-30 集成分支复跑：真实 T04 内核 + 真实 T05 端口

- 分支 `codex/t04-t05-acceptance-20261230`（基线 `c095870`）；独立 worktree。未改生产 profile、未发真实 QQ/模型、未联网。
- 用 pinned 归档重建三层补丁后的 OneBot 包，配合真实 DSH 0.3.0-rc.5 Cordis/Tools/原生 registry/dsh-scope 与 DSH Node v24.22.3 运行 `scripts/verify-t04-owner-agreement-host.mjs`：7/7 PASS。原 6 项继续通过（Agent 先于 Life、Life 重载换 schema、同轮重载、撤权/他人 owner/缺 schema、scope dispose、bridge.stop）；新增 `real-kernel-lifecycle`：真实 `createLifeAgreementKernel` + `createOwnerAgreementApplication` + T05 ledger/runtime，经真实 Host 工具管道执行 status→accept→revise→revoke；验证 `owner-agreements.json` 落盘与权限、跨 Life 重启保留 revision、改口/撤回后旧候选引用失效、旧观察不能复活、主会话轮次与 QQ 工具经同一 scope/内核/文件看到同一版本。同步验证 T05 端口：夹具 live 证据匹配当前约定后保留候选但不含发送权；不匹配/无约定不写盘；撤回后不产生新候选。
- 对应覆盖：T04-1（工具层四动作与 status）、T04-2（跨重启）、T04-3（旧候选/旧观察不复活）、T04-4（Life 先/后启动、新通道实例重载；DSH 进程级真实热重载仍属会话 06/T13，本轮未改运行中生产实例）、T04-5（旧 schema/旧凭据/旧工具失效，见原用例 2/3）、T04-6（主会话与 QQ 共用同一内核）。
- 未覆盖：生产真实 QQ 对话中的 revise/revoke（上一轮仅 status/accept 实机记录）；真实模型选择；真实 B站观看触发 live 候选；真实 DSH 进程热重载下同一 Agent 连续会话（会话 06 负责连接恢复，本会话仅验证代码层旧凭据失效）。以上仍未完成，不能把本次真实 Host 探针等同生产端到端验收。
