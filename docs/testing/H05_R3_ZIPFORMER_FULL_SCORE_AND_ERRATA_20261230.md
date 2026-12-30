# R4-D05-R4-R2：H05-R3 完整 527 类分数、长稳入口与原报告勘误（2026-12-30）

任务编号：R4-D05-R4-R2。管理依据：`origin/main` `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51` 的 `docs/current/management/开发须知.md`（项目管理 v2）与 `management/status` 任务卡 `450f476fc806d2c2300adbf2009a3e2ca3cd1969`（R4-D05-R4-R2）。锁定设计、生产运行时代码、`management/status` 均未修改；本报告不构成 T05/T07 或生产接入放行依据。

| 对象 | 固定标识 |
|---|---|
| 候选基线（PR #46 固定 HEAD） | `3f39aafc11d662664cb01ded21d715a3982dffaf`（分支 `codex/r4-d05-r4-acoustic-isolated-fixes`，父 `3b364d42e77dde7aae9713f5746e27fdb30bd9d6`，基线 `f9a239b717c1022727f251c9f3886dd7ffbff3c1`） |
| 本次交付分支 | `codex/r4-d05-r4-r2-acoustic-completion`（从固定候选切出的新分支；固定 HEAD 以交付 PR 的提交和交付评论为准） |
| 原实施者证据 | PR #46 评论 2026-12-30T14:43:28Z；原失败实测报告与证据分支 `e81c7f924f7cfdc65bf8ee1dce75d3cf777d680f`（不修改） |
| 独立验收参考 | `docs/testing/H05_R3_ZIPFORMER_WINDOWS_LOCAL_ACCEPTANCE_20261230.md` @ `efd2fa04415bc8c1f3a988db4135578afb057108`（不修改） |
| 模型（未更换） | `k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15` @ `c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95`；`model.int8.onnx` SHA-256 `69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c`；标签 SHA-256 `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429`，527 类 |
| 运行时（未更换） | `sherpa-onnx-node@1.13.8` + `sherpa-onnx-win-x64@1.13.8`，tarball integrity 与 Host 锁文件固定值校验通过 |

## 0. 结论摘要

1. **交接与隔离**：原实施者在 PR #46 提交的固定 HEAD 未移动，最后提交与证据评论后无新增远端提交；本次从该 HEAD 新建独立分支实施，不写原分支、不改原证据分支、不改 `management/status` 或锁定设计，不合并、不部署、不放行 T05/T07。
2. **完整分数**：`compute` 已从 `(stream, -1)` 改为 `(stream, labelIndex.labelCount)`（527）。每次推理校验 0–526 每个索引恰好出现一次、索引唯一、索引越界/重复拒绝、名称与标签文件一致、概率有限且在 `[0,1]`；任一缺失或异常即抛出 `NativeOutputValidationError`，整行所有组保持 `unknown`（JSON `null`、CSV 空单元格），不写成 0、不生成无音乐结论。
3. **完整指标重算**：本机 Windows 真实模型复跑 3 个线程档（1/2/4）共 378 个（线程,行）组全部得到 527 个完整类分数（`raw-events.csv` 199,206 条事件）；阈值与独立验收一致。检出结论不变：wind/rain 无可达阈值、weak music 20/20 漏检、other 的阈值仅噪声级且测试精确率 0.6667；完整分数下 music Average Precision 为 0.737835（截断时为 0.599）。
4. **长稳入口**：新增 `run-stability.mjs` / `run-stability.ps1`，默认 `--iterations 2000 --max-hours 2`，可配置调用次数、时长、间隔、线程、RSS 上限；带进程内 RSS 检查、信号/时间停止、父进程硬超时与逐次 JSONL。实施者本机真实模型执行 **2000 次连续推理**：2000/2000 全部返回完整 527 类、0 异常，耗时 269.8 s；RSS 从 224,731,136 B 升至 1,071,136,768 B（净增 846,405,632 B，约 807.20 MiB），全程斜率 398,035.3 B/次，末 500 次窗口净增 212,217,856 B、斜率 405,946.3 B/次，**未出现平台期**（`plateauDetected=false`），峰值进程 maxRSS 1,072,058,368 B，未触发 4096 MiB 上限。**2 小时运行未执行，待实测**；2000 次结果是实施者本地自测，独立验收待主控另派。
5. **worker 重复创建/退出/回收**：新增 `run-worker-lifecycle.mjs` / `run-lifecycle.ps1`。本机真实模型执行 6 个周期（每周期新进程、2 次完整 527 类推理）：6/6 exit 0、6/6 PID 退出后消失、telemetry 全部有效、子进程 RSS 246.9–247.4 MiB、父进程 RSS 增长 2,916,352 B（约 2.78 MiB，低于 64 MiB 限额）；包装层仅暴露 `compute`/`createStream`，无显式释放 API，回收由进程退出提供并以 PID/父进程 RSS 验证。
6. **CI 失败原因已实证**：PR #46 的 push CI 失败不是测试失败或 runner 不可用；工作流在任务级 `env` 使用了 GitHub 不允许的 `runner.temp` 上下文，工作流解析失败，run 记录为 `.github/workflows/ci.yml`、同秒 completed/failure、0 jobs。已改为 `github.workspace` 路径（actionlint 通过），并添加 `workflow_dispatch`、新脚本语法检查及 lifecycle/stability smoke 步骤。最终 CI 结果见本交付 PR 检查与交付评论。
7. **保留项**：无 shim 的 Windows 实际运行、root `package-lock.json` 生成与 integrity 校验、标签 SHA-256 pin、RTF/maxRSS 单位修复、输入门控、异常恢复、推理中硬取消与原有完整性检查全部保留并经本地复验。模型、阈值均未为通过而修改。

## 1. 交接、基线与范围

- 原实施者最后提交：`3f39aaf`（2026-12-30T14:42:55Z），PR #46 实施者证据评论发布于 2026-12-30T14:43:28Z；随后 PR 无新提交、无新评论、无新 review，HEAD 未移动。核对后本会话从该固定 HEAD 新建 `codex/r4-d05-r4-r2-acoustic-completion`，未触碰原实施者分支与工作区。
- 只改动隔离子范围：`scripts/h05-r3/run-benchmark.mjs`、新增 `scripts/h05-r3/run-stability.mjs`、`scripts/h05-r3/run-worker-lifecycle.mjs`、`scripts/h05-r3/run-stability.ps1`、`scripts/h05-r3/run-lifecycle.ps1`、`scripts/h05-r3/README.md`、`.github/workflows/ci.yml`、新增/调整测试与 `docs/testing/` 证据。没有生产入口、overlay、patch、模型或节律改动。
- 原实施者已完成的修复全部保留：npm 在隔离 runtime 目录内不带 `--no-save` 安装并强制根 `package-lock.json`；标签 SHA-256 pin；RTF=`computeMs/1000/audioSeconds`；Windows maxRSS KB→bytes；输入门控（空、<0.1 s、非 16 kHz、非有限）；异常原生事件 fail-closed；SAPI 实际时长；`limits` 使用实际计数；独立进程硬取消。

## 2. 完整 527 类分数与异常分数处理

- 标签索引加载：`loadLabelIndex()` / `buildLabelIndex()` 读取 `class_labels_indices.csv`，校验表头、三列、索引为整数且连续覆盖 `0..526`、索引/mid/display_name 均唯一且非空；当前文件得到 527 类。
- 推理调用：`computeOne()` 使用 `tagger.compute(stream, labelIndex.labelCount)`，不再使用 `-1`。
- 完整性校验：`validateCompleteEvents()` 在通用 `validateNativeEvents()` 之上要求事件数恰等于标签数、每个索引 `0..labelCount-1` 恰好一次、事件名与 `namesByIndex[index]` 完全一致；索引越界、重复索引、名称失配、非有限概率、概率超出 `[0,1]` 均抛错（`class-index-out-of-range`、`duplicate-event-index`、`label-name-index-mismatch`、`incomplete-events`、`non-finite-probability`、`probability-out-of-range` 等）。
- 失败保持 unknown：数据集行与滑窗推理均捕获 `InputValidationError` / `NativeOutputValidationError`，把全部组标为 `null`、状态 `unknown-model-output-rejected` 或 `unknown-input-rejected`，记录 `unknownScoreGroups` 与 `computeRejection`，绝不记 0、绝不输出“无音乐”。`scoreGroups()` 对独立单元输入中出现的非有限/越界组分数同样返回 `null` 并标 `invalid-score-in-output`；原先“部分事件缺失即 `null` unknown + `topKTruncated`”的单元级语义保留用于缺省/截断输入测试。
- 结果字段：`scoreSemantics.nativeComputeCall='AudioTagging.compute(stream, labelCount)'`、`requestedTopK=527`、`returnedEventCountsObserved=[527]`、`completeClassScoresObserved=true`、`topKTruncated=false`、`rowsWithTruncatedEvents=0`、`rowsWithIncompleteOrInvalidScores=0`。每行新增 `completeClassScores`，`raw-events.csv` 记录全部 527 个事件。
- 静态与单元回归：`test/h05-r3-stability.test.mjs` 覆盖索引唯一/连续、缺失、重复索引、越界索引、名称失配、非有限概率、异常分数保持 unknown、`tagger.compute(stream, labelIndex.labelCount)` 静态断言；原 `test/h05-r3-runner-fixes.test.mjs` 9/9 保留通过。

## 3. 完整分类指标重算（本机 Windows 真实模型）

环境：Windows 11 x64 build 10.0.26100（Windows PowerShell 5.1），Node v24.22.3 x64，npm 11.19.1，Intel Core i5-14600KF，20 逻辑核，31.8 GiB 内存。仅合成音频 + 本地 Windows SAPI，`naturalFieldRecordings=0`、`ownerSuppliedAudioRows=0`。

运行方式：

1. 从零准备并运行 `scripts/h05-r3/run-local.ps1`（新 `xiaoman-h05-r3` workdir，无 shim）：exit 0，92.1 s（含下载、npm 根 lock 生成、音频/SAPI 生成、混合与完整基准）。
2. 最终代码在已准备 workdir 直接运行 `node scripts/h05-r3/run-benchmark.mjs`：exit 0，76.3 s；下列指标与证据 CSV 来自这次最终代码运行（与从零运行的分类指标逐项一致）。

最终数据：`raw-events.csv` 首次运行后有 199,206 条事件、378 个（线程×行）组，每组恰好 527 条、索引 0–526 完整且唯一（`raw-events-coverage.csv`：378/378 complete）。三线程档的阈值与混淆矩阵一致；2/4 线程仅有极小的 Brier/ECE 第 5–6 位小数差异（见 `classification-metrics.csv`）。

阈值（仅校准集选择，探索性 0.90 精确率下限，未调参、未降低阈值）：

| 组 | 阈值 | 校准精确率 | 校准召回率 | 校准阳性/阴性 | 校准 unknown 行 |
|---|---:|---:|---:|---:|---:|
| wind | `null` | — | — | 10 / 27 | 0 |
| rain | `null` | — | — | 10 / 27 | 0 |
| water | 0.12311965 | 1.0 | 1.0 | 4 / 33 | 0 |
| speech | 0.91589057 | 1.0 | 0.7143 | 7 / 30 | 0 |
| music | 0.35380375 | 1.0 | 0.7143 | 7 / 30 | 0 |
| other | 0.0047237 | 1.0 | 0.75 | 4 / 33 | 0 |

完整分数下 1 线程测试集指标（81 行通过质量门的置信度支持；每组另有 6 行因质量门控被拒绝；unknown 分数行均为 0）：

| 组 | 阈值 | TP | FP | FN | TN | Precision | Recall | F1 | PR-AUC | AP | Brier | ECE |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| wind | `null` | 0 | 0 | 21 | 66 | 0 | 0 | 0 | 0.225736 | 0.240733 | 0.245424 | 0.242210 |
| rain | `null` | 0 | 0 | 34 | 53 | 0 | 0 | 0 | 0.585766 | 0.598947 | 0.417673 | 0.417038 |
| water | 0.12311965 | 6 | 0 | 0 | 81 | 1.0 | 1.0 | 1.0 | 1.0 | 1.0 | 0.044751 | 0.067709 |
| speech | 0.91589057 | 8 | 0 | 2 | 77 | 1.0 | 0.8 | 0.8889 | 1.0 | 1.0 | 0.000678 | 0.017042 |
| music | 0.35380375 | 8 | 0 | 24 | 55 | 1.0 | 0.25 | 0.4 | 0.733509 | 0.737835 | 0.285590 | 0.295309 |
| other | 0.0047237 | 6 | 3 | 0 | 78 | 0.6667 | 1.0 | 0.8 | 0.924802 | 0.930556 | 0.072687 | 0.071711 |

其他结果：weak-background-music 在 −12/−18/−24/−30/−36 dB 各 4 行，全部 `detected=0`、`belowThreshold=4`、`unknownScore=0`（共 20/20 漏检，Music 分数均低于阈值而非 unknown）；mixed scenes 33 行 `bothExpectedGroupsDetected=0`；unknown 评估 12 行全部被拒绝或保持未知（`rejectionRate=1.0`）；`noMusicConclusionEmitted=true`。这些数量与独立验收报告一致，支持“现有模型在合成素材上仍无可用风雨/弱音乐信号、维持隔离研究、不接生产”。

## 4. 对原实测报告的勘误

被勘误报告：`docs/testing/H05_R3_ZIPFORMER_WINDOWS_LOCAL_RESULTS_20261230.md` @ `e81c7f924f7cfdc65bf8ee1dce75d3cf777d680f`（原候选 `f9a239b` 的失败前实测）。原件与独立验收报告均不修改，勘误以本节及固定 SHA 引用为准。

| # | 原报告/原候选说法 | 更正 |
|---|---|---|
| 1 | 用 `compute(stream,-1)` 只返回 5 个事件，并把缺失组分数记为 0；“确认 wrapper 是否支持更大 top-k”待查 | `-1` 在本运行时/模型上只返回 top-5，是候选工具缺陷；`compute(stream, 527)` 返回完整 527 类。原报告把“组分数=0”当作截断值已接近事实，但原候选实际把缺失分数强制成 0，不能用于排序/置信度指标。修复后缺失/异常一律 unknown（null），不再为 0。 |
| 2 | RTF 表格 12.78–13.36，“比实时慢约 13 倍” | RTF 分母少除 1000，数值放大 1000 倍。正确 RTF=`computeMs/1000/audioSeconds`：原 run3 1 线程 127.754 ms/10 s → 0.0127754（约快 78 倍）。本次最终 1 线程 p50 139.679 ms/10 s → RTF 0.0139679（约快 72 倍）；2 线程 0.0084177，4 线程 0.007885。 |
| 3 | 持续每 10 s 推理一次，1 线程“会持续占约 1 个逻辑核”、4 线程约 4 核 | compute 进行中确实约 1 核/线程，但这是占空比约 RTF 的短脉冲。按每 10 s 推理一次，1 线程长期平均约 1.40% 个逻辑核（RTF p50 0.0139679，机器约 0.070%）；4 线程约 3.15% 个逻辑核（单核等效 4×0.007885，机器约 0.158%）；原报告的持续占核判断基于错误 RTF，应勘误。 |
| 4 | 20 次重复 RSS 增长 6.7–7.3 MiB，“不能判定泄漏、长期未验证” | 20 次增长数字本身属实（本次三档为 7.38/7.00/7.86 MiB），但原证据完整序列是 146 次调用累计约 269 MiB 且未平台化，不能只以 20 次重复概括。本次 2000 次连续推理（同一 10 s 参考音频、1 线程）RSS 由 224,731,136 B 增至 1,071,136,768 B（+846,405,632 B，约 +807.20 MiB），全程逐次斜率 398,035.3 B/次，末 500 次斜率 405,946.3 B/次、净增 212,217,856 B，**未出现平台期**；长稳负面证据明确，不能宣称常驻稳定。 |
| 5 | `processMaxRssBytes` 字段名与数值不符（实际为 KB） | 原候选把 Windows `process.resourceUsage().maxRSS` 的 KB 原值标为 bytes；已修复为 `raw * 1024`。本次最终 1 线程 raw 644,568 KB → 660,037,632 B（约 629.5 MiB）。报告中 KB 与 bytes 分开列出。 |
| 6 | 原报告 §6.2 表列 wind/rain/other 的 PR-AUC 0.623/0.710/0.537 及相应 Brier/ECE | 这些是在 747/756 个（行,组）分数被截断为 0 的分布上算出，无解释力，作废。完整分数下（1 线程）：wind PR-AUC 0.225736 / AP 0.240733；rain 0.585766 / 0.598947；other 0.924802 / 0.930556，但 other 阈值 0.0047237 的测试精确率仅 0.6667（TP 6、FP 3），属噪声级、无实际意义。music AP 0.737835（截断下 0.599）；water/speech 检出不变（music 召回仍 0.25、speech 仍 0.8）。 |
| 7 | “暂不推荐接入、维持隔离研究”基于原数据 | 该结论继续成立，且被完整分数与 2000 次长稳结果强化：弱音乐 20/20 漏检、风雨无可达阈值、内存随推理持续增长。模型能力结论、生产接入结论均不变。 |

## 5. 长时间稳定性测试入口与本机执行结果

### 5.1 入口与安全终止

- 入口脚本：`scripts/h05-r3/run-stability.mjs`（独立 Node 入口）与 `scripts/h05-r3/run-stability.ps1`（Windows PowerShell 5.1 包装，复用 `run-local.ps1` 已准备的 WorkDir，不重新下载/清空）。默认 `iterations=2000`、`maxHours=2`、最多先到者停止；`--iterations 0 --max-hours 2 --interval-ms 3500` 可运行按 2 小时间隔节流的时长路径（`--iterations 0` 仅时长，`--max-hours 0` 仅次数）。
- 配置：`--iterations`（0–5,000,000）、`--max-hours`（0–24，且 iterations 与 maxHours 不可同时为 0）、`--interval-ms`（0–3,600,000）、`--threads`（1–16）、`--max-rss-mb`（>=128，默认 4096）、`--output`、`--hard-timeout-seconds`（父进程硬超时，默认对 max-hours 预算或迭代估算加 120 s，取较大值）。
- 保护与安全终止：每次推理前后检查 RSS 上限、墙钟预算与信号；超过 RSS 上限 → `stopReason=max-rss-exceeded`、退出码 2；捕获 SIGINT/SIGTERM → `signal-<SIGNAL>`、退出码 2；任一次完整类校验失败 → 该次记 `valid=false`、所有组 `null` unknown、退出码 2；正常达到迭代次数或时长上限且无异常 → 退出码 0；配置/环境错误 → 退出码 1。父进程持有硬超时看门狗（SIGTERM，5 s 后必要时 SIGKILL），超时或收到信号时写 `stability-*.supervisor.json`，逐次样本同步追加到 `stability-*.samples.jsonl`，被硬杀也保留已完成样本。
- 逐次记录字段：`iteration`、`atMs`、`valid`、`errorCode`、`returnedEventCount`、`completeClassScores`、`computeMs`、`cpuMs`、`rtf`、`rssBytes`、`heapUsedBytes`、`externalBytes`、`arrayBuffersBytes`、六组 `scores`、`unknownScoreGroups`、`top1`、`scoreSum`。`analysis` 记录首/末/最小/最大/平均 RSS、完整净增长、完整线性回归斜率（B/次与 MiB/小时）、尾部窗口（最后 25%，上限 500 样本，至少 20 样本才 reliable）净增长/斜率、`plateauDetected` 及阈值。平台期判据：尾部窗口可靠且 `|尾部净增长| <= max(8 MiB, 尾部均值 RSS 的 1%)` 且 `|尾部斜率| <= max(1024 B/次, 尾部均值 RSS 的 0.001%/次)`；判定为 false 只表示未证明平台，不等同于证明具体泄漏源。
- 本地复测命令（在仓库根目录；`<dedicated>` 替换为专用目录；WorkDir 末级必须为 `xiaoman-h05-r3`）：

~~~powershell
# 首次准备（下载 pin 资产、安装隔离 runtime、生成合成/SAPI 音频、运行基准）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-local.ps1 -WorkDir <dedicated>\xiaoman-h05-r3

# 2000 次连续推理长稳（默认即 iterations=2000, maxHours=2，会先到 2000 次停止）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-stability.ps1 -WorkDir <dedicated>\xiaoman-h05-r3
# 或显式关闭时长上限：
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-stability.ps1 -WorkDir <dedicated>\xiaoman-h05-r3 -Iterations 2000 -MaxHours 0

# 2 小时时长路径（约 3.5 s 一次，先到 2 h 停止；尚未由本会话实测）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-stability.ps1 -WorkDir <dedicated>\xiaoman-h05-r3 -Iterations 0 -MaxHours 2 -IntervalMs 3500

# worker 重复创建/退出/资源回收
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-lifecycle.ps1 -WorkDir <dedicated>\xiaoman-h05-r3 -Cycles 6 -InferencesPerWorker 2
~~~

### 5.2 本机 2000 次执行结果（实施者本地自测）

命令：`node scripts/h05-r3/run-stability.mjs --iterations 2000 --max-hours 0 --interval-ms 0 --threads 1 --max-rss-mb 4096 --output <work>\results\stability-2000.json`（Windows PowerShell 5.1 包装 `run-stability.ps1` 也用 3 次 smoke 复验，exit 0）。

| 项目 | 观察值 |
|---|---:|
| 状态 / 停止原因 | `executed-on-local-windows-workstation` / `iterations` |
| 完成推理 / 有效 / 完整 527 类 | 2000 / 2000 / 2000（`allInferencesReturnedCompleteClasses=true`，`invalidScoreIterations=0`） |
| 耗时 | 269,842 ms（约 4.50 min） |
| 参考行 | `wind-test-01`，解码时长 10 s，1 线程，间隔 0 ms |
| 首/末/最小/最大 RSS | 224,731,136 / 1,071,136,768 / 224,731,136 / 1,071,136,768 B |
| 平均 RSS | 661,108,933 B（约 630.5 MiB） |
| 全程净增长 | 846,405,632 B（约 807.20 MiB） |
| 全程线性斜率 | 398,035.3 B/次；10128.57 MiB/小时（按本次约 4.5 min 的调用速率折算） |
| 末 500 次窗口（迭代 1501–2000） | 净增 212,217,856 B（约 202.39 MiB）；斜率 405,946.3 B/次；均值 RSS 958,762,107 B |
| 平台期判定 | `plateauDetected=false`（尾部阈值：净增 9,587,621 B、斜率 9,587 B/次） |
| 逐次变化计数 | 上升 1908 次、下降 70 次、持平 21 次 |
| 推理耗时 | p50 132.314 ms，p95 150.524 ms，最小 120.881 ms，最大 387.703 ms，均值 134.638 ms（RTF 约 0.0132） |
| 资源保护 | `maxRssMb=4096`（4,294,967,296 B）未触发；`processMaxRssBytes=1,072,058,368 B`；信号未触发 |
| 输出一致性 | 每次 `returnedEventCount=527`、`completeClassScores=true`、`scoreSum=2.709344`，top-1 均为 Speech 0.009661674499511719（同输入同模型） |

逐次 RSS/分数数据见 [stability-2000-samples.csv](evidence/h05-r3-full-score-20261230/stability-2000-samples.csv)（2000 行）；汇总见 [stability-2000-analysis.csv](evidence/h05-r3-full-score-20261230/stability-2000-analysis.csv)。结论：在本 2000 次运行内，推理输出/完整类校验稳定，但 RSS 呈持续近似线性增长，末 500 次斜率略高于全程斜率，**未出现平台期**；常驻稳定假设不成立（至少未获支持），资源风险与独立验收报告一致，仍只允许隔离 worker 研究，不接生产。

### 5.3 安全终止与 2 小时边界

- 安全终止实测：`--iterations 5 --max-hours 0 --max-rss-mb 128` → exit 2，`stopReason=max-rss-exceeded`，`completedIterations=1`、`maxRssExceeded=true`（模型加载后 RSS 超过 128 MiB，完成 1 次后停止）；`--iterations 1000 --hard-timeout-seconds 1` → exit 2，父进程 `hardTimeoutFired=true`、`signal=SIGTERM`、`partialSampleCount=3` 并写出 `stability-timeout.supervisor.json`。包装层 smoke（`run-stability.ps1 -Iterations 3 -MaxHours 0` 与 `run-lifecycle.ps1 -Cycles 2 -InferencesPerWorker 1`）均 exit 0。
- **未执行项：2 小时连续/节流运行未由本会话执行，待实测**（应由主控另派本机独立验收/长稳执行）。上述 `-Iterations 0 -MaxHours 2 -IntervalMs 3500` 已作为入口支持并在短时 smoke 中验证解析/停止逻辑，但未等待 2 小时；不将 2000 次约 4.5 min 的结果外推为 2 小时已验证。

## 6. worker 重复创建、退出与资源回收

入口：`scripts/h05-r3/run-worker-lifecycle.mjs`（包装 `run-lifecycle.ps1`），默认 `--cycles 6 --inferences-per-worker 2 --threads 1 --max-parent-growth-mb 64`。每周期 `spawn` 一个新的 `node run-benchmark.mjs --lifecycle-worker` 进程：校验资产/标签/运行时后加载模型，执行完整 527 类推理，打印 `H05_LIFECYCLE` 遥测并自然退出；父进程检查 exit 0、无超时/spawn error、遥测 PID 匹配、推理数/完整 527 类一致，并在 exit 后轮询 `process.kill(pid, 0)` 确认 PID 消失，最后比较父进程前后 RSS 与增长上限。

本机真实模型 6 周期结果（`worker-lifecycle.json`）：

| 周期 | PID | 退出码 | PID 退出后消失 | 回收观测 | 子进程 RSS (MiB) | 周期耗时 ms |
|---:|---:|---:|---|---:|---:|---:|
| 1 | 48104 | 0 | true | 0 ms | 247.3 | 824 |
| 2 | 52780 | 0 | true | 0 ms | 247.3 | 861 |
| 3 | 64676 | 0 | true | 0 ms | 246.9 | 879 |
| 4 | 44492 | 0 | true | 0 ms | 247.4 | 859 |
| 5 | 65184 | 0 | true | 0 ms | 247.4 | 809 |
| 6 | 61872 | 0 | true | 0 ms | 247.3 | 799 |

- 汇总：6/6 exit 0，6/6 PID 退出后消失，6/6 telemetry 有效（labelCount=527、returnedEventCounts 全 527）；父进程 RSS 36,958,208 B → 39,874,560 B，增长 2,916,352 B（约 2.78 MiB）< 67,108,864 B（64 MiB）限额，`verdict=pass`。逐周期数据见 [worker-lifecycle-cycles.csv](evidence/h05-r3-full-score-20261230/worker-lifecycle-cycles.csv)，汇总见 [worker-lifecycle-summary.csv](evidence/h05-r3-full-score-20261230/worker-lifecycle-summary.csv)。
- 包装层原型方法仅有 `compute`、`createStream`，显式释放方法列表为空；每周期子进程 RSS 约 247 MiB 且不随周期累积。回收机制为隔离进程退出，非进程内优雅释放；这与独立验收报告的“无释放 API、必须独立 worker”一致。CI 的 H05 job 另执行 4 周期 × 2 次推理的同类检查。

## 7. 远端 CI 失败原因核查与修复

- 失败 run：[PR #46 push run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52772698861)（2026-12-30T14:42:59Z 创建、同秒结束，conclusion=failure，run_attempt=1）。GitHub Actions API 查询结果：`name=".github/workflows/ci.yml"`（而非正常的工作流 `name: CI`）、`jobs.total_count=0`、无 check-run、无 annotation，head_sha=`3f39aaf...`。同分支此前 run 与 H05 基线分支 push run 呈同样特征（例如 [H05 基线 push run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52744265899)），均无 jobs。
- 根因实证：对基线 `.github/workflows/ci.yml` 运行 actionlint，报 4 处同因错误：第 50–53 行 `context "runner" is not allowed here. available contexts are github, inputs, matrix, needs, secrets, strategy, vars.`，位置是 `h05-r3-acoustic` 任务级 `env` 的 `H05_R3_WORK_DIR: ${{ runner.temp }}/h05-r3` 等 4 项。GitHub 不接受任务级 `env` 中的 `runner` 上下文，工作流在解析阶段即被拒绝，因此 run 被记录为失败且 0 jobs；不是测试代码失败，也不是 GitHub runner 短缺/排队。原 PR #46 未出现可用的 pull_request run（其 head 的工作流同样在解析阶段被拒绝）。
- 修复：job 级 `env` 改为 `${{ github.workspace }}/.h05-r3/xiaoman-h05-r3/...`（`github` 上下文在 job env 合法），download/install/generate/benchmark/upload-artifact 全部使用同一隔离路径；新增 `workflow_dispatch`，h05 job `if` 支持 `workflow_dispatch`；语法检查加入 `run-stability.mjs`、`run-worker-lifecycle.mjs`；benchmark 之后增加 `Run repeated worker lifecycle and resource recycling check`（4 周期×2 次）与 `Run bounded long-stability entry smoke (5 inferences)` 步骤。修复后 `actionlint .github/workflows/ci.yml` exit 0。
- 修复后 CI 结果以本交付 PR 的 GitHub 检查与交付评论为准（提交本报告后推送；PR 标题包含 `R4-H05-R3` 以触发隔离 H05 Windows job；不修改原分支，因此原分支历史失败记录保留）。

## 8. 保留项与回归验证

- 全量离线门禁（Windows）：无 H05 集成环境变量时 `node scripts/check-all.mjs` 为 442 测试中 440 通过、2 个真实模型集成测试按设计跳过、0 失败；设置 `H05_R3_WORK_DIR/AUDIO_DIR/RESULTS_DIR/RUNTIME_DIR` 指向已准备 workdir 后最终运行 `node scripts/check-all.mjs` → 语法检查、`verify-patch-coverage`、隐私扫描、设计基线锁定检查全部通过，442/442 通过、0 跳过、0 失败（含真实模型 stability smoke 与 worker lifecycle 集成测试）。`actionlint .github/workflows/ci.yml` exit 0。
- 原 `test/h05-r3-runner-fixes.test.mjs` 9/9 通过；新增 `test/h05-r3-stability.test.mjs` 覆盖标签索引、完整类校验、异常分数 unknown、长稳参数/斜率/平台判据/退出码、lifecycle 参数/PID、静态断言（无 `compute(stream,-1)`、CI 不使用 job 级 `runner.temp`）。
- 保留修复的本地证据：1/2/4 线程 `preflightChecks.allRejectedBeforeNativeCall=true`（空、1 样本、NaN、Infinity、8 kHz 全部在 native 前拒绝，0 数据行被拒绝）；`errorRecovery.invalidInputRejected=true` 且 `subsequentValidInference=true`（三档）；hard-cancel `ready=true`、`doneBeforeTermination=false`、`killRequested=true`、`signal=SIGTERM`、`stderr=""`、`outcome=hard-process-termination-requested`、`cooperativeCancelApi=false`；模型/标签 SHA-256 与 pin 一致；隔离 runtime `package-lock.json` `lockfileVersion=3`，node/native version 1.13.8 与两项 integrity 匹配固定值。
- RTF 与 maxRSS：最终 1 线程 repeated 10 s p50 139.679 ms、p95 147.294 ms→RTF p50 0.0139679、p95 0.0147294；2 线程 84.177 ms/Rtf 0.0084177；4 线程 78.850 ms/Rtf 0.0078850；1 线程 raw maxRSS 644,568 KB→660,037,632 B。全部见 [performance.csv](evidence/h05-r3-full-score-20261230/performance.csv) 与 [run-summary.csv](evidence/h05-r3-full-score-20261230/run-summary.csv)。
- 证据文件（均为脱敏派生 CSV，不含本机绝对路径、模型权重、WAV 或原始音频）：`evidence/h05-r3-full-score-20261230/` 下 `classification-metrics.csv`、`thresholds.csv`、`weak-music.csv`、`performance.csv`、`run-summary.csv`、`raw-events-coverage.csv`、`stability-2000-samples.csv`、`stability-2000-analysis.csv`、`worker-lifecycle-cycles.csv`、`worker-lifecycle-summary.csv`、`README.md`。

## 9. 未完成事项与边界

1. **独立验收待派**：本交付仅实施者本地自测/修复；新 HEAD 的独立 Windows 无 shim 复验、2000 次长稳独立复跑由主控另派独立会话；独立验收通过前不视作最终通过。
2. **2 小时长稳待实测**：本轮只真实执行 2000 次连续推理（约 4.5 min）；`--max-hours 2` 的 2 小时路径入口已实现并通过短时/安全停止 smoke，但未等待 2 小时，不宣称 2 小时已通过。
3. **模型能力与生产边界不变**：全部音频仍为合成/SAPI，自然录音 0、owner 音频 0；弱音乐 20/20 漏检、风雨无可达阈值、other 仅噪声级；RSS 在 2000 次内无平台期；不接入生产、不产生 verified-acoustic、不放行 T05/T07、不发布/不部署、不合并。
4. **CI**：修复后远端 CI 结果见本交付 PR 检查与交付评论；若 H05 Windows job 在 GitHub runner 上出现新的环境问题（如下载/语音/超时），以该 run 日志为准继续处理并如实登记，不将本地通过冒充远端通过。
5. **范围保护**：未改锁定设计、`management/status`、`main`、生产 overlay/patch、桌面插件或小满生活节律；保留 20% 额度约束（本会话仅做本地隔离测试与少量 API 查询）。
