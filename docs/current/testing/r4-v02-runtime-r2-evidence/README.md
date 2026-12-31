# R4-V02-RUNTIME-R2 脱敏证据目录与复现说明

- 固定对象：
  - 待验收 PR #70（候选 HEAD）：`6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`
  - 固定开发基线 PR #64：`1b6cd91c698c05f4529d3bd5ff05417b1474bc7e`
  - 上一轮独立验收报告：`a3ce902933f9b9808914355a5a0c9a0557e8a65e`（分支 `acceptance/r4-v02-runtime-r1-evidence-20261231`）
  - 只读兼容性对照 PR #52：`f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`、PR #56：`b32aad24f54a49064f06e785b1f38d6da1495c00`（共同祖先 `c09587029e49a6ba87ed43ce483984eca30e0e14`）
- 报告：`docs/current/testing/R4_V02_RUNTIME_R2_INDEPENDENT_ACCEPTANCE_20261231.md`
- 环境：真实 Windows `10.0.26100`（NTFS，Node `v22.23.4`）执行全部定向/全量测试、独立探针与固定 SHA CI 核对；固定 SHA GitHub Actions Windows CI 使用 Node `v24.24.0`。所有探针仅使用合成账号、合成事件与隔离临时目录，不读取真实账号、聊天、账单、费率、凭据或生产 profile。
- 脱敏与原件说明：
  - 探针输出不含本机 Windows 用户绝对路径、登录名、SID、主机名；ACL 只记录 ACE 数量/标志/布尔值，不记录 SID 或用户名；`PRIVATE_CANARY` 是合成隐私夹具字符串。
  - `results/r2-locks.json` 中的 `deadChildPid`（`66752`）是探针现启现退的临时空子进程 PID，仅用于死 PID 锁回收正例，不是个人信息。
  - `results/ci_*.json`、`checkruns_6bc1ca7.json`、`ci_job_164058545038.log`、`ci_artifact_18337933212.zip` 为公开 GitHub Actions 原件/API 响应；日志中的 `D:/a/...` 等为 GitHub 托管 runner 路径，非本机路径。
  - 公开副本 `probes/probe-r2-acl.mjs` 仅把 ACL mock 预加载路径从上一轮的 `../probes_old/acl-spawn-mock.cjs` 调整为同目录 `acl-spawn-mock.cjs`，探针逻辑未改；`probes/acl-spawn-mock.cjs` 与上一轮证据中的同名文件一致（仅拦截 `child_process.spawnSync` 的 whoami/icacls 返回，不修改产品代码）。
  - `results/*-candidate.txt` 保留 ANSI 颜色控制符原文。

## 证据清单

| 类型 | 文件 | 说明 |
|---|---|---|
| 定向 T02 测试 | `results/t02-81-candidate.txt` | 候选 Windows `node --test test/t02-*.test.mjs`：81 tests / 81 pass / 0 fail |
| 全量门禁 | `results/check-all-candidate.txt` | 候选 Windows `node scripts/check-all.mjs`：语法 194 文件、补丁覆盖 Life 53/OneBot 36、隐私扫描 294 文件无命中、设计锁定、离线测试 70 文件 462/462，EXIT:0 |
| 发行补丁一致性 | `results/verify-patch-apply-candidate.txt` | Life 54 / OneBot 36 文件逐字节 LF 归一一致；`architecture-boundaries []`；`dependency-inventory {nodes:440,edges:1106,unresolved:0,external:676,dynamic:6}` |
| AST 审计 | `results/ast-verify-candidate.txt`、`results/ast-release-candidate.txt` | fixtures passed；`XIAOMAN_AST_AUDIT=1` 下 `ast-inventory {440,1107,0,675,4,2}`、`ast-regressions {forbidden:[],expandedCycles:[]}`、分类 132/308/0 |
| 固定 SHA Windows CI | `results/ci_run_52986599288.json`、`ci_run_52986599288_jobs.json`、`checkruns_6bc1ca7.json`、`ci_run_52986599288_artifacts.json`、`ci_job_164058545038.log`、`ci_artifact_18337933212.zip` | run `52986599288` `completed/success`，head `6bc1ca7…`，job `164058545038` `check-all (windows-latest)` 全部步骤 success；checkout 为 PR merge `bd48ce0`（tree 与候选 tree 同为 `398bae93…`）；artifact digest `sha256:79e73102…` |
| 上一轮原始探针复跑（候选） | `results/old-probe-core-pr70.json`、`old-lifecycle-pr70.json`、`old-lock-hang-pr70.json`、`old-windows-acl-pr70.json`、`old-fs-independent-pr70.json`、`old-probe-fs-pr70.json`、`old-concurrency-pr70.json` | 直接运行上一轮 `a3ce902` 的 7 组原始探针，未改逻辑；字段名沿用上一轮标签，判定以实际字段值为准 |
| 基线 PR #64 独立复现 | `results/baseline-concurrency.json`、`baseline-lock-hang.json`、`baseline-windows-acl.json`、`baseline-fs-independent.json` | 同一套 R2 探针在固定基线 `1b6cd91…` 上的实测（RED/差异对照） |
| 本轮独立锁探针 | `results/r2-locks.json` | 空锁文件、畸形 JSON 锁、陈旧 `.reclaim` 守卫（JSON/空文件）、PID 复用、真死 PID（JSON/legacy）回收正例、4 轮 `taskkill /F /T` 强杀恢复 |
| 本轮独立 ACL 探针 | `results/r2-acl.json` | 全新目录、预存在显式 Everyone 目录/锁目录/current/old 与既存行保留、5 种失败/超时模式、失败后普通重启可观察性 |
| 本轮独立契约探针 | `results/r2-contract.json` | quarantine 2 文件/4 MiB 有界与历史、超 4 MiB current 拒绝隔离、清理不跟随 junction、19 项语义矩阵、额外字段隐私、窗口淘汰全部 writer、跳过写入重启不可见 |
| 本轮独立路径竞态探针 | `results/r2-path-race.json` | ACL 窗口内目录换 junction（5 次）、持续交替替换 junction 期间 561 次持久化写入 |
| 本轮独立链接探针 | `results/r2-links.json` | current/old 符号链接与硬链接、lock 符号链接、`.reclaim` 守卫硬链接 |
| PR #56 只读兼容性 | `results/r2-compat-pr56.json` | 候选导出交给 #56 `scripts/t02-metering-compare.mjs` 解析/比较；#56 retained-evidence 期望错误文案；#56 静态集成事实 |
| PR #56 只读合并模拟 | `results/mergetree-70-56.txt`、`results/merge-sim-70-56.log` | `git merge-tree` 与临时 detached worktree `merge --no-commit --no-ff` 的冲突文件与冲突块记录；未提交、未合流 |
| 探针源码 | `probes/`（7 个文件） | 6 个本轮独立探针 + `acl-spawn-mock.cjs` |

## 复现命令

在固定提交的 detached worktree 中运行；`<WORK>` 为隔离工作目录，`<NODE>` 为 Node 22 可执行文件，`<EVIDENCE>` 为本目录：

```powershell
# 固定对象（只读；不合流）
git worktree add --detach <WORK>\trees\pr70 6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0
git worktree add --detach <WORK>\trees\pr64 1b6cd91c698c05f4529d3bd5ff05417b1474bc7e
git worktree add --detach <WORK>\trees\pr56 b32aad24f54a49064f06e785b1f38d6da1495c00

# 1) 定向 81 项与全量门禁（候选）
cd <WORK>\trees\pr70
& <NODE> --test test/t02-*.test.mjs
& <NODE> scripts/check-all.mjs
& <NODE> scripts/verify-patch-apply.mjs
# AST 需先安装 Acorn 解析器（package-lock=false，不写入依赖清单）
npm install --prefix scripts/ast-audit --ignore-scripts --no-audit --no-fund --package-lock=false
& <NODE> scripts/ast-audit/verify.mjs
$env:XIAOMAN_AST_AUDIT='1'; & <NODE> scripts/verify-patch-apply.mjs

# 2) 上一轮原始探针复跑（候选）
# <R1_PROBES> 为上一轮证据分支 probes/ 目录的只读副本：
#   git show a3ce902933f9b9808914355a5a0c9a0557e8a65e:docs/current/testing/r4-v02-runtime-r1-evidence/probes/<name> > <R1_PROBES>\<name>
& <NODE> <R1_PROBES>\probe-core.mjs          <WORK>\trees\pr70 <OUT>\old-probe-core-pr70.json
& <NODE> <R1_PROBES>\probe-lifecycle.mjs     <WORK>\trees\pr70 <OUT>\old-lifecycle-pr70.json
& <NODE> <R1_PROBES>\probe-lock-hang.mjs     <WORK>\trees\pr70 <OUT>\old-lock-hang-pr70.json
& <NODE> <R1_PROBES>\probe-windows-acl.mjs   <WORK>\trees\pr70 <OUT>\old-windows-acl-pr70.json
& <NODE> <R1_PROBES>\probe-fs-independent.mjs <WORK>\trees\pr70 <OUT>\old-fs-independent-pr70.json
& <NODE> <R1_PROBES>\probe-fs.mjs            <WORK>\trees\pr70 <OUT>\old-probe-fs-pr70.json
& <NODE> <R1_PROBES>\probe-concurrency.mjs   <WORK>\trees\pr70 <OUT>\old-concurrency-pr70.json

# 3) 本轮独立探针（Windows，合成数据）
& <NODE> <EVIDENCE>\probes\probe-r2-locks.mjs      <WORK>\trees\pr70 <OUT>\r2-locks.json
& <NODE> <EVIDENCE>\probes\probe-r2-acl.mjs        <WORK>\trees\pr70 <OUT>\r2-acl.json
& <NODE> <EVIDENCE>\probes\probe-r2-contract.mjs   <WORK>\trees\pr70 <OUT>\r2-contract.json
& <NODE> <EVIDENCE>\probes\probe-r2-path-race.mjs  <WORK>\trees\pr70 <OUT>\r2-path-race.json
& <NODE> <EVIDENCE>\probes\probe-r2-links.mjs      <WORK>\trees\pr70 <OUT>\r2-links.json
& <NODE> <EVIDENCE>\probes\probe-r2-compat-pr56.mjs <WORK>\trees\pr70 <WORK>\trees\pr56 <OUT>\r2-compat-pr56.json

# 4) 基线 PR #64 对照（上一轮原始探针在固定基线上复跑）
& <NODE> <R1_PROBES>\probe-concurrency.mjs    <WORK>\trees\pr64 <OUT>\baseline-concurrency.json
& <NODE> <R1_PROBES>\probe-lock-hang.mjs      <WORK>\trees\pr64 <OUT>\baseline-lock-hang.json
& <NODE> <R1_PROBES>\probe-windows-acl.mjs    <WORK>\trees\pr64 <OUT>\baseline-windows-acl.json
& <NODE> <R1_PROBES>\probe-fs-independent.mjs <WORK>\trees\pr64 <OUT>\baseline-fs-independent.json

# 5) PR #56 只读兼容性与合并模拟（不提交、不合流）
git merge-base 6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0 b32aad24f54a49064f06e785b1f38d6da1495c00
git merge-tree <merge-base> 6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0 b32aad24f54a49064f06e785b1f38d6da1495c00
# 或临时 detached worktree：git -c user.name=x -c user.email=x@localhost merge --no-commit --no-ff b32aad24... 后记录冲突并删除
```

> 注：步骤 2/4 引用的上一轮原始探针（含 `worker-concurrency.mjs`、`child-acl.mjs`、`child-turn.mjs`、`acl-spawn-mock.cjs`）不重复收录于本目录，应以整目录方式从上一轮证据分支读取；本目录 `probes/` 仅含本轮 6 个独立探针与 ACL mock。`baseline-fs-independent.json`、`baseline-windows-acl.json` 使用上一轮同名探针；本轮新增的 `probe-r2-*` 只在候选上运行（其结果与基线对照见报告 §2）。

## 关键证据边界

1. **ACL 仅实测隔离 NTFS 临时目录的 owner ACE 传播、既有显式 ACE 收敛与失败/超时路径**；未验证真实生产 profile、真实用户 SID、共享机器多账号、EFS 或域策略。ACL 结果依赖本机 `icacls` 本地化输出，探针只按 ACE 标志计数，不解析受保护主体名。
2. **未验证断电持久性**：只验证进程被 `taskkill /F` 强杀后的残尾/锁恢复与正常重启可观察性；未模拟断电、掉盘或部分扇区落盘。
3. **真实账单与真实成本未验证**：未读取真实账号、聊天、账单、费率；费用保持未知（`unknown-not-estimated` / `price-and-route-unverified`），不得宣称真实运行成本已验证。
4. **未启动真实 Host/QQ 端到端**：所有探针均为合成账号/事件/隔离目录；固定 SHA CI 是在线 Windows 门禁通过记录，不等同于真实渠道验收。
5. **PR #56 仅只读评估**：未提交合并、未改写 #56 分支、未修改任何产品代码；合并模拟的冲突清单仅代表 `git merge` 文本冲突，不替代组合后的行为与门禁复验。
6. **旧探针标签可能沿用旧文案**：如 `old-probe-core-pr70.json` 的 `defects.*` 字段名与 `note` 来自上一轮脚本，判定以实际字段值为准；`old-probe-fs-pr70.json` 的 `forcedTermination` 因异步 ACL 首次落盘较早，固定 2.5 s 窗口内未产生文件（12 轮共 0 行），强杀恢复改由 `r2-locks.json` 的 `sigkillRecovery` 与仓库测试独立验证。
