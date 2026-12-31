# R4-V06-R3 独立验收结论（备份恢复第三轮修复）

- 日期：2026-12-31
- 任务编号：R4-V06-R3；职责：独立验收备份恢复第三轮修复
- 仓库：`pka666666/dsh-xiaoman-life-kit`
- 固定候选：PR #51 `fix(recovery): unify restore deletion and validation semantics (R4-D06-R3)`，HEAD `71054799ba47807504187a1fde5c822de5e2420c`（tree `43802f7611594b54c8ebbf3c595d50d1f4a0e08e`，parent/base `94ceea8484a89f03cb94ebca728b26df61e1e5ad`，1 commit，9 文件 +502/-61）
- 对照基线：PR #42 HEAD `94ceea8484a89f03cb94ebca728b26df61e1e5ad`（tree `8e79891459501bd666400db8d6288440dcb9dac3`，parent `bdfd9beab61c81712c2b6e7d754a4d4b4fd8867d`）
- 原退回依据：PR #49 head `077015b61920490250ee659a04a60faf9e831395` 的《R4-V06-R2 独立复验结论》
- 实施者证据：PR #51 comment `8240…7218`（只作对照声明，未作为验收依据）
- 任务卡与锁定设计（只读）：`management/status` HEAD `75b44d062392c8fc4b004bd2e9a5dffd926169aa` 的 R4-V06-R3 任务卡；`docs/current/design/小满-01-总体架构设计.md`、`小满-02-整体任务与验收.md`、`小满-04-分层架构与模块化改造实施规范.md`、`设计基线锁定记录.md`
- 结论：**不通过（退回修复）**。候选已修复 PR #49 指出的四个失败反例，旧探针、锁/重试/并发/压力专项、发行一致性、AST 门禁与完整 Windows CI 均通过；但独立构造的三入口边界反例仍命中 5 项失败，覆盖 3 个阻断问题：公开 facade 对超容量当前状态静默截断并复活已删除记忆（B-R3-1）、facade 恢复失败前已改写活体数据（B-R3-2）、未迁移旧 session 删除账本在普通恢复/冷回退与 facade 间不一致并复活已删记忆（B-R3-3）。因此本候选不接受为可放行，T08/T13 整体不放行。

## 1. 约束声明与设计依据

- 未修改候选分支、候选 PR、`management/status` 或锁定设计；未与 C08/A04 合流；未合并、未部署、未放行 T08/T13。本次独立验收交付物仅提交到独立分支/PR。
- 所有恢复、删除、锁、压力与并发测试只使用隔离临时目录、隔离 staging 和合成数据；未接触任何用户生产记忆、真实 profile 或账号数据。证据中的本机路径已脱敏。
- 旧 Windows `EPERM` 偶发失败的根因仍未证实；本轮只验证了有界重试与当前主机可观测行为，**不得据此宣告旧偶发问题已彻底解决**。
- 锁定设计对本轮问题的直接约束：
  - `小满-02` T08：“删除后再次检索、反思和恢复都不能使旧内容复活”；S16：“保留在途约定、已完成任务与删除记录……删除决定仍有效”；T15：回退后“核对无重复写入、重复发言、漏掉约定或已删除信息再现”。
  - `小满-01`：“更正与遗忘必须影响未来行为……**恢复备份时重放删除与撤回决定**”；状态所有权规定记忆内核控制来源、读写范围、有效期、修正和删除。
  - `小满-04`：记忆内核负责“校验、读写、去重、索引、删除、迁移和恢复规则”，允许依赖“纯规则、必要的系统原语”；全量检查、备份与恢复走独立维护入口，架构边界不得被绕过。

## 2. 环境与固定 SHA 证据

- 平台：Windows NT 10.0.26100.0，PowerShell 7；Node.js 24（v24.22.3）为主，Node.js 22（v22.23.2）用于功能/对抗探针兼容复跑；git 2.55.0.windows.3；Python 3 仅用于重建隔离 staging。
- 上游固定包（从 npm 固定版本解包，未使用已安装包或链接）：
  - `dsh-dafeiyu-life@2.8.7`：sha256 `c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`（7,430,277 bytes）
  - `dsh-onebot-qq@0.12.1`：sha256 `6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`（476,803 bytes）
- 隔离 staging 由候选/基线固定提交的 `scripts/staging/prepare_stage.py` 重建，其 overlay/运行时探针通过；候选 4 个核心模块在 worktree 与 staging 中 sha256 逐字节一致：
  - `identity-memory-restore.mjs`：`93a0811257821c7b637579daf042ed704a916b33f1f1c698025a45277d73c1c4`
  - `identity-memory-store.mjs`：`b93f2d1113ad2986077027a063b039f7e380efad292e9d091b79ea0670dee313`
  - `data-backup.mjs`：`192adc799a5ad086e6e3b231288eae15f7013e86115aa475d8680b7324c0a777`
  - `long-term-memory.mjs`：`ac1af95d05a7e957b7feb5366ca34707946f59c898170bf915045e1e41d8cdda`
- `memory-files-backup.mjs` sha256 `40efc85bd8281d833d5c3002e46e4d235b860f078bec35b55c975fbce6903e08`，与基线逐字节一致（锁/重试/压力相关实现未回退）。
- 候选 diff 范围核对：仅 9 个文件（4 个 overlay lib、final-sync patch、`verify-recovery.mjs`、2 个测试文件、修复报告），未越界改动；`main` HEAD `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51`。
- 完整快照见 `logs/sha-evidence.json`、`logs/ci-evidence-candidate.json`。

## 3. 逐项验收对照

| 验收要求 | 结果 | 证据摘要 |
|---|---|---|
| 复现上轮四个失败反例并验证候选修复 | **通过** | 基线 `11/15`，失败恰好为 `F-R2-06/07/14/15`；候选 `15/15`，Node 22 复跑 `15/15` |
| 当前文件缺失、当前删除账本为空时备份自身墓碑仍有效 | **通过（三入口）** | `F-R2-06/07`、`X-09`：O/C/F 均重放备份自身 `deleted`，同文异 ID 不误删 |
| 畸形 identity 行、非法字段、容量越界及损坏数据写入前拒绝 | **部分失败（阻断）** | 输入侧 `X-05` 19 种全部写前拒绝、活体不变、无残留；当前侧畸形行三入口拒绝；但当前侧超容量时 facade 静默截断并写回（`X-01/X-02/X-03a`） |
| 同文不同 ID 不误删、合法旧格式可恢复 | **通过** | `X-06`：带 ID 墓碑只按 ID 命中；v2 无 ID/无 tags/无 ID 墓碑兼容，O/C 保留 version 2、facade 写 v3 语义正确 |
| 失败恢复保持活体不变，无部分写入/临时目录/锁残留 | **部分失败（阻断）** | 输入失败 `X-05`、普通恢复多文件部分暂存后失败 `X-07/07b`、`F-R2-10/12` 均原子且无残留；但 facade 失败恢复在抛错前已改写活体（`X-03b`） |
| 复验继任锁保护、短写、半写、rename 重试及同秒多备份 | **通过（隔离范围）** | 锁 `8/8`；重试 `8/8`；同秒压力 2 轮各 `1000/1000`、manifest/hash 全一致、无残留 |
| 独立设计新增反例，覆盖普通恢复/冷回退/facade 边界差异 | **发现阻断** | 新探针候选 `8/13`，失败 `X-01/X-02/X-03a/X-03b/X-04`；基线 `4/13` |
| 并发启动栅栏确实产生竞争；重复专项与 1000 次压力 | **通过** | `verify-recovery.mjs` 源码含 ready 文件 + barrier + 16MiB 载荷；连续 4 次 `13 PASSED, 0 FAILED`；受控 3 进程 6/6 次 `1 成功 + 2 busy`，胜出者在 a/b/c 间轮换；压力 2 轮各 `1000/1000` |
| 单一状态所有权、发行一致性、AST 及完整 Windows CI | **通过（带观察项）** | 纯规则模块无 import；AST `441` 节点 / `1110` 边（基线 `1109`，+1 共享规则边）/ `cycles=2` 同基线 / `boundaries=[]`；发行补丁 55+36 文件一致；CI run `52878…82318` 全步骤 success；本机 `check-all` 398/399 唯一失败为本机符号链接 EBADF 环境项 |

## 4. 详细验证结果

### 4.1 PR #49 原四反例 RED → GREEN（独立重跑）

同一套 `probes/r4-v06-r2-functional.mjs` 分别跑固定基线 `94ceea84` 与候选 `7105…4799` 的 verified staging：

| 反例 | 基线 `94ceea84` | 候选 `7105…4799` |
|---|---|---|
| `F-R2-06` 冷回退空当前账本重放备份自身删除 | FAIL（`mem-x` 复活） | **PASS** |
| `F-R2-07` 普通恢复缺当前身份文件重放备份自身删除 | FAIL（`mem-y` 复活） | **PASS** |
| `F-R2-14` 普通恢复拒绝畸形身份行 | FAIL（畸形行写入活体） | **PASS** |
| `F-R2-15` 冷回退拒绝畸形身份行 | FAIL（接受畸形行） | **PASS** |
| 汇总 | `11/15` | **`15/15`**（Node 24 与 Node 22 均通过） |

PR #40 既有探针：候选 `r4-v06-functional.mjs` 8/8、`r4-v06-backup.mjs` 8/8（基线同为 8/8）。

### 4.2 新增独立对抗探针（`probes/r4-v06-r3-adversarial.mjs`）

候选 `8/13` 通过、`5` 项失败；基线 `4/13` 通过、`9` 项失败：

| 用例 | 覆盖点 | 候选 | 基线 | 归类 |
|---|---|---|---|---|
| `X-01` | 当前 `deleted.length=1501` 超容量 + 最旧墓碑 `resurrect-x1` | **FAIL** | FAIL | 基线已存在，候选未修（B-R3-1） |
| `X-02` | 当前状态超限矩阵（deleted/memories/traces）与畸形行 | **FAIL** | FAIL | 超限部分同 B-R3-1；畸形行三入口已正确拒绝 |
| `X-03a` | 无 `dafeiyu.json`、旧 `session-*.json` 的 `deleted.length=1501` | **FAIL** | FAIL | facade 迁移截断，基线已存在（B-R3-1） |
| `X-03b` | 当前文件含非法确定性事实 + 畸形行，facade 恢复失败 | **FAIL** | FAIL（基线为成功并改写） | 候选严格校验暴露的新失败副作用（B-R3-2） |
| `X-04` | 无 `dafeiyu.json`、旧 session 删除账本存在时三入口是否重放 | **FAIL** | FAIL | 三入口不一致，基线已存在（B-R3-3） |
| `X-05` | 19 种畸形/超容量备份输入（空文本、缺字段、`null`、数组行、超长、非法 tags、5001 memories、1501 deleted、101 traces、v4 等） | PASS | FAIL | 输入侧写前拒绝、活体不变、`leftovers=[]` |
| `X-06` | 同文不同 ID 保留 + 合法 v2 无 ID/无 tags/无 ID 墓碑兼容 | PASS | PASS | O/C/F 语义一致 |
| `X-07` | 普通恢复多文件部分暂存后失败仍原子 | PASS | FAIL | 无部分写入、无残留 |
| `X-07b` | fresh root 下普通恢复失败不留新目录/文件 | PASS | FAIL | 无残留 |
| `X-08` | 当前与备份删除账本并集超限（1500+1500 不交） | PASS | PASS | 三入口统一拒绝、活体不变 |
| `X-09` | 当前身份文件缺失/整个 long-term-memory 目录缺失，备份自身墓碑生效 | PASS | FAIL | 三入口均生效、同文异 ID 不误删 |
| `X-10` | 边界合法（`text=3000`、20 个 100 字 tags） | PASS | PASS | 三入口接受 |
| `X-11` | facade raw 输入与 summary 摘要数量一致 | PASS | PASS | 正常 |

### 4.3 锁、重试、并发栅栏与压力

- `r4-v06-r2-lock.mjs`：候选 **8/8**（token 零写/半写/短写清理、继任锁与文件身份保护、foreign 陈旧锁、同进程并发）。
- `r4-v06-r2-retry.mjs`：候选 **8/8**（EPERM×2/EBUSY/EACCES 有界重试成功；持续 EPERM 恰好 6 次并清理；ENOSPC 不重试；已存在目标不覆盖；rename 竞态不混入 staging；同秒命名；hash close）。
- 受控三进程并发：初始 1 次 + 重复 5 次，共 **6/6** 均为 `okCount=1`、`busyCount=2`、`dirs=1`、`leftovers=0`、`manifestOk=true`；胜出者分布为 `a:2, b:2, c:2`（`a/b/c` 状态轮换），确认三个进程确实在同一启动栅栏释放后竞争，而非顺序执行。脚本自带 `verify-recovery.mjs` 第 118–154 行也确认使用预加载模块、ready 文件、barrier 文件与 16MiB 载荷，并断言 `ok===1 && busy===2`。
- `verify-recovery.mjs`（真实隔离 staging）：连续 4 次均 **13 PASSED, 0 FAILED**。
- 同秒 1000 次压力：两轮均 **1000/1000**，名称 `2026-12-30_112233`..`-1000` 严格连续，manifest/hash/copy 全一致，无锁/staging 残留；耗时 41,194ms 与 40,654ms。

### 4.4 单一状态所有权、发行一致性、AST 与 Windows CI

- **状态所有权**：新增 `identity-memory-restore.mjs` 无任何 import，是纯规则模块；三入口共享 `restoreIdentityMemorySnapshot`/`validateIdentityMemoryStructure`；`memory-files-backup.mjs` 与基线逐字节一致；候选未新增旁路存储或第二份删除账本。需要指出：所有权结构未变，但 `long-term-memory.mjs` 的 `restoreBackup` 仍经 `readStore` 读路径，而 `readStore` 内含自动修复写盘（`identity-memory-store.mjs:165-168`）与 `fromRaw`/迁移的静默截断（`:63-68`、`:122`），这正是 B-R3-1/B-R3-2 的根因；读接口承担隐式写入和截断使“共享纯规则”无法保证三入口输入一致。
- **发行一致性**：`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned>` 退出码 0；`dsh-dafeiyu-life@2.8.7` 55 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；agreement-runtime、memory-runtime、session-rebind 探针均通过。
- **AST/架构边界**：候选 `nodes=441, edges=1110, unresolved=0, external=666, dynamic=4, cycles=2`；基线 `nodes=441, edges=1109, unresolved=0, external=666, dynamic=4, cycles=2`。相对基线仅新增 1 条边 `identity-memory-store.mjs -> identity-memory-restore.mjs`（基线 `data-backup`/`long-term-memory` 已 import 该纯规则模块）；`ast-regressions={"forbidden":[],"expandedCycles":[]}`，`architecture-boundaries=[]`，分类覆盖 `missingClassified=0`，两个既有循环与基线一致。
- **门禁与 CI**：本机 `node scripts/check-all.mjs` 语法（182 文件）、补丁覆盖、隐私扫描（0 命中）、设计基线锁定全部通过；离线测试 `398/399`，唯一失败为无关的 `test/qq-arch-upgrade.test.mjs:956` 在本机调用 `fs.symlink` 遇 Windows 权限环境 `EBADF`（日志已脱敏保留，不计为候选缺陷）。PR #51 HEAD 的 GitHub Actions `CI` run `52878…82318`（event `pull_request`，pull #51，head `7105…4799`，conclusion `success`）唯一 job `check-all (windows-latest)` 全步骤 success，含离线测试、上游补丁对比 overlay、AST 抽取/审计与 artifact 上传，URL：<https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52878…82318/job/16370…5498>（数字 ID 按文档隐私扫描规则省略中间位，完整 run 见 PR #51 Checks 页面）。

## 5. 阻断发现（必须修复后再验）

### B-R3-1 公开 facade 对超容量当前状态静默截断删除账本，恢复时复活已删除记忆

**复现**：
1. `X-01`：当前 `dafeiyu.json` 的 `deleted` 长度 1501（超过 1500 上限），最旧墓碑为 `resurrect-x1`；备份 `memories=["resurrect-x1","keep-x1"]`、`deleted=[]`。普通恢复与冷回退均抛“长期记忆条目数量超过安全限制”且活体不变；facade `restoreBackup` **不抛错、改写活体**，结果 `memories=["resurrect-x1","keep-x1"]`、`deletedCount=1500`，被截断的最旧墓碑已不存在（`deletedHasDroppedTombstone:false`），已删除记忆复活。
2. `X-02`：当前超限矩阵 `current-deleted-1501`、`current-memories-5001`、`current-traces-101` 中，O/C 全部抛错且字节不变，facade 全部接受并改写活体（`threw:false, unchanged:false`）。
3. `X-03a`：当前无 `dafeiyu.json`，仅有旧 `session-legacy.json` 且其 `deleted` 长度 1501（首条 `ld0`）。facade 经迁移读取后 `restore` 成功，结果 `memories=["ld0","keep-3"]`、`deletedCount=1500`，`ld0` 复活。

**定位**：`long-term-memory.mjs:769` 的 `restoreBackup` 调用 `readStore`；`identity-memory-store.mjs:63-68` 的 `fromRaw` 对 `memories/deleted/traces` 执行 `slice(-MAX_*)`，`:122` 的 `migrateLegacySessionStores` 同样 `slice(-MAX_*)` 并写回（`:123`）。截断发生在严格校验之前，之后 `restoreIdentityMemorySnapshot` 只看到已“合法化”的 1500 条账本，无法发现被丢弃的最旧删除决定。

**影响与违反**：静默丢失删除证据并使已删除内容经恢复复活，违反 `小满-02` T08/S16、T15 与 `小满-01`“恢复备份时重放删除与撤回决定”，也直接违背候选报告“合并……不静默截断”“三处入口统一调用该规则”的声明。普通恢复/冷回退正确拒绝，三入口行为不一致。基线同样存在，但属于本轮任务“容量越界写入前拒绝/三入口一致/不得复活”的重点，不能放行。

**建议**：`readStore`/`fromRaw`/迁移读取不得对超限当前状态静默 `slice` 后继续成功；当前快照超限应 fail closed 并保持原文件不变（或迁移时在写前明确校验并拒绝），facade 恢复应走只读快照校验路径，与 O/C 保持一致。

### B-R3-2 facade 恢复失败仍先改写活体数据（读路径自动修复写盘副作用）

**复现（`X-03b`）**：当前 `dafeiyu.json` 同时含（a）非法确定性事实 `bad-det-3`（`source:'owner-deterministic'`、`事实键:'主人.偏好.饮料'`、`text:'主人喜欢「什么」'`）与（b）畸形行 `bad-empty-3`（`text:'  '`），其余为合法 `keep-3`；备份合法。普通恢复与冷回退均抛“长期记忆条目内容不合法”且活体字节不变；facade `restoreBackup` 同样抛“长期记忆条目内容不合法”，但活体文件已被改写（`unchanged:false`）：`beforeMemories=["keep-3","bad-det-3","bad-empty-3"]` → `afterMemories=["keep-3","bad-empty-3"]`，`afterDeleted=["bad-det-3"]`（新增墓碑），`leftovers=[]`。即**一次失败的恢复删改了活体记忆**。

**定位**：`long-term-memory.mjs:769` 先执行 `readStore`；`identity-memory-store.mjs:165-167` 在读取时调用 `repairInvalidDeterministicFacts` 并于 `fixed.changed` 时 `writeStore` 落盘，随后 `restoreIdentityMemorySnapshot` 的当前侧严格校验才因 `bad-empty-3` 抛错。该自动修复在基线已存在，但候选新增当前侧严格校验后，使原本“成功但静默修复”的路径变成“失败且已改写活体”的新失败副作用；候选报告声称“任一侧损坏都在合并/暂存/写入前 fail closed”，与该行为不符。

**影响与违反**：失败恢复不是原子的，违反任务要求“失败恢复保持活体数据不变”以及锁定设计校验/恢复规则应 fail closed 的边界。损坏当前状态时，公开入口不应先改变用户数据再报错。

**建议**：将修复写入移出读路径或在恢复路径使用只读原始快照校验；`restoreBackup` 在完成当前/备份校验、合并与结果校验前不得调用任何写盘函数（包括自动修复）；修复只在恢复成功提交时与新状态一起原子写入，或明确分离为独立维护操作。

### B-R3-3 未迁移旧 session 删除账本在三入口间不一致，普通恢复/冷回退忽略旧删除决定

**复现（`X-04`）**：活体目录无 `dafeiyu.json`，仅有旧 `session-legacy.json`（`memories=["legacy-keep"]`、`deleted` 含 `legacy-del`）；备份含 `["legacy-del","legacy-other","legacy-keep"]`、`deleted=[]`。结果：
- 普通恢复：`memories=["legacy-del","legacy-other","legacy-keep"]`（`legacy-del` 复活）；
- 冷回退：`memories=["legacy-del","legacy-other","legacy-keep"]`（`legacy-del` 复活）；
- facade：`memories=["legacy-other","legacy-keep"]`（迁移读取旧 `session-legacy.json` 删除账本并重放，`legacy-del` 被删除）。

**影响与违反**：同一份当前目录+备份在三种恢复入口得到相反删除结果，普通恢复/冷回退忽略仍有效的历史删除决定，违反“恢复备份时重放删除与撤回决定”和三入口一致性要求。范围限于“当前身份文件缺失、存在未迁移旧 session 文件”的边界状态；基线已存在，候选声称统一删除语义但未覆盖此路径，至少应作为一致性缺口修复后再验。

**建议**：三入口共享同一当前快照读取/迁移规范化（只读、无副作用、含合法旧 session 删除账本），或明确迁移边界并保证普通恢复/冷回退与 facade 使用同一当前删除决定集合。

## 6. 其他观察与未闭合项

- **上轮四项修复属实**：PR #49 四个失败反例均由基线的 FAIL 变为候选 PASS，15/15 与 13 PASSED 均独立复现；PR #40 探针 8/8。问题集中在候选未覆盖的当前侧边界与读路径副作用，不是上轮修复回退。
- **实施者报告表述偏差**：报告称“任一侧损坏都在合并/暂存/写入前 fail closed”“不静默截断”“三入口统一”，被 `X-01/X-02/X-03a/X-03b/X-04` 直接反证；AST 部分报告称新增“identity-memory-store/data-backup/long-term-memory -> identity-memory-restore”三条共享边，实际基线 `data-backup` 与 `long-term-memory` 已 import 该模块，仅 `identity-memory-store -> identity-memory-restore` 为新增 1 条边（非阻断，记录准确性观察）。
- **畸形行与输入侧拒绝已达标**：`X-05` 19 种畸形/超容量备份输入下 inspect、普通恢复、冷回退、facade 全部写前拒绝、活体不变、无 tmp 残留；当前侧畸形行（空文本/`null`/非法 tags）三入口均拒绝且不变；`X-06` 同文异 ID 与合法旧格式兼容；`X-07/07b` 普通恢复多文件部分暂存后失败完全原子且在 fresh root 无空目录/残留。
- **同秒压力与并发**：在当前主机隔离 NTFS 临时目录两轮 1000 次同秒备份全通过、无残留；6 次受控三进程竞争均为 1 成功 2 busy 且胜出者轮换。结果仅代表当前环境与合成数据，不外推到生产。
- **旧 Windows EPERM 根因**：未证实。`memory-files-backup.mjs` 与基线逐字节一致，本轮仅复验有界重试/清理/不覆盖行为；不得宣告原偶发 EPERM 已彻底解决。
- **未放行项**：T08/T13 整体未放行；不合并、不部署、不合流 C08/A04；`management/status` 未改动。

## 7. 证据清单与复现

证据目录：`docs/current/testing/r4-v06-r3-evidence/`（复现步骤见 `REPRODUCE.md`，校验和见 `SHA256SUMS.txt`）

- `probes/r4-v06-r3-adversarial.mjs`：本轮新增 13 项独立对抗探针（X-01..X-11，含 X-03a/03b/07b），合成数据 + 隔离临时目录。
- `probes/r4-v06-r2-functional.mjs`：PR #49 原四反例与 15 项功能探针。
- `probes/r4-v06-r2-{lock,retry,stress,concurrency}.mjs`、`probes/child-backup.mjs`、`probes/pr40/r4-v06-{functional,backup}.mjs`：锁、重试、1000 次压力、受控并发与旧探针。
- `logs/adv-{candidate,baseline,candidate-node22}.log`：对抗探针三份原始 JSONL。
- `logs/r49-functional-{baseline,candidate,candidate-node22}.log`、`logs/pr40-*.log`：旧探针三版本对照。
- `logs/r4-v06-r2-{lock,retry,stress,concurrency}*.log`：锁/重试/两轮压力/六次并发原始结果。
- `logs/verify-recovery-candidate-run{1..4}.log`、`logs/check-all-candidate.log`、`logs/verify-patch-apply-*.log`：候选专项、门禁与发行/AST 日志。
- `logs/ci-evidence-candidate.json`、`logs/sha-evidence.json`：CI run `52878…82318` 与固定 SHA/文件哈希摘要（数字 ID 已按文档隐私扫描规则省略中间位）。
- `tools/build_stage.py`、`tools/prepare_stage_reference.py`：隔离 staging 重建辅助与候选固定提交 `prepare_stage.py` 参考副本。

**最终结论：不通过（退回修复）。** 修复 B-R3-1/B-R3-2/B-R3-3 后按同一固定基线与独立反例重新验收。
