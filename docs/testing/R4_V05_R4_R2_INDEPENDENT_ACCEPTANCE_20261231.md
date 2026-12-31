# R4-V05-R4-R2：修复后 H05-R3 声学测试工具独立验收（2026-12-31）

任务编号：R4-V05-R4-R2（独立验收）。验收者与原实施者为不同会话。
管理依据：`origin/main` `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51`（AGENTS.md、`docs/current/management/开发须知.md`）及验收开始时读取的 `management/status` 任务卡 `f4708e2`（R4-V05-R4-R2，`PROJECT_PROGRESS.md` 第 123–150 行）。验收期间未修改 `management/status`；发布前远端该分支已由其他人推进至 `529aa38`，与本验收无关。

| 对象 | 固定标识 |
|---|---|
| 被测候选（未修改） | `026778db0df216d6fd82ca0ab00188a61c7b2703`（PR #48 head；tree `bd5c470c2af17ae7fe0c8071c0df6a84a1040d20`） |
| 被验收实施报告 | PR #48 issuecomment `8225595169` |
| 独立验收证据提交 | `9f66908b141833ac554461ba7565c80ea527a2b0`（`codex/r4-v05-r4-r2-acceptance-20261231`，仅新增 `docs/testing/` 下 18 个文件） |
| 模型 | `k2-fsa/sherpa-onnx-zipformer-small-audio-tagging-2024-04-15` @ `c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95`，`model.int8.onnx` SHA-256 `69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c` |
| 标签 | `class_labels_indices.csv` SHA-256 `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429`，527 个连续唯一索引 |
| 运行时 | `sherpa-onnx-node@1.13.8` + `sherpa-onnx-win-x64@1.13.8` |

## 0. 验收结论

1. **修复后的声学测试工具（候选 `026778d`）通过本次独立复验：8 项任务全部实际执行并核对通过，无阻断缺陷。** 该结论仅针对测试工具在固定模型、固定运行时、隔离 Windows 工作目录下的行为与证据，不扩展为模型识别能力或生产可用性背书。
2. **长期常驻安全仍不予认定。** 2000 次连续无间隔推理复现 RSS 持续增长且无平台期：+812.65 MiB（实施者报告约 +807 MiB，量级一致）；只有在 3500 ms 间隔的 2 小时有界测试中出现脚本定义的平台（RSS 约 252 MiB、尾部 500 次净增长 +0.32 MiB）。两种负载节奏下内存行为明显不同，现有证据不足以证明任意负载下长期常驻安全。
3. **保留全部限制：** 弱背景音乐 20/20 漏检（每线程 20 行、三档线程配置合计 60/60 低于阈值或未知值判定为未检出，其中 qualityRejected=0、unknownScore=0）；自然素材缺失（`naturalFieldRecordings=0`、`ownerSuppliedAudioRows=0`、`thirdPartyAudioDownloaded=false`）；全部音频为本地合成/SAPI；阈值仅为探索性诊断值，不是生产阈值或验收标准；低 Music 分数不得解释为"无音乐"。
4. 未更换模型、未降低阈值、未上传原始音频、未接入小满生产环境、未修改候选分支或 `management/status`。
5. **过程偏差披露（非候选缺陷）：** 本机直连 `huggingface.co` 失败，验收运行通过系统代理解析网络（`127.0.0.1:7890`，标准 `HTTP_PROXY`/`HTTPS_PROXY` + Node `NODE_USE_ENV_PROXY=1`），未修改任何候选代码、未使用 fetch/文件系统/命令 shim。npm 经 `registry.npmmirror.com` 下载，但 tarball integrity 与官方 `registry.npmjs.org` 返回值逐字节一致；标签文件另经 `hf-mirror.com` 独立下载核对 SHA-256 一致。

## 1. 验收环境

- Windows 11 build 26100 x64，Intel i5-14600KF（20 逻辑处理器），31.8 GiB 内存，本地工作站。
- Windows PowerShell 5.1（Desktop）；官方 `nodejs.org` `node-v24.22.3-win-x64.zip`（下载包 SHA-256 `e612af99…5f7d9f` 已核对），Node `v24.22.3`、npm `11.19.1`。
- 独立工作目录 `D:\DB\R4-V05-R4-R2\xiaoman-h05-r3`（专用目录，非符号链接），候选源码独立克隆并检出固定 SHA；测试前后候选工作树 `git status --porcelain` 为空。
- 所有音频、模型、运行时均在本次专用目录重新生成/下载，不复用实施者工作目录。

## 2. 逐项核验结果

| # | 任务项 | 结论与实测证据 |
|---|---|---|
| 1 | 无 shim 完整测试流程 | **通过。** 从全新目录原样运行 `scripts/h05-r3/run-local.ps1`，退出码 0，耗时 135,737 ms；`native compute` 成功，npm `added 2 packages`，数据集 127 行（calibration 39 / test 87 / support 1，weakMusic 20，speech 17，`naturalFieldRecordings=0`、`ownerSuppliedAudioRows=0`），1/2/4 线程 worker 与汇总 CSV/JSON 全部生成；`preflight` 5 类异常输入在三个线程配置下均于 native 调用前拒绝；取消测试为硬终止（`outcome=hard-process-termination-requested`）。 |
| 2 | 固定模型、标签 hash 与运行时完整性 | **通过。** `model.int8.onnx` 27,038,066 B，SHA-256 `69304b8a…afe76c`；`class_labels_indices.csv` 14,675 B，SHA-256 `cdd10498…708429`、527 个标签；`assets-manifest.json` 与实测文件逐一相符；README SHA-256 `a00e3521…9909a6`、Apache-2.0 文本 `cfc7749b…523d30`。`runtime/package-lock.json` lockfileVersion 3 中 `sherpa-onnx-node@1.13.8` integrity `sha512-MsDMBdh…RvS8ag==`、`sherpa-onnx-win-x64@1.13.8` integrity `sha512-oZF1c9VP…1hD9o8g==`，与官方 npm registry 元数据完全一致；安装版本一致，原生包成功加载并完成全部推理。 |
| 3 | 527 类完整分数及索引正确性 | **通过。** `raw-events.csv` 共 199,206 行 = 378 个（线程配置, 行）组 × 527 类；每组索引恰为 0–526 各一次、无重复/缺失/越界，`class_name` 与固定标签逐项匹配，概率全部有限且位于 [0,1]；`scores.csv` 每组列等于组内标签在原始事件中的最大概率（8 位小数），无非法 null；每行 `returned_event_count=527`、`top_k_truncated=false`；候选脚本中 native 调用仅为 `tagger.compute(stream, labelIndex.labelCount)`，无 `compute(stream, -1)`。 |
| 4 | 分类指标、RTF 与内存单位复算 | **通过。** 独立 Python 脚本从 `raw-events.csv` 与 `scores.csv` 重算校准阈值、6 组 × 3 线程 × 11 项指标（TP/FP/FN/TN、Precision/Recall/F1、PR-AUC、AP、Brier、ECE、support），与 `summary.json` 全部一致；1 线程指标见 §3；RTF 复算满足 `computeMs / 1000 / durationSeconds`（CSV 小数位舍入内误差 ≤2e-6），1/2/4 线程 p50 分别 `0.0150206 / 0.0109407 / 0.0084511`；`processMaxRssBytes == processMaxRssRaw × 1024`（1/2/4 线程原始值 659,896 / 660,660 / 661,384 千字节分别换算为 675,733,504 / 676,515,840 / 677,257,216 B，与 `peakSampledRssBytes` 区分正确）。 |
| 5 | 异常输入拒绝与不完整分数 fail-closed | **通过。** 既有单元测试 19/19 通过（含真实模型稳定性与生命周期集成测试）。独立编写 37 项检查全部通过：9 类异常输入（空、1 样本、1599 样本、NaN/Infinity 样本、8 kHz、NaN/null rate、null 容器）全部抛出 `InputValidationError` 且 `createStream/compute` 调用次数为 0；16 类畸形 native 输出（截断 top-5、526 条、空/null、越界索引、索引/名称错配、重复名、NaN/Infinity/越界/字符串概率、非法索引、null 事件）全部抛出 `NativeOutputValidationError`；仅完整 527 条通过。`scoreGroups` 对缺失标签组返回 `null`（`not-returned-in-top-k`），对 NaN/1.5 返回 `null`（`invalid-score-in-output`），不强制为 0；所有组低概率 `1e-5` 仍保留为数值观测而非"缺失/无音乐"。 |
| 6 | 独立复验 2000 次推理与逐次 RSS | **通过（复现增长、无平台）。** 有界无间隔 1 线程 2000 次，退出码 0，耗时 285,352 ms，2000/2000 有效，`invalidScoreIterations=0`；每次均返回 527 类完整分数、无异常码；RSS 从 227,229,696 B（216.70 MiB）升至 1,079,353,344 B（1029.35 MiB），净增 **852,123,648 B = 812.65 MiB**，全段线性斜率 401,293.9 B/call；尾部 500 次仍净增 214,294,528 B（204.37 MiB）、斜率 420,455.4 B/call；`plateauDetected=false`。独立复算全部 slope/净增长/平台判据与结果一致。资源保护：RSS 上限 2048 MiB，未触发；进程 `maxRSS` 1,079,382,016 B。 |
| 7 | 有界 2 小时间隔稳定性测试 | **通过（仅限该有界条件）。** 使用既有 `run-stability.ps1`：`-Iterations 0 -MaxHours 2 -IntervalMs 3500 -Threads 1 -MaxRssMb 2048`，外部另加 7500 s 硬看门狗。退出码 0，`stopReason=max-hours`，实际 7,201,991 ms（2h0m2s），完成 2053 次推理且 2053/2053 有效、0 异常；每次均返回 527 类。RSS 从 227,188,736 B（216.66 MiB）到 264,294,400 B（252.05 MiB），全段净增 37,105,664 B（35.39 MiB），全段斜率 1,267.3 B/call；尾部 500 次净增 331,776 B（0.32 MiB）、斜率 672.8 B/call；按脚本判据 `plateauDetected=true`（容差内）。进程 `maxRSS` 264,327,168 B；RSS 2048 MiB 上限、脚本 2h 超时与外部 7500 s 看门狗均未触发。 |
| 8 | worker 反复创建/退出与父进程资源回收 | **通过（受释放机制限制）。** 6 轮 × 每 worker 2 次推理，`verdict=pass`；6 个 worker 全部 exit=0、无超时/信号，退出后 PID 全部缺失（回收检测 0–1 ms），遥测均为完整 527 类；worker `processMaxRssBytes` 约 249.46–249.96 MiB；父进程 RSS 39,755,776 B → 43,065,344 B，增长 3,156,224 B（3.01 MiB）≤ 64 MiB 上限。独立复核 6 个 PID 当前均不存在且无残留相关 node 进程。候选 wrapper 无显式 release/close 方法（`explicitReleaseMethods=[]`），释放机制为 `worker-process-exit`，因此资源回收依赖进程退出，不支持同进程长期复用。 |

## 3. 关键实测数据（独立运行，1 线程基准）

| 组 | 阈值 | TP | FP | FN | TN | Precision | Recall | F1 | PR-AUC | AP | Brier | ECE |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| wind | null | 0 | 0 | 21 | 66 | 0 | 0 | 0 | 0.225736 | 0.240733 | 0.245424 | 0.242210 |
| rain | null | 0 | 0 | 34 | 53 | 0 | 0 | 0 | 0.585766 | 0.598947 | 0.417673 | 0.417038 |
| water | 0.12311965 | 6 | 0 | 0 | 81 | 1 | 1 | 1 | 1 | 1 | 0.044751 | 0.067709 |
| speech | 0.91589057 | 8 | 0 | 2 | 77 | 1 | 0.8 | 0.8889 | 1 | 1 | 0.000678 | 0.017042 |
| music | 0.35380375 | 8 | 0 | 24 | 55 | 1 | 0.25 | 0.4 | 0.733509 | 0.737835 | 0.285590 | 0.295309 |
| other | 0.0047237 | 6 | 3 | 0 | 78 | 0.6667 | 1 | 0.8 | 0.924802 | 0.930556 | 0.072687 | 0.071711 |

阈值（1/2/4 线程一致，复算一致）：wind/rain 无阈值（探索性校准精确率 floor 0.9 不可达），water `0.12311965`，speech `0.91589057`，music `0.35380375`，other `0.0047237`。未知行 12/12 全部拒绝；混合场景 33 行中两组同时检出 0 行；弱背景音乐每个线程 20/20 未检出（三档线程共 60/60 低于阈值，unknownScore=0、qualityRejected=0）。

性能与内存单位（10 s 重复推理）：

| 线程 | p50 ms | p95 ms | RTF p50 | RTF p95 | peakSampledRss B | maxRSS 原始 KB | maxRSS 换算 B | 重复段 RSS 增长 B |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 150.206 | 167.125 | 0.0150206 | 0.0167125 | 568,594,432 | 659,896 | 675,733,504 | 8,151,040 |
| 2 | 109.407 | 117.566 | 0.0109407 | 0.0117566 | 572,928,000 | 660,660 | 676,515,840 | 12,120,064 |
| 4 | 84.511 | 88.836 | 0.0084511 | 0.0088836 | 576,638,976 | 661,384 | 677,257,216 | 7,491,584 |

## 4. 资源保护与安全停止验证

除正式长跑设置上限外，另行实测两个安全停止分支，均按设计 fail-closed：

| 用例 | 设置 | 结果 |
|---|---|---|
| RSS 上限触发 | `-Iterations 5 -MaxRssMb 128` | 退出码 2，`stopReason=max-rss-exceeded`，`completedIterations=1`，`validInferences=1`，`maxRssExceeded=true`（首采样 227,074,048 B > 128 MiB 上限 134,217,728 B），未宣告正常完成。 |
| 父进程硬超时 | `--iterations 1000 --hard-timeout-seconds 1` | 退出码 2；supervisor `hardTimeoutFired=true`、`signal=SIGTERM`、`partialSampleCount=2` 且保留 2 行 partial JSONL；worker 结果文件不存在，未伪造完成结果。 |

正式 2000 次与 2 小时测试均在各自上限内正常结束（退出码 0）；2 小时测试同时受脚本内 `maxRunMs=7,200,000` 与外部 7500 s 看门狗保护。

## 5. 稳定性与长期常驻判断

| 运行 | 完成次数 | 有效 | 首 RSS | 末 RSS | 净增长 | 全段斜率 | 尾部 500 次净增长/斜率 | 平台判据 |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| 2000 次连续无间隔 | 2000 | 2000 | 216.70 MiB | 1029.35 MiB | +812.65 MiB | 401,293.9 B/call | +204.37 MiB / 420,455.4 B/call | `false` |
| 2 小时有间隔 3500 ms | 2053 | 2053 | 216.66 MiB | 252.05 MiB | +35.39 MiB | 1,267.3 B/call | +0.32 MiB / 672.8 B/call | `true`（在该 2 小时窗口内） |

结论边界：
- 2000 次无间隔运行**复现了实施者约 800 MiB 级的持续增长**（本机 +812.65 MiB），2000 次结束时仍未见平台；不能据此认定长期常驻安全。
- 2 小时间隔运行中的平台仅在本次 3500 ms 间隔、2053 次、约 252 MiB 的窗口内成立；同一脚本在无间隔负载下呈完全不同的增长曲线，说明内存行为对调用节奏敏感。该结果只证明"有界 2 小时间隔测试可在 RSS 上限内完成且该窗口未持续增长"，**不构成任意负载或更长运行时间下的资源安全结论**。
- 所有结论仅适用于本机、本固定模型/运行时与合成数据集，不接入小满生产环境。

## 6. 复现与证据清单

证据目录：`docs/testing/evidence/r4-v05-r4-r2-acceptance-20261231/`（提交 `9f66908b141833ac554461ba7565c80ea527a2b0`；不含原始音频、不含凭证、PID 已从生命周期证据中去除）。`SHA256SUMS.txt` 覆盖目录内 16 个文件，全部为 LF 规范字节，可按仓库文件直接校验。

| 文件 | 用途 |
|---|---|
| `run-local-extract.json` | 全新 `run-local.ps1` 退出码/耗时/工具链/资产哈希/运行时锁/数据集/阈值/性能/预检/取消/语义摘录 |
| `independent-benchmark-verification.json` + `verify_benchmark.py` | 独立复算 527 类完整性、阈值、6 组×3 线程指标、RTF、maxRSS 单位、弱音乐与未知行 |
| `benchmark-metrics-by-thread.csv` | 1/2/4 线程 × 6 组完整复算指标表 |
| `independent-fail-closed-verification.json` + `independent_fail_closed.mjs` | 37 项独立异常输入/畸形输出/null 语义/单位/安全退出检查 |
| `stability-2000-summary.json` + `stability-2000-rss-series.csv` | 2000 次逐次 RSS/计算耗时/完整分数校验证据 |
| `stability-2h-summary.json` + `stability-2h-rss-series.csv` + `stability-2h-launcher.json` | 2 小时有界运行逐次证据、退出原因、外部看门狗记录 |
| `worker-lifecycle-summary.json` | 6 轮 worker 生命周期（脱敏，无 PID） |
| `safety-stops.json` | 128 MiB RSS 上限与 1 s 硬超时两个安全停止分支证据 |
| `independent-stability-2000-verification.json`、`independent-stability-2h-verification.json` + `verify_stability.py` | 独立复算 RSS 斜率、净增长、尾部窗口、平台判据、样本完整性（issues=[]） |

## 7. 未修改与合规声明

验收过程未修改候选提交 `026778db0df216d6fd82ca0ab00188a61c7b2703`，未修改 `management/status`，未更换模型或阈值，未上传原始音频，未接入小满生产环境，未调用付费 API。发布内容仅为 `main` 之上独立验收分支中的报告与脱敏派生证据；候选分支、实施分支与 `management/status` 均保持原样。
