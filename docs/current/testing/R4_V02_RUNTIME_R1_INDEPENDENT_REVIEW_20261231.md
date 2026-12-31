# R4-V02-RUNTIME-R1 运行时计量独立验收报告

- **任务编号**：R4-V02-RUNTIME-R1（运行时计量独立验收）
- **会话名称**：R4-V02-RUNTIME-R1｜运行时计量独立验收
- **固定对象**：
  - 待验收 PR #64 HEAD：`1b6cd91c698c05f4529d3bd5ff05417b1474bc7e`
  - 开发基线 PR #52：`f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`
  - 上一轮独立验收报告：`ccbb6d2d1843105b00305fc0f75ccd27b78374e2`（分支 `acceptance/r4-v02-runtime-evidence-20261231`）
  - 只读兼容性对照 PR #56：`b32aad24f54a49064f06e785b1f38d6da1495c00`（仅只读评估，未合并）
  - #64/#56 共同祖先：`c09587029e49a6ba87ed43ce483984eca30e0e14`
- **规则与基线**：最新 `main` `bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f` 的 `AGENTS.md`、`docs/current/management/开发须知.md`；`management/status` `7588abaa843364a94373e08f769a3441455fa831` 的 R4-V02-RUNTIME-R1 任务卡；锁定设计 01/02/04 册与 `docs/SECURITY.md` §6；T02 运行时计量所有权归 `overlay/dsh-onebot-qq/lib/foreground-usage.js`（writer/reader/summary），离线消费链为 `scripts/t02-qq-foreground-export.mjs`、`t02-metering-compare.mjs`、`t02-retained-snapshot.mjs` 等。
- **交付边界**：本报告与证据位于 `acceptance/r4-v02-runtime-r1-evidence-20261231` 分支，仅新增报告与脱敏证据；未修改任何产品代码/分支、未合并 PR、未开发 T07、未修改 `management/status` 或锁定设计。

## 0. 结论摘要

**总判定：不通过（FAIL）。固定 HEAD `1b6cd91c698c05f4529d3bd5ff05417b1474bc7e` 不应合流，不进入 T02/T07 放行；需修复后重新提交独立复验。**

- **Windows 定向 74 项 T02 测试：73/74 通过，1 项并发测试失败**（`expected 120, actual 118`）；单独重复该测试文件 5 次，均为 6 pass / 1 fail。
- **Windows 全量门禁：453/455 通过，2 项失败**（T02 并发失败；既有 `qq-arch-upgrade.test.mjs` 符号链接创建 EBADF 属当前非提升 token/未开 Developer Mode 的环境限制，基线 PR #52 同样失败，不是 #64 回归）。
- **固定 SHA 的 GitHub Windows CI 为红**：run `52973013927` / job `164013343625`，`check-all (windows-latest)` failure，失败 2 项：T02 并发 `119 !== 120`、Windows ACL 测试 `only the owner full-control ACE remains` 实际 3 !== 1。CI 因 `check-all` 失败未执行后续补丁/AST 步骤。
- **阻断/高风险缺陷**：

| ID | 级别/判定 | 缺陷 | 关键证据 |
|---|---|---|---|
| B1 | P1 阻断 | **并发锁竞态导致静默漏记**：4/8 进程写入出现 115–117/120、1165/1200、448–449/480，0 坏行、0 重复，但样本静默缺失；基线 #52 同场景 1200/1200，属 #64 锁层引入回归 | `concurrency.json`、`concurrency-run1.json`、`probe-fs-pr64.txt`、Windows CI |
| B2 | P1 阻断 | **异常锁路径使业务无限挂死**：锁文件路径为目录时 `turn/end` 无限循环，被 3 秒超时强杀（`ETIMEDOUT`），原因是 EEXIST→stale→`unlinkSync` 抛错被吞→`continue` 跳过 deadline 检查 | `lock-hang.json` |
| B3 | 阻断 | **Windows ACL owner-only 不成立且 CI 红**：既有显式 Everyone 目录/文件 ACE 未被移除；`lockDir` 未收紧仍继承 7 个 ACE；`whoami`/`icacls` 失败静默降级；icacls 超时使首次持久化阻塞 3064ms、whoami 超时阻塞 2008ms。ACL 只能作为 best-effort，不能当作安全证明 | `windows-acl.json`、CI ACL 失败日志 |
| B4 | 阻断 | **quarantine 无界累积且不进入导出元数据**：5 次轮转产生 5 个 quarantine 共 10,490,760 B（约 10 MiB），无清理/上限；导出仅返回 `kind/schema/evidence/coverageBoundary/note/rows`，无 quarantine/gap 元数据；2.1 MB 超大 current 被静默移出保留窗口 | `fs-independent.json` |
| B5 | 阻断 | **不安全账本目录摘要/导出不一致**：账本目录为 junction 或普通文件时，`retainedSummary` 返回 `samples=0, damaged=0` 的“空健康”摘要，而导出拒绝“账本目录不是普通目录” | `fs-independent.json`、`lifecycle.json` |

- **仍需关注的风险**：`retainedRows` 原样返回未白名单化的额外字段（合成 `TOPSECRET` 字段可被读取）；同卷硬链接 current 可使计量写入外部目标文件；迟到旧 scope 事件会把新作用域活动回合结算为 `scope-changed` 并忽略新回合 `turn/end`（既有逻辑，非 #64 新增）；`accountTag` 是确定性 64-bit 伪名而非不可逆匿名；`scanGaps` 无法发现窗口最后一条样本丢失；真实 profile ACL 与断电持久性未知；真实 Host/QQ 端到端未验证；**真实运行成本未验证**。
- **上一轮反例复跑**：原 `probe-core.mjs` 4 项语义检查 PASS，4 个旧缺陷（残尾毒化、`.old` 停摆、时钟越界丢样本、摘要未交叉校验）在字段结果中已修复；原 `probe-fs.mjs` 在 #64 的 S2 并发断言中止（复跑 `1167 !== 1200`，此前一次 `1176 !== 1200`），在基线 #52 可完成 S2（无轮转并发 1200/1200）。
- **发行/AST**：Linux VM 辅助复跑 `verify-patch-apply.mjs` 与 `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs` 均通过（54/36 文件逐字节 LF 归一一致、AST fixtures PASS、无架构回归）；但固定 SHA 的 Windows CI 因上述失败为红，不能视为发行门禁通过。
- **与 PR #56 兼容性**：未实际合流；临时只读 merge 模拟出现 3 个文本冲突文件（2 个文档 + `patches/dsh-onebot-qq-final-sync.patch` 19 个冲突块）。#56 的 overlay `foreground-usage.js` 仍等于共同祖先旧版本， overlay `bridge.js` 两条分支改动可自动合并但语义耦合；补丁必须基于合并后 overlay 重新生成并重验 #56 架构门禁，不能机械取任一侧。
- **明确声明**：本轮未读取任何真实账号、聊天、账单、费率或生产 profile；费用始终未知（`price-and-route-unverified` / `unknown-not-estimated`）；**不得宣称真实运行成本已得到验证**。

## 1. 验收范围、对象与状态所有权

### 1.1 固定提交与变更范围

- PR #64 相对基线 PR #52 仅 1 个提交（`1b6cd91` 父提交 `f74bc6c`），共变更 5 个文件、+1019/−103：
  1. `overlay/dsh-onebot-qq/lib/foreground-usage.js`（锁、残尾修复、隔离、ACL、读取校验与摘要）；
  2. `patches/dsh-onebot-qq-final-sync.patch`（上述 overlay 对应补丁段）；
  3. `test/t02-foreground-ledger-recovery.test.mjs`（新增 318 行恢复/并发/ACL 测试）；
  4. `test/t02-foreground-metering-gaps.test.mjs`（2 行标题修正）；
  5. `docs/testing/R4_D02_RUNTIME_R1_20261231.md`（开发说明）。
- 本轮同时按任务卡核对基线 #52、上一轮报告 `ccbb6d2`、锁定设计 01/02/04 与 PR #56 只读兼容性；未改动任何产品分支或 PR 分支。

### 1.2 状态写入/读取所有权

| 状态 | 所有者/写入者 | 读取者 | 本轮实测约束 |
|---|---|---|---|
| 内存 `#active/#latest/#rows` | 每 `ForegroundUsageMeter` 实例；512 行窗口 | 同实例 `summary/snapshot` | 观测/结算正常，不因账本失败中断业务；失败时内存仍保留样本 |
| `<dshHome>/data/qq-foreground-usage/<tag>.jsonl[.old]` | 计量实例（随机 8-hex writer） | 同实例 `retainedRows/Summary`、离线导出 | 两文件有界预算窗口；失败/损坏时摘要 damaged/totals null；quarantine 未限额 |
| `<dshHome>/data/qq-foreground-usage-locks/<tag>.lock` | 计量实例锁（`O_EXCL`） | 同实例竞争检测 | #64 新增目录；**未被 `#tightenAcl` 收紧**；#56 架构清单未登记该状态与 quarantine |
| `qq-foreground-usage/*.quarantine-*` | `#quarantine` rename 保留的异常目标 | 无清理器；摘要计数 `quarantinedFiles` | 无上限累积；导出不携带 quarantine/gap 字段；可能包含 junction/link 项 |
| 离线导出/对照输出 | `scripts/t02-*.mjs`（与 #56 逐字节一致） | 人工/主控 | 不写产品状态；保留字段白名单；费用恒为未知 |

## 2. 测试、门禁、发行与上一轮反例复跑

### 2.1 测试与 Windows CI 结果

| 检查 | 环境/命令 | 结果 | 证据 |
|---|---|---|---|
| 74 项 T02 定向测试 | Windows 10.0.26100，Node v22.23.2，`node --test test/t02-*.test.mjs` | **73 pass / 1 fail**：`t02-foreground-ledger-recovery.test.mjs` 并发测试 `expected 120, actual 118`；单独重复该文件 5 次均 6 pass / 1 fail | `results/t02-74-pr64.txt` |
| Windows 全量门禁 | `node scripts/check-all.mjs` | **453/455**，失败 2：T02 并发（118 !== 120） + 既有 `qq-arch-upgrade.test.mjs` 符号链接创建 EBADF（基线 #52 同测试同样 17/18 EBADF，环境限制，非 #64 回归）；语法/补丁覆盖/隐私扫描/设计锁定均 PASS | `results/check-all-pr64.txt` |
| 固定 SHA Windows CI | GitHub Actions run `52973013927` / job `164013343625`，`windows-latest` Node 24 | **failure**，fail 2：T02 并发 `119 !== 120`；ACL 测试 `only the owner full-control ACE remains` actual 3 !== 1；后续补丁/AST 步骤未执行 | `results/ci-pr64-job164013343625.log` |
| Linux VM 定向测试（辅助） | Linux Node v22.24.0，`node --test test/t02-*.test.mjs` | 73 pass / 0 fail / 1 skip（Windows ACL skip）；但同环境全量门禁中并发测试仍出现 `119 !== 120`，说明竞态跨平台可复现 | `results/vm-release-verification.json` |
| Linux VM 全量门禁（辅助） | `node scripts/check-all.mjs` | 451 pass / 3 fail / 1 skip：T02 并发 + 2 个非目标 Linux 路径语义测试（Windows CI 未出现）；不能替代 Windows 验收 | `results/vm-release-verification.json` |
| 发行补丁一致性 | Linux VM `node scripts/verify-patch-apply.mjs` | exit 0：`dsh-dafeiyu-life@2.8.7` 54 文件逐字节 LF 归一一致；`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；`architecture-boundaries: []` | `results/vm-release-verification.json` |
| AST 审计 | `node scripts/ast-audit/verify.mjs`；`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs` | fixtures PASS；exit 0；AST inventory 440 nodes / 1107 edges / 0 unresolved / 2 cycles；`ast-regressions: forbidden [] expandedCycles []`；`architecture-boundaries: []` | `results/vm-release-verification.json` |

说明：Linux VM 仅作跨平台/补丁/AST 辅助核对，产品目标平台为 Windows；固定 SHA 的 Windows CI 已红，因此发行门禁整体不通过。

### 2.2 上一轮原始反例复跑

| 反例 | #64 固定 HEAD 实测 | 判定 |
|---|---|---|
| `probe-fs.mjs`（上一轮原始文件系统/并发探针） | S2 无轮转 4×300 并发断言中止：复跑 `1167 !== 1200`（此前一次 `1176 !== 1200`），未生成 JSON；基线 #52 运行同一脚本通过 S2（1200/1200）并输出 5 场景/4 findings | **并发回归，#64 锁层引入阻断缺陷** |
| `probe-core.mjs` 4 项语义检查（正常结算、未知回执、作用域/重复精度、compact usage） | 4 项全部 PASS；正常结算 total 17、费用 `costStatus: unknown-not-estimated`；未知回执合计 null；重复冲突 total null；compact total 5 / flat total 7 | 通过 |
| 旧缺陷 1：残尾毒化 | 截断最后一行 20 B 后导出失败可见；下一次追加截断残尾并写入新行，`afterNextAppendSummary.samples=1/observed=1`、导出成功、新进程 summary 1、文件有效行 1（非永久毒化）；新探针另测得 `gaps.missing=1`、`damaged 0` | 已修复（丢失样本以后续样本缺口可见） |
| 旧缺陷 2：`.old` 目录停摆 | 运行后 `oldIsDirectory=false`（被 quarantine），`retainedSummarySamples=2/observed=2`，不再停摆或隐藏有效行 | 已修复（但引入 quarantine 问题 B4） |
| 旧缺陷 3：时钟越界丢样本 | 时钟返回 1e20：`threw=false`，`memoryRows=1`，`retainedRows=0`（保留内存、跳过非法落盘，无记录文件） | 已修复 |
| 旧缺陷 4：摘要未交叉校验 | 篡改 `totalTokens=999`（分量和 17）：`retainedSummary.totals` 全为 null（fail-closed），导出拒绝“计量结构非法” | 已修复 |

> 注：`results/probe-core-pr64.json` 是上一轮原始脚本原样输出，字段名/`note` 文案未更新（例如 `crashTailPoison`/`oldTargetStall` 标签仍带旧描述）；以上判定依据实际字段值与代码行为，而非旧标签。

## 3. 计量事件生命周期、重复/遗漏、未知与零区分

| 检查 | 实测结果 | 判定 |
|---|---|---|
| 正常结算 | 1 行 `observed-delta`，usage 17 `{uncached:5, output:8, cacheRead:3, cacheWrite:1, total:17}`，`cost:null`，`costStatus:'price-and-route-unverified'`，行字段不含聊天正文；摘要同值 | 通过 |
| 未知 vs 零消耗 | 缺失回执 `usage-not-reported`、无投影 `projection-unavailable-or-reset`、正回执但 delta 0 → `projection-incomplete`，均 `usage:null`；零回执+零 delta → `observed-delta`，5 个 usage 字段全为 0（已知零）；导出保留 `totalTokens: 0` 与 `null` 区分，observed 1 / unknown 1 合计 totalTokens 0 | 通过 |
| 重复计量 | 重复 seq / 重复 turn/end 重放不新增行；同 writer 同 sample 不同值在对照工具判冲突、合计 null；不同 writer 各自保留 | 通过 |
| 中断/代次 | 回合中重开→`interrupted`/unknown；`forget`→`interrupted`；generation=0 拒绝且不新增行；有限超范围时钟 1e20 保留内存 1 条、不落盘 | 通过 |
| 回执形状 | compact stream 与扁平 stream usage 均识别为 observed（total 10 / 7） | 通过 |
| 迟到旧 scope（既有逻辑） | A 回合开始后切 B 并开始 B 回合，迟到旧 A scope 事件把活动 B 回合结算为 `scope-changed`/unknown，随后 B `turn/end` 被忽略，B 无 observed 行 | **既有生命周期缺陷（非 #64 新增）**：无代次/seq fencing；保留为残余风险 |
| 校验矩阵（27 个变异） | summary 与 export 对绝大多数变异接受/拒绝一致；额外顶层/usage 字段双方接受但 export strips；缺 `at/cost/costStatus` 双方接受；total mismatch、负数/溢出、非法 duration/status/outcome/tag/writer/generation/sample 双方拒绝并使 totals null | 大体一致；但额外字段经 `retainedRows` 原样泄露（见 §7），不安全目录/隔离元数据不一致（见 §8） |

## 4. 持久化恢复、故障注入与文件系统边界

| 场景 | 实测结果 | 判定 |
|---|---|---|
| 截断尾部（第 2 行截 20 B） | 修复前 summary samples=1、damagedLines=1、tornTail=true、totals null、导出拒绝“第 2 行解析失败”；下次追加修复残尾并写新样本：samples=2（样本 1 与新样本）、gaps.missing=1、damaged=0、totals=34、导出 rows=2；重启后 samples=3 | 通过（残尾自愈、缺口语义可见） |
| 完整行无末尾换行 | 修复前 samples=1/damaged=0/导出 1 行；下次追加补换行并成功写入第 2 行，samples=2/gaps=0，文件以换行结尾 | 通过 |
| 中间损坏行 | 保留损坏行不自动丢弃；damagedLines=1、totals null、导出拒绝；继续追加仍保持 fail-closed | 通过（不静默吞坏数据） |
| 无效 UTF-8 文件 | damagedLines=1、totals null、导出拒绝“无效 UTF-8” | 通过 |
| 超大 current（2,098,457 B 多行有效 JSON） | 修复前 damagedFiles=1、totals null、导出拒绝“超过读取上限”；下次持久化将整个 current 移入 quarantine 并新建 current：summary samples=1/damaged=0/totals=17/quarantinedFiles=1/gaps=0；导出 rows=1 且无 quarantine 元数据 | **阻断 B4**：旧数据被静默移出保留窗口，仅剩通用边界提示 |
| quarantine 累积 | 预算 300 B，连续 5 次在 `.old` 放入 2.1 MB 文件触发轮转：5 个 quarantine 合计 10,490,760 B，无清理/上限；summary quarantinedFiles=5/gaps=4；导出 rows=2 成功且无隔离提示 | **阻断 B4** |
| 恶意账号/写入者路径 | 6 个账号输入（`..\..\escape`、`C:\...`、`a/b/c`、2000 字符、NUL、`ACCOUNT_SECRET_9f3a`）只生成 6 个 `<16hex>.jsonl`，outsideEntries=0；非法 writer `../../evil` 被替换为合法 8hex | 通过（无路径逃逸） |
| ledger 目录 junction | 内存 1 条、外部目录 0 写入；摘要 samples=0/damaged=0/totals null；导出拒绝“账本目录不是普通目录” | 写入隔离通过；**摘要/导出不一致 B5** |
| lock 目录 junction | 内存 1 条、外部 0 写入、账本目录空；导出报“没有可导出的保留计量记录” | 无越界写入；摘要仍无“不安全目录”标记（与 B5 同类） |
| `.old` / current junction | 被 rename 到 quarantine（ledger 内留下 isLink=true 的 junction 项），外部 0 写入，新 current 正常写 | 不越界；但 quarantine 清理必须不跟随链接（残余风险） |
| current 硬链接到外部文件 | 计量直接 append 进入外部目标文件（目标 394 B 且含 ledger 行）；同卷写权限即可构造 | **残余风险 R2**：硬链接未被拒绝，可能造成跨路径追加 |
| fresh 存活 PID 锁 | turn 阻塞约 275 ms，内存 1 条、不落盘、锁保留 | 符合超时跳过写入语义（但阻塞事件循环约 250 ms） |
| aged >30s 存活 PID 锁 | 5 ms 内被“偷锁”并成功写入，原存活持有者锁被删除 | **P1 风险**：30s 年龄抢占存活锁，长临界区可并发 |
| fresh 死 PID 锁 | 30 ms 恢复，锁被清理，追加成功 | 通过（死 PID 恢复） |
| 锁文件路径为目录 | 子进程 turn/end 无限循环挂死，3 秒超时强杀，`status:null, signal:SIGTERM, errorCode:ETIMEDOUT`；普通 turn/只读锁/死 PID 锁正常 | **阻断 B2** |
| 轮转预算 | budget=2000 B 写 15 轮保留 2 文件 1930/1926 B（均 ≤2000）、samples=10、gaps=5；budget=128 B 时两文件各 385 B（单行物理超预算，符合注释“单行可容纳时严格不超预算”） | 有界窗口符合说明；预算极小条件需文档明确 |

## 5. 并发、锁竞态根因与业务可用性

### 5.1 并发独立探针结果（Windows NTFS，真实多进程）

| 场景（预算 512 KiB，除注明外） | 期望 | run1 保留/缺失/gaps | run2 保留/缺失/gaps | 坏行/重复 | 备注 |
|---|---:|---:|---:|---:|---|
| 4 writers × 30 turns | 120 | 117 / 3 / 3 | 115 / 5 / 5 | 0 / 0 | 0 坏行但静默漏记 |
| 4 writers × 300 turns | 1200 | 1165 / 35 / 35 | 1165 / 35 / 35 | 0 / 0 | 与上一轮 probe-fs 回归一致 |
| 8 writers × 60 turns | 480 | 448 / 32 / **31** | 449 / 31 / 31 | 0 / 0 | run1 最后一条丢失在 gaps 中不可见 |
| 4 writers × 60 turns（budget 1600 B） | 240 | run2：6 / 234 / gaps 54 | — | 0 / 0 | 轮转正常（current 304 B、old 1520 B ≤1600），但保留窗口仅 6 行 |

所有场景 worker exit code 均为 0，无 stderr；`turn/end` 耗时最大 76–130 ms（仅 1 次达到 250 ms，`ge250=0`，另一次 run 250 ms 记 `ge250=1`）；`invalidJsonLines=0`、`duplicateSamples=0`、导出可读且行数与保留数一致。结论：**不是交错损坏，而是锁失效导致的静默覆盖/丢样本**，且丢失样本与“有界窗口淘汰”在导出结果中难以区分。

### 5.2 代码路径与根因

1. **`lockIsStale(file)` 在 `lstatSync(file,{throwIfNoEntry:false})` 无结果时返回 `true`**。`#acquireLock` 在 `openSync` 返回 `EEXIST` 后调用 `lockIsStale`；若此刻持有者恰好释放并删除锁文件，等待者看到“锁不存在”被判 stale，随后执行 `unlinkSync(lockFile)`，可能删掉另一进程刚创建的新锁；之后两者都 `openSync` 成功（或在短暂竞争后同时进入），在 `#persist` 中以 `O_RDWR` 按当前 size 写同一位置，导致覆盖丢样本而 JSON 行仍合法（与 0 坏行、0 重复、缺样本的实测一致）。
2. **`lockIsStale` 对 `age > 30s` 直接返回 stale，不校验 PID 是否存活**；实测 aged>30s 存活 PID 锁被 5 ms 内偷走并写入，长临界区可并发进入。
3. **EEXIST + stale 分支 `unlinkSync` 抛错被 `catch{}` 吞掉后直接 `continue`，绕过本循环末尾的 `Date.now()>=deadline` 检查**；当锁路径是目录时 `lockIsStale` 返回 true（非普通文件），`unlinkSync(目录)` 永远失败并被吞，形成无限忙循环，阻塞 `turn/end` 与业务事件循环（B2）。
4. 锁目录由 `#lockFileFor` 创建但**未调用 `#tightenAcl`**；Windows 实测 lockDir 保留 7 个继承 ACE（5 Full + 2 Modify），与账本目录的收紧状态不一致。
5. `#releaseLock` 仅检查锁文件内容 PID 是否等于自身，不能防止被抢锁后原持有者覆盖新持有者；需要原子锁所有权/fencing/有效期续租设计，而不是“mtime+30s 即抢占”。

## 6. Windows NTFS / ACL 实测（真实 Windows 隔离环境）

环境：Windows 10.0.26100，Node v22.23.2，隔离临时目录；失败/超时场景通过 `acl-spawn-mock.cjs` 仅替换 `spawnSync(whoami/icacls)` 返回，未改产品代码。所有 SID/主体名已脱敏，仅统计 ACE 数量、继承标记与权限类型。

| 场景 | 账本目录/文件 ACL 结果 | 业务与观测 | 判定 |
|---|---|---|---|
| 全新目录 | 账本目录 1 个显式 `(OI)(CI)(F)`、0 继承；新文件 1 个 `(I)(F)`；**lockDir 7 个继承 ACE（Full×5、Modify×2）**；Node mode=666 | 业务成功，内存 1 条、保留 1 条，turn 66 ms | 账本目录收紧有效；**lockDir 未收紧**；Node mode 非 ACL 证明 |
| 已存在目录含显式 Everyone `(OI)(CI)(F)` | 运行后 `afterDir` 2 个显式 `(F)`（Everyone 显式 ACE 未被 `/inheritance:r` 移除）；新文件继承 2 个 `(F)` | 业务成功，保留 1 条 | **owner-only 不成立**；CI ACL 测试红（断言 1 个 F，实际 3） |
| 已存在仅继承 ACL 的账本文件 | 父目录收紧后，文件变为 1 个 `(I)(F)` | 业务成功，保留 2 条 | 通过（Windows 自动传播） |
| 已存在显式 Everyone 文件及 `.old` | 运行后 current 与 `.old` 均保留 2 个 `(F)`（显式 + 继承） | 业务成功，保留 3 条 | **owner-only 不成立** |
| `whoami` 缺失 / 输出无 SID / `icacls` 返回 5 | 业务均成功，内存 1 条、保留 1 条并写 ledger；ledger dir 仍 7 个继承 ACE，ledger file 6 个继承 ACE；**无任何告警/失败标记** | 观测继续运行，但无安全降级信号 | 仅能视作 best-effort；不得作为安全边界证明 |
| `icacls` 超时 | 首次持久化阻塞 **3064 ms** 后仍成功写入；目录 7 继承 ACE | 业务被同步子进程延迟 | 首次落盘可阻塞业务 3 秒级，需异步/上限/降级设计 |
| `whoami` 超时 | 首次持久化阻塞 **2008 ms** 后仍成功写入 | 同上 | 同上 |

结论：`#tightenAcl` 是 best-effort，不是 owner-only 保证；现有代码/测试/文档不能宣称“已收紧到仅所有者”。在真实生产 profile 目录、共享机器其他账号、继承与显式 ACE 组合下是否安全**未验证**。

## 7. 隐私、诊断与观测安全

| 检查 | 实测结果 | 判定 |
|---|---|---|
| 合成秘密扫描 | account/chat/session/agent/body/text/error/model 合成 secret 全部未出现在 dataDir 文件与导出 JSON；`console` 调用 0 次；失败 dataDir 时内存仍保留 1 条 | 通过（合成范围） |
| 落盘字段白名单 | ledger 行 key 仅 `accountTag, at, cost, costStatus, coverage, durationMs, generation, outcome, sample, status, usage, writer`；usage key 仅 4 分量 + totalTokens；无正文/账号明文/chat/session | 通过 |
| 隐私扫描门禁 | Windows `privacy-scan` PASS | 通过 |
| `retainedRows` 额外字段 | 校验矩阵中 `extraTopSecret`、`extraUsageSecret` 的 `retainedRawHasSecret=true`；summary 与 export 均去除，但 `retainedRows` 返回原始对象 | **残余风险 R1**：reader API 可能把未白名单字段暴露给调用方/诊断 |
| 账号伪名 | `accountTag = sha256("xiaoman-qq-foreground-v1\0" + account)` 前 16 hex（64-bit 确定性伪名） | 非明文，但不是不可逆匿名；已知候选 QQ 号可离线验证，跨文件可关联（残余风险） |
| 诊断日志全部路径 | 只验证计量/摘要/导出与 console=0；未审查真实 Host 其他模块日志；本轮未读取真实日志 | 证据边界需明确 |

## 8. 原始观测、摘要与导出结果一致性

| 场景 | 摘要（`retainedSummary`） | 导出（`t02-qq-foreground-export.mjs`） | 一致性判定 |
|---|---|---|---|
| 残尾/中间坏行/无效 UTF-8 | totals 全 null，`damaged>0`，`integrity` 标记 tornTail/damagedLines | 拒绝（第 N 行解析失败 / 无效 UTF-8） | 一致 fail-closed |
| 篡改 totalTokens=999（分量和 17） | summary 拒绝该行，totals 全 null，damaged 1 | 拒绝“计量结构非法” | 一致 |
| 额外顶层/usage 字段 | summary/export 计数一致；export strips；`retainedRows` 含额外字段 | 接受并剥离 | 计数一致；reader 字段暴露 R1 |
| 缺 `at/cost/costStatus` | 双方接受 | 接受 | 一致（但字段缺失校验偏宽松，建议明确契约） |
| 不安全账本目录（junction / 普通文件） | `samples=0, damaged=0, integrity 全 0, totals null`（空健康） | 拒绝“账本目录不是普通目录” | **不一致 B5** |
| 超大 current 被 quarantine | samples=1、damaged=0、quarantinedFiles=1、gaps=0 | rows=1；输出仅 `kind,schema,evidence,coverageBoundary,note,rows`，无 quarantine/gaps | **不一致 B4**：静默移出窗口信息未进入导出契约 |
| quarantine 累积 5 次 | samples=2、damaged=0、quarantinedFiles=5、gaps=4 | rows=2 成功，无 quarantine/gaps 提示 | **不一致 B4** |
| 最后一条样本丢失 | 8×60 run1：missing=32，gaps=31（按 min..max 推导，尾部无后继样本时无法发现） | 导出 rows=448 | **残余缺口**：需显式说明或持久化序号水位 |

结论：正常与损坏行路径的摘要/导出校验基本一致，但**不安全目录、quarantine、gap 元数据与 reader 字段投影**未形成单一契约。

## 9. 发行一致性、全量测试、AST 与 Windows CI 核对

| 项目 | 结果 | 说明 |
|---|---|---|
| 固定 SHA Windows CI | **失败**：run `52973013927` / job `164013343625` | 失败 2 项（T02 并发 119 !== 120；ACL owner-only 3 !== 1）；因 check-all 失败未运行补丁/AST 步骤；“保留必要 CI”本次未修改/未重跑该候选 |
| 语法/补丁覆盖/隐私/设计锁定（Windows） | 全部 PASS | 193 文件语法通过；`verify-patch-coverage`、`privacy-scan --list`、`verify-design-lock` 通过 |
| `verify-patch-apply.mjs`（Linux 辅助） | PASS：54 + 36 文件逐字节 LF 归一一致 | 使用 npm 获取锁定版本；Windows CI 未到达该步骤，不能替代 Windows 结果 |
| AST 验证（Linux 辅助） | fixtures PASS；`XIAOMAN_AST_AUDIT=1` exit 0；无 forbidden/expandedCycles | AST inventory 440 nodes/1107 edges/0 unresolved/2 cycles；`architecture-boundaries []` |
| 全量测试（Windows 本地） | 453/455；1 项目标并发失败 + 1 项既有环境 EBADF | 基线 #52 同样 EBADF，非本 PR 回归 |
| 全量测试（Linux 辅助） | 451/455/1 skip；3 fail = T02 并发 + 2 个 Linux 平台路径假设测试 | 再次证明 T02 并发竞态跨平台；辅助环境非产品验收环境 |

## 10. PR #56 只读兼容性评估（未实际合流）

### 10.1 固定事实

- 共同祖先 `c095870`；PR #64 相对基线 #52 改 5 文件；PR #56 相对共同祖先改 114 文件。
- #64 与 #56 共同变更路径 25 个：2 个文档、`overlay/dsh-onebot-qq/lib/bridge.js`、`patches/dsh-onebot-qq-final-sync.patch`，以及 21 个 T02 离线消费文件（4 个 `scripts/t02-*.mjs`、4 个离线测试、1 个 helper、12 个夹具）。
- 21 个离线消费文件在 #52 与 #56 间**逐字节一致**；#64 未修改它们。
- `overlay/dsh-onebot-qq/lib/foreground-usage.js` SHA-256：共同祖先 = #56 = `7235d717...`（旧版，未含 #52/#64 运行时修复）；#52 = `2719fc0b...`；#64 = `bd14fb9b...`。
- `overlay/dsh-onebot-qq/lib/bridge.js` SHA-256：共同祖先 `5872265c...`；#52/#64 `ee165a36...`；#56 `873ec4b6...`。
- #64 的 `patches/dsh-onebot-qq-final-sync.patch`（1369 行）嵌入新版 foreground-usage 语义；#56 补丁（1309 行）嵌入旧版 foreground-usage 与旧 bridge 构造逻辑。

### 10.2 只读 merge 模拟与冲突清单

在临时 detached worktree（PR #64 HEAD）执行 `git merge --no-commit --no-ff b32aad24...` 后仅记录结果并删除 worktree，未产生提交/分支/引用变化：

- 自动干净合并：`overlay/dsh-onebot-qq/lib/bridge.js`（两边相对共同祖先修改不同 hunk：一边加 `dataDir` 接线，另一边加 `fs/observed` 监听与 prompt memory 参数；但仍需语义联测）。
- 文本冲突 3 个文件：

| 冲突文件 | 冲突块数 | 风险 |
|---|---:|---|
| `docs/ARCHITECTURE_MIGRATION_LEDGER.md` | 1 | 分支文档/进度分歧，需人工合并；不涉及产品代码 |
| `docs/PROJECT_PROGRESS.md` | 1 | 任务进度双方各自修改；不得覆盖主控状态 |
| `patches/dsh-onebot-qq-final-sync.patch` | **19** | bridge.js 多个 hunk/上下文偏移与 index.js/connection.js 区块顺序冲突；机械取任一侧都会丢失另一方修改或导致 overlay 与发布补丁不一致 |

### 10.3 合流风险清单

1. **补丁必须重生成，禁止手拼/任选一侧**：合并后的 overlay 同时含 #56 的 `bridge.js/index.js/prompt-setup.js/connection.js` 改动与 #64 的 `foreground-usage.js`；必须由合并后 overlay 重新生成 `patches/dsh-onebot-qq-final-sync.patch`，再运行 `verify-patch-apply.mjs`（含 AST）。若取 #56 补丁，会把 overlay 回退到旧 `foreground-usage.js`；若取 #64 补丁，会丢失 #56 connection/index/bridge 改动。
2. **`bridge.js` 自动合并但存在语义耦合**：合并后须确认 `ForegroundUsageMeter` 构造仍传入 `dshHome/data`，同时 #56 的 `bindTaskFsObservationEvents`、`prompt.build` 私聊参数、生命周期 stop 处理不被覆盖；两者测试集必须一起重跑。
3. **架构清单/门禁缺口（#56 侧需同步）**：#56 新增 `scripts/architecture-gates.mjs`、`patch-order.mjs`、架构清单与更严格 `verify-patch-apply`；#64 新增的锁目录 `qq-foreground-usage-locks`、quarantine 文件与持久化账本状态需要登记到 #56 的状态所有权/运行时资源清单，否则 AST/架构门禁不覆盖真实状态。
4. **T02 离线链兼容但契约缺口仍在**：#56 已包含与 #52 逐字节一致的离线导出/对照/快照脚本与测试；合并不会产生这些文件的冲突，但 #64 的 quarantine/gaps 未进入导出、不安全目录摘要/导出不一致的问题会原样带入组合，必须在修复 #64 后重验。
5. **#56 侧测试状态未在本轮组合上验证**：因 #64 本身 FAIL 且补丁冲突，本轮按要求不做合流/组合测试；不得据“离线文件相同”推断组合后 513 项或 #56 新测试通过。
6. **文档冲突不应用来覆盖主控状态**：两个进度/台账文档冲突应只保留必要的技术记录，不将本轮验收结论写入 `management/status` 以外的主控状态。
7. **结论**：#64 修复完成并通过独立复验后，才应基于 #56 创建新的隔离 T07 组合，并重新生成补丁、登记架构状态、重跑全量/AST/Windows CI；当前**不合流、不评估为可合流**。

## 11. 逐 hunk 隔离准入矩阵（PR #64 相对基线 PR #52）

> 说明：整体结论为 FAIL；“可保留”仅表示该局部 hunk 本身未构成本轮阻断，仍须随整个 PR 修复后重新跑全部门禁，不代表当前允许合流或放行。

| # | 文件 / diff hunk（新行号） | 内容 | 隔离准入结论与条件 |
|---|---|---|---|
| 1 | `foreground-usage.js` `@@ -3,6 +3,22` | 头注释、fs/child_process 导入 | **条件保留**：注释需与 `best-effort ACL` 实测边界一致；删除“可作为安全边界”的暗示 |
| 2 | `foreground-usage.js` `@@ -10,4 +26,5` | `isRecord` | **可保留** |
| 3 | `foreground-usage.js` `@@ -31,5 +48,5` | `scopeValid` 增加 `generation > 0` | **可保留**（generation=0 拒绝已测；不解决迟到旧 scope） |
| 4 | `foreground-usage.js` `@@ -40,15 +57,63`（锁常量/`pidAlive`/`lockIsStale` 段） | 锁常量、PID 存活、30s stale 判定 | **阻断**：`!stat` 返回 true、30s 抢占存活 PID 锁、目录锁被判 stale；需重新设计带所有权 token/fencing 的锁与回收 |
| 5 | 同 hunk（`validStoredRow`/`summarize` 段） | 行结构校验、分量-总量校验 | **条件保留**：与导出口径基本一致；需补缺失字段契约并在 reader 侧剥离额外字段 |
| 6 | 同 hunk（`scanGaps` 段） | 基于 writer/sample 序列计算缺口 | **条件保留**：能发现中间缺口；尾部最后一条丢失不可见，需在契约/文档明确或引入水位 |
| 7 | 同 hunk（`currentUserSid`/`system32` 段） | `whoami` 同步 SID 解析与缓存 | **阻断**：同步 spawn 可阻塞首次持久化 2 秒；失败静默；须与 ACL 策略一起修 |
| 8 | `foreground-usage.js` `@@ -70,4 +166,5`、`@@ -80,14 +177,115`（`#tightenAcl`/`#ensureDir` 段） | 目录创建与 Windows ACL best-effort | **阻断**：显式 Everyone ACE 未移除、lockDir 未收紧、whoami/icacls 失败静默、CI ACL 测试红；不得宣称 owner-only 安全保证 |
| 9 | 同 hunk（`#quarantine` 段） | 异常目标 rename 隔离 | **阻断**：quarantine 无上限累积（5×2.1 MB）、不出现在导出契约、可能保留 junction 项；需限额/清理/元数据/不跟随链接 |
| 10 | 同 hunk（`#acquireLock`/`#releaseLock` 段） | 文件锁获取/释放 | **阻断**：并发竞态导致静默漏记（B1）；目录锁无限循环挂死（B2）；30s 偷存活锁；须重写并加并发/异常路径测试 |
| 11 | 同 hunk（`#repairTail` 段） | 残尾截断/补换行 | **可保留**：残尾自愈、未知缺口实测通过；注意最后丢失缺口不可见 |
| 12 | 同 hunk（`#rotate`/`#lockFileFor` 段） | 轮转与锁目录路径 | **阻断**：锁目录未收紧 ACL；轮转依赖已损坏锁；quarantine 问题；与 #9/#10 同修 |
| 13 | `foreground-usage.js` `@@ -97,14 +295,39`（`#persist` 段） | 加锁、修复、轮转、写入、fsync | **阻断**：依赖 B1/B2/B3/B4；硬链接 current 可追加到外部目标（R2）；失败静默丢弃；须加锁修复与路径/链接安全约束 |
| 14 | `foreground-usage.js` `@@ -113,8 +336,11`（结算/时钟段） | 时钟范围与成本常量 | **可保留**：1e20 时钟保留内存 1 条且不落盘；费用保持 null/`price-and-route-unverified` |
| 15 | `foreground-usage.js` `@@ -195,35 +421,76`（`#scanRetained`/`retainedRows`/`retainedSummary` 段） | 双文件读取、完整性、摘要、缺口 | **需修复/阻断**：损坏 fail-closed 通过；但 unsafe ledger dir 摘要伪装空健康 vs 导出拒绝（B5）；quarantine/gap 未入导出（B4）；`retainedRows` 暴露额外字段（R1） |
| 16 | `test/t02-foreground-metering-gaps.test.mjs`（2 行标题修正） | 修正“仅内存”标题 | **可保留** |
| 17 | `test/t02-foreground-ledger-recovery.test.mjs`（新增 318 行） | 并发/恢复/ACL 回归测试 | **阻断**：Windows 本地、Windows CI、Linux 全量均出现并发失败；CI ACL 失败；须在修复实现后通过，不得放宽断言掩盖竞态 |
| 18 | `patches/dsh-onebot-qq-final-sync.patch`（+369/−51） | overlay 对应补丁 | **阻断**：固定 SHA 的 Windows CI 未通过该步骤；Linux 虽通过但与 #56 有 19 个冲突块；修复后须从合并 overlay 重生成并复跑 |
| 19 | `docs/testing/R4_D02_RUNTIME_R1_20261231.md`（+66） | 开发说明 | **需修正**：与独立实测/CI 不一致（并发、ACL/owner-only、CI 状态）；不可作为通过依据 |

## 12. 剩余风险与未验证事项

1. **真实运行成本未验证**：未读取真实账单、费率、模型路由或真实渠道消耗；费用一律未知（`price-and-route-unverified` / `unknown-not-estimated`）。本轮结果不得用于宣称节省金额或 T14 成本收益。
2. **真实生产 profile ACL 未知**：仅隔离临时目录；未验证实际 `$DSH_HOME/profiles/...` 目录、父目录继承链、共享机器其他账号；`#tightenAcl` 失败/超时静默且可能阻塞 2–3 秒，只能视作 best-effort，不能当作安全证明。
3. **断电/掉盘持久性未知**：虽新增 `fsyncSync`（错误被吞），但未执行断电、掉盘、部分扇区写入测试；实际掉电后是否保留、是否损坏未知。
4. **未做真实 Host/QQ 端到端**：探针均为合成账号/事件/临时目录；未启动 Desktop Host、真实 QQ 会话、真实模型调用；迟到旧 scope 事件结算缺陷（既有）仍需在真实事件序列与 Host 对象引用身份下核对。
5. **硬链接与额外字段**：current 硬链接可把计量追加到外部目标；`retainedRows` 原样返回额外字段，调用方若日志化可能泄露未白名单数据。
6. **账号伪名可关联**：64-bit 确定性 tag 可跨文件关联且能被已知 QQ 号离线验证，非不可逆匿名。
7. **缺口检测边界**：`scanGaps` 只能发现 min..max 之间的缺口；尾部最后一条丢失不会反映在 gaps（8×60 run1 missing=32/gaps=31），只能依赖 `windowComplete:false` 与 coverageBoundary 提示。
8. **quarantine 资源与链接清理**：无上限累积可耗尽磁盘；清理时需确保不跟随 junction/symlink（当前 quarantine 可能保留 link 项）。
9. **PR #56 组合未验证**：#64 修复前不合流；未来组合须重生成 final-sync 补丁、补登架构状态所有权、重跑 #56 测试/架构门禁/AST/Windows CI。
10. **固定 SHA CI 仍红**：未对本轮固定 SHA 重新触发 CI；本轮判定基于既有 run 失败记录与本地实测，两者均不支持放行。

## 13. 交付物与复现

- **报告**：`docs/current/testing/R4_V02_RUNTIME_R1_INDEPENDENT_REVIEW_20261231.md`（本文件）
- **证据目录**：`docs/current/testing/r4-v02-runtime-r1-evidence/`
  - `README.md`：证据分类、脱敏说明、复现命令与边界
  - `probes/`：11 个探针脚本（含上一轮原始 `probe-core.mjs`、`probe-fs.mjs` 与本轮独立 `probe-lock-hang.mjs`、`probe-concurrency.mjs`/`worker-concurrency.mjs`、`probe-lifecycle.mjs`、`probe-fs-independent.mjs`、`probe-windows-acl.mjs`/`child-acl.mjs`/`acl-spawn-mock.cjs`、`child-turn.mjs`）
  - `results/`：Windows 定向/全量测试输出、固定 SHA CI 日志、原始反例与独立探针 JSON、ACL 实测 JSON、辅助 Linux 发行/AST 结果、PR #56 只读兼容性汇总
- **上传**：报告与脱敏证据提交到 `acceptance/r4-v02-runtime-r1-evidence-20261231`；PR #64 仅保留一条最终验收评论指向本报告与固定提交，不 @ 用户、不添加 reviewer、不主动发送邮件。
- **未修改声明**：未修改任何产品代码/产品分支/PR #56 分支、未合并 PR、未开发 T07、未修改锁定设计与 `management/status`；所有实测仅使用合成数据与隔离目录。
