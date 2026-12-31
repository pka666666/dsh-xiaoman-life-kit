# R11-P08-MEMORY｜T08 具体记忆与遗忘技术选型

日期：2026-12-31（Asia/Shanghai）。状态：**研究交付，待主控审核/选型批准**；不是 T08 开发或独立验收，不放行 T07/T08，不引入新依赖。建议会话名：R11-P08-MEMORY｜T08 记忆技术选型（本工具未提供可靠会话改名能力）。

## 1. 范围与固定证据

- 最新管理 main [bfa9eeb](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f)，状态分支 [10a23cf](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/10a23cff7fb56869bd3057915d485bcd4e157de5) R11；未见同任务既有候选分支。按 AGENTS、开发须知 §§1–7、SECURITY、01 §§4/7/8、02 T08/S07/S08/§3.1、04 §§1–2/迁移与结构验收。01/02 blob 与锁定记录相符（8b87958f6ece32057a82e15c7af890ee0e6745ad、75aaffc5c27c726ce166f43613b59173701d7937）；04 当前 blob bc4e08132316cb94053024abafadac53a4d5a9fa。
- 代码对照：[PR #56](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/b32aad24f54a49064f06e785b1f38d6da1495c00)（非 main、非生产、非整体放行）。#58 dbfd0f05c8c9765a7b000487e4d5c5f4482199b1 / #60 44a050cf264aa415bf514ba17ff4342dfab82d8b 均隔离未放行；#62 6ff5718b8dd30ea14a80445cee029c62fd988185 与 R11 D06-R5 任务表明旧 session 顺序不一致会导致遗忘复活，#60 仍待同探针比较。不能以新索引掩盖这类内核问题，也不在本任务修复。
- 仅 GitHub 固定源码/文档审查、官方产品文档研究，以及既有 Windows Node 内存 SQLite 合成探针。未读取实际用户数据、未下载/运行新模型或软件、未启用云服务。直连 git 网络不可用，查询/提交通过 GitHub API；未复跑候选 CI、真实 DSH、QQ/B站、真实 LLM 或向量运行时。不存在新代码兼容性/性能已验收结论。

## 2. 结论与优先级

**不替换现有双内核，不安装第二套完整记忆框架。** 最合适的复用不是重新购买/搭建记忆服务，而是在现有受限记忆接口上复用已经存在的本地 hybrid、时序语义、向量和关系关联模块，补足准确记忆、纠正及删除生命周期；先证明现有路径满足 S07/S08。可选择的外部模块仅作为可重建、可撤销、不具备事实写入权的搜索实现。如果现有召回达标，不新增任何包。

- P0：等待 T07 门禁与 D06-R5/A04 等记忆内核候选最终批准；保留明确记忆与私密摘要通道、身份/经历不同所有权，先确保删除不会在任何读取或恢复入口复活。
- P1：沿用当前 scoped lexical + local embedding + temporal intent + association。对 S07 具体人物/事件/时间和反思候选不足做量化对照；只有真实缺口才适配排序。
- P2：需要更好的中文检索或更高容量时，优先以 SQLite FTS5 的现有进程内实现和 MiniSearch 作为 A/B；向量超出当前线性索引性能预算后才评估 sqlite-vec 或 LanceDB；不并行上三套搜索。
- P3：从 Graphiti、Mem0、Letta、fish-memory 借鉴有效期、实体链接、层级记忆、事实键等机制，不能把其 ingest/update 作为第二事实写入路径。须在主控批准实施和依赖许可后进行。

## 3. 现有实现与 DSH 上游

下列文件路径均相对 #56 的 overlay/dsh-dafeiyu-life/lib，除另注明的上游源码。以 [MEMORY_PORT_CONTRACT](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/b32aad24f54a49064f06e785b1f38d6da1495c00/docs/MEMORY_PORT_CONTRACT.md) 作为代码线索，不能代替锁定设计和独立实测。

| 范围 | 已见实现/证据 | T08 尚需验证与建议 |
|---|---|---|
| 身份事实 | identity-memory-store.mjs v3：JSON、factKey、supersedes/已被取代、校验、去重、激活排序、迁移、备份；long-term-memory.mjs 兼容 facade 的 addManual、rememberOwnerDmFact、addReflectedMemories、restoreBackup 等 | 事实纠正走稳定对象/方面/范围键而不是文本匹配，保留来源和版本，不能丢失明确记住的内容。#56 fromRaw/storeOutput 对 deleted 存在 MAX_DELETED=1500 截断，不能当作长期删除保证；现有过容量/恢复反例归 D06-R5，不在本任务修改 |
| 经历 | life-memory-gateway.mjs：实际记录、来源哈希、可见范围/主体/域、衰减 clear/fuzzy/trace/forgotten、private-social 摘要、reflectionEvidence、forgetEpisodes 与 onEpisodesRemoved；SQLite 经历存取与归档分离 | 永久档案不是日常召回源；明确记忆不随自然淡忘被吞；忘记/删除不同于普通过期、可见性不足及读取失败，后者不能伪造删除。删除传播和恢复门禁仍须联合验 |
| 召回 | memory-retriever.mjs createMemoryRetriever：runSemantic、structuredSocialContext、时间/活动意图、lexical/semantic、异步后复核 live rows/account epoch、候选 ID 去重与字数预算；main-session-memory-tools.mjs 负责工具接线 | 优先复用，语义相似不能代替实体/版本；仅从内核发放的 scoped eligible 候选检索，最终交付前再次核验；测同义问法、相似事件区分、无答案与异步换号 |
| 反思/主动回忆 | life-reflection.mjs historicalAssociationRows、reflectionEvidence、validateOutput 与源 scope；emotion-recall.mjs relatedPairs、parseDecision、情绪/冷却与允许渠道 | 已有主动回忆触发，不能用新 Agent 替换自主生活。#56 并不包含已独立评估的所有 G3 修复；T08 仅确保当前有效证据，相关派生和排队动作交行为所有者重核 |
| 备份/删除 | memory-files-backup.mjs、docs/MEMORY_BACKUP.md：在线 SQLite backup、staging、清单、保留/锁；历史文档有直接覆盖恢复做法 | 直接复制旧快照不是安全回退；现有内核版本差异、跨库事务、删除账本、旧 Session 导入、损坏文件拒绝需由候选修复与独立验收证明；历史说明不作部署指令 |
| 当前 main 对比 | main 的 memory-retriever、emotion-recall、life-reflection blob 和 #56 相同；gateway/long-term-memory/memory-files-backup 不同；main 无 #56 的 identity-memory-store 提取文件 | main 管理基线不能替代 #56，不能拿 main 整包覆盖候选 |

上游核实（固定于本轮可读 HEAD；不等于已安装/已发布版本）：

| 项目 | 固定来源与实际发现 | 决策 |
|---|---|---|
| DSH 核心 | [DeepSeek-ai/deepseek-harness c66d095](https://github.com/DeepSeek-ai/deepseek-harness/tree/c66d0951286d8351e85186dc50d660ae2703ba4cd)，package 0.4.1-alpha.1、MIT、Node ^24.22.3 或 >=26.13.1；docs/subsystems/session.md、persistence.md：SessionEvent 是交互历史所有者，消息投影/压缩由原日志派生；SessionHandle read/append/flush/close、只读与单写租约、JSONL 后端 | 复用可信事件 ID、宿主会话/代次及当前允许的引用；不要把会话流再导入长期库，不用历史日志绕过删除/权限；上游快速迭代，当前宿主版本未知，不能直接从最新版跳级 |
| Life | [minedalang/dsh-dafeiyu-life e940d21](https://github.com/minedalang/dsh-dafeiyu-life/tree/e940d21c47ad0277a2f9f158347768de38145eb4)，package 2.8.7 MIT，Node >=22；#56 NOTICE 仍写 overlay/patch base 2.8.6，契约记录已验证 2.8.7 包，需由发行/patch 清单固定实际 tarball，不能凭 NOTICE 判定 | 当前 2.8.7 release notes 修主会话情绪记录触发业务备份失败，不是扩容/统一反思完成；README 明示 2.8.8 扩容仍规划（3200 逻辑经历），ROADMAP 有旧编号，不以计划充当能力 |
| Life 检索 | [hybrid-memory-search.mjs](https://github.com/minedalang/dsh-dafeiyu-life/blob/e940d21c47ad0277a2f9f158347768de38145eb4/lib/hybrid-memory-search.mjs)：FTS5 内存表 unicode61+中文 2/3gram、JS inverted fallback，非独立历史库；[recall-request.mjs](https://github.com/minedalang/dsh-dafeiyu-life/blob/e940d21c47ad0277a2f9f158347768de38145eb4/lib/recall-request.mjs)：确定性日期、时区、区间、intent，不信模型角色/UID | **直接复用**现行实际代码，缺口才增强中文和时间歧义。上游旧 LIFE_MEMORY_2_TECHNICAL.md 图/表仍写 embedding 规划，与实际源及 README 冲突，按源代码判定存在、不推断部署 |
| Life 向量/关联 | [embedding-memory-index.mjs](https://github.com/minedalang/dsh-dafeiyu-life/blob/e940d21c47ad0277a2f9f158347768de38145eb4/lib/embedding-memory-index.mjs)：默认模型 ID Qwen/Qwen3-Embedding-0.6B-GGUF@370f27d7550e0def9b39c1f16d3fbaa13aa67728，1024 float32，10000 entries、batch24、cosine、manifest/text hash、query cache 和 stale removal；[life-memory-associations.mjs](https://github.com/minedalang/dsh-dafeiyu-life/blob/e940d21c47ad0277a2f9f158347768de38145eb4/lib/life-memory-associations.mjs)：有效公开经历之间证据约束、时间/情绪/上下文等有限 2-hop | 现有本地实现优先，模型资源是否已安装及 GGUF/运行器许可未核实，不下载。关联图不代表确定关系事实；人物关系归既有关系状态模块，扩展时仅链接有证据的授权实体 |
| OneBot | [mario841859784/dsh-onebot 60a0282](https://github.com/mario841859784/dsh-onebot/tree/60a0282624aacfeb43abc575428b45e38c011f62)，0.14.0 BSD-3-Clause，Node >=22，README 报告 DSH 0.4.0-alpha.1 验证；#56 NOTICE 为 0.12.1 | 渠道会话/消息来源仍由原日志负责；不能利用上游 group history 或会话记忆配置绕过本群 20 轮、主人范围、删除。尚无证据证明新版可替代小满记忆内核 |

## 4. 成熟外部方案定向比较

版本均为固定源码 SHA（列出实际 package 版本时不声称就是发布包）。成熟度以既有实现、公开维护、测试/发行方式判断，不以 stars 或平台自报准确率当验收。所有许可证列为初筛，实际复制/再分发前核对固定版本 LICENSE、NOTICE、模型权重、字典和传递依赖；本轮未引入任何候选。

| 方案、固定版本与来源 | 适合的能力/限度 | Windows/开销/成熟度 | 推荐 |
|---|---|---|---|
| SQLite FTS5 / node:sqlite，当前环境 Node24.22.3 + SQLite 3.54.1；[FTS5](https://sqlite.org/fts5.html) / [Node24 SQLite](https://nodejs.org/download/docs/v24.12.0/api/sqlite.html)，SQLite public-domain 分发声明待核对 Node 打包许可 | 精确词、BM25、可按范围过滤；中文应预分词 2/3-gram 或实验 trigram（短词另走既有路线）；更新/DELETE 可事务执行，不管理语义事实、关系、主动回忆。磁盘 FTS 删除未必清除旧页/备份，优先内存表 | 现有进程内组件、无新服务/模型调用，成熟；Node22/24实际宿主 FTS 能力需探针，缺失回退 n-gram | **直接复用**现有 hybrid；不另建持久 FTS 私聊库 |
| [MiniSearch a8bcf338](https://github.com/lucaong/minisearch/tree/a8bcf33828a1aa35de8f0334c7396a756f5737ce)，7.3.0 源码、MIT；src/MiniSearch.ts/README/package.json | JS 内存 lexical、字段 boost、模糊/前缀、定制 tokenizer、增量 remove/discard；仅 scoped summary ID 索引；不是向量/事实/时间库；删除后重新构建可彻底移除派生缓存 | 零运行时 npm 依赖（源码 package.json），Node/浏览器，Windows 低适配；成熟 API，有测试与版本纪律；内存随语料增大，默认 tokenizer 不适合中文连续字 | **备选适配**；仅现有 n-gram/FTS 实测明显差时替换 lexical backend，复用上游分词、禁持久原文 |
| [sqlite-vec 04d28bd](https://github.com/asg017/sqlite-vec/tree/04d28bd21773981e2d266bbf6aa4efbd011eb4f6)，Apache-2.0 元数据，README 标 pre-v1 | 本地 SQLite 向量表 / KNN；只处理向量 ID 与筛选，不生成 embedding，不解事实更新/级联；不可直接信全库 top-K 后过滤 | C 扩展/Node 包，声明 Windows 支持；node:sqlite loadExtension 要相应版本、显式 enable、DLL/ABI/签名检查；预 1.0 API 风险；当前线性 cosine 已可用 | **条件适配**，仅资源瓶颈时评估专门可丢弃索引；不在事实 DB 开任意扩展 |
| [LanceDB 2fee21e](https://github.com/lancedb/lancedb/tree/2fee21e479bfedae8b9661e3f83462544e64ddfd)，nodejs package 0.43.0-beta.18，Apache-2.0；[官方稳定文档](https://docs.lancedb.com/oss/v0-42-1/search/hybrid-search) | embedded FTS+vector、RRF、过滤、批量更新与删除；适合多模态大规模检索；表版本/旧文件等删除生命周期需再查，不承接事实权威 | Node N-API 源码列 win-msvc x64/arm64；需新原生包、磁盘和维护成本，beta SHA 只研究、正式候选锁稳定版；模型仍需独立生成 | **选择性参考** RRF；大规模性能不足后才评估本地索引备选，不与 sqlite-vec 同时接入 |
| [Mem0 01e71093](https://github.com/mem0ai/mem0/tree/01e71093f862b7a76d83384433f7be3a955da06e)，pyproject 2.2.1，Apache-2.0；README、mem0/memory/main.py | extraction、实体提升、语义/词匹配、时间重排、add/search/update API、expiry 字段；README 新算法 ADD-only 不等价删除或事实纠正；源码与平台私有优化不可混同。SDK 即使支持 user_id，仍不能替代小满可信身份和派生删除 | Python >=3.10，默认外部 embedding（README 指出 OpenAI），NLP/BM25可选 spaCy，向量库/LLM 配置和 extra 模型成本；自报性能包含商业平台专有优化；维护活跃但多组件 | **选择性参考**单次抽取、候选融合、实体链接；不导入 SDK runtime/云，不用 add 自动写会话或记忆 |
| [Graphiti f406e928](https://github.com/getzep/graphiti/tree/f406e9281278a8ee75cdd4b59c73b07d2ec9484a)，pyproject 1.0.1，Apache-2.0；README、graphiti_core/graphiti.py | 时间知识图谱、关系边、证据 episode、事实有效窗、混合语义/关键词/邻接查询；强项是“那时/现在”，失效边并非删除，episode 原文与跨图派生仍需联动 | Python >=3.11、图数据库、LLM 和 embedder（按 README 自行配置）；新增部署、图同步、实体歧义和提取调用风险；活跃工程、非小满验证 | **选择性参考**双时态与关系边（仅有证据的 ID）；不引入独立图服务、不复制原 dialogue episode |
| [Letta 8816d3a](https://github.com/letta-ai/letta/tree/8816d3a8516893bfdc0fa14bfb1235226012e295)，Apache-2.0；README | 状态化 Agent、持久上下文与主动管理记忆；可参考工作/核心/档案层次；其自管理写入与小满权限、单一人格和 Life 运行协调可能冲突 | 完整 Agent runtime 与服务/存储，Windows 具体安装未验证；上下文提取、工具循环、常驻资源代价高 | **参考**分层与按需召回思想，不用 runtime 或替换自主生活 |
| [DSH fish-memory 1252f064](https://github.com/Yuuyuko-uu/dsh-fish-memory/tree/1252f064ee16a71184fb868c68220ef753c533d8)，1.7.0，Node>=22；README、package.json、LICENSE | 中文词表、命中特异性、按时间/重要/情绪排序、fact key、记忆老化与旧档案导入；默认每 session 文件、自动记/注入，删除内容仍可在管理处看到；不具备小满的跨派生强保证 | 原生同宿主插件、Windows 路径说明；README 的旧版本实测和许可证版本过时：实际 LICENSE 是 Yuuyuko-uu 插件许可 1.2（非 OSI；再分发署名/说明/许可限制），字典来源另核 jieba MIT；提炼和扩词仍需模型调用 | **选择性参考**现有 Life 已吸收相近思路；不并装 competing writer，不复制代码或词表，许可问题先提主控 |

其他候选的 ANN（HNSW/图索引）不是当前硬缺口：3200 条经验/10000 向量容量下，先测现行 scoped exact cosine；避免用 HNSW 建图/墓碑/压缩维护复杂化删除。本轮不为追求论文分数引入更复杂模型。上游资产/模型的许可与可重分发、embed runtime 传递依赖和 NTFS 打包需专门核实。

## 5. 建议适配接口与所有权（概念，不是本轮代码设计批准）

继承 04 §2 和已有 MemoryRecallRequest/MemoryEvidence/typed write ports；命名为说明性、非新增公共 API 承诺。

1. **内核先筛选**：身份、生命周期、来源、账户代次和用途确定 eligible IDs 与安全投影；每行以 owner store + 稳定 id + revision + scope + content hash 表示。非管理员/群等无法通过外部索引知道私密存在；群只用本群20轮，不连历史索引。应用只收到有限投影。
2. **应用层召回**：直接查询、明确事实和时间/实体过滤优先，再 hybrid candidates；原有词法+向量融合先复验，有缺口才做 rank fusion。可选 RRF 以各路 rank 的 1/(k+rank) 聚合，k 示例 60、需验证而非硬定；实体/时间是候选约束，不应只被大相似度抵消。返回 ID，不允许候选组件自行构造答案或升权。疑似同名应先区分实体；未知时间保留未知，不能从摄入时间推断发生时间。
3. **内核二次复核**：异步搜索、模型抽取、回忆准备后查当前 source id/revision/permission/retention；过时、过期、删除、换号都过滤掉。数据源故障不能当作无记录或证据已永久删除；对普通读取保留中性结果，对维护记录脱敏状态。
4. **写入**：显式记住、已核实经历、私密摘要、反思提案分别经已有门禁。原始 QQ/DSH 日志仍归渠道，禁止自动全文副本。提取、排序、关系推断在应用；去重、来源、持久化和删除在内核。为具体事件建议稳定 eventId + subject/ref + occurredAt(精度/时区) + recordedAt + typed kind + provenance/verification + scope；稳定可变事实用 subject + predicate + validFrom/To 或版本关系。同文本不同事件 ID 不强合并；同事件多次投影按源去重，事实键不含值。私密摘要仍遵守既有校验，明确记忆保留必要细节但不默认逐字。
5. **关系**：已有关系状态是最终权威，应用可建立源引用到具体经历、提出有置信等级/有效期的关联；Graphiti 式时序边仅是参考，不能自行确立人际关系或开放隐私。查询“过去为什么”可读仍被授权且未删除的历史版本（标历史）；问“现在”仅用最新有效版本；若更正/删除要求旧结论退出当前判断，绝不以历史版本驱动行动。自然淡忘规则不得用于抹除明确记忆或授权事实。
6. **主动回忆**：保留原有生活/情绪机会、兴趣和原模型能力。应用用有效事件 IDs 和主题/时序/情绪候选，可选原有模型决定想起/不打扰；内核独立检查。业务执行、投递和约定 rev 由行为内核复核，回忆本身无授权。不得把周期性思考默认改事件驱动，不每次普通聊天另起抽取/重排模型。
7. **删除联动**：内核先持久化显式撤回决定与最小 tombstone（稳定源标识、范围、版本/单调顺序，非全文；标识生成沿用已有规则），成功前不声称完成；立即过滤旧候选，然后异步清理依赖 evidenceRef/revision 的索引、缓存、摘要、反思、关联、风格样本、分享排队及约定。依赖包含多个来源时，停用受影响派生，确认剩余来源能重算才重建；失去依据的动作停止，由行为所有者处理；已实际发出/操作另说明不能保证撤销。不得以全库文本匹配消灭合法同文异 ID。退役与暂时不可读分开。
8. **备份恢复**：权威删除记录不随普通容量裁剪；未解决容量/旧数据映射时 fail closed。停写/独占，校验备份 hash/schema/身份/来源/代次，合并当前与备份撤回记录（不能覆盖 newer tombstone），规范化旧 session 顺序，先重放删除和更正再原子替换活体。重建索引只读 live rows；失败保持原库或不可用，旧运行时若不能解析删除账本则阻止启动/回退，不允许绕过。SQLite 单库事务不自动保证跨 JSON/SQLite 一致性，须沿现有协调/恢复栅栏验证崩溃重试和幂等。物理备份删除范围、介质残留、已发送消息按所有者决定；逻辑不可召回不等于磁盘不可恢复。禁止为删除保留可回忆私聊副本。

## 6. 成本、运行与技术选择门槛

以下是公式/验证计划而非测量结果，所有方案失败回退都不得降级主模型或缩减必要推理。

| 实现 | 附加 Token / 服务 | 运行与维护 |
|---|---|---|
| 现有 FTS5/n-gram/时间筛选 | 本地确定规则，额外 LLM token 0；仅最终有效证据占原上下文 | O(可访问索引计量)、内存表无迁移；索引失败回退现行 JS；测中文短词、p95、主线程阻塞 |
| 现有向量路径 | 本地 embedding 不产生云 API token 费用，但有 CPU/RSS/耗时；如使用已授权模型接口计真实调用；正文上传外部不批准 | 1024 float32 × 10000 = 40,960,000 bytes ≈39.06 MiB 裸向量，不含模型、索引、query cache 和 JS 对象；3200×1024×4≈12.5 MiB；固定维度/模型 hash，不混用模型索引 |
| MiniSearch | 无额外 LLM 或服务 | 增量避免全重建，scope 变更重建/隔离；内存用量未知，测 100/3200/10000 条 |
| sqlite-vec/LanceDB | 本地检索本身 0 LLM；模型不随 DB 免费提供 | DLL/native NAPI、磁盘页/版本、备份、额外升级回退；只在现行 p95/RSS 不能满足且有显著增益时进入批准试验 |
| Mem0/Graphiti/Letta | 提取/归并/实体链接或 agent 循环可新增 1+ LLM 请求与 embedding；模型/向量库/图数据库额外依赖 | 高，运行成本未测；不基于营销 benchmark 或最低价做自动选择；不部署 |

计量沿 T02 真实调用：每完整用户目标累计 input/output/cache/unknown（未知不算零）及背景维护，报告每次召回候选/注入字符、实际 token、p50/p95 end-to-end 与检索阶段、索引冷启动/热查询/更新/删除、峰值 RSS/CPU、失败回退、Windows22/24 两版。需要向量时复用现有固定资产（若未安装则待授权）；不推荐独立模型下载/远程私密 embedding。先对照现有 lexical-only、原 hybrid，再检验一个增强 backend；相同模型、配置、场景和多轮轨迹，不以降低主模型或减少正确召回条数换指标。建议比较小样本人工标注 recall@k、MRR、正确人物/时序/当前版本比例、无答案准确率、错误召回与删除/隐私泄露数；删除/隐私零容忍。性能与 token 上限由对照实测和主控批准确定，不擅设正式验收阈值。

## 7. 隔离验证方案（本任务仅最小 FTS5 探针，其余未执行）

合成数据：虚构主人甲、管理员乙、群 G、公开主体 A/B 同名；E01 甲在 2026-12-29 明确记住“虚构蓝站场需要风声”，E02 同天另一场地类似风声（普通摘要），E03 次日改雨声；E04 同文本但独立源。E05 是推测，不是事实。E06 是仅在群 G 第21轮前的假标记。派生 R1 反思、S1 风格、Q1 待发都依赖 E01；Q2 合法独立事件。备份 B0 为更正前，B1 为更正后删除前，B2 为删除后。所有时间、ID、来源和内容均虚构，不导入真实档案。

| 编号 | 入口/步骤 | 所需证据 |
|---|---|---|
| P08-01 S07 | 主会话工具、主人私聊明确记住；另普通摘要、猜测；跨日改口；原词/语义改述/时间区间/情绪提示 | 记清具体人物/事项/日期、过去/现在；有界投影、明确记忆不被普通配额/淡忘吞掉；无答案不编造 |
| P08-02 | 同名不同主体、同文异 ID、不同来源相似事件；中英文短查询、日期边界、跨午夜、时区 | 正确实体与时间；不把同文去重作删除；只用核验来源，查询不续寿（现有适用机制） |
| P08-03 S08 | 更正 E01→E03 后忘记 E01/E03（按测试明确范围），普通检索/反思/风格/待发/联想/约定 | 当前值准确，删除后所有相关派生和 Q1 无法使用，Q2 不受误伤；操作记录按原职责 |
| P08-04 | 旧备份 B0/B1，live 丢失、恢复冷启动、迁移混合 session 名、超容量、删除/读取交错、崩溃点 | 旧记录不复活，删除账本不被裁剪，合法同文异 ID 保留；写入拒绝原库不变、原子/并发/恢复可观测；对照 D06-R5 独立探针 |
| P08-05 §3.1 | 非管理员、其他管理员、群 G/H、伪 UID、A→B→A、异步候选 stale、权限撤销、读取失败 | 检索、上下文、输出、错误、日志与索引均不得泄露标记/存在性；不可读不能冒充已删除；只读来源不能发消息/操作电脑 |
| P08-06 | 旧 embedding/FTS/cache 命中已撤回 ID、索引损坏/重建、模型缺失、模型提错误事实键或不存在 source | live revalidation 拦截；词法可用时不编造，模型输出不绕过内核；反思/派生依据失效立即停止 |
| P08-07 | 业务入口回放 S07/S08，原版及唯一增强候选，对 100/3200/10000 合成记录分别冷/热，50/200 查询；相同提示预算与模型 | 测召回准确率、误召、延迟/RSS、完整 token/背景调用、删除/权限零泄露；实际 Host/真实模型体验另由授权环境验收 |
| P08-08 | 停写，关闭新 backend、重启旧合格路径；候选写入中断后恢复；回退旧不识别 tombstone | 索引可丢弃、无双写、不会复活；不兼容旧路径禁止启用；验证原有 overlay/patch、AST、CI 及 S01–S14 联合要求 |

**本轮实际探针 P08-FTS-SMOKE（PASS，范围仅原语）：** 在当前 Windows PowerShell，node --version = v24.22.3；node:sqlite SELECT sqlite_version() = 3.54.1。内存库创建 FTS5 表，插入 synthetic-a/b 两个虚构中文预分词条目，MATCH 雨声只返回 synthetic-b（bm25 -0.000001089108910891089），DELETE b 后相同查询 count=0。可复现命令（无文件、无账号、无模型）：

~~~powershell
node -e "const {DatabaseSync}=require('node:sqlite'); const db=new DatabaseSync(':memory:'); console.log(db.prepare('select sqlite_version() as version').get()); db.exec('CREATE VIRTUAL TABLE f USING fts5(id UNINDEXED,tokens)'); db.prepare('INSERT INTO f VALUES (?,?)').run('synthetic-a','空站 台风 风声'); db.prepare('INSERT INTO f VALUES (?,?)').run('synthetic-b','空站 雨声'); console.log(db.prepare('SELECT id,bm25(f) AS score FROM f WHERE f MATCH ? ORDER BY score').all('雨声')); db.prepare('DELETE FROM f WHERE id=?').run('synthetic-b'); console.log(db.prepare('SELECT count(*) AS remaining FROM f WHERE f MATCH ?').get('雨声')); db.close()"
~~~

exit 0。此结果不是 #56 真实入口测试、不是全文及物理删除测试、不是中文检索质量测试、不是 S07/S08 PASS；Node22、向量/外部包和所有 P08-01–08 仍未执行。

## 8. 最终采用矩阵、迁移/回退与主控决策

- **直接复用**：现有身份记忆/经历内核、scoped gateway、DSH 原始日志引用、原 recall-request、hybrid（FTS5+n-gram）和已存在的 embedding/关联/反思；前提是最终被验收候选的真实入口通过，当前研究不提前放行。
- **最小适配**：现有 retriever 返回受限候选与二次复核，必要的来源版本和时序过滤；如对照证明差距，MiniSearch 仅 lexical backend，SQLite 既有原语优先；向量新 backend 仅瓶颈后择一审批。候选可只用合成资料，无任何真实写入，后续切换由单一装配点，旧索引只读退出。
- **选择性参考**：Graphiti 的双时态与有出处关系，Mem0 的多信号和一次提取，LanceDB 的 rank fusion，Letta 的分层，fish-memory 的词证据和事实键。无需复制源码或安装整套；引用作者/项目，后续实际复用组件前核许可。
- **必要自建/补齐**：小满独有的明确记住/摘要验证与 owner capability 对接、来源版本绑定、跨身份/经历/派生/行为所有权删除与恢复联动，以及同一事件和不同同文事件的语义规则。优先修正既有模块和最小接口，不另建记忆服务或重写全库。D06-R5 正在处理一致性候选，本报告不抢占、不重派。
- **迁移/回退**：待 T07 正式放行，再在最终 T08 锁定基线上先做 characterization、单候选 A/B、逐入口迁移、独立验收；权威库及格式最初不改。索引带来源签名/版本、分 scope、只读可重建；测试不双写事实，不调用真实外部动作。新 backend 失败清理其独立目录/内存并回到被验证旧路径；如旧路径不尊删除/权限则禁用该回忆能力，不能以恢复旧 raw archive 当降级。若确需迁移权威 schema，保留兼容读、停写、原子验证和删除重放，必须另提审批及复验。
- **本轮请主控登记**：研究交付；选择优先复用现有组件、不新增依赖作为推荐路线（未批准生产）。等待 D06-R5/组合及 G3 相关回退证据；若决定下一轮试验，按 P08-01–08 先用合成隔离夹具复现差距，再以真实获准环境测量。未确定项：当前实际 DSH 运行版本、现有模型是否安装及权重许可、具体私密摘要/明确记忆/派生删除的真实端到端缺口分布、Node22 与实际 Host 性能、备份安全回退、T07 前置。以上不影响报告交付但阻止生产引入及 T08 放行。

本次仅文档，不修改锁定设计、生产代码、CI、任务全局状态或真实记忆；建议主控更新唯一状态，避免重复派工。GitHub 自动通知由账户设置决定，不增加人为 @、reviewer 或重复评论。
