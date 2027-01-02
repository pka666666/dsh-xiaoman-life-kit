# R4-V06-R8 独立验收报告：记忆备份导出收紧与收尾（限定证据，不放行）

**结论：BLOCKED / 不放行（仅保留限定证据）。固定候选的功能修复、回归、历史种子调整、发行一致性、AST 及本机门禁独立复核通过；但任务前置未满足：固定候选 `587198cd049c38e5b7ba503389d7804fee7277b6` 没有 Draft PR，也没有固定 HEAD 的 Windows CI（GitHub 查询 check-runs 与 workflow runs 均为 0）。按任务卡“无CI仅保留限定证据，不放行”，不予准入，不进入组合。**

- 任务：R4-V06-R8｜记忆备份收尾验收（会话名：R4-V06-R8｜记忆备份收尾验收）
- 固定候选：`587198cd049c38e5b7ba503389d7804fee7277b6`（远端测试分支 `codex/r4-d06-r8-export-reject-ambiguous-empty-20270102`）
- 开发基线（PR [#77](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/77)）：`a30f6aaccb0f0a6f57e1d70225a876519ce96590`
- 独立退回报告（PR [#79](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/79)）：`b08bbce71eacabbf83a147bd65afa228ebe00dff`
- 核对的状态入口：`management/status` 分支 `50321c45cbd7342b6d2ca9d51e7f487ca621ff4f`（2027-01-02 读取；R18 任务卡与候选说明未变）
- 环境：Windows 11（win32 10.0.26100，x64）；Node v22.23.4；Python 3.13.14；Git 2.55.0.windows.3；上游归档 sha256 与 #79 证据一致（见 `r4-v06-r8-evidence/logs/environment.txt`）
- 范围与限制：只读核对固定候选；仅隔离 staging 与合成数据；未修改候选产品代码、测试或探针；未合并、未部署、未真实外发；未修改 `management/status`

## 1. 结论摘要

| 验收项 | 结论 | 关键证据 |
|---|---|---|
| 前置：Draft PR 与固定 HEAD Windows CI | **未满足（阻断准入）** | 候选分支远端存在且 HEAD 等于固定候选，但 PR 查询 0 条、commit check-runs 0 条、workflow runs 0 条；PR #77 固定 HEAD 的 `check-all (windows-latest)` 为 success（仅作基线输入，不替代候选 CI） |
| 独立复验 C-03/C-04（导出拒绝不可恢复歧义空） | PASS | 独立探针 14/14；基线 9/14（4 形态导出 + 写入闸门 FAIL）；#79 原 22 项探针候选 22/22、基线 20/22（C-03/C-04 FAIL，与 #79 一致） |
| 13 项导出测试 | PASS | 开发探针候选 13/13、基线 8/13 RED，失败项与报告一致 |
| 不可恢复备份不导出成功、不落盘 | PASS（L0 函数级 + 源码路径） | 两个真实导出入口对四形态均抛明确分类错误、无返回值；源目录字节不变、无残留；模拟真实 HTTP 成功侧写入闸门时目标目录不变；`index.js` 中 `saveBackupJson` 仅在导出与检查成功后执行 |
| 健康备份/合法空账本/旧备份/墓碑/损坏拒绝 | PASS | 健康普通与带进度导出一致且可恢复；权威空账本恢复为空且陈旧旧源不回填；精确占位无旧源逐字节透传、有旧源/legacy-only 内存适配；墓碑保留；损坏 JSON/结构/坏行/旧源均拒绝 |
| 抽验 A02 恢复修复 | PASS | #79 原 22 项探针含 A-02 四形态三入口全部通过；独立探针 I-14 抽验普通恢复/冷回退/facade 均拒绝、活体字节不变、无残留 |
| 历史测试种子调整审查 | 通过（附证据包缺陷） | 仅改模板种子与新增 import/注释；全部断言零改动；原始探针、原失败与崩溃日志保留；但开发报告引用的部分门禁日志未提交且不在 SHA256SUMS 中 |
| 发行一致性、AST、本机门禁 | PASS | `check-all` 402/402；发行补丁 life 55 文件、onebot 36 文件逐字节一致；AST 441 节点/1111 边/0 unresolved/2 既有环，forbidden/expandedCycles 空；运行时 overlay 91/91、记忆运行时/会话重绑/一致性 13/13/恢复回归 13/13 |
| 候选固定 HEAD Windows CI | **缺失** | 无 check-run、无 workflow run，Node 24 证据未提供 |

## 2. 前置核对与阻断（准入）

1. 远端测试分支 `codex/r4-d06-r8-export-reject-ambiguous-empty-20270102` HEAD 为 `587198cd049c38e5b7ba503389d7804fee7277b6`，与固定候选一致，候选 SHA 未变化，无需主控重新固定。
2. 对仓库执行只读查询：按该 head SHA 查询 check-runs 与 Actions workflow runs 均返回 0；按 head 分支查询 PR（含全部状态）返回 0 条。候选未补交 Draft PR，也没有固定 HEAD 的 Windows CI。
3. 对照输入 PR #77 固定 SHA `a30f6aac...` 的 `check-all (windows-latest)` 为 completed/success；该证据属于基线输入，不能替代候选自身 CI。
4. 按 R18 任务卡与主控裁定，前置未补交时只能保留限定证据、不放行；因此本报告的功能 PASS 不转化为准入通过，不纳入组合。原实施者需补交 Draft PR 与固定 HEAD Windows CI（若 HEAD 变化需主控重新固定），再由主控核对。

## 3. 独立复验：C-03/C-04 与 13/22 项探针

所有探针在隔离 staging 上运行；staging 由固定上游归档构建，候选 staging 的 `data-backup.mjs` 与候选 overlay 逐字节一致，基线 staging 保留 `entry:'export'` 豁免分支差异（哈希见 `logs/environment.txt`）。

| 探针 | 候选 `587198cd` | 基线 `a30f6aac` | 日志 |
|---|---|---|---|
| 本报告独立探针（14 项） | **14/14 PASS** | 9/14（I-01～I-04 四形态导出、I-13 写入闸门 FAIL） | `logs/independent-candidate.jsonl`、`logs/independent-baseline.jsonl` |
| #79 原 22 项独立探针（未修改） | **22/22 PASS** | 20/22，FAIL=C-03、C-04（与 #79 报告一致） | `logs/v79-independent-candidate-22of22.jsonl`、`logs/v79-independent-baseline-20of22-RED.jsonl` |
| 开发 13 项导出探针（未修改） | **13/13 PASS** | 8/13 RED（X-01 四形态 + X-02） | `logs/dev-export-candidate-13of13.jsonl`、`logs/dev-export-baseline-8of13-RED.jsonl` |

独立探针覆盖：
- I-01～I-04：无旧源歧义空 canonical 四形态（partial-policy / extra-field / missing-migration / missing-pending），同时验证普通导出 `createLifeMemoryBackup` 与带进度导出 `createLifeMemoryBackupWithProgress`。
- I-05：含旧源歧义空仍拒绝两个导出入口。
- I-06：健康 profile（两条记忆 + 墓碑）普通导出与带进度导出均成功、`inspectLifeMemoryBackup` 为 `sha256-verified`、可恢复。
- I-07：真实 store 写出的权威空账本可导出并恢复为空，陈旧旧源不回填。
- I-08：精确 7 键历史占位且无旧源时逐字节透传导出，普通恢复/冷回退按合法空接受。
- I-09：legacy-only（精确占位 + 旧 session 源）导出时在内存适配，恢复合法记忆并保留旧源墓碑、不复活。
- I-10：仅删除墓碑 canonical 导出并恢复后墓碑仍在、无记忆复活。
- I-11：损坏 canonical（截断 JSON、缺数组、非法空行）两个导出入口均拒绝且源目录不变。
- I-12：损坏旧源 JSON 两个导出入口均拒绝且源目录不变。
- I-13：模拟真实 HTTP 导出成功侧顺序（`requireBackupDirectory` → 导出 → 检查 → `saveBackupJson`），拒绝时目标目录零新增/零残留。
- I-14：A02 抽样（无旧源歧义空 partial-policy），普通恢复、冷回退、公开 facade 三入口均拒绝且活体字节不变、无残留。

## 4. “不导出成功、不落盘”核验

- 两个真实导出入口在 `identityBackupFiles(files)` 共享分类处抛出同一错误（“长期记忆备份中的空 canonical 账本格式无法判定为历史导出占位或权威空账本，拒绝恢复或回退…”），发生在构建 bundle 与 `inspectLifeMemoryBackup` 之前，无返回值可被当作成功结果。
- 带进度入口只发出 `manifest` 进度阶段后抛错，未产生结果/成功事件；独立探针记录 `stages:["manifest"]`。
- HTTP 入口源码路径核对：`overlay/dsh-dafeiyu-life/index.js` 中 `manualBackupExport` 先调用 `createLifeMemoryBackup` / `createLifeMemoryBackupWithProgress` 与 `inspectLifeMemoryBackup`，成功后才调用 `saveBackupJson`；任一异常进入既有 catch，非流式返回 400 `{ok:false,error}`，流式发送 error 事件并结束，均不执行 `saveBackupJson`，不生成备份文件。对应 `saveBackupJson` 自身也仅在成功路径以原子暂存+改名落盘。
- 限制：未启动完整 Host 做真实 HTTP 往返（与 #79 同口径，L0 函数级证据 + 源码路径核对）。流式入口沿用既有协议：先写 200 NDJSON 头，失败时发送 `error` 事件且无 `result`，不落盘；此处不将其表述为实机 HTTP 证据。
- 说明：`inspectLifeMemoryBackup` 本身仍只做结构、路径、字节与 sha256 校验，不承担分类；但导出入口已在调用它之前拒绝歧义空，恢复三入口也拒绝，故不再存在“导出宣告有效而恢复全拒”的路径。

## 5. 历史测试种子调整与原证据审查

- **原始探针文件保持不变**：候选树中 `docs/current/testing/r4-d06-r6-evidence/probes/` 与 `r4-d06-r7-evidence/probes/` 的历史探针与上一轮一致（哈希见 `logs/probe-hashes.txt`）：原 25 项探针 `bbb037c1…`、原 17 项边界 `39793f6e…`、PR #62 pr58 原探针 `623e5788…`，均未被修改或删除。
- **调整副本仅改健康种子**（diff 见 `logs/seed-adjustment-diffs.txt`）：
  - `reference-r4-v06-r5-independent-healthy-seed-r8.mjs`：仅新增 `identity-memory-store.mjs` import，并将模板种子 `identity([])` 的 `policy:{}` 补为默认 policy 值；全部断言、负例、期望未改。
  - `r6-h05-boundary-healthy-seed-r8.mjs`：仅新增 import 与同一处模板种子 policy 补全。
  - `r6-historical-placeholder-probe-healthy-seed-r8.mjs`：仅将模板种子改为 `identity([], [], { policy: { ...DEFAULT_POLICY } })`（原已含 migration/pending，补全后为权威空账本）。
  - `pr58-consistency-healthy-seed-r8.mjs`：仅新增说明注释、import 与模板种子改为权威空账本。
  - 产品脚本 `scripts/verify-identity-recovery-consistency.mjs`：同款模板种子修正，断言未改（13/13）。
- **原始失败与崩溃记录保留**：原 25 项探针在候选上因占位种子调用导出而崩溃（`logs/r5-25-original-candidate-seed-crash.jsonl`）；健康种子副本候选 24/25，唯一 FAIL 仍为原 H-05（`logs/r5-25-seedfix-candidate-24of25.jsonl`，错误为原探针 `r.facade.texts` 为 null 的 TypeError，未修改断言以隐藏失败）。候选证据树同时保留原崩溃日志、基线/候选 seedfix 日志及 #79 的 baseline RED 20/22 日志。R6 h05 调整副本 exit 0（`logs/r6-h05-seedfix-candidate.json`），R6 历史占位调整副本 8/8（`logs/r6-placeholder-seedfix-candidate-8of8.jsonl`），pr58 调整副本 6/6（`logs/pr58-seedfix-candidate-6of6.txt`）。
- **审查发现（非阻断的功能缺陷，但影响开发报告自洽）**：候选随附报告 `R4_D06_R8_EXPORT_REJECT_CLOSEOUT_REPORT_20270102.md` 引用 `logs/environment.txt`、`logs/check-all-candidate-402of402.txt`、`logs/patch-apply-candidate.txt`、`logs/runtime-overlay-candidate.txt`、`logs/identity-memory-runtime-candidate.txt`、`logs/session-rebind-candidate.txt`、`logs/ast-audit-candidate.txt`、`logs/ast-extract-fixture-candidate.txt` 等文件，但这些文件未提交进候选树，也未列入 `SHA256SUMS.txt`；`REPRODUCE.md` 引用的 `tools/build_stage.py` 亦不在候选树。本报告已在独立证据目录中补齐相应本机复核日志（`logs/check-all-candidate.txt` 等），但开发报告的证据包完整性应补齐。

## 6. 门禁、发行一致性、AST 与 CI

| 检查 | 结果 | 证据 |
|---|---|---|
| `node scripts/check-all.mjs` | PASS 402/402；4/4 离线测试套件（62 文件）；含语法、补丁覆盖、隐私扫描、设计锁等门禁 | `logs/check-all-candidate.txt` |
| `node scripts/verify-patch-apply.mjs --local-archives` | PASS；life 55 文件、onebot 36 文件逐字节 LF 归一一致；运行时协商、记忆运行时、跨会话测试通过 | `logs/patch-apply-candidate.txt` |
| `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives` | PASS；AST 441 节点/1111 边/0 unresolved/2 既有环；forbidden 空、expandedCycles 空 | `logs/ast-apply-candidate.txt` |
| `XIAOMAN_AST_AUDIT=1 node scripts/ast-audit/verify.mjs` | PASS；Acorn 提取夹具、图集成夹具通过（本机仅工作树安装 acorn 8.15.0，未入候选） | `logs/ast-verify-candidate.txt` |
| 运行时 overlay / 记忆运行时 / 会话重绑 | overlay 91/91；identity-memory-runtime 通过；session-rebind 通过 | `logs/runtime-overlay-candidate.txt`、`logs/identity-runtime-candidate.txt`、`logs/session-rebind-candidate.txt` |
| 一致性 / 恢复回归脚本 | 13/13、13/13 | `logs/consistency-candidate.txt`、`logs/recovery-candidate.txt` |
| 候选固定 HEAD Windows CI | **缺失（0 check-runs，0 workflow runs）** | `logs/ci-evidence.md` |

## 7. 保留限制

1. 仅隔离 staging、合成数据、L0 函数级探针与源码路径核对；未启动真实 Host/HTTP 服务、未接触真实 profile、QQ、模型或用户备份。
2. 本机仅 Node v22.23.4；Node 24 证据本应由固定候选 HEAD Windows CI 提供，当前缺失。
3. 候选树缺少开发报告部分日志，本报告以独立重跑日志为准；未修改候选或历史探针。
4. 未验证掉电/整机强杀下的多文件全局原子性（既有范围外限制）。
5. 未修改 `management/status`，不合并、不部署、不放行 T08/T13 或任何整体 T。

## 8. 准入结论与下一步

- **功能结论（限定证据）**：候选在 C-03/C-04、13 项导出、22 项独立探针、四类边界兼容、A02 抽样、历史种子副本、发行一致性、AST 与本机门禁上均独立复核通过，未发现新的功能阻断项。
- **准入结论：不放行（BLOCKED）**。唯一阻断是必备前置缺失：固定候选没有 Draft PR 与固定 HEAD Windows CI。按任务卡只保留限定证据；不纳入组合，不宣称完整验收通过。
- 下一步：原实施者补交基于候选固定 HEAD 的 Draft PR 并触发固定 HEAD Windows CI；若 HEAD 变化需主控重新固定候选并评估复验范围；补交完成后由主控核对 CI 与报告，再决定是否准入。开发报告证据包缺失日志建议同次补齐。

## 9. 交付物

- 报告：`docs/current/testing/R4_V06_R8_INDEPENDENT_ACCEPTANCE_20270102.md`（本文件）
- 证据目录：`docs/current/testing/r4-v06-r8-evidence/`（`REPRODUCE.md`、`SHA256SUMS.txt`、`probes/`、`logs/`、`tools/build_stage.py`）
- 独立探针：`docs/current/testing/r4-v06-r8-evidence/probes/r4-v06-r8-independent-acceptance.mjs`
- 固定候选：`587198cd049c38e5b7ba503389d7804fee7277b6`；基线：`a30f6aaccb0f0a6f57e1d70225a876519ce96590`；退回报告：`b08bbce71eacabbf83a147bd65afa228ebe00dff`
- 报告提交 SHA 见交付回执与 Draft PR（报告无法内嵌自身提交 SHA）；证据文件逐一 sha256 见证据目录 `SHA256SUMS.txt`。
