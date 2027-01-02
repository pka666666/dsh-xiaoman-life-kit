# R4-H05-R6-DATA-R2 真实声学盲测素材增补报告（2027-01-02）

任务：R4-H05-R6-DATA-R2｜声学素材增补（R16 任务卡，执行角色：素材管理员）。

固定输入：原素材准备报告 `dbfd282b531c76f2461cf20a946e9ee14f59c155`（`docs/testing/R4_H05_R6_DATA_MATERIAL_PREP_20270101.md`，结论 PARTIAL/INSUFFICIENT：19 个独立源组，wind 0）、原实验计划 `dc8236dcc07a5d983556d7629c601521afd68f4b`、R16 任务卡（`origin/management/status` `docs/current/management/PROJECT_PROGRESS.md`，签收时 HEAD `af32554`）。

**结论：INSUFFICIENT（素材部分增补完成，仍不具备盲测就绪条件）。** 本轮保留并逐字节冻结原 19 组基线，新增 45 个有效匿名源组（其中自然风声 4 组，首次非 0），合计 64 组、227 条标准机器输入（含 86 条受控混音）。但所有类别仍远低于实验计划 B2 最低目标（各类校准 ≥12 组、测试 ≥30 组），且**两位人类独立审听均未实际完成**（227/227 条标签为 pending/uncertain），因此素材就绪结论仍为 **INSUFFICIENT**。未运行正式盲测、未上传原始音频与真值、未修改产品代码与 `management/status`、未降低标准。

## 1. 授权依据与执行范围

沿用所有者授权：允许使用网络上的免费且权利明确的音频素材用于本机隔离声学测试；自然声音与语音优先 CC0、公有领域或明确允许本次用途的素材；音乐仅采用作品与录音权利均明确属于公有领域或 CC0 的素材；不得下载受保护音乐、来源不明音轨或私人录音。本轮新增素材全部取自公开免费素材库（OpenGameArt 内容页许可面板、OpenSLR LibriSpeech）并逐项记录来源与许可；未使用任何付费、盗版或权属不明音轨；全部仅本机隔离使用、不对外再分发。

## 2. 本轮范围与执行方式

- 保留基线 19 组、101 条输入、54 条混音及其 4 个清单与真值文件**逐字节不变**（校验脚本用原 SHA-256 复核，0 处差异）。
- 新增采集：按类别缺口优先补**自然风声**，其次雨、水、语音、机械/其他、音乐；55 个候选源组全部取得原始文件（0 个下载错误），经 10 秒窗口与类别可用性筛选后 45 组成组、10 组排除（见 §3.4）。
- 采集环境：Wikimedia Commons / upload.wikimedia.org 仍 TLS 断连、archive.org / api.openverse.org 代理 502、freesound CDN 挂起、download.tensorflow.org 403；本轮改用可达的 OpenGameArt（页面与文件 Range 下载）、OpenSLR（LibriSpeech dev-clean 流式解包）。Zenodo 的 Wind Noise Dataset / Sensing the Forest 因体积过大与下载挂起未采用；pdsounds.org、freepd.com 已停站。
- 采集跨越 2027-01-01 至 2027-01-02 两个会话（中途暂停一次）；2027-01-02 本机代理端口切换后 CONNECT 需带目标 Host 头，修正后补齐最后 3 组（G-M13、G-MU10、G-MU11）。
- 处理链：原始文件只读保留 → ffmpeg 解码为 mono 16 kHz PCM16 → 截 10 秒窗口（长文件多窗口取不同位置；短视频/短片段在同一源组内按固定顺序无插音拼接后截 10 秒，仅限同说话人语音与同源水声/敲击片段）→ 受控混音（音乐对背景 RMS 增益比 dB = 20·log10(RMS音乐/RMS背景)）→ 冻结清单与真值分离。除 G-M14（原文件已到满刻度，固定衰减 −1 dB 以避免削波，`derivedHeadroomGainDb=-1`）外不做任何归一化、AGC、降噪或响度处理。

## 3. 增补素材清单

### 3.1 自然风声（本轮优先补足类别，4 组全部为真实录音或真实录音剪辑）

| 组 | split | 素材 | 作者 | 许可 | 说明 | 窗口 |
|---|---|---|---|---|---|---|
| G-WD01 | calibration | Storm Arwen 2022 | Tsorthan Grove | CC0 1.0 | 作者记录的真实风暴风声，DAW 剪辑成循环场景（FLAC 22.8 MB） | 3 |
| G-WD02 | calibration | Wind Loop (wind-01) | AntumDeluge（原录 InspectorJ / Jonathan Shaw） | CC BY 3.0 | 真实风场录音循环，OGA 页面许可面板 CC BY 3.0 | 2 |
| G-WD03 | test | Park ambiences - open-field wind | Thimras | CC0 1.0 | 开阔场地强风真实录音，源 48 kHz 立体声 WAV 取 22 s 连续字节区间摘录（6.3 MB） | 2 |
| G-WD04 | test | Wind - autumn wind with leaves rustling | Gregor Quendel | CC BY-SA 4.0 | 秋风吹落叶真实录音 | 2 |

风声共派生 9 条真实源窗口，并在新增受控混音中作为背景使用 7 条（calibration 4 / test 3）。所有风声组均为真实录音或真实录音剪辑，**无合成风噪**；合成风噪与风+弱音乐仍无人工听审确认，标签均保持 uncertain/pending。

### 3.2 新增 45 个源组总表（类别 / split / 文件数 / 10 秒窗口数）

| 组 | 类别 | split | 素材 | 作者 | 许可 | 源文件 | 窗口 |
|---|---|---|---|---|---|---|---|
| G-WD01 | wind | calibration | Storm Arwen 2022 | Tsorthan Grove | CC0 | 1 | 3 |
| G-WD02 | wind | calibration | Wind Loop (wind-01) | AntumDeluge (original recording by Jonathan Shaw / InspectorJ) | CC BY 3.0 | 1 | 2 |
| G-WD03 | wind | test | Park ambiences - open-field wind | Thimras | CC0 | 1 | 2 |
| G-WD04 | wind | test | Wind - autumn wind with leaves rustling | Gregor Quendel | CC BY-SA 4.0 | 1 | 2 |
| G-R09 | rain | test | Rain - distant thunder | Gregor Quendel | CC BY-SA 4.0 | 1 | 2 |
| G-R10 | rain | test | Rain - dropping on various textures | Gregor Quendel | CC BY-SA 4.0 | 1 | 2 |
| G-R11 | rain | test | Rain - falling on a metal roof | Gregor Quendel | CC BY-SA 4.0 | 1 | 2 |
| G-R12 | rain | test | Rain - falling on a wooden roof | Gregor Quendel | CC BY-SA 4.0 | 1 | 2 |
| G-R14 | rain | calibration | CC0 Nature, Rain & Water Ambiences - 01 Rainy Morning Wyoming | yorgen (australwaves) | CC0 | 1 | 3 |
| G-R15 | rain | calibration | Rain (loopable) - four loops | Ylmir | CC0 | 4 | 3 |
| G-R16 | rain | test | Rain in the Gutter Loop | Ogrebane | CC0 | 1 | 3 |
| G-R17 | rain | calibration | Rain + Long Thunder | WuxiaScrub | CC0 | 1 | 2 |
| G-R18 | rain | test | Rain on Window Loop | alxl | CC0 | 1 | 1 |
| G-W05 | water | test | Park ambiences - small river | Thimras | CC0 | 1 | 2 |
| G-W06 | water | calibration | Stream Sounds - streams (camping recordings) | kurt | CC BY 3.0 | 8 | 3 |
| G-W07 | water | calibration | Stream Sounds - waterfalls | kurt | CC BY 3.0 | 3 | 3 |
| G-W08 | water | test | water stream_-_i | Gregor Quendel | CC BY-SA 4.0 | 1 | 2 |
| G-W09 | water | test | water stream_-_ii | Gregor Quendel | CC BY-SA 4.0 | 1 | 2 |
| G-W10 | water | test | water stream_-_iii | Gregor Quendel | CC BY-SA 4.0 | 1 | 2 |
| G-W11 | water | test | water stream_-_iv | Gregor Quendel | CC BY-SA 4.0 | 1 | 2 |
| G-W12 | water | test | water stream_-_v | Gregor Quendel | CC BY-SA 4.0 | 1 | 2 |
| G-W14 | water | calibration | CC0 Nature, Rain & Water Ambiences - 02 River High Flow | yorgen (australwaves) | CC0 | 1 | 3 |
| G-W15 | water | calibration | CC0 Nature, Rain & Water Ambiences - 06 Cavern Waves Pico | yorgen (australwaves) | CC0 | 1 | 3 |
| G-W19 | water | calibration | Beach Ocean Waves (jasinski alkaibeach, 4 segments) | jasinski (extracted/published by qubodup) | CC0 | 4 | 1 |
| G-M08 | mechanical | calibration | High traffic road sounds | IgnasD | CC0 | 1 | 2 |
| G-M09 | mechanical | test | Keyboard Soundpack #1 - human typing (4 takes) | unicaegames | CC0 | 4 | 1 |
| G-M10 | mechanical | test | Motorcycle engine - start and drive away | Gregor Quendel | CC BY-SA 4.0 | 1 | 2 |
| G-M11 | mechanical | test | Elevator ride | Gregor Quendel | CC BY-SA 4.0 | 1 | 2 |
| G-M12 | mechanical | calibration | 13 Ambient Machine Sounds - fan noise | Dr. Richard Boulanger / OLPC archive (submitted by bart) | CC BY 3.0 | 1 | 2 |
| G-M13 | mechanical | test | 13 Ambient Machine Sounds - subway train B-line | Dr. Richard Boulanger / OLPC archive (submitted by bart) | CC BY 3.0 | 1 | 2 |
| G-M14 | mechanical | calibration | 13 Ambient Machine Sounds - hair-dryer | Dr. Richard Boulanger / OLPC archive (submitted by bart) | CC BY 3.0 | 1 | 1 |
| G-O01 | other | test | Park ambiences - birds near trees | Thimras | CC0 | 1 | 2 |
| G-O02 | other | calibration | CC0 Nature, Rain & Water Ambiences - 09 Night River Crickets Frogs | yorgen (australwaves) | CC0 | 1 | 3 |
| G-S08 | speech | calibration | LibriSpeech dev-clean speaker 2277 (consecutive utterances) | LibriSpeech (OpenSLR SLR12, CC BY 4.0) | CC BY 4.0 | 5 | 1 |
| G-S09 | speech | test | Kenney Voiceover Pack - Female voice (consecutive lines) | Kenney (Voiceover Pack) | CC0 | 20 | 1 |
| G-S10 | speech | calibration | Kenney Voiceover Pack - Male voice (consecutive lines) | Kenney (Voiceover Pack) | CC0 | 20 | 1 |
| G-S11 | speech | test | Female RPG Voice Starter Pack - Type 1 voice (consecutive lines) | cicifyre | CC0 | 18 | 1 |
| G-MU04 | music | calibration | Crystal Cave (song18) | cynicmusic (The Cynic Project) | CC0 | 1 | 2 |
| G-MU05 | music | calibration | Mysterious Ambience (song21) | cynicmusic (The Cynic Project) | CC0 | 1 | 2 |
| G-MU06 | music | calibration | Calm Piano 1 (Vaporware) | cynicmusic (The Cynic Project) | CC0 | 1 | 3 |
| G-MU07 | music | calibration | Dungeon Ambience | yd | CC0 | 1 | 3 |
| G-MU08 | music | calibration | Emotional piano loop | extenz | CC0 | 1 | 2 |
| G-MU09 | music | test | Bossa Nova (8bit Bossa) | Joth | CC0 | 1 | 2 |
| G-MU10 | music | test | The Field Of Dreams | pauliuw | CC0 | 1 | 3 |
| G-MU11 | music | test | Chill Main Menu music | HaelDB | CC0 | 1 | 2 |

注：G-O02（夜河蟋蟀蛙声）按源描述为多标签自然声，真值水+其他双 present；仅派生窗口使用，不进入受控混音背景池。G-MU05、G-MU11 页面同时列出多种许可，仅采用其中的 CC0 条目。

### 3.3 音乐类权利核查

新增音乐 8 组（calibration 5 / test 3）全部来自 OpenGameArt 内容页许可面板明确标注 **CC0 1.0** 的条目，页面未标注 CC BY/BY-SA/ND 等附加限制；未纳入任何 CC BY、CC BY-SA、CC BY-ND 或权属不明音乐。原基线 3 组公有领域历史录音保持不变（不作为本轮新增授权依据）。新音乐组逐条记录：`descUrl`（OGA 内容页）、许可 URL、许可证据说明、作者、逐文件 SHA-256。

### 3.4 排除与未成组（如实记录，不凑数）

10 个候选组因源片段过短、无法构成 10 秒窗口而排除，未进入任何清单与统计：

| 组 | 原计划类别 | 来源 | 时长 | 原因 |
|---|---|---|---|---|
| G-R13 | rain | NPS RainDEPO | 4.97 s | 短音效片段 |
| G-W16 | water | NPS OceanOlympicNP | 6.63 s | 短音效片段 |
| G-W17 | water | NPS StreamMUWO | 5.08 s | 短音效片段 |
| G-W18 | water | transitking 4 段浪声 | 合计 9.37 s | 组内拼接后仍不足 10 s |
| G-M02 | mechanical | NPS ChainsawSEKI | 5.42 s | 短音效片段 |
| G-M03 | mechanical | NPS HelicopterYOSE | 4.24 s | 短音效片段 |
| G-M04 | mechanical | NPS RotarySnowPlow | 5.99 s | 短音效片段 |
| G-M05 | mechanical | NPS CarAlarmKEFJ | 9.99 s | 短音效片段 |
| G-M06 | mechanical | NPS BoatNOCA | 3.85 s | 短音效片段 |
| G-M07 | mechanical | NPS JetYOSE | 5.44 s | 短音效片段 |

说明：NPS 历史音效页均为数秒短片段，无法满足 10 秒观测窗要求；其原始文件仅留本机 `raw/`，不进入清单、真值或统计。

## 4. 授权证据

逐文件授权台账见 `license-ledger.json`：共 143 条（基线 21 条原样保留 + 新增 122 条），每条含 `sourceGroupId`、`cls`、`title`、`fileLabel`、`descUrl`、`sourceUrl`、`license`、`licenseUrl`、`usageTerms`、`artist`、`attributionRequired`、`attributionText`、`licenseEvidence`、`platform`、`recordingType`、`hashScope`、`sha256`、`bytes`、`retrievedAt`，以及（按采集方式）`archiveEntry` / `excerptNote` / `localExtractionPath`。

新增 122 条台账汇总：

- 平台：OpenGameArt 117 条、OpenSLR 5 条。
- 许可：CC0 1.0 90 条、CC BY 3.0 15 条（kurt 11、OLPC/bart 3、AntumDeluge/InspectorJ 1）、CC BY-SA 4.0 12 条（Gregor Quendel）、CC BY 4.0 5 条（LibriSpeech）。
- 需署名：新增 32 条（`attributionRequired=true`，`attributionText` 已逐条写入）；其余 90 条 CC0 无需署名。
- 非音乐类：全部为 CC0 或 CC BY / CC BY-SA（均允许测试与再分发，署名要求已记录；仅本机隔离使用，不对外分发）。
- 音乐类：仅 CC0（见 §3.3）。
- 哈希范围（`hashScope`）：`full-source-file` 30 条（整文件下载并 SHA-256）；`archive-entry` 84 条（对 ZIP 用 HTTP Range 读中央目录并逐条目提取，SHA-256 为提取后条目）；`excerpt-wav-byte-range` 3 条（G-WD03 / G-W05 / G-O01，源 48 kHz 立体声 WAV 仅按字节区间取 22 s 摘录并重建规范 WAV 头，**SHA-256 仅覆盖摘录而非整个源文件**，台账已注明）；`local-file-copy` 5 条（LibriSpeech dev-clean 流式解包后的 FLAC）。

## 5. 匿名统计（不含原始路径与真值）

### 5.1 源组（共 64 = 基线 19 + 新增 45）

| 类别 | calibration | test | 合计（基线+新增） | 新增（cal/test） |
|---|---|---|---|---|
| wind | 2 | 2 | 4 | 4（2/2） |
| rain | 6 | 11 | 17 | 9（3/6） |
| water | 7 | 8 | 15 | 11（5/6） |
| speech | 3 | 4 | 7 | 4（2/2） |
| mechanical | 4 | 4 | 8 | 7（3/4） |
| other | 1 | 1 | 2 | 2（1/1） |
| music | 6 | 5 | 11 | 8（5/3） |
| **合计** | **29** | **35** | **64** | **45（21/24）** |

### 5.2 标准机器输入（227 条，mono 16 kHz PCM16 WAV，文件名即匿名 blindId）

- 基线 101 条逐字节保留（calibration 33 / test 68）；新增 126 条（calibration 68 / test 58）：真实源派生窗口 94 条 + 真实受控混音 32 条。
- 总计 calibration 101 / test 126；真实源派生 141 条、受控混音 86 条；合成夹具 5 条单独存放、不计入。
- 新增受控混音 32 条：
  - calibration 20 条 = 5 个新音乐组 ×（−6 dB 全长、−12 dB 全长、−18 dB 全长、2 s 短插 −12 dB）；
  - test 12 条 = 3 个新音乐组 ×（−18 dB 全长、−24 dB 全长、−30 dB 全长、2 s 短插 −18 dB）；
  - 短插位置统一为背景 4000–6000 ms；背景从同 split 的 wind/rain/water/speech/other 池轮转选取（排除多标签 G-O02）；
  - 每条混音真值记录 `mixtureSNRDb`、`musicToBackgroundDb`、实测 `achievedMusicToBackgroundDb`、峰值保护 `mixGainDb`（最小 −1.54 dB）与 `musicTimeRangesMs`（仅短插有值）。
- 级别：全部输入 RMS −48.5 ～ −11.7 dBFS；新增输入峰值均 ≤ −0.088 dBFS（无削波）；仅基线 25 条历史输入原已处于满刻度（见 §7）。
- 匿名 ID：`B` + sha256(`h05-r6-data-v2|key`) 前 10 位十六进制，不含类别、来源、路径语义；与基线 101 个 blindId 无交集，全部 227 个唯一。

## 6. 分组、隔离与真值分离

- lineage：每个源组一个 groupId；多 take / 同源多片段归同组；受控混音 `lineage=[背景组, 音乐组]`，同一 pair×SNR 不充当独立样本。
- split：同一源组及其派生窗口、混音不跨 calibration/test；源组按作者/收录域预先分配，冻结后经校验脚本证实 0 处跨集。
- 真值分离：`truth/blind-truth.json` 仅本机保留、不上传；机器输入清单仅含 `blindId/file/split/sha256/rmsDbfs/peakDbfs` 六字段（校验脚本确认无真值字段泄漏）；`derived/` 文件名即 blindId。
- 构造性真值：受控混音按构造标注 classTruth（背景类 present + music present）；真实源按源元数据标注；多标签 G-O02 标注 water+other 双 present；其余未核实类一律 uncertain，不设"可核实 absent"。
- **审听状态：本轮无人类听审执行，第二听审者未安排。** 227/227 条均为 `reviewA=pending-human-listener-1`、`reviewB=not-assigned-second-listener`、`adjudication=pending-two-listener-review`；不冒充人类审听、不伪造记录。

## 7. 冻结指纹与完整性校验

冻结于 2027-01-02 12:50（UTC+8），schema `h05-r6-data.freeze.v2`（`FREEZE.json`，SHA-256 `85a1f63d796926974ada87c9b2b63731695ad4e605d2942dcae1110b495e8ca7`）：

| 清单 | SHA-256 |
|---|---|
| group-manifest.json | `12d85e6bccd33c77d1a859af2d89beb26e0bcc6f0b96f6918361042edd25f32c` |
| blind-inputs.json | `bc618c3f05b510fc177c0523e485089170dfb2fb35fe3b42a181c542b5a18e4b` |
| license-ledger.json | `a730a515da6d24dfa5fdacd6f3a6c2173b7d9fb39843e8f5b72aa57bd8ee0f56` |
| blind-truth.json（仅本地，不上传） | `ffb4b451fe5519250bf815ea725c3e2fa7d03f5bc3a1a6242101867f2ae0d172` |

`verify-freeze.mjs` 本机运行结果（输出见 `verify-freeze-output.txt`）：

- 227/227 输入文件存在、SHA-256 匹配；227/227 输入与真值一一对应且 split 一致；0 处 lineage 跨集；盲输入无真值字段泄漏；
- 源组 64 个 groupId 唯一、每文件 hash 不跨组重复；基线 101 输入 / 19 组逐字节保留（missing=0, changed=0）；
- 新增输入 0 条削波、0 条级别异常；
- 已知基线观察（原样保留、未改动）：25 条基线输入在 v1 即处于 0 dBFS 满刻度；1 组基线内部重复 hash —— G-W02 窗口（`Be79ec2fd39`）与两条 v1 短插混音（`Bf182d3cc94` 4–6 s、`B0fe50eea9f` 5–10 s，均标注 G-W02+G-MU02 −18 dB）**字节完全相同**，即这两条 v1 混音实际只含背景、未混入音乐。本轮不修改基线，如实披露；建议 R6-WIN 评分前将这两条 v1 混音行作废或由后续轮次重新派生（不影响本轮新增 32 条混音：新增输入无重复 hash）。
- 汇总输出：**ALL CHECKS PASS**。

## 8. INSUFFICIENT / 不足与受阻清单

1. **风声仍不足以支撑风类盲测 — INSUFFICIENT**：新增 4 组（calibration 2 / test 2）、9 条真实风窗口、7 条风背景混音，虽从 0 起步并全部为真实录音，但距 B2 最低目标（校准 ≥12 组、测试 ≥30 组）仍差 10 / 28 组；风相关混音仅覆盖 −6/−12/−18/−24 dB 与短插，没有全程弱风或风+语音/风+音乐的成组设计。
2. **音乐 11 组仍不足 — INSUFFICIENT**：共 11 组（cal 6 / test 5），新增 8 组 CC0，距 ≥12 / ≥30 仍差 6 / 25 组；无法支撑 B2 的 60 pair 分档设计，仅够 pilot 级筛查。
3. **其余类别组数远低于 B2 最低目标 — INSUFFICIENT**：rain 17（6/11）差 6/19；water 15（7/8）差 5/22；speech 7（3/4）差 9/26；mechanical 8（4/4）差 8/26；other 2（1/1）差 11/29。
4. **双人独立审听未完成 — INSUFFICIENT（关键否决项）**：两位人类听审者均未实际执行，reviewA/reviewB/仲裁与一致性统计全部为 pending；按任务要求"无法完成则标记待审或素材不足"，所有标签不得作为盲测真值使用。
5. **10 个候选组因源片段 <10 s 排除**（NPS 短音效 9 组 + 1 组拼接不足）：未凑数，已列 §3.4。
6. **网络受限（环境）**：Wikimedia Commons 仍 TLS 断连、archive.org / api.openverse 502、freesound CDN 挂起、download.tensorflow.org 403，Zenodo 候选体积过大/下载挂起，pdsounds 与 freepd 已停站 → 更权威的 PD/CC0 自然风声集与 LibriVox 语音未取得；部分源（3 条 WAV）只能按字节区间摘录，台账已标注 hashScope。
7. **基线 v1 已知缺陷（未改动）**：2 条短插混音实为纯背景、25 条输入满刻度（§7）→ 评分前需剔除或重派生。
8. **未执行**：正式盲测、模型评分、模型对比、人类听审、真值解盲均未进行（按任务约束）。

## 9. 本地目录与受控交接

- 本机独立实验目录（不在 Git 工作区，不随分支推送）：`r4-h05-r6-data-r2-local/` 下 `raw/`（55 组原始文件，含 10 组被排除的候选原文件）、`derived/`（227 条匿名 WAV）、`truth/blind-truth.json`（仅本地）、`manifests/`（group-manifest、blind-inputs、license-ledger、FREEZE v2）、`work/`（采集与构建中间记录）、`evidence/`（可上传子集）。
- 基线目录 `r4-h05-r6-data-local/` 未被本任务修改（4 个清单与真值 SHA-256 复核一致）。
- 本分支交付物（`docs/testing/evidence/r4-h05-r6-data-r2-20270102/`）：`FREEZE.json`、`blind-inputs.json`、`group-manifest.json`、`license-ledger.json`、`verify-freeze.mjs`、`verify-freeze-output.txt` 及本报告。**不含**原始音频、派生 WAV、真值文件。
- 交接方式：仅在所有者明确批准本机素材目录、授权与资源预算后，由 R6-WIN 执行者读取 `manifests/blind-inputs.json` 与 `derived/` 进行盲评分；`truth/` 与 `raw/` 由素材管理员保留，盲分数冻结并独立解盲后才能接触真值；不通过 GitHub 或外部服务传输音频与真值。

## 10. 下一步（供主控裁定）

1. 安排两位人类听审者完成 227 条的独立 reviewA/reviewB 与仲裁，重冻结真值；在此之前本清单不得进入盲测评分。
2. 评分前处理基线 v1 的 2 条无音乐混音（作废或重派生）与 25 条满刻度输入的影响评估。
3. 继续补充 wind（还需 ≥10 校准 / ≥28 测试）、music 与其余类别，或由主控按现有规模重新评估 B2 目标与分档设计。
4. 网络恢复后补取 Wikimedia Commons / archive.org / freesound 的 PD/CC0 长时风声、语音与水上源；为 NPS 短片段另找 ≥10 s 替代源。
5. R6-WIN 在所有者授权后另行开展盲测；本报告不构成盲测就绪。
