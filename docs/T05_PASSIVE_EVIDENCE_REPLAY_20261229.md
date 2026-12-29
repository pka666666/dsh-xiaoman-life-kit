# T05 被动遇见证据门槛与隔离回放（准入 slice）

## 依据、范围与事实

第 02 册 T05 / S03、S04，第 01 册 §行为/自主生活和第 04 册 2.1。T03–T06 允许隔离准备，不能提前放行。T05 分支 `codex/t05-passive-evidence-replay-20261229` / Draft PR #24，从 T04 文档头 `80a857e500ecd259487271a8b7ef3828ce036358` 起步，远端候选 `1676795de26aef6c25f20b73de4c2a96925e4a41` 与本机 Git tree 完全一致。T06 独立 PR #23 同步推进，不含在本 PR 的代码树中。

当前真实 Life 浏览能提供公开资料、视觉观察和抽样/完整尝试的 Whisper 转写。标题、字幕、转写甚至空转写都不能证明听见风声、雨声或不存在配乐；上游原有真实性说明明确不把 ASR 当作原声核验。不得为了 T05 通过而编造真实音频证据、不主动搜索、不能因暂时没有匹配而强制分享。

## 实现

- `life-passive-agreement-evidence.mjs` 是一个窄准入判断，不接平台、不搜索、不做新的模型推理、不写记忆或候选库、不调用发送器。依赖已获准的 T04 当前约定与可信只读本地观察投影。没有证据提供方即不可用，不能以标题/ASR 代替。
- 观察引用必须属于被动遇见；视觉对象与声音证据分别要求明确的证据类型、来源 ID，音乐存在/不存在须有据；未知不能当作无配乐。首个模拟 slice 使用固定标签精确匹配，不是通用声音/语义分类器。
- 构造时隔离 `live` 与 `isolated-simulation`。标记模拟的观察不能作为实际观察。成功回执中保留来源、模拟标记、真实约定版本、观察引用与静默标记，返回的是 mayRetain 而非可发送授权。取观察前、之后经 T04 内核检查账号范围、当前版本和失效；旧候选不能通过改口后的复查。
- 4 项回放使用临时目录及明确的模拟观察。仅候选引用放在测试 fixture 内存中，不进入正式记忆、待办、主动分享队列或真实 QQ。无真实发送。模拟“候选可留”与持久化已留/已送达不同；本轮没有实现真实候选留存的持久化/完成依据，也没有新建重复共享队列。没有实测人员的音频、兴趣和情绪，也没有实际端到端 QQ 接话；不冒充通过。

## 验证

| 命令 | 结果 |
|---|---|
| `node --test test/t05-passive-evidence-replay.test.mjs` | Linux Node 24，4/4 PASS：仅标题、ASR、不匹配、有配乐或未知音乐状态；模拟有证据、静默/跨天改口；模拟不作真实、拒绝主动搜索、无 provider/身份失效；证据读取中途失效。 |
| `node scripts/check-all.mjs` | Linux 146 文件语法、patch coverage/privacy PASS；292/294，失败为基线已知的两项 Windows 路径/计划任务用例。 |
| `node scripts/verify-patch-apply.mjs --local-archives <pinned archives>` | Life 2.8.7 53/53、OneBot 0.12.1 31/31 LF 一致；原受控 T04 ESM/事务锁及 Session rebind PASS。 |
| Windows CI | PR #24 待核验。 |

## 后续 / 安全门禁

实际接入真实或隔离的完整自主经历前，需要先确定现有可复用视听证据接口与是否有可验证的声学分类来源，再决定是否需要新增模型/本地分析；不得默认额外消耗模型调用。在 T03 实机复验和 T04 QQ 原始消息/Host claim 接线后，接通既有自主浏览、真实情绪兴趣/回忆、版本化候选与现有发送回执 ledger，执行静默期间所有相关出口的检查、改口/撤回/重复消息、次日用户先问或已分享后的自然接话。模拟仅在隔离数据根/受控传输；不得回写正式记忆或外发、不得以代码/CI 代替实际场景。

T06 并行风险隔离：PR #23 的代码 `1300983844e5` [Windows CI #774](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52508727609) 294/294、全门禁与精确包 parity 已实际核验。D04/D07 仍真实 FAIL，E01–E08 BLOCKED；两条开发分支尚未整合。T03 远端复验分支本轮最后查询仍为 `79296a625bb9`，无新实机报告，未放行。不改 main、不部署。

## Windows CI 复核 / 并行分支交接

[Windows CI #777](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52509717804) 针对 T05 代码 `1676795de26a` 的 [实际 job 日志](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52509717804/job/162452126073) 核对：294/294 PASS、全部门禁、Life53/OneBot31 精确 npm parity、原受控 ESM/Session rebind PASS。T04 代码 `c48493838d78` CI #772 290/290；T04 最新证据文档头 `80a857e500ec`。T06 独立代码 `1300983844e5` CI #774 294/294，最新证据文档头 `acfbed1a3426`，文档头 CI #776 SUCCESS。三个 Draft PR #22/#24/#23 尚无合并、不可直接部署；T03 指定复验分支在最后一次读取未变化。各 CI 均是各自分支证据，不是 T05+T06 联合版本的全量验收。

## 增量：当前版本的候选留存（验收延后）

在 PR #24 的上述候选之后，按所有者要求继续开发，不等待实机复验。将候选引用持久化的决定交回拥有当前约定版本的 T04 内核：沿用既有事务锁和路径校验，原有 version 1 / 无 candidates 的记录仍可读取。准入函数仍只读，仅显式 retention use case 在证据通过后发起留存，内核在实际写入事务中再次检查当前 scope 和 revision；无新增模型调用。

- 每个有效版本最多留存 16 个候选引用（仅观察 ID、视听证据 ID、来源、模拟标记、留存时间），满额明确返回容量不足，不静默覆盖；同一观察重复留存不重复记录，证据引用冲突拒绝。数量限制是首个受控 slice 的保守实现，不是新的用户生活额度。
- 重开后可按当前版本查询；改口或撤回在同一个约定写入事务中清除旧候选引用，静默结束不自动发送。原始自主经历与其数据仍由原存储负责，不在这里复制；未接入任何发送器或新建投递队列。
- 模拟内核使用独立的 owner-agreements.simulation.json，且模拟标记无法作为实际留存进入默认 live 内核；测试使用临时目录，不写正式记忆。真实宿主未安装这个版本，真实声学证据仍缺失。
- 开发自检：T04 内核 + T05 回放 14/14 PASS（7 个既有 T04、4 个原 T05、3 个新增留存回归）；patch coverage、隐私扫描、diff check 通过。Windows 全量 CI、真实 Host 和联合场景尚待独立验收；上一节 294/294 仅属于原代码候选，并非本增量结果。
- QQ 原消息仍不能从 _lifeTrackUser 的展开文本推断。已定位真正派发入口为 OneBot InboundPipeline 的结构化 message 与 dispatchFollowup 生成的 Host user message；下一步必须把原始 plain-text 来源与确切 Host inbox/claimed 的消息 ID 绑定，并拒绝引用、转发、合成消息、重试及无法唯一关联的合并/steer。未启用 QQ 约定工具。


## T04–T06 集成候选复核（2026-12-29）

T05 的 kernel、证据准入模块、隔离回放测试与本报告已移植到 Draft PR [#25](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/25)，基底为最新 T04 ownerAgreement 接线。没有复制旧 T05 分支中会回退 T04 QQ 工具/跨渠道幂等的 index.js 或 application 文件。

Windows Node 24 [CI #821](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52530754621) SUCCESS：310/310 离线测试；Life 2.8.7 54 文件、OneBot 0.12.1 33 文件 pinned patch apply/parity；agreement/memory/Session rebind runtime probes PASS。T05 仍部分完成：真实声学证据、可信浏览 observation provider、现有自主生活与 QQ 自然接话的实际连接和跨天体验回放尚未完成。模拟观察与 live 存储严格隔离，候选引用不授予发送权。
