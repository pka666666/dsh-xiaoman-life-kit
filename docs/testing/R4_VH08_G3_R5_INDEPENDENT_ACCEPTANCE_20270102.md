# R4-VH08-G3-R5 安全回退协议独立验收报告（2027-01-02）

- **任务编号**：R4-VH08-G3-R5
- **会话名称**：R4-VH08-G3-R5｜安全回退协议验收
- **报告交付**：独立证据分支 `acceptance/r4-vh08-g3-r5-evidence-20270102`，父提交为固定候选 `979a9dba91e36335ba4487a0904459fda197f0b2`；仅新增本报告、独立探针与脱敏证据，未改候选代码/测试/CI/设计锁定/management/status。
- **固定验收对象**：
  - PR #86 候选 HEAD：`979a9dba91e36335ba4487a0904459fda197f0b2`
  - 实现提交：`3c325b8d03e11c6cffaa6b6fbbff8803f3e87fa6`
  - 开发基线（PR #81 head）：`32d4b02c81aa16b8ec99c9c21ff08af7e8bd60f9`
  - 上轮独立退回报告（R4-VH08-G3-R4，不通过）：`310f2e68b9ec0617fec50da51ca092bdbbdac5e0`
  - 已批准回退方案：`7a742768ba28e635a7aca99e9b0467d1d28ba043`
  - 固定旧版参考源 C08：`cc63507703268756d1e9bd59f92fba08698e53ba`
  - 验收期间只读参照 main：`bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f`；management/status：`d8ceb7ec9cd4fe853c6cd3cc132aa6e20246e7d5`
- **范围声明**：Linux x64 云主机，Node v22.24.0，`node:sqlite` 真实隔离 SQLite（WAL）；全部数据库位于系统临时隔离目录，C08 参考源只读参与测试；仅替换消息通道与时钟。未执行生产回退、未真实外发、未账号操作、未修改候选/CI/锁定设计/management/status、未合并/部署、未评论/@/reviewer/邮件。

## 1. 验收结论

### 1.1 总裁定：**不通过（存在 1 项新阻断，不允许进入隔离组合/生产回退/合并/部署）**

候选针对上轮 B1–B5 的修复大部分经独立复验成立：B1 核对事务强杀回滚、B3 事务失败如实报告、B4 归档预算与历史备份保护、B5 迁移前版本/结构痕迹均通过独立探针；B2 的常规绑定/过期/重复授权矩阵也通过。但独立复验发现 **1 项新的授权绕过阻断**：

| 编号 | 阻断项 | 独立复现证据 |
| --- | --- | --- |
| **N1（阻断）** | **无闸门窗口后，未重新 `prepare` 即可被 `authorizeRollback` 重新授权，旧版写入恢复**：`reconcileRollback` 返回 `ok:false, action:"unprotected-window"`、持久化 `outbox.rollbackUnprotectedWindow=1`、恢复未授权闸门并要求 `requiresFreshPrepare:true` 后，直接调用 `authorizeRollback` 仍返回 `ok:true, action:"authorized"`；`riskScan` 同时显示 `rollbackAuthorized:true` 与 `unprotectedWindow:true`；随后裸 SQL `INSERT INTO outbox` 成功（闸门触发器因 `authorized='1'` 不再生效）。再审 `prepareRollback` 返回 `noop-already-authorized`，也不清除该标记。 | IND-R5-03（独立探针失败）；`finding-authorize-after-unprotected-window.json` |

该缺陷直接违反候选自身写入的约束 `UNPROTECTED_WINDOW_NOTE`（“须重新执行 prepare 校验后才能关闭周期，期间不得启动旧版”）以及 `reconcileRollback` 的 `safeStop.requiresFreshPrepare:true` 语义，也违反 B2 要求的“失效/过期 prepare 校验标记不得继续用于授权”。无闸门窗口期间未发生可见写入时（如尚未运行旧版就误解除闸门的场景），`authorizeRollback` 的 `prepared-state-drift` 期望态比对也会通过，因此该路径可达，不是仅靠篡改 meta 才能触发。**在该项修复并重新固定 SHA 复验前，不批准进入隔离组合，也不批准任何生产回退/合并/部署。**

### 1.2 独立探针结果（9 项：8 PASS / 1 FAIL，FAIL 即阻断 N1）

| 探针 | 覆盖点 | 结果 |
| --- | --- | --- |
| IND-R5-01 | B1：真实子进程 SIGKILL 于 `released-uncommitted` / `reopened-uncommitted` / `checks-done` / 收紧后 `tightened`，库均回滚为武装未授权；旧版写入被 `rollback-gate` 拒绝；重跑 reconcile 成功 | **PASS** |
| IND-R5-02 | B1：真实固定旧版 C08 桥，核对事务强杀后旧版入队/发送仍被闸门拒绝，通道无新增；重跑 reconcile 通过，seen/额度连续 | **PASS** |
| IND-R5-03 | B2/B3：无闸门窗口后未重新 prepare 直接 authorize 必须拒绝且不得放行旧版写入 | **FAIL（阻断 N1）** |
| IND-R5-04 | B2：周期/校验标记/快照失效与状态漂移拒绝矩阵；完成或中止后旧授权不可复用；重复授权幂等 | **PASS** |
| IND-R5-05 | B3：核对事务失败整体回滚保持保护；收紧事务失败如实 `failClosed:false` / `requiresManualStop:true`；无闸门窗口恢复未授权闸门并拒绝关闭周期 | **PASS** |
| IND-R5-06 | B4：默认归档预算 7 份 / 1 GiB；第 9 周期拒绝发生在绑定新周期前；历史归档哈希不变、不删除；提高预算后可继续；字节预算生效 | **PASS** |
| IND-R5-07 | B5：快照后纯 `user_version` 或 `schemaFloor` 变化在迁移前中止且痕迹可见；快照前旧痕迹允许新周期迁移并告警 | **PASS** |
| IND-R5-08 | 准备阶段失败与强杀恢复：武装前 gate 事务失败不授权、修复后复用快照并成功；武装后强杀保持武装未授权且可授权 | **PASS** |
| IND-R5-09 | 工具/运维边界：`checkWriteStop` 不证明旧进程停止；空闲真实 C08 桥存在时 prepare→authorize→reconcile 可完成；核对后未停止旧桥仍能写入并发送 | **PASS（边界事实）** |

## 2. 阻断 N1 细节与修复要求

### 2.1 复现路径（IND-R5-03）

1. 真实 v3 库入队普通 `pending` 行 → `prepareRollback`（不授权）成功，周期绑定、快照绑定、闸门武装未授权。
2. `releaseRollbackGate(file)` 模拟独立解除闸门（周期仍活动、闸门不存在；等价于旧核对工具崩溃/人工误解除后的无闸门窗口）。
3. `reconcileRollback(file, …)` 返回：
   - `ok:false`、`action:"unprotected-window"`、`issues` 含 `unprotected-window-detected`；
   - `safeStop.failClosed:true`、`gateArmed:true`、`rollbackAuthorized:false`、`requiresFreshPrepare:true`、`requiresManualStop:false`；
   - `riskScan`: `unprotectedWindow:true`、`gateArmed:true`、`rollbackPrepared.cycle` 仍为当前周期。
4. **不重新 prepare，直接 `authorizeRollback(file)`** → 实测 `ok:true, action:"authorized"`；`riskScan` 变为 `rollbackAuthorized:true` 且 `unprotectedWindow:true`。
5. 随后裸 SQL `INSERT INTO outbox(...)` 成功（旧版写入恢复）；再调用 `prepareRollback` 返回 `ok:true, action:"noop-already-authorized", alreadyAuthorized:true`，不重新校验也不清除 `unprotectedWindow` 标记。

### 2.2 根因定位（代码级）

- `authorizeRollback` 的 `handoverBlockers`/`bindingBlockers` 只检查风险阻塞项、活动周期、`prepare` 校验标记、快照完整性/周期/哈希与 `prepared-state-drift`，**没有检查 `risk.unprotectedWindow`（`outbox.rollbackUnprotectedWindow` 标记）**；无闸门窗口发生在原 `prepare` 之后，旧 `prepare` 校验标记仍原样留在 meta 中，被当作有效绑定复用。
- `reconcileRollback` 的无闸门窗口分支只写入 `ROLLBACK_UNPROTECTED_KEY=1` 并恢复未授权闸门，**没有同时清除 `ROLLBACK_PREPARED_KEY`/快照绑定，或写入不可授权的失效标记**，导致 `authorizeRollback` 仍能看到“周期一致 + 标记一致 + 快照有效 + 状态等于快照期望态”。
- `prepareRollback` 开头 `if (initialRisk.rollbackAuthorized) return {action:'noop-already-authorized'}` 在“已授权且仍有 unprotectedWindow 标记”的状态下也提前返回成功，不触发重新校验/清标记。

### 2.3 修复要求（建议）

1. `authorizeRollback` 将 `unprotectedWindow` 作为硬阻断（例如拒绝码 `unprotected-window-requires-fresh-prepare`），要求先完成一次完整 `prepare` 重新校验并清除标记后才能授权。
2. `reconcileRollback` 判定无闸门窗口时，在同一事务内使旧 prepare 校验标记失效（清除 `ROLLBACK_PREPARED_KEY`/快照绑定，或写入明确的 `requiresFreshPrepare` 授权阻断标记），不得继续保留可用绑定。
3. `prepareRollback` 在存在 `unprotectedWindow` 标记时不得返回普通 `noop-already-authorized`；应拒绝/要求先完成重新校验（若保留已授权则至少不得把未重新校验的成功返回给自动化）。
4. 增加回归探针：`prepare` → 解除闸门 → `reconcile` 得 `unprotected-window` 后，直接 `authorize` 必须拒绝，旧版 C08/裸 SQL 写入被拒；成功重新 `prepare` 清标记并授权后才允许关闭周期。候选现有 R5 探针未覆盖“窗口后直接 authorize”路径。

## 3. 分项复验结论

### B1（SQLite 事务期间崩溃/进程强制结束）：**修复有效（PASS）**

- 独立子进程在核对事务内四个停点被 `SIGKILL`（本探针以 `close` 事件的 `signal === 'SIGKILL'` 实证，非仅依赖退出码）：
  - `released-uncommitted`：事务外读者仍见闸门武装未授权，重跑成功。
  - `reopened-uncommitted`（授权后旧版已写 `user_version=1` 并留下 `sending`）：强杀后未提交的 v3 重开/隔离被整体回滚，`sending` 与原文保留、`uv=1` 保留；重跑 reconcile 检出 `oldCodeDetected:true` 并隔离为 `outcome-unknown`。
  - `checks-done`：强杀后仍武装未授权，重跑成功关闭周期。
  - `tightened`（收紧事务已提交、核对事务未开始）：库为武装未授权，旧版写入被闸门拒绝，重跑成功。
- 真实固定旧版 C08：核对事务持有写锁期间旧版入队/发送失败；强杀后旧版入队/发送被 `rollback-gate` 拒绝，通道无新增；重跑 reconcile 通过，seen/额度连续。
- **边界（如实保留）**：在 `tighten` 事务提交之前被强杀（IND-R5-01 边界段），库保持调用前“已授权”状态，旧版仍可写入；该窗口不由工具保证，必须由运维停写前置条件约束，候选报告 §4 已披露。

### B2（授权与当前周期/快照可信绑定）：**常规矩阵 PASS，但被 N1 穿透（阻断）**

独立验证通过：
- 删除周期键 → `no-active-rollback-cycle`；删除标记 → `prepare-verification-missing`；标记周期不符 → `prepare-verification-cycle-mismatch`；缺快照绑定 → `snapshot-binding-missing`；快照哈希不符/尾随追加 → `snapshot-changed`；快照移动 → `snapshot-invalid`；额度 meta 漂移 → `prepared-state-drift`。恢复后授权成功，快照哈希未变。
- 重复授权幂等：第二次返回 `already-authorized`，授权标志保持为真。
- 过期授权：完成 reconcile 后调用 `authorize` 被拒（`gate-not-armed` 等），`rollbackAuthorized:false`。
- 异常中止后不可复用：装闸门后窗口写入导致 `prepare` 在 `after-gate` 中止并清除周期键/校验标记，随后 `authorize` 被拒（`no-active-rollback-cycle` + `prepare-verification-missing`），旧版写入被闸门拒绝。
- **阻断**：无闸门窗口后未重新 prepare 的旧 prepare 标记仍被 `authorize` 接受（N1），见 §2。

### B3（无闸门窗口与收紧失败）：**失败报告 PASS，但窗口后的授权放行使保护语义不完整（关联 N1）**

- 核对事务内注入隔离更新失败：错误详情 `gateRestored:true, failClosed:true, requiresManualStop:false`，三条触发器保持 3 个，周期/快照保留，行未被部分隔离，重跑成功。
- 收紧事务注入更新 `authorized=0` 失败：错误详情 `failClosed:false, requiresManualStop:true, gateRestored:false`，库保持调用前已授权状态，周期保留；移除故障后重跑成功关闭周期。报告如实，不以异常冒充 fail-closed。
- 无闸门窗口首次 `reconcile`：登记 `unprotectedWindow=1`、恢复未授权闸门（触发器有效）、`ok:false`、`action:"unprotected-window"`、`requiresFreshPrepare:true`、拒绝关闭周期；重复 reconcile 仍拒绝；裸 SQL 写入被闸门拒绝。此部分通过；但随后 `authorize` 可绕过，见 N1。

### B4（快照容量上限与历史备份保护）：**PASS（附边界）**

- 默认预算实测 `ROLLBACK_SNAPSHOT_BUDGET = { maxArchives: 7, maxArchiveBytes: 1 GiB }`。
- 连续 8 个完整周期：归档数量 0→7 线性增加，每次历史归档哈希保持不变，无 `.tmp-` 残留。
- 第 9 周期 prepare：抛 `phase:"snapshot-budget"`（`projected.archives:8, current.archives:7, requiresOwnerDecision:true`）；拒绝发生在绑定新周期/归档之前：`rollbackCycle:null`、`rollbackPrepared:null`、闸门未武装、当前快照哈希未变、7 份归档文件哈希逐一未变。
- 所有者将 `maxArchives` 提高到 8 后新周期成功，旧 7 份归档仍原样保留；字节预算 `{maxArchives:99, maxArchiveBytes:1}` 同样在绑定新周期前拒绝且不删改归档。
- **边界提示**：预算按单个快照文件路径的目录与文件名主干统计 `.stale-cycle-*` 归档，不是跨 `--backup-dir`/`--backup-file` 的全局配额；运维需固定快照路径约定。代码静态审查另见归档 `existsSync`→`renameSync` 在并发发布者间可能受 POSIX `rename` 覆盖语义影响；本次未构造确定性复现，未列为阻断，建议后续用不覆盖发布原语或锁加固。

### B5（旧版覆盖版本/控制痕迹）：**PASS**

- 快照后、迁移前仅 `PRAGMA user_version=1`：`prepare` 抛 `phase:"stop-write", stage:"before-migration"`，`differences.controlChanged:["userVersion"]`，快照记录为 3 / 当前为 1；周期键、校验标记被清除，未装闸门、未授权、未迁移；`authorize` 被拒。
- 快照后仅删除 `outbox.schemaFloor`：同样在 `before-migration` 捕获 `controlChanged:["schemaFloor"]`（快照 3 / 当前 0），中止且痕迹保持可见。
- 新周期以当前状态重新拍快照（如实记录 `snapshot.userVersion=1`）后迁移恢复 v3 并产生“旧版代码打开过”告警；快照前已存在的旧 `user_version=1` 允许继续并由迁移修复，符合协议分工。

## 4. 工具自身保证与外部运维保证（重点 5/7）

1. **`checkWriteStop` 不证明旧进程已停止**：独立探针中保持真实 C08 桥打开（空闲）时，`checkWriteStop` 返回 `ok:true` 但 `provesProcessesStopped:false`、`scope:"instantaneous-write-lock-check"`；`prepareRollback` 仍成功并记录快照 `userVersion:1`、迁移告警，随后 `authorize` 成功，同一旧桥 flush 发出 1 条。
2. **核对成功不证明旧进程被停止**：真实 C08 旧桥在整个 prepare→authorize→reconcile 期间保持打开；reconcile 成功关闭周期后，旧桥仍可 `queueProactive().queued:true`，冷却推进后 `flushProactive().sent:1`，通道累计收到 2 条、seen 2 条。因此“运维必须实际停止全部旧版/新版进程并留存外部证据”是必要条件，工具无法替代；候选报告 §4 对这一边界披露是如实且充分的。
3. **事务边界限制如实**：收紧事务本身因存储故障失败时 `failClosed:false`/`requiresManualStop:true`；收紧事务提交前被强杀时保持调用前已授权状态；这两类窗口只能靠运维停写前置条件覆盖，候选报告未宣称工具能保证。
4. **口令区分**：工具自身仅保证“已提交的核对事务原子性、闸门在 SQLite 层的拦截、授权绑定矩阵、归档预算只增不删、版本痕迹提前中止”；不保证进程已停、不保证空闲旧进程不存在、不保证收紧事务存储故障时仍 fail-closed。本次复验确认候选报告的口径与实测一致（N1 除外，属于实现缺口而非运维边界）。

## 5. 两项历史测试断言调整审查（重点 6）：**合理**

- 变更范围仅 `scripts/rollback-prepare.mjs`、`test/acceptance/r4-h08-g3-r3-rollback/tool-protocol.test.mjs`（R3-T6）与 `test/acceptance/r4-h08-g3-r4-rollback/rollback-lifecycle.test.mjs`（R4-T5），以及新增 R5 探针/worker/报告/证据；未改其它测试。
- **R3-T6**：原断言在手动解除闸门后 `reconcile` 返回 `ok:true`；现改为 `ok:false, action:"unprotected-window"`、登记标记、恢复未授权闸门、拒绝关闭周期，并要求重新 `prepare`（同周期新拍快照）后授权与核对成功。该变更强化了无闸门窗口政策，与 B3 目标一致；保留旧快照不被删除的断言，原“解除幂等/未授权拒绝旧版”保护意图仍在。
- **R4-T5**：原断言等待 `after-settlement` 才中止且迁移把版本恢复为 3；现改为 `before-migration` 阶段由版本痕迹提前中止、`userVersion` 保持 1 可见，新周期快照记录 `userVersion:1` 后迁移恢复 3 并告警。符合 B5 修复后的正确时序，且保留了快照内容、后续新周期恢复与授权成功的断言；outbox/seen/额度窗口写入检测仍由 R4-T4/T6/T11、R5 等其它探针覆盖，未见保护意图被削弱。
- 候选新增 R5 探针 11/11、R3/R4 回归 27/27 在固定候选上复跑通过；但候选探针未覆盖“无闸门窗口后直接 authorize”，因此未捕获 N1。
- 附注（证据质量，不另列阻断）：候选 `test/acceptance/r4-h08-g3-r5-rollback/rollback-closeout.test.mjs` 的 `startPausedChild` 以 `{...state}` 返回静态副本，`assert.notEqual(child.exitCode, 0)` 中 `exitCode` 副本恒为 `null`，该退出码断言实际恒真；其 `kill()` 仍等待子进程 `close`，强杀事实成立，但断言本身无效。本独立探针以 `close` 事件实时 `signal === 'SIGKILL'` 实证。

## 6. 环境、命令与证据

- 环境：Linux x64 云主机，Node v22.24.0（`node:sqlite` 实验警告为预期），隔离临时目录真实 SQLite WAL；固定旧版参考源由 commit `cc63507703268756d1e9bd59f92fba08698e53ba` 只读解包提供（`R3_C08_DIR`）。
- 独立探针命令：
  ```bash
  export R3_C08_DIR=<fixed-c08-reference>
  node --test --test-concurrency=1 --test-reporter=spec \
    test/acceptance/r4-vh08-g3-r5-independent-probes.test.mjs
  ```
  结果：9 tests / 8 pass / 1 fail（IND-R5-03，即阻断 N1）。
- 候选既有探针复跑：
  - `test/acceptance/r4-h08-g3-r5-rollback/rollback-closeout.test.mjs`：11/11 PASS；
  - R3/R4 回退套件（含真实 C08 桥）：27/27 PASS；
  - S11 跨午夜静默窗口：`TZ=UTC0`、`TZ=GMT+8`、`TZ=GMT+14` 3/3 PASS；
  - `node scripts/privacy-scan.mjs --json`：`ok:true`、`findings:[]`（本工作树 302 文件，0 命中）；
  - 本地 Linux `node scripts/check-all.mjs`：语法 211 文件、补丁覆盖、隐私、设计锁定通过；离线测试 503 tests / 497 pass / 2 fail / 4 skipped。2 个失败为 Windows 路径/计划任务 wrapper 平台相关用例（`memory-backup.test.mjs` 期望 `D:\data\logs`、`plugin-memory-backup.test.mjs` 的 Windows 绝对路径判定），与候选回退改动无关；候选 Windows CI 经 GitHub API 独立回读为 success：
    - 实现提交 `3c325b8d03e11c6cffaa6b6fbbff8803f3e87fa6`：https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53266394224
    - 候选 HEAD `979a9dba91e36335ba4487a0904459fda197f0b2`：https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53267122552
    （head 相对实现提交仅 docs/testing 报告与脱敏证据 JSON，无代码/测试改动；两 run 的 check-all (windows-latest) 步骤均 success。）
- 本次独立证据文件（均位于 `docs/testing/evidence/r4-vh08-g3-r5/independent/`）：
  - `independent-probes.log`（9 项独立探针，含 IND-R5-03 失败详情）
  - `finding-authorize-after-unprotected-window.json`（N1 结构化事实）
  - `candidate-r5-probes.log`（候选 R5 11/11）
  - `candidate-r3-r4-probes.log`（候选 R3/R4 27/27）
  - `candidate-check-all-local-linux.log`（本地 Linux 全门禁结果与 2 项平台差异）
  - `candidate-privacy-scan.json`
  - `s11-timezone-matrix.log`
  - `ci-runs-api.json`（GitHub API 回读的 CI 结论/步骤）

## 7. 交付边界与未做事项

- 未修改候选 `979a9dba…` 的代码、测试、CI、锁定设计、overlay/patches、隐私规则、management/status；未执行生产回退、未触碰生产数据、未真实外发/账号操作；未合并、未部署、未发 PR 评论、未 @、未请求 reviewer、未发邮件。
- 本证据分支只新增独立报告、独立探针（1 个 test 文件 + 1 个 worker）与脱敏证据 JSON/日志；最终裁定：**不通过**，待 N1 修复并重新固定 SHA 后复验。
