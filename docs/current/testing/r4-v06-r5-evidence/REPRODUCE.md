# R4-V06-R5 独立验收证据复现说明

本目录只含合成数据、隔离临时目录探针与脱敏日志，不含真实 profile、账号、生产记忆或凭据；日志中本机路径已脱敏为 `<TMP>` / `<WORK_ROOT>` / `<PRIOR_ROOT>` / `<USER_HOME>` / `<TOOLS_ROOT>`。

## 1. 环境与固定对象

- Windows 11（Windows NT 10.0.26100.0，win32 x64），真实 NTFS 临时目录。
- Node.js v22.23.4（本机唯一版本）；Node 24 证据来自固定 HEAD Windows CI run `52973…9567`。
- Python 3.13.12（重建 staging）、Git 2.55.0.windows.3。
- 候选 PR #65：`f8664335fc0616b637ca2648a1166a8eb12aa13e`（tree `a98ed74ca46069732a02c8f006b8b2609d90ef3a`，父 PR #58）。
- 基线 PR #58：`dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`（tree `2f28a53d8a4c9cc8a921f3d911442349e8a53e1c`）。
- 上轮退回报告 PR #62：`6ff5718b8dd30ea14a80445cee029c62fd988185`。
- 固定上游归档（sha256）：
  - `life-2.8.7.tgz`（dsh-dafeiyu-life@2.8.7）：`c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`
  - `onebot-0.12.1.tgz`（dsh-onebot-qq@0.12.1）：`6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`

## 2. 重建隔离 staging

解包两个归档为 `<upstream>/life-2.8.7/package` 与 `<upstream>/onebot-0.12.1/package`（勿使用已安装目录或链接），将 Node 加入 PATH，然后：

```bash
export XIAOMAN_UPSTREAM=<upstream>
python tools/build_stage.py <candidate-worktree-at-f8664335> <stages/cand>
python tools/build_stage.py <baseline-worktree-at-dbfd0f05>  <stages/base>
```

`build_stage.py` 调用对应 worktree 的 `scripts/staging/prepare_stage.py`，执行 overlay、固定补丁链与运行时探针校验后复制持久 staging。staging 核心模块 sha256 见 `logs/environment.txt`（候选/基线 `identity-memory-store.mjs`、`data-backup.mjs`、`long-term-memory.mjs` 不同；`identity-memory-restore.mjs`、`memory-files-backup.mjs`、`durable-file-lock.mjs` 相同）。

## 3. 探针命令

历史探针固定取自 PR #62 提交 `6ff5718b8dd30ea14a80445cee029c62fd988185` 的 `docs/current/testing/r4-v06-r4-evidence/probes/`（记为 `<R4PROBES>`）。本轮独立探针在 `probes/r4-v06-r5-independent.mjs`。

```bash
# 上一轮 24 项对抗（候选/基线）
node <R4PROBES>/r4-v06-r4-independent.mjs   <stages/cand> candidate
node <R4PROBES>/r4-v06-r4-independent.mjs   <stages/base> baseline

# 本轮独立 25 项（候选/基线）；失败预期只在 H 组 5 项（基线另含 O 组 5 项）
node probes/r4-v06-r5-independent.mjs <stages/cand> candidate
node probes/r4-v06-r5-independent.mjs <stages/base> baseline

# 历史套件（候选/基线）
node <R4PROBES>/pr55/r4-v06-r3-adversarial.mjs  <stage> <label>
node <R4PROBES>/pr55/r4-v06-r2-functional.mjs   <stage> <label>
node <R4PROBES>/pr55/pr40/r4-v06-functional.mjs <stage> <label>
node <R4PROBES>/pr55/pr40/r4-v06-backup.mjs     <stage> <label>

# 一致性脚本（候选 worktree；12 项）
node <candidate-worktree>/scripts/verify-identity-recovery-consistency.mjs <stages/cand> candidate
node <candidate-worktree>/scripts/verify-identity-recovery-consistency.mjs <stages/base> baseline

# 锁 / 重试 / 同秒压力 / 受控三进程并发 / 运行时并发 / 读保存 / 最小复现
node <R4PROBES>/pr55/r4-v06-r2-lock.mjs        <stages/cand> candidate
node <R4PROBES>/pr55/r4-v06-r2-retry.mjs       <stages/cand> candidate
node <R4PROBES>/pr55/r4-v06-r2-stress.mjs      <stages/cand> candidate
node <R4PROBES>/pr55/r4-v06-r2-concurrency.mjs <stages/cand> candidate
node <R4PROBES>/r4-v06-r4-concurrency.mjs      <stages/cand> x candidate
node <R4PROBES>/r4-v06-r4-read-save.mjs        <stages/cand>
node <R4PROBES>/r4-v06-r4-mixedcase-repro.mjs  <stages/cand>

# 候选 worktree 门禁/发行/AST（AST 需要 acorn 8.15.0 置于 scripts/ast-audit/node_modules/acorn）
node <candidate-worktree>/scripts/verify-recovery.mjs --stage <stages/cand>
node <candidate-worktree>/scripts/check-all.mjs
node <candidate-worktree>/scripts/verify-patch-apply.mjs --local-archives <archives-dir>
XIAOMAN_AST_AUDIT=1 node <candidate-worktree>/scripts/verify-patch-apply.mjs --local-archives <archives-dir>
node <candidate-worktree>/scripts/ast-audit/verify.mjs
```

探测脚本参数必须指向已校验的隔离 staging，不得指向真实 profile。

## 4. 本次实测结果（固定候选 `f8664335`，基线 `dbfd0f05`）

- 上一轮 24 项：候选 **24/24**；基线 **22/24**（N-02e、N-02f FAIL，`from-a`/`from-B` 分歧，恢复后 `textResurrected:true`）。
- 本轮独立 25 项：候选 **20/25**，失败 H-01、H-02、H-05、H-06、H-07（同一根因 B-R5-1：空 canonical 占位 + 原始旧源恢复丢失合法记忆）；基线 **15/25**（同 5 项 + O-01、O-02、O-04、O-05、O-08）。
- PR #55 原 13 项：候选 13/13、基线 13/13；PR #49 15 项：候选/基线 15/15；PR #40 功能/备份：候选/基线各 8/8、8/8；一致性脚本：候选 12/12、基线 8/12。
- `verify-recovery` 候选 13/13×2；锁 8/8、重试 8/8、压力 1000/1000、三进程并发 1 成功+2 busy 无残留；运行时并发 2 case 无损坏/复活/残留（瞬时 EPERM 恢复失败 writer 42、peer 写 37、reader 恢复 3，peer 读 29354 零错）；读保存 4 类失败封闭字节不变。
- `check-all` 401/401（语法 183 文件、补丁覆盖、隐私、设计锁、离线测试 62 文件）；发行补丁 life 55 + onebot 36 文件逐字节一致；AST 441 节点/1110 边/0 unresolved/2 既有环，forbidden/expandedCycles/boundaries 空；固定 HEAD Windows CI run `52973…9567` success（Node 24，job `check-all (windows-latest)` 步骤全部 success）。
- 未执行事项与保留限制见报告 §5（Node 24 本机不可用、未重跑 #60、仅隔离合成数据、EPERM 旧根因未证、fence/facade/ledger 不对称观察）。

## 5. 日志与校验

`logs/` 为脱敏后的原始输出（`ind24-*.jsonl`、`r5-independent-*.jsonl`、`pr55-adv-*.jsonl`、`r2-func-*.jsonl`、`pr40-*.jsonl`、`consistency-*.txt`、`verify-recovery-cand-*.txt`、`lock/retry/stress/conc-cand.jsonl`、`runtime-conc-cand.jsonl`、`read-save-cand.jsonl`、`mixedcase-cand.jsonl`、`check-all-cand.txt`、`verify-patch-apply-cand.txt`、`verify-patch-apply-ast-cand.txt`、`ast-fixture-cand.txt`、`ci-evidence-candidate.json`、`candidate-diffstat.txt`、`candidate-name-status.txt`、`environment.txt`）。各文件 sha256 见同目录 `SHA256SUMS.txt`。
