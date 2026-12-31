# R4-V02-RUNTIME-R1 脱敏证据目录与复现说明

- 固定对象：
  - PR #64：`1b6cd91c698c05f4529d3bd5ff05417b1474bc7e`
  - 基线 PR #52：`f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`
  - 上一轮独立验收报告：`ccbb6d2d1843105b00305fc0f75ccd27b78374e2`
  - 只读兼容性对照 PR #56：`b32aad24f54a49064f06e785b1f38d6da1495c00`
  - 共同祖先（#64/#56）：`c09587029e49a6ba87ed43ce483984eca30e0e14`
- 报告：`docs/current/testing/R4_V02_RUNTIME_R1_INDEPENDENT_REVIEW_20261231.md`
- 环境：真实 Windows 10.0.26100（NTFS，Node `v22.23.2`，无 git/gh）；辅助 Linux VM（Node `v22.24.0`，npm `10.9.9`）仅用于补丁/AST/跨平台复现。所有探针只使用合成账号、合成事件与隔离临时目录，不读取真实账号、聊天、账单、凭据或生产 profile。
- 脱敏：已移除本机 Windows 用户绝对路径（替换为 `<WINDOWS_PATH>` / `<WINDOWS_TEMP_PATH>`）；未包含访问令牌、真实账号、PID/SID 或个人聊天数据。`probes/probe-fs-independent.mjs` 中的 `C:\\Users\\synthetic\\x` 是恶意账号输入夹具，并非本机路径。
- 关于 `results/probe-core-pr64.json`：这是直接复跑上一轮原始 `probe-core.mjs` 的原样输出，脚本沿用了上一轮的字段名与 `note` 文案（例如 `defects.*` 与旧描述）。判定必须以实际字段值及本报告解释为准，不能只读旧标签；详见报告 §2.3。

## 证据清单

| 类型 | 文件 | 说明 |
|---|---|---|
| 定向测试复跑 | `results/t02-74-pr64.txt` | Windows Node `v22.23.2`，74 项 T02 测试：73 pass / 1 fail（并发 118 !== 120） |
| 全量门禁复跑 | `results/check-all-pr64.txt` | Windows 全量 455 项：453 pass / 2 fail（T02 并发 + 既有符号链接 EBADF 环境限制） |
| 固定 SHA Windows CI | `results/ci-pr64-job164013343625.log` | GitHub Actions run `52973013927` / job `164013343625`，`check-all (windows-latest)` failure；日志为公开 CI 日志原件 |
| 上一轮原始反例 | `results/probe-core-pr64.json`、`results/probe-fs-baseline52.json`、`results/probe-fs-pr64.txt` | 原 `probe-core` 4 项检查 PASS、4 个旧缺陷修复；原 `probe-fs` 在 #64 的 S2 并发断言中止（1167 !== 1200），基线 #52 可完成 |
| 锁/超时/挂死 | `results/lock-hang.json` | 锁路径为目录时 turn 超时强杀（ETIMEDOUT）；存活 PID 锁等待/抢占；死 PID 恢复 |
| 并发独立探针 | `results/concurrency.json`、`results/concurrency-run1.json` | 4×30、4×300、8×60（512 KiB）、4×60（1600 B）两轮实测；静默漏记、0 坏行、0 重复 |
| 生命周期/校验一致性 | `results/lifecycle.json` | 正常结算、未知与零区分、重复事件、中断、时钟越界、compact/flat 回执、迟到旧 scope、27 变异矩阵、不安全账本目录 |
| 文件系统/恢复独立探针 | `results/fs-independent.json` | 残尾修复、完整无换行、中间坏行、无效 UTF-8、超大 current 隔离、quarantine 累积、路径逃逸/junction/硬链接、锁 PID、轮转预算、隐私 |
| Windows ACL 独立探针 | `results/windows-acl.json` | 全新目录、已存在显式 Everyone 目录/文件、仅继承文件、whoami/icacls 失败与超时；不记录 SID 或登录名 |
| 辅助发行/AST 核对 | `results/vm-release-verification.json` | Linux VM `verify-patch-apply`（含/不含 AST）通过、全量/定向测试结果摘要；不能替代 Windows CI |
| PR #56 只读兼容性 | `results/compat-pr56-summary.json` | 共同祖先、变更交集、blob 哈希、补丁差异、临时 merge 冲突文件与 19 个冲突块统计；未实际合流 |
| 探针源码 | `probes/`（11 个文件） | 本轮独立探针与上一轮原始探针；`acl-spawn-mock.cjs` 仅用于拦截 `spawnSync` 的 whoami/icacls 失败场景，未修改产品代码 |

## 复现命令

在固定提交的 detached worktree 中运行；`<WINDOWS_WORKTREE>` 为本机隔离工作目录，`<NODE>` 为 Node 22 可执行文件：

```powershell
# 固定对象（只读）
git worktree add --detach <WINDOWS_WORKTREE>\trees\pr64 1b6cd91c698c05f4529d3bd5ff05417b1474bc7e
git worktree add --detach <WINDOWS_WORKTREE>\trees\baseline52 f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec
git worktree add --detach <WINDOWS_WORKTREE>\trees\pr56 b32aad24f54a49064f06e785b1f38d6da1495c00

# 1) 定向 74 项与全量门禁
cd <WINDOWS_WORKTREE>\trees\pr64
& <NODE> --test test/t02-*.test.mjs
& <NODE> scripts/check-all.mjs

# 2) 上一轮原始反例
& <NODE> <EVIDENCE>\probes\probe-core.mjs <WINDOWS_WORKTREE>\trees\pr64 <OUT>\probe-core-pr64.json
& <NODE> <EVIDENCE>\probes\probe-fs.mjs <WINDOWS_WORKTREE>\trees\baseline52 <OUT>\probe-fs-baseline52.json
& <NODE> <EVIDENCE>\probes\probe-fs.mjs <WINDOWS_WORKTREE>\trees\pr64 <OUT>\probe-fs-pr64.json

# 3) 本轮独立探针（Windows，合成数据）
& <NODE> <EVIDENCE>\probes\probe-lock-hang.mjs <WINDOWS_WORKTREE>\trees\pr64 <OUT>\lock-hang.json
& <NODE> <EVIDENCE>\probes\probe-concurrency.mjs <WINDOWS_WORKTREE>\trees\pr64 <OUT>\concurrency.json
& <NODE> <EVIDENCE>\probes\probe-lifecycle.mjs <WINDOWS_WORKTREE>\trees\pr64 <OUT>\lifecycle.json
& <NODE> <EVIDENCE>\probes\probe-fs-independent.mjs <WINDOWS_WORKTREE>\trees\pr64 <OUT>\fs-independent.json
& <NODE> <EVIDENCE>\probes\probe-windows-acl.mjs <WINDOWS_WORKTREE>\trees\pr64 <OUT>\windows-acl.json
# ACL 失败/超时场景由 probe-windows-acl.mjs 使用 node --require acl-spawn-mock.cjs 启动子进程，
# 仅拦截 child_process.spawnSync 的 whoami/icacls 返回，不修改候选代码。

# 4) 辅助 Linux 发行/AST/跨平台核对
cd <VM_WORKTREE>\trees\pr64
node --test test/t02-*.test.mjs
node scripts/check-all.mjs
node scripts/verify-patch-apply.mjs
npm install --prefix scripts/ast-audit --ignore-scripts --no-audit --no-fund --package-lock=false
node scripts/ast-audit/verify.mjs
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs

# 5) PR #56 只读兼容性（不提交、不合流；临时 detached worktree 用完即删）
git diff --name-status f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec 1b6cd91c698c05f4529d3bd5ff05417b1474bc7e
git merge-tree c09587029e49a6ba87ed43ce483984eca30e0e14 1b6cd91c698c05f4529d3bd5ff05417b1474bc7e b32aad24f54a49064f06e785b1f38d6da1495c00
# 或临时 worktree 执行 git merge --no-commit --no-ff b32aad24... 后记录冲突并删除 worktree
```

## 关键证据边界

1. **ACL 仅 best-effort 实测，不是安全证明**：本轮在隔离临时目录验证 NTFS ACE 传播、既有显式 ACE、失败与超时路径；未检查真实生产 profile 目录、真实用户 SID 或跨账号共享机器环境。
2. **未验证断电持久性**：代码虽有 `fsyncSync` 且错误被吞，但未进行断电/掉盘/部分扇区测试；实际断电后的持久性与完整性未知。
3. **未验证真实成本**：未读取真实账单、费率或真实运行消耗；费用保持未知（`price-and-route-unverified` / `unknown-not-estimated`），不得宣称真实运行成本已验证。
4. **未启动真实 Host/QQ 端到端**：探针均为合成账号/事件/目录；Windows CI 为固定 SHA 的真实 CI 失败记录，不是通过证据。
5. **上一轮原始 `probe-core` 输出字段名沿用旧版**：只作为反例复跑原材料；修复判定见报告 §2.3。
