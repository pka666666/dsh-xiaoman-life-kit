# 架构迁移台账

动态记录，依据 XM-20261229-A 与第 04 册；不修改设计。初始记录为静态抽查，不是完整依赖审计。候选证据：[CI #836](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52533574581)。

| 职责 / 任务 | 当前路径 | 目标归属 | 结构状态 / 下一步 |
|---|---|---|---|
| 依赖与注册 / T01 | overlay、shared、安装包及动态连接 | 可复现依赖与注册清单 | 缺证；解析完整安装包，列注册/释放与状态写入者 |
| 计量 / T02 | QQ、Life、后台任务观测 | 独立观测接口 | 待整合与验证观测失败不影响业务 |
| 身份 / T03 | QQ authority、bridge、Host guard | 可信入口与执行内核 | 候选存在；实际调用链及撤权待复核 |
| 约定 / T04 | life-agreement application/kernel、QQ bridge | 唯一有效约定内核 | 候选存在；旧写入者及运行时接线待复核 |
| 自主经历 / T05 | life-passive-agreement-evidence、Life index | 生活应用与独立观察/投递接口 | 证据准入候选；完整生活链未接通 |
| 任务 / T06 | async-task-runner、ChatBridge.launchTaskAgent、tools | 行为应用/内核与宿主执行适配 | 仍依赖 QQ bridge；核查可信当前轮、目标版本、执行与通知归属 |
| 联合路径 / T07 | 当前集成候选 | 按需协调、独立执行 | 未执行，不放行 |
| 记忆、对话、生活扩展、复杂任务、表达 / T08–T12 | 待完整基线 | 第 04 册对应边界 | 前置未满足，不提前迁移 |
| 恢复、成本、切换、交付 / T13–T16 | 待完整基线 | 原任务要求 | 未放行 |

## 单项迁移记录模板

- T/S、基线与候选 commit：
- 原入口、调用者、状态写入者及实际动作：
- 目标职责、窄接口、唯一决定者：
- 迁移调用者、删除旧逻辑、剩余兼容调用者与退场条件：
- 功能、结构、安全、发行、真实环境、体验、成本证据分别记录（不适用须说明）：
- 独立审查者及结论（未审明确标记）：
- 回退点、未决风险、下一步：

## 门禁实施状态

现有 check-all 执行语法、补丁覆盖、隐私、离线测试；发行 CI 另验安装一致性。完整架构门禁尚未实现。按第 04 册先建立完整依赖图及动态连接清单，再建立有正反例的禁止依赖、循环、锁定指纹检查；状态归属、运行时释放及旧路径退出结合测试与独立审查。禁止用文件行数替代结构证据。

## T01/T04/T06 静态调用链复核（2026-12-29）

基线 CI #856：438 JS 模块、1104 内部边、667 外部引用、6 动态候选、0 已识别相对依赖未解析；三组循环已登记于 scripts/architecture-boundaries.mjs。词法扫描不是完整解析。七个显式分类模块未报告越界。新阻断规则 commit 7678ab2 尚待确认。

| 路径 | 当前决定/写入者 | 注册与释放证据 | 结构结论 |
|---|---|---|---|
| T04 QQ 约定 | bridge.invokeOwnerAgreement → captureAgreementOwnerTurn → channel.applyOwnerAgreement → Life application → kernel.save | bridge.installChannelScope 仅主人私聊注册 tracker、inbox inserted/claimed、约定工具；依赖 agentCtx 生命周期，尚未证明重载释放 | 单一约定写入候选可复用；真实 claimed-turn 待验 |
| T06 任务补充 | tools.registerTaskFollowupTool → runner.followup → bridge.launchTaskAgent 返回的 handle.followup → agent.followup；runner 更新 followupCount 并持久化 | installChannelScope 对 QQ agent 注册；工具注册返回 disposer，调用处未显式保存；宿主 scope 释放待核 | **未通过**：工具从 session 映射 chatId 并推导 userId，未证明当前可信发起轮；模型 instruction 未与真实请求绑定；任务 Agent 与前台 Agent 区分需查证 |
| T06 执行生命周期 | runner 管理任务、active handle、取消、持久化；bridge 创建宿主 Agent、工作区、执行 guard、释放 | runner dispose 与 bridge handle.dispose 均有防重；真实释放计数及撤权待验 | 可复用 runner 状态所有权，需将宿主执行适配从 QQ bridge 收敛；不能仅移动函数 |

下一步先补任务追加的可信轮次与前台身份边界，复用 T04 tracker 的可共用来源证明但不把所有管理员限制为 Life 主人。未取得真实 Host 证据前不得宣称通过。此记录未确认实际越权已发生。

## T01 门禁回归补证（2026-12-29）

候选提交 `b54dc26ea5ce48c81f0a9d586d9375023a34e8a8`：补充行为内核禁止依赖、历史循环与新增循环区分、实际分类路径的违规边三个测试。仅修改测试，不改变运行时、发行补丁或锁定设计。尚未取得本提交 CI 结果，独立审查待执行。T01 仍部分完成；后续核对完整发行依赖图、未分类模块、动态注册/释放和唯一状态写入者。实机回放暂缓，不放行 T07。


## T01 Windows 依赖解析修复

CI #865（5633c6e）324/325：CommonJS 目录索引解析失败。提交 `7cd32bc5ae5e206dafcb4db45cda1396485a1086` 改用 path.join 构造目录候选，复用现有失败回归。[CI #866](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52539933384) 查询时运行中，独立审查未执行。词法扫描仍有多行导入、注释、动态表达式及跨包解析缺口；待评估 AST 解析及固定开发依赖接入。T01 不放行，实机暂缓。


## T01 AST 审计准备（2026-12-29）

CI #866 已通过全部 Windows Node 24 门禁及发行一致性。分类覆盖报告及专项测试候选 9d16b1d，CI #870 尚运行。下一步采用可注入解析器的独立 AST 审计，优先评估 Acorn，保留无 npm 依赖的 check-all；不修改业务、运行时依赖、发行补丁及设计。原调用链 verify-patch-apply → scanDependencies → architectureRegressions 保留；AST 先作并行证据，不自动批准新发现循环或替代原门禁。测试多行导入、注释/字符串误报、动态表达式、解析失败；解析失败不得静默降级。回退点 9d16b1d。独立审查未执行。


## T01 AST 并行发行审计增量

CI #870 分类覆盖回归、#875 Acorn 8.15.0 真实解析专项均 SUCCESS。候选 a8e3be54 在完整补丁发行根目录并行生成词法及 AST 图，CI #878 查询时运行中，归档尚未核实。62f6ed23 补充实际图解析、循环及解析失败回归，待 CI。AST 发现的结构差异暂作审计证据，不批准历史循环；require 遮蔽、包 exports、动态注入、唯一写入者仍待核。独立审查未执行，T01 不放行。无业务运行时、发行补丁或设计修改。


## T01 首次完整 AST 发行图证据

候选 a8e3be54 的 [CI #878](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52540707365) SUCCESS，已核对日志及 [双图归档](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52540707365/artifacts/18153585673)。词法/AST：节点 438/438、内部边 1104/1105、外部引用 667/666、未解析 0/0、动态候选 6/4、循环组 3/3。AST 已分类禁止边及循环扩张均空。分类仅 7/438，431 未分类，登记缺失 0。差异具体边尚未逐条核对，不能据此证明完整运行时图或历史循环合格。下一步核对双图差异及实际模块职责、状态归属、注册释放；独立审查未执行，T01 不放行。


## T01 AST 结构热点复核（归档 CI #878）

已下载并检查归档 dependency-inventory-ast.json（CI #878 归档产物）。这份 #878 报告没有逐条词法/AST differences 字段，不能替代后续 #882/#895 产物；但可用于确定审查热点：

- AST 静态图 438 nodes、1105 内部边、666 外部引用、0 未解析静态相对引用、4 动态候选、3 个 SCC。
- 最高出度：Life index.js 284、QQ bridge.js 43、Life autonomous-planner.mjs 38、owner-dm-agent.mjs 19。入口高出度可能是装配，也可能混入业务决策；不得整文件豁免，需按函数/副作用分段核对。
- 最高入度：storage-location.mjs 35、storage-layout.mjs 31、durable-file-lock.mjs 24、context-budget.mjs 21。先确认这些是稳定基础设施接口，还是业务规则/可变状态被广泛耦合。
- 三组 SCC 的具体边已从 AST 图展开：cold-state-snapshot ↔ storage-migration-queue ↔ portable-disaster-queue（4 条边）；storage-location ↔ storage-vision-cache-access（2 条）；QQ prompt-setup ↔ prompt（2 条）。全部登记为未批准历史循环，后续逐组判定共同不变量并拆边，不以“未扩张”作为通过。
- 四个动态候选：Life hostdeps.mjs:88、selfcheck.mjs:63、QQ client.js:88、gif-sheet.js:20。QQ client 的候选为按常量模块 ID require('@deepseek-ai/dsh-client-ui-primitives')，注释称宿主 static seed 注入；必须将它登记为宿主动态依赖契约并验证 fallback。其余两个 upstream package 内候选尚未逐项解析。动态候选不得从静态外部引用清单中遗漏。
- 此轮仅做 AST 图证据分析，尚未给未分类模块贴职责标签；分类仍 7/438，不能按文件名或度数自动分类。

## T06 管理员可信轮次与 Life 主人授权解耦候选

集成分支候选提交：32e78416、28096e8e、7920bba4、50fc69ad、5fdeb825。发现并修正此前耦合：后台任务追加工具原先复用 captureAgreementOwnerTurn，其来源票据的有效性闭包还要求 Life owner chat 的 Symbol 通道和 channel.getOwnerId() 同时可用；因此 Life 通道故障会使配置中的 Life 主人无法使用本应由 adminUsers 授权的任务追加。现在：
- 来源票据仍要求精确 OneBot 私聊原始事件、同一 host dispatch/claim、消息 ID/内容、当前 adminUsers、当前 bot ID 与 account generation。
- 通用任务追加改用 captureTrustedAdminTurn；有效性闭包不再查询 Life channel 或要求 Life owner 身份。
- invokeOwnerAgreement 仍单独要求 lifeOwnerQQ 匹配会话，当前 Symbol channel 与传入 channel 为同一对象，并且 channel.getOwnerId() 等于配置主人；不把管理员资格扩张成 Life 主人资格。
- test/wiring.test.mjs 与 test/identity-boundary.test.mjs 已补结构回归。Windows CI #895 对提交 a762978 正在执行，尚未取得结果；不得提前判定此候选通过。真实 Host 撤权、后台 Agent 追加及 Life channel 故障场景仍待实机复验。


## CI #904：发行补丁闭环恢复及 AST 差异初审（2026-12-29）

- CI #904（Windows Node.js 24）SUCCESS。语法、补丁覆盖、隐私扫描、327 项离线测试、Life/OneBot pinned npm tarball 补丁应用、逐文件 LF 归一比较、AST 提取/发行依赖审计、Session handover 隔离测试全部通过。
- T06 代码曾先只更新 overlay，导致 CI #900 检出发行产物不一致。已新增 `patches/dsh-onebot-qq-final-sync.patch`，并让 `verify-patch-apply.mjs` 和 `verify-patch-coverage.mjs` 都纳入最终增量层。该层覆盖 bridge.js 的 trusted admin turn / Life owner 双路径，以及 tools.js 的 task follow-up 调用。CI #904 实际从 npm 发行包顺序应用 base patch、overlay-sync patch、final-sync patch 后，OneBot 33 个 overlay 文件逐字节 LF 归一一致；Life 54 个文件也通过。不得回退为只测 overlay。
- AST 发行图：438 nodes、1105 edges、666 external、0 unresolved、4 dynamic、3 cycles；禁止边 0、扩张循环 0。词法图为 438/1104/667/0/6，差异必须保留，不应把词法和 AST 数字合并。
- AST/词法差异初审：AST 检出 cold-maintenance.mjs -> cold-state-snapshot.mjs 一条词法漏报边；portable-disaster-queue.mjs 中 node:fs 和 node:worker_threads 的词法计数各比 AST 多 1，node:sqlite 仅词法命中；cold-state-snapshot.mjs 与 runtime-log-archive.mjs 的 node:fs 由 AST 检出而词法漏报。优先按 AST 语法树为真实静态 import 依据，词法命中保留为待核实文本线索。
- 词法动态候选 6 条、AST 动态候选 4 条。已确认 qq-durable-store.mjs:117 的词法候选实际落在 `// ---- legacy import (once) ----` 注释，属词法误报；fonts.js:278 不在当前 overlay，需从 pinned npm 包复核，不能擅自认定误报。AST 四项：Life hostdeps.mjs:88、selfcheck.mjs:63；QQ client.js:88（常量模块 ID `@deepseek-ai/dsh-client-ui-primitives`，宿主 static seed + fallback shim 契约）；gif-sheet.js:20。后两项以外的三个动态调用仍需查明调用表达式、允许模块集合、失败回退和运行时路径。
- 三组 SCC 保持不变且无扩张：cold-state-snapshot / portable-disaster-queue / storage-migration-queue；storage-location / storage-vision-cache-access；QQ prompt-setup / prompt。它们仍是未批准历史循环，不因 CI 通过而视为架构合格。
- 分类覆盖仍为 7 classified / 431 unclassified。CI 通过仅表示没有新增已分类边界违规和循环扩张，不表示 T01 分类完成或架构验收完成。
- 发行双图证据已由 CI #904 归档；完整报告包含 `differences`，应以该归档作为本轮差异审查基线。

## T01 AST 词法差异复核（CI #906）

- 已将 QQ final-sync 补丁转换为标准 `diff --git` 文件头，修复发行产物与 overlay 不一致；CI #906 Windows 完整门禁成功，发行补丁逐字节 LF 归一一致，Acorn AST 提取与图集成 fixture 通过。
- AST 图：438 nodes、1105 edges、666 external、0 unresolved、4 dynamic、3 SCC；词法图：438 nodes、1104 edges、667 external、0 unresolved、6 dynamic。差异已逐项输出：AST 多识别 `cold-maintenance.mjs → cold-state-snapshot.mjs`；词法扫描对 `portable-disaster-queue.mjs` 的 `node:fs` / `node:worker_threads` 重复计数，并多计 `node:sqlite`；AST 在 `cold-state-snapshot.mjs` 和 `runtime-log-archive.mjs` 中识别词法漏掉的 `node:fs` 引用。无未解析相对引用。
- 动态候选差异：词法额外报告 `qq-durable-store.mjs:117` 与 QQ `t2i/fonts.js:278`，AST 未识别为动态导入；需逐项查看源码语法判定是词法误报还是 AST 提取器漏项。AST 确认的 4 项为 Life `hostdeps.mjs:88`、`selfcheck.mjs:63`，QQ `client.js:88`、`gif-sheet.js:20`。后两项仍需记录宿主模块/资源动态加载契约和 fallback 行为。
- 三组 SCC 未变化，均未批准：cold-state-snapshot / portable-disaster-queue / storage-migration-queue；storage-location / storage-vision-cache-access；QQ prompt-setup / prompt。`architecture-regressions` 仅证明本轮未新增禁边/扩张循环，不代表历史 SCC 已验收。
- 当前职责分类仍 7/438（431 未分类）；边界扫描为空仅表示没有命中现有机器规则，不构成完整结构验收。下一步是解释上述词法/AST 差异、审查 SCC 具体职责与拆环方案，再逐步建立有证据的模块职责分类和状态唯一写入者清单。


## T01 分类增量复核（CI #911）

经检查 `owner-dm-agent.mjs` 的导出 `createOwnerDmAgent`、Agent step 选择/续聊/外联能力与依赖方向，登记为 `behavior-application`；经检查 QQ `tools.js` 的工具注册、OneBot 参数适配、授权接口调用与输出转换，登记为 `channel`。新增分类回归。CI #911 对此版本验证：分类 9、未分类 429、缺失分类 0；已分类边界违规 0、循环扩张 0；328 项离线测试全部通过，Life 54/54 与 OneBot 33/33 发行文件一致。

不整文件分类 Life `index.js`（292 imports，职责跨度大）和 `long-term-memory.mjs`（记忆应用、身份记忆内核委托及其他持久化职责混合）。这两项需按公开操作、写入者和调用点逐段登记。三组历史 SCC 仍未批准；四个 AST 动态候选仍需完成契约核对。T01 不关闭。


## T01 分类增量复核（CI #912 后续候选）

- 依据实现而非文件名，将 `life-passive-agreement-evidence.mjs` 登记为 `behavior-application`：它接收受信观察适配器的只读投影，核对当前约定/版本与证据范围，再调用行为内核的 `checkOpportunity`；显式 retention use case 委托内核 `retainOpportunity`，不自行持久化、不浏览、不调用模型、不发送。
- 将 `qq-owner-agreement-gate.mjs` 登记为 `channel`：它只验证 QQ→Life 的当前主人私聊轮次、绑定主人、开关与生命周期，再转发到 Life 约定应用；不拥有约定状态或领域决策。
- 已为两个真实路径新增分类锁定测试。此次仅补分类证据与测试，不改运行时行为、配置、持久化格式或发行补丁。CI 尚待本次提交验证。
- 分类覆盖从 9 增至 11；其余模块仍未分类，不将这两个模块的局部审查外推为整个行为/接入层已完成。历史 3 组 SCC 仍未批准；T01 不关闭。


## T01 分类增量复核结果（CI #913–#915）

- CI #913（分类映射提交）与 #914（分类回归测试提交）均为 Windows Node 24 SUCCESS；CI #915（文档更新后的当前候选）也为 SUCCESS。
- #915 完整通过语法、补丁覆盖、隐私扫描、离线测试、Life/QQ pinned 发行补丁应用及逐文件一致性、Acorn AST fixture、发行依赖图审计和 Session handover 测试。
- #915 AST 仍为 438 nodes / 1105 edges / 666 external / 0 unresolved / 4 dynamic / 3 SCC；分类 11、未分类 427、缺失分类 0；已分类边界违规 0、循环扩张 0。三组历史 SCC 不变，仍未批准。
- 本次新增两个分类有测试锁定并通过 CI；分类仅是逐模块审查记录，不代表其所有调用者均已完成边界迁移。T01 仍部分完成。


## T04/T05 状态写入者与生产接线复核（2026-12-29）

- Life `index.js` 中只观察到一次 `createLifeAgreementKernel` 实例化，并以该实例创建一次 `createOwnerAgreementApplication`；application 通过可信 owner-turn、账号绑定代次和 policy revision 构造上下文，再调用 kernel。Life `long-term-memory` 接收 `ownerAgreement` 与 `ownerAgreementTool`，QQ 侧经 `qq-owner-bridge` 的 `createQQOwnerAgreementGate` 校验当前 QQ 主人轮次后转发；QQ gate 不写约定状态。
- Kernel 的状态写入封装在私有 `save` 内部：先用现有事务锁读取并校验当前上下文，再以临时文件 `wx` 创建、权限 `0600`、原子 `renameSync` 替换正式文件；`change` 与 `retainOpportunity` 是其两个写入口。约定主体、修订、撤回和候选引用都在同一 kernel 数据行内；撤回/版本变化不会授权外发。
- 重要缺口：虽然 `createPassiveAgreementRetention` 已实现，但 Life `index.js` 当前未找到其实例化/接线；当前生产接线只确认了 owner agreement 的 status/accept/revise/revoke。故 T05 被动观察→准入→候选保留仍不能按生产已接通处理，模拟测试不能替代生产调用链。
- 本结论是对当前 overlay 装配入口与 kernel 源码的静态调用链核对；未证明整个上游发行包不存在其它旁路，也未做真实宿主运行态追踪。下一步为 T05 建立显式受信观察端口与生命周期注册/释放，再用 wiring 测试证明唯一装配与无旁路写入；不提前扩展自动浏览、模型调用或发送能力。



### T05 观察适配器缺口补充

对 Life `index.js` 全文检索 `readObservation`、`passive-encounter`、`createPassiveAgreementRetention`、`visualEvidenceId` 与 `audioEvidenceId`，未找到生产适配器或接线。现有视频阅读路径产生的是平台视频视觉/文本观察回执，不能推定其提供了本模块要求的 `verified-acoustic` 声音标签；更不能把字幕/标题关键词匹配伪装成声学验证。T05 需要独立的受信、范围受限的声学观察端口，明确来源/时间/账号代次/当前性，并能 fail-closed；在该端口和真实证据源存在前，保持 retention 未接通，不增加假适配器。



## T01 动态宿主依赖契约与 QQ UI 回退缺陷（2026-12-29）

- 复核 AST 动态候选 `dsh-onebot-qq/lib/client.js`：模块 ID 固定为 `@deepseek-ai/dsh-client-ui-primitives`，由宿主前端 static seed 提供；加载异常时使用本文件 `fallbackUi(React)`。模块成功加载后映射的组件并非只有 Switch，而是 Switch、Checkbox、Tag、Button、SegmentedControl、SegmentedTabs、Input 七项。
- 发现此前只用 `typeof primitiveModule.Switch === 'function'` 判定整个模块可用；部分/版本不兼容 seed 即使提供 Switch，也可能令其它组件值为 undefined，设置页渲染失败且不会触发 fallback。
- 已修正为先解析 default export，再要求七个组件均为函数；完整契约才接受，否则统一回落本地 shim。补充 wiring 回归测试锁定组件名单、映射及 fallback。改动同步进入 `dsh-onebot-qq-final-sync.patch`，待发行包应用与 overlay 对比 CI 证实。
- 这确认并关闭的是一个宿主 UI 动态依赖的局部 fallback 缺陷，不代表所有动态候选已审完；Life `hostdeps.mjs`、`selfcheck.mjs`、QQ `gif-sheet.js` 仍待逐项确认。未做真实旧宿主/部分 seed 运行态验证。



### 补丁门禁修复记录

- CI #920 对 overlay 代码提交的离线 329 项测试全部通过；CI #921 对 final-sync patch 的发行覆盖检查失败，原因是新增 unified-diff hunk header 声明 13/13，实际内容为 12/14。属于补丁元数据计数错误，不是运行时测试失败。
- 已将 hunk header 修正为 `@@ -85,12 +85,14 @@`。后续必须由新 CI 重新验证补丁覆盖、真实 pinned npm 包应用和 overlay 一致性；在新 CI 完成前仍不得视为发行闭环通过。


### QQ UI seed 修复的发行验证

- CI #924（提交 `4004751`）已完整 SUCCESS：Windows Node 24、语法/补丁覆盖/隐私扫描/离线测试、pinned npm 发行补丁应用、OneBot/Life overlay 对比、Acorn AST 发行依赖审计均通过。说明新增 final-sync hunk 在 pinned 发行包上可应用且 overlay 一致；该 CI 对应的是优先取 default export 的中间版本。
- 随后将导出选择进一步收紧为“先接受完整 named-export surface，否则接受完整 default-export surface，否则 fallback”，避免 default 属性存在但不完整时遮蔽完整命名导出。相应 overlay、final-sync patch 与 wiring 断言已同步；CI #925–#928 正在/排队验证此最终候选。
- 因此 #924 是发行补丁闭环的有效前序证据，但不能替代最终 named/default 优先级版本的最新 CI。真实宿主 seed 缺项运行态仍未实测。

### 2026-12-29 结构门禁及生命周期纠偏

- AST 门禁及引用位置：042fcc2 / #933 SUCCESS；分类 22/438。独立审查提出 channel→memory-kernel、shared→具体插件及动态 operand 替换漏检，新增回归并拦截。当前仅为已分类范围和已知动态加载位置的基线保护，未认可历史循环。
- SCC 实际边（CI #933）：cold-state-snapshot→storage-migration-queue（assertMigrationStartupSafe）；portable-disaster-queue→storage-migration-queue（readMigrationJob）、→cold-state-snapshot（5 个恢复入口）；storage-migration-queue→portable-disaster-queue（offlineReservationLock、readPortableDisasterJob）；storage-location↔storage-vision-cache-access（probeVisionCacheAccess / validateLocalDataPath）；prompt-setup↔prompt（readMemoryFiles / expandHome）。后续应拆出无反向依赖的职责，必须在 pinned 发行验证。
- T04 Life 装配修复 98661c9 / #934 SUCCESS，唯一约定 schema 来自 life-agreement-application，注册失败及 dispose 释放桥和 timer。OneBot 重载绑定及既有 Agent schema 失效仍待处理。
- T06 5ca5643 / #935 SUCCESS，旧子串匹配和 prepare/收尾期间追加退出；独立复审后追加 claim 范围为当前 Host turn，保持原文、任务编号、当前管理员及账号约束。T03 通知出站动态执行权限增加 canCommit 围栏。真实 Host 未验证；未完成结构验收。

- T04 通道安装与 OneBot transport 订阅归属 shared/qq-bridge-channel.mjs；绑定代次由 OneBot 装配入口提供，旧传输由每次解绑撤销。Life outbox 仍由 durable-store 唯一写入，明确未知回执标为 failed/outcome-unknown，剥离正文并停止自动重试；对崩溃遗留 sending 租约的既有恢复机制未做变更，待审。现有 Agent 已捕获的 schema 仍需独立迁移。

- `cb49c32` / CI #937 SUCCESS：上述传输订阅、回执未知处置及补丁门禁修复已通过完整发行验证；未清除后续明确登记的结构和真实 Host 缺口。

### T02/T06 候选（2026-12-29）

- T02 计量职责归属 foreground-usage.js，ChatBridge 仅连接 Host 投影及真实 turn/event 生命周期，窗口及差值由服务唯一写入。当前代际聚合视图由真实管理员私聊命令读取，复用出站 canCommit；未知不估算，不记录正文。生产真实事件顺序、持久采样、价格覆盖及独立审查待证。
- T06 qq-agreement-owner-turn 新增每 Bridge 实例 ingress fence，handleInbound 真实私聊入口在纠正/异步排队前更新，贯穿三个 WeakMap 的 source admission 及最终可信轮次闭包；卸载和会话移除释放水位。旧无当前水位的凭据不能进入工具授权。已有任务追加单次 claim 保持。独立审查和 Host 复验待证。

- 71f5aa8 / #941 SUCCESS：T02/T06 完整发行候选得到 CI 验证。进一步收紧计量查询到本私聊，保留无标识内部样本；跨私聊反例本地通过，待新 CI。结构验收与真实费用采样尚未关闭。

- 7e2c4d3 / #942 SUCCESS，352/352；计量私聊查询隔离通过发行验证。记录保留真实 Host、计费和结构独立验收缺口。
### 2026-12-29 T01 循环依赖解除与首批分类审查（分支 codex/t01-qq-cycle-module-review-20261229）

- 起点 `0444f56`（集成分支 `codex/t04-t05-t06-integration-20261229`），独立分支开发，未合并、未部署。开发期间集成分支前进到 `67b6864`（T02/T06 计量改动与 `foreground-usage.js`，分类标签 `observability`），本分支已变基到 `67b6864`；补丁文件与两份文档冲突按"保留远端内容 + 追加本分支记录"解决，未改动任何 T02/T06 代码。
- 代码提交 `d2be3f57c52291161bf7107a604a408d00a650a7`：`expandHome` 唯一实现抽到 `overlay/dsh-onebot-qq/lib/prompt-paths.js`；`prompt.js` 只依赖 `prompt-paths.js` 与 `errors.js`；`prompt-setup.js` 保留 `export { expandHome }` 并仍引 `readMemoryFiles`。发行补丁 `dsh-onebot-qq-final-sync.patch` 追加三文件增量，未重新生成整包补丁，也未改动 `foreground-usage.js` 等 T02 增量。
- 本机验证（变基后）：`node scripts/check-all.mjs` 361/361 通过（57 文件，4/4 门禁）；`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs` 两包 overlay 逐字节一致（OneBot 36 文件、Life 54 文件），AST 图 440/1107/666/0/4/2，`ast-regressions` 为空，`classified 23 / unclassified 417 / missingClassified 0`；`dependency-cycles` 仅剩两组 Life 存储 SCC（cold-state-snapshot / portable-disaster-queue / storage-migration-queue 与 storage-location / storage-vision-cache-access）。`prompt-setup ↔ prompt` 循环已从 AST 与词法发行图消失。
- `legacyCycles` 第三项已失效但本轮按边界未改 `scripts/architecture-boundaries.mjs`；`addedCyclePairs` 仅对新增循环报警，移除该登记不会放宽现存循环；`ast-audit/verify.mjs` 只跑合成夹具，`test/architecture-boundaries.test.mjs` 以 `legacyCycles` 为动态输入，移除后测试不失效。整合分类时一并处理，并保留 `test/qq-prompt-paths.test.mjs` 的结构与模块图防回归。
- 分类审查文档 `docs/T01_MODULE_CLASSIFICATION_REVIEW.md`：首批 45 个模块（OneBot 21、Life 24）逐模块读码与 AST 调用者核对，给出建议层、状态写权、混合职责与依据；`observability` 沿用集成分支已有标签，另建议候选层名 infra / platform-adapter / memory-application / management-ui，由架构验收 AI 决定是否采用。若全部采纳分类覆盖 23→68（440 节点），未分类 417→372。
- 仅记录未修复的证据：`correction-cancel.js` 内联管理员判断与统一权限入口并存；`reload-doctor.js` 依赖 Cordis 内部结构；`private-conversation-limits.mjs` 缺 schema 校验入口；`friend-directory.mjs` 为高扇入配置/外联授权名册；若干混合职责拆分候选。真实 Host、staging 与阶段验收未执行。

### 独立验收记录（T01 首批，2026-12-29）

- 比较集成基线 `67b6864` 与候选 `894690801ebbe9dc6e00eba82e9ddd5cc82ce6a7`：仅两提交、10 文件增量，无 T02/T06 或锁定设计变动。复核 expandHome 函数体及兼容导出、overlay 与 final-sync 增量、回归夹具；独立 Windows 局部执行 QQ prompt 与架构门禁 20/20 通过。全发行重建和完整回归以整合后的 CI 为准；开发者报出的 361/361 不作为独立实测。
- 删除已解除的 QQ prompt SCC 历史登记，增加重新出现该 SCC 时必须拒绝的测试；继续保留两组 Life 历史 SCC 为待迁移缺陷。
- 本轮独立复核 overlay 源码后，将以下 12 个模块的**当前主要职责**录入机器分类（预期 35/440，未分类 405），并不据此宣布混合职责、状态所有权或生命周期结构通过：
  - `dsh-onebot-qq/lib/prompt-paths.js` — `infra`
  - `dsh-onebot-qq/lib/prompt-setup.js` — `channel`
  - `dsh-onebot-qq/lib/prompt.js` — `channel`
  - `dsh-onebot-qq/lib/group-availability.js` — `channel`
  - `dsh-onebot-qq/lib/group-followup.js` — `channel`
  - `dsh-onebot-qq/lib/group-vision.js` — `channel`
  - `dsh-onebot-qq/lib/group-send-recovery.js` — `channel`
  - `dsh-onebot-qq/lib/group-sticker.js` — `channel`
  - `dsh-onebot-qq/lib/group-topic.js` — `channel`
  - `dsh-onebot-qq/lib/reload-doctor.js` — `infra`
  - `dsh-onebot-qq/lib/stream-first-reply.js` — `channel`
  - `dsh-dafeiyu-life/lib/life-evidence-contrast.mjs` — `behavior-application`
- 45 项提案余 33 项未录入：其中 31 项仅存在于 pinned 发行源码，当前验收环境未能独立取得完整源码；`correction-cancel.js` 存在内联管理员判断与取消副作用，`task-workspace.js` 实为宿主工作区绑定适配而非行为内核，均保留待复核。infra 仅记当前职责描述，不新增豁免规则。
- 独立发现历史风险：`PromptLoader.build` 以群/私聊区分记忆文件注入，需进一步核对真实调用链中非主人私聊是否被明确排除（不是本次路径迁移引入，不能据静态分析宣称已真实泄漏）。纳入 T03 隐私复验。真实 Host 未执行，T01 整体结构验收仍开放。

- Windows CI #944：362/362 离线测试通过；隐私扫描将纯数字短提交哈希误报为 QQ 号，发行验证尚未运行。改为完整哈希，不修改隐私扫描规则，重新触发 CI。

- [Windows CI #945](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52559148943)（`2884cb86901a75773c2c24ae346ae5b39dead0df`）SUCCESS：4/4 门禁、57 文件 362/362 测试、Life 54 / QQ 36 overlay 与 pinned 发行一致；AST 440 节点、1107 边、666 外部、0 未解析、4 动态、2 SCC，禁止边和扩张循环均为 0；分类 35，未分类 405，无缺失分类。QQ prompt 循环迁移独立离线与发行验收通过；T01 整体结构及真实 Host 验收仍待完成。

## T01 2026-12-30 续作：分类增量、状态/配置/资源清单与循环根因（分支 codex/t01-arch-audit-20261230）

- 基线 `d30d185679c58243110dc1a0e48c91e1ac89925a`；独立分支，未合并、未部署、未改运行时/overlay/发行补丁/锁定设计。详细证据见 `docs/T01_ARCHITECTURE_AUDIT_20261230.md`。
- 模块分类新增 97 个（OneBot 39、Life 58；只使用既有 11 个层名），累计 132/440，未分类 308，缺失分类 0；已分类边界违规 0、循环扩张 0。仍保留 OneBot `index.js`/`registry.js`/`client.js`/`replay.js` 与 Life `index.js`/`long-term-memory.mjs` 等混合大模块待逐段审查。
- 持久化状态写入者清单：按身份/记忆、约定/意愿/计划、社交/私信/事务、存储迁移/备份/恢复、QQ 渠道状态五域整理写入模块、机制与已知多写入风险。明确单入口的结构（约定 kernel、计划 store、发送事务、异步任务文件）与未证明唯一写入的项（`config.json`、`character-identity.json`、`account-binding`/`owner-dm-agent` 等）。
- 配置来源与消费：QQ `index.js` zod schema 为运行期来源，`settings-remote.js` 另持 `SCHEMA_DEFAULTS/ALL_KEYS`（双份维护风险），旧别名在 `resolveDeprecatedConfig` 归一；Life 经 `config-precedence`（宿主层/本地 config.json/触碰键）合并为 `cfg`，生活设置 v2/配额/节奏/联系策略/模型路由分别有投影与消费者，旧配置迁移写回 `config.json` 与存储维护模块形成潜在多写入点。
- 运行时资源：Life 以 `sharedInstance` + `instanceShutdown` 参与者 + 众多 `ctx.effect`/interval/HTTP 路由/QQ 共享通道释放；QQ OneBot 以单一 async effect 启动/逆序释放 `bridge.stop`/`connection.stop`/`injectChannel.stop`/`releaseLifeChannel`。记录了 `index.js:2438` 工具 disposer 未显式保存、`reload-doctor` 宿主内部结构耦合、旧配置/旧路径退出条件；未做真实热重载验证。
- 剩余两组 Life SCC 根因与候选：SCC A 为存储维护作业文件/锁/启动断言与恢复实现相互引用（候选：抽取只读维护状态模块 + 启动栅栏外移，或注入恢复端口）；SCC B 为 `validateLocalDataPath` 与视觉缓存探测同处位置模块（候选：抽纯路径校验模块并保持 `storage-location` 兼容导出）。**仅记录方案，未实施核心存储重构**。
- 门禁结果待本次提交 CI 复核（本机 `node scripts/check-all.mjs` 364/364 通过；发行 AST 校验以本次运行记录为准）。

### 2026-12-30 分级独立审查

- T01 第二批分类及状态/配置/生命周期清单作为当前职责静态证据采纳；抽查 overlay 关键模块（async-task-runner、task-workspace、correction-cancel），分类不意味着所有权、权限或迁移已合格。pinned 独有模块源码未逐个重读；整合后以完整发行 AST CI 确认门禁，禁止将 132/440 视为结构验收通过。
- T03/T05 与 T07–T14 准备调查作为候选证据与测试计划采纳，未运行的路径不放行；T03 R3 独立分支报告不可直接外推到当前集成版本。
- T02 离线对照工具及 T06 结果提示候选暂留独立分支，需补正聚合粒度、未知/重复冲突语义及任务结束与实际成果的区分；D04/D07 仍未实机复现，T07 未放行。

- [Windows CI #947](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52566465413)（`9283e078a79c42898a5f4aadeff8ea6cadb21fe4`）SUCCESS：364/364、57 文件、Life 54 / QQ 36、AST 440 节点/1107 边/0 未解析/4 动态/2 SCC、分类 132/308/0，禁止边及扩张循环为空。
- T02 独立执行聚合反例：QQ 12 与 Life 12 放入同一输入得到 24，未区分统计粒度；同 sample 的矛盾值 12/22 被先到值 12 掩盖，虽计冲突却仍给确定总数。未知 kind 文档被解析为零记录且无错误。要求区分来源、限定去重域、冲突/未知输入不出确定对照结论。T06 静态确认 `_label` 仍显示已完成、`_notificationText` 仍以成功勾号开头而后才提示工具失败，要求统一区分执行结束和产物验收，保持持久状态和授权不变。

### T04 QQ 约定工具生命周期（2026-12-29）

- 基线 `67b6864` 的独立分支 `codex/t04-qq-agreement-life-reload-20261229`：ChatBridge 维护每 Agent scope 的约定工具注册句柄，在 scope 安装与每个新入站/dispatch/user-message/turn-start 重新对账当前 Life 通道和 schema；Host 无更新 API，故先精确 dispose 再以同一 schema 来源重新 register。stop/chat 移除释放注册。
- qq-agreement-owner-turn 的 turn 凭据增加仅限被动约定的 Life 通道+schema 快照门；管理员任务 proof 不复用该门。旧通道/旧 schema/撤权/换 owner 下旧工具与旧凭据 fail-closed；仅主人私聊且通道 owner 匹配时注册。
- 更新 `patches/dsh-onebot-qq-final-sync.patch`（bridge.js/tools.js/qq-agreement-owner-turn.js，并保留既有 client.js 同步块）。本地全量门禁与 pinned 包补丁重放一致；AST 无新增节点/边/循环。真实 Host 未实机验证。

- 2026-12-30 T04 实机：在已安装 DSH 0.3.0-rc.5 运行时（DSH Node 24）上以真实工具注册表/作用域执行 6 项 T04 生命周期用例全部通过，并同时跑通既有 qq-tool-guard/task-guard/task-agent 真实宿主探针；生产 profile 未动。补充加固为撤权即卸载、scope 释放清理 tracker 与注册；onebot final-sync 补丁重生成。本地 361/361，AST 与基线一致。真实 QQ 端到端保留为后续部署验收。

### 2026-12-30 独立审查与整合说明

- 核对独立分支 `ffa59ef661033e61be8a9b5ea5101e395fa29c78` 的三提交、工具注册/释放、live channel/schema 检查及管理员任务凭据独立性。候选报告包含真实 DSH runtime 独立探针 6/6（Life 应用结果为桩，非完整真实 Life 持久化），另有冷重启后生产 QQ status/accept 和真实落账的实施者记录；本轮未亲自重跑真实环境。冷重启后的真实 QQ 成功不单独证明热重载期间同一 Agent 无中断复用；真实端到端 revise/revoke、跨重启保留、受影响全链路仍待证。T04 生命周期候选代码进入集成，T04 整体及 T07 尚不放行。
- 以最新集成版本为基准只采用 T04 三个业务模块的发行补丁段，保留已通过 CI 的其他段及 T01 prompt-paths/分类工作，不用旧分支整包覆盖。完整 Windows CI 待证。
- 生产切换由实施者报告，非本轮验收执行/授权；报告中按 `adminUsers` 首项设置 `lifeOwnerQQ` 不能证明该身份是项目主人，需所有者核对并按明确授权决定恢复或保留。不能据此认定生产放行，不能再自动更改配置或发送真实消息。生产原始证据及备份留本地，不在仓库保存实际路径/标识。热重载后 OneBot 不重连作为 T13 缺陷；staging 最终补丁覆盖问题待独立修复。

- [Windows CI #949](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52567254572)（`4872835ce04166f49609bf0c894b6beacef98419`）SUCCESS：373/373（58 文件）；Life 54、OneBot 36 发行一致；AST 440/1107/666/0/4/2，分类 132/308/0，禁止边和扩张循环为空。独立离线/发行验收通过，已保留 T01 修复。真实 Host/QQ 结论以实际被测版本及原报告环境为限，非本次 CI 证据。

## T03 2026-12-30 权限矩阵与提示词记忆隔离复验（分支 codex/t03-permission-matrix-20261230）

- 基线 `c09587029e49a6ba87ed43ce483984eca30e0e14`；仅改 OneBot overlay（`bridge.js`、`prompt-setup.js`）、对应发行补丁段、测试/探针与文档；未改权限内核、`health.js`、共享通道、Life 模块、锁定设计或生产 profile。详见 `docs/testing/T03_HOST_ACCEPTANCE_REPORT_20261230.md`。
- T01 独立验收记录的历史风险“`PromptLoader.build` 以群/私聊区分记忆注入，需核对非主人私聊是否被排除”经最小复现确认为**真实缺陷**：所有 `private:` 会话均被注入 `memoryFiles`（非主人管理员/普通成员私聊 `memoryLeaked:true`）。已修复为显式 `options.allowMemory === true` 才读取，`bridge.js` 以 `_isOwnerLifePrivateChat(chatId)` 实时读取 `policy.lifeOwnerQQ` 判定；主人私聊行为不变。发行补丁同步：`dsh-onebot-qq.patch` 仅改 `installChannelScope` 对应 hunk，`dsh-onebot-qq-final-sync.patch` 新增 `prompt-setup.js` hunk 并保留后续 hunk。
- 真实 DSH 0.3.0-rc.5 运行时（Node v22.23.4，独立进程、合成身份、无网络/无模型）矩阵探针 11/11 PASS：两管理员原生电脑控制与后台任务/Skill 允许；成员私聊与群成员全拒零副作用；认证群管理员允许；伪造/无 sender/非法 sender 拒绝；实时撤权、不中途升权；提示词 owner 记忆与群/私聊隔离、动态改绑/清空 fail-closed；诊断 ZIP 仅 2 安全条目、22 canary 零命中、本地原日志不变；`hostTurnRole` 实时；重启新上下文旧管理员不复活；真实 PTC `run_code` 成员外层拒、管理员嵌套允许、运行中撤权拒绝嵌套读。
- 同期 `verify-task-agent-host.mjs`、`verify-t04-owner-agreement-host.mjs` 6/6、`verify-qq-tool-guard-host.mjs`、`verify-task-guard-host.mjs` 在同一候选包通过；`check-all.mjs` 4/4、59 文件 375/375；`verify-patch-apply --local-archives` 通过（Life 54、OneBot 36 逐字节一致，agreement/memory/rebind 探针通过，分类 132/308/0，词法清单 440/1106/667/6，未跑 AST 门禁）。NOT RUN：真实桌面 CUA、真实 QQ 外发与 WS 入站、真实模型、persistent PTC、真实账号导出、`/doctor usage` 经 outbound、真实 Life owner bridge 联合探针、`stage_cli.py`。

### 2026-12-30 T05 受信观察端口与唯一装配；T04 真实内核宿主复跑

- 新增三个 `behavior-application` 模块并在 `scripts/architecture-boundaries.mjs` 分类：`life-passive-observation-ledger.mjs`（受信本地投影，live/simulation 文件分离、scope/current 读取门、原子写与损坏围栏）、`life-passive-observation-source.mjs`（仅 verified-frame + verified-acoustic 显式构件构造 live 观察，标题/ASR/模型文本不可替代）、`life-passive-agreement-runtime.mjs`（无约定无操作；准入成功后才写投影并调用内核留存候选；无发送/模型/网络）。Life `index.js` 唯一装配，`autonomous-planner.mjs` 仅在真实视觉回执成功后调用；无新循环、无禁止边。
- 门禁：`check-all` 59 文件 379/379；`verify-patch-apply --local-archives` Life 57 / OneBot 36 一致，运行时探针通过，词法 AST 库存 nodes=443/edges=1110/external=671/dynamic=6/cycles=2，分类 135/308/0；`XIAOMAN_AST_AUDIT=1` 因本机缺 acorn 未运行，待 Windows CI。真实 DSH Host 探针 7/7（新增真实内核/T05 端口用例，临时数据目录、无生产 profile/模型/网络）。live 真实声学来源与 B站自主观察→候选仍未接通，T05 未放行；T04 真实 QQ 端到端 revise/revoke 与进程级热重载仍待验。

### T06 结果表达与隔离 Host 复核（2026-12-30，分支 codex/t06-verify-20261230）

- 基线 `c095870`。`async-task-runner.js` 增加 completed+toolErrors 统一“执行结束，实际结果待核对”表达（列表/详单/通知/取消拒绝），持久状态与状态机/权限/重试不变；同步重生成 onebot final-sync 首段，其余段逐字保留。
- 真实 DSH 0.3.0-rc.5 隔离 Host（脚本化 LLM）：素材清单任务与运行中取消通过；task-guard/qq-tool-guard/task-agent 探针通过；D04/D07 仍因上游 pipeline 丢弃 typed partial 失败；E01–E08 未重跑保持 BLOCKED。真实模型/QQ 未验，不改变 T06/T07/T11 放行状态。
- T11 前置仅离线验证（followup 复用、workspace 复用边界、live guard、Skill 只传做法不继承身份权限）；未扩展 Skill 系统、未重构 T11。详见 docs/T06_T11_REAL_HOST_VERIFICATION_20261230.md。
- 追加（`c48363f`）：核对候选 `593e275` 仍含“已完成/✅”误导文案，未采用；本分支统一文案修复保留。隔离真实 Host 探针新增执行中独立聊天、运行中 followup 改排序+追加、通知离线后重启仅补发一次且不重跑，均通过（脚本化 LLM，非真实模型/QQ）。只读 CUA 握手探针 `verify-t06-cua-handshake.mjs` 在隔离 helper 副本上 `getCapabilities/listApps` 成功，无窗口/输入/截图行为，E01–E08 仍未执行；D04/D07 上游 typed partial 根因不变。

## T07 测试准备 P1：L0/L1 隔离联合回放夹具（分支 codex/t07-replay-fixtures-20261230）

- 基线 `c35dc88fb32d55c561ee4af9accfb380b756acf9`；实现提交 `552cb4dddee7b83a93b70a9f75592428c0383393`。详见 `docs/T07_REPLAY_FIXTURES_20261230.md`。
- **无迁移、无状态写入者/配置归属变化**：未改 overlay、shared、patches、运行时注册/释放或任何生产路径；未新增模块分类、未删除旧路径、未调整依赖图，AST/分类/发行数字与基线一致。
- 新增仅为测试资产：`docs/fixtures/t07/`（L1 隔离模拟夹具，`simulationOnly:true`）、`scripts/t07-joint-replay.mjs`（只读调用现有约定 kernel/application、T05 证据用例、`AsyncTaskRunner`、QQ durable 存储，输出只写系统临时目录）、`test/t07-replay-fixtures.test.mjs`（纳入 `check-all` 离线门禁）。
- 旧路径退出条件：不适用（未迁移任何调用者）。已知缺口不变：T05 `createPassiveAgreementRetention` 仍无生产接线；S06 D04/D07 与 E01–E08 未解决。T07 未放行，本记录不改变任何任务状态。


## T07 联合回放候选组合（2026-12-30，分支 `codex/t07-joint-replay-20261230`）

- 在独立测试 worktree 组合 T03/T04-T05/T06/T13-infra 与 T07 L0/L1 夹具候选（SHA 见 `docs/fixtures/t07/candidate-matrix.json` 与 `docs/T07_JOINT_REPLAY_20261230.md`）；未改写正式集成分支/main，未修改核心运行时/权限/状态机/存储布局，未合并/部署。
- **无迁移、无新状态写入者/配置归属变化**：组合仅用于联合回放与真实 Host 探针；S03 fixture 增量覆盖已接入的 T05 ledger/runtime，S04 覆盖 revoke；L1 manifest 记录 `testedCandidates`，证据等级仍为 L1 隔离模拟。
- 旧路径退出条件：不适用。已知缺口保持：D04/D07 上游 typed partial、E01–E08、真实声学/B站 live 来源、L4 真实 QQ/模型未验证；T07 不放行。

## T07 增量整合 T05 A02 版本围栏（2026-12-30，分支 `codex/t07-t05-a02-joint-replay-20261230`）

- 基线为原联合候选 `10500d91d68b29c2de23053006ed30a5e01c387a`；按源码文件与 `patches/dsh-dafeiyu-life-overlay-sync.patch` 对应段逐项整合 T05 修复分支 `codex/t05-revision-replay-fix-20261230`（`7e1bff86d9969a9f8f7e5419379981d878609950`），未整包覆盖分支、未吸收 T02/A01/A03/A04 并行候选，未改锁定设计/main/集成分支。
- **无迁移、无新状态写入者、无配置归属变化**：当前约定有效版本与候选引用的唯一决定/写入者仍为 T04 `life-agreement-kernel.mjs`；观察 ledger（`life-passive-observation-ledger.mjs`）仍由 `life-passive-agreement-runtime.mjs` 在准入后单点写入，`agreementRef` 仅是该行观察来源修订号的不可变收据而非第二份当前约定状态（读取接口剥离该字段；旧 v1 无收据行可读但不可被新 revision 认领）。`bindPassiveObservationContext` 只修正 Life `index.js` 装配层把 planner 16 位 accountTag 误比为 64 位复合 agreementScope 的参数错配，并冻结账号/owner/character/generation/policyRevision 当前性。
- 结构证据：`check-all` 66 文件 419/419（Windows Node 24.22.3 与 24.24.0）；pinned 发行补丁链重放 Life 57 / OneBot 36 文件逐字节 LF 一致（在线 npm pack 与本地归档一致）；AST 443 节点 / 1111 边 / 0 未解析 / 4 动态 / 2 历史 SCC，禁止边与循环扩张为空，分类 135/308/0，与原联合候选结构基线零增量。
- 旧路径退出条件：不适用（仅修复既有 T05 观察留存接缝的跨版本重放与上下文绑定，不替换任何调用者）。已知缺口不变：无真实 `verified-acoustic` 生产者与实时读取起点 revision 凭证、旧版本回退严格读取器不兼容新字段需演练、L4 真实 QQ/B站/模型未验证；T07 不放行。

- 2026-12-30 T05/S03–S04 绑定接线独立候选：现有 source 应用模块复用 agreementScope 内核接口，捕获原读绑定与私有对象收据；index 仅装配，planner 保持原视觉回执责任。无新增存储、执行器、权限或发送路径；静态新增边 application→kernel，完整发行 AST 待 CI。详见 `docs/testing/T05_LIVE_BINDING_FENCE_20261230.md`。
