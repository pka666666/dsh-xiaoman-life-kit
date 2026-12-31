# R4-V06-R6 独立验收证据复现说明

本目录仅含合成数据、隔离临时目录探针与脱敏日志，不含真实 profile、账号、生产记忆或凭据；日志中本机路径已脱敏为 `<TEMP>` / `<WORK_ROOT>` / `<PRIOR_ROOT>` / `<USER_HOME>`。

## 1. 环境与固定对象

- Windows 11（真实 NTFS 临时目录），Node.js v22.23.4，Python 3.13.14，Git 2.55.0.windows.3。
- 固定候选 PR #69：`b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`（实现提交 `90983f88b2ab8e9aa4ddc4df308595a788da4908`）。
- 开发基线 PR #65：`f8664335fc0616b637ca2648a1166a8eb12aa13e`。
- 上一轮退回报告 PR #68：`7507cb8cb16b1941e1c96141f79318e85bc3f483`（原 25 项探针原样副本 sha256 `bbb037c178a34d2514140c4238811bdc5da95ee82d781a1c94f4c2093e1d79f9`）。
- 固定上游归档：
  - `life-2.8.7.tgz`（dsh-dafeiyu-life@2.8.7）：`c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`
  - `onebot-0.12.1.tgz`（dsh-onebot-qq@0.12.1）：`6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`
- 历史探针取自 PR #62 固定提交 `6ff5718b8dd30ea14a80445cee029c62fd988185` 的 `docs/current/testing/r4-v06-r4-evidence/probes/`。

## 2. 重建隔离 staging

解包两个归档为 `<upstream>/life-2.8.7/package` 与 `<upstream>/onebot-0.12.1/package`，分别检出候选 `b587aa7c…` 与基线 `f8664335…` 的独立 worktree，然后：

```bash
export XIAOMAN_UPSTREAM=<upstream>
python tools/build_stage.py <candidate-or-base-worktree> <stages/cand-or-base>
```

`logs/environment.txt` 记录候选 staging 四个核心模块 sha256（与候选报告一致）。本机未向候选 worktree 提交任何改动；`candidate-diffstat.txt`、`candidate-name-status.txt` 为 `pr65..pr69` 的差异清单。

## 3. 探针与检查命令（日志均在 `logs/`）

```bash
# 原 25 项（PR #68 原样，候选 24/25 保留 H-05 FAIL；基线 20/25）
node probes/reference-r4-v06-r5-independent.mjs <stages/cand> candidate
node probes/reference-r4-v06-r5-independent.mjs <stages/base> base

# 原 24 项独立对抗（候选 24/24；基线 24/24）
node <R4PROBES>/r4-v06-r4-independent.mjs <stages/cand> cand
node <R4PROBES>/r4-v06-r4-independent.mjs <stages/base> base

# 历史对抗 / 功能 / 备份 / 锁 / 重试 / 并发
node <R4PROBES>/pr55/r4-v06-r3-adversarial.mjs <stages/cand> cand    # 13/13
node <R4PROBES>/pr55/r4-v06-r2-functional.mjs <stages/cand> cand     # 15/15
node <R4PROBES>/pr55/pr40/r4-v06-functional.mjs <stages/cand> cand   # 8/8
node <R4PROBES>/pr55/pr40/r4-v06-backup.mjs <stages/cand> cand       # 8/8
node <R4PROBES>/pr55/r4-v06-r2-lock.mjs <stages/cand> cand           # 8/8
node <R4PROBES>/pr55/r4-v06-r2-retry.mjs <stages/cand> cand          # 8/8
node <R4PROBES>/pr55/r4-v06-r2-stress.mjs <stages/cand> cand         # 1000/1000
node <R4PROBES>/pr55/r4-v06-r2-concurrency.mjs <stages/cand> cand    # 1 success + 2 busy
node <R4PROBES>/r4-v06-r4-concurrency.mjs <stages/cand> x candidate  # 2 case 无损坏/复活/残留
node <R4PROBES>/r4-v06-r4-read-save.mjs <stages/cand>                # 4/4 fail-closed
node <R4PROBES>/r4-v06-r4-mixedcase-repro.mjs <stages/cand>          # textResurrected:false

# 本轮独立边界探针（真实上游导出 + facade 语义 + 歧义/损坏/原子性/停写）
node probes/r4-v06-r6-independent-boundary.mjs <stages/cand> <upstream>/life-2.8.7/package
# 结果 16/17，仅 A-02（无旧源歧义空 canonical 普通/冷入口静默接受为空）FAIL

# 一致性 / verify-recovery / 门禁 / 发行 / AST
node <candidate-worktree>/scripts/verify-identity-recovery-consistency.mjs <stages/cand> candidate  # 13/13
node <candidate-worktree>/scripts/verify-recovery.mjs --stage <stages/cand>                          # 13/13
node <candidate-worktree>/scripts/check-all.mjs                                                       # 402/402
node <candidate-worktree>/scripts/verify-patch-apply.mjs --local-archives <archives>                 # 55+36 一致
XIAOMAN_AST_AUDIT=1 node <candidate-worktree>/scripts/verify-patch-apply.mjs --local-archives <archives>
node <candidate-worktree>/scripts/ast-audit/verify.mjs                                               # 夹具通过
```

AST 需 acorn 8.15.0 置于 `<candidate-worktree>/scripts/ast-audit/node_modules/acorn`（仅未跟踪本地依赖，未改候选代码）。

## 4. 固定 HEAD CI

固定候选 HEAD `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b` 的 Windows CI（pull_request，success，run `5298…5528`）及 job `1640…4822`（check-all (windows-latest)，Node 24，全部步骤 success）见 `logs/ci-evidence-candidate.json` 与 [PR #69 checks](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/69/checks)。

## 5. 关键结果速览

- 真实上游 2.8.7 导出：7 键精确占位 + 原始旧 session；候选普通/冷恢复合法记忆并保留墓碑，不复活。
- 原 H-05 保留 24/25（H-05 因原探针 facade 分支 TypeError FAIL）；独立边界探针 F-01/F-02/F-03/F-04/F-05/F-06 验证缺源拒绝与适配快照恢复。
- 阻断 B-R6-1：A-02 中 4 种无旧源歧义空 canonical 被普通恢复清空活体记忆、冷回退返回空目标，facade 拒绝，三入口不一致。
