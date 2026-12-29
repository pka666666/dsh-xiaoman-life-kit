# T03 最新集成候选身份、隐私与权限边界复验（2026-12-30）

- 分支：`codex/t03-permission-matrix-20261230`
- 基线：`c09587029e49a6ba87ed43ce483984eca30e0e14`（集成分支 `codex/t04-t05-t06-integration-20261229`）
- 被测候选：本分支工作树（`c095870` + 本报告对应的 `fix(t03)` 与 `test(t03)` 提交）
- 宿主：本机已安装的 DSH Desktop 运行时 `0.3.0-rc.5`（`@deepseek-ai/dsh-tools`、`dsh-tool-registry-native`、`dsh-tool-registry-ptc`、`dsh-ptc-runtime-node`、`dsh-sandbox-local`、`dsh-sandbox-policy`、`dsh-agent`、`dsh-agent-loop`、`dsh-system-prompt`、`dsh-tool-fs`/`dsh-tool-pwsh`/`dsh-tool-jobs`/`dsh-tool-skill`、`dsh-fs-local`/`dsh-pwsh-local`/`dsh-subprocess-local`/`dsh-jobs-local`/`dsh-session-*`、`cordis`），Windows，Node `v22.23.4`
- 被测包：由 pinned npm 归档 `dsh-onebot-qq@0.12.1` 解包后覆盖本分支 `overlay/dsh-onebot-qq/lib/` 的临时安装树（含修复后的 `bridge.js`/`prompt-setup.js`）+ 仓库 `shared/qq-bridge-channel.mjs`；不读取、不修改生产 profile
- 隔离：合成身份标签（`ADMIN_A`/`ADMIN_B` 两名管理员、`MEMBER_C` 普通成员、`GROUP_G`/`GROUP_H` 两个群、`BOT` 机器人），合成 canary 前缀；临时工作/媒体目录；无真实网络、无真实 QQ 连接、无模型调用
- 历史报告说明：本分支树内的 `docs/testing/T03_HOST_ACCEPTANCE_REPORT_20261229.md` 仍是 R2（旧 FAIL）版本；R3 文档在 `e9eb30c`，不在本分支祖先，本文不覆盖它，只记录基于 `c095870` 的新复验

## 结论摘要

1. **发现并修复 1 个明确隐私越权缺陷（重点 9 / T03-R7）**：`PromptLoader.build` 对所有非 `group:` 会话注入 `memoryFiles`，导致非主人的管理员私聊、普通成员私聊都拿到 Life 私有记忆文本。修复前 repro 中两类合成私聊均 `memoryLeaked:true`；修复后仅当调用方以 `options.allowMemory === true` 显式声明、`kind === 'dm'` 且 `config.memoryFilesEnabled === true` 时才读取，`bridge.js` 以 `_isOwnerLifePrivateChat(chatId)`（实时读取 `policy.lifeOwnerQQ`，由 `isConfiguredLifeOwnerChat` 精确匹配）传参。未改动权限内核、未改动锁定设计。
2. **最新集成候选真实 Host 权限矩阵 11/11 PASS**（`scripts/verify-t03-matrix-host.mjs`）：两名管理员原生电脑控制全通、成员私聊/群成员全拒且零副作用、群管理员（认证 sender）可用、伪造/错配/无 sender 群管理员/非法 sender 拒绝、实时撤权与中途加权不升权、提示词隔离与动态改绑/清空 fail-closed、诊断 ZIP 仅 2 个安全条目且 22 个 canary 零命中、`hostTurnRole` 实时一致、重启新 Host 上下文后旧管理员不复活、真实 PTC `run_code` 间接路径成员被外层拒绝且运行中撤权阻断嵌套 `tools.read`。
3. **同期既有真实 Host 探针在刷新后的同一候选包上全部通过**：`verify-task-agent-host.mjs`、`verify-t04-owner-agreement-host.mjs`（6/6）、`verify-qq-tool-guard-host.mjs`、`verify-task-guard-host.mjs`。
4. **离线与发行门禁**：`node scripts/check-all.mjs` 4/4 通过、59 个测试文件 375/375 通过；`verify-patch-apply.mjs --local-archives` 通过（Life 2.8.7 54 文件、OneBot 0.12.1 36 文件逐字节 LF 一致；agreement/memory runtime 探针、Session rebind 1/1）。
5. **证据等级**：本文 PASS 均为“真实 DSH 运行时、独立 Node 进程内组合、合成身份、无网络/无模型”的受控实机探针 + 离线测试；真实桌面 GUI/CUA、真实 QQ 外发与入站 WebSocket、真实模型、persistent-in-memory PTC、真实账号导出仍为 **NOT RUN**，不得写成通过。

## 1. 缺陷与修复：`PromptLoader.build` 记忆注入非主人私聊

### 1.1 最小复现（脱敏）

证据目录 `promptloader-memory-leak.mjs`（本地留档，不入库）对修复前后同一合成配置（`memoryFilesEnabled:true`、`memoryFiles` 指向临时 canary 文件）逐会话调用：

| 会话（合成标签） | 修复前 `memoryLeaked` | 修复后 `memoryLeaked` |
|---|---|---|
| 主人私聊 `private:<LIFE_OWNER>`（未传 `allowMemory`） | 是 | 否（按新契约需显式声明） |
| 其他管理员私聊 `private:<ADMIN_B>` | **是（越权）** | 否 |
| 普通成员私聊 `private:<MEMBER_C>` | **是（越权）** | 否 |
| 群 `group:<GROUP_G>` | 否 | 否 |

根因：`PromptLoader.build(chatId, config)` 只按 `chatId.startsWith('group:')` 二分，所有私聊都被当作主人私聊；而 chat 系统提示段由 `bridge.js` 的 `installChannelScope` 注入，调用时未做主人判定。T01 独立验收记录的历史风险（`PROJECT_PROGRESS.md` / 台账“需进一步核对真实调用链中非主人私聊是否被明确排除”）经此复现确认为真实缺陷。

### 1.2 修复（最小边界）

- `overlay/dsh-onebot-qq/lib/prompt-setup.js`：`build(chatId, config, options = {})`，`allowMemory = options?.allowMemory === true`（严格布尔，字符串/truthy 不算）；`memoryText = allowMemory && kind === 'dm' && config.memoryFilesEnabled === true ? readMemoryFiles(...) : ''`。未显式声明时既不读文件也不产生 `memoryText`。
- `overlay/dsh-onebot-qq/lib/bridge.js`（`installChannelScope` 的 systemPrompt section，`order: 90`）：调用改为 `this.prompts.build(chatId, this.deps.config, { allowMemory: this._isOwnerLifePrivateChat(chatId) })`；`_isOwnerLifePrivateChat` 实时读取 `String(this.deps.policy?.lifeOwnerQQ ?? '').trim()` 并交给 `isConfiguredLifeOwnerChat` 精确匹配。不使用 `adminUsers` 首项、不缓存判定结果，`policy` 变更在下次提示词组装立即生效。
- `patches/dsh-onebot-qq.patch`：仅同步本专项对应的 `installChannelScope` 补丁段；`patches/dsh-onebot-qq-final-sync.patch`：新增 `prompt-setup.js` 补丁段，保留其后的 `prompt.js` hunk 不变，未整包重写其他专项补丁段。
- 行为兼容性：主人私聊在 `memoryFilesEnabled:true` 时得到与原实现相同的 `memoryText`，不删除、不缩减记忆、不改变人设/提示词结构；其他会话只失去本不应获得的私有记忆文本，普通设定文件（`dmPromptFile`/`groupPromptFile`）保持原逻辑。

### 1.3 回归测试

- `test/qq-prompt-paths.test.mjs`：主人私聊显式 `{ allowMemory: true }` 才返回记忆；无 options、`{ allowMemory: false }`、`{ allowMemory: 'true' }` 均 `memoryText:''` 且不读取 `memoryFiles`（缺失文件不告警）；新增静态断言锁定 bridge 注入参数精确为 `chatId, this.deps.config, { allowMemory: this._isOwnerLifePrivateChat(chatId) }`。
- 新增 `test/t03-prompt-memory-isolation.test.mjs`（1 项）：以真实 overlay `bridge.js` + 真实 `PromptLoader` 组装 systemPrompt section，验证主人私聊含 `## 我的记忆` 与 canary，其他管理员/成员私聊与群不含；`policy.lifeOwnerQQ` 清空后立即失效；改绑另一管理员后新主人获得、旧主人失去。

## 2. 最新集成候选真实 Host 权限矩阵（11/11 通过）

脚本：`scripts/verify-t03-matrix-host.mjs <installed-onebot-root> <DSH-node_modules>`，在独立进程中组合真实 DSH 运行时与候选 OneBot 包（`ChatBridge`/`PromptLoader`/`createQqToolExecutionGuard`/`enqueueTurnIdentity`/`activateTurnIdentity`/共享通道）。三个阶段各自新建 Cordis `Context`，用真实 `ctx.agents.create({ setup })` 经 `bridge.installChannelScope` 安装真实 Agent 作用域，工具调用全部走真实 `ctx.tools.execute`。

| 用例 | 场景 | 关键实测 |
|---|---|---|
| `computer-control:ADMIN_A` | 管理员 A 私聊 | `read`（canary 内容）、`write`、`edit`、`apply_patch`、`pwsh` 前台（exit 0，输出含合成标记）、`pwsh run_in_background`（返回 `jobId`）、`job_output(wait)`、`job_list`、`skill` 全部允许 |
| `computer-control:ADMIN_B` | 管理员 B 私聊（非首项、非 Life 主人） | 同上全部允许：证明 `adminUsers` 中所有管理员均可用获准的电脑控制 |
| `member-denial` | 普通成员私聊与群成员 | `read`/`write`/`edit`/`apply_patch`/`pwsh`（前台+后台）/`job_list`/`job_output`/`job_kill`/`skill`/`qq_task_followup` 全部 `isError` 且命中拒绝文案（安全工具范围/没有 QQ 工具权限/无法验证身份/权限校验失败）；无文件落盘、已有文件 SHA 不变、无 canary 返回；`qq_send_text` 不被 guard 拒绝（安全 QQ 工具保留） |
| `group-admin` | 群 `GROUP_H` 中经认证的 `ADMIN_A` sender | 群管理员可 `read`/`write`；群 ID 本身不授予权限 |
| `forged-identity` | 伪造来源 | ①私聊会话回合 `activeTurnUserId` 错配为管理员 → `currentSessionAuthority='none'` 且 `read` 拒；②群 role=admin 但无 sender → 非 admin 且拒；③非法 sender 入队后 `activateTurnIdentity` → `{role:'none',userId:null}`，`authority='none'`，`read` 拒且消息含“没有 QQ 工具权限” |
| `revocation-live` | 撤权/加权/恢复 | `policy.adminUsers` 改为仅 `ADMIN_B` 后 `ADMIN_A` 的 `read`/`pwsh` 立即拒且无副作用，`ADMIN_B` 仍允许；回合中途把 `MEMBER_C` 加入 `adminUsers` 仍为 `member` 且拒（不中途升权）；恢复名单后 `ADMIN_A` 立即可用 |
| `prompt-isolation` | 提示词上下文隔离（重点 9） | 安装真实共享通道与 fake bridge 的 `getPromptContext`（主人私聊返回 `T03_OWNER_LIFE_CANARY`，群返回各自 `T03_GROUP_LIFE_<chatId>`），经真实 `ctx.systemPrompt.assemble` 取 `channel:dsh-onebot` 段：主人私聊含 `## 我的记忆`+记忆 canary+`DM_EXTRA`+主人生活状态；`ADMIN_B`/`MEMBER_C` 私聊不含记忆/`## 我的记忆`/主人生活/群生活，仅含 `DM_EXTRA`；`GROUP_G` 含 `GROUP_EXTRA` 与自己的群生活，不含主人或 `GROUP_H`；`GROUP_H` 与 `GROUP_G` 互相隔离；`lifeOwnerQQ` 改为 `ADMIN_B` 后下一轮新主人得到记忆、旧主人立即失去；置空 fail-closed；恢复 `ADMIN_A` |
| `diagnostics-zip` | 诊断导出 ZIP（重点 8） | 合成配置含令牌/密钥/嵌套 `sttArgs` 凭据与 userinfo URL、路径、媒体目录、私聊正文、`accessTokenRef` 等，媒体目录写入含正文/账号/令牌的原始 `qq-trace.jsonl`/`qq-inbox.jsonl`/`qq-actions.log`；`exportDiagnosticsPackage(<合成参考号>)` 生成的 ZIP 条目恰为 `health-report.txt` 与 `config-snapshot.json`；两份文本拼接后 22 个 canary（账号/机器人/令牌/嵌套凭据/userinfo URL/路径/记忆/设定/正文/参考号/主机端口/工作与媒体目录）零命中；文件名不含参考号与管理员标识；快照 `adminUsers:['[REDACTED]']`、`accessToken:'已配置'`、`mode:'reverse'`、`traceEnabled:true`；健康报告含 `连接：是`、`去重窗口：2 条在窗（dedupWindowSeconds=300）`、`写闸门：本分钟 3/20 · 今日 5/200`、`追踪：关闭`、`原始追踪、审计和入站记录仅保留在本地`；导出前后三份本地原始日志 SHA 不变且仍存在 |
| `policy-live` | 配置实时一致（重点 10） | `bridge.hostTurnRole('private:<id>')` 随 `policy.adminUsers` 变化 admin/member；`group:*` 宿主回合恒为 member |
| `restart-no-revive` | 重启后旧管理员不复活（重点 6） | 全新 `Context`（新进程语义），当前 `adminUsers` 仅 `ADMIN_B`、`lifeOwnerQQ` 为空：以前的管理员 `ADMIN_A` 会话为 member，`read`/`pwsh`/`qq_task_followup` 全拒且无落盘；`ADMIN_B` 为 admin 且 `read` 允许；`pendingTurnRoles` 为空；未知 session `authority='none'` |
| `ptc-indirect` | PTC 间接路径（重点 4） | 独立 `Context` 仅挂 PTC 运行时（`dsh-sandbox-policy` 为 `danger-full-access`），`run_code` 可用：群成员的程序（含 raw fs 写标记与嵌套 `tools.read`）在外层被拒，标记文件未生成、无 canary；`ADMIN_A`/`ADMIN_B` 嵌套 `tools.read` 返回 canary；`ADMIN_A` 延迟程序启动后 300ms 撤权（仅留 `ADMIN_B`），结果 error 或嵌套读被拒、绝无 secret；撤权后 `ADMIN_A` 直接 `run_code` 被拒，`ADMIN_B` 仍允许 |

日志尾行（本地留档）：`[t03-matrix-host] PASS summary: {"checks":11,"pass":11,...}`。

## 3. 同期既有真实 Host 探针回归（同一刷新后的候选包）

- `scripts/verify-task-agent-host.mjs`：`3 agents, 8 calls, 3 allowed tool executions, 5 tool dispatches denied, 2 invalid origins rejected before Agent creation, 1 in-flight policy cancellation with zero commits, 1 Agent-owned background job killed and awaited, cleanup passed`（覆盖后台任务 Agent 权限、账号切换/策略取消）。
- `scripts/verify-t04-owner-agreement-host.mjs`：6/6 通过（Life 先/后启动、重载换 schema、同轮重载、撤权/他人 owner/缺 schema、真实 scope dispose、`bridge.stop` 释放；Life 应用结果为桩）。
- `scripts/verify-qq-tool-guard-host.mjs`：PASS（桩工具下原生管线拒绝成员 read/write/edit/patch/shell/job/PTC，保留安全 QQ 工具；管理员撤权即时拒绝）。
- `scripts/verify-task-guard-host.mjs`：`7 calls, 4 executions, 3 denied`。

## 4. 离线与发行门禁

- `node scripts/check-all.mjs`：**全部门禁通过**——语法检查 176 文件；发行补丁覆盖 Life 53 补丁文件 / OneBot 36 补丁文件；隐私扫描 239 个文本文件 0 命中；设计基线锁定通过；离线测试 59 个测试文件 375/375 PASS。
- `node scripts/verify-patch-apply.mjs --local-archives <pinned-tgz-dir>`：exit 0；`dsh-dafeiyu-life@2.8.7` 54 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；agreement runtime、memory runtime、Session rebind 1/1 PASS；架构边界 `[]`（仅剩两组 Life 历史 SCC）；机器分类 132/308/0；词法依赖清单 nodes 440 / edges 1106 / external 667 / dynamic 6（未运行 `XIAOMAN_AST_AUDIT=1`，不把该行当作 AST 门禁结果）。

## 5. 重点 1–10 对照

| # | 重点 | 结论 | 证据（含等级） |
|---|---|---|---|
| 1 | 最新集成候选完整权限矩阵 | PASS（受控真实 Host） | §2 矩阵 11/11；§3 既有探针；§4 离线 375/375 |
| 2 | 两名管理员均能使用获准电脑控制 | PASS | `computer-control:ADMIN_A`/`ADMIN_B`（read/write/edit/apply_patch/pwsh 前台+后台/job/skill）；`group-admin` |
| 3 | 普通私聊/群成员不能读私人文件或操作电脑 | PASS | `member-denial`（私聊+群、全工具拒绝、零落盘、SHA 不变）；`forged-identity` |
| 4 | 原生工具、PTC、后台任务、Skill 间接路径 | PASS（原生/PTC/后台/Skill 全覆盖；持久内存 PTC NOT RUN） | `computer-control:*`（job_*、skill）、`member-denial`（后台 job 拒、skill 拒、`qq_task_followup` 拒）、`ptc-indirect`（成员外层拒、管理员嵌套 read、运行中撤权拒） |
| 5 | 撤权、旧缓存、旧会话、账号切换 | PASS（受控）；账号切换全链路见 NOT RUN | `revocation-live`（即时撤权/不升权/恢复）、`ptc-indirect`（运行中撤权）、`verify-task-agent-host.mjs`（in-flight 取消、无效来源、账号切换测试）；旧票据/旧工具见 §3 T04 6/6 |
| 6 | 旧管理员重启后不复活 | PASS | `restart-no-revive`（全新 Context + 新 policy；旧管理员全拒、无残留 FIFO、无落盘）；`policy-live` |
| 7 | 不同群/不同私聊上下文隔离 | PASS | `prompt-isolation`（两个群互不可见、非主人私聊无主人生活/群生活、共享通道真实读取）；离线 `test/qq-owner-bridge.test.mjs` 等覆盖 Life 侧真实 `getPromptContext` |
| 8 | 诊断 ZIP 不泄露账号/路径/凭据/正文 | PASS | `diagnostics-zip`（仅 2 条目、22 canary 零命中、本地原日志未变）；离线健康/导出测试 |
| 9 | `PromptLoader` 的 `memoryFiles` 注入非主人私聊 | **发现真实缺陷并修复** | §1 复现+修复+`t03-prompt-memory-isolation.test.mjs`+`prompt-isolation` 实机验证 |
| 10 | 所有权限配置与当前身份实时一致 | PASS | `policy-live`、`revocation-live`、`prompt-isolation` 中 `lifeOwnerQQ` 动态改绑/清空即时生效；`prompt-isolation` 每次组装重读 policy |

## 6. 证据等级与 NOT RUN

**本轮已覆盖（受控真实运行时 + 离线）：** 上述 §2–§4。探针不调用真实模型，因此“模型是否按提示词选择工具/是否忽略记忆”不在本轮结论内；合成身份不代表真实 QQ 账号数据。

**NOT RUN（保持未验证，不得写成通过）：**

- 真实完整 Desktop GUI/CUA 桌面操作（截图、真实窗口、鼠标键盘）；
- 真实 QQ/NapCat 收发与模型外发（含真实入站 WebSocket 端到端非法 sender 丢弃、`/doctor usage` 经 outbound 实际发送、真实账号切换/重连/热重载）；
- persistent-in-memory PTC 与真实沙箱隔离模式（本轮 PTC 求解器为 `danger-full-access`，用于验证守卫而非沙箱强度）；
- 真实账号诊断导出与长期隐私（本轮为合成 canary 一次导出）；
- 完整 `scripts/staging/stage_cli.py`（需要 `XIAOMAN_UPSTREAM`/`DSH_RUNTIME_DIR`，且既有 staging prepare 只应用两层补丁、未应用 `-final-sync.patch`）；
- 真实 Life `createQQOwnerBridge` 与 OneBot bridge 同进程联合探针（本轮 `prompt-isolation` 用 fake bridge 的 `getPromptContext` 验证 bridge 侧拼接与隔离；Life 侧隔离由离线测试覆盖）；
- 生命周期 `/stop` 双队列清空与卸载/断开清理 tracker/fence 在本候选真实 Host 的重跑（仅 R3 旧版本 `e1d38f0` 证据 + 离线测试；本轮 T04 探针覆盖约定工具 scope dispose/`bridge.stop` 释放）。

## 7. 未解决项与后续建议

1. **真实 WS 入站与账号切换全链路**：建议后续在隔离实例接入真实 OneBot 连接（或本地 WS 回环）验证非法 sender 丢弃、`/doctor usage` 经 outbound 只发管理员本人私聊、断线重连/换号后旧任务 Agent 不复活；本轮已有离线与矩阵层证据，但两者不能替代。
2. **`stage_cli.py` 缺口**：`scripts/staging/prepare_stage.py` 只应用 `.patch` 与 `-overlay-sync.patch`，不应用 `-final-sync.patch`，会与当前发行补丁覆盖不一致；属既有工具缺口，建议由 staging/发布维护方统一。
3. **真实 Life owner bridge 联合探针**：可在下一轮把真实 `createQQOwnerBridge` 与共享通道挂进同进程矩阵，直接验证 Life 真实 `getPromptContext` 在不同群/私聊下的返回，而非 fake bridge。
4. **权限读取集中度**：`hostTurnRole`、`_isOwnerLifePrivateChat`、guard 均在各调用点实时重读 `policy`，本轮实测一致；若后续新增权限调用点，建议沿用实时读取而非缓存，并补充对应矩阵用例。
5. 仍不放行生产：T03 的最终放行取决于独立验收对真实桌面、真实 QQ 外发/入站与上述剩余项的复验。

## 8. 变更范围

- `overlay/dsh-onebot-qq/lib/prompt-setup.js`：`PromptLoader.build` 增加 `options.allowMemory` 严格布尔门。
- `overlay/dsh-onebot-qq/lib/bridge.js`：`installChannelScope` 提示词段以实时主人私聊判定传 `allowMemory`。
- `patches/dsh-onebot-qq.patch`、`patches/dsh-onebot-qq-final-sync.patch`：仅同步上述两个文件的补丁段。
- `test/qq-prompt-paths.test.mjs`：更新记忆注入契约与静态接线断言；新增 `test/t03-prompt-memory-isolation.test.mjs`。
- 新增 `scripts/verify-t03-matrix-host.mjs`（真实 Host 权限矩阵探针）。
- 文档：本报告、`docs/PROJECT_PROGRESS.md`、`docs/ARCHITECTURE_MIGRATION_LEDGER.md`、`docs/T03_IDENTITY_BOUNDARY_AUDIT_20261229.md` 追加记录。
- 未修改：权限核心 `xiaoman-qq-authority.js`/guard 逻辑、`health.js`、`shared/qq-bridge-channel.mjs`、Life 业务模块、锁定设计、生产配置与 profile。
