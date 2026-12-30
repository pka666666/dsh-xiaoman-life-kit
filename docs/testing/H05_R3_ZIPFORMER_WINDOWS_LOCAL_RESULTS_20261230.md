# R4-H05-R3-WIN：Zipformer-small 本地 Windows 隔离实测报告（2026-12-30）

任务编号：R4-H05-R3-WIN（任务卡见 `management/status` 分支 `docs/current/management/PROJECT_PROGRESS.md`，2026-12-30 21:57 +08 的 `d9f74f2a5eca6387e56a93e23bda3b43d75c2929`）。
被测候选：PR #39 Draft，分支 `codex/r4-h05-r3-zipformer-isolated-20261230`，HEAD `f9a239b717c1022727f251c9f3886dd7ffbff3c1`（未修改）。
证据与日期：本地 Windows 工作站实测，2026-12-30（Asia/Shanghai）。

## 0. 结论（先说结果）

**暂不推荐接入**（不进入生产路由、生活节律或真实音频链路）。本机 Windows 隔离推理确实可以跑通，两轮完整运行 exit 0；但现有证据只覆盖原创合成音频、Windows SAPI 合成语音和由其派生的混合音频，**没有自然录音或所有者提供的合法素材**。在这个范围内：

- 只有三类显示出可复现的初步识别信号，且都不是生产级"可靠"：
  - **Windows SAPI 合成人声**：单独 6/6 召回，测试集人声组 precision 1.0、recall 0.8、F1 0.8889；带合成雨声时 2/4 过阈值。仅一个声音（Microsoft Huihui Desktop，zh-CN 女声朗读英文文本），不代表自然语音、中文语音、远场或多说话人。
  - **原创合成音乐（无背景）**：6/6 召回，Music 分数 0.80–0.83；但整体音乐组 recall 仅 0.25、F1 0.40。带合成风时 1/4 过阈值；相对雨声 −12 到 −36 dB 的 20 条弱背景音乐 **全部漏检（0/20）**。
  - **原创合成水流**：6/6 召回，precision 1.0、F1 1.0；但 water 组原始分数只有 0.16–0.39，模型 top-1 是 Pink noise/White noise 而非水声标签，且没有自然流水/瀑布素材。
- **风声、雨声、其他环境声（other）**：校准集上找不到任何阈值能达到 >=0.90 精确率且 TP>0，阈值均为 `null`，因此测试集中这三组**全部保持 unknown**。合成风被模型输出为 White noise/Pink noise/Static/Noise，合成雨为 Static/White noise/Noise；这些场景的 Wind/Rain/Other 组分数均为 0（见 §6 的 top-5 截断说明）。
- **弱背景音乐漏检风险非常高**：5 档（−12/−18/−24/−30/−36 dB）每档 4 条共 20 条，20/20 未检出；Music 甚至没有进入模型返回的前 5 个标签。低 Music 分数绝不能解释为"没有音乐"。
- **运行负载**：单 worker 进程模型加载后常驻约 0.55–0.61 GiB；10 秒片段单次 compute 的 p50 为 68–134 ms、p95 为 76–159 ms（取决于线程数与轮次）；1/2/4 线程分别约占用 1/2/4 个逻辑核（机器归一化约 5%/10%/20%）；冷启动约 0.44–0.55 s。
- **稳健性风险**：空样本、未送入波形的空流、仅 1 个采样点的流会让原生进程直接崩溃（退出码 `0xC0000409`），不是 JS 可捕获异常；必须在前置质量门控中拒绝这类输入。缺失/损坏 WAV 抛 JS `TypeError` 后可恢复；NaN 样本不抛错但返回 NaN 概率。
- **未验证**：自然风雨/流水/环境声泛化、真实音乐与背景音乐、自然语音、中文、远场/麦克风、音频 >20 秒、长时间内存稳定性、并发、真正冷缓存启动。本报告不构成 T05/T07 或任何生产接入的验收证据。

## 1. 范围、基线与可追溯性

- 管理规则：`origin/main` `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51` 的 `AGENTS.md`、`docs/current/management/开发须知.md`、`docs/current/management/PROJECT_PROGRESS.md`；任务卡取自 `management/status` `d9f74f2a5eca6387e56a93e23bda3b43d75c2929`。
- 候选：PR #39，head `f9a239b717c1022727f251c9f3886dd7ffbff3c1`，base 分支 `codex/r4-h05-acoustic-probe-20261230`，Draft。开工 fetch 的 head SHA 与收尾核对一致。
- 在全新独立 worktree（detached HEAD 于上述 SHA）中运行；运行后 `git status --porcelain` 为空，**候选代码未被修改**。
- 测试目录：全新的独立临时目录，末级目录名 `xiaoman-h05-r3`，运行前不存在；runner 仅清理其 `audio`、`results`、`model`、`runtime` 四个子目录（运行前核对绝对路径与重解析点保护）。
- 未接入真实 B 站或生产环境；未改生活节律、产品功能、Host、生产配置或全局依赖；未新增推理运行时；未调用付费/云端服务；未向外部服务传输音频；未合并/部署；未更新 `management/status`；未宣告 T05/T07 通过。
- 本报告与脱敏证据存放于新证据分支 `codex/h05-r3-win-evidence-20261230`（基于 `f9a239b` 追加提交，仅改 `docs/`），候选分支本身保持 `f9a239b`。

## 2. 环境

| 项目 | 实测值 |
|---|---|
| 操作系统 | Microsoft Windows 11 家庭中文版，版本 10.0.26100，build 26100（worker 报告 `osRelease=10.0.26100`，win32/x64） |
| Windows PowerShell | 5.1.26100.1591，Edition Desktop（`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`） |
| CPU | Intel(R) Core(TM) i5-14600KF，14 物理核 / 20 逻辑处理器（Node `os.cpus().length=20`） |
| 内存 | 34,138,931,200 字节（31.79 GiB） |
| Node | v24.22.3，x64（复用 DSH primary runtime 的 node.exe，未做全局安装） |
| npm | 11.21.3（隔离解压使用；首次尝试 12.2.3 失败，见 §3）；本机原本 npm 不在 PATH |
| 推理运行时 | `sherpa-onnx-node@1.13.8` + `sherpa-onnx-win-x64@1.13.8`，仅安装在测试目录 `runtime` 下 |
| 依赖完整性 | 与 DSH Host 0.3.0-rc.5 锁定 pnpm-lock 一致（见 §4） |
| 网络用途 | 仅下载固定模型/标签/模型卡/Apache-2.0 文本及精确 npm 包；经本机回环代理，音频未出本机 |

## 3. 运行方法与日志（含两次失败与隔离适配）

在候选 worktree 根目录，使用 Windows PowerShell 5.1（非 PowerShell Core）：

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-local.ps1 -WorkDir <H05_R3_WORK_DIR>
```

其中 `<H05_R3_WORK_DIR>` 的末级目录必须是 `xiaoman-h05-r3`。环境中的 Node/npm 路径、代理与隔离 npm shim 由调用者设置（脱敏后的完整命令见 `docs/testing/evidence/h05-r3-windows-local-20261230/reproduction/RUN_COMMANDS.md`）。

运行轮次：

| 轮次 | 结果 | 说明 |
|---|---|---|
| run1 | FAILED（未进入推理） | npm 12.2.3：`npm install --prefix ... --no-save --no-audit --no-fund --package-lock=true sherpa-onnx-node@1.13.8` 只写了 `node_modules/.package-lock.json`，未写 `runtime/package-lock.json`；`run-benchmark.mjs` 的 `requireRuntime()` 读 `runtime/package-lock.json` 报 `ENOENT`，worker 1 exit 1。模型下载、校验、音频生成（76+10）与混合准备（共 127 行）均已成功。 |
| run2 | FAILED（同上） | 换成 npm 11.21.3 仍不写根 lock（`--no-save` 抑制根 `package-lock.json` 写入）。 |
| run3 | **PASS，exit 0** | 使用隔离 npm shim（仅在 npm 参数中去掉 `--no-save`，指向隔离 npm 11.21.3；不改候选代码）后，完整执行下载→校验→隔离安装→生成音频→混合→1/2/4 线程推理→取消测试。原始结果即 `raw-results-run3/`。 |
| run4 | **PASS，exit 0**，约 90.5 s | 保存 run3 全部结果后重跑作为连续/重复运行验证；`raw-results-run4/`。 |

- 日志（脱敏）：`logs/run1-console.public.log`、`logs/run2-console.public.log`、`logs/run3-console.public.log`、`logs/run4-console.public.log`。原始终端日志只保留在本地，不提交。
- run4 与 run3 的 `evaluations` JSON 逐字节相同；模型/标签 SHA、校准阈值、存储占用、unknown/混合/弱音乐指标全部一致。性能有约 5%–20% 的轮间波动（见 §8）。
- 适配脚本：`reproduction/npm-shim.mjs`（仅转发 npm 调用并去掉 `--no-save`）。这是环境绕过，不改变候选 SHA；缺陷修复建议见 §9。

## 4. 资产与依赖校验

模型来源：`https://huggingface.co/k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15/resolve/c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95/`，revision 固定为 `c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95`。

| 文件 | 字节数 | SHA-256（实测，与期望比对） |
|---|---:|---|
| `model.int8.onnx` | 27,038,066 | `69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c`（与固定 pin 一致；下载后校验一次，每个 worker/取消进程载入模型前重新校验） |
| `class_labels_indices.csv` | 14,675 | `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429`（527 个标签，表头 `index,mid,display_name`；**原先未固定、本次实际生成并记录**） |
| `README.md`（模型卡） | 243 | `a00e3521a62cf6d6fc6fc9b0ce1779cf637ffab77b017e7cf48851cb187909a6` |
| `LICENSE-2.0.txt`（取自 apache.org） | 11,358 | `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30` |

- 模型卡声明 `license: apache-2.0`；模型仓库本身没有独立 LICENSE 文件（脚本记录 `modelRepositoryHasStandaloneLicenseFile: false`），因此随附 Apache License 2.0 文本来自 `https://www.apache.org/licenses/LICENSE-2.0.txt`。许可判断依据是模型卡声明，未经法律审查。
- `sherpa-onnx-node@1.13.8`：tarball integrity `sha512-MsDMBdhLFTZ1GwvcGSSQhnS7g/EA8OMH6IYysCVUOM7j8Icty9KRc0E6YT1A5fWBsZwRfKOeh88QC95aRvS8ag==`，与 DSH Host 0.3.0-rc.5 锁文件一致。
- `sherpa-onnx-win-x64@1.13.8`：tarball integrity `sha512-oZF1c9VPOKtMwn83Bboc5XSWL+76BRoyB3eUuVnCknBKxwSULZU2Foia9VHWzU+n4I12rPsP6z6H9Rp1hD9o8g==`，一致。
- 完整清单见 `raw-results-run3/assets-manifest.json`；`downloadedModelExamples=false`（未下载模型仓库示例音频）。
- 磁盘占用（实测目录）：模型目录 27,064,342 B（25.81 MiB，含 4 文件）；隔离运行时目录 23,519,072 B（22.43 MiB）；生成音频 43,376,825 B（41.37 MiB）；results 897,793 B（0.86 MiB）；整个 `xiaoman-h05-r3` 测试目录 94,858,032 B（90.46 MiB）。另一次性隔离 npm 工具目录 30,869,917 B（29.44 MiB，含两个 npm 版本与 tarball，可清理）。部署并不需要音频/结果目录，但本任务不评估部署体积。

## 5. 数据集（全部为原创/本地生成）

由 `generate-audio.mjs` + `generate-speech.ps1` + `prepare-mixes.mjs` 生成 `dataset.json`（127 行：calibration 39 / test 87 / support 1；1 行 support 为 60 s 取消测试音频，不参与指标）。

| 来源 | 内容 | 行数 | 备注 |
|---|---|---:|---|
| 原创合成（`generate-audio.mjs`） | wind / rain / stream / music / other / unknown_noise 各 4 校准 + 6 测试；数字静音 cal 2 + test 3；duration-coverage 0.5/2/5/10/20 s；localized 3 条；clipped 1；very-low-level 1；cancel 60 s support 1 | 76 | 纯数学合成：风=低通/布朗类噪声×阵风包络；雨=高通白噪+随机短脉冲；水流=低通噪声+正弦气泡；音乐=220–392 Hz 正弦和弦音序（0.5 s 音符）；other=随机短脉冲；unknown_noise=均匀白噪 |
| Windows SAPI 本地 TTS | 4 校准 + 6 测试，同一声音 `Microsoft Huihui Desktop`（zh-CN、Female、Adult，朗读英文文本） | 10 | 合成语音，非自然录音 |
| 混合（`prepare-mixes.mjs`） | calibration：wind+rain、rain+speech、wind+music 各 3；test：各 4（共 21） | 21 | 通过 RMS 相对增益混合并钳位到 ±0.98；rain+speech 前景 −4 dB，wind+music −3 dB |
| 弱背景音乐 | test：雨声背景 + 音乐，相对增益 −12/−18/−24/−30/−36 dB 各 4 条 | 20 | 校准集无此场景 |
| 所有者/自然素材 | **无** | 0 | `naturalFieldRecordings=0`，`ownerSuppliedAudioRows=0`，`thirdPartyAudioDownloaded=false` |

- 校准/测试分离：ID 与确定性种子互不重叠；阈值只用 `calibration` 中 quality 通过的 37 行选择，`test` 的 87 行（其中 6 行 quality 不通过）只用于评估。没有任何根据测试集回调阈值的行为。
- quality 门控（`qualityOf`）：采样率非 16 kHz、时长 <1 s、RMS <−66 dBFS、削波比例 >1% 任一命中即 `ok=false`，一律 unknown。
- 缺陷备注：SAPI 清单行缺少 `durationSeconds` 字段，因此 `dataset.json` 中该字段为 `undefined/null`；benchmark 的 quality 用解码后样本真实时长（10 条 SAPI 为约 12–15 s），不影响门控与指标。speech 在 `summary.dataset` 的计数为 17（含混合中的 7 条）。

## 6. 分类准确性

### 6.1 校准阈值（仅校准集、探索性；不是生产阈值）

阈值策略：`calibrationPrecisionFloor = 0.90`，在 quality 通过的校准行里选"达到精确率下限且校准召回最高"的最小阈值；不满足条件的组返回 `null`（该组永不预测为正）。

| 组 | 模型标签集合（分组） | 校准阳性/阴性 | 校准阳性分数范围 | 负类最高分 | 阈值 | 校准 precision / recall |
|---|---|---:|---|---:|---:|---|
| wind | Wind, Wind noise (microphone), Rustling leaves | 10 / 27 | 全部 0 | 0.04906651 | **null** | 无可行阈值 |
| rain | Rain, Raindrop, Rain on surface | 10 / 27 | 全部 0 | 0 | **null** | 无可行阈值 |
| water | Water, Stream, Waterfall, Ocean, Waves surf, Gurgling, Trickle dribble, Liquid | 4 / 33 | 0.1231–0.2522 | 0.05526128 | 0.12311965 | 1.0 / 1.0 |
| speech | Speech, Conversation, Narration/monologue, Male/Female/Child speech | 7 / 30 | 0.9159–0.9914 | 0.06438726 | 0.91589057 | 1.0 / 1.0 |
| music | Music, Background music, Song, Soundtrack music, Musical instrument, Piano, Guitar, Pop/Rock/Classical music | 7 / 30 | 0.2264–0.8154 | 0.29939047 | 0.35380375 | 1.0 / 0.7143 |
| other | Typing, Walk/footsteps, Door, Knock, Engine, Mechanical fan, Clapping, Applause | 4 / 33 | 全部 0 | 0 | **null** | 无可行阈值 |

说明：music 校准阳性 7 条 = 4 条无背景合成音乐（0.800–0.815）+ 3 条 wind+music 混合（0.226 / 0.262 / 0.354）；阈值 0.3538 正好落在混合样本 `calibration-wind-music-01` 的分数上，校准 recall 仅 5/7。other 组缺失标签 `Footsteps`（CSV 中无该 display_name），其余组标签全覆盖。全部阈值仅用于本次诊断。

### 6.2 独立测试集组级指标（threads=1；threads=2/4 与两轮结果一致）

预测规则：`predicted = quality.ok && threshold != null && groupScore >= threshold`。

| 组 | TP | FP | FN | TN | Precision | Recall | F1 | FPR | PR-AUC | Average Precision | Brier | ECE | 支持数 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| wind | 0 | 0 | 21 | 66 | 0 | 0 | 0 | 0 | 0.623457 | 0.246914 | 0.246914 | 0.246914 | 21 |
| rain | 0 | 0 | 34 | 53 | 0 | 0 | 0 | 0 | 0.709877 | 0.419753 | 0.419753 | 0.419753 | 34 |
| water | 6 | 0 | 0 | 81 | 1.0 | 1.0 | 1.0 | 0 | 1.0 | 1.0 | 0.044546 | 0.0580 | 6 |
| speech | 8 | 0 | 2 | 77 | 1.0 | 0.8 | 0.8889 | 0 | 1.0 | 1.0 | 0.000523 | 0.007817 | 10 |
| music | 8 | 0 | 24 | 55 | 1.0 | 0.25 | 0.4 | 0 | 0.638224 | 0.599319 | 0.290891 | 0.299364 | 32 |
| other | 0 | 0 | 6 | 81 | 0 | 0 | 0 | 0 | 0.537037 | 0.074074 | 0.074074 | 0.074074 | 6 |

- 测试行 87；多标签行按每组合计，故支持数之和大于 87。FP 全为 0 主要因为 wind/rain/other 不预测正类、其余三组阈值偏高。
- Brier/ECE 对 wind/rain/other 基本等于基率（阳性率 0.247 / 0.420 / 0.074），不是有意义的置信度；对 speech 很低（0.0005 / 0.0078）、water 中等（0.0445 / 0.058），music 明显偏高（0.291 / 0.299），说明 Music 分数校准差——大量音乐阳性落在 0 分的 0–0.1 bin（60 行中 35% 为音乐阳性）。
- 两轮（run3/run4）与三个线程的 `evaluations` 指标完全一致；线程 2/4 与线程 1 的逐行组分数有 15 个值存在微小浮点差异（最大 0.00223，不影响任何阈值判定或指标）。所用阈值在 2/4 线程下相同。

### 6.3 分类别表现

**人声 speech（仅 SAPI 合成英文文本、单一 zh-CN 女声）**
- 6 条单纯 SAPI 测试全部过阈值：Speech 分数 0.9484 / 0.9796 / 0.9837 / 0.9726 / 0.9742 / 0.9528；top-1 均为 Speech，第二为 Narration/monologue 或 Speech synthesizer；quality 全部通过。
- 4 条 rain+speech 测试：Speech 分数 0.9024 / 0.9184 / 0.9628 / 0.9072 → 2/4 过阈值，2 条漏检；rain 组在这些样本中为 0（无阈值）。
- 校准集 3 条 rain+speech 的 Speech 分数 0.9273 / 0.9396 / 0.9159，阈值 0.91589057 取自其中最低值（几乎贴着校准正类边界）。
- 结论：对本机 SAPI 合成人声有高置信信号；换声音、中文、自然语音、远场、嘈杂环境均未测，不能外推。

**水流 water（仅原创合成）**
- 6 条 stream-synthetic 测试全过阈值：water 分数为 0.1638 / 0.1802 / 0.1803 / 0.2175 / 0.2363 / 0.3942（min 0.1638、max 0.3942），阈值 0.1231；组内标签实际命中为 `Waterfall`（raw events 中 Waterfall 出现 13 次），top-1 通常是 Pink noise/White noise。校准阳性 4 条分数 0.1231–0.2522，负类最高 0.0553。
- 可靠性分箱（测试集 quality 通过行）：0–0.1 分 75 行全负；0.1–0.2（3 行）、0.2–0.3（2 行）、0.3–0.4（1 行）全部为正——在本题合成语料内少量样本上单调，但分数本身整体偏低。
- 没有自然水流/瀑布/海浪录音，不能断言对真实流水可靠。

**音乐 music（原创正弦和弦序列）**
- 无背景 music-synthetic 6/6 过阈值：Music 分数 0.8007–0.8265，top-1 为 Music，第二为 Synthesizer / Musical instrument / Keyboard (musical) / Sampler。
- test wind+music（−3 dB）：Music 分数 0.2830 / 0.3174 / 0.2598 / 0.3878 → 仅 1/4 过阈值；wind 组全 0。说明轻背景即出现漏检。
- localized 20 s：`coverage-music-last-half`（后 10 s 为音乐）Music 0.6087 → 检出；`coverage-wind-then-music`（前 10 s 风、后 10 s 音乐）Music 0.0932 → 未检出；整段 20 s 只调用一次 compute 时，后段音乐存在被风段淹没的风险。10 s 窗、5 s 跳的 85 个滑窗复核：music-synthetic 6/6 检出、music-last-half 2/3 窗、wind-then-music 1/3 窗、mixed-wind-music 1/4、weak 0/20。
- 总体音乐组：TP 8（6 条无背景 + 1 条 music-last-half + 1 条 wind-music-04），FN 24，recall 0.25、F1 0.40。
- **弱背景音乐**：见 §6.4，20/20 漏检。

**风声 wind、雨声 rain、其他 other（仅原创合成）**
- 合成风：top 标签 White noise 0.84–0.89、Pink noise、Static、Noise；`Wind` 类未进入任何 top-5，`Rustling leaves` 仅出现 1 次（不在校准阳性上形成有效阈值）。校准阳性 wind 组分数全 0。
- 合成雨：top 标签 Static 0.77–0.84、White noise、Noise；`Rain`/`Raindrop`/`Rain on surface` 未进入任何 top-5；校准阳性 rain 组分数全 0。
- other（随机短脉冲）：top 为 Chink, clink 0.30 等；other 组分数全 0；other-synthetic 的音乐组分数 0.13–0.27（低于 music 阈值未误报）。
- 因此三组均无可用阈值，所有相关测试行保持 unknown。PR-AUC 0.623（wind）/0.710（rain）/0.537（other）是在截断分数分布上按预期标签算出的排序指标，不改变无可达阈值的结论。

**unknown、静音、短音频、低质量**
- 脚本的 unknown 评估集 12 行 = unknown_noise-synthetic 6 + digital-silence test 3 + 低质量 3（`wind-duration-0.5s` 时长 0.5 s、`wind-clipped` 削波、`rain-very-quiet` RMS −82.47 dBFS）。**12/12 均未被任何组判正（rejectionRate 1.0）**。
- digital silence 模型自身并不总输出 Silence：`silence-test-2`（10 s 数字静音）模型 top-1 为 Music 0.3665、Silence 仅 0.272——超过 music 阈值 0.3538，但 quality 因 RMS −∞ 不通过而被拒为 unknown。**质量门控不可省略**。
- `wind-clipped`：模型 top 为 Static 0.843 等；`rain-very-quiet`：top-1 Silence 0.731、Music 0.0957；两者均 quality 不通过 → unknown。
- 0.5 s `wind-duration-0.5s`：quality 不通过（duration-under-1s），但模型 compute 正常返回（top Sound effect 0.043 等）；2/5/10/20 s 风时长行 quality 通过，但 wind 组无阈值 → unknown（不是"短音频被识别"）。
- 整个测试集 87 行中，被预测为 unknown（无任何组超阈值，含 quality 不通过者）共 **65 行（74.71%）**；有至少一个组被检出的 22 行。该比例主要反映"三组无阈值 + 弱音乐全漏 + 质量门控"，不能当作独立拒识准确率。
- unknown_noise 合成白噪 6 行：质量通过但所有组分数 0 → unknown。

### 6.4 多声混合与弱背景音乐（threads=1）

| 场景（test） | 行数 | 结果 |
|---|---:|---|
| mixed-wind-rain | 4 | wind、rain 均无阈值 → 0/4 检出任何组 |
| mixed-rain-speech | 4 | Speech 检出 2/4（0.9184、0.9628）；rain 0 检出 |
| mixed-wind-music | 4 | Music 检出 1/4（0.3878）；wind 0 检出 |
| weak-background-music（rain+music） | 20 | Music **0/20**；rain 0/20 |
| coverage-wind-then-music（wind+music，20 s） | 1 | Music 0.0932 未过阈值；wind 无阈值 |
| **合计多标签测试行** | **33** | 两个预期组都被检出的行数 **0/33**（`bothDetectedRate 0`）——主因是 wind/rain 无阈值与弱音乐全漏，不代表模型对所有混合"零输出" |

弱背景音乐逐档（相对雨声的增益，dB）：

| 档位 | 检出 | 漏检 | 召回 / 漏检率 | Music 组分数 |
|---|---:|---:|---|---|
| −12 dB | 0 | 4 | 0 / 1.0 | 全部 0（未进 top-5） |
| −18 dB | 0 | 4 | 0 / 1.0 | 全部 0 |
| −24 dB | 0 | 4 | 0 / 1.0 | 全部 0 |
| −30 dB | 0 | 4 | 0 / 1.0 | 全部 0 |
| −36 dB | 0 | 4 | 0 / 1.0 | 全部 0 |

这 20 行的 top 事件均为 Static（0.62–0.85）或 White noise（0.53–0.63）、Noise、Pink noise 等；与合成雨相同，模型被 Static/White noise 主导。**Music 组分数为 0 的含义是"Music 等音乐标签没有出现在模型返回的前 5 个事件中"，不是模型给出了 0 概率，更不是"没有音乐"。** 弱背景音乐必须保持 unknown，且不得依据低 Music 分数否定音乐存在。

### 6.5 关于 top-5 截断的度量说明（重要）

实测 `sherpa-onnx-node@1.13.8` 的 `AudioTagging.compute(stream, -1)` 在本模型上**每行只返回 5 个事件**（126 个评估行/线程，每行恰好 5 条；`raw-events.csv` 每线程 630 条）。`run-benchmark.mjs` 的 `scoreGroups()` 对未返回的标签取 `0`。因此：
- 本报告所有"某组分数 = 0"均为**截断值**，只表示该组所有标签都没进入 top-5；
- 三组（wind/rain/other）校准阳性全 0 → 阈值不可选，是"top-5 中从未出现该组标签"的直接结果；
- 不建议把组分数当作完整 527 类 softmax 的可比较概率；若后续需要概率曲线，应确认 wrapper 是否支持更大的 top-k 或改用能返回完整分布的接口（不在本任务范围）。

## 7. 异常输入、取消与资源释放（补充探针）

为补齐候选 runner 未覆盖的异常输入，额外运行独立探针 `reproduction/supplementary-probe.mjs`（不修改候选；每个危险用例在单独子进程中执行，结果见 `analysis/supplementary-probe.json`）：

| 用例 | 传给模型/读取的输入 | 结果 | 之后有效推理 |
|---|---|---|---|
| valid-baseline | `wind-test-01.wav` | 正常，5 事件；White noise 0.8902 等 | 成功 |
| missing-file | 不存在的 WAV 路径 | `readWave` 抛 `TypeError: Failed to read ...`（stderr 有 sherpa `wave-reader.cc` 提示） | 成功（同进程） |
| zero-byte-file | 0 字节文件 | `TypeError`（Expected chunk_id RIFF. Given 0x00000000） | 成功 |
| text-not-wav | 文本文件 | `TypeError`（Expected chunk_id RIFF. Given 0x73696874） | 成功 |
| truncated-riff | 只有 RIFF/WAVE 头的 12 字节 | `TypeError`（Expected subchunk1_id 0x20746d66. Given 0x00000000） | 成功 |
| empty-samples | 0 样本 + `acceptWaveform` + `compute` | **原生进程崩溃**：退出码 3221226505 = `0xC0000409`（STATUS_STACK_BUFFER_OVERRUN）；stderr 显示 onnxruntime 在 Conv 节点返回非零状态；无 JS 异常可捕获 | 不可评估（进程已退出） |
| compute-empty-stream | 未 `acceptWaveform` 的空流直接 `compute` | **原生进程崩溃**，同上 | 不可评估 |
| one-sample | 仅 1 个采样点（Float32Array[0.1]） | **原生进程崩溃**，同上 | 不可评估 |
| silence-10s | 10 s 数字静音（经 `readWave`） | 正常返回 5 事件：Silence 0.9285、Music 0.0883、Speech 0.0426… | 成功 |
| wrong-rate-8000 | 同一 16 kHz 样本按 8000 采样率送入 | 正常返回（Static 0.5129、White noise 0.3682…），但重采样后的输出与 16 kHz 输入（valid-baseline：White noise 0.8902…）不同；stderr 显示自动创建重采样器 8000→16000；原生 `acceptWaveform` 不拒绝错误采样率，但 runner 的 `qualityOf` 会对 `sampleRate != 16000` 标为不通过，本仓路径应前置拒绝 | 成功 |
| nan-samples | 16,000 个 NaN 样本 | 不抛错；返回 5 个 `prob=NaN` 的事件（JSON 序列化为 null），分数不可用 | 成功 |
| all-fullscale | 1 s 全 1.0 样本 | 正常返回：Silence 0.9763、Music 0.0436…（无意义数值，不崩溃） | 成功 |

- **对候选的启示**：候选 runner 的 quality 门控在 `readWave` 之后、整段送入 `compute` 之前执行，数据集中最短的 0.5 s 片段能正常返回；但若未来上游把空/极短/NaN 波形直接交给 `compute`，进程会崩溃或输出 NaN。接入前必须在模型调用前有独立的非空、最短时长、有限数值与质量门控（属于后续设计，不在本任务修改范围）。
- **取消与进程退出**：候选 `--cancel-worker` 在打印 `READY` 后 40 ms 被父进程 `child.kill()`；实测 `signal=SIGTERM`、`exitCode=null`、`doneBeforeReady=false`、`killRequested=true`、`outcome=hard-process-termination-requested`、`cooperativeCancelApi=false`（两轮一致）。探针复核：kill 后子进程 PID 不存在（`pidAliveAfterExit=false`）；`node.exe` 进程数 11（前）→ 12（READY 时含 worker）→ 11（退出后）；系统可用内存 14,309,888,000 B → 14,342,750,208 B（单次采样，+32,862,208 B ≈ 31.3 MiB，仅供参照）；1.5 s 后无变化。随后新启动的 `recovery-after-cancel` 进程成功加载模型并输出与基线一致的 5 个事件（exit 0，White noise 0.8902 等）。
- **语义边界**：`child.kill()` 在 Windows 上是硬终止（TerminateProcess），不是原生协作取消。被测试的 `AudioTagging` 原型只有 `compute`、`createStream`，`OfflineStream` 只有 `acceptWaveform`、`setOption`，没有 `close/destroy/dispose/free/delete/release` 方法；本次没有验证任何协作取消能力。三次主 worker 顺序运行完毕正常退出后，未观察到 benchmark 相关残留进程。

## 8. 性能与资源（两轮实测）

所有数字为本机 Windows 实测；`repeated10s*` 为对同一 10 s 样本连续 20 次 compute 的统计；RTF = computeMs / 音频时长（>1 表示慢于实时）。数据来自 `raw-results-run3/summary.json` 与 `raw-results-run4/summary.json`（完整性能对象见 `analysis/report-data.json`、`run3-vs-run4.json`）。

| 轮次/线程 | 模块加载 ms | 模型初始化 ms | 启动合计 ms（冷/热） | p50 ms | p95 ms | RTF p50 | RTF p95 | 采样峰值 RSS | 进程 maxRSS | 单核等效 CPU | 机器归一 CPU | 20 次 RSS 增长 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| run3 / 1 线程 | 113.055 | 430.682 | **543.737（冷）** | 127.754 | 142.916 | 12.7754 | 14.2916 | 551,178,240 B（525.6 MiB） | 621,572 KB（607.0 MiB） | 99.65% | 4.98% | 7,315,456 B（6.98 MiB） |
| run3 / 2 线程 | 12.639 | 429.805 | 442.444 | 97.594 | 118.721 | 9.7594 | 11.8721 | 551,755,776 B（526.2 MiB） | 621,800 KB（607.2 MiB） | 200.30% | 10.02% | 7,352,320 B（7.01 MiB） |
| run3 / 4 线程 | 10.225 | 470.077 | 480.302 | 68.105 | 75.592 | 6.8105 | 7.5592 | 552,140,800 B（526.6 MiB） | 622,176 KB（607.6 MiB） | 403.24% | 20.16% | 7,315,456 B（6.98 MiB） |
| run4 / 1 线程 | 83.281 | 467.088 | **550.369（冷）** | 133.593 | 158.683 | 13.3593 | 15.8683 | 551,305,216 B（525.8 MiB） | 621,540 KB（606.9 MiB） | 99.24% | 4.96% | 7,036,928 B（6.71 MiB） |
| run4 / 2 线程 | 10.732 | 455.307 | 466.039 | 112.646 | 120.776 | 11.2646 | 12.0776 | 552,644,608 B（527.0 MiB） | 623,036 KB（608.4 MiB） | 198.14% | 9.91% | 7,655,424 B（7.30 MiB） |
| run4 / 4 线程 | 9.779 | 472.434 | 482.213 | 79.763 | 84.345 | 7.9763 | 8.4345 | 553,140,224 B（527.5 MiB） | 623,260 KB（608.6 MiB） | 397.42% | 19.87% | 7,008,256 B（6.68 MiB） |

读法：
- **冷/热启动**：`coldStartTotalMs = require('sherpa-onnx-node') 时间 + AudioTagging 初始化时间`，每个线程数都是全新子进程。每轮 1 线程先跑（模块首次从磁盘加载，113 ms / 83 ms），2、4 线程随后在 OS 缓存已热时加载（10–13 ms）。两者启动合计 543.7/550.4 ms（冷）与 442.4–482.2 ms（热）。模型初始化 430–472 ms 占主导，主要是权重读取/图初始化。这不是重启机器或清空 OS 文件缓存后的严格冷启动，也不等于"进程常驻后首帧延迟"；模型已加载后单次 10 s 推理见 p50/p95。
- **延迟与 RTF**：1 线程 RTF p50 12.78–13.36（比实时慢约 13 倍），2 线程 9.76–11.26，4 线程 6.81–7.98。线程从 1→2 p50 改善约 1.19–1.31 倍（远低于 2×），1→4 约 1.60–1.88 倍（远低于 4×），多线程收益有限但 CPU 占用成倍上升。两轮 p50 波动约 5%–15%，p95 约 7%–16%；单次测量（如 p50/p95）受机器后台负载影响，不宜当作精确 SLA。
- **连续调用**：同进程连续 20 次 10 s 推理，RSS 从约 543.9 MB 升到约 551.2–552.1 MB，增长 6.7–7.3 MiB；样本序列呈逐次小幅上升、末期增速并未归零（例如 run3 1 线程前段每次 +0.26–0.53 MB，末次 +0.33 MB），**不能判定为内存泄漏，也不能宣告长期稳定**——只验证了 20 次/单进程、两轮完整运行；更长时间的稳定性未测。
- **峰值内存**：每个 worker 仅一个 tagger；三个 worker 顺序执行（等待上一个退出再启动下一个），不是并发三份。单进程 RSS 峰值约 525.6–527.5 MiB（Node `process.memoryUsage().rss` 采样），系统报告的进程 maxRSS 约 606.9–608.6 MiB。
- **单位缺陷（必读）**：`summary.performance[].processMaxRssBytes` 的数值（621,540–623,260）实际是 `process.resourceUsage().maxRSS` 在 Windows 上的千字节值（KB），脚本没有乘以 1024；`peakSampledRssBytes` 才是字节。本报告已按 KB 换算，原始 JSON 字段名保留原样。
- **CPU**：`cpuSingleCoreEquivalentPercent` 为进程 compute 期间 CPU 时间 / 墙钟时间（1/2/4 线程约 99%/200%/400%，即基本打满相应数量逻辑核）；`cpuMachineNormalizedPercent` 除以 20 个逻辑处理器，约 5%/10%/20%。这包含 126 行数据集推理与 20 次重复的统计。
- **对日常电脑的负载判断**：一次 10 s 片段推理会让 1–4 个核忙约 0.07–0.16 s，进程占约 0.55–0.61 GiB 内存，冷启动约半秒。偶发短音频影响很小；若按秒级/分钟级持续推理（哪怕每 10 s 一次），1 线程会持续占约 1 个逻辑核、4 线程约 4 个逻辑核，同时常驻约 0.6 GiB，需限流/串行化和资源预算；当前不接入生产，不会对小满电脑造成实际负担。

### 8.1 异常/取消后资源
- 三个 worker 顺序退出后继续下一线程；两轮完整运行均正常收尾（exit 0）。取消进程被硬终止后 PID 消失、node.exe 进程数恢复到运行前、1.5 s 后可用内存没有回落异常，后续独立进程可正常推理（详见 §7 与探针 JSON）。
- 硬终止会跳过任何原生析构/清理路径；本次只能证明进程消失与后续可用，不证明原生内存被"优雅释放"。

## 9. 候选运行器/测量脚本缺陷与改进建议（本轮未改候选）

1. **阻断性：npm `--no-save` 不写根 package-lock.json**。`run-local.ps1` 第 66 行使用 `npm install --prefix ... --no-save --audit... --package-lock=true`；在 npm 12.2.3 与 11.21.3 下都只生成 `runtime/node_modules/.package-lock.json`，不生成 `runtime/package-lock.json`，而 `run-benchmark.mjs` 的 `requireRuntime()` 第 152 行强制读取后者 → `ENOENT`，benchmark 在 worker 1 启动时失败。本次用隔离 shim 去掉 `--no-save` 完成实测（tarball integrity 校验随之通过）；建议修复脚本（去掉 `--no-save`，或安装后显式 `npm install --package-lock-only`，或把校验源改为 `node_modules/.package-lock.json`），并在 Windows CI 实跑一次。修复将改变候选 SHA，需要重新固定与验收。
2. **top-5 截断导致的分数语义**：`compute(stream, -1)` 每行只返回 5 个事件，分组分数对缺失标签记 0。`summary` 中 wind/rain/other 的"0"与弱音乐 Music 的"0"都是"未进入 top-5"。建议在结果中显式记录 `topK`/截断标记，或确认 API 支持更大 top-k；报告中不得把截断 0 当作完整概率或"无该类声音"。
3. **`processMaxRssBytes` 单位错误**：Windows 上 `process.resourceUsage().maxRSS` 是 KB，不是字节；当前字段名与数值不符（见 §8）。应在脚本里乘 1024 或重命名，避免下游误读为 ~0.6 MB。
4. **`limits` 文案 bug**：`run-benchmark.mjs` 第 777/780 行用局部 `dataset.naturalFieldRecordings === 0` 判断，但局部 `dataset` 是 `dataset.json` 原始对象、无该字段（`undefined === 0` 为 false），于是摘要 `limits` 写出了 "Includes undefined owner-declared..." 与 "Includes undefined owner-supplied..."。`summary.dataset` 的 `naturalFieldRecordings=0`、`ownerSuppliedAudioRows=0` 是正确的；本报告以 `summary.dataset` 与 `dataset.json` 为准。
5. **SAPI 清单缺 `durationSeconds`**：`speech-manifest.json` 行无该字段，`dataset.json` 中为 null/undefined；`summary.dataset` 的总行数不受影响，quality 用的是解码后真实时长。建议补齐字段以免下游误读。
6. 观察（非缺陷）：`run-local.ps1` 默认 WorkDir 在 `%TEMP%\xiaoman-h05-r3`；多轮或并行运行时需各自指定独立目录，且每轮会清空四个子目录，重跑前必须先另存结果。

## 10. 结论、必须保持 unknown 的情形与缺失材料

**结论：暂不推荐接入**（包括任何 verified-acoustic 生产者、生活节律或真实音频接口）；建议维持隔离研究状态，先修复 §9 缺陷并补充合法自然素材后再评估。

- 本次范围内具有可复现初步信号（不是生产"可靠识别"）：SAPI 合成英文人声（单独 6/6）；原创无背景合成音乐（6/6）；原创合成水流（6/6）。换真实素材、换声音、换环境后均未知。
- **必须保持 unknown 的情形**：
  - 风声、雨声、其他环境声（校准无可达阈值，测试全部 unknown）；任何未被可选阈值覆盖的组。
  - 弱背景音乐（−12 到 −36 dB，20/20 未检出）；AudioTagging 低 Music 分数/无 Music 标签时不得输出"无音乐"结论。
  - 静音；RMS < −66 dBFS；时长 <1 s；削波比例 >1%；非 16 kHz 输入（quality 门控规则）；空样本/单样本/NaN 等异常输入必须前置拒绝，绝不能直接送原生 `compute`。
  - 多声混合中无法确认的类别（33 条多标签测试行中 0 条两组同时被检出）；有背景时音乐仅 1/4、人声 2/4 过阈值。
- **弱背景音乐漏检风险**：本轮 100% 漏检；合成雨背景下 Music 从未进入 top-5。真实背景音乐（尤其音量低/音乐风格未知/与人声或噪声混叠）同样不可信任。
- **仍缺少的测试/素材**：
  - 合法自然环境录音：风、雨、流水、海浪/瀑布、普通环境声（每个类别需要独立校准与测试两份，且与合成集分开标注）；由所有者按 `scripts/h05-r3/owner-audio-manifest.example.json` 提供 SHA-256、许可证/归属声明、`humanReviewed: true`、期望标签及互不相交的 split。候选 README 要求 mono PCM16 16 kHz；其他格式需先合法转换并记录。
  - 真实语音：多说话人、中文/英文、远场、低信噪比、自然停顿（当前仅一个 zh-CN SAPI 声音朗读英文文本）。
  - 合法本地音乐：真实录制/授权音乐、各种风格、弱背景混音；不得下载受保护音乐。
  - 更长的连续调用/内存稳定性、并发、真正冷缓存启动、重启后首帧、不同 CPU 型号；音频时长边界（空、1 样本、极短）与 NaN/损坏输入的前置校验；>20 s 音频与流式/滑窗策略；音频 >10 s 时是否只做单次整段分类。
  - 未测：其他采样率/声道真实文件（runner 只接受 16 kHz mono PCM16；探针 8 kHz 仅验证 wrapper 会重采样）、麦克风实采链路、真实 Host 接入路径。
- 本报告不宣告 T05/T07 或任何整体阶段通过；不更新 `management/status`。请主控安排独立验收。

## 11. 证据索引（本目录旁的 `docs/testing/evidence/h05-r3-windows-local-20261230/`）

| 路径 | 内容 |
|---|---|
| `environment.json` | 本机环境、候选 SHA、运行时完整性与各轮次结果说明 |
| `raw-results-run3/` | 首次通过轮的原始 harness 结果：`assets-manifest.json`、`summary.json`、`worker-1/2/4-threads.json`、`scores.csv`、`raw-events.csv`（路径已由 harness 脱敏；本报告已复核无本地路径/账号信息） |
| `raw-results-run4/` | 重复运行轮的同套原始结果（用于连续/可重复性验证） |
| `analysis/summary-extract.json` | 从 run3 summary 抽取的关键字段（完整 evaluations、性能、取消） |
| `analysis/report-data.json` | 逐场景/逐行汇总：混合、定位覆盖、弱音乐、unknown、校准分数范围、可靠性分箱、线程一致性 |
| `analysis/rows-analysis.txt` | 可读的逐场景/逐行分析（原始分数、top 标签） |
| `analysis/run3-vs-run4.json` | 两轮模型/阈值/评估一致性、存储与性能对照、取消对照 |
| `analysis/supplementary-probe.json` | 补充异常输入与取消后释放探针的脱敏结果 |
| `logs/run1..run4-console.public.log` | 四轮控制台日志（路径已替换为占位符；原始终端日志未提交） |
| `reproduction/RUN_COMMANDS.md` | 复现所需环境变量、npm shim、命令与脚本运行方式 |
| `reproduction/*.mjs` | 本次可复现的证据生成/分析脚本（含 npm shim、补充探针、统计脚本）；不包含绝对私人路径 |

未提交：模型权重（`model.int8.onnx` 等本地临时文件）、任何原始音频（合成/混合/SAPI WAV）、`dataset.json`（含本地绝对路径）、终端原日志、npm 工具目录、生产数据或凭据。原始音频与权重仅留在本机临时工作目录，可由脚本重新生成/下载；不随证据分支上传。

—
实测执行：本地 AI 执行会话（受所有者授权）；结果仅供独立验收，不代表验收通过。
