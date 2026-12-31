# R4-H08-G3-R3-P 技术调查报告：主动分享机制跨版本回退的安全方案

**任务编号**：R4-H08-G3-R3-P（R11 调度批次）
**日期**：2026-12-31
**性质**：仅技术调查报告 + 方案 + 隔离实验夹具。**未修改任何产品代码、锁定设计、management/status；未纳入 PR #54；未真实外发、未合并、未部署。**

## 0. 固定对象与范围

| 对象 | SHA / 值 | 核对方式 |
|---|---|---|
| PR #57 候选（v3） | `b5c4040147339f973b13aafeda06c07a6130cffd` | 远端 fetch 后独立 worktree 检出，实验全程只读 |
| 独立验收报告 | `a1e9d73924f1c2f117c0f53267137e6d17163cd5` | 同上；报告全文已读 |
| PR #57 验收评论 | `issuecomment-8253246740` | 已抓取存档，结论与报告一致（限定 PASS，v2 直退仍 RED） |
| 旧版本 C08 | `cc63507703268756d1e9bd59f92fba08698e53ba` | 独立 worktree 检出，实验中真实运行其生产桥 |
| v2 基线（PR #50） | `aed4a98cdf120297fbed75d469f1ce2044f65fb9` | 任务卡隐含对照（v2 库的制造者），独立 worktree |
| 管理规范 | main `bfa9eeb21c4d6f129f8a6e1acdbf01addec3aa0f`（开发须知 v2 含 §7 成熟方案优先） | 已读 |
| 锁定设计 | XM-20261229-A：01 §5.2(5)/§5.4/§6.2/§7/§10；02 S06/S08/S16/T15/§3.1/§5.2；04 §4.1/§4.2 | 已读原文；main 与候选树内副本逐字节一致 |
| 环境 | 本机真实 Windows x64，Node v22.23.4，`node:sqlite` 真实 SQLite（WAL），默认时区 +08:00 | L0：仅替换 wire RPC 与通道 I/O，无真实 QQ/模型/外发 |

任务内容逐项覆盖：§3 复现 v2 直退（实验 X1）；§3 对比 v3 回退与再升级（X2/X2b）；§3 在途 sending 与结算落库失败边界（X3/X4）；§4 成熟机制调查（§5）；§5 可执行停写/迁移/风险检测/阻止不安全切换/恢复核对流程（§6 + X5 干跑）；§6 无法控制旧版直启的实际边界（§6.6 + X5c）；§7 最小实现/成本/兼容/失败处理/验证/回退（§7）。新鲜期、拒绝后重试、真实 QQ 历史回查、正式回退策略**均未擅自裁定**（§8）。

## 1. 结论摘要

1. **v2 未迁移库直退 C08 的泄露已用真实 SQLite + 真实生产桥独立复现（X1，RED）**：带依据反思在 v2 中处于 `pending`，C08 的 flush 不读 basis、不复核记忆，删除记忆后该反思仍被发出。与独立验收 IND-09 一致。
2. **v3 已迁移库的回退—再升级全链路保护成立（X2/X2b）**：`held` 状态对 C08 的领取/回收/计数/溢出完全不可见；重开有旧版告警；已删除记忆反思以 `basis-invalid` 退役，有效反思恰好发出一次；日志/额度/seen 连续。
3. **新发现一个回退方向的在途缺口（X3b，RED 观察）**：v3 已发起（`dispatched_at>0`）但回执丢失的**普通分享**，直退 C08 后会被 `recoverStaleOutbox` 退回 `pending` 并再次发送。现有 `drainReflectionsForRollback` 只覆盖带依据反思，**不覆盖普通分享的在途行**。正式回退协议必须包含"结算一切已发起在途行"步骤。
4. **确认送达但结算落库失败的保守语义成立（X4a/X4b）**：记 `outcome-unknown`、清正文、不重发、额度低估；双重存储故障下恢复路径仍 fail-closed。
5. **数据库层闸门可以约束未修改的旧版代码（X5a/X5b 干跑成立）**：把"回退授权"做成 SQLite 触发器 + meta 标志后，真实 C08 生产桥的入队/领取/结算在未授权时被 SQLite 本身拒绝，零外发；授权后只发安全项。这是本报告方案的核心机制——**约束必须放在存储层，因为旧版应用代码不会配合任何新检查**。
6. **实际边界（X5c 证明）**：从未运行过闸门能力代码的 v2 库 + 用户直接启动旧版 = 无法拦截。协议只能保护"运行过 v3（或独立迁移工具）的库"；对其余情形只能事后检测，或依赖所有者批准的外部控制（§6.6）。
7. 最小实现方案（§7）：一个独立回退准备工具（复用 v3 存储 API，约 200 行 + 探针）+ 可选的 v3 存储防御性补齐（约 50 行）；不引入新运行时/依赖/模型调用；是否采纳、migrate/drain 取舍、是否加启动器控制均待所有者裁定。

## 2. 规范依据（锁定原文，不转述替代）

| 条款 | 要求 | 对本方案的约束 |
|---|---|---|
| 01 §7 | 删除时立即阻止后续取用，再处理索引、缓存、摘要、风格样本和**排队动作中的派生内容**；恢复备份时重放删除与撤回决定 | outbox 中的反思是记忆的派生内容；回退/恢复不得使其复活 |
| 01 §10 | 回退先停新动作、核对已发生影响和在途任务，再交回执行权；保留数据兼容、授权撤回和遗忘决定；**禁止两个版本同时替同一个人发消息或改同一份文件** | 协议必须是"停写→核对→交接"三段式；单写者交接 |
| 01 §5.4 | 重启只知道"发起过"、结果未知时，先查外部事实或回执；仍无法判断保留"结果待确认"，暂停可能重复产生影响的动作 | 在途行不得交给会盲目重发的旧版回收逻辑 |
| 01 §5.2(5) | 发出、送达、回应、理解各有依据，只有相应证据才能改变相应状态 | 三态结算（未提交/确认送达/未知）不得互相冒充 |
| 01 §6.2 | 新鲜度已过就丢弃；静默结束后重新判断，避免积压集中补发 | 新鲜期时长待裁定，但协议不得把过期内容集中补发 |
| 02 S06 | 已发起但回执丢失时重启：结果不明先核对；禁止盲目补发、把"不知道"说成成功 | X3/X4 的判定基准 |
| 02 S08 | 删除后不能从派生材料重新带回；失去依据的相关动作停止 | X1/X2 的判定基准 |
| 02 S16 | 新旧版本只有一方实际行动；回退后无需重做已完成事项，未履行约定不丢，删除决定仍有效 | 再升级状态连续性（X2 阶段 4） |
| 02 T15 | 存在在途任务时也能回退，核对无重复写入、重复发言、漏掉约定或已删除信息再现 | 协议必须带在途回退演练 |
| 02 §5.2 | 需要回退且动作正在发生：先停止新动作，核对已执行事项、未送达结果、撤权和删除，再确定由哪条路径接管；外部已生效的动作单独核实 | runbook 步骤顺序的直接来源 |
| 04 §4.1 步骤 5 / §4.2 | 回退时旧实现能读现有状态，不能重放未知动作或恢复已撤回权限；发消息只能由持有实际执行权的一侧完成；**已经产生的外部影响不能靠回滚版本撤销** | 闸门 + 在途结算 + "送达不可撤销"如实记录 |
| 管理 §7 | 成熟方案优先：直接复用 > 最小适配 > 参考机制 > 必要自建 | §5 逐项给出复用结论 |

## 3. 机制解剖：三个版本的 outbox 状态机

### 3.1 版本矩阵（均按实际源码核对）

| 能力 | C08 `cc63507`（schema v1） | v2 #50 `aed4a98`（schema v2） | v3 #57 `b5c4040`（schema v3） |
|---|---|---|---|
| outbox CHECK 状态集 | pending/sending/sent/failed | 同 v1 | + `held`（建表 DDL 与旧库事务重建） |
| basis 列 | 无 | 有（入队绑定记忆原行身份） | 有 |
| 带依据反思存放状态 | pending（无依据概念） | **pending** | **held**（领取期间仍 held） |
| flush 前依据复核 | 无 | 有（invalid 退役；JSON 损坏误归 unavailable→永久退避，缺陷 A） | 有（malformed/invalid/unavailable 三分） |
| 发起前持久标记 | 无 | 无 | `dispatched_at`，RPC 前同步落盘，写失败不发起 |
| 崩溃恢复 | 过期 sending→pending（**重发**） | 同 C08 | 按发起事实：已发起→failed/outcome-unknown 清正文；未发起→安全补发 |
| 结算守卫 | completeOutbox 无在途守卫 | 同 C08 | 仅在途行可结算；隔离行迟到/重复回执返回 false |
| 溢出淘汰 | 最旧 pending | 同 C08 | 最旧未领取 pending/held；sending 与已领取 held 受保护 |
| 版本痕迹 | 打开即 `user_version=1` | `user_version=2` | `user_version=3` + `meta.outbox.schemaFloor` 只增不减 + 重开旧版告警 |
| 旧版在途 sending 升级处置 | — | — | 无标记 sending 统一隔离 unknown（不重发、不计额） |
| 回退辅助 | 无 | 无 | `drainReflectionsForRollback`（仅未发起带依据反思） |

### 3.2 v2 直退泄露的根因链（X1 实测）

1. v2 把带依据反思存在 `pending`——对 C08 的一切查询可见；
2. 主人删除记忆只作用于记忆库；outbox 行作为派生内容未被联动清理（01 §7 的"排队动作派生内容"在 v2 删除路径未覆盖 outbox）；
3. C08 的 `flushProactive` 是 #50 之前的语义：不读 basis、不复核记忆，领取 pending 即发；
4. C08 打开库即把 `user_version` 盖回 1，v2 库没有任何"曾被新版打开"的痕迹可供事后检测；
5. 结果：已删除记忆的反思正文经旧版真实送达（实验中为 RPC 替身记录）。

### 3.3 v3 保护链与其覆盖边界（X2/X3 实测）

- 保护成立的条件：**库至少被 v3 打开过一次**（迁移把 pending 带依据反思转 held、重建 CHECK）。
- C08 的 claim/recover/count/overflow 全部按 `state IN ('pending','sending')` 过滤，held 行不可见、不可领取、不可淘汰（X2 灌入 25 条溢出压力验证）。
- **覆盖不到的三类残余**：
  - (a) 从未运行 v3 的 v2 库（X1/X5c，RED）；
  - (b) v3 已发起的**普通分享**在途行：C08 回收逻辑无视 `dispatched_at`，租约到期即退回 pending 重发（X3b，RED 观察；`drainReflectionsForRollback` 不覆盖）；
  - (c) 跨版本去重口径：v3 反思 id=`digest('reflection:'+basis)`，C08 自建反思 id=`digest(text 系 dedupeKey+body)`。v2 创建的行 id 跨版本一致、seen 可防重；但 **C08 自建并发送过的无依据反思**，若再升级后同一念头经 life 反思重新绑定 basis 生成，id 不同、seen 不命中，存在内容级重复发送的可能（观察项，未实测真实生活流；检测建议见 §6.3）。

## 4. 隔离实验（真实 SQLite，11 项全部实际执行）

夹具位于 `fixtures/`，证据 JSON 与运行日志位于 `evidence/`。所有实验使用三个固定 worktree 的**真实生产代码**（各版本 QQ owner bridge、v3 OneBot `qqSendOwnerPrivate` 闭包与 `OutboundPipeline`、guarded 长期记忆 facade），仅替换 wire RPC 与通道 I/O；数据库为真实 `node:sqlite` WAL 文件。复现命令见 §9。

| # | 实验 | 结果 | 对应任务项 / 既有证据 |
|---|---|---|---|
| X1 | v2 生产桥入队带依据反思→真实删除记忆→C08 生产桥 flush | **RED 复现**：已删除记忆反思被发出；user_version 2→1 无闸门 | 任务 1；IND-09 同语义 |
| X2 | v2 建库→v3 迁移→删一条记忆→C08 flush+25 条溢出→再升级 v3 | **PASS**：C08 只发普通分享；held 不可见不可淘汰；重开告警；basis-invalid 退役；有效反思恰好一次；日志/额度/seen 连续 | 任务 2；IND-08 同链路独立重跑 |
| X2b | C08 自建无依据反思→再升级 v3 | **PASS**：v3 以 basis-invalid 退役，零外发零额度 | 任务 2 补充 |
| X3a | v2 在途 sending（无标记）→v3 首升 | **PASS**：隔离 unknown、清正文、不重发；meta/seen/日志保留；重复打开幂等 | 任务 3；IND-07 同语义 |
| X3b | v3 已发起普通分享崩溃→直退 C08 | **RED 观察**：C08 回收退回 pending 并再次发送（潜在重复打扰） | 任务 3；**新发现，超出既有残余清单** |
| X3c | 已隔离 unknown 行的迟到回执 | **观察**：v3 拒绝改写；C08 无守卫、接受并写 seen | 任务 3；验收 §5.9 旧版侧印证 |
| X4a | 确认回执后 trigger 阻止结算 DELETE | **PASS**：outcome-unknown、清正文、不重发、额度低估（1/2）、seen 不写；故障解除+重启不复活；迟到回执仍拒绝 | 任务 3；验收 §5.5 语义独立复现 |
| X4b | 结算 DELETE 与隔离 UPDATE 同时被阻止 | **PASS**：flush 如实拒绝；行留在途；故障解除后租约到期恢复仍隔离 unknown，不重发 | 任务 3 补充（双重故障） |
| X5a | 协议干跑 migrate 模式：停写→迁移/在途结算→风险扫描→VACUUM INTO 快照→闸门→未授权 C08→授权→恢复核对→再升级 | **PASS**：未授权时真实 C08 入队/领取被 SQLite 拒绝、零外发；授权后只发安全新普通分享；恢复核对检出旧版痕迹、额度连续；再升级退役/补发正确 | 任务 5 |
| X5b | 协议干跑 drain 模式 | **PASS**：未发起带依据反思显式退役（rollback-retired 痕迹保留），旧版与再升级均无泄露 | 任务 5（可选模式，不替所有者选择） |
| X5c | 从未运行闸门代码的 v2 库直接启动 C08 | **RED 边界**：风险检测能发现暴露项，但无闸门可拦截，反思被发出 | 任务 6 |

运行汇总：`node --test --test-concurrency=1 fixtures/x*.test.mjs` → **11 pass / 0 fail / 0 skip**（`evidence/run-all.log`）。RED 项断言的是"缺口/边界事实存在"，不是保护通过。

## 5. 成熟机制调查（管理 §7：复用优先）

| 机制 | 来源（固定可查） | 核心思想 | 对小满的适用结论 |
|---|---|---|---|
| Expand/Contract（parallel change） | Bytebase《Zero-Downtime Database Schema Migration Strategies》《Database Blue-Green Deployment》；Fowler《Evolutionary Database Design》；pgroll/Reshape（版本化视图+触发器双写） | 把破坏性变更拆成兼容中间态：先扩（新旧共存）→迁数据/调用方→观察期后收缩；**明确定义每一步之后哪些应用版本仍可安全回退** | **参考机制**。v3 的 held+dispatched_at 已是 expand 形态（旧版可读、不可见危险行）；缺的是"回退窗口内旧版安全条件"的显式定义与收缩前的闸门。不引入 pgroll/Reshape（Postgres 专用，本项目 SQLite/Windows，复用代价高于自建） |
| 事务性 Outbox + 幂等键 | microservices.io《Transactional Outbox》（Richardson《Microservices Patterns》ch.3）；IASA BTABoK《Outbox Pattern》；Debezium Outbox Event Router | 业务写入与待发消息同事务落库；投递至少一次；**接收侧按幂等键去重**；发送侧无法单方面保证 exactly-once | **直接复用现有实现**。小满 outbox 已是该模式；OneBot `send_msg` 无幂等键（验收已指出），故"已发起未知"只能隔离待确认，不能盲目重发——与 01 §5.4 一致。真实历史回查属待裁定项 |
| Fencing token / 租约栅栏 | Martin Kleppmann《How to do distributed locking》（2016-02-08）；OrionLock fencing-tokens 文档（etcd revision/ZK zxid 单调令牌，存储侧校验） | 租约过期不阻止"醒来的旧持有者"写入；**唯一可靠做法是被保护的资源自己拒绝过期令牌**；检查必须发生在存储侧而非客户端 | **参考机制，本方案的理论依据**。`dispatched_at` 是发起事实栅栏；回退闸门触发器是"存储侧拒绝旧写者"的 SQLite 实例化。不引入分布式锁组件（单进程单库场景，无需 ZooKeeper/etcd） |
| Saga / 补偿事务 | Microsoft Azure Architecture Center《Saga distributed transactions pattern》；AWS Prescriptive Guidance《Saga 模式》 | 本地事务序列 + 失败补偿；**pivot 之后不可补偿**；外部已生效副作用只能向前恢复或如实说明，不能假装撤销 | **参考机制**。"确认送达"即 pivot：结算失败只能保守记 unknown（X4a），不能重发也不能假装未发；runbook 中"外部已生效动作单独核实"直接对应 02 §5.2 |
| Schema 版本闸门 / 降级 fail-fast | SQLite 官方论坛 user_version/application_id 惯用法（APSW 文档）；Android `SQLiteOpenHelper.onDowngrade`、Room 版本不符默认抛异常（除非显式 fallbackToDestructiveMigration）；Flyway/Liquibase 校验和与版本表 | 打开库时比对版本，**未知更高版本默认拒绝打开**；迁移每步单事务、可重放 | **适配参考**。成熟做法都要求"打开库的代码自己检查"——C08 不会配合，因此单纯版本号闸门对未修改旧版无效（X1 实测 user_version 被盖回）。必须把检查下沉到 SQLite 触发器（§6.4），这是必要自建的最小缺口 |
| 故障隔离 / 停写交接 | 01 §10、04 §4.2（本项目锁定设计）；断路器/舱壁模式（Semaphore 访谈，Bart de Water） | 故障影响限于相关能力；交接先停写、核对、再交执行权；未知结果不盲发 | **直接复用锁定设计**。runbook 不新增模型调用、不改变生活节律 |

**复用结论**：现有 v3 机制（held/dispatched_at/schemaFloor/drain/三态结算）全部直接复用；expand/contract、fencing、saga 作为机制参考；**唯一必要自建**是"存储层回退闸门 + 独立回退准备工具"——因为不存在能让未修改旧二进制配合检查的现成组件，而 SQLite 触发器是本项目已有运行时（node:sqlite）内即可实现的最小手段。无新增依赖、无许可问题。

## 6. 方案设计：可执行的回退安全流程

> 本节是**方案建议**。正式回退策略（是否采纳闸门、migrate/drain 取舍、外部控制）待所有者裁定；夹具 `rollback-protocol.mjs` 已把全流程在真实 SQLite 上干跑通（X5a/X5b），证明可执行性。

### 6.1 目标与不变量

- I1 删除决定跨版本有效：任何版本切换后，已删除记忆的派生反思不得外发（01 §7、02 S08）。
- I2 单写者交接：任一时刻只有一方持有实际发送权；交接前停写、核对在途（01 §10、04 §4.2）。
- I3 未知结果不盲发：已发起未确认的行不得被任何版本的回收逻辑重发（01 §5.4、02 S06）。
- I4 状态连续：再升级后日志、额度、seen、在途约定不丢，已完成事项不重做（02 S16）。
- I5 外部影响如实：已确认送达不可撤销；结算失败保守记 unknown 并允许额度低估（04 §4.2、X4a）。

### 6.2 回退 runbook（停写 → 迁移/结算 → 检测 → 闸门 → 授权 → 旧版 → 核对）

| 步 | 动作 | 执行者 | 失败处理 |
|---|---|---|---|
| 1 停写 | 关闭新版进程/禁用主动分享开关；确认无在途 flush（单写者） | 运维/所有者 | 无法停写则不进入回退 |
| 2 快照 | `VACUUM INTO` 一致性备份 + SHA-256 记录（X5a 实测） | 准备工具 | 快照失败→中止，不武装闸门 |
| 3 迁移 | 由 v3 存储代码打开库一次：v1/v2→v3 迁移、旧版无标记 sending 隔离 unknown、pending 带依据反思→held | 准备工具（复用 `openQqDurableStore`） | 迁移事务失败→回滚、库不变、中止 |
| 4 在途结算 | 对**一切** `state IN (sending,held) AND dispatched_at>0` 的行（含普通分享）执行 `failOutbox(uncertain)` 隔离 unknown；未发起 sending 由 v3 恢复退回 pending（安全：外部写入从未开始） | 准备工具 | 结算写失败→中止交接（riskScan 会拦截） |
| 5 风险检测 | 只读扫描 §6.3 清单；任何"暴露的带依据反思/已发起在途行"非零→禁止授权 | 准备工具 | 检测失败→视为不安全，中止 |
| 6 闸门 | 安装 outbox INSERT/UPDATE/DELETE 触发器 + `meta.outbox.rollbackGate=1`、`rollbackAuthorized=0` | 准备工具 | 闸门写失败→中止（不得无闸门交接） |
| 7 授权 | 运维核对风险报告后显式置 `rollbackAuthorized=1`（只改 meta，**不得用 v3 打开库**，以免覆盖旧版将留下的版本痕迹） | 运维/所有者 | 未授权旧版写入被 SQLite 拒绝（X5a 实测） |
| 8 旧版运行 | 启动 C08；其只能看到 pending/sending 安全项；held 不可见 | 旧版 | 旧版报错即 fail-closed，不外发 |
| 9 恢复核对 | 旧版停用后：解除闸门→v3 重开→核对 schemaFloor 告警、seen(legacy)、额度连续、held 完好、无重复发送→再升级正常运行（退役/补发由 v3 依据复核完成） | 准备工具 + v3 | 核对不一致→保留快照、停止交接、报主控 |

migrate 与 drain 为并列可选模式：migrate 保留 held 给再升级（数据不丢，X5a）；drain 额外退役所有未发起带依据反思（放弃待发反思，X5b）。**默认建议 migrate，最终取舍待所有者裁定。**

### 6.3 风险检测清单（只读 SQL，夹具 `riskScan` 已实现，兼容 v1/v2/v3 列差异）

| 检查 | 安全条件（授权前） |
|---|---|
| 暴露的带依据反思 `reason='life-reflection' AND basis<>'' AND state IN (pending,sending)` | = 0 |
| 已发起在途 `state IN (sending,held) AND dispatched_at>0` | = 0 |
| 未发起 sending `state='sending' AND dispatched_at=0` | 允许（旧版重发安全），但需计数告知 |
| 无依据反思 `reason='life-reflection' AND basis=''` | 计数告知（再升级后 v3 退役，X2b） |
| unknown 隔离行 | 计数告知（不重发、待人工/后续核对） |
| held 计数、schemaFloor、user_version、闸门/授权标志 | 记录入交接证据 |
| （建议，未实现）内容级去重审计 | 对 C08 运行期发送的反思文本哈希与再升级后候选比对，防 §3.3(c) 的跨版本 id 口径重复；是否实现待裁定 |

### 6.4 闸门机制：为什么必须在数据库层

- 成熟版本闸门（Room/SQLiteOpenHelper/Flyway）都依赖**打开库的代码自己检查**；C08 是未修改旧二进制，不会配合（X1：user_version 直接被盖回）。
- SQLite 触发器由存储引擎执行，对任何客户端生效。闸门 DDL（夹具已验证）：outbox 的 INSERT/UPDATE/DELETE 各一条 BEFORE 触发器，WHEN `meta.rollbackGate='1' AND rollbackAuthorized<>'1'` → `RAISE(ABORT)`。
- 实测效果（X5a）：真实 C08 生产桥未授权时入队抛错、领取抛错、零外发；授权后正常发送安全项。C08 不认识 meta 新键、不会触碰闸门标志。
- 已知限制（如实）：
  - 触发器拦不住 `PRAGMA user_version=1`（版本痕迹仍会被盖回，靠 schemaFloor 事后检测）；
  - 拦不住 journal/meta 等非 outbox 写入（隐私安全，无发送能力）；
  - 授权是持久标志而非按进程令牌：授权后第二个旧实例也会继承授权。更强做法（按启动令牌/过期时间）需要旧版配合，对未修改 C08 不可行；单写者由 runbook 停写步骤与外部控制保证；
  - 闸门只存在于"运行过闸门能力代码的库"。对 v2-only 库无追溯效力（§6.6）。

### 6.5 恢复核对清单（再升级时）

1. `schemaFloor>=3 && user_version<3` → 必须出现"旧版代码打开过"告警（X2/X5a 实测）；
2. `outbox.dayCount` 与旧版运行期结算一致（不丢不重计）；
3. `outbox_seen` 中 legacy 条目与旧版实际发送一一对应；
4. held 反思正文完好、数量与交接时一致；
5. 已删除记忆反思以 basis-invalid 退役、有效反思恰好发出一次（v3 依据复核）；
6. unknown 隔离行未被改写（迟到回执拒绝，X3c/X4a）；
7. 私聊日志/群日志条数连续；
8. 核对结果写入同一任务记录；不一致→保留快照、报主控，不继续放行。

### 6.6 无法控制用户直接启动旧版本时的实际边界（任务项 6，如实声明）

**能做到的**：
- 凡运行过 v3（或独立迁移工具）的库：协议 + 闸门可把旧版发送能力 fail-closed（X5a）；
- 事后检测：v3 重开告警 + seen(legacy) 审计可发现"旧版运行过"，并据此复核泄露范围；
- 风险检测可在交接前发现一切暴露项（X5c 中 riskScan 正确报警）。

**做不到的（不夸大）**：
1. **v2-only 库 + 直接启动 C08：无法拦截**（X5c 实测 RED）。闸门不存在于该库，旧版代码不做任何检查。唯一可靠补救是回退前先运行一次 v3 迁移/独立工具；若用户跳过，则只能事后检测。
2. 无法阻止用户用旧版打开**库的副本**或恢复旧备份文件（原始文件级操作绕过一切应用层/触发器防护；备份恢复的删除重放属 01 §7 的记忆恢复路径，不覆盖裸文件复制）。
3. 无法阻止已确认送达的外部消息被"撤销"——外部影响不可回滚（04 §4.2），只能如实说明可处理范围。
4. 授权标志被运维置 1 后，无法区分"哪一个旧进程"在写（未修改旧版不携带令牌）。

**可选外部控制（均需所有者批准，本任务不实施）**：
- 启动器/快捷方式包装：启动旧版前检查 `user_version/schemaFloor`，不满足则拒绝启动或先跑迁移工具（Windows 侧成熟做法，成本低；但用户绕过启动器直接跑 exe 仍无效）；
- 回退准备期把 DB 文件置只读/NTFS ACL 限制旧版写入（fail-closed，但旧版日志写入也会失败，属"能力关闭"而非平滑回退）；
- 命名互斥体（`Global\` mutex）防双版本并行——仅新版侧遵守时只能防"新版在跑时旧版闯入"的反向情形，未修改 C08 不获取互斥体，故不能单方面阻止旧版；
- 按版本分离数据目录 + 交接核对：违背"同一参数只改一处/唯一事实来源"（02 S16），不建议，除非所有者明确接受双源核对成本。

**结论**：安全保证的实际边界 = "协议覆盖的库 × 存储层闸门 × 运维停写纪律"。对此外的情形，方案提供检测与补救路径，不提供 prevention 承诺。

## 7. 最小实现方案（建议，未实施；采纳需另行任务卡与独立验收）

### 7.1 增量清单

| 项 | 内容 | 规模估计 | 触碰面 |
|---|---|---|---|
| M1 独立回退准备工具 | `scripts/rollback-prepare.mjs`（或运维脚本目录）：停写检查→VACUUM INTO 快照+哈希→复用 v3 `openQqDurableStore` 迁移→在途结算（复用 `failOutbox(uncertain)`）→riskScan→闸门 DDL→授权/解除子命令→恢复核对报告。逻辑已在夹具 `rollback-protocol.mjs` 验证 | 约 200–250 行 + 约 150 行探针 | 仅新增脚本/测试；不改 overlay/patches/运行时 |
| M2 v3 存储防御性补齐（可选） | ① `failOutbox` 非 uncertain 路径补在途守卫（验收 §5.9 建议）；② 便捷 API `settleInflightForHandover()`（封装 §6.2 步 4，覆盖普通分享）；③ 重开旧版告警升级为 stats 显式字段 | 约 40–60 行 + 6–8 探针 | 改 qq-durable-store.mjs → 需重生成 life final-sync 补丁、发行重放/AST/CI 复验 |
| M3 启动器版本协商（可选，待裁定） | 旧版启动入口包装检查；是否实施、放哪一层由所有者决定 | 未估 | 涉及发行/安装链路，超出本任务范围 |

### 7.2 适配成本与兼容性

- **复用**：v3 存储 API、held/dispatched_at/schemaFloor/drain 全部直接复用；无新运行时、无新依赖、无模型调用、无许可核查项（触发器为 SQLite 内置能力）。
- **数据兼容**：闸门仅新增触发器与 2 个 meta 键；C08 对未知 meta 键无感；v1/v2 库经 v3 打开即迁移（既有路径）；解除闸门 = DROP 三条触发器 + 删两个 meta 键，无 schema 降级。
- **Windows/node:sqlite**：VACUUM INTO、BEFORE 触发器、RAISE(ABORT) 均为 SQLite 标准能力，node:sqlite（Node≥22.5）实测可用；WAL 模式不变。
- **性能**：触发器仅在闸门武装期生效，WHEN 子查询走 meta 主键，开销可忽略；正常 v3 运行期闸门解除，零额外开销。
- **维护负担**：M1 为独立工具，随 v3 存储 API 演进；M2 若采纳需走补丁重生成与独立验收（管理 §3/§5）。

### 7.3 失败处理

| 故障 | 行为 |
|---|---|
| 迁移/结算事务失败 | 回滚、库不变、中止回退（不武装闸门） |
| 快照失败 | 中止；无快照不得交接 |
| 闸门安装失败 | 中止；不得无闸门授权旧版 |
| 结算落库失败（存储故障） | riskScan `inflightDispatched>0` → 拒绝授权；修复后重跑（幂等：触发器 IF NOT EXISTS、meta upsert） |
| 协议中途崩溃 | 重跑即可：各步幂等；闸门未授权态保持 fail-closed |
| 旧版运行期存储故障 | 与 X4 同语义：保守 unknown，不重发 |
| 恢复核对不一致 | 保留快照、停止交接、报主控；不得静默继续 |

### 7.4 验证方法

1. 复用本夹具 11 项探针作为基线（X1–X5c），M1/M2 候选上重跑并新增：闸门解除幂等、授权标志崩溃恢复、v1 库直迁、快照恢复演练（S16）、双实例并发写被拒（单写者）；
2. 按管理 §5 由**不同于实施者**的独立验收者复验，证据绑定实际 SHA；
3. 发行重放/AST/check-all（若采纳 M2）；S11 既有夹具时区失败如实保留，不强制时区；
4. 真实 Host/QQ/模型仍属后续分段授权，本方案不声称 L0 以外证据。

### 7.5 回退办法（方案自身的回退）

- M1 工具与夹具：删除即回退，无产品影响；
- 闸门：`DROP TRIGGER` 三条 + 删 meta 两键（夹具提供解除路径），库回到 v3 正常态；
- M2 候选：关闭 Draft，#57/#50/C08 不动；
- 任何已采纳变更的合并/部署仍须所有者单独批准。

## 8. 待所有者裁定事项（本任务未擅自决定）

1. **分享最大新鲜期**：时长、是否区分反思/普通分享（01 §6.2；验收残余②）。
2. **确定拒绝后的重试策略**：永久拒绝 vs 暂时失败的分类与终态（验收残余③）。
3. **真实 QQ 历史消息回查**：OneBot 协议端扩展与真实渠道验证（验收残余④）。
4. **正式回退策略**：是否采纳本报告 runbook 与闸门；migrate/drain 取舍；是否加启动器/外部控制；v2-only 库的补救路径（先迁移再回退）是否成为强制规程。
5. X3b 普通分享在途结算、§3.3(c) 内容级去重审计是否纳入产品修复范围。

## 9. 复现命令与交付清单

交付方式：证据分支 `r4-h08-g3-r3p-evidence-20261231`（父提交 = 固定候选 `b5c4040`，仅新增报告/探针/证据，无产品代码改动），并在 PR #57 留交付评论。不合并、不部署、不纳 #54。

```bash
# 在证据分支 r4-h08-g3-r3p-evidence-20261231（HEAD 须为 b5c4040）的仓库根：
node --test --test-concurrency=1 test/acceptance/r4-h08-g3-r3p/x1-v2-direct-rollback.test.mjs \
  test/acceptance/r4-h08-g3-r3p/x2-v3-migrated-rollback.test.mjs test/acceptance/r4-h08-g3-r3p/x3-inflight-boundaries.test.mjs \
  test/acceptance/r4-h08-g3-r3p/x4-settlement-failure.test.mjs test/acceptance/r4-h08-g3-r3p/x5-protocol-dryrun.test.mjs
# v3 直接用本树生产代码；v2/C08 自动 `git archive <固定SHA> overlay test` 解包到系统临时目录（只读素材，不改仓库）。
# 可选环境变量覆盖为既有工作树：R3P_V2_DIR / R3P_V3_DIR / R3P_C08_DIR。
```

交付物（仓库内路径）：
- `docs/testing/R4_H08_G3_R3P_ROLLBACK_SAFETY_20261231.md`（本报告）
- `test/acceptance/r4-h08-g3-r3p/lab-harness.mjs`、`rollback-protocol.mjs`（夹具级协议原型，非产品代码）
- `test/acceptance/r4-h08-g3-r3p/x1…x5*.test.mjs`（11 项探针）
- `docs/testing/evidence/r4-h08-g3-r3p/*.json` + `run-all.log`（脱敏证据：全部为合成文本，无真实私聊/身份）

约束核对：被测固定版本全程只读（交付分支 `git status` 仅新增上述文件）；未改产品代码/锁定设计/management/status；未纳 #54；未真实外发/合并/部署；未新增模型调用；未裁定 §8 事项。

## 10. 参考资料

1. Bytebase: Zero-Downtime Database Schema Migration Strategies — https://www.bytebase.com/blog/zero-downtime-database-schema-migration
2. Bytebase: Database Blue-Green Deployment（expand/contract 规则）— https://bytebase.com/blog/database-blue-green-deployment
3. IASA BTABoK: Outbox Pattern（幂等键、至少一次、清理与监控）— https://metis.iasaglobal.org/browse/btabok/3.2/core-site/article/outbox-pattern
4. Martin Kleppmann: How to do distributed locking（fencing token，存储侧拒绝过期写者）— https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html
5. OrionLock: Fencing tokens（各后端令牌来源与单调性要求）— https://github.com/tunahanaliozturk/OrionLock/blob/HEAD/docs/fencing-tokens.md
6. Microsoft Azure Architecture Center: Saga distributed transactions pattern（pivot/补偿/不可逆副作用）— https://learn.microsoft.com/en-us/azure/architecture/reference-architectures/saga/saga
7. AWS Prescriptive Guidance: Saga 模式（向前/向后恢复）— https://docs.aws.amazon.com/zh_cn/prescriptive-guidance/latest/cloud-design-patterns/saga.html
8. SQLite 官方论坛: user_version/application_id 迁移惯用法 — https://sqlite.org/forum/forumpost/0f9dd8806f
9. Android Developers: SQLite 性能最佳实践（SQLiteOpenHelper 版本/降级语义）— https://developer.android.com/topic/performance/sqlite-performance-best-practices
10. 本项目锁定设计 XM-20261229-A（01/02/04 册）与 PR #57 独立验收报告 `a1e9d739`、修复报告 `R4_H08_G3_R2_FIX_REPORT_20261231.md`