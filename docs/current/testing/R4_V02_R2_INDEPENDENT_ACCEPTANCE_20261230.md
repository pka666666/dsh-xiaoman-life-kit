# R4-V02-R2 独立验收报告（T02 计量完整性返工候选）

- **结论：限定通过（附 1 项残余隐私诊断回显观察，不宣告 T02/T07 完成）。** 在固定候选 `6cdab620544446a346b0377aec2de6c55c4c2f5b` 上，原 R4-V02 五项失败反例全部独立复现为已修复；原 PR #32 四项已验证修复无回归；解析错误不回显私密原文；缺身份/未知 schema/旧格式兼容、轮转、覆盖完整性、去重与确定性反例通过；全量门禁与发行补丁一致性通过。
- **残余观察（主控裁定是否接受或极小后续修正）**：`parseDocument` 的**语义校验**错误（非 JSON 解析错误）仍会回显长度 ≤64 且仅含字母数字/`._-` 的 `kind` 或 `schema/version` 字段值；独立探针 `D2b` 确认含 `s3cr3t_value` 的该字段会出现在 `Error.message`/stderr。JSON/JSONL/证明文件的解析错误已完全不回显原文。
- **范围声明**：本报告只绑定固定候选 `6cdab620544446a346b0377aec2de6c55c4c2f5b` 与 PR #41 的增量返工范围。未修改候选、`management/status`、锁定设计；未合并、未部署、未真实外发、未修改运行时模型策略；不宣告 T02 或 T07 整体完成，不伪造真实账单、价格或节省金额。

## 1. 固定版本、基线与修改范围

| 核对项 | 实测值 |
|---|---|
| 任务规则 | 最新 `origin/main` `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51` 的管理 v2 文档；`origin/management/status` `450f476fc806d2c2300adbf2009a3e2ca3cd1969` 的 R4-V02-R2 任务卡；V02 原退回报告 PR #32 评论（评论编号见任务卡/PR） |
| 固定候选 HEAD | `6cdab620544446a346b0377aec2de6c55c4c2f5b`（PR #41 head、PR #41 源分支 `codex/r4-d02-metering-integrity`（分支日期后缀从略）、`refs/pull/41/head` 三处一致；open / Draft / merged=false） |
| 对照基线 | PR #32 候选 `2b6a1e2629e01cd1bb6526c5f731065ba949ea44`（PR #41 base，`6cdab62` 的直接父提交）；PR #30 基线 `9fead531dc91ac33ab5c649fd54c8309ebe8bd0d` |
| 锁定设计完整性 | 候选树 `docs/xiaoman/小满-01-总体架构设计.md` blob `8b87958f6ece32057a82e15c7af890ee0e6745ad`、`小满-02-整体任务与验收.md` blob `75aaffc5c27c726ce166f43613b59173701d7937`，与 XM 锁定批次（原记录日期 2026-12-29）一致；04 册 blob 与 main 一致；`verify-design-lock` 通过 |
| 实际修改范围 | 相对 `2b6a1e2` 仅 6 个文件、+282/−32：`scripts/t02-metering-compare.mjs`、`scripts/t02-life-journal-export.mjs`、4 个测试文件；**0** overlay / 发行补丁 / 运行时 / 设计 / 状态文件改动 |
| 本地环境 | Windows win32（真实 NTFS），隔离 Node `v24.22.3`；离线发行包 `dsh-dafeiyu-life@2.8.7`、`dsh-onebot-qq@0.12.1`；独立 detached worktree 验证，验证后 `git status` 干净 |
| 远端 CI | run `52767867004`（https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52767867004），`head_sha=6cdab62…`，`windows-latest` + Node 24，**全部步骤 success**（含离线测试、pinned 补丁重放、Acorn AST 提取与 AST 依赖图审计） |

## 2. 执行命令与结果

所有命令在候选 detached worktree 以 Node v24.22.3 执行（作者独立脚本，不复用开发者测试结论）：

1. 开发者专项测试（辅助确认）：`node --test test/t02-r4-d02-metering-integrity.test.mjs test/t02-retained-evidence-integrity.test.mjs test/t02-life-journal-export.test.mjs test/t02-metering-compare.test.mjs test/t02-foreground-ledger.test.mjs` → **35/35 PASS**。
2. 独立验证脚本 `docs/current/testing/r4-v02-r2-evidence/independent-verify.mjs <worktree> <out.json>`：
   - 候选：**18 项中 17 PASS / 1 残余隐私探针 D2b FAIL**；完整明细见同目录 `candidate-results.json`。
   - 对照 V02 `2b6a1e2`：**7 PASS / 11 FAIL**（D1a、D1b、D1b-cache、D2、D2b、D3、D4、P3、N2、N3、N4 失败），证明原五项反例可复现且候选确有增量修复；明细见 `v02-results.json`。
3. 全量门禁：`node scripts/check-all.mjs` → **4/4 门禁通过**：语法 192 文件、发行补丁覆盖、隐私扫描、设计基线锁；**68 个测试文件 447/447 PASS**（`evidence-check-all.log`，退出码 0）。
4. 发行一致性：`node scripts/verify-patch-apply.mjs --local-archives <offline-archives>` → 退出码 0；`dsh-dafeiyu-life@2.8.7` 54 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；`architecture-boundaries []`、`architecture-regressions` 无新增（`evidence-verify-patch.log`）。
5. AST 发行门禁（本地安装隔离 Acorn 8.15.0 后执行，随后清理）：`node scripts/ast-audit/verify.mjs` → Acorn 提取/图集成夹具通过；`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <offline-archives>` → 退出码 0，`ast-regressions {"forbidden":[],"expandedCycles":[]}`（`evidence-verify-patch-ast.log`）。
6. 真实旧日志只读兼容抽查 `real-log-readonly.mjs`（不输出 tag、原始行或正文，仅聚合；路径不落库）：当前本机 Life 备用目录可导出 **1,409 行**，`invalidRecords=0`，其中旧格式（缺 `invocationId`/无版本）1,128 行、已观测 281 行；`targetTotal.completeCoverage=false`、`cost.status=unknown-not-estimated`；候选与 V02 导出均成功（`real-log-candidate.json` / `real-log-v02.json`）。本机未发现 QQ 前台保留账本文件，故真实 QQ 账本**未执行**，不以合成数据冒充。

## 3. 七项任务逐项结论

| # | 任务项 | 结论 | 独立证据 |
|---|---|---|---|
| 1 | 原 V02 五项失败反例 | **PASS（候选 5/5 修复；V02 对照 0/5）** | **D1a**：Life `totalTokens:500` vs 分量和 7，V02 导出 `totalTokens=500`，候选中止导出且错误信息不含数值 `500`。**D1b**：V02 `deterministic=true`、`observedUsage.totalTokens=500`、`targetTotal.completeCoverage=true/value=500`，候选 `deterministic=false`、`observed` 全 null、`targetTotal unknown`、reasons 含 `total-usage-inconsistent`，diff 为 `inconclusive` 且差值为 null。**D2**：V02 JSONL 解析错误 stderr/Error.message 回显 `s3cr3t_val` 原文片段，候选所有解析路径（JSONL/数组/对象回退/proof/两个导出器）固定诊断且退出码 2、stdout 空。**D3**：V02 缺 `invocationId` 1→2 行得到 `status=comparable, deterministic=true, totalTokens delta=7`；候选两侧 `identityMissingRecords=1/2`、`deterministic=false`、所有差值与目标值 null、reasons 含 `record-identity-missing`。**D4**：V02 静默接受 `schemaVersion:999` 并接受 `1/0/4/-1/"3"/null`；候选 adapter 返回 `unsupported-schema-version`、聚合计入 `invalidRecords=1`、导出拒绝且信息不含 `999` |
| 2 | 原有四项修复回归 | **PASS（4/4）** | **F1**：QQ 坏行、错账号、usage 总量不一致、空账本均抛错不静默丢弃。**F2**：QQ/Life 嵌套 `PRIVATE_CANARY` 及额外键不进入导出 JSON、对照 JSON/表格；`usage`/`tokenUsage` 仅保留白名单字段。**F3**：有界导出与旧 `evidence` 元数据均带 retained 边界，`targetTotal.completeCoverage=false`、`value=null`、`cost={value:null,status:'unknown-not-estimated'}`。**F4**：QQ 同 writer/sample 跨账号 `uniqueSamples=2,total=22`；同账号重复仍去重 `unique=1`；tagged+旧无 tag 混合 `deterministic=false,total=null`；Life 同 invocationId 跨账号不去重 `unique=2,total=14` |
| 3 | 解析错误是否回显私密信息 | **PASS（解析错误）；残留观察 D2b（语义校验）** | 4 类坏 JSON/JSONL 输入 + CLI stderr + proof 文件 + Life/QQ 导出器坏行：中文私密串 `秘密约会地点在巴黎`、短 token `s3cr3t_value`、`Unexpected token` 均不出现。**残余 D2b**：合法 JSON 但 `kind`/`schema`/`version` 为不可信 ASCII 串（如 `s3cr3t_value`）时，`parseDocument` 4 个探针全部在 Error.message 回显该字段值；走 CLI 会进入 stderr。属校验诊断而非原生 JSON 解析片段，但仍是未信任字段回显，建议改为固定占位或仅输出类型/长度。 |
| 4 | provider 真实 Token 统计口径与缓存统计 | **PASS（契约口径）；真实账单/真实 provider 未证** | 代码/文档核对：`host-model-call.mjs` `usageSnapshot` 仅保留 `inputTokens/cacheReadTokens/cacheWriteTokens/outputTokens/totalTokens`；`docs/TOKEN_COST_OBSERVABILITY_PLAN.md` §2/§9 与 `docs/T02_METERING_AUDIT_20261230.md` 定义 `inputTokens` 为未缓存输入、cache read/write 与 input 互斥、reasoning 属 output 子集不重复计、total 为权威总量或四分量齐全时重建。独立 P2：cache 读 3/写 2/input 10/output 4/total 19 被分字段保留且完整；cache 缺失保持 null、计 `field-usage-incomplete`、目标不完整。独立 P3：真实 `createModelInvocationJournal` 原样保留供应商权威 `totalTokens=9`（分量和 4）并在磁盘落 `schemaVersion:3`，候选消费端标 `usageInconsistent` 并拒绝导出——这是 fail-closed 策略，比“仅标记不一致样本”更保守；当前本机真实日志 281 条已观测无此不一致（导出 0 失败）。真实供应商字段完整性、缓存字段是否总提供、真实账单/费率仍未验证，**未计算任何费用或节省金额** |
| 5 | 缺身份重复、未知 schema、旧版本兼容 | **PASS** | D3 缺身份重复不再产生确定差值；带稳定 `invocationId` 重复仍去重且确定；未知版本 999/1/0/4/-1/字符串/null 全部拒绝且导出不泄露值；v2/v3 已知版本正常；精确旧格式（无 schema/usageStatus/invocationId 且 `tokenUsage:'not-reported'`）映射 `usage-not-reported` 并保留 `legacyFormat=true`；真实旧日志 1,128 条旧行只读导出兼容 |
| 6 | 补充轮转/覆盖/去重/确定性反例 | **PASS** | **P1**：真实 Life writer 写入 4,000 条触发真实 512KB 轮转，目录仅 `<tag>.jsonl` 与 `.old` 两文件，导出仅保留 1,087 条（2,913 条被淘汰），目标 unknown 且带 retained 边界，费用 null。**N1**：读取期间真实改写当前文件触发 `readRetainedSnapshot` 拒绝而非拼接。**N2**：coverage 缺口、invalid、unparsed、仅无效样本、legacy retained 文档均阻断完整目标（`no-samples` 等）。**N3**：重复去重、同键冲突不计入、大小写 UUID 归一、缺 scope/身份使确定性 false。**N4**：缺身份/总量不一致/冲突均不产生确定数值差值；仅无效样本时 observed 与 target 均 null |
| 7 | 不完整数据是否错误产生确定用量差值 | **PASS（限定）；语义边界已记录** | 缺身份、总量不一致、冲突、缺去重 scope 均使 `deterministic=false` 且 observed/target/diff 数值为 null（N4）。覆盖缺口/无效记录/未解析行/保留窗口均使 `targetTotal.completeCoverage=false`。**边界说明**：按既有设计（见 `test/t02-metering-compare.test.mjs` 被拒样本用例），无效记录被排除出有效 observed 子集但仍报告 `invalidRecords` 差值，组内 `deterministic` 仍可为 true、`observedUsage` 仅代表有效已观测样本子集，不能当作完整总量或节省；`targetTotal` 始终 unknown。若主控要求“任何无效记录出现时连 observed diff 也必须 inconclusive”，需另立口径变更，不属本候选回归 |

## 4. 残余、未执行与不继承结论

1. **残余隐私诊断回显 D2b（建议主控裁定/小修）**：`scripts/t02-metering-compare.mjs` `safeEcho()` 对匹配 `^[A-Za-z0-9._-]{1,64}$` 的字符串原样回显，用于未知 `kind` 与错误 `schema/version`。虽然不再是 V02 的原生 `SyntaxError.message` 原文片段泄漏，仍可能把传入文档中的 ASCII 令牌回显到 `Error.message`/stderr。建议改为固定占位（如 `(不支持的值)`）或仅报告类型/长度，不输出字段值。
2. **权威 total 口径策略偏保守**：真实 writer 保留供应商 `totalTokens` 与分量不一致的行（既有 `fg-token-observability-acceptance` 亦覆盖权威 total 优先），候选导出器将其视为计量结构非法并拒绝整份日志、聚合器将整组 observed 置未知。离线 fail-closed 安全，但若真实供应商存在系统性“总量含额外口径”差异，可能使真实日志全部被拒；当前本机真实旧日志未观察到该情况。真实 provider 账单/价格/节省金额**未验证、未估算**。
3. **未执行**：真实模型/QQ/平台端到端会话、真实供应商账单核对、真实 QQ 前台账本（本机无文件）、真实跨进程锁竞争、Windows NTFS ACL 等效实测、T14 体验配对。本报告不继承 V02 或任何其它候选的结论。
4. **不宣告完成/不授权**：未修改候选分支、`management/status` 或锁定设计；不批准合并、部署、真实外发；不宣告 T02、T07 或任何组合候选整体通过。报告与可复现证据位于独立证据分支 `codex/r4-v02-r2-acceptance`（日期后缀从略，见远端分支/SHA）（基于 main 的文档/证据增量，不是产品代码候选）。
