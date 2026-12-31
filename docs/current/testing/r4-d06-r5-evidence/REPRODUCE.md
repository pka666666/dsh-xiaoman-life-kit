# R4-D06-R5 证据复现说明

全部为合成数据与隔离临时目录；日志中本机路径已脱敏为 `<TMP>` / `<WORK_ROOT>` / `<USER>`。禁止以生产目录或真实 profile 作为 stage。

## 1. 环境
- Windows（win32 x64），真实 NTFS 临时目录；Node.js v24.22.3（主）与 v22.23.4；Python 3.13；Git 2.55。
- 固定上游归档（与 PR #55/#62 一致）：`dsh-dafeiyu-life@2.8.7` sha256 `c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`，`dsh-onebot-qq@0.12.1` sha256 `6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`。解包为 `<upstream>/life-2.8.7/package`、`<upstream>/onebot-0.12.1/package`；另按 `life-2.8.7.tgz`、`onebot-0.12.1.tgz` 文件名放一份供 `verify-patch-apply.mjs --local-archives` 使用。
- acorn 8.15.0（sha256 `e46eae89bd9761f16d1d25563b837b55b4b78f3ece06ee0b9789cb2644f523b3`）解包到 `scripts/ast-audit/node_modules/acorn`（已被 .gitignore 忽略）。

## 2. 固定对象
- 父提交：PR #58 `dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`；共同基线 PR #51 `71054799ba47807504187a1fde5c822de5e2420c`；备选 PR #60 `44a050cf264aa415bf514ba17ff4342dfab82d8b`；退回报告 PR #62 `6ff5718b8dd30ea14a80445cee029c62fd988185`。
- 候选：分支 `codex/r4-d06-r5-legacy-identity-order-20261231` 的 PR 固定 HEAD。

## 3. 重建隔离 staging
```bash
export XIAOMAN_UPSTREAM=<upstream> PYTHONDONTWRITEBYTECODE=1
python tools/build_stage.py <worktree-at-fixed-sha> <stages/cand>   # 对 #58/#60/#51 各建一个
```
`build_stage.py` 调用对应 worktree 的 `scripts/staging/prepare_stage.py`：复制上游、按三层补丁链应用并执行 runtime/identity/session-rebind 探针，再复制为持久 staging。

## 4. 探针（第一个参数为 stage，不得指向真实 profile）
PR #62 固定探针位于其证据目录 `docs/current/testing/r4-v06-r4-evidence/probes/`（按 SHA `6ff5718b…` 检出后使用）：
```bash
node <pr62>/r4-v06-r4-mixedcase-repro.mjs <stage>            # B-R4-1 最小复现
node <pr62>/r4-v06-r4-independent.mjs <stage> <label>        # 独立 24 项
node <pr62>/r4-v06-r4-read-save.mjs <stage>
node <pr62>/r4-v06-r4-concurrency.mjs <stage> x <label>
node <pr62>/pr55/r4-v06-r3-adversarial.mjs <stage> <label>  # 原 13 项
node <pr62>/pr55/r4-v06-r2-functional.mjs <stage> <label>   # PR #49 原 15 项
node <pr62>/pr55/pr40/r4-v06-functional.mjs <stage> <label> # PR #40 各 8 项
node <pr62>/pr55/pr40/r4-v06-backup.mjs <stage> <label>
node <pr62>/pr55/r4-v06-r2-lock.mjs <stage> <label>          # 锁 8 / 重试 8 / 压力 1000 / 三进程
node <pr62>/pr55/r4-v06-r2-retry.mjs <stage> <label>
node <pr62>/pr55/r4-v06-r2-stress.mjs <stage> <label>
node <pr62>/pr55/r4-v06-r2-concurrency.mjs <stage> <label>
node <candidate-worktree>/scripts/verify-identity-recovery-consistency.mjs <stage>  # 原 6 + 新 6
node <candidate-worktree>/scripts/verify-recovery.mjs --stage <stage>
node <evidence>/probes/r5-diag-divergence.mjs <stage> <label>     # #60 差异诊断（D1–D7）
node <evidence>/probes/r5-mini-legacy-backup.mjs <stage>          # legacy-only 导出备份内容
```
门禁（在候选 worktree，Node 24 与 22 各一次）：`node scripts/check-all.mjs`；`node scripts/verify-patch-apply.mjs --local-archives <archives>`；`node scripts/ast-audit/verify.mjs`；`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <archives>`。
补丁区段重生成（仅在改动 overlay 的 life 文件后）：`python tools/regen_final_sync.py <kit-root> <life-2.8.7/package> lib/<file>.mjs ...`。

## 5. 预期（本次实测）
- #58：最小复现 `textResurrected:true`；独立 24 项 22/24（N-02e/N-02f）；一致性 6/12。
- #60：独立 24 项 14/24；最小复现因迁移前备份身份记忆为空而空通过；差异诊断 D1–D6 见报告。
- #51：最小复现同样空通过（无备份适配）。
- 候选（Node 24 与 Node 22 一致）：最小复现 `textResurrected:false`；独立 24/24；原 13/13、15/15、8/8、8/8；一致性 12/12；锁 8/8、重试 8/8、压力 1000/1000、三进程 1 成功 + 2 busy、运行时并发无损坏/复活/残留；`verify-recovery` 13/13；check-all 401/401；补丁 55+36 一致；AST 441/1110/0 unresolved/2 既有环，forbidden/expandedCycles/boundaries 空。
