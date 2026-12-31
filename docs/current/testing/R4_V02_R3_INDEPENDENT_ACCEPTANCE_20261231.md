# R4-V02-R3 独立验收报告（T02 计量工具 D2b 隐私回显修复）

- **结论：PASS（仅限本次 D2b 增量；不宣告 T02/T07 整体通过，不构成合并/部署/外发批准）。** 在固定候选 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec` 上，基线 `6cdab620544446a346b0377aec2de6c55c4c2f5b` 的 D2b 隐私回显问题已独立复现（34/90 直接调用与 CLI 反例回显字段原值）；候选 90 个直接调用 + 90 个 CLI 反例 **0 泄露**，固定错误类别、来源定位、安全 JS 类型名与合法文档解析均保留；此前 18 项独立检查 18/18 通过（基线 17/18，仅 D2b 失败），原五项失败反例 5/5、原四项修复 4/4、C1–C5 控制 5/5；候选与基线在 Token 精度、缺失覆盖、旧格式兼容与真实费用未知语义上的语义快照逐项完全一致；本地完整门禁及固定 SHA 的 Windows CI、发行与 AST 证据均核对通过。
- **范围声明**：本报告只绑定固定候选 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec` 相对基线 `6cdab620544446a346b0377aec2de6c55c4c2f5b` 的 D2b 增量。未修改产品候选、`management/status` 或锁定设计；未合并、未部署、未真实外发；未访问或提交真实凭据、私聊正文；未虚构账单、费用或节省金额。仅供主控评估该增量能否进入后续隔离组合，不代表 T02/T07 整体通过。

## 1. 规则、版本与固定对象核对

| 核对项 | 实测值 |
|---|---|
| 管理规则 | `origin/main` `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51` 的 `AGENTS.md`、开发须知 v2；`origin/management/status` `75b44d062392c8fc4b004bd2e9a5dffd926169aa` 的 R4-D02-R3 / R4-V02-R3 任务卡 |
| 锁定设计 | 候选与基线 `docs/xiaoman/小满-01-总体架构设计.md` blob `8b87958f6ece32057a82e15c7af890ee0e6745ad`、`小满-02-整体任务与验收.md` blob `75aaffc5c27c726ce166f43613b59173701d7937`，均与 `docs/current/design/设计基线锁定记录.md` 的 XM-20261229-A 锁定值一致（设计锁定测试通过）；04 册 blob `bc4e08132316cb94053024abafadac53a4d5a9fa` 与 main 一致；`verify-design-lock`（check-all 内）通过 |
| 关联原文 | 02 册 T02「计量不保留聊天正文或任务机密。未观测到的费用明确标缺失」、§4.3 Token 归集与费用口径；01 册 §10 缺少价格或用量标未知；04 册 T02 观测模块只收脱敏数据；SECURITY 数据/日志/凭据与错误信息不得泄露受限信息条款 |
| 固定候选 | PR #52 head、`refs/pull/52/head`、分支 `codex/r4-d02-r3-safe-diagnostics-20261231`（PR #52 测试分支）均为 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`；PR open / Draft / merged=false；HEAD tree `98d9e322a6924b390d76df453e85af520a3a787c`；直接父提交 = 基线 `6cdab620544446a346b0377aec2de6c55c4c2f5b` |
| 对照基线 | PR #41 head `6cdab620544446a346b0377aec2de6c55c4c2f5b`（独立验收报告固定 SHA `878a93da1711243fa77b3146141fa945b031a41b`，PR #41 原验收评论） |
| 本地环境 | Windows 11 Home China 10.0.26100（真实 NTFS）；隔离 Node `v24.22.3` x64；离线发行包 `dsh-dafeiyu-life@2.8.7.tgz`、`dsh-onebot-qq@0.12.1.tgz`；iso Acorn `8.15.0`（AST 验证后清理）；候选/基线 detached worktree 验证后 `git status` 干净 |
| 远端 CI | Windows 测试 CI（run https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52879106534 ，job https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52879106534/job/163703180530 ）：`pull_request`，`head_sha=f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`，`check-all (windows-latest)` 全部步骤 success，失败 0、重试 0；见 §5 |

## 2. 修改范围核对（任务 1）

`git diff --name-status 6cdab62..f74bc6c` 仅 3 个文件、101 行新增 / 9 行删除，与 PR #52 files API 逐文件一致：

- `scripts/t02-metering-compare.mjs`（+11/−8）：删除 `safeEcho` 及其数字/`^[A-Za-z0-9._-]{1,64}$` 原样回显分支，新增 `safeDiagnosticType`（仅 `null`/`array`/`typeof` 固定枚举），四处语义校验诊断改为固定占位文案 + 安全类型名；仍保留固定错误类别、来源定位、已知白名单 `kind` 值与期望版本常量。
- `test/t02-metering-compare.test.mjs`（+5/−1）：旧断言不再要求回显 `unknown-metering-export`，改为固定类别并断言 Error.message 与 CLI stderr 均不含原值。
- `test/t02-r4-d02-metering-integrity.test.mjs`（+85）：新增 R4-D02-R3 D2b 专项测试。

**未扩展边界**：`overlay/`、`patches/`、`.github/`、`scripts/ast-audit/` 变更数均为 **0**；无新增依赖、运行时调用、模型策略、Token 统计口径、费用/账单逻辑、锁定设计或 `management/status` 改动；脚本 diff 仅涉及诊断函数与错误文案，未改 `adaptQqRow`、`adaptLifeRow`、聚合、去重、覆盖、保留边界或费用输出。

## 3. 基线 D2b 复现与独立隐私探针（任务 2–5）

探针 `docs/current/testing/r4-v02-r3-evidence/probes/d2b-privacy-probe.mjs`（独立编写，不复用开发者测试逻辑）：

- 5 个语义校验入口（未知 `kind`、已知 `kind` 错 `schema`、已知 `kind` 错 `version`、无 `kind` 错 `schema`、无 `kind` 错 `version`）× 18 类取值（ASCII 合成令牌、短标识符 `Ab7-x.9`、196 字符长文本、64/65 字符边界标识符、中文私密文本、Unicode/emoji、13 位有限数字、含秘密对象、含秘密数组、布尔、null、换行/引号/ANSI、空串、空白串、`__proto__`/`constructor`/`toString`）= **90 个直接调用反例 + 90 个 CLI 反例**。
- **基线 `6cdab62` 复现**：90 个直接反例中 **34 个**在 `Error.message` 回显原值，CLI stderr 同样 **34 个**回显；泄露类别为 ASCII 令牌 5、短标识符 5、64 字符边界 5、`__proto__`/`constructor`/`toString` 各 5、数字 4（未知 `kind` 非字符串走固定「kind 不是字符串」分支）。旧 `safeEcho` 对匹配标识符形状或有限数字直接 `String(value)` 是根因。
- **候选 `f74bc6c` 结果：8/8 PASS，直接泄露 0/90、CLI 泄露 0/90**：
  - `Error.message` 与 CLI stderr/stdout 均不含任何不可信字段原值、对象/数组序列化文本或 `[object Object]`；CLI 均退出码 2、stdout 为空。
  - 固定类别保留：`不支持的计量文档 kind` / `不支持的计量文档版本` / `kind 不是字符串`；同时保留 `sourceName` 来源定位、字段名（`schema`/`version`）、已知白名单 `kind`、`期望 1`、`缺少 schema/version（期望 1）` 与安全 JS 类型名。
  - 同字段同 JS 类型的不同长度/字符集/内容/原型键名取值产生**逐字节相同**的诊断文本（7 组等价对全部相等），证明诊断不依赖长度或字符集。
  - 10 类合法文档（Life/QQ JSON、`schema`/`version` 字段、无 `kind` 版本 1、JSON 数组、JSONL、`samples`、单 `coverage` 对象、BOM）全部仍可正常解析。
  - 代码核对：`kind=${parsed.kind}` 仅出现在已通过 `own(SUPPORTED_JSON_KINDS, parsed.kind)` 白名单校验之后，仅可能为两个已知固定值；其余语义错误路径不回显 `kind`/`schema`/`version` 原值。

## 4. 历史检查、原反例/修复与语义回归（任务 6–7）

| 检查 | 基线 `6cdab62` | 候选 `f74bc6c` | 证据 |
|---|---|---|---|
| 原 18 项独立检查（复用原验收脚本） | 17 PASS / 1 FAIL（仅 D2b） | **18/18 PASS** | `results/prior18-baseline.json`、`results/prior18-candidate.json` |
| 原五项失败反例 `defect-repro.test.mjs` | 5/5 PASS | **5/5 PASS** | `results/defect-repro-candidate.txt`（D1a/D1b/D2/D3/D4） |
| 原四项修复 `red-before.mjs` | 4/4 fixed | **4/4 fixed** | `results/red-before-*.json` |
| 原控制检查 `verify-controls.mjs`（仅替换目标工作树路径） | 5/5 PASS | **C1–C5 5/5 PASS** | `results/controls-*.json`；含真实 meter 轮转→CLI 导出→CLI 对照、真实 NTFS rename 拒读、真实 pinned Life writer 写入 4000 条触发轮转（保留 1938 条、淘汰 2062 条、跨账号泄露 0、目标保持 unknown） |
| 语义快照（候选 vs 基线） | — | **逐字段完全一致** | `results/semantics-equality.json`、`results/semantics-*.json` |

语义快照覆盖：四分量与 total 精确整数、`9007199254740900` 精确求和、求和溢出时 `complete=false` 且合计 `null`、缓存缺失保持 `null` 并记 `field-usage-incomplete`、`totalTokens` 与分量不一致时 `deterministic=false`/`total-usage-inconsistent` 且目标未知、精确旧格式（无 `schemaVersion`/`usageStatus`/`invocationId` 且 `tokenUsage:'not-reported'`）兼容映射 `usage-not-reported` + `legacyFormat=true`、v2/v3 接受而未知版本拒绝、缺身份重复不产生确定差值、保留窗口/覆盖缺口不宣称完整目标、费用恒为 `{value:null,status:'unknown-not-estimated'}`、节省恒为 `{value:null,status:'unknown-no-billing-evidence'}`；未估算任何价格、账单或节省金额。

## 5. 完整门禁与固定 SHA 远端证据（任务 8）

**本地（候选 detached worktree，Node `v24.22.3`）**

- `node scripts/check-all.mjs`：**退出 0，全部门禁通过**。语法检查 192 文件；发行补丁覆盖 Life 53 文件 / OneBot 36 文件；隐私扫描 268 文本文件通过；设计基线锁定通过；离线测试 68 个文件 **448/448 PASS**。
- `node scripts/verify-patch-apply.mjs --local-archives <offline>`：**退出 0**；`dsh-dafeiyu-life@2.8.7` 54 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；agreement-runtime、memory-runtime 通过；`architecture-boundaries []`；`dependency-inventory {"nodes":440,"edges":1106,"unresolved":0,"external":670,"dynamic":6}`。
- AST 门禁（隔离 Acorn `8.15.0`）：`node scripts/ast-audit/verify.mjs` 两组夹具通过；`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <offline>` **退出 0**；`ast-inventory {"nodes":440,"edges":1107,"unresolved":0,"external":669,"dynamic":4,"cycles":2}`；`ast-regressions {"forbidden":[],"expandedCycles":[]}`。验证后清理临时 `node_modules` 与生成的 `dependency-inventory*.json`，`git status` 干净。

**远端（固定候选 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`）**

- Windows 测试 CI run：https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52879106534 ，测试 job：https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52879106534/job/163703180530 。`head_sha` 精确等于固定候选，`status=completed`、`conclusion=success`、attempt 1；9 个业务步骤全部 success（check-all、pinned 补丁重放对比 overlay、隔离安装 AST parser、AST 提取夹具、AST 依赖图审计、依赖清单产物）。
- 日志确认 CI checkout 为 GitHub PR 临时 merge test commit `2412df9426b55888d087a184ffa3952bdbcf2c50`，其 tree `98d9e322a6924b390d76df453e85af520a3a787c` 与固定候选 tree **完全相同**，父提交为基线 `6cdab62` 与候选 `f74bc6c`，内容无差异；不是正式合并。
- CI 环境 Windows runner + Node `v24.24.0` + npm `11.21.3`；日志显示 check-all 192 文件、68 测试文件 **448/448**、补丁覆盖 Life 53/OneBot 36、design lock 通过、发行包 Life 54/OneBot 36 逐字节一致、AST 夹具通过、`ast-inventory` 440 节点/1107 边/0 unresolved/4 dynamic/2 cycles、`forbidden=[]`、`expandedCycles=[]`。
- 发行依赖产物（Windows 测试 CI 产物）：https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52879106534/artifacts/18293787949 （73782 B），下载 zip 实测 SHA-256 `210e24cf70dffba22004a860df9383eb53fbd97b841f4468f39f0a4754f16b1a` 与 API digest 及 CI 日志上传摘要一致；包内含 `dependency-inventory.json` 与 `dependency-inventory-ast.json`。

## 6. 残余风险、边界与未执行事项

1. **仅增量通过**：本结论只覆盖 D2b 隐私回显修复及固定候选；T02 前置 T01 仍为部分完成，真实账单/渠道未证，T07 仍未放行；未验证任何后续隔离组合。主控需另行评估增量进入后续组合。
2. **真实费用与渠道未证**：真实供应商账单、费率、缓存计费口径、真实 provider/QQ/Life 端到端与节省金额均未验证；费用与节省金额保持 `null/未知`，本报告不产生任何金额数字。
3. **未读取真实运行数据**：本轮遵守隐私与最小接触限制，未重新读取本机真实 Life 调用日志或真实 QQ 前台账本；旧格式兼容性由精确合成旧格式、真实 pinned writer 隔离轮转与 448 项离线测试验证，上一轮真实日志抽查结论不继承。
4. **诊断边界说明**：按设计保留 `sourceName`/文件名与已知白名单 `kind` 值作为定位信息；若调用方把敏感内容放入文件名，文件名仍会出现在来源定位中（既有诊断约定，非 D2b 的 `kind`/`schema`/`version` 字段回显）。若后续要求文件名也脱敏，需另立范围与兼容性评估。
5. **未执行**：真实 Windows NTFS ACL 等效实测、真实跨进程锁竞争、真实模型/QQ/平台端到端会话、T14 体验配对、长时间连续运行、合并/部署/真实外发。未修改 `management/status`、候选分支或锁定设计。

## 7. 交付物与复现

- 本报告：`docs/current/testing/R4_V02_R3_INDEPENDENT_ACCEPTANCE_20261231.md`
- 探针与结果：`docs/current/testing/r4-v02-r3-evidence/`（含说明、两个独立探针、基线与候选结果 JSON、门禁摘要、固定 SHA CI 元数据核对 JSON；均不含真实凭据、私聊正文或本机真实账号日志）
- 复现命令（在对应固定候选/基线 detached worktree，以 Node 24 运行）：
  - `node <evidence>/probes/d2b-privacy-probe.mjs <worktree> <out.json>`
  - `node <evidence>/probes/semantics-regression-probe.mjs <worktree> <out.json>`
  - `node <prior-v02r2-evidence>/independent-verify.mjs <worktree> <out.json>`（原 18 项脚本，未修改）
  - 原反例/修复/控制脚本分别以 `TARGET_WT`、`WT_DIR`/`WT_LABEL` 及仅替换目标工作树路径的副本运行
  - `node scripts/check-all.mjs`；`node scripts/verify-patch-apply.mjs --local-archives <offline>`；安装隔离 Acorn `8.15.0` 后 `node scripts/ast-audit/verify.mjs` 与 `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <offline>`
