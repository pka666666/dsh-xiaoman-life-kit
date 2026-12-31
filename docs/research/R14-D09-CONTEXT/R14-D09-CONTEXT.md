# R14-D09-CONTEXT｜QQ 群聊上下文修复（隔离 Draft 候选）

- 任务编号：`R14-D09-CONTEXT`
- 会话名称：`R14-D09-CONTEXT｜QQ群聊上下文修复`
- 日期：2027-01-01
- 候选分支：`codex/r14-d09-context-20270101`（从 PR #54 基线提交 `04912042fe1a2b79d5c2881859bbeaef72d54058` 切出，仅隔离 Draft 候选）
- 前置调查/探针/提案：`36a10427a051e07bca4a29915176edc03ff64397`；只读对照 C08：`cc63507703268756d1e9bd59f92fba08698e53ba`
- 范围：**修复 F1–F4 的隔离 Draft 候选；不正式开放 T09，不合并，不部署，不新增模型调用，不接入真实 QQ。** 所有测试、探针、样本均为合成数据。
- 规范依据：`docs/current/management/开发须知.md` §5.1（远端交付与回读）；锁定 T09/S09 与隐私/模块边界（群聊只读本群最近 20 轮可公开语境，禁止带入主人私聊、其他群或更早历史；复用现有 `GroupTopicBuffer`、`group_journal`、Symbol 通道和上游对话机制，不引入新框架）。

## 1. 结论摘要

| 编号 | 修复前问题 | 候选修复 | 证据 |
|---|---|---|---|
| F1 | QQ 侧主限制是 `maxMessages=40`，22 轮纯群友闲聊全部 22 轮进入上下文 | 增加 `maxRounds:20` 轮窗口主限制；当前触发轮计入 20 轮；保留 gap/maxAge/maxChars/capacity 边界；仅显式 `maxRounds:0` 回退旧条数口径 | 候选探针 C03/C07；新增测试“当前触发轮计入20轮” |
| F2 | 连发 3 条 + 小满 2 气泡/轮时，40 条只覆盖 8 轮，丢掉 12 轮必要上下文 | 采用候选口径 A：同群友连发、同轮小满多气泡归于同轮；换人、小满回复后下一位群友、超过空档阈值的发言开启新轮；21 轮场景保留第 2–21 轮完整 100 条 | 候选探针 C04–C06；`test/r14-d09-group-context.test.mjs` |
| F3 | QQ 回溯块与 Life `groupContext` 各自取数后叠加注入；1+1 场景 20 轮 Life 仍注入 4–6 行重复 | `_lifePromptContext` 使用 QQ 窗口联合边界：QQ 窗口占用的轮次计入联合 20 轮，Life 只补更早的干净轮次；QQ 已满 20 轮或碰到 gap/max-age/max-chars/max-rounds 边界时不再补 Life；按消息身份排除重叠；重启/无 QQ 窗口时保留 Life 兜底 | 候选探针 C02/C03/C09/C13/C14；`joint` 场景 QQ 8 轮 + Life 12 轮 = 20 轮 |
| F4 | 实际生命周期把含 `[群聊话题回溯]` 的整段 `final` 写入 `group_journal`；360 字截断吞掉当前问题；后续上下文出现回溯题头且旧内容回流 | 落库前 `parseGroupUserText` 仅提取当前群友消息（兼容 tag/plain 信封，跳过回溯虚拟信封）并保留引用与真正问题；`group_journal` 增加稳定来源/消息身份/回合键；旧无 `source` 且含回溯污染的记录在读取时保守跳过；敏感内容仍走原脱敏分支 | 候选探针 C10/C12/C16/C17/C19；真实生命周期测试；重启/污染负例 |

**边界与取舍**：F2 修复会在正常连发场景**有意增加**上下文字符/字节，以保留必要 20 轮语义，不能按“节省 Token”宣传；F3/F4 在重复/污染场景减少有效上下文字节。未调用真实 Tokenizer，本报告只报告实测字符串字符数与 UTF-8 字节数，**不宣称实际 Token 节省**。

## 2. 实现说明

### 2.1 轮窗口（候选口径 A）

- `overlay/dsh-onebot-qq/lib/group-topic.js`
  - `GROUP_TOPIC_DEFAULTS.maxRounds = 20`。
  - 新增 `assignTopicRounds(entries,{gapMinutes})`：不修改入参；同一群友连发同轮；`isSelf` 连续气泡同轮；换发言人、小满回复后的下一条群友消息、相邻消息间隔超过 `gapMinutes` 开新轮；静默不回不生成任何虚构消息或轮次。
  - `computeTopicWindow` 以轮窗口为主限制，保留 `maxAgeMinutes`/`gapMinutes`/`maxChars`/`capacity` 安全边界；`maxRounds:0` 才回退旧 `maxMessages` 行为。
  - 触发句从历史行排除但 `anchorRound` 计入 `roundCount`，避免“新轮触发时出现 21 轮”；`windowInfo` 供 QQ 与 Life 共享窗口元数据。
  - `remember` 按 `source + messageId` 幂等，不按文本去重；新增稳定 `source`（默认 `qq-group-inbound` / `qq-bot-outbound`）与 `identity`，不同消息 ID 的相同文本（群友重复表达）全部保留。
  - `isMessageInWindow`、`roundKeyForMessage` 为引用与 Life 回合标识提供稳定查询。

### 2.2 两条上下文路径的联合 20 轮边界

- `overlay/dsh-onebot-qq/lib/bridge.js`
  - `_lifePromptContext` 对群聊读取 QQ `windowInfo`（含当前触发轮）：QQ 窗口覆盖轮次计入联合 20 轮；若 QQ 已满 20 轮或 `boundary` 为 `max-rounds`/`gap`/`max-age`/`max-chars`，不再向 Life 追加旧行。
  - 尚有剩余名额时，向 Life `getPromptContext` 传 `maxTurns = 20 - roundCount`、`excludeMessageIds`（QQ 窗口内消息 ID）、`beforeAtMs`（QQ 最早行时间）、`minAtMs`（`maxAgeMinutes` 截止）、`gapMinutes`；Life 只补更早轮次，不把两路各 20 轮叠加。
  - QQ 无时间线（如重启后首轮由 Host 触发）时允许 Life 默认最多 20 轮兜底；重启后由持久 `group_journal` 提供干净记录。
  - 群聊 `groupTopics` 缺失时保持旧路径兼容（不抛错）。
- `overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs`
  - `groupContext(chatId,maxChars,options)` 支持 `maxTurns`（默认 6，上限 20）、`excludeMessageIds`、`beforeAtMs`、`minAtMs`、`gapMinutes`、`excludeBlock`。
  - 选择时按 `roundKey` 归并同一轮，保证同一轮多条消息不被拆开；按 `beforeAtMs`/`minAtMs` 过滤；按相邻轮时间空档停止；`excludeBlock` 以完整格式化行多重集精确匹配，先跳过再占字符预算，不用宽泛子串误删。
  - 旧无 `source`、`user_text` 含回溯污染的记录在读取时保守跳过；新清洗行带 `source` 不受误伤。

### 2.3 稳定身份、去重与 SQLite 兼容迁移

- `overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs`
  - `group_journal` 增加列：`source`、`message_id`、`turn_key`、`round_key`（均有默认空值，新库建表包含；旧库 `PRAGMA table_info` 检测后 `ALTER TABLE ADD COLUMN` 增量迁移，旧行原样保留）。
  - 建立 `(group_id, turn_key) WHERE turn_key <> ''` 部分唯一索引；`appendGroupTurn` 使用 `INSERT OR IGNORE`，仅实际插入后裁剪并返回布尔值；旧调用无 `turnKey` 时仍每次插入。
  - `recentGroupTurns` 透传新字段。未引入新表/新存储框架，`QQ_STORE_SCHEMA_VERSION` 保持 1。
- `overlay/dsh-onebot-qq/lib/bridge.js`
  - `_lifeTrackUser` 群聊从 tag `<user_message ... mid>` 或 plain 严格群抬头提取 QQ message_id，生成 `source:'qq-group-inbound'` 与基于 `GroupTopicBuffer.roundKeyForMessage` 的稳定 `roundKey`；`_lifeFinishTurn` 不用 Host messageId 冒充 QQ ID。
  - `_lifeTrackAssistant` 按 `event.data.message.id` 去重；无身份时全部保留，允许小满连发相同短气泡；不按文本去重。
  - `rememberBotGroupMessage` 保留出站 `meta.messageId`、写入 `source:'qq-bot-outbound'`，多气泡各有稳定身份。

### 2.4 journal 只写可信当前消息与历史污染负例

- `qq-owner-bridge.mjs` 的 `parseGroupUserText` / `isPollutedGroupJournalText`：
  - tag 信封取最后一个非 `nickname="群聊话题回溯"` 的 `<user_message>` 正文与 `mid`；plain 取最后一个严格群抬头后的缩进正文与编号。
  - 只有回溯污染标记而找不到当前消息时返回空，不落库、不回流；引用行与真正问题保留。
  - `recordGroupTurn` 使用清洗后的当前消息与实际回复；稳定 `turnKey` 优先 `source + messageId`，缺失时才用 `groupId + source + at + 文本 hash` 兜底，不纯按文本去重；重复 `turnKey` 返回 `duplicate: true` 且不重复写行。

### 2.5 引用越界与隔离

- `overlay/dsh-onebot-qq/lib/inbound.js`：群聊引用在展开前检查 `ctx.isGroupQuoteInWindow(chatId, quoteId)`；窗口外引用不调用 `expandQuote`，改用中性占位 `[引用了一条窗口外的旧消息，内容已省略]`，并记录 trace 原因 `quote_window_blocked`；没有该 seam 的旧测试桩保持原行为。
- `overlay/dsh-onebot-qq/lib/bridge.js`：`isGroupQuoteInWindow` 用本群 `GroupTopicBuffer.isMessageInWindow` 判断最近 20 轮可见窗口；feature 关闭或无 `groupTopics` 的兼容路径返回 true。
- `overlay/dsh-onebot-qq/lib/trace.js`：新增 `quoteWindowBlocked` 原因。
- 群与群、群与私聊隔离沿用 chatId/群号 SQLite 分区；联合提示词与 Life journal 均按本群过滤，不读取 owner 私聊或其他群。

## 3. 验证结果

### 3.1 本地执行

- 环境：Windows，Node v22.23.2（`node:sqlite` ExperimentalWarning 为预期）；合成数据；探针内 `globalThis.fetch` 守卫，`networkCalls=0`、`modelCalls=0`。
- **前置 19 项探针复跑**：在未修改 PR #54 快照（`wt-54`，对比 C08）上复跑原 19 项，**19/19 PASS**（`evidence/baseline-r13-probe-output.txt`、`evidence/baseline-r13-summary.json`；为逐字符对比另以与候选一致的合成 ID 复跑，同样 19/19 PASS，见 `evidence/baseline-r13-consistent-output.txt`）。
- **4 项提案验证复跑**：对候选运行原 `r13-p09-proposal-check.mjs`，**4/4 PASS**（`evidence/proposal-check-output.txt`）。
- **候选综合探针**：`docs/research/R14-D09-CONTEXT/fixtures/r14-d09-context-probe.mjs`，**20/20 PASS**，`networkCalls=0`、`modelCalls=0`（`evidence/r14-d09-results.json`、`evidence/r14-d09-run-output.txt`、`evidence/source-manifest.json`、`evidence/samples/`）。
  - 覆盖：F1–F4 对应原 19 场景的修复后断言、真实 `_lifeTrackUser → _lifeActivateTurn → _lifeTrackAssistant → _lifeFinishTurn` 生命周期、21 轮、连发 3 条 + 2 气泡、纯闲聊 22 轮、引用窗口内/窗口外、话题切换、跨群/私聊、联合 8+12=20 轮、重启兜底、历史污染旧行、重复同文本不同消息 ID、同轮聚合、真实字符/字节量测。
- **新增回归测试**：`test/r14-d09-group-context.test.mjs` **15/15 PASS**，已纳入 `check-all`；相关既有测试（T09 隔离、`qq-owner-bridge`、`qq-durable-store`、T12 入口隔离等）通过。
- **`check-all` 本地**：语法检查 208 文件通过；发行补丁覆盖通过；隐私扫描通过；设计基线锁定通过；离线测试 **489/490 PASS**（74 个测试文件，含新增 15 项）。唯一失败是既有无关 Windows 环境测试 `QQ 群表情包图库：拒绝指向图库外的符号链接，保留正常图片`（`fs.symlink` 报 `EBADF`，PR #54 本地基线同样失败，与本次改动无关）。日志见 `evidence/check-all-local-output.txt`。
- **发行重放**：`verify-patch-coverage` 通过；`verify-patch-apply --local-archives` 通过（两个包共 90 个 overlay 文件逐字节 LF 归一一致）；**AST 提取校验通过**；`XIAOMAN_AST_AUDIT=1 verify-patch-apply --local-archives` 通过（`ast-regressions` 无 forbidden/expandedCycles；`unresolved=0`；`evidence/verify-patch-coverage-and-apply-output.txt`、`evidence/ast-verify-output.txt`、`evidence/verify-patch-apply-ast-output.txt`）。
- **Windows CI（GitHub Actions，实际已核实）**：隔离 Draft PR #75 的 Windows 工作流 [run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53009588588) 对产品代码候选提交 `71f596b979c97c88f9d611cd55c3bab5191d447a` **success**；`check-all (windows-latest)` 全部步骤通过，包括语法/补丁覆盖/隐私/离线测试、固定上游补丁重放与 overlay 对比、AST 提取、`XIAOMAN_AST_AUDIT=1` 依赖图审计与产物保留。托管 Windows Runner 未复现本地符号链接 EBADF，确认该失败属于本机环境既有问题。

### 3.2 上下文实际字符/字节变化（同候选数据与同 ID 基线逐场景实测）

口径：对候选与未修改基线使用相同合成 ID/文本。字符=JS 字符串长度，字节=UTF-8 字节数；**未测真实 Tokenizer，禁止解读为实际 Token 节省**。

| 场景 | 基线（修复前实测） | 候选（修复后实测） | 变化 |
|---|---|---|---|
| S1 20 轮（1+1，QQ 40 条 + Life 联合） | 1877 字符 / 4043 字节（含生活 555/1497 重复脏行） | 1322 / 2546（Life 联合段 0） | **-555 字符 / -1497 字节**（-29.6% / -37.0%） |
| S1 21 轮（1+1） | 1860 / 4020 | 1305 / 2523 | **-555 / -1497**（-29.8% / -37.2%） |
| S2a 连发 20 轮（3 条+2 气泡，5 条/轮） | 1936 / 4096（仅 40 条=8 轮） | 2957 / 5261（100 条=20 轮） | **+1021 / +1165**（+52.7% / +28.4%，恢复 12 轮必要上下文） |
| S2a 连发 21 轮 | 1936 / 4096（8 轮） | 2941 / 5239（20 轮） | **+1005 / +1143**（+51.9% / +27.9%，恢复第 2–21 轮） |
| S2b 纯群友闲聊 22 轮 | 910 / 1774（22 轮全量） | 834 / 1652（第 3–22 轮 20 轮） | **-76 / -122**（-8.4% / -6.9%） |
| S3 引用/切换 21 轮 | 1804 / 3774（18 轮，从第 4 轮切入） | 1428 / 2580（第 2–21 轮 20 轮完整） | **-376 / -1194**（-20.8% / -31.6%，同时补齐缺失轮次） |
| S5 真实生命周期 8 轮 | 1242 / 2928（含 551/1493 回溯题头脏 Life 段） | 691 / 1435（Life 联合段 0，journal 干净） | **-551 / -1493**（-44.4% / -51.0%） |
| 联合边界（QQ 8 轮 + Life 更早 12 轮=20 轮） | 无联合上限（旧实现各自取数叠加） | 1355 / 2473（QQ 688/1432 + Life 667/1041） | 20 轮联合上限实测样本；不叠加成 40 轮 |

补充：`burst20` 若只按旧窗口参数对候选干净数据重算（`maxRounds:0,maxMessages:40`）为 1668 字 / 3200 字节，候选为 2957 / 5261（+1289 / +2061），用于说明 F2 是恢复必要内容而非压缩；旧参数重算不等同修复前脏 journal，修复前真实基线以上表为准。完整数字见 `evidence/r14-d09-results.json` 与 `evidence/baseline-r13-summary.json`。

### 3.3 关键源码指纹（候选，工作树实测）

| 文件 | bytes | git blob SHA-1 | SHA256 前 12 |
|---|---|---|---|
| `overlay/dsh-onebot-qq/lib/group-topic.js` | 15885 | `98ee662ae21b2e69f8fcc6c6a1c9a135ae7045a3` | `c02d827e0b48` |
| `overlay/dsh-onebot-qq/lib/inbound.js` | 61770 | `737a671663362d3fb8e35515ccf14eb6bec23054` | `0de29b47ce7c` |
| `overlay/dsh-onebot-qq/lib/trace.js` | 16883 | `1c9b2411fcd894c35e412db41744019fe21fd349` | `f536df266288` |
| `overlay/dsh-onebot-qq/lib/bridge.js` | 160655 | `a86b6a637cf68d840be3c5f3e4d75908ee4cdc26` | `7f5c6674ec59` |
| `overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs` | 36443 | `bd908e22a1407e4ec4f56aabc7ba6838319de649` | `b7eb390a2b64` |
| `overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs` | 20750 | `2c02b0586a4d72ac8afd98ebc9535ebce09d3a5c` | `b92bae607fa4` |

完整 SHA256 见 `evidence/source-manifest.json`。

## 4. 交付物与复现

- 改动产品文件（6 个）：`overlay/dsh-onebot-qq/lib/{group-topic.js,inbound.js,trace.js,bridge.js}`、`overlay/dsh-dafeiyu-life/lib/{qq-owner-bridge.mjs,qq-durable-store.mjs}`。
- 发行补丁同步：重新生成 `patches/dsh-onebot-qq-final-sync.patch`、`patches/dsh-dafeiyu-life-final-sync.patch`（覆盖全部新增/修改 overlay 文件；`verify-patch-coverage` 与 `verify-patch-apply` 通过）。
- 测试与夹具：
  - `test/r14-d09-group-context.test.mjs`、`test/helpers/r14-d09-context-sandbox.mjs`、`test/helpers/chat-bridge-sandbox.mjs`（仅补 `isSilenceText` 桩表达式）
  - `docs/research/R14-D09-CONTEXT/fixtures/r14-d09-context-probe.mjs`
- 证据目录：`docs/research/R14-D09-CONTEXT/evidence/`
  - `r14-d09-results.json`、`r14-d09-run-output.txt`、`source-manifest.json`
  - `baseline-r13-summary.json`、`baseline-r13-probe-output.txt`、`baseline-r13-consistent-output.txt`
  - `proposal-check-output.txt`
  - `check-all-local-output.txt`（已脱敏本机用户目录路径）
  - `verify-patch-coverage-and-apply-output.txt`、`ast-verify-output.txt`、`verify-patch-apply-ast-output.txt`
  - `samples/`：S1/S2/S2b/S3/联合/隔离/重启/体积样本
- 复现命令（在候选仓库根目录）：
  ```
  node docs/research/R14-D09-CONTEXT/fixtures/r14-d09-context-probe.mjs
  node --test test/r14-d09-group-context.test.mjs
  node scripts/check-all.mjs
  node scripts/verify-patch-coverage.mjs
  node scripts/verify-patch-apply.mjs --local-archives <pinned-tarballs-dir>
  node scripts/ast-audit/verify.mjs
  XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned-tarballs-dir>
  ```
- 远端交付：隔离 Draft PR #75 https://github.com/pka666666/dsh-xiaoman-life-kit/pull/75 ；head `codex/r14-d09-context-20270101`，base 为固定基线分支 `codex/r4-h08-c-t12a-t12b-s11-combo-20261231`（PR #54 head，提交 `04912042fe1a2b79d5c2881859bbeaef72d54058`）；产品代码候选提交 `71f596b979c97c88f9d611cd55c3bab5191d447a`；Windows CI [run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53009588588) success。本报告与证据位于同分支 `docs/research/R14-D09-CONTEXT/`。
- 未完成/限制：T09 前置未满足，本候选仅 Draft，不开放功能、不合并；本地 Windows 唯一失败为既有符号链接测试（见 3.1，CI 已通过该测试）；不添加 reviewer、不 @ 用户、不发送邮件、不重复评论。

## 5. 风险与未发生事项

- 未新增模型调用（`modelCalls=0`），未新增对话框架；未改动主人私聊、其他群、人格/权限/记忆门控逻辑。
- `group_journal` 的 4 列增量迁移为向后兼容变更；旧行保留默认空来源并走保守污染过滤，不回灌旧回溯块。
- 未实测真实 Tokenizer，不报告实际 Token 节省；字符/字节变化仅用于验证必要上下文与重复/污染清理。
- 未添加 reviewer、未 @ 用户、未发送邮件、未重复评论；仅建立隔离 Draft 候选并回读远端证据。
