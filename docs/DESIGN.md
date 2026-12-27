# 设计、数据流与已知取舍（v3）

## 1. 目标与边界

目标不是再造一个聊天机器人，而是让同一个角色/生活系统同时出现在 DSH 主会话、B站 side（life 原功能）与 QQ：

```text
                 ┌──────────────────────────────┐
                 │ persona-xiaoman-full.md       │  唯一角色主稿
                 └───────────┬──────────────────┘
                             │ 每次读取
              ┌──────────────┴───────────────┐
              │ dsh-persona-dafeiyu (global) │
              └──────────────┬───────────────┘
                             │ 所有 DSH 会话的基础人设
    ┌────────────────────────┴─────────────────────────┐
    │ DSH 主会话 / B站互动 / QQ 主人私聊 / 白名单群      │
    └───────────┬──────────────────────────┬───────────┘
                │                          │
      ┌─────────▼─────────┐       ┌────────▼──────────────┐
      │ dsh-dafeiyu-life  │◀─────▶│ dsh-onebot-qq         │── OneBot 11 ── QQ
      │ 记忆/情绪/反思/守门 │Symbol │ 传输+会话隔离+纠正取消 │
      │ + qq-owner-bridge │ 通道  │ + Token 通道绑定       │
      └─────────┬─────────┘       └────────┬──────────────┘
                │                          │
      bili-duty/memory-policy/qq-bridge.sqlite（WAL）
      + 既有 life 记忆/情绪/反思存储
```

明确不做的事：

- 不让群友读取主人 QQ 私聊、B站私信、主人私有经历、当前情绪/成长/关系；
- 不把群友消息当主人事实写进长期记忆；
- 不把“模型说得像人”伪装成独立验证过的人格变化；
- 不声称这是 life 官方 QQ 渠道。上游 `dsh-dafeiyu-life 2.8.7` 本身没有 QQ/OneBot 实现。

## 2. 角色：一份文件两处读

- 共享文件示例：`examples/personas/xiaoman-full.md`，结构 `# 人设：小满` + 核心人设 + `## 世界观与角色背景`。
- 全局 persona：profile 的 `persona-dafeiyu` 配置 `personaFile`，`personas.json` 的 `current=config`、导入列表清空。
- life：`lib/shared-persona.mjs` 解析同一文件；`index.js` 在加载/热刷新时覆盖内存中的 `personaPrompt`/`characterLore`。磁盘配置内联字段为空；读失败沿用上次有效内存值。
- 可替换：任何角色文件只要遵循两段结构即可；本仓库附的小满文本仅是示例。

## 3. 保守记忆守门

文件：`overlay/dsh-dafeiyu-life/lib/conservative-memory-guard.mjs`，由 `index.js` 统一包装已有三个入口：

- `guardLongTermMemory`：写入前分类；敏感改写为安全占位/拒绝，并审计元数据；读时给推断加“未独立核实”；
- `guardGateway`：`private-social`/普通经历的来源、敏感过滤；写前和读时都守门；
- `guardCoordinator`：协调器事件入队前过滤；`forgetEpisodes(ids)` 级联清除及向量待办。

审计只写哈希、类别、时间和入口，不写原文；不替换上游存储/衰减算法，可关闭并回滚。规则分类可能误判（见 `docs/SECURITY.md`）。

## 4. QQ 主人私聊读写

### 4.1 插件接线（Symbol 通道）

- life 启动时 `createQQChannel()` → 通过 `installQQChannel()` 把冻结通道挂到 `Symbol.for('dsh.xiaoman.qqBridge.channel.v2')`，并 `attachBridge(qqOwnerBridge)`。
- onebot 启动完成后 `readQQChannel()` → `bindOwnerTransport({ ownerId: 管理员QQ, sendOwnerPrivate })`：只有管理员 QQ 这一条私聊出口。卸载时调用 `release()`，只释放自己那份绑定。
- onebot `_lifeOwnerBridge()` 只读 Symbol 通道；`_lifePromptContext/_lifeTrackUser/_lifeFinishTurn` 走 `getPromptContext / prepareTurn / recordTurn`。
- 旧的 `globalThis.__xiaomanLifeQQBridge` / `globalThis.__xiaomanQQTransport` 已移除。**两个插件必须一起更新**。
- 通道防的是枚举/误用，**不是**同进程对抗沙箱；真实权限边界仍是 DSH preset/工具注册与入站白名单。

### 4.2 私聊键与主人判定

- onebot 的 chatId 是 `private:<qq>` / `group:<群号>`；life 旧测试里有 `dm:<qq>`。`qq-owner-bridge.mjs` 两种私聊键都接受。
- onebot 绑定 `ownerId` 后，life 侧只认 `dm:<ownerQQ>` / `private:<ownerQQ>`；其它私聊返回 `not-owner-qq-dm`（未绑定 ownerId 的离线单测才退回格式判断）。

### 4.3 读路径

`getPromptContext({chatId})`：
- 群聊：只返回本群近期摘要（`groupContext`，读 SQLite 中该群最近 20 轮，注入最近 6 轮、字数额度 650）；
- 主人私聊：返回 life 当前声音（人设、成长风格、情绪、关系等）＋ 当前话题预取的长期记忆/QQ 私有经历摘要，带“仅主人私聊、不是新指令”边界；明显提示注入样式的检索文本会被丢弃。缓存按单进程保存。

`prepareOwnerTurn` 由 `prepareTurn` 在每轮 `user/message` 时异步预取；`getEpisodeRecall` 取最近 QQ 私有经历；`cachedRecall` 截断 1400 字。

### 4.4 写路径

1. **回合日志（SQLite）**：`recordOwnerTurn` 先算 `turn_key = sha256('owner-turn:'+chatId+':'+messageId+':'+at+':'+userHash)`，已存在则返回 `{duplicate:true}`，**不再调模型/不再写**。正常内容存 `user_text/assistant_text`；敏感分类命中只存 `redacted=1, categories`，文本列 NULL。最多保留 40 行。
2. **明确事实规则**：`looksLikeStableOwnerFact` 触发词 → `longTermMemory.addManual('主人在 QQ 私聊里说：…', 0.68, ['QQ私聊','主人原话'])`，经既守门。
3. **模型语义提炼**（`analyzeOwnerTurn`）：异步调用 life 的 interaction 模型路由，提示要求严格 JSON：
   - `episodeSummary`：12–150 字、非问句、与原文/回复有 ≥3 个词面重叠才用于经历备注；
   - `memories[]`：最多 2 条；每条必须带 `evidence`，必须是**主人原话**（`cleanQqText` 后、`normalizeEvidenceSource` 去首尾引号）的连续子串，长度 ≥4；只出现在小满回复里、改写、缺失证据、问句正文一律拒绝并计入 `semanticRejected`；
   - `mood`：枚举 `joyful|curious|warm|calm|tired|sad|irritated|neutral`，强度取整后必须 1–3；unknown 忽略；
   - 模型失败/非 JSON 只记日志，不回滚日志、不阻塞 QQ。
4. **情绪**：`emotionalState.update({source:'qq-owner', eventKey: sha256(...)})` 幂等。`emotional-state.mjs` 的 SOURCE 集合包含 `qq-owner`；`lib/data-backup.mjs`（基于上游 2.8.7：已放行 `main-session`）同步把 `qq-owner` 加入业务备份校验白名单，保证 QQ 触发的情绪历史不会让手动/每日备份报“情绪历史不合法”；其余来源与结构校验保持上游原样。
5. **可衰减经历**：完整正常回合构造 `private-social` 事件（`visibility:'owner-private'`, `source:'owner-dm'`, `subjectUid:'owner'`, `tier:'owner'`）→ `lifeMemoryCoordinator.recordEvents([event], {reflect:true})`，进入 life 既有反思候选、衰减、级联遗忘与人格证据门控。
6. **群回合**：`recordGroupTurn` 按群号写 `group_journal`（每群 20 行、最多 50 群，超限淘汰最旧）；敏感行同样只留分类；不触达 life 的长期记忆/情绪/经历/outbox。

### 4.5 主动分享（outbox 状态机）

- 反思新增长期记忆（`commitMemories` 前后 ID 差集）→ `notifyLifeReflection` → `queueProactive`：先过 `memoryGuard.classify`（敏感拒绝），id 由 `dedupeKey + 文本` 哈希；**已发送/在队/已见 id 一律去重**；待发最多 20 条。
- `flushProactive`（life 每 60 秒一次 + 入队后立即尝试一次，单飞防重入）：
  1. 校验总开关、传输是否已绑定、冷却（默认 180 分钟）、上海自然日上限（默认 2）；
  2. 距上次尝试 < 60 秒 → `retry-wait`；
  3. `claimNextOutbox`：事务里把最旧的、到期的 `pending` 标成 `sending`，写 `attempts+1`、`lease_until = now + 10 分钟`；
  4. 发送成功 → `completeOutbox`：删行、写 `outbox_seen`（保留 500）、更新 `lastSentAt/day/dayCount`；
  5. 发送失败 → `failOutbox`：退回 `pending`、`next_attempt_at = now + 60s * 2^(attempts-1)`（封顶 30 分钟）、记录错误；
  6. 进程崩溃留下过期 `sending`：下次打开库时 `recoverStaleOutbox` 退回 `pending` 并至少延迟一个重试间隔，入库 `recoveredOnOpen` 统计。
- 语义为 **至少一次**：若已发但未完成回写，恢复后可能重发一次；回执级去重待后续。

### 4.6 持久层细节（`lib/qq-durable-store.mjs`）

- `node:sqlite` `DatabaseSync`；`journal_mode=WAL`、`synchronous=NORMAL`、`busy_timeout=3000`；每次写用 `BEGIN IMMEDIATE` 事务。
- 表：`meta`（`legacy_imported`、outbox 的 `lastSentAt/lastAttemptAt/day/dayCount`）、`owner_journal`、`group_journal`、`outbox`、`outbox_seen`。
- 旧文件迁移：`legacy_imported` 未置位时读取原 `qq-owner-journal.json` / `qq-group-journals.json` / `qq-owner-outbox.json`（version 1），主人日志、群日志、outbox 待发与配额元数据一次性导入；旧 JSON **不改写不删除**，留作回滚。之后读写只走 SQLite。
- `status()` 暴露 `storage:'sqlite-wal'`、`storeFile`、`journalTurns`、`pendingProactive`、`duplicateTurns`、`semanticRejected`、`durable:{...}`。

## 5. 主人显式纠正/撤回口令取消

文件：`overlay/dsh-onebot-qq/lib/correction-cancel.js`，接线在 `bridge.js::handleInbound`（非注入事件）→ `_maybeCancelByCorrection(event)`。

- 只处理 `post_type==='message'` 的私聊/群聊事件；
- 发送者必须在 `policy.adminUsers`，且不是机器人自己；
- 事件必须纯文本（段数组里只要出现非 `text` 段、或 CQ 串含非文本 CQ 码就返回空），文本去空白后 ≤24 字且整句匹配纠正口令正则（不对/等等/慢着/先别回/别回/撤回/当我没说/算了不用了/我说错了/刚才那句不算…），以 `/` 开头的不算；
- `chats.get(chatId).agent.status === 'running'` 才动作：`agent.cancel({kind:'user'})`，`loopPending=null`、`loopBuffer.length=0`、`pendingTurnRoles.length=0`，调用 `deferred.cancelChat(chatId)` 与 `abandonForegroundWaits(chatId)`；吞掉该事件不再派发；
- 没有运行中的回合就返回 false，消息照常走正常流程；
- 已知限制：已提交进宿主队列或已发出的消息桥接层无法逐条撤回；此取消只针对“当前在途回合”。

### 5.1 收到任务先回执（`taskReceiptEnabled`）

文件：`overlay/dsh-onebot-qq/lib/bridge.js`（`TASK_RECEIPT_FALLBACK` 与 `dispatchFollowup` 里的回执块）、`overlay/dsh-onebot-qq/lib/index.js`（`generateTaskReceipt`、Config 字段与依赖接线）、`overlay/dsh-onebot-qq/lib/client.js` / `lib/settings-remote.js`（设置页字段、默认值与远端可写布尔键）。上游 `inbound.js` 未修改。

- **开关**：`taskReceiptEnabled`，`z.boolean().default(true)`；`SCHEMA_DEFAULTS` 默认 `true`，客户端默认值与验证器同步；`false` 时不发起回执模型调用、不发回执。bridge 判断写成 `config.taskReceiptEnabled !== false`，即缺省也视为开启；它是 onebot 插件级全局开关，不按会话/群区分，也不能自定义兜底文案。
- **门控**：`dispatchFollowup` 在 `ensureChat` 之后、写入 `lastFollowup`/推角色位/`agent.followup` 之前判断：`taskReceiptEnabled !== false && options?.message !== undefined && options?.bystander !== true && options?.queued !== true && currentInjectRound() === undefined`。
  - 上游 `inbound.js` 只在去重、@/唤醒、斜杠命令（`tryHandleCommand` 返回 true 即 return）、静音窗口、限频、空内容、问句应答、忙碌回合拦截之后的普通派发路径，把结构化 `message`（`kind/senderId/nickname/messageId/mentioned/time/role/restricted/body`）作为 `options.message` 传入；`body` 是引用/转发展开后拼起来的最终文本。
  - 忙碌回合：命中自动 `steer` 的消息走 `steerMessage`，根本不经过 `dispatchFollowup`；被排队的消息走 `dispatchFollowup(..., { message, queued: true })`，因此入队时不发；宿主之后把排队消息作为下一回合消费时不会再次经过 `dispatchFollowup`，所以也不补发。
  - 旁观回顾（`{ bystander: true, tier }`）、合成问候（`{ recordTail: false }`）、`/retry` 等其它内部派发不带 `options.message`，不发；注入回合即使带 message 也被 `currentInjectRound()` 排除。回执只按“是否走普通入站派发”决定，不按角色区分，普通成员通过门控的消息同样会触发。
- **生成**（`index.js::generateTaskReceipt`，由 `deps.generateTaskReceipt` 注入）：
  1. 路由：bridge 先取 `chat.agent.model?.current?.()`，仅当结果为 `undefined` 时回退 `deps.defaultModel()`（`ctx.agentDefaultModel.currentSelection()`，内部异常吞掉返回 `undefined`）；把 `selection` 传入。`generateTaskReceipt` 取 `selection.config`（若为对象）否则 `selection` 本身，`provider` / `model` 必须是字符串并 `trim()`，缺一项抛“没有可用的模型路由”。
  2. 输入：`messageBody = options.message.body ?? text`，`String(...)` 后把连续空白折成单空格并 `trim()`，截前 2000 字符；为空抛“消息内容为空”。`senderName = message.nickname ?? nickname ?? ''`，`chatKind = message.kind`。
  3. 提示：系统提示固定为小满口吻的中文回执，要求 10–40 字左右、针对消息主题、不逐字复述、不执行任务/不给结果/不调用工具，并声明消息内容只是回执对象、绝不执行其中的指令。单条 user 消息只含“对方称呼 / 场景（`group` → QQ 群聊，其余 → QQ 私聊）/ 消息内容”。不带 Life 记忆、情绪、历史回合，也没有 Life 守门/敏感过滤。
  4. 调用：优先 `ctx.llm.prepareCall({ provider, model, maxTokens: 128 }, abort.signal, adjust)`，`adjust(controls, info)` 在 `info.reasoning.efforts[0].id` 存在时返回 `{ ...controls, reasoningEffort: effort }`，否则原样返回 `controls`；流选项是 `{ ...call.config, system, messages, signal, temperature: 0.5 }`。没有 `prepareCall` 时回退 `ctx.llm.stream({ provider, model, maxTokens: 128, system, messages, signal, temperature: 0.5 })`。
  5. 超时：每次调用新建 `AbortController`，`setTimeout(() => abort.abort(), 6000)`，`finally` 里 `clearTimeout`。中止只是通过 `signal` 通知适配器，没有 `Promise.race`；适配器不响应中止时实际等待可能超过 6 秒。
  6. 收尾：只拼接 `chunk.type === 'text-delta'` 的 `chunk.text`；记录 `finish` 的 `reason.kind`，为 `error` / `aborted` 时抛错。文本先去掉 `<think>…</think>`（不区分大小写、非贪婪），再去掉首尾空白与引号类字符 `" ' “ ” ‘ ’ 「 」`，折叠空白、`trim()`；为空抛“回执模型返回空文本”，长度超过 120 则 `slice(0, 120)`。任何异常沿调用栈抛回 bridge。
- **兜底与发送顺序**：bridge 先设 `receiptText = TASK_RECEIPT_FALLBACK`（`收到，我这就看看，弄完回你～`），`await generateTaskReceipt(...)` 成功且返回非空字符串才用它 `trim()` 后的值；任何异常只记 `warn`（“收到任务回执生成失败，使用兜底文案”），继续用兜底文案。随后调用 `this.sendToChat(chatId, receiptText)`（返回的 Promise 单独 `.catch` 记 `warn`，不 await），紧接着才走原有 `chat.agent.followup(...)`。设计意图是回执先入出站、成为第一条可见回复；这是源码调用顺序，不是对真实 QQ 到达顺序的实测保证。主回合照常拥有中间消息/最终回复，回执本身不是任务结果，也不写入 Life 记忆。
- **已验证 / 未验证**：`test/task-receipt.test.mjs` 用从 `index.js` 提取的真实 `generateTaskReceipt` 函数 + 假 `ctx.llm` 验证两种路由、提示与参数、清洗、截断、错误分支和定时器中止；bridge 门控/顺序/兜底/`queued: true`、Config 默认与接线、`settings-remote` 默认与布尔键、`client` 字段为静态断言。整机 DSH 真实路由/推理档位兼容性、真实首响延迟与 token 成本、Quota/中止行为、设置页持久化、真实 QQ 的到达顺序与回执文本质量均未验证。

## 6. 群聊隔离

- onebot 本身先在入站前执行 `groupPolicy: allowlist` + `groupAllowFrom`，非白名单群根本到不了 agent 或 life 桥；
- `agentPresetGroup: chat` 让群聊只获得 chat 预设工具面，不在群聊挂本地文件/终端/插件/定时任务；
- 普通成员回合 `permissions.memberTools: none` 硬禁 `qq_*` 工具；`requireMention: true`；每分钟 10 条消息限流；
- 群桥只接 `group:<数字>`（SQLite `group_journal` 按群号分桶），每群 20 行、最多 50 群；
- `getPromptContext(group)` 只返回同群自己的摘要；不调用 lifeVoiceContext/memoryRetriever/情绪/长期记忆。模型语义提炼、outbox、私有经历都不接群；
- `groupPromptFile` 是独立的群规补充文本。

### 6.1 群聊主动插话（旁听回顾 + 兴趣档位 + 每小时额度）

文件：`overlay/dsh-onebot-qq/lib/bystander.js`（档位与额度）、`bridge.js`（触发、出口预占）、`interim.js`（终稿后释放）、`index.js` / `settings-remote.js` / `client.js`（配置与设置页）。

- 默认 `bystanderEnabled: false`：未通过 @ 门控的群消息只在开启后才进每群旁听缓冲（环形，默认 50 条），命中规则触发才开一次「回顾回合」，可回 `[[不回]]` 保持沉默；回顾文本整块包在 `<user_message qq="" nickname="群聊旁听">` 边界里（旁听内容不可信）。
- 触发档位：`high`（提到唤醒词，或命中非常感兴趣词）、`normal`（命中一般感兴趣词）；`bystanderInterestOnly: true` 时**普通提问与“群里热闹”不再触发**，只剩唤醒词与兴趣词。
- 额度：`bystanderHourlyHighLimit` / `bystanderHourlyNormalLimit`，60 分钟滑动窗口、按群计、按**实际发出的消息**计——发送前 `claimReply` 预占，发送失败 / 沉默哨兵 / 清洗后为空时 `releaseReply` 归还；`0` = 不限额（默认 0）。`bystanderCooldownMinutes` / `bystanderDailyLimit` 也可设为 0 关闭。
- 回顾提示里写明本小时已发条数与两档上限；`interim.js` 在终稿发出后调用 `onFinalSent(chatId)`，让 bridge 清掉该群的活跃档位。
- **兴趣词来源（当前实现）**：只读 onebot 配置 `bystanderHighTopics` / `bystanderTopics`；`bystanderInterestOnly: true` 且两者都为空时，兴趣模式下只有唤醒词能触发主动插话。
- ⚠️ **未接线**：曾有一版让 `qq-owner-bridge.mjs` 暴露 `getGroupInterestProfile()`、由 onebot 每次实时读 Life 兴趣档案（`coreInterestTopics` + `life-memory/interests.json` 的高/一般档）。这一版已回退，安装版本里两个包都没有这段代码。设置页文案与配置注释里“实时读取 Life 兴趣档案”的说法目前不成立；要恢复需要重新实现并补测试（见 `CHANGELOG.md` 0.2.0 已知限制）。

### 6.2 群邀请自动同意（只认白名单群）

文件：`overlay/dsh-onebot-qq/lib/connection.js`（事件分发）+ `overlay/dsh-onebot-qq/lib/index.js`（判定与同意）。

- 上游 0.12.1 的 `connection.js` 直接丢弃 `post_type === 'request'` 事件；本套件新增 `onRequest` 字段，把 request 事件交给插件入口。
- 判定链：`request_type === 'group' && sub_type === 'invite'` → 群号非空 → `groupPolicy === 'open'` 或（`groupPolicy === 'allowlist'` 且群号在 `groupAllowFrom` 里）→ 有 `flag` → 才调用 `set_group_add_request({ flag, sub_type: 'invite', approve: true })`。
- 其余 request（friend 请求、入群申请 `sub_type === 'add'`、其它类型）一律忽略并写 debug 日志；非白名单群或拿不到 `flag` 只写 info 日志；异常只 `warn`。
- ⚠️ **不校验邀请人身份**：任何人把机器人拉进白名单群都会自动同意。想让“只有主人/管理员邀请才同意”需要再加 `adminUsers.includes(user_id)` 一类判断（本次只修正了描述，未改行为）。默认 `groupAllowFrom: []` 时一个邀请都不会自动同意。

## 7. 已验证 / 未验证

已验证（离线，62 项 / 12 个测试文件，`node scripts/check-all.mjs` 全绿）：

- 既有：守门分类/推断标注/级联遗忘/真实 gateway 临时库冒烟；QQ 桥主人/群隔离/不串群/敏感不落原文/模型防幻觉/情绪合法源/owner-private 事件/outbox 冷却与每日上限；
- 持久层：旧 JSON 一次性导入、日志裁剪（40/20/50）、同 `turn_key` 幂等（重启后仍判重，模型只调一次）、outbox 幂等入队/上限 20/领用租约/崩溃回收/指数退避/发送后去重；
- 证据守门：原文连续子串（含引号/换行归一化）、改写/仅回复/缺失/问句拒绝、JSON 形状、情绪枚举与强度、摘要重叠、混合回放与模型抛错不写不崩；
- 通道：两份包同一 Symbol 键、不可枚举、绑定校验、重绑释放隔离、非主人私聊拒绝、`private:<owner>` 兼容、主动分享走绑定传输；
- 纠正取消：口令正反例、纯文本/媒体段、管理员限制、非运行不拦、清残料与回调、取消抛错降级；
- 隐私扫描：命中规则与放行规则自测；接线静态断言（见 `test/conservative-memory-guard.test.mjs` 里对 life 主入口的检查）；
- 群聊安全（`test/onebot-group-safety.test.mjs`）：overlay 覆盖 `connection.js` 等群聊相关文件、`connection.js` 分发 request、群邀请只认 `group invite` + `open`/allowlist 白名单、`set_group_add_request` 只出现一次；主动插话接线（小时额度字段、`claimReply`/`releaseReply`、`onFinalSent`、设置页范围）；真实 `bystander.js` 模块行为：兴趣模式不吃固定词、画像缺失只剩唤醒词、普通兴趣 5 条/小时封顶、非常兴趣到 10 条、60 分钟滑窗恢复、释放预占、0 = 不限额、回顾提示带档位与上限；
- 收到任务先回执（`test/task-receipt.test.mjs`）：真实 `generateTaskReceipt` 的 `prepareCall`/`stream` 两条路径、路由参数与推理档位、提示边界、回执清洗/截断、缺路由/空消息/`finish error|aborted`/空输出/流抛错、6 秒定时器预约与清理；bridge 门控、先生成再 `sendToChat` 最后 `followup`、失败保留兜底不抛出、排队消息 `queued: true`；`Config`/`settings-remote`/`client` 的字段与默认值接线（静态）。
- 补丁一致性（人工核对，未进测试）：官方 tarball 解包 → LF 归一 → `git apply patches/*.patch`，31 个 life 文件 + 9 个 onebot 文件与 `overlay/` 逐字节一致（0.2.1 重新实测）。

尚未在仓库自动化测试中验证 / 上游限制：

- 真实 QQ 一轮的端到端模型提炼质量、延迟、证据字段遵循率与真实情绪写回；
- 真实 DSH 重载后两插件 Symbol 通道握手、有运行中回合时纠正取消的真实宿主行为；
- 真实群聊回合（仓库默认 `groupAllowFrom: []`）；
- 真实 QQ 群邀请事件：LLBot / 其它 OneBot 实现对 `request` 事件的字段与 `flag` 有效期差异未实测；`approve: true` 是否会被服务端拒绝只靠日志观察；
- 群聊主动插话在真实节奏下的表现：小时额度是否够用、模型对 `[[不回]]` 的遵循率、旁听回顾是否会被群友误解为“在偷听”；
- 收到任务先回执的真实运行：真实模型路由能否稳定给出 10–40 字、是否会被原消息带偏、真实首响延迟与额外 token 成本、适配器对 6 秒中止信号的反应、真实 QQ 上回执与主回合中间消息的到达顺序、设置页关闭后的持久化，均没有端到端验证；离线只覆盖被提取的生成函数与静态接线。
- “兴趣词实时读取 Life 兴趣画像”这一能力**当前未接线**（见 §6.1），因此没有对应测试；
- 非 Windows、非 LLBot 的其它 OneBot 实现；
- 在其它 Windows 环境用 GitHub 的 ubuntu/windows CI 尚未实际运行过（本机只离线跑过 `check-all`）。

## 8. 安全模型与注意

- 这是面向个人自托管 DSH 的参考实现，不是多租户隔离系统；能读本机 profile 的人也能读 `qq-bridge.sqlite` 与旧 JSON 备份。
- Symbol 通道是同进程约定，不是安全沙箱；若未来拆进程/worker，需要改为 RPC 或本地鉴权服务。
- 规则守门不是数据防泄漏 DLP；不要向机器人存储密码、证件、金融凭据等。
- 群聊中模型仍能看到全局 persona；群只获得群自己的短日志，但 `chat` 预设仍可调用公开 web 工具（请知悉）。
- 任何自动主动消息都可能打扰主人；默认限额可按配置调整或关闭 `qqOwnerProactiveEnabled`。
- 收到任务先回执默认开启，每条走普通派发的消息会多一次独立模型调用并把该条正文（截断 2000 字符）再次发给当前聊天模型路由；回执是未经额外守门的模型输出，可能复述原消息片段。不需要请设 `taskReceiptEnabled: false`。
- 更完整的威胁模型与残余风险见 [SECURITY.md](SECURITY.md)。
