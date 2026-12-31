# R4-H08-G3-R2-P：G3 主动分享独立验收后的残余风险调查（只读/隔离）

**任务卡**：R4-H08-G3-R2-P｜所属 T08（G3 反思分享）/S08、S11；关联 S06、S16、T13、T15 的回退条款｜状态：调查完成，待主控/所有者裁定｜2026-12-31
**被测候选**：PR #50 `aed4a98cdf120297fbed75d469f1ce2044f65fb9`（本地按 GitHub tarball 原字节检出，与 VH08-G3 固定候选一致）｜对照基线 C08 `cc63507703268756d1e9bd59f92fba08698e53ba`｜输入：PR #50 下 VH08-G3「独立验收交付」评论（2026-12-31，固定候选 `aed4a98`）登记的四项非阻断观察 A–D
**设计依据**：锁定批次 XM-20261229-A，01 册 §2.2、§4（谁能做、做到了哪里）、§5.2(5)、§5.4、§6.2、§7、§10；02 册 S06、S08、S11、S16、T13、§5.2；04 册不涉及结构迁移（本轮不新增模块）。管理规则按已批准 main 的开发须知 v2 与 `management/status` R8 任务卡执行。
**授权与范围**：仅隔离调查、反例探针与方案准备。未修改候选、C08、锁定设计或 management/status；未与 PR #54 合流；未部署、未真实外发、未连接真实 Host/QQ/模型（全部 L0）。本分支 = 候选 SHA + 一个证据提交，不含任何产品代码改动；修复仅以 `proposed-patches` 形式给出，并在临时副本上验证。

## 1. 结论

| 项 | 是否复现 | 归类 | 与锁定设计 | 是否阻断下一步隔离组合 | 建议 |
|---|---|---|---|---|---|
| A 畸形 basis 长期 pending | 复现（R2P-A1/A2） | **候选新增**（`checkBasis` 为 #50 引入） | §6.2「新鲜度已过就丢弃」精神；无直接条款 | 否 | 直接修复（≈6 行，退役不占额度） |
| B RPC 已提交后崩溃，租约到期重发 | 复现（R2P-B1） | **继承 C08** 的 crash-lease；但 #50 标题/说明声称「未知不盲重发」，而崩溃恢复路径仍盲重发 | **直接冲突** 01 §5.4 第 5 行、02 S06 | 否（隔离组合无真实送达）；**阻断**真实宿主/渠道放行、T13、任何回退演练 | 组合前修复（与 C 共用同一标记） |
| C 未提交却结算为 outcome-unknown | 复现（R2P-C1/C2），另有反向误分类（R2P-C3） | **继承 C08** 的 catch→unknown；#50 新增的 `onDispatch` 仅服务依据路径 | 与 §5.2(5)「只有相应证据才能改变相应状态」不符 | 否 | 与 B 同一补丁直接修复 |
| D 回退至 C08 绕过依据复核、`user_version` 降回 1 | 复现（R2P-D1，全链路） | **候选新增**（v2 schema/依据机制）+ **回退程序缺口** | **冲突** 01 §10「保留…遗忘决定」、02 S16「删除决定仍有效」、§5.2 回退条款 | 否（隔离组合不演练回退）；**阻断** T15 与任何以 C08 为回退点的真实部署 | 最小方案（排空 + 降级检测）随 B/C 一起修复；回退步骤登记为主控 runbook |

总体建议：**直接修复（限定小修）后再独立复验**，不建议把四项原样保留到后续阶段。理由：A、C 修复面极小；B 的修复需要「RPC 发起前落盘标记」，与 C 共用同一机制，分开做反而重复改动同一文件；D 的最小方案依赖 B 引入的列。四项合计改动 4 个 overlay 文件 + 2 个测试断言（见 §4），不触及跨渠道账本、状态所有权、主动分享开关或锁定设计。候选 SHA 本身不变；修复应作为叠加在 `aed4a98` 之上的新候选 PR，而不是改写 #50 HEAD（VH08 的通过结论继续对旧 SHA 有效）。

## 2. 环境与方法

- Windows（MINGW64_NT-10.0-26100）、Node v22.23.4、`TZ=Asia/Shanghai`；`node:sqlite` 真实 SQLite（WAL）。证据等级 L0。
- 探针 `test/acceptance/r4-h08-g3-r2p-probes.test.mjs` 使用真实 `createQQOwnerBridge`、真实守卫身份记忆（`createFacade`）、真实 `OutboundPipeline.sendToChat/sendMsg`，以及从 `overlay/dsh-onebot-qq/lib/index.js` 原文提取的 `qqSendOwnerPrivate` 闭包（与 #50 自测同法）；仅替换 OneBot 线上 RPC（`ctx.call`）与宿主 I/O。D 组探针额外加载 **C08 树的生产 `createQQOwnerBridge`**（`R2P_BASELINE_DIR` 指向 C08 检出）。
- 同一探针文件在两棵树上运行：候选原样（`QQ_STORE_SCHEMA_VERSION=2`）断言缺陷现状；应用方案补丁的临时副本（schema 3）断言修复后行为。两棵树均无产品代码被提交。

| 运行 | 结果 | 日志 |
|---|---|---|
| 候选原样，9 项探针（含 D 组，`R2P_BASELINE_DIR` 已设） | 8 pass / 1 skip（D2 为方案专用）/ 0 fail | `evidence/r4-h08-g3-r2p/pr50-aed4a98-probes.log` |
| 方案副本，9 项探针（同上） | 9/9 | `evidence/r4-h08-g3-r2p/patched-proposal-probes.log` |
| 候选原样，全量离线（446 既有 + 9 探针） | 455 tests：453 pass / 0 fail / 2 skip（D1、D2 未设环境变量） | `evidence/r4-h08-g3-r2p/pr50-aed4a98-offline-suite.log` |
| 方案副本，全量离线（同上） | 455 tests：453 pass / 0 fail / 2 skip | `evidence/r4-h08-g3-r2p/patched-proposal-offline-suite.log` |

方案副本上既有的 G3/Outbox 定向套件（g3-reflection-basis、g3-proactive-presend、qq-durable-store、qq-outbox-boundary、qq-uncertain-outbox、qq-owner-bridge、qq-delivery-state）47/47；仅两处测试断言需随方案更新（`user_version` 2→3；outbox 依赖白名单新增 `markOutboxDispatched`）。未执行：`check-all` 的发行补丁覆盖/AST（方案未重生成 final-sync 补丁，按设计会失败，见 §6）、真实 Host/渠道/模型、Windows CI。

## 3. 逐项调查

### A. 畸形 basis 长期 pending，无法退役

**调用链**：`flushProactive`（qq-proactive-outbox.mjs L78/87-88）→ `checkBasis(item.basis)`（qq-owner-bridge.mjs L342-352）。`JSON.parse(basis)` 位于 L345，与读记忆库的调用同处一个 `try`，L351 `catch { return 'unavailable' }`。因此语法损坏的 basis 被归为「暂时不可用」→ `deferOrRetire('unavailable')` → `failOutbox(error:'basis-unavailable')` → pending + 指数退避（封顶 30 分钟），永不退役。可解析但形状错误的 basis（长度/类型/十六进制不对）走 L346 的显式判断 → `'invalid'` → 立即退役。

**复现（R2P-A1）**：插入 basis=`not-json` 的反思行，模拟 24 小时每分钟一次 flush：该行保持 `pending/attempts=52/error=basis-unavailable`，共 52 次被领取；每次领取都写入 `outbox.lastAttemptAt`，使后续 60 秒内的 flush 返回 `retry-wait`（排在后面的普通分享因此从第 3 分钟推迟到第 5 分钟）。未发送、未写 `outbox_seen`、不占日额；`["x","abc"]` 形状错误的行在首次 flush 即以 `basis-invalid` 退役。
**复现（R2P-A2）**：队列超过 `OUTBOX_MAX_PENDING=20` 时，最旧 pending（即畸形行）被 L245 静默删除，无 seen 记录——这是它唯一的自然出口，属于偶然而非设计。

**归类**：候选新增。现有代码路径不会写出畸形 basis（`captureBasis` 只产出 JSON 或空串；`notifyLifeReflection` 对空 basis 跳过；`queueProactive` 拒绝无依据反思），出现前提是库文件被外部改写/损坏，或将来更高版本写入新格式再回退到本版本。概率低、影响小（每 ≤30 分钟一次 60 秒空转，占 1 个队列槽），但是明确的活性缺陷，且未来回退场景会放大。
**阻断判断**：不阻断组合。设计上「暂时读取失败保留待发」针对的是记忆库不可读，basis 本身是入库后不再变化的静态数据，语法损坏不可能自愈，按「确定失效退役、不占额度」处理与既有 `basis-invalid` 语义一致。

**最小修复**：把信封解析移出「读失败」的 `try`：解析失败返回 `malformed`，由 `deferOrRetire` 以 `outcome='basis-malformed'` 退役（独立 outcome 便于审计）。方案副本验证：首次 flush 退役，24 小时内 0 次空转。

### B. RPC 已提交后崩溃，租约到期重启再次提交同一内容

**调用链**：`claimNextOutbox`（qq-durable-store.mjs L254-264）把行置为 `sending`、租约 10 分钟 → `send` → `qqSendOwnerPrivate` → `sendToChat` → `sendMsg`（outbound.js L824-825：`onDispatch()` 后立即 `ctx.call('send_msg')`）。若客户端已接受消息而进程在回执前崩溃，重启时 `recoverStaleOutbox`（L295-301）把租约过期的 `sending` 行无条件退回 `pending`；`claimNextOutbox` 也会领取租约过期的 `sending` 行。行上没有任何「RPC 是否已发起」的持久证据，#50 新增的 `dispatched` 仅是闭包内内存变量（index.js L819），随进程消失。

**复现（R2P-B1）**：RPC 替身先把正文记入「客户端账本」再永不返回（模拟已接受、回执未达），随即关闭桥（模拟崩溃）；推进 11 分钟重开桥：行变为 `pending/recovered-stale-lease`；再过 61 秒 flush → 第二次 `send_msg`，正文与第一次逐字节相同；账本 1 条、线上提交 2 次；`outbox.dayCount=2`（日额被重复计扣）；`outbox_seen` 两条 `sent`。**对照（R2P-B2）**：若崩溃发生在 RPC 发起之前（卡在串行队列），重启后恰好补发一次——这是正确行为，方案必须保留。
**归类**：继承自 C08 的 crash-lease 机制（C08 同样无条件退回 pending）。#50 的 PR 说明写「未知不盲重发」，实施交接也声明崩溃路径未改造（VH08 已登记），因此不是隐瞒，但候选对外表述与实际行为存在差距。

**锁定设计对照**：01 §5.4 第 5 行「重启时只知道“发起过”，结果未知：先查外部事实或回执。仍无法判断时保留“结果待确认”，暂停可能重复产生影响的动作」；02 S06「已发起但回执丢失时重启…结果不明先核对；直接退回表现：重复…盲目补发」。现行崩溃恢复正是「不核对、盲目补发」。重复主动消息对活人感的伤害大于少发一条（主人会收到两条相同的「刚才有了个新念头」）。
**阻断判断**：不阻断隔离组合（无真实送达，重复提交只在 L0 可见）；在真实宿主/真实渠道放行、T13 故障恢复、T15 回退演练之前必须修复。

**处理未知状态与崩溃恢复的原则（不伪造送达、不盲目重发）**：
1. 在 RPC 发起**之前**同步落盘「已发起」标记（`dispatched_at`）。node:sqlite 为同步写，成本一次 UPDATE；标记写失败则不发起 RPC（按未提交处理，稍后重试）。
2. 重启恢复按标记分流：未发起 → 退回 pending（安全补发，等价于现行 B2 行为）；已发起 → 进入与 `failOutbox(uncertain)` 相同的「结果待确认」隔离态（清空正文，保留 id/basis/attempts/`dispatched_at`），**不自动重发**，并通过 `stats().quarantinedUnknown` 与启动告警暴露给人。
3. 「先查外部事实或回执」：OneBot 11 的 `send_msg` 没有幂等键；要确认是否送达只能回查私聊历史（NapCat/go-cqhttp 扩展 `get_friend_msg_history`），群聊已有类似回查（`group-send-recovery.js`）。该扩展依赖协议端实现且需真实渠道证据，本轮 L0 不能证明，**不纳入最小方案**，列为后续可选项（需所有者裁定是否投入）。
4. 代价：崩溃时已提交的那一条分享会丢失（记忆本身仍在长期记忆中，可在对话中被回忆）。相比重复打扰，这是设计要求的取舍（§5.4「暂停可能重复产生影响的动作」）。

**方案验证（R2P-B1/B2，方案副本）**：已提交后崩溃 → 重启即 `failed/outcome-unknown`，`dispatched_at>0`，第二次线上提交 0 次，账本仍 1 条，`dayCount=1`，`quarantinedUnknown=1`，启动告警「回收 0 条中断发送，隔离 1 条已提交但结果未知」；未提交即崩溃 → 仍安全补发一次。

### C. 账号切换/停止造成实际未提交，却结算为 outcome-unknown

**调用链**：`sendToChat` 在任何 RPC 之前有三类确定性放弃：`assertExpectedAccount` 抛出（outbound.js L447-462：宿主停止、账号代次变化、`selfId` 变化、主人绑定变化）；未连接抛 `OneBotNotConnectedError`（L479-488）；正文为空直接返回（L535-538、L810-813）。这些情况 `onDispatch` 从未被调用，但 `qqSendOwnerPrivate` 的 catch（index.js L845）只识别「依据原因」，其余一律 `{error:'outcome-unknown', uncertain:true}`；outbox 据此 `failOutbox(uncertain)` → 行进入 `failed`、正文被清空（L277-283），永不重试。

**复现**：R2P-C1 串行等待期间账号切换 → `wire=0`（RPC 未发起），结果 `outcome-unknown`，行 `failed/text=''`，之后不再补发；R2P-C2 QQ 未连接时 flush → 同样隔离。**反向误分类（R2P-C3）**：RPC 已返回 `message_id`（送达已被回执确认）之后账号才切换，index.js L842 的 `canCommit()` 事后复检把已送达记为 `outcome-unknown`，`dayCount` 不增——实际送达却未计入额度，审计失真。
**归类**：继承自 C08（C08 index.js L828/L830、qq-proactive-outbox.mjs L85/L93 同样写法；普通 `life-share` 行同样受影响）。#50 引入的 `onDispatch` 回调（index.js L839，仅在带 `checkBasis` 时传入）正好提供了区分手段，但只用于依据路径。

**锁定设计对照**：01 §5.2(5)「发出、送达…各有依据。只有相应证据才能改变相应状态」；§4「行为内核负责…投递记录；模型自述、聊天气泡、记忆摘要均不能覆盖执行事实」。把「确定未发出」记成「结果未知」是用错误证据改变状态，后果是 QQ 一次短暂断线就永久吞掉当时所有待发分享（含反思与普通分享），并清空正文无法追查。
**阻断判断**：不阻断组合。但它直接削弱活人感（分享无声消失）和失败恢复（§10「故障的影响限于相关能力…恢复时先核对」），修复成本极低。

**最小修复**：传输层对所有主动分享都携带 `onDispatch`（不只依据路径），并以 `dispatched` 区分三态：未发起 → `{ok:false, notDispatched:true, error:'not-dispatched:<原因>'}`（outbox 走既有 `send-failed` 退避重试，正文保留）；已发起且拿到回执 → `{ok:true}`（回执即送达事实，不再被事后账号变化降级）；已发起但无回执/歧义 → 保持 `outcome-unknown` 隔离。方案验证（R2P-C1/C2/C3）：账号切换/未连接 → `not-dispatched`，行保持 pending 且正文完好，恢复后恰好发出一次、`seen=['sent','sent']`；送达后切换 → 记为 `sent`、`dayCount=2`。

**需要所有者裁定的派生语义**：修复后「未提交」会稍后重试，而反思文案固定写「小满**刚才**在 life 里有了个新念头」。若 QQ 断线数小时后才重连，这条「刚才」会失真（01 §6.2「新鲜度已过就丢弃…避免积压内容集中补发」）。候选现状也有同类暴露（冷却默认 180 分钟、日额用尽后次日才发），并非方案新引入，但方案会扩大窗口。建议为反思行增加最大新鲜期（到期以 `expired` 退役、不占额度）；具体时长设计未规定，需裁定（见 §7）。

### D. 回退至 C08 后，旧代码绕过依据复核并把 schema 版本降回 1

**调用链**：C08 的 `openQqDurableStore` 对已存在的 v2 表执行 `CREATE TABLE IF NOT EXISTS`（无变化），随后 `PRAGMA user_version = 1` 覆盖写回；C08 的 `flushProactive` 对所有 `pending/sending` 行直接发送，不认识 `basis` 列；C08 的 `completeOutbox` 以默认 `outcome='legacy'` 写 seen。v2 代码重新打开时按 `table_info` 增量迁移，幂等；`user_version` 在运行时不参与任何判断（仅 `stats().schema` 展示）。

**复现（R2P-D1，全链路）**：v2 生产桥建库并留下三条行：反思 R1（依据有效，等待冷却）、反思 R2（记忆库暂时不可读被暂缓）、普通分享 N；随后主人删除 R1 对应记忆行（v2 未再 flush）。关闭 v2，用 **C08 生产 `createQQOwnerBridge`** 打开同一数据目录并 flush：C08 发出 R1（已遗忘内容）、R2、N 三条，seen 记为 `legacy/legacy/legacy`；`user_version` 变为 1；v2 重开后恢复为 2。VH08-10 只在存储模块层验证了读写兼容，本探针证明的是**生产调用链上的实际外发**。
**归类**：候选新增（v2 库与依据机制由 #50 引入）叠加回退程序缺口（候选没有提供回退到 C08 前的处置步骤）。

**锁定设计对照**：01 §10「回退先停新动作、核对已发生的影响和在途任务，再交回执行权。保留数据兼容、授权撤回和遗忘决定…禁止让两个版本同时替同一个人发消息」；02 S16「回退后…未履行约定不丢，删除决定仍有效」；§5.2「需要回退且动作正在发生：先停止新动作，核对已执行事项、未送达结果、撤权和删除，再确定由哪一条路径接管」。现状态回退会把主人已删除的记忆内容发给主人——这是 S08「删除后不能从派生材料重新带回」在回退场景的违例。
**阻断判断**：不阻断隔离组合（不演练回退、无真实数据）。阻断任何把 C08 作为回退点的真实部署与 T15 回退演练。`user_version` 被改回 1 本身无运行时后果，但它是虚假的版本陈述，不应作为迁移判据。

**兼容回退方式评估**：

| 方式 | 做法 | 优点 | 代价/残余 |
|---|---|---|---|
| D-1 回退前排空（**推荐，纳入方案**） | 新增 `drainReflectionsForRollback()`：停 v2 后、启动 C08 前，把所有 `reason='life-reflection' AND basis<>''` 的 pending/sending 行置为 `failed/rollback-retired` 并清空正文；普通分享留给 C08 照常处理 | 符合 §10/§5.2 的回退顺序；零 schema 风险；C08 代码不动 | 需要一条 runbook 步骤（主控登记）；忘记执行则仍暴露，因此配合 D-2 的检测告警 |
| D-2 降级检测（**推荐，纳入方案**） | 在 `meta` 记录只增不减的 `outbox.schemaFloor`（旧代码不会改它）；重开时若 `user_version < 3` 而 floor ≥ 3，告警「曾被旧版代码打开，请核对 `outbox_seen(outcome=legacy)`」；`user_version` 仅作展示 | 能发现「忘了排空就回退」；无行为改变 | 只能告知发生过，无法区分旧版发出的是反思还是普通分享（C08 的 seen 不带 reason） |
| D-3 数据级隔离 | v3 把暂缓/待发的反思行放到旧代码不读取的新表（如 `outbox_held`），v2 自己搬运 | 不依赖人工步骤 | 改动面明显增大（新表、搬运、计数、溢出逻辑、测试），且对「依据有效、仅等冷却」的行仍需 D-1 才能完全覆盖；本轮不推荐 |

方案验证（R2P-D2，方案副本）：执行排空后再用 C08 生产桥打开——C08 只发出普通分享 N，R1/R2 保持 `failed/rollback-retired`；v3 重开时给出降级告警（R2P-D1 方案副本）。

**附带发现（继承）**：`qq-owner-bridge.mjs` L55 打开存储时未传入 `warn`，因此 `outbox 回收 N 条中断发送` 这条既有启动告警从未真正输出（C08 起即如此）。方案顺带接通，使「结果待确认」对主人可见。

## 4. 最小修复方案（`proposed-patches/G3-R2P-minimal-fix.proposed.patch`，未应用）

| 文件 | 改动 | 对应 |
|---|---|---|
| `overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs` | schema 2→3；`outbox.dispatched_at`（增量 `ALTER`，按 `table_info` 幂等）；`markOutboxDispatched()`；`claimNextOutbox` 不再领取 `dispatched_at>0` 的过期 `sending` 行；`failOutbox` 非歧义失败时清零标记；`recoverStaleOutbox` 按标记分流并返回 `{recovered, quarantinedUnknown}`；新增 `drainReflectionsForRollback()`；`meta.outbox.schemaFloor` + 降级告警；`stats()` 增加 `quarantinedUnknown/quarantinedOnOpen` | B、C、D |
| `overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs` | `checkBasis`：信封解析失败返回 `malformed`；向 outbox 注入 `markOutboxDispatched`；打开存储时接通 `warn` | A、B、D |
| `overlay/dsh-dafeiyu-life/lib/qq-proactive-outbox.mjs` | `send()` 增加 `onDispatched`（RPC 前落盘）；`malformed` 以 `basis-malformed` 退役；未提交结果以 `not-dispatched` 原因走既有退避 | A、B、C |
| `overlay/dsh-onebot-qq/lib/index.js` | `qqSendOwnerPrivate` 接受 `onDispatched`，所有主动分享都传 `onDispatch`（标记写失败则不发起 RPC）；三态结算：未提交 / 已回执 / 未知 | B、C |
| `test/g3-reflection-basis.test.mjs`、`test/qq-outbox-boundary.test.mjs` | 断言更新：`user_version` 2→3；outbox 依赖白名单登记 `markOutboxDispatched` | 测试 |

补丁对 `aed4a98` 可干净应用（`git apply --check` 通过）。**实施时还必须**：按仓库流程重生成 `patches/dsh-dafeiyu-life-final-sync.patch` 与 `patches/dsh-onebot-qq-final-sync.patch`（本提案只覆盖 overlay），重跑 `check-all`、发行补丁覆盖与 AST 门禁，并在 Windows CI 上以显式 `Asia/Shanghai` 验证。

### 影响分析

| 维度 | 现状（候选） | 方案后 |
|---|---|---|
| 正常主动分享（`life-share`） | 发送路径不变 | 发送路径不变；仅在 RPC 前多一次同步 SQLite UPDATE（毫秒级）；未提交场景由「隔离丢失」变为「退避重试」，已回执场景不再被误记为未知 |
| 情绪驱动回忆（`emotion-recall.mjs`） | 走 `sendDm`/`sendMain`，不经过 QQ outbox，也不经过 `qqSendOwnerPrivate` | **不受影响**（代码核对：emotion-recall.mjs L185 仅两个发送入口；既有 S11 定向测试在方案副本全部通过） |
| 发送额度 | 仅在确认送达时 `dayCount+1`；崩溃重发会重复计扣；送达后账号变化不计 | 仍只在回执确认时计一次；崩溃不再重复计扣；送达后账号变化正确计一次；退役/过期不占额度（与「确定失效退役不占日额」一致） |
| 失败恢复 | 崩溃后盲目补发；未提交被永久隔离且正文清空 | 崩溃后：未提交补发、已提交转「结果待确认」并可见；未提交保留正文按退避重试；歧义结果维持隔离 |
| 活人感 | 重复消息（崩溃时）；分享无声消失（断线/切号时）；队首畸形项周期性空转 | 消除重复；断线恢复后分享能补上；消除空转。新增风险：重试可能让「刚才」文案失真，需新鲜期裁定（§7-2） |

**实施成本**：产品代码约 90 行（含注释），集中在 4 个文件；测试新增 9 项探针可直接转为合同测试（A/B/C/D 各取正向断言），加 2 处断言更新；补丁重生成与 CI 一个工作日内可完成。**风险**：schema 3 再次改变库结构，但仍是增量列且旧代码可读写（D 组探针证明 C08 对 v3 库读写正常）；若所有者选择 D-3 数据级隔离，成本与回归面显著增加。

## 5. 尚未证实 / 未覆盖

- 真实 OneBot 协议端在「已接受但回执未达」时的实际行为、`get_friend_msg_history` 回查的可用性与隐私边界：需真实渠道（非 L0），本轮未验证，也未据此设计方案。
- 权威拒绝（协议端返回非 0 retcode 且非歧义）目前同样被记为 `outcome-unknown` 隔离；它更接近「确定未送达、可重试」，但各 retcode 语义需真实渠道核对，本轮未改。
- 记忆身份切换（`mainSessionId` 变化）会使待发反思在 `readReflectionShareBasis` 中查不到原行而按 `invalid` 退役——方向安全（不会把 A 身份的反思发给 B），但是否应视为「暂时不可用」保留，未做探针，列为观察。
- 待发行没有统一的新鲜期上限（冷却/日额导致的延迟发送在候选中已存在），本轮只记录，未扩展方案。
- VH08 探针 09/10 以「现状」为预期（崩溃后重发、`user_version=2`），若采纳方案需同步更新这两条探针的预期，其余 VH08 探针不受影响。

## 6. 测试计划（供修复 PR 使用）

1. 把本轮 9 项探针改为方案预期（去掉 `PATCHED` 分支），并入 `test/g3-reflection-basis.test.mjs` 或新建 `test/g3-residual-fix.test.mjs`；D 组保留 `R2P_BASELINE_DIR` 门控。
2. 新增负例：标记写失败时不发起 RPC；`dispatched_at>0` 的过期 `sending` 行永不被领取；`drainReflectionsForRollback` 不触碰普通分享与 `basis=''` 的历史行；重试后 `dispatched_at` 归零。
3. 回归：G3/Outbox 定向套件、S11 夹具（四时区）、`qq-task-outcome`/`qq-uncertain-outbox` 等相邻套件；`check-all` + 发行补丁覆盖 + AST；Windows CI 显式 `Asia/Shanghai`。
4. 独立复验须回到锁定原文 §5.4、S06、S16，并由非实施者重跑 D 组全链路回退探针。

## 7. 需要所有者裁定的语义

1. **崩溃后已提交的分享**：接受「转结果待确认、不自动重发、可能少发一条」（推荐，符合 §5.4），还是要求投入真实渠道验证 `get_friend_msg_history` 回查后再决定是否补发？
2. **反思分享的新鲜期**：未提交/冷却导致的延迟发送最长允许多久仍称「刚才」？到期退役是否不占额度？（设计未给数值；建议同一上海自然日或 ≤6 小时，仅作讨论起点。）
3. **协议端权威拒绝**：是否视为确定失败并退避重试，而非结果未知？
4. **回退程序**：是否把「停 v2 → 执行排空 → 启动 C08」登记为正式回退步骤并由主控写入 runbook；是否需要 D-3 数据级隔离而非依赖人工步骤。
5. **修复承载方式**：新候选 PR 叠加在 `aed4a98` 上（推荐，保留 VH08 对旧 SHA 的结论），还是在 #50 内更新 HEAD 并重新验收。

## 8. 证据清单

- 探针：`test/acceptance/r4-h08-g3-r2p-probes.test.mjs`（R2P-A1/A2、B1/B2、C1/C2/C3、D1/D2）
- 方案补丁（未应用）：`docs/testing/proposed-patches/G3-R2P-minimal-fix.proposed.patch`
- 脱敏日志：`docs/testing/evidence/r4-h08-g3-r2p/`（候选原样与方案副本的探针日志、全量离线日志各一份）
- 复现命令：`R2P_BASELINE_DIR=<C08 检出> TZ=Asia/Shanghai node --test test/acceptance/r4-h08-g3-r2p-probes.test.mjs`；全量：`TZ=Asia/Shanghai node --test test/*.test.mjs test/acceptance/*.test.mjs`

本会话未修改候选、C08、锁定设计、management/status；未合并、未部署、未真实外发。
