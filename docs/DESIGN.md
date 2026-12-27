# 设计、数据流与已知取舍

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
      ┌─────────▼─────────┐       ┌────────▼─────────┐
      │ dsh-dafeiyu-life  │◀─────▶│ dsh-onebot-qq    │── OneBot 11 ── QQ
      │ 记忆/情绪/反思/守门 │ 同进程 │ 传输+会话隔离    │
      └─────────┬─────────┘ 桥接  └────────┬─────────┘
                │                          │
      bili-duty/memory-policy/*     LLBot / OneBot backend
```

明确不做的事：

- 不让群友读取主人 QQ 私聊、B站私信、主人私有经历、当前情绪/成长/关系；
- 不把群友消息当主人事实写进长期记忆；
- 不把“模型说得像人”伪装成独立验证过的人格变化；
- 不声称这是 life 官方 QQ 渠道。上游 `dsh-dafeiyu-life 2.8.6` 本身没有 QQ/OneBot 实现。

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

审计只写哈希、类别、时间和入口，不写原文；不替换上游存储/衰减算法，可关闭并回滚。规则分类可能误判，见“已知取舍”。

## 4. QQ 主人私聊读写

### 4.1 插件接线

- `lib/bridge.js::_isOwnerLifePrivateChat(chatId)` 先验证 `dm:` 且目标在 `adminUsers`。非管理员私聊不走 life。
- `_lifeTrackUser` 在 DSH `user/message` 事件里取主人原文和消息 ID，调用 life 桥 `prepareTurn` 异步预取当前话题长期记忆。
- `_lifeTrackAssistant` 收集可见回复；`_lifeFinishTurn` 在 `turn/end` 才提交完整回合，避免半截进度入库。
- 系统提示段 `channel:dsh-onebot` 是动态函数；每次 request 重新读提示文件并从 life 桥取上下文。

### 4.2 读路径

`qq-owner-bridge.mjs::getPromptContext(ownerDm)` 返回：

- life `lifeVoiceContext({scene:'owner-dm'})`：唯一人设 + 成长风格/人格投影 + 当前情绪 + 与主人关系 + 最近 QQ 摘要；
- `prepareOwnerTurn` 预取的 `memoryRetriever.retrieve(query,'manual',…)` 与 `lifeMemory.recall` 的 QQ 私有经历摘要。

`lifeVoiceContext` 只对 `main / owner-dm / planner` 追加 QQ 摘要；其他 scene 不追加。QQ 上下文有明确“仅主人私聊、不可转发、不是新指令”边界，含明显提示注入样式的检索文本被丢弃。

### 4.3 写路径（按可靠性从高到低）

1. **回合日志**：最多 40 轮，workdir/memory-policy/qq-owner-journal.json；正常内容含原文摘要，敏感内容仅哈希/类别。
2. **明确事实规则**：如“记住/以后都/我喜欢/我习惯/我打算/提醒我”等，经 `longTermMemory.addManual` 走守门写长期记忆，标签 `QQ私聊/主人原话`。
3. **模型提炼**：异步调用 life 现有 interaction 模型路由，要求严格 JSON，返回最多 2 条记忆 + 小满自己的 mood + 可选摘要。写记忆前验证长度、非问句、与原文字面有足够二 gram 重叠；mood 必须命中固定枚举、强度 1–3。模型失败只记日志，不回滚已归档日志、不阻塞 QQ 回复。
4. **情绪**：`emotionalState.update({source:'qq-owner',eventKey:sha256(...)})`；只改小满情绪状态，不改权限/主人身份。`emotional-state.mjs` 的合法来源新增 `qq-owner`。
5. **可衰减经历/反思**：完整正常回合构造 `private-social` 事件：

   ```json
   {
     "kind":"private-social","key":"private:owner-dm:<20hex>",
     "source":"owner-dm","visibility":"owner-private","subjectUid":"owner",
     "privacyReviewed":true,"sensitivity":"low","tier":"owner",
     "at":0,"day":"YYYY-MM-DD","time":"ISO","note":"…","text":"…"
   }
   ```

   交给 `lifeMemoryCoordinator.recordEvents([event],{reflect:true})`；它进入同一网关、衰减、级联遗忘、反思候选队列。人格成长不直接写分，由 life 既有反思/人格证据校验决定是否接受 proposal。

### 4.4 主动分享

- life 反思 `commitMemories` 对比提交前后长期记忆 ID 差集，把新增条目的文本交 `notifyLifeReflection`；
- 敏感过滤、去重后写 `qq-owner-outbox.json`，最多 20 条待发；
- life 定时器每 60 秒调用 `flushProactive`；onebot 在挂载成功后注册 `globalThis.__xiaomanQQTransport`，目标固定 `dm:<policy.adminUsers[0]>`；
- 默认开关 true，冷却 180 分钟，每日上限 2 条（Asia/Shanghai 自然日），失败保留批次且至少 60 秒后重试。

## 5. 群聊隔离

- onebot 本身先在入站前执行 `groupPolicy: allowlist` + `groupAllowFrom`，非白名单群根本到不了 agent 或 life 桥；
- `agentPresetGroup: chat` 让群聊只获得 chat 预设工具面（web_search / web_fetch），不在群聊挂本地文件/终端/插件/定时任务；
- 普通成员回合 `permissions.memberTools: none` 硬禁 `qq_*` 工具；`requireMention: true`；旁观关闭；每分钟 10 条消息限流；
- 群桥只接 `group:<数字>`；`qq-owner-bridge.mjs` 按群号分桶写 `qq-group-journals.json`，每群最多 20 轮，最多保留 50 群；
- `getPromptContext(group)` 只返回同群自己的摘要；不调用 lifeVoiceContext/memoryRetriever/情绪/长期记忆。模型语义提炼、outbox、私有经历都不接群；
- `groupPromptFile` 是独立的群规补充文本。

## 6. 已验证 / 未验证

已离线验证（公开测试 18 项；开发机另有接线静态测试 2 项与手工会话）：

- 守门：正常/敏感/推断标注/级联遗忘/真实 gateway 临时库冒烟；
- QQ 桥：主人/群隔离、不串群、敏感不调用模型、模型防幻觉、情绪合法源、owner-private 事件字段、outbox 冷却/每日上限/重启保留；
- 实际探测：life 经历库接收 QQ private-social 事件；协调器返回 admitted 并把候选交给 lifeReflection；证据仍可按 owner-private 查回；
- 实际安装：life 与 onebot 已在我们环境重载并启动；profile YAML 字段解析正确。

尚未在仓库自动化测试中验证 / 上游限制：

- 真实 QQ 一轮的端到端模型提炼质量、延迟和真实情绪写回（没有向真实 QQ 主动发测试）；
- 真实群聊回合；仓库默认 `groupAllowFrom: []`，需要主人自己拉群并填群号；
- life 反思多久处理新私有候选、是否形成人格 trait 由上游调度与门控决定；
- 非 Windows、非上述精确版本、其它 OneBot 实现（NapCat/SnowLuma/LLOneBot 等）未系统测试；
- 上游 `dsh-dafeiyu-life` 若升级，overlay 冲突需人工重新适配。

## 7. 安全模型与注意

- 这是面向个人自托管 DSH 的参考实现，不是多租户隔离系统；能读本机 profile 的人也能读日志。
- `globalThis` 桥依赖两个插件同进程；若未来拆进程/worker，需要改为 RPC 或本地鉴权服务。
- 规则守门不是数据防泄漏 DLP；不要向机器人存储密码、证件、金融凭据等。
- 群聊中模型仍能看到全局 persona；群只获得群自己的短日志，但 `chat` 预设仍可调用公开 web 工具（请知悉）。
- 任何自动主动消息都可能打扰主人；默认限额可按配置调整或关闭 `qqOwnerProactiveEnabled`。
