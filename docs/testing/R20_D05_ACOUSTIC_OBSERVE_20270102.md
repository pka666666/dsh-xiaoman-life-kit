# R20-D05-ACOUSTIC-OBSERVE｜声学感知原型

- 任务会话名：`R20-D05-ACOUSTIC-OBSERVE｜声学感知原型`
- 日期：2027-01-02
- 基线固定独立报告：`cfc92e0471eb34c3cd928d5e9c2ccf903e3f2eba`（R19-V05 声学轻量验收）
- 交付测试分支：`r20-d05-acoustic-observe`
- 范围：独立、可运行、非产品声学观察原型；单次小规模真实 Windows 功能运行测试
- 结论：**原型功能验收 28/28 通过**。这是一份独立原型与功能测试报告，**不是新的准确率测试、不是 T05 解除依据，也不构成可信声学证据**。

## 1. 结论与边界

本轮停止重复大规模声学准确率测试，按任务卡完成独立原型：

1. 复用现有 `ced-tiny-int8` 模型、固定 AudioSet 标签与已安装的 `sherpa-onnx-node 1.13.8` 本地运行时。
2. 在既有获准 V3 素材中取 7 条做小规模真实 Windows 运行测试（6 条常规观察 + 1 条两窗口取消/关闭样本），不扩大素材规模、不做人工听审。
3. 雨声、风声只输出“疑似……（探索性观察）”；音乐、水声、语音、机械声及其他轴恒为 `unknown`。低于冻结阈值或无法确认时返回 `status=unknown`、`candidates=[]`。
4. 完成默认关闭、取消（预取消与窗口间取消）、关闭时任务回退、异常输入、完整性失败、超时失败回退、工作进程退出与零落盘测试。
5. 未接入生产代码，未修改锁定设计、`scripts/h05-r5/`、`lib/sound-sense/`、`shared/`、生产入口或 `management/status`。
6. 本轮未安装新运行时、未下载任何权重、未发起网络请求、未写入长期记忆/分享队列/封存系统，也未发送 PR 评论、@ 或重复通知。

原型输出只包含 `exploratory-suspect`（`confirmed=false`）候选与 `unknown` 状态，不包含可信声学产物、证明、回执、音乐真值或 `evidenceId` 一类字段。

## 2. 冻结资产与策略

| 项目 | 冻结值 | 来源/校验 |
|---|---|---|
| 模型 | `ced-tiny-int8`，`model.int8.onnx` SHA-256 `73aa22e783115f6a4ae169b36089907e07d0fd44795595eddea9c1bfc74cc945` | R18/R19 既有模型；父进程与工作进程每次观察前重算 SHA-256，不匹配即 `unknown` |
| 标签 | `class_labels_indices.csv` SHA-256 `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429` | 527 行固定标签；校验索引、名称唯一性与固定标签组存在性 |
| 运行时 | `sherpa-onnx-node 1.13.8` + `sherpa-onnx-win-x64 1.13.8` | 使用本机既有安装目录，父进程只读版本元数据，原生运行时仅在短生命周期工作进程中加载 |
| 窗口 | 10 秒窗、5 秒步长、单线程 | 与固定 runner 一致；不提供窗口/线程调参入口 |
| 雨声阈值 | `0.05759272` | R19 隔离重校准后冻结；本轮不调阈值 |
| 风声阈值 | `0.00100324` | R19 隔离重校准后冻结；本轮不调阈值 |
| 标签组 | rain：`Rain`、`Raindrop`、`Rain on surface`；wind：`Wind`、`Wind noise (microphone)`、`Rustling leaves` | 与固定 runner 标签组一致 |
| 平台 | Windows x64、Node `v22.23.2` | 非 Windows x64 或版本不符直接 `unknown` 回退 |

分类路径只读取 `rain` 与 `wind` 两个固定标签组；音乐、水声、语音、机械声、其他五轴不参与候选生成，在结果中恒为 `unknown`。当雨、风两组都越过各自冻结阈值时同时列为探索性候选，不做额外抑制规则，也不改写阈值。

## 3. 原型结构与运行方式

证据目录：`docs/testing/evidence/r20-d05-acoustic-observe/`

| 文件 | 说明 |
|---|---|
| `prototype/acoustic-observer.mjs` | 独立可运行原型（仅 Node 内置模块；不导入仓库产品代码或 runner） |
| `tools/run-real-windows-test.mjs` | 真实 Windows 一次性功能测试驱动，输出脱敏聚合 JSON |
| `tools/write-guard.mjs` | 零写盘预加载守卫；只读放行，拦截并计数文件写入尝试 |
| `results/real-windows-run-summary.json` | 本次真实运行的真实聚合结果（无素材 ID、路径、哈希） |
| `SHA256SUMS.txt` | 原型、工具与结果文件校验和 |

原型行为：

- **默认关闭**：未显式传入 `--enable-exploratory`（或 `enabled: true`）时直接返回 `status=unknown`、`reason=disabled-by-default`，不读取模型、标签、运行时或音频，不启动工作进程。
- **一次观察一个短生命周期工作进程**：父进程做输入与完整性预检，随后 `fork` 工作进程；工作进程再次校验模型/标签哈希，只读加载 WAV、计算并 IPC 返回纯数值结果后等待确认退出。父进程从不加载原生 `AudioTagging`，因此关闭、取消、超时或异常后不残留原生句柄；工作进程退出即释放全部原生内存。
- **有界与单飞**：同一实例同时只允许一个活动观察；上限 120 秒音频、窗口数上限 16、默认超时 5000 ms；并发调用返回 `unknown/busy`。
- **异常与失败回退**：空路径、非字符串、文件不存在、目录路径、解码失败、非 16 kHz、短于 0.1 秒、超长、非有限样本、模型/标签缺失或哈希不符、运行时不可用、超时、取消、引擎关闭、工作进程崩溃/协议错误，全部返回 `unknown` 且 `candidates=[]`，不抛未处理异常，不返回部分窗口结果。
- **取消与关闭**：预取消不启动工作进程；窗口间取消/关闭通过 IPC 发送 `cancel`，工作进程在下一个窗口前干净退出；若 150 ms 内未退出则强杀并等待退出事件；`close()` 可重复调用，关闭后观察返回 `unknown/engine-closed`。
- **零落盘**：原型运行时只使用 `existsSync`、`readFileSync`、`statSync`；不引用写文件 API、不联网、不接触记忆/分享/封存模块。结果 `retention=none`、`productionEligible=false`；CLI 只向 stdout 输出单行 JSON。

## 4. 真实 Windows 单次小规模运行结果

运行日期：2027-01-02；环境：Windows `10.0.26100` x64、20 逻辑核、约 31.8 GiB 内存、Node `v22.23.2`、`sherpa-onnx-node 1.13.8`。输入为既有获准 V3 素材中 7 条质量通过 WAV（全部 16 kHz 单声道；不持久化 ID、路径、哈希），测试只验证功能行为，不计算新准确率。

### 4.1 常规观察（6 条）

| 槽位 | 预期 | 实际状态 | 候选 | 音乐轴 | 窗口 | 通过 |
|---|---|---|---|---|---|---|
| `approved-rain-a` | 仅疑似雨 | `exploratory-observation` | `rain`（conf=0，探索性） | `unknown` | 1/1 | 是 |
| `approved-wind-a` | 仅疑似风 | `exploratory-observation` | `wind`（conf=0，探索性） | `unknown` | 1/1 | 是 |
| `approved-music-a` | 音乐保持未知 | `unknown` / `no-exploratory-candidate` | 无 | `unknown` | 1/1 | 是 |
| `approved-water-a` | 水声保持未知 | `unknown` / `no-exploratory-candidate` | 无 | `unknown` | 1/1 | 是 |
| `approved-speech-a` | 语音保持未知 | `unknown` / `no-exploratory-candidate` | 无 | `unknown` | 1/1 | 是 |
| `approved-low-a` | 无探索性候选 | `unknown` / `no-exploratory-candidate` | 无 | `unknown` | 1/1 | 是 |

6 条常规观察全部满足：`schema=v1`、`mode=exploratory-non-retained`、`productionEligible=false`、`retention=none`、五轴全 `unknown`、无禁用字段、窗口完成数等于计划数、工作进程已退出且非强杀。纯音乐、水声、语音样本即使内部模型分数较高，也不产生雨/风候选或音乐真值。

### 4.2 取消、关闭、异常与失败回退

| 场景 | 实际结果 | 工作进程/窗口 | 通过 |
|---|---|---|---|
| 默认关闭 | `unknown/disabled-by-default`，不读模型 | 0 启动 | 是 |
| 关闭后调用（`close` 两次） | 首次 `alreadyClosed=false`、二次 `true`；观察 `unknown/engine-closed` | 0 启动 | 是 |
| 预取消（已 abort 信号） | `unknown/cancelled` | 0 启动 | 是 |
| 两窗口样本第 1 窗后取消 | `unknown/cancelled`；计划 2 窗、完成 1 窗、仅收到 1 次进度 | 1 启动/1 退出；干净退出，非强杀 | 是 |
| 空路径 / 不存在路径 / 目录路径 | `unknown/invalid-input`、`input-missing`、`input-not-file` | 均 0 启动 | 是 |
| 既有非音频文件 | `unknown/audio-unreadable`；无候选 | 1 启动/1 退出，无残留 | 是 |
| 模型哈希不符 | `unknown/model-integrity-failed` | 0 启动 | 是 |
| 标签哈希不符 | `unknown/labels-integrity-failed` | 0 启动 | 是 |
| 运行时目录不可用 | `unknown/runtime-unavailable` | 0 启动 | 是 |
| 超时 1 ms | `unknown/worker-timeout`；无候选 | 1 启动/1 退出；残留 0 | 是 |
| 任务活动时 `close()`（两窗口样本） | `unknown/engine-closed`；计划 2 窗、完成 1 窗；第二次关闭幂等；关闭后再观察仍 `engine-closed` 且不新增工作进程 | 1 启动/1 退出；非强杀 | 是 |

### 4.3 资源占用与释放

- 总计启动工作进程 **12** 个（6 常规 + 窗口间取消 1 + 非音频 1 + 超时 1 + 活动关闭 1 + 两个零落盘守卫 CLI 各 1），退出 **12** 个，存活 **0** 个；父进程活动工作进程数均为 0，所有退出均经 `process.kill(pid, 0)` 复核确认。
- 常规观察端到端墙钟耗时（含进程启动、哈希校验、读 WAV、模型加载、计算、IPC 与退出）：最小 `156.27 ms`、中位 `183.08 ms`、最大 `186.22 ms`。
- 工作进程模型加载：`69.27–72.48 ms`；原生计算：`3.39–25.25 ms`（10 秒窗约 25 ms）。
- 工作进程峰值 RSS 最大值：`88.29 MiB`。

### 4.4 零落盘与源码边界

- 用 `node --import write-guard.mjs` 同时守卫 CLI 父进程与工作进程，分别运行一次正常雨声观察与一次不可读文件回退：每次均收到 2 份守卫摘要（父+子），**写调用总计 0**；独立空工作目录与 `TEMP/TMP` 目录运行前后条目均为 **0/0**。
- 源码边界扫描：仅允许导入 `node:child_process`、`node:crypto`、`node:fs`、`node:module`、`node:os`、`node:path`、`node:perf_hooks`、`node:url`；`node:fs` 仅导入 `existsSync`、`readFileSync`、`statSync`；写 API 命中 0、网络 API 命中 0、结果禁用字段命中 0。
- 结果 JSON 经扫描不含绝对路径、主机名、素材 ID/哈希或 7–12 位连续数字；测试驱动的聚合结果文件是唯一由测试工具写出的证据文件，原型运行时本身不写任何内容。

## 5. 限制与未覆盖

- 这是独立非产品原型：仅支持 Windows x64、Node 22、16 kHz WAV；每次观察新起工作进程带来约 0.16–0.19 秒固定开销，换取确定性资源释放与取消隔离，不适用于高频连续推理。
- 雨/风仅是探索性疑似结果，阈值来自 R19 隔离重校准，不代表已通过新准确率验证；风声阈值很低，复杂音频可能同时触发雨/风候选，原型不做去重或业务决策。
- 音乐与其余非目标类别**按设计恒为 `unknown`**，不能据此宣称“无音乐”或“放行 T05”。
- 本轮真实运行未构造额外合成音频，因此“非 16 kHz / 过短 / 过长 / 非有限样本”分支由代码预检覆盖，未在本次 7 条既有 WAV 上单独实测；非音频文件已实测解码失败回退。
- 未做人工听审、未扩采、未重复准确率测试、未修改生产代码、锁定设计或 `management/status`、未发通知/评论/@。

## 6. 音乐识别专用模型建议（仅方案，未安装、未下载）

若后续要把音乐从 `unknown` 推进为可校准判定，CED-Tiny 的通用 AudioSet 标签不够，需要成熟专用音乐/语音/噪声分割模型。建议候选：**inaSpeechSegmenter 0.8.0**（INA / France）。

- **模型与接口**：`Segmenter(vad_engine='smn', detect_gender=False)` 使用 `SpeechMusicNoise` CNN 分割语音/音乐/噪声；官方说明歌唱声归入音乐，语音叠音乐/噪声会标为 speech。权重文件为 `keras_speech_music_noise_cnn.hdf5`（约 3.09 MB），由 `inaSpeechSegmenter/remote_utils.py` 从 GitHub `models` release 路径获取：`https://github.com/ina-foss/inaSpeechSegmenter/releases/download/models/keras_speech_music_noise_cnn.hdf5`。
- **许可证**：仓库代码与 `LICENSE` 为 MIT（Copyright INA / David Doukhan），PyPI 0.8.0 元数据 `License: MIT`。`models` release 资产未单列独立权重许可文件，正式引入前需由项目所有者/法务确认权重再分发与使用条款，并写入许可证台账。
- **依赖**（PyPI 0.8.0 / `setup.py`）：Python `>=3.8`（README 标注测试范围 3.8–3.13）；`numpy`、`pandas`、`scikit-image`、`pyannote.core`、`matplotlib`、`Pyro4`、`pytextgrid`、`soundfile`、TensorFlow/Keras、`onnxruntime`；非 macOS 平台 `setup.py` 默认声明 `tensorflow[and-cuda]` 与 `onnxruntime-gpu`，对无 CUDA 的 Windows 机器不合适；`ffmpeg` 仅用于 CLI 任意格式解码，16 kHz WAV 可直接由 `soundfile` 读取。
- **本地适配方案（未来获批后执行，本轮不做）**：
  1. 独立 Python 3.11 或 3.12 虚拟环境（避免采用尚未有稳定 TensorFlow 轮子的解释器），锁定 CPU 版 TensorFlow/Keras 与 `onnxruntime` CPU 轮子及所有传递依赖哈希；用 `--no-deps` 安装 `inaSpeechSegmenter==0.8.0`，不拉取 CUDA 依赖，不污染 Node 运行时。
  2. 作为独立 sidecar 工作进程接入同一取消/超时/退出监管模型；输入沿用现有 16 kHz 单声道 WAV，`detect_gender=False`、`batch_size=1`，按 10 秒窗输出音乐时长占比，仅作诊断；在完成独立校准前音乐轴仍保持 `unknown`，不改 CED-Tiny 雨/风原型结果。
  3. 预取阶段在离线缓存目录固定 wheel 与权重 SHA-256，关闭运行时 `get_remote` 自动下载（预置缓存路径），记录 NOTICE/许可证台账与 SBOM；本轮不下载、不安装。
  4. 复用既有隔离校准/测试切分（不扩采、不人工听审），仅在隔离校准切分上选音乐阈值，再在测试切分验收；重点覆盖弱增益 −18/−24 dB、混合场景与 speech-over-music 语义。未达到预先约定的召回/精确率门限前，音乐输出继续为 `unknown`，T05 不放行。
  5. 任何未来集成需单独任务卡与确认流程，不延续本轮原型为生产入口。

## 7. 复现与交付

原型最小调用（无副作用，输出单行 JSON）：

```text
node docs/testing/evidence/r20-d05-acoustic-observe/prototype/acoustic-observer.mjs --input <sample.wav>
node docs/testing/evidence/r20-d05-acoustic-observe/prototype/acoustic-observer.mjs --enable-exploratory --model-dir <ced-tiny-int8-dir> --runtime-dir <sherpa-runtime-dir> --input <16k-mono.wav>
```

真实测试驱动（参数全部由 CLI 传入，不写入结果文件）：

```text
node docs/testing/evidence/r20-d05-acoustic-observe/tools/run-real-windows-test.mjs --prototype <prototype.mjs> --model-dir <model-dir> --runtime-dir <runtime-dir> --rain-a <wav> --wind-a <wav> --music-a <wav> --water-a <wav> --speech-a <wav> --low-a <wav> --multi-window <wav> --non-audio <existing-non-audio-file> --out <aggregate-result.json>
```

本次运行聚合结果：`overallPass=true`、`totalChecks=28`、`passedChecks=28`、`failedChecks=0`；结果文件 `docs/testing/evidence/r20-d05-acoustic-observe/results/real-windows-run-summary.json`。原型文件 SHA-256：`f5aca70917a0a76c0973b3b41321e4cfb630307e9e21161e0bd99e644be4cd5e`（完整文件校验见 `SHA256SUMS.txt`）。

交付文件已提交至测试分支并做远端 API 回读校验；未修改产品代码、锁定设计或 `management/status`，未发 PR 评论、未 @、未重复通知。

## 8. 外部资料

- inaSpeechSegmenter 仓库与 README：`https://github.com/ina-foss/inaSpeechSegmenter`
- inaSpeechSegmenter LICENSE（MIT）：`https://github.com/ina-foss/inaSpeechSegmenter/blob/master/LICENSE`
- inaSpeechSegmenter 远程权重表：`https://github.com/ina-foss/inaSpeechSegmenter/blob/master/inaSpeechSegmenter/remote_utils.py`
- PyPI 0.8.0 元数据：`https://pypi.org/project/inaSpeechSegmenter/0.8.0/`
- 模型资产列表：`https://github.com/ina-foss/inaSpeechSegmenter/releases/tag/models`
