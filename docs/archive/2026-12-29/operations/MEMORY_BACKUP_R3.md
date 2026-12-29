# 记忆文件每日备份（life 插件内置）

已集成进修改后的 life 插件：每天在用户设定时间，把 life 与 DSH 人设相关的全部记忆文件/目录完整备份到用户指定文件夹。在 life 管理中心 **「数据备份」** 页面的 **「🗂️ 记忆文件每日备份」** 区域配置。

## 设置与调度

- **开关**：`memoryFilesBackupEnabled`（默认 `false`；我们的实例为 `true`）。
- **每天备份时间**：`memoryFilesBackupTime`，`HH:MM`（24 小时制、本机时区，默认 `04:00`）。
- **记忆文件备份目录**：`memoryFilesBackupDirectory`，本机绝对路径（保存时由 `requireBackupDirectory` 验证存在/可创建、不是盘符根目录、非 UNC、可写）。与业务备份的 `backupDirectory` 相互独立。
- **保留最近 N 天**：`memoryFilesBackupKeepDays`，整数 1–3650（默认 30，含今天，本机自然日）。
- **保存并应用**：`POST /api/bili-duty/data-backup/memory-files/settings`（仅本机同源）→ 校验时间/目录/天数 → `persistCfg` 写入插件 `config.json` 并尽力镜像到 DSH 原生设置（`memoryFilesBackupEnabled / memoryFilesBackupTime / memoryFilesBackupDirectory / memoryFilesBackupKeepDays` 同时出现在 Config schema 中）→ 若开启且目录已设置，立即按保留天数清理旧日期备份 → 若开启且今天已到设定时间且今天还没跑过，立即补跑一次。
- **进程内调度**：life 插件每 30 秒检查一次（挂载 15 秒后先检查一次）。`isMemoryFilesBackupDue({now,time,state})`：时间合法、今天还没尝试过、并且当前时间 ≥ 设定时间 → 执行一次。当天成功或失败都会记 `lastAttemptDay=today`，当天不重复尝试；失败可在设置里点「立即备份一次」手动重试。如果到点时 DSH 没开，下一次可用时（当天内）会补跑一次。
- **状态**：`<stateDir>/memory-files-backup-state.json`：`lastAttemptDay/At`、`lastSuccessDay/At`、`lastStatus`（idle/running/ok/completed_with_errors/error）、`lastError`、`lastBackupDir`、`lastFiles`、`lastBytes`、`lastDurationMs`、`lastTrigger`。
- **UI**：数据备份页「记忆文件每日备份」：开关、`<input type="time">`、保留最近天数（`<input type="number" min="1" max="3650">`）、目录输入框 +「保存并应用」、状态文字（开启/关闭、时间、保留天数、目录、最近成功文件数/大小、最近失败、最新备份目录）、「立即备份一次」「刷新状态」。
- **API**：
  - `POST /api/bili-duty/data-backup/memory-files` → `{ok, enabled, time, directory, keepDays, state, latest}`
  - `POST /api/bili-duty/data-backup/memory-files/settings` → `{enabled?, time?, directory?, keepDays?}` → 校验并保存，返回 `{..., pruned:[被清理的旧备份目录名]}`
  - `POST /api/bili-duty/data-backup/memory-files/run` → 立即强制备份一次（受并发/恢复互斥保护）

## 备份布局

```text
<memoryFilesBackupDirectory>\
  2026-12-28_040000\
    manifest.json          本次文件清单：相对路径、字节数、sha256、方法、跳过项、错误、totals、restoreHint
    files\
      .dsh\bili-duty\life-memory\...      情绪、候选、episodic-v1.sqlite3 快照、archive、details...
      .dsh\bili-duty\memory-policy\...    QQ 桥 qq-bridge.sqlite 快照、audit.jsonl 等
      .dsh\bili-duty\long-term-memory\... 长期记忆
      .dsh\bili-duty\life-episodes\ · life-episode-sessions\ · life-decision-traces\ · life-agent-events\ · life-opportunities\ · life-shared-bili-links\
      .dsh\bili-duty\embedding-memory-index\（可重建的向量索引）
      .dsh\bili-duty\main-session-memory.json、autonomous-planner.json、neural-recall-activity.json、life-action-records.json、
                     personality-evolution\、social-relationships\、meme-memory.sqlite3、life-willingness-admission.json、
                     character-identity.json、seen.md
      .dsh\persona-memory\（persona-memory.db / persona-vectors.db 快照与配置；不含其 backup\ 旧备份）
      .dsh\persona-memory.json、.dsh\storages\dsh-persona-dafeiyu\、.dsh\memewiki.json
      workspace\<人设文件所在目录名>\<人设文件名>.md
  2026-12-27_145303\ ...
  .memory-backup.lock      仅运行期间存在（并发锁）
```

共 25 个源（24 个 life/DSH 记忆源 + 1 个人设文件 `cfg.personaFile`）。

- **SQLite 一致性快照**：所有 `.sqlite` / `.sqlite3` / `.db` 用 `node:sqlite` 的在线 `backup()` 生成完整单文件库（包含 WAL 中尚未 checkpoint 的数据），不直接拷贝 `-wal` / `-shm` / `-journal` 伴随文件。
- **原子落盘**：先写到 `.staging-*`，全部文件、清单写完后才改名为正式目录；失败自动清理临时目录，不留半成品正式目录。
- **并发锁**：同目录同时只允许一个备份；超过 6 小时的陈旧锁会被回收；与业务备份/恢复互斥（`portableRestoreBusy/autoBackupBusy/manualBackupBusy/disasterPending/migrationPending` 时跳过）。
- **保留策略**：`pruneMemoryBackups({destination, keepDays, now})` 按本机自然日保留今天及之前共 `keepDays` 天（`cutoffDay = 今天 - (keepDays-1)`），日期早于 `cutoffDay` 的 `YYYY-MM-DD_HHmmss`（含 `-2` 这类重名后缀）目录直接删除；手动目录/其他命名一律不碰；`keepDays<1` 或目录不可读时不做任何删除。插件默认 30 天，在每次备份成功后与保存设置后执行；备份失败不会触发清理。独立 CLI 仍可用 `--keep-days N`（0=不清理）。
- **不做的事**：不备份 DSH 原生 `sessions\` 会话记录、`.credentials.yaml`、B 站凭据、日志/缓存/模型文件。

## 可选独立 CLI

`scripts/memory-backup.mjs` 只是同一核心模块（`overlay/dsh-dafeiyu-life/lib/memory-files-backup.mjs`）的命令行封装，用于手动备份、离线测试或旧式 Windows 任务；日常自动备份已由 life 插件内置调度负责，**不要同时注册 Windows 任务，否则同一天可能各跑一份**。

```powershell
# 手动备份一次（独立配置格式，见 examples/config/memory-backup.example.json）
node scripts/memory-backup.mjs --config <config.json>
# 仅当明确要交给 Windows 任务计划程序时：
node scripts/memory-backup.mjs --config <config.json> --install-task
node scripts/memory-backup.mjs --config <config.json> --status
node scripts/memory-backup.mjs --config <config.json> --uninstall-task
```

`examples/config/memory-backup.example.json` 仅是独立 CLI 的配置模板（含 sources）；life 插件内置备份不需要它，源列表由插件按 `stateDir` / `personaFile` 动态生成。

## 恢复

1. 先完全退出 DSH（避免 SQLite/JSON 正在写入时被覆盖）。
2. 把备份里的 `files\.dsh\...` 按原相对路径复制回 `D:\AI\xiaoman-data\.dsh\...`；把 `files\workspace\...` 复制回对应工作区文件。
3. **SQLite 恢复**：用快照里的单文件 `.sqlite/.sqlite3/.db` 覆盖原库，并先删除原库旁边的 `-wal` / `-shm` 伴随文件，避免旧 WAL 残留导致不一致。
4. 重新启动 DSH 并核对记忆。

## 离线测试

- `test/memory-backup.test.mjs`（6 项）：核心模块的配置校验（时间/绝对路径/越界/互相包含）、完整备份（活跃 WAL 数据库快照含未 checkpoint 行、跳过伴随文件与排除目录、sha256 校验、重名不覆盖）、并发锁与陈旧锁回收、`keepDays` 保留策略（含自然日边界 / `keepDays=1` / 手动目录不删 / 非法 0 不删）、计划任务 wrapper 内容。
- `test/plugin-memory-backup.test.mjs`（5 项）：动态源列表（25 源、persona 归属 `workspace/<目录>/<文件>`）、空目录报错与合法配置、到期判定（未到点/到点/当天已尝试/次日/错过补跑/非法时间）、状态文件原子读写与损坏回退、life 配置 schema/defaults/clamp、进程内定时调度、设置/状态/立即备份路由、管理中心面板控件接线。
