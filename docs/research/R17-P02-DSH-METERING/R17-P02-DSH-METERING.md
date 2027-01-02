# R17-P02-DSH-METERING｜DSH 原生计量拓展（调研 + 隔离可执行原型）

- 任务编号：`R17-P02-DSH-METERING`
- 会话名称：`R17-P02-DSH-METERING｜DSH原生计量拓展`
- 报告日期：2027-01-02
- 固定参考：PR #78 `7cda3eace7125dc38f0b3790e44f8eea6a47c681`；独立退回报告 `e41d46ee50ec8676e31d4309afd2ad3336aa8484`；组合候选 PR #56（只读）`b32aad24f54a49064f06e785b1f38d6da1495c00`
- 范围：仅调研、只读真实语料聚合与隔离原型；**不改产品运行路径、不改 `management/status`、不合并不部署、不升级 DSH、不新增生产依赖、不新增模型调用、不保留聊天正文**。
- 被测基线：本机已安装 DSH Desktop `0.3.0-rc.5`（内嵌 runtime、desktop profile + `dsh-base`）；上游对照 `deepseek-ai/deepseek-harness`（MIT，默认分支 `master`）固定 tag 见 §2。

## 1. 结论摘要

| # | 问题 | 结论 |
|---|---|---|
| 1 | 实际安装版本 | Desktop `0.3.0-rc.5`，`dshBuildCommit 2166715e06e8545311716ac63f070f8ee8edcb19`（dirty=false）；runtime `@deepseek-ai/dsh-desktop-runtime` `0.3.0-rc.5`，node `24.22.3`，win32/x64；关键包均 `0.3.0-rc.5`（SHA-256 见 `evidence/source-manifest.json`） |
| 2 | DSH 是否已有计量能力 | **有原生持久化计量事实**：每次模型调用在会话事件流留下 provider `usage`；原生 `tokenUsage` 投影给出 Session 累计四桶；原生 `deriveTurnTokenUsage()` 可从完整 turn 切片证明逐 attempt / 逐 turn 精确用量；原生 `dsh-session-projection` / `dsh-session-query` 提供订阅与查询。**没有**费用/价格表、per-call 账单、官方用量导出 API、title/web-search 用量回执、Job 事件 token |
| 3 | 最接近权威事实的来源 | 原始：持久化会话日志的 `assistant/message`（`data.usage` 或 stream `usage` 块）、`assistant/attempt`（stream `usage` 块，实测多数缺失）、`compaction/summary`（带 provider/model/usage）、`message.source` 路由；聚合：`deriveTurnTokenUsage`（可证明才返回值）、`tokenUsage` 投影（Session 累计，含不可证明 turn）；展示/估算：`contextPressure`/`sessionStats`/`tokenMeter.measure`/UI turn 尾注/第三方 `.dshw-usage.json`（非权威） |
| 4 | 能否直接复用/最小适配 | **能**：QQ 前台/群聊、后台 `/task` 的每 turn 与 Session 用量可只读复用原生投影 + 原生 turn fold；`model-invocation-journal` 仅覆盖 Life 直调 `llm.stream`（无 Session，原生无持久事件），保留为 producer-observed 单源并标注 `coverage: host-model-call` |
| 5 | 是否必要建第二账本 | **不必要**：本原型不写任何文件（自测 `T16` 验证 fold/视图 0 新建文件），不建锁/sidecar/ACL 协议；仅当未来要跨 Session SQL 聚合时再评估已安装可选 `dsh-session-persistence-sqlite`（当前未启用） |
| 6 | 上一轮 N/B 问题 | N1–N5、B1–B5、B-1..B-6 **全部源自 PR #78 自建多文件锁/claim/sidecar/ACL 账本**；退回该账本后不适用。原生侧剩余约束变为：不完整/重试缺 usage 的 turn 必须保持未知（`deriveTurnTokenUsage` 返回 `undefined`）、投影累计量不能当逐 turn 事实、代次过滤只在活体观察时有意义（离线读无法证明代次，必须标注） |
| 7 | 消费者与隐私 | PR #78 持久账本版 `foreground-usage.js` 退出；PR #56 内存版及导出/比较脚本保留但需适配新行契约与未知语义；`bridge.js`/`async-task-runner.js` 读取 Session 累计量作为任务用量的口径需标注或改为完整 turn 归因；第三方 `.dshw-usage.json` 不采信；输出白名单不含正文/推理/工具参数/账号/会话 ID |
| 8 | 原型验证 | 隔离探针：`--selftest` **18/18 PASS**；对本机真实 103 个会话（79,042 事件）只读聚合：465 turn 中 438 可证明、27 未知（4 类原因），77 个纯可证明会话的逐 turn 合计与原生投影四桶 **77/77 完全相等**，24 个会话含未知 turn，2 个无 turn 会话；日志见 §7 |

## 2. 实际版本、上游固定源码与差异

### 2.1 本机安装（只读核对）

- Desktop 应用 `package.json`：`@deepseek-ai/dsh-desktop` `0.3.0-rc.5`，`dshBuildCommit=2166715e06e8545311716ac63f070f8ee8edcb19`，`dshBuildDirty=false`。
- 内嵌运行时：`@deepseek-ai/dsh-desktop-runtime` `0.3.0-rc.5`（`<DSH_INSTALL_ROOT>/dsh/package.json`）；runtime 记录：`desktopVersion 0.3.0-rc.5`、`platform win32`、`arch x64`、`node 24.22.3`、`payloadDigest 2b3f001d2591893b2ccf7980ade3a400f93f972e9d0337cc1227bb89546fb74a`。
- 计量与相关包均为 `0.3.0-rc.5`（MIT）：`dsh-token-meter`、`dsh-llm`、`dsh-llm-deepseek`、`dsh-llm-retry`、`dsh-agent-loop`、`dsh-compaction-basic`、`dsh-session-title-llm`、`dsh-session-stats`、`dsh-session-projection`、`dsh-session-projection-cache`、`dsh-session-persistence-jsonl`、`dsh-session-persistence-sqlite`（已安装但未挂载）、`dsh-session-query`、`dsh-session-query-sqlite`、`dsh-session-log-export`、`dsh-session-telemetry(-otel)`、`dsh-jobs(-local)`、`dsh-tool-jobs`、`dsh-deepseek-account`。
- 实际生效的 `dsh-base/cordis.patch.yml`：`session-persistence-jsonl`（`root: dshHomePath('sessions')`，未改 `compression`，默认 `zstd`）、`session-query-sqlite`（`path: ':memory:'`、`openAt: never`，仅精确读，不做 FTS 索引）、`session-projection`、`session-projection-cache`、`token-meter`、`jobs-local`、`deepseek-account`、`session-title-first-prompt-llm`、`compaction-basic` 等。desktop profile 的 `cordis.patch.yml` 未禁用 `token-meter`，也未新增 SQLite 持久化 provider。

### 2.2 上游固定证据（`deepseek-ai/deepseek-harness`）

| 引用 | Commit | 用途 |
|---|---|---|
| `dsh-v0.3.0-rc.5` | `42235f1263a2e7bd2e07617d27f498dcbb77a261` | 与已安装包逐文件核对（`usage-projection.ts` 同为 stateVersion 2） |
| `dsh-v0.4.0-rc.2` | `29eacede0b60be1d4943f53ab40854d55a207ffd` | 对照后续修复：`tokenUsage` 投影升为 stateVersion 3 |
| `dsh-v0.4.1-alpha.2` | `361c7c02f1cdfd9afb63042cbbdf7f909d127754` | 最新 tag；`packages/llm/token-meter/src/client.ts` 仍导出 `deriveTurnTokenUsage` |
| 修复提交 `7b4ae17a` | `7b4ae17a317d628dcecaeb0bd56f94994f9de380`（2026-12-14） | **不在 rc.5 中**：`compare/dsh-v0.3.0-rc.5...7b4ae17a` 为 `diverged`（ahead 530 / behind 7）。改动：`usage-projection` 对带 `finish` chunk 的 `assistant/attempt` 也清替换槽（stateVersion 2→3）；`turn-usage` 在 `finishClosed` 后遇下一 `assistant/attempt|message` 重新打开。**本报告不把 0.4.x 行为当成现行 rc.5 能力** |

## 3. DSH 现有能力清单（源码实证）

| 能力 | 原生位置/接口（rc.5 安装包） | 粒度 | 持久化 | 评价 |
|---|---|---|---|---|
| 模型调用事件与 provider usage | `dsh-llm` 流式 chunk；`dsh-llm-deepseek/src/translate.ts` 映射 `input_tokens→inputTokens`、`output_tokens→outputTokens`、`cache_read_input_tokens→cacheReadTokens`、`cache_creation_input_tokens→cacheWriteTokens`，`totalTokens=input+output+cacheRead+cacheWrite`；`dsh-agent-loop/src/agent.ts` 落 `assistant/attempt`/`assistant/message` 带 `usage` 与 compact `stream` | 每 attempt / 每 step 结算 | 是，会话事件流（默认 JSONL zstd） | 权威原始事实；`assistant/attempt` 常不带 usage（本机 47/48 不带） |
| Session 累计 Token 投影 | `dsh-token-meter/lib/types/usage-projection.js` `tokenUsageProjectionDefinition`：`key:'tokenUsage'`、`stateVersion:2`、四桶 `uncachedInputTokens/outputTokens/cacheReadTokens/cacheWriteTokens`；`assistant/message|attempt` 取最后 usage 样本，同 `(turn,step)` 不同桶替换/相同桶去重，`llm/retry-started` 清槽；缺失 cache 归一 0 | Session 累计（非逐 turn/attempt） | 由日志重放；`session-projection-cache` 写检查点 | 适合 Session 级展示；**不能逐轮相加**，不含 `compaction/summary`、title、web search |
| 逐 turn 精确用量 | `@deepseek-ai/dsh-token-meter/client` 导出 `deriveTurnTokenUsage(events)`（`lib/types/client.js` → `turn-usage.js`，与 `src/*` 同源） | turn（内部尝试逐 attempt 汇总） | 纯函数，无自有存储 | 仅当 turn 边界完整、每次 attempt 有合法 usage、总数一致时返回；否则 `undefined`；可选 cache/reasoning 仅当所有 attempt 上报才出现；routes 仅当所有 attempt 有 `message.source` |
| 上下文/展示估算 | `tokenMeter.measure/estimateMessage/contextPressure`（`lib/index.js`，根导出仅 `TokenMeter`）、`contextPressure` 投影、`contextBreakdown`、UI turn 尾注 | 请求/展示 | 投影/重放 | README 明示文本按 4 chars/token 等启发式，**非计费级** |
| 会话统计 | `dsh-session-stats` `sessionStats` 投影：`turns/steps/llmMs/toolMs/ttftMs/decodeMs/decodeTokens` 等 | Session 展示统计 | 重放 | `decodeTokens` 仅服务解码速度，不是完整计量 |
| 费用/价格/账单 | **无** per-call 费用或价目表；`dsh-deepseek-account` 仅 `getBalance/getProfile`（Platform 钱包余额字符串 `normal_wallets/bonus_wallets`）与 `links.usageUrl=<platform>/usage`、`topUpUrl` | 账户级余额 / 网页 | 否 | API 费用需平台账单或外部价目；探针输出 `cost:null`、`costStatus:'price-not-provided-by-dsh'` |
| 历史持久化 | `dsh-session-persistence-jsonl`：每 session 一个 append-only 日志（当前 `session.v4.jsonl.zstd`，一 batch 一 checksummed zstd 帧，批 `fsync`，崩溃保留已提交前缀、恢复时追加合成 closers、丢弃 torn 尾行）；`compression:'none'` 可写明文但需新 root | 事件级（逐条 durable） | 默认启用 | 已是权威历史来源，无需第二账本 |
| 可选 SQLite 持久化 | `dsh-session-persistence-sqlite`（**未挂载**）：`<root>/.segments/sessions.sqlite`；派生视图 `session_llm_calls`（seq/time/provider/model/turn/step/input_tokens/output_tokens/cache_read_tokens/cache_write_tokens/reasoning_tokens）、`session_tools`、`session_tool_calls`、`session_tool_results`、`session_compactions`；派生 `llm_calls` 仅取 `assistant/message` 与 `compaction/summary` 的 usage，cache 缺失为 null；README 明示“投影仍是 DSH 显示口径” | 调用/会话 | 可选 provider 自管 | 仅当未来需跨会话 SQL 聚合再评估；本轮不启用、不迁移 |
| 订阅与读取 | `dsh-session-projection`：`getProjections(session)` 返回 `{asOfSeq, values}`、`onChanged`、`onEventChanged`、`stateOf(session)`、检查点 `stateVersion` 失效重放；`dsh-session-store` `append/snapshotEvents/readEvents/eventAt`；`dsh-session-data-persisted` `open(id,{mode:'read'})` | 会话/事件 | 否 | 产品内适配首选这些公开接口，不直接读磁盘文件 |
| 历史查询 | `dsh-session-query`（`listSessions/readSession/filterSessions/filterEvents/listEvents/readSurface/readEvent/traceSession/traceEvent`）+ `dsh-session-query-sqlite`（默认内存、`openAt:never`） | 会话/事件/全文 | 搜索索引 opt-in | 精确读可用；默认不建跨会话 FTS 索引 |
| 导出 | `dsh-session-log-export`：Markdown 复制 / ZIP（含子代理、附件、消息正文） | 会话 | 文件 | **无用量报告**；含正文，不适合计量导出 |
| 遥测 | `dsh-session-telemetry(-otel)`：按配置外发有序会话活动副本，best-effort | 事件 | 否（本地） | 不是本地计量账本 |
| Jobs / 工具 / 子代理 | `job/registered`、`job/settled` 字段只有 `jobId/owner/kind/label/startedAt/finishedAt/status/cause/...`，无 token；`tool/call|result` 无 token；子代理有独立 Session（`origin:'subagent'`、`parentSession`、`delegationDepth`） | — | 事件 | 任务/工具用量需按所属 Session/turn 归集；job 事件本身不能计量 |
| 非 turn 的 LLM 调用 | `compaction/summary` 带 `provider/model/usage`；`session/title-llm-request`（34 条）与 `web/deepseek-search-llm-request`（298 条）**无 usage 字段/回执** | 调用 | 仅事件存在 | 标题/网页搜索计费**未知**；压缩用量可与 turn 分开归类 |

## 4. 权威事实分层（哪些能加、哪些不能加）

| 层 | 来源 | 粒度 | 可否相加 | 说明 |
|---|---|---|---|---|
| L1 原始事实 | durable 事件：`assistant/message`(`data.usage` 或 stream `usage`)、`assistant/attempt`、`compaction/summary`、`message.source`、`request/context|header`、`llm/retry*` | attempt / summary | 只能按事件去重后归集 | provider 上报值；缺失即缺失 |
| L2 可证明聚合 | 原生 `deriveTurnTokenUsage(turn slice)`；探针 `provableTotals` | turn | 可跨“完整且可证明”的 turn 相加 | 任一缺口→整 turn `unknown`（不估算、不补零） |
| L3 会话累计投影 | 原生 `tokenUsage`（四桶） | Session | **不可**逐轮相加；不可与 L2 相加 | 含不可证明 turn 的 `assistant/message` 样本；cache 缺失归一 0；不含 compaction/title/web search |
| L4 展示/估算 | `contextPressure/contextBreakdown/sessionStats/tokenMeter.measure/UI turn 尾注`、第三方 `.dshw-usage.json` | 请求/会话 | 不可当账单 | 启发式或按自设价目估算（人民币/百万 token、峰谷、缓存价），第三方自述“网页端与桌面端各写各的” |
| L5 账户级 | `getBalance/getProfile` 钱包余额字符串、`usageUrl` 平台网页 | 账户 | 仅余额快照 | 非 per-call 费用；真实账单未测 |
| 缺口 | 费用/价格、per-usage 稳定 ID、title/web-search usage、`assistant/attempt` 普遍缺 usage、无官方用量导出 API/跨会话聚合 API（除可选 SQLite） | — | — | 未知保持未知 |

## 5. 复用方案（最小适配，不建第二账本）

**总体**：把 DSH 默认持久化日志 + 原生投影/原生 turn fold 当作唯一会话计量来源；小满侧只保留“只读适配/视图”，不写自有账本、不建锁、不加第三存储。Life 宿主直调（无 Session）是唯一原生盲区，继续由现有 `model-invocation-journal` 作为该调用的 producer-reported 单源，但字段与覆盖标签与原生会话行分开、不相加。

| 场景 | 原生读取 | 粒度/行 | 未知处理 | 费用 |
|---|---|---|---|---|
| QQ 前台/群聊（含 Owner 会话） | 活体：`ctx.sessionProjections.getProjections(session).values.tokenUsage`（Session 展示）+ `onEventChanged` 观察到 turn/end 时用 `deriveTurnTokenUsage(turnEvents)`（或读持久化日志同一 fold）；后台：只读 `session.v4.jsonl.zstd` 或 `sessionQuery` | `turn-usage`（`coverage:'native-turn-attempts'`，带 usage/routes/retries） | 该 turn 输出 `turn-usage-unknown{usage:null,reason}`；不是 0 | `cost:null`、`costStatus:'price-not-provided-by-dsh'`/`'unknown'` |
| 后台 `/task` 会话 | 同上；任务会话通常 1..n 个 turn；读该 session 的 turn 行或任务结束时在其 session 上取 fold | `task-session-usage{complete, provableTurns, unknownTurns, provableSubtotal}` | `complete:false` + 明确原因；不得把 Session 累计投影当任务用量 | 同上 |
| Life 宿主调用（`host-model-call.mjs` 直调 `llm.stream`） | 无 Session/无原生事件：保留 `model-invocation-journal` 观察 stream usage chunk；若将来把 Life 调用放入 DSH Session（成本需另评），则可直接走原生 | `host-model-call` 行，`coverage:'host-model-call'` | `usageStatus: reported/unavailable-before-finish/not-reported` 保留现有语义 | 现有 journal 不伪造价格 |
| 压缩/标题/网页搜索 | `compaction/summary` 带 usage 单独归类为 `maintenance-compaction`（含 provider/model）；title/web search 计 `auxiliary.unknownBilling` | 调用/未知条目 | 标题/网页搜索只记请求次数与 unknown，不估算 | 未知 |
| T02 导出/比较脚本 | 只读适配到统一行契约（`kind` + `usage|null` + `coverage` + `costStatus`）；保留导出与对比，不写回 | 行 | 明确完整性 | 不填价格 |
| 第三方 `.dshw-usage.json` | 不读取、不采信；如展示需标“第三方估算” | — | — | 第三方便宜估算，非官方账单 |

**原型文件**：`fixtures/r17-p02-native-usage-reader.mjs`（纯函数库：原生导入、zstd 多帧/明文解码、torn tail 处理、fold、视图、scope 准入、聚合）与 `fixtures/r17-p02-native-usage-probe.mjs`（`--selftest` / `--sessions DIR`）。

- 运行（使用占位路径，真实路径不落库）：
  - `node r17-p02-native-usage-probe.mjs --dsh-root <DSH_INSTALL_ROOT> --selftest --json <out.json>`
  - `node r17-p02-native-usage-probe.mjs --dsh-root <DSH_INSTALL_ROOT> --sessions <DSH_HOME>/sessions --label "<DSH_HOME>/sessions" --json <out.json>`
- 探针通过 file URL 导入已安装包 `dsh-token-meter/lib/types/client.js` 与 `usage-projection.js`（不复制任何上游代码）；产品化适配应改走包公开导出：`@deepseek-ai/dsh-token-meter/client` 的 `deriveTurnTokenUsage`，以及通过 `ctx.sessionProjections` 读取已注册 `tokenUsage` 投影。
- 探针只读：fold/视图 0 新建文件（`T16`），`--json` 仅写显式输出路径；真实扫描输出仅聚合计数，不含 session id/账号/正文/绝对路径。

## 6. 缺口与最小拓展方式

| 缺口 | 现状（rc.5 实证） | 是否阻断 T02 | 最小拓展方式（不建第二账本） |
|---|---|---|---|
| 费用/价格 | 无价目表/per-call 费用；仅账户余额与网页 usage | 不阻断“真实用量”；费用按设计标缺失 | 费用保持 `null/unknown` 或由平台账单/独立价目配置做“展示层换算”，不写回计量事实；真实账单未测如实记录 |
| `assistant/attempt` 普遍无 usage | 本机 48 条 `assistant/attempt` 中 47 条无 usage；含重试的 13 个 turn 全部不可证明 | 影响“重试 turn 精确归属” | 适配层保持 unknown（已有 `reason`）；若需精确：上游在 `assistant/attempt` 落 usage（0.4.x 已有槽位修复，但上报仍需 provider/adapter 配合）或由重试策略层记录每次调用；本轮不补丁 |
| title / 网页搜索无 usage 回执 | 34 / 298 条请求事件无 usage | 不影响主聊天/turn 计量 | 仅计 `unknownBilling` 次数；若要计量需上游事件带 usage（外部调用，非小满自建） |
| Life `host-model-call` 无 Session | 直调 `llm.stream`，原生无持久事件/投影 | 不阻断（现有 journal 已观察） | 保持 `model-invocation-journal` 单源 + `coverage:'host-model-call'`；不要复制到会话账本；是否将 Life 调用纳入 DSH Session 需评估会话语义/上下文成本，本轮不改 |
| 默认持久化是 per-session zstd，不是跨会话 SQL | 默认 JSONL-zstd；`session-query-sqlite` 默认内存且 `openAt:never` | 不阻断（逐 session 只读即可） | 需要跨会话 SQL 时评估已安装可选 `dsh-session-persistence-sqlite`（会新增存储/迁移/锁语义，按 §7 复用决策另议）；当前优先逐 session 读或 `sessionQuery` |
| `deriveTurnTokenUsage` 仅 `./client` 子路径导出 | 包 `exports["./client"]` 提供；根导出仅 `TokenMeter` | 否 | 通过公开 `./client` 导入；版本升级时重跑自测（0.4.0-rc.2 投影 stateVersion 由 2→3，检查点失效重放） |
| 无官方“用量报告导出” | `session-log-export` 导出含正文；无 usage 报表 | 否 | 用只读适配按行契约导出脱敏计数，不扩展正文导出 |

## 7. 隔离原型与实测证据

### 7.1 自测（合成夹具，零网络零模型调用）

`evidence/selftest-output.txt` / `selftest-results.json`：**18/18 PASS**（`TOTAL 18 PASS 18 FAIL 0`，exit=0）。覆盖：

| 用例 | 断言要点 |
|---|---|
| `native-imports-and-baseline` | `@deepseek-ai/dsh-token-meter` 0.3.0-rc.5、`tokenUsage` key、stateVersion 2、四桶 wire keys、`deriveTurnTokenUsage` 可调用 |
| `T02` | 完整 turn 两步（`data.usage` 与仅 stream `usage` 块各一）可证明，routes 正确，投影=可证明=3350，remainder 0 |
| `T03` | 无 cache 字段时可选桶“缺失而非 0”，聚合 `cacheReadTokens:null`，投影归一 0 |
| `T04` | 重试且两 attempt 都有 usage：逐 attempt 合计（200/13/213），重试后投影槽位重置后同样计入 |
| `T05` | 重试首 attempt 无 usage：整 turn `unknown(retry-attempt-without-usage)`、usage=null；投影仅含最终上报（100/8），remainder=100/8；前台视图输出 unknown 行 |
| `T06` | assistant/message 无 usage：`unknown(assistant-without-usage)`，投影/remainder 0，未知不补零 |
| `T07` | 空 turn → `empty-turn`；有 step 无 assistant → `no-assistant-attempt` |
| `T08` | 崩溃缺 turn/end → `incomplete-turn`；torn JSONL 尾行截断后只保留已提交前缀且 `tornTail=true`，未闭合 turn 仍 unknown |
| `T09` | 恢复合成 closers（step/end+turn/end）后可证明；同一事件重复 fold 结果逐字节一致 |
| `T10` | 重叠 turn：被中断 turn `interrupted-turn` unknown，后一 turn 可证明；投影含两者，remainder 保留前者样本 |
| `T11` | `compaction/summary`（14→夹具）单独归类且**不进投影/不并 turn**；无 usage 的压缩、title、web-search 计 `unknownBilling`；无 turn 会话仅压缩行，前台 0 行 |
| `T12` | 前台行/task 视图：2 可证明 + 1 未知 → `complete:false`、`provableSubtotal` 只含 2 个 turn；聚合中投影与可证明分列，不合并相加 |
| `T13` | scope 准入：账号/代次/session/agent/connected 精确匹配才 true；陈旧代次、断连、空账号、缺代次全部 false |
| `T14` | 含 canary 的用户正文、assistant 文本、推理 chunk、工具参数/结果、压缩摘要、title 内容：输出 JSON 完全不含 canary/会话 ID/账号；行键白名单成立 |
| `T15` | 多帧 zstd（每帧 2 行）与明文 jsonl 解码/折叠结果一致 |
| `T16` | fold/视图 0 文件创建（临时目录与工作目录前后不变） |
| `T17` | Life `host-model-call` 原生缺口标记：`nativeDurableSource:false`、指出现有 producer、不得并入会话 turn |
| `T18` | 真实形态回归：无 usage 的 attempt + retry → unknown，投影仍计入最终结算 |

### 7.2 真实语料只读聚合（本机 103 个会话，仅脱敏聚合）

`evidence/real-sessions-summary.json` / `real-sessions-output.txt`（rootLabel=`<DSH_HOME>/sessions`，扫描耗时冷启动约 3.4s）：

| 指标 | 值 |
|---|---|
| 文件/会话/解码错误 | 103 / 103 / 0（全部 `session.v4.jsonl.zstd`，tornTail 0） |
| 事件总数 | 79,042 |
| turn | started 465 / ended 465 / 可证明 438 / 未知 27 / 未闭合 0 |
| 未知原因 | `retry-attempt-without-usage` 13、`assistant-without-usage` 8、`no-assistant-attempt` 4、`empty-turn` 2 |
| 尝试样本 | 有 usage 9,757（`assistant/message` 9,756 + `assistant/attempt` 1）；无 usage 54（`assistant/message` 7 + `assistant/attempt` 47） |
| 重试事件 | `llm/retry` 45 / `llm/retry-started` 45；11 个会话含重试 |
| 可证明 turn 合计（仅 438 个完整可证明 turn） | uncachedInput **30,489,176**、output **7,736,070**、cacheRead **2,275,874,176**、cacheWrite **0**、total **2,314,099,422**；可选桶：cacheRead/cacheWrite 438/438 turn 上报，reasoning 0/438（`null`） |
| 原生 `tokenUsage` 投影合计（全 103 会话） | uncachedInput **32,067,508**、output **8,408,510**、cacheRead **2,432,876,928**、cacheWrite **0**（**大于**可证明合计；差额=不可证明 turn 已上报的 `assistant/message` 样本） |
| 差值（投影 − 可证明 turn） | uncachedInput **1,578,332**、output **672,440**、cacheRead **157,002,752**、cacheWrite 0（不得与任一列相加） |
| `compaction/summary` | 14 条，14 条带 usage：uncachedInput 575,075、output 51,170、cacheRead 2,996,480、cacheWrite 0（total 3,622,725）；route `deepseek-account/deepseek-flash`；**独立于投影与 turn** |
| 辅助调用未知计费 | title 请求 34、web search 请求 298，合计 `unknownBilling:332` |
| 无 turn 归属的 usage 样本 | 0 |
| 会话维度 | 全部 turn 可证明 77；含未知 turn 24；无 turn 2；77 个纯可证明会话中“逐 turn 合计 == 原生投影四桶” **77/77**，不等 0 |
| 运行形态 | header：`agentPreset` standard 45 / unrestricted-child-b5beb73b2d 47 / xiaoman-worker 5 / chat 1 / unrestricted 2；`delegationDepth` 0:45 / 1:58；`origin:'subagent'` 58；有 `parentSession` 58 |

**解读**：① 本机历史里 24/103 个会话、27/465 个 turn 不能从原生数据证明精确 usage，主因是重试 attempt 未上报 usage 与少量消息缺 usage；按设计必须保持未知，不能按比例分摊或拿投影差反推。② 原生投影只能作为 Session 累计展示；用它逐轮相加会得到 2,314,099,422+1,578,332… 的错误账。③ 压缩调用真实存在且带 usage，若并入聊天 turn 会重复/错归属。④ title/web search 有实际调用但没有 usage，属“未知”而非零。

## 8. 上一轮问题的关系映射

**根因判断**：独立退回报告中的 N1–N5、B1–B5、B-1..B-6 全部由 PR #78 在 `foreground-usage.js` 自建的 `.lock/.claim` + sidecar meta + ACL helper + quarantine 协议引起；退回该账本、改为复用原生日志/投影后，这些问题不再是待修项。

| 上轮项 | 原根因 | 原生/本方案下状态 |
|---|---|---|
| N1 异常锁/陈旧 reclaim/PID 复用（B-1、B-2） | 自建文件锁 + 回收 TOCTOU | 不适用：适配层无锁；原生持久化写锁由 DSH 内核/命名信号量管理，只读不竞争 |
| N2 锁/ACL 失败缺口跨重启核实（B-3、B-5） | 账本/sidecar/缺口非事务 + Windows ACL 超时缓存 | 不再存在；原生事件 durability 与 torn-tail 由持久化负责；未知 turn 由 fold 结果直接给出且可重放验证 |
| N3 quarantine 修剪历史 | 自制隔离目录 | 退出，不适用 |
| N4 淘汰 writer / generation 虚假缺口（B-4） | 账号级 writer registry 套单代行 | 适配层无 writer 概念；scope 准入（T13）只在活体归属时按 account/generation/session/agent 过滤，离线读标注 `generation` 未验证 |
| N5 空账本与导出契约 | 自制 summary/export 契约 | 由原生日志/投影 + 探针行契约替代（空会话/无 turn/未知/零区分，T07/T11/T12） |
| B1 多进程锁竞争漏记；B2 异常锁挂死；B3 ACL 失败仍写/超时；B4 quarantine 有界；B5 路径/硬链接/额外字段 | 均为自建账本协议 | 不适用；本原型不写计量文件（T16），只做形状/白名单校验（T14） |
| B-6 组合准入/架构清单 | 新状态目录/writer/导出字段未登记 | 本轮不改产品路径；未来产品化仅新增只读视图/适配代码，必须登记架构清单 |
| 其余语义（明确保留） | — | 不完整/重试缺 usage 保持 unknown；重试与尝试不重复计数；会话累计不逐轮相加；不合并投影与 turn；不保留正文（T05/T06/T08/T10/T12/T14） |

## 9. 现有代码处置建议（退出 / 保留 / 适配）

| 现有代码 | 处置 | 说明 |
|---|---|---|
| PR #78 `overlay/dsh-onebot-qq/lib/foreground-usage.js`（1570 行持久账本版）及其导出的 ledgers/锁/ACL/quarantine 契约、配套导出字段 | **退出** | 与原生会话日志重复；锁/sidecar/ACL 是 N/B 阻断根因；不迁移其历史账本数据 |
| PR #56 内存版 `foreground-usage.js`（116 行，当前已安装 0.12.1 为 6512B 内存版） | **保留思路、适配** | 不再用 `turn/start..turn/end` 的投影差做前台归因（投影累计会带入不可证明 turn，turn/end 差值在并发/压缩/标题调用下不等于该 turn）；改为原生 `deriveTurnTokenUsage` 或持久日志 fold；保留会话/代次绑定但仅作准入 |
| `overlay/dsh-onebot-qq/lib/bridge.js`（构造函数 `foregroundUsage = new ForegroundUsageMeter({read: ...})`、`readPromptTokens`、`readTokenUsage`） | **适配** | 删除自制 meter 的 dataDir/锁参数；`readTokenUsage` 仅可作“Session 累计展示”，不可当任务/单轮用量；`readPromptTokens`（`contextPressure.pressureTokens`）仍是最近请求 prompt 规模，非账单 |
| `overlay/dsh-onebot-qq/lib/async-task-runner.js`（`_usageReported`、`readTokenUsage` 写 `task.tokenUsage`） | **适配** | 现逻辑：执行期间只要见过一次 usage 且读到的 Session 累计四键为安全整数，就把**整个 Session 累计**写入任务用量；若任务 Session 有重试/多轮/恢复追加，会误归属且掩盖未知。建议产出行契约 `task-session-usage{complete,unknownTurns,provableSubtotal}`，由所属 Session 的 turn 行在任务结束时归集 |
| `overlay/dsh-dafeiyu-life/lib/host-model-call.mjs`（206 行，`llm.stream` 观察 `usage` chunk，`onUsage/onTiming`） | **保留** | 该路径无 Session，是 Life 宿主调用的唯一直接观察点；usage 字段映射与原生桶一致；继续 `usageStatus` 三态 |
| `overlay/dsh-dafeiyu-life/lib/model-invocation-journal.mjs`（183 行） | **保留（限定范围）** | 仅作 host-model-call 的 producer-observed 记录（`coverage:'host-model-call'`），不与 Session turn 行混算、不做第二会话账本；其内部锁/账户作用域不在本轮退出范围（本轮不改产品） |
| PR #56 `scripts/t02-qq-foreground-export.mjs`、`t02-life-journal-export.mjs`、`t02-metering-compare.mjs` | **保留、升级契约** | 现有 `COUNTER_FIELDS` 适配器只认数字计数器，无法表达 `usage:null`/`unknown`/`complete:false`/scope 未验证；升级后消费探针行契约再对比 |
| PR #78 `scripts/t02-qq-foreground-export.mjs`（账本导出） | **退出** | 随账本移除 |
| 第三方 `dsh-whale-widget`（0.4.3）`.dshw-usage.json` | **不采用为事实源** | 仅监听 `assistant/message` 按 `(session,turn)` 聚合、自设人民币价目与峰谷/缓存价，忽略 attempt/重试/压缩；只可标注“第三方估算” |

## 10. 迁移与回退方案

- **迁移（未来实施时，本轮不执行）**：
  1. 阶段 A（只读并行）：产品内新增只读适配层（投影 `tokenUsage` + `deriveTurnTokenUsage`/持久事件），与现有内存 meter 并行输出对比；不改回复、权限、调度，不写新文件。
  2. 阶段 B：QQ 前台/`/task` 改用新行契约，`task.tokenUsage` 语义改为 `complete/provableSubtotal/unknownTurns`；`foreground-usage` 旧契约只读保留一版，确认消费者（`t02-*`、报表）全部切换后删除。
  3. 阶段 C：删除 PR #78 持久账本与相关导出字段；不迁移旧账本行（旧数据留在 `<DSH_HOME>/data/qq-foreground-usage*` 原地或按运维策略归档，新逻辑不读）。
  4. Life host 调用保持原 journal，不迁移；若以后把 Life 调用纳入 DSH Session，再单独评估。
- **回退**：原生日志始终是唯一持久事实，回退只需恢复旧读取代码开关，无需数据回写/重建；若未来可选启用 SQLite provider，它属于新配置与存储迁移，需单独评审并可切回 JSONL 读取；探针为独立文件，移除分支即可回退。
- **升级注意**：`0.3.0-rc.5 → 0.4.x` 时 `tokenUsage` stateVersion 2→3（检查点失效重放）、`deriveTurnTokenUsage` 重试续接语义变更；升级前必须重跑 `--selftest` 与真实语料聚合对比（本报告基线为 rc.5，本任务不升级）。

## 11. 成本与兼容性分析

- **新增依赖**：0（探针仅用 Node 内置 `fs/path/zlib/crypto/url` 与已安装 DSH 包；无第三方库、无 SQLite 驱动）。
- **新增模型调用**：0（纯日志读取/重放）。
- **新增持久化**：0（不改 DSH 配置；不写自有账本；真实扫描只读）。运行期若产品内接入，优先 `getProjections` 同步读取 + turn 结束时一次 O(turn 切片) 折叠，无需后台扫描；离线读取 103 会话/79,042 事件冷扫描约 3.4s，属可接受批处理成本。
- **兼容性**：rc.5 与上游 `dsh-v0.3.0-rc.5` 源码一致（`usage-projection.ts` stateVersion 2）；包公开导出 `./client` 与 `./package.json`；投影客户端视图四桶稳定；`assistant/attempt` usage 上报不稳定是数据现实而非接口问题。与 0.4.x 的差异已被识别并列为升级前复验项。
- **隐私/安全**：探针输出仅数字计数、枚举、截断哈希；canary 测试（T14）证明正文/推理/工具参数/压缩摘要不进入输出；真实扫描聚合不含会话 ID/账号/路径。消费者若直接转发原始事件会包含正文（`session-log-export`、telemetry、tool 事件），计量适配只取 usage/route/计数。
- **未测/限制**：未调用真实模型或平台账单，费用与真实扣费无法核对；真实语料来自本机既有会话（含子代理会话 58 个），不代表全部用户分布；未测试运行中 DSH 进程同时追加的并发读取（探针为离线只读；原生持久化自身有单写者内核锁与批 fsync，活体读取应走投影/`sessionQuery` 而非直接读文件）。

## 12. 交付物与证据

- `docs/research/R17-P02-DSH-METERING/R17-P02-DSH-METERING.md`（本报告）
- `docs/research/R17-P02-DSH-METERING/fixtures/r17-p02-native-usage-reader.mjs`
- `docs/research/R17-P02-DSH-METERING/fixtures/r17-p02-native-usage-probe.mjs`
- `docs/research/R17-P02-DSH-METERING/evidence/selftest-results.json`
- `docs/research/R17-P02-DSH-METERING/evidence/selftest-output.txt`
- `docs/research/R17-P02-DSH-METERING/evidence/real-sessions-summary.json`
- `docs/research/R17-P02-DSH-METERING/evidence/real-sessions-output.txt`
- `docs/research/R17-P02-DSH-METERING/evidence/source-manifest.json`

未完成项：真实模型/账单核对（本任务未授权真实计费验证）；产品级接入与旧消费者改造（按要求仅隔离原型、不改产品）；0.4.x 升级验证（不升级安装版本）。
