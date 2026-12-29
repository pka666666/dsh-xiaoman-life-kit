# P1 传输连接代际隔离补充审计（2026-12-29）

## 结论

第一版 /task Agent guard 已经在每次工具 dispatch 时校验任务、Session、管理员名单、QQ self_id、取消状态和 deadline。但仅比较 self_id 不能识别同一 QQ 账号的 WebSocket 连接替换。

OneBotConnection 的 reverse 模式允许新连接替换旧 socket。替换期间机器人 self_id 可以保持不变，且 `connectedFlag` 可能一直为 true，因此 `onStatus(true)` 不一定再次触发。旧任务如果只绑定 self_id，连接换代后仍可能通过原 guard。

## 本轮修复

- 在 `ChatBridge.launchTaskAgent` 开始时捕获当前已认证的 `connection.socket` 对象引用。
- 将该引用绑定到任务 Agent 的运行时 guard。
- 每次 DSH 工具 dispatch 时重新读取当前 `connection.socket`，必须与创建任务时捕获的对象严格相同。
- socket 缺失、引用变化或读取异常均 fail closed；即使 QQ self_id 相同，也拒绝旧任务后续工具调用。
- 不依赖连接状态回调，因此 reverse 模式下 connected 状态不发生 false→true 变化也能识别 socket 替换。
- 同步更新 OneBot overlay 与发行 patch，保持 package baseline + patch + overlay 的交付结构。

## 回归覆盖

新增：
- 纯 guard 测试：self_id 不变但 socket 对象变化时拒绝 dispatch。
- bridge 集成测试：任务创建后替换同一 QQ 账号的 WebSocket，原任务 guard 拒绝后续工具调用。

保留原有覆盖：
- 管理员热更新撤权；
- QQ self_id 改变；
- Agent/Session 不匹配；
- 任务取消、超时、宿主停止；
- 工具 guard 缺失时拒绝启动。

## 验收边界

本轮提交已通过 Windows Node 24 GitHub Actions：124 个文件语法检查、4/4 check-all 门禁、193/193 离线测试、隐私扫描、Life 50 文件与 QQ 28 文件发行 patch/overlay 逐字节一致，以及 native ESM memory runtime integration 均通过。Run：`the passing Windows Node 24 CI run`，验证提交：`89c5877663a800cb5ee7811fd1a21949f5c74d5a`。真实 DSH staging 仍 NOT RUN。

这项修复只保证后续工具 dispatch 与旧连接代际隔离。它不能撤销已开始执行的外部副作用；对长时间运行或不可合作工具的中途撤权，仍需在具体副作用提交点执行最后一次授权检查。

## 下一步

1. 已通过 Windows CI；下一步在隔离 staging 里用真实 DSH 0.3.0-rc.5 AgentRegistry/AgentLoop 验证同账号 socket 替换。
2. 审计 DSH preset 中 shell、文件和桌面工具的取消合作性及副作用提交点；对不可撤销工具明确结果未知语义。
3. 再扩展 RuntimeContext，不把 socket 引用检查误当成完整 RuntimeContext。
