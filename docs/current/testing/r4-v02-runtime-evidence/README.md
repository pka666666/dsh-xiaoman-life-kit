# R4-V02-RUNTIME 证据目录说明与复现命令

- 固定对象：PR #52 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`；PR #30 `9fead531dc91ac33ab5c649fd54c8309ebe8bd0d`；共同祖先 `c09587029e49a6ba87ed43ce483984eca30e0e14`；对照 #56 `b32aad24f54a49064f06e785b1f38d6da1495c00`。
- 所有探针仅使用合成账号/事件/临时目录，不读取真实账号、私聊、凭据或真实账单；证据已脱敏，不含本机用户路径或原始运行数据。

## 证据分类

| 类型 | 文件 | 说明 |
|---|---|---|
| 合成核心语义 + 缺陷复现 | `probes/probe-core.mjs` → `results/probe-core.json` | 正常结算/未知回执/作用域代次去重精度/compact 形状；残行毒化、`.old` 停摆、时钟越界丢样本、摘要未交叉校验 |
| 真实 Windows 文件系统/并发/故障/权限 | `probes/probe-fs.mjs` → `results/probe-fs.json` | 真实 NTFS 多进程并发、512 KiB 轮转、小预算压力、12 轮强制终止、残尾注入、`.old` 目录/超大、只读文件、Junction、继承 ACL、导出并发快照 |
| 受控 Host 模块证据 | `results/host-projection-probe.txt` | 安装版 `dsh-token-meter 0.3.0-rc.5` 真实投影折叠 + 合成事件 5/5；非实机端到端 |
| 候选门禁 | `results/check-all-52-summary.txt`、`results/verify-patch-apply-52-summary.txt` | 固定候选 Node 22 本地门禁 4/4、448/448、补丁逐字节一致 |
| #56 兼容性模拟 | `results/compat-simulation-summary.json`、`results/compat-sim-tests-summary.txt`、`results/runtime-file-sha256.json` | overlay 层干净应用 + 67/67 + 513/513 + 探针 5/5；未重生成 final-sync 时 verify-patch-apply 差异 2 文件；补丁 hunk 冲突说明 |

## 复现命令

在固定提交的 detached worktree 中运行（隔离 Windows + Node `v22.23.4`；路径占位符按本机调整，不写入报告）：

```bash
# 1) 准备固定对象（只读核对，不修改任何产品分支）
git fetch origin main management/status
git worktree add --detach <wt52> f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec
git worktree add --detach <wt56> b32aad24f54a49064f06e785b1f38d6da1495c00

# 2) 独立核心探针与文件系统探针（合成数据）
node <this-evidence>/probes/probe-core.mjs <wt52> <out-core.json>
node <this-evidence>/probes/probe-fs.mjs <wt52> <out-fs.json>

# 3) 安装版 Host 模块投影探针（只读加载已安装 dsh-token-meter）
node <wt52>/scripts/verify-t02-token-projection-host.mjs <installed-dsh-node_modules>

# 4) 候选门禁与发行补丁校验
cd <wt52>
node scripts/check-all.mjs
node scripts/verify-patch-apply.mjs --local-archives <offline-archives-dir>
node --test test/t02-foreground-ledger.test.mjs test/t02-foreground-metering-gaps.test.mjs \
  test/t02-host-projection-order.test.mjs test/t02-host-usage-resilience.test.mjs \
  test/t02-life-journal-metering.test.mjs test/t02-life-journal-export.test.mjs \
  test/t02-metering-compare.test.mjs test/t02-r4-d02-metering-integrity.test.mjs \
  test/t02-retained-evidence-integrity.test.mjs

# 5) 与 #56 的只读模拟组合（临时 detached 副本，不提交/不推送）
git worktree add --detach <compat56> b32aad24f54a49064f06e785b1f38d6da1495c00
git diff c09587029e49a6ba87ed43ce483984eca30e0e14 f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec \
  -- overlay/dsh-onebot-qq/lib/bridge.js > <tmp>/bridge52.patch
cd <compat56>
git apply --check <tmp>/bridge52.patch && git apply <tmp>/bridge52.patch
cp <wt52>/overlay/dsh-onebot-qq/lib/foreground-usage.js overlay/dsh-onebot-qq/lib/foreground-usage.js
cp <wt52>/test/t02-foreground-ledger.test.mjs test/
cp <wt52>/test/t02-foreground-metering-gaps.test.mjs test/
cp <wt52>/test/t02-host-projection-order.test.mjs test/
cp <wt52>/test/t02-host-usage-resilience.test.mjs test/
cp <wt52>/test/t02-life-journal-metering.test.mjs test/
cp <wt52>/scripts/verify-t02-token-projection-host.mjs scripts/
node --test test/t02-foreground-ledger.test.mjs test/t02-foreground-metering-gaps.test.mjs \
  test/t02-host-projection-order.test.mjs test/t02-host-usage-resilience.test.mjs \
  test/t02-life-journal-metering.test.mjs test/t02-life-journal-export.test.mjs \
  test/t02-metering-compare.test.mjs test/t02-r4-d02-metering-integrity.test.mjs \
  test/t02-retained-evidence-integrity.test.mjs
node scripts/verify-t02-token-projection-host.mjs <installed-dsh-node_modules>
node scripts/check-all.mjs
node scripts/verify-patch-apply.mjs --local-archives <offline-archives-dir>
# 上述最后一条在未重新生成 patches/dsh-onebot-qq-final-sync.patch 时预期失败，
# 差异文件为 dsh-onebot-qq: lib/bridge.js 与 lib/foreground-usage.js（证明补丁必须重生成）。
```

说明：`<offline-archives-dir>` 仅需包含官方向离线包 `dsh-dafeiyu-life@2.8.7.tgz` 与 `dsh-onebot-qq@0.12.1.tgz`；模拟组合副本只是临时验证，不构成实际合流或对 #56 的修改。
