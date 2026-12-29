# 小满开发交接 · 2026-12-29 07:57 北京时间

## 接手方式

使用本交接文档所在的 GitHub 分支。基于 PR #13 的 8a70630，已含本地 390ae5b、合并 7355d3b、683621b、983c23e 和 629c124 的内容。GitHub 采用快照提交，提交号不同，以文件树一致为准。不再从旧 PR 或 main 直接开发。同一机器上的 kit 工作区分支 integration/r3-unified 有完整分步历史。先比对树和 git status，再新建独立开发分支，避免覆盖别的会话。

本次开发已暂停交接，无后台续接任务。未合并 main，未部署生产。用户优先架构、部件优化和真实费用测量，真人感后置。不降低模型或削减自主生活。允许并行开发，指定每份文件唯一写入人，补丁由主代理集中生成。

## 验收与限制

- 上游 R3 的本地私密记忆与配置修复已合入。原验收证据见 P0_HOST_RUNTIME_ACCEPTANCE_REPORT_R3_20261229.md。合并版未完整重跑原报告所有 A/B 场景。
- Windows Node 24 本地 check-all 31 个文件、191 通过、零失败跳过。发行包 Life 2.8.7 的 50 个与 OneBot 0.12.1 的 28 个文件一致。未把本地结果当作远程 CI。
- 真实 DSH 0.3.0-rc.5 AgentRegistry、AgentLoop、ChatBridge 与原生工具分发，5 个 Agent 共 8 次调用，2 成功、5 拒绝、1 自动撤权取消，长工具未提交。另有原生分发 7 次和两次独立 CLI 启动测试。使用离线模型、模拟策略和测试工具，不连接真实账号。见 TASK_AGENT_HOST.md 和 ../scripts/staging/README.md。
- 任务开始前固定来源，工具调用时复核，运行时每 500 毫秒检查。合作取消存在检测延迟，不能撤销已经执行的动作。任务截断不报成功，未确认送达不盲目重发。旧会话迟到消息与记忆写入受隔离。失效的本地读取诊断收尾为 blocked，不误报平台送达。
- 记忆和互动的单次宿主调用已接通 usage 回调和账号分区日志，缺失计数留空，重复快照不累加。未改推理、调度、提示词或自主频率。当前未覆盖全部入口、宿主内部重试及真实费用。TOKEN_COST_OBSERVABILITY_PLAN.md 的部分现状描述已过时。

## 下一批执行清单

1. 先在新分支复跑 node scripts/check-all.mjs 和 node scripts/verify-patch-apply.mjs。可用 --local-archives 指定可信 tgz 所在目录。按 scripts/staging/README.md 运行隔离验收，记录版本与失败项。禁止复用生产数据。更新 overlay 后先预览 scripts/update-life-sections.mjs 再 --write，同时核对 Life overlay-sync 层。
2. P1 收尾。复测真实配置热更新是否使 guard 立即取得最新管理员名单、账号重新登录和同 ID 新 generation。核对轮询与任务超时竞态，检查非合作工具提交前最后一次权限判断。补通知在账号切换、断线和发送中崩溃场景，明确送达未知不重发。补联想令牌五分钟到期前后测试。
3. 成本观测。用真实 SDK 离线流穿过 index.js 到 journal 验证成功、取消、缺失和账号切换。补每次尝试 ID、调用关联、重试拆分、普通 QQ 和视觉覆盖。禁记正文及凭据。获准采样后收集 24–48 小时，区分开发、日常和自主任务，核实价格后再归因。不能用缓存占比直接折算费用。
4. P2 将统一授权、幂等、执行、回执、取消接入外部副作用入口。P3 梳理认知与行为职责。P4 先以模拟调度器复测暂停日常样例，原 58.292 秒、16 轮、27 次工具。保留备份与核验，减少重复检索和文档编辑。不得操作真实计划任务。
5. 后续按 ARCHITECTURE_ROADMAP.md 的 P5–P9 推进生命周期、人格成长、记忆、恢复和能力扩展。每批小提交、同步交接和验收证据。上线前备份、核对生产差异和回滚方案，未经用户安排不发布生产。


## 本轮接续进展（2026-12-29）

- 已复核指定分支 HEAD 与 PR #13 基线：指定分支从 PR #13 head `8a70630` 建立，未修改 main，也未修改 PR #13 原 head 分支。
- P1 新发现：原 guard 仅比较 QQ `self_id`，无法识别同一账号的 reverse WebSocket 替换；替换时 `connectedFlag` 可保持 true，状态回调不会必然产生新的 true 边沿。
- 已在 /task 创建时捕获当前 `connection.socket` 对象，并在每次 Agent 工具 dispatch 时校验仍是同一连接对象；缺失/变化/读取异常均 fail closed。
- 已新增纯 guard 与 bridge 集成回归，覆盖 self_id 不变但 socket 已替换的场景。
- 已同步修改 OneBot overlay 和 `patches/dsh-onebot-qq.patch`，未改变上游安装文件的归属方式。
- 新增 `docs/P1_TRANSPORT_GENERATION_GUARD_20261229.md`；更新架构路线中的 P1 状态。
- 修正 `TOKEN_COST_OBSERVABILITY_PLAN.md` 过时描述：Life Host usage chunk、schemaVersion 2 账号分区 journal 与相应离线测试已存在；仍缺 provider 内部重试拆分、QQ foreground 完整覆盖、稳定 attempt/call correlation、完整价格表和观测窗口。
- 增量 Draft PR #15 已建立，Windows Node 24 CI 对提交 `4a43408` 验收成功：124 个文件语法检查、4/4 门禁、195/195 离线测试、隐私扫描、Life 50 文件与 QQ 28 文件 patch/overlay 逐字节一致、native ESM memory runtime integration 全部通过。真实 DSH staging 尚未执行。


## RuntimeContextV1 首轮实现（2026-12-29）

- 新增 `shared/runtime-context.mjs`：可信工厂、深冻结的 V1 上下文、actor-source/channel/conversation 一致性检查、身份预期校验及合法 lifecycle transition。
- `OneBotConnection.accountGeneration` 进程内单调递增：forward socket bind、reverse attach/replacement、当前 socket close、stop 时递增；旧 socket 的迟到 close 不会污染新代际。
- QQ `/task` 在 `launchTaskAgent` 捕获 bot ID、socket 对象、accountGeneration（均在异步 preset resolve 前），构造 QQ-private RuntimeContext，绑定准确 Agent Session、task ID、创建时间和 deadline。
- Agent 工具 guard 每次 dispatch 校验 RuntimeContext、当前 accountGeneration、socket 引用、self_id、adminUsers、task lifecycle、Agent Session、取消和 deadline。
- AsyncTaskRunner 的 Session event ingestion 只接收匹配当前内存 RuntimeContext 的事件；task terminalization 更新上下文 lifecycle snapshot。RuntimeContext 不作为重启后的授权依据，running task 仍不 replay。
- `install-overlay.mjs` 安装 `shared/runtime-context.mjs`；`verify-patch-apply.mjs` 的临时 OneBot 包目录已调整为真实 DSH 层级，以便相对路径能正确解析 `<DSH_HOME>/shared/`。
- 新增纯 RuntimeContext 测试、真实 OneBotConnection socket generation 测试、bridge/guard 集成测试；OneBot 改动通过 `dsh-onebot-qq-overlay-sync.patch` 增量交付，原始上游版本基线未改变。

### 仍待验证/实现

- 目前只有 QQ OneBot transport generation，进程重启后计数从新实例重新开始；尚不是 Life/Bilibili 共用的 durable accountGeneration。
- `/task` 尚未传入经过验证的入站 message/turn ID，RuntimeContext.turn 暂为 null。
- 尚未把 RuntimeContext 推广到 Life 主 Session、Bilibili 登录绑定、子 Agent/continuation、模型 usage 与所有外部副作用入口。
- 工具 guard 只阻止新的 dispatch；已经开始的 shell/文件/桌面副作用仍依赖具体工具合作取消和最终提交点复核。
- GitHub Windows CI 必须以包含最新 overlay-sync patch 的最终提交通过；随后仍需在隔离 Windows DSH 0.3.0-rc.5 staging 执行真实 AgentRegistry/AgentLoop 测试。CI 不等于 staging。


## RuntimeContextV1 Windows CI 结果（最新，2026-12-29）

最新发行补丁同步提交 `372ed003e6ca26743af477a5cb6f22a523d9e07c` 已通过 Windows Node 24 GitHub Actions：

- 127 个 JS/MJS 文件语法检查通过；
- `check-all` 4/4 门禁通过；
- 201/201 离线测试通过，0 failed / 0 skipped；
- 隐私扫描通过；
- Life 2.8.7 补丁应用成功，50 个 overlay 文件逐字节 LF 归一一致；
- OneBot 0.12.1 主补丁 + overlay-sync 应用成功，28 个 overlay 文件逐字节 LF 归一一致；
- native ESM memory runtime integration 与 cross-session rebind integration 通过。

此证据仅覆盖 Windows CI、离线行为与发行补丁一致性。真实 DSH 0.3.0-rc.5 staging 仍 NOT RUN；生产未部署。PR #15 保持 Draft，等待后续完整 RuntimeContext/副作用取消审计与隔离宿主验收。


## RuntimeContextV1 生命周期与真实宿主探针更新（2026-12-29）

- RuntimeContext lifecycle 现在由 `AsyncTaskRunner` 注入共享 transition helper 管理：用户取消、超时、stop、Agent 创建期间撤权进入 `cancelling`；完成/失败/取消进入对应终态。Bridge 的 500ms 权限监测在运行中撤权时也同步转入 `cancelling`。
- 工具 guard 先检查 execution signal、宿主停止、task 当前状态/取消，再验证 RuntimeContext 的 `running` lifecycle，确保取消反馈优先且新 dispatch 被拒绝。
- 新增 runner 生命周期测试，覆盖 `running -> cancelling -> cancelled`；bridge 集成测试覆盖 live revoke/bot change/idle-before-poll 的 context transition。
- QQ task origin 在 Agent 创建前强制校验 `ownerId` 为数字 QQ ID 且 `chatId === private:<ownerId>`；RuntimeContext factory 同时约束 QQ private/group 的 conversation ID 形状。群聊与 owner/chat 不一致不再创建 Agent。
- 更新 `verify-task-agent-host.mjs` 与 `verify-task-guard-host.mjs`，两者都能提供 RuntimeContext；高层宿主探针覆盖账号代际变化、同账号 socket 替换、invalid origin pre-create rejection 和在途撤权。
- `scripts/staging/stage_cli.py` 已自动运行两份宿主探针，再执行隔离 DSH CLI 的两次进程重启验收。该脚本仍需本机的 `XIAOMAN_UPSTREAM` 原版 npm 解包目录和 `DSH_RUNTIME_DIR`。

### 最新 Windows CI 证据

最新提交 `e7732bfc1b15487dce1dd1ed0938aac66c571b8b` 的 Windows Node 24 CI 成功：128 个 JS/MJS 文件语法检查、4/4 `check-all` 门禁、203/203 离线测试（34 个测试文件，0 failed / 0 skipped）、隐私扫描、Life 2.8.7 发行补丁应用与 50 文件逐字节 LF 归一一致、OneBot 0.12.1 主补丁 + overlay-sync 应用与 28 文件逐字节 LF 归一一致、native ESM memory runtime integration、cross-session rebind integration 全部通过。

真实 Windows DSH 0.3.0-rc.5 staging 尚未执行，生产未部署。下一步不是继续扩展抽象，而是运行 `python scripts/staging/stage_cli.py` 验证真实 AgentRegistry/AgentLoop、DSH ToolsService guard、Agent cancel 与两次独立 CLI 进程。执行说明见 `scripts/staging/README.md`。


## RuntimeContext 可信快照补强

共享模块新增进程内 WeakSet 签发记录；普通复制、JSON 反序列化或自行冻结的对象不再通过 live context validator。合法生命周期转换会签发新快照。新增 sessionGeneration 预期校验及两项回归。此机制不替代调用方授权，不防御已能执行任意宿主代码的攻击者，也不提供跨进程授权。尚未将 sessionGeneration 接入所有调用方。新增测试待 CI；真实宿主 staging 仍未执行。代码提交 `05dfc55`，测试提交 `d13ce0d`。


## 生命周期快照失效补强

上一批可信签发代码及新增测试所在完整提交 `0c4b4ae` 的 Windows CI 已成功。本轮发现合法转换后旧快照仍在签发集合内，可能被再次验证或派生不同终态。共享模块现于成功转换后撤销旧快照的 live 验证资格，旧字段仍可供诊断读取。新增回归覆盖 running -> cancelling -> cancelled 与禁止旧快照分叉。代码 `50be7c0`，测试 `22b4f43`，本轮 CI 待确认。QQ task 每次创建独立 Session，当前 generation 固定为 1；不能将其误报为通用 Session 重绑定代际。真实宿主 staging 和在途副作用验收仍待执行。


## QQ 任务事件接收授权

事件入口已检查当前管理员、取消、撤权、停止状态。生产 Bridge 额外注入共享 RuntimeContext 验证器，检查可信签发、当前账号及 transport generation、独立 Session 与 task 绑定；验证异常或拒绝均不写入任务事件数据。独立 runner 测试适配器保留可选注入。上一批提交 `381b8ad` 的 CI 成功；本批代码、发行补丁及新增回归尚待 CI。事件过滤不代表完整费用观测，撤权后迟到 usage 应在独立诊断路径归档，不能恢复业务授权。真实宿主 staging 未运行。


## P1 RuntimeContext 与工具取消最新状态（2026-12-29，覆盖此前较早 CI 计数）

- RuntimeContextV1 现在使用进程内 WeakSet 记录可信签发对象；复制、JSON 反序列化或手工冻结对象不再通过 live validator。合法 lifecycle transition 会撤销旧快照的 live 验证资格，避免旧 running 快照分叉出不同终态。
- QQ `/task` 的 dispatch guard 和 Session event ingestion 都使用共享 validator。事件入口重新验证当前 adminUsers、当前 bot account、当前 OneBot accountGeneration、独立 Session generation、task ID、lifecycle 和可信签发；验证异常/拒绝时不更新任务统计、输出或 usage。
- 任务生命周期通过共享 transition helper 更新：user cancel、timeout、stop、live authority revoke -> cancelling -> terminal。取消检查优先于 stale lifecycle 错误，拒绝新的工具 dispatch。
- DSH 0.3.0-rc.5 的 run_in_background 使用 Agent-owned JobRegistry；小满现在在 user cancel/timeout/stop/authority revoke 时先只 kill 当前 Agent owner 的 running jobs，排除 foreign/unowned/stopping jobs，再取消 Agent。Agent dispose 的 JobRegistry owner cleanup 仍负责最终 await。
- 更新 DSH host probe：加载 dsh-jobs-local 与 dsh-tool-jobs，为 Agent 创建合成后台 Job，验证取消信号到达且 Job wait 到 killed；不执行真实 shell 命令。FS/CUA/Bash 的固定版本源代码审计见 `docs/P1_TOOL_CANCELLATION_AUDIT_20261229.md`。
- QQ 私聊来源在 Agent 创建前校验 ownerId/chatId 一致；不匹配或群聊不创建 Agent。

### 最新 Windows Node 24 CI

PR #15 最新 head `3632a430b121a38e0062d6d01297b0f715a86925` 已通过 Windows Node 24 CI：128 个 JS/MJS 文件语法检查；4/4 check-all 门禁；210/210 离线测试（34 个测试文件，0 failed / 0 skipped）；隐私扫描；Life 2.8.7 发行补丁应用及 50 个文件逐字节 LF 归一一致；OneBot 0.12.1 主补丁 + overlay-sync 应用及 28 个文件逐字节 LF 归一一致；native ESM memory runtime integration 与 cross-session rebind integration 通过。

真实 Windows DSH 0.3.0-rc.5 staging 仍未执行。CI 没有启动真实 DSH Desktop、没有使用生产账号，也没有验证 Windows shell 进程树/真实文件 provider/CUA 设备的中途取消。下一步由本机运行 `python scripts/staging/stage_cli.py`，需要可信原版 npm 解包目录和 DSH_RUNTIME_DIR；执行步骤见 `scripts/staging/README.md`。


### 最终文档快照 CI 确认

包含本次工具取消审计、staging 说明和架构路线更新的 PR head `3c8c2f175e3c61ba6673a15e2dd5b2d76d69d22b` 也已通过 Windows Node 24 CI。测试/补丁指标与上一节相同；因此最新 handoff 与代码快照均有 CI 证据。真实 DSH 本机 staging 仍待执行。
