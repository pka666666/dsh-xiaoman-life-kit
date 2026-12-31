# R4-V02-RUNTIME-R2 运行时计量独立验收报告

- **任务编号**：R4-V02-RUNTIME-R2（R14 任务卡，运行时计量独立验收）
- **会话名称**：R4-V02-RUNTIME-R2｜运行时计量独立验收
- **固定验收对象**：
  - 待验收 PR #70 HEAD（候选）：`6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`
  - 固定开发基线 PR #64：`1b6cd91c698c05f4529d3bd5ff05417b1474bc7e`
  - 上一轮独立报告：`a3ce902933f9b9808914355a5a0c9a0557e8a65e`
  - 只读对照：PR #52 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`；PR #56 `b32aad24f54a49064f06e785b1f38d6da1495c00`（与 #70 共同祖先 `c09587029e49a6ba87ed43ce483984eca30e0e14`）
- **规则与设计基线**：最新 `main` `4a5143fd6176dbcc0b86119107a9f566186d3b60` 的 `AGENTS.md`、`docs/current/management/开发须知.md`（v2）；`management/status` `6f3786a61d692264b7cf23f30c1f50e6565d470f` 的 R14 任务卡与 R13 交付签收；锁定 02 册 T02（未观测费用明确标缺失、计量不保留聊天正文或任务机密）、隐私/计量与 Windows 持久化要求、`docs/current/security/SECURITY.md`（§6 数据/日志/凭据、§7 失败关闭、§8 证据边界）。
- **交付边界**：报告与脱敏证据仅新增于 `acceptance/r4-v02-runtime-r2-acceptance-2027-01-01`；未修改任何产品代码或 PR #70 候选提交，未修改 PR #52/#56，未修改 `management/status` 或锁定设计，未合流、未放行 T02/T07。

## 0. 结论摘要

**总判定：不通过（FAIL / 阻断）。固定候选 `6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0` 当前不具备进入 PR #56 隔离合流的准入条件；需修复下列阻断后重提独立复验。**

上一轮 B1–B5 五项阻断的原始缺陷在候选上实测已修复（多进程零漏记、异常锁路径有界、ACL 失败停止不安全写入且有界、quarantine 有界、不安全路径/链接/额外字段防护均 GREEN）；但 R14 任务卡要求重点重核的「锁恢复守卫崩溃 / PID 复用」「隔离历史与重启缺口」「全淘汰 writer」「未知/缺失/损坏/实际零消耗语义」仍存在确定缺陷：

| ID | 级别 | 缺陷摘要 | 本轮关键证据（`results/`） |
|---|---|---|---|
| **N1** | P1 阻断 | **锁恢复存在永久死路**：空锁文件、畸形/截断 JSON 锁、陈旧 `.reclaim` 守卫（死 PID JSON / 空文件 / 硬链接）、被存活进程复用的死 PID 锁均永不回收；每次 `turn/end` 同步等待约 799–1111ms 后 `lock-busy` 跳过写入且跨重启持续，空锁场景账本永不建立 | `acceptance-probe.json`、`r2-locks.json`、`r2-links.json`、`r2-contract.json` |
| **N2** | P1 阻断 | **跳过写入与 ACL 失败的计量缺口无持久记录，重启后不可观察**：有既存行时 summary 仍报 `state:"ok"`、`gaps.evictedOrMissingSamples:0`、`lockState:"ok"`，export 成功；只在当前进程 `persistence` 有效，进程退出即丢失；不能区分「窗口满但无泄漏」与「长期停写」 | `acceptance-probe.json`、`r2-acl.json`、`r2-locks.json` |
| **N3** | P2 阻断 | **被修剪的隔离历史无任何记录**：quarantine 有界修剪后 summary/reader/export 无累计隔离次数、已修剪文件/字节数或历史字段；4 次 2 MiB 异常轮转后仅见当前 2 个/4 MiB，早先 2 个被删除的隔离项不可追溯，`evictedOrMissingSamples` 仅 3 | `acceptance-probe.json`、`r2-contract.json` |
| **N4** | P2 阻断 | **全淘汰 writer 被遗漏且缺口字段低估**：独立构造 writer `aaaaaaaa` 1 条、`bbbbbbbb` 3 条（400 B 预算），留存仅 `bbbbbbbb:2/3`，`aaaaaaaa` 在留存/摘要/导出/`scanGaps` 完全消失，实际缺失 2 报 1；4×60/1600 B 场景报告值随淘汰分布变化，不能作为完整缺失量 | `acceptance-probe.json`、`r2-contract.json`、`concurrency-candidate.json` |
| **N5** | P3 | **导出契约变化与空账本语义不一致**：导出顶层新增 `state/integrity/gaps`、行新增 `coverageBoundary`；空文件/仅换行 summary 为 `state:"ok", samples:0, totals:null`，export 却拒绝「该账号没有可导出的保留计量记录」 | `acceptance-probe.json`、`r2-compat-pr56.json` |

- **门禁**：候选本地 Windows Node `v22.23.4`：T02 定向 **81/81**；全量 `check-all` **462/462**（独立单跑；并发附加负载观察见 §6）；发行补丁覆盖 53/36、`verify-patch-apply` Life 54/OneBot 36 逐字节一致；AST fixtures 与 `XIAOMAN_AST_AUDIT=1` 通过（`forbidden:[]`、`expandedCycles:[]`）；固定 HEAD Windows CI 测试（[运行记录](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52986599288)）`success`，checkout merge `bd48ce0` tree 与候选 tree 同为 `398bae93d03fb4f590dc57181bb81509273d5b85`。门禁通过不抵消上述行为阻断。
- **声明**：本轮未读取任何真实账号、聊天、账单、费率或生产 profile；费用始终未知；**不得宣称真实账单/真实运行成本已验证，不放行 T02/T07**。

## 1. 范围、变更与证据方法

### 1.1 候选变更范围（#64 → #70）

3 个提交：`c037dea4acd0933fb437c5a524ffde992b9b13cf`（运行时修复）、`adff7eac6838c3171210ba9df0ce507a97f6a122`（强制终止恢复测试）、`6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`（报告与证据）。`git diff --name-status 1b6cd91 6bc1ca7` 共 27 个文件，产品路径仅：

- `overlay/dsh-onebot-qq/lib/foreground-usage.js`（496 → 889 行）
- `scripts/t02-qq-foreground-export.mjs`
- `patches/dsh-onebot-qq-final-sync.patch`

其余为新增 `test/t02-runtime-r2-hardening.test.mjs`、`test/helpers/acl-spawn-mock.cjs`、开发报告 `docs/testing/R4_D02_RUNTIME_R2_20261231.md`、`test/evidence/r4-d02-runtime-r2/`。未新增运行时或 npm 依赖；`bridge.js` 相对 #64 未变（blob `a98cfd2d27d3a0a2ba9a1c23f3002f94eb1f4222`）。

### 1.2 证据层级与边界

1. 在固定候选 detached worktree 上运行仓库门禁、发行补丁、AST 与独立负例探针；基线 `1b6cd91` 同条件对照。
2. 本轮新写 `probes/probe-acceptance.mjs`（13 组场景）独立复现锁恢复、重启缺口、隔离历史、全淘汰 writer、语义矩阵、隐私与一致性。
3. 复跑既有独立探针（R1 原始探针来自 `a3ce902`；R2 探针原样副本在 `probes/r2/`）：ACL、锁、契约、路径竞态、链接、PR #56 兼容性。
4. 只读模拟 PR #70 与 PR #56 合并（detached worktree，`merge --no-commit` 后中止并删除），未提交、未合流。
5. 只读查询 GitHub API 核对固定 HEAD 的 CI/检查/产物与合并提交树。
6. 环境：真实 Windows `10.0.26100`（NTFS）、Node `v22.23.4`；CI 为 GitHub 托管 Windows + Node `v24.24.0`。全部探针仅用合成账号/事件与隔离临时目录，ACL 只统计 ACE 数量/标志，不记录 SID/用户名。

## 2. 上一轮 B1–B5 阻断复验

| 阻断 | 基线 PR #64 本轮对照（RED/部分） | 候选 PR #70 本轮复验（GREEN） | 判定 |
|---|---|---|---|
| **B1** 多进程锁竞争静默漏记 | `baseline-concurrency.json`：4×30 120/120；4×300 1200/1200；8×60 **479/480（缺 1）**；4×60/1600 B 保留 7、`missingSamples:233`、`evictedOrMissingSamples:53` | 4×30 120/120、4×300 1200/1200、8×60 480/480：`missingSamples:0`、`invalidJsonLines:0`、`quarantineCount:0`、`lockDirEntries:0`、`filesAllWithinBudget:true`、export 行数一致；4×60/1600 B 窗口有界（保留 10） | 原 B1 修复成立（基线本轮仅部分复现时序竞态） |
| **B2** 异常锁路径无限挂死 | `baseline-lock-hang.json`：`lockIsDirectory {status:null, signal:"SIGTERM", timedOut:true}` | `lock-hang-candidate.json`：`lockIsDirectory/staleReadOnlyLock/staleDeadPidLock` 均 `status:0, timedOut:false`；死 PID JSON/legacy 锁 242/258ms 回收，锁目录清空；4 轮 `taskkill /F /T` 强杀恢复 232–310ms、无残尾坏行、锁/守卫清空、导出一致 | 原挂死修复成立；锁恢复完整性另见 N1/N2 |
| **B3** ACL 失败仍写、超时阻塞、既有 ACE 未清 | `baseline-windows-acl.json`：预存在 Everyone 目录/文件 after 各 2 ACE；`whoamiUnavailable/whoamiInvalidOutput/icaclsNonZero` 仍落 1 行；`icaclsHang` 3045ms、`whoamiHang` 2028ms | `windows-acl-candidate.json`、`r2-acl.json`：新目录/锁目录 1 条 owner `(OI)(CI)(F)`、文件 `(I)(F)`；预存在 8 ACE 收敛为 1 条 full ACE，既存行保留；5 种失败/超时模式：`persisted:0`、`reasons.acl-unverified`、`ledgerFileExists:false`、目录为空；turnMs 77/79/115/1222/1218 | 写前真实性与有界性成立；失败后重启不可见见 N2 |
| **B4** quarantine 无界、缺口元数据缺失 | `baseline-fs-independent.json`：6 轮累积 **5 个** quarantine（5×2 MiB）；导出仅 6 顶层键 | `acceptance-probe.json`：4 轮各 2 MiB 异常 `.old`，quarantine 数量 1→2→2→2、字节 2→4→4→4 MiB（上限 2 个/4 MiB）；超限 current（4 MiB+）拒绝隔离并记 `quarantine-limit`；清理不跟随 junction | 有界与拒绝成立；历史不可观察见 N3，缺口低估见 N4 |
| **B5** 不安全/损坏路径虚假健康、硬链接/额外字段 | 基线：账本目录 junction summary 健康空；硬链接 current 写入外部文件；导出无完整性字段 | `r2-contract.json`、`r2-links.json`、`r2-path-race.json`：junction/普通文件/锁路径异常均 `state:"unsafe"` 且导出对应拒绝；硬链接/符号链接 current 移入 quarantine、外部内容不变；额外字段 `PRIVATE_CANARY` 在 reader/summary/export 均不出现 | 修复成立；空账本口径差异见 N5 |

补充复跑：`probe-core-candidate.json` 4/4 PASS；`lifecycle-candidate.json` 8 项通过；`probe-fs-candidate.json` S1 单进程轮转 1800/1800、S2 4×300 1200/1200、S3 6×320 并发轮转 1920/1920（max 524,062 B ≤ 524,288 B）、S4 小预算 0 坏行、S7 异常 `.old` 保留、S9 readerRace 其他错误 0；`forcedTermination` 12 轮仅 3 行有效（固定短窗口受新 ACL 异步首写延迟影响，强杀证明由 `r2-locks.json` 4 轮与仓库测试补足）。

## 3. 本轮阻断明细

### 3.1 N1（P1 阻断）锁恢复永久死路：空锁 / 畸形锁 / 陈旧守卫 / PID 复用

实测（`acceptance-probe.json`、`r2-locks.json`、`r2-links.json`）：

| 场景 | 本轮实测 |
|---|---|
| 空锁文件（0 B，模拟 `O_EXCL` 创建后、写 payload 前崩溃） | 两个全新 meter 首个 turn 分别 **1042 / 1052ms**，`persistence {attempted:1,persisted:0,skipped:1,reasons:{lock-busy:1}}`；`ledgerExists:false`、锁文件保持 0 B；重启 summary `state:"missing"`、export「该账号没有可导出的保留计量记录」 |
| 畸形/截断 JSON 锁（23 B） | turn **1037ms**，`lock-busy:1`，锁保留且内容不变，`ledgerExists:false`，重启 summary `state:"missing"` |
| 死 PID 锁 + 陈旧 `.reclaim` 守卫（死 PID JSON） | 有既存 1 行；后续 turn **1111 / 799ms**，`lock-busy:2`，锁与守卫均保留；重启 summary **`state:"ok", samples:1, gaps.evictedOrMissingSamples:0, lockState:"ok"`**，export 成功 1 行 |
| 死 PID 锁 + 空守卫（0 B） | turn **1102 / 800ms**，`lock-busy:2`；锁/守卫保留；summary 仍 `ok/gaps 0` |
| 死 PID 锁 + 硬链接守卫（外部 18 B 不变） | turn **1089 / 800ms**，`lock-busy:2`；外部未被改写（安全），但守卫永不被清理、死锁永不回收；summary 仍 `ok/gaps 0` |
| PID 复用（锁记录 PID 为当前存活进程，`at:1` 古早时间） | turn **1081ms**，`lock-busy:1`，锁保留；summary `ok/samples:1/gaps:0/lockState:"ok"` |
| 正例：真实死子进程 PID（JSON / legacy） | turn **242 / 258ms**，`persisted:1`，锁目录清空，summary samples 1 |

根因（`overlay/dsh-onebot-qq/lib/foreground-usage.js`）：

1. `#acquireLock`（约 527–562 行）在 `EEXIST` 时仅当 `#readLockOwner(lockFile)` 解析成功且 `!pidAlive(owner.pid)` 才尝试回收；空文件、截断 JSON、token/pid 校验失败时 `#readLockOwner` 返回 `null`，直接等到 deadline 返回 `lock-busy`，从不回收或隔离坏锁。进程在 `openSync(O_EXCL)` 与写入 payload 之间被强杀/断电即留下 0 B 锁，此账号计量永久停写。
2. `#reclaimStaleLock`（约 505–525 行）用 `O_EXCL` 创建 `.reclaim` 守卫，若守卫已存在（回收过程中崩溃留下）直接 `return false`，从不检查守卫自身 PID/过期/接管；空守卫/硬链接守卫则因 `#readLockOwner(guard)===null` 永不清理。一次「回收中崩溃」即永久卡死该账号锁。
3. 锁记录虽有 `at` 字段，但存活判断仅用 `pidAlive(owner.pid)`，无年龄上限、进程启动时间或 token 校验之外的复用防护；死进程 PID 被系统复用后锁在复用进程存活期间永不回收。
4. 影响：每次 `turn/end` 同步阻塞事件循环约 0.8–1.1s（含 ACL 首写约 0.2s），跨重启持续；因 N2 无持久缺口记录，任何消费者看到 `state:"ok"/gaps:0` 或 `missing`，而非「账本已停写且缺口未知」。违反任务卡「锁恢复守卫崩溃 / PID 复用」与验收项 2、5、7。

### 3.2 N2（P1 阻断）跳过写入 / ACL 失败的缺口重启后不可观察

- `acceptance-probe.json → skippedWriteRestart`：先写 1 行，再用存活 PID 锁令下一条样本 `lock-busy` 跳过（进程内 `persistence {attempted:1,persisted:0,skipped:1}`）；重启后 summary `{state:"ok",samples:1,gaps.evictedOrMissingSamples:0,integrity.lockState:"ok"}`，export 成功仅 1 行。`actualLostSamples:1, reportedMissingSamples:0`。
- `r2-acl.json → aclFailureRestartObservability`：既存 2 行后 ACL 失败进程 2 条样本全部 `acl-unverified` 跳过；重启 summary 仍 `samples:2, totals 等于既存合计, gaps:0`；随后新进程正常追加 2 条变成 4 条，无任何「曾跳过 2 条」痕迹。
- 机制：`persistenceGaps()` 只统计当前 meter 内存 `#persistStats`；`scanGaps`（约 200–216 行）仅从留存行的 `(writer, sample)` 序列推断缺口。`lock-busy` / `acl-unverified` / `ledger-path-unsafe` / `quarantine-limit` / `ledger-file-unsafe` 跳过的样本既未落盘也无持久计数器；被窗口整体淘汰的 writer 同样进入此不可见集合。若同一 writer 后续有留存行，序号跳号可能被 `scanGaps` 间接看到；但全跳过或后来被淘汰的 writer 完全消失，不能依赖。
- 影响：违反验收项 5「数据丢失和计量缺口在重启后的可观察性」与项 7「避免将不完整结果描述为完整」；`windowComplete:false` 仅能全局提示「未必完整」，无法区分正常窗口淘汰与长期 ACL 失败/锁死停写。

### 3.3 N3（P2 阻断）quarantine 修剪后隔离历史消失

`acceptance-probe.json → quarantineBoundsHistory` / `r2-contract.json → quarantineBounds`：4 轮各注入 2 MiB 异常 `.old` 目录。quarantine 数量与字节始终有界（1→2→2→2 个；2→4→4→4 MiB，上限 2 个/4,194,304 B），但第 3、4 轮会按 mtime 删除最旧隔离项（2 个隔离项、约 4 MiB 被移除），输出仅保留当前 `quarantinedFiles:2, quarantinedBytes:4,194,304`：

- summary 键固定 13 个，无累计隔离次数、已修剪文件/字节、最早/最近隔离时间等历史字段（`historyVisible:false`）；
- export 顶层仅 `kind,schema,evidence,coverageBoundary,state,integrity,gaps,note,rows`，同样无历史；
- 4 次异常轮转后 `gaps.evictedOrMissingSamples` 仅 3（当前保留行序号缺口），不能说明已隔离/已修剪数据规模；重启仅能证明「当前 2 个文件一致」，不能证明「曾经隔离 4 次、删除 2 次」。

影响：任务卡明确要求重核「移除隔离历史及重启缺口」；数据丢失审计线索在修剪瞬间永久消失。开发测试 `R2 quarantine 有界...` 只断言当前数量/字节上界，未覆盖修剪历史。

### 3.4 N4（P2 阻断）全淘汰 writer 遗漏与缺口字段低估

- `acceptance-probe.json → windowEviction` / `r2-contract.json → windowEviction`：writer `aaaaaaaa` 写 1 条、writer `bbbbbbbb` 写 3 条（400 B 预算），留存 2 条 `bbbbbbbb:2`、`bbbbbbbb:3`；`writersRetained:["bbbbbbbb"]`，`writerAaaaaaaaaPresent:false`；`aaaaaaaa` 在留存、reader、summary、export、`scanGaps` 中无任何痕迹；`gaps.evictedOrMissingSamples:1` 而 `actualMissingSamples:2`（少 1 = 被整体淘汰 writer 的全部 1 条）。
- `concurrency-candidate.json` 的 4×60/1600 B：本轮独立分布保留 10 条、`missingSamples:230`、`evictedOrMissingSamples:230`（本轮所有 writer 仍有留存行，故序号缺口恰好等于缺失）；但 `r2-contract` 构造场景稳定 1 vs 2；既有开发报告第 67 行/表称该场景 110，其他独立复跑曾得 170。该字段对淘汰分布高度敏感，不能作为完整缺失量消费。
- 缓解事实：候选恒返回 `windowComplete:false` 与 `coverageBoundary:"retained-window-not-complete-target"`，未把保留窗口宣称为完整账单；但数值字段仍以「可统计缺口」呈现，且无 `lostUnknown`/`evictedWriters` 等区分字段，任务 7「全部被窗口淘汰的 writer 是否会被遗漏」答案为**会遗漏**。
- 建议与 N2 一并设计：持久化 `attempted/persisted/skipped` 计数（含原因、按账号）与 writer 高水位/注册表，明确区分「已确认丢失/淘汰」「未知缺失」「保留窗口内可推断缺口」。

### 3.5 N5（P3）导出契约变化与空账本语义差异

- `acceptance-probe.json → consistency`：候选 export 顶层 9 键（新增 `state/integrity/gaps`），行 13 键（新增 `coverageBoundary`）；R1 导出为 6 顶层键。新消费方须按新契约读取；旧「仅 6 键」假设会忽略完整性与缺口信息。`#56` 现有 `parseDocument` 可解析（见 §5.3）。
- 空文件 / 仅换行账本：summary `state:"ok", samples:0, observed:0, totals:null, damaged:0`，export 却拒绝「该账号没有可导出的保留计量记录」；missing 目录双方一致拒绝。建议统一口径或在契约中明示。
- 除此之外，正常/隔离场景 summary、reader、export 的 samples/observed/unknown/gaps/state/quarantine 字段一致（`consistency` 与 `r2-contract` 8 项标志）；但 N2 下三者「一致地漏报」。`r2-links` 的 `oldSymlink/oldHardlink` 出现 `duplicateSamples:1` 系探针预置旧文件同号样本的夹具噪声。

## 4. 多进程、锁、ACL、路径竞态与链接复验（验收项 2/3/4）

### 4.1 多进程压力与崩溃回收

- `concurrency-candidate.json`：4×30 120/120、4×300 1200/1200、8×60 480/480，全部 `missingSamples:0`、`invalidJsonLines:0`、`quarantineCount:0`、`lockDirEntries:0`、`filesAllWithinBudget:true`、export 与留存一致；8×60 `turn/end` 最大 364ms（≥250ms 10 次），4×300 最大 248ms。4×60/1600 B 窗口有界保留 10 条。
- `r2-locks.json → sigkillRecovery`：4 轮循环写入进程在杀前已有 3/5/4/3 行有效行，`taskkill /F /T` 强杀后恢复 turn 310/247/241/232ms，`persisted:1`，锁目录清空、守卫不存在、`damaged:0`、`tornTail:false`，export 与保留一致（23 行）。
- `r2-locks.json` 正例：真实死子进程 PID JSON/legacy 锁 239/255ms 回收，summary samples 1；活锁/畸形锁等待有界但畸形锁不可恢复见 N1。
- 锁等待有界：最长观测 turn 约 1.11s（ACL 首次约 0.2s + 锁等待 0.8s 或 ACL 挂起约 1.2s）；无无限挂死。但锁死场景每回合同步阻塞事件循环，且 N1 使其跨重启持续。

### 4.2 真实 Windows ACL、既有目录与失败/超时非阻塞

- `r2-acl.json → fresh`：账本目录、锁目录各 1 条 `(OI)(CI)(F)`，文件 1 条 `(I)(F)`，`hasEveryone:false`；turnMs1 191、第二次 7。
- `preexistingExplicitEveryone`：授权前目录/锁目录/current/old 各 8 条 ACE（含显式 Everyone 与继承），处理后全部收敛为 1 条 owner full ACE（目录 `(OI)(CI)(F)`、文件 `(F)`），既存 4 行样本保留。
- `failModes`（5 种）：whoami-missing 77ms、whoami-invalid 79ms、icacls-fail 115ms、icacls-hang 1222ms、whoami-hang 1218ms；均 `persistence {attempted:2,persisted:0,skipped:2,reasons:{acl-unverified:2}}`、`ledgerFileExists:false`、目录为空，内存样本 2 行仍保留；未观察到 ACL 失败/超时下不安全写入。
- 边界与风险：ACL 首次写同步 sleep 轮询上限 1200ms，阻塞事件循环；本轮并发运行 `check-all` + 单独 T02 测试时出现 ACL 超时导致 9 项测试期望失败（安全降级为 `acl-unverified`，详见 `results/check-all-concurrent-load-observation.txt`；单独重跑 462/462）。该负载敏感性会放大 N2 的静默计量缺口；ACL 仅隔离 NTFS 临时目录实测，不等同真实生产 profile/域策略/EFS 安全证明。

### 4.3 路径替换竞态、junction 与硬链接

- `r2-path-race.json → aclWindowSwap`（5 次）：ACL 窗口内账本目录换为指向外部的 junction，5/5 次写侧 `reasons:{ledger-path-unsafe:1}` 跳过持久化，外部目录 ACL 保持 7 条、外部 0 条目，内存保留 1 行，summary `state:"unsafe", reason:"ledger-dir-not-directory"`。
- `continuousSwap`：持续交替替换 junction 期间 561 次持久化尝试，`persisted:547`、`skipped:14`（均 `ledger-path-unsafe`），外部 0 条目 0 行，账本 546 行、damaged 0、gaps 15（14 跳过序号 + 1 窗口淘汰，可见同一 writer 留存行时序号跳号的部分可见性）；未观察到越界写入或外部 ACL 被改写。
- `r2-links.json`：`currentSymlink`（72 B 链接）/`currentHardlink`（21 B）移入 quarantine，外部内容保持 `OUTSIDE_SYMLINK_KEEP`/`OUTSIDE_HARDLINK_KEEP`、无账本行，新 current 正常写 1 行；`oldSymlink`（68 B）/`oldHardlink`（19 B）轮转时隔离，外部不变；`lockSymlink` 返回 `lock-path-unsafe`、不写账本、外部不变；`guardHardlink` 外部不变但触发 N1 永久锁死。

## 5. summary/reader/export 一致性与 PR #56 只读兼容性（验收项 6/8）

### 5.1 语义矩阵（`acceptance-probe.json → semanticsMatrix`）

| 输入 | summary | 导出 | 判定 |
|---|---|---|---|
| missing 目录 | `state:"missing", samples:0, totals:null` | 拒绝「未找到…」 | 缺失 ≠ 零 |
| 空文件 / 仅换行 | `state:"ok", samples:0, observed:0, totals:null` | 拒绝「没有可导出的保留计量记录」 | N5 口径差异 |
| unknownOnly（usage-not-reported） | `state:"ok", samples:1, observed:0, unknown:1, totals:null` | 成功 1 行 | 未知 ≠ 零 |
| 实际零消耗（observed-delta 全 0） | `state:"ok", samples:1, observed:1, unknown:0, totals.totalTokens:0` | 成功 1 行 | 与未知区分 |
| 残尾 / 中间坏行 | `state:"damaged", damagedLines:1, totals:null` | 拒绝「第 2 行解析失败」 | fail-closed |
| 账本目录 junction | `state:"unsafe", unsafeFiles:1, totals:null` | 拒绝「不是普通目录」 | fail-closed |
| 锁目录 junction | `state:"unsafe", reason:"lock-path-unsafe", lockState:"unsafe"` | 拒绝「锁路径不安全」 | fail-closed |
| 额外字段 canary | reader/summary/export 均无 `PRIVATE_CANARY` | 行键白名单 13 键 / usage 5 键 | 隐私不输出 |

- `r2-contract.json → semanticsMatrix` 19 项与上述一致，另含 `damagedInvalidRow`（计量结构非法）、`damagedMissingField`（耗时非法）、`invalidUtf8`（无效 UTF-8）、`lockFileDirectory/Hardlink/Oversized` 均 fail-closed；`unknownMixedStatuses` 2 条未知 → `observed:0, unknown:2, totals:null`。
- `quarantineOversizeReject`：4,194,404 B current 被拒绝隔离，`reasons:{quarantine-limit:1}`，保持 damaged，导出报读取上限；`quarantinePruneJunctionNoFollow` 清理不跟随 junction，外部 victim 内容保持。
- 三入口一致性：正常场景 summary samples/observed/unknown/totals/gaps、reader 行数、export 行数与合计一致；隔离场景 `quarantinedFiles/Bytes`、`gaps`、`state` 一致；N2/N3/N4 是共同漏报而非入口分歧。

### 5.2 PR #56 现有离线消费者兼容性（只读实测）

`r2-compat-pr56.json`（候选导出文档交给 PR #56 `scripts/t02-metering-compare.mjs` 的 `parseDocument` / `compareMeasurements`）：

- 5 组文档 `normalObserved/unknownOnly/zero/mixed/extraFields` 均 `parseOk:true, compareOk:true`；`targetTotal` 保持 `null`，`targetCompleteCoverage:false`，reasons 含 `retained-window-not-complete-target`，`costStatus:"unknown-not-estimated"`；`unknownOnly`/`mixed` 增加 `coverage-gaps-unknown`；`zero` 保持 `groupObservedTotal:0`；`extraFields` 无 canary。
- PR #56 `t02-retained-evidence` 期望错误文案仍匹配：`账本含无效 UTF-8`、`日志文件超过读取上限`、`QQ 账本第 1 行时间字段非法`（`pr56RetainedEvidenceExpectations` 3/3 true）。
- 静态集成事实（只读）：
  - PR #56 `bridge.js` 构造 `ForegroundUsageMeter` **未传 `dataDir`**；其 `foreground-usage.js` 仍为旧 116 行无持久化版本（blob `a4bc4e28…` vs 候选 `6623e11e…`）；
  - 候选 `bridge.js`（继承 #52/#64）传入 `dataDir: join(deps.dshHome,'data')`（`dshHome` 缺失时为 `undefined`，无持久化静默降级风险需组合时核对）；
  - `t02-qq-foreground-export.mjs` 候选与 #56 为 add/add 不同内容（`29ac0dd4…` vs `4f98ff2c…`）；`t02-metering-compare.mjs`（`6c89c3a8…`）与 `t02-retained-snapshot.mjs`（`7accd508…`）两分支 blob 相同；
  - PR #56 架构清单未登记 `qq-foreground-usage/` 与 `qq-foreground-usage-locks/`（仅登记 `qq.foreground-usage` 缓存项）。
- 只读合并模拟（`results/merge-sim-summary.txt`）：4 个冲突文件共 **28 个冲突块**——`docs/ARCHITECTURE_MIGRATION_LEDGER.md` 1、`docs/PROJECT_PROGRESS.md` 1、`patches/dsh-onebot-qq-final-sync.patch` 19、`scripts/t02-qq-foreground-export.mjs` add/add 7；`bridge.js` 文本自动合并但未做组合行为验证。结论：**不能只替换 writer 或机械取任一侧**，必须下一轮隔离合流并重验。

## 6. 门禁核对（验收项 9）

| 项目 | 本轮结果 | 证据 |
|---|---|---|
| T02 定向测试（Windows，Node v22.23.4） | **81 tests / 81 pass / 0 fail**（含新增 R2 7 项） | `results/t02-81-candidate.txt` |
| 全量门禁 `node scripts/check-all.mjs` | 独立单跑退出 0：语法 194 文件、补丁覆盖 Life 53/OneBot 36、隐私扫描 294 文本文件无命中、设计锁定、离线测试 70 文件 **462/462** | `results/check-all-candidate.txt` |
| 补丁覆盖 `verify-patch-coverage.mjs` | 退出 0：Life 53 补丁/1 原样/2 增量层；OneBot 36/0/2 | `results/patch-coverage-candidate.txt` |
| 发行一致性 `verify-patch-apply.mjs` | 退出 0：Life 54、OneBot 36 逐字节 LF 归一一致；`architecture-boundaries []`；`dependency-inventory {440,1106,0,676,6}` | `results/verify-patch-apply-candidate.txt` |
| AST 审计 | fixtures passed；`XIAOMAN_AST_AUDIT=1`：`ast-inventory {440,1107,0,675,4,2}`、`ast-regressions {forbidden:[],expandedCycles:[]}`、分类 `{132,308,0}` | `results/ast-fixtures.txt`、`results/ast-verify-patch-apply-candidate.txt` |
| 固定 HEAD Windows CI | [测试运行](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52986599288) `completed/success`，head `6bc1ca7…`，attempt 1；job `check-all (windows-latest)` 全部步骤 success；checkout `refs/remotes/pull/70/merge` = `bd48ce0`（Merge 6bc1ca7 into 1b6cd91），tree `398bae93…` 与候选 tree 相同；artifact `dependency-inventory` 73,896 B，digest `sha256:79e73102…`；唯一 check-run success | `results/ci-*.json`、`ci-job.log`、`ci-merge-commit.json` |

说明：CI 日志为 Node `v24.24.0`，本地为 `v22.23.4`；两者在 81/81、462/462、补丁 54/36、`ast-inventory 440/1107/0/675/4/2` 上数值一致。独立负例（N1–N5、ACL 失败/超时、路径竞态、链接、语义矩阵、兼容性）见 §2–§5。CI 成功只证明既有门禁通过，不覆盖 N1–N4 行为缺口。

## 7. 下一轮隔离合流准入矩阵（面向 PR #56）

> 当前裁定：**6bc1ca7 不具备合流准入**。下轮需以修复 N1–N4 后的新候选重走独立验收，并在独立集成分支（不合入 #52/#56 主线）完成组合验证。冲突来自只读合并模拟（28 块）。

| # | 文件 / 区域 | 合并状态与冲突 | 准入条件（必须全部满足） | 当前准入 |
|---|---|---|---|---|
| 1 | `overlay/dsh-onebot-qq/lib/foreground-usage.js`（#56 旧 116 行 → #70 889 行，整体替换） | #56 侧未改（=共同祖先）；候选单方修改，无文本冲突 | 修 N1/N2/N3/N4：空/畸形锁与守卫残留可恢复或有界降级；PID 复用/锁年龄/所有权策略；持久化跳过与淘汰 writer 缺口计数；隔离历史计数/已修剪量；补回归测试（空锁、畸形锁、守卫崩溃、PID 复用、隔离修剪、全淘汰 writer、重启缺口） | **阻塞** |
| 2 | `overlay/dsh-onebot-qq/lib/bridge.js`（`dataDir` 接线） | 自动合并；#56 构造器无 `dataDir`，候选传 `join(deps.dshHome,'data')` | 组合后核对 `deps.dshHome` 有/无两种取值：有则持久化到 `<dshHome>/data/qq-foreground-usage*`，无则显式告警/失败关闭而非静默不落盘；跑 bridge 生命周期与 T02 测试；禁止只替换 writer 漏接线 | **需组合复验** |
| 3 | `scripts/t02-qq-foreground-export.mjs` | **add/add 冲突 7 块**（候选 `29ac0dd4…` vs #56 `4f98ff2c…`） | 逐块评审合并两分支导出演进：保留候选 `state/integrity/gaps/coverageBoundary` 与白名单校验，核对 #56 侧自有改动不丢失；合并后重跑 #56 `t02-metering-compare`/`t02-retained-snapshot` 兼容与 retained-evidence 文案；统一空账本语义（N5） | **阻塞（需专评审）** |
| 4 | `patches/dsh-onebot-qq-final-sync.patch` | **内容冲突 19 块** | 禁止手工拼冲突；按组合后 overlay 重新生成 final-sync；重跑 `verify-patch-coverage`、`verify-patch-apply`（含 `XIAOMAN_AST_AUDIT=1`），Life 54/OneBot 36 逐字节一致、`ast-regressions` 为空 | **阻塞（需重新生成）** |
| 5 | 架构/状态清单：`scripts/architecture-manifests/state-ownership.json`、`runtime-resources.json` 及邻居清单 | #56 未登记账本/锁目录（仅登记 `qq.foreground-usage` 缓存） | 登记 `qq-foreground-usage/`（current/old/quarantine；有界 ≤2 文件且单文件 ≤512 KiB 逻辑上限、隔离 ≤2 文件/4 MiB）与 `qq-foreground-usage-locks/`（锁/守卫），注明非安全边界与失败降级语义；更新分类/边界/AST 门禁与清单指纹 | **阻塞** |
| 6 | `test/t02-runtime-r2-hardening.test.mjs`、`test/helpers/acl-spawn-mock.cjs` | 候选新增，无冲突 | 随组合带入；按 #1 补充 N1–N4 回归；mock 仅 `--require` 注入，不改生产路径 | 可带入（需补测） |
| 7 | `docs/ARCHITECTURE_MIGRATION_LEDGER.md`、`docs/PROJECT_PROGRESS.md` | 各 1 块冲突 | 按组合后真实状态重写双方条目，不取单侧；不改锁定设计与 `management/status` | 文档解决 |
| 8 | `docs/testing/R4_D02_RUNTIME_R2_20261231.md`、`test/evidence/r4-d02-runtime-r2/` | 仅候选分支新增 | 不属于运行时组合，**不进入 #56** | 排除 |
| 9 | #52 T14、`management/status`、PR #56 分支本体 | 只读对照 | 不修改、不合流、不提前放行 T02/T07 | 排除 |

**组合后（合流前）最低复验门禁**：① N1–N4 修复与新增回归全绿；② 81+ 项 T02、`check-all`、`verify-patch-coverage`、`verify-patch-apply`（含 AST）；③ 组合后 Windows CI 精确 HEAD success；④ 重跑本轮锁（空锁/畸形锁/守卫/PID 复用）、ACL、契约（隔离历史/重启缺口/全淘汰 writer）、路径竞态、链接、#56 兼容探针；⑤ 明确记录新导出契约供 #56 离线消费者与下游快照脚本使用，不沿用旧 6 键假设；⑥ 确认未触碰 `f74bc6c…`（#52）与 T14。

## 8. 未验证项与声明

1. **真实账单/成本未验证**：未读取真实账号、聊天、账单、费率或生产运行消耗；费用恒为 `null`/`unknown-not-estimated` 或 `price-and-route-unverified`；不得宣称节省金额或真实账单已验证。
2. **真实 Windows 生产 profile ACL 未验证**：仅隔离 NTFS 临时目录；共享机器多账号、域策略、EFS、真实用户 SID 未测；ACL 为 best-effort 防护，不等同安全边界证明；ACL 失败会安全停写但依赖本机 `icacls` 输出格式与 1200ms 预算。
3. **断电持久性未验证**：仅进程强杀（`taskkill /F /T`、SIGKILL）与正常重启；目录元数据未 fsync，断电/掉盘后最后一行与目录项状态未知；N1 空锁系等价状态注入，非真实断电注入。
4. **真实 Host/QQ 端到端未验证**：未启动真实 Desktop Host、QQ 渠道或模型路由；`onSessionEvent` 引用稳定性、热重载、真实重启时序沿用 R1 未验证清单。
5. **高并发长尾未充分采样**：候选 8×60 `turn/end` 最大 364ms；并发 `check-all` + T02 附加负载出现 ACL 超时（453/462），说明 1200ms ACL 预算对负载敏感；未做更长压力与资源上限验证。
6. **旧风险保留**：`accountTag` 为确定性 64-bit 伪名而非强匿名；迟到旧 scope 产生 `scope-changed` 并忽略新回合 `turn/end`（沿用 R1，未改）；`scanGaps` 无全量完整性证明（N4）。
7. **PR #56 仅只读**：合并模拟仅记录文本冲突，不代表组合后可运行或门禁通过；未提交合并、未修改 #56/#52 分支。
8. 本轮未修改产品代码、未实际合流 PR #56；**不放行 T02/T07**。

## 9. 证据索引与复现

- 报告：`docs/current/testing/R4_V02_RUNTIME_R2_INDEPENDENT_ACCEPTANCE_2027-01-01.md`
- 脱敏证据：`test/evidence/r4-v02-runtime-r2-acceptance-2027-01-01/`
  - `README.md`：固定对象、环境、脱敏说明、逐文件清单与复现命令
  - `probes/probe-acceptance.mjs`：本轮新写核心阻断探针（13 组场景）
  - `probes/r2/`：既有独立 R2 探针原样副本（ACL 含 `acl-spawn-mock.cjs`、锁、契约、路径竞态、链接、#56 兼容）
  - `results/`：81 项、全量门禁、补丁覆盖/应用、AST、R1 七组探针、基线四组对照、R2 六组探针、`acceptance-probe.json`、CI 元数据/日志、合并模拟摘要
- 上一轮原始探针：`a3ce902933f9b9808914355a5a0c9a0557e8a65e` 的 `docs/current/testing/r4-v02-runtime-r1-evidence/probes/`（未在本分支重复收录以保持隐私扫描零命中；复现命令见 README）。

## 10. 最终裁定

对固定候选 `6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`：**不通过（FAIL / 阻断）**。

- **认可**：B1–B5 原五项阻断的根因修复在候选上实测成立；81/81、462/462、发行补丁、AST、固定 HEAD Windows CI 均通过；ACL 写前失败停止写入且前台等待有界；quarantine 当前占用有界；不安全路径/TOCTOU/链接/额外字段防护有效；#56 既有离线消费者可解析候选新导出。
- **阻断**：N1（锁恢复守卫/空锁/畸形锁/PID 复用永久锁死）、N2（跳过写入/ACL 失败与重启后缺口不可观察）、N3（隔离修剪历史无记录）、N4（全淘汰 writer 遗漏与缺口计数低估）须在下一候选修复并补回归测试后重新独立验收；N5 须统一空账本语义并记录导出契约变化。
- **合流**：不建议合流 PR #56；下一轮按 §7 矩阵在独立集成分支完成组合并重新验收；**不放行 T02/T07；不宣称真实账单已验证**。
