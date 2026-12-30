# R4-V08 独立验收报告：A04 已实施修复、G3 与两项 T12 候选补丁

> 任务卡：R4-V08（独立验收 R4-D08 / C08，验收者与实施者分离）
> 被测分支：`codex/t08-t12-local-fixes-20261230`，候选 HEAD `cc63507703268756d1e9bd59f92fba08698e53ba`（`git ls-remote` 已核对一致）
> 代码基线：`1372fdd8b900a9cf7529ecb71e2e894f82fa9854`
> 被验报告：`docs/T08_T12_FOLLOWUP_A04_G3_T12_20261230.md`（204 行）
> 验收分支：`codex/r4-v08-acceptance-20261230`（仅新增本报告；未修改产品代码、锁定设计、发行补丁或 `management/status`）
> 验收环境：Windows，本机 Node `v22.23.4`（候选自述为 Node `v24.22.3`，差异见 §7）
> 证据等级：**L0 离线**（真实 overlay 字节 + `mkdtemp` 临时目录 + 合成数据 + 显式契约桩）。未执行真实 Host / QQ / B站 / 真实模型（L1–L4 均未做），未进行合流、部署或 T07/T08 放行。

---

## 0. 结论摘要（逐补丁）

| 对象 | 形态 | 独立结论 | 一句话理由 |
|---|---|---|---|
| **A04 记忆误伤修复** | 已实施（overlay + `patches/dsh-dafeiyu-life-final-sync.patch`） | **接受（附边界说明）；改写+新证据组合的「复活」属设计边界，跨话题遗忘请走级联方案** | 原 `a`→`a+b` 误伤独立复现于基线、候选已消除；同文/标点/同 sourceKey/同候选集重放均拦截；但**大幅改写+新证据（甚至仅新增独立证据的新措辞）可重新形成已删事实的语义等价表述**——候选报告 §1.3 已明示该边界，验收未将其判为缺陷，但要求主控知悉此语义边界 |
| **G3 发送前依据复核候选补丁** | 候选补丁（`docs/testing/proposed-patches/G3-proactive-pre-send-basis.patch`，未入库） | **退回（不可按现状采纳，需返工后复验）** | RED→GREEN 主路径成立、退役不占额度成立；但独立发现 **3 项缺陷**：① 长文本（L>210）240 截断致 CAUTION 残片 → **有效分享被误退役且永久丢失**；② 记忆读取瞬时抛错 → 有效项被退役且 `outbox_seen` 阻断重新入队；③ 纯文本双侧精确比对无法区分同文本不同来源，且发送 await 期间删除的竞态未覆盖；另与既有 `test/qq-outbox-boundary.test.mjs` 依赖白名单冲突 |
| **T12-A OneBot 撤权后私密提示词隔离** | 候选补丁（`T12-onebot-admin-revoke-prompt.patch`，未入库） | **接受（建议纳入；需随采纳入重生成发行补丁并复跑门禁）** | 独立复验：撤权前主人私聊可见日记，撤权后 `resolveLifeOwnerId` 返回 `''`、私密日记与 `owner-private` 风格消失、注入段为空、谓词 false；重新授权恢复；`adminUsers` 为空/未定义时 fail-closed；其他管理员与群聊始终不可见 |
| **T12-B B站思考期切号发送前复核** | 候选补丁（`T12-bili-account-presend.patch`，未入库） | **退回（方向正确但覆盖不全，需补全后复验）** | 模型思考期间切号（tag 与/或 epoch）使普通文字回复被拦、正常路径不受影响成立；但独立发现 **3 个未覆盖面**：① `executeWrite` 写操作在新账号下照常执行（like 落在 B 账号）；② `considerSilence` 的 `beforeSend` 只查 tag 不查 epoch，纯代次变化仍发送；③ 多气泡回复中，`probeOwnerIncoming` await 期间发生切换时两个气泡均发出（检出时序在 `beforeSend` 入口一次） |

**未解决缺口（保持 RED，不计入任何补丁结论）**：`G-REJECT-FEEDBACK`（拒收话题仍推送）、`G-CROSS-CHANNEL`（同一记忆跨渠道重复）、`T12-REJECT`（被拒梗/表达全局持久化撤回闭环）。其**状态所有权评审意见**见 §6（仅意见，不选定架构、不实施）。

---

## 1. 签收与范围核对

| 核对项 | 结果 |
|---|---|
| 任务卡 | `origin/management/status` 的 `docs/current/management/PROJECT_PROGRESS.md` R4-V08 行：C08 `cc63507703268756d1e9bd59f92fba08698e53ba`，基线 `1372fdd8b900a9cf7529ecb71e2e894f82fa9854`，要求独立高能力验收（非 D08 开发者）：核验 A04 改写+无关新证据绕过/真正独立事实、G3 文本替代身份/读取失败/发送竞态、两项 T12 撤权/切号候选；原 5 RED 与临时补丁分别复验；输出各补丁采纳/退回/待决；**未应用补丁不认定修复，不合流** ✓ |
| 负责人/会话分离 | 本会话仅做独立验收，未修改被测分支任何文件；所有镜像（`base1372/`、`mirror-g3/`、`mirror-t12/`）为验收临时副本，不进入交付 ✓ |
| 候选 HEAD | 本地 checkout = `cc63507703268756d1e9bd59f92fba08698e53ba` = 远端 `refs/heads/codex/t08-t12-local-fixes-20261230` ✓ |
| 代码基线 | `1372fdd8b900a9cf7529ecb71e2e894f82fa9854` 独立 worktree 检出，用于 A04 与原 RED 的基线对照 ✓ |
| 工作区 | 验收开始前 `repo/` 除脚本运行生成物 `dependency-inventory.json` 外无未提交改动；该生成物已在结论前清理，不纳入提交 ✓ |
| 授权边界 | 未修改锁定设计（`verify-design-lock` 通过）、未改产品代码、未合并、未部署、未修改 `management/status`、未做真实外发 ✓ |

### 修改范围核对（`git diff --stat 1372fdd..cc63507`）

26 files changed, +2381 / −15。产品代码仅 **1 个文件、14 行改动**：

- `overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs`（A04 已实施修复）
- `patches/dsh-dafeiyu-life-final-sync.patch`（20 行同步重生成）
- 其余为测试/夹具（`test/*`、`test/fixtures/t08-t12-extended/*`、`test/helpers/chat-bridge-sandbox.mjs`）、报告与文档（`docs/*`）、3 个候选补丁（`docs/testing/proposed-patches/*.patch`）
- 未改动：`qq-owner-bridge.mjs`、`qq-proactive-outbox.mjs`、`owner-dm-agent.mjs`、`bridge.js`（候选补丁均未落入 overlay）；未改动记忆内核 `identity-memory-store.mjs`、存储表结构、权限模型、出队生产行为 ✓

### 发行补丁一致性

- `node scripts/verify-patch-apply.mjs --local-archives ...` exit 0：pinned Life 2.8.7 重放 **54/54** 文件、OneBot **36/36** 文件（LF 归一后逐字节一致）；`agreement`/`memory` 运行时探针通过；dependency-inventory 440 节点 / 1106 边 / unresolved 0。
- 3 个候选补丁对仓库 `git apply --check` 全部通过（G3 与 T12-B 指向 `overlay/dsh-dafeiyu-life`，T12-A 指向 `overlay/dsh-onebot-qq`）✓

---

## 2. A04 已实施修复

方法：以 `test/fixtures/prep-t08-t11/load-facade.mjs`（真实 overlay 字节 + 显式桩）驱动真实 `createLongTermMemory` 门面与真实 `conservative-memory-guard`，在**基线 1372** 与**候选 cc635** 上运行同一组独立脚本（`acceptance/a04-check.mjs`，不进仓库）。

### 2.1 原证据重叠误伤独立复现（基线）

场景 A1：`addReflectedMemories` 写入基于候选 `a` 的事实并删除，再写「同一候选 `a` + 独立新证据 `b`」且文本不同的新事实：

```text
[A1-overlap] 基线: first added=1 removed=true a+b distinct added=0 b-only added=1
[A1-overlap] 候选: first added=1 removed=true a+b distinct added=1 b-only added=1
```

- 基线：`a+b` 新事实被误拒（`added=0`），复现成立；`b`-only 在基线可写（说明误伤来源确实是 `a` 的交集判定）。
- 候选：`a+b` 新事实写入成功（`added=1`），误伤消除；活跃列表只含新事实，已删事实不在其中。

### 2.2 已删事实不得原样/改写后复活（候选）

`[A2-blocks]`（冻结候选上的 4 类变体，全部被拦截 `=0`）：

| 变体 | 结果 |
|---|---|
| 归一化文本完全相同（改标点/空白） | `punct=0` 拦截 ✓ |
| 同 `sourceKey` 槽位重放 | `sameKey=0` 拦截 ✓ |
| 同候选集（`a`）不同措辞 | `sameSetRewrite=0` 拦截 ✓ |
| 原文原样重推 | `exact=0` 拦截 ✓ |
| 无关合法新事实（独立证据） | `unrelatedLegal=1` 正常写入 ✓ |

受控复核：候选的拦截条件为 `normalized(m.text)===normalized(text)`、`source==='life-reflection' && sourceKey 相同`、`source==='life-reflection' && sameCandidateSet(m.evidenceKeys, candidateIds)` 三选一，且仅在候选证据集**完全相同且非空**时拦截；共享部分证据不再拦截。

### 2.3 关键反例：改写已删事实 + 附加无关新证据（独立构造）

先写入并删除「主人周末喜欢喝乌龙茶。」，随后分别提交：

- `a+b`（沿用原候选 `a` + 无关新证据 `b`，文本改写为「主人每逢周末更偏爱乌龙茶。」）
- 仅 `b`（仅用新证据，文本改写为「主人周末最爱喝的是乌龙茶。」）

```text
[A3-rewrite] 基线候选对照: 基线 addedWithA+B=0 addedWithBOnly=1
[A3-rewrite] 候选 cc635:  addedWithA+B=1 addedWithBOnly=1
  active = ["主人每逢周末更偏爱乌龙茶。…","主人周末最爱喝的是乌龙茶。…"]
```

**判定**：独立构造的反例成立——候选下**改写后的已删事实在附加新证据（或仅凭新证据）后可以重新进入活跃记忆**。原样、标点级改写、同候选集换词均被拦截，但「语义改写 + 证据集不再完全相同」不被拦截。

**与候选报告对照**：报告 §1.3 末段明确声明了该取舍（«若模型把已删事实大幅改写并补充新证据，程序不会凭语义猜测去封禁——那属于基于新证据的新复合反思；若要禁止整段话题复活，应走级联来源遗忘而非单条删除»）。验收组核对锁定 02 §3.3 的语义为「删除单条派生事实 ≠ 级联删除整段来源证据」，且该反例不是「无条件复活已删文本」而是「有新证据支撑的新表述」，**故不据此退回 A04**；但需如实登记：**单条删除的语义边界是「文本/来源槽位/同证据集」级别，不保证语义级不可复活**；若产品要求「整段话题遗忘」，必须由级联遗忘路径承接（§2.4），不能依赖 A04。

### 2.4 单条事实删除 vs 来源证据级联遗忘

```text
[A4-cascade] addA=1 addB=1 remove=true
  forgetEpisodesCalls=[["e-aaaaaaaaaaaaaaaaaa"]]  episodeStates=e-aaaa…:forgotten, e-bbbb…:clear
  fromB=1  oldTextAgain=0
```

- 绑定 `conservative-memory-guard` 网关后调用门面 `remove`：守门层级联触发 `forgetEpisodes(['e-aaaa…'])`，仅命中该来源证据；另一来源 `e-bbbb…` 保持 `clear`，其独立新事实 `fromB=1` 仍可形成——符合「只忘该段来源、不误伤无关来源」。
- 级联后已删全文原样重推 `oldTextAgain=0` ✓。
- 层级区分成立：**单条删除**写墓碑账本不改来源候选池；**级联遗忘**由守门层在来源/反思入口标记 `source-forgotten`，不再产生候选。

### 2.5 A04 结论

**接受**（已实施修复随候选分支提交、发行补丁一致）。附两条边界说明供主控/文档记录：
1. 语义级改写 + 新证据可重新形成表述（§2.3），属报告已声明的设计边界；如需要「整段话题遗忘」须由级联遗忘负责，建议在用户文案/设计说明中明确。
2. `normalized()` 对空白与标点的归一范围有限（未做全角/同义/繁简归一），属原样复活防护的已知强度边界，不是本轮新增回归。

---

## 3. G3 候选补丁（`G3-proactive-pre-send-basis.patch`）

### 3.1 未打补丁：原 RED 与 GREEN 对照

在候选分支未打补丁的生产 overlay 上独立运行 `test/repro/g3-queued-forgotten-basis.repro.mjs` 与自写脚本：

- `node --test test/repro/*.repro.mjs`：8 子测试 **3 PASS / 5 RED**（与报告一致）；G3 RED = 「依据记忆删除后 `flush` 仍发出分享」，GREEN 对照 = 「依据仍有效时正常发出」通过。
- 独立脚本未打补丁：`[unpatched-forget] flush={"ok":true,"sent":1,"pending":0} sentCount=2` → **遗忘后仍发送，RED 成立**。

### 3.2 临时镜像打补丁复验（RED→GREEN 主路径）

在临时 overlay 镜像上 `git apply --check` + `git apply` 候选补丁后：

```text
[patched-keep]  flush={"ok":true,"sent":1,"pending":0} sentCount=2  basis 有效 → 正常发出 ✓
[patched-forget] flush={"ok":true,"sent":0,"skipped":"basis-no-longer-valid","pending":0} sentCount=1  ✅ RED→GREEN
```

`verify-g3-candidate.mjs` 独立复跑 exit 0（未改生产 RED 确认 → 补丁应用 → RED→GREEN → 既有 GREEN 回归）✓。

### 3.3 有效分享是否被永久错误丢弃 —— **发现 2 项严重缺陷**

**(a) 长文本 240 截断致有效依据被误退役（误伤有效分享）**

`notifyLifeReflection` 对已带 CAUTION 后缀（30 字符）的文本做 `clean(item?.text, 240)` 截断。当原始反思文本长度 `L` 使 `L + 30 > 240`（即 `L > 210`）时，CAUTION 后缀被截成残片；补丁的 `undecorated()` 只剥离完整常量后缀，残片留在正文中导致双侧比对不等 → 被判定 `basis-no-longer-valid` 并 `completeOutbox` 退役：

```text
[patched-long] textLen=225 rowTextLen=255 rowEndsCaution=true notifyCleanLen=240
[patched-long] flush={"ok":true,"sent":0,"skipped":"basis-no-longer-valid","pending":0}
              activeStillHasRow=true   # 依据记忆仍活跃，却因截断残片被判失效
```

**活跃记忆确实存在**（`activeStillHasRow=true`），分享却因文本截断被永久退役（`completeOutbox` 删行并写 `outbox_seen`），**不发送且不可重排**。短文本（如 56 字符）不触发。

**(b) 记忆读取瞬时异常 → 有效项被退役且 `outbox_seen` 阻断重排（永久丢失）**

补丁在 `isStillValid` 抛错时 fail-closed 退役队列项：

```text
[patched-readerror] added=1
  flush1={"ok":true,"sent":0,"skipped":"basis-no-longer-valid","pending":0}
  outboxSeen=2  requeue={"ok":true}  statusPending=0  flush2={"ok":true,"sent":0,"pending":0}
  activeRowStill=true
```

读取记忆抛错被等同于「依据已失效」，队列项写入 `outbox_seen`；随后记忆恢复、同一内容再次 `notifyLifeReflection`（`requeue.ok=true`）也因 `dedupeKey='reflection:'+digest(text,12)` 命中 `outbox_seen` 而 `statusPending=0`，**有效分享永久丢失且无法重排**。`fail-closed` 在「隐私边界的读」是正确方向，但在「已确认存在且待发的本地队列」场景把瞬时 IO 错误等价于业务失效，未区分「可重试错误」与「确定失效」。

### 3.4 文本匹配是否足以证明队列项真实依据 —— **不足**

独立审查补丁（`qq-owner-bridge.mjs` 新增 `isStillValid`）与存储结构：

1. **同文本不同来源不可区分**：比对只按「去装饰后的文本 ∈ `activeMemories()` 中 `source==='life-reflection'` 行」判定。若主人另有一条手工记忆（`addManual`）或另一条不同 `sourceKey` 的反思恰好同文本，删掉原反思行后仍会因另一行存在而发送；反之，比对只看文本不校验队列项来源槽位/记忆行 ID。
   - 实测 `[patched-same-text-manual]`：删 reflection 行后 `addManual` 同文本，`activeManual=true`，但补丁过滤 `source==='life-reflection'` → `skipped=basis-no-longer-valid`。该路径结果「跳过」本身符合「原反思事实已删」的法理，但实现依据的是**文本巧合**而非身份键，属于偶然正确、结构不成立；若手工记忆文本只差标点/截断残片，结论又会翻转。
2. **截断失真**：队列项文本经 `clean(…, 240)` 截断，超长时与库内原文双侧不等（见 §3.3a）；反向地，若库内原行本身被截断或经 `consolidate` 改写，精确比对同样失真。
3. **对装饰常量的硬编码依赖**：`undecorated()` 以 `CAUTION` 精确字符串剥离后缀；任何对 CAUTION 文案的修改（含标点/全半角）都会导致全体误退役，且该耦合未做版本/标签校验。
4. **缺证据身份**：队列项无 `memoryId`/`sourceKey`/证据集摘要或「依据哈希」，仅保存展示文本，任何基于文本的复核都只是启发式；**结论：文本匹配不足以证明「队列项真实依据」**，至多可作为降级兜底，正式设计应让队列项携带稳定的依据标识（由架构评审决定由谁发放、何时失效）。

### 3.5 读取异常、发送前遗忘与异步并发竞态

| 场景 | 独立实测 | 判定 |
|---|---|---|
| 读取抛错 | 见 §3.3b：退役 + `outbox_seen` 阻断 → 永久丢失 | ❌ 缺陷 |
| 发送前遗忘（同步窗口） | `flush` 在 `send` 前同步复核，`forget-basis` 成功跳过、`sent=0` | ✓ 覆盖 |
| 发送 await 期间删除 | `[patched-async-race] activeAfterDelete=false flush={"ok":true,"sent":1} deliveredAfterDelete=true` | ❌ 未覆盖：`isStillValid` 在 `send()` 前执行，一旦进入发送 await，期间删除只会留下已交付消息（`sent=1`）。该窗口属不可避免的分布时序，但补丁未提供发送后记录/补偿或「先删后发」审计标记 |
| 多通道并发 flush | 代码 `flushing` 互斥位保持，claim 后单线程推进；未发现重复发送 | ✓（既有机制，未退化） |

### 3.6 失效退役是否消耗发送额度与冷却预算

独立直接只读 `node:sqlite` meta 与运行序列：

```text
[patched-quota] prime: lastSentAt=1798596000000 dayCount=1
  flush1(失效项)=sent:0 skipped=basis-no-longer-valid pending:1
  metaMid: lastSentAt=1798596000000 dayCount=1   # 未变 ✓
  flush2Immediate=ok:false reason:"retry-wait"    # 因 lastAttemptAt(claim) 写入了 60s 重试等待
  flush3After61s=sent:1 metaAfter lastSentAt=1798597921000 dayCount=2
```

**结论**：退役**不消耗**日额度、不改 `lastSentAt` ✓；但**claim 写入的 `outbox.lastAttemptAt` 仍会让下一条有效项立即再 `flush` 时撞 `retry-wait`（约 60s）**——这是既有 retry 机制与 `claim` 时序的结果，未消耗额度，但成交付延迟；报告与既有描述只强调「不占额度」，未提及该延迟副作用，记为观察项（非阻塞）。

### 3.7 与既有测试/边界的冲突

在临时镜像应用补丁后运行全量测试：**435/436**，唯一失败：

```text
test/qq-outbox-boundary.test.mjs
assert.deepEqual(Reflect.ownKeys(deps).sort(), [
  'classify','clean','digest','getConfig','isClosed','now','resolveSender','stats','store','warn'
])
```

补丁向 `createProactiveOutbox` 的 `deps` 新增 `isStillValid`，破坏了该测试的**精确白名单**断言。采纳补丁必须同步更新该白名单测试并说明理由；按「禁止改门禁绕过依赖边界」的原则，验收方不以「改一下测试」作为默认处理，交主控判断白名单是否接受新增依赖（若认为是合理的依赖面扩展，应由实施方更新并附说明）。

### 3.8 G3 结论

**退回**（候选补丁不得按现状入库）。理由：虽主路径 RED→GREEN 成立且「退役不占额度」成立，但存在**有效分享被永久误退役（截断 / 读取异常两路径）**、**依赖展示文本而非依据身份**、**发送 await 窗口未覆盖**，并冲击既有 outbox 依赖白名单测试。建议返工方向（仅意见，不实施）：队列项携带稳定依据标识（如 `sourceKey`/记忆行 ID/证据集哈希）而非依赖展示文本；区分可重试读错误与确定失效（读失败保持 pending 可重试，不 `completeOutbox`）；截断前基于未截断原文生成依据摘要；明确发送后删除的审计/语义。返工后需重新走 RED→GREEN 与全量门禁。

---

## 4. T12-A：OneBot 管理员撤权后的私密提示词隔离

### 4.1 未打补丁 RED / 对照

- `test/repro/t12-owner-admin-revoke.repro.mjs` 未打补丁：把 `lifeOwnerQQ` 移出 `policy.adminUsers` 后，`resolveLifeOwnerId` 已返回 `''`，但 `_isOwnerLifePrivateChat` 仍为 true，提示词段仍注入主人私聊日记与 `owner-private` 风格 → RED 成立。
- 对照：授权仍在时主人可见、其他管理员/群不可见（GREEN）。

### 4.2 临时镜像复验（打补丁后）

`acceptance/t12-check.mjs mirror-t12`（真实 `bridge.js` 字节 + 真实 `installChannelScope` + 真实 `lifeVoiceContext`）：

```text
[T12-A] ownerBeforeHasDiary=true otherAdminHasDiary=false groupHasDiary=false
        revokeResolve="" afterRevokeHasDiary=false afterRevokeHasStyle=false
        lifePromptAfter="" predicateAfter=false regrantRestored=true
        emptyAdminsHasDiary=false undefinedAdminsHasDiary=false
```

- 撤权后：日记与 `owner-private` 风格均不再注入（`afterRevokeHasStyle=false`），`_lifePromptContext` 为空，`_isOwnerLifePrivateChat` 返回 false；其他管理员与群聊始终不可见 ✓
- 重新加回后恢复（`regrantRestored=true`）✓；`adminUsers` 为空或 `undefined` 时 fail-closed（`emptyAdminsHasDiary=false`、`undefinedAdminsHasDiary=false`）✓
- 打补丁镜像运行 `verify-t12-candidates.mjs`：RED→GREEN（`pass=3 fail=0`），既有 T12 GREEN 回归 8/8 ✓
- 打补丁镜像全量测试 436/436，无回归 ✓

### 4.3 观察项（不阻塞）

- 测试中通过运行期改写 `policy.adminUsers` 数组内容模拟撤权；生产中 `apply()` 生成 policy 后是否同样持有可变引用、或需经配置重载，属于既有权限模型实现细节，本次未改动。若实际撤权路径仅是「编辑 policy 对象」，该修复直接生效；若走「重建 policy + 重载」，`_isOwnerLifePrivateChat` 每次调用读取 `this.deps.policy` 的当前值，也应跟随最新策略（已由 `resolveLifeOwnerId` 读 `this.deps.policy?.adminUsers` 实现）。建议主控在合入前确认 `policy` 的更新路径。
- `resolveLifeOwnerId` 与 `isConfiguredLifeOwnerChat` 的双重条件为「配置 owner 仍在管理员列表」才生成私密上下文，语义与 `canCommit`/`_ownerAgreementBinding` 对齐，无新增能力外溢。

### 4.4 T12-A 结论

**接受**（建议纳入；纳入时需重生成 `patches/dsh-onebot-qq-final-sync.patch` 并重跑 `verify-patch-apply` / `check-all` 全部发行门禁）。

---

## 5. T12-B：B站模型思考期切号（`T12-bili-account-presend.patch`）

### 5.1 未打补丁 RED / 对照

- `t12-bili-account-switch-inflight.repro.mjs` 未打补丁：模型思考期间 `accountTag` 从 A 切 B、`accountEpoch` 1→2，普通文字回复仍发出 1 条 → RED；同账号同代次对照正常发出 1 条（GREEN）。

### 5.2 临时镜像复验（打补丁后）

脚本驱动真实 `owner-dm-agent.mjs` 字节（`deliverMessageBurst` 桩允许成功回复）：

```text
[T12-B] model-tag+epoch sent=[]
[T12-B] model-tag-only  sent=[]
[T12-B] model-epoch-only sent=[]
[T12-B] normal sent=[{tag:"a1b2c3d4e5f60718",epoch:1}]
[T12-B] multi-model-switch sentCount=0 sent=[]
```

- 模型回合内 tag 与/或 epoch 任一变化：普通文字回复均被拦（`sent=[]`）；正常路径仍发送 1 条，不破坏主人必要回复能力；多气泡场景模型期整体切换 `sentCount=0` ✓
- 打补丁镜像全量测试 436/436，无回归 ✓

### 5.3 独立发现的未覆盖面（3 项）

**(1) `executeWrite` 写操作未复核账号/代次 — 在切号后的新账号下照常执行**

模型思考期间切号（epoch 2）后请求执行 like：

```text
[T12-B] write-after-switch writes=[{"type":"like","bvid":"BV1000000001","tag":"b1b2c3d4e5f60718","epoch":2}] sent=[]
```

补丁只在 `beforeSend` 注入检查，`executeWrite` / `send` 等工具调用仍以新账号身份落到真实 B站操作（点赞等副作用）；`index.js` 的 `runOwnerDmAction` 复核的是 `masterEnabled`/`dmWatch`/`ownerDmActionsEnabled`/`actorUid===dmOwnerUid`，不含 `accountTag`/`accountEpoch`。**这属于同一安全边界（代次失配）的旁路**，应覆盖所有对外副作用（写操作、发送、后续工具链）而不只是文字回复。

**(2) 相邻路径 `considerSilence` 不查代次 — 纯 epoch 变化仍发送**

```text
[T12-B] considerSilence-epoch-only res={ok:true,chosen:"reply",confirmed:1,status:"confirmed"}
        sent=[{tag:"a1b2c3d4e5f60718",epoch:2,"text":"还在忙吗？"}]
```

`considerSilence` 的 `beforeSend` 只判 `getAccountTag()!==scope`，**不比较 `revisitTurnEpoch`**。当仅发生代次变化（同 tag 重登/重绑产生新 epoch）时，沉默主动续聊仍在新代次下发出。属补丁未覆盖的对称缺口。

**(3) 异步竞态：`probeOwnerIncoming` await 期间切换账号 → 两条气泡都发出（首条旧账号、次条新账号）**

```text
[T12-B] async-probe-switch probeCalls=1
  sent=[{text:"第一条。",tag:"a1b2c3d4e5f60718",epoch:1},
        {text:"第二条。",tag:"b1b2c3d4e5f60718",epoch:2}]
```

补丁的复核位于 `beforeSend` 入口同步执行；但 `beforeSend` 内部还会 `await probeOwnerIncoming`（IO）。若切换发生在该 await 期间，检查落在 await 之前，放行后逐条气泡发送、期间账号已经变为 B（第二条以 B 发出）。**这不是补丁逻辑错误，而是检查点放置位置不足以覆盖异步窗口**；要覆盖需在 await 之后、实际发送调用前再复核（或把复核下沉到发送器调用处）。

### 5.4 T12-B 结论

**退回**（方向与最小路径正确，但覆盖不全，按现状采纳会留下可被利用/可触发的旁路）。需补全：`executeWrite` 及所有对外写/发动作的代次 guard；`considerSilence` 路径的 epoch 复核；`probeOwnerIncoming` 等 await 后的二次复核（TOCTOU 对称处理，可复用 `reflectionEvidence` 已有的「计算前后二次核对」模式）。补全后重新走 RED→GREEN 与全量测试。

---

## 6. 未解决缺口与状态所有权评审意见（不选定架构、不实施）

以下 3 个缺口在候选上保持 **RED**，不属任何候选补丁范围，也不得被本轮任何 GREEN 覆盖：

| 缺口 | 现状 RED | 独立复核 |
|---|---|---|
| `G-REJECT-FEEDBACK` | 主人明确拒收某话题后，同话题主动分享仍在出队时发出；对照「拒收分享不抹除已有兴趣/生活记忆」GREEN | `t10-share-reject-feedback.repro.mjs` 运行 `not ok 4`；对照 `ok 5` |
| `G-CROSS-CHANNEL` | 同一旧记忆在同一时段经 `emotion-recall`（主会话/私信）与 QQ 主动分享各发一次 | `t10-cross-channel-duplicate.repro.mjs` 运行 `not ok 3` |
| `T12-REJECT` | 被拒梗/表达全局持久化撤回闭环（`T12` 拒绝态仅会话/局部，跨会话不生效） | 候选报告 §6 保留；本次未发现新证据推翻 |

### 评审意见（供主控与架构决策，不在本次选定方案）

1. **账本所有者必须唯一，且写入者为「确认送达之后」**：拒收与近期已发是**跨插件事实**（Life 意愿层、QQ outbox、`emotion-recall` 三条发送路径都需要读），必须由单一所有者持有，否则出现「A 记了 B 不知道」的漏判。无论最终选 Life 意愿层持有还是独立 `shared` 状态文件持有，都应满足：**读接口只读、只返回布尔判定（`isTopicAllowed({topicHash, memoryHash})` 语义），不把聊天原文/记忆正文扩散到状态库**；发送方仅在发送器返回 `ok===true` 后记账，失败不记已发；拒收账本只约束外发推荐，**不删除兴趣/事实记忆**（对应 S10 对照）。
2. **键必须是哈希而非原文**：跨渠道去重键建议基于话题/记忆稳定标识（如记忆 ID/`sourceKey` 的哈希 + 渠道 + 时间窗）而非展示文本——本轮 G3 的教训（§3.4）说明展示文本会被截断/装饰/改写，作为身份键是脆弱且不充分的。
3. **不要用「全局删除记忆」实现拒收**：与 S07/S10 的「删除单条派生 ≠ 级联删除来源」「拒收分享 ≠ 抹除兴趣」冲突。拒收是**外发约束**，与记忆删除正交，必须在语义上分开账本与接口。
4. **状态所有权待决项**（明确列出，供架构评审）：① 跨渠道去重账本由 Life 意愿层持有还是独立 `shared` 状态持有；② 拒绝/已发记录的 TTL、跨重启持久化介质（SQLite/JSON）与多进程并发写序列化；③ `emotion-recall` 默认 `paused:true` 的装配态下该账本的生效范围；④ 拒绝记录在多账号（B站/QQ）间是全局还是按渠道隔离。以上均需主控/架构决策，本验收不代为选定，也未实施任何重构。
5. **接口建议（非本次实施）**：先落地只读判定回调签名与单所有者账本的最小契约，再以独立 RED 反例（现有 2 个 `.repro.mjs` 保持 RED 作为验收锚点）驱动实现；避免在本轮把「接口建议」写成既成事实。

---

## 7. 证据汇总与复跑记录

本机环境：Windows，Node **v22.23.4**（候选报告为 Node v24.22.3；本机 `node:sqlite` 为实验特性，输出格式为 `ℹ/#` 略有差异，`verify-t12-candidates.mjs` 的 summary 正则只匹配 Node 24 的 `ℹ pass` 前缀，导致打印 `pass=? fail=?`，但退出码 0、断言实际通过，属脚本打印兼容问题非功能差异）。

| 命令 | 结果 |
|---|---|
| `node --test test/t08-memory-delete-fix.test.mjs test/g3-proactive-presend.test.mjs test/t12-identity-entry-isolation.test.mjs test/t12-scope-isolation.test.mjs test/s07-s11-s14-missing-counterexamples.test.mjs ...`（10 个专项文件） | **61/61 PASS** |
| `node scripts/check-all.mjs`（语法、patch-coverage、privacy-scan、design-lock、全部测试） | **通过**，69 个测试文件 **436/436 PASS** |
| `node scripts/verify-patch-apply.mjs --local-archives ...` | exit 0；Life 54/54、OneBot 36/36 逐字节（LF 归一）一致；运行时探针通过；inventory 440 节点/1106 边/unresolved 0 |
| `node scripts/verify-design-lock.mjs` | 通过（锁定设计未改动） |
| `node scripts/verify-patch-coverage.mjs` | 通过 |
| `node scripts/privacy-scan.mjs` | 通过 |
| `node --test test/repro/*.repro.mjs` | 8 子测试：**3 PASS（对照）/ 5 RED**（G3 遗忘出队、G-CROSS-CHANNEL、G-REJECT-FEEDBACK、T12 切号、T12 撤权），与候选报告一致 |
| `node test/repro/verify-g3-candidate.mjs` | exit 0（未改生产 RED → 补丁 → RED→GREEN → 回归） |
| `node test/repro/verify-t12-candidates.mjs` | exit 0；打补丁 `pass=3 fail=0`、既有 T12 GREEN 回归 8/8 |
| 自写 `acceptance/a04-check.mjs`（基线 vs 候选） | §2 数据 |
| 自写 `acceptance/g3-check.mjs`（unpatched / patched 镜像） | §3 数据；补齐长文本/读取异常/同文本/竞态/额度 6 组独立场景 |
| 自写 `acceptance/t12-check.mjs`（mirror-t12） | §4/§5 数据；补齐撤权矩阵与异步切号 7 组场景 |
| 补丁 `git apply --check`（3 个） | 全部通过 |
| G3 补丁镜像全量 `node --test test/*.test.mjs` | **435/436**，唯一失败 `test/qq-outbox-boundary.test.mjs`（依赖白名单不含 `isStillValid`，§3.7） |
| T12 补丁镜像全量 | **436/436**，无回归 |
| `XIAOMAN_AST_AUDIT=1` | **未执行**：`scripts/ast-audit/node_modules` 不存在（需本地 `npm install`），属环境未就绪，未以「AST 审计通过」外推 |

> 注：上述均为 L0 离线验证；未在真实 Host/QQ/B站/模型上复现，不得据此宣称 L1–L4 能力或真实环境通过。自写验收脚本位于工作区 `acceptance/`（未提交进候选或验收分支，以免被误认为产品测试资产）；本报告已完整载明其方法与关键输出。

---

## 8. 交付分类（明确区分）

| 类别 | 内容 | 状态 |
|---|---|---|
| **已实施修复**（入候选 overlay 与发行补丁） | A04 `long-term-memory.mjs`（14 行）+ `patches/dsh-dafeiyu-life-final-sync.patch` | 独立验收**接受**（附 §2.5 边界说明） |
| **候选补丁**（仅 `docs/testing/proposed-patches/`，未入库、未认定修复） | G3 `G3-proactive-pre-send-basis.patch` → **退回**；T12A `T12-onebot-admin-revoke-prompt.patch` → **接受（建议纳入）**；T12B `T12-bili-account-presend.patch` → **退回（需补全）** | 均未落入 overlay；采纳须由主控决策后由实施方重生成发行补丁与门禁 |
| **测试准备** | `test/t08-memory-delete-fix.test.mjs`、`g3-proactive-presend.test.mjs`(7)、`t12-identity-entry-isolation.test.mjs`(7)、`t12-scope-isolation.test.mjs`、`s07-s11-s14-missing-counterexamples.test.mjs`(13)、`test/fixtures/t08-t12-extended/*`、`test/helpers/chat-bridge-sandbox.mjs`、5 个 `.repro.mjs`（3 对照 + 5 RED）、`verify-g3-candidate.mjs`、`verify-t12-candidates.mjs` | 独立复跑一致；RED 反例保持 RED、GREEN 对照保持 GREEN |
| **未解决缺陷**（RED，保留） | G3 遗忘后出队（**候选补丁存在但退回**）；G-REJECT-FEEDBACK；G-CROSS-CHANNEL；T12 切号（候选补丁存在但覆盖不全）；T12 撤权（候选补丁可用）；T12-REJECT 全局撤回闭环 | 见 §6 评审意见 |
| **本轮未执行/未验证** | 真实 Host/QQ/B站/模型（L1–L4）；`XIAOMAN_AST_AUDIT=1`；跨天长时观察；合流/部署/PR 合并；T07/T08 整体放行 | 明确保留，不外推 |

---

## 9. 交接与后续（给主控）

1. **不合流、不放行**：本报告不构成 T08/T12 整体通过，不构成 T07 放行；`management/status` 由主控维护，本验收未改动。
2. **可纳入的增量**：A04（已实施，验收接受，独立使用需知 §2.3 语义边界）；T12-A 候选补丁（验收接受，建议由实施方纳入并重生成 OneBot 发行补丁、复跑门禁）。
3. **需退回返工的增量**：G3 候选补丁（有效分享误退役 + 文本依据不足 + 白名单冲突，须按 §3.8 方向返工）；T12-B 候选补丁（写操作/`considerSilence` epoch/await 竞态 3 处未覆盖，须按 §5.4 补全）。
4. **架构待决**：拒收与跨渠道去重的账本所有权与存储位置（§6 四点待决），本轮只交评审意见，未选定、未重构；两个 RED 反例 `t10-share-reject-feedback.repro.mjs`、`t10-cross-channel-duplicate.repro.mjs` 保持为后续实现验收锚点。
5. **复现入口**：候选分支 `codex/t08-t12-local-fixes-20261230` @ `cc63507703268756d1e9bd59f92fba08698e53ba`；基线 `1372fdd8b900a9cf7529ecb71e2e894f82fa9854`；本报告位于独立验收分支 `codex/r4-v08-acceptance-20261230`（仅新增本文件）。
