# R20-D02-DSH-METERING-B｜原生计量修复交付说明

- **任务**：R20-D02-DSH-METERING-B｜原生计量修复
- **固定开发基线**：PR #83 `b6a672894bb78751324780428972d141a0b14702`（`codex/r18-d02-dsh-metering-a-20270102`）
- **独立退回报告**：`285886a3c180d42937a631bdcd4b46c9407f5c17`（R19-V02-DSH-METERING-A）
- **交付形态**：独立 Draft PR（基线分支为 PR #83 的候选分支，不修改 `management/status`，不合并、不部署）
- **日期**：2027-01-02

## 1. 范围与约束核对

本任务只修复独立退回报告中的 B1–B4 阻断项与 I1–I3 不符/观察项，不建立第二套计量账本、不切换正式计量口径、不新增模型调用，不改变现有 `ForegroundUsageMeter`、`task.tokenUsage`、Life 宿主调用与导出值。

| 约束 | 实现情况 |
| --- | --- |
| 不建立第二套账本 | 仍为内存态只读影子，无持久化计量写入、无锁、无 SQLite |
| 不切换正式口径 | 旧前台/任务/Life 计量与导出格式均未改；影子仅旁路观测 |
| 不新增模型调用 | 只消费真实会话事件与 rc.5 公开 `deriveTurnTokenUsage`/`tokenUsage` 投影 |
| 默认关闭、隔离环境显式启用 | 无配置键；仅 `XIAOMAN_NATIVE_METERING_SHADOW=1`（或兼容别名）+ `DSH_RUNTIME_ROOT` 指向已安装 rc.5 运行时，或显式 `{ enabled: true }` 时装配 |
| 优先复用 DSH 现有接口 | 真实宿主 `sessionData`/`sessions`/`sessionProjections`/`sessionQuery` 与 `@deepseek-ai/dsh-token-meter/client` 公开导出 |

## 2. 修复内容

### B1 真实 DSH `Symbol.dispose` 资源释放

- `analyzePersistedSession` 的 `finally` 改为优先读取并调用 `observation[Symbol.dispose]`（`this` 绑定 observation），仅当不存在时才回退旧 `.dispose()`；释放异常在本地吞掉，不外泄。
- 仍以 `{ projectionMode: 'all' }` 调用 `observeSession`，不改变读取语义。
- 新增测试覆盖：仅 `[Symbol.dispose]` 的 rc.5 租约恰好调用一次、dispose 抛错不外泄、旧 `.dispose()` 替身仍兼容。

### B2 压缩/辅助事件统一去重

- `compaction/summary`、`session/title-llm-request`、`web/deepseek-search-llm-request` 与普通轮次事件共用同一套每流 `#latestSeq` 单调 `seq` 准入与代次校验：重复或旧 `seq` 返回 `stale-sequence`，不再先记账后校验；这些事件同样推进 `#latestSeq`，防止之后旧 `seq` 的 `turn/*` 被接受。
- 测试覆盖：同一 `seq` 重复压缩只保留 1 条 34 tokens，辅助计数各 1、`unknownBilling: 2`；旧 `seq` 与已用 `seq` 的 `turn/start` 均被拒绝；输出不含正文敏感词。

### B3 真实宿主原生计量装配接线（默认关闭）

- `index.js` 的 `apply` 在构造 `ChatBridge` 前调用 `createNativeMeteringShadowAssembly(ctx, { log })`，并把结果作为 `deps.nativeMeteringShadow` 注入 `ChatBridge`；未开启时返回 `null`，桥内仍保持 `null` 缺省。
- `native-metering-shadow.js` 提供装配器：
  - `isNativeMeteringShadowRequested(env)` 识别 `XIAOMAN_NATIVE_METERING_SHADOW=1` / `XIAOMAN_DSH_NATIVE_METERING_SHADOW=1` / `DSH_NATIVE_METERING_SHADOW=1`；
  - `resolveNativeMeteringRuntimeRoot(env)` 读取 `DSH_RUNTIME_ROOT`（或 `XIAOMAN_DSH_RUNTIME_ROOT`）；
  - 缺运行时根、客户端版本不匹配、导出缺失或投影读取装配失败一律 warn 并保持关闭（返回 `null`）；
  - 加载真实 `@deepseek-ai/dsh-token-meter/client`（校验 `0.3.0-rc.5`）并注入只读 `readProjection`。
- 真实宿主验证发现并修复了一个仅真实 cordis 隔离上下文暴露的问题：插件 `ctx` 是 scoped context，未在 `inject` 中声明的服务直接属性读取会抛 `cannot get property "sessionProjections" without inject`；装配器改为优先通过 `ctx.get('sessionProjections')` 取服务并逐项容错，未给插件增加硬依赖。
- 无新增配置键、无默认启用路径；测试同时断言 `index.js` 实际装配并注入、`bridge.js` 不自行创建影子、`config-sources.json` 无相关键。

### B4 子代理事件进入计量系统且不重复计入父会话

- `bridge.onSessionEvent` 在 `bySession` 无映射早退前记录可信 session 父会话元数据，并将满足 `header.origin === 'subagent'` 或 `delegationDepth > 0` 的子代理会话交给影子独立流 `subagent:<sessionId>`，角色 `subagent`、类别 `subagent`，附带 `parentSessionRef` 归属标识。
- 子代理不写入 `bySession`/`chats` 映射；`summary(scope)` 中前台与压缩小计保持原值，子代理轮次/压缩/投影分列在 `subagent`、`subagentCompaction`、`subagentSessionProjections`；父聊天移除时释放该父下的子代理流并记 `interrupted-turn`；元数据映射有界（最多 512/256 项）。
- 测试覆盖：未映射子代理会话真实进入影子、父压缩值与 `parentSessionRef` 绑定、父子统计不重复相加、不泄漏原始会话 id、父聊天移除后子流中断且活动流归零。

### I1 无 scope 跨账号/代次聚合

- `snapshot()`/`summary()` 无 scope 时：若只有一个 `account+generation` 分区可正常读取；若存在多个分区则拒绝聚合，`snapshot()` 返回空数组，`summary()` 返回 `scopeRequired: true`、`scopeError: 'scope-required'`、`samples: 0`、`provableSubtotal.totalTokens: null`（全 `null`，不补零）。
- 带 scope 查询严格按 `account`、`generation`、可选 `chat` 过滤，不匹配的账号/代次/聊天返回 0 样本。

### I2 继承轮次统计边界

- `inheritedTurnPrefix` 不再用 `Math.min(turns.length, inheritedEventCount)` 按事件数截断，而是按原始事件序号区间统计“完整落在继承事件前缀内”的轮次数；跨边界或被截断的轮次不计入。
- 新增测试：10 个事件两轮场景下 `at(0)=0`、`at(2)=0`、`at(5)=1`、`at(9)=1`、`at(10)=2`、`at(99)=2`；R18 原测试中 1 条继承事件对应 1 轮仅开始、`inheritedTurnPrefix: 0` 断言同步修正。

### I3 空任务完整性语义

- `buildTaskSessionUsage` 明确：`complete` 必须至少存在一个可证明完整轮次且无未知/断尾轮次；空事件无轮次为 `complete: false`、`empty: true`、`completenessReason: 'no-turns'`；事件不可读为 `status: 'unknown'`、`completenessReason: 'events-unavailable'`；未知轮为 `'unknown-turns-present'`；断尾为 `'torn-tail'`；无证明轮时 `provableSubtotal` 六桶全 `null`；`sessionCumulativeSeparate` 永远独立且 `note` 保留 `never task usage` 语义。

## 3. 真实 DSH rc.5 宿主验证

新增可重复执行脚本 `scripts/verify-r20-native-metering-host.mjs`：

```text
node scripts/verify-r20-native-metering-host.mjs \
  --runtime D:/AI/resources/app/dsh \
  --local-archives <含 onebot-0.12.1.tgz 的目录>
```

脚本行为：

1. 从本地 npm tarball 解包并按规范顺序应用 `patches/dsh-onebot-qq.patch` → `-overlay-sync.patch` → `-final-sync.patch`，得到与发行一致的完整 patched 包（含 `lib/chat.js` 等上游文件）。
2. 启动真实 DSH rc.5（Node v24.22.3，`@deepseek-ai/dsh-token-meter@0.3.0-rc.5`）的 `dsh-session-data-persisted`、`dsh-session-store`、`dsh-session-projection`、`dsh-token-meter` 服务；用真实 `sessionData.create` / `sessions.prepare` / `enter` / `announce` / `session.append` 建立并驱动一条真实内存会话（不写生产 `DSH_HOME`，无真实模型/QQ/网络）。
3. 仅对 `ws` 与 `@napi-rs/canvas` 做最小隔离替身以加载完整插件，并在 `ChatBridge.prototype.start` 捕获插件实际装配的桥。
4. 两个阶段断言：
   - **默认关闭阶段**（无任何 opt-in 环境变量）：真实插件 `apply` 成功后 `bridge.nativeMeteringShadow === null`，未加载客户端、无观测输出。
   - **隔离显式启用阶段**（`XIAOMAN_NATIVE_METERING_SHADOW=1` + `DSH_RUNTIME_ROOT=<真实 rc.5 根>`）：影子 `status === 'active'`；向真实会话追加 5 个真实事件后，`snapshot({account,generation,chat})` 得到 2 行：
     - `native-turn-usage`：`status: provable`，`category: foreground`，`usage: {uncachedInputTokens: 100, outputTokens: 10, totalTokens: 110}`；
     - `native-session-projection`：`status: provable`，`asOfSeq: 4`，`stateVersion: 2`，`usage: {uncachedInputTokens: 100, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0}`；
     - `summary`：`samples: 1`，`provableSubtotal.totalTokens: 110`；`diagnostics`：`rejectedEvents: 0`、`sequenceGaps: 0`；快照不含原始会话 id。
5. 实测输出：

```text
[dsh-onebot] starting (mode=reverse, ...)
[dsh-onebot] mounted (mode=reverse, ...)
[dsh-onebot] OneBot disconnected
[dsh-onebot] starting (mode=reverse, ...)
[dsh-onebot] mounted (mode=reverse, ...)
[r20-native-metering-host] PASS: default off; explicit isolated opt-in active on real DSH rc.5; real session turn produced provable native-turn-usage 110 and provable native-session-projection asOfSeq=4 stateVersion=2.
```

## 4. 测试与 Windows 门禁

- `test/r18-d02-native-metering-shadow.test.mjs`（原 20 项）：
  - 无 `DSH_RUNTIME_ROOT`（模拟 CI）：20 项中 19 通过、1 项真实 rc.5 条件用例显式 skip；
  - 设 `DSH_RUNTIME_ROOT=D:/AI/resources/app/dsh`：20/20 全部通过，0 skip。
- 新增 `test/r20-d02-native-metering-fixes.test.mjs`（8 项）：B1、B2、I1（多分区拒绝与单分区无 scope 可读）、I2、I3、B4（基于 `loadChatBridge`/`createHarness` 桥接路径）、B3（隔离装配默认关闭/显式启用/fake rc.5 客户端/投影读取/静态接线断言）；全部通过。
- 独立探针复跑（`independent-probes.mjs`，只读对照）：`indexAssemblesShadow: true`、`indexLoadsClient: true`、`bridgeCreatesShadow: false`、`runnerCreatesShadow: false`、`configKeysTouched: false`；重复压缩/辅助 `compactionRowsStored: 1`、`compactionUsageTotalTokensStored: 34`、`summaryAuxiliary: {titleLlmRequests: 1, webSearchLlmRequests: 1, unknownBilling: 2}`、`duplicateAccepted: false`；无 scope 跨账号 `samples: 0, total: null, unscopedSnapshotRows: 0`；继承前缀 `1/0/2` 正确；未映射子代理事件送达 `5`、`mappedObserved: 6`、`category: subagent`；真实观察释放 `symbolDisposeCallsAfterAnalyze: 1, leaseReleased: true`；空任务 `complete: false, empty: true, completenessReason: 'no-turns'`；并发压测 `stressOk: true`。
- 全量门禁（Windows，Node v24.22.3，与固定 CI 主版本一致）：`node scripts/check-all.mjs` → 4/4 离线测试、73 个测试文件、505 项（504 通过 / 0 失败 / 1 skip 为真实 rc.5 条件用例）；设置 `DSH_RUNTIME_ROOT=D:/AI/resources/app/dsh` 后同一全量门禁 505/505 通过、0 skip，原 20 项与新增 8 项全过；含隐私/架构/发行等门禁。
- 远端 `check-all (windows-latest)` 结果以本 Draft PR 的 GitHub Actions 记录为准。

## 5. 发行补丁、架构清单与 AST 审计

- 更新 `patches/dsh-onebot-qq-final-sync.patch`：覆盖 `overlay/dsh-onebot-qq/lib/{bridge.js,index.js,native-metering-shadow.js}` 相对基线（`patches/dsh-onebot-qq.patch` + `-overlay-sync.patch` 之后）的全部增量；补丁链规范顺序不变。
- `node scripts/verify-patch-coverage.mjs`：通过（life 56 个补丁文件 / 1 上游原样 / 2 增量层；onebot 37 个补丁文件 / 0 上游原样 / 2 增量层）。
- `node scripts/verify-patch-apply.mjs --local-archives <dir>`：通过（life 57 文件、onebot 37 文件均与 overlay 逐字节 LF 归一一致；分类 444/未分类 0/禁止边 0；2 个既有历史环未扩大；会话交接测试 1/1）。
- `scripts/ast-audit/verify.mjs`（Acorn 8.15.0，固定版本）：fixtures 全部通过。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <dir>`：通过；`[ast-inventory]` nodes 444 / edges 1113 / unresolved 0 / dynamic 4 / cycles 2；`[ast-regressions] {"forbidden":[],"expandedCycles":[]}`；`[architecture-manifests]` classified 444 / resources 46 / dynamicLoads 4 / cycleBoundaries 2；`[architecture-boundaries] []`。
- 同步更新 `scripts/architecture-manifests/runtime-resources.json` 中 `qq.native-metering-shadow` 的登记/释放描述；未新增配置源、资源类别或动态加载点。

## 6. 回退说明

- **运行时回退**：删除 opt-in 环境变量（或保持默认）即回到 `nativeMeteringShadow === null`；无需配置迁移、账本清理或数据修复。影子状态只在内存，重启即消失。
- **代码回退**：回退 `index.js` 装配调用/注入、`bridge.js` 子代理流与元数据、`native-metering-shadow.js` 修复、`final-sync.patch` 增量、测试与清单描述即可恢复 PR #83 基线内容；既有旧计量值与导出不受影响。
- **未变更**：`management/status`、CI 工作流、正式计量口径、模型调用、持久化数据格式。
