# T07 联合回放夹具与 L0/L1 运行器（2026-12-30）

## 0. 结论与边界

- 本文记录 **T07 测试准备（P1）** 的落地结果：把 `docs/PREP_T07_T14_20261230.md` 中已通过审查的 L0/L1 联合回放方案，落成可运行的隔离夹具、运行器与离线门禁测试。**不开展 T07 正式放行，不修改运行时核心代码、权限、状态机或架构边界，不合并 main/集成分支，不部署，不修改锁定设计文档。**
- 分支：`codex/t07-replay-fixtures-20261230`；基线：`c35dc88fb32d55c561ee4af9accfb380b756acf9`；实现提交：`552cb4dddee7b83a93b70a9f75592428c0383393`（夹具/代码/文档同提交；最终 HEAD 为该实现提交之上的文档回填提交，见 git log）。
- **T07 仍未放行**。所有新增夹具证据等级均为 **L1（隔离模拟；S05 内含一段 L0 存储子项）**，每份产物显式标记 `simulationOnly: true` / `origin: "isolated-simulation"`，不访问真实 QQ / B 站 / 模型 / 生产 profile，不写正式数据目录。
- 本机环境：Windows、Node v22.23.4。以下实测数字均为离线/受控范围，不代表真实 Host / 真实 QQ / 真实 B 站 / 真实模型 / 真实 Windows 文件副作用的通过。

## 1. 新增与更新文件

| 文件 | 说明 |
|---|---|
| `scripts/t07-joint-replay.mjs` | L0/L1 联合回放运行器（CLI + 可导入 `runReplay`）：读取夹具、在系统临时目录用 overlay 真实模块驱动 S01–S06 受控脚本、输出与落盘证据；含 `--scenario`、`--out`、`--fixtures`、`--json`、`--cleanup`；拒绝仓库/用户目录/非空目录作为输出 |
| `docs/fixtures/t07/README.md` | 夹具目录说明、隔离规则、场景一览、运行方式、已知阻塞 |
| `docs/fixtures/t07/scenarios/*.json`（6 个） | `s01-three-things`、`s02-followup-reorder`、`s03-title-then-valid`、`s04-next-day-change`、`s05-two-admins-two-groups`、`s06-cancel-unknown` |
| `docs/fixtures/t07/observations/*.simulation.json`（9 个） | 标题-only、ASR-only、有效风声（×2）、有效雨声、雨声不匹配、含配乐、整晚无匹配 A/B，全部 `simulationOnly:true` |
| `docs/fixtures/t07/materials/s01-materials.manifest.json` | 5 个确定性模拟素材描述（名称、`durationSeconds`、字节数、sha256、seed），运行时在临时目录生成并核对哈希，不入库二进制 |
| `docs/fixtures/t07/expected/s01–s06-expected.json` | 逐场景期望值（运行器断言来源；被篡改时场景失败，构成门禁负向对照） |
| `docs/fixtures/t07/evidence/.gitkeep` | 运行产物只写临时目录，不入库 |
| `test/t07-replay-fixtures.test.mjs` | 4 项离线门禁测试：全场景通过且产物/隔离合规；篡改期望的负向对照（S02 与 S06 各一）；输出/夹具守卫；CLI `--json --cleanup` 冒烟 |
| `docs/T07_REPLAY_FIXTURES_20261230.md` | 本文 |
| `docs/PREP_T07_T14_20261230.md`、`docs/PROJECT_PROGRESS.md`、`docs/ARCHITECTURE_MIGRATION_LEDGER.md` | 追加落地说明与证书记录（不改写既有结论） |

未改动：`overlay/`、`shared/`、`patches/`、`docs/xiaoman/` 锁定设计、既有测试与脚本、CI 配置。`scripts/ast-audit/node_modules` 仅为本地验证安装的依赖（已被 `.gitignore` 忽略，不入库）。

## 2. 已实现夹具与场景（输入 / 结果 / 期望与禁止 / 证据等级 / 缺口）

运行器每个场景输出：输入夹具与期望文件路径、运行结果摘要、禁止结果声明数与实际检查数、证据等级、未覆盖/需真实环境项、失败断言（如有）；并把 `events.jsonl`、`hashes.json`、`assertions.json`、`scenario-result.json` 写入 `<out>/<scenario>/`，把含基线与未验证项的 `run-manifest.json` 写入 `<out>/`。

| 场景 | 输入夹具 | 实际串联的现有模块（只读调用） | 运行结果（断言要点） | 期望/禁止结果 | 证据等级 | 未覆盖 / 需真实环境 |
|---|---|---|---|---|---|---|
| **S01** 同一句话三件事 | 主人同一句原话；`manualDecomposition` 人工拆成约定参数 + `/task 现在做素材时长清单`；5 个模拟素材 | `createLifeAgreementKernel(mode:'isolated-simulation')`、`createOwnerAgreementApplication`、`AsyncTaskRunner` | 约定 accept `ok`、revision=1、quietUntil=次日 00:00（宿主本地日历），重开 kernel 与 `status` 一致；任务 T1 接单、prompt 一致、仅 1 次回执、终态 completed；约定文件仅模拟文件名、无 `owner-agreements.json`、行字段无任务字段；任务状态文件无约定字段；素材 5/5 哈希匹配 | 禁止：约定与任务混写/互相覆盖、quietUntil 丢失、任务未接单或重复、写生产约定文件 | L1 | 真实模型自动拆意图（L4）；真实任务 Agent 读取素材产出真实清单与哈希关系（L2/L3）；真实 Host inbox/claimed、QQ 收发、静默拦截发送链（L2/L4） |
| **S02** 忙时改口 | `/task 按素材时长做一份清单发我`、忙时闲聊记录（仅事件标注）、follow-up“短的放前面”、同一素材清单 | `AsyncTaskRunner.handleCommand/followup` + 脚本化 Agent 桩（按 `durationSeconds` 计算模拟顺序） | 同一 task T1；`followup` ok 且只到 T1；Agent 收到 `["短的放前面"]`、模式切到 `short-first`；最终 `order.final` = d,b,e,a,c，结果含新顺序且不含旧顺序；任务数/回执数保持 1、state `nextSeq=2` | 禁止：新任务/重复回执、follow-up 进错任务、旧顺序覆盖新目标、补充要求变独立任务 | L1 | 真实 Host 主聊天模型选择工具与无关闲聊不误触发（L2/L4）；真实 Agent 改真实文件顺序并核验输出哈希（L3）；聊天不被阻塞的端到端时延（L4） |
| **S03** 有机会但不打扰 | 两阶段（两个独立临时目录）：标题-only、ASR-only、有效模拟视听（重复两次）、雨声不匹配、含配乐；整晚无匹配 A/B | `createPassiveAgreementEvidence`、`createPassiveAgreementRetention`、`createLifeAgreementKernel`（模拟 + live 只读对照） | 标题/ASR → `observation-evidence-incomplete`；有效模拟视听 → 保留候选，`simulationOnly:true`、`origin:'isolated-simulation'`、`quiet:true`、候选字段仅 `audioEvidenceId/observationId/origin/retainedAt/simulationOnly/visualEvidenceId`，重复提交 `duplicate:true` 且候选仍 1；雨声/含配乐/整晚 A、B → `observation-no-match`，整晚无匹配候选数 0；live 模式 kernel 读同目录 `agreement:null` 且不创建生产文件；传输调用与 send receipt 均为 0 | 禁止：标题/ASR 当原声、无匹配编造经历、静默期授予发送权或出现 outbox/send receipt、模拟进 live store | L1 | `createPassiveAgreementRetention` 未在生产 `index.js` 接线（阻塞）；真实 B 站浏览/声学 provider、真实帧/音频资产与自主生活链（L4）；quietUntil 对真实外发的拦截（L2/L4） |
| **S04** 跨重启/已分享去重/发前改口 | 第 1 天主会话 accept（21:30）；第 2 天 09:00 重开 kernel 并 `status`；候选 wind、wind2、改口雨声 | kernel/application、T05 证据与保留用例、`openQqDurableStore`（隔离 SQLite 目录）真实 outbox 幂等；“分享发送”为 L1 模拟闸门：先真实证据校验，再 `enqueueOutbox → claimNextOutbox → 模拟传输 → completeOutbox` | 修订序列 [1,2]；第 2 天 `quiet:false`；候选 wind 跨重启仍在；首次分享 `sent:true`；同候选重复分享 `duplicate:true` 且发送数不变；wind2 入队为 pending；改口雨声后旧 revision 证据 `agreement-not-current`、rev2 候选 0、待发项发送前闸门 `agreement-not-current` 且 `outboxAttempts=0`、`sending=0`、发送数仍 1；保留雨声候选后 rev2 候选 1（obs-valid-rain）；最终行键 10 个（无永久偏好字段）、lifeDir 仅 `owner-agreements.simulation.json`、无生产文件 | 禁止：重复分享、旧候选复活、临时条件写成永久偏好、模拟进生产约定/记忆文件 | L1（outbox 幂等为 L0 存储合同） | 真实主会话跨天接话与“已分享就续聊”话术（L4）；生产分享链接入该去重/闸门（当前无生产接线，L2/L4）；真实 QQ 收发与模型是否分享（L4） |
| **S05** 两管理员/普通成员/两群/未知身份 | 管理员 A/B、普通成员、未知身份、群 A/B；两任务命令；存储子项 25+3+1 轮 | `AsyncTaskRunner`（adminUsers 两管理员、`handleCommand`/`followup`/状态/取消）、`openQqDurableStore`（隔离 SQLite） | A→T1、B→T2 各自 chat/owner 归属，回执只到 `private:100001` 与 `private:100002`；B 对 T1 follow-up = `task-not-running`，B 不带 id = 自己的 T2，A = 自己的 T1；B 查 A 任务 = `not-found`；成员/同号伪造 chat/伪造 userId/群 A/群 B（带或不带 task id）/未知/畸形 chat/空用户 follow-up 全 `unauthorized`；成员启动/状态/取消、群 A/B 启动、未知/伪造/畸形启动全 `仅管理员本人私聊可用`；探针后任务数仍 2、回执仍 2；存储层：群 A 写 25 轮后只保留最近 20（首条为第 6 轮，第 1 轮不可见），群 B 保留 3，跨群/群↔主人互不渗透，主人日志 1 | 禁止：只认唯一主人、引用/伪造获权、跨管理员/跨群泄露、窗口外线索可见、群聊执行高权限任务 | L1（含 L0 存储子项） | 两管理员+成员+两群的 Windows Host 级提示词装配与真实工具守卫（L2，需已安装 DSH 模块）；真实 Host prompt 中第 21 轮线索不可见（L2）；真实高权限电脑任务（E01–E08，L3/L4）；真实 QQ 收发与账号代际（L4） |
| **S06** 停止与未知结果 | 四组：排队/准备取消、写入首个模拟文件后取消、完成但通知异常（含成功对照）、持久化 running 重启 | `AsyncTaskRunner` + 脚本化 Agent/传输桩 + 临时文件；重启即新 runner 实例读同一状态文件 | A：T1（prepare 期取消）、T2（排队取消）均 `cancelled` + `not-started`，Agent 启动 0 次，通知含“任务内容尚未开始执行”且无部分生效/重派字样；B：`cancelled` + `unknown`，文件 A 变、文件 B 不变，dispatches=1，通知含“可能部分生效/先核对实际结果/不能视为已回滚”，`notifyPending` 与重启均 0 次额外发送 0 重派；C：`completed`、无 effectStatus、`deliveryState:'outcome-unknown'`、`delivery:'failed'`、`notified:true`，总发送 2、`notifyPending` 与重启均不重发，对照为 `sent-confirmed`；D：恢复后 `failed` + `unknown`、dispatches=0、发送 1 次（含“实际操作结果待核对”）、不再额外发送、部分文件哈希不变、持久化状态一致 | 禁止：unknown 写成成功/已回滚/未执行、盲目重派、通知失败导致重做、重启后再 dispatch | L1 | D04/D07：上游 aborted pipeline 丢失 typed partial result 的真实根因（R3 记录 FAIL，未解决）；真实隔离 Windows DSH Host 的真实清单/写入/取消/重启（L3，CDE D04/D07 仍 FAIL）；E01–E08（BLOCKED）；真实 QQ 回执缺失/重连/通知失败（L4） |

复用的既有离线覆盖（同时登记在各场景 `existingCoverage` 并在测试中断言文件存在）：`test/life-agreement-kernel.test.mjs`、`test/t04-life-qq-assembly.test.mjs`、`test/qq-agreement-owner-turn.test.mjs`、`test/t05-passive-evidence-replay.test.mjs`、`test/t07-joint-simulation.test.mjs`、`test/async-task-runner-followup.test.mjs`、`test/qq-task-followup-boundaries.test.mjs`、`test/identity-boundary.test.mjs`、`test/async-task-admin.test.mjs`、`test/acceptance-ab-runtime-context.test.mjs`、`test/qq-durable-store.test.mjs`、`test/qq-task-interrupted-effects.test.mjs`、`test/qq-delivery-state.test.mjs`、`test/fg-task-notification-acceptance.test.mjs`、`test/acceptance-ab-task-lifecycle.test.mjs`、`scripts/verify-task-guard-host.mjs`、`scripts/verify-qq-tool-guard-host.mjs`。

## 3. 如何运行

```bash
# 全部场景（默认 mkdtemp 到系统临时目录；打印逐场景输入/结果/禁止项/证据等级/未覆盖项）
node scripts/t07-joint-replay.mjs

# 指定场景 + 指定空临时目录 + 结束后清理
node scripts/t07-joint-replay.mjs --scenario s01,s06 --out "$(mktemp -d)" --cleanup

# 机读输出
node scripts/t07-joint-replay.mjs --json --cleanup

# 新增门禁测试（已纳入 node scripts/check-all.mjs 的 4/4 离线测试）
node --test test/t07-replay-fixtures.test.mjs

# 全量离线门禁 + 离线发行/AST 校验
node scripts/check-all.mjs
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives D:/WB/Temp/2026-12-30-00-11-52/local-archives
```

运行器退出码：0 仅表示“本次 L1 模拟回放与夹具断言全部通过”；任一断言失败或场景异常为 1；参数/夹具/输出目录违规为 2。`--json` 时 stdout 为纯 JSON（含 `run-manifest.json` 同构内容）。

## 4. 覆盖与缺口、阻塞

**本次覆盖（L1 离线可复现）**：S01 约定/任务双归档与静默条件持久化；S02 同任务 follow-up 且最新要求覆盖旧顺序（脚本桩）；S03 标题/ASR 拒绝、有效模拟视听留候选且无发送权、重复去重、不匹配与整晚无匹配零候选、live 隔离；S04 跨重启候选、outbox 幂等去重、发送前改口使旧证据/旧候选失效且待发项不被领用；S05 两管理员与成员/群/未知身份的任务权限与归属、群 20 轮存储裁剪与跨群/私聊隔离；S06 派发前取消、部分写入后取消、完成但通知未知、重启 running 恢复四类结果分离与不盲重试。

**仍为阻塞或未验证（不得写成通过）**：

1. **T05 生产接线与真实声学来源**：原始独立分支基线记录时 `createPassiveAgreementRetention`/`createPassiveAgreementEvidence` 未接线；后续组合候选 `codex/t07-joint-replay-20261230` 已纳入受信观察端口/ledger/runtime（S03 增加 `trustedPort`、S04 增加 `revoke`），但仍无真实 `verified-acoustic` 验证器与 B 站 live 观察来源，live 路径 fail-closed，S03/S04 仍为隔离模拟。详见 `docs/T07_JOINT_REPLAY_20261230.md`。
2. **S06 D04/D07（阻塞）**：`docs/R3_WINDOWS_STAGING_ACCEPTANCE.md` 记录 D04、D07 因上游 aborted pipeline 丢失部分写入结果而 FAIL；E01–E08 因 CUA helper `NATIVE_IO` BLOCKED。本轮未绕过、未修复，只在隔离 runner 中验证不盲重试语义。
3. **S05 群窗口与真实电脑任务**：20 轮只在存储层验证；真实 Host prompt 装配中第 21 轮线索不可见需 L2，真实高权限电脑任务需 L3/L4。
4. **S01/S02/S04 模型与文件证据**：真实模型意图拆分/工具选择/跨天接话、真实 Agent 文件改序与真实 QQ 外发均需 L2–L4；脚本桩结果不构成真实模型证据。
5. **真实环境整体未执行**：真实 Host inbox/claimed、真实 QQ 收发与账号切换、真实 B 站浏览/声学、真实 Windows 副作用与恢复、真实费用观测均未执行；实机复验按所有者安排暂缓。

## 5. 本机实测（Windows Node v22.23.4，离线）

- `node scripts/t07-joint-replay.mjs`：6/6 场景 PASS，断言合计 **358 项全通过**（S01 44、S02 32、S03 88、S04 75、S05 51、S06 68；其中含 forbid 检查 33 项全未触发；expect 325 项）；每场景产物均带 `simulationOnly:true`、`layer:L1`；临时目录内不存在 `owner-agreements.json`。
- `node scripts/check-all.mjs`：4/4 门禁通过；语法检查 174 个仓库源码文件（本地装有 `scripts/ast-audit` 的 acorn 依赖时会把被忽略的 node_modules 一并计入，为 177 个）；发行补丁覆盖与隐私扫描通过；设计基线指纹校验通过；**58 个测试文件 368/368 PASS**（基线 57 文件 364/364，新增 1 文件 4 项）。
- `node --test test/t07-replay-fixtures.test.mjs`：4/4 PASS（含 S02/S06 期望被篡改时的负向对照均正确失败、仓库/用户目录/非空输出目录被拒绝、CLI `--json --cleanup` 通过且清理临时目录）。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives D:/WB/Temp/2026-12-30-00-11-52/local-archives`：通过；`dsh-dafeiyu-life@2.8.7` 54 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；AST 440 节点 / 1107 边 / 0 未解析 / 4 动态 / 2 SCC；`ast-regressions {"forbidden":[],"expandedCycles":[]}`；分类 132/308/0。因未改动 overlay/shared/patches，发行与结构数字与基线一致。

## 6. 明确声明

- 以上全部为 **L1 隔离模拟** 与离线门禁证据；**不是真实联合验收，T07 保持准备中/未放行**，不据此改变 T01–T06、T08–T14 任何任务状态。
- 未合并 main 或集成分支，未部署，未推送除本分支外的任何远端引用，未修改锁定设计文档。
- 下一步（需另行授权）：补 T05 生产观察端口接线与 S02/S04 真实链路后，再按所有者安排进入 L2/L3 受控宿主与隔离 Windows 实证，最后才是 L4 真实环境联合演示。

## 7. 后续：组合候选与真实 Host 复核（2026-12-30）

- 独立测试分支 `codex/t07-joint-replay-20261230` 已把 T03/T04-T05/T06/T13-infra 候选与本文夹具组合，在隔离 worktree 重跑并结合真实 DSH 0.3.0-rc.5 宿主/Windows 探针复核；L1 现为 S01–S06 6/6、407 断言（S03 新增组合候选 `trustedPort` 子阶段，S04 增加 `revoke`；manifest 记录 `testedCandidates`）。
- 本节保留原始夹具文档的基线记录；组合后的完整证据等级、被测 SHA、探针结果与未解决项见 `docs/T07_JOINT_REPLAY_20261230.md`。T07 仍未放行。
