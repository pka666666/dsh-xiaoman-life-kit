# R4-V02-RUNTIME-R3 运行计量独立验收报告

- **会话名称**：R4-V02-RUNTIME-R3｜运行计量独立验收
- **验收日期**：2027-01-01
- **验收角色**：独立验收（只读复验；未参与候选实现）
- **仓库**：`pka666666/dsh-xiaoman-life-kit`
- **固定候选（PR #78）**：`7cda3eace7125dc38f0b3790e44f8eea6a47c681`（tree `9be36316193cc717a0840b8f20d93c316de5d4e3`）
- **固定基线（PR #70）**：`6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`（tree `398bae93d03fb4f590dc57181bb81509273d5b85`）
- **只读对照（PR #56）**：`b32aad24f54a49064f06e785b1f38d6da1495c00`（tree `c516b8247457ed9159d896418ca2bdd5df680a36`）
- **上一轮独立退回报告**：`895999bef3906b1c8e1877ed2de9b1b79dcc13b2`、`14291fd404bf68b1a9b053766cb6ca8ae696b1a8`
- **验收依据**：`management/status` 分支 `docs/current/management/PROJECT_PROGRESS.md` 的 R14、R15、R16；上列两份上一轮独立退回报告；候选开发报告 `docs/testing/R4_D02_RUNTIME_R3_20270101.md` 仅作开发方声明和对照，不作为验收结论依据。
- **环境**：独立 Windows 主机（PowerShell，Node `v22.23.2`）运行探针与重复测试；另通过 GitHub API 核对固定 HEAD 的 Windows CI 和 `main` 基线。未修改候选、未合并、未部署、未改 `management/status` 或状态分支。
- **会话标题说明**：当前工具集没有会话改名入口；报告及交付材料统一以「R4-V02-RUNTIME-R3｜运行计量独立验收」命名标识。

## 0. 总判定与准入意见

**总判定：不通过（FAIL / 阻断）。固定候选 `7cda3eace7125dc38f0b3790e44f8eea6a47c681` 存在确定的结构性缺陷，不具备进入 PR #56 隔离合流或后续组合的准入条件；应退回修复后重新提交独立复验。**

判定不是基于“全量测试是否通过”：固定 HEAD 的 GitHub Windows CI 单次 `check-all (windows-latest)` 为 `success`（472/472），但独立 Windows 主机上重复测试暴露 ACL 超时导致的高频掉样本与不稳定，更重要的是确定性探针直接复现了锁协议、崩溃一致性、缺口语义三类结构性阻断，均不在现有门禁覆盖范围内。

**组合准入意见（限定）：**

1. **当前不允许**把 PR #78 的持久化状态所有权、writer 和导出契约纳入 PR #56 或任何后续组合。
2. PR #56 既有离线只读消费者中，`t02-life-journal-export.mjs`、`t02-retained-snapshot.mjs` 可保持独立；`t02-metering-compare.mjs` 与旧的 `t02-qq-foreground-export.mjs` **不能原样**消费 PR #78 的新导出状态：它们会静默忽略 `state`/`integrity`/`gaps` 降级与已知缺口提示。
3. 重新提出组合前必须满足：修复本报告全部阻断项；明确并验证导出契约升级（消费者显式保留降级/缺口语义或 fail-closed）；在 PR #56 的 A01 架构清单登记新增持久状态目录/文件及其 writer/reader；解决 `scripts/t02-qq-foreground-export.mjs` 双改冲突；在合并树重新提取 AST、重校清单并通过 A01 发布门禁；对 PR #56 全部消费者和组合分支重新独立验收。
4. 修复方向优先采用成熟事务/锁方案，不建议继续在自制 `.lock`/`.claim`/sidecar 多文件协议上叠加补丁（见 §8）。

### 阻断项摘要

| 编号 | 对应项 | 问题 | 证据 |
|---|---|---|---|
| B-1 | N1 | 同进程 PID + `startedAt` 的孤儿/PID 复用锁被判定为 stale，却永不满足回收条件；每回合耗时约 800ms 后跳过，摘要反报 `stale-owner`、`maintenanceRequired:false`，不自我恢复也不显式维护 | `probe-lock-pid-pr78.log` |
| B-2 | N1 / B1 | 陈旧锁回收存在 TOCTOU：验证后 `unlinkSync(lockFile)` 前不再次核对 inode/token；调度注入下两个回收者/发布者同时进入临界区，两个 writer 各报 persisted=1 但账本只剩 1 行，摘要仍称 `metadataComplete:true` | `probe-lock-reclaim-race-pr78.log` |
| B-3 | N2 / 任务项 4 | 主账本追加、sidecar meta 更新、events 合并与 meta 发布不是同一事务；强杀后出现 ledger 两行而 meta 仅记 1 条、已记 durable 缺口事件丢失，仍报 `state:"ok"`、`metadataComplete:true`；并遗留 `.tmp-*`、`.merge-*` 孤儿文件 | `probe-sidecar-crash-pr78.log` |
| B-4 | N4 / 契约 | `generation` 过滤时用账号级 writer registry 对已过滤行计算缺口：每一代都报 `evictedOrMissingSamples=1`、`metadataComplete:true`，产生虚假已知缺口 | `probe-contract-pr78.log` |
| B-5 | N2 / B1 / B3 | Windows ACL 校验硬超时 1200ms 小于 helper 单条子命令 1500ms 超时，且失败在进程生命周期内永久缓存；候选新增 state 目录/文件扫描加重 helper 负担。独立主机上候选自身新增测试 10 次中 3 次失败、T02 全套 6 次循环 5 次失败、B1 压力测试 35/36，出现整批 `acl-unverified` 掉样本 | `probe-acl-contention-pr78.log`、`probe-acl-contention-pr70.log`、各测试摘要 |
| B-6 | 组合准入 | PR #56 消费者与 A01 架构清单未承接新状态/writer/导出契约；PR #78 自己也在开发报告注明 sidecar 目录合流前需登记架构清单 | `probe-pr56-consumer.log`、PR #56 只读审计（§7） |

## 1. 固定输入、方法与方法边界

- 独立获取固定提交归档并逐一比对 GitHub commit tree：PR #78 325 文件、PR #70 311 文件、PR #56 332 文件、两份上一轮报告树 209 / 206 文件；除 Windows 工作区换行/可执行位过滤器导致本地 `git write-tree` 哈希差异外，逐文件内容一致。归档与核对清单见 [manifest.md](R4_V02_RUNTIME_R3_EVIDENCE_20270101/manifest.md)。
- 只读复验：所有探针位于独立证据目录，仅通过公开导出 API 或 `node --require` 预加载脚本注入调度延迟/强杀；未修改候选文件，未修改候选分支、`main`、`management/status`。
- 另运行候选已有测试和发行/门禁脚本作交叉核对；其日志与探针原始输出均脱敏后见 [证据目录](R4_V02_RUNTIME_R3_EVIDENCE_20270101/README.md)。
- 未验证项：真实 Desktop Host、真实 QQ 渠道/模型路由/真实账单费率、跨版本真实数据迁移与真实生产 ACL/域策略/EFS；不放行 T02/T07 整体，不把 CI 通过等同于验收通过。

## 2. 任务项 1：按 R14–R16 独立复验 N1–N5

| 项 | 结论 | 摘要 |
|---|---|---|
| **N1** 异常锁、陈旧 reclaim 守卫、PID 复用 | **FAIL** | 空/畸形锁、无 `startedAt` 的同 PID 锁、aged 活锁能显式维护或有界跳过；但带 `startedAt` 的同 PID/复用锁成为无法回收的死结且摘要误导（B-1）；回收路径有 TOCTOU 双持有并丢行（B-2）。 |
| **N2** 锁或 ACL 失败缺口跨重启可核实 | **FAIL** | 正常活跃锁创建的 durable `lock-busy` 缺口可跨重启/导出保留；但异常退出在 ledger→meta、events→meta 窗口造成 sidecar/主账本/缺口不一致且 `metadataComplete:true`（B-3）；Windows ACL 超时还造成高频无法持久化/重启后未知（B-5）。 |
| **N3** quarantine 修剪历史可追溯 | **PASS（本路径）** | 4 轮隔离后 `activeFiles=2`、`prunedFiles=2`、`totalFiles=4`，summary、重启 summary、export 三处 `quarantineHistory` 完全一致，`state:"quarantined"`；新增恢复测试独立循环中有 1 次 N3 断言间歇失败，归入 ACL/测试稳定性问题（B-5），未发现隔离历史逻辑缺陷。 |
| **N4** 完全淘汰 writer 与样本缺口 | **FAIL（部分）** | 账号级全淘汰场景正确（全淘汰 writer 被列出，evictedOrMissing 与实际保留/登记一致）；但 `generation` 过滤时把账号级缺口套到单代行上，产生虚假已淘汰/缺失（B-4）。 |
| **N5** 空账本与导出契约 | **PASS（本次覆盖范围）** | 缺失目录/空账本/仅换行/需维护锁的 summary 与导出报错和状态区分正确；真实零消耗、未知消耗、已知缺口语义区分正确；13 键行白名单与额外字段过滤沿用候选保留测试（本次定向测试通过）。 |

## 3. 阻断项详述与复现证据

### 3.1 B-1：同 PID + `startedAt` 锁永不回收且摘要误报（N1 明确阻断）

- 代码位置：`overlay/dsh-onebot-qq/lib/foreground-usage.js` `classifyLock`（约 498–518 行）在 `record.pid===process.pid && !heldLockTokens.has(token) && startedAt!==null` 时返回 `{stale:true}`；但 `#reclaimStaleLock`（约 1039–1075 行）无论 EEXIST 分支还是主路径都要求 `!pidAlive(now.pid)` 才删除（约 1053、1067 行）。当前进程 PID 必然存活，因此永远无法回收。
- 探针 `probe-lock-pid.mjs` 构造锁 `{v:2,pid:process.pid,token:未持有,at:当前,startedAt:约 120s 前}`（模拟本进程孤儿或 PID 复用古早锁）：单次 turn 耗时 **1032ms** 后放弃，锁仍在；`persistenceGaps` 为 `attempted:1, persisted:0, skipped:1, reasons:{'lock-busy':1}`；`retainedSummary` 为 `state:"missing"`、`lockState:"stale-owner"`、`lockReason:"lock-owner-dead"`、`maintenanceRequired:false`、`eventsState:"ok"`、`skippedSamples:1`。
- 对照：同 PID 但无 `startedAt` → `maintenance`/`lock-owner-unverified`，符合设计；另一存活进程的古早锁 → `maintenance`/`lock-owner-aged`（约 217ms 有界返回）；新鲜存活锁 → 800ms 有界跳过并持久记录缺口（重启后 `degraded` 保留）。说明异常主要落在候选开发报告声称可回收的“本进程 PID 且带 startedAt”分支，且候选新增测试只覆盖了无 `startedAt` 的 PID 复用分支，未覆盖该分支。
- 后果：每次写入固定阻塞到锁超时、跳过落盘并追加 durable 事件，却既不自我恢复也不提示维护；后续 summary 随事件累积而长期 degraded，或失去账本时表现为普通 missing，违反 N1“显式维护/可回收/不永久停摆”的要求。

### 3.2 B-2：陈旧锁回收 TOCTOU，双持有并丢账本行（N1 / B1 结构性阻断）

- 代码位置：`#reclaimStaleLock` 约 1043–1073 行。EEXIST 分支在 500ms 后只重读锁与 claim，然后 `unlinkSync(lockFile)`；主路径在 `lstatSync(lockFile)`、`lstatSync(claim)`、`readLockOwner(claim)` 验证后直接 `unlinkSync(lockFile)`。验证与删除之间没有原子 CAS/所有权复核；另一回收者可先删除旧锁并发布新锁，前一回收者随后会删除**新持有者**的锁路径。
- 探针 `probe-lock-reclaim-race.mjs` + `fs-fault.cjs` 不修改候选，仅放大调度窗口：A 在 `unlinkSync(lockFile)` 前延迟并写 marker，B 在 `fstat` 缓存旧 size 后延迟。结果：
  - `markerSeen:true`；workerA（合成 writer）与 workerB 均退出码 0，各报告 `attempted:1,persisted:1,skipped:0`；
  - 主账本 `validLines:1`（受损行 0，381 字节），**两个 writer 的其中一行被覆盖丢失**；
  - meta 记录 `persistedSamples:2`，两个 writer 各 `persisted:1`；
  - summary：`state:"ok"`、`samples:1`、`persistedSamples:2`、`retainedSamples:1`、`evictedOrMissingSamples:1`、`metadataComplete:true`，锁目录最终为空。
- 后果：两个 writer 同时进入临界区；丢行被包装成“保留窗口淘汰/缺失”，并仍宣称 `metadataComplete:true`；行长不同时还会导致文件交错/损坏行。这是锁协议本身的 ABA/TOCTOU 缺陷，不是偶发时序或测试负载问题；单靠延长等待/加重试无法消除，需改用原子认领后原子改名/成熟锁库或事务存储。

### 3.3 B-3：sidecar、主账本与缺口在异常退出后不一致，`metadataComplete` 过报（N2 / 任务项 4–5）

- 探针 `probe-sidecar-crash.mjs` + `fs-fault.cjs` 在两个时间窗注入 SIGKILL：
  - **SC1（ledger 追加之后、meta rename 之前）**：主账本 2 行有效；state 目录遗留 `tag.json` 与 `tag.json.tmp-*`；meta 仅记 1 个 writer `persistedSamples:1`、`skippedSamples:0`。新进程 summary 为 `state:"ok"`、`samples:2`、总量正常、`integrity.metadataState:"ok"`、`eventsState:"missing"`、`damagedLines:0`，但 `gaps.persistedSamples:1`、`retainedSamples:2`、`skippedSamples:0`、`evictedOrMissingSamples:0`、**`metadataComplete:true`**。
  - **SC2（先构造 durable lock-busy skip 事件，再在 events 合并临时文件 rename 之后、meta rename 之前强杀）**：崩溃前 `eventsBytes:54`、`skipped:1`；崩溃后 state 目录遗留 `tag.events.jsonl.merge-*` 与 `tag.json`；主账本 2 行；meta `persistedSamples:1`、`skippedSamples:0`；summary 仍 `state:"ok"`、`samples:2`、`skippedSamples:0`、`evictedOrMissingSamples:0`、**`metadataComplete:true`**，已持久化的缺口事件消失。
- 根因：主账本 append 与 sidecar meta/events 是两个独立文件提交，没有事务日志、崩溃恢复对账或基于主账本行/事件日志的校验；`readLedgerMetadata`/summary 只用 meta 自身状态计算 `metadataComplete`，不检查 meta 与主账本/残留临时文件是否一致。孤儿 `.tmp-*`、`.merge-*` 未发现启动/读取时清理或容量约束，反复崩溃会累积未计入边界的 state 文件。
- 后果：直接违反“异常退出后 sidecar、主账本及计量缺口保持一致”和“区分真实零消耗/未知消耗/已知缺口”的验收要求；导出与 summary 会把不完整账本呈报为完整正常，与（B-4）叠加还会误导消费者。

### 3.4 B-4：`generation` 过滤下产生虚假已知缺口（N4 / 契约阻断）

- 同一合成 writer 在 generation 1、generation 2 各写 1 行；账号级 writer registry 记 `persistedSamples:2`。调用 `retainedSummary({account, generation:1})`：`samples:1`，却返回 `gaps.persistedSamples:2`、`retainedSamples:1`、`evictedSamples:1`、`evictedOrMissingSamples:1`、`evictedWriters:["aaaa5555"]`、`metadataComplete:true`、`state:"ok"`。
- `exportQqForegroundLedger()` 同样：`--generation 1` 与 `--generation 2` 各导出 1 行，但两代导出都报 `persistedSamples:2`、`retainedSamples:1`、`evictedOrMissingSamples:1`。根因是 `computeRetainedGaps(rows, diagnostics)` 用过滤后的 `rows` 对比账号级 writer registry，未按 generation 维度登记或计算；任何按代过滤的 summary/export 都会对每个 generation 报虚假已淘汰/缺失，无法作为可信缺口口径。

### 3.5 B-5：Windows ACL 1200ms 硬超时 + 永久失败缓存导致高频掉样本（N2 / B1 / B3）

- 代码位置：常量 `LEDGER_ACL_TIMEOUT_MS=1200`（约 105 行）；`#ensureAcl`（约 756–821 行）在开始时就把 `#aclState` 置为 `'failed'`，只有成功才改 `'ok'`，因此一次超时会让该 `ForegroundUsageMeter` 进程生命周期内所有写入永久返回 `acl-unverified`；helper 内 `whoami.exe` 单条 `spawnSync` 超时已是 1500ms，另含恢复/查询子命令；候选新增第三个目录 `stateDir` 以及扫描其状态文件加入 ACL jobs（约 763–782 行），增加 helper 工作量。
- 独立证据（Windows 主机 Node `v22.23.2`）：
  - 候选新增 `test/t02-runtime-r3-recovery.test.mjs` 单文件循环：两次独立 5 连跑共 **10 次中 3 次失败**（第一批 run3/run5 失败于 `acl-unverified` 导致死 PID 锁/活跃锁断言失败；第二批 run2 一次 N3 断言失败）；日志见 `pr78-r3-recovery-5runs.log` 与测试摘要。
  - 候选全套 T02：首次 90/91；随后 6 次循环中 5 次失败（失败数 1、8、4、1、2，失败项集中于 ACL/并发/锁测试，日志 `pr78-t02-summary.txt`）。
  - 独立 B1–B5 定向回归文件：35/36，通过项含 retained evidence/完整性；唯一失败为 `R2 多进程竞争压力：4 进程 × 40 回合全部落盘且无缺口/坏行`，实际某 writer `attempted:40, persisted:0, skipped:40, reasons:{'acl-unverified':40}`（见 `pr78-b1-b5-regression-tests.log`）。
  - 自建 ACL 竞争探针：PR #78 冷启动 12 次全部成功（177–227ms，均值 206ms）；4 进程×40 回合×512KiB 8 轮中有 1 轮 1 个 writer 全部 40 次 `acl-unverified`（persisted 120/160），4 进程×160 回合 4 轮全部 640/640 通过。基线 PR #70 冷启动 12 次中也有 1 次 1236ms 后 `acl-unverified`，说明超时脆弱基线已有，但候选新增 stateDir job 后自有测试独立失败率偏高，且失败在进程生命周期内永久化。
- 后果：在普通 Windows 主机并发负载下出现整批样本未落盘；进程内 summary 可见 `acl-unverified`，但重启后只能落到未知缺失；候选开发报告声称 T02 循环 15 次无失败和 472/472 全过，独立环境不能复现其稳定性；GitHub Windows CI 单次通过不足以放行。原 B3“ACL 无法验证时不绕过 ACL 写入”的安全边界仍保留，但超时/缓存策略需结构性调整（启动期完成、预算匹配/重试、勿永久缓存），并纳入事务/初始化方案。

## 4. 通过或部分通过的独立正向证据

以下项目在独立探针中符合预期，说明候选并非全部无效，但不足以抵消阻断项：

| 场景 | 结果 |
|---|---|
| 真实零消耗 | usage 各计数为 0、投影差值 0 → summary `state:"ok"`, `samples:1`, `observed:1`, `unknown:0`, 5 个 totals 全 0，`cost:null`；export `state:"ok"`, `rows:1`, `evictedOrMissingSamples:0`, `metadataComplete:true` |
| 未知消耗（`usage-not-reported`） | summary `state:"ok"`, `observed:0`, `unknown:1`, totals 全 `null`；export `rows:1`, `state:"ok"`；与真实零消耗明确区分 |
| 已知缺口（活跃锁跳过正常路径） | 释放锁后继续写：进程内、重启后、export 三者均 `state:"degraded"`, `samples:2`, `persistedSamples:2`, `skippedSamples:1`, `skippedByReason:{"lock-busy":1}`, `knownMissingSamples:1`, `evictedOrMissingSamples:1`, `metadataComplete:true`，缺口跨重启保留 |
| 缺失账本目录 | summary `state:"missing"`, `reason:"ledger-dir-missing"`；export 报「未找到 QQ 前台保留账本目录」 |
| 空账本 | summary `state:"empty"`, totals 全 `null`；export 报「该账号没有可导出的保留计量记录」 |
| 锁维护且有行（空锁） | summary `state:"maintenance"`, `reason:"lock-empty"`, `lockState:"maintenance-needed"`, `maintenanceRequired:true`；export `rows:1`, `state:"maintenance"`, `lockState:"maintenance-needed"`, `lockReason:"lock-empty"` |
| 锁维护且无行（畸形锁） | summary `state:"maintenance"`, `reason:"lock-malformed"`；export 报「该账号没有可导出的保留计量记录；锁状态需维护: lock-malformed」 |
| N3 隔离历史 | 4 轮隔离后 `quarantineHistory`：活跃 2、已修剪 2、累计 4；summary、重启 summary、export 三处完全相同，`state:"quarantined"` |
| N4 账号级全淘汰 | 4 writer×60 回合小预算：保留 8、persisted 240、evicted 232、evictedOrMissing 232、3 个全淘汰 writer、4 个涉及淘汰 writer；另一场景保留 2、persisted 7、evicted 5、全淘汰 1 个 writer，与构造一致 |
| 无硬链接文件系统备用锁（O_EXCL） | 2 进程各 25 回合：双方各 `persisted:25, skipped:0`；summary `samples:50, state:"ok", damaged:0, persistedSamples:50, retainedSamples:50, skippedSamples:0, metadataComplete:true`；锁目录清空 |
| 死 PID / 异常锁回收（非本报告阻断分支） | 候选保留测试和通过批次覆盖死 PID、陈旧 `.reclaim` 守卫、硬链接外链不变、恶意 claim 路径等；但受 ACL 超时影响，测试并非每次通过 |

## 5. B1–B5 原修复保留核对

| 项 | 原修复要点 | 本次独立核对 | 结论 |
|---|---|---|---|
| **B1** 多进程锁竞争静默漏记 | 原子锁发布、清理/恢复锁、多进程少漏记 | 正常 ACL 下 4×160 四轮 640/640；无硬链接 2×25 50/50；但 4×40 8 轮有 1 轮整 writer 因 ACL 跳过 40；独立 B1 压力测试失败于此；且新回收 TOCTOU（B-2）直接丢行 | 原锁竞争修复在 ACL 正常时保留，但 Windows 稳定性与回收竞态使其不能判通过 |
| **B2** 异常锁路径无限挂死 | 目录/只读/死 PID 锁有界处理 | 空/畸形锁快速维护返回；aged 活锁 217ms 有界；新鲜活锁 800ms 有界跳过；同 PID 无 `startedAt` 显式维护；但同 PID+`startedAt` 每次 1032ms 循环误判（B-1）；一次 `check-all` 追赶运行还在既有 R2 循环强杀测试中挂起（worker 持续占 CPU，需终止），说明测试/恢复边界仍需复核 | 挂死原修复基本保留，但 N1 恢复路径失败 |
| **B3** ACL 失败仍写、超时、旧 ACE 未清 | 写前验证 ACL，失败不落盘；预存在 ACE 收敛 | 代码路径与上轮一致，独立探针发现失败时确实 `persisted:0`、不绕过 ACL；但 1200ms 超时 + 失败永久缓存 + 新增 stateDir 任务导致高频掉样本（B-5）；本轮未重复完整 ACE 清理矩阵，定向测试该用例在未超时时通过 | 安全边界保留；可用性缺陷构成阻断 |
| **B4** quarantine 有界、缺口元数据 | 2 文件 / 4MiB 上限，超限拒绝隔离 | 4 轮隔离保持活跃 2/已修剪 2 累计 4，重启/导出一致；N3 历史追溯通过；隔离目录项字节统计为 0 属目录隔离形态，不影响历史计数与 N3 判定 | 保留并通过 |
| **B5** 不安全/损坏路径、硬链接、额外字段 | junction/链接/超限 fail-closed，额外字段不泄漏 | 代码未回退；本次定向测试包含 retained-evidence/完整性用例（35/36 中通过），未观察到新回归；未在本轮独立重跑完整 19 项语义矩阵与 canary 探针 | 未见回归（沿用保留测试范围） |

## 6. Windows CI、发行一致性、AST 与全量门禁

- **固定 SHA Windows CI**：PR #78 固定 HEAD `7cda3eace7125dc38f0b3790e44f8eea6a47c681` 的 `check-all (windows-latest)` 单次 attempt `success`（[PR #78 checks](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/78/checks)）。日志核对：Node 24；语法 195 文件、补丁覆盖、隐私扫描、设计锁通过；71 个测试文件 **472/472**；`verify-patch-apply` Life 54 / OneBot 36 文件逐字节 LF 归一一致；AST fixtures 通过；`XIAOMAN_AST_AUDIT=1` 结果 `ast-inventory {nodes:440, edges:1107, unresolved:0, external:675, dynamic:4, cycles:2}`、`ast-regressions {forbidden:[], expandedCycles:[]}`、`architecture-boundaries []`。
- **开发报告差异**：候选报告写“语法 198 文件”，固定 SHA 归档与 CI 日志实际均为 **195 文件**；不影响门禁结果，但报告数字与交付不一致，说明开发声明不能直接当作验收事实。
- **独立本地发行核对**（Windows）：`verify-patch-coverage.mjs` 通过（Life 53 补丁文件/1 原样/2 增量同步层；OneBot 36/0/2）；`verify-design-lock.mjs` 通过；补齐 git PATH 后 `verify-patch-apply.mjs` 通过（Life 54、OneBot 36 文件逐字节一致；词法依赖 `nodes:440, edges:1106, unresolved:0, dynamic:6`；test 1/1）；本地未安装 Acorn 依赖，因此真实 AST 结论采用固定 HEAD CI 的 `XIAOMAN_AST_AUDIT=1` 结果，未把词法结果冒充 AST。
- **独立本地全量/定向测试**：
  - `pr78-check-all.log`：471/472，唯一失败为无关既有用例「QQ 群表情包图库：拒绝指向图库外的符号链接，保留正常图片」（Windows symlink EBADF）。
  - 另一次 `check-all` 运行摘录（`pr78-check-all-run1-excerpt.log`）显示 8 项失败，分布于 T02/ACL/锁/恢复和同一图库用例；再启动一次完整 `check-all` 时在上述 R2 循环强杀测试中挂起超过 5 分钟（测试 worker 持续占用 CPU，终止后继续后续运行则出现 471/472）。
  - 结论：固定 SHA Windows CI 通过是事实，但独立主机不能稳定复现全绿；任务明确要求不得因全量测试通过宣布验收通过，并且本次阻断均由确定性探针直接复现，与测试偶发无关。

## 7. PR #56 全部相关消费者只读审查

固定 PR #56 `b32aad24f54a49064f06e785b1f38d6da1495c00` 的改动范围为 33 文件，主要加入 A01 架构门禁/清单与 T02 离线消费者（不含 #30 持久 writer）。逐一审查结果：

| 消费者/文件 | 行为与契约 | 与 PR #78 组合判断 |
|---|---|---|
| `scripts/t02-qq-foreground-export.mjs`（PR #56 版，100 行） | 只读 `qq-foreground-usage/<tag>.jsonl(.old)`，按自有权白名单 + `adaptQqRow` 校验，导出 `kind/schema/evidence/coverageBoundary/note/rows`；无 sidecar、`state`、`integrity`、`gaps`、`quarantineHistory` | **不可原样组合**：PR #78 重写了同一路径并改为引用 overlay 的新 `foreground-usage.js`（导出新增 `state/integrity/gaps`），同时 PR #56 基线的 overlay `foreground-usage.js` 仍是旧的内存版（约 6 KiB，无持久 writer、无 `parseStoredRow`/`inspectLedgerLayout` 等），两分支合并时此文件与 overlay 模块存在实质冲突/依赖断裂风险；旧导出器还会漏报 PR #78 的缺口/降级/维护状态。 |
| `scripts/t02-retained-snapshot.mjs` | 有界读取 retained 文件快照（共享工具）；不理解 sidecar | 读取层本身兼容，但无法单独证明新状态完整；保持只读辅助可继续使用。 |
| `scripts/t02-life-journal-export.mjs` | 导出 Life `host-model-call` 日志；使用自己的白名单和 `readRetainedSnapshot`，与 QQ 前台账本/状态目录无直接数据依赖 | 可保持独立；组合时不应被 QQ 新状态改动影响。 |
| `scripts/t02-metering-compare.mjs` | `parseDocument` 对 `kind:"qq-foreground-usage",schema:1` 只要求 `rows` 数组，对顶层额外字段无校验、不传播；`aggregateRows` 只按 `coverageBoundary`/`evidence` 推断 `retainedWindow` | **不能安全消费 PR #78 新导出**：探针 `probe-pr56-consumer.mjs` 把与 PR #78 导出同形的 `state:"degraded"`、`gaps.skippedSamples:1`、`knownMissingSamples:1`、`metadataComplete:true` 文档输入 PR #56 未改动 compare：`parseDocument` 接受、`retainedWindow:true`、`targetTotal.completeCoverage:false`（唯一保留的笼统原因 `retained-window-not-complete-target`），但输出完全不包含 `degraded`/`skippedSamples`/`knownMissing`/`gaps` 任何提示。降级/已知缺口信息被静默丢弃，不能用于需要区分零/未知/已知缺口的对照。 |
| `test/t02-retained-evidence-integrity.test.mjs`、`test/t02-r4-d02-metering-integrity.test.mjs`、`test/t02-metering-compare.test.mjs` 及相关 fixtures | 覆盖旧导出契约、脱敏、未知/费用/版本/冲突等，均围绕 `rows` 与 6 个顶层字段，未测试 `state/integrity/gaps` 的跨文件一致性 | 组合后必须补充新状态/缺口契约测试，旧测试通过不能证明新契约兼容。 |
| `test/t07-r4-h07-r3-composition.test.mjs` | 合成 doc 调用 `parseDocument`/`compareMeasurements`，并构造 PR #56 旧 `ChatBridge`（内存版 foreground-usage）做隔离组合回归 | 不覆盖 PR #78 持久 writer、锁、sidecar；组合后它无法替代新状态组合验收。 |
| `scripts/architecture-boundaries.mjs`、`scripts/architecture-gates.mjs`、`scripts/architecture-manifests/*.json` | A01 发布门禁；`runtime-resources.json` 对 `qq.foreground-usage` 只登记为 `ChatBridge` 创建的 cache，释放为 `foregroundUsage.dispose()`；`state-ownership.json` 没有任何 `qq-foreground-usage*` 持久路径登记 | **新状态所有权未登记**：PR #78 新增 `qq-foreground-usage`（样本/隔离）、`qq-foreground-usage-locks`（锁/claim/临时/发布文件）、`qq-foreground-usage-state`（`<tag>.json`、`<tag>.events.jsonl`、合并临时文件），并在 `bridge.js` 以 `dshHome/data` 构造 writer；PR #78 开发报告自己也声明“sidecar 目录合流前需在架构清单登记”。此外两分支 AST 基线不同（PR #56 报告 443 nodes/1112 edges 且带 A01 清单；PR #78 固定 CI 为 440 nodes/1107 edges 且树内不含 A01 gates/manifests），合并树必须重新提取 AST、重分类并更新清单后才能过发布门禁。 |

**新状态所有权与 writer 判断**：

- PR #78 在 `overlay/dsh-onebot-qq/lib/bridge.js` 构造 `ForegroundUsageMeter` 时传入 `dataDir: join(deps.dshHome,'data')`，未传固定 `writer`，每个 meter 实例/进程使用随机 8 位十六进制 writer 标识（`foreground-usage.js` 约 690 行）；sidecar meta 以 writer registry 保存高水位（上限 1024 writers、meta/events 各 128KiB）。写入所有权依赖单文件锁 + sidecar 原子写，但 B-1/B-2/B-3 证明该所有权协议在 PID 复用、并发回收、强杀窗口均会破坏，因此 **writer/状态所有权目前无法安全声明**。
- PR #56 的 `bridge.js`（旧基线）不含 PR #78 的持久 writer 构造与 `dataDir` 接线；PR #56 的 `qq.foreground-usage` 资源清单仍按内存 cache 描述。组合若直接采用两套声明的任一方，都会出现资源/状态清单与实际写路径不一致。

**导出契约判断**：

- PR #78 保持 `kind:"qq-foreground-usage", schema:1, evidence:"local-retained-ledger"` 与行白名单，但新增顶层 `state`、`integrity`、`gaps`（含 `quarantineHistory`、writer registry 缺口）。这不是纯增量只读字段：降级/已知缺口/维护/stale-owner 语义是导出结论的一部分，而 PR #56 的 compare/export 消费者完全忽略它。
- 组合前必须选定契约策略：升级导出 schema 或明确要求消费者校验 `state`（非 `ok` 且非明确限定场景应拒绝/显式告警），并让 compare 输出保留 `degraded`/knownGap/unknown 状态；否则不能声称 PR #56 消费者可安全解析 PR #78 新导出（即便 JSON 解析不报错）。另外，无 sidecar 的旧账本在独立探针中为 `state:"ok"` 但 `gaps.metadataComplete:false`、`basis:"retained-window-only"`、`missingSamplesUnknown:true`；消费者不能只看 `state:"ok"` 就推断元数据完整。

**组合准入结论**：**不允许当前 PR #78 纳入 PR #56 组合**。仅在 §0 所列条件全部满足并在组合候选固定 SHA 上重新独立复验后，方可重新评估准入；不得以“#56 旧测试仍通过”或“JSON 能被 parseDocument 接受”推定安全。

## 8. 根因评估与优先方案（成熟事务/锁，不鼓励叠补丁）

当前缺陷不是单点断言错误，而是同一根因的三个表现：

1. **多文件无事务**：主账本 JSONL、writer meta、skipped events、quarantine history 分为追加/独立 rename 提交，异常退出必然存在中间态；`metadataComplete` 只看 meta 自身，无法保证一致性。
2. **自制锁协议缺少原子所有权转移**：`.lock` 文件 + `.claim` 硬链接 + `unlinkSync` 回收，需要极其复杂的 CAS/租约/PID 校验仍难以覆盖 Windows 删除语义、PID 复用、时钟与并发回收；B-1/B-2 已直接给出反例。
3. **sidecar 重叠职责**：本可由主账本/数据库事务派生的一致性信息被拆到独立目录，读侧和导出侧需跨目录推断，导致 generation 过滤错配、孤儿临时文件、ACL 多目录超时等一连串问题。

**优先建议（结构性替代，而非继续叠加重试/补丁）：**

- 评估用**单库事务**承载 QQ 前台保留计量：例如 Node 内置 `node:sqlite`（项目 Life 存储已使用 SQLite 的先例）或同等成熟嵌入式事务库，SQLite WAL + `BEGIN IMMEDIATE` 单事务提交 `samples`、`writers` 高水位、`skip_events`/缺口、`quarantine_history`；读者在单一读事务中取得一致快照；崩溃由 SQLite 恢复，锁/PID 复用交给数据库事务锁与 `busy_timeout`，不再自建 `.lock/.claim` 回收。
- 在此模型下：真实零/未知/已知缺口按同一数据库查询计算；generation 过滤直接按 generation 汇总 writer 登记，避免账号级/过滤级错配；删除/隔离文件与元数据变更在同一事务或可恢复日志中记录；导出从数据库单快照生成，`metadataComplete` 仅在事务完整提交时成立。
- ACL 在初始化/打开数据库前一次性应用并验证（预算覆盖子进程完整超时、允许有限重试，不把一次超时永久缓存为进程失败）。
- 若因格式/兼容约束短期保留 JSONL，至少需要：把 `rows + meta + gaps` 合并到单个原子提交日志/事务文件并在启动时对账；锁改为真正原子的所有权转移（绝不按路径二次删锁；优先现成锁库/OS 锁）；计算 `metadataComplete` 时校验主账本与元数据一致并清理孤儿临时文件；但这些仍应视为过渡，不建议继续叠加复杂补丁。

## 9. 验收动作、限制与交付

- **未修改候选**：未向 PR #78 分支提交任何提交；所有探针/报告都在独立验收分支与本地证据树。
- **未合流/未部署/未改状态分支**：未合并 PR #56/#78，未修改 `management/status`，未触发部署或真实外部发送。
- **交付内容**：本报告；证据目录 [R4_V02_RUNTIME_R3_EVIDENCE_20270101](R4_V02_RUNTIME_R3_EVIDENCE_20270101/README.md)（含探针源码、固定输入清单、原始探针日志及脱敏测试/CI 摘要）；独立验收分支 `acceptance/r4-v02-runtime-r3-independent-report`（基于 `main` `4a5143fd6176dbcc0b86119107a9f566186d3b60`），提交后回读远端校验；PR #78 提交一条独立验收评论（不@人、不请求 reviewer、不发送邮件）。
- **未覆盖限制**：真实桌面 Host/QQ/模型/账单与费率未知；未进行真实生产数据/生产 ACL/跨版本迁移测试；未在组合候选上执行 PR #56 全量组合回归（当前阻断已足以拒绝准入）；未独立重跑 B5 完整 19 项矩阵和额外字段 canary 探针（沿用候选保留测试，仅发现无回归）。
- **复核建议**：修复阻断后，在新固定 SHA 上至少重新执行本报告证据目录的 7 组探针、候选全部 T02/恢复/ACL 压力测试多轮、发行补丁/AST/Windows CI，以及 PR #56 组合候选的消费者/架构清单/组合回归独立验收。

## 10. 证据索引

- 固定输入与归档校验：[manifest.md](R4_V02_RUNTIME_R3_EVIDENCE_20270101/manifest.md)
- 探针与复现说明：[README.md](R4_V02_RUNTIME_R3_EVIDENCE_20270101/README.md)
- 关键探针输出：
  - `outputs/probe-lock-pid-pr78.log`（B-1）
  - `outputs/probe-lock-reclaim-race-pr78.log`（B-2）
  - `outputs/probe-sidecar-crash-pr78.log`（B-3）
  - `outputs/probe-contract-pr78.log`（B-4 及零/未知/已知缺口/N3/N4 正向）
  - `outputs/probe-acl-contention-pr78.log`、`outputs/probe-acl-contention-pr70.log`（B-5 及基线对照）
  - `outputs/probe-fallback-lock-pr78.log`（O_EXCL 备用锁）
  - `outputs/probe-pr56-consumer.log`（B-6）
  - `outputs/pr78-r3-recovery-5runs.log`、`outputs/pr78-t02-summary.txt`、`outputs/pr78-b1-b5-regression-tests.log`、`outputs/pr78-check-all-excerpt.log`、`outputs/pr78-check-all-run1-excerpt.log`、`outputs/pr78-release-checks-local.log`、`outputs/gh-ci-summary.log`
- 探针源码：`probes/`（与输出一一对应）。
