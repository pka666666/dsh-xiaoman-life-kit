# R4-VH08-B 独立验收报告：T12-B B站账号与运行代次隔离（PR #44，固定候选 178989c0）

> 任务卡：R4-VH08-B（独立验收 R4-H08-B / PR #44；验收者与实施者分离）
> 被测分支：`codex/r4-h08-b-account-generation-20261230`，固定候选 HEAD `178989c0fe482fc8de782eadb0f188375a25a5ad`（`git ls-remote` 与本地 checkout 核对一致）
> 固定父基线（V08 退回锚点）：`cc63507703268756d1e9bd59f92fba08698e53ba`
> 依据：main 管理 v2（`6b0334f1da00e45d6a168dfe432693d242286093`）、management/status 最新看板 R4 批次、锁定 01/02/04 册、安全规范、V08 独立报告（`fe3472f7…`）§5 的三项退回缺口
> 验收环境：Windows，本机 Node `v22.23.4`（候选 CI 用 Node 24；与 V08 同一差异，本机全量 463/463 通过，差异未构成问题）
> 证据等级：**L0 离线**（真实 overlay 字节 + 上游 npm 包 `dsh-dafeiyu-life@2.8.7` 字节 + VM 显式契约桩 + mkdtemp 临时目录）。**未执行真实 B站 / 真实模型 / 真实宿主 / MCP wire / 动态 Python（L1–L4 均未做）**；未合流、未部署、未修改候选/锁定设计/`management/status`，不放行 T12 整体。

---

## 0. 结论摘要

| 检查项（任务卡 7 项重点） | 独立结论 | 关键证据 |
|---|---|---|
| 1. message-burst 逐次发送路径 | **通过** | 上游真实 `deliverMessageBurst`（2.8.7 字节核对）逐气泡 `beforeSend→send`；候选 `beforeSend` 入口与 `probeOwnerIncoming` await 后各复核一次，`send` 闭包与 `call()` 的 `beforeRequest` 在 wire 前再复核（S2/S3/S6/S7，35/35） |
| 2. 写操作、事务、动态 Python、工具调用 | **通过** | `runOwnerDmAction.current()` 双因子（`isCurrent()===true` + `!blocked` + `trustedLifeAccountTag()`），like/collect/follow/unfollow/dm/comment 全部经 `scopedCall`→`call()` 的 `beforeDispatch/beforeRequest` 请求边界；评论草稿模型返回后复核；动态发布 Python 启动前 `isCurrent` 拦截；`lifeDmWithReceipt` 事务前后双查（W1–W12，15/15） |
| 3. 异步等待期间切号/代次变化 | **通过** | 模型调用、读主会话、视觉观察、`getContext`、写派发、意愿决定、投递前探测等**每个 await 之后**均有 `turnCurrent()` 复核点（源码逐一核对 + S2/S4/S6/S9b 动态验证）；epoch-only（同 tag 重登）与 tag-only 均被拦 |
| 4. 多气泡部分发出后的状态 | **通过** | 首条确认后切号：第 2 条不发出；`burst.status='partial'`、`confirmed=1`、条目记 partial、回合停止不续聊；无盲重试（S6/S7） |
| 5. 原账号未决回执、迟到结果与取消 | **通过（按设计边界）** | 写结果 `unknown` 时 `writeOutcome='unknown'`、回复文案如实「结果尚未确认，请勿重复执行」、不盲重试（S8）；已在新账号前确认的结果保持 `confirmed` 不被改写为未执行（S4c/S5）；切号即取消：后续气泡/续聊/投影全部停止（S2/S6/S11） |
| 6. 不跨账号执行、不盲目重试、不虚报成功 | **通过** | 同矩阵跑基线 cc63507 复现 RED（新账号/新代次下发信与 like 照常执行、双气泡跨账号发出），候选全部消除（evidence-baseline-matrix.txt） |
| 7. 正常授权路径不得被误拦 | **通过** | 同账号同代次：文字回复、like 写操作、沉默续聊均正常成功（S1/S1b/S9c）；手动授权路径 `callOwnerManual`/`executeMainSessionOwnerWrite` 未改动（W13）；`runOwnerDmAction` 无 isCurrent 时拒绝准入而非放行，杜绝旁路调用方（W1/W14） |

**V08 三项退回缺口的独立复核：全部关闭。**
- ① `executeWrite` 写操作代次 guard：思考期切号（tag-only/epoch-only/both）→ like 派发 0 次（S4/S4b）；派发已准入后的切号按设计允许原绑定结算且不虚报（S4c）。
- ② `considerSilence` epoch 复核：纯代次变化被拦，含 probe await 期间切换（S9/S9b）；正常沉默续聊不受影响（S9c）。
- ③ `probeOwnerIncoming` await 期间切换的多气泡 TOCTOU：首条按原绑定发出、第 2 条拦截，`partial` 如实记账（S6/S7）。

**总判定：T12-B 限定范围独立验收通过（L0 离线级）。** 不构成 T12 整体放行；真实账号/模型/宿主/渠道证据缺口按看板原样保留。

### 旁路搜索结果（任务卡特别要求）

- `runOwnerDmAction` 全局仅 2 处出现（定义 + agent `executeWrite`），不存在绕开 `current()` 的调用方（W14）。
- owner-DM `send` 适配器为 agent 唯一发信出口，内部要求 `isCurrent()===true` 并透传 `lifeDmWithReceipt`；后者在事务执行前与 `bili_send_message` wire 前双重拒绝（W7–W10）。
- 回执/经历投影 `onConfirmedReply`/`onPrivateExperience`/`onTodoSuggested` 均带 `isCurrent` 收口，切号后不再投影旧对话（W15、S11）。
- 批次入口 `processMessages` 绑定一次性捕获 tag+epoch，组间切号即停止，未处理旧组不被重绑到新账号（S10）。
- 普通陌生人/好友私信回复路径与 QQ outbox 未在本次范围改动，其守卫维持原状（V08 范围界定，本次未发现候选对其产生回归）。

---

## 1. 签收与范围核对

| 核对项 | 结果 |
|---|---|
| 固定候选 SHA | 本地 `HEAD=178989c0…` = 远端分支 HEAD = PR head sha（GitHub API 核对）✓ |
| 基线对照 | cc63507 的 `owner-dm-agent.mjs` 经 `git show` 导出独立运行同矩阵，RED 行为全部复现 ✓ |
| 修改范围 | `git diff --stat cc63507..178989c0`：8 文件（3 产品文件 + final-sync 补丁 + 2 测试 + 1 夹具行 + 1 文档），与声称一致；未触碰 `management/status`、锁定设计、OneBot overlay ✓ |
| 门禁 | 设计锁 `verify-design-lock` 通过；`privacy-scan` 通过；`verify-patch-apply --local-archives` exit 0（Life 2.8.7 / OneBot 0.12.1 重放一致）✓ |
| 上游字节 | `npm pack dsh-dafeiyu-life@2.8.7` 拉取真实包，`lib/message-burst.mjs` 逐气泡语义与 `call()` 守卫逐行核对 ✓ |

## 2. 独立反例矩阵（验收者自写驱动，非实施者测试）

驱动 `vh08b-driver.mjs`：自写 VM 装载器加载**真实 `owner-dm-agent.mjs` 字节**，自写符合上游语义的 `deliverMessageBurst`，账号状态完全受控，切换点可精确落在模型思考/写派发/探测 await/send 准入各边界。判定 `vh08b-check.mjs` 与候选/基线文件解耦。

- 候选：**35/35 PASS**（evidence-candidate-matrix.txt）
- 基线同矩阵：S2/S3/S4/S5/S6/S7/S9b/S11 等全部呈 RED（跨账号发送、epoch-only 放行、写落新账号、双气泡跨账号、无 writeOutcome 记账），证实矩阵确实打在原缺陷上（evidence-baseline-matrix.txt）
- 实施者自带定向测试独立复跑：`t12-bili-turn-binding` + `t12-bili-write-dispatch` 27/27 PASS；原 RED repro `t12-bili-account-switch-inflight` 2/2 PASS（evidence-repro.txt）

## 3. 接线探针（对真实 index.js 字节）

`vh08b-wiring-probe.mjs` 15/15 PASS（evidence-wiring-probe.txt）：W1–W12 写/事务/动态 Python/工具调用边界；W13 正常手动授权路径未误拦；W14 无旁路调用方；W15 投影收口。

## 4. CI 差异核对（常规 Windows CI ≠ 隔离时区 CI，不混同）

| Run | 对象 | 结果 | 核对 |
|---|---|---|---|
| [52771237871](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52771237871) | 旧 HEAD e437049 | failure | 461/463：memory-backup 保留策略 + S11 跨午夜；备份项重跑通过、根因未证（实施者记录，本次未复验） |
| [52771606838](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52771606838) | **固定候选 178989c0** | failure | job 步级核对：仅「Syntax, patch coverage, privacy scan, offline tests」步失败，发行重放/AST 步被跳过；失败即常规 Windows 时区下的 S11 |
| [52771942756](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52771942756) | 证据分支 a510dc44（同一产品文件 + 夹具时区 Asia/Shanghai） | **success** | 463/463 + 原 RED 2/2 |

独立本机对照（固定候选，同一文件 `test/s07-s11-s14-missing-counterexamples.test.mjs`）：
`TZ=UTC` → 12 pass / **1 fail（S11 跨午夜）**；`TZ=Asia/Shanghai` → **13/13 pass**（evidence-tz-utc.txt / evidence-tz-shanghai.txt）。
结论：常规 Windows CI 失败是**既有 S11 夹具时区依赖**（UTC 下跨午夜边界漂移），与 T12-B 变更无关；隔离时区 CI 成功才是候选真实门禁状态。两者差异已按任务卡要求分开记录，不以隔离 CI 成功掩盖常规 CI 失败，也不以常规 CI 失败否定 T12-B 修复。

## 5. 未决与边界（如实保留）

1. **L0 离线级证据**：真实 B站、真实模型、真实宿主、MCP wire、动态 Python 端到端均未执行；`call()` 的 `beforeRequest` 为真实代码路径核对 + VM 替身验证，非 wire 实证。
2. 常规 Windows CI 的 S11 失败与 memory-backup 首轮偶发失败**根因未证**，需独立测试修复任务（看板已列「待独立验收及测试修复」；已有 R4-D08-S11 修复分支在途，非本验收范围）。
3. 派发已准入后的切号：旧动作允许按原绑定真实回执结算（设计如此，S4c 验证记账诚实）；真实回执到达时是否确实落在旧账号，需 wire 级证据。
4. T12-A、G3、`G-REJECT-FEEDBACK`/`G-CROSS-CHANNEL`/`T12-REJECT` 等其余 RED 项不在本候选范围，状态不变。
5. H05/H07 共享观察入口未改，其票据/记忆生产者验收状态不变。

## 6. 可复现证据清单

| 文件 | 内容 |
|---|---|
| `vh08b-driver.mjs` | 独立驱动（自写 VM 装载器 + 上游语义 burst） |
| `vh08b-check.mjs` | 35 项独立判定（候选/基线同脚本） |
| `vh08b-wiring-probe.mjs` | index.js 真实字节接线探针 15 项 |
| `evidence-candidate-matrix.txt` | 候选 35/35 输出 |
| `evidence-baseline-matrix.txt` | 基线 RED 输出 |
| `evidence-wiring-probe.txt` | 接线探针 15/15 输出 |
| `evidence-tz-utc.txt` / `evidence-tz-shanghai.txt` | S11 时区对照 |
| `evidence-full-suite.txt` | 全量离线测试 463/463 |
| `evidence-repro.txt` | 原 RED repro 2/2 |

复现：`node vh08b-check.mjs candidate|baseline`、`node vh08b-wiring-probe.mjs`（在验收分支根目录；baseline 文件为 `git show cc63507:overlay/dsh-dafeiyu-life/lib/owner-dm-agent.mjs` 导出）。

---

*本报告固定于候选 `178989c0fe482fc8de782eadb0f188375a25a5ad`；HEAD 变动则结论不自动继承。*
