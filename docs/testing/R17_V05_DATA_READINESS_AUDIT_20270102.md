# R17-V05-DATA-READINESS｜声学素材质量独立审查报告

- 任务：R17-V05-DATA-READINESS 声学素材质量审查（64 素材源组 / 227 测试输入）
- 日期：2027-01-02
- 审查方式：对固定提交与本地冻结数据做**只读、可复现**校验；未收集新素材、未运行评分模型、未执行正式盲测、未进行或伪造人工听审。
- 结论：**INSUFFICIENT / 正式盲测 NO-GO**。数据完整性与许可主干通过，但人工真值、样本规模、已知音频缺陷处置、词表与评测接口四类前置条件未满足。本报告不降低 B2 样本量与评估标准。

## 0. 固定参考与指纹

| 参考 | 提交 |
|---|---|
| 最新素材报告（v2 冻结） | `97df2f4fee6f6172238bf0424227223bae11257e` |
| Windows 实测报告（v1/接口探针） | `136382801f670335d798210fc445be0136987138` |
| 原实验计划/任务卡（R4_P） | `dc8236dcc07a5d983556d7629c601521afd68f4b` |
| v1 数据冻结基线 | `dbfd282b531c76f2461cf20a946e9ee14f59c155` |

独立复算 SHA-256（与 `97df2f4` 的 `FREEZE.json` 全部一致；真值仅存本地、未上传）：

| 文件 | SHA-256 |
|---|---|
| FREEZE.json | `85a1f63d796926974ada87c9b2b63731695ad4e605d2942dcae1110b495e8ca7` |
| group-manifest.json | `12d85e6bccd33c77d1a859af2d89beb26e0bcc6f0b96f6918361042edd25f32c` |
| blind-inputs.json | `bc618c3f05b510fc177c0523e485089170dfb2fb35fe3b42a181c542b5a18e4b` |
| license-ledger.json | `a730a515da6d24dfa5fdacd6f3a6c2173b7d9fb39843e8f5b72aa57bd8ee0f56` |
| blind-truth.json（本地） | `ffb4b451fe5519250bf815ea725c3e2fa7d03f5bc3a1a6242101867f2ae0d172` |
| v1 blind-truth.json（本地） | `8b0078977d361df61116b2c3176d4fe922cd64c6fd25bfafe689eeb62988196d`（与 Windows 报告记录一致） |

v1→v2 保留性：101/101 条 v1 输入 ID、音频哈希、split 未变；19/19 个 v1 源组清单未变。**历史冻结证据未被修改，本任务也不回写旧提交。**

机器可读结果：[`evidence/r17-v05-data-readiness-20270102/audit-output.json`](evidence/r17-v05-data-readiness-20270102/audit-output.json)；问题清单：[`issues.csv`](evidence/r17-v05-data-readiness-20270102/issues.csv)。

## 1. 总量核对

| 项 | FREEZE 声明 | 独立复算 | 结果 |
|---|---:|---:|---|
| 源组 | 64（新增 45） | 64 | PASS |
| 派生输入 | 227（新增 126） | 227 | PASS |
| calibration / test | 101 / 126 | 101 / 126 | PASS |
| 许可台账 | 143（v1 21 + v2 122） | 143，覆盖 64 组 | PASS（字段问题见 §3） |
| 真值行 | 227 | 227，ID/split 与输入一致 | PASS（内容状态见 §6） |
| 音频格式/哈希 | 16 kHz 单声道 PCM16 | 227/227 哈希与格式通过，rms/peak 复算一致 | PASS |
| 源文件哈希跨组复用 | 0 | 0 | PASS |
| 跨 split 混音配对/血缘 | 0 | 0 | PASS（文件级） |

构成：真实来源派生 141 条、受控混音 86 条；其中 82 条为带音乐增益档位的混音（-6:10、-12:15、-18:37、-24:10、-30:10），4 条为等增益环境声交叉混音；短插入片段 22 条。另有 5 条合成夹具按冻结说明单独存放，不计入 227。

## 2. 音频质量与重复内容（保留原文件，隔离而非抹除）

1. **满刻度/近满刻度 25 条**：以 `peakDbfs ≥ -0.05 dBFS` 复算恰为 **25** 条，与历史报告“25 条满刻度”口径一致；其中 **18 条**渲染样本达到 int16 极值并存在硬削波样本。历史报告未区分“近满刻度”和“实际削波”，本报告予以拆分。完整匿名 ID 与削波样本数见 `audit-output.json -> qualityIssueIds.fullScale`。
   - 处置建议：**不修改 `97df2f4` 冻结音频与清单**；在下一数据版本中统一响度/真峰值策略（如限定 true peak ≤ -1 dBTP 并保留处理记录），或在评分前以预注册规则将削波条目标记为质量拒绝并单独报告支持数变化。是否重渲染需生成新哈希、新冻结版本，旧分数不得在音频变更后继续作为独立验证结果。
2. **字节级重复簇 1 个（3 个盲 ID）**：`Be79ec2fd39`、`Bf182d3cc94`、`B0fe50eea9f` 音频 SHA-256 完全相同（`27e15575…21e`）。这与 `97df2f4` 素材报告已披露的两条错误混音一致：`Bf182d3cc94`（记录为 4–6 s 音乐短插入）与 `B0fe50eea9f`（记录为 5–10 s 插入）实际渲染结果与背景窗 `Be79ec2fd39` 相同，**音乐 stem 未实际混入**。
   - 处置建议：在任何评分/听审统计中把这两条作为**构造缺陷隔离（quarantine）**，不得按“弱音乐正样本”计数，也不得把它们当作“模型正确判负”的证据；保留原文件、原哈希、原报告。修复只能在 v3 重新混入并生成新 ID/新哈希，旧 ID 的冻结记录与 Windows 报告原样保留。
3. **时长分布**：214 条约 10.0 s；13 条短于 9.5 s（4 条 <2 s、7 条 2–6 s、2 条 6–9.5 s，多为短插入/夹具形态）。固定 runner 按实际 `durationMs` 切窗，可执行；但 B2“10 s 窗”样本量统计应区分完整窗与短插入，不能把短片段按完整 10 s 独立实验计数。ID 清单见 `audit-output.json -> counts.audio.shortClipIds`。

## 3. 许可、来源与派生关系

- 64 个源组均有许可条目；音乐类 11 条全部为 CC0/Public Domain，未发现受限音乐下载。许可分布：CC0 90、CC-BY 3.0 15、CC-BY-SA 4.0 12、CC BY 4.0 7、CC BY-SA 4.0 5、CC BY 4.0 5、Public Domain 8、CC BY-SA 3.0 1。
- v2 新增 122 条具备 `sourceUrl / licenseUrl / licenseEvidence / attributionText / hashScope / retrievedAt / recordingType` 等字段；v1 基线 21 条按冻结原则保留旧 schema。
- 需在**再分发前**补齐的合规项（不影响本地隔离听审，但不得忽略）：
  1. **13 条**要求署名的 v1 CC-BY/CC-BY-SA 条目缺少机器可读 `attributionText`（涉及 G-R06/07/08、G-W01–W04、G-S01/06/07、G-M01）；现有 artist/title/descUrl/license 可回溯，应在新版台账汇总署名文本。
  2. 8 条历史条目缺 `licenseUrl`（保留来源页与许可名，不回写冻结文件）。
  3. `attributionRequired` 全部 143 条为字符串 `"true"/"false"` 而非布尔；许可命名存在 `CC BY`/`CC-BY`、`CC BY-SA`/`CC-BY-SA` 变体。建议 v3 schema 归一化。
  4. CC BY-SA 为 copyleft：派生音频若未来公开分发，需按相同许可与署名要求处理；当前仅本地评测、不上传音频，不触发分发义务，但不能据此推定可公开派生集。
- 派生关系：v2 真值行记录 `lineage / sourceFileSha256 / windowStartMs/EndMs / mixtureSNRDb / musicTimeRangesMs`；文件级血缘闭合，未发现源文件哈希跨组复用或跨 split 配对。

## 4. 校准/测试隔离：文件级通过，来源域存在残留重叠

- 每个源组仅属于一个 split；227 行真值 split 与盲输入一致；所有血缘组与混音配对均在同一 split 内。
- **作者/合集域未完全隔离（MAJOR）**：
  - 2 个来源压缩包同时供给 calibration 与 test 组：`ambient machinery 2.zip`（G-M12/G-M13/G-M14）、`Voiceover Pack.zip`（G-S09/G-S10）。
  - 5 个作者/上传者名同时出现在两个 split（ezwa、Gravity Sound、Nicholas Moreau、Dr. Richard Boulanger/OLPC archive、Kenney）。
  - 提取后的**文件哈希互不相同**，因此不是同一录音窗口泄漏；但同一配音演员、同一机械音效包或同一采集者的演奏/录音风格可能跨校准与测试，构成来源域相关。任务卡要求按来源域/录音会话隔离。需 owner 明确裁决：接受“不同录音条目可同作者/合集”并书面记录，或在正式盲测前按作者/合集重新切分。该校验只使用公开台账字段，明细见 `audit-output.json -> counts.domainOverlap` 与对应 finding。

## 5. 匿名 ID 与公开清单的反向推断面

对 `97df2f4` 公开的 4 个 JSON（FREEZE、blind-inputs、group-manifest、license-ledger）扫描：

| 通道 | 结果 |
|---|---|
| blind-inputs 行字段 | 仅 `blindId/file/split/sha256/rmsDbfs/peakDbfs` 六字段，无类别、血缘、SNR、时间窗 |
| 公开 JSON 中的真值键（classTruth/expectedLabels/review*/adjudication/lineage/SNR/音乐区间等） | 0 命中 |
| group/license 清单中出现盲 ID 连接键 | 0 命中（组级 G-ID 与盲 ID 的映射仅存于本地真值） |
| 音频本体/真值上传 | 未上传；本报告与证据包同样不含音频和逐行真值 |

残留推断面（需在听审组织时控制）：

1. **split 公开**：每条盲输入的 calibration/test 归属在公开清单中。它不直接暴露类别，但听审者若同时接触仓库与听审包，可知道某条是否为校准项。听审执行时应使用去除 split/rms/peak 的独立播放包（已由 `build-listening-packet.mjs` 实现），并要求听审者在听审阶段不查阅仓库报告。
2. **声学元数据可侧写**：peak/rms 与时长公开，25 条近满刻度、13 条短片段、1 个重复哈希簇可被直接筛选；这属于质量缺陷信息，不是类别真值，但会缩小猜测空间。
3. **已公开的 3 个缺陷 ID 与构造说明**：`97df2f4` 报告已点名 `Bf182d3cc94`、`B0fe50eea9f`、`Be79ec2fd39` 并说明为 G-W02+G-MU02 低音量插入。任何能读公开仓库的人都知道这 3 个 ID 的设计构成。影响有限（音频与完整映射未公开、人工标签未完成），但正式听审应：
   - 对听审者屏蔽任务报告与提交历史；
   - 在 v3 数据版本启用新的加盐匿名映射（旧 B-ID→新 ID 映射仅本地保存），尤其在缺陷条目被替换/重渲染后；
   - 不把“公开报告中出现过的 ID”用于最终盲测听审者独立性声明而不披露该事实。
4. Windows 提交 `1363828` 的评分产物以分数结构/哈希为主；评测器输出若按盲 ID 保存模型分数，属于**模型估计**而非人工真值，但在真值未来公开后可被按 ID 连接。建议远端继续只存聚合/哈希，逐 ID 分数与真值均留本地。

结论：**仅凭当前公开清单无法把普通盲 ID 反查到类别真值**（缺少盲 ID↔组/血缘连接键与音频），但 split、声学特征、重复哈希与 3 个已披露缺陷 ID 构成侧信道；听审流程必须按“听审者不接触仓库元数据”组织，v3 建议换盐重编号。

## 6. 真值与人工评审状态

- `reviewA = pending-human-listener-1`：227/227；`reviewB = not-assigned-second-listener`：227/227；`adjudication = pending-two-listener-review`：227/227。
- 全表 **0 个 `absent` 单元格**；所有类别取值合法（present/uncertain），但均为构造真值或待审状态，**没有任何经双人听审+仲裁确认的标签**。
- 82 条带音乐增益的受控混音其音乐 `present` 来自构造记录（stem/混音参数），不是人耳确认；按任务卡，构造存在性在仲裁中不被“没听到”推翻，但可闻度与渲染缺陷必须分别记录。
- **词表分歧（BLOCKER，需 owner 裁决）**：冻结真值六键为 `wind/rain/water/speech/music/other`，其中 **21 条机械来源血缘行全部记在 `other`，不存在 `mechanical` 键**；固定评测器（候选 `a8f8621` 的 `evaluate-blind.mjs` / `independent-recompute.py`）六类为 `wind/rain/water/speech/mechanical/music`。`other` 同时包含非机械的合成/脚步类材料，不能简单全局改名 `other→mechanical`。需在 v3 明确：(a) 第六类是 `other` 还是 `mechanical`；(b) 机械组与其他杂项组如何拆分/映射；(c) 映射版本与双跑口径。

## 7. 与现有评分工具的接口兼容性

固定评测链：候选 `a8f86219a4c9a31839b541a5dac46c6b242206c7` 的 `scripts/h05-r5/`，以及 `1363828` 的 `tools/run-blind-pilot.mjs`、`analyze_scores.py`。

| 组件 | 契约 | v2 数据是否直接兼容 |
|---|---|---|
| `run-compare.mjs` runner 清单 | 顶层仅 `schema/note/rows`，schema=`h05-r5.blind-input.v1`；行仅 `blindId/file/sha256/durationMs` | **否**。v2 为 `h05-r6-data.blind-inputs.v2`、顶层 `inputs`、行含 6 字段且无 `durationMs`；需本地适配（Windows 报告已验证 101 行适配形态） |
| `run-blind-pilot.mjs` 编排器 | 硬编码 `inputs.length === 101` 与 6 键白名单、≤32 调用/块 | 字段白名单与 v2 一致，但 **101 数量守卫会拒绝 227**；需参数化新版本，不得在冻结证据上直接改 |
| `evaluate-blind.mjs` / `independent-recompute.py` 真值 | 行需 `blindId/split/expectedLabels[]/scenario`，可选 `musicToBackgroundDb`；`expectedLabels` 成员即正类，**未列出即按负类**计算 AP/P/R/F1 | **否，且存在语义阻断**。v2 为 `classTruth` 三态对象、无 `expectedLabels/scenario`；更关键的是评测器没有 unknown 掩码：把 `uncertain` 省略会被当成“已验证缺席”，在 0 个确认 `absent` 的现状下产生虚假指标。必须先有人工仲裁，或在**新评测器**中实现逐类 unknown 排除与支持数（不得修改固定候选后冒充原结果） |
| `analyze_scores.py` | 只读盲清单与分数，不读真值，做结构/描述统计 | 可复用，但仅用于分数 QC，不产出准确率/召回结论 |
| scenario 字段 | 评测器对 `weak-background-music`、`wind/rain-synthetic`、`mixed-*` 等切片有特化逻辑 | v2 只有 `recordingType` 与构造文本，需要版本化映射（真实来源派生/受控混音/等增益交叉/短插入），映射规则需预注册 |

结论：**接口适配不是简单改字段名**；在词表（§6）、三态语义、scenario 映射、时长/数量参数化四项完成前，不具备运行正式评分并报告指标的条件。本轮按限制未运行任何评分模型。

## 8. B2 样本缺口（不降低标准）

源组（calibration/test，目标每类 12/30；`other` 为兜底类，配额待 owner 定义）：

| 类别 | cal | test | cal 缺口 | test 缺口 |
|---|---:|---:|---:|---:|
| wind | 2 | 2 | 10 | 28 |
| rain | 6 | 11 | 6 | 19 |
| water | 7 | 8 | 5 | 22 |
| speech | 3 | 4 | 9 | 26 |
| mechanical | 4 | 4 | 8 | 26 |
| music | 6 | 5 | 6 | 25 |
| other（信息项） | 1 | 1 | — | — |

受控音乐混音**唯一“来源对×增益档”**（重复开窗不是独立 N）：

| split | -6 | -12 | -18 | -24 | -30 | -36 |
|---|---:|---:|---:|---:|---:|---:|
| calibration | 10 | 14 | 10 | 0 | 0 | 0 |
| test | 0 | 0 | 13 | 10 | 10 | 0 |
| 合计 | 10 | 14 | 23 | 10 | 10 | **0** |

- 任务卡 B2 要求受控混音每档 60 个独立配对、测试音乐正样本组合 60、经人工验证的无音乐测试组 30；当前差距为数量级差距，且 **-36 dB 档完全缺失**（原计划档位为 -6/-12/-18/-24/-30/-36）。
- 经双人听审+仲裁验证的正/负标签：**均为 0**。现有 82 条音乐混音只是构造正样本；25 条近满刻度与 2 条错误混音进一步减少可用有效样本。
- 若 owner 决定调整 B2 数量或档位，必须形成书面变更（新任务卡/预注册版本），本审查不自行下调。

## 9. 两条错误混音与 25 条满刻度的处置原则

1. **冻结历史**：不修改 `97df2f4`、`1363828` 中的任何文件、哈希或报告；不在原提交上“悄悄修复”。
2. **隔离清单**：以 `audit-output.json` 的 `qualityIssueIds` 作为候选隔离集合（2 条未混入音乐的错误混音、25 条近满刻度、13 条短片段），在 v3 评分清单中以显式 `quarantine/quality-reject` 字段排除并保留计数。
3. **修复在新版本**：错误混音需重新渲染并验证音乐 stem 波形/能量确实存在；满刻度条目需响度与真峰值处理或替换；生成新盲 ID、新哈希、新 FREEZE 与新真值版本。旧锁定分数若对应被改音频，不得作为修复后模型表现复用。
4. **听审侧**：人工听审仍覆盖这些条目（听感可闻度是独立证据），但仲裁时按“渲染缺陷”记录，不把“听不见音乐”直接写成 `absent` 真值。

## 10. 人工听审流程（可执行）

完整 SOP 见 [`../R17_V05_LISTENING_PROTOCOL_20270102.md`](../R17_V05_LISTENING_PROTOCOL_20270102.md)。工具：

- `tools/build-listening-packet.mjs`：为 L1/L2 生成独立加盐随机顺序的本地听审包（仅盲 ID/音频/时长，不含 split、SNR、血缘），拒绝输出到 git 工作区以防音频误提交。
- `tools/adjudicate-reviews.mjs`：合并两份 CSV，输出逐类一致率、三态 Cohen's κ、3×3 矩阵、仲裁队列与候选真值；已知 stem 混音锁定构造存在性，`absent` 强制来源证据，未决项保留 `uncertain`。
- 模板：`templates/listener-response.template.csv`、`templates/arbitration-decisions.template.csv`。

工具仅通过**合成数据自检**（自检临时数据未提交）；本轮没有真实听审结果，也不得在报告或远端把任何 pending 标签表述为人工确认。

## 11. 进入下一步测试的必要条件（Go 标准）

正式盲测/阈值拟合/指标报告需同时满足：

1. 两名真实听审者独立完成 227 条并完成仲裁日志；`uncertain` 与证据不足的 `absent` 不被转成负样本；κ、分歧与边界记录在案。
2. owner 对 `mechanical/other` 词表、作者/合集跨 split 重叠、B2 数量/档位是否变更给出书面裁决；若维持原标准，按缺口补采并重新冻结。
3. 2 条错误混音与 25 条近满刻度在 v3 中完成重渲染/响度处置或预注册质量拒绝；隔离计数与旧版本保留清晰。
4. 评测适配层完成：227 行 runner 清单与 `durationMs`、`scenario` 映射、三态 unknown 掩码（或仅使用经仲裁且正负证据齐全的子集），并用合成用例与锁定分数做一致性校验。
5. 新 FREEZE、真值哈希、许可署名包、听审仲裁聚合证据齐备；逐 ID 真值、音频、回答 CSV 仅留本地。

在 1–4 完成前，结论维持 **INSUFFICIENT / NO-GO**；本轮不运行模型实测，不宣布声学方案通过。

## 12. 复现方式

```powershell
node tools/audit-readiness.mjs `
  --data-root <本地 r4-h05-r6-data-r2 根目录> `
  --base-root <本地 r4-h05-r6-data v1 根目录> `
  --public-dir <从 97df2f4 下载的 FREEZE/清单目录> `
  --out audit-output.json --csv-out issues.csv
```

脚本只读数据并输出聚合 JSON/CSV；不读取或输出逐行类别真值，不上传任何文件。退出码仅反映脚本执行错误，数据结论以 `overall.readiness` 与 findings 为准。
