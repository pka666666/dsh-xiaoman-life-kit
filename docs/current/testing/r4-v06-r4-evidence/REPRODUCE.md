# R4-V06-R4 独立验收证据复现说明

本目录只含合成数据和隔离临时目录探针，不含真实 profile、账号、生产记忆或凭据；日志中本机路径已脱敏为 `<WORK_ROOT>` / `<TMP>` / `<USER_HOME>`。

## 1. 环境与固定对象

- Windows 11 Home China，Windows NT 10.0.26100.0，win32 x64；真实 NTFS 临时目录。
- Node.js v24.22.3（主）与 v22.23.4（复跑缺陷最小复现）；Python 3.13.14（重建 staging）；Git 2.55.0.windows.3。
- 候选 PR #58：`dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`（tree `2f28a53d8a4c9cc8a921f3d911442349e8a53e1c`，父 `71054799ba47807504187a1fde5c822de5e2420c`）。
- 基线 PR #51：`71054799ba47807504187a1fde5c822de5e2420c`（tree `43802f7611594b54c8ebbf3c595d50d1f4a0e08e`）。
- 上轮退回报告 PR #55：`615f6702f4b23f83bc767b64f5f50f7098883a29`。
- 固定上游归档（与 PR #55 一致）：
  - `dsh-dafeiyu-life@2.8.7`：sha256 `c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`
  - `dsh-onebot-qq@0.12.1`：sha256 `6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`

## 2. 重建隔离 staging

把两个归档解包为 `<upstream>/life-2.8.7/package` 与 `<upstream>/onebot-0.12.1/package`（勿使用已安装目录或链接），准备 Node 24 在 PATH：

```bash
export XIAOMAN_UPSTREAM=<upstream>
python tools/build_stage.py <candidate-worktree-at-fixed-candidate-sha> <stages/cand>
python tools/build_stage.py <baseline-worktree-at-fixed-baseline-sha>  <stages/base>
```

`build_stage.py` 调用对应 worktree 的 `scripts/staging/prepare_stage.py`，执行 overlay、三层固定补丁链、运行时 overlay/identity/session 探针校验，再复制出持久 staging。候选 4 个 core 模块在 staging 中 sha256：

| 模块 | 候选 staging sha256 |
|---|---|
| `identity-memory-store.mjs` | `991d8e45e9495bce98686220d9e97eaf22e09d027578d37745c19e65a66f53d8` |
| `data-backup.mjs` | `c347bba095fba448e70dfc6f2c67b8b732a7bc7cc0ec3499f9fc98959e8a10b4` |
| `long-term-memory.mjs` | `b24b65b4f119c240d4bbcce451ea268c50720d6a7c9d52f82367aef6f0808758` |
| `identity-memory-restore.mjs` | `93a0811257821c7b637579daf042ed704a916b33f1f1c698025a45277d73c1c4` |
| `memory-files-backup.mjs`（未改） | `40efc85bd8281d833d5c3002e46e4d235b860f078bec35b55c975fbce6903e08` |

## 3. 探针命令

```bash
# PR #55 原 13 项对抗 + PR #49/#40 原探针（候选与基线各跑）
node probes/pr55/r4-v06-r3-adversarial.mjs   <stage> <label>
node probes/pr55/r4-v06-r2-functional.mjs    <stage> <label>
node probes/pr55/pr40/r4-v06-functional.mjs  <stage> <label>
node probes/pr55/pr40/r4-v06-backup.mjs      <stage> <label>

# PR #58 自带新增 6 项（在候选 worktree 内运行脚本）
node <candidate-worktree>/scripts/verify-identity-recovery-consistency.mjs <stage> <label>

# 锁 / 重试 / 同秒压力 / 受控三进程并发（label 参数）
node probes/pr55/r4-v06-r2-lock.mjs        <stage> candidate
node probes/pr55/r4-v06-r2-retry.mjs       <stage> candidate
node probes/pr55/r4-v06-r2-stress.mjs      <stage> candidate
node probes/pr55/r4-v06-r2-concurrency.mjs <stage> candidate

# 本轮独立探针 24 项；最小缺陷复现；正常读取超限不保存；运行时读写与恢复并发
node probes/r4-v06-r4-independent.mjs   <stage> candidate
node probes/r4-v06-r4-mixedcase-repro.mjs <stage>
node probes/r4-v06-r4-read-save.mjs     <stage>
node probes/r4-v06-r4-concurrency.mjs   <stage> x candidate

# 候选恢复专项 4 轮、门禁、发行/AST（在候选固定 worktree）
node <candidate-worktree>/scripts/verify-recovery.mjs --stage <stages/cand>
node <candidate-worktree>/scripts/check-all.mjs
node <candidate-worktree>/scripts/verify-patch-apply.mjs --local-archives <archives-dir-with-life-2.8.7.tgz-onebot-0.12.1.tgz>
XIAOMAN_AST_AUDIT=1 node <candidate-worktree>/scripts/verify-patch-apply.mjs --local-archives <archives-dir>
node <candidate-worktree>/scripts/ast-audit/verify.mjs   # 依赖 acorn 8.15.0
```

探测脚本的第一个参数必须是已校验的隔离 staging，不得指向真实 profile。`r4-v06-r4-concurrency.mjs` 会并发运行 8 秒的运行时读写子进程与恢复循环，输出含两个 case 的观测 JSON。

## 4. 预期结果（本次实测）

- PR #55 原 13 项：候选 13/13；基线 8/13（X-01/X-02/X-03a/X-03b/X-04 失败）。
- PR #49 原功能：候选 15/15、基线 15/15；PR #40 功能/备份：候选与基线各 8/8；PR #58 新增 6 项：候选 6/6、基线 0/6。
- 本轮独立 24 项：候选 22/24，**失败 N-02e、N-02f**（见报告阻断项）。
- 缺陷最小复现（Node 24 与 Node 22 一致）：迁移得到 `from-B`，删除后墓碑 `from-B`，恢复旧备份后 `from-a` 复活（`textResurrected:true`）。
- 锁 8/8、重试 8/8、受控并发 6/6（每次 1 成功 + 2 busy、唯一目录、无残留）、压力两轮各 1000/1000。
- `verify-recovery.mjs` 连续 4 次均 13 PASSED, 0 FAILED。
- `check-all` 399/399 全部门禁通过；发行补丁 55+36 文件逐字节一致；AST 441 节点/1110 边/2 既有环/boundaries 空。
- 运行时并发观测：两个 case 无损坏、无复活、无残留；恢复与写入各观察到 Windows 瞬时 EPERM（离线停写约束仍必须保留）。
