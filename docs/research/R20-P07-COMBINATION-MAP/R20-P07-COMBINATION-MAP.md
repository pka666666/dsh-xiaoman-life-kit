# R20-P07-COMBINATION-MAP｜组合版本准备报告

- 任务编号：**R20-P07-COMBINATION-MAP**（会话名：R20-P07-COMBINATION-MAP｜组合版本准备）
- 报告日期：2027-01-02（UTC+8）
- 性质：**只读分析与组合准备**。未合并、未 cherry-pick、未修改任何产品分支/main，未创建 PR，未发送通知；仅将本报告提交至独立文档分支并回读确认。
- 任务卡固定输入：
  - 组合底稿：PR **#56** `b32aad24f54a49064f06e785b1f38d6da1495c00`
  - 已限定独立通过的记忆恢复候选：PR **#87** `587198cd049c38e5b7ba503389d7804fee7277b6`
  - 仅冲突预估（FAIL，不可纳入）：PR **#83、#84、#85、#86**

## 0. 权威依据与核查口径

| 依据 | 固定版本 | 要点 |
|---|---|---|
| 全局状态看板（management/status 分支，唯一状态入口） | `363dd07da9221a3d3e6865fdcc650be00aac677a`（2027-01-02T09:40:57Z，"Record R19 acceptance decisions and schedule focused R20 tasks"；看板 blob `7021a857d0cbb1ea53467cdcdde87db6c8e1ab68`） | R19 全部签收、R20 六项任务卡；#56 仅预案底图、未批准合流；#87 限定独立 PASS 可作后续组合候选；#83–#86 独立 FAIL 转定向修 |
| main 管理规则（开发须知 v2） | main HEAD `4a5143fd6176dbcc0b86119107a9f566186d3b60` 下 `docs/current/management/开发须知.md`（blob `fd368abe0a65da65bf98cf67688b3100604a8668`） | §3 产品合流/合并需所有者单独批准；共享文件冲突先登记；最终组合在固定集成基线上逐段核对；§5.1 交付闭环；§7 成熟方案优先 |
| AGENTS.md | `566eb45336cd63ae12a3adb74cf81afb225cdf62` | 取最新 main 管理入口；每次交付回读远端 |
| 锁定设计基线 | 锁定批次 **XM-20261229-A**；01 册 blob `8b87958f6ece32057a82e15c7af890ee0e6745ad`，02 册 blob `75aaffc5c27c726ce166f43613b59173701d7937` | 不得改动锁定设计、T/S、前置与验收标准 |
| 所有者最新声学验收口径（2027-01-02 本次任务消息） | 见 §5.3 | 取消人工听审、允许 AI 自动标注、用现有 227 条素材、环境精确率≥80%/召回率≥70%、音乐精确率与召回率≥80%、类别互不阻塞、低占用成熟方案优先、保留失败与可复现证据 |

**核查口径说明**：截至本报告撰写时，`management/status` 分支 HEAD 仍为 `363dd07`，看板中尚未出现本次声学新口径的落库文本；该口径来自所有者 2027-01-02 18:41 的明确要求（经本会话下达），本报告按"所有者最新明确要求"登记，并保留看板现有 R19 结论（T05 环境类 INSUFFICIENT、音乐 FAIL、R20-D05 非产品非留存小原型）不变。未修改看板，也未将其解释为 T05 已通过。

**方法说明**：本次仅通过 GitHub REST API 只读获取 PR 元数据、文件清单、compare/merge-base 与仓库文件；未做本地 clone、未执行 merge/merge-tree 实验、未运行任何产品测试（任务卡禁止实际合并与重复全量测试）。文中"冲突预估"为基于**文件级重叠 + 同文件多写者 + 发行补丁整包重生成机制**的推断，不等于 git 实测冲突结果。

## 1. 已通过独立验收的候选版本梳理

### 1.1 当前可作为"已独立通过"的组合输入：仅 PR #87（限定独立 PASS）

| 项 | 内容 |
|---|---|
| PR / 标题 | #87 `fix(backup): refuse unrecoverable ambiguous empty canonical ledgers at both real export entries (R4-D06-R8)`（open / Draft，未合并） |
| 固定 HEAD | `587198cd049c38e5b7ba503389d7804fee7277b6`（分支 `codex/r4-d06-r8-export-reject-ambiguous-empty-20270102`） |
| 本 PR base | `a30f6aaccb0f0a6f57e1d70225a876519ce96590`＝PR #77（R4-D06-R7）head，堆叠候选链 |
| 裁定（R19 签收） | 固定候选 Windows CI `53273841592` 全步骤 success；独立功能 14/14、原 22/22、13/13、402/402 仍适用；补日志提交 `b052485ec9c9860ef9237674669bcacdea682bb3`。**限定独立 PASS、解除原准入阻断，可作为后续隔离组合备选；不重开 R9，不等于 T08/T13 或生产放行** |
| 功能范围 | 仅 `identityBackupFiles` 移除 entry 导出豁免分支：歧义空 canonical 账本在导出与全部恢复入口共用同一 fail-closed 抛错；HTTP 导出经既有 catch 返回 ok:false、不落盘 |
| 产品变更文件（本 PR delta，3 个 modified） | `overlay/dsh-dafeiyu-life/lib/data-backup.mjs`（+16/−14）；`patches/dsh-dafeiyu-life-final-sync.patch`（+23/−21）；`scripts/verify-identity-recovery-consistency.mjs`（+5/−1） |
| 证据文件 | 其余为新增：`docs/current/testing/R4_D06_R8_EXPORT_REJECT_CLOSEOUT_REPORT_20270102.md` 及 `docs/current/testing/r4-d06-r8-evidence/` 下大量新增证据/探针（≥45 个文件） |
| 在 T 体系中的位置 | **仅后续 T08 / T13 候选**（看板：T08、T13 条目均写"#87 限定独立 PASS"）。它不构成 T07 的任何前置（T02/T05/T06）证据，**不属于下一代 T07 组合法的纳入项** |

### 1.2 固定组合底稿：PR #56（非"独立通过候选"，未批准合流）

| 项 | 内容 |
|---|---|
| PR / 标题 | #56 `[Draft] R4-H07-R3: A01 + verified offline T02 chain over T05/T06 isolated candidate`（open / Draft，未合并） |
| 固定 HEAD | `b32aad24f54a49064f06e785b1f38d6da1495c00`（分支 `codex/r4-h07-r3-isolated-20261231`，tree `c516b824…`） |
| 本 PR base | `d2ac3fcc1e0787f17e69f515a6130497c3826332`＝PR #53（R4-H07-R2）head |
| 规模 | 33 文件，+7123/−15，1 个提交（单父、无 merge commit） |
| 定位 | **部分组合隔离候选 / 历史限定证据 / 预案底图，未批准合流**（看板 T07 条目原文） |
| 自验与限定 | 受控 Windows Host run `52916088219` PASS：日志 97/97、S01–S06 473/473、六项业务检查全 pass、cleanupOk=true；常规 Windows CI 首轮 FAIL（476/477，`test/memory-backup.test.mjs:147` 同秒备份后缀排序断言偶发 C07），同 SHA 重跑 477/477 SUCCESS，**C07 根因开放**；T02 仅引入离线依赖闭合消费者（4 脚本 + 4 测试 + 12 夹具，31/31），**T02 未整体通过**（bridge/compact stream/T14 sampler 未纳入）；**不放行 T02/T07** |
| 全量文件清单 | 见附录 A（33 文件，全部为 scripts/、test/、.github/workflows/，**不触碰 overlay/、patches/、docs/、management/**） |

**历史组件说明**：#56 的祖先链上包含 A01（#33，限定独立验收通过 27/27）、C05a（#34，限定通过 18/18、S01–S06 6/6）、C05b（#35，V35 独立 10/10、定向 25/25、413/413，允许仅 C05a+C05b 隔离合流）与 T02 离线子集（#52）。这些结论**只绑定各自固定 SHA 与限定范围**，不自动等同于 #56 整体或下一代组合通过。

### 1.3 明确不纳入的候选（不得列为已获准合流对象）

| PR | 标题主题 | 独立验收结论（R19） | 处置 |
|---|---|---|---|
| #83 | R18-D02-DSH-METERING-A｜原生计量接入 | **FAIL**（R19-V02，20/20 自验通过但独立发现 B1 真实 `Symbol.dispose` 租约未释放、B2 压缩/辅助重复 seq 累计、B3 装配入口从未创建 shadow、B4 子代理被 bySession 早退、I1–I3 语义问题；真实账单未测） | 转 R20-D02（后继 PR #92 观察，待独立验收） |
| #84 | R18-D06-DSH-TASK-A｜原生任务 shadow 接入 | **FAIL / 退回**（PR #88 独立验收报告 `c57c0e8d…`：B-R19-1 无路径只读虚报 task-complete、B-R19-2 续写式目标变更失效恒 unverified；另常见合法任务误拒；原探针 26 PASS/18 FAIL，派生 44/44 不等同原探针通过） | 转 R20-H06（后继 PR #91 观察） |
| #85 | R18-D09-CONTEXT-R3｜QQ 上下文收尾 | **FAIL**（R19-V09：旧 5 项已关、新增 9/12；steer 派发账本在热重载/重复投递/容量溢出后被当作群友发言写入 journal 并入上下文，still 阻断） | 转 R20-D09（后继 PR #89 观察） |
| #86 | R4-H08-G3-R5｜回退协议收尾 | **FAIL**（R4-VH08-G3-R5：独立 8/9；N1 无闸门窗口恢复未授权闸门后旧 prepare 仍可 authorize，旧版可重新写入；B1/B4/B5 限定通过） | 转 R4-H08-G3-R6（后继 PR #90 观察） |
| #88 | R19-V06 独立验收报告（对 #84 的 FAIL 裁定） | 仅报告 PR，非产品候选 | 不纳入 |

**R20 后继 PR 观察（非本任务固定输入，仅登记现状）**：#89（R20-D09-CONTEXT-R4，基于 #85 `bf3e753…`）、#90（R4-H08-G3-R6，基于 #86 `979a9db…`）、#91（R20-H06-DSH-TASK-B，基于 #84 `0966e28…`）、#92（R20-D02-DSH-METERING-B，基于 #83 `b6a6728…`）均已出现且为 Draft、待独立验收。它们**未通过独立验收前同样不得纳入组合**；其与底稿/其他候选的文件重叠关系继承其基线（见 §3.3 备注）。

## 2. 共同祖先、祖先链与拓扑

### 2.1 关键节点

| 节点 | SHA | 说明 |
|---|---|---|
| 集成代码候选 / 共同祖先 | `c09587029e49a6ba87ed43ce483984eca30e0e14` | 全部候选分支与 #56 的 merge-base；看板：初始迁移 main 核对点 `50283c10…` 与集成代码候选 `c0958702…` 均不等于放行版本 |
| 底稿基线（#53 head） | `d2ac3fcc1e0787f17e69f515a6130497c3826332` | #56 的直接父；R4-H07-R2（T05+H06 verified delta） |
| 组合底稿（#56 head） | `b32aad24f54a49064f06e785b1f38d6da1495c00` | |
| #87 直接父（#77 head） | `a30f6aaccb0f0a6f57e1d70225a876519ce96590` | R4-D06-R7（#77 base 为 `71054799…` codex/r4-d06-r3-backup-recovery） |
| 记忆恢复候选（#87 head） | `587198cd049c38e5b7ba503389d7804fee7277b6` | |

### 2.2 merge-base 与领先/落后关系（GitHub compare 实测）

| 对比 | merge-base | 候选侧领先 | 底稿侧领先 |
|---|---|---|---|
| #56 `b32aad2` ↔ #87 `587198c` | `c0958702` | 11（#87 链自 c0958702 起 11 提交） | 19（#56 链自 c0958702 起 19 提交） |
| #56 `b32aad2` ↔ #85 `bf3e753` | `c0958702` | 13 | 19 |
| #56 `b32aad2` ↔ #86 `979a9db` | `c0958702` | 18 | 19 |
| #56 `b32aad2` ↔ #84 `0966e28` | **`b32aad24`** | 5 | 0（#84 已包含 #56 全部内容） |
| #56 `b32aad2` ↔ #83 `b6a6728` | **`b32aad24`** | （#83 PR base 即 `b32aad24`，直接堆叠于 #56 head） | 0 |

### 2.3 拓扑结论

1. **同一祖先、两条主干**：所有在途候选均自 `c0958702` 分出；#56 一侧自 c0958702 起 19 提交到 `b32aad2`；#87/#85/#86 各自从 c0958702 独立发展（11/13/18 提交），**均不包含 #56 的任何提交**；#83、#84（以及后继 #89–#92 中的 #91/#92）在 #56 head 之上堆叠，天然包含 #56。
2. **#87 的 delta 只有 1 个提交的宽度**（PR #87 相对其 base #77 `a30f6aa`）；其祖先链（#77 及更早的 R4-D06 修复链）携带较早的备份恢复修复（`data-backup.mjs`、`identity-memory-restore.mjs`、`identity-memory-store.mjs`、`long-term-memory.mjs`、life final-sync patch、`scripts/verify-identity-recovery-consistency.mjs`、`test/memory-kernel-characterization.test.mjs`、`test/s06-restore-consistency.test.mjs` 等）。
3. **#56 与 #87 的差集互不相交且无共同修改文件**（见 §3.1），两者叠加不需要改动同一 hunk；但**它们仍分属不同 T 域**（#56＝T07 底稿；#87＝T08/T13 备选），准备度不等于放行。

## 3. 文件重叠与潜在冲突

### 3.1 已获准输入之间：#56 × #87

- 共享文件数：**0**。
  - #56 的 33 个文件全部在 `.github/workflows/`、`scripts/architecture-*`、`scripts/t02-*`、`scripts/verify-patch-apply.mjs`、`test/`（见附录 A）。
  - #87 的修改文件为 3 个：`overlay/dsh-dafeiyu-life/lib/data-backup.mjs`、`patches/dsh-dafeiyu-life-final-sync.patch`、`scripts/verify-identity-recovery-consistency.mjs`；其余为 `docs/current/testing/` 新增报告/证据。
- 结论：**#56 + #87（仅取 #87 自身 delta、不带其链上的 `docs/PROJECT_PROGRESS.md` 等管理文档改动）预计无文本冲突**；但注意：
  - #87 的祖先链（c0958702→a30f6aa 段）修改过旧路径 `docs/PROJECT_PROGRESS.md` 等管理/进度文档；组合时**不得整包合入分支**，必须按 delta 摘取并排除管理文档（管理状态唯一写入者为 management/status 看板）。
  - #56 修改了 `scripts/verify-patch-apply.mjs`（+6/−3）；#87 不触碰该脚本，但 #87 的链较旧（不含 #56 的 verify 脚本与 6 个架构清单），组合后须在新的组合树上重跑发行补丁校验，不能直接引用旧链上的通过记录。
- 组合后需要"重新生成/复核"的唯一发行补丁：`patches/dsh-dafeiyu-life-final-sync.patch`（#87 改，单写者）；OneBot 补丁未被两者触碰。

### 3.2 未通过候选 #83–#86 的冲突预估（仅预估，不纳入组合）

**修改文件摘要**（仅列 modified/新增产品文件）：

| PR | 修改的产品/脚本文件 | 发行补丁 |
|---|---|---|
| #83 | `overlay/dsh-onebot-qq/lib/native-metering-shadow.js`（新增 1279）、`bridge.js`（+29）、`async-task-runner.js`（+28/−1）、`scripts/architecture-boundaries.mjs`（+1）、`scripts/architecture-manifests/runtime-resources.json`（+9）、`test/architecture-boundaries.test.mjs`（+1/−1，resources 45→46）、`test/r18-d02-native-metering-shadow.test.mjs`（新增 1003）、报告 131 | **`patches/dsh-onebot-qq-final-sync.patch`（+1844/−459）** |
| #84 | `overlay/dsh-onebot-qq/lib/task-goal-shadow.js`（新增 1142）、`async-task-runner.js`（+105）、`bridge.js`（+1）、`index.js`（+3）、`scripts/architecture-boundaries.mjs`（+1）、`test/r18-task-goal-shadow.test.mjs`（新增 581）、报告与证据 | **`patches/dsh-onebot-qq-final-sync.patch`（+1753/−448）** |
| #85 | `overlay/dsh-onebot-qq/lib/bridge.js`（+114/−13）、`bystander.js`（+10/−4）、`commands.js`（+7/−2）、`group-topic.js`（+30/−1）、`inbound.js`（+2/−2）、`overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs`（+20/−3）、测试 helper×3、新回归测试 336、证据 | **OneBot 补丁（+287/−40）与 Life 补丁（+24/−8）同时修改** |
| #86 | `scripts/rollback-prepare.mjs`（+636/−289）、`test/acceptance/r4-h08-g3-r4-rollback/rollback-lifecycle.test.mjs`（+15/−9）、`test/acceptance/r4-h08-g3-r3-rollback/tool-protocol.test.mjs`（+35/−5）、新增 `test/acceptance/r4-h08-g3-r5-rollback/rollback-closeout.test.mjs`（+544）与 worker 43、报告与证据 | 无 |

**两两重叠矩阵（基于各自 base 的文件级重叠）**：

| 对 | 共享文件 | 冲突等级预估 | 说明 |
|---|---|---|---|
| #83 × #84 | `bridge.js`、`async-task-runner.js`、`patches/dsh-onebot-qq-final-sync.patch`、`scripts/architecture-boundaries.mjs` | **高**（4 文件，其中 3 个为同段/整包重生成类） | 两者是 #56 底稿上的平行子分支，各自为不同 shadow 增加注入点与 runner 分支；发行补丁由同一基准重生成，必然互相覆盖。`architecture-boundaries.mjs` 的不同键可能低冲突，但同一文件同一时段只允许一个写入者 |
| #83 × #85 | `bridge.js`、OneBot 补丁 | **高** | 且 #85 基线与 #56 相隔 19 个提交（不含 #56 的架构清单/新 verify 脚本/测试），合入前必须先对齐底稿再核验，不能整包覆盖 |
| #84 × #85 | `bridge.js`、OneBot 补丁 | **高** | 同上 |
| #85 × #87 | **`patches/dsh-dafeiyu-life-final-sync.patch`** | **高**（发行补丁整包重生成） | 源文件层无重叠（#85 改 `qq-owner-bridge.mjs`；#87 改 `data-backup.mjs`），但两者都改写同一 Life 发行补丁 → 同一补丁双写者；必交付前按序重生成 |
| #86 × #87 | 无 | 低（无文件重叠） | #86 仅 `scripts/rollback-prepare.mjs` 与回退验收测试；与 #87 的 `data-backup.mjs` 属于不同事实源（QQ 桥 SQLite 回退闸门 vs 身份/记忆备份导出恢复）。但 #86 基线落后 #56 19 个提交，合入需重新对齐与重跑门禁 |
| #56 × #85/#86/#87 | 无 | 低（文件级） | 仅基线代差（#85/#86/#87 不含 #56 的 6 个架构清单、新 verify-patch-apply 与 T02 离线链）；"无文本冲突"≠"无需复验" |
| #56 × #83/#84 | 堆叠（#83/#84 含 #56 全部内容） | 非冲突而是继承 | 其通过记录不自动覆盖底稿门禁 |

**对 #83–#86 的冲突预估结论**：四者均为独立 FAIL → 不纳入任何组合。若未来 R20 后继（#89–#92）获独立 PASS，其合流仍需先处理上表重叠：OneBot 共享面（`bridge.js`、`async-task-runner.js`、OneBot final-sync 补丁）与 Life 共享面（dafeiyu-life final-sync 补丁）必须**串行、单写者**推进。

### 3.3 与 #87 祖先链的交叉面（供后续 T08/T13 组合参考）

- #87 链（#77 及以前）修改并重叠的"共享面"：`patches/dsh-dafeiyu-life-final-sync.patch`（与 #85/#89 冲突）；`overlay/dsh-dafeiyu-life/lib/data-backup.mjs`、`identity-memory-restore.mjs`、`identity-memory-store.mjs`、`long-term-memory.mjs`（当前未见其他获准/在途候选触碰）。
- 与 #56 的 33 文件、#83/#84 的 OneBot 文件、#86 的 rollback 脚本均无重叠。

## 4. 重复模块、竞争写入者、重复职责与发行补丁冲突核查

### 4.1 已获准输入（#56 底稿 + #87 delta）

| 检查项 | 结论 |
|---|---|
| 重复模块 | **无**。#56 新增的是架构门禁脚本/清单与 T02 离线比对/导出消费者；#87 仅收口记忆备份导出 fail-closed；模块域完全分离（`scripts/architecture-*`、`scripts/t02-*`、`test/*` vs `overlay/dsh-dafeiyu-life/lib/data-backup.mjs`） |
| 竞争写入者 | **无**。共享文件数 0；唯一发行补丁（Life）只有 #87 一个写入者；OneBot 补丁两者均不触碰 |
| 重复职责/同一事实多源 | **无**。管控事实源各自唯一：#56 新增"架构边界/资源清单"为静态治理数据；#87 保持"歧义空 canonical 账本"在导出与恢复入口同一 fail-closed 判定（单一分类、无第二套机制）。注意：#87 不修改 `management/status`；进度/状态看板仍为 management/status 分支唯一写入 |
| 发行补丁冲突 | **无**（仅 Life 补丁被 #87 单写） |

### 4.2 未通过候选 #83–#86（仅预估，不作纳入依据）

| 共享面 | 写入者（竞争） | 性质 |
|---|---|---|
| `overlay/dsh-onebot-qq/lib/bridge.js` | #83、#84、#85（3 个） | 入口接线竞争（metering shadow 注入 / task shadow 注入 / 上下文处理） |
| `overlay/dsh-onebot-qq/lib/async-task-runner.js` | #83、#84（2 个） | 同一 runner 生命周期与任务完成路径被两套 shadow 同时改 |
| `patches/dsh-onebot-qq-final-sync.patch` | #83、#84、#85（3 个） | **发行补丁整包重生成冲突**（同一文件三写者） |
| `patches/dsh-dafeiyu-life-final-sync.patch` | #85、#87（2 个） | **发行补丁整包重生成冲突**（跨任务域） |
| `scripts/architecture-boundaries.mjs` | #56（底稿，+333/−5）、#83（+1）、#84（+1） | 架构门禁清单同文件追加；#83/#84 均堆叠于 #56 之上，属顺序依赖但彼此并行 |
| `scripts/architecture-manifests/runtime-resources.json` 与 `test/architecture-boundaries.test.mjs` 计数 | #56（建立 45 项基线）、#83（45→46，资源+1、分类+1） | #84 若后续需要注册资源，则与 #83 的计数/测试行冲突（预估） |
| `docs/PROJECT_PROGRESS.md`（旧路径） | #87 链、#85 链、#86 链等多个链均改 | 文档层多写者；组合时一律排除管理/进度文档，避免出现第二状态入口 |
| 重复职责/模块 | **无重复模块**。#83 `native-metering-shadow.js`（计量影子）与 #84 `task-goal-shadow.js`（任务目标影子）职责不同（一个观测 token 用量、一个投影任务目标），不属于重复模块；但两者同属 OneBot overlay、共用同一注入点/runner/发行补丁 → 竞争写入者问题突出。#85 的群上下文与 #89 的处置为同一职责的迭代（顺序修复，非并行） | 另：#86 的 `scripts/rollback-prepare.mjs` 与 #87 的 `data-backup.mjs` 分别管理"QQ 桥 SQLite 回退闸门/快照"与"身份/记忆备份导出恢复"，无重复写入同一事实源 |

**发行补丁层结论**：OneBot final-sync 补丁为 **3 写者冲突**（#83/#84/#85），Life final-sync 补丁为 **2 写者冲突**（#85/#87）；已获准输入（#56+#87）下补丁无冲突。

## 5. 下一代 T07 隔离组合与前置条件

### 5.1 T07 前置现状：未闭合（放行阻塞）

| 前置 | 看板状态 | 当前阻塞 | 在途修复（待独立验收） |
|---|---|---|---|
| **T02**（计量） | 部分完成 / 放行阻塞 | #78 独立 FAIL；#83 独立 FAIL（B1–B4、I1–I3）；真实账单未测 | R20-D02（PR #92，基于 #83 `b6a6728…`） |
| **T05**（声学） | 部分完成 | DATA-READINESS 历史 NO-GO；R19 独立复算 228+187 一致但环境类 INSUFFICIENT、音乐 FAIL；未证类别 unknown；T05 保持 fail-closed | R20-D05-ACOUSTIC-OBSERVE（非产品、非留存、一次性小原型；绝不生成 verified-acoustic/proof/receipt/封存/记忆） |
| **T06**（任务） | 部分完成 / 放行阻塞 | #76 独立 FAIL；#84 独立 FAIL（#88 退回：无路径只读虚报、续写误拒、常见合法任务误拒）；真实模型/QQ 未证 | R20-H06（PR #91，基于 #84 `0966e28…`） |

> T07 前置为 **T02、T05、T06**（看板任务总览）。三者当前均未闭合，故**下一代 T07 组合仅能作为隔离预案，不得放行 T07，也不得将准备度当放行**。

### 5.2 所有者最新声学口径（对 T05 前置判定条件的更新输入）

1. 取消人工听审，允许 AI 自动标注、分析及测试。
2. 优先使用现有 **227 条**测试素材，完成必要的数据清洗，不再大规模补充素材。
3. 解除原盲测规模限制，直接开展真实 Windows 本地声学模型测试。
4. 通过轻量筛选线：**环境声音识别精确率 ≥80%、召回率 ≥70%；音乐检测精确率与召回率均 ≥80%**。
5. 个别类别样本不足或识别效果较差，不阻塞其他类别验收。
6. 优先确定实际可用、资源占用较低的成熟声学方案，不继续追求专业级识别效果。
7. 保留真实测试证据、失败记录及可复现脚本，不得将未知结果标为通过。
8. 完成后直接提交完整报告至 GitHub，不再等待人工听审；不重复创建 PR 或发送不必要的通知。

**边界**：该口径只更新 T05 的验收判定标准输入，不改变 T07 的前置依赖，不改变锁定设计、产品权限边界，也不使 T05 当前状态变为通过；在 management/status 看板登记新口径前，以本任务消息记录为准并等待主控同步。

### 5.3 下一代 T07 隔离组合方案（T07-C2，仅预案）

- **固定底稿**：`b32aad2`（#56）不变，底层回到 `c0958702` 集成候选；#56 不被改写、不被整包覆盖。
- **可纳入候选源（均须先取得绑定固定 SHA 的独立 PASS）**：
  - T02 增量：R20-D02（#92）独立 PASS 后的"已验 hunk"（预期触及 `bridge.js`、`async-task-runner.js`、`index.js` 装配、`native-metering-shadow.js`、架构边界/清单、OneBot 发行补丁、测试）。
  - T06 增量：R20-H06（#91）独立 PASS 后的"已验 hunk"（预期触及 `task-goal-shadow.js`、`async-task-runner.js`、`bridge.js`、`index.js`、架构边界、OneBot 发行补丁、测试）。
  - T05：**不向 T07-C2 引入任何声学产品代码**；R20-D05 为非产品原型，验收通过只更新 T05 判定证据，不形成 T07 产品增量。
- **明确不纳入**：#78、#76、#83–#86（FAIL）、#88（报告）、以及 **#87（属 T08/T13，不是 T07 前置）**。
- **串行单写者规则（T07-C2 内）**：
  1. 同一时段只允许一个增量触碰共享面（`bridge.js`、`async-task-runner.js`、OneBot final-sync 补丁、`scripts/architecture-boundaries.mjs`、`runtime-resources.json`、`test/architecture-boundaries.test.mjs`）。
  2. 每个增量落地后，**由最后写入者重生成一次 OneBot final-sync 补丁**并做 overlay↔patch 逐字节重放 + AST 审计；禁止两个候选各自带补丁叠加。
  3. 架构计数（resources 等）与测试期望在每段之后重算并更新，禁止并发修改同一断言行。
  4. 每段之后在固定 SHA 上重跑 Windows CI；真实 Host 复验在完整组合 SHA 上统一执行（不得引用旧段/旧分支的 Host 结论）。
- **组合顺序（按依赖与冲突面）**：先 T02（#92 通过后）→ 再 T06（#91 通过后）；若 #91 先通过而 #92 未通过，则先 T06 后 T02，原则是**先通过先落位、后通过者作为第二写者在前者树上重放并重生成补丁**；两段之间均设独立回退点。

## 6. 后续合流顺序与最短推进路线

```
c0958702（集成候选/共同祖先）
  ├─ …19 提交… → d2ac3fc(#53) → b32aad2(#56 组合底稿) ──► T07-C2 底稿（当前唯一 T07 基线）
  │        ├─ #83(FAIL) ─► #92 R20-D02  ⟂ 待独立 PASS（T02 增量）
  │        └─ #84(FAIL) ─► #91 R20-H06  ⟂ 待独立 PASS（T06 增量）
  ├─ …11 提交… → 587198c(#87 限定独立 PASS) ─► 仅 T08/T13 候选（T07 完成后再纳入）
  ├─ …13 提交… → bf3e753(#85 FAIL) ─► #89 R20-D09  ⟂ 待独立 PASS（T09 增量；与 #87 争 Life 补丁）
  └─ …18 提交… → 979a9db(#86 FAIL) ─► #90 R4-H08-G3-R6 ⟂ 待独立 PASS（T13 增量；与己方文件无重叠）
```

**阶段与顺序（最短推进路线）**：

| 阶段 | 动作 | 进入条件 | 结束条件（门禁） | 回退点 |
|---|---|---|---|---|
| S0（已完成） | 本报告：只读梳理、冲突预估、冻结输入 SHA | 任务卡固定 SHA | 报告上传独立分支并回读 | 无（只读） |
| S1（等待/推进） | T02→#92、T06→#91 独立验收；T05→R20-D05 按新口径补充真实 Windows 小规模证据（不接产品） | 各 R20 修复提交固定 SHA 与完整报告 | 各自独立验收 PASS 绑定**未变的固定 SHA**；任一 HEAD 变即重验 | 维持底稿 `b32aad2` 不动 |
| S2（第一段 T07-C2） | 在 `b32aad2` 上摘取第一个获独立 PASS 的 T 增量（T02 或 T06），重生成 OneBot 补丁，跑三层门禁 | S1 至少一项 PASS 且归属 T02/T06；不含 #87 | 固定组合 SHA 的 CI 绿 + 发行补丁/AST + 架构门禁 + 真实 Host 复验 | 回退到 `b32aad2`/删除组合分支 |
| S3（第二段 T07-C2） | 在 S2 组合树上重放第二个获 PASS 的增量，重新生成补丁与计数，跑三层门禁 + 独立验收 | 第二项独立 PASS 且 SHA 未变；单写者排班 | 同上；T02/T05/T06 三项前置均有独立证据且 T07-C2 整体独立验收通过（仍不等同 T07 放行，需主控登记） | 回退到 S2 组合 SHA 或 `b32aad2` |
| S4（后续 T08 组合） | T07 前置闭合且 T07-C2 获准后，**首个后续增量＝#87（`587198c`）**，仅取 delta（排除管理/进度文档）叠加于 T07 基线 | T07 已放行/完成；#87 SHA 未变或已重验 | Life 补丁单写者重生成 + 三层门禁 + T08 自身验收 | 回退到 T07 基线 |
| S5（后续 T09） | #89（R20-D09）通过后叠加；与 #87 竞争 Life 补丁 → 必须串行重生成；OneBot 补丁由其独占写入 | T09 独立 PASS；T07 放行 | 同上 + 补丁单写者 | 回退到 S4 组合 SHA |
| S6（后续 T13） | #90（R4-H08-G3-R6）通过后叠加 `scripts/rollback-prepare.mjs` 修复与回退测试（无文件重叠，但需对齐底稿并重跑回退套件与三层门禁） | T10/T11/T12 前置满足 + T13 增量独立 PASS + 所有者批准 | 热重载/配置治理等 T13 余项满足 | 回退到 S5 组合 SHA |

**最短路径要点**：T07 的最短推进不依赖 #87，只取决于 **#92（T02）与 #91（T06）的独立验收通过**，以及 **T05 在所有者新声学口径下的真实证据补齐**（R20-D05 及后续独立核查）；#87 最早在 T07 完成之后的 T08 阶段进入；#89/#90 更后。

## 7. 前置验收条件（门禁清单）

| 编号 | 门禁 | 具体条件 |
|---|---|---|
| G0 | SHA 冻结与身份核对 | 任务卡固定 SHA 与远端 PR HEAD 一致；PR HEAD 变化则旧验收失效（开发须知 v2 §3） |
| G1 | 独立验收绑定 | 每个纳入增量须有绑定**未变固定 SHA** 的独立验收 PASS 报告；实施自测不代替；原探针时序/派生结果不得混算 |
| G2 | 单写者与共享面登记 | `bridge.js`、`async-task-runner.js`、两个 final-sync 补丁、`scripts/architecture-boundaries.mjs`、`scripts/architecture-manifests/runtime-resources.json`、`test/architecture-boundaries.test.mjs` 任一时刻至多一个写入者；冲突先在主控登记 |
| G3 | 发行补丁层 | overlay 与 patches 逐字节 LF 归一一致（`verify-patch-coverage`、`verify-patch-apply`、AST 审计 `forbidden: []`）；补丁只由最后写入者重生成 |
| G4 | 架构门禁层 | `test/architecture-boundaries.test.mjs` 计数核验（#56 后：classified 基数、resources 45 等）与 `runtime-resources.json`/`state-ownership.json` 等清单一致；不得带旧计数通过 |
| G5 | 真实 Host 层 | 在**组合固定 SHA** 上重做受控 Windows Host 复验（参照 #56 run 52916088219 口径：S01–S06、业务检查、cleanupOk、无真实外发）与 Windows CI success；旧分支 Host 结果不继承 |
| G6 | T07 前置闭合 | T02、T05、T06 均按锁定 02 册与看板口径取得可复现证据并登记；T05 采用所有者新声学口径：环境精确率≥80% 且召回率≥70%，音乐精确率与召回率≥80%，227 条现有素材必要清洗、不大规模扩采，允许 AI 自动标注、不需人工听审，类别互不阻塞，保留真实证据/失败记录/可复现脚本，未知不得标通过；T05 仍 fail-closed，不将原型结果升级为 verified-acoustic |
| G7 | 文档与权限边界 | 不修改锁定设计、不改管理/状态看板（management/status 单独维护）、不重复建 PR、不主动通知；组合候选须明确标注"非正式集成/放行" |
| G8 | 所有者批准 | 任何产品合流/合并至 main 或产品分支均需所有者单独批准（开发须知 v2 §3）；本报告及隔离组合准备不构成批准 |

## 8. 回退点

| 回退点 | SHA | 回退方式 | 影响 |
|---|---|---|---|
| R0 | `c0958702` 集成候选 | 组合分支整支废弃 | 无产品影响 |
| R1 | `d2ac3fc`（#53） | 回退 #56 单提交 | 退回 T05/T06 隔离候选 |
| R2 | `b32aad2`（#56 组合底稿，**当前基线**） | 组合分支弃用/重置至底稿 | 维持预案状态 |
| R3 | `a30f6aa`（#87 base，PR #77 head） | 撤销 #87 单提交 delta | 回到 R4-D06-R7 状态（歧义空账本恢复侧拒绝保留，导出侧豁免恢复旧行为） |
| R4 | `587198c`（#87 限定独立 PASS 的固定 SHA） | 仅在 T08/T13 组合失效时移除该增量 | #87 为 fail-closed 拒绝逻辑、不改数据格式，无数据迁移；回退只需移除 3 个文件 delta 并重生成 Life 补丁 |
| 组合分支级 | 每个阶段固定组合 SHA | 回退上一阶段组合 SHA 或 R2 | 需要重新生成受影响 final-sync 补丁并重跑三层门禁；不触碰 main、不触碰 management/status |

## 9. 未闭合项、未验证声明与残余风险

1. **T07 未放行**：前置 T02、T05、T06 均未闭合；#56 仅历史限定证据/预案底图；本报告不产生任何 T 级放行。
2. **#87 的限定范围**：其独立 PASS 仅覆盖 R4-D06-R8 导出/恢复拒绝分类；不等于 T08/T13 完成，也不覆盖其祖先链其他修复；T08/T13 仍需各自完整验收与前置满足。
3. **未实测**：本报告未运行 merge/merge-tree、未运行任何测试；冲突等级为文件级+机制推断；组合前须在隔离分支实际核验补丁逐字节重放与 AST/架构门禁。
4. **C07 偶发开放**：#56 报告记录的 `test/memory-backup.test.mjs:147` 同秒备份后缀排序偶发（首轮 FAIL、重跑 477/477）根因未闭合，组合后 Windows CI 可能再现；不得以"一次绿"作为稳定证据，需保留失败/重跑记录。
5. **R20 后继 PR（#89–#92）尚未独立验收**：其文件重叠继承各自基线（#89 继承 #85 与 #87 争 Life 补丁；#90 继承 #86 的 rollback 脚本单域；#91 继承 #84 与 #92 争夺 `bridge.js`/`async-task-runner.js`/OneBot 补丁；#92 继承 #83 的 OneBot 共享面），本报告不预判其结果。
6. **声学口径落库差异**：所有者 2027-01-02 18:41 新声学要求尚未在 management/status 看板文本中出现（看板 HEAD 仍 `363dd07`）；本报告按"所有者最新明确要求"记录并提示主控同步，不改看板、不修改锁定设计。
7. **本报告本身**：属只读组合准备文档，提交于独立文档分支（非产品分支），未创建 PR、未发送通知；实际合并与任何产品变更均待所有者另行批准。

---

## 附录 A：PR #56（`b32aad24`）完整变更文件（33 个）

| # | 状态 | 文件 | +/− |
|---|---|---|---|
| 1 | modified | `.github/workflows/r4-h06-windows-host.yml` | +3/−3 |
| 2 | modified | `scripts/architecture-boundaries.mjs` | +333/−5 |
| 3 | added | `scripts/architecture-gates.mjs` | +349 |
| 4 | added | `scripts/architecture-manifests/config-sources.json` | +472 |
| 5 | added | `scripts/architecture-manifests/legacy-and-dynamic.json` | +139 |
| 6 | added | `scripts/architecture-manifests/mixed-responsibilities.json` | +185 |
| 7 | added | `scripts/architecture-manifests/runtime-resources.json` | +441 |
| 8 | added | `scripts/architecture-manifests/state-ownership.json` | +1264 |
| 9 | added | `scripts/architecture-manifests/storage-cycle-boundaries.json` | +120 |
| 10 | added | `scripts/t02-life-journal-export.mjs` | +139 |
| 11 | added | `scripts/t02-metering-compare.mjs` | +969 |
| 12 | added | `scripts/t02-qq-foreground-export.mjs` | +100 |
| 13 | added | `scripts/t02-retained-snapshot.mjs` | +52 |
| 14 | modified | `scripts/verify-patch-apply.mjs` | +6/−3 |
| 15 | modified | `test/architecture-boundaries.test.mjs` | +391/−4 |
| 16–25 | added | `test/fixtures/t02-metering/` 10 个夹具（counterexample-bad-version、counterexample-conflict-12-22、counterexample-cross-scope、counterexample-missing-generation、counterexample-mixed-12-12、counterexample-observed-vs-target、counterexample-unknown-kind、life-journal-baseline、life-journal-candidate、non-overlap-proof-valid） | 合计 +191 |
| 26 | added | `test/fixtures/t02-metering/qq-foreground-baseline.json` | +203 |
| 27 | added | `test/fixtures/t02-metering/qq-foreground-candidate.json` | +220 |
| 28 | added | `test/helpers/t02-metering-scenarios.mjs` | +265 |
| 29 | added | `test/t02-life-journal-export.test.mjs` | +146 |
| 30 | added | `test/t02-metering-compare.test.mjs` | +719 |
| 31 | added | `test/t02-r4-d02-metering-integrity.test.mjs` | +295 |
| 32 | added | `test/t02-retained-evidence-integrity.test.mjs` | +32 |
| 33 | added | `test/t07-r4-h07-r3-composition.test.mjs` | +109 |

## 附录 B：PR #87（`587198cd`）修改文件（其余为 `docs/current/testing/` 新增证据）

| 状态 | 文件 | +/− |
|---|---|---|
| modified | `overlay/dsh-dafeiyu-life/lib/data-backup.mjs` | +16/−14 |
| modified | `patches/dsh-dafeiyu-life-final-sync.patch` | +23/−21 |
| modified | `scripts/verify-identity-recovery-consistency.mjs` | +5/−1 |
| added | `docs/current/testing/R4_D06_R8_EXPORT_REJECT_CLOSEOUT_REPORT_20270102.md` | +121 |
| added | `docs/current/testing/r4-d06-r8-evidence/**`（REPRODUCE.md、SHA256SUMS.txt、logs/*.jsonl、probes/*.mjs 等，≥40 个文件） | 新增 |

## 附录 C：PR #83–#86 变更文件要点（仅冲突预估用）

- **#83**（base=`b32aad24`，head=`b6a6728…`，9 文件）：`docs/testing/R18_D02_DSH_METERING_A_20270102.md`（+131，新）；`overlay/dsh-onebot-qq/lib/async-task-runner.js`（+28/−1）；`overlay/dsh-onebot-qq/lib/bridge.js`（+29）；`overlay/dsh-onebot-qq/lib/native-metering-shadow.js`（+1279，新）；`patches/dsh-onebot-qq-final-sync.patch`（+1844/−459）；`scripts/architecture-boundaries.mjs`（+1）；`scripts/architecture-manifests/runtime-resources.json`（+9）；`test/architecture-boundaries.test.mjs`（+1/−1）；`test/r18-d02-native-metering-shadow.test.mjs`（+1003，新）。
- **#84**（base=`c7df01c…`（PR #76 基线），head=`0966e28…`，16 文件，merge-base 与 #56 为 `b32aad24`）：报告与 evidence/probes 新增；`overlay/dsh-onebot-qq/lib/task-goal-shadow.js`（+1142，新）；`overlay/dsh-onebot-qq/lib/async-task-runner.js`（+105）；`overlay/dsh-onebot-qq/lib/bridge.js`（+1）；`overlay/dsh-onebot-qq/lib/index.js`（+3）；`patches/dsh-onebot-qq-final-sync.patch`（+1753/−448）；`scripts/architecture-boundaries.mjs`（+1）；`test/r18-task-goal-shadow.test.mjs`（+581，新）。
- **#85**（base=`4de33be…`，head=`bf3e753…`，28 文件，merge-base 与 #56 为 `c0958702`）：`overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs`（+20/−3）；`overlay/dsh-onebot-qq/lib/bridge.js`（+114/−13）；`bystander.js`（+10/−4）；`commands.js`（+7/−2）；`group-topic.js`（+30/−1）；`inbound.js`（+2/−2）；`patches/dsh-dafeiyu-life-final-sync.patch`（+24/−8）；`patches/dsh-onebot-qq-final-sync.patch`（+287/−40）；`test/diagnostic-privacy.test.mjs`（+1）；`test/helpers/chat-bridge-sandbox.mjs`（+7）；`test/helpers/inbound-pipeline-sandbox.mjs`（+1/−1）；`test/helpers/r18-d09-context-r3-sandbox.mjs`（+330，新）；`test/onebot-group-safety.test.mjs`（+1）；`test/r18-d09-group-context-r3.test.mjs`（+336，新）；`docs/research/R18-D09-CONTEXT-R3/**` 新增 10 个证据/报告。
- **#86**（base=`32d4b02…`，head=`979a9db…`，12 文件，merge-base 与 #56 为 `c0958702`）：`scripts/rollback-prepare.mjs`（+636/−289）；`test/acceptance/r4-h08-g3-r4-rollback/rollback-lifecycle.test.mjs`（+15/−9）；`test/acceptance/r4-h08-g3-r3-rollback/tool-protocol.test.mjs`（+35/−5）；`test/acceptance/r4-h08-g3-r5-rollback/rollback-closeout.test.mjs`（+544，新）；`rollback-closeout-worker.mjs`（+43，新）；`docs/testing/R4_H08_G3_R5_ROLLBACK_CLOSEOUT_REPORT_20270102.md`（+133，新）；`docs/testing/evidence/r4-h08-g3-r5/*.json` 6 个证据文件（新）。

## 附录 D：R20 后继与关联 PR 现状（观察，不纳入本任务）

| PR | 任务 | 基线（固定） | 状态 |
|---|---|---|---|
| #89 | R20-D09-CONTEXT-R4 | #85 `bf3e753…` | Draft，待独立验收 |
| #90 | R4-H08-G3-R6 | #86 `979a9db…` | Draft，待独立验收 |
| #91 | R20-H06-DSH-TASK-B | #84 `0966e28…` | Draft，待独立验收（自报 R20 探针/CI 通过，未经独立验收） |
| #92 | R20-D02-DSH-METERING-B | #83 `b6a6728…` | Draft，待独立验收（自报 505/505 等，未经独立验收） |
| #88 | R19-V06 独立验收报告 | — | 报告 PR（FAIL 裁定），非候选 |
