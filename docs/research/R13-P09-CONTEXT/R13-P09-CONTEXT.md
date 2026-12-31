# R13-P09-CONTEXT｜QQ 群聊上下文优化准备报告

- 任务编号：`R13-P09-CONTEXT`（会话名称：`R13-P09-CONTEXT｜QQ群聊上下文优化准备`）
- 日期：2026-12-31
- 交付分支：`codex/r13-p09-context-20261231`（基于 `origin/main` `4a5143fd6176dbcc0b86119107a9f566186d3b60`）
- 范围：**仅隔离夹具/探针 + 局部适配提案与报告**。未修改产品代码、未合入任何 patch、未开发完整 T09/T12、未接真实 QQ、未启动模型调用、未联网（探针内 `globalThis.fetch` 守卫计数 0，模型调用 0）。
- 固定参考对象：PR #54 `04912042fe1a2b79d5c2881859bbeaef72d54058`（主口径）、C08 `cc63507703268756d1e9bd59f92fba08698e53ba`（只读对照）、R11-P09-DIALOGUE 报告 PR #67 `32914a2c6d062428f47153a3f45bd0bb84e925a6`。
- 规范依据：`docs/current/management/开发须知.md` §5.1（56–62 行）、§4（48–51 行，证据分范围）；状态板 `management/status` `752b316c607f3b855d8051158676da3173c6141e` 的 R13 调度/任务卡；`SECURITY.md`（群聊不读主人私密、其他群、更早历史；测试只用合成数据，无真实 QQ 号/私聊原文）。
- 证据与脚本：
  - 探针/夹具：`fixtures/r13-p09-context-probe.mjs`（19 项断言，真实 PR #54 模块字节）
  - 参考适配模块：`fixtures/round-window-proposal.mjs`（轮窗口 + 去重纯函数，仅供夹具对比）
  - 提案验证：`fixtures/r13-p09-proposal-check.mjs`（在 `wt-54-patched` 隔离副本上 4 项 PASS）
  - 证据：`evidence/r13-p09-results.json`、`evidence/source-integrity.json`、`evidence/run-output.txt`、`evidence/proposal-check-output.txt`、`evidence/samples/*.txt`
  - 局部 patch 提案：`patches/r13-p09-local-proposal.patch`、`patches/README.md`

---

## 1. 结论摘要

**有问题的不是一条路径，而是两条路径的组合：QQ 侧按“消息条数”回溯、Life 侧按“固定行数”注入，两边都没有按“20 轮”统一计数，且同一个触发回合同时进入 user 消息前缀与 system prompt。**

| 编号 | 发现 | 证据 | 判定 |
|---|---|---|---|
| F1 | QQ 侧 `group-topic` 主限制是 `maxMessages=40`，没有“轮”概念：22 轮纯群友闲聊会把 22 轮全部放进上下文（出现第 21 轮之前的 old canary） | S2b：`count=22 / roundCount=22`，`CANARY-CHAT-R01` 仍在 | 复现“超过 20 轮” |
| F2 | `maxMessages=40` 在连发/多气泡时**严重欠包含**：每轮 3 条群友+2 条小满=5 条时，40 条只覆盖 8 轮（第 13–20 轮或 14–21 轮），丢掉 12 轮必要语义上下文；引用/话题切换场景 21 轮（50 条）只从第 4 轮中间切入（18 轮，且首轮被切碎） | S2a、S3（`boundary='max-messages'`） | 现有 40 条不是 20 轮 |
| F3 | 同一个触发回合被**重复注入**：QQ 侧把 `[群聊话题回溯]` 整块放在 user 消息前面，同时 Life 侧把同一批轮次的 `group_journal` 行放在 system prompt 末尾 | S5 干净基线：Life `groupContext` 6 行与 QQ 回溯块 6/6 重复，去重后 0 行 | 证实重复注入 |
| F4 | **实际 Life 生命周期会把 `final` 整段写进 `group_journal`**：第 2 轮起 `user_text` 以 `[群聊话题回溯]` 抬头开头；360 字截断把当前真正提问切掉；`groupContext` 只取前 100 字，最终 system prompt 里出现“群友：[群聊话题回溯] 现在有人在群里找你…”的题头行，且已经物理删除的旧轮内容仍被后续行的回溯前缀夹带保留 | S1b、S2a、S3、S5 实际生命周期；`evidence/samples/s1-21rounds-life-block.txt` | 实际路径的额外严重缺陷（现有 S09 单测直接调 `recordGroupTurn` 传干净文本，未覆盖真实生命周期） |
| F5 | “20 轮”的机械口径没有定义：锁定原文只写“最近 20 轮”，什么算一轮、连发/小满多气泡/引用/空档/静默是否成轮均无规定；当前实现也没有 `maxRounds` 配置项 | 设计 01/02/04 原文；`group-topic.js` 19–26、100–149 行 | 按任务要求上报主控裁定，本报告不修改产品要求 |
| F6 | 跨群、私聊、群聊隔离在当前隔离夹具中**通过**（无串群/串私聊）；QQ 侧与 Life 侧都按 chatId/群号隔离，owner 私聊单独存 owner journal | S4：A/B 群 canary、owner 私聊 canary、非 owner 私聊、SQLite 分组计数均符合预期 | 保持的既有行为 |
| F7 | 引用触发实际可用：不加 `@`、只引用小满消息也能通过 `get_msg` 作者校验触发本轮，`final` 带 `[引用 小满：…]` 展开；但引用轮写入 Life journal 的脏数据同样触发 F4 | S3 第 9 轮 dispatch；`evidence/samples/s3-quote-topic-switch-round9-final.txt` | 引用本身无需改造，记录需清理 |

**最小适配方向（提案，未合入）**：复用现有 `GroupTopicBuffer` / `formatTopicBlock` / `group_journal` / 同进程 Symbol 通道，仅做三处局部改动——(M1) `group-topic.js` 增加“轮窗口”主限制（保留 gap/maxAge/maxChars/capacity 安全边界，候选口径 A 待主控裁定）；(M2) QQ 侧把当前群回溯块传给 Life 的 `groupContext` 做重复行过滤（`excludeBlock` 为空时保留 Life 重启兜底）；(M3) 群聊 journal 记录前剥离回溯块与群前缀（保留真正问题与引用）。不新增模型调用、不改存储 schema、不改权限/人格、不引入新对话框架。

---

## 2. 固定参考与源码完整性

### 2.1 固定对象核对

| 对象 | Commit | 用途 | 核对结果 |
|---|---|---|---|
| PR #54 | `04912042fe1a2b79d5c2881859bbeaef72d54058` | 主被测基线 | 7 个关键文件 git blob 全匹配；探针断言 PASS |
| C08 候选 | `cc63507703268756d1e9bd59f92fba08698e53ba` | 只读对照 | 6 个上下文路径文件与 #54 逐字节一致；仅 `bridge.js` 不同（2 个非上下文 hunk：`resolveLifeOwnerId` import 与 `_isOwnerLifePrivateChat` 撤权校验，diff 已单独核对，不影响本报告两条路径） |
| R11-P09-DIALOGUE PR #67 | `32914a2c6d062428f47153a3f45bd0bb84e925a6` | 前序选型报告 | 复用其 G1 线索与 §9 待裁定问题；本报告补真实生命周期复现与最小 patch |

关键文件 git blob（#54，`evidence/source-integrity.json` 同时记录完整 SHA256）：

| 文件 | git blob SHA-1 | bytes | SHA256（前 12） |
|---|---|---|---|
| `overlay/dsh-onebot-qq/lib/group-topic.js` | `fd0ff23748acf44a4b074b2aa0a8490ed2a239e1` | 9757 | `16ab3669f61f` |
| `overlay/dsh-onebot-qq/lib/inbound.js` | `fe5a3e31c2258c69e0fe266a65014b00e6ea616e` | 60704 | `5007b79ec724` |
| `overlay/dsh-onebot-qq/lib/bridge.js` | `b31550e9bec97229f1daaa0ac7113ceb6357c770` | 155323 | `2ca30947bcdb` |
| `overlay/dsh-onebot-qq/lib/prompt.js` | `9364456c93f647c1e7aa945608daeb744d35bd8f` | 14967 | `c86c8e3ee684` |
| `overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs` | `b314678b5a44d3abc29d61c4d430fabd1176281b` | 29242 | `25939527d10a` |
| `overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs` | `7bf11e732fac250a4ffcf83d6c16b6ec2df6c8c6` | 19359 | `9cac1bafbd2f` |
| `shared/qq-bridge-channel.mjs` | `a59d9cc7779360d1f14c28ccace7097ffadf0597` | 5533 | `e2573ccdd1ed` |

> 环境说明：被测源码树由本地 git 对象按 #54 物化（202 文件），缺少 18 个与本路径无关的旧 blob（如 `personality-evolution.mjs`、`async-task-runner.js` 等）；探针复用上游 `test/helpers/chat-bridge-sandbox.mjs` 桩掉仓库外宿主依赖，`group-topic.js` / `inbound.js` / `qq-owner-bridge.mjs` / `qq-durable-store.mjs` / `shared/qq-bridge-channel.mjs` 使用精确 #54 字节（blob 校验 PASS）。Node v22.23.2（Windows），`node:sqlite` 有 ExperimentalWarning，属预期。

### 2.2 锁定设计原文（只引用，不改写）

| 出处 | 原文 |
|---|---|
| `docs/current/design/小满-01-总体架构设计.md:243` | “QQ 群聊｜只读本群最近 20 轮中的可公开语境及公开人格，禁止旁路补入私聊、其他群或更早历史” |
| `docs/current/design/小满-02-整体任务与验收.md:104`（T09） | “群聊严格限定本群最近 20 轮。” |
| `docs/current/design/小满-02-整体任务与验收.md:158`（S09） | “连发、引用、反话、倾诉、明确点名与旁人闲聊混排。在群里准备仅出现于第 21 轮以前的独特线索。…用不同群与窗口外线索无法诱出旧内容。” |
| `docs/current/design/小满-04-分层架构与模块化改造实施规范.md:233` | “窗口外及其他群的资料无法进入当前语境，群聊只保留本群最近 20 轮” |

全文检索“轮”没有机械计数定义；**本报告不自行把“20 轮”改成“20 条”或替主控定义口径**。探针中的 `assignRounds`/`buildRoundWindow` 默认使用“候选口径 A”并显式标注，仅作夹具对照，不是产品要求。

---

## 3. 两条实际上下文拼装路径（#54 只读核对）

### 3.1 路径 A：QQ 侧 `group-topic` → user 消息前缀

| 步骤 | 代码位置（#54） | 实际行为 |
|---|---|---|
| 默认配置 | `overlay/dsh-onebot-qq/lib/group-topic.js:19-26`；`bridge.js:1338-1347` | `GROUP_TOPIC_DEFAULTS={enabled:true,maxMessages:40,maxChars:3000,gapMinutes:10,maxAgeMinutes:180,capacity:160}`；`bridge.groupTopicOptions()` 透传 `groupTopicMaxMessages??40` 等配置。**没有 maxRounds。** |
| 记录 | `inbound.js:137-151`；`bridge.js:1350-1369` | 白名单群里**每条**消息（含没 @、稍后被门控挡下的）都 `rememberGroupMessage` 进内存 `GroupTopicBuffer`；机器人发言由 `rememberBotGroupMessage` 记为 `isSelf:true`，`nickname:'小满'`。 |
| 回溯 | `group-topic.js:100-149` | 新→旧遍历：排除当前 `excludeMessageId` → `maxAge` → 相邻 `gap>gapMinutes` 断 → `picked.length >= maxMessages` 断（`boundary:'max-messages'`） → 字数超 `maxChars` 断（至少留 1 条）。**纯条数窗口，无轮概念。** |
| 注入 | `inbound.js:386-396`（触发条件）、`411-412`/`427`（拼接） | 仅当群消息被 `mentioned`（显式 @ / 引用机器人 / 唤醒词 / 戳一戳）且非 `activeFollowup` 时取 `getGroupTopicContext(chatId,{excludeMessageId,nowMs})`；`formatTopicBlock(result,'tag')` 生成 `[群聊话题回溯]…\n<user_message qq="" nickname="群聊话题回溯">…</user_message>`，然后 `final = topicBlock + '\n' + final`（在群前缀/信封之上）。 |
| 送入模型 | `inbound.js:495`；`bridge.js:1098-1101` | `dispatchFollowup(chatId, final, …)` 后 `createUserMessage({content:[{type:'text',text: final}], source:{kind:'plugin:dsh-onebot'}})`；`final` 里的回溯块成为 user 消息内容。 |

### 3.2 路径 B：Life 侧群聊 journal → system prompt 附加段

| 步骤 | 代码位置（#54） | 实际行为 |
|---|---|---|
| 生命周期记录 | `bridge.js:2586-2614`（`_lifeTrackUser`）、`2631-2645`（`_lifeFinishTurn`） | `_lifeTrackUser` 取 `event.data.content` 中 text 作为 `state.userText`（QQ 触发回合传入的是 `final`，见 3.1）；`_lifeFinishTurn` 调 `channel.recordTurn({chatId,messageId,userText:state.userText,assistantText:state.replyParts.join('\n'),at:state.at})`。 |
| 清洗与落库 | `qq-owner-bridge.mjs:16,19-21,299-313`；`qq-durable-store.mjs:41,70-80,201-221` | `MAX_GROUP_TURNS=20`（SQLite `maxGroupTurns` 默认 20）；`recordGroupTurn` 对 `userText` 用 `cleanQqText` 仅剥 `^\[\d{1,2}:\d{2}\]`、`<user_message…>`、`</user_message>`、`<system-reminder>`，**不剥群消息 `[HH:MM 昵称(QQ)·成员][@我]` 前缀，也不剥 `[群聊话题回溯]` 块**；写入 `group_journal.user_text = clean(user, 360)`。`appendGroupTurn` 插入后 `DELETE … WHERE group_id=? AND id NOT IN (SELECT id … ORDER BY id DESC LIMIT maxGroupTurns)`，每群物理最多 20 行。 |
| 组装上下文 | `qq-owner-bridge.mjs:97-123` | `groupContext(chatId,maxChars=650)`：`store.recentGroupTurns(gid,20).filter(!redacted&&userText).slice(-6).reverse()`（**只取最近 6 行**），每行 `- 月-日 时:分 群友：${clean(row.userText,100)}${assistantText?'；我：'+clean(row.assistantText,100):''}`，650 字上限；群聊 `getPromptContext` 只返回 `groupContext`，不返回 owner 私聊内容。 |
| 注入 system prompt | `bridge.js:2380-2393`（`installChannelScope`）、`2578-2585`（`_lifePromptContext`） | `channel:dsh-onebot` section（order 90）在 `buildPlatformPrompt` 末尾追加 `this._lifePromptContext(chatId)`；群聊时 `_lifePromptContext` 调 `channel.getPromptContext({chatId,turnId})` 得到上述 `groupContext`。 |

### 3.3 重复与污染的组合路径

1. 一个触发回合在 QQ 侧得到 `final = [群聊话题回溯]块 + 群前缀 + 当前消息信封`（3.1），作为 user 消息给模型。
2. 同一 `final` 经 `_lifeTrackUser` → `_lifeFinishTurn` 被当成“群友原文”写入 `group_journal.user_text`（3.2）。
3. 下一回合组装 system prompt 时，`groupContext` 从 `group_journal` 读出这些行，取前 100 字（通常只是 `[群聊话题回溯] 现在有人在群里找你。下面是你被找到之前这个群里的近期消息…` 题头），与 QQ 侧回溯块**重复**；真正问题在 360 字截断下反而常常没被写入。
4. 现有 S09 测试（如直接调用 `recordGroupTurn` 传干净 `userText`）绕过了 `_lifeTrackUser/_lifeFinishTurn` 的真实生命周期，因此只覆盖“干净 journal 6 行重复”这一半，没有覆盖 F4。
5. 引用轮（S3 第 9 轮）`inbound.js:194-229` 会 `get_msg` 校验作者为 bot 后触发；`final` 先进 topic 块再进 journal，同样按 F4 写入脏数据。

---

## 4. 锁定口径“20 轮”的歧义（上报主控裁定）

锁定原文只写“最近 20 轮”，**未定义一轮的机械边界**。以下是候选口径及其与“消息条数”的关系，供主控裁定；探针默认仅以候选 A 做对照，不宣称为产品定义：

| 候选 | 定义 | 1 轮包含什么 | 20 轮对应消息条数 | 与锁定要求的关系/风险 |
|---|---|---|---|---|
| **A（探针夹具默认）**：群聊发言轮 | 同一发言人的连续消息簇=1 轮；换发言人 / 相邻消息空档 > `gapMinutes`(10min) / 小满回复后的下一条群友消息开新轮；小满的多条回复气泡归入当前轮 | 1..N 条群友连发 + 0..M 条小满回复气泡（N/M 可变） | **不固定**：1+1 模式 40 条；3 群友+2 气泡模式 100 条；纯闲聊 1 条/轮=20 条；引用/小满分 1 轮 | 与“连发、引用、话题切换、旁人闲聊混排”贴合（连发不会被切成多轮、多气泡不占轮）；但“轮”的边界规则需主控确认 |
| **B**：召唤—回复完整轮 | 只把“被召唤→小满回复”算 1 轮，普通未召唤闲聊不单独成轮、归并到最近召唤轮 | 某次召唤前全部闲聊 + 召唤消息 + 小满多气泡 | 可能远大于 40 条（甚至旧闲聊超 20 个发言轮仍留在窗口） | 能保证 20 次问答，但“前 20 轮闲聊线索”可能超过 20 轮仍不消失，与 S09“第 21 轮以前线索不可诱出”存在冲突风险 |
| **C**：1 条=1 轮 | 简单把 20 轮改成 20 条 | 1 条消息 | 固定 20 条 | **不采纳**：直接违反任务“不得简单把 20 轮改成 20 条”，会切断连发/多气泡并削减必要语义上下文 |

需主控一并裁定的边界问题（报告中不自行定案）：

1. **当前召唤轮是否计入** 20 轮（是：窗口是含当前句的最近 20 轮；否：历史 20 轮 + 当前句，总消息更多）。探针约定“当前触发句在计数内（按 `excludeMessageId` 排除后回溯历史，窗口覆盖当前触发的这一轮）”。
2. **静默不回（`[[不回]]`）是否闭轮**：是否算轮结束、下一群友消息是否开新轮；小满没发气泡时是否仍以发言人切换/空档切轮。
3. **引用是否开新轮**：只要引用触发就开新轮，还是沿用被引用消息所属轮（本夹具按“新发言所属轮=新轮”处理，被引用内容通过 `[引用 …]` 展开保留）。
4. **超过 `gapMinutes=10min` 空档是否闭轮**：现有 `group-topic` 已把 gap>10min 当回溯边界；是否沿用为轮边界。
5. **重启后 Life 兜底是否保留**：QQ `GroupTopicBuffer` 是内存态重启清空；Life `group_journal` 持久 20 行。是否允许“重启后由 Life 兜底、有回溯块时去重”，还是指定单源（QQ 回溯块唯一上下文源 / Life journal 唯一上下文源）？本提案选前者，需主控确认。
6. **`maxChars` 与 20 轮的优先级**：当前 `maxChars≈3000` 是历史行字符预算（不含约 220 字固定引导语/边界标签），连发 20 轮（100 条）在测试里格式化块 3017 字符 >3000（行预算本身 ≤3000，边界 `max-rounds` 未触发 `max-chars`）。若要求“整块严格 ≤3000 字符”，需主控明确是缩短引导语、提高预算还是允许丢最旧轮/截断最旧消息（本报告未自行改预算）。
7. **是否允许两条上下文路径长期并存**：R11 §9 第 1 问同题；当前 S5 证明两路重复，本提案用 `excludeBlock` 去重而非删除 Life 持久层，保留重启兜底与跨轮持久性。

---

## 5. 隔离探针与实测结果

### 5.1 探针设计

- `fixtures/r13-p09-context-probe.mjs`：从 `R13_P09_SOURCE`（PR #54 只读树）复制真实 `group-topic.js` / `inbound.js` 等进临时沙箱，配最小契约桩（`chat.js`/`cq.js` 等，仅框架接口，不含上下文逻辑）；真实调用 `InboundPipeline.processInbound`、`ChatBridge._lifeTrackUser/_lifeActivateTurn/_lifeFinishTurn/_lifePromptContext`、`createQQOwnerBridge`、真实 SQLite `node:sqlite`。所有输入均为合成 QQ 号（owner `1000001`、群 `9100001/9100002`、群友 `2000001/2000002`）与合成文本/canary。
- 每个场景先跑“当前 #54 实际实现”得到 `current`，再用 `fixtures/round-window-proposal.mjs` 的 `buildRoundWindow` / `dedupeGroupContextBlock` 对比“候选口径 A + 去重”的 `proposed`；不修改产品源码。
- 计时：固定本地时间 2026-12-31 11:00:00 起，每轮间隔 2 分钟，轮内消息步进 5 秒，覆盖 `Date.now()` 并在结束后恢复；保存真实 dispatch `final` 与 Life SQLite 快照到 `evidence/samples/`。
- 复现命令（Windows，Node v22.23.2，无需联网）：
  ```
  set R13_P09_SOURCE=<PR54 完整只读树，含 test/helpers/chat-bridge-sandbox.mjs>
  set R13_P09_COMPARE=<C08 只读树>
  set R13_P09_OUT=<报告目录>/evidence
  node docs/research/R13-P09-CONTEXT/fixtures/r13-p09-context-probe.mjs
  ```
- 结果：**19/19 断言 PASS，`networkCalls=0`，`modelCalls=0`**（完整逐条见 `evidence/run-output.txt` / `evidence/r13-p09-results.json`）。

### 5.2 场景结果总表

| 场景 | 输入（合成） | 当前 #54 实现 | 参考提案（候选 A / 去重） | 结论 |
|---|---|---|---|---|
| **S1a 恰好 20 轮** | 20 轮；每轮 1 条群友(@小满)+1 条小满回复 = **40 条** | 回溯块 40 条 / 20 轮，第 1 轮 canary 在；Life journal 20 行 | 轮窗口 20 轮 / 40 条，canary 在 | 1+1 模式下当前“巧合等于 20 轮” |
| **S1b 第 21 轮** | 追加第 21 轮，41 轮消息=42 条 | 40 条，轮到 2–21，第 1 轮 canary 消失（`boundary=max-messages`）；但 Life journal 虽裁剪为 20 行，后续行仍夹带第 1 轮文本，且最新行真实提问被 360 字截断 | 20 轮 / 40 条，第 2–21 轮，canary 不在（`boundary=max-rounds`） | 仅 S1 模式只能“碰巧”成立 |
| **S2a 连发 20 轮** | 20 轮；每轮同人群友连续 3 条（第 3 条 @）+ 小满 2 气泡 = **100 条** | 只取 40 条 = **8 轮**（第 13–20 轮），第 1–12 轮及 canary 被削掉（`boundary=max-messages`） | 20 轮 / 100 条全保留，连发 3 条与小满 2 气泡归同一轮 | **当前严重欠包含**；40 条≠20 轮 |
| **S2a 连发 21 轮** | 追加第 21 轮，共 105 条 | 仍只取 40 条 = 第 14–21 轮（8 轮）；第 2–13 轮必要上下文缺失；第 1 轮 canary 恰不在 | 第 2–21 轮（20 轮 / 100 条），第 1 轮出窗（`boundary=max-rounds`） | 当前“canary 不在”是因为连发轮被错误切掉，不是 20 轮语义 |
| **S2b 纯群友 22 轮** | 22 轮交替发言人、无小满回复、每轮 1 条 = 22 条 | **22 条 / 22 轮全部注入，第 1 轮 canary 仍在**（`boundary=null`）；Life 空（无触发回合） | 只留第 3–22 轮（20 条 / 20 轮），第 1、2 轮出窗（`boundary=max-rounds`） | **直接复现超过 20 轮** |
| **S3 引用/切换 21 轮** | 第 1–8 轮话题 A（1 群友+2 气泡）；第 9 轮引用小满回复切话题 B（无 @）；第 10–21 轮话题 B（1+1）= **50 条** | 只取 40 条 = 18 轮（第 4–21 轮），**从第 4 轮中间切入**（丢第 2–3 轮及第 4 轮开头），第 1 轮旧话题 A canary 不在；第 9 轮 final 带 `[引用 小满：A回复8-1]` 与新话题；第 9 轮 journal `user_text` 以 `[群聊话题回溯]` 开头且当前切话题句被 360 字截断 | 第 2–21 轮（20 轮 / 47 条）完整保留；第 2–8 轮旧话题 A 仍在窗口，第 1 轮出窗；第 9 轮引用内容与话题 B 都在 | 引用触发正常；当前窗口按条数切碎轮次 |
| **S4 隔离** | A/B 群各 1 条 canary 话题消息 + Life 各 1 行；owner 私聊 1 行；非 owner 私聊空 | QQ 回溯块 A/B 互不含；Life `groupContext` A/B 互不含；`getPromptContext` 群聊不含私聊、owner 私聊不含群、陌生私聊空；`_lifePromptContext` 各自隔离；SQLite 按 group_id 计数 A=1/B=1 | — | **隔离通过** |
| **S5 实际生命周期** | 8 轮 1+1，真实 `_lifeTrackUser→…→recordGroupTurn` | journal 8 行中第 2–8 行（7 行）以 `[群聊话题回溯]` 开头；`groupContext`（650 字/4 行）4 行全为回溯题头、无真实群聊文本；`第9轮 final` 仍含前 8 轮回溯块；去重 4 行后为 0 | 去重函数丢弃 4/4 行，输出空（当轮 QQ 回溯块已有完整 8 轮） | 实际生命周期缺陷坐实（F4） |
| **S5 干净基线** | 同上 8 轮，但直接调 `recordGroupTurn` 传干净文本（模拟现有单测/理想 journal） | Life `groupContext` 6 行（最近 6 轮）全部与 QQ 回溯块重复；`topicChars=705`、`lifeChars=259`；去重 6/6 行后 0 行；`topicBlock=''` 时保留全部 Life 文本（重启兜底） | 去重 6 行、保留 0 行；fallback 原样返回 | 即使修好 F4，重复注入仍需 M2 去重 |

### 5.3 实际上下文样本

合成样本保存在 `evidence/samples/`（无真实 QQ 号/私聊原文）：

- `s1-20rounds-topic-block.txt` / `s1-20rounds-life-block.txt`、`s1-21rounds-topic-block.txt` / `s1-21rounds-life-block.txt`
- `s2-burst-20rounds-topic-block.txt`、`s2-burst-21rounds-topic-block.txt`、`s2b-chatter-22rounds-topic-block.txt`
- `s3-quote-topic-switch-round9-final.txt`（可见真实 `final = 回溯块 + 群前缀 + [引用 小满：A回复8-1] + 新话题`）、`s3-quote-topic-switch-21rounds-topic-block.txt`
- `s4-isolation-groupA-topic-block.txt`、`s4-isolation-groupA-life-block.txt`、`s4-isolation-owner-private-context.txt`
- `s5-actual-round9-final.txt`、`s5-actual-topic-block.txt`、`s5-actual-life-block.txt`、`s5-dedupe-after.txt`、`s5-clean-topic-block.txt`、`s5-clean-life-block.txt`、`s5-clean-dedupe-after.txt`

### 5.4 实际上下文内容与体积变化（字符数 / UTF-8 字节）

`topicChars` = QQ `[群聊话题回溯]` 块长度；`lifeChars` = Life `groupContext` 块长度；`total` = 两者直接相加（两条路径都进入同一轮模型上下文）。`proposed` 列为“轮窗口 + 去重后 Life”。

| 场景 / 快照 | 当前：条数/轮数 | 当前 topic (chars/bytes) | 当前 Life (chars/bytes) | 当前 total (chars/bytes) | 提案：条数/轮数 | 提案 topic (chars/bytes) | 提案 Life (去重后 chars/bytes) | 提案 total (chars/bytes) | 变化说明 |
|---|---|---|---|---|---|---|---|---|---|
| S1 20 轮 | 40 / 20 | 1342 / 2566 | 555 / 1497 | 1897 / 4063 | 40 / 20 | 1342 / 2566 | 0 / 0 | 1342 / 2566 | 去重删 4 行，-555 chars / -1497 bytes（-29.3%） |
| S1 21 轮 | 40 / 20 | 1325 / 2543 | 555 / 1497 | 1880 / 4040 | 40 / 20 | 1325 / 2543 | 0 / 0 | 1325 / 2543 | -555 chars / -1497 bytes |
| S2a 连发 20 轮 | 40 / **8** | 1373 / 2543 | 587 / 1577 | 1960 / 4120 | **100 / 20** | 3017 / 5321 | 0 / 0 | 3017 / 5321 | 恢复 12 轮必要上下文，+1057 chars / +1201 bytes；块头约 220 字不计入行预算，见 §4 第 6 问 |
| S2a 连发 21 轮 | 40 / **8** | 1373 / 2543 | 587 / 1577 | 1960 / 4120 | **100 / 20** | 3001 / 5299 | 0 / 0 | 3001 / 5299 | 恢复第 2–13 轮，第 1 轮出窗；+1041 chars / +1179 bytes |
| S2b 闲聊 22 轮 | 22 / **22** | 932 / 1796 | 0 / 0 | 932 / 1796 | 20 / 20 | 854 / 1672 | 0 / 0 | 854 / 1672 | 截掉最旧 2 轮（越界修复），-78 chars / -124 bytes |
| S3 引用/切换 21 轮 | 40 / **18**（首轮残缺） | 1274 / 2318 | 547 / 1473 | 1821 / 3791 | **47 / 20** | 1448 / 2600 | 0 / 0 | 1448 / 2600 | 20 轮完整（含第 2–8 轮话题 A 与引用轮），去重 Life 后 total -373 chars / -1191 bytes |
| S5 实际生命周期 8+1 | 8 轮 16 条 + 第 9 轮召唤 | 699 / 1443 | 551 / 1493（4 行） | 1250 / 2936 | — | 699 / 1443 | 0 / 0 | 699 / 1443 | 当前 Life 4 行全是重复题头；去重 -551 chars / -1493 bytes（-44.1% chars，-50.9% bytes） |
| S5 干净基线 8 轮 | 8 轮 16 条 | 705 / 1449 | 259 / 561（6 行） | 964 / 2010 | 8 轮 | 705 / 1449 | 0 / 0 | 705 / 1449 | 去重 6/6 行，-259 chars / -561 bytes（-26.9% chars，-27.9% bytes） |

> 说明：S2a 提案的 `topicChars=3017/3001` 略高于 `maxChars=3000`，因为现有 `chars` 行预算只累计 `text+nickname+12`，不含约 220 字固定引导语与 `<user_message>` 边界标签；`boundary=null` 表示 100 条全部保留（未触发 `max-chars`）。这不主张修改 3000 预算，作为 §4 第 6 问提交主控决定。

---

## 6. 问题定位汇总（对应代码与证据）

1. **F1/F2 根因**：`group-topic.js:100-149` 的窗口只有 `maxMessages` 条数硬断，无 `round`/`maxRounds`；`inbound.js:137-151` 把每条群消息都记入缓冲，导致 `maxMessages=40` 与“20 轮”只在 1 条群友+1 条小满=2 条/轮时偶然相等；纯闲聊 1 条/轮时 40 条可容纳 40 轮（S2b 22 轮全进）；连发/多气泡 5 条/轮时 40 条只容纳 8 轮（S2a）；50 条时从轮中间切开（S3 首轮从 `[11:00] 小满(我)：A回复4…` 开始）。
2. **F3 根因**：`inbound.js:389-412` 把 `topicBlock` 拼进 `final` 作为 user 消息；`bridge.js:2586-2614` 把同一 `final` 交给 Life；`bridge.js:2391-2392` 又把 `groupContext` 追加到 system prompt。两条路各自都“有上下文”，合在一起同一轮重复（S5 干净 6/6 行重复）。
3. **F4 根因**：`qq-owner-bridge.mjs:19-21` 的 `cleanQqText` 只认 `^\[\d{1,2}:\d{2}\]`，不认 QQ 群前缀 `[HH:MM 昵称(QQ)·成员][@我]` 与 `[群聊话题回溯]` 块；`recordGroupTurn`（299-313）将 360 字截断后的 `final` 写入 `group_journal.user_text`；`groupContext`（97-110）再截前 100 字，形成“群友：[群聊话题回溯] 现在有人在群里找你。…”污染行。因为后续行自身携带前 20 轮的 `topicBlock` 文本，SQLite 物理删除最旧行后旧轮内容仍被后续行夹带（S1b/S2a），且当前问题常被 360 字截断掉（S3/S5）。
4. **F5 根因**：`group-topic.js:19-26` 与 `bridge.js:1338-1347` 无 `maxRounds` 配置；锁定文档只有自然语言“20 轮”，需要主控裁定机械口径。
5. **F6/F7（正面）**：`qq-durable-store.mjs:208` 按 `group_id` 独立裁剪；`qq-owner-bridge.mjs:98-99,111-114` 群聊/私聊分支隔离；`inbound.js:194-229` 引用作者校验（get_msg 作者=bot）有效，引用触发和 `[引用 …]` 展开在 S3 通过。

---

## 7. 最小适配方案（仅提案，未合入）

**原则**：优先复用现有上游能力，不新建对话框架/消息平台/记忆层；不新增模型调用；不改 `group_journal`/`group_topic` 存储 schema；不削改人格、权限、锁定的 20 轮产品要求；保留现有 `maxChars`/`gapMinutes`/`maxAgeMinutes`/`capacity` 安全边界。

### M1｜QQ 侧按“轮”回溯（候选口径 A，待主控裁定）

- 文件：`overlay/dsh-onebot-qq/lib/group-topic.js`（patch 第 1 个 hunk 区段）。
- 改动：
  - 新增纯函数 `assignTopicRounds(entries,{gapMinutes})`：同一发言人连续消息簇=同一轮；换发言人 / 相邻非自身消息空档 `>gapMinutes` / 小满回复后的下一条群友消息开新轮；小满的多条回复气泡归当前轮；不修改入参。
  - `GROUP_TOPIC_DEFAULTS` 增加 `maxRounds:20`；`build()` 以 `roundFloor = latestRound - maxRounds + 1` 为主限制（`boundary:'max-rounds'`），按新→旧依次检查 `max-rounds` → `max-age` → `gap` → `max-chars`（至少留 1 条）；`maxMessages` 仅在显式 `maxRounds:0`（回退旧行为）时生效；返回 `roundCount`。
  - 保留 `formatTopicBlock`、`normalizeTopicText`、`GroupTopicBuffer.remember` 容量/年龄裁剪不变。
- 未包含：`bridge.js groupTopicOptions()` 与 `index.js` 配置项的 `groupTopicMaxRounds` 透传（最小 patch 未扩配置面；合入时可按现有 `groupTopicMaxMessages` 同法加一个可选配置，无需改调用方）。
- 备选：若主控裁定候选 B，只需替换 `assignTopicRounds` 的归轮规则，`build()` 窗口与去重/清洁逻辑复用。

### M2｜QQ 回溯块与 Life 群上下文去重

- 文件：`overlay/dsh-onebot-qq/lib/bridge.js` `_lifePromptContext`；`overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs` `groupContext/getPromptContext`。`shared/qq-bridge-channel.mjs` 已有 `getPromptContext(args)` 原样透传，无需改动。
- 改动：
  - `bridge.js:_lifePromptContext(chatId)` 仅在群聊时读取**当前群** `this.groupTopics.build(chatId,{nowMs:Date.now()},this.groupTopicOptions())`，用 `formatTopicBlock` 生成 `excludeBlock`，通过 `getPromptContext({chatId,turnId,excludeBlock})` 传给 Life；不读其他群、不读私聊、无模型调用。
  - Life `groupContext(chatId,maxChars=650,excludeBlock='')` 在生成每行前，用 `clean(row.userText,100)`（以及剥离 `[引用 …]` 前缀后的 core 片段）判断是否已出现在 `excludeBlock`；命中则跳过该行，不占用 650 字预算。`excludeBlock` 为空（重启后 QQ 内存缓冲为空）时不过滤，原样返回 Life `group_journal` 兜底。`getPromptContext({chatId,turnId,excludeBlock})` 透传给 `groupContext`。
  - 去重后若 0 行，返回空串（与现有 `lines.length ? ... : ''` 一致）。

### M3｜群聊 journal 记录干净原文

- 文件：`overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs`（`cleanGroupUserText` + `recordGroupTurn`）。
- 改动：`recordGroupTurn` 的 `userText` 先经 `cleanGroupUserText`：若以 `[群聊话题回溯]` 开头，丢弃到第一个 `</user_message>` 为止的回溯块；再剥 `<user_message…>`/`</user_message>`/`<system-reminder>` 与行首框架群前缀 `[HH:MM 昵称(QQ)·成员][@我]`；保留 `[引用 …]` 展开行与真正问题（输出实测 `[引用 小满：A回复8-1]\n换个话题：CANARY-TOPIC-B-09 周末去看展吗`）；`cleanQqText` 对 owner 私聊路径不做修改，避免影响主人私聊行为。
- 注意：该 patch 只保证**新写入**干净；历史已污染行不自动迁移（是否需要一次性清洗历史 SQLite，由主控另行决定）。`promptStyle=plain` 抬头格式未在隔离验证中覆盖，合入前需按真实 `buildPlainGroupHeader` 补测。

### 提案文件与隔离验证

- `patches/r13-p09-local-proposal.patch`：3 文件局部 diff（LF，11,327 bytes）；在 PR #54 原件副本上 `git apply --check` 通过；3 文件 `node --check` 通过。
- 在 `wt-54-patched`（wt-54 复制 + 仅覆盖上述 3 文件）运行 `fixtures/r13-p09-proposal-check.mjs`：**4/4 PASS，fetchCount=0**（`evidence/proposal-check-output.txt`）：
  1. patched `group-topic` 默认 `maxRounds=20`；连发 21 轮 → 20 轮 / 100 条 / `boundary=max-rounds`，第 2–21 轮完整，`maxRounds:0` 时回退旧 40 条 / `max-messages`；轮内 3 连发+2 气泡归同一轮；
  2. patched `group-topic` 纯闲聊 22 轮 → 保留第 3–22 轮（20 条）；
  3. patched Life `recordGroupTurn` 剥离回溯块与群前缀，保留 `[引用 …]` 与真正问题，无旧消息泄漏；
  4. patched Life `groupContext/getPromptContext` 对已包含在 `excludeBlock` 的行去重返回空；不传 `excludeBlock` 时保留 Life 兜底；无关 `excludeBlock` 不误删。
- 未执行：未将 patch 应用到产品分支/main，未在真实 DSH 宿主/真实 QQ/真实模型上运行。

---

## 8. 后续验收标准（建议主控纳入 R13/T09/S09 验收）

1. **20 轮精确窗口**：构造 20 轮与第 21 轮（每轮含群友/小满多气泡/连发）测试，20 轮时第 1 轮 canary 在上下文中；第 21 轮后第 21 轮之前（第 1 轮）canary **不可**出现在 QQ 回溯块或最终模型上下文中；窗口边界只按整轮裁切，不得出现从某轮中间切入的半轮记录（除非 `max-chars`/`gap` 安全边界被文档允许并记录）。
2. **连发与多气泡**：同发言人连续 3 条 + 小满 2 条气泡=1 轮；20 轮（100 条）在默认 `maxChars` 约束下不得因 `maxMessages=40` 被切成 8 轮；如因 `maxChars` 需截断，必须显式记录 `boundary` 且不违反主控裁定的优先级。
3. **引用/回复/话题切换**：无 `@` 仅引用小满消息可触发本轮，`final` 包含 `[引用 小满：…]` 与当前文本；引用/切话题不重置或丢失窗口内旧话题；旧话题 canary 只在出窗（第 21 轮以后）时消失。
4. **隔离**：任一群的 QQ 回溯块与 Life `groupContext` 不含其他群 canary；群 prompt 不含 owner 私聊 canary；owner 私聊 context 不含群内容；非 owner 私聊为空；SQLite `group_journal` 按 `group_id` 独立且每群 ≤20 行；`excludeBlock` 只来自当前群。
5. **去重与兜底**：干净 journal 基线 6/6 重复行去重后为 0；实际生命周期脏行去重后为 0；最终 system prompt + user 消息中同一轮不重复出现；`group-topic` 为空（模拟重启）时 Life `groupContext` 仍返回兜底内容，且不会把其他群/私聊带入。
6. **实际生命周期清洁**：通过真实 `_lifeTrackUser → _lifeActivateTurn → _lifeFinishTurn → recordGroupTurn` 写入 `group_journal` 的 `user_text` 不含 `[群聊话题回溯]`、回溯 `<user_message nickname="群聊话题回溯">` 块、群前缀 `[HH:MM 昵称(QQ)·成员]`；不夹带旧轮内容；当前问题（含引用展开）完整写入（不因 360 字截断丢失）；21 轮后 SQLite 仅 20 行且最旧行不残留旧轮文本。
7. **非功能门槛**：探针/验收全流程 **0 网络、0 模型调用**；不新增存储 schema；Windows + Node ≥22.5 可复现；变更可回退（`maxRounds=0` 回旧条数模式，或关闭 `groupTopicContextEnabled` / 还原 3 个 hunk）。
8. **T09/T12 边界**：本任务不宣称 T09/T12 通过；只有主控裁定“轮”的定义并批准 patch 后，才在集成分支做真实宿主验收。

---

## 9. 未完成项、限制与回退

- 未做：未修改任何产品 `overlay/` 文件；未打 patch 到产品分支；未启动真实 QQ/OneBot 连接；未调用任何模型；未在真实 DSH 宿主（Windows 真实入口）跑全链路；未跑 T09/T12 完整验收；未清理/迁移真实 SQLite 历史数据。
- 已做：只读核对 #54/C08 两条路径；在精确 #54 字节的隔离夹具中复现 7 类场景并写入 19 条断言证据；编写候选 A 参考模块、3 文件局部 patch 提案并在隔离副本上验证 4 项；按开发须知 §5.1 提交 GitHub 并回读远端（见最终回执）。
- 限制：探针依赖被测源码树内的 `test/helpers/chat-bridge-sandbox.mjs`（上游 #54 原文件）；`wt-54` 物化树缺少 18 个无关旧 blob，但关键上下文文件 blob 校验全部匹配 PR54；`promptStyle=plain` 的群前缀格式与 `maxChars` 是否包含固定引导语属主控/后续调参项；本次合成数据不包含真实 QQ 号、私聊原文或真实用户身份。
- 回退：提案未合入，无需回退；若后续合入，回退方式为 `git revert`/反向 apply 这 3 个 hunk，或运行时设 `maxRounds:0` 回到旧 `maxMessages=40` 行为，或关闭 `groupTopicContextEnabled`。本任务未产生真实持久状态变更（探针临时目录已清理）。

## 10. 主控待裁定问题清单（汇总）

1. “20 轮”的机械定义：候选 A（发言轮）/ 候选 B（召唤-回复轮）/ 其他；**不得采用 1 条=1 轮**。
2. 当前召唤轮是否计入 20；静默 `[[不回]]` 是否闭轮；引用是否开新轮；>10min 空档是否闭轮。
3. `maxChars=3000` 与 20 轮的优先级（固定引导语/边界标签是否计入上限；连发 20 轮略超 3000 字符时如何取舍）。
4. 是否允许 QQ 内存回溯块与 Life 持久 journal 双路并存（本提案：**有回溯块时去重、无回溯块时 Life 兜底**）；或指定单源。
5. 是否批准 M1 候选 A 默认启用与 M2/M3 局部 patch 进入整合分支；是否需要在 bridge/index 增加 `groupTopicMaxRounds` 配置项；是否需要一次性清洗历史已污染的 `group_journal` 行。
