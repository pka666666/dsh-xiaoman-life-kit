# P0 真实 DSH 宿主验收清单

> 状态：待 Windows DSH 宿主环境验收
> 对应路线：`docs/ARCHITECTURE_ROADMAP.md` 的 P0
> 对应 PR：[#13 — 小满架构边界审计与迁移基线](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/13)
>
> CI 已验证原生 ESM 插件入口导入、facade/kernel/adapter 集成和窄宿主端口夹具。本清单只补齐 CI 无法替代的真实 DSH `apply(ctx, config)`、Session 与账号绑定验收。

## 1. 安全前置条件

- 必须使用**独立的 DSH staging profile**，或使用生产 profile 的隔离副本；不要直接对正在使用的生产数据目录做验收。
- 验收代码来自 PR #13 当前最新开发分支，且对应 Windows Node 24 CI 已通过。
- 先备份 staging profile。验收结束后可直接删除整个 staging profile。
- 验收期间关闭外部自主动作：`masterEnabled=false`、`lifeAgentMode=off`、`autoComment=false`、`commentSyncDynamic=false`；视觉、转写及其他非必要能力也保持关闭。
- 只使用 DSH 主人主 Session 的本地记忆工具；不发送 QQ 消息、不点赞/评论、不执行电脑控制、不触发任何外部写入。
- 如果无法确认当前运行的是隔离 profile，立即停止，不要继续。

## 2. 插件启动与工具注册

启动 staging DSH，确认：

- `dafeiyu-life` 插件正常激活。
- 没有 ESM import、`shared/qq-bridge-channel.mjs` 路径、工具 schema 或插件初始化错误。
- 主 Session 能注册以下工具：
  - `dafeiyu_remember`
  - `dafeiyu_memory_recall`
  - `dafeiyu_life_recall`
- 工具输出仍包含宿主要求的 `output.schema` 与 `output.render`。

若插件未激活，记录第一条启动错误和插件版本，不要通过删除数据或重置配置来“修复”。

## 3. 身份事实写入与去重

在 staging 主 Session 中写入一条明确的临时验收事实：

- 内容：`P0 验收测试饮料是乌龙茶`
- 类别：`stable_profile`
- 事实键：`主人.偏好.验收饮料`

检查：

1. 首次写入返回成功。
2. 使用相同内容和事实键再次写入，返回重复/已存在，不新增第二条事实。
3. 使用 `dafeiyu_memory_recall` 查询“验收饮料”，能召回该事实。
4. 召回结果只出现在当前主人主 Session，不进入群聊或其他账号上下文。

## 4. 自主经历写入与私密召回

在 staging 主 Session 中通过 `dafeiyu_remember` 保存一条明确标记为 `memory_kind=experience` 的测试经历，例如：

`P0 验收中完成了一次自主经历记忆写入`

然后使用 `dafeiyu_memory_recall` 指定 `memory_kind=experience` 查询。

检查：

- 该经历按自主经历/自我记录语义保存，而不是伪装成稳定身份事实。
- 私密读取通过当前主人轮次、当前 Session、账号作用域和 Life willingness 授权。
- 明确拒绝读取时不返回记忆正文。
- 不得把“工具已调用”或“模型想读取”当作授权成功。

## 5. Session 与账号作用域

在隔离环境中检查：

- 当前 Session 重绑定或切换后，旧 Session 的工具、提示词和事件监听器被释放。
- 不同账号/账号 generation 的私密读取不能复用旧授权。
- 新轮次开始后，旧轮次迟到的私密读取结果不得交付到新轮次。
- 如果当前宿主界面无法安全、可控地制造这些竞态，不要在生产环境人为制造；记录为“staging 无法复现”，保留 CI 自动化测试证据。

## 6. 重启与持久化

- 正常停止并重新启动 staging 插件或 DSH。
- 再次查询第 3 节写入的测试事实和第 4 节写入的测试经历。
- 确认两者均可读取，且重复写入没有产生额外副本。
- 检查身份记忆 JSON：schema/version 与当前兼容格式一致，scope 为身份记忆域；文件有正常结尾换行。
- 不要手工编辑生产记忆文件。

## 7. 停止与清理

- 正常关闭 staging 插件/DSH，确认没有持续运行的记忆任务或明显的资源释放错误。
- 检查验收期间没有 QQ 外发、B站写入或电脑控制动作。
- 保留脱敏后的插件启动日志、工具注册结果、写入/召回结果和重启结果。
- 删除 staging profile 和测试数据；不要把 P0 测试事实迁移到正式记忆。

## 8. 验收判定

全部满足才可将 P0 标记为完成：

- [ ] 真实 DSH 宿主成功调用插件 `apply(ctx, config)` 并激活。
- [ ] 三个主 Session 记忆工具正常注册。
- [ ] 稳定事实写入、召回和重复写入去重正常。
- [ ] 自主经历写入和私密召回正常，拒绝时不泄漏正文。
- [ ] Session/账号作用域变化不会复用旧授权或交付旧结果。
- [ ] 重启后记忆持续存在，JSON/备份格式兼容。
- [ ] 没有外部写入、QQ 外发或电脑控制副作用。
- [ ] 插件关闭后资源正常释放。

CI 通过、原生 ESM 导入通过或测试夹具通过，均不能单独替代上述真实 DSH 宿主验收。
