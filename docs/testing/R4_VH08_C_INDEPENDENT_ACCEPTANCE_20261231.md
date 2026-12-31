# R4-VH08-C 独立验收报告：PR #54 T12-A + T12-B + S11 隔离组合候选

**验收角色：** 独立验收者（与实施者不同会话；Qwen4-Max）
**日期：** 2026-12-31
**证据等级：** L0 离线（真实 overlay 字节 + 夹具替身）+ 固定上游发行重放 + AST 架构审计 + 远端 Windows CI 核对。**无真实 Host / QQ / B站 / 模型 / MCP wire 证据。**
**结论：** **限定独立通过（L0）**。组合范围、A04 保留、关键负例、联合隔离、安静时段边界、权限分离、多时区真实偏移、发行一致性与架构审计均独立复验通过；不宣告 T07/T12 整体通过，不合并、不部署、不放行。

## 1　固定对象与环境

| 对象 | SHA | 核验方式 |
|---|---|---|
| 被验候选 PR #54 HEAD | `04912042fe1a2b79d5c2881859bbeaef72d54058` | 会话起始 `git ls-remote refs/pull/54/head` 精确一致；本地检出后 tree=`3bdeb6e4fe160a4363c64fc21f9b0885d12600a3`；CI run head_sha 同值 |
| 组合提交（commit 1） | `770ded4f31576d37f8894c80e802ad465bc5a9ea` | 父提交=C08；tree=`cbcc870bc1f022c5e7f14ad6f098b854ef440ab3`（与实施者记录一致） |
| 组合基线 C08 | `cc63507703268756d1e9bd59f92fba08698e53ba` | tree=`ababbf72e3a902c3f08a76d089b7950cbe8e12d3`；PR #54 base.sha 同值（base 枝 codex/t08-t12-local-fixes-20261230） |
| 输入 PR #43（T12-A） | `cc8ed09e47f4cb446856117a6b636964e68438ab` | merge-base(C08)=C08；3 文件 +301/-4 |
| 输入 PR #44（T12-B） | `178989c0fe482fc8de782eadb0f188375a25a5ad` | merge-base(C08)=C08；8 文件 +844/-75 |
| 输入 PR #47（S11） | `28baedc29dfd3abae94647c1df53ab135b702717` | merge-base(C08)=C08；1 文件 +65/-30 |
| 锁定设计 | 批次 XM-20261229-A | main 上 01 册 blob=`8b87958f…`、02 册 blob=`75aaffc5…` 与锁定记录指纹一致；04 册按 main 原文阅读 |

环境：Windows（win32，10.0.26100）/ Node v22.23.4 / npm 10.9.9 / git 2.55.0。本机默认时区 UTC+8（中国标准时间）。远端 CI：windows-latest / Node 24（见 §9）。
规范依据：最新已批准 main 的 AGENTS.md、开发须知 v2、management/status 任务卡（R4-H08-C / R4-VH08-C，状态分支 HEAD `75b44d0` 只读核对）、锁定 01/02/04 册、安全规范。未修改 management/status。

## 2　组合增量与范围核对（验收任务 1）

方法：`git diff --name-status/--numstat` + 逐文件 `git rev-parse <rev>:<path>` blob 比对（脚本化，全量 14 文件）。

- 组合相对 C08 增量 = 12 个输入文件 + 2 个组合专属文件（`test/t12-h08c-combo-joint.test.mjs` 355 行、`docs/testing/R4_H08_C_T12A_T12B_S11_COMBO_20261231.md` 45 行），共 14 文件 +1610/-109。
- 12 个输入文件与对应输入 PR 的 blob **逐字节一致（12/12 MATCH，0 mismatch）**；三输入文件集互不相交（3+8+1），无同文件 hunk 交叠。
- 增量统计精确吻合：12 files +1210/-109 = (301+844+65)/(4+75+30)；commit 2 另增 2 files +400/-0。
- **无额外产品改动**：除上述 14 文件外，组合树与 C08 完全一致；未纳入 G3（PR #50）、H06、H07、D06 或其他候选的任何文件。`test/repro/`、`test/g3-proactive-presend.test.mjs`、emotion-recall、shared 契约、authority 文件均与 C08 相同（不在增量清单内）。
- 两个组合专属文件分别为测试与文档，不含产品运行时改动。

**结果：PASS。**

## 3　C08 A04 修复与合法行为保留（验收任务 2）

- `overlay/dsh-dafeiyu-life/lib/long-term-memory.mjs` blob 在 C08 与组合间相同（`7ff8a05ffe92e3a0322e33e61f5497c2c098adff`）。
- Life final-sync 补丁中 `lib/long-term-memory.mjs` 段（A04 修复）逐字节相同（5096 字节）；`personality-evolution`、`qq-durable-store`、`qq-proactive-outbox` 段亦相同。补丁变化仅限 T12-B 的 `index.js` 段与新增 `daily-dynamic`/`owner-dm-agent` 段；OneBot 补丁变化仅限 T12-A 的 `bridge.js` 段。
- A04 专项 `test/t08-memory-delete-fix.test.mjs` 4/4 PASS（含"删除派生事实不误伤独立新证据 a+b"与"级联来源遗忘边界"）。
- 全量离线套件 475/475 PASS（§8），C08 既有合法行为无回归。
- 传递重放（§9）进一步证明补丁增量与 overlay 增量自洽。

**结果：PASS。**

## 4　关键负例独立复验（验收任务 3）

在固定 SHA 上独立运行（不依赖实施者自报）：

| 文件 | 用例 | 结果 |
|---|---|---|
| t12-admin-revoke-policy.test.mjs（T12-A） | 4 块（撤权/恢复闭包、热重载、正负例矩阵、身份分离） | PASS |
| t12-bili-turn-binding.test.mjs（T12-B） | 9 块 + 循环展开共 15 例 | PASS |
| t12-bili-write-dispatch.test.mjs（T12-B） | 12 例（MCP 等待/admitted/lane/wire 守卫） | PASS |
| s07-s11-s14-missing-counterexamples.test.mjs（S11） | 13 例（含跨午夜静默窗口边界） | PASS |
| t12-h08c-combo-joint.test.mjs（实施者联合） | 8 例 | PASS |
| t08-memory-delete-fix.test.mjs（A04） | 4 例 | PASS |
| **定向合计** | **56 例** | **56/56 PASS，0 跳过** |

T12-A 核心语义复核：`_isOwnerLifePrivateChat` 先经 `resolveLifeOwnerId(configuredOwner, adminUsers)` fail-closed 复核（owner 不在当前 adminUsers 即返回 false），与 canCommit/约定工具一致。T12-B 核心语义复核：`processMessage` 以 `captureAccount()`（tag+epoch）绑定原回合，`turnCurrent()` 在每个异步边界复核（含 `getConfig().dmOwnerUid`），写入结算 confirmed/unknown/not-attempted/failed 如实区分；`runOwnerDmAction` 经 `scopedCall` 把 `isCurrent/beforeDispatch` 传到真实 `call()` wire 守卫（index.js L2320–2340），admitted 后切号不改成"未执行"。

**结果：PASS。**

## 5　验收者新增联合负例（验收任务 4/5/6/8）

探针：`docs/testing/vh08c-evidence/probes/vh08c-independent-joint.test.mjs`（9 例，全部 PASS，见 logs/probes-default-tz.log 与时区矩阵）。均为实施者 8 例之外的交互，被测为真实生产入口字节：

| 编号 | 交互 | 生产入口 | 关键断言 |
|---|---|---|---|
| J1 | T12-A 式撤权（transport/owner 解绑）× S11 静默结束后 outbox 补发 | qq-owner-bridge.flushProactive → qq-proactive-outbox.flushProactive（resolveSender 动态解析） | 静默+撤权期间 0 发送；静默结束但撤权仍在 → transport-unavailable、3 条挂起不补发；重绑后逐条出队（1→冷却 0→冷却结束 1），发送时 owner 绑定正确 |
| J2 | B站 dmOwnerUid **配置级**撤权在途 × QQ 撤权同时发生 | owner-dm-agent.processMessage turnCurrent（sameAccount && live dmOwnerUid===uid） | 模型期双撤权 → skipped=account-changed、writeOutcome=not-attempted、0 发送 0 投影；QQ 闸门同时关闭；恢复互不依赖；旧 UID 来信 handled=false |
| J2b | 写入已派发后主人 UID 撤销 | 同上 + executeWrite 结算 | 已确认写入如实 confirmed，不发送不投影，经历投影只绑原账号 tag |
| J3 | processMessages 多 burst 绑定中断 | owner-dm-agent.processMessages（一次 captureAccount，逐组 sameAccount 中断） | 首组思考期切号 → 仅 1 组结果、第二组不以旧绑定处理；新调用按新绑定（tag B/epoch 2）独立恢复 |
| J4 | runOwnerDmAction MCP 等待期切号 × QQ 同时撤权 | index.js runOwnerDmAction 真实字节 vm 切片；call 桩按生产纪律在派发点复核 isCurrent/beforeDispatch | wire 拒绝 → 0 派发 notAttempted；QQ 恢复不复活旧代次回合；新代次回合 1 派发 ok |
| J4b | admitted 后切号+回执丢失；social lane 等待期切号 | 同上 | 已发起未知 → uncertain 且 notAttempted≠true、1 派发；lane 后私信 0 派发 notAttempted |
| J5 | S11 回忆决策期 × B站代次切换 × 跨入静默边界 | emotion-recall.tick（真实字节）automaticSession.capture/isCurrent + 发送前 allowedHours 复核 | 双闸门 → session-integration-paused、calls=['decision']、0 发送；新代次次日窗口内单次分享，随后不补推 |
| J6 | 迟到发送确认跨过静默结束边界（06:59:59.999 发起 → 07:00:00.500 确认） | emotion-recall.tick + sendMain 实际确认 | 在途按实际确认结算（characterization）；此后 quiet-hours 0 新发起 0 模型调用；次日新候选单次分享、旧候选不重发、日额度内不补推 |
| J8 | 撤权后 Life 跟踪闸门 × 管理员电脑权限分离 | ChatBridge._isLifeTrackedChat/_lifeTrackUser/_lifePromptContext + resolveSessionAuthority/resolveToolTier | 主人移出 adminUsers → 私聊不再跟踪、新回合不入队、prompt 上下文空；其他管理员电脑权限保留；群跟踪（公开语境）不受影响；陌生人私聊始终不跟踪；恢复后立即恢复跟踪 |

**权限区别结论（任务 6）：** QQ 管理员资格（adminUsers → resolveToolTier='admin'）与 Life 主人私密身份（lifeOwnerQQ ∈ adminUsers 才成立）独立裁决；B站主人写权限另由 dmOwnerUid + actorUid + 账号代次核验。三域无共享"允许"开关，跨渠道不串扰（J2/J4/J8 + 实施者联合 7 复验）。未发现跨渠道身份或状态串扰。

**安静时段结论（任务 5）：** 跨午夜（22:00–07:00 左闭右开）、开始/结束边界整点与 ±1ms、模型思考期跨入静默（含精确 07:00:00 边界）均在发送前拦截且窗口外 0 模型调用；静默结束后按冷却/日额度逐条出队，无集中补推（J1/J5/J6 + S11 专项 + 实施者联合 4/5/6）。迟到确认的在途结算被如实记录为 characterization（见 §10）。

**结果：PASS（9/9）。**

## 6　多时区真实偏移验证（验收任务 7）

探针 `tz-offset-probe.mjs` 在每组测试运行前断言进程真实 `getTimezoneOffset()`；`run-tz-matrix.mjs` 逐组运行 S11 文件 + 实施者联合文件 + 验收者探针（13+8+9=30 例）。

| TZ（CRT 等效串） | 预期偏移 | 实测偏移 | 本地正午样本 | 测试 |
|---|---|---|---|---|
| UTC0 | 0 | **0** | Thu Dec 31 2026 12:00 GMT+0000 | 30/30 PASS |
| GMT+8（上海等效） | -480 | **-480** | 12:00 GMT+0800 | 30/30 PASS |
| EST5EDT（纽约 12 月 EST 等效） | 300 | **300** | 12:00 GMT-0500 | 30/30 PASS |
| GMT+14（基里巴斯等效） | -840 | **-840** | 12:00 GMT+1400 | 30/30 PASS |

- **Windows Node 忽略 IANA TZ 名独立确认**：TZ=Asia/Shanghai 与 TZ=America/New_York 下进程 env.TZ 被置空、偏移保持本机默认 -480，不生效；故采用 CRT 等效串并逐组自检真实偏移（与实施者方法一致，独立复现）。
- **原失败复现（证明修复有效）**：C08 独立 worktree 上 S11 跨午夜测试在 TZ=UTC0 下 **FAIL（12/13）**、TZ=GMT+8 下 PASS（13/13）——旧夹具依赖固定 +08:00 偏移换算本地小时；PR #47 改为本地日历构造后组合在 4 组真实偏移下全通过。
- 未为通过 CI 强行固定时区；CI 工作流无 TZ 设置（ci.yml 核对）。

**结果：PASS（4 组 × 30/30，偏移全部真实生效）。**

## 7　联合隔离与异步任务（验收任务 4 补充）

QQ 撤权 × B站切号 × 代次变化 × 异步任务（模型思考、写入派发、沉默续聊、outbox flush、回忆决策、多 burst 批处理）的联合矩阵由实施者 8 例 + 验收者 9 例覆盖：不同身份域各自 fail-closed、互不豁免、互不串扰；已发起写入如实结算（confirmed/unknown），不转给新账号、不盲重试；投影（私密经历/已确认回复）收口于原账号 tag+epoch；热重载/重绑恢复互不依赖。全部 PASS。

## 8　完整 Windows CI 与离线门禁（验收任务 9）

**本地独立复跑（Windows / Node v22.23.4）：**
- `node scripts/check-all.mjs`：语法 203 文件 → 补丁覆盖 → 隐私扫描 → 设计基线锁定检查 → 全量离线测试 **475/475 PASS，73 文件，0 fail / 0 skipped，exit 0**（logs/check-all.log）。与实施者自报一致，独立复现。

**远端 Windows CI 核对（REST API）：**
- run [52885568417](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52885568417)：event=pull_request，head_sha=`04912042…`（精确匹配固定 SHA），run_attempt=1，conclusion=**success**，runner labels=windows-latest。
- job 163724712142 全部步骤 success：Checkout / Setup Node.js 24 / check-all / 固定上游补丁重放与 overlay 比对 / acorn 安装 / AST 提取自检 / XIAOMAN_AST_AUDIT=1 发行图审计 / dependency-inventory artifact 上传。
- PR #54 状态：open、**draft=true**、mergeable_state=clean、base=C08。未合并。

**结果：PASS。**

## 9　发行补丁重放与 AST 架构审计（验收任务 9）

**上游包来源与指纹（独立核验）：** 本机 npm 缓存离线提取固定版本 tarball（`npm pack --offline`），与 registry 元数据指纹精确一致：
- dsh-dafeiyu-life@2.8.7：sha1=`fa24d24791b68743f7103ad8b393104c4c2d96cd`，sha512 integrity MATCH（940 文件包）。
- dsh-onebot-qq@0.12.1：sha1=`698b194de38629ceacbf0fc3fd20a612bbf502f5`，sha512 integrity MATCH（95 文件包）。
- 本地 sha256 记录于 logs/upstream-hashes.log。

**三层补丁重放（`verify-patch-apply.mjs --local-archives`）：**
- Life 2.8.7：**54 文件逐字节 LF 归一一致**；OneBot 0.12.1：**36 文件逐字节 LF 归一一致**。
- identity-memory 运行时核对 PASS（agreement-runtime：受控主会话注册、真实计划锁、重启、修订、撤权、身份交接）；session-rebind 负例 1/1 PASS（迟到的 QQ 输出与脱管 Life 写入不得跨越 Session 交接）。
- 另做**传递重放**（C08 overlay 反推上游态 → 正向应用组合补丁 → 与组合 overlay 比对）：Life 54 / OneBot 36 全 MATCH，证明补丁增量与 overlay 增量自洽（不依赖上游归档的补充证据）。

**AST 架构审计（XIAOMAN_AST_AUDIT=1，acorn 8.15.0 离线安装）：**
- `scripts/ast-audit/verify.mjs`：Acorn 提取夹具 + 图集成夹具 PASS（注释/字符串伪依赖不误报、环可检出、坏语法抛错）；`test/architecture-boundaries.test.mjs` 含"记忆内核→QQ 桥"违规注入样本且被检出（04 册 §7.1.4 检查能发现错误）。
- 发行图：**440 节点 / 1107 边 / unresolved 0** / external 666 / dynamic 4 / cycles 2（与实施者自报一致，独立复现）。
- **forbidden=[]、expandedCycles=[]、boundaryViolations=[]**：变更范围内新增禁止依赖为零，未新增或扩大跨模块循环。
- 现存 2 环均在上游遗留存储模块（cold-state-snapshot / portable-disaster-queue / storage-migration-queue；storage-location / storage-vision-cache-access），**不在组合 12 文件内**，相关字节与 C08 相同，属 C08 继承，非本次引入。
- lexical 与 AST 差异（dynamic import 解析等）均位于上游遗留模块，不在组合文件内；如实记录于 logs/ast-audit.log。

**结果：PASS。**

## 10　发现、characterization 与残余风险（如实记录）

1. **生产回忆装配处于暂停期**：index.js L8985 `createEmotionRecall({paused:true, …})`（"2.6.0: outgoing emotion/recollection outreach suspended until 2.6.1"）。当前生产入口不会发起回忆外发；S11 安静时段闸门在真实模块字节级验证通过，属恢复外发前的防御纵深。回忆 DM 渠道目标为 B站主人私信（bili_send_message），非 QQ。验收结论按模块级 + 装配级事实分别表述，不据此推断生产正在外发。
2. **J6 迟到确认 characterization**：窗口内（06:59:59.999）已发起的单条分享，其平台确认迟到至静默开始后（07:00:00.500）仍按实际确认结算（sent:true）。设计禁止的是静默结束后新发起与集中补推——两者均验证为 0。该在途行为不构成 S11 违规，如实记录供主控知悉。
3. **真实环境未验**：真实 Host / QQ / B站 / 模型 / MCP wire 均未实测；离线 vm 切片与替身（含 session scope 投影桩、call 守卫桩）不等于真实平台验收。针对真实宿主 node_modules 的 `verify-runtime-overlay` 运行时比对未执行（本机无宿主安装）；overlay 一致性已由固定上游发行重放逐字节比对覆盖。
4. **上游遗留 2 环与 308 个未分类模块**：属 C08 继承的历史问题，按 04 册 §7.2 保留在对应任务，不构成本次新增缺陷，也未因此被修复。
5. **网络环境约束**：验收期间 github.com:443 与 registry.npmjs.org 间歇性中断（代理 502/空回复）。处理：git 对象在会话起始网络可用时完整克隆并核对 SHA；API 元数据经备用通道读取；上游包经 npm 离线缓存提取并以 registry 指纹（sha1/sha512）独立核验。未因网络问题伪造任何结果。
6. 实施者本地重建中 2 个签名祖先提交以 refs/replace 回退——本验收使用完整克隆，不存在该约束；组合树与增量不受影响。

## 11　限制遵守与交付

- 未纳入 G3/H06/H07/D06 或其他产品候选（§2 逐文件证明）。
- 未为通过 CI 强行固定时区（§6）；未修改被验候选（工作区仅产生审计生成的未跟踪证据文件，已移入证据包；候选 tree/SHA 不变）；未修改锁定设计（指纹校验通过）。
- 未修改 management/status；未合并、未部署、不放行 T07/T12。
- 无真实 Host/QQ/B站/模型证据，按 L0 如实记录（§10.3）。
- 回退点：固定 C08 `cc63507703268756d1e9bd59f92fba08698e53ba`。
- 证据分支：`acceptance/r4-vh08-c-evidence-20261231`（基于固定候选 HEAD，仅新增本报告与证据包；**非产品分支，不可合入产品/main**）。

## 12　证据索引（证据分支内）

| 文件 | 内容 |
|---|---|
| docs/testing/R4_VH08_C_INDEPENDENT_ACCEPTANCE_20261231.md | 本报告 |
| docs/testing/vh08c-evidence/probes/vh08c-independent-joint.test.mjs | 验收者 9 例联合负例探针 |
| docs/testing/vh08c-evidence/probes/tz-offset-probe.mjs | 时区真实偏移自检 |
| docs/testing/vh08c-evidence/probes/run-tz-matrix.mjs | 4 组时区矩阵运行器 |
| docs/testing/vh08c-evidence/logs/check-all.log | 本地全量门禁 475/475 |
| docs/testing/vh08c-evidence/logs/targeted-negatives.log | 定向负例 56/56 |
| docs/testing/vh08c-evidence/logs/probes-default-tz.log | 验收者探针 9/9（默认时区） |
| docs/testing/vh08c-evidence/logs/tz-matrix-runner.log、evidence-tz-*.log、evidence-tz-matrix-summary.json | 4 组真实偏移 + 30/30 |
| docs/testing/vh08c-evidence/logs/c08-s11-tz-repro.log | C08 原失败 UTC 复现 / GMT+8 通过 |
| docs/testing/vh08c-evidence/logs/upstream-hashes.log | 上游包 sha1/sha512/sha256 核验 |
| docs/testing/vh08c-evidence/logs/patch-replay.log | 三层补丁重放 54/36 + 运行时核对 |
| docs/testing/vh08c-evidence/logs/ast-verify.log、ast-audit.log | AST 自检与发行图审计 |
| docs/testing/vh08c-evidence/logs/dependency-inventory.json、dependency-inventory-ast.json | 词法/AST 依赖清单原始产物 |
| docs/testing/vh08c-evidence/ci-run-52885568417.json | 远端 CI run/job/步骤核对摘要 |
| docs/testing/vh08c-evidence/implementer-report-8241722694.md | 实施者报告评论存档（对照用） |

**最终结论：PR #54 固定 SHA `04912042…` 的 T12-A + T12-B + S11 隔离组合候选，L0 离线范围内限定独立通过。真实平台验收、T07/T12 放行与合并批准均保留给所有者/主控后续决定。**