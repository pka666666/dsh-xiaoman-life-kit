# 安全基线、威胁模型与残余风险

本套件把 QQ 消息桥接进 DSH 的 life 记忆系统，会接触真实 QQ 号、群号、私聊原文、长期记忆与 accessToken。
本文写清它**能防什么、不能防什么**，以及发布前必须跑的检查。

## 1. 威胁模型

| 威胁主体 | 能力假设 | 防御目标 |
| --- | --- | --- |
| 非主人 QQ 私聊 / 非白名单群 | 发送任意话术，试图读取主人私聊、情绪、长期记忆或触发高权限电脑操作 | 主人身份唯一取 `adminUsers`/`ONEBOT_ALLOWED_USERS` 合并列表的第一个 QQ 号；高权限 `/task` 只接受该号码的本人私聊；其他管理员也不能调用 `/task`；非白名单群在 onebot 入站层被丢弃；群聊只读写本群自己的短日志 |
| 群成员提示注入 | 在群里冒充主人、要求机器人发私聊或调用敏感工具 | 群聊不读主人私聊与 life 私密上下文；群聊回合走收敛的 `chat` preset 与 `memberTools: none`；发送出口只绑定管理员 QQ 私聊 |
| 同进程其他插件 / 误用 | 通过可枚举的全局字符串属性偷读桥接对象或替换传输 | 跨插件通道挂在 `Symbol.for(...)` 上、对象冻结、出口由 onebot 显式绑定；不再使用 `globalThis.__xiaomanLifeQQBridge` / `globalThis.__xiaomanQQTransport` |
| 被注入的模型语义提炼 | 编造“主人事实”、改写原文、伪造情绪 | 记忆必须带 `evidence`，且是主人原话清洗后的**连续子串**；不认小满回复里的依据；严格 JSON；mood 固定枚举 + 1–3 整数；敏感回合不调用模型 |
| 崩溃 / 重复投递 | 回合重复落盘、outbox 卡死或重复发 | 回合按 `turn_key` 幂等；outbox 显式状态机 + 租约 + 指数退避 + sent 去重；启动回收过期 `sending` |
| 误把隐私文件提交到仓库 | 在 README/示例/脚本里带入真实 QQ 号、路径、令牌 | `scripts/privacy-scan.mjs` 发布前扫描；CI 双平台跑 `check-all` |
| 本机其他低权限用户 | 能浏览数据目录 | SQLite 与 legacy JSON 以 `0o600`/目录 `0o700` 创建（Windows 上以当前用户 ACL 为准，未额外收紧继承 ACL） |

## 2. 已实现的边界

1. **身份与白名单**：群聊准入由 onebot 的 `groupPolicy` / `groupAllowFrom` 在入站前决定；主人私聊由 `policy.adminUsers` 判定。life 侧在 onebot 绑定 `ownerId` 后只认 `dm:<ownerQQ>` / `private:<ownerQQ>`，其余私聊一律 `not-owner-qq-dm`。
2. **通道能力（唯一实现）**：`<DSH_HOME>/shared/qq-bridge-channel.mjs`（仓库 `shared/qq-bridge-channel.mjs`）用 `Symbol.for('dsh.xiaoman.qqBridge.channel.v2')` 挂一个冻结对象，只暴露 `attachBridge / bindOwnerTransport / getOwnerId / sendOwnerPrivate / getPromptContext / prepareTurn / recordTurn / getGroupInterestProfile / describeQqImage`；`bindOwnerTransport` 校验 QQ 号与函数，返回只释放自己那一份的 `release()`。两插件包内 `lib/qq-bridge-channel.mjs` 只是同内容 re-export 垫片，安装脚本必须同时写入 `<DSH_HOME>/shared/`。
3. **出站闸门**：主动分享只会发往绑定的管理员 QQ 私聊；`queueProactive` 先过记忆守门分类，敏感内容不入队；冷却、每日上限、60 秒重试间隔、退避封顶 30 分钟、最多 20 条待发。
4. **隐私落盘**：敏感回合（命中守门分类）在 SQLite 里 `user_text`/`assistant_text` 为 `NULL`，只留分类与哈希；`owner_journal` 最多 40 轮、每群 20 轮、最多 50 个群；`outbox_seen` 最多 500 条。
5. **发布扫雷**：`scripts/privacy-scan.mjs` 检查 Windows 用户路径、私钥头、高置信 API 令牌、凭据赋值、带密码 URL，以及文档/示例中疑似真实 QQ 号；退出码 0/1/2，支持 `--json`。
6. **显式纠正取消**：管理员在运行中的会话发短口令（不对/等等/别回/撤回/我说错了…）会走与 `/stop` 相同的收尾：`agent.cancel({ kind: 'user' })`、清 loop 残料与 `pendingTurnRoles`、停止 deferred 补发跟踪、放弃 foreground 等待；普通群成员不能触发。
7. **群聊主动插话的额度**：`bystanderHourlyHighLimit` / `bystanderHourlyNormalLimit` 按群、按实际发出的消息计（发送前预占、失败/沉默归还），默认 0 = 不限额；要限制打扰请在配置里显式写 10 / 5 之类的数字。旁听文本整块包在 `<user_message … nickname="群聊旁听">` 边界里，但仍会进入模型上下文，且 `chat` 预设可用公开 web 工具。
8. **群邀请自动同意**：只处理 `request_type: 'group'` + `sub_type: 'invite'`，且目标群必须在 `groupPolicy: 'open'` 或 `groupPolicy: 'allowlist'` + `groupAllowFrom` 命中范围；friend 请求、入群申请与其它 request 一律忽略。**不校验邀请人身份**——白名单群内任何人邀请机器人都会自动同意，所以 `groupAllowFrom` 必须保持最小集合，默认空数组即全部拒绝。
9. **回执/首泡边界（0.3.0 最终版）**：旧的独立回执模型调用（`generateTaskReceipt`）、固定兜底句、6 秒中止、8 秒静默看门狗（`fastAck*`/`fast-ack.js`）与「模型先调 `qq_send_text` 预告」引导均已移除；`taskReceiptEnabled` 仅为废弃兼容键（schema 默认 false、不透传、不参与逻辑），设置页不显示。主人私聊真实来源消息由 `StreamFirstReply` 消费宿主瞬态 `agent/assistant-stream`：只发可见 `text-delta`，`reasoning-delta` 不外发，只有工具/推理无可见文字时**零发送不伪造回执**；已绑定回合的 active 票据不因新消息被取消，撤回/停止仍可拦截未送达片段。群聊/非主人/旁观/问候/`/retry` 不签发票据，走原 interim/最终回复。群图片/表情包经 `describeQqImage` 只接受群或主人私聊、失败返回原因、不读长期记忆/不授予工具；其描述作为不可信数据放进消息信封。
10. **`/task` 边界**：仅唯一主人本人私聊可启动。主人 QQ 号是生效 `adminUsers` 列表的第一个号码（配置项优先于 `ONEBOT_ALLOWED_USERS` 环境变量追加项）；必须同时满足 `private:<userId>`、发送者=该主人 QQ 号；列表中的其他管理员不获得高权限电脑控制权。任务从磁盘恢复时会重新校验 ownerId 与当前主人配置，不匹配的旧任务直接丢弃；启动执行前及 agent 创建后再次校验。群聊即使管理员、非管理员私聊、目标不匹配一律拒绝且不外溢提示。独立 `onebot-task-*` session 用配置的 unrestricted 预设+默认模型，**不装 QQ 工具、不占 chat↔session 映射**，结果只取可见 `text` 块主动发回原管理员私聊；全局并发 2/排队 8/超时 30 分钟/任务 8000 字/回传 3500 字。重启不重放运行中任务，防重复副作用；通知至多一次。任务状态文件按个人数据保护。
11. **群发送发后回查边界**：只在群 `send_msg` 纯文本遇到歧义错误时只读 `get_group_msg_history`（250/650ms、count 12、预算 4s）；按 bot 账号+群+时间窗+正文/引用指纹+未确认 ID 核对，命中按成功返回并触发正常发送后钩子，**绝不重发写请求**；永久 120/110/禁言/退群错误优先不回查并触发退避；媒体、历史不可用、形状不认识、两次未找到都保留原错误不自动重发；已确认 ID 有界 LRU 按账号+群隔离。
12. **群禁言/离群/120 退避边界**：只认目标为 bot 自身的 group notice；他人禁言/异常字段不改变状态；缺时长默认 5 分钟、所有退避封顶 24h，绝不永久静音。硬暂停只影响该群（入站派发/旁观/主动插话/出站都暂停，清空内存态队列/活跃期），私聊与其他群不受影响；解除后仍需一次真正的 `@机器人` 段才恢复主动发言。状态仅在内存，重载清空。
13. **热重载写句柄自愈边界**：`reload-doctor.js` 只对 runtime 名严格等于 `dsh-onebot` 的旧 fiber 调原生 `dispose()`，只对宿主 `ctx.agents` 中 `onebot-*` 遗留 Agent 调宿主自己的 `agentLoop.scope(id)` effect disposer；不碰伴生 `OnebotSettingsRemote`、主 GUI/主会话、其他插件；不伪造句柄、不删会话文件/映射；日志只写元数据到 `<media>/onebot/reload-doctor.log`，全程 try/catch+超时，不阻塞挂载。
14. **Life 额度边界**：`autonomousPlannerDailyLimit` 运行时硬上限 288→500（配置仍由用户自行设定，默认 24/预设不变），社交注意力 `autonomousSocialAttentionDailyLimit` 仍默认/钳制 288；管理页/设置校验/投影/就绪度/13 处 planner 钳制点一致。仅本机实例配置 350 属个人数据，不纳入仓库。

## 3. 残余风险（如实说明）

- **不是操作系统沙箱**。life 与 onebot 在同一个 DSH 进程、同一个 Node 权限下运行；Symbol 通道防的是枚举与误用，不是对抗同进程恶意代码。DSH 插件仍应只安装可信来源。
- **SQLite 明文**。非敏感的主人私聊日志、群日志、outbox 文本仍以明文存于 `memory-policy/qq-bridge.sqlite`（及 WAL/SHM 伴随文件）；没有端到端加密。旧版 JSON 文件在首次导入后**仍原样留在磁盘上**（作为回滚备份），确认不需要后可自行删除。
- **outbox 是至少一次（at-least-once）**。若消息已由 QQ 发出但进程在写回 `completeOutbox` 之前崩溃，租约回收后会再发一次；目前只做了发送前去重，没有端到端的发送回执去重。
- **纠正取消的范围**。只取消桥接层看得见的运行中回合并清桥接自己的账；已经提交进宿主队列/已经发出的消息无法从桥接层逐条撤回，也可能仍被宿主继续处理（需要宿主事件或 API 才能做严格票据绑定）。普通纠正句超过 24 字、带媒体/引用段的消息不会触发。
- **规则守门会漏检/误检**。记忆守门是规则启发式；`evidence` 子串校验能挡住编造与改写，但不能判断“这句话是不是玩笑/一时气话”，也不防主人自己说错。重要秘密不要交给任何机器人。
- **语义提炼会把一轮对话（截断后）发给已配置的 life 模型路由**；不需要可关闭该功能。敏感回合不会调用。
- **发布扫描不是 git 历史清理**。它只扫工作树；已推送到远端的敏感历史需要轮换凭据并另行处理。
- **流式首泡/回执类改动仍非端到端验证**：真实模型/QQ 下首段到达时序、多段/代码块切分、尾段重复或遗漏、已发首泡无法撤回（物理限制）、模型重写后整条重发导致用户可能看到两条语义相近的回答，均只在离线假流式帧与假出站验证；重载后无自然私聊长任务样本。没有可见文字时不发任何东西，因此不能把沉默当作模型已收到/正在处理。
- **`/task` 是显式高权限入口**：仅唯一主人（生效 `adminUsers` 列表第一位）本人私聊；其他管理员和群成员均无权调用。任务继承配置的 unrestricted 预设能力（取决于该预设）；使用者要自己确保发给 `/task` 的内容可信。任务状态文件可能含任务内容/结果摘要，按个人数据保护；进程崩溃恰在通知 claim 与发送间可能漏一条结果而非重复；运行中任务重启标失败不自动续跑。真实 `/task` 全流程只有离线假 agent 验证；本机安装版重载后该功能尚未被真实 `/task` 自然使用。
- **群发送回查/退避/自愈均保守且有边界**：回查只读历史、绝不重发写，确认条件严格；真实 LLBot 241/歧义错误与历史字段形状未实测，若历史接口异常只会保留原错误，不保证不重复已发出的消息（只保证不主动重发）。退避状态仅内存，热重载/重启后若平台仍禁言，需要再次 120 或 notice 才会重新退避；被踢/离群判定依赖 LLBot notice 字段。写句柄自愈依赖宿主内部 `agentLoop.scope` effect 结构，上游 DSH 升级可能失效；只清理启动时存在的旧 `dsh-onebot`/`onebot-*`，不处理其他占用。第一版清理曾误触伴生插件，已改严格全名并由宿主重建，设置页远程服务未单独 UI 验证。
- **群话题回溯/表情包/视觉**：话题历史与活跃期只在内存，重载清空；每次 @ 多带 ≤40 条/3000 字历史增加 token；表情包只能选 catalog 已登记 ID，catalog 文件按路径读取，敏感目录勿放进 catalog 根；图片识别失败/限流时明确注记不猜测，GIF 可能不支持；真实群采样有限。
- **未验证项**：真实 QQ 端到端语义提炼质量/延迟、真实群聊回合、真实群邀请事件（`request`/`flag` 在 LLBot 上的行为）、主动插话额度真实节奏、流式首泡真实到达/尾段、真实 `/task`、真实 241 回查与禁言/被踢 notice、真实群话题回溯/表情包/视觉、非 Windows 平台、其它 OneBot 实现、上游新版本兼容性。
- **群聊主动插话的误判面**：触发靠关键词与规则（默认兴趣词表来自配置，`bystanderInterestOnly` 打开时更保守），可能在不该插话时插话，或该插话时沉默；额度默认不限额，务必按自己的群设置上限。

## 4. 发布前检查

```powershell
node scripts/privacy-scan.mjs --list   # 隐私/凭据扫描
node scripts/check-all.mjs             # 语法 + 隐私扫描 + 全量离线测试
```

CI（`.github/workflows/ci.yml`）在 ubuntu-latest 与 windows-latest 上以 Node 24 运行 `node scripts/check-all.mjs`。
