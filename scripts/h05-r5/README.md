# H05-R5 隔离声学候选对比入口（research-only，R4-H05-R5-R2 修订）

任务 R4-H05-R5-R2。本目录只做**薄适配**：复用 PR #48 已固定的运行时与测试工具（`../h05-r3/run-benchmark.mjs` 的 `requireRuntime`、`assertComputeInput`、`computeOne`、`scoreGroups`、`qualityOf`、`buildLabelIndex`），不修改 `scripts/h05-r3` 任何文件、SHA pin、生产源码或真实声学接入。不开发新识别算法。

## 候选与运行时

全部候选运行在 #48 固定的 **sherpa-onnx-node@1.13.8** + `sherpa-onnx-win-x64@1.13.8` 上，零新增运行时。区别仅在 `AudioTagging` 的 `model` 配置：Zipformer 用 `{zipformer:{model}}`，CED 用 `{ced:<path>}`。4 个候选的标签 CSV 与 #48 pin 字节相同（SHA-256 `cdd10498…`，AudioSet 527 类），标签索引与分组映射原样复用。

| 候选 | int8 字节 | 模型 SHA-256（实测） | 来源 |
|---|---:|---|---|
| zipformer-small-int8（A0 对照） | 27,038,066 | `69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c` | HF k2-fsa rev `c24f9d0f…`（#48 pin） |
| ced-tiny-int8 | 6,133,417 | `73aa22e783115f6a4ae169b36089907e07d0fd44795595eddea9c1bfc74cc945` | GitHub release `audio-tagging-models`，tar SHA 与官方 checksum 一致 |
| ced-mini-int8 | 10,451,715 | `ff29f39f9fbe637f72535160e9d006d61d872fdab0fce838672265b9b38cf946` | 同上 |
| ced-small-int8 | 22,626,947 | `ccb9f661014c047e5878a140eda1d816b5579a9ac32a196f062240872e32f489` | 同上 |
| ced-base-int8 | — | — | 下载不完整，未加载/未实测，**BLOCKED** |

许可记录仅随实验记录、不另作法律结论（上游 mispeech Apache-2.0；k2-fsa 转换包无 license 字段；AudioSet 标签 CC BY-SA 4.0）；按所有者 R8 裁定不阻塞隔离实验，发行前再确认。

## 文件

- `model-descriptors.mjs`：候选描述符（来源、完整 SHA、运行时配置形状、许可记录）；`resolveCandidate` 加载前核对实际字节哈希。
- `run-compare.mjs`：隔离对比入口。每个（候选 × 线程 × 窗口）启动**独立子进程 worker**；父进程记录退出码、PID 是否消失、父 RSS 与 worker 报告；保留 worker 轮换、硬 TTL 超时、PID 回收与资源统计。
  - **严格 manifest 白名单**：顶层仅允许 `schema`（必须 `h05-r5.blind-input.v1`）、`note`、`rows`；每行必须且只能是 `blindId`、`file`、`sha256`、`durationMs` 四键；空清单、重复 blindId、非法 SHA/时长、任何多余字段（含 `expectedLabels`/`truth`/`scenario`）直接拒绝。
  - **严格参数校验**：`--threads` 仅 1..64 不重复正整数；`--window-seconds` 仅 2/5/10；`--max-calls-per-worker` 1..1000000 且不得小于计划窗口数（启动前预算预检）；`--worker-ttl-seconds` 为 (0,3600] 有限数；非法值 fail-closed。
  - **worker 校验**：读取音频前核对文件 SHA-256；`readWave` 后核对样本数与 `durationMs` 在 ±1 ms 内；输出逐行完整 527 分、分组分数、质量判定、耗时、RSS；只接受无真值盲测清单。
  - **完整性**：只有退出码 0、无信号、未超时、PID 已消失、行数与 ID 完全覆盖、worker 报告 complete 才写 scores 文件；否则删除 partial 输出并在 compare-summary 标记 `partialOutputDiscarded=true`、`complete=false`。summary schema 为 `h05-r5.compare-summary.v2`。
- `evaluate-blind.mjs`：分数冻结后离线解盲，严格校验清单/真值/分数（126 行、重复/缺失/多余 ID、元数据、样本时长、完整 527 分范围、group 映射、quality 一致性、逐窗 coverage；旧不完整 w2 会被 `incomplete-window-coverage` 拒绝）。
  - 阈值规则对齐 PR #48：只对 `quality.ok` 拟合与计分；cal precision≥0.90 且 `tp>0`；最大化 recall；**相同 recall 取最低合格阈值**；cal positives<3 或 negatives<6 → `null`（`insufficient-calibration-support`）；AP 为 tie-group 排序指标；test 混淆矩阵/AP 只用 `quality.ok` 行，quality 拒绝行单独计数与场景披露。
  - RTF 逐窗独立计算：`computeMs / ((endSample-startSample)/16000*1000)`，不信任缓存 `rtf`；partial 窗按实际样本数计时长。
  - 输出弱背景音乐按校准阈值的检出与排序对照、混合场景双检出（含结构性无阈值标记）。**永不输出 `musicPresent=false`**。
- `ticket-binding.mjs`：与真实 PR #45 `f1362d746851f9726c258e7598504b3d868f2cfb` 票据/evidence 契约的最薄隔离衔接（research-only / simulationOnly）。
  - evidence 严格为 `{visual:{subjects}, acoustic:{basis,evidenceId,bvid,analyzer,sounds,musicPresent,observedAt}}`，平铺 7 键会被真实 #45 拒绝。
  - 仅提供 `submit({runWorker,...})` 一次性票据路径，**不存在 `complete(workerResult)`**；worker 结果白名单与 reserved 字段拒绝；`bindingDigest` 覆盖 token + requestId + audioSha256 + modelSha256 + 完整 527 scores；`evidenceId` 包含 scores 摘要与票据/音频/模型/观察信息；伪造、篡改、重放、超时/取消、agreement/revision 变化、时钟非法均在 seal 前拒绝；`musicPresent` 仅 `true` 或 `null`。
- `build-aggregate.mjs`（新增）：将多窗口完整分数与验证、资源、弱音乐、混合、轮换/线程摘要聚合为 `h05-r5.evidence.v2`。
- `independent-recompute.py`（新增）：不导入/执行 Node evaluator 的独立 Python 标准库复算；严格校验清单/分数/音频 SHA，逐窗复算完整分数与全部聚合指标。
- `verify-rotation.mjs`（新增）：在子集 manifest 上做多轮 worker 轮换，验证 unique PID、每轮完整覆盖、PID 回收、worker RSS 与协调器增长。
- `test/h05-r5-isolated-adapters.test.mjs`：18 项测试（含真实 #45 vendored fixture 契约与伪造拒绝），`node --test` 通过。
- `test/fixtures/h05-r5/pr45-f1362d74/`：PR #45 固定版三文件精确拷贝与 PIN，仅用于真实接口契约测试，不改生产文件。

## 用法

```powershell
# 对比（盲测清单不含真值；真值文件与音频仅本地保存，不提交）
node scripts/h05-r5/run-compare.mjs --manifest <blind.json> --model-dir <dir> \
  --runtime-dir <dir-with-sherpa-onnx-node> --out <dir> \
  --candidates zipformer-small-int8,ced-tiny-int8,ced-mini-int8,ced-small-int8 \
  --threads 1 --window-seconds 10 --max-calls-per-worker 5000 --worker-ttl-seconds 300

# 聚合（12 评估 -> h05-r5.evidence.v2）
node scripts/h05-r5/build-aggregate.mjs --truth <truth.local.json> --manifest <blind.json> \
  --labels <class_labels_indices.csv> --scores-dirs <w10-dir>,<w5-dir>,<w2-dir> \
  --out <aggregate.json> [--rotation <rotation-summary.json>] [--threads <threads-summary.json>] [--host-note <text>]

# 独立 Python 复算（严格校验 + 与 aggregate 比对）
python scripts/h05-r5/independent-recompute.py --truth <truth.local.json> --manifest <blind.json> \
  --labels <class_labels_indices.csv> --scores-dirs <w10-dir>,<w5-dir>,<w2-dir> \
  --aggregate <aggregate.json> --out <recompute.json> [--old-w2-dir <old-w2-dir>]

# 轮换实测
node scripts/h05-r5/verify-rotation.mjs --manifest <subset.json> --model-dir <dir> \
  --runtime-dir <dir> --out <dir> --candidates ced-mini-int8,zipformer-small-int8 \
  --rounds 8 --window-seconds 10 --max-calls-per-worker 64 --worker-ttl-seconds 60

# 单元测试（不需要模型）
node --test test/h05-r5-isolated-adapters.test.mjs
```

模型目录形状：`<model-dir>/<candidate-id>/{model.int8.onnx,class_labels_indices.csv}`。运行时目录即 #48 `run-local.ps1` 生成的 `runtime/`（含 `package-lock.json`、`sherpa-onnx-node@1.13.8`、`sherpa-onnx-win-x64@1.13.8`）。

## 盲测协议与已知边界

- 盲测清单 `schema=h05-r5.blind-input.v1`，顶层与行严格白名单，行仅 `blindId/file/sha256/durationMs`；音频复制为 blindId 命名并由 worker 校验 SHA；真值文件与评分输入分离，仅本地保存，永不提交；报告只提交派生聚合数据与固定哈希。
- 窗口为 2/5/10 s、50% hop，末尾不足窗口按实际长度标记 `partial` 不补零；当前运行全部覆盖（skipped 0）。旧 c5dca84 w2 缺 172 窗属于不合格数据，不得用于聚合。
- 弱背景音乐：10 s 与 5 s 窗口所有模型 0/20 漏检；2 s 窗口仅 Zipformer 在 −12 dB 有 1/20 边界单例；`aboveCleanBackgroundMax` 只是相对 12 条合成干净背景的排序，不是检测，也不得解释为“更高 dB 可检出”或“低分=无音乐”。
- 混合场景：wind 在全模型全窗口无校准阈值，`mixed-wind-rain` / `mixed-wind-music` 的 0/4 是结构性必然而非共同能力结论；只有 `mixed-rain-speech` 有信息量。
- 所有识别输出仅允许 `true` / `null`，适配层直接拒绝 `musicPresent=false`；不产生无音乐可靠证据、不宣告常驻安全。
- 本轮无真实录音，真实盲测 **BLOCKED**；不下载/运行未授权新模型；不修改生产代码或真实声学接入；不产生生产 `verified-acoustic`；不合并、不部署、不放行 T05/T07。
