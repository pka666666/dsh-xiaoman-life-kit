# R4-H05-R5-R2｜F1–F8 逐项修订记录与复算证据

- 任务：R4-H05-R5-R2（修订 R5 声学实验工具、实验指标及技术选型报告）
- R5 原候选：`c5dca84568abdb9769c97b014649ad11c6b4574e`
- 独立退回报告：`f418410950b73e8dc3126515e82b922bd3b5c842`（PR #48 issuecomment-8253488982）
- 评估口径对照：PR #48 `026778db0df216d6fd82ca0ab00188a61c7b2703`
- 真实票据接口对照：PR #45 `f1362d746851f9726c258e7598504b3d868f2cfb`
- 运行时：`sherpa-onnx-node@1.13.8`；新完整分数运行环境 Node v22.23.2（旧 c5dca84 聚合记录 Node v22.23.4，不混比延迟）
- 边界：不可上传原始音频；未改生产代码/真实声学接入；未下载/运行未授权新模型；未执行正式真实盲测；不宣告无音乐证据可靠、常驻安全或 T05/T07 放行。

## 汇总表

| 编号 | 问题 | 处理结果 | 验证与证据 |
|---|---|---|---|
| F1 | 10 s water AP 被误标为 `—*`；旧结论“同输入全面优于 Zipformer”不成立 | 修复 water 组映射与报告；列出全窗口全候选真实 AP：w10 zipf 1.0000 / tiny 0.3965 / mini 0.1298 / small 0.6772；w5 0.9762 / 0.3439 / 0.1901 / 0.5883；w2 0.8050 / 0.5545 / 0.2613 / 0.7569；删除“全面优于”，按实测列各模型优劣 | `synthetic-control-aggregate.json`、`metrics-all-windows.csv`、`independent-recompute.json`（12/12 一致）；报告 §4/§7 |
| F2 | 阈值拟合未按 `quality.ok` 过滤；同 recall 未取最低；AP/混淆矩阵未限制 quality 行 | `evaluate-blind.mjs` 对齐 #48：仅 quality.ok、cal precision≥0.90 且 tp>0、最大化 recall、**同 recall 取最低合格阈值**、支持不足→null、tie-group AP、test 仅 quality.ok；quality 拒绝行单独计数 | 单测 #7–#9 通过（`candidate-tests.tap.txt`）；12 评估均为 cal 37 ok/2 rejected、test 81 ok/6 rejected（test 拒绝场景 4 类）；独立 Python 复算 12/12 一致 |
| F3 | 平铺 7 字段被真实 #45 拒绝；`complete(workerResult)` 可由调用方伪造结果提升 | `ticket-binding.mjs` 输出 `{visual:{subjects}, acoustic:{7 键}}`；仅 `submit({runWorker})` 单次票据，移除 `complete()`；白名单/保留字段拒绝；bindingDigest 覆盖 token+requestId+audioSha256+modelSha256+scores；evidenceId 包含 scores 摘要；声称/伪造/重放/时钟非法均在 seal 前拒绝；真实 #45 固定版三文件 vendored 并校验 PIN，直接跑 `buildLivePassiveObservation`/`beginEvidence`/`finish`/`record` | 单测 #15–#18 通过；真实 #45 接受 wrapper、拒绝平铺；11 类拒绝且 seal 未被调用；fixture：`test/fixtures/h05-r5/pr45-f1362d74/` |
| F4 | evaluator 不校验行数/重复 ID/缺失行/元数据/完整分数/样本数/音频 SHA/coverage；RTF 计算不可靠 | 严格校验：清单 126 行/唯一/音频 SHA 126 全匹配/0 不匹配；真值 126（cal 39/test 87）；12 文件 1512 行、重复 0/缺失 0/多余 0/元数据错 0；样本偏差最大 0.5 ms（±1 ms 内）；6860 窗、skipped 0、partial 44；6860 条完整 527 分向量共 3,615,220 项有限且在 [0,1]；group 映射误差 0；RTF 用 `computeMs/(实际窗口样本数/16000*1000)` 独立重算（缓存差 ≤1e-6） | `independent-recompute.json`：12/12 tag、mismatchCount 0、fullScoreEntriesChecked 3,615,220、windowsScored 6,860；旧 c5dca84 w2 负控 `acceptedByStrictRules=false`（688 skipped windows / 72 行含跳过 / 68 行零评分，每文件 172 skipped/18/17） |
| F5 | manifest 黑名单可夹带字段、空清单 exit0、非法参数（threads abc/0、负 TTL）可通过、worker 未核音频 SHA、失败仍写 partial scores | `run-compare.mjs` 严格白名单（顶层 schema/note/rows；行仅四键，重复/空/非法 fail-closed）；参数严格校验（threads 1..64 不重复、window 2/5/10、maxCalls≥计划窗数、TTL (0,3600]）；worker 读前 SHA 校验与样本±1 ms；仅完整覆盖 run 写 scores，否则删除并标记 `partialOutputDiscarded`；summary schema `h05-r5.compare-summary.v2`；保留 worker 轮换/TTL 强杀/PID 回收 | 单测 #4–#6、#14 通过；轮换 16 轮：uniqueWorkerPids 16、全部 calls=32/rows=30、complete=true、pidGone=true、协调器 +2.55 MiB（`rotation-summary.json`）；真实 TTL=1.0 s 超时：exitCode null、SIGTERM、killedByTimeout true、pidGone true、3/126 行、partialOutputDiscarded true、输出目录无 scores 文件（`timeout-guard-summary.json`） |
| F6 | 旧报告将“−12 dB 4/4 高于干净合成背景”误读为检测；称“−18 dB CED-Small 排序更好” | 报告严格区分排序对照与阈值检测；列出全部 55 条 test music 负例最大值比较（所有模型所有 dB 均 0/4）；如实保留：w10 与 w5 所有模型弱音乐 0/20 全漏；w2 zipf 1/20（仅 −12 dB 1/4 边界单例），w2 其余模型 0/20；不声称更高 dB 可检出或低分=无音乐；删除 CED-Small −18 dB 优势说法 | `synthetic-control-aggregate.json` weakBackgroundMusic 与独立复算一致；报告 §5.1 |
| F7 | 旧报告把 `mixed-wind-rain` / `mixed-wind-music` 0/4 当作共同多标签短板 | 报告明确：wind 在所有模型所有窗口校准阈值为 null，wind 相关 0/4 均为结构性必然（zipf 全窗口及 small w2 的 wind-rain 还缺 rain 阈值）；仅有信息量的是 `mixed-rain-speech`：w10 tiny 3/4、mini 3/4、small 4/4（zipf 结构性 0/4）；w5 tiny 2/4、mini 3/4、small 3/4；w2 tiny 1/4、mini 1/4（small 结构性 0/4） | aggregate mixed structural 标记、独立复算一致；报告 §5.2 |
| F8 | 旧报告概数/错误数值：tiny 全程 ≈3 s、small RSS 242、w10 9/9 runs、Node 版本混比 | 全部改用 fresh 可复核值：tiny w10 t1 全程 **4412.4 ms**（旧 c5dca84 历史值 4831.9 ms 仅注记）；small worker RSS 加载 98.3 → 峰值 **239.7 MiB**（行采样 106.1→239.7）；w10 共 **10 runs**（4 t1 + zipf/mini/small 各 t2/t4 共 6）；明确 fresh Node v22.23.2 与旧聚合 v22.23.4 不混比；20 逻辑核/31.8 GiB 一致 | fresh `main-w10/main-w10-t24/main-w5/main-w2` 原始 summary 与 `synthetic-control-aggregate.json` host 字段；`resources.csv`；报告 §5.3 |
| F9 | 许可记录边界 | 仅随实验记录、不另作法律结论；按所有者 R8 裁定不据此排除候选 | 报告 §1.1 |

## 关键复算证据

- **新完整分数重跑**（修订 runner，2026-12-31，Node v22.23.2）：
  - w10：4 候选 t1 + zipf/mini/small t2/t4，共 10 runs；每 run 126/126 行、143/143 推理、complete=true。
  - w5：4 候选 t1，每 run 126/126 行、400/400 推理、complete=true。
  - w2：4 候选 t1，每 run 126/126 行、1172/1172 推理、complete=true（旧 c5dca84 每候选 1000/1172，172 skipped、18 行含跳过、17 行零窗口，已通过新完整分数修复）。
  - 与旧完整分数逐窗比对：w10 143/143、w5 400/400、w2 旧有 1000/1000 的 full/group 分数完全相同；新补 172 窗。
  - 4 候选标签 CSV SHA-256 均为 `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429`。
- **严格校验（aggregate 与独立 Python 复算一致）**：manifestRows 126 / unique 126 / audioSha256Verified 126 / mismatches 0；truth 126（cal 39 / test 87）；scoreFiles 12；rows 1512；duplicate/missing/extra 0；metadataMismatches 0；sampleCountMaxDeviationMs 0.5；windowsPlanned = windowsScored = 6860；skipped 0；partial 44；fullScoreVectors 6860；fullScoreEntries 3,615,220；groupMappingMaxAbsError 0.0；rtfMaxAbsError ≤1e-6；qualityConsistentAcrossFiles true。
- **独立复算**：`independent-recompute.py` 不导入 Node evaluator；比对的 12/12 tag（rows、AP、阈值、混淆矩阵、分数分布、RTF、RSS、弱音乐、混合计数）全部一致，`mismatchCount=0`。
- **轮换**：16 轮（2 候选 × 8 轮）：uniqueWorkerPids=16，全部 complete=true、pidGone=true、calls=32、rows=30；mini worker 峰值 126–126.9 MiB、耗时 1739.5–1890.9 ms；zipf 283.7–284.6 MiB、耗时 5233.2–5313.9 ms；协调器 RSS 增长 2.55 MiB。
- **硬超时**：w10 zipf、TTL=1.0 s：exitCode null、signal SIGTERM、killedByTimeout true、pidGone true、rowsScored 3/126、coverageComplete false、complete false、partialOutputDiscarded true、outputErrors `["missing-rows:123"]`、elapsedMs 1358；无 scores 文件残留。
- **线程**：t1/t2/t4 的 6 组阈值/AP/混淆矩阵决定一致；mini/small 原始分数逐位一致，zipf 最大绝对差 0.01258993 但不影响阈值、AP、混淆矩阵；t1/t2/t4 耗时：zipf 19822.1/14282.4/12393.6 ms，mini 5636.6/4379.9/3818.1 ms，small 8368.2/5936.5/4548.6 ms（tiny 仅测 t1）。
- **单测**：`node --test test/h05-r5-isolated-adapters.test.mjs` **18/18 pass，exit 0**；TAP 全量保存于 `candidate-tests.tap.txt`。既有 `h05-acoustic-probe` / `h05-r3-runner-fixes` / `h05-r3-stability` 合跑 27 pass / 2 skipped / 0 fail（不属于本目录测试）。

## 报告与推荐口径修订

- 已重写 `docs/testing/R4_H05_R5_MATURE_ACOUSTIC_SELECTION_20261231.md`，补齐 w10/w5/w2 全组全候选 water/阈值/P/R；修正 RTF、窗口与资源表；补充弱音乐与混合的正确解释。
- 推荐不再预设 CED-Mini 胜出：真实数据不支持任何候选全面胜出。CED-Mini 仅在工程效率（速度/内存）与 rain/wind/speech 折中上可作为进入真实盲测的候选之一；CED-Tiny 速度最快、内存最低、rain/music AP 最高；CED-Small speech recall 与 mixed rain+speech 最好但资源更高、rain/music 较弱；Zipformer 合成 water AP 最高但 wind/rain 无阈值、速度内存最差。所有候选弱音乐 0/20 全漏（w2 zipf 仅 1/20 边界单例），wind 全部无有效阈值。
- 真实盲测仍 **BLOCKED**，待所有者素材授权与许可确认；建议分层真实素材盲测，保留 Zipformer A0 对照并同时评估 CED-Tiny/Mini/Small，重点验证 wind 可校准性、弱音乐、真实水声、rain+speech 混合；不宣告无音乐证据可靠、常驻安全或 T05/T07 放行。

## 证据文件清单

- `synthetic-control-aggregate.json`（schema `h05-r5.evidence.v2`，12 evaluations）
- `independent-recompute.json`（schema `h05-r5-r2.independent-recompute.v1`）
- `rotation-summary.json`、`threads-summary.json`、`timeout-guard-summary.json`
- `metrics-all-windows.csv`、`resources.csv`
- `candidate-tests.tap.txt`
- `F1_F8_FIX_RECORD.md`、`SHA256SUMS.txt`
