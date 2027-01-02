# R21-V02-DSH-METERING-B｜PR #92 原生计量增量独立验收报告（2027-01-02）

- **任务编号**：R21-V02-DSH-METERING-B
- **会话名称**：R21-V02-DSH-METERING-B｜原生计量验收
- **固定验收对象**：PR #92 候选 HEAD `09e6cfe237107fb3f8c681e44cf6bbc5f4367d6e`（`codex/r20-d02-dsh-metering-b-20270102`；单提交）
- **开发基线/对照**：PR #83 候选 `b6a672894bb78751324780428972d141a0b14702`
- **上一轮退回报告**：`285886a3c180d42937a631bdcd4b46c9407f5c17`（R19-V02-DSH-METERING-A）
- **证据交付**：独立分支 `acceptance/r21-v02-dsh-metering-b-independent-evidence-20270102`，父提交为上述固定候选 HEAD；本分支只新增本报告、独立探针与实测输出，**未修改候选代码/测试/补丁/CI/锁定设计/`management/status`**，未合并、未部署。
- **读取的管理状态**：`management/status` `6ccc42baa16de37ba120b9aa23f8740867ab9a31`；`main` `4a5143fd6176dbcc0b86119107a9f566186d3b60`（AGENTS / 开发须知 / 状态入口）
- **环境**：Windows x64；Node v24.22.3（与固定 Windows CI 对齐）；已安装 DSH `0.3.0-rc.5`（`@deepseek-ai/dsh-token-meter@0.3.0-rc.5`，`tokenUsage` 投影 `stateVersion: 2`）。未连接真实 QQ、未调用真实模型、未读取/推断真实平台账单。
- **范围声明**：增量独立验收；不重复全部历史测试（固定 CI 全量由远端回读佐证，本地只跑定向 28 项、独立探针与发行/AST 检查）。

## 1. 验收结论

### 1.1 总裁定：**独立验收不通过（FAIL，退回修复）**

上一轮 R19 指出的 **B1–B4、I1–I3 七项均已在固定候选上独立复验修复**（原独立探针 RED→GREEN；真实 rc.5 宿主装配、真实 `Symbol.dispose` 释放、真正原生子代理会话、父子归属、异常退出清理均实测通过）。

但本轮新增的“seq 缺口”诊断与诊断输出引入两项**新的阻断问题**，在修复并重新固定 SHA 前不签收：

| 编号 | 阻断问题 | 独立实测 |
| --- | --- | --- |
| **N1（阻断｜缺口口径错误）** | `NativeMeteringShadow.observe` 对不属于计量范围的正常 DSH 事件（`user/message`、`tool/call`、`tool/result` 等）提前返回，未推进每流最后观察到的 `seq`；因此下一个计量相关事件到来时，把中间未纳入计量的正常事件误计为 `sequenceGaps`。真实多轮/带工具调用的连续日志会持续误报缺口。 | 连续原始事件 seq 0..13 全部送达（含两轮、`user/message`、`tool/call`、`tool/result`），2 轮计量正确（110 tokens），但 `diagnostics().sequenceGaps = 3`、`lastSequenceGap = {fromSeq:7, toSeq:9, missing:1}`；真实宿主多轮探针同样出现 `sequenceGaps=1`（seq 5→7，中间只隔一个正常 `user/message`）。见 §3.1、`gap-privacy-probe-candidate.json`、`host-native-probe-results.json` |
| **N2（阻断｜隐私回归）** | `diagnostics().lastSequenceGap.streamKey` 直接保存/返回原始流键：普通会话为原始 chat 键，子代理流为 `subagent:<原始会话 id>`。只要触发缺口（N1 使正常会话也会触发），诊断输出即暴露原始 chat id / 子代理原始会话 id；若子代理流真的漏事件也会暴露。此前影子输出“仅 hash `sessionRef` 与数值计数、不输出原始会话/chat 标识”的隐私边界被打破。 | `gap-privacy-probe`：子代理流 `diagnostics().lastSequenceGap.streamKey = "subagent:<raw child id>"`，`diagnosticsExposesRawChildSessionId=true`；普通连续会话 `diagnosticsExposesRawChatId=true`。同次 `snapshot()` 仍不含原始 id（`snapshotExposesRawChildSessionId=false`），泄漏仅在新诊断字段。见 §3.2 |

> 说明：N1/N2 不影响旧消费者计量值，也不造成重复计量；但 N1 属于 R21 任务卡明确要求核验的“所有 seq 去重与缺口”语义不符，N2 触及“隐私与权限是硬约束”，因此本轮不能判 PASS。若主控认为缺口诊断仅为内部辅助字段且可明确裁定后置，则原 B1–B4/I1–I3 的修复结论可单独签收；本报告建议至少修复 N2 的原始 id 输出，再重验缺口口径。

### 1.2 上一轮缺陷复验总览（基线 → 候选）

| 编号 | 基线 `b6a6728`（R19 FAIL 现象） | 候选 `09e6cfe` 独立复验 | 结论 |
| --- | --- | --- | --- |
| **B1** | `observeSession` 租约仅有 `[Symbol.dispose]`、无 `.dispose`；`symbolDisposeCallsAfterAnalyze=0`、`leaseReleased=false` | 独立探针 `symbolDisposeCallsAfterAnalyze=1`、`leaseReleased=true`；真实 rc.5 `ctx.sessionQuery` live 租约（无 `.dispose`）经 `analyzePersistedSession` 后被释放，`retain()` 抛出 `session observation ... is disposed`；单测覆盖释放一次、dispose 抛错不外泄、仅 `.dispose` 旧替身兼容 | **PASS** |
| **B2** | 重复压缩/辅助事件：压缩行 2 条共 68 tokens，辅助计数 2/2/4，`duplicateAccepted=true` | 同一 seq 重放压缩/标题/搜索均 `stale-sequence`；压缩 1 条 34 tokens、辅助 1/1/2、`duplicateAccepted=false`；旧 seq 与已用 seq 的轮次事件被拒 | **PASS（去重）**；缺口口径见 N1 |
| **B3** | `index.js` 未创建/注入 shadow，默认关闭实际是未接入 | 真实 DSH rc.5 cordis 宿主 `plugin.apply`：无 opt-in 环境时 `nativeMeteringShadow === null`、无观测输出；显式 `XIAOMAN_NATIVE_METERING_SHADOW=1` + `DSH_RUNTIME_ROOT` 指向 rc.5 后 `status=active`，真实 rc.5 会话/投影产生 2 行（turn 110 + 投影 `asOfSeq=4/stateVersion=2`）；`config-sources.json` 无新配置键，`bridge.js`/`async-task-runner.js` 不自行创建 | **PASS** |
| **B4** | 未映射子代理事件在 `bySession` 早退前未送达影子（0 次） | 原探针未映射送达 0→5 次；独立真实宿主探针用 rc.5 `SessionData`/`SessionStore` + 官方 `childSessionMeta` 创建原生 child session（`origin=subagent`、`parentSession=<父会话>`、`delegationDepth=1`），仅靠真实 `session/event` 总线送达（未直接调用 `bridge.onSessionEvent`）：子代理行 `category=subagent`、用量 220、`parentSessionRef` 与父行 `sessionRef` 相等、未写入 `bySession`/`chats`；父摘要 samples=2/165，子代理单列 samples=1/220，不重复相加；原始 id 未进入 snapshot/summary | **PASS（独立真实原生探针）**；候选自带 B4 测试仍为桥接 harness/桩，见 §4.3 |
| **I1** | 无 scope 聚合两账号 2 样本 220 tokens、snapshot 4 行 | 无 scope 多分区：`summary.samples=0`、`totalTokens=null`、`snapshot=[]`、`scopeRequired=true/scopeError='scope-required'`；带 scope 各分区独立 110；单分区无 scope 可读 | **PASS** |
| **I2** | 继承 5/2/10 条事件均报 `inheritedTurnPrefix=2/2/2` | 10 事件两轮：继承 0/2/5/9/10/99 条 → `0/0/1/1/2/2`；按原始事件序号区间“完整落入前缀”计数 | **PASS** |
| **I3** | 空任务 `complete=true` 无原因 | 空事件：`complete=false, empty=true, completenessReason='no-turns'`，子计六桶全 `null`；事件不可读：`events-unavailable`；未知轮：`unknown-turns-present`；断尾：`torn-tail`；完整轮：`complete=true` | **PASS** |

## 2. 真实 DSH 宿主与资源/生命周期实测

> 探针：`probes/host-native-probe.mjs`；输出：`outputs/host-native-probe-results.json`、`outputs/host-native-probe.log`。所有第三方网络/渲染仅用最小隔离替身（WebSocket 本地握手、canvas 占位），无真实外联；会话持久化以只读 stub 替代以避免写入；其余为真实安装 rc.5 包。

- **默认关闭**：不带任何 opt-in 环境，真实插件 `apply` 成功，`bridge.nativeMeteringShadow === null`；向真实会话追加事件无影子输出。
- **显式隔离启用**：仅设置显式环境变量并指向真实 rc.5 根，`createNativeMeteringShadowAssembly` 加载真实 `@deepseek-ai/dsh-token-meter/client`，`shadow.status='active'`；通过 scoped cordis `ctx.get('sessionProjections')` 读取真实投影。
- **真实父会话**：在真实 rc.5 `SessionData`/`SessionStore` 上准备/进入/宣告父会话，经真实 `session/event` 总线追加两轮（含合法 `user/message`、`assistant/message` 与投影捕获）：两轮均 `provable`，110 + 55 = 165 tokens，2 条父投影；无 `rejectedEvents`。
- **真实原生子代理会话**：子会话头由 rc.5 官方 `childSessionMeta(...)` 语义校验（`origin='subagent'`、`parentSession=<父会话 id>`、`delegationDepth=1`），经真实 `SessionData`/`SessionStore` 创建并进入；仅追加真实会话事件、不直接调桥：
  - 子代理单独成流，1 行 `native-turn-usage`：`status=provable`、用量 220、`category=subagent`；
  - `parentSessionRef` 与父行 `sessionRef` 相同（均 hash，非原始 id）；
  - 子会话不在 `bySession`/`chats` 映射中；
  - `summary({account,generation,chat})`：`samples=2`（父两轮）、`turns=165`、`subagent.samples=1`、`subagent.total=220`，`byCategory` 分列，父子不相加；
  - 子会话投影行 `status=provable`、`asOfSeq=4`；
  - snapshot/summary 序列化不含原始父/子会话 id。
- **资源释放（真实 rc.5 租约）**：挂载真实 `dsh-session-query`，包装 `ctx.sessionQuery.observeSession` 捕获真实 live `SessionObservation`。该对象 `typeof lease.dispose === 'undefined'`、仅有 `[Symbol.dispose]`；`analyzePersistedSession` 正常产出 2 轮（110+55）后，对捕获租约调用 `retain()` 抛出 `session observation "..." is disposed`，证明由真实 `[Symbol.dispose]` 释放且仅释放一次。基线同等真实租约不会被释放（R19 已证 `leaseReleased=false`）。
- **异常退出清理**：在真实子代理会话挂起未完成轮（已 `turn/start`）时销毁真实插件 fiber（触发 `bridge.stop()`）：销毁前 `activeChats=1`，销毁后 `activeChats=0`、`bridge.stopping=true`、真实子代理产生 `native-turn-usage-unknown`/`reason='interrupted-turn'`/`category='subagent'` 行、`session/event` 监听已解绑、`_sessionParents`/`_subagentAgents`/`_subagentStreamsByChat` 清空；销毁后再追加迟到 `turn/end` 不产生新行（`lateEventIgnored=true`）。

## 3. 新增缺陷细节与复现

> 探针：`probes/gap-privacy-probe.mjs`；输出：`outputs/gap-privacy-probe-candidate.json`。真实宿主探针亦复现 N1（`diagnostics.sequenceGaps=1`、`lastSequenceGap={fromSeq:5,toSeq:7,missing:1}`）。

### 3.1 N1：正常未计量事件被误计为 seq 缺口

- 代码位置：`overlay/dsh-onebot-qq/lib/native-metering-shadow.js` 的 `observe()`：`if (!relevant) return { recorded: false, status: this.status };` 位于 `#latestSeq` 计算与更新之前；只有 `turn/*`、`step/*`、`assistant/*`、`llm/retry*`、`compaction/summary` 与两类 aux 事件推进 `#latestSeq`。
- DSH rc.5 的会话 `seq` 是**整个会话日志的连续序号**；正常日志必然包含 `user/message`、`tool/call`、`tool/result`、`request/header`、`system/message` 等大量非计量事件。这些事件在桥接侧会原样送入 `observe`，但被提前返回且不推进序号，于是后续计量事件的 `seq - latest.seq - 1 > 0` 把正常事件当成丢失事件。
- 独立复现（`gap-privacy-probe` 前台连续日志，seq 0..13 共 14 条全部送达，无任何丢件）：
  - 2 轮计量结果正确：`meteredTurnSamples=2`、`meteredTotalTokens=110`；
  - `diagnostics.rejectedEvents=0`、`droppedRows=0`，但 `sequenceGaps=3`，`lastSequenceGap={fromSeq:7,toSeq:9,missing:1}`；
  - 三个“缺口”分别是 seq3→6 之间正常的 `tool/call`/`tool/result`（被算 2 个）与 seq7→9 之间正常的 `user/message`（算 1 个）。
- 真实宿主复现（`host-native-probe`）：父会话两轮之间仅插入一条合法 `user/message`，`sequenceGaps=1`，`lastSequenceGap={streamKey:'private:…', fromSeq:5, toSeq:7, missing:1}`；同类真实子代理连续日志含一个 `tool/call` 即 `sequenceGaps=1`。
- 影响：`diagnostics.sequenceGaps`/`lastSequenceGap` 不能作为“漏投/丢事件缺口”信号；正常多轮、带工具调用的真实会话会持续误报，掩盖真正缺失的计量相关事件。R20 报告声称真实宿主 `sequenceGaps:0`，系其脚本只追加 5 条连续计量事件、未包含任何正常未计量事件。
- 建议：对所有同流会话事件记录“最后看到的事件 seq”（或基于完整事件流计算缺口），只把未观察到的真实序号差计为缺口，排除已收到的非计量事件；同时补充含 `user/message`/`tool/call`/`tool/result` 的真实宿主连续日志用例。

### 3.2 N2：诊断 `lastSequenceGap.streamKey` 暴露原始会话/chat 标识

- 代码位置：同上 `#lastSequenceGap = { streamKey, fromSeq, toSeq, missing: sequenceGap }`，`diagnostics()` 原样返回 `streamKey`。
- 普通聊天流 `streamKey` 为原始 chat 键（`private:…`）；子代理流 key 由 `bridge._observeUnmappedSubagentShadow` 构造为 `'subagent:' + session.id`，即包含**原始子代理会话 id**。
- 独立复现：
  - 子代理连续日志 seq 0..6（中间一条正常 `tool/call`）：`diagnostics().sequenceGaps=1`，`lastSequenceGap.streamKey='subagent:r21-gap-child-session-secret'`，`diagnosticsExposesRawChildSessionId=true`；同次 `snapshot()` 仍为 hash（`snapshotExposesRawChildSessionId=false`）。
  - 普通会话连续日志：`diagnostics().lastSequenceGap.streamKey='private:…'`，`diagnosticsExposesRawChatId=true`。
- 因 N1 在正常连续日志即可触发缺口，该泄漏并非仅异常路径；任何调用/记录 `shadow.diagnostics()` 的观测面都会带出原始标识。建议 `streamKey` 改存 hash（如 `hashSessionRef`）或只输出不含标识的序号/计数，并新增 `JSON.stringify(diagnostics())` 不含原始会话 id/chat 的隐私断言。

## 4. 测试、发行与证据核验

### 4.1 增量定向测试（Node v24.22.3）

| 命令/范围 | 结果 |
| --- | --- |
| `node --test test/r18-d02-native-metering-shadow.test.mjs test/r20-d02-native-metering-fixes.test.mjs`（无 `DSH_RUNTIME_ROOT`） | **27 pass / 0 fail / 1 skip**（真实 rc.5 条件用例 skip），与候选声明一致 |
| 同上设置 `DSH_RUNTIME_ROOT=<已安装 rc.5>` | **28 pass / 0 fail / 0 skip**（原 20 项 + 新增 8 项全过） |
| 独立 R19 原探针（基线 `b6a6728`） | B1–B4/I1–I3 全部 RED：`leaseReleased=false`、重复压缩 68 tokens/辅助 2/2/4、无 scope 聚合 2 样本 220、继承前缀 2/2/2、未映射子代理 0、装配 false、空任务 `complete=true`；并发/零对比/旧值未变正常 |
| 独立 R19 原探针（候选 `09e6cfe`） | 全部 GREEN：`leaseReleased=true`、压缩 1 行 34/辅助 1/1/2、无 scope `samples=0/total=null`、继承前缀 1/0/2、未映射子代理送达 5、装配 true；并发 16 流 `stressOk=true`、旧值对比 `equal=1` 且未变 |

> 依据“增量、不无必要重复全部历史测试”，本地未重跑全量 505 项；固定候选的远端全量 CI 结果已独立回读（§4.2）。

### 4.2 固定 CI 与发行/AST

- **固定 HEAD 核对**：GitHub API 回读 PR #92 `open/draft`、`head.sha=09e6cfe237107fb3f8c681e44cf6bbc5f4367d6e`、`base.sha=b6a672894bb78751324780428972d141a0b14702`、1 commit、9 files；PR #92 未改候选。
- **固定 Windows CI**：提交 `09e6cfe` 的 `CI` workflow（`pull_request`）**completed/success**，check `check-all (windows-latest)` completed/success；证据 `outputs/pr92-ci-meta.json` 与 [Actions 运行记录](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53284061022)。
- **发行补丁**：`scripts/verify-patch-coverage.mjs` 通过（Life 56 补丁文件/1 上游原样/2 增量层；OneBot 37 补丁文件/0 上游原样/2 增量层）。
- **补丁应用**：`scripts/verify-patch-apply.mjs --local-archives ...` 通过（Life 57 文件、OneBot 37 文件逐字节 LF 归一一致；受控会话交接测试 1/1）。
- **AST 审计**：`XIAOMAN_AST_AUDIT=1`（Acorn 8.15.0）通过：`ast-inventory` nodes 444 / edges 1113 / unresolved 0 / dynamic 4 / cycles 2；`ast-regressions {"forbidden":[],"expandedCycles":[]}`；`architecture-classification classified=444/unclassified=0`；`architecture-boundaries []`；`resources=46`。本地将固定版本 Acorn 8.15.0 放入被 `.gitignore` 忽略的 `scripts/ast-audit/node_modules/` 临时执行，未提交；日志见 `outputs/patch-apply-ast.log`。

### 4.3 子代理验证证据真实性核查（重点）

- **候选自带 B4 单测**（`test/r20-d02-native-metering-fixes.test.mjs` 最后 B4 用例）使用 `createHarness`/`loadChatBridge`，直接构造普通 JS 对象 `subagentSession` 并循环调用 `harness.bridge.onSessionEvent(subagentSession, event)`；**没有创建 DSH 原生会话，也未走真实 `session/event` 总线**。其断言可证明桥内分类/路由函数，但不能单独证明真实宿主子代理事件接入。
- **候选真实宿主脚本**（`scripts/verify-r20-native-metering-host.mjs`）只创建一条普通会话、追加 5 条连续计量事件；**没有子代理会话**，且断言 `sequenceGaps=0` 未覆盖正常未计量事件，因此既不能证明 B4 真实接入，也未能发现 N1/N2。该脚本本身可重复通过（见 `outputs/r20-host-script.log`），默认关闭/显式启用/普通轮次结论成立。
- **本轮独立补齐**：`probes/host-native-probe.mjs` 用真实 rc.5 服务与官方 `childSessionMeta` 创建原生 child session，仅追加真实会话事件，不直接调用桥，验证了真实总线送达、父引用、独立流、不重复相加与异常退出清理（§2）。因此 **B4 实现层经独立真实原生探针确认可用**；但“候选自有验证已真实使用原生子代理会话”这一事实不成立，后续候选测试仍应补齐真实宿主用例以防回归。

## 5. 约束核对

| 约束 | 结论 |
| --- | --- |
| 默认关闭 | 无 opt-in 环境真实插件装配返回 `nativeMeteringShadow=null`，无影子输出；默认关闭成立 |
| 不扩大功能范围/无新配置键 | 9 个变更文件均在既有影子/桥接/补丁/测试/清单/验证脚本范围；`config-sources.json` 无 `nativeMetering*` 键；未新增持久化账本、模型调用、网络/依赖 |
| 旧计量口径不变 | 未改 `ForegroundUsageMeter`/`task.tokenUsage`/Life journal/导出脚本；28 项测试与零值/旧值对照通过；桥接仅在未映射子代理早退前做旁路观测与失败吞错 |
| 未修改候选、未合并、未部署 | 候选 worktree 保持干净；仅证据分支新增报告/探针/输出；PR #92 仍 `open/draft`；无合并/部署/生产配置更改 |
| 不主动通知 | 未发送邮件、未评论 PR、未 @ 人、未添加 reviewer；仅按规范推送证据分支并回读 |

## 6. 残余与未执行项

- **未测真实账单/模型/QQ**：未调用真实 LLM、真实 QQ 或平台计费，不对费用数值作推断；成本字段仍为 `null`/`price-not-provided-by-dsh`。
- **原生子代理注入深度**：独立真实探针通过真实 `SessionData`/`SessionStore`/`SessionQuery`/`TokenMeter` + 官方 `childSessionMeta` 创建原生 child Session 并通过真实事件总线送达（不是假对象直调桥），但未启动完整 `SubagentRuntime` + 真实 LLM 的端到端代理循环；该限制不影响对“影子是否正确消费原生 child 会话事件/归属/清理”的验证。
- **B1 准备态缓存租约**：真实释放验证使用真实 rc.5 live `SessionObservation`（同样仅有 `[Symbol.dispose]`）；未单独构造磁盘准备态缓存观察，但同一 `finally` 路径及单测覆盖 prepared 形状的 symbol dispose 释放。
- **N1/N2 未修复前**：真实正常会话的 `diagnostics.sequenceGaps` 不可作为无缺口依据；修复后应重跑 `gap-privacy-probe.mjs` 与 `host-native-probe.mjs`，并补充含正常未计量事件与原子代理流缺口的回归。

## 7. 复现命令（占位路径）

```bash
export NODE24=/path/to/node-v24.22.3-win-x64/node.exe
export DSH_RUNTIME_ROOT=/path/to/installed-dsh-0.3.0-rc.5
export R21_CANDIDATE_ROOT=/path/to/candidate-at-09e6cfe
export R21_BASELINE_ROOT=/path/to/baseline-at-b6a6728
export R21_EVIDENCE_ROOT=/path/to/this-evidence-worktree
export LOCAL_ARCHIVES=/path/to/local-archives-with-onebot-0.12.1.tgz

# 1) 定向 28 项（无运行时 / 有真实 rc.5）
cd "$R21_CANDIDATE_ROOT"
"$NODE24" --test test/r18-d02-native-metering-shadow.test.mjs test/r20-d02-native-metering-fixes.test.mjs
DSH_RUNTIME_ROOT="$DSH_RUNTIME_ROOT" "$NODE24" --test test/r18-d02-native-metering-shadow.test.mjs test/r20-d02-native-metering-fixes.test.mjs

# 2) 原 R19 独立探针（基线 vs 候选）
cd "$R21_EVIDENCE_ROOT"
R19_CANDIDATE_ROOT="$R21_BASELINE_ROOT" DSH_RUNTIME_ROOT="$DSH_RUNTIME_ROOT" \
  "$NODE24" docs/testing/evidence/r21-v02-dsh-metering-b/probes/r19-independent-probes.mjs
R19_CANDIDATE_ROOT="$R21_CANDIDATE_ROOT" DSH_RUNTIME_ROOT="$DSH_RUNTIME_ROOT" \
  "$NODE24" docs/testing/evidence/r21-v02-dsh-metering-b/probes/r19-independent-probes.mjs

# 3) 真实 rc.5 宿主：默认关闭/显式启用/原生子代理/真实租约/异常退出
cd "$R21_EVIDENCE_ROOT"
R21_CANDIDATE_ROOT="$R21_CANDIDATE_ROOT" \
  "$NODE24" docs/testing/evidence/r21-v02-dsh-metering-b/probes/host-native-probe.mjs \
  --runtime "$DSH_RUNTIME_ROOT" --local-archives "$LOCAL_ARCHIVES"

# 4) 缺口与诊断隐私探针
R21_CANDIDATE_ROOT="$R21_CANDIDATE_ROOT" DSH_RUNTIME_ROOT="$DSH_RUNTIME_ROOT" \
  "$NODE24" docs/testing/evidence/r21-v02-dsh-metering-b/probes/gap-privacy-probe.mjs

# 5) 候选真实宿主脚本（仅普通会话，无子代理）
cd "$R21_CANDIDATE_ROOT"
"$NODE24" scripts/verify-r20-native-metering-host.mjs --runtime "$DSH_RUNTIME_ROOT" --local-archives "$LOCAL_ARCHIVES"

# 6) 发行/AST（需按固定版本提供 acorn 8.15.0；见证据分支说明）
"$NODE24" scripts/verify-patch-coverage.mjs
"$NODE24" scripts/verify-patch-apply.mjs --local-archives "$LOCAL_ARCHIVES"
XIAOMAN_AST_AUDIT=1 "$NODE24" scripts/verify-patch-apply.mjs --local-archives "$LOCAL_ARCHIVES"
```

## 8. 证据清单

- 本报告：`docs/testing/R21_V02_DSH_METERING_B_INDEPENDENT_ACCEPTANCE_20270102.md`
- 独立探针：
  - `docs/testing/evidence/r21-v02-dsh-metering-b/probes/r19-independent-probes.mjs`（R19 原独立探针）
  - `docs/testing/evidence/r21-v02-dsh-metering-b/probes/host-native-probe.mjs`（真实 rc.5 宿主/原生子代理/租约/异常退出）
  - `docs/testing/evidence/r21-v02-dsh-metering-b/probes/gap-privacy-probe.mjs`（seq 缺口与诊断隐私）
- 探针与测试输出（`docs/testing/evidence/r21-v02-dsh-metering-b/outputs/`）：
  - `r19-probes-baseline.json`、`r19-probes-baseline.log`
  - `r19-probes-candidate.json`、`r19-probes-candidate.log`
  - `host-native-probe-results.json`、`host-native-probe.log`
  - `gap-privacy-probe-candidate.json`
  - `tests-28-noruntime.log`、`tests-28-dsh.log`
  - `r20-host-script.log`
  - `patch-coverage.log`、`patch-apply.log`、`patch-apply-ast.log`
  - `pr92-ci-meta.json`

**最终建议**：固定候选 `09e6cfe237107fb3f8c681e44cf6bbc5f4367d6e` 的上一轮 B1–B4/I1–I3 修复可确认通过；但新增 N1（正常事件误报 seq 缺口）与 N2（diagnostics 泄露原始 chat/子代理会话标识）需修复并重新固定 SHA 后增量复验（重跑 `gap-privacy-probe`、`host-native-probe` 与 28 项测试即可），在此之前不签收、不合并、不部署。
