# R4-V02-RUNTIME-R2 运行时计量独立验收报告

- **任务编号**：R4-V02-RUNTIME-R2（运行时计量独立验收，R14 任务卡）
- **会话名称**：R4-V02-RUNTIME-R2｜运行时计量独立验收
- **固定验收对象**：
  - 待验收 PR #70 HEAD（候选）：`6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`
  - 固定开发基线 PR #64：`1b6cd91c698c05f4529d3bd5ff05417b1474bc7e`
  - 上一轮独立报告：`a3ce902933f9b9808914355a5a0c9a0557e8a65e`（分支 `acceptance/r4-v02-runtime-r1-evidence-20261231`）
  - 只读对照（不合流、不改写）：PR #52 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`；PR #56 `b32aad24f54a49064f06e785b1f38d6da1495c00`（与 #70 共同祖先 `c09587029e49a6ba87ed43ce483984eca30e0e14`）
- **规则与基线**：最新 `main` `4a5143fd6176dbcc0b86119107a9f566186d3b60` 的 `AGENTS.md`、`docs/current/management/开发须知.md`（v2）；`management/status` `6f3786a61d692264b7cf23f30c1f50e6565d470f` 的 R14 任务卡与 R13 交付签收；锁定设计 T02 运行时计量、隐私/计量与 Windows 持久化要求、`docs/current/security/SECURITY.md`。T02 运行时计量所有权仍为 `overlay/dsh-onebot-qq/lib/foreground-usage.js`（writer/reader/summary），离线消费链为 `scripts/t02-qq-foreground-export.mjs`、`t02-metering-compare.mjs`、`t02-retained-snapshot.mjs`。
- **交付边界**：本报告与脱敏证据仅新增于 `acceptance/r4-v02-runtime-r2-evidence-20261231` 分支；未修改任何产品代码、未修改 PR #56/#52、未修改 `management/status` 或锁定设计、未合流、未放行 T02/T07。

## 0. 结论摘要

**总判定：不通过（FAIL / 阻断）。固定 HEAD `6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0` 当前不具备进入 PR #56 隔离合流的准入条件；需修复本轮新发现的阻断后重提独立复验。**

上一轮 B1–B5 五项阻断在候选上的原始缺陷均已被针对性修复（ACL 写前真实性、锁路径挂死、quarantine 有界、不安全路径摘要/导出一致、并发零漏记、链接/额外字段防护均实测 GREEN）；但 R14 任务卡要求重点重核的「锁恢复守卫崩溃 / PID 复用」「移除隔离历史与重启缺口」「全淘汰 writer」上存在确定的逻辑缺陷：

| ID | 级别 | 缺陷 | 关键证据（`results/`） |
|---|---|---|---|
| **N1** | P1 阻断 | **锁恢复存在永久死路**：空锁文件、畸形 JSON 锁、陈旧 `.reclaim` 守卫残留（死 PID JSON / 空文件 / 硬链接）、被存活进程复用的死 PID 锁均**永不回收**；每次 `turn/end` 等待约 801–1136ms 后 `lock-busy` 跳过写入且跨重启持续；空锁场景账本永不建立 | `r2-locks.json`、`r2-links.json`、`r2-contract.json` (`skippedTailRestart`) |
| **N2** | P1 阻断 | **跳过写入与全淘汰 writer 的计量缺口无持久记录，重启后不可观察**：`lock-busy` / `acl-unverified` / `ledger-path-unsafe` 跳过的样本、被窗口整体淘汰的 writer 在重启后的 summary/export 中不体现（有既存行时仍报 `state:"ok"`、`gaps.evictedOrMissingSamples:0`、`lockState:"ok"`；无账本时报 `missing`），违反任务 5/7「不能伪称完整/零」 | `r2-locks.json`、`r2-acl.json`、`r2-contract.json` |
| **N3** | P2 阻断 | **被移除的隔离历史无任何记录**：quarantine 有界修剪后，summary/reader/export 均无累计隔离、已修剪文件/字节数或历史字段（`hasHistory:false`）；4 次异常轮转后 `evictedOrMissingSamples` 仅 3 | `r2-contract.json` (`quarantineBounds`) |
| **N4** | P2 阻断 | **全淘汰 writer 被计数遗漏且缺口字段低估损失**：独立 4×60/1600B 场景实际缺失 230 条，候选 `evictedOrMissingSamples=170`（少 60 = 1 个被整体淘汰 writer 的全部 60 条）；`windowEviction` 实际缺 2 报 1，writer `aaaaaaaa` 在留存、摘要、导出中完全消失；`windowComplete:false` 仅布尔，无「未知丢失」量；开发方报告称 110，与独立复跑 170 不一致 | `old-concurrency-pr70.json`、`r2-contract.json` (`windowEviction`) |
| **N5** | P3 | **导出契约变化与轻微语义不一致**：导出顶层新增 `state/integrity/gaps`、逐行新增 `coverageBoundary`；空文件/仅换行账本 summary 为 `state:"ok", samples:0, totals:null`，export 却拒绝「没有可导出的保留计量记录」 | `r2-compat-pr56.json`、`r2-contract.json` |

- **门禁核对**：候选 Windows 定向 T02 **81/81**、全量门禁 **462/462**（语法 194 文件、隐私扫描 294 文本文件无命中、设计锁定通过）、`verify-patch-apply` Life 54/OneBot 36 逐字节一致、AST fixtures + `XIAOMAN_AST_AUDIT=1` 通过（`forbidden:[]`、`expandedCycles:[]`）；固定 HEAD GitHub Windows CI run `52986599288` **success**（job `164058545038` 全步骤 success，checkout 的 PR merge `bd48ce0` tree 与候选 tree 同为 `398bae93d03fb4f590dc57181bb81509273d5b85`）。门禁通过不等于验收通过：上述阻断均为门禁未覆盖的行为缺口。
- **PR #56 只读兼容性**：候选导出的新文档可被 #56 现有 `scripts/t02-metering-compare.mjs` 正常解析与比较（`parseOk/compareOk` 均 true，`targetTotal` 保持 `null`，`costStatus` 保持 `unknown-not-estimated`，#56 retained-evidence 期望的 3 条错误文案仍匹配）；但 #56 的 `bridge.js` 构造 `ForegroundUsageMeter` **未传 `dataDir`**、其 `foreground-usage.js` 仍为旧无持久化 116 行版本、其清单未登记账本/锁目录；只读合并模拟出现 4 个冲突文件共 28 个冲突块（含导出脚本 add/add 7 块），**不能机械合流或只替换 writer**。
- **明确声明**：本轮未读取任何真实账号、聊天、账单、费率或生产 profile；费用始终未知；**不得宣称真实账单/真实运行成本已验证，不放行 T02/T07**。

## 1. 验收范围、候选变更与核对方法

### 1.1 候选变更范围（#64 → #70）

- 3 个提交：`c037dea4acd0933fb437c5a524ffde992b9b13cf`（运行时修复）、`adff7eac6838c3171210ba9df0ce507a97f6a122`（强制终止恢复测试）、`6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`（报告与证据）。
- `git diff --stat 1b6cd91 6bc1ca7`：27 个文件，+11344/−416；产品路径仅 `overlay/dsh-onebot-qq/lib/foreground-usage.js`（779 行变化）、`scripts/t02-qq-foreground-export.mjs`（94 行）、`patches/dsh-onebot-qq-final-sync.patch`；新增 `test/t02-runtime-r2-hardening.test.mjs`（391 行）、`test/helpers/acl-spawn-mock.cjs`、开发报告与 `test/evidence/r4-d02-runtime-r2/`。未新增运行时、未新增 npm 依赖；`bridge.js` 相对 #64 未变。

### 1.2 方法与证据边界

- 独立证据分四层：①固定提交上运行仓库门禁与 CI 核对；②原样复跑上一轮 `a3ce902` 的 7 组探针（候选 + 基线）；③本轮新写 6 个独立探针（合成账号/事件/隔离临时目录，覆盖任务 2–8）并同时在候选与基线 #64 上复现；④PR #52/#56 只读静态分析与临时 detached worktree 合并模拟（未提交）。
- 环境：真实 Windows `10.0.26100`（NTFS，Node `v22.23.4`）；CI 为 GitHub 托管 Windows + Node `v24.24.0`。ACL 探针只用 `icacls` 统计 ACE 数量/标志，不记录 SID/用户名。
- 复现命令与脱敏说明见 `docs/current/testing/r4-v02-runtime-r2-evidence/README.md`。

## 2. 上一轮 B1–B5 阻断逐项复验

| 阻断 | 基线 PR #64 独立复现（本轮） | 候选 PR #70 独立复验（本轮） | 判定 |
|---|---|---|---|
| **B1** 并发锁竞态静默漏记 | `old-concurrency` 基线：4×30 120/120；4×300 **1200/1200（本轮未复现漏记）**；8×60 **474/480，missingSamples 6**，0 坏行；4×60/1600B 保留 7、missingSamples 233 | 4×30 120/120、4×300 1200/1200、8×60 480/480：`missingSamples:0`、`invalidJsonLines:0`、`quarantineCount:0`、`lockDirEntries:0`、`filesAllWithinBudget:true`、导出与保留一致；4×60/1600B 保留 10（窗口有界淘汰） | **候选 GREEN**（原 B1 修复成立）；基线复现为部分（该竞态时序相关，R1 报告与 #64 Windows CI 曾稳定复现 4×300 漏记，本轮 8×60 复现一致）；候选缺口计数低估见 N4 |
| **B2** 异常锁路径无限挂死 | `baseline-lock-hang`：`lockIsDirectory {status:null, signal:"SIGTERM", errorCode:"ETIMEDOUT", timedOut:true}` | `old-lock-hang-pr70`：`lockIsDirectory/staleReadOnlyLock/staleDeadPidLock` 全部 `status:0, timedOut:false`；死 PID 锁（JSON/legacy）262/258ms 回收，锁目录清空；4 轮 `taskkill /F /T` 强杀后恢复 turn 301/337/681/234ms、无残尾坏行、锁/守卫清空、导出一致 | **原挂死缺陷已修（GREEN）**；但**锁恢复完整性 FAIL（N1/N2）** |
| **B3** Windows ACL 失败仍写入、超时阻塞、既有 ACE 未清 | `baseline-windows-acl`：新目录 lockDir 7 条继承 ACE；预存在 Everyone 目录/文件 afterDir/afterFile 各 2 条 ACE；`whoamiUnavailable/icaclsHang/whoamiHang` **仍写入账本**（retainedSamples 1），turnMs 13 / **3046** / **2156** | 新目录：ledgerDir/lockDir 各 1 条 `(OI)(CI)(F)`、文件 1 条 `(I)(F)`；预存在 Everyone 授权（授权前目录/锁目录/文件各 8 条 ACE，含显式非继承 F）处理后全部收敛为 1 条 owner 全控 ACE（`(OI)(CI)(F)` 或 `(F)`），既存 4 行样本保留；5 种失败/超时模式（whoami-missing/invalid、icacls-fail/hang、whoami-hang）：内存 2 行、`persistence {attempted:2, skipped:2, reasons:{acl-unverified:2}}`、`ledgerFileExists:false`、目录为空，turnMs **75/72/97/1234/1218**（≤约 1.24s，有界） | **B3 修复成立（GREEN）**；重启后缺口不可见见 N2 |
| **B4** quarantine 无界、缺口元数据缺失 | `baseline-fs-independent`：6 轮累积 **5 个** quarantine、**10,490,760 B**；导出仅 6 个顶层键 | 4 轮各 2 MiB 异常 `.old`：第 1→2 轮 1→2 个，第 3–4 轮稳定 2 个共 **4,194,304 B**（`quarantineLimitFiles:2, quarantineLimitBytes:4194304`）；`state:"quarantined"` 且 summary/reader/export 的 `quarantinedFiles/Bytes`、`gaps` 完全一致；重启后 `restartStateSame:true`；4,194,404 B 超限 current 被拒绝隔离（`reasons:{quarantine-limit:1}`），保持 `damaged`，导出「日志文件超过读取上限」；清理不跟随 junction（外部 victim 内容保持 `OUTSIDE_KEEP`） | **有界与拒绝成立（GREEN）**；**隔离历史不可观察（N3）、缺口低估（N4）** |
| **B5** 不安全/损坏路径被当健康空账本、额外字段与硬链接防护 | 基线：账本目录 junction summary `samples:0, damaged:0` 健康空而导出拒绝；锁目录 junction summary 健康空而导出「该账号没有可导出的保留计量记录」；硬链接 current **向外部文件写入账本行**（`outsideNowHasLedgerRow:true, outsideBytes:394`）且 summary `samples:1` | 19 项语义矩阵：`ledgerDirRegularFile/Junction`→`state:"unsafe", reason:"ledger-dir-not-directory", damaged:1, unsafeFiles:1` 且导出拒绝；`lockDirJunction/lockFileDirectory/Hardlink/Oversized`→`state:"unsafe", reason:"lock-path-unsafe", lockState:"unsafe"` 且导出「锁路径不安全」；缺失/损坏/坏尾/无效 UTF-8 均 fail-closed 双端拒绝；unknown（3 种状态）`observed:0, unknown:1/2, totals:null` 与实际零消耗 `observed:1, totals.totalTokens:0` 明确区分；额外字段 `PRIVATE_CANARY` 在 reader/summary/export 均为 false | **B5 修复成立（GREEN）**；空文件语义差异见 N5 |

补充复跑结论：`old-probe-core-pr70.json` 4 项语义检查 `PASS`；`old-lifecycle-pr70.json` 8 项（正常结算、unknown/zero、zeroExport、重复回放/中断、迟到旧 scope、compact/flat 回执、27 项校验矩阵、账本目录为普通文件）通过；`old-fs-independent-pr70.json` 中 `quarantineAccumulation` 6 轮后恒为 1 个隔离项 2,098,152 B，`tornTailRepair`、`completeRowNoNewline`、`corruptLines`、`oversizedCurrentQuarantine`、`paths` 各子项结果与 B4/B5 一致；`old-probe-fs-pr70.json`：S1 单进程轮转 1800/1800、S2 4×300 无轮转 1200/1200、S3 6×320 并发轮转 1920/1920（max 524,062 B ≤ 524,288 B）、S4 小预算 0 坏行（300 B 预算下 382 B 单行属物理下界）、S7 异常 `.old` 保留 2 条且 junction 外部写入 0、`readerRace {ok:727, rotationRetry:50, missingOrEmpty:1283, other:0}`；**S5 `forcedTermination` 12 轮 totalValid=0、files=0**——因新 ACL 异步子进程首次落盘较晚，固定短窗口内尚未产生文件，不能作为强杀持久性证据，已由 `r2-locks.json` 的 `sigkillRecovery`（4 轮，杀前 3–4 行）与仓库测试补足。

## 3. 本轮阻断与缺陷明细

### 3.1 N1（P1 阻断）锁恢复永久死路：空锁 / 畸形锁 / 陈旧回收守卫 / PID 复用

实测（`r2-locks.json`、`r2-links.json`、`r2-contract.json`）：

| 场景 | 实测结果 |
|---|---|
| 空锁文件（模拟 `O_EXCL` 创建后、写入 payload 前崩溃/断电；大小 0 B） | 新 meter 首个 turn **1043ms**、全新 meter 二次 **1040ms**；`persistence {attempted:1, persisted:0, skipped:1, reasons:{lock-busy:1}}`；`ledgerExists:false`（账本永远无法建立）；锁文件保留；重启 summary `state:"missing", gaps:0`；export 报「该账号没有可导出的保留计量记录」 |
| 畸形/截断 JSON 锁（`{"pid":1234,"token":"ab`） | turn **1037ms**，`lock-busy:1`；`lockStillExists:true` 且内容原样保留；`ledgerExists:false`；summary `state:"missing"` |
| 陈旧 `.reclaim` 守卫残留（死 PID 锁 `pid:2147483647` + 守卫 `{pid:2147483647,…}`，61 B） | 有既存 1 行样本；后续 turn **1118 / 803 / 1124ms**，`persistence {attempted:2, skipped:2, lock-busy:2}`，新进程仍 `lock-busy:1`；`lockStillExists:true, guardStillExists:true`；**重启 summary 仍为 `state:"ok", samples:1, gaps:{evictedOrMissingSamples:0}, lockState:"ok", pathState:"ok"`**，export 成功 1 行——缺口完全不可见 |
| 空守卫残留（死 PID 锁 + 0 B 守卫） | turn **1113ms**，`lock-busy:1`，`lockStillExists:true, guardStillExists:true`，summary 仍 `state:"ok", gaps:0, lockState:"ok"` |
| `.reclaim` 守卫为指向外部文件的硬链接（`nlink=2`） | turn **1110ms**，`lock-busy:1`；外部文件保持 18 B 未被改写（安全），但守卫因 `nlink!==1` 永不被识别/清理，死 PID 锁永不回收（活性死路） |
| PID 复用（锁记录的 PID 为当前存活进程的 PID，模拟死进程 PID 被系统复用） | turn **1084ms**，`lock-busy:1`，`lockStillExists:true`；有既存行时 summary `state:"ok", gaps:0, lockState:"ok"` |
| 正例：真实死子进程 PID 锁（JSON / legacy 纯数字） | turn **262 / 258ms**，`persisted:1`，`lockDirEntries:[]`，summary `state:"ok", samples:1` |
| 正例：真实 `taskkill /F /T` 强杀 4 轮 | 杀前 3–4 行、残留 `.lock`；恢复 turn **301/337/681/234ms**，`persisted:1`；`lockDirEntriesAfter:[]`、`guardExistsAfter:false`、`damaged:0`、`tornTail:false`、导出行数与保留一致（23/24/26/26） |

根因（`trees/pr70/overlay/dsh-onebot-qq/lib/foreground-usage.js`）：

1. `#acquireLock`（约 531–561 行）：`EEXIST` 时仅当 `#readLockOwner(lockFile)` 解析成功且 PID 已死才尝试回收；空文件、截断 JSON、payload 校验失败（token 非 32 hex、pid 非正整数）时 `#readLockOwner` 返回 `null`，直接跳过回收到 deadline 返回 `lock-busy`。进程在 `openSync(O_EXCL)` 与 `writeSync` 之间被强杀/断电即留下 0 B 锁，之后该账号计量永久跳过。
2. `#reclaimStaleLock`（约 505–529 行）：守卫 `guard = lockFile + ".reclaim"` 通过 `O_EXCL` 创建；若持有者崩溃留下守卫，后续 `openSync(guard, O_EXCL)` 因 `EEXIST` 直接 `return false`，**从不检查守卫自身 PID 是否已死、也无过期/接管机制**；空守卫或硬链接守卫则因 `#readLockOwner(guard) === null` 永不删除。因此一次「回收过程中崩溃」即把该账号锁永久卡死。
3. PID 复用：锁文件仅凭 `pidAlive(owner.pid)` 判定存活，无 `at` 年龄上限或进程启动时间校验，死进程 PID 被系统复用后锁永久不回收；每 turn 固定等到 `LEDGER_LOCK_TIMEOUT_MS=800` 后放弃并跳过写入。

影响：违反任务卡「锁恢复守卫崩溃 / PID 复用」与验收项 2、5、7；同时因为跳过写入不留痕（N2），用户/离线消费者看到的是 `state ok / gaps 0` 或 `missing`，而不是「账本已停写且缺口未知」。

### 3.2 N2（P1 阻断）跳过写入与全淘汰 writer 的缺口重启不可观察

- `r2-contract.json → skippedTailRestart`：先写入 1 条合法行，再用存活 PID 锁制造 `lock-busy` 跳过 1 条样本；跳过期间 summary `state:"ok", samples:1, gaps:0`；重启后 summary 仍 `{state:"ok", samples:1, gaps:{evictedOrMissingSamples:0}}`、`lockState:"ok"`，export 成功但仅 1 行；字段直接标注 `actualLostSamples:1, reportedMissingSamples:0`。
- `r2-acl.json → aclFailureRestartObservability`：已有 2 行样本后，ACL 失败模式跳过该进程 2 条样本（`acl-unverified:2`）；重启后 summary 仍 `samples:2, gaps:0`，随后新进程正常追加 2 条变成 4 条，无任何「曾跳过 2 条」痕迹。
- 机制：`scanGaps` 只从**留存行**的 `(writer, sample)` 序列推断缺口（`foreground-usage.js` 约 200–216 行）；`sample` 仅在成功进入持久化路径时递增，被 `lock-busy`/`acl-unverified`/`ledger-path-unsafe` 跳过的样本既未落盘、也无持久计数器。`persistenceGaps()` 仅存在于内存对象，进程退出即失。

影响：违反验收项 5「数据丢失和计量缺口在重启后的可观察性」与任务 7「避免将不完整结果描述为完整」；`windowComplete:false` 只能提示「未必完整」，无法区分「窗口满但无泄漏」与「因 ACL 失败停写数小时」。

### 3.3 N3（P2 阻断）quarantine 有界修剪后隔离历史消失

`r2-contract.json → quarantineBounds`：4 轮各注入 2 MiB 异常 `.old`；文件始终 ≤2 个、字节 ≤4,194,304 B（有界正确），但第 3、4 轮发生时把较早隔离项删除（`names` 滚动），而输出仅保留当前 `quarantinedFiles:2, quarantinedBytes:4194304`：

- `historyFieldsInOutput: {summaryKeys:[…无历史字段…], hasHistory:false, exportKeys:[…仅 state/integrity/gaps…]}`；
- 4 次异常轮转、2 次隔离项被修剪（约 4 MiB 隔离数据被移除）后，summary/export 的 `gaps.evictedOrMissingSamples` 仅 3，且无 `quarantinedPrunedFiles/Bytes`、无累计隔离计数、无最早/最近隔离时间。重启后 `restartStateSame:true` 只能证明「当前 2 个文件一致」，不能证明「曾经隔离过 4 次、删过 2 个」。

影响：任务卡明确要求重核「移除隔离历史及重启缺口」；现状对数据丢失的审计线索在修剪瞬间即永久消失。

### 3.4 N4（P2 阻断）全淘汰 writer 被遗漏、缺口字段低估

- `r2-contract.json → windowEviction`：writer `aaaaaaaa` 写 1 条、writer `bbbbbbbb` 写 3 条（400 B 预算），保留 2 条且均为 `bbbbbbbb:2`、`bbbbbbbb:3`；`writersRetained:["bbbbbbbb"]`，`writerA_aaaaaaaa_present:false`；`gapsReported:1`，`actualMissing:2`。`aaaaaaaa` 的样本在留存行、摘要、导出、`scanGaps` 中均无任何痕迹；`bbbbbbbb:1` 计为 1 个缺口。
- `old-concurrency-pr70.json → 4x60_budget1600`：实际写入 240、保留 10、`missingSamples:230`，而 `gaps.evictedOrMissingSamples:170`（差额 60 恰为 1 个整体淘汰 writer 的 60 条）；同样场景基线 #64 为 7/240、missing 233、evicted 173。开发方报告第 67 行与 B1 表称该场景 `evictedOrMissingSamples=110`，与独立复跑 170 不一致，且两者都低于实际缺失 230——该字段对淘汰分布高度敏感，不能作为「缺失量」消费。
- 缓解事实：候选确实恒返回 `windowComplete:false` 与 `coverageBoundary:"retained-window-not-complete-target"`，未把保留窗口宣称为完整账单，这一点符合「不伪称完整」的底线；但数值字段 `evictedOrMissingSamples` 与开发报告均以「可统计缺口」呈现，且无 `lostUnknown`/`evictedWriters` 字段，任务 7 要求的「全部被窗口淘汰的 writer 是否会被遗漏」答案是**会遗漏**。
- 附带：`skippedTailRestart` 与 `windowEviction` 显示全淘汰 writer 与跳过写入两类损失共用同一个缺失的持久计数基础，建议与 N2 一并设计（持久 `droppedMissingSkipped` 计数 + writer 注册表/高水位）。

### 3.5 N5（P3）契约与语义差异

- 导出契约变化（任务卡已提示「导出契约变化」）：候选顶层键为 `kind, schema, evidence, coverageBoundary, state, integrity, gaps, note, rows`（上一轮为 `kind, schema, evidence, coverageBoundary, note, rows`）；行键新增 `coverageBoundary`（13 键，白名单投影）。新消费方须按新契约读取，旧「仅 6 键」假设会忽略完整性与缺口信息。
- 空文件 / 仅换行文件：summary 为 `{state:"ok", samples:0, observed:0, totals:null, damaged:0, gaps:0}`，export 却拒绝「该账号没有可导出的保留计量记录」。两者对「空账本」是否算可用记录的口径不同（`missing` 目录双方一致拒绝）。建议统一，或在文档中说明。
- 未发现其它 summary/reader/export 不一致：`r2-contract.json` 中隔离场景 `consistency` 8 项标志全 true；19 项语义矩阵每项 `summaryVsReader:true`、`exportRejected` 与状态一致；`quarantineOversizeReject`、`r2-links` 各场景摘要/导出状态一致。

## 4. 路径竞态、链接、隐私与语义区分（验收项 2/3/6）

- **路径替换竞态**（`r2-path-race.json`）：① ACL 窗口内把账本目录换为指向外部的 junction：5/5 次写侧均返回 `reasons:{ledger-path-unsafe:1}` 跳过持久化，外部目录 ACL 保持 7 条不变、外部 0 条目，内存保留 1 行，summary `state:"unsafe", reason:"ledger-dir-not-directory"`；② 持续交替替换 junction 期间 561 次持久化尝试（racer 成功 swap 22 次、4327 次共享冲突错误）：账本内 561 条写入、外部 0 条目 0 行，summary `samples:560, damaged:0, gaps:1`（1 次跳过）。未观察到越界写入或 ACL 被外部改写。
- **链接与硬链接**（`r2-links.json`）：`currentSymlink`（72 B 链接）与 `currentHardlink`（21 B）均被移入 quarantine（`isLink:true`/`bytes` 对应），外部目标内容保持 `OUTSIDE_SYMLINK_KEEP` / `OUTSIDE_HARDLINK_KEEP`、无账本行，新 current 正常写 1 行；`oldSymlink`（68 B）与 `oldHardlink`（19 B）在轮转时同样隔离，外部不变，保留 2 行；`lockSymlink` 返回 `lock-path-unsafe`、不写账本、外部不变；`guardHardlink` 外部不变但触发 N1。`oldSymlink/oldHardlink` 出现 `duplicateSamples:1` 系探针在旧文件预置了一条同号样本导致，属夹具噪声。
- **语义区分**（`r2-contract.json → semanticsMatrix` 19 项）：`missing`→summary `state:"missing", reason:"ledger-dir-missing"`、export「未找到 QQ 前台保留账本目录」；`unknownOnly`→`observed:0, unknown:1, totals:null`，`unknownMixedStatuses`→`unknown:2`；`actualZero`→`observed:1, totals 全 0`；`observedPositive`→`totals 7`；`tornTail/damagedJson`→`state:"damaged", samples:1, damagedLines:1, totals:null` 且 export 拒绝「QQ 账本第 2 行解析失败」；`damagedInvalidRow`→`invalidRows:1`，export「计量结构非法」；`damagedMissingField`→export「耗时非法」；`invalidUtf8`→`damagedLines:1`，export「账本含无效 UTF-8」；锁/目录异常 6 项→`state:"unsafe"` 且导出对应拒绝。
- **隐私**（`r2-contract.json → extraFieldsPrivacy`）：注入 `extraTop:"PRIVATE_CANARY"` 与 `usage.raw:"PRIVATE_CANARY"` 后，`readerValueHasCanary/summaryHasCanary/exportHasCanary` 均为 false；输出行键与 usage 键均为白名单投影（13/5 键）。
- **旧探针补充**：`old-probe-core-pr70.json` 4/4 PASS；`old-probe-fs-pr70.json` 的 S9 `readerRace` 其他错误 0；`old-lifecycle-pr70.json` 中迟到旧 scope 仍按既有逻辑产生 `scope-changed`（沿用 R1 既有风险，非 #70 回归）。

## 5. summary / reader / export 一致性与 PR #56 只读兼容性（验收项 8）

### 5.1 三入口一致性

- 隔离场景：summary 与 reader 行数/observed/unknown/totals、export 行数与合计、`gaps`、`quarantine`、`state` 8 项一致标志全 true；超限隔离场景 summary/export 均 `state:"damaged"`、`damagedFiles:1`、export 报读取上限；链接场景 summary/export 状态一致；19 项语义矩阵无 summary 与 reader 行数/字段矛盾。
- 已知口径差异：空/空白账本 summary `ok/0` vs export 拒绝（N5）；`skippedTailRestart` summary 与 export 同样「漏报」缺口（N2），二者一致地不完整。

### 5.2 PR #56 现有离线消费者兼容性（只读）

- 把候选导出文档交给 PR #56 `scripts/t02-metering-compare.mjs` 的 `parseDocument` / `compareMeasurements`（`r2-compat-pr56.json`）：5 组文档 `parseOk:true, compareOk:true`：
  - `normalObserved`：`groupObservedTotal:7`，`groupTargetTotal:null`，`targetCompleteCoverage:false`，reasons `["retained-window-not-complete-target"]`，`costStatus:"unknown-not-estimated"`；
  - `unknownOnly`：observed 合计 `null`，reasons 增加 `coverage-gaps-unknown`；
  - `zero`：`groupObservedTotal:0`（真实零消耗不被当成未知）；
  - `mixed`（observed + unknown + 缺口 3）：observed 合计 7，target 仍 null；
  - `extraFields`（含 canary）：正常解析且导出中无 canary。
- #56 `retained-evidence` 期望错误文案仍匹配：`账本含无效 UTF-8`（`/UTF-8/`）、`日志文件超过读取上限`（`/上限/`）、`QQ 账本第 1 行时间字段非法`（`/时间字段非法/`）。
- **静态集成事实（#56 侧）**：`bridge.js` 第 180 行 `new ForegroundUsageMeter({read: …})` 未传 `dataDir`；`foreground-usage.js` 为 116 行旧版（blob `a4bc4e28…`，与共同祖先相同，无持久化）；`t02-qq-foreground-export.mjs` 为 #56 自有版本（blob `4f98ff2c…`，无 R2 `state/integrity/gaps`），与候选 `29ac0dd4…` 不同；`t02-metering-compare.mjs`（`6c89c3a8…`）与 `t02-retained-snapshot.mjs`（`7accd508…`）两分支 blob 相同；`runtime-resources.json` 仅登记 `qq.foreground-usage` 缓存项，未登记 `qq-foreground-usage` 账本目录、`qq-foreground-usage-locks` 锁目录。候选侧 `bridge.js`（相对 #64 未变）第 190–191 行已传 `dataDir: deps.dshHome + '/data'`。
- **只读合并模拟**（`mergetree-70-56.txt`、`merge-sim-70-56.log`，临时 worktree 未提交）：4 个冲突文件共 28 个冲突块——`docs/ARCHITECTURE_MIGRATION_LEDGER.md` 1、`docs/PROJECT_PROGRESS.md` 1、`patches/dsh-onebot-qq-final-sync.patch` 19、`scripts/t02-qq-foreground-export.mjs` add/add 7；`overlay/dsh-onebot-qq/lib/bridge.js` 文本自动合并（合并结果同时含 `dataDir` 行与 #56 的其它构造改动，但未做组合后行为验证）。结论：**不能只替换 writer，也不能机械取任一侧**；必须走下一轮隔离合流。

## 6. 门禁核对（验收项 9）

| 项目 | 结果 | 证据 |
|---|---|---|
| 定向 T02 测试（Windows，Node v22.23.4） | **81 tests / 81 pass / 0 fail**（含新增 `test/t02-runtime-r2-hardening.test.mjs` 7 项） | `results/t02-81-candidate.txt` |
| 全量门禁 `node scripts/check-all.mjs` | 退出 0：语法 194 文件；补丁覆盖 Life 53/OneBot 36；隐私扫描 294 文本文件无命中；设计基线锁定；离线测试 70 文件 **462/462** | `results/check-all-candidate.txt` |
| 发行补丁一致性 `verify-patch-apply` | 退出 0：Life 54、OneBot 36 逐字节 LF 归一一致；`architecture-boundaries []`；`dependency-inventory {440,1106,0,676,6}` | `results/verify-patch-apply-candidate.txt` |
| AST 审计 | fixtures passed；`XIAOMAN_AST_AUDIT=1`：`ast-inventory {nodes:440,edges:1107,unresolved:0,external:675,dynamic:4,cycles:2}`、`ast-regressions {forbidden:[],expandedCycles:[]}`、分类 `{132,308,0}` | `results/ast-verify-candidate.txt`、`ast-release-candidate.txt` |
| 固定 HEAD Windows CI | run `52986599288` `CI / pull_request / completed / success`，head `6bc1ca7…`，attempt 1；job `164058545038` `check-all (windows-latest)` success（全部步骤 success）；checkout `refs/remotes/pull/70/merge` = `bd48ce0`（Merge 6bc1ca7 into 1b6cd91），tree `398bae93…` 与候选 tree 相同；artifact `18337933212`（73,896 B）digest `sha256:79e73102a468397aa6f47933b01d8c6a91f4b62f9dcbdda5dd66093adfc0ccc1` 与 API 一致；唯一 check-run success | `results/ci_run_52986599288*.json`、`checkruns_6bc1ca7.json`、`ci_job_164058545038.log`、`ci_artifact_18337933212.zip` |

说明：CI 日志为 Node v24.24.0，本地为 v22.23.4；两者在 81/81、462/462、补丁 54/36、`ast-inventory 440/1107/0/675/4/2` 上数值一致。CI 通过只证明既有测试/门禁通过，不覆盖 §3 的 N1–N4 行为缺口。

## 7. 下一轮隔离合流准入矩阵（面向 PR #56）

> 当前裁定：**6bc1ca7 不具备合流准入**。下轮需以修复 N1–N4 后的新候选重走独立验收，并在独立集成分支（不合入 #52/#56 主线）完成组合验证。表中「冲突」来自只读合并模拟（28 块）。

| # | 文件 / 区域 | 合并状态与冲突 | 准入条件（必须全部满足） | 当前准入 |
|---|---|---|---|---|
| 1 | `overlay/dsh-onebot-qq/lib/foreground-usage.js`（#56 旧 116 行 → #70 889 行，整体替换） | #56 侧未改（=共同祖先）；候选侧单方修改，无文本冲突 | 先修 N1/N2/N3/N4：空/畸形锁与守卫残留可恢复或有界降级；PID 复用/锁年龄策略；跳过写入与淘汰 writer 的持久缺口/计数；隔离历史计数；并新增回归测试（守卫崩溃、空锁、PID 复用、隔离修剪、全淘汰 writer、重启缺口） | **阻塞** |
| 2 | `overlay/dsh-onebot-qq/lib/bridge.js`（`dataDir` 接线） | 自动合并；#56 构造器无 `dataDir`，候选（继承自 #64）传 `join(deps.dshHome,'data')` | 组合后核对 `deps.dshHome` 两种取值（有/无）下都持久化到 `<dshHome>/data/qq-foreground-usage*`；若宿主不提供 `dshHome`，必须显式失败/告警而非静默不落盘；跑 bridge 生命周期与 T02 测试；禁止只替换 writer 而漏接线 | **需组合复验** |
| 3 | `scripts/t02-qq-foreground-export.mjs` | **add/add 冲突 7 块**（候选 `29ac0dd4…` vs #56 `4f98ff2c…`） | 两分支各自的 T02 导出演进需逐块评审合并（保留 #70 的 `state/integrity/gaps/coverageBoundary` 与白名单校验；核对 #56 侧自有改动不丢失）；合并后重跑 #56 `t02-metering-compare`/`t02-retained-snapshot` 兼容测试与 retained-evidence 错误文案 | **阻塞（需专评审）** |
| 4 | `patches/dsh-onebot-qq-final-sync.patch` | **内容冲突 19 块** | 禁止手工拼冲突；按组合后的 overlay 重新生成 `final-sync` 补丁；重跑 `verify-patch-coverage` 与 `verify-patch-apply`（含 `XIAOMAN_AST_AUDIT=1`），确认 Life 54/OneBot 36 逐字节一致、`ast-regressions` 为空 | **阻塞（需重新生成）** |
| 5 | 架构/状态清单：`scripts/architecture-manifests/state-ownership.json`、`runtime-resources.json` 及邻居清单 | #56 未登记账本/锁目录（仅登记 `qq.foreground-usage` 缓存） | 登记 `qq-foreground-usage/`（current/old/quarantine，有界 ≤2 文件且单文件 ≤512 KiB 逻辑上限、隔离 ≤2 文件/4 MiB）与 `qq-foreground-usage-locks/`（锁/守卫），注明非安全边界、失败降级语义；跑架构分类/边界/AST 门禁并更新清单指纹 | **阻塞** |
| 6 | `test/t02-runtime-r2-hardening.test.mjs`、`test/helpers/acl-spawn-mock.cjs` | 候选新增，无冲突 | 随组合带入；按 #1 要求补充 N1–N4 回归；mock 仍仅 `--require` 注入，不改生产路径 | 可带入（需补测） |
| 7 | `docs/ARCHITECTURE_MIGRATION_LEDGER.md`、`docs/PROJECT_PROGRESS.md` | 各 1 块冲突 | 按组合后真实状态重写双方条目，不取单侧；不修改锁定设计与 `management/status` | 文档解决 |
| 8 | `docs/testing/R4_D02_RUNTIME_R2_20261231.md`、`test/evidence/r4-d02-runtime-r2/` | 仅候选分支新增 | 不属于运行时组合，**不进入 #56** | 排除 |
| 9 | `#52 T14`、`management/status`、PR #56 分支本体 | 只读对照 | 不修改、不合流、不提前放行 T02/T07 | 排除 |

**组合后（合流前）最低复验门禁**：① N1–N4 修复与新增回归全绿；② 81+ 项 T02、`check-all`、`verify-patch-coverage`、`verify-patch-apply`（含 AST）；③ 组合后 Windows CI 精确 HEAD success；④ 重跑本轮 `r2-locks`（含守卫崩溃/PID 复用/空锁）、`r2-contract`（隔离历史/重启缺口/全淘汰 writer）、`r2-acl`、`r2-path-race`、`r2-links`、`r2-compat-pr56`；⑤ 明确记录新导出契约供 #56 离线消费者与下游快照脚本使用，不沿用旧 6 键假设；⑥ 确认未触碰 `f74bc6c…`（#52）与 T14。

## 8. 未验证项与声明

1. **真实账单/成本未验证**：未读取真实账号、聊天、账单、费率或真实运行消耗；费用恒为 `null`/`unknown-not-estimated` 或 `price-and-route-unverified`；不得据此宣称节省金额或真实账单已验证。
2. **真实 Windows 生产 profile ACL 未验证**：仅隔离 NTFS 临时目录；共享机器多账号、域策略、EFS、真实用户 SID 未测。ACL 实测结论依赖本机 `icacls`，且为 best-effort 防护，不等同于安全证明。
3. **断电持久性未验证**：只有进程强杀（`taskkill /F /T`）与正常重启；目录元数据未 fsync，断电/掉盘后最后一行与目录项状态未知。N1 的「空锁」系以等价状态注入，未做真实断电注入。
4. **真实 Host/QQ 端到端未验证**：未启动真实 Desktop Host、真实 QQ 渠道或真实模型路由；`onSessionEvent` 引用稳定性、热重载、restart 真实时序沿用 R1 未验证清单。
5. **高并发长尾未充分采样**：候选 8 进程 60 turn 场景 `turn/end` 最大 401ms（≥250ms 10 次）；未在更长压力下验证 ACL 首次子进程与锁等待叠加的最坏时延。
6. **旧风险仍在**：`accountTag` 为确定性 64-bit 伪名而非强匿名；迟到旧 scope 会 `scope-changed` 并忽略新回合 `turn/end`（沿用 R1，未改）；`scanGaps` 无全量完整性证明（N4）。
7. **PR #56 仅只读**：合并模拟仅为文本冲突记录，不代表组合后可运行或门禁可通过；本轮未提交合并、未修改 #56 分支。

## 9. 证据索引与复核入口

- 证据目录：`docs/current/testing/r4-v02-runtime-r2-evidence/`（README 含逐文件说明与复现命令）。
- 探针：`probes/probe-r2-{locks,acl,contract,path-race,links,compat-pr56}.mjs` + `probes/acl-spawn-mock.cjs`（6+1 文件）。
- 结果：`results/` 共 30 个文件（81 项、全量门禁、补丁、AST、旧探针 7 组、基线 4 组、R2 探针 6 组、CI 元数据/日志/产物、PR #56 合并模拟）。
- 上一轮原始探针与报告：分支 `acceptance/r4-v02-runtime-r1-evidence-20261231`（`a3ce9029…`）。

## 10. 最终裁定

对固定候选 `6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`：**不通过（FAIL / 阻断）**。

- 认可：B1–B5 原五项阻断的根因修复在候选上实测成立；81/81、462/462、发行补丁、AST、固定 HEAD Windows CI 均通过；ACL 写前失败停止写入且前台有界；quarantine 有界；不安全路径/toctou/链接/额外字段防护有效；#56 既有离线消费者可解析候选新导出。
- 阻断：N1（锁恢复守卫/空锁/畸形锁/PID 复用永久锁死）、N2（跳过写入与重启后缺口不可观察）、N3（隔离历史被移除后无记录）、N4（全淘汰 writer 遗漏与缺口计数低估）须在下一候选修复并补充回归测试后重新独立验收；N5 需统一空账本语义并在契约变更记录中明示。
- 合流：不建议合流 PR #56；下一轮按 §7 矩阵在独立集成分支完成组合并重新验收；**不放行 T02/T07；不宣称真实账单已验证**。
