# R4-D06-R3 备份恢复再次退回修复报告（2026-12-31）

## 1. 任务与边界

- 任务编号：R4-D06-R3
- 仓库：`pka666666/dsh-xiaoman-life-kit`
- 独立分支：`codex/r4-d06-r3-backup-recovery`
- 固定代码基线：`94ceea8484a89f03cb94ebca728b26df61e1e5ad`（PR #42 HEAD，C06c）
- 退回依据：PR #49 的《R4-V06-R2 独立复验结论》固定提交 `077015b61920490250ee659a04a60faf9e831395`
  - 阻断 B-R2-1：备份自身删除账本与 `memories` 重叠时，当前身份文件缺失（普通恢复）或当前删除账本为空（冷回退）会复活已删除记忆。
  - 阻断 B-R2-2：普通恢复与冷回退接受空文本、缺字段、`null` 等畸形身份行，与公开 facade 的严格行级校验不一致。
  - 观察项：`scripts/verify-recovery.mjs` 多进程并发用例缺少启动栅栏与足够载荷，偶发出现两个成功。
- 环境：Windows、Node `v22.23.4`（与 CI Node 24 记录区分）、Python 3.13、PortableGit；全部恢复/备份/压力探针只使用独立临时目录和隔离 staging，不触碰生产 profile、记忆、账号或外发。
- 本分支从固定基线独立开发；未修改锁定设计、`management/status` 或 main 管理文档；未与 C08/A04 合流；未部署、未放行 T08/T13。

## 2. 修复内容

### 2.1 三种恢复入口共用一套删除与校验规则

新增纯规则 `restoreIdentityMemorySnapshot(current, incoming)` 与 `validateIdentityMemoryStructure(raw)`（`overlay/dsh-dafeiyu-life/lib/identity-memory-restore.mjs`）：

- 先对当前快照（可缺失）与备份快照执行同一严格结构与行级校验，再合并删除账本，最后校验合并结果；任一侧损坏都在合并/暂存/写入前 fail closed。
- 当前快照缺失（`null`）或当前 `deleted` 为空时，仍把备份自身 `deleted` 作为删除决定应用到备份 `memories`；不再因为“当前没有删除记录”跳过。
- 保留既有 ID 主键规则：带 ID 墓碑只按同 ID 命中，同文不同 ID 的合法未删除记忆保留；合法旧格式（version 2、无 ID 记录/墓碑、无 `tags`）继续按规范化文本兼容并保留原版本字段。
- 删除账本并集保持当前侧优先去重、不静默截断；合并后再次受容量与 8MB 限制约束，超限则拒绝而非写畸形状态。

三处入口统一调用该规则：

1. 普通恢复：`data-backup.mjs` 的 `restoreIdentityMemoryContent` 不再以 `existsSync(path)` 决定是否合并；当前身份文件缺失时按空当前快照处理，备份自身删除决定始终重放；合并结果在 staging 前再次校验。
2. 冷回退：`protectMemoryRollbackFiles` 不再以 `live.deleted.length` 作为合并条件；只要目标包含身份记忆文件，就校验当前（存在时）与备份并执行同一合并，当前文件缺失或账本为空同样过滤自身已删除条目。
3. 公开 facade：`long-term-memory.mjs` 的 `restoreBackup` 改用同一 `restoreIdentityMemorySnapshot`，仍先读取当前存储（损坏时 fail closed）、合并、再经 `validateIdentityMemoryBackup` 校验后写回。

### 2.2 严格行级校验单一实现

- `identity-memory-store.mjs` 的 `validateIdentityMemoryBackup` 改为调用共享 `validateIdentityMemoryStructure`；容量/字节常量也从共享模块导出，避免两套阈值漂移。保持原有错误类别与合法旧格式兼容。
- `data-backup.mjs` 的 `validateIdentityBackupContent` 调用同一结构与行级校验，并继续执行 `validateSelfRecordRows` 与文件字节上限；因此 `inspectLifeMemoryBackup`、`restoreLifeMemoryBackup`、`restoreBackupFiles` 与 `protectMemoryRollbackFiles` 对空文本、缺字段、`null`、超长文本、非法 `tags` 等输入统一拒绝。
- 普通恢复对损坏备份/当前身份/畸形行在 staging 前拒绝，不产生临时文件残留；冷回退在返回目标文件前拒绝，不改变活体状态；公开 facade 行为保持不变。

### 2.3 并发验证脚本启动栅栏

- `scripts/verify-recovery.mjs` 多进程互斥用例改为：先预加载模块并写入 ready 文件，父进程等待三方就绪后写同一 barrier 文件释放竞争；使用独立 16MiB 载荷让胜出方持有锁期间其余进程真实竞争；仍断言恰好 1 个成功、2 个 busy、仅 1 个备份目录、manifest 与哈希一致、无锁/暂存残留。
- 同一脚本补充真实 staged 模块断言：普通恢复缺当前身份文件、冷回退空当前账本时备份自身删除账本生效；畸形身份行在 inspect、普通恢复、冷回退统一拒绝且不写活体、无临时残留。

### 2.4 状态所有权与既有修复

- 状态所有权未改变：`identity-memory-restore.mjs` 仍是无存储、无调度的纯规则；普通恢复与冷回退仍由既有 `data-backup.mjs` 在 staging/回退目标上写入；公开 facade 仍由 `long-term-memory.mjs` 拥有的身份存储接口写回；未新增写入者、第二份存储或绕过删除语义的旁路。
- 既有锁修复、继任锁保护、半写 token 清理、`hashFile` 读流 close 等待与 Windows `rename` 有界重试均保留；`memory-files-backup.mjs` 在基线与本候选 sha256 一致（`40efc85bd8281d833d5c3002e46e4d235b860f078bec35b55c975fbce6903e08`），未回退。
- 旧 `EPERM` 偶发失败的底层根因仍未证实；本轮仅维持有界重试与可观测行为验证，不宣告该问题已彻底解决。

## 3. 验证证据（隔离离线/真实 Windows 文件系统范围）

### 3.1 新增四项失败反例 RED → GREEN

同一套 PR #49 独立探针（`r4-v06-r2-functional.mjs`）分别跑固定基线与本候选的 verified staging：

| 反例 | 基线 `94ceea8484a89f03cb94ebca728b26df61e1e5ad` | 本候选固定 HEAD（PR 评论记录） |
| --- | --- | --- |
| F-R2-06 冷回退空当前账本重放备份自身删除 | FAIL：`mem-x` 复活 | **PASS**：`memories=["keep-x"]`、`deleted=["mem-x"]` |
| F-R2-07 普通恢复缺当前身份文件重放备份自身删除 | FAIL：`mem-y` 复活 | **PASS**：`memories=["keep-y"]`、`deleted=["mem-y"]` |
| F-R2-14 普通恢复拒绝畸形身份行 | FAIL：`bad-empty`/`bad-missing` 写入活体 | **PASS**：inspect 与 restore 均拒绝，活体未变 |
| F-R2-15 冷回退拒绝畸形身份行 | FAIL：账本非空/为空两种场景均接受畸形行 | **PASS**：两种场景均拒绝，无畸形输出 |
| 汇总 | 11/15（4 失败） | **15/15 通过** |

### 3.2 PR #40 与 #49 全部独立探针复跑（本候选）

| 探针 | 结果 |
| --- | --- |
| PR #40 `r4-v06-functional.mjs` | 8/8 通过 |
| PR #40 `r4-v06-backup.mjs` | 8/8 通过 |
| PR #49 `r4-v06-r2-functional.mjs` | 15/15 通过 |
| PR #49 `r4-v06-r2-lock.mjs` | 8/8 通过 |
| PR #49 `r4-v06-r2-retry.mjs` | 8/8 通过 |
| PR #49 `r4-v06-r2-stress.mjs` | 1000/1000 同秒备份，manifest/hash 全一致，无残留 |
| PR #49 `r4-v06-r2-concurrency.mjs` | 受控 3 进程严格 1 成功 + 2 busy，仅 1 个备份目录，manifest 正常 |

### 3.3 仓库离线门禁

命令：`node scripts/check-all.mjs`

- 语法检查：182 个文件通过
- 发行补丁覆盖检查：通过
- 隐私扫描：通过（0 命中）
- 设计基线锁定检查：通过（锁定文档未修改）
- 离线测试：62 个测试文件，**399/399 PASS**（基线候选 61 文件 396/396；新增 `test/s06-restore-consistency.test.mjs` 3 项纯规则/校验收敛回归）

### 3.4 `verify-recovery.mjs` 真实隔离 staging

命令：`XIAOMAN_UPSTREAM=<pinned-upstream> node scripts/verify-recovery.mjs`

- 连续 4 次运行均 **13 PASSED, 0 FAILED**（含修复后的带栅栏多进程互斥、既有锁/继任锁/同秒/陈旧 staging/删除重放/同文异 ID/outbox/约定/配置来源/版本回退，以及新增的缺当前文件/空账本与畸形行统一拒绝断言）。

### 3.5 发行补丁与 AST 门禁

命令：`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned-archives>`

- `dsh-dafeiyu-life@2.8.7` 55 个文件、`dsh-onebot-qq@0.12.1` 36 个文件与 overlay 逐字节 LF 归一一致
- agreement runtime、memory runtime、session rebind 探针通过
- `ast-regressions`：`forbidden=[]`、`expandedCycles=[]`；`architecture-boundaries=[]`
- AST 依赖图：`nodes=441, edges=1110, unresolved=0, external=666, dynamic=4, cycles=2`（相对基线新增 `identity-memory-store/data-backup/long-term-memory -> identity-memory-restore` 的共享纯规则边，无禁止边或异常循环）
- 分类覆盖：`classified=132, unclassified=309, missingClassified=0`

### 3.6 Windows CI

在独立 Draft PR 的固定 HEAD 上由 GitHub Actions `check-all (windows-latest)` 执行；run/job 链接与结果记录在 PR 证据评论中。本报告不以本地离线结果替代 CI 结论。

## 4. 文件变更

- `overlay/dsh-dafeiyu-life/lib/identity-memory-restore.mjs`：共享严格结构/行级校验、`restoreIdentityMemorySnapshot` 统一恢复规则
- `overlay/dsh-dafeiyu-life/lib/identity-memory-store.mjs`：复用共享校验与阈值常量
- `overlay/dsh-dafeiyu-life/lib/data-backup.mjs`：普通恢复与冷回退始终重放备份自身删除账本并统一校验
- `overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs`：facade 恢复改用共享规则
- `patches/dsh-dafeiyu-life-final-sync.patch`：按现有补丁链重生成 final-sync 层，含上述 4 个文件差异
- `scripts/verify-recovery.mjs`：并发用例启动栅栏与 16MiB 载荷；新增删除/校验回归断言
- `test/s06-restore-consistency.test.mjs`：新增共享规则与校验一致性纯规则测试
- `test/memory-kernel-characterization.test.mjs`：facade 测试上下文注入新的共享恢复规则
- `docs/R4_D06_R3_REPAIR_REPORT_20261231.md`：本报告

## 5. 回退与未覆盖

- 回退点：回退本分支提交至固定基线 `94ceea8484a89f03cb94ebca728b26df61e1e5ad` 即可；无数据格式迁移、配置变更、删除账本格式变更或外部副作用。
- 未覆盖：生产 Host、真实 profile 恢复、真实渠道、S15/S16 联合实机与 C08/A04 组合；旧 Windows CI 偶发 `EPERM` 根因仍未证实；本候选不宣称 T08/T13 已完成、不合并、不部署。
