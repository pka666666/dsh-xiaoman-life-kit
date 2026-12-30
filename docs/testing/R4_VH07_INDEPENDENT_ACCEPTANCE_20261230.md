# R4-VH07 独立验收记录 — PR #45（C05a + C05b 隔离组合及证据 revision 围栏）

> 任务卡：R4-VH07 ｜ 对象：PR #45（Draft）｜ 职责：高能力独立验收 ｜ 日期：2026-12-30
> 本记录为 PR #45 固定候选的单张验收任务卡；不新建第二份报告，不更新 `management/status`（由主控维护）。
> 结论仅对下列固定 SHA 有效；候选 HEAD 变化需重新核对。**不合并、不部署、不放行 T05/T07。**

## 1. 对应关系

| 项 | 值 |
|---|---|
| 被测候选 | `f1362d746851f9726c258e7598504b3d868f2cfb`，tree `acce6fa1a81f2419b5d85b6ea820934e23ffd4c1`；分支 `codex/r4-h07-c05a-c05b-isolated-20261230`（验收时远端 HEAD 核对一致） |
| 父提交 | 第一父 `bf3fa64e68220dcd629c0b763d96f3dd6f05435b`（PR #34 / C05a）；第二父 `95a391128a93027a5d4c8ba380340651ddecf0f3`（PR #35 / C05b）；均与状态板登记一致 |
| 共同基线 | `10500d91d68b29c2de23053006ed30a5e01c387a`（两父的 merge-base） |
| 任务 / 场景 | T05、T07；S03、S04；02 §2 T05 行、§3.1、§3.2 S03/S04、§5.1、§5.3 |
| 锁定设计 | 01 `8b87958f…`、02 `75aaffc5…`——在候选树上独立核对 blob 一致；候选相对基线未触及任何设计文档 |
| 上游固定包 | `dsh-dafeiyu-life@2.8.7`，tarball sha256 `c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`（与 V35 记录一致）；`dsh-onebot-qq@0.12.1` |
| 环境 | Windows x64，Node **v22.23.4**（实施者 CI 为 Node 24.22.3；本机为 v22，差异已登记）。**离线 / 合成夹具**；无真实 B 站、QQ 传输、声学分析器或模型参与 |
| 验收者 | 非实施者；独立工作区；未修改候选分支、`management/status`、锁定设计 |
| 授权范围 | 只读验收；不合并、不部署、不外发、不改生产数据、不放行 T05/T07 |
| 证据位置 | 本分支 `docs/testing/r4-vh07-evidence/`（见 §9 复现命令） |

## 2. 重点 1：是否仅组合了 PR #34 与 #35 的获准范围

对基线→候选的 22 个变更文件逐一做 blob 级三方比对：

| 分类 | 文件数 | 核对结果 |
|---|---|---|
| 仅 #34 改动 | 12 | 11 个与 #34 **字节一致**（含 `overlay-sync.patch`、`ledger.mjs`、A02 联合测试、S04 夹具）；`life-passive-agreement-runtime.mjs` 含 H07 增量（见 §3） |
| 仅 #35 改动 | 3 | `autonomous-planner.mjs`、`T05_LIVE_BINDING_FENCE` 与 #35 一致；`final-sync.patch` 已重生成（差异仅限 index/source/runtime 三段，planner/durable-store/outbox 段未动，与 PR 正文声明一致） |
| 两者皆改 | 6 | `index.js`、`test/wiring.test.mjs` 与 #35 字节一致；`ledger.mjs` 与 #34 一致；`source.mjs` = #34 builder 段 + #35 port + H07 票据；两份 docs（迁移账本、进度）**恰等于**两父追加行之并集（0 行额外） |
| **净新增（两父均等于基线）** | **1** | `shared/qq-bridge-channel.mjs`：`ownerTransportGeneration` 在绑定/解绑时单调递增，端口快照要求 `≥1` |

**结论：候选不是纯组合。** 除两父获准内容外，H07 净增量为：(a) `beginEvidence` 票据机制（`source.mjs` / `runtime.mjs`）——所有者裁定“必须证明证据在新 revision 生效后实际生成并绑定”所要求；(b) QQ transport generation——状态板 R4-H07 行已登记，R4-VH07 卡列明“实际通道 A→B→A”；(c) 5 项 H07 测试。**未发现超出所有者裁定与状态板登记范围的改动**；CI 工作流、设计文档、T07 夹具相对基线均未改动。

## 3. 重点 2：A02 约定版本隔离与原读绑定是否完整保留

- **账本层**：`life-passive-observation-ledger.mjs` 与 #34 字节一致（revision 归属写入、旧 v1 只读、损坏不覆盖）。
- **运行时层**：#34 的 `bindPassiveObservationContext` 与 `ledger.record(observation, {agreementRef, isCurrent})` 完整保留；H07 **仅追加** `currentAgreementRef()` 及 `observe(..., expectedAgreementRef)` 的 `observation-agreement-stale` 复核——属收紧，无放松。
- **构造器**：#34 的 `observedAt` 归属、精确键集合、未来时间拒绝逐字保留。
- **生产入口**：`index.js` 与 #35 字节一致——`executeWatchVideo` 在任何异步读取前调用 `passiveObservationPort.begin()`；结算经 `port.record()`，不再有 #34 的结算时重新绑定入口（符合 V35 §4 第 7 条指引）。
- **独立复现**：`t07-t05-a02-joint` 8/8；`t07-joint-replay` S01–S06 **473/473**（44+32+129+149+51+68），含 S04 `a02TrustedPortRebuild` 子阶段；独立负例 VH07-22 确认同 `evidenceId` 换新时间重放 → `observation-id-conflict`。

## 4. 重点 3：证据生成票据的真实性、单次使用与版本绑定

机制（`createLivePassiveObservationPort().begin()` 返回的封存器）：

1. `begin()`：快照 scope / 账号 / 代次 / policyRevision / transportGeneration / 通道对象，并记录读开始时的 `initialRef`（agreementId + revision）；无活跃约定或通道代次 `≥1` 不满足则返回 null。
2. `beginEvidence()`：**每次读仅一次**（`prepared`）；取当前 `ref`，要求 `agreementId` 与读开始一致，记录 `startedAt`。
3. 闭合器 `ticket(evidence)`：**仅一次**（`used`）；要求 revision 与票据时一致、`observedAt` 为安全整数且 `∈ (startedAt, now()]`；以 **WeakMap 绑定证据对象**并保存 `JSON.stringify` 快照。
4. `finish()`：**仅一次**；无票据、快照不符（封票后篡改）、revision 已变 → 一律 false，**无 fallback**；通过后把 `agreementRef` 存入收据。
5. `record()`：**仅一次**；把 `agreementRef` 传给 `runtime.observe` 再做一次 `observation-agreement-stale` 复核。

**生产入口静态核查**：候选生产树（`overlay/`、`shared/`、`scripts/`）中**没有任何代码调用 `beginEvidence`，没有任何代码设置 `passiveAgreementEvidence`**（仅测试文件）。生产路径 `finishPassiveRead(lifePayload, proof, undefined)` 因无票据必然返回 false——“无生产者拒绝”在静态层面成立。

**边界（必须登记）**：票据证明的是“闭合调用发生在 `startedAt` 之后，且对象声称的 `observedAt` 晚于 `startedAt` 并绑定当时 revision”；它**不能**证明证据的实际生成时刻，依赖进程内生产者诚实。当前无真实生产者，所有证据均为合成，**不构成任何真实 T05 场景通过**。

## 5. 重点 4：指定场景验证（区分独立运行 / 静态审查 / 未执行）

| 场景 | 方式 | 结果 | 依据 |
|---|---|---|---|
| 读中改约（同 id revision 递增），票据与证据在新 revision 之后 | 独立运行 | PASS：留存于新 revision | 实施者 H07-1 复跑；VH07-01 |
| 读中改约，票据后 / 闭合后 / 封存后任一环节发生 | 独立运行 | PASS：分别拒绝 / 拒绝 / `observation-agreement-stale` | VH07-11、实施者 H07-2、VH07-07 |
| 撤销重建（封存**前**发生） | 独立运行 | PASS：`observation-agreement-stale`，不写文件 | 实施者 H07-3 复跑 |
| 撤销重建（撤销窗口内申请票据） | 独立运行 | PASS：无票据，重建后重试仍无，读永久失效 | VH07-09 |
| 撤销重建（重建**后**申请新票据） | 独立运行 | **行为观察，见 §8** | VH07-10 |
| 封存后改约 / 封存后撤销 | 独立运行 | PASS：`observation-agreement-stale` / `no-active-agreement` | VH07-07、VH07-08 |
| 迟到结果（换绑 A→B、重载新端口实例、读门关闭） | 独立运行 | PASS：`life-read-scope-changed` / `passive-read-receipt-unavailable` | VH07-17、19；实施者测试复跑 |
| 复制对象（结果复制、证据 spread / structuredClone / JSON） | 独立运行 | PASS：全部拒绝 | VH07-05、23（经真实上游 `carryVideoObservationReceipt`） |
| 伪造证据（封票后篡改、跨读票据、无票据、非法 evidenceId） | 独立运行 | PASS：全部拒绝 | VH07-04、06、21 |
| 票据一次性（beginEvidence / 闭合器 / finish / record） | 独立运行 | PASS | VH07-02、03、15、01 |
| 时间边界（`== startedAt`、`== now()`、`now()+1`、浮点、字符串、0、undefined） | 独立运行 | PASS：与 `(startedAt, now()]` 定义一致 | VH07-12、13 |
| 实际通道 A→B→A（同一 `createQQChannel` 对象原地换绑） | 独立运行 | PASS：票据前 / 票据后闭合前 / 闭合后封存前均拒绝 | VH07-18、18b；实施者 H07-5 复跑 |
| 生产入口 fail-closed | **静态审查** | 成立（见 §4） | grep 生产树 |
| 真实 Host 包装下的票据调用链 | **未执行** | 无真实生产者，无法构造 | — |
| 真实声学、真实 QQ/B 站、真实模型 | **未执行** | — | — |

## 6. 重点 5：独立构造负例（实施者未覆盖）

文件 `docs/testing/r4-vh07-evidence/r4vh07-independent.test.mjs`，**24/24 PASS**，用真实上游 `verifyEpisodeVideoVisual` / `attachVideoObservationReceipt` / `settleVideoTodoRead` / `completedVideoTodoVisual` 链接候选端口。实施者 5 项 H07 测试未覆盖的新增项：VH07-02/03（票据与闭合器单次）、04（封票后篡改）、05（复制证据）、06（跨读票据）、08（封存后撤销）、09（撤销窗口内申请）、**10（重建后新票据）**、11（票据与闭合之间改约）、12/13（精确时间边界与时钟不前进）、14（无活跃约定时 begin）、16（通道缺代次方法 / 从未绑定）、18b（A→B→A 发生在票据之后）、19（重载）、22（A02 同 id 换时间重放）。

## 7. 重点 6：正式发行补丁、Windows CI、AST 门禁

| 项 | 方式 | 结果 |
|---|---|---|
| CI [Windows run 记录](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52771295986) | API 核对 | 真实：`head_sha` == 候选，`windows-latest`，attempt 1，全部步骤 success |
| `check-all.mjs` | 本机独立运行 | 192 文件语法、补丁覆盖、隐私扫描、设计锁定通过；66 测试文件 **430/430 PASS，0 FAIL** |
| `verify-patch-apply.mjs` | 本机独立运行（在线 `npm pack`） | Life 57 文件 / OneBot 36 文件逐字节 LF 归一一致；identity-memory-runtime 1/1 |
| `ast-audit/verify.mjs` + `XIAOMAN_AST_AUDIT=1` | 本机独立运行 | 443 节点 / 1112 边 / 0 未解析 / 4 动态 / 2 历史 SCC；`forbidden:[]`、`expandedCycles:[]`——与声明**完全一致** |
| 补丁链线性 | 静态核对 | `index.js`：`a045baa` →(overlay-sync #34)→ `94b31b5` →(final-sync)→ `f4b56bb` == 候选；`overlay-sync.patch` 与 #34 字节一致 |

环境注记：本机 npm 10.9.9 的 `--prefix` 相对路径需在 `scripts/ast-audit` 目录内执行（参数相同），Node 24 CI 无此问题；本机预设 `NODE_TLS_REJECT_UNAUTHORIZED=0`（非验收者设置），上游包 sha256 已独立核对如上。

## 8. 结论

- **功能**：限定通过（离线 / 合成；限已完成 TODO 路径；限原读绑定与票据契约）。
- **结构**：通过（新增禁止依赖 0，无新循环，发行补丁一致，无新增状态 / 模型调用，锁定设计未动）。
- **提请所有者知悉（VH07-10）**：读开始后经历“同条件撤销 → 重建”，因 agreement id 不变，`beginEvidence` 仍会发放票据；若证据确在重建后生成，则绑定重建后的 revision 并可留存。这与裁定字面（新 revision 生效后实际生成并绑定）及 #34 意图（阻止**旧**观察复活）一致，实施者未覆盖此路径；若所有者希望“撤销”比“改约”更严格（跨越撤销的读一律不得留存），需另行裁定并增补实现。
- **不适用 / 未执行**：真实声学、真实 Host 票据调用链、真实 QQ/B 站、真实模型、受控真实宿主（L2–L4）——**未执行**，不以 CI 或本记录代替。
- **T05 / T07 不放行**；本记录不构成合并、集成或部署批准。

## 9. 复现命令（在本分支检出后）

```bash
# 1) 固定上游包（仅需一次）
npm pack dsh-dafeiyu-life@2.8.7 --pack-destination .vh07-upstream && tar -xzf .vh07-upstream/dsh-dafeiyu-life-2.8.7.tgz -C .vh07-upstream
# 2) 独立负例（24 项）
VH07_UPSTREAM=.vh07-upstream/package/lib node --test docs/testing/r4-vh07-evidence/r4vh07-independent.test.mjs
# 3) 候选自带门禁
node scripts/check-all.mjs
node scripts/verify-patch-apply.mjs
(cd scripts/ast-audit && npm install --ignore-scripts --no-audit --no-fund --package-lock=false) && node scripts/ast-audit/verify.mjs
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs
```

证据文件校验和见 `SHA256SUMS.txt`。

## 10. 回退与后续

- 回退：不纳入该隔离候选即可；回到共同基线 `10500d9` 或分别保留两个固定父候选。不得为启用 live 而临时取消票据 / scope / 证据门。
- 后续依赖：真实声学生产者（R4-H05 系列）接入后，须由生产者在真实验证开始前调用 `beginEvidence`，并复验真实 Host 包装下的 result / proof 贯穿；VH07-10 待所有者裁定；main 与候选的 CI 工作流差异（main 缺 AST 步骤）由主控在整合时核对。
