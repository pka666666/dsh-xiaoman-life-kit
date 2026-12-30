# T07 增量联合回放：整合 T05 A02 版本围栏修复（2026-12-30）

## 0. 结论与边界

- **任务范围**：接替因上下文超限重启的原会话 07，在原联合候选 `codex/t07-joint-replay-20261230`（HEAD `10500d91d68b29c2de23053006ed30a5e01c387a`，Draft PR #31）之上，按源码文件与对应发行补丁段逐项整合主模型已完成的 T05 A02 修复 `codex/t05-revision-replay-fix-20261230`（HEAD `7e1bff86d9969a9f8f7e5419379981d878609950`），解决“撤销约定后重新建立相同约定，旧观察记录可能重新生效”的问题。
- **隔离联合分支与提交**：`codex/t07-t05-a02-joint-replay-20261230`，代码提交 `2f9550577b34324b0db5cd719866f3315082cd7a`。新建隔离 Draft PR #34（base `codex/t04-t05-t06-integration-20261229`，draft=true，不申请合并）；原分支、Draft PR #31、main、正式集成分支均未改动。
- **结论**：A02 已留存观察跨 revision 重放路径在本联合候选的 **L1 隔离模拟回放、离线单元/接线测试、受控 L2/L3 Host 探针、AST 架构门禁与 pinned 发行一致性检查**中均被关闭；原 T03/T04/T05/T06/T13/T07 成果保留。
- **T07 保持未放行**。本报告不构成 T07 正式通过或合并授权。
- **并行隔离**：未吸收主模型 T02 修复分支 `codex/t02-retained-evidence-integrity-20261230`（PR #32，虽 CI 已过仍按要求暂不合入），也未吸收会话 01（A01 架构门禁）、会话 06（A03 实际备份恢复与 CI 偶发）、会话 08（A04 记忆派生/主动行为/身份隔离）的并行候选。
- **明确未验证**：未接入真实 `verified-acoustic` 声学观察来源与真实 B 站 live 读取链（生产 live 路径在证据构造处继续 fail-closed）；L4 真实 QQ 收发、真实 B 站浏览/声学、真实模型端到端联合演示 **NOT RUN**。

## 1. 开工检查与必读材料

1. **原会话现场**：原 worktree（原会话 07 的 `wt-combined`）HEAD 为 `10500d91d68b29c2de23053006ed30a5e01c387a`，`git status` 干净、无未提交修改、无 stash；远端分支 SHA 与任务给定一致。本次未在原 worktree 内写入任何内容，而是新建独立 worktree 与分支 `codex/t07-t05-a02-joint-replay-20261230`。
2. **已阅读材料**：
   - 根目录 `README.md`、`docs/PROJECT_WORK_RULES.md`；
   - 锁定设计第 01–04 册（`docs/xiaoman/` 下）与锁定记录（`verify-design-lock.mjs` 通过）；
   - `docs/PROJECT_PROGRESS.md`、`docs/ARCHITECTURE_MIGRATION_LEDGER.md`；
   - `docs/T07_JOINT_REPLAY_20261230.md`；
   - T05 修复分支中的 `docs/testing/T05_REVISION_REPLAY_FIX_20261230.md`（已原样复制到本分支 `docs/testing/` 作为上游报告存档）；
   - 独立验收分支 `codex/acceptance-six-session-audit-20261230`（核对时远端 HEAD `4e1a9fffcd9312fe68f2e280b6968a696db363b4`）中的 `docs/testing/THIRD_BATCH_INDEPENDENT_AUDIT_20261230.md`。

## 2. 整合方式与逐文件核对（非整包覆盖）

### 2.1 冲突检查

对 T05 修复实际改动的 8 个源码/补丁/探针/测试文件，逐一比较原联合候选 `10500d91` 与 T05 修复基线 `a44b0292c8860793f2efbbb38fa478e51272864f` 的 git blob：**8 个文件在两个基线上的 blob 完全相同**，即 `10500d91` 在这些文件上没有超出 T05 基线的分叉改动。因此按文件执行 `git diff a44b0292c8860793f2efbbb38fa478e51272864f 7e1bff86d9969a9f8f7e5419379981d878609950 -- <file> | git apply` 逐项应用后，结果 blob 与 `7e1bff86` 完全一致，未触碰 T03/T06/T13 或其他并行候选代码。

补丁落点说明：按 `scripts/patch-order.json` 的 `suffixes` 链，`dsh-dafeiyu-life.patch` → `dsh-dafeiyu-life-overlay-sync.patch` → `dsh-dafeiyu-life-final-sync.patch`。T05 的 3 个新增模块及 `index.js` 的被动观察装配增量段均位于 `dsh-dafeiyu-life-overlay-sync.patch`，故只更新该补丁段，不改其余两段或 OneBot 补丁。

| 文件 | 原联合 `10500d91` blob | T05 `7e1bff86` blob | 本联合代码提交 blob | 核对 |
| --- | --- | --- | --- | --- |
| `overlay/dsh-dafeiyu-life/index.js` | `a045baaa7da557d1315426c2dac191ddcccc0aa5` | `94b31b5c8e90630eb750ab179b91b5ebe56c8afb` | `94b31b5c8e90630eb750ab179b91b5ebe56c8afb` | 一致 |
| `overlay/dsh-dafeiyu-life/lib/life-passive-agreement-runtime.mjs` | `eff539576bf8154bdbb79863b5aad69b00119888` | `e2c16edddbb660dc274b63d8c8658962a4a9c809` | `e2c16edddbb660dc274b63d8c8658962a4a9c809` | 一致 |
| `overlay/dsh-dafeiyu-life/lib/life-passive-observation-ledger.mjs` | `1f0107588190f73a4bd1dffc3c47e209e5d7f650` | `58b93d255b783a66858f8d01cc07542af8abddcb` | `58b93d255b783a66858f8d01cc07542af8abddcb` | 一致 |
| `overlay/dsh-dafeiyu-life/lib/life-passive-observation-source.mjs` | `690f4f7fab9ed723a426e14c6c30bb9f082eb872` | `f17a3489a41290802e9dfcc5130b3ae88f78dc3d` | `f17a3489a41290802e9dfcc5130b3ae88f78dc3d` | 一致 |
| `patches/dsh-dafeiyu-life-overlay-sync.patch` | `a3cc1e15c2cde793b7663ecc44785858208bb749` | `56ee8666f484a1e4eb07d3b50be9b5df00a39937` | `56ee8666f484a1e4eb07d3b50be9b5df00a39937` | 一致 |
| `scripts/verify-t04-owner-agreement-host.mjs` | `944c6eabfe6786eaca7a392c2063f0e40fed38e5` | `62a77282df16c7b4d72905831c39ebb3a6eb0e37` | `62a77282df16c7b4d72905831c39ebb3a6eb0e37` | 一致 |
| `test/t05-passive-observation-wiring.test.mjs` | `0b4e70e9a4a51f3a78d4e623dac26b7566f048aa` | `162285112f5706289cafeedfa9f6e8ff4047f93f` | `162285112f5706289cafeedfa9f6e8ff4047f93f` | 一致 |
| `test/wiring.test.mjs` | `d7270bc9bc7f8cd99c03f31b43c5d9f635c9818e` | `6ca0c57ffcc7c888053bdc25589ac60b18c872e5` | `6ca0c57ffcc7c888053bdc25589ac60b18c872e5` | 一致 |

### 2.2 本联合分支在整合之上的增量

T05 源码逻辑**零重构**（上述 4 个运行源码文件与 T05 分支逐字节相同）。本联合分支仅增加回放编排、测试与文档：

1. `scripts/t07-joint-replay.mjs`：在原 `runS04` 主流程结束后追加可选子阶段 `runS04TrustedPortRebuild`，在独立子目录中组合 `makeKernel` + `createPassiveObservationLedger`（`isolated-simulation`）+ `createPassiveAgreementRuntime` + `createOwnerAgreementApplication`，断言 `agreementRef.revision` 落盘与 `read` 剥离、无 `maySend`/`send`、失败无 `candidate`、live 文件与 `owner-agreements.json` 不存在。原 S04 既有流程与断言未改。
2. `docs/fixtures/t07/scenarios/s04-next-day-change.json` 与 `expected/s04-expected.json`：新增声明式 `trustedPortRebuild` 序列（accept rev1 → 留存旧观察 → revoke rev2 → reopen → 同条件 re-accept rev3（同 `agreementId`）→ 跨重启后重放旧观察被拒 `observation-agreement-stale` → 同证据改时间戳被拒 `observation-id-conflict` → 异账号 scope 被拒 `observation-scope-mismatch` → rev3 下新证据留存），以及期望/禁止/未覆盖声明。application 参数使用其 schema 要求的 `music: "exclude"`。
3. `test/t07-t05-a02-joint.test.mjs`（新增 8 项，全部通过）：
   - 撤销 → 同条件重建 → 两次跨重启后旧观察拒绝、改 `observedAt` 冲突、新收据留存；
   - `revise` 到“雨声”再改回“风声”（文本条件与 rev1 相同但 revision 变为 3）仍拒绝 rev1 收据；
   - 模拟 `ledger.record` 落盘后 kernel `retainOpportunity` 抛错的中断：同 revision 跨重启恢复成功，期间 revision 改变则恢复被拒；
   - 原子写身份围栏：`isCurrent` 在锁内（第 2 次）与 `renameSync` 前（第 3 次）失效时，原文件字节不变且无 `.tmp` 残留；
   - 旧 v1 无 `agreementRef` 行可读不可认领，非法/伪造 `agreementRef` 拒绝；
   - 账号/owner/`generation`/`policyRevision`/`characterId`/`accountTag` 变化与 live/simulation 文件隔离（含 `bindPassiveObservationContext` 当前性失效）；
   - builder 时间戳围栏：`acoustic.observedAt` 缺键/非安全整数/未来值均拒绝，8 天前旧材料不被刷新且被 ledger 7 天有效期拒绝；
   - 门禁负向对照：篡改临时夹具副本中 S04 A02 的期望（`finalCandidateCountRev3` 与重放 `ok:true`），`runReplay` 按预期失败并命中对应断言 id。
4. `docs/fixtures/t07/candidate-matrix.json`、`docs/fixtures/t07/README.md`、`docs/ARCHITECTURE_MIGRATION_LEDGER.md`、`docs/PROJECT_PROGRESS.md` 与本报告：记录候选来源、A02 增量验证、迁移台账说明（无迁移、无新状态写入者，`agreementRef` 只是来源收据，唯一当前约定依据仍为 T04 kernel）。
5. `docs/fixtures/t07/candidate-matrix.json` 中原 5 个候选（T03 `82f70551aadfdaaf1a53103d3865bfee8c498aab`、T04/T05 `a44b0292c8860793f2efbbb38fa478e51272864f`、T06 `84f78480b7163d023b0026421b729e56a870d2c1`、T13/A1/A4 `0f4853bf9f7ce2001dd99f496f145f3d6c8024fc`、T07 fixtures `3cbea3e9850a56e83ee588a02389058bd12401cf`）全部保留，追加 T05 A02 fix 一项。

## 3. A02 根因与 T05 修复机制（仅说明整合行为）

1. **根因一：观察投影缺少来源约定 revision 归属**。旧 ledger 行只存观察内容，读取候选时只核对“当前是否有生效约定且条件匹配”。撤销（revision 2）后同条件重建（revision 3，`agreementId` 相同或文本相同）会让 revision 1 留存/持久化的旧观察重新满足当前约定条件，复活为当前候选。
2. **根因二：受信声学时间被构建时刻刷新**。旧 `buildLivePassiveObservation` 用 `now()` 覆盖 `observedAt`，同时 ledger 的 `sameEvidence` 不比对 `observedAt` 且只在新鲜行中查重；重放旧材料时时间被刷新，绕过 7 天有效期与重复判断。
3. **附带发现并修复的生产装配错配**：`autonomous-planner.mjs` 传入的是 16 位 hex `accountTag`，而原 `index.js` 直接将其与 64 位复合 `agreementScope` 比较，真实生产装配下恒不相等而必拒（虽 live 本就因无声学来源 fail-closed，但端口语义错误）。

T05 修复机制：

- **不可变来源收据**：`ledger.record(observation, {agreementRef:{agreementId, revision}, isCurrent})` 在持久化行写入来源 `agreementRef`；`read` 通过 `observationFromRow` 剥离 `agreementRef` 返回原观察形状。当前有效约定仍由唯一 T04 kernel 决定。已留存观察再次 `record` 时要求 `sameAgreementRef`；同 revision 同 `observedAt` 幂等，跨 revision 返回 `observation-agreement-stale`。旧 v1 无收据行保持可读，但不能被新 revision 认领（`read` 可读，进入当前候选需匹配收据）。
- **时间与证据一致性**：`prior` 从全部行（非仅 fresh 行）查找；`sameEvidence` 增加 `observedAt` 比对——同 ID 改时间返回 `observation-id-conflict`，同证据跨 revision 返回 `observation-agreement-stale`。builder 强制要求 `acoustic.observedAt` 存在、`Number.isSafeInteger` 且不晚于 `now()`，否则 `observation-time-invalid`，不再刷新旧材料时间。
- **原子写与身份当前性**：`isCurrent` 在入口、`withLock` 内、`save` 中 `renameSync` 前复查（新建行共调用 3 次），任一时刻失效返回 `owner-context-changed` 并在 `finally` 清理 `.tmp`，不覆盖原文件。
- **装配映射**：新增 `bindPassiveObservationContext({accountTag, isCurrent, getBinding, scopeOf})` 将 planner 的 `accountTag` 映射到复合 scope，并在 `isCurrent` 中绑定 `generation`、`policyRevision`、`owner`、`characterId` 与 `accountTag` 的当前一致性；`index.js` 通过该绑定调用 `passiveAgreementRuntime.observe(context, built.observation)`。

## 4. 红 → 绿证据链

### 4.1 独立 A02 反例复现（仓库外脚本，真实源码模块）

脚本用相同输入序列在目标 worktree 上驱动真实 T04 kernel + T05 ledger/runtime/source：rev1 accept（`music: "exclude"` 等条件）→ 留存旧观察（`acoustic-old-1`，原时间 `1798563600000`）→ revoke（rev2）→ 同条件 re-accept（rev3）→ 重开 ledger/runtime 跨重启重放同一旧 acoustic 材料。

| 指标 | 修复前 `10500d91`（红） | 本联合（绿） |
| --- | --- | --- |
| 首次留存 `observedAt` | `1798563600000` | `1798563600000` |
| 重建后重放返回的 `observedAt` | `1798563720000`（被 builder 刷新） | `1798563600000`（保持原材料时间） |
| 重放结果 | `ok:true, retained:true, reason:null` | `ok:false, retained:false, reason:"observation-agreement-stale"` |
| rev3 下当前候选中的 `audioEvidenceId` | 含 `acoustic-old-1` | `[]`（空） |
| `resurrected` | `true` | `false` |

### 4.2 回放门禁红控（仅回退旧 ledger + source）

在仓库外临时副本中保留新 runtime、新 fixtures 与新运行器，仅将 `life-passive-observation-ledger.mjs` 与 `life-passive-observation-source.mjs` 换回 `10500d91` 旧版本，运行 S04：**FAIL（134/147，13 项断言失败全部集中在 A02 子阶段）**，例如：

- `s04.a02.a02-first-retain-rev1.ledgerRowAgreementRevision`：实际 `null`，期望 `1`；
- `s04.a02.a02-replay-old-after-restart-and-rebuild.retained`：实际 `true`，期望 `false`；
- `s04.a02.a02-replay-old-after-restart-and-rebuild.reason`：实际 `null`，期望 `"observation-agreement-stale"`；
- `s04.a02.a02-replay-old-after-restart-and-rebuild.candidateCount`：实际 `1`，期望 `0`；
- `s04.a02.a02-replay-old-with-new-time.reason`：实际 `null`，期望 `"observation-id-conflict"`。

单测层同样做过旧 ledger 红控：`test/t07-t05-a02-joint.test.mjs` 8 项在旧 ledger 上 **0 pass / 8 fail**；恢复整合后 8/8 通过。所有红控只在临时副本执行，未污染工作分支。

## 5. 本地完整验证结果（Windows，Node 24）

以下验证均在隔离 worktree（代码 HEAD `2f9550577b34324b0db5cd719866f3315082cd7a`）完成。

| 项目 | 命令 / 环境 | 结果 | 证据等级 |
| --- | --- | --- | --- |
| 离线全量与静态门禁 | `node scripts/check-all.mjs`（Node v24.22.3 与 v24.24.0 各跑通） | 4/4 门禁 PASS：语法检查（未装本地 acorn 时 192 文件；本地 `scripts/ast-audit/node_modules` 已装 acorn 后为 195 文件）、补丁覆盖、隐私扫描、设计锁定；离线 **66 个测试文件 419/419 PASS**（较原 407 净增 12：T05 测试 +4、本联合新增 +8）。文档定稿后再次以 Node v24.22.3 全量通过 | 离线测试 |
| S01–S06 联合回放 | `node scripts/t07-joint-replay.mjs`（Node v24.22.3；运行器自建 `<OS_TMPDIR>` 下临时输出目录） | **6/6 PASS，断言共 473/473**：S01 44/44、S02 32/32、S03 129/129、S04 149/149、S05 51/51、S06 68/68。manifest 记录 `gitCommit=2f955057...`、`gitWorktreeDirty:false`、`simulationOnly:true` | **L1 isolated-simulation**（S05 含 L0 存储子项） |
| A02 专项目标 | `node --test test/t05-passive-observation-wiring.test.mjs test/t07-t05-a02-joint.test.mjs` + §4 独立复现与红控 | 9/9 + 8/8 PASS；S04 `trustedPortRebuild` 断言全过；红→绿对照成立 | 离线 + L1 |
| pinned 发行一致性（在线） | `node scripts/verify-patch-apply.mjs`（在线 `npm pack` 拉取 pinned 包） | 通过：`dsh-dafeiyu-life@2.8.7` **57 文件**、`dsh-onebot-qq@0.12.1` **36 文件**逐字节 LF 归一一致；agreement-runtime、memory-runtime、Session rebind 探针通过 | 发行包一致性 |
| pinned 发行一致性（本地归档） | `node scripts/verify-patch-apply.mjs --local-archives <LOCAL_ARCHIVES>` | 同上通过（57 / 36 逐字节一致） | 发行包一致性 |
| AST 架构门禁 | `node scripts/ast-audit/verify.mjs`；`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs`（在线与 `--local-archives` 两种模式；acorn 8.15.0） | Acorn 提取与依赖图 fixture 全过；AST **443 节点 / 1111 边 / 0 unresolved / 4 dynamic / 2 历史 cycles**；`forbidden:[]`、`expandedCycles:[]`；分类 `135/308/0`；词法 `1110 edges`。与原联合候选指标完全一致（T05 未新增模块文件或跨模块依赖边） | AST 静态门禁 |
| 锁定设计与范围保护 | `git diff 10500d91d68b29c2de23053006ed30a5e01c387a HEAD -- docs/xiaoman patches/dsh-onebot-qq*.patch overlay/dsh-onebot-qq shared scripts/architecture-boundaries.mjs`；`node scripts/verify-design-lock.mjs` | diff 为空（UNCHANGED_CONFIRMED）；设计锁定检查通过 | 静态核对 |

## 6. L2/L3 受控真实 Host / Windows 探针（非真实模型、非真实 QQ/B 站）

环境：全新隔离安装树（本工作区外置 `isolated/` 下新建运行目录，按统一补丁链构建 onebot root + shared），DSH `0.3.0-rc.5` Host（`D:/AI/resources/app/dsh/node_modules`），DSH Node **v24.22.3**，脚本化 LLM / 合成身份 / 临时数据目录，不读写生产 profile。用于核对整合 T05 后未破坏同进程既有 T03/T04/T05/T06 与 OneBot 链路：

| 探针 | 结果 |
| --- | --- |
| `verify-t04-owner-agreement-host.mjs`（已含更新后的 T05 合成 acoustic `observedAt` 形状） | **7/7 PASS**：`agent-before-life`、`life-reload-schema-change`、`mid-turn-reload`、`revocation-foreign-missing-schema`、`scope-dispose-release`、`stop-release`、`real-kernel-lifecycle`（真实工具 → gate/application/kernel + T05 端口，含跨重启、改口、撤销生命周期） |
| `verify-t03-matrix-host.mjs`（T03 权限矩阵） | **11/11 PASS**（两管理员、普通成员/群成员拒绝、群管理员、伪造身份、实时撤权、提示词记忆隔离、诊断包脱敏、PTC 间接调用、重启不复活等） |
| `verify-task-guard-host.mjs` | PASS（7 calls / 4 executions / 3 denied） |
| `verify-qq-tool-guard-host.mjs` | PASS（成员 read/write/edit/patch/shell/job/PTC 在 DSH 原生管道执行前拒绝；QQ 安全工具保留；管理员读允许后实时撤权生效） |
| `verify-task-agent-host.mjs` | PASS（真实 AgentRegistry/AgentLoop/ChatBridge：3 agents、8 calls、3 allowed、5 denied、2 invalid origins 在创建 Agent 前拒绝、1 运行中策略取消零提交） |
| `verify-hot-reload.mjs`（OneBot 连接/热重载） | **13/13 PASS** |
| `verify-t06-material-list-host.mjs`（T06 隔离 Windows 任务） | `pass:true`：`passMaterialList`、`passCancel`、`passConcurrentChatFollowup`、`passNotifyRecovery` 均 true，`cleanupOk:true` |

注意：上述 L2/L3 探针中的 T05 观察构件均为**脚本合成 artifact**，仅证明端口在真实 Host 工具管道中的装配与内核生命周期未被本次整合破坏，**不代表真实声学/B 站来源已接入**。

## 7. 远端 CI 证据（GitHub Actions，windows-latest，Node 24）

### 7.1 代码提交 `2f9550577b34324b0db5cd719866f3315082cd7a`（Draft PR #34）

- CI run #966：<https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52684618365>
- **Attempt 1：failure（已知备份偶发，非本次改动引起，原始证据保留）**
  - Job：<https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52684618365/job/163046656807>（runner Node `v24.24.0`）。
  - 门禁 1/4 语法（192 文件）、2/4 补丁覆盖、3/4 隐私扫描、设计基线锁定 **全部 PASS**。
  - 4/4 离线测试共 419 项，**418 pass / 1 fail**。唯一失败为 `test/memory-backup.test.mjs:147`「同秒超过 9 次备份：后缀按数值排序，latestBackupSummary 指向 -10 而不是 -9」在第 157 行循环内断言 `r.ok === true` 得到 `false !== true`（循环执行跨过秒边界导致文件名时间戳变化）。
  - 本任务关注的全部测试在 attempt 1 中均已 ✔ 通过，包括 `T05 A02` 系列、`T07/A02 joint` 8 项、`T07 L1 isolated replay: S01-S06 fixtures pass`、`T05 passive observation port is wired once...` 等。
  - 同一测试在 `10500d91` 的原联合 PR #31（run <https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341>）attempt 1 已出现过相同失败；其根因与修复归属会话 06（A03 CI 偶发）/T13。本分支未修改任何备份相关代码，也未删除或掩盖首次失败日志（attempt 1 完整 job 日志已在本地存档）。
- **Attempt 2：success（仅重跑失败 job，代码未变）**
  - 操作：通过 GitHub Actions `rerun-failed-jobs` 对上述 CI run（#966）重跑失败 job。
  - Job：<https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52684618365/job/163047386812>，**conclusion=success，全部步骤 PASS**：
    - `check-all` 4/4 门禁通过（419/419）；
    - `verify-patch-apply.mjs` 在线 pinned 逐字节检查通过（Life 57 / OneBot 36）；
    - `ast-audit/verify.mjs` 提取与图集成 fixture 通过；
    - `XIAOMAN_AST_AUDIT=1` 的 `verify-patch-apply.mjs` 通过（AST `443/1111/0/4/2`，`forbidden:[]`，`expandedCycles:[]`）及后续 Session rebind / 架构回归测试通过。

### 7.2 本报告与进度文档提交

本报告与 `docs/PROJECT_PROGRESS.md` 滚动记录的提交为**纯 Markdown 文档提交**，其代码、测试、夹具与补丁树与 `2f9550577b34324b0db5cd719866f3315082cd7a` 完全一致。该最终 HEAD 的独立 CI 运行链接与结果记录在 Draft PR #34 的检查记录、PR 评论以及 `docs/PROJECT_PROGRESS.md` 对应条目/本会话交付汇报中（避免在报告内自引用尚未生成的提交 SHA 造成无限追加）。

## 8. 未解决问题与未验证边界（如实声明）

1. **T07 未放行**：本分支只是 A02 的隔离增量联合回放候选，不替代独立验收、不合并任何集成分支。
2. **真实声学/B 站 live 来源未接入**：实际 reader 尚不产生可信结构化 `passiveAgreementEvidence`（`verified-acoustic`），live 生产路径仍在证据构造处 fail-closed。真正新观察必须带来新的受信 receipt/evidence ID；本次验证使用合成声学构件。
3. **跨版本延迟到达且从未留存的观察**：当前修复关闭的是“**已留存/持久化观察**跨 revision 重放/认领”。若未来接入真实 producer，仍需在 producer/读取起点绑定约定 revision 与账号代际凭证，拒绝“读取期间改口、送达时已过期”且从未写入过 ledger 的结果；该实时读取起点 revision 凭证**尚未实现、未验证**。
4. **真实 QQ / B 站 / 模型 L4 NOT RUN**：真实 QQ 收发与 revise/revoke 自然交互、真实 B 站浏览与声学分析、真实模型意图拆分/跨天接话/自主分享话术质量、费用与 24 小时体验均未执行。
5. **回退兼容演练未做**：写入带 `agreementRef` 字段的新 ledger 文件后，旧候选的严格读取器会因未知字段拒绝该文件（fail-closed，不自动覆盖降级）。本次未触碰任何生产文件，实际切换/回退前需在隔离环境做备份恢复与回退演练。
6. **T05 原报告与独立审计中的其余缺口未因本次整合消失**：如 E01–E08 桌面原生能力仍 BLOCKED（本次未重跑 CUA 窗口/输入/截图），D04/D07 上游 aborted pipeline 丢失 typed partial result 根因仍未解决（本次未重复运行 CDE 破坏性子集，沿用原联合结论并保留于 `notVerifiedAnywhere`）。
7. **CI 偶发根因不归本次修复**：`memory-backup` 同秒跨秒失败按已知问题如实保留 attempt 1 证据并交会话 06/T13 根因处理。
8. 本机环境存在外部预设的 `NODE_TLS_REJECT_UNAUTHORIZED=0` 环境变量（非本次任务设置），安装 `scripts/ast-audit` 本地依赖时 npm 打印过警告；acorn 版本固定为 8.15.0 且 fixture 校验通过，远端 CI 在干净环境中同样通过。

## 9. 复现方法（占位路径）

```bash
# 在分支 codex/t07-t05-a02-joint-replay-20261230 的隔离工作目录（<REPO_DIR>）执行
cd <REPO_DIR>
git rev-parse HEAD

# 1. 离线全量、语法、补丁覆盖、隐私、锁定设计
<NODE24> scripts/check-all.mjs

# 2. S01-S06 L1 隔离联合回放（不传 --out，运行器自动在系统临时目录建空目录）
<NODE24> scripts/t07-joint-replay.mjs

# 3. A02 与 T05 专项
<NODE24> --test test/t05-passive-observation-wiring.test.mjs test/t07-t05-a02-joint.test.mjs

# 4. pinned 发行一致性与 AST 门禁（<LOCAL_ARCHIVES> 为本地 pinned tgz 目录；也可省略 --local-archives 在线 npm pack）
<NODE24> scripts/verify-patch-apply.mjs
<NODE24> scripts/verify-patch-apply.mjs --local-archives <LOCAL_ARCHIVES>

cd scripts/ast-audit
<NODE24> <NPM_CLI> install --ignore-scripts --no-audit --no-fund --package-lock=false acorn@8.15.0
<NODE24> verify.mjs
cd ../..
XIAOMAN_AST_AUDIT=1 <NODE24> scripts/verify-patch-apply.mjs --local-archives <LOCAL_ARCHIVES>
```

## 10. 回退点

- 原联合候选分支 `codex/t07-joint-replay-20261230`（`10500d91d68b29c2de23053006ed30a5e01c387a`，Draft PR #31）保持原样未动；如需回退本次增量，直接弃用本增量分支并回到 `10500d91` 即可，不涉及生产回滚（本次未部署、未改生产数据）。
