# H05-R3 完整 527 类分数与长稳证据（R4-D05-R4-R2）

本目录为实施者在 Windows 本机的脱敏派生证据，对应候选基线 `3f39aafc11d662664cb01ded21d715a3982dffaf` 之上的 `codex/r4-d05-r4-r2-acoustic-completion` 分支（固定 HEAD 见交付 PR/评论）。不包含模型权重、WAV、原始音频、本机绝对路径或私聊信息。证据等级：实施者本地自测（Windows 11 x64、Node v24.22.3 x64、npm 11.19.1、i5-14600KF、20 逻辑核、31.8 GiB 内存），不是独立验收。

## 复测命令（仓库根目录）

~~~powershell
# 首次准备（隔离 WorkDir 末级名必须为 xiaoman-h05-r3）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-local.ps1 -WorkDir <dedicated>\xiaoman-h05-r3
# 2000 次连续长稳（同一 prepared WorkDir；先前已由本会话执行，RSS 无平台期）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-stability.ps1 -WorkDir <dedicated>\xiaoman-h05-r3 -Iterations 2000 -MaxHours 0
# 2 小时时长路径（本会话未执行，待独立实测）
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-stability.ps1 -WorkDir <dedicated>\xiaoman-h05-r3 -Iterations 0 -MaxHours 2 -IntervalMs 3500
# worker 重复创建/退出/回收
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\h05-r3\run-lifecycle.ps1 -WorkDir <dedicated>\xiaoman-h05-r3 -Cycles 6 -InferencesPerWorker 2
~~~

## 文件说明

| 文件 | 内容 |
|---|---|
| `run-summary.csv` | 固定模型/标签/运行时标识、scoreSemantics（完整 527 类、完整覆盖、无截断/异常）、数据集计数、preflight、errorRecovery、取消结果 |
| `classification-metrics.csv` | 1/2/4 线程每组的阈值、TP/FP/FN/TN、P/R/F1、PR-AUC、AP、Brier、ECE、支持数 |
| `thresholds.csv` | 各组探索性校准阈值与校准支持数（未调参/未降阈值） |
| `weak-music.csv` | 各 dB 弱背景音乐检出/漏检/低于阈值/unknown 数量（20/20 漏检，低于阈值非 unknown） |
| `performance.csv` | 1/2/4 线程 RTF、延迟、峰值采样 RSS、进程 maxRSS（KB 与 bytes）、20 次 RSS 增长、CPU 范围说明 |
| `raw-events-coverage.csv` | 378 个（线程×行）组的事件数、唯一索引/名称数、索引范围、是否完整 527、概率是否全部有限、名称索引是否一致 |
| `stability-2000-samples.csv` | 2000 次长稳的逐次样本（迭代、时刻、有效、完整类、耗时、CPU、RTF、RSS/heap/external/arrayBuffers、六组分数、top-1、scoreSum）；不含本机绝对路径 |
| `stability-2000-analysis.csv` | 2000 次结果汇总：首末/最小/最大/均值 RSS、净增长、全/尾斜率、平台判据与 `plateau_detected=false`、资源保护值 |
| `worker-lifecycle-cycles.csv` | 6 个 worker 周期逐项 PID、退出码、PID 退出后消失与耗时、遥测有效性、子进程 RSS、父进程 RSS、原型/释放方法 |
| `worker-lifecycle-summary.csv` | 6 周期汇总（全 exit 0、全 PID 消失、全遥测有效、父进程 RSS 增长与限额、verdict=pass） |

分类指标由 1 线程为基准计算阈值，2/4 线程使用相同阈值评估；三档阈值和混淆矩阵一致，2/4 线程仅有极小 Brier/ECE 小数差异，详见 `classification-metrics.csv`。

2000 次连续推理结果摘要：2000/2000 有效且返回完整 527 类，耗时 269.8 s，RSS 224,731,136 B → 1,071,136,768 B（净增 846,405,632 B，约 807.20 MiB），全程斜率 398,035.3 B/次，末 500 次窗口净增 212,217,856 B、斜率 405,946.3 B/次，未出现平台期。2 小时路径未执行，待实测。
