# R4-V06-R7 独立验收报告：PR #77 歧义空 canonical 账本修复（B-R6-1）

**结论：退回（FAIL）。唯一阻断项：真实导出入口仍把不可恢复的歧义空 canonical 账本备份宣告为有效（C-03/C-04）。B-R6-1 修复本身独立复验成立：无旧源歧义空账本在普通恢复、冷回退、公开 facade 三入口一致在写入前拒绝且活体字节不变，A-02 四形态由基线的 FAIL 转为 PASS；旧 H-05 保留原始 FAIL、候选拒绝语义正确；原回归、门禁、发行一致性、AST 与固定 HEAD Windows CI 全部通过。**

- 任务：R4-V06-R7｜记忆恢复独立验收（会话名：R4-V06-R7｜记忆恢复独立验收）
- 固定被测候选：PR [#77](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/77) `a30f6aaccb0f0a6f57e1d70225a876519ce96590`（测试分支 `codex/r4-d06-r7-ambiguous-empty-ledger-20270101`，base `codex/r4-d06-r3-backup-recovery`）
- 开发基线：PR [#69](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/69) `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`
- 上一轮退回报告：PR [#74](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/74) `5e9416bfecc3c48d095795ee6186b2e2ce209109`
- 主控核对：main `4a5143fd6176dbcc0b86119107a9f566186d3b60`；`management/status` 分支 `af32554c0f88e54e41d8018d8621573f8a4895cc`，`docs/current/management/PROJECT_PROGRESS.md` blob `ccd6afe7a875b82333e072fef22825cc88d904a2`。R4-V06-R7 任务卡明确要求“不把不可恢复导出宣称有效”；状态行载明“导出端歧义空占位仍可能透传、恢复拒绝，待独立核真实导出入口；不放行”。
- 环境：Windows 11（10.0.26100，AMD64）；Node v22.23.4；Python 3.13.14；Git 2.55.0.windows.3；固定上游归档 `dsh-dafeiyu-life@2.8.7` sha256 `c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`、`dsh-onebot-qq@0.12.1` sha256 `6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`；隔离 staging 核心模块 sha256 见 `logs/environment.txt`
- 范围与限制：只读核对候选固定 SHA；仅隔离 staging 与合成数据；未修改候选产品代码、测试或探针断言；未合并、未部署、未真实外发；不改 management/status

## 1. 结论摘要

| 验收项 | 结论 | 关键证据 |
|---|---|---|
| 独立复验 A-02（无旧源歧义空 canonical 三入口） | **PASS（修复成立）** | 4 形态（partial-policy / extra-field / missing-migration / missing-pending）普通恢复、冷回退、facade 均在写入前抛错，活体字节不变、无残留（A-02 四项） |
| 基线对照（证明修复非夹具巧合） | **对照成立** | 基线 #69：4 形态普通恢复与冷回退静默接受，普通恢复把活体合法记忆清空（`unchanged:false`），facade 拒绝；A-02 四项 FAIL；候选树仅 `data-backup.mjs`、同步补丁与新增测试文档相对基线变化（`logs/candidate-diff-files.txt`） |
| 含旧源歧义空 | PASS | A-01 四形态三入口全部拒绝 |
| 合法空账本、精确历史占位、墓碑兼容 | PASS | 权威 8 键空账本三入口接受且陈旧旧源不回填（B-01）；精确 7 键占位无旧源时普通/冷合法恢复为空、facade 拒绝且不变（B-02）；精确占位+旧源+活体墓碑三入口恢复另一合法记忆并保留墓碑不复活（B-03）；删除墓碑 canonical 三入口保留（B-04） |
| 损坏数据与缺失旧源 | PASS | 损坏 canonical 结构/JSON 与损坏旧源拒绝且字节不变（B-05/B-06）；H-05 缺旧源 facade 显式拒绝且活体不变（B-07） |
| **真实导出入口是否仍生成“不可恢复却被视为有效”的备份** | **FAIL（阻断项）** | C-03/C-04：`createLifeMemoryBackup` 与 `createLifeMemoryBackupWithProgress` 对无旧源歧义空 4 形态导出成功，`inspectLifeMemoryBackup` 返回 `integrity:'sha256-verified'`，但普通/冷/facade 三入口全部拒绝该包；HTTP `memory/backup/export` 直接走同一路径并保存文件、返回 `ok:true`（见 §2） |
| 旧 H-05 原样探针 | 保留 FAIL（正确拒绝） | 原 25 项 24/25；H-05 因 facade 缺旧源被候选正确抛错后 `r.facade.texts` 为 null 触发探针 TypeError，未改探针与断言；B-07 独立验证正确拒绝语义（见 §3） |
| 历史回归 | PASS | PR #74 原 17 项边界探针候选 17/17、基线 16/17（仅 A-02）；原 25 项 24/25（H-05 原样保留）；原 24 项 24/24；PR #62 pr58 探针 6/6；一致性脚本 13/13；`verify-recovery --stage` 13/13 |
| 发行一致性、门禁、运行时、AST | PASS | 发行补丁逐字节一致：life 55 文件、onebot 36 文件；`check-all` 402/402（4/4 离线测试套件、62 文件）；`verify-runtime-overlay` 91/91；identity-memory-runtime、session-rebind 通过；AST 441 节点/1111 边/0 unresolved/2 既有环，forbidden/expandedCycles 空，AST 夹具通过 |
| 固定 HEAD Windows CI | PASS | PR #77 固定 HEAD 的 `check-all (windows-latest)` completed/success，head SHA 与固定候选一致（`logs/ci-evidence.md`） |

独立新探针 `probes/r4-v06-r7-independent-acceptance.mjs`（本次产出，sha256 `5f9f7cd3e266eb789fbe1e155ae261f3dcfd1c73e238f2ac941b61066f039241`）：22 项，候选 20 PASS / 2 FAIL（C-03、C-04）；基线 18 PASS / 4 FAIL（A-02 四项）。历史探针均为原始文件、未修改：17 项边界探针 sha256 `39793f6e3c8ef8fbc855e01042970edf4adf5f2b6caada5922b81e352f4504f2`、原 25 项探针 sha256 `bbb037c178a34d2514140c4238811bdc5da95ee82d781a1c94f4c2093e1d79f9`、原 24 项探针 sha256 `a60e6f2dc742041c1beb9a5b8ba247dbb19a9b90bb9f0eafefc1f3b08ee67ade`、PR #62 pr58 探针 sha256 `623e57886b20e53d14fc6df2400f33ea5e8e49cd8ec27e597a88b9c6c27e811a`。

## 2. 阻断项：真实导出入口把不可恢复的歧义空备份呈现为有效（C-03/C-04）

### 2.1 验收要求与代码路径

任务卡要求“不把不可恢复导出宣称有效”，且状态行明确要求独立核真实导出入口。候选侧相关路径：

- `overlay/dsh-dafeiyu-life/lib/data-backup.mjs`
  - `identityBackupFiles(files,{entry='restore'}={})` 第 879 行；恢复分支第 901 行：`if(entry!=='export'||names.length)throw Error('长期记忆备份中的空 canonical 账本格式无法判定为历史导出占位或权威空账本，拒绝恢复或回退，避免静默丢失或复活记忆')`。
  - 普通恢复 `restoreBackupFiles`（915 行）→ 第 921 行 `identityBackupFiles(backup.files)`；冷回退 `protectMemoryRollbackFiles`（1042 行）→ 第 1043 行 `identityBackupFiles(files)`；两者使用默认 `entry='restore'`，歧义空一律拒绝（B-R6-1 修复）。
  - 导出 `buildLifeMemoryBackup`（1133 行）→ 第 1136 行显式 `identityBackupFiles(...,{entry:'export'})`；无旧源时歧义空不抛错、原样进入备份包。`createLifeMemoryBackup`（1123 行）与 `createLifeMemoryBackupWithProgress`（1128 行）均走此路径。
  - `inspectLifeMemoryBackup`（1144 行）只校验格式、路径、文件数、字节上限、sha256 与记录结构，**不调用** `identityBackupFiles` 的占位/权威/歧义分类；歧义空包通过校验并返回 `integrity:'sha256-verified'`。`buildLifeMemoryBackup` 自身也调用 `inspectLifeMemoryBackup(bundle)` 后才返回。
- `overlay/dsh-dafeiyu-life/index.js`
  - HTTP 入口 `POST /api/bili-duty/main-session/memory/backup/export` 第 12237 行 → `manualBackupExport(req,res,'memory')`（9707 行）。
  - 第 9726 行：`backup = streaming ? await createLifeMemoryBackupWithProgress(stateDir,progress) : createLifeMemoryBackup(stateDir); summary = inspectLifeMemoryBackup(backup)`；第 9729 行 `saveBackupJson(folder,backup,'dafeiyu-memory')`；第 9730 行返回 `{ok:true,filePath,summary}`。
  - `saveBackupJson`（`backup-directory.mjs` 第 26 行）只做序列化、大小上限与原子落盘，不做内容可恢复性校验。

即：歧义空 canonical 无旧源时，三入口恢复全部拒绝该备份包，但导出入口（API 与 HTTP）仍返回成功、把文件写入备份目录，且摘要显示 `integrity:'sha256-verified'`。这正是“不可恢复导出被宣称有效”。

### 2.2 独立复现（C-03/C-04，合成数据）

在隔离目录构造 4 种歧义空 canonical 形态（无旧 session 源），直接调用候选真实导出 API 与 `inspectLifeMemoryBackup`，再将该包分别交给普通恢复、冷回退、facade：

| 形态（导出源） | 导出 `createLifeMemoryBackup` | `inspectLifeMemoryBackup` | 普通恢复 | 冷回退 | 公开 facade | 判定 |
|---|---|---|---|---|---|---|
| partial-policy-export | 成功返回包 | 成功，`integrity:'sha256-verified'` | 抛错拒绝 | 抛错拒绝 | 抛错拒绝 | 违规 |
| extra-field-export | 成功返回包 | 成功，`integrity:'sha256-verified'` | 抛错拒绝 | 抛错拒绝 | 抛错拒绝 | 违规 |
| missing-migration-export | 成功返回包 | 成功，`integrity:'sha256-verified'` | 抛错拒绝 | 抛错拒绝 | 抛错拒绝 | 违规 |
| missing-pending-export | 成功返回包 | 成功，`integrity:'sha256-verified'` | 抛错拒绝 | 抛错拒绝 | 抛错拒绝 | 违规 |
| partial-policy-export-progress（C-04） | `createLifeMemoryBackupWithProgress` 成功返回包 | 成功，`integrity:'sha256-verified'` | 抛错拒绝 | 未调用 | 未调用 | 违规 |

三入口拒绝时活体字节均保持不变（`liveUnchangedByRestores:true`），说明恢复侧修复有效；问题只在于导出侧把严重不可恢复的包当作正常有效备份交付。对照项显示导出并非一律拒绝歧义：含旧源的歧义导出正确抛错（C-05），损坏 canonical 导出正确抛错（C-06），健康 profile（C-01）、legacy-only（C-02）与空 profile（C-07）导出往返正常。

基线 #69 的 C-03/C-04 记为通过属“空通过”：基线恢复入口本身接受歧义空（A-02 FAIL），故“不可恢复”条件不成立，并非基线导出安全。

### 2.3 开发者自述与独立核到的约束

候选随附报告 `docs/current/testing/R4_D06_R7_AMBIGUOUS_EMPTY_LEDGER_FIX_REPORT_20270101.md`（sha256 `f0156402b7ae69e08a2421dbc74e8696f0c01b48cf079c61dd674382a5d411da`）§3.3 已如实申报：导出只读取 profile、不改写活体记忆，歧义空账本不会由真实 store 写出，仅存在于合成夹具；导出的此类包会被三入口拒绝；并注明“若主控认为导出也应拒绝，可在后续任务中收紧（一行改动）”。

开发者另指出无条件导出拒绝会破坏未修改历史探针的夹具种子。独立核对结论：属实。
- 原 25 项探针 `identity()` 使用 `policy:{}`（缺默认 policy 数值键），`createLifeMemoryBackup` 在模板种子处调用（第 41 行）；
- 原 24 项探针 `identity()` 使用 `policy:{}` 且无 `pendingCandidates`，模板种子同样调用；
- PR #62 pr58 探针 `state()` 使用 `policy:{}` 且缺 `migration`/`pendingCandidates`，模板种子同样调用。

因此这是需要在主控层面明确取舍的口径冲突，而不是单一代码笔误：
- 方案 A（按任务卡字面执行）：导出入口对无旧源歧义空同样拒绝（或至少不再返回成功/有效摘要）；经主控同意后仅调整历史探针的导出种子（保持断言不变），并新增导出侧回归（4 形态拒绝、C-01/02/05/06/07 保持）。
- 方案 B（主控豁免导出侧）：修改任务卡口径，明确“导出只读 + 恢复三入口一致 fail-closed”为满足，且导出摘要在文档/界面中不得被解读为“可恢复”。

验收方按当前任务卡与状态行判定为 FAIL，不擅自放宽；A-02/B-R6-1 修复本身无需返工。

### 2.4 修复方向（仅供参考）

导出路径复用同一分类判定：歧义空 canonical（无旧源）在导出入口与恢复入口一致抛错，HTTP 导出经既有 catch 返回 `ok:false` 与错误文案；同步补充导出回归；历史夹具种子按主控裁定处理。避免新增第二套分类规则。

## 3. 已独立验证成立的部分（B-R6-1 / A-02 及边界）

候选相对基线的产品代码变化仅 `overlay/dsh-dafeiyu-life/lib/data-backup.mjs`（`identityBackupFiles` 增加 `entry` 参数与无旧源歧义空拒绝；导出侧显式 `{entry:'export'}`）与 `patches/dsh-dafeiyu-life-final-sync.patch` 同步层（外加新增开发测试文档），其余 `identity-memory-restore.mjs`、`identity-memory-store.mjs`、`long-term-memory.mjs` 与基线一致（`logs/candidate-diff-files.txt`）。

独立探针验证矩阵（候选 20/22 PASS）：

- A-02 无旧源歧义空四形态：普通/冷/facade 全部抛错，活体字节不变、无 `.tmp/.restore-/.rollback-/.bak` 残留；基线同用例普通恢复会清空活体合法记忆（A-02 四形态 FAIL）。
- A-01 含旧源歧义空四形态：三入口拒绝。
- B-01 权威 8 键空账本（含默认 policy 数值键、`pendingCandidates:[]`）：三入口接受，陈旧旧源不回填。
- B-02 精确 7 键历史占位且无旧源：普通/冷按合法空备份恢复为空；facade 因缺旧源明确拒绝且活体不变。
- B-03 精确占位 + 旧源 + 活体墓碑：三入口一致恢复另一合法记忆、保留墓碑、不复活已删文本。
- B-04 删除墓碑 canonical：三入口接受并保留墓碑。
- B-05 损坏 canonical（截断 JSON、非法行、缺数组）：拒绝且字节不变。
- B-06 损坏旧源：拒绝且字节不变。
- B-07 H-05 缺旧源：facade 对裸对象与包装对象均显式拒绝，活体不变、无残留。

H-05 原样探针（PR #68 原样副本）复跑候选 24/25：唯一 FAIL 为原 H-05，`harnessError: TypeError: Cannot read properties of null (reading 'includes')`，因探针把缺旧源占位传给 facade，候选正确抛错后 `r.facade.texts` 为 null；未修改探针或期望，原始 FAIL 记录保留，裁定沿用并独立补强（B-07）。

## 4. 回归、门禁、发行、AST 与 CI

| 检查 | 结果 | 证据文件 |
|---|---|---|
| PR #74 原 17 项边界探针（候选/基线） | 候选 17/17；基线 16/17（仅 A-02） | `logs/boundary17-candidate.jsonl`、`logs/boundary17-baseline.jsonl` |
| 独立新探针（候选/基线） | 候选 20/22（FAIL：C-03、C-04）；基线 18/22（FAIL：A-02 四形态） | `logs/independent-candidate.jsonl`、`logs/independent-baseline69.jsonl` |
| 原 25 项探针（未修改） | 24/25，H-05 原始 FAIL 保留 | `logs/r5-25-candidate.jsonl` |
| 原 24 项对抗探针（未修改） | 24/24 | `logs/r4-24-candidate.jsonl` |
| PR #62 pr58 探针（未修改） | 6/6 | `logs/pr58-6-candidate.jsonl` |
| 一致性与恢复回归 | 一致性脚本 13/13；`verify-recovery --stage` 13/13 | `logs/consistency-candidate.txt`、`logs/verify-recovery-candidate.txt` |
| 发行补丁一致性（本地上游归档） | life 55 文件、onebot 36 文件逐字节 LF 归一一致 | `logs/patch-apply-cand.txt` |
| check-all 门禁 | 402/402，4/4 离线测试（62 文件），全部门禁通过（含隐私扫描、设计锁、依赖清单等） | `logs/check-all-cand.txt` |
| 运行时 overlay / 记忆运行时 / 会话重绑 | overlay 91/91；identity-memory-runtime 通过；session-rebind 通过 | `logs/runtime-overlay-cand.txt`、`logs/identity-runtime-cand.txt`、`logs/session-rebind-cand.txt` |
| AST 审计（`XIAOMAN_AST_AUDIT=1`） | 441 节点 / 1111 边 / 0 unresolved / 2 既有环（与基线相同两环）；forbidden 空、expandedCycles 空；`ast-audit/verify.mjs` 提取与图集成夹具通过 | `logs/ast-cand.txt`、`logs/ast-extract-cand.txt` |
| 固定 HEAD Windows CI | `check-all (windows-latest)` completed / success，head SHA 为固定候选 | `logs/ci-evidence.md` |

## 5. 保留限制

1. 本机仅 Node v22.23.4；Node 24 仅由固定候选 HEAD 的 Windows CI 提供证据，未在本机复跑。
2. HTTP `memory/backup/export` 未启动完整 Host 服务做真实 HTTP 往返；结论基于 `manualBackupExport` 代码路径核对（第 9707–9733、12237 行）及对同一组导出/检查/保存函数的直接函数级实测（C-03/C-04 与 `saveBackupJson` 实现核对）。导出 API 层结论（包被判定为有效但恢复三入口拒绝）已由函数级实测闭环。
3. 仅隔离 staging 与合成数据；未接触真实 profile、QQ、模型或用户备份；未验证掉电/整机硬杀下多文件全局原子性。
4. 在同步树中运行 `check-all` 生成了 `dependency-inventory*.json`，为运行期产物，不在固定候选 SHA 内；候选源码与探针断言均未修改。

## 6. 组合准入意见

- PR #77 当前**不放行**：唯一阻断项为导出入口把不可恢复的歧义空备份呈现为有效（C-03/C-04），与任务卡“不把不可恢复导出宣称有效”及状态行“待独立核真实导出入口；不放行”直接冲突。
- A-02/B-R6-1 修复已独立验证成立，现有恢复侧实现可保留；若主控裁定按方案 A 收紧导出，建议开发者仅改导出侧判定并补导出回归，复验范围可收敛为 C-03/C-04、C-01/02/05/06/07 与 A-02 抽样，无需重做全部历史探针（历史夹具种子调整需主控明确许可）；若按方案 B 豁免，则应先更新任务卡表述，届时本报告其余项已支持限定通过。
- 旧 H-05 保留 FAIL 的裁定沿用 PR #74 §3；不放行 T08/T13、不批准合并、部署或真实外发；本报告不修改 management/status。

## 7. 交付物与证据

- 报告：`docs/current/testing/R4_V06_R7_INDEPENDENT_ACCEPTANCE_20270101.md`（本文件）
- 证据目录：`docs/current/testing/r4-v06-r7-evidence/`（`REPRODUCE.md`、`SHA256SUMS.txt`、`probes/`、`logs/`）
- 独立探针：`docs/current/testing/r4-v06-r7-evidence/probes/r4-v06-r7-independent-acceptance.mjs`
- 固定 SHA：候选 `a30f6aaccb0f0a6f57e1d70225a876519ce96590`；基线 `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`；上轮报告 `5e9416bfecc3c48d095795ee6186b2e2ce209109`；报告提交 SHA 见交付 PR/回执（报告无法内嵌自身提交 SHA）。
- 证据文件逐一 sha256 见证据目录 `SHA256SUMS.txt`。
