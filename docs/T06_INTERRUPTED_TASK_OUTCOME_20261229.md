# T06：中断后的真实副作用状态（风险隔离 slice）

## 范围、事实与风险

对应锁定第 02 册 T06 / S06、第 01 册 §任务以及第 04 册 2.1 行动与回执。基线为 T04 草稿的 `80a857e500ecd259487271a8b7ef3828ce036358`（其中实质代码 `c48493838d78` 的 Windows CI #772 290/290）；书 01/02 指纹不变。独立分支 `codex/t06-uncertain-task-outcome-20261229`，候选代码 `1300983844e5c85f3ac0455969325b9138c6eea8`，已核对远端 tree 一致。PR #23 Draft，不提前放行 T03/T04/T05/T06。

历史真实 Windows D04/D07：`apply_patch` 首文件已写、第二未写，底层部分结果在上游 dsh-tools aborted pipeline 被替换为泛化错误。原任务 runner 只记录 cancelled/failed 与通知送达，实际副作用未知时仍可能出现普通取消提醒，重启错误曾建议重新派发任务。该薄弱点不需要新增模型或改动任务权限即可先做保守风险隔离。

## 实现与接口

- 保留现有 task lifecycle、管理员权限/租约、结果及独立 deliveryState。只在 failed/cancelled 终态追加 `effectStatus: unknown | not-started`；已明确进入启动调用，或者出现实际工具/回合观测，即使取消、失败或启动抛错，也不能据此推断没有文件副作用。
- 确认未调用任务执行器（排队取消、创建/准备期间取消或失败）才称“任务内容尚未开始执行”。这不承诺宿主准备工作从未产生临时文件。运行中任务恢复默认 unknown；旧未带证据的终态保守 unknown，不重派，不将旧记忆当回执。
- 通知正文和单任务状态查询明确提示已发起操作可能部分生效，先核对实际结果再补做；未知送达仍依赖既有独立通知门禁，不重跑任务也不自动补发不确定通知。未增加额外模型请求、执行器、工具权限、文件扫描或后台调度；无实际生产操作。
- 该 slice 只处理用户可见的证据边界，**不是部分结果恢复**。不能从 aborted 猜测哪一个真实文件已写，不能将 unknown 改写为已完成或已回滚；也不解决模型用错误文本生成虚假成功的所有路径。正常成功行为保留，完成依据仍需 T06 实际任务验收。

## 证据

| 命令 | 环境 / 结果 |
|---|---|
| `node --test test/qq-task-interrupted-effects.test.mjs test/qq-task-outcome.test.mjs test/acceptance-ab-task-lifecycle.test.mjs` | Linux Node 24，20/20（新增 4 项）；真实临时文件 + 受控 Host，部分写入后取消/异常、未启动、旧 running 恢复不重派、真实通知状态与原 AB 生命周期。不是实际 DSH apply_patch。 |
| `node scripts/check-all.mjs` | Linux 145 文件语法、patch coverage、privacy scan 通过；292/294，两项 Windows 路径/计划任务既有差异，已在原基线复现，不更改原测试。 |
| `node scripts/verify-patch-apply.mjs --local-archives <pinned archives>` | Life 2.8.7 52/52，OneBot 0.12.1 31/31 LF 逐字一致，原受控主 Session/Session rebind 探针 PASS。 |
| Windows CI | PR #23 等待最新结果。 |

## 未完成与回退

T03 独立 Host 复验未取得新证据。D04/D07 仍是真实 FAIL，E01–E08 仍 BLOCKED；待 upstream typed 部分结果/unknown 契约修复，按第 03 册取消矩阵比较磁盘、回执与用户结论。只读素材清单的时长排序、改口、通知失败不重复生成仍需联合 T06 场景。新字段为可选兼容输出，旧 reader 可忽略，旧数据不删除；本轮不部署、不写真实用户文件、不直接或间接修改 main。

## Windows CI 复核

[Windows CI #774](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52508727609) 对代码候选 `1300983844e5` 的 [实际 job 日志](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52508727609/job/162448747564) 核对：294/294 PASS，所有 check-all 门禁、Life52/OneBot31 精确 npm parity、原受控主 Session 与 Session rebind 通过；仅继承文档更新的后续 [CI #775](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52509003203) 状态 SUCCESS。真实 D04/D07 和 E 组结论不变。


## T04–T06 集成候选复核（2026-12-29）

T06 的 async-task-runner、回归测试与本报告已移植到 Draft PR [#25](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/25)，基底为最新 T04 ownerAgreement 接线。保留 T04 最新 OneBot bridge/tools 和 owner agreement patch，没有复制旧 T06 分支中的过时 OneBot patch。

Windows Node 24 [CI #821](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52530754621) SUCCESS：310/310 离线测试；Life 2.8.7 54 文件、OneBot 0.12.1 33 文件 pinned patch apply/parity；agreement/memory/Session rebind runtime probes PASS。此结果只证明当前候选离线/发行一致性；D04/D07 文件部分写入真实根因仍未解决，E01–E08 桌面控制仍 BLOCKED。未知副作用不自动重试，不等于已经完成实际恢复。

## T07 S02 前台 follow-up 接线增量（2026-12-29）

- 在 AsyncTaskRunner 增加 followup use case：只允许当前管理员的同一私聊、同一账号下仍运行且未取消的任务；当前仅一个活动任务时可省略 task_id，多个活动任务时返回明确 taskIds 并要求选择；任务已结束、权限撤销、账号变化、handle 不支持 follow-up 均 fail-closed。
- task Agent handle 增加 followup dispatch，将补充要求送入现有 Agent session，不创建第二个任务、不启动新 Agent。每条要求最多 500 字；不保存原始聊天全文到长期记忆；任务工具不授予新文件/终端权限，仍由原 task runtime guard 逐次复核权限。
- QQ 主聊天 Agent 新增 admin-gated qq_task_followup 工具。它从当前 Agent session 映射 chatId，不接受模型提供 chat/user/account ID；仅 private chat 可以继续，AsyncTaskRunner 再核验 adminUsers 与任务归属。
- 新增 follow-up 回归：有效 follow-up 命中唯一任务、普通用户拒绝、超长指令拒绝、任务完成后拒绝、多任务无 task_id 时拒绝歧义、明确 task_id 时仅投递到指定任务。
- 集成候选 Windows Node 24 [CI #835](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52533210519) SUCCESS：312/312 离线测试；Life 2.8.7 54 文件、OneBot 0.12.1 33 文件 pinned npm patch apply/parity；agreement/memory/Session rebind runtime probes PASS。
- S02 仍未实机通过：尚未证明真实 Host 主聊天模型会在合适语境调用该工具、任务 Agent 能正确采用“短的放前面”并生成正确文件、普通闲聊不会误触发 follow-up。T06 D04/D07 部分写入根因仍未解决；E01–E08 仍 BLOCKED。
## T07 联合模拟回放增量（2026-12-29）

- 新增 test/t07-joint-simulation.test.mjs：将 Life ownerAgreement application、T05 模拟 evidence/retention 和 T06 AsyncTaskRunner.followup 放在同一临时 owner/account 场景中；验证原任务收到 follow-up、不产生第二任务、跨管理员私聊不能操作他人 task ID，次日修订使旧候选失效。
- Windows Node 24 [CI #839](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52534212402) SUCCESS：314/314 离线测试；Life 2.8.7 54 文件、OneBot 0.12.1 33 文件 pinned npm patch apply/parity。该回放是 simulation harness，不证明真实 Host 主模型调用 follow-up、真实 Agent 采用改序或真实 Windows 文件副作用恢复。
- D04/D07 的真实部分写入根因仍未解决；E01–E08 仍 BLOCKED。