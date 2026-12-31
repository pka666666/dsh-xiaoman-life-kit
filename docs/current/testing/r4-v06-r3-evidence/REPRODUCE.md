# R4-V06-R3 证据复现说明

本目录只包含合成数据和隔离临时目录探针；所有探针均在临时目录中创建、读写并清理合成身份记忆文件，不读取或修改任何生产 profile、真实账号或生产记忆。

## 1. 环境

- Windows 本机（本次验收：Windows NT 10.0.26100.0，PowerShell 7）
- Node.js 24（本次验收 v24.22.3）；另以 Node.js 22（v22.23.2）复跑功能与对抗探针作兼容核对
- Python 3（仅用于把 pinned 上游包重建为隔离 staging）
- 上游包（从 npm 固定版本获取并解包，勿使用已安装或链接目录）：
  - `dsh-dafeiyu-life@2.8.7`：`life-2.8.7/package`
  - `dsh-onebot-qq@0.12.1`：`onebot-0.12.1/package`
  - `XIAOMAN_UPSTREAM` 指向包含上述两个目录的父目录

## 2. 固定提交与 worktree

- 候选 PR #51：`71054799ba47807504187a1fde5c822de5e2420c`
- 基线 PR #42：`94ceea8484a89f03cb94ebca728b26df61e1e5ad`
- 原退回报告：PR #49 head `077015b61920490250ee659a04a60faf9e831395`
- 两次核对均使用各自独立 worktree 的 verified staging；候选 4 个核心模块在 worktree 与 staging 中 sha256 逐字节一致（见 `logs/sha-evidence.json`）。

## 3. 重建 staging

`tools/build_stage.py` 调用候选/基线仓库自身的 `scripts/staging/prepare_stage.py`，复制为独立 staging 并运行其 overlay 校验与运行时探针：

```powershell
$env:XIAOMAN_UPSTREAM = '<unpacked-upstream-dir>'
python docs/current/testing/r4-v06-r3-evidence/tools/build_stage.py <candidate-worktree> <staged-candidate>
python docs/current/testing/r4-v06-r3-evidence/tools/build_stage.py <baseline-worktree>  <staged-baseline>
```

`tools/prepare_stage_reference.py` 是候选固定提交内 `scripts/staging/prepare_stage.py` 的副本，仅作审阅参考；实际执行使用对应 worktree 内版本。

## 4. 探针命令

以下命令均在工作区任意目录运行，第一个参数为独立 staging 绝对路径，第二个参数为仅用于日志标注的标签：

```powershell
node docs/current/testing/r4-v06-r3-evidence/probes/r4-v06-r3-adversarial.mjs <staged-candidate> candidate
node docs/current/testing/r4-v06-r3-evidence/probes/r4-v06-r3-adversarial.mjs <staged-baseline> baseline
node docs/current/testing/r4-v06-r3-evidence/probes/r4-v06-r2-functional.mjs <staged-candidate> candidate
node docs/current/testing/r4-v06-r3-evidence/probes/r4-v06-r2-functional.mjs <staged-baseline> baseline
node docs/current/testing/r4-v06-r3-evidence/probes/r4-v06-r2-lock.mjs <staged-candidate> candidate
node docs/current/testing/r4-v06-r3-evidence/probes/r4-v06-r2-retry.mjs <staged-candidate> candidate
node docs/current/testing/r4-v06-r3-evidence/probes/r4-v06-r2-stress.mjs <staged-candidate> candidate
node docs/current/testing/r4-v06-r3-evidence/probes/r4-v06-r2-concurrency.mjs <staged-candidate> candidate
node docs/current/testing/r4-v06-r3-evidence/probes/pr40/r4-v06-functional.mjs <staged-candidate> candidate
node docs/current/testing/r4-v06-r3-evidence/probes/pr40/r4-v06-backup.mjs <staged-candidate> candidate
```

候选自带恢复专项（在候选固定提交 worktree 内执行，`XIAOMAN_UPSTREAM` 指向上游目录）：

```powershell
$env:XIAOMAN_UPSTREAM = '<unpacked-upstream-dir>'
node scripts/verify-recovery.mjs
```

发行一致性与 AST 门禁（在候选固定提交 worktree 内执行；AST 审计需要先在其 `scripts/ast-audit` 安装 `acorn`）：

```powershell
$env:XIAOMAN_AST_AUDIT = '1'
node scripts/verify-patch-apply.mjs --local-archives <local-archives-dir>
```

离线门禁：

```powershell
node scripts/check-all.mjs
```

## 5. 预期结果与日志

- 对抗探针：候选 8/13 通过，失败项为 `X-01`、`X-02`、`X-03a`、`X-03b`、`X-04`；基线 4/13 通过，失败 9 项。见 `logs/adv-candidate.log`、`logs/adv-baseline.log`、`logs/adv-candidate-node22.log`。
- PR #49 原四反例：基线 `11/15`（失败恰好为 `F-R2-06`、`F-R2-07`、`F-R2-14`、`F-R2-15`），候选 `15/15`；Node 22 复跑同样 `15/15`。见 `logs/r49-functional-*.log`。
- PR #40 探针：候选各 `8/8`；见 `logs/pr40-*.log`。
- 锁/重试：各 `8/8`；受控三进程并发连续 6 次均为 `1 成功 + 2 busy`、仅 1 个备份目录、无残留、manifest 正常，且胜出者会在 a/b/c 间轮换（证明启动栅栏确实产生竞争）；同秒 1000 次压力两轮均 `1000/1000`、无残留（41194ms / 40654ms）。见 `logs/r4-v06-r2-*.log`。
- `verify-recovery.mjs` 连续 4 次 `13 PASSED, 0 FAILED`。见 `logs/verify-recovery-candidate-run*.log`。
- 门禁：发行补丁覆盖与 AST 见 `logs/verify-patch-apply-ast-*.log`；本机 `check-all` 见 `logs/check-all-candidate.log`；完整 Windows CI 见 `logs/ci-evidence-candidate.json` 与报告。

## 6. 脱敏说明

- 日志中的本机用户目录已替换为 `<USER_HOME>`，工作根目录替换为 `<WORK_ROOT>`。
- 未包含任何 GitHub token、凭据、真实 profile、账号或生产记忆内容。
- 固定提交文件 sha256、CI 摘要与 key facts 见 `logs/sha-evidence.json`、`logs/ci-evidence-candidate.json`。
