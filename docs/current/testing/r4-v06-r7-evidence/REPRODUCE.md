# R4-V06-R7 独立验收复现说明

所有步骤均为只读拉取 + 临时目录合成数据；未接触真实 profile、QQ、模型或凭据；不得修改候选源码或历史探针断言。

## 1. 固定对象

| 对象 | 引用 | 完整 SHA |
|---|---|---|
| 被测候选 | PR #77，测试分支 `codex/r4-d06-r7-ambiguous-empty-ledger-20270101` | `a30f6aaccb0f0a6f57e1d70225a876519ce96590` |
| 开发基线 | PR #69，测试分支 `codex/r4-d06-r6-historical-backup-placeholder-20261231` | `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b` |
| 上轮退回报告 | PR #74，测试分支 `codex/r4-v06-r6-independent-acceptance-deepseek-20270101` | `5e9416bfecc3c48d095795ee6186b2e2ce209109` |
| 主控状态 | `management/status` 的 `docs/current/management/PROJECT_PROGRESS.md` | blob `ccd6afe7a875b82333e072fef22825cc88d904a2`（分支 ref `af32554c0f88e54e41d8018d8621573f8a4895cc`） |

环境：Windows 11（10.0.26100，AMD64），Node v22.23.4，Python 3.13.14，Git 2.55.0.windows.3（见 `logs/environment.txt`）。

## 2. 构建隔离 staging

1. 以候选/基线固定 SHA 拉取源码树到两个独立目录（`<candidate>`、`<baseline69>`）。
2. 下载并校验固定上游归档（归档内为 `package/` 单包布局）：
   - `dsh-dafeiyu-life-2.8.7.tgz`，sha256 `c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`
   - `dsh-onebot-qq-0.12.1.tgz`，sha256 `6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`
3. 运行 `python tools/build_stage.py <kit-tree> <archives-dir> <stage-root>`：解包上游到 `<stage-root>-upstream/`，复制包到 `<stage-root>/profiles/acceptance/node_modules/<pkg>`，按 `<kit-tree>/scripts/patch-order.json` 的包顺序与后缀依次 `git -c core.autocrlf=false apply` 候选补丁（overlay 目标文件先做 LF 归一），并复制 `shared/`。本次生成 `<stage-candidate>` 与 `<stage-baseline69>`。

## 3. 独立探针

探针文件在本目录 `probes/`，临时目录与合成数据均在系统临时目录内。

```text
node probes/r4-v06-r7-independent-acceptance.mjs <stage-candidate> candidate  > logs/independent-candidate.jsonl
node probes/r4-v06-r7-independent-acceptance.mjs <stage-baseline69> baseline69 > logs/independent-baseline69.jsonl
node probes/reference-r4-v06-r6-independent-boundary.mjs <stage-candidate> <stage-candidate>-upstream/life-2.8.7/package > logs/boundary17-candidate.jsonl
node probes/reference-r4-v06-r6-independent-boundary.mjs <stage-baseline69> <stage-baseline69>-upstream/life-2.8.7/package > logs/boundary17-baseline.jsonl
```

- `r4-v06-r7-independent-acceptance.mjs`：22 项（A-01/A-02 各 4、B-01…B-07、C-01…C-07，其中 C-03 含 4 形态，C-04 为进度流式导出 API）。候选中 C-03、C-04 为阻断项；基线中 A-02 四项为阻断项。
- `reference-r4-v06-r6-independent-boundary.mjs`：PR #74 原样副本（sha256 `39793f6e3c8ef8fbc855e01042970edf4adf5f2b6caada5922b81e352f4504f2`），17 项；候选中 A-02 转 PASS。
- 原 25 项探针（PR #74 证据 `probes/reference-r4-v06-r5-independent.mjs`，sha256 `bbb037c178a34d2514140c4238811bdc5da95ee82d781a1c94f4c2093e1d79f9`）：`node <probe> <stage-candidate> x` → `logs/r5-25-candidate.jsonl`，候选 24/25，H-05 原始 FAIL 保留（日志中本机路径已替换为 `<workspace>`，其余原样）。
- 原 24 项探针（PR #62 证据 `probes/r4-v06-r4-independent.mjs`，sha256 `a60e6f2dc742041c1beb9a5b8ba247dbb19a9b90bb9f0eafefc1f3b08ee67ade`）：`node <probe> <stage-candidate> x` → `logs/r4-24-candidate.jsonl`，24/24。
- PR #62 pr58 探针（sha256 `623e57886b20e53d14fc6df2400f33ea5e8e49cd8ec27e597a88b9c6c27e811a`）：`node <probe> <stage-candidate>` → `logs/pr58-6-candidate.jsonl`，6/6。

## 4. 仓库脚本回归与门禁（在 `<candidate>` 树内执行）

```text
node scripts/check-all.mjs                                        > logs/check-all-cand.txt
node scripts/verify-patch-apply.mjs --local-archives <verify-archive-dir>  > logs/patch-apply-cand.txt
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <verify-archive-dir> > logs/ast-cand.txt
node scripts/ast-audit/verify.mjs                                 > logs/ast-extract-cand.txt
node scripts/verify-identity-recovery-consistency.mjs <stage-candidate> > logs/consistency-candidate.txt
node scripts/verify-recovery.mjs --stage <stage-candidate>        > logs/verify-recovery-candidate.txt
node scripts/verify-runtime-overlay.mjs <stage-candidate>/profiles/acceptance/node_modules > logs/runtime-overlay-cand.txt
node scripts/verify-identity-memory-runtime.mjs <stage-candidate>/profiles/acceptance/node_modules/dsh-dafeiyu-life > logs/identity-runtime-cand.txt
node scripts/verify-session-rebind.mjs <stage-candidate>/profiles/acceptance/node_modules/dsh-dafeiyu-life <stage-candidate>/profiles/acceptance/node_modules/dsh-onebot-qq > logs/session-rebind-cand.txt
```

说明：
- `<verify-archive-dir>` 中的归档必须命名为 `life-2.8.7.tgz` 与 `onebot-0.12.1.tgz`（与 `verify-patch-apply.mjs` 约定一致）。
- 运行 AST 审计前，`scripts/ast-audit` 需含 acorn 8.15.0（本次本地以 `npm install acorn@8.15.0` 安装到 `scripts/ast-audit/node_modules`，仅为运行审计，不属于候选 PR）。
- `check-all.mjs` 会在树根生成 `dependency-inventory.json` 与 `dependency-inventory-ast.json`（运行期产物，不提交；删除后无影响）。
- 日志中 Node 的 `ExperimentalWarning: SQLite` 提示为运行时告警，不影响断言。

## 5. 固定 HEAD Windows CI 读取

只读调用 GitHub REST `repos/pka666666/dsh-xiaoman-life-kit/commits/a30f6aaccb0f0a6f57e1d70225a876519ce96590/check-runs`，记录 `check-all (windows-latest)` 的 status/conclusion/head_sha 与运行链接，见 `logs/ci-evidence.md`。

## 6. 证据完整性

`SHA256SUMS.txt` 列出本证据目录除自身外全部文件的 sha256（POSIX 路径相对 `docs/current/testing/r4-v06-r7-evidence/`）。报告正文文件在上一级目录：`docs/current/testing/R4_V06_R7_INDEPENDENT_ACCEPTANCE_20270101.md`。
