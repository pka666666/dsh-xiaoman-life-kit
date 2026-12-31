# R4-VH08-G3 独立验收报告：G3 主动分享依据复核修复

- 任务卡：`R4-VH08-G3`（management/status HEAD `f4708e841a97a4b20dba11a857dec87c3a784cd9`，R7 调度表）。角色：高能力独立验收，非实施者。
- 被测候选：PR #50 固定 HEAD `aed4a98cdf120297fbed75d469f1ce2044f65fb9`（父 `b772600914a708a792c01ff7314c7f9104e0ef2c`）；开发基线 C08 `cc63507703268756d1e9bd59f92fba08698e53ba`。
- 被验材料：[实施执行记录](R4_H08_G3_EXECUTION_20261230.md)、[原独立验收 V08 §3](https://github.com/pka666666/dsh-xiaoman-life-kit/blob/fe3472f7a6edf6239a8e490d679abf0e73308330/docs/testing/R4_V08_INDEPENDENT_ACCEPTANCE_20261230.md)（G3 候选补丁退回：长文本误退役、读异常永久丢失、文本不足以证明身份、发送 await 窗口、白名单冲突）。
- 依据：main `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51` 的 AGENTS/开发须知 v2；锁定 01 §6.2（分享三问、缺依据可先放下、新鲜度）、01 "更正与遗忘必须影响未来行为"（删除立即阻止后续取用并处理排队动作；已发外部消息单独说明可处理范围）、01 任务状态与送达分别判断；02 T08/S08（失去依据的相关动作会停止；删除后不能从派生材料重新带回）、S11；04 "记忆写入与遗忘"/"行动与回执"（分别记录是否发起、实际结果、投递情况；反例：未知结果被自动重试）。设计 blob 与锁定记录一致（check-all 设计锁定门禁通过）。
- 本会话未修改候选分支、锁定设计、management/status；未合并、未部署、未真实外发；不扩大到跨渠道去重、全局拒收或表达撤回（对应 RED 保持）。

## 结论

**限定独立通过（仅对固定 SHA `aed4a98`，仅 G3 范围）。** 原 V08 退回的 5 项缺陷均已修复并有独立复验证据；本次另构造 11 项实施者未覆盖的负例/边界，全部不出现"依据失效仍发送""有效分享被误退役""退役消耗额度"。发现 3 项非阻断观察项（均不构成 G3 退回理由，建议主控登记）和 1 项回退注意事项。真实 Host/QQ/模型未验证（L0）。**不放行 T07/T10/T08，不建议据此合并。**

## 环境与范围

| 项 | 实际 |
|---|---|
| 环境 | 本地 Windows，Node v22.23.4（CI 为 Node 24）；L0：真实保守守门身份记忆、真实 SQLite、生产 QQ owner bridge 与 OneBot outbound 串行队列；仅宿主 RPC/渠道为确定性替身 |
| 被测 commit/tree | `aed4a98cdf120297fbed75d469f1ce2044f65fb9`（独立 worktree，`git status` 除本验收新增文件外无改动） |
| 对照 SHA | 基线 C08 `cc63507…`（原 RED 复现）；实施者专项 `test/g3-reflection-basis.test.mjs`（10 例）与原 repro 直接复跑 |
| 不适用 | 真实渠道/模型/Host（未授权、无环境）；跨渠道账本、全局拒收、T12 身份策略不属本轮 |

## 证据总表

| 编号 | 命令 / 样本 | 预期 / 观察 | 结果 |
|---|---|---|---|
| E1 | 基线 C08：`node --test test/repro/g3-queued-forgotten-basis.repro.mjs` | RED 1 失败（删除后仍发出）/ 对照 1 通过 | 原 RED 复现 ✓ |
| E2 | 候选：同命令 | 2/2 通过（RED→GREEN，对照保持） | PASS |
| E3 | 候选：`g3-reflection-basis` + 原 repro + `qq-durable-store`/`qq-owner-bridge`/`qq-outbox-boundary`/`qq-owner-transport-reload` | 37/37 | PASS |
| E4 | 候选：`TZ=Asia/Shanghai node scripts/check-all.mjs` | 语法 200 文件、发行补丁覆盖、隐私扫描、设计锁定通过；70 测试文件 446/446 | PASS |
| E5 | 候选：S11 测试 `TZ=UTC` vs `TZ=Asia/Shanghai`（2026-12-31 01:16Z，两时区日期不同） | UTC 12/13（`s07-s11-s14…:372` expected `quiet-hours` actual `undefined`）/ 上海 13/13 | 时区区分成立 |
| E6 | 常规 CI [常规 CI 运行](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52873706808)（PR 事件，候选 HEAD，Windows 默认 UTC） | failure：445/446，唯一失败为既有 S11 跨午夜夹具 | 不当作全绿 |
| E7 | 证据工作流 [证据工作流运行](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52873894796) | workflow 显式 `ref: aed4a98…`、`TZ: Asia/Shanghai`、Node 24，并断言 HEAD 与时区；check-all、原 G3 repro、固定发行包 apply+compare、AST 提取、AST 依赖图审计全部 success | 指定时区证据成立（仅对 `aed4a98`） |
| E8 | 本验收 11 项独立探针 `test/acceptance/vh08-g3-independent-probes.test.mjs`（含 `G3_BASELINE_DIR` 指向 C08 检出） | 11/11；与 E2/E3 合跑 23/23 | PASS（含观察项记录） |
| E9 | 本地发行包重放 / AST 审计 | 未执行：本机无固定上游档案，`npm install scripts/ast-audit` 失败（enoent） | 证据不足，依赖 E7 |

本地日志见 `docs/testing/evidence/r4-vh08-g3/`（已脱敏路径）：`base-c08-original-repro.log`、`cand-original-repro.log`、`check-all-shanghai.log`、`s11-tz-utc.log`、`s11-tz-shanghai.log`、`probes-final.log`。

## 重点逐项核对

| # | 重点 | 核对结论 | 依据 |
|---|---|---|---|
| 1 | 稳定依据绑定原始记忆行而非展示文字 | **成立。** `captureBasis` 只取 `row.id + sha256(sourceKey, createdAt, 排序去重后的 evidenceKeys)`，不含 text；队列 id 由 basis 派生；展示文字在 `notifyLifeReflection` 仍截断 240，但不参与身份。`readReflectionShareBasis` 按行 id 精确取回原行并要求 `source==='life-reflection'`、未被取代、非自我记录 | 实施例 1；探针 01（basis 列不含文字；仅篡改指纹、文字完好也退役） |
| 2 | 长文本截断、同文不同来源、删除及来源改变 | 长文本（>240）重启后仍发送；同文异源两行各自独立排队、删除原行不借另一身份发出；同文主人手工记忆不能顶替；证据集合仅顺序变化仍有效，证据集合被改写则判失效退役 | 实施例 1/3；探针 02/03/11 |
| 3 | 暂时读取失败保留有效待发内容 | 文件缺失、JSON 损坏、记忆接口未装配 → `basis-unavailable`，行保持 pending（指数退避），不写 seen、不占额度，恢复后同一项发出 | 实施例 2/8；探针 04/06 |
| 4 | 确定失效退役不消耗发送额度 | 退役走 `completeOutbox(outcome='basis-invalid')`，`outbox.lastSentAt`/`dayCount` 不变；每次退役的 claim 仍触发既有 60s `retry-wait`（V08 原观察项，非额度） | 实施例 3/4/7；探针 01/02/03/05 |
| 5 | SQLite outbox v1→v2 迁移、重启与回退兼容 | 用 **C08 真实模块** 生成 v1 库再由候选打开：`user_version` 1→2，`basis`/`outcome` 列增量添加，旧行与旧 seen 保留（outcome=`legacy`），新旧行均可领取；回退：C08 模块可打开 v2 库并读写，但 **不执行 G3 校验**，且把 `user_version` 盖回 1；再次升级幂等、bound basis 不丢失 | 探针 10；实施例 5 |
| 6 | pending / seen / lastSentAt 等状态一致性 | 发送成功：`sent`（或 `sent-basis-invalidated` / `sent-basis-unavailable`）+ 额度 +1；退役：`basis-invalid`，额度不变；暂不可用：pending，seen 不变；未知：`failed` 且正文清空，不自动重试。旧无依据反思行退役为 `basis-invalid` | 探针 01/04/05；实施例 4/9/10 |
| 7 | RPC 提交前后删除、撤权、读取失败 | 串行等待中删除 → `canCommit` 复核拦截，未提交 RPC，退役不占额度；等待中读取失败 → 未提交，保持 pending；`onDispatch` 置位后才视为已提交：确认送达则照实结算并记 `sent-basis-invalidated`，结果未知则隔离不重发；串行等待中宿主停止（非依据原因）未提交 RPC | 实施例 7/8/9/10；探针 07/08 |
| 8 | 部分送达、迟到结果、未知状态及重复发送 | 单条文本一次 `send_msg`，无分段部分送达；未知结果不自动重试（符合 04 反例约束）；RPC 已提交后进程崩溃、租约到期重启会按既有 crash-lease 恢复并 **再次提交同一内容**（见观察项 B） | 实施例 10；探针 09 |
| 9 | OneBot 实际发送入口的权限与复核边界 | `qqSendOwnerPrivate` 仅经 Symbol 键 owner 通道绑定到 `lifeOwnerQQ` 私聊；`checkBasis` 为每次调用透传的窄函数，OneBot 不接触记忆存储；抛错或返回非 `valid` 均视为不可用并不提交（fail-closed）；无 `checkBasis` 的普通分享路径不变；账号/代次/停止复核保持 | 探针 07；源码 `index.js` 811–846 |
| 10 | 正常主动分享与小满自主性不误伤 | 普通分享连续发出；有效长反思重启后发出；不可绑定身份的行（手工记忆、无证据）只是不作为"反思分享"排队，不影响普通分享；队首暂不可用项仅使后续普通分享延迟一个 retry-wait，不丢失 | 探针 06/11；实施例 1 |

## 独立新反例（实施者未覆盖）

| 探针 | 场景 | 观察 | 判定 |
|---|---|---|---|
| 01 | basis 列内容与仅篡改指纹 | basis=[原行 id, 64 位指纹]，不含文字；篡改指纹后文字完好、原行仍在 → 退役 `basis-invalid`，额度不变 | ✓ |
| 02 | 删除反思后主人手工添加同文记忆 | 退役，不发送，额度不变 | ✓ |
| 03 | 证据顺序变化 / 证据集合被改写 | 顺序变化仍发出；集合改写 → 退役 | ✓ |
| 04 | `getLongTermMemory` 返回 null（未装配） | `basis-unavailable`，pending 保留，seen 不变；装回后发出 | ✓ |
| 05 | 畸形 basis：非 JSON / 指纹长度错 / 三元数组 / 指向手工行 | 后三者退役 `basis-invalid`；**非 JSON 被归为 `unavailable` 长期 pending**（观察项 A）；均不发送、不占额度 | ✓（含观察） |
| 06 | 队首暂不可用 + 后续普通分享 | 立即再 flush 为 `retry-wait`；恢复后两条均发出、各一次 | ✓ |
| 07 | OneBot 入口 checkBasis 抛错 / 返回未知字符串 / 返回 invalid | 三种均未提交 RPC；前两者 pending，后者退役；随后无回调普通分享经真实 pipeline 发出 | ✓ |
| 08 | 串行等待中 `bridge.stopping=true`（撤权/停止，非依据原因） | 未提交 RPC，但被记为 `outcome-unknown` 并隔离（`failed`，正文清空）（观察项 C） | ✓（既有行为） |
| 09 | RPC 在途 → 租约到期 → 重启（新进程、新队列） | 行恢复 pending 并再次提交同一内容；旧桥迟到回执触及已关闭存储而拒绝，额度/seen 已由重试结算（观察项 B） | ✓（既有行为） |
| 10 | 真实 v1 库迁移 / 回退 / 再升级 | 见重点 5 | ✓ |
| 11 | 正常分享与自主性 | 长反思重启后发出；普通分享发出；手工记忆与无证据行不排队 | ✓ |

## 观察项与残留（非阻断，建议主控登记）

- **A. 语法损坏的 basis 被当作"暂时不可用"。** `checkBasis` 中 `JSON.parse` 抛错落入 `unavailable`，而格式错误是确定状态，该行会以指数退避长期 pending，且每次重试占用一次 claim（触发 60s retry-wait）。不泄露、不占额度，但与"legacy 无依据行退役"的处理不一致。建议后续小修：解析失败归 `invalid`。
- **B. 提交后崩溃的重复发送（既有 crash-lease，实施者已声明未改造）。** 04 §92 的"未知结果不自动重试"在进程存活时成立；RPC 已提交后崩溃、租约到期重启，会按既有策略恢复并再次提交同一内容。需要 OneBot 幂等键或更长租约才能根治，超出 G3 范围。
- **C. 非依据原因的取消仍记为未知。** `onDispatch` 已能证明未提交，但仅用于依据复核；账号切换/停止导致的未提交仍写 `outcome-unknown` 并清空正文隔离（有效分享丢失）。既有行为，建议后续与 B 一并处理。
- **D. 回退注意。** 回退到 C08 代码后 v2 库仍可读写，但旧代码不执行依据复核，会把新代码因依据失效/不可用而保留的待发反思直接发出，并把 `user_version` 盖回 1（再升级幂等）。回退期间应先清空或核对 `reason='life-reflection'` 的待发行。
- 保留的既有行为：退役/退避的 claim 触发 60s `retry-wait`（V08 原观察项）；`OUTBOX_MAX_PENDING=20` 的最旧 pending 淘汰在大量退避项积压时可能淘汰暂不可用的反思项（本轮未构造到 20 条，证据不足）。

## 与常规 CI S11 失败的区分

常规 CI 在候选 HEAD 上以 Windows 默认 UTC 运行，S11 跨午夜夹具依赖本地日历，445/446 的唯一失败与 G3 无关（E5 本地 UTC 复现、上海时区通过）。证据工作流 checkout 同一固定 SHA、显式 Asia/Shanghai 并断言，446/446 及发行重放/AST 通过（E7）。结论仅对 `aed4a98` 成立；HEAD 变化需重新核对。S11 夹具修复属 #47，不在本候选内。

## 未验证 / 边界

- 真实 Host、真实 QQ、真实模型、实际 token 消耗：未执行。
- 本地未做发行包重放与 AST 审计（E9），依赖固定 SHA 的 CI 证据运行；两个 final-sync 的逐字节重放未在本地复做。
- 跨渠道去重、全局拒收、表达撤回、T12 身份策略、跨渠道账本所有权：按任务卡不扩大，对应 RED 保持。
