# R4-H08-G3-R2：主动分享残余缺陷修复、崩溃恢复与回退保护（独立候选）

**任务卡**：R4-H08-G3-R2｜2026-12-31  
**开发基线**：PR #50 `aed4a98cdf120297fbed75d469f1ce2044f65fb9`（保留 #50 原候选及其独立验收证据；不覆盖 #50）  
**对照基线 C08**：`cc63507703268756d1e9bd59f92fba08698e53ba`  
**上一轮调查证据**：`72319162dde15e1fb639a6e3cecf1957f05f868e`（PR #50 上的残余风险调查报告、九项探针与建议补丁）  
**独立开发分支**：`codex/r4-h08-g3-r2-independent-20261231`  
**Draft PR**：[#59](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/59)，base 指向 #50 的 head `codex/r4-h08-g3-basis-20261230`  
**范围与边界**：仅修复锁定设计已明确、任务卡获准立即修复的部分；**未宣告全部修复**；未与 PR #54 合流；未修改 `management/status`；未真实外发、未部署、未连接真实 Host/QQ/模型调用（全部 L0 证据）。

## 1. 结论

| 项 | 根因复核（独立核对上一轮结论） | 本轮处理 | 状态 |
|---|---|---|---|
| A 畸形 basis 长期 pending | `qq-owner-bridge.mjs` 的 `checkBasis` 把 `JSON.parse` 与读取长期记忆放在同一个 `try`，语法损坏抛错落入 `catch → 'unavailable'`，于是永久指数退避并阻塞队列 | 解析单独 `try`，失败返回 `malformed`；形状/指纹/已删除记忆返回 `invalid`；读取异常才返回 `unavailable`。`invalid`/`malformed` 以 `basis-invalid`/`basis-malformed` 退役、不占额度；`unavailable` 保留 `held` 退避 | 已修复（获准范围） |
| B 已提交 RPC 后崩溃导致重发 | outbox 只有租约状态，没有持久化的“RPC 已发起”事实；`recoverStaleOutbox` 对过期租约一律退回 `pending`；`dispatched` 只是传输层内存变量 | schema v3 新增 `dispatched_at`；`markOutboxDispatched` 在 `send_msg` 前同步落盘，写失败/返回 false 时不发起 RPC；恢复时 `dispatched_at>0` 的过期在途行隔离为 `failed/outcome-unknown` 并清正文，`dispatched_at=0` 的行退回 `pending`/`held` 并退避；`claimNextOutbox` 不领取已标记行 | 已修复（获准范围） |
| C 未提交误结算为未知 / 已送达误降级 | 传输层把所有非成功异常都当 `outcome-unknown`；送达后仍要求事后 `canCommit()`，账号切换会把已确认送达降级为未知 | 三态结算：确定未提交 `not-dispatched`（保留正文退避）、回执确认 `ok:true`（以 `message_id` 为抓手，计额度/冷却，不做事后降级）、不确定/缺失回执隔离 `outcome-unknown`（清正文、不自动重发）；迟到回执/失败仅能结算仍在途的行 | 已修复（获准范围） |
| D 回退 C08 重发已删除记忆的反思 | C08 的旧 SQL 只查 `pending`/`sending`，不执行 basis 复核；原 v2 把带依据反思与普通分享混在一起，回退即可发送；上一轮方案仅依赖人工 `drainReflectionsForRollback` | v3 将带依据反思存入 `held` 状态并重建 CHECK（v2→v3 迁移把带依据 `pending` 转 `held`）；旧版 C08 的查询/回收/计数/溢出都看不到 `held`；`meta.outbox.schemaFloor` 检测旧版打开并告警；`drainReflectionsForRollback` 保留为附加运维辅助而非唯一防线 | v3 迁移后的库已自动隔离；**v2 库未经 v3 打开直接回退 C08 的残余边界与正式回退协议仍未解决（待裁定）** |

**未完成/待裁定（未自行确定）**：新增分享过期时长、确定拒绝后的重试策略、真实 QQ 历史消息回查、正式回退协议。当前以残余风险和方案建议提交，不属于本轮产品实现。

## 2. 变更文件

| 文件 | 说明 |
|---|---|
| `overlay/dsh-dafeiyu-life/lib/qq-durable-store.mjs` | schema v3；`dispatched_at` 列；`held` 状态与 v2→v3 重建表迁移；`markOutboxDispatched`；`recoverStaleOutbox` 按标记分流；`completeOutbox`/`failOutbox` 仅结算在途行（`isSettleable`）；`schemaFloor` 降级告警；`drainReflectionsForRollback`；`stats()` 增加隔离/版本统计 |
| `overlay/dsh-dafeiyu-life/lib/qq-owner-bridge.mjs` | `warn` 提前定义并传入 store；`checkBasis` 区分 `malformed`/`invalid`/`unavailable`；向 outbox 注入 `markOutboxDispatched` |
| `overlay/dsh-dafeiyu-life/lib/qq-proactive-outbox.mjs` | 所有主动分享在 RPC 前传 `onDispatched`；`invalid`/`malformed` 确定性退役；`not-dispatched` 保留正文退避；确认回执后不因事后依据变化撤回送达事实；元数据写失败不降级已确认送达；迟到回执被拒绝时不写 seen、不重复计额度 |
| `overlay/dsh-onebot-qq/lib/index.js` | `qqSendOwnerPrivate` 区分预检拒绝/空正文/过长/RPC 未发起为 `not-dispatched`；在 `onDispatch` 触发 `markDispatched` 落盘，失败抛错不发起 RPC；以非空 `message_id` 确认送达，随后不再用 `canCommit` 降级；发起后异常或回执缺失返回 `outcome-unknown` |
| `patches/dsh-dafeiyu-life-final-sync.patch`、`patches/dsh-onebot-qq-final-sync.patch` | 由 `upstream 2.8.7 / 0.12.1 + base patch + overlay-sync patch` 状态与当前 overlay 重新生成，保持三层结构 |
| `test/g3-reflection-basis.test.mjs`、`test/qq-outbox-boundary.test.mjs` | 既有断言更新：`user_version` 2→3；store 注入白名单新增 `markOutboxDispatched` |
| `test/g3-outbox-recovery.test.mjs`（新增） | 6 项：v2→v3 迁移与 held 隔离、旧版 SQL 不可见与重开告警、崩溃边界（未标记补发/已标记隔离/重复启动）、迟到回执/失败、标记写入失败、held 溢出与 drain 语义 |
| `test/acceptance/r4-h08-g3-r2-fixes-probes.test.mjs`（新增） | 15 项 L0 独立探针：A1–A2、B1–B3、C1–C4、D1–D4、E1（真实 C08 全链路回退）、E2（v2 未迁移直退 C08 残余说明）；E1/E2 需 `R2P_BASELINE_DIR` 指向 C08 检出 |

未改动 `overlay/dsh-onebot-qq/lib/outbound.js`（#50 已在 `ctx.call('send_msg')` 前执行 `options?.onDispatch?.()`）；未改动 `emotion-recall` 或模型提示路径，未增加模型调用。

## 3. 本轮实测结果（本地 L0）

环境：Windows，Node v22.23.4（CI 为 Node 24 / windows-latest），`TZ=Asia/Shanghai`；C08 基线检出位于工作区外独立目录，经 `R2P_BASELINE_DIR` / `G3_BASELINE_DIR` 传入。

| 检查 | 结果 | 说明 |
|---|---|---|
| `node --test test/g3-outbox-recovery.test.mjs` | **6/6 pass** | 覆盖迁移、旧版不可见、崩溃与迟到回执、存储失败、溢出/drain |
| `R2P_BASELINE_DIR=<C08> node --test test/acceptance/r4-h08-g3-r2-fixes-probes.test.mjs` | **15/15 pass（0 skip）** | A/B/C/D/E 全通过；E1 真实 C08 全链路只发出普通分享、held 保持隐藏；E2 如实固定 v2 未迁移直退残余 |
| `node scripts/check-all.mjs`（带基线环境 + `TZ=Asia/Shanghai`） | **通过**：语法 205 文件；补丁覆盖；隐私扫描；设计基线锁定；72 个测试文件 **467/467 pass，0 fail，0 skip** | 不含本分支之外的 VH08 取证文件；CI 未设基线环境时 E1/E2 按设计 skip |
| `node scripts/verify-patch-coverage.mjs` | **通过**：Life 53 个补丁文件（1 个保持上游原样，2 个增量层）；OneBot 36 个补丁文件（2 个增量层） | 校验 hunk 元数据、重复路径与覆盖 |
| `node scripts/verify-patch-apply.mjs --local-archives <tgz dir>` | **通过**：Life 54 文件、OneBot 36 文件逐字节 LF 归一一致；`[agreement-runtime]`、`[memory-runtime]`、session rebind 1/1 通过 | 使用 pinned `dsh-dafeiyu-life@2.8.7` 与 `dsh-onebot-qq@0.12.1` 官方 tarball |
| `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <tgz dir>` | **通过**：AST 清单 440 节点 / 1107 边 / 666 external / 0 unresolved / 4 dynamic / 2 cycles；`[ast-regressions] {"forbidden":[],"expandedCycles":[]}`；`[architecture-boundaries] []`；分类 132 classified / 308 unclassified / 0 missingClassified | 与既有 baseline 一致；Lexical 对比差异仅为既有的 parser/lexical 口径差（cold-maintenance/cold-state-snapshot 边与 external 计数），无新增禁止边或扩张循环 |
| Windows CI（GitHub Actions，推送 `ef2d101` 后触发） | 见第 7 节 | 唯一失败为既有 S11 时区依赖 |

### 3.1 上一轮九项调查探针重跑（原文件在 `72319162dde15e1fb639a6e3cecf1957f05f868e`，直接对当前树运行）

结果：**5 pass / 4 fail**；4 项失败均为原探针按旧缺陷行为写死期望，当前候选行为已改善或状态名变化，不是回归：

| 探针 | 当前实测 | 原探针期望 | 说明 |
|---|---|---|---|
| R2P-B2 | `afterRestart=held, dispatched_at=0, secondWireCalls=1, dayCount=2` | `pending` | 未发起即崩溃仍恰好补发一次；仅新增了 `held` 状态名区分带依据反思 |
| R2P-C1 | `first=not-dispatched/...Outbound authority changed; send cancelled, row=held, textKept=true, retry=1, wireBeforeRetry=0, dayCount=2` | `pending` | 未提交保留正文并重试一次成功，不再误隔离为 unknown |
| R2P-C2 | `first=not-dispatched/...OneBotNotConnectedError: not connected, row=held, retry=1, wireBeforeRetry=0, wireAfterRetry=1` | `pending` | 未连接属确定未提交，保留正文可重试 |
| R2P-D1 | `oldCodeDelivered=["主人，这是回退前排队的一条普通分享。"]`，未发出任何带依据反思；`user_version(old)=1, user_version(new)=3`；重开告警存在 | `oldDelivered=true`（C08 曾发出删除反思） | 自动隔离生效；随后 v3 重开按 `basis-invalid` 退役已删除项，另一条有效反思正常发出 |
| R2P-A1/A2/B1/C3/D2 | 通过（PATCHED=true 分支断言当前行为） | 同左 | A1 畸形 basis 被退役且不再周期性阻塞；A2 未领取项队列溢出仍会淘汰最旧行（无 seen，见残余风险 8）；B1 崩溃隔离不重发；C3 确认送达不降级；D2 显式 drain 后 C08 不触碰带依据反思 |

### 3.2 原 VH08-G3 十一项独立探针重跑（原文件在 `655a468`，设 `G3_BASELINE_DIR=<C08>`）

结果：**7 pass / 4 fail（0 skip）**；失败同样全部来自旧缺陷/旧 schema 版本期望：

| 探针 | 当前实测 | 原期望 | 说明 |
|---|---|---|---|
| VH08-G3-05 | 4 类畸形/失效项全部 `retired` | 非 JSON 项为 `deferred` | 对应问题 A 修复：确定性失效退役且不发送、不占额度 |
| VH08-G3-08 | `not-dispatched` | `outcome-unknown` | 对应问题 C 修复：串行等待期间宿主停止未提交 RPC，不再隔离清正文 |
| VH08-G3-09 | 重启后 `failed`（`outcome-unknown`） | `pending`（再次提交） | 对应问题 B 修复：RPC 在途时租约过期重启，按 `dispatched_at>0` 隔离不重发 |
| VH08-G3-10 | `user_version=3` | `2` | schema v3 版本提升；v1→v3 增量迁移与旧版可读写链路仍执行成功 |
| 其余 01–04、06、07、11 | 通过 | 同左 | 原 G3 绑定、篡改退役、接口未装配不写 seen、普通分享与自主性未受误伤 |

## 4. 残余风险

1. **v2 库未经 v3 打开直接回退 C08**：`held` 自动隔离只对运行过 v3（完成迁移/建 held 状态）的库生效。仍停留在 v2 且 outbox 中有待发带依据反思的库，若直接回退 C08 仍会发出（E2 已用真实 C08 复现并固定该边界）。需要正式回退协议要求停写 → 由 v3 打开/迁移或显式 drain → 再启动旧版；正式协议待裁定。
2. **无分享过期时长**：`not-dispatched` 保留正文按指数退避重试；长期断线或跨日恢复后，“刚才”类反思文案可能过期；是否设置最大新鲜期及具体时长待裁定。
3. **确定拒绝未分类**：除不确定结果外，未提交失败均走指数退避；未区分宿主永久拒绝（如 owner 绑定永久失效）与暂时失败，可能反复占用领取/退避周期；拒绝分类与重试策略待裁定。
4. **无真实 QQ 历史回查**：`outcome-unknown` 仅保留在本地 `failed/outcome-unknown`（正文已清空），不会自动重发，也没有外部历史消息核对。OneBot 11 `send_msg` 无幂等键，回查接口与真实渠道验证方案待裁定。
5. **送达确认但本地结算写失败**：若 RPC 已返回非空 `message_id` 而本地 `completeOutbox` 落库失败（D2 用 trigger 固定该故障），系统保守返回 `outcome-unknown` 并清正文，不重发、不虚增额度；送达事实已发生但本地记录保守降级，属存储故障下的已知取舍。
6. **元数据写失败**：确认送达后写 `lastSentAt/dayCount` 失败时保留送达事实并告警，不重发，但额度/冷却可能低估（倾向于多给发送机会）。
7. **旧 v2 在途 `sending` 行**：首次升级 v3 时因旧库没有发起标记，无法区分是否已提交，统一隔离为 `outcome-unknown` 并告警；不重发、不伪造成功/失败，需人工核对。
8. **队列溢出语义沿用既有设计**：超出 20 条仍会淘汰最旧的可淘汰项（`pending` 或未领取的 `held`，无 seen 记录）；已领取 `held`（`lease_until>0`）与 `sending` 受保护。该行为已由恢复测试固定。

## 5. 待裁定事项与方案建议（未写入正式产品策略）

- **新增分享过期时长**：建议对带依据反思增加可配置最大新鲜期，到期以明确过期 outcome 退役、不占额度，并保留普通分享现状；具体时长、是否区分反思/普通分享需所有者裁定。
- **确定拒绝后的重试策略**：建议把宿主永久拒绝（owner 绑定永久失效、权限拒绝、目标非法）与暂时失败分类；永久拒绝记录明确终态或以 non-retry 退役且不占额度，避免反复退避占用队列。当前未实现分类。
- **真实 QQ 历史消息回查**：建议协议端补充历史消息查询能力（如 `get_friend_msg_history`）后，再对 `outcome-unknown` 做只读核对与人工可审计结论；在缺少真实渠道验证前不纳入 L0 产品代码。
- **正式回退协议**：建议 runbook 规定“停写 → 备份/快照 → 确认库已由 v3 迁移或执行 `drainReflectionsForRollback` 并核对 held/unknown → 启动旧版 C08 → 再升级 v3 时核对 `schemaFloor` 降级告警与 `outbox_seen(outcome=legacy)`”；明确禁止 v2 库未迁移直接回退。`held` 隔离是自动防线，但不替代正式协议。

## 6. 约束核对

- 独立分支与 Draft PR #59 基于 `aed4a98`，保留 #50 原候选、独立验收文档与证据；未触碰 PR #57 分支。
- 未与 PR #54 合流；未修改 `management/status`；未真实外发、未部署；未连接真实 QQ/模型/宿主。
- 未增加模型调用：改动仅涉及本地 SQLite 状态机、依据校验、传输层发送事实与回落结果，不触碰 `emotion-recall` 或提示构造路径。
- 正常主动分享、情绪驱动回忆与发送额度逻辑保留：普通分享仍 `pending → sending`；反思经依据复核后发送；额度仍只在回执确认送达时计一次，冷却与日额上限逻辑不变。
- 未通过禁用主动分享规避问题：正常分享与有效反思均继续发送（探针 C3、E1、VH08-11 验证）。

## 7. Windows CI

- 推送提交 `ef2d101117e811c781296dccfb52b726ccb1867f` 触发 GitHub Actions CI：[CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52945806329)（`check-all (windows-latest)`，Node 24）。
- 结果：**失败（failure）**，失败发生在第 4 步离线测试；第 5–8 步（`verify-patch-apply.mjs`、安装 Acorn、AST 校验、AST 依赖图审计）因前置步骤失败被跳过。
  - 第 1–3 步与本轮新增门禁通过：语法 202 文件、补丁覆盖（Life 53 / OneBot 36 文件）、隐私扫描、设计基线锁定。
  - 第 4 步：`tests 467 / pass 464 / fail 1 / skipped 2`。唯一失败为既有 `test/s07-s11-s14-missing-counterexamples.test.mjs:365` 的 `S11 跨午夜静默窗口`（期望 `'quiet-hours'`，实际 `undefined`）。该用例依赖宿主时区为 `+08:00`，在 UTC 的 GitHub runner 上失败；本地以 `TZ=UTC` 可复现同一失败，以 `TZ=Asia/Shanghai` 则 467/467 全通过。`skipped 2` 为本分支探针 E1/E2 在未设 `R2P_BASELINE_DIR` 时按设计跳过。
  - **基线同因确认**：未修改的固定基线 `aed4a98` 的 CI [run 52873706808](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52873706808) 同样失败且失败用例/断言完全相同（当时 446 tests / 445 pass / 1 fail，本分支只增加 21 项测试：6 恢复测试 + 15 探针）。
- 因 S11 夹具时区依赖属于既有基线问题且任务范围未授权修改测试夹具/CI 时区（PR #57 亦已撤回同类 CI 时区改动），本轮不修改 S11 或 CI 配置，登记为**已知前置阻塞**；第 5–8 步等价检查已在本机 Windows（Node 22，pinned npm tarball，`XIAOMAN_AST_AUDIT=1`）完整执行并通过，见第 3 节。
