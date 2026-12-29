# T02 计量完善与 T14 采样工具专项交付记录（2026-12-30）

- 分支：`codex/t02-t14-metering-20261230`（独立 git worktree，独立分支；不合并 `main` / 集成分支，不部署、不发布生产版本）
- 基线：候选 `af80668404c67f81f59e717563f6fe300ce4f9ae`（`codex/t02-metering-20261230`，已过独立审查但未整合）；已变基到集成分支最新 `c09587029e49a6ba87ed43ce483984eca30e0e14`（`codex/t04-t05-t06-integration-20261229`），以下为变基后提交
- 代码/夹具/测试提交：
  - `8d47454`（T02 对照工具修复：分组、去重范围、冲突、未知文档、已观测与完整目标区分）
  - `90a4d33`（T02 QQ 前台脱敏有界跨重启账本 + 计量接线 + 补丁对应段更新）
  - `2b32d10`（T02/T14 固定体验/性能采样器、对照工具、投影顺序测试、账本导出脚本）
- 文档提交：本文件所属提交（分支最终 SHA 见 `git log -1` 与交付汇报；本文件无法内嵌自身提交哈希）
- 关联：集成分支 `codex/t04-t05-t06-integration-20261229`，原 Draft PR #25；本分支 Draft PR：<https://github.com/pka666666/dsh-xiaoman-life-kit/pull/30>（未合并）
- 证据等级：**受控离线模拟 / 单元测试 / 固定夹具 / 本机 Windows 门禁**。未运行真实 Host、真实 QQ/Life 插件、真实 B 站、真实模型、真实供应商账单或真实跨进程锁竞争；未对真实 `.dsh` 数据采样或写入。费用一律未知，不估算、不虚构。

## 1. 目标、依据与约束遵守

依据《小满-02-整体任务与验收》T02（可复现对照、按聊天/生活/记忆/任务拆分真实用量/费用/耗时/失败、请求与重试/投递/验证归回同一目标、未观测费用缺失、不保留聊天正文/任务机密）与 T14（配对场景与真实用量、分别列出可消除的重复消耗/值得保留的生活消耗/证据不足部分、费用未知保留原策略、同等质量下才计收益）。

遵守约束：未降低模型档次或压缩推理，未改 Life 自主生活频率/触发/额度，未改 `adminUsers`/主人身份/电脑控制/隐私边界，未扩展 Skill 自动学习，未修改锁定设计文档第 01–04 册，未改 T03/T04/T06 的授权与轮次逻辑。`bridge.js` 仅在 T02 计量接线范围改动（将 `foregroundUsage` 初始化移入构造器以传入 `dshHome` 数据目录，未触碰身份、授权、任务轮次、投递逻辑）。

## 2. 必修复问题 1–5（T02 对照工具）

修改 `scripts/t02-metering-compare.mjs`，并新增反例夹具与测试：

| # | 问题 | 修复后行为（受控离线验证） |
|---|---|---|
| 1 | QQ 与 Life 不同粒度不能直接合计 | 按 `source + kind + granularity` 分组（`qq-foreground` / `life-journal`），各来源分别输出覆盖、状态、已观测用量、目标总消耗与差值；跨来源合计默认 `不可合计/未证明不重叠`，且不输出跨来源总数；仅左右两侧均提供并通过校验的声明性 `t02-non-overlap-proof`（kind/version/assertion/method/evidenceRef 与来源/粒度集合一致）时才生成 `combined.metrics`（声明性证据，非运行时自动证明）。反例 `counterexample-mixed-12-12.jsonl`：QQ 12 + Life 12 不出现 24。 |
| 2 | 去重必须限定来源和有效代际 | 去重键 = 来源 + 有效作用域 + 记录标识：QQ 需要正整数 `generation`（并支持可选 8-hex `writer`，区分重启后 sample 计数器重置的进程）；Life 需要 16-hex 小写 `accountTag` + `invocationId`。缺失/无效作用域记录计入 `dedupScopeUnknownRecords` 并排除出确定性去重/合计/对比结论；跨代际/跨作用域同 id 各自保留。反例 `counterexample-cross-scope.jsonl`、`counterexample-missing-generation.json`。 |
| 3 | 重复记录数值冲突不得给出确定总数 | 同来源同作用域同键不同值记为冲突，列出冲突键与值（不采用先到值），冲突键样本从确定集合移除；该组 `deterministic=false`，`observedUsage.totals`、`targetTotal`、diff 与 savings 均保持 `null/未知`。反例 `counterexample-conflict-12-22.json`：12/22 冲突不产生确定总数。 |
| 4 | 无关 JSON 文档不得被静默解释为零记录 | `parseDocument` 严格校验：空文档、未知 `kind`、缺少/错误 `schema|version`、缺少 rows 数组、坏 JSON/JSONL 行、非对象行、不支持扩展名均抛错（CLI 退出码 2），不输出零记录表；仅接受 `qq-foreground-usage@1`、`life-invocation-journal@1` 或合法行数组/单行对象。反例 `counterexample-unknown-kind.json`、`counterexample-bad-version.json`。 |
| 5 | 区分实际已观测用量与完整目标总消耗 | 每组分别输出 `observedUsage`（仅含合法 usage 回执、样本字段完整时才给合计，否则 `null` 并附 `knownSamples/totalSamples/complete`）与 `targetTotal`（要求无未知缺口、无无效记录/未解析行、无冲突、无作用域未知且所有样本字段完整，否则 `unknown`）；差值 `observedUsage.totals` 与 `targetTotal.value` 分开；`savings` 在所有情况下因无账单证据保持 `unknown-no-billing-evidence`，不输出金额。反例 `counterexample-observed-vs-target.json`。 |

新增 JSON 输出版本为 `version:2`；表格恒含“受控模拟，非真实 Host/账单”，不回显原始行、路径、账号或金额字段。`test/t02-metering-compare.test.mjs` 由 8 项扩至 13 项。

## 3. 继续开发 6–13

### 6. 真实 Host usage 事件及累计投影顺序核查

- 基于已审计的 pinned DSH `tokenUsageProjection` 语义（见 `docs/TOKEN_COST_OBSERVABILITY_PLAN.md` §9/§11/§14.8），确认其为 Session 累计投影：`assistant/attempt`/`assistant/message` 使用该 turn/step 最后一个 usage 样本，最终消息样本替换临时 attempt 样本；相同样本忽略；`llm/retry-started` 清空替换槽位，使重试尝试独立累加；缺失缓存桶由上游投影归一化为 0（无法区分“明确 0”与“未上报”）。
- 新增 `test/t02-host-projection-order.test.mjs`（3 项，源忠实合成投影 + 真实 `ForegroundUsageMeter`）：
  - 同 turn/step 临时 attempt 被最终 message 替换、重复样本不双计、`retry-started` 后重试尝试独立累加；
  - 累计投影跨回合以新回合基线重新起算；若 `turn/end` 时投影尚未更新（迟到更新），正回执 + 零增量记为 `projection-incomplete` 未知，且迟到差额不被错误归入下一回合；
  - 失败/取消保留已观测差值；缓存归一化零值计入；代际变更记为 `scope-changed` 未知。
- 上述为受控合成，**不是实机 Host 证据**；真实 Host 的事件顺序、投影更新时间与真实 provider 字段完整性仍未验证。

### 7. 缓存、失败、重试、取消、重置与账号代际验证

- 既有 `test/t02-foreground-metering-gaps.test.mjs`（9）、`test/t02-host-usage-resilience.test.mjs`（5）、`test/t02-life-journal-metering.test.mjs`（13）保持通过；本专项新增投影顺序 3 项与账本 5 项，覆盖：缓存读写零值合法与回退未知、正回执零增量未知、失败/取消保留已观测、重复事件只计一次、token 重置后基线重建、Session/Agent/账号/连接代际改变中断并避免混合差值、观测失败不外溢。
- 账号代际：`connection.accountGeneration` 为进程内单调计数；QQ 保留账本在同一 `generation` 下附加每进程随机 8-hex `writer` 作为有效去重作用域，避免重启后 `sample` 从 1 重新计数造成误合并/误冲突。对照工具已支持 `writer`（缺省保持旧键形状，非法 `writer` 归作用域未知）。

### 8. QQ 前台脱敏、有界跨重启计量

- `overlay/dsh-onebot-qq/lib/foreground-usage.js`：
  - 新增可选 `dataDir`（由 `bridge.js` 传入 `join(deps.dshHome, 'data')`）；未提供 `dataDir` 时保持原有仅内存行为（测试与其它调用方不受影响）。
  - 每条结算样本追加到 `<dataDir>/qq-foreground-usage/<accountTag>.jsonl`；`accountTag = sha256('xiaoman-qq-foreground-v1\\0' + 平台账号)` 前 16 位小写 hex，不落明文账号、chat、session、agent、模型/错误/正文。
  - 行字段白名单：`at, accountTag, generation, writer, sample, coverage, status, outcome, durationMs, usage, cost, costStatus`；费用恒 `null` + `price-and-route-unverified`。
  - 有界：单文件 512KB，达到阈值前两代轮转（`.jsonl` + `.jsonl.old`，每账号最多两个文件）；读取拒绝符号链接/非普通文件/超过 2MB 文件；目录 `0o700`、文件 `0o600`、`O_APPEND|O_CREAT|O_WRONLY|O_NOFOLLOW`（单次 `writeSync` 追加）。
  - 失败隔离：持久化/目录/轮转/链接异常全部吞掉，不改变回合记录、回复、权限或执行次数；内存快照仍独立有界 512 条。
  - 提供 `retainedRows(scope)` / `retainedSummary(scope)` 只读接口（按账号 tag + 可选 generation 过滤，聚合未知不估算），不并入 `/doctor usage`（避免把同账号其它私聊的活动聚合泄露到某个私聊）；`/doctor usage` 原有“本私聊 + 本次连接代际”语义与出站复核保持不变。
- 新增 `scripts/t02-qq-foreground-export.mjs`：只读导出保留账本为脱敏 `qq-foreground-usage@1` 快照，供 `scripts/t02-metering-compare.mjs` 对照；空账本/未知账号/非法参数/链接目录报错（退出码 2），不输出零记录。
- 变基后从最新集成分支基线与 overlay 重新生成 `patches/dsh-onebot-qq-final-sync.patch`：T02 语义变更仅限 `lib/bridge.js` 与 `lib/foreground-usage.js` 两段，其他专项补丁语义保持不变（另将 `lib/client.js` 段头规范为标准 `diff --git`）；`verify-patch-apply` 本机确认 Life 54 / QQ 36 文件逐字节一致。
- **未验证**：真实跨进程/多实例同时追加与轮转竞争、Windows NTFS ACL 与 `0o600/0o700` 等效性、真实 Host 上账本长期轮转规模；当前无跨进程锁，竞争场景可能丢失诊断行（不影响业务），需在真实环境评审后再决定是否引入锁。

### 9. Life 用量日志与实际账单口径调查

- 复核代码与既有审计：Life `model-invocation-journal` 是每账号 16-hex tag 的 Host 调用脱敏日志（schemaVersion 3、512KB 两代轮转、7 天保留由 pinned 维护模块裁剪、部分 usage 字段缺失保持 `null` 且 `dailySummary.totals` 仅为已知字段样本和、不按 `invocationId` 内置去重）；`model-task-usage` 仅为模型任务启动计数，不是 token 或请求账单；`model-raw-debug` 仅 `-dev` 启用且含原文，不进入任何计量统计。
- 仓库内未发现供应商价格表、生效日期定价、账单导入或发票对账来源（仅有生命周期内部 `willingnessBillingVersion` 状态字段，与费用账单无关）。因此 **真实费用未知**；任何金额推算、单价相乘或“节省金额”均不成立。
- 本专项未改 Life 运行时、未改模型路由/自主生活频率；真实环境未采样（见 §3.13）。

### 10. 首次有效动作与任务完成时间

- `scripts/t14-experience-sampler.mjs` 从脱敏调用时间戳推导：
  - `firstEffectiveActionMs` = 最早 `effectiveAction:true` 调用时间 − 请求接收时间；“安抚/复述/正在处理”等不标有效动作的调用不计；
  - `clarificationMs` 单列为必要澄清/等待用户时间，并输出 `firstActionAfterClarificationMs`（首次有效动作时间 − 澄清等待）；
  - `completionMs` = 已核验完成时间 − 请求接收时间；`deliveryMs` = 送达时间 − 完成时间，分列不合并；
  - 无有效动作/未完成/未送达保持计数缺失（`null`/`unknown`），不伪造 0。

### 11. 重复上下文、重复规划、无效重试与空转

- 工具按调用序列计算：
  - `duplicateContextCalls`：同一请求内重复出现的非空 `contextFingerprint`；
  - `repeatedPlanningCalls`：同一请求内 `planHash` 重复且中间无 `stateChanged:true`；
  - `invalidRetries`：`retry:true` 且 `retryWithNewInfo:false`；
  - `noOpCalls`：`tool-followup`/`task-step` 既无 `stateChanged` 也无 `effectiveAction`（启发式，已显式标注，不把 background 自主思考误计为空转）；
  - `repeatedContextTokens`：已知调用的重复上下文 Token 合计，任一调用缺失则 `observedTotal=null`，同时保留 known/unknown 调用数。
- 另按用途（`chat/life/memory/task`）与 `purpose::scenario` 分组统计，不跨用途合计。

### 12. 固定体验与性能对照

- 新增固定夹具生成器 `test/helpers/t14-experience-scenarios.mjs` 与 `test/fixtures/t14-experience/{baseline,candidate,judgments}.json`（逐字节可复现，全部合成、无正文/金额字段）。
- 基线 7 样本 / 14 调用、候选 7 样本 / 10 调用；同场景集合、同模型档位（`standard/medium`）。精确对照（受控模拟）：调用 −4、准确率 −0.142857（候选 s06 受控质量退化为 fail）、首次有效动作中位 200→50 ms（差 −150）、澄清后首次有效动作中位 150→50 ms（−100）、完成中位 700→600 ms（−100）、送达中位 100→100 ms（0）、重复上下文调用 4→0、重复规划 4→0、无效重试 2→0、空转 1→0、重复上下文 Token 390→0。
- 基线有一条未上报 usage 调用：已观测用量完整合计保持未知（`null`），已知字段样本和单列为 `1140/223/0/0/1363`；候选完整覆盖合计 `580/158/0/0/738`。
- 因候选存在受控质量退化，`savings.eligibleForReview=false`；即使质量保持且模型档位一致，`savings.value` 仍为 `null`、状态 `unknown-no-billing-evidence`，不输出金额；模型档位不同或场景集合不一致同样阻断收益资格。
- 体验维度采用隐藏方案名称的配对判断（`blinded:true` 强制校验），按维度汇总 left/right/tie/insufficient 与描述性结论（continuity right-better、subjectivity left-better、tact tie、identity right-better、task-presence insufficient）；工具不宣称“更像小满”，自动评分不代替观察者结论。

### 13. 真实环境费用与质量证据

- **未执行**：本机存在 `~/.dsh` 目录，但当前为多会话并行环境，未确认隔离的测试 Host/账号与避免写入、热重载、撤权、重启相互干扰的条件；未对真实 Host/QQ/B 站/模型发起测试，未读取或改动正式记忆/私人资料/真实账单。因此本专项不含任何真实费用或真实长期体验结论，费用明确为未知。
- 已准备的可重复采集路径：脱敏逐请求采样文档（`t14-experience-samples@1`，禁止正文/金额字段）→ `scripts/t14-experience-sampler.mjs`；QQ 保留账本 → `scripts/t02-qq-foreground-export.mjs` → `scripts/t02-metering-compare.mjs`；Life journal 导出 → 对照工具。真实采集前仍须在获准的隔离环境执行并保留原始导出。

## 4. 测试与环境结果（本机 Windows，Node v22.23.4）

| 检查 | 命令 | 结果 |
|---|---|---|
| 全部离线门禁 | `node scripts/check-all.mjs` | 4/4 通过（语法、补丁覆盖、隐私扫描、设计锁定）；**65 个测试文件，429 tests / 429 pass / 0 fail**（变基到最新集成分支后）。 |
| 发行补丁应用校验 | `node scripts/verify-patch-apply.mjs --local-archives D:/WB/Temp/2026-12-30-00-11-52/local-archives` | 退出码 0：`dsh-dafeiyu-life@2.8.7` 54 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致。 |
| AST 发行校验 | `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives …` | 本工作树未安装 `scripts/ast-audit/node_modules/acorn`（被 `.gitignore` 忽略），本地未运行；远端 Windows CI 安装 acorn 后执行并通过（见 §5）。overlay 未新增文件，未改分类与边界规则。 |
| 隐私扫描 | 随 `check-all` | 通过；新增文件未含真实账号/本地用户路径/凭据。 |
| 固定夹具复现 | `test/t14-experience-sampler.test.mjs`、`test/t02-metering-compare.test.mjs` | 通过。 |

测试文件增量：`test/t02-foreground-ledger.test.mjs`（5）、`test/t02-host-projection-order.test.mjs`（3）、`test/t14-experience-sampler.test.mjs`（8），新增 16 项；`test/t02-metering-compare.test.mjs` 由 8 项扩至 13 项。全部为受控离线测试，不代表真实 Host、真实账单、真实 NTFS ACL 或真实跨进程锁。

## 5. CI

- Draft PR #30：<https://github.com/pka666666/dsh-xiaoman-life-kit/pull/30>
- GitHub Actions（`ci.yml` 仅在 `push: main` 或 `pull_request` 触发）在 `windows-latest` / Node 24 上全流程成功：<https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52578587087>（提交 `f9fb6c1`，变基并更新文档后；`check-all`、pinned 发行补丁应用与 overlay 逐字节一致、Acorn 真实 AST 审计与依赖图检查均通过）。若后续仅文档提交触发新一轮，以 PR 页面最新 head 运行为准。

## 6. 未解决问题与后续建议

1. **真实环境证据缺失**：真实 Host `tokenUsage` 投影事件顺序/更新时机、真实 QQ/B 站/Life 运行、真实 provider usage 字段完整性与缓存桶缺失语义、真实费用账单均未验证；建议在获准且可隔离的真实环境按 T14 采样文档采集最小样本，原始导出与报告一起留档，不采集正文。
2. **QQ 保留账本并发**：当前单进程顺序追加，无跨进程锁；多实例/热重载竞争下可能丢行或轮转竞争。建议评审后用 pinned 可用锁或独立锁文件实现，并补真实 Windows ACL/并发验证；在此之前不把账本合计当作绝对调用次数。
3. **费用对账**：仓库仍无价目表与账单来源；建议仅当取得带生效时间的供应商价格/账单后新增独立对账数据源，保留 `cost:null` 未知状态，不用 token 估算金额。
4. **Life journal 口径**：`usageStatus:'reported'` 仅表示至少一个计数、`dailySummary.totals` 为已知字段子集和、不按 `invocationId` 去重，属 pinned 上游实现，本专项未改；消费端应继续用严格口径（对照工具/采样器已实现）。
5. **T14 真实体验配对**：现有判断为合成夹具；真实配对需观察者按第 02 册 §4.1 隐藏方案顺序评估并记录具体例子，当前无真实体验结论。
6. **独立验收**：本记录为实施者自测；T02 修复与 T14 采样工具仍需独立审查与真实环境补证，不合并、不部署、不放行 T07/T08。
