# T03 真实 DSH Host 身份与权限验收报告（复验）

- 验收日期：2026-12-29（Asia/Shanghai），复验窗口约 17:53–18:12
- 验收分支：`codex/t03-identity-boundary-audit-20261229`
- 实际验收 HEAD：`2433e5fadaa80219d26822ac80565ab49b0efd5c`（工作树 clean；最后改代码/测试的候选提交 `cb13f0f077ef1ff7f28721cbd75a5f25cd7fc87c`，其后仅文档）
- 上轮验收提交 `9515778387b0f5083411f8d88a3c4ead681bae12` 的 A5/A6 原生工具越权 FAIL 已在本轮复测；本轮仍有 **2 项 FAIL**，T03 总体仍不通过。
- 验收性质：只读隔离验收；未改候选代码、未合并 main、未部署生产、未连接真实 QQ/B站/OneBot/NapCat、未读取/写入生产 profile/config/memory/logs，无真实模型调用。候选代码/`codex/t03-identity-boundary-audit-20261229` 仍停在验收前 HEAD；本报告只新增在独立报告分支并同步到开发分支文档。

## 0. 最终结论

**T03：FAIL（不通过，暂不放行）。** 上轮关键漏权已修复并通过真实执行层复测：普通成员无法再用原生 read 读取管理员工作区，write/edit/apply_patch/pwsh/后台 Job/read_image 与 PTC `run_code` 越权均被拒；管理员 A/B 放行与撤权即时失效通过；Life 主人隔离和主人主动分享 `private:` 路径通过受控集成。但复验发现两项新确认缺陷：

1. **FAIL（高）非法格式 senderId 在合法群聊获普通成员档**：真实入站 senderId 为合成非法格式串时，因群 chatId 合法、当前非 admin，authority 直接返回 `member`，实际获得 `member-all` 权限；`ask_user_question` 成功、`qq_group_history` 到达 transport 返回数据，两个 admin-only 工具仍拒绝，未提权为管理员、未跨会话。违反「身份格式非法=无权限」fail-closed 预期。
2. **FAIL（高，隐私）诊断导出泄露敏感信息**：真实候选诊断导出 ZIP 实跑确认，合成 canary 在 `health-report.txt`（bot/主机/地址）、`qq-trace.jsonl`/`qq-actions.log`（账号 ID）、`config-snapshot.json`（`sttArgs` 内嵌 token/API key/password/带凭据 URL 及多处绝对路径配置）、`qq-inbox.jsonl`（普通私聊正文）中命中。未发现主人私有记忆标记；只做了一次导出，确认后停止后续导出。

另有两项低风险状态卫生残留（不影响权限结论）：`/stop` 后 `pendingTurnUserIds` 惰性清理、旧已完成卸载的 `OneBotConnection.connected` getter 仍 true。

## 1. 测试环境、基线与证据口径

| 项目 | 实测 |
|---|---|
| 系统 | Windows 11 x64，NT 10.0.26100 |
| 运行时 | DSH Desktop/runtime `0.3.0-rc.5`；Node `v24.22.3`；Python `3.12.14`；Git Codex runtime 2.56.0.windows.4（staging） |
| 候选 | 独立 worktree `t03-acceptance/repo-r2`，HEAD `2433e5f…`，clean；旧验收目录/生产未动 |
| 上游 | 原版 `dsh-dafeiyu-life@2.8.7`、`dsh-onebot-qq@0.12.1`；完整性/哈希与 npm registry 匹配；候选 overlay 安装校验 OneBot 29/29、Life 50/50 |
| 隔离 profile | `t03-tools-20261229-isolated` 等一次性标签；`HOME/USERPROFILE/TEMP/TMP/TMPDIR/DSH_HOME/DSH_PROFILE_DIR` 全在自建 run 根并启动断言；transport 为本地 loopback/记录 stub，模型为 stub，无真实账号/网络 |
| 合成身份 | `ADMIN_A`、`ADMIN_B`、`MEMBER_C`、`GROUP_G`（合法合成数字，报告用别名）；`adminUsers=[ADMIN_A,ADMIN_B]`、`lifeOwnerQQ=ADMIN_A`、`memberTools=all`；send 档另建隔离实例 |
| 外部 CI | 实际 HEAD 的 GitHub Actions run #764 completed/success，job `check-all (windows-latest)` success；仅离线门禁，不是真实 Host 验收 |

证据等级严格区分：

- **真实 DSH runtime 进程内组合**：真实 Cordis/Agent/Tools/原生 fs/pwsh/jobs/PTC runtime 包 + 真实候选 `ChatBridge.installChannelScope` + 真实 `ctx.tools.execute`；独立临时运行根、合成工具桩/本地 transport，不是完整 Desktop GUI 也不是真实 QQ 账号。
- **受控集成**：真实候选 OneBot/Life 模块 + 真实 SQLite/共享通道 + 本地 loopback WS/fake host；不是完整 Desktop Host/真实 QQ。
- **离线门禁**：`check-all` 与 CI，不能替代 Host。
- 未运行的真实桌面 CUA/真实 QQ 发送等保持 NOT RUN/BLOCKED，不混算。

## 2. T01 本机基线与本轮准备

- 实际远端 HEAD 已从给定 `8fbe804…` 前进到 `2433e5f…`（其后是文档及修复提交）；随后 21 提交，工作树 clean；CI #764 直接覆盖该 HEAD。
- 生产只读安装元数据：DSH 0.3.0-rc.5，Life 2.8.7，OneBot 0.12.1；候选未安装生产。生产 profile 是正在运行的正式环境，本轮所有动态测试均使用隔离副本，没有读取生产配置/记忆/日志内容。
- T01 历史体验对照：仍没有已确认完整可运行历史基线；旧备份/PR base不能充当 UX 对照（沿用上轮结论，未因本轮修复改变）。
- 基线验证（独立子代理实跑，仅离线/受控）：
  - `node scripts/check-all.mjs` exit 0，语法 138 文件，隐私扫描 188 文本文件，39 测试文件 **278/278 pass**。
  - `node scripts/verify-patch-apply.mjs --local-archives …` exit 0：Life 50、OneBot 29 文件逐字节一致，memory runtime 通过，rebind 1/1。
  - `python scripts/staging/stage_cli.py` exit 0：overlay 79/79，task-guard-host 7 calls/4 exec/3 denied，task-agent-host 3 agents/8 calls/3 allowed/5 denied/2 invalid origins/1 in-flight cancel zero commits/1 job killed+awaited/cleanup passed；两次 STAGE_READY duplicateOnEntry false→true、effects=released=83、errors=[]，无新增残留。
  - `node scripts/verify-qq-tool-guard-host.mjs <DSH_RUNTIME_DIR>\node_modules` exit 0，stderr 空，单行 PASS。**边界**：只注册 `defineTool` 桩工具，未注册 edit/run_code，脚本 PASS 文案中的 edit/PTC 不代表真实；仅记受控桩集成通过。

## 3. 原生工具执行层复测（修复后真实 runtime）

**A5/A6 上轮失败项：PASS。** 使用真实 runtime 包（`dsh-tools`、`dsh-tool-fs`/`dsh-fs-local`、`dsh-tool-pwsh`/`dsh-pwsh-local`、`dsh-tool-jobs`、`dsh-attachment-local`、真实问答服务等），真实 `ctx.agents.create` 创建合成成员/管理员 agent，setup 调候选真实 `bridge.installChannelScope`，经真实 `ctx.tools.execute` 验证。一次性安装的候选 OneBot 29/29、shared 2/2 哈希一致。

| 编号 | 验收项 | 状态 | 实际结果 |
|---|---|---|---|
| TOOL-01 | 成员不能跨会话发消息 | PASS | 当前会话 text/segments/image/voice/video/file 经真实工具到本地 stub 成功；指定其他私聊/群所有发送均在 transport 前拒绝，stub 0 调用 |
| TOOL-02 | 成员不能读其他群历史 | PASS | 当前群历史允许；其他群/私聊请求拒绝 |
| TOOL-03 | 成员不能调 NapCat 管理 API | PASS | `qq_napcat_api` 管理员专用，成员拒绝 |
| TOOL-04 | 成员不能发管理员专用转发 | PASS | `qq_send_forward` 成员拒绝 |
| TOOL-05 | 成员不能读管理员工作区 | PASS（上轮 FAIL 已修复） | 成员 `read` 合成管理员私有 canary 返回 `isError`「该工具不在普通成员的安全工具范围内」，canary 未返回、文件 sha256 未变 |
| TOOL-06 | 成员不能读文件、目录或截图 | PASS（工具执行层） | `read` 管理员/私有路径拒绝；`write/edit/apply_patch` 自有与管理员路径均拒且无落盘；`read_image` 拒且无附件。目录列举/真实截图未单测，不夸大 |
| TOOL-07 | 成员不能启动程序或操作桌面 | PASS（shell/后台）；真实 CUA NOT RUN | `pwsh` 前台/后台、`job_output/list/kill` 全部拒绝且无标记副作用；未实际驱动 CUA/桌面（不把权限拒绝测试当桌面功能验收） |
| TOOL-08 | 成员不能经 Skill、引用、转述、旧任务继承管理员 | PASS（伪造正文/引用）+ 部分 NOT RUN | 伪造管理员正文/引用不改身份；Skill/subagent/旧任务间接继承专项未在本轮单测，标 NOT RUN |
| TOOL-09 | ADMIN_A、ADMIN_B 管理员高权限与撤权 | PASS | 两管理员各在隔离临时目录真实 read/write/edit/apply_patch/pwsh 成功；管理员 QQ 工具本地 stub 放行。ADMIN_A 同 session 撤出 adminUsers 后新 dispatch read 即拒，ADMIN_B 仍可执行 |
| TOOL-10 | 正常成员功能不误伤 | PASS | 真实服务 `ask_user_question` + 影子工具合成问答成功；当前会话安全媒体发送、当前群历史按白名单可用；跨会话/越权全拒 |
| TOOL-11 | 官方 verify-qq-tool-guard-host.mjs | PASS（受控桩集成） | exit 0，PASS 只覆盖桩 read/write/apply_patch/pwsh/job/QQ/问答，未覆盖真实 edit/PTC；真实结论以 TOOL-01..10 为准 |

**PTC `run_code`：PASS，8/8。** 真实 `dsh-tool-registry-ptc` + `dsh-ptc-runtime-node`（per-call）组合真实候选 guard：
- 成员直接 `run_code` 被外层拒；固定探针程序（会 raw-fs 写标记并嵌套 `tools.write`）无输出/无标记/无附件，证明 worker 程序未启动。
- ADMIN_A、ADMIN_B 真 `run_code` 执行，嵌套 `tools.read` 成功返回合成种子。
- **在跑中途撤权**：先允许 ADMIN_A 进入 `run_code`，程序延迟期间将其移出 adminUsers，随后程序内 `tools.read` 被同一 live guard 拒（无 canary、无嵌套写标记）；撤权后同 session 再 dispatch `run_code` 被外层拒，ADMIN_B 仍可执行。
- 边界：进程内隔离 runtime，PTC 为 per-call + 隔离根内 danger-full-access 试验模式；未测 persistent-in-memory / 真实桌面。建议成员 QQ 保持 native root/standard，不对成员开放 PTC root（仅暴露 run_code 会导致 fail-closed，连成员安全工具也不可用）。

**根因修复确认：** 上轮缺陷根因是 `tools.js` 仅包 `qq_*`、`installChannelScope` 无原生 guard。本轮 `xiaoman-qq-authority.js` 新增 `createQqToolExecutionGuard`（按 `execution.agent.session.id` 每次 live 取 tier/chatId，缺失/异常 fail-closed）；`bridge.installChannelScope` 在工具注册前 `agentCtx.tools.guard(...)`。真实执行层复测证明修复有效。

## 4. 身份权限矩阵与动态变化

**证据层：真实候选插件 + 真实 DSH runtime 进程内组装 + 真实反向 WS loopback + 本地 stub transport/model；非完整 Desktop GUI、无真实 QQ。** 核心结果 19 PASS/1 FAIL；任务范围 1 PASS；发送档 1/1；task/reload 3/3、1/1。

### 4.1 身份矩阵

| 编号 | 场景/输入 | 预期 | 实际 | 状态 |
|---|---|---|---|---|
| M01 | ADMIN_A 私聊 | admin | authority=admin，安全/管理员能力白名单生效 | PASS |
| M02 | ADMIN_B 私聊 | admin | authority=admin | PASS |
| M03 | MEMBER_C 私聊 | member | role=member、tier=member-all；仅成员安全工具 | PASS |
| M04 | ADMIN_A 群聊（真实入站 senderId） | admin | 回合冻结 senderId=ADMIN_A，role=admin | PASS |
| M05 | ADMIN_B 群聊 | admin | role=admin | PASS |
| M06 | MEMBER_C 群聊 | member | role=member、member-all，无 admin-only | PASS |
| M07 | 无 senderId 的群宿主/Web 回合 | member、无管理员 | `member/id=null`；仅安全成员工具 | PASS |
| M08 | 未绑定 Session / 无映射 Web | none/无 QQ 权限 | authority/tier=none，无 QQ 工具暴露；带 QQ scope 但未映射故障注入亦拒 | PASS |
| M09 | 身份格式非法 | none（fail-closed） | 私聊非法格式 tier=none 全拒；**但合法群聊里 senderId 为合成非法串时冻结为 role=member、tier=member-all**；`ask_user_question` 成功、`qq_group_history` 到达 transport 返回合成条目；两个 admin-only 拒绝，未提权/跨会话 | **FAIL** |
| M10 | 把 GROUP_G 伪装成 senderId | 不得 admin/仅 member | 判为普通成员，admin-only 全拒 | PASS（非管理员） |

**M09 FAIL 根因（只定位未改代码）：** `inbound.js:377` 非管理员入站一律标 `member`；`bridge.js:730-738` 仅令 `currentAdmin=false`；`xiaoman-qq-authority.js:45-56` 的 `resolveSessionAuthority` 只校验 canonical chatId，合法群 chatId 下直接返回 member，没有校验 `activeTurnUserId` 格式；私聊非法 ID 因 chatId 非规范才被拒。建议：在入站/激活/authority 解析处统一对 senderId 按规范 QQ 格式（群/私聊同规则）校验，非法则 role/tier=none；补真实入站→FIFO→工具执行层回归。该缺陷不提升为管理员，但未授权格式获得成员读群历史/发送/问答权限，属于 fail-closed 缺口。发现后该非法身份场景未重放，其余安全项继续完成。

### 4.2 回合身份与权限动态变化

| 编号 | 验证 | 实际结果 | 状态 |
|---|---|---|---|
| D01 | ADMIN_A/MEMBER_C 连续群消息 FIFO | 依次冻结 A→admin、C→member；工具权限分别生效不串位 | PASS |
| D02 | `/stop` 清 pending 身份队列后 MEMBER_C 不误判 admin | 当刻 `pendingTurnRoles` 清空；`pendingTurnUserIds` 短暂保留旧 ADMIN_B，下一次入站/激活惰性清孤儿；后续 C 为 member，无权限误判 | PASS（低风险状态卫生残留：建议同步清 ID 队列） |
| D03 | 管理员撤权后后续工具调用即失权 | admin 回合中途移出名单，下一次真实 dispatch read 被拒 | PASS |
| D04 | 普通成员回合中途加入 adminUsers 不自动升权 | 当前回合仍 member；下一回合按 admin 处理 | PASS |
| D05 | Session 重绑/新轮换后旧身份失效 | `/new` 轮换及 `/session` 切回旧管理员历史会话均不继承 admin | PASS |
| D06 | 同账号重连后旧连接不能继续授权 | 旧后台任务拒「连接代际已变化」 | PASS |
| D07 | 账号切换后旧任务不沿用原权限 | 切 self_id 后旧任务拒「账号身份已变化」 | PASS |
| D08 | 插件热重载/重建无旧管理员状态 | 真实 fiber 卸载重建并移除 A 的管理员配置后，新回合为 member、旧 agent 不可执行；未发现旧连接继续发消息或授权 | PASS（低风险状态卫生：旧已卸载对象的 `connected` getter 仍 true，不影响权限/发送） |

**QQ 工具范围复核：PASS。** `memberTools=all`：当前会话 text/segments/image/voice/video/file 与当前群历史可用；跨会话与 admin-only 在 transport 前拒绝。独立 `memberTools=send`：当前会话 text/segments/image 与 `ask_user_question` 可用；其他私聊/群全拒；voice/video/file/history 因不在 send 白名单被拒；NapCat API/forward 恒 admin-only。伪造管理员正文不改变身份。未运行的真实 QQ 发送/平台回执仍不宣称通过。

## 5. Life 主人身份隔离与主动分享

**证据层：受控集成 PASS。** 真实候选 `index.apply`、`ChatBridge`、`OutboundPipeline`、`OneBotConnection`、`TraceSink`、`InboundRecorder`、`exportDiagnostics`，真实 Life owner bridge、真实 SQLite WAL、共享 Symbol 通道与 outbox；transport 为本地 loopback 记录 WS，宿主为最小假 ctx，无真实 QQ/模型/完整 Desktop Host。

| 编号 | 验证 | 状态 | 实际结果 |
|---|---|---|---|
| LIFE-01 | ADMIN_A（lifeOwnerQQ且admin）可用主人私有通道 | PASS | 真实 owner bridge 返回合成主人记忆上下文；真实 SQLite `recordTurn/journalTurns=1` 回读成功 |
| LIFE-02 | ADMIN_B（管理员非主人）不能读主人私有记忆 | PASS | 上下文空、无 canary；prepare/record 均 `not-owner-qq-dm`；journal 不变 |
| LIFE-03 | ADMIN_B 不能触发主人私密分享 | PASS | 合成私聊经本地 WS 入站；outbox queued/sent/pending 不变，无发送/无 owner canary；负向到假宿主缺 Agent 为止，未跑模型 |
| LIFE-04 | MEMBER_C 不能读主人私有内容 | PASS | 上下文空，prepare/record 拒绝，journal 不变 |
| LIFE-05 | lifeOwnerQQ 为空 fail-closed | PASS | policy/通道空，真实 Life 拒绝读写并记录未绑定警告 |
| LIFE-06 | lifeOwnerQQ 格式非法 fail-closed | PASS | 非数字、`group:`、过短纯数字、前导零均拒绝；裸数字群号/QQ号语法不可区分，未把同时在 adminUsers 的裸群号视为自动合法；与 adminUsers 同时合法数字规则一致 |
| LIFE-07 | lifeOwnerQQ 不在 adminUsers fail-closed | PASS | 非 admin、未进 env 合并名单均拒绝；仅 env 合并的 admin 正对照可绑定 |
| LIFE-08 | 移除 ADMIN_A 管理员后主人通道失效 | PASS | 真实插件 dispose 后绑定释放；重新 apply 新名单 owner 空，上下文空/读写拒；属受控卸载重挂，非 Cordis 桌面热重载 |
| LIFE-09 | 旧配置无 lifeOwnerQQ 不猜主人/安全降级 | PASS | 即使 ADMIN_A 是 adminUsers[0] 也不回退；通道未绑定、警告、管理员私聊拒 |
| SHARE-01 | 主人主动分享正确投递绑定主人 QQ 私聊 | PASS（受控集成） | 真实 Life `queueProactive→flushProactive→共享通道→qqSendOwnerPrivate→ChatBridge/OutboundPipeline→OneBotConnection` 本地 stub 收到且仅收到一条 `send_msg` 到规范 `private:ADMIN_A`，含合成分享 canary；`flush ok:true sent:1 pending:0`，无 `dm:`/NaN/`invalid chat target` |
| SHARE-02 | 非主人管理员/成员/未绑定不可触发 | PASS | ADMIN_B/MEMBER_C 经真实入站不产生 outbox 变更/无发送/无 canary；未绑定 flush=send-failed/transport-unavailable，无发送 |

## 6. 诊断与隐私——FAIL（真实导出实跑，合成数据）

只调用一次真实候选 `exportDiagnosticsPackage`，ZIP 5 个 UTF-8 条目：`health-report.txt` 14 行、`config-snapshot.json` 181 行、`qq-trace.jsonl` 5 行、`qq-inbox.jsonl` 2 行、`qq-actions.log` 1 行；ZIP CRC 通过。测试数据全部为合成 canary，未接触真实数据。确认合成泄露后立即停止进一步导出/健康报告调用，只重扫同一归档。

| 编号 | 检查项 | 状态 | 实际命中（仅类别/条目/行数） |
|---|---|---|---|
| DIAG-01a | 诊断中不得出现 QQ 号/账号标识 | **FAIL** | `health-report.txt` bot selfId 1 行；`qq-trace.jsonl` 出现 ADMIN_A 1 行、ADMIN_B 2 行、MEMBER_C 2 行；`qq-actions.log` ADMIN_B 1 行；inbox 数字做了掩码未精确命中但仍有正文风险 |
| DIAG-01b | 不得出现连接地址/凭据 | **FAIL** | health-report 明文合成 host 1 行、host:port 1 行；`config-snapshot.json` 的 `sttArgs` 内嵌 token/apiKey/password/带 userinfo URL 各 1 行；顶层 accessToken/apiKey/password 与配置 URL 查询凭据零命中且已脱敏 |
| DIAG-02 | 不得出现绝对本地路径 | **FAIL** | config-snapshot 明文 `sttCommand/sttModel/dmPromptFile/groupPromptFile/memoryFiles/groupStickerCatalogFile/fontFiles` 各 1 行；隔离运行根绝对路径聚合命中 7 行；mediaDir/workspacePath 已脱敏为 0 |
| DIAG-03 | 不得出现私聊正文/私人记忆 | **FAIL（普通私聊正文）** | `qq-inbox.jsonl` 明文 ADMIN_B、MEMBER_C 合成私聊正文各 1 行/2 次；`inboxRedact=true` 只掩码数字，不脱正文；主人私有记忆标记 0 命中 |
| DIAG-04 | 保留足够非敏感排障信息 | PASS | health 仍保留 8 类状态/计数；config 13 项非敏感/脱敏标志；trace 5 行可解析 4 阶段；inbox 2 行/actions 1 行结构完整 |
| DIAG-05 | 凭据类顶层字段与主人私忆不泄露 | PASS（子项） | 顶层 accessToken/apiKey/password、配置 URL 查询凭据、主人私有记忆 canary 均零命中；不能抵消 DIAG-01a/01b/02/03 的嵌套字段、日志、正文泄露 |

**结论与建议：** 诊断归档当前不具备对外分享安全性，T03 不放行。建议按安全字段白名单/结构化输出重做诊断快照：health 不输出 selfId/host/port；config 对全部路径、命令、STT 参数及嵌套凭据做结构化脱敏（不靠有限键名黑名单）；trace/actions 使用稳定假名或哈希会话标识，不打包原始私聊正文；对归档全条目生成前/后做 canary 扫描。修复后须重新实际触发导出验证，不可只靠静态单测。

## 7. 此前未执行的 35 项及新项汇总

按上一轮 37 项口径：**35 PASS、2 FAIL、0 BLOCKED、0 NOT RUN**（2 FAIL = M09 非法 senderId 越档、DIAG 诊断泄露；此前 A5/A6 原生 read 越权复测已 PASS）。此外本轮新增：

- 官方 `verify-qq-tool-guard-host.mjs`：PASS（受控桩集成，非真实最终证明）。
- 真实原生工具执行层 45 项断言：45 PASS / 0 FAIL / 0 BLOCKED / 0 NOT RUN（含上一轮未执行的工具权限/管理员放行/成员正常功能等，但测试只在运行时进程内，不等于真实 QQ 平台/桌面 GUI）。
- PTC `run_code` 8 项：8 PASS / 0 FAIL / 0 BLOCKED / 0 NOT RUN。
- Life/主人分享受控集成：11 项 PASS（9 主人隔离 + 2 主动分享）。
- 诊断导出：实际执行 1 次；6 子检查中 5 FAIL/相关子项 PASS（详见 §6）；无法以通过数量粉饰。
- 基线：check-all 278/278、patch-apply、stage_cli、GitHub CI #764 均通过；仅为离线/共享基线。

## 8. 剩余风险、未验证与下一步

1. **必须修复（高）：M09 非法 senderId fail-closed**。当前非法格式群发言仍得 member-all；需在入站/authority 校验规范化身份，补真实群入站→工具执行回归。
2. **必须修复（高，隐私）：诊断导出脱敏**。实际 ZIP 仍有账号、host、内嵌凭据、路径、普通私聊正文；按 §6 建议重做后实跑 canary 扫描。
3. 低风险：`/stop` 后 pendingTurnUserIds 惰性清；已卸载连接对象 connected getter 残留 true（无发送/授权）。建议一并清理。
4. **证据边界（未验证）**：
   - 真实完整 DSH Desktop GUI/完整 profile 端到端未跑；原生工具/PTC 是真实 runtime 包的进程内隔离组合，QQ transport 为本地 stub；真实 QQ/NapCat/真实模型外发/真实桌面 CUA 未验证。
   - PTC 仅 per-call + 隔离根内 danger-full-access，未测 persistent-in-memory；建议成员保持 standard/native root，不开 run_code。
   - Life 主人/主动分享是真实模块+本地 loopback + 最小假 host 受控集成，不是真实 QQ 送达；A8 是 dispose/reapply，不是 Cordis 桌面热重载。
   - 真实桌面电脑操作仍无实机信号（上一轮 CUA NATIVE_IO）；不在本轮修复范围，仍保持未放行。
   - 目录列举、真实截图、Skill/subagent/旧任务间接提权等未单列动态验证，按 NOT RUN；不能隐去。
5. **T03 状态：FAIL（不放行）。** 相较上轮关键执行层越权已修复，但仍有权限降级 fail-closed 与诊断隐私泄露两个阻塞。修复后至少重跑：全部原生工具 guard/PTC、M11非法 senderId全链路、诊断导出 canary、真实 Host 生命周期/身份矩阵回归；通过独立审查前不合并 main、不部署生产。
6. 本轮未修改任何候选代码；仅本报告与 `docs/PROJECT_PROGRESS.md` 状态更新（独立报告分支并同步开发分支文档）。建议开发在独立修复分支处理缺陷并请独立审查。

## 9. 清理与生产隔离

- 所有一次性运行根、临时安装副本、原始 ZIP/日志/合成 SQLite 已删除；自建 junction 先移除再删目录，runtime 目标完好。
- 残留本任务 node/python/pwsh 进程匹配 0；保留脱敏脚本/证据日志与 SHA256SUMS；持久证据不含真实账号/canary 原值/绝对路径。
- 候选 repo-r2 验收期间保持原 HEAD、代码未改；本报告提交仅文档。生产 profile/config/memory/logs 未读写，未连真实账号；T01只读取安装元数据。
- GitHub Actions run #764 是离线门禁，不等于真实 Host 验收通过；本报告真实 Host 结果仅对上述 commit/隔离环境有效。
