# 更新日志

面向两个上游包：`dsh-dafeiyu-life@2.8.7`、`dsh-onebot-qq@0.12.1`。版本号只描述本套件自己（`overlay/` + `scripts/` + `test/` + 文档），不代表上游。

每条都标了**验证方式**：`离线已验证` = 仓库内 `node scripts/check-all.mjs` 覆盖；`未验证` = 需要真实 QQ / 真实 DSH 环境才能确认，仓库里没有自动化证据。

## [0.2.0] - 2026-12-27

首个公开的完整版本。相对首次推送的 `0.1.0`（commit `99354e0`），补上了 QQ 持久层与证据守门、显式纠正取消、每日记忆备份、群聊主动插话与群邀请自动同意、发布门禁，以及把这套东西真正跑起来时在改的 `overlay/` 文件补齐。

### 新增

- **QQ 桥 v3 持久层**（`lib/qq-durable-store.mjs`，`node:sqlite` + WAL）：主人私聊日志、各群日志、主动分享 outbox 落同一个 `memory-policy/qq-bridge.sqlite`；回合按 `turn_key` 幂等；outbox 是 `pending → sending → sent / pending(退避重试)` 状态机（租约、启动回收、指数退避封顶 30 分钟、已发送 id 去重）；第一次打开自动导入旧版三个 JSON，旧文件不改不删。`离线已验证`
- **语义提炼证据守门**（`lib/qq-extraction-guard.mjs`）：每条记忆必须带 `evidence`，且必须是主人原话清洗后的连续子串；改写、只出现在小满回复里、缺证据、问句一律拒绝并计入 `semanticRejected`；情绪固定枚举 + 1–3 整数强度。`离线已验证`
- **跨插件 Symbol 通道**（两份 `lib/qq-bridge-channel.mjs`，同一个 `Symbol.for` 键）：替代 `globalThis.__xiaomanLifeQQBridge` / `__xiaomanQQTransport`；对象冻结、方法白名单、出口由 onebot 侧绑定管理员 QQ。**两个插件必须一起换**。`离线已验证`
- **主人显式纠正/撤回取消**（`overlay/dsh-onebot-qq/lib/correction-cancel.js` + `bridge.js::_maybeCancelByCorrection`）：管理员在运行中的会话发 ≤24 字纯文本短口令（不对/等等/别回/撤回/我说错了/刚才那句不算…）时 `agent.cancel({kind:'user'})`、清 loop 残料与排队角色位、停止 deferred 补发跟踪、放弃未答 foreground 问题，该口令不进模型；普通群成员与带媒体/引用段的消息不触发。`离线已验证`
- **记忆文件每日备份**（`lib/memory-files-backup.mjs` + 管理中心「数据备份」面板 + `scripts/memory-backup.mjs` 可选 CLI）：插件进程内按 HH:MM 调度，按数据目录动态生成 life/DSH 记忆源列表（离线测试环境里是 24 个），SQLite 走在线 `backup()` 快照，`manifest.json` 记 sha256，保留最近 N 天；详见 [docs/MEMORY_BACKUP.md](docs/MEMORY_BACKUP.md)。`离线已验证`
- **群聊主动插话的兴趣档位与小时额度**（`lib/bystander.js`、`bridge.js`、`interim.js`、`settings-remote.js`、`client.js`、`index.js`）：
  - 新配置字段 `bystanderInterestOnly` / `bystanderHighTopics` / `bystanderHourlyHighLimit` / `bystanderHourlyNormalLimit`；设置页支持这四个字段，`bystanderCooldownMinutes`/`bystanderDailyLimit` 下限放宽到 0（0 = 关闭）；
  - 两档额度：非常感兴趣（core/稳定兴趣词或提到机器人名）与一般感兴趣（成长中的兴趣词），60 分钟滑动窗口，按**实际发出的消息**预占，发送失败/输出 `[[不回]]`/清洗后为空都会释放；0 = 不限额（默认）；
  - `bystanderInterestOnly=true` 时普通提问与“群里热闹”不再触发回顾，只剩唤醒词与配置词表；
  - 回顾提示里写明本小时已发条数与两档上限；`interim.js` 在终稿发出后通知 `onFinalSent` 释放活跃档位。`离线已验证`（真实 `bystander.js` 模块行为）
  - ⚠️ **未验证 / 未接线**：本轮同时回退了“兴趣词实时读取 Life 兴趣画像”的接线（`qq-owner-bridge` 的 `getGroupInterestProfile()` 与 onebot 侧的读取函数均不在安装版本里）。因此当前兴趣词表**只来自 onebot 配置**；配置为空时，兴趣模式下只有“提到机器人名字”会触发主动插话。设置页文案里“读 Life 兴趣档案”的说法暂不成立（见“已知限制”）。
- **QQ 群邀请自动同意（仅白名单群）**：
  - `overlay/dsh-onebot-qq/lib/connection.js`：新增 `onRequest` 字段，并把 `post_type === 'request'` 的事件分发出去（上游 0.12.1 直接丢弃 request 事件，所以光改插件入口收不到邀请）；
  - `overlay/dsh-onebot-qq/lib/index.js`：`connection.onRequest` 处理器——只处理 `request_type === 'group'` 且 `sub_type === 'invite'`；群号非空且满足 `groupPolicy === 'open'`，或 `groupPolicy === 'allowlist'` 且群号在 `groupAllowFrom` 里；必须有 `flag`；满足才调用 `set_group_add_request({ flag, sub_type: 'invite', approve: true })`；
  - 安全边界：**friend 请求、入群申请（`sub_type === 'add'`）与其它 request 一律忽略**；非白名单群 / 无 `flag` 只写日志不动作；异常只告警不抛出。安装时白名单继承 `groupAllowFrom`，默认空数组 = 任何邀请都不会自动同意；
  - ⚠️ 该处理器**不校验邀请人身份**：任何人把机器人拉进白名单里的群，机器人都自动同意。原注释写的“只有管理员本人发出的邀请”与实现不符，本次已把注释改成与实现一致（仅注释，无行为变更）。
  - `离线已验证`：接线与边界条件由 `test/onebot-group-safety.test.mjs` 静态断言 + `node --check` 覆盖；**未验证**：真实 QQ 群邀请事件（LLBot/OneBot 实现差异、`flag` 过期等）没有实测。
- **发布门禁**：`scripts/privacy-scan.mjs`（本机路径、私钥头、高置信 API 令牌、凭据赋值、带密码 URL、文档里疑似真实 QQ/群号）、`scripts/check-all.mjs`（语法 → 隐私扫描 → 全量离线测试）、`scripts/make-patches.mjs`（上游解包目录 → `patches/*.patch`）、`.github/workflows/ci.yml`（ubuntu + windows，Node 24 跑 `check-all`，**本机未跑过 Actions**）。
- **文档**：新增 [docs/SECURITY.md](docs/SECURITY.md)（威胁模型 / 残余风险 / 发布检查）、[docs/MEMORY_BACKUP.md](docs/MEMORY_BACKUP.md)、`examples/config/memory-backup.example.json`。

### 变更

- `overlay/dsh-onebot-qq/` 补齐 5 个已改动文件：`bystander.js`、`client.js`、`connection.js`、`interim.js`、`settings-remote.js`。之前 overlay 只有 `bridge.js` / `index.js` / `correction-cancel.js` / `qq-bridge-channel.mjs`，**无法重现安装状态**（群聊额度与群邀请都会缺一半）。现在 overlay 覆盖 onebot 全部 9 个改动文件（7 修改 + 2 新增）。
- `overlay/dsh-dafeiyu-life/`：`data-backup.mjs`（含 2.8.7 的 `main-session` 修复 + 放行 `qq-owner` 情绪来源）、`memory-files-backup.mjs`、`management-console.{html,js}`、`qq-durable-store.mjs`、`qq-extraction-guard.mjs`、`qq-bridge-channel.mjs` 进 overlay；共 32 个文件（24 修改 + 7 新增 + 1 个 `lib/life-private-policy.mjs` 与上游一致、保留仅为离线测试能解析模块图）。
- `patches/*.patch` 重新生成：现在是上游解包目录 → overlay 的完整 unified diff（life 31 个文件、onebot 9 个文件），可用 `node scripts/make-patches.mjs --life-upstream <dir> --onebot-upstream <dir> --write` 复现。补丁按 **LF 归一**后的上游生成；如果你的上游解包是 CRLF，先转成 LF 再 `git apply`（上游 `dsh-dafeiyu-life` 的 `index.js` 发布包本身是 CRLF）。已实测：把官方 tarball 解包 → LF 归一 → `git apply patches/*.patch`，结果与 `overlay/` 逐文件字节一致（life 31/31、onebot 9/9）。
- `overlay/` 文本文件统一 LF（上游 `dsh-dafeiyu-life/index.js`、安装目录里被改过的 `dsh-onebot-qq/lib/index.js` 与 `connection.js` 是 CRLF，直接复制会把整文件换行差异带进仓库）。**安装目录与 overlay 内容一致，仅换行符不同**。
- `scripts/install-overlay.mjs`：目标版本检查从 `2.8.6` 更正为实际基线 `2.8.7`；其余逻辑不变（默认 dry-run、`--apply` 前先备份到 `<profile>/life-kit-backup/<timestamp>/`）。
- 测试：52 项 / 10 个文件 → **56 项 / 11 个文件**（新增 `test/onebot-group-safety.test.mjs`，含真实 `bystander.js` 的档位与小时额度行为测试）。

### 已知限制（请在部署前读）

1. **群聊兴趣词未接 Life**：见上。想在群里对非 @ 话题主动插话，需要先手动配 `bystanderHighTopics` / `bystanderTopics`，或把 Life 画像读取重新接上（并补测试）。设置页文案与配置注释里“实时读 Life 兴趣档案”目前是过时说法。
2. **群邀请不校验邀请人**：只要目标群在白名单就自动同意；想收紧需要加 `adminUsers.includes(inviter)` 之类的判断（本次未改行为）。
3. **`bystanderHourly*Limit = 0` 表示不限额**，不是禁止；当前默认值就是 0，只有显式配置 10 / 5 才生效。
4. **群聊回合与主动插话仍会进模型上下文**（旁听文本包在 `<user_message>` 边界里），`chat` 预设仍可用公开 web 工具；不是 OS 沙箱。
5. 真实 QQ 端到端（语义提炼质量、情绪写回、群邀请、主动插话额度在真实节奏下的表现）**均未在仓库自动化中验证**；见 [docs/DESIGN.md](docs/DESIGN.md) 第 7 节。
6. `overlay/` 仍锁定 life 2.8.7 / onebot 0.12.1，上游升级需重新比对并重新生成补丁。

## [0.1.0] - 2026-12-27

首次推送（commit `99354e0`，仓库 [pka666666/dsh-xiaoman-life-kit](https://github.com/pka666666/dsh-xiaoman-life-kit)）：

- 唯一角色文件：`dsh-persona-dafeiyu` 的 `personaFile` 与 life 补丁 `lib/shared-persona.mjs` 读同一份 Markdown（`overlay/dsh-dafeiyu-life/index.js` 在加载/热刷新时解析 core/lore，磁盘内联字段清空）；
- life 保守记忆守门 `lib/conservative-memory-guard.mjs`：来源分层（`owner_explicit` / `owner_stated` / `owner_message_grounded` / `inferred` / `observed_receipt` / `private_reviewed_low`）、高敏个人内容不进普通记忆、旧库高风险条目读时过滤、推断召回加“未独立核实”、`forgetEpisodes` 与长期事实 ↔ 原始经历双向级联遗忘 + 向量待清理队列（重启补偿）；
- life 侧旧自称清理（上游模板里的“你就是大肥鱼本人”等 19 个文件 30 处替换为小满），只改提示词自称，不改关系标签与背景；
- QQ ↔ life 主人私聊共享：动态 life 声音（人设/成长/情绪/关系/最近 QQ 摘要）+ 预取长期记忆与 QQ 私有经历；写回四层（回合日志、明确事实规则、每轮语义提炼 + 情绪幂等更新、`private-social/owner-private` 可衰减经历进反思候选）；主动分享 outbox；
- QQ 群聊安全隔离配置：`groupPolicy: allowlist` + `groupAllowFrom`、`requireMention`、`agentPresetGroup: chat`、`restrictedMemberPrefix` + `permissions.memberTools: none`、限流、独立群规提示；群记忆按群号分桶、不读主人私聊与 life 私密状态；
- `scripts/install-overlay.mjs`（dry-run / `--apply` + 自动备份）、`examples/` 配置与人设示例、`third_party/` 上游许可证、`test/conservative-memory-guard.test.mjs`、`test/qq-owner-bridge.test.mjs`、`docs/DESIGN.md`。
