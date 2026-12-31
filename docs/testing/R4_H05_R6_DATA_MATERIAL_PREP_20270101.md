# R4-H05-R6-DATA 真实声学盲测素材准备报告（2027-01-01）

任务：R4-H05-R6-DATA｜真实声学盲测素材准备（R14 调度卡，执行角色 GLM5.3-Flash 素材管理员）。
固定输入：实验计划 `dc8236dcc07a5d983556d7629c601521afd68f4b`（codex/r4-h05-r4-p-acoustic-research-20261231，docs/testing/R4_H05_R4_P_WINDOWS_EXPERIMENT_TASK_CARD_20261231.md）、R5-R2 候选 `a8f86219a4c9a31839b541a5dac46c6b242206c7`、独立验收报告 `6d8cc20b75c903fd4707c8801bc758e7dff269f2`、最新 main 管理规范 `4a5143fd6176dbcc0b86119107a9f566186d3b60`、management/status R14 卡（签收时 HEAD `6f3786a61d692264b7cf23f30c1f50e6565d470f`）。

**结论：PARTIAL / INSUFFICIENT（未达盲测就绪）。** 本轮按所有者授权完成了合法免费来源调查、逐条许可核查、19 个匿名源组的素材准备、受控混音与冻结；但风声真实录音为 0 组、音乐仅 3 组、各类组数与两位人类听审均远低于实验计划 B2 最低目标，全部标签保持 uncertain/pending 状态。未运行盲测评分，未上传原始音频与真值，未修改产品代码。

## 1. 授权依据

所有者明确批准：允许使用网络上的免费且权利明确的音频素材用于本机隔离声学测试；免费试听或免费下载安装不代表无版权；自然声音与语音优先 CC0、公有领域或明确允许本次用途的素材；音乐仅采用作品与录音权利均明确属于公有领域或 CC0 等无受保护权利的素材；不得下载受保护音乐、来源不明音轨或私人录音。本轮执行未超出该范围。

## 2. 来源与许可核查（逐条）

来源统一为 Wikimedia Commons，逐条经 Commons API `imageinfo.extmetadata` 读取许可、作者与文件元数据；下载后与 Commons SHA-1 比对校验完整性，再计算本地 SHA-256。文件页链接与完整 SHA-256 见同目录 `license-ledger.json`。

| 组 | 类别 | 文件 | 作者 | 许可 | SHA256（前16位） | 字节 |
|---|---|---|---|---|---|---|
| G-R01 | rain | File:Rain and thunder.ogg | User:Caesar | Public domain | cbfd7b7504bc4e53… | 226945 |
| G-R02 | rain | File:Rain against the window.ogg | cori | Public domain | 85be295e9936fbf0… | 1208332 |
| G-R03 | rain | File:Rain (1).ogg | ezwa | Public domain | 31efcbe952a3989a… | 585522 |
| G-R04 | rain | File:Rain on a veranda and t.ogg | ezwa | Public domain | b4e11d463d1bc467… | 395253 |
| G-R05 | rain | File:Rain thunder and birds.ogg | ezwa | Public domain | 23694214e45be568… | 1979069 |
| G-R06 | rain | File:Rain and wind in London 2026 08 28.wav | Acabashi | CC BY-SA 4.0 | 21f958d0842eee1d… | 6050714 |
| G-R07 | rain | File:Sound of light rainfall.ogg | Mijesty | CC BY-SA 4.0 | e0233652d8173650… | 647064 |
| G-R08 | rain | File:2013-07-24 00-19-04hrs Chiang Mai Chang Khien rain animal sounds night time.ogg | Takeaway | CC BY-SA 3.0 | 6c0374c7ad2751aa… | 433322 |
| G-W01 | water | File:Water tap (Gravity Sound).wav / Water tap 2.wav（同组两个 take） | Gravity Sound | CC BY 4.0 | 13b13adce781ab4c… / c77e85b4248b456e… | 2650590 ×2 |
| G-W02 | water | File:Jump into Water (Gravity Sound).mp3 | Gravity Sound | CC BY 4.0 | e5f0a1c9102ff376… | 48713 |
| G-W03 | water | File:Metal water drain hits rattle (Gravity Sound).wav | Gravity Sound | CC BY 4.0 | 5c5d83d043e106e6… | 3933382 |
| G-W04 | water | File:Dropping rolled up water hose (Gravity Sound).wav | Gravity Sound | CC BY 4.0 | d87d2312c518055a… | 266036 |
| G-S01 | speech | File:Spoken Wikipedia The Year of the Sex Olympics.ogg | Nicholas Moreau | CC BY-SA 4.0 | 60e0e0ddfad4545b… | 21780273 |
| G-S06 | speech | File:Spoken Wikipedia Union of Democrats for Citizenship and Development.ogg | Nicholas Moreau | CC BY-SA 4.0 | 438ee4c06130a0a8… | 2909222 |
| G-S07 | speech | File:Ta-இந்தியா-spoken wikipedia.ogg | Speaker: User:Sriveenkat 等 | CC BY-SA 4.0 | 3f92175777aeacc1… | 34930465 |
| G-M01 | mechanical | File:Air conditioner hum (Gravity Sound).wav / hum 2.wav（同组两个 take） | Gravity Sound | CC BY 4.0 | bac546ddd06be356… / bb9e9358e2b7041c… | 3710446 / 4770248 |
| G-MU01 | music | File:Scott Joplin's "Sunflower Slow Drag" performed by the United States Marine Band.oga | Scott Joplin (1901) / United States Marine Band | Public domain | eddbe4538107fdb8… | 3868017 |
| G-MU02 | music | File:Finale Tchaikovsky Symphony No 4.ogg | Pyotr Ilyich Tchaikovsky | Public domain | 57430bfdc8852f4a… | 27336709 |
| G-MU03 | music | File:Hunters' Chorus from The Rose of Erin.ogg | Sir Julius Benedict | Public domain | e4fecc991f34ce0d… | 4355292 |

许可核查结论：

- 非音乐类：全部为 Public domain 或 CC BY / CC BY-SA（含 CC BY 4.0），权利明确，署名要求已随 `license-ledger.json` 记录（含 attributionRequired 与文件页链接）；仅本机隔离使用，不对外再分发。
- 音乐类：仅纳入 3 个 Commons 标注 Public domain 的历史录音（G-MU01 美国海军陆战队军乐录音为美国政府作品、1901 年作曲；G-MU02/G-MU03 为 Commons PD 标注的历史录音）。**发行前需按既有 R5 结论再次核实每条录音的 PD 依据与文件页描述**，本轮以 Commons 许可标签为依据。
- 排除项：检索到的 1938 年 Pathé 录音两条（CC BY-SA 4.0，作曲权归属不明）不满足"作品与录音权利均明确 PD/CC0"的音乐门槛，未纳入；YouTube 转载的引擎声轨（权利主张来自转载方）保守起见未纳入；archive.org/LibriVox 因本机网络代理持续不可达（CONNECT 502），未取得备用 PD 语音。
- AI 合成语音文件（"spoken by AI voice"）按规则排除于真实语音层之外。

## 3. 匿名统计（不含原始路径与真值）

- 源组 19 个：rain 8、water 4、speech 3、mechanical 1、music 3、**wind 0**。
- 标准机器输入 101 条（mono 16 kHz PCM16 WAV，匿名 blindId 文件名）：calibration 33、test 68。
  - 真实源派生窗口 47 条（calibration 18 / test 29）；
  - 真实受控混音 54 条（calibration 15 / test 39）。
- 受控混音分档（音乐对背景 RMS 增益比 dB）：
  - test：-18×7、-24×7、-30×7、短时音乐 14 条（2s/5s 片段嵌于背景中部，-18dB）、真实源交叉混音 4 条（雨+水、雨+语音等）；
  - calibration pilot：-6×5、-12×5、-18×5、真实源交叉混音若干。
- 语音干扰样本：语音+雨、语音+机械噪声、语音+弱音乐均在混音层覆盖。
- 合成夹具 5 条（正弦、粉/白噪声、静音、2s 截断），单独存放、单独统计，不计入真实样本，不用于替代真实素材。
- 全部输入 RMS −44.0～−12.9 dBFS，无削波（峰值均 < 0 dBFS），统计随 blind-inputs.json 冻结。

## 4. 分组、隔离与真值分离

- lineage 分组：每个源组一个匿名 groupId（G-R01…）；同组多 take 归同组；受控混音 lineage=[背景组,音乐组]，pair×SNR 各档不充当独立样本。
- split 规则（确定性 seed）：任何 lineage 组及其派生窗口、混音 pair 不跨 calibration/test；冻结后经校验脚本证实 0 处跨集。
- 匿名化：盲 ID 为 seed 派生哈希（B+10hex），不含类别、来源或路径语义；派生目录文件名即盲 ID。
- 真值分离：`truth/blind-truth.json` 仅本地保留（不上传），含 classTruth、groundTruthSource、lineage、musicTimeRangesMs、mixtureSNRDb、reviewA/reviewB/adjudication；机器输入清单（blind-inputs.json）不含任何真值字段（已校验）。模型运行者在解盲前不可获得真值。
- 听审状态：**本轮无人类听审执行 reviewA，第二听审者未安排**；作为非人类执行者不冒充人类听审、不伪造记录。构造性真值（受控混音按构造标注）与源元数据真值均保留 reviewA=pending-human-listener-1、reviewB=not-assigned、adjudication=pending；所有不确定保留 uncertain，不设"可核实 absent"。

## 5. 冻结指纹

冻结于 2027-01-01，schema `h05-r6-data.freeze.v1`（`FREEZE.json`，SHA256 `d1157b7e83fb4245786d1045a86c463eb82c57f83b72b3e68716334232dfb6e8`）：

| 清单 | SHA256 |
|---|---|
| group-manifest.json | `ba820f4435c2391cf41b846bf92e153dcfa735cdd8b211563366426c88c3c7e8` |
| blind-inputs.json | `bd13e564afceace01021e1b14966c6b86113d57185e778c37cd426efa9b08695` |
| license-ledger.json | `271c9fecc0e5cc00b2fe729b843be0d30888293d8f75da7069ce3c88edf001ed` |
| blind-truth.json（仅本地，不上传） | `8b0078977d361df61116b2c3176d4fe922cd64c6fd25bfafe689eeb62988196d` |

完整性校验（`verify-freeze.mjs`，本机运行）：101/101 文件存在且 SHA 匹配、101/101 真值行 split 一致、0 处 lineage 跨集、真值字段未泄漏至机器输入 → **ALL CHECKS PASS**（输出见 verify-freeze-output.txt）。

本 evidence 目录交付物：FREEZE.json、blind-inputs.json、group-manifest.json、license-ledger.json、verify-freeze.mjs、verify-freeze-output.txt 及本报告。原始音频、派生 WAV 与真值文件均不上传。

## 6. INSUFFICIENT / BLOCKED 清单

1. **wind 真实录音 0 组 — INSUFFICIENT**：多轮检索（含分类遍历）所得候选均为词法误匹配（管乐五重奏、鸟类、词条朗读等），无真实风声录音；风噪正例与风+弱音乐混音未准备。
2. **music 仅 3 组 — INSUFFICIENT**：满足双重 PD/CC0 门槛的音乐来源稀缺，CC BY-SA 与权属不明候选按规则排除；弱音乐/短时音乐仅能以 3 个 stem 构造，无法支撑分档 60 pair 目标。
3. **各类组数远低于计划 B2 最低目标 — INSUFFICIENT**：rain 8/30、water 4/30、speech 3/30、mechanical 1/30、music 3/30；本批仅够 calibration pilot 级筛查，不构成锁定 test 集。
4. **听审条件缺失 — INSUFFICIENT**：无人类第一听审者，第二听审者未安排；一致性/仲裁/可核实 absent 全部未做，标签不可作为盲测真值使用。
5. **archive.org/LibriVox 不可达 — BLOCKED（环境）**：本机代理对 archive.org 持续 CONNECT 502，备用 PD 语音与 PD 音乐扩展未取得。
6. **网络间歇性中断**：Wikimedia API/下载多次 429/超时，经节流与轮询重试完成；4 条小体积语音候选最终未取得（已有 3 组语音，未再阻塞）。
7. 盲测评分、模型对比、正式听审均未执行（按本任务约束不运行）。

## 7. 本地素材目录与受控交接（向主控）

- 本机独立实验目录与代码仓库、Git 工作区分离，未初始化 Git、不随任何分支推送。目录结构：
  - `raw/`：原始来源文件（只读保留，文件名含匿名组前缀；未做任何修改）；
  - `derived/`：标准 16 kHz mono PCM16 派生与受控混音（匿名 blindId 命名）；
  - `truth/`：`blind-truth.json`（真值，仅标注角色持有，不上传、不外发）；
  - `manifests/`：group-manifest、blind-inputs、license-ledger、FREEZE；
  - `synthetic/`：合成夹具（单独层）。
- 受控交接方式：待所有者明确批准本机素材目录、授权与资源预算后，R6-WIN 执行者仅读取 `manifests/blind-inputs.json` 与 `derived/` 进行盲评分；`truth/` 与 `raw/` 由素材管理员保留，盲分数冻结并由独立角色解盲后才能接触真值；交接通过本机目录完成，不通过 GitHub 或外部服务传输原始音频与真值。
- 完整路径清单（含绝对路径）仅在本机 manifests 与任务记录内登记，不进入 Git。

## 8. 下一步（供主控裁定）

1. 所有者批准真实风声采集或指定额外 PD/CC0 风声来源；补充音乐与各类真实源组数。
2. 安排两位人类听审者完成 reviewA/reviewB，仲裁后重冻结真值。
3. 如网络恢复，补取 archive.org/LibriVox PD 备用来源。
4. R6-WIN 在所有者授权后按既定计划开展盲测；本清单不构成盲测就绪。
