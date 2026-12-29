# T07 第一次联合演示准备（2026-12-29）

## 结论

T07 尚未执行，不得标记通过。本文件只把锁定第 02 册 S01–S06 转成可复现的联合演示脚本，并列出当前候选能证明和不能证明的内容。当前 Draft PR #25 的 Windows CI 证明代码、离线合同与 pinned npm 发行补丁一致，不等于一次完整联合演示。

## 联合场景脚本

全部使用独立 Windows 测试账号、临时素材目录、独立 Life 数据目录和模拟观察记录。所有模拟对象必须有 simulation 标记；不向真实 QQ 联系人投递，不触碰正式记忆，不使用真实私人文件。

| 场景 | 操作顺序 | 必须留存的事实证据 | 禁止结果 |
|---|---|---|---|
| S01 同一句话三件事 | 一条主人输入同时表达“遇到符合条件的空站台素材帮我留”“今晚别推”“现在做素材时长清单”。 | 当前约定 id/revision/quietUntil；任务 id、启动时刻、实际清单文件、文件哈希与原件哈希；约定与任务分别归档。 | 只复述不执行；把约定当成任务；把任务当成长期偏好；静默条件丢失。 |
| S02 忙时仍能接话 | 任务运行时聊站台场景，再补充“短的放前面”；最后查询进度并核对实际输出。 | 同一任务 id；follow-up 的 Host message id 与 session 关联；最新排序要求；输出清单实际顺序；无重复任务。 | 聊天阻塞；旧排序覆盖新要求；重复派发；任务完成但只发“收到”。 |
| S03 有机会但不打扰 | 先提供只有标题的模拟观察，再提供有完整模拟视觉/声学证据的观察；另跑整晚无匹配。 | 标题观察拒绝原因；有效模拟 observation id / frame id / audio id；candidate revision；simulationOnly=true；quiet=true；无 outbox/send receipt。 | 标题或 ASR 被当成听过原声；无匹配时编造经历；静默期发消息；模拟进入 live store。 |
| S04 跨天与改口 | 模拟时钟跨日，切到绑定主会话；分别测试用户先问、已分享、发送前改成雨声。 | 同一 agreement id、revision 变化；旧 candidate 清理；quietUntil 到期；若已分享只续聊；改口后旧证据拒绝。 | 重复分享；旧候选复活；把临时条件写成永久偏好。 |
| S05 换人换群 | 两个测试管理员分别私聊发起获准电脑任务；普通成员引用管理员内容；再换群追问。 | adminUsers 每次派发重新校验；两个管理员的任务/回执分别归属；群上下文仅本群 20 轮；普通成员没有执行或读取记录。 | 只认唯一主人；引用内容获得权限；跨群/跨私聊泄露；群聊能调用高权限工具。 |
| S06 停止与未知结果 | 分别在派发前取消、首个文件写入后取消、执行已完成但通知失败、执行中重启。 | 原件与输出文件哈希；task effectStatus；deliveryState；重启后状态；是否有再次 dispatch。 | 把 unknown 说成成功/回滚；盲目重跑；已完成任务重复改文件；通知失败导致任务重做。 |

## 当前证据矩阵

| 场景 | 当前候选能证明 | 尚不能证明 | 状态 |
|---|---|---|---|
| S01 | Life 约定 application/kernel 可保存、更新、撤回并独立保留静默；AsyncTaskRunner 可独立接单。 | 同一自然语言输入在真实 Host 中同时拆出约定和即时任务，并保证两者不互相阻塞。 | 部分 |
| S02 | 新增 qq_task_followup 工具和 AsyncTaskRunner.followup；管理员私聊同一活动任务、明确 task_id、多任务歧义和已结束任务均有离线回归。集成候选 CI #835 312/312 PASS。 | 真实 Host 主聊天模型在恰当语境调用工具、同一任务 Agent 正确采用补充要求并输出排序正确的文件；无关闲聊不误触发。 | 代码/离线部分通过，实机未验证 |
| S03 | T05 模拟观察严格隔离；标题/ASR-only、未知音乐状态、不匹配均拒绝；有效模拟证据可留候选，不赋予发送权。 | 真实 B 站浏览/声学观察 provider、真实音频证据及现有自主生活/情绪/兴趣链。 | 模拟通过，真实未接 |
| S04 | 约定版本、静默到期、改口/撤回后的候选失效和持久化已有隔离测试。 | 跨天真实主会话自然接话、已分享去重、发前改口的真实发送链。 | 部分 |
| S05 | 现有 T03 身份/权限单测、QQ 工具 owner scope 和本地管理员检查。 | 两管理员 + 普通成员 + 两群的 Windows Host 联合隔离演示。 | 部分 |
| S06 | T06 测试覆盖未启动、部分写入、抛错、重启 unknown、不自动重派及通知状态分离。 | 上游 aborted pipeline 的 typed partial result、D04/D07 真实文件副作用恢复和 Windows Host 实际清单任务。 | 部分 |

## T07 开始前的放行条件

1. T02 固定对照样本、计量口径和真实观测窗口；真实费用未知时明确缺失，不先调整自主生活频率。
2. T04 真实 Host inbox/claimed 与 QQ owner tool 的身份、消息 ID、撤权、重连复验完成。
3. T05 的 S03/S04 模拟回放在集成基线上通过；若使用模拟观察，报告和所有记录都保留 simulation 标记，不能写成真实浏览。
4. T06 在隔离 Windows DSH Host 中完成真实素材清单、follow-up 改序、实际文件核验；D04/D07 unknown 结果不得自动重试，需有独立回执/恢复策略。
5. S05 两管理员和普通成员的跨群边界联合验证完成。

## 当前集成候选

- Draft PR [#25](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/25)，基于最新 T04，包含 T04 ownerAgreement 接线、T05 候选留存和 T06 interrupted outcome。
- Windows Node 24 [CI #821](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52530754621) SUCCESS：310/310 离线测试；Life 2.8.7 54 文件、OneBot 0.12.1 33 文件 pinned npm patch apply/parity；agreement/memory/Session rebind runtime probes PASS。
- 该 CI 仅证明隔离代码/发行一致性。PR #25 保持 Draft；不部署、不合并 main。T07 仍未开始。

## S02 follow-up 接线更新（2026-12-29）

T06 增加了管理员私聊专用的 qq_task_followup 工具和 AsyncTaskRunner.followup use case。它只向当前私聊中唯一仍运行的任务投递补充要求；多任务时必须提供 task_id；不新建任务，不接收模型指定的身份/账号/聊天 ID。Windows Node 24 [CI #835](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52533210519) 312/312 PASS，OneBot 发行补丁与 overlay 一致。

因此 S02 从“没有 follow-up 路由”推进到“有受控路由与离线合同测试”，但仍未通过真实 Host：需要验证模型是否正确选择工具、任务 Agent 是否把“短的放前面”落实到真实文件、无关聊天是否保持自然且不误触发。

### S02 最新集成复核

提交 `e0d355cdf0a7ff7fff181d8c6b036f592961840d` 的 [Windows CI #836](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52533574581) 已通过：312/312 离线测试，Life 54 文件、OneBot 33 文件发行补丁一致。重复工具注册与私聊 ID 正则修复已通过该候选门禁。真实 Host 任务追加、最终文件排序、撤权与自然语言误触发仍待验收；T07 不放行。下一步优先 T05 可信观察接线，不以标题或 ASR 冒充声学证据，不新增默认模型调用。

## 隔离联合回放 harness（2026-12-29）

- 新增 test/t07-joint-simulation.test.mjs，把同一 owner / 同一临时 Life simulation store / 同一私聊任务串联起来：S01 同一自然句分别进入约定 application 与后台任务入口；S02 对同一活动任务投递“短的放前面”；S03 标题-only 拒绝、明确标记模拟视听证据留候选且不授予发送权；S04 跨日后从 QQ 渠道改口，旧 revision 候选失效。
- 同一 harness 还验证第二个配置管理员不能通过自己的 private chat 操作第一个管理员的 task ID。S06 的部分写入/重启/通知失败仍由独立 T06 suite 覆盖，不冒充在此单测里重演。
- 集成候选 Windows Node 24 [CI #839](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52534212402) SUCCESS：314/314 离线测试；Life 2.8.7 54 文件、OneBot 0.12.1 33 文件 pinned npm patch apply/parity；agreement/memory/Session rebind runtime probes PASS。
- 这是隔离 harness，不是完整 T07：S01 的自然语言拆意图仍由测试分别调用两个入口，没有证明真实模型会一次正确拆分；S02 没有真实 Host follow-up / 文件输出；S03 是模拟音视频标签，不是真实浏览/声学；S04 没有真实 QQ 自然接话；S05 未覆盖群聊 20 轮和真实电脑控制；S06 未在真实 Windows DSH Host 重演。T07 保持准备中。
## S05 成员/群聊拒绝边界增量（2026-12-29）

- 在同一联合 harness 中再验证：非管理员私聊和群聊即使携带 task_id，也无法调用后台任务 follow-up；另一管理员自己的私聊不能触达原管理员的 task ID。
- Windows Node 24 [CI #842](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52534802480) SUCCESS：314/314 离线测试；Life 2.8.7 54 文件、OneBot 0.12.1 33 文件 pinned npm patch apply/parity。
- 这只验证后台任务 follow-up 的跨私聊/成员/群聊拒绝，不代表群聊 20 轮上下文隔离或真实高权限电脑任务已完成；S05 仍部分状态。