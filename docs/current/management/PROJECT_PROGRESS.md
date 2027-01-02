# 小满全局动态状态

> 管理 v2 已由所有者批准，PR #36 已合并 main（`6b0334f1da00e45d6a168dfe432693d242286093`），2026-12-30 起为统一状态入口。迁移核对：远端 C01/C02/C03/C04/C05a/C05b/C06/C07/C08 候选 HEAD 与初始看板一致；实际负责人、未提交/在途工作、新证据仍需主控逐一签收确认，未确认的范围不重复派工或放行。管理文档以获批 main 为准；本分支只维护本看板，不作为代码基线，不向产品分支合并。
>
> 主控：所有者已指定本验收与任务调度会话为主控（2026-12-30）；高难开发由另一会话负责，中低难开发及独立验收分别委派。此处登记首轮调度，执行者及在途工作仍逐项签收，不假定其他工作区已停止。产品锁定批次 XM-20261229-A。初始迁移 main 核对点 `50283c10d6a141fcd00b5c50dd441fc5e8f8ebd3`，集成代码候选 `c09587029e49a6ba87ed43ce483984eca30e0e14`，两者均不等于放行版本。未签收的执行范围不得重复派工，不断言整项完成。

## 主控快速恢复索引（2027-01-02；以最新证据为准）

- 当值主控只调度、审核、维护管理状态与整合方案；高难开发另会话，中低难另派，独立验收与实施分离。所有者已解除之前 DeepSeek 4.1 并发两项限制，并报告 DeepSeek 与 GLM5.3-Flash 限时免费；当前优先按任务能力匹配利用两者，不设原两项硬上限，实际并发以平台、独立工作区和资源可用为准。主控保留至少20%额度，不重复派工。新会话先读 main AGENTS/开发须知，再查本节与当前轮次、实际 PR HEAD 和报告；只按需读历史。锁定批次 XM-20261229-A，T/S 与放行条件不变。当前 B 后半段、C/D 部分准备，未有整项 T 放行。
- 主控管理授权与成熟开源复用原则已落地 main PR #61（`bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f`）：纯管理调整自主完成后汇报；产品合流/合并、锁定设计变更、部署/真实外发等另审。新能力先查现有/上游，成熟开源直接复用或最小适配，必要才自建，许可随选型确认。活人感优先，维持模型能力、记忆与准确性；非管理员不得获隐私或电脑操作权限，Windows 唯一目标。
- R21远端回读5/6（主控未本机重跑）：#89 QQ上下文、#90 G3限定独立PASS，停止本轮返工；#92原7项关闭但N1缺口误报/N2诊断隐私阻断；#91真实宿主新增4错误完成、11合法误拒，继续契约修复。组合勘误已签收，#87限定PASS不变、保留必要恢复依赖链而非摘末提交。R21声学报告尚未定位远端交付，只请原会话补交；#88旧报告格式补交仍待。R22仅两个产品修复，T07继续阻塞。未改锁定设计、不合并产品、不放行整体T。
 
| 任务 | 现状及证据 |
|---|---|
| R4-D06-R5 | [#65](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/65) `f8664335fc0616b637ca2648a1166a8eb12aa13e`实施者自验24/24、401/401、Windows CI报告success；#60同探针14/24且空通过、删除账本等缺陷，不作组合输入。#65旧备份空canonical占位未恢复旧源、EPERM仍待核，不放行；转V06-R5。 |
| R4-D02-RUNTIME-R1 | [#64](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/64) `1b6cd91c698c05f4529d3bd5ff05417b1474bc7e`实施者74/74、455/455、发行/AST本机通过；隔离ACL仅best-effort、锁/残尾、quarantine与缺口需独立负例，真实Host/账单未证；转V02-RUNTIME-R1。 |
| R4-H05-R5-R2 | [#48 修订交付](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/48#issuecomment-8255449434) `a8f86219a4c9a31839b541a5dac46c6b242206c7`，完整126/126、12组复算0差异、18/18、F1–F8自验；主要窗口弱音乐全漏，风阈值无，真实盲测BLOCKED；转VH05-R5-R2。 |
| R4-H08-G3-R3-P | [#57 调查交付](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/57#issuecomment-8255820290) `7a742768ba28e635a7aca99e9b0467d1d28ba043`，11/11实验，v2直退泄露和v3普通在途行直退重发均RED观察；SQLite闸门+停写/迁移/结算方案可隔离演练，正式回退策略待所有者裁定。 |
| R11-P08-MEMORY | [#63](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/63) `5e6a8c228c67ae493665b52dbf08ddfecd282caf`，复用已有双内核、FTS5/n-gram/混合检索优先，MiniSearch等有证据差距才适配，不准新依赖；仅FTS原语合成通过，非T08。 |
| R11-P09-DIALOGUE | [#67](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/67) `32914a2c6d062428f47153a3f45bd0bb84e925a6`，优先既有对话/表达模块；群20轮重复/G2梗工具/G3拒收持久化缺口，合成验证非 T09/T12 放行。 |
| R11-P10-LIFE | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/7809d18bf9f00fa0641710ffe13f32390b7da561/docs/research/r11-p10-life/R11_P10_LIFE_SELECTION_REPORT_20261231.md) `7809d18bf9f00fa0641710ffe13f32390b7da561`，上游七类机制优先复验，16/16合成；ts-fsrs仅待证建议，不批准依赖或改变节律。 |
| R11-P11-TASK | [报告与夹具](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/b138c2e584af5d9794259543ee112b1acf45eaf9/docs/research/R11-P11-TASK) `b138c2e584af5d9794259543ee112b1acf45eaf9`，推荐复用DSH原生runner/jobs/Skill loader，不引入完整外部框架；合成7/7且真实runner空idle虚报completed反例，转独立限定核查，非S12/S13通过。 |

本节为可替换恢复摘要，不增加新任务、不替代下文固定 SHA/证据、不自动提升 T 状态；下次实质更新按实际证据更新此索引并避免追加重复历史。

## 任务总览

依据锁定 02 §2、§3、§5 和 04 结构标准。前置栏照录任务依赖（同时遵守阶段放行）。迁移仅索引已查到的分支/报告；当前未见任何整项 T 的完整放行证据，历史或未复验结果不变为 PASS。**各子候选独立，不能横向合并证据。**

| T | 前置 | 整体状态 | 已见候选与当前缺口/下一步 |
|---|---|---|---|
| T01 | 审查批准及执行授权 | 部分完成 | C01、C01b；A01 限定复验通过，尚需统一架构/实际候选场景映射、状态所有权和门禁边界；不能只按模块分类数放行 |
| T02 | T01 | 部分完成 / 放行阻塞 | #78独立FAIL，不纳入；R17-P02证明rc.5原生持久会话事件/turn fold可复用，18/18自测、465轮438可证27未知，#83独立FAIL：租约/重复事件/真实装配/子代理归属，#92独立证实原7项关闭（真实Host含子代理），新增N1正常事件误报缺口、N2诊断泄露原始ID阻断；转R22-D02，非实际费用证据 |
| T03 | T01 | 部分完成 | C03；受控真实宿主权限矩阵有实施者 11/11 记录，真实渠道及对应整体/组合边界待核 |
| T04 | T03 | 部分完成 | C04；真实宿主注册及实施者 QQ accept 落账记录，热重载、撤回、改口、跨重启及完整联动待证 |
| T05 | T04 | 部分完成 | DATA-READINESS历史NO-GO：64组/227输入、25近满刻度（18硬削波）、2错误混音、域交叉、三态评价不兼容；所有者取消双审及原B2规模硬门，v3四模型227条实际评分已交，R19独立228+187复算一致，保守隔离后环境类INSUFFICIENT，音乐仍FAIL；R20非产品非留存原型28/28，R21限定复核/音乐适配报告未定位远端，原会话补交；未证类别unknown，T05未整体放行 |
| T06 | T03 | 部分完成 / 放行阻塞 | #76独立FAIL；R17-P06 rc.5 Goal/Session等隔离34项、原型34项（18反例，非原44直接复验）支持原生拓展；#84独立FAIL：无路径只读虚报、followup及常见任务误拒，#91部分修复/CI已交，原7 runner FAIL和18旧FAIL保留，R21独立真实Host新增4错误完成、11合法误拒（43检查28通过），转R22-H06契约修复；真实模型/QQ未证 |
| T07 | T02、T05、T06 | 部分完成 / 放行阻塞 | #56历史限定证据；#78/#76不纳入组合，原生适配分别隔离shadow，T05轻量实验音乐FAIL，#92/#91独立FAIL，#56仅预案底图；组合勘误签收，#87需完整必要产品依赖链而非单delta，未批准合流 |
| T08 | T07 | 部分完成（仅准备） | R8 #87补齐固定CI，限定独立PASS可作后续组合候选；#90 N1独立增量PASS，保留实际停写/结算条件，不放行 |
| T09 | T07 | 部分完成（仅准备） | #85独立9/12、旧5项已修，steer三路径污染journal，#89独立限定PASS，升级前旧steer事件边界仍待切换预检，不放行 |
| T10 | T08、T09 | 部分完成（仅准备） | C08；跨天兴趣、回忆、拒收与跨端去重缺真实证据，不预先削减自主活动 |
| T11 | T07 | 部分完成（仅准备） | C06；复杂任务与 Skill 前置夹具，不是完整 S12/S13 |
| T12 | T08、T09 | 部分完成（仅准备） | #54限定L0独立通过，真实Host/渠道/模型与其余RED未证；G3不纳入，不放行T07/T12 |
| T13 | T10、T11、T12 | 部分完成（仅准备） | R8 #87限定独立PASS；#90 N1独立增量PASS；实际停写/结算、热重载及配置治理待证 |
| T14 | T13 | 部分完成（仅准备） | C02；工具与固定采样准备，真实长期用量、匹配体验和成本未证 |
| T15 | T14 | 未启动（本基线放行） | 无已核实获批切换/回退证据 |
| T16 | T15 | 未启动 | 全部 S、两个禁止项、六项目标及回退待证 |

## 当前候选与范围（固定 SHA 快照）

下列链接固定到远端候选或 PR。PR HEAD 会变，验收时必须核对 SHA；不在这里复制报告全文。历史会话编号仅为来源线索，不表示当前写入权已签收。

| ID | 来源/候选（完整 SHA） | 子范围状态及下一步 |
|---|---|---|
| C01 | [#33 A01](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/33) `9b4f7f7bab6a6b81b5845701472fc82f324be462`；01-R2 | 限定独立验收通过 27/27；CI success；仅隔离合流可用，跨版本历史 SCC 退休保护仍须核验 |
| C01b | [#29 架构清单](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/29) `839bf3aa473afdc481e1184f46a3386951bcebfa` | 分类与静态审计候选；不能以此覆盖 C01 或判定 T13 完成 |
| C02 | [#32 证据完整性](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/32) `2b6a1e2629e01cd1bb6526c5f731065ba949ea44`，叠 #30；02/主模型 | 候选原4项修复独立复验通过，30/30专项、442/442全量；[V02独立验收退回](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/32#issuecomment-8212075231)，新增5负例失败（多数基线遗留），错误回显隐私与计量完整性阻塞；实际并发、真实账单与组合未证 |
| C03 | [权限矩阵报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/82f70551aadfdaaf1a53103d3865bfee8c498aab/docs/testing/T03_HOST_ACCEPTANCE_REPORT_20261230.md) `82f70551aadfdaaf1a53103d3865bfee8c498aab`；03 | 受控真实 DSH 宿主（合成身份、无网络/模型），做组合负例，真渠道待核 |
| C04 | [T04/T05 分支](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/a44b0292c8860793f2efbbb38fa478e51272864f) `a44b0292c8860793f2efbbb38fa478e51272864f`；04/05 | 既有接线/约定测试候选，log 中的独立真实 QQ 报告不等于当前联合候选端到端通过 |
| C05a | [#34 A02 联合](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/34) `bf3fa64e68220dcd629c0b763d96f3dd6f05435b`；07-R2 | 限定独立验收通过 18/18、S01–S06 6/6（473/473）；最终 CI success；[验收报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/29cdce8eec0df368080e2955e8b47a4155d909e8/docs/testing/T07_R2_A02_INDEPENDENT_ACCEPTANCE_20261230.md)；无 T07 放行 |
| C05b | [#35 原读绑定](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/35) `95a391128a93027a5d4c8ba380340651ddecf0f3`；主模型 | [V35重新独立验收](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/35#issuecomment-8223409066) 已正式上传；Windows 10/10独立、25/25定向、413/413全门禁，允许仅C05a+C05b隔离合流。5文件冲突、observedAt夹具/语义失配、两层补丁需重生成；约定revision不在port原读绑定范围，V35-04允许匹配新revision，合流必须核对A02及锁定设计的旧观察/改约边界。无真实生产者/Host/渠道证据；代录旧报告仍撤回。 |
| C05c | [#38 H05 声学证据原型](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/38) `cab861f43a0a0f3b0368a6c9a377a659177baa78`，基线 C05b | 只新增两个 test/support 文件（10 focused cases），原型只解析 PCM/WAV 并返回未知，不具声学分类；读起始revision围栏为测试原型。固定SHA [Windows CI success](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52722259809)，开发者报告首轮偶发备份失败后复跑通过。真实媒体/Host/生产者未证，未改运行时或发行补丁。待独立审查/方案决策，不直接合流。 |
| C05d | [#38 H05-R2 选型报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/0e688538f9339c6563e923e1a8ae7a27295f6ce2/docs/testing/H05_R2_ACOUSTIC_MODEL_SELECTION_20261230.md) `0e688538f9339c6563e923e1a8ae7a27295f6ce2`，基线 C05c | 仅新增报告（360行），[Windows CI success](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52729321187)；实施者核对已有sherpa-onnx AudioTagging运行时，建议Zipformer-small INT8，未下载权重/实际素材、未跑分类及资源测试、未改生产。待所有者批准隔离权重下载、合法测试素材及后续本地音频接口；不作为声学验收证据。 |
| C05e | [#39 H05-R3 Zipformer隔离实测候选](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/39) `f9a239b717c1022727f251c9f3886dd7ffbff3c1`，基线C05d | [本地Windows报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/e81c7f924f7cfdc65bf8ee1dce75d3cf777d680f/docs/testing/H05_R3_ZIPFORMER_WINDOWS_LOCAL_RESULTS_20261230.md)及脱敏证据分支固定 `e81c7f924f7cfdc65bf8ee1dce75d3cf777d680f`；候选未改，2次npm根lock缺失失败、隔离shim后2次成功。模型/标签实测hash已记录、127行（测试87、自然及owner 0）、风雨other无阈值、music recall 25%、弱音乐20/20漏检、top-5缺失非零概率；空/单样本原生崩溃、NaN输出，暂不推荐生产，需独立审查。主控核对原始summary及runner发现RTF单位错误（127.754ms/10s=0.0127754，而报告称12.7754倍慢）；CPU忙时与间隔占用不能混同，maxRSS单位及其他runner缺陷也待修。 |
| C06 | [T06 专项](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/84f78480b7163d023b0026421b729e56a870d2c1/docs/T06_T11_REAL_HOST_VERIFICATION_20261230.md) `84f78480b7163d023b0026421b729e56a870d2c1`；06 | 受控真实 Host+脚本模型候选，保留 D04/D07、E01–E08 缺口；A03/备份偶发协查 |
| C06b | [S06备份恢复候选](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/3b5b6b55d97a9341cb021d7d66b38d3c030a3f69/docs/S06_BACKUP_RECOVERY_20261230.md) `3b5b6b55d97a9341cb021d7d66b38d3c030a3f69`；06-R2 | [V06退回](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/141ee9b4ad732aa39f2906a8c5cd776f38ca99e5/docs/current/testing/R4_V06_INDEPENDENT_ACCEPTANCE_20261230.md)（PR #40为验收报告/探针，不是产品候选）；普通恢复主缺陷已修复，F4/F6同文不同ID误删、B7锁残留、F7公开facade复活、隐私扫描失败；388/388和发行重放通过不等于check-all通过。旧CI偶发根因未证，待R4-D06-R2。 |
| C06c | [#37 H06部分执行回执](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/37) `2b5b2b52367c17ebcb15b478d497f3ae26cb755d`，基线C06 | [VH06限定独立通过](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/37#issuecomment-8224036095)，Windows常规/隔离Host与新增独立负例均有证据；仅D04/D07文件回执。真实模型、QQ、E01–E08未证；长callId、64条边界及非apply_patch回执残余登记。 |
| C07 | [#31 初次组合](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/31) `10500d91d68b29c2de23053006ed30a5e01c387a`；07 | 初始组合独立验收仅认可准备；首次 CI 备份偶发、重跑成功；后续候选不能视为自动继承 |
| C08 | [D08候选](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/cc63507703268756d1e9bd59f92fba08698e53ba/docs/T08_T12_FOLLOWUP_A04_G3_T12_20261230.md) `cc63507703268756d1e9bd59f92fba08698e53ba`；基线 `1372fdd8b900a9cf7529ecb71e2e894f82fa9854` | [V08独立报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/fe3472f7a6edf6239a8e490d679abf0e73308330/docs/testing/R4_V08_INDEPENDENT_ACCEPTANCE_20261230.md) L0、436/436及发行一致通过：已实施A04限定接受（单条删除不保证语义级不可复活；无关新证据绕过观察保留）；T12-A仅提案接受，G3/T12-B提案退回；拒收/跨端去重/全局撤回仍RED，未验真实环境/AST，不放行。 |

验收入口：[六会话审查进度及报告索引（固定 SHA）](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/4e1a9fffcd9312fe68f2e280b6968a696db363b4/docs/PROJECT_PROGRESS.md)。旧 R3 66 项统计仅属其历史版本，不是上述候选的测试结果。既有 PR #19/#21–#25 等按照 ancestry、patch 范围与候选版本核对，不批量关闭或假定已替代。

## 调度与占用（初始待确认）

- 现有 01-R2、06、07-R2、08 等任务按原授权继续，不重新派工。启用时逐一核验当前负责人、未提交改动、候选 HEAD、尚未交接的工作；当前看板未确认实际会话存活或写入锁。
- 主控持有统一整合计划；先比对 bridge、Life 入口、final-sync 补丁、AST 门禁、patch apply 等重叠范围，确定唯一整合人和固定目标基线。C05a/C05b 必须逐段合流后重验；C01/C02 等不能由单独 PASS 推导组合 PASS。
- 任何已有集成分支或 main 合并都需所有者确认；不默认批准任何部署、真实外发或账号变更。
- 优先待办：核对 07-R2 新证据与 #35 CI、A03/A04/G3 最新候选；补前置与联合验证缺口。独立准备继续，不能据此跨过 T07 放行。

## 调度批次 R4（2026-12-30，待执行者签收）

本批由所有者转发任务卡；下列负责人是待分配角色而非已启动会话。各验收者不得为相同候选的实施者；仅在独立工作区验证，不修改被测分支。旧 08 先核对原会话是否在途，签收后继续或转交。现有设计及合并、实机授权不变。

| 任务卡 | 对象 / 固定候选与基线 | 负责人、范围与完成条件 |
|---|---|---|
| R4-V02 | C02 PR #32，候选见表，基线 PR #30 对应父提交 | 验收已完成，[退回报告](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/32#issuecomment-8212075231)：原4项修复有效，5项负例失败；准备中难脚本限定返工，待主控转发及签收，不重复执行旧验收 |
| R4-V06 | C06b，基线 `0f4853bf9f7ce2001dd99f496f145f3d6c8024fc` | 已交付[独立验收退回](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/141ee9b4ad732aa39f2906a8c5cd776f38ca99e5/docs/current/testing/R4_V06_INDEPENDENT_ACCEPTANCE_20261230.md)，F4/F6/F7/B7及隐私门禁待返工；报告和探针存PR #40，原候选不动。 |
| R4-V35 | C05b PR #35，基线 `10500d91d68b29c2de23053006ed30a5e01c387a` | [重新独立验收正式评论](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/35#issuecomment-8223409066) 已核对固定候选；限定通过，允许C05a+C05b新隔离候选逐hunk合流并重新验收。原代录仍撤回；不放行T05/T07。 |
| R4-D08 | C08，代码基线候选见表，原08续作或签收新执行者 | 开发者已报告交付，远端 C08 新 HEAD 已核实；A04 已实施，G3/T12 三项仅候选补丁。暂结束本轮开发并转 R4-V08，不重复派工，不将候选提案视为修复 |
| R4-V08 | C08 `cc63507703268756d1e9bd59f92fba08698e53ba` | 已交付[独立报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/fe3472f7a6edf6239a8e490d679abf0e73308330/docs/testing/R4_V08_INDEPENDENT_ACCEPTANCE_20261230.md)：A04限定接受，T12-A提案接受待实施，G3/T12-B提案退回；其余RED、AST/实机未验；不重派旧验收。 |
| R4-H06 | C06，固定候选见表 | 所有者确认开发候选已交付；原会话找不到，R4-H06-R2 由新会话接手修复常规CI发行链并复验，先核对远端与工作区，不重复原开发。上游契约仅提议；E01–E08/T06不放行 |
| R4-H05 | T05/S03–S04 可信真实观察生产者；隔离研究基线 C05b `95a391128a93027a5d4c8ba380340651ddecf0f3`（未正式验收，不作放行依据），对照 C05a `bf3fa64e68220dcd629c0b763d96f3dd6f05435b` | 开发者已完成且远端 C05c PR #38 已核实，完成能力调查与隔离测试原型；不产生可信声学标签、不修改生产路径。正式生产者需选型/授权及读取票据契约决策，等待独立审查和主控方案确认。与H07共享入口不得并行覆盖，不放行T05/T07。 |
| R4-H05-R2 | C05d PR #38 `0e688538f9339c6563e923e1a8ae7a27295f6ce2`，基线 C05c | 选型报告完成、远端与CI核实。已有运行时，建议本地Zipformer-small；未实测权重和目标素材。所有者已批准 R3 隔离模型下载和合法素材实测；后续生产接入、其他运行时及云端传输仍未批准。独立审查待安排。 |
| R4-H05-R3 | C05d PR #38 `0e688538f9339c6563e923e1a8ae7a27295f6ce2`；增量候选 C05e PR #39 `f9a239b717c1022727f251c9f3886dd7ffbff3c1` | 开发会话已签收并交付隔离测试脚本、Windows 本地 runner、owner WAV manifest 入口及报告。所有者已批准下载 Zipformer-small 权重/标签和 Windows 隔离测试；模型 revision/SHA 已固定，但本轮未下载权重、未生成标签 SHA、未执行模型推理或 Windows 性能测试：Actions 多次尝试无 jobs，当前环境为 Linux/Node22，仅生成器 smoke test 76 WAVs、SHA 全唯一；修正 PCM16 量化导致极低雨声变静音的问题，-82.47 dBFS 仍应 unknown。须在所有者 Windows 10/11 x64 运行 scripts/h05-r3/run-local.ps1，并使用独立授权自然环境录音/所有者素材补做分类验证；校准与测试集分离。未获准生产/B站接入、外部传输、云端/付费调用或新增运行时；不改核心接口/节律，不产生 verified-acoustic，不合并/部署/放行 T05/T07。独立验收待主控安排，保留20%额度。 |
| R4-H06-R2 | PR #37，新HEAD `2b5b2b52367c17ebcb15b478d497f3ae26cb755d`，父 `4a36595ab328eb689e12119139cd89c105caef33` | 开发者已交付[证据](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/37#issuecomment-8223218893)，常规WindowsCI已核实success，专项Host报告成功。转R4-VH06，不再派原修复。 |
| R4-H05-R3-WIN | [PR #39](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/39) `f9a239b717c1022727f251c9f3886dd7ffbff3c1` | [本地实测已交付](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/39#issuecomment-8223519343)；报告与原始数据固定证据 `e81c7f924f7cfdc65bf8ee1dce75d3cf777d680f`，仅合成语料，原runner失败两次、shim后两次成功，不建议接入生产。转R4-VH05-R3独立复核和R4-D05-R4隔离runner修复；当前未获准其他模型/运行时、生产接入或真实外发。 |
| R4-H07 | [PR #45](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/45) `f1362d746851f9726c258e7598504b3d868f2cfb`，共同基线 `10500d91d68b29c2de23053006ed30a5e01c387a`；仅#34+#35 | 所有者确认开发交付；明确裁定：允许读中改约，但须证明证据在新revision生效后实际生成并绑定该revision，不复用旧观察。新增进程内单次beginEvidence票据、QQ transport generation；[Windows CI success](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52771295986) 430/430、Life57/OneBot36重放与AST。本地20/20合成。转VH07；真实生产者不存在，真实宿主/渠道未证。 |

V02/V06/V35 与 D08/H06 可并行；H06/H05/H07 同一高难会话按序处理；所有者允许等待中低难任务期间开展 H05 独立原型，H06 在途收尾先核对。H07 已允许仅C05a+C05b隔离组合实施，其余输入仍待验收及主控确认。原01-R2/07-R2 已验收子范围不重复派工；通过只对固定 SHA。D04/D07、E01–E08、真实渠道及真实成本缺口仍保留。主控复核证据及决策，至少保留20%额度。所有状态待签收和实际回报，不据计划提升 T 状态。

## 调度批次 R5（2026-12-30，待所有者转发与执行者签收）

各任务独立工作区、固定基线；不等于已启动。主控独占状态写入，保留至少20%额度。开发候选均另行独立验收；不要修改他人工作区或合并已有集成/main。仅限隔离子范围准备，不跨T07放行。

| 任务卡 | 对象 / 固定候选 | 角色、范围与完成条件 |
|---|---|---|
| R4-D02 | [PR #41](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/41) `6cdab620544446a346b0377aec2de6c55c4c2f5b`，基线#32 `2b6a1e2629e01cd1bb6526c5f731065ba949ea44` | 已交付开发候选（远端已核实，待所有者确认原会话收尾）：原5反例5/5、原4修复保留、447/447、[Windows CI success](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52767867004)。转V02-R2，不再重复派开发；不放行T02。 |
| R4-D06-R2 | [PR #42](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/42) `94ceea8484a89f03cb94ebca728b26df61e1e5ad`，C06b `3b5b6b55d97a9341cb021d7d66b38d3c030a3f69` | 所有者确认交付；实施者原功能/锁探针各8/8，恢复12/12，1000同秒备份通过、396/396、[Windows CI success](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52769577782)；中间复现EPERM，hash流close/有界rename重试加固，旧偶发底层根因未证。转V06-R2，不与A04合流。 |
| R4-D08-A | [PR #43](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/43) `cc8ed09e47f4cb446856117a6b636964e68438ab`，C08 `cc63507703268756d1e9bd59f92fba08698e53ba` | 所有者确认交付；38/38专项、440/440本地、正式补丁与AST本地通过。[Windows CI failure](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52770173535) 439/440，基线S11跨午夜夹具依赖本地时钟，后续CI发行门禁未执行。转V08-A；S11另派，不混淆管理员/主人。 |
| R4-VH06 | PR #37 `2b5b2b52367c17ebcb15b478d497f3ae26cb755d` | [独立限定通过](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/37#issuecomment-8224036095)；386/386、90文件重放、AST、隔离真实Windows文件系统/脚本模型Host六场景与独立6/6反例。长callId恢复丢失、超过64条重复计数及非apply_patch副作用未知等边界保留；不重复验收，不放行T06/T07。 |
| R4-H08-B | [PR #44](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/44) `178989c0fe482fc8de782eadb0f188375a25a5ad`，C08 `cc63507703268756d1e9bd59f92fba08698e53ba` | 所有者确认交付；29定向通过；[常规CI failure](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52771606838) 462/463，同一S11旧夹具。[独立证据工作流](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52771942756) checkout固定产品HEAD、显式Asia/Shanghai，463/463及原RED 2/2、发行与AST通过；证据分支a510dc44不可合入产品。转VH08-B；真实B站/模型/Host未验。 |

后续（不派工）：G3已安排R4-H08-G3限定准备；跨渠道账本所有权仍单独设计审查；保留G-REJECT-FEEDBACK/G-CROSS-CHANNEL/T12-REJECT RED，不能把展示文本当身份或拒收等同删除记忆。R4-V35与R4-H05-R3-WIN均已返回正式报告，不重复派发。H07仅允许C05a+C05b隔离组合，其他输入仍待确认。R4-H08-B与H07同一高难开发会话按序执行。R4-D02、D06-R2、D08-A各自分支，VH06只读被测候选可并行。

## R5追加调度（2026-12-30，待签收）

| 任务卡 | 对象 / 固定候选 | 角色与完成条件 |
|---|---|---|
| R4-VH05-R3 | PR #39 `f9a239b717c1022727f251c9f3886dd7ffbff3c1`；证据 `e81c7f924f7cfdc65bf8ee1dce75d3cf777d680f` | [独立验收报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/efd2fa04415bc8c1f3a988db4135578afb057108/docs/testing/H05_R3_ZIPFORMER_WINDOWS_LOCAL_ACCEPTANCE_20261230.md) 已交付：实测证据采信、候选harness退回、生产接入不批准。亲自重跑确认完整527分数可取，弱音乐仍20/20漏检，风雨无阈值；RTF=0.0127754，146次RSS累计约+269MiB、未见平台，非泄漏定论；原报告须勘误。D05-R4补齐完整分数和长稳测试入口。 |
| R4-D05-R4 | [PR #46](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/46) `3f39aafc11d662664cb01ded21d715a3982dffaf`，基线#39 | 所有者确认交付，[实施者证据](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/46#issuecomment-8224444097)：Windows无shim实际运行exit 0、91.6s，9/9新增、固定hash/integrity、RTF/maxRSS/输入门控/取消已证；Linux 430/432（实施者归因既有Windows路径），[push CI failure](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52772698861) jobs为空，原因未证。主控核对源码仍compute(stream,-1)仅top5，重复循环固定20次，未完成追加的完整527分数、长稳入口、完整勘误和资源回收测试。局部接收，追加R4-D05-R4-R2收尾；不进入最终独立复验或生产。 |

R4-H07仅C05a+C05b隔离组合，独立于声学验证而可先做；实际留存正路径仍阻塞。Zipformer-small不批准作为 verified-acoustic 生产者；自然素材、完整分数可取性与替代方案评估等候独立报告和主控决策。禁止用低音乐分数直接声称无配乐；不得为节约成本损失真实体验或改生活节律。

## R6调度（2026-12-30，待转发签收）

| 任务卡 | 对象 / 固定候选 | 角色及完成条件 |
|---|---|---|
| R4-VH07 | #45 `f1362d746851f9726c258e7598504b3d868f2cfb` | [限定独立通过](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/368666bcdb5ad9c89c713fdda7f5d764fb0e8fbe/docs/testing/R4_VH07_INDEPENDENT_ACCEPTANCE_20261230.md)，24/24独立、430/430门禁、A02 8/8、S01–S06模拟473/473、发行与AST通过；VH07-10重建后实际新证据按已有所有者裁定绑定新revision，不复用旧观察；不新增更严格取消语义。真实生产者不存在，票据不能独立证明真实生成时刻，不放行。 |
| R4-V06-R2 | #42 `94ceea8484a89f03cb94ebca728b26df61e1e5ad` | [再次退回 PR #49](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/077015b61920490250ee659a04a60faf9e831395/docs/current/testing/R4_V06_R2_INDEPENDENT_ACCEPTANCE_20261230.md)，旧探针各8/8，新增功能11/15、4失败两类阻断：自身墓碑在冷回退/live缺文件时复活；非法identity行普通/冷回退写入活体。恢复验证脚本并发无栅栏不稳定（受控探针锁正常），保留旧EPERM根因未证；转D06-R3。 |
| R4-V02-R2 | #41 `6cdab620544446a346b0377aec2de6c55c4c2f5b` | [限定通过](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/41#issuecomment-8225014187)，原5/5、原4/4、447/447门禁；独立18项17过1残余D2b，safeEcho可回显不可信kind/schema/version令牌。主控裁定必须固定占位/去值，限定小修再独立复验，暂不纳入组合。 |
| R4-D08-S11 | [#47](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/47) `28baedc29dfd3abae94647c1df53ab135b702717` | 开发交付；仅单测试块，UTC/Asia/Shanghai/New_York/Kiritimati四时区13/13、全量436/436、常规CI [52775845850](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52775845850) success，待V08-S11独立小验。 |
| R4-V08-A | #43 `cc8ed09e47f4cb446856117a6b636964e68438ab` | [限定独立通过](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/43#issuecomment-8225291951)，独立8/8产物/候选，基线5/8失败；L0、常规CI旧S11失败保留，真实Host未验，允许后续独立组合。 |
| R4-VH08-B | #44 `178989c0fe482fc8de782eadb0f188375a25a5ad` | [限定独立通过](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/44#issuecomment-8225307797)，35/35矩阵、15/15接线、463/463、发行通过；常规CI旧S11失败与时区证据区分，无真实B站/模型/Host，不放行。 |
| R4-H08-G3 | [#50](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/50) `aed4a98cdf120297fbed75d469f1ce2044f65fb9` | [实施交付](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/50#issuecomment-8239845032)：已有outbox schema v2、稳定原行basis、读取失败保持pending、发起RPC后如实结算；指定时区隔离证据workflow checkout固定HEAD 446/446、原RED2/2、90文件重放及AST通过；常规445/446 S11失败保留，待VH08-G3独立复验。 |

本轮主要为候选独立验收；S11及G3独立准备可并行。D05继续原会话，禁止重复派。H07、H06、D02后续组合需VH07/V02-R2限定通过后确认固定输入和唯一组合人；不按自验直接合并。旧备份偶发与声学生产缺口继续保留。所有者裁定已登记；不改四册锁定设计。

## R6补充任务与模型安排（2026-12-30）

| 任务卡 | 对象 / 固定候选 | 角色及完成条件 |
|---|---|---|
| R4-D05-R4-R2 | [#48](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/48) `026778db0df216d6fd82ca0ab00188a61c7b2703` | [实施交付](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/48#issuecomment-8225595169)：完整527分数、原数据勘误、输入门控、稳定性/worker生命周期及CI修复；Windows无shim/442/442（有env）、[CI success](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52779097476) attempt2（原备份偶发保留）；2000/2000增约807MiB无平台，6/6 worker退出回收；2h未执行，自然素材0、弱音乐20/20漏检，待V05-R4-R2独立Windows实测。 |

调度建议：DeepSeek 4.1额度恢复后，优先承接尚未签收的R4-D08-S11、V02-R2、V08-A及D05-R4-R2；V06-R2可由独立且有Windows环境的DeepSeek验收，主控严格审核数据完整性反例。VH07、VH08-B及H08-G3优先高能力模型。已在途任务不重复派发，独立验收者不得为所验候选实施者，换会话须明确交接。D05-R4-R2完成并固定新SHA后再派独立Windows验收和长稳实测。

## R6模型并发调度（2026-12-30，所有者要求）

DeepSeek 4.1 同时最多两个任务。主控建议首发槽位为R4-V02-R2（独立验收）及R4-D05-R4-R2（隔离runner收尾）；只有前一槽释放才允许替补，不能同时派第三项。其余推荐：S11→GLM5.3-flash，V08-A→Kimi K3.2-Flash，V06-R2→Qwen4-Max，VH07→GLM5.4，VH08-B→Kimi K2.8-Preview，H08-G3→高难开发专用会话（备选GLM5.4）。模型分配为建议、非已签收事实；按独立角色/环境能力优先，已有在途工作不重复派发。先核实有无本地Windows/真实文件系统环境，缺证如实登记。D05-R2交付后再安排独立无shim复跑、完整分数与长稳验证；H07和D02复验后方可决定T07下一组合候选，其他前置仍保留。

## R7调度（2026-12-31，待所有者转发和执行者签收）

上一轮八项已交付，限定通过为输入候选的证据而非整项放行。所有者已裁定读中改约允许新revision生效后实际生成并绑定的新证据；VH07-10同条件撤销重建后仅允许实际新生成且绑定新revision的证据，不复用旧观察；无需新增全读取消规则，若真实生产者无法证明生成时刻保持拒绝。

| 任务卡 | 固定基线 / 输入 | 范围、推荐角色与完成条件 |
|---|---|---|
| R4-H07-R2 | [PR #53](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/53) `d2ac3fcc1e0787f17e69f515a6130497c3826332`；父#45 `f1362d746851f9726c258e7598504b3d868f2cfb`；仅H06 delta | 开发交付；[实施者证据](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/53#issuecomment-8240921745)，常规CI 52880339115 首败既有备份偶发、同SHA重跑成功430/430，发行/AST、S01–S06 473/473、隔离Host 52880334551 success；转VH07-R2独立组合验收。不放行T07。 |
| R4-D06-R3 | [PR #51](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/51) `71054799ba47807504187a1fde5c822de5e2420c`；基线#42 | 开发交付，[报告](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/51#issuecomment-8240557218)：原4失败反例修复、15/15、399/399、恢复13/13四轮、压力1000/1000，Windows CI 52878382318 success；转V06-R3独立验收，旧EPERM根因未证，不与A04合流。 |
| R4-D02-R3 | [PR #52](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/52) `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`；基线#41 | 开发交付；D2b去除值回显，原独立探针18/18自验、448/448、Windows CI 52879106534 success；转V02-R3独立复验，费用未知、不放行T02/T07。 |
| R4-V08-S11 | #47 `28baedc29dfd3abae94647c1df53ab135b702717` | 独立小验PASS：[验收记录](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/47#issuecomment-8240543667)；Windows Node22，四时区各13/13、零跳过，原断言保留、仅S11测试块变化、产品与CI不变；Windows CI 52775845850成功。H08-C前置已满足。 |
| R4-VH08-G3 | #50 `aed4a98cdf120297fbed75d469f1ce2044f65fb9` | [限定独立通过](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/50#issuecomment-8240651395)，原五缺陷修复、独立11/11、定向37/37、显式时区446/446；常规CI S11失败保留。残余：畸形basis长期pending、RPC提交后崩溃租约到期可再次提交、未提交outcome-unknown、回退C08可绕过v2依据复核并降schema版本；需主控裁定/组合前处理，不直接纳入#54或放行。 |
| R4-V05-R4-R2 | #48 `026778db0df216d6fd82ca0ab00188a61c7b2703` | [测试工具独立通过](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/48#issuecomment-8243629256)，无shim、527完整、37独立检查；2000连续RSS +812.65MiB无平台，2h/3500ms间隔2053次尾500净增0.32MiB，有界条件下平台；worker退出6/6；弱音乐20/20漏检、风雨无阈值、自然素材0，不认定常驻安全或生产可用。 |
| R4-H08-C | [PR #54](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/54) `04912042fe1a2b79d5c2881859bbeaef72d54058`；基线C08，仅#43/#44/#47 | 开发交付，[报告](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/54#issuecomment-8241722694)：475/475、8/8联合、四时区21/21、发行/AST、Windows CI 52885568417 success；转VH08-C独立验收。不纳#50或其他产品候选，不放行T07/T12。 |

R7七项全部已有远端交付证据，四个开发候选#51/#52/#53/#54仍为未合并Draft且固定HEAD的常规CI success；三项独立验收已限定完成。下一轮优先安排V02-R3、V06-R3、VH07-R2、VH08-C四项独立验收；G3残余及声学生产方案单独决策，不扩大授权。DeepSeek最多并发2项，验收必须与实施者独立。当前仅登记事实，不授予新组合/合并/部署许可。

## R8调度（2026-12-31，待所有者转发及执行者签收）

R7七项已交付。本轮四项独立验收、两项只读/隔离研究准备可并行，均不批准新的产品组合、合并、部署、真实外发或设计变更。验收者不同于实施者，证据绑定实际被测SHA，原候选不动。

| 任务卡 | 固定候选/输入 | 角色、范围、完成条件 |
|---|---|---|
| R4-VH07-R2 | #53 `d2ac3fcc1e0787f17e69f515a6130497c3826332` | [限定独立通过](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/53#issuecomment-8245488050)，VH07 24/24、VH06 6/6、联合新增9/9、S01–S06 473/473、隔离真实Windows Host复验通过、发行/AST通过；首败备份偶发仍开放，真实渠道/模型/声学生产者未证，不放行T07。 |
| R4-V02-R3 | #52 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec` | [独立复验通过](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/52#issuecomment-8245479683)，另有独立佐证评论8245199968；D2b候选直接/CLI各0/90泄露、原18/18、原5/5、4/4、448/448、发行/AST及CI通过；真实账单未知，准评估后续隔离组合，不放行T02/T07。 |
| R4-V06-R3 | #51 `71054799ba47807504187a1fde5c822de5e2420c` | [独立退回](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/51#issuecomment-8245677673)，报告PR #55 `615f6702f4b23f83bc767b64f5f50f7098883a29`；原失败4项修复15/15，新增对抗8/13：B-R3-1超容量当前快照截断墓碑致复活；B-R3-2 facade读路径恢复失败前已改写活体；B-R3-3旧session删除账本三入口不一致致复活。锁/压力/发行/AST通过不抵消阻断；转D06-R4系统性修复，不纳组合。 |
| R4-VH08-C | #54 `04912042fe1a2b79d5c2881859bbeaef72d54058` | [L0限定独立通过](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/54#issuecomment-8245685086)，12输入blob一致、A04原样保留、475/475、定向56/56、独立联合9/9、发行/AST、多时区与CI通过；真实Host/渠道/模型未执行，不纳G3，不放行T07/T12。 |
| R4-H08-G3-R2-P | #50 `aed4a98cdf120297fbed75d469f1ce2044f65fb9` | [调查交付](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/50#issuecomment-8245604205)，证据 `72319162dde15e1fb639a6e3cecf1957f05f868e`，A–D四项复现；B崩溃重发与D回退旧反思复活违反已有设计，C未提交/已确认/未知混淆，A畸形basis长期pending。仅方案副本非产品，9/9探针，未发行/AST/常规CI；建议修复后独立验收，待所有者裁定新鲜期、未知处置/回查、确定拒绝及回退保障，不纳#54。 |
| R4-H05-R4-P | #48 `026778db0df216d6fd82ca0ab00188a61c7b2703` | [研究交付](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/48#issuecomment-8245559031)，报告及Windows草案固定 `dc8236dcc07a5d983556d7629c601521afd68f4b`，仅docs。建议P1现有pin真实授权素材盲测；P2 CED-Mini INT8须先核权重许可链与完整pin再审批；其他模型/运行时未获准。无真实素材或新模型实测；无音乐证据仍fail-closed，待本机素材与分段审批。 |

R8六项全部交付；三项独立限定通过、一项独立退回、两项研究完成待裁定。#53/#52可评估A01与下一代T07隔离组合，不含#51备份恢复、#54或其他未获准输入；#54只在独立范围内通过。D06需高难会话系统性处理读路径副作用与迁移所有权，再独立验收。G3与声学后续需明确范围/审批，未批准新候选组合或真实外发、部署、合并。

## R8后续所有者选型裁定（2026-12-31）

所有者明确：声学及类似已有成熟能力的技术选型，优先复用成熟开源方案，不另行开发已有识别算法、模型或同类功能；最多做必要的功能适配。优先技术适用性、真实识别效果、Windows稳定性、接口/资源成本与维护负担，不因许可元数据不完整而提前排除技术候选或反复开展独立许可调查。可先登记候选、来源及待确认项，将许可核查并入选型/实验准备，不把公开可下载等同于任意使用许可；有明确可用授权的资产优先执行相应已批准隔离测试，确需额外许可、申请权限或付费时，提交确切资产、用途与所需授权给所有者办理。不得绕过访问限制或已知许可限制。选型后、实际使用及发行前核实适用条件，不擅自引入新运行时或向外上传真实素材。

执行调整：取消拟议单独CED许可调查任务，合入后续声学选型/实验卡；CED-Mini、其他成熟方案可按实际效果及复用成本并列评估，不预设必须使用CED或Zipformer。优先复用#48现有测试工具及成熟模型/运行时，新增量限模型描述符、接口/输入输出适配、隔离资源保护、与既有可信观察票据衔接等必要工作；不自研识别算法、不重复造轮子，不降低锁定可信证据标准。真正的模型实测、资产/本地真实素材权限与生产接入仍按授权分段确认。本裁定不修改锁定设计，不批准任何合并、部署或真实外发。
 
## R9调度（2026-12-31，待所有者转发/执行者签收）

R8限定证据与所有者复用优先裁定为输入。仅批准下列隔离范围，不批准正式合并、部署、真实外发或变更锁定设计；四项各一名主责，验收另派。

| 任务卡 | 固定基线/输入 | 范围与完成条件 |
|---|---|---|
| R4-H07-R3 | [PR #56](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/56) `b32aad24f54a49064f06e785b1f38d6da1495c00`；父#53 | 部分组合开发交付：A01门禁与T02离线消费者链，33文件，overlay/patches/shared不变，未纳T02 writer/bridge/compact stream/T14等未闭合runtime。CI 52916353728 首败C07同秒备份、同SHA重跑477/477；隔离Host 52916088219 success，S01–S06 473/473、发行/AST通过；转VH07-R3独立验收，T02 runtime单独核证；不放行T07。 |
| R4-D06-R4 | [PR #58](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/58) `dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`；父#51 | 开发交付，[Windows专项证据](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/58#issuecomment-8248212380)：原对抗8/13→13/13，新增6/6，常规CI 52926763545 success 399/399、发行/AST，专项52927067551报告通过；旧EPERM根因未证，转V06-R4。 |
| R4-H08-G3-R2 | [PR #57](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/57) `b5c4040147339f973b13aafeda06c07a6130cffd`；父#50 | 已撤回旧候选41b28850的常规CI强制TZ，增量仅CI撤回及报告；新SHA CI 52926151693 failure，报告指既有S11夹具，常规发行/AST后续跳过，D1 CI skip；旧开发自验A–D13/13、恢复6/6、定向53/53、发行/AST需新SHA独立复验。v2直退C08及待裁定策略仍未闭合。准转VH08-G3-R2，不纳#54。 |
| R4-H05-R5 | [隔离实验分支](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/c5dca84568abdb9769c97b014649ad11c6b4574e) `c5dca84568abdb9769c97b014649ad11c6b4574e`；父#48 | [实验报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/c5dca84568abdb9769c97b014649ad11c6b4574e/docs/testing/R4_H05_R5_MATURE_ACOUSTIC_SELECTION_20261231.md)；仅新增8隔离文件，Zipformer及CED tiny/mini/small实测合成对照、现有runtime、11/11自验；推荐Mini进入真实盲测，真实素材0 BLOCKED、Base不完整下载未加载、独立复算与报告指标矛盾/原始分数本地待核；不支持确认无音乐，许可待核实发行前处理，不生产。 |

R9四项远端交付已核实；#56/#58/#57新SHA及H05-R5隔离实验均可转独立验收。常规#57 CI仍失败且不可称全绿；T02 runtime、真实素材和未裁定语义继续分段处理。未批准正式合并/部署。

## R10调度（2026-12-31，待所有者转发/签收）

R9四项交付已核实，#57时区小修已完成。四项独立验收、一项T02运行时证据核查、一项本地声学实验准备（真实素材授权后执行）。各单独工作区、验收者不同于实施者、待签收。任何候选不得修改被验产品分支。

| 任务卡 | 固定对象 | 范围、完成条件及推荐 |
|---|---|---|
| R4-VH07-R3 | #56 `b32aad24f54a49064f06e785b1f38d6da1495c00`；父#53 `d2ac3fcc1e0787f17e69f515a6130497c3826332`；#33/#52固定输入 | 高能力独立Qwen4-Max/GLM5.4；33文件与获证门禁/离线消费链核对，确保未纳T02 writer等、未覆盖T05/T06，A01退休/新增环、D2b及历史独立反例、联合权限/计量/T05/T06负例、S01–S06、Host、发行/AST/CI，首败C07保留；不放行T07。 |
| R4-V06-R4 | #58 `dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`；#51 `71054799ba47807504187a1fde5c822de5e2420c`；#55报告 `615f6702f4b23f83bc767b64f5f50f7098883a29` | GLM5.4/Qwen4-Max独立Windows；原对抗13、原#40/#49、新6，新增独立跨入口/旧session/空canonical/冲突/超容量/读无写/故障注入，锁/重试/并发/压力、发行/AST、旧EPERM根因保留；不与A04/G3合流。 |
| R4-VH08-G3-R2 | #57 `b5c4040147339f973b13aafeda06c07a6130cffd`；#50 `aed4a98cdf120297fbed75d469f1ce2044f65fb9`；C08 `cc63507703268756d1e9bd59f92fba08698e53ba` | 高能力独立KimiK2.8 Preview/GLM5.4；确认TZ撤回及S11基线失败、实际新SHA发行/AST，A–D原探针及新增反例；真实SQLite v2/v3/C08回退全链路D1必须独立运行，held迁移、普通分享与反思、持久化标记/崩溃/迟到回执/实际额度，直接v2回退不掩盖，不裁定新鲜期/重试/历史回查/正式回退；不纳#54。 |
| R4-VH05-R5 | `c5dca84568abdb9769c97b014649ad11c6b4574e`；#48 `026778db0df216d6fd82ca0ab00188a61c7b2703` | DeepSeek槽1或本地高能力独立；八新增文件范围、11/11原夹具、新负例、资产hash/来源、盲测真值隔离、用本地完整分数独立复算聚合指标（water别名、弱音乐计数、阈值口径/缺失），32次轮换/硬超时/资源/虚假票据绑定与拒绝unknown；合成不当真实证据，不宣称泄漏根因定位或常驻安全。 |
| R4-V02-RUNTIME | #52 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`；#30 `9fead531dc91ac33ab5c649fd54c8309ebe8bd0d`；共同祖先 `c09587029e49a6ba87ed43ce483984eca30e0e14`；#56固定目标只作对照 | DeepSeek槽2或高能力独立；只读/隔离核验此前未纳的QQ持久writer/bridge/compact usage/Host投影，真实Windows文件系统并发、轮转/故障/权限、代次/作用域/精度与未知费用，synthetic/受控Host与真实账单分别标记；提供逐hunk证据准入矩阵及缺口/修复建议，不改产品或组合#56，不纳T14。 |
| R4-H05-R6-WIN | R5 `c5dca84568abdb9769c97b014649ad11c6b4574e`；实验计划 `dc8236dcc07a5d983556d7629c601521afd68f4b` | 本地Windows另一执行者，真实素材准备可先开始；只在所有者明确批准本机素材目录、授权及资源预算后运行真实盲测，优先现有已获准CED Mini/Tiny/Small和Zipformer对照，R5独立验收通过或缺陷修复后冻结版本；缺素材仍BLOCKED，不下载未获准模型、不传原始素材、不改生产、不降低可信标准、不认定无音乐。 |

并发：DeepSeek最多2项，推荐VH05-R5、V02-RUNTIME；其余高能力独立会话。R6-WIN本地环境及素材授权优先，不能代替VH05-R5独立角色，不重复派工。四项验收按各自实际结论登记，R5验收不证明声学能力，#57独立验收不能将旧S11常规CI失败变成全绿。所有待裁定项不擅自修改锁定设计，不授权正式合并、部署或真实外发。主控保留20%额度。

### R10重新派工核对（2026-12-31）

所有者报告目前预计只有 R4-VH08-G3-R2 在途（实际执行者待签收），保持原 #57 固定对象，不重复派发。此前收到的 R4-H07-R3 重复开发请求已[只读签收](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/56#issuecomment-8252925040)，并非 VH07-R3 验收；#59 为 G3-R2 另一独立开发候选，#60 为 D06-R4 另一独立开发候选（`44a050cf264aa415bf514ba17ff4342dfab82d8b`，[实施者证据](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/60#issuecomment-8251291713)，Windows CI success）。均保留 Draft 作为备选，不替代 #57/#58、不承认独立通过、不合流；原 #58 验收完成后再决定是否对比 #60。

重新派发原四项验收/核证：VH07-R3（Qwen4-Max 优先）、V06-R4（GLM5.4 优先，独立 Windows）、VH05-R5（DeepSeek 槽1）、V02-RUNTIME（DeepSeek 槽2）。固定对象与范围仍为上表，均待新执行者签收，签收前确认旧会话已停止且无未上传交付，重复或冲突则只读核实并报告，不重做。R6-WIN 可派独立本地准备，R5 独立通过且所有者授权素材/资源后才能开展盲测。未见四项正式远端验收交付，不代表本地未做。主控仍只调度/验收，不授予放行、合并、部署或真实外发权限。

R10新交付：R4-VH08-G3-R2 已在 [PR #57](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/57#issuecomment-8253246740) 上传限定独立通过报告，证据提交 `a1e9d73924f1c2f117c0f53267137e6d17163cd5`，固定候选不变；真实Windows本机L0、独立10/10、定向61/61、候选465/465、发行/AST通过，常规CI仍UTC S11既有失败。真实SQLite v3回退C08链成立；v2未经迁移直接回退仍实测旧删除反思回流，回退协议、新鲜期、拒绝重试、真实历史回查与结算落库失败等未闭合；无真实Host/QQ/模型。此为独立报告登记，主控未复跑，不放行T07/T08/T12/T15、不纳#54、不得合并部署。该任务无需重派，余四项待正式交付，R6-WIN条件不变。

## 所有者选型裁定：推广成熟方案优先（2026-12-31）

所有者将 R8 声学选型的成熟开源复用原则扩大至全项目，尤其 C 阶段 T08–T12 日常能力扩展：与现有成熟方案有机结合；适配现有需求及锁定边界的直接复用（依赖、上游已实现能力或必要适配优先），没有合适的则有选择地参考成熟方案的机制与经验；仅在没有适合复用的实现或复用代价明显高于自建时开发必要缺口，避免重复造轮子，降低未来维护和升级负担。

后续新开发卡开工前先检查小满现有可复用能力、DSH上游现状及经验证的规划，再按具体缺口有针对性地检索成熟开源实现。以功能效果、Windows兼容、真实适用性、维护与升级成本、依赖/资源消耗、模型能力、数据格式和所有权边界比较；记录候选来源/固定版本、复用或不采用的理由、最小适配范围、验证/回退办法及待授权许可。无需为每个小修复单独调研或替换已有合格能力；已有实现先复验再决定。许可按 R8 裁定随选型记录，实际使用/分发前核实授权，不绕过限制。优先成熟组件而非整体替换架构，尽量复用稳定接口、避免深度 fork、重复状态源及不必要模型调用，保持人格、记忆、行为、权限与执行所有权及活人感优先级；不因开源框架默认值牺牲现有能力或锁定验收要求。

主控在安排 C 阶段新开发时将技术复用筛选并入任务卡，复杂跨域选型可分项准备，明确可直接复用/需适配/仅参考/必要自建及不采用理由；具备合格方案才进入对应隔离验证与产品接入审批。不改变当前 R10 验收范围，不重复派工，不擅自修改锁定设计、替换已验证候选、引入未经授权的运行时或云服务，不授予合并、生产部署或真实外发权限。此为所有者明确的执行选择原则，非已选定外部项目或已完成调研。

管理规范落地：所有者批准 [PR #61](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/61) 合入 main，并明确授予主控长期纯项目管理维护权限（2026-12-31）：必要的管理规范、模板、任务调度与状态记录调整可自主完成、核对后合入并事后说明，无须逐项询问；不扩大到产品代码、CI/门禁、锁定设计、产品行为、T/S依赖/验收放行、产品合流、部署、真实外发或账号变更。最终固定候选 `fa62281e707a1506ccc02a461d0a907e671db6e2`，main 基线 `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51`，已合并 `bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f`。文件清单仅开发须知及任务卡模板，main 回读一致，01/02 锁定指纹、04 blob 不变。新增 §7、选型字段及 §3 主控授权条款；未执行产品测试，CI 查询接口错误未能核实。现行 R10 验收范围不变。

## R11 调度（2026-12-31，待所有者转发及执行者签收）

R10五项正式报告已收：#56/#57限定PASS，#58和R5实验退回，#52运行时完成核查但不能整体准入；R6-WIN正式盲测仍BLOCKED。主控核对固定输入与报告，未重跑所有独立测试。#58 [V06-R4报告PR #62](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/62) 的 B-R4-1 独立22/24，旧session两入口排序不一致导致遗忘复活，不纳组合；#60先共用同一探针比较。#56的OneBot独立归档缺证、C07首败，#57的v2直退及真实渠道缺口均保留。T07新组合暂等运行时新候选独立复验；勿为部分准入重复创建无实质收益的组合。下列各单独分支/工作区，遵循已合入main的管理§7，所有实际产品变更限隔离候选，未授权合并、部署、真实外发、锁定设计变更或T放行。

| 任务卡 | 固定对象/范围及完成条件 | 推荐 |
|---|---|---|
| R4-D06-R5 | #58 `dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`、#60 `44a050cf264aa415bf514ba17ff4342dfab82d8b`、#51 `71054799ba47807504187a1fde5c822de5e2420c`、退回报告#62 `6ff5718b8dd30ea14a80445cee029c62fd988185`。先以N-02e/f及原探针同条件对比#60；若已具备满足要求的备选则出证据等主控选用/独立复验，不重复开发；否则默认#58派最小修复，统一旧session确定性排序/规范化及迁移恢复身份语义，保留合法同文异ID；对旧备份、混合名称、删除无复活、容量、三入口、只读/原子性/并发，Node22/24和发行/AST/CI复验。不以文本全删掩盖错误；不合流#60/A04/G3。 | GLM5.4 / Qwen4-Max / Kimi K2.8 Preview |
| R4-D02-RUNTIME-R1 | #52 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`；报告 `ccbb6d2d1843105b00305fc0f75ccd27b78374e2`；#56 `b32aad24f54a49064f06e785b1f38d6da1495c00`仅对照。仅修运行时writer/reader/summary及关联界面、补丁与门禁：残行、异常轮转、可知缺口、NTFS ACL与边界、并发有界/单写或锁、分量/代次/超范围时钟，保留compact未知不零、无身份正文，成熟存储机制优先但不引入未经批准运行时；在隔离NTFS复现原反例、故障注入、压力及原67项、发行/AST/CI，提供未来逐hunk准入矩阵，不纳T14，不修改#56。 | DeepSeek槽1 / GLM5.4 / Qwen4-Max |
| R4-H05-R5-R2 | R5 `c5dca84568abdb9769c97b014649ad11c6b4574e`；报告 `f418410950b73e8dc3126515e82b922bd3b5c842`；#48 `026778db0df216d6fd82ca0ab00188a61c7b2703`，#45 `f1362d746851f9726c258e7598504b3d868f2cfb`仅隔离真实接口复验。修F1–F8（quality阈值/同召回最低阈值、逐行完整性、blind白名单/hash、RTF、资源/参数/票据真实shape且防伪、报告同步）；原完整分数独立复算，保留弱音乐全漏、风无阈值、混合解释，不预设Mini胜出；不重新自研模型、不改生产、不盲测。 | DeepSeek槽2 / MINIMax-M4 / Qwen4-Max；需要本地完整分数 |
| R4-H08-G3-R3-P | #57 `b5c4040147339f973b13aafeda06c07a6130cffd`；报告 `a1e9d73924f1c2f117c0f53267137e6d17163cd5`；C08 `cc63507703268756d1e9bd59f92fba08698e53ba`。仅做真实SQLite隔离回退方案与探针：v2直退旧删除反思、v3已迁移、旧版在途、发送已确认但结算失败；设计可执行的停写/迁移/阻止不安全切换/恢复核对，说明无法控制旧版直启的边界；新鲜期、重试、真实回查及正式回退政策不擅裁定。只报告/夹具，不改产品、不纳#54。 | Qwen4-Max / GLM5.4 / Kimi K2.8 Preview |
| R11-P08-MEMORY | 当前获准main管理与#56固定目标作对照，#58/#60均独立/未放行。T08成熟记忆选型：具体事实、时序关系、更正遗忘、派生隔离、备份恢复；现有/上游先查，评估混合检索等成熟实现可用组件与适配/成本/许可/迁移回退，保留唯一事实写入者，避免全量替换或复制私聊。仅报告，必要合成夹具，未授权下载/运行新资产或云服务。 | Qwen4-Max / GLM5.4 / MINIMax-M4 |
| R11-P09-DIALOGUE | T09/T12成熟对话、场景上下文与风格/梗/表情包选型（对照C08 `cc63507703268756d1e9bd59f92fba08698e53ba`、#54 `04912042fe1a2b79d5c2881859bbeaef72d54058`仅限定L0）。复用成熟意图/引用/短句聚合、语义检索及可撤回表达偏好，保证本群20轮、唯一人格、场景隔离和不额外模型调用；上游已规划的统一人格成长不竞争实现。仅方案/隔离合成证据。 | MINIMax-M4 / Qwen4-Max / Kimi K2.8 Preview |
| R11-P10-LIFE | T10成熟自主生活、长期兴趣、情绪、跨天反馈/克制与主动回忆选型（#56/C08/#57仅对照）。比较现有上游与成熟组件的局部能力，区分意愿、证据、授权、执行、送达，保留生活节律，不默认事件驱动/强制表演，低成本由实际用量证据决定。仅方案，不接账号。 | GLM5.4 / Kimi K2.8 Preview / Qwen4-Max |
| R11-P11-TASK | T11成熟任务工作流/断点恢复/轻量Skill与执行器复用选型（#37 `2b5b2b52367c17ebcb15b478d497f3ae26cb755d`、#56为对照）。现有与上游优先，保留最新目标、取消、权限实时复核、部分回执/结果未知、聊天不阻塞、具体执行证据、技能不继承旧授权，避免整套框架和自动学习/多模型重复规划。仅方案与合成夹具。 | MINIMax-M4 / Qwen4-Max / GLM5.4 |

四项技术选型均非开发产品或批准新依赖；以官方仓库/文档/版本为证，最小充分比较并给直接复用/适配/参考/必要自建结论、缺口、Windows兼容、资源/隐私、许可待授权项、接口及回退。合适的现有方案直接复用，未选定不得预设模型/框架。DeepSeek最多2项（D02和H05），其余模型独立会话。后续统一签收，新开发交付固定SHA后再派独立验收，R6-WIN仍暂不发正式实测；主控保留20%额度。

R11及以后派工补充（所有者要求）：每份提示词开工项写明 `任务编号｜简短任务名` 并要求执行会话按此命名；若平台不支持改名，首条/交付说明准确建议名称，不臆称已改。降噪交付：优先一次性提交必要成果并在已有任务PR/记录汇总一次最终报告，避免过程性重复评论、无关@、请求reviewer/订阅/人为邮件或重复触发非必要工作流；仍须保留必要CI、失败证据和正式交付，先核对未确认外部动作。不得通过静默丢弃证据、停用门禁、改GitHub账户/仓库通知设置或擅自取消订阅来规避通知。GitHub自动邮件由所有者通知设置控制，执行者不得承诺完全不发邮件；需由所有者按偏好调整。已有R11会话可补发该要求，不重新派工。

模型调度更新（所有者报告，2026-12-31）：DeepSeek 原并发两项限制解除，DeepSeek 与 GLM5.3-Flash 限时免费，以上 R11 及历史两槽建议仅为此前调度快照，不再作为当前限制。未签收/新任务优先考虑 DeepSeek 承担适合的中高难开发、技术选型及独立验收；GLM5.3-Flash 优先承担低风险、范围明确的检索资料、分类、文档、测试夹具及重复性证据核对，复杂判断、隐私/权限/记忆完整性和核心组合仍由能力匹配的高能力模型承担。不限时间段的免费资格未核实，不预设永久免费。正在执行或已经交付的任务不因价格变化重新派发、切换会话或降低要求；独立角色、独立工作区、实际资源及必要验证不变。后续择机增加两者的有效并发任务，不单纯追求免费调用数。

## R12 首批调度（2026-12-31，待签收）

所有者报告R11八项完成；三修复候选及P08/P11报告已远端回读并核对（未主控重跑），G3-R3-P/P09/P10三项目前未见正式远端提交或PR，原会话补交一次固定SHA与报告路径即可，不重派、不臆造结果。#60作为不适合复用的备选保留历史，不关闭、不纳组合；#65为新验收对象。P08/P11仅认可现有机制优先的选型方向，不批准引入新依赖或C阶段正式开发。四项可并行，独立验收与实施分开，固定输入不改；DeepSeek现无限制旧两槽，优先使用，Flash仅辅助低风险机械证据整理。所有真实盲测、真实渠道/模型、合并部署、锁定设计及T放行仍受原授权，不因免费降低能力/证据要求。

| 任务卡 | 固定对象及完成条件 | 推荐 |
|---|---|---|
| R4-V06-R5 | #65 `f8664335fc0616b637ca2648a1166a8eb12aa13e`；#58 `dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`；#62 `6ff5718b8dd30ea14a80445cee029c62fd988185`；#60仅对照。独立复现B-R4-1及原24/13/#40/#49、迁移顺序与稳定ID（混合名称、重复/无ID、不同旧备份、身份/墓碑、空占位合法备份与数据丢失区分），并发/容量/只读/故障、Node22/24/真实NTFS、发行/AST/CI。保留停写及EPERM限制。不扩大生产或重做D06。 | DeepSeek或GLM5.4/Qwen4-Max独立 |
| R4-V02-RUNTIME-R1 | #64 `1b6cd91c698c05f4529d3bd5ff05417b1474bc7e`；#52 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`；核查报告 `ccbb6d2d1843105b00305fc0f75ccd27b78374e2`；#56仅只读对照。复跑原独立probe及74项与全门禁、发行/AST/CI；新增独立锁PID/陈旧/并发轮转、quarantine积累与越界、ACL失败/继承/已存在目录、残尾修复后未知缺口、锁超时/超预算、摘要导出/旧未验证账本；不得将best-effort ACL当安全证明，报告真实profile和掉电未知。给逐hunk隔离准入矩阵，未开始新组合。 | DeepSeek或GLM5.4/Qwen4-Max独立Windows |
| R4-VH05-R5-R2 | 实验候选 `a8f86219a4c9a31839b541a5dac46c6b242206c7`；原R5 `c5dca84568abdb9769c97b014649ad11c6b4574e`；报告 `f418410950b73e8dc3126515e82b922bd3b5c842`；#48/#45固定对照。独立对F1–F8、完整w2/w5/w10、质量/阈值/RTF/样本hash/真值隔离、真实#45固定副本及票据伪造注入/重放、worker退出与硬超时，独立完整分数复算，不能只依赖实施者Python结果；保留弱音乐漏检/风无阈值/真实素材0，判断实验工具可否进入获准盲测但不批准盲测。 | DeepSeek或MINIMax-M4独立本地Windows |
| R12-V11-PREP | #56 `b32aad24f54a49064f06e785b1f38d6da1495c00`、#37 `2b5b2b52367c17ebcb15b478d497f3ae26cb755d`、P11研究 `b138c2e584af5d9794259543ee112b1acf45eaf9`，仅只读核查真实 AsyncTaskRunner 空idle/无工具无成果仍completed 是否违反 T06/T11完成证据；区分纯对话任务、有文件实际产物、无输出/失败/部分/unknown/取消，使用合成隔离并走真实runner，核对现有DSH能力和当前完成判定所有权；给最小修复建议及是否影响T07的证据，不改代码、不补完整T11。 | DeepSeek独立；Flash只可协助机械复跑和记录 |

四项交付均须固定SHA、报告与脱敏证据、已有PR一次最终评论（P11核查在#56评论或证据分支汇总），会话名为任务编号｜任务名。不要重派已完成选型，不擅自关闭备选或修改原分支。#64 独立复验后再决定基于#56新的T07隔离组合；R6-WIN待声学复验与所有者素材授权；P08/P11待适用前置及三份报告补齐再统筹。主控留20%额度。

## R12 交付裁定及 R13 调度（2026-12-31）
R11 8/8、R12 4/4 远端交付核实；这是报告签收与主控范围裁定，不代表亲自复跑或T通过。

| R12 | 报告固定 SHA 及裁定 |
|---|---|
| R4-V06-R5 | [#68](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/68) `7507cb8cb16b1941e1c96141f79318e85bc3f483`：FAIL B-R5-1，独立20/25，原24/24、401/401、CI success；合法历史备份空占位导致恢复丢失，H-01/02/05/06/07失败，H-03/04保留。转D06-R6。 |
| R4-V02-RUNTIME-R1 | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/a3ce902933f9b9808914355a5a0c9a0557e8a65e/docs/current/testing/R4_V02_RUNTIME_R1_INDEPENDENT_REVIEW_20261231.md) `a3ce902933f9b9808914355a5a0c9a0557e8a65e`：FAIL B1–B5，73/74、453/455、CI红，锁竞态漏计/无限挂死、ACL失效/阻塞、quarantine无界与缺口漏报、不安全路径虚假健康；硬链接和未知字段额外风险。禁合流#64；转D02-RUNTIME-R2。 |
| R4-VH05-R5-R2 | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/6d8cc20b75c903fd4707c8801bc758e7dff269f2/docs/testing/R4_VH05_R5_R2_INDEPENDENT_ACCEPTANCE_20261231.md) `6d8cc20b75c903fd4707c8801bc758e7dff269f2`：F1–F8研究工具限定PASS，12配置零复算差异、18/18、独立硬超时；真实worker尚未接票据，风无阈值、弱音乐大多漏检、真实样本0，不认定胜者、不放行T05。R6-WIN待所有者确认合法素材及范围，保留四候选。 |
| R12-V11-PREP | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/0587fd37d435f2786e8b93ccb1790623012bcec7/docs/research/R12-V11-PREP/R12-V11-PREP.md) `0587fd37d435f2786e8b93ccb1790623012bcec7`：18场景含10缺陷复现，#56/#37同runner blob；idle/未知结束/无证据虚报completed，真实文件回执未展示，影响T06/T07完成判定，不推翻已测限定场景，转R13-D06-TASK-EVIDENCE。 |

R13（待所有者转发/会话签收；独立分支不互相合并）：

| 任务 | 固定输入、范围与结束条件 | 推荐 |
|---|---|---|
| R4-D06-R6 | #65 `f8664335fc0616b637ca2648a1166a8eb12aa13e`；#68 `7507cb8cb16b1941e1c96141f79318e85bc3f483`。只修B-R5-1：依据实际旧导出格式，区分明确占位与权威真空账本，复用唯一旧源适配/墓碑规则；歧义或损坏fail-closed不静默丢失/复活。三入口及备份来源真实重放，H组/25/24/历史13/15/8+8、发行/AST/CI，停写与EPERM限制保留。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R4-D02-RUNTIME-R2 | #64 `1b6cd91c698c05f4529d3bd5ff05417b1474bc7e`，基线#52 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`；独立报告 `a3ce902933f9b9808914355a5a0c9a0557e8a65e`。修B1–B5及同范围硬链接、额外字段防护：优先已有锁/SQLite/成熟局部机制的适配，不建立第二writer；有界终止、真实ACL/路径校验，无法保护则停止不安全持久化并标缺口，数据损坏/隔离/缺口一致呈现，不能伪称零；基线RED/候选GREEN、压力多进程、Windows CI、发行/AST；不合流#56、不测真实账单。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R13-D06-TASK-EVIDENCE | #56 `b32aad24f54a49064f06e785b1f38d6da1495c00`；#37 `2b5b2b52367c17ebcb15b478d497f3ae26cb755d` 只读；报告 `0587fd37d435f2786e8b93ccb1790623012bcec7`。独立候选只修基础完成判定：显式结束、文本与真实工具回执区分、工具配对与unknown/partial、持久化/通知/状态一致，不能以model自述或idle为完成证据，不误杀真实无文本产物；保持guard/权限、重启及不盲重发；18场景与相邻回归/发行/AST/CI。非全T11、不与T02合流。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R13-P09-CONTEXT | #54 `04912042fe1a2b79d5c2881859bbeaef72d54058`、C08 `cc63507703268756d1e9bd59f92fba08698e53ba`只读对照、报告#67 `32914a2c6d062428f47153a3f45bd0bb84e925a6`。仅隔离测试夹具与最小适配方案，针对真实两条群上下文拼装路径证明每群20轮、去重、21轮/群友连续消息/引用/切群/跨群私聊负例；从锁定原文确认轮次定义，不直接把20条当20轮，歧义报主控；可提出局部patch但不改产品代码，不提前启用新功能/模型。 | GLM5.3-Flash（夹具与证据）/ DeepSeek 4.1 / Kimi-K3.2-Flash；主控核对边界 |

暂不发：R6-WIN待明确真实素材许可与范围；G3回退方案待所有者裁定迁移保留held/强制先迁移停写/在途ordinary全部结算/外部启动控制；不批准真实外发。P08/P09/P10/P11方向优先已有/上游机制，不批准新依赖、成本估算冒充实际数据、产品合流或锁定T/S改变。四项按管理§5.1最终回读远端、固定报告及候选/基线SHA与结论。主控保留20%额度。

## R13 交付签收与 R14 调度（2026-12-31）
R13 4/4 远端回读；开发者自测不等于独立验收。三个 PR 仍独立 Draft，常规 CI 精确 HEAD success；不合流、不放行。

| R13任务 | 固定交付及裁定 |
|---|---|
| R4-D06-R6 | [#69](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/69) `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`、实现 `90983f88b2ab8e9aa4ddc4df308595a788da4908`，24/25、402/402、CI 52985561528 success；H-05原探针仅传空占位fi、根本无旧session，TypeError非通过。独立核对原始失败、真实bundle、facade合法适配快照应恢复且纯占位无源应明确拒绝不改活体；保留原日志，另写正确边界探针，不降低删除/恢复要求。 |
| R4-D02-RUNTIME-R2 | [#70](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/70) `6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`，81/81、462/462、CI 52986599288 success，4×300=1200/1200；重核锁回收/ACL写前真实性/不安全路径TOCTOU/资源有界/移除隔离历史及重启缺口，注意全淘汰writer无法计数、导出契约变化，不能只替换writer引入#56。 |
| R13-D06-TASK-EVIDENCE | [#71](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/71) `66c09dd3c32b3259d50d1ae6df170726c1909101`，28/28、483pass/1skip/0fail、CI 52986367007 success；独立关注 outcome=partial但status=completed下游是否误判、文本/只读工具不能冒充外部任务目标达成、callId关联与迟到、旧记录与真实回执；不推翻旧限定场景。 |
| R13-P09-CONTEXT | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/36a10427a051e07bca4a29915176edc03ff64397/docs/research/R13-P09-CONTEXT/R13-P09-CONTEXT.md) `36a10427a051e07bca4a29915176edc03ff64397`，19/19复现断言，4/4提案夹具；真实生命周期journal写入回溯题头、已出窗文本夹带、连发只保留8轮/闲聊22轮，隔离通过。批准仅隔离候选的口径A实验（当前轮计入、同人连发与小满多气泡归同轮、换群友/机器人回复后新群友/空档切新轮、静默不虚构气泡、引用只保留窗口内可核实原文），不改锁定设计或生产；同一20轮联合窗口及稳定来源去重，Life重启兜底不得旁路旧污染。 |

所有者裁定（2026-12-31）：允许声学使用网络上免费且实际属于公有领域/CC0或其他明确准许该用途的**非音乐**自然声音/语音素材；音乐仅明确无受保护作品或录音权利的公有领域/CC0素材（免费试听/下载≠无版权，不获取受保护音乐），保留逐条原始权利依据与匿名源组，本机隔离目录，禁止上传原声或识别性内容，不付费、不改变系统配置；既有已获准四模型资产及运行时可复用，缺失或许可不明停对应项，不批准新模型/生产、云服务或真实渠道。采用原实验计划保守本地预算（单worker/1线程/32次或320s或60s TTL/单窗5s/软RSS512MiB/实际可用内存≥2GiB等）做受控pilot及盲测；资源超限停，不批准额外长跑/付费。如目录/权限/数据量不足报告BLOCKED/INSUFFICIENT。回退采纳停写→快照→强制迁移保留held→全部已发起在途结算unknown或可信确认→风险扫描→SQLite存储闸门→授权交接→核对再升级；先隔离开发，不新增启动器，未迁移v2直接启动C08的外部绕过无法凭新代码保护，明确限制；不自行决定新鲜期、拒绝重试或真实历史回查。

R14（待签收）：

| 任务 | 固定输入与范围 | 推荐 |
|---|---|---|
| R4-V06-R6 | #69 `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`、#65 `f8664335fc0616b637ca2648a1166a8eb12aa13e`、#68 `7507cb8cb16b1941e1c96141f79318e85bc3f483`。原25/24历史反例、真实上游旧导出、H-05原探针及新独立边界；核对占位、真实空账本、墓碑、损坏/歧义、无源拒绝和同一适配快照恢复、停止写入、发行/AST/CI；无代码修改。 | DeepSeek 4.1 / GLM5.4 |
| R4-V02-RUNTIME-R2 | #70 `6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`、#64 `1b6cd91c698c05f4529d3bd5ff05417b1474bc7e`、#52 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`、旧报告 `a3ce902933f9b9808914355a5a0c9a0557e8a65e`。复验B1–B5，锁恢复守卫崩溃/PID复用、ACL实际写前/重启/超时非阻塞、路径竞态、隔离历史/缺口重启、零与未知及全淘汰writer、导出/consumer契约#56只读，真实Windows及CI；无代码修改。 | DeepSeek 4.1 / GLM5.4 |
| R14-V06-TASK-EVIDENCE | #71 `66c09dd3c32b3259d50d1ae6df170726c1909101`、#56 `b32aad24f54a49064f06e785b1f38d6da1495c00`、前置报告 `0587fd37d435f2786e8b93ccb1790623012bcec7`。独立复现28及相邻，确认所有status/outcome消费者、partial不误判成功、工具成功不等于任务目标达成、无文本回执、迟到/重启/取消/权限、测试skip不掩盖；Windows/发行/AST/CI，无代码修改。 | DeepSeek 4.1 / GLM5.4 |
| R4-H08-G3-R3 | #57 `b5c4040147339f973b13aafeda06c07a6130cffd`、方案 `7a742768ba28e635a7aca99e9b0467d1d28ba043`、C08 `cc63507703268756d1e9bd59f92fba08698e53ba`、#50 `aed4a98cdf120297fbed75d469f1ce2044f65fb9`。仅隔离实现上述已批协议和真实SQLite旧版桥模拟；复用v3 API、幂等/故障/闸门解除/迟到与全部普通及反思在途结算，既有S11时区夹具不改CI遮掩；无生产回退/真实外发/纳#54。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R14-D09-CONTEXT | #54 `04912042fe1a2b79d5c2881859bbeaef72d54058`；报告 `36a10427a051e07bca4a29915176edc03ff64397`；C08只读。隔离最小适配F1–F4，口径A按上述主控候选解释、同一联合窗口、稳定来源去重、journal只存可信当前内容不把嵌套回溯/旧污染重引入，复用上游；真实路径/重启/引用/连发/21轮/跨群和私聊独立负例，保留必要内容和成本真实计量，发行/AST/CI，不开放T09。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R4-H05-R6-DATA | 实验计划 `dc8236dcc07a5d983556d7629c601521afd68f4b`、R5-R2 `a8f86219a4c9a31839b541a5dac46c6b242206c7`；本地Windows素材管理员准备合法免费源、声轨权利逐条证明、匿名化、源lineage分组、独立校准/test真值与四键机器输入分开、两位知情审听/冲突标不确定，冻结manifest；不上传原声/测试真值、不运行盲测评分。 | GLM5.3-Flash（收集与整理）/ DeepSeek；第二独立审听者另行安排 |
| R4-H05-R6-WIN | R5-R2 `a8f86219a4c9a31839b541a5dac46c6b242206c7`、独立报告 `6d8cc20b75c903fd4707c8801bc758e7dff269f2`、计划 `dc8236dcc07a5d983556d7629c601521afd68f4b`。另一独立本机Windows执行者先准备旧工具/固定四模型与资源预算；依赖DATA冻结且训练/校准/测试隔离、测试真值不可见，先校准后盲测固定设置、完整分数与失败/资源、盲分数冻结后独立解盲复评；不足报告INSUFFICIENT，不宣称无音乐/no-music/胜出或生产接入。 | DeepSeek 4.1 / GLM5.4 / MINIMax-M4（本地Windows） |

六项可立即开工，R6-WIN只可先做准备/校准，正式盲测等待DATA冻结和角色分离（禁止模式评估者先看真值）。各任务独立工作区与分支；不批准产品合并、正式部署、真实外发或整体T。按管理§5.1交付回读，主控保留20%额度。

## R14 首五项签收及 R15 提前调度（2027-01-01）

所有者报告R14除6/7之外已完成；远端查得前五项完整交付（其中重复报告不重复计任务）；R6-DATA、R6-WIN仍按原任务卡推进，未要求立即交付，不重派或提前解盲。独立结论不等于主控复跑，产品候选不合并。

| R14任务 | 结果/固定交付 |
|---|---|
| R4-V06-R6 | [PASS报告 #72](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/72) `8eaf606312dd0ce83f858d7ac25873ae3966d112`；[FAIL报告 #74](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/74) `5e9416bfecc3c48d095795ee6186b2e2ce209109`，同一#69候选。后者新增16/17（A-02四种歧义无旧源），主控直接回读#69 data-backup.mjs identityBackupFiles：非精确占位/非权威空账本只有 names.length 时throw，否则return files，确认路径缺口。保留两报告、原H-05失败和正确边界裁定，采FAIL B-R6-1，不重验#69，转R7局部修复。 |
| R4-V02-RUNTIME-R2 | [报告A](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/895999bef3906b1c8e1877ed2de9b1b79dcc13b2/docs/current/testing/R4_V02_RUNTIME_R2_INDEPENDENT_ACCEPTANCE_2027-01-01.md) `895999bef3906b1c8e1877ed2de9b1b79dcc13b2`；[报告B](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/14291fd404bf68b1a9b053766cb6ca8ae696b1a8/docs/current/testing/R4_V02_RUNTIME_R2_INDEPENDENT_ACCEPTANCE_20261231.md) `14291fd404bf68b1a9b053766cb6ca8ae696b1a8`，均FAIL N1–N4且旧B1–B5实测修复。81/81、462/462及CI success不抵消行为阻断；N5导出空账本口径观察，转R3，先评估成熟事务/锁机制避免重复补洞。 |
| R14-V06-TASK-EVIDENCE | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/ee811ed8b099d09493deb44f792d7a3256003df0/docs/research/R14-V06-TASK-EVIDENCE/R14-V06-TASK-EVIDENCE.md) `ee811ed8b099d09493deb44f792d7a3256003df0`，FAIL独立25/32；28/28开发探针、门禁均过，F1任意工具成功虚报目标完成、F2跨回合旧证据、F3旧回执隐藏为阻断，F4缺callId原E1、F5派发后超时unknown、F6旧工具报错标签不一致及F7计数/兼容字段观察，转R2修复。 |
| R4-H08-G3-R3 | [#73](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/73) `6069ccd55caf042d623d50267e29c4d1f8ed6df4`；16/16、11/11，发行/AST本地通过；固定HEAD Windows CI 53004843025 failure（既有S11时区问题；开发方实现提交CI 477/481、1fail 3skip），本地480/481 EBADF。现有#47 `28baedc29dfd3abae94647c1df53ab135b702717` 已独立小验PASS，不再派旧S11开发，独立验收可在独立临时树验证该已审夹具适配，不更改原候选或抹掉红CI。工具瞬时锁检测不能证明空闲旧进程已停止，授权/闸门/再升级顺序重点核。 |
| R14-D09-CONTEXT | [#75](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/75) `eaa3df9eb372ab896e611686a3d610e16cba44d1`；20/20、15/15，基线同样EBADF本地489/490，固定CI 53009935008 success；新增schema列/索引、maxRounds:0回退旧条数路径需检查硬20轮边界、真实生命周期/重启/引用、污染解析与稳定身份。待独立验收，不放行T09。 |

R15（五项待签收，互不合流；每一任务仅一主责、验收不得为实施者。R14重复报告保留为独立证据，不再派同编号；开工先核对已有分支/状态/在途签收）：

| 任务 | 固定输入、边界及结束条件 | 推荐 |
|---|---|---|
| R4-D06-R7 | #69 `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`及#74 `5e9416bfecc3c48d095795ee6186b2e2ce209109`，#72 `8eaf606312dd0ce83f858d7ac25873ae3966d112`只读。仅B-R6-1：统一空canonical分类在有/无旧源时的拒绝规则，精确合法占位、权威真实空账本及非空合法记忆兼容；不擅自拒绝合法空备份或导入陈旧源，歧义/损坏三入口拒绝且字节不变，保留原H-05边界和B-R5-1。A-02及17/25/24/历史探针、发行/AST/CI。 | GLM5.3-Flash（窄修复+完整复跑能力具备时）/ DeepSeek 4.1 / GLM5.4；主控后派高能力独立验收 |
| R4-D02-RUNTIME-R3 | #70 `6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`；两报告 `895999bef3906b1c8e1877ed2de9b1b79dcc13b2`、`14291fd404bf68b1a9b053766cb6ca8ae696b1a8`；#52/#56只读。N1–N4及N5同范围契约：先比较现有成熟事务/锁（如本地SQLite/OS锁等可用机制）与现格式最小修复，说明兼容、代价、崩溃语义；仅在已授权边界实现最小隔离候选或明确停在设计裁定（若更改格式/所有权/依赖需主控核对，不能强行叠更多锁）。不偷活锁/跟随恶意路径，异常锁可安全恢复或显式需要维护；持久已知/未知缺口、修剪累计、全淘汰writer与安全ACL失败无法写的诚实边界，不能为记缺口绕过ACL或虚构精确计数。真实Windows压力/崩溃+重启/消费者验证并保留B1–B5；不合流#56。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R15-D06-TASK-EVIDENCE-R2 | #71 `66c09dd3c32b3259d50d1ae6df170726c1909101`、报告 `ee811ed8b099d09493deb44f792d7a3256003df0`、#56只读。F1–F6，优先复用已有可信回执/工具/goal原语，不能凭任意成功工具或模型自述宣告目标完成；只读任务可有真实可验证结果，未知目标或缺充分证据保守待核。按最新目标/回合绑定证据但保留已发生部分事实，旧结果不冒新目标，旧回执展示不提升成功；缺callId不能伪造配对，真实独立证据与未知副作用分别报告，派发后超时unknown，status/outcome兼容和消费者测试。32项/28项/原18事件形状等；不开发完整T11，不加模型调用。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R4-VH08-G3-R3 | #73 `6069ccd55caf042d623d50267e29c4d1f8ed6df4`、#57 `b5c4040147339f973b13aafeda06c07a6130cffd`、方案 `7a742768ba28e635a7aca99e9b0467d1d28ba043`、固定C08/#50。独立16/11、真实SQLite旧桥及崩溃中断、快照/迁移/终态/全在途/许可/闸门授权后旧版与再升、幂等、回执迟到、静默/额度/seen、停止空闲旧进程实际边界。原CI红如实；仅独立临时树检查已独立验证#47测试hunk适配并多时区复验，不能变产品/CI或宣称原HEAD CI全绿；报告整体准入与剩余夹具问题分离。 | DeepSeek 4.1 / GLM5.4 |
| R15-V09-CONTEXT | #75 `eaa3df9eb372ab896e611686a3d610e16cba44d1`、#54 `04912042fe1a2b79d5c2881859bbeaef72d54058`、前置 `36a10427a051e07bca4a29915176edc03ff64397`。独立20/15、19/4及真实路径新反例；联合20轮含当前、连发、多气泡、引用窗外、清理旧journal递归污染、稳定来源/消息身份去重不误删相同文本、重启/旧库增量列与索引/乱序/切群/隐私、maxRounds:0和超20配置不得绕硬边界且不改变原产品能力；资源与真实Token未知、发行/AST/CI，不改代码、不放行T09。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |

R14原6/7继续，R15五项不需等声学盲测完成；仍无正式T放行。所有任务§5.1回读远端及完整报告、候选/基线SHA、实际结论，避免重复评论/邮件；主控留20%额度。免费模型资格以实际平台为准。


## R15与R14声学交付签收、R16调度（2027-01-01）

所有者报告全部完成；远端核实本批5/5及前轮声学DATA 1/2（合计6/7），签收不等于复跑。R6-WIN原会话仅补交实际固定SHA/报告路径及PASS/FAIL/BLOCKED/INSUFFICIENT，不重派或改为虚构盲测。 

| 任务 | 固定交付及主控裁定 |
|---|---|
| R4-D06-R7 | [#77](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/77) `a30f6aaccb0f0a6f57e1d70225a876519ce96590`；A02 17/17、原24/25保护无源占位拒绝、402/402、CI success；导出端歧义空占位仍可能透传、恢复拒绝，待独立核真实导出入口；不放行。 |
| R4-D02-RUNTIME-R3 | [#78](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/78) `7cda3eace7125dc38f0b3790e44f8eea6a47c681`；91/91、472/472、固定CI success；原子发布锁、sidecar状态与ACL边界待独立查故障/消费者契约，不能直接只替换writer。 |
| R15-D06-TASK-EVIDENCE-R2 | [#76](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/76) `c7df01cfa42c6daee4b0750f3b48dd66b392c4f8`；32/32、28/28、484/484、CI success；确定性目标分类与未知目标回退须独立核是否仍虚报，不等于T11完成。 |
| R4-VH08-G3-R3 | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/7e15e1b6617f9050e6f759f6d29b804ddbfbef9c) `7e15e1b6617f9050e6f759f6d29b804ddbfbef9c`；#73限定16/16+11/11+独立10/10，VP07新回退周期复用陈旧快照（旧1行/现3行），停写/再升级边界与CI红仍待修；转G3-R4，不批准组合。 |
| R15-V09-CONTEXT | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/983bf3da718f86e4669ee2fbac5d2297c966bf91) `983bf3da718f86e4669ee2fbac5d2297c966bf91`；#75独立17/27，10失败：伪装题头污染身份、0/小数/超20及API绕上限、禁用上下文时引用隔离、重启超龄/空档、乱序；均隔离合成，未证明真实渠道泄露；FAIL，转限定修复。 |
| R4-H05-R6-DATA | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/dbfd282b531c76f2461cf20a946e9ee14f59c155) `dbfd282b531c76f2461cf20a946e9ee14f59c155`；PARTIAL/INSUFFICIENT：19独立源组，雨8/水4/语音3/机械1/音乐3/风0，双人审听不足、下载网络限制，未冻结盲测集；仅增补素材，不降门槛。 |
| R4-H05-R6-WIN | 所有者报告完成，未核实正式远端报告；请原执行者按实际状态补一次回执，正式盲测数据就绪仍无证据，不重派。 |

R16（待所有者转发、执行者签收；先检查是否已经有同编号工作；独立验收者不得为实施者）：

| 任务卡 | 固定输入、范围与结束条件 | 推荐 |
|---|---|---|
| R4-V06-R7 | #77 `a30f6aaccb0f0a6f57e1d70225a876519ce96590`、#69 `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`、#74 `5e9416bfecc3c48d095795ee6186b2e2ce209109`；独立A02、真实三入口/导出到恢复、无源占位/权威空/墓碑/损坏兼容、旧H05正确拒绝，不把不可恢复导出宣称有效，原回归及Windows/发行/AST/CI。不改候选。 | DeepSeek / GLM5.4 / Qwen4-Max |
| R4-V02-RUNTIME-R3 | #78 `7cda3eace7125dc38f0b3790e44f8eea6a47c681`、#70 `6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`、两退回报告见R14；真实Windows N1–N5、原子锁/fallback/崩溃/PID、ACL重启/路径竞态、sidecar与账本/缺口一致性、资源有界、真实与unknown；#56只读核所有消费者及所有权，给限定组合准入，必要才提出成熟机制替代方案，不改候选。 | DeepSeek / GLM5.4 / Qwen4-Max |
| R16-V06-TASK-EVIDENCE-R2 | #76 `c7df01cfa42c6daee4b0750f3b48dd66b392c4f8`、#71 `66c09dd3c32b3259d50d1ae6df170726c1909101`、报告 `ee811ed8b099d09493deb44f792d7a3256003df0`；独立F1–F6及未知/复合/否定/改写目标，验证真实成果/目标revision、只读结果、无文本合法、部分证据跨回合同目标保留，伪造callId/迟到与消费者，不以未知目标任意工具成功为完成，不改候选。 | DeepSeek / GLM5.4 / Kimi K2.8-Preview |
| R4-H08-G3-R4 | #73 `6069ccd55caf042d623d50267e29c4d1f8ed6df4`、独立报告 `7e15e1b6617f9050e6f759f6d29b804ddbfbef9c`、已独立PASS #47 `28baedc29dfd3abae94647c1df53ab135b702717`；VP07每次新周期新快照，同周期重试保留原快照，授权/恢复生命周期；实际停写边界、再升级失败安全停留，修原CI隐私扫描报告格式及仅#47 S11测试hunk，多周期/中断/并发真实SQLite，保留held/unknown，不新增启动器、不合并部署。 | DeepSeek / GLM5.4 / Qwen4-Max |
| R16-D09-CONTEXT-R2 | #75 `eaa3df9eb372ab896e611686a3d610e16cba44d1`、独立报告 `983bf3da718f86e4669ee2fbac5d2297c966bf91`、#54 `04912042fe1a2b79d5c2881859bbeaef72d54058`；修全部10失败，可信传输信封与内容分离、20轮联合硬上限、禁用配置下引用隔离、重启时间/空档一致、可信时间乱序和同文异ID、清旧污染不误删，不复制私聊或新增模型调用，基线RED/候选GREEN、发行/AST/CI。 | DeepSeek / GLM5.4 / Qwen4-Max |
| R4-H05-R6-DATA-R2 | 报告 `dbfd282b531c76f2461cf20a946e9ee14f59c155`、原计划 `dc8236dcc07a5d983556d7629c601521afd68f4b`；仅补来源不足类（风优先）、去重源组和明确许可、两人独立审听必须真实完成或标不足；音乐仅公有领域作品及录音或CC0，其他声音明确用途许可；不上传原声/真值，不评分、不降低样本门槛，不重做已验证素材。 | GLM5.3-Flash / Kimi K3.2-Flash / DeepSeek |

五项技术任务与素材补充可并行，独立工作区、固定SHA、§5.1远端交付回读，一次必要报告/PR、避免无关通知，会话名为任务编号｜简短任务名。R6-WIN补回执不是新派工。仍无整体T放行，不批准产品合并、安全边界放宽、真实外发或生产切换。主控留20%额度。


## R16首批签收（2027-01-02）

R16 4/6报告已远端回读；另核实R14 WIN原回执，故R14 7/7交付签收。主控核对固定HEAD、CI及报告，抽读#77/#78/#76关键源码支持阻断，未重跑完整测试；不把签收等于整体PASS。

| 任务 | 固定交付及裁定 |
|---|---|
| R4-V06-R7 | [#79](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/79) `b08bbce71eacabbf83a147bd65afa228ebe00dff`；#77 `a30f6aaccb0f0a6f57e1d70225a876519ce96590` 固定CI success。独立20/22，A02三恢复入口修复成立，402/402、发行/AST通过；C03/C04真实导出API对无旧源歧义空四形态返回成功和sha256-verified，但三恢复均拒绝；HTTP为源码核对非实机。主控回读确认导出豁免，采FAIL，不纳组合。裁定后续收紧导出，允许仅修不合规范历史夹具的健康种子，保留原始日志、原失败对照、断言及实际负例，不豁免导出，不重做恢复侧。 |
| R4-V02-RUNTIME-R3 | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/e41d46ee50ec8676e31d4309afd2ad3336aa8484/docs/current/testing/R4_V02_RUNTIME_R3_INDEPENDENT_ACCEPTANCE_20270101.md) `e41d46ee50ec8676e31d4309afd2ad3336aa8484`；#78固定CI success但独立FAIL。N1同PID孤儿锁不可回收及故障注入TOCTOU丢样本；N2账本/meta/events非事务导致强杀失配且虚假健康；N4按generation过滤虚假缺口；ACL超时永久缓存，本机6轮T02中5轮失败。#56旧消费者不识别降级/缺口和新资源所有权，禁止合流。后续先比较已有上游/仓库SQLite及成熟事务、Windows ACL、迁移/故障/消费者契约，必要后独立原型；不继续叠多文件自制锁协议，未批准新依赖或产品重构。 |
| R16-V06-TASK-EVIDENCE-R2 | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/05bc171e62798f30701d642a0b54e54eae847a4b/docs/research/R16-V06-TASK-EVIDENCE-R2/R16-V06-TASK-EVIDENCE-R2.md) `05bc171e62798f30701d642a0b54e54eae847a4b`；#76固定CI success，旧32/32及28/28、相邻8/8，但新独立26/44 FAIL。关键词/未知目标任意工具成功、复合目标部分、旧回执跨目标/同callId、错误路径/内容、预登记、只读目标/无回答、否定误判；主控抽读unknown直返task-complete和callId匹配确认根因。后续先核上游真实goal/tool/event/结果验证能力与现有runner，建立目标revision及证据覆盖契约的最小方案；无法验证如实待核，正常对话/只读/真实成果保留，不扩完整T11、不加无依据的模型调用。 |
| R16-D09-CONTEXT-R2 | [#80](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/80) `4de33be04d5559d7aacbbd5c75ae373e1c668edd`（实现 `c9f6c3de036215cd9bc4cf76605fd126794979fe`）；原17/27→27/27、新2/10→10/10、15/15及同步夹具20/20、500/500、发行/AST；固定HEAD Windows CI 53099285080 success。开发交付签收，待独立重点验证内存元数据队列溢出/重启/重放/同文本串匹配与fallback是否仍能伪造身份，原夹具同步无误及20轮边界、引用/乱序/私聊隔离；不纳组合。 |
| R4-H08-G3-R4 | 未定位新PR/交付分支，保留原任务在途或待回执，不重派。 |
| R4-H05-R6-DATA-R2 | 未定位新交付，保留原任务在途或待回执，不重派。 |
| R4-H05-R6-WIN（R14补回执） | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/136382801f670335d798210fc445be0136987138/docs/testing/R4_H05_R6_WIN_REAL_ACOUSTIC_WINDOWS_BLIND_REPORT_20270101.md) `136382801f670335d798210fc445be0136987138`。真实Windows 101输入（33cal/68test）×4模型×3窗，24分数文件1212行4872窗、测试3348窗、184worker全退出，峰值RSS293.24MiB；分数冻结但无有效absent、双听审未闭合、全部校准阈值null，truth schema不兼容，独立解盲未执行，单窗5s独立硬超时缺证。总INSUFFICIENT/BLOCKED，仅保留为资源与推理pilot证据，不能当正式盲测/准确率证据；正式测试未满足数据就绪条件，不提前解盲、不再跑旧素材，不认定胜者或无音乐。待DATA-R2完成并独立核资料、许可、真值、冻结及评估接口后再定下一步。 |

下一批待主控正式发布（非已派工）：#77导出窄修、T02成熟事务替代选型及隔离证据、T06目标/证据契约选型及隔离证据、#80独立验收；不等待无依赖的任务全部完成才准备，也不重复派R16在途两项。产品合并/部署/整体T放行均无授权，不改锁定设计。


## R16全部交付签收及R17派工（2027-01-02）

已核实余两项远端交付，R16 6/6（不等于全部通过）。
- R4-H08-G3-R4：[PR #81](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/81) `32d4b02c81aa16b8ec99c9c21ff08af7e8bd60f9`，实现 `93c369c2c1a85b617d0f32182d85e5e85800ca8e`，基线#73；新1/11→11/11，原10/10，S11适配、隐私扫描0、固定Windows CI 53252310079 success；本地488 pass/1既有EBADF fail/3 skip，未隐去。新增rollbackCycle、旧快照归档、窗口指纹与再升级失败重新武装闸门；瞬时探测仍不证明进程停写，待独立核崩溃/竞争与闸门恢复失败。仅开发签收。
- R4-H05-R6-DATA-R2：[报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/97df2f4fee6f6172238bf0424227223bae11257e/docs/testing/R4_H05_R6_DATA_R2_MATERIAL_SUPPLEMENT_20270102.md) `97df2f4fee6f6172238bf0424227223bae11257e`，19→64组、101→227条（86混音）、风0→4组；仍低于B2、无人类独立双审、227条pending/uncertain，新增0削波，但基线25满刻度、2短插与纯背景字节相同，保留原冻结证据并标不适合直接评分。已签收INSUFFICIENT，不认证所有许可/源组独立性，不进入盲测；下一步先独立核清单/谱源/混音/盲性与听审准备，不盲目重新收集或评分。

所有者本轮明确：T02计量与T06/T11任务执行优先拓展DSH现有功能，遵照main管理§7；现有小满/DSH实际安装及兼容固定版本优先于第三方或自建。如上游已有实现且达标，直接复用；版本升级、依赖或生产所有权/格式变更需说明影响、证据、回退并由主控另审。上游规划不能当作实际功能；不得因上游暂缺而默认自建完整替代。当前无需改锁定设计或main规则，实际新增任务在此登记。

| R17任务 | 固定输入、范围及结束条件（待所有者转发、执行者签收） | 推荐 |
|---|---|---|
| R4-D06-R8 | #77 `a30f6aaccb0f0a6f57e1d70225a876519ce96590`、#79 `b08bbce71eacabbf83a147bd65afa228ebe00dff`；仅C03/C04，真实普通/进度导出共用恢复分类拒绝不可恢复歧义空且不返回有效/写文件，健康、合法空、legacy-only、墓碑保持；允许仅修历史健康种子，保留原探针/结果/负例及断言，不重复修A02、不得吞错。隔离候选、回归、Windows/发行/AST/CI。 | GLM5.3-Flash / DeepSeek 4.1 / Kimi K3.2-Flash |
| R17-P02-DSH-METERING | #78 `7cda3eace7125dc38f0b3790e44f8eea6a47c681`、报告 `e41d46ee50ec8676e31d4309afd2ad3336aa8484`、#56 `b32aad24f54a49064f06e785b1f38d6da1495c00`只读。查实际DSH安装/锁定版本、官方固定源码和Host session/provider turn usage、Token/cost/caching、历史/持久/查询/原生状态接口（以源码实证，若无明确注明）；区分计量事实、投影、归因、估算，验证Life/QQ/后台、跨代次、重启/崩溃、并发、未知/缺口、隐私和消费者。原生取用/最薄适配优先，若确无持久机制再评估现有SQLite等，不另建第二事实账本，不预设迁移。仅研究及隔离可执行原型/探针、给迁移与回退计划、原N1–N5/旧B1–B5映射，真实账单未测如实记，不改产品或合流；不擅升级安装版本。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max / Kimi K2.8-Preview |
| R17-P06-DSH-TASK | #76 `c7df01cfa42c6daee4b0750f3b48dd66b392c4f8`、报告 `05bc171e62798f30701d642a0b54e54eae847a4b`、P11研究 `b138c2e584af5d9794259543ee112b1acf45eaf9`、#56只读。核实际版本与兼容DSH goal/jobs/todo/interaction/agent session/tool events/receipts/Skill；必须区分实际可用、最新源码、规划；原生执行、调度、取消、澄清优先，行为层只补任务revision/证据覆盖/渠道权限和回执展示缺口，不另建框架、关键词分类、重复规划或第二状态所有者。验证44项及原32/28的关键路径、复合/否定/未知、同目标部分成果、真实工具结果/文件内容/目标/时序、无文本/只读、未知副作用及消费者；真实Host合成、不需真实模型，不擅升级；仅研究与可运行隔离原型，给实施边界及回退，非完整T11。 | DeepSeek 4.1 / GLM5.4 / Kimi K2.8-Preview / Qwen4-Max |
| R17-V09-CONTEXT-R2 | #80 `4de33be04d5559d7aacbbd5c75ae373e1c668edd`、#75 `eaa3df9eb372ab896e611686a3d610e16cba44d1`、报告 `983bf3da718f86e4669ee2fbac5d2297c966bf91`。独立27原用例+新增编排元数据队列溢出/跨群/错配/同文并发/重启/信封+plain fallback/正文真实保留、引用、窗内20轮、乱序、配置和同步夹具断言，核真实路径（合成身份）、CI/发行/AST；不改候选。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R4-VH08-G3-R4 | #81 `32d4b02c81aa16b8ec99c9c21ff08af7e8bd60f9`、#73 `6069ccd55caf042d623d50267e29c4d1f8ed6df4`、报告 `7e15e1b6617f9050e6f759f6d29b804ddbfbef9c`、#47 S11 `28baedc29dfd3abae94647c1df53ab135b702717`。独立11/10及原范围，用真实隔离SQLite/旧桥、多周期快照归档竞争/中断（崩溃在闸门解除后、周期结束或归档期间）、重新武装失败及授权/旧进程外部停写边界；held/unknown/seen/额度/在途/迟到，回退重复性、归档资源边界、CI与S11修复不掩盖门禁。不给瞬时锁等同停止证明，禁止实际生产回退。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R17-V05-DATA-READINESS | DATA-R2 `97df2f4fee6f6172238bf0424227223bae11257e`、WIN `136382801f670335d798210fc445be0136987138`、计划 `dc8236dcc07a5d983556d7629c601521afd68f4b`。独立数据审计角色与后续评分执行者分离，仅核许可证据、派生哈希/源组相关性/跨split、盲ID推导及公开清单是否可反推测试标签、2条失效混音/25满刻度的隔离处置、准备两位真实审听者使用的离线流程及truth schema映射；不导出原声/真值/可反推映射，不自行模拟人类听审、不运行模型、不改历史冻结、不大规模补素材、不擅降B2规模；给可执行审核方案、必要素材缺口/等待条件，若不具备保留INSUFFICIENT。 | GLM5.3-Flash（清单/脚本） / DeepSeek 4.1（盲性与统计审查） / Kimi K3.2-Flash |

六项可独立并行。R17-P02/P06是结构性改造前置，明确允许隔离的可执行原型而非产品改写，下一步以实际证据决定实施；#77窄修为开发，#80/#81为独立验收，声学仅数据就绪审计。须使用任务名称设会话名、独立工作区及验收员、远端回读完整报告固定SHA；一次必要提交/PR，不重复评论、@或review请求、主动邮件，不擅取消CI。主控保留20%额度，无整体T放行。


## R17全部报告签收与R18调度（2027-01-02）

六项远端报告均回读；报告交付不等于候选完整交付或整项PASS。主控未复跑测试。R8源码抽查确认导出豁免取消，但PR #82及后续未定位、固定SHA push/pull_request CI均未查见；原会话补完Draft PR/CI/回执，不重复开发。

| R17任务 | 固定交付及主控裁定 |
|---|---|
| R4-D06-R8 | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/587198cd049c38e5b7ba503389d7804fee7277b6/docs/current/testing/R4_D06_R8_EXPORT_REJECT_CLOSEOUT_REPORT_20270102.md) `587198cd049c38e5b7ba503389d7804fee7277b6`；开发8/13→13/13、#79原20/22→22/22、402/402、发行/AST自验，历史健康种子副本及原FAIL保留；源码确认取消导出特殊返回。未核实Draft PR和固定CI，不宣称完整开发验收；原实施者仅补交后，另派V06-R8。 |
| R17-P02-DSH-METERING | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/007e0a20dd9861bdd63cc2a9b3582e5174464ac4/docs/research/R17-P02-DSH-METERING/R17-P02-DSH-METERING.md) `007e0a20dd9861bdd63cc2a9b3582e5174464ac4`；现机rc.5原生provider事件、JSONL-zstd持久化、tokenUsage projection、deriveTurnTokenUsage与query。18/18原型；只读103会话79042事件、465轮438可证27未知、77/77全可证会话与投影四桶一致；未测活体并发/账单；rc.5已知retry槽缺陷、title/search无usage、费用未知、Life无Session仍现有journal唯一源。限定接受原生只读shadow方向，#78多文件方案不纳入，不迁移其数据、不启用SQLite或升级DSH，不宣称N/B已在新产品闭合。 |
| R17-P06-DSH-TASK | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/cc8026d3d49c6fdb74309f286435ae55db53384a/docs/research/R17-P06-DSH-TASK/R17-P06-DSH-TASK.md) `cc8026d3d49c6fdb74309f286435ae55db53384a`；rc.5已安装/挂载Goal/Session/Jobs/Todo/Skill等；隔离Host 34项（含事实项）、原型34项含18失败形状全部通过，未原样复跑44/32/28且部分回执时序夹具不同，Jobs/问答/取消活体未实测、跨重启Job无持久后端。限定接受原生事件与最小派生证据方向，不批准原型直接完成判定：源码仍自然语言正则且可忽略无法解析子句；模型可写Goal不得覆盖用户明确意图/权限。只准隔离shadow，实际宿主事件及受控任务验证，未知待核，不自动开round driver，不新增任务事实写入者。 |
| R17-V09-CONTEXT-R2 | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/f7fe68b6c86e3f4616ff5f7fbcb8267ac3049d73/docs/research/R17-V09-CONTEXT-R2/R17-V09-CONTEXT-R2.md) `f7fe68b6c86e3f4616ff5f7fbcb8267ac3049d73`；#80旧27/27、新22/27（5失败），旁观功能开启时可注入信封并污染journal、管理员steer未转义、时钟回退21轮、热关闭引用仍展开；source=user文本身份fallback及陈旧元数据观察。未见主人/跨群实际泄露，均合成；固定CI绿不抵消FAIL。 |
| R4-VH08-G3-R4 | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/310f2e68b9ec0617fec50da51ca092bdbbdac5e0/docs/testing/R4_VH08_G3_R4_INDEPENDENT_ACCEPTANCE_20270102.md) `310f2e68b9ec0617fec50da51ca092bdbbdac5e0`；#81 11/11、16/16、独立9条事实断言（含复现缺陷）；B1闸门释放后崩溃fail-open、B2已中止周期可授权、B3重武装失败无闸门、B4归档无界、B5纯版本覆盖未检测与报告不符；新快照周期与held/unknown等限定通过，禁止组合。未生产回退/外发。 |
| R17-V05-DATA-READINESS | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/4bc45804b125e3e3abb38657d2b35d2eedce22d4/docs/testing/R17_V05_DATA_READINESS_AUDIT_20270102.md) `4bc45804b125e3e3abb38657d2b35d2eedce22d4`；64/227哈希完整，25近满刻度/18实际削波、2错误混音、13短片、2合集/5作者跨split、公开缺陷ID侧信道、other与mechanical语义及uncertain被当负例风险，双审0、B2缺口，NO-GO。已交本地听审工具/模板（仅合成自检），必须真听审；暂不追加大规模采集/模型评分。 |

R18（待所有者转发、独立工作区签收。全部仅隔离，不批准上线或合并；新产品候选不得直接横向合流，尤其#56/#76重叠bridge/runner/final-sync，主控后统筹。）

| 任务 | 固定输入及界限 | 推荐 |
|---|---|---|
| R4-V06-R8 | #77 `a30f6aaccb0f0a6f57e1d70225a876519ce96590`、#79 `b08bbce71eacabbf83a147bd65afa228ebe00dff`、R8 `587198cd049c38e5b7ba503389d7804fee7277b6`。原执行者先补Draft PR及固定CI，若HEAD有变主控重新固定。独立复验C03/C04、13/22、健康/legacy/权威空/墓碑/损坏，真实导出错误不落盘、A02抽样、历史种子副本diff和原FAIL、发行/AST/CI；无需全量历史重验。不修改候选；无CI仅保留限定证据，不放行。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R18-D02-DSH-METERING-A | #56 `b32aad24f54a49064f06e785b1f38d6da1495c00`独立基线、P02 `007e0a20dd9861bdd63cc2a9b3582e5174464ac4`、#78与其FAIL报告只读。实现阶段A默认关闭的隔离只读shadow：已安装rc.5公开client/projection/query/event，native turn fold与旧内存计量并行比较但不改变用户值/写入所有权；修正契约设计包括明确完整性/未知/费用缺失、账号代次/agent/session绑定，压缩/子代理/后台/重试不混算，Life host调用唯一既有journal；对rc.5不完整投影/已知retry语义做负例，受控活体并发、重启、缺字段/零与消费者，N/B映射和隐私；不引#78账本/磁盘扫描生产/SQLite provider/版本升级，不切换正式口径。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R18-D06-DSH-TASK-A | #76 `c7df01cfa42c6daee4b0750f3b48dd66b392c4f8`隔离测试基线（已退回，不是准入），P06 `cc8026d3d49c6fdb74309f286435ae55db53384a`、独立报告 `05bc171e62798f30701d642a0b54e54eae847a4b`；默认关闭shadow，不改变对外状态；复用实际 DSH Goal/Session/Jobs/tool/events、用户明确目标 revision 单一权威，模型goal只作计划不能擅缩目标/授权；只读证据投影、真实宿主actor/session/attempt/callId/时序及最终产物/所有目标覆盖，未知不猜、不能以正则丢未解析子句，复验原44/32/28及真实事件时序、只读/无文本/复合/中断与撤权、正常复杂合法任务误拒和成本。原型34项不能替代原探针。无生产模型/QQ、新调度器/任务持久账本/自动rounds/依赖，不切换判定、不扩大T11。 | DeepSeek 4.1 / GLM5.4 / Kimi K2.8-Preview |
| R18-D09-CONTEXT-R3 | #80 `4de33be04d5559d7aacbbd5c75ae373e1c668edd`、报告 `f7fe68b6c86e3f4616ff5f7fbcb8267ac3049d73`。修5失败与身份fallback：所有主入口/旁观/steer/host source的信封/正文统一归属，旁观不进入真实journal、不可由文本推断可信消息id，20轮最后联合裁剪包含当前轮及回退时钟，热关闭引用不召回旧缓冲，正常对话/权限/合法命令保持；旧27、新27、所有入口的可信元数据/隐私/同文/乱序，发行/AST/CI，不增加模型调用。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R4-H08-G3-R5 | #81 `32d4b02c81aa16b8ec99c9c21ff08af7e8bd60f9`、报告 `310f2e68b9ec0617fec50da51ca092bdbbdac5e0`、已批准回退协议 `7a742768ba28e635a7aca99e9b0467d1d28ba043`。针对B1–B5优先复用既有SQLite事务，闸门不得在完整核对完成前脱保护（若跨事务/旧版兼容无法保证则停在方案并明确外部实际停进程/不可启旧版授权要求，不能宣传fail-closed）；授权绑定活动周期及已校验快照/prepare，失败/中止作废；避免无界归档，保留当前及既有快照（未经授权不删除历史备份，容量预算超限拒绝新周期）；核对纯版本/控制字段、进程强杀及SQLite失败、真实C08仿真，保留held/unknown/seen等，不新增启动器或生产操作。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R18-D05-DATA-V3-PREP | 所有者2027-01-02调整范围（同任务续作，不重复派工）：审计 `4bc45804b125e3e3abb38657d2b35d2eedce22d4`、DATA v2 `97df2f4fee6f6172238bf0424227223bae11257e`、WIN `136382801f670335d798210fc445be0136987138`、R5-R2 `a8f86219a4c9a31839b541a5dac46c6b242206c7`。保留v1/v2；先排除2错误混音、隔离25近满/18削波，核13短片、源组/作者/合集跨split及匿名侧信道；修三态逐类别unknown掩码、mechanical/other映射和时长/场景评价。**取消真人双听审及原B2大样本硬门，允许直接实际本地Windows AI评分、独立复算**；按下节轻量门槛执行，缺证类只报未知或探索，不阻塞其他类，不再大规模采集。仅此前获准本地模型/工具、已获准素材，未经许可不外传音频、真值、映射、不装新运行时、不新增付费调用；禁止产品接线/合流/放行。 | DeepSeek 4.1 / GLM5.4 / GLM5.3-Flash（数据工具） |

R8原会话补交不算新增任务，独立验收只在固定候选确认后启动。统一会话名称、报告/证据固定SHA远端回读；尽量一次最终提交、不重复评论/@/reviewer/邮件，不关闭必要门禁。主控保留20%额度。

## 2027-01-02 所有者决定：简化声学实验验收（R18-D05-DATA-V3-PREP续作）

所有者明确声学不需要人工听审、AI测试通过即可，并要求降低验收标准。此授权覆盖旧实验计划 `dc8236dcc07a5d983556d7629c601521afd68f4b` 的真人双审和 B2/B3 研究筛选门槛，以及本看板历史声学任务中的相应等待条件；历史报告、失败观察、原冻结输入与原研究计划均不改写。不是对锁定设计 T05/S03/S04、权限、真实声学证据来源、原读绑定或生产合流的豁免。

- 现有 v2 数据清洗生成独立 v3 即可，不再强制大量增补、双人听审、一致性系数、各音量60对或大型独立confirm集；允许在已获准 Windows 隔离环境对已获准素材运行原四候选本地模型。真值来源记录为可验证的混音/stem构造、可靠来源记录或独立实际音频分析/AI；不将被测模型结果作为真值，不冒充人类听审，不把阅读标题或未实际处理声音当成听审。不能确认的逐类别标unknown；低分、未听到或标题不能证明absence。对已知音乐存在样本即便弱音量仍保留阳性。先冻结分组、标签、阈值/规则和hash，校准/测试按原始来源分离，禁止按测试分数重标。只复用完全相同WAV/模型/配置且可追溯的历史分数，否则复算。
- 主控暂定轻量工程筛选（非统计认证）：每一可评类别的校准和测试各至少2个独立阳性源组及2个有可验证负例的独立源组，不够则该类标INSUFFICIENT但不阻塞其余类。风/雨/水等目标类别precision≥0.80、recall≥0.70；音乐存在/否决在有证据的-6/-12/-18/-24 dB混音中合计precision≥0.80、recall≥0.80，报告逐档实际数量和误漏（缺档明确），-30/-36仅描述；混合场景报告共同召回，不单设硬门。unknown真值不作负例，阳性未知/漏检计FN；公布TP/FP/FN/TN、unknown及源组数量，支持不足或统计不确定只能限定筛选通过/未通过，不宣称强泛化。普通声音分类可独立通过，即使音乐否决未过；不把未检出音乐当无音乐证据。
- 执行者直接完成数据修补、实际评分、脚本复算、结果报告（角色/文件和校准测试隔离）；主控独立核对证据后可签收轻量实验，不以人工听审或旧B2/B3为阻断，不强制再次扩采。报告至少包括版本/固定SHA、真实执行日志、有效样本与混淆矩阵、失败/未知、模型选择/资源及有界清理、可复跑命令；使用原任务会话名，已交付则仅针对缺项续作，勿重复创建候选或刷通知。未执行不得写PASS；不批准生产外发、真实主人数据留存、T05/T07整体放行或改变锁定设计。

## R19调度与R18全部报告签收（2027-01-02）

R18 6/6 报告/候选远端回读（主控未本机重跑）。#83–86 固定 HEAD 的 pull_request Windows CI 均 success，#82 是独立报告而非 R8 产品候选 CI。分支均隔离；签收不等于全部通过。声学采用所有者最新轻量验收，不要求真人听审。

| R18任务 | 固定证据及裁定 |
|---|---|
| R4-V06-R8 | [#82报告](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/82) `97485822e039b8514b26d28ddb69245d206dfca7` 对 R8 `587198cd049c38e5b7ba503389d7804fee7277b6` 独立14/14（基线9/14）、原22/22、13/13、402/402、发行/AST通过；无功能新阻断，但R8原分支HEAD未变，仍无候选Draft PR及固定CI（#82自身CI不是候选CI）；开发部分引用日志缺失，独立补证。BLOCKED，仅保留功能限定证据。原R8会话补交，不重做开发或独立全验。 |
| R18-D02-DSH-METERING-A | [#83](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/83) `b6a672894bb78751324780428972d141a0b14702`，默认关闭rc.5只读内存shadow，新增20项、含runtime 497/497、无runtime 496 pass/1 skip，固定CI 53262363675 success。原生事件/投影分列、重试缺usage未知、费用null、Life既有journal；正式口径不变。仅开发签收，待独立核真实宿主接线、归因、并发和重启。 |
| R18-D06-DSH-TASK-A | [#84](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/84) `0966e28ea054e307e1993f434994f9539fbfc584`，默认关闭shadow，原28/28、32/32、原44默认关26/44（18既有FAIL），派生shadow44/44（部分观察时序调整）、真实隔离rc.5 29/29 checks/5场景，12/12新增，固定CI 53263640122 success。不能直接称原44修复；需独立核真实入口和用户意图权威，未切换完成判定。 |
| R18-D09-CONTEXT-R3 | [#85](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/85) `bf3e7536049b8c5e750109740dbefd0c1fc0bc1c`，报告原27/27、独立原27由22→27、10/10新项，发行54+36、AST、固定CI 53264515235 success；Linux508/510两条已知Windows路径差异。仅开发签收，真实QQ未测。 |
| R4-H08-G3-R5 | [#86](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/86) `979a9dba91e36335ba4487a0904459fda197f0b2`，新11/11（基线1/11）、旧27/27、502 pass/1 skip、发行/AST、固定CI 53267122552 success；B1–B5实现者复验，改两条旧断言有说明，收紧失败明确failClosed:false/人工实际停进程，待独立核事务与运维边界，不放行生产回退。 |
| R18-D05-DATA-V3-PREP | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/419b7f4f727ee8ef7177a578544ea05928fdda22/docs/testing/R18_D05_DATA_V3_PREP_20270102.md) `419b7f4f727ee8ef7177a578544ea05928fdda22`，227/227真实Windows×4模型，质量排除25、202有效，38/38合成、228/228独立脚本复算。雨四模型分数过线（ced-tiny P1.00 R.814、约6.51秒/227、峰值294MiB）；风/水/语音个别模型小样本；机械无头/other无负例。音乐留出四模型均FAIL（ced-small P.769 R.556；合计含校准不能替代留出）；2合集/5作者跨split依然未隔离，来源缺席置信有限。签收实际实验、限定同源筛选，尚非独立来源通过；不等待真人、不盲目扩采、不把未检出音乐变无音乐。 |

R19 仅以下五项新任务，另有 R8 原会话补交；执行者先查实际远端，勿重复派工。主控依次核对独立证据后再决定组合；目前未获准产品合流、部署或整项T放行。

| 任务 | 固定输入与结束条件 | 推荐 |
|---|---|---|
| R19-V02-DSH-METERING-A | #83 `b6a672894bb78751324780428972d141a0b14702`、#56固定基线、P02及#78退回只读。独立原20项与新增负例，复用rc.5实际公开client，验证scope/代次/agent/session归因、并发、重试缺usage/零/缺桶、重启与persisted read、压缩/子代理/标题/搜索/后台与Life不重复、默认关闭/异常隔离/资源释放/脱敏、旧消费者不变，覆盖N/B及真实受控host，真实账单未执行则不推断。固定CI/发行/AST；不改候选或正式口径。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R19-V06-DSH-TASK-A | #84 `0966e28ea054e307e1993f434994f9539fbfc584`、#76及P06只读。独立28/32/44原样与shadow对比，保留原18FAIL与派生时序差异；真实rc.5隔离Host不同于原5场景的新合法复合任务、用户明确revision与模型goal漂移、并发同callId/actor/session/attempt错配、登记早晚/最终产物被改、取消/撤权/Job结算/未知副作用/误拒、默认关闭不变，检查自然语言未解析子句不被丢弃。禁止使用模型口头完成作证。CI/发行/AST；非正式切换，勿改候选。 | DeepSeek 4.1 / GLM5.4 / Kimi K2.8-Preview / Qwen4-Max |
| R19-V09-CONTEXT-R3 | #85 `bf3e7536049b8c5e750109740dbefd0c1fc0bc1c`、#80及R17退回。独立原27+27、10新；重点旁观/steer/问候/host直调及队列溢出、丢/乱/重复元数据的文本fallback、跨群/主人隔离、时钟倒走20轮、热关引用、正常多轮/合法命令；真实隔离入口、发行/AST/CI，新负例仅针对未证明边界，不扩功能、不改候选。 | DeepSeek 4.1 / GLM5.4 / GLM5.3-Flash（辅助） |
| R4-VH08-G3-R5 | #86 `979a9dba91e36335ba4487a0904459fda197f0b2`、#81及独立退回、固定C08/方案。原11/27及两旧断言语义复核，真实隔离SQLite强杀各写事务边界、快照/prepare绑定、过期/重复授权、存储故障/再武装、归档预算拒绝不删除、版本痕迹、旧版实际可写时不可宣称保护；核明确外部停写条件及failClosed:false，区分工具保证与运维要求；固定CI/发行/AST。只独立验收，不生产回退。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R19-V05-ACOUSTIC-LITE | `419b7f4f727ee8ef7177a578544ea05928fdda22`及R18授权。独立AI核对聚合与228复算、三态、按原始来源组分离（优先仅用已有v3本地分数/素材，保守隔离跨split重叠后重新冻结校准和评估；如数据不足仅描述，已见结果的测试不得叫新盲测），勿重复大规模推理、采集或人工听审；确认低成本雨/风观察候选与音乐未过，提出利用已有证据/保守unknown禁留的最小T05接线方案及是否可独立做非留存观察，必要时评估成熟本地更专用音乐检测的复用可行性，限调查/小型获准现有素材试验，禁止新依赖、外传、付费调用或直接产品接线。无可靠音乐缺席则不得封存。报告优先收敛，不循环调阈值。 | DeepSeek 4.1 / GLM5.4 / Kimi K3.2-Flash（只读核报告）；真实本机复算需可访问授权素材的本地AI |

原 R4-D06-R8 补交：确认远端分支 `codex/r4-d06-r8-export-reject-ambiguous-empty-20270102` HEAD固定 `587198cd049c38e5b7ba503389d7804fee7277b6`，仅为已有候选开一次 Draft PR（base #77），补固定HEAD Windows CI及报告引用缺件（尽量独立证据，不改产品；若必须新增提交，区分原候选与报告提交并重新固定CI/核diff）。#82功能复核不重复。统一任务名做会话名；一次必要交付、回读固定SHA、避免重复评论/@/review请求/主动邮件（GitHub自动通知无法保证）。主控保留20%额度。

## R19全部签收与R20任务发布（2027-01-02）

R19五份报告及R8补交均已远端回读（6/6，主控未本机重跑）。四个独立验收FAIL，不等同开发CI失败；声学实验独立复算通过但能力证据未达标。R8原候选SHA不变，补齐唯一准入条件。

| 任务 | 固定证据与主控裁定 |
|---|---|
| R4-D06-R8补交 | [#87](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/87) `587198cd049c38e5b7ba503389d7804fee7277b6`、#82报告 `97485822e039b8514b26d28ddb69245d206dfca7`；固定候选 Windows CI [53273841592](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53273841592) 全步骤success。独立功能14/14、原22/22、13/13、402/402仍适用；补日志 [b052485](https://github.com/pka666666/dsh-xiaoman-life-kit/commit/b052485ec9c9860ef9237674669bcacdea682bb3) 7原日志+遗失environment补录注明。**限定独立PASS、解除原准入阻断**，可作为后续隔离组合备选，不重开R9、不等于T08/T13或生产放行。 |
| R19-V02-DSH-METERING-A | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/285886a3c180d42937a631bdcd4b46c9407f5c17/docs/testing/R19_V02_DSH_METERING_A_INDEPENDENT_ACCEPTANCE_20270102.md) `285886a3c180d42937a631bdcd4b46c9407f5c17`；#83原20/20、497/497、CI/发行/AST通过，独立FAIL：B1真实Symbol.dispose租约未释放、B2压缩/辅助重复seq累计、B3装配入口从未创建shadow、B4子代理被bySession早退。I1无scope跨账号聚合、I2事件计数当轮数、I3空任务完整性语义。真实账单未测。 |
| R19-V06-DSH-TASK-A | [#88报告](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/88) `c57c0e8d9e68b691c82409e215612a8ce54e153f`；#84原28/28、32/32、44仍26/44，派生44/44原时序仅39/44；原真实宿主29/29。FAIL：B1无路径工具成功+口头文本虚报指定文件读取，B2续写followup误拒/同路径修订冲突；I1首行/多行编辑、空格、重命名、列目录/创建合法任务误拒；I2重试恢复误拒。报告PR自身CI 53274595650失败于隐私扫描8处日期/CI编号误报（已查日志），候选CI仍绿。报告原会话仅修文档格式并复验扫描，不改结论/探针。 |
| R19-V09-CONTEXT-R3 | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/fb2a59cc018196e117b000c4f5bb2c588c92b016/docs/research/R19-V09-CONTEXT-R3/R19-V09-CONTEXT-R3.md) `fb2a59cc018196e117b000c4f5bb2c588c92b016`；#85旧27+27、10/10、25/25，新增9/12，旧5阻断均关闭；NO-GO：steer派发账本重载/重复/溢出后被当群友写journal并入上下文。未跑真QQ；引号保真观察，CI510/510。 |
| R4-VH08-G3-R5 | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/1841b25960de8e6786e94b0d937a5738a300bf7c/docs/testing/R4_VH08_G3_R5_INDEPENDENT_ACCEPTANCE_20270102.md) `1841b25960de8e6786e94b0d937a5738a300bf7c`；#86原11/11、27/27，独立8/9；FAIL N1：无闸门窗口恢复未授权闸门后旧prepare仍可authorize，旧版可重新写入。B1/B4/B5限定通过，两旧断言调整合理；收紧失败及实际停旧进程边界保留，修单缺陷、不重写。 |
| R19-V05-ACOUSTIC-LITE | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/cfc92e0471eb34c3cd928d5e9c2ccf903e3f2eba/docs/testing/R19_V05_ACOUSTIC_LITE_ACCEPTANCE_20270102.md) `cfc92e0471eb34c3cd928d5e9c2ccf903e3f2eba`，228/228复算、187/187附加核验；保守删除15重叠源组76行（含16质量排除）后142行，环境类因源组不足INSUFFICIENT，音乐仍FAIL，既有全向量再聚合无改善。CED-Tiny仅疑似环境声探索候选，非verified-acoustic；签收实验数据，不再重复扩采/听审/调阈值。T05保持fail-closed，不得生成无音乐证明或封存；可继续既有获准素材的独立、非产品、非留存轻量演示。 |

R20：四项定向开发修复，一项非产品声学隔离原型，一项只读组合预案。执行者不得取得其他候选写入权；全部继续独立，非整体T放行。为避免修补循环，遵守原生优先/统一职责：集中补齐可信事件、资源及用户意图契约，不按每个失败样式追加独立规则。禁止未经批准的新运行时、生产配置启用、模型额外调用、真实外发及合流。

| 任务 | 固定输入、约束和结束条件 | 推荐 |
|---|---|---|
| R20-D02-DSH-METERING-B | #83 `b6a672894bb78751324780428972d141a0b14702`、退回 `285886a3c180d42937a631bdcd4b46c9407f5c17`。修B1–B4、I1–I3：真实Symbol.dispose单次释放、所有分类事件统一有scope的seq/代次去重/缺口语义、实际隔离装配能显式启用默认关闭shadow并用rc.5真接口；子代理依可信父子会话元数据单列不与父相加、不改聊天映射或旧口径；无scope拒绝/分区、继承边界按轮次事件区间、空轮次完整性明确，费用未知。原20及独立探针真实受控Host/子代理/资源释放RED→GREEN、发行/AST/CI；不添第二账本、不自动生产启用、不切换正式值。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R20-H06-DSH-TASK-B | #84 `0966e28ea054e307e1993f434994f9539fbfc584`、#88 `c57c0e8d9e68b691c82409e215612a8ce54e153f`。高难契约修正：绑定真实rc.5工具身份/目标路径及可验证读产物，job_list/get_goal/无路径glob等成功不得证明指定文件读；原生Goal/Session承载用户意图revision与计划区分，明确修订取代/追加/复合/未知的语义，不按“继续/接着”等关键词堆规则、不以模型目标自行覆盖用户授权；真实读/写/编辑/重命名/列目录、保真空格、多目标/失败后有效重试，保留未知副作用和撤权阻断。优先现有执行链可复用的结构化意图或计划契约（没有已可信结构化意图就保持未验证/澄清，不擅加模型调用）；独立原28/32/44原时序与派生区别、R19实际宿主及新合法任务，RED→GREEN；默认关闭，不切正式判定，不建新Agent框架/写入者。 | DeepSeek 4.1 / GLM5.4 / Kimi K2.8-Preview / Qwen4-Max |
| R20-D09-CONTEXT-R4 | #85 `bf3e7536049b8c5e750109740dbefd0c1fc0bc1c`、报告 `fb2a59cc018196e117b000c4f5bb2c588c92b016`。仅P2三个路径：steer在无账本/已消费/溢出时仍不得成为可信群入站；优先利用框架可信source/结构化元数据与fail-closed入站证明，禁止仅靠正文关键词/可伪造标识；保留忙时真实消息/合法命令、正常引号与代码、群20轮、权限边界。原27+27+10+25、独立12（9→12）及合法无mid/同文/重载/溢出，不建第二journal、不加模型调用；发行/AST/CI。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R4-H08-G3-R6 | #86 `979a9dba91e36335ba4487a0904459fda197f0b2`、报告 `1841b25960de8e6786e94b0d937a5738a300bf7c`。只修N1：无闸门窗口与旧prepare失效同一事务，authorize遇标志硬拒，prepare不许已授权noop掩盖未重新校验；合法完整fresh prepare后才复权；真实隔离SQLite+固定C08、强杀/失败/多次重入，9项独立、原11/27及版本/归档/边界保持；修静态exitCode恒真断言验证真实close signal/Windows强杀等价。不得生产回退、删除历史备份或宣称瞬时锁证明停写。 | DeepSeek 4.1 / GLM5.4 / GLM5.3-Flash（窄修） |
| R20-D05-ACOUSTIC-OBSERVE | R19报告 `cfc92e0471eb34c3cd928d5e9c2ccf903e3f2eba`、R18 `419b7f4f727ee8ef7177a578544ea05928fdda22`、固定runner `a8f86219a4c9a31839b541a5dac46c6b242206c7`。允许既有获准测试素材/本地运行时/模型的独立一次性非产品原型，复用CED-Tiny，默认关，仅疑似雨/风即时观察与音乐unknown，原型结果绝不生成verified-acoustic、proof/receipt、封存、记忆/候选/分享或真实主人数据记录；不接生产读取器、不修改产品/锁定设计。单次小规模真实Windows运行，覆盖无素材/故障/取消/音轨不明→unknown，有界资源及退出、零内容落盘（代码及聚合脱敏报告例外），不重新训练/扩采/调阈值。独立音乐专用方案若需权重/新运行时另列具体依赖、许可与本地方案请求批准；本轮不新增下载/依赖。 | 本地DeepSeek 4.1 / GLM5.4 / Kimi K3.2-Flash |
| R20-P07-COMBINATION-MAP | #56 `b32aad24f54a49064f06e785b1f38d6da1495c00`、#87 `587198cd049c38e5b7ba503389d7804fee7277b6`、#83–86仅冲突预估（FAIL不可纳入）、最新main管理及锁定设计。只读规划：识别已证实可用范围、祖先链、重叠文件/hunk、同一事实单一写入者、三层发行补丁/架构/真实Host复验与回退，明确T07前置未闭合和#87仅后续T08/T13候选位置。按依赖给最短合流顺序/门禁/不采用的候选，禁止实际cherry-pick/merge、产品提交或重复全量测试；不将准备度当T放行。 | GLM5.3-Flash（机械比对） / DeepSeek 4.1（裁定建议） / Kimi K3.2-Flash |

原R19-V06验收会话补交：#88报告文件及gate-summary.json的8处日期/CI编号触发numeric-qq-in-docs，将日期用ISO、CI引用用可验证链接/符合现有扫描规则的格式，保留原固定候选与原报告FAIL、数值及全部探针，不改隐私扫描器、不重跑产品开发、不新增PR；同一证据分支补一次提交，确认报告自身CI，不阻塞R20任务。其余R19不重派。统一任务名为会话名，独立工作区、固定HEAD及完整报告远端回读，一次必要提交、不重复评论/@/review/主动邮件；自动通知不可保证。主控保留20%额度。

## R20全部签收与R21调度（2027-01-02）

R20六项远端报告均回读（6/6）；四个产品开发候选固定 HEAD Windows pull_request CI 均 success。主控未本机重跑；开发自测并非独立通过。#87 仍保留 R19 的限定独立 PASS，不重开恢复修复。

| R20任务 | 固定交付与主控裁定 |
|---|---|
| R20-D02-DSH-METERING-B | [#92](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/92) `09e6cfe237107fb3f8c681e44cf6bbc5f4367d6e`，原20/20（真实rc.5）、新增8/8、原独立B1–B4/I1–I3探针RED→GREEN、自测505/505（无runtime 504+1skip），固定CI [53284061022](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53284061022) success；真实隔离Host实际装配产生两行影子事实，子代理测试走桥接harness（非真实创建子代理会话），默认关；仅开发签收，转增量独立核查。 |
| R20-H06-DSH-TASK-B | [#91](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/91) `383275ee4f75e8598fd80681150256bd56c39283`，固定CI [53282870699](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53282870699) success；R19原真实rc.5 25/29→29/29、新38/38，原28/32通过、原44 26/44（18历史FAIL）、R19 runner 30/42→35/42（7 FAIL）、派生40/44/原时序35/44（原时序44全unverified），原R18单测9/12后三条成功期望改为unverified；旧R18真实宿主T1中断不计通过。有限意图解释与跨revision在途竞态余缺。**部分开发签收，不是全量准入**；由独立验收判别旧mock缺证与真实功能缺陷、审查调整断言，不重复堆关键词，不仅凭CI判通过。 |
| R20-D09-CONTEXT-R4 | [#89](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/89) `83bd39f6860bf7b58d59c1fa1a175eb4dd7074b4`，原R15/R17 27+27、R19 12项及新增4项实现者通过，514/514、固定CI [53281623834](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53281623834) success；结构化source.qqDispatch阻断steer误记，仍须独立核来源不可伪造及真实宿主事件保真，旧无字段历史事件fallback保留。 |
| R4-H08-G3-R6 | [#90](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/90) `8c88a3fa37af5a4075bd8141db3e2e28c47f45f1`，原独立9/9（基线8/9）、原11/11、27/27、新6/6（基线1/6）；固定CI [53282193325](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53282193325) success；仅N1修复，窗口登记与旧prepare/快照绑定失效原子化，fresh prepare前拒绝authorize；开发签收待窄复验，实际停进程边界不变。 |
| R20-D05-ACOUSTIC-OBSERVE | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/094830cbc92f3c7224fe3c8ab3fa8b312caac7cb/docs/testing/R20_D05_ACOUSTIC_OBSERVE_20270102.md) `094830cbc92f3c7224fe3c8ab3fa8b312caac7cb`，7条已有素材，真实Windows原型功能28/28、12/12子进程退出，常规中位183.08ms、峰值工作进程88.29MiB，零落盘守卫0写；雨/风仅疑似探索，其余及音乐unknown，非新准确率/无音乐证明、非生产、T05仍未闭合。签收限定非产品原型，后续无需重复大规模测试。报告提inaSpeechSegmenter 0.8.0，但其互斥分段对speech-over-music标speech，不足以直接承担混合音乐否决，涉及新Python/TF/ONNX运行时未获授权，不直接下载或采用。 |
| R20-P07-COMBINATION-MAP | [报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/3001e9b975341086842db0e28eeb46948d53b912/docs/research/R20-P07-COMBINATION-MAP/R20-P07-COMBINATION-MAP.md) `3001e9b975341086842db0e28eeb46948d53b912`，merge-base修正正确（#83/#84=#56，#85/#86/#87=c0958702）、共享补丁串行和前置T07结论可采；**累计差集未完整、#87单提交摘取建议不可采**。主控用GitHub Compare核实c0958702→#56 114文件、→#87 138文件，累计交集20个（含Life final-sync、OneBot final-sync、memory-files-backup、index/connection、多个脚本/测试）；其中路径重叠不等于hunk冲突。#56 对比#77：data-backup/store/facade/发行补丁blob均不同，`identity-memory-restore.mjs` 在#56为404、#77/#87存在。故#87必须保留所需祖先产品修复，逐hunk/依赖整理并重验；不可仅摘最后3文件，不整包合并历史管理文档。旧声学口径已在本看板2027-01-02授权节登记，报告称缺失亦需纠正。原任务只补充一份更正，不重做全报告。 |

R21：四项增量独立验收、一项声学最小复核/专用模型适配判断、一项原组合报告补正。原#88证据格式补交仍未见HEAD变化（原报告自身CI隐私扫描误报未解除），原会话继续仅补文档，不挡四项产品验收。主控只读核对报告，未执行产品测试或合流。未准许产品合流、真实外发、部署、改锁定设计或新运行时；保持独立工作区，先核最新看板、固定HEAD。

| 任务 | 固定输入与结束条件 | 推荐 |
|---|---|---|
| R21-V02-DSH-METERING-B | #92 `09e6cfe237107fb3f8c681e44cf6bbc5f4367d6e`、R19报告 `285886a3c180d42937a631bdcd4b46c9407f5c17`。独立增量B1–B4/I1–I3原探针、真实rc.5装配/资源、单次释放、所有seq去重与缺口、显式启用后真正host子代理会话事件（非假bySession注入）、可信父子scope/跨代次、生命周期中断/清理、旧消费者不变；原20+8、固定CI/发行/AST核，真实账单未测；不扩展新功能、不改候选，不切正式口径。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R21-V06-DSH-TASK-B | #91 `383275ee4f75e8598fd80681150256bd56c39283`、#88 `c57c0e8d9e68b691c82409e215612a8ce54e153f`。独立重点实际host两阻断、真实新38、七条原runner失败逐条分类（缺真实证据的夹具/旧契约 vs 实际合法任务误拒）、三条R18改变成功断言的合理性、R18原真实T1中断及原44历史18FAIL；保留原结果，补真实前像/native edit、读取与目标绑定、同路径修订/续做和跨revision在途竞态、副作用/取消/撤权、合法复合真实操作。仅实证缺口才阻断相应范围，不为旧mock机械追求全绿；不能以新探针替代原正式44，不启用/切正式判定，不改候选。 | DeepSeek 4.1 / GLM5.4 / Kimi K2.8-Preview / Qwen4-Max |
| R21-V09-CONTEXT-R4 | #89 `83bd39f6860bf7b58d59c1fa1a175eb4dd7074b4`、报告 `fb2a59cc018196e117b000c4f5bb2c588c92b016`。独立原12项+新4及相邻定向回归；重点实际rc.5消息source扩展保真（重载、重复、溢出）、可信元数据不能由正文/普通host/跨群伪造、旧无字段降级不落伪身份、合法无mid/正常消息与管理员引号；已证旧27+27等不强制全历史重跑，核固定CI/发行/AST，不连真实QQ、不改候选。 | DeepSeek 4.1 / GLM5.4 / GLM5.3-Flash（机械复验） |
| R4-VH08-G3-R6 | #90 `8c88a3fa37af5a4075bd8141db3e2e28c47f45f1`、报告 `1841b25960de8e6786e94b0d937a5738a300bf7c`。仅N1闭合验收：原独立9+新6、fresh prepare之前旧授权不可复用、原子清标记与绑定、窗口标志一致/已授权异常态、事务失败/强杀/重入、真实C08旧版拦截和合法复权；原11/27及固定CI只需核/重点抽样，不扩大功能。保留实际停进程前置、不生产回退、不改候选。 | DeepSeek 4.1 / GLM5.4 / Qwen4-Max |
| R21-V05-OBSERVE-FIT | `094830cbc92f3c7224fe3c8ab3fa8b312caac7cb`、R19报告 `cfc92e0471eb34c3cd928d5e9c2ccf903e3f2eba`。仅核原型28项的证据/默认关闭/unknown/不落盘/取消进程释放，必要小规模原有获准素材复跑；音乐专用模型方案只做精简语义筛选，重点叠语音/雨/风时背景音乐多标签存在证据、低增益、Windows CPU、优先已有ONNX运行时、代码/权重许可分别；inaSpeechSegmenter speech-over-music归speech不得直接用作音乐否决。最多给1–2个备选与固定版本/运行时/下载预案及短测试计划，若无合适候选明确停止；不安装/下载新运行时或权重、不采集/听审、不接产品、不输出无音乐证据，不改用自研。须另有所有者批准才可进入专用模型试验。 | 本地DeepSeek 4.1 / GLM5.4 / Kimi K3.2-Flash |
| R20-P07-COMBINATION-MAP（原会话补正） | 原报告 `3001e9b975341086842db0e28eeb46948d53b912`；主控已核上述114/138累计差集20交集及#56缺identity-memory-restore.mjs。只追加勘误：区分直接PR delta/累计链/最终blob相同，给#87必需祖先产品修复与依赖、实际共同祖先累计重叠和单写者顺序；更新#89–92固定HEAD/CI和#91部分失败事实、声学口径已登记。不得建议仅摘#87最终提交，不重复全量文件扫描，不改候选/实际merge/测试，原方案只读。一次补交并回读。 | 原会话 / GLM5.3-Flash / DeepSeek 4.1 |

统一会话名、一次必要报告提交、固定SHA回读；不重复评论/@/review请求或主动邮件，自动通知无法保证。主控保留20%额度。

## R21签收与R22调度（2027-01-02）

所有者报告全部完成。主控远端回读五份交付（5/6），未本机重跑；第六项声学未定位远端。固定产品候选不改、不合并。

| R21任务 | 远端证据与主控裁定 |
|---|---|
| R21-V02-DSH-METERING-B | [独立报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/f9a3d4529b51abda1f6d1cf40206d0d15d85c5c1/docs/testing/R21_V02_DSH_METERING_B_INDEPENDENT_ACCEPTANCE_20270102.md)，#92 `09e6cfe237107fb3f8c681e44cf6bbc5f4367d6e`。B1–B4/I1–I3全部闭合，真实rc.5宿主普通及子代理、资源释放通过。**新增N1/N2阻断**：连续0..13的正常事件仍误报3缺口，diagnostics.lastSequenceGap.streamKey暴露原始chat/子代理ID；snapshot仍安全。只返工这两项，原计量口径、真实账单未证及默认关闭不变。 |
| R21-V06-DSH-TASK-B | [独立报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/12de55b3177006948aa73347617e8e945ad172a2/docs/research/R21-V06-DSH-TASK-B/R21-V06-DSH-TASK-B.md)，#91 `383275ee4f75e8598fd80681150256bd56c39283`。原29/29、新38/38，旧runner 35/42七FAIL均为旧夹具低证据或自相矛盾断言，不为其机械追绿；原44 26/44历史失败不变。新增真实宿主43检查28通过/15失败：W01/02字面量丢失虚报完成、W07跨revision在途副作用丢失、W08路径别名绕过禁读，另11项合法误拒。**FAIL**，从统一结构化契约及证据归属解决，不按措辞堆正则，不启用shadow。 |
| R21-V09-CONTEXT-R4 | [独立报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/db36cde91e97e2620f8f6ca0c0b7c74e85db78b2/docs/research/R21-V09-CONTEXT-R4/R21-V09-CONTEXT-R4.md)，#89 `83bd39f6860bf7b58d59c1fa1a175eb4dd7074b4`。新增14/14、原12/12及相邻39/39、实际rc.5源元数据保真4/4、固定Windows CI 514/514；**限定PASS**，结束本轮返工。升级前历史无元数据steer事件可能仍误入journal，正式切换时需排空/核验旧事件及污染隔离，真实QQ未证。不等于T09放行。 |
| R4-VH08-G3-R6 | [独立报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/1d6df7534a3c39579abc83cc9a09e6e603355baa/docs/testing/R4_VH08_G3_R6_INDEPENDENT_ACCEPTANCE_20270102.md)，#90 `8c88a3fa37af5a4075bd8141db3e2e28c47f45f1`。原独立9/9、新6/6和独立增量6/6、原11/11及27/27；N1限定PASS，结束本轮返工，保留实际停旧进程、fresh prepare/reconcile约束及异常失败边界；不等于T13放行。 |
| R21-V05-OBSERVE-FIT | 所有者报告完成，尚未查到远端新增报告/分支，原R20和R19声学分支HEAD不变；只请原会话提供已完成报告路径/固定SHA并补推，不重复实测。T05保持fail-closed，不添新模型/运行时。 |
| R20-P07-COMBINATION-MAP 勘误 | [勘误](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/24addf13bd79077e8f81de462f68609c346a1b89/docs/research/R20-P07-COMBINATION-MAP/R20-P07-COMBINATION-MAP-ERRATA-01.md)，累计114/138、交集20（12 blob相同、8不同）及#87依赖链已修正。签收，不再重做报告。主控裁定：未来保留完整必要产品修复及依赖语义，去重相同infra、保留#56既有修复，报告/管理文件不机械整包合入，不要求照搬历史138文件；新组合SHA须独立重验。不实际合流。 |
 
R22只派两项产品开发，不补凑无价值任务；独立开发后再另派独立验收。原声学会话仅补交；#88旧报告格式补交为非产品程序性尾项，不阻碍本轮。

| 任务 | 固定输入、范围与结束条件 | 推荐顺序 |
|---|---|---|
| R22-D02-DSH-METERING-C | #92 `09e6cfe237107fb3f8c681e44cf6bbc5f4367d6e`，报告 `f9a3d4529b51abda1f6d1cf40206d0d15d85c5c1`。仅N1/N2：同一可信scope/流/代次原生序列观察须区别事件接收与计量过滤，正常不计量事件推进观察边界但不增加计费/轮数；真实缺失与未证完整性区分，重放/乱序/跨账号/代次/子代理隔离不破坏；所有输出/诊断不含原始标识，只保留安全哈希或省略。复跑gap-privacy、host-native及28项，实际宿主连续事件/真缺口/重放与父子隔离RED→GREEN，固定CI/发行/AST；不重建账本、不切正式口径、不启用shadow。 | DeepSeek 4.1 / GLM5.3-Flash / GLM5.4 |
| R22-H06-DSH-TASK-C | #91 `383275ee4f75e8598fd80681150256bd56c39283`，报告 `12de55b3177006948aa73347617e8e945ad172a2`。高难：优先采用真实DSH Goal/Session/工具证据及现成解析适配，用户明确约束、字面量、资源身份、修订与实际副作用统一契约；非可信语义保持未知/澄清，不将模型计划当用户授权，不能静默降级为无内容写入。四错误完成W01/02/07/08必须消除；跨revision在途调用副作用不可遗漏、路径按Windows真实资源规范化（别名/大小写/链接、未知保守处理）；多目标修订仅撤销受影响证据、合法澄清收敛、失败重试保留副作用证据。W03–16合法任务逐项真实宿主改善，歧义需明确区分，原W15/17及其他正向不退化。原W探针保持并新增对抗/真实host回归，原44及7旧mock失败如实保留，不以新探针替代；不以全unknown规避正常任务，不按词汇追加规则、不新增非必要模型调用、不重做Agent、不改变权限执行链，shadow默认关，不切正式判定。固定CI/发行/AST及报告。 | DeepSeek 4.1 / GLM5.4 / Kimi K2.8-Preview / Qwen4-Max |

统一任务名为会话名；先核最新看板与固定HEAD，不重复派工；独立工作区、一次必要报告提交并回读固定SHA，不重复评论/@/review请求/主动邮件（GitHub自动通知不可保证）。主控保留20%额度。

## 任务卡试行索引

优先复用 C05b 的 PR #35 及其报告作为一张候选验收任务卡：T05/S03–S04，基线 `10500d91d68b29c2de23053006ed30a5e01c387a`，候选见 C05b；任务只验证原读可信绑定、账号/对象/协议 revision、合法与非法观察入口，保留生活节律和授权边界。读 02 §2 T05/前置、§3.1/S03–04/§5，01 对应记忆、行为、安全，04 §1/§2/§6–7，相关代码及 PR 报告。先核对实际被测 SHA 和失败反例；结合 C05a 的撤销重建负例，适用真实 Host/声学场景需具备相应隔离环境及授权。不得自行合并、部署或修改锁定设计。此索引不是任务重新分配，负责人待核验。

## 更新方式

当值主控在每次实质性任务报告后用当前 HEAD 更新相应行与候选链接，同时登记负责人/范围/基线/候选/依赖/证据/下一步；仅当事实变化才更新。原始证据留原 PR 或报告。保留 Git 历史，不在本文件累计长篇日志。迁移后确认当值者及现有会话交接，未确认项保持未知。当前无整体 T 放行。
