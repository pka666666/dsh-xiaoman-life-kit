# R4-H05-R6-WIN 真实声学 Windows 盲测报告（2027-01-01）

- 任务编号：**R4-H05-R6-WIN｜真实声学 Windows 盲测**（R14 任务卡）
- 执行环境：本机隔离 Windows 工作区（代码、模型、冻结音频与真值分离）；执行角色为盲测评分执行者，**未读取测试真值**、未上传原始音频/真值、未修改候选代码、未合并/部署/接入生产或 B 站/QQ。
- 固定输入：
  - 候选 R4-H05-R5-R2：`a8f86219a4c9a31839b541a5dac46c6b242206c7`（tree `779db5c064cdff0a926854669cbb4ce6fe73879d`）
  - 独立验收报告：`6d8cc20b75c903fd4707c8801bc758e7dff269f2`
  - 正式实验计划：`dc8236dcc07a5d983556d7629c601521afd68f4b`
  - 数据冻结 R4-H05-R6-DATA：`dbfd282b531c76f2461cf20a946e9ee14f59c155`
  - 管理规范 main 基线：`4a5143fd6176dbcc0b86119107a9f566186d3b60`；开工时 `management/status` HEAD：`af32554c0f88e54e41d8018d8621573f8a4895cc`
- 脱敏证据目录：`docs/testing/evidence/r4-h05-r6-win-20270101/`（不含原始音频、不含真值内容、不含本机绝对路径）

## 0. 结论（按阶段分开，不把框架/资源结果冒充模型能力）

**总判定：INSUFFICIENT / BLOCKED（正式盲测的评价阶段未完成；真实 Windows 盲推理与分数冻结已完成）。不宣告任何模型通过，不认定任何模型胜出，不构成"无音乐"或生产声学结论，不放行 T05/T07。**

| 阶段 | 状态 | 依据 |
|---|---|---|
| 固定输入/资产/指纹核对与工具自检 | **PASS（准备层）** | 候选 18/18 隔离单测通过；4 个固定模型 SHA-256 与标签 SHA-256 全部匹配既有获准 pin；复用既有 `sherpa-onnx-node@1.13.8`+`sherpa-onnx-win-x64@1.13.8` 运行时，零新下载/新模型/新运行时；数据冻结哈希与 101 条 WAV 哈希全匹配，0 个输入字段泄漏真值。 |
| 校准与阈值冻结 | **BLOCKED / INSUFFICIENT** | 校准集 33 行中每个类别的"可核实 absent"均为 **0**，wind 的 present 为 **0**，全部 `reviewA=pending-human-listener-1`、`reviewB=not-assigned-second-listener`、`adjudication=pending-two-listener-review`。按既定规则（仅 `quality.ok`；precision≥0.90 且 `tp>0`；支持不足为 null）**无法为任何候选/类别/窗口拟合任何阈值**；冻结结论为全部校准阈值为 `null`，仅保留 Zipformer A0 原固定阈值作对照。 |
| 锁定测试集真实 Windows 盲推理与分数冻结 | **COMPLETED（仅分数冻结，不是能力 PASS）** | 68 条锁定的 test 匿名输入 × 4 模型 × 3 窗口（10/5/2 s）= **816 行 / 3,348 窗**，使用固定候选 `a8f8621` 原 runner（未改代码）+ 本机 1 线程分块 worker；全部 worker 正常退出，0 超时、0 非零退出、0 跳过窗、0 质量拒绝、0 结构异常；完整 527 维分数 1,764,396 项/测试阶段、共 2,567,544 项全部有限且 ∈[0,1]；评分文件哈希已冻结。执行者未读取测试真值，未更改阈值。 |
| 独立角色解盲、独立复算与指标评价 | **BLOCKED / NOT RUN** | 未接到独立解盲/复算角色；执行者不得自行解盲。且 R6 真值仍为待听审/待仲裁状态、无任何可核实 absent 标签、R6 真值 schema 与固定 evaluator 不兼容（缺少 `expectedLabels`/`scenario`），当前 truth 不能用于计算有效指标。 |
| 资源预算（本地保守预算） | **PASS（已测范围内）** | 单 worker ≤32 调用（实测最大 32）、1 线程、60 s worker TTL、RSS 峰值 **293.24 MiB** < 512 MiB 软限、启动前空闲内存最低 **8,019.86 MiB** > 2 GiB、冷启最大 545.3 ms、10 s 单窗推理最大 155.26 ms、无残留 worker 进程、TTL=1 s 硬超时测试通过。**保留缺口：固定 runner 只在 worker TTL 处强杀，未提供单窗 5 s 独立硬超时；详见 §5。** |

**不可计算/不成立的输出（明确回答任务第 8 项）：**

| 要求的指标 | 本轮实际结果 | 原因 |
|---|---|---|
| precision / recall / F1 / 混淆矩阵 | **N/A（不可计算）** | 校准集无 verified absent（每类 0 条），无法校准 precision≥0.90 阈值；测试真值未由独立角色解盲；把 uncertain 当 negative 会把未知变事实，违反协议。 |
| AP / PR-AUC | **N/A（不可计算）** | 同上：没有经验证的负例/正例真值，无法进行有效排序指标计算；不得用构造标签代替已核实真值。 |
| unknown 比例（按真值语义） | **N/A（不可计算）** | 无有效三态真值；可报告的只有未解盲的"操作层未确认率"（§6），不等同于真值 unknown 率或"无音乐"。 |
| 各类实际支持数 | **数据层支持数见 §2**（校准标签计数可读；测试仅给源组计数，执行者未读测试逐条标签） | 19 个独立源组（cal 8 / test 11）：wind 0/0、music 1/2、speech 1/2、mechanical 1/0、rain 3/5、water 2/2，远低于计划 B2 最低目标。 |
| 统计不确定性（准确率指标） | **N/A** | 指标未定义；只对操作层覆盖率/未确认率给 Wilson 95% 区间（§5/§6），并明确其不是识别性能置信区间。 |

**禁止性结论重申：** 本轮没有"任何模型通过"或"某模型胜出"的结论；未识别到音乐只是 `null/未确认`，不能写成无配乐事实；任何 `unknown/uncertain` 未被转成 `absent`/`musicPresent=false`；未产生 `verified-acoustic` 生产证据；未合并、未部署、未放行 T05，未接入 B 站或 QQ。

## 1. 固定输入、模型资产、运行时与环境

### 1.1 固定候选与数据指纹

| 对象 | 固定值 |
|---|---|
| 候选 commit / tree | `a8f86219a4c9a31839b541a5dac46c6b242206c7` / `779db5c064cdff0a926854669cbb4ce6fe73879d` |
| 独立验收报告 commit | `6d8cc20b75c903fd4707c8801bc758e7dff269f2` |
| 实验计划 commit | `dc8236dcc07a5d983556d7629c601521afd68f4b` |
| 数据冻结 commit | `dbfd282b531c76f2461cf20a946e9ee14f59c155` |
| FREEZE.json SHA-256 | `d1157b7e83fb4245786d1045a86c463eb82c57f83b72b3e68716334232dfb6e8` |
| blind-inputs.json SHA-256 | `bd13e564afceace01021e1b14966c6b86113d57185e778c37cd426efa9b08695` |
| group-manifest.json SHA-256 | `ba820f4435c2391cf41b846bf92e153dcfa735cdd8b211563366426c88c3c7e8` |
| license-ledger.json SHA-256 | `271c9fecc0e5cc00b2fe729b843be0d30888293d8f75da7069ce3c88edf001ed` |
| blind-truth.json SHA-256（仅本地，不上传） | `8b0078977d361df61116b2c3176d4fe922cd64c6fd25bfafe689eeb62988196d` |
| 预注册配置 SHA-256（评分前） | `913fbe2a5556df861cec2bbe5972a9b9102ef35b57ed8be05625e24ff473128f` |
| 测试前配置冻结 SHA-256 | `c733706662c13b20f823dd0c8c48a5d86dab15b5741d510fd9993c114a01af25` |
| 分数冻结清单 SHA-256 | `4a531e11c2b5ab2e5a3e3e57d9d74e46749a43b4b5cf116e01b3cb1053c56724` |
| 冻结分数文件数 / 行数 / 窗口数 / 完整分数项 | 24 文件 / 1212 行 / 4872 窗 / 2,567,544 项 |

数据冻结校验（本机执行，仅读取清单与 WAV，不上传 WAV）：FREEZE 中 4 个清单哈希全部匹配；101/101 个派生 WAV 存在、SHA-256 匹配清单、格式均为 16 kHz mono PCM16；101 条盲输入的顶层/行字段无任何真值字段（0 个 `expectedLabels`/`scenario`/标签泄漏）；总派生音频 29.54 MB（仅本地）。独立源组 19 个；按 split 与 group-manifest 统计无跨集组。

### 1.2 模型资产（仅复用既有获准资产；未下载/更换模型或运行时）

| 候选 | 角色 | int8 字节 | model.int8.onnx SHA-256 | 标签 CSV SHA-256 |
|---|---|---:|---|---|
| `zipformer-small-int8` | control (A0, PR #48 pinned baseline) | 27,038,066 | `69304b8a1b96bbe6b7d16c24079f0732c65faf3568a14cb82a8238c709afe76c` | `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429` |
| `ced-tiny-int8` | candidate (cost floor) | 6,133,417 | `73aa22e783115f6a4ae169b36089907e07d0fd44795595eddea9c1bfc74cc945` | `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429` |
| `ced-mini-int8` | candidate | 10,451,715 | `ff29f39f9fbe637f72535160e9d006d61d872fdab0fce838672265b9b38cf946` | `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429` |
| `ced-small-int8` | candidate | 22,626,947 | `ccb9f661014c047e5878a140eda1d816b5579a9ac32a196f062240872e32f489` | `cdd1049833c4b86127c2773ac0d14a2754b6a6d0d1798002ed5c66e699708429` |

- 标签 CSV 均为既有 AudioSet 527 类索引；`ced-base-int8` 仍因权重不完整/SHA 未固定而 **BLOCKED**，未加载、未实测。
- 许可记录沿用 R5 结论：Zipformer 为 Apache-2.0；CED 上游 mispeech Apache-2.0、转换包无 license 字段、AudioSet 标签 CC BY-SA 4.0；按主控 R8 裁定仅作隔离研究，发行前另核，不阻碍本轮，也不作法律结论；本轮无新模型/许可变更。
- 运行时：`sherpa-onnx-node@1.13.8` + `sherpa-onnx-win-x64@1.13.8`（既有本地 pin），`package-lock.json` SHA-256 `81b809d1ee530dabdaff9fd5dfe9dce2d287710f6e570894001d9a6e05210038`、`package.json` `564044ba1b728827b44ce84e57599e49aca7adb0fad5c50990dcc555e6d7ac79`；30 个运行时文件逐一 SHA-256 见 `runtime-files.json`。未安装新运行时/未下载权重。

### 1.3 主机与版本

- Windows 11 家庭中文版，Build 26100（x64）；CPU Intel Core i5-14600KF；Node v22.23.4；内存 31.79 GiB（Node 视图 20 logical CPUs；WMI 逻辑处理器计数出现异常值 2016，不影响固定 1 线程推理预算，如实记录）。
- **版本差异**：正式计划参考环境为 Node v24.22.3 x64/npm 11.19.1；本机为 Node v22.23.4。已记录差异，未将本机速度与历史 R5 速度混比；同一台机器上 4 候选 × 3 窗口公平对照。

## 2. 数据就绪度、标签支持与校准阻塞

### 2.1 源组支持（来自无真值的 group-manifest；不是测试真值）

| 类别 | calibration 独立源组 | test 独立源组 | 合计 |
|---|---:|---:|---:|
| wind | 0 | 0 | 0 |
| rain | 3 | 5 | 8 |
| water | 2 | 2 | 4 |
| speech | 1 | 2 | 3 |
| music | 1 | 2 | 3 |
| mechanical | 1 | 0 | 1 |
| **合计** | **8** | **11** | **19** |

计划 B2 的最低目标为每类 calibration ≥12、test ≥30 独立源组，test 每档受控混音 ≥60 对；实际每类均远低，且 wind 为 0、music 仅 1+2 组、test mechanical 为 0。DATA 报告已判 INSUFFICIENT，本轮未降低门槛或改变样本目标。

### 2.2 校准标签实际支持（仅校准集；执行者读取，用于校准/阈值可行性判断）

| 类别 | present | absent（可核实） | uncertain |
|---|---:|---:|---:|
| wind | 0 | 0 | 33 |
| rain | 13 | 0 | 20 |
| water | 9 | 0 | 24 |
| speech | 6 | 0 | 27 |
| music | 18 | 0 | 15 |
| other | 2 | 0 | 31 |

- 全部 33 条校准行：`reviewA=pending-human-listener-1`（33）、`reviewB=not-assigned-second-listener`（33）、`adjudication=pending-two-listener-review`（33）。
- **每个类别的 verified absent = 0**；wind 的 present = 0。按实验计划 B3.1/B3.4 与既有工具规则（precision≥0.90；校准负数 <6 或正数 <3 → null），没有任何类别可拟合合法阈值；所有候选、所有窗口的校准阈值冻结为 `null`。不得把 uncertain 当作负例，不得人为凑负数或下调阈值。
- 测试逐条标签未被执行者读取，未向评分 worker 提供真值；测试标签的听审状态与全局真值状态以 DATA 报告和主控状态为准，独立解盲/评价等待合法真值与独立角色。

## 3. 冻结协议、阈值与聚合规则（测试评分前冻结）

预注册时间：`2027-01-01T05:18:25.583952+00:00`；测试前配置冻结时间：`2027-01-01T05:20:49.820544+00:00`；测试分数冻结时间：`2027-01-01T05:25:32.906815+00:00`。预注册在首次评分（含校准评分）之前写定，测试前冻结确认未改阈值后才启动任何 test 推理。

- **固定窗口**：10 s、5 s、2 s；50% hop；末尾不足窗口按实际样本标记 `partial`，不补零；末尾重叠窗标记 `tailOverlap`；每窗口均记录实际起止/时长、覆盖与失败。
- **固定线程/预算**：1 线程；单 worker 最多 32 次 native 调用（计划累计输入 ≤320 s）、worker TTL 60 s；启动前空闲内存门槛 2 GiB；RSS 软限 512 MiB；本地无付费/云服务。
- **冻结阈值**：
  - 全部模型/类别/窗口的**校准阈值 = null**（§2.2）；CED-Tiny/Mini/Small 无任何正阈值，本轮不能产生 positive/negative 判定。
  - Zipformer-small A0 原固定对照阈值保持不变，仅作描述性对照：`wind=null, rain=null, water=0.12311965, speech=0.91589057, music=0.35380375, other=0.0047237`。不得用 A0 低分解释为无音乐/无事件。
- **冻结聚合规则**：逐行类别分数=max(各计划窗口组分数)；全窗覆盖、无跳过；`quality.ok=false` 行不得进入任何指标拟合/计分（本轮实际 0 拒绝）；`partial` 窗保留标记；真值解盲前不输出任何指标；`musicPresent` 只可能 true/null，绝不输出 false；unknown/uncertain 不转 absence。测试后未调整任何阈值、窗口、聚合或规则。

## 4. 真实 Windows 盲推理执行与覆盖

固定候选 runner `scripts/h05-r5/run-compare.mjs`（a8f8621）未修改，worker 不接收真值。由于 R6 `blind-inputs.json` 的 schema（顶层 `inputs`、行含 `split/rmsDbfs/peakDbfs`）会被固定 runner 的严格白名单拒绝（`interface-compatibility.json`），实验编排器在**本地**把它适配为四键 `h05-r5.blind-input.v1` 清单（仅 `blindId/file/sha256/durationMs`）并分块为 ≤32 计划调用的 chunk；原始 R6 清单哈希未改、原始音频未改，适配清单含本机路径故不上传。编排脚本 `run-blind-pilot.mjs` 只读取无真值清单与音频，不读取 `blind-truth.json`。

- 执行顺序：预注册 → 校准集真实推理（33 行 ×4 模型 ×3 窗口 = 396 行 / 1,524 窗）→ 测试前配置冻结 → 锁定测试集真实推理（68 行 ×4 模型 ×3 窗口 = 816 行 / 3,348 窗）→ 全量分数结构校验 → 分数哈希冻结。执行者未在测试评分前/后访问测试真值。
- 覆盖与完整性：共 24 个冻结分数文件（2 split ×4 模型 ×3 窗口），1,212 行、4,872 窗（cal 1,524 / test 3,348），其中 partial 窗 124（cal 68 / test 56），跳过窗 0，质量拒绝行 0。完整 527 维分数共 2,567,544 项（cal 803,148 / test 1,764,396），全部为有限数且 ∈[0,1]；每行元数据（candidate/threads/window）、窗口计划（start/end/partial/tailOverlap）、样本数/WAV 头、组分数=max(类内 527 分)全部核对通过；**结构异常 0**。所有 68 条 test 输入在每个（模型×窗口）下覆盖 68/68。
- Worker 生命周期：校准 60 个 worker、测试 124 个 worker（合计 184；worker 为每 chunk 独立子进程，PID 顺序复用导致 unique PID 分别 59/117，非并发复用）；全部 `complete=true`、`pidGone=true`、`exitCode=0`、`signal=null`、`killedByTimeout=false`。测试完成后查询 `node.exe` 命令行匹配 `run-compare|h05-r5|h05-r3|run-blind-pilot` 的残留进程数 = **0**。
- 硬超时负控：以 20 条校准输入子集、Zipformer-small w10、`worker-ttl-seconds=1` 实测，结果 `exitCode=null`、`signal=SIGTERM`、`killedByTimeout=true`、`pidGone=true`、`rowsScored=4/20`、`coverageComplete=false`、`complete=false`、`partialOutputDiscarded=true`、`outputErrors=["missing-rows:16"]`、无 scores 文件、elapsed 1338.1 ms；验证不完整输出不会被提升为分数文件，worker 被回收。
- 自检：候选 18/18 隔离单测（`node --test test/h05-r5-isolated-adapters.test.mjs`，exit 0，TAP 见证据 `candidate-tests-18.tap.txt`）通过；接口兼容探测结果见 `interface-compatibility.json`（R6 truth schema 被固定 evaluator 以 `truth-labels-invalid` 拒绝；适配后的四键清单被接受）。

## 5. 实际资源报告（测试集，1 线程）

| 候选 | 窗口(s) | workers | calls | 冷启 p50/max (ms) | worker 耗时 p50/max (ms) | maxRSS (MiB) | 单窗推理 p50/p90/max (ms) | RTF p50/max | 本阶段计算总耗时 (ms) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `zipformer-small-int8` | 10 | 3 | 69 | 458.8 / 468.5 | 4879 / 4911 | 293.2 | 126.28 / 132.41 / 143.36 | 0.012684 / 0.014336 | 8265 |
| `zipformer-small-int8` | 5 | 7 | 193 | 490.4 / 517.7 | 2918 / 2978 | 213.1 | 60.94 / 66.58 / 78.89 | 0.012206 / 0.015779 | 11860 |
| `zipformer-small-int8` | 2 | 21 | 575 | 477.0 / 523.6 | 1663 / 1771 | 167.3 | 25.41 / 27.69 / 37.06 | 0.012707 / 0.018528 | 14875 |
| `ced-tiny-int8` | 10 | 3 | 69 | 72.5 / 73.0 | 1386 / 1410 | 130.5 | 24.66 / 25.81 / 29.74 | 0.002469 / 0.002974 | 1625 |
| `ced-tiny-int8` | 5 | 7 | 193 | 74.0 / 82.2 | 942 / 956 | 111.7 | 12.01 / 12.52 / 13.42 | 0.002406 / 0.003058 | 2316 |
| `ced-tiny-int8` | 2 | 21 | 575 | 78.2 / 105.4 | 698 / 781 | 96.5 | 5.38 / 6.17 / 9.65 | 0.002691 / 0.004824 | 3185 |
| `ced-mini-int8` | 10 | 3 | 69 | 77.1 / 77.5 | 1610 / 1637 | 135.6 | 32.37 / 32.96 / 34.50 | 0.003244 / 0.003567 | 2100 |
| `ced-mini-int8` | 5 | 7 | 193 | 76.2 / 83.3 | 1058 / 1074 | 113.8 | 15.59 / 16.19 / 18.02 | 0.003120 / 0.003611 | 2999 |
| `ced-mini-int8` | 2 | 21 | 575 | 78.5 / 105.8 | 725 / 767 | 100.9 | 6.74 / 7.38 / 9.27 | 0.003370 / 0.004633 | 3938 |
| `ced-small-int8` | 10 | 3 | 69 | 88.2 / 89.2 | 2239 / 2259 | 150.9 | 52.19 / 53.90 / 57.42 | 0.005241 / 0.005742 | 3400 |
| `ced-small-int8` | 5 | 7 | 193 | 86.4 / 87.7 | 1371 / 1402 | 128.3 | 25.14 / 26.43 / 29.96 | 0.005031 / 0.005993 | 4848 |
| `ced-small-int8` | 2 | 21 | 575 | 90.7 / 150.4 | 900 / 1039 | 112.8 | 10.84 / 13.73 / 30.97 | 0.005422 / 0.015486 | 6703 |

校准集汇总（12 配置，详见 `resource-report.json`）：

| 候选 | workers | calls | 冷启 max (ms) | worker 耗时 max (ms) | maxRSS (MiB) | RTF max |
|---|---:|---:|---:|---:|---:|---:|
| `zipformer-small-int8` | 15 | 381 | 545.3 | 4864 | 288.4 | 0.019317 |
| `ced-tiny-int8` | 15 | 381 | 89.7 | 1401 | 124.0 | 0.005490 |
| `ced-mini-int8` | 15 | 381 | 81.3 | 1579 | 128.9 | 0.006625 |
| `ced-small-int8` | 15 | 381 | 96.8 | 2131 | 145.3 | 0.007672 |

**预算核对与缺口：**

- **线程**：全部 1 线程（固定预算）；本机逻辑核 20，未做多线程对比（历史 R5/R5-R2 已测 1/2/4 线程，本轮不重复也不混比）。
- **调用预算**：分块后单 worker 最大 calls = **32**（预算 32），未超 320 s 累计输入/60 s TTL；最长 worker elapsed = 4,911 ms（测试）/4,864 ms（校准），TTL=60 s 未触发。
- **内存**：RSS 峰值 **293.24 MiB**（Zipformer-small w10 test）< 512 MiB 软限；空闲物理内存最低 **8019.86 MiB** > 2 GiB 门槛，未触发停止条件。
- **冷启动**：全局 p50 ~84.8 ms、最大 545.3 ms（校准 Zipformer w10；测试最大 523.6 ms），低于 p95≤3 s 目标；CED 系列冷启 ~72–151 ms，Zipformer ~458–545 ms。
- **推理耗时/RTF**：10 s 窗口单窗最大 143.36 ms（p90 132.41 ms）/ RTF 0.014336，低于 500 ms / RTF 0.05 参考值；5 s 与 2 s 单窗耗时更低，但调用窗数随 hop 缩短显著增加（每模型 test calls：w10 69 → w5 193 → w2 575，约 8.3×），总计算耗时与 worker 数相应增加（例如 Zipf w10 8.3 s → w5 11.9 s → w2 14.9 s）。这是**成本/覆盖比较**，不是识别效果比较；由于指标不可计算，不能据此判断哪个窗口"胜出"。
- **窗口 hard timeout 缺口**：固定候选 runner 仅对 worker 进程实施 TTL 强杀，不在单个同步 native 窗口推理上实施独立 5 s 硬超时；本轮实测单窗最大 155.26 ms 远低于 5 s，且 TTL=1 s 负控证明 worker 强杀/回收/丢弃 partial 生效，但**"单窗 5 s 独立硬超时"未被固定 runner 独立强制执行**，作为框架缺口保留，不宣称该项 PASS。若后续需要该门禁，应在下一获准候选/实验中补可观测的单窗隔离或明确预算表述。
- **异常退出/残留**：0 超时、0 非零退出、0 非预期信号；184/184 worker PID 已退出；最终残留匹配进程 0；父协调器 RSS 净增长峰值 < 1 MiB（仅记录，不据此推断无泄漏；行级 native 增长需依赖 worker 轮换，符合既有设计）。**本轮未做崩溃注入/段错误/磁盘写满等真实异常注入**（仅超时负控与候选单测覆盖），列为后续独立验收前待办。

## 6. 无真值描述性结果（不是 precision/recall/AP，不是模型排名）

### 6.1 原始组分数分布（测试集，10 s 行级 max-over-windows；p50/p90/max）

| 候选 | wind | rain | water | speech | music | other |
|---|---|---|---|---|---|---|
| `zipformer-small-int8` | 0.0020/0.0190/0.1091 | 0.0009/0.7480/0.9074 | 0.0004/0.0828/0.8758 | 0.0065/0.9980/0.9998 | 0.0292/0.8902/0.9730 | 0.0004/0.0437/0.2060 |
| `ced-tiny-int8` | 0.0012/0.0590/0.1772 | 0.0000/0.4210/0.7937 | 0.0033/0.2216/0.3365 | 0.0161/0.8377/0.8896 | 0.0270/0.3977/0.7263 | 0.0006/0.0162/0.0359 |
| `ced-mini-int8` | 0.0023/0.0770/0.1855 | 0.0003/0.4585/0.8081 | 0.0024/0.1261/0.2494 | 0.0197/0.8264/0.8840 | 0.0199/0.4183/0.6843 | 0.0004/0.0105/0.0732 |
| `ced-small-int8` | 0.0013/0.0719/0.1540 | 0.0016/0.5150/0.7924 | 0.0013/0.1620/0.2493 | 0.0151/0.8495/0.9160 | 0.0237/0.3678/0.7467 | 0.0003/0.0033/0.0244 |

（5 s / 2 s 与全部窗口分数分布见 `score-descriptive.json`；所有 527 维完整分数已 gzip 冻结于 `full-scores/`，解压后 SHA-256 与 `frozen-scores-sha256.json` 一致。）  
这些是无标签原始分数描述；**不能**从高分/低分推断有无音乐或类别识别正确率，低 music 分数绝不表示"无配乐"。

### 6.2 固定 A0 Zipformer 描述性阈值越过/未确认率（无真值，仅操作层）

| 数据集 | 类别 | A0 阈值 | 行级越过阈值数 | 越过率 Wilson 95% CI | 未确认/unknown 行数（比例） |
|---|---|---:|---:|---:|---:|
| calibration (33 rows) | wind | `None` | — (threshold null) | — | 33/33 (100.0%) |
| calibration (33 rows) | rain | `None` | — (threshold null) | — | 33/33 (100.0%) |
| calibration (33 rows) | water | `0.12311965` | 16/33 | 0.3250–0.6478 | 17/33 (51.5%) |
| calibration (33 rows) | speech | `0.91589057` | 6/33 | 0.0861–0.3439 | 27/33 (81.8%) |
| calibration (33 rows) | music | `0.35380375` | 18/33 | 0.3799–0.7016 | 15/33 (45.5%) |
| calibration (33 rows) | other | `0.0047237` | 20/33 | 0.4368–0.7532 | 13/33 (39.4%) |
| test (68 rows) | wind | `None` | — (threshold null) | — | 68/68 (100.0%) |
| test (68 rows) | rain | `None` | — (threshold null) | — | 68/68 (100.0%) |
| test (68 rows) | water | `0.12311965` | 21/68 | 0.2117–0.4264 | 47/68 (69.1%) |
| test (68 rows) | speech | `0.91589057` | 18/68 | 0.1745–0.3801 | 50/68 (73.5%) |
| test (68 rows) | music | `0.35380375` | 34/68 | 0.3844–0.6156 | 34/68 (50.0%) |
| test (68 rows) | other | `0.0047237` | 38/68 | 0.4408–0.6705 | 30/68 (44.1%) |

- 上表只统计 Zipformer-small 在**原固定 A0 阈值**下的行级 max 分数是否达到阈值；**未与任何真值比较**，不是 precision/recall/accuracy，也不是"模型知道了什么"；wilson CI 只描述越过比例的操作不确定性。
- **CED-Tiny/Mini/Small 在校准阈值冻结为 null 条件下，全部 9 个（3 候选×3 窗口）配置对 101 行均为未确认/unknown（100% 无正判定）**；这不是模型"认为无音乐"，也不是模型失败率，只是无合法阈值可用，任何正/负判定都未被授权。
- A0 下 wind/rain 阈值原为 null，因此所有行在这两类均保持未确认/unknown（100%），**不得**转成 absent/无事件。music 未越过 A0 阈值的行同样保持未确认，**不得**转成无配乐事实。
- 这些操作层未确认率不是任务第 8 项的真值语义 unknown 比例；后者因缺少有效真值与独立解盲而**不可计算**。

## 7. 为何不能输出有效指标、独立解盲与复算状态

1. **真值无效/未完成**：全部校准标签 `reviewA` 待人类第一听审、`reviewB` 未分配、`adjudication` 待双人仲裁；校准每类 verified absent=0、wind present=0；DATA 报告明确"本清单不构成盲测就绪"。在此状态下，任何 precision/recall/AP 都会把 uncertain 当负例或伪造正例，违反"任何 unknown 不得转成无配乐事实"和"不降低样本门槛"。
2. **数据量不足**：19 个独立源组（test 11、cal 8），wind 0、music test 2；远低于计划 B2 每类 cal≥12/test≥30 与每档 60 pair；即便强行算点估计，置信区间极宽，不能支撑模型通过或胜出结论，更不能支撑"无配乐/无音乐"生产结论。
3. **接口不兼容**：R6 `blind-truth.json` 只有 `classTruth/groundTruthSource/reviewA/B/adjudication` 等，无固定 evaluator 所需的 `expectedLabels` 与 `scenario`；固定 evaluator 在 synthetic schema 探测即以 `truth-labels-invalid` 拒绝。独立评价必须由独立角色在获准后使用明确、经审的记录适配器（例如仅把 present 映射为正、不确定保留 unknown、不把 uncertain/absent 混淆）并重新冻结；不能直接运行原 evaluator 生成"指标"。
4. **角色分离未满足**：本轮仅评分执行者，未附独立解盲/复算角色；执行者未读取测试真值，测试真值仍仅本地保存，未上传 GitHub、未进入评分清单/worker。需要主控另行安排独立角色在分数哈希已冻结的前提下解盲、独立复算；**若后续真值/听审或样本变化，应视为新版本数据，不得回写本轮阈值或把本轮测试当独立确认集**。
5. **样本支持数汇总**：校准各类 present/absent/uncertain 见 §2.2；测试无真值标签支持数未由执行者读取，只能给出来源组支持（§2.1：test 组 rain5/water2/speech2/music2/wind0/mechanical0）。不存在可报告的"每类测试正例/负例数"经核实值；任何后续独立评估应随表给出 n、unknown 数和 Clopper-Pearson/Wilson 区间（并声明 n 远低于原计划时只能 provisional）。
6. **结论边界**：本轮真实数据只证明：固定工具链可在预算内完成真实 Windows 盲推理并冻结完整分数；**不证明**任何模型达到风/雨/水/音乐/语音/混合场景的精度/召回门槛，不证明弱背景音乐/短时音乐可检出，不证明无音乐可靠，不批准 T05/生产接入。

## 8. 下一步（供主控/所有者裁定；本轮不擅自执行）

1. 由主控安排**独立解盲/复算角色**（不得为本次评分执行者）：先核分数冻结 SHA、数据冻结 SHA 与测试真值哈希，再在受控本机解盲；若使用 R6 真值，须采用经审的 schema 适配并保留 uncertain/unknown 语义，禁止把 uncertain 计入负例；独立复算须给出各指标的定义、支持数、unknown 率与区间，并明确 n 不足时仅 provisional。
2. **补数据与听审**：R4-H05-R6-DATA-R2 优先补 wind 真实源、补音乐/语音/其他组数与受控混音档，完成两位人类独立听审与冲突仲裁后重新冻结真值；不得用本轮冻结测试集反复调阈值。
3. 在获准的新候选/新冻结数据上再验单窗 5 s 独立硬超时与真实崩溃/强杀/重放负例，并保持单 worker/1 线程/资源上限；当前不研发生产接入。
4. 主控更新全局状态时请以本报告及证据 SHA 为准；本轮不修改 `management/status`、不合并、不部署、不放行 T05/T07。

## 9. 证据索引（脱敏，全部随分支提交）

目录：`docs/testing/evidence/r4-h05-r6-win-20270101/`

| 证据文件 | 内容 |
|---|---|
| `pre-registration.json` | 评分前预注册：固定输入/候选/模型/运行时/数据指纹、校准支持计数、冻结窗口/预算/阈值决策 |
| `config-freeze-before-test.json` | 校准评分后、测试评分前的配置冻结与校准分数哈希 |
| `data-readiness.json` | 数据就绪度：分组支持、校准标签支持、计划目标差距（无测试真值内容） |
| `candidate-tests-18.tap.txt` | 固定候选 18/18 隔离单测 TAP 输出 |
| `interface-compatibility.json` | 合成 schema 兼容探测（不读取真实真值） |
| `frozen-scores-sha256.json` | 24 个完整分数文件的行/窗/完整分数项计数、SHA-256 与 0 结构异常清单 |
| `full-scores/` + `full-scores-index.json` | 24 个完整 527 维逐窗分数 JSONL 的 gzip（确定性 mtime=0，约 5.75 MiB）及压缩/解压 SHA-256；不含真值与原始音频 |
| `resource-report.json` | 校准/测试分 candidate×window 冷启、耗时、RSS、RTF、worker 退出、空闲内存、预算核对、TTL 硬超时结果 |
| `score-descriptive.json` | 无真值原始分数分布与逐窗计算耗时/RTF 分位数（测试与校准） |
| `fixed-a0-descriptive.json` | Zipformer A0 固定阈值下的未确认/越阈值描述统计（明确非 accuracy/precision/recall） |
| `timeout-test-summary.json` / `timeout-test-stdout.log` | TTL=1 s worker 强杀、partial 丢弃、PID 回收负控 |
| `calibration-run.log` / `test-run.log` / `analyze.log` | 本地执行/合并与校验日志（已脱敏，无本机路径） |
| `worker-runs.jsonl` | 184 个 worker 的逐次退出/覆盖/资源记录（已脱敏，无路径、无真值） |
| `runtime-files.json` | 30 个既有运行时文件 SHA-256 清单 |
| `tools/run-blind-pilot.mjs` / `tools/analyze_scores.py` | 实验编排器与无真值分数校验/描述脚本（路径由环境变量提供，无硬编码本机路径、不读真值） |
| `SHA256SUMS.txt` | 本证据目录全部文件（除自身）SHA-256 清单 |

固定工作依据与回退：候选 `a8f8621` 原工作树只读未改；实验只新增本地 `experiment/`（脚本/适配清单/分数/证据）；回退为移除实验产物/停止任何本地进程，不涉及产品代码、生产、B 站或 QQ。所有原始 WAV、原始来源文件、blind-truth.json 均仅留本机，未上传 GitHub。本报告与脱敏证据的远端提交 SHA 见最终交付回执与分支 `r4-h05-r6-win-evidence-20270101`。
