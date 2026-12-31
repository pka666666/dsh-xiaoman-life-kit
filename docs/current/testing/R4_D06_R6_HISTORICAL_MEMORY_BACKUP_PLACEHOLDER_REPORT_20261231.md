# R4-D06-R6：历史记忆备份恢复修复（B-R5-1 修复）

## 任务记录
- **身份/范围**：R4-D06-R6，修复 PR #68 独立验收报告阻断项 B-R5-1：旧版合法历史备份（空 canonical 占位 + 原始旧 session 文件）恢复后合法记忆静默丢失。所属 T13/S16（备份恢复），关联 T08/S08（删除后不复活）。状态：候选实现与隔离验证完成，待主控选派独立验收；T08/T13 整体不放行。更新时间：2026-12-31。
- **版本/基线**：固定开发基线 PR #65 `f8664335fc0616b637ca2648a1166a8eb12aa13e`；独立退回报告 PR #68 `7507cb8cb16b1941e1c96141f79318e85bc3f483`。分支 `codex/r4-d06-r6-historical-backup-placeholder-20261231`。候选实现提交：`90983f88b2ab8e9aa4ddc4df308595a788da4908`（不含本报告与证据文档的后续提交；PR HEAD 以 PR 页面为准）。
- **依赖与边界**：仅隔离候选；不合并、不部署、不放行 T08/T13；未改原候选 #65/#68、锁定设计、management/status；未接触真实 profile/真实记忆。
- **阅读**：最新 main AGENTS.md、开发须知 §5.1、management/status R13 任务卡及锁定设计记忆/删除/迁移/恢复/原子性条款、PR #68 报告与 R5 证据。复用现有唯一旧 session 适配器（`listLegacyIdentityMemoryFiles` / `normalizeLegacyIdentityMemory`）与统一恢复规则（`restoreIdentityMemorySnapshot` / `mergeIdentityMemoryDeletionTombstones`），未新增第二套恢复逻辑、未新增依赖。

## 根因与修复（最小改动，父提交 PR #65）
根因：上游 `dsh-dafeiyu-life@2.8.7` 及 PR #58 之前的 `buildLifeMemoryBackup` 在 legacy-only 目录（仅有 `long-term-memory/session-*.json`、无 canonical）导出时，向备份写入 `emptyIdentityMemorySnapshot()` 占位文件 `long-term-memory/dafeiyu.json`，并保留原始旧 session 文件。旧实现只要 canonical 键存在就原样返回，占位（`policy:{}`、无 `pendingCandidates`、`migration.legacySessionFiles:[]`）遮蔽了同包内合法旧源，普通恢复/冷回退把占位当权威空账本合并活体墓碑，恢复后合法记忆丢失；且无法区分占位与真实空账本。

已核对真实格式（`r6-upstream-export-repro.mjs`，实测上游 2.8.7 导出，`logs/r6-upstream-repro.json`）：
- **导出占位**：精确 7 键 `{version:3,scope:'dafeiyu-identity',policy:{},memories:[],traces:[],deleted:[],migration:{legacySessionFiles:[]}}`，无 `pendingCandidates`，`policy` 为空对象；与候选 `emptyIdentityMemorySnapshot()` 逐字段相等。
- **真实 store 空账本**（`storeOutput()` 写出，历史提交核对一致）：8 键，恒含默认 `policy` 有限数值、`pendingCandidates:[]` 与 `migration.legacySessionFiles`（字符串数组）。`H-04` 的真实空账本带默认 policy、`pendingCandidates:[]` 与旧源来源记录。

改动（复用同一内核规则，不新增恢复逻辑）：
- `identity-memory-restore.mjs`：新增精确谓词 `isIdentityMemoryExportPlaceholder(raw)`，仅匹配上述精确占位结构，未知空形状一律不匹配。
- `identity-memory-store.mjs`：新增 `isAuthoritativeEmptyIdentityLedger(raw)`，仅匹配 store 写出的 8 键权威空账本（policy 含全部默认数值键、`pendingCandidates` 数组、migration 仅 `legacySessionFiles` 字符串数组且 memories/traces/deleted 为空）。
- `data-backup.mjs`：`identityBackupFiles(files)` 抽出 `adaptLegacyIdentityBackupFiles`，仍调用 `listLegacyIdentityMemoryFiles` + `normalizeLegacyIdentityMemory` + `validateIdentityBackupContent`。canonical 非空 → 原样；canonical 为精确占位且存在旧源 → 用同一适配器生成 canonical；canonical 为权威空账本 → 原样（陈旧旧源不得回填）；空 canonical 既非占位也非权威且有旧源 → 抛错“无法判定…拒绝恢复或回退”。`restoreBackupFiles`、`protectMemoryRollbackFiles`、`buildLifeMemoryBackup` 仍统一走该函数。
- `long-term-memory.mjs`：公开 facade `restoreBackup` 对原始导出占位抛错提示使用人生记忆备份恢复入口；对无法判定为权威空账本的空快照抛错拒绝；非空快照与普通恢复/冷回退继续共用 `restoreIdentityMemorySnapshot`，保留排序、稳定 ID、墓碑、容量、原子写入与停写约束。未改导出侧 `emptyIdentityMemorySnapshot()` / `buildLifeMemoryBackup` 占位注入行为，历史导出格式保持原样。
- 发行层：`patches/dsh-dafeiyu-life-final-sync.patch` 仅重生成上述文件区段（`lib/identity-memory-restore.mjs` 为新文件段），补丁链重放与 overlay 逐字节一致。
- 测试/脚本：`test/s06-restore-consistency.test.mjs` 新增占位/权威空账本互斥与 6 种歧义空形状测试；`test/memory-kernel-characterization.test.mjs` 为 vm 工厂注入两个新谓词；`scripts/verify-identity-recovery-consistency.mjs` 第 11 项改为断言恢复合法记忆，并新增第 12 项 R6（6 种歧义空 canonical 三入口 fail-closed、store 空账本权威、facade 拒绝占位且不改活体）。

## 验证结果（真实 Windows NTFS 临时目录，合成数据；Node v22.23.4；固定上游 life 2.8.7 / onebot 0.12.1）
| 项目 | 基线 PR #65（H 组实测；其余见 PR #68 报告） | 本候选 |
|---|---|---|
| 独立 25 项（PR #68 探针） | 20/25：H-01/02/05/06/07 FAIL，H-03/04 PASS | **24/25**：H-01/02/03/04/06/07 PASS；仅 H-05 FAIL（探针 facade 分支边界，见 §5） |
| 原 24 项对抗 | 24/24 | **24/24** |
| PR #55 原 13 项对抗 | 13/13 | **13/13** |
| PR #49 原 15 项功能 | 15/15 | **15/15** |
| PR #40 功能 / 备份 | 8/8、8/8 | **8/8、8/8** |
| 锁 / 重试 / 同秒压力 | 通过 | **8/8、8/8、1000/1000** |
| 受控三进程并发 / 运行时并发 | 通过 | **1 成功+2 busy 无残留；2 case 无损坏/无复活/无残留**（瞬时 EPERM 恢复失败 writer 23、peer 写 32、reader 恢复 6，peer 读 19281 零错） |
| 读保存 4 类 / 混合大小写复现 | 通过 | **4 类均抛错且字节不变；`textResurrected:false`** |
| 一致性脚本 | 12/12 | **13/13**（R5 项改为断言合法记忆恢复 + 新增 R6 项） |
| `verify-recovery --stage` | 13/13 | **13/13** |
| R6 实现证据探针（`r6-historical-placeholder-probe.mjs`） | — | **8/8**：占位/空账本区分、普通恢复、冷回退、facade fail-closed 且字节不变、facade 接收同内核适配快照语义一致、权威空账本三入口不被陈旧旧源回填、6 种歧义形状三入口拒绝且字节不变、无旧源的纯占位保持空 |
| 上游 2.8.7 真实导出复现（`r6-upstream-export-repro.mjs`） | 丢失 | **两键合法记忆全部恢复，policy 默认值写出，原始旧 session 保留** |
| `check-all` | — | **402/402**（语法 186 文件、补丁覆盖、隐私、设计锁、离线测试 62 文件） |
| 发行补丁重放 | — | **life 55 文件、onebot 36 文件逐字节一致** |
| AST（acorn 8.15.0） | — | **441 节点/1111 边（AST inventory，lexical 1110）/0 unresolved/2 既有环；forbidden、expandedCycles、boundaries 空** |
| Windows CI（Node 24） | — | 见本 PR 评论/Checks（固定 HEAD 运行结果在 CI 完成后记录） |

独立 25 项逐项（H 组，日志 `logs/r5-independent-25-cand.jsonl`）：H-01 普通恢复占位+旧源恢复 2 条合法记忆 PASS；H-02 冷回退目标适配 PASS；H-03 无 canonical 旧源对照 PASS；H-04 真实空账本优先且陈旧旧源不回填 PASS；H-05 FAIL（见下）；H-06 普通恢复保留活体墓碑且恢复备份 2 条合法记忆 PASS；H-07 恢复后正常 `list()` 可取回合法记忆 PASS；O/V 组全部 PASS。

## §5 裁定事项：独立探针 H-05 的 facade 分支边界（需主控知悉）
- H-05 的普通恢复与冷回退分支在本候选下**语义正确**：恢复 `LEGIT2`，已删 `LEGIT` 不复活，活体墓碑保留。
- H-05 的 facade 分支**在探针原样代码下不可满足**，与实现无关：`run3` 仅把 `JSON.parse(bundle.files[canonical])` 得到的占位对象（memories/deleted 全空、`migration.legacySessionFiles:[]`）传给 `m.restoreBackup(fi)`，且 `setup` 仅写活体 canonical、无任何旧 session 文件；旧 session 正文只存在于普通恢复/冷回退拿到的 `bundle.files` 中。facade API 拿不到旧源，不可能恢复 `LEGIT2`。若 facade 不抛错，只能保留空活体（`recoversOther:false`）或静默清空活体（H-06 类数据丢失）；而探针 `noResurrect` 又要求 `!r.facade.threw`。因此任何不静默丢失数据的实现都无法让该分支 PASS；当前实现选择 fail-closed 抛错（提示使用人生记忆备份恢复入口），导致探针自身在 `r.facade.texts.includes` 处抛出 `TypeError`（`r.facade.texts` 为 `null`），记录为 H-05 FAIL。
- 证据 `logs/r6-h05-boundary.json`：记录 facade 入参仅 7 键空占位、活体仅 `long-term-memory/dafeiyu.json`；普通/冷恢复 `LEGIT2` 且 `LEGIT` 不复活；facade 对原始占位拒绝且字节不变；对同一内核适配器生成的快照（`normalizeLegacyIdentityMemory(listLegacyIdentityMemoryFiles(...))`），facade 恢复 `LEGIT2`、保留墓碑且不复活 `LEGIT`（`logs/r6-probe-cand.jsonl` P-05 同断言）。
- 建议主控：将 H-05 探针 facade 分支改为使用已预留的 `facadeInput` 传入内核适配快照（`run3` 已支持 `facadeInput`），或明确接受“facade 无原始旧源时 fail-closed 拒绝”为正确行为。本候选未修改验收探针、未在报告中把 H-05 记为 PASS。

## 历史兼容性与保留观察
- 历史合法备份（占位 + 旧源）普通恢复/冷回退恢复旧源合法记忆并保留活体墓碑，已删内容不复活；纯占位无旧源仍按空恢复。真实 store 空账本（含默认 policy 与 `pendingCandidates`）保持权威，不被陈旧旧源回填。未知/歧义空 canonical（6 种）在普通/冷/facade 均拒绝且字节不变、无残留。
- 公开 facade `restoreBackup` 只接收 canonical 快照、不接收备份包内原始旧源；对原始导出占位由 fail-closed 拒绝并提示使用人生记忆备份恢复入口（`restoreLifeMemoryBackup`）。
- 恢复/回退仍要求停机停写；运行时并发观测中 Windows 瞬时 EPERM 为既有根因观察，未宣告解决。旧版导出格式与导出占位行为未改，新格式备份可被旧构建读取。
- 未合并、未部署、未改锁定设计与 management/status，T08/T13 不放行。

## 证据与复现
`docs/current/testing/r4-d06-r6-evidence/`：`REPRODUCE.md`（环境、固定 SHA、staging 重建、全部命令与结果）、`probes/`（R6 专用 3 个探针 + PR #68 独立 25 项原样副本）、`logs/`（全部探针、门禁、发行、AST、一致性、上游复现、H-05 边界分析，已脱敏并 LF 归一）、`SHA256SUMS.txt`。报告文件 SHA256 见交付回复与 PR 评论。

## 后续/移交
- 候选实现完成，等主控选派独立验收（固定候选实现提交 SHA 与 PR HEAD，复验 H-01/02/06/07、H-03/04、H-05 边界裁定、原 24/13/15/8+8、发行/AST/check-all、Windows CI Node 24）。
- 回退点：父提交 PR #65 `f8664335…`；回退后 B-R5-1 仍在。
- 未完成事项：H-05 探针 facade 分支裁定（见 §5）；Windows CI 结果回填（固定 HEAD run）；Node 24 本机不可用，仅 Windows CI 证据。
