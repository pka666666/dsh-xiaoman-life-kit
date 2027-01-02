# R4-D06-R8 证据复现说明

本目录仅含合成数据、隔离临时目录探针与运行日志，不含真实 profile、账号、生产记忆或凭据；日志中的本地路径已脱敏为 `<stage-baseline>` / `<stage-candidate>` / `<kit-root>` / `<upstream-root>` / `<pr62-probes>`。

## 1. 环境与固定对象

- Windows（win32，真实 NTFS 临时目录），Node.js v22.23.4，Git 2.55.0.windows.3；详见 `logs/environment.txt`。
- 开发基线（固定）：PR [#77](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/77) `a30f6aaccb0f0a6f57e1d70225a876519ce96590`（独立退回报告 PR [#79](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/79) `b08bbce71eacabbf83a147bd65afa228ebe00dff`）。本任务不重新开发记忆内核，仅收尾 C-03/C-04。
- 退回报告（只读输入）：`docs/current/testing/R4_V06_R7_INDEPENDENT_ACCEPTANCE_20270101.md`（PR #79 固定树）。
- 固定上游归档（npm registry 下载，sha256 与 #79 证据记录逐字节一致）：
  - `dsh-dafeiyu-life-2.8.7.tgz`：`c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`
  - `dsh-onebot-qq-0.12.1.tgz`：`6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`
- 隔离 staging：`python scripts/staging/prepare_stage.py`（经 `tools/build_stage.py` 同款包装，`XIAOMAN_UPSTREAM` 指向解包归档）分别对基线与候选构建 `<stage-baseline>`、`<stage-candidate>`；两者 overlay 的 `data-backup.mjs` 与 staging 产物逐字节一致，且 `stages/base` 保留 `entry:'export'` 豁免、候选不含该豁免。

## 2. 探针来源与原样性

- `probes/r4-d06-r8-export-reject.mjs`：本任务新写的导出侧专项探针（13 项，X-01～X-10）。
- `probes/pr58-consistency-healthy-seed-r8.mjs`：PR #62 `6ff5718b8dd30ea14a80445cee029c62fd988185` 的 `docs/current/testing/r4-v06-r4-evidence/probes/pr58-consistency.mjs` 原样副本，仅把 bundle 模板种子改为权威空账本（导出入口现拒绝歧义空 canonical），全部断言未动。原文件在本任务基线（PR #77）可通过、在候选上因模板种子崩溃，故按主控授权调整健康种子。
- `probes/reference-r4-v06-r5-independent-healthy-seed-r8.mjs`：PR #79 证据树原 25 项探针（sha256 `bbb037c178a34d2514140c4238811bdc5da95ee82d781a1c94f4c2093e1d79f9`）副本，仅模板种子改健康（`policy:{}` → 默认 policy），断言未动。原文件在候选上模板导出崩溃（`logs/r5-25-original-candidate-harness-crash.jsonl`），基线历史结果 24/25（H-05 原始 FAIL）由种子修正副本复现保留。
- `probes/r6-h05-boundary-healthy-seed-r8.mjs`、`probes/r6-historical-placeholder-probe-healthy-seed-r8.mjs`：R4-D06-R6 证据探针副本，同样仅模板种子改健康，断言未动。
- 以下历史探针原文件直接复跑且双侧通过、零改动：17 项边界探针（`reference-r4-v06-r6-independent-boundary.mjs`，sha256 `39793f6e3c8ef8fbc855e01042970edf4adf5f2b6caada5922b81e352f4504f2`，模板种子本就是合法 7 键占位）、PR #62 原 24 项对抗探针（24/24，模板种子同为合法 7 键占位）、r2-functional/r3-adversarial/pr40-functional/pr40-backup/r2-lock/r2-retry/r2-stress/r4-concurrency/r4-mixedcase-repro/r4-read-save、r5-diag-divergence、r5-mini-legacy-backup、r6-upstream-export-repro。
- 本仓库产品脚本 `scripts/verify-identity-recovery-consistency.mjs` 与候选同树的种子做同款最小修正（模板种子 → 权威空账本）；断言未动。它是产品回归脚本而非历史证据文件，PR #79 验收时它依赖导出豁免才能运行。

## 3. 命令

```bash
export XIAOMAN_UPSTREAM=<upstream-root>
python tools/build_stage.py <kit-root> <stage-...>        # 基线与候选各一次

# 导出侧专项（基线 RED：8/13，FAIL=X-01 四形态+X-02；候选 GREEN：13/13）
node probes/r4-d06-r8-export-reject.mjs <stage> baseline|candidate

# #79 独立探针复验（基线 RED：20/22，FAIL=C-03/C-04；候选 GREEN：22/22）
node <r4-v06-r7-independent-acceptance.mjs> <stage> baseline|candidate

# 历史回归（原文件或健康种子副本，命令与 #79 证据一致）
node probes/reference-r4-v06-r5-independent-healthy-seed-r8.mjs <stage> <label>
node <kit-root>/docs/current/testing/r4-d06-r7-evidence/probes/reference-r4-v06-r6-independent-boundary.mjs <stage> <upstream-root>/life-2.8.7/package
node <pr62-probes>/r4-v06-r4-independent.mjs <stage> <label>
node <pr62-probes>/pr55/r4-v06-r3-adversarial.mjs <stage> <label>
node <pr62-probes>/pr55/r4-v06-r2-functional.mjs <stage> <label>
node <pr62-probes>/pr55/pr40/r4-v06-functional.mjs <stage> <label>
node <pr62-probes>/pr55/pr40/r4-v06-backup.mjs <stage> <label>
node <pr62-probes>/pr55/r4-v06-r2-lock.mjs <stage> <label>
node <pr62-probes>/pr55/r4-v06-r2-retry.mjs <stage> <label>
node <pr62-probes>/pr55/r4-v06-r2-stress.mjs <stage> <label>
node <pr62-probes>/r4-v06-r4-concurrency.mjs <stage> x <label>
node <pr62-probes>/r4-v06-r4-read-save.mjs <stage>
node <pr62-probes>/r4-v06-r4-mixedcase-repro.mjs <stage>
node <pr62-probes>/pr58-consistency.mjs <stage> <label>          # 候选上崩溃（种子），副本见 probes/
node probes/pr58-consistency-healthy-seed-r8.mjs <stage> <label> # 6/6
node <kit-root>/docs/current/testing/r4-d06-r5-evidence/probes/r5-diag-divergence.mjs <stage> <label>
node <kit-root>/docs/current/testing/r4-d06-r5-evidence/probes/r5-mini-legacy-backup.mjs <stage>
node <kit-root>/docs/current/testing/r4-d06-r6-evidence/probes/r6-upstream-export-repro.mjs <upstream-root>/life-2.8.7/package <stage>
node probes/r6-h05-boundary-healthy-seed-r8.mjs <stage>
node probes/r6-historical-placeholder-probe-healthy-seed-r8.mjs <stage> <label>
node <stage>/../../scripts/verify-identity-recovery-consistency.mjs <stage> <label>   # 即 scripts/verify-identity-recovery-consistency.mjs 13/13
node <kit-root>/scripts/verify-recovery.mjs <stage> <label>      # 13/13

# 门禁（候选树）
node scripts/check-all.mjs                                       # 402/402 + 语法/补丁覆盖/隐私扫描/设计锁
node scripts/verify-patch-apply.mjs --local-archives <archives>  # 发行补丁逐字节一致
node scripts/verify-runtime-overlay.mjs <stage>/profiles/acceptance/node_modules
node scripts/verify-identity-memory-runtime.mjs <stage>/profiles/acceptance/node_modules/dsh-dafeiyu-life
node scripts/verify-session-rebind.mjs <stage>/profiles/acceptance/node_modules/dsh-dafeiyu-life <stage>/profiles/acceptance/node_modules/dsh-onebot-qq
XIAOMAN_AST_AUDIT=1 node scripts/ast-audit/verify.mjs            # acorn 8.15.0（scripts/ast-audit 本地安装）
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <archives>
```

## 4. 预期结果

- 基线（PR #77 `a30f6aa`）：导出侧 RED。`createLifeMemoryBackup` 与 `createLifeMemoryBackupWithProgress` 对无旧源歧义空 canonical 四形态返回成功，`inspectLifeMemoryBackup` 显示 `integrity:'sha256-verified'`，而普通恢复/冷回退/facade 三入口全部拒绝该包（R4-V06-R7 报告 §2 的 C-03/C-04）。
- 候选（本分支）：导出与恢复共用同一分类判定，歧义空 canonical 在两个真实导出入口均抛错、不落盘、不返回有效摘要；健康 profile、legacy-only 适配、权威空账本、精确 7 键历史占位（逐字节透传）、删除墓碑、损坏拒绝与含旧源歧义拒绝等行为全部保留。
