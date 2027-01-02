# R4-VH08-G3-R4 回退机制独立验收报告（2027-01-02）

- **任务编号**：R4-VH08-G3-R4
- **会话名称**：R4-VH08-G3-R4｜回退机制独立验收
- **报告交付**：本报告所在独立证据分支 `acceptance/r4-vh08-g3-r4-evidence-20270102`，父提交为固定候选 `32d4b02c81aa16b8ec99c9c21ff08af7e8bd60f9`；仅新增本报告、独立探针与独立证据，未改候选代码/测试/CI/锁定设计/management/status。
- **固定验收对象**：
  - PR #81 候选 HEAD：`32d4b02c81aa16b8ec99c9c21ff08af7e8bd60f9`
  - 实现提交：`93c369c2c1a85b617d0f32182d85e5e85800ca8e`
  - 开发基线 PR #73：`6069ccd55caf042d623d50267e29c4d1f8ed6df4`
  - 上轮独立验收报告：`7e15e1b6617f9050e6f759f6d29b804ddbfbef9c`
  - 已独立通过的 S11 修复 PR #47：`28baedc29dfd3abae94647c1df53ab135b702717`
  - 已批准回退方案：`7a742768ba28e635a7aca99e9b0467d1d28ba043`
  - 固定旧版参考源 C08：`cc63507703268756d1e9bd59f92fba08698e53ba`
  - 验收期间读取 main：`4a5143fd6176dbcc0b86119107a9f566186d3b60`；management/status：`f57be7a8321764da7306c2657ad444a0a2ddc4e7`
- **范围声明**：Windows x64，Node v22.23.4，`node:sqlite` 真实 SQLite（WAL），隔离临时目录真实 v3 存储/生产桥与真实固定 C08 生产桥陈；仅替换消息通道与时钟。未执行生产回退、未真实外发、未账号操作、未改候选/CI/锁定设计/management/status、未合并/部署、未评论/@/reviewer/邮件。

## 1. 验收结论（明确裁定）

### 1.1 总裁定：**不允许进入隔离组合（本次独立验收不通过）**

PR #81 确实修复了上轮 VP-08 跨周期快照复用和部分再升级失败安全停留问题，新增 11 项探针与既有 10 项回退探针在候选上通过，S11 夹具与隐私/CI/发行一致性也成立；但独立重点场景复验发现以下**阻断项**，在修复并重新固定 SHA 复验前，不批准进入隔离组合，也不批准任何生产回退/合并/部署：

| 编号 | 阻断/问题 | 独立复现证据 |
| --- | --- | --- |
| **B1（阻断）** | **闸门解除后进程崩溃 = fail-open**：`reconcileRollback` 单独提交 `releaseRollbackGate` 后才重开/核对/重新武装；若进程在两者间崩溃（无 catch/finally 可运行），库停在“无触发器、无 gate/authorized 键、周期与快照仍保留”状态。真实固定 C08 桥在此崩溃态可直接入队并外发 1 条新普通分享，裸 SQL 可写；随后重跑 `reconcileRollback` 仍返回 `ok:true`、`issues:[]`、`oldCodeDetected:true` 并关闭周期，未把崩溃窗口内旧版写入/无闸门暴露判为问题。 | IND-01 |
| **B2（阻断）** | **`authorizeRollback` 不校验活动回退周期/最近 prepare 校验标记**：`prepareRollback` 在装闸门后发现停写窗口写入会中止周期（清除 `rollbackCycle`）、保留武装未授权闸门并抛 `stop-write`；随后直接调用 `authorizeRollback` 仍返回 `action:'authorized'`（仅检查风险阻塞项），旧版写入恢复。与报告“保持闸门武装未授权（fail-closed）”的安全停留表述不符。 | IND-04 |
| **B3（阻断/边界）** | **重新武装闸门失败回落为无闸门**：注入 gate 标志写入失败时，`reconcileRollback` 如实返回 `ok:false`、`gateRestored:false`、`gateRestoreError`、`safeStop.failClosed:false`，但事务回滚后三条闸门触发器与 gate 键均不存在，裸 SQL 更新 outbox 成功（旧版可写）。代码报告了失败，但“自动恢复 fail-closed”只在重新武装成功的分支成立；需明确此 fail-open 残余并给出缓解/运维硬约束，报告不应笼统宣称 fail-closed。 | IND-02 |
| **B4（阻断/资源）** | **快照归档无界增长**：每进入新回退周期就把上周期完整 SQLite 快照改名归档，从不清理/限额；8 周期后目录累积 8 个完整快照（1 当前 + 7 归档），一次停写中止周期再恢复再增 2 个；无保留上限或 prune 接口。未发现错误复用（每周期新拍、归档哈希不变、无跨周期静默复用）。 | IND-06 |
| **B5（重要不符/边界）** | **停写窗口未检测纯旧版打开覆盖 `user_version`**：在快照后、迁移前仅注入 `PRAGMA user_version=1`（旧版打开即写），`prepareRollback` 仍返回 `ok:true`、周期未中止、后检查全为 matched；仅迁移 warn/`reopenedByOldCode=true` 可见。报告 §2.2 所称窗口指纹可发现“旧版覆盖版本痕迹”并中止未实现；该场景只触及版本痕迹时安全影响有限，但陈述与实现不符。 | IND-05 |

> 说明：B1/B3 是进程崩溃/存储故障下的失效路径，B2 是异常中止后可被绕过授权，B4 是资源不变量，B5 是报告/检测边界不符。B1+B2 已足以否决进入组合；B3/B4/B5 需一并处理或由主控明确裁定。

### 1.2 已独立验证通过的部分

| 验证面 | 结果 | 证据 |
| --- | --- | --- |
| 候选新增 11 项探针（R4-T1～T11，含 T10 并发与 T11 闸门后窗口） | **11/11 PASS** | `evidence/r4-vh08-g3-r4/independent/candidate-r4-probes.log` |
| 原 R3 工具回退探针 R3-T1～T10 + 存储防御 T11～T14 + 真实 C08 桥 L1/L2 | **16/16 PASS**（真实 C08 桥需 `R3_C08_DIR`） | `.../candidate-r3-rollback-probes.log` |
| 固定基线 `6069ccd` 复跑新增 11 项探针 | **1 pass / 10 fail**（仅 T2 既有回归保护通过，其余 RED） | `.../baseline-r4-probes-red.log` |
| 独立探针（本报告新写 9 项，含真实 C08 崩溃窗口/多周期/迟到回执/并发/归档/旧进程边界） | **9/9 PASS**（其中 IND-01..06 记录上述缺陷/边界为事实断言） | `.../independent-probes.log`；源码 `test/acceptance/r4-vh08-g3-r4-independent-probes.test.mjs` |
| 多周期 + 真实旧版 C08 桥（两轮）：每周期新拍快照并归档旧件（归档哈希不变）、held 2/unknown 2/seen 2/额度 2 连续、旧版只发合法普通 pending、迟到 `completeOutbox`/`failOutbox(uncertain)`/`markOutboxDispatched` 全拒绝、重复入队不复活 | **PASS** | IND-07 |
| 同周期中断恢复：快照后已迁移+结算但未装闸门的精确中间态重跑 `prepare` 复用原快照与周期、幂等结算并成功武装/授权/核对 | **PASS** | IND-08 |
| 周期关闭失败：`clearRollbackCycle` 失败时保留周期/快照，自动重武装**未授权**闸门 `gateRestored:true`、`safeStop.failClosed:true`、旧版写入被 `rollback-gate` 拒绝；移除故障后重新 reconcile 完成关闭 | **PASS** | IND-03 |
| 停写边界：`checkWriteStop` 显式 `provesProcessesStopped:false`、`scope:'instantaneous-write-lock-check'`；空闲旧 C08 桥保持打开时 `prepare ok:true`，武装未授权时旧桥 queue/flush 被拒、授权后同一未重启旧桥可发 1 条合法普通 | **PASS（边界如实）** | IND-09；R4-T3 |
| 停写窗口写入检测：outbox 新增/删除、seen、额度、日志变化（含真实旧版窗口外发、快照后/结算后/装闸门后注入）均被指纹比对发现并中止，不装闸门/不授权；快照归档同周期保留、新周期新拍 | **PASS**（B5 版本痕迹除外） | R4-T4/T5/T6/T11；IND-06/07 |
| `held` 对旧版不可见不可领取/不计数；`unknown` 清正文保留 `dispatched_at`、不占额度/不写 seen；在途普通/反思（`sending`/`held` + `dispatched_at>0`）均隔离，未发起 sending 安全退避；`seen` 含 legacy、额度与日志连续 | **PASS** | IND-07；R3-L1/R3-T11/T12/T13；R4-T9 |
| S11 修复与 PR #47 一致：候选 `test/s07-s11-s14-missing-counterexamples.test.mjs` blob 与 #47 完全相同（`9c39e99ee16b37c8aff3faf4903347e77fe80885`），基线为 `9f9ce3ae734e3b69c56e58d717f17fd1f0769d17` | **PASS** | 本地 `git hash-object` 核对 |
| S11 跨午夜静默窗口多时区（Windows CRT）：`UTC0`(offset 0)、`GMT+8`(-480)、`EST5EDT`(300)、`GMT+14`(-840) | **4/4 PASS** | `.../s11-timezone-matrix.log` |
| 隐私门禁：基线固定 3 处 `numeric-qq-in-docs`（R3 报告文字）；候选隐私扫描 0 findings（293 文件）；候选未改 `privacy-scan.mjs`/CI；R3 报告仅 2 行文字改动（URL 路径不变） | **PASS** | `.../baseline-privacy-scan.json`（见候选 `evidence/r4-h08-g3-r4/baseline-privacy-scan.json`）、`.../candidate-privacy-scan.json`（独立运行） |
| 固定提交 Windows CI：候选 HEAD `32d4b02` 的 [Windows CI 运行](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53252310079) `completed/success`，`check-all (windows-latest)` 全步骤 success（含扫描/离线测试、补丁叠加对照 overlay、AST 审计）；实现提交 `93c369c` 的 [Windows CI 运行](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53252077441) 同样 success | **PASS** | `.../ci-head-run.json`、`.../ci-implementation-run.json`；GitHub API 独立回读 |
| 本地 `check-all`：语法 209 文件、verify-patch-coverage（life 53 补丁文件/onebot 36）、privacy 0、设计锁定通过；离线测试 **492 tests / 489 pass / 0 fail / 3 skipped**（skip 为无固定参考源的 R2P-D1、R3-L1/L2） | **PASS**（本机未复现候选报告所述符号链接 EBADF；CI 亦通过） | `.../candidate-check-all-local.log` |
| 发行一致性：相对基线 `6069ccd` 仅改 `scripts/rollback-prepare.mjs`、`test/s07...`（仅 #47 hunk）、`docs/testing/R4_H08_G3_R3_ROLLBACK_IMPLEMENTATION_20270101.md`（2 行文字）并新增报告/证据/R4 测试；`overlay/`、`patches/`、`.github/workflows/`、shared 未改 | **PASS** | 本地 tarball 全目录 `diff -rq` |
| 上轮独立 10 项探针在候选上补充回归对照 | 7/10 PASS；VP-05/07/08 失败均因本次**有意的行为变更**（VP-07/08 旧断言要求旧缺陷行为；VP-05 旧的“旧版试探后被闸门拒绝→同周期重跑 prepare 直接成功”预期，现因旧版 `flush` 在 outbox 被拒前已写入 `outbox.day/dayCount` 元数据，被新窗口指纹判为协议外写入而中止周期，需要新周期重跑；非产品回归但需运维文档说明） | `.../prior-r3-independent-probes-on-candidate.log` |

## 2. 阻断项细节与复现

### B1 闸门解除后崩溃（IND-01）

- 复现路径：v3 实际桥创建普通 pending + held 反思 → `prepareRollback` → `authorizeRollback` → 真实 C08 桥 flush 发普通 pending 1 条 → `releaseRollbackGate(file)` 单独提交（等价于 `reconcileRollback` 在释放闸门后、打开 v3 前进程被杀）→ 检查状态 → 真实 C08 桥在同库入队/flush → 重跑 `reconcileRollback`。
- 实测：崩溃后 `riskScan`: `gateArmed:false`, `rollbackAuthorized:false`, `gateTriggers.present:false`, `gateTriggers.valid:false`, 触发器数 0，但 `outbox.rollbackCycle` 仍在、快照哈希不变；同库真实旧版 C08 `queueProactive(...).queued:true` 且 `flushProactive().sent:1`，通道记录收到新文本；随后 `reconcileRollback` 返回 `ok:true`、`issues:[]`、`oldCodeDetected:true`、`cycleClosed:true`，崩溃窗口新增 legacy seen 与额度变化未被列为异常。
- 影响：回退准备/授权后若再升级核对进程在释放闸门后崩溃，数据库失去对未修改旧版的存储层约束；旧进程/误启动旧版可继续外发，直到下一轮人工发现；重跑核对还会报成功并关闭周期。违反“再升级失败安全停留 fail-closed”的目标与任务重点“闸门解除后发生崩溃”。
- 建议：将解除闸门与再检查/重武装做成可恢复状态机（持久化 reconcile 阶段标记 + 崩溃后任何入口自动恢复未授权闸门或拒绝旧版写入），或采用不产生无闸门窗口的顺序；增加真实子进程 kill 在 release 后停点的探针作为验收门禁。

### B2 中止周期后被授权入口绕过（IND-04）

- 复现路径：v3 库普通 pending + held → 注入“meta gate=1 时篡改 dayCount”触发器 → `prepareRollback` 在 `after-gate` 检测到窗口写入，抛 `phase:'stop-write'`、`details.stage:'after-gate'`、`gateArmed:true`，`outbox.rollbackCycle` 已被清除；随后直接调用 `authorizeRollback(file)`。
- 实测：`authorizeRollback` 返回 `ok:true, action:'authorized'`，`riskScan.rollbackAuthorized:true`；随后裸 SQL `UPDATE outbox ...` 成功（attempts 0→1），旧版写入恢复。`authorizeRollback` 未检查活动 `rollbackCycle`、也未检查最近一次 prepare 的窗口校验是否通过，只检查当前风险阻塞项。
- 影响：操作员若在 `prepare` 报错后错误调用授权，或自动化忽略了非零退出码，会在停写违规已确认、周期已中止的情况下把库交给旧版。报告“装闸门后才发现的窗口写入会保持闸门武装未授权（fail-closed）”不成立（只是未自动授权，授权入口仍可打开）。
- 建议：`authorizeRollback` 要求存在已绑定、未中止的回退周期与最近一次 prepare 全量窗口校验通过的持久标记（或一次性 epoch）；prepare 中止周期时同时保持不可授权状态/记录阻止原因。

### B3 重新武装失败（IND-02）

- 复现路径：普通 pending → prepare/authorize → 注入 `BEFORE INSERT ON meta WHEN NEW.key='outbox.rollbackGate' RAISE(ABORT)` → 在 `reconcileRollback` 的 `now` 钩子篡改 `outbox.dayCount` 触发核对失败 → 进入恢复路径调用 `armRollbackGate`。
- 实测：`rec.ok:false`、`issues:['quota-continuous']`、`gateRestored:false`、`gateRestoreError` 含注入错误、`safeStop.failClosed:false`、`safeStop.gateArmed:false`、`cycleClosed:false`、周期保留；实测三条闸门触发器 0 条、`riskScan` gate 均 false、裸 SQL `UPDATE outbox` 成功（fail-open）。代码如实上报失败与 `safeStop.failClosed:false` 是正面点，但需要把此状态定义为需人工/主控介入的硬阻断并防止继续运行旧版；如可能，提供不依赖 meta 写入的旁路阻断/只读降级，或至少验收要求明确“重武装失败 ≠ fail-closed”。

### B4 归档无界增长（IND-06）

- 实测 8 周期：每个周期 `prepare` 新拍并成功（`reuse:false`），快照目录文件数 1→8 线性增长；每个归档文件均为完整 SQLite 快照（归档旧件 SHA 与周期内原快照一致），无 `.tmp-` 残留；一次停写中止周期后文件数再 +1，恢复成功再 +1。代码无删除/保留数量/容量上限；归档名带旧周期标识且冲突时 `-n`。正确性上未发现错误复用旧快照；问题是磁盘占用随周期无界增长，长期回退运维可能耗尽空间并影响后续快照/闸门写入。
- 建议：增加可配置的有界保留（如保留最近 N 份/按时间清理），清理失败需显式报告且不影响当前周期快照完整性。

### B5 版本痕迹窗口检测不符（IND-05）

- 在 `prepareRollback` 的快照后、迁移前（`now` 第二次调用）仅执行 `PRAGMA user_version=1`：返回 `ok:true`，`migration.stats.reopenedByOldCode:true`、warns 含“旧版代码打开过”，但 `stopWrite.window.postSettlementStateMatched/postGateStateMatched:true`，周期未中止、闸门武装。`readCanonicalState` 未包含 `user_version/schemaFloor/gate` 等版本/控制字段，故纯版本覆盖不进 diff。需修正报告表述或把版本/控制痕迹纳入窗口状态（若纳入需确保迁移后的期望值计算正确）。

## 3. 覆盖矩阵与其余语义核对

- **held/unknown/seen/额度**：IND-07 两轮真实旧版 C08，周期一隔离 1 条在途普通为 unknown（清正文保留 `dispatched_at`）、held 1 条；旧版只发合法 pending 1 条，seens 由 0→1、额度 1；周期二新增在途隔离 unknown、held 再加 1、旧版只发新 pending，seens=2、额度=2；日志 owner/group 计数连续；reconcile 的 held/unknown/seen/quota/journals/no-silent-loss 检查全真；迟到 `completeOutbox`/`failOutbox(uncertain)`/`markOutboxDispatched` 全返回 false 且 outbox/seen/额度逐字节不变；重复 `enqueueOutbox` 同 id 返回 duplicate 不复活已删/已发内容。R3-T11/T12/T13 另覆盖全状态矩阵、单事务回滚。
- **所有在途操作**：`settleInflightForHandover` 对 `sending/held`+`dispatched_at>0` 隔离，未发起 sending 退回 pending，已领取 held 释放租约保持 held，未领取 held/pending/failed 不动（R3-T12 通过；IND-07 实测普通在途/反思在途由 R3-L1 覆盖；R4-T9 多周期含 held/unknown）。未发起的 held 反思在旧版不可见（IND-09/IND-07）。
- **旧进程/停写/授权边界**：`checkWriteStop` 只证明瞬时无其他写事务（`provesProcessesStopped:false`），IND-09/R4-T3 验证空闲真实 C08 桥存在时 prepare 仍成功；本报告未把瞬时锁检查当停止证明。授权后同一旧桥可发；授权是持久标志，无法区分哪个旧进程（既有边界，未被 R4 改变）；未迁移旧库直接启动旧版仍无法阻止（R3-L2 通过，边界保留）。
- **中断恢复/重复**：IND-08 精确中间态重跑幂等；R4-T2/T4/T6/T7/T8/T9/T10/T11 与 R3-T6/T8 覆盖快照后、迁移/结算后、闸门武装后崩溃重跑、重复授权、重复解除、重复 reconcile；并发 R4-T10 三进程并发 prepare 收敛同快照（1 新发布 1 复用）、并发 authorize/reconcile 幂等、无 tmp；IND-07 重复 reconcile/二周期正常。
- **CI/S11/隐私/发行**：见 §1.2 表；S11 原文件仅应用 #47 hunk（65+/30−），未改 CI/扫描规则/阈值；固定候选 HEAD 与实现提交 CI 均 success（独立 API 回读 step 级通过）。本地 check-all 通过（3 skip 因未设参考源，单独设 `R3_C08_DIR` 时 R3-L1/L2 16/16 全跑通）。

## 4. 复现命令（隔离临时目录/只读参考源）

```bash
# 依赖：Node v22.23.4；固定旧版参考源另取 tarball 解压到任意只读目录（commit cc63507703268756d1e9bd59f92fba08698e53ba）
export R3_C08_DIR=/path/to/c08-cc635077
# 1) 候选 11 项新增探针
node --test --test-concurrency=1 --test-reporter=spec test/acceptance/r4-h08-g3-r4-rollback/rollback-lifecycle.test.mjs
# 2) 原 R3 工具 10 项 + 存储防御 + 真实 C08 桥
node --test --test-concurrency=1 --test-reporter=spec \
  test/acceptance/r4-h08-g3-r3-rollback/tool-protocol.test.mjs \
  test/acceptance/r4-h08-g3-r3-rollback/store-defenses.test.mjs \
  test/acceptance/r4-h08-g3-r3-rollback/legacy-bridge.test.mjs
# 3) 独立验收 9 项（本报告新写，证据分支内）
node --test --test-concurrency=1 --test-reporter=spec test/acceptance/r4-vh08-g3-r4-independent-probes.test.mjs
# 4) S11 多时区
TZ=UTC0 node --test --test-name-pattern="S11 跨午夜静默窗口" test/s07-s11-s14-missing-counterexamples.test.mjs
TZ="GMT+8" node --test --test-name-pattern="S11 跨午夜静默窗口" test/s07-s11-s14-missing-counterexamples.test.mjs
# 5) 隐私/本地全门禁
node scripts/privacy-scan.mjs --json
node scripts/check-all.mjs
```

- 独立探针源码与全部脱敏日志：`test/acceptance/r4-vh08-g3-r4-independent-probes.test.mjs`、`docs/testing/evidence/r4-vh08-g3-r4/`（`independent/` 下为本次验收新证据；候选原有 `docs/testing/evidence/r4-h08-g3-r4/` 未改）。
- 环境自检：`Node v22.23.4`，Windows x64，默认时区 offset -480；全部数据库位于系统临时隔离目录，C08 参考源只读参与测试，未修改候选/基线树。

## 5. 证据文件清单（本证据分支新增）

- `docs/testing/R4_VH08_G3_R4_INDEPENDENT_ACCEPTANCE_20270102.md`（本报告）
- `test/acceptance/r4-vh08-g3-r4-independent-probes.test.mjs`（独立探针 IND-01～IND-09）
- `docs/testing/evidence/r4-vh08-g3-r4/independent/independent-probes.log`（9/9 PASS）
- `docs/testing/evidence/r4-vh08-g3-r4/independent/candidate-r4-probes.log`（11/11 PASS）
- `docs/testing/evidence/r4-vh08-g3-r4/independent/candidate-r3-rollback-probes.log`（16/16 PASS）
- `docs/testing/evidence/r4-vh08-g3-r4/independent/baseline-r4-probes-red.log`（1 pass / 10 fail）
- `docs/testing/evidence/r4-vh08-g3-r4/independent/prior-r3-independent-probes-on-candidate.log`（7/10；3 项行为变更说明）
- `docs/testing/evidence/r4-vh08-g3-r4/independent/candidate-privacy-scan.json`（独立运行 0 findings）
- `docs/testing/evidence/r4-vh08-g3-r4/independent/s11-timezone-matrix.log`（4 时区 PASS）
- `docs/testing/evidence/r4-vh08-g3-r4/independent/ci-head-run.json`、`ci-implementation-run.json`（GitHub API 回读）
- `docs/testing/evidence/r4-vh08-g3-r4/candidate-check-all-local.log`（本地 492/489/0/3，全部门禁通过）
