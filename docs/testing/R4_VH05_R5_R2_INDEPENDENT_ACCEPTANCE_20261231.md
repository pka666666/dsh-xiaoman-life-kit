# R4-VH05-R5-R2 独立验收报告：声学实测证据复验（F1–F8 修订后）

- 任务编号：R4-VH05-R5-R2（独立验收；不重新开发、不修改候选代码）
- 验收日期：2026-12-31
- 固定验收对象
  - R4-H05-R5-R2 候选：`a8f86219a4c9a31839b541a5dac46c6b242206c7`（tree `779db5c064cdff0a926854669cbb4ce6fe73879d`，远端分支 `codex/r4-h05-r5-r2-acoustic-selection-20261231`）
  - 上一轮 R5 候选（`a8f8621` 的父提交）：`c5dca84568abdb9769c97b014649ad11c6b4574e`（tree `6380d789ada29266c35a863dd957e45537e73c35`）
  - PR #48 基线：`026778db0df216d6fd82ca0ab00188a61c7b2703`（tree `bd5c470c2af17ae7fe0c8071c0df6a84a1040d20`；PR open、未合并）
  - 上一轮独立退回报告：`f418410950b73e8dc3126515e82b922bd3b5c842`（tree `ed44766fed42cc590d361315820ee594a0f51f79`）
  - PR #45 真实票据接口：`f1362d746851f9726c258e7598504b3d868f2cfb`（tree `acce6fa1a81f2419b5d85b6ea820934e23ffd4c1`）
- 规范基线：`origin/main` = `bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f`；`origin/management/status` = `7588abaa843364a94373e08f769a3441455fa831`（`PROJECT_PROGRESS.md` 第 17/240/261 行：R4-H05-R5-R2 交付登记、R4-H05-R5-R2 任务卡、R4-VH05-R5-R2 验收卡）
- 独立验收分支：`acceptance/r4-vh05-r5-r2-evidence-20261231`（从 `origin/main` `bfa9eeb` 创建，仅新增 `docs/testing/` 下本报告与脱敏证据；未改候选分支、未改 `management/status`）
- 脱敏证据提交：`3a865a6`（证据包，含 `73d4b79` 的换行规范化与日志补入）；本报告提交 `cfda55c`（随后的小幅订正见分支 HEAD）

> 声明：本报告与证据仅新增文档、独立脚本与脱敏派生数据；未修改候选代码、未合并任何 PR、未部署、未放行 T05 或接入生产；未上传任何原始/合成音频与真值内容。所有数值均来自 **合成对照（SYNTHETIC CONTROL）** 素材，**不等同真实素材结果**；本文不构成"无音乐证据可靠""长期常驻安全"或真实环境识别能力的结论。

## 0. 结论（三层分离）

**总判定：R4-H05-R5-R2 候选 `a8f8621` 在"测试框架与实测证据"层面通过独立验收（F1–F8 全部闭合，F9 维持原处置）。据此，实验工具/证据已达到开展"获准的下一轮正式 Windows 盲测"的条件；但本验收不批准盲测本身、不批准 T05、不批准生产接入，也不认定任何声学候选胜出。**

1. **测试框架可信度：通过。**
   - 范围干净：相对 `c5dca84` 共 24 文件（M 7 / A 17，+23205 −2760），仅涉及 `scripts/h05-r5`、`test/h05-r5-*`、`test/fixtures/h05-r5/pr45-f1362d74`、`docs/testing`；`scripts/h05-r3`、`overlay`、`patches`、`shared`、`docs/current/design` 零改动。
   - 独立复算：验收者从零编写 `independent-recompute-reviewer.py`（不导入、不执行候选任何 Node/Python 评估器），对 12 个评估配置逐字段比对，`mismatches = 0`（含 AP、校准阈值、校准/测试 P/R/F1/混淆矩阵、弱音乐按 dB、混合场景、RTF/RSS 描述统计、支持数）；自写脚本严格校验 12 文件 / 1512 行 / 6860 窗（44 partial）/ 3,615,220 个 527 类分数项，元数据 0 错、样本时长最大偏差 0.5 ms、group 映射误差 0、RTF 误差 ≤1e-6。
   - 18/18 候选单测独立复跑通过（TAP，exit 0）；旧 R5（`c5dca84`）与 fresh 逐窗对比：w10 143/143、w5 400/400、w2 旧 1000/1000 完整分数逐位相同，新补 172 窗；w2 达到 1172/1172。
   - 真实硬超时由验收者独立复现（非仅读开发方摘要）：`worker-ttl-seconds=1` 真实 worker，结果 `exitCode=null`、`SIGTERM`、`killedByTimeout=true`、`pidGone=true`、`rowsScored=3/126`、`complete=false`、`partialOutputDiscarded=true`、`outputErrors=["missing-rows:123"]`，输出目录无 `scores-*` 文件，进程已回收。
   - 票据契约：vendored PR #45 三文件 SHA-256 与 `f1362d74` 原文件逐一相同；真实 `buildLivePassiveObservation`/`beginEvidence` 接受 `{visual, acoustic:{7 键}}` wrapper、拒绝平铺；11 类伪造/篡改/重放/保留字段在 seal 之前被拒（单测层，seal 调用计数=1 仅对合法输入）。
   - 边界（候选已如实声明，非阻断）：`ticket-binding.mjs` 仅被单测引用，未被 `run-compare.mjs` 真实 worker 调用；"worker 输出 ↔ 票据"仍是隔离适配层的契约验证，不是生产接线。

2. **算法识别能力：本轮合成对照不支持"任何候选胜出"，也不支持"成熟模型全面优于 Zipformer"或"预设 CED-Mini"。**
   - 风（wind）：12/12 评估配置校准阈值均为 `null`（无阈值满足 precision≥0.90 且 tp>0）。
   - 雨（rain）：Zipformer-small 三个窗口均 `null`；CED-Small 2 s 窗口 `null`；CED-Tiny/Mini 三窗口可校准但测试召回随窗口缩小明显下降（Tiny w10 1.000 → w2 0.324；Mini w10 0.882 → w2 0.029）。
   - 弱背景音乐：**10 s 与 5 s 全部 4 个模型 0/20 漏检**；2 s 仅 Zipformer 在 −12 dB 1/20 单例（其余 0/20）。
   - 水声（water）：Zipformer 合成对照 AP 最高（w10 1.000 / w5 0.976 / w2 0.805）；CED-Tiny 0.397/0.344/0.555，CED-Mini 0.130/0.190/0.261，CED-Small 0.677/0.588/0.757——不能外推到真实水声。
   - 音乐（music）：CED-Tiny AP 最高（0.742/0.759/0.755），CED-Small 最低（0.670/0.670/0.657）；在各自校准阈值下音乐召回仅 0.22–0.38。
   - 语音（speech）：CED-Small 10 s/5 s 测试召回 1.0 最高；其余候选 0.8–0.9。
   - 混合：`mixed-wind-rain`、`mixed-wind-music` 全模型全窗口 0/4 且为**结构性 0**（wind 阈值全 `null`）；唯一有信息量的是 `mixed-rain-speech`（10 s：Tiny 3/4、Mini 3/4、Small 4/4、Zipformer 结构性 0/4）。
   - 短片段（2 s）：各模型整体指标较 10 s 下降（如 Zipformer other AP 0.9306→0.5327，CED-Tiny rain AP 0.9942→0.7607）；2–5 s 只宜用于时间定位，不作环境音判决依据（候选已如此披露）。
   - 真实素材：0 条；CED-Base int8 仍 BLOCKED。

3. **正式盲测准入：框架/证据条件已达到；盲测本身仍须所有者授权，T05/生产接入不批准。**
   - 建议主控可据此将"实验工具与证据验收"更新为通过，并进入"获准的下一轮正式 Windows 盲测"准备（真实素材授权、许可确认、盲测清单四键白名单 + 真值分离、固定窗口/线程配置、worker 轮换与硬超时）。
   - 候选集不应预设：合成对照上 CED-Mini 并非全面最优（water AP 与 music AP 均低、w2 rain recall 0.029），建议正式盲测保留 CED-Tiny、CED-Mini、CED-Small 与 Zipformer-small（A0 对照），由真实数据决定。
   - 生产接入前必须补齐：`ticket-binding` 与真实 worker 产物的端到端接线、真实崩溃/强杀/重放注入的实测；当前不阻塞 research-only 实验框架验收。
   - 不得据此放行 T05/T07、不得宣称"无音乐证据可靠"或"常驻安全"、不得合并/部署。

## 1. 验收依据与重复验收核查

- 已阅读：PR #48 基线 `AGENTS.md`；`origin/main` 的 `docs/current/management/开发须知.md`（含 §7 成熟方案优先与主控授权边界）；`management/status` 的 `PROJECT_PROGRESS.md`（第 17 行 R4-H05-R5-R2 交付、第 240 行任务卡、第 261 行验收卡："独立对 F1–F8、完整 w2/w5/w10、质量/阈值/RTF/样本 hash/真值隔离、真实 #45 固定副本及票据伪造注入/重放、worker 退出与硬超时，独立完整分数复算，不能只依赖实施者 Python 结果；保留弱音乐漏检/风无阈值/真实素材 0，判断实验工具可否进入获准盲测但不批准盲测"）；`docs/current/design/小满-02-整体任务与验收.md`（T05、S03/S04、低分不得判无音乐）；`小满-01-总体架构设计.md`、`小满-04-分层架构与模块化改造实施规范.md`（观察/证据绑定边界）；`设计基线锁定记录.md`。
- 已阅读上一轮退回报告 `f418410`（F1–F9）与候选本轮报告、`F1_F8_FIX_RECORD.md`、全部修订脚本、单测与聚合 JSON；但结论均以独立运行/独立复算为准。
- 重复验收核查：抓取时点远端 `codex/r4-h05-r5-r2-acoustic-selection-20261231` HEAD 即 `a8f8621`；远端不存在既有的 R4-VH05-R5-R2 验收分支或验收提交（`git ls-remote origin` 分支列表无 `*vh05*r5*r2*accept*` / `acceptance/r4-vh05-r5-r2-*`；本次只新建 `acceptance/r4-vh05-r5-r2-evidence-20261231`）；PR #48 仍 open、head `026778db`、未合并、无关联其他候选分支；PR #48 现有 5 条评论（8225595169 #48 交付、8243629256 R4-V05-R4-R2 独立验收、8245559031 R4-H05-R4-P 研究交付、8253488982 R4-VH05-R5 独立退回复验、8255449434 R4-H05-R5-R2 修订交付），**无 R4-VH05-R5-R2 验收记录**；主树无本任务验收文档。确认**不存在重复验收**。

## 2. 逐项验收结果

| # | 验收内容 | 结论 | 要点 |
|---|---|---|---|
| 1 | 逐项重新核验上一轮 F1–F8 退回事项 | **通过** | F1–F8 全部闭合（§3），F9 维持"随实验记录、不作法律结论" |
| 2 | 126 次运行原始证据、样本完整性、固定 fixture 指纹、2 秒窗口覆盖 | **通过** | 126 行/126 音频 SHA 全匹配；12 文件 1512 行 6860 窗 44 partial；w2 1172/1172；fixture 三文件 SHA 与 `f1362d74` 一致；模型/标签 SHA 与 PIN 一致 |
| 3 | 编写独立计算程序复算原始分数、12 类标签指标、阈值、混淆矩阵与统计 | **通过** | 验收者自写 Python 脚本（不导入候选评估器）12/12 配置逐字段 0 差异；含弱音乐/混合/RTF/RSS/线程/旧新对比 |
| 4 | proof、ticket 与真实 worker 输出绑定；伪造注入、跨样本复用、回执重放 | **通过（契约层与夹具层）；边界已披露** | wrapper 形状/单次票据/bindingDigest 覆盖 scores/保留字段拒绝/证据编号随分数变；真实 #45 fixture 契约测试通过；**未接线到 `run-compare` 真实 worker**（research-only 声明如实） |
| 5 | 样本质量门槛、元数据哈希及统计遗漏 | **通过** | `quality.ok` cal 37/test 81，拒绝 cal 2/test 6 且披露场景；18 个分数文件 quality 跨文件一致；元数据 1512/1512；527 类分数无 NaN/越界、无 skipped 窗；支持数已随表披露 |
| 6 | CPU、内存、耗时、硬超时、worker 异常退出与残留进程 | **通过** | 10 s t1 全程 19.8/4.4/5.6/8.4 s；RSS 峰值 389.4/219.1/225.3/239.7 MiB；16 轮轮换 16 唯一 PID；真实硬超时由验收者独立复现；无残留 worker 进程 |
| 7 | 弱配乐失败、短片段不足、风声阈值未形成是否如实披露 | **通过** | 报告 §5.1/§5.2/§7 数值与独立复算逐格一致，保留 0/20、阈值 null、结构性 0 与"低分不得判无音乐" |
| 8 | 区分测试框架可信度、算法识别能力、正式盲测准入 | **完成** | §0 三层结论；框架通过 ≠ 算法胜出 ≠ 盲测/T05 放行 |

## 3. F1–F9 逐项独立复验

| 编号 | 上一轮退回问题 | 候选本轮处置（核实） | 独立复验结果 | 结论 |
|---|---|---|---|---|
| F1 | 10 s water AP 漏报为 `—*`；"同输入全面优于 Zipformer"不成立 | 报告 §4 补齐 water 全候选全窗口 AP/阈值/P/R；§7 改为按真实优劣势分列，删除"全面优于" | 独立复算 water AP(test)：w10 `1.0000 / 0.3965 / 0.1298 / 0.6772`；w5 `0.9762 / 0.3439 / 0.1901 / 0.5883`；w2 `0.8050 / 0.5545 / 0.2613 / 0.7569`（zipf / tiny / mini / small），与候选报告 §4 逐格一致；报告不再含"全面优于"表述；§7 明确 Mini water AP 低、music AP 从未最高 | **闭合** |
| F2 | 阈值不读 quality、同 recall 取最高阈值、口径偏离 #48 | `evaluate-blind.mjs`：仅 `quality.ok` 行、precision≥0.90 且 tp>0、最大 recall、同 recall 取**最低**阈值、支持不足（pos<3 或 neg<6）→`null`、tie-group AP、test 混淆矩阵仅 quality.ok | 独立复算按同一规则实现，12 配置 × 6 组 × {AP, 阈值, 校准 P/R, 测试 P/R/F1, tp/fp/fn/tn, 支持数} 逐字段 0 差异（`AGG_MISMATCH_COUNT 0`，最大差 0.0）；quality 计数 cal 37/2、test 81/6 一致 | **闭合** |
| F3 | 平铺 7 字段被真实 #45 拒；`complete(workerResult)` 可伪造结果提升 | `ticket-binding.mjs` 改为 `{visual:{subjects}, acoustic:{basis,evidenceId,bvid,analyzer,sounds,musicPresent,observedAt}}`；删除 `complete`，仅 `submit({runWorker})` 一次性票据；`bindingDigest=sha256(['h05-r5.worker-binding.v1', token, requestId, audioSha256, modelSha256, scores])`；证据编号含 527 分摘要；保留字段/伪造/重放/时钟/seal 拒绝；vendored #45 三文件做真实契约测试 | 18/18 单测独立通过，其中 #16 真实 `buildLivePassiveObservation`+`beginEvidence/finish/record` 接受 wrapper；#17 11 类伪造/篡改/重放/保留字段全部在 seal 前拒绝且 `seal` 计数断言=1；#18 分数变化即改变 evidenceId；fixture 三文件 SHA 与 `f1362d74` 源文件逐一相同（PIN 一致） | **闭合（契约层）**；边界见 §6 |
| F4 | 评估器 126→100 行静默截断、重复 ID 重复计数、无元数据/coverage 校验、RTF 硬编码 `/10000` | `evaluate-blind.mjs` 增加 14+ 类 `EvaluationInputError` fail-closed；元数据 candidate/threads/windowSeconds 校验；coverage/window plan 校验；逐窗 `computeRtf(computeMs, actualDurationSeconds)`；`build-aggregate.mjs` 二次校验 | 独立校验：12 文件 1512 行 `metadataOk=1512`；缺失/重复/多余行 0；`sampleCount` 与 `durationMs` 最大偏差 0.5 ms；完整 527 向量 6860 条 3,615,220 项全为有限数且 ∈[0,1]；group 映射最大误差 0.0；缓存 RTF 与独立计算最大差 1e-6；单测 #10/#11/#12 独立通过；旧 w2 不完整数据被严格校验拒绝（负控） | **闭合** |
| F5 | shadow 黑名单夹带 `split/db`、空清单 exit 0、非法 threads/TTL 可接受、worker 不校验音频 SHA、失败仍写 partial scores | `run-compare.mjs`：manifest 顶层仅 `schema/note/rows`、行仅 `blindId/file/sha256/durationMs`、空/重复/非法 sha256/非法 durationMs 拒绝；`parseArgs` 校验 threads 1..64 去重、TTL (0,3600]、window 2/5/10、max calls 1..1e6、候选白名单；worker 读前校验音频 SHA-256 与 sampleCount±1 ms；预算预检 fail-closed；仅 `complete` 写 scores，失败删除并 `partialOutputDiscarded` | 单测 #4/#5/#6/#13/#14 独立通过；独立核对 126/126 音频 SHA 全部匹配；独立运行 TTL=1 超时：无 scores 文件、`partialOutputDiscarded=true`、`missing-rows:123`；正式 12 次 fresh 运行全部 `rowsScored 126/126`、`complete=true` | **闭合** |
| F6 | 弱背景音乐"高于干净合成背景"被误读为检测；未披露 0/20 漏检 | 报告 §5.1 单列弱音乐检出表（按校准阈值）与"高于干净背景/高于全部 55 条 music 负例"排序表，明确区分；披露 w10/w5 全 0/20、w2 Zipf 1/20 单例 | 独立复算：w10/w5 4 模型 `detectedAtCalThreshold 0/20`；w2 Zipf −12 dB 1/4（总 1/20），其余 0/20；`aboveCleanBackgroundMax` 与 `aboveAllTestMusicNegativeMax` 逐格与报告一致（全部 `0/4` 相对全部 music 负例最大值）；报告含"低 music 分数绝不能解释为确认无音乐" | **闭合** |
| F7 | `mixed-wind-rain`/`mixed-wind-music` 0/4 被当作共同短板 | 报告 §5.2 标明结构性 0 与原因（wind 阈值全 null；Zipf 全窗口与 CED-Small w2 还缺 rain 阈值），只把 `mixed-rain-speech` 作为有信息量场景 | 独立复算：`mixed-wind-*` 全配置 `structurallyUndetectable=true`、`missingThresholdGroups` 与报告一致；`mixed-rain-speech` 双检出：w10 `0/3/3/4/4`、w5 `0/2/3/3`、w2 `0/1/1/0`（zipf/tiny/mini/small），与报告表逐格一致 | **闭合** |
| F8 | tiny ≈3 s、small RSS 242、w10 9 runs、Node 版本混比 | 报告 §5.3 换为 fresh 可复核数字，注明不混比旧值 | 与 fresh `compare-summary.json`/`threads-summary.json`/worker 报告逐项核对：10 s t1 全程 `19822.1 / 4412.4 / 5636.6 / 8368.2 ms`；冷启动 `496.9 / 71.8 / 73.6 / 83.3 ms`；RSS 加载→峰值 Zipf `126.9→389.4`、tiny `80.9→219.1`、mini `85.5→225.3`、small `98.3→239.7` MiB；w10 共 10 runs（main-w10 4 + main-w10-t24 6）；fresh host Node v22.23.2、旧 R5 聚合 v22.23.4 | **闭合** |
| F9 | 许可记录仅随实验记录，不另作法律结论 | 报告 §1.1 保留资产/许可记录，未据此排除候选，未作法律结论 | 复核报告措辞与上一轮处置一致 | **维持（闭合）** |

## 4. 独立复算（方法与结果）

- **独立性**：验收者从零编写 `independent-recompute-reviewer.py`（约 610 行，Python 标准库），不导入、不 `subprocess` 调用候选任何 Node/Python 评估器（候选 `independent-recompute.py` 未被使用）；自行实现：盲测清单四键白名单与 126 音频 SHA-256 校验、真值解析、窗口计划（10/5/2 s、50% hop、partial/tailOverlap）、527 类分数向量与 group 映射校验、tie-group AP、PR #48 阈值规则、混淆矩阵、弱音乐/混合统计、RTF/RSS 统计、旧新逐窗比对。路径通过环境变量注入（上传版已脱敏）。
- **校验结果**：`MANIFEST` 126 行 / 126 唯一 ID / 音频缺失 0 / SHA 不匹配 0 / sha256=`ded8bbbb…`；`TRUTH` sha256=`bea730c5…`，split cal 39 / test 87；`STRICT` 12 文件 / 1512 行 / 元数据 1512 ok / 样本偏差 ≤0.5 ms / full 项 3,615,220 / group 误差 0.0 / RTF 误差 ≤1e-6 / partial 44 / 窗 6860；`AGG_MISMATCH_COUNT 0`（候选聚合 `801d5ec1…`，含弱音乐按 dB 中位数与 mixed qualityOk）；`MAXDIFFS` 全 0。
- **阈值与 AP（独立复算值，12 配置）**：

| 候选 / 窗口 | wind | rain | water | speech | music | other |
|---|---:|---:|---:|---:|---:|---:|
| zipformer-small / w10 | 0.2458 | 0.5978 | 1.0000 | 1.0000 | 0.7358 | 0.9306 |
| ced-tiny / w10 | 0.6104 | 0.9942 | 0.3965 | 1.0000 | 0.7423 | 1.0000 |
| ced-mini / w10 | 0.5784 | 0.8879 | 0.1298 | 1.0000 | 0.7166 | 1.0000 |
| ced-small / w10 | 0.5787 | 0.8544 | 0.6772 | 1.0000 | 0.6700 | 1.0000 |
| zipformer-small / w5 | 0.2533 | 0.5661 | 0.9762 | 1.0000 | 0.7359 | 0.9484 |
| ced-tiny / w5 | 0.5384 | 0.9959 | 0.3439 | 1.0000 | 0.7589 | 1.0000 |
| ced-mini / w5 | 0.5637 | 0.8416 | 0.1901 | 1.0000 | 0.7204 | 1.0000 |
| ced-small / w5 | 0.5575 | 0.8375 | 0.5883 | 1.0000 | 0.6700 | 1.0000 |
| zipformer-small / w2 | 0.2926 | 0.6807 | 0.8050 | 1.0000 | 0.6440 | 0.5327 |
| ced-tiny / w2 | 0.5575 | 0.7607 | 0.5545 | 1.0000 | 0.7554 | 1.0000 |
| ced-mini / w2 | 0.4798 | 0.7467 | 0.2613 | 1.0000 | 0.7252 | 1.0000 |
| ced-small / w2 | 0.5089 | 0.6222 | 0.7569 | 1.0000 | 0.6572 | 1.0000 |

（表为 AP(test)；完整阈值、P/R/F1、混淆矩阵、支持数见 `independent-recompute-reviewer.json` 的 `evaluations.*.groups`，与候选报告 §4 逐格一致。）

- **阈值（独立复算，12 配置）**：wind 全部 `null`；rain 在 zipf 三窗口与 ced-small w2 为 `null`；water 在 ced-tiny/ced-mini/ced-small w10/w5（及 mini w2）为 `null`，zipf w10/w5/w2 与 tiny w2、small w2 可校准。与候选报告一致。
- **旧新对比**：w10 143/143、w5 400/400、w2 旧有 1000/1000 窗 full 分数逐位相同；w2 新补 172 窗（旧 18 行含 skipped、17 行零窗）；旧 w2 不完整数据仍可作 fail-closed 负控。
- **线程一致性**：zipf t2 与 t1 逐位一致、t4 原始分数最大差 `0.01258993`（group 分最大差 `0.00196123`），但 6 组阈值/AP/混淆矩阵决定全一致；ced-mini/ced-small t2/t4 逐位一致；与 `threads-summary.json` 一致。

## 5. 原始证据、样本完整性、fixture 指纹与 2 s 覆盖

- 样本完整性：blind 清单 126 行仅四键；126 个 WAV 全部存在且 SHA-256 与清单一致（0 不匹配）；真值 126 行（calibration 39 / test 87）；场景分布：wind/rain/stream/music/other/unknown_noise/windows-sapi-speech 各 10，weak-background-music 20，mixed-* 各 7，digital-silence 5，duration-coverage 5，localized-* 各 1，clipped/very-low-level 各 1；标签计数 wind 31 / rain 44 / stream→water 10 / music 39 / other 10 / speech 17。
- 2 s 覆盖：fresh 共 18 个运行（main-w10 4、main-w10-t24 6、main-w5 4、main-w2 4），全部 `exitCode=0`、逐 run `complete=true`、`rowsScored 126/126`、calls 与 plannedCalls 相等；其中 12 个 t1 评估（4 候选 × w10/w5/w2）窗口数为 w10 143、w5 400、w2 1172，逐窗覆盖完整，w2 无 skipped 窗、无零窗行（旧 `c5dca84` 每候选 1000/1172 已补齐）。
- 固定 fixture 指纹：PR #45 三文件 SHA-256 与 `f1362d74:overlay/dsh-dafeiyu-life/lib/*` 逐一相同（见 `FIXED_SHAS.md` §3）；4 个模型 SHA 与候选 PIN 一致（zipf `69304b8a…`、tiny `73aa22e7…`、mini `ff29f39f…`、small `ccb9f661…`），标签 CSV `cdd10498…` 4 候选相同。
- 原始证据清单（脱敏逻辑路径 + 大小 + SHA-256，共 38 条：分数文件、summary、轮换/超时摘要、清单/真值、模型/标签）见 `RAW_EVIDENCE_INDEX.md`；原始音频、真值内容、原始分数文件均未上传。

## 6. 票据绑定、伪造注入、跨样本复用与回执重放

- **已核实（单测与真实 #45 fixture 层）**：
  - 注入伪造：`submit` 只接受 `{runWorker, ...}`，worker 结果先经严格白名单与 `RESERVED_WORKER_FIELDS`（含 `agreementId/revision/scope/verified/musicPresent/observedAt/evidence/evidenceId/visual/acoustic`）拒绝；移除 `complete(workerResult)` 后调用方无法绕过 `runWorker` 直接提升结果；`bindingDigest` 在生产者内由 `token+requestId+audioSha256+modelSha256+527 分` 计算并用 `timingSafeEqual` 比较；`mono>startedMono`、`wall>startedAt` 严格单调/先后校验；`evidenceId` 由分数摘要与观察信息派生，分数变化即变化。单测 #17 的 11 类伪造/篡改/重放全部在调用真实 #45 `seal` 之前拒绝且 `seal` 调用次数=1 仅限合法输入；#18 验证分数变化改变 `evidenceId`。
  - 跨样本复用：`bindingDigest` 绑定 `audioSha256`、`modelSha256`、`requestId`、`token` 与全部 527 分；不同音频/模型/请求的摘要必不匹配；`currentAgreementRef` 必须等于创建时 `agreementRef`；`musicPresent` 仅允许 `true`/`null`，永不输出 `false`。
  - 回执重放：票据 `used` 标志单次使用，二次 `submit` 被拒；旧票据/旧证据无法重放提升；`evidenceId` 与分数绑定使旧回执不能配新结果。
  - 真实契约：vendored #45 固定版三文件（PIN 校验）实际执行 `buildLivePassiveObservation`/`beginEvidence`/`finish`/`record`：接受 `{visual:{subjects}, acoustic:{7 键}}` wrapper，拒绝平铺形状。
- **边界（必须保留，候选已如实披露）**：
  - `ticket-binding.mjs` 未被 `run-compare.mjs` 或 `build-aggregate.mjs` 导入（grep 确认仅 `test/h05-r5-isolated-adapters.test.mjs` 引用）；真实 fresh 运行的产物是 `scores-*.jsonl` + `compare-summary.json`，不含任何票据/proof 字段。因此"真实 worker 输出 ↔ 票据绑定"目前仅在单测的合成 `runWorker` 路径验证，**真实运行路径尚未接线**；`observedAt` 的可靠性仍取决于 #45 真实端口与父进程时钟。这一事实已被候选报告 §6/§9 与 README 标注为 research-only / simulationOnly / 不产生 `verified-acoustic`；对 research-only 实验验收不构成阻断，但**真实接入/生产前必须完成端到端接线与负例实测**。
  - 未做真实跨进程 worker 的注入/重放端到端实验（仅单测层）；未做真实进程崩溃（SIGKILL/segfault）注入（见 §10）。

## 7. 质量门槛、元数据哈希及统计遗漏

- 质量门槛：`quality.ok` 仅用 ok 行拟合阈值与计算 test 指标——cal 37 ok / 2 rejected；test 81 ok / 6 rejected（test 拒绝场景：digital-silence×3、clipped-low-quality、very-low-level-quality、duration-coverage 0.5 s；cal 2 行为 digital-silence）；跨 18 个分数文件 `quality` 判定一致（126 个 blindId 全部一致，0 冲突）；`xQualityOk` 拒绝行只计数、不进阈值/AP/混淆矩阵。
- 元数据哈希：每行 `candidate/threads/windowSeconds/sampleCount` 与文件名/清单一致（1512/1512）；音频 SHA 读前校验 126/126；清单 sha256 `ded8bbbb…`、真值 sha256 `bea730c5…`、模型/标签 SHA 均与固定清单一致。
- 统计遗漏：无缺失行/重复 ID/多余行；无 skipped 窗；unknown 分数 0（527 维全有限且 ∈[0,1]）；group 映射误差 0；RTF/RSS 描述统计与候选一致；弱音乐/混合按场景与 dB 分档完整披露。
- 观察（非缺陷）：test 支持数偏小（water 6、other 6；wind/rain 校准正例各 10 但无阈值满足 precision 下限），AP/召回波动区间大，报告未给置信区间；候选已随表给出 testSupport，建议真实盲测报告增列 n 与区间，避免过度解读小样本差异。

## 8. CPU、内存、耗时、硬超时、异常退出与残留进程

- 资源（1 线程，fresh，独立复算）：10 s 主对比 `computeMs` p50/p95：Zipf 130.245/137.824、tiny 24.494/25.627、mini 33.075/35.232、small 52.37/54.722；RTF p50：0.013/0.002/0.003/0.005；全程耗时（10 s t1）：19822.1/4412.4/5636.6/8368.2 ms；w5 全程 25797.6/5960.6/7771.3/12373.2 ms；w2 全程 32455/7359.9/8917.2/13390.4 ms。
- 内存：10 s t1 加载后→峰值 RSS：Zipf 126.9→389.4、tiny 80.9→219.1、mini 85.5→225.3、small 98.3→239.7 MiB；行级 RSS 斜率（GC 后仍 1071.6–1399.6 KiB/行，w2 1438–1596 KiB/行）表明 native 侧增长 GC 不可回收，必须依赖有界 worker 轮换（候选如实披露）。
- 轮换：`rotation-summary.json` 16 轮（2 候选 × 8 轮，每 worker 30 行 / 32 次推理），`uniqueWorkerPids=16`、`allComplete=true`、`coordinatorRssGrowthMiB=2.55`；每轮进程退出后 PID 消失。
- 硬超时：开发方 `timeout-guard`（TTL 1.0，w10 zipf）：`exitCode=null`、`SIGTERM`、`killedByTimeout=true`、`pidGone=true`、`rowsScored=3/126`、`coverageComplete=false`、`complete=false`、`partialOutputDiscarded=true`、`outputErrors=["missing-rows:123"]`。**验收者独立复现**（同一候选 `run-compare.mjs`、本地 runtime、TTL=1、Node v22.23.4、输出到独立目录）：结果完全一致（elapsed 1341 ms、parentRssGrowth 0.37 MiB、workerPid 43756、输出目录仅 `compare-summary.json` 与 `job-*.json`，无 scores 文件）；运行后 `tasklist /FI "PID eq 43756"` 无匹配任务。
- 残留进程：检查本机 `node.exe` 进程列表（PowerShell `Win32_Process`）：均为宿主/WorkBuddy 插件/其他会话进程（如 `llbot`、`WorkBuddy`、`jianying-mcp`、另一个无关会话的 stress 脚本），**无任何 `run-compare`/worker/h05-r5 进程残留**。
- 异常退出：18 次 fresh 运行与 16 轮轮换全部 `exitCode=0`；超时用例 `SIGTERM` 被正确归类且不产出 scores；未观察到崩溃/段错误。单测 #14 覆盖 fake worker 超时/额外输出/预算异常路径。

## 9. 弱配乐、短片段、风声阈值披露核验

- 弱配乐：报告 §5.1 与独立复算逐格一致：w10/w5 全部 0/20；w2 仅 Zipf −12 dB 1/4（总 1/20）；相对全部 55 条 test music 负例最大值各模型全 dB 均 0/4；报告明确"排序比较不是检测结果""低分不得判无音乐""不能外推提高 dB 可检出"。**如实披露，无误导表述。**
- 短片段：报告完整给出 2 s 全表与资源，明确 2–5 s 仅用于时间定位、不单独作为环境音判决；并如实标注 CED-Small w2 rain 无阈值、mixed-rain-speech w2 为结构性 0/4。**如实披露。**
- 风声阈值未形成：12/12 配置 wind 阈值 `null`；报告 §5.2/§7 明确"wind 是否能获得真实可校准阈值"为真实盲测重点。Zipf rain 三窗口 `null`、CED-Small w2 rain `null` 亦在表中如实呈现。**如实披露。**
- 真实素材 0、CED-Base BLOCKED、不产生 `verified-acoustic`、不合并/不部署/不放行 T05：报告 §9 明确。**如实披露。**

## 10. 观察项（非阻断）、未完成项与建议

非阻断观察项（建议后续修订，不影响本轮框架验收）：
1. **票据接线缺口**：`ticket-binding.mjs` 未接入 `run-compare`/`build-aggregate` 真实运行路径（已披露为 research-only）；真实接入前必须端到端接线，并以真实 worker 产物做伪造/重放/跨样本复用负例。
2. **百分位定义差异**：`evaluate-blind.mjs` 的 `pct()` 用 `floor(p*n)` 索引，h05-r3 `percentile()` 用 `ceil(p*n)-1`；`pct()` 仅用于 `scoreDist` 与 `musicScoreMedian` 描述统计（不参与阈值/AP/混淆矩阵），本次独立复算已按候选定义对齐（中位数一致）；建议统一或显式标注。
3. **summary schema 小不一致**：`compare-summary.v2` 在成功运行时不写顶层聚合 `complete`，仅在失败（如 timeout-guard）写 `"complete": false`；逐 run 的 `complete` 字段完整。建议补顶层 `allComplete` 字段。
4. **协调器 RSS 增长为快照差**：`parentRssGrowthMiB` 出现 0.37–2.55 以及负值（噪声），不宜作为泄漏判据；行级 RSS 斜率 + GC 后斜率才是主依据（候选已如此解读）。
5. **Zipf t4 分数非确定性**：527 类原始分最大差 0.01259、group 分 0.00196，但阈值/AP/混淆矩阵决定一致；正式盲测应固定线程数并记录运行时版本。
6. **真实崩溃注入未做**：仅有超时与单测 fake-worker 异常路径；建议正式盲测前补 SIGKILL/段错误/磁盘写满等真实异常注入。
7. **未完成复核项**：无阻断性未完成项；真实崩溃注入（项 6）、票据真实 worker 接线（项 1）为后续接入前待办。
8. **小样本支持数**：water/other test 支持仅 6，wind/rain 无阈值；结论表述应始终带 n。

建议：
- 主控可将本轮记为"R4-VH05-R5-R2 独立验收通过（框架/证据），进入获准正式 Windows 盲测准备"；正式盲测须在所有者授权真实素材与许可确认后进行，并在真实数据上重新评估候选集，不预设 CED-Mini 胜出，保留 Zipformer-small 作 A0 对照。
- T05/T07 与生产接入维持 BLOCKED；`ticket-binding` 接线、真实接入评审、常驻安全与"无音乐证据"语义仍须另行验收。

## 11. 证据索引（脱敏）

- 本报告：`docs/testing/R4_VH05_R5_R2_INDEPENDENT_ACCEPTANCE_20261231.md`
- 证据目录：`docs/testing/evidence/r4-vh05-r5-r2-acceptance-20261231/`（提交 `3a865a6`，基于 `73d4b79`；SHA-256 清单见目录内 `SHA256SUMS.txt`）
  - `independent-recompute-reviewer.py`（验收者自写独立复算脚本，路径已脱敏为环境变量 `H05_WORK` / `H05_OLD_WORK` / `H05_CAND_WORKTREE`）
  - `independent-recompute-reviewer.json`（复算全量结果：manifest/truth/strict/fileHashes/threads/oldVsFresh/evaluations）
  - `independent-recompute-reviewer.log`（复算运行日志）
  - `RAW_EVIDENCE_INDEX.md`（原始证据清单：38 条逻辑路径 + 大小 + SHA-256）
  - `candidate-tests-independent.tap.txt`（18/18 TAP）
  - `timeout-independent-repro-summary.json`、`timeout-independent-repro-stdout.log`（验收者独立硬超时复现）
  - `FIXED_SHAS.md`（固定对象 commit/tree、候选文件原始 SHA-256、fixture、模型/标签、清单/真值 SHA）
- 远端：分支 `acceptance/r4-vh05-r5-r2-evidence-20261231`（从 `main` `bfa9eeb` 创建）；未推送候选改动、未合并、未部署。
