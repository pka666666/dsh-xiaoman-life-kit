# R4-D06-R6 证据复现说明

本目录只含合成数据、隔离临时目录探针与脱敏日志，不含真实 profile、账号、生产记忆或凭据；日志中本机路径已脱敏为 `<TEMP>` / `<WORK_ROOT>` / `<PRIOR_ROOT>` / `<TOOLS_ROOT>` / `<USER_HOME>`。所有探针只作用于隔离 staging 或 `<STAGE>` 的临时目录，禁止指向真实 profile。

## 1. 环境与固定对象

- Windows 11（Windows 11-10.0.26100-SP0，AMD64），真实 NTFS 临时目录。
- Node.js v22.23.4（本机唯一版本）；Node 24 证据来自本 PR 固定 HEAD 的 Windows CI（见 PR 评论/Checks，通过后记录 run id 与 job）。
- Python 3.13.14（重建 staging）、Git 2.55.0.windows.3。
- 固定开发基线 PR #65：`f8664335fc0616b637ca2648a1166a8eb12aa13e`（tree `a98ed74…`）。
- 独立退回报告 PR #68：`7507cb8cb16b1941e1c96141f79318e85bc3f483`（tree 含 R5 独立 25 项探针 `probes/r4-v06-r5-independent.mjs`，sha256 `bbb037c178a34d2514140c4238811bdc5da95ee82d781a1c94f4c2093e1d79f9`，本目录 `probes/reference-r4-v06-r5-independent.mjs` 即该文件原样副本）。
- 固定上游归档（sha256）：
  - `life-2.8.7.tgz`（dsh-dafeiyu-life@2.8.7）：`c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`
  - `onebot-0.12.1.tgz`（dsh-onebot-qq@0.12.1）：`6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`
- 候选实现提交：见本文件所在分支上的实现提交（报告与证据在后续文档提交；PR HEAD 以 PR 页面为准）。staging 核心模块 sha256 见 `logs/environment.txt`。

## 2. 重建隔离 staging

解包两个归档为 `<upstream>/life-2.8.7/package` 与 `<upstream>/onebot-0.12.1/package`（勿使用已安装目录或链接），将 Node 加入 PATH，然后：

```bash
export XIAOMAN_UPSTREAM=<upstream>
python docs/current/testing/r4-d06-r5-evidence/tools/build_stage.py <candidate-worktree> <stages/cand>
```

脚本调用 worktree 的 `scripts/staging/prepare_stage.py`，执行 overlay、固定补丁链与运行时探针校验后复制持久 staging；`logs/environment.txt` 记录候选 stage 四个核心模块的 sha256。

## 3. 探针命令

历史探针固定取自 PR #62 提交 `6ff5718b8dd30ea14a80445cee029c62fd988185` 的 `docs/current/testing/r4-v06-r4-evidence/probes/`（记为 `<R4PROBES>`）。本轮独立 25 项探针即 `probes/reference-r4-v06-r5-independent.mjs`（PR #68 原样）。本轮新增实现证据探针在 `probes/r6-*.mjs`。

```bash
# 独立 25 项（PR #68 原样；候选当前 24/25，H-05 见报告 §5）
node probes/reference-r4-v06-r5-independent.mjs <stages/cand> candidate

# 历史套件
node <R4PROBES>/r4-v06-r4-independent.mjs       <stages/cand> cand6
node <R4PROBES>/pr55/r4-v06-r3-adversarial.mjs  <stages/cand> cand6
node <R4PROBES>/pr55/r4-v06-r2-functional.mjs   <stages/cand> cand6
node <R4PROBES>/pr55/pr40/r4-v06-functional.mjs <stages/cand> cand6
node <R4PROBES>/pr55/pr40/r4-v06-backup.mjs     <stages/cand> cand6
node <R4PROBES>/pr55/r4-v06-r2-lock.mjs         <stages/cand> cand6
node <R4PROBES>/pr55/r4-v06-r2-retry.mjs        <stages/cand> cand6
node <R4PROBES>/pr55/r4-v06-r2-stress.mjs       <stages/cand> cand6
node <R4PROBES>/pr55/r4-v06-r2-concurrency.mjs  <stages/cand> cand6
node <R4PROBES>/r4-v06-r4-concurrency.mjs       <stages/cand> x candidate
node <R4PROBES>/r4-v06-r4-read-save.mjs         <stages/cand>
node <R4PROBES>/r4-v06-r4-mixedcase-repro.mjs   <stages/cand>

# 本轮实现证据探针（合成数据、临时目录）
node probes/r6-historical-placeholder-probe.mjs <stages/cand> candidate
node probes/r6-upstream-export-repro.mjs <upstream>/life-2.8.7/package <stages/cand>
node probes/r6-h05-boundary.mjs <stages/cand>

# 候选 worktree 门禁/一致性/发行/AST（AST 需 acorn 8.15.0 置于 scripts/ast-audit/node_modules/acorn）
node <candidate-worktree>/scripts/verify-identity-recovery-consistency.mjs <stages/cand> candidate
node <candidate-worktree>/scripts/verify-recovery.mjs --stage <stages/cand>
node <candidate-worktree>/scripts/check-all.mjs
node <candidate-worktree>/scripts/verify-patch-apply.mjs --local-archives <archives-dir>
XIAOMAN_AST_AUDIT=1 node <candidate-worktree>/scripts/verify-patch-apply.mjs --local-archives <archives-dir>
node <candidate-worktree>/scripts/ast-audit/verify.mjs
```

说明：`r4-v06-r4-concurrency.mjs` 的 PR #62 blob 为 CRLF，运行时已按内容去 CR 使用（内容与 LF 版一致）；`r4-v06-r4-independent.mjs` 等历史探针与 PR #62 固定提交逐字节一致。

## 4. 本次实测结果（候选 stage，Node v22.23.4）

- 独立 25 项：**24/25**。H-01、H-02、H-03、H-04、H-06、H-07 全部 PASS；仅 H-05 FAIL，根因为探针 facade 分支只收到空占位对象且未处理 facade fail-closed 抛错（`harnessError: TypeError ... r.facade.texts 为 null`），详见报告 §5 与 `logs/r6-h05-boundary.json`（该分支在任何正确实现下都不可满足，非实现回归）。基线 H-01/02/05/06/07 FAIL、H-03/04 PASS。
- 历史套件：24/24、13/13、15/15、8/8、8/8、锁 8/8、重试 8/8、压力 1000/1000、三进程并发 1 成功+2 busy；运行时并发 2 case 无损坏/无复活/无残留（瞬时 EPERM 恢复失败 writer 23、peer 写 32、reader 恢复 6，peer 读 19281 零错）；读保存 4 类均抛错且字节不变；混合大小写复现 `textResurrected:false`。
- 一致性脚本：13/13（含改后的 R5 历史合法备份项与新增 R6 歧义拒绝项）。`verify-recovery --stage`：13/13。
- R6 实现证据探针：8/8；上游 2.8.7 历史导出复现：canonical 与 stage 空占位逐字段相等（7 键、`policy:{}`、无 `pendingCandidates`、`migration.legacySessionFiles:[]`），原始 `session-old.json` 保留，候选普通恢复两条合法记忆全部恢复（`logs/r6-upstream-repro.json`）。
- `check-all`：402/402（语法 186 文件、补丁覆盖、隐私、设计锁、离线测试 62 文件）。
- 发行补丁重放：life 55 个文件、onebot 36 个文件逐字节一致；AST 图 441 节点/1111 边（AST inventory）/1110 边（lexical inventory）、0 unresolved、2 既有环，`forbidden:[]`、`expandedCycles:[]`、`boundaries:[]`。

## 5. 日志与校验

`logs/` 包含上述全部命令的原始输出（已脱敏、LF 归一）；`SHA256SUMS.txt` 覆盖本目录除自身外全部文件。
