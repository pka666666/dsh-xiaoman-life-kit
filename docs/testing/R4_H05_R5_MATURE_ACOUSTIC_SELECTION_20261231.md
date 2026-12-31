# R4-H05-R5｜成熟声学方案对比选型与隔离适配实测（2026-12-31）

**状态：候选完成（隔离研究），待主控审查与独立验收。** 不合并、不部署、不放行 T05/T07；不修改锁定设计与 `management/status`。

## 1. 任务卡

| 项 | 内容 |
|---|---|
| 任务 / T·S | R4-H05-R5；T05 / S03–S04（前置 T04 未变，T07 仍阻塞） |
| 代码基线 | PR #48 `026778db0df216d6fd82ca0ab00188a61c7b2703`（本分支由此创建，`scripts/h05-r3` 零改动） |
| 研究输入 | 上轮报告/任务卡 `dc8236dcc07a5d983556d7629c601521afd68f4b`；管理 v2 main `26d0258c…`；状态分支 `714351d2…` 第 177 行任务卡 |
| 候选分支 | `codex/r4-h05-r5-acoustic-selection-20261231` |
| 改动范围 | 仅新增 `scripts/h05-r5/*`、`test/h05-r5-isolated-adapters.test.mjs`、`docs/testing/evidence/r4-h05-r5-…/`、本文 |
| 行为保持 | 不触碰人格、记忆、约定、自主生活节律、QQ/B 站渠道、生产 ledger；不产生 `verified-acoustic` |
| 回退 | 删除上述新增文件即回到 #48 原状态；本机 `work/` 为临时目录可整体移除 |

已读：AGENTS、开发须知 v2、状态入口（T05 行、R4-H05-R5 卡、所有者复用优先裁定 §164/§166）、02 册 §2 T05、§3.1、§3.2 S03–S04、§5；01 册 §1、§5、§6.2、§7、§8、§10；#48 runner 源码；#45 `life-passive-observation-source.mjs` 固定版 `f1362d74…` 的 `beginEvidence` 契约。

## 2. 盘点：可直接复用的成熟方案与现有运行时

**现有运行时**：#48 已在 Host 锁定 `sherpa-onnx-node@1.13.8` + `sherpa-onnx-win-x64@1.13.8`。实查其 `types.js`：`AudioTaggingModelConfig` 原生支持 `zipformer`（对象）与 **`ced`（字符串路径）**，`compute(stream, topK=-1)` 可返回全部 527 类。即 CED 全家族**零新增运行时**。本机 Temp 中已有 #48 工作目录（模型/标签 SHA 与 pin 完全一致、运行时完整），直接复用未重新下载。

| 方案 | AudioSet mAP（公开自报） | 现有运行时 | 新增依赖 | 本轮处置 |
|---|---:|---|---|---|
| Zipformer-small int8（A0 对照） | — | ✅ | 无 | 实测 |
| **CED tiny / mini / small int8** | Tiny 36.5 / Mini 49.0（AS-2M）/ Base 50.0 | ✅ | 无 | tiny/mini/small 实测；**base 下载停滞 BLOCKED** |
| CED base int8 | 50.0 | ✅ | 无 | 官方包 387 MB 仅下到 ~36 MB，无完整 SHA 不加载 |
| EAT / AST / BEATs / EfficientAT / PaSST | 47.6–48.6 | ❌ | 需 ORT-node + 预处理 | 不新增运行时；若 CED 不足再提主控 |
| YAMNet | 30.6 | ❌ | TF/ORT | 精度与 CED 差距大，不推荐 |
| inaSpeechSegmenter / inaVAMOS（专用音乐检测） | 广播 F1 91.2 | ❌ | Python/PyTorch | 前者语音优先分段不满足 veto；后者研究限定许可。只借鉴"语音/音乐独立判决"设计 |
| CLAP 零样本 | 46.3 | ❌ | ORT | 可后续评估，本轮不引入 |

## 3. 资产登记（版本、来源、运行时、许可条件）

| 资产 | int8 字节 | 模型 SHA-256（本机实测） | 来源与校验 | 已知许可条件 |
|---|---:|---|---|---|
| zipformer-small-int8 | 27,038,066 | `69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c` | HF k2-fsa rev `c24f9d0f…`（#48 pin，本机复算一致） | Apache-2.0（随包 LICENSE，#48 已核） |
| ced-tiny-int8 | 6,133,417 | `73aa22e783115f6a4ae169b36089907e07d0fd44795595eddea9c1bfc74cc945` | GitHub release `audio-tagging-models`；tar SHA `84baf315…` = 官方 checksum.txt | 上游 mispeech 权重 Apache-2.0；k2-fsa 转换卡无 license 字段 |
| ced-mini-int8 | 10,451,715 | `ff29f39f9fbe637f72535160e9d006d61d872fdab0fce838672265b9b38cf946` | 同上；tar SHA `bec8bfa0…` = checksum | 同上 |
| ced-small-int8 | 22,626,947 | `ccb9f661014c047e5878a140eda1d816b5579a9ac32a196f062240872e32f489` | 同上；tar SHA `a3c9ef3e…` = checksum | 同上 |
| class_labels_indices.csv（全部候选共用） | 14,675 | `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429` | 与 #48 标签 pin **字节相同**（AudioSet 527 类） | AudioSet ontology CC BY-SA 4.0 |

Mini/Tiny 的 int8 哈希与上轮报告登记的 HF 元数据（`ff29f39f…`/`73aa22e7…`）一致，HF 与 GitHub 两条渠道互证。官方包内示例 WAV 未使用、已删除。

**待所有者办理（发行前，不阻塞实验）**：① k2-fsa 转换权重（ced-tiny/mini/small）的再分发授权确认——上游 mispeech 为 Apache-2.0，转换卡缺 license 字段；② 若选用 AudioSet 标签本体，CC BY-SA 4.0 的署名要求。两项均不影响本地隔离实验。

## 4. 隔离适配（薄，复用 #48 工具）

新增 `scripts/h05-r5/`，**不修改** `scripts/h05-r3` 任何文件：

- `model-descriptors.mjs`：候选描述符（来源/完整 SHA/运行时配置形状/许可条件），加载前核对实际字节哈希，不匹配即拒绝。
- `run-compare.mjs`：复用 #48 `requireRuntime`、`assertComputeInput`、`computeOne`（完整 527 校验）、`scoreGroups`、`qualityOf`、`buildLabelIndex`；只替换 `AudioTagging` 构造。每个（候选×线程×窗口）一个**独立子进程 worker**，父进程记录退出码、PID 消失、父 RSS 增量。worker 只接收无真值盲测清单（含 `expectedLabels/scenario` 字段直接拒绝）。
- `evaluate-blind.mjs`：分数冻结后离线解盲；阈值仅在校准集按 precision≥0.90 拟合并原样套用测试集；AP 为校准无关排序指标。**永不输出 `musicPresent=false`**。
- `ticket-binding.mjs`：与 #45 `finish.beginEvidence()` 的最薄衔接（见 §7）。
- `test/h05-r5-isolated-adapters.test.mjs`：11/11 通过，含全部负例。

## 5. 实测证据

### 5.1 数据与边界（重要）

**本轮没有所有者真实素材**（工作区与 #48 工作目录均为 0 条真实录音）。以下全部为 **SYNTHETIC CONTROL**：#48 程序生成语料 127 行（校准 39 / 测试 87 / support 1 排除），盲测清单随机 blindId、音频重命名。**这些数字只用于模型间同输入技术对照，不能外推为真实风雨/弱音乐识别能力，不构成 S03–S04 的真实证据。** 真实素材实验 BLOCKED，待所有者授权本机素材。

环境：Windows x64，Node **22.23.4**（#48 验收为 24.22.3，不同版本，绝对延迟不与 #48 报告混比），20 逻辑核 / 31.8 GiB，同工作站级别。sherpa-onnx 1.13.8。

### 5.2 速度、内存、进程回收（1 线程，10 s 窗口，126 行 / 143 次推理）

| 候选 | 冷启动 | 单次 p50 / p95 | RTF p50 | 全程耗时 | worker RSS 加载→结束 | GC 后斜率 |
|---|---:|---:|---:|---:|---:|---:|
| zipformer-small | 463 ms | 127 / 135 ms | 0.0127 | 19.3 s | 129 → 391 MiB | 1394 KiB/行 |
| ced-tiny | — | 25 / 38 ms | 0.0025 | ≈3 s | 90 → 221 MiB | 1070 KiB/行 |
| **ced-mini** | 79 ms | **32 / 34 ms** | 0.0032 | 5.5 s | 87 → 225 MiB | 1072 KiB/行 |
| ced-small | 83 ms | 52 / 54 ms | 0.0052 | 8.3 s | 100 → 242 MiB | 1090 KiB/行 |

- **2/4 线程**：Zipformer 13309/10549 ms，CED-Mini 4043/3322 ms，CED-Small 5526/4208 ms；分类决定与 1 线程一致。
- **进程回收**：9/9 run 正常退出、PID 100% 消失、父进程增量 ≤2.5 MiB。**32 次/worker 轮换 8 轮×2 候选**：16/16 退出、16/16 回收、每 worker 恰 32 次、worker 退出 RSS 不随轮次累积（Mini 190–192 / Zipformer 348–349 MiB）、协调器 16 轮后仅 +2.33 MiB。
- **异常保护**：错误运行时路径 → exit 2、PID 回收、0 行（fail-closed 已验证）；SHA 不匹配、标签不符、真值字段泄露、非法参数均在加载前拒绝。

**新诊断（回答 #48 遗留问题）**：以 `--expose-gc` 在每次采样前强制 GC，RSS 斜率**完全不变**（Zipformer 1394 vs 1395 KiB/行）→ 连续推理的内存增长在 **native 侧**，不是 JS 垃圾滞留，GC 无法回收。且 2 s 窗口（8 倍调用次数）下行增量与 10 s 窗口相同 → 增长按**音频片段数**（≈1.1–1.4 MiB/片段）而非推理次数累积，指向 `readWave`/音频缓冲生命周期。因此 **worker 有界轮换是唯一可靠回收手段**（已验证），不应靠 GC 或调整生活节律。

### 5.3 识别对照（SYNTHETIC，test 87 行，阈值为校准集拟合）

| 组 | 指标 | zipformer-small | ced-tiny | **ced-mini** | ced-small |
|---|---|---|---|---|---|
| wind | AP(test) | 0.264 | 0.557 | **0.538** | 0.536 |
| | 阈值 / P / R | null | null | null | null |
| rain | AP(test) | 0.573 | **0.993** | 0.886 | 0.853 |
| | 阈值 / P / R | null | 0.001 / **1.0** / 0.68 | 0.001 / 0.79 / **0.88** | 0.000 / 0.83 / 0.56 |
| water | AP(test) | —* | 0.397 | —* | —* |
| speech | AP / 阈值 / P / R | 1 / .916 / 1 / .80 | 1 / .532 / 1 / .90 | 1 / .444 / 1 / .90 | 1 / .450 / 1 / **1.0** |
| music | AP(test) | 0.685 | **0.710** | 0.682 | 0.639 |
| | 阈值 / P / R | .800 / 1 / .22 | .417 / 1 / **.375** | .542 / 1 / .34 | .687 / 1 / .25 |
| 弱音乐高于干净背景最大值 | −12 dB | 4/4 | 4/4 | 4/4 | 4/4 |
| | −18 dB | 4/4 | 3/4 | 3/4 | **4/4** |
| | −24 dB | 2/4 | 0/4 | 0/4 | 0/4 |
| | −30 / −36 dB | 1/4 · 1/4 | 0/4 · 0/4 | 0/4 · 0/4 | 0/4 · 0/4 |
| 混合 rain+speech 双检出 | | 0/4 | 3/4 | 3/4 | **4/4** |
| 混合 wind+rain / wind+music 双检出 | | 0/4 · 0/4 | 0/4 · 0/4 | 0/4 · 0/4 | 0/4 · 0/4 |

\* 10 s 窗口下评估器初版遗漏 `stream→water` 真值别名，已在代码修正；5 s 窗口下 water AP：Zipformer 0.976、CED-Tiny 0.344、Mini 0.190、Small 0.588。**合成"水流"是程序噪声，Zipformer 对它的偏好不说明真实水声能力。**

**解读**
1. CED 全家族在速度（4–5×）、内存基线（低约 40 MiB）、wind AP（约 2×）、rain 可校准性上全面优于 Zipformer；Zipformer 对合成风/雨仍无阈值，与 #48 结论一致。
2. **CED-Mini 综合最优**：rain recall 0.88、speech P 1.0、music recall 0.34、32 ms/次。CED-Tiny 以 6 MB 获得最高的 rain/music AP，是资源极紧时的备选。CED-Small 在 −18 dB 弱音乐排序、语音召回、rain+speech 双检向上更好，但 rain/music 召回反而低于 Mini，速度慢 60%。
3. **−24 dB 及以下弱音乐所有模型 0/4**。换模型不能解决极弱配乐，这从实验上证实了锁定原则：**低音乐分数绝不能解释为"确认无音乐"**，机器输出只能是 `true` / `null`。
4. wind 在所有模型、所有窗口下均无可校准阈值（合成风噪声分数 <0.1），**必须用真实风声录音评估**。
5. **窗口化**：2 s / 5 s 窗口能精确定位后半段出现的音乐（逐窗分数从 ~0.1 跳至 0.6–0.88），但 2 s 窗口使持续雨声召回崩塌（Mini 10 s→2 s：0.88→0.03）。结论：**10 s 为主判决窗口，2–5 s 窗口只用于音乐时间定位与间歇音乐检测**，短窗不单独作环境音判决。
6. 真实混合（wind+rain、wind+music）双检出全部 0/4：多标签共存仍是所有 AudioSet 多标签模型的共同短板，需要真实混合素材进一步验证。

## 6. 推荐选型

**推荐 CED-Mini int8 作为后续真实素材盲测的首选候选，CED-Tiny 为低成本备选，CED-Small 为弱音乐/语音精度备选；Zipformer-small 保留为 A0 对照。** 理由：零新增运行时、4× 速度、更低内存基线、同输入下各项排序指标全面优于 Zipformer、tiny/mini/small 三档可按资源预算切换而无需改代码。CED-Base 待完整下载后补测。

**该推荐仅为"进入真实素材盲测的候选排序"，不是生产选型结论**：所有数字来自合成对照；真实风雨/弱音乐/混合表现、与真实票据的生产接线均未验证。

## 7. 与可信观察票据的最薄适配（simulationOnly）

#45 的 `beginEvidence()` 只能证明 `startedAt < observedAt ≤ now`，无法证明 worker 真在二者之间计算。`ticket-binding.mjs` 补这一环：父端在取得 seal 后开一张绑定 **requestId + agreementRef + 父进程 monotonic/wall 时钟** 的单次票据；worker 返回时校验 requestId 匹配、agreementId/revision 未变、模型 SHA 未变、`begin < complete`（monotonic 严格）且 `startedAt < observedAt ≤ now`（wall 严格），再构造 #45 精确 7 字段形状的 evidence 调用 `seal` 一次。worker 返回值若携带 `scope/revision/observedAt/musicPresent/verified` 直接拒绝。

已验证（单元测试）：B01 正路径一次性 seal；B03/B04 revision 变更、撤回、换 agreementId 拒绝；B06/B08 伪造 requestId、复制结果、模型 pin 不符、保留字段、分数不完整、取消/超时拒绝；B07 同毫秒、时钟回拨、monotonic 无序拒绝且**不做 +1 修补**；`musicPresent=false` 在适配层直接拒绝；seal 被 #45 拒绝时如实上抛不绕过。

已知约束：#45 既有契约要求 `observedAt > startedAt` 严格，若某次推理在同一毫秒内完成会被拒绝；实测 CED-Mini 单次 32 ms、Tiny 25 ms，不受影响。

## 8. 未完成 / 阻塞 / 待所有者决定

| 项 | 状态 | 说明 |
|---|---|---|
| 所有者真实素材盲测（风/雨/水/语音/弱音乐/混合） | **BLOCKED** | 本机无授权真实素材；请所有者指定本机素材目录并确认授权。校准集/盲测集分组协议已就绪（盲测清单格式见 README） |
| CED-Base 实测 | **BLOCKED** | 官方 387 MB 包下载停滞于 ~36 MB；无完整 SHA 不加载 |
| k2-fsa 转换权重再分发授权、AudioSet 标签署名 | 待所有者办理 | 不阻塞本地实验，发行前需确认 |
| 新运行时方案（EAT/AST/BEATs/CLAP） | 未执行 | 按"先现有运行时"原则不引入；若真实素材显示 CED 不足再提主控 |
| 长稳（2000 次 / 2 h） | 未执行 | 本轮以 32 次/worker 轮换验证回收；长稳应在真实素材阶段对最终候选执行，避免重复消耗 |
| 真实 B 站读取、生产 ledger/约定写入、真实发送 | 未执行（禁止） | 不在本任务授权内 |

## 9. 证据位置

- 代码：`scripts/h05-r5/{model-descriptors,run-compare,evaluate-blind,ticket-binding}.mjs`，`test/h05-r5-isolated-adapters.test.mjs`（11/11）
- 脱敏聚合证据：`docs/testing/evidence/r4-h05-r5-acoustic-compare-20261231/synthetic-control-aggregate.json`（12 组评估、线程汇总、轮换汇总；无路径/身份）
- 本地未提交：`work/results/*/scores-*.jsonl`（含完整 527 分数）、`work/data/truth-*.LOCAL-ONLY.json`（真值）、模型文件。可由独立验收者在同机受控目录复算
- 原始素材不变、在途进程已全部终止、未修改 #48 原候选与 status
