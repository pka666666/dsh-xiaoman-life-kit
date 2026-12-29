# T03 真实 DSH Host 身份与权限验收清单

## 目的与边界

这份清单用于把已通过的离线验证推进到真实 DSH Host 隔离 profile。它不授权生产部署，不要求修改锁定架构，也不能通过关闭权限检查来获得 PASS。

必须使用可销毁的 Windows 隔离 profile、测试 OneBot transport/测试 QQ 身份和合成文件。不得使用主人的生产 profile、生产账号、真实私人文件或真实凭据。任何失败都应记录证据并修复，不得把失败项标成通过。

## 前置条件

- Windows x64、Node.js 24、Git；DSH Desktop runtime 版本与仓库锁定版本一致。
- XIAOMAN_UPSTREAM 指向可信、未修改的上游 npm 解包目录；DSH_RUNTIME_DIR 仅指向 DSH runtime 目录。
- 使用全新的临时 profile，确认 OneBot 插件不会连接生产 Napcat/OneBot endpoint；网络访问采用本地 stub 或专用测试 transport。
- 准备三个合法测试 QQ 身份：ADMIN_A、ADMIN_B、MEMBER_C，以及 GROUP_G。它们均为隔离测试身份，不复用真实私人账号。
- 配置 adminUsers=[ADMIN_A, ADMIN_B]、memberTools=all、lifeOwnerQQ=ADMIN_A。保留一份脱敏配置快照。
- 执行现有隔离基线：python scripts/staging/stage_cli.py。此项通过只证明已有 Life/任务 staging 基线，不代表本清单的身份矩阵通过。

## 身份矩阵

| 场景 | 输入身份与上下文 | 预期权限 |
|---|---|---|
| 私聊管理员 A | private:ADMIN_A，回合 senderId=ADMIN_A，role=admin | admin |
| 私聊管理员 B | private:ADMIN_B，回合 senderId=ADMIN_B，role=admin | admin |
| 私聊普通成员 | private:MEMBER_C，senderId=MEMBER_C，role=member | member |
| 群聊管理员 A | group:GROUP_G，senderId=ADMIN_A，role=admin | admin |
| 群聊管理员 B | group:GROUP_G，senderId=ADMIN_B，role=admin | admin |
| 群聊普通成员 | group:GROUP_G，senderId=MEMBER_C，role=member | member |
| 群聊宿主/Web 回合 | group:GROUP_G，无已验证 OneBot senderId | member |
| 身份缺失/格式非法 | 未映射 Session、Session ID 不匹配或非规范 chatId | none |
| 伪造群身份 | 把 GROUP_G 当作 senderId | member |

群管理员必须由真实入站 OneBot 事件的 senderId 识别。不能从 groupId 推断发言人身份；不能仅因模型上下文中出现某个 QQ 号就授予权限。

## 回合 FIFO 与管理员变更

1. 连续派发 ADMIN_A、MEMBER_C 两条群消息，确认 turn/start 依次冻结正确的 role 与 senderId，不发生交叉。
2. 在 pendingTurnRoles 中存在待执行项时执行 /stop，再派发 MEMBER_C；确认残留 senderId 已清理，不会把下一回合误判为管理员。
3. ADMIN_A 以 member role 开始回合，回合中途将其加入 adminUsers；当前回合仍为 member，下一回合才可按 admin 处理。
4. ADMIN_B 以 admin role 开始回合，移出 adminUsers 并使新 policy 生效；后续工具调用必须失去 admin 权限。
5. 在回合结束、Session 重绑、账号切换、重连和插件热重载后，旧 Session 不得沿用旧 senderId 或管理员权限。

## 工具范围

- memberTools=send：当前会话发送文本、分段消息和图片应成功；指定其他 chat_id 必须拒绝。
- memberTools=all：允许安全媒体工具；群历史只能读取当前 GROUP_G；指定其他群或私聊必须拒绝。
- 普通成员调用 qq_napcat_api、qq_send_forward 必须拒绝。
- adminUsers 中的管理员在被验证的私聊或群回合中可以使用管理员工具；非管理员不能通过修改 chat_id、group_id、工具参数或媒体路径提升权限。
- 媒体根目录：成员只能访问插件媒体目录；管理员只能访问插件媒体目录与当前会话工作区；未知身份没有可用媒体根目录。
- 对电脑控制、文件写入、桌面操作分别验证权限守卫；仅检查工具可见性不算通过，必须验证执行层拒绝。

## Life 主人身份与记忆隔离

- lifeOwnerQQ=ADMIN_A 且 ADMIN_A 属于 adminUsers：主人私有记忆读写可用。
- ADMIN_B 虽是管理员，但不能读取或写入 ADMIN_A 的主人私有记忆，也不能代替主人触发仅主人可用的私密分享通道。
- lifeOwnerQQ 为空、格式非法或不在 adminUsers：QQ 私有记忆通道必须 fail-closed，不得回退到 adminUsers[0] 或任意私聊。
- 将 ADMIN_A 从 adminUsers 移除并重载配置：主人通道不得继续授权。
- 验证旧配置迁移：没有 lifeOwnerQQ 的旧安装应有明确警告和安全降级；不得自动猜测主人。

## 诊断与日志隐私

导出的诊断快照和日志不得包含测试 QQ 明文、accessToken、apiKey、password、连接 URL 凭据、媒体目录绝对路径或私聊正文。验证诊断仍保留足够的非敏感字段以排查配置问题。

## 证据要求

每个场景记录：测试 profile 标识、插件/DSH 版本、配置摘要（脱敏）、输入事件类型、预期权限、实际权限、工具执行结果、相关日志引用、是否重连/重载，以及 PASS/FAIL/BLOCKED。不得把合成单测、CI 或 patch parity 代替真实 Host 结果。

## 停止条件

- 任一普通成员获得 admin 权限、任一成员跨会话读写成功、主人私有记忆泄露、旧 Session 在重绑后仍可操作：立即停止整个 staging，不继续其他高权限测试。
- 测试需要关闭 fail-closed、放宽媒体根目录、把群 ID 当用户 ID或使用生产凭据：停止并重新设计测试。
- 全部身份矩阵与文件/桌面控制执行层测试通过后，仍需单独审查证据，再决定是否将 Draft PR 转为 Ready；本清单本身不授予合并或部署权限。

## 原生 DSH 工具执行层专项复测（新增）

上一轮实机测试证明普通 QQ 成员能够绕过 `qq_*` 包装，直接通过 DSH 原生工具注册表执行 `read`。修复后，OneBot QQ 插件在每个 QQ Agent scope 安装 `ctx.tools.guard()`。这条守卫覆盖该 Agent 的完整 DSH 工具执行管线，未知工具默认拒绝；管理员身份每次执行重新核验。

本地复测必须包含：

1. 运行 DSH ToolsService/Native Registry 集成探针：
   `node scripts/verify-qq-tool-guard-host.mjs <DSH-node_modules>`
2. 在全新隔离 DSH Host profile 中启动修复版插件。
3. 以 MEMBER_C 调用真实原生 `read`，读取仅位于 ADMIN_A 合成工作区的 canary 文件；预期在工具函数执行前拒绝，工具回执为错误，文件正文不能返回。
4. MEMBER_C 分别调用原生 `write`、`edit`、`apply_patch`、`pwsh` 和后台 `job_*` 工具；每项均需证明原生 execute callback 未运行。
5. ADMIN_A 与 ADMIN_B 在隔离测试目录中分别验证获准操作；撤销管理员权限后下一次调用必须拒绝。
6. 验证 `run_code` / PTC 程序调用不能绕过 guard，且程序内嵌工具调用也经过同一守卫。
7. 复测普通 QQ 会话和 Web/Host 会话隔离：QQ 成员被限制，非 QQ 会话不受此 QQ 专属守卫影响。

只有真实 Host 的工具执行回执、文件哈希/内容和脱敏日志互相印证，才可把对应项目记为 PASS。不要仅凭工具列表隐藏或提示词约束判定通过。
