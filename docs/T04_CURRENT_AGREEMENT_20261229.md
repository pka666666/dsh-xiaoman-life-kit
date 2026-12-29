# T04 当下状态与约定：隔离开发记录

## 范围与基线

依据锁定第 02 册 T04、S01/S04，第 04 册 2.1、3.1、5.1。第 01、02 册 blob 指纹仍分别为 `8b87958f6ece32057a82e15c7af890ee0e6745ad`、`75aaffc5c27c726ce166f43613b59173701d7937`。本分支从 T03 复验前的 `79296a625bb95ca91abc5b3e1293e3ed44fbc25a` 起步，T03 仍待真实 Host 独立复验；不改生产、不解除任何门禁。开发候选代码 `b0fbec2cefae9f19c5e8846f607d9c899fd774d3`，Git tree 与本机隔离测试树相同。PR #22 为 Draft。

## 当前实现与接口

- 既有 `ownerTodos` / `life-plan-store` 保存可执行的接受待办（含搜索/观看），不是“日常碰到再留”。禁止把被动约定转换成搜索待办。现有长期记忆可保留真实经历，但不是约定的执行依据。
- 新增 `life-agreement-kernel.mjs`，T04 只支持一个被动素材约定槽。单独的 `owner-agreements.json` 是当前版本唯一事实源；复用原 `.owner-todos-write.lock` 以及本机存储路径检查，原待办数据格式及原调度不变。原子替换，损坏/未知版本不自动清空，容量满时不挤掉撤销或去重证据。
- Scope 根据已绑定 Life 账号、角色、B 站主人 UID、QQ 绑定主人计算。主 Session adapter 只由已挂载 Agent 的当前可信主人 claim 进入，校验当前模式、会话、角色/绑定、账号代次、取消及配置 revision。缺任何必要绑定（包括 QQ transport owner）即不可用。已绑定账号或对象变更不迁移旧范围；T13 需处理恢复与迁移。
- `dafeiyu_owner_agreement` 是受绑定主 Session 的窄工具：按需 status、accept、revise、revoke；不是新增模型请求。action 由已有当轮主模型选择，条件字段必须有本轮真实主人原话依据。只保存当前有界对象、声音、配乐限制、静默截止、版本与事件/提案哈希，不保存证据原文。改口只变更明确字段；静默边界按宿主本地自然日结束计算。普通闲聊没有持续记录/持续提示注入。模型不得传 scope/事件 ID/身份/权限。
- `checkOpportunity` 是 T05 的窄版本复查：要求可信调用者提供被动遇见、已核验、匹配的观察引用；不负责真实视听验证，不存候选，不授权发送、不触发搜索。已撤销/改口的候选不能通过；仅标题、主动搜索、无匹配不能通过。该接口目前只在隔离探针中调用。
- T04 的实际约定工具仅主 Session 已接线；QQ 只保留原有共享人格、记忆与上下文。不能把 `_lifeTrackUser` 的拼接文字（含引用/转发及合成回合）当作新约定授权，必须建立真实消息/宿主 claim 精确映射后再接入 QQ 双向状态入口。本轮未扩大 QQ/群权限。
- 记忆与任务引用尚未连通；约定不写入普通长期记忆。静默截止只是约定约束，原有所有视频分享/发送链尚未接入，不可宣称今晚所有推送已屏蔽。当前 B 站实现的标题/字幕/Whisper 转写不是风声或无配乐核验；T05 隔离回放需明确模拟，真实音频证据尚缺。

## 证据与结果

| 范围 | 环境和命令 | 结果 |
|---|---|---|
| 专项 | Linux Node 24，`node --test test/life-agreement-kernel.test.mjs` | 6/6；普通 status 读不写，重开，改口保留其它条件，旧候选/取消/重复，身份切换，损坏文件不覆盖，写前失效 |
| 精确 npm | `node scripts/verify-patch-apply.mjs --local-archives <pinned archives>` | Life 2.8.7 52/52、OneBot 0.12.1 31/31 逐字节 LF 一致；native ESM 主 Session 受控注册与实际上游事务锁、重开、改口、撤销、Session handover/账号代次复验 PASS；原 session-rebind PASS |
| 全量初次 | Linux `node scripts/check-all.mjs` | 285/288；两项既有 Windows 路径用例 FAIL；新增导入格式旧接线断言 FAIL；继承 T03 CI 号误报隐私扫描 |
| 修正后 | 同一 Linux 命令 | 144 文件语法、发行覆盖、隐私扫描 PASS；287/289，剩余两项为已知 Windows 专用路径/计划任务测试（不改原测试）。对 CI ID 只允许精确公开 GitHub Actions 路径数段，不放行同一行其他数字；改接线静态断言与实际导入一致。 |
| Windows CI / 实机 | Draft PR #22 | 等待 Windows CI；真实 Windows/DSH/QQ/B 站/供应商模型均未执行。 |

受控宿主不是实际 DSH 实机；专项不是 S01 至 S04 端到端验收。实际上一轮仅 T03 CI #767 的代码候选通过，不能领用到本分支或宣称安全门禁已开放。

## 下一步

1. 取得 T03 隔离实际 Host 复验；合并前核对其最新报告/修复，不能覆盖 T03 独立开发分支。
2. T04 续接 QQ 真实原始纯文本消息与确切 Host claim，排除合成轮次、引用、转发、迟到、撤权、换号；在主 Session/QQ 共用约定，不自建第二份人格/长记忆/约定。
3. 验证用户改口前后的同标识、当前任务引用读取与可用记忆关联。候选保留、已分享/未知回执、安静不推、QQ 自然接话归 T05，不可提前跳过。
4. T13 核验该新文件完整备份/恢复与旧版回退；当前没有将其加入历史记忆备份恢复白名单，避免旧快照复活撤销。独立恢复方案未经验证前禁止部署。本候选仅在临时 profile 回放。

### Windows CI 与静默边界补充

[Windows CI #771](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52507438538) 对 `bdb181ec9a1ab9b8ce0146310ccf3ac5597e4913` 完成 SUCCESS。实际 [job 日志](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52507438538/job/162444412967) 核对 289/289、全部门禁及 Life52/OneBot31 parity、受控 agreement runtime 与 session rebind PASS。此 CI 是补充下一项静默边界修复之前的快照。

后续代码补齐“撤回素材不等于解除今晚不推视频”这一边界，撤回后保留独立静默截止直到自然到期；重新接受同槽新约定也不自动解除。专项新增 1 项，7/7 PASS；实际 pinned npm parity 及受控 Host 探针再次 PASS。新候选需再次等待 Windows CI。静默尚未接入实际发送链，仍不能承诺外发已屏蔽。

[Windows CI #772](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52507961138) 对最新代码 `c48493838d78969abe45444caaf9696fa6b7ae93` SUCCESS。实际 [job 日志](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52507961138/job/162446158996) 290/290、全部门禁、Life52/OneBot31 parity、受控约定及 Session rebind PASS。Linux 同一代码 288/290，仅前述两项目标平台差异。T04 仍是部分完成，不以 CI 代替真实双端、T03 实机、T05 及 T13。

## 增量：QQ 原始来源与 Host claim 接线准备（未开放工具）

所有者要求先继续开发，实机复验暂缓。原 _lifeTrackUser 记录职责不变，不能作为约定写入权威。本增量在 OneBot 真实 handleInbound 的**合并之前**为明确绑定的主人私聊原始纯文本段签发仅进程内 WeakMap 来源；要求合法明确账号、实际 bot self_id、OneBot message_id、当前 accountGeneration。合并后的合成事件不继承来源；注入／回放、群聊、引用、转发、媒体、无明确 ID、字符串形式尚不能证明纯文本的消息、指令与忙时 steer/queue 均不会取得可供约定使用的来源。普通聊天本身不受这些额外条件限制。

正常最终派发时消耗一次来源引用，绑定实际 createUserMessage 的 ID、内容与 producer source；在 QQ 主人 Agent 的作用域监听 inbox/inserted、inbox/claimed，精确匹配才形成内部当前轮视图。新主人入站、不同 claim/insert、steer、turn/end 使旧视图失效。调用时还要求当前 Agent、当前账号代际、owner/admin、连接与通道绑定。没有 Host ID 或当前事实不满足，一律不可用，不回退猜测。仅短暂保留原始文本和已生成模型文本的进程内引用；无新增文件、日志、模型调用、记忆写入、工具或外发。

新增内部 captureAgreementOwnerTurn 预备入口。**真实宿主是否在 createUserMessage 时提供可用 ID、作用域事件次序、正常/中断/热重载下是否准确未验证**；不能把受控 tracker 测试称作真实 claim。当前不把该视图接进跨插件公共通道，也不注册 QQ 约定工具，不允许它修改 T04 约定。下一步独立核验实际 Host 事件/撤权/重连、接通已有主 Session 同一约定 use case，而非另存第二份。也需确认字符串格式和合并输入在真实运行占比，再考虑允许哪些可证明的来源。

开发自检：4/4 新增来源/claim 模块回归通过；修改模块语法、patch coverage 与隐私扫描通过。补丁生成带入一行上游未改的尾部空格上下文，源代码 diff check 通过。Windows 全量、npm 实际 parity、真实 Host、双渠道验收延后。原 #772 290/290 仍仅属于先前候选。T05 PR #24 同步新增版本化候选持久留存（独立开发分支，未与本增量整合）。


## 增量：Windows CI 测试夹具修复（2026-12-29）

T04 QQ 来源/claim 代码候选 `30e00937029b` 的 Windows CI #781 暴露两处测试层问题：InboundPipeline 临时沙箱漏复制 `qq-agreement-owner-turn.js`；身份边界测试仍保留旧断言，错误禁止当前配置的 Life owner 同时属于 `adminUsers`。修复分别提交为 `ef4070aa46eb` 与 `b337ec9d19ac`。只更新测试依赖与断言，运行时权限逻辑未放宽。

最新 Windows CI #782（[run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52518874620)，[job log](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52518874620/job/162482924648)）SUCCESS：离线测试、语法、patch coverage、privacy scan、Life/OneBot pinned npm overlay parity 全部通过。前次失败保留为历史证据，不覆盖删除。当前分支 head `b337ec9d19ac1cd0a3db5ed6b3b963e1b3ba3249`。

**仍未完成：** QQ 的 captureAgreementOwnerTurn 尚未接入统一 T04 ownerAgreement use case，也未注册 QQ 工具；真实 DSH Host inbox/claimed 事件、消息 ID、撤权、重连、热重载尚未实机验证。不得将 Windows CI 通过扩大解释为 T04 完成；不部署、不合并 main。


## 增量：主 Session / QQ 幂等事件命名空间（2026-12-29）

`createOwnerAgreementApplication` 根据可信 turn adapter 的 channel 生成事件键：主 Session `main:<messageId>`，QQ `qq:<messageId>`。没有 channel 字段的既有主 Session turn 仍使用 main 命名空间；模型参数不接受 channel、消息 ID 或 scope。新增回归覆盖两个渠道使用相同平台消息 ID 时，第二渠道改口不会被误判为第一次渠道的重复事件。`dsh-dafeiyu-life-overlay-sync.patch` 同步更新新文件 blob SHA 和 hunk 行数。

Windows CI #785 的测试阶段成功，但隐私扫描因 `docs/PROJECT_PROGRESS.md` 裸写 Actions run/job 数字而失败。已将这些数字改为精确 GitHub Actions URL 引用；保留失败证据，最新修订 head `b902932d1c094a5649670b074b85a79d549e9d7b` 等待新 CI。此处不将 #785 描述为代码测试失败，也不将 #782 的旧快照结果套用到新提交。


## Windows CI #786 复核（2026-12-29）

- 当前代码候选 `11e02220e5503101efb6c3280958db08c2553477` 的 Windows Node 24 CI [run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52519552149) SUCCESS；实际 [job log](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52519552149/job/162485215633) 显示语法、patch coverage、privacy scan、离线测试及 pinned upstream patch apply/parity 全部门禁通过。
- 该提交已包含主 Session / QQ 幂等事件命名空间隔离及对应回归。CI 仅验证代码/测试/发行补丁，不验证真实 Host 事件次序、QQ 约定工具注册、账号撤权/重连和双渠道端到端行为。
- T04 仍部分完成。下一步是将 QQ 精确 Host claim 视图安全接入既有 `ownerAgreement` application；需要保持同一存储事实源、同一版本围栏和同一撤权语义，不得在 QQ 侧复制第二份约定状态。真实 Host 复验暂缓，不部署、不合并 main。

## QQ ownerAgreement 工具受控接线（2026-12-29）

### 接线边界

- Life 是约定状态唯一事实源。ownerAgreementTool descriptor 与 ownerAgreement application 仍由 Life 侧持有；QQ 只通过同进程 Symbol 通道读取 descriptor 并委托执行。
- 注册位置是 owner-private Agent scope。群聊、非主人私聊和其他管理员不会获得该工具；工具执行时重新检查 Agent running、当前 session 对应的 owner-private chat、共享 channel 对象仍是当前实例。
- QQ 从该 Agent scope 的 createQQAgreementTurnTracker 取得当前 claimed-turn closure；不把模型参数、展开文本或聊天历史用作身份/消息 ID。Life bridge 再核对当前 owner ID、启用状态、owner chat 和 closure，随后调用现有 ownerAgreement adapter，继续使用同一账号 scope、版本号、幂等和撤权语义。
- 没有第二份 QQ 约定存储；没有开放发送器、搜索器或外部写入权限。工具成功只表示 Life 当前约定状态变更成功。

### 测试与发行验证

- 新增纯 qq-owner-agreement-tool descriptor builder 和 qq-owner-agreement-gate fail-closed gate，避免测试依赖 DSH Host 包。
- 回归覆盖：缺失 schema / executor 不注册；调用只传入模型意图和真实 Agent；合法主人当前 claimed turn 才能委托；错误 owner、stale turn、功能关闭、bridge closed、owner 未绑定均拒绝。
- 更新 QQ owner bridge runtime sandbox，复制新增 gate 模块。
- Windows Node 24 [CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52529956141) SUCCESS：299/299 离线测试；patch coverage/privacy/syntax 全部门禁通过；Life 2.8.7 53 文件与 OneBot 0.12.1 33 文件 pinned npm patch apply/parity 逐文件一致；agreement runtime、memory runtime、Session rebind runtime probes 通过。

### 尚未完成

- 真实 Host inbox inserted/claimed 事件的消息 ID 绑定仍需实机确认，特别是 steer、连发合并、重试、消息重放、Agent 切换和 QQ 账号重连。
- 真实 QQ ownerAgreement status/accept/revise/revoke 端到端行为、权限撤销即时生效和 Life/QQ 双渠道版本一致性仍待实机验收。
- 不将离线测试或 npm parity 当成实机验收；PR #22 保持 Draft，不部署、不合并 main。

## 增量：已有 Agent 在 Life 后启动/重载后的约定工具生命周期（2026-12-29）

- 问题：`installChannelScope` 仅在 Agent 创建时一次性读取 `_lifeOwnerBridge()` 并注册工具；若 Agent 先于 Life 创建则工具永不注册，Life 重载后旧 Agent 仍捕获旧 channel/schema，工具调用只能得到 context-unavailable 或存在旧描述被误用风险；disposer 也被丢弃，stop/chat 移除无显式释放。
- 修复：ChatBridge 维护每 Agent scope 的约定工具句柄；`syncOwnerAgreementTool` 在 scope 安装、主人私聊入站、dispatch、user/message、turn/start 重新读取当前 Life 通道与 `channel.getOwnerAgreementTool()`。同 scope 重名会抛错且 Host 无更新 API，因此通道或 schema 变化时先调用精确 disposer 再重新注册；无有效绑定或被撤权时卸下工具。`registerOwnerAgreementTool` 绑定通道+schema 快照并返回 disposer；`invokeOwnerAgreement` 核对当前通道与 live schema、owner 绑定、Agent 状态和轮次凭据，任一变化 fail-closed。
- 轮次凭据：tracker `prepare` 可选接收 `lifeCurrent`，只在被动约定 capture（`forTask=false`）时校验 Life 通道+schema 与 dispatch 时快照一致；管理员任务 capture（`forTask=true`）保持独立，不依赖 Life。旧轮次凭据跨 Life 重载/停用/撤权失效；新一轮 dispatch 重新获取当前通道。群聊、非主人私聊、其他管理员不注册也无法调用；通道 ownerId 必须等于配置的 Life owner。
- 验证：新增 `test/t04-owner-agreement-lifecycle.test.mjs` 9 项（真实 bridge/tools/turn tracker + 模拟 Host 注册表与真实共享通道/Life gate）；`check-all` 361/361（57 文件），pinned 包补丁重放与 AST 门禁通过且相对基线无结构增量。真实 DSH Host 的 tools/change、scope dispose 和真实 QQ 端到端仍未实机验证；工具表刷新发生在下一轮/入站边界，刷新前旧工具一律 fail-closed。未改 shared 通道、OneBot index.js 或 Life 持久 outbox。


## 增量：真实 DSH 宿主实机验收（2026-12-30）

- 环境：本机已安装的 DSH Desktop `0.3.0-rc.5` 运行时与自带 Node `v24.22.3`；被测包由 pinned `dsh-onebot-qq@0.12.1` 经三层发行补丁重放生成，未使用生产 profile 内的旧插件，也未修改生产 profile、真实 QQ 账号配置或 Life 数据。
- 新增 `scripts/verify-t04-owner-agreement-host.mjs`：在真实 Cordis `Context`、`SystemPrompt`、`ToolsService`、原生工具注册表与 `createScope` 中执行 `ChatBridge.installChannelScope` 与 `ctx.tools.execute`，Life 侧使用真实冻结共享通道、真实 `createQQOwnerAgreementGate` 与真实 `ownerAgreementTool` schema 对象；真实 `dsh-llm` 的 `createUserMessage` 产物驱动 inbox 事件。
- 真实宿主 6/6 通过：Agent 先于 Life 启动后下一轮注册并按 Life schema 执行、管理员任务凭据独立、群/其他管理员/他人 owner 通道不注册且调用 `UNKNOWN_TOOL`；Life 重载改 schema 后旧证明失效、旧工具调用 0 次到达新 Life、下一轮先卸后装并命中新 schema；同轮重载且 schema 不变仍因 channel 身份变化重挂；管理员撤权即时 fail-closed 并在对账时卸载；真实 `scope.dispose()` 移除注册并使证明失效；`bridge.stop()` 精确释放且不误删/不重挂。
- 同期真实宿主回归全部通过：`verify-qq-tool-guard-host.mjs`、`verify-task-guard-host.mjs`、`verify-task-agent-host.mjs`（均用 DSH 自带 Node 24 运行）。
- 本轮补充：`_ownerAgreementBinding` 增加配置 owner 仍在 `adminUsers` 与通道 ownerId 匹配校验（撤权/他人通道即卸载）；`installChannelScope` 在真实作用域注册清理 effect（scope 释放时清空 tracker 并释放约定工具）。已重新生成 `patches/dsh-onebot-qq-final-sync.patch`。
- 门禁：`check-all` 361/361（57 文件）；`XIAOMAN_AST_AUDIT=1` 的 `verify-patch-apply` 两包逐字节一致，AST 439/1106/666/0/4/3、分类 23/416 与基线相同。
- 仍未完成：真实 QQ 端到端（需部署本分支到运行 profile）与真实模型调用未执行；详见 `docs/T04_REAL_HOST_ACCEPTANCE_20261230.md`。

### 2026-12-30 独立审查与整合说明

- 核对独立分支 `ffa59ef661033e61be8a9b5ea5101e395fa29c78` 的三提交、工具注册/释放、live channel/schema 检查及管理员任务凭据独立性。候选报告包含真实 DSH runtime 独立探针 6/6（Life 应用结果为桩，非完整真实 Life 持久化），另有冷重启后生产 QQ status/accept 和真实落账的实施者记录；本轮未亲自重跑真实环境。冷重启后的真实 QQ 成功不单独证明热重载期间同一 Agent 无中断复用；真实端到端 revise/revoke、跨重启保留、受影响全链路仍待证。T04 生命周期候选代码进入集成，T04 整体及 T07 尚不放行。
- 以最新集成版本为基准只采用 T04 三个业务模块的发行补丁段，保留已通过 CI 的其他段及 T01 prompt-paths/分类工作，不用旧分支整包覆盖。完整 Windows CI 待证。
- 生产切换由实施者报告，非本轮验收执行/授权；报告中按 `adminUsers` 首项设置 `lifeOwnerQQ` 不能证明该身份是项目主人，需所有者核对并按明确授权决定恢复或保留。不能据此认定生产放行，不能再自动更改配置或发送真实消息。生产原始证据及备份留本地，不在仓库保存实际路径/标识。热重载后 OneBot 不重连作为 T13 缺陷；staging 最终补丁覆盖问题待独立修复。

- [Windows CI #949](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52567254572)（`4872835ce04166f49609bf0c894b6beacef98419`）SUCCESS：373/373（58 文件）；Life 54、OneBot 36 发行一致；AST 440/1107/666/0/4/2，分类 132/308/0，禁止边和扩张循环为空。独立离线/发行验收通过，已保留 T01 修复。真实 Host/QQ 结论以实际被测版本及原报告环境为限，非本次 CI 证据。
