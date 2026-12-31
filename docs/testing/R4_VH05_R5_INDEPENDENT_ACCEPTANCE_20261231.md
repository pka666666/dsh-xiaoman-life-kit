# R4-VH05-R5 独立验收报告：成熟模型（CED）合成对照选择

- 任务编号：R4-VH05-R5（独立验收；不重新开发声学识别功能）
- 验收日期：2026-12-31
- 固定验收对象
  - R5 实验候选：`c5dca84568abdb9769c97b014649ad11c6b4574e`（tree `6380d789ada29266c35a863dd957e45537e73c35`，远端分支 `codex/r4-h05-r5-acoustic-selection-20261231`）
  - 父基线 PR #48：`026778db0df216d6fd82ca0ab00188a61c7b2703`（tree `bd5c470c2af17ae7fe0c8071c0df6a84a1040d20`，PR open、未合并）
  - 候选报告：`docs/testing/R4_H05_R5_MATURE_ACOUSTIC_SELECTION_20261231.md`（raw sha256 `f27a8f967e51349041e60a50c4aaadc8bc508472359b05d9b65501d5f84af4a9`）
  - 候选自带聚合数据：`docs/testing/evidence/r4-h05-r5-acoustic-compare-20261231/synthetic-control-aggregate.json`（raw sha256 `a0f43b8a9cdaf1a36170622d81a5a7020d365b8a74b5d64fe9182d6ccd2c7068`）
- 规范基线：`origin/main` = `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51`；`management/status`（验收当日抓取）= `8945f2c96f2e13d4099efeaef8a4fa8d893bf2d9`（`PROJECT_PROGRESS.md` 第 177/190/192/200 行）
- 独立验收分支：`codex/r4-vh05-r5-acceptance-20261231`（从 `origin/main` 创建，仅新增 `docs/testing/` 下本报告与脱敏证据）
- 脱敏证据提交：`3ad743ac64847cb4aea21807a6e52c0848f621aa`

> 声明：本报告仅新增文档与脱敏证据，未修改生产代码、脚本或 `management/status`；未合并、未部署、未放行 T05/T07；未上传任何原始或合成音频。所有数值均来自合成对照素材，**不等同真实素材结果**；本文任何内容都不构成“无音乐证据可靠”“长期常驻安全”或真实环境识别能力的结论。

## 0. 结论

**R4-VH05-R5 实验候选 `c5dca84` 本轮独立验收不通过（需修订后复验）；暂不具备进入下一轮真实盲测的条件。**

- **通过的部分**：8 个新增文件范围干净、未改生产接入与锁定设计；原 11 项测试独立 11/11 通过；模型固定版本、SHA-256、官方 tar 校验、许可记录与运行时锁均可复核；527 类全分数输出完整且分组映射正确；使用本地完整分数独立复算与候选聚合 JSON 在 12 个评估配置中 10 个逐字段精确一致（余 2 处为 3 位小数舍入差）；端到端子集与开发者本地分数逐窗口 `diff=0`；32 次 worker 轮换、硬超时、进程回收、篡改资产 fail-closed 均验证；提交的 blind 清单仅含 4 个允许字段，聚合 JSON 脱敏无路径信息。
- **不通过的核心原因（阻断项）**：
  1. **F1 报告与其自有证据及独立复算矛盾**：报告 §5.3 的 10 s 表把 `water AP(test)` 对 Zipformer / CED-Mini / CED-Small 标为 `—*`，而候选提交的聚合 JSON 与独立复算均为 `1.000 / 0.130 / 0.677`（仅 CED-Tiny `0.397` 对上）。据此 §6“同输入下各项排序指标全面优于 Zipformer”不成立（water 10 s：Zipformer 1.000 vs Mini 0.130；music 10 s：Mini 0.682 < Zipformer 0.685）。
  2. **F2 评估器阈值与质量行口径静默偏离 #48**：`evaluate-blind.mjs` 的 `fitThreshold` 不读 `quality`（把 quality.ok=false 行当普通样本），且同 tp 时取**最高**阈值；与 #48 已验收规则（仅 quality.ok 行、precision≥0.90、最大 recall 同 recall 取**最低**阈值）相比，多个阈值与 test P/R 变化（CED-Tiny rain recall 0.676→1.0、CED-Small rain 0.618→0.559 等），AP 也小幅变化；报告未披露口径差异，仍以 precision≥0.90 口径表述。
  3. **F3 “已验证与 PR #45 衔接”的票据绑定声明不成立**：真实 PR #45（`f1362d746851f9726c258e7598504b3d868f2cfb`）的 `beginEvidence` seal 要求 `evidence.acoustic.observedAt` 且 evidence 为 `{visual:{subjects}, acoustic:{7 字段}}` 包装形状；候选 `ticket-binding.mjs` 直接传扁平 7 字段对象，被真实 seal 拒绝（`seal-rejected-by-observation-source`）。该缺陷当前方向为 fail-closed（不会错误提升为可信观察），但“已验证衔接”的结论不成立，单测只使用了 `seal:()=>true` 桩。
- **需修订项（非阻断但应在复验前完成）**：F4 评估器输入对账与元数据/RTF 缺陷；F5 清单键白名单、sha256 校验、参数校验与空清单处理；F6/F7 弱背景音乐、混合场景口径与解读；F8 报告次要数值误差；F9 许可记录仅随实验记录、不另作法律结论。

## 1. 验收依据与重复验收核查

- 已阅读：PR #48 基线 `AGENTS.md`；`origin/main` 的 `docs/current/management/开发须知.md`；`management/status` 的 `docs/current/management/PROJECT_PROGRESS.md`（第 177 行 R4-H05-R5 任务卡：注明“独立复算与报告指标矛盾 / 原始分数本地待核”；第 190 行 R4-VH05-R5 验收卡；第 192 行 R6-WIN 要求“R5 独立验收通过或缺陷修复后冻结版本”才开展真实盲测；第 200 行四项验收未见正式远端交付）；main 的 `docs/current/design/小满-02-整体任务与验收.md`（T05、S03–S04、阈值探索性、低分不得判无音乐等）。
- **重复验收核查**：PR #48 验收时仅有 3 条评论：8225595169（#48 实施交付）、8243629256（R4-V05-R4-R2 独立验收报告）、8245559031（R4-H05-R4-P 研究交付），**无 R4-VH05-R5 验收记录**；远端不存在 VH05-R5 验收分支；候选分支 `codex/r4-h05-r5-acoustic-selection-20261231` 头即 `c5dca84` 且无关联 PR、未合并；主树无本任务验收文档。确认**不存在重复验收**。

## 2. 逐项验收结果

| # | 验收项 | 结论 | 要点 |
|---|---|---|---|
| 1 | 候选新增 8 文件范围；未改生产接入与锁定设计 | **通过** | 相对基线恰好新增 8 文件（3203 行），无任何既有文件被修改；`git diff --quiet baseline candidate -- scripts/h05-r3 overlay dashboard` 退出 0 |
| 2 | 独立复跑原 11 项测试并构造新增负例 | **部分通过** | 11/11 独立通过（TAP，exit 0）；新增负例暴露 F4/F5 的输入校验缺口 |
| 3 | 模型固定版本、来源、资产哈希、输入输出适配及类别映射 | **通过** | 4 模型全 SHA/大小/tar 官方校验和一致；标签 4 模型共用；`ced` 配置键经真实运行时类型与端到端运行验证；527 类全分数与分组映射逐窗核对一致 |
| 4 | 用本地完整分数独立复算指标（water 映射、弱背景音乐、阈值口径、缺失数据） | **不通过（报告侧）** | 复算与聚合 JSON 一致；但报告 §5.3/§6 与自有证据矛盾（F1），阈值与质量行口径偏离 #48 且未披露（F2），弱音乐/混合场景解读超出数据（F6/F7）；另有缺失数据静默评估（F4） |
| 5 | 实验真值与推理端有效隔离 | **通过（程序性隔离，非 OS 沙箱）** | 提交清单仅 `blindId/file/sha256/durationMs` 4 键、126 行 0 泄漏；126 个 WAV SHA-256 与清单一致；worker 仅回显 blindId 与分数；端到端由纯清单重建与本地结果 diff=0；残余风险见 F5（worker 不校验音频 sha256、清单黑名单不完整） |
| 6 | 32 次 worker 轮换、硬超时、资源释放、异常输入 | **通过（附加固建议）** | 轮换/超时/回收/篡改资产/缺文件/错误运行时均已实测；空清单与非法参数接受问题见 F5 |
| 7 | 虚假票据、无效绑定、未知结果是否会被错误提升为可信观察 | **不通过（声明层面）** | 对真实 #45 seal，候选票据失败关闭（不会误升）；但“已验证衔接”不成立（F3）；在宽松 seal 下适配层可接受调用方伪造的 workerResult；评估器不产生任何 observation 布尔结论，未知分数在混淆矩阵中显式计为 unknown，未发现可被错误提升为“无音乐”的路径（真实 #45 端口未接入，端口上会拒绝 unknown 结果） |
| 8 | 推荐 CED-Mini 进入真实盲测的依据是否成立 | **不成立（按当前报告）** | 报告所引依据含错误与遗漏（F1/F2/F6）；修订后会前方向有部分合成数据支持（速度、内存、wind/rain/speech AP），详见 §8 |
| 9 | 缺失原始完整分数的处理 | **已按要求处理** | 取得了开发者本地完整分数（126 行 × 527 类，12 配置 + 轮换 16 文件）；未取得/未核验真实音频分数（无真实素材）；不存在凭汇总值伪造复算结论 |

## 3. 范围、测试与模型资产（任务 1–3）

### 3.1 变更范围（任务 1）

候选 `c5dca84` 相对基线 `026778db` 恰好新增 8 个文件、3203 行，无既有文件修改：

| 文件 | 用途 |
|---|---|
| `docs/testing/R4_H05_R5_MATURE_ACOUSTIC_SELECTION_20261231.md` | 候选报告 |
| `docs/testing/evidence/r4-h05-r5-acoustic-compare-20261231/synthetic-control-aggregate.json` | 候选提交聚合数据（49,824 B） |
| `scripts/h05-r5/README.md` | 实验工具说明 |
| `scripts/h05-r5/model-descriptors.mjs` | 4 模型版本/哈希/许可/来源描述 |
| `scripts/h05-r5/run-compare.mjs` | 批量对比与轮换/超时运行器 |
| `scripts/h05-r5/evaluate-blind.mjs` | 盲测读取、评估与阈值 |
| `scripts/h05-r5/ticket-binding.mjs` | #45 票据绑定辅助模块 |
| `test/h05-r5-isolated-adapters.test.mjs` | 11 项单测 |

`scripts/h05-r3`、`overlay`、`dashboard` 与候选对比基线零差异；生产接入与锁定设计未被触碰。

### 3.2 原 11 项测试与新增负例（任务 2）

- 独立复跑 `test/h05-r5-isolated-adapters.test.mjs`：**11/11 pass，exit 0**（TAP 全文见证据 `candidate-tests-independent.tap.txt`）。覆盖：descriptor 全 SHA 与共享标签索引；模型的隔离调用/只加载被请求模型；标签哈希校验；manifest 保留键拒绝；排序/指标计算；阈值边界；weak/mixed 汇总；ticket 绑定（桩）；未知结果拒绝等。
- 新增负例与探针（全部见 `negative-probes.json`，脚本 `probe-negative.sanitized.mjs`）：清单泄漏键、参数非法值、截断/重复分数文件、空清单、RTF 硬编码、#48 阈值语义差、真实 PR #45 seal 集成、伪造 workerResult 等。这些探针触发了 F3、F4、F5。

### 3.3 模型固定版本、来源、哈希与许可记录（任务 3）

| 候选 | 模型 SHA-256（独立计算 = pin） | 模型大小 | 官方 tar SHA-256 | tar 大小 |
|---|---|---:|---|---:|
| zipformer-small-int8 | `69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c` | 27,038,066 B | 模型来自 HF 固定 revision `c24f9d0fdf7d0b8c0c4f9733aa0cac51fda10c95`（#48 既有 pin） | — |
| ced-tiny-int8 | `73aa22e783115f6a4ae169b36089907e07d0fd44795595eddea9c1bfc74cc945` | 6,133,417 B | `84baf315b57d61aa69480c4fee878dab54cbc7be3e877db334e65d8b087e23c3` | 28,531,989 B |
| ced-mini-int8 | `ff29f39f9fbe637f72535160e9d006d61d872fdab0fce838672265b9b38cf946` | 10,451,715 B | `bec8bfa0af2c20ec3a9e7c6dd6c92d0fb6e96d6b25370ebe7a48e7283a60a02c` | 47,658,399 B |
| ced-small-int8 | `ccb9f661014c047e5878a140eda1d816b5579a9ac32a196f062240872e32f489` | 22,626,947 B | `a3c9ef3e7f8dcf2720b148bb3c32a882a896a4abb00450a6c091772c54d11ef5` | 101,186,923 B |
| ced-base-int8（阻断候选，不加载） | descriptor `modelSha256: null`；模型文件不存在 | — | 官方 `8d961778eff7ac71bde8ef99a27c979ec86d16bc226b20c138f583a2b66735ff`（387,378,435 B）；本地仅部分 36,485,143 B | — |

- 共享标签文件 `labels.txt` SHA-256 `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429`（14,675 B），4 模型共用且与 pin 一致；`labels`/`audio_set` 对照校验在记录中。
- 独立抓取官方 release `audio-tagging-models` 的 `checksum.txt`：tiny/mini/small tar 的名称、大小与 SHA-256 **逐项一致**；zipf 模型 SHA 与 #48 既定 pin 一致；base 官方 tar 哈希记录在案、本地不完整且不可解析，`resolveCandidate` 拒绝。证据：`model-asset-verification.json`。
- 运行时：候选与基线均使用 `sherpa-onnx-node@1.13.8` + `sherpa-onnx-win-x64@1.13.8`，lock `integrity` 与 #48 常量一致；独立核对 `types.js` 的 `AudioTaggingModelConfig` 含 `@property {string} [ced]`；`buildModelConfig` 对 CED 生成 `{model:{ced:file}, numThreads, debug:false}` 并被真实端到端运行验证（仅加载被请求模型）。
- 许可：descriptor 记录 zipformer 为 `Apache-2.0`（模型卡与 LICENSE 随包，#48 已核）；CED 系（tiny/mini/small/base）为 `Upstream CED weights (mispeech) Apache-2.0; sherpa conversion card carries no license field`，并在 `licenseOpen` 标注待确认项 `confirm converted-weight license for redistribution`；候选报告另记录 AudioSet 标签本体 CC BY-SA 4.0 署名待所有者办理。本验收按要求仅随实验记录上述状态，未开展脱离技术需求的额外许可调查；**进入真实盲测/发行前需由所有者确认转换权重再分发授权与标签署名**。

### 3.4 输入输出适配与类别映射（任务 3）

- 输入：worker 按 `windowSeconds`（10/5/2）将 WAV 重采样到 16 kHz 并切窗；每窗返回 527 个原始 AudioSet 类别分数；`returnedEventCount=527`、`completeClassScores=true`。全部 12 个主评估分数文件 126 行均满足每窗 527 有限值∈[0,1]、`groups.scores[g] == round(max(full 组内标签),8)` 无一例外。
- 类别映射：6 个目标组为 `wind / rain / water / speech / music / other`；真值 `expectedLabels` 仅出现 `wind / rain / stream / music / other / speech` 六种取值，其中水类写作 `stream`，候选评估器以别名 `stream→water` 计入 water 组；`unknown_noise-synthetic`（10 条）的 `expectedLabels` 为空、`digital-silence`/`clipped-low-quality`/`very-low-level-quality` 亦为空，它们不进入任何组正例，仅作为 6 组候选负例或校准误报池（无独立 unknown 组）。独立核对：如果不用别名，4 个候选的 water AP 全部为 `null`；启用别名（提交代码与聚合 JSON 一致）后 water AP w10 为 `1.000 / 0.3965 / 0.1298 / 0.6772`。分组映射本身正确。

## 4. 独立复算（任务 4）

- **数据来源**：开发者本地完整分数（未提交；合成对照 126 条，cal 39 / test 87）与本地真值文件（LOCAL-ONLY），在开发者本地生成。独立 e2e 用同一候选代码与同批资产重跑 8 行子集（mini、tiny，各 9 窗），逐窗 `full` 与 `groups` 与本地分数 **diff 0**，证明该批分数与 `c5dca84` 代码及相同资产一致。无真实音频分数被使用。
- **方法**：独立编写 Python 复算脚本（不 import 候选评估器；`independent-recompute.sanitized.py`），逐行读取 12 个主评估分数文件并重算；另按 #48 已验收规则重算对照口径（`pr48-semantics-delta-w10.json`）。
- **分数文件校验**（`score-file-validation-summary.json`）：12 个 w10/w5/w2 文件 ×126 行；唯一 blindId=126=真值键数；w10 143 窗/行（0 skipped）、w5 400 窗/行（0 skipped）、w2 1000 窗/行（每候选 13 行因预算耗尽无窗口→unknown）；全部 `groups.scores` 符合定义。
- **与候选聚合 JSON 对比**：AP(cal)/AP(test)、threshold、TP/FP/FN/TN/unknown、precision/recall、弱音乐、混合场景统计在 12 个评估配置中 **10 个逐字段精确一致**；仅两处以 `toFixed(3)` 舍入的 0.3125 单元格不同（JS→0.313，Python 银行家舍入→0.312）：`ced-mini-int8-t1-w5` 与 `zipformer-small-int8-t1-w2` 的 `music.test.recall`。**未发现复算层面的数据或计算矛盾**。

### 4.1 10 s 窗口指标（测试集 87 条；阈值按候选自身规则在校准集拟合）

| 组 | 指标 | zipformer-small | ced-tiny | ced-mini | ced-small |
|---|---|---:|---:|---:|---:|
| wind | AP(test) / threshold / P / R | 0.2642 / null | 0.5567 / null | 0.5380 / null | 0.5362 / null |
| rain | AP(test) / threshold / P / R | 0.5731 / null | 0.9935 / 0.001209 / 1.0 / 0.676 | 0.8857 / 0.000752 / 0.789 / 0.882 | 0.8531 / 0.000461 / 0.826 / 0.559 |
| water | AP(test) | **1.0000** | 0.3965 | **0.1298** | **0.6772** |
| speech | AP(test) / threshold / P / R | 1.0 / 0.9159 / 1.0 / 0.80 | 1.0 / 0.5318 / 1.0 / 0.90 | 1.0 / 0.4438 / 1.0 / 0.90 | 1.0 / 0.4497 / 1.0 / 1.0 |
| music | AP(test) / threshold / P / R | 0.6847 / 0.8000 / 1.0 / 0.219 | 0.7098 / 0.4175 / 1.0 / 0.375 | 0.6823 / 0.5421 / 1.0 / 0.344 | 0.6386 / 0.6867 / 1.0 / 0.250 |
| other | AP(test) | 0.6829 | 1.0 | 1.0 | 1.0 |

（4 个候选的 wind 校准阈值全为 `null`：按 precision≥0.90 无可行阈值；表中用 6 位小数展示阈值精度以便与证据 JSON 对照。）

水类 AP 全窗口：w10 `1.000 / 0.3965 / 0.1298 / 0.6772`；w5 `0.9762 / 0.3439 / 0.1901 / 0.5883`；w2 `0.8681 / 0.5608 / 0.3714 / 0.8433`（顺序 zipf/tiny/mini/small）。全部 12 配置 × 7 组指标在证据 `independent-metrics-all-windows.csv` 与 `RECOMPUTE_SUMMARY.md`。

### 4.2 报告 §5.3 与自有证据的矛盾（F1）

- 报告 §5.3 的 10 s 表 `water AP(test)` 对 zipf/mini/small 写 `—*`，脚注称“10 s 初版遗漏 stream→water 真值别名，已在代码修正；5 s 值：0.976 / 0.344 / 0.190 / 0.588”。但：候选提交的聚合 JSON 中 w10 三项均有值 `1.0 / 0.129797 / 0.677183`，独立复算确认；且其余 5 组 w10 数值与修复后代码完全一致，因此该行不能解释为“整行取自未修版运行”。结果是从报告表面看只有 CED-Tiny 有 water 值，掩盖了 Zipformer water AP=1.0 明显高于 Mini 的事实。
- 随之 §6“同输入下各项排序指标全面优于 Zipformer（Zipformer 6 组 AP 0.705/…/0.573）”不成立：10 s water 1.000 vs 0.130；10 s music Mini 0.6823 < Zipf 0.6847；5 s music Mini 0.6924 < Zipf 0.7037；5 s other Tiny 0.873 < Zipf 0.911。
- 影响：这是报告面对决策者的核心结论页，属于**阻断级报告缺陷**，须按修复后代码与聚合 JSON 重写表格与结论（或明确保留并解释未修版数字，但仍不能用其得出“全面优于”）。

### 4.3 阈值规则与质量行偏离 #48（F2）

- #48 已验收 `calibrateThreshold`：校准样本只取 `quality.ok` 行；precision≥0.90；规则为最大 recall，同 recall 取**最低**阈值。R5 `fitThreshold`：不读 quality（8 个 quality.ok=false 行中 2 个在校准集被计入）；同 tp 时取**最高**阈值。
- `evaluate-blind.mjs` 全程不读 `quality`：6 个 quality.ok=false 的 test 行（digital-silence ×3、clipped-low-quality、very-low-level-quality、duration-coverage 0.5 s）在 #48 口径下被剔除、在 R5 中被当作普通负例（计入 TN/FP 与 AP 负例）。test TN 因此多 6 个（如 mini rain TN 45 vs 39）。
- 对齐 #48 规则后的关键差异（w10）：

| 候选 | 组 | 候选阈值 → test P/R | #48 规则阈值 → test P/R |
|---|---|---|---|
| zipformer-small | music | 0.80002528 → 1.0 / 0.219 | 0.35380375 → 0.90 / 0.281 |
| ced-tiny | rain | 0.00120914 → 1.0 / 0.676 | 0.00054353 → 0.919 / 1.0 |
| ced-mini | rain | 0.00075158 → 0.789 / 0.882 | 0.00070938 → 0.789 / 0.882 |
| ced-small | rain | 0.00046051 → 0.826 / 0.559 | 0.00043780 → 0.840 / 0.618 |

- AP(test) 同步变化（如 zipf wind 0.2642→0.2458、zipf rain 0.5731→0.5978、zipf music 0.6847→0.7358、mini music 0.6823→0.7166）。口径差异改变了哪些候选在哪些组“达标”（如 Tiny rain 在 #48 规则下 recall=1.0 且 P=0.919，Small rain 则更低）。报告/README 未说明对 #48 评估器的规则改写，属于**重要（高）**发现：应恢复 #48 语义（推荐）或在 README/报告中明确版本化新规则及其理由并同步重算所有表格。

### 4.4 弱背景音乐（F6）

候选统计与复算一致：`cleanBackgroundMax` = 仅 12 条 test 中 `wind-synthetic`/`rain-synthetic` 行的最大 music 分（mini 该值 0.0248）；`aboveCleanBackgroundMax` 以该 12 行最大值为比较基线。

| 参数 | 行数 | ced-mini music 分 min/median/max | 高于干净背景最大（4 候选） | 高于全部 55 条 music 负例最大（4 候选） | 按校准阈值检出（4 候选） |
|---|---:|---|---|---|---|
| -12 dB | 4 | 0.1148 / 0.150 / 0.1543 | 4/4 全部 | **0/4 全部** | **0/4 全部** |
| -18 dB | 4 | 0.0226 / 0.029 / 0.0613 | zipf 4/4；tiny 3/4；mini 3/4；small 4/4 | 0/4 全部 | 0/4 全部 |
| -24 dB | 4 | 0.0166 / 0.019 / 0.0224 | zipf 2/4；其余 0/4 | 0/4 全部 | 0/4 全部 |
| -30 dB | 4 | 0.0170 / 0.019 / 0.0199 | zipf 1/4；其余 0/4 | 0/4 全部 | 0/4 全部 |
| -36 dB | 4 | 0.0167 / 0.018 / 0.0206 | zipf 1/4；其余 0/4 | 0/4 全部 | 0/4 全部 |

- 报告数字本身可复现，但解读有误导：`aboveCleanBackgroundMax` 只是相对 12 条风/雨合成的窄比较器排序；“−12 dB 4/4”**不是检出**。按校准阈值，20 条弱音乐**全部 0/20 漏检**（与 #48 “弱音乐 20/20 漏检”一致）；按全量 55 条 music 负例最大值，弱音乐也从未“高于所有负例”。报告第 104 行只写“−24 dB 及以下 0/4”易被读成更高 dB 可检出；第 103 行以该指标称 CED-Small “−18 dB 弱音乐排序更好”证据薄弱。**不得据此认定系统能可靠检测弱背景音乐，也不得把低分当作无音乐证据。**

### 4.5 混合场景（F7）

- `mixed-rain-speech`：zipf 0/4、tiny 3/4、mini 3/4、small 4/4（复算一致）。
- `mixed-wind-rain`、`mixed-wind-music`：全部候选 0/4，但这是**构造性恒 0**：4 候选 `wind.thresholdCal` 全为 `null`，而 `bothDetected` 要求每个期望组均有非 null 阈值。报告把这两个场景当作“多标签共存共同短板”的证据不成立（只有 rain+speech 有信息量）。

### 4.6 缺失数据与输入校验（F4）

- `evaluate-blind.mjs` 不以 manifest/truth 行数对账：把 126 行分数文件截断到 100 行后仍静默完成评估（cal 33/test 67，rain P .714 / R .909），无告警；重复 blindId 行被重复计数（test 88 行）。结合 worker 崩溃时 stdout 可能出现半行/部分行（缺 wav 探针留下 1 行分数文件，worker exit 2、coordinator exit 1——此路径安全），若操作者误评部分文件会得到貌似正常但错误的指标。
- 分数行元数据（`candidate/threads/windowSeconds`）未与文件命名/评估 tag 交叉校验；部分窗口覆盖（skipped windows 或 w2 预算截断 13 行）无 coverage 标志，部分窗口覆盖的行仍照常计分；quality.ok 被忽略（见 4.3）。
- `rtfP50` 硬编码直方图分箱 `/10000`：对 w10 正确，对 w5/w2 会分别低估 2×/5×（w5 0.00155 真值约 0.0031；w2 0.00065 真值约 0.0032）。聚合 JSON 已不含 rtf 字段、报告未引用 w5/w2 RTF，故未影响已发布数字，但属评估器缺陷。

### 4.7 报告次要事实误差（F8）

- §5.2 称 CED-tiny “全程耗时 ≈3 s”；开发者本地 `main-w10-extra.log` 记录 `tiny 4831.9 ms`（≈4.8 s），其自身聚合中位/首行 3.17–3.22 s 可能为部分统计口径，应改为可复核表述。
- CED-small RSS“100→242”；其聚合 JSON `last.rssEnd` 为 241.0 MiB（四舍五入），应写 241。
- 报告 w10 表称 9/9 次运行；实际 w10 共 10 次运行（main-w10.log 9 次 + extra tiny 1 次）。这些不影响结论方向，但报告应勘误。
- 环境说明：独立复跑环境 Node 为 v22.23.2（候选聚合 host 记录为 v22.23.4，与开发者本地日志一致）；同分复现说明补丁版本差异不影响本合成数据结论，报告可注明。

## 5. 真值隔离（任务 5）

- 提交的盲测清单（复算用 126 行）字段只有 `blindId/file/sha256/durationMs` 四键；无反序列化 `expectedLabels` / `scenario` / `split` / 参数（`musicToBackgroundDb` 等）；盲测文件名为 `<随机 blindId>.wav`；126 个文件 SHA-256 与清单 100% 一致。
- 推理端 worker 只接收清单行（过滤后仅 `blindId/file/sha256/durationMs`），只返回 `blindId` 与分数；不读取、不接收真值文件（真值单独 LOCAL-ONLY）。独立端到端：从纯清单重建的 8 行子集重跑，与开发者本地分数逐窗 full/groups diff=0，说明该结果可由不含真值的输入复现。
- 残余风险（非本次泄漏，但应固化）：同一文件系统上的**程序性隔离**而非 OS 级沙箱；worker 不校验 `row.sha256` 与实际 WAV（仅校验 labels 文件哈希）；清单黑名单只拒 3 个键名，对 `split`/`musicToBackgroundDb`/`db`/`label` 等非允许键不拒绝（但 worker 不读取这些键）。建议改为允许键白名单 + sha256 格式校验 + worker 端音频哈希核验。

## 6. 轮换、超时、资源与异常输入（任务 6）

- **32 次 worker 轮换**：复核开发者本地 rotation 16 个文件，全部 `calls=32`、`scoredWin=32`、与 main 结果 diff=0；rssEnd mini 190.0–191.8 MiB、zipf 347.9–348.9 MiB、coordinator +2.33 MiB；与报告声明一致。独立新跑 2 轮（36 行子集，对 `ced-mini-int8-t1-w10`）：exit 0、`pidGone=true`、worker calls=32、rowsScored=36/36、skippedWin=7、无残留子进程。
- **硬超时**：用 `--worker-ttl-seconds -130` 使 `timer=ttl*1000+120000=-10 s` 立即触发（由于 parseArgs 不校验参数，负值被接受；正 TTL 走同一 `setTimeout` 杀进程路径）：worker `exitCode=null`、`signal=SIGTERM`、`killedByTimeout=true`、`pidGone=true`、`rowsScored=0/8`，coordinator exit 1，父进程 RSS 增长 0.92 MiB。
- **资源释放**：所有正常/异常运行结束后 worker 均退出（pidGone）；coordinator 的 RSS 增量 0.07–2.33 MiB。总耗时独立复现：mini 841.5 ms、tiny 799.9 ms（8 行/9 窗，含冷启动 72.9/71.0 ms）。未发现句柄或子进程泄漏。
- **异常输入**：错误运行时路径 → exit 2、rows 0/8、coordinator exit 1；中途缺 wav → exit 2、rows 1/2、coordinator exit 1（分数文件留 1 行部分输出，见 F4）；篡改模型字节 → SHA mismatch exit 2；篡改 labels → exit 2；缺失字段/文件名非法行 → exit 2；清单带 `expectedLabels` → 加载前 exit 2；**空清单 → exit 0、rows 0**（F5）；清单带 `split`/`db` 字段 → 接受并跑通（exit 0，F5）；`--threads abc/0`、`--manifest` 缺值被接受（F5）。

## 7. 虚假票据、无效绑定与未知结果（任务 7）

- **虚假票据**：单测 B06/B08 在 mock seal 下拒绝错 requestId、错 evidenceId、错模型 pin、保留字段等，逻辑成立；但 `ticket-binding.mjs` 明确为 simulationOnly helper：`requestId` 由返回给调用方的 `producer.requestId` 导出，`workerResult` 全部由调用方提供，`evidenceId` 只哈希 `[token, audioSha256, observedAt]` 而不含分数。探针在宽松 `seal:()=>true` 下用完全伪造的 workerResult 得到 `accepted:true`。结论：**票据适配层不提供对实际推理的绑定证明**（报告已标 simulationOnly，但应进一步明确其不能作为真实证据链组件直接上线）。
- **与真实 #45 的接口**：对真实 `beginEvidence` seal 的探针结果：扁平 7 字段对象 → `seal=false`（候选抛出 `seal-rejected-by-observation-source`）；包装 `{visual:{subjects}, acoustic:{...}}` → `seal=true`；`buildLivePassiveObservation` 同理（扁平返回 `passive-evidence-invalid`，包装返回 `ok:true`）。候选单元测试仅断言“调用 seal 一次 + 返回其布尔值”，没有导入真实 #45 端口；因此报告 §7“#45 精确 7 字段形状 evidence 调用 seal 一次 / 已验证衔接”与真实代码 `f1362d74` 不符（F3）。方向上这是 fail-closed：真实端口下候选票据会被拒绝，**不会**被错误提升为可信观察；但也不能宣称已打通衔接。修复建议：按真实契约包装或由 #45 端把 acoustic 作为子证据接入，并新增直接引用真实模块的契约测试。
- **无效绑定**：模型 pin 比较为调用方提供的字符串比较；`audioSha256` 仅校验 64 hex 长度，从未与真实文件或 worker 计算结果对账；`evidenceId` 不含分数/模型 pin/请求参数，无法防止结果被替换或复用。均应在进入真实链路前收紧。
- **未知结果**：评估层不产出任何“musicPresent/observation”断言，分数缺失在混淆矩阵中显式计为 unknown（正类 null 计 FN）；单元覆盖“true 而无可用分数”、完整度检查与保留字段拒绝，未发现将未知结果提升为“已确认无音乐”的代码路径。真实 #45 端口不产生 trusted 观察（且当前会拒绝候选票据），不存在经由本候选进入可信观察的通道。

## 8. 推荐 CED-Mini 进入真实盲测的依据（任务 8）

**按当前报告：依据不成立。** 报告给出的主要论据中，“同输入下各项排序指标全面优于 Zipformer”被 water 数据直接推翻（F1）；阈值口径改写（F2）改变了 rain/music 的可见召回表现；弱音乐与混合场景表述（F6/F7）超出数据支持。且全部为合成对照，不包含任何真实素材能力验证。

**修订后在合成层面的可成立部分（仅供所有者重新决策，不构成本验收放行）**：CED-Mini 的工程/部分区分度指标确有支持——10 s 速度约 32 ms p50 vs Zipformer 127 ms（约 4×），基线/末态内存更低（worker rssAfterLoad ~85 MiB vs zipf ~220 MiB，rssEnd ~104 vs ~348 MiB），wind AP 0.538 vs 0.264、rain AP 0.886 vs 0.573 且可校准（Zipf wind/rain 均无阈值），speech AP 1.0，music AP 相当（0.682 vs 0.685，阈值下 recall 0.344 vs 0.219）。同时其短板必须如实呈现：water AP 0.130 远低于 Zipformer 1.000（合成程序噪声口径）；music AP 未超过 Zipformer；弱音乐全部阈值漏检；无 wind 阈值；混合 wind 场景无法检出。若修订后复验通过，是否以 CED-Mini 为首选进入真实盲测以及真实盲测所需素材授权，需由所有者在修订数据上重新确认；真实盲测当前仍 BLOCKED。

## 9. 复验前修订清单

1. **报告勘误（F1/F6/F7/F8）**：按修复后代码与聚合 JSON 重填 §5.3 water 行与全部受影响表格，删除/改写“全面优于”；补充全量 music 负例比较与阈值检出计数（0/20）；删除混合 wind 场景的“共同短板”推断；勘误 tiny 耗时、small RSS、运行次数与环境版本说明。
2. **评估器对齐（F2）**：默认恢复 #48 口径（quality.ok 过滤 + 最低阈值 tie-break），或显式版本化并披露新规则且提供两套口径结果；重新生成聚合 JSON 与报告。
3. **输入与对账加固（F4/F5）**：manifest/truth 行数与 blindId 集合对账，缺行/重复/未知 tag 失败；分数行校验 candidate/threads/windowSeconds；记录 coverage（skipped windows/预算截断）；RTF 按实际窗口长度换算；manifest 键白名单（仅盲测字段）、sha256 格式校验、空清单失败；parseArgs 校验 threads/ttl 为正整数；coordinator 成功条件加入 `rowsScored==rowsRequested` 且禁止成功态留下部分文件。
4. **票据绑定（F3）**：按真实 #45 evidence 包装形状对接并加入引用真实模块（`f1362d74`）的集成测试；明确 `ticket-binding.mjs` 仅测试用、不含分数绑定；在真实适配完成前撤回“已验证与 #45 衔接”的表述。
5. 完成上述修订后，由独立验收重新执行范围核查、11 项测试（含新增契约测试）、负例、完整分数复算与报告逐表核对；通过前不冻结版本、不进入真实盲测。

## 10. 证据索引（脱敏，位于 `docs/testing/evidence/r4-vh05-r5-acceptance-20261231/`）

| 文件 | 内容 |
|---|---|
| `RECOMPUTE_SUMMARY.md` | 复算口径摘要、w10 表、弱音乐/混合/阈值差异对照 |
| `independent-recompute.json` | 12 个评估配置的独立复算全量结果（含 `r5` 与 `h48Style`）、聚合差异与标签核对 |
| `independent-metrics-all-windows.csv` | 12 配置 × 7 组 × AP/threshold/P/R/混淆矩阵长表 |
| `independent-recompute.sanitized.py` | 独立复算脚本（路径脱敏） |
| `score-file-validation-summary.json` | 12 个主分数文件逐行校验结果（527 类、组最大值映射、window 计数、sha256） |
| `pr48-semantics-delta-w10.json` | 候选规则 vs #48 规则的阈值/AP/P/R 差异 |
| `candidate-tests-independent.tap.txt` | 独立复跑 11 项单测的 TAP 输出 |
| `negative-probes.json` | 负例/边界探针、真实 PR #45 seal 集成、伪造结果、截断/重复行、RTF、参数与清单泄漏 |
| `probe-negative.sanitized.mjs` | 上述探针脚本（路径脱敏） |
| `independent-runtime-evidence.json` | 端到端子集 diff=0、轮换复核、独立轮换、硬超时、异常输入与 pid/资源结果 |
| `candidate-local-rotation-summary.json` | 开发者本地 16 个 rotation 文件复核摘要（不含路径/音频） |
| `model-asset-verification.json` | 4 模型及 base 的 SHA/大小/tar/官方 checksum 核对、标签、运行时锁与 `ced` 属性验证 |
| `SHA256SUMS.txt` | 上述 12 个文件 SHA-256（已按提交 blob 复核，12/12 一致） |

—— 本报告由独立验收生成，仅用于 R4-VH05-R5 是否通过验收及是否具备进入下一轮真实盲测条件的判断。
