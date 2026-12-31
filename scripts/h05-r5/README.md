# H05-R5 隔离声学候选对比入口（research-only）

任务 R4-H05-R5，T05 / S03–S04。本目录只做**薄适配**：复用 PR #48 已通过独立验收的测试工具（`../h05-r3/run-benchmark.mjs` 的 `requireRuntime`、`assertComputeInput`、`computeOne`、`scoreGroups`、`qualityOf`、`buildLabelIndex`），不修改 `scripts/h05-r3` 任何文件、SHA pin、生产源码或锁定设计。

## 候选与运行时

全部候选运行在 #48 已固定的 **sherpa-onnx-node 1.13.8** 上，不新增运行时。区别只在 `AudioTagging` 的 `model` 配置：Zipformer 用 `{zipformer:{model}}`，CED 用 `{ced:<path>}`。所有 CED 档位的标签 CSV 与 Zipformer 的 pin 字节相同（`cdd10498…`，AudioSet 527 类），因此标签索引与分组映射原样复用。

| 候选 | int8 字节 | 模型 SHA-256（实测） | 来源 |
|---|---:|---|---|
| zipformer-small-int8（A0 对照） | 27,038,066 | `69304b8a…afe76c` | HF k2-fsa rev `c24f9d0f…`（#48 pin） |
| ced-tiny-int8 | 6,133,417 | `73aa22e7…4cc945` | GitHub release `audio-tagging-models`，tar SHA 与官方 `checksum.txt` 一致 |
| ced-mini-int8 | 10,451,715 | `ff29f39f…8cf946` | 同上 |
| ced-small-int8 | 22,626,947 | `ccb9f661…e32f489` | 同上 |
| ced-base-int8 | — | — | 见报告；未在本轮完成下载/实测时标 BLOCKED |

上游权重为 mispeech CED（Apache-2.0 模型卡）；k2-fsa 转换包未附 license 字段——按所有者"复用优先"裁定，这不阻止隔离实验，但列入发行前待确认项（见报告"待所有者办理"）。

## 文件

- `model-descriptors.mjs` 候选描述符：来源、完整 SHA、运行时配置形状、已知许可条件与待确认项；`resolveCandidate` 在加载前核对实际字节哈希。
- `run-compare.mjs` 隔离对比入口。每个（候选×线程×窗口）一个**独立子进程 worker**；父进程记录退出码、PID 是否消失、父 RSS 增量；worker 只接收无真值的盲测清单，输出每窗完整 527 分数、分组分数、质量判定、耗时与 RSS（含 `--expose-gc` 后的 GC 后 RSS，用于区分垃圾滞留与 native 增长）。
- `evaluate-blind.mjs` 离线解盲：只在分数冻结后读取本地真值；阈值**仅在 calibration 行**按 precision≥0.90 拟合并原样套用到 test；AP 为校准无关的排序指标。本评估器永不产生 `musicPresent=false`。
- `ticket-binding.mjs` 与 PR #45 `finish.beginEvidence()` 票据的最薄衔接（simulationOnly）：把一次 worker 请求绑定到取自 `beginEvidence` 的 seal，用父进程时钟证明 `begin < generation < now` 且 agreement/revision 未变，再构造 #45 精确形状的 evidence 调用 seal 一次。worker 返回值不得携带 scope/revision/observedAt/musicPresent 等保留字段。

## 用法

```powershell
# 对比（盲测清单不含真值；真值文件只在本地、不提交）
node scripts/h05-r5/run-compare.mjs --manifest <blind.json> --model-dir <dir> --runtime-dir <dir-with-sherpa-onnx-node> --out <dir> --candidates zipformer-small-int8,ced-mini-int8 --threads 1,2,4 --window-seconds 10
# 解盲（分数冻结后）
node -e "import('./scripts/h05-r5/evaluate-blind.mjs').then(m=>console.log(JSON.stringify(m.evaluateAll({scoresDir:'<dir>',truthPath:'<truth.local.json>'}),null,1)))"
# 单元测试（不需要模型）
node --test test/h05-r5-isolated-adapters.test.mjs
```

模型目录形状：`<model-dir>/<candidate-id>/{model.int8.onnx,class_labels_indices.csv}`。运行时目录即 #48 `run-local.ps1` 生成的 `runtime/`（含 `package-lock.json` 与 `sherpa-onnx-node@1.13.8`、`sherpa-onnx-win-x64@1.13.8`）。

## 盲测协议

- 盲测清单 `schema=h05-r5.blind-input.v1`，行只含 `blindId/file/sha256/durationMs`；出现 `expectedLabels`、`truth`、`scenario` 字段直接拒绝；音频复制为 blindId 命名。
- 真值文件与评分输入分离，仅本地保存，永不提交；报告只含聚合派生数据。
- 窗口化为 2s/5s/10s、50% hop，末尾不足窗口按实际长度标记 `partial`，不补零伪造内容。
- worker 调用预算（`--max-calls-per-worker`）耗尽后该行剩余窗口标 `skipped`，不伪造分数。

## 边界

本目录不产生生产 `verified-acoustic` 证据，不接入真实 B 站、记忆、约定或 ledger；不修改 #48 原候选、`management/status` 或锁定设计；不合并、不部署、不放行 T05/T07。
