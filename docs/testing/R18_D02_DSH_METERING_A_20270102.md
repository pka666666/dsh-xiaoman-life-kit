# R18-D02-DSH-METERING-A｜原生计量接入（阶段 A 隔离 Shadow）交付说明

- **任务**：R18-D02-DSH-METERING-A｜原生计量接入
- **固定开发基线**：PR #56 `b32aad24f54a49064f06e785b1f38d6da1495c00`
- **原生计量研究及原型**：`007e0a20dd9861bdd63cc2a9b3582e5174464ac4`
- **旧 PR #78 / 退回报告**：仅作只读风险对照，未复用其账本、锁、sidecar 或 ACL 方案
- **交付形态**：隔离 Draft PR（不修改 `management/status`，不合并、不部署）
- **日期**：2027-01-02

## 1. 范围与约束核对

实现 DSH rc.5 原生计量方案的第一阶段隔离接入：默认关闭、只读、内存态、旁路观测，不改现有对外计量值。

| 约束 | 实现情况 |
| --- | --- |
| 不引入 PR #78 自建账本 | 未新增账本文件、sidecar、目录扫描或磁盘读取 |
| 不新增持久化计量写入者、锁或 SQLite provider | 影子状态只在进程内存中，无写入、无锁、无 SQLite |
| 不升级 DSH | 仅加载并校验已安装 `@deepseek-ai/dsh-token-meter@0.3.0-rc.5` 的公开 `client` 导出；版本不匹配即拒绝 |
| 不改变现有对外计量值 | `ForegroundUsageMeter`、`task.tokenUsage`、任务文本、Life `model-invocation-journal`、导出脚本 schema 均未改值或改结构 |
| 默认关闭新适配 | 只有显式注入 `deps.nativeMeteringShadow`（或测试/装配处设置 `bridge.nativeMeteringShadow`）才生效；无配置键、无默认启用路径 |
| 无新增模型调用 | 仅消费宿主已产生的会话事件与公开投影/查询接口 |
| 不降低必要推理 | 未修改提示词、模型选择或推理参数 |
| 不做生产磁盘扫描 | 仅通过 `sessionQuery.readSession/observeSession` 读取宿主公开会话视图 |

## 2. 原生接口适配

新增单文件模块 `overlay/dsh-onebot-qq/lib/native-metering-shadow.js`（observability 层），只使用 DSH rc.5 公开接口：

1. `@deepseek-ai/dsh-token-meter/client` 的 `deriveTurnTokenUsage(events)`：唯一的“可证明逐轮用量”来源。
2. `ctx.sessionProjections.getProjections(session, ['tokenUsage'])`：读取 `stateVersion: 2` 的 Session 累计投影快照。
3. `ctx.sessionQuery.readSession(id)` / `observeSession(id, { projectionMode: 'all' })`：只读持久会话与投影（`observeSession` 结果在 `finally` 中 `dispose()`）。
4. 原生会话事件：`turn/start|end`、`step/start|end`、`assistant/attempt`、`assistant/message`、`llm/retry`、`llm/retry-started`、`compaction/summary`、`session/title-llm-request`、`web/deepseek-search-llm-request`。

接入点（全部为旁路，失败吞掉且不影响主链路）：

- `bridge.js`：`onSessionEvent` 在既有 `foregroundUsage.observe(...)` 之后调用影子 `observe(...)`；`onChatRemoved` 调用 `forget`；`stop()` 调用 `dispose()`；`createAsyncTaskRunner` 注入影子与账号/代次/连接绑定读取器。
- `async-task-runner.js`：在任务事件通过既有鉴权/上下文校验后，向影子送入同一事件流，使用独立流键 `task:<taskId>`、角色 `background-task`；`_finalize` 调用 `forget`。不读取、不写入、不修改 `task.tokenUsage` 或回执文本。

### 2.1 计量分类与字段契约

| 分类 | 行类型 | 说明 |
| --- | --- | --- |
| 逐轮可证明 | `native-turn-usage` | `coverage: native-turn-attempts`，`status: provable`，仅来自 `deriveTurnTokenUsage`；含必选桶、可选缓存/推理桶（缺失保持缺省，不补零）、去重路由标签 |
| 逐轮未知 | `native-turn-usage-unknown` | `status: unknown`，`usage: null`，带 `reason`（如 `retry-attempt-without-usage`、`assistant-without-usage`、`invalid-event-sequence`、`scope-changed`、`interrupted-turn`） |
| Session 累计 | `native-session-projection` / `-unknown` | `coverage: native-session-cumulative`，独立行；`note` 明确“仅累计，永不作为单轮用量，永不与逐轮相加” |
| 压缩 | `native-compaction-usage` / `-unknown` | 独立于逐轮与投影；缺失/非法 usage 记 `unknown`（`compaction-usage-missing|invalid`） |
| 辅助调用 | 统计项 | `session/title-llm-request`、`web/deepseek-search-llm-request` 只计数且无 `usage`，计入 `unknownBilling` |
| 子代理 | `category: subagent` | `session.header.origin === 'subagent'` 或 `delegationDepth > 0` 即归为子代理，不混入前台 |
| 后台任务 | `category: background-task` | 任务会话独立流键；`buildTaskSessionUsage` 输出 `complete/provableTurns/unknownTurns/provableSubtotal/sessionCumulativeSeparate`，投影永不充当任务用量 |
| Life 直接调用 | 不进会话 | `lifeHostCallBoundary()` 声明保持既有 `model-invocation-journal` / `host-model-call` 为唯一来源，不复制其行到会话 |

其他不变量：

- 未知用量一律 `usage: null` / `totalTokens: null`，不估算为零；仅含可证明轮次的小计在无证明轮时为全 `null`。
- 费用恒为 `cost: null`、`costStatus: 'price-not-provided-by-dsh'`；不推断价格与路由计费。
- 格式不合法的 usage（负值、非安全整数、桶与总量矛盾、`reasoningTokens > outputTokens`、`usage: null`）由适配层保留为可拒绝样本，最终标为 `unknown` 而非触发原生折叠异常。
- 原生折叠读取 `stream.length`，适配层对 `assistant/attempt`、`assistant/message` 始终提供净化后的 `stream` 数组，避免缺字段崩溃。
- 事件净化只保留数值 usage、turn/step 编号、`reason.kind`、经白名单校验的路由标签；丢弃正文、工具参数、错误文本、cwd、父会话 id 等原始内容。

## 3. 账号/代次/Session/Agent 绑定、并发、重启、隐私

- **绑定**：每 chat 活动记录绑定 `account`、`generation`、`connected === true`、`agent` 对象身份、会话 id；任一变化立即以 `scope-changed`（未知、无混合差值）结束旧轮，拒绝新开轮或游离事件。
- **并发**：不同 chat 与后台任务流各自维护 seq 基线与活动轮，互不污染；相同 seq 在不同流中独立；重复/倒序事件按 `stale-sequence` 丢弃；缺失/倒序结束记 `invalid-event-sequence`。
- **容量与清理**：`maxChats` 默认 64，`maxRows` 默认 512（超限丢最旧并计数），辅助计数上限 2048；`forget`/`dispose` 将未结束轮记为 `interrupted-turn`。`snapshot`/`summary` 按 `account + generation`（及可选 `chat`）隔离，不跨账号代次聚合。
- **重启**：影子是纯内存态，重启后无历史、无伪造行；迟到的 `turn/end` 在无活动轮时返回 `no-active-turn`。持久会话历史只能通过 `analyzePersistedSession` 只读重放 `sessionQuery` 获取。
- **隐私**：输出行不含原始 `sessionId`（仅 `sha256` 域分离后 12 位 hex 的 `sessionRef`）、账号、chat、消息正文、错误文本或未校验路由标签；路由仅接受受限字符集并截断长度；测试以 canary 断言 `snapshot/summary/session analysis` 文本不含原始标识与正文。
- **观测失败隔离**：影子构造、`observe`、`forget`、`dispose` 的异常都在本地捕获；`bridge` 与 `async-task-runner` 侧再次以 `try/catch` 包裹；故障事件返回 `observer-error` 并清理该流活动态。

## 4. rc.5 重试计量限制验证

已用本机安装的 rc.5 公开客户端实测并固化为条件测试（`DSH_RUNTIME_ROOT` 指向已安装运行时才执行）：

1. **单轮完整事件**：`deriveTurnTokenUsage` 返回可证明用量（如输入 100 / 输出 10 / 合计 110）与路由；四桶与投影一致时 `compareSessionProjectionWithTurns` 判等。
2. **重试两次尝试均有 usage**：rc.5 折叠可证明，合计两次尝试（输入 120 / 输出 13 / 合计 133；含显式缓存 0）；适配层行标 `provable`，`retries: 1`，`attempts: { withUsage: 2, withoutUsage: 0 }`。
3. **重试首个 attempt 未上报 usage**：rc.5 折叠返回 `undefined`；适配层标 `native-turn-usage-unknown`，原因 `retry-attempt-without-usage`、`usage: null`、`attempts: { withUsage: 1, withoutUsage: 1 }`。此时 Session 累计投影只累计最终已上报尝试（如 70 / 8 / 0 / 0），但投影绝不被当作单轮用量，比较结果为 `comparable: false`（`unknown-turns-present`）。
4. **`usage: null`**：不抛异常，标 `assistant-without-usage`；**桶与总量矛盾且缓存齐全**：标 `invalid-or-contradictory-usage`。
5. **累计投影当逐轮的反例**：存在任一未知轮、torn tail 或可选桶缺失时，投影与逐轮比较一律 `comparable: false`，不折叠、不相加。

## 5. 新旧口径并行比较

比较入口：`compareMeteringRows({ legacyRows, nativeRows })` 只读对齐旧 `qq-foreground-projection-delta` 行与新 `native-turn-*` 行（投影/压缩/辅助行不参与轮次对齐），返回 `counts`、`differences`（最多 64 条，含 `nativeMinusLegacy`）、`legacyValuesUnchanged: true`；不生成跨口径合计，不替换旧值。

| 场景 | 旧口径（`ForegroundUsageMeter` / 任务累计） | 新口径（原生 shadow） | 分类与原因 |
| --- | --- | --- | --- |
| 完整单轮且投影按桶前进 | `observed-delta`，四桶差值 | `native-turn-usage`，可证明 | `equal` |
| 重试双尝试均有 usage、投影前进等于两尝试合计 | `observed-delta` 合计 | 原生折叠合计相同 | `equal`（若旧投影只前进一次或发生缺口则 `value-diff`，原因 `legacy-projection-delta-differs-from-native-turn-sums`） |
| 重试首个 attempt 缺 usage | 仍可能因最终 `assistant/message` 有 usage 而记为 `observed-delta`（投影差值仅含最终尝试） | `native-turn-usage-unknown`（`retry-attempt-without-usage`） | `native-unknown-legacy-reported`；新口径拒绝把不完整 turn 当可证明 |
| 投影不可用/重置/不完整 | `projection-unavailable-or-reset` / `projection-incomplete` / `usage-not-reported`，`usage: null` | 若事件完整且 attempt 可证，仍可 `provable` | `legacy-unknown-native-reported` |
| 双方均缺证据 | `usage: null` | `unknown` | `both-unknown` |
| 可选缓存桶缺失 | 旧行四桶齐全（含 0）；若原生折叠可选桶缺省则无对应桶 | 新行省略可选桶 | `bucket-coverage-diff`（`native-optional-bucket-absent`）；旧行桶不全则 `legacy-bucket-absent` |
| 后台任务 | 只要期间出现过 usage 迹象，即把整个 Session 四桶累计写入 `task.tokenUsage` | `task-session-usage` 仅汇总可证明轮次，`complete` 明确；Session 累计单列 | 口径不同但旧值不变；影子不写 `task.tokenUsage` |
| 压缩调用 | 不计入前台逐轮；无独立行 | `native-compaction-usage` 或 `unknown` 独立行 | 新口径单列并计入 `unknownBilling` |
| 辅助调用（标题/联网搜索） | 无计量 | 只计请求数，计 `unknownBilling` | 不伪造 token 或费用 |
| Life 宿主直调 | `model-invocation-journal` / `host-model-call` | 无会话事实，不复制 | 保持既有唯一通道 |
| 费用 | `cost: null`（price-and-route-unverified） | `cost: null`（price-not-provided-by-dsh） | 双方均不估算 |

并行观测已验证：同一批会话事件同时送入 `ForegroundUsageMeter` 与新影子，旧行数值保持不变；对“旧口径报差值、新口径因重试缺 usage 判未知”的场景，比较器输出 `native-unknown-legacy-reported` 而非篡改任一侧。

## 6. 测试与 Windows CI

新增 `test/r18-d02-native-metering-shadow.test.mjs`（20 项），覆盖：

- 归一化/拒绝规则、unknown 原因分类、投影行状态、Session 分析（逐轮/累计/压缩/辅助/未归属/继承前缀/子代理/后台/其它）。
- 旧新并行比较、真实 `ForegroundUsageMeter` 同桌比较、重启语义、只读 `analyzePersistedSession` 与 observation `dispose`、公开客户端加载与版本/导出缺失拒绝、Life 边界。
- 影子默认关闭、缺折叠函数不可用、容量与淘汰、scope 变化、stale/invalid 序号、中断/移除/dispose、并发 chat 与任务流、压缩/辅助/子代理分类、恶意事件与路由标签清洗、隐私 canary。
- 桥接旁路注入（含影子抛错不影响事件处理）、后台任务旁路（不产生/不改写 `task.tokenUsage` 与回执）。
- 条件集成：真实 rc.5 公开 `deriveTurnTokenUsage` 的单轮、流式 usage、重试双/单 usage、`usage: null`、矛盾桶。

本地结果（Windows，Node v22.23.4，与 CI 同脚本）：

```text
无 DSH 运行时（模拟 CI）：node scripts/check-all.mjs → 72 个测试文件，496 通过 / 0 失败 / 1 跳过（真实 rc.5 条件用例显式 skip）
含 DSH 运行时（DSH_RUNTIME_ROOT 指向已安装 rc.5）：497 通过 / 0 失败 / 0 跳过，全部门禁通过
```

Windows CI（`.github/workflows/ci.yml`，`windows-latest`，Node 24）运行 `check-all`、`verify-patch-apply`、AST 审计；远端结果以本 PR 的 CI 记录为准（本地已用同一批脚本在 Windows 上验证）。

## 7. 发行一致性与 AST

- 变更登记：`scripts/architecture-boundaries.mjs` 将 `dsh-onebot-qq/lib/native-metering-shadow.js` 分类为 `observability`；`scripts/architecture-manifests/runtime-resources.json` 新增 `qq.native-metering-shadow`（`cache`，`paired-static`，登记注入创建与 `dispose/forget` 释放）；`test/architecture-boundaries.test.mjs` 资源计数 45 → 46。
- 补丁链：`overlay/dsh-onebot-qq/lib/{bridge.js,async-task-runner.js}` 与新增文件已纳入 `patches/dsh-onebot-qq-final-sync.patch`（规范顺序 `patches/dsh-onebot-qq.patch` → `-overlay-sync.patch` → `-final-sync.patch` 保持不变）。
- `node scripts/verify-patch-coverage.mjs`：Life 56 个补丁文件（1 个保持上游原样）；OneBot 37 个补丁文件。
- `node scripts/verify-patch-apply.mjs`：Life 57 文件、OneBot 37 文件与 overlay 逐字节 LF 归一一致；架构分类 444、未分类 0、禁止边 0；静态依赖图 444 节点、0 未解析、dynamic 6、2 个既有历史环。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs`：Acorn 真实 AST 提取通过，`ast-regressions` 为 `forbidden: []`、`expandedCycles: []`，清单统计 `classified 444 / resources 46 / dynamicLoads 4 / cycleBoundaries 2`，未新增动态加载点。
- 未改动 `docs/current/management/PROJECT_PROGRESS.md`、任何 `management/status` 分支内容、CI 工作流、配置双源 (`Config`/`settings-remote`/`client.js`/`config-sources.json`) 与导出/比较脚本。

## 8. 回退说明

- **运行时回退**：影子默认关闭；只需移除注入的 `deps.nativeMeteringShadow`（或直接回退本次代码），不涉及配置迁移、账本清理、锁释放或数据修复。已开启的观测仅存于进程内存，重启即消失。
- **发行回退**：回退 `native-metering-shadow.js` 新增文件以及 `bridge.js`、`async-task-runner.js` 的旁路接线与 `-final-sync.patch` 对应增量，重新执行 `check-all` 与 `verify-patch-apply` 即可恢复基线发行内容；既有补丁层与上游包版本不变。
- **不能回退/需注意**：无持久化状态、无 schema 变更、无数据库迁移；现有旧计量值与导出格式从未被改写，因此回退不影响既有消费者或历史数据。
