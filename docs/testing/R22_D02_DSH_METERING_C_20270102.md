# R22-D02-DSH-METERING-C｜原生计量序列观察与诊断隐私修复交付说明

- **任务编号 / 会话名称**：R22-D02-DSH-METERING-C
- **固定开发基线**：PR #92 `09e6cfe237107fb3f8c681e44cf6bbc5f4367d6e`（`codex/r20-d02-dsh-metering-b-20270102`）
- **独立验收报告**：`f9a3d4529b51abda1f6d1cf40206d0d15d85c5c1`（R21-V02-DSH-METERING-B，原 B1–B4/I1–I3 已闭合，新增 N1/N2 阻断）
- **交付形态**：独立 Draft PR（分支 `codex/r22-d02-dsh-metering-c-20270102`，基于固定基线；不修改 `management/status`、`main` 与锁定设计，不合并、不部署）
- **日期**：2027-01-02

## 1. 范围与约束

仅修复新增 N1（正常非计量事件被误计为 seq 缺口）与 N2（诊断暴露原始 chat / 子代理会话标识），不重新设计计量系统，不扩大功能范围。

| 约束 | 实现情况 |
| --- | --- |
| 不新建计量账本 | 仍为内存态只读影子，无持久化写入、无锁、无 SQLite |
| 不切换正式计量口径 | 未改 `ForegroundUsageMeter`、`task.tokenUsage`、Life journal、导出/比较脚本与旧消费者值 |
| 不启用生产 shadow | 默认关闭不变；仅显式隔离 opt-in（`XIAOMAN_NATIVE_METERING_SHADOW=1` + 指向 rc.5 的 `DSH_RUNTIME_ROOT`）装配；无新配置键 |
| 不增加模型调用 | 只消费原生会话事件与既有公开 fold/投影接口 |
| 保留已验收能力 | B1–B4、I1–I3 对应逻辑未回退；原 28 项、R19 独立探针、真实宿主父子/资源释放/异常退出复跑通过 |
| 不触碰管理与锁定文件 | 未修改 `management/status`、`main`、锁定设计、CI 工作流；只新增本报告、测试、宿主验证脚本及对应补丁增量 |

## 2. 修复内容

### 2.1 N1：区分原生事件序列观察与计量过滤

- `NativeMeteringShadow.observe` 对每个可信绑定（`streamKey + account + generation + session + role + key`）维护独立观察边界 `#observedSeq` 与每流账号最高代次 `#maxGeneration`。
- 所有同一可信 scope/流/代次的带数值 `seq` 原生事件都会推进观察边界；其中 `user/message`、`tool/call`、`tool/result` 等正常非计量事件只推进序号边界，不创建活动轮、不写入行/辅助计数、不增加 Token、费用或轮数，也不触发 `session/turn` 状态。
- `turn/*`、`step/*`、`assistant/*`、`llm/retry*`、`compaction/summary`、标题/搜索辅助事件仍走原有计量过滤与统一 seq 准入，保留原有去重、压缩/辅助计数、投影与未知分类语义。
- 真实缺口按同一绑定的观察边界计算：缺口累加到 `diagnostics.sequenceGaps`，`lastSequenceGap` 记录 `{ streamKey: 安全哈希, fromSeq, toSeq, missing }`。
- 缺口发生在一个已打开且绑定相同的轮次内（包括缺失的是非计量事件）时，该轮标记为不可确认完整：结束/失败时输出 `native-turn-usage-unknown`、`reason: invalid-event-sequence`、`usage: null`，不伪造可证明用量；已完成轮次之间或轮次开始前的缺口只计入诊断缺口，不篡改已完成轮次与已计量值。
- 重复、重放与乱序事件按 `stale-sequence` 忽略，不推进边界、不增加缺口、不重复计量；旧会话代次事件按 `stale-generation` 拒绝并计数；不同账号、不同代次、不同流与父子会话边界互不污染。`forget`/`dispose` 清理对应流的观察边界与代次记录，避免跨生命周期误报缺口。
- 观察边界与代次记录有界（分别最多保留 2048/1024 条），超限只淘汰最旧内部状态，不影响输出行上限与隐私。

### 2.2 N2：诊断隐私

- `diagnostics().lastSequenceGap.streamKey` 不再返回原始 `chatId` 或 `subagent:<原始会话 id>`，改为域分离 SHA-256 截断 12 位十六进制安全引用（`hashStreamRef`）。
- 其余诊断只保留状态、数值计数与安全哈希；`snapshot()`/`summary()`/观测返回值继续只使用 `sessionRef`/`parentSessionRef` 安全哈希，不含原始账号、chat、会话或子代理标识。
- 新增回归以 canary 断言 `JSON.stringify({ diagnostics, snapshot, summary })` 不含原始父/子会话 id、原始 chat 标识或 `subagent:` 原始键。

### 2.3 发行补丁与清单

- 重新生成 `patches/dsh-onebot-qq-final-sync.patch` 中 `lib/native-metering-shadow.js` 新增文件段，补丁链顺序与其余层不变。
- 同步 `scripts/architecture-manifests/runtime-resources.json` 中 `qq.native-metering-shadow` 的释放描述（新增观察边界/代次清理），未新增资源类别、配置源或动态加载点。

## 3. 验证结果

> 本地环境：Windows x64，Node v24.22.3，安装版 DSH `0.3.0-rc.5`（`<DSH_RUNTIME_ROOT>` 指向已安装运行时），离线 onebot/life tarball 来自固定版本归档。未连接真实 QQ、未调用真实模型、未读取/推断真实平台账单。

### 3.1 定向测试与新增回归

| 命令/范围 | 结果 |
| --- | --- |
| 原 28 项（`test/r18-d02-native-metering-shadow.test.mjs`、`test/r20-d02-native-metering-fixes.test.mjs`），设置 `DSH_RUNTIME_ROOT` | **28 pass / 0 fail / 0 skip** |
| 原 28 项，不设置 `DSH_RUNTIME_ROOT`（模拟 CI） | **27 pass / 0 fail / 1 skip**（真实 rc.5 条件用例显式 skip） |
| 新增 R22 6 项（`test/r22-d02-native-metering-c.test.mjs`） | **6 pass / 0 fail** |
| 上述 34 项合计，设置 `DSH_RUNTIME_ROOT` | **34 pass / 0 fail / 0 skip** |
| 上述 34 项合计，不设置 `DSH_RUNTIME_ROOT` | **33 pass / 0 fail / 1 skip** |
| 全量门禁 `node scripts/check-all.mjs`（设置 `DSH_RUNTIME_ROOT`） | **74 个测试文件，511 pass / 0 fail / 0 skip；语法、补丁覆盖、隐私扫描、设计锁定全部通过** |
| 全量门禁 `node scripts/check-all.mjs`（不设置 `DSH_RUNTIME_ROOT`，模拟 CI） | **74 个测试文件，510 pass / 0 fail / 1 skip；全部门禁通过** |

新增 `test/r22-d02-native-metering-c.test.mjs` 覆盖：连续真实形态日志（含 `user/message`、`tool/call`、`tool/result`）零误报且无额外行/轮/Token/费用；轮间真实缺口与轮内真实缺口（含缺失非计量事件）分别计数并标记未知；重放/重复/乱序不增缺口或重复计量；跨账号同 chat 流与不同代次的边界隔离和 stale-generation 拒绝；桥接子代理流的父子边界隔离、父子归属哈希与诊断隐私；`forget`/`dispose` 清理观察边界。

### 3.2 独立探针复跑（只读对照固定基线）

| 探针 | 基线 `09e6cfe` 现象 | 候选结果 |
| --- | --- | --- |
| `gap-privacy-probe.mjs` 前台连续 seq 0..13（14 事件，含两轮与正常事件） | `sequenceGaps=3`、`lastSequenceGap.streamKey` 为原始 chat、`diagnosticsExposesRawChatId=true` | **`sequenceGaps=0`、`lastSequenceGap=null`、`diagnosticsExposesRawChatId=false`；仍为 2 轮、110 tokens** |
| `gap-privacy-probe.mjs` 子代理连续 seq 0..6（含 `tool/call`） | `sequenceGaps=1`、`diagnosticsExposesRawChildSessionId=true` | **`sequenceGaps=0`、`lastSequenceGap=null`、`diagnosticsExposesRawChildSessionId=false`、`snapshotExposesRawChildSessionId=false`** |
| `host-native-probe.mjs`（真实 rc.5 父/原生子代理/租约/异常退出） | N1 致父会话 `sequenceGaps=1`（seq 5→7 中间仅正常 `user/message`） | **全部断言通过：`diagnostics.sequenceGaps=0`、`lastSequenceGap=null`、`rejectedEvents=0`；默认关闭；父轮 110+55、子代理 220 独立成流且父引用相等；`rawIdsLeaked=false`；真实 live 租约 `hasSymbolDispose=true`/`released=true`；异常退出中断行、监听解绑、迟到事件忽略均保持** |
| R19 原独立探针 `r19-independent-probes.mjs` | 原 B1–B4/I1–I3 修复项 | **全部保持：`leaseReleased=true`、`symbolDisposeCallsAfterAnalyze=1`；重复压缩 1 行 34 tokens、辅助 1/1/2、`duplicateAccepted=false`；无 scope 跨账号不聚合；继承前缀 1/0/2；未映射子代理送达 5、`category=subagent`；空任务 `complete=false/reason=no-turns`；16 流并发 `stressOk=true`；零值对比 `legacyUnchanged=true`** |

### 3.3 新增真实宿主回归脚本

`scripts/verify-r22-native-metering-host.mjs` 从固定离线 tarball 解包并按规范顺序应用三份发布补丁，挂载真实 DSH rc.5 会话/投影/token-meter 服务与真实插件，不使用真实模型/QQ/网络，不写生产 `DSH_HOME`：

- **默认关闭**：无 opt-in 环境时真实插件装配 `nativeMeteringShadow === null`。
- **真实宿主连续事件**：父会话 seq 0..11（每轮前有正常 `user/message`，两轮 110+55）、原生子代理会话 seq 0..9（两轮 220+44）经真实 `session/event` 总线送达：`sequenceGaps=0`、`lastSequenceGap=null`、`rejectedEvents=0`；父 `samples=2/165`、子代理 `samples=2/264` 分列不重复相加；父子引用哈希相等；`rawIdsLeaked=false`（诊断/snapshot/summary 序列化不含原始父/子 id、raw chat 或 `subagent:`）。
- **真实重放**：把真实捕获的 12 条父会话事件重放入活动影子，全部 `stale-sequence`，行数/samples/tokens 不变、缺口仍 0。
- **真实事件真缺口**：基于真实捕获事件与真实 rc.5 fold，省略轮间正常 `user/message` 后 `sequenceGaps=1`、`lastSequenceGap={fromSeq:5,toSeq:7,missing:1}` 且 `streamKey` 为 12 位安全哈希、序列化不含原始 chat/会话 id；省略活动轮内事件时该轮为 `unknown`/`invalid-event-sequence`/`usage=null`，不补零。
- **本地结果**：脚本 PASS，输出摘要与本报告一致；原 `scripts/verify-r20-native-metering-host.mjs` 也复跑 PASS（默认关闭；显式隔离启用后真实会话轮 110 tokens 与 `asOfSeq=4/stateVersion=2` 投影行保持）。

### 3.4 发行一致性、AST 与固定 HEAD CI

- `node scripts/verify-patch-coverage.mjs`：通过（life 56 补丁文件/1 上游原样/2 增量层；onebot 37 补丁文件/0 上游原样/2 增量层）。
- `node scripts/verify-patch-apply.mjs --local-archives <dir>`：通过（life 57 文件、onebot 37 文件逐字节 LF 归一一致；受控会话交接 1/1；架构 `classified=444/unclassified=0`；`architecture-boundaries []`）。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <dir>`（固定 Acorn 8.15.0）：通过；`ast-inventory nodes=444/edges=1113/unresolved=0/dynamic=4/cycles=2`；`ast-regressions {"forbidden":[],"expandedCycles":[]}`；`architecture-manifests classified=444/resources=46/dynamicLoads=4/cycleBoundaries=2`；`architecture-boundaries []`。
- **固定 HEAD Windows CI**：以本 Draft PR 的 `CI` / `check-all (windows-latest)`（Node 24）对最终候选提交的运行为准；本地已用同一批脚本在 Windows + Node v24.22.3 通过（见 §3.1、§3.4）。

## 4. 残余与未执行项

- 未连接真实 QQ、未调用真实 LLM、未读取/推断平台真实账单；费用继续为 `null`/`price-not-provided-by-dsh`。
- 未启用生产 shadow，未切换正式计量口径，未新建账本或持久化迁移。
- 真实宿主回归使用真实 rc.5 服务、真实插件与真实原生父子会话事件，但仍未启动完整子代理+真实模型端到端循环；该限制与 R21 独立验收范围一致，不影响序列观察、过滤、隐私、重放与父子隔离验证。
- 未修改 `management/status`、`main`、锁定设计、CI 工作流，未合并、未部署。
