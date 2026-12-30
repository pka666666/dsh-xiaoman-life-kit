# T03 身份、隐私与权限边界审查（2026-12-29）

## 审查范围

本轮仅处理可在仓库和离线测试层完成的 T03 工作，不修改锁定的总体架构或任务验收定义，不部署到用户本机，不合并 main。审查对象包括 QQ Session 身份绑定、adminUsers 权限、成员工具范围、Life 主人私有记忆绑定、媒体文件根目录和诊断快照。

## 已实施的变更

### 1. Session 身份与管理员判定

- QQ 会话必须同时满足：Session ID 非空、bySession 存在映射、映射后的 chat 对象仍绑定同一个 Session ID。
- 私聊管理员权限由私聊目标 QQ 与 adminUsers 匹配确认；群聊管理员权限则要求入站 OneBot 消息的 senderId 随派发回合进入 FIFO，并在 turn/start 与角色一起冻结，再按当前 adminUsers 复核。群 ID 本身绝不作为发言人身份。
- 管理员权限同时检查回合开始时冻结的 activeTurnRole、同一回合的 activeTurnUserId 和当前 adminUsers。管理员被移出并使新 policy 生效后，后续工具调用即失权；回合开始后才加入名单的用户不会在当前回合中途升权。/stop 清空待执行角色队列后，下一次派发会同步清理身份队列，防止错位。
- 非 QQ Session 默认拒绝高权限。未来若接入宿主身份适配器，必须由 resolveTrustedHostUserId(sessionId) 返回经过宿主认证的用户 ID，且该 ID 当前仍属于 adminUsers，才可取得管理员权限。单纯的“可信宿主 Session”布尔标记不足以授权。

### 2. 成员工具与会话范围

- memberTools=send 仅允许向当前会话发送文本、分段消息和图片。
- memberTools=all 仅开放安全媒体发送及当前群历史读取，不等于管理员。
- 成员不能通过 chat_id 改投其他私聊或群；群历史读取必须匹配当前群。
- qq_napcat_api 和 qq_send_forward 始终管理员专用；成员不能跨会话读写或访问管理员工作区。
- 媒体路径根目录按身份隔离：管理员可使用插件媒体目录及当前会话工作区；成员仅可使用插件媒体目录；未知身份没有媒体路径根目录。

### 3. Life 主人身份独立绑定

- QQ 桥接层的 Life 私聊识别也只匹配显式 `lifeOwnerQQ`，不再把 `adminUsers` 中的其他管理员误判为主人会话；该判定由纯函数实现并有多管理员对照测试。

- 不再以 adminUsers[0] 推断主人身份。
- 新增独立配置 lifeOwnerQQ，必须是合法 QQ 号且同时存在于 adminUsers（包括环境变量合并后的名单）。
- 其他管理员仍拥有管理员权限，但不会自动获得主人私有记忆和 Life 主动分享通道。
- 主人未绑定时，Life QQ 私有记忆通道 fail-closed，不会回退到“任意看起来像 QQ 私聊的会话”。
- qq-owner-bridge 在 owner 未明确绑定时拒绝读取、写入和回忆。

### 4. 诊断隐私

诊断配置快照对管理员名单、主人 QQ、白名单、机器人 QQ、媒体目录、工作区路径、连接地址和本地文件根目录进行脱敏；保留非敏感配置项以便诊断。

## 新增离线测试覆盖

test/identity-boundary.test.mjs 覆盖：

- 未知/未绑定 Session 拒绝授权；
- 多管理员均可取得私聊管理员权限；
- 经 OneBot 入站 senderId 验证的群聊管理员可取得管理员权限，普通群成员与宿主发起的无身份群回合不能；
- 管理员撤权即时生效、回合中途加权不升权；
- 成员 send/all 工具分级和跨会话目标拒绝；
- 当前群历史读取范围；
- NapCat API 与合并转发管理员专用；
- 管理员（含已验证群管理员）/成员/未知身份媒体路径根目录；
- Life 主人显式绑定与诊断配置脱敏；
- 关键桥接与工具注册接线断言。

## 真实宿主验收准备

已补充 `docs/testing/T03_IDENTITY_HOST_STAGING.md`，包含隔离环境前置条件、私聊/群/Web 身份矩阵、FIFO 与管理员变更、工具范围、Life 主人记忆隔离、诊断隐私、证据格式和停止条件。该清单是执行计划，不代表真实宿主测试已完成。

## 验证状态与未完成项

本报告记录的是实现和已完成的受控验证，不代表 T03 整体验收已经通过。

- [x] Windows Node 24 CI #744：语法、补丁覆盖、隐私扫描、全量离线测试通过（277/277）。
- [x] OneBot 0.12.1 npm 补丁应用后与 overlay 逐文件一致（29/29 文件）。
- [x] Life 2.8.7 npm 补丁应用后与 overlay 逐文件一致（50/50 文件）；原生 ESM memory runtime 集成探针通过。
- [ ] 真实 DSH Host 隔离 profile：QQ 私聊、群聊、Web/Host Session 身份矩阵。
- [ ] 多管理员、管理员撤权、管理员新增、账号切换、重连与热重载。
- [ ] 验证旧配置未设置 lifeOwnerQQ 时的迁移提示与主人私有记忆安全降级。
- [ ] 真实电脑控制和文件读写边界测试；未通过前不得部署或放行生产权限。

CI #744 已通过全部离线门禁与两套 npm 发行补丁 parity；OneBot session-rebind 集成探针也通过。当前没有修改 main，没有执行生产部署。CI 通过仍不能替代真实宿主身份矩阵、Windows 文件/桌面控制和旧配置迁移验收。

## 实机报告后的 P0 修复：覆盖完整 DSH 工具执行管线

### 根因

真实 Host 验收发现，原有权限包装仅包裹 OneBot 插件自行注册的 `qq_*` 工具。普通 QQ Agent 同时继承 DSH 原生工具注册表，因此成员可以直接通过 `ctx.tools.execute()` 调用原生 `read`，绕过 OneBot 工具包装。该问题不能靠继续增加 `qq_*` 包装解决。

### 修复

- 在每个 QQ Agent 的 `installChannelScope` 中注册 DSH `agentCtx.tools.guard()`，利用 DSH 原生单调拒绝守卫，在真实工具函数执行前统一检查。
- 每次调用均从当前 Agent Session 重新解析 QQ 会话映射和权限档位；身份缺失、映射失效、权限解析异常均拒绝。
- 普通成员只允许 `memberTools` 对应的明确安全工具集合（含当前会话范围内的 QQ 工具和 `ask_user_question`）；未列入白名单的 DSH 原生工具默认拒绝，包括文件读写、补丁、Shell、后台 Job 等。
- 管理员在每次工具调用时重新检查当前 `adminUsers`；管理员撤权即时生效。守卫只安装在 QQ Agent scope，不改变 Web/Host Agent 的工具权限。
- 修正 Life 主人主动分享目标使用非规范 `dm:<QQ>` 前缀的问题，统一为桥接层支持的规范 `private:<QQ>`，并加入静态回归断言。
- 新增 `scripts/verify-qq-tool-guard-host.mjs`，使用真实 DSH `ToolsService` 和 Native Registry 走 `ctx.tools.execute()`，验证成员调用 read/write/edit/patch/shell/job 等工具在执行函数之前被拒绝、管理员调用允许后撤权即时拒绝。
- 新增离线回归测试，覆盖原生工具默认拒绝、成员安全 QQ 工具仍可用、无身份拒绝和管理员动态撤权。

### 当前代码验证

- Windows Node 24 CI #756：278/278 离线测试通过，隐私扫描与全部门禁通过。
- OneBot 0.12.1 发行补丁：29/29 文件逐字节一致。
- Life 2.8.7 发行补丁：50/50 文件逐字节一致。
- 真实 DSH Host 的原生工具读写执行层复测尚未运行；新增的 DSH ToolsService host probe 也需在本机 DSH node_modules 上运行。主人主动分享的规范私聊目标已修正，但仍需在真实共享通道验证端到端送达。此项不能由离线测试替代。

### 剩余高风险待验证项

1. Life 主人主动分享使用 `dm:` 前缀，但当前 Life 私聊上下文识别只接受 `private:` / `group:`；需要通过真实共享通道确认实际 chatId 规范，修复前禁止主人主动分享。
2. 诊断导出还需对 bot 标识、地址、trace 原文和未覆盖路径字段做真实样本扫描；本轮尚未执行导出，不计 PASS/FAIL。
3. 真实 Host 上需验证 DSH PTC/程序工具、Native Registry、原生文件/Shell/Job 工具均经过该守卫；若某类工具入口不经过 guard，必须继续在统一执行入口封堵，不能只依赖工具名白名单。

## 2026-12-29 真实验收复验结果（覆盖上方旧“待验证”状态）

实际复验 HEAD：`2433e5fadaa80219d26822ac80565ab49b0efd5c`（代码候选 `cb13f0f…`）；完整逐项报告见 `docs/testing/T03_HOST_ACCEPTANCE_REPORT_20261229.md`。**T03 结论仍为 FAIL，不放行。**

- **已修复并真实复测 PASS：** 上轮 A5/A6 原生 `read` 越权已关闭；真实 DSH runtime 进程内原生工具执行层 45/45 PASS：成员 read/write/edit/apply_patch/pwsh/后台 Job/read_image 全拒且无副作用；成员安全 QQ 工具、作用域问答、当前群历史可用；ADMIN_A/B 文件/Shell 等放行且实时撤权生效。真实 PTC `run_code` 8/8 PASS：成员直接 `run_code`、worker 内 raw-fs 写与嵌套 tools.write 全被拒且无输出/副作用；管理员可执行；运行中撤权后嵌套 tools.read 被同一 live guard 拒。
- **Life 主人隔离/主动分享：** 受控集成 11 项 PASS（真实候选模块+真实 SQLite+本地 loopback），包含 ADMIN_A 可用、ADMIN_B/MEMBER_C 拒绝、空/非法/不在名单/撤权/旧配置降级 fail-closed；主人主动分享经真实 outbox→共享通道→`private:ADMIN_A` 本地 stub 成功送达，负向无发送。
- **仍 FAIL（阻塞）：** ①合法群聊里 senderId 为非法格式串时被冻结为 `member/member-all`，实际可调用 `ask_user_question`、`qq_group_history`；未提权为管理员或跨会话，但违反非法身份 fail-closed。根因在 `inbound.js`/`bridge.js`/`xiaoman-qq-authority.js` 未统一验证群回合 senderId 格式。②真实诊断导出 ZIP 泄露合成 bot/账号 ID、host:port、`config-snapshot.json` 嵌套 sttArgs 凭据与本地路径、`qq-trace`/`qq-actions` 账号、`qq-inbox` 普通私聊正文；只做了合成数据的一次导出，确认后停止导出。未发现主人私有记忆标记。
- **低风险卫生残留：** `/stop` 清 roles 后 pendingTurnUserIds 惰性清；旧卸载对象 `connected` getter 暂为 true（无授权/发送）。
- 基线：`check-all.mjs` 278/278、patch parity Life50/OneBot29、stage_cli、GitHub Actions #764 通过；均为离线/共享基线，不能抵消上述两项 FAIL。真实完整 Desktop/QQ/CUA 仍未验。修复上述两项并复跑真实 Host/导出 canary 后再申请独立审查；修复前不合并 main、不部署。



## 2026-12-29 M09 与诊断导出修复（待独立复验）

- **范围：T03 / S05。** 接手基线 `c53309f4ede46a41ce351e40feb722245c05695c`，候选代码提交 `e1d38f057ed59eec27025ce80af718f039184a2b`（远端 Git tree 与本机测试树完全一致）。修复的是实机报告的两项 FAIL，未改变 01/02 锁定基线。
- M09：`normalizeQqUserId` 统一原有 QQ 用户 ID 格式；真实 OneBot 规范化、直接 normalized 入站、dispatch、FIFO 和 authority 层拒绝非法/非标 sender。非法显式 sender 不等同于无 sender 的既有群宿主/旁观回合，不获得成员工具档；既有合法成员、管理员与中途撤权路径保留。
- 诊断：将 pinned OneBot 0.12.1 的实际 `health.js` 纳入 overlay，复用原 ZIP writer。导出只含 `health-report.txt`（固定标签、状态、计数和文件大小）与 `config-snapshot.json`（明确白名单，配置状态/枚举/布尔值）。不读取或打包原始/轮转 trace、actions、inbox；不含账号、主机地址、凭据、路径、自由文本、完整原配置或故障详情。指定参考号仅匹配本地近期记录，不进入 ZIP 文件名/内容；同秒文件不覆盖。正常 /doctor 摘要也采用相同隐私边界，命令反馈只给文件名和固定错误提示，原始文件仍由原模块本地管理。诊断细节减少是出于安全边界的有意取舍，不是删除本地诊断能力。
- 一并修复低风险卫生残留：/stop 同时清 role 与 sender FIFO；connection.stop 将 connected 状态明确置 false。新增对应测试。不修改人格、记忆、自主生活、模型路由或 Token 策略。
- **离线 Linux Node v24.24.0：** `node scripts/check-all.mjs` 141 文件语法、发行补丁覆盖、隐私扫描均通过；282 个测试中 280 PASS / 2 FAIL，失败均为既有 Windows 绝对路径/计划任务 wrapper 用例（test/memory-backup、test/plugin-memory-backup），原始 `c53309f` 工作树独立复跑同两项失败（9/11 PASS）。不能把 Linux 全量写成通过；目标 Windows CI 必须独立完成。
- **精确 npm parity：** 使用两套 pinned npm tarball，`node scripts/verify-patch-apply.mjs --local-archives <dir>` PASS：Life 50/50、OneBot 31/31 逐字节 LF 一致；native ESM memory runtime、Session rebind 1/1 PASS。OneBot 增量同步补丁从真正的 0.12.1 npm 包 + 原 base patch 重建。专项测试使用真实候选模块与模拟周边服务，覆盖非法 sender 入站/FIFO/工具拒绝、ZIP 实际生成与 CRC 检查、嵌套和未知配置 canary、原始与轮转日志原样保留、同秒导出、命令路径泄露和 /stop、断开状态。
- **未完成：** Windows CI 当前尚未取得结果；真实 DSH Host M09 与诊断 canary 复验尚未执行，原报告 FAIL 不因离线回归抹去。必须以该新候选在临时隔离 profile 中重新验证合法与非法身份矩阵、真实原生工具/PTC 旧回归、/doctor 和实际 ZIP 每个 entry（含轮转与嵌套凭据）、/stop、热重载/断开、Life 主人共享通道。真实桌面 CUA/QQ 外发仍未执行；不得部署、合并 main 或放行 T03。
- 回退：保留 `c53309f` 的历史证据；如新实现出现问题，应保持受影响的工具/导出关闭并继续修复，不回退到已知越权或泄漏路径。

### Windows CI 复核（代码候选 e1d38f057ed5）

[Windows Node 24 CI #767](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52504573648) 已完成 SUCCESS。读取[实际 job 日志](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52504573648/job/162434797703)确认：282/282 PASS、0 FAIL；全部 check-all 门禁通过；Life 50/50、OneBot 31/31 精确 npm patch parity，native ESM memory runtime 与 Session rebind probe PASS。前一段 Linux 路径失败为目标平台差异，保留原结果，不修改 Windows 用例。现仅待独立隔离真实 Host M09、诊断 ZIP canary 和受影响路径复验；仍不宣称 T03 通过。

## 2026-12-30 最新集成候选复验（`c095870` 基线，分支 codex/t03-permission-matrix-20261230）

本节只补充新证据，不删除上述历史 FAIL 记录。完整报告见 `docs/testing/T03_HOST_ACCEPTANCE_REPORT_20261230.md`。

- **新发现并修复：提示词记忆注入越权。** `PromptLoader.build` 原先仅按 `group:`/非 `group:` 二分，所有 `private:` 会话（含非主人管理员与普通成员）都得到 `memoryFiles` 内容（修复前 repro `memoryLeaked:true`；R3 报告未覆盖此路径）。现改为 `options.allowMemory === true` 显式授权才读取，`bridge.js` 的 `installChannelScope` 以 `_isOwnerLifePrivateChat(chatId)` 实时匹配 `policy.lifeOwnerQQ`；主人私聊行为不变，非主人与群聊不再读取记忆文件；overlay、`patches/dsh-onebot-qq.patch` 对应 hunk、`patches/dsh-onebot-qq-final-sync.patch` 与测试同步，新增 `test/t03-prompt-memory-isolation.test.mjs`。
- **真实 DSH 0.3.0-rc.5 权限矩阵 11/11 PASS**（`scripts/verify-t03-matrix-host.mjs`，合成身份、无网络/无模型）：两管理员原生电脑控制（含后台任务、Skill）允许；成员私聊/群成员全拒零副作用；认证群管理员允许；伪造/无 sender/非法 sender 拒绝；实时撤权与不中途升权；提示词隔离与 `lifeOwnerQQ` 动态改绑/清空 fail-closed；诊断 ZIP 仅两安全条目、22 canary 零命中、本地原日志未变；`hostTurnRole` 实时；重启后旧管理员不复活；PTC `run_code` 成员外层拒绝、管理员嵌套 `tools.read` 允许、运行中撤权阻断。
- 同期 `verify-task-agent-host`、`verify-t04-owner-agreement-host` 6/6、`verify-qq-tool-guard-host`、`verify-task-guard-host` 通过；`check-all` 4/4、59 文件 375/375；发行补丁逐字节一致（Life 54、OneBot 36）。
- 仍 **NOT RUN / 不放行**：真实桌面 GUI/CUA、真实 QQ 外发与 WS 入站、真实模型、persistent-in-memory PTC、真实账号导出、`/doctor usage` 经 outbound 实测、真实 Life owner bridge 同进程联合探针、`stage_cli.py`。T03 整体放行仍待独立验收。
