# T07 联合回放候选组合与实机复核（2026-12-30）

## 0. 结论与边界

- 分支：`codex/t07-joint-replay-20261230`；基线：`c09587029e49a6ba87ed43ce483984eca30e0e14`（集成分支 `codex/t04-t05-t06-integration-20261229`，未改写）。
- 本分支在独立测试 worktree 中组合 T03、T04/T05、T06、T13/基础设施候选与 T07 L0/L1 夹具，形成**仅用于联合回放的测试候选**；未合并 main/集成分支，未部署，未修改锁定设计。
- **T07 仍未放行**，最终放行由另一位 AI 独立验收决定。本文所有结果按证据等级分开记录：
  - **L0/L1**：隔离模拟回放与离线门禁（不是真实 Host/QQ/B站/模型）。
  - **L2/L3**：真实 DSH 0.3.0-rc.5 运行时 + 真实 Windows shell/文件/ffmpeg 的受控探针（合成身份或脚本化 LLM；不是真实 QQ/B站/真实模型）。
  - **L4**：真实 QQ / B站 / 真实模型 / 生产级跨天体验 **NOT RUN**（未使用生产 profile 或真实联系人，不以其他等级冒充）。

## 1. 被测提交 SHA 与组合方式

组合基底与候选（同时写入 `docs/fixtures/t07/candidate-matrix.json`，L1 manifest 的 `testedCandidates` 会带出）：

| 专项 | 候选分支 | 被测提交 SHA | 纳入内容 |
|---|---|---|---|
| 基底 | `codex/t04-t05-t06-integration-20261229` | `c09587029e49a6ba87ed43ce483984eca30e0e14` | 当前集成基线（T04 生命周期/发行补丁已在内） |
| T03 | `codex/t03-permission-matrix-20261230` | `82f70551aadfdaaf1a53103d3865bfee8c498aab` | `PromptLoader` 记忆注入主人私聊修复、权限矩阵真实 Host 探针、T03 报告 |
| T04/T05 | `codex/t04-t05-acceptance-20261230` | `a44b0292c8860793f2efbbb38fa478e51272864f` | T04 真实内核 Host 生命周期用例；T05 受信观察 ledger/source/runtime 与唯一装配 |
| T06 | `codex/t06-verify-20261230` | `84f78480b7163d023b0026421b729e56a870d2c1` | completed+toolErrors 统一“执行结束，实际结果待核对”、隔离 Windows 清单/取消/followup/通知恢复探针、CUA 只读 handshake |
| T13/A1/A4 | `codex/infra-recovery-20261230` | `0f4853bf9f7ce2001dd99f496f145f3d6c8024fc` | 统一 patch-order（staging/安装/发行校验）、OneBot 重载 watchdog、备份恢复修复与验证探针 |
| T07 夹具 | `codex/t07-replay-fixtures-20261230` | `3cbea3e9850a56e83ee588a02389058bd12401cf` | S01–S06 L0/L1 夹具、运行器与离线门禁测试基线 |

组合方式：从 `c095870` 新建独立 worktree/branch，按上述顺序 cherry-pick 候选提交并仅在 `docs/PROJECT_PROGRESS.md`、`docs/ARCHITECTURE_MIGRATION_LEDGER.md` 合并双方追加记录；`patches/dsh-onebot-qq-final-sync.patch` 由 git 自动合并后经发行补丁重放逐字节验证（见 §2.2）。未覆盖任何原候选分支。

## 2. 本分支对 T07 夹具/运行器的增量

1. **S03 增加 `trustedPort` 子阶段**：在同一 `isolated-simulation` 协议下走组合候选的 `createPassiveObservationLedger` + `createPassiveAgreementRuntime`：标题-only/ASR-only 拒绝且不写 ledger；不匹配不写 ledger/候选；有效模拟视听留存 1 候选且 ledger 只存 1 条；重复观察去重；live 模式看不到模拟约定/模拟 ledger，不创建 `passive-observations.json`；始终无 `maySend`/outbox/send receipt。
2. **S04 增加撤销步骤**：QQ 渠道 `revoke` 后 revision=3、状态 revoked、旧候选/旧证据 `agreement-not-current`；`revisionSequence=[1,2,3]`，最终行不再携带 candidates 字段；已入队未发送项保持 pending、不发送。
3. **manifest 记录被测候选 SHA**：读取 `docs/fixtures/t07/candidate-matrix.json` 写入 `testedCandidates`；阻塞声明更新为组合候选事实（T05 已接线但无真实 `verified-acoustic`/B站 live 来源；D04/D07、E01–E08 仍未解决）。
4. **场景/README 文档更新**：更新各场景 `notCovered` 与 `existingCoverage`，明确 L1 与 L2/L3/L4 证据不互相冒充。

## 3. 实机复核记录（2026-12-30，隔离环境）

环境：Windows；DSH Desktop `0.3.0-rc.5` 运行时（`D:/AI/resources/app/dsh/node_modules` 由脚本参数传入；DSH 自带 Node `v24.22.3`）；pinned npm 归档 `life-2.8.7.tgz` / `onebot-0.12.1.tgz` 在临时目录按统一 patch 链重建；`shared/` 复制自本分支。所有测试写入临时目录/隔离 run-root，未读取或修改生产 profile，未发送真实 QQ、未调用真实模型/网络。

### 3.1 L0/L1 与离线门禁

- `node scripts/check-all.mjs`：4/4 门禁通过；**65 个测试文件 407/407 PASS**（含新增 `test/t07-replay-fixtures.test.mjs` 与各候选自带回归）。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned-tgz-dir>`：通过；Life 2.8.7 **57 文件**、OneBot 0.12.1 **36 文件**逐字节 LF 归一一致；agreement runtime / memory runtime / Session rebind 探针通过；AST 443 节点 / 1111 边 / 0 未解析 / 4 动态 / 2 SCC，禁止边与扩张循环为空，分类 135/308/0。
- `node scripts/t07-joint-replay.mjs --json --cleanup`：S01–S06 **6/6 PASS**，断言合计 **407 项**（S01 44、S02 32、S03 129、S04 83、S05 51、S06 68），全部产物标记 `simulationOnly:true`、`layer:L1`、`origin:isolated-simulation`，临时目录内无 `owner-agreements.json`；manifest `testedCandidates` 含上表 5 个候选 SHA。
- **远端 CI**（Draft PR #31，Windows `windows-latest` + Node 24，[CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341)，head `c5b3399`）：
  - 首次执行（attempt 1）：`check-all` 语法/补丁覆盖/隐私扫描/设计锁定均通过，离线测试 407 项中 **1 项失败**——`test/memory-backup.test.mjs:147`「同秒超过 9 次备份…」在循环内 `assert.equal(r.ok, true)` 处得到 `false`（T13/基础设施候选新增用例，非 T07 夹具；本机 Node 22.23.4、DSH Node 24.22.3 全量/定向/1000 次压力循环均未能复现，属 Windows runner 偶发）。
  - 未改代码重跑（attempt 2）：**全部 9 个步骤 success**（`check-all` 407/407、`verify-patch-apply` 逐字节对比、AST 解析器安装/真实 AST 提取/AST 依赖图审计、产物上传均通过）。该偶发已记录在 §4 交 T13 跟进，未以重跑结果掩盖首次失败。

### 3.2 L2/L3 受控真实 Host / 真实 Windows 探针（同一组合安装树）

| 探针 | 结果 | 证据范围 |
|---|---|---|
| `scripts/verify-t03-matrix-host.mjs <isolated-onebot> <DSH-modules>` | **11/11 PASS** | 真实 DSH Host 原生工具/PTC 管线；两管理员电脑控制全通；成员私聊/群成员全拒且零落盘；伪造/错配/非法 sender 拒绝；撤权即时、不中途升权；提示词 owner 记忆隔离与动态改绑/清空；诊断 ZIP 仅 2 条目、22 canary 零命中；重启后旧管理员不复活；PTC 成员外层拒、运行中撤权阻断嵌套读 |
| `scripts/verify-t04-owner-agreement-host.mjs <isolated-onebot> <DSH-modules>` | **7/7 PASS** | 真实 Host 工具表 + 真实 T04 内核/应用/T05 端口：status/accept/revise/revoke、跨重启、候选失效、主会话与 QQ 共用内核；Life 先/后启动、热重载换 schema、旧凭据/旧工具 fail-closed、撤权卸载、scope dispose、bridge.stop 释放 |
| `scripts/verify-task-guard-host.mjs <isolated-onebot> <DSH-modules>` | PASS | 7 calls / 4 executions / 3 denied |
| `scripts/verify-qq-tool-guard-host.mjs <DSH-modules>` | PASS | 原生管线拒绝成员高权限工具，保留安全 QQ 工具，管理员撤权即时拒绝 |
| `scripts/verify-task-agent-host.mjs <isolated-onebot> <DSH-modules>` | PASS | 3 agents / 8 calls / 3 allowed / 5 denied / 2 invalid origins / 1 取消零提交 / 1 后台 job kill+await / cleanup |
| `scripts/verify-t06-material-list-host.mjs --run-root <isolated-root> --modules <DSH-modules> --ffmpeg <ffmpeg>` | **pass=true**（4 子项全 true，cleanupOk） | 真实 Windows pwsh/ffmpeg/fs：素材清单生成与原始文件哈希不变；运行中 `/task status` 与取消、`effectStatus=unknown` 且无 late 文件；执行中普通聊天不阻塞 + 同一任务 followup 改序；完成但通知失败后重启只补通知一次不重做 |
| `scripts/verify-t06-cua-handshake.mjs --modules <DSH-modules> --helper <isolated-helper-exe>` | **pass=true**（只读） | 隔离 helper 副本 `getCapabilities`/`listApps`；platform=windows、systemInput=false、25 方法含 screenshot、9 个运行应用；0 窗口/输入动作、cleanupOk；**不代表 E01–E08 验收** |
| `scripts/verify-hot-reload.mjs <isolated-onebot> <DSH-modules>` | **13/13 PASS** | 真实 Cordis + loopback WS：forward/reverse 冷启动、3 次重载单一 owner、断线重连、卸载释放端口、外部关闭自愈；隔离探针，不等于生产共用 Host 热重载已通过 |
| `scripts/verify-recovery.mjs --upstream <unpacked-pinned>` | **9 PASSED / 0 FAILED** + 最终版本回退 PASS | 隔离真实文件系统：同秒 11 次备份不覆盖、并发锁、残留 staging 清理、空源/陈旧锁、删除记录不复活、outbox 租约重启回收、约定撤回跨重启保留、配置回退、版本切换/回退无损；staging 预检 93/93 文件一致 |

说明：以上 L2/L3 探针使用合成身份或脚本化 LLM，不调用真实 QQ/B站/真实模型；T06 的 D04/D07（上游 aborted pipeline 丢失 typed partial result）与 E01–E08 仍在候选记录中保持 FAIL/BLOCKED，本轮未以 L1/L2 结果替代。

## 4. 未解决问题、对应专项与影响

| 问题 | 归属专项 | 状态/影响 | 最小复现/证据 |
|---|---|---|---|
| D04/D07 取消时部分写入结果退化为 `tool call aborted`，lost typed partial | T06 / 上游 `dsh-tools` pipeline + `dsh-tool-fs` | 未解决；未知结果只能保留 unknown，不能宣称部分成功或自动重试 | `docs/T06_T11_REAL_HOST_VERIFICATION_20261230.md` §3；CDE D 组 |
| E01–E08 桌面窗口/截图/输入/取消/held-input 未验收 | T06 / CUA | 仍 BLOCKED；只读 handshake 通过不等于 E01–E08 | `scripts/verify-t06-cua-handshake.mjs` 仅只读 |
| 无真实 `verified-acoustic` 验证器/B站 live 观察来源，T05 live 路径在证据构造处 fail-closed | T05 | 生产 live 候选不可产生；S03/S04 保持模拟 | `docs/T05_PASSIVE_EVIDENCE_REPLAY_20261229.md` 增量节 |
| 真实 QQ 端到端 revise/revoke、进程级热重载下同一 Agent 连续会话未实机覆盖 | T04/T13 | 属 L4/共用 Host 验证范围，不影响隔离证据 | `docs/T04_REAL_HOST_ACCEPTANCE_20261230.md` §8 |
| 真实模型意图拆分/工具选择/跨天自然接话、真实 B站浏览、真实 QQ 收发与费用 | T07 L4 / T02/T05/T12/T14 | **NOT RUN**；无真实模型/账号/账单证据，不得写成通过 | 本文件 §3 各 `notCovered` |
| CI 偶发：`test/memory-backup.test.mjs:147` 同秒 10 次备份循环内 `r.ok` 偶为 `false`（Windows runner attempt 1 失败、attempt 2 全绿） | T13/基础设施（`d4f18d0`/`0f4853bf` 新增用例与 `runBackup` 恢复加固） | 根因未定位；本机 Node 22/24 定向 40 次、全量 4 次、1000 次压力循环均通过，怀疑为 Windows runner 上 `rename`/锁清理瞬时失败，需 T13 增加失败原因诊断（返回 `reason`/`error`）并判断是否重试 | CI [CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341) attempt 1 日志；用例位于 `test/memory-backup.test.mjs:147-160` |
| 正式 T07 放行 | 独立验收 AI | 保持未放行，等待批量独立验收 | 本文件与 `docs/T07_REPLAY_FIXTURES_20261230.md` |

本轮组合与探针未发现其他新的运行时代码缺陷；不需要新的架构决策，未修改核心存储/状态机/权限内核。

## 5. 可独立复现的验收方法

```bash
# 在组合分支（记录的实际 HEAD）执行
node scripts/check-all.mjs
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <pinned-tgz-dir>

# L0/L1
node scripts/t07-joint-replay.mjs --json --cleanup
node --test test/t07-replay-fixtures.test.mjs

# L2/L3：需先按统一 patch 链从 pinned 归档构建隔离安装树（onebot root + shared），以下命令均不读写生产 profile
node scripts/verify-t03-matrix-host.mjs <isolated-onebot-root> <DSH-node_modules>
node scripts/verify-t04-owner-agreement-host.mjs <isolated-onebot-root> <DSH-node_modules>
node scripts/verify-task-guard-host.mjs <isolated-onebot-root> <DSH-node_modules>
node scripts/verify-qq-tool-guard-host.mjs <DSH-node_modules>
node scripts/verify-task-agent-host.mjs <isolated-onebot-root> <DSH-node_modules>
node scripts/verify-hot-reload.mjs <isolated-onebot-root> <DSH-node_modules>
node scripts/verify-t06-material-list-host.mjs --run-root <isolated-root> --modules <DSH-node_modules> --ffmpeg <ffmpeg>
node scripts/verify-t06-cua-handshake.mjs --modules <DSH-node_modules> --helper <isolated-helper-exe>
node scripts/verify-recovery.mjs --upstream <unpacked-pinned-upstream>
```

## 6. 交接摘要（T07 本会话）

| 项 | 内容 |
|---|---|
| 分支 | `codex/t07-joint-replay-20261230`（基于 `c095870`，组合上述 5 个候选；最终 SHA 见远端分支 HEAD 与 `candidate-matrix.json` 指针） |
| 变更范围与设计依据 | 仅组合候选测试 worktree + T07 L0/L1 夹具/运行器增量（S03 trustedPort、S04 revoke、manifest 候选 SHA、文档）；依据 `docs/PREP_T07_T14_20261230.md` 与锁定 T07 S01–S06 顺序；未改核心运行时/权限/状态机 |
| CI/证据 | Draft PR #31：https://github.com/pka666666/dsh-xiaoman-life-kit/pull/31；远端 CI [CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52654802341)（Windows + Node 24，head `c5b3399`）：attempt 1 离线测试 1 项 T13 备份用例偶发失败，attempt 2 **全部 9 步 success**（check-all 407/407、补丁逐字节对比、AST 提取与依赖图审计、产物上传）。本机 L0/L1：check-all 65 文件 407/407、L1 6/6 407 断言、补丁重放 Life57/OneBot36；L2/L3 探针见 §3.2；L4 未执行 |
| 未解决问题 | D04/D07、E01–E08、T05 live 声学/B站源、L4 真实 QQ/B站/模型未执行；详见 §4 |
| 是否需要架构决策 | 否（仅保留 T06 上游 typed partial 契约根因证据） |
| 验收方法 | 见 §5；T07 正式放行留待独立验收 |
