# R4-D06-R5：旧 session 迁移与恢复身份语义统一（B-R4-1 修复）

## 任务记录
- **身份/范围**：R4-D06-R5，所属 T13/S16（备份恢复），关联 T08/S08（删除后不复活）。目标：解决旧记忆迁移与恢复不一致导致删除内容复活（PR #62 阻断 B-R4-1、N-02e/N-02f）。状态：候选完成（离线与真实 Windows 隔离回归 PASS，待主控选派独立验收；T08/T13 整体不放行）。更新时间：2026-12-31。
- **版本**：设计批次 XM-20261229-A，01 blob `8b87958f6ece32057a82e15c7af890ee0e6745ad`、02 blob `75aaffc5c27c726ce166f43613b59173701d7937`（main `bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f` 核对一致）。代码基线/父提交：PR #58 `dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`（其父 PR #51 `71054799ba47807504187a1fde5c822de5e2420c`）。分支 `codex/r4-d06-r5-legacy-identity-order-20261231`，候选 HEAD 见本 PR 固定 SHA。对照：#58、#60 `44a050cf264aa415bf514ba17ff4342dfab82d8b`、#51。退回报告 PR #62 `6ff5718b8dd30ea14a80445cee029c62fd988185`。
- **依赖**：T13 前置未满足，仅隔离候选；不合并、不部署、不放行 T08/T13。
- **阅读**：AGENTS、开发须知 v2（含 §7 成熟方案优先）、任务卡模板、management/status R11（R4-D06-R5 行）、锁定 01 §4/§7、02 T08/T13/T15/S08/S16/§5、04 §1/§2（记忆内核负责校验、迁移、恢复规则；一个写入者；全量备份恢复只走独立维护入口）、设计锁定记录；PR #62 报告与 REPRODUCE。不涉及权限/人格/行为执行，未重读对应册。
- **授权与范围**：仅改身份记忆内核的旧 session 枚举/身份规范化、备份适配的同一规则、对应回归脚本/测试与 final-sync 补丁。未改原候选 #58/#60、锁定设计、management/status；未合流 #60/A04/G3；未合并、部署、真实外发；未接触生产 profile/真实记忆。
- **技术复用与选型**：不适用外部组件。现有 #58 实现（三入口共用只读恢复状态、legacy-only 备份适配、合并规则）已满足除排序/身份确定性外的全部要求，按开发须知 §7.1.1 直接复验复用，只补缺口：统一排序函数与确定性 ID 属必要自建的最小修复，无新依赖、新模型调用或新持久库。

## 裁定：#60 复用对比（先比较，不重复开发）
同条件（真实 Windows 隔离 staging、PR #62 固定探针、Node 22/24）：

| 探针 | #58 `dbfd0f0` | #60 `44a050c` | 本候选 |
|---|---|---|---|
| PR #62 最小复现（混合大小写旧文件，迁移→删除→恢复迁移前备份） | 复活：`from-B` 删除后 `from-a` 复活，`textResurrected:true` | 表面 `false`，但迁移前导出的备份身份记忆为空（`preIds:[]`），无内容可复活，属空通过 | `preIds/liveIds/tombstones` 均为 `from-B`，`textResurrected:false` |
| PR #62 独立 24 项 | 22/24（N-02e、N-02f FAIL） | **14/24** | 24/24 |
| 一致性脚本（#58 原 6 项 + 本轮 6 项） | 6/6 + 0/6（新 4 项行为性 FAIL） | 未适配（缺 `readIdentityMemoryRecoveryState`/备份适配） | 12/12 |

#60 不满足关键要求，判定不复用，按任务卡默认以 #58 为基线修复。#60 的实际缺陷（`probes/r5-diag-divergence.mjs`，日志 `logs/pr60-44a050c/`）：
1. **满账本删除丢墓碑**（D1/N-01b）：1500 条删除账本时正常 `remove()` 成功并淘汰最旧墓碑 `t0`，已删除内容可再复活（B-R3-1 同类，且发生在正常写入路径）。
2. **正常读取可取回已删记忆**（D4/N-06c）：canonical 或旧文件中同一记忆带自身墓碑时，`list()` 仍返回该记忆。
3. **损坏旧源 fail-open**（D2/N-02c）：无 canonical 且一个旧 session 损坏时，正常读取不报错并写出只含好源的 canonical，损坏源内的删除账本被静默丢弃。
4. **损坏 canonical 被覆盖**（D5/N-03）：canonical 为 `null` 时 `list()` 返回空且 `addManual` 成功覆盖原文件，损坏证据丢失；非对象行被接受为 `null` 记忆。
5. **旧数据备份为空**（D6）：legacy-only 活体目录导出的备份身份记忆为 0 条（与 #51 相同，#58 已修复），冷路径遇 legacy 包抛 `undefined is not valid JSON`。

## 根因与修复（最小改动，父提交 #58）
根因：同一批旧 session 文件被两条路径以不同规则排序——活体读取 `identity-memory-store.mjs` 用默认码元 `sort()`，备份适配 `data-backup.mjs` 用 `localeCompare`。`normalizeLegacySessionStores` 对同文重复项"先到先留"，于是同一旧目录在两条路径选出不同存活 ID（`session-B` 先→`from-B`，`session-a` 先→`from-a`）；删除后墓碑只记一个 ID，恢复另一路径固化的合法备份时同文异 ID 规则保留另一 ID，删除文本复活。另外无 ID 旧行的随机 ID 与重复 ID 的随机后缀也使迁移身份不确定。
- `identity-memory-store.mjs`：新增内核规则 `listLegacySessionFiles(names)`（同一正则 `^[a-zA-Z0-9_-]+\.json$`、排除 canonical、去重、码元排序，与区域设置/Node 版本无关），`readIdentityState` 改用；`normalizeLegacySessionStores` 对无 ID 旧行派生稳定 ID（`migrated-` + 源文件名与行号的 SHA-256 前 16 位），重复 ID 用确定性后缀 `-migrated-N`，不再随机；墓碑不修改、不发明墓碑 ID。
- `data-backup.mjs`：`identityBackupFiles` 改用同一 `listLegacyIdentityMemoryFiles`，备份适配与活体迁移对同一旧目录产出相同存活 ID。canonical 优先、三入口合并规则、只读恢复读取、原子写入/回退均未改。
- 发行层：`patches/dsh-dafeiyu-life-final-sync.patch` 仅重生成上述三个文件的区段（`tools/regen_final_sync.py`），补丁链重放与 overlay 逐字节一致。
- 保留合法同文不同 ID 的独立记忆（N-08a、R5 用例）：按 ID 隔离的墓碑不删除另一 ID 的同文记忆，未以文本全删掩盖错误。

## 验证结果（真实 Windows NTFS 隔离目录，合成数据，固定上游 life 2.8.7 `c7d3a617…` / onebot 0.12.1 `6d7ca869…`）
| 项目 | #58 | 本候选 Node 24.22.3 | 本候选 Node 22.23.4 |
|---|---|---|---|
| PR #62 最小复现 B-R4-1 | 复活 | 不复活 | 不复活 |
| PR #62 独立 24 项 | 22/24 | 24/24 | 24/24 |
| PR #55 原 13 项对抗 | 13/13 | 13/13 | 13/13 |
| PR #49 原 15 项 / PR #40 功能、备份 | 15/15、8/8、8/8 | 15/15、8/8、8/8 | 15/15、8/8、8/8 |
| 一致性脚本（原 6 + 新 6） | 6/12 | 12/12 | 12/12 |
| 容量/超限（X-01/02/03、N-01、read-save 4 类） | 通过 | 通过，字节不变、无残留 | 同左 |
| 只读读取（N-06a–d） | 通过 | 通过 | 通过 |
| 原子性/故障注入（N-05a–d） | 通过 | 通过 | 通过 |
| 锁 / 重试 | 8/8、8/8 | 8/8、8/8 | 8/8、8/8 |
| 受控三进程并发 | 1 成功 + 2 busy | 同，唯一目录、无残留 | 同 |
| 运行时读写与恢复并发观测 | 无损坏/复活/残留 | 同（瞬时 EPERM 恢复失败 39/39，见保留限制） | 同（43/43） |
| 同秒压力 1000 | 1000/1000 | 1000/1000 | 1000/1000 |
| `verify-recovery --stage` ×2 | 13/13 | 13/13 ×2 | 13/13 ×2 |
| check-all（语法/补丁覆盖/隐私/设计锁/离线） | 399/399 | **401/401** | 401/401 |
| 发行补丁重放 | 55+36 一致 | 55+36 一致 | — |
| AST（acorn 8.15.0） | 441/1110/0/2 | 441 节点/1110 边/0 unresolved/2 既有环；forbidden、expandedCycles、boundaries 空；external 667（+1 为 `node:crypto` 内建导入，无新边） | — |

固定 SHA 的 Windows CI（Node 24）结果在 PR Checks 页核对后追加于 PR 评论；未完成前标"待验"。`memory-files-backup.mjs`、`identity-memory-restore.mjs` 与 #58 字节一致（sha256 `40efc85b…`、`93a08112…`）。

## 历史合法备份兼容性与保留观察
- 旧版构建从 legacy-only 目录导出的合法备份 = 空 canonical 占位 + 原始 session 文件。恢复不报错、不复活已删文本、墓碑保留（R5 用例）；但 canonical 存在即优先，原始旧源不会被适配，备份内的旧记忆不会出现在恢复结果中（#51 起既有，非复活问题）。是否对"空占位 + 旧源"做适配涉及 canonical 优先级语义，留主控裁定，本候选不改。
- 新格式备份（适配 canonical + 原始旧源）可被旧构建恢复并按 canonical 读取，前向兼容。
- 恢复/回退仍要求停机停写；运行时并发观测中 Windows 瞬时 EPERM 仍出现，旧 EPERM 偶发底层根因未证，不宣告解决。
- 已迁移 canonical 的既有 ID（含历史随机 `-migrated-xxxx`）不受影响；排序规则只作用于无 canonical 时的旧源迁移。

## 证据与复现
`docs/current/testing/r4-d06-r5-evidence/`：`REPRODUCE.md`（环境、固定 SHA、staging 重建、全部命令与预期），`logs/`（候选 Node 22/24、#58/#60/#51 对照、门禁，已脱敏），`probes/`（#60 差异诊断与 legacy-only 备份探针），`tools/`（final-sync 区段重生成、staging 构建）。PR #62 固定探针按其 SHA 引用，不复制。

## 后续/移交
- 候选完成，等主控选派独立验收（固定候选 SHA，复验 N-02e/f、原 13/24、#40/#49、三入口、容量、只读/原子性/并发、Node 22/24、发行/AST/CI）。
- 回退点：父提交 #58 `dbfd0f05…`；回退到 #58 则 B-R4-1 仍在，回退到 #51 则 #55 原阻断仍在。
- 未合并、未部署、未改锁定设计与 management/status，T08/T13 不放行。
