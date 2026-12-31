# R4-H05-R4-P｜可信声学观察替代技术选型与实验设计（2026-12-31）

**状态：调查与实验方案交付，待主控审查。没有运行新模型、没有新实机结果、没有生产证据。**  
所属 T05 / S03–S04；T04 前置与 T07 门禁均保持原状态。职责只及声学证据生产者研究，不重做已独立通过的测试工具，不改变自主生活节律、人格、模型智力、记忆、分享或搜索策略。

## 1. 固定依据与核查范围

- 受测研究基线：[PR #48](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/48)，HEAD `026778db0df216d6fd82ca0ab00188a61c7b2703`（远端元数据核对一致）；原工具与数据保留。
- 最新独立验收：[R4-V05-R4-R2 评论](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/48#issuecomment-8243629256)，[报告固定提交](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/13535a2b03a008d6895877ca14726bbe7dae5d6f/docs/testing/R4_V05_R4_R2_INDEPENDENT_ACCEPTANCE_20261231.md)，[派生证据目录](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/9f66908b141833ac554461ba7565c80ea527a2b0/docs/testing/evidence/r4-v05-r4-r2-acceptance-20261231)。已读取独立评论、分类指标 CSV、独立复算 JSON、两项稳定性 JSON、生命周期 JSON 和 2h launcher；另读取 #48 固定版本脚本、说明、weak-music.csv。没有原始音频或逐类原始完整运行日志供本会话复跑；因此本报告是证据复核，不冒充新的独立实测。
- 现行管理 v2：main `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51`，AGENTS、开发须知、状态入口；状态分支 `75b44d062392c8fc4b004bd2e9a5dffd926169aa` R8 调度明确授权 R4-H05-R4-P。未修改状态分支。
- 锁定设计 XM-20261229-A：01 blob `8b87958f6ece32057a82e15c7af890ee0e6745ad`（§1、§4–8、§10）；02 blob `75aaffc5c27c726ce166f43613b59173701d7937`（§1.1、§2 T04/T05/T07、§3.1、S03/S04、§5）；04 blob `bc4e08132316cb94053024abafadac53a4d5a9fa`（§1–2、§3–4、§6–7）及安全规范（§1–3、§5–8）。01/02 指纹与锁定记录一致。本文不修订任何锁定标准。无关桌面文件执行器、T06 清单实现及其他模块不纳入选型。
- 未来接线参考（不是本研究代码基线）：[PR #45](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/45) 固定 `f1362d746851f9726c258e7598504b3d868f2cfb`，已读 `life-passive-observation-source.mjs`、`life-passive-agreement-runtime.mjs`、`life-passive-observation-ledger.mjs`、`life-passive-agreement-evidence.mjs` 及任务说明。#53 隔离组合在本任务领卡时待独立验收，不视为已批准生产版本。主控未来再选实际接线 SHA。

证据标记：**[M]**＝上述固定 Windows 实测（他人独立验收，本会话复核报告/派生证据）；**[P]**＝公开官方资料/论文/模型卡或固定源码；**[H]**＝待测试假设/本报告建议；**[U]**＝未验证或尚未得到足够许可证/版本证明。所有后续数值门槛都是研究筛选预算，须主控批准，不是改写锁定验收标准。

## 2. 已有证据究竟说明了什么

### 2.1 声学识别和数据

[M] 固定模型 Zipformer-small int8：27,038,066 B（25.79 MiB）；模型 repository revision `c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95`，SHA-256 `69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c`；标签 SHA-256 `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429`。Node 24.22.3、sherpa-onnx-node 与 win-x64 均 1.13.8，Windows 11 x64、i5-14600KF、20 逻辑核、31.8 GiB。训练数据为 AudioSet [P1]。

127 行：校准 39、测试 87、support 1；378 个实际推理组（126×3 线程）；199,206 原始分数，所有可计算组 527 标签完整，独立复算无错配。6 个测试行质量拒绝，排名/校准指标的支持数为 81；下表 TP/FP/FN/TN 按报告的全部 87 行及其评估约定（未预测为正的样本在原指标中算未检出，不表示明确为负）。1/2/4 线程分类决定一致。

|类别|固定探索阈值|TP/FP/FN/TN|Precision / Recall|AP|判断|
|---|---:|---|---|---:|---|
|wind|null|0/0/21/66|无正预测 / 0|0.240733|校准无法找到满足 precision≥0.9 的非空预测门槛|
|rain|null|0/0/34/53|无正预测 / 0|0.598947|排序尚有一定信息；未形成可用门槛|
|water|0.12311965|6/0/0/81|1 / 1|1|6 阳性太少，不能外推自然水声|
|speech|0.91589057|8/0/2/77|1 / .8|1|分数可排序不代表阈值可靠；语音不能排除音乐|
|music|0.35380375|8/0/24/55|1 / .25|.737835|漏检严重；8 个正预测的 100% precision 不是可靠安全保证|
|other|0.0047237|6/3/0/78|.6667 / 1|.930556|仅是预选若干类（脚步、敲门、风扇等），不是开放集“其他”的可靠检测|

[M] 既有弱音乐来自 4 组 test rain/music 原始合成对，各以 -12/-18/-24/-30/-36 dB 音乐相对背景的 RMS 增益混合，各 4 行，一共 20；三线程重复不是 60 次独立素材实验。20/20 均低于门槛，质量拒绝 0、unknown score 0。原测试 33 个混合场景，完整双标签检出 0/33；12/12 未知行拒绝。不能把这 12 个合成未知行外推开放场景。

根因划分：

1. **工具/输出截断：已排除为本次直接原因。** 原 top-5 缺陷已经修复并独立验证；不继续修 runner，不把过去截断的置信指标混入本次比较。
2. **模型与目标不匹配：重要疑点。** AudioSet 多标签 clip tagging 不是音乐弱信号检验，也不是时间定位；风噪与雨/水标签重叠，训练分布不一定包含需要的录音场景或弱混音乐。完整分数仍不能证明模型具备目标分辨能力。mAP/AP 是排序指标，不证明指定 SNR 的灵敏度、无音乐或可校准性。
3. **语料及阈值：有可量化影响、但原因未能分离。** 当前 39 校准、87 测试均为程序生成/SAPI，field recordings=0、owner samples=0。弱音乐只在测试集，校准无对应低音量实例；每一组共享原样本且混音包含限幅，区别于真实传播/编码。源码用指定标签组内最大值；曲目/乐器/背景音乐等映射可能过宽或过窄，组分数不是校准概率。风组还含麦克风风噪和树叶声，雨/水互相关联。可在新校准集分别检查原始标签 MID、组映射、同一音频上真阳/假阳 PR 曲线，不得看到测试结果后重选阈值或单纯放低原阈值补漏。仅凭现有结果无法断言模型坏或仅是阈值坏。
4. [H] 真实音频 + 固定原阈值对照，再以相同真实校准集拟合候选判决，能区分域偏移、模型排序不足、标签映射与阈值偏差；采用短窗口后必须单独评价覆盖率与误报，不能把切片最大分数当完整声轨的证明。若正负重叠仍无法满足预注册门槛，停止优化该分类器，而不是一味降低门槛。

### 2.2 运行时与内存

[M] 独立 10s 重复推理：1/2/4 线程 p50 150.206/109.407/84.511 ms，p95 167.125/117.566/88.836 ms，RTF p50 0.0150206/0.0109407/0.0084511；不含某些冷启、排队、媒体读取/解码的端到端开销。大批基准进程 maxRSS 约 644–646 MiB（Windows raw KB×1024），不等于短生命周期 worker 的约 250 MiB 峰值，也不等于 ONNX 模型文件大小。

|固定负载|样本|首→末 RSS|全程斜率|尾部 500|研究判断|
|---|---:|---|---:|---|---|
|2000次、无间隔|2000/2000|216.70→1029.35 MiB，+812.65 MiB|401,293.9 B/call|+204.37 MiB，420,455.4 B/call|无平台；实现者另一机次 +807.20 MiB，方向一致|
|3500ms 两小时|2053/2053|216.66→252.05 MiB，+35.39 MiB|1,267.3 B/call|+0.32 MiB，672.8 B/call|只在该有界窗口满足已有平台判据|
|进程退出|6×2 次|子进程 maxRSS 约249–250 MiB|父进程 RSS 增长约3.16 MiB|6/6 正常退出、PID 消失|退出回收可复用；不证明任意长时间/并发安全|

注：固定生命周期 JSON 的父 RSS 39,755,776→43,065,344 B，差值 3,309,568 B（3.16 MiB）；评论写 3,156,224 B（3.01 MiB）。按 JSON 算术值，仍低于 64 MiB 既有上限。2h worker elapsedMs=7,200,987、外层 launcher=7,201,991，属不同计时边界。这里只记录差异，不修改旧报告。现有 RSS 上限触发（128 MiB）与 1s 硬超时退出 2、partial 保留通过；这些是测试工具证据。

[M] Node wrapper 只暴露 compute/createStream，无显式 release/close；调用同步，JS 线程无法在 native compute 卡住时执行合作取消。无间隔与间隔对比说明资源增长与调用节奏关联，**没有证明 native leak 的具体分配位置，也没有证明间隔能够解决所有负载**。候选假设：JS/外部 buffer 或 native stream GC/finalizer 滞后，ORT allocator/cache/工作集保留，重复流/结果对象生命周期，线程/临时 feature 分配；RSS 本身不能区分。下一轮以单个 worker 的调用次数、开始间隔、输入长度、线程数、是否保留结果数组分离变量，记录 RSS/Private Bytes/JS heap/external/arrayBuffers/系统提交，保持已有 527 输出、正确标签及独立回收检查。可选 GC 诊断只在隔离研究且注明 flag，不能作为生产修复或掩盖增长。

结论：性能瓶颈不是当前单次 CPU 推理速度，首要是正确识别、可靠拒绝以及安全生命周期。不要为等待垃圾回收而调整 Life 自主生活节奏；仅约束声学 worker 的内部窗口与任务预算。

## 3. 候选技术与许可证核查

原则：公开可下载 ≠ 能合法使用；代码许可证、模型权重/转换物、标签本体、测试录音四分开。许可无法明确就不下载，不以个人使用或研究名义自动推断授权。以下均 CPU 优先，无 GPU 必需性目标；硬件和内存开销除 Zipformer [M] 外均 [U]，不能以参数/模型字节代替实际 RSS。

|方案|识别与公开性能 [P]|资产规模、Windows / CPU-GPU|迟延/内存与维护判断|许可与选型结论|
|---|---|---|---|---|
|A：现有 Zipformer-small int8，同一模型原阈值|527 标签；真实风雨与混合弱音乐未证；上述 [M] 失败|25.79 MiB；现有 Windows Node x64 CPU 已证，不需 GPU|已有 p95 0.167s（1线程/10秒 warm），长跑无平台；可复用工具，不批准常驻|Apache-2.0 由固定模型卡和独立验收核对；保留对照，不推荐作为独立可信生产者|
|B：CED-Mini int8 / Tiny int8，sherpa-onnx CED 分支|AudioSet 多标签，论文/作者卡 Mini 9.6M 参数，AS-2M mAP 49.0（AS-20K 38.5）；Tiny 5.5M、48.1（36.5）。原模型支持变长输入；不等于转换 int8 的弱音乐/自然录音性能 [P2–P5]|Mini 转换权重网页 10.5 MB；Tiny 6.13 MB；x64 Node 1.13.8 确实有 CED 配置示例，CPU；不新增 runtime；FP32 Tiny 22.3 MB；权重较小不等于 RSS 小|未知 p50/p95/RTF、冷启/RSS/稳定性；较低维护成本（同 runner 骨架，仅资产选择、构造、映射与验证）；同 native runtime 可能同类增长|作者 mispeech CED Mini/Tiny 权重卡 Apache-2.0，作者训练代码 GPL-3.0；k2-fsa 2024-04-19 转换卡仅链接原仓库且缺 license YAML/明确来源版本，转换物授权链待补。[U] 不因 sherpa runtime Apache 而默认转换权重 Apache。首选**有条件**批准后测试 Mini；Tiny 仅成本对照或 Mini 资源不足时试|
|C：EfficientAT mn10_as（MobileNetV3）|527 多标签；官方 4.88M 参数、0.54G MACs、AudioSet mAP 47.1；不同 CNN 结构/32kHz 特征，非专门弱音乐检测 [P6]|原 checkpoint，第三方 ONNX 导出 20,200,590 B（FP32，opset18，32k mono）；Node ORT CPU 支持 Windows x64，需独立运行时批准，或核实 Host 已有可依法复用的通用 API；不能把其 graph 塞进 sherpa Zipformer/CED 构造|未知实际时间/RSS；需32k重采样、ONNX 接口验证/导出等价性和独立依赖锁；中等维护|官方仓库 MIT；第三方导出卡声明 MIT、上游版本、哈希和等价差 2.5e-6，非项目实测；逐件核对权重/NOTICE，优先作者合法权重或有授权的明确转换物。[U] 备选（只有 B 不足、另获批准才执行）|
|D：YAMNet|521 多标签，AudioSet 评估 balanced mAP .306；0.96s/0.48s hop 适合研究短时检测；不直接提供无音乐证据 [P7]|MobileNetV1，约3.73M 参数（第三方导出描述，FP32 参数约15MB 不等于实际文件）；16k mono；官方 TF/Keras，或审计过的 ONNX 导出+ORT CPU Windows，新增预处理/运行时|暂无本机时延/内存数据；短帧多可能增加计算和片段误报；较高迁移成本|TF 原仓库 Apache-2.0，逐件确认具体权重许可证与第三方转换；非首轮，保留窗口化比较思路|
|E：INA music2vec 音乐检测 / inaVAMOS|独立 speech/music 20ms 决策，允许 speech+music；music 模型卡在 Mirex/OpenBMAT/Seyerlehner 综合 F1 91.2%，没有本项目 SNR/风雨结果 [P8]|工具 README 报告约80MB 模型缓存，Python/PyTorch/解码依赖，可 CPU 或 CUDA；Windows具体版/性能未证|新运行时和远端 custom code 审计、维护成本高；Viterbi平滑可能漏短音乐|**排除可执行候选**：其 Pantagruel research-only license §§1–3 限制用途且限符合条件机构/其 affiliated 人员；未确认本项目属于允许主体，个人使用不是授权。即使取得专项授权也不能把 other 当无音乐。只借鉴双独立检测设计，不下载|
|F：inaSpeechSegmenter / Essentia|前者 speech/music/noise 分段，语音叠音乐被归 speech，不能满足 veto；后者音乐特征与音乐域分类，不保证混合场景 [P9–P10]|Python/TensorFlow 或 C++/TF/ONNX，Windows 需版/依赖测试；权重、时间/RSS本次未知|引入栈、依赖维护成本高；在语音或音乐语义不足时易误判|inaSpeechSegmenter 代码 MIT、具体 weights 待核；Essentia AGPLv3 或商业许可，MTG 模型 CC BY-NC-SA 4.0；不建议本项目此轮下载|
|G：同 runtime 多阶段 + 自有专门音乐头（条件性后续研究）|前段通用模型给风雨水等正证据；后段独立音乐 presence（非互斥），可用内置模型的多窗口分数特征训练轻量二分类头；如果分数无信息则无效，另评估合法的嵌入模型/训练许可|JS 中小型线性/树模型推理可不新增 native runtime；训练须有独立训练集及可用特征；现有 wrapper 不提供已核实 embedding API|预计很轻的头不代表识别足够；需训练/标注、漂移和版本治理，不在本轮实施|只使用有明确授权的底模及自有/获准训练样本；不采用 restricted E 的输出作蒸馏，不引入未经审批训练/运行依赖；若不能改善而且维护成本高，停止|

[P] 精确复用依据：sherpa-onnx tag v1.13.8 对应 commit `11afbd009a7f8c08f4bcf2fc1b265d0df4670fbf`，其 [test_audio_tagging_ced.js](https://github.com/k2-fsa/sherpa-onnx/blob/11afbd009a7f8c08f4bcf2fc1b265d0df4670fbf/nodejs-addon-examples/test_audio_tagging_ced.js) 构造为 `model: {ced: '<model.int8.onnx>', numThreads:1, debug:false}`，同一 AudioTagging/createStream/acceptWaveform/compute。示例默认 top5，此项目必须仍请求、验证完整标签数。上游 release API 实查存在 2024-04-19 Mini/Tiny（不是当前 master README 中的 2024-09-14 示例目录）；不能混用不同发布资产。HF 文件元数据显示 Mini SHA-256 `ff29f39f9fbe637f72535160e9d006d61d872fdab0fce838672265b9b38cf946`，Tiny `73aa22e783115f6a4ae169b36089907e07d0fd44795595eddea9c1bfc74cc945`，只是网页声明，未下载/复算；实际批准须固定模型仓库完整 revision、标签文件 SHA/MID/index/名称、文件大小、转换出处/许可证，禁止只凭 main、短 SHA 或模糊目录授权。未能访问 Zenodo 旧 checkpoint 记录确认许可证；不默认与现行 Apache 作者卡完全相同。可改评估作者明确许可的原版 ONNX（需审核预处理与 ORT 依赖；不是 sherpa 格式的直接替换），也可等待转换包授权证据。

[P] PR48 `scripts/h05-r3/run-benchmark.mjs` 的 `createTagger`、`verifyAssets`、`download-assets.mjs` 明确锁定 Zipformer；未来 B 应在另获准的隔离实验入口参数化候选资产验证与构造，不直接改 SHA pin、跳过验证、覆盖旧模型文件或把 CED 冒充 Zipformer。复用 `assertComputeInput`、`buildLabelIndex`、`validateCompleteEvents`、`computeOne`、已证 RTF/maxRSS 转换、质量拒绝、worker/护栏、生命周期和独立指标复算；旧工具原样保持。单独 score group/窗口/盲测清单是新增研究变量，不是再修复旧工具。先确定 Host lock 是否仅提供 sherpa API；即使底层载入 ORT DLL，也不意味着应用存在通用 ORT 稳定公开接口。

## 4. 推荐架构及判决语义

**近期推荐：CPU 本地、一次获准正常浏览内的流式/分窗声学验证，先保留 Zipformer 对照、再首试同 runtime 的 CED-Mini（许可 gate）。** 先用固定 10s 片段公平比较，再校准预先固定的 5s/2s/相邻重叠窗口（模型实际支持的长度要测试）。不把音频增强、均衡化、去噪、分离等改变输入的方式作为确定性证明；可作为许可后独立消融，只作用于派生样本，保留原 PCM 和覆盖信息。风、雨、水、语音、音乐多标签独立判决，非互斥 softmax，也不能因另一种声强而否定音乐。

- 第一层：可验证媒体原始身份、轨道、时长、音频读取、解码、采样率、质量、窗口位置与完整性。缺失/错误/无音轨/静音/太短/过低/损坏/裁剪/无权/已失效均 unknown，不以标题、评论、ASR、字幕、音频缺轨/静默、视觉推理声轨。
- 第二层：通用分类只产出经校准的候选正标签及范围，若遇到开放集/冲突，保留 unknown。风声不能由 microphone noise 或 rustling leaves 单个低可靠标签自动确认；雨声与水声区分，允许共存。标签 MID 与业务词映射锁定并独立复验。无明显声音不强制归 other。
- 第三层（确有收益才执行）：在自然声音已经具备正证据的既有浏览片段上，独立音乐存在检测（可多窗口、更侧重弱背景、混合语音；不把语音段绕过），音乐模型确认 true 可直接否决“无配乐”匹配。单模型或双模型任何低分/缺失/二者一致未检出都只是 null；多模型错误可能相关，不能把各自概率相乘声称保证。
- **原则：** `musicPresent=true` 仅有足够可靠的实际正证据；`null`＝未确认。现阶段没有机器产生 `false` 的合法/已验收路径。若主人要求仅风/雨且无配乐，现有证据 admission 要求 `musicPresent === false`，所以即使风雨已确认而音乐未知也不能留存为满足约定。维持等待，正常浏览继续，不额外搜索、不凭标题“听过”、不自动发。也不能将留存当发送/已读/记忆；静默只抑制发送，不清除适用约定。
- 要研究否定证据，提出独立的后续决策项：获准、可核实的完整目标区间/全部相关轨道、原始连续录音或可信人工明确复核（注明区间、音频身份、来源、条件、局限）；实验中人工标签仅真值，不在现场代签结果。机器分窗未检出只能报告「在 X 覆盖和 Y 性能下未检测到」，不解释为无音乐。若未来设计要接纳这种有限否定，须所有者明确批准含义与证据门槛，不能以本报告替代。没有全覆盖/独立充分否定依据时仍 null；主人不主动要求人工复核时不强迫额外行动。
- 声学不等于视觉或授权：声学输出只是局部感知事实，视觉需可信帧证明，约定由行为内核保存当前唯一 revision 并做匹配/留存，主动分享由行为应用选择并经执行内核重核接收者、静默、去重/回执；记忆仅能在独立内核按来源范围、更正/删除规则保留已核实经历或线索，不传原始音频、无论命中与否不制造人格偏好。计量只留脱敏摘要，不加模型调用。

**为什么不直接上专业音乐模型？** E 的任务匹配度优于语音优先分段器，但许可证与依赖不合规；即便合法、在广播 F1 高也不能证明弱音乐召回。最小合理路径是先用既有依赖完成真实录音对照，独立音乐 veto 只在真实实验表明有可测提升且资源可控时引入；若通用模型已解决正标签不必增加另一套。源分离（例如提取人声/伴奏）不能可靠区分自然声与弱配乐，且可能抹去实际弱音乐，不作为可信否定器；只有另行批准后才可作诊断。DSP 谐波/节拍/谱形等可作候选特征，不具备排除音乐能力。

## 5. 真实素材实验设计摘要

详见同分支独立 Windows 任务卡。数据优先主人实际录制/拥有且同意使用的素材、获同意的真实语音及合法原始配乐样本，只在隔离本机使用。需要公开自然音频补充时以后审批，FSD50K [P11] 可选但逐 clip 校验来源授权（只选明确允许的自然环境样本），区分训练/评估集且防止与模型训练数据重复，不能拿标注缺失当无音乐；OpenBMAT [P12] 的多档相对响度与多人标注方法可借鉴，但数据访问受限、包含广播音乐，本轮不获取。数据缺失诚实 BLOCKED。

真值多标签按同一目标音频区间标记，记录 natural/owner-stem mixture/synthetic 分层，两个听审者独立盲标，有争议 unknown；音乐混合用已获准独立音乐与背景 stem 的真实 RMS 比例，-6/-12/-18/-24/-30/-36dB，真实采集混音无可测 stem 时只做人耳响度分档不伪造 SNR。每一源录音、原曲、场所/日期/设备组、说话者、视频、翻版/裁剪必须整体分配到同一 split；训练（仅后续特别批准）与 calibration、test 不可交叉，机器看不到测试标签，先锁阈值、标签映射、时间窗、拒绝/聚合规则和候选模型，然后一次揭盲。按原始独立样本组而不是窗口/线程计 N，报告 TP/FP/FN/TN、unknown/覆盖率、PR/AP/校准、每个 SNR 与 mixed recall、误接收目标候选数、95% 置信界（同源簇 bootstrap）。零错误也不是完美，例如 60 独立样本零错的一侧 95% 二项上界约 4.87%；同一 stem 的不同音量/窗口不算独立。

## 6. 进程隔离与资源预算 [H，待批准与验证]

不在 Life/QQ 主进程载入或永久持有 native tagger；wrapper 的同步调用/无释放 API 使 **有界子进程 worker** 比 worker_thread 更合适（线程仍共享宿主进程地址空间）。本机普通权限、隔离目录、输入白名单以及只读受限媒体句柄/缓冲区；不持主人身份凭证、账号令牌、任意路径、网络权限、消息发送、记忆/约定存储权限。Windows Job Object 可作进程树 kill-on-close、committed memory 限制 [P13]；不是权限沙箱。既有 RSS 定期采样是软限制，单次 native 阻塞需父 watchdog；不能宣称 JS 检查已经提供 OS 级内存硬上限。后续如使用 Job Object 需测试嵌套/无法关联、父死、子树清理、不允许 breakaway，并在无法保证资源回收时停用（不是本轮新增运行时）。

建议初始单 worker、1 CPU 推理线程、排队至多 1（当前正常浏览的只读机会，忙则本次声学 unknown，不创建额外搜索或拉长生活节奏），每 worker 至多 32 次实际 native 调用、累计输入不超过 320s 音频，且 wall TTL 60s（三者先到者），单 window hard timeout 5s、单机会预算 60s／最多 60s 音频读入（全区间更长只能 partial/unknown；不要截断后说“无音乐”）。冷启 p95 目标 ≤3s，10s warm p95 ≤500ms、RTF p95 ≤0.05；全机会耗时单独记，慢不阻塞 QQ/主会话；RSS soft ceiling 512 MiB、外层进程树 committed cap 建议 768 MiB（如环境不具备硬 cap，实验至少父监控且明示限制）、parent 增量 ≤64 MiB；机器可用内存 <2 GiB 或超 CPU/host 预算则暂停本次声音能力。预算为初始实验值，基准大批 maxRSS 已高于 512 MiB，不能说历史通过该门槛。分批、计数/轮换避免忙时持续涨内存。以历史约 0.4 MiB/call 量级估算 32 次约十余 MiB 增量仅作设计参考（短窗也计一次调用，不因时长短而豁免），不能承诺上限；候选资源行为仍需实测。按测到的冷启动、负载/交互影响评估 1/2/4 线程，不先改生活节律或以降低智力换速度。

错误、非法/不完整输出、超时、取消、OOM、网络/解码失败、进程退出非0、IPC 错配/迟到、资源保护触发，立即标记该声学事实 unknown，保持约定未满足，不发布未完成/partial 结果；不重复自动调用，释放所有媒体缓冲、清理临时文件和 worker 进程树，保留脱敏原因及指标。失败只影响本次声学能力，公开聊天、自主生活和其他无关任务继续。未来只有在读仍有效且明确获准的下一次机会重新观察时才产生新证据；不得盲目重试旧动作。出错/资源保护可疑时关闭相关声学路径，等待下一次正常机会及人工审查；无生产切换。

## 7. 未来真实证据生成时间和约定 revision 绑定

本节是接线技术方案，不是生产实现。#45 的唯一 observation source 将 live 结构化 evidence 附着同一可信 reader 的真实 read，`begin(accountTag,isReadCurrent)` 捕获 scope/accountTag/generation/policyRevision/transportGeneration/channel；`finish.beginEvidence()` 在证据实际生成前给一次性回调，记录当前 active agreementId/revision 和 startedAt。封存回调拒绝 used、无效 read、revision 改变、observedAt≤startedAt 或未来；记录对象 identity + JSON 内容。finish 校验 fresh global receipt 与同一 BVID、票据及原 evidence 对象，随后 record 复核当前 scope/代次、proofKey、原票据 revision，不重绑。runtime/ledger 只保留匹配、范围有效的 bounded labels 与引用。当前没有可生产可信声学的调用者，测试工具输出不符合 live evidence。

建议生成/封存路径（全部由未来主控选定的候选重新核验）：

1. 可信 reader 原有正常浏览取得 read lease、目标 bvid/cid/音轨与范围。只有真实当前账号/主人绑定 scope、媒体自身公开读取范围及现有约定有效才开始；不为收集素材创建独立搜索。正式生产者在同一 read 下调用且持有 `finish.beginEvidence()` 取得一次性 seal；读中改约合法仅当仍是同一 agreementId、在新 revision 生效后取得新证据票据。原读在改约前得到的媒体信息仅用于定位；需确保全部用于判定的声学验证输入/取样和计算是在新票据后实际产生或重新读取/解码并验证，不以缓存旧判断重发，不假装重新观测。
2. 父进程可信协调器记录 ticketToken（高熵、本地不可外部构造、单次）、read nonce、目标源及轨道/时间范围、当前 scope/账户与各代次、约定 id/revision 绑定。取票后记录实际开始测量的 monotonic 时间及受信 wall clock；将本次已授权、受限音频帧传给固定模型 worker；本地记录模型/标签/代码、校准策略、音频 canonical hash（私有仅短期/必要记录，日志用随机/匿名关联标识）、采样范围与完整性、开始/完成时序。worker 只返回计算数据/请求 ID，不能发 ticket、伪造 owner scope、revision 或自称 verified。
3. 父端确认 IPC 请求/响应匹配、版本 pin、完整分数/覆盖/质量、实际计算完成且没有取消、超时、旧 generation 或过期。结合实际音频读取、验证链和受信时钟，产生真实 observedAt（取实际生成完成时刻）。要求 strictly > 票据 startedAt 且 ≤当前 wall time，单调时钟应证明“begin < actual generation start/finish”；同毫秒/回拨/未来/重启导致不能证明先后时拒绝，不用 +1/更新时间戳修饰旧结果。用本地 correlation 记录对应真实事件，不能仅比较两个由外界提供的数。由可信父端生成 evidenceId 与原始对象 (basis、evidenceId、bvid、analyzer、sounds、musicPresent、observedAt)；保留必要脱敏证据追溯，如合格模型版本、policy hash、读 nonce 的关联，由适配层内部维护，不擅改 #45 严格对象 schema 或在 shared 放入第二份约定状态。真实协议持久化设计另审。
4. 该 read 的 seal(evidence) 成功，再调用 finish(result,proof,evidence)；record 只允许匹配原 receipt/对象、当前 read/generation、原 revision。对同一 evidence 一次性消费。withdraw/recreate、A→B→A、封存后改约、生成中改约/取消、旧结果迟到、对象复制/内容篡改、同源旧缓存、未绑定票据、错误 bvid/cid/轨道、重启或热重载、scope 读失败均 fail-closed。若 read 内早期 revision 改为新 revision 尚未取票且同 agreementId，允许后续确实新生成证据；若已取票，当前接口单次 prepared，应丢弃该 read 的声学结果而不是第二次补票。没有实证符合条件则不留存。视觉条件独立，声学只能承诺被实际覆盖的范围。
5. 记录只由可信 reader/基础设施给事实→行为内核当前 admission/留存，不由 worker、模型话术、记忆或标题创建/改约/发送。撤回、删除、过期及备份恢复按既有规则使派生候选不可用；不得让旧声学日志复活已取消约定。静默结束/主人追问时仍以同一候选记录及当前 revision、收件人和真实回执处理，不把回放当真实浏览。

下一轮只做独立实验时间戳与模拟票据/负例验证，所有 fixture 标 simulationOnly / research-only；没有主控批准真实生产者之前，禁止 `verified-acoustic` live artifact、实际发送、真实约定写入。

## 8. 推荐顺序和退出策略

1. **P0 只读准备**：主人提供或明确许可采集真实自然声、语音、合法混音源；先冻结 group split/盲测协议和目标场景。没有自然真实素材，不重复运行旧 synthetic 作为新验收。
2. **P1 既有 Zipformer**：用现有 pinned runtime 和测试工具，冻结原探索阈值运行同一真实 set；独立评估域偏移，先支持 labels/数据检查；不降阈值弥补 20/20。通过试验卡的快速失败筛选才继续。
3. **P2 CED-Mini**：先确认特定转换权重、标签、许可证与 revision 来源，且取得唯一资产下载批准；最小隔离 adapter 使用同 sherpa 1.13.8，不新增 runtime，固定候选与对照。Tiny 只在 Mini 性能不满足预算或可检验的成本收益需要时审批测试，不先劣化能力。若 A 已达正向门槛，比较收益后可以不继续堆模型。
4. **P3 组合**：同一音频/固定窗口比较单模型、独立多阶段 positive/veto。若仍缺音乐安全敏感度，维持 unknown；独立有授权音乐 head 的训练/新 MER/ORT/EfficientAT 方案或其他 runtime 必须另领卡，不能自行扩展。对 INA 只保留论文设计参考，许可证不足不执行。绝不以 F1 或 AP 弥补缺乏否定依据。
5. **P4 工作站资源/票据隔离**：达到正向科学筛选门槛再开展长稳，保留旧无间隔对照但不重复已验工具修复，测试限额轮换、父退出/取消和资源回收、延迟失败与真实身份模拟。若资源超预算、不回收、缺少足够真实或独立素材、实例不稳定、许可不明、出现错误生效/隐私越界、身份/revision/时间证明失败、关键 SNR 灵敏度不足，停对应阶段并报告。不改动 T05/T07 进度或生产 capability；T05/S03–S04 联合放行仍须真实或明确模拟入口、约定与静默/跨天证据及结构独立验收。

**当前建议给主控的最小决策：** 批准先采集/导入本机授权真实素材与 P1 原模型测试，另对 CED-Mini 精确资产授权链完成后再批准 P2，维持音乐无否定证据则 unknown。不需要同意新 runtime/模型策略，未经审批不触发。

## 9. 可核验公开资料（均仅查网页/源码/元数据；未下载模型或原始音频）

查阅日期 2026-12-31（用户时区）。模型卡/README 中历史训练性能是公开自报参考，非固定转换物或本地测量。

- [P1] k2-fsa，[sherpa ONNX Audio Tagging pretrained models](https://k2-fsa.github.io/sherpa/onnx/audio-tagging/pretrained_models.html)；[Zipformer 固定模型卡](https://huggingface.co/k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15/tree/c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95)（基线实测已验证许可）。[固定 sherpa runtime LICENSE](https://github.com/k2-fsa/sherpa-onnx/blob/11afbd009a7f8c08f4bcf2fc1b265d0df4670fbf/LICENSE)。
- [P2] Dinkel et al., *CED: Consistent ensemble distillation for audio tagging*, arXiv:2308.11957 / ICASSP 2024, [论文](https://arxiv.org/abs/2308.11957)；[作者代码/训练 GPL-3.0](https://github.com/RicherMans/CED)。
- [P3] [mispeech/ced-mini](https://huggingface.co/mispeech/ced-mini) 和 [mispeech/ced-tiny](https://huggingface.co/mispeech/ced-tiny) 模型卡 Apache-2.0，参数、AudioSet mAP 与变长输入说明。
- [P4] [k2-fsa CED-Mini 转换卡（无许可 YAML）](https://huggingface.co/k2-fsa/sherpa-onnx-ced-mini-audio-tagging-2024-04-19)、[Mini int8 文件元数据](https://huggingface.co/k2-fsa/sherpa-onnx-ced-mini-audio-tagging-2024-04-19/blob/main/model.int8.onnx)、[Tiny int8 文件元数据](https://huggingface.co/k2-fsa/sherpa-onnx-ced-tiny-audio-tagging-2024-04-19/blob/main/model.int8.onnx)；[release 元数据](https://api.github.com/repos/k2-fsa/sherpa-onnx/releases/tags/audio-tagging-models)。
- [P5] [固定 v1.13.8 CED Node 示例](https://github.com/k2-fsa/sherpa-onnx/blob/11afbd009a7f8c08f4bcf2fc1b265d0df4670fbf/nodejs-addon-examples/test_audio_tagging_ced.js)；[AudioSet 标签本体及 CC BY-SA 4.0](https://github.com/audioset/ontology)。标签文件另核具体版本和授权。
- [P6] [EfficientAT 官方实现及性能表](https://github.com/fschmid56/EfficientAT)、[MIT LICENSE](https://github.com/fschmid56/EfficientAT/blob/main/LICENSE)、[第三方 ONNX 转换与许可/哈希声明（需审计）](https://huggingface.co/Chris-Kode/efficientat-mn10-as-onnx)；[ONNX Runtime Node 支持平台](https://onnxruntime.ai/docs/get-started/with-javascript/node.html)、[ORT MIT LICENSE](https://github.com/microsoft/onnxruntime/blob/main/LICENSE)。
- [P7] [YAMNet 官方 README/评估及输入](https://github.com/tensorflow/models/blob/master/research/audioset/yamnet/README.md)、[模型参数](https://github.com/tensorflow/models/blob/master/research/audioset/yamnet/params.py)、[第三方 ONNX 转换描述（仅参考）](https://huggingface.co/audiojs/yamnet)。
- [P8] [inaVAMOS 双检测器代码与依赖](https://github.com/ina-foss/inaVAMOS)、[music2vec music 检测模型卡和 F1](https://huggingface.co/ina-foss/ssl-music-detection-music2vec)、[Pantagruel 英文许可证 §§1–3](https://github.com/ina-foss/inaVAMOS/blob/main/LICENSE.en.md)（主体与用途限制，不批准）。
- [P9] [inaSpeechSegmenter README](https://github.com/ina-foss/inaSpeechSegmenter)、[MIT code LICENSE](https://github.com/ina-foss/inaSpeechSegmenter/blob/master/LICENSE)。
- [P10] [Essentia library](https://essentia.upf.edu/documentation.html)、[MTG 模型许可证及模型列表](https://essentia.upf.edu/models.html)。
- [P11] Fonseca et al., *FSD50K*, IEEE/ACM TASLP 2022, doi:10.1109/TASLP.2021.3133208；[数据页、逐条素材许可](https://zenodo.org/records/4060432)。
- [P12] Meléndez-Catalán et al., *OpenBMAT*, TISMIR 2019, doi:10.5334/tismir.29，[官方标注介绍](https://www.upf.edu/web/mtg/openbmat)、[受限数据页](https://zenodo.org/records/3381249)。只参考标注方法，不取广播音频。
- [P13] Microsoft Learn [Windows Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)、[memory / kill-on-close flags](https://learn.microsoft.com/windows/win32/api/winnt/ns-winnt-jobobject_basic_limit_information)。

## 10. 交付说明

本研究仅把已经存在的独立证据、固定代码与公开资料作技术选型。没有下载未经批准模型权重、安装/新增运行时、获取或上传真实音频、运行生产代码、生成正式声学证据、提交产品代码、修改锁定四册或 management/status、合并、部署。新候选真实识别性能、资源预算、权重许可链、声学否定证明及真实读生产者接线全部仍未验证。此研究不将 T05 或 T07 标为完成。下一轮任务卡是待批准计划，主控定编号/指派与范围，执行、独立验收分开。文档-only 分支从获批 main 创建，研究被测基线仍为 #48 固定 SHA；不把 #48 测试候选代码合入 main 或研究分支。
