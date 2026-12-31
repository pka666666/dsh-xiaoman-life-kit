# R4-V02-RUNTIME-R2 独立验收脱敏证据与复现说明

- 固定对象：
  - 待验收 PR #70（候选 HEAD）：`6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`
  - 固定开发基线 PR #64：`1b6cd91c698c05f4529d3bd5ff05417b1474bc7e`
  - 上一轮独立报告：`a3ce902933f9b9808914355a5a0c9a0557e8a65e`
  - 只读对照：PR #52 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`、PR #56 `b32aad24f54a49064f06e785b1f38d6da1495c00`
- 报告：`docs/current/testing/R4_V02_RUNTIME_R2_INDEPENDENT_ACCEPTANCE_2027-01-01.md`
- 环境：真实 Windows `10.0.26100`（NTFS，Node `v22.23.4`）执行全部定向/全量测试与独立探针；固定 HEAD GitHub Actions Windows CI 使用 Node `v24.24.0`。
- 脱敏说明：
  - 全部探针仅使用合成账号、合成事件与隔离临时目录，不读取真实账号、聊天、账单、费率、凭据或生产 profile。
  - 输出不包含本机 Windows 用户绝对路径、登录名、SID、主机名；ACL 仅统计 ACE 数量/标志/布尔值，不记录 SID/用户名；`PRIVATE_CANARY` 为合成隐私夹具字符串。
  - `results/acceptance-probe.json` 中 `pidReuseLiveOwner.lockContentPreserved` 出现的 PID 是探针进程自身的临时 PID，仅用于验证 PID 复用场景，不是个人信息。
  - `results/windows-acl-candidate.json`、`r2-acl.json` 等旧探针输出中的 `principalMatchesCurrentUser` 字段为旧探针统计口径（未解析主体名时为 false），ACL 判定依据 ACE 数量/标志与本轮实际读写结果。
  - `results/ci-*.json`、`ci-job.log` 为公开 GitHub Actions 元数据/日志原文；其中的 `D:/a/...` 等为 GitHub 托管 runner 路径，非本机路径。
  - `results/probe-*.json` 的旧探针字段名与 `defects`/`note` 文案可能沿用 R1 探针标签，判定以实际字段值为准。
  - 并发负载失败观察文件仅保留计数与失败测试名，已去除本机临时路径。

## 证据清单

| 类型 | 文件 | 说明 |
|---|---|---|
| 本轮核心探针 | `probes/probe-acceptance.mjs` | 新写独立负例：空锁/畸形锁/陈旧守卫/硬链接守卫/PID 复用/死 PID 正例/跳过写入重启/全淘汰 writer/quarantine 历史/语义矩阵/隐私/一致性（13 组场景） |
| 既有独立 R2 探针 | `probes/r2/probe-r2-{locks,acl,contract,path-race,links,compat-pr56}.mjs`、`acl-spawn-mock.cjs` | 原样副本，逻辑未改（ACL mock 路径同目录）；本轮在固定候选重新执行 |
| 本轮核心结果 | `results/acceptance-probe.json` | N1–N5 独立实测数据 |
| R2 探针结果 | `results/r2-locks.json`、`r2-acl.json`、`r2-contract.json`、`r2-path-race.json`、`r2-links.json`、`r2-compat-pr56.json` | 锁/ACL/契约/路径竞态/链接/PR #56 消费者兼容 |
| 上一轮 R1 探针结果（候选） | `results/probe-core-candidate.json`、`lifecycle-candidate.json`、`lock-hang-candidate.json`、`windows-acl-candidate.json`、`fs-independent-candidate.json`、`probe-fs-candidate.json`、`concurrency-candidate.json` | 直接运行 `a3ce902` 的 7 组原始探针（探针源码见该提交 `docs/current/testing/r4-v02-runtime-r1-evidence/probes/`，未在本分支重复收录） |
| 基线 PR #64 对照 | `results/baseline-concurrency.json`、`baseline-lock-hang.json`、`baseline-windows-acl.json`、`baseline-fs-independent.json` | 同一组 R1 探针在固定基线上的本轮实测 |
| 定向 T02 | `results/t02-81-candidate.txt` | 候选 Windows `node --test test/t02-*.test.mjs`：81 tests / 81 pass / 0 fail |
| 全量门禁 | `results/check-all-candidate.txt` | 候选 Windows 独立单跑 `node scripts/check-all.mjs`：语法 194 文件、补丁覆盖 Life/OneBot、隐私扫描 294 文本文件无命中、设计锁定、离线测试 70 文件 462/462，EXIT 0 |
| 并发负载观察 | `results/check-all-concurrent-load-observation.txt` | 非正式门禁记录：与 T02 同时运行导致 ACL 1200ms 超时，453/462；安全 fail-closed 但放大 N2 缺口 |
| 补丁覆盖/应用 | `results/patch-coverage-candidate.txt`、`verify-patch-apply-candidate.txt` | Life 53/OneBot 36 补丁覆盖；Life 54/OneBot 36 逐字节 LF 归一一致；`architecture-boundaries []` |
| AST 审计 | `results/ast-fixtures.txt`、`ast-verify-patch-apply-candidate.txt` | fixtures passed；`XIAOMAN_AST_AUDIT=1`：`ast-inventory {440,1107,0,675,4,2}`、`ast-regressions {forbidden:[],expandedCycles:[]}` |
| 固定 HEAD CI | `results/ci-run.json`、`ci-jobs.json`、`ci-artifacts.json`、`ci-checkruns.json`、`ci-merge-commit.json`、`ci-job.log` | run `completed/success`，head 候选；job 全步骤 success；checkout merge `bd48ce0` tree `398bae93…` = 候选 tree；artifact digest `sha256:79e73102…` |
| PR #56 合并模拟 | `results/merge-sim-summary.txt` | 只读 merge：4 文件 28 冲突块（1/1/19/7）；blob 对比；未提交/未合流 |
| 环境 | `results/environment.txt` | OS/Node/平台与合成数据说明 |

## 复现命令

在隔离临时 worktree 中运行（不修改被测候选）：

```powershell
# 固定对象
git worktree add --detach <WORK>\trees\pr70 6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0
git worktree add --detach <WORK>\trees\pr64 1b6cd91c698c05f4529d3bd5ff05417b1474bc7e
git worktree add --detach <WORK>\trees\pr56 b32aad24f54a49064f06e785b1f38d6da1495c00

# 1) 定向 81、全量门禁、发行与 AST（候选）
cd <WORK>\trees\pr70
& <NODE> --test test/t02-*.test.mjs
& <NODE> scripts/check-all.mjs
& <NODE> scripts/verify-patch-coverage.mjs
& <NODE> scripts/verify-patch-apply.mjs
cd scripts\ast-audit; npm install --ignore-scripts --no-audit --no-fund --package-lock=false; cd ..\..
& <NODE> scripts/ast-audit/verify.mjs
$env:XIAOMAN_AST_AUDIT='1'; & <NODE> scripts/verify-patch-apply.mjs

# 2) 本轮核心独立探针（候选）
& <NODE> <EVIDENCE>\probes\probe-acceptance.mjs <WORK>\trees\pr70 <OUT>\acceptance-probe.json

# 3) 既有独立 R2 探针（候选）
& <NODE> <EVIDENCE>\probes\r2\probe-r2-locks.mjs      <WORK>\trees\pr70 <OUT>\r2-locks.json
& <NODE> <EVIDENCE>\probes\r2\probe-r2-acl.mjs        <WORK>\trees\pr70 <OUT>\r2-acl.json
& <NODE> <EVIDENCE>\probes\r2\probe-r2-contract.mjs   <WORK>\trees\pr70 <OUT>\r2-contract.json
& <NODE> <EVIDENCE>\probes\r2\probe-r2-path-race.mjs  <WORK>\trees\pr70 <OUT>\r2-path-race.json
& <NODE> <EVIDENCE>\probes\r2\probe-r2-links.mjs      <WORK>\trees\pr70 <OUT>\r2-links.json
& <NODE> <EVIDENCE>\probes\r2\probe-r2-compat-pr56.mjs <WORK>\trees\pr70 <WORK>\trees\pr56 <OUT>\r2-compat-pr56.json

# 4) 上一轮原始 R1 探针（从 a3ce902 只读取出到 <R1_PROBES>；候选/基线分别运行）
#    probe-core / probe-lifecycle / probe-lock-hang / probe-windows-acl /
#    probe-fs-independent / probe-fs / probe-concurrency
& <NODE> <R1_PROBES>\probe-concurrency.mjs    <WORK>\trees\pr70 <OUT>\concurrency-candidate.json
& <NODE> <R1_PROBES>\probe-windows-acl.mjs    <WORK>\trees\pr70 <OUT>\windows-acl-candidate.json
#    ...其余同理；基线将根目录换为 <WORK>\trees\pr64

# 5) PR #56 只读合并模拟（不提交）
git worktree add --detach <WORK>\trees\merge-sim 6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0
cd <WORK>\trees\merge-sim
git -c user.name=probe -c user.email=probe@localhost merge --no-commit --no-ff b32aad24f54a49064f06e785b1f38d6da1495c00
git diff --name-only --diff-filter=U
# 记录冲突块数后 git merge --abort 并 git worktree remove
```

## 关键证据边界

1. **ACL 仅实测隔离 NTFS 临时目录**的 owner ACE 传播、既有显式 ACE 收敛、失败/超时停写与有界等待；未验证真实生产 profile、真实用户 SID、共享机器多账号、EFS 或域策略。
2. **未验证断电持久性**：只验证进程被 `taskkill /F /T` / SIGKILL 强杀后的残尾与锁恢复；未模拟断电、掉盘或部分扇区落盘。
3. **真实账单与真实成本未验证**：未读取真实账号、聊天、账单、费率；费用保持未知（`unknown-not-estimated` / `price-and-route-unverified`），不得宣称真实运行成本已验证。
4. **未启动真实 Host/QQ 端到端**：全部探针为合成账号/事件/隔离目录；固定 HEAD CI 是在线 Windows 门禁记录，不等同真实渠道验收。
5. **PR #56 仅只读评估**：未提交合并、未改写 #56/#52 分支、未修改产品代码；合并模拟的冲突清单不替代组合后的行为与门禁复验。
