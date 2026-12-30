# R4-V06-R2 独立复验结论（备份恢复返工候选）

- 日期：2026-12-30
- 任务：R4-V06-R2 独立复验备份恢复返工候选
- 仓库：`pka666666/dsh-xiaoman-life-kit`
- 被验候选：PR #42，固定 SHA `94ceea8484a89f03cb94ebca728b26df61e1e5ad`（tree `8e79891459501bd666400db8d6288440dcb9dac3`，parent `bdfd9beab61c81712c2b6e7d754a4d4b4fd8867d`，PR base `3b5b6b55d97a9341cb021d7d66b38d3c030a3f69`）
- 对照候选：旧候选/PR #42 base `3b5b6b55d97a9341cb021d7d66b38d3c030a3f69`；旧基线 `0f4853bf9f7ce2001dd99f496f145f3d6c8024fc`
- 参考设计：`docs/current/design/小满-02-整体任务与验收.md` T08/T13、`docs/current/design/小满-01`/`小满-04` 中记忆删除、恢复与状态所有权要求
- 结论：**不通过（退回修复）**。候选已修复 PR #40 报告中的 F4/F6/F7 及锁 token/继任锁/半写清理、提交阶段 EPERM 有界重试等大部分回归，但独立构造的 2 类新增反例仍命中本次复验重点“已删除记忆不得因恢复而复活”和“损坏输入”，因此不接受为可放行，T08/T13 整体不放行。

## 1. 约束声明

- 未修改候选分支、候选 PR 或 `management/status` 分支；未与 C08/A04 合流。
- 未放行 T08/T13 整体；本报告仅记录本次独立复验结论与证据。
- 旧偶发失败（Windows `EPERM`）的底层根因仍未证实；有界重试与 `hashFile` 等 close 处理只验证了可观测行为，**不得宣告旧偶发失败已经彻底解决**。
- 全部功能/锁/重试/压力探针均在隔离 Windows 真实文件系统（NTFS 临时目录）中运行；`check-all` 中有一项与候选无关的 Windows 符号链接权限环境失败，已如实登记（见 §5）。

## 2. 环境与固定 SHA 证据

- 平台：Windows 10.0.19045，PowerShell 7，`git version 2.61.0.windows.1`，Node.js `v24.22.3`
- 隔离 stage 由 `scripts/staging/prepare_stage.py` 从固定上游包重建，发布补丁逐字节 LF 归一校验通过：
  - `dsh-dafeiyu-life@2.8.7`：sha256 `c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`
  - `dsh-onebot-qq@0.12.1`：sha256 `6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`
- 候选关键文件在固定提交工作树与 stage 中 sha256 一致（逐字节相同）：
  - `overlay/dsh-dafeiyu-life/lib/identity-memory-restore.mjs`：`6b5e1b53fb6145c6fd915bb3cb868162474de8967862d48244bb11661de46caf`
  - `overlay/dsh-dafeiyu-life/lib/memory-files-backup.mjs`：`40efc85bd8281d833d5c3002e46e4d235b860f078bec35b55c975fbce6903e08`
  - `overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs`：`91dff6d2723cb7c42f823a922767b5f8ca2a2d09275d46f45c3f7990d135eade`
  - `overlay/dsh-dafeiyu-life/lib/data-backup.mjs`：`a13d491fc54d2b177132f6dad539de4cf973d342eeccdef2aba5060607e2cb18`
  - `overlay/dsh-dafeiyu-life/lib/identity-memory-store.mjs`：`baea5527511ad8f432a16f9b6e0baa587af9708c0bcddf7e4a10bec402e349f3`
- GitHub API 记录：PR #42 state=open、mergeable_state=clean、head=`94ceea...`、base=`3b5b6b...`；该 SHA 的 check-run `check-all (windows-latest)` conclusion=success（run `52769…782` attempt 1）；快照见 `logs/sha-evidence-cand.json`。
- 记录固定 SHA 的代码差异（`3b5b6b55..94ceea84`）仅涉及：`docs/PROJECT_PROGRESS.md`、`docs/R4_D06_R2_REPAIR_REPORT_20261230.md`、`docs/S06_BACKUP_RECOVERY_20261230.md`、`overlay/dsh-dafeiyu-life/lib/{identity-memory-restore,long-term-memory,memory-files-backup}.mjs`、`patches/dsh-dafeiyu-life-final-sync.patch`、`scripts/verify-recovery.mjs`、`test/{memory-backup,memory-kernel-characterization,s06-memory-restore}.test.mjs`。`scripts/privacy-scan.mjs` blob 未变（blob `cd94bb31742883e91f98471259fb67ce9ed6d818`）。

## 3. 结果汇总

### 3.1 PR #40 原探针回归（独立重跑）

| 探针 | 新候选 94ceea84 | 旧候选 3b5b6b55 | 旧基线 0f4853bf |
|---|---:|---:|---:|
| `r4-v06-functional.mjs` | 8/8 通过 | 5/8（F4/F6/F7 失败） | 2/8 |
| `r4-v06-backup.mjs` | 8/8 通过 | 7/8（B7 失败） | 3/8 |

### 3.2 新增独立探针（本报告证据 `probes/` + `logs/`）

| 探针 | 新候选 94ceea84 | 旧候选 3b5b6b55 | 旧基线 0f4853bf |
|---|---:|---:|---:|
| `r4-v06-r2-functional.mjs` | 11/15（4 项失败 = 2 类根因） | 6/15 | 4/15 |
| `r4-v06-r2-lock.mjs` | **8/8 通过** | 4/8 | 3/8（旧基线无导出接口，不具可比性） |
| `r4-v06-r2-retry.mjs` | **8/8 通过** | 4/8 | 2/8 |
| `r4-v06-r2-stress.mjs`（1000 次同秒） | **1000/1000，manifest/hash 全一致，12404ms** | 1000/1000，12406ms | 未跑 |
| `r4-v06-r2-concurrency.mjs`（受控 3 进程） | **1 成功 + 2 busy** | 1 成功 + 2 busy | 未跑 |
| 候选自带 `scripts/verify-recovery.mjs` | 11 PASS / 1 FAIL（连续 4 次均同点失败，属测试时序缺陷，见 §5） | — | — |

### 3.3 已验证修复（相对旧候选）

- 普通恢复、冷回退、公开 `restoreBackup` 入口：带 ID 墓碑按 ID 命中，同文不同 ID 的合法记忆保留（含备份侧删除账本场景，F-R2-02/09）；同 ID 不同文本仍按 ID 删除（F-R2-01）；旧格式无 ID 墓碑按规范化文本兼容（F-R2-03）；双方删除账本按 ID 去重并保留当前墓碑（F-R2-04）；facade 返回摘要保留输入 `createdAt` 且数量正确（F-R2-09）；facade 当前文件损坏时 fail closed（旧候选会覆盖损坏文件，F-R2-10），输入行非法时拒绝（F-R2-11）。
- 锁：token 零写/半写失败均回收自己创建的锁并允许重试；token 写入短写不抛错时仍清理半写锁（旧候选遗留锁，L-R2-08）；直接 `releaseMemoryBackupLock` 覆盖匹配 token、继任 token、foreign 空锁、own 空/半写锁、inode 已替换的半写继任锁、空 token；失败清理不删除继任完整锁；也不删除已替换为新 inode 的继任半写锁（L-R2-01..05）；foreign 新鲜空/半写锁保持 busy 不被删，7 小时陈旧锁可回收（L-R2-06）；同进程并发 8 路仅 1 个成功（L-R2-07），受控 3 进程栅栏+16MiB 载荷实测 1 成功 2 busy。
- 提交重命名：EPERM×2→成功、EBUSY/EACCES→成功均在有界重试内提交且 manifest/内容哈希校验通过（R-R2-01/02）；持续 EPERM 恰好 6 次、耗时约 339ms、phase=commit/errorCode=EPERM、正式目录/锁/staging 全清理（R-R2-03）；ENOSPC 不重试立即失败（R-R2-04）；首次失败时已存在合法备份目标不重试不覆盖（R-R2-05）；重试等待期间目标目录被并发创建，真实 Windows `renameSync` 失败且目标 sentinel/manifest 完好、未混入 staging 文件（R-R2-06）；同秒第二次备份保留第一份字节不变并使用 `-2` 后缀（R-R2-07）；空文件+512KiB 文件连续 20 次 manifest/hash 一致（R-R2-08）；1000 次同秒压力名称严格 `stamp`..`stamp-1000`、1000 份 manifest/hash 全一致、无锁/staging 残留。

## 4. 阻塞发现（必须修复后再验）

### B-R2-1 已删除记忆仍可经恢复复活（冷回退、以及当前身份文件缺失时的普通恢复）

**场景**：备份自身的 `deleted` 删除账本包含某条记录 ID，而同一份备份的 `memories` 仍含该 ID（schema 合法；`validateIdentityBackupContent` 只校验数组/版本/自记录行，不校验 memories 与 deleted 互斥；`createLifeMemoryBackup` 对满足现有校验的活体文件会原样产出此类备份）。

1. **冷回退**（F-R2-06）：活体 `deleted` 为空时，`protectMemoryRollbackFiles` 在 `data-backup.mjs:976` 的 `if(live.deleted.length)` 直接跳过合并，返回的 identity 中 `memories` 含 `mem-x` 且 `deleted` 也含 `mem-x`（`resurrected:true`）。同一输入走普通恢复时 `mem-x` 会被删除。
2. **普通恢复且当前身份文件缺失**（F-R2-07）：`restoreLifeMemoryBackup` 在 `data-backup.mjs:889` 用 `existsSync(path)` 决定是否调用 `restoreIdentityWithCurrentDeletions`；当前 `dafeiyu.json` 不存在时直接写入备份原文，`mem-y` 同时在 `memories` 与 `deleted`，删除决定未被重放（`resurrected:true`）。

**影响**：违反 T08“删除后恢复不能使旧内容复活”和“恢复备份时重放删除决定”；同一份输入在不同恢复入口结果不一致（普通恢复有当前文件时删除、缺失时保留；冷回退 live 删除账本空时保留、非空时删除；facade 始终删除）。旧候选与基线同样存在，但属于本次复验重点，不能放行。

**建议**：恢复路径始终对 `incoming` 执行 `mergeIdentityMemoryDeletionTombstones`（当前为空时也按备份自身删除账本过滤 memories），或在 staging 前严格校验并拒绝 memories 与 deleted 存在同 ID 的损坏快照。

### B-R2-2 损坏输入 fail-open：非法记忆行被普通恢复/冷回退写入活体，与 facade 行为不一致

**场景**（F-R2-14/15）：备份 identity 行包含 `{id:'bad-empty', text:'  '}`、`{id:'bad-missing'}`、`null` 等畸形条目；`inspectLifeMemoryBackup` 与普通恢复/冷回退使用的 `validateIdentityBackupContent`（`data-backup.mjs:242-249`）未校验行内 `text` 等字段，均不拒绝：
- 普通恢复：`restoreLifeMemoryBackup` 不抛错，将 `bad-empty`/`bad-missing` 写入活体 `dafeiyu.json`（`null` 被合并过滤）；普通恢复后活体状态含无效行。
- 冷回退：`protectMemoryRollbackFiles` 在 live 有删除账本时保留 `bad-empty`/`bad-missing`，在 live 删除账本为空时还会保留 `null` 行。
- 同一畸形行输入交给公开 `facade.restoreBackup` 会被 `validateIdentityMemoryBackup` 拒绝（F-R2-11 通过），说明严格行级 schema 已存在但普通/冷回退路径没有使用。

**影响**：损坏备份会把无效记录写入活体身份记忆文件，后续读取/再次备份/恢复可能继续失败或产生不一致；命中本次复验重点“损坏输入”。旧候选与基线同样存在。

**建议**：普通恢复 staging 前与冷回退返回前统一复用 `validateIdentityMemoryBackup`（或同等行级严格校验），对畸形行直接 fail closed，保持三条恢复路径一致。

## 5. 其他观察与未闭合项

- **候选 `scripts/verify-recovery.mjs` 的多进程互斥用例存在时序缺陷**：`verify-recovery.mjs:113-137` 以两个极小文件、无启动栅栏直接 spawn 3 个 CLI，在本机连续 4 次均为 2 个成功（`stamp` 与 `stamp-2`）+1 个 busy（`Expected 1 success + 2 busy, got 0:... | 0:... | 3:`），不能稳定证明互斥。独立受控探针 `r4-v06-r2-concurrency.mjs` 用 ready/barrier 文件同步 3 个已加载模块的子进程并配 16MiB 源文件，实测严格 1 成功 2 busy、仅 1 个备份目录且 manifest 正常，说明产品锁互斥本身正常，但候选自带验证脚本需要加同步栅栏/放大载荷。其余异步检查已核对：`verify-recovery.mjs` 中 10 处 `checkAsync` 调用全部带 `await`，无漏 await。
- **`check-all.mjs` 本机结果**：语法检查（181 文件）、发行补丁覆盖检查、隐私扫描（247 文本文件 0 命中）、设计基线锁定检查全部通过；离线测试 395/396 通过（含全部 S06 新增测试），唯一失败为无关的 `test/qq-arch-upgrade.test.mjs` 群表情图库用例调用 `fs.symlink` 遭遇本机 Windows 权限 `EBADF`，属环境缺证，已在日志如实保留，不计为候选缺陷。
- **发行一致性**：`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned>` 退出码 0；`dsh-dafeiyu-life@2.8.7` 55 个文件、`dsh-onebot-qq@0.12.1` 36 个文件逐字节 LF 归一一致；`[ast-regressions] {"forbidden":[],"expandedCycles":[]}`；协议/记忆运行时探针通过。`scripts/privacy-scan.mjs` 未改动。
- **旧偶发 EPERM 根因**：仍未证实。本次仅验证了 `commitBackupDirectory` 在注入 EPERM/EBUSY/EACCES 时 6 次有界重试、不覆盖已有目标、失败清理，以及 1000 次同秒真实文件系统压力在当前主机无失败；这不能证明原始 CI 偶发 EPERM 的底层原因已消除。

## 6. 证据清单

- `probes/r4-v06-r2-functional.mjs`：普通恢复/冷回退/facade、同文不同 ID、旧格式、损坏输入、新增反例。
- `probes/r4-v06-r2-lock.mjs`：token 零写/半写/短写、空锁、继任锁、文件身份、同进程并发。
- `probes/r4-v06-r2-retry.mjs`：Windows EPERM/EBUSY/EACCES 有界重试、已存在/竞态目标保护、同秒命名、hash close。
- `probes/r4-v06-r2-stress.mjs`：1000 次同秒压力与全量 manifest/hash 校验。
- `probes/r4-v06-r2-concurrency.mjs` + `probes/child-backup.mjs`：受控 3 进程锁互斥。
- `logs/r4-v06-r2-*-stage-{cand,old,base}.log`、`logs/pr40-*.log`：三版本对照原始结果（已脱敏本机用户目录路径）。
- `logs/verify-recovery-cand-run{1,2,3}.log`、`logs/check-all-cand.log`、`logs/verify-patch-apply-ast-cand.log`、`logs/sha-evidence-cand.json`。
