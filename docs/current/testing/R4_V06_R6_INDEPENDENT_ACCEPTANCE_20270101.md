# R4-V06-R6 独立验收报告：PR #69 历史记忆备份占位恢复（B-R5-1 修复）

**结论：退回（FAIL）。阻断项 B-R6-1：空 canonical 既非精确历史导出占位、也非权威 store 空账本且备份内没有旧源时，普通恢复与冷回退仍静默接受为空，普通恢复会清空活体合法记忆；公开 facade 则正确拒绝。同一歧义格式在三入口不一致，未满足“损坏与歧义格式拒绝 / fail-closed 不静默丢失”的验收要求。**

- 任务：R4-V06-R6｜历史记忆恢复独立验收（T13/S16 备份恢复，关联 T08/S08 删除与恢复）
- 固定候选：PR [#69](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/69) `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`（实现提交 `90983f88b2ab8e9aa4ddc4df308595a788da4908` + 文档提交；验收被测提交即固定 HEAD `b587aa7c…`）
- 开发基线：PR #65 `f8664335fc0616b637ca2648a1166a8eb12aa13e`
- 上一轮退回报告：PR #68 `7507cb8cb16b1941e1c96141f79318e85bc3f483`
- 管理 main 核对：`4a5143fd6176dbcc0b86119107a9f566186d3b60`；management/status 核对：`6f3786a61d692264b7cf23f30c1f50e6565d470f`；锁定设计 01 blob `8b87958f6ece32057a82e15c7af890ee0e6745ad`、02 blob `75aaffc5c27c726ce166f43613b59173701d7937` 未变
- 环境：Windows 11（AMD64，真实 NTFS 临时目录）；Node v22.23.4；Python 3.13.14；Git 2.55.0.windows.3；固定上游归档 `dsh-dafeiyu-life@2.8.7` sha256 `c7d3a617…57b87`、`dsh-onebot-qq@0.12.1` sha256 `6d7ca869…0aad3`；staging 核心模块 sha256 与候选报告记录一致（见 `logs/environment.txt`）
- 范围：仅隔离 staging / 合成数据，未接触真实 profile、账号、记忆或凭据；未修改候选产品代码；未合并、未部署、未真实外发；不放行 T08/T13

## 1. 结论摘要

| 验收项 | 结论 | 关键证据 |
|---|---|---|
| 真实上游历史备份导出格式复现 | PASS | 直接运行上游 `dsh-dafeiyu-life@2.8.7` 的 `createLifeMemoryBackup`：legacy-only 目录导出精确 7 键占位 `{version:3,scope:'dafeiyu-identity',policy:{},memories:[],traces:[],deleted:[],migration:{legacySessionFiles:[]}}`（无 `pendingCandidates`，`policy:{}`）并保留原始 `long-term-memory/session-old.json`；与候选 `emptyIdentityMemorySnapshot()` 逐字段一致（独立探针 U-01） |
| 历史空 canonical 占位 vs 真实空账本 | PASS | 候选仅将精确 7 键结构识别为历史占位；真实 store `clear()` 写出的空账本为 8 键（含默认 `policy` 数值键、`pendingCandidates:[]`、迁移来源记录），识别为权威空账本；陈旧旧源不回填（独立探针 S-01） |
| 完整历史备份恢复合法记忆、墓碑保留、删除不复活 | PASS | 用真实上游 2.8.7 导出 bundle 验证：普通恢复、冷回退目标及 facade 接收同一内核适配快照均恢复 2 条合法记忆、保留旧源/活体墓碑、已删文本不复活；普通/冷恢复结果与 facade 语义一致（U-02/U-03/U-04/F-04/F-05/F-06） |
| 原 H-05 争议裁定 | PASS（裁定成立） | 原 H-05 探针的 facade 入参仅为空占位对象，不含任何原始旧 session；facade API 无旧源可恢复，凭空重建不可接受、静默按空恢复会丢失活体。候选对无旧源占位明确抛错且不改写活体，语义正确；原探针因固定交付不满足而无法 PASS，保留其原始 FAIL 记录不改 |
| facade 缺少必要旧源明确拒绝且不改写活体 | PASS | raw 占位、wrapped 占位在已有活体记忆/墓碑及空目录均抛明确中文错误，活体字节不变、无临时文件/目录残留（F-01/F-02/F-03） |
| facade 接受合法适配后的快照并正确恢复 | PASS | 同一共享旧源适配器（`listLegacyIdentityMemoryFiles` + `normalizeLegacyIdentityMemory`）生成的快照，裸对象与 `dsh-dafeiyu-identity-memory-backup` 包装均被接受；恢复合法记忆、保留墓碑、不复活；与普通恢复完整历史 bundle 语义一致（F-04/F-05/F-06） |
| 损坏格式拒绝 / 恢复失败原子性 | PASS | 损坏 canonical JSON 或损坏旧源 JSON 在写入前失败封闭、活体字节不变；历史备份提交阶段注入 rename 失败时已提交文件回滚、字节一致、无残留（A-03/R-01） |
| **歧义格式拒绝（无旧源分支）** | **FAIL（B-R6-1）** | 空 canonical 既非精确占位也非权威空账本、且无旧源时：普通恢复/冷回退不抛错并按空账本处理；普通恢复把活体合法记忆静默清空；facade 正确拒绝（A-02，4 种形态均复现） |
| 原 25 项（PR #68 原样探针） | 24/25（保留 H-05 FAIL） | 候选 24/25，H-01/02/03/04/06/07 与 O/V 组 PASS；H-05 因原探针 facade 分支断言 `r.facade.texts.includes` 在 facade 抛错时为 null 触发 TypeError 记录 FAIL（原始日志未篡改）；基线 #65 20/25 |
| 原 24 项对抗、历史 13/15/8+8、一致性、verify-recovery | PASS | 候选 24/24、13/13、15/15、8/8、8/8、一致性脚本 13/13、`verify-recovery --stage` 13/13；基线 24/24 对照 |
| Windows 并发、停写、锁/重试/压力、读保存、混合大小写 | PASS（限定） | 锁 8/8、重试 8/8、同秒压力 1000/1000、三进程 1 成功+2 busy 无残留；运行时并发 2 case 无损坏/复活/残留（仍观察到既有瞬时 EPERM）；读保存 4/4 失败封闭字节不变；混合大小写唯一 ID 且不复活；历史备份恢复受 fence/检查点阻断且活体字节不变（W-01） |
| 发行一致性、check-all、AST、固定 HEAD Windows CI | PASS | 发行补丁 life 55 文件 / onebot 36 文件逐字节 LF 归一一致；`check-all` 402/402；AST 441 节点/1111 边/0 unresolved/2 既有环，forbidden/expandedCycles/boundaries 空，AST 夹具通过；固定 HEAD CI（pull_request，head `b587aa7c…`，run `5298…5528`）success，job `1640…4822`（check-all (windows-latest)，Node 24）全部步骤 success；见 [PR #69 checks](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/69/checks) 与 `logs/ci-evidence-candidate.json` |

新增独立边界探针 `probes/r4-v06-r6-independent-boundary.mjs`：17 项，16 PASS / 1 FAIL（仅 A-02 失败）。原 25 项探针为 PR #68 原样副本（sha256 `bbb037c178a34d2514140c4238811bdc5da95ee82d781a1c94f4c2093e1d79f9`），未修改。

## 2. 阻断项 B-R6-1：无旧源歧义空 canonical 在普通恢复/冷回退被静默接受为空

### 2.1 代码位置与根因

`overlay/dsh-dafeiyu-life/lib/data-backup.mjs` 的 `identityBackupFiles(files)`：

```js
if(isIdentityMemoryExportPlaceholder(canonical)){
  if(!names.length)return files
  return adaptLegacyIdentityBackupFiles(files,names)
}
if(isAuthoritativeEmptyIdentityLedger(canonical))return files
if(names.length)throw Error('长期记忆备份中的空 canonical 账本格式无法判定为历史导出占位或权威空账本，拒绝恢复或回退，避免静默丢失或复活记忆')
return files
```

当 `names.length === 0`（备份中无旧 session 源）时，既非精确历史占位、也非权威空账本的空 canonical 不会进入抛错分支，而是原样返回：
- 普通恢复 `restoreBackupFiles` → `restoreIdentityMemoryContent` 只做结构校验与墓碑合并，把该空快照当作 incoming，写出后活体原有合法记忆被替换为空；
- 冷回退 `protectMemoryRollbackFiles` 同样返回空目标镜像（随后应用会清空）；
- 公开 facade `restoreBackup` 在 `empty && !isAuthoritativeEmptyIdentityLedger(raw)` 时明确抛错“无法判定为权威空账本，拒绝恢复…”。

即同一歧义格式在 facade 被拒绝，在普通/冷入口却被静默当作空账本，三入口语义不一致，也违背函数自身错误文案与任务卡“歧义或损坏 fail-closed 不静默丢失/复活”的要求。

### 2.2 独立复现（A-02，合成数据）

对 4 种非占位、非权威的空 canonical 形态（`policy` 仅部分键 / 多出未知顶层字段 / 缺 `migration` / 缺 `pendingCandidates`），备份内不含旧源文件，活体各有 1 条合法记忆 `现有活体合法记忆`：

| 形态 | 普通恢复 | 冷回退目标 | 公开 facade |
|---|---|---|---|
| partial-policy-no-legacy | 不抛错，活体记忆变为 `[]`（字节已改变） | 不抛错，目标记忆 `[]` | 抛错“无法判定…”，活体不变 |
| extra-field-no-legacy | 不抛错，活体记忆变为 `[]` | 不抛错，目标记忆 `[]` | 抛错，活体不变 |
| missing-migration-no-legacy | 不抛错，活体记忆变为 `[]` | 不抛错，目标记忆 `[]` | 抛错，活体不变 |
| missing-pending-no-legacy | 不抛错，活体记忆变为 `[]` | 不抛错，目标记忆 `[]` | 抛错，活体不变 |

对照：
- 精确上游占位且无旧源（A-04）：普通/冷恢复按合法历史空备份恢复为空且不抛错，说明修复不应误伤精确占位。
- 精确上游占位 + 旧源（U-02/U-03/U-04）、权威真实 store 空账本 + 陈旧旧源（S-01）、有旧源的 4 种歧义形态（A-01）：均符合预期。

### 2.3 最小修复建议（验收方不修改候选）

将 `identityBackupFiles` 末尾改为对“既非精确占位也非权威空账本的空 canonical”无条件抛错（删除 `if(names.length)` 限制），保留前面精确占位分支（含无旧源时按合法空备份恢复）与权威空账本分支。修复后需重跑原 25/24、历史套件、独立边界 A-01/A-02/A-04、发行/AST/check-all 与固定 HEAD CI 后重新独立验收。

## 3. H-05 原探针争议裁定（保留原始失败，不篡改历史）

原 25 项探针 H-05 的 facade 分支（`run3`）只把 `JSON.parse(incoming.files[NAME])` 得到的 7 键空占位对象传给 `m.restoreBackup(fi)`，且该测试 `setup` 仅写活体 canonical、没有任何旧 session 文件；合法旧记忆只存在于普通/冷分支拿到的 `bundle.files` 中。因此：
- facade API 入参缺失必要旧源，凭空重建 `LEGIT2` 等同伪造数据，不可接受；
- 静默按空账本恢复会丢失活体（且原探针 `noResurrect` 要求 facade 不抛错，任何不静默丢失的实现都无法同时满足）；
- 候选选择 fail-closed 明确拒绝并提示使用人生记忆备份恢复入口，符合“不能凭空重建、也不能静默恢复为空”的正确语义。

候选结果仍为 24/25，H-05 原始记录为 FAIL（`harnessError: TypeError ... r.facade.texts 为 null`，因候选抛错后 `r.facade.texts` 为 null），本报告保留而不改写该探针或结果。另编写独立边界探针核对正确语义：
- 完整上游历史备份（普通/冷）恢复合法记忆、保留墓碑、不复活：U-02/U-03/U-04 PASS；
- facade 缺旧源 raw/wrapped 占位明确拒绝且活体字节不变、无残留：F-01/F-02/F-03 PASS；
- facade 接受共享适配器生成的合法快照（裸/包装）并正确恢复且与普通恢复语义一致：F-04/F-05/F-06 PASS。

## 4. 保留限制与观察

1. 本机仅 Node v22.23.4；Node 24 证据来自固定候选 HEAD 的 Windows CI（job 步骤均 success），未在本机复跑 Node 24。
2. 未执行真实 Host / 真实 QQ / 真实模型 / 真实用户备份；仅隔离 staging 合成数据；未验证整机硬杀、掉电下的多文件全局原子性。
3. 运行时读写与恢复并发仍观察到 Windows 瞬时 EPERM（本轮 writer restore 成功 575/失败 45、peer 成功 2259/失败 33；reader restore 成功 521/失败 5、peer 26111 成功 0 失败），重试后无损坏/复活/残留；旧根因仍未证实，恢复/回退仍要求停机停写。
4. 既有入口不对称观察沿用：公开 facade `restoreBackup` 不检查停写 fence/检查点（V-09 观测），普通恢复使 main-session recovery 账本失效而 facade 不失效（V-10 观测），均为既有行为，非本候选新增。
5. 候选报告 §5 描述“未改导出侧 `buildLifeMemoryBackup` 占位注入行为”与实际代码存在细微出入：PR #65 起 `buildLifeMemoryBackup` 已调用 `identityBackupFiles` 适配 legacy-only 导出；本候选未回退该行为，真实上游 2.8.7 导出格式仍按 U-01 复现成功。此为描述核对，不构成阻断。

6. 远端已存在同任务另一份验收报告 [PR #72](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/72)（非本会话产出，结论为通过）；其歧义格式断言仅覆盖“含旧源”场景。本报告基于同一固定候选独立复现了“无旧源”分支差异，供主控对照裁定。

## 5. 证据与复现

- 复现说明：`docs/current/testing/r4-v06-r6-evidence/REPRODUCE.md`
- 独立边界探针：`docs/current/testing/r4-v06-r6-evidence/probes/r4-v06-r6-independent-boundary.mjs`
- 原 25 项探针副本（PR #68 原样）：`docs/current/testing/r4-v06-r6-evidence/probes/reference-r4-v06-r5-independent.mjs`
- 脱敏日志：`docs/current/testing/r4-v06-r6-evidence/logs/`（含 `environment.txt`、`ci-evidence-candidate.json`、`SHA256SUMS.txt`）
- 关键 SHA：候选 `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`；基线 #65 `f8664335fc0616b637ca2648a1166a8eb12aa13e`；上轮报告 #68 `7507cb8cb16b1941e1c96141f79318e85bc3f483`
