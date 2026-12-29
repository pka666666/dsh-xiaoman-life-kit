# 小满项目接手进度与跨模型交接报告

> 最后更新：2026-12-29（Asia/Singapore）
> 维护分支：`codex/architecture-boundaries-audit`
> 关联 PR：[#13 — 小满架构边界审计与迁移基线](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/13)
> 用途：供后续接手本项目的模型/开发者快速恢复上下文；每次推进工作后更新本文件。
>
> **本报告是交接记录，不代表未完成的宿主验收已经通过。**

## 1. 项目目标与不可变原则

小满不是单纯的聊天机器人。项目长期目标是保持稳定人格和身份连续性、真实且可用的记忆、情绪/兴趣/自主意愿、可信行动能力，以及 Windows + DSH 环境下的可维护性。

用户已明确的优先级与约束：

1. 活人感优先：自然对话、人格一致、情绪与兴趣、自主生活、主动回忆和长期成长不能为了节省 Token 而随意削弱。
2. 功能性其次：对话布置任务应快速、准确完成。
3. 记忆能力必须保留具体事件和事实，不能只剩抽象标签。
4. 成本优化必须先测量真实 Token 用量、费用和体验价值；优先排除重复上下文、无效调用、后台空转、重复规划等浪费。不得预先决定把周期性自主思考改为事件驱动，也不得靠降级模型或压缩必要推理来省钱。
5. 仅支持 Windows；不做跨平台改造。
6. 所有配置在 `adminUsers` 中的管理员均可使用被授权的高权限电脑控制/后台任务能力；普通 QQ 私聊用户和群成员不得获得该能力。
7. 不直接修改 `main`；在独立开发分支和 PR 中工作。
8. 不擅自升级上游；不破坏 DSH 插件加载方式、既有配置、持久化格式、备份/迁移语义和外部接口。
9. 记忆隐私守门不可绕过；群聊与主人私密记忆隔离；审计避免保存敏感原文。
10. 不把 CI/离线测试通过等同于真实 DSH、QQ、B站运行态通过。

## 2. 已确定的架构路线

以 PR #13 中的项目级设计为准，不另起炉灶：

- 人格与身份层：Persona、稳定身份、关系、情绪、语言风格和成长状态，明确唯一数据源及写入者。
- Session 与运行时上下文层：用户/账号/渠道/Session/轮次/任务身份、账号 generation、取消信号和生命周期。
- 记忆应用层：决定记什么、何时记、何时回忆，以及选择、排序、联想、整合和自主回忆策略。
- 记忆内核层：身份记忆与经历记忆分别拥有自己的存储、索引、完整性、迁移、备份、访问控制和检索原语；两类数据不可合并所有权。
- 认知与行为应用层：情境理解、机会识别、目标形成、willingness、行动意图、规划和行为编排。
- 权限与行为执行内核层：身份/权限/作用域复核、能力证明、执行器调度、并发/取消/超时、防重、回执和恢复。
- 工具与渠道适配层：DSH 主会话、QQ、B站、电脑能力的协议转换、身份映射、工具注册与结果映射。
- 插件与基础设施层：插件生命周期、依赖装配、文件/SQLite/配置/日志/调度/备份和资源管理。
- 质量与可观测性：跨层测试、诊断、日志、指标、恢复与兼容性验证。

关键语义必须分开：模型意图、Life willingness、读取授权/capability、外部写入授权、管理员 action class、平台执行回执，以及成功/失败/取消/结果未知等状态不能混为一个布尔值。

权威设计文档：
- `docs/ARCHITECTURE_ROADMAP.md`
- `docs/ARCHITECTURE_BOUNDARIES.md`
- `docs/MEMORY_PORT_CONTRACT.md`
- `docs/BEHAVIOR_KERNEL_CONTRACT.md`
- `docs/DEPENDENCY_GRAPH.md`
- `docs/P0_HOST_RUNTIME_ACCEPTANCE.md`

## 3. 当前仓库与 PR 状态

- 仓库：`pka666666/dsh-xiaoman-life-kit`
- 当前工作分支：`codex/architecture-boundaries-audit`
- PR #13：Draft / Open，目标是架构边界审计与迁移基线；不得直接合并或改为已完成，除非按路线完成验收。
- PR #12：全项目一致性升级的前置分支/基线，继续工作前应核对其当前状态及 PR #13 base/head 关系。
- `main` 不应直接修改。
- 已有架构文档、记忆端口契约、行为内核契约、依赖图和分阶段路线；后续以仓库当前文件为准，先检查最新提交，避免基于旧上下文重复实现。

## 4. 当前阶段：P0 真实 DSH 宿主验收

### 已有代码侧证据

根据 GitHub Windows Node.js 24 CI 记录：

- 131/131 离线测试通过。
- 语法检查、隐私扫描、patch coverage 通过。
- Life 44 个文件、QQ 28 个文件与固定上游补丁应用后的 Overlay 比对通过。
- 原生 ESM facade/kernel/adapter 集成测试通过。
- 测试覆盖身份记忆与经历记忆写入/召回、私密读取授权、AbortSignal、stale turn、账号 generation、备份恢复、Session 重绑定/停止清理、旧数据迁移、损坏文件 fail-closed 和原子写入失败清理。
- 后台任务管理员权限、运行中撤权、宿主停止竞态等已有离线回归测试。

这些是代码/CI 证据，不是实际 DSH 宿主验收。

### 尚未完成的关键事项

`docs/P0_HOST_RUNTIME_ACCEPTANCE.md` 明确标记为待 Windows DSH 宿主验收。CI 尚未真实调用 DSH 的 `apply(ctx, config)`，也未在真实 DSH 进程验证主 Session 和账号绑定。

必须使用独立 staging profile（或生产 profile 隔离副本），先备份；关闭外部自主动作；不得发送 QQ 消息、执行 B站写入或电脑控制。若无法确认隔离，立即停止。

验收清单包含：
1. 插件真实启动、`apply(ctx, config)` 和三个工具注册：`dafeiyu_remember`、`dafeiyu_memory_recall`、`dafeiyu_life_recall`。
2. 身份事实写入、重复去重和召回。
3. 自主经历写入与指定类型召回。
4. 私密读取授权/拒绝、旧轮次和账号作用域隔离。
5. Session 重绑定、旧工具/提示/事件监听器释放和迟到结果拦截。
6. 重启后的记忆持久化与 JSON/备份兼容。
7. 插件停止后的资源释放。
8. 确认没有 QQ 外发、B站写入或电脑控制副作用，并清理 staging 测试数据。

**当前判定：P0 代码侧 CI 已通过；真实宿主验收待执行；P0 不得标记完成。**

用户已要求本地 AI 按 `docs/P0_HOST_RUNTIME_ACCEPTANCE.md` 执行，并已收到一份可复制的详细验收提示词。等待本地验收报告和脱敏日志。收到后先审查证据，再决定是否修复。

## 5. 下一步执行顺序

1. 获取本地 AI 的 P0 staging 验收报告，核验实际运行分支/commit、DSH/Node 版本、隔离状态和每项原始证据。
2. 对失败项定位代码/配置/宿主兼容原因；代码修复在当前开发分支进行，补专项测试，再跑 Windows CI。
3. 只有所有安全验收项通过，才在路线文档中将 P0 标记完成。
4. 随后进入路线定义的下一阶段，不跳阶段、不并行大规模重构。先按 `ARCHITECTURE_ROADMAP.md` 复核 P1 的明确目标和依赖，再实施。
5. 成本工作并行只做观测方案/数据采集设计；没有真实数据前，不改变自主生活调度、思考频率、情绪/兴趣/主动回忆策略。
6. 每次代码推进后更新本交接文件：记录日期、分支/commit、改动文件、测试命令及结果、未完成事项和下一步。只记录实际验证过的结果。

## 6. 接手者工作规约

- 开始前先读取本文件和上述架构路线/契约文档，再检查 PR、分支 HEAD 和 CI 最新状态。
- 不要只依赖聊天摘要；仓库文件与实际代码是事实来源。
- 不要重做已完成的架构设计，也不要擅自更改用户已经确认的目标。
- 对可能影响人格、记忆、安全、权限、数据迁移或自主生活体验的改动，先列出证据、影响范围、兼容方案和测试，再实施。
- 小步提交、独立测试、保留回滚路径；不把未运行的测试说成通过。
- 对 Windows 真实运行态问题，明确区分 CI 能验证与必须由本地 staging 验证的部分。


## 7. P0 真实宿主验收报告（2026-12-29）

收到并审阅用户上传的 `P0_HOST_RUNTIME_ACCEPTANCE_REPORT_20261229.md`。验收基于真实 DSH `@deepseek-ai/dsh@0.3.0-rc.5`、Node `v24.22.3`、Windows，分支 commit `dabda2b8d9590d99b138e2cef954e3e94521f810`。Harness 调用安装版 `profile-boot.js/runProfile()`，真实运行 Agent/Session/AgentLoop 与 `dafeiyu-life apply(ctx, config)`；仅 LLM provider 边界使用脚本适配器，因此不证明真实模型工具选择质量。

### 验收结论

**P0 未通过，不能宣布完成。** staging 已独立隔离、备份并最终清理；没有写入生产配置/记忆，没有 QQ/B站/电脑控制外部业务操作。

### 已真实通过

- DSH 启动、插件激活、ESM/初始化、三个记忆工具注册及 schema/render。
- 稳定事实写入、同事实去重。
- 自主经历写入及类型识别。
- 主 Session A/B 重绑定、旧工具注销、监听器释放、新 Session 注册。
- 身份 JSON 与经历 SQLite 的重启存储持久化。
- 插件关闭后的 hooks/资源释放。
- staging 安全状态下无外部业务副作用。

### 阻断与待处理问题

**P0-01（严重，当前首要修复）**：本地私人记忆读取错误地依赖全局 `masterEnabled===true`。在安全暂停外部 Life 动作时，身份事实和自主经历工具仍注册、写入可用，但私密召回在 willingness 之前直接返回 `life-private-read-unavailable`。报告定位 `index.js:7175-7184`。设计上需将“本地 owner 主 Session 私密记忆读取授权”与“外部自主动作总闸”解耦；不能绕过 owner-turn、Life willingness、Session/账号 generation、取消与迟到结果校验。目标是外部动作关闭时仍可在当前主人主 Session 经授权读取本地记忆。

**P0-02（高，安全配置缺陷）**：首次启动无本地 `config.json` 时，`index.js:1045-1048` 直接将包含外部开关 true 的 `DEFAULTS` 写入本地配置；之后 `loadCfg/savedCfg` 优先级可能让这份初始默认覆盖宿主明确设置的 false。新 profile 首启存在安全开关回弹风险。需先完整梳理 host config / settings user layer / local config / `_set` 的优先级，再设计安全的首次初始化：不得将“默认 true”误认为用户明确授权；宿主显式 false 必须保留；老用户已明确保存的偏好须兼容。修复应增加首次启动与升级路径测试，尤其覆盖 host false、无本地文件、settings row 缺失/存在、显式本地设置等组合。不得仅通过改默认值掩盖优先级错误。

**P0-03（中，经历去重语义需明确）**：相同经历文本在不同 owner messageId/新轮次重写会生成不同 eventId，导致 SQLite 多一条记录。报告定位 `long-term-memory.mjs:170` 与上游 `life-general-experience.mjs:18-20`。需先核对产品语义：同文摘要是否代表同一经历（应跨轮去重），还是不同时间重述可能是独立事件。不能简单按全文全局去重而误删真实重复发生的事件。优先提出稳定 source/event identity 或“相同摘要+时间/来源窗口”策略并测试；如需要调整验收口径，必须明确记录理由。此项不应阻塞先修 P0-01/P0-02，但应在 P0 完成前给出决定。

### 下一步执行

1. 先针对 P0-01、P0-02 在开发分支做根因验证和最小修复；每项先补失败回归测试，再改代码。
2. 对 P0-02 单独覆盖首次启动配置矩阵，确保安全 false 不会被 DEFAULTS 覆盖。
3. 对 P0-01 验证本地记忆授权仍严格要求 owner 当前轮次与 willingness，且拒绝/过期/切换/取消均不泄露。
4. 对 P0-03 先明确经历身份与去重策略，再实现。
5. 跑 Windows Node 24 全量 CI 和 patch apply/overlay 比对；随后按同一真实 DSH harness 重跑宿主验收。P0 在全部必需项通过前保持未完成。
6. 不修改 main、不碰生产 profile、不打开外部动作总闸来“通过”验收。



## 8. P0 定向修复进展（2026-12-29）

已在 `codex/architecture-boundaries-audit` 分支实施首轮修复，未修改 main、未部署生产：

### P0-01 本地主人记忆读取与外部 Life 总闸解耦

- `index.js` 的本地私人读取 current-check 不再要求 `masterEnabled===true`，但仍要求当前主 Session、当前 owner turn、Life willingness scope 稳定、无已绑定平台账号抢占本地 scope。
- `localSessionWillingnessScope` 不再因外部 Life 总闸关闭而消失。
- `life-willingness.mjs` 只对严格限定的单一主 Session 私密记忆读取候选，在 master pause 时放行进入同一 willingness 决策；仍强制 `scene=main`、`trigger=main-session-private-read`、工具名为 `dafeiyu_memory_recall` / `dafeiyu_life_recall`、且候选数量恰为 1。合成 local scope 下其他候选仍被拒绝，外部账号读取仍要求 master、平台 ready 和 generation 匹配。
- 更新 `test/memory-boundary.test.mjs`，锁定上述边界，防止以后只删一处总闸检查而漏掉 scope 或 willingness 的第二层门控。

### P0-02 配置优先级

- 新增 `lib/config-precedence.mjs`，集中表达“明确保存的插件本地偏好 > DSH 显式 user layer > 宿主当前有效配置”的解析规则。
- `loadCfg` 有 settings descriptor 时，不再让未显式保存的 bootstrap defaults 覆盖 host effective config；明确本地设置仍优先，DSH user layer 仍优先于未显式本地值。
- settings descriptor 不可用时，以当前 `apply(ctx, config)` host config 为基线，只叠加明确保存的本地键及插件计算的 `pythonPath`，兼容旧配置的 touched-key 迁移。
- 新增 `test/config-precedence.test.mjs`，覆盖首次启动安全 false、显式本地偏好、DSH user layer、settings descriptor 缺失和空 `_set` 默认文件场景。

### 当前验证状态

代码与回归测试已提交到开发分支。GitHub Actions Windows Node 24 CI 已通过：103 个文件语法检查通过、发行补丁覆盖检查通过、隐私扫描通过、21 个测试文件共 136/136 通过；上游补丁应用也通过，dsh-dafeiyu-life@2.8.7 的 45 个文件及 dsh-onebot-qq@0.12.1 的 28 个文件均与 overlay 逐字节 LF 归一一致。**这只证明静态/离线与发行补丁完整性，不代表真实宿主验收已通过。** 仍须由本地 AI 在隔离 staging 上执行真实 DSH harness，重点验证：
1. `masterEnabled=false` 时主 Session 本地记忆读取能进入 willingness，允许时能返回内容；
2. 明确拒绝、取消、旧轮次、Session 切换和账号绑定变化仍无正文泄露；
3. 所有非私密本地 Life 候选和全部平台/外部动作在 master pause 下仍 fail-closed；
4. 首次启动后有效配置与 scheduler snapshot 均保留宿主安全 false，且用户明确本地偏好可正常保留。


## 9. P0 第二轮修复（2026-12-29，等待 CI 与真实宿主复验）

根据 `P0_HOST_RUNTIME_ACCEPTANCE_REPORT_R2_20261229.md`，第二轮已实施以下代码修改：

### P0-01：完整本地私密读取授权链
- `decideOne` 使用局部 `decisionStillEnabled()`：只有当前 scope 仍一致，且候选是严格限定的单一主人主 Session 本地私密记忆读取时，才允许在外部 master pause 下继续；所有其他候选仍要求原 enabled gate。
- willingness 决策后的重复 enabled 检查改为同一局部判定，避免模型前后门禁语义不一致。
- `verify` 只对进程内保存的、目标完全匹配、未使用、未结算的 `session_private_read` proof 允许本地 scope 例外；其他 proof 仍要求 enabled 与原 admission check。
- `receipt` 对本地私密读取不尝试释放外部动作 admission token；scope 已变化时直接丢弃旧 proof。
- 保留当前 scope、owner-turn、Session 与取消/迟到结果检查；不扩大平台读取或写入权限。

### P0-02：真实 DSH 配置形状
- 新增 `readHostConfigValue` / `normalizeHostConfig`，安全读取 DSH accessor 对象的 `.get()` 值；getter 异常时保留安全 base，不使配置加载崩溃。
- 新增 `findPluginSettingsRow`，按已由真实宿主确认的 loader namespace `dafeiyu-life` 识别 settings descriptor，不再依赖已退役的 `perDay`。
- 新增测试覆盖 accessor boolean、mainSessionId、number、getter 异常，以及 descriptor namespace。

### 当前状态
- 第二轮代码和测试已推送至 `codex/architecture-boundaries-audit`。
- Windows Node 24 CI：**139/139 测试通过，0 失败**；语法检查、patch coverage、隐私扫描全部通过。
- 发行补丁应用验证：通过；dsh-dafeiyu-life@2.8.7 的 45 个文件、dsh-onebot-qq@0.12.1 的 28 个文件均与 overlay 逐字节 LF 归一一致。
- **尚未运行第二轮真实 DSH staging 验收；P0 仍未通过，不合并 main、不部署生产。**


第三轮真实宿主验收执行计划已整理至 `docs/P0_R3_REAL_HOST_ACCEPTANCE_PLAN.md`。本地 Windows AI 应按该文档执行，所有 NOT RUN 均不得计为 PASS。

## 10. R3 第三轮真实宿主验收与本地交付状态（2026-12-29）

已收到并审阅 P0_HOST_RUNTIME_ACCEPTANCE_REPORT_R3_20261229.md 与 R3_DELIVERY_SUMMARY.md。R3 在隔离 Windows staging、真实 DSH @deepseek-ai/dsh@0.3.0-rc.5、Node v24.22.3 上完成：

- A1–A4 本地私密记忆 willingness / proof / receipt / scope / owner / Session / generation / 非主人 / 非记忆边界：PASS。
- B1–B4 首次启动、重启、配置优先级、descriptor 缺失及安全 false 保留：PASS。
- 修复 4 个问题：本地 willingness scope 错误依赖 owner-contact 门；本地读取污染外部 admission；proof expiry 可被篡改；clampPatch 把宿主显式 false 强制改回 true。
- staging 清理后 Node 进程数为 0；生产 profile 只读 marker scan 0 命中；未写生产配置/记忆，未绑定真实平台账号，未执行 QQ/B站/电脑控制。
- 修复后本地 Windows Node 24 node scripts/check-all.mjs：143/143 测试通过；node scripts/verify-patch-apply.mjs：通过；Life 45 文件、QQ 28 文件 patch/overlay 一致。

### R3 提交尚未进入当前远端 PR

- 本地修复提交：b9cd79a69e45f6d32a0d328d30d9923fc0259671。
- 本地报告提交：e5a2dcf0312a44802ad39da50aac75238e508316。
- 本地提交基于当时分支 head 681ef484215926384641904e43286ef8bce1f3bf，当时 push 因 GitHub HTTPS 连接失败未送达。
- 当前远端 PR #13 分支已继续追加 P1 审计文档提交，最新 head 为 de2894a83ce391e9e0df96dc86225cf6564cd562。因此不能把本地 e5a2dcf 直接视为当前 PR 已包含内容；接入前必须基于当前 head 做三方核对/移植，重新生成发行 patch，并重跑 CI 与 staging 验收。
- 当前 PR #13 仍为 Draft，目标 base 为 codex/whole-project-consistency-upgrade，没有合并 main 或生产部署。

## 11. P1 Session / Runtime Context 首轮审查（2026-12-29）

新增 docs/P1_SESSION_RUNTIME_CONTEXT_AUDIT.md，并在 ARCHITECTURE_ROADMAP.md 中链接。审查范围为 QQ /task 的 AsyncTaskRunner、ChatBridge.launchTaskAgent()、ChatBridge.onSessionEvent()、canEditFiles()、memberToolTier()、tools.js 和 task-workspace.js。

### 已确认的源码边界问题

- /task 入口要求 adminUsers 中的管理员从本人私聊进入；队列出队、Agent 创建完成和工作区准备后启动前会再次核验管理员。这些现有保护必须保留。
- 任务 Agent 使用独立 Session；任务运行器维护自己的 bySession，但 bridge 的 QQ 角色门禁依赖 ChatBridge.registry.bySession。
- 进一步核对 launchTaskAgent() 后确认：任务 Agent 的 setup 不调用 registerTools(agentCtx)，因此当前源码不能证明任务 Agent 实际获得了 QQ 插件 qq_* 工具；此前把 memberToolTier() 未映射 Session 的 all fallback 直接认定为任务工具绕过，属于过强推断，已在 P1_SESSION_RUNTIME_CONTEXT_AUDIT.md 更正。
- 仍需核实任务 Agent 所挂载的 DSH preset 是否暴露 shell、文件编辑、桌面/电脑控制等高权限宿主工具，以及这些工具是否在每次调用时重新检查 adminUsers。当前代码显示 runner 只在 launch/start 前检查管理员，没有展示启动后的宿主工具级实时撤权门禁。该项是高优先级 P1/P2 运行时授权验证缺口，尚未证明真实利用路径。
- 还发现任务通知的 notified=true 在发送前持久化，发送失败时后续 notifyPending() 可能不会重试；这需要先定义确定失败/结果未知/成功的送达语义，不能盲目改成重复发送。
- _handleStart() 在持久化任务后等待回执发送再调用 _pump()；传输阻塞可能延迟派发，需补充 bounded transport 行为验证。

### 当前代码状态与门禁

- 已实现第一版 per-Agent task tool guard：task-profile.js 提供 createTaskRuntimeGuard，bridge.launchTaskAgent() 在 DSH Agent setup 中注册 agentCtx.tools.guard；实时复核 exact Session、adminUsers、private owner/chat、bot selfId、task lifecycle、deadline 与 AbortSignal。
- Windows Node 24.24.0 GitHub Actions 对提交 15f13b0e 全部通过：150/150 离线测试（22 文件）、patch coverage、privacy scan、Life 45 文件 patch/overlay 一致、QQ 28 文件 patch/overlay 一致、native ESM memory runtime integration。
- 这是首个代码级执行边界修复，不代表完整 RuntimeContext 已完成，也不代表真实 DSH 宿主授权链已验收。仍需隔离 staging 实测管理员运行中撤权、两名管理员隔离、普通用户/群聊拒绝、账号变化、取消和 Agent/workspace 清理。
- Guard 阻止撤权后的后续工具 dispatch，但不会自动中断已经开始执行的工具；需在真实宿主确认取消信号传播，并评估可靠的 policy-change cancellation hook。

### 下一步

1. 先在可运行 Windows Node 24 的项目工作区，把本地 R3 提交与当前远端 head 三方核对并移植；重新生成 patch，再验证当前 head 的 R3 回归与 staging。
2. P1 先补任务 Session 在工具门禁处的权限回归：运行中撤权、unknown task Session、两名管理员隔离、非管理员/群聊拒绝、Web trusted fallback 不回归。
3. RuntimeContext 统一身份、渠道、账号 generation、Session/turn/task、取消与生命周期；对 QQ 工具及宿主电脑/文件高权限工具使用同一可信任务上下文，未知任务 Session fail-closed。
4. 解决任务通知送达语义和回执阻塞，但不以牺牲 exactly-once/避免重复消息为代价盲目重试。
5. 完成上述 P1 后再进入 P2 统一权限与行动执行内核。P0/P1 未达到各自退出条件前，不合并 main、不部署生产。


## 12. P1 implementation path confirmed against pinned DSH source

To avoid designing against the wrong DSH release, checked the exact upstream source tag for the staged runtime: deepseek-ai/deepseek-harness tag dsh-v0.3.0-rc.5, commit 42235f1263a2e7bd2e07617d27f498dcbb77a261.

The pinned source confirms:
- Agent creation supports a setup(agentCtx, agent) callback; agentCtx owns per-Agent registrations and their disposal.
- agentCtx.tools.guard(guard) is available. It runs after extensible pre-execute policy/approval and before dispatch; denial is monotonic.
- ToolExecution carries exec.agent and exec.signal, enabling exact Agent/Session binding and cooperative cancellation checks.

P1 should therefore prefer a per-Agent guard installed in launchTaskAgent() over a global permission switch or prompt-level instruction. The guard closure must bind the exact task/owner/private chat/Session and re-read adminUsers on each tool dispatch. It should deny all task Agent tool calls when owner membership, task lifecycle, Session identity, cancellation or account generation is invalid. This blocks subsequent tool dispatches; an already-running side effect still needs cooperative cancellation via AgentHandle.cancel()/exec.signal and, if available, a reliable policy-change event.

No implementation is claimed yet. The actual installed 0.3.0-rc.5 package tree must be checked in the Windows staging profile before coding, then code + tests + regenerated patch must be one atomic change. See P1_SESSION_RUNTIME_CONTEXT_AUDIT.md §12 for the exact design and source paths.


## 13. Token 成本真实计量（2026-12-29）

新增 TOKEN_COST_OBSERVABILITY_PLAN.md，并链接在 ARCHITECTURE_ROADMAP.md。现状核对结果：

- Life model-invocation-journal 已按账号记录 scene、trigger、provider、model、reasoning effort、duration 和成功/失败类别；它明确不保存 prompt/reply/凭据/原始错误，但 tokenUsage 当前固定为 not-reported。
- Life model-usage 仅记录插件发起的 task-launch 次数；模块注释和 API note 明确指出它不是 Provider API 请求数或 Token 消耗。
- QQ /task 已有 readTokenUsage() 的有限采集路径；普通 QQ foreground Agent 与所有其它路径的完整覆盖仍需核实。
- DSH 0.3.0-rc.5 的 LLM StreamChunk 明确定义 usage chunk，包含 inputTokens、outputTokens、cacheReadTokens、cacheWriteTokens 等分项；usage 在 finish 前发出。当前 Life host-model-call.mjs 只消费文本/finish，没有把 usage chunk写入 invocation journal。

建议先做观察性改动：在 Host stream 边界保留 provider-reported usage，按 attempt 记录，不增加模型调用、不保存 prompt/reply、不改 Life 调度。成本只能在模型/日期/币种价格表和计数语义均明确时计算；缺失则保留 unknown。至少采集 24–48 小时真实数据后，再评估任何优化。

明确不做：不把 Life 周期性自主思考改成事件驱动，不减少情绪/兴趣/主动回忆，不降模型或强制压缩推理；先消除重复调用、失败重试浪费和上下文重复，再看真实花费与鲜活度价值。

## 14. 当前远端交接基线

- 当前 PR #13 仍为 Draft，base 为 codex/whole-project-consistency-upgrade。
- 当前远端 head：c290546b02e21b6f0c4955b04b6f67c64e066c28；当前 PR 38 个变更文件、201 个 commits（截至本次查询）。
- 新增仓库交付材料：P0_HOST_RUNTIME_ACCEPTANCE_REPORT_R3_20261229.md、R3_DELIVERY_SUMMARY_LOCAL.md、P1_SESSION_RUNTIME_CONTEXT_AUDIT.md、TOKEN_COST_OBSERVABILITY_PLAN.md。
- 当前远端分支只包含 R3 本地验收报告和交付状态文档，不包含本地 b9cd79a 修复提交本身。R3 修复仍需从本地提交移植到当前 PR head、重新生成两个上游包 patch，并复跑 CI/staging。
- 当前 P1 只有源码审计和设计，没有代码实现；临时 overlay-only 原型已回退以维持 patch/overlay 一致。
- 当前 roadmap 已更新到 P1 guard API 设计和成本计量先行原则。最新 head 的 CI 仍需以 Actions 实际结果为准。


## 15. RuntimeContext 契约草案

新增 RUNTIME_CONTEXT_CONTRACT.md，作为 P1 设计草案，明确 actor/channel/conversation/account generation/session/turn/task/execution/trace 的身份分层、可信构造、每个执行边界的验证时机、生命周期状态机、诊断 trace 与授权分离、通知送达状态和兼容迁移要求。

该文档是 proposed contract，不代表实现。其 DSH 集成建议采用 0.3.0-rc.5 的 per-Agent setup + agentCtx.tools.guard；在 Windows staging 确认实际安装树与 API 一致前，不做生产代码假设。
\n\n### R3 移植完成记录\n\nR3 修复内容现已进入 PR #13 分支，最终验证 head 420f49bd063ea3c6c19bb9dbb6330b479c2c0e1c。CI run the GitHub Actions run for commit 420f49bd SUCCESS：103 文件语法检查、patch coverage、136 文件隐私扫描、143/143 离线测试、Life 2.8.7 45 文件 patch apply、QQ 0.12.1 28 文件 patch apply 和 native ESM memory runtime integration 全部通过。原本地 staging 报告与当前分支的 R3 overlay 代码内容一致；未合并 main 或部署生产。\n\n\n### P1 第一版 guard 当前状态\n\n提交 15f13b0e 已将 per-Agent guard 接入 QQ /task Agent；Windows Node 24 CI 150/150 测试通过，两个上游包 patch/overlay 一致。当前只完成 dispatch 前的实时授权校验，真实 DSH staging 尚未执行，不能宣布 P1 完成。下一步必须在隔离宿主里验证管理员在两次工具调用之间被撤权后，第二次调用被拒绝；同时验证在途工具的取消边界。\n

## 最终交付入口

完整交接总文档已汇总至 [FINAL_HANDOFF_20261229.md](./FINAL_HANDOFF_20261229.md)。后续 GPT-6.3 应先读取该文档，再按其中的 P1 真实 DSH staging 验收顺序继续；不应重复 R3 已完成的修复或提前改变 Life 自主调度节奏。


### 2026-12-29 — Life 模型调用覆盖审计

- 检查 index.js 中 hostText / invokeMemoryPrompt / invokeInteractionPrompt 的真实调用链，以及 autonomous-planner.mjs、life-reflection.mjs 的主要调用点。主 Life Host 路径已集中经过统一 wrapper；自主规划主决策、续接/重选、视频回访/追问与重试、反思初始/追问均走 invokeInteractionPrompt；记忆检索/整理走 invokeMemoryPrompt。
- 两类 wrapper 已采集 provider usage snapshot、scene/trigger、provider/model、reasoning effort、wrapper duration、admission、账号 scope 和结果状态。无需再造第二套覆盖主 Life 的采集器。
- 覆盖边界：模型连接自检明确排除常规统计；memeRules 通过 hostText 直接调用，尚未写入 journal；QQ /task 单独使用 Session 累计投影，不能直接与 Host journal 相加。
- 现有 dailySummary 仅输出总量与宽泛分类，缺少 per-scene/per-route token 归因、队列等待与 Provider 执行分段耗时。durationMs 是 wrapper 总耗时，不等于 Provider 纯耗时。journal 只保留 current + one rotated file，统计代表保留记录覆盖率而非全生命周期账本。
- 详见 TOKEN_COST_OBSERVABILITY_PLAN.md §13。此次仅源码审计和文档更新，无代码改动、无测试执行、无生产行为调整。
- 计划审计提交：aa8932307040f08dfd85e69a2b25e55b3d5afafb；交接文档提交：dde72705a94a08bf53d44b04b588cd5662ecccb5。


### 2026-12-29 — 被动 Token 汇总第一批代码实现

- `model-invocation-journal.mjs` 新增有界 `byScene` / `byRoute` 汇总，保留原 dailySummary 顶层字段；每组包含成功/失败、用量报告/缺失、各 Token 字段样本数与合计、wrapperDurationMs count/sum/max/固定区间直方图。
- 分组 key 经过 SAFE 校验，最多 12 桶，溢出并入 other；未知用量保持 null，样本数用于区分未报告与实际零值，聚合溢出保持 null。
- `test/model-usage-journal.test.mjs` 增加分组和耗时直方图断言。
- 提交：`f768922`、`50a3add`、`b7141cd`、`becadb8`、`ad3d116`；方案文档 `137a104`；统一交接 `1d5fc9a`。
- 尚未在本环境执行 Node 测试或 Windows CI，当前标记为“已实现、未验证”。wrapperDurationMs 包含调度等待与调用后检查，不代表 Provider 纯执行时间。QQ Session 用量仍单独统计。
- 未调整模型、推理强度、调度、Life 自主节奏、情绪兴趣或记忆策略；未部署生产。


### 2026-12-29 — Token 汇总 CI 失败定位与修复

- 检查 Windows Actions run `run-A`：语法 135 文件、patch coverage、privacy scan 均通过；离线测试 260/261，唯一失败 `test/model-usage-journal.test.mjs`。根因：`byRoute` 的合法 `provider/model` 组合键包含 `/`，被原 SAFE 单标识校验拒绝，导致 `byRoute.unavailable` 不存在。
- 修复为只允许两个独立 SAFE 标识符之间出现单个 `/`；不符合格式的键仍进入 `other`。测试改为断言 `unavailable/unavailable` 分组。
- 修复提交：`a862863`、`38046d1`。尚未取得修复后 Windows CI 结果，当前仍标记未验证；需要 PR #15 Actions 复跑并确认全门禁通过。
- 不涉及模型、人格、调度、记忆或自主行为修改；未合并 main、未部署生产。


### 2026-12-29 — Token 汇总分组边界二次加固

- 二次审查发现分组上限存在边界问题：先写入 12 个普通 key 后才出现 `other`，会变成 13 桶。现改为预留 `other` 槽位，包含溢出桶总数最多 12。
- 对 `__proto__`、`constructor`、`toString` 等原型敏感 key 不作为普通对象属性，统一折叠到 `other`，避免摘要生成异常。
- 新增 20 组数据的边界回归测试，验证 byRoute/byScene 均不超过 12 桶且溢出数量正确。
- 提交：`01e4d4b`、`9811ec7`、`b16d73a`。最新 head 尚无 GitHub Actions run，修复未验证；必须等待 Windows Node 24 CI 后再标记通过。


### 2026-12-29 — memeRules 模型调用纳入被动用量统计

- 将 `invokeMemeRulesUpdatePrompt()` 纳入现有 account-scoped journal，记录解析后的 provider/model、provider usage、wrapper duration、结果/失败与 admission 标记；不增加模型调用，不记录 prompt/reply，不新建第二套账本。
- `dailySummary()` 新增 `memeRules` 明确计数，byScene/byRoute 同时归因 Token。为兼容旧口径，`professional` 仍包含该类调用，因此 `memeRules` 是其重叠子类，不能与 professional 相加。
- 新增独立测试覆盖 memeRules 分类及路由/场景 Token 归因。提交：`e3b73de`、`0052172`、`5cfe203`。
- 先前 Windows CI `run-B` 启动时尚未包含本批代码；最新 PR head 还没有新 run，仍待 Windows CI 验证。


### 2026-12-29 — CI 发现路由正则转义语法错误并修复

- Windows CI run `run-B` 在语法检查阶段失败：`model-invocation-journal.mjs` 的 provider/model 组合正则把 `/` 前的反斜杠重复转义，导致 JavaScript 正则字面量语法错误；测试阶段未执行。
- 已修正为单个转义符，提交 `72462f3f0c3be5da7f8e6f2bb3577d444b144eaa`。
- 新 Windows CI run `run-C` 已创建，当前排队/执行中；未取得最终结果前不得标记通过。


### 2026-12-29 — 耗时统计原型暂缓，恢复已验证补丁基线

- 尝试新增 invocation ID、调度等待、Host 准备、首个流 chunk 和完整流耗时统计；在验收前主动撤回。
- 原因：按 GitHub `v2.8.7` 标签重新生成 Life 补丁后，无法应用到 CI 实际固定的 npm `dsh-dafeiyu-life@2.8.7` 包，说明 GitHub 标签与 npm 发布包不能直接视为同一补丁基线。
- 已恢复上一轮已验证的 overlay、测试和发行补丁；耗时原型未进入发行代码，不改变模型、人格、记忆或自主生活行为。
- 上一轮 Windows CI 的 263/263 及固定上游补丁验证只证明旧基线；当前恢复提交仍需重新跑 CI。后续必须先取得 `verify-patch-apply.mjs` 使用的精确 npm tarball/gitHead，再基于该版本制作最小补丁，不能再用 GitHub tag 代替。


### 2026-12-29 — 分阶段耗时统计恢复，精确发行补丁通过

- 找到 2.8.7 精确源码基准 `f51b0e4be73e8995395e95dfa8e7a5ee6da63a4a`（该提交 package.json 版本为 2.8.7），不再使用不匹配的标签源码。
- 修正补丁生成器：文件以换行结尾时，移除 split 产生的虚拟空元素，避免 EOF 上下文多算一行。
- 恢复被动统计：每条 wrapper journal 记录 UUID、原 scheduler 准入等待、Host helper 准备时间、首个 stream chunk 到达时间、DSH 暴露流完整 wall time。明确不冒充 Provider attempt ID 或 Provider 内部推理耗时；数据可空、有界，不记录 prompt/reply。
- Windows CI run 583 全部通过：语法 135 文件；补丁覆盖 Life 49 / OneBot 28；隐私扫描无命中；离线测试 **265/265**；固定补丁应用后 Life 50 / OneBot 28 文件逐字节 LF 归一一致。
- 成功 run 中包含临时诊断输出，随后已删除 `verify-patch-apply.mjs` 的临时代码；最终 head 仍需干净 CI 再验一次。未改模型/推理强度/提示词/调度策略/自主生活/记忆/人格。


### 2026-12-29 — 分阶段耗时统计最终干净 CI 通过

- 移除 `verify-patch-apply.mjs` 临时诊断输出后，Windows Node 24 CI run 586 再次全门禁通过。
- 语法 135 文件；Life/OneBot 补丁覆盖 49/28；隐私扫描无命中；离线测试 265/265；固定补丁应用后 Life 50 / OneBot 28 文件逐字节 LF 归一一致。
- 当前耗时统计实现、测试和发行补丁均已验证。仍未覆盖真实 Provider 用量/时延、Provider 内部重试次数、价格匹配、QQ 前台逐回合用量，以及 24–48 小时真实观察。未部署、未合并 main。


### 2026-12-29 — QQ 前台 Token 覆盖审计

- 核对 DSH 0.3.0-rc.5 token-meter 源码：`tokenUsage` 是按 Session 累计的四个互斥桶；同一 turn/step 的 stream sample 会被最终 assistant/message 替换，`llm/retry-started` 会关闭替换槽，使重试单独计入。因此 settled projection 是 Session 累计快照，不是单次 Provider attempt。
- QQ `/task` 已在独立 task Session idle 后读取累计快照；普通 QQ 前台 `ChatBridge.onSessionEvent()` 目前没有记录 token 用量，是覆盖缺口。
- 安全实现应在 turn/start 取基线、turn/end 取最终快照，仅当 Session ID/账号 generation 未变且各桶单调时记录 per-turn delta；缺失、重置、回退或重绑均记 unknown 并重置基线。需要独立有界隐私安全 journal；先确认 npm 0.12.1 精确源码基线再改 OneBot 补丁。本轮未改 QQ 生产代码。


### 2026-12-29 — 最新 CI run 593 全门禁通过

- 新增失败流耗时采集回归与 QQ projection 来源审计后，Windows Node 24 CI run 593 通过：语法 135 文件；Life/OneBot 补丁覆盖 49/28；隐私扫描无命中；离线测试 265/265；固定补丁应用后 Life 50 / OneBot 28 文件逐字节 LF 归一一致。
- 耗时 observer 已覆盖成功/失败流、observer 隔离、UUID 唯一、分段聚合与非法值拒绝。
- QQ 前台逐回合用量仍是明确缺口；下一步是基于同一 Session 的累计 projection 起止快照构建隐私安全 delta journal，先确认 npm 0.12.1 精确上游包基线。
