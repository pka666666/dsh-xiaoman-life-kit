# R4-H08-G3-R3：主动分享安全回退准备工具、存储防御补齐与隔离实验

**任务卡**：R4-H08-G3-R3｜主动分享安全回退开发（`origin/management/status` `docs/current/management/PROJECT_PROGRESS.md` 第 307 行）
**开发基线**：PR #57 `b5c4040147339f973b13aafeda06c07a6130cffd`
**方案与独立实验**：`7a742768ba28e635a7aca99e9b0467d1d28ba043`（R3-P 报告 `docs/testing/R4_H08_G3_R3P_ROLLBACK_SAFETY_20261231.md` 与 11 项探针）
**对照基线 C08**：`cc63507703268756d1e9bd59f92fba08698e53ba`
**v2 对照 PR #50**：`aed4a98cdf120297fbed75d469f1ce2044f65fb9`
**开发分支**：`codex/r4-h08-g3-r3-rollback-20270101`（Draft PR #73，base `codex/r4-h08-g3-r2-fixes-20261231`，不覆盖 #57）
**实现提交**：`16b2191a110caffb44fd5152ff53a134c562a35c`
**报告提交**：本报告所在提交（PR #73 head；完整报告提交 SHA 见最终回执，并已回读远端）
**范围**：仅隔离实现所有者已批准的回退流程与真实 SQLite / 固定旧版生产桥模拟；**未实际回退生产环境、未真实 QQ 外发、未与 PR #54 合流、未合并或部署、未修改既有 S11 时区夹具或 CI 遮掩、未重复评论/@用户/添加 reviewer/发送邮件**。

## 1. 结论

1. 已按所有者批准的流程实现独立回退准备工具 `scripts/rollback-prepare.mjs`（CLI 子命令 `scan` / `prepare` / `authorize` / `reconcile`，必须显式 `--db`，无默认生产路径），复用现有 v3 存储 API、SQLite 事务语义与闸门机制：
   **停止新动作（写锁检查）→ 创建快照 → 迁移旧状态并保留 held → 核对并结算全部已发起的在途动作 → 风险扫描 → SQLite 存储层闸门 → 授权交接 → 旧版运行与再升级核对**。
2. 完成必要存储防御补齐（M2）：`failOutbox` 非 `uncertain` 路径补在途守卫（不再重置 `dispatched_at`、不把已发起行退回待发）；新增 `settleInflightForHandover()` 单一事务结算；`stats()` 显式暴露 `reopenedByOldCode` 与 `legacyInFlightQuarantined`。
3. 新增 16 项真实 SQLite 探针（`test/acceptance/r4-h08-g3-r3-rollback/`）全部通过；R3-P 11 项探针在更新后的树上复跑 **11/11 pass**；本地 `check-all` **480 pass / 1 fail / 0 skip**（唯一失败为既有 Windows 本地符号链接 `EBADF` 用例，已在基线 `7a74276`/PR #57 等价树复现）；`verify-patch-coverage`、`verify-patch-apply --local-archives` 与 `XIAOMAN_AST_AUDIT=1` 通过。
4. **Windows CI（GitHub Actions，`check-all (windows-latest)`）**：PR #73 实现提交 `16b2191a...` 的 [实现提交 CI 运行](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53004470588) 为 `completed / failure`：**481 tests / 477 pass / 1 fail / 3 skipped**；唯一失败是 PR #57 基线同样存在的 S11 跨午夜静默窗口用例在 UTC runner 上的时区依赖（基线 [基线 CI 运行](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52926151693) 同样失败），本 PR 新增的 14 项纯 SQLite 探针在 CI 全部通过，L1/L2 与 R2P-D1 因 CI 无固定 C08 参考源按设计 skip（详见 §4.4；未改 S11 夹具或 CI 遮掩）。
5. **技术限制（如实声明）**：从未迁移或建立闸门的旧数据库，直接启动旧程序无法由新版代码阻止（R3-L2 与 R3-P X5c 以 RED-by-design 探针证明该边界）；本工具只能在协议覆盖的库上 fail-closed，并事后检测旧版打开痕迹，无法追溯撤回旧版已发出的消息。
6. **未自行决定**：主动分享新鲜期、确定拒绝后的重试策略；均留待所有者裁定（见 §6）。

## 2. 锁定依据与状态所有权核对

- **管理规范**：`docs/current/management/开发须知.md`（v2）§3 授权、§4 任务卡、§5/§5.1 交付闭环（报告提交到 GitHub 分支/PR 并回读远端；最终回执含任务 ID、交付状态、报告链接与完整 SHA、被测基线 SHA、实际结论）；R14 任务卡（`origin/management/status` `PROJECT_PROGRESS.md` 第 307 行）：仅隔离实现已批协议和真实 SQLite 旧版桥模拟，复用 v3 API、幂等/故障/闸门解除/迟到与全部普通及反思在途结算，既有 S11 时区夹具不改、CI 不遮掩；无生产回退/真实外发/纳 #54。
- **01 总体架构设计** §5.2(5)/§5.4/§6.2/§7/§10：授权撤回与遗忘决定必须保留（不得被回退覆盖）；禁止新旧版本同时写同一状态；结果未知时保守处理、不盲目重发。
- **02 整体任务与验收**：`S06 停止与未知结果`（第 150 行：已发起但回执丢失时重启须区分已做/未做，结果不明先核对，禁止重复改动或盲目重发）；`S08 纠正和遗忘`（第 157 行：删除后不能从派生材料重新带回，失去依据的相关动作受约束）；`S16 升级和回退`（第 165 行：保留在途约定、已完成任务与删除记录，同一参数只改一处，新旧版本只有一方实际行动）；`T15 小范围切换与回退`（第 117 行：数据与历史可继续使用）。
- **04 分层架构与模块化改造实施规范** §4.1/§4.2：每类状态唯一所有者；单向依赖；结果未知按保守语义结算。

实现映射：

| 约束 | 实现落点 | 验证 |
|---|---|---|
| 授权撤回/遗忘决定保留 | 回退过程不修改记忆库与 outbox_seen；删除/撤回后的记忆在再升级时由 v3 生产桥 `checkBasis` 判 invalid，以 `basis-invalid` 退役且不外发、不占额度 | R3-L1、R3-T7 |
| 禁止双版本同时写 | 停写检查（`checkWriteStop` 抢写锁）+ SQLite 引擎级 `BEFORE INSERT/UPDATE/DELETE` 触发器闸门（未授权时任何客户端对 outbox 写入均 `RAISE(ABORT)`）；授权前 fail-closed；解除闸门后才允许 v3 重开 | R3-T1、R3-T5、R3-T6、R3-L1 |
| 结果未知不盲发 | `dispatched_at` 落盘发起标记；`settleInflightForHandover` 将已发起 sending/held 隔离为 `failed/outcome-unknown`（清正文、保留发起标记）；v3 的 `claimNextOutbox`/`completeOutbox`/`failOutbox` 不领取、不改写、不重试 | R3-T4、R3-T11～T13、R3-L1（迟到回执）、R3-P X3/X4 |
| 已发起/未发起区分 | 未写发起标记的 sending 退回 pending 退避；已领取未发起 held 释放租约保持 held 退避；未领取 held/pending/failed 不动 | R3-T12、R3-T6、R3-L1 |
| 全部普通及反思在途结算 | 结算覆盖 `state IN ('sending','held') AND dispatched_at > 0`；L1 同时含普通分享与带依据反思的在途行 | R3-T4、R3-T12、R3-L1 |
| 同一参数只改一处 | 回退工具只复用 `openQqDurableStore` API，不复制配置/额度/策略；不新增可调分享新鲜期或重试参数 | R3-L1（dayCount 1→2→3），R3-T1/T9 |
| 既有 S11 时区夹具不改/CI 不遮掩 | 未修改 `test/s07-s11-s14-missing-counterexamples.test.mjs`、`.github/workflows/ci.yml` | git diff 核对 |

## 3. 实现内容

### 3.1 存储防御补齐（`overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs`）

- `failOutbox(id, { at, error, uncertain:false })`：
  - 仅当行处于在途（`state='sending'`，或 `state='held'` 且 `lease_until>0`）时才允许失败结算；已落盘 `dispatched_at>0` 直接返回 `false`，不重置 `dispatched_at`、不清正文、不退回待发；`UPDATE ... WHERE id=? AND dispatched_at=0` 并返回 `changes===1`。
- 新增 `settleInflightForHandover({ at })`（单一 SQLite 事务、幂等）：
  - 已发起在途（`sending` 或 `held` 且 `dispatched_at>0`）逐条隔离为 `failed`、`text=''`、`lease_until=0`、`error='outcome-unknown'`，保留 `dispatched_at`；超过 `OUTBOX_SEEN_LIMIT=500` 时按既有 failed 裁剪 SQL 限制保留量；
  - 未发起 sending → `pending`、`next_attempt_at=at+safeRetry`、租约清零、`error='handover-undispatched'`；
  - 已领取未发起 held（`dispatched_at=0` 且 `lease_until>0`）→ 保持 `held`、租约清零、`next_attempt_at=at+safeRetry`、同 error；
  - 未领取 held、普通 pending、failed 不动；返回 `{quarantinedUnknown, returnedToPending, releasedHeld, quarantinedIds}`。
- `stats()` 新增显式字段 `reopenedByOldCode: boolean`、`legacyInFlightQuarantined: number`；导出对象新增 `settleInflightForHandover`。
- 既有 `openQqDurableStore` 的 v3 迁移行为未改动（v2/v1 → v3：additive 列、旧 sending 隔离 unknown、重建 CHECK 含 held 并把 pending 带依据反思转 held、`outbox.schemaFloor=3`、`user_version=3`、`reopenedByOldCode` 定义）。

### 3.2 独立回退准备工具（`scripts/rollback-prepare.mjs`）

- 导出常量：`ROLLBACK_GATE_KEYS`（`outbox.rollbackGate` / `outbox.rollbackAuthorized`）、`ROLLBACK_GATE_TRIGGERS`（`outbox_rollback_gate_insert/update/delete`）；`RollbackError(phase, message, details)`，所有失败带阶段（`input` / `stop-write` / `snapshot` / `migration` / `settlement` / `risk` / `gate` / `authorize` / `gate-release` / `reconcile`）。
- `riskScan(file)`：只读连接、兼容 v1/v2/v3 列差异，不写库；报告 `userVersion`、`schemaFloor`、列存在性、`boundReflectionsPendingOrSending`、`heldReflections`、`unboundReflections`、`inflightDispatched`（sending/held 且 dispatched_at>0）、`inflightUndispatchedSending`、`quarantinedUnknown`、`normalPending`、`gateArmed`、`rollbackAuthorized`、三条闸门触发器 present/valid。
- `handoverBlockers(risk, {requireGate})`：要求 `user_version=3`、`schemaFloor>=3`、`basis`/`dispatched_at` 列存在、暴露的带依据反思=0、已发起在途=0、未发起 sending=0；`requireGate=true` 还要求闸门已武装且三条触发器结构有效。
- `checkWriteStop(file, {timeout})`：短暂 `BEGIN IMMEDIATE`/`ROLLBACK` 验证无其他写事务；失败抛 `stop-write`。
- `snapshotDatabase(file, backupFile)`：`VACUUM INTO` 临时文件 → 只读校验 `PRAGMA integrity_check = ok` 且含 outbox → SHA-256/字节数 → 原子改名；若目标已存在则校验后复用（`reused:true`），不覆盖迁移前快照。
- `migrateDatabase(file, {now,warn})`：以真实 `openQqDurableStore` 打开迁移并立即关闭；`settleInflightDatabase(file, {now,warn})`：真实 store 事务执行 `settleInflightForHandover`。
- `prepareRollback(file, {backupDir, backupFile, now, warn, timeout})`：
  - 已授权（存在库内 `rollbackAuthorized=1`）时幂等 no-op，返回 `action:'noop-already-authorized'`，不打开 store、不触碰旧版版本痕迹；
  - 否则：停写检查 → 快照（迁移前）→ 单次 store 打开迁移取 stats → 结算在途 → 风险扫描（数据阻塞项非空抛 `risk`，不装闸门）→ `armRollbackGate` → 闸门后最终校验 → 返回 `{ok, action:'prepared', snapshot, migration:{warns,stats}, settlement, risk}`。
- `armRollbackGate(file)`：单写事务内创建三条 `BEFORE INSERT/UPDATE/DELETE ON outbox` 触发器（`WHEN gate='1' AND IFNULL(authorized,'0')<>'1' → RAISE(ABORT,'rollback-gate: ...')`），校验三条均存在且结构有效后写 `gate='1'`、`authorized` 保留或置 `0`；任一失败整体回滚，不留半套闸门/标志。
- `authorizeRollback(file)`：单写事务内复查 `riskScanOn`；已授权返回 `already-authorized`；否则要求 `handoverBlockers(..., {requireGate:true})` 为空后才置 `authorized=1`；不打开 v3 store，避免覆盖旧版 `user_version=1` 痕迹。
- `releaseRollbackGate(file)`：单写事务 `DROP TRIGGER IF EXISTS` 三条 + 删除两个 meta 键，返回实际删除名（幂等）；不做 schema 降级。
- `reconcileRollback(file, {now,warn})`：拒绝从未 `schemaFloor>=3` 且无闸门的库（防冒充已核对）；前后用只读连接采集连续性（`user_version`、`schemaFloor`、闸门标志与触发器、held 的正文/依据哈希与 `dispatched_at`、unknown 的 id/发起标记、pending/sending、outbox 行 id 集合、seen 与 outcome 计数、额度四键、owner/group journal 计数）；解除闸门 → 真实 v3 `openQqDurableStore` 重开取 stats → 采集后状态 → 输出 10 项 checks（`gateReleased`、`schemaAtV3`、`noSendingLeft`、`heldPreserved`、`unknownPreserved`、`unknownBodyCleared`、`seenPreserved`、`quotaContinuous`、`journalsContinuous`、`noSilentOutboxLoss`）、`oldCodeDetected`、`newUnknownIds`、`newSeenLegacy`、`issues`；任何不一致 `ok=false`。
- CLI 输出 JSON；失败退出码 1。

### 3.3 发行补丁

- 重生成 `patches/dsh-dafeiyu-life-final-sync.patch`（按“上游 2.8.7 + base patch + overlay-sync patch → 当前 overlay”重算；除 `lib/qq-durable-store.mjs` 外其余 7 个文件与既有层逐字节一致）。未改动 base patch、overlay-sync 层与 onebot 补丁。

### 3.4 新增测试与夹具

- `test/acceptance/r4-h08-g3-r3-rollback/tool-protocol.test.mjs`：10 项（R3-T1～T10），真实 `node:sqlite` + 真实 v3 store API。
- `test/acceptance/r4-h08-g3-r3-rollback/store-defenses.test.mjs`：4 项（R3-T11～T14）。
- `test/acceptance/r4-h08-g3-r3-rollback/legacy-harness.mjs`、`legacy-bridge.test.mjs`：2 项（R3-L1、R3-L2），真实当前树 v3 生产桥 + 固定 C08 生产桥（`cc63507` 参考源，`R3_C08_DIR` 或旁路 `ref/c08`；缺失时跳过，不联网）+ 真实 guarded 长期记忆；仅替换外部通道与时钟。

## 4. 验证证据（全部本地 L0 + Windows CI）

### 4.1 新增 16 项探针（全部 pass）

| 探针 | 覆盖点 | 结果 |
|---|---|---|
| R3-T1 | v2→v3 prepare：快照为迁移前 v2 状态（含 v2 在途暴露、无 dispatched 列）；迁移后 held 保留正文/依据；旧版无标记 sending 隔离 unknown；额度/seen 保留；未授权时 raw INSERT/UPDATE/DELETE 均被 `rollback-gate` 拒绝；authorize 后旧版可领取；authorize/prepare 重复幂等 | PASS |
| R3-T2 | 快照目录不可建 → `phase=snapshot`，库完全未动（user_version=2/无闸门/未授权）；authorize 抛 `authorize` 且 blockers 含 `gate-not-armed`/`user-version-not-v3`；修复后重跑成功并复用同一 v2 快照；授权后 prepare no-op | PASS |
| R3-T3 | 迁移失败（真实冲突视图 `outbox_v3` 使重建事务回滚）→ `phase=migration`，无闸门/未授权、带依据反思仍暴露；移除冲突后重跑复用迁移前快照完成迁移/闸门/授权 | PASS |
| R3-T4 | 结算落库失败（SQLite `BEFORE UPDATE` 故障触发器）→ `phase=settlement`，事务回滚两条已发起行原样（正文未清、dispatched_at 保留、held-idle 不动）；authorize 拒绝（含 `inflight-dispatched-unknown`/`gate-not-armed`）；移除故障后重跑结算隔离 2 条 unknown 并完成闸门/授权 | PASS |
| R3-T5 | 闸门建立失败（预置同名冲突触发器使结构校验失败）→ 整事务回滚（meta 无标志、其余两条同事务触发器不存在）；authorize 拒绝；移除冲突后重跑成功 | PASS |
| R3-T6 | 中途崩溃停点逐段验证（仅停写+快照 / 已迁移未结算 / 已结算未装闸门 / 已装闸门未授权）均拒绝授权；闸门武装未授权期间旧版 SQL 写入被 SQLite 拒绝；武装后授权可继续；`releaseRollbackGate` 幂等（第一次 3 触发器+2 key，第二次空）；解除后 reconcile 通过且重复核对幂等 | PASS |
| R3-T7 | 模拟旧版运行痕迹（user_version=1、普通分享删除 outbox 行并写 legacy seen、额度+1）：reconcile `oldCodeDetected=true`、旧版告警、legacy seen 与额度连续、10 项 checks 全 true；重复 reconcile 为 `already-reconciled`；迟到回执 `completeOutbox`/`failOutbox`/`failOutbox(uncertain)` 均 false，不写 seen/不改额度/error 仍 `outcome-unknown` | PASS |
| R3-T8 | 旧版运行中途崩溃遗留 sending（无发起标记）：再升级 v3 保留 unknown（清正文、保留行，newUnknownIds 含之）、`noSendingLeft`/`noSilentOutboxLoss` 成立、不重发 | PASS |
| R3-T9 | v1（C08 形状，无 basis/dispatched/outcome 列）库直迁：additive 列+重建 held；旧 seen 迁移为 outcome=legacy 且 seen 保持；闸门/授权/reconcile 通过 | PASS |
| R3-T10 | 另一连接持有写事务：prepare 在停写检查即失败（`phase=stop-write`），不创建快照、不迁移、不装闸门；authorize 拒绝 | PASS |
| R3-T11 | `failOutbox` 非 uncertain：已发起 sending/held、未领取 held、pending、不存在、已隔离 unknown 均返回 false 且不改行/不重置 `dispatched_at`；仅已领取未发起 sending/held 可退避结算（held 保持 held） | PASS |
| R3-T12 | `settleInflightForHandover`：2 条已发起 → unknown（清正文保留各自 dispatched_at），1 条未发起 sending → pending 退避 `handover-undispatched`，1 条已领取 held → 保持 held 退避，未领取 held/pending 不动；二次调用全 0；之后恢复/领取顺序为 C,D,E,F，never A/B（不重发 unknown） | PASS |
| R3-T13 | `settleInflightForHandover` 单事务：阻塞后续 `handover-undispatched` 更新时，前面已执行的隔离更新一并回滚；移除故障后重跑完成 | PASS |
| R3-T14 | `stats` 显式 `reopenedByOldCode=false`/`legacyInFlightQuarantined=0`；降级 user_version=1 并留 sending 后重开：`reopenedByOldCode=true`、`legacyInFlightQuarantined=1`、unknown 清正文 | PASS |
| R3-L1 | 真实 v3 生产桥 + 真实 C08 生产桥 + 真实 guarded 记忆全链路：普通分享已发（额度 1）→ 普通在途与带依据反思在途均 `onDispatched` 后挂起（无回执）→ 删除记忆与撤回决定（`已被取代`）→ prepare 快照（v3 迁移前）/迁移（held 4）/结算（2 unknown，含普通与反思）/风险清零/闸门未授权拒绝写 → authorize → C08 只发普通待发行（额度 2、seen legacy 1、held 3 不可见不可改、unknown 不动、user_version 变 1、schemaFloor 保持 3）→ 重复 prepare/authorize no-op → reconcile 解除闸门（3 触发器+2 key）、重开告警旧版、10 项 checks 全 true（日志/额度/seen/held/unknown 连续）→ 再升级 v3：删除与撤回依据各以 `basis-invalid` 退役（0 外发不占额度），有效反思恰好一次（额度 3），再 flush 无重复、无未知重发，残留仅 2 条 unknown 隔离行；迟到回执全部拒绝，seen 仍 5 条 | PASS |
| R3-L2 | **边界 RED-by-design**：未迁移/未建闸门的新库直接启动真实 C08：仍成功发出普通分享（新版代码无法阻止）；riskScan 报 user_version=1/schemaFloor=0/无闸门，`handoverBlockers` 含 `user-version-not-v3`/`gate-not-armed`；v3 首次打开仅事后记录 schemaFloor=3 且 `reopenedByOldCode=false` | PASS（证明限制） |

运行命令（Windows PowerShell，`R3_C08_DIR=D:\DB\R4-H08-G3-R3\ref\c08`）：

```text
node --test test/acceptance/r4-h08-g3-r3-rollback/tool-protocol.test.mjs   # 10 pass
node --test test/acceptance/r4-h08-g3-r3-rollback/store-defenses.test.mjs  # 4 pass
node --test test/acceptance/r4-h08-g3-r3-rollback/legacy-bridge.test.mjs   # 2 pass
```

### 4.2 R3-P 11 项探针复跑（对更新后的 v3 树）

环境：`R3P_V3_DIR=<wt-dev>`、`R3P_V2_DIR=<ref/v2>`、`R3P_C08_DIR=<ref/c08>`；命令：

```text
node --test test/acceptance/r4-h08-g3-r3p/x1-v2-direct-rollback.test.mjs \
  test/acceptance/r4-h08-g3-r3p/x2-v3-migrated-rollback.test.mjs \
  test/acceptance/r4-h08-g3-r3p/x3-inflight-boundaries.test.mjs \
  test/acceptance/r4-h08-g3-r3p/x4-settlement-failure.test.mjs \
  test/acceptance/r4-h08-g3-r3p/x5-protocol-dryrun.test.mjs
```

结果：**11 tests / 11 pass / 0 fail**（X1a/X1b/X2/X2b/X3a/X3b/X4a/X4b/X5a/X5b/X5c 全部通过），证明 M2 改动与既有 R3-P 协议/实验兼容。

### 4.3 本地 `check-all`、发行补丁、AST

- `node scripts/check-all.mjs`（设 `R3_C08_DIR`、`R2P_BASELINE_DIR` 指向本机固定参考源，使旧版探针全部实跑）：**481 tests / 480 pass / 1 fail / 0 skipped**（75 个测试文件；语法检查 210 个文件通过；`verify-patch-coverage` 通过；`privacy-scan` 未发现本机路径/私钥/高置信令牌/疑似真实账号；`verify-design-lock` 通过）。
  - 唯一失败：`test/qq-arch-upgrade.test.mjs:956` 符号链接用例在当前 Windows 本地非管理员环境抛 `EBADF: bad file descriptor, symlink ...`；同一用例在未含本改动的基线检出 `wt-r3p`（`7a74276`，父提交 = PR #57 `b5c4040`）复现同样失败（18 tests / 17 pass / 1 fail），与本改动无关。
- 不设旧版 env 的 CI 等价本地运行：**481 tests / 479 pass / 1 fail / 1 skipped**（同唯一失败；`R2P-BASELINE_DIR` 用例按设计 skip；`R3-L1/L2` 因本机旁路 `ref/c08` 存在仍实跑）。
- `node scripts/verify-patch-coverage.mjs`：通过（life 53 个补丁文件、onebot 36 个补丁文件，各 2 个增量同步层）。
- `node scripts/verify-patch-apply.mjs --local-archives <D:\DB\R4-V06-R3\upstream\local-archives>`：通过（`dsh-dafeiyu-life@2.8.7` 54 个文件、`dsh-onebot-qq@0.12.1` 36 个文件逐字节 LF 归一一致；`agreement-runtime`/`memory-runtime` 通过；`unresolved=0`；`architecture-boundaries=[]`）。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives ...`：退出码 0；`ast-inventory {nodes:440, edges:1107, unresolved:0, external:666, dynamic:4, cycles:2}`；`ast-regressions {"forbidden":[],"expandedCycles":[]}`；`architecture-boundaries []`（cycles 两条为基线既有：cold-state-snapshot/portable-disaster-queue/storage-migration-queue 与 storage-location/storage-vision-cache-access）。
- `node scripts/ast-audit/verify.mjs`：Acorn 提取与图集成夹具通过。

### 4.4 Windows CI（GitHub Actions）

- **运行**：PR #73 实现提交 `16b2191a110caffb44fd5152ff53a134c562a35c` 的 workflow run [实现提交 CI 运行](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53004470588)（`check-all (windows-latest)`，Node 24；未修改 CI 配置或既有 S11 夹具）。
- **结果**：`completed / failure`，失败停在步骤 4「Syntax, patch coverage, privacy scan, offline tests」；离线测试 **481 tests / 477 pass / 1 fail / 3 skipped**。语法检查（207 个文件）、`verify-patch-coverage`、`privacy-scan`、设计基线锁定检查均通过。
- **唯一失败（既有 S11 时区基线）**：`test/s07-s11-s14-missing-counterexamples.test.mjs:365`「S11 跨午夜静默窗口：窗口外 0 模型调用 0 发送；模型思考期间跨入静默时段也在发送前拦截」在 GitHub UTC runner 上断言 `expected 'quiet-hours', actual undefined`。PR #57 基线 head `b5c4040147339f973b13aafeda06c07a6130cffd` 的 CI run [52926151693](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52926151693)（job 163857635087）同样失败于该用例（465 tests / 463 pass / 1 fail / 1 skip）；按任务要求未修改既有 S11 时区夹具、未改 CI 遮掩，如实记录。
- **跳过 3 项**：`R2P-D1`（需 `R2P_BASELINE_DIR`）、`R3-L1`/`R3-L2`（需固定 C08 参考源 `R3_C08_DIR` 或 `ref/c08`，CI checkout 不可用）按设计 skip；本 PR 新增的 14 项纯 SQLite 探针（R3-T1～R3-T14）在 CI 实跑并全部通过。本地设固定参考源后 16/16 全部实跑通过（§4.1）。
- **后续步骤 skipped**：因步骤 4 失败，CI 的 `verify-patch-apply`（步骤 5）、AST 安装/校验/审计（步骤 6～8）按工作流定义 skipped；对应本地等价验证（`--local-archives` 与 `XIAOMAN_AST_AUDIT=1`）全部通过（§4.3）。

## 5. 技术限制与边界（如实声明）

1. **协议外旧库无法预防**：闸门只存在于“运行过本工具 prepare 的库”。对于从未迁移或从未建立闸门的旧数据库，直接启动旧程序（C08）无法由新版代码阻止；R3-L2（以及 R3-P X5c）以真实 C08 生产桥证明其仍会发送普通分享。本工具只能在事后通过 `user_version=1`、`schemaFloor`、legacy seen 等痕迹检测，不能追溯撤回旧版已发出的消息。
2. **停写是运维前置条件**：`checkWriteStop` 只能证明执行瞬间没有其他连接持有写事务，无法识别空闲的旧进程或未停止的新动作；必须先停止新动作（关闭新版进程、停止触发新分享/反思）再执行 prepare。闸门只拦截对 outbox 的 INSERT/UPDATE/DELETE，不覆盖其他表/记忆库。
3. **快照与失败语义**：快照先于迁移，若迁移失败重跑会复用该迁移前快照；v3 迁移的 additive 列与旧 sending 隔离在重建事务前已自动提交，迁移失败时库可能已带新增列/隔离结果但不会装闸门、不会授权（重跑幂等完成）。已确认送达但结算落库失败会保守记 unknown（不重发、不伪造成功，额度可能低估）。
4. **不决定策略**：本工具不设定分享新鲜期、不决定确定拒绝后的重试策略、不提供真实 QQ 历史消息回查、不做内容级去重审计；`reconcileRollback` 只核对状态连续性，不能判断旧版运行期间是否实际对外发送过 unknown 对应消息（保持 unknown 等待人工核实/回执）。
5. **S11 时区夹具**：未修改既有 S11 夹具与 CI 配置；本地中国时区下 S11 通过，UTC runner 上的既有失败保持如实暴露，不以改夹具/改 CI 遮掩。

## 6. 待所有者裁定（未自行确定）

1. 新增主动分享（含反思“刚才”时效）的新鲜期时长。
2. 主人确定拒绝后的重试策略。
3. 真实 QQ 历史消息回查能力（用于在结果未知时人工核对）。
4. 正式回退执行的生产操作与审批流程（本任务仅交付独立准备工具与隔离实验，不实际回退生产）。

## 7. 变更文件

- `overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs`（M2：failOutbox 在途守卫 + `settleInflightForHandover` + stats 显式字段）
- `scripts/rollback-prepare.mjs`（新增独立回退准备工具，611 行）
- `patches/dsh-dafeiyu-life-final-sync.patch`（重生成最终同步层）
- `test/acceptance/r4-h08-g3-r3-rollback/tool-protocol.test.mjs`（10 项）
- `test/acceptance/r4-h08-g3-r3-rollback/store-defenses.test.mjs`（4 项）
- `test/acceptance/r4-h08-g3-r3-rollback/legacy-bridge.test.mjs`（2 项）
- `test/acceptance/r4-h08-g3-r3-rollback/legacy-harness.mjs`（隔离实验夹具）
- `docs/testing/R4_H08_G3_R3_ROLLBACK_IMPLEMENTATION_20270101.md`（本报告）

## 8. 交付与约束核对

- 独立 Draft PR：#73（`codex/r4-h08-g3-r3-rollback-20270101` → `codex/r4-h08-g3-r2-fixes-20261231`），不覆盖 PR #57；未与 PR #54 合流、未合并/部署。
- 未实际回退生产环境、未连接真实 Host/QQ/模型、未真实外发；全部验证在临时目录 + 临时 SQLite 上以真实 SQLite 引擎与生产桥代码执行，仅替换外部通道与时钟。
- 未在 PR 下重复评论、未 @ 用户、未添加 reviewer、未发送邮件。
- 会话名称：本会话请求名称为「R4-H08-G3-R3｜主动分享安全回退开发」；当前环境无平台改名工具/接口，在此如实说明，未宣称已在平台侧完成改名。
- 报告与回执回读：本报告推送后通过 GitHub API 回读远端分支文件内容与 PR/提交 SHA（见最终回执）。
