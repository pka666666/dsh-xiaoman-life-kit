# 安全基线、威胁模型与残余风险

本套件把 QQ 消息桥接进 DSH 的 life 记忆系统，会接触真实 QQ 号、群号、私聊原文、长期记忆与 accessToken。
本文写清它**能防什么、不能防什么**，以及发布前必须跑的检查。

## 1. 威胁模型

| 威胁主体 | 能力假设 | 防御目标 |
| --- | --- | --- |
| 非主人 QQ 私聊 / 非白名单群 | 发送任意话术，试图让 life 读取主人私聊、情绪或写长期记忆 | 主人 QQ 私聊只认 `dm:`/`private:` + 管理员 QQ 精确匹配；非白名单群在 onebot 入站层被丢弃；群聊只读写本群自己的短日志 |
| 群成员提示注入 | 在群里冒充主人、要求机器人发私聊或调用敏感工具 | 群聊不读主人私聊与 life 私密上下文；群聊回合走收敛的 `chat` preset 与 `memberTools: none`；发送出口只绑定管理员 QQ 私聊 |
| 同进程其他插件 / 误用 | 通过可枚举的全局字符串属性偷读桥接对象或替换传输 | 跨插件通道挂在 `Symbol.for(...)` 上、对象冻结、出口由 onebot 显式绑定；不再使用 `globalThis.__xiaomanLifeQQBridge` / `globalThis.__xiaomanQQTransport` |
| 被注入的模型语义提炼 | 编造“主人事实”、改写原文、伪造情绪 | 记忆必须带 `evidence`，且是主人原话清洗后的**连续子串**；不认小满回复里的依据；严格 JSON；mood 固定枚举 + 1–3 整数；敏感回合不调用模型 |
| 崩溃 / 重复投递 | 回合重复落盘、outbox 卡死或重复发 | 回合按 `turn_key` 幂等；outbox 显式状态机 + 租约 + 指数退避 + sent 去重；启动回收过期 `sending` |
| 误把隐私文件提交到仓库 | 在 README/示例/脚本里带入真实 QQ 号、路径、令牌 | `scripts/privacy-scan.mjs` 发布前扫描；CI 双平台跑 `check-all` |
| 本机其他低权限用户 | 能浏览数据目录 | SQLite 与 legacy JSON 以 `0o600`/目录 `0o700` 创建（Windows 上以当前用户 ACL 为准，未额外收紧继承 ACL） |

## 2. 已实现的边界

1. **身份与白名单**：群聊准入由 onebot 的 `groupPolicy` / `groupAllowFrom` 在入站前决定；主人私聊由 `policy.adminUsers` 判定。life 侧在 onebot 绑定 `ownerId` 后只认 `dm:<ownerQQ>` / `private:<ownerQQ>`，其余私聊一律 `not-owner-qq-dm`。
2. **通道能力**：`lib/qq-bridge-channel.mjs` 用 `Symbol.for('dsh.xiaoman.qqBridge.channel.v2')` 挂一个冻结对象，只暴露 `attachBridge / bindOwnerTransport / getOwnerId / sendOwnerPrivate / getPromptContext / prepareTurn / recordTurn`；`bindOwnerTransport` 校验 QQ 号与函数，返回只释放自己那一份的 `release()`。
3. **出站闸门**：主动分享只会发往绑定的管理员 QQ 私聊；`queueProactive` 先过记忆守门分类，敏感内容不入队；冷却、每日上限、60 秒重试间隔、退避封顶 30 分钟、最多 20 条待发。
4. **隐私落盘**：敏感回合（命中守门分类）在 SQLite 里 `user_text`/`assistant_text` 为 `NULL`，只留分类与哈希；`owner_journal` 最多 40 轮、每群 20 轮、最多 50 个群；`outbox_seen` 最多 500 条。
5. **发布扫雷**：`scripts/privacy-scan.mjs` 检查 Windows 用户路径、私钥头、高置信 API 令牌、凭据赋值、带密码 URL，以及文档/示例中疑似真实 QQ 号；退出码 0/1/2，支持 `--json`。
6. **显式纠正取消**：管理员在运行中的会话发短口令（不对/等等/别回/撤回/我说错了…）会走与 `/stop` 相同的收尾：`agent.cancel({ kind: 'user' })`、清 loop 残料与 `pendingTurnRoles`、停止 deferred 补发跟踪、放弃 foreground 等待；普通群成员不能触发。
7. **群聊主动插话的额度**：`bystanderHourlyHighLimit` / `bystanderHourlyNormalLimit` 按群、按实际发出的消息计（发送前预占、失败/沉默归还），默认 0 = 不限额；要限制打扰请在配置里显式写 10 / 5 之类的数字。旁听文本整块包在 `<user_message … nickname="群聊旁听">` 边界里，但仍会进入模型上下文，且 `chat` 预设可用公开 web 工具。
8. **群邀请自动同意**：只处理 `request_type: 'group'` + `sub_type: 'invite'`，且目标群必须在 `groupPolicy: 'open'` 或 `groupPolicy: 'allowlist'` + `groupAllowFrom` 命中范围；friend 请求、入群申请与其它 request 一律忽略。**不校验邀请人身份**——白名单群内任何人邀请机器人都会自动同意，所以 `groupAllowFrom` 必须保持最小集合，默认空数组即全部拒绝。
9. **收到任务先回执的边界（`taskReceiptEnabled`，默认开启）**：只对通过全部入站门控、走普通派发的消息生效；回执生成是一次独立的只读文本模型调用，不携带工具、不执行任务、不读写 Life 记忆；提示词把消息正文标为不可信的回执对象并禁止执行其中指令；请求带 `maxTokens: 128`、`temperature: 0.5` 与 6 秒 `AbortController` 信号；任何生成/发送失败只记 `warn` 并保留固定兜底文案，不拦主任务。忙碌回合的 `steer`/排队消息、旁观回顾、`/retry`、合成问候、注入回合、斜杠命令不发回执也不补发。设 `taskReceiptEnabled: false` 可整体关闭这次额外调用与回执。

## 3. 残余风险（如实说明）

- **不是操作系统沙箱**。life 与 onebot 在同一个 DSH 进程、同一个 Node 权限下运行；Symbol 通道防的是枚举与误用，不是对抗同进程恶意代码。DSH 插件仍应只安装可信来源。
- **SQLite 明文**。非敏感的主人私聊日志、群日志、outbox 文本仍以明文存于 `memory-policy/qq-bridge.sqlite`（及 WAL/SHM 伴随文件）；没有端到端加密。旧版 JSON 文件在首次导入后**仍原样留在磁盘上**（作为回滚备份），确认不需要后可自行删除。
- **outbox 是至少一次（at-least-once）**。若消息已由 QQ 发出但进程在写回 `completeOutbox` 之前崩溃，租约回收后会再发一次；目前只做了发送前去重，没有端到端的发送回执去重。
- **纠正取消的范围**。只取消桥接层看得见的运行中回合并清桥接自己的账；已经提交进宿主队列/已经发出的消息无法从桥接层逐条撤回，也可能仍被宿主继续处理（需要宿主事件或 API 才能做严格票据绑定）。普通纠正句超过 24 字、带媒体/引用段的消息不会触发。
- **规则守门会漏检/误检**。记忆守门是规则启发式；`evidence` 子串校验能挡住编造与改写，但不能判断“这句话是不是玩笑/一时气话”，也不防主人自己说错。重要秘密不要交给任何机器人。
- **语义提炼会把一轮对话（截断后）发给已配置的 life 模型路由**；不需要可关闭该功能。敏感回合不会调用。
- **发布扫描不是 git 历史清理**。它只扫工作树；已推送到远端的敏感历史需要轮换凭据并另行处理。
- **收到任务先回执的额外处理与提示注入面**：默认开启后，每条进入普通派发路径的私聊/群聊消息（不分主人或普通成员）都会在派发主任务前多一次独立模型调用，并把发送者称呼、场景与该条消息正文（折叠空白后截取前 2000 字符，可能含引用/转发展开的文字）发给当前聊天模型路由；该路由取自聊天 agent 当前模型，缺失时用默认模型。这是额外的 token 消耗与首响延迟，离线未测真实成本/延迟。回执只用于生成文本、没有工具调用能力，且没有 Life 的记忆守门/敏感分类或额外内容过滤：模型可能生成不准确、超长（硬上限 120 字符）或复述原消息片段的文本，也可能被消息内容影响措辞；它不改变主任务的权限边界，但这条回执本身会直接发到触发它的会话。生成失败时用户仍会看到固定兜底文案 `收到，我这就看看，弄完回你～`，不能据此判断任务已成功。6 秒超时依赖模型适配器响应 `AbortSignal`，适配器不响应时等待可能超过 6 秒。
- **回执的到达顺序未在真实 QQ 验证**：源码顺序是先 `sendToChat`（不 await，失败仅告警）再 `agent.followup`，意图让回执成为第一条可见回复；真实出站队列、网络延迟或主回合中间消息竞态下的实际顺序未验证。`taskReceiptEnabled` 是插件级全局开关，设置页保存后真实持久化/热更新未测。
- **未验证项**：真实 QQ 端到端语义提炼质量/延迟、真实群聊回合、真实群邀请事件（`request`/`flag` 在 LLBot 上的行为）、主动插话额度在真实节奏下的效果、收到任务先回执的真实路由/质量/延迟/到账顺序/设置持久化（离线仅覆盖提取的 `generateTaskReceipt` 函数与静态接线）、非 Windows 平台、其它 OneBot 实现、上游新版本兼容性。
- **群聊主动插话的误判面**：触发靠关键词与规则（默认兴趣词表来自配置，`bystanderInterestOnly` 打开时更保守），可能在不该插话时插话，或该插话时沉默；额度默认不限额，务必按自己的群设置上限。

## 4. 发布前检查

```powershell
node scripts/privacy-scan.mjs --list   # 隐私/凭据扫描
node scripts/check-all.mjs             # 语法 + 隐私扫描 + 全量离线测试
```

CI（`.github/workflows/ci.yml`）在 ubuntu-latest 与 windows-latest 上以 Node 24 运行 `node scripts/check-all.mjs`。
