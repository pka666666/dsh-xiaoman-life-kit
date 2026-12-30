# R4-H05-R2：声学感知能力选型与隔离验证

日期：2026-12-30  
任务：R4-H05-R2  
基线：C05c / PR #38，SHA cab861f43a0a0f3b0368a6c9a377a659177baa78  
项目基线：main 6b0334f1da00e45d6a168dfe432693d242286093  
设计基线：XM-20261229-A

> 结论先行：项目当前没有已下载的声学分类权重或获准的真实音频测试集，不能声称完成实际分类准确率测试。发现 DSH Host 已固定依赖 sherpa-onnx-node@1.13.8，且该版本确实暴露 AudioTagging Node API。最值得优先验证的是 sherpa-onnx Zipformer-small AudioSet 模型；其 Hugging Face 模型仓库声明 Apache-2.0，但模型权重尚未存在于本地，本轮也未获准下载和建立模型缓存。首选研究路线是“复用已有 sherpa 运行时 + Zipformer-small + 确定性解码/质量检查 + 多标签分类/校准”；若目标场景验证表现不足或不采用该模型，再考虑 Apache-2.0 的 YAMNet + 新 LiteRT 运行时，并另行批准新依赖。

## 1. 范围、版本与执行边界

### 1.1 固定版本

| 对象 | 固定版本/提交 | 核验用途 |
|---|---|---|
| 项目 main | 6b0334f1da00e45d6a168dfe432693d242286093 | 最新设计和工程规范 |
| 管理全局状态 | management/status，读取 SHA d2a2e4a2752fea22ff27de7776d9543fb6f48731 | R4-H05-R2 任务卡与占用状态 |
| C05c / PR #38 | cab861f43a0a0f3b0368a6c9a377a659177baa78 | H05 已交付原型基线 |
| Life 插件 | dsh-dafeiyu-life v2.8.7，提交 e940d21c47ad0277a2f9f158347768de38145eb4 | B站读取、ASR、视频感知 |
| DSH Host | 0.3.0-rc.5 对应源码 117cb77b465be1c91f2d2c3010c2a4cbfe15aa28 | 语音输入、附件、运行时依赖 |
| sherpa-onnx Node API | 1.13.8 | 检查 AudioTagging API 是否已存在 |

### 1.2 本轮没有执行的操作

- 未下载模型权重、音频素材或未经许可的媒体。
- 未调用付费模型或外部音频理解 API。
- 未将任何音频发送到外部服务。
- 未登录或使用生产 B站账号。
- 未修改 overlay、Life 入口、共享装配、发行补丁、T04/T05 核心接口或状态所有权。
- 未修改项目管理 management/status 分支。
- 未合并、部署或放行 T05/T07。

本轮属于只读源码、发行依赖、官方模型文档与许可调查。由于没有可访问的用户 Windows 主机、已授权本地权重和真实音频测试集，未执行真实本机推理。公开示例中的延迟和准确率均只作为供应方/论文报告，不冒充本项目实测。

## 2. 现有调用链与可复用能力

### 2.1 Life / B站读取

在固定 Life v2.8.7 中：

1. bili_watch_video 优先读取官方字幕；只有 BILI_ASR_ENABLED=1 时才会调用本地 ASR 作为可选回退。
2. bili_transcribe_safe 是受限的 opt-in 本地 ASR 工具，使用 faster-whisper。
3. lib/asr.py 的 fetch_audio() 通过 yt-dlp 取得 B站 bestaudio，写入临时目录；转写完成后在 finally 中删除本轮临时音频。
4. 对外返回的是 ASR 文本、时间段、来源与阶段耗时，不返回原始声轨给 Life 业务调用者。
5. 视频感知交接仍显式保持 originalAudioHeard: false、videoIsFullyObserved: false。

因此，现有路径已经具备一个受限的音频获取/解码前置步骤，但没有把原始音频作为可信输入交给声学分类器。复用它需要在同一已授权读取中增加受控的临时音频消费点；不得为分类额外再抓取一次视频或扩大浏览范围。

### 2.2 DSH Host

Host 的实验性 Voice Input 包含：

- 本地 SenseVoiceSmall ONNX + Silero VAD；
- DeepSeek 云端 ASR Provider；
- 统一 SpeechProvider 注册与取消接口。

但 SpeechProvider.transcribe() 的结果只有文本、音频时长和推理时长。它是转写接口，不是环境声事件分类接口。

其他边界：

- Voice Input Bundle 在随包默认配置中禁用。
- 启用后 auto 会优先选择 DeepSeek 云端 ASR；云端 Provider 会把完整 WAV 录音发送到 /v1/tools/asr。这不是本任务获准的 B站音频处理路径。
- 本地 SenseVoice 仅 CPU 推理，官方资源估算为 INT8 约 239 MB、FP32 约 938 MB；Windows x64 属于支持目标，但它仍然只做语音转写。
- 通用附件存储会保存原始文件字节，但 Host 文档明确音频/视频暂无专门处理生命周期，不能把附件路径当作声学感知 API。

### 2.3 新发现：已有 sherpa-onnx AudioTagging API

Host 固定依赖树包含 sherpa-onnx-node@1.13.8，并包含 Windows x64 原生包 sherpa-onnx-win-x64@1.13.8。在完全相同的 sherpa-onnx v1.13.8 源码标签中，Node binding 已导出：

- new sherpa_onnx.AudioTagging(config)
- tagger.createStream()
- tagger.compute(stream, topK)

它支持 Zipformer 与 CED 两类音频标签模型，返回事件名、类别索引和 prob 分数。prob 应视为模型分数/置信度，未经校准不能直接解释为事实概率。

官方 Node 示例已展示 Zipformer AudioTagging 调用。该能力不需要再引入第二套 ONNX Runtime；但分类权重是独立模型资产，当前 Host 只固定了运行时，并未随 Voice Input 自动安装 AudioTagging 权重。

这意味着：
- 运行时可复用；
- 语音识别服务不能直接复用为声学分类接口；
- 模型权重、原始音频输入票据、模型适配器和证据校准仍未接通。

## 3. 本地模型选型

### 3.1 sherpa-onnx Zipformer-small AudioTagging

| 项目 | 公开资料 |
|---|---|
| 任务 | AudioSet 多标签音频事件分类 |
| 量化权重 | 约 26 MB INT8 ONNX |
| FP32 权重 | 约 88 MB |
| 官方压缩发行包 | 约 111 MB（包含模型、标签和示例素材） |
| 论文/训练报告 | AudioSet mAP 45.1 |
| 官方示例 | 约 10 秒 WAV，CPU 单线程 |
| 示例 RTF | 约 0.027–0.031 |
| 运行时 | 已在 Host 固定的 sherpa-onnx Node 运行时中 |
| Windows | Host 依赖树含 Windows x64 原生包 |
| 权重许可证 | 对应 Hugging Face 模型仓库标注 Apache-2.0；下载时仍需固定仓库 revision 与文件 SHA-256 |

训练记录：sherpa 官方预训练模型页明确指出该 Zipformer-small 模型由 k2-fsa/icefall PR #1421 训练；该训练记录报告 Zipformer-AT 在 AudioSet 上 mAP 0.451。对应 Hugging Face 模型仓库声明 Apache-2.0。sherpa 官方预训练模型说明给出 INT8 约 26 MB、FP32 约 88 MB，并展示 8–11 秒测试样本的单线程 RTF 约 0.027–0.031。公开页面没有证明本项目机器的性能，下载时仍应固定具体 revision 和文件 SHA-256。

重要限制：

- AudioSet mAP 是总体多类别指标，不是 Wind、Rain、Speech、Music 各自的精确率或召回率。
- 官方示例显示混合标签和低分次级标签；不能只取 Top-1。
- 官方 Node 示例默认 topK: 5，不足以覆盖所有可能相关标签。正式验证必须明确配置并检查完整类别输出。
- RTF 来自官方示例机器，不是小满 Windows 机器的实测。
- 对应 Hugging Face 模型仓库明确标注 Apache-2.0，不再将 Zipformer 权重列为未知许可证；但必须以具体仓库 revision、模型文件摘要和 LICENSE 文件作为实际交付记录，不能仅凭运行时代码许可推导。

结论：技术与模型仓库许可证均具备优先条件；但权重尚未存在于本地，项目也没有获准的真实音频测试集。本轮不下载、不执行；待所有者批准研究下载，并提供或批准独立标注素材后开展隔离验证。

### 3.2 CED 模型

sherpa-onnx 也提供 CED AudioTagging，但在官方许可讨论中，维护者对 CED 权重表示其可能采用 GPL。由于尚无适用于本项目的明确授权，本轮不把 CED 作为可采用模型。

### 3.3 YAMNet

| 项目 | 公开资料 |
|---|---|
| 类别 | 521 个 AudioSet 类别 |
| 模型规模 | 约 3.7M 参数 |
| 单窗口计算 | 每个 0.96 秒窗口约 69.2M 次乘法 |
| 采样 | 16 kHz mono，0.96 秒窗口，0.48 秒 hop |
| 平衡 AudioSet mAP | 0.306 |
| 模型许可 | 官方 LiteRT 模型卡标注 Apache-2.0 |
| Windows | LiteRT 提供 Windows x64 Python / C++ 部署路径 |
| 当前 Host 是否已有运行时 | 未发现 LiteRT 依赖 |

优点是体积和计算量较小、许可证相对明确，且类别覆盖 Speech、Music、Wind、Rain 等声音事件。

缺点是公开平衡 mAP 低于 Zipformer 报告值；Google 的模型说明明确指出类别输出没有跨类别校准，且存在 YouTube 训练域与实际输入域差异，需要用目标场景数据校准。它需要新增 LiteRT 运行时或独立 ONNX 转换验证，不能直接复用现有 sherpa AudioTagging API。不同论文/模型的评测协议不完全一致，不能仅按 mAP 数值作无条件排名。

结论：若选择 YAMNet，可作为有明确许可的轻量基线；新增 LiteRT 依赖必须先经所有者批准。Zipformer 目前在复用运行时方面更有优势。

### 3.4 PANNs CNN14

| 项目 | 公开资料 |
|---|---|
| 参数 | CNN14，约 79.6M |
| 公开 AudioSet mAP | 0.431 |
| LiteRT FP16 转换模型 | 约 162 MB |
| 公开 Raspberry Pi 5 CPU 结果 | 10 秒音频约 391 ms，峰值内存约 633 MB，4 线程 |
| LiteRT 转换代码许可 | Apache-2.0（上游 PANNs 代码许可另行保留） |
| 预训练权重许可 | CC-BY-4.0 |

它在 AudioSet 上有较强的公开指标，但明显比 Zipformer-small 和 YAMNet 大，需要更多内存、磁盘和 CPU 计算。上述 391 ms / 633 MB 是社区 LiteRT 转换项目在 Raspberry Pi 5 上的公开结果，不是 Windows 实测。CC-BY-4.0 需要保留相应署名及许可信息。

结论：可作较重的对照模型，不是当前 Windows 单机优先接入方案。

### 3.5 现有运行时的复现模板

在模型仓库 revision、文件 SHA-256 固定、所有者批准研究下载、素材授权并完成隔离环境准备后，可使用 Host 已固定的 sherpa-onnx-node@1.13.8 按以下方式复现。模型路径和 WAV 路径仅为占位符，本轮没有下载或执行：

~~~js
const sherpa = require('sherpa-onnx-node')
const tagger = new sherpa.AudioTagging({
  model: {
    zipformer: { model: 'APPROVED_MODEL_DIR/model.int8.onnx' },
    numThreads: 1,
    provider: 'cpu',
  },
  labels: 'APPROVED_MODEL_DIR/class_labels_indices.csv',
  topK: 527,
})
const wave = sherpa.readWave('APPROVED_LOCAL_AUDIO.wav')
const stream = tagger.createStream()
stream.acceptWaveform({ sampleRate: wave.sampleRate, samples: wave.samples })
const events = tagger.compute(stream)
console.log(events)
~~~

官方 Node 示例默认只输出 Top-5。上面将 topK 设为 527，是为了避免默认截断可能相关的类别；仍需核对实际标签文件行数、返回条目数和模型版本。保留所有原始分数，不在推理阶段直接生成 verified 结论。

### 3.6 其他本地模型

- HTS-AT：约 30M 参数，支持分类与事件定位；需要另行核验权重许可证、Windows CPU 运行性能和实际模型文件。
- Qwen3-Omni-Captioner：30B-A3B 音频描述模型，Apache-2.0，模型卡宣称能描述复杂混合音频。但它不是轻量分类器，依赖较重的 Transformers/vLLM 或云端部署路径，输出自然语言描述而非校准后的事件概率。适合未来高能力二次分析，不适合目前未经授权地常驻 Life 读取链路。

## 4. 按需音频理解模型

OpenAI 当前公开的 Audio Understanding 文档显示，Responses API 中 GPT-6.3 Astra 可直接接收音频，并分析语音、音乐和背景声音。该接口支持最长 20 分钟的单条录音。

当前公开标准价：
- 音频输入按每秒 20 tokens 计费；
- 即每分钟 1,200 input tokens；
- 音频输入单价为每百万 tokens 8 美元；
- 因此音频输入成本约为 0.0096 美元/分钟，不包含文本输出等费用。

示例：
- 10 秒约 0.0016 美元；
- 30 秒约 0.0048 美元；
- 10 分钟约 0.096 美元。

它的优点是可直接用高能力模型理解复杂混合音频，不必把小满的主模型降档。缺点是必须将音频传到外部服务、产生 API 费用、引入额外模型调用及数据处理风险。自由文本描述也不等于经过校准的分类证据。

本轮没有调用该 API。只有所有者明确批准外部音频传输、费用策略和保留策略后，才可作为可选二次判断。

## 5. 确定性分析 + 分类模型组合

建议将确定性处理和语义分类严格分工。

### 5.1 确定性前处理负责什么

- 音频解码、采样率和声道规范化；
- 音频长度、分段时间和覆盖率；
- 解码失败、截断、缺失、静音片段、削波、异常样本率；
- 原始音频摘要、读取 ID、BVID、CID、账号及读取时间的绑定；
- 临时文件生命周期和清理。

这些只能证明音频素材的结构和读取质量，不能证明风声、雨声或音乐。

### 5.2 分类模型负责什么

- 返回多标签事件分数；
- 允许同一窗口同时出现 Wind + Music、Rain + Speech 等混合标签；
- 通过独立验证集建立各类别阈值和置信度校准；
- 低置信度、OOD、混合冲突、信号质量不足时返回 unknown；
- 对多个窗口分别记录结果和时间范围。

不允许通过音量阈值、关键词、ASR 文本或标题推断声学类别。

### 5.3 “没有音乐”必须比“检测到音乐”更严格

低 Music 分数不能自动证明没有音乐。要支持排除音乐的约定，至少需要：

1. 约定覆盖范围内有足够的真实音频覆盖；
2. 每个窗口均通过解码和质量检查；
3. Music 类别经过独立数据集校准；
4. 混合音频和弱背景音乐的漏检率满足所有者批准的阈值；
5. 任何缺失窗口、未知或低置信度结果都不能被解释为“无音乐”。

否则只能记录“本次未确认”，不能产生 verified-acoustic。

## 6. 资源、费用、隐私与维护比较

| 路线 | CPU / GPU | 存储与内存 | 延迟/费用 | 隐私与维护 |
|---|---|---|---|---|
| sherpa Zipformer-small | CPU 单线程已有公开示例；GPU 尚未实测 | 权重 26 MB INT8；运行内存未知 | 官方示例 RTF 约 0.03；无按次 API 费 | 本地处理；模型仓库 Apache-2.0，下载与本机验证待批准 |
| YAMNet + LiteRT | CPU 可行；Windows 有官方运行时 | 3.7M 参数，模型较小 | 未取得本机实测 | 本地；需新运行时和部署维护 |
| PANNs CNN14 | Raspberry Pi 5 4 线程公开示例约 391 ms / 10 秒；Windows 未测 | LiteRT FP16 约 162 MB；示例峰值内存约 633 MB | 无按次 API 费；需新增 LiteRT | 本地；权重 CC-BY-4.0 署名 |
| Qwen3-Omni Captioner | 重型 GPU / 服务化路线 | 30B-A3B 模型族，资源开销高 | 本地硬件成本或云 API 成本 | 本地可不外传；部署维护高 |
| GPT-6.3 Astra Audio | 云端 | 本机无模型权重 | 音频输入约 $0.0096/分钟，另计输出 | 外部音频传输、账号和数据策略需批准 |

表中未测量的 RAM、冷启动、p95 延迟、Windows CPU 占用、GPU 显存和长期稳定性都保留为未知，不按参数量推算为实际成绩。

## 7. 可复现隔离验证方案

当前项目和可访问环境中没有已下载的本地分类权重，也没有获准用于实际分类的真实音频测试集，因此不伪造实际准确率。Zipformer 对应模型仓库已声明 Apache-2.0，但本轮未获指示下载并建立模型缓存。

项目当前候选树中没有 .onnx、.pt、.pth、.tflite 或真实 .wav/.mp3 等模型/媒体文件。T07 的 s01-materials.manifest.json 明确标注 simulationOnly，其 WAV 名称对应的是按 SHA-256 种子生成的极短伪随机字节，不是真实可听音频，不能用于分类准确率测试。

获得权重和素材授权后，建议按以下步骤执行：

1. 固定模型版本、权重 SHA-256、标签文件 SHA-256、运行时版本和许可证。
2. 在 Windows 隔离环境中使用 CPU 1/2/4 线程对照；只有机器具备且获准时再测 GPU。
3. 采用有人工独立标注的许可素材，覆盖：
   - 风声、麦克风风噪；
   - 雨声、雨滴、流水；
   - 人声、对话、旁白；
   - 音乐、背景音乐、歌唱；
   - 风声+音乐、雨声+人声等混合；
   - 静音、弱信号、削波、低质量和无法判断。
4. 对相同素材固定 10 秒窗口与重叠策略，保留窗口边界及真实覆盖范围。
5. 使用全类别输出，避免默认只取 Top-5；保存原始分数，不先转成自然语言结论。
6. 计算各类别 precision、recall、F1、PR-AUC、混淆矩阵、Brier/ECE、音乐漏检率、unknown 拒绝率。
7. 测量冷启动、暖启动 RTF、p50/p95、峰值 RSS、CPU 占用、磁盘占用及取消响应。
8. 单独验证混合声音是否能同时返回多个类别，以及模型低置信度时是否保留 unknown。

正式阈值和可接受漏检率由所有者批准，不能由开发者自行设定后宣告通过。

## 8. 推荐接入方案与决策请求

### 8.1 首选：现有 sherpa 运行时 + Zipformer-small（待研究下载与素材批准）

若所有者批准固定模型仓库 revision 并下载权重，且提供或批准独立标注测试素材：

- 不新增 ONNX Runtime；
- 在受控的独立音频分类适配器中调用 AudioTagging；
- 复用已有 B站读取的同一份临时音频，不新增一次视频下载；
- 只向上返回原始标签分数、窗口、音频摘要、覆盖情况和未知原因；
- 复用 H05 的 read-start 绑定及 agreement ID/revision；
- 不让分类器拥有约定、记忆、发送、权限或调度状态；
- T05 现有门禁仍负责是否留存，分类器不决定发送。

### 8.2 备选：YAMNet + LiteRT

如果 Zipformer 在目标素材上的表现不足，或所有者不批准该模型资产：
- 采用 Apache-2.0 YAMNet 做轻量基线；
- 单独批准 ai-edge-litert 或 C++ LiteRT 运行时；
- 先在隔离环境测量 Windows CPU 资源及分类表现；
- 不在批准前修改发行依赖。

### 8.3 暂不采用

- CED：模型许可存在 GPL 疑问。
- PANNs：资源较重，作为对照而非优先方案。
- Qwen3-Omni Captioner：资源与部署复杂度过高，作为未来高能力研究备选。
- GPT-6.3 Astra：需外部音频传输与付费调用，不在当前授权范围。

### 8.4 所有者需要批准的事项

1. 是否批准按 Apache-2.0 条款固定 Zipformer-small 模型仓库 revision、下载模型权重（不下载其示例音频），并记录文件 SHA-256。
2. 是否批准提供或指定独立授权、人工标注的本地音频测试集，用于风/雨/人声/音乐/混合/未知评估。
3. 若 Zipformer 在目标素材上的表现不足，是否批准新增 LiteRT 运行时验证 YAMNet。
4. 是否批准在同一已授权 B站读取中，将临时音频短暂交给本地分类适配器；不得额外下载或外传。
5. 是否需要保留云端音频理解作为未来可选能力；本轮不启用、不计入默认流程。

### 8.5 回退策略

- 新分类适配器默认关闭；缺失模型、权重校验失败、解码失败或分类不确定均返回 unknown。
- 关闭适配器后回到当前字幕/ASR/视觉读取路径，不改变已有行为。
- 不迁移持久状态，不产生数据库迁移，不影响原约定和发送链路。
- H05 read-start revision 围栏保持独立，不依赖某一个分类模型。

## 9. 最终状态

| 交付 | 状态 |
|---|---|
| Host / Life / B站调用链调查 | 完成源码核对 |
| 发现现有 AudioTagging 运行时 | 完成源码核对 |
| Zipformer / YAMNet / PANNs / Qwen / 云端模型比较 | 完成公开资料比较 |
| 已授权本地模型和素材检查 | 项目树未发现 |
| 真实本地分类准确率测试 | 未执行，缺少授权权重和真实素材 |
| Windows 实机资源测量 | 未执行，无可访问的目标主机 |
| 新依赖、模型下载、付费调用 | 均未执行 |
| 接入方案与回退策略 | 已提交 |
| 所有者决策 | 待批准 |
| 独立验收 | 待安排 |

本报告不是声学生产者，也不产生任何 verified-acoustic 证据。H05-R2 交付的是可执行的选型结论与验证方案；T05/T07 仍未放行。

## 10. 参考资料

### 项目固定源码
- [Life v2.8.7 Bilibili MCP](https://github.com/minedalang/dsh-dafeiyu-life/blob/v2.8.7/vendor/bilibili-mcp/mcp_server.py)
- [Life v2.8.7 ASR](https://github.com/minedalang/dsh-dafeiyu-life/blob/v2.8.7/lib/asr.py)
- [Life v2.8.7 audio handoff](https://github.com/minedalang/dsh-dafeiyu-life/blob/v2.8.7/lib/video-perception-handoff.mjs)
- [DSH Host pinned voice-input bundle](https://github.com/deepseek-ai/deepseek-harness/blob/117cb77b465be1c91f2d2c3010c2a4cbfe15aa28/packages/experimental/voice-input-bundle/README.zh.md)
- [DSH Host pinned dependency lockfile](https://github.com/deepseek-ai/deepseek-harness/blob/117cb77b465be1c91f2d2c3010c2a4cbfe15aa28/pnpm-lock.yaml)
- [DSH Host pinned SenseVoice provider](https://github.com/deepseek-ai/deepseek-harness/blob/117cb77b465be1c91f2d2c3010c2a4cbfe15aa28/packages/experimental/speech-to-text-sensevoice/README.zh.md)
- [DSH Host pinned attachment behavior](https://github.com/deepseek-ai/deepseek-harness/blob/117cb77b465be1c91f2d2c3010c2a4cbfe15aa28/packages/attachment/attachment/README.zh.md)
- [sherpa-onnx v1.13.8 Node Zipformer example](https://github.com/k2-fsa/sherpa-onnx/blob/v1.13.8/nodejs-addon-examples/test_audio_tagging_zipformer.js)
- [sherpa-onnx Zipformer AudioSet training PR #1421](https://github.com/k2-fsa/icefall/pull/1421)
- [sherpa-onnx official pretrained AudioTagging models](https://k2-fsa.github.io/sherpa/onnx/audio-tagging/pretrained_models.html)
- [Zipformer-small model repository and Apache-2.0 declaration](https://huggingface.co/k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15)

### 模型、运行时和许可
- [YAMNet model details](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet)
- [YAMNet LiteRT model card](https://www.kaggle.com/models/google/yamnet/frameworks/tfLite)
- [PANNs LiteRT model, benchmark and weight license](https://huggingface.co/litert-community/PANNs-CNN14-AudioSet-LiteRT)
- [LiteRT Windows / Python install](https://developers.google.com/edge/litert/overview)
- [sherpa CED model license discussion](https://github.com/k2-fsa/sherpa-onnx/issues/2674)
- [AudioSet ontology](https://research.google.com/audioset/ontology/)
- [T07 S01 simulation-only materials manifest](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/cab861f43a0a0f3b0368a6c9a377a659177baa78/docs/fixtures/t07/materials/s01-materials.manifest.json)

### 高能力音频理解
- [Qwen3-Omni model card](https://huggingface.co/Qwen/Qwen3-Omni-30B-A3B-Captioner)
- [OpenAI Audio Understanding API](https://developers.openai.com/api/docs/guides/audio-understanding)
- [OpenAI API pricing](https://developers.openai.com/api/docs/pricing)
