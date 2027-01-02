# R4-V06-R8 独立验收复现说明

本目录仅含合成数据、隔离 staging 探针与运行日志，不含真实 profile、账号、生产记忆或凭据；日志中的本机工作区路径已脱敏为 `<workspace>` / `<home>`。全部步骤只读候选，不修改候选源码、历史探针或 `management/status`。

## 1. 固定对象与环境

- 固定候选：`587198cd049c38e5b7ba503389d7804fee7277b6`
- 开发基线：`a30f6aaccb0f0a6f57e1d70225a876519ce96590`
- 独立退回报告：`b08bbce71eacabbf83a147bd65afa228ebe00dff`
- 环境：Windows 11（win32 10.0.26100，x64），Node v22.23.4，Python 3.13.14，Git 2.55.0.windows.3（见 `logs/environment.txt`）
- 固定上游归档（npm registry 下载并核对 sha256 与 #79 证据一致）：
  - `dsh-dafeiyu-life-2.8.7.tgz`：`c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`
  - `dsh-onebot-qq-0.12.1.tgz`：`6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`

## 2. 构建隔离 staging

使用 `tools/build_stage.py`（取自 PR #79 证据树，仅做解包、复制、按 `scripts/patch-order.json` 应用补丁与复制 `shared/`）：

```text
python tools/build_stage.py <baseline-kit> <archives-dir> <stage-baseline>
python tools/build_stage.py <candidate-kit> <archives-dir> <stage-candidate>
```

产物 `data-backup.mjs` 哈希见 `logs/environment.txt`；候选 staging 与候选 overlay 逐字节一致。

## 3. 独立探针与复验探针

```text
node probes/r4-v06-r8-independent-acceptance.mjs <stage-candidate> candidate > logs/independent-candidate.jsonl
node probes/r4-v06-r8-independent-acceptance.mjs <stage-baseline> baseline > logs/independent-baseline.jsonl
node <pr79-evidence>/probes/r4-v06-r7-independent-acceptance.mjs <stage-candidate> candidate-v79 > logs/v79-independent-candidate-22of22.jsonl
node <pr79-evidence>/probes/r4-v06-r7-independent-acceptance.mjs <stage-baseline> baseline-v79 > logs/v79-independent-baseline-20of22-RED.jsonl
node <candidate-kit>/docs/current/testing/r4-d06-r8-evidence/probes/r4-d06-r8-export-reject.mjs <stage-candidate> candidate > logs/dev-export-candidate-13of13.jsonl
node <candidate-kit>/docs/current/testing/r4-d06-r8-evidence/probes/r4-d06-r8-export-reject.mjs <stage-baseline> baseline > logs/dev-export-baseline-8of13-RED.jsonl
```

预期：候选独立探针 14/14，基线 9/14（I-01～I-04 与 I-13 FAIL）；候选 #79 原探针 22/22，基线 20/22（C-03/C-04 FAIL）；候选开发 13 项 13/13，基线 8/13 RED。观察结果与上述一致，日志见 `logs/`。

## 4. 历史种子调整抽样复跑

```text
node <candidate>/docs/current/testing/r4-d06-r6-evidence/probes/reference-r4-v06-r5-independent.mjs <stage-candidate> original
node <candidate>/docs/current/testing/r4-d06-r8-evidence/probes/reference-r4-v06-r5-independent-healthy-seed-r8.mjs <stage-candidate> seedfix
node <candidate>/docs/current/testing/r4-d06-r8-evidence/probes/pr58-consistency-healthy-seed-r8.mjs <stage-candidate> seedfix
node <candidate>/docs/current/testing/r4-d06-r8-evidence/probes/r6-h05-boundary-healthy-seed-r8.mjs <stage-candidate>
node <candidate>/docs/current/testing/r4-d06-r8-evidence/probes/r6-historical-placeholder-probe-healthy-seed-r8.mjs <stage-candidate> seedfix
```

观察：原 25 项探针在候选上因模板种子导出崩溃；健康种子副本 24/25（原 H-05 FAIL 保留）；pr58 6/6；R6 h05 exit 0；R6 历史占位 8/8。种子 diff 与原始/副本探针哈希见 `logs/seed-adjustment-diffs.txt`、`logs/probe-hashes.txt`。

## 5. 门禁、发行、AST 与运行时回归（候选工作树内执行）

```text
node scripts/check-all.mjs
node scripts/verify-patch-apply.mjs --local-archives <verify-archives>
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <verify-archives>
XIAOMAN_AST_AUDIT=1 node scripts/ast-audit/verify.mjs
node scripts/verify-runtime-overlay.mjs <stage-candidate>/profiles/acceptance/node_modules
node scripts/verify-identity-memory-runtime.mjs <stage-candidate>/profiles/acceptance/node_modules/dsh-dafeiyu-life
node scripts/verify-session-rebind.mjs <stage-candidate>/profiles/acceptance/node_modules/dsh-dafeiyu-life <stage-candidate>/profiles/acceptance/node_modules/dsh-onebot-qq
node scripts/verify-identity-recovery-consistency.mjs <stage-candidate>
node scripts/verify-recovery.mjs --stage <stage-candidate>
```

说明：`<verify-archives>` 中归档命名为 `life-2.8.7.tgz`、`onebot-0.12.1.tgz`；`scripts/ast-audit` 在工作树临时安装 acorn 8.15.0（仅运行审计，非候选内容）；`check-all` 等生成的 `dependency-inventory*.json` 为运行期产物，不提交。观察结果：402/402、55/36 文件一致、AST 441 节点/1111 边/0 unresolved/2 既有环且 forbidden/expandedCycles 空、overlay 91/91、其余全部通过，日志见 `logs/`。

## 6. 前置与 CI 读取

只读调用 GitHub REST：查询候选固定 SHA 的 check-runs、workflow runs 与 head 分支 PR，均为 0；PR #77 固定 SHA 的 Windows CI 为 success（仅输入基线）。详见 `logs/ci-evidence.md`。因固定候选缺少 Draft PR 与固定 HEAD Windows CI，本证据仅作限定证据，不放行。

## 7. 证据完整性

`SHA256SUMS.txt` 列出本证据目录除自身外全部文件的 sha256（POSIX 路径相对 `docs/current/testing/r4-v06-r8-evidence/`）；报告正文在上一级目录 `docs/current/testing/R4_V06_R8_INDEPENDENT_ACCEPTANCE_20270102.md`。
