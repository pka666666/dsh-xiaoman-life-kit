# R4-D06-R2 备份恢复缺陷修复报告（2026-12-30）

## 1. 任务与边界

- 任务编号：R4-D06-R2
- 仓库：`pka666666/dsh-xiaoman-life-kit`
- 独立分支：`codex/r4-d06-r2-backup-recovery`
- 代码基线：`3b5b6b55d97a9341cb021d7d66b38d3c030a3f69`（C06b，取 PR #40 退回候选）
- 退回依据：PR #40 的 R4-V06 独立验收报告与探针（报告提交 `141ee9b4ad732aa39f2906a8c5cd776f38ca99e5`）
- 环境：Windows、Node `v24.22.3`、Python `3.15.2`、PortableGit；所有恢复、备份、压力探针只使用独立临时目录和隔离 staging，不触碰生产 profile、记忆、账号或外发。
- 本分支从 C06b 独立开发，未合并、未部署、未修改锁定设计或 `management/status`，未与 C08 A04 合流。

## 2. 修复范围与结论

| 项 | 修复 | 状态 |
| --- | --- | --- |
| F4/F6 同文不同 ID 误删 | `mergeIdentityMemoryDeletionTombstones` 改为 ID 主键；只有墓碑或待恢复记录至少一方无 ID 时才按规范化文本回退 | 已修复 |
| 旧格式无 ID 墓碑与删除账本 | 保留无 ID 墓碑的文本匹配；双方删除账本取并集且不截断；合并结果重新经过现有 schema 校验 | 保持兼容 |
| B7 token 写入失败残留锁 | 记录本次调用由 `wx` 创建的锁文件对象；token 为空、部分写入或不可解析时仅在仍是同一文件对象时回收；重试成功 | 已修复 |
| 旧调用不得删除继任锁 | 完整 JSON 且 token 不匹配时保留继任锁；失败清理同样校验 token 或创建文件身份 | 已修复并补故障注入 |
| F7 `long-term-memory.restoreBackup` | 该公开 facade 在写入前读取当前身份存储，复用同一删除合并规则、重新校验合并结果并保留当前删除决定 | 已修复 |
| 隐私扫描失败 | 仅把文档里的裸 Actions run/job 数字 ID 改为完整 GitHub Actions URL；扫描规则与门禁未放宽 | 已修复 |
| `verify-recovery.mjs` 未 await | 隔离版本切换与回退的 `checkAsync` 改为 `await`，所有异步检查均在汇总前完成 | 已修复 |
| Windows 提交目录 EPERM（旧偶发复现） | `hashFile` 等待流 `end` 且 `close` 后才 resolve；提交目录重命名对瞬时 `EPERM/EBUSY/EACCES` 做有界重试且不替换已存在目标 | 已加固；底层根因仍不宣称已证实 |

### 状态所有权

本次没有改变记忆状态所有权：`identity-memory-restore.mjs` 仍是无存储、无调度的纯规则；普通恢复与冷回退继续由既有 `data-backup.mjs` 写入；`long-term-memory.mjs` 的 `restoreBackup` 仍在自身拥有的身份存储接口内合并并写回，没有新增写入者、第二套存储、跨层权限或删除语义旁路。C08 A04 的交叠范围未纳入本分支。

### 关键实现说明

- ID 墓碑只匹配同 ID；同文不同 ID 的合法未删除记录保留。无 ID 墓碑继续按规范化文本阻止旧格式同文复活；有 ID 墓碑也能阻止同文无 ID 旧记录复活。当前与备份双方账本均保留。
- 锁释放同时覆盖正常路径与 token 写入失败路径：先关闭本次 fd；若可解析 JSON 则严格比较所有者 token；仅在不可解析且本次确有 `wx` 创建记录、当前路径与创建时 `dev/ino` 一致时删除半写锁。继任者完整锁或替换后的新文件对象不会被旧调用删除。
- facade 恢复保留 `createdAt` 摘要字段，返回合并后实际写回结果的 `count/total/deleted`；当前身份文件损坏时在写入前 fail closed。
- 在 Windows runner 上两次 CI attempt 均复现同秒测试第二次备份在 `phase=commit` 得到 `EPERM`（staging 目录 rename 到正式目录），与旧 CI 失败位置一致。新增的等待读流 close 与有界 rename 重试只处理瞬时 Windows 文件系统错误，不覆盖已存在正式目录、不静默吞掉持续 EPERM；底层由何句柄/过滤驱动造成仍不宣称已证实，旧偶发问题保持开启。

## 3. 验证证据（均为隔离离线范围）

### 3.1 离线全量门禁

命令：`node scripts/check-all.mjs`

结果：**全部门禁通过**，exit 0。

- 语法检查：181 个文件通过
- 发行补丁覆盖检查：通过
- 隐私扫描：247 个文本文件，**0 处命中**
- 设计基线锁定检查：通过（锁定文档未修改）
- 离线测试：61 个测试文件，**396/396 PASS**（基线候选 388/388；新增 8 项回归）

### 3.2 PR #40 独立探针：基线 / 旧候选 / 新候选对照

同一套探针与相同 pinned 上游构建的 verified staging：

| 探针 | 基线 `0f4853bf9f7ce2001dd99f496f145f3d6c8024fc` | 旧候选 `3b5b6b55d97a9341cb021d7d66b38d3c030a3f69` | 新候选（本分支固定 HEAD，见 PR） |
| --- | --- | --- | --- |
| `r4-v06-functional.mjs` | 2/8（仅 F5/F6） | 5/8（F4/F6/F7 FAIL） | **8/8 PASS** |
| `r4-v06-backup.mjs` | 3/8（B3–B7 FAIL） | 7/8（B7 FAIL） | **8/8 PASS** |

关键观察：

- F4/F6 新候选恢复后保留 `mem-other-4` / `mem-other-6`，只移除并记录 `mem-deleted-4` / `mem-deleted-6`。
- F7 新候选 facade 恢复后 memories 为 `["mem-keep-7"]`，deleted 为 `["mem-deleted-7"]`。
- B7 新候选首次返回 `phase=lock, errorCode=EIO`，锁清理干净，随后重试 `ok=true`。
- B2 同秒压力 1000 次：1000 个备份目录、0 失败、无锁/暂存残留（约 11.6s）。
- B3/B8 继任锁保护、新鲜外来锁 busy、陈旧锁回收均通过。

### 3.3 扩展恢复探针

命令：`node scripts/verify-recovery.mjs --stage <verified-stage>`

结果：**12 PASSED, 0 FAILED**，包含新增断言：

- 锁 token 写入失败后清理自己的锁、重试成功、不删除继任锁
- 同文不同 ID 的未删除记忆在普通恢复、冷回退和公开 facade 恢复后均保留，当前删除决定仍生效
- 既有同秒 11 次、多进程互斥、陈旧 staging、普通/冷回退删除重放、outbox、约定、配置来源等全部继续通过
- 隔离版本切换与回退在汇总前 await 完成

### 3.4 发行补丁重放与架构门禁

命令：`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned-archives>`

- 补丁顺序应用通过：`dsh-dafeiyu-life@2.8.7` 55 个文件逐字节 LF 归一一致；`dsh-onebot-qq@0.12.1` 36 个文件一致
- `memory-runtime` 原生 ESM facade/kernel/adapter 集成通过；agreement runtime 通过；session rebind 通过
- AST 依赖图：`nodes=441, edges=1109, unresolved=0, external=666, dynamic=4, cycles=2`
- `forbidden=[]`、`expandedCycles=[]`、`architecture-boundaries=[]`
- 分类覆盖：`classified=132, unclassified=309, missingClassified=0`
- 新增边仅来自 `long-term-memory.mjs -> identity-memory-restore.mjs` 的既有删除规则复用，未引入禁止边或扩张循环

### 3.5 Windows CI

在独立 Draft PR 的固定 HEAD 上由 GitHub Actions `check-all (windows-latest)` 执行；具体 run/job 链接、失败与通过重跑记录见该 PR 的证据评论。本报告不把本地离线结果替代为 CI 成功。

### 3.6 旧 CI 偶发失败

[CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341) attempt 1 的底层根因仍未证实。本轮在修复分支的 Windows CI attempt 1/2 中于同一同秒测试复现 `phase=commit, errorCode=EPERM`（第二次备份 rename staging 目录失败），已补充 `hashFile` 等待 close 与有界 rename 重试作为 Windows 瞬时错误加固；**本分支仍不关闭旧偶发问题**，也不把 1000 次同秒压力通过或重试成功宣称为根因修复。

## 4. 文件变更

- `overlay/dsh-dafeiyu-life/lib/identity-memory-restore.mjs`：ID 主键与旧格式文本回退规则
- `overlay/dsh-dafeiyu-life/lib/memory-files-backup.mjs`：锁创建记录与失败清理所有权
- `overlay/dsh-dafeiyu-life/lib/memory-files-backup.mjs`：另含 hash 流 close 等待与提交目录瞬时 EPERM 有界重试
- `overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs`：facade `restoreBackup` 重放当前删除决定
- `patches/dsh-dafeiyu-life-final-sync.patch`：重生成上述文件的 final-sync 段并新增 `long-term-memory.mjs` 段
- `scripts/verify-recovery.mjs`：修复未 await 并增加上述隔离断言
- `test/s06-memory-restore.test.mjs`、`test/memory-backup.test.mjs`、`test/memory-kernel-characterization.test.mjs`：补充同文异 ID、旧格式墓碑、半写锁、继任锁、瞬时 rename EPERM 重试、facade 回归
- `docs/S06_BACKUP_RECOVERY_20261230.md`、`docs/PROJECT_PROGRESS.md`：仅修正裸 Actions 数字 ID 为完整 URL；`docs/R4_D06_R2_REPAIR_REPORT_20261230.md` 为本报告

注：final-sync 补丁中 2 处 `git diff --check` 的空白提示是 unified diff 空上下文行的必要单空格前缀，不是产品文件尾随空格；未放宽 Git 空白规则。

## 5. 回退与未覆盖

- 回退点：回退本分支提交到基线 `3b5b6b55d97a9341cb021d7d66b38d3c030a3f69` 即可；没有数据格式迁移、配置变更、删除账本格式变更或外部副作用。
- 未覆盖：生产 Host、真实 profile 恢复、真实渠道、S15/S16 联合实机；C08 A04 组合需另行独立复验。本分支不宣称 T08/T13 已完成、不合并、不部署。
