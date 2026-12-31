# R4-VH07-R3 独立验收报告（2026-12-31）

**结论：PASS（限定范围）。** 认可 PR #56 固定候选 A01 架构门禁 + T02 离线消费者/D2b 与既有 T05/T06 的隔离组合。功能/结构在以下明示证据范围内通过；不放行整项 T01、T02、T05、T06、T07，不批准合并/部署/真实外发。C07 首次 CI 失败和全部未闭合项保留。本会话是独立验收者，未实施 H07-R3，未修改被验候选、main、management/status 或锁定文档；仅新建证据分支。

## 1. 开工与固定对象

- 初始管理状态 `8945f2c96f2e13d4099efeaef8a4fa8d893bf2d9`，交付前复核 `e32d86580742fe2fb82bd5cac582997613bb19ab`。R10 仍登记 VH07-R3 待验；PR #56 唯一既有评论 [8252925040](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/56#issuecomment-8252925040) 是重复派工只读签收，非正式独立验收。按所有者重新派工执行；未见同编号已有交付，不执行 H07-R3 开发。
- 最新 main `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51`，依 AGENTS、开发须知 v2、状态单源、锁定 01/02/04（T01–T07、02 §3.1/S01–S06/§5、04 层界/迁移/门禁）及安全规范。锁定批次 XM-20261229-A：01 blob `8b87958f6ece32057a82e15c7af890ee0e6745ad`，02 `75aaffc5c27c726ce166f43613b59173701d7937`，04 `bc4e08132316cb94053024abafadac53a4d5a9fa`，候选未改。
- PR #56 head `b32aad24f54a49064f06e785b1f38d6da1495c00`，tree `c516b8247457ed9159d896418ca2bdd5df680a36`，唯一父及 PR base #53 `d2ac3fcc1e0787f17e69f515a6130497c3826332`（tree `efb46ff43b99f0b4cc76c5dbd0f2c6f509679adf`）。compare 1 ahead / 0 behind，33 文件、+7123/-15，无删除路径。PR open/Draft、merged=false。
- A01 #33 `9b4f7f7bab6a6b81b5845701472fc82f324be462`；T02 #52 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`。各 PR HEAD 经 API 当轮直接核对。共同祖先 `c09587029e49a6ba87ed43ce483984eca30e0e14`；A01/T02/#53 ahead 8/18/18，behind 0；不是把完整输入分支合并。
- 环境：Windows NT 10.0.26100、Node v24.22.3 win32/x64、Git 2.56.0.windows.4、Acorn 8.15.0。独立新工作目录，所有测试使用合成数据/隔离目录。Git 直连 443 不可达，改用 GitHub API 固定 tree/blob 与本机历史隔离证据副本，逐字节计算 Git blob SHA；332/332 匹配，并按远端文件 mode 与路径递归计算 tree：`c516b8247457ed9159d896418ca2bdd5df680a36`，与候选完全一致；测试后复验同样 332/332。无真实账号、私有日志或真实模型请求。不把旧分支测试结果直接继承为新 SHA 的通过。

## 2. 源码、输入与发行边界

29/33 文件为精确输入 blob（A01 8，T02 21）；4 个组合适配。独立比较 #33 与候选两个合并文件：architecture-boundaries 只在 A01 上增加 #53 三个 T05 模块（ledger/source/runtime，behavior-application），A01 其余行为无改；verify-patch-apply 保留 #53 的 assertKnownPatchFiles/orderedPatchFiles，而 A01 组合 AST gate 原样保留。专用 workflow 相对 #53 仅名称、触发分支及定向测试列表变化；原 S 场景、隔离 Host、辅助 patch 验证和清理不弱化。新增 test/t07-r4-h07-r3-composition.test.mjs 为合成组合回归。

**相对 #53，overlay/patches/shared/锁定设计每个路径 blob 均一致、无生产文件新增或删除**。故未引入 T02 QQ 持久 writer、bridge 构造及持久化 hunk、compact usage、T14 sampler/host projection；T02 的四个 script 是只读离线消费者，不能把导出成功当实际 writer 可用。未纳 #51/#54/G3/真实声学生产者。既有 T04/T05 revision、ticket/seal、transport generation，T06 fs/observed 部分回执及身份边界未被覆盖；新测试和独立旧反例再验见下。

## 3. 独立复跑证据（命令在固定候选根执行，除外置探针）

| 检查 | 命令/来源 | 实测及证据类型 |
|---|---|---|
| 定向专项 | `node --test test/t02-metering-compare.test.mjs test/t02-life-journal-export.test.mjs test/t02-retained-evidence-integrity.test.mjs test/t02-r4-d02-metering-integrity.test.mjs test/architecture-boundaries.test.mjs test/t07-r4-h07-r3-composition.test.mjs test/t05-passive-observation-wiring.test.mjs test/t07-t05-a02-joint.test.mjs test/t06-d04-d07-execution-defect.test.mjs` | 97/97 PASS，0 skip；含 A01 26、T02 31、新组合3、T05/T06/A02 37，离线 |
| D2b 原独立反例 | [#52 独立证据 a76009f1](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/a76009f1a4b603391aa4e2f4717758b4b8543d0e/docs/current/testing/r4-v02-r3-evidence/probes)，`node d2b-privacy-probe.mjs <candidate> <json>` | 8/8 PASS，直接 0/90、CLI 0/90 泄露；诊断同类型相等，位置、类别、期望版本保留，合法格式正常 |
| T02 原 18 反例 | R4-V02-R2 independent-verify.mjs，`node independent-verify.mjs <candidate> <json>`（复用历史独立脚本，不修改） | 18/18 PASS；D1a/D1b/cache/D2/D2b/D3/D4、F1–F4、P1–P3、N1–N4，涉及原保留数据/冲突/精度/轮转/既有 Life writer 控制；不执行新 QQ writer 专项 C1 等（未纳入） |
| T02 语义不变 | `node semantics-regression-probe.mjs <candidate> <json>`，JSON snapshot 与 #52 独立验收留存 candidate snapshot 对照 | 六 section（adapters/groups/compare/exports/parseValid/parseErrorFlags）逐字段相等；费用 unknown-not-estimated，节省 unknown-no-billing-evidence |
| VH07 24 + VH07-R2 9 | [bf0b3489 原独立探针](https://github.com/pka666666/dsh-xiaoman-life-kit/tree/bf0b3489fe108843f97678db7b92cdaeea2b17b2/docs/testing/r4-vh07-r2-evidence)，设 VH07_CAND_ROOT、VH07R2_CAND_ROOT、VH07_UPSTREAM（固定 Life 2.8.7 的解包 lib）；`node --test r4vh07-independent.test.mjs r4-vh07-r2-combo.test.mjs` | **33/33 PASS**；原读封签、跨 revision、取消、跨账号/transport A-B-A、迟到/重载、交叉回执、双管理员、未知结果等；合成声学，不是生产证据 |
| VH06 原 6 | 同 bf0b3489 的 vh06-independent-run.mjs，设 VH06_REPO，`node vh06-independent-run.mjs` | 6/6 PASS（真实 ChatBridge.start 绑定，受控 Host 替身；权限、回执、恢复/去重、64 条边界） |
| S01–S06 | `node scripts/t07-joint-replay.mjs --cleanup` | 6/6，44/32/129/149/51/68 = 473/473，L1 隔离模拟；自然语言拆分、真实声学、真实渠道及体验不在此证据 |
| 本轮独立新联合 | [joint-r3-independent.test.mjs](r4-vh07-r3-evidence/joint-r3-independent.test.mjs)，将该原始脚本置于与 candidate 同级的 probes 目录，`node --test probes/joint-r3-independent.test.mjs` | 2/2 PASS，见 §4 |
| 完整门禁 | `node scripts/check-all.mjs` | 退出0、4/4 门禁通过；71 文件，477测试：476 pass / 0 fail / 1 skip（Windows 沙箱禁止创建符号链接，图库外 symlink 反例按已有条件跳过）；CI 同树重跑 477/477 0 skip，不将本地 skip 算 pass |
| 安装一致 | `node scripts/verify-runtime-overlay.mjs <isolated node_modules>` | 93/93 同字节，missing/different/errors=0 |
| Windows 受控 Host | `node scripts/verify-t06-material-list-host.mjs --run-root <isolated-t06-host> --modules <isolated node_modules> --ffmpeg <local executable>` | 6/6，pass=true、cleanupOk=true；真实 Windows 文件系统/工具与脚本模型；无 QQ 网络或真实模型 |
| 发行重放及 AST | `node scripts/ast-audit/verify.mjs`；设 XIAOMAN_AST_AUDIT=1 后 `node scripts/verify-patch-apply.mjs --local-archives <archives>` | Acorn extraction/graph fixtures PASS；Life57 / OneBot36 overlay LF 归一一致，原 identity-memory runtime、session handover 探针通过；AST见 §5。OneBot 本地包来源限制明示；固定 SHA CI 为独立来源完整 pinned 包重放证据 |

D2b、历史 18 及 6/33 探针为先前其他验收者的独立脚本在本候选重新运行，非本次新写。既有独立报告链接：[#53](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/53#issuecomment-8245488050)、[#52](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/52#issuecomment-8245479683)、[#37](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/37#issuecomment-8224036095)。Life 上游固定 tgz SHA256 `c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`，实际重新解包用于 VH07；历史探针无真实音频。

## 4. 新联合负例（本轮独立编写）

**J1**：同一隔离目录中，用真实候选 owner-agreement kernel/ledger/source、QQ channel 与 ChatBridge/AsyncTaskRunner harness，构造格式合法且含伪造任务路径、任务 ID、观察字段的 QQ retained row。预期：只读 exporter 白名单剔除附加内容，不改源；导出合法计量仍不能成为 fs/observed 回执，保留账本不冒称覆盖完整；transport A→B→A 时旧 ticket/seal/finish 拒绝且不落账；管理员真实撤权后原任务 unknown、单条真实合成回执仍保留、attempts=1、状态查询拒绝；即使过滤 generation，异账号污染行也拒绝且不回显私密标记、不改源。观察均满足，PASS。实际任务先通过真实 harness 受理；合成 receipt 和真实 FS Host 证据分开。

**J2**：同步伪改架构 manifest 添加 meter→behavior 互相依赖的 SCC；门禁必须拒绝，即使声明同步。另注入 memory-kernel→channel 禁止边；合法原图门禁通过。观察均符合，PASS。不修改任何运行文件，合成图而非冒充 AST 提取。

原 VH07-R2 九项及 VH06 六项已复验，取消/撤权、任务结果、观察留存以及计量文本不能相互成为授权/结算证据。未见本次组合新增的一票否决项。仅就被测路径，不声称所有真实渠道隐私安全。

## 5. 发行、真实 AST 与 Host

- 使用已固定 Life 原始 tgz；因沙箱不能联网，OneBot 本地以该机器既有 0.12.1 解包仓库原始 base commit `8c73b375bdaee17ea59be623be25d911c9e2b167` 生成 package/ archive（重新打包 SHA256 `81f72978ae29ce3fa644c1e80bc63e1e6caf7aeF0871a2e7a230bf0bc99efab7`，大小写不敏感）。**这不是原 npm tgz digest，不宣称原始包来源全新核证。** 本地真实三层 patch check/apply、93 个内容一致及 identity runtime/session rebind 全通过；同候选 CI 直接 pinned npm 包重放补足原包路径证据。
- 第二条独立 AST 路径：复制上一轮受控隔离已安装包到新目录，覆入固定候选的 overlay/shared，verify-runtime-overlay 93/93，按发行目录实际提取并执行同 gate（非复用历史图）。两条路径均 443 nodes / 1112 edges / 0 unresolved / 670 external / 4 dynamic / 2 SCC；443 classified，0 missing/0 unclassified，forbidden=[]、expandedCycles=[]。旧 prompt↔prompt-setup 不在允许上限；仅 cold-state/portable-disaster/storage-migration 与 storage-location/vision-cache 两个历史 SCC。A01 tests 含同步登记新增/扩大 SCC，implemented 退休复发、零 SCC fail-closed 等，全部通过。
- 6 清单通过，但 mixed 18、states 53（multi-writer 33）、config 15（duplicate 12）、resources 45（unresolved 5）、legacy paths 14、dynamic 4、cycle boundaries 2 是登记而非全部语义解决；不宣告 T01 完成。新脚本无生产调用链增量。
- 受控 Host：复制原 #53 独立隔离 pinned packages 到新目录（不复用状态、不操作生产安装），核对 cordis 4.2.1、dsh-tools/dsh-tool-fs/dsh-agent/dsh-agent-loop 0.3.0-rc.5；使用本机可执行 FFmpeg 1.0.0-401a53202a（已运行成功，不是 CI 的版本），合成 WAV 与真实 NTFS 工作目录，实际探针 6/6。部分取消 status=cancelled/effectStatus=unknown；first 存在、second/third 不存在、receiptCount=1、launchDelta=1、launchesAfterRestore=0；完整三文件全部存在、3 回执，completed/attempts=1；清单、取消、改序/并发接话、补通知、部分/完整回执全 true，cleanupOk=true。未使用真实渠道、真实模型、桌面高权限 E01–E08。

## 6. Windows CI 实际测试 SHA 与首次失败

直接读取 GitHub Actions API run metadata 及 job 原始日志，不是复述实施者。
- 常规 run [52916353728](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52916353728)：head_sha=`b32aad24f54a49064f06e785b1f38d6da1495c00`，PR 临时 checkout **`56a6f4b4aca1a0dc317448026c0977f090900931`**，Git commit API 核验其 tree `c516b8247457ed9159d896418ca2bdd5df680a36` 与候选完全一致，父为 #53 和 #56（非正式 merge）。
- [attempt 1 / job 163825690106](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52916353728/job/163825690106) **FAIL：476/477**。test/memory-backup.test.mjs:147，同秒超过 9 次备份的数值后缀/latestBackupSummary 断言第157行 false !== true；后续发行/AST 因前置失败跳过。文件相对 #53 未改，C07 同类历史失败。不能宣称已修复。
- [attempt 2 / job 163826251046](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52916353728/job/163826251046) SUCCESS：实际同 tree、Windows Node24.24.0、477/477（0 skip）、Life57/OneBot36、AST 指标同 §5、门禁通过。一次成功重跑不擦除首败或闭合 C07。
- [隔离 Host run 52916088219 / job 163824850977](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52916088219/job/163824850977)：push 直接 checkout 固定 b32aad24；97/97、S01–S06 473/473、#45→#53 H06 精确辅助差分及 6 场景全 true，cleanupOk=true。已读原日志；本轮未下载两个 CI zip artifact，不能声称 artifact digest 已自行验字节。

## 7. 限定结论、剩余及建议

功能：隔离场景、真实 Windows 受控 Host、离线计量与 D2b 通过。结构：33 文件准入、A01 gate、真实 AST 与发行同树验证通过。未证/未完成：真实 QQ/B 站及模型的自然多意图拆分、跨天体验、实际静默与去重投递；可信 live 声学生产者目前不存在，不能认可无音乐；费用/账单未知；QQ writer/bridge/compact/T14 等未纳运行时继续由 R4-V02-RUNTIME 核证；真实 E01–E08；锁定 T03 全实际渠道权限证据、T01 semantic ownership；C07 根因；跨版本旧清单+旧图同时回退的静态退休限制（本候选没有新真实 SCC 退休，不能宣称已解决）；本机符号链接权限 skip、OneBot 原 npm tar digest 未重采、CI artifact zip 未下载。沿用 VH06 残余：长 callId 恢复、64条边界计数、非 apply_patch 回执；不扩大授权。D2b 诊断保留来源文件名，非字段回显；文件名自身敏感时仍待专项裁定。

建议主控仅签收 R4-VH07-R3 限定验收证据，维持 T07 放行阻塞、不将 #51/#54/G3 或生产 T02 输入自动合流。C07 另案根因、T02 runtime 单独证据、声学真实授权素材与渠道/模型演示按依赖继续。若候选变化，重新核对 SHA/范围、复验影响。回退路径只关闭 #56 Draft（需所有者决定），保留 #53；没有任何实际切换或正式发送。

## 附录：33 变更文件精确 Git blob 独立核对

| 路径 | 候选 blob SHA | 来源 |
|---|---|---|
| `.github/workflows/r4-h06-windows-host.yml` | `a8a06684d98ee10fd0cc4d6141763d9c814650f9` | 组合适配 |
| `scripts/architecture-boundaries.mjs` | `7603b538cfb502730c543796711a1b49ef7882f5` | 组合适配 |
| `scripts/architecture-gates.mjs` | `01df6db69da230a9b13e0cc4cd1b7f8f2f2e9eb3` | #33 |
| `scripts/architecture-manifests/config-sources.json` | `458601f65a5374350a5be629a13d903a52836fb3` | #33 |
| `scripts/architecture-manifests/legacy-and-dynamic.json` | `d869a629e995ebc68fe414598e168467e18f90ae` | #33 |
| `scripts/architecture-manifests/mixed-responsibilities.json` | `3648ed0162e74b50066c6bfaf990597658c6be7c` | #33 |
| `scripts/architecture-manifests/runtime-resources.json` | `827861017c1b5f2fdc6b3b1def8360a2780f5694` | #33 |
| `scripts/architecture-manifests/state-ownership.json` | `aed971b7a7f55605d8127c018d5f5474aac264a1` | #33 |
| `scripts/architecture-manifests/storage-cycle-boundaries.json` | `0e6b69b5f7f5d0438d978b13d3527695008a4619` | #33 |
| `scripts/t02-life-journal-export.mjs` | `9b2528eb2b959d0e78498265ca55ec4711255ca9` | #52 |
| `scripts/t02-metering-compare.mjs` | `6c89c3a8ecc719ead4fe1dd768353d733c09d18c` | #52 |
| `scripts/t02-qq-foreground-export.mjs` | `4f98ff2ce1e388b31c36fa93ef67c8be4851d2fa` | #52 |
| `scripts/t02-retained-snapshot.mjs` | `7accd5081a3d7adecc11f2c908dd6f828638564e` | #52 |
| `scripts/verify-patch-apply.mjs` | `508cf49c93f20c15b3bd4e9e85e2582db3a36265` | 组合适配 |
| `test/architecture-boundaries.test.mjs` | `c1a1612cddb79f551246a83297bb998387bdaa0a` | #33 |
| `test/fixtures/t02-metering/counterexample-bad-version.json` | `f2e0224a7ec247881f62129cbfab0f75029c55a1` | #52 |
| `test/fixtures/t02-metering/counterexample-conflict-12-22.json` | `76c46eb5cb7e7e7253b923f5ccf7148db3746c64` | #52 |
| `test/fixtures/t02-metering/counterexample-cross-scope.jsonl` | `96a022452bb90eec9cde1568102f1180e4c56fda` | #52 |
| `test/fixtures/t02-metering/counterexample-missing-generation.json` | `601bf44c2b4478ed2706e58e54c77c84252350c8` | #52 |
| `test/fixtures/t02-metering/counterexample-mixed-12-12.jsonl` | `575ebc073e1b86aef8d763bce747ce8a80dfbb18` | #52 |
| `test/fixtures/t02-metering/counterexample-observed-vs-target.json` | `76e0a10b1407f713a73ac93f04db213ab9833752` | #52 |
| `test/fixtures/t02-metering/counterexample-unknown-kind.json` | `293aad62cf5577885a44a41be4da2676846bdd99` | #52 |
| `test/fixtures/t02-metering/life-journal-baseline.jsonl` | `99c0876d002a7c4be89da7ca637338894bcee51c` | #52 |
| `test/fixtures/t02-metering/life-journal-candidate.jsonl` | `01ba060032a93dfe7ac4d5f945d3c6b811a8f4d0` | #52 |
| `test/fixtures/t02-metering/non-overlap-proof-valid.json` | `fa4c69a4dc02d549148cc6d3678f3c262a7c4d9a` | #52 |
| `test/fixtures/t02-metering/qq-foreground-baseline.json` | `eef2f1bba44bb42b7260195194f07731911e289f` | #52 |
| `test/fixtures/t02-metering/qq-foreground-candidate.json` | `2d0a4db8c464f6902463e8a511582374a2377f9d` | #52 |
| `test/helpers/t02-metering-scenarios.mjs` | `52373e59b71dc21444441111f211dbc3e81d0be0` | #52 |
| `test/t02-life-journal-export.test.mjs` | `ba1900f335082601279293ce7d49502a2fa85674` | #52 |
| `test/t02-metering-compare.test.mjs` | `ea9567559303198c24af75ec0559808f7bdff6a3` | #52 |
| `test/t02-r4-d02-metering-integrity.test.mjs` | `bcb29a8213a35268936aca831bfdffb4af0d3a03` | #52 |
| `test/t02-retained-evidence-integrity.test.mjs` | `43dc0a28cde41fba42433430aa5fb2b00241d86b` | #52 |
| `test/t07-r4-h07-r3-composition.test.mjs` | `168ab7b1224322c68e50f9b34946f4b823e99995` | 组合适配 |
