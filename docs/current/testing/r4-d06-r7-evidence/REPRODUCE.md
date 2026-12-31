# R4-D06-R7 证据复现说明

本目录仅含合成数据、隔离临时目录探针与运行日志，不含真实 profile、账号、生产记忆或凭据。

## 1. 环境与固定对象

- Windows（win32，真实 NTFS 临时目录），Node.js v22.23.4，Python 3.x，PortableGit。
- 开发基线（被修复候选，不修改）：PR #69 `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`。
- 退回报告：PR #74 `5e9416bfecc3c48d095795ee6186b2e2ce209109`；对照报告（只读）：PR #72 `8eaf606312dd0ce83f858d7ac25873ae3966d112`。
- 固定上游归档（本机 npm pack 下载，sha256 与 #74 证据记录一致）：
  - `dsh-dafeiyu-life-2.8.7.tgz`：`c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`
  - `dsh-onebot-qq-0.12.1.tgz`：`6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`
- 探针原样性：
  - `probes/reference-r4-v06-r6-independent-boundary.mjs` = PR #74 证据树原样副本，sha256 `39793f6e3c8ef8fbc855e01042970edf4adf5f2b6caada5922b81e352f4504f2`
  - `probes/reference-r4-v06-r5-independent.mjs` = PR #68 原样副本（经 #74 传递），sha256 `bbb037c178a34d2514140c4238811bdc5da95ee82d781a1c94f4c2093e1d79f9`
  - 原 24 项对抗 / pr55 / pr40 / pr58 探针取自 PR #62 固定提交 `6ff5718b8dd30ea14a80445cee029c62fd988185` 的 `docs/current/testing/r4-v06-r4-evidence/probes/`，未修改。

## 2. 重建隔离 staging

解包两个归档为 `<upstream>/life-2.8.7/package` 与 `<upstream>/onebot-0.12.1/package`，分别检出候选基线 `b587aa7c…` 与本修复分支的独立 worktree，然后：

```bash
export XIAOMAN_UPSTREAM=<upstream>
python tools/build_stage.py <worktree> <stages/...>
# tools/build_stage.py 与 PR #74 证据树 tools/build_stage.py 相同：
# 调用 scripts/staging/prepare_stage.py 并把 staging 复制到指定目录
```

修复前 staging（基线 `b587aa7c`）与修复后 staging（本分支 HEAD）分别构建；两者 overlay 的 `data-backup.mjs` 均与 staging 产物逐字节一致。

## 3. 探针与检查命令（日志在 `logs/`）

```bash
# 17 项独立边界探针（含 A-01/A-02/A-04、facade 语义、原子性）
# 修复前：16/17，仅 A-02 FAIL（logs/boundary-17-prefix-A02-FAIL.jsonl）
# 修复后：17/17（logs/boundary-17-postfix-PASS.jsonl）
node probes/reference-r4-v06-r6-independent-boundary.mjs <stage> <upstream>/life-2.8.7/package

# 原 25 项（PR #68 原样；修复后 24/25，H-05 原始 FAIL 保留）
node probes/reference-r4-v06-r5-independent.mjs <stage> candidate   # logs/r5-25-cand.jsonl

# 原 24 项独立对抗（24/24）
node <PR62-probes>/r4-v06-r4-independent.mjs <stage> cand           # logs/r4-independent-24-cand.jsonl

# 历史对抗 / 功能 / 备份 / 锁 / 重试 / 压力 / 并发
node <PR62-probes>/pr55/r4-v06-r3-adversarial.mjs <stage> cand      # logs/r3-adversarial-13-cand.jsonl   13/13
node <PR62-probes>/pr55/r4-v06-r2-functional.mjs <stage> cand       # logs/r2-functional-15-cand.jsonl   15/15
node <PR62-probes>/pr55/pr40/r4-v06-functional.mjs <stage> cand     # logs/pr40-functional-8-cand.jsonl  8/8
node <PR62-probes>/pr55/pr40/r4-v06-backup.mjs <stage> cand         # logs/pr40-backup-8-cand.jsonl      8/8
node <PR62-probes>/pr55/r4-v06-r2-lock.mjs <stage> cand             # logs/lock-8-cand.jsonl             8/8
node <PR62-probes>/pr55/r4-v06-r2-retry.mjs <stage> cand            # logs/retry-8-cand.jsonl            8/8
node <PR62-probes>/pr55/r4-v06-r2-stress.mjs <stage> cand           # logs/stress-1000-cand.jsonl        1000/1000
node <PR62-probes>/pr55/r4-v06-r2-concurrency.mjs <stage> cand      # logs/concurrency-3proc-cand.jsonl  1 成功 + 2 busy
node <PR62-probes>/r4-v06-r4-concurrency.mjs <stage> x candidate    # logs/runtime-concurrency-cand.jsonl
node <PR62-probes>/r4-v06-r4-read-save.mjs <stage>                  # logs/read-save-4-cand.jsonl        4 项 fail-closed
node <PR62-probes>/r4-v06-r4-mixedcase-repro.mjs <stage>            # logs/mixedcase-cand.jsonl          textResurrected:false
node <PR62-probes>/pr58-consistency.mjs <stage>                     # logs/pr58-consistency-6-cand.jsonl 6/6

# 候选项自带恢复回归（零改动）
node <worktree>/scripts/verify-identity-recovery-consistency.mjs <stage> candidate  # logs/consistency-13-cand.txt 13/13
node <worktree>/scripts/verify-recovery.mjs --stage <stage>                          # logs/verify-recovery-cand.txt 13/13

# 门禁 / 发行 / AST
node <worktree>/scripts/check-all.mjs                                               # logs/check-all-cand.txt 402/402
node <worktree>/scripts/verify-patch-apply.mjs --local-archives <archives>          # logs/patch-apply-cand.txt 55+36
XIAOMAN_AST_AUDIT=1 node <worktree>/scripts/verify-patch-apply.mjs --local-archives <archives>  # logs/ast-verify-cand.txt
```

`<archives>` 目录内文件名固定为 `life-2.8.7.tgz`、`onebot-0.12.1.tgz`。

## 4. 修复前后差异核对

`git diff b587aa7c..HEAD -- overlay/ patches/` 仅两文件：
`overlay/dsh-dafeiyu-life/lib/data-backup.mjs`（identityBackupFiles 歧义分支统一 + buildLifeMemoryBackup 显式 entry:'export'）与
`patches/dsh-dafeiyu-life-final-sync.patch`（同步层，逐 hunk 对应）。
