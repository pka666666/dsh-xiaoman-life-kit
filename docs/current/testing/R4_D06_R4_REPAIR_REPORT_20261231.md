# R4-D06-R4：身份记忆恢复状态读取与写入职责修复

## 任务记录
- 固定父提交：PR #51 `71054799ba47807504187a1fde5c822de5e2420c`。
- 独立退回：PR #55 `615f6702f4b23f83bc767b64f5f50f7098883a29`，原探针 X-01..X-11（含 X-03a/03b/07b）。
- 对照规范：最新 main AGENTS、开发须知 v2、状态分支 R4-D06-R4、锁定 01 §4/7/10、02 T08/T13/T15/S08/S16/§5、04 记忆内核与维护入口、安全规范 §3。任务只涉及独立身份记忆恢复和必要写入编排。
- 只使用隔离合成数据、固定上游归档与临时发行目录。未接触生产记忆、未改锁定设计与 management/status，不合流 A04/G3，不合并、部署或放行。

## 根因及职责调整
三入口此前共享合并函数，但输入源不同：facade 的 readStore 在严格校验之前从 fromRaw 截断，migrateLegacySessionStores 先写后验，repairInvalidDeterministicFacts 在读取中落盘。普通恢复/冷回退只读 canonical，未迁移 session 被误视作空账本。因此单补合并函数无法修复。

- identity-memory-store：readIdentityState 为唯一当前状态解析入口。canonical 存在时以它为准，旧 session 为已迁移归档；不存在时读取所有符合旧命名规则的 session，任何损坏/读取失败拒绝而非当空。旧版可缺 version/traces/deleted，先适配信封再逐源及聚合严格校验；在原行 ID/正文仍完整时重放删除，再执行历史去重及事实键迁移。无 ID 墓碑保持无 ID，不再将墓碑当新记忆生成 ID。规范化不截断三类受限集合。
- readIdentityRecoveryState 只返回内存数据与维护标记。确定性事实占位符修复只作用于已严格校验的内存图像，合并/重放后再校验；正常 readStore 才按标记提交原有必要迁移/修复。正常删除/修复/写入超墓碑容量拒绝保留原文件，不以淘汰旧墓碑换取成功。正常业务新增记忆的既有非混合容量策略及 traces 维护不改。
- facade、普通 restoreBackupFiles、冷回退 protectMemoryRollbackFiles 均用同一恢复读取和原有 pure restoreIdentityMemorySnapshot；备份自身墓碑、当前删除决定与合法未迁移旧 session 保持同一语义，canonical 优先。legacy-only 备份在 detached image 中生成 canonical（保留源文件），不会修改输入或源目录。普通与冷路径保留合法 v2 格式，facade 保留原有 v3 转换；同文异 ID 继续按 ID 隔离。
- 普通恢复在创建 staging 目录前完成 identity 预校验；暂存、提交、失败回退继续由原维护入口编排。新增目录/临时文件清理，失败回退会报告二次 I/O 错误而不冒称成功。会话恢复账本仍由原 owner invalidate，失败回退时只在原锁保护并核对确切 post-image 后恢复 pre-image，不覆盖新账本。身份写入仍用原文件原子 rename、临时文件独占创建与失败清理。没有第二个持久记忆库/新模块依赖或新模型调用。
- 恢复/回退要求停机隔离；未新增跨进程活体恢复事务或灾难日志。多文件回退在二次磁盘故障、进程硬杀或深层附件维护后置清理失败情况下仍不能承诺全局 crash-atomic；需保持停机人工核对，不能盲重试。历史明确存在 canonical 的空文件不能仅凭旧归档猜测应重启旧迁移。

## 本地开发证据（Linux / Node 24.24.0，非 Windows）
上游 npm 归档均与 #55 SHA-256 一致：life 2.8.7 `c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`、onebot 0.12.1 `6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`。固定父树的所有获取文件均经 Git blob SHA 校验；两套隔离 stage 按三层原补丁链真实应用并与 overlay 比较 LF 字节，无依赖桩。

| 独立原探针 | #51 RED | 本候选 GREEN |
|---|---|---|
| PR #55 全部 13 项 | 8/13，X-01/X-02/X-03a/X-03b/X-04 原样失败 | 13/13 |
| PR #49 原功能 | #55 已独立证明 15/15 | 15/15 |
| PR #40 功能/backup | #55 已独立证明各 8/8 | 各 8/8 |
| 继任锁/有界重试 | 原逻辑未改 | 各 8/8 |
| 受控三进程竞争 | 原逻辑未改 | 1 success + 2 busy，唯一目录，无残留 |
| verify-recovery | 既有栅栏未改 | 13/13 |
| 1000 同秒压力 | 原逻辑未改 | 1000/1000，manifest/hash/copy 全一致、无残留 |
| R4-D06-R4 新补充 | 新增脚本 | 6/6（多源迁移顺序、no ID、canonical 优先、聚合越界、1500 边界、正常删除/修复溢出、成功修复、legacy-only 备份、真实 fs 注入和会话恢复账本回退） |

常规 check-all：语法 183 文件、patch coverage、隐私扫描 0 命中、设计锁通过，离线 397/399。两失败为 Windows 专用计划任务 wrapper 路径与 Windows 绝对路径配置，固定 #51 的相同两测试原样失败（17/19），不作为 Linux 全绿。
发行：55+36 文件逐字节 LF 归一一致，运行时/identity/Session rebind 探针通过；AST 441 节点、1110 边、0 unresolved、2 既有环；forbidden/expandedCycles/architecture-boundaries 均空，与 #51 相同。
锁/重试代码 memory-files-backup.mjs SHA-256 `40efc85bd8281d833d5c3002e46e4d235b860f078bec35b55c975fbce6903e08` 不变。保留上轮输入畸形拒绝、自身墓碑、同文异 ID、旧格式、失败清理、原锁与并发栅栏，旧 EPERM 偶发底层根因仍未证实。

## Windows 验证及交接
常规 Windows CI 及独立真实 Windows 文件系统上的探针需按本 PR 固定 HEAD 重新执行，不能继承上轮 Windows 证据。CI 和补充 Windows 执行结果在本 PR 评论追加，未完成先标待验，不视为放行。

复现：采用 #55 固定报告所附 probes 和 tools/build_stage.py，按该报告 REPRODUCE.md 分别重建 #51、本候选 stage。对两者运行 r4-v06-r3-adversarial.mjs；本候选另外执行 r4-v06-r2-functional/lock/retry/stress/concurrency、pr40/r4-v06-functional 与 r4-v06-backup，及 `node scripts/verify-identity-recovery-consistency.mjs <stage>`、`node scripts/verify-recovery.mjs --stage <stage>`。发行门禁和常规 CI 保持原命令。禁止以生产目录作为 stage 或探针数据。
回退：本候选仅独立分支，可丢弃候选或 revert；代码回退到 #51 不等于可用恢复策略（#51 的原阻断仍存在）。未合并部署，无生产数据变更；若未来获准切换，先停写、保全 canonical/旧源/删除账本、核对账本后由已验证版本恢复，不得用旧备份覆盖现行删除决定。
