# R19-V05-ACOUSTIC-LITE 声学轻量独立验收与选型建议

- 任务编号：R19-V05-ACOUSTIC-LITE
- 会话名称：R19-V05-ACOUSTIC-LITE｜声学轻量验收
- 日期：2027-01-02
- 固定报告：R18-D05-DATA-V3-PREP `419b7f4f727ee8ef7177a578544ea05928fdda22`（父提交为 R17 独立审查 `4bc45804b125e3e3abb38657d2b35d2eedce22d4`）
- 最新验收口径（只读核对）：`management/status` 分支 `d8ceb7ec9cd4fe853c6cd3cc132aa6e20246e7d5` 的“2027-01-02 所有者决定：简化声学实验验收”及 R19-V05-ACOUSTIC-LITE 任务卡
- 固定输入：V2 素材包 `97df2f4fee6f6172238bf0424227223bae11257e`；Windows 实测 `136382801f670335d798210fc445be0136987138`；固定评测/Runner `a8f86219a4c9a31839b541a5dac46c6b242206c7`
- 执行范围：仅本地只读复算（已授权 V3 本机派生目录 + V2 只读清单/真值），**只复用已有 V3 本地分数与素材**。未运行新推理、未采集新素材、未人工听审、未安装依赖、未外传、未付费调用、未改产品代码、未合并/部署、未改 `management/status`。发布物均为聚合结果，不含逐行 ID、音频、映射或本机路径。

> **结论先行**
>
> 1. **R18 聚合与 228 项复算可签收为“一致”**：本轮从零重写复算脚本（不导入 R18 评测器/复算脚本），228/228 字段比对一致；另 187 项自动校核（文件哈希、仅校准拟合阈值重拟合、混入测试的反事实校验、三态账目、敏感性口径、支持门槛、判定）全部通过。
> 2. **三态真值处理正确**：`uncertain` 逐类在混淆前掩码，从不作负例；`present` 漏检计 FN 且无缺失分数；机械类无模型头、`other` 无负例均为 `UNSUPPORTED`/`INSUFFICIENT`，未伪造。
> 3. **按原始来源组保守隔离后**：独立重建出与 R17 一致的 2 个跨 split 合集、5 位跨 split 作者（涉及 15 个源组）；其全部 76 行（校准 30 / 测试 46，其中 16 行同时被质量隔离）一并移除后，隔离集 142 行（校准 71 / 测试 71）。在隔离集上重新冻结校准阈值并评估：**wind / rain / water / speech 全部降为 `INSUFFICIENT`**（每侧只剩 1 个负例源组；语音每侧仅 1 个阳性组），**music 仍为 `FAIL`**（支持充足）。这是对已见标签/分数的事后保守重分析，**不是新盲测**。
> 4. **低成本观察候选**：`ced-tiny-int8`（约 6.1 MB；R18 实测 227 行 6.51 s、峰值约 294 MiB）仍是唯一最低成本候选。R18 同源 split 下雨/风过线只能确认为“同源分布内探索候选”；隔离后雨（P 1.000 / R 0.731，19/0/7/1，组 9/1）、风（7/0/0/1，组 2/1）均为 `INSUFFICIENT`，仅可描述，**不得称独立来源通过**。
> 5. **音乐未过**：四候选在 R18 口径与隔离口径下均为 `FAIL`；ced-tiny 合计 P/R 0.767/0.868 → 隔离 0.743/0.897，留出 −18/−24 dB 0.600/0.667 → 0.583/0.700。用现有 527 类全向量做更专用的音乐类聚合试验，AUC 无增益（约 0.85 / 0.91 不变）；本地无专用音乐模型或依赖，当前约束下不可复用、不建议自研。**不得把未检出音乐当作无音乐证据；无可靠音乐缺席则不得封存。**
> 6. **T05**：给出“复用 C05b 既有 acoustic artifact 契约 + 保守 unknown + 禁留门”的最小接线方案（仅方案，不实施）；**可以独立做“非留存观察”**（隔离、默认关闭、只读即时、不落盘、不入留存/封存/记忆/候选），但它不是 T05 的 verified-acoustic 证据，不能计入 T05/S03/S04 放行。T05/S03/S04 当前仍不放行。

---

## 1. 固定输入与指纹核对

独立复核 SHA-256（与固定提交的公开记录一致；逐行真值/音频/映射仍只在本机，未上传）：

| 对象 | SHA-256 | 核对结果 |
|---|---|---|
| v3-truth.json（本地） | `19ca7821082789fbd0ceb27891b5c1e134c992b1559f4f331824ff73311dbfe0` | 与 R18 `recompute-check.json` 一致 |
| thresholds.json | `dd3b5aabde30ab84d17ae7ae49111691221102257ac45f6c4154ef2c2ea7d4e3` | 一致；发布副本与本地 trim 后逐字节一致 |
| metrics.json | `3194e023690410936721b59de04a2523bdc28cff4530603973b2d805af3a7bd9` | 一致；发布副本仅差末尾换行 |
| scores（ced-tiny-int8） | `deeecb71f661ca53262db2944e18223388bec87a1e1614abd7be1c42d580297d` | 227 行，与 R18 记录一致 |
| scores（ced-mini-int8） | `f105fa8850b213c91d4f87dc6bd4b94688e2bd47217ebc636c4daee6f94fa36a` | 227 行，一致 |
| scores（ced-small-int8） | `93b5c3b0626b608d197f1b90e75cd4f60e666993207f365d5af6c53d0b07c2d5` | 227 行，一致 |
| scores（zipformer-small-int8） | `02a7645003b7a0aa1251175c650c96a7b157613a895bfd3db5d4377d0ab2203b` | 227 行，一致 |
| V2 blind-inputs.json | `bc618c3f05b510fc177c0523e485089170dfb2fb35fe3b42a181c542b5a18e4b` | 与 R18 §2 / R17 一致 |
| V2 group-manifest.json | `12d85e6bccd33c77d1a859af2d89beb26e0bcc6f0b96f6918361042edd25f32c` | 一致（64 源组） |
| V2 license-ledger.json | `a730a515da6d24dfa5fdacd6f3a6c2173b7d9fb39843e8f5b72aa57bd8ee0f56` | 一致（143 条，覆盖 64 组） |
| V2 blind-truth.json（本地） | `ffb4b451fe5519250bf815ea725c3e2fa7d03f5bc3a1a6242101867f2ae0d172` | 一致（227 行） |

- `prepare-summary.json`：发布副本与本地仅在“去掉本机 group id 列表与 `domainOverlap.detail`”后一致，其余字段全等。
- V3 派生目录：227 个音频文件在位（v3 新 ID）；四份分数各 227 行、0 重复；`id-mapping` 与 V2 `blind-truth` 行连接 227/227，血缘组集合 227/227 一致。
- V1/V2 历史提交未修改；本轮不写回任何旧提交。

## 2. 独立复算：228 项与附加 187 项

复算实现：[`tools/r19-verify.mjs`](evidence/r19-v05-acoustic-lite-20270102/tools/r19-verify.mjs)；结果：[`results/verify-output.json`](evidence/r19-v05-acoustic-lite-20270102/results/verify-output.json)、[`results/recompute-228-checks.json`](evidence/r19-v05-acoustic-lite-20270102/results/recompute-228-checks.json)。

- **228 项结构**：4 个候选 × 5 个评分轴 × 10 项（tp/fp/fn/tn、presentRows/absentRows、presentGroups/absentGroups、precision、recall）= 200；音乐另加 7 项（留出 tp/fn/fp + 合计 tp/fp/fn/tn）= 28；合计 **228**。
- **结果**：228 项 actual 与 published 全部相等（容差 1e-9/1e-12），`failedChecks=0`。阈值聚合口径为每行多窗取最大、组分数为组内多标签取最大，与固定 Runner 一致。
- **附加 187 项**（全部通过）：6 项哈希/发布一致性；9 项分数文件行数与 SHA；160 项逐候选轴校验（`testMaskedUnknown`、`testExcludedQuality`、`testMissingScore`、仅校准集独立重拟合阈值/拟合 F1/拟合混淆、敏感性口径混淆、`support.enough`）；2 项 228 汇总一致性；2 项三态账目；8 项机械/other 判定。
- **阈值仅来自校准集**：对每个候选×轴独立用校准行按冻结规则（F1 最大、并列取高阈值）重拟合，20/20 与 thresholds.json 完全相等。反事实：若把测试也并入拟合，20 个阈值中 13 个会改变（如 ced-tiny rain 0.0576→0.00055、ced-mini rain 0.1045→0.000011），与“阈值只拟合校准”的声明一致，未观察到测试泄漏。
- R18 报告 §5/§6 表中历列数值（阈值、TP/FP/FN/TN、P/R、留出与合计、分档召回、敏感性口径）与本轮复算逐项一致。

## 3. 三态真值处理核对

主口径（已剔除 25 个质量隔离行后）逐 split 标签计数（行）：

| Split | 轴 | present | absent | uncertain | qualityExcluded |
|---|---|---:|---:|---:|---:|
| calibration（101 行，无质量隔离） | wind | 9 | 13 | 79 | 0 |
| | rain | 25 | 13 | 63 | 0 |
| | water | 26 | 10 | 65 | 0 |
| | speech | 12 | 8 | 81 | 0 |
| | music | 50 | 48 | 3 | 0 |
| | other | 14 | 0 | 87 | 0 |
| | mechanical | 11 | 8 | 82 | 0 |
| test（126 行，25 行质量隔离） | wind | 7 | 6 | 88 | 25 |
| | rain | 43 | 6 | 52 | 25 |
| | water | 24 | 4 | 73 | 25 |
| | speech | 3 | 4 | 94 | 25 |
| | music | 46 | 53 | 2 | 25 |
| | other | 12 | 0 | 89 | 25 |
| | mechanical | 10 | 4 | 87 | 25 |

- 含质量隔离行的完整普查与 R18 报告 §3.5 的表一致（测试 wind 7/13/106、rain 47/13/66、water 30/10/86、speech 21/5/100、music 60/64/2、mechanical 10/11/105、other 12/0/114）。
- **逐候选×轴账目闭合**：对 4 个候选 × 5 轴，评估行数 = eligible present + eligible absent；`maskedUnknown` = eligible uncertain；`excludedQuality` = 25（全部在 test）；`missingScore` = 0；`absentRows` 只等于 state=absent 的行，`uncertain` 从未进入 FP/TN 分母。
- **absent 来源可追溯**（行）：music 112 = 86 自然环境包（中等置信：包级非音乐、未逐秒听辨）+ 26 干声/语音/音效库（较高置信）；rain 26、wind 26、water 20、speech 13、mechanical 19（dry-library 跨类缺席/无机械 stem 证据）。`other` 无任何 absent（0）；因此 `other` 对四候选均为 `INSUFFICIENT`。
- **机械与 other**：`mechanical` 为独立血缘轴（测试 10 present/4 absent eligible），固定 527 类聚合无机械输出头，四候选均为 `UNSUPPORTED-NO-MODEL-HEAD`，不给 P/R；`other` 四候选均为 `INSUFFICIENT`（cal/test 负例组均为 0）。未把 `other` 分数冒充机械，也未把 mechanical 改写进 other。
- **阳性未知/漏检**：V3 三态互斥，无“阳性未知”状态；所有 eligible present 行均有分数并参与召回（漏检即 FN，如 ced-tiny rain 8 个 FN），无 present 行被静默丢弃。

## 4. 按原始来源组的保守隔离与重新冻结评估

实现：[`tools/r19-isolate.mjs`](evidence/r19-v05-acoustic-lite-20270102/tools/r19-isolate.mjs)；结果：[`results/isolation-analysis.json`](evidence/r19-v05-acoustic-lite-20270102/results/isolation-analysis.json)。

### 4.1 跨 split 来源域重建（独立于 R17 结果）

- 仅用公开 V2 清单：组→split 取自 group-manifest，并核对 V3 真值 227 行血缘：**0 个组被跨 split 引用**，**0 个源文件 sha256 跨组复用**（文件级血缘干净）。
- 按台账 artist 字段：**5 位作者**同时出现在 calibration 与 test；按台账 `sourceUrl` 归档字段：**2 个合集/zip** 跨 split（与共享 `descUrl` 的 2 个内容页一致）。
- 合并后 **15 个重叠源组**：合集共享 5 组（G-M12/G-M13/G-M14、G-S09/G-S10），仅同作者 10 组（G-M01、G-W01–G-W04、G-R03–G-R05、G-S01、G-S06）。

### 4.2 隔离行数

| 项 | calibration | test | 合计 |
|---|---:|---:|---:|
| 全部行 | 101 | 126 | 227 |
| 涉及重叠源组（血缘任意组命中，保守） | 30 | 46 | 76 |
| 其中同时被质量隔离 | 0 | 16 | 16 |
| 孤立集（Isolated，质量合格且不涉重叠） | 71 | 71 | 142 |

- 76 行中：合集共享组 13 行（8/5）；仅同作者组 63 行（22/41）。按场景：solo-source 29、music-full-mix 33、music-short-insert 10、env-cross-mix 4。
- 隔离集场景：solo-source 108、music-full-mix 32、music-short-insert 2、**env-cross-mix 0**（4 条交叉混音全部被移除；隔离口径下混合场景联合召回无可评行，只作说明）。

### 4.3 隔离集重拟合与一次评估（同冻结规则）

- 阈值重新只在隔离校准集上拟合（同规则：F1 最大、并列取高）；支持门槛仍为每侧 ≥2 阳性组且 ≥2 负例组。
- 支持度变化（真值层，四候选一致）：

| 轴 | R18：cal p/a, test p/a | 隔离后：cal p/a, test p/a |
|---|---|---|
| wind | 2/8, 2/4 | **2/1, 2/1** |
| rain | 6/8, 11/4 | **5/1, 9/1** |
| water | 7/6, 8/3 | **5/1, 6/1** |
| speech | 3/5, 2/2 | **1/0, 1/0** |
| music | 6/22, 5/26 | 6/14, 5/21 |

- **判定（隔离口径）**：

| 候选 | wind | rain | water | speech | music |
|---|---|---|---|---|---|
| ced-tiny-int8 | INSUFFICIENT | INSUFFICIENT（描述 P1.000/R0.731，19/0/7/1） | INSUFFICIENT（描述 15/0/0/1） | INSUFFICIENT（无阈值） | **FAIL**（合计 0.743/0.897；留出 0.583/0.700） |
| ced-mini-int8 | INSUFFICIENT | INSUFFICIENT（描述 P1.000/R0.577，15/0/11/1） | INSUFFICIENT（15/0/0/1） | INSUFFICIENT（无阈值） | **FAIL**（0.722/0.897；留出 0.538/0.700） |
| ced-small-int8 | INSUFFICIENT | INSUFFICIENT（描述 P1.000/R0.692，18/0/8/1） | INSUFFICIENT（15/0/0/1） | INSUFFICIENT（无阈值） | **FAIL**（0.711/0.931；留出 0.533/0.800） |
| zipformer-small-int8 | INSUFFICIENT | INSUFFICIENT（描述 P1.000/R0.769，20/0/6/1） | INSUFFICIENT（15/0/0/1） | INSUFFICIENT（无阈值） | **FAIL**（0.818/0.621；留出 0.571/0.400） |

- 隔离口径 music 支持充足：cal 6 阳性组/14 负例组，test 5/21；留出（test −18/−24 全床 + 测试负例）阳性 10 行、负例 41 行；合计（cal+test −6/−12/−18/−24 全床 + 负例）阳性 29 行、负例 75 行。四候选在合计或留出均未过 P≥0.80、R≥0.80 双门。
- 隔离口径阈值（ced-tiny）：wind 0.00100324、rain 0.05759272、water 0.07826015、speech null、music 0.01633751；其余候选见 JSON。阈值随隔离校准集重新冻结，非沿用测试信息。
- **效力声明**：本评估使用 R18 已公开的测试结果与同一批已见行；没有任何新盲测或新样本。按任务卡，它只能作为“保守隔离后的事后重分析/仅描述”；不得当作独立来源验证通过，也不改变 R18 原始报告。

## 5. 低成本候选确认与音乐未过

### 5.1 低成本候选（资源数据来自 R18 真实 Windows 日志，本轮未重跑推理）

| 候选 | 模型大小 | 227 行耗时 | 峰值工作集 | R18 同源筛选 | 隔离后 |
|---|---:|---:|---:|---|---|
| ced-tiny-int8 | ≈6.1 MB | 6.51 s | ≈294 MiB | rain PASS（P1.000/R0.814，35/0/8/6，组 11/4）；wind PASS（0.875/1.000，7/1/0/5，组 2/4） | rain/wind 均 INSUFFICIENT（描述见 §4.3） |
| ced-mini-int8 | ≈10.5 MB | 8.30 s | ≈300 MiB | rain PASS；wind FAIL | 均 INSUFFICIENT |
| ced-small-int8 | ≈22.6 MB | 12.72 s | ≈315 MiB | wind/rain/speech PASS（speech 仅 3 阳性/4 负例行） | 均 INSUFFICIENT |
| zipformer-small-int8 | ≈27.0 MB | 29.79 s | ≈472 MiB | rain/water PASS | 均 INSUFFICIENT |

- **确认**：`ced-tiny-int8` 是唯一同时满足“最低资源”且“同源 split 下雨/风曾过轻量线”的候选，可作为**探索性雨/风观察候选**；但雨/风的同源通过依赖 G-Mxx/G-Sxx/G-Wxx 等重叠来源的负例组，按原始来源隔离后负例支持每侧仅剩 1 组（G-S08 校准、G-S11 测试），**不构成独立来源通过**；wind 原始阳性也仅 7 行/2 组、阈值≈0.001，极不稳定。水/语音不再推荐任何候选。

### 5.2 音乐未过（两口径一致）

| 候选 | R18 合计 P/R（TP/FP/FN/TN） | R18 留出 −18/−24 P/R | 隔离合计 P/R | 隔离留出 P/R |
|---|---|---|---|---|
| ced-tiny | 0.767 / 0.868（46/14/7/87） | 0.600 / 0.667（12/8/6/45） | 0.743 / 0.897（26/9/3/66） | 0.583 / 0.700（7/5/3/36） |
| ced-mini | 0.767 / 0.868（46/14/7/87） | 0.571 / 0.667（12/9/6/44） | 0.722 / 0.897（26/10/3/65） | 0.538 / 0.700（7/6/3/35） |
| ced-small | 0.860 / 0.811（43/7/10/94） | 0.769 / 0.556（10/3/8/50） | 0.711 / 0.931（27/11/2/64） | 0.533 / 0.800（8/7/2/34） |
| zipformer | 0.816 / 0.755（40/9/13/92） | 0.611 / 0.611（11/7/7/46） | 0.818 / 0.621（18/4/11/71） | 0.571 / 0.400（4/3/6/38） |

- 四候选在两口径下均 **FAIL**；ced-small 的合计 P 虽在 R18 为 0.860，但留出仅 0.769/0.556 且隔离后 0.711/0.931（precision 掉线），不支持任何“音乐通过”表述。
- 结论：**music 未过**；`musicPresent=false` 无可靠证据，任何“未检出音乐”不得当“无音乐”。

## 6. 成熟专用音乐检测复用可行性（调查 + 既有分数小试验，无新依赖）

1. **本地资产盘点**：本机仅有固定 4 个 AudioSet 527 类 int8 ONNX 模型（ced-tiny/mini/small、zipformer-small）与 `sherpa-onnx-node@1.13.8`；Python 环境无 torch/tensorflow/librosa/inaSpeechSegmenter/onnxruntime/numpy；磁盘无任何专用音乐检测权重。**无法在不新增依赖/下载的前提下运行任何新音乐模型。**
2. **既有 527 类全向量的更专用聚合试验**（`tools/r19-music-diagnostic.mjs` → `results/music-diagnostic.json`）：只读既有分数 `windows[].full`（527 维，与固定 labels CSV `cdd10498…` 对齐；4 候选 × 227 行 × 229 窗全部对齐，冻结 10 标签组最大值与 `groups.scores.music` 逐行相等）。对同一批既有分数比较 4 种聚合的无阈值 AUC（Mann-Whitney，非调阈值）：
   - test 全 eligible（46 阳/53 负）：frozen10 0.843–0.894；coreMusic 0.843–0.894（与 frozen10 相同）；allMusicInstrument 0.843–0.894；genresOnly 0.813–0.854。ced-tiny：0.8515 / 0.8515 / 0.8474 / 0.8540。
   - test 隔离（28 阳/41 负）：frozen10 0.871–0.913；coreMusic/allMusicInstrument 与 frozen10 相同；genresOnly 0.804–0.862。ced-tiny：0.9129 / 0.9129 / 0.9129 / 0.8615。
   - 结论：现有 AudioSet 分数里换更专用音乐类聚合**不带来可分性增益**（“Music” 标签主导，其余类无增量）；想改善只能换模型，不能靠再聚合或调阈值。
3. **成熟开源专用方案调查（仅调查，未安装未运行）**：通用思路中，`inaSpeechSegmenter` 是较成熟的语音/音乐分段 CNN 方案（Python + TF/Keras）；YAMNet/PANNs 属通用 AudioSet 打标器（并不比 CED 更专用，且需 TF/PyTorch 新运行时）；musicnn 面向音乐标签而非低增益背景下的音乐存在判断；VAD 类只针对语音。以上均需新运行时/新权重，违反本任务“禁止新依赖、外传、付费调用”，且本地素材以 10 s 短窗、−18/−24 dB 混音为主，专用模型也需在按来源隔离的 split 上重新校准/评估。
4. **建议**：当前**不复用、不自研**；如所有者后续要推进音乐否决，需另立授权：批准一个成熟专用模型与运行时（含权重 SHA-256 冻结、纯本地推理）、沿用现有 227 条与来源隔离口径重新拟合/评估，未过门仍不得用于无音乐断言。本轮不下载、不安装、不调用。

## 7. 最小 T05 接线方案与“非留存观察”判断（仅方案，未实施）

### 7.1 既有约束与证据底稿

- 锁定设计 T05/S03/S04 与 C05b 原读绑定（`95a39112…`，PR #35；`overlay/dsh-dafeiyu-life/lib/life-passive-observation-source.mjs`）要求：T05 被动观察只接受可信读取器在**同一原始 read 进程内附带**的 `evidence.visual` 与 `evidence.acoustic`；`buildLivePassiveObservation` 校验 `acoustic = {basis:'verified-acoustic', evidenceId, bvid, analyzer, sounds[1..12], musicPresent∈{true,false,null}}`，缺件/不合法即 fail-closed；`createLivePassiveObservationPort` 在读开始快照绑定 account/scope/generation/policyRevision/channel，WeakMap 收据一次性消费。当前无真实 acoustic producer，T05 保持 fail-closed。
- 本轮证据底稿：雨/风仅有“ced-tiny 同源轻量筛选 + 隔离后仅描述（INSUFFICIENT）”；音乐 FAIL；water/speech/mechanical/other 均不足。**没有任何类别达到“独立来源通过”**，且**没有可靠的 musicPresent=false**。

### 7.2 最小接线方案（四段，均不改锁定契约/权限/原读绑定）

1. **Producer 适配器（未来获准后新增小模块，默认关闭）**：仅用固定 `ced-tiny-int8` + `sherpa-onnx-node@1.13.8` + 10 s 窗 + 隔离校准重冻结阈值；对同一次 read 的真实解码音轨计算。
2. **Artifact 生成（保守 unknown）**：
   - `basis: 'verified-acoustic'`、`bvid`、`evidenceId`（由 read 绑定 + 音频/分数产物哈希派生、`[A-Za-z0-9:_-]{1,120}`）、`analyzer: 'ced-tiny-int8'`；
   - `sounds`：**仅当** rain 分数 ≥ 隔离冻结阈值 0.05759272 时写 `['rain']`；wind 不写（支持不足）；water/speech/mechanical/other 永不写入；低于阈值则不生成 artifact → C05b 以 `acoustic-evidence-unavailable` fail-closed；
   - `musicPresent: null` **恒为未知**：绝不写 `false`（无可靠无音乐证据）、也不写 `true`（无可靠阳性）；`null` 为既有 schema 合法值，下游必须按 unknown 处理。
3. **接入点**：仅在可信读取器同一进程、`begin()` 快照仍有效、读门当前、账号/BV 一致时附带到 `evidence.acoustic`；不解析模型输出/标题/字幕，不新建持久状态，不写日志明细；不改变 C05b 任何校验。
4. **禁留门（无可靠音乐缺席则不得封存）**：凡 `musicPresent===null`（当前恒成立）或任一轴 unknown，则不调用 `record()/runtime.observe()`、不写被动观察/经历/记忆/候选/分享队列，不生成“留”的候选；观察结果只能即时展示（“疑似雨声·探索性观察；音乐未知”），回合结束即丢弃；聚合计数可选且仅统计，不落内容。

### 7.3 是否可以独立做“非留存观察”

- **结论：可以，但仅限隔离的非留存观察形态，且不得计入 T05/S03/S04 放行。**
- 形态：默认关闭、按需一次性、只读即时；只运行于用户授权本地输入或现有 227 条隔离素材；不落盘（音频/分数/artifact/观察/逐条日志均不写），不产生任何留存/封存/记忆/候选/情绪行为，不改产品状态；界面/输出必须标注“探索性候选观察（同源轻量筛选），其余类别与音乐=未知”，不得称 verified-acoustic 证据、不得用于无音乐断言或安全策略。
- 不依赖 C05b 被动观察端口（因为不进入留存/封存）；不等于 T05 被动观察通过；不得读真实主人数据做留存或常驻。
- 需要的前置：所有者批准小范围隔离试验、固定模型/阈值/脚本哈希、无新依赖无外传、输出仅聚合。若所有者不批准，则连非留存观察也不实施。

## 8. 选型建议（最终）

1. **不接入生产代码、不合流、不部署**；T05/T07 及 S03/S04 维持未放行；不修改锁定设计、权限与 `management/status`。
2. **观察候选**：如需最低成本探索，只保留 `ced-tiny-int8` 作为**同源分布内探索性雨/风观察候选**（6.1 MB / 6.51 s / 294 MiB），并明确其隔离后为 INSUFFICIENT（仅描述）；不用于 water/speech/mechanical，不用于音乐否决或“无音乐”证据。
3. **音乐**：四候选均 FAIL 且现有分数无法救；不使用、不调阈值；若要达标，需另立授权引入成熟专用模型（含新依赖与权重冻结、来源隔离重评），不得自研完整系统。
4. **独立来源验收缺口**：当前隔离后每条环境轴每侧只剩 1 个负例源组（语音阳性亦只剩 1 组），属于“数据不足”；本任务不扩采、不重标。后续要么由所有者书面裁决是否接受“同作者/同合集不同录音”为独立来源（否则不得称独立来源通过），要么在获批的新版本中用真正独立的来源组补充负例并重新冻结（不能按测试分数回调）。
5. **可选独立小任务**：按 §7.3 做“非留存观察”只读原型（默认关闭、不落盘、不封存），仅作体验/诊断演示，不进入任何放行证据链。

## 9. 限制与未完成项

1. 本轮未重跑推理/未重测资源；6.51 s / 294 MiB 等来自 R18 Windows 真实日志（固定 Runner/模型哈希），仅引用。
2. 隔离重分析为事后分析（已见测试结果），**不是新盲测**，仅能作为保守下界与描述；未对 V2/V3 重切分、未生成新数据版本。
3. 环境类负例来源在隔离后严重不足（每侧 1 组）；speech 隔离后无阈值；混合场景隔离后 0 可评行。
4. 音乐专用模型评估受“禁止新依赖/外传/付费调用”限制，仅完成本地资产盘点、现有全向量小试验与开源方案调查；未下载/未安装/未运行任何新模型。
5. T05 方案为纸面方案，未写产品代码、未改锁定契约、未实现 producer；未对 T05/S03/S04 运行任何新验收。
6. 未进行人工听审、未伪造任何人工标签；未发送 PR 评论/@/邮件；未改 `management/status`。

## 10. 复现方式

以下命令中占位路径均为本机参数，不写入仓库；仅需 Node.js 22，无新依赖：

```powershell
# 1) 独立复算（228 项 + 187 项校核）
node tools/r19-verify.mjs `
  --local <V3_LOCAL> `
  --published <R18_EVIDENCE_DIR>/results `
  --out verify-output.json --checks-out recompute-228-checks.json

# 2) 按原始来源组保守隔离 + 隔离集重拟合/评估（只读 V2 清单）
node tools/r19-isolate.mjs `
  --local <V3_LOCAL> --v2 <V2_LOCAL> `
  --out isolation-analysis.json

# 3) 既有 527 类全向量音乐聚合小试验（只读既有分数与固定 labels CSV）
node tools/r19-music-diagnostic.mjs `
  --local <V3_LOCAL> --labels <PINNED_LABELS_CSV> `
  --isolation isolation-analysis.json --out music-diagnostic.json
```

- 输入：本地 V3 目录（v3-truth.json、thresholds.json、metrics.json、id-mapping.json、scores/）与只读 V2 目录（manifests/、truth/），均不上传。
- 工具不内置机器路径；结果文件只含聚合计数/指标/哈希。

## 11. 远端交付

- 分支 `r19-v05-acoustic-lite-20270102` 基于固定报告 `419b7f4f727ee8ef7177a578544ea05928fdda22` 追加本报告与 `docs/testing/evidence/r19-v05-acoustic-lite-20270102/` 证据目录；`main`、`management/status` 与其他分支不变。
- 通过 Git Data API 提交并按 refs/tree/blob API 回读校验；不创建 PR、不重复评论、不 @ 任何人、不发邮件。
- 证据文件清单与 SHA-256 见 `SHA256SUMS.txt`。
