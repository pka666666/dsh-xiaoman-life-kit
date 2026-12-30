# S06 备份恢复与偶发失败专项报告（2026-12-30）

## 1. 范围与基线

- 仓库：`pka666666/dsh-xiaoman-life-kit`
- 独立候选分支：`codex/s06-backup-recovery-20261230`
- 独立 worktree：`D:/WB/Temp/automation-2026-12-30-01-34-03/wt-s06-backup-recovery`
- 基线：`0f4853bf9f7ce2001dd99f496f145f3d6c8024fc`（基础设施及故障恢复专项提交）
- 本专项只处理普通长期身份记忆恢复链、备份锁所有权和备份失败诊断；不修改记忆内核、不修改锁定设计、不改变自主生活节律、不合并 main、不部署生产、不修改生产数据。
- 会话 08 负责的记忆派生和主动行为回归不在本分支重复实施。

开工前已核对 `README.md`、`docs/PROJECT_WORK_RULES.md`、`docs/xiaoman/` 四份锁定设计、`docs/PROJECT_PROGRESS.md`、`docs/ARCHITECTURE_MIGRATION_LEDGER.md`、`docs/MEMORY_BACKUP.md`、`docs/INFRA_RECOVERY_VERIFICATION_20261230.md` 及 T07 联合回放验收记录。

## 2. 结论摘要

1. **普通恢复缺陷已复现并修复。** 修复前，`restoreLifeMemoryBackup` 经 `restoreBackupFiles` 直接覆盖 `long-term-memory/dafeiyu.json`，当前删除账本被旧备份清空，导致已删除身份记忆复活。隔离真实文件系统探针在修复前真实失败于 `deleted identity memory resurrected by ordinary restoreLifeMemoryBackup`；修复后通过。
2. **修复没有用 facade 或冷回退代替普通入口。** 新断言直接调用 `dataBackup.restoreLifeMemoryBackup(dataDir, oldBundle)`，再读取真实恢复后的身份记忆文件，核对已删除项不存在、墓碑保留、未删除项保留。
3. **CI 首次失败根因仍未确认。** [CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341) attempt 1 的直接失败点是 `test/memory-backup.test.mjs:147` 同秒 10 次备份循环中的 `assert.equal(r.ok, true)` 得到 `false`。原日志没有保留返回对象的 `reason/errorCode`，因此不能把锁所有权修复、重试成功或本地压力通过宣称为该偶发的根因修复。
4. **锁所有权缺口是真实局部缺陷。** 旧实现无论锁是否仍归当前备份所有，都在 `finally` 中删除锁文件；在陈旧锁回收或异常竞态下可能删除继任所有者锁。本分支增加 owner token，仅释放自己的锁。
5. **新增分阶段诊断和故障注入。** 备份失败现在返回 `phase`、`errorCode`，同秒测试失败会输出完整结果对象；rename 注入 `EPERM` 时验证 `phase=commit`、暂存清理和锁清理。

## 3. 普通长期身份记忆恢复修复

### 3.1 调用链

真实普通入口：

```text
restoreLifeMemoryBackup
  -> restoreBackupFiles
    -> long-term-memory/dafeiyu.json 特殊恢复
      -> restoreIdentityWithCurrentDeletions
        -> mergeIdentityMemoryDeletionTombstones(current, incoming)
```

冷回退仍使用：

```text
protectMemoryRollbackFiles
  -> mergeIdentityMemoryDeletionTombstones(live, incoming)
```

普通恢复和冷回退现在共享同一份纯规则实现，避免删除语义漂移。该模块不持有存储、不调度任务、不调用模型，也不改变记忆写入内核。

### 3.2 删除规则

- 合并当前文件与旧备份双方的 `deleted` 墓碑。
- 以 `id` 为主键；旧格式无 ID 时以规范化文本为键。
- 旧备份中的记忆只要命中任一方墓碑，即从恢复结果移除。
- 无当前删除记录时，旧备份内容不被额外删减。
- 合并结果在暂存前重新经过现有身份记忆 schema 校验；不静默截断墓碑。

### 3.3 真实隔离验证

`scripts/verify-recovery.mjs` 在完整 pinned 发行树中增加普通入口断言：

- 调用 `restoreLifeMemoryBackup(dataDir, oldBundle)`。
- `mem-deleted-1` 不得出现在恢复后的 `memories`。
- `mem-deleted-1` 必须仍出现在恢复后的 `deleted`。
- `mem-keep-1` 必须保留。

修复前该探针失败，修复后通过。此为隔离真实文件系统证据，不是生产实机证据。

## 4. [CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341) 首次失败检查

| 项目 | 记录 |
| --- | --- |
| run | [Actions run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341) |
| attempt 1 job | [attempt 1 job](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341/job/162948559585) |
| 分支 | `codex/t07-joint-replay-20261230` |
| HEAD | `c5b3399585d95520dbb6e1817dc16237dfe6de7d` |
| 平台 | `windows-latest`，Node 24 |
| 失败步骤 | `Syntax, patch coverage, privacy scan, offline tests` |
| 后续步骤 | pinned patch、AST 步骤均被跳过 |
| attempt 2 | 未改代码，重跑通过；不能作为根因修复证据 |

GitHub Actions API 可核对 job 元数据和步骤结论；当前无仓库管理员权限下载 job logs。仓库已有 T07 回填记录保存了失败位置与 `r.ok=false`，但没有底层返回对象。

已检查的实现路径：

- **锁**：`wx` 排他创建；活跃锁返回 busy；超过 6 小时回收陈旧锁。新增 token 所有权释放，避免旧调用删除新所有者锁。
- **命名**：同秒使用 `stamp`、`stamp-2`…；latest 摘要有数值后缀排序。此问题已由基础设施专项修复。
- **staging**：`mkdtempSync` 创建全新目录，不复用崩溃残留；异常退出由 `finally` 清理本次暂存。
- **提交**：manifest 完整写入后 `renameSync` 原子提交；本次新增 `commit` 阶段和错误码。
- **并发**：沿用单锁，不增加并行提交；锁 busy 是预期结果而不是异常。
- **残留清理**：本次失败清理自己的 staging 和 lock；陈旧 staging 仍由成功提交后的既有回收逻辑处理。

### 未确认项

无法从现有证据判断 attempt 1 是锁竞争、rename、源文件读取、manifest 写入、清理失败还是其他异常。新增诊断用于后续 Windows runner 再次失败时定位；本专项不把推测写成根因。

## 5. 验证结果与证据等级

| 验证 | 结果 | 证据等级 |
| --- | --- | --- |
| `node scripts/check-all.mjs` | 4/4 门禁通过；61 个测试文件；388/388 PASS；隐私扫描与设计指纹通过 | L0 离线测试 |
| `node scripts/verify-recovery.mjs` | 隔离 staging 91/91 一致；恢复探针 9 PASS / 0 FAIL；隔离版本切换与回退 PASS | 隔离真实文件系统 |
| 同秒备份压力 | 1000 runs / 0 failed / 1000 dirs | 隔离真实文件系统压力 |
| `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs` | Life 55 文件、OneBot 36 文件逐字节 LF 归一一致 | pinned 发行补丁链 |
| AST 发行依赖图 | 441 nodes、1108 edges、0 unresolved、666 external、4 dynamic、2 historical cycles；禁止边和扩张循环为空；132 classified、309 unclassified、0 missingClassified | pinned 发行 AST 静态证据 |
| 候选分支 Windows CI | 待推送后触发并记录 | 未执行 |
| 生产 Host / 生产数据恢复 | 未执行 | 未覆盖 |

补充回归：

- `test/s06-memory-restore.test.mjs`：4 项纯规则测试。
- `test/memory-backup.test.mjs`：锁所有者不能互删、自己的锁可释放、rename 失败阶段/错误码/暂存与锁清理。
- 同秒测试断言改为输出完整结果对象，避免下一次只剩 `false`。

## 6. 发行一致性

仅向 `patches/dsh-dafeiyu-life-final-sync.patch` 追加本专项文件段：

- `lib/data-backup.mjs`
- `lib/identity-memory-restore.mjs`
- `lib/memory-files-backup.mjs`

同时修正既有 `qq-proactive-outbox.mjs` hunk 计数，使补丁可解析。未用整份补丁覆盖其他专项内容。`verify-patch-coverage.mjs`、`git apply --check`、完整 pinned 包重放及 AST 门禁均通过。

`git diff --check` 报告的 4 条 `patches/dsh-dafeiyu-life-final-sync.patch` trailing whitespace，均位于 unified diff 的空白上下文行：这些行必须以单个空格作为行首标识，否则会改变补丁语义或使其失效。未删除这些必要字符，也未修改 Git 空白规则。

## 7. 未覆盖与后续建议

- 候选分支 Windows CI 尚未执行；推送后需记录新 run 的链接和结论。
- 上述 [CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341) attempt 1 的底层根因未确认，T13 的“同秒备份偶发根因”不能标记关闭。
- 1000 次同秒压力通过不能证明 Windows runner 偶发已消失；若再次失败，应以新增 `phase/errorCode` 和完整断言对象定位。
- 未做生产 Host、生产 profile、真实恢复演练、S15/S16 联合实机验收。
- 不合并 main、不部署；候选是否进入集成由所有者审查后决定。
