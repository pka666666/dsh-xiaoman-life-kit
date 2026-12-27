# DSH 小满 life 扩展套件（非官方）

把 **DeepSeek Harness（DSH）** 上两个独立社区插件——[`dsh-dafeiyu-life`](https://www.npmjs.com/package/dsh-dafeiyu-life) 与 [`dsh-onebot-qq`](https://github.com/mario841859784/dsh-onebot)——接到一起的一组实验性扩展：

**同一份角色文件 + 共享的生活记忆/情绪/反思 + 隔离的 QQ 群聊记忆 + 可审计的保守记忆守门 + SQLite 持久化的 QQ 桥。**

> ⚠️ 这是非官方社区实验参考实现，不是腾讯/DeepSeek/上游作者官方功能。直接改上游安装文件的 drop-in overlay，升级上游前请先看兼容性与回滚说明。欢迎提 Issue / PR 帮我们把它做得更干净、更安全、更好用。
>
> 版本变化、已验证/未验证项与已知限制见 [CHANGELOG.md](CHANGELOG.md)。

## 特性

### 1. 唯一角色文件（single source of truth）

- `dsh-persona-dafeiyu` 原生支持 `personaFile`：全局主会话/QQ 主提示直接读一份 Markdown。
- life 补丁新增 `personaFile`：每次加载/热刷新读取**同一个文件**，解析核心人设与世界观背景；清空 `config.json` 内联副本和 personas.json 导入副本，不再维护两份小满。

### 2. 保守记忆守门（life-memory）

在 life 原有存储/衰减之上加一层可关闭、可回滚的过滤：

- 来源分层与敏感内容分类；敏感内容不进入普通长期记忆/可衰减经历/反思原文，审计只写哈希和分类；
- 小满自己的推断/反思召回时标注“未独立核实”；
- 旧库高风险条目读时过滤；
- `forgetEpisodes` 与级联遗忘：长期事实 ↔ 原始经历双向闭包；向量索引待清理队列，重启补偿。

### 3. QQ ↔ life 共享通道（主人私聊）

`dsh-onebot-qq` 继续做 QQ 传输（OneBot 11 / LLBot 实测），life 提供“脑子”和“生活”：

- **读**：主人 QQ 私聊每轮动态带上 life 当前声音（人设、成长风格、情绪、关系、最近 QQ 摘要）及预取的长期记忆 / QQ 私有经历；
- **写**：
  1. 正常主人私聊回合写入最多 40 轮的 QQ 摘要日志，进入 life 的私有上下文；
  2. 明确稳定事实触发词 → 经守门写同一长期记忆；
  3. 每轮异步模型语义提炼（最多 2 条**带主人原话连续子串证据**的稳定记忆）→ 同一长期记忆；同时更新小满自己的当前情绪（幂等事件键，固定枚举 + 1–3 整数强度）；
  4. 每轮写入 `private-social / owner-private` 可衰减经历，进入 life 原有反思候选、衰减、级联遗忘与人格证据门控。
- **持久化（v3）**：主人日志、各群日志、主动分享 outbox 落同一个 `memory-policy/qq-bridge.sqlite`（`node:sqlite`，WAL）。第一次打开自动导入旧版三个 JSON 文件，之后以 SQLite 为准；回合按 `turn_key` 幂等；outbox 是 `pending → sending → sent / pending(退避重试)` 状态机，带租约、启动回收、指数退避（封顶 30 分钟）与已发送 id 去重；
- **情绪与业务备份兼容（2.8.7）**：上游 2.8.7 放行了主会话合法的 `main-session` 情绪来源；overlay 沿用该修复，并把自己的 `qq-owner` 来源加入业务备份校验白名单——否则 QQ 私聊触发小满情绪变化后，手动/每日业务备份会报“情绪历史不合法”。来源枚举仍保持封闭，未知来源继续拒绝；
- **证据守门**：语义提炼返回的每条 memory 必须带 `evidence`，且 `evidence` 必须是主人原话清洗后的连续子串；改写、只出现在小满回复里、缺失证据、问句一律拒绝并计入 `semanticRejected`；
- **主动分享**：life 反思产生新长期记忆时入队，冷却/每日上限/敏感过滤后通过 onebot 只发主人私聊；出口走 Symbol 通道绑定到管理员 QQ；
- **群聊隔离**：白名单群只读写本群自己的最近 20 轮日志，不读主人私聊或 life 私密状态；群用收敛 `chat` 预设、只响应 @/回复、硬禁普通成员 `qq_*` 工具、限流、独立群规提示。默认 `bystanderEnabled: false`（不旁听插话）。
- **群聊主动插话（可选，按兴趣档位限额）**：打开 `bystanderEnabled` 后，未被 @ 的群消息先进每群旁听缓冲，命中触发条件才开一次回顾回合。`bystanderHourlyHighLimit`（非常感兴趣）与 `bystanderHourlyNormalLimit`（一般感兴趣）按 60 分钟滑动窗口限制**实际发出的**主动回复条数（每次发送前预占、发送失败/`[[不回]]`/空文释放，`0` = 不限额，默认 0）；`bystanderCooldownMinutes` / `bystanderDailyLimit` 可设为 0 关闭；`bystanderInterestOnly: true` 时普通提问与“群里热闹”不再触发，只按唤醒词与兴趣词。兴趣词目前**只来自 onebot 配置** `bystanderHighTopics` / `bystanderTopics`（详见更新日志 0.2.0 的已知限制）。
- **群邀请自动同意（只认白名单群）**：`connection.js` 把 OneBot `post_type === 'request'` 事件抛给插件入口，`index.js` 的 `onRequest` 只对 `request_type: 'group'` + `sub_type: 'invite'` 且群号满足 `groupPolicy: 'open'` 或 `groupPolicy: 'allowlist'` + `groupAllowFrom` 命中的邀请调用 `set_group_add_request(approve: true)`；friend 请求、入群申请和其它 request 一律忽略，非白名单群只写日志。**不校验邀请人身份**——任何人把机器人拉进白名单群都会自动同意，所以 `groupAllowFrom` 请保持最小集合。
- **收到任务先回执（`taskReceiptEnabled`，默认开启）**：普通 QQ 消息进入派发时，先用一次独立的轻量模型调用按消息内容生成一条简短回执（如“收到，我这就去看看”），先发回执，再把任务交给主代理；主任务完成后照常发最终回复。模型路由取当前聊天 agent 的模型（取不到时回退默认模型），请求带 `maxTokens: 128`、`temperature: 0.5` 和 6 秒 `AbortController`；生成失败只记日志并发送兜底文案 `收到，我这就看看，弄完回你～`，不拦主流程。只对普通派发路径生效：忙碌回合被 `steer`/排队的消息、旁观回顾、`/retry`、合成问候、注入回合、斜杠命令不发也不补发。**默认开启意味着每条合格消息多一次模型调用和一条回执**；不想多打扰或多花 token，请在设置页关闭「收到任务先回执」或在 onebot 配置里写 `taskReceiptEnabled: false`。机制、已验证范围与未验证项见 [docs/DESIGN.md](docs/DESIGN.md) §5.1 与 [CHANGELOG.md](CHANGELOG.md) 0.2.1。

### 4. 跨插件 Symbol 通道（替代 `globalThis` 字符串桥）

`lib/qq-bridge-channel.mjs`（两个包各一份、同一个 `Symbol.for` 键）挂冻结对象，不出现在 `Object.keys` / JSON 里；onebot 侧把发送出口绑定到管理员 QQ（`bindOwnerTransport`），life 只认这一条绑定，卸载时只释放自己那一份。绑定后 life 只接受 `dm:<ownerQQ>` / `private:<ownerQQ>` 两种私聊键（dsh-onebot 传的是后者）。

### 5. 主人显式纠正取消

管理员在运行中的会话发“不对 / 等等 / 别回 / 撤回 / 我说错了 / 刚才那句不算”等短口令（≤24 字、纯文本）时，入站层直接取消该会话在途回合：`agent.cancel({ kind: 'user' })`、清 loop 残料与排队角色位、停止 deferred 补发跟踪、放弃未答的 foreground 问题；该口令不再进入模型。普通群成员和带媒体/引用段的消息不会触发。

### 6. 每日记忆文件备份（内置于 life 插件 · 可在设置里配置时间与位置）

life 管理中心「数据备份」里新增「🗂️ 记忆文件每日备份」：开关、每天备份时间（HH:MM）、记忆文件备份目录（本机绝对路径，保存时自动验证可写）、保存并应用、立即备份一次、刷新状态。

- **插件进程内调度**：life 每 30 秒检查一次（挂载 15 秒后先检查一次）；到设定时间且当天还没尝试过就执行一次；如果到点时 DSH 没开，下一次可用时补跑一次；状态写入 `<stateDir>/memory-files-backup-state.json`（最近尝试/成功时间、结果、备份目录、失败原因）。
- **设置字段**：`memoryFilesBackupEnabled / memoryFilesBackupTime / memoryFilesBackupDirectory` 在 Config schema（默认 `false / '04:00' / ''`）、插件 config.json 与 DSH 原生设置镜像里生效；经 `/api/bili-duty/data-backup/memory-files/settings` 保存（同源本机校验 + `requireBackupDirectory` 可写验证），不会改动业务备份的目录。
- **备份内容**：动态按数据目录生成 25 个源——life-memory（含 episodic SQLite、archive、details、情绪、候选等）、long-term-memory、memory-policy（含 QQ 桥 `qq-bridge.sqlite`）、personality-evolution、social-relationships、life-episodes、life-episode-sessions、life-decision-traces、life-agent-events、life-opportunities、life-shared-bili-links、embedding-memory-index、main-session-memory.json、autonomous-planner.json、meme-memory.sqlite3、persona-memory、人设 Markdown 等；输出到 `<目录>/<YYYY-MM-DD_HHmmss>/files/...` + `manifest.json`（字节数、sha256、方法、跳过项、错误）。
- **保留最近 N 天**：设置里新增「保留最近天数」`memoryFilesBackupKeepDays`（默认 30，可设 1–3650，含今天）。每次备份成功后、以及保存设置时，自动删除目标目录里早于保留窗口的 `YYYY-MM-DD_HHmmss`（含 `-2` 等重名后缀）日期备份目录；手动创建的其他目录一律不碰，备份失败时不会删旧备份。
- **一致性**：SQLite 用 `node:sqlite` 在线 `backup()` 生成完整单文件快照（含 WAL 未 checkpoint 数据），不直接拷 `-wal/-shm`；先写 `.staging-*` 再原子改名；并发锁 + 陈旧锁回收。

详见 [docs/MEMORY_BACKUP.md](docs/MEMORY_BACKUP.md)。`scripts/memory-backup.mjs` 保留为可选独立 CLI（手动运行/旧式 Windows 任务，通常不需要），核心逻辑在 `lib/memory-files-backup.mjs`。

### 7. 发布门禁

- `scripts/check-all.mjs`：语法检查 → 隐私扫描 → 全量离线测试；
- `scripts/privacy-scan.mjs`：扫描本机用户路径、私钥头、高置信 API 令牌、凭据赋值、带密码 URL 与文档里的疑似真实 QQ/群号；
- `scripts/make-patches.mjs`：从上游解包目录重新生成 `patches/*.patch`；
- `.github/workflows/ci.yml`：ubuntu-latest + windows-latest、Node 24 跑 `check-all`（本机未实际跑过 Actions）。

## 目录

```text
overlay/
  dsh-dafeiyu-life/           可直接覆盖安装的已修改文件（基于 2.8.7）
    lib/qq-owner-bridge.mjs   QQ ↔ life 共享桥（v3：SQLite / 证据守门 / Symbol 通道）
    lib/qq-durable-store.mjs  SQLite WAL 持久层：日志、群日志、outbox 状态机、旧 JSON 导入
    lib/qq-extraction-guard.mjs  语义提炼守门纯函数（证据子串 / 情绪 / 摘要）
    lib/qq-bridge-channel.mjs Symbol 通道（与 onebot 侧同源）
    lib/data-backup.mjs       2.8.7 上游备份校验 + 放行 qq-owner 情绪来源（否则 QQ 情绪写回后业务备份会报“情绪历史不合法”）
    lib/memory-files-backup.mjs 记忆文件每日备份核心（源列表/配置/SQLite 快照/manifest/到期判定/状态）
    lib/management-console.html / management-console.js  数据备份页新增「记忆文件每日备份」设置面板
  dsh-onebot-qq/              可直接覆盖安装的已修改文件（基于 0.12.1）
    lib/bridge.js             life 接线、纠正取消入口、旁观/主动回复出口按实际发送预占额度、收到任务先回执（TASK_RECEIPT_FALLBACK / dispatchFollowup）
    lib/bystander.js          群聊旁观：触发档位、每小时额度、兴趣词解析
    lib/client.js             设置页字段（兴趣触发模式/两档小时额度/旧词表/收到任务先回执）
    lib/connection.js         request 事件（好友/群邀请/入群申请）分发：新增 onRequest
    lib/index.js              传输绑定到 Symbol 通道、群邀请自动同意（白名单判定）、回执生成 generateTaskReceipt
    lib/interim.js            终稿发送完成后释放主动回复的活跃档位
    lib/settings-remote.js    设置读写范围（小时额度 0–100；冷却/每日上限可为 0；taskReceiptEnabled 默认 true）
    lib/correction-cancel.js  显式纠正/撤回口令判定与取消
    lib/qq-bridge-channel.mjs Symbol 通道
patches/
  dsh-dafeiyu-life.patch      上游 npm 包 2.8.7 → overlay 的完整 unified diff（含新增模块）
  dsh-onebot-qq.patch         上游 npm 包 0.12.1 → overlay 的完整 unified diff（含新增模块）
examples/
  personas/xiaoman-full.md    小满人设示例（可替换成你自己的角色）
  prompts/xiaoman-qq-group-prompt.md
  config/                     人设/QQ 配置示例（均为占位符，绝不含真实凭据）
scripts/
  install-overlay.mjs         把 overlay 复制到本机 DSH profile（自动备份到 node_modules 外）
  privacy-scan.mjs            发布前隐私/凭据扫描
  check-all.mjs               语法 + 隐私扫描 + 全量离线测试
  make-patches.mjs            上游解包目录 → patches/*.patch
  memory-backup.mjs           可选独立 CLI（核心逻辑来自 lib/memory-files-backup.mjs；自动备份已内置 life 插件）
test/                         零外网、零真实 QQ/存储的离线测试
docs/DESIGN.md                架构、数据流、安全边界与已知取舍
docs/SECURITY.md              威胁模型、残余风险与发布检查
docs/MEMORY_BACKUP.md         每日记忆文件备份的配置、命令、布局与恢复说明
CHANGELOG.md                  版本更新日志（含已验证 / 未验证项与已知限制）
third_party/                  上游许可证与出处
```

> `patches/` 是针对上游 npm 包 2.8.7 / 0.12.1 的完整 diff（含新增的 SQLite 持久化、证据守门、Symbol 通道、纠正取消、群聊额度、群邀请与收到任务先回执模块），方便 review；仍以 `overlay/` 为安装来源。补丁按 **LF 归一**后的上游生成（上游 `dsh-dafeiyu-life/index.js` 发布包是 CRLF）：把官方 tarball 解包、换行转 LF 后 `git apply patches/dsh-onebot-qq.patch` 能逐字节还原 `overlay/`。升级上游前请用 `node scripts/make-patches.mjs --life-upstream <dir> --onebot-upstream <dir> --write` 重新比对并重新生成。`overlay/` 里的文本文件统一 LF，与安装目录只有换行符差别。

## 快速开始（手动 / 自担风险）

环境：Node.js ≥ 24（`node:sqlite` 内置）、DSH desktop profile 已安装：

- `dsh-dafeiyu-life@2.8.7`
- `dsh-onebot-qq@0.12.1`

推荐先复制整个 profile 或备份两个插件目录。overlay 只包含改动文件，不改上游依赖和静态资源。

```powershell
# 1) 查看将覆盖哪些文件（默认 dry-run）
node scripts/install-overlay.mjs --profile "$env:DSH_PROFILE_DIR"

# 2) 真正安装：自动先把旧文件备份到 <profile>/life-kit-backup/<timestamp>/
node scripts/install-overlay.mjs --profile "$env:DSH_PROFILE_DIR" --apply
```

也可以直接手动把 `overlay/dsh-dafeiyu-life` 与 `overlay/dsh-onebot-qq` 下的文件复制到对应 `node_modules/<包名>/` 同名位置。应用后需要完整退出并重启 DSH（或经插件管理器可靠重载）。两个插件必须**一起**换成带 Symbol 通道的新版本（旧版字符串全局桥已被移除）。

接着按示例配置：

1. [examples/config/persona.patch.example.yml](examples/config/persona.patch.example.yml)：全局 persona 插件读共享 Markdown；
2. [examples/config/life.qq-share.example.json](examples/config/life.qq-share.example.json)：`bili-duty/config.json` 中需要合并的字段（路径换成你的）；
3. [examples/config/onebot.patch.example.yml](examples/config/onebot.patch.example.yml)：`cordis.patch.yml` 的 `dsh-onebot` 配置，替换 `<OWNER_QQ>`、`<GROUP_ID>`、`<WORKSPACE>`、`groupAllowFrom`；**不要提交真实 accessToken**；
4. 群聊需要先把机器人 QQ 拉进群，再把群号填进 `groupAllowFrom`，默认空数组意味着所有群仍拒绝（也不会自动同意任何群邀请）；进了白名单之后，任何人邀请机器人进这些群都会被自动同意。

## 本地测试与门禁

```powershell
node --test test/*.test.mjs      # 62 项离线测试（12 个测试文件）
node scripts/check-all.mjs       # 语法检查 + 隐私扫描 + 全量测试（CI 跑这个）
node scripts/privacy-scan.mjs --list   # 只跑隐私扫描；--json 可机读
```

测试全部离线：临时目录 + 假模型响应 + 假 chat/agent + 临时 SQLite，不访问网络、不连接真实 QQ、不读取真实存储。

## 安全与隐私（请先读）

- **不要提交真实配置**：DSH profile 的 `cordis.patch.yml`、`bili-duty/config.json`、`personas.json`、日志、人设私有内容等可能含 accessToken、QQ号、平台 UID、私聊或记忆。
- **QQ 私聊日志是明文的**：非敏感回合原文存放在 `memory-policy/qq-bridge.sqlite`（及 WAL/SHM 文件）里；敏感分类命中时不落原文。它不是端到端加密，也不是经过正式安全审计的隐私保证。旧版 JSON 文件首次导入后仍留作回滚备份，确认不需要可自行删除。
- **分类器是规则启发式，可能漏检/误检**；`evidence` 子串校验能挡住编造/改写，但判断不了是不是玩笑。重要秘密不要交给任何机器人。
- **语义提炼会把一轮对话（截断后）发给已配置的 life 模型路由**；不需要该功能可改配置/去掉调用。
- **outbox 至少一次**：已发出但未写回完成状态的消息，在租约回收后可能重发一次（详见 `docs/SECURITY.md`）。
- **不是操作系统沙箱**：Symbol 通道防枚举/误用，不对抗同进程恶意代码；真实权限边界是 DSH preset/工具注册与入站白名单。
- QQ 是第三方 OneBot/LLBot 接入，存在账号风控；建议专用小号、只加可信群、白名单从空开始，不开放本地文件/终端给群聊成员。
- 直接覆盖 `node_modules` 与同进程通道属于原型做法，不是稳定上游 API；升级任一上游可能失效，需要重新审查补丁。

更完整的威胁模型、残余风险与发布检查见 [docs/SECURITY.md](docs/SECURITY.md)，数据流与取舍见 [docs/DESIGN.md](docs/DESIGN.md)。

## 目前还希望继续优化的点

1. **从 node_modules overlay 升级为上游友好的 DSH 插件/扩展点**：Symbol 通道已经比 `globalThis` 字符串桥干净，但仍是同进程私有约定；life 还没有公开的频道 API，希望抽成稳定服务/事件总线。
2. **宿主级交付票据**：纠正取消目前只做桥接层的 `agent.cancel` 与本地队列清理；还没有把每条回复绑定到源 `messageId / turnId` 的严格票据（需要宿主回合事件里带稳定 turn 标识），也还不能撤回已提交进宿主队列的消息。
3. **outbox 端到端去重**：当前是发送前去重 + 至少一次语义；若 OneBot 能返回可核对的发送回执/消息 id，可进一步做回执级去重。
4. **语义提炼可靠性**：已有原文子串证据校验与离线回放用例；还需评估真实模型对 `evidence` 字段的遵循率，可补小模型分类/批量合并/质量评估。
5. **人格成长的私密证据**：QQ 主人私聊已进入 life 反思候选，但上游人格成长对 private-social 证据非常保守，通常只能影响记忆/认识，未必形成 trait；需要更严谨且不被几句话操纵的设计。
6. **群聊隔离的长期记忆**：目前只有每群 20 轮短日志（SQLite）；如何做不泄露主人私密的跨群认人/群内长期记忆仍未做。
7. **安全审计与可移植性**：规则守门、提示注入、宿主工具权限、跨平台（非 Windows / 非 LLBot）需要真实环境验证；overlay 仍锁定 life 2.8.7 / onebot 0.12.1。

如果觉得思路有用，欢迎 Star、提 Issue、发 PR，或者指出我们哪里设计错了——尤其是隐私和上游维护性问题。

## 许可与署名

- 本仓库原创的 QQ↔life 桥接、持久层、语义守门、Symbol 通道、纠正取消、隐私扫描、测试与文档：MIT（见 [LICENSE](LICENSE)）。
- `overlay/dsh-dafeiyu-life/` 是 [dsh-dafeiyu-life 2.8.7](https://www.npmjs.com/package/dsh-dafeiyu-life)（MIT）的修改衍生文件，保留上游版权；见 [third_party/dsh-dafeiyu-life.LICENSE](third_party/dsh-dafeiyu-life.LICENSE)。
- `overlay/dsh-onebot-qq/` 是 [dsh-onebot-qq 0.12.1](https://github.com/mario841859784/dsh-onebot)（BSD-3-Clause）的修改衍生文件（含对群聊旁观额度、群邀请自动处理、收到任务先回执等本地补丁的同步），保留上游版权；见 [third_party/dsh-onebot-qq.LICENSE](third_party/dsh-onebot-qq.LICENSE)。
- 设计上参考了社区项目 `agy-hakimipara` 的公开工程实践（原文证据、持久化状态机、隐私扫描、门禁等思路），**未复制其源码**；其许可为 PolyForm Noncommercial 1.0.0。
- 本套件与上述上游项目、DeepSeek、腾讯 QQ、NapCat/SnowLuma/LLBot 均无隶属或授权关系；所有第三方名称仅用于说明兼容性与出处。
