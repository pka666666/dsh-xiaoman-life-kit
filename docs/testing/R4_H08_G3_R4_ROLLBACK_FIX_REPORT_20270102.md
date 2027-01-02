# R4-H08-G3-R4 回退机制完善：修复报告与验证证据

**任务编号**：R4-H08-G3-R4｜回退机制完善
**开发分支**：`codex/r4-h08-g3-r4-rollback-20270102`（单独 Draft PR #81，base `codex/r4-h08-g3-r3-rollback-20270101`）
**实现提交**：`93c369c2c1a85b617d0f32182d85e5e85800ca8e`
**报告提交**：本报告与脱敏证据所在提交（PR #81 当前 head；最终完整 SHA 通过远端回读确认并写入交付回执）
**范围**：仅修复回退准备工具、隔离 SQLite 探针与既有 S11 测试 hunk 适配；**未操作生产数据、未真实外发、未修改 management/status、未新增启动器或完整回退框架、未合并、未部署、未重复评论/请求 reviewer/发送邮件**。

## 0. 固定输入与复用

| 对象 | 固定 SHA / 值 |
|---|---|
| PR #73 开发基线 | `6069ccd55caf042d623d50267e29c4d1f8ed6df4` |
| 独立验收报告（R3） | `7e15e1b6617f9050e6f759f6d29b804ddbfbef9c`（`docs/testing/R4_VH08_G3_R3_INDEPENDENT_ACCEPTANCE_20270101.md`） |
| 已独立 PASS 的 S11 修复 PR #47 | `28baedc29dfd3abae94647c1df53ab135b702717`（仅 `test/s07-s11-s14-missing-counterexamples.test.mjs`，65+/30-） |
| 已批准回退方案 | `7a742768ba28e635a7aca99e9b0467d1d28ba043`（`docs/testing/R4_H08_G3_R3P_ROLLBACK_SAFETY_20261231.md`） |
| 固定旧版 C08 参照 | `cc63507703268756d1e9bd59f92fba08698e53ba`（仅作为既有边界/语义参照，未在本次新增真实外发） |

复用既有 `scripts/rollback-prepare.mjs`、`overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs` 的 v3 存储 API、SQLite 事务/触发器闸门与既有 R3 测试框架；未新增启动器、依赖或完整回退框架。`overlay/` 与发行补丁未改动。

## 1. 结论

1. **修复 VP-08（原 VP-07）跨回退周期复用旧快照**：快照与回退周期绑定（`meta` 的 `outbox.rollbackCycle` + 快照内嵌同一周期标识）。同一周期崩溃/中断重试复用原始快照；新周期必须重新拍摄当前库状态，旧周期快照改名归档（内容与 SHA 保持不变），不再静默把旧快照当成本次迁移前备份。
2. **修复停写边界（原 VP-07 / 独立验收 §1.3 第 2 项）**：`checkWriteStop` 返回对象显式声明 `provesProcessesStopped:false`、`scope:'instantaneous-write-lock-check'` 与限制说明，不冒充“所有旧进程已停止”；`prepareRollback` 增加停写前逻辑状态指纹与快照比对、快照期望变换与结算后/装闸门后实际状态比对，发现停写窗口内协议外写入（新增/删除/改写 outbox、seen、额度、日志或旧版覆盖版本痕迹）即抛 `phase:'stop-write'`、中止当前周期、不装闸门、不授权；装闸门后才发现的窗口写入会保持闸门武装未授权（fail-closed）。
3. **修复再升级失败停留（独立验收 §1.3 第 3 项）**：`reconcileRollback` 解除闸门后，重开失败、`now` 异常、核对不一致或关闭周期失败都会自动 `armRollbackGate` 重新武装**未授权**闸门（fail-closed），保留回退周期与原快照，并在异常 `details`/返回对象中如实报告 `gateRestored`、`gateRestoreError`、`safeStop`；仅在全部连续性检查通过后才关闭周期。
4. **保持 held / unknown / 在途语义**：迁移保留 held；已发起 sending/held 隔离为 `failed/outcome-unknown`（清正文、保留 `dispatched_at`、不写 seen、不占额度）；未发起 sending 安全退回待发；额度、seen（含旧版 legacy）、owner/group 日志连续；旧版 C08 仍看不到 held/unknown。
5. **并发与重复执行**：为并发打开 v3 存储增加有界 `SQLITE_BUSY/LOCKED` 退避重试；同一目录多进程并发 `prepare` 收敛到同一快照与同一周期（一发布一复用），并发 `authorize`/`reconcile` 幂等收敛，无临时文件残留。
6. **S11 与隐私格式**：仅适配已独立验收 #47 的 S11 测试文件 hunk（文件 blob `9f9ce3a`→`9c39e99`），未改产品代码或 CI 门禁；修复 R3 报告中裸数字与数字链接文本 3 处 `numeric-qq-in-docs`（Actions 数字仅保留在精确 URL 路径内），未修改 `scripts/privacy-scan.mjs` 或 CI 配置。
7. **验证结果**：基线 RED（新 11 项探针 **1 pass / 10 fail**，其中 T2 为既有同周期复用回归保护；基线 R3 工具探针 10/10 仍通过；基线隐私扫描 3 处失败）；候选 GREEN（新探针 **11/11**、R3 工具探针 **10/10**、UTC 时区下 S11 用例通过、隐私扫描 **0 findings**、本地门禁 1–3 与设计锁定通过）；**Windows CI（实现提交 `93c369c`）全部步骤 success**。

## 2. 修复内容

### 2.1 回退周期与快照绑定（`scripts/rollback-prepare.mjs`）

- 新增 `ROLLBACK_CYCLE_KEY = 'outbox.rollbackCycle'` 与周期 id 生成；`ensureRollbackCycle` 在单一写事务内读取/创建周期，串行化并发首次绑定。
- `snapshotDatabase` 流程：绑定/读取当前周期 → `VACUUM INTO` 临时文件 → `integrity_check` 与内嵌周期标识校验 → 同目录硬链接原子发布（EEXIST 时校验既有快照并复用，不覆盖并发发布者）→ 返回真实文件 SHA/字节/版本/周期。
- 既有快照仅当完整且内嵌周期等于当前周期才复用（同周期崩溃/中断重试保留原始快照字节）；属于旧周期则通过 `archiveStaleSnapshot` 改名为 `<stem>.stale-cycle-<oldCycle>[-n].sqlite` 归档后新拍；损坏或非法既有快照仍 fail-closed 且不覆盖。
- `reconcileRollback` 成功关闭周期（`clearRollbackCycle`）；任何失败或停止写窗口中止（`abortRollbackCycle`）解除周期绑定，但保留快照文件供审计；下一周期归档旧件并新拍当前状态。
- `riskScan` 增加只读 `rollbackCycle` 字段；不改变旧版对未知 meta 键的无感兼容。

### 2.2 停写过程与边界（`checkWriteStop` / `prepareRollback`）

- `checkWriteStop` 仍通过 `BEGIN IMMEDIATE` 瞬时探测其他写事务；成功返回增加：
  `mechanism:'sqlite-begin-immediate-rollback-probe'`、`scope:'instantaneous-write-lock-check'`、`provesProcessesStopped:false`、`provesNewActionsStopped:false`、`limitation` 文本。
- `prepareRollback` 在停写探测前读取逻辑状态指纹（outbox 投影、outbox_seen、outbox 额度四键、owner/group 日志指纹），新拍快照后比对快照前指纹（`stage:'before-snapshot'`）。
- 计算“快照按已批准协议迁移+结算后应有的最终逻辑状态”（`expectedSettledState`：v1/v2 sending 隔离、pending 带依据反思转 held、已发起 sending/held 隔离清正文、未发起 sending 退回 pending，忽略租约/错误文案等易变字段），并在结算后与武装闸门后与当前实际逻辑状态比对（`stage:'after-settlement'` / `stage:'after-gate'`）。
- 任一比对发现差异：`abortRollbackCycle` 清除当前周期绑定，抛出 `RollbackError('stop-write', …, details:{stage,differences,snapshot,cycleAborted,...})`；结算后检测不装闸门不授权；装闸门后检测保留已武装未授权闸门（fail-closed）并中止周期。修复后重试进入新周期按当前状态成功。
- 成功返回新增 `cycle:{id,snapshotBound:true}` 与 `stopWrite:{lockCheck,window:{preSnapshotStateMatched,postSettlementStateMatched,postGateStateMatched},provesProcessesStopped:false,scope,limitation}`。
- 明确保留边界：瞬时写锁探测与窗口指纹只能发现**可观察到的写入**，无法发现空闲且未写入的旧进程或探测之后、最终读取之后发生的写入；运维仍必须先停止全部旧进程/新动作并留存外部证据。

### 2.3 再升级失败安全停留（`reconcileRollback`）

- 解除闸门（DROP 触发器 + 删除 gate/authorized meta 键）后，以下任一失败均自动调用 `armRollbackGate` 恢复**未授权**闸门（`gate=1`、`authorized=0`，保留/重建三条 outbox 触发器）：
  - `now` 抛错或非法；
  - 解除闸门后 v3 重开/迁移失败；
  - 一致性检查 issues 非空或核对过程异常；
  - 关闭周期失败。
- 失败时保留 `outbox.rollbackCycle` 与迁移前原快照；`riskScan` 显示闸门武装且未授权，旧版 SQL 写入被 `rollback-gate` 拒绝；异常 `details` 含 `gateRestored`、`gateRestoreError`、`riskAfterRestore`、`cyclePreserved:true`、`snapshotPreserved:true`；`ok:false` 返回含 `gateRestored`、`cycleClosed:false`、`safeStop` 与恢复后的 `risk`。
- 仅当 10 项连续性检查全部通过且周期成功关闭，才返回 `ok:true`、`gateRestored:false`、`cycleClosed:true`、`safeStop.failClosed:false`；重复调用仍幂等返回 `already-reconciled`。

### 2.4 并发打开 v3 存储

- `openStoreWithRetry` 仅对明确的 `SQLITE_BUSY/LOCKED`（含 `database is locked`）做有界退避重试（最多 40 次、15–120ms 退避）；其他错误立即抛出且不吞掉，迁移/结算仍由 SQLite 事务、`busy_timeout` 与幂等 DDL 保证最终一致。`migrateDatabase`、`settleInflightDatabase`、`prepareRollback` 与 `reconcileRollback` 共用该入口。

### 2.5 S11 测试适配与 R3 报告隐私格式

- `test/s07-s11-s14-missing-counterexamples.test.mjs` 仅取自 PR #47 `28baedc29dfd3abae94647c1df53ab135b702717` 的单文件 hunk（65 insertions / 30 deletions），本地 blob 核对为 `9f9ce3a`→`9c39e99`；未改产品代码、未改 CI 配置或隐私扫描规则。
- `docs/testing/R4_H08_G3_R3_ROLLBACK_IMPLEMENTATION_20270101.md` 第 19/140 行的裸 Actions run 数字与数字链接文本改为非数字链接文本（URL 路径不变），修复基线 3 处 `numeric-qq-in-docs`；未降低门禁或新增豁免。

## 3. 验证证据

证据目录：`docs/testing/evidence/r4-h08-g3-r4/`（全部为脱敏合成数据，无本机绝对路径/真实账号）。

| 证据 | 内容 | 结果 |
|---|---|---|
| `baseline-red.json` | 固定基线 `6069ccd` 上运行新增 R4 探针、既有 R3 工具探针与隐私扫描 | 新探针 **1 pass / 10 fail**（仅 T2 既有同周期复用回归保护通过）；R3 工具探针 **10/10 pass**；隐私扫描 **3 findings**（`numeric-qq-in-docs`，基线 R3 报告第 19/140 行） |
| `candidate-green.json` | 实现提交 `93c369c` 上运行新增 R4 探针、R3 工具探针、UTC 时区 S11 与隐私扫描 | R4 **11/11 pass**；R3 **10/10 pass**；S11 UTC **pass**；隐私扫描 **ok / 0 findings** |
| `candidate-check-all.json` | 本地 `node scripts/check-all.mjs` | 语法检查（209 文件）、`verify-patch-coverage`、隐私扫描、设计锁定全部通过；离线测试 **488 pass / 1 fail / 3 skipped**，唯一失败为既有 Windows 本地符号链接 `EBADF` 用例（与 R3 基线同一本机环境限制，CI 通过） |
| `ci-windows.json` | 实现提交 `93c369c` 的 Windows CI（`check-all (windows-latest)`，Node 24） | **success**：语法/补丁覆盖/隐私扫描/离线测试、补丁应用对照 overlay、AST 审计全部步骤成功；[Windows CI 运行](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53252077441) |
| `baseline-privacy-scan.json` / `candidate-privacy-scan.json` | 基线（数字脱敏）与候选隐私扫描 | 基线 3 处 → 候选 0 findings |

### 3.1 新增探针覆盖（`test/acceptance/r4-h08-g3-r4-rollback/rollback-lifecycle.test.mjs`）

| 探针 | 覆盖点 |
|---|---|
| R4-T1 | 快照按周期绑定；同周期重复调用复用原快照；reconcile 关闭周期后新周期必须新拍当前状态并归档旧快照（旧件哈希不变、归档名带旧周期） |
| R4-T2 | 同周期崩溃中断重试保留原始快照：快照后崩溃、结算/闸门武装未授权后重跑均复用原 SHA 与原始 v3 状态 |
| R4-T3 | `checkWriteStop` 显式声明只证明瞬时写锁（`provesProcessesStopped:false`）；空闲连接存在时 prepare 成功但如实保留边界；持写事务仍拒绝 |
| R4-T4 | 停写窗口快照后新写入：prepare 拒绝且不装闸门/不授权、中止周期；停写恢复后新周期按当前状态成功 |
| R4-T5 | 停写窗口旧版窗口内外发：seen/额度/出队变化被识别、旧版痕迹告警、拒绝装闸门；重试新周期保留额度/seen 且不伪造 |
| R4-T6 | 停写窗口（停写探测与快照之间）：meta 触发器注入写入被快照前指纹比对发现并中止 |
| R4-T7 | 再升级重开失败：自动恢复未授权闸门 fail-closed、保留周期与原快照、旧版 SQL 被拒；移除故障后 reconcile 完成并隔离 unknown |
| R4-T8 | 再升级核对不一致（`ok:false`）：重新武装未授权闸门、保留周期/快照、拒绝旧版写入；复核通过后关闭周期 |
| R4-T9 | 多周期完整生命周期（v2→v3→旧版→再升级→周期二→周期三）：held/unknown/在途语义保持，旧版只看到安全 pending，周期快照互不混淆且旧件归档 |
| R4-T10 | 真实子进程并发与重复执行：并发 prepare 收敛为同一快照（恰好一次发布、一次复用）、并发 authorize/reconcile 幂等、无临时文件残留、下一周期新拍 |
| R4-T11 | 停写窗口（装闸门后）：meta 触发器改动额度被装闸门后比对发现，闸门保持武装未授权、周期中止；修复后新周期成功 |

### 3.2 复现命令（仓库根目录）

```bash
node --test --test-reporter=spec test/acceptance/r4-h08-g3-r4-rollback/rollback-lifecycle.test.mjs
node --test --test-reporter=spec test/acceptance/r4-h08-g3-r4-rollback/rollback-lifecycle.test.mjs test/acceptance/r4-h08-g3-r3-rollback/tool-protocol.test.mjs
TZ=UTC node --test --test-name-pattern="S11 跨午夜静默窗口" test/s07-s11-s14-missing-counterexamples.test.mjs
node scripts/privacy-scan.mjs --json
node scripts/check-all.mjs
```

## 4. 剩余边界与未做事项

- 未执行生产回退、未触碰生产数据、未真实 QQ 外发、未新增模型调用；全部验证在隔离临时目录真实 SQLite（WAL）+ 合成文本上进行（L0）。
- 停写检查仍是“瞬时探测 + 窗口可观察写入检测”，不证明空闲旧进程已停止；运维前置条件（关闭全部新旧进程/停止新动作并留存进程/服务证据）保持不变。`prepare ok:true` 不得被表述为安全停写证明。
- 从未运行过 v3/闸门的旧库直接启动旧版 C08 无法由新版代码阻止（R3 已披露边界，本次未改变）；跨版本内容级去重审计、正式分享新鲜期/重试策略仍留待所有者裁定。
- 未修改 `management/status`、未改动 `overlay/`、`patches/`、`scripts/privacy-scan.mjs`、`.github/workflows/ci.yml`；未合并、未部署、未添加 reviewer、未 @ 用户、未重复评论或发送邮件。
- 本报告提交仅新增报告与脱敏证据（不改代码/测试）；Windows CI 证据绑定实现提交 `93c369c2c1a85b617d0f32182d85e5e85800ca8e`。
