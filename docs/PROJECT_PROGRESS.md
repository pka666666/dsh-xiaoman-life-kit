# 小满项目动态进度

> **本文件是唯一的滚动进度总览，可以随实际工作灵活更新。**  
> 产品目标、总体架构和任务验收基线已锁定，见 [锁定记录](xiaoman/设计基线锁定记录.md)。本文件只记录实施事实，不修改任务定义或降低验收标准。
>
> 最后核对：2026-12-29（T03/T04 真实 Host 复验仍待安排；T04–T06 隔离集成候选 Windows CI 已通过）
> 当前开发基线：`codex/t04-t05-t06-integration-20261229`（Draft PR #25；T03 独立复验分支不改）
> 进度维护原则：每次实质性工作后更新；状态必须有证据，未知不猜测。

## 状态定义

| 状态 | 含义 |
|---|---|
| 未启动 | 尚无可复用的实施或验证证据 |
| 进行中 | 已有实际工作，但尚未达到任务验收条件 |
| 部分完成 | 某些子项有证据通过，仍有明确缺口 |
| 阻塞 | 因环境、上游缺陷、权限或依赖无法继续完成该范围 |
| 待验收 | 实现已提交，仍需按锁定场景独立验证 |
| 已完成 | 锁定任务要求全部满足，证据可独立复现 |
| 暂缓 | 有明确理由暂不推进，不代表完成 |

**不得把单元测试通过、受控宿主通过或一个功能 slice 通过，扩大解释为整个 T 任务完成。** 同一任务可以同时有部分完成项和阻塞项。

## 总体状态

| 项目 | 当前判断 | 依据 |
|---|---|---|
| 设计基线 | **已锁定** | 第 01、02 册及锁定记录 |
| R3 P1 | **未通过完整门禁** | Windows 隔离验收：66 项为 56 PASS / 2 FAIL / 8 BLOCKED；不同证据等级不可等同真实端到端通过 |
| 生产部署 | 未获放行 | 未完成完整 P1；本轮未部署 |
| main 分支 | 未合并 | 本轮工作位于开发分支 |

## T01–T16 任务进度

状态以第 02 册定义的任务范围为准。下表是当前已知证据的保守映射，不替代专项报告。

| 任务 | 任务名称 | 当前状态 | 已有证据 / 缺口 | 下一步 |
|---|---|---|---|---|
| T01 | 目标和边界 | 部分完成（本机安装态已核验；体验对照/场景回放未完成） | 候选修复代码提交 `cb13f0f077ef1ff7f28721cbd75a5f25cd7fc87c`（之后仅有文档/交接更新时需核对 HEAD）；工程差异基线 `0be2e5b972a735ce6443ec6e563a8cbaa9a54d3a`；S01–S16 预期/禁止结果、事实所有权、证据责任与差额责任映射已建立；本机当前安装版本已核验，历史体验对照仍未找到。PR base 不等于体验对照版本 | 保留 DSH 0.3.0-rc.5、Life 2.8.7、OneBot 0.12.1 的只读安装证据；候选未安装，上游包完整性匹配；Life overlay 50 文件 30 同/14 异/6 缺，OneBot 29 文件 21 同/7 异/1 缺。历史完整体验对照未找到；冻结可复现当前对照并回放 S01–S16 后再关闭 T01 |
| T02 | 基线和计量 | 部分完成 | Life Host 模型调用观测、场景/路由汇总和阶段耗时已有实现与 Windows CI 证据；后台任务有累计用量；QQ 普通前台逐轮计量仍有缺口，真实账单与长期样本不足 | 补 QQ 前台安全计量，固定同 Session/账号代际的计量边界；真实 usage 缺失标未知，不按字符估算 |
| T03 | 隐私与电脑控制边界 | 待独立复验（历史 2 FAIL，不放行） | 原真实运行层 45/45 PASS、PTC 8/8 PASS、Life 受控 11 PASS；仍有 M09 非法 sender、诊断 ZIP 隐私两个真实 FAIL。本轮候选 `e1d38f057ed5` 已修复两处、同步 /stop 和 connected 残留；Linux 离线 280/282（两项既有 Windows 路径失败在基线复现）；Windows CI #767 282/282；Life50/OneBot31 精确 npm parity PASS | 隔离真实 Host 重跑 M09 和诊断 ZIP canary、原权限回归、/stop/重载，未执行不得判 PASS；仍不部署、不合并 main。见专项审计最新记录 |
| T04 | 当下状态与约定 | 部分完成（主 Session 与 QQ 统一约定工具已接线；真实 Host 待验收） | T04 代码候选 Windows Node 24 CI #818 SUCCESS；集成候选 CI #821 初次通过；最新集成 CI #842 已通过 314/314 离线测试和 Life/OneBot pinned npm parity。QQ 工具仅在 owner-private Agent scope 注册，执行时双侧重新校验 claimed-turn closure，仍复用唯一 Life application/kernel。 | 真实 Host inbox/claimed 唯一关联、Steer/合并/重试/重连、QQ status/accept/revise/revoke 端到端和即时撤权待实机复验；后续还需任务引用、可用记忆与 T13 备份恢复；见 [T04 专项](T04_CURRENT_AGREEMENT_20261229.md) |
| T05 | 一次自主经历与一次接话 | 部分完成（隔离证据准入与版本化候选引用已实现） | 集成候选最新 CI #842：314/314 PASS；T05 有 live/simulation 严格隔离、模拟存储隔离、每版本最多 16 个候选引用、版本变更/撤回清理旧引用、重复观察幂等；不授予发送权。真实音频证据与实际自主经历 provider 尚未接入。 | 接入可信真实观察来源，验证真实声学证据和自主浏览/情绪兴趣链；接通已有 QQ 自然接话，不增加无依据模型调用；完成跨天体验回放后再关闭 T05；见 [T05 专项](T05_PASSIVE_EVIDENCE_REPLAY_20261229.md) |
| T06 | 一次受托任务 | 部分完成 / 局部阻塞 | 集成候选最新 CI #842：314/314 PASS；新增管理员私聊 qq_task_followup 路由与多任务歧义拒绝；中断后将已派发/有工具调用/有 turn 的任务标记 outcome-unknown，未知副作用不自动重试，送达状态与执行结果分开。D04/D07 的真实部分写入根因仍未解决；E01–E08 桌面控制仍 BLOCKED。 | 在隔离 Windows provider 重现并修复/验证 D04、D07；检查真实副作用回执和重启恢复；排查可信隔离桌面的 CUA helper；见 [T06 专项](T06_INTERRUPTED_TASK_OUTCOME_20261229.md) |
| T07 | 第一次联合演示 | 准备中（隔离联合 harness 已通过，完整场景未执行） | 新增 S01–S04 owner/约定/候选/任务 follow-up 联合模拟和 S05 跨管理员私聊隔离测试；CI #842 314/314 PASS。自然语言自动拆意图、真实 Host follow-up/文件改序、真实浏览/声学、QQ 自然接话、群聊 20 轮、真实 Windows 副作用恢复仍未验证 | 先补 T02 真实观测、T04 Host 绑定、T05 真实/标记模拟经历接话、T06 隔离 Windows 任务实际成果，再运行完整 S01–S06；见 [T07 准备报告](T07_JOINT_DEMO_PREPARATION_20261229.md) |
| T08 | 具体记忆与遗忘 | 部分完成（历史证据待复核） | 有既有 P0 记忆集成证据；新基线下私密摘要、明确记忆、纠正、删除、派生内容与恢复闭环尚未全部复验 | 按 S07/S08 补证，重点核查 private-social 摘要与删除联动 |
| T09 | QQ 对话与场景切换 | 部分完成（历史证据待复核） | 有流式回复、取消、群聊隔离和发送回查实现；尚缺新场景下完整对话质量与群聊 20 轮边界联合验收 | 按 S09 覆盖连发、引用、玩笑、倾诉、任务混合与群聊 |
| T10 | 自主生活、情绪与关系反馈 | 未启动（新基线验收） | 机制已有，但跨天兴趣、情绪回忆、反馈后分享变化和跨端去重缺少新基线证据 | T08/T09 后进行跨天观察，不预先削减自主节律 |
| T11 | 复杂任务与技能复用 | 部分完成 | 后台任务框架、取消与状态隔离有实现和受控测试；复杂多步改口、部分恢复及 Skill 读取/权限重绑定仍需完整场景验收 | 补 S12/S13；复用技能时重新绑定当前身份与授权 |
| T12 | 语言、梗与表情包 | 部分完成 | 已有语言风格成长、梗/表情包相关实现与局部回归；长期表达质量、场景尺度和拒绝后不再使用仍需验收 | 按 S14 对比私聊、群聊、严肃任务和拒绝反馈 |
| T13 | 故障、配置与恢复 | 部分完成 | 有任务生命周期、清理、账号围栏与备份相关测试；同秒备份根因、真实热重载、旧数据恢复和完整回退仍有缺口 | 复现备份问题，完成 Windows 热重载与恢复专项验收 |
| T14 | 体验和真实费用对照 | 部分完成 | 有 Token 观测与性能微基准；没有足够真实长期样本证明总费用变化，也未完成完整体验配对对照 | 先补数据覆盖与质量基线，再在获准条件下观察真实使用 |
| T15 | 小范围切换与回退 | 未启动 | 没有本基线下获批并完成的真实切换与回退证据 | T14 达标且获得对应执行授权后进行 |
| T16 | 总体验收与交接 | 未启动 | 全部 S01–S16 与六项目标尚未形成可独立复现的完整证据包 | 最后执行，按实际可放行范围出具验收与维护交接 |

## R3 P1 专项验收看板

以下数字来自 [R3 Windows 隔离验收报告](R3_WINDOWS_STAGING_ACCEPTANCE.md)，只对报告所记录的版本、工具和隔离环境有效。

| 组别 | 结果 | 说明 |
|---|---:|---|
| A RuntimeContext / 权限 | 12/12 PASS | 受控宿主 |
| B 生命周期 / 清理 | 11/11 PASS | 受控宿主；真实配置热重载未运行 |
| C Windows shell / Job | 10/10 PASS | 真实 Windows 工具，合成 LLM/QQ stub |
| D 文件副作用 | 5 PASS / 2 FAIL | D04、D07：取消后部分写入结果被上游 pipeline 丢失 |
| E 桌面控制 | 8 BLOCKED | CUA helper 返回 NATIVE_IO，未进行窗口/输入实测 |
| F 通知 / 账号切换 | 11/11 PASS | 受控 transport，不是真实 QQ WebSocket |
| G Token / 性能 | 7/7 PASS | 使用合成 usage；不是实盘计费或端到端耗时 |

**总计：66 项，56 PASS / 2 FAIL / 8 BLOCKED / 0 NOT RUN。** PASS 跨越不同证据等级，不能解释为 56 项全部真实宿主端到端通过。完整细节、复现命令和证据目录见专项报告。

## 当前优先队列

**T03 放行前置：** 复验 M09 与安全诊断导出修复候选；不能仅凭离线测试解除原 FAIL。

1. **P1 门禁阻塞：D04/D07。** 保留部分写入的真实证据，修复或获得上游明确契约后，在隔离 Windows provider 重跑；禁止把结果未知说成未执行或已回滚。
2. **P1 门禁阻塞：E01–E08。** 在可信隔离桌面排查同版本 CUA helper 的 NATIVE_IO；在真正到达窗口/输入阶段前，不用模拟测试冒充通过。
3. **补充 T02：QQ 前台计量。** 先确认同 Session、同账号代际的累计读数差值可信，缺失或重置时 fail closed，不估算。
4. **T01/T07：场景映射与联合演示。** 把现有证据映射到锁定的 T/S 条目，避免重复劳动；前置齐备后优先完成第一次完整联合演示。
5. **T08：记忆隐私闭环。** 核对普通摘要、主人明确要求记住的内容、原文例外、派生内容、备份和删除联动。

独立且不受上述阻塞影响的工作可以继续，不必等待所有 P1 项目全部解决。

## 更新记录

| 2026-12-29 | T03 实机报告确认 37 项中 2 项真实原生 read 越权失败、35 项因停止条件未运行；修复后在 QQ Agent scope 安装 DSH `ctx.tools.guard()`，增加原生工具/`run_code` 拒绝测试及 host probe，修正 Life 主人主动分享 `dm:` 前缀。Windows CI #761 278/278；OneBot 29/29、Life 50/50 patch parity 通过。真实 Host 复测仍待执行 | `docs/T03_IDENTITY_BOUNDARY_AUDIT_20261229.md`、`scripts/verify-qq-tool-guard-host.mjs`、CI #756 |

| 日期 | 更新内容 | 依据 |
|---|---|---|
| 2026-12-29 | T03 复验（HEAD `2433e5f…`，代码候选 `cb13f0f…`）：真实 runtime 进程内原生工具 45/45 PASS（A5/A6 已修）、真实 PTC `run_code` 8/8 PASS、Life 主人隔离与主动分享受控集成 11 项 PASS；check-all 278/278、patch parity、stage_cli、CI #764 过（离线）。**仍 2 FAIL**：非法 senderId 在合法群聊获 member-all；真实诊断 ZIP 泄露合成账号/host/内嵌凭据/本地路径/普通私聊正文。T03 阻塞不放行，生产未部署。 | `docs/testing/T03_HOST_ACCEPTANCE_REPORT_20261229.md`、本地复验 artifacts、GitHub Actions #764 |
| 2026-12-29 | T01 本机安装态核验：生产 DSH 0.3.0-rc.5、Life 2.8.7、OneBot 0.12.1；候选未安装；npm 完整性匹配；Life 50 文件 30 同/14 异/6 缺、OneBot 29 文件 21 同/7 异/1 缺。未找到完整历史体验对照；T01 继续部分完成 | `docs/T01_BASELINE_AUDIT_20261229.md`、本地报告提交 `266452e` |
| 2026-12-29 | 建立动态进度总览；按锁定的 T01–T16 映射现有证据，明确 R3 P1 的 FAIL/BLOCKED 项和下一步 | 第 02 册、第 03 册、HANDOFF-UNIFIED-20261229、R3_WINDOWS_STAGING_ACCEPTANCE |
| 2026-12-29 | T03 身份边界审查进入实现阶段：新增 fail-closed Session authority、成员工具目标范围、Life 主人独立绑定和诊断脱敏；Windows CI #744、277/277 离线测试与 Life 50/50、OneBot 29/29 patch parity 通过；真实宿主验收未执行，不计为完成 | `docs/T03_IDENTITY_BOUNDARY_AUDIT_20261229.md`；开发分支 `codex/t03-identity-boundary-audit-20261229` |

## 每次更新时的记录要求

- 更新表格中的状态、证据、下一步时，写明对应 commit、报告或 CI run；必要时新增带日期的更新记录。
- 只把完整满足第 02 册结束条件的任务标为“已完成”。部分通过必须保留缺口。
- 代码提交、离线测试、受控宿主、真实 Windows 工具、真实 QQ/模型和生产运行是不同证据等级，分开描述。
- 新发现失败时先记录失败，再记录修复；不能删除历史失败来制造连续通过的假象。
- 任务依赖或验收定义若需改变，先走项目所有者审查，不在本文件里自行改写锁定计划。
- 交接双方仍按 README 中的交接规范执行；本表是进度总览，不替代任务级交接记录和专项验收报告。



## 2026-12-29 M09 与诊断导出修复（待独立复验）

- **范围：T03 / S05。** 接手基线 `c53309f4ede46a41ce351e40feb722245c05695c`，候选代码提交 `e1d38f057ed59eec27025ce80af718f039184a2b`（远端 Git tree 与本机测试树完全一致）。修复的是实机报告的两项 FAIL，未改变 01/02 锁定基线。
- M09：`normalizeQqUserId` 统一原有 QQ 用户 ID 格式；真实 OneBot 规范化、直接 normalized 入站、dispatch、FIFO 和 authority 层拒绝非法/非标 sender。非法显式 sender 不等同于无 sender 的既有群宿主/旁观回合，不获得成员工具档；既有合法成员、管理员与中途撤权路径保留。
- 诊断：将 pinned OneBot 0.12.1 的实际 `health.js` 纳入 overlay，复用原 ZIP writer。导出只含 `health-report.txt`（固定标签、状态、计数和文件大小）与 `config-snapshot.json`（明确白名单，配置状态/枚举/布尔值）。不读取或打包原始/轮转 trace、actions、inbox；不含账号、主机地址、凭据、路径、自由文本、完整原配置或故障详情。指定参考号仅匹配本地近期记录，不进入 ZIP 文件名/内容；同秒文件不覆盖。正常 /doctor 摘要也采用相同隐私边界，命令反馈只给文件名和固定错误提示，原始文件仍由原模块本地管理。诊断细节减少是出于安全边界的有意取舍，不是删除本地诊断能力。
- 一并修复低风险卫生残留：/stop 同时清 role 与 sender FIFO；connection.stop 将 connected 状态明确置 false。新增对应测试。不修改人格、记忆、自主生活、模型路由或 Token 策略。
- **离线 Linux Node v24.24.0：** `node scripts/check-all.mjs` 141 文件语法、发行补丁覆盖、隐私扫描均通过；282 个测试中 280 PASS / 2 FAIL，失败均为既有 Windows 绝对路径/计划任务 wrapper 用例（test/memory-backup、test/plugin-memory-backup），原始 `c53309f` 工作树独立复跑同两项失败（9/11 PASS）。不能把 Linux 全量写成通过；目标 Windows CI 必须独立完成。
- **精确 npm parity：** 使用两套 pinned npm tarball，`node scripts/verify-patch-apply.mjs --local-archives <dir>` PASS：Life 50/50、OneBot 31/31 逐字节 LF 一致；native ESM memory runtime、Session rebind 1/1 PASS。OneBot 增量同步补丁从真正的 0.12.1 npm 包 + 原 base patch 重建。专项测试使用真实候选模块与模拟周边服务，覆盖非法 sender 入站/FIFO/工具拒绝、ZIP 实际生成与 CRC 检查、嵌套和未知配置 canary、原始与轮转日志原样保留、同秒导出、命令路径泄露和 /stop、断开状态。
- **未完成：** Windows CI 当前尚未取得结果；真实 DSH Host M09 与诊断 canary 复验尚未执行，原报告 FAIL 不因离线回归抹去。必须以该新候选在临时隔离 profile 中重新验证合法与非法身份矩阵、真实原生工具/PTC 旧回归、/doctor 和实际 ZIP 每个 entry（含轮转与嵌套凭据）、/stop、热重载/断开、Life 主人共享通道。真实桌面 CUA/QQ 外发仍未执行；不得部署、合并 main 或放行 T03。
- 回退：保留 `c53309f` 的历史证据；如新实现出现问题，应保持受影响的工具/导出关闭并继续修复，不回退到已知越权或泄漏路径。

### Windows CI 复核（代码候选 e1d38f057ed5）

[Windows Node 24 CI #767](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52504573648) 已完成 SUCCESS。读取[实际 job 日志](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52504573648/job/162434797703)确认：282/282 PASS、0 FAIL；全部 check-all 门禁通过；Life 50/50、OneBot 31/31 精确 npm patch parity，native ESM memory runtime 与 Session rebind probe PASS。前一段 Linux 路径失败为目标平台差异，保留原结果，不修改 Windows 用例。现仅待独立隔离真实 Host M09、诊断 ZIP canary 和受影响路径复验；仍不宣称 T03 通过。


### T04 Windows CI #781/#782 复核（2026-12-29）

- 最新 QQ 来源/Host claim 代码提交 `30e00937029b` 的 Windows CI #781 失败于两处测试层回归：InboundPipeline 临时沙箱未复制新增的 `qq-agreement-owner-turn.js`；身份边界测试仍使用旧断言，错误排斥当前 Life owner 同时满足 `adminUsers` 的实时权限复核。没有发现运行时代码测试失败证据。
- 测试修复提交：`ef4070aa46eb` 为沙箱补齐真实 helper 依赖；`b337ec9d19ac` 将旧否定断言改为验证 configured Life owner chat、当前 admin membership、accountGeneration 与 QQ channel owner 绑定同时成立。未修改运行时授权规则。
- Windows CI #782（[run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52518874620)，[job log](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52518874620/job/162482924648)）SUCCESS；测试、语法、隐私、patch coverage 与 pinned overlay parity 均成功。此结果仅覆盖当时提交，不代表真实 Host claim、QQ 约定工具注册或 T04 端到端完成。
- 当前 head：`b337ec9d19ac1cd0a3db5ed6b3b963e1b3ba3249`。PR #22 继续 Draft；不部署、不合并 main。


### T04 跨渠道幂等与 CI 文档扫描修复（2026-12-29）

- `life-agreement-application.mjs` 的幂等事件 ID 现在按可信 turn 来源分命名空间：主 Session 为 `main:`，QQ 为 `qq:`；旧主 Session turn 未提供 channel 时保持 `main:` 兼容。模型参数不能指定该字段，来源只来自 Host/QQ tracker。
- 新增回归：主 Session 与 QQ 使用相同平台消息 ID `42` 时，QQ 后续改口必须作为新事件处理，不得误判成同一消息重放。同步更新 `dsh-dafeiyu-life-overlay-sync.patch` 的新文件 blob 与 hunk 元数据。
- Windows CI #785 的代码测试阶段通过，但隐私扫描发现进度文档裸写了 Actions run/job 数字。已将这些数字仅保留在精确 GitHub Actions URL 中，并修正 T04 状态/证据记录；这是文档扫描误报触发，不是运行时代码或测试失败。新 head `b902932d1c094a5649670b074b85a79d549e9d7b` 的 CI 结果待复跑。
- 保留 #781、#785 历史失败记录，不删除失败证据；PR #22 仍 Draft，不部署、不合并 main。


### T04 Windows CI #786 复核（2026-12-29）

- 当前代码候选 `11e02220e5503101efb6c3280958db08c2553477` 的 Windows Node 24 CI [run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52519552149) SUCCESS；实际 [job log](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52519552149/job/162485215633) 显示测试/语法/隐私/patch coverage 与 pinned upstream overlay parity 两个主要门禁均成功。
- 此结果只验证该提交的代码与发行补丁一致性，不证明真实 DSH Host inbox/claimed 事件、QQ ownerAgreement 工具、撤权/重连或端到端双渠道行为通过。
- PR #22 保持 Draft；不部署、不合并 main。下一步是在不开放生产写入的前提下，继续完成 QQ 到既有 ownerAgreement application 的受控接线与离线测试；真实 Host 复验按用户安排暂缓。

### T04 QQ 约定工具受控接线（2026-12-29）

- 将 Life 现有 ownerAgreementTool descriptor 通过 Symbol 共享通道暴露给 QQ；只在配置的主人私聊 Agent scope 注册，不向群聊、普通私聊或其他管理员开放。
- 每次执行都重新绑定当前 Agent 的精确 claimed-turn closure；OneBot 校验当前 session 对应 owner-private chat、Agent 仍 running、channel 实例仍是当前实例，再由 Life bridge 校验当前 owner ID、功能开关和 turn closure，最终调用同一个 Life ownerAgreement application / kernel。QQ 不建立第二份约定状态，不接受模型提供的身份、账号、turn ID 或消息 ID。
- 新增纯函数 gate/tool descriptor 测试；修复 Windows runtime sandbox 对新 gate 模块的复制。当前 Windows Node 24 CI [完整门禁和发行补丁验证](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52529956141) SUCCESS：299/299 离线测试；Life 2.8.7 53 文件、OneBot 0.12.1 33 文件 pinned patch parity；主 Session agreement runtime、memory runtime、Session rebind probes 均通过。
- 此项只证明当前提交的 Windows CI、离线合同和 npm 发行补丁一致，不证明真实 Host inbox/claimed 事件能在所有 Steer/合并/重试/重连场景唯一关联，也不证明真实 QQ 端到端撤权/版本变更行为。T04 仍部分完成；等待安排实机复验。不部署、不合并 main，PR #22 保持 Draft。


### T04–T07 当前集成与准备状态（2026-12-29）

- 新建集成分支 `codex/t04-t05-t06-integration-20261229`，Draft PR [#25](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/25)，以最新 T04 代码/文档 head 为基底。没有直接合并旧 PR #23/#24，也没有覆盖旧分支历史。
- T05 只移植其 kernel/证据准入/候选留存/test/report；保留 T04 最新 index.js ownerAgreement 参数和主 Session/QQ 幂等命名空间，未复制 T05 旧分支里会移除这些接线的 index/application 版本。
- T06 只移植 async-task-runner.js、对应测试与报告；保留最新 T04 OneBot bridge/tools/owner agreement patch。发行补丁在对应原有层内更新，没有重复 path。
- Windows Node 24 [CI #821](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52530754621) SUCCESS：310/310 离线测试，语法/隐私/patch coverage 通过；Life 2.8.7 54 文件、OneBot 0.12.1 33 文件 pinned npm patch apply/parity；agreement runtime、memory runtime、Session rebind probes 通过。
- 该结果只代表隔离集成候选通过 CI/发行一致性，不代表 T04/T05/T06 真实体验验收。T05 真实声学/浏览 provider 未接入；T06 D04/D07 根因仍待验证；T03/T04 Host 复验未执行；T07 联合演示未开始。不部署、不合并 main。


### T07 准备状态（2026-12-29）

- 已建立 [T07 联合演示准备报告](T07_JOINT_DEMO_PREPARATION_20261229.md)，将锁定 S01–S06 转成统一脚本、必须证据和禁止结果矩阵。
- T07 尚未执行。当前集成候选 CI #821 通过不能替代 S01–S06 联合演示；尤其 S02 任务运行时 follow-up 改序、S05 两管理员跨群权限边界、S06 真实 Windows Host 部分副作用恢复仍无联合实证。
- 实机复验暂缓期间只做隔离准备和可验证的离线开发，不标记 T07 完成，不提前进入 T08。

### S02 follow-up 增量（2026-12-29）

- 在集成分支新增 admin-private qq_task_followup，调用 AsyncTaskRunner.followup，将补充要求投递给原任务 Agent；不创建新任务、不接收模型提供的身份或账号 ID；多活动任务必须指定 task_id。
- 新增两项回归覆盖唯一任务、权限拒绝、超长文本、完成后拒绝、多任务歧义与精确 task_id 选择。Windows Node 24 [CI #835](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52533210519) SUCCESS：312/312 PASS，Life 54 文件、OneBot 33 文件 pinned npm parity。
- S02 仍未实机通过：需要确认主聊天模型何时调用、真实 task Agent 是否采用新要求并产出正确文件、无关闲聊不误触发。T07 不因此放行。

### S02 最新集成复核

提交 `e0d355cdf0a7ff7fff181d8c6b036f592961840d` 的 [Windows CI #836](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52533574581) 已通过：312/312 离线测试，Life 54 文件、OneBot 33 文件发行补丁一致。重复工具注册与私聊 ID 正则修复已通过该候选门禁。真实 Host 任务追加、最终文件排序、撤权与自然语言误触发仍待验收；T07 不放行。下一步优先 T05 可信观察接线，不以标题或 ASR 冒充声学证据，不新增默认模型调用。

### T07 隔离联合 harness（2026-12-29）

- 新增 test/t07-joint-simulation.test.mjs，将 S01–S04 的约定版本、模拟候选、静默跨日、同一任务 follow-up 放进同一 owner/account 临时环境；S05 增加第二管理员、普通成员和群聊不能跨私聊/群聊触达他人 task ID 的检查。S06 仍由独立 T06 部分写入/重启 suite 覆盖。
- Windows Node 24 [CI #839](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52534212402) SUCCESS：314/314 离线测试，Life 54 文件、OneBot 33 文件 pinned npm parity。
- T07 仍未完成：自然语言拆意图、真实 Host follow-up/排序输出、真实浏览音视频、QQ 跨天自然接话、群聊 20 轮和真实 Windows 副作用恢复尚未联合验证。
### S05 成员/群聊拒绝增量（2026-12-29）

- T07 harness 进一步验证：非管理员私聊、群聊和另一管理员的私聊都不能将 follow-up 投递到原管理员的活动任务。
- Windows Node 24 [CI #842](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52534802480) SUCCESS：314/314 PASS；Life 54 文件、OneBot 33 文件 pinned npm parity。
- 这不替代群聊 20 轮上下文隔离、真实电脑控制和跨群隐私实机演示。

### 管理纠偏决定（2026-12-29）

所有者批准补充独立架构审查、功能/结构双重验收、迁移台账和自动化架构门禁。保留锁定设计及原任务依赖。现有 CI #836 的 312/312 仅为对应离线和发行证据；不能证明架构迁移完成。先补 T01 完整依赖/注册/归属基线，再复核 T03–T06；T05 新功能暂缓至相关结构路径核查，T07 未放行。详见 [工作约定](PROJECT_WORK_RULES.md) 和 [迁移台账](ARCHITECTURE_MIGRATION_LEDGER.md)。本次管理变更未实现新架构 CI 门禁。


## 2026-12-29 T01 发行依赖图 AST 审计进展（集成分支）

- 本分支 HEAD 后续提交已推进至 `4ad943f83bcba976cc26494763a267297a42c63c`；此处记录的代码状态与原 R3 历史交接分支不同，不能把旧表中的候选 SHA 当作当前 HEAD。
- Windows Node 24 CI #878（代码 `a8e3be5`）SUCCESS。实际发行包 Life 2.8.7、OneBot 0.12.1 与 shared 扫描：词法 438 nodes/1104 edges/667 external/0 unresolved/6 dynamic/3 cycles；Acorn 8.15.0 AST 438/1105/666/0/4/3。AST 已分类禁止边 0、循环扩张 0；分类覆盖 7 classified、431 unclassified、0 missing。双图产物已归档，artifact archive from CI #878。
- CI #870 分类覆盖回归 SUCCESS；CI #875 Acorn 真实解析专项 SUCCESS。提交 `62f6ed2` 增加 AST 图解析、循环与 fail-closed 测试；提交 `4ad943f` 增加逐条差异输出，CI #882 查询时仍运行中，未判结果。
- T01 仍进行中：差异清单尚未审查；431 模块职责未分类；包级/exports/动态注入、require 遮蔽、状态唯一写入者、配置唯一来源、注册/释放、旧路径退出均未完成；独立架构审查未执行。AST 仅覆盖静态语法可见依赖，不等于完整运行时图。
- Acorn 固定直接版本 8.15.0，但尚无提交的 package-lock/integrity lock；CI 以 npm install 安装，供应链可复现性仍待补齐。实机复验按所有者指示暂缓，独立工作继续。T07/T08 不放行。


## 2026-12-29 T01 AST 热点审查与 T06 授权边界候选

- 已下载审查 CI #878 的双图归档 artifact archive from CI #878。AST 图 438 nodes/1105 edges/666 external/0 unresolved/4 dynamic/3 SCC。入口最高出度为 Life index.js 284、QQ bridge.js 43；高出度不自动视为合格装配层。高入度基础设施候选为 storage-location.mjs 35、storage-layout.mjs 31、durable-file-lock.mjs 24、context-budget.mjs 21，需逐项确认接口稳定性和是否混入业务决定。
- 已展开三组循环具体边并登记未批准：cold-state-snapshot / portable-disaster-queue / storage-migration-queue；storage-location / storage-vision-cache-access；QQ prompt-setup / prompt。四个动态候选为 Life hostdeps.mjs:88、selfcheck.mjs:63、QQ client.js:88、gif-sheet.js:20；client.js 的动态模块为宿主 static seed UI primitives，仍需契约登记与 fallback 验证。其余 upstream 候选待解析。431 个未分类模块未按名称批量猜测。
- T06 候选已把后台任务追加的通用 admin 当前轮证明与 Life 主人专属通道校验分离：通用证明仍复核原始私聊事件、host dispatch/claim、精确消息绑定、当前 adminUsers、bot ID 与账号代次；Life agreement 仍要求 lifeOwnerQQ 和当前 channel owner 一致。代码提交 32e78416、28096e8e、7920bba4、50fc69ad、5fdeb825；结构回归已加入。CI #895 对代码提交 a762978 运行中，结果未知；后续文档同步提交 eafb8a17，需在其 CI 中复核。实机撤权和真实后台追加仍待复验。
- T01 仍进行中；未分类模块、逐条词法/AST 差异、动态依赖契约、状态唯一写入者、配置唯一来源、注册释放、旧路径退出及独立审查未完成。T07/T08 不放行。


## 2026-12-29 CI #904：发行闭环通过，AST 差异复核启动

- CI #904 Windows Node 24 SUCCESS：语法、补丁覆盖、隐私、327 离线测试、实际 pinned npm 发行包补丁应用与逐文件一致性、AST 提取/审计、Session handover 隔离全部通过。
- T06 的 bridge.js/tools.js 修改先前只在 overlay，CI #900 拦截了发行包差异。现新增 patches/dsh-onebot-qq-final-sync.patch，并将最终增量层加入补丁应用和覆盖验证；CI #904 实际从 pinned OneBot 0.12.1 包应用后 33/33 文件一致，Life 2.8.7 54/54 文件一致。
- AST 图 438/1105/666/0/4/3（nodes/edges/external/unresolved/dynamic/cycles），词法图 438/1104/667/0/6。已记录词法漏报和误报差异：cold-maintenance -> cold-state-snapshot 是 AST 发现的静态边；cold-state-snapshot/runtime-log-archive 的 node:fs 由 AST 发现；portable-disaster-queue 的重复 node:fs/worker_threads 计数及 node:sqlite 仅词法命中待按源代码复核。
- 已确认 qq-durable-store.mjs:117 只是 `legacy import (once)` 注释造成词法动态候选误报。AST 动态候选 4 条：hostdeps.mjs:88、selfcheck.mjs:63、QQ client.js:88、gif-sheet.js:20；QQ client.js 的常量模块 ID 是宿主 static seed UI primitives，并有 fallback shim；其余动态依赖仍待逐个查明。fonts.js:278 仅词法候选，尚未复核。
- 3 组历史 SCC 未变化且无扩张，但均未批准；分类仍 7/438，431 未分类。CI 绿灯不等于 T01 架构验收通过。
- T06 代码发行闭环已证实，真实宿主撤权、Life channel 故障时任务追加、实际 OneBot transport 场景仍待实机验证。PR #25 仍 Draft，main 与生产环境未动。

## 2026-12-29 CI #906：发行一致性恢复与 AST 差异基线

- 修复 QQ final-sync patch 使用非标准文件分隔头导致的发行补丁比较失败：改为标准 `diff --git` + index 文件头。Windows CI #906（提交 `d830e24`）全流程成功：语法/隐私/离线测试、Life 与 QQ 补丁应用逐字节一致、Acorn fixture、AST 发行图提取和回归检查均通过。
- 最新 AST 图 438/1105/666/0/4/3（nodes/edges/external/unresolved/dynamic/SCC）；词法图 438/1104/667/0/6。差异已输出并登记：AST 补出 cold-maintenance→cold-state-snapshot 与两个 node:fs 引用；词法对 portable-disaster-queue 中 node:fs、worker_threads 重复计数，并误计 node:sqlite。词法另报 qq-durable-store:117 与 t2i/fonts:278 两个动态候选，AST 未报，必须源码复核后才能关闭。
- 三组历史 SCC 仍未批准；分类仍 7/438，431 个模块未分类。T01 未完成，不得将空边界规则命中或无新增循环写成结构验收通过。继续审查差异、动态加载契约、循环依赖职责、状态唯一写入者及配置唯一来源。实机验证仍按原安排暂缓。


## T01 后续：两项模块职责完成证据分类

在 CI #904 的 AST 图基础上，逐项查看了 `owner-dm-agent.mjs`、QQ `tools.js` 的实际 import/exports 与公开职责，新增两条窄分类：`owner-dm-agent.mjs` → behavior-application（Owner DM agent/use-case orchestration）；`dsh-onebot-qq/lib/tools.js` → channel（OneBot tool registration、协议参数适配与工具调用入口）。新增 `test/architecture-boundaries.test.mjs` 回归锁定这两条记录。分类数由 7 增至 9，未分类由 431 降至 429；这不代表文件内每个函数均完成迁移，也不豁免入口内部的业务判断。Life `index.js`（292 imports/1,072,299 chars）及 `long-term-memory.mjs` 仍混合多个职责，暂不整文件标成 composition root 或 memory kernel/application，需按函数/写入点拆分证据后再定。


## 2026-12-29 T01 后续分类候选

- 远端核对：集成分支 HEAD `2697de5`，CI #912 SUCCESS；Windows Node 24 完整门禁、发行补丁应用/Overlay 对比、Acorn AST 审计均通过。#911 也 SUCCESS。
- 新审查并登记两个模块：`life-passive-agreement-evidence.mjs` 为行为应用层（证据准入/保留用例，内核持有最终状态）；`qq-owner-agreement-gate.mjs` 为 QQ 接入层（当前主人轮次与生命周期适配，不拥有约定状态）。新增分类回归测试。
- 本次候选提交仅包含分类和测试，待新 CI 结果。历史循环、动态加载契约和剩余 427 个未分类模块仍待审查。未做真实 Host/QQ 实机验收，不放行 T01/T07。


## 2026-12-29 T01 分类复核 CI 结果

- 新增的两个模块职责分类及分类回归测试均通过：CI #913、#914 SUCCESS；文档提交候选 CI #915 SUCCESS。完整 Windows Node 24 门禁及 Life 54/54、OneBot 33/33 发行文件逐字节 LF 归一比较通过。
- AST 438/1105/666/0/4/3；分类 11/438，427 未分类，缺失 0；禁止边 0，循环扩张 0。历史三组循环仍未批准。T01 不关闭，不放行 T07。
- 下一步：核对上游包动态加载候选和三个 SCC 的真实模块职责，建立状态唯一写入者/注册释放证据；不因 CI 全绿推断架构已经完成。


## 2026-12-29 T04/T05 状态写入与接线核对

- 代码核对确认 Life `index.js` 单点装配 `createLifeAgreementKernel` / `createOwnerAgreementApplication`；QQ 通过 `qq-owner-bridge` 的 fail-closed gate 传递可信主人轮次。Kernel 私有 `save` 以事务锁、临时文件 wx、0600 权限及原子 rename 承担约定状态写入；`change` 和 `retainOpportunity` 是写入口。
- 发现 T05 生产接线缺口：`createPassiveAgreementRetention` 存在于模块中，但 Life `index.js` 未实例化/接入该用例。现有模拟与 kernel 测试不等于生产观察端口已接通。保持只读/无发送约束，不扩展能力。
- CI #913/#914/#915 均 SUCCESS；当前架构分类 11/438，427 未分类，历史 3 组 SCC 仍未批准。下一步先建立 T05 观察端口及 wiring/lifecycle 证据，补充唯一写入者与无旁路回归，再继续动态依赖和 SCC 审查。实机验证仍暂缓，T01/T05/T07 不放行。



## 2026-12-29 QQ UI 动态依赖兼容修复

- T01 继续审查 AST 动态候选：QQ `client.js` 的宿主 UI seed 是固定模块 ID，fallback 为本地 `fallbackUi`。原 gate 仅检查 Switch，却无条件映射另外六个组件，存在部分导出/版本错配时不 fallback 的缺口。
- 已改为七个 UI primitive 全部满足函数契约才启用宿主组件；否则整组回退本地 shim。同步更新发行 final-sync patch，并增加 wiring 回归测试。CI #920/#921 待验证，尚未把补丁应用成功写成事实。
- 动态候选剩余 Life hostdeps/selfcheck、QQ gif-sheet；三组 SCC 仍未批准。T01 继续部分完成。


## T01 QQ UI seed 修复发行验证更新

- CI #924 SUCCESS，完整通过 Windows Node 24 离线门禁、pinned npm 补丁应用、Life/OneBot overlay 一致性和 AST 发行依赖审计；它验证了 host UI 完整组件 surface 检查的发行补丁闭环。
- 随后将导出解析调整为先检查完整 named export，再检查完整 default export，避免不完整 default 属性遮蔽完整命名导出；overlay、final-sync patch、wiring 测试均已同步。#925–#928 正在/排队验证该最终版本，尚不提前宣告最终候选通过。
- 本次仅修正宿主设置 UI seed 的动态依赖兼容性；T05 观察接线、剩余动态候选、三组 SCC 和大部分未分类模块仍未完成。



## 2026-12-29 QQ UI seed 最终候选 CI 结果

- CI #928（final-sync hunk 计数修正后的候选）、#929（补充 named/default export 选择回归）、#930（架构台账更新）与 #931（本进度更新前的候选）均已 Windows Node 24 SUCCESS。#930/#931 完整通过离线门禁、发行补丁覆盖、pinned npm 包补丁应用与 overlay 一致性、Acorn AST 提取及发行依赖审计。
- 最终实现先检查完整 named export surface；若不满足，再检查完整 default export surface；二者均不满足则使用本地 fallbackUi。七项组件缺一不可。发行 final-sync patch 与 overlay 已一致。
- 中间提交 #926 因 overlay 已更新而 final-sync patch 尚未同步，CI 检出 client.js 发行结果不一致；#927 又检出 patch hunk 计数错误。两项均已修复，后续 #928–#931 成功验证。保留失败记录，避免将修复过程误记为一开始即通过。
- 本次只关闭 QQ UI seed 部分导出兼容缺陷。T01 其余动态候选、三组历史 SCC、427 个未分类模块仍待审；T05 真实声学观察适配器和生产接线仍缺；未做真实宿主 UI seed 缺项测试。

## 2026-12-29 接手后的 T01、T03、T04、T06 离线推进

- 核对远端起点 `60b637e`，PR #25 为 Draft。#932 SUCCESS：AST 图 438/1105/666/0/4/3（模块/内部边/外部引用/未解析/动态候选/SCC）。先前词法扫描已经被 Acorn 补充，但 AST 违规只报告。
- `042fcc2`、CI #933 SUCCESS：AST 图现在实际执行门禁，保存引用行号、导入绑定、SCC 边；分类 22/438，416 未分类，3 组历史循环仍未获批准。后续增加渠道直连记忆内核、共享层反向依赖和动态 operand 替换反例，本地 10/10。
- `98661c9`、CI #934 SUCCESS：修复 Life index.js 缺少 ownerAgreementTool 导入导致 QQ bridge 装配失败，注册失败、热重载时释放旧桥、定时器与通道。离线装配片段 0/2→2/2。独立审查发现 OneBot 先启动或 Life 重载后仍有传输绑定及已注册 Agent 工具闭包问题，未关闭 T04。
- `5ca5643`、CI #935 SUCCESS：T06 原文及唯一任务编号绑定、非 Life 管理员新私聊撤销旧票、追加只开放于运行期。新增单次同步 claim 防止并发重放，保持 Life 独立资格，称谓区分任务委托人与主人；本地 24/24。
- T03/T06：任务通知在 outbound 提交前再验证当前权限与账号，带权限围栏的通知不得进入无身份的重连队列。离线使用真实 runner/outbound、模拟 transport，19/19，包括 F06d 排队中撤权无私有发送。五个变更文件的 final-sync 补丁在前序底稿应用后哈希一致。待新 CI 验证完整发行。
- 待证：T06 在旧入站事件经异步排队后重新签发的可能性须补时间水位反例，D04/D07、真实 Host 复验仍暂缓；T05 未接入可信声学证据，不启用无依据的生产留存。T02 真实逐轮费用缺样本，未改变生活频率。整体仍在 T01–T07，未放行 T07/T08。

- 后续提交 f3c4b42 / #936：全部离线测试通过，发行补丁覆盖检查失败，因为标准 git diff 的下一文件头未被旧 hunk 计数器识别。已修正识别边界，不降低 hunk 数量检查。
- T04/T03：共享通道新增单订阅生命周期，OneBot 先启动及任一侧重载均重新绑定当前通道并解除旧传输；已排队的主动分享使用绑定代次、账号和当前主人管理员资格复核。回执缺失/异常不视为成功，隔离为未知结果，不自动重发。本地 Node24 两种加载顺序/换代及两种未知回执反例 4/4；新发行补丁三个文件应用后的哈希与 overlay 一致。仍需真实 Host、旧 Agent schema 刷新、崩溃后过期租约恢复的未知副作用及主人切换后的持久队列归属核验。完整 CI 以最新候选为准。

- 最终候选 `cb49c32`，CI [#937](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52551817183) SUCCESS：Windows Node24 全量离线、锁定基线、补丁覆盖、两 pinned 发行包应用一致性及 AST 强制门禁全部成功。仍有 416 个未分类、4 个动态候选、3 组历史 SCC；实机和阶段验收未完成。所有已批准的设计原件、main 和生产环境未变更。

## 2026-12-29 T02 前台计量与 T06 入站时序

- 起点 0444f56，#938 SUCCESS。T01 职责分类及 QQ prompt 循环由另一开发者在独立分支推进，未修改其负责模块。
- T02 新增 foreground-usage 服务，在 QQ 真实 turn/start、assistant/message/attempt、turn/end 观察 Host 累计 tokenUsage 投影。只计算同 Session 对象、Agent、账号和连接代际，且存在合法 usage 回执的非负差值；缺失、重置、正回执但零增量、错误时序均明确未知。样本内存有界 512，不包含正文、平台账号或 Session 标识，不影响模型/自主活动。管理员仅能在本人私聊执行 /doctor usage 查看当前连接代际聚合统计，发送前复核实时身份、账号和代际。仅为 provider 投影差值候选，具体 route、重试覆盖、投影更新时间及费用仍需实机账单验证，内存重启丢失，尚非 24–48 小时持久账本。
- T06 在真实私聊入站前建立每个管理员的 ingress watermark。后续新消息（即使被纠正逻辑拦截）使旧的 transport/normalized/rendered/taken source 失效；不同管理员互不影响，校验绑定、撤权、代际和 dispose。旧的弱引用来源只能通过当前 ingress guard 获得有效票据；无新增模型调用。
- Windows Node 24 本地 17/17：qq-agreement-owner-turn、qq-task-followup-boundaries、qq-foreground-usage。九个 QQ final-sync 补丁文件重放哈希逐一等同；完整 pinned 包 CI 待证。真实 Host、费用账单、D04/D07 和 T07 放行仍暂缓。

- 71f5aa8 / [CI #941](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52555476907) SUCCESS，完整 pinned 发行及强制 AST 门禁通过，439 模块、1106 内部边、666 外部引用、4 动态候选、3 历史 SCC，23 已分类/416 待审。后续隐私复核发现仅以账号代际过滤聚合可能暴露其他私聊的活动量，故 QQ /doctor usage 再按调用者本人私聊筛选，账号级聚合保留仅供本地内部观测。新增跨会话反例，相关测试 11/11，九文件补丁重放一致，待新 CI。真实费用和真实 Host 接入仍待证。

- 7e2c4d3 / [CI #942](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52555806795) SUCCESS：Windows Node24 352/352，完整 pinned 包发行、AST 门禁均通过。跨私聊计量筛选已具备发行证据；T02/T06 仍需独立审查和真实 Host 验收。本次保留后续 T01 交付验收额度，未开放 T07/T08。
## 2026-12-29 T01 专项：解除 QQ 提示词循环依赖 + 首批模块分类审查（分支 codex/t01-qq-cycle-module-review-20261229）

- 任务起点为 `origin/codex/t04-t05-t06-integration-20261229` = `0444f560a0fd49ae5ac2aaf83a5393545d87bdc6`，从该提交创建独立分支，未修改集成分支与 main。开发期间远端集成分支前进到 `67b6864`（`71f5aa8`/`7e2c4d3` 的 T02/T06 计量改动，新增 `foreground-usage.js` 并分类为 `observability`），本分支已变基到 `67b6864`，补丁文件与两份文档冲突已按"保留远端内容 + 追加本分支记录"解决。
- 任务一（提交 `d2be3f57c52291161bf7107a604a408d00a650a7`）：新增 overlay `dsh-onebot-qq/lib/prompt-paths.js` 作为 `expandHome` 唯一实现；`prompt.js` 改引 `prompt-paths.js`；`prompt-setup.js` 纳入 overlay 并保留 `export { expandHome }` 兼容，仍从 `prompt.js` 引 `readMemoryFiles`；同步 `patches/dsh-onebot-qq-final-sync.patch`（三文件增量）。提示词注入、记忆读取、隐私隔离、8000/12000 截断规则均未改变。
- 回归：新增 `test/qq-prompt-paths.test.mjs`（9 项：expandHome 语义与 home 覆盖、兼容导出、readMemoryFiles 拼接/失败 warn/截断、~/ 路径、PromptLoader 群私聊选文件/mtime 失效/私有记忆开关/失败 warn、结构断言、模块图断言 `prompt.js→prompt-paths.js` 且无 `prompt.js→prompt-setup.js`、`findCycles=[]`）；更新 `test/task-receipt.test.mjs`（改为复制真实 prompt-paths.js）、`test/onebot-group-safety.test.mjs`（overlay 清单加入两份新文件）。
- 真实结果（变基后本机 Windows，`node scripts/check-all.mjs`）：4/4 门禁通过，57 个测试文件、361 tests / 361 pass / 0 fail。`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs`：`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致、`dsh-dafeiyu-life@2.8.7` 54 文件一致；`ast-inventory {"nodes":440,"edges":1107,"unresolved":0,"external":666,"dynamic":4,"cycles":2}`；`ast-regressions {"forbidden":[],"expandedCycles":[]}`；`architecture-classification {"classified":23,"unclassified":417,"missingClassified":0}`；词法 `dependency-cycles` 与 AST 循环均只剩 2 组 Life 存储循环；`dependency-inventory {"nodes":440,"edges":1106,"unresolved":0,"external":667,"dynamic":6}`。
- AST 循环变化：3 → 2，`prompt-setup.js ↔ prompt.js` SCC 已消失；未新增循环、未新增未解析引用/禁边/分类缺失（节点 438→440 系集成新增 `foreground-usage.js` 与本分支新增叶子 `prompt-paths.js`）。`legacyCycles` 第三项成为失效登记，按任务边界本轮未改 `scripts/architecture-boundaries.mjs`，留待架构验收 AI 移除。
- 任务二：`docs/T01_MODULE_CLASSIFICATION_REVIEW.md` 完成首批 45 个模块（OneBot 21、Life 24），逐模块读源码并经 AST 清单核对导出、导入、外部依赖、调用者；按建议层分布 channel 16 / infra 6 / observability 4 / platform-adapter 5 / runtime-config 3 / privacy-policy 2 / behavior-kernel 2 / behavior-application 4 / runtime-identity 1 / memory-application 1 / management-ui 1。若全部采纳，分类由 23/440 增至 68/440，未分类 417→372。
- 审查发现只记录未修复：`correction-cancel.js` 内联 `adminUsers` 判权与 xiaoman-qq-authority 入口并存；`reload-doctor.js` 强依赖 Cordis 内部结构；`private-conversation-limits.mjs` 有统一常量但无 schema 校验入口；`friend-directory.mjs` 13 导入者且兼主动外联授权名册；多模块混合职责拆分候选（prompt.js、correction-cancel、group-send-recovery、split、social-tier、social-person-identity、reload-doctor）。本批 45 模块出边 0 条已定义边界违规；未发现渠道层直接写记忆内核存储。
- 未做：未合并集成分支、未部署、未改锁定设计文档/bridge.js/commands.js/权限/任务执行/记忆内核/T02 计量；真实 Host 与 staging 未执行。下一批建议见审查文档 §6。

### 独立验收记录（T01 首批，2026-12-29）

- 比较集成基线 `67b6864` 与候选 `894690801ebbe9dc6e00eba82e9ddd5cc82ce6a7`：仅两提交、10 文件增量，无 T02/T06 或锁定设计变动。复核 expandHome 函数体及兼容导出、overlay 与 final-sync 增量、回归夹具；独立 Windows 局部执行 QQ prompt 与架构门禁 20/20 通过。全发行重建和完整回归以整合后的 CI 为准；开发者报出的 361/361 不作为独立实测。
- 删除已解除的 QQ prompt SCC 历史登记，增加重新出现该 SCC 时必须拒绝的测试；继续保留两组 Life 历史 SCC 为待迁移缺陷。
- 本轮独立复核 overlay 源码后，将以下 12 个模块的**当前主要职责**录入机器分类（预期 35/440，未分类 405），并不据此宣布混合职责、状态所有权或生命周期结构通过：
  - `dsh-onebot-qq/lib/prompt-paths.js` — `infra`
  - `dsh-onebot-qq/lib/prompt-setup.js` — `channel`
  - `dsh-onebot-qq/lib/prompt.js` — `channel`
  - `dsh-onebot-qq/lib/group-availability.js` — `channel`
  - `dsh-onebot-qq/lib/group-followup.js` — `channel`
  - `dsh-onebot-qq/lib/group-vision.js` — `channel`
  - `dsh-onebot-qq/lib/group-send-recovery.js` — `channel`
  - `dsh-onebot-qq/lib/group-sticker.js` — `channel`
  - `dsh-onebot-qq/lib/group-topic.js` — `channel`
  - `dsh-onebot-qq/lib/reload-doctor.js` — `infra`
  - `dsh-onebot-qq/lib/stream-first-reply.js` — `channel`
  - `dsh-dafeiyu-life/lib/life-evidence-contrast.mjs` — `behavior-application`
- 45 项提案余 33 项未录入：其中 31 项仅存在于 pinned 发行源码，当前验收环境未能独立取得完整源码；`correction-cancel.js` 存在内联管理员判断与取消副作用，`task-workspace.js` 实为宿主工作区绑定适配而非行为内核，均保留待复核。infra 仅记当前职责描述，不新增豁免规则。
- 独立发现历史风险：`PromptLoader.build` 以群/私聊区分记忆文件注入，需进一步核对真实调用链中非主人私聊是否被明确排除（不是本次路径迁移引入，不能据静态分析宣称已真实泄漏）。纳入 T03 隐私复验。真实 Host 未执行，T01 整体结构验收仍开放。

- Windows CI #944：362/362 离线测试通过；隐私扫描将纯数字短提交哈希误报为 QQ 号，发行验证尚未运行。改为完整哈希，不修改隐私扫描规则，重新触发 CI。

- [Windows CI #945](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52559148943)（`2884cb86901a75773c2c24ae346ae5b39dead0df`）SUCCESS：4/4 门禁、57 文件 362/362 测试、Life 54 / QQ 36 overlay 与 pinned 发行一致；AST 440 节点、1107 边、666 外部、0 未解析、4 动态、2 SCC，禁止边和扩张循环均为 0；分类 35，未分类 405，无缺失分类。QQ prompt 循环迁移独立离线与发行验收通过；T01 整体结构及真实 Host 验收仍待完成。

## 2026-12-30 T01 架构审计续作（分支 codex/t01-arch-audit-20261230）

- 基线 `d30d185`（集成分支 `codex/t04-t05-t06-integration-20261229`）。独立分支完成：模块分类新增 97（OneBot 39、Life 58），累计 132/440、未分类 308、缺失 0；`test/architecture-boundaries.test.mjs` 增至 15 项（新增层名白名单/代表模块断言与两组历史 SCC 保留断言），`node scripts/check-all.mjs` 364/364 通过。
- 新增 `docs/T01_ARCHITECTURE_AUDIT_20261230.md`：持久化状态写入者清单、配置来源/消费位置清单、运行时资源注册/释放及旧路径清单、两组剩余 Life 循环依赖根因与拆分候选。仅静态证据，未实施存储重构，未改运行时/发行补丁/设计文档；真实 Host 与独立审查未执行，T01 仍不关闭。

- 后续准备调查（分支 `codex/prep-t03-t05-20261230`，基线 `d30d185679c58243110dc1a0e48c91e1ac89925a`，仅文档，未改运行时、overlay、patches、测试或锁定设计，未合并/部署）：新增 `docs/PREP_T03_T05_20261230.md`，完成 T03 既有报告核对与 `79296a6→d30d185` 差异静态分析、T05 自主浏览/视频观看证据调用链静态调查（pinned Life 2.8.7 + overlay 与本仓库 overlay）。

  - T03 核对结论：当前分支树内的 `docs/testing/T03_HOST_ACCEPTANCE_REPORT_20261229.md` 是 R2（验收 HEAD `2433e5f`、代码候选 `cb13f0f`；原生工具 45/45、PTC 8/8、Life 受控 11 项通过，但安全边界 FAIL：非法 senderId 获 `member-all`、诊断 ZIP 泄露），不是最新结论。最新 R3 报告只存在于 `origin/codex/t03-identity-boundary-audit-20261229` 的 `e9eb30c`（仅文档提交），被测代码 `e1d38f0`、被测 HEAD 内容 `79296a6`，环境为隔离的 DSH 0.3.0-rc.5 + Node v24.22.3 + `stagingweb`；复验项 0 FAIL / 0 BLOCKED，真实桌面 GUI、真实 QQ 外发、CUA、persistent PTC、真实账号导出仍 NOT RUN。`e1d38f0` 与 `79296a6` 是当前 HEAD 祖先，`e9eb30c` 不是。`79296a6→d30d185` 的增量（T02 计量、T04/T06 主人约定票据与投递栅栏、T05 被动证据模块、T01 prompt 路径等）中，权限核心 `xiaoman-qq-authority.js`/`health.js`/`connection.js` 相对 `79296a6` 零差异，但 `bridge.js` 新增主人约定/任务跟进入口且 `registerOwnerAgreementTool` 调用位于 `agentCtx.tools.guard(...)` 之前，`inbound.js`/`commands.js`/`outbound.js`/`index.js`/`tools.js`/`shared/qq-bridge-channel.mjs` 均有改动，故 R3 的 PASS 不能直接沿用于 `d30d185`；文档已列 T03-R1..R8 重跑复验清单（`ctx.tools.guard` 单调拒绝与新工具注册顺序、非法 senderId 与 `member-all` 边界、诊断 ZIP 白名单与隐私、主人约定票据与 ingress fence、`/doctor usage` 与发送 `canCommit`、`qq_task_followup` 自校验、prompt 注入隔离、P0 A/B 回归）。
  - T05 调查结论：观看链（`executeWatchVideo` → `buildVideoEvidenceBundle` / `buildVideoPerceptionHandoff` → `buildVideoExplorationEvent` → `life-opportunities.recordVideoVisual` → `life-memory-gateway.asEpisode`）只见只读快照：平台元数据、官方字幕/机器 ASR 文本、采样帧与帧 OCR、公开评论/弹幕仅计数；证据包明确 `observedVideoPlayback:false`、`analyzedOriginalAudio:false`、`no-original-audio-perception`，语音来源仅 `official-subtitles`/`machine-asr`/`unavailable`，episode 仅在元数据核验分支写“查看过公开资料，不代表完整观看或听过原声音频”。`createPassiveAgreementEvidence`/`createPassiveAgreementRetention` 在 overlay 与 shared 无生产引用（仅 t05/t07 测试），`overlay/dsh-dafeiyu-life/index.js` 只装配 `createLifeAgreementKernel` 与只支持 current/change 的 `createOwnerAgreementApplication`，未调用 `checkOpportunity`/`retainOpportunity`；全包唯一 `verified-acoustic` 出现在 `life-passive-agreement-evidence.mjs:27`，无任何生产模块产生该标签；`beginVideoObservationRead` 只是 Promise 计时包装，不提供真实观察端口。评论/弹幕进入 `seen.md`/`recent-comments` 与 `comment-interact.onIncoming` 的 `social` 事件，不进入视觉/声学证据或被动保留。故“被动约定保留生产接线缺口”与“缺少受信声学/实时观察端口”两项均属实，当前保持未接通、fail-closed。
  - 未验证边界：本记录是静态只读调查与 git 历史分析，未在 `d30d185` 运行真实 Host/staging/真实 QQ/模型，未跑 `check-all` 或上线门禁；不构成新的实机通过，不放行 T03/T05/T07，不改变任何任务状态。后续仅为“观察端口契约与唯一装配点”的准备建议（不实现能力），详见 `docs/PREP_T03_T05_20261230.md`。

## 2026-12-30 后续准备调查：T07 联合回放环境与 T08–T14 能力/夹具（分支 codex/prep-t07-t14-20261230）

- 本文为只读准备调查，未修改运行时、测试、overlay、patches、shared 或锁定设计，未执行 T07 联合回放。详见 [准备调查报告](PREP_T07_T14_20261230.md)。
- T07 S01–S06：盘点现有离线夹具、沙箱及 Host/Windows/CLI 探针，明确各场景仅覆盖局部合同（`test/t07-joint-simulation.test.mjs`、`test/t05-passive-evidence-replay.test.mjs`、`test/qq-task-interrupted-effects.test.mjs`、`test/identity-boundary.test.mjs` 等），提出受控分层回放方案与 `docs/fixtures/t07/` 夹具目录建议（本次未创建目录/运行器）。缺口仍是真实 Host 意图拆分与 follow-up 文件改序、T05 生产观察端口未接线、真实 QQ/B站/模型未接入、两管理员+成员+两群联合隔离、D04/D07 部分写入与 E01–E08 桌面阻塞、真实 Windows 重启/通知失败恢复。
- T08–T14：在 pinned 源码（Life 2.8.7 / OneBot 0.12.1）中逐项核对记忆与遗忘、QQ 对话 20 轮窗口、自主生活/情绪/兴趣、任务与 Skill、语言/梗/表情包、备份配置热重载恢复、Token/费用计量及账号切换/交付的现有模块、仓库测试与缺口；所有主题均未达到验收条件，不得声称通过。T08 起仍被 T07 阻塞；T14 无真实账单与体验配对证据，不改变自主节律。
- 本机 2026-12-30 离线复核（Windows Node v22.23.4）：`node scripts/check-all.mjs` 4/4 门禁、57 文件 362/362 PASS；T07/T05/T06 关键四个测试文件 21/21 PASS。仅为隔离离线证据，不代表真实 Host/QQ/B站/模型或 Windows 恢复通过；T07/T08 仍不放行，实机复验继续按所有者安排暂缓。

### 2026-12-30 分级独立审查

- T01 第二批分类及状态/配置/生命周期清单作为当前职责静态证据采纳；抽查 overlay 关键模块（async-task-runner、task-workspace、correction-cancel），分类不意味着所有权、权限或迁移已合格。pinned 独有模块源码未逐个重读；整合后以完整发行 AST CI 确认门禁，禁止将 132/440 视为结构验收通过。
- T03/T05 与 T07–T14 准备调查作为候选证据与测试计划采纳，未运行的路径不放行；T03 R3 独立分支报告不可直接外推到当前集成版本。
- T02 离线对照工具及 T06 结果提示候选暂留独立分支，需补正聚合粒度、未知/重复冲突语义及任务结束与实际成果的区分；D04/D07 仍未实机复现，T07 未放行。

- [Windows CI #947](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52566465413)（`9283e078a79c42898a5f4aadeff8ea6cadb21fe4`）SUCCESS：364/364、57 文件、Life 54 / QQ 36、AST 440 节点/1107 边/0 未解析/4 动态/2 SCC、分类 132/308/0，禁止边及扩张循环为空。
- T02 独立执行聚合反例：QQ 12 与 Life 12 放入同一输入得到 24，未区分统计粒度；同 sample 的矛盾值 12/22 被先到值 12 掩盖，虽计冲突却仍给确定总数。未知 kind 文档被解析为零记录且无错误。要求区分来源、限定去重域、冲突/未知输入不出确定对照结论。T06 静态确认 `_label` 仍显示已完成、`_notificationText` 仍以成功勾号开头而后才提示工具失败，要求统一区分执行结束和产物验收，保持持久状态和授权不变。

## 2026-12-29 T04 QQ 约定工具生命周期与 Life 重载修复

- 从集成分支 `codex/t04-t05-t06-integration-20261229`（`67b6864`）新建独立分支 `codex/t04-qq-agreement-life-reload-20261229`；未修改 `shared/qq-bridge-channel.mjs`、OneBot `index.js`、Life 持久 outbox、锁定四册、main 或集成分支。
- ChatBridge 新增按 Agent scope 的约定工具注册句柄与对账：在 scope 安装、主人私聊入站、每次 dispatch、user/message 与 turn/start 重新读取当前 Life 通道及其 schema。通道或 schema 变化时先调用 Host 精确 disposer 卸下旧注册，再以当前 `channel.getOwnerAgreementTool()` 原对象重新注册（不复制 schema）；旧注册尚未刷新时执行 fail-closed（当前通道或 live schema 不等于注册快照即拒绝）。
- 约定轮次证明在 dispatch 时绑定当时的 Life 通道与 schema 快照，仅作用于被动约定 capture；通用管理员任务 capture 不复用该门。stop 与 chat 移除释放对应工具注册并清除句柄表。仅配置的主人私聊且 Life 通道 ownerId 等于配置 owner 才注册；群聊、其他管理员、其他主人通道不注册且调用被拒。
- 本地证据：`node scripts/check-all.mjs` 通过（语法、补丁覆盖、隐私扫描、设计锁定、361/361 测试、57 个测试文件）；新增 `test/t04-owner-agreement-lifecycle.test.mjs` 9 项覆盖 Life 先/后启动、重载、同通道 schema 变更、旧凭据跨重载失效、撤权/换 owner、群/非主人拒绝、任务凭据独立、stop/chat 移除释放。`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives ...` 两 pinned 包 overlay 逐字节一致，agreement/memory/rebind 运行时探针通过；AST 439/1106/666/0/4/3、分类 23/416 与基线 `67b6864` 相同。
- 剩余：真实 DSH Host 实机未运行（本机无宿主 node_modules），未实机验证真实 `tools/change`、agent scope 释放及真实 QQ 端到端；通道安装本身不向 OneBot 发事件，空闲 Agent 的工具表要等下一轮/入站边界才刷新，期间旧工具一律 fail-closed。未触发 GitHub CI，待推送后由远端验证。

- 2026-12-30：T04 真实 DSH 宿主验收通过（6/6）。用本机已装 DSH 0.3.0-rc.5 运行时与 DSH 自带 Node 24.22.3，在独立进程加载真实 Cordis/SystemPrompt/ToolsService/原生注册表/dsh-scope 与由三层补丁生成的 onebot 包，验证 Life 先/后启动、重载换 schema、同轮重载、旧凭据/旧工具 fail-closed、管理员撤权卸载、群/非主人/他人 owner 拒绝、任务凭据独立、真实 scope dispose 与 bridge.stop 释放；既有三个真实宿主探针同时通过，生产 profile 未修改。另加固：撤权在绑定处即卸载、scope 释放清理 tracker/工具注册；重生成 onebot final-sync 补丁。本地 check-all 361/361、AST 无增量。剩余：真实 QQ 端到端与真实模型需部署后另行验收；详见 docs/T04_REAL_HOST_ACCEPTANCE_20261230.md。

### 2026-12-30 独立审查与整合说明

- 核对独立分支 `ffa59ef661033e61be8a9b5ea5101e395fa29c78` 的三提交、工具注册/释放、live channel/schema 检查及管理员任务凭据独立性。候选报告包含真实 DSH runtime 独立探针 6/6（Life 应用结果为桩，非完整真实 Life 持久化），另有冷重启后生产 QQ status/accept 和真实落账的实施者记录；本轮未亲自重跑真实环境。冷重启后的真实 QQ 成功不单独证明热重载期间同一 Agent 无中断复用；真实端到端 revise/revoke、跨重启保留、受影响全链路仍待证。T04 生命周期候选代码进入集成，T04 整体及 T07 尚不放行。
- 以最新集成版本为基准只采用 T04 三个业务模块的发行补丁段，保留已通过 CI 的其他段及 T01 prompt-paths/分类工作，不用旧分支整包覆盖。完整 Windows CI 待证。
- 生产切换由实施者报告，非本轮验收执行/授权；报告中按 `adminUsers` 首项设置 `lifeOwnerQQ` 不能证明该身份是项目主人，需所有者核对并按明确授权决定恢复或保留。不能据此认定生产放行，不能再自动更改配置或发送真实消息。生产原始证据及备份留本地，不在仓库保存实际路径/标识。热重载后 OneBot 不重连作为 T13 缺陷；staging 最终补丁覆盖问题待独立修复。

- [Windows CI #949](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52567254572)（`4872835ce04166f49609bf0c894b6beacef98419`）SUCCESS：373/373（58 文件）；Life 54、OneBot 36 发行一致；AST 440/1107/666/0/4/2，分类 132/308/0，禁止边和扩张循环为空。独立离线/发行验收通过，已保留 T01 修复。真实 Host/QQ 结论以实际被测版本及原报告环境为限，非本次 CI 证据。

## 2026-12-30 T03 最新集成候选权限矩阵与提示词记忆隔离复验（分支 codex/t03-permission-matrix-20261230）

- 基线 `c09587029e49a6ba87ed43ce483984eca30e0e14`；独立分支，未改集成分支/main、未部署、未改锁定设计或权限内核。详见 [T03 复验报告](testing/T03_HOST_ACCEPTANCE_REPORT_20261230.md)。
- **发现并修复真实缺陷（重点 9 / T03-R7）**：`PromptLoader.build` 对所有 `private:` 会话注入 `memoryFiles`，非主人管理员私聊与普通成员私聊均得到 Life 私有记忆文本（repro 修复前 `memoryLeaked:true`）。修复：`build(chatId, config, options)` 仅 `options.allowMemory === true` 且 `dm` 且 `memoryFilesEnabled === true` 才读取；`bridge.js` 以 `_isOwnerLifePrivateChat(chatId)` 实时按 `policy.lifeOwnerQQ` 判定（不用 `adminUsers` 首项）；同步 overlay、`patches/dsh-onebot-qq.patch` 对应 hunk 与 `patches/dsh-onebot-qq-final-sync.patch` 新增 `prompt-setup.js` hunk；更新 `test/qq-prompt-paths.test.mjs`，新增 `test/t03-prompt-memory-isolation.test.mjs`。
- **真实 DSH 0.3.0-rc.5 运行时权限矩阵 11/11 PASS**（新增 `scripts/verify-t03-matrix-host.mjs`，合成身份、临时目录、无网络/无模型）：两管理员原生电脑控制（read/write/edit/apply_patch/pwsh 前台+后台/job/skill）允许；成员私聊与群成员全拒且零落盘；认证群管理员允许；伪造/错配/无 sender 群管理/非法 sender FIFO 拒绝；实时撤权、中途加权不升权、恢复即时；提示词 owner 记忆仅主人私聊可见、两群与私聊互隔离、`lifeOwnerQQ` 改绑/清空即时；诊断 ZIP 仅 `health-report.txt`+`config-snapshot.json`、22 个 canary 零命中、本地原日志不变；`hostTurnRole` 实时；新 Host 上下文重启后旧管理员不复活；真实 PTC `run_code` 成员外层拒绝、管理员嵌套 `tools.read` 允许、运行中撤权阻断嵌套读且直接重跑拒。
- 同期既有真实 Host 探针在同一候选包上通过：`verify-task-agent-host.mjs`、`verify-t04-owner-agreement-host.mjs` 6/6、`verify-qq-tool-guard-host.mjs`、`verify-task-guard-host.mjs`。
- 离线与发行门禁：`node scripts/check-all.mjs` 4/4 门禁、59 个测试文件 375/375 通过；`verify-patch-apply.mjs --local-archives` 通过（Life 2.8.7 54 文件、OneBot 0.12.1 36 文件逐字节一致；agreement/memory runtime、Session rebind 1/1）。T01 独立验收列出的 `PromptLoader` 历史风险经复现已修复。
- NOT RUN（不放行）：真实桌面 GUI/CUA、真实 QQ 外发与 WS 入站端到端、真实模型、persistent-in-memory PTC、真实账号导出、`/doctor usage` 经 outbound 实测、真实 Life owner bridge 同进程联合探针、`stage_cli.py`；CI 结果待推送后由远端给出。

## 2026-12-30 T04 剩余验收复跑与 T05 受信观察端口接线（分支 `codex/t04-t05-acceptance-20261230`，基线 `c095870`）

- T05 开发：新增 `life-passive-observation-ledger.mjs`（scope 绑定、live/simulation 分文件、只存证据引用与受限标签、原子写、损坏/过期/越界 fail-closed）、`life-passive-observation-source.mjs`（只接受同次只读结果显式挂载的 verified-frame + verified-acoustic 构件；标题/字幕/ASR/模型文本不参与；缺声学构件即拒绝）、`life-passive-agreement-runtime.mjs`（无生效约定静默无操作；经现有 passive evidence 准入后才写本地投影并调用内核 `retainOpportunity`；无发送/模型/记忆写入）。唯一装配在 Life `index.js` 与 `autonomous-planner.mjs` 两处已验证视觉读取成功后；返回 `mayRetain`/`retained`，无 `maySend`。
- 真实边界：当前 B站读取不产出 `result.passiveAgreementEvidence`，也无真实声学验证器，因此生产 live 路径仍在证据构造处 fail-closed，不产生 live 候选；真实声学来源、结构化视觉主体标签、真实 B站 live 候选、QQ 自然接话/允许的自主分享与发送前复查仍未完成。T05 部分完成、不放行。
- T04：本机真实 DSH 0.3.0-rc.5 运行时（DSH Node v24.22.3）复跑 `scripts/verify-t04-owner-agreement-host.mjs` 7/7 PASS；新增 `real-kernel-lifecycle` 以真实 T04 内核/应用与真实 T05 端口经真实 Host 工具管道验证 status/accept/revise/revoke、跨重启、候选失效、主会话与 QQ 同内核。生产真实 QQ revise/revoke、真实模型、进程级热重载下同一 Agent 连续会话仍未实机覆盖（热重载连接恢复属会话 06）。
- 门禁：`node scripts/check-all.mjs` 通过（59 文件，379/379）；`node scripts/verify-patch-apply.mjs --local-archives <pinned>` 通过（Life 57 文件、OneBot 36 文件一致；运行时探针通过；词法库存 nodes=443/edges=1110/cycles=2、分类 135/308/0、边界违规为空）。本地无 acorn，`XIAOMAN_AST_AUDIT=1` 未运行；未推送、未触发远端 Windows CI。详见 `docs/T05_PASSIVE_EVIDENCE_REPLAY_20261229.md` 与 `docs/T04_REAL_HOST_ACCEPTANCE_20261230.md`。

## 2026-12-30 T06 执行结果表达修复、隔离真实 Host 复核与 T11 前置准备（分支 codex/t06-verify-20261230）

- 基线 `c095870`（集成分支 HEAD）。仅修改 `overlay/dsh-onebot-qq/lib/async-task-runner.js` 及其 `patches/dsh-onebot-qq-final-sync.patch` 首段，新增 `test/t06-d04-d07-execution-defect.test.mjs`、`test/t11-complex-task-skill-prep.test.mjs`、`scripts/verify-t06-material-list-host.mjs` 与 `docs/T06_T11_REAL_HOST_VERIFICATION_20261230.md`。未改锁定设计、状态机字段/权限/重试、生产配置或其他会话 worktree，未合并/部署。
- completed 且 `toolErrors>0`：任务列表、详细状态、通知与已终态取消拒绝统一表达为“执行结束，实际结果待核对（工具调用报错）”，不再出现成功标记；无可见文本用“（无文本输出）”；正常 completed 文案不变。离线 9 项回归通过。
- 隔离真实 Host（脚本化 LLM，真实 DSH 0.3.0-rc.5 运行时/真实 shell/fs/ffmpeg）：素材清单任务接收→执行→校验→交付通过（3 个 WAV 按 3000/2000/1000ms 排序、非法条目列入无法读取、原件 sha256/mtime 不变、仅 1 条通知、attempts=1）；运行中 `/task status` 即时返回“独立会话执行中，主对话不受影响”，`/task cancel` 后 `cancelled + effectStatus=unknown`，迟到写入未落盘，通知提示结果待核对。既有 task-guard/qq-tool-guard/task-agent 真实宿主探针同时通过。**非真实模型/QQ 验收**，真实聊天/追加/通知失败恢复未端到端。
- CDE 隔离重跑：C01–C10、D01–D03、D05–D06 PASS；**D04/D07 仍 FAIL**（首文件已提交但上游 `dsh-tools` pipeline 在 aborted 时丢弃 `cancelled/operations/affectedPaths`，`partialPatchTruthful=false`），根因保留交架构/上游；**E01–E08 未重跑，继续 BLOCKED**（仅确认 helper 可启动做参数校验，无连通/窗口/键鼠请求）。
- T11 前置 4 项离线通过：复杂任务提示与真实 tool view 校验；followup 复用同任务且不改原 prompt；workspace attach 条件与新建不复用旧 workspace；live runtime guard 拒绝旧 session/撤权/换账号代际/换连接/取消/无 agent。Skill 仍只用上游发现机制（只传做法、不携带权限身份），未扩展自动学习，T07 未放行不重构 T11。
- 本地门禁：`check-all` 60 文件 386/386 通过，`verify-patch-apply --local-archives` 通过（Life 54/OneBot 36）。无新 CI 证据（本机无 gh/API 权限）；详见 [报告](T06_T11_REAL_HOST_VERIFICATION_20261230.md)。

### 2026-12-30 T06 追加：候选核对、执行中会话协作与 CUA 只读握手（分支 codex/t06-verify-20261230）

- 核对候选 `codex/t06-execution-defect-20261230`=`593e275`：completed+toolErrors 仍显示“已完成/✅ 已完成”再加提示，不满足统一“执行结束，实际结果待核对”要求，未采用；本分支 `e367547`（及独立 `codex/t06-execution-fix-20261230`=`b2d19e2`）已含统一文案修复。未覆盖其他分支/worktree，未改集成分支、main、锁定设计或生产。
- `c48363f` 扩展隔离真实 Host 探针 `scripts/verify-t06-material-list-host.mjs`：真实 DSH 0.3.0-rc.5 运行时/真实 shell/fs/ffmpeg、脚本化 LLM 下 4 场景全部通过——素材清单原件哈希/mtime 不变且排序交付；运行中取消 `cancelled+effectStatus=unknown` 且迟到写入未落盘；任务执行真实延时工具期间独立真实聊天 Agent 3ms 完成回复（非真实 QQ 入站/真实模型）；同一运行任务经 `followup` 改短到长并按新要求追加合计（followupCount=1、attempts=1、原 prompt 不变、仅 1 条通知）；通知离线完成后用同一 `tasks.json` 重建 runner 仅补发 1 次通知、不重跑工具/不增加 attempts。仍非真实模型/QQ 端到端。
- 新增 `scripts/verify-t06-cua-handshake.mjs` 只读 CUA 探测：真实 provider 栈启动隔离 helper 副本后 `getCapabilities`（windows、systemInput=false、25 方法含 screenshot、权限可用）与 `listApps`（9 应用，不记清单）成功，无遗留进程；未调用窗口/截图/输入/激活，未触碰生产 helper。此前 `NATIVE_IO` 在该隔离配置未复现，差异根因未完全定论；E01–E08 仍为未执行而非通过。`check-all` 60 文件 386/386、`verify-patch-apply --local-archives` 通过；无新远程 CI 证据。

## 2026-12-30 T07 测试准备 P1：L0/L1 隔离联合回放夹具与运行器（分支 codex/t07-replay-fixtures-20261230）

- 目标与依据：第 02 册 T07（S01–S06）联合演示准备；把 `docs/PREP_T07_T14_20261230.md` 已审查的 L0/L1 回放方案落成可运行夹具与运行器。基线 `c35dc88fb32d55c561ee4af9accfb380b756acf9`；实现提交 `552cb4dddee7b83a93b70a9f75592428c0383393`；详见 `docs/T07_REPLAY_FIXTURES_20261230.md`。
- 改动范围：仅新增夹具/脚本/测试/文档，不修改运行时、权限、状态机、架构边界、overlay、shared、patches、锁定设计或既有测试；未合并 main/集成分支，未部署。新增 `docs/fixtures/t07/`（README、6 场景、9 模拟观察、1 模拟素材清单、6 期望文件、evidence/.gitkeep）、`scripts/t07-joint-replay.mjs`、`test/t07-replay-fixtures.test.mjs`、`docs/T07_REPLAY_FIXTURES_20261230.md`；更新 `docs/PREP_T07_T14_20261230.md`、本文与迁移台账。
- 行为保持：运行器只读调用现有 overlay 模块（约定 kernel/application、T05 证据准入与保留、`AsyncTaskRunner`、QQ durable SQLite 存储）与临时目录脚本桩/模拟时钟；输出目录限定系统临时目录；约定模拟文件名 `owner-agreements.simulation.json`，不触碰生产文件名、真实 QQ/B站/模型/profile。
- 覆盖（证据等级 L1 隔离模拟；S05 含 L0 存储子项）：S01 同句约定/任务双归档与静默持久化；S02 同任务 follow-up 且最新要求覆盖旧顺序（脚本桩，无真实文件）；S03 标题/ASR 拒绝、有效模拟视听留候选且无发送权、重复去重、不匹配与整晚无匹配零候选、live 隔离；S04 跨重启候选、outbox 幂等已分享去重、发前改口使旧证据/旧候选失效且待发项不被领用；S05 两管理员/普通成员/两群/未知身份权限与归属、群 20 轮存储裁剪与跨群/私聊隔离；S06 派发前取消、部分写入后取消、完成但通知未知（含成功对照）、重启 running 恢复，区分 effectStatus 与 deliveryState 且不盲重试。每场景输出输入夹具、运行结果、期望/禁止结果、证据等级、未覆盖/需真实环境项，产物带 `simulationOnly:true` 与未放行声明。
- 实测（Windows Node v22.23.4，离线）：`node scripts/t07-joint-replay.mjs` 6/6 场景 PASS，断言 358/358（expect 325、forbid 33）；`node scripts/check-all.mjs` 4/4 门禁、语法 174 文件、58 文件 368/368 PASS（基线 57 文件 364/364，新增 1 文件 4 项）；`node --test test/t07-replay-fixtures.test.mjs` 4/4 PASS（含 S02/S06 篡改期望负向对照、目录守卫、CLI 冒烟）；`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <local-archives>` 通过：Life 54 / QQ 36 文件逐字节一致，AST 440 节点/1107 边/0 未解析/4 动态/2 SCC，禁止边与扩张循环为空，分类 132/308/0（与基线一致）。
- 阻塞/未验证：T05 `createPassiveAgreementRetention` 未在生产 `index.js` 接线（S03/S04 仅隔离模拟）；S06 D04/D07 上游部分写入根因未解决、E01–E08 BLOCKED；S05 群 20 轮仅存储层，真实 Host prompt 与真实电脑任务需 L2/L3/L4；S01/S02/S04 真实模型拆分/工具选择/文件改序/跨天接话需 L2–L4。以上全部未执行，**T07 仍未放行**，不改变任何其他任务状态。
- 下一步：按授权先补 T05 生产观察端口接线与真实链路，再进入 L2/L3 受控宿主与隔离 Windows 实证，最后 L4 真实环境联合演示。


## 2026-12-30 T07 联合回放候选组合与真实 Host 复核（分支 `codex/t07-joint-replay-20261230`）

- 基线 `c09587029e49a6ba87ed43ce483984eca30e0e14`；在独立测试 worktree 中组合：T03 `82f70551aadfdaaf1a53103d3865bfee8c498aab`、T04/T05 `a44b0292c8860793f2efbbb38fa478e51272864f`、T06 `84f78480b7163d023b0026421b729e56a870d2c1`、T13/基础设施 `0f4853bf9f7ce2001dd99f496f145f3d6c8024fc` 与 T07 夹具 `3cbea3e9850a56e83ee588a02389058bd12401cf`；未修改正式集成分支/main，未部署、未改锁定设计。详见 [T07 组合与实机复核](T07_JOINT_REPLAY_20261230.md)。
- 夹具增量：S03 新增组合候选受信观察端口 `trustedPort` 子阶段（ledger+runtime，标题/ASR/不匹配不写盘、有效模拟留 1 候选、重复去重、live 不读模拟文件、无发送权）；S04 增加 QQ `revoke`（revision=3、旧候选/旧证据失效、待发项不发送）；manifest 记录 `testedCandidates`；更新场景 `notCovered`/`existingCoverage` 与候选矩阵。未改运行时/权限/状态机/架构边界。
- 离线/L1（Windows Node v22.23.4）：`node scripts/check-all.mjs` 4/4 门禁、65 文件 407/407 PASS；`node scripts/t07-joint-replay.mjs` S01–S06 6/6 PASS、断言 407/407（S01 44、S02 32、S03 129、S04 83、S05 51、S06 68）；`node --test test/t07-replay-fixtures.test.mjs` 4/4 PASS；`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned>` 通过（Life 57 / OneBot 36 文件逐字节一致，AST 443/1111/0/4/2，分类 135/308/0，禁止边与扩张循环为空）。
- L2/L3 受控真实 Host/Windows（DSH 0.3.0-rc.5 + DSH Node v24.22.3，隔离安装树/临时数据目录，无生产 profile/真实 QQ/真实模型）：T03 权限矩阵 11/11 PASS；T04/T05 Host 7/7 PASS；`verify-task-guard-host`/`verify-qq-tool-guard-host`/`verify-task-agent-host` 通过；T06 素材清单 host 探针 `pass=true`（清单/取消/并发聊天+followup 改序/通知恢复 4 项全 true）；CUA 只读 handshake `pass=true`（未做窗口/输入/截图，E01–E08 仍 BLOCKED）；`verify-hot-reload` 13/13 PASS；`verify-recovery` 9 PASS / 0 FAIL + 版本回退 PASS（staging overlay 93/93）。
- 未解决/未执行：D04/D07 上游 aborted pipeline 丢失 typed partial（T06/上游）；E01–E08 仍 BLOCKED；T05 无真实 `verified-acoustic`/B站 live 来源；真实 QQ 收发与 revise/revoke、进程级共用 Host 热重载、真实 B站/真实模型/费用/跨天体验属 L4 **NOT RUN**。T07 仍未放行，最终放行待独立验收；无新增架构决策。
- 远端 CI 回填（Draft PR #31，Windows + Node 24，[CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341)，head `c5b3399`）：attempt 1 离线测试 407 项中 1 项失败——T13/基础设施候选新增的 `test/memory-backup.test.mjs:147`「同秒超过 9 次备份」循环内 `assert.equal(r.ok, true)` 得到 `false`（本机 Node 22/24 定向、全量与 1000 次压力均未复现）；未改代码 attempt 2 **全部 9 步 success**（check-all、补丁逐字节对比、AST 提取/依赖图审计、产物上传）。该偶发已作为未解决问题交 T13 跟进，详见 `docs/T07_JOINT_REPLAY_20261230.md` §3.1/§4。

## 2026-12-30 T07 增量联合回放：整合 T05 A02 观察版本围栏（分支 `codex/t07-t05-a02-joint-replay-20261230`）

- 任务与基线：接替原会话 07（原 worktree `wt-combined` 核对时干净停在 `10500d91d68b29c2de23053006ed30a5e01c387a`，未覆盖、无遗留未提交修改）；在独立 worktree 从原联合候选 `10500d91` 新建分支 `codex/t07-t05-a02-joint-replay-20261230`，新建隔离 Draft PR #34（base `codex/t04-t05-t06-integration-20261229`，不申请合并）。原分支、Draft PR #31、main、集成分支、锁定设计与生产环境均未改动。未合入 T02（PR #32）或 A01/A03/A04 并行候选。
- 整合方式：T05 修复分支 `codex/t05-revision-replay-fix-20261230`（`7e1bff86d9969a9f8f7e5419379981d878609950`）触及的 8 个源码/补丁/探针/测试文件在 `10500d91` 与其基线 `a44b029` 上 blob 完全一致（零冲突）；按文件 diff 逐项应用并核对 blob 与 `7e1bff86` 100% 一致（含 `patches/dsh-dafeiyu-life-overlay-sync.patch` 对应段），T05 源码零重构。代码提交 `2f9550577b34324b0db5cd719866f3315082cd7a`。
- 本联合增量：S04 新增 `trustedPortRebuild` L1 子阶段（撤销 rev2 → 同条件重建 rev3 同 agreementId → 跨重启重放旧观察拒 `observation-agreement-stale`、改时间戳拒 `observation-id-conflict`、异账号拒 `observation-scope-mismatch`、rev3 新证据留存）；新增 `test/t07-t05-a02-joint.test.mjs` 8 项（含两次跨重启、revise 改走又改回同文本、落盘后中断同版本恢复/跨版本拒绝、锁内与 rename 前身份围栏、v1 旧行不可认领、账号/owner/generation/policy/character 隔离、builder 时间戳围栏与门禁负向对照）。完整说明见 [增量回放报告](testing/T07_T05_A02_INCREMENTAL_REPLAY_20261230.md)。
- 红 → 绿证据：修复前 `10500d91` 独立反例复现旧观察在 rev3 下复活（`rebuiltObservedAt` 被刷新、`resurrected:true`）；整合后 `observedAt` 不刷新、重放 `observation-agreement-stale`、`resurrected:false`。仅回退旧 ledger+source 的红控副本使 S04 以 134/147 FAIL（13 项失败全为 A02 断言），新增 8 项单测在旧 ledger 上 0/8 通过；门禁负向对照篡改期望后按预期失败。
- 本地验证（Windows Node 24）：`check-all.mjs` 在 Node v24.22.3 与 v24.24.0 下均 4/4 门禁、66 文件 **419/419** PASS；S01–S06 L1 回放 **6/6 PASS、473/473 断言**（S04 149/149，manifest `gitWorktreeDirty:false`）；pinned 一致性在线与 `--local-archives` 均通过（Life 2.8.7 57 文件、OneBot 0.12.1 36 文件逐字节 LF 一致）；AST 门禁 `XIAOMAN_AST_AUDIT=1` 通过（443 节点/1111 边/0 未解析/4 动态/2 历史 cycles，`forbidden:[]`、`expandedCycles:[]`，分类 135/308/0，与 `10500d91` 零增量）。
- L2/L3 受控真实 Host（DSH 0.3.0-rc.5 + Node v24.22.3，隔离安装树，脚本化 LLM/合成身份）：T04/T05 Host 探针 7/7（含 `real-kernel-lifecycle`）、T03 权限矩阵 11/11、`task-guard`/`qq-tool-guard`/`task-agent` 通过、OneBot `hot-reload` 13/13、T06 `material-list` 4 子项全 `pass:true`。探针内声学构件仍为合成 artifact。
- 远端 CI（Windows + Node 24，代码提交 `2f955057`）：[run #966](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52684618365) **attempt 1 failure**（[job](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52684618365/job/163046656807)，419 项中 418 过，唯一失败为已知 `test/memory-backup.test.mjs:147` 同秒备份跨秒偶发，与 PR #31 attempt 1 同源，静态门禁与全部 T05/A02/T07 测试均过；原始日志已保留）；未改代码重跑失败 job，**attempt 2 全部步骤 success**（[job](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52684618365/job/163047386812)，含 check-all、pinned 逐字节、AST 提取与 AST 门禁）。备份偶发根因仍归会话 06/T13。纯文档提交（本报告与进度记录）的最终 HEAD CI 链接与结果见 Draft PR #34 检查记录及会话交付汇报。
- 未验证与边界：T05 仍无真实 `verified-acoustic` 生产者与 B 站 live 来源，live 生产路径在证据构造处 fail-closed；实时读取起点绑定 revision 的凭证未实现（当前只关闭已留存观察跨 revision 重放/认领）；旧版严格读取器对新 `agreementRef` 字段 fail-closed 的回退演练未做；真实 QQ/B站/模型 L4 **NOT RUN**；D04/D07 与 E01–E08 仍未解决。**T07 保持未放行**，最终放行待独立统一验收。回退点：原联合候选 `10500d91d68b29c2de23053006ed30a5e01c387a`（分支未动）。

## 2026-12-30 T05 真实观察绑定接线（主模型独立候选）

- 基线 `10500d91d68b29c2de23053006ed30a5e01c387a`，分支 `codex/t05-live-binding-fence-20261230`。复现 planner 16 位账号 tag 与 agreement 64 位 scope 直接比较导致 live 端口永远拒绝；改用读开始绑定快照、原对象收据、实际视觉回执后现行校验，TODO 仅在原回执成功后尝试。保持无新模型、无新存储、无外发；未改变 A02、记忆/权限内核及锁定设计。
- Linux Node24：定向 25/25（6 新增）；联合 L1 6/6；全量 411/413，两项既有 Windows 路径 FAIL 在固定基线独立复现；语法、隐私、锁定、补丁覆盖通过；三段 delta 重放与 overlay 逐字节相同。完整 pinned parity/AST/Windows CI、独立审查、真实 Host、QQ、B 站声学 provider 与改约定时序仍待验，不放行 T05/T07。详见 [专项报告](testing/T05_LIVE_BINDING_FENCE_20261230.md)。未合并、未部署。
