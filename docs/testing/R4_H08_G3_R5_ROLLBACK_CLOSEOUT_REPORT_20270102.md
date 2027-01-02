# R4-H08-G3-R5 回退协议收尾：修复报告与验证证据

**任务编号**：R4-H08-G3-R5｜回退协议收尾
**开发分支**：`codex/r4-h08-g3-r5-rollback-20270102`（独立 Draft PR #86，base `codex/r4-h08-g3-r4-rollback-20270102`，即 PR #81 head 分支）
**固定基线**：PR #81 head `32d4b02c81aa16b8ec99c9c21ff08af7e8bd60f9`
**独立退回报告**：`310f2e68b9ec0617fec50da51ca092bdbbdac5e0`（R4-VH08-G3-R4 独立验收，裁定不通过）
**实现提交**：`3c325b8d03e11c6cffaa6b6fbbff8803f3e87fa6`（产品代码、测试、报告与本目录证据）
**范围**：仅修改回退准备工具 `scripts/rollback-prepare.mjs`、适配既有 R3/R4 探针中有意变更的两处断言，并新增 R5 探针；**未操作生产数据、未真实外发、未修改 management/status、未改动 `overlay/`、`patches/`、`scripts/privacy-scan.mjs`、`.github/workflows/ci.yml`、未合并、未部署、未重复评论/请求 reviewer/发送邮件**。

## 0. 固定输入与复用

| 对象 | 固定 SHA / 值 |
|---|---|
| PR #81 head（开发基线） | `32d4b02c81aa16b8ec99c9c21ff08af7e8bd60f9` |
| 独立退回报告（R4-VH08-G3-R4，裁定不通过） | `310f2e68b9ec0617fec50da51ca092bdbbdac5e0` |
| 已批准回退方案 | `7a742768ba28e635a7aca99e9b0467d1d28ba043` |
| 固定旧版 C08 参照 | `cc63507703268756d1e9bd59f92fba08698e53ba`（真实旧版桥，仅用于隔离探针，未真实外发） |

复用既有 SQLite 事务（`BEGIN IMMEDIATE`）、`VACUUM INTO` 快照、BEFORE 触发器闸门与 `rollback-prepare.mjs` 的 `scan / prepare / authorize / reconcile` 维护接口；**未新增启动器、依赖、后台进程或完整回退框架**。

## 1. 结论

针对独立退回报告列出的五项阻断（B1–B5），全部完成修复并以真实隔离 SQLite 与固定旧版桥复验：

| 阻断 | 修复要点 | 复验探针 |
|---|---|---|
| **B1** 闸门解除后进程崩溃 → fail-open | 解除闸门、v3 重开迁移与全部连续性核对合并进**单一未提交写事务**，通过才 `COMMIT`；失败或强制结束进程时整体回滚到「闸门武装且未授权」 | R5-T1、T2、T3、T10 |
| **B2** 已中止回退周期仍可授权 | 授权绑定**当前活动周期 + 有效快照 + prepare 校验标记 + 当前状态等于快照期望结算状态**，任一不满足即拒绝；异常中止时同事务清除全部周期键 | R5-T6、T11 |
| **B3** 重新武装闸门失败后无保护 | 核对事务内失败**不再依赖“事后重新武装”**：闸门解除本身未提交，回滚即恢复保护；核对前先以独立“收紧事务”撤销授权，该事务失败时如实报告 `failClosed:false` 与 `requiresManualStop:true` | R5-T5 |
| **B4** 快照归档无界增长 | 归档预算（默认最多 7 份、合计 1 GiB，CLI 可调）；超出即拒绝新周期（`phase:'snapshot-budget'`），不绑定新周期、**不删除任何历史备份** | R5-T7 |
| **B5** 旧版覆盖版本痕迹未检测 | prepare 在快照后、迁移前比较当前控制字段与快照记录，发现低于快照的 `user_version`/`schemaFloor` 即在 `before-migration` 阶段中止，痕迹不被迁移掩盖 | R5-T8、R4-T5（更新） |

验证结果：基线 RED（新 11 项探针行为级 **1 pass / 10 fail**，仅 R5-T9 回归保护通过）；候选 GREEN（新探针 **11/11**、R3/R4 回退套件 **27/27**、UTC 时区 S11 通过、隐私扫描 **0 findings**、`check-all` 全部门禁通过且离线测试 **502 pass / 0 fail / 1 skipped**、补丁比对与 AST 审计通过）；Windows CI（实现提交 `3c325b8d`，Windows `check-all (windows-latest)`）全部步骤 success，见 §3。

## 2. 修复内容

### 2.1 B1：全程不脱保护的核对事务（`reconcileRollback`）

`reconcileRollback` 重写为三段：

1. **只读采集**：读取连续性基线（held、unknown、seen、额度、日志、outbox id、闸门与周期状态）。从未迁移且无闸门的库拒绝核对。
2. **收紧事务**（独立 `BEGIN IMMEDIATE`，立即提交）：若库处于“周期活动但闸门缺失”，登记 `outbox.rollbackUnprotectedWindow` 标记并在**同一事务**恢复未授权闸门；否则把已授权闸门撤销为未授权。提交后库必然处于「闸门武装且未授权」。
3. **核对事务**（单一 `BEGIN IMMEDIATE`）：解除闸门 → 镜像 v3 重开（旧版遗留 `sending` 隔离为 `outcome-unknown`、`schemaFloor/user_version` 恢复、过期租约恢复）→ 全部连续性核对 → 通过则**同事务**关闭周期并 `COMMIT`；任一核对失败则 `ROLLBACK`。

关键性质：

- 解除闸门与关闭周期**原子**：只有全部核对通过并提交，闸门才真正消失。
- 核对事务内任何异常或**强制结束进程**：未提交的解除被整体丢弃，库回到收紧事务提交后的「武装未授权」状态；旧版写入被触发器以 `rollback-gate` 拒绝。未提交的隔离同样被丢弃，重跑核对可完成隔离。
- 核对事务内的 v3 重开通过 `applyV3ReopenOn` 在同一连接上执行与 `openQqDurableStore` 打开写入等价的四条语句（R5-T9 以真实 store 逐字段对照），不再为“重开”另开一个会短暂失去闸门保护的连接。
- 阶段观察钩子 `onStage`（`entry → tightened → released-uncommitted → reopened-uncommitted → checks-done`，prepare 另有 `gate-armed`）：只观察、不改变协议，异常被吞且不影响流程；用于运维观测与“在事务内强制结束进程”的验证。

### 2.2 B2：授权绑定活动周期、有效快照与 prepare 状态（`authorizeRollback` / `armRollbackGate`）

- `armRollbackGate` 在武装闸门的**同一事务**写入 `outbox.rollbackPrepared`（周期、快照 `{sha256, cycleId}`）。
- `authorizeRollback` 在要求闸门武装且结构有效、风险扫描无阻塞项之外，增加绑定校验，拒绝码：`no-active-rollback-cycle`、`prepare-verification-missing`、`prepare-verification-cycle-mismatch`、`snapshot-binding-missing`、`snapshot-invalid`、`snapshot-cycle-mismatch`、`snapshot-changed`、`prepared-state-drift`（当前逻辑状态 ≠ 快照期望结算状态）。
- 快照绑定由 `snapshotDatabase` 登记到 `outbox.rollbackSnapshot`；`riskScan` 输出 `rollbackPrepared.snapshotBound`，**不含本机路径**。
- 任何异常中止在**同一事务**清除周期键、prepare 标记与快照绑定；旧授权不可复用。prepare 在武装后崩溃仍可授权（标记已与闸门同事务落库），武装前崩溃则不可授权。
- `releaseRollbackGate` 注释明确：回退周期活动期间调用会形成无闸门窗口，之后的 reconcile 会拒绝关闭周期。

### 2.3 B3：无闸门窗口与收紧失败的如实报告

- 周期活动但闸门缺失（例如手动解除闸门或旧版核对工具穿源遗留）时，reconcile 不再静默通过：返回 `ok:false`、`action:'unprotected-window'`，`issues` 含 `unprotected-window-detected`，`safeStop.requiresFreshPrepare:true`；闸门已在收紧事务恢复为武装未授权，重复 reconcile 仍拒绝；重新 prepare（同周期新拍快照）清除标记后才能关闭周期。
- **技术限制（如实声明）**：若**收紧事务本身**因存储故障失败，工具无法恢复或撤销闸门，抛出的异常明确给出 `failClosed:false`、`requiresManualStop:true`，并要求运维立即实际停止全部旧版进程、不得启动旧版，排除故障后重跑。工具不以 try/catch 冒充崩溃安全。
- 核对事务开始前被结束（授权尚未撤销）的边界：库保持核对前的已授权状态，这一状态只能由**运维停写前置条件**约束（见 §4）。

### 2.4 B4：快照归档预算（`ROLLBACK_SNAPSHOT_BUDGET`）

- 默认 `{ maxArchives: 7, maxArchiveBytes: 1 GiB }`，CLI 可用 `--snapshot-max-archives` / `--snapshot-max-archive-bytes` 调整（必须为正整数）。
- 新周期拍摄前统计已有 `.stale-cycle-*` 归档；超出任一预算即抛 `phase:'snapshot-budget'`，不绑定新周期、**不删除任何历史备份**；提高预算后可继续。

### 2.5 B5：迁移前版本痕迹核对（`prepareRollback`）

- `readCanonicalState` 新增 `control { userVersion, schemaFloor }`。
- prepare 在快照之后、迁移之前执行 `legacyVersionOverwrite(snapshot, live)`：当前值低于快照记录即判定旧版已在停写窗口内打开过库，抛 `phase:'stop-write'`、`stage:'before-migration'`（`differences.controlChanged`），中止周期、不迁移、不装闸门、不授权；旧版覆盖的 `user_version` 保持可见，不被迁移恢复为 v3 所掩盖。
- 快照之前已存在的旧痕迹不计入本窗口。

### 2.6 既有探针的有意变更

- **R3-T6 尾段**：手动解除闸门后 reconcile 现返回 `ok:false / action:'unprotected-window'`，闸门恢复武装未授权并登记标记；重新 prepare 并授权后 reconcile 通过（`droppedTriggers` 3、`gate.committed:true`）。
- **R4-T5**：旧版 `user_version=1` 改在 `before-migration` 阶段被检出，中止发生在迁移前，痕迹保持可见且无迁移告警；新周期快照 `uv=1` 并由迁移恢复为 3 且告警。
- 两处均在测试内注释说明属于协议变更，未删除任何既有断言的保护意图。

## 3. 验证证据

证据目录：`docs/testing/evidence/r4-h08-g3-r5/`（全部为脱敏汇总，无本机绝对路径、真实账号或日志原文）。

| 证据 | 内容 | 结果 |
|---|---|---|
| `baseline-red.json` | 固定基线 `32d4b02` 上运行新 R5 探针 | 直接运行在模块加载阶段失败（基线缺少新增导出）；常量等价替换后的行为级结果 **1 pass / 10 fail**（仅 R5-T9 回归保护通过） |
| `candidate-green.json` | 候选上的新探针、R3/R4 回退套件、UTC 时区 S11、隐私扫描 | R5 **11/11**；R3+R4 **27/27**；S11 UTC **pass**；隐私扫描 **0 findings** |
| `candidate-check-all.json` | 本地 `node scripts/check-all.mjs` | 语法（211 文件）、补丁覆盖、隐私扫描、设计锁定全部通过；离线测试 **502 pass / 0 fail / 1 skipped**（跳过项为既有 R2P-D1，需 `R2P_BASELINE_DIR`，与本任务无关） |
| `candidate-ci-steps.json` | 本地复现 CI 其余步骤 | 补丁比对、AST 解析器安装与抽取校验、AST 依赖图审计全部通过 |
| `ci-windows.json` | Windows CI（`check-all (windows-latest)`，Node 24） | **success**：语法/补丁覆盖/隐私扫描/离线测试、补丁应用对照 overlay、AST 抽取校验与 AST 依赖图审计全部步骤成功；[Windows CI 运行](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53266394224) |
| `candidate-privacy-scan.json` | 候选隐私扫描原始输出 | `ok:true`、297 个文件、0 findings |

**关于基线 RED 的说明**：B1 的 fail-open 已由独立退回报告检出并裁定；本探针在基线上的 RED 表现为“基线没有可被中断验证的未提交保护窗口与对应字段”（子进程无法在核对事务内暂停，reconcile 直接完成），并非在本探针中再次复现 fail-open。R5-T9 在基线上通过属预期（它保护的是与基线一致的 v3 重开语义）。

### 3.1 新增探针覆盖（`test/acceptance/r4-h08-g3-r5-rollback/rollback-closeout.test.mjs`）

| 探针 | 覆盖点 |
|---|---|
| R5-T1 | B1：在“解除闸门未提交后 / 迁移未提交后 / 核对完成未提交前”三个阶段各强制结束子进程；库始终为武装未授权，无已提交的无闸门状态 |
| R5-T2 | B1：收紧事务已提交、尚未解除闸门时强制结束；库为武装未授权，旧版写入被拒 |
| R5-T3 | B1：旧版运行后在核对事务内被结束；未提交的隔离被丢弃，闸门保护旧版，重跑核对完成隔离 |
| R5-T4 | 边界：收紧事务提交之前被结束，库保持核对前的已授权状态（由运维停写前置条件约束） |
| R5-T5 | B3：核对事务内失败（两种注入）整体回滚，闸门从未失去保护；收紧事务失败如实报告 `failClosed:false` 与 `requiresManualStop` |
| R5-T6 | B2：中止周期 / 标记周期不符 / 标记缺失 / 快照哈希改变 / 快照被移动 / 快照被改写 / 状态漂移均拒绝授权；仅绑定有效快照的活动周期可授权；重复授权幂等 |
| R5-T7 | B4：超出数量或字节预算即拒绝新周期，不绑定新周期、不删除历史备份；提高预算后可继续 |
| R5-T8 | B5：快照后旧版仅覆盖 `user_version`（无其他写入）→ 迁移前检出并中止，痕迹不被迁移掩盖 |
| R5-T9 | 核对事务内 v3 重开与真实 `openQqDurableStore` 打开逐字段等价（旧版遗留 sending / 过期租约 / 已发出记录） |
| R5-T10 | 真实固定旧版 C08 桥：核对事务被强制结束后旧版写入仍被闸门拒绝，重跑核对通过 |
| R5-T11 | B2：prepare 在武装后崩溃仍可授权（标记与闸门同事务写入）；武装前崩溃不可授权 |

### 3.2 复现命令（仓库根目录）

```bash
# 需要真实旧版桥时设置 R3_C08_DIR 指向 cc635077 的解包目录；未设置时 R5-T10 跳过
node --test --test-concurrency=1 test/acceptance/r4-h08-g3-r5-rollback/rollback-closeout.test.mjs
node --test --test-concurrency=1 test/acceptance/r4-h08-g3-r3-rollback/*.test.mjs test/acceptance/r4-h08-g3-r4-rollback/*.test.mjs
TZ=UTC node --test --test-name-pattern="S11 跨午夜静默窗口" test/s07-s11-s14-missing-counterexamples.test.mjs
node scripts/privacy-scan.mjs --json
node scripts/check-all.mjs
node scripts/verify-patch-apply.mjs
```

## 4. 剩余边界与未做事项

- **停写前置条件保持不变**：`checkWriteStop` 仍只是瞬时写锁探测，不证明所有旧进程已停止；运维仍必须先停止全部新旧进程/新动作并留存外部证据。`prepare ok:true` 不得被表述为安全停写证明。
- **核对期间不得启动旧版或新版**：核对事务持有写锁期间，新版 `openQqDurableStore` 与旧版 C08 的写入会被 `SQLITE_BUSY` 或闸门拒绝；但这是数据库层的被动保护，不是进程隔离。
- **收紧事务失败时的限制**：该阶段无法由工具保证闸门状态，只能如实报告 `failClosed:false` 并要求运维实际停旧版；这是 SQLite 事务边界之外的固有限制，不是实现缺口被掩盖。
- **收紧事务提交之前被结束**：库保持核对前的已授权状态（R5-T4），同样依赖运维停写前置条件。
- 未执行生产回退、未触碰生产数据、未真实 QQ 外发、未新增模型调用；全部验证在隔离临时目录的真实 SQLite（WAL）+ 合成文本上进行。
- 未修改 `management/status`；未合并、未部署、未添加 reviewer、未 @ 用户、未重复评论或发送邮件。
