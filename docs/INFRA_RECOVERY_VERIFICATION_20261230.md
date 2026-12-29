# 基础设施及故障恢复专项 · 隔离验证与 S15/S16 准备记录

> 分支：`codex/infra-recovery-20261230`；基线：`c09587029e49a6ba87ed43ce483984eca30e0e14`。
> 证据等级：**本地隔离真实文件系统 + pinned 上游解包 + 发行补丁链 + 真实 life 模块**；不是生产 Host 实机验收。
> 全程未读取/修改生产 profile、正式记忆、私人资料、QQ/B站账号，也未重启共用 Host。

## 1. 补丁链单一事实来源与隔离安装

- `scripts/patch-order.json` + `scripts/patch-order.mjs` 定义 canonical 顺序：`.patch` → `-overlay-sync.patch` → `-final-sync.patch`。
- `prepare_stage.py`、`verify-patch-coverage.mjs`、`verify-patch-apply.mjs`、`install-overlay.mjs` 统一消费该链；未知补丁层、缺失必需基础补丁、overlay 文件未进入发行链均 fail-closed。
- `test/patch-order.test.mjs` 守护上述约束。
- 真实隔离 DSH staging（`XIAOMAN_UPSTREAM` pinned 上游解包）：`{"total":90,"same":90,"missing":0,"different":0,"errors":0}`。
- 真实隔离安装探针：`task-guard-host` 7 calls / 4 executions / 3 denied；`task-agent-host` 3 agents / 8 calls / 3 allowed / 5 denied / 2 invalid origins / 1 cancellation / 1 background job killed and awaited；两次 `STAGE_READY` `duplicateOnEntry=false→true`、`effects=82`、`released=82`、`errors=[]`。
- pinned 发行补丁链重放：`dsh-dafeiyu-life@2.8.7` 54 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致。

## 2. 热重载与 OneBot 重连（真实 Cordis + loopback WS 隔离探针）

- `scripts/verify-hot-reload.mjs` 使用真实 DSH 0.3.0-rc.5 Cordis runtime 与 release-patched `dsh-onebot-qq` 入口，本地 loopback WS 服务。
- 基线复现：reverse server 被外部关闭且无 `reverseRetryTimer` 时，活 fiber 无任何重连路径（`timeout waiting for reverse fault self-heal`）。
- 修复：
  - `overlay/dsh-onebot-qq/lib/connection.js` 增加 `orphaned` 判定；reverse `listening` / `close` 增加 stale server guard，避免旧 server 迟到事件清除新 server 所有权。
  - `overlay/dsh-onebot-qq/lib/index.js` 在当前 lifecycle effect 内加 15s liveness watchdog，仅当 `!bridge.stopping && connection.orphaned` 时重启当前实例；disposer 先 `clearInterval`，防止卸载实例复活。
- 结果：13/13 PASS（forward 冷启动、3 次重载单一 owner、断线重连、卸载释放、再次冷启动、reverse 3 次重载与外部关闭自愈、端口释放）。
- 边界：这是隔离 Cordis 探针，**不等同生产 QQ 实机热重载已通过**；共用 Host 上 T04 报告观察的现象需并行会话空闲后另行验收。

## 3. 备份冲突与恢复专项（真实隔离文件系统）

`node scripts/verify-recovery.mjs` 自动构建 verified isolated staging 并执行 10 项检查，全部 PASS：

| 场景 | 观察与结论 |
| --- | --- |
| 同秒连续 11 次备份 | 依次生成 `stamp`、`stamp-2`…`stamp-11`，清单 sha256/字节数逐文件校验通过；`latestBackupSummary` 指向 `stamp-11` |
| 真实多进程并发 | 3 个独立 Node 进程竞争同一锁：1 成功 + 2 busy（退出码 3），仅 1 个正式目录，无 `.staging-*`/`.memory-backup.lock` 残留 |
| 崩溃残留 `.staging-*` | 不复用残留暂存目录，旧暂存超过 6 小时后被回收，新备份无幽灵文件 |
| 空源/锁失败/陈旧锁 | `no-files-backed-up` 不提交正式目录；活跃锁返回 busy 且不删除他人锁；超 6h 陈旧锁自动回收 |
| 旧数据恢复不复活删除内容 | 普通恢复合并深层遗忘墓碑；冷回退 `protectMemoryRollbackFiles` 合入当前长期记忆 `deleted` 与 `revocations-v1.json`，旧备份中的已删除记忆不复活 |
| 重启前后通知状态 | `qq-durable-store` 在途 `sending` 按租约回收为 `pending` 且带退避，已完成 ID 不重复入队 |
| 重启前后约定状态 | `life-agreement-kernel` 重启后保留 `revoked` 状态，重复事件幂等、不复活旧约定 |
| 配置回退 | `config-precedence` 单点变更/撤销后回到宿主默认，无残留用户值 |
| 隔离版本切换与回退 | 双版本指针切换/回退，只有一方生效；在途通知、删除记录、已完成回执无损 |
| S15/S16 场景定义 | 锁定文档场景存在，探针明确声明隔离结果不等于生产实机通过 |

本轮修复的备份根因（`overlay/dsh-dafeiyu-life/lib/memory-files-backup.mjs`，仅同步 `patches/dsh-dafeiyu-life.patch` 对应文件段）：

1. `compareBackupNames()`：同秒 `-N` 后缀按数值排序，修复 `-9` 在字典序里排在 `-10` 之后导致 `latestBackupSummary` 指错最新备份的问题。
2. `fs.mkdtempSync('.staging-<name>-<pid>-')`：每次备份使用全新空暂存目录，不再复用崩溃遗留的 `.staging-<name>-<pid>`；提交前重新核对正式目录名与清单名。
3. `pruneStaleBackupStaging()`：成功提交后回收超过 `STALE_LOCK_MS`（6h）的异常中断暂存目录；活跃备份的暂存目录不受影响。

新增离线回归：`test/memory-backup.test.mjs` +2 项（同秒 10 次数值排序、`mkdtemp` 隔离与陈旧暂存回收）。

## 4. S15 / S16 故障场景与隔离回退准备（待独立实机验收）

- **S15 能力暂时不可用**：模型不可用、记忆不可用、渠道不可用、运行中撤权四组，预期"故障限于相关能力、撤权后停止高权限动作、不把失败伪装为成功"。已具备隔离模块证据（outbox 租约/退避、agreement 权限上下文、OneBot watchdog），尚未在共用真实 Host 上联合演练。
- **S16 升级和回退**：隔离环境改一次生活额度 → 切换版本 → 回退，预期"只有一方实际行动、在途约定/已完成任务/删除记录保留"。`verify-recovery.mjs` 已提供可重复的隔离指针切换与数据不变量准备；真实 DSH 版本热切换与回退仍待所有者授权后在隔离 profile 上执行。
- **回归入口**：`node scripts/check-all.mjs`、`node scripts/verify-hot-reload.mjs`、`node scripts/verify-recovery.mjs`、`node scripts/verify-patch-apply.mjs --local-archives <pinned-dir>`、`python scripts/staging/prepare_stage.py`。

## 5. 未解决与禁止宣称

- 未在共用生产 Host 上复现/验证 T04 观察的"Life 重载后 OneBot 不重连"；本节热重载结论严格限定为隔离 Cordis 探针。
- 核心存储迁移与任务状态机重构按约束只记录证据，未修改。
- 未修改生产数据、未重启共用 Host、未发布生产版本。
