# R4-H05-R5-R2｜成熟声学方案对比选型、严格复算与隔离适配修订（2026-12-31）

**状态：修订候选完成（隔离研究），待主控审查与独立复验。** 本报告替代 R4-H05-R5 原报告（固定输入 `c5dca84568abdb9769c97b014649ad11c6b4574e`），逐项处理独立退回报告 `f418410950b73e8dc3126515e82b922bd3b5c842`（PR #48 issuecomment-8253488982）的 F1–F8。不合并、不部署、不接入生产声学链路、不放行 T05/T07；不修改锁定设计与 `management/status`。

## 0. 修订输入与固定基线

| 项 | 固定值 / 说明 |
|---|---|
| 任务 | R4-H05-R5-R2（修订 R5 声学实验工具、实验指标及技术选型报告） |
| R5 原候选（对比基线） | `c5dca84568abdb9769c97b014649ad11c6b4574e` |
| 独立退回报告 | `f418410950b73e8dc3126515e82b922bd3b5c842` |
| 评估口径对照 | PR #48 `026778db0df216d6fd82ca0ab00188a61c7b2703`（quality 行过滤、阈值同召回取最低、tie-group AP、test 混淆矩阵） |
| 真实票据接口对照 | PR #45 `f1362d746851f9726c258e7598504b3d868f2cfb`（`buildLivePassiveObservation` / `beginEvidence` / `recordEvidence` 的 wrapper 形状与 seal 语义） |
| 修订分支 | `codex/r4-h05-r5-r2-acoustic-selection-20261231` |
| 运行时 | 继续复用 `sherpa-onnx-node@1.13.8` + `sherpa-onnx-win-x64@1.13.8`；零新增运行时、零新模型下载/运行 |
| 本轮新执行环境 | Windows x64，Node **v22.23.2**，20 逻辑核 / 31.8 GiB；旧 R5 聚合记录为 Node v22.23.4（不混比绝对延迟，见 F8） |
| 范围边界 | 仅合成对照；无真实录音；真实盲测仍 **BLOCKED**；不宣告无音乐证据可靠、常驻安全或 T05/T07 放行 |

**约束遵守**：未上传原始音频；未修改生产代码、`scripts/h05-r3/*` 或真实声学接入；未下载或运行未授权新模型；未执行正式真实盲测；所有识别输出仅 `true` / `null`，适配层直接拒绝 `musicPresent=false`。

## 1. 盘点：复用现有成熟声学模型与运行时

现有运行时由 PR #48 锁定。`sherpa-onnx-node@1.13.8` 的 `AudioTaggingModelConfig` 原生支持 `zipformer` 与 `ced`，`compute(stream, topK=-1)` 返回全部 527 类，因此 CED 全家族零新增运行时；本轮继续复用，不开发新的声学识别算法。

| 方案 | AudioSet mAP（公开自报） | 现有运行时 | 本轮处置 |
|---|---:|---|---|
| Zipformer-small int8（A0 对照） | — | ✅ | 实测 |
| CED tiny / mini / small int8 | Tiny 36.5 / Mini 49.0（AS-2M）/ Base 50.0 | ✅ | tiny/mini/small 实测；CED-Base 下载不完整，**BLOCKED**，不加载 |
| EAT / AST / BEATs / EfficientAT / PaSST / CLAP | 46.3–48.6 | ❌ | 需新增运行时，不引入 |
| YAMNet | 30.6 | ❌ | 不引入 |

### 1.1 资产登记（版本、SHA-256、许可记录）

| 资产 | int8 字节 | 模型 SHA-256（实测） | 来源与校验 | 许可记录（仅随实验记录，不另作法律结论） |
|---|---:|---|---|---|
| zipformer-small-int8 | 27,038,066 | `69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c` | HF k2-fsa rev `c24f9d0f…`（#48 pin，复算一致） | Apache-2.0（随包 LICENSE） |
| ced-tiny-int8 | 6,133,417 | `73aa22e783115f6a4ae169b36089907e07d0fd44795595eddea9c1bfc74cc945` | GitHub release `audio-tagging-models`；tar SHA 与官方 checksum 一致 | 上游 mispeech 权重 Apache-2.0；k2-fsa 转换卡无 license 字段 |
| ced-mini-int8 | 10,451,715 | `ff29f39f9fbe637f72535160e9d006d61d872fdab0fce838672265b9b38cf946` | 同上 | 同上 |
| ced-small-int8 | 22,626,947 | `ccb9f661014c047e5878a140eda1d816b5579a9ac32a196f062240872e32f489` | 同上 | 同上 |
| class_labels_indices.csv（共用） | 14,675 | `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429` | 与 #48 标签 pin 字节相同；4 候选 CSV SHA 全部复核一致 | AudioSet ontology CC BY-SA 4.0 |

许可条目按所有者 R8 裁定只作记录、不据此排除候选、不阻塞隔离实验；发行前再确认转换权重再分发与标签署名（F9）。

## 2. 本轮代码与隔离适配修订

新增/修订文件均在 `scripts/h05-r5/`、`test/h05-r5-isolated-adapters.test.mjs`、`test/fixtures/h05-r5/pr45-f1362d74/` 与 `docs/testing/evidence/`；`scripts/h05-r3/*` 零改动。

| 文件 | 修订内容 |
|---|---|
| `evaluate-blind.mjs` | 严格 manifest/truth/score 校验；只对 `quality.ok` 拟合阈值与计分；对齐 #48 阈值规则（cal precision≥0.90、tp>0、最大 recall、同 recall 取**最低**合格阈值、支持数不足→null）；tie-group AP；test 混淆矩阵/AP 仅 quality.ok；RTF 由 `computeMs / 实际窗口时长` 独立计算；新增弱音乐与混合场景统计 |
| `run-compare.mjs` | manifest 严格白名单（仅 `blindId/file/sha256/durationMs`，顶层仅 schema/note/rows）；空清单、重复 ID、非法 SHA/时长/参数拒绝；worker 读取前核对音频 SHA；样本数与 `durationMs` ±1 ms 校验；预算预检；仅完整覆盖 run 才写 scores，否则删除并标记 `partialOutputDiscarded`；summary schema `h05-r5.compare-summary.v2`；保留 worker 轮换、TTL 硬超时、PID 回收 |
| `ticket-binding.mjs` | 输出真实 #45 `{visual:{subjects}, acoustic:{7 键}}` wrapper；仅 `submit({runWorker,...})` 路径，无 `complete(workerResult)`；bindingDigest 覆盖 token+requestId+audioSha256+modelSha256+scores；scoresDigest 进入 evidenceId；保留字段/伪造/重放/时钟/seal 拒绝 |
| `build-aggregate.mjs`（新增） | 聚合 12 个评估为 `h05-r5.evidence.v2`，记录验证、quality 过滤、资源、弱音乐、混合、轮换与线程摘要 |
| `independent-recompute.py`（新增） | 不导入 Node evaluator 的独立 Python 标准库复算；逐窗验证 3,615,220 个完整分数与全部聚合指标 |
| `verify-rotation.mjs`（新增） | 子集 manifest 多轮轮换实测，核对 unique worker PID、PID 回收、每个 worker 调用数、协调器 RSS 增长 |
| `test/h05-r5-isolated-adapters.test.mjs` | 重写并修正，**18/18 通过**（TAP 见证据目录），覆盖真实 #45 fixture 契约与 11 类伪造/篡改拒绝 |

## 3. 数据、严格校验与独立复算

### 3.1 合成对照数据与质量行

本轮仍无所有者真实录音，全部为 **SYNTHETIC CONTROL**：126 条盲测清单行（随机 `blindId`、音频重命名、清单行仅 `blindId/file/sha256/durationMs`；真值本地分离，不提交）；126 条音频 SHA-256 全部核对一致。真值 126 行：calibration 39 / test 87。按 #48 口径只使用 `quality.ok` 行：**cal 37 / test 81**；quality 拒绝 cal 2 / test 6（test 6 行场景：digital-silence×3、clipped-low-quality、very-low-level-quality、duration-coverage 0.5 s；cal 2 行为 digital-silence）。被拒绝行保留单独计数，不进入阈值拟合或 test AP/混淆矩阵。

### 3.2 新完整分数重跑（修复旧 w2 覆盖缺口）

使用修订 runner 在 Node v22.23.2 全新重跑全部原始分数：

| 运行组 | 配置 | 完整性 |
|---|---|---|
| `main-w10` | 4 候选 × t1 × w10；每 run 126/126 行、143/143 次推理 | 全部 `complete=true` |
| `main-w10-t24` | zipf/mini/small × t2,t4 × w10（6 runs）；每 run 126/126 行、143/143 次推理 | 全部 `complete=true`；w10 合计 **10 runs** |
| `main-w5` | 4 候选 × t1 × w5；每 run 126/126 行、400/400 次推理 | 全部 `complete=true` |
| `main-w2` | 4 候选 × t1 × w2；每 run 126/126 行、**1172/1172** 次推理 | 全部 `complete=true`；旧 c5dca84 每候选仅 1000/1172（172 skipped、18 行含跳过、17 行零窗口）已补齐 |

与旧完整分数逐窗比对：w10 每候选 143/143 窗、w5 400/400 窗的 full 分数与 group 分数**完全相同**；w2 旧有分窗 1000/1000 完全相同，新补 172 窗。旧 c5dca84 w2 不完整分数作为负控保留验证：严格校验以 `incomplete-window-coverage` 拒绝，记录 688 skipped windows（4 文件合计）、72 行含跳过、68 行零评分窗口、`acceptedByStrictRules=false`。

### 3.3 严格校验与独立复算结果

`build-aggregate.mjs` 与 `independent-recompute.py` 双重校验结果一致：

- 清单 126 行 / 126 唯一 ID / 音频 SHA 校验 126 / 0 不匹配；真值 126 行（cal 39 / test 87）。
- 12 个分数文件、合计 1512 行：重复 ID 0、缺失行 0、多余行 0、元数据不匹配 0。
- `sampleCount` 与清单 `durationMs` 最大偏差 0.5 ms（阈值 ±1 ms 内）。
- 计划窗口 6860 / 实际评分 6860 / skipped 0 / partial 44；完整 527 维分数向量 6860 条、总分数项 **3,615,220** 全部校验为有限数且在 [0,1]。
- group 映射最大绝对误差 0.0；quality 判定跨文件一致；缓存 window RTF 与独立计算最大差 1e-6（evaluator 使用独立重算 RTF，不信任缓存 rtf）。
- 独立 Python 复算：12/12 tag、**mismatchCount=0**；逐项比对 rows、AP、阈值、混淆矩阵、分数分布、RTF、RSS、弱音乐与混合计数全部一致。

evidence：`docs/testing/evidence/r4-h05-r5-r2-recompute-20261231/independent-recompute.json`、`synthetic-control-aggregate.json`（原 `r4-h05-r5-acoustic-compare-20261231/synthetic-control-aggregate.json` 同步更新为 v2）。

## 4. 识别指标（合成对照，严格对齐 #48）

**阈值规则（与 #48 一致）**：仅在 calibration 的 `quality.ok` 行上，要求 precision≥0.90 且 `tp>0`；在满足条件的阈值中最大化 recall；**相同 recall 时取最低合格阈值**；cal positives<3 或 negatives<6 时无可校准阈值（`null`，原因 `insufficient-calibration-support`）。AP 为 tie-group 排序指标。test 指标只在 `quality.ok` 行计算。`null` 阈值表示无预测正例：表中 P 记 `—`、R 记 0.0000（仅表示未预测正例，不代表模型能力为零）。

### 10 s 窗口（quality.ok test 81 行；testSupport：wind 20 / rain 34 / water 6 / speech 10 / music 32 / other 6）

| 组 | 指标 | zipformer-small | ced-tiny | ced-mini | ced-small |
|---|---|---:|---:|---:|---:|
| wind | AP(test) | 0.2458 | 0.6104 | 0.5784 | 0.5787 |
| | 阈值 | null | null | null | null |
| | P / R | — / 0.0000 | — / 0.0000 | — / 0.0000 | — / 0.0000 |
| rain | AP(test) | 0.5978 | 0.9942 | 0.8879 | 0.8544 |
| | 阈值 | null | 0.00054353 | 0.00070938 | 0.0004378 |
| | P / R | — / 0.0000 | 0.9189 / 1.0000 | 0.7895 / 0.8824 | 0.8400 / 0.6176 |
| water | AP(test) | 1.0000 | 0.3965 | 0.1298 | 0.6772 |
| | 阈值 | 0.12311965 | null | null | null |
| | P / R | 1.0000 / 1.0000 | — / 0.0000 | — / 0.0000 | — / 0.0000 |
| speech | AP(test) | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| | 阈值 | 0.91589057 | 0.53180373 | 0.44381908 | 0.44971728 |
| | P / R | 1.0000 / 0.8000 | 1.0000 / 0.9000 | 1.0000 / 0.9000 | 1.0000 / 1.0000 |
| music | AP(test) | 0.7358 | 0.7423 | 0.7166 | 0.6700 |
| | 阈值 | 0.35380375 | 0.41748339 | 0.54207098 | 0.68673491 |
| | P / R | 0.9000 / 0.2813 | 1.0000 / 0.3750 | 1.0000 / 0.3438 | 1.0000 / 0.2500 |
| other | AP(test) | 0.9306 | 1.0000 | 1.0000 | 1.0000 |
| | 阈值 | 0.0047237 | 0.04769272 | 0.08986485 | 0.05952993 |
| | P / R | 0.6667 / 1.0000 | 1.0000 / 0.6667 | 1.0000 / 0.5000 | 1.0000 / 0.6667 |

### 5 s 窗口（quality.ok test 81 行；testSupport：wind 20 / rain 34 / water 6 / speech 10 / music 32 / other 6）

| 组 | 指标 | zipformer-small | ced-tiny | ced-mini | ced-small |
|---|---|---:|---:|---:|---:|
| wind | AP(test) | 0.2533 | 0.5384 | 0.5637 | 0.5575 |
| | 阈值 | null | null | null | null |
| | P / R | — / 0.0000 | — / 0.0000 | — / 0.0000 | — / 0.0000 |
| rain | AP(test) | 0.5661 | 0.9959 | 0.8416 | 0.8375 |
| | 阈值 | null | 0.00160167 | 0.00222239 | 0.00193587 |
| | P / R | — / 0.0000 | 1.0000 / 0.8529 | 0.9091 / 0.5882 | 0.9000 / 0.2647 |
| water | AP(test) | 0.9762 | 0.3439 | 0.1901 | 0.5883 |
| | 阈值 | 0.08669913 | null | null | null |
| | P / R | 0.8571 / 1.0000 | — / 0.0000 | — / 0.0000 | — / 0.0000 |
| speech | AP(test) | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| | 阈值 | 0.93053544 | 0.55148596 | 0.46896878 | 0.50470543 |
| | P / R | 1.0000 / 0.8000 | 1.0000 / 0.8000 | 1.0000 / 0.9000 | 1.0000 / 1.0000 |
| music | AP(test) | 0.7359 | 0.7589 | 0.7204 | 0.6700 |
| | 阈值 | 0.38106391 | 0.52161008 | 0.61350399 | 0.71519959 |
| | P / R | 1.0000 / 0.2813 | 1.0000 / 0.3438 | 1.0000 / 0.3125 | 1.0000 / 0.2500 |
| other | AP(test) | 0.9484 | 1.0000 | 1.0000 | 1.0000 |
| | 阈值 | 0.02932188 | 0.11574772 | 0.20300505 | 0.12075377 |
| | P / R | 0.8333 / 0.8333 | 1.0000 / 0.3333 | 1.0000 / 0.5000 | — / 0.0000 |

### 2 s 窗口（quality.ok test 81 行；testSupport：wind 20 / rain 34 / water 6 / speech 10 / music 32 / other 6）

| 组 | 指标 | zipformer-small | ced-tiny | ced-mini | ced-small |
|---|---|---:|---:|---:|---:|
| wind | AP(test) | 0.2926 | 0.5575 | 0.4798 | 0.5089 |
| | 阈值 | null | null | null | null |
| | P / R | — / 0.0000 | — / 0.0000 | — / 0.0000 | — / 0.0000 |
| rain | AP(test) | 0.6807 | 0.7607 | 0.7467 | 0.6222 |
| | 阈值 | null | 0.00480628 | 0.00801691 | null |
| | P / R | — / 0.0000 | 0.8462 / 0.3235 | 0.5000 / 0.0294 | — / 0.0000 |
| water | AP(test) | 0.8050 | 0.5545 | 0.2613 | 0.7569 |
| | 阈值 | 0.50519168 | 0.36477029 | null | 0.25821275 |
| | P / R | 1.0000 / 0.5000 | 1.0000 / 0.1667 | — / 0.0000 | — / 0.0000 |
| speech | AP(test) | 1.0000 | 1.0000 | 1.0000 | 1.0000 |
| | 阈值 | 0.93030024 | 0.58527213 | 0.4673906 | 0.5185023 |
| | P / R | 1.0000 / 0.9000 | 1.0000 / 0.8000 | 1.0000 / 0.9000 | 1.0000 / 0.8000 |
| music | AP(test) | 0.6440 | 0.7554 | 0.7252 | 0.6572 |
| | 阈值 | 0.6495769 | 0.61837131 | 0.76686764 | 0.83789009 |
| | P / R | 0.7857 / 0.3438 | 1.0000 / 0.3750 | 1.0000 / 0.3438 | 1.0000 / 0.2188 |
| other | AP(test) | 0.5327 | 1.0000 | 1.0000 | 1.0000 |
| | 阈值 | 0.01680872 | 0.09210309 | 0.18395039 | 0.17080995 |
| | P / R | 0.4286 / 0.5000 | 1.0000 / 1.0000 | 1.0000 / 1.0000 | 1.0000 / 0.6667 |

## 5. 弱背景音乐、混合场景与资源指标

### 5.1 弱背景音乐（F6）

弱音乐 20 条 test 行（−12/−18/−24/−30/−36 dB 各 4 条，全部 quality.ok）。按校准集拟合的 music 阈值判定：**10 s 与 5 s 窗口所有模型全部 0/20 漏检**；2 s 窗口仅 Zipformer 在 −12 dB 出现 1/4 单例（总 1/20），其余模型 0/20。该单例是补齐 2 s 缺失窗口后的边界个例，不能外推为稳定检出能力，也不能据此声称“提高 dB 可检出”。

#### 弱背景音乐按校准阈值检出 / 总行数（20 行：−12/−18/−24/−30/−36 dB 各 4 行，全部 quality.ok）

| 窗口 | 候选 | 阈值 | 总检出 | −12 dB | −18 dB | −24 dB | −30 dB | −36 dB |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 10 s | zipformer-small | 0.35380375 | 0/20 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| 10 s | ced-tiny | 0.41748339 | 0/20 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| 10 s | ced-mini | 0.54207098 | 0/20 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| 10 s | ced-small | 0.68673491 | 0/20 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| 5 s | zipformer-small | 0.38106391 | 0/20 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| 5 s | ced-tiny | 0.52161008 | 0/20 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| 5 s | ced-mini | 0.61350399 | 0/20 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| 5 s | ced-small | 0.71519959 | 0/20 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| 2 s | zipformer-small | 0.6495769 | 1/20 | 1/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| 2 s | ced-tiny | 0.61837131 | 0/20 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| 2 s | ced-mini | 0.76686764 | 0/20 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |
| 2 s | ced-small | 0.83789009 | 0/20 | 0/4 | 0/4 | 0/4 | 0/4 | 0/4 |

#### 10 s 窗口：高于干净合成背景最大值（12 条 wind/rain-synthetic）/ 高于全部 55 条 test music 负例最大值

| 候选 | 干净背景最大值 | −12 | −18 | −24 | −30 | −36 | 高于全部 55 负例最大值（各 dB 均） |
|---|---:|---:|---:|---:|---:|---:|---:|
| zipformer-small | 0.00341 | 4/4 | 4/4 | 2/4 | 1/4 | 1/4 | 0/4（全部 5 档） |
| ced-tiny | 0.044626 | 4/4 | 3/4 | 0/4 | 0/4 | 0/4 | 0/4（全部 5 档） |
| ced-mini | 0.024797 | 4/4 | 3/4 | 0/4 | 0/4 | 0/4 | 0/4（全部 5 档） |
| ced-small | 0.018712 | 4/4 | 4/4 | 0/4 | 0/4 | 0/4 | 0/4（全部 5 档） |

#### 混合场景双检出（expected labels 均越过各自校准阈值；n=4）

| 窗口 | 候选 | mixed-wind-rain | mixed-rain-speech | mixed-wind-music |
|---|---|---:|---:|---:|
| 10 s | zipformer-small | 0/4（结构性） | 0/4（结构性） | 0/4（结构性） |
| 10 s | ced-tiny | 0/4（结构性） | 3/4 | 0/4（结构性） |
| 10 s | ced-mini | 0/4（结构性） | 3/4 | 0/4（结构性） |
| 10 s | ced-small | 0/4（结构性） | 4/4 | 0/4（结构性） |
| 5 s | zipformer-small | 0/4（结构性） | 0/4（结构性） | 0/4（结构性） |
| 5 s | ced-tiny | 0/4（结构性） | 2/4 | 0/4（结构性） |
| 5 s | ced-mini | 0/4（结构性） | 3/4 | 0/4（结构性） |
| 5 s | ced-small | 0/4（结构性） | 3/4 | 0/4（结构性） |
| 2 s | zipformer-small | 0/4（结构性） | 0/4（结构性） | 0/4（结构性） |
| 2 s | ced-tiny | 0/4（结构性） | 1/4 | 0/4（结构性） |
| 2 s | ced-mini | 0/4（结构性） | 1/4 | 0/4（结构性） |
| 2 s | ced-small | 0/4（结构性） | 0/4（结构性） | 0/4（结构性） |

**必须保留的解释**：

1. `aboveCleanBackgroundMax` 只是“是否高于 12 条合成 wind/rain 干净背景的最大分数”的排序比较，**不是检测结果**。10 s 窗口 −12 dB 各模型 4/4、−18 dB 多数 3/4–4/4 高于干净合成背景，但相对全部 55 条 test music 负例的最大值，所有模型、所有 dB 档均为 **0/4**，且均低于各自校准阈值。
2. 因此原报告“−18 dB CED-Small 排序更好”不成立：CED-Small 在 −18 dB 仅与 Zipformer 同为 4/4 高于干净合成背景，仍低于自身阈值且相对全部音乐负例 0/4；不能作为弱音乐优势。
3. 弱音乐在主要窗口（10 s、5 s）**全部漏检**；W2 的 1 个边界单例不改变“弱音乐几乎不可检出”的结论。低 music 分数绝不能解释为“确认无音乐”，系统输出只能是 `true` / `null`。

### 5.2 混合场景（F7）

`mixed-wind-rain` 与 `mixed-wind-music` 在所有模型、所有窗口均为 0/4，且全部是**结构性 0**：wind 在所有模型、所有窗口下校准阈值均为 `null`，双检出必然不成立；其中 `mixed-wind-rain` 在 Zipformer 全部窗口及 CED-Small w2 还同时缺 rain 阈值。不能把它们当作模型共同的“多标签能力短板”来解读。唯一有信息量的是 `mixed-rain-speech`：10 s 窗口 tiny 3/4、mini 3/4、small 4/4，zipf 因 rain 无阈值为结构性 0/4；5 s 窗口 tiny 2/4、mini 3/4、small 3/4；2 s 窗口 tiny 1/4、mini 1/4，small 因 w2 rain 阈值缺失为结构性 0/4。

### 5.3 速度、RTF、窗口时长与资源（F4/F8）

RTF 修正为逐窗独立计算：`rtf = computeMs / ((endSample - startSample) / 16000 * 1000)`，不再使用缓存或固定分母；partial 窗按实际样本数计时长。首次重跑起使用 Node v22.23.2；旧 c5dca84 聚合记录 Node v22.23.4，绝对延迟不与旧值混比。全部复核数字如下（不写旧“≈3 s”等概数）：

#### 10 s / 1 线程（126 行，143 次推理；主对比运行）

| 候选 | 冷启动 ms | compute p50 / p95 ms | RTF p50 / p95 | 全程耗时 ms | worker RSS 加载→结束/峰值 MiB | GC 后斜率 KiB/行 |
|---|---:|---:|---:|---:|---:|---:|
| zipformer-small | 496.9 | 130.245 / 137.824 | 0.013 / 0.014 | 19822.1 | 126.9 → 389.4 | 1399.6 |
| ced-tiny | 71.8 | 24.494 / 25.627 | 0.002 / 0.003 | 4412.4 | 80.9 → 219.1 | 1071.6 |
| ced-mini | 73.6 | 33.075 / 35.232 | 0.003 / 0.004 | 5636.6 | 85.5 → 225.3 | 1088.7 |
| ced-small | 83.3 | 52.37 / 54.722 | 0.005 / 0.005 | 8368.2 | 98.3 → 239.7 | 1093.8 |

#### 全窗口资源（1 线程；RTF 按实际窗口时长逐窗计算）

| 窗口 | 候选 | 推理次数（partial 窗） | compute p50 / p95 ms | RTF p50 / p95 | RTF min–max | 行 RSS 首→末 MiB | 行 RSS 斜率 / GC 后斜率 KiB/行 |
|---|---|---:|---:|---:|---:|---:|---:|
| 10 s | zipformer-small | 143（8） | 130.245 / 137.824 | 0.013 / 0.014 | 0.012380–0.021182 | 218.4 → 389.4 | 1400.5 / 1399.6 |
| 10 s | ced-tiny | 143（8） | 24.494 / 25.627 | 0.002 / 0.003 | 0.002399–0.005024 | 88.2 → 219.1 | 1072.4 / 1071.6 |
| 10 s | ced-mini | 143（8） | 33.075 / 35.232 | 0.003 / 0.004 | 0.003156–0.006496 | 92.2 → 225.3 | 1089.8 / 1088.7 |
| 10 s | ced-small | 143（8） | 52.37 / 54.722 | 0.005 / 0.005 | 0.004929–0.008280 | 106.1 → 239.7 | 1094.7 / 1093.8 |
| 5 s | zipformer-small | 400（2） | 60.561 / 63.903 | 0.012 / 0.013 | 0.011668–0.021186 | 191.6 → 354 | 1329.9 / 1328.7 |
| 5 s | ced-tiny | 400（2） | 12.231 / 13.28 | 0.002 / 0.003 | 0.002332–0.005864 | 88.2 → 240.7 | 1249.9 / 1249.2 |
| 5 s | ced-mini | 400（2） | 16.443 / 18.477 | 0.003 / 0.004 | 0.003138–0.005868 | 92.8 → 242.9 | 1229.8 / 1229.4 |
| 5 s | ced-small | 400（2） | 25.92 / 40.564 | 0.005 / 0.009 | 0.004871–0.018246 | 106.6 → 258.8 | 1246.9 / 1246 |
| 2 s | zipformer-small | 1172（1） | 25.463 / 28.974 | 0.013 / 0.014 | 0.012025–0.037229 | 156.5 → 351.4 | 1596.4 / 1595.6 |
| 2 s | ced-tiny | 1172（1） | 5.152 / 5.847 | 0.003 / 0.003 | 0.002422–0.005710 | 86.6 → 262.2 | 1438.4 / 1438 |
| 2 s | ced-mini | 1172（1） | 6.52 / 7.023 | 0.003 / 0.004 | 0.003114–0.005572 | 91 → 270.1 | 1467 / 1466.4 |
| 2 s | ced-small | 1172（1） | 10.139 / 11.806 | 0.005 / 0.006 | 0.004852–0.009108 | 103.2 → 279.4 | 1442.8 / 1441.9 |

#### 线程数对比（10 s 窗口；t1 来自 main-w10，t2/t4 来自 main-w10-t24）

| 候选 | t1 耗时 ms | t2 耗时 ms | t4 耗时 ms | 原始分数逐位一致 | 阈值/AP/混淆矩阵一致 |
|---|---:|---:|---:|---|---|
| zipformer-small | 19822.1 | 14282.4 | 12393.6 | 否（最大绝对差 0.01259） | 是 |
| ced-mini | 5636.6 | 4379.9 | 3818.1 | 是 | 是 |
| ced-small | 8368.2 | 5936.5 | 4548.6 | 是 | 是 |

**资源解读**：

- 10 s / 1 线程主对比：CED 三档 compute p50 为 24.5–52.4 ms（Zipformer 130.2 ms，约 2.5–5.3×），RTF p50 0.002–0.005（Zipformer 0.013）；worker RSS 加载→峰值为 tiny 80.9→219.1、mini 85.5→225.3、small 98.3→239.7 MiB，Zipformer 126.9→389.4 MiB。
- 行级 RSS 随音频行线性增长（GC 后斜率仍为 1072–1400 KiB/行，2 s 窗口 1438–1596 KiB/行），为 native 侧增长，GC 无法回收；必须依靠已验证的 **worker 有界轮换**。
- 全程耗时（10 s t1）：Zipformer 19822.1 ms、tiny 4412.4 ms、mini 5636.6 ms、small 8368.2 ms；**tiny 不是 ≈3 s**。旧 c5dca84 报告中 tiny 的旧值为 4831.9 ms，仅作历史记录，不用于本表比较。
- 线程数：t1/t2/t4 下 zipf 19822.1→14282.4→12393.6 ms，mini 5636.6→4379.9→3818.1 ms，small 8368.2→5936.5→4548.6 ms（tiny 仅 t1 测量，未做 t2/t4）；三者 6 组阈值/AP/混淆矩阵决定一致；mini/small 原始分数逐位一致，zipf 最大绝对差 0.01259 但不改变任何阈值、AP 或混淆矩阵。

### 5.4 轮换、超时与资源回收（保留能力）

- **轮换**：子集 manifest 16 轮（2 候选 × 8 轮，每 worker 30 行 / 32 次推理）：`uniqueWorkerPids=16`、`allComplete=true`、16/16 进程退出且 PID 消失，每 worker 恰好 32 次调用；mini worker 峰值 RSS 126–126.9 MiB、耗时 1739.5–1890.9 ms，zipf 283.7–284.6 MiB、5233.2–5313.9 ms；协调器 RSS 增长 2.55 MiB。
- **真实硬超时**：w10 zipf、`worker-ttl-seconds=1.0`：`exitCode=null`、`signal=SIGTERM`、`killedByTimeout=true`、`pidGone=true`、仅评分 3/126 行、`coverageComplete=false`、`complete=false`、`partialOutputDiscarded=true`、`outputErrors=["missing-rows:123"]`、`elapsedMs=1358`；输出目录仅保留 summary/job，无 scores 文件。
- 保留并验证 worker 轮换、超时强杀、PID 回收与 partial 输出丢弃；无部分结果被提升为完整证据。

## 6. 与 PR #45 真实票据接口的隔离衔接（F3）

`ticket-binding.mjs` 按真实 #45 `f1362d746851f9726c258e7598504b3d868f2cfb` 契约重写：

1. **wrapper 形状**：evidence 只能是 `{visual:{subjects}, acoustic:{basis,evidenceId,bvid,analyzer,sounds,musicPresent,observedAt}}`；原 R5 的平铺 7 字段被真实 `buildLivePassiveObservation` 拒绝。
2. **防伪造提升**：移除 `complete(workerResult)` API；生产者只通过 `submit({runWorker,...})` 一次性票据发起，worker 结果先经严格白名单与保留字段拒绝，再核对 `bindingDigest = sha256(['h05-r5.worker-binding.v1', token, requestId, audioSha256, modelSha256, scores])`、完整 527 分、模型/音频 SHA、agreement/revision 未变、单调时钟与实际时钟严格次序。任何伪造、篡改、重放、reserved 字段（含 `musicPresent=false` / `evidenceId` / `observedAt` 等）在调用 seal 之前拒绝；`evidenceId` 包含完整 527 分摘要与票据/音频/模型/观察信息，分数变化会改变 evidenceId。
3. **真实接口验证**：单测直接加载 vendored 的 #45 固定版三文件（`life-passive-observation-source.mjs`、`life-agreement-kernel.mjs`、`life-private-policy.mjs`，PIN SHA-256 校验），执行 `buildLivePassiveObservation` / `beginEvidence` / `finish` / `record`；接受正确 wrapper，拒绝平铺形状；11 类伪造/篡改/重放/时钟/保留字段拒绝均不触达 seal。
4. **边界**：仍为 research-only / `simulationOnly` 辅助，不含生产接线、不产生 `verified-acoustic`、不代表常驻或 T05/T07 放行；`observedAt` 可靠性依赖真实 #45 端口与父进程时钟，真实接线未完成。

## 7. 推荐依据与真实盲测建议（不预设 CED-Mini 胜出）

**合成对照数据不支持任何候选“全面胜出”，也不支持预设 CED-Mini 胜出。** 按实测真实差异：

| 候选 | 真实优势 | 真实短板 |
|---|---|---|
| zipformer-small（A0 对照） | 合成 water AP 全窗口最高（w10 1.000/w5 0.976/w2 0.805），w5 other 阈值可校准且 AP 0.948 | wind/rain 全部窗口无校准阈值（null）；速度最慢、RSS 峰值最高；w2 other AP 0.533 明显偏低；混合 rain+speech 因 rain 无阈值为结构性 0 |
| ced-tiny | 速度最快、内存最低（w10 加载 80.9→219.1 MiB）；rain AP 最高（w10 0.994/w5 0.996）；music AP 最高（w10 0.742/w5 0.759/w2 0.755）；other w10/w5 AP 1.0 | wind 无阈值；w10 water AP 0.397、w5 0.344、w2 0.555；w10 speech recall 0.9；music 阈值下 recall 0.375/0.344/0.375；弱音乐 0/20 全漏 |
| ced-mini | 工程折中：compute p50 33 ms、RTF 0.003、加载 85.5→峰值 225.3 MiB；wind AP 0.578（w5 0.564）高于 zipf；rain 可校准（AP w10 0.888/w5 0.842/w2 0.747）；speech AP 1.0 recall 0.9 | water AP 0.130/0.190/0.261 远低于 zipf（合成水流）；music AP 从未超过 zipf/tiny，music 阈值下 recall 仅 0.344/0.313/0.344；弱音乐 0/20 全漏；w2 rain recall 仅 0.029 |
| ced-small | speech w10/w5 recall 1.0 最高；mixed rain+speech w10 4/4 最好；wind AP 0.579 与 mini 相当 | 资源消耗高于 tiny/mini；rain AP/recall 低于 tiny（w10 recall 0.618 vs 0.882 mini / 1.0 tiny）；music AP 最低（0.670/0.670/0.657）；music 阈值下 recall 0.25/0.25/0.219；w2 rain 无阈值；弱音乐 0/20 全漏 |

**真实盲测建议**（待所有者授权素材与许可确认后执行）：

1. 真实素材尚未授权，正式真实盲测 **BLOCKED**；不得以本轮合成数据宣告无音乐证据可靠、常驻安全或 T05/T07 放行。
2. 建议取得授权后，使用真实录制或真实来源的风、雨、水、语音、弱背景音乐、混合（尤其 rain+speech）分层素材，校准集与测试集按来源/录音分离，盲测清单仍只含 `blindId/file/sha256/durationMs` 四项并严格校验 SHA；报告只输出聚合结果。
3. 候选选择：若需收敛为进入真实盲测的最小工程候选集，可保留 **CED-Mini 作为资源/雨声/语音折中候选之一**，但不得预设其胜出；应同时保留 **CED-Tiny**（最低成本、rain/music AP 最高）与 **CED-Small**（语音召回与 mixed rain+speech 最好）以及 **Zipformer-small** 作为 A0 对照，至少在小规模先导盲测中比较后按真实数据决定。
4. 重点验证目标：wind 是否能获得真实可校准阈值（当前全部模型 null）；弱音乐在真实录音中的可检出性（当前主要窗口 0/20，换模型不能解决，需要真实弱音乐专测或考虑专用音乐检测方案）；water 在真实水声上的表现（zipf 对程序合成水流的高 AP 不可外推）；rain+speech 混合与 10 s 主窗口选择（2–5 s 仅用于时间定位，不单独作为环境音判决）。
5. 工程上继续使用 worker 有界轮换、硬 TTL 超时、PID 回收与 partial 丢弃；输出仅允许 `true` / `null`；不宣称常驻安全。

## 8. F1–F8 逐项处理结果

详见证据目录 `F1_F8_FIX_RECORD.md`（含每项问题、修复、验证与证据路径）。

| 编号 | 独立报告问题 | 本轮处理结果 | 验证 |
|---|---|---|---|
| F1 | 10 s water AP 漏报为 `—*`；宣称“同输入全面优于 Zipformer”不成立 | 补齐 water 全候选全窗口 AP/阈值/P/R（w10 zipf 1.000、tiny 0.3965、mini 0.1298、small 0.6772；w5 0.976/0.344/0.190/0.588；w2 0.805/0.555/0.261/0.757）；报告删除“全面优于”，按表列真实优劣势 | 修订报告 §4/§7；aggregate 与独立复算一致；旧报告表述已替换 |
| F2 | 阈值未按 quality 过滤、同 recall 未取最低；AP/混淆矩阵未限制 quality.ok | `evaluate-blind.mjs` 对齐 #48：quality.ok only、cal precision≥0.90 且 tp>0、max recall、同 recall 取最低合格阈值、支持不足→null、tie-group AP、test 仅 quality.ok；quality 拒绝行单独计数与场景披露 | 单测 #7–#9 通过；aggregate 中 12 个评估均 qualityOk 37/81、qualityRejected 2/6；独立 Python 复算 12/12 一致 |
| F3 | 平铺 7 字段被真实 #45 拒；`complete(workerResult)` 可被调用方伪造结果提升 | `ticket-binding.mjs` 改为真实 wrapper 形状、`submit({runWorker})` 单次票据、bindingDigest 覆盖 scores、scoresDigest 进 evidenceId、白名单/保留字段/重放/时钟拒绝；vendored #45 固定版三文件做真实契约测试 | 18/18 单测通过；ping 真实 #45 `buildLivePassiveObservation` 接受 wrapper、拒绝平铺；11 类拒绝且 seal 未调用 |
| F4 | evaluator 不校验行数/重复/元数据/完整分数/样本数/音频 SHA/coverage；RTF 硬编码或信任缓存 | 严格校验清单/真值/分数：126 行、0 重复/缺失/多余、元数据 0 错、样本偏差 ≤0.5 ms、527 分范围与 group 映射、quality 一致、逐窗 coverage；RTF 用实际窗口样本数独立重算；旧 w2 不完整数据被拒绝 | `independent-recompute.json`：跳过窗口 0、full vectors 6860、entries 3,615,220、group error 0、rtf error ≤1e-6；负控旧 w2 `acceptedByStrictRules=false` |
| F5 | manifest 黑名单可夹带、空清单 exit0、非法 threads/TTL 可用、worker 未核音频 SHA、失败仍写 partial scores | `run-compare.mjs` 严格白名单、空清单/重复/非法参数 fail-closed、预算预检、worker 读前 SHA 校验、±1 ms 样本校验、仅完整 run 写 scores 否则删除并标 `partialOutputDiscarded`；summary 升至 v2；新增轮换与超时实测 | 18/18 单测通过；16 轮轮换 unique PID 16、全部 complete/pidGone；真实 TTL 超时 `killedByTimeout=true`、无 scores 文件；轮换与回收能力保留 |
| F6 | 旧报告把“高于干净合成背景”误读为检出，称 −18 dB CED-Small 排序更好 | 报告严格区分 aboveCleanBackground 与检测；列出全量 55 条音乐负例最大值比较（所有模型全 dB 0/4）；如实保留 w10/w5 全模型 0/20、w2 zipf 1/20 单例（其余 0/20），不作“更高 dB 可检出”结论 | 弱音乐表与 aggregate/独立复算一致；报告 §5.1 已删除误导表述 |
| F7 | 把 wind-rain / wind-music 0/4 当作共同多标签短板 | 报告明确 wind 相关 0/4 为结构性必然（wind 阈值全模型全窗口 null；zipf/small 部分场景还缺 rain 阈值），仅 mixed-rain-speech 有信息量，并列出各窗口数值 | 报告 §5.2 与混合表；aggregate structural 标记与独立复算一致 |
| F8 | 报告概数/错误数值：tiny ≈3 s、small RSS 242、w10 9 runs、Node 版本混比 | 全部改用 fresh 可复核数字：tiny 10 s 全程 4412.4 ms；small 峰值 239.7 MiB（行 RSS 106.1→239.7）；w10 共 10 runs；明确 fresh Node v22.23.2 与旧聚合 v22.23.4 不混比 | 报告 §5.3 资源表来自 `main-w10/w5/w2` fresh summary；`build-aggregate` host 字段记录 Node v22.23.2 与 host-note |
| F9 | 许可记录 | 仅随实验记录、不另作法律结论；按所有者 R8 裁定不据此排除候选（报告 §1.1 保留许可记录） | 资产表 |

## 9. 限制与未完成项

- 真实素材未授权：正式真实盲测 **BLOCKED**；本轮无任何真实风雨/水声/语音/弱音乐/混合证据。
- CED-Base int8 下载不完整，未加载、未实测，保持 **BLOCKED**；未下载或运行任何未授权新模型。
- 不修改生产代码与真实声学接入；`ticket-binding.mjs` 仅辅助 fixture 验证，不是生产接线，不产生 `verified-acoustic`。
- 不宣告无音乐证据可靠、常驻安全或 T05/T07 放行；不合并、不部署。
- 未上传原始音频；仓库仅提交聚合派生数据与固定哈希。

## 10. 证据导航

- 修订复算证据目录：`docs/testing/evidence/r4-h05-r5-r2-recompute-20261231/`
  - `synthetic-control-aggregate.json`（`h05-r5.evidence.v2`，12 评估）
  - `independent-recompute.json`（独立 Python 复算，0 mismatch）
  - `rotation-summary.json`、`threads-summary.json`、`timeout-guard-summary.json`
  - `metrics-all-windows.csv`、`resources.csv`
  - `candidate-tests.tap.txt`（18/18）
  - `F1_F8_FIX_RECORD.md`、`SHA256SUMS.txt`
- 原 R5 聚合证据路径同步更新：`docs/testing/evidence/r4-h05-r5-acoustic-compare-20261231/synthetic-control-aggregate.json`
- 真实 #45 契约 fixture：`test/fixtures/h05-r5/pr45-f1362d74/`（固定版拷贝，PIN SHA-256 在单测与 fix record 中校验）
- 旧候选 `c5dca84` 原始数值保留于 git 历史，供对比与负控使用。
