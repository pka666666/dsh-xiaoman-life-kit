# R4-V06-R6 独立验收证据复现说明

本目录只含合成数据、隔离临时目录探针与脱敏日志，不含真实 profile、账号、生产记忆或凭据；日志中本机路径已脱敏为 `<TEMP>` / `<WORK_ROOT>` / `<USER_HOME>` / `<ARCHIVES_DIR>` / `<PROBES_FIXED>`。所有探针只作用于隔离 staging 或临时目录，禁止指向真实 profile。

## 1. 固定对象与环境

- Windows 11（NT 10.0.26100）x64，真实 NTFS 临时目录。
- Node.js v22.23.4（本机唯一版本）；Node 24 由固定 HEAD Windows CI 覆盖。
- Python 3.13.14（重建 staging）、Git 2.55.0.windows.3。
- 被测候选 PR #69：`b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`（实现 `90983f88b2ab8e9aa4ddc4df308595a788da4908`）。
- 固定开发基线 PR #65：`f8664335fc0616b637ca2648a1166a8eb12aa13e`。
- 上轮退回报告 PR #68：`7507cb8cb16b1941e1c96141f79318e85bc3f483`。
- 管理核对：main `4a5143fd6176dbcc0b86119107a9f566186d3b60`；management/status `6f3786a61d692264b7cf23f30c1f50e6565d470f`。
- 固定上游归档（sha256）：
  - `life-2.8.7.tgz`（dsh-dafeiyu-life@2.8.7）：`c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`
  - `onebot-0.12.1.tgz`（dsh-onebot-qq@0.12.1）：`6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`
- 固定探针散列见 `logs/probe-hashes.txt`；候选 stage 核心模块 sha256 见 `logs/environment.txt`。

## 2. 重建隔离 staging

解包固定仓库的两个归档，再解包两个上游归档为 `<upstream>/life-2.8.7/package` 与 `<upstream>/onebot-0.12.1/package`（勿使用已安装目录或符号链接），确保 `node` 在 PATH：

```bash
export XIAOMAN_UPSTREAM=<upstream>
python wt-cand/docs/current/testing/r4-d06-r5-evidence/tools/build_stage.py wt-cand stages/cand
python wt-base/docs/current/testing/r4-d06-r5-evidence/tools/build_stage.py wt-base stages/base
```

`wt-cand`/`wt-base` 分别为检出到 `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b` 与 `f8664335fc0616b637ca2648a1166a8eb12aa13e` 的独立 worktree。脚本调用对应 worktree 的 `scripts/staging/prepare_stage.py`，执行 overlay、固定补丁链与运行时探针校验后复制持久 staging。核对 `logs/environment.txt` 中四个核心模块 sha256。

## 3. 探针命令

历史探针固定取自 PR #62 `6ff5718b8dd30ea14a80445cee029c62fd988185` 与 PR #68 `7507cb8cb16b1941e1c96141f79318e85bc3f483`；本目录 `probes/reference-r4-v06-r5-independent.mjs` 即 PR #68 原样副本。本验收新增独立边界探针为 `probes/r6-independent-boundary.mjs`。

```bash
# 原 25 项（候选/基线）
node <R5PROBE>/r4-v06-r5-independent.mjs stages/cand candidate
node <R5PROBE>/r4-v06-r5-independent.mjs stages/base baseline
# 原 24 项（候选/基线）
node <R4PROBES>/r4-v06-r4-independent.mjs stages/cand candidate
node <R4PROBES>/r4-v06-r4-independent.mjs stages/base baseline
# 本验收独立边界探针
node probes/r6-independent-boundary.mjs stages/cand <upstream>/life-2.8.7/package candidate

# 历史对抗/功能/备份
node <R4PROBES>/pr55/r4-v06-r3-adversarial.mjs  stages/cand cand
node <R4PROBES>/pr55/r4-v06-r2-functional.mjs   stages/cand cand
node <R4PROBES>/pr55/pr40/r4-v06-functional.mjs stages/cand cand
node <R4PROBES>/pr55/pr40/r4-v06-backup.mjs     stages/cand cand
# 读保存/混合大小写/锁/重试/压力/并发
node <R4PROBES>/r4-v06-r4-read-save.mjs         stages/cand
node <R4PROBES>/r4-v06-r4-mixedcase-repro.mjs   stages/cand
node <R4PROBES>/pr55/r4-v06-r2-lock.mjs         stages/cand cand
node <R4PROBES>/pr55/r4-v06-r2-retry.mjs        stages/cand cand
node <R4PROBES>/pr55/r4-v06-r2-stress.mjs       stages/cand cand
node <R4PROBES>/pr55/r4-v06-r2-concurrency.mjs  stages/cand cand
node <R4PROBES>/r4-v06-r4-concurrency.mjs       stages/cand x candidate

# 候选 worktree 门禁/一致性/发行/AST（AST 需 acorn 8.15.0 置于 scripts/ast-audit/node_modules/acorn）
node <wt-cand>/scripts/verify-identity-recovery-consistency.mjs stages/cand candidate
node <wt-cand>/scripts/verify-recovery.mjs --stage stages/cand
cd <wt-cand>
node scripts/check-all.mjs
node scripts/verify-patch-apply.mjs --local-archives <archives-dir>
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <archives-dir>
node scripts/ast-audit/verify.mjs
```

## 4. 本次实测结果（固定候选 `b587aa7`）

- 原 25 项：候选 **24/25**（仅 H-05 原探针 harness TypeError；H-01/02/03/04/06/07 PASS）；基线 **20/25**（H-01/02/05/06/07 FAIL）。
- 原 24 项：候选 **24/24**、基线 **24/24**。
- 本验收独立边界探针：**10/10 PASS**（I-01～I-08）。
- 历史对抗/功能/备份：13/13、15/15、8/8、8/8；读保存 4 类失败封闭字节不变；混合大小写 `textResurrected:false`。
- 锁 8/8、重试 8/8、三进程 1 成功+2 busy、同秒压力 1000/1000；运行时并发 2 case 无损坏/无复活/无残留（瞬时 EPERM writer restore 54、peer write 50、reader restore 2；peer read 0 错）。
- 一致性脚本 13/13；`verify-recovery --stage` 13/13。
- `check-all` 402/402（含设计锁）；发行补丁 life 55 + onebot 36 文件逐字节一致；AST 441 节点/1111 边/0 unresolved/2 既有环，forbidden/expandedCycles/boundaries 空。
- 固定 HEAD Windows CI（测试记录）：run `52985561528`（pull_request，attempt 1，head `b587aa7…`，success，Node 24，job `check-all (windows-latest)` 全步骤 success）。

## 5. 日志与校验

`logs/` 为全部命令原始输出（已脱敏、LF 归一）：`environment.txt`、`probe-hashes.txt`、`candidate-diffstat.txt`、`candidate-name-status.txt`、`r5-independent-25-*.jsonl`、`r4-independent-24-*.jsonl`、`r6-independent-boundary-cand.jsonl`、`pr55-13-adversarial-cand.jsonl`、`r2-functional-15-cand.jsonl`、`pr40-*-cand.jsonl`、`read-save-cand.jsonl`、`mixedcase-repro-cand.jsonl`、`lock-8-cand.jsonl`、`retry-8-cand.jsonl`、`concurrency-3proc-cand.jsonl`、`stress-1000-cand.jsonl`、`runtime-concurrency-cand.jsonl`、`consistency-cand.txt`、`verify-recovery-cand.txt`、`check-all-cand.txt`、`patch-apply-cand.txt`、`patch-apply-ast-cand.txt`、`ast-verify-cand.txt`、`ci-evidence-candidate.json`。各文件 sha256 见同目录 `SHA256SUMS.txt`。
