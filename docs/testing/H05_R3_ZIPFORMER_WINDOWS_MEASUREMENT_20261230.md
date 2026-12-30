# R4-H05-R3：Zipformer-small 本地声学分类实测与接入可行性

日期：2026-12-30  
任务：R4-H05-R3  
代码基线：C05d / PR #38 HEAD 0e688538f9339c6563e923e1a8ae7a27295f6ce2  
设计基线：XM-20261229-A  
候选分支：codex/r4-h05-r3-zipformer-isolated-20261230

> 本报告记录真实 sherpa-onnx AudioTagging 推理的 Windows 隔离验证。不得将模型对本轮原创合成刺激的识别成绩等同于真实自然环境准确率。自然田野录音和所有者提供的素材未出现在本轮工作区，因此这两类证据仍缺失。

## 1. 授权、范围与边界

management/status 已登记所有者在 2026-12-30 批准：
- 下载 Zipformer-small INT8 模型、标签及必要许可文件；
- 复用现有 sherpa-onnx-node@1.13.8；
- 使用合法素材和本地原创音频开展隔离验证；
- 开展 Windows 性能与分类测试。

仍未批准：生产接入、真实 B 站读取、其他模型运行时、付费/云端音频理解、外部音频传输、改变自主生活节律或模型策略。

本候选严格只新增隔离测试脚本、测试工作流和本报告：
- 不改 overlay/、Life 入口、共享装配、T04/T05 核心接口、发行补丁或生产配置；
- 不把模型权重、标签、生成 WAV 或运行结果写入 Git；
- 模型和音频仅存放在 Windows runner 临时目录，结果工件不包含模型和 WAV；
- 不下载模型自带 test_wavs；
- 不访问 B 站、生产账号或真实媒体；
- 不发送任何音频到外部服务；
- 不调用云端模型或付费 API；
- 不合并、不部署、不放行 T05/T07。

## 2. 固定模型资产与运行时

### 2.1 模型资产

| 项目 | 固定值 |
|---|---|
| 仓库 | k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15 |
| Revision | c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95 |
| 权重 | model.int8.onnx |
| 模型 SHA-256（上游 Xet 元数据） | 69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c |
| 标签 | class_labels_indices.csv |
| 标签 SHA-256 | 首次 Windows 下载时实算，待 CI 结果回填 |
| 许可证 | 模型卡声明 Apache-2.0；本轮同时下载模型卡 README 和 Apache 2.0 正文 |
| 模型仓库独立 LICENSE 文件 | 未发现；模型卡有 license: apache-2.0 声明 |
| 模型自带示例音频 | 未下载 |

固定模型 revision 与上游模型文件 SHA 来自 Hugging Face 的固定文件页；下载脚本会再次计算本地 SHA，并对模型权重强制比对上游 SHA。标签 SHA 由 Windows 下载后的实际字节计算并写入 assets-manifest.json。

### 2.2 运行时

复用 DSH Host 0.3.0-rc.5 固定的 sherpa-onnx-node@1.13.8。Host 锁文件固定该包及 Windows x64 可选原生包的完整性摘要。Windows runner/所有者本机在临时目录创建 package.json 与 package-lock.json，安装相同版本的 npm 包；脚本核验包名、版本，并逐一比对 package-lock 中两个 tarball 的 SHA-512 integrity 与 Host 锁文件固定值，不修改项目或生产依赖清单。

此做法验证的是固定 Node 原生运行时在 Windows x64 runner 上可执行，不证明 DSH Host 进程内已经接通分类服务。

## 3. 测试素材与划分

本轮未发现可供执行环境读取的所有者本地音频附件，也未取得可直接下载且许可文件可固定的真实田野录音。因此使用本地原创确定性音频生成器和 Windows SAPI 语音合成，不把它们冒充真实现场录音。为后续所有者素材留有 H05_R3_OWNER_AUDIO_MANIFEST 入口：每条本地 WAV 必须声明许可、人工标签复核（humanReviewed: true）、校准/测试 split 和 SHA-256；脚本验证后仅复制到本地临时目录，不上传原始音频。

| 类别 | 素材来源 | 目标 |
|---|---|---|
| 风声 | 本地原创低频调制噪声/阵风信号 | Wind |
| 雨声 | 本地原创宽带噪声及随机雨滴瞬态 | Rain / Raindrop |
| 流水 | 本地原创滤波水流噪声及气泡瞬态 | Water / Stream / Gurgling |
| 人声 | Windows SAPI 本地合成的不同文本和语速 | Speech / Conversation |
| 音乐 | 本地原创旋律、和弦与谐波 | Music / Musical instrument |
| 其他环境声 | 本地原创键击/短瞬态序列 | Typing 等环境事件 |
| 未知 | 白噪声、数字静音 | 未知/拒绝 |
| 混合 | 风+雨、雨+语音、风+音乐、雨+弱音乐 | 多标签及弱背景音乐 |
| 低质量 | 削波、极低电平、短于 1 秒的样本 | 质量门禁与 unknown |

### 3.1 校准集与独立测试集

- 校准和测试使用互不重叠的确定性随机种子及独立文件 ID；数据集构建脚本还会拒绝重复 ID 和重复 WAV SHA-256，防止同一音频字节跨校准/测试泄漏。
- 在加载模型前解析 class_labels_indices.csv，核对每个目标分组至少匹配一个实际 display_name，并在 summary 中记录匹配/缺失标签；不允许标签名不匹配时静默输出全零分数。
- 每个类别的阈值只从 calibration 行选取；测试集只用于一次性报告。
- 阈值选择规则：在校准集 precision 不低于 0.90 的候选阈值中，选择 recall 最高者；没有满足条件的阈值则该类别不建立可用阈值。**0.90 仅为本轮探索性诊断门槛，不是所有者批准的正式阈值或接入验收标准。**正式阈值和可接受漏检率仍须由所有者另行批准。
- 测试集单独计算 precision、recall、F1、FPR/FNR、TP/FP/FN/TN、混淆矩阵、PR-AUC 和 average precision，并对原始类别分数计算 Brier score、ECE 和 10-bin reliability diagnostics。Brier/ECE 仅是目标素材上的诊断，不把模型原始分数直接当成校准概率；输出分别记录测试置信样本数和校准样本数。
- 混合音频的每个预期类别分别计分，不要求模型只给一个 Top-1；将人工标签 stream 统一映射到模型分组 water 后再计算多标签命中率。
- 弱背景音乐按相对背景电平 -12、-18、-24、-30、-36 dB 分层，逐层输出检出数、漏检数、recall 和 miss rate。
- 另外比较 0.5、2、5、10、20 秒音频及仅在独立测试集上计算的 10 秒窗口/5 秒步长（50% 重叠）局部结果；专门生成前半段风声、后半段音乐和前风后音乐样本，检查时间覆盖变化。

所有非语音刺激和音乐均为本地原创合成音频；语音由 Windows 系统 SAPI 本地生成。没有下载第三方或受版权保护的音乐，也没有使用模型自带示例 WAV。

**重要限制：** 这是对真实分类器执行的真实推理，但当前素材集仍以合成刺激为主。它能检验模型 API、可重复性、类别分数、混合和低质量拒绝路径；不能证明模型在自然风、真实雨声、真实流水、真实人声和真实录制弱背景音乐上的泛化准确率。取得所有者提供的真实合法素材后，应增加一轮独立现场素材验证，不得把本轮成绩外推。

## 4. 质量门禁与 unknown 规则

质量检查仅用于拒绝不可用输入，不承担声音分类职责：
- 输入采样率必须为 16 kHz；
- 单声道 PCM16；
- 小于 1 秒；
- RMS 低于 -66 dBFS；
- 削波样本比例超过 1%。

任何一项失败都保持 unknown。模型仍对该样本运行并保留原始分数，以便分析误判，但质量门禁不接受它形成候选标签；所有质量门禁拒绝的测试样本也计入 unknown 拒绝率。

分类阈值仅用于输出“候选检测到”或 unknown。没有“未检测到 Music = 没有音乐”的负向推断；报告中 noMusicConclusionEmitted 必须保持 true。任何低置信度、无阈值、混合冲突、质量不足或未知声音均不能产生 verified-acoustic。

## 5. Windows 测试环境与资源测量

专用 GitHub Actions job 使用 windows-latest，与常规项目 Windows CI 分离；候选分支工作流配置了该分支 push 和 pull_request 触发。当前连接未成功派发有效 job，故不把空 workflow run 记作实测。runner 记录 Windows 版本、CPU 型号、逻辑核数、物理内存、Node 版本和架构。

对 numThreads=1/2/4 分别启动独立 Node 子进程，避免不同模型实例的内存互相污染，记录：
- npm 安装的 sherpa-onnx-node 与 sherpa-onnx-win-x64 实际包名、版本及 tarball SHA-512；每个 worker 推理前重新核验模型与标签 SHA-256；
- 模块加载时间、模型初始化时间及合计冷启动时间；
- 标准 10 秒样本热启动 p50/p95、RTF p50/p95；
- 全数据集推理时间、每次 CPU 时间及 RTF；
- 当前 RSS、采样峰值 RSS、进程 maxRSS；
- 模型/标签/许可目录、运行时 node_modules、音频测试目录的实际磁盘占用；
- 单核等效 CPU 百分比及按机器逻辑核归一化百分比；
- 同一模型连续 20 次推理后的 RSS 增长；
- 0.5–20 秒时长和 5 秒窗口输出；
- 非法输入异常后是否还能成功执行下一条合法推理；
- 同步推理期间通过独立 worker 进程硬终止的取消与资源释放情况；同时检查 AudioTagging/OfflineStream 是否暴露显式 close/destroy。

sherpa-onnx-node 的 Node AudioTagging 包装层是同步 compute()，没有合作式 Abort/Cancel API。基准记录 AudioTagging/OfflineStream 的全部原型方法，并列出 close/destroy/dispose/free/delete/release 等显式释放候选；在真实 Windows 结果返回前不假定存在可调用的释放 API。故取消试验只验证隔离 worker 进程硬终止，不能宣称原生推理支持协作取消。进程退出后由操作系统回收该进程资源。

### 5.1 当前执行结果与未执行项

本轮没有获得可用的 Windows runner 作业。PR 分支的 GitHub Actions 尝试生成了 [push workflow run #1005](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52734960324)、[#1007](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52735140205)、[#1031](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52738757003)、[#1034](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52739135305)、[#1035](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52739217904) 和 [#1091](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52744024992)，每个 run 的 job 列表均为空；PR 事件也没有返回可用 workflow run。空 run 不构成测试通过。本轮没有通过 Actions 下载模型或执行 Windows 原生推理。

当前实际执行环境：Linux x86_64 容器，Node v22.16.0，5 个逻辑 CPU，容器可见内存约 5.81 GiB。它不是 Windows，且低于本测试脚本要求的 Node 24；因此不能加载 Windows x64 sherpa 原生包，也不能替代目标 Windows 性能数据。

已完成的有限 smoke test：仅执行 generate-audio.mjs，在 Linux 本地生成 76 个原创 WAV（26 calibration、49 test、1 support），合计 26,483,344 bytes（25.26 MiB）；76 个文件 SHA-256 全部唯一。首次检查发现极低雨声样本经 PCM16 量化后变成了全零静音，与静音样本哈希重复；已把合成信号幅度从 0.00002 调整为 0.001，重跑测得该 10 秒样本 RMS 为 -82.47 dBFS、峰值 0.000732，仍低于 -66 dBFS 质量门禁，因此应返回 unknown。这个结果只验证素材生成和量化/质量门禁，不是模型分类结果。该步骤不包含模型推理、SAPI 语音、混合数据集、模型下载或分类准确率结果。

| 项目 | 当前状态 |
|---|---|
| Zipformer 权重下载 | 未执行；上游 revision/SHA 已固定，未产生本地权重文件 |
| 标签下载及 SHA-256 | 未执行 |
| Windows sherpa 原生运行时加载 | 未执行 |
| 风/雨/流水/语音/音乐真实模型分类 | 未执行 |
| 混合与弱背景音乐漏检 | 未执行 |
| 1/2/4 线程性能 | 未执行 |
| 峰值内存、CPU、RTF、p50/p95 | 未执行 |
| 取消/异常/重复调用稳定性 | 未执行 |
| 所有者工作站本机性能 | 未执行；本轮没有访问所有者 Windows 工作站 |

为使所有者能在真实 Windows 主机上完成已授权实测，已增加 scripts/h05-r3/run-local.ps1、README.md 和可选 owner-audio-manifest.example.json；本地脚本仅允许清理专用 xiaoman-h05-r3 临时目录，拒绝根目录、重解析点/联接目录，并校验 Windows x64 与 Node x64；每条所有者 WAV 必须附人工标签复核声明。取消 worker 最多等待 120 秒模型初始化，区分初始化超时与真正进入 compute 后的硬终止。脚本只在临时目录下载模型/标签/许可证、安装固定 sherpa-onnx-node@1.13.8、生成原创音频、执行分类和输出原始结果；不会修改项目依赖或上传音频。

## 6. 正式接入可行性判定规则

只有当独立测试集上的风、雨、流水、人声、音乐及混合表现满足所有者批准的目标阈值，且弱背景音乐漏检、unknown 拒绝、Windows 资源和取消回退均有足够证据，才建议进入后续接入设计。当前 R3 本身不执行接入。

若分类表现不足：
- 不自动安装 YAMNet、PANNs 或 LiteRT；
- 不新增第二个模型运行时；
- 只提交实测差距、失败样本与代价，等待所有者另行决定；
- 当前能力继续保持 unknown，不使用标题、字幕、ASR 或音量阈值补足。

若未来获准接入，建议复用同一次已授权读取中的临时音频，不能再次下载视频；本地适配器只返回原始多标签分数、时间窗口、音频摘要、覆盖和 unknown 原因。它不得拥有约定、记忆、调度、权限、发送或留存决定权；H05 read-start 绑定和 agreement ID/revision 围栏仍由原有职责维护。适配器默认关闭，缺失模型、SHA 不符、解码失败、取消或未知时回退为 unknown，不增加后台常驻或额外模型调用。该接入需要另行批准，本轮不修改接口或设计。

## 7. 可复现执行

若候选分支 push / Windows Actions job 可用，runner 自动执行以下步骤；若 Actions 仍无法创建 job，所有者可在 Windows PowerShell 5.1 中执行 scripts/h05-r3/run-local.ps1：

1. node scripts/h05-r3/download-assets.mjs
2. 在临时 runtime 目录创建仅含 private:true 的 package.json，再运行 npm install --prefix H05_R3_RUNTIME_DIR --no-save --no-audit --no-fund --package-lock=true sherpa-onnx-node@1.13.8；推理前比对 package-lock 中 sherpa-onnx-node 与 sherpa-onnx-win-x64 的 tarball integrity 和 Host 锁文件固定 SHA-512
3. node scripts/h05-r3/generate-audio.mjs
4. scripts/h05-r3/generate-speech.ps1
5. node scripts/h05-r3/prepare-mixes.mjs
6. node scripts/h05-r3/run-benchmark.mjs

模型权重只保留在 runner 临时目录；模型自带测试音频不下载；所有结果工件只保留 30 天。任何测试失败均保留失败日志和部分结果，不得把未完成步骤写成通过。

## 8. 参考与固定来源

- [R2 选型报告（C05d）](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/0e688538f9339c6563e923e1a8ae7a27295f6ce2/docs/testing/H05_R2_ACOUSTIC_MODEL_SELECTION_20261230.md)
- [固定 Zipformer-small 模型仓库](https://huggingface.co/k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15/tree/c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95)
- [固定 INT8 模型文件与上游 SHA-256](https://huggingface.co/k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15/blob/c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95/model.int8.onnx)
- [固定标签文件](https://huggingface.co/k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15/blob/c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95/class_labels_indices.csv)
- [sherpa-onnx v1.13.8 Node AudioTagging 示例](https://github.com/k2-fsa/sherpa-onnx/blob/v1.13.8/nodejs-addon-examples/test_audio_tagging_zipformer.js)
- [sherpa-onnx v1.13.8 Node AudioTagging API](https://github.com/k2-fsa/sherpa-onnx/blob/v1.13.8/scripts/node-addon-api/lib/audio-tagg.js)
- [DSH Host 固定依赖锁文件](https://github.com/deepseek-ai/deepseek-harness/blob/117cb77b465be1c91f2d2c3010c2a4cbfe15aa28/pnpm-lock.yaml)

## 9. 当前结论

本轮只完成测试框架、模型仓库 revision/权重 SHA 固定、运行时版本及 tarball integrity 固定、Windows 本地执行脚本和原创合成音频生成 smoke test；没有下载权重，没有生成实际标签 SHA-256，没有执行 sherpa 模型推理，没有真实分类准确率或 Windows 性能测量。合成素材不替代真实田野录音。

**当前推荐：暂不推荐 Zipformer-small 正式接入；仅保留为隔离测试候选。** 这是因为真实 Windows 推理、自然环境录音及弱背景音乐证据尚缺失，不代表已经证明模型表现不佳。目前没有任何真实环境声音类别可以被认定为可靠的 `verified-acoustic` 证据。所有实际场景仍应保持 unknown，尤其是弱背景音乐低分、混合冲突、低质量/短片段、覆盖不足、标签未匹配或缺少独立验证素材时。

下一步需要在所有者 Windows 主机上执行 run-local.ps1，先固定实际标签 SHA-256，再用所有者提供的合法本地素材补做独立现场验证。未完成上述测试前，不批准正式接入，也不能产生 verified-acoustic 证据；实际 CPU/RAM/延迟影响目前未知。若未来另行批准接入，必须保持默认关闭、复用同一次读取的临时音频、禁止重复下载媒体，缺模型/异常/取消/未知一律回退 unknown，不增加后台常驻。

T05/T07 不放行；PR 保持 Draft，不合并、不部署。
