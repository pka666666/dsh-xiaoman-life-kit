# DSH 小满 life 扩展套件（非官方）

把 **DeepSeek Harness（DSH）** 上两个独立社区插件——[`dsh-dafeiyu-life`](https://www.npmjs.com/package/dsh-dafeiyu-life) 与 [`dsh-onebot-qq`](https://github.com/mario841859784/dsh-onebot)——接到一起的一组实验性扩展：

**同一份角色文件 + 共享的生活记忆/情绪/反思 + 隔离的 QQ 群聊记忆 + 可审计的保守记忆守门。**

> ⚠️ 这是非官方社区实验参考实现，不是腾讯/DeepSeek/上游作者官方功能。直接改上游安装文件的 drop-in overlay，升级上游前请先看兼容性与回滚说明。欢迎提 Issue / PR 帮我们把它做得更干净、更安全、更好用。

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
  3. 每轮异步模型语义提炼（最多 2 条有原文依据的稳定记忆）→ 同一长期记忆；同时更新小满自己的当前情绪（幂等事件键）；
  4. 每轮写入 `private-social / owner-private` 可衰减经历，进入 life 原有反思候选、衰减、级联遗忘与人格证据门控。
- **主动分享**：life 反思产生新长期记忆时入队，冷却/每日上限/敏感过滤后通过 onebot 只发主人私聊。
- **群聊隔离**：白名单群只读写本群自己的最近 20 轮日志，不读主人私聊或 life 私密状态；群用收敛 `chat` 预设、只响应 @/回复、不旁听、硬禁普通成员 `qq_*` 工具、限流、独立群规提示。

## 目录

```text
overlay/
  dsh-dafeiyu-life/           可直接覆盖安装的已修改文件（基于 2.8.6）
  dsh-onebot-qq/              可直接覆盖安装的已修改文件（基于 0.12.1）
patches/
  dsh-dafeiyu-life.patch      上游 npm 包 → overlay 的 unified diff，便于 review
  dsh-onebot-qq.patch
examples/
  personas/xiaoman-full.md    小满人设示例（可替换成你自己的角色）
  prompts/xiaoman-qq-group-prompt.md
  config/                     人设/QQ 配置示例（均为占位符，绝不含真实凭据）
scripts/install-overlay.mjs   把 overlay 复制到本机 DSH profile（自动备份到 node_modules 外）
test/                         零外网、零真实 QQ/存储的离线单元测试
docs/DESIGN.md                架构、数据流、安全边界与已知取舍
third_party/                  上游许可证与出处
```

## 快速开始（手动 / 自担风险）

环境：Node.js ≥ 24（测试使用内置 `node:sqlite`），DSH desktop profile 已安装：

- `dsh-dafeiyu-life@2.8.6`
- `dsh-onebot-qq@0.12.1`

推荐先复制整个 profile 或备份两个插件目录。overlay 只包含改动文件，不改上游依赖和静态资源。

```powershell
# 1) 查看将覆盖哪些文件（默认 dry-run）
node scripts/install-overlay.mjs --profile "$env:DSH_PROFILE_DIR"

# 2) 真正安装：自动先把旧文件备份到 <profile>/life-kit-backup/<timestamp>/
node scripts/install-overlay.mjs --profile "$env:DSH_PROFILE_DIR" --apply
```

也可以直接手动把 `overlay/dsh-dafeiyu-life` 与 `overlay/dsh-onebot-qq` 下的文件复制到对应 `node_modules/<包名>/` 同名位置。应用后需要完整退出并重启 DSH（或经插件管理器可靠重载）。

接着按示例配置：

1. [examples/config/persona.patch.example.yml](examples/config/persona.patch.example.yml)：全局 persona 插件读共享 Markdown；
2. [examples/config/life.qq-share.example.json](examples/config/life.qq-share.example.json)：`bili-duty/config.json` 中需要合并的字段（路径换成你的）；
3. [examples/config/onebot.patch.example.yml](examples/config/onebot.patch.example.yml)：`cordis.patch.yml` 的 `dsh-onebot` 配置，替换 `<OWNER_QQ>`、`<GROUP_ID>`、`<WORKSPACE>`、`groupAllowFrom`；**不要提交真实 accessToken**；
4. 群聊需要先把机器人 QQ 拉进群，再把群号填进 `groupAllowFrom`，默认空数组意味着所有群仍拒绝。

## 本地测试

```powershell
node --test test/*.test.mjs
```

公开测试 18 项：QQ 通道 9 项（原文/群隔离/敏感/语义提炼/情绪/经历/outbox）+ 保守守门 9 项。不需要安装上游、不需要 DSH 运行、不访问网络、不连接真实 QQ/存储。

## 安全与隐私（请先读）

- **不要提交真实配置**：DSH profile 的 `cordis.patch.yml`、`bili-duty/config.json`、`personas.json`、日志、人设私有内容等可能含 accessToken、QQ号、平台 UID、私聊或记忆。
- QQ 私聊日志是明文 JSON（最多 40 轮）存放在 life 数据目录；只有敏感分类命中时才不落原文。它不是端到端加密，也不是经过正式安全审计的隐私保证。
- 分类器是规则启发式，可能漏检/误检；重要秘密不要交给任何机器人。
- 语义提炼会把一轮对话（截断后）发给已配置的 life 模型路由；不需要该功能可改配置/去掉调用。
- QQ 是第三方 OneBot/LLBot 接入，存在账号风控；建议专用小号、只加可信群、白名单从空开始，不开放本地文件/终端给群聊成员。
- 直接覆盖 `node_modules` 与通过 `globalThis` 桥接两个插件属于原型做法，不是稳定上游 API；升级任一上游可能失效，需要重新审查补丁。

更完整的数据流、权限模型、已做验证和未验证项见 [docs/DESIGN.md](docs/DESIGN.md)。

## 目前希望大佬们帮忙优化的点

1. **从 node_modules overlay 升级为上游友好的 DSH 插件/扩展点**：目前 life 没有公开的频道 API，QQ 桥用同进程全局桥接。如何抽成稳定服务/事件总线？
2. **持久化与提醒**：QQ 日志/outbox 目前是 JSON 文件 + 定时器；希望接入 DSH 定时任务或统一存储并支持崩溃恢复。
3. **语义提炼可靠性**：当前额外调用一次模型，规则防幻觉只是词面重叠+长度；是否改成结构化输出/小模型分类、批量合并、摘要质量评估？
4. **人格成长的私密证据**：QQ 主人私聊已进入 life 反思候选，但上游人格成长对 private-social 证据非常保守，通常只能影响记忆/认识，未必形成 trait；需要更严谨且不被几句话操纵的设计。
5. **群聊隔离的长期记忆**：目前只有每群 20 轮短日志；如何做不泄露主人私密的跨群认人/群内长期记忆？
6. **安全审计**：脱敏规则、提示注入、工具权限、跨进程模型、文件权限；欢迎安全背景的朋友 review。
7. **可移植性**：目前版本锁定 life 2.8.6 / onebot 0.12.1，Windows 实机验证；补丁与文档未做其他版本/平台完整测试。

如果觉得思路有用，欢迎 Star、提 Issue、发 PR，或者指出我们哪里设计错了——尤其是隐私和上游维护性问题。

## 许可证与署名

- 本仓库原创的 QQ↔life 桥接、保守记忆守门、共享人设读取器、测试、文档：MIT（见 [LICENSE](LICENSE)）。
- `overlay/dsh-dafeiyu-life/` 与 `patches/dsh-dafeiyu-life.patch` 是 [dsh-dafeiyu-life 2.8.6](https://www.npmjs.com/package/dsh-dafeiyu-life)（MIT）的修改衍生文件，保留上游版权；见 [third_party/dsh-dafeiyu-life.LICENSE](third_party/dsh-dafeiyu-life.LICENSE)。
- `overlay/dsh-onebot-qq/` 与 `patches/dsh-onebot-qq.patch` 是 [dsh-onebot-qq 0.12.1](https://www.npmjs.com/package/dsh-onebot-qq)（BSD-3-Clause）的修改衍生文件；见 [third_party/dsh-onebot-qq.LICENSE](third_party/dsh-onebot-qq.LICENSE)。
- 本套件与上述上游项目、DeepSeek、腾讯 QQ、NapCat/SnowLuma/LLBot 均无隶属或授权关系；所有第三方名称仅用于说明兼容性与出处。
