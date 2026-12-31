# R4-VH08-G3-R3 安全回退独立验收报告（2027-01-01）

- **任务编号**：R4-VH08-G3-R3
- **会话名称**：R4-VH08-G3-R3｜安全回退独立验收（当前平台未提供会话改名接口，名称按任务卡登记）
- **报告提交**：本报告所在提交（验收证据分支 `acceptance/r4-vh08-g3-r3-evidence-20270101`，基于被测候选 HEAD；完整提交 SHA 见最终交付回执）
- **被测候选（PR #73）**：`6069ccd55caf042d623d50267e29c4d1f8ed6df4`
- **开发基线（PR #57）**：`b5c4040147339f973b13aafeda06c07a6130cffd`
- **所有者批准的回退方案**：`7a742768ba28e635a7aca99e9b0467d1d28ba043`
- **S11 既有独立验收通过的夹具修复（PR #47）**：`28baedc29dfd3abae94647c1df53ab135b702717`
- **固定旧版生产桥（C08 参考源）**：`cc63507703268756d1e9bd59f92fba08698e53ba`
- **开工时读取的 main**：`4a5143fd6176dbcc0b86119107a9f566186d3b60`
- **范围声明**：未进行真实生产回退、未真实 QQ 外发、未修改候选代码或正式 CI、未修改全局时区、未合并/部署、未放行 T08/T13/T15、未评论/@用户/添加 reviewer/发送邮件。

## 1. 验收结论（功能验收与剩余门禁分开）

### 1.1 安全回退功能验收：PASS（协议覆盖范围内）

| 验收面 | 结果 | 证据 |
| --- | --- | --- |
| 候选新增 16 项探针（R3-T1～T16，含 L1/L2） | **16/16 PASS** | `evidence/r4-vh08-g3-r3/candidate-16-probes.tap.log` |
| 批准方案原 11 项探针（X1～X5c，在候选树复跑） | **11/11 PASS**（含按设计的 RED 边界用例 X1/X3b/X5c） | `evidence/r4-vh08-g3-r3/plan-11-probes-on-candidate.tap.log`；探针原样副本 `test/acceptance/r4-h08-g3-r3p/`（SHA-256 与批准方案 `7a74276...` 一致） |
| 独立验收探针（本报告新写，10 项） | **10/10 PASS** | `evidence/r4-vh08-g3-r3/independent-probes.tap.log`；探针源码 `test/acceptance/r4-vh08-g3-r3-independent-probes.test.mjs` |

**独立探针环境**：Windows + PowerShell 7.6.4，Node v22.23.2，`node:sqlite`（SQLite 3.51.3），本机时区 Asia/Shanghai（+08:00）；所有数据库为临时目录内的**真实 SQLite 文件**；存储层直接使用候选 HEAD 的真实 v3 代码（`openQqDurableStore`、`createQQOwnerBridge`、真实 guarded 长期记忆与约定内核）与固定 C08 提交的真实旧版生产桥模块；**仅替换外部消息通道**（`sendOwnerPrivate` 换为记录替身）与注入时钟；不联网、不写正式数据目录。

对 S06/S08/S16/T15 的核对：

- **S06 停止与未知结果**：在途已发起（普通/反思）在 prepare 时隔离为 `failed/outcome-unknown`，清正文、保留 `dispatched_at`，不重发、不记 `seen`、不占额度；已发起但未写发起标记的在途不会退回重发；迟到 `completeOutbox`/`failOutbox`（含 `uncertain`）均返回 `false` 且不改写隔离行/额度/`seen`。PASS（停写检查边界见 §1.3）。
- **S08 纠正和遗忘**：已删除记忆与已撤回约定的 `held` 反思在旧版 C08 运行期不可见、不被发送；再升级后以 `basis-invalid` 退役、零外发、零额度；同依据再次入队被判 `duplicate`，不复活。约定存储 `owner-agreements.json` 经历完整 prepare→authorize→reconcile 后字节与 SHA-256 不变，重启内核仍为 `revoked / revision 3`，重放旧 accept 事件不复活，修改请求得 `agreement-state-conflict`。PASS。
- **S16 升级和回退**：保留 `held`、隔离 unknown、`seen`（含旧版运行期 `legacy`）、额度、owner/group 日志；`reconcileRollback` 10 项连续性检查全部为真；旧版打开痕迹 `user_version=1` 被 `reopenedByOldCode` 检测并告警；重复 reconcile 状态不变。PASS（快照跨周期复用缺陷见 §1.3）。
- **T15 小范围切换与回退**：在途也可 prepare（先结算后交接），未授权闸门由 SQLite 触发器阻断旧版/裸 SQL 的一切 outbox 写入；授权后真实旧版只发送合法普通 `pending` 行一次，不发送 `held` 反思/unknown；无重复外发、日志与额度连续。PASS（协议只覆盖已运行 prepare 的库，见边界说明）。

### 1.2 剩余门禁问题：PR #73 固定 HEAD 常规 CI 仍为 FAIL（未通过）

- **CI 运行**（`head_sha=6069ccd55caf042d623d50267e29c4d1f8ed6df4`，`check-all (windows-latest)`）：
  <https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53004843025>
  结论 `completed / failure`，失败步骤「Syntax, patch coverage, privacy scan, offline tests」，其后 `verify-patch-apply` 与 AST 步骤按工作流 skipped。
- **失败门禁共 2 项（不是唯一 S11）**：
  1. **privacy-scan（3/4 门禁，exit 1）**：命中 3 处 `numeric-qq-in-docs`，全部来自候选自己的实现报告 `docs/testing/R4_H08_G3_R3_ROLLBACK_IMPLEMENTATION_20270101.md` 第 19 行（2 处）与第 140 行（1 处）——报告正文把公开的 GitHub Actions run id 写成裸 11 位数字/链接文字，被规则误判为疑似 QQ 号。
  2. **离线测试（4/4 门禁，exit 1）**：`tests 481 / pass 477 / fail 1 / skipped 3`；唯一失败为 `test/s07-s11-s14-missing-counterexamples.test.mjs:365` 的 S11 跨午夜静默窗口用例（`actual: undefined, expected: 'quiet-hours'`，UTC runner 时区依赖）；3 个 skip 为 `R2P-D1`、`R3-L1`、`R3-L2`（CI 无固定参考源）。
- **实现报告与实际 CI 不符（新发现）**：候选实现报告 §1 第 4 条与 §4.4 第 141 行称「`privacy-scan` 通过」「唯一失败为 S11」；实际固定 HEAD 的 CI 日志同时显示 privacy-scan 失败（3 处命中）。证据见 `evidence/r4-vh08-g3-r3/ci-head-failure-excerpt.log` 与 `ci-run-metadata.log`。
- **本地候选树 `check-all`（Asia/Shanghai）**：`privacy-scan` 同样 3 处命中失败；离线测试 `481 tests / 479 pass / 1 fail / 1 skip`，唯一失败是本机非管理员环境的既有符号链接用例 `qq-arch-upgrade.test.mjs:956`（`EBADF`，非本改动引入）。本地与 CI 均不能宣称 check-all 通过。证据：`evidence/r4-vh08-g3-r3/candidate-check-all-local.log`。
- **证据分支本地 `privacy-scan`**：仅仍报候选实现报告上述 3 处既有命中；本报告、独立探针、计划探针副本与全部证据日志新增文件零命中（`evidence/r4-vh08-g3-r3/privacy-scan-evidence-branch.log`）。本验收按任务要求未修改候选实现报告。

### 1.3 独立验收发现的缺陷、边界与建议（不影响上述 16/11/10 探针判定，但须登记）

1. **发现缺陷（建议合并前修复）：`snapshotDatabase` 跨回退周期静默复用旧快照**（VP-07 旧编号 VP-08）。
   - 复现：候选 `scripts/rollback-prepare.mjs` 中 `snapshotDatabase` 对默认路径 `<dbdir>/rollback-snapshots/qq-bridge.sqlite.rollback-snapshot.sqlite` 只要文件已存在且 `integrity_check=ok`+有 `outbox` 表，就直接返回 `reused:true`，不校验快照与当前库/当前周期的关系，且 `reconcile` 不清理旧快照。
   - 独立探针证明：完成第一轮回退（prepare→authorize→reconcile）并继续运行产生新数据后，第二轮用同一 `--backup-dir` 调用 prepare，返回 `ok:true` 且 `snapshot.reused:true`、快照 SHA 与第一周期相同；第二周期当前库有 3 行（a/b/c），所谓「迁移前快照」只有第一周期最早的 1 行（a），不含后来甚至第一周期新增的 b 与第二周期 c。若运维把该快照当成本次迁移前备份，会误导恢复/审计。
   - 影响与建议：同周期崩溃后复用是设计意图（候选 T2 已测），但跨周期复用不是；建议由实现者增加周期标识（如 meta 中记录库状态指纹/周期 id，不匹配则拒绝或要求显式新 `--backup-file`），至少在运维手册强制每周期使用唯一 `--backup-file` 且不得复用旧目录默认快照。
2. **已披露边界（运维前置条件，不可把 `prepare ok:true` 误报为安全停写证明）**：瞬时写锁检查无法证明空闲旧进程已停止（VP-06 旧编号 VP-07）。
   - 独立探针证明：① 真实 v3 桥连接空闲（无事务）时 `checkWriteStop` 仍返回 `ok:true`；仅当另一连接持有写事务时才按预期抛 `stop-write`（正对照）；② `checkWriteStop` 通过、快照之后，外部连接新插入的 `pending` 普通动作会在迁移/闸门之前进入库，prepare 仍返回 `ok:true`（`normalPending=2`，快照不含该行），授权后旧版可领取/发送该“停写后新动作”；③ 更直接场景：空闲的真实 C08 桥（无事务）存在时 `checkWriteStop` 通过；在 prepare 的停写检查后、v3 迁移前的窗口内 C08 发起 1 条外发（通道替身记录 1 条），随后 prepare 仍返回 `ok:true`，该行按旧版无发起标记隔离为 `outcome-unknown`（保留正文清空、不占额度、不伪造 `seen`），授权后旧版不再重发。
   - 结论：`checkWriteStop` 是「执行瞬间无其他写事务」的客观检查，不是停写完成证明；候选实现报告 §5 第 2 条与工具头注释已如实披露。运维必须先关闭所有新旧进程/停止触发并留存进程/服务证据，再执行 prepare；报告与回执不得把 `ok:true` 写成已证明旧进程停止。
3. **其他已观察边界（与候选声明一致）**：
   - 从未迁移/未建立闸门的旧库直接启动旧版无法被工具拦截（VP-09 旧编号 VP-10；亦由候选 L2/R3-P X5c 复现）：真实 C08 在全新 v1 库直接发送 2 条（普通+无依据反思）成功；`riskScan` 列出 `user-version-not-v3`、`schema-floor-below-v3`、`outbox-columns-missing`、`gate-not-armed`、`gate-triggers-missing-or-invalid`；`reconcileRollback` 以 `phase=reconcile` 拒绝；事后 v3 迁移只留下 2 条 `legacy` seen，outbox 空，正文与发起事实不可还原。
   - 旧版在闸门武装但未授权期间提前打开数据库会把 `user_version` 写回 1，`authorizeRollback` 会因 `user-version-not-v3` 拒绝（fail-closed）；重跑 prepare 用 v3 重开恢复版本并检测 `reopenedByOldCode` 后可授权（VP-04 旧编号 VP-05）。
   - `reconcileRollback` 先解除闸门再以 v3 重开；若重开失败会留在「闸门已解除、未核对」状态（候选代码已注明该窗口，建议运维保留快照并在失败时按事故处理）。重复 reconcile 第二次 `oldCodeDetected=false`（仅首次重开检测旧版痕迹）。
   - 旧版 C08 遗留的无依据反思（`basis=''`）在风险扫描中仅计数 `unboundReflections`、不阻塞交接；再升级 v3 以 `basis-invalid` 退役零外发（候选 X2b 已测）。
4. **失败与恢复路径复核**（VP-05、VP-10 旧编号 VP-06/VP-12）：分阶段崩溃（停写检查/快照后、迁移后、结算后、武装后）重跑幂等；重复授权返回 `already-authorized`，授权后 prepare 返回 `noop-already-authorized` 且不改库；重复解除闸门第二次为空操作；快照路径与源库相同、既有快照损坏均 fail-closed；结算失败（触发器模拟）整事务回滚（已隔离更新一并回滚）；闸门同名冲突触发器导致整套 DDL/标志回滚不留半套闸门；移除故障后重跑成功。

## 2. 固定对象与核对

| 对象 | 提交 SHA |
| --- | --- |
| PR #73 HEAD（被测候选） | `6069ccd55caf042d623d50267e29c4d1f8ed6df4` |
| PR #57（开发基线） | `b5c4040147339f973b13aafeda06c07a6130cffd` |
| 批准回退方案 | `7a742768ba28e635a7aca99e9b0467d1d28ba043` |
| PR #47（S11 夹具修复） | `28baedc29dfd3abae94647c1df53ab135b702717` |
| C08 固定旧版参考源 | `cc63507703268756d1e9bd59f92fba08698e53ba` |
| 读取时 main | `4a5143fd6176dbcc0b86119107a9f566186d3b60` |
| PR #50 v2 参考源（11 项应套用） | `aed4a98cdf120297fbed75d469f1ce2044f65fb9` |

验收期间各工作树核对：`wt-candidate` = `6069ccd...`（干净无改动）；`wt-baseline` = `b5c4040...`；`wt-plan` = `7a74276...`；`wt-main` = `4a5143f...`（均干净）；证据分支 `wt-accept` 基于 `6069ccd...`，仅新增本报告、独立探针文件与 `docs/testing/evidence/r4-vh08-g3-r3/` 证据。

## 3. 独立探针与覆盖矩阵

独立探针文件：`test/acceptance/r4-vh08-g3-r3-independent-probes.test.mjs`（10 项，编号保留合并后的原规划号，VP-03/VP-11 未单独列项）。

| 探针 | 覆盖验收点 | 关键断言/结果 |
| --- | --- | --- |
| VP-01 全链路 | 真实 SQLite + 真实 v3 生产桥 + 固定 C08 生产桥；普通与反思不盲重发；停写/快照/迁移/结算/风险/闸门/授权/再升级；删除/撤回不复活；崩溃/迟到/重复/连续 | PASS。v3 预置已送达普通 1、已发起在途普通 1、已发起在途反思 1、held 反思 3（删除/撤回/有效）、pending 普通 1；快照为迁移前状态（含在途正文与 dispatched 标记、SHA 与落盘一致）；结算 2 条 unknown 保留发起标记；未授权时裸 SQL 的 INSERT/UPDATE/DELETE 全被闸门拒绝；授权后真实 C08 只发合法 pending 1 条（普通），held×3/unknown×2/已删/已撤回均未发送，额度 1→2、`seen` sent1+legacy1；重复 flush 0；旧版运行后 prepare 为 no-op 且 `user_version` 保持 1；旧版存储迟到 complete 不写 `seen`；reconcile 10 检查全真、`oldCodeDetected=true`、`newUnknownIds=[]`、日志/额度/seen 保持；v3 再升级逐条 flush：2 条被删/撤回反思各 `basis-invalid` 退役零外发，有效反思恰发 1 次（额度 2→3，`seen` sent2+legacy1+basis-invalid2），再 flush 0；旧对象再次通知判 duplicate 不复活；v3 迟到 complete/fail/uncertain 全 false，不改 unknown/seen/额度。 |
| VP-02 结算矩阵 | 全部在途动作结算、幂等、失败守卫、迟到回执 | PASS。`settleInflightForHandover` 对 sending/held×dispatched>0→unknown(2 条，保留发起标记)、sending 未发起→pending 退避、已领取 held 未发起→保持 held 释放租约、未领取 held/pending/failed 不动、已有 unknown/failed 不改写；第二次全 0 且表逐字节不变；对 unknown/pending/未领取 held/failed other 的 `completeOutbox`/`failOutbox`/`markOutboxDispatched` 全拒绝且不改库；结算后领取顺序仅为合法 pending/held（P、SU、HU、H0），unknown/failed 永不领取。 |
| VP-04（原规划 VP-03） v1 直迁 | 旧版 C08 形状库迁移、在途未知、pending 保留 | PASS。真实 C08 桥造 1 条无回执在途 sending + 1 条 pending；prepare 快照 `userVersion=1`、迁移 `legacyInFlightQuarantined=1`、首次迁移不算 `reopenedByOldCode`、风险清零、unknown 清正文、pending 保留；快照 SHA 与文件一致；结算重跑全 0；授权后 C08 只发 pending 1 条，unknown 不重发。 |
| VP-05（原 VP-04） 闸门授权边界 | 未授权旧版不能写；授权后只执行合法内容；旧版提前启动留痕阻断授权；恢复后再升级授权 | PASS。武装未授权时真实 C08 `queueProactive` 抛 `rollback-gate`、`flushProactive` 拒绝且 0 外发，outbox 行不变；旧版打开后 `user_version=1` 导致 `authorizeRollback` 以 `user-version-not-v3` 拒绝且授权标志保持 0；重跑 prepare 检测 `reopenedByOldCode=true` 并恢复 v3 后授权成功、旧版发 1 条合法普通；另库验证未武装授权被拒（`gate-not-armed`/`gate-triggers-missing-or-invalid`）、带依据反思暴露 `bound-reflections-exposed`、已发起/未发起在途 `inflight-dispatched-unknown`/`inflight-undispatched-sending` 全部阻塞；武装期间删 outbox 也被拒绝；缺一条触发器仍拒绝授权；重武装后授权成功。 |
| VP-06（原 VP-05） 崩溃与重复操作 | 崩溃重试、重复授权、重复解除闸门、重复 reconcile、状态连续 | PASS。停写检查/快照后、迁移/结算后（未武装）重跑 prepare 复用同快照同 SHA（`reused=true`）并完成武装；已武装重跑幂等无重复触发器；重复授权 `already-authorized`、授权后 prepare `noop-already-authorized` 且快照 null；授权前后全库 dump 不变；重复 `releaseRollbackGate` 第二次空操作；重新武装→授权→reconcile 首轮 `reconciled`（10 检查真，`oldCodeDetected=false`），二次 `already-reconciled` 且库 dump 不变；可再次 prepare 进入下一轮。 |
| VP-07（原 VP-06） 停写边界 | 瞬时写锁无法证明空闲旧进程已停止；避免误报安全交接 | PASS（按边界观察断言）。空闲 v3 连接时 `checkWriteStop ok:true`；另一连接持写事务时抛 `stop-write`；停写检查后外部插入新 pending 进入 prepare 且 `prepare ok:true`；空闲 C08 在 prepare 窗口内真实外发 1 条，prepare 仍 `ok:true`，该行被隔离 unknown（清正文、不写 seen、不占额度），授权后旧版不再重发；证明 `prepare ok` 不等于停写已生效。 |
| VP-08（原 VP-07） 快照复用 | 同周期复用、损坏 fail-closed、跨周期旧快照缺陷 | PASS（缺陷复现）。同周期既有完整快照 `reused=true` 不含新增行 b；损坏快照文件抛 `phase=snapshot` 且不被覆盖；跨周期第二次 prepare `reused=true`、SHA 为第一周期最早快照、快照只有 a、当前库 a/b/c，`ok:true`。 |
| VP-09（原 VP-08） 撤回约定 | 撤回约定不因回退/再升级复活 | PASS。真实 `life-agreement-kernel` + `createOwnerAgreementApplication` 完成 accept→revise→revoke（revision 3，`status=revoked`）；完整回退周期后 `owner-agreements.json` 字节与 SHA 不变；重启内核仍 revoked；重放旧 accept 不复活（`status=revoked,currentRevision=3`）；以旧版本修订得 `agreement-state-conflict`，文件不含被撤回内容。 |
| VP-10（原 VP-09/12） 未迁移旧库与失败路径 | 旧库绕过工具直启风险；快照/结算/闸门失败原子回滚与修复重跑 | PASS（含 RED 边界）。全新 v1 库直接真实 C08 发送 2 条成功；riskScan 给出 5 类阻塞项；reconcile 以 `phase=reconcile` 拒绝且不改库；事后 v3 迁移 `reopenedByOldCode=false`、只留 2 条 `legacy` seen、outbox 空。另验证快照路径等于源库被拒；结算失败触发器使结算事务整体回滚（SD 隔离与 SU 更新都不落库、租约保留）；闸门同名冲突使 DDL/标志回滚不留半套；移除故障后重跑均成功。 |

## 4. CI 说明、S11 时区矩阵与 PR #47 临时树兼容性

- **固定 HEAD CI 事实**：见 §1.2；日志节选 `evidence/r4-vh08-g3-r3/ci-head-failure-excerpt.log` 与完整元数据 `ci-run-metadata.log`。
- **候选原树 S11 多时区（只给子进程设 `TZ`，不改系统时区/候选文件）**：

| TZ | 结果 |
| --- | --- |
| UTC | 13 tests / 12 pass / 1 fail（复现 CI 失败） |
| Asia/Shanghai | 13 / 13 pass |
| America/New_York | 13 / 13 pass |
| Pacific/Kiritimati | 13 / 13 pass |
| Pacific/Pago_Pago | 13 / 13 pass |

  证据：`evidence/r4-vh08-g3-r3/candidate-s11-*.tap.log`。仅 UTC 复现失败，不能笼统说所有非 +08 时区失败。

- **PR #47 测试 hunk 在独立临时树验证（仅本地临时树，未改候选代码/正式 CI/全局时区）**：
  - PR #47 仅改 `test/s07-s11-s14-missing-counterexamples.test.mjs`（+65/−30）；候选该文件 blob `9f9ce3ae734e3b69c56e58d717f17fd1f0769d17`，PR #47 blob `9c39e99ee16b37c8aff3faf4903347e77fe80885`；PR #47 父提交 = C08 `cc63507...`，故与 PR #73 候选该文件父版本一致。
  - 在候选副本 `tmp-tree-47` 上：`git apply --check`（对候选 worktree 干跑）exit 0；`git apply --reverse --check` exit 0；应用后文件 blob 与 #47 完全一致；证据 `evidence/r4-vh08-g3-r3/tmp47-compat.log` 与 `pr47-test-hunk.patch`。
  - 临时树 S11 单文件在 UTC / Asia/Shanghai / America/New_York / Pacific/Kiritimati / Pacific/Pago_Pago 均 **13 pass / 0 fail**（`tmp47-s11-*.tap.log`）。
  - 临时树全量离线测试（TZ=UTC，设 `R3_C08_DIR`）：`481 tests / 479 pass / 1 fail / 1 skip`，唯一 fail 仍为本机环境符号链接 `EBADF`（`qq-arch-upgrade.test.mjs:956`），skip 为 `R2P-D1`（env 未设）；S11 已通过（`tmp47-all-tests-utc.log`）。
  - 临时树 `privacy-scan` 仍 3 处命中（未改候选实现报告 docs，`tmp47-privacy-scan.log`）。
  - **边界声明**：以上临时树 PASS 只证明已独立验证的 #47 测试 hunk 与 #73 可干净兼容、S11 多时区通过；**不能写成原 HEAD CI 通过，也不能写成临时树 check-all 全绿**。正式 CI 要变绿仍需实现者修正实现报告导致 privacy-scan 命中的文字并合入获批的 S11 夹具修复后重跑原 HEAD CI。

## 5. 证据清单（`docs/testing/evidence/r4-vh08-g3-r3/`）

- 探针结果：`candidate-16-probes.tap.log`、`plan-11-probes-on-candidate.tap.log`、`independent-probes.tap.log`、`evidence-branch-16-probes.tap.log`、`evidence-branch-11-probes.tap.log`。
- 候选本地门禁：`candidate-check-all-local.log`（已脱敏本机临时目录路径）、`privacy-scan-evidence-branch.log`。
- CI：`ci-head-failure-excerpt.log`、`ci-run-metadata.log`。
- S11 多时区：`candidate-s11-{UTC,Asia_Shanghai,America_New_York,Pacific_Kiritimati,Pacific_Pago_Pago}.tap.log`、`tmp47-s11-*.tap.log`。
- PR #47 临时树：`tmp47-compat.log`、`pr47-test-hunk.patch`、`tmp47-all-tests-utc.log`（已脱敏）、`tmp47-privacy-scan.log`。
- 独立探针复跑命令：在被测树或证据分支根目录执行（设置 `R3_C08_DIR` 指向固定 C08 参考源）
  `node --test --test-concurrency=1 test/acceptance/r4-vh08-g3-r3-independent-probes.test.mjs`
- 16 项探针复跑命令（候选树或证据分支根目录，设 `R3_C08_DIR`）：
  `node --test --test-concurrency=1 test/acceptance/r4-h08-g3-r3-rollback/tool-protocol.test.mjs test/acceptance/r4-h08-g3-r3-rollback/store-defenses.test.mjs test/acceptance/r4-h08-g3-r3-rollback/legacy-bridge.test.mjs`
- 11 项探针复跑命令（证据分支根目录，`R3P_V3_DIR` 指向被测候选树，`R3P_V2_DIR`/`R3P_C08_DIR` 指向固定参考源）：
  `node --test --test-concurrency=1 test/acceptance/r4-h08-g3-r3p/x1-v2-direct-rollback.test.mjs test/acceptance/r4-h08-g3-r3p/x2-v3-migrated-rollback.test.mjs test/acceptance/r4-h08-g3-r3p/x3-inflight-boundaries.test.mjs test/acceptance/r4-h08-g3-r3p/x4-settlement-failure.test.mjs test/acceptance/r4-h08-g3-r3p/x5-protocol-dryrun.test.mjs`
