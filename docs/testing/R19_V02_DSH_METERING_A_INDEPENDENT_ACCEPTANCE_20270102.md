# R19-V02-DSH-METERING-A｜DSH rc.5 原生计量验收独立报告（2027-01-02）

- **任务编号**：R19-V02-DSH-METERING-A
- **会话名称**：R19-V02-DSH-METERING-A｜原生计量验收
- **报告交付**：独立证据分支 `acceptance/r19-v02-dsh-metering-a-evidence-20270102`；父提交固定为候选 HEAD `b6a672894bb78751324780428972d141a0b14702`。本分支仅新增本报告、独立探针与独立证据日志，**未修改候选代码/测试/补丁/CI/锁定设计/`management/status`**，未切换正式计量口径，未合并或部署。
- **固定验收对象**：
  - PR #83 候选 HEAD：`b6a672894bb78751324780428972d141a0b14702`（单提交 `R18-D02: add default-off DSH rc.5 native metering shadow`）
  - 固定基线 PR #56：`b32aad24f54a49064f06e785b1f38d6da1495c00`
  - 原生计量研究/原型 P02：`007e0a20dd9861bdd63cc2a9b3582e5174464ac4`（只读参考）
  - 旧 PR #78 及退回报告：`7cda3eace7125dc38f0b3790e44f8eea6a47c681`、`e41d46ee50ec8676e31d4309afd2ad3336aa8484`（仅作只读对照，不复用其账本）
  - 验收时读取 main：`4a5143fd6176dbcc0b86119107a9f566186d3b60`；`management/status`：`d8ceb7ec9cd4fe853c6cd3cc132aa6e20246e7d5`
- **环境**：Windows x64；Node v24.22.3（与固定 CI 的 Node 24 对齐）与 Node v22.23.4；已安装 DSH Desktop/runtime `0.3.0-rc.5`（`@deepseek-ai/dsh-token-meter@0.3.0-rc.5`，`tokenUsage` 投影 `stateVersion: 2`）。仅隔离读取与内存探针，未调用真实模型/QQ/平台账单。
- **范围声明**：只做独立验收；未改候选工作树；未执行真实计费，因而不对真实费用/账单作任何推断。

## 1. 验收结论（明确裁定）

### 1.1 总裁定：**独立验收不通过，退回修复（FAIL）**

PR #83 的默认关闭、只读、纯内存定位成立，原有系统未受影响；原 20 项测试、全量回归、固定 Windows CI、补丁发行一致性、AST 架构边界均通过；真实 rc.5 `deriveTurnTokenUsage` 与 `tokenUsage` 投影口径也基本吻合。但独立验收发现以下**阻断项**，在修复并重新固定 SHA 复验前，不批准作为“实际接线/可并行观测”的验收通过：

| 编号 | 阻断问题 | 独立复现 |
| --- | --- | --- |
| **B1（阻断｜真实 API/资源释放）** | `analyzePersistedSession` 用 `observation?.dispose?.()` 释放租约，但 rc.5 `SessionObservation` **只有 `[Symbol.dispose]`，没有 `.dispose` 方法**；真实租约从未释放。`prepare` 租约会一直钉住缓存项（`refs` 不归零、无法淘汰）。候选测试使用带 `.dispose()` 的伪造对象，未覆盖真实接口。 | 独立探针 `persistedObservationDispose`：`observationHasDisposeMethod:"undefined"`、`observationHasSymbolDispose:"function"`、`symbolDisposeCallsAfterAnalyze:0`、`leaseReleased:false`；见 §2.1 |
| **B2（阻断｜重复计量）** | 前台影子的 `compaction/summary`、`session/title-llm-request`、`web/deepseek-search-llm-request` 分支在 seq 去重**之前**直接记录并返回；同一 `seq` 重复送达会重复累计。压缩用量 34→**68**、辅助计数 1→**2**、`unknownBilling` 2→**4**。这些事件也不推进 `#latestSeq`，旧 seq 的压缩/辅助事件同样可被重复接受。 | 独立探针 `duplicateCompactionAux`：`compactionRowsStored:2`、`compactionUsageTotalTokensStored:68`、`summaryAuxiliary:{titleLlmRequests:2,webSearchLlmRequests:2,unknownBilling:4}`、`duplicateAccepted:true`；见 §2.2 |
| **B3（阻断｜实际接线缺失）** | 生产装配入口 `overlay/dsh-onebot-qq/lib/index.js:618` 构造 `ChatBridge` 时**没有**注入 `nativeMeteringShadow`，也没有创建影子、加载 rc.5 客户端或提供 `readProjection`；无任何配置键/默认启用路径。全仓生产模块中 `NativeMeteringShadow`/`loadNativeTokenMeterClient` 仅存在于新模块本身与测试中，只有测试/外部调用手动给 `bridge.nativeMeteringShadow` 赋值才产生任何观测。真实宿主当前始终 0 行影子输出，“默认关闭”实际是“完全未接入”。 | 独立静态核验 `wiring`：`indexAssemblesShadow:false`、`indexLoadsClient:false`、`bridgeCreatesShadow:false`、`runnerCreatesShadow:false`、`productionFilesReferencingShadow:["async-task-runner.js","bridge.js","native-metering-shadow.js"]`、`defaultOffDisabledObserve.status:"disabled"`；见 §2.3 |
| **B4（阻断｜子代理归属未接入真实链路）** | DSH 子代理拥有独立 Session（`origin:'subagent'`、`delegationDepth`、独立会话 id），但 `bridge.onSessionEvent` 对不在 `bySession` 映射的会话在调用影子前即早退（`bridge.js:2120-2126`），真实子代理会话不是 QQ chat 会话，事件不会送入影子。适配层按 `header.origin/delegationDepth` 分类子代理的能力只在手动映射或离线分析时可用，真实运行链路没有子代理输入与归属。 | 独立探针 `subagentLiveWiring`：`unmappedSessionEventsDeliveredToShadow:0`；手动映射后影子才收到事件且 `analyzeSessionEvents` 能判 `subagent`；见 §2.4 |

四项阻断中，B1 直接违反“资源释放/复用 rc.5 实际公开接口”，B2 直接违反“避免重复计量”，B3/B4 直接违反“验证实际接线”以及“子代理归属”。因此本次独立验收裁定为**不通过**。

### 1.2 重要不符与观察项（需一并处理或明确裁定）

| 编号 | 问题 | 证据 |
| --- | --- | --- |
| **I1（重要｜跨账号隔离声明不成立）** | `#filtered` 中 `!scope` 时匹配全部条目；调用 `summary()` / `snapshot()` 不传 scope 会把不同账号、不同代次的用量聚合在一起。报告 §3 声称“snapshot/summary 按 account + generation（及可选 chat）隔离，不跨账号代次聚合”，仅在显式传 scope 时成立。探针：账号 A 110、账号 B 110，`summary()` 无参得到 `samples:2, total:220`。 | `crossAccountNoScope`；源码 `native-metering-shadow.js:1217-1231` |
| **I2（重要｜继承前缀字段错误）** | `inheritedTurnPrefix = Math.min(turns.length, inheritedEventCount)` 用“事件数”截断“轮次数”，不是按事件序号切分继承前缀。两轮共 10 个事件时，`inheritedEventCount:5`（恰好第一轮全部事件）输出 `inheritedTurnPrefix:2`，把第二轮也标为继承；`inheritedEventCount:2`（仅第一轮前两条事件）也输出 2。该字段若被消费者用于去重会错误跳过自有轮次。 | `inheritedTurnPrefix`；源码 `native-metering-shadow.js:610-613` |
| **I3（观察｜空任务语义）** | 空事件、合法会话分析为 `status:'ok'`、`turns:[]`，`buildTaskSessionUsage` 返回 `complete:true` 且 `provableSubtotal` 各项为 `null`（未补零）。是否将“无轮次”视为完整需在契约中明确，当前易被消费者读成“完整且无用量”。 | `taskEmptySemantics`；`native-metering-shadow.js:683-703` |

其余负例边界与缺口见 §3、§5。

## 2. 阻断项细节与复现

> 复现材料：`docs/testing/evidence/r19-v02-dsh-metering-a/probes/independent-probes.mjs`，输出 `.../outputs/independent-probes-results.json`。探针只读候选模块与已安装 rc.5 包。

### B1 `observeSession` 租约未释放（真实 rc.5 API 不符）

- 代码位置：`overlay/dsh-onebot-qq/lib/native-metering-shadow.js:794-806`：
  - `observation = await sessionQuery.observeSession(sessionId, { projectionMode: 'all', ... });`
  - `finally { try { observation?.dispose?.(); } catch {} }`
- rc.5 实际公开契约：`@deepseek-ai/dsh-session-query` 的 `SessionObservation extends Disposable`，`preparedLease` 与 `live` 返回对象均只提供 `[Symbol.dispose]`（`src/observation.ts:265-334`，安装版 `lib/types/observation.js:163-230` 同形），**不提供 `.dispose` 方法**。`observation?.dispose?.()` 恒为空操作。
- 探针：使用只带 `[Symbol.dispose]` 的 rc.5 形状租约调用 `analyzePersistedSession`，分析成功但 `symbolDisposeCallsAfterAnalyze === 0`、`leaseReleased === false`。候选原有测试的假对象 `observeSession() { return { projections, dispose() {...} } }` 提供了真实 rc.5 不存在的 `.dispose()`，制造了假阳性。
- 影响：每次只读分析持久会话都泄漏一个 observation lease；`SessionObservationReader` 的 prepared 缓存项 `refs` 永不归零，不能被淘汰/替换，长时间或批量读取会钉住缓存与内存。直接违反任务重点“资源释放”和“复用 rc.5 实际公开接口”。
- 建议：释放时同时调用 `observation?.[Symbol.dispose]?.()`（并兼容测试替身可保留 `.dispose?.()`），确保 `finally` 内无异常外泄；增加“只有 `[Symbol.dispose]` 的租约必须被释放”的负例，最好直接以 rc.5 `observeSession` 返回对象形状回归。

### B2 压缩/辅助事件绕过 seq 去重，重复计量

- 代码位置：`native-metering-shadow.js:1120-1133` 在 `seq` 去重（`:1135-1142`）之前处理 `compaction/summary` 与 `AUX_EVENT_TYPES`（title/web search）并直接 `return`；这些事件既不走 `#latestSeq` 比较，也不更新 `#latestSeq`。
- 探针：对一个有效绑定流先送入完整一轮（真实 rc.5 fold），再以同一 `seq:100` 重放两次压缩（usage 34）、同一 `seq:101` 重放两次标题请求、同一 `seq:102` 重放两次搜索请求：
  - 压缩行 2 条，合计 `totalTokens: 68`（期望 34）；
  - `auxiliary: { titleLlmRequests: 2, webSearchLlmRequests: 2, unknownBilling: 4 }`（期望 1/1/2）；
  - 对照：同一 `turn/end` 重放被 `stale-sequence` 拒绝，轮次仍 1 行，说明只有压缩/辅助分支缺失去重。
- 影响：主机/桥接重放重复事件、或调用方对同一 seq 再投递时，影子会高报压缩 token 与未知计费次数；并且压缩/辅助事件不会约束后续 seq，破坏“按 seq 单调去重”的统一不变量。任务重点明确要求“避免重复计量”。（任务运行器在转交影子前有 `_lastEventSeq` 去重，故该缺陷在后台流较不易触发，但前台桥接与直接 API 均会触发。）
- 建议：所有相关事件（包括压缩、标题、搜索）先统一做 `seq` 单调/重复校验，再分发；记录压缩/辅助事件的 seq 并更新最新 seq；增加同 seq 重放压缩/辅助/乱序的独立负例。

### B3 生产装配无影子实例/无 rc.5 客户端加载/无投影读取回调

- 核验：`overlay/dsh-onebot-qq/lib/index.js:618` `new ChatBridge({...})` 的依赖对象没有 `nativeMeteringShadow`，全文件无 `dsh-token-meter`/`NativeMeteringShadow` 引用；`bridge.js`、`async-task-runner.js` 只把注入值原样保存/转发，不创建实例；`scripts/architecture-manifests/config-sources.json` 无任何新配置键；`loadNativeTokenMeterClient` 仅被新模块导出与测试调用。
- 探针 `wiring`：`productionFilesReferencingShadow` 仅 3 个文件（其中 `bridge.js`/`async-task-runner.js` 只是可选读取，`native-metering-shadow.js` 是定义本身），`indexAssemblesShadow:false`、`indexLoadsClient:false`、`bridgeCreatesShadow:false`、`runnerCreatesShadow:false`、`testConstructsShadow:true`；默认 `resolvedNativeMeteringShadow()` 为 `null`，关闭态 `observe` 返回 `{recorded:false,status:"disabled"}`、`snapshot()` 为空。
- 影响：候选实现了“可被注入的只读适配器 + 测试内注入”，但没有可启用/可装配的实际接线。真实宿主中不会有任何影子行、不会做旧新比较，也无法验证“真实受控 host”的原生并行观测。报告 §2/§5 表述“桥接旁路注入”“生命周期 dispose/forget”只在测试手动赋值下成立。
- 建议：在明确默认关闭（例如仅显式调用/隔离装配注入，不开放生产配置键或默认启用）的前提下，于装配入口创建/加载真实 rc.5 客户端与 `ctx.sessionProjections` 读取回调并注入 bridge/runner；或由主控明确将本任务改判为“仅适配器层、不含实际接线”。在现状下不能签收“实际接线”。

### B4 子代理事件不进入真实运行链路

- rc.5 子代理为独立 Session（`dsh-subagent/src/child-agent.ts:140` 设置 `origin:'subagent'` 与 `delegationDepth`；R17-P02 已实证 58 个子代理会话）。`bridge.onSessionEvent` 先调用 `asyncTasks.onSessionEvent`，随后按 `this.bySession.get(session.id)` 找 chat，找不到即在 `:2120-2126` 提前返回，影子 `observe` 位于 `:2141` 之后。真实子代理会话 id 不会出现在 QQ `bySession` 映射中，因此事件永远不送达影子。
- 探针：向真实 `ChatBridge` 实例（测试装配）注入影子探针，发送未映射子代理会话的完整 turn 事件，影子收到 0 次；手动将该会话 id 写入 `bySession`/`chats` 后才会收到事件（且 `analyzeSessionEvents` 可将 `origin:'subagent'` 判为 `subagent`）。生产代码亦无其他代码调用影子/离线分析入口。
- 影响：适配器的 `subagent` 分类与独立归类只是纯函数能力；真实运行链路的子代理用量若不能被观察，就可能在后续接入时被漏记，或若简单按父会话投影处理又会混入/重复。与任务重点“子代理归属、避免重复计量”直接相关。
- 建议：由宿主 session/event 订阅在影子侧接收所有相关会话（包括子代理），按子代理自身 session 建流并标记其父会话/所属 chat 关系，明确不与父会话/前台相加；或明确排除范围并在正式接线时补齐，附真实隔离子代理负例。

## 3. 已独立验证通过的部分

| 验证面 | 结果 | 证据 |
| --- | --- | --- |
| 固定对象核对 | 本地固定 HEAD `b6a672894bb78751324780428972d141a0b14702`，单父提交 `b32aad24f54a49064f06e785b1f38d6da1495c00`；PR #83 `open/draft`，GitHub API `head.sha` 与固定 SHA 一致；`git diff --name-status` 仅 9 个文件（新增报告/影子/测试，改 runner/bridge/final-sync/边界清单/资源清单/断言计数） | `outputs/pr83-files.txt`；GitHub API 只读回读 |
| 候选新增 20 项测试（原样） | **20/20 PASS**（Node v24.22.3 + `DSH_RUNTIME_ROOT` 指向已安装 rc.5；含真实 rc.5 客户端条件用例）；无运行时 **19 pass / 1 skip**（与候选声明一致） | `outputs/new-20-tests-node24-dsh.log`、`...-noruntime.log` |
| 全量回归与门禁 | Node v24 + rc.5 运行时：**497 tests / 497 pass / 0 fail / 0 skip**，语法/补丁覆盖/隐私/设计锁定全通过；无运行时 **496 pass / 0 fail / 1 skip** | `outputs/check-all-node24-dsh.log`、`...-noruntime.log` |
| 固定 Windows CI | 提交 `b6a6728` 的检查 `check-all (windows-latest)`（[Actions 运行记录](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53262363675/job/164944073677)）**completed/success**（2027-01-02T06:49:31Z–06:50:23Z）；唯一注解为 GitHub Actions Node 20 弃用警告，不影响结论 | `outputs/ci-head-run.json`；GitHub API 独立回读 |
| 发行一致性 | `verify-patch-coverage`：Life 56 补丁文件（1 保持上游原样）、OneBot 37 补丁文件；`verify-patch-apply`：Life 57 文件、OneBot 37 文件与 overlay 逐字节 LF 归一一致；`final-sync.patch` 已同步新增模块与接入点 | `outputs/check-all-node24-dsh.log`；`outputs/ast-audit-patch-apply.log` |
| AST 架构边界 | Acorn 提取 fixtures 通过；`XIAOMAN_AST_AUDIT=1`：`ast-regressions {forbidden:[],expandedCycles:[]}`；架构分类 `classified:444, unclassified:0`、`architecture-boundaries:[]`；清单 `resources:46`、`dynamicLoads:4`、`cycleBoundaries:2`（既有 2 历史环）；依赖图无未解析边；`native-metering-shadow.js` 归类 `observability` | `outputs/ast-audit-verify.log`、`outputs/ast-audit-patch-apply.log` |
| 默认关闭与旧系统隔离 | 无新增配置键；默认 bridge 注入为 `null`；默认 `observe` 返回 disabled、`snapshot()` 空、`summary().status:'disabled'`；未改 `foreground-usage.js`、`task.tokenUsage`、Life journal、导出脚本；全量 497 项原测试通过；关闭态仅多出 `try/catch` 旁路调用，不改变事件处理/返回值 | `wiring`、diff 清单、全量日志 |
| 真实 rc.5 计量能力 | 公开 `./client` 加载器仅接受 rc.5；真实 `deriveTurnTokenUsage`：完整单轮/仅 stream usage/重试两次均有 usage 可证明；重试首 attempt 缺 usage → `unknown(retry-attempt-without-usage)`、`usage:null`；`usage:null` → `assistant-without-usage`；矛盾桶 → `invalid-or-contradictory-usage`；真实 `tokenUsage` 投影定义（stateVersion 2）apply 结果与可证明轮次四桶相等（110/133/0），压缩/标题不进入投影 | `realRc5Integration`、20 项测试日志 |
| 真实零值与缺失值 | 全零 usage（含缓存桶/不含缓存桶）→ `provable` 且桶值为 `0`，不被当作 `null/unknown`；投影全零 → `provable`、比较 `equal:true`；可选缓存桶缺失保持缺省、子计为 `null`；缺失 usage 保持 `unknown/null`；缺失事件 → `events-unavailable`；缺失投影 → `projection-unavailable` | `realRc5Integration`、`zeroComparison` |
| 并发/跨账号（显式 scope） | 16 个流（4 账号 × 4 代次）以相同 seq 交错两轮：每个 chat 显式 scope 查询均为 2 个可证明轮、合计 32 Token、无串扰；按 account+generation 查询各自只返回本账号代次数据；`dispose()`/`forget()` 可清理活动轮并标记 `interrupted-turn`，复用同 seq 可重新开始 | `concurrencyStress`、`reuseAndRelease`（注意 I1 无 scope 泄漏、B1 租约泄漏） |
| 重启语义 | 新影子实例无历史、`snapshot(scope)` 为空、迟到 `turn/end` 返回 `no-active-turn`；持久会话只读分析可重放并返回行（但存在 B1 租约泄漏） | `reuseAndRelease`、20 项测试 |
| 隐私/脱敏 | 探针与测试 canary 未在 `snapshot/summary/analysis` 出现原始 session id、账号、chat、正文、压缩摘要、标题/搜索内容、工具错误/路径；路由标签白名单长度截断；输出仅 hash `sessionRef` 与数值计数 | 20 项测试 + `realRc5Integration` 输出 |
| N/B 复用边界（对照旧 #78） | 未新增账本文件/锁/sidecar/ACL/目录扫描/SQLite；新增模块不写文件、不启动模型、不引入外部依赖（仅 `node:crypto`/`node:path`/`node:module`）；Life 直接调用边界声明保留 `model-invocation-journal` / `host-model-call` 唯一来源，未复制其行到会话流 | 源码审阅、diff、20 项测试、全量日志 |

## 4. 复核方法与边界

- **未修改候选**：所有探针在工作区外的独立目录运行；候选 worktree `git status` 保持干净（仅验收脚本临时生成的 `dependency-inventory.json` 已在验收中删除，未进提交）。
- **真实受控 host 限制**：本机以已安装 rc.5 公开客户端、已安装 `tokenUsageProjectionDefinition` 真实折叠、以及真实 `ChatBridge`/`AsyncTaskRunner` 测试装配进行受控验证；未启动真实 QQ/真实模型/生产 DSH 桌面会话，未验证真实平台账单或价格。因 B3，当前候选在真实宿主中也没有可激活的原生影子实例，无法给出真实宿主原生计量产出证据。
- **未发现的问题**：未发现额外持久化写入者、并发锁竞争、ACL/路径问题或费用估算；旧第三方 `.dshw-usage.json` 未被读取；未修改锁定设计/管理状态/CI。
- **残余风险**：除 B1–B4/I1–I3 外，观察器不检查 `seq` 连续性（仅检查单调不重复），若中间漏投压缩/辅助事件仍可能静默少计；建议在统一 seq 去重时一并明确缺口策略。

## 5. 复现命令（使用占位路径；Windows PowerShell/Git Bash 均可）

```bash
# 固定候选与已安装 DSH rc.5 根目录（替换为你的隔离路径）
export R19_CANDIDATE_ROOT=/path/to/worktree-at-b6a6728
export DSH_RUNTIME_ROOT=/path/to/installed-dsh-0.3.0-rc.5

# 1) 原 20 项测试（含真实 rc.5 客户端条件用例）
cd "$R19_CANDIDATE_ROOT"
node --test test/r18-d02-native-metering-shadow.test.mjs
DSH_RUNTIME_ROOT="$DSH_RUNTIME_ROOT" node --test test/r18-d02-native-metering-shadow.test.mjs

# 2) 全量门禁（Node 24，与固定 CI 对齐；可选 DSH_RUNTIME_ROOT）
node scripts/check-all.mjs
DSH_RUNTIME_ROOT="$DSH_RUNTIME_ROOT" node scripts/check-all.mjs

# 3) 发行一致性与 AST 审计（需 acorn，按 CI 前置安装）
node scripts/verify-patch-coverage.mjs
node scripts/verify-patch-apply.mjs
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs

# 4) 独立探针（只读候选与 rc.5 包；输出本报告 §1/§2 数据）
cd /path/to/evidence-branch-root
R19_CANDIDATE_ROOT="$R19_CANDIDATE_ROOT" DSH_RUNTIME_ROOT="$DSH_RUNTIME_ROOT" \
  node docs/testing/evidence/r19-v02-dsh-metering-a/probes/independent-probes.mjs
```

## 6. 证据清单

- 本报告：`docs/testing/R19_V02_DSH_METERING_A_INDEPENDENT_ACCEPTANCE_20270102.md`
- 独立探针源码：`docs/testing/evidence/r19-v02-dsh-metering-a/probes/independent-probes.mjs`
- 探针结果：`.../outputs/independent-probes-results.json`
- 原 20 项测试日志（有/无 rc.5 运行时）：`.../outputs/new-20-tests-node24-dsh.log`、`.../outputs/new-20-tests-node24-noruntime.log`
- 全量门禁日志：`.../outputs/check-all-node24-dsh.log`、`.../outputs/check-all-node24-noruntime.log`
- 补丁/AST 日志：`.../outputs/ast-audit-verify.log`、`.../outputs/ast-audit-patch-apply.log`
- 固定 CI 检查摘要：`.../outputs/ci-head-run.json`
- 候选变更文件清单：`.../outputs/pr83-files.txt`

**最终建议**：退回开发修复 B1–B4，并处理 I1–I3；修复后重新固定候选 SHA、重跑原 20 项与本报告独立探针（含真实 Symbol.dispose 租约、重复压缩/辅助 seq、真实装配/子代理接线负例）再由独立会话复验。在此之前不进入任何正式计量口径或上线/合并流程。
