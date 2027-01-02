# R4-D06-R8 修复报告：记忆备份导出入口拒绝不可恢复的歧义空 canonical 账本（C-03/C-04 收尾）

**结论：C-03/C-04 修复完成。普通备份导出与带进度导出两个真实入口复用恢复侧同一分类判定，对无法恢复的歧义空 canonical 账本在导出入口抛错、不落盘、不返回虚假成功，不再生成被宣称 `sha256-verified` 有效却无法恢复的备份；健康 profile、legacy-only 适配、权威空账本、精确历史占位、删除墓碑、损坏拒绝与含旧源歧义拒绝行为全部保留；PR #79 已独立验证通过的 A02 恢复侧修复零改动保留。基线 RED / 候选 GREEN，原 402/402 门禁、历史回归矩阵、发行一致性、运行时 overlay 与 AST 全部通过。**

- 任务：R4-D06-R8｜记忆备份导出收尾（限定收尾任务，不重新开发记忆内核）
- 开发基线（固定）：PR [#77](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/77) `a30f6aaccb0f0a6f57e1d70225a876519ce96590`
- 独立退回报告（固定输入）：PR [#79](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/79) `b08bbce71eacabbf83a147bd65afa228ebe00dff`，报告 `docs/current/testing/R4_V06_R7_INDEPENDENT_ACCEPTANCE_20270101.md`
- 候选分支：`codex/r4-d06-r8-export-reject-ambiguous-empty-20270102`（Draft PR，base=`codex/r4-d06-r7-ambiguous-empty-ledger-20270101`，即 PR #77 head 分支，堆叠候选链）
- 本报告提交 SHA：见交付回执与 PR 正文（报告无法内嵌自身提交 SHA）
- 环境：Windows（win32，真实 NTFS）；Node v22.23.4；Git 2.55.0.windows.3；固定上游归档 sha256 与 #79 证据记录一致（见 `r4-d06-r8-evidence/logs/environment.txt`）；Node 24 仅由 CI 提供
- 范围与限制：仅隔离 staging 与合成数据；未合并、未部署、未真实外发；未修改 management/status；未改恢复侧语义；HTTP 完整 Host 未启动，HTTP 入口结论为源码路径核对 + 同一函数级实测闭环

## 1. 修复内容与依据

### 1.1 唯一阻断项（PR #79 §2）

独立验收证实：候选 #77 已修复恢复侧（A-02 三入口一致拒绝），但导出入口 `createLifeMemoryBackup` / `createLifeMemoryBackupWithProgress`（经 `buildLifeMemoryBackup` → `identityBackupFiles(...,{entry:'export'})`）对无旧源歧义空 canonical 四形态（partial-policy / extra-field / missing-migration / missing-pending）仍原样透传进备份包，`inspectLifeMemoryBackup` 返回 `integrity:'sha256-verified'`，HTTP `memory/backup/export` 同路径保存文件并返回 `ok:true`；而该包在普通恢复、冷回退、facade 三入口全部被拒绝——即"不可恢复导出被宣称有效"（C-03/C-04）。主控裁定：收紧导出，允许仅修不合规范历史测试健康种子，保留原始日志、原失败对照、断言及实际负例，不豁免导出，不重做恢复侧（R16 首批签收与 R17 任务卡）。

### 1.2 代码变更（一个分类，无第二套机制）

产品代码变更仅 `overlay/dsh-dafeiyu-life/lib/data-backup.mjs`：

1. `identityBackupFiles(files)` 移除 `entry` 选项与导出豁免分支：歧义空 canonical（既非精确 7 键历史导出占位、也非权威 8 键空账本）无论是否携带旧源、无论从哪个入口进入（普通恢复、冷回退、公开 facade、普通导出、带进度导出），一律在同一处抛错。导出与恢复从此字面共用同一段分类代码，不存在第二套判断机制。
2. `buildLifeMemoryBackup` 改为不带选项调用 `identityBackupFiles`，注释同步说明：导出与全部恢复入口共享同一分类；健康空账本、精确历史占位（含旧源时内存适配、无旧源时逐字节透传）与墓碑账本导出行为不变。
3. HTTP 入口 `manualBackupExport`（`index.js`）零改动：导出函数抛错后经既有 catch 返回 `ok:false`（非流式 400 / 流式 error 事件），不会执行 `saveBackupJson`，因此不会生成任何被宣称有效的备份文件；带进度入口同理。自动备份链路（`runDailyBackup`）走同一导出函数，同样 fail-closed。

行为保留清单（全部有专项探针证据）：权威 8 键空账本导出并按合法空恢复（陈旧旧源不回填）；精确 7 键历史占位无旧源时导出逐字节透传并按合法空恢复、含旧源时导出内存适配（C-02 语义）；删除墓碑 canonical 导出并恢复保留墓碑；含旧源歧义空导出拒绝（C-05，原本就拒绝）；损坏 canonical 导出拒绝（C-06）；健康 profile 导出往返有效（C-01）；空 profile 导出精确占位往返（C-07）。

### 1.3 历史测试健康种子调整（主控授权范围内）

导出收紧后，三个历史探针的 bundle 模板种子（`policy:{}` 歧义空形态）在模板导出处崩溃，属种子不合规范而非断言失败。按主控授权仅调整种子，全部断言、负例与期望结果零改动；原始探针文件不入库改动，调整副本集中放在 `r4-d06-r8-evidence/probes/` 并逐文件说明：

| 探针 | 原始文件 | 原文件在候选上 | 调整副本与结果 |
|---|---|---|---|
| 原 25 项（#68 传递副本，sha `bbb037c1…`） | 模板种子 `policy:{}` 8 键歧义空 | 模板导出抛错崩溃（`logs/r5-25-original-candidate-harness-crash.jsonl`） | `reference-r4-v06-r5-independent-healthy-seed-r8.mjs`：基线 24/25、候选 24/25，唯一 FAIL 仍为原 H-05（原始 FAIL 保留，见 `logs/r5-25-seedfix-*.jsonl`） |
| R6 h05 边界 | 模板种子同上 | 同上崩溃 | `r6-h05-boundary-healthy-seed-r8.mjs`：基线/候选均 exit 0，期望全成立 |
| R6 历史占位 | 模板种子同上 | 同上崩溃 | `r6-historical-placeholder-probe-healthy-seed-r8.mjs`：基线/候选均 exit 0 |
| PR #62 pr58 一致性（6 项） | `state()` 种子 6 键无 migration | 同上崩溃（`logs/pr58-original-candidate-harness-crash.jsonl`）；基线原文件通过 | `pr58-consistency-healthy-seed-r8.mjs`：基线/候选均 6/6；同源产品脚本 `scripts/verify-identity-recovery-consistency.mjs` 做同款种子修正（13/13） |

模板种子统一改为权威空账本（默认 policy + `migration.legacySessionFiles:[]` + `pendingCandidates:[]`），仅影响模板底座（其 canonical 在各断言中均被显式覆盖），不改变任何被测负例。其余历史探针（17 项边界、24 项对抗、r2/r3/pr40/锁/重试/压力/并发/混合大小写/读写、r5-diag、r5-mini、r6-upstream）模板种子本就是合法形态，原文件零改动双侧复跑通过。

## 2. 基线 RED / 候选 GREEN

### 2.1 导出侧专项探针（本任务新写，13 项）

`probes/r4-d06-r8-export-reject.mjs`（sha256 见 `SHA256SUMS.txt`）：

| 检查 | 基线 `a30f6aa` | 候选 |
|---|---|---|
| X-01 歧义空四形态 ×普通导出：抛错、不落盘、源目录字节不变、无残留（若仍产出包则必须同时证明其被三入口拒绝才记违规） | **FAIL ×4（RED）**：导出成功 + `sha256-verified` + 三入口全拒 | PASS ×4 |
| X-02 带进度导出入口同形态 | **FAIL（RED）** | PASS |
| X-03 健康 profile 导出往返 | PASS | PASS |
| X-04 legacy-only 导出适配占位并恢复 | PASS | PASS |
| X-05 权威空账本导出并按合法空恢复、陈旧旧源不回填 | PASS | PASS |
| X-06 精确 7 键占位无旧源逐字节透传导出并合法空恢复 | PASS | PASS |
| X-07 含旧源歧义空导出拒绝 | PASS | PASS |
| X-08 损坏 canonical 导出拒绝 | PASS | PASS |
| X-09 墓碑 canonical 导出并保留墓碑 | PASS | PASS |
| X-10 所有成功导出的包均可被普通恢复（不存在"宣称有效却不可恢复"） | PASS | PASS |
| **合计** | **8/13（RED）** | **13/13（GREEN）** |

日志：`logs/r8-export-probe-baseline-8of13-RED.jsonl`、`logs/r8-export-probe-candidate-13of13.jsonl`。

### 2.2 #79 独立探针原样复验（22 项）

| 基线 `a30f6aa` | 候选 |
|---|---|
| 20/22，FAIL=C-03、C-04（与 #79 报告一致，阻断项复现） | **22/22**（A-01/A-02/B-01…B-07/C-01…C-07 全部通过，A02 恢复侧修复保留成立） |

日志：`logs/v79-independent-baseline-20of22-RED.jsonl`、`logs/v79-independent-candidate-22of22.jsonl`。

## 3. 回归矩阵（基线/候选双侧）

| 套件 | 原样/副本 | 基线 | 候选 |
|---|---|---|---|
| 原 17 项边界探针（sha `39793f6e…`） | 原样 | 17/17 | 17/17 |
| 原 25 项探针 | 原样 | —（候选侧崩溃证据入库）；历史结果 24/25 由副本复现 | 模板种子崩溃（记录保留） |
| 原 25 项探针（健康种子副本） | 仅种子 | 24/25（H-05 原始 FAIL 保留） | 24/25（同左） |
| PR #62 原 24 项对抗 | 原样 | 24/24 | 24/24 |
| r2-functional 15 / r3-adversarial 13 | 原样 | 全过 | 全过 |
| pr40-functional 8 / pr40-backup 8 | 原样 | 全过 | 全过 |
| r2-lock 8 / r2-retry 8 / r2-stress 1000 / r4-concurrency / r4-mixedcase（textResurrected:false）/ r4-read-save | 原样 | 全过 | 全过 |
| pr58 一致性 6 项 | 原样（基线）/ 健康种子副本（候选） | 6/6 | 6/6（副本） |
| r5-diag-divergence 12 / r5-mini-legacy / r6-upstream-export | 原样 | 全过 | 全过 |
| r6-h05 边界 / r6 历史占位 | 健康种子副本 | exit 0 全成立 | exit 0 全成立 |
| `verify-identity-recovery-consistency.mjs` 13 项 | 产品脚本（种子同款修正） | 13/13 | 13/13 |
| `verify-recovery.mjs` 13 项 | 原样 | 13/13 | 13/13 |

日志见 `logs/`（文件名含套件与结果）。

## 4. 门禁、发行一致性、运行时与 AST

| 检查 | 结果 | 证据 |
|---|---|---|
| `check-all`（语法 293 文件、补丁覆盖、隐私扫描、设计锁、离线测试 62 文件） | **402/402** 全过 | `logs/check-all-candidate-402of402.txt`、`logs/privacy-scan-candidate.txt` |
| 发行补丁一致性（`verify-patch-apply --local-archives`，固定上游 sha256 归档） | 通过；`patches/dsh-dafeiyu-life-final-sync.patch` 的 `lib/data-backup.mjs` 段已用 R5 证据树 `tools/regen_final_sync.py` 同款脚本再生成 | `logs/patch-apply-candidate.txt` |
| 运行时 overlay / 记忆运行时 / 会话重绑 | 全过 | `logs/runtime-overlay-candidate.txt`、`logs/identity-memory-runtime-candidate.txt`、`logs/session-rebind-candidate.txt` |
| AST 审计（`XIAOMAN_AST_AUDIT=1`） | 441 节点 / 1111 边 / 0 unresolved / 2 既有环（与基线相同两环）；forbidden 空、expandedCycles 空；acorn 提取夹具通过 | `logs/ast-audit-candidate.txt`、`logs/ast-extract-fixture-candidate.txt` |
| Windows CI（Node 24） | 见交付回执与 PR 正文（PR CI `check-all (windows-latest)`，head SHA 为固定候选） | PR 正文记录运行链接 |

## 5. 保留限制

1. HTTP `memory/backup/export` 未启动完整 Host 做真实 HTTP 往返；结论基于 `manualBackupExport` 源码路径核对（导出函数在 `saveBackupJson` 之前抛错，既有 catch 返回 `ok:false`，不写文件）与对同一组导出/检查函数的函数级实测闭环（X-01/X-02/X-10）。与 #79 验收同口径，属 L0 函数级证据。
2. 本机仅 Node v22.23.4；Node 24 证据由 PR CI 提供，未在本机复跑。
3. 仅隔离 staging 与合成数据；未接触真实 profile、QQ、模型或用户备份。
4. 未验证掉电/整机硬杀下多文件全局原子性（既有登记，不在本任务范围）。
5. 历史探针原始文件保持字节不变（sha256 与 #74/#79 证据记录一致）；崩溃日志与历史 FAIL（H-05）一并入库保留，未删除任何负例或降低断言。
6. `dependency-inventory.json` 为 `verify-patch-apply` 运行期产物，不入库，不在固定 SHA 内。

## 6. 组合准入意见

- C-03/C-04 已按主控裁定收紧：两个真实导出入口与恢复入口共用同一 `identityBackupFiles` 分类，歧义空 canonical 全入口 fail-closed，导出不返回虚假成功、不生成不可恢复备份。
- A02 恢复侧修复（PR #77 已独立验证部分）零改动保留；A-01/A-02/B-01…B-07 由 #79 探针原样复验 22/22。
- 建议独立验收范围收敛为：X-01/X-02/X-10（导出拒绝与不落盘）、C-01/C-02/C-05/C-06/C-07 等价导出正负例、A-02 抽样、历史探针种子调整审查（原始文件 sha256 与副本 diff）、发行/AST/CI 复核；无需重做全部历史探针。
- 不放行 T08/T13、不批准合并、部署或真实外发；本报告不修改 management/status。

## 7. 交付物

- 报告：`docs/current/testing/R4_D06_R8_EXPORT_REJECT_CLOSEOUT_REPORT_20270102.md`（本文件）
- 证据目录：`docs/current/testing/r4-d06-r8-evidence/`（`REPRODUCE.md`、`SHA256SUMS.txt`、`probes/`、`logs/`）
- 固定 SHA：开发基线/被测候选（修复前）`a30f6aaccb0f0a6f57e1d70225a876519ce96590`；退回报告 `b08bbce71eacabbf83a147bd65afa228ebe00dff`；候选 HEAD 与报告提交 SHA 见交付回执。
