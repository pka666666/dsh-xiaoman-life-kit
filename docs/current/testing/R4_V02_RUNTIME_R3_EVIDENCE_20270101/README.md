# R4-V02-RUNTIME-R3 独立验收复现证据

- 验收对象（PR #78）：`7cda3eace7125dc38f0b3790e44f8eea6a47c681`（tree `9be36316193cc717a0840b8f20d93c316de5d4e3`）
- 固定基线（PR #70）：`6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`（tree `398bae93d03fb4f590dc57181bb81509273d5b85`）
- 只读对照（PR #56）：`b32aad24f54a49064f06e785b1f38d6da1495c00`（tree `c516b8247457ed9159d896418ca2bdd5df680a36`）
- 运行环境：Windows 主机，Node `v22.23.2`；另外核对固定 SHA 的 GitHub `check-all (windows-latest)` 结果（Node 24）。
- 候选文件只读：探针均通过公开导出路径或 `node --require` 预加载故障注入脚本运行，未修改候选提交或缓存目录；所有临时数据位于系统临时目录。

## 目录

- `probes/`：可复现探针源码（不改候选）。
  - `probe-lock-pid.mjs`：空/畸形/存活/古早/同 PID+startedAt/PID 复用锁语义与摘要。
  - `probe-lock-reclaim-race.mjs` + `fs-fault.cjs`：在两个回收者之间注入 `unlinkSync(lockFile)` / `fstat` 调度延迟，复现陈旧锁回收 TOCTOU 双持有与账本行丢失。
  - `probe-sidecar-crash.mjs` + `fs-fault.cjs`：在 ledger 追加后/meta rename 前、events 合并临时文件 rename 后/meta rename 前注入进程强杀，检查 sidecar/主账本/缺口一致性。
  - `probe-contract.mjs`：真实零消耗、未知消耗、已知缺口、缺失/空账本、维护状态、隔离历史、全淘汰 writer、generation 过滤。
  - `probe-acl-contention.mjs`：Windows ACL 冷启动与多进程竞争（可对 PR #78 / PR #70 分别运行）。
  - `probe-fallback-lock.mjs` + `preload-no-hardlink.cjs`：模拟无硬链接文件系统时 O_EXCL 备用锁并发。
  - `probe-pr56-consumer.mjs`：把与 PR #78 导出的同形降级文档输入 PR #56 未改动 `scripts/t02-metering-compare.mjs`，检查新状态/缺口提示是否被保留。
  - `worker-turn.mjs`：子进程写入 worker。
- `outputs/`：与上述探针一一对应的原始输出（`probe-*.log`），以及测试/发行门禁的脱敏日志或摘要。
  - `pr78-r3-recovery-5runs.log`：新增恢复测试文件连续 5 次结果。
  - `pr78-t02-summary.txt`：T02 全套首轮及 6 次循环结果摘要（其中一次为通过，未保留通过日志）。
  - `pr78-b1-b5-regression-tests.log`：B1–B5 相关定向回归文件运行结果（仅 1 项 ACL 压力测试失败）。
  - `pr78-check-all-excerpt.log`、`pr78-check-all-run1-excerpt.log`、`pr78-release-checks-local.log`、`gh-ci-summary.log`：门禁与发行核对摘要；日志中的绝对路径与隔离主机临时路径已替换为占位符。

## 复现步骤

将三个固定提交的 codeload 归档解压为工作目录下的 `trees/pr78`、`trees/pr70`、`trees/pr56`，把 `probes/` 放在工作目录同级的 `probes/`（或直接复制到工作目录下）。在工作目录执行：

```text
node probes/probe-lock-pid.mjs trees/pr78
node probes/probe-lock-reclaim-race.mjs trees/pr78
node probes/probe-sidecar-crash.mjs trees/pr78
node probes/probe-contract.mjs trees/pr78
node probes/probe-acl-contention.mjs trees/pr78
node probes/probe-acl-contention.mjs trees/pr70
node probes/probe-fallback-lock.mjs trees/pr78
node probes/probe-pr56-consumer.mjs .
```

确定性探针可在任意支持 Node 的目录重复；ACL 探针需真实 Windows NTFS 主机，且在主机并发负载下更易触发 1200ms ACL 超时。`probe-lock-reclaim-race.mjs` 与 `probe-sidecar-crash.mjs` 使用 `fs-fault.cjs` 仅放大调度窗口，不修改候选源码。

## 脱敏说明

- 输出中不含真实 QQ 账号、会话正文、模型回执或凭据；账号标识均为固定合成输入。
- 证据文件中的 `writer` 为合成 8 位十六进制测试标识；`probe-contract-pr78.log` 使用的合成 writer 已全部改为含字母的十六进制形式，避免被误读为真实号码。
- 测试/门禁摘要中的本机安装路径已替换为 `<LOCAL_PATH>`、`<TEMP>`、`trees/pr78` 等相对占位；`<NUM>` 表示被脱敏工具掩码的非语义数字。
