# H05-R3 Windows 本地实测证据索引（2026-12-30）

- 任务：R4-H05-R3-WIN（所有者已授权的本地 Windows 隔离实测）。
- 被测候选：PR #39 Draft `codex/r4-h05-r3-zipformer-isolated-20261230`，HEAD `f9a239b717c1022727f251c9f3886dd7ffbff3c1`（未修改；本证据分支基于此 SHA 只追加 `docs/`）。
- 实测报告：`docs/testing/H05_R3_ZIPFORMER_WINDOWS_LOCAL_RESULTS_20261230.md`。
- 结论摘要：**暂不推荐接入**；仅 SAPI 合成人声、原创无背景合成音乐、合成水流显示初步信号；风/雨/其他环境声全部 unknown；弱背景音乐 20/20 漏检；空/单样本输入可致原生进程崩溃；详见报告。

## 目录

| 路径 | 内容 |
|---|---|
| `environment.json` | 本机环境、候选 SHA、模型/依赖校验值、磁盘与轮次说明 |
| `raw-results-run3/` | 首次通过轮（exit 0）完整原始 harness 结果（assets-manifest、summary、worker-1/2/4-threads、scores.csv、raw-events.csv） |
| `raw-results-run4/` | 连续重复轮完整原始结果 |
| `analysis/summary-extract.json` | run3 summary 关键字段抽取（完整 evaluations/性能/取消） |
| `analysis/report-data.json` | 混合、定位、弱音乐、unknown、校准分数范围、可靠性分箱、线程指标等汇总 |
| `analysis/rows-analysis.txt` | 逐场景/逐行可读分析（原始组分数与 top 标签） |
| `analysis/run3-vs-run4.json` | 两轮一致性、存储/性能/取消对照 |
| `analysis/supplementary-probe.json` | 补充异常输入与取消后释放探针结果（脱敏） |
| `logs/run1..run4-console.public.log` | 四轮控制台日志（脱敏；run1/run2 为 npm lock 缺陷导致的失败记录） |
| `reproduction/RUN_COMMANDS.md` | 占位符化的环境变量、隔离 npm shim、复现命令、分析脚本与补充探针用法 |
| `reproduction/*.mjs` | 证据生成/分析脚本（npm-shim、supplementary-probe、统计脚本；无绝对私人路径） |

## 未包含

模型权重、原始音频（原创合成/混合/SAPI WAV）、`dataset.json`、未脱敏终端原日志、npm 工具目录、生产数据、凭据。权重与音频仅在本机测试目录；可由 `run-local.ps1` 重新下载/生成。

## 备注

- `analysis/rows-analysis.txt`、`analysis/report-data.json` 等除 `supplementary-probe.json` 与日志外，由 harness 原始结果推导，不含本机路径。
- 分析脚本用 `H05_R3_EVIDENCE_DIR` 指向本证据目录（含 `raw-results-run3`、`raw-results-run4`），默认输出到脚本所在目录；本次 `analysis/` 下的文件已从 evidence 根移动整理，重跑脚本时输出会回到 evidence 根。
- 不更新 `management/status`；不宣告 T05/T07 通过；独立验收由主控安排。
