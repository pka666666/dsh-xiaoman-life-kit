# R18-D09-CONTEXT-R3｜QQ 上下文收尾修复（隔离 Draft 候选）

- 任务编号：`R18-D09-CONTEXT-R3`
- 会话名称：`R18-D09-CONTEXT-R3｜QQ上下文收尾修复`
- 日期：2027-01-02
- 固定开发基线 PR #80 head：`4de33be04d5559d7aacbbd5c75ae373e1c668edd`（`codex/r16-d09-context-r2-20270101`）
- 独立退回报告：`f7fe68b6c86e3f4616ff5f7fbcb8267ac3049d73`（`codex/r17-v09-context-r2-20270102`，R17 独立验收 27 项 22 PASS / 5 FAIL）
- 候选分支：`codex/r18-d09-context-r3-20270102`（从固定基线 `4de33be...` 切出，独立 Draft PR）
- 范围：仅修复本轮 5 项失败及身份来源/旁路缺陷，同步发行补丁、回归测试与证据；**不正式开放 T09，不合并，不部署，不改 `management/status`，不增加模型调用，不接入真实 QQ**。所有测试、探针与样本均为合成数据，零网络、零模型调用。

## 1. 结论摘要

| 验证项 | 固定基线 `4de33be...` | 候选工作树 |
|---|---|---|
| R17 独立验收探针（27 项，原 fixture 未改） | **22 PASS / 5 FAIL**（RED，与退回报告一致） | **27 PASS / 0 FAIL**（GREEN） |
| R15 原独立验收探针（27 项，原 fixture 未改） | 27 PASS / 0 FAIL | **27 PASS / 0 FAIL**（保持） |
| 新增 R18 回归测试 `test/r18-d09-group-context-r3.test.mjs`（10 项） | — | **10 PASS / 0 FAIL** |
| `scripts/check-all.mjs`（Linux 云主机） | — | 语法/补丁覆盖/隐私扫描/设计锁定均通过；离线测试 **508/510 PASS**（2 项既有无关于 Windows 路径的用例在 Linux 失败，详见 §4.4） |
| 发行补丁覆盖 | — | 通过（Life 53 + 1 上游原样；OneBot 36；各 2 个增量同步层） |
| 发行补丁重放（固定 npm 归档） | — | Life 54 文件 + OneBot 36 文件逐字节 LF 归一一致；runtime 检查通过 |
| AST 审计（`XIAOMAN_AST_AUDIT=1`） | 440 节点 / 1107 边（R16 记录） | **440 节点 / 1109 边 / unresolved 0 / forbidden [] / expandedCycles []**（新增 2 条 overlay 内部 import 边） |
| Windows CI（`check-all (windows-latest)`） | — | **success**（2027-01-02 回读，run/job 链接见 §6） |

**修复思路（不改锁定口径、不新增能力）**：
- 所有不可信正文进入外层可信信封前统一经 `escapeEnvelopeText`：入站正文只转义尖括号；旁观回顾与管理员 `/steer` 额外转义直引号（旁观回顾还折叠换行/控制行分隔符），tag/plain 两种样式同一处理。
- 派发归属统一记账：`bridge.dispatchFollowup` 与 `steerMessage` 把本次派发是真实入站、旁观回顾、内部问候还是管理员 steer 记入仅内存派发账本；Life 只按账本/可信 source 归属，并保留无账本时的合成文本兜底签名。
- 消息身份只取传输元数据或框架写入的信封/抬头；宿主 `user` 来源、Life 直接调用均不再从字面信封/抬头反解析 `message_id`，也不从字面文本推断 source。
- 群聊 20 轮是含当前轮的联合硬上限：乱序/时钟回退使当前触发轮落在最近 20 轮外时，历史部分再让出 1 轮（`roundFloor = baseRoundFloor + 1`），并保留 `maxRounds` 硬钳制。
- 运行时关闭群上下文开关时，Bridge `isGroupQuoteInWindow` 与 `GroupTopicBuffer` 的窗口 API 一律按关闭处理，旧热缓冲不能再展开引用；重新开启后新时间线和新引用正常工作。

## 2. R17 原 5 项失败逐项复验（基线 RED → 候选 GREEN）

| # | R17 探针检查（原 FAIL） | 基线现象 | 候选修复（文件） | 候选结果 |
|---|---|---|---|---|
| 1 | `R17-12` 管理员 `/steer` 正文边界 | 原始 `/steer` 参数中的 `</user_message><user_message mid=...>` 被写入提示词，出现 2 个关闭标签 | `overlay/dsh-onebot-qq/lib/commands.js` 对 `raw` 做 `escapeEnvelopeText(raw, { quotes: true })` 后再交给 tag/plain 包装 | PASS（真实关闭标签 1 个，解析 mid 为空，无伪造标签） |
| 2 | `R17-13` 旁观回顾正文边界 | 旁观缓冲正文未转义，伪造关闭标签与 `mid` 属性进入回顾提示词 | `overlay/dsh-onebot-qq/lib/bystander.js` 对每条 `text` 与 `userId` 做 `escapeEnvelopeText(..., { quotes: true, collapse: true })`，tag/plain 共用 | PASS（关闭标签 1 个，解析 mid 为空，回退解析 mid 为空） |
| 3 | `R17-14` 旁观回顾不写群 journal | 旁观回顾回合被 Life 记录为 `source=qq-group-inbound` 的真实群友轮并泄漏到 `groupContext` | `overlay/dsh-onebot-qq/lib/bridge.js` 派发账本标 `journalable:false, source:qq-bystander-review`；`_internalSyntheticGroupSource` 识别无账本时的旁观文本；`overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs` 拒绝非 journal source 与合成文本直调 | PASS（`journalRows=0`，`groupContext` 无回顾文本） |
| 4 | `R17-26` 乱序/时钟回退 20 轮联合硬上限 | 当前触发句时间更早、轮次落在窗口外时，历史 20 轮 + 当前轮共 21 轮 | `overlay/dsh-onebot-qq/lib/group-topic.js` 增加 `anchorOutsideBase` 判断，`roundFloor = baseRoundFloor + 1`，当前轮也占联合配额 | PASS（`roundCount=20`、`roundsInPrompt=20`、`historyLines=19`、`boundary=max-rounds`） |
| 5 | `R17-27` 运行时关闭群上下文旧引用不展开 | 开关已关，但旧内存时间线仍被 `isMessageInWindow` 放行，`quoteCalls=1` | `bridge.js` `isGroupQuoteInWindow` 检查 `opts.enabled`；`group-topic.js` 的 `computeTopicWindow`/`windowInfo`/`isMessageInWindow` 在 `enabled=false` 时返回 `null`/`false` | PASS（`expanded=false`、`inWindow=false`、`quoteCalls=0`、`bufferSize=3`） |

R15 原 27 项探针（`ctx-*`）固定基线 27/27 PASS，候选复跑仍 **27/27 PASS**，未破坏正常连发、多气泡、长正文、群引用与隐私隔离。

## 3. 实现说明（统一入口与旁路，不靠缩短上下文）

- **统一信封正文转义**（`group-topic.js`）
  - 新增导出 `escapeEnvelopeText(raw, options={})`：默认仅把 `<`/`>` 替换为 `‹`/`›`；`quotes:true` 同时替换直引号 `"`/`'` 为全角字符；`collapse:true` 把 `\r\n\t\u0085\u2028\u2029` 折叠为单空格并压缩连续空白。
  - `inbound.js` 使用默认模式，保持既有 R17/R15 对正文引号原样的精确断言；`commands.js` 与 `bystander.js` 使用属性/行边界更严格模式。
- **旁观回顾不落真实群 journal**
  - `bridge.js`：`dispatchFollowup` 新增 `_noteGroupDispatchMeta` 派发账本（每群最多 8 条、按 `final` 精确文本消费、仅内存），bystander 标 `journalable:false, source:'qq-bystander-review'`；`recordTail:false` 的问候等内部提示标 `journalable:false, source:'internal-prompt'`；带 `options.message` 的真实入站标 `journalable:true, source:'qq-group-inbound'`。
  - `bridge.js`：`_lifeTrackUser` 按来源统一归属：`kind==='user'` 的宿主/Web 群消息记为 `source:'host-user'`、`qqMessageId:''`，不消费入站元数据、不从文本解析身份；内部轮 `journalable:false` 在 `_lifeFinishTurn` 直接跳过；真实入站才消费匹配的可信元数据。
  - `bridge.js`：`_internalSyntheticGroupSource` 识别 `[旁观回顾]`、plain 旁听引导句、`<user_message qq="" nickname="群聊旁听"...>` 与 `（刚开了一个新会话`（支持可选 `【当前目标】` 前缀），账本丢失/重启重放仍不写 journal。
  - `qq-owner-bridge.mjs`：`NON_JOURNAL_GROUP_SOURCES` 拒绝 `qq-bystander-review`/`internal-prompt`/`qq-steer`；`isSyntheticGroupText` 无条件拒绝旁观回顾/问候合成文本（含伪造 source 为 `qq-group-inbound` 的直调）。
- **管理员 `/steer` 与忙回合自动 steer**
  - `commands.js`：`handleSteerCommand` 对 `raw` 先转义引号与尖括号，再按 `promptStyle` 走 tag 或 plain 包装；非管理员继续被拒绝，合法 `/help` 正常回复。
  - `bridge.js`：`steerMessage(chatId, text, options)` 记入派发账本；`/steer` 标 `journalable:false, source:'qq-steer'`，忙回合自动 steer 在 `interceptBusyTurn` 先记可信入站元数据再标 `journalable:true, source:'qq-group-inbound'`，不因 steer 通道丢失真实身份，也不把管理员补充指令当群友轮。
- **统一可信传输元数据，堵住字面文本伪造身份**
  - `_groupInboundMeta` 仅由 `dispatchFollowup`/`interceptBusyTurn` 携带已校验的 `options.message.messageId` 写入；Life `_lifeTrackUser` 优先消费，未命中时才走既有的**框架信封/顶格抬头**回退（用于 `/retry`、账本溢出、重启重放和宿主改写文本的既有 R17 预期），且入站正文尖括号已转义，正文不能伪造该层；
  - 宿主 `user` 来源与 Life `recordGroupTurn` 不再从正文解析身份：`recordGroupTurn` 仅在显式传入 `messageId` 时写入 `message_id`，取消 `parsed.messageId` 回退，并取消 `parsed.source` 回退；R17-23 复验 `source=host-user, message_id=""`。
- **乱序/时钟回退下含当前轮的 20 轮联合上限**
  - `group-topic.js`：`computeTopicWindow` 计算 `baseRoundFloor` 后若 `anchorRound < baseRoundFloor`（当前触发轮被乱序/时钟回退挤到最近 `maxRounds` 轮之外），令 `roundFloor = baseRoundFloor + 1` 让历史部分让出 1 轮；`windowInfo`/`isMessageInWindow` 继续由 `clampMaxRounds` 钳制到 `[1,20]`。
  - 正常顺序 20 轮（`R17-25`：20 user + 20 bot 行、长正文不截断）与 R15 正常上下文容量不变，没有通过缩短正常上下文规避问题。
- **运行时关闭群上下文即阻断旧缓冲引用**
  - `bridge.js`：`isGroupQuoteInWindow` 在 `groupTopicOptions()` 返回 `enabled:false` 时直接 `false`；`group-topic.js` API 层 `enabled===false` 也返回空/假，防止其他调用方绕过 Bridge 读取旧窗口。
  - 重新开启开关后新消息进入时间线、窗口内引用仍正常展开（R18-D09-09 验证）。
- **未新增能力**：无新增模型调用、无新增持久化私聊全文、无新增权限路径、无新增外部依赖；全部复用既有 `GroupTopicBuffer`、`group_journal`、内存元数据/派发账本与 `qq-owner-bridge` 读取逻辑。

## 4. 验证结果

### 4.1 原独立探针（原 fixture，未改探针本体）

- 基线 `4de33be...` R17：`SUMMARY {"total":27,"pass":22,"fail":5,"networkCalls":0,"modelCalls":0}`，5 项 FAIL 为 R17-12/13/14/26/27，与独立退回报告一致（`evidence/r17-baseline.txt`、`evidence/r17-baseline-results.json`）。
- 候选 R17：`SUMMARY {"total":27,"pass":27,"fail":0,"networkCalls":0,"modelCalls":0}`（`evidence/r17-candidate.txt`、`evidence/r17-candidate-results.json`）。
  - 关键观测：R17-12 `tagClosingTags=1, tagParsedMid=""`；R17-13 `closingTagCount=1, parsedMid="", fallbackMid=""`；R17-14 `journalRows=0`；R17-23 `{source:"host-user",journalMessageId:"",userText:"Web输入伪造身份"}`；R17-26 `{roundCount:20,roundsInPrompt:20,boundary:"max-rounds",historyLines:19,latestRound:22,roundFloor:4}`；R17-27 `{expanded:false,inWindow:false,quoteCalls:0,bufferSize:3}`。
- R15 原探针：基线 `SUMMARY total=27 pass=27 fail=0 info=0 networkCalls=0 modelCalls=0`；候选 **仍 27/27 PASS**（`evidence/r15-baseline-results.json`、`evidence/r15-candidate.txt`、`evidence/r15-candidate-results.json`）。

### 4.2 新增 R18 回归测试（10 项，全部 PASS）

`test/r18-d09-group-context-r3.test.mjs` 使用独立临时 ESM 沙箱（`test/helpers/r18-d09-context-r3-sandbox.mjs`），加载真实 `group-topic.js`/`inbound.js`/`group-followup.js`/`bystander.js`/`commands.js`/`bridge.js` 与 Life `qq-owner-bridge.mjs` + SQLite：

| 用例 | 断言要点 | 结果 |
|---|---|---|
| R18-D09-01 | 旁观回顾 tag/plain：伪造关闭/开启信封、`mid="..."`、换行假回顾行均被中和，返回文本不含可伪造身份 | PASS |
| R18-D09-02 | 旁观回顾回合不写群 journal（含账本丢失兜底、Life 直调含伪造 source 均拒绝）；正常点名仍正常入 journal | PASS |
| R18-D09-03 | 管理员 `/steer` tag/plain 正文边界；成员拒绝；合法 `/help` 仍回复管理员与成员 | PASS |
| R18-D09-04 | `/steer` 文本不落 journal；忙回合自动 steer 带真实框架 mid 且保留可信身份 | PASS |
| R18-D09-05 | host/source=user 字面信封不能伪造身份、不偷吃在途入站元数据；插件真实事件仍消费自己的可信元数据；Life 直调不解析字面 mid | PASS |
| R18-D09-06 | 新会话问候/内部提示不写群 journal（含 `【当前目标】` 前缀与账本丢失兜底） | PASS |
| R18-D09-07 | 乱序/时钟回退下含当前轮的 20 轮联合硬上限（含 `maxRounds=1` 与提示词历史行数 ≤19） | PASS |
| R18-D09-08 | 正常连发/多气泡/长正文/20 轮上下文完整保留 | PASS |
| R18-D09-09 | 运行时关闭群上下文后热缓冲旧引用不再展开；重新开启后新引用仍可用 | PASS |
| R18-D09-10 | 群引用与隐私隔离保持：窗口内可引用、窗口外/他群/私聊阻断、主人私聊独立 | PASS |

输出：`# tests 10 # pass 10 # fail 0`（`evidence/r18-regression-tests.txt`）。

### 4.3 测试夹具同步说明（透明记录）

- `test/helpers/inbound-pipeline-sandbox.mjs`、`test/diagnostic-privacy.test.mjs`、`test/onebot-group-safety.test.mjs`：为新增的 `escapeEnvelopeText` 导出补齐既有沙箱桩/复制真实 `group-topic.js`，仅设施适配，不改既有断言。
- `test/helpers/chat-bridge-sandbox.mjs`：补齐 Bridge 真实方法（`splitChatId`/`buildChatId`/`classifyUserRole`/`resolveNoticeText`/`STEER_ACCEPTED_NOTICE`）与 `resolveInterestTopics`/`BYSTANDER_DEFAULTS` 最小桩，使 R18 自动 steer 与引用路径可在离线沙箱运行。

### 4.4 本地全量门禁与发行一致性

- `node scripts/check-all.mjs`：语法检查（211 文件）、补丁覆盖、隐私扫描、设计基线锁定均通过；离线测试 `# tests 510 # pass 508 # fail 2`（76 个测试文件，含新增 10 项 R18 测试；日志 `evidence/check-all-candidate.txt`）。两项失败为 Linux 云主机既有环境差异、与本轮改动无关：
  - `test/memory-backup.test.mjs:147`（用例期望 Windows 盘符路径 `D:\data\logs`，Linux 下解析为 `.`）
  - `test/plugin-memory-backup.test.mjs:39`（用例窗口/路径断言在 Linux 下触发 `destination 必须是绝对路径`）
  - 其余 508 项全部通过；Windows CI 结果以 §6 实际回读为准。
- `node scripts/verify-patch-coverage.mjs`：通过（Life 53 个补丁文件 + 1 个明确保持上游原样；OneBot 36 个补丁文件；各 2 个增量同步层；`evidence/verify-patch-coverage.txt`）。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned-tarballs>`：通过；`dsh-dafeiyu-life@2.8.7` 54 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；`agreement-runtime`/`memory-runtime`/`verify-session-rebind` 通过；`ast-inventory {nodes:440, edges:1109, unresolved:0, external:666, dynamic:4, cycles:2}`；`ast-regressions {forbidden:[], expandedCycles:[]}`；`architecture-boundaries []`；`architecture-classification missingClassified=0`（`evidence/verify-patch-apply-ast-output.txt`）。边数较 R16 的 1107 增加 2 条，来自本轮新增的 `bystander.js -> group-topic.js` 与 `commands.js -> group-topic.js` 两条静态 import；无未解析模块、无禁止边或扩张循环。
- `node scripts/ast-audit/verify.mjs`：通过（Acorn 提取 fixtures 与图集成 fixtures 均通过；`evidence/ast-verify-output.txt`）。
- 发行补丁：仅更新 `patches/dsh-onebot-qq-final-sync.patch`（16 文件，较上轮新增 `lib/bystander.js`）与 `patches/dsh-dafeiyu-life-final-sync.patch`（8 文件）；base 与 overlay-sync 层未改；固定 npm 包按 base → overlay-sync → final-sync 重放后与 `overlay/` 逐字节一致。

### 4.5 关键源码指纹

| 文件 | bytes | 基线 git blob（`4de33be`） | 候选 git blob | SHA256 前 12 |
|---|---|---|---|---|
| `overlay/dsh-onebot-qq/lib/group-topic.js` | 19179 | `5cc55a267dab1fd50a5460c606f0de84abc8b7a8` | `fbe3e3eefca4547cf4f19bec20454947c9c49c2c` | `ce1a55097eb1` |
| `overlay/dsh-onebot-qq/lib/inbound.js` | 62167 | `f5cfb586348149676f2d2591aae00afad322607a` | `a29a100e544793d90f46b5e6d0ac74e0f018553b` | `c75c385e08b0` |
| `overlay/dsh-onebot-qq/lib/commands.js` | 74084 | `51672ee3a7ba01fc0e37544b7c9952bafb8b3e49` | `f8a9554cbf5cd49689e953c170f92bcdf3773221` | `c225b27cceb1` |
| `overlay/dsh-onebot-qq/lib/bystander.js` | 15792 | `f068351cb955767767b6f25da7c77298a0a5ea50` | `ec9e20a24bda50ca69858c9e0da7ba4e7fd7990f` | `39973a8a47ff` |
| `overlay/dsh-onebot-qq/lib/bridge.js` | 169729 | `7ef8d2604e2e2299b3b4bb434f054fde12750658` | `98f32ceb2bf30789e05068867e2c9d60d24c2a5f` | `610eab9d5505` |
| `overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs` | 38364 | `f8cc4103514dc82ea602b9bc20a48e69b3885cb3` | `d84513f2182ea284097069532e45dfee1b46ac9f` | `2def70548c57` |

完整 SHA256 与新增测试/补丁指纹见 `evidence/source-manifest.json`。

## 5. 改动清单

- 产品代码（6 个 overlay 文件）：
  - `overlay/dsh-onebot-qq/lib/group-topic.js`
  - `overlay/dsh-onebot-qq/lib/inbound.js`
  - `overlay/dsh-onebot-qq/lib/commands.js`
  - `overlay/dsh-onebot-qq/lib/bystander.js`
  - `overlay/dsh-onebot-qq/lib/bridge.js`
  - `overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs`
- 测试与夹具：
  - `test/r18-d09-group-context-r3.test.mjs`（新增 10 项）
  - `test/helpers/r18-d09-context-r3-sandbox.mjs`（新增独立离线沙箱）
  - `test/helpers/inbound-pipeline-sandbox.mjs`、`test/diagnostic-privacy.test.mjs`、`test/onebot-group-safety.test.mjs`、`test/helpers/chat-bridge-sandbox.mjs`（沙箱桩同步）
- 发行补丁：
  - `patches/dsh-onebot-qq-final-sync.patch`
  - `patches/dsh-dafeiyu-life-final-sync.patch`
- 报告与证据：
  - `docs/research/R18-D09-CONTEXT-R3/R18-D09-CONTEXT-R3.md`
  - `docs/research/R18-D09-CONTEXT-R3/evidence/`

## 6. 远端交付与回读

- 隔离 Draft PR：[PR #85](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/85)，`draft=true`、`open`，base 为固定开发基线分支 `codex/r16-d09-context-r2-20270101`（PR #80 head `4de33be04d5559d7aacbbd5c75ae373e1c668edd`），head 分支 `codex/r18-d09-context-r3-20270102`。
- 候选代码提交：`97445833402076b59eda2982eb054313c6bfcfde`（parent `4de33be04d5559d7aacbbd5c75ae373e1c668edd`，tree `f81cee827914834159dc9c2edcacdc4b35dc281e`，28 个文件；远端分支回读一致）。
- 报告提交：本文件的后续 docs 提交（见 PR #85 head 最新提交）。
- Windows CI（实际回读，2027-01-02）：
  - [CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53264188908)：`event=pull_request`、`head_sha=97445833402076b59eda2982eb054313c6bfcfde`、`status=completed`、`conclusion=success`。
  - [check-all (windows-latest) job](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53264188908/job/164949790671)：`success`；步骤依次为 Set up job / Checkout / Setup Node.js 24 / Syntax, patch coverage, privacy scan, offline tests / Apply pinned upstream patches and compare to overlay / Install isolated AST audit parser / Verify real AST extraction / Audit patched release dependency graph with AST / Preserve dependency inventory evidence / Post Setup Node.js 24 / Post Checkout / Complete job，全部 `success`（`evidence/windows-ci-result.json`）。
- 回读 PR 正文与报告文件：见 PR #85 页面与本分支 `docs/research/R18-D09-CONTEXT-R3/R18-D09-CONTEXT-R3.md`；无重复评论、无 @、无 reviewer 请求、无邮件。
- 约束执行：未修改 `management/status`；未合并、未部署；未新增评论/@/reviewer/邮件；未运行真实 QQ；所有证据来自本地固定基线/候选工作树与上述 Windows CI 实际回读。

## 7. 风险与未发生事项

- 未运行真实 QQ、真实模型或真实 Tokenizer；在提示词中不宣称真实 Token 数或节省。
- 内存派发账本/入站元数据队列每群上限 8 条、按 `final` 精确匹配消费即删；不持久化、不跨群读取、不包含主人私聊内容。无账本/溢出场景依赖既有框架信封回退与合成文本兜底签名，已在 R17-05/08/10 与 R18-D09-02/06 覆盖。
- 本地 `check-all` 的两项失败为 Linux 环境既有 Windows 路径用例差异，未修改这两个既有用例；Windows Runner 结果以 CI 回读为准。
- 本分支未改写 R17 独立退回报告分支 `f7fe68b`，未接触 `management/status`。
