# R4-V06-R5 独立验收报告：PR #65 旧记忆迁移与备份恢复一致性修复

**结论：FAIL（不通过，退回修复）。阻断项 B-R5-1：旧版合法历史备份（空 canonical 占位 + 原始旧 session 文件）恢复后合法记忆静默丢失，不能区分真实空账本与空占位文件。**

- 任务：R4-V06-R5｜记忆恢复一致性独立验收（T13/S16 备份恢复，关联 T08/S08 删除与恢复）
- 固定候选：PR [#65](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/65) `f8664335fc0616b637ca2648a1166a8eb12aa13e`（tree `a98ed74ca46069732a02c8f006b8b2609d90ef3a`；父提交 PR #58 `dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`，parent #51 `71054799ba47807504187a1fde5c822de5e2420c`）
- 开发基线：PR #58 `dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`（tree `2f28a53d8a4c9cc8a921f3d911442349e8a53e1c`）
- 上轮退回报告：PR #62 `6ff5718b8dd30ea14a80445cee029c62fd988185`
- PR #60 `44a050cf264aa415bf514ba17ff4342dfab82d8b` 仅作历史对照，未作为待合并候选或复用输入（本轮不重跑 #60）
- 管理 main 核对：`bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f`；management/status 核对：`7588abaa843364a94373e08f769a3441455fa831`；锁定设计 01 blob `8b87958f6ece32057a82e15c7af890ee0e6745ad`、02 blob `75aaffc5c27c726ce166f43613b59173701d7937` 未变（候选 `check-all` 设计锁定检查通过，候选增量未触碰锁定设计/management/status）
- 环境：Windows 11（NT 10.0.26100.0）x64，真实 NTFS 临时目录；Node v22.23.4（本机仅有此版本；Node 24 由固定 HEAD Windows CI 覆盖）；Python 3.13.12；Git 2.55.0.windows.3；固定上游归档 `dsh-dafeiyu-life@2.8.7` sha256 `c7d3a617…57b87`、`dsh-onebot-qq@0.12.1` sha256 `6d7ca869…0aad3`
- 范围：仅隔离 staging / 合成数据，未接触真实 profile、账号、记忆或凭据；未修改候选产品代码；未合并、未部署、未真实外发；不放行 T08/T13。

## 1. 结论摘要

| 验收项 | 结论 | 关键证据 |
|---|---|---|
| 上一轮阻断 B-R4-1 复现与修复（混合大小写旧 session 排序/身份） | PASS | 基线 24 项 22/24（N-02e/N-02f FAIL，迁移/备份选出 `from-a`/`from-B`，删除后恢复 `textResurrected:true`）；候选 24/24，同场景 `from-B` 一致、删除不复活 |
| 开发方 24 项对抗测试复跑 | PASS | 候选 24/24（Node 22.23.4）；基线 22/24 |
| 独立 25 项反例（含历史空占位备份合法记忆恢复） | **FAIL（20/25）** | 5 项 H-01/H-02/H-05/H-06/H-07 同根因失败：占位 + 旧源恢复后合法记忆丢失（阻断 B-R5-1）；基线 15/25（同 5 项 + 排序/身份 5 项） |
| 三入口（普通恢复/冷回退/公开 facade）恢复语义 | 快照恢复 PASS；历史备份 **FAIL** | 快照类超限/损坏/墓碑/同文异 ID 语义三入口一致；历史占位 + 旧源三入口“一致地得到空账本”，均丢失合法记忆 |
| 超限、损坏账本、删除墓碑、同文不同 ID、旧 session 迁移 | PASS | V-01～V-04、O-01～O-08、开发 24 项 N-01/N-02/N-03/N-08、read-save 4 类均通过 |
| 恢复失败原子性/不改写活体 | PASS | V-05～V-08：提交故障回滚字节一致、EPERM 不改写活体、隐式迁移 EPERM 无半成品/临时文件、双故障抛 AggregateError；无残留 |
| Windows EPERM、有界重试、并发、停止写入、异常清理 | PASS（限定） | 锁 8/8、重试 8/8、同秒压力 1000/1000、受控三进程 1 成功+2 busy、运行时并发 2 case 无损坏/复活/残留；停写 fence/检查点阻断普通恢复；瞬时 EPERM 仍出现（旧根因未证） |
| 发行补丁、check-all、AST、固定 HEAD Windows CI | PASS | 发行补丁 55+36 文件逐字节一致；check-all 401/401；AST 441 节点/1110 边/0 unresolved/2 既有环，forbidden/expandedCycles/boundaries 空；CI run `52973…9567`（head `f8664335…`，pull_request）success，job `check-all (windows-latest)` 全步骤 success（Node 24） |
| 原 13 项对抗、PR #49 15 项、PR #40 功能/备份 8+8、一致性脚本、verify-recovery | PASS | 候选 13/13、15/15、8/8、8/8、12/12、13/13×2；基线对应 13/13、15/15、8/8、8/8、8/12、13/13×2 |
| 新回归/架构越界 | 无新增越界 | 候选增量仅排序/确定性身份修复与回归脚本；无新模块/依赖/持久库；阻断为 #51/#58 遗留的备份恢复路径缺陷，本轮任务明确要求检查该场景而候选未处理 |

## 2. 阻断项 B-R5-1：旧版合法历史备份（空 canonical 占位 + 原始旧源）恢复丢失合法记忆

### 2.1 事实与复现

旧版构建（上游 `dsh-dafeiyu-life@2.8.7` 原样，以及 PR #58 之前的本仓库版本）从 legacy-only 配置目录（只有 `long-term-memory/session-*.json`、无 canonical）导出备份时，`buildLifeMemoryBackup` 会把 `long-term-memory/dafeiyu.json` 写成 `emptyIdentityMemorySnapshot()` 占位，并同时保留原始旧 session 文件。此类备份是合法历史备份。

候选的 `identityBackupFiles(files)`（`data-backup.mjs`）在 `long-term-memory/dafeiyu.json` 键存在时立即 `return files`，不再适配旧源。于是恢复该备份时：

| 场景 | 基线 #58 | 候选 #65 | 独立探针 |
|---|---|---|---|
| 普通恢复（新活体目录）：占位 + 旧源内含 2 条合法未删除记忆 | restored canonical 0 条、`list()` 空 | 同样空 | H-01 FAIL（基线同） |
| 冷回退镜像 `protectMemoryRollbackFiles`：同一备份 | 目标 canonical 0 条 | 同样 0 条 | H-02 FAIL（基线同） |
| 旧源无 canonical 键（仅 session 文件）时普通/冷恢复 | 2 条记忆均恢复 | 2 条记忆均恢复 | H-03 PASS（对照，证明适配器本身可用） |
| 占位 + 旧源 + 活体已有合法空账本墓碑（删 1 留 1） | 只保留墓碑、0 条记忆（被删文本不复活，但另一条合法记忆也丢） | 同左 | H-05 FAIL（基线同；`noResurrect:true`、`recoversOther:false`） |
| 占位 + 旧源恢复到已有活体记忆的目录（1 条活体记忆 + 1 墓碑） | 活体记忆被替换为 0 条；墓碑保留 | 同左，备份内 2 条合法记忆均未恢复 | H-06 FAIL（基线同） |
| 历史备份恢复后正常 `list()` | 空（canonical 占位存在即优先，旧源不可见） | 同左 | H-07 FAIL（基线同） |
| 真实空账本（store 写出：含 `pendingCandidates`、默认 `policy`、`migration.legacySessionFiles:['session-old.json']`）+ 陈旧旧源 | 全部入口保持空、不导入陈旧旧源 | 同左 | H-04 PASS（基线同） |

根因位置：`overlay/dsh-dafeiyu-life/lib/data-backup.mjs` 的 `identityBackupFiles` 命中 canonical 键即返回；`identity-memory-store.mjs` 的 `readIdentityState` 对 canonical 同样一票优先；`restoreIdentityMemoryContent` 以占位空快照与活体墓碑合并，最终写出空 canonical。普通恢复还会把旧 `session-old.json` 写回活体目录，但读取时仍被 canonical 占位遮蔽。三个入口的表现“一致”，但一致地产生**静默数据丢失**，而不是恢复失败提示。

### 2.2 区分“真实空账本”与“空占位文件”

- 空占位（`data-backup.mjs` `emptyIdentityMemorySnapshot()`）：`{version:3,scope:'dafeiyu-identity',policy:{},memories:[],traces:[],deleted:[],migration:{legacySessionFiles:[]}}`，**没有 `pendingCandidates`**、`policy` 为 `{}`、迁移账本为空；它是旧导出的缺失占位，不是用户账本状态。
- 真实空账本（store 写出）：`storeOutput` 恒带 `pendingCandidates` 与默认 `policy`；经旧源迁移后还会在 `migration.legacySessionFiles` 留下来源记录。它才应作为“用户确实为空/已完成迁移”的权威状态，陈旧旧源不得再导入（H-04 应为空）。

候选未做此区分：占位与真实空账本走同一“canonical 键存在即返回”分支，因此 H-04 通过的同时 H-01/H-02/H-05/H-06/H-07 全部失败。

### 2.3 为什么构成本轮阻断，而不是可留待裁定

- 任务卡（R4-V06-R5）明确要求：“重点检查旧 session 存在、canonical 为空时的历史备份恢复行为。区分真实空账本和空占位文件，不能只验证不复活已删除内容，还应验证合法记忆的可恢复性”；并列举“空占位合法备份与数据丢失区分”。
- 锁定 02 T08/S08/T16 要求恢复后合法具体记忆可用、删除决定仍有效；合法备份恢复后全部合法记忆消失，属于恢复语义缺陷，不是体验或可用性偏好。
- 候选自己的报告已承认：“原始旧源不会被适配，备份内的旧记忆不会出现在恢复结果中……是否对‘空占位 + 旧源’做适配留主控裁定，本候选不改”；`scripts/verify-identity-recovery-consistency.mjs` 第 11 项 `R5 historical legal backup…` 只断言恢复后 `ids(read(fresh))===[]` 且不复活，把“合法记忆丢失”写成了预期通过条件，未验证可恢复性。
- 结论：以现有固定候选 SHA，不能通过。修复最少需在检测到导出占位（而非真实 store 空账本）且存在旧源时，按与 legacy-only 备份相同的唯一内核规则适配旧源，并继续保留活体墓碑与合法同文异 ID 语义；真实空账本仍以 canonical 为准。修复后应至少独立通过 H-01/H-02/H-05/H-06/H-07、保持 H-03/H-04 与现有 24 项/13 项/一致性脚本通过。

## 3. 已修复与通过项（对照证据）

| 探针/门禁 | 基线 #58 `dbfd0f05` | 候选 #65 `f8664335` | 日志 |
|---|---|---|---|
| PR #62 独立 24 项 | 22/24（N-02e、N-02f FAIL） | **24/24** | `logs/ind24-base.jsonl`、`logs/ind24-cand.jsonl` |
| R5 独立 25 项（本轮新增） | 15/25（H-01/02/05/06/07 + O-01/02/04/05/08） | **20/25**（仅 H-01/02/05/06/07 同根因） | `logs/r5-independent-base.jsonl`、`logs/r5-independent-cand.jsonl` |
| PR #55 原 13 项对抗 | 13/13 | 13/13 | `logs/pr55-adv-*.jsonl` |
| PR #49 原功能 15 项 | 15/15 | 15/15 | `logs/r2-func-*.jsonl` |
| PR #40 功能 8 / 备份 8 | 8/8、8/8 | 8/8、8/8 | `logs/pr40-*.jsonl` |
| 一致性脚本（候选 12 项） | 8/12（新 4 项行为失败） | **12/12** | `logs/consistency-*.txt` |
| `verify-recovery --stage` | 13/13 | 13/13 ×2 | `logs/verify-recovery-cand-*.txt` |
| 锁 / 重试 / 同秒压力 / 三进程并发 | 未重跑（代码未变，历史通过） | 8/8、8/8、1000/1000、1 成功+2 busy、唯一目录、无残留 | `logs/lock-cand.jsonl` 等 |
| 运行时读写与恢复并发观测 | — | 2 case 无损坏、无复活、无残留；瞬时 EPERM 恢复失败 writer 42、peer 写 37、reader 恢复 3，peer 读 29354 零错 | `logs/runtime-conc-cand.jsonl` |
| 读路径超限/保存（read-save） | — | 4 类均失败封闭、活体字节不变 | `logs/read-save-cand.jsonl` |
| 缺陷最小复现（混合大小写） | `from-a` 复活 | `preIds/liveIds/tombstones` 均为 `from-B`，`textResurrected:false` | `logs/mixedcase-cand.jsonl` |
| 发行补丁重放 | — | life 55 文件、onebot 36 文件逐字节 LF 归一一致 | `logs/verify-patch-apply-cand.txt` |
| `check-all` | — | 语法 183 文件、补丁覆盖、隐私、设计锁、离线测试 **401/401** 全通过 | `logs/check-all-cand.txt` |
| AST 架构审计（acorn 8.15.0） | — | 441 节点/1110 边/0 unresolved/2 既有环；forbidden/expandedCycles/boundaries 空；external 667（新增 `node:crypto` 内建导入，无新边）；夹具通过 | `logs/verify-patch-apply-ast-cand.txt`、`logs/ast-fixture-cand.txt` |
| 固定 HEAD Windows CI | — | run `52973…9567`（pull_request，head `f8664335…`，attempt 1）success；job `check-all (windows-latest)` 步骤 1–9 success（Node 24，语法/补丁/隐私/离线测试、pinned 补丁应用、AST 夹具、AST 发行审计） | `logs/ci-evidence-candidate.json` |

独立探针新增要点（`probes/r4-v06-r5-independent.mjs`，25 项）：

- **H 组（历史备份/空占位）**：H-01 普通恢复合法记忆、H-02 冷回退目标适配、H-03 无 canonical 键对照、H-04 真实空账本优先、H-05 删除不复活且其他合法记忆恢复、H-06 活体墓碑保留且备份合法记忆恢复、H-07 恢复后正常读取可恢复。
- **O 组（排序/身份）**：O-01 混合大小写四路径一致；O-02 连字符/下划线/数字文件名；O-03 正则外名称与 canonical 排除；O-04 无 ID 旧行稳定 `migrated-<16hex>`、重复 ID 确定性 `-migrated-N`、迁移后删除不被迁移前导出复活；O-05 重复迁移 5 次 ID 完全一致；O-06 合法同文不同 ID 保留且删除其一不影响另一条；O-07 旧源自带墓碑先于去重且墓碑保留；O-08 迁移后删除再恢复迁移前导出，普通/冷/facade 均不复活。
- **V 组（容量/损坏/原子性/停写）**：V-01 1500+1 删除并集拒绝且字节不变；V-02 旧源墓碑 1500 接受/1501 拒绝；V-03 损坏 canonical 6 变体三入口失败封闭零写入；V-04 损坏旧源无 canonical 阻断、有 canonical 忽略；V-05 普通提交第二文件失败回滚 identity 字节一致；V-06 facade rename EPERM 不改活体、冷路径不写活体；V-07 隐式迁移写 EPERM 无半成品/临时文件；V-08 提交+回滚双故障 AggregateError；V-09 同盘兄弟 fence（`.cold-restore-pending-v1.json`）与检查点（`.cold-checkpoint-v1.json`）阻断普通恢复且活体字节不变；V-10 普通恢复失效会话恢复账本、facade 不失效（既有入口不对称观察）。

## 4. 新回归与架构边界判断

- 候选 R5 增量（`dbfd0f05..f8664335`，12 文件 +521/-49）仅包含：`identity-memory-store.mjs` 排序/确定性 ID 内核规则、`data-backup.mjs` 适配改用同一规则、`long-term-memory.mjs` 导出该规则、final-sync 补丁三区段、回归脚本/测试与开发报告/证据；未改 `identity-memory-restore.mjs`、`memory-files-backup.mjs`、`durable-file-lock.mjs`（staging sha256 与基线一致），未新增模块、外部依赖、第二持久库或模型调用，未修改 #58/#60、锁定设计或 management/status。
- AST/AST 回归与架构边界为空；新增 external `node:crypto` 为 Node 内建导入，无新增边/环；无架构越界。
- 排序/确定性身份修复有效且未观察到原有 13/15/8/8 行为回归；但 B-R5-1 表明候选在任务卡明确关注的历史备份路径上仍存在数据丢失缺陷，不能以“无新增越界”抵消阻断。

## 5. 保留限制与未执行事项

1. **未执行**：本机无 Node 24，仅 Node v22.23.4 本地复跑；Node 24 证据来自固定候选 HEAD 的 Windows CI（run `52973…9567`，success，未在本机复现其步骤）。未重跑 PR #60（按任务卡仅历史对照）。未执行真实 Host/真实 QQ/真实模型/真实用户备份；仅隔离合成 staging。未验证整机硬杀、掉电、回退二次磁盘故障下的多文件全局原子性（仍依赖停机停写）。
2. **停止写入/恢复边界**：普通恢复/导出/冷维护受同盘 `.cold-restore-pending-v1.json` 与 `.cold-checkpoint-v1.json` 阻断（V-09）；但公开 facade `restoreBackup` 不检查该 fence，`protectMemoryRollbackFiles` 为纯镜像变换不直接检查 fence（由冷维护外层调用者检查）——均为既有入口不对称，非 R5 新引入，供主控/后续组合评估；普通恢复会使 main-session recovery 账本失效、facade 不会（V-10，既有观察）。
3. **Windows 瞬时 EPERM**：锁/重试/受控并发通过，但运行时读写与恢复并发仍观察到瞬时 EPERM（恢复/写入重试后成功或失败，无残留、无复活、无损坏）；旧偶发 EPERM 底层根因仍未证实，不宣告解决。恢复/回退仍要求停机停写。
4. 放行：本报告只给独立验收结论，不批准合并、部署、真实外发，不放行 T08/T13；阻断 B-R5-1 修复后需针对新固定 SHA 重新独立验收受影响范围。

## 6. 证据与复现

- 复现说明：`docs/current/testing/r4-v06-r5-evidence/REPRODUCE.md`
- 本轮独立探针：`docs/current/testing/r4-v06-r5-evidence/probes/r4-v06-r5-independent.mjs`
- 历史探针：固定引用 PR #62 `6ff5718b8dd30ea14a80445cee029c62fd988185` 的 `docs/current/testing/r4-v06-r4-evidence/probes/`（24 项、PR #55/#49/#40、锁/重试/压力/并发、运行时并发）
- 全部脱敏日志：`docs/current/testing/r4-v06-r5-evidence/logs/`（含 `environment.txt`、`SHA256SUMS.txt`）
- 关键 SHA：候选 `f8664335fc0616b637ca2648a1166a8eb12aa13e`；基线 `dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`；上轮报告 `6ff5718b8dd30ea14a80445cee029c62fd988185`
