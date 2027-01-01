# R16-D09-CONTEXT-R2｜QQ 上下文修复（R15 独立验收 10 项失败修复，隔离 Draft 候选）

- 任务编号：`R16-D09-CONTEXT-R2`
- 会话名称：`R16-D09-CONTEXT-R2｜QQ上下文修复`
- 日期：2027-01-01
- 固定开发基线 PR #75：`eaa3df9eb372ab896e611686a3d610e16cba44d1`（`codex/r14-d09-context-20270101`）
- R15 独立验收报告：`983bf3da718f86e4669ee2fbac5d2297c966bf91`（结论 REJECT，27 项中 17 PASS / 10 FAIL）
- 原组合基线 PR #54：`04912042fe1a2b79d5c2881859bbeaef72d54058`
- 候选分支：`codex/r16-d09-context-r2-20270101`（从固定基线 `eaa3df9...` 切出，独立 Draft PR）
- 范围：仅修复 R15 独立验收的 10 项失败并同步发行补丁/回归夹具/证据；**不正式开放 T09，不合并，不部署，不改 `management/status`，不新增模型调用，不接入真实 QQ**。所有测试、探针、样本均为合成数据，零网络、零模型调用。

## 1. 结论摘要

| 验证项 | 固定基线 `eaa3df9...` | 候选工作树 |
|---|---|---|
| R15 独立验收探针（27 项，原始 fixture 未改） | **17 PASS / 10 FAIL**（RED，与报告一致） | **27 PASS / 0 FAIL**（GREEN） |
| 新增 R16 回归测试 `test/r16-d09-group-context-r2.test.mjs`（10 项） | 2 PASS / **8 FAIL**（RED） | **10 PASS / 0 FAIL**（GREEN） |
| 既有 R14 回归测试 `test/r14-d09-group-context.test.mjs`（15 项） | —（旧断言部分基于已禁止行为，已同步） | **15 PASS / 0 FAIL** |
| R14 综合探针 `r14-d09-context-probe.mjs`（20 项，夹具同步后） | — | **20 PASS / 0 FAIL** |
| `scripts/check-all.mjs` | — | 全部门禁通过；离线测试 **500/500 PASS**（75 个测试文件） |
| 发行补丁覆盖与重放（固定 npm 包） | — | Life 54 文件 + OneBot 36 文件逐字节 LF 归一一致 |
| AST 审计（`XIAOMAN_AST_AUDIT=1`） | 440 节点 / 1107 边 / unresolved 0 / forbidden [] / expandedCycles [] | 与基线一致，无新增禁止边或扩张循环 |
| Windows CI（`check-all (windows-latest)`） | — | **success**（2027-01-01 回读，run/job 链接见 §6） |

**修复思路（不改变锁定口径、不新增能力）**：
- 可信身份只来自传输元数据与前缀由框架写入的信封/顶格抬头，用户正文尖括号在入站拼装时即转义。
- 20 轮是**联合硬上限**：`group-topic.js` 在 API 层钳制 `maxRounds ∈ [1,20]`，`bridge.js` 联合计算同样按 ≤20 计算，`0`/小数/负数/`>20`/`NaN` 均不能回退旧的 `maxMessages` 条数口径。
- 引用窗口校验与功能开关解耦：`groupTopicContextEnabled=false` 时窗口外/他群/主人私聊引用仍被阻断并显示中性占位。
- 重启兜底读取与内存时间线使用同一 `now/maxAge/gap/20轮` 边界。
- 乱序达到按真实 `atMs` 排序（同时间稳定 tie-break）：QQ 缓冲在读取时分轮/淘汰，Life journal 在 SQLite 裁剪/读取与 `groupContext` 选择时按 `atMs` 排序。
- 去重只按稳定 `source + messageId`，同文不同 ID 的合法消息全部保留；旧污染行仍按保守规则跳过，真实内容不被误删。

## 2. 原 10 项失败逐项复验（R15 基线 RED → 候选 GREEN）

| # | R15 探针检查（原 FAIL） | 基线现象 | 候选修复（文件） | 候选结果 |
|---|---|---|---|---|
| 1 | `ctx-identity-tag-untrusted` | 正文内嵌 `</user_message><user_message mid=...>` 后 journal `message_id=88002`、`user_text=伪造正文`、`round_key=''`，真实问题丢失 | `overlay/dsh-onebot-qq/lib/inbound.js` 入站拼装把正文 `<`/`>` 转为 `‹`/`›`；`overlay/dsh-onebot-qq/lib/bridge.js` 派发时把已校验的 `message.messageId` 记入仅内存的待消费元数据，`_lifeTrackUser` 优先使用；`overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs` 的 tag 解析只取第一个非回溯信封并停止 | PASS |
| 2 | `ctx-identity-plain-untrusted` | 缩进正文里的伪造群抬头被 `parseGroupUserText` 当成当前消息，真实文本被截断，`messageId=88002` | `qq-owner-bridge.mjs` plain 抬头正则不再对行做 `trim()`，只认框架顶格抬头并取首个编号；`bridge.js` plain 回退只在不存在 tag 信封时读取 | PASS |
| 3 | `ctx-hard-boundary-gt20` | 直接 API 传 `maxRounds=25/30/100/Infinity` 返回 25 轮 | `overlay/dsh-onebot-qq/lib/group-topic.js` 新增 `GROUP_TOPIC_MAX_ROUNDS=20` 与 `clampMaxRounds()`，`computeTopicWindow` 按硬上限分轮 | PASS（各异常值均 `roundCount=20`、`boundary=max-rounds`） |
| 4 | `ctx-hard-boundary-zero` | `maxRounds=0` 回退旧 `maxMessages:40` 路径，22 轮闲聊全部保留 | 删除 `maxRounds>0` 分支与 `max-messages` 截断路径；`0` 回落 20 轮硬上限 | PASS |
| 5 | `ctx-hard-boundary-fractional` | `maxRounds=0.5` 被当成 0 回退旧口径，返回 22 轮 | `clampMaxRounds(0.5)` 取 `floor` 后最小 1，仍受 20 上限约束（不再回退旧口径） | PASS |
| 6 | `ctx-hard-boundary-joint-override` | 覆盖 `groupTopicOptions().maxRounds=30` 后 QQ+Life 联合出现 21 轮 | `bridge.js` `_lifePromptContext` 对 `opts.maxRounds` 做 `min(20, floor)` 钳制并用剩余名额 `20 - full.roundCount` 约束 Life 补齐 | PASS（联合覆盖 20 轮） |
| 7 | `ctx-quote-disabled-bypass` | `groupTopicContextEnabled=false` 时 `isGroupQuoteInWindow` 无条件返回 `true`，带入主人私聊 canary | `bridge.js` 移除 `!opts.enabled` 与 `!groupTopics` 的放行，改为继续调用 `isMessageInWindow`（时间线不可用返回 `false`） | PASS（`quoteCalls=0`） |
| 8 | `ctx-restart-stale-boundary-bypass` | 重启后 `full===null` 兜底忽略 `maxAge/gap`，4 小时前旧 journal 3 行重新进入 system 上下文 | `bridge.js` 在 `full===null` 兜底同样传 `beforeAtMs=nowMs+1`、`gapMinutes`、`minAtMs=nowMs-maxAgeMinutes*60000`；`full` 非空时统一补齐边界 | PASS（`stalePresent=false`） |
| 9 | `ctx-out-of-order`（Life） | 按插入 id 排序，输出 `NEWEST,MID,OLDEST`，`maxTurns=1` 保留 `OLDEST` | `qq-owner-bridge.mjs` `groupContext` 按 `at` 升序稳定排序后从尾部选轮；`overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs` `appendGroupTurn` 裁剪与 `recentGroupTurns` 查询改为 `ORDER BY at DESC, id DESC` | PASS（`OLDEST,MID,NEWEST`；`maxTurns=1` → `NEWEST`） |
| 10 | `ctx-out-of-order-qq-buffer` | 回溯块按到达顺序 `NEW,OLD,MID`，`maxRounds=1` 保留 `MID` | `group-topic.js` `assignTopicRounds` 按 `atMs` 升序 + 序号 tie-break 排序分轮，迟到逆序到达强制开新轮；`remember` 过期/容量裁剪按 `atMs` 找最旧（同时间取最小 `n`），保持到达数组与 `n` 语义 | PASS（`OLD,MID,NEW`；`maxRounds=1` → `NEW`） |

## 3. 实现说明（仅复用既有上下文与存储能力）

- **可信传输身份，正文与元数据分离**
  - `inbound.js`：`processInbound` 拼装 `content` 时把不可信正文中的 `<`/`>` 替换为 `‹`/`›`（与话题回溯 `normalizeTopicText` 同一安全字符策略），用户正文不能再伪造 `<user_message>` 信封或属性；`plain` 模式后续仍整体缩进。
  - `bridge.js`：`dispatchFollowup` 在生成 `final` 后调用 `_noteGroupInboundMeta(chatId, final, options?.message)`，把入站已校验的 `messageId`/发送者/时间放入**仅内存**、每群最多 8 条、消费即删的队列；`_lifeTrackUser` 优先取用匹配 `final` 的元数据，其次才从框架信封/顶格 plain 抬头读取。`_qqGroupMidFromText` 只认第一个非回溯 tag 信封（找到即停止），仅在完全没有 tag 信封时才读顶格 plain 抬头；不写任何持久层，不复制私聊全文。
  - `qq-owner-bridge.mjs`：`parseGroupUserText` tag 分支只看第一个非回溯信封并 `break`；plain 分支不再 `trim()`，缩进正文中的伪造抬头只作为普通文本保留。
- **本群 20 轮联合硬上限**
  - `group-topic.js`：`GROUP_TOPIC_MAX_ROUNDS=20`，`GROUP_TOPIC_DEFAULTS.maxRounds` 引用该常量；`clampMaxRounds` 对非有限/`<=0` 回落 20，对其它值 `min(20, max(1, floor(n)))`；`computeTopicWindow` 仅保留 `max-rounds` 轮窗口路径（删除 `max-messages` 旧分支），`roundFloor = max(1, latestRound - maxRounds + 1)`。
  - `bridge.js`：`_lifePromptContext` 读取 `groupTopicOptions()` 后再次按 20 轮钳制（默认字段缺失时回落 20/10/180/3000），联合补齐按 `20 - full.roundCount` 封顶，任何配置覆盖都不能突破联合 20 轮。
- **引用隔离**
  - `bridge.js`：`isGroupQuoteInWindow` 对非群聊返回 `false`；群聊不再因功能关闭或无时间线放行，统一按 `isMessageInWindow` 校验，失败则沿用已有中性占位与 trace 原因。
- **重启兜底同一时间边界**
  - `bridge.js`：`full===null`（重启后 buffer 空）与 `full!==null` 两条路径统一传 `beforeAtMs`、`gapMinutes`、`minAtMs`（`maxAgeMinutes>0` 时），陈旧或断档话题不回流；`full` 非空但无 entries 时也用 `nowMs+1` 上界。
- **乱序与去重**
  - `group-topic.js`：`assignTopicRounds` 不修改入参，按 `atMs` 升序（同时间用 `n`/原索引稳定）遍历；相邻条目到达序号逆序视为迟到补写而开新轮，避免旧消息把真正较新的消息并入同一轮；`remember` 的过期过滤与容量裁剪改为按 `atMs`（同时间最小 `n`）淘汰，不假定到达顺序等于时间顺序。
  - `qq-owner-bridge.mjs`：`groupContext` 对 `rows` 按 `Number(row.at)` 升序稳定排序后再从尾部按轮选择，`maxTurns=1` 保留真正最新轮；去重/轮归并/排除块沿用既有稳定身份逻辑。
  - `qq-durable-store.mjs`：`appendGroupTurn` 裁剪子查询与 `recentGroupTurns` 查询改为 `ORDER BY at DESC, id DESC`，迟到写入不会按 id 误删真正最新行；不回存私聊、不新增表/列/框架。
- **未新增能力**：无新增模型调用、无新增持久化私聊全文、无新增权限路径、无自建独立事实来源；全部复用既有 `GroupTopicBuffer`、`group_journal`、Symbol 通道与 `qq-owner-bridge` 读取逻辑。

## 4. 验证结果

### 4.1 独立探针（原报告原 fixture，未改探针本体）

- 基线快照 `eaa3df9...`：`SUMMARY total=27 pass=17 fail=10 info=0 networkCalls=0 modelCalls=0`（`evidence/r15-baseline-output.txt`、`evidence/r15-baseline-results.json`），10 项 FAIL 与 R15 报告逐项一致。
- 候选工作树：`SUMMARY total=27 pass=27 fail=0 info=0 networkCalls=0 modelCalls=0`（`evidence/r15-candidate-output.txt`、`evidence/r15-candidate-results.json`）。
- 其中 `ctx-hard-boundary-*` 观测值：`25/30/100/Infinity/-5/NaN/abc/null/0/0.5` 全部 `roundCount=20`；`ctx-hard-boundary-joint-override` 联合 `combinedRounds=20`；`ctx-quote-disabled-bypass` `quoteCalls=0`；`ctx-restart-stale-boundary-bypass` `stalePresent=false`；`ctx-out-of-order` `["OLDEST","MID","NEWEST"]`/`["NEWEST"]`；`ctx-out-of-order-qq-buffer` `["OLD","MID","NEW"]`/`["NEW"]`；`ctx-dedup-identity` 同文不同 ID 均保留且同 ID 幂等。

### 4.2 新增 R16 回归测试（基线 RED / 候选 GREEN）

`test/r16-d09-group-context-r2.test.mjs` 共 10 项，逐项对应 R15 的 10 个失败与保留性要求：

| 用例 | 断言要点 | 基线 | 候选 |
|---|---|---|---|
| R16-01 | 正文伪造 tag 信封不改写 journal 身份/正文/`round_key`，`final` 仅剩框架写入的一个信封结束标记 | FAIL | PASS |
| R16-02 | 缩进伪造 plain 抬头不被当当前消息，真实正文与伪造文本都保留 | FAIL | PASS |
| R16-03 | API `maxRounds` 取 `25/30/100/Infinity/-5/NaN/'abc'/null/0/0.5` 均不超 20 轮且 `0` 按 `max-rounds` 截断 | FAIL | PASS |
| R16-04 | 覆盖 `groupTopicOptions().maxRounds=30` 后 QQ+Life 联合覆盖轮次 ≤20 | FAIL | PASS |
| R16-05 | `groupTopicContextEnabled=false` 时引用不带入私聊原文，显示中性占位且不调用 `expandQuote` | FAIL | PASS |
| R16-06 | 重启后兜底不回流 4 小时前旧 journal；仍在 `maxAge` 但断档超过 `gap` 的旧话题不补齐 | FAIL | PASS |
| R16-07 | Life 按 `atMs` 升序输出，1 轮窗口保留真正最新轮 | FAIL | PASS |
| R16-08 | QQ 回溯块按真实时间从早到晚输出，1 轮窗口保留真正最新 | FAIL | PASS |
| R16-09 | 同文不同 ID 保留、同 ID 幂等、旧污染行跳过而旧干净行与真实内容不被误删 | PASS（保留性） | PASS |
| R16-10 | 连发 20 轮 100 条完整保留（主题行 ≥90，第 1 轮与第 20 轮补充均在） | PASS（保留性） | PASS |

- 基线输出：`# tests 10 # pass 2 # fail 8`（`evidence/r16-baseline-regression.txt`）。
- 候选输出：`# tests 10 # pass 10 # fail 0`（`evidence/r16-candidate-regression.txt`）。

### 4.3 既有 R14 回归与 R14 综合探针

- `node --test test/r14-d09-group-context.test.mjs`：**15/15 PASS**（`evidence/r14-group-context-candidate.txt`）。
- `r14-d09-context-probe.mjs` 在候选复跑：**20/20 PASS**，`networkCalls=0`、`modelCalls=0`（`evidence/r14-probe-rerun-output.txt`、`evidence/r14-probe-rerun-results.json`）。
- **夹具同步说明（透明记录）**：R14 夹具中有 4 处断言依赖本次被修复的旧行为，已按新锁定口径同步，不改变 R14 历史报告与证据文件：
  - `test/r14-d09-group-context.test.mjs`：测试 12 重启快照时间改为 `startMs + 6min`（保持 maxAge/gap 边界内）；测试 14 改用交替发言人 25 条断言 `roundCount=20/count=20/boundary=max-rounds`；测试 15 旧口径 40 条对照改为直接对当前干净 entries 截取最近 40 条格式化，不再调用 `maxRounds:0`。
  - `docs/research/R14-D09-CONTEXT/fixtures/r14-d09-context-probe.mjs`：C13/C16 重启兜底在合成时间边界内复验（并在 C13 增加 4 小时后 `staleFallback=''` 断言）；C18 旧 40 条对照改为当前结果最近 40 条重算；C19 改为断言 `maxRounds:0` 被 20 轮硬上限钳制（`roundCount=20/count=20/boundary=max-rounds`）。
  - `test/helpers/chat-bridge-sandbox.mjs`：仅补测试沙箱对真实 `group-topic.js` 的加载（加入 `realSpecs`）、`isSilenceText` 真实 `[[不回]]` 语义与 `group-topic.js` 引用的最小 `chat.js` 格式化桩，使测试不再依赖候选桩缺口。

### 4.4 本地全量门禁与发行一致性

- `node scripts/check-all.mjs`：语法检查、补丁覆盖、隐私扫描、设计基线锁定全部通过；离线测试 **500/500 PASS**（75 个测试文件，含新增 10 项 R16 测试；日志 `evidence/check-all-candidate.txt`）。
- `node scripts/verify-patch-coverage.mjs`：通过（Life 53 个补丁文件 + 1 个明确保持上游原样；OneBot 36 个补丁文件；各 2 个增量同步层）。
- `node scripts/verify-patch-apply.mjs --local-archives <pinned-tarballs>`：通过；`dsh-dafeiyu-life@2.8.7` 54 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；`agreement-runtime`/`memory-runtime` 通过；依赖 inventory `nodes=440, edges=1106, unresolved=0`；回归测试 1/1（`evidence/verify-patch-coverage-and-apply-output.txt`）。
- `node scripts/ast-audit/verify.mjs`：通过（Acorn extraction fixtures + graph integration fixtures；`evidence/ast-verify-output.txt`）。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned-tarballs>`：通过；`ast-inventory {nodes:440, edges:1107, unresolved:0, external:666, dynamic:4, cycles:2}`；`ast-regressions {forbidden:[], expandedCycles:[]}`；`architecture-classification missingClassified=0`、`architecture-boundaries []`（`evidence/verify-patch-apply-ast-output.txt`）。与基线一致，无新增禁止边/扩张循环。
- 发行补丁：重新生成 `patches/dsh-onebot-qq-final-sync.patch`（15 文件）与 `patches/dsh-dafeiyu-life-final-sync.patch`（8 文件），即固定 npm 包按 base → overlay-sync → final-sync 重放后与 `overlay/` 一致；未改动 base/overlay-sync 层。

### 4.5 上下文保留性与体积

- 连发 20 轮（3 群友 + 2 小满气泡 = 5 条/轮）仍完整保留 100 条/20 轮（R15 候选探针 `topicLines=97`、`chars=2172`，与修复前候选基线一致，未通过缩短正常上下文掩盖问题）；21 轮时仅淘汰第 1 轮，保留第 2–21 轮。
- 纯群友闲聊 22 轮仅保留最近 20 轮（第 3–22 轮），无虚构小满回复。
- 1+1 第 21 轮淘汰第 1 轮，当前触发轮计入 20 轮配额；联合 8+12 仍正好 20 轮（Life 12 行、无重复、不叠加成 40 轮）。
- 体积测量仍为字符串字符数/UTF-8 字节数，未调用真实 Tokenizer，不宣称实际 Token 节省。

### 4.6 关键源码指纹

| 文件 | bytes | 基线 git blob（`eaa3df9`） | 候选 git blob | SHA256 前 12 |
|---|---|---|---|---|
| `overlay/dsh-onebot-qq/lib/group-topic.js` | 17670 | `98ee662ae21b2e69f8fcc6c6a1c9a135ae7045a3` | `5cc55a267dab1fd50a5460c606f0de84abc8b7a8` | `55d24e91b0cd` |
| `overlay/dsh-onebot-qq/lib/inbound.js` | 62177 | `737a671663362d3fb8e35515ccf14eb6bec23054` | `f5cfb586348149676f2d2591aae00afad322607a` | `314b7cf0ca04` |
| `overlay/dsh-onebot-qq/lib/bridge.js` | 164142 | `a86b6a637cf68d840be3c5f3e4d75908ee4cdc26` | `7ef8d2604e2e2299b3b4bb434f054fde12750658` | `dc2819cb06d0` |
| `overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs` | 37155 | `bd908e22a1407e4ec4f56aabc7ba6838319de649` | `f8cc4103514dc82ea602b9bc20a48e69b3885cb3` | `127f7944542b` |
| `overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs` | 20934 | `2c02b0586a4d72ac8afd98ebc9535ebce09d3a5c` | `65ff7e567ea2d7a832ea9fc48ecc07d986e79b13` | `e94b26bf5ee4` |

完整 SHA256 见 `evidence/source-manifest.json`（请以该文件实际值为准）。

## 5. 改动清单

- 产品代码（5 个 overlay 文件）：
  - `overlay/dsh-onebot-qq/lib/group-topic.js`
  - `overlay/dsh-onebot-qq/lib/inbound.js`
  - `overlay/dsh-onebot-qq/lib/bridge.js`
  - `overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs`
  - `overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs`
- 测试与夹具：
  - `test/r16-d09-group-context-r2.test.mjs`（新增 10 项）
  - `test/r14-d09-group-context.test.mjs`（同步 3 处旧断言）
  - `test/helpers/chat-bridge-sandbox.mjs`（真实 `group-topic.js` 装载与最小桩）
  - `docs/research/R14-D09-CONTEXT/fixtures/r14-d09-context-probe.mjs`（同步 4 处旧断言）
- 发行补丁：
  - `patches/dsh-onebot-qq-final-sync.patch`
  - `patches/dsh-dafeiyu-life-final-sync.patch`
- 报告与证据：
  - `docs/research/R16-D09-CONTEXT/R16-D09-CONTEXT.md`
  - `docs/research/R16-D09-CONTEXT/evidence/`（基线/候选探针输出与结果、基线与候选 R16 回归测试、R14 回归与探针复跑、check-all、补丁覆盖/重放、AST 审计、源码清单）

## 6. 远端交付与回读

- 隔离 Draft PR：[PR #80](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/80)，`draft=true`、`open`，base 为固定开发基线分支 `codex/r14-d09-context-20270101`（`eaa3df9eb372ab896e611686a3d610e16cba44d1`），head 分支 `codex/r16-d09-context-r2-20270101`。
- 候选代码提交：`c9f6c3de036215cd9bc4cf76605fd126794979fe`（parent `eaa3df9eb372ab896e611686a3d610e16cba44d1`，tree `074ff303f200cc0fa089fd298945616dfafff169`，26 个文件）。
- 报告提交：本文件的后续 docs 提交（见 PR head 最新提交）。
- Windows CI（实际回读，2027-01-01）：
  - [CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53099035291)：`event=pull_request`、`head_sha=c9f6c3de036215cd9bc4cf76605fd126794979fe`、`status=completed`、`conclusion=success`。
  - [check-all (windows-latest) job](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53099035291/job/164427576734)：`success`；步骤依次为 Checkout / Setup Node.js 24 / Syntax, patch coverage, privacy scan, offline tests / Apply pinned upstream patches and compare to overlay / Install isolated AST audit parser / Verify real AST extraction / Audit patched release dependency graph with AST / Preserve dependency inventory evidence，全部 `success`。
- 回读 PR 正文与报告文件：见 PR #80 页面与本分支 `docs/research/R16-D09-CONTEXT/R16-D09-CONTEXT.md`。
- 约束执行：未修改 `management/status`；未合并、未部署；未新增评论/@/reviewer/邮件；未运行真实 QQ；所有证据来自本地固定基线/候选工作树与上述 Windows CI 实际回读。

## 7. 风险与未发生事项

- 现有 R15 与 R14 夹具/报告并非全部在本次提交中重写：只在 R16 报告与夹具中透明记录同步点，R15 原始验收报告位于 `983bf3d...` 不在本分支。
- `bridge.js` 的 `_groupInboundMeta` 仅内存、每群队列入队上限 8 条、按 `final` 精确匹配消费即删；不持久化、不跨群读取、不包含主人私聊内容。
- `remember` 的容量/过期裁剪改为按 `atMs` 线性查找最旧项（容量默认 160，成本可忽略），保持原有到达顺序数组与 `n` 语义，避免上游 `messageId` 去重与 `roundKeyForMessage` 受影响。
- 软肋/未测项：未运行真实 QQ 与真实模型；未测真实 Tokenizer；CI 需以推送后回读为准；本地 Windows 环境与托管 Runner 若有既有无关用例差异，以 CI 实际结果为准。
