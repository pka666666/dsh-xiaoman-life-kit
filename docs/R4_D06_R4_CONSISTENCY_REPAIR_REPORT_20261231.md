# R4-D06-R4 修复报告：记忆读取、迁移、备份恢复与删除记录一致性

- 任务编号：R4-D06-R4
- 职责：系统性修复记忆读取、迁移、备份恢复及删除记录之间的一致性问题
- 固定开发基线：PR #51 `71054799ba47807504187a1fde5c822de5e2420c`（本分支唯一父提交）
- 退回依据：PR #55 `615f6702f4b23f83bc767b64f5f50f7098883a29`（R4-V06-R3 独立验收，候选 8/13，三阻断 B-R3-1/2/3）
- 候选分支：`r4-d06-r4-consistency-rework-20261231`，相对基线仅含本任务提交；候选 HEAD 见 PR 评论
- 环境证据范围：真实 Windows（NT 10.0.26100.0）、Node v22.23.4、Python 3.13、git 2.55.0.windows.3；上游包 `dsh-dafeiyu-life@2.8.7`（sha256 `c7d3a617…b87`）与 `dsh-onebot-qq@0.12.1`（sha256 `6d7ca869…ad3`）均与 PR #55 记录一致；全部测试使用隔离 staging、系统临时目录与合成数据

## 1. 根因分析（三个阻断的共同根因）

三个恢复入口对"当前状态"的读取方式不同，而共享纯规则 `restoreIdentityMemorySnapshot` 只能对送进来的输入负责：

| 入口 | 基线读取当前状态的方式 | 问题 |
|---|---|---|
| 普通恢复 `restoreLifeMemoryBackup` → `restoreIdentityMemoryContent` | 直接读活体 `dafeiyu.json`，严格校验，不截断、不修复 | 看不到尚未迁移的旧 `session-*.json` 删除账本 |
| 冷回退 `protectMemoryRollbackFiles` | 同上 | 同上 |
| 公开 facade `long-term-memory.mjs#restoreBackup` | 走正常运行读取路径 `readStore` | 该路径为"保证智能体可运行"而设计：`fromRaw`/`migrateLegacySessionStores` 以 `slice(-MAX_*)` 静默截断，迁移与自动修复在读取时直接 `writeStore` 落盘 |

因此 facade 的严格校验发生在截断与写盘**之后**：被截掉的最旧墓碑已不存在，校验只能看到一份"合法化"的账本（B-R3-1）；自动修复在校验拒绝畸形行之前已改写活体（B-R3-2）；旧 session 账本只有 facade 经迁移才纳入，三入口对同一活体目录得出相反的删除结果（B-R3-3）。这不是五个断言各自的局部错误，而是"恢复前置状态读取"缺少一个与运行读取分离、只读且统一的实现。

## 2. 职责调整

| 职责 | 调整后的归属 | 说明 |
|---|---|---|
| 正常读取 `readStore` | 不变 | 容忍截断、一次性旧格式迁移、自动修复并落盘，继续服务于运行时可用性 |
| 自动修复 `repairInvalidDeterministicFacts` | 决策不变；恢复路径中只在内存应用 | 修复产生的删除决定随恢复的单次写入一起提交，不再由读取路径单独落盘 |
| 历史迁移 `migrateLegacySessionStores` | 不变；识别规则抽为 `legacySessionStoreNames`/`isLegacySessionStore` 供两处复用 | 迁移仍在正常运行读取时进行，恢复路径不执行迁移写盘 |
| 恢复状态读取（新增）`identity-memory-store.mjs#readRestoreState` | 身份记忆内核 | 只读：不截断、不迁移、不修复落盘；先对原始快照整体严格校验，再在内存修复；canonical 文件存在即唯一来源，缺失时才读取旧 session 的删除决定；候选文件无法解析时 fail-closed |
| 恢复快照解析（备份侧） | 不变 | O/C 继续用 `validateIdentityBackupContent`，facade 继续用 `validateIdentityMemoryBackup` |
| 严格校验 `validateIdentityMemoryStructure` | 不变，新增 `validateLegacyIdentityMemoryStore` 与 `resolveIdentityMemoryRestoreCurrent` | 旧 session 合法缺省 `version`/`traces`/`deleted`，其余结构、容量、行级规则一致；并集越界时拒绝而不是切片 |
| 实际写入 | 不变 | O：两段式 staging + rename；C：只返回目标内容，由调用方写；F：`writeStore` tmp + rename 单次写入 |

三入口现在共用同一条链：备份侧严格校验 → `readRestoreState` 只读取得当前侧 → `restoreIdentityMemorySnapshot` 纯规则合并并校验 → 各自的单次原子写入。未新增模块、存储或写入者；`data-backup` 复用其既有的 `long-term-memory.mjs` 依赖边取得内核读取器，AST 边数与基线相同。

## 3. 改动文件

- `overlay/dsh-dafeiyu-life/lib/identity-memory-restore.mjs`：抽出 `collectTombstones` 复用于合并与并集；新增 `validateLegacyIdentityMemoryStore`、`resolveIdentityMemoryRestoreCurrent`。
- `overlay/dsh-dafeiyu-life/lib/identity-memory-store.mjs`：抽出旧 session 识别规则；新增 `readRestoreState`（含安全节点检查、fail-closed 解析、内存修复及修复越界拒绝）。
- `overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs`：`restoreBackup` 改用 `readRestoreState`；按既有模式导出 `readIdentityMemoryRestoreState`。
- `overlay/dsh-dafeiyu-life/lib/data-backup.mjs`：普通恢复与冷回退改用同一读取器。
- `patches/dsh-dafeiyu-life-final-sync.patch`：按既有三层补丁链重生成 final-sync 层（7 文件，顺序不变；`memory-files-backup.mjs`、`qq-durable-store.mjs`、`qq-proactive-outbox.mjs` 的 hunk 未变）。
- `test/s06-restore-consistency.test.mjs`（+5）、`test/memory-kernel-characterization.test.mjs`（+4）：容量边界、迁移顺序、修复仅内存、修复越界拒绝、非 store 文件跳过、损坏候选 fail-closed、facade 失败不改写活体。
- `scripts/verify-identity-restore-consistency.mjs`：纳入 PR #55 的 13 项独立对抗探针（原样保留），并新增 X-12…X-16（迁移顺序、旧 session 同文异 ID、精确容量边界、失败后再恢复、损坏活体三入口统一拒绝）。

## 4. 验证结果（候选固定 HEAD，隔离 Windows）

| 项目 | 基线（PR #51 HEAD） | 候选 | 命令 |
|---|---|---|---|
| PR #55 独立对抗探针 | 8/13（X-01/02/03a/03b/04 FAIL） | **13/13** | `node scripts/verify-identity-restore-consistency.mjs <stage>` |
| 三入口一致性（13 + 新增 5） | 10/18 | **18/18** | 同上 |
| PR #49 原反例 `r4-v06-r2-functional.mjs` | 11/15 | **15/15** | PR #55 证据目录探针 |
| PR #40 `r4-v06-functional.mjs` / `r4-v06-backup.mjs` | 8/8、8/8 | **8/8、8/8** | 同上 |
| 锁 / 重试探针 | 8/8、8/8 | **8/8、8/8** | 同上 |
| 同秒 1000 次压力 | 1000/1000 | **1000/1000**（19192ms，无残留，manifest/hash 一致） | 同上 |
| 三进程受控并发 | 1 成功 + 2 busy | **3 轮均 1 成功 + 2 busy**，唯一目录，无残留 | 同上 |
| `verify-recovery.mjs`（自建隔离 staging） | 13/13 | **连续 2 轮 13/13** | `node scripts/verify-recovery.mjs` |
| 新增离线测试在基线代码上 | — | 7/9 失败（RED），候选 9/9（GREEN） | `node --test test/s06-… test/memory-kernel-…` |
| `node scripts/check-all.mjs` | 399/399 | **408/408**，语法/补丁覆盖/隐私扫描/设计锁全过 | — |
| 发行一致性 | 55 + 36 文件 | **55 + 36 文件逐字节一致** | `node scripts/verify-patch-apply.mjs --local-archives <dir>` |
| AST 架构审计 | 441 节点 / 1110 边 / 2 循环 | **441 / 1110 / 2**，`forbidden=[]`、`expandedCycles=[]`、`architecture-boundaries=[]` | `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs …` |

候选 4 个核心模块在 overlay 与 staging 中 sha256 一致：`identity-memory-restore` `d8fccc3d471b673f…`、`identity-memory-store` `33404d288b65c4d0…`、`data-backup` `d36f0ecc3dfa542f…`、`long-term-memory` `c1cbcad4be4dc039…`；`memory-files-backup.mjs` 仍为 `40efc85bd8281d83…`，与基线逐字节相同。

## 5. 原有修复是否完整保留

- PR #51（R4-D06-R3）的全部修复保留：备份侧严格校验、缺当前文件时仍重放备份自身墓碑、畸形输入写前拒绝、普通恢复多文件原子性与无残留（X-05/06/07/07b/08/09/10 在候选上继续通过，PR #49 15/15）。
- 合法旧格式兼容、同文不同 ID 隔离（X-06、X-13）保留；正常运行读取路径的容量容忍、一次性迁移与自动修复落盘行为未改动。
- 既有锁、继任锁保护、半写 token 清理、`hashFile` 读流 close 等待与 Windows `rename` 有界重试实现所在文件未改动。

## 6. 回退方案

- 回退点：PR #51 `71054799ba47807504187a1fde5c822de5e2420c`。本分支相对基线只含一个提交，回退即整体回到该提交；不涉及数据格式变更，候选写入的 `dafeiyu.json` 与基线格式相同（version 3），旧版本可直接读取。
- 回退后 B-R3-1/2/3 将重新出现（对应 PR #55 的 X-01/02/03a/03b/04），恢复入口在遇到超容量或损坏活体时不得依赖 facade。
- 已用候选恢复过的目录无需再处理：恢复结果只包含合并后的合法快照，不产生候选专有文件。

## 7. 边界与未闭合项

- 未修改 `management/status`、锁定设计与 main 管理文档；不合并、不部署、不放行 T08/T13；未与 A04、G3 或其他候选合流。同任务编号另有在途 Draft PR #58（候选 `dbfd0f0`），本分支独立于其实现，未读取或合入其代码。
- 未接触任何生产记忆、真实 profile 或账号数据。
- 旧 Windows `EPERM` 偶发失败的根因仍未证实；本轮仅复验有界重试与清理行为，不宣告已解决。
- 观察项（未改动，供主控裁定）：(1) 正常运行读取路径在当前状态超容量时仍会在内存截断，后续任何保存都会固化截断结果，这是基线既有行为，本轮按"保留正常记忆读取"未改；(2) facade `restoreBackup` 与运行时周期读取之间没有互斥锁，并发时仍为后写者覆盖，与基线相同；(3) 旧 session 的识别沿用迁移规则（`memories` 为数组的对象），仅含 `deleted` 而无 `memories` 的文件不视为 store。
