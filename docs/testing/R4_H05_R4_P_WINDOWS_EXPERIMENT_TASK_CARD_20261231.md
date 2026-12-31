# Windows 真实声学素材实验任务卡（R4-H05-R4-P 后续，草案）

**待主控/所有者批准，当前不得执行。** 建议任务名 R4-H05-R5-WIN（由主控确定正式编号、负责人、独立验收者和候选分支）。本卡不改变锁定设计、T/S 放行、当前约定逻辑、模型策略或自主生活节律。研究报告：同提交 `R4_H05_R4_P_ACOUSTIC_TECH_SELECTION_20261231.md`。

## A. 版本、边界与授权

- T05 / S03–S04 隔离准备；锁定 XM-20261229-A：01/02/04 原文及管理 v2（从最新批准 main 阅读 AGENTS、开发须知、状态入口/最新 management/status 任务卡，核对报告指纹）。T05 前置 T04，T07 还需 T02/T06；无整体放行。任务卡领用前核对远端基线、负责人、在途动作。
- 只读对照 PR #48 `026778db0df216d6fd82ca0ab00188a61c7b2703`；独立验收报告 `13535a2b03a008d6895877ca14726bbe7dae5d6f`，派生证据 `9f66908b141833ac554461ba7565c80ea527a2b0`。#45 `f1362d746851f9726c258e7598504b3d868f2cfb` 仅作未来 beginEvidence 契约及模拟反例依据，不组合源码，不改其分支；主控届时再核对适用 T05 候选。
- 上一轮证明测试工具已通过，不能再转为 runner 修复任务。允许批准后的实验分支新增独立研究适配器/数据清单验证/盲测评分与资源测试夹具，放在隔离脚本/测试/报告目录，复用原工具纯函数及已验证逻辑。原 `scripts/h05-r3` 和基线 pin/生产源码/正式配置/patch/真实约定库/正式记忆均不修改；不合并、不部署、不改 status、不开真实浏览/账号消息、不上传样本/私密路径。
- 采用 Windows 10/11 x64、Windows PowerShell 5.1、Node v24.22.3 x64/npm 11.19.1 对照；优先同独立实测工作站；不使用 shim、不替换模型/伪造真实推理。若实际版本/硬件不同，记录差异并在同机重做公平对照，不将历史速度与新机速度混比。
- **本卡分段批准项**（全部初始 NOT AUTHORIZED）：P1 仅主人许可的本机真实素材（不上传）和原 pinned Zipformer 资产/既有运行时；P2 CED-Mini 特定合法模型+标签资产白名单（仍同 sherpa 1.13.8，不装新 runtime）；P2b Tiny 仅有明确收益理由另批；P3 多阶段研究仅使用已授权资产；P4 工作站有界 CPU/内存及模拟 proof。若需要新 runtime/专用模型/训练权重/外部样本/真实 B 站读取则另单批准，不在本卡自行执行。未经批准不启动。报告提交只含脱敏派生数据。

## B. 语料准备与盲测协议（先冻结）

### B1. 数据来源与最小存储

录制与采集由主人或获准的知情参与者完成。优先自有合法现场录音（不同环境/设备的风、自然降雨和雨打不同表面、水流/溪流/水滴）、自有现场素材/视频声轨、经同意真实语音、自有或用户已持有且获准用于测试的独立配乐 stem。不得抓取第三方有版权音乐或上传声轨；原始录音留在主控批准的本机专用源目录，读-only，源文件不改，采集不记录私人谈话/可识别身份。可选公有领域或明确许可的自然音频仅另获批准后逐条核对；无许可/来源不清停止纳入。

- 统一导出本地 mono PCM16 16 kHz WAV（原保留），记录源时长/原采样率、裁剪/声道与增益、重采样、clipping、RMS dBFS；多声道可能抵消音乐，保留原始声道并在分窗消融对比左右声道。不能证明覆盖全部相关轨道时，目标区间整体 unknown。候选需要其他采样率时用同源派生、固定算法与参数，整个 clip 同一组。
- 使用既有 `scripts/h05-r3/owner-audio-manifest.example.json` 形状：`schema=h05-r3.owner-audio.v1`、匿名 id、file（仅本地）、SHA256、license、`humanReviewed:true`、split、expectedLabels、isFieldRecording、scenario、可选 musicToBackgroundDb。**这只是 runner 入口格式，不是盲测真值协议。** 另本地保存 group manifest：`blindId, sourceGroupId, assetClass, sourceLineageIds, split, durationMs, intervalStartMs, intervalEndMs, sourceSha256, normalizedSha256, sourceConsent, recordingType, track/channel, transformId, quality`；真值文件与机器输入分离，仅标注员持有 `blindId, classTruth[wind/rain/water/speech/music/other]=present|absent|uncertain, groundTruthSource, musicTimeRanges, mixtureSNRDb or null, loudnessBand, reviewA, reviewB, adjudication, eligibleTarget`。对测试 clip 用没有语义的随机 ID；文件名、目录名、音频标签、注释、标题、视觉线索不可给模型/测试阈值制定者。原始 hash、真人身份及路径只本地留，GitHub 用匿名组与派生计数。
- 确定风/雨/水的真值界限：树林风声、空气湍流与麦克风噪声区分，风扇/空调/车流/白噪/雨样噪声为干扰；雨打叶片/屋顶/地面、流动水/浪/管水/滴水可共存；雷声不是自动雨；人声可与任何环境/音乐共存。环境背景可能只是线索，unknown 不算明确音类阴性。音乐标签包括声轨中的配乐、实际现场播放或哼唱/乐器音乐，是否为配乐或自然源另标注，跟用户约定精确语义分开；边界（如自然拟音乐音调）不确定则 unknown。测试声轨的作用仅为实验真值，不生成生产 verified-acoustic。
- 两位听审者独立听同一目标范围，不可看到任何模型分数；可用可信独立 stem/录制记录核对实际成分。人耳未听到不等于缺失；原始连续录音有出处且两方明确实际没有加入/现场播放音乐才标可核实 absent，否则 uncertain。保留冲突数、判别界限、reviewer agreement，多标签可用每类一致率或 Cohen's kappa（报告不足和不平衡）。已知 stem 混音即使极低音量人耳不确定，ground truth presence=true；试听者评价不覆盖真值。
- 相对混音档：音乐对非音乐 RMS 增益比 dB=20log10(RMSmusic/RMSbackground)，-6/-12/-18/-24/-30/-36。独立且获准的真实 stem 在本机同一整体增益混合，不削波、不做自动 AGC/降噪/响度归一破坏相对强度；记录目标/实测增益、混音算法/seed、基底与 stem lineage、music onset/offset、左右声道。实际无分离 stem 的自然混合仅标 heard/relative loudness 等级，SNR=null。需要场景包括语音+弱音乐、风+弱音乐、雨+弱音乐、水+弱音乐、间歇/两秒内音乐、只在尾段/单声道、音乐与语音在同时段/间隔切换、风雨混、雨水混、环境和机械干扰。受控混音不计作自然原始现场录音；既有合成/SAPI 单独对照，不能代替真实源。

### B2. 分组、样本与冻结

以 sourceLineageId 的连通分量做 group split：任何共享源录音/同一长视频/录制事件/曲目或其变体/同一说话者/高度相似场景和派生窗口、混音 stem 不能跨 calibration 与 test；场地/日/录音设备组合尽量分组避免采集域泄漏。所有混音按原始来源先分后混，禁止同源两段分别进入校准/测试；同一 stem pair 各 SNR 音量条件只算一个独立来源组（每档可各算 1），禁止以线程或窗口扩大 N。若未来要训练专用头，另收训练集，与校准/测试按上述层级 disjoint；本卡不训练。哈希只能找完全相同文件，还须 lineage/人工查派生及近重复。

最低计划（可在主控批准前按真实采集量调整后冻结；短缺只能报告不足，不擅改目标）：

|素材层|calibration/开发 pilot 独立源组|锁定 test 独立源组目标|目的|
|---|---:|---:|---|
|真实原始风/雨/水各类|各≥12，尽量20|各≥30，不同事件/设备/表面|环境类正证据与相互混淆；每类至少一半来自真实现场|
|真实非合成语音、明确合法音乐单独、明确其他声音|各≥12|各≥30|干扰与语音/音乐独立标签；音乐素材只使用已授权源|
|不含可核实目标声音的真实困难负例|≥20|≥60 不同原始组|风扇、键盘、交通、空调、电视/电台语音、自然噪声等；明确没有音乐的样本另标|
|风/雨/水互混、环境+语音、环境/语音+音乐（非受控现场混合）|各混合组≥8|各≥20，包括真实混合及无配乐可能性|真实音轨中的同时多标签/短时/遮蔽；能否有正向留存候选|
|真实 stem 受控混音|≥12 独立背景+音乐 pair，每档|≥60 独立 pair，每档 -6/-12/-18/-24/-30/-36（可在同一 split 内对同 pair 使用各档）|分档音乐 veto 灵敏度；每档 60 pair，组合至少环境（风/雨/水分别）和语音背景，背景/音乐 pair 不能跨 split；重复音量非独立|
|未知/质量拒绝|≥12|≥30+固定格式失败夹具|遮蔽/含混、空/静音/超低/裁剪/短串/缺谱、错误速率、缺轨、不可读、分窗不全|
|目标候选安全子集（有可核实风/雨且确认有音乐，含弱音、短音；无配乐正例另分层）|源组以上项目内标明|音乐阳性至少60独立组合、无配乐可核实正例至少30独立组|专门评估错误接收约定及 abstention；不重复计入总体 N|

真实混合/自然样本若收集困难可先启动 pilot（仅 calibration）以 8–12 独立来源筛明显不合格模型，但不能低成本 pilot 宣告已验证真实能力。最终集保持未开启直至所有模型设置/候选/聚合门槛冻结；若只有少量主人录音可先得观察数据并标 INSUFFICIENT，把现场/混音/合成分别报告，不换成合成填位。测试集挑选优胜者后，所选方案要在另一批独立 confirm set 重验才可进入生产设计审批；本卡不作生产批准。以日期和数据/规则/模型/代码 hash 写 freeze manifest，标注者与执行者责任分离，独立验收者核对。

### B3. 预注册判定规则（提交主控批准，不改锁定 02）

1. A0 Zipformer 使用原阈值 (`wind=null,rain=null,water=.12311965,speech=.91589057,music=.35380375,other=.0047237`) 与原标签映射，作为绝对对照。保持 null。A1 如果用新校准集诊断域偏移，仍明确保持原阈值的主结果；任何新映射/聚合规则作为独立预注册候选，不以降低 A0 music 阈值当修复。新模型标度不同，专门校准不等于降低旧阈值。
2. 每个候选固定其 own label MID/index/名称，必须完整返回实际 classCount（CED 预期527，先读模型标签而不是盲抄）。禁止只 top5、填 0、把 unknown 当 absence；缺失标签或非法概率整行 unknown。设置可观察正证据门槛与灰区、全/部分覆盖、拒绝规则；在 calibration 按预先选定的 precision floor≥.90 兼顾 recall（至少匹配原探索门槛，无法达标则无门槛而不是下调），先锁窗口/聚合/异常规则。任何单条未达到正阈值的音乐结果只标未确认。不得事后挑阈值、挑 SNR、挑误差指标。
3. 比较全10s、固定5s hop2.5s、固定2s hop1s（最后补实际窗口，不能伪造内容；模型不接受则标失败）。在同一源 audio group 上比较各窗口；校准才决定聚合（例如候选正证据至少相邻有支持，音乐 veto 可在足够可靠的短窗触发，必须测间歇性音乐）。若片段超预算只分析实际读取的区间，整目标音轨 no-music 一律 null。对整个区间记录有效覆盖比例、时间戳/时长与失败位置。
4. 预设研究筛选门槛：风/雨/水各 precision≥.90、recall≥.80（unknown 阳性计未检出），音乐 presence/veto 在 -6、-12、-18、-24 dB 各 recall≥.90、precision≥.90（另报告 -30/-36，低层检不出绝不变 absence）；同时报告纯音乐/语音+音乐/真实混合的单项指标，风雨和语音共存不掩盖音乐。混合场景所需全部正标签共同召回≥.75。以上是推进研究的门槛，不是锁定验收标准、不是对未检出音乐的许可。若支持数不足、置信区间太宽则只能 provisional，尤其 30/60 样本无法给极小错误率保证。
5. 明确三态 confusion（present/unknown/independently-established-negative if any），按真实已标定正/负计算 TP/FP、precision、recall/FN（unknown 阳性计 FN）、coverage（可声学确认的比例、总体/每类 unknown 率及原因）、AP/PR-AUC、阈值前分数分布、Brier/ECE 仅有校准语义时谨慎报告并列支持数；列 mixed exact-label recall 与分层误检，95% Wilson/Clopper-Pearson 或按原始组做 bootstrap（不是独立窗口），zero unsafe 也需给上界。无预测正 precision 未定义，不写 100%。对严格约定，额外输出错误接收有音乐/未知/未完整覆盖候选数、正确保留可独立确认的候选数及 abstention，零错误但全部 abstain 不能被写成具备无音乐能力。
6. 即使 veto 高召回，`musicPresent=false` 无有效生产依据，现阶段模型试验输出仍仅 true/null，不作“没有音乐”。任何现场机器输出 false 或错误生成 live 证据直接 FAIL 并停止对应实验。对含“无音乐”的约定，模拟 `false` 只来自测试夹具显式 oracle、标 simulationOnly 并与真实数据隔离，不能拿它算模型无音乐准确率。对音频真实真值标注的 absent，仍仅用于离线统计 precision，不可伪装生产证据。

## C. 执行步骤、Windows 命令与证据

### P1｜原运行时/原模型在授权真实素材上对照

在所有者明确批准的独立工作目录、固定 #48 commit 的新实验分支，禁止改变原候选/覆盖其他工作区。下面命令是未来实施者执行的参考，**本轮未运行**。先准备好已存在/获准的 #48 checkout 和源文件，工作区最末目录名必须为 `xiaoman-h05-r3`；源 audio manifest 与来源文件放在 workdir 之外。使用 Windows PowerShell 原生命令；如果权限、网络、运行时安装或系统配置存在阻塞，报告，不改系统代理/策略或自行提权。

~~~powershell
# In isolated repository; do not execute before P1 approval.
git rev-parse HEAD
git status --porcelain
node --version
npm --version
node -p "process.platform + ' ' + process.arch"
# Verify HEAD is exactly 026778db0df216d6fd82ca0ab00188a61c7b2703.
# Choose a new dedicated directory. Replace placeholders with approved local paths.
$WorkDir = Join-Path $env:TEMP 'xiaoman-h05-r5-<unique-run>\xiaoman-h05-r3'
$CalManifest = '<approved-local-path>\calibration.owner-audio-manifest.json'
Get-FileHash -LiteralPath $CalManifest -Algorithm SHA256
# Optional approved first preparation; this existing script RE-DOWNLOADS existing
# pinned Zipformer assets, installs exact isolated sherpa runtime and generates
# old synthetic controls. It clears its OWN four child directories.
# Do NOT use on existing evidence directories; no TEST label rows here.
powershell.exe -NoProfile -File .\scripts\h05-r3\run-local.ps1 -WorkDir $WorkDir -OwnerAudioManifest $CalManifest
if ($LASTEXITCODE -ne 0) { throw 'P1 setup/calibration smoke failed; stop, preserve partial' }
~~~

原 runner 的 owner-manifest 导入会校验 WAV hash 与 humanReviewed、两个 split、标签白名单、16k；它读取 test expectedLabels 并汇总 synthetic/real，不能作为唯一盲测入口。上面 smoke 仅用于已标定 calibration 行及旧 synthetic controls、隔离环境准备。不要把合并 summary 的自动阈值当真正的现实校准阈值，也不要求重复 442/442 或老长稳；若已准备好相同 pinned runtime/assets 且 hash/integrity 全部匹配，复用，不强制 rerun 下载。若仅授本机无网络许可，已有资产缺失则 BLOCKED。不得把真实私有路径、原始文件/manifest 放入 Git。

**必要的独立实验执行入口（后续授权后实现，不存在的命令不能冒称已可运行）**：以原 runner 导出的 `requireRuntime`、`buildLabelIndex`、`validateCompleteEvents`、`computeOne`、输入/质量检查、RTF/RSS 单位、worker supervisor & lifecycle 为基础，写仅供实验的 score-only wrapper。输入为无真值的盲测输入清单，pinned model descriptor（版本、hash、labels、config）、mode=calibration 或 blind-score、窗口/worker 限额；输出匿名 ID、每窗完整分数及耗时、质量/失败、coverage。必须与 A0 原 scoreGroups/computeOne 对照、同一个合法 clip 的完整 raw scores 对齐；原基准脚本不改。若不开发 wrapper，则由另一角色冻结并控制评分输入、盲测脚本仅可访问匿名音频，原 runner 输出分数后独立加入测试真值；不可把真值提前给模型调参者。新 wrapper 须实测真实 original model，无 shim，负例复用已验证逻辑而不是另写一套 gate。最终提交 wrapper 的实际命令、版本、日志及数值，未实现标 NOT RUN。

固定预注册分数规则与研究预算；在 blind set 完成后保存分数/coverage manifest hash，确保评估期间不改模型配置。由独立标注者/验收者解盲、按 group 分层计算指标。不得在获得 blind result 后更新阈值并继续报告同一 test 为独立；需新冻结测试集。先做 calibration pilot 的快速筛查，候选明显无分辨力（如 PR 在 precision≥.9 下无正预测/音乐召回远低门槛）则保留失败报告、停止该候选的额外长跑。

### P2｜CED 同 runtime（审批和许可 gate）

在 P1 阶段完成且主控批准后才允许获取指定 CED-Mini 转换资产。先提供资产审批清单：模型 repo、**完整 revision**、model int8 SHA-256、label CSV SHA-256、字节、权重授权与确切原始 checkpoint/转换出处证明、作者/NOTICE、下载域名，核查 2024-04-19 release 不误用其他变体。网页元数据参考报告 P3–P5，Mini model 文件 SHA256 `ff29f39f9fbe637f72535160e9d006d61d872fdab0fce838672265b9b38cf946`，未实测，不是下载许可；k2-fsa 转换 card 许可元数据缺失，需补权重授权链，不能接受仅运行时 Apache。未解决则 P2 BLOCKED，不默默切其他模型。只下载获准模型和标签文本/许可，不下载示例 WAV/整包音频，不引入 trust_remote_code。

- 在独立候选 adapter 加严格的 model manifest 与 label hash 校验（旧 Zipformer pin 仍严格不变）；同 1.13.8 官方 Node 示例 CED 构造的区别只有 model.ced 指定模型路径而非 model.zipformer，其他计算路线复用，检查完整 classCount，强制 CPU 1 thread 后测 2/4。若 candidate graph API 或变长输入不支持，记录不兼容，禁止 shim/绕校验。
- 复用 **完全相同** 原始 PCM 源/已冻结 group split 和评分协议，候选新阈值仅 calibration 决定。比较每类 AP、precision/recall、负例、混合、每个音乐响度指标、端到端负载。保持 A0 作为固定对照。先 Mini；Tiny 只能在许可另批且 Mini 成本失败或比较说明有意义时运行，必须不降任务目标。若权重无法合法或支持不足，下一次主控决定是否选明确许可作者 ONNX/ORT 或 EfficientAT，不能当成同 runtime 自动允许。
- P3 如主控批准只用既获准模型测多窗/multi-stage 音乐正向 veto（包括同模型不同窗口与两种模型互补），校准预注册；未检出仍 null，独立音乐模型若需引入另任务。高召回/低虚警同时满足才保留新增阶段；如果没有明确增益或成本过大，则不增加阶段，保留单阶段正向识别、严格拒绝未知。

### P4｜运行时负载、隔离与失败（只有前面有价值的候选才进入）

先在实际工作站设固定资源预算：单子进程、1 推理 thread、1 等待请求、至多32次实际 native 调用、累计输入≤320s且60s TTL（三者先到者；短窗同样计一次）、5s/window hard timeout、60s/机会、最多处理60s完整输入（超长只输出 partial/unknown）；512MiB RSS 软限、768MiB committed 进程树硬限目标、父 RSS 净增长≤64MiB，至少2GiB空闲内存才启动声学实验；冷启 p95≤3s、10s warm p95≤.5s/RTF≤.05，端到端 p50/p95/吞吐/CPU/峰值 RSS 分项。以上研究值与宿主交互预算由主控批准后固定；已有 2000-call 复验不重复声称通过这些更严预算。低限触发算保护/能力不可用，不算识别通过。

先运行 6×2 进程生命周期确认新候选，再对照 1/2/4 threads 同源10s；正式 stress 分两种模式：
- 诊断模式（另批受控资源与固定上限）：无间隔、3500ms及确定的实际负载间隔，连续最多2000调用或2h，复用既有末500/末25%窗口平台规则，严格区分 time cap/iteration cap/资源 stop。对已经独立通过的原基线**不必重复**2000与2h；若比较必须同机且有授权，旧数据已满足直接引用，避免消耗。必要时在不同候选的同样有界负载下采样，达到软限即停，不能为了达到2000提高限额。隔离对照可有 128MiB RSS guard 或1s watchdog 故障注入、但不用于模型评价。
- 推荐生命周期模式：每 worker 32 实际调用/累计输入320s/60s TTL 任一到限即退出，至少 30 轮及2h 混合节奏（两条件分别报告；必要时缩短为 pilot 明示），模拟短窗口与全长输入的等价上限；验证无 orphan、所有 job child 退出，父 RSS/Private Bytes 增量、maxRSS、系统提交、heap/external、抖动、冷启、CPU、host模拟响应延迟。父进程独立 watchdog 监控运行中的 native blocking；Worker 退出需检查确为该进程 generation，避免只凭 PID 判断而忽略复用。 如 Windows OS Job Object 通过既有许可手段可用，绑定 process tree/内存 commit cap/kill-on-close并验证；若无法建立 OS cap，标该硬资源门未证、不要伪造通过，限制为有界本地实验并暂停未来生产候选。

原版 Zipformer（已准备 WorkDir）现有实测入口可复用如下；它们是现有工具命令示例而不是 P4 必须重复旧实测：
~~~powershell
powershell.exe -NoProfile -File .\scripts\h05-r3\run-lifecycle.ps1 -WorkDir $WorkDir -Cycles 6 -InferencesPerWorker 2 -Threads 1 -MaxParentGrowthMb 64
# Diagnostic only if explicitly approved. Fixed resource bound can stop earlier.
powershell.exe -NoProfile -File .\scripts\h05-r3\run-stability.ps1 -WorkDir $WorkDir -Iterations 2000 -MaxHours 2 -Threads 1 -IntervalMs 0 -MaxRssMb 512
powershell.exe -NoProfile -File .\scripts\h05-r3\run-stability.ps1 -WorkDir $WorkDir -Iterations 0 -MaxHours 2 -Threads 1 -IntervalMs 3500 -MaxRssMb 512
~~~
CED/其它已批准模型复用测试入口的逻辑但须改用独立 model descriptor/adapter，以上现有命令的内部模型是固定 Zipformer，不能通过文件替换使它“测 CED”。已有样本逐次 JSONL、退出原因、partial、hard timeout 和 lifecycle 验证保留，不重写成功路径；新增只记录候选与实际资源预算。

故障表：空/非法/不完整、同一个请求 ID 双结果/未知 ID、输出篡改、不可信 model ID、父进程关闭或冷启失败、超时、OOM、取消（compute 同步）、任务队列满、账号/约定变更、读取途中失败、弱音与未知混合、音频不全或复查失败 -> 不会生效任何伪声学证据；相关结果 unknown、无私有信息、无自动重试、父进程不阻塞其他用例，退出回收。故障发生后证据保留和资源收回均需独立观察；任何泄漏/残留先停，再定位，不能用模型口头“停止”作为回收证据。

## D. 时间、revision 绑定模拟用例（不接入真实生产）

只复用 #45 的合成契约或新建完全隔离 fixture；真实语料得分仍 research-only，不调用生产 ledger/retention/sender，真实 Host/B站/QQ 均 NOT RUN。证明未来可信生产者能把本次实际验证发生时间绑定 read-start/beginEvidence/run token、有效 revision、账号/transport generation、同一媒体 cid/轨/区间/哈希、固定模型/校准政策、覆盖与完整分数，不能凭 worker 时间戳、title、模型自述或事后补票。父时钟对实际开始/完成进行测量，严格 `begin < generation`（真实完整数据及计算开始与完成）且 observedAt>startedAt、<=now；同毫秒不可证明/clock rollback 不用 +1 修补，失败 unknown。只使用 synthetic receipt 构造的模拟结构，fixture 与真实录音严格隔离；future integration 另领任务。

|编号|模拟顺序|预期|
|---|---|---|
|B01|read rev1，beginEvidence，确实新生成，seal→finish→record|同 scope/rev/原对象/原 proof 仅一次接受（合成）|
|B02|正常 read rev1，取票前同 agreementId 改 rev2，新 revision 生效后开始真实生成的模拟进度|rev2 可匹配，旧观察不参与|
|B03|票据 rev1；开始计算后改 rev2，再返回|拒绝 stale；不能补票/事后绑定|
|B04|rev1 evidence 封存后改 rev2、撤回/重建新 agreementId|拒绝，不复活旧 observation|
|B05|账户、所有者、transport/policy/generation A→B→A，或读租约/连接解绑、热重载/重启|旧回调/旧 IPC/旧 receipt 均拒绝|
|B06|旧 evidence/缓存只更新时间戳、推测声轨、无票、外部伪造 nonce、先计算后取票|拒绝；证实父生产者真实运行起止链，而非仅验证字段格式|
|B07|同毫秒生成无法证明严格先后、墙钟回拨/未来、错误媒体预览/轨道/cid、窗口缺损、hash/模型/标签变化|reject/unknown，不赋 false|
|B08|复制 evidence 对象/改内容、重复 seal/finish/record、错 request ID、错 proof 或账号|不能复用票据，最多一次合成留存|
|B09|音乐 unknown/positive, 风雨明确；只有标题/无音轨；静默期及已匹配|无配乐条件不留存 unknown/true；明确合成 oracle 假定 false 时才能走留而不发夹具，不真实发|
|B10|发前改约、撤回或删记忆、当前对象/证据范围失效|旧候选不发，不依靠记忆复活；无普通群权限变化|

如发现锁定要求与当前合成接口不一致（例如可信生产者需要特别的 timestamp/覆盖字段），停止相关设计变动，向主控给证据、最小选项，不能把研究任务升级为架构改写。

## E. 交付清单、早停与交接

- 开工/证据：任务实际 HEAD、tree、基线与设计 SHA、Windows build/arch/CPU/GPU/RAM/Node/npm/lock integrity，模型 descriptor+license/labels/hash、执行命令、退出码；报告所有固定版本及实际环境。审批记录对应具体阶段，原候选未动。
- 数据：先冻结的 hash/匿名 group count、各类 split/自然/真实混合/自有 stem/合成分开、真值一致率与不确定分层、数据不足/质量拒绝比例、盲测评分运行 hash、型号与阈值/窗口/资源配置 hash；真实音频、源/数据路径、可识别语音、原始采集 manifest/视频或身份不得提交。报告只给聚合匿名派生数据，独立复算可在本机受控目录读取；外发前脱敏检查。
- 性能：每方案 raw score 聚合指标、每类/每 SNR 数据支持、错误例分层及置信区间、含音但被错误接收/拒绝未知比例、冷启动/解码/计算/队列/p50/p95/RTF/峰值/资源/平台曲线及回收、失败原因与日志。原基线模型有 20/20 弱音乐漏检与连续内存增长，不把工具 PASS 变模型 PASS。报告 "功能声学 positive 可否推进" 与 "no-music 否定与生产可用性" 分开；就算候选进步也不能生产接入。
- 若真实录音缺失、授权链不完整、盲法泄漏、源跨 split、候选权重/标签完整性无法核验、positive 科学门槛未达/资源超限/真正的失败关闭不合格、隐私泄露、任何试验产生 live/正式留存或错误 revision/时序等，STOP/BLOCKED/FAIL 对应阶段，保留最小脱敏证据；不修老工具、不隐瞒负例、不降低阈值、不延长无效试验。其他无依赖准备可继续。
- **结束状态**：每阶段 PASS/FAIL/BLOCKED/未执行/证据不足具体到被测 SHA、模型 hash、对应场景与结果。例：P1 音频数据有效、A0 原门槛能力不足，P2 许可待核 BLOCKED，P3/P4 未执行，S03–04 仍待真实生产者；不宣告 T05/T07 完成。交接注明在途进程已终止、原始源文件不变、未提交改动、回退点（移除仅研究候选/停止进程，返回 #48 原测试工具，不切生产），报告/证据放独立研究分支，更新任务记录/PR 评论并告知主控；仅主控更新 management/status。独立验收者另开会话、固定候选和盲测证据核验，须有真实设备/数据权限才能声称实测。
