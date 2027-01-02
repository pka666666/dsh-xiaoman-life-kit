# R20-D09-CONTEXT-R4｜群聊上下文收尾（隔离 Draft 候选）

- 任务编号：`R20-D09-CONTEXT-R4`
- 会话名称：`R20-D09-CONTEXT-R4｜群聊上下文收尾`
- 日期：2027-01-02
- 固定开发基线 PR #85：`bf3e7536049b8c5e750109740dbefd0c1fc0bc1c`（`codex/r18-d09-context-r3-20270102`）
- 独立退回报告：`fb2a59cc018196e117b000c4f5bb2c588c92b016`（`codex/r19-v09-context-r3-20270102`，R19-V09-CONTEXT-R3 独立验收 9 PASS / 3 FAIL）
- 候选分支：`codex/r20-d09-context-r4-20270102`（从固定基线 `bf3e753...` 切出，独立 Draft PR #89，base 为 PR #85 分支）
- 候选代码提交：`6e8c92698841d8edc085b7262da84c1fa12fa32a`（parent `bf3e7536049b8c5e750109740dbefd0c1fc0bc1c`，tree `4ece8a59dd4eaf5992f8506dc523557da8c16a52`）
- 范围：仅处理 R19 剩余阻断残余——管理员 `/steer` 指令在内存账本丢失（热重载/重启）、宿主事件重复投递、派发账本容量溢出三种情况下被误记为群友发言；优先使用宿主消息 `source` 的结构化元数据定位身份归属，不依赖用户可伪造的正文标记/关键词，不新增模型调用、不新增第二套账本、不扩大功能范围。全部验证为合成数据离线执行，未运行真实 QQ/NapCat，未合并、未部署。

## 1. 结论摘要

| 验证项 | 固定基线 `bf3e753...` | 候选工作树 |
|---|---|---|
| R19 独立验收 12 项探针（原 fixture，未改探针本体） | **9 PASS / 3 FAIL**（RED，失败 R19-IND-04/05/06） | **12 PASS / 0 FAIL**（GREEN） |
| R15 首轮独立 27 项探针（原 fixture） | 27 PASS / 0 FAIL | **27 PASS / 0 FAIL** |
| R17 第二轮独立 27 项探针（原 fixture） | 27 PASS / 0 FAIL | **27 PASS / 0 FAIL** |
| 新增 R20 回归测试 `test/r20-d09-group-context-r4.test.mjs`（4 项） | — | **4 PASS / 0 FAIL** |
| `scripts/check-all.mjs`（本机 Windows / Node 22.23.4） | — | 语法/发行补丁覆盖/隐私扫描/设计基线全部通过；**514/514 PASS**（77 个测试文件） |
| 发行补丁覆盖 | — | 通过（Life 53 个补丁文件 + 1 上游原样；OneBot 36 个补丁文件；各 2 个增量同步层） |
| 发行补丁逐字节重放（固定 npm 归档） | — | Life 54 文件 + OneBot 36 文件 LF 归一逐字节一致；runtime 检查通过 |
| AST 审计（`XIAOMAN_AST_AUDIT=1`） | — | **440 节点 / 1109 边 / unresolved 0 / forbidden [] / expandedCycles []**（与 R18 基线持平） |
| `scripts/ast-audit/verify.mjs` | — | 通过（Acorn 提取 fixtures 与图集成 fixtures） |
| Windows CI `check-all (windows-latest)` | — | **success**（代码提交 `6e8c926...`，run/job 见 §6） |
| 新增模型/网络调用 | — | **0**（全部探针 `networkCalls=0, modelCalls=0`；实现不新增调用/依赖） |

**一句话结论**：R19 三个失败场景已全部修复，且管理员 `/steer` 的引号与代码内容保真度同步恢复（R19-IND-07 `steerStraightQuotes=true`）；正常群聊、自动 steer 真实入站、20 轮联合上下文、隐私隔离和发行/AST 门禁均保持通过。

## 2. R19 三个失败场景逐项复验

| 场景 | R19 探针 | 基线 `bf3e753...` 现象 | 候选结果 | 修复依据 |
|---|---|---|---|---|
| 热重载/重启导致内存账本丢失 | `R19-IND-04` | 重启后重放宿主事件写入 1 行 `source=qq-group-inbound, message_id=""`，文本进入 `groupContext` | **PASS**：`rows=0`，`groupContext` 不含 steer 文本 | 宿主消息 `source.qqDispatch` 随会话事件持久化，重启后仍可读取 `journalable:false, source:'qq-steer'` |
| 宿主事件重复投递 | `R19-IND-05` | 首次事件被账本消费后，重复投递 2 次新增 2 行群友 journal | **PASS**：3 次投递 `rows=0`（tag/plain 两种样式回归测试均验证） | 每次重放携带同一结构化来源元数据，不依赖一次性消费账本 |
| 派发账本容量溢出 | `R19-IND-06` | 8 条后续派发将 steer 条目挤出容量 8 的账本，steer 宿主事件被写成群友 journal | **PASS**：`steerRows=0`；溢出后正常群消息仍按 `qq-group-inbound` 正常入 journal | 账本被挤出不影响宿主消息 source 上的结构化归属；派发账本仅保留为旧事件回退 |
| （关联）引号/代码保真 | `R19-IND-07` | `steerStraightQuotes=false`，直引号被替换为全角字符 | **PASS**：`steerStraightQuotes=true`，直引号/单引号/反引号/代码行保留，尖括号仍转义 | `commands.js` 取消 `/steer` 的直引号替换，仅保留 `<`/`>` 信封转义 |

## 3. 实现说明（可信结构化来源，不新增第二套账本）

- **宿主消息 `source` 携带结构化派发归属**（`overlay/dsh-onebot-qq/lib/bridge.js`）
  - `steerMessage(chatId, text, options)` 与 `dispatchFollowup(...)` 通过 `_groupDispatchSource(meta)` 构造宿主消息 `source`：
    `{ kind: 'plugin:dsh-onebot', qqDispatch: { journalable: boolean, source: 'qq-group-inbound' | 'qq-steer' | 'qq-bystander-review' | 'internal-prompt' } }`。
  - `/steer` 仍以 `journalable:false, source:'qq-steer'` 写入宿主消息 source；忙回合自动 steer 以 `journalable:true, source:'qq-group-inbound'` 写入，保持真实群友身份；旁观回顾/内部问候同样附带既有语义的结构化来源。
  - 该字段位于宿主会话消息的 `source`，随 `user/message` 事件持久化/重放；QQ 群正文只进入 `content`，无法改写 `source`，因此不是可由用户伪造的正文标记或关键词。没有新增数据库表、文件、缓存账本或后台队列，也没有新增模型调用。
- **Life 回合归属优先读取结构化来源**（`bridge.js`）
  - 新增 `_groupDispatchMetaFromSource(source)`：仅当 `source.kind === 'plugin:dsh-onebot'` 时读取 `source.qqDispatch`，将 `journalable` 归一为布尔、来源归一为固定白名单；未知或畸形字段回落到安全内部来源，不信任其他 kind 或正文内容。
  - `_lifeTrackUser` 中 `sourceDispatchMeta` 优先于既有内存账本 `ledgerDispatchMeta`；内存账本仍按原逻辑消费一次作为旧事件/测试兼容回退，但没有变成第二套账本，也没有把持久化职责转到正文文本。
  - 对 `journalable:false` 的内部来源（含 `qq-steer`）保持不写群 journal、不进入 `groupContext`；对 `kind==='user'` 的宿主/Web 群消息仍固定 `host-user`、不解析字面信封；正常 `plugin` 真实入站仍通过既有可信入站元数据/框架信封恢复 `message_id` 与轮次。
- **管理员 `/steer` 引号/代码保真**（`overlay/dsh-onebot-qq/lib/commands.js`）
  - `handleSteerCommand` 将 `escapeEnvelopeText(raw, { quotes: true })` 改为 `escapeEnvelopeText(raw)`：正文尖括号仍替换为 `‹`/`›`，因此 tag 信封不能闭合/伪造标签或 `mid` 属性，plain 仍由 `wrapPlainMessage` 逐行缩进；直引号、单引号、反引号与代码文本保持原样。
  - `overlay/dsh-onebot-qq/lib/group-topic.js` 仅同步 `escapeEnvelopeText` 注释（`quotes:true` 用于旁观回顾等），行为未改。
- **未改动区域**：群聊 20 轮联合硬上限、隐私/群隔离逻辑、旁观回顾转义/不落 journal、Life `recordGroupTurn` 防御、真实 QQ/模型调用路径均保持不变；未新增依赖、配置项或公开能力。

## 4. 验证结果

### 4.1 独立探针（原 fixture，未修改探针本体）

- R19 12 项：基线 `9 PASS / 3 FAIL`（`evidence/r19-ind-baseline-output.txt`、`evidence/r19-ind-baseline-results.json`）；候选 **`12 PASS / 0 FAIL`**，`networkCalls=0, modelCalls=0`（`evidence/r19-ind-candidate-output.txt`、`evidence/r19-ind-candidate-results.json`）。
  - 关键观测：`R19-IND-04 {rows:0}`；`R19-IND-05 {rows:0}`；`R19-IND-06 {steerRows:0, allRows:0}`；`R19-IND-07 {steerStraightQuotes:true}`；`R19-IND-08` 隐私隔离保持；`R19-IND-12` 单次派发/零网络零模型保持。
- R15 27 项：候选 **27/27 PASS**（`evidence/r15-candidate-output.txt`、`evidence/r15-candidate-results.json`）。
- R17 27 项：候选 **27/27 PASS**（`evidence/r17-candidate-output.txt`、`evidence/r17-candidate-results.json`）。
- 探针 fixture 均按报告固定提交原样运行：R15 `983bf3d...`、R17 `f7fe68b...`、R19 `fb2a59cc...`；哈希见 `evidence/source-manifest.json`。

### 4.2 新增 R20 回归测试（4 项，全部 PASS）

`test/r20-d09-group-context-r4.test.mjs`（复用独立离线沙箱 `test/helpers/r18-d09-context-r3-sandbox.mjs`）：

| 用例 | 断言要点 | 结果 |
|---|---|---|
| R20-D09-01 | `/steer` 宿主消息 `source.qqDispatch={journalable:false,source:'qq-steer'}`；关闭旧实例、保留 Life DB、清空内存账本重启后重放不写 journal、不进 `groupContext`；重启后正常群消息仍写 `qq-group-inbound` | PASS |
| R20-D09-02 | tag/plain `/steer` 首次宿主事件消费后，同一事件再重复投递 2 次（共 3 次）仍 `journalRows=0`，不进 `groupContext` | PASS |
| R20-D09-03 | `/steer` 后 8 条正常群入站把容量 8 的派发账本挤出，steer 宿主事件仍不写 journal；随后一条真实群入站仍正常入 journal 并保留 `message_id` | PASS |
| R20-D09-04 | `/steer`（tag/plain）保留双引号、单引号、反引号、代码行；尖括号仍转义为 `‹tag›`；信封标签数正确、解析 `messageId` 为空 | PASS |

输出：`# tests 4 # pass 4 # fail 0`（`evidence/r20-regression-tests.txt`）。

### 4.3 全量门禁、发行与 AST

- `node scripts/check-all.mjs`（本机 Windows，Node 22.23.4）：语法检查 209 文件、补丁覆盖、隐私扫描、设计基线锁定全部通过；离线测试 **514/514 PASS**（77 个测试文件，含新增 4 项；`evidence/check-all-candidate.txt`）。
- `node scripts/verify-patch-coverage.mjs`：通过；仅更新 `patches/dsh-onebot-qq-final-sync.patch`（16 文件），base 与 overlay-sync 层未改（`evidence/verify-patch-coverage.txt`）。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <固定归档>`：通过；`dsh-dafeiyu-life@2.8.7` 54 文件、`dsh-onebot-qq@0.12.1` 36 文件 LF 归一逐字节一致；`agreement-runtime` / `memory-runtime` / `verify-session-rebind` 通过；`ast-inventory {nodes:440, edges:1109, unresolved:0, external:666, dynamic:4, cycles:2}`；`ast-regressions {forbidden:[], expandedCycles:[]}`；`architecture-boundaries []`；`missingClassified:0`（`evidence/verify-patch-apply-ast-output.txt`）。本轮未新增 import，节点/边数与 R18 基线一致。
- `node scripts/ast-audit/verify.mjs`：Acorn 提取与图集成 fixtures 均通过（`evidence/ast-verify-output.txt`）。
- 固定上游归档 SHA256 与候选修改文件指纹见 `evidence/source-manifest.json`。

## 5. 改动清单

- 产品代码（3 个 overlay 文件；其中 `group-topic.js` 仅注释同步）：
  - `overlay/dsh-onebot-qq/lib/bridge.js`（结构化 `source.qqDispatch` 写入与优先读取）
  - `overlay/dsh-onebot-qq/lib/commands.js`（`/steer` 仅转义尖括号，保留引号/代码）
  - `overlay/dsh-onebot-qq/lib/group-topic.js`（仅注释）
- 发行补丁：
  - `patches/dsh-onebot-qq-final-sync.patch`（同步 `lib/bridge.js`、`lib/commands.js`、`lib/group-topic.js` 新 diff）
- 回归测试：
  - `test/r20-d09-group-context-r4.test.mjs`（新增 4 项）
- 报告与证据：
  - `docs/research/R20-D09-CONTEXT-R4/R20-D09-CONTEXT-R4.md`
  - `docs/research/R20-D09-CONTEXT-R4/evidence/`

关键源码指纹（候选）：`bridge.js` blob `7e81e7e0e8ac` / SHA256 `6d3cc88d8e1a...`；`commands.js` blob `c36f4a6a5937` / SHA256 `eed32372a2dc...`；`group-topic.js` blob `0b35f931cd7a` / SHA256 `df889bf3708e...`；`final-sync.patch` blob `f426ddeb5580` / SHA256 `08a613e96c6a...`；新增测试 blob `cad37520e474` / SHA256 `d1af14ef9f12...`（完整值见 `evidence/source-manifest.json`）。

## 6. 远端交付与 CI 回读

- 隔离 Draft PR：[PR #89](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/89)，`draft=true`、`open`，base 为固定开发基线分支 `codex/r18-d09-context-r3-20270102`（PR #85 head `bf3e753...`），head 分支 `codex/r20-d09-context-r4-20270102`。
- 候选代码提交：`6e8c92698841d8edc085b7262da84c1fa12fa32a`（parent `bf3e7536049b8c5e750109740dbefd0c1fc0bc1c`，tree `4ece8a59dd4eaf5992f8506dc523557da8c16a52`，5 个文件；远端分支回读一致）。
- Windows CI（实际回读，2027-01-02）：
  - [CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53281321987)：`event=pull_request`、`head_sha=6e8c92698841d8edc085b7262da84c1fa12fa32a`、`status=completed`、`conclusion=success`。
  - [check-all (windows-latest) job](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53281321987/job/165004491090)：`success`；步骤依次为 Set up job / Checkout / Setup Node.js 24 / Syntax, patch coverage, privacy scan, offline tests / Apply pinned upstream patches and compare to overlay / Install isolated AST audit parser / Verify real AST extraction / Audit patched release dependency graph with AST / Preserve dependency inventory evidence / Post Setup Node.js 24 / Post Checkout / Complete job，全部 `success`（`evidence/windows-ci-result.json`）。
- 报告与证据随后以 docs 提交补充到同一分支（不改产品代码/测试/补丁）；未发送额外 GitHub 通知、未 @ 人、未请求 reviewer、未发 PR 评论、未发送邮件。
- 约束执行：未合并、未部署、未改 `management/status`、未运行真实 QQ 宿主；全部探针与测试只读/合成数据、零网络、零模型调用。

## 7. 风险与边界

- 结构化归属依赖宿主会话消息保留 `source` 扩展字段；已核对固定宿主 `dsh-llm`/`dsh-session` 的消息构造与事件校验会保留未识别的 source 元数据字段。旧版本已存在的历史宿主事件若没有 `qqDispatch`，仍回落到既有内存账本/框架信封/合成文本兜底，不在本轮迁移历史数据。
- 内存派发账本与入站元数据仍保持原有 8 条上限与“使用即删”语义，仅作兼容回退；不持久化、不跨群共享。新 `/steer` 宿主消息即使丢失账本、重复投递或被后续派发挤出，也由自身 `source` 元数据确定归属。
- 未运行真实 QQ/NapCat、真实模型或真实 Tokenizer；所有结论限于固定上游归档 + 指定合成探针与 Windows CI 实际回读。
