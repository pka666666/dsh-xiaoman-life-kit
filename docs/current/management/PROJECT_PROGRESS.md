# 小满全局动态状态

> 管理 v2 已由所有者批准，PR #36 已合并 main（`6b0334f1da00e45d6a168dfe432693d242286093`），2026-12-30 起为统一状态入口。迁移核对：远端 C01/C02/C03/C04/C05a/C05b/C06/C07/C08 候选 HEAD 与初始看板一致；实际负责人、未提交/在途工作、新证据仍需主控逐一签收确认，未确认的范围不重复派工或放行。管理文档以获批 main 为准；本分支只维护本看板，不作为代码基线，不向产品分支合并。
>
> 主控：所有者已指定本验收与任务调度会话为主控（2026-12-30）；高难开发由另一会话负责，中低难开发及独立验收分别委派。此处登记首轮调度，执行者及在途工作仍逐项签收，不假定其他工作区已停止。产品锁定批次 XM-20261229-A。初始迁移 main 核对点 `50283c10d6a141fcd00b5c50dd441fc5e8f8ebd3`，集成代码候选 `c09587029e49a6ba87ed43ce483984eca30e0e14`，两者均不等于放行版本。未签收的执行范围不得重复派工，不断言整项完成。

## 任务总览

依据锁定 02 §2、§3、§5 和 04 结构标准。前置栏照录任务依赖（同时遵守阶段放行）。迁移仅索引已查到的分支/报告；当前未见任何整项 T 的完整放行证据，历史或未复验结果不变为 PASS。**各子候选独立，不能横向合并证据。**

| T | 前置 | 整体状态 | 已见候选与当前缺口/下一步 |
|---|---|---|---|
| T01 | 审查批准及执行授权 | 部分完成 | C01、C01b；A01 限定复验通过，尚需统一架构/实际候选场景映射、状态所有权和门禁边界；不能只按模块分类数放行 |
| T02 | T01 | 部分完成 | C02；Windows CI 已通过；V02独立验收退回，保留已验证增量并修复错误回显、用量不一致、缺身份重复及未知版本口径；联合版和真实账单/样本未证 |
| T03 | T01 | 部分完成 | C03；受控真实宿主权限矩阵有实施者 11/11 记录，真实渠道及对应整体/组合边界待核 |
| T04 | T03 | 部分完成 | C04；真实宿主注册及实施者 QQ accept 落账记录，热重载、撤回、改口、跨重启及完整联动待证 |
| T05 | T04 | 部分完成 | C05a/C05b固定候选均有限离线验收通过，可仅在新隔离分支逐段组合、复验；真实声学生产者尚无可靠方案，实测弱音乐漏检20/20、自然素材0；真实浏览及自然接话未证，不放行 |
| T06 | T03 | 部分完成 / 局部阻塞 | C06/C06c；H06-R2 发行链已修复、Windows CI及隔离Host专项有实施者成功证据；独立验收待办，E01–E08/真实QQ/模型未证 |
| T07 | T02、T05、T06 | 部分完成 / 放行阻塞 | C07、C05a、C05b；联合准备、A02 合流候选与 CI 不等于 S01–S06 完整联合验证；等前置与 A01/A03 等证据 |
| T08 | T07 | 部分完成（仅准备） | C06b独立验收退回（误删、锁清理、隐私门禁、公开恢复入口）；C08 A04 限定接受，G3提案退回；未放行 |
| T09 | T07 | 部分完成（仅准备） | C08；群聊 20 轮/第21轮、引用、场景切换真实提示词和交互待证 |
| T10 | T08、T09 | 部分完成（仅准备） | C08；跨天兴趣、回忆、拒收与跨端去重缺真实证据，不预先削减自主活动 |
| T11 | T07 | 部分完成（仅准备） | C06；复杂任务与 Skill 前置夹具，不是完整 S12/S13 |
| T12 | T08、T09 | 部分完成（仅准备） | C08 T12-A 提案离线接受、待落地与复验；T12-B提案退回，跨会话拒绝闭环仍RED |
| T13 | T10、T11、T12 | 部分完成（仅准备） | C01b、C07、C08；冷回退与普通恢复覆盖有差异，备份偶发、热重载与配置治理待证 |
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
| C06c | [#37 H06部分执行回执](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/37) `2b5b2b52367c17ebcb15b478d497f3ae26cb755d`，基线C06，旧候选 `4a36595ab328eb689e12119139cd89c105caef33` | [H06-R2实施者交付](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/37#issuecomment-8223218893)仅补正式final-sync两段；[常规Windows CI success](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52764618346)（386/386、90文件发行一致、AST通过）；[专项隔离Host success](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52764612078)报告6场景/9定向通过。待R4-VH06固定HEAD独立验收；未关闭真实QQ/模型、E01–E08或整项T06。 |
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
| R4-H07 | C05a PR #34 `bf3fa64e68220dcd629c0b763d96f3dd6f05435b` + C05b PR #35 `95a391128a93027a5d4c8ba380340651ddecf0f3`，共同基线 `10500d91d68b29c2de23053006ed30a5e01c387a` | 主控允许仅C05a+C05b隔离组合实施，待高难会话签收（H08-B如在途先完成/交接）。逐hunk，单一port入口，#34 runtime/ledger及observedAt语义与#35原读绑定均保留；复核改约、撤销重建、读中及结算前revision/代次、A→B→A旧观察，若锁定规范不明确停报不得自行选语义。重生成两层Life补丁、Windows CI/AST/固定上游重放、独立复验。不得纳入C01/C02/C06b/C08/H05未批准增量或接生产，不放行T07。 |

V02/V06/V35 与 D08/H06 可并行；H06/H05/H07 同一高难会话按序处理；所有者允许等待中低难任务期间开展 H05 独立原型，H06 在途收尾先核对。H07 已允许仅C05a+C05b隔离组合实施，其余输入仍待验收及主控确认。原01-R2/07-R2 已验收子范围不重复派工；通过只对固定 SHA。D04/D07、E01–E08、真实渠道及真实成本缺口仍保留。主控复核证据及决策，至少保留20%额度。所有状态待签收和实际回报，不据计划提升 T 状态。

## 调度批次 R5（2026-12-30，待所有者转发与执行者签收）

各任务独立工作区、固定基线；不等于已启动。主控独占状态写入，保留至少20%额度。开发候选均另行独立验收；不要修改他人工作区或合并已有集成/main。仅限隔离子范围准备，不跨T07放行。

| 任务卡 | 对象 / 固定候选 | 角色、范围与完成条件 |
|---|---|---|
| R4-D02 | PR #32 `2b6a1e2629e01cd1bb6526c5f731065ba949ea44` | 中难开发；V02 BUG-1/2/3、D4，解析错误脱敏、核对provider total/cache口径、缺身份重复不报确定差值、未知schema显式处理，保留真实旧格式/原4修复；5反例RED→GREEN、全门禁。限定脚本/测试，独立新候选。 |
| R4-D06-R2 | C06b `3b5b6b55d97a9341cb021d7d66b38d3c030a3f69`；[V06](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/141ee9b4ad732aa39f2906a8c5cd776f38ca99e5/docs/current/testing/R4_V06_INDEPENDENT_ACCEPTANCE_20261230.md) | 中高难开发；普通与冷回退同文异ID保护，老格式墓碑、锁创建/token失败/继任锁、隐私扫描与verify-recovery await；F7公开facade纳入同一恢复语义（若需改跨层所有权须停报），与C08 A04交叠仅在独立分支，组合单独复验。用PR40探针、WindowsCI、发行重放；旧偶发根因未证不得关闭。 |
| R4-D08-A | C08 `cc63507703268756d1e9bd59f92fba08698e53ba`；[V08](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/fe3472f7a6edf6239a8e490d679abf0e73308330/docs/testing/R4_V08_INDEPENDENT_ACCEPTANCE_20261230.md) §4 | 中难开发；仅落地T12-A撤权提案（OneBot私密context），保留A04及其他未采纳提案/RED；确认真实policy更新/重载契约、重生成正式OneBot补丁；授权/撤权/恢复、其他管理员、群聊、空/未定义列表及门禁。与H06 bridge冲突留给唯一组合人，不跨分支合流。 |
| R4-VH06 | PR #37 `2b5b2b52367c17ebcb15b478d497f3ae26cb755d`，C06 `84f78480b7163d023b0026421b729e56a870d2c1` | 独立高能力验收者（非H06实施者）；核对常规Windows CI tree/pinned重放/AST、专项真实隔离Host artifact；部分/取消/未知/通知恢复不重派、完整回执、权限与session负例，独立新反例及基线对照；明确真实QQ/模型/E01–E08未验。只读候选。 |
| R4-H08-B | C08 `cc63507703268756d1e9bd59f92fba08698e53ba`；[V08](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/fe3472f7a6edf6239a8e490d679abf0e73308330/docs/testing/R4_V08_INDEPENDENT_ACCEPTANCE_20261230.md) §5 | 高难开发会话；仅T12-B切号/代次覆盖，写操作/工具链、considerSilence、异步probe后及每次实际发送前/多气泡的调用绑定；不跨账号执行，不盲重试不虚报已成功。保留合法路径与原权限，独立候选同步Life发行补丁和负例/门禁。不碰T12-A/G3或H05/H07入口。 |

后续（不派工）：G3需高难实施前确定稳定依据身份及读取失败/已发送不可撤销语义，跨渠道账本所有权单独设计审查；保留G-REJECT-FEEDBACK/G-CROSS-CHANNEL/T12-REJECT RED，不能把展示文本当身份或拒收等同删除记忆。R4-V35与R4-H05-R3-WIN均已返回正式报告，不重复派发。H07仅允许C05a+C05b隔离组合，其他输入仍待确认。R4-H08-B与H07同一高难开发会话按序执行。R4-D02、D06-R2、D08-A各自分支，VH06只读被测候选可并行。

## R5追加调度（2026-12-30，待签收）

| 任务卡 | 对象 / 固定候选 | 角色与完成条件 |
|---|---|---|
| R4-VH05-R3 | PR #39 `f9a239b717c1022727f251c9f3886dd7ffbff3c1`；证据 `e81c7f924f7cfdc65bf8ee1dce75d3cf777d680f`、[报告](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/e81c7f924f7cfdc65bf8ee1dce75d3cf777d680f/docs/testing/H05_R3_ZIPFORMER_WINDOWS_LOCAL_RESULTS_20261230.md) | 独立验收者非原实施/实测者；核对原始raw JSON/CSV、两轮重跑、npm失败与shim、模型/标签/运行时完整性、校准与测试去重、top-5截断、weak music 20/20、崩溃/取消及单位。重算RTF（ms→s）、CPU间隔占用与maxRSS，区分实际复跑与静态复核；不得用合成数据认定自然泛化/生产可用。输出证据可信度、runner缺陷、生产接入建议及下一选型测试条件。不修改候选。 |
| R4-D05-R4 | PR #39 `f9a239b717c1022727f251c9f3886dd7ffbff3c1`，参考实测证据 `e81c7f924f7cfdc65bf8ee1dce75d3cf777d680f` | 中难开发；仅修隔离脚本：根lock与固定integrity校验、实际标签hash pin、RTF单位/maxRSS、limits/SAPI duration、top-K截断字段及无分数不等同无音乐、空/非有限/极短输入前置拒绝与独立进程取消。保留原失败证据；不调整阈值制造通过，Windows无shim复跑、固定新HEAD。VH05可独立在旧HEAD做证据复核；不新增模型/运行时/生产接入。 |

R4-H07仅C05a+C05b隔离组合，独立于声学验证而可先做；实际留存正路径仍阻塞。Zipformer-small不批准作为 verified-acoustic 生产者；自然素材、完整分数可取性与替代方案评估等候独立报告和主控决策。禁止用低音乐分数直接声称无配乐；不得为节约成本损失真实体验或改生活节律。

## 任务卡试行索引

优先复用 C05b 的 PR #35 及其报告作为一张候选验收任务卡：T05/S03–S04，基线 `10500d91d68b29c2de23053006ed30a5e01c387a`，候选见 C05b；任务只验证原读可信绑定、账号/对象/协议 revision、合法与非法观察入口，保留生活节律和授权边界。读 02 §2 T05/前置、§3.1/S03–04/§5，01 对应记忆、行为、安全，04 §1/§2/§6–7，相关代码及 PR 报告。先核对实际被测 SHA 和失败反例；结合 C05a 的撤销重建负例，适用真实 Host/声学场景需具备相应隔离环境及授权。不得自行合并、部署或修改锁定设计。此索引不是任务重新分配，负责人待核验。

## 更新方式

当值主控在每次实质性任务报告后用当前 HEAD 更新相应行与候选链接，同时登记负责人/范围/基线/候选/依赖/证据/下一步；仅当事实变化才更新。原始证据留原 PR 或报告。保留 Git 历史，不在本文件累计长篇日志。迁移后确认当值者及现有会话交接，未确认项保持未知。当前无整体 T 放行。
