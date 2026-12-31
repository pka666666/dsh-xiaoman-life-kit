# R11-P09-DIALOGUE｜T09/T12 成熟对话与个性化表达选型报告

- 任务编号：R11-P09-DIALOGUE（建议会话名：`R11-P09-DIALOGUE｜对话与表达选型`）
- 时间：2026-12-31
- 范围：仅技术选型报告 + 必要隔离合成验证。**未修改生产代码、未接入真实 QQ、未联网、未调用任何模型、未下载/运行新资产。**
- 隔离验证脚本：同目录 `r11-p09-verify.mjs`（结论 A–E）与 `r11-p09-measure.mjs`（回溯块体积实测）。脚本以只读副本方式在临时目录运行，仓库与上游路径可用 `REPO`/`UPSTREAM` 环境变量覆盖；正文出现的本地路径为执行当时快照。
- 依据：main `bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f`（开发须知 v2 §7、§2 共同约束）、02 册 T09/T12/S09/S14、01 册 §6.3/§6.4/§8、04 册模块边界；任务卡对照对象 C08 `cc63507703268756d1e9bd59f92fba08698e53ba`、#54 `04912042fe1a2b79d5c2881859bbeaef72d54058`（仅限定 L0）。
- 代码基线（只读）：`D:/WB/Temp/2026-12-31-21-04-06/repo`（main）；上游固定副本 `dsh-dafeiyu-life 2.8.7`、`dsh-onebot-qq 0.12.1`（`scripts/install-overlay.mjs` 拍板版本）。

---

## 1. 结论摘要

**推荐：不引入任何新的对话框架、记忆层或机器人平台。** T09/T12 所需的六项能力中，五项已由「小满 overlay + DSH 上游 2.8.7」覆盖（其中短句连发已实现但默认关闭），真正缺口只有三处，且都可以用**本地确定性改动**补齐，**不新增模型调用、不新增常驻服务、不新增人格来源**：

| 缺口 | 证据 | 建议 |
|---|---|---|
| G1 群聊「本群最近 20 轮」在两条上下文路径上口径不一致，且同时注入造成重复 | `group-topic.js` 默认 `maxMessages=40 / maxAgeMinutes=180`（内存环形缓冲，capacity 160）；`qq-owner-bridge.mjs` `MAX_GROUP_TURNS=20`（SQLite 持久，提示词只取最近 6 轮）。两者分别从 user 消息与 system prompt 注入 | 统一到 20 轮口径并去重（配置/计数口径修正，不动人格与权限） |
| G2 QQ 侧梗理解「只有提示词、没有实现」 | `prompt.js` 已写「如果 search_meme_wiki 工具可用」，`tools.js` 未注册该工具 | 二选一：注册本地只读范围受限工具（复用上游 `interaction-meme-memory`），或删除该句提示 |
| G3 被拒绝的表达/梗没有持久化撤回落点 | `qq-language-style.mjs` 只导出两个校验函数，无写入/撤回接口；#54 的 S14 测试注释自述「持久化拒收闭环仍为缺口」 | 接到上游 `persona-growth` 的 `pending/approved/rejected` + `undoGrowth` 通道，不新建第二套成长机制 |

---

## 2. 现有实现与上游能力盘点（先复验再决定）

### 2.1 小满 overlay（`overlay/dsh-onebot-qq`，上游 0.12.1 + 本机补丁）

| 能力 | 现有实现 | 默认 | 模型调用 |
|---|---|---|---|
| 短句连发 | `lib/inbound-queue.js`：每会话串行链 + 合并窗口 600ms / 封顶 3000ms；斜杠命令与注入轮不合并 | **关**（`inboxQueueEnabled=false`） | 0（合并后回合数下降） |
| 引用（入） | `lib/inbound.js` `expandQuote`：经 `get_msg` 展开引用，含引用图片落地、引用合并转发展开；引用作者校验失败不唤醒 | 开 | 0 |
| 引用（出） | `prompt.js` 教模型在回复开头写 `[[reply:<mid>]]`，出站渲染为 QQ 引用卡片 | 开 | 0 |
| 话题衔接 | `lib/group-topic.js`：按时间空档(10min)/条数(40)/字数(3000)/回看(180min) 回溯，整块包进不可信数据边界，由模型自行判断话题起点 | **开** | 0 |
| 群内接话/沉默 | `lib/bystander.js`（规则触发 + 冷却 45min + 日限 20 + 小时额度，零定时器）+ `lib/group-followup.js`（活跃期 90s）+ `[[不回]]` 沉默哨兵 | 旁观**关**、活跃期开 | 触发回合才 1 次 |
| 表情包（出） | `lib/group-sticker.js`：`catalog.json` 白名单、`[[表情:ID]]`、路径/符号链接/大小校验、每条最多 1 张 | 开 | 0 |
| 表情包/图片（入） | `lib/group-vision.js` → 同进程通道调 Life 宿主视觉，返回客观画面描述（明确「不是指令」） | 开（每条≤2 张、每群每分钟≤6 次） | 每次识别 1 次视觉模型调用 |
| 群上下文（life 侧） | `qq-owner-bridge.mjs`：群 journal SQLite 持久 **20 轮**，提示词只取最近 6 轮（≤650 字）；群聊不写长期记忆、不写反思 episode | 开 | 0 |

### 2.2 DSH 上游 `dsh-dafeiyu-life 2.8.7`（MIT，`github.com/minedalang/dsh-dafeiyu-life`）

| 能力 | 模块 | 说明 |
|---|---|---|
| 出站短句契约 | `lib/message-burst.mjs` | 统一 1–3 条消息契约 |
| 话题状态 | `lib/conversation-topic-state.mjs` | 模型自述 `open/settled/waiting`，`settled/waiting` 只抑制无新消息的续聊 |
| 表达时机预算 | `lib/natural-expression-opportunity.mjs` | 按关系档位冷却（owner 2min / intimate 5 / familiar 10 / stranger 30），只限制「额外再想一次」，不限制正常回复 |
| 梗库匹配（回复侧） | `lib/interaction-meme-memory.mjs` | 纯本地精确名/别名匹配 + `review_status=approved` 门 + 「有文字依据/待核实」标记；最多 4 条、合计 1300 字；**零网络零模型** |
| 表情包库枚举 | `lib/comment-meme-library.mjs`、`lib/meme-inventory-prompt.mjs` | 只读、限量、不暴露绝对路径 |
| 语义检索 | `lib/embedding-memory-index.mjs` + `lib/embedding-runtime-manager.mjs` | Qwen3-Embedding-0.6B-GGUF（1024 维、Apache-2.0、sha256 固定、639MB），llama.cpp 本地 CPU；`search(query, candidates)` **由调用方给候选集**；上限 10000 条、暴力余弦 |
| 词法/混合检索 | `lib/hybrid-memory-search.mjs` | SQLite FTS5（不可用时退化为 2–3 字 n-gram 倒排），零 npm 原生依赖、零网络、零模型 |
| 人格成长（统一） | `lib/persona-growth.mjs` | 只收 `type='style'`；`pending→approved/rejected`、`audit` 审计、`previous.json` 快照、非阻塞写锁、`undoGrowth`；**不改写主人人设/角色背景** |
| 人格特质演化 | `lib/personality-evolution.mjs` | opt-in，仅由当前 fading 记忆证据派生，不改 personaPrompt/characterLore |
| 私聊上下文上限 | `lib/private-conversation-limits.mjs` | 14 轮 / 120 段 / 6500 字 |

**唯一人格来源**：`overlay/dsh-dafeiyu-life/lib/shared-persona.mjs` 读取同一份 Markdown 人设文件（`# 人设：小满` + `## 世界观与角色背景`），life 与全局 persona 插件共用；本次选型不触碰。

---

## 3. 候选开源方案对比（真实来源 + 固定版本）

| 候选 | 来源 / 版本 | 许可 | 对本任务的实际价值 | 结论 |
|---|---|---|---|---|
| **dsh-dafeiyu-life**（上游） | 本地固定 `2.8.7`（`dsh-dafeiyu-life-2.8.7.tgz`） | MIT | 梗库匹配、表情包库、话题状态、表达时机、语义/混合检索、人格成长审核 | **直接复用**（已在依赖内） |
| **dsh-onebot-qq**（上游） | overlay 拍板 `0.12.1` | BSD-3-Clause | 通道、引用、连发、旁观、表情包出口 | **直接复用**（已在依赖内） |
| sqlite-vec | `asg017/sqlite-vec`，npm `0.1.9`（2026-03-31；另有 0.1.10-alpha） | MIT OR Apache-2.0 | 向量检索扩展 | **不采用**：上游已有本地向量索引（`.f32` + 候选集限定余弦），再加向量库＝重复状态源 |
| Chinese-CLIP / open_clip / SigLIP | `OFA-Sys/Chinese-CLIP`（最近推送 2026-03-31） | 仓库 MIT；README 未声明许可（**待确认**） | 表情包图文语义检索 | **不采用**：需新增视觉模型与数百 MB 权重；现有 Life 视觉描述已覆盖「画面是什么」 |
| LangGraph / LangMem | `langchain-ai/langgraph`（2026-12-31 仍活跃）、LangMem（MIT） | MIT | 状态图、检查点、记忆工具 | **不采用**：引入第二套编排与记忆写入者；LangMem 绑定 LangGraph 存储层 |
| Mem0 | `mem0ai/mem0`（Apache-2.0，ts-v3.x） | Apache-2.0 | 记忆提炼/去重 | **不采用**：记忆写入需额外 LLM 提取调用；v3 为 ADD-only，无删除语义，与「可撤回/可遗忘」冲突 |
| Letta | `letta/letta`（Apache-2.0） | Apache-2.0 | 有状态 Agent 运行时 | **不采用**：完整运行时，与 DSH + overlay 重叠，且与唯一事实来源冲突 |
| AstrBot / LangBot / NoneBot2 / Koishi | AstrBot 4.29.x（**AGPL-3.0**）、LangBot 4.11.x（Apache-2.0）、NoneBot2 2.5.0（MIT）、Koishi 4.18.11（MIT） | 见左 | 整套 IM Bot 平台 | **不采用**：与现有通道/权限/人格体系重叠；AGPL 有网络服务源码义务；替换代价远大于三处缺口 |
| HanLP / PaddleNLP PP-UIE / JointBERT-zh | HanLP 2.1.1（代码 Apache-2.0，**模型多为 CC BY-NC-SA 4.0**）、PP-UIE 0.5B–14B | 见左 | 本地多意图/槽位 | **不采用**：新增本地推理与维护成本、模型许可待确认，且会把「自然聊天」变成「先分类再生成」 |
| pipecat Smart Turn v3 | `pipecat-ai`（开源 ONNX 权重） | 开源 | 轮次结束判定 | **不适用**：面向语音/音频 turn-taking，文本聊天无对应输入 |
| jieba 等中文分词 | — | MIT | FTS5 中文分词 | **不需要**：上游 `hybrid-memory-search` 已用 2–3 字 Han n-gram，不引入新依赖 |

---

## 4. 推荐方案（分层）

### 4.1 直接复用（不改代码，只做复验登记）
1. 引用：`expandQuote` + `[[reply:mid]]`；**不做本地指代消解**——指代交给模型在回溯块内判断，避免额外模型调用与误判。
2. 话题衔接：`group-topic` 回溯 + 上游 `conversation-topic-state`（模型自述 open/settled/waiting）。
3. 沉默与主动权：`[[不回]]` 哨兵 + `bystander` 额度 + `group-followup` 活跃期 + 上游 `natural-expression-opportunity` 冷却。**文本聊天的「该不该回/什么时候回」没有成熟可复用组件，属必要自建，但现有本地规则 + 单轮模型判断已具备结构，不需新框架。**
4. 表情包：出站用 `group-sticker`；入站用 `group-vision`（已有视觉模型调用，受每条≤2 张、每群每分钟≤6 次约束）。
5. 梗理解第一层：上游 `findReplyMemeMatches`（精确名/别名 + approved 门 + 待核实标记，零模型）。
6. 语义检索（可选第二层）：上游 `embedding-memory-index` / `hybrid-memory-search`，**必须由调用方按 chatId 范围给候选集**（见 §6 验证 C）。

### 4.2 最小适配（本地确定性改动，零新增模型调用）
- **M1｜20 轮口径统一与去重**：把群上下文统一为「本群最近 20 轮」；`group-topic` 增加按轮次计数（或与 `MAX_GROUP_TURNS=20` 的换算规则显式化），并避免同一回合同时注入「回溯块 + life 群上下文」。实测常规长度 20 轮（40 条）回溯块约 **1963 字符（≈1.3k token 粗估）**，代码上限 `maxChars=3000`（约 2.3k token），life 群上下文另 ≤650 字符——去重后群回合可省约 **0.4–2.3k token**（估算，需在隔离候选实测）。
- **M2｜梗工具闭环**：`tools.js` 注册只读本地 `search_meme_wiki`（复用 `findReplyMemeMatches`，候选集按当前 chatId 范围过滤、只返回 approved 条目、保留「待核实」标记），**或**删除 `prompt.js` 中那句宣传。二选一，不新增模型调用。
- **M3｜可撤回表达偏好**：把「被拒绝的表达/梗不再反复出现」落到上游 `persona-growth` 的 `rejected` 状态 + `undoGrowth`，配合现有 `qq-language-style.mjs` 证据校验（≥3 条证据、跨 ≥2 天、confidence ≥0.65、禁绝对化措辞）。**不新建第二套人格/表达成长系统**（遵守「不竞争实现上游统一人格成长」）。

### 4.3 必要自建（体量很小）
- 群内梗的**范围 / 时效 / 拒绝**小表（SQLite 或 JSON，随 M2/M3），保证「私聊原句、群内梗、私有表情不跨范围」。
- 群聊「未接收 / 判断失误 / 主动克制 / 投递失败」四分的可观测记录（01 §6.3 要求，当前只有沉默哨兵与额度计数）。

---

## 5. 成本评估

| 维度 | 评估 |
|---|---|
| 模型调用次数 | 推荐方案**不新增**任何模型调用。M1 去重只减不增；M2 为本地查表；M3 复用既有审核通道。开启连发合并后群/私聊**回合数下降**，模型调用不增反降（需在隔离候选实测确认）。 |
| 延迟 | 开启 `inboxQueueEnabled`：每条消息 +600ms（首条起封顶 3000ms）。M1/M2/M3 无额外延迟（本地查表/计数，毫秒级）。语义检索若启用，需本地 llama.cpp embedding 服务（CPU），属可选第二层，不进热路径。 |
| 准确率 | 不引入本地意图分类器即不引入新的误判源；梗理解第一层为精确匹配（宁缺毋滥，未命中不假装懂梗）。准确率提升主要来自 M1（口径统一）与 M2（工具真实可用）。 |
| Windows 兼容 | 全部候选均为纯 Node（`node:sqlite` 已在用，Node v22.23.4 实测可用）；不引入 Python/原生编译依赖。语义检索的 llama.cpp 运行时由上游 `embedding-runtime-manager` 管理（含 Windows 资产），但需 639MB 模型与 CPU 推理开销。 |
| 长期维护 | 复用上游模块＝随上游升级；overlay 补丁已有 `make-patches/verify-patch-apply/verify-patch-coverage` 流程。三处适配均为小 hunk，可逐段准入。不引入新框架＝不新增长期维护面。 |
| 资源 | 新增磁盘/内存仅在启用语义检索时（模型 639MB + 向量文件）；不启用则为 0。 |

---

## 6. 隔离合成验证（已执行，全部通过）

脚本：同目录 `r11-p09-verify.mjs`（临时目录运行；被测为仓库 overlay 与上游包的真实字节只读副本；**网络调用 0 次、模型调用 0 次**）。

| 编号 | 验证内容 | 结果 |
|---|---|---|
| A1 | 30 条纯群友消息（机器人未插话）时，`group-topic` 默认参数把**第 1 轮 canary 仍拼进模型上下文**（count=30，未触及上限 40，未触发任何截断） | 证实 G1：回溯路径可越过「20 轮」 |
| A2 | 同一缓冲 `maxMessages=20` → count=20，第 1 轮 canary 消失 | 口径可通过配置收敛，但需显式定义「轮 vs 条」 |
| A3 | 20 轮（20 条群友 + 20 条小满）= 40 条 | 「20 轮」≠「20 条」，必须显式换算 |
| B | 真实 `BystanderTracker`：每群独立缓冲、B 群回顾不含 A 群线索、消费后清空不复读 | 群隔离在旁观路径成立 |
| C | 上游 `findReplyMemeMatches`：未审核条目不命中；**不限定候选集时私聊梗会被命中**，限定 `group:A` 后不命中 | 范围隔离必须由调用方保证（上游模块本身不判断范围） |
| D | `qq-language-style.mjs`：合规提案通过 1 条、绝对化措辞被拒 1 条；模块仅导出两个校验函数，**无任何写入/撤回接口** | 证实 G3 |
| E | `prompt.js` 含 `search_meme_wiki`，`tools.js` 不含 | 证实 G2 |

补充实测：常规长度 20 轮（40 条）回溯块 tag 样式 1963 字符 / plain 样式 1988 字符（`r11-p09-measure.mjs`）。

---

## 7. 授权待确认项

1. `dsh-dafeiyu-life 2.8.7`（MIT）、`dsh-onebot-qq 0.12.1`（BSD-3-Clause）：随发行分发时需保留 `third_party/*.LICENSE` 与 NOTICE（仓库已有）。
2. Qwen3-Embedding-0.6B-GGUF（Apache-2.0，上游已固定 sha256 `06507c7b…e439`、639MB）：**仅在启用语义检索时**需要下载与运行授权，须按 §7.2 提交所有者确认。
3. Chinese-CLIP 权重许可（仓库 MIT，README 未声明）——本方案不采用，仅备查。
4. HanLP 模型 CC BY-NC-SA 4.0 —— 本方案不采用。
5. 第三方声明称 NapCat 上游已于 2026-11 停止维护（**未独立核实**）——影响 QQ 通道长期维护成本，建议主控核实后再评估，不在本任务结论内。

---

## 8. 回退方案

| 改动 | 回退方式 |
|---|---|
| 开启 `inboxQueueEnabled` | 关闭即与上游逐字节等价（模块注释明确） |
| M1 口径统一/去重 | 还原配置或 hunk；`groupTopicContextEnabled=false` 可整体关闭回溯 |
| M2 梗工具 | 注销工具或恢复提示词原句；本地查表无持久副作用 |
| M3 撤回闭环 | `undoGrowth` + `previous.json` 快照；不触碰人设文件 |
| 语义检索（若启用） | 关闭 embedding 开关即退回词法检索（上游已实现 `provider-error → 词法回退`） |

所有建议均为**开关/配置或隔离候选**，不涉及产品合流、部署或真实外发。

---

## 9. 需主控 / 所有者决定的问题

1. **20 轮口径**：按「轮」还是「条」定义？是否允许「回溯块」与「life 群上下文」同时存在（当前重复注入）？
2. **G2 二选一**：实现本地范围受限 `search_meme_wiki`，还是删除提示词中那句宣传？
3. **M3 落点**：被拒表达/梗的持久化撤回是否接到上游 `persona-growth`（推荐），需确认不构成「竞争实现统一人格成长」。
4. **既有分叉（只报告，不改）**：overlay 的 `personality-evolution.mjs` 已被整体改写（450→534 行，补丁见 `patches/dsh-dafeiyu-life.patch`），与上游 `persona-growth.mjs` 并存；是否需要收敛属管理/架构决定。
5. **是否授权**在隔离候选中开启 `inboxQueueEnabled` 做 S09 连发对照（不接真实 QQ）。

---

## 10. 明确不做

- 不修改生产代码、不合并、不部署、不接真实 QQ、不发送任何真实消息。
- 不下载/运行未获授权资产或云服务；未运行任何外部模型。
- 不改动锁定设计、人格来源、权限边界与 T/S 验收条件；不预设模型或框架选型结论已获批。
