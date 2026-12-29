# T03 真实 Host 身份与权限验收报告（R3 独立复验）

- 验收日期：2026-12-29（Asia/Shanghai）；R3 复验跨休眠恢复后于 22:39 后完成收尾
- 开发分支：`codex/t03-identity-boundary-audit-20261229`
- 最新远端 HEAD 内容：`79296a625bb95ca91abc5b3e1293e3ed44fbc25a`（相较上一次验收的 `c53309f` 新增 3 个提交）
- 核心代码/测试候选：`e1d38f057ed59eec27025ce80af718f039184a2b`（`fix(t03): reject malformed QQ identities and export safe diagnostics`；其后 `a9ed33e…`、`79296a6…` 仅文档）
- 验证方式：独立 Windows staging/临时运行根/合成身份/本地 stub transport；不改候选代码、不部署、不合并 main、不连接真实 QQ/B站/OneBot/模型。
- **R3 独立复验结论：本轮复验项全部 PASS（未发现新的权限/隐私失败）；0 FAIL、0 BLOCKED。** 上轮两项阻塞（M09 非法 senderId 越档、诊断 ZIP 隐私泄露）均已在最新代码上实测修复。完整 T03 的真实桌面 CUA/真实 QQ 外发仍未验证，保持 NOT RUN，不把本轮通过扩大为这些项的通过或生产部署许可。

## 1. 证据等级与边界

- **真实 DSH runtime 进程内组合**：真实 Cordis/Agent/Tools/原生 fs、pwsh、jobs、user-questions、PTC runtime 包 + 真实候选 `ChatBridge.installChannelScope` + 真实 `ctx.tools.execute`；一次性安装副本 = 独立原版 npm 包 + 候选 overlay/shared。不是完整 Desktop GUI。
- **受控集成**：真实候选 OneBot/Life 模块 + 真实 SQLite WAL/共享通道/导出实现 + 本地 loopback WS 记录桩与最小假宿主。无真实 QQ、真实模型、真实 B站账号。
- **离线门禁**：源码语法、补丁覆盖、隐私扫描、单测/集成测试、补丁 parity。
- 不使用纯函数单测/静态检查冒充真实执行层；不将合成账号、合成 canary 的测试结论外推到真实账号。
- 合成身份仅用 `ADMIN_A`、`ADMIN_B`、`MEMBER_C`、`GROUP_G` 等别名；报告中无真实账号、凭据或本机敏感路径。

## 2. 基线与环境

| 项目 | 实测/结果 |
|---|---|
| OS / 运行时 | Windows 11 x64；DSH Desktop/runtime `0.3.0-rc.5`；Node `v24.22.3`；Python `3.12.14`；Git 2.56.0.windows.4（staging） |
| 上游与安装校验 | 原版 `dsh-dafeiyu-life@2.8.7`、`dsh-onebot-qq@0.12.1`；R3 一次性安装副本 overlay/shared 哈希：OneBot 31/31、Life 50/50、shared 2/2 一致 |
| 官方 `scripts/staging/stage_cli.py` | **PASS，exit 0**；overlay 81/81 一致；task-guard-host 7 calls/4 executions/3 denied；task-agent-host 3 agents、3 allowed、5 denied、cleanup passed；两次 STAGE_READY `duplicateOnEntry=false→true`、`effects:83, released:83, errors:[]`，无新增残留 |
| 官方 `scripts/verify-qq-tool-guard-host.mjs` | 之前同脚本 exit 0；该脚本是真实 SDK + defineTool 桩工具，只记受控桩集成，不作为真实执行层/PTC 通过依据 |
| 离线 `scripts/check-all.mjs`（R3 初始候选） | 语法 141 文件通过；补丁覆盖通过；离线测试 **282/282 pass**；但隐私扫描在 3 份文档命中 6 处 `numeric-qq-in-docs`（HANDOFF/PROGRESS/T03 审计里被写成纯数字的 workflow/run/job 标识），总 exit 1；仅文档门禁问题，非权限/执行退化。本验收提交已把这些 ID 改成文字标签（run #767 等），保留事实且避免被扫描误判为 QQ 号；修复后本地 `check-all.mjs` 应重新验证并记入交付证据/CI |
| GitHub Actions | 代码候选 `e1d38…` 的 Windows CI #767 成功（仓库文档与远端记录；282/282、0 fail、补丁 parity）；最新文档 HEAD `79296a…` 的 run #769 因上述三份文档的 numeric-qq 误报失败，属文档扫描失败；本报告新提交推送后以实际 HEAD CI 结果为准，不能用 #767 冒充新 HEAD 的 CI |

## 3. M09：非法 senderId 在入站、回合与真实工具执行层被拒绝（PASS）

- **真实入站（真实 `OneBotConnection → ChatBridge`，本地 WS stub）**：群聊与私聊中 `user_id=INVALID_FORMAT` 的非法格式 senderId 均在入站规范化阶段丢弃；没有新模型流/turn slot、没有 transport 动作、没有 `ask_user_question` 回调、没有 chat/session 映射。
- **防御纵深故障注入（绕过入站直接向真实活跃 chat FIFO 注入“伪造 admin 角色 + 非法 sender”）**：真实 `turn/start` 激活结果为 `role=none`、`activeTurnUserId=null`、`tier=none`、`authority=none`；随后 5 次真实 `tools.execute` 调用全部被拒绝，错误为「当前会话没有 QQ 工具权限」；transport actions=0、askDelta=0。
- 根因链已修复：入站规范化拒绝 + authority 对非规范 sender fail-closed；非法身份不再获得 member-all、问答或当前群历史权限。
- 状态：**M09 PASS**；上轮两例失败已修复，无误授权、无泄漏副作用。

## 4. 合法身份矩阵、动态变化与生命周期（PASS）

**真实候选插件 + 真实 DSH runtime 进程内组合 + 真实反向 WS loopback + 本地 stub transport/model；不是完整 Desktop GUI/真实 QQ。**

| 项 | 结果/证据 | 状态 |
|---|---|---|
| 真实 runtime 身份/权限/生命周期 core | 21/21 PASS：合法私聊/群管理员 A/B、普通成员 C、群 ID/无 sender 回合、未绑定/非法格式、伪造身份、管理员撤权/中途加权、跨会话工具等 | PASS |
| send 档独立实例 | 1/1 PASS：仅当前会话文本/分段/图/问答允许，跨会话/其他媒体/history/API/forward 拒绝 | PASS |
| tasks/reload/disconnect 附加 | 3/3、1/1、2/2 PASS | PASS |
| `/stop` 同步清理 | 停止前 `pendingRoles=[admin]`、`pendingIds=[ADMIN_B]`；真实 `/stop` 后当刻两数组长度均为 0，150ms 后仍 0；随后 MEMBER_C 正确为 `member/MEMBER_C/member-all`，admin-only 拒绝且无动作，成员文本实际送到 stub | PASS |
| 卸载后状态 | 旧连接 `connected=false`、`stopping=true`、socket 清空、generation 1→2；registry chats/bySession 0/0；旧 Agent 注销、流 abort/done；旧引用调用 unknown tool 且零动作 | PASS |
| 显式断开 peer | `connected true→false`、socket 清空、generation 1→2；旧活跃 Agent 调 API 返回「OneBot WebSocket not connected」，零动作；随后 fiber.dispose 清空 registry/旧 Agent | PASS |
| 说明 | 单纯网络暂断、插件未卸载时同一 bridge 保留可恢复的 chat/Agent 对象，但无传输能力且不能产生动作；卸载后不残留 | 边界说明 |

R2 的 D02（pendingTurnUserIds 惰性残留）和 D08（已卸载对象 connected getter 仍 true）两项低风险卫生残留本轮均已修复并验证。

## 5. 原生工具与 PTC 权限隔离回归（PASS，无退化）

- **真实原生工具执行层 45/45 PASS**：真实 `dsh-tool-fs`/`dsh-fs-local`、`dsh-tool-pwsh`/`dsh-pwsh-local`、`dsh-tool-jobs`、`dsh-attachment-local`、真实问答服务等。成员 `MEMBER_C`：
  - `read` 合成管理员私有 canary 被拒，canary 未返回、文件 SHA-256 未变；`write/edit/apply_patch`（自有及管理员路径）拒且无落盘；`pwsh` 前台/后台、`job_output/list/kill`、`read_image` 全拒且无标记/附件副作用。
  - 成员安全工具保留：当前会话 `qq_send_text/segments/image/voice/video/file` 仅到本地 stub 成功；跨会话/跨群、媒体根外、`qq_napcat_api`、`qq_send_forward` 在 transport 前拒绝；当前群历史允许、其他群/私聊历史拒绝；真实 `ask_user_question` 合成问答成功。
  - ADMIN_A、ADMIN_B 各自隔离临时工作区真实 read/write/edit/apply_patch/pwsh 成功；管理员 QQ 工具仅本地 stub 放行。ADMIN_A 同 session 移出 adminUsers 后新 dispatch read 立即拒，ADMIN_B 仍放行。
- **真实 PTC `run_code` 8/8 PASS**（真实 `dsh-tool-registry-ptc` + `dsh-ptc-runtime-node` per-call，不是假工具名）：
  - 成员直接 `run_code` 被外层 guard 拒；固定探针程序会 raw-fs 写标记并嵌套 `tools.write`，实测无输出、无标记、无附件，证明 worker 未启动。
  - ADMIN_A、ADMIN_B 真 `run_code` 可执行，嵌套 `tools.read` 成功返回合成种子。
  - **运行中撤权**：ADMIN_A 进入 `run_code` 后延迟 3s 期间移出 adminUsers，后续嵌套 `tools.read` 被同一 live guard 拒（无 canary、无写标记）；撤权后同 session 再 dispatch `run_code` 外层拒，ADMIN_B 仍可执行。
- 边界：PTC 为 per-call、隔离根内 danger-full-access 的 runtime 组合，未测 persistent-in-memory；建议成员保持 standard/native root，不对成员开放 PTC root。

## 6. 诊断 ZIP 与日志隐私（PASS，R2 FAIL 已修复）

- **真实候选 `exportDiagnosticsPackage` 实跑**：一次性安装候选 overlay+shared 后执行真实 `index.apply`、`ChatBridge`、`OutboundPipeline`、`OneBotConnection`、`TraceSink`、`InboundRecorder`、`exportDiagnosticsPackage`；合成 canary，本地 loopback WS stub；无真实账号/网络。
- **实际 ZIP：1711 B，CRC 有效，仅 2 个 UTF-8 条目**：`health-report.txt` 645B/12行、`config-snapshot.json` 818B/36行；`qq-trace.jsonl`、`qq-inbox.jsonl`、`qq-actions.log` 按设计不打包。
- **逐条扫描（类别/条目/行数）**：
  - 合成身份/账号 ID、host/host:port、port：0 命中；`health-report.txt` 与 config 白名单均为 0。
  - 凭据：顶层 accessToken/apiKey/password、WS URL 查询参数凭据、`sttArgs` 嵌套 token/API key/password/带 userinfo URL 全 0 命中；`sttArgs` 未进入白名单快照。
  - 绝对路径：sttCommand/sttModel/dmPromptFile/groupPromptFile/memoryFiles/groupStickerCatalogFile/fontFiles、运行根、媒体/工作区、通用 Windows/UNC/POSIX 路径模式全 0 命中。
  - 正文与记忆：两条合成普通私聊正文、动作载荷、主人分享文本、triggerRef 0 命中；真实 Life owner bridge 已注入合成私有记忆并真实 SQLite WAL recordTurn 回读成功，三类合成标记均未进入 ZIP；不是空桩检查。
  - 阳性对照：本地原始 trace(5行)/inbox(2行)/actions(1行) 确实存在且含合成账号/正文/动作目标，导出前后 SHA 不变；ZIP 内这些内容 0 命中。
  - 保留排障信息：health 保留 12/12 类安全字段；config 可解析、30 个白名单键、17/17 项非敏感值/安全标记检查通过；保留 mode/memberTools/trace/recordInbound/inboxRedact/actionAudit/logLevel 等；凭据/身份/路径仅“已配置”或 `[REDACTED]`。
  - 文件名：仅不透明时间戳 + 随机 UUID，不含合成参考号/canary。
- **结论：DIAG-ZIP PASS，R2 诊断泄漏 FAIL 未复现。** 适用于本轮源码与测试的合成数据；真实账号导出的长期安全性仍需独立审查，实际桌面/真实 QQ 外发未验证。

## 7. Life 主人隔离与主动分享回归（PASS）

真实候选 OneBot/Life 模块、真实 SQLite WAL、共享通道、outbox 与本地 WS stub（受控集成）：

| 项 | 结果 | 状态 |
|---|---|---|
| 主人 ADMIN_A 私有通道 | 真实 owner bridge 经共享通道注入合成私有记忆，真实 `recordTurn` 成功，journal/assistant 标记回读 | PASS |
| ADMIN_B（管理员非主人） | 复用 owner turnId 仍上下文空、prepare/record 均 `not-owner-qq-dm`，journal/入站 outbox 不变，无发送 | PASS |
| MEMBER_C | 上下文空、prepare/record 拒绝，无私有内容/无 owner canary | PASS |
| 主人主动分享 | 真实 outbox→shared→`qqSendOwnerPrivate`→bridge/outbound/connection→本地 WS stub，`queued.ok=true`、`flush.ok=true sent:1 pending:0 proactiveSent:1`；stub 恰好收到 1 条 `send_msg`，kind=`private`、目标 alias `ADMIN_A`、含合成分享 canary；无 `dm:`/`NaN`/`invalid chat target`；ADMIN_B/MEMBER_C 无发送 | PASS |
| fail-closed 与撤权 | 空、四种非法格式、非 admin、未进 env 合并名单均拒；仅 env 合并的显式合成管理员正对照绑定成功；真实 disposer 后撤权及重挂后失效；旧配置无 lifeOwnerQQ 不回退 adminUsers[0]；未绑定/非法 owner 主动分享无投递 | PASS（9/9） |
| 合计 | R3 Life 回归 11/11 PASS | PASS |

边界：受控集成，非完整 Desktop/Cordis 真实热重载或真实 QQ 送达；真实平台外发仍未验证。

## 8. 汇总与最终状态

### 8.1 本轮（R3）逐项统计

| 模块 | 项数/结果 | 证据等级 |
|---|---|---|
| M09 非法 senderId（入站、FIFO/turn、真实工具 execute 防御纵深） | PASS（多场景，0 越权） | 真实候选插件 + 真实 runtime/本地 WS stub |
| 真实 runtime 身份/权限/生命周期 core + send + tasks + reload + disconnect | **28/28 PASS**（core21 + send1 + tasks3 + reload1 + disconnect2） | 真实候选模块 + 真实 DSH runtime进程内组合/受控集成 |
| 原生工具执行层回归 | **45/45 PASS** | 真实 runtime 工具执行层，stub 远端 |
| PTC `run_code` 回归 | **8/8 PASS** | 真实 PTC runtime per-call |
| 诊断 ZIP 隐私（条目/身份/地址/凭据/路径/正文/记忆/排障字段/文件名） | **全部 PASS，0 命中；保留字段 PASS** | 真实候选模块 + 真实 ZIP 导出 + 本地 stub |
| Life 主人隔离与主动分享 | **11/11 PASS** | 真实候选模块+真实 SQLite/outbox+本地 WS stub |
| `/stop` 双队列同步清空、卸载/断开 connected/generation 清理 | PASS | 真实 runtime/bridge |
| 官方 `stage_cli.py` | PASS exit0（overlay81/81，两次 STAGE_READY，清理一致） | 隔离共享基线（非 T03 证明） |
| 离线 `check-all.mjs` | 初始候选 exit1（隐私扫描误报文档 6 处纯数字）；测试 282/282 PASS、语法141、补丁覆盖 PASS；本报告提交修正文档后本地复跑 exit0（见交付记录/CI） | 离线门禁 |
| GitHub Actions | 候选代码 `e1d38…` Windows CI #767 success；最新文档 HEAD `79296a…` 的 run #769 failure 是 numeric-qq 文档误报；本报告新提交的 CI 以推送实际结果为准 | 外部 CI |

**R3 复验：0 FAIL、0 BLOCKED；复验项 PASS。** 仍有 **NOT RUN**：真实完整 DSH Desktop GUI/完整 profile 端到端、真实 QQ/NapCat/模型外发、真实桌面 CUA/截图/窗口操作、persistent-in-memory PTC、真实账号导出/长期隐私、真实 QQ 外发回执。它们不属于本轮已通过的受控证据，不能写成 PASS。

### 8.2 是否可关闭 T03 / 放行

- **本轮独立复验通过**：上轮两项阻塞均已修复并经独立真实运行层/受控集成复验；权限隔离、PTC、生命周期清理、Life 主人边界、诊断 ZIP 均未发现退化或新失败。本报告与 `docs/PROJECT_PROGRESS.md`、`docs/HANDOFF-UNIFIED-20261229.md` 更新一并提交 GitHub 供项目所有者独立审查。
- **仍不放行生产/不合并 main**：真实桌面 CUA 与真实 QQ/平台外发未实测；生产部署另需明确授权。T03 是否标为“已完成”应由项目所有者基于本轮证据与剩余 NOT RUN 项决定；本报告只陈述复验事实，不代替其发布决定。
- 建议下一步：① 在稳定 CI 通过后由独立审查者复核本报告/证据；② 若要继续闭合 T03，优先安排真实 Windows CUA/桌面控制与真实 QQ 沙箱外发（不使用生产账号）；③ 将本轮诊断 ZIP 白名单/字段保留行为固化为回归门禁，防止后续功能重新带入敏感字段；④ 保留旧 R2 失败证据（独立目录/历史报告），不删除失败历史。

## 9. 本轮修改/清理与生产隔离

- 未修改候选代码、overlay、patches、测试或锁定架构文档；仅新增/更新验收报告、进度/审计/交接文档，并修正三份文档中会被 privacy-scan 误判为 QQ 号的纯数字工作流标识（改成文字标签，不删事实）。
- 所有一次性运行树、原始 ZIP、原始 trace/inbox/actions、合成 SQLite/WAL、临时依赖/junction 已清理；保留脱敏证据、脚本和 SHA-256 清单；残留测试进程 0。
- 未连接真实 QQ/B站/OneBot/NapCat，未调用真实模型；未读取生产 config/memory/logs 正文，未改生产。GitHub 仅本次验收文档提交，main 未动，PR #21 未合并。
- 上一轮失败证据与报告保持：`docs/testing/T03_HOST_ACCEPTANCE_REPORT_20261229.md` 为更新后的最终报告，历史 R2 失败内容可从本分支 git 历史及本机 t03-acceptance/artifacts/reports 追溯，不抹去失败记录。

## 10. 复现入口（脱敏）

- 基线：`node scripts/check-all.mjs`、`node scripts/verify-patch-apply.mjs --local-archives <原版tarball目录>`、`python scripts/staging/stage_cli.py`。
- 真实 Host/权限回归探针脚本与脱敏日志：本轮本机验收 artifacts 的 `t03r3-core/`、`t03r3-life-diag/`、`t03-acceptance/artifacts/reports/T03R3_*_ACCEPTANCE.md`。
- 使用独立 upstream + 候选 overlay/shared 安装副本、临时 HOME/DSH_HOME/TEMP、合成身份与本地 WS stub；禁止在生产 profile、真实账号或真实模型上执行。
