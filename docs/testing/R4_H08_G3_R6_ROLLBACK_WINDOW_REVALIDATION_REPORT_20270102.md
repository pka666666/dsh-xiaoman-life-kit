# R4-H08-G3-R6 回退协议收尾修复：N1 阻断修复与验证证据

**任务编号 / 会话名称**：R4-H08-G3-R6｜回退协议收尾修复
**开发分支**：`codex/r4-h08-g3-r6-rollback-20270102`（独立 Draft PR #90，base `codex/r4-h08-g3-r5-rollback-20270102`，即 PR #86 head 分支）
**固定开发基线**：PR #86 head `979a9dba91e36335ba4487a0904459fda197f0b2`
**独立退回报告**：`1841b25960de8e6786e94b0d937a5738a300bf7c`（R4-VH08-G3-R5 独立验收，裁定不通过，唯一阻断项 N1）
**实现提交**：`1b592a65bef98a6927ea4545bde62ce527ab147f`（N1 修复、测试与证据）
**范围**：仅修复独立报告 N1 阻断项——修改 `scripts/rollback-prepare.mjs`、修正 R5 探针中的无效退出码断言、新增 R6 探针；**保留原有事务、快照、回退周期与归档预算机制；未重新设计回退系统；未执行生产回退、未操作真实生产数据、未真实外发、未修改 management/status、未合并、未部署、未请求 reviewer、未发送邮件**。

## 0. 固定输入与复用

| 对象 | 固定 SHA / 值 |
|---|---|
| PR #86 head（开发基线） | `979a9dba91e36335ba4487a0904459fda197f0b2` |
| 独立退回报告（R4-VH08-G3-R5 独立验收） | `1841b25960de8e6786e94b0d937a5738a300bf7c` |
| 固定旧版 C08 参照 | `cc63507703268756d1e9bd59f92fba08698e53ba`（真实旧版桥，仅用于隔离探针，未真实外发） |
| 实现提交 / Windows CI | `1b592a65bef98a6927ea4545bde62ce527ab147f` / [Windows CI 运行](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53281821155)（success） |

复用既有 SQLite 事务（`BEGIN IMMEDIATE`）、`VACUUM INTO` 快照、BEFORE 触发器闸门、回退周期/快照绑定、归档预算与 `rollback-prepare.mjs` 的 `prepare / authorize / reconcile` 维护接口；**未新增启动器、依赖、后台进程或完整回退框架**。

## 1. 结论

独立退回报告 N1 的五个要求全部修复并以真实隔离 SQLite（WAL）+ 真实固定旧版 C08 桥复验：

| N1 要求 | 修复要点 | 复验探针 |
|---|---|---|
| 1. 无闸门保护窗口必须使旧 prepare 校验资格失效 | `reconcileRollback` 的窗口收紧事务内，在登记 `outbox.rollbackUnprotectedWindow` 的**同一事务**清除 `outbox.rollbackPrepared` 与 `outbox.rollbackSnapshot`；活动周期与原快照文件保留，响应新增 `preparedInvalidated:true` | R6-T1、T3、T5、IND-R5-03 |
| 2. 未重新完成完整 prepare 前禁止重新 authorize | `authorizeRollback` 在 `risk.unprotectedWindow` 为真时不再走入 `already-authorized` 快速路径，且 `bindingBlockers` 硬加入 `unprotected-window`；即使旧校验标记被篡改保留也拒绝 | R6-T1、T2、T3、T5、IND-R5-03 |
| 3. 不允许已授权状态 noop 绕过重新校验 | `prepareRollback` 仅在 `rollbackAuthorized && !unprotectedWindow` 时返回 `noop-already-authorized`；存在窗口标记时先在单一写事务收紧（清除旧标记/绑定、撤销授权为 0、恢复未授权闸门），再走完整快照/版本痕迹/迁移/结算/快照期望态核对 | R6-T2、T6、IND-R5-03 |
| 4. 恢复保护后旧版进程仍不得违规写入 | 收紧与重新 prepare 均在未授权闸门下执行；旧版（含已打开连接的固定 C08 桥）outbox 入队/发送被 SQLite 触发器以 `rollback-gate` 拒绝；旧版窗口内尝试改写额度 meta 会被快照期望态核对检出并中止周期，闸门保持武装未授权 | R6-T1、T4、T5、IND-R5-02/03 |
| 5. 完整重新校验成功后才允许合法恢复授权 | 窗口标记只在 `armRollbackGate({revalidated:true})` 的武装事务内、全部校验通过后随新 prepare 标记一起清除；此前 authorize 持续拒绝；清除后仍需显式 authorize | R6-T1、T2、T5、IND-R5-03/04 |

验证结果：基线 RED（独立 9 项 8 pass / 1 fail，仅 IND-R5-03 失败；新增 R6 探针行为级 1 pass / 5 fail，仅 R6-T4 既有保护回归通过）；候选 GREEN（独立 9 项 **9/9**、R5 收尾套件 **11/11**、R3/R4 回退套件 **27/27**、R6 新探针 **6/6**、隐私扫描 0 findings）；Windows CI（实现提交 `1b592a65`）全部步骤 **success**。

## 2. 修复内容（`scripts/rollback-prepare.mjs`）

### 2.1 无闸门窗口登记即失效旧 prepare 资格（`reconcileRollback`）

- `unprotectedAtEntry` 分支的收紧事务改为：写入窗口标记 `outbox.rollbackUnprotectedWindow='1'` → 清除 `outbox.rollbackPrepared` 与 `outbox.rollbackSnapshot` → `armGateOn` 恢复未授权闸门；全部在同一 `BEGIN IMMEDIATE ... COMMIT` 内原子提交。
- 任何一步失败整体回滚（旧标记/绑定与周期原样保留、闸门仍未恢复），既有错误路径继续如实报告 `failClosed:false`、`requiresManualStop:true`，不冒充恢复成功。
- 响应 `unprotectedWindow` 增加 `preparedInvalidated:true`；提示文案明确旧 prepare 资格已失效、必须完整重新校验并清除标记后才能重新授权或关闭周期。

### 2.2 authorize 对窗口标记硬阻断（`authorizeRollback`）

- 仅当 `rollbackAuthorized && !unprotectedWindow` 才返回 `already-authorized`，已授权且携带窗口标记的遗留/异常状态不能绕过校验。
- 校验事务内 `risk.unprotectedWindow` 为真时向 `bindingBlockers` 加入 `unprotected-window`（与 `prepare-verification-missing`、`snapshot-binding-missing` 等共同报告），抛 `phase:'authorize'`；重复调用始终拒绝且不改变未授权状态。

### 2.3 已授权 + 窗口标记时 prepare 不得 noop（`prepareRollback` / `tightenStaleAuthorizationForPrepare`）

- `noop-already-authorized` 条件收紧为 `initialRisk.rollbackAuthorized && !initialRisk.unprotectedWindow`。
- 存在窗口标记时，在新辅助函数 `tightenStaleAuthorizationForPrepare` 的单一写事务内：保留窗口标记、清除旧 prepare 标记/快照绑定、将授权标志置 0、调用 `armGateOn` 确认三条触发器有效并保持未授权武装。因此即使遗留状态原本已授权，重新校验全程旧版也写不进 outbox。
- 收紧事务失败时整体回滚并抛出 `phase:'gate'`：按收紧前是否已“武装未授权且触发器有效”如实给出 `failClosed` 与 `requiresManualStop`（遗留已授权态失败时为 `failClosed:false / requiresManualStop:true`），不进入快照/迁移、不交接执行权。
- 后续沿用原流程：停写探测 → 同周期复用/新拍快照（归档预算不变）→ 版本痕迹核对 → 迁移/结算 → 快照期望态核对 → `armRollbackGate({revalidated:true})` 在武装同一事务写入新 prepare 标记并清除窗口标记。**只有完整重新校验成功退出后才清除标记**；快照后状态漂移（包括窗口内旧版尝试改写额度 meta）仍会中止周期并保留武装未授权闸门。

### 2.4 既有机制保持不变

- 事务边界（收紧事务、核对事务、武装事务）、`VACUUM INTO` 快照与哈希绑定、回退周期与 `stale-cycle` 归档预算（默认 7 份 / 1 GiB）、`checkWriteStop` 仅瞬时写锁探测语义、B4 归档不删历史备份、B5 迁移前版本痕迹核对均未改动。

## 3. 测试与证据

证据目录：`docs/testing/evidence/r4-h08-g3-r6/`（脱敏 JSON，无本机绝对路径、真实账号或日志原文）。

| 证据 | 内容 | 结果 |
|---|---|---|
| `baseline-red.json` | 固定基线 `979a9dba` 上运行 R6 新探针与独立 R5 探针 | R6 **1 pass / 5 fail**（仅 R6-T4 既有保护回归通过）；独立 **8 pass / 1 fail**（IND-R5-03 阻断复现） |
| `candidate-green.json` | 候选上的 R6 新探针、独立 9 项、R5 11 项、R3/R4 27 项、隐私扫描 | R6 **6/6**；独立 **9/9**；R5 **11/11**；R3/R4 **27/27**；隐私扫描 **0 findings** |
| `candidate-check-all.json` | 本地 `node scripts/check-all.mjs` | 语法（213 文件）、补丁覆盖、隐私扫描、设计锁定全部通过；离线测试 509 项（507 pass / 1 fail / 1 skipped）——本机 1 个与改动无关的符号链接用例报 EBADF，同一用例在 Windows CI 通过 |
| `ci-windows.json` | Windows CI（`check-all (windows-latest)`，Node 24） | **success**：语法/补丁覆盖/隐私扫描/离线测试、补丁应用对照 overlay、AST 抽取校验与 AST 依赖图审计、依赖清单留档全部步骤成功；[运行链接](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53281821155) |

### 3.1 新增 R6 探针覆盖（`test/acceptance/r4-h08-g3-r6-rollback/rollback-window-revalidation.test.mjs`）

| 探针 | 覆盖点 |
|---|---|
| R6-T1 | 无闸门窗口后旧 prepare 校验标记/快照绑定同事务清除；重复 authorize（3 次）均以 `unprotected-window` 等拒绝；重复 reconcile（2 次）仍拒绝关闭；原快照哈希不变；旧版裸 SQL 写入被闸门拒绝；重复 prepare 合法；完整重新 prepare 成功后仍为武装未授权、旧版仍拒写；显式 authorize 后才可合法授权并关闭周期 |
| R6-T2 | 复现已授权 + 窗口标记的遗留态：prepare 不得返回 `noop-already-authorized`，必须先在迁移前收紧并拒绝旧版写入；完整重新校验成功后撤销旧授权（仍需显式 authorize），恢复后已授权 noop 语义保持不变 |
| R6-T3 | 真实 SQLite 事务失败：① reconcile 窗口登记收紧事务内阻塞清除旧校验标记 → 整体回滚、如实报告 `failClosed:false/requiresManualStop:true`、旧标记未部分删除，修复后重跑窗口登记成功；② 重新 prepare 武装事务内阻塞写新校验标记 → 窗口标记保留、校验标记不出现、闸门武装未授权且旧版写入被拒，修复后重试重新校验/授权/核对成功 |
| R6-T4 | 真实子进程强制结束：窗口登记后重新 prepare 在 `gate-armed` 暂停并被 `SIGKILL`（close 事件 `signal==='SIGKILL'`、`exitCode===null`）；库保持武装未授权、窗口标记已随完整校验同事务清除、新校验标记落库、旧版写入被拒，随后仅可经合法 authorize 与 reconcile 收尾 |
| R6-T6 | 遗留“已授权+窗口标记”态在重新 prepare 收紧事务失败时整体回滚并如实报告 `failClosed:false/requiresManualStop:true`；修复后重新 prepare 撤销旧授权、完整校验并走合法 authorize/reconcile |
| R6-T5 | 真实固定旧版 C08 桥（prepare 前打开、空闲保持连接）：窗口登记恢复未授权闸门后旧版入队/发送被 `rollback-gate` 拒绝；直接 authorize 拒绝；重新 prepare 检出旧版尝试改写的额度 meta 属协议外变化而中止旧周期，闸门仍武装未授权且旧版写入仍被拒；全新周期完整 prepare 成功后才可合法授权与关闭周期（旧版 seen/sent 均为 0） |

### 3.2 R5 探针无效退出码断言修正

- `startPausedChild` 原返回 `{...state}` 静态副本，`child.exitCode` 永远为 null，`assert.notEqual(child.exitCode, 0)` 恒真无效。
- 改为以 getter 实时暴露 `exitCode/signal/out/errOut/paused`；强制结束断言改为 close 事件实证 `assert.equal(child.signal,'SIGKILL')` 且 `assert.equal(child.exitCode,null)`，不再使用恒真断言。

### 3.3 复现命令（仓库根目录）

```bash
# 需要真实旧版桥时设置 R3_C08_DIR 指向 cc635077 的解包目录；未设置时 C08 相关探针跳过
node --test --test-concurrency=1 test/acceptance/r4-h08-g3-r6-rollback/rollback-window-revalidation.test.mjs
node --test --test-concurrency=1 test/acceptance/r4-h08-g3-r5-rollback/rollback-closeout.test.mjs
node --test --test-concurrency=1 test/acceptance/r4-h08-g3-r3-rollback/*.test.mjs test/acceptance/r4-h08-g3-r4-rollback/*.test.mjs
node --test --test-concurrency=1 test/acceptance/r4-vh08-g3-r5-independent-probes.test.mjs
node scripts/privacy-scan.mjs --json
node scripts/check-all.mjs
```

## 4. 剩余边界与未做事项

- **停写前置条件保持不变**：`checkWriteStop` 仍只证明瞬时写锁，不证明所有旧进程已停止；运维仍须先实际停止旧版/新版进程并留存外部证据。`prepare ok:true` 不代表安全停写证明。
- **存储故障边界**：窗口登记收紧事务、legacy 已授权态的重新 prepare 收紧事务或武装事务失败时，SQLite 只能整体回滚到失败前状态；工具如实返回 `failClosed/requiresManualStop`，不掩盖故障。若失败前是遗留已授权态，必须立即人工停止全部旧版待修复。
- **强制结束边界**：重新 prepare 在武装事务提交后、武装后状态复核完成前被结束，按既有 R5-T11/IND-R5-08 协议语义为“校验标记与闸门同事务落库的武装未授权”，允许后续 authorize；本任务未改变该既有协议。
- 未执行生产回退、未触碰生产数据、未真实 QQ 外发、未新增模型调用；全部验证在隔离临时目录的真实 SQLite（WAL）+ 合成文本上进行。
- 未修改 `management/status`；未合并、未部署、未添加 reviewer、未 @ 用户、未发送邮件。
