# R17-V05 双真实听审者本地流程与仲裁记录规范

- 任务：R17-V05-DATA-READINESS｜声学素材质量审查
- 日期：2027-01-02
- 适用数据：`r4-h05-r6-data-r2-20270102` 冻结清单（227 条输入；FREEZE 见提交 `97df2f4`）
- 状态：**流程已就绪，尚未执行任何人工听审**。本文件不包含、也不代表任何听审结论；AI 未代听，未把构造标签或不确定标签记为人工确认。
- 配套工具（本目录 `evidence/r17-v05-data-readiness-20270102/tools/`）：
  - `build-listening-packet.mjs`：仅读取公开盲输入清单与音频，生成按听审者独立随机排序的本地听审包。
  - `adjudicate-reviews.mjs`：合并两份 CSV，计算逐类一致率/三态 Cohen's κ，生成仲裁队列与候选真值；不自动把不确定改成确定。
  - 模板：`templates/listener-response.template.csv`、`templates/arbitration-decisions.template.csv`。

## 1. 角色与隔离

1. **听审者 L1、L2**：两名真实人员，独立完成，互不可见对方答案、模型分数、SNR、split、来源组名、混音配方与本审查报告中的缺陷 ID 结论。
2. **数据管理员（DM）**：持有本地 `blind-truth.json`、来源文件、stem/工程记录与许可台账；负责生成听审包、保管回收 CSV、运行仲裁脚本、维护仲裁日志。DM 可由第三人或其中一名听审者在**听审结束后**担任，但听审阶段不得向另一人透露真值。
3. 听审包只允许出现：顺序号、盲 ID、音频文件、时长。**不得**包含 split、rms/peak、SNR、lineage、类别、音乐时间段或任何文件名之外的来源信息（生成脚本不读取这些字段）。
4. 听审在本机离线进行；音频、回答 CSV、仲裁记录、候选真值均为本地文件，**不得**上传 GitHub、聊天、邮件或网盘。远端只允许出现聚合统计（人数、完成数、一致率、κ、队列计数），且经盲 ID 最小化复核。

## 2. 设备与试听条件

- 封闭耳机优先；使用同一台 Windows 主机或固定设备链，关闭音效增强/空间音频/自动响度。
- 试听前用固定语音样本人工确认左右声道与舒适音量；听审过程中不随素材反复调音量（弱信号测试中音量变化本身是变量）。记录设备型号、输出电平与环境噪声情况到仲裁日志的会话元数据。
- 每条可重复播放，建议最多 3 遍；记录 `listenCount`。单段约 10 秒，短片段按实际时长播放。
- 每 25 条或 25 分钟休息至少 5 分钟；疲劳、环境干扰、设备异常的条目在 `notes` 标记 `RETRY`，不得硬猜。
- 正式标注前用**独立合成夹具**（v1 已隔离的 5 条 synthetic，不属于 227 条）做一次练习并统一口径；练习数据不进入正式结果。

## 3. 标注口径（多标签三态）

对每个类别分别选择 `present / absent / uncertain`：

`wind`（风）、`rain`（雨）、`water`（水流/水体）、`speech`（人声）、`mechanical`（机械/设备）、`music`（音乐）、`other`（其他明确声源）。

> 词表待 owner 最终裁决：冻结真值使用 `other` 且 21 条机械来源行记在 `other`，固定评测器使用 `mechanical`（见主报告 §8）。人工 CSV 同时保留两列；在词表映射裁决前，不自动合并、不自动改名。

补充字段：

- `musicAudibility`：`audible / inaudible / uncertain / not-applicable`。这是**人耳可闻度**，与音乐是否由构造混入是两个问题。
- `musicTimeRangesMs`：可闻音乐的大致区间（如 `4000-6000`），不确定留空。
- `confidence1to3`：1 低 / 2 中 / 3 高。
- `usedTrustedStemOrSource`：是否在标注时使用了可信来源核对（`yes/no`；独立初评阶段应为 `no`，来源核对只在仲裁阶段进行）。
- `notes`：自由文本，不写来源组 ID 等可能反推真值的信息（初评阶段）。

判定纪律（沿用 R4_P 任务卡 B1）：

1. **听不见 ≠ 不存在**。低音量、短插入、被掩蔽的音乐，人耳不确定时必须 `uncertain`，不能因为“没听到”标 `absent`。
2. `absent` 仅在以下条件同时满足时成立：
   - 有原始连续录音、stem 或工程记录等可信证据证明该段不存在目标声（或目标轨未启用/未混入）；
   - 两名听审者都明确给出 `absent`；
   - 仲裁日志记录证据来源与核对时间。
   否则一律保留 `uncertain`。
3. **已知 stem/受控混音的构造存在性不被听感覆盖**：仲裁阶段若 DM 出示混音工程记录证明音乐轨存在（即使极低音量或渲染缺陷导致实际不可闻），音乐“构造真值”保持 `present`，同时在 `musicAudibility` 记录 `inaudible` 并触发质量缺陷流程（如 R17-V05 已知的两条错误混音）。人工听审不推翻构造事实，但可以标记“文件实际内容与构造记录不符”，交由数据修复版本处理。
4. 多标签可同时 present（风雨、人声+音乐等）；不要在互斥类别间二选一。
5. 不允许用模型分数、频谱截图猜测或批量默认值填充；空单元格视为未完成。

## 4. 执行步骤

### 4.1 生成听审包（DM，本机）

```powershell
node tools/build-listening-packet.mjs `
  --data-root <本地 r4-h05-r6-data-r2-local 根目录> `
  --out <仓库外本地目录>\listening-A `
  --listener A

node tools/build-listening-packet.mjs `
  --data-root <同一数据根目录> `
  --out <仓库外本地目录>\listening-B `
  --listener B
```

- 两名听审者使用**各自独立目录**，排序由 `salt + listener + blindId` 确定性打散；不得互换或共用播放列表。
- 脚本默认复制音频；也可 `--mode hardlink`（同卷时）。输出目录位于 git 工作区内时脚本拒绝执行，避免音频被误提交。
- 每人得到 `playlist-listener-X.csv` 与预填盲 ID 顺序的 `responses-listener-X.csv`。可用任意播放器按 `audio/` 顺序播放并填写 CSV；Excel 保存时选择 UTF-8 CSV，避免编码问题。

### 4.2 独立初评

- L1、L2 在互不交流的情况下完成全部 227 条（若分 split 进行，可由 DM 用 `--split calibration|test` 分批，但听审者不应知道 split 含义；默认 `all`）。
- 中断时保留已填行与时间戳；不得根据后听内容回改前面的答案，除非在 `notes` 显式记录复核修改。

### 4.3 合并与一致性（DM）

```powershell
node tools/adjudicate-reviews.mjs `
  --a <listening-A>\responses-listener-A.csv `
  --b <listening-B>\responses-listener-B.csv `
  --truth <本地 truth>\blind-truth.json `
  --out <本地仲裁目录>
```

产出：

- `agreement.json`：逐类 n、原始一致率、三态 Cohen's κ、不确定计数与 3×3 矩阵（本地文件，含盲 ID 聚合细节，不上传）。
- `arbitration-queue.csv`：所有分歧、任一 `uncertain`、缺少缺席证据、音乐可闻度不一致的条目，预填双方答案与备注。
- `adjudicated-truth-candidate.json`：逐类状态（`agreed-*`、`arbitration-required`、`absent-needs-source-proof`、`construction-locked-present` 等）；**不是最终真值**，状态整体为 `PENDING_ARBITRATION`。

κ 仅作描述性一致性指标，不设“κ 达标即可跳过仲裁”的捷径；分歧与不确定条目必须逐条留痕。

## 5. 仲裁会议与记录

1. 仲裁由 L1、L2 共同进行，DM 主持并操作来源材料；按 `arbitration-queue.csv` 顺序逐条处理。
2. 每条允许：共同重听（可对比原始来源、stem、混音工程、时间区间）、讨论、填写最终标签。证据类型限定为：`joint-relisten`、`original-field-recording`、`isolated-stem`、`mix-engineering-record`、`source-license-page`、`render-defect`。
3. 裁决写入 `templates/arbitration-decisions.template.csv` 复制出的 `arbitration-decisions.csv`：
   `blindId,class,finalLabel,evidenceUsed,arbiter1,arbiter2,rationale,resolvedAtIso`
   - `finalLabel` 仍只能是 `present/absent/uncertain`。
   - 两人无法达成一致、或缺席证据不足时，保留 `uncertain`，`rationale` 写明未决原因与所需补充材料；**不设第三人投币式裁决，不制造多数票**。
   - 渲染缺陷（如实际未混入音乐的错误混音、满刻度削波）裁决为“标签存疑/隔离”，记录缺陷单号，不在原冻结文件上改音频或改标签。
4. 已一致的 `present` 与证据充分的 `absent` 可在仲裁日志中批量补签确认（每条仍需两名仲裁者署名与证据类型）；未补签的一致项不得自动升级为人工确认真值。
5. 应用裁决重新运行：

```powershell
node tools/adjudicate-reviews.mjs --a ... --b ... --truth ... `
  --arbitration arbitration-decisions.csv --out <本地仲裁目录-v2>
```

生成的候选真值经 DM 与两名听审者签字（本地记录）后，作为**新数据版本 v3** 的真值候选与哈希依据；不得回写覆盖 `97df2f4` 的 v2 冻结文件。

## 6. 完成定义（进入评分接口前）

- 227/227 行均有 L1、L2 记录或经登记的 `RETRY/废弃` 处置；废弃与隔离 ID 单独列出并保留原文件。
- 每个类别有足够的经仲裁 `present` 与**有来源证据的** `absent`；`uncertain` 不被评测器当作负样本。
- 仲裁日志、κ、分歧边界、缺席证据索引、构造锁定与渲染缺陷清单齐全（本地保存；远端仅聚合数与匿名缺陷 ID）。
- 词表 `mechanical/other` 映射经 owner 书面确认，并在 v3 schema 与评测适配器中固定版本。
- 听审者未接触模型分数；若任何评分结果在听审前泄露给听审者，该轮听审作废并重做。

## 7. 本轮明确未执行

- 未生成真实听审包、未收集任何人类回答、未运行仲裁（工具仅通过合成数据自检，自检数据已删除）。
- 未运行评分模型、未做正式盲测、未把构造标签或 `uncertain` 记为确认标签。
