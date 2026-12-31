# R4-V02-RUNTIME 运行时证据核查报告（PR #52 未纳生产运行时增量）

- **任务**：R4-V02-RUNTIME（运行时证据核查，不是开发任务；不合并、不部署、不放行 T02/T07，不转入 T14 成本优化）
- **固定对象**：
  - PR #52：`f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`（tree `98d9e322a6924b390d76df453e85af520a3a787c`）
  - PR #30：`9fead531dc91ac33ab5c649fd54c8309ebe8bd0d`
  - 共同祖先：`c09587029e49a6ba87ed43ce483984eca30e0e14`
  - 对照组合 PR #56：`b32aad24f54a49064f06e785b1f38d6da1495c00`（只读对照，仅作临时隔离副本模拟，未合流、未修改）
- **规则与基线**：最新 `origin/main` `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51` 的 `AGENTS.md`、`docs/current/management/开发须知.md`；`origin/management/status` `8945f2c96f2e13d4099efeaef8a4fa8d893bf2d9` 的 R10 任务卡与 R4-V02-RUNTIME 条目；锁定设计 01/02/04 册 blob 与 main 一致（01 `8b87958f6ece32057a82e15c7af890ee0e6745ad`、02 `75aaffc5c27c726ce166f43613b59173701d7937`、04 `bc4e08132316cb94053024abafadac53a4d5a9fa`），设计锁定检查通过；`docs/SECURITY.md` §6。
- **重复交付核对**：`management/status` 明确记载 R4-V02-RUNTIME 尚未正式交付；PR #52 评论仅两条 R4-V02-R3 验收/佐证评论；仓库搜索 `R4-V02-RUNTIME` 命中 0；远端无同名交付/证据分支。确认无重复交付，本次为首次正式核查交付。

## 0. 结论摘要

**总判定：PR #52 尚未纳入 #56 的“生产运行时增量”不能整体进入下一轮隔离组合；可拆分准入。**

- **可进入下一轮隔离组合（增量、自洽、已实测）**：
  1. QQ 前台计量对真实 Host `compact` usage 回执形状的识别（`{type:'chunk',chunk:{type:'usage',usage}}` 与旧扁平形状）及其保守未知语义；
  2. `bridge.js` 将前台计量初始化移入构造函数并由 `deps.dshHome` 推导 `dataDir` 的接线 hunk（对 #56 overlay 可干净应用，未触碰身份/授权/任务轮次）；
  3. 受控 Host 投影探针脚本 `scripts/verify-t02-token-projection-host.mjs`（仅作隔离证据工具，不当作实机证据）；
  4. 4 个运行时测试文件（`t02-foreground-metering-gaps`、`t02-host-projection-order`、`t02-host-usage-resilience`、`t02-life-journal-metering`）及既有 67 项 T02 测试。
- **需要修复后才能准入**：
  1. **QQ 持久化有界账本 writer/reader（`foreground-usage.js` 新增账本主体 hunk）**：
     - **P1 异常退出残行永久毒化**：写入为直接 `O_APPEND` 追加 JSONL，无残行检测/截断恢复/换行保护；注入写中断残尾后，下一条合法记录被拼接到残行成为非法行。`retainedRows/retainedSummary` 静默丢弃该行（返回更少样本、无未知/损坏标记），`t02-qq-foreground-export.mjs` 永久报“第 N 行解析失败”，新进程同样无法读取，后续写入无法自愈。
     - **P1 轮转目标异常导致持久化静默停摆且隐藏既有有效行**：当 `.jsonl.old` 为目录、符号链接或超过 2 MiB 的普通文件时，轮转前校验抛错被吞掉，之后所有新样本都不再落盘；同时 `retainedRows/retainedSummary` 因读取 `.old` 抛错直接返回空数组，连 `.jsonl` 中已有有效行也被隐藏（内存快照仍正常）。建议：读写分离容错、对损坏/异常轮转目标显式降级或隔离重建，并在摘要中保留损坏/不可读未知标记，而不是静默丢失。
     - **P2 Windows 权限声明未被实际强制**：目录 `0o700`/文件 `0o600` 在 Windows 上实际 `mode` 为 `0666`，ACL 继承父目录；本机隔离临时目录实测继承了非所有者组 Modify ACE。按 SECURITY §6，不得将 Node mode 参数当作 Windows ACL 收紧或安全边界；需明确目录 ACL 约定或修正文档并做真实 profile ACL 验证。
     - **P2 多写者/严格有界性**：无跨进程锁；4 写者 1200 行无轮转时 1200/1200 全部有效、无残行；6 写者 1920 行触发 512 KiB 轮转时全部保留、无残行，但单文件超过预算 1306 字节（写前检查的固有溢出）；在注入小预算（2 KiB、300 字节）并发压力下出现 2 KiB 预算文件涨到 2681 字节、剩余 8/900 行的窗口外淘汰（属有界窗口预期但有界不严格且无缺口标记）。建议明确“有界窗口不代表完整目标/不保证严格字节数”、增加轮转互斥或单写者序列化，并补跨进程证据。
     - **P2 摘要未交叉校验**：`retainedSummary` 仅按字段计数求和，不校验 `totalTokens == 四分量之和`；被篡改/损坏行在摘要中输出不一致合计，而导出/对照工具会拒绝。建议摘要复用严格校验或标记不完整。
     - **P3 边界与既有语义**：有限但超出 `Date` 范围的时钟值使 `#finish` 在 `toISOString()` 抛错并被 `observe` 捕获，样本静默消失（无 unknown 行；与既有“时钟失败不产生行”测试语义一致，属边界硬化）；`scopeValid` 接受 `generation=0` 但导出/对照工具拒绝 `<=0`（真实 bridge 连接 `connected=true` 时代际 ≥1，属防御一致性缺口）。
  2. **`patches/dsh-onebot-qq-final-sync.patch`**：不能直接套用 #52 补丁段；`lib/foreground-usage.js` 双方均为从空文件新增（229 行 vs 116 行）同路径冲突，`lib/bridge.js` 在 172–197 行同 hunk 区域与 #56 的旧内存版初始化冲突。组合后必须按约定由合并后的 overlay 重新生成 final-sync 并重跑 `verify-patch-apply`。
  3. **架构所有权清单同步（#56 侧必要伴随修改）**：#52 早于 #56 的架构清单；新增 `<dshHome>/data/qq-foreground-usage/<accountTag>.jsonl` 持久状态未登记到 `state-ownership.json`，`runtime-resources.json` 的 `qq.foreground-usage` 仍描述为纯内存投影缓存。组合前需登记该状态（仅追加有界窗口、无跨进程锁、状态应为多写者未证明/待锁）并更新资源生命周期说明，同时重跑 AST 门禁。
  4. **`test/t02-foreground-ledger.test.mjs`**：现有 5 项只覆盖单进程顺序轮转与基本链接；需补异常退出残行/自愈、并发轮转、异常 `.old`/只读/权限边界、摘要与导出不一致等反例；`t02-foreground-metering-gaps.test.mjs` 中“持久化现状：仅内存”标题已与启用 dataDir 的生产接线不符，需更新描述。
- **证据不足（不能据此放行）**：
  - 真实 Host 会话级端到端（bridge `onSessionEvent` 真实事件对象身份、事件顺序、迟到投影、跨进程重启/热重载）；本轮仅安装版 `dsh-token-meter 0.3.0-rc.5` 真实折叠模块 + 合成事件 5/5，加上安装版 `dsh-session-data` 预置监听源码核对，不构成实机证据。
  - 真实 Windows 用户目录 ACL / 共享机器多账号隔离；仅验证 Node mode 与当前沙箱临时目录继承 ACL。
  - 真实账单、真实 provider 费率、真实 QQ 渠道/模型消耗、断电持久性（未 fsync）与节省金额：全部未知，未读取真实账号数据/日志/凭据，不估算金额。
- **不属于当前任务**：T14 采样器/夹具/测试（明确不转入 T14 成本优化）；分支进度与说明文档；已在 #56 中逐字节一致的 T02 离线消费链 21 个文件（无新增变更）。

## 1. 工作范围、变更清单与真实调用链

### 1.1 范围边界

相对共同祖先 `c09587029e49a6ba87ed43ce483984eca30e0e14`，PR #30+#52 共变更 41 个文件；其中 21 个（`t02-*-export/compare/retained-snapshot`、对应测试、夹具、helpers）与 #56 **逐字节相同**（SHA-256 见 `results/runtime-file-sha256.json` 与 `compat-simulation-summary.json`），属于已纳的离线消费链，不重复评估。本次实际核查对象是未纳入 #56 的 9 个运行时/测试/证据文件 + 需要重新生成的补丁 + 组合所需清单，以及排除的 T14/文档。

**未改动边界**：未修改任何产品分支、PR #52/#30/#56 分支、`management/status`、锁定设计；未合并、未部署、未放行 T02/T07；未发送消息/调用模型；未读取真实账号、私聊或真实账单。

### 1.2 真实调用链（代码路径核对）

```
Host session event (turn/start, assistant/attempt|message, turn/end)
  ├─ [Host prepended listener] sessionData 按注册顺序推进 tokenUsage 投影 (stateVersion 2, stateSchema/wire viewSchema 由 zod 校验)
  └─ ChatBridge.onSessionEvent(session, event)
       ├─ 仅在 chat 映射存在且 chat.sessionId === session.id 时继续
       ├─ foregroundUsage.observe(chatId, {account:selfId, generation:accountGeneration, connected, session, agent}, event)
       │    ├─ 作用域有效: account 非空、connected===true、generation 安全非负整数、session/agent 存在
       │    ├─ 同聊天去重: #latest 按 (account,generation,session对象引用,agent对象引用) 与 seq 单调过滤重放
       │    ├─ turn/start: 记录 baseline = read(scope) → sessionProjections.getProjections(session).values.tokenUsage
       │    ├─ assistant/attempt|message: 仅置 reported/positive 标志（识别 data.usage、扁平 stream.usage、compact chunk.usage）
       │    └─ turn/end: 读取 end 投影；校验 baseline/回退/正值零增量/安全整数 → observed-delta 差值 或 unknown 状态
       │         └─ #finish: 写入内存 #rows（512 条窗口）→ #persist(record,row,at)
       │              └─ <dshHome>/data/qq-foreground-usage/<accountTag>.jsonl（O_APPEND，512 KiB 阈值前 rename→.old，最多两文件）
       ├─ 其它 bridge 逻辑（T04/T05/T06 等未触碰）
       └─ /healthcheck usage（仅管理员本人私聊，出站 canCommit 复核）→ foregroundUsage.summary({account,generation,chat})
            （只读内存本私聊本次代际，不读保留账本；费用固定未知文案）

离线消费路径（已在 #56，相同）：
  exportQqForegroundLedger(读取 .old/.jsonl，稳定快照指纹校验) → qq-foreground-usage@1
    → t02-metering-compare.mjs（严格校验/按来源分组/去重冲突/未知费用）→ 聚合与对照
  Life model-invocation-journal（pinned 上游未改）→ t02-life-journal-export.mjs → 同上对照
```

### 1.3 状态所有权

| 状态 | 所有者/写入者 | 读取者 | 实际约束 |
|---|---|---|---|
| Host `tokenUsage` 累计投影 | Host `@deepseek-ai/dsh-token-meter`（`sessionData` 预置折叠） | bridge 前台计量（每回合起止读） | 投影由宿主独占；计量不写投影 |
| `#active/#latest/#rows` 内存观察 | `ForegroundUsageMeter` 实例（每 ChatBridge 一个） | 同实例 `summary/snapshot`；`/healthcheck usage` | 512 行内存窗口；`dispose/forget` 清理；不触碰权限/调度 |
| `<dshHome>/data/qq-foreground-usage/<tag>.jsonl[.old]` | 每进程每计量实例（随机 8-hex writer），无跨进程锁 | 同实例 `retainedRows/Summary`；离线导出脚本 | 仅追加、每账号最多两文件；**#56 架构清单未登记**，Windows ACL 未收紧 |
| 离线导出/对照输出 | 只读脚本 | 人工/主控 | 不写产品状态；仅字段白名单/聚合，不含正文/账号明文 |
| Life `model-invocations` | pinned Life 上游（本增量未改） | 导出脚本 | 独立账号 tag、512 KiB 两代、7 天保留；消费端严格未知口径 |

## 2. 分项核查结果与实测证据

所有实测均为本机隔离 Windows 10.0.26100（真实 NTFS）、Node `v22.23.4`、固定候选 detached worktree；探针仅合成账号/事件/目录，不接触真实数据。结果 JSON：`results/probe-core.json`、`results/probe-fs.json`、`results/host-projection-probe.txt`。

### 2.1 持久化计量 writer 与文件系统实测

| 场景 | 实测结果 | 判定/说明 |
|---|---|---|
| 单进程轮转（1800 回合，512 KiB 预算） | 2 文件：`.jsonl` 165504 B / 431 行，`.old` 524589 B / 1369 行；1800/1800 有效，0 坏行，样本连续，observed 合计正确 | 顺序路径通过；`.old` 超出预算 301 B 为单行写前检查溢出，可接受但非严格上界 |
| 并发无轮转（4 进程×300 回合，512 KiB） | 1200/1200 有效，0 坏行，4 个 writer，字段/合计一致，全部退出 0 | 真实多进程单次 `writeSync` 在 NTFS 上未观察到行交错/残行 |
| 并发触发轮转（6 进程×320 回合，512 KiB） | 1920/1920 有效，0 坏行，2 文件，`.old` 525594 B（超预算 1306 B），current 209118 B | 本轮生产预算下无损坏/无丢失；超预算与并发多写者溢出相关，需声明/收紧 |
| 小预算并发压力（6×150，预算 2 KiB；4×60，预算 300 B） | 2 KiB：保留 8/900 行，`.old` 2681 B（超 633 B）；300 B：保留 2/240 行，两文件各 382 B；均 0 坏行 | 有界窗口按设计淘汰；预算不严格（并发写前检查溢出可在阈值后继续追加）；无缺口计数 |
| 真实强制终止（12 轮，随机时刻 `taskkill /F /T`） | 累计 1166 有效行，0 坏行，12/12 无半行、所有文件以换行结尾 | 真实强杀在本机未产生残行（单次小写入系统调用原子性）；但不等于断电/部分扇区安全 |
| **注入写中断残尾 + 后续追加** | 截断最后一行 20 字节：崩溃后摘要 samples 由 2→1（静默丢失 1 条）；再写 1 条后摘要仍 1（新记录被拼入残行）；导出永久失败“QQ 账本第 2 行解析失败”；内存仍 3 条 | **P1 缺陷**（证据 `probe-fs.findings.injectedTornTail`、`probe-core.defects.crashTailPoison`） |
| 故障注入：`.old` 为目录 / `.old` 为 2 MiB+1 文件 | 当前文件停在 381/382 B 不再增长；内存 3 条正常；`retainedSummary` 返回 samples=0、observed=0（已有有效 current 行也被隐藏）；新进程同样读不到 | **P1 缺陷**：轮转/读取异常静默停摆，不改变业务但观测不可用且无降级/未知提示 |
| 故障注入：当前文件只读（0444） | 新回合被吞掉，内存 3 条正常，已落盘旧记录可读（samples=1） | 观测失败不影响业务符合 04 T02；但无失败提示/缺口标记 |
| 故障注入：账本目录为 Junction 指向外部目录 | 创建成功；外部目录写入文件数 0；内存 1 条；retained 0 | 目录链接拒绝有效，未越界写入（通过） |
| 并发写入期间导出快照 | 700 ms 内 513 次成功导出，663 次返回“读取期间轮转或变化，请重新导出”，0 次其它错误/不一致输出 | 稳定快照重试机制有效（通过） |
| Windows 权限实态 | Node `mode` 目录/文件均为 `0666`；ACL 继承父目录，本机临时目录含 6/5 条 ACE 且存在非所有者 Modify/Full 条目（已脱敏，不记录主体名）；未在真实 profile 目录验证 | **证据不足/需修正声明**：`0o700/0o600` 非 Windows ACL；须按 SECURITY §6 避免当作安全边界 |

补充：`#persist` 使用 `writeSync` 无 `fsync`/`fdatasync`，断电或系统崩溃后的持久性未保证；多写者无锁且轮转 `rename` 为检查后竞争，建议要么加锁/串行化并严格有界，要么在文档与诊断中明确“有界窗口、可丢行、非完整账单”。

### 2.2 bridge 接线、compact usage 与 Host 投影

- **安装版 Host 包模块级探针**：固定候选脚本 `scripts/verify-t02-token-projection-host.mjs` 只读加载本机已安装 `@deepseek-ai/dsh-token-meter` `0.3.0-rc.5` 的真实 `tokenUsageProjectionDefinition`（`stateVersion: 2` + `stateSchema`/`wire.viewSchema`）与真实 `apply`，驱动合成 Session 事件交给候选 `ForegroundUsageMeter`：**5/5 PASS**（compact attempt 流、最终 message 替换、重复样本忽略、缺少缓存桶归一为 0、retry 槽位重置、`data.usage` 优先、失败 attempt 的 compact 回执、迟到投影保持未知且不归入下一回合）。
- **安装版源码核对**：`dsh-llm/lib/types/assistant-stream.js` 的 `lastAssistantStreamChunk` 确实匹配 `record.type==='chunk' && record.chunk.type===type`；`dsh-token-meter` 的 `usageOf` 对 assistant/message 优先 `data.usage`，否则取最后一个 usage chunk；`dsh-session-data` 以 `{prepend:true}` 监听 `session/event` 推进投影，bridge 普通监听在其后，与探针的“先 fold 后 observe”顺序一致。
- **差异与保守性**：Host 取最后一个 usage chunk，而计量器 `streamUsages` 对所有 chunk 取“任一 known/positive”。合成反例（先正 usage 后零 usage、投影零增量）得到 `projection-incomplete` 未知而非零，方向保守；未发现把未知算成已观测的路径。
- **bridge hunk**：仅将 `foregroundUsage` 字段初始化移入构造器，并从 `deps.dshHome` 生成 `join(dshHome,'data')`；`index.js` 实际向 bridge 传 `dshHome: dshHome()`（`$DSH_HOME` 或 `~/.dsh`）。未改授权、管理员判断、只读保护或调度。对 #56 overlay 应用 `git diff c095..f74bc6c -- overlay/dsh-onebot-qq/lib/bridge.js` 干净无冲突，合成副本通过 67 项运行时测试与 513 项全量测试。
- **未验证**：未启动完整 Desktop Host/真实 QQ 会话；`sameScope` 使用 `session`/`agent` 对象引用相等，依赖 Host 在相邻事件传入同一对象实例，这一实机对象身份未端到端验证（合成/单测均复用同一对象）；未验证真实 `$DSH_HOME/profiles/desktop` 下 `data` 目录布局及与其它插件的数据目录所有权约定（当前本机 `~/.dsh` 顶层无既有 `data` 目录，`$DSH_HOME/data/qq-foreground-usage` 为新路径）。

### 2.3 账号、代次、作用域、去重与计量精度

| 检查 | 结果 | 证据 |
|---|---|---|
| 账号隔离 | 不同账号 tag 不串读；导出指定账号不存在时报错而非零记录；跨账号 0 泄露 | `probe-core`、`t02-foreground-ledger` 测试 |
| 代次/作用域 | 代际或会话/Agent/连接改变时旧回合记 `scope-changed` 且 usage=null；新作用域重建基线；导出支持 generation 过滤 | `probe-core.checks.scopeDuplicatePrecision`、`t02-foreground-metering-gaps` |
| 重复事件 | 同聊天同作用域 `seq <= latest.seq` 被忽略；同回合重复 `turn/end` 不重复计数；内存重放测试通过 | `t02-qq-foreground-usage.test.mjs`、`t02-foreground-metering-gaps` |
| 去重/冲突 | 同 writer 同 sample 不同数值 → 冲突，该组 observed/target 合计为 null；不同 writer 同 sample 各自保留不误合并；非法 writer/缺代次记作用域未知并阻断确定结论 | `probe-core`、`t02-metering-compare.test.mjs` |
| 精度/边界 | 非负安全整数校验；分量与总量不一致拒绝（对照工具 `invalidRecords` 且合计 null）；总量溢出保持 null；缺失缓存字段保持未知不补零 | `probe-core`、对照工具测试 |
| 边界缺口 | `scopeValid` 接受 generation=0 并落盘，但导出/对照工具拒绝 `generation<=0`；有限但超 `Date` 范围时钟使样本静默消失（无 unknown 行） | `probe-core.defects.clockRangeDrop`、代码核对 |
| 摘要交叉校验 | `retainedSummary` 对篡改的 `totalTokens=999`（分量和 17）仍输出 999，不校验一致性；导出/对照会拒绝该文件 | `probe-core.defects.retainedSummaryNoCrossCheck` |

### 2.4 费用未知、缺失回执与重复事件口径

- 运行时回落盘行：`cost: null`、`costStatus: "price-and-route-unverified"`，内存/保留摘要 `cost: null`，费用无估算；`/healthcheck usage` 文案固定“费用：未知（未核对模型路由和价格；缺失回执未估算）”。
- 无回执回合 → `usage-not-reported`；投影缺失/复位 → `projection-unavailable-or-reset`；正回执但零增量/迟到投影 → `projection-incomplete`；均 `usage:null`，不计为零，不估费。
- 导出脚本对每行先经 `adaptQqRow` 校验：非 null `cost` 或非法 `costStatus` 整文件拒绝；对照工具输出费用 `{value:null,status:'unknown-not-estimated'}`、节省 `unknown-no-billing-evidence`，有未知缺口/保留窗口时 `targetTotal` 恒为 unknown、合计 null；QQ 与 Life 分组不跨来源相加（除显式不重叠证明）。实测 `probe-core` 确认 17 Token 观测合计与 `targetTotal` unknown、cost null。
- **真实账单未验证**：未读取任何真实供应商账单/费率/发票或真实运行数据；不存在任何金额、单价或节省数字，费用保持未知。未将本结果用于 T14 成本优化或改变任何成本策略。

### 2.5 隐私与诊断暴露

- **已测通过**：落盘 JSONL、内存快照、保留摘要、导出文档均不含明文账号、chatId、session/agent 标识、消息正文、错误原文或模型内容；字段严格白名单（`at,accountTag,generation,writer,sample,coverage,status,outcome,durationMs,usage,cost,costStatus`）。导出/对照 CLI 错误信息不回显不可信值/路径（导出解析失败只报行号，链接/超限/读写错误为通用文案；`t02-retained-snapshot` 屏蔽 OS 路径错误）；对照工具 D2b 去值回显修复在候选与 #56 中均存在（离线测试 67 项与 448 项门禁通过）。
- **残余风险**：
  1. `accountTag = sha256("xiaoman-qq-foreground-v1\0"+account)` 前 16 hex（64-bit）是**确定性无密钥伪名**：同一账号跨文件/跨导出可关联；已知候选 QQ 号可离线验证是否匹配（无需秘密）。它避免明文账号，但不是不可逆匿名，不应如此宣称；如需更强匿名应改用本地密钥 HMAC 或更长随机盐 tag。
  2. 保留账本持久化了每回合 `at` 时间戳、`durationMs`、`outcome`、用量、`generation`、`writer` 等行为元数据；虽无正文/身份原文，仍属本地可观测数据，访问权限依赖目录 ACL（见 §2.1 Windows 权限实测，未收紧）。
  3. 对照工具冲突诊断 `conflictKeys` 会输出 `generation/writer/accountTag` 伪名作用域键（无明文账号/正文）；`parseDocument` 的 `sourceName` 文件名仍会出现在诊断中（既有约定，若文件名含敏感内容需另立评估）。
  4. `/healthcheck usage` 仅管理员本人私聊且出站复核 `canCommit`，只读本私聊+本次代际内存摘要，不读保留账本；既有负例测试通过（群聊/非管理员/代际变化/撤权均拒绝）。本轮未实机发起真实 QQ 命令。

### 2.6 与 PR #56 的兼容性（只读对照，未合流）

- **blob 对照**：41 个文件里 21 个与 #56 逐字节一致（含 `scripts/t02-*` 与 `test/t02-*` 离线链、D2b 修复、retained snapshot、夹具）；3 个文档有各自版本；6 个 T14 文件仅在 #52；9 个运行时/测试/证据文件为待评估增量；`patches/dsh-onebot-qq-final-sync.patch` 与 #56 版本不同。
- **overlay 层模拟组合（临时 detached 副本）**：仅将 #52 的 `bridge.js` 增量 hunk 应用到 #56（`git apply --check` 干净）+ 替换 `foreground-usage.js` 为 #52 版 + 复制 5 个运行时测试与 Host 探针；不提交/不推送。
  - 9 个 T02 相关测试文件 **67/67 PASS**；
  - 全部离线门禁 **4/4**、76 个测试文件 **513/513 PASS**；
  - Host 探针 **5/5 PASS**；
  - 未更新 final-sync 时运行 `verify-patch-apply` **失败**，差异文件精确为 `lib/bridge.js` 与 `lib/foreground-usage.js`（说明补丁必须重生成）。
- **补丁 hunk 冲突**：
  - `lib/foreground-usage.js`：两补丁均为 `new file` 整文件新增（#52 229 行 vs #56 116 行），同路径整段互斥，必须整体取 #52 文件并重新生成 final-sync，不能套用 #52 补丁段；
  - `lib/bridge.js`：#52 在源文件 172–197 行把内存字段初始化改为构造器注入并加 `dataDir`；#56 补丁同区域仍为旧的内存版字段初始化，另有 T05/T06 无关 hunk（423、462、744 等行）；必须由合并后的 overlay 重生成补丁，不能直接拼补丁段；
  - #52 与 #56 的 final-sync 补丁还有 `async-task-runner.js`、`index.js`、`outbound.js`、`prompt-setup.js`、`client.js`（仅 #52）、`connection.js`（仅 #56）等差异，均非本 T02 运行时语义增量，不应随手带入。
- **架构清单缺口**：#56 新增 `scripts/architecture-manifests/state-ownership.json`（含 onebot 状态清单但无 `qq-foreground-usage` 路径）与 `runtime-resources.json`（`qq.foreground-usage` 仍称 cache/projection 跟踪）。新增持久化账本与异步/多写者路径未登记，组合时需补齐所有权条目（多写者未证明/仅追加有界日志）并重跑 AST 门禁；否则架构证据不覆盖真实新状态。
- **结论**：#52 与 #56 在 overlay 语义层兼容，可拆分进入隔离组合；但**不得直接拿 #52 的补丁或整分支覆盖 #56**，必须重新生成补丁并更新架构清单后重验。

## 3. 证据准入矩阵（按变更文件及必要 patch hunk）

分类：**可进入隔离组合** / **需要修复** / **证据不足** / **不属于当前任务**。

| # | 文件 / hunk（相对共同祖先 `c09587029e49a6ba87ed43ce483984eca30e0e14`） | 准入结论 | 依据 / 条件 |
|---|---|---|---|
| 1 | `overlay/dsh-onebot-qq/lib/foreground-usage.js`：`streamUsages` + `observe` 紧凑/扁平 usage 回执识别（~40 行 helper 与 receipts 替换） | **可进入隔离组合** | 安装版 Host 折叠探针 5/5；合成测试 67/67；只影响 reported/positive 判定，方向保守；不依赖账本 |
| 2 | `overlay/dsh-onebot-qq/lib/foreground-usage.js`：账本常量/`accountTagOf`/`safeLedgerFile`/构造器 `dataDir/#writer/#maxFileBytes`/`#ledgerPaths`/`#persist`/`#finish` 落盘调用（约 90 行） | **需要修复** | P1 残行永久毒化+静默丢行/导出永久失败；P1 异常 `.old` 停摆且隐藏有效行；P2 Windows ACL 未强制、无 fsync、多写者无锁/严格有界性、并发压力超预算；需补修复与回归测试后再准入 |
| 3 | `overlay/dsh-onebot-qq/lib/foreground-usage.js`：`summarize`/`retainedRows`/`retainedSummary` 读取与摘要（约 40 行） | **需要修复** | 摘要不与导出相同口径交叉校验（篡改/损坏行输出不一致合计）；`.old` 异常时吞错返回空隐藏有效行；`accountTag` 为确定性 64-bit 伪名需在文档明确非不可逆匿名（若需不可逆应改盐/HMAC） |
| 4 | `overlay/dsh-onebot-qq/lib/bridge.js`：字段初始化移入构造器 + `dshHome/data` 接线（2 个 hunk，+10/−5） | **可进入隔离组合** | 对 #56 overlay `git apply --check` 干净；合成副本全量 513/513 与 67/67 通过；未改授权/调度；与 hunk 2/3 配套时需待其修复（若只取 hunk 1，额外 `dataDir` 参数对旧构造器无害） |
| 5 | `patches/dsh-onebot-qq-final-sync.patch`（bridge/foreground 对应段） | **需要修复** | 与 #56 同文件新增/同 hunk 区冲突；必须由合并后 overlay 重新生成并跑 `verify-patch-apply`（未重生成实测差异 2 文件） |
| 6 | `scripts/verify-t02-token-projection-host.mjs`（探针脚本） | **可进入隔离组合** | 仅证据工具；独立复跑 5/5；仅模块级受控证据，不得当作实机 Host/渠道证据；需与离线链 `t02-metering-compare` 同版本（#56 已相同） |
| 7 | `test/t02-foreground-ledger.test.mjs`（5 项） | **需要修复** | 现测只覆盖单进程顺序轮转与基本链接；需新增残行/自愈、并发轮转、异常 `.old`/只读/ACL、摘要-导出不一致反例 |
| 8 | `test/t02-foreground-metering-gaps.test.mjs`（10 项） | **可进入隔离组合** | 测试通过；其中“持久化现状：仅内存”标题/断言仅对应未传 dataDir 的默认路径，需更新描述避免误解 |
| 9 | `test/t02-host-projection-order.test.mjs`（3 项） | **可进入隔离组合** | 受控合成投影顺序测试通过；不等同实机 |
| 10 | `test/t02-host-usage-resilience.test.mjs`（5 项） | **可进入隔离组合** | 测试通过 |
| 11 | `test/t02-life-journal-metering.test.mjs`（13 项） | **可进入隔离组合** | 仅测试（stub 锁/文件系统捕获），未改 pinned Life writer；不代表真实 ACL/跨进程锁 |
| 12 | 组合必要伴随更新：PR #56 `scripts/architecture-manifests/state-ownership.json`、`runtime-resources.json` 及架构门禁（#52 无此文件） | **需要修复** | 新持久化路径 `<dshHome>/data/qq-foreground-usage/<tag>.jsonl[.old]` 未登记；`qq.foreground-usage` 仍描述为 cache；需登记多写者未证明/有界日志并重跑 AST |
| 13 | 实机/真实环境补证：完整 Desktop Host 会话事件、真实 QQ 渠道、真实 Windows profile ACL、断电持久性、真实账单/费率 | **证据不足** | 本轮未执行；不得以合成/受控模块证据替代实机或真实账单；费用保持未知 |
| 14 | 已在 #56 逐字节一致的离线链（21 文件）：`scripts/t02-{life-journal-export,metering-compare,qq-foreground-export,retained-snapshot}.mjs`；`test/t02-{life-journal-export,metering-compare,r4-d02-metering-integrity,retained-evidence-integrity}.test.mjs`；`test/helpers/t02-metering-scenarios.mjs`；`test/fixtures/t02-metering/*`（12 个夹具） | **不属于当前任务** | 已在 #56 中相同 blob，无新增变更；#52 自身相对 #30 的 10 文件增量也全部落在这些已纳离线文件与文档中 |
| 15 | 文档：`docs/ARCHITECTURE_MIGRATION_LEDGER.md`、`docs/PROJECT_PROGRESS.md`、`docs/T02_METERING_AUDIT_20261230.md`、`docs/T02_T14_METERING_COMPLETION_20261230.md`、`docs/testing/T02_RETAINED_EVIDENCE_INTEGRITY_20261230.md` | **不属于当前任务** | 分支进度/说明文档（部分含 T14），不进入运行时组合；进度由主控管理 |
| 16 | T14 文件（6）：`scripts/t14-experience-sampler.mjs`、`test/helpers/t14-experience-scenarios.mjs`、`test/fixtures/t14-experience/{baseline,candidate,judgments}.json`、`test/t14-experience-sampler.test.mjs` | **不属于当前任务** | 明确不转入 T14 成本优化；不纳入本轮运行时组合 |

> 说明：表中“可进入隔离组合”仅表示该增量可作为下一轮隔离组合的候选输入，不等于 T02/T07 放行或合并批准；若主控决定纳入持久化账本，必须先完成 §0 的 P1/P2 修复并支持“仅观察核心”与“账本”分开组合（避免一个未修复 writer 阻塞已验证的 compact/bridge 增量）。

## 4. 证据等级与未执行事项

| 证据类别 | 本次实际内容 | 适用范围 |
|---|---|---|
| 合成离线测试 | 独立探针 `probe-core.mjs`（4 组语义检查 + 4 组缺陷复现）、`probe-fs.mjs`；候选自身 448/448 门禁、T02 相关 67/67、verify-patch-apply 通过 | 仅合成账号/事件/目录，不代表真实调用/账单 |
| 受控 Host 证据 | 已安装 `dsh-token-meter 0.3.0-rc.5` 真实投影折叠模块 + 合成事件 5/5；安装版 `dsh-session-data` 监听顺序源码核对；安装版 `dsh-llm` compact stream 读取实现核对 | 模块级/静态核对；非实机会话、非真实 QQ/模型 |
| 真实 Windows 文件系统 | 真实 NTFS 多进程并发、轮转、强制终止、故障注入、Junction、只读文件、继承 ACL 实测（全部在隔离临时目录） | 隔离 Windows 环境；非生产 profile、未验证多账号 ACL |
| 真实账单/渠道 | **未执行**：未读取真实账单/费率/发票，未访问真实账号日志/凭据/私聊，未发起真实消息/模型调用 | 费用、节省金额、真实渠道消耗全部未知 |

**未执行/未修改声明**：未修改产品代码与 PR #52/#30/#56、锁定设计或 `management/status`；未合并任何分支、未部署、未真实外发、未放行 T02/T07；未进行 T14 成本优化；未对未知费用作任何保证；未读取真实运行数据。本报告及证据仅绑定上述固定 SHA。

## 5. 交付物与复现

- 本报告：`docs/current/testing/R4_V02_RUNTIME_INDEPENDENT_REVIEW_20261231.md`
- 证据目录：`docs/current/testing/r4-v02-runtime-evidence/`
  - `README.md`：范围、证据分类与完整复现命令
  - `probes/probe-core.mjs`、`probes/probe-fs.mjs`：独立探针（仅合成数据）
  - `results/probe-core.json`、`results/probe-fs.json`：核心语义/缺陷与文件系统/并发/故障/权限实测结果
  - `results/host-projection-probe.txt`：安装版 Host 折叠模块探针输出
  - `results/check-all-52-summary.txt`、`results/verify-patch-apply-52-summary.txt`：候选门禁摘要
  - `results/compat-simulation-summary.json`、`results/compat-sim-tests-summary.txt`、`results/runtime-file-sha256.json`：与 #56 兼容性模拟与文件哈希

复现命令见 `r4-v02-runtime-evidence/README.md`。
