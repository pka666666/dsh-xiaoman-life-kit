# R4-V06 独立验收报告：S06 备份恢复与偶发失败候选（2026-12-30）

## 0. 结论

**独立验收结论：不通过（退回）。** 本结论只针对固定候选 `3b5b6b55d97a9341cb021d7d66b38d3c030a3f69`，不改变 T08/T13 或任何整体状态。

核心缺陷「普通恢复把当前删除账本清空、已删除身份记忆复活」确已真实复现并于候选修复；锁所有权、rename 故障诊断与发行补丁链也得到独立复验。但候选仍存在可复现的**未删除记忆被误删**、**锁 token 写入失败后锁未清理**，且候选的 `check-all` 门禁实际失败（隐私扫描）；另一个公开的长期记忆恢复方法仍直接复活删除项。候选报告称「4/4 门禁通过」与本次独立运行不符。

| 范围 | 结论 |
| --- | --- |
| 普通 `restoreLifeMemoryBackup` 不再复活当前删除项、保留未删除项 | 已修复（F1/F2/F3/F8） |
| 普通恢复与冷回退的删除语义一致 | 部分一致；两者共用同一规则，但该规则会过度删除（F4/F6） |
| 未删除的合法记忆不被误删 | **失败**（F4/F6） |
| 备份锁所有权与失败清理 | 所有权释放通过（B3）；锁写入失败清理**失败**（B7） |
| 同秒备份、故障注入、发行补丁链 | 同秒/压力/补丁链通过；`check-all` 隐私扫描**失败** |
| 另一公开恢复路径 `long-term-memory.restoreBackup` | **失败**（F7；仓库内未发现生产调用者，仍属未覆盖的公开恢复入口） |

## 1. 验收对象、基线与环境

- 仓库：`pka666666/dsh-xiaoman-life-kit`
- 候选分支：`codex/s06-backup-recovery-`（远端分支名带日期后缀）
- 候选 HEAD：`3b5b6b55d97a9341cb021d7d66b38d3c030a3f69`（`fix(recovery): preserve identity deletions on restore`）
- 基线：`0f4853bf9f7ce2001dd99f496f145f3d6c8024fc`；`git merge-base --is-ancestor` 确认为候选祖先，候选相对基线 1 个提交、10 个文件变化
- 控阅实现者报告：[S06_BACKUP_RECOVERY_20261230.md](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/3b5b6b55d97a9341cb021d7d66b38d3c030a3f69/docs/S06_BACKUP_RECOVERY_20261230.md)
- 最新 main 核对点：`26d0258c4f0ae43e1ecf587f8b9b952436b8ab51`；`management/status` 核对点：`ce68e9b2302c1ed755be1fbff67e3f98997fae59`（只读，未修改管理状态分支）
- 环境：Windows、Node `v24.22.3`、Python `3.15.2`、PortableGit；工作区与生产 profile/记忆/账号完全隔离
- 证据等级：**L0 离线测试 + 隔离真实文件系统 + pinned 上游 `life@2.8.7` / `onebot@0.12.1` + 发行补丁链**；不是生产 Host、真实渠道或实机验收

## 2. 独立复验结果总览

| 复验 | 命令（工作区为候选解压树或 verified stage） | 结果 |
| --- | --- | --- |
| 全量离线门禁 | `node scripts/check-all.mjs` | **exit 1**；语法通过、补丁覆盖通过、设计锁定通过、离线测试 388/388 通过；**隐私扫描 8 处失败** |
| 隔离恢复探针 | `node scripts/verify-recovery.mjs --upstream <pinned-upstream>` | exit 0；输出 `9 PASSED, 0 FAILED`，随后打印未 await 的隔离版本切换 PASS（共观察到 10 项 PASS）；staging `{"total":91,"same":91,"missing":0,"different":0,"errors":0}` |
| 发行补丁/依赖审计 | `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned-archives>` | 通过；Life 55 文件、OneBot 36 文件逐字节一致；AST `nodes=441, edges=1108, unresolved=0, external=666, dynamic=4, cycles=2`，`forbidden=[]`、`expandedCycles=[]` |
| 独立功能探针 | `node r4-v06-functional.mjs <verified-stage>` | **候选 5/8 通过（F1/F2/F3/F5/F8）**；F4/F6/F7 失败；基线 2/8 通过（仅 F5/F6） |
| 独立备份/锁/故障探针 | `node r4-v06-backup.mjs <verified-stage>` | **候选 7/8 通过**；B7 失败；基线 3/8 通过 |
| 候选分支 CI | GitHub API 查询候选 SHA 的 check-runs / workflow runs | 0 条；候选尚无 CI 结果 |
| 旧 CI 偶发 | 见 §5 | attempt 1 失败、attempt 2 未改代码成功；**根因仍未知** |

## 3. 功能复验细节

所有功能探针都先在隔离目录真实落盘 `long-term-memory/dafeiyu.json`，用候选/基线的 `createLifeMemoryBackup` 生成旧备份，再通过**普通入口 `dataBackup.restoreLifeMemoryBackup(dataDir, oldBundle)`** 恢复并读回真实文件。F5/F6 走冷回退 `protectMemoryRollbackFiles`；F7 走 `createLongTermMemory()` 返回的公开 facade 方法 `restoreBackup`。没有用 helper 代替普通恢复入口。

| 编号 | 场景 | 候选观察 | 基线观察 | 判定 |
| --- | --- | --- | --- | --- |
| F1 | 当前删除 `mem-deleted-1`，旧备份有该记忆和 `mem-keep-1`；调用普通入口 | 恢复后 memories `["mem-keep-1"]`，deleted `["mem-deleted-1"]` | memories `["mem-deleted-1","mem-keep-1"]`，deleted `[]` | 候选修复 |
| F2 | 当前删除 `mem-current-deleted`，旧备份自带删除 `mem-backup-deleted`，两边账本合并 | deleted 同时含两者，memories 保留 `mem-keep-2` | 仅保留备份侧账本，当前删除丢失 | 候选修复 |
| F3 | 当前无 ID 的旧格式墓碑按规范化文本阻止旧备份同文复活 | 旧记忆移除、正常项保留、deleted 保留 | 旧记忆复活、deleted 被清空 | 候选修复 |
| F4 | **同文不同 ID**：当前删除 `mem-deleted-4`，旧备份有 `mem-other-4` 同文本但不同 ID 的合法记忆；普通入口 | memories `[]`，**`mem-other-4` 被误删** | memories 两项都在（但同时复活删除项） | **候选失败** |
| F5 | 冷回退路径的普通删除场景 | 删除项不复活、账本和保留项均在 | 同左 | 通过 |
| F6 | 冷回退路径的「同文不同 ID」场景 | memories `[]`，**`mem-other-6` 被误删** | memories 含 `mem-other-6` | **候选新增回归**（基线冷回退只按 ID 匹配） |
| F7 | facade `long-term-memory.restoreBackup(oldIdentityBackup)`，当前已删除 `mem-deleted-7` | memories 复活两项，deleted `[]` | 同左 | **两条候选都失败，未处理** |
| F8 | 当前身份文件损坏（非 JSON）时普通恢复 | 抛错，原文件字节不变（fail closed） | 不读取当前文件，直接覆盖成功 | 候选修复 |

**根因（F4/F6）**：`overlay/dsh-dafeiyu-life/lib/identity-memory-restore.mjs` 把**所有**墓碑的文本放进 `deletedTexts`（第 14–18 行），随后对每条 incoming 记忆先用 ID 匹配、再用文本匹配；因此一个带 ID 的删除墓碑会连带删掉同文但不同 ID 的未删除记忆。该「同文不同 ID」状态通过了 `createLifeMemoryBackup` 与恢复校验（未触发 schema 拒绝），不是非法夹具；实现与其报告「以 id 为主键；旧格式无 ID 时以规范化文本为键」不一致。冷回退在基线只按 ID 匹配，候选统一到该 helper 后反而引入过度删除。建议仅当墓碑或待恢复记录**至少一方无 id**时才走文本回退。

**F7 说明**：`restoreBackup` 是 `createLongTermMemory` 对象的公开方法（`lib/long-term-memory.mjs:768`），但全量 `dsh-dafeiyu-life` 包中未发现该方法的其他调用者；因此按「未覆盖的公开恢复入口/语义不一致」报告，不把它单独当作现有生产 UI 主路径已损坏。它与 T08/T13「恢复备份时重放删除/撤回决定」的要求不一致。

## 4. 备份锁、故障清理与同秒复验

| 编号 | 场景 | 候选 | 基线 |
| --- | --- | --- | --- |
| B1 | 同秒 12 次备份，命名 `stamp`…`stamp-12`、latest 数值排序、无锁/暂存残留 | PASS | PASS |
| B2 | 同秒压力 1000 次，1000 个目录、0 failure、无残留 | PASS（约 11.5 s） | PASS（约 13.0 s） |
| B3 | 真实 `runBackup` 运行中用故障注入把锁替换为继任 owner token；结束时不得删除继任锁 | PASS：继任锁仍在 | FAIL：锁被旧调用删除 |
| B4 | `renameSync` 注入 `EPERM`（提交阶段） | PASS：`phase=commit,errorCode=EPERM`，锁与 staging 清理 | FAIL：无 phase/errorCode（清理本身通过） |
| B5 | `writeFileSync(manifest)` 注入 `EIO` | PASS：`phase=manifest,errorCode=EIO`，清理干净 | FAIL：无 phase/errorCode（清理本身通过） |
| B6 | `mkdtempSync` 注入 `EACCES` | PASS：`phase=create-staging,errorCode=EACCES`，锁清理 | FAIL：无 phase/errorCode（清理本身通过） |
| B7 | **打开锁文件后、写入 token 时注入 `EIO`**；随后再做一次正常备份 | **FAIL**：返回 `phase=lock,errorCode=EIO`，但留下空/坏的 `.memory-backup.lock`；重试得到 `busy:true, reason=another-backup-running`（直到 6h 陈旧回收） | 清理通过：锁被释放、重试成功（仅缺 phase/errorCode） |
| B8 | 新鲜他人锁返回 busy 且不删除；7h 前陈旧锁可回收 | PASS | PASS |

B7 是候选新增的失败清理缺口：`releaseMemoryBackupLock` 依赖读回完整 JSON 的 `token` 才能删除；锁刚刚由本次调用创建但 token 还没成功写入时，JSON 读取/解析失败，`finally` 就留下了自己的锁。基线无条件删除自己刚创建的锁，因此该场景清理成功。建议在 token 写入失败或文件为空/不完整时，仍按本调用明确持有的创建事实安全回收；同时保留「不删继任 owner 锁」的约束。

## 5. 旧 CI 偶发与候选 CI

- 旧 CI run（测试记录）：[GitHub Actions run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341)。API 显示 head `c5b3399585d95520dbb6e1817dc16237dfe6de7d`、branch `codex/t07-joint-replay-`（带日期后缀）、`run_attempt=2`、conclusion `success`。
- attempt 1 job（测试记录）：[失败 job](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341/job/162948559585)，步骤 `Syntax, patch coverage, privacy scan, offline tests=failure`，后续 pinned patch/AST 步骤 skipped。具体到 `test/memory-backup.test.mjs:147` 的 `r.ok=false` 来自既有 T07 回填记录（本机无管理员权限读取原始 job log，未取得更低层 `reason/errorCode`）。
- **根因仍未确认**。本机同秒 1000/1000 在候选和基线都通过，只能说明压力样本未复现，不能关闭旧 CI 偶发；新增的 `phase/errorCode` 与完整失败对象断言是定位改进，不是根因修复。
- 候选 SHA 的 GitHub check-runs=0、workflow runs=0；候选报告「候选 Windows CI 待推送后触发并记录」与现状一致，本次也没有候选 CI 可核。

## 6. 发行一致性与门禁

- 从 pinned 上游重建 verified staging（`prepare_stage`）后，候选 `overlay/` 中全部文件与 staging 内文件哈希一致；`verify-patch-coverage` 通过；`verify-patch-apply` 通过。仅三个文件段进入 `final-sync.patch`，另修正既有 `qq-proactive-outbox.mjs` hunk 计数。
- `check-all` 的离线测试：61 文件、388/388 PASS；语法 181 文件通过；设计基线锁定通过。
- **但 `privacy-scan` 8 处命中使 `check-all` 退出 1**：均为 `numeric-qq-in-docs`，原因是候选新增/修改文档把 GitHub Actions run/job 纯数字 ID 写在行内（`docs/PROJECT_PROGRESS.md` 3 处、`docs/S06_BACKUP_RECOVERY_20261230.md` 5 处）。基线同一扫描为 exit 0、无命中。候选报告称隐私扫描通过，本次无法复现；该门禁失败需要修复后再交付。
- 证据质量备注：`scripts/verify-recovery.mjs` 的「隔离版本切换与回退」`checkAsync` 调用未 `await`，输出在总结之后才打印 PASS；若该断言失败可能不进退出码。本次该项实际通过，但脚本顺序/收尾判断不可靠，建议补 `await`。

## 7. 给实施者的最小退回项

1. 修 `identity-memory-restore.mjs` 的文本回退条件：**ID 为主键，只在旧格式缺少 ID 时按规范化文本**；补普通入口与冷回退的「同文不同 ID、只有一项被删除」反例。保持 F1/F2/F3/F5 通过。
2. 修 B7：锁 token 写入失败/部分写入时仍回收本次调用创建的锁，并保证不清除继任 owner 的锁；补通过真实 `runBackup` 注入的反例。
3. 修隐私扫描 8 处命中（用完整 Actions URL 替代裸数字 ID 或按现有规则调整文档），重新跑 `check-all` 并给出真实输出。
4. 明确 `long-term-memory.restoreBackup` 是否属于本轮恢复范围；若属于，必须同样重放当前删除账本；若不属于，需在主控任务记录中列明未覆盖范围，不得宣称不同恢复路径一致。
5. 候选 Windows CI 仍需运行并保留 `phase/errorCode`/完整失败对象；旧 CI 偶发生根因未证前不得关闭 T13 同秒偶发项。

## 8. 复现材料

- 独立探针脚本（在验收分支 `docs/current/testing/r4-v06-evidence/`）：
  - `r4-v06-functional.mjs`：8 项功能探针，覆盖普通入口、冷回退、facade restoreBackup 与损坏当前文件 fail-closed。
  - `r4-v06-backup.mjs`：8 项锁/同秒/故障注入探针（含 1000 次同秒压力）。
  - `build_stage.py`：用 `XIAOMAN_UPSTREAM` + `prepare_stage()` 生成 verified staging。
- 运行顺序：先对候选/基线分别构建 staging；分别以 stage 根目录调用两段探针；基线对照仅用于确认修复前失败与回归。所有探针只写临时目录并清理，无生产数据、无真实外发。
- 证据等级限制：上述均为隔离验证，不等同生产 Host、真实 profile 恢复或 S15/S16 实机；本次未做生产改动、未合并、未部署、未修改被测候选提交。

## 9. 任务卡状态建议（由主控维护，本报告不直接改状态）

R4-V06：**独立验收未通过，退回**。C06b 的普通恢复主缺陷修复可保留为候选增量；在其修复 F4/F6/B7/隐私门禁及说明 F7 前，不建议登记通过或放行 T08/T13。
