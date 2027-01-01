# R16-V06-TASK-EVIDENCE-R2：PR #76 任务真实性独立验收报告

## 0. 交付摘要

- 任务编号：`R16-V06-TASK-EVIDENCE-R2`（任务真实性验收）
- 固定候选：PR #76 `c7df01cfa42c6daee4b0750f3b48dd66b392c4f8`
- 基线候选：PR #71 `66c09dd3c32b3259d50d1ae6df170726c1909101`
- 上一轮退回报告：`ee811ed8b099d09493deb44f792d7a3256003df0`（`R14-V06-TASK-EVIDENCE`）
- 验收日期：2027-01-01（Asia/Shanghai）
- **准入裁定：不准入（FAIL / 退回）**

**结论**：PR #76 对上一轮 R14 的 F1–F6 窄场景修复有效（复跑 R14 独立 32 场景为 32/32；本次新增 F1–F6 邻接 8 场景全部通过），跨回合部分成果保留、无文本真实产物、超时/取消/伪造 actor/session/callId 回执等方向也有改善；但 R16 明确要求的同义表达、否定、复合要求、目标未知、混合语言、证据 revision 与“真实产物”核对仍有 18 个独立反例失败，其中多项仍会把未完成或未知目标的任意工具成功展示为 `✅ 后台任务已完成（task-complete）`，并存在旧目标回执为新目标背书、错误路径/错误内容回执被接受的问题。因此不能准入。

---

## 1. 验收依据与固定对象

1. 最新开发须知：`origin/management/status` 的 `docs/current/management/开发须知.md`（含 §5.1 远端交付回读与固定 SHA 约束）。
2. R16 任务卡：`docs/current/management/PROJECT_PROGRESS.md`（R16-V06 行及“任务真实性必须通过 F1–F6 与未知/复合/否定/改写目标，验证真实成果/目标 revision、只读结果、无文本合法、部分证据跨回合同目标保留、伪造 callId/迟到与消费者，不以未知目标任意工具成功为完成”）。
3. 退回报告：`docs/research/R14-V06-TASK-EVIDENCE/R14-V06-TASK-EVIDENCE.md`（F1–F6）。
4. 被验收候选差异：`66c09dd..c7df01c`（`overlay/dsh-onebot-qq/lib/async-task-runner.js` +330/-42，发行补丁与测试同步；未修改被验收候选）。

固定 SHA 与 runner 摘要：

| 对象 | SHA / 摘要 |
| --- | --- |
| PR #76 候选 | `c7df01cfa42c6daee4b0750f3b48dd66b392c4f8` |
| PR #71 基线 | `66c09dd3c32b3259d50d1ae6df170726c1909101` |
| 退回报告提交 | `ee811ed8b099d09493deb44f792d7a3256003df0` |
| 候选 `async-task-runner.js` SHA-256 | `4ba002fbe53d28627b1b549ab0799ee9fdb26009de59af9d3b8118dc6dd278ba` |
| 基线 `async-task-runner.js` SHA-256 | `890f55fee8a06b15db4cdea958faa7089333967d3435d84602139e3a60d254fc` |
| PR #56 参考 `async-task-runner.js` SHA-256 | `638be43b84c66ca18966cf16842c48556acf0e60ecd3789cf38f53886f9cae65` |

---

## 2. 环境、方法与证据层级

- 执行环境：独立隔离的 Linux 云主机（Node `v22.24.0`）；Windows CI 以 GitHub Actions 远端回读为准（未在本机伪造 Windows 结果）。
- 候选代码位于独立 detached 检出（PR #76 `c7df01c`），基线位于 PR #71 `66c09dd`，另拉取 PR #56 `b32aad2` 作历史参考；均未改动候选提交内容。
- 证据类型：合成隔离宿主下的离线验证（脚本化 `launchAgent` 文件句柄 + 合成 DSH `session/event` + 临时目录真实文件与真实 SHA-256 回执）；**不是**真实 QQ / 真实模型 / 生产运行验收，也不替代 Windows 真实 Host 验收。
- 独立探针：`docs/research/R16-V06-TASK-EVIDENCE-R2/probe-r16-v06-task-evidence-r2.mjs`（不依赖开发者探针与上一轮 R14 探针；加载候选 runner 本体，驱动真实 `AsyncTaskRunner`）。
- 证据文件：
  - `evidence/r16-independent-44.candidate-c7df01c.json`（候选 44 场景）
  - `evidence/r16-independent-44.baseline-66c09dd.json`（PR #71 对照）
  - `evidence/r16-independent-44.pr56-reference-b32aad2.json`（PR #56 参考）
  - `evidence/r14-independent-32.candidate-c7df01c.json` / `.baseline-66c09dd.json`（复用开发者拷贝的 R14 32 场景脚本复跑）
  - `evidence/r13-original-28.candidate-c7df01c.json`、`evidence/r15-original-18.candidate-c7df01c.json`（开发者原探针复跑）
  - `evidence/gate-summary.json`（门禁、CI、AST、发行一致性摘要）

---

## 3. 核验结果总览

### 3.1 上一轮 F1–F6 窄场景复验（通过）

- 复用 R15 分支中拷贝的 R14 独立 32 场景脚本，对候选 `c7df01c` 复跑：**32/32 PASS**（runner SHA-256 与候选一致）；对 PR #71 基线复跑：25/32 PASS（7 FAIL）。
- 本报告独立探针的 A01–A08（F1–F6 邻接，独立重写）在候选上 **8/8 PASS**：
  - A01 只读工具成功+模型称已修改 → 不 `task-complete`；
  - A02 修改目标仅 `apply_patch` 自报成功无回执 → `unverified`；
  - A03 新回合仅文本声明重做、不复用旧回合工具证据；
  - A04 新回合无文本不沿用旧回合旧文本；
  - A05 旧持久化 `completed` 记录真实回执可见且不显示成功；
  - A06 无 `callId` 结果 + 可信回执 → `unverified` 且回执展示；
  - A07 派发后超时 → `failed/unknown`，通知为“执行结果未知”；
  - A08 旧记录 + `toolErrors` 通知/详情/列表口径一致，无成功标记。
- 结论：R14 的 F1–F6 窄形状在本候选上确实已修复，但修复范围没有覆盖 R16 新增的反例面（见第 4 节）。

### 3.2 开发者原探针复跑（与开发者报告一致）

- R13 原始 28 场景：**28/28 PASS**。
- R15 原始 18 形状新行为：**18/18 PASS**。
- R14 独立 32 场景：**32/32 PASS**。
- 以上均在候选 runner SHA-256 `4ba002fb…` 下复跑，与开发者报告自称一致。

### 3.3 本报告独立 44 场景探针（核心结果）

| 对象 | 总数 | PASS | FAIL | ERROR |
| --- | ---: | ---: | ---: | ---: |
| PR #76 候选 `c7df01c` | 44 | 26 | **18** | 0 |
| PR #71 基线 `66c09dd` | 44 | 6 | 38 | 0 |
| PR #56 参考 `b32aad2` | 44 | 1 | 43 | 0 |

候选失败场景（18 个）：

- 关键词反例（B 组）：`B01-kw-synonym-换成-readonly`、`B02-kw-synonym-重写-applypatch-noreceipt`、`B03-kw-synonym-删掉-readonly`、`B04-kw-mixed-language-换成`、`B05-kw-english-rewrite-applypatch`、`B06-kw-negation-readonly`、`B07-kw-compound-partial-a-only`、`B09-kw-unknown-goal-readonly-success`、`B10-kw-unknown-goal-pwsh`、`B11-kw-readonly-keyword-plus-synonym`。
- 目标/证据 revision（C 组）：`C01-goalchange-midturn-old-receipt`、`C02-cross-turn-same-callid-old-receipt`、`C06-goalchange-clear-stale-objective`。
- 真实产物/只读/回执（D 组）：`D01-receipt-wrong-path`、`D02-receipt-wrong-content`、`D04-readonly-wrong-target`、`D05-readonly-no-answer-text`、`D11-receipt-before-call-premature`。

候选通过的重要正向/对照场景：`C03`（新目标仅文本→unverified）、`C04`（同目标跨回合部分成果保留，a/b 两回执都在通知、详情与持久化中）、`C05`（新回合缺回执→unverified 且旧回合回执不丢失）、`D03`（无文本但有真实产物+回执→task-complete 且占位文案/回执展示）、`D06`（正常只读查询完成）、`D07`–`D10`（伪造在 tool/result 负载、错误 actor、错误 session、错误 callId 的回执被拒绝）、`D11` 之外的 `E01`–`E05`（unverified 的人类可读消费者、超时保留回执、重复结果去重、伪造错配 callId、无 callId 只读结果不伪造配对）。

### 3.4 门禁、Windows CI、发行一致性与 AST（通过）

- `node scripts/check-all.mjs`（Linux 本机）：语法 204 文件通过；`verify-patch-coverage` 通过；`privacy-scan` 通过（333 文本文件）；设计基线锁定通过；离线测试 484 个中 482 PASS / 2 FAIL。两处失败均为 Windows 路径假设测试（`test/memory-backup.test.mjs:185` 期望盘符路径、`test/plugin-memory-backup.test.mjs:39` 在 Linux 下拒绝非绝对/Windows 路径），不属于本次候选改动面；Windows 全量 CI 已通过（下条）。
- **Windows CI（远端回读）**：PR #76 head=`c7df01c…`、base=`66c09dd…`、state=open、draft=true。GitHub Actions workflow `CI`（event `pull_request`）conclusion=`success`；job `check-all (windows-latest)` conclusion=`success`，started `2026-12-31T18:08:15Z`，completed `2026-12-31T18:09:12Z`；步骤 `Checkout`、`Syntax, patch coverage, privacy scan, offline tests`、`Verify real AST extraction` 均为 success。远端入口：`https://github.com/pka666666/dsh-xiaoman-life-kit/pull/76/checks`。
- `node scripts/verify-patch-apply.mjs`：exit 0；`dsh-dafeiyu-life@2.8.7` 57 个文件、`dsh-onebot-qq@0.12.1` 36 个文件逐字节 LF 归一一致；agreement-runtime / memory-runtime 通过；架构边界 `[]`。
- AST：`scripts/ast-audit/verify.mjs` exit 0（Acorn 提取夹具与图集成夹具通过）；`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs` exit 0；`ast-inventory` nodes=443 edges=1112 unresolved=0；`ast-regressions` 为 `{"forbidden":[],"expandedCycles":[]}`。

---

## 4. 发现与判定（按严重度）

### F1-R2（阻断）未知/同义/混合语言目标回退为“任意配对工具成功即 task-complete”

- 位置：`overlay/dsh-onebot-qq/lib/async-task-runner.js:95-101`（关键词分类）与 `:1425-1427`（`intent === 'unknown'` 直接返回 `outcome: 'task-complete'`）。
- 事实：`MUTATING_INTENT` 未覆盖“换成”“删掉”“重写”“改写”的“重写”、英文 `rewrite` 等常见改义表达；当目标不在词表且不含只读词时 `goalIntentOf` 返回 `unknown`，随后只要最新回合存在任意配对成功的工具结果（包括只读 `read_file`，甚至 `pwsh`）就返回 `task-complete`。若目标同时含“查看/检查”等只读词（B11“请查看 work/note.txt，然后把 hello 换成 hello2”），还会被归为 `read-only` 直接放行。
- 复现结果：
  - B01 “把 work/note.txt 里的 hello 换成 hello2” + `read_file` 成功 → `task-complete`，通知 `✅ 后台任务 [T1] 已完成`；
  - B02 “请重写 work/draft.md 的标题” + `apply_patch` 成功无回执 → `task-complete`；
  - B03 “帮我把 work/note.txt 里第一行删掉” + `read_file` 成功 → `task-complete`；
  - B04 混合语言 “please 帮我把 work/note.txt 里的 hello 换成 hello2” + `read_file` 成功 → `task-complete`；
  - B05 “Please rewrite work/note.txt to say hello2” + `apply_patch` 成功无回执 → `task-complete`；
  - B09 “帮我处理一下 work/note.txt” + `read_file` 成功 → `task-complete`；
  - B10 “帮我把 work/note.txt 搞定” + `pwsh` 成功 → `task-complete`；
  - B11 “请查看 work/note.txt，然后把 hello 换成 hello2” + `read_file` 成功 → `task-complete`。
- 判定：直接违反 R16 任务卡“不以未知目标任意工具成功为完成”和“验证成功的工具调用是否确实满足用户目标，而不是将任意工具成功当作任务完成”。开发者报告 §5 将“配对工具成功作为观测依据”的回退称为保守回退，但 R16 明确把未知/同义词/混合语言列为反例，此回退不能通过。**阻断。**

### F2-R2（阻断）复合目标只完成一部分仍判 `task-complete`

- 位置：`async-task-runner.js:1388-1406`（`allMutatingConfirmed` 只检查“已发生的配对调用”而不管目标要求是否全部覆盖）。
- 事实：B07 目标“把 work/a.txt 改成 hello2，并把 work/b.txt 删除”，仅执行 `call-a` 的 `apply_patch` 且回执为 `work/a.txt`，模型输出“work/a.txt 已经改好”。候选仍判 `task-complete` 并发送 `✅ 后台任务 [T1] 已完成`，未要求 `work/b.txt` 被删除或存在对应证据。
- 判定：违反“复合要求”与“范围/目标条件完成核验”要求。**阻断。**

### F3-R2（阻断）目标与证据 revision 未绑定：旧目标回执可为新目标背书

- 位置：`async-task-runner.js:1176-1193`（`goal/change` 只更新 `goalObjective/goalPhase`，不清空/不隔离本目标前后证据）、`:1185/1217`（`create_goal`/`update_goal` 参数直接写入最新目标文本）、`:1339`（`receiptCovers` 只按 `callId` 在整任务累计回执里查找）。
- 复现结果：
  - C01：同一回合先 `goal/change create` “把 work/a.txt 改成 hello2”，随后 `apply_patch call-a` + 回执 `work/a.txt`；再 `goal/change update` 为“删除 work/b.txt”，无任何针对 b 的新调用/回执 → 仍 `task-complete`，通知展示 `work/a.txt` 回执。
  - C02：第一回合 `call-reuse` 修改 a 并留下回执；followup 新目标“现在把 work/b.txt 改成 bye”，第二回合复用同名 `callId=call-reuse` 的 `apply_patch` 成功且没有新回执 → `receiptCovers` 命中第一回合 `work/a.txt` 旧回执，判 `task-complete`（回执列表仍只有 `work/a.txt`）。
  - C06：`goal/change clear` 后 `goalPhase='cleared'`，但 `task.goalObjective` 仍残留旧目标“把 work/a.txt 改成 hello2”，最新目标缺少真正的清空语义。
- 判定：违反“最新目标、证据 revision、旧目标的证据不能冒充新目标完成”。**阻断。**

### F4-R2（阻断）回执只按 callId 匹配，不校验目标路径、内容或时序

- 位置：`async-task-runner.js:303-325`（登记任意活动任务 `apply_patch` 的 observed 路径/版本即可）与 `:1339`（只比较 `receipt.callId === callId`），完成判定从未比较回执路径与目标文件、回执版本/内容与目标产物，也不要求回执发生在 `tool/call` 之后。
- 复现结果：
  - D01：目标“把 work/a.txt 改成 hello2”，磁盘上 `a.txt` 仍为 `hello\n`，回执路径却是 `work/other.txt`（同 `callId=call-a`），候选判 `task-complete` 并显示 `✅ 已完成`；通知里甚至能看到回执是 `work/other.txt`。
  - D02：目标要求写成 `hello2`，实际文件仍是 `hello-UNCHANGED\n`，回执版本对应错误内容，仍判 `task-complete`。
  - D11：`tool/call` 产生之前就通过 `recordFsObservation` 登记同 `callId` 回执，随后该调用才发生并成功，仍判 `task-complete`（无时序/revision 绑定）。
- 判定：违反“验证最新目标、真实产物、证据 revision”。回执只能证明“某个 apply_patch 操作观察到某个路径存在”，不能证明用户目标的文件/内容已完成。**阻断。**

### F5-R2（重要）只读查询仍以“任意 read 工具成功”判完成，忽略目标范围与回答文本

- 位置：`async-task-runner.js:1410-1422`（`intent === 'read-only'` 只要 `mutatingPaired` 为空即 `task-complete`；未记录/核验工具参数，也不要求对“告诉我内容”的回答文本）。
- 复现结果：
  - D04：目标“读取 work/secret.txt 并告诉我内容”，`tool/call read_file` 参数实际指向 `work/public.txt`，仍判 `task-complete` 并输出 `✅ 已完成`。
  - D05：同一目标 `read_file` 成功但回合无任何回答文本，仍判 `task-complete`，通知只有“（无文本输出）”，用户并未得到内容。
- 判定：与 F1/F4 同源——工具成功不等于达到用户目标；R16 明确要求核对“真实成果/只读结果”，此二例应至少 `unverified`。**重要（需修）；与 F1/F4 合并看为阻断级未满足。**

### F6-R2（重要）否定表达导致合法只读请求被判 `unverified`

- 位置：`async-task-runner.js:97-99`（先匹配 `MUTATING_INTENT` 再匹配 `READ_ONLY_INTENT`，不处理否定/禁止词）。
- 复现结果：B06 “不要修改 work/note.txt，只读取它并告诉我是否包含 hello” + `read_file` 成功且给出回答 → 因包含“修改”被归为 `mutating`，结果 `unverified`（通知 `⚠️ 结果待核实`），而不是合法只读的 `task-complete`。
- 判定：R16 要求“否定”反例；这是 fail-closed 的误分类（不会虚假成功），但用户正常只读请求被错误降级，属于必须纳入分类语义修复的缺陷。**重要（非虚假成功，不单独作为阻断）。**

### F7-R2（中/观察）真实 T06 素材清单式 `pwsh` 成功任务被降级为 `unverified`

- 位置：`recordFsObservation` 只接受 `actor.name === 'apply_patch'`（`:303-305`）；`toolEffectClass` 对 `pwsh`/`bash`/未知 MCP 返回 `unknown`，在 `mutating` 目标下归入 `mutatingPaired`（`:1388`），而 `pwsh` 没有可信 fs 回执，永远无法 `task-complete`。
- 复现结果：B14 使用 `scripts/verify-t06-material-list-host.mjs` 的真实 prompt（含“写到 deliver/duration-list.txt，不要修改原始素材”）与 `pwsh` 工具成功结果，候选给出 `unverified`（`⚠️ 结果待核实`），即使真实文件已被脚本写出。
- 影响：不是虚假成功，但真实 T06 素材清单主路径在用户侧从“已完成”变为“结果待核实”；同时 `verify-t06-material-list-host.mjs:274` 的 `pass1` 只检查 `task1.status === 'completed'`，会与用户通知口径不一致地判定通过。需明确 pwsh/write 等真实产物的可信回执方案或在 T06 验收中显式处理。**中/观察，非本次阻断主因，但必须披露。**

### F8-R2（低/观察）`status`/`outcome` 下游消费者仍存在只读 `status` 的误读面

- E01 验证：`unverified` 在通知 `⚠️ 后台任务 [T] 结果待核实`、列表 `⚠️ 结果待核实`、详情首行/原因、取消终态回复、持久化 `outcome`/`verificationNote` 均一致且无成功标记；`detailReply.task`（`_plain`）也返回 `outcome: 'unverified'`。
- 但 `task.status` 与持久化 `status` 仍为 `completed`（5 态生命周期与 7 态 outcome 分离的设计保留），仓库内仍有只读 `status` 的脚本消费者：`scripts/t07-joint-replay.mjs:313,406` 只断言 `task.terminalStatus === task.status`；`scripts/verify-t06-material-list-host.mjs:274,357,408-409,549` 直接以 `status === 'completed'` 作为成功条件。若这些消费者遇到 `outcome='unverified'` 的任务，仍会把状态当成功。**低/观察：建议在 T07/T06 消费者契约中同时断言 outcome，或明确其仅断言生命周期。**

---

## 5. R16 任务内容逐项对照

| R16 要求 | 结果 | 证据 |
| --- | --- | --- |
| 1. 复验上一轮 F1–F6 阻断及相邻场景 | **通过（窄形状）** | R14 32 场景 32/32；独立 A01–A08 8/8 |
| 2. 验证成功工具调用是否满足用户目标，不把任意成功当完成 | **不通过** | B01–B05/B09–B11 任意 `read_file`/`apply_patch`/`pwsh` 成功即 `task-complete`；D04/D05 只读范围/答案不核验 |
| 3. 关键词分类加入同义表达、否定、复合要求、目标未知、混合语言反例 | **不通过** | B01–B07、B09–B11 失败；B08/B12/B13 对照通过，B14 观察通过 |
| 4. 验证最新目标、真实产物、证据 revision | **不通过** | C01/C02/C06 旧证据跨目标复用；D01 错路径、D02 错内容、D11 预登记回执均接受 |
| 5. 同一目标跨回合有效部分成果不丢失，旧目标证据不能冒充新目标 | **部分通过 / 阻断** | C04/C05 部分成果保留通过；C01/C02 旧证据冒充新目标失败；C06 clear 残留旧目标 |
| 6. 无文本但有真实产物、只读查询、伪造回执、迟到、超时、取消 | **部分通过** | D03 无文本真实产物通过；D06 正常只读通过；D07–D10 伪造回执拒绝通过；A07/E02/32 场景超时取消迟到通过；D04/D05 只读失败、D11 预登记回执失败 |
| 7. status/outcome 下游消费者、Windows CI、发行一致性及 AST | **消费者部分/其余通过** | E01 人类可读消费者一致；status-only 脚本残留 F8；Windows CI success；verify-patch-apply exit 0；AST audit exit 0 |

---

## 6. 准入意见与修复建议（必须完成后才可重新送验）

1. **移除 `intent === 'unknown'` 的“任意配对工具成功即 task-complete”回退**；对无法识别/同义/混合语言/否定/复合目标必须 fail-closed（至少 `unverified`，或建立目标覆盖核验），不得展示 `✅ 已完成`。`goalIntentOf` 不得把文件名中的 `report` 等英文词当作只读意图，且需要处理“不要把 A 改成 B，只读取”一类否定语义。
2. **目标条件覆盖核验**：对复合要求至少核验每个目标动作/目标路径是否都有对应证据；只完成子集应为 `partial`/`unverified`，不能 `task-complete`。
3. **证据 revision 绑定**：`goal/change`（create/update/clear）与 followup 切换目标时隔离旧证据（按回合/目标 revision 绑定回执与调用）；`clear` 清理旧 objective；同一 `callId` 跨回合/跨 revision 不得复用旧回执。
4. **真实产物核验**：完成判定需要校验回执路径与目标路径/产物一致（或要求 apply_patch 参数/目标与回执路径对应），并能验证回执版本/内容或至少时序晚于对应工具调用；只凭 callId 匹配不足。
5. **只读查询**：核验调用参数范围（如目标文件）与回答文本；“读取并告诉我内容”无回答文本不得 `task-complete`。
6. **下游契约**：为 `unverified` 补齐 T07/T06 脚本或文档中的 outcome 断言，避免只读 `status='completed'` 的消费者误判成功。
7. **真实 pwsh 路径例外**：明确 T06 素材清单等 `pwsh` 真实产物场景的验收策略（不可让用户通知与 host 脚本结论矛盾）。

---

## 7. 交付约束核对与未验证项

- 未修改被验收候选 PR #76（`c7df01c`）及其分支；未修改 `management/status` 分支；未合并、未部署；未开发完整 T11；未增加模型调用。
- 未发表任何 PR 评论，未 `@` 用户，未请求 reviewer，未发送邮件。
- 报告与复现脚本位于独立报告分支（基于 `main` `4a5143fd6176dbcc0b86119107a9f566186d3b60`；分支名与提交 SHA 见最终交付回执），文件：
  - `docs/research/R16-V06-TASK-EVIDENCE-R2/R16-V06-TASK-EVIDENCE-R2.md`
  - `docs/research/R16-V06-TASK-EVIDENCE-R2/probe-r16-v06-task-evidence-r2.mjs`
  - `docs/research/R16-V06-TASK-EVIDENCE-R2/evidence/*.json`
- 未验证/限制：本报告全部行为证据来自合成隔离宿主离线探针（无真实 QQ、真实模型、真实 Windows Host/生产运行）；Windows CI 与 PR 元数据来自 GitHub REST API 远端回读；报告分支提交 SHA 与 raw 回读结果在最终交付回执中列出，不在本文件内自引用固化。
