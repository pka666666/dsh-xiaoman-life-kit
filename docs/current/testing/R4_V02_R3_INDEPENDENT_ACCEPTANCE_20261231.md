# R4-V02-R3 独立验收报告（T02 计量工具 D2b 隐私回显修复）

- **结论：PASS（仅就该固定增量的独立复验通过；允许主控评估是否进入后续隔离组合，不代表 T02/T07 整体通过）。** 在固定候选 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec` 上：候选相对固定基线 `6cdab620544446a346b0377aec2de6c55c4c2f5b` 仅改动获准的 3 个文件（1 个提交，+101/−9），未触碰运行时、计量口径、发行补丁、锁定设计或状态；基线 D2b 隐私回显独立复现为 RED；候选对不可信 `kind`/`schema`/`version` 的 `Error.message` 与 CLI stderr 均不回显原值；固定错误类别与正常诊断能力保留，合法计量文档解析及对照输出与基线一致；此前独立 18 项、原五项失败反例、原四项修复全部复验通过；Token 精度、缺失覆盖、旧格式兼容与费用未知语义未改变；本地发行/AST 与固定 SHA 的 Windows CI 证据一致。
- **范围声明**：本报告只绑定固定候选 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`、对照基线 `6cdab620544446a346b0377aec2de6c55c4c2f5b` 及 R4-V02-R3 增量复验范围。未修改候选、`management/status` 或锁定设计；未合并、未部署、未真实外发；不宣告 T02、T07 或任何组合整体通过；不计算或虚构真实账单、费率或节省金额。

## 1. 固定版本、基线与修改范围

| 核对项 | 实测值 |
|---|---|
| 任务规则与任务卡 | 最新 `origin/main` `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51` 的 `AGENTS.md`、`docs/current/management/开发须知.md`、锁定设计 01/02/04；`origin/management/status` `75b44d062392c8fc4b004bd2e9a5dffd926169aa` 的 R4-V02-R3 / R4-D02-R3 任务卡；原独立验收测试评论 PR #41 comment `8225014187` |
| 固定候选 HEAD | `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`（PR #52 head、测试验收分支 `codex/r4-d02-r3-safe-diagnostics-20261231`、`refs/pull/52/head` 三处一致；open / Draft / merged=false；仅 1 个提交） |
| 对照基线 | PR #41 HEAD `6cdab620544446a346b0377aec2de6c55c4c2f5b`（PR #52 base）；另以 V02 `2b6a1e2629e01cd1bb6526c5f731065ba949ea44` 作原失败对照 |
| 候选树 / 基线树 | `98d9e322a6924b390d76df453e85af520a3a787c` / `ad6dbec19d84affded949e44cce24941dddad8bf` |
| 锁定设计完整性 | 候选树 `docs/xiaoman/小满-01-总体架构设计.md` blob `8b87958f6ece32057a82e15c7af890ee0e6745ad`、`小满-02-整体任务与验收.md` blob `75aaffc5c27c726ce166f43613b59173701d7937`，与锁定记录一致；`verify-design-lock` 通过 |
| 实际修改范围 | 相对 `6cdab62` 仅 3 个文件、+101/−9：`scripts/t02-metering-compare.mjs`（+11/−8）、`test/t02-metering-compare.test.mjs`（+5/−1）、`test/t02-r4-d02-metering-integrity.test.mjs`（+85/−0）；**0** 运行时/overlay/发行补丁/计量口径/设计/状态文件改动 |
| 本地环境 | Windows win32（真实 NTFS），独立 Node `v24.22.3`，Git `2.55.0.windows.3`，PowerShell 7.6.4；detached worktree 验证，验证后 `git status` 干净 |
| 远端 CI 测试 | run `52879106534`（https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52879106534），`head_sha=f74bc6c…`，`windows-latest` + Node 24，**全部步骤 success**；日志实测 `check-all` 448/448、补丁重放、Acorn AST 提取与释放依赖图 AST 审计全部通过；artifact `dependency-inventory`（id 18293787949）已下载核对 |

## 2. 执行命令与结果

全部在候选/基线 detached worktree 以 Node v24.22.3 由独立验收者执行（不以实施者自验代替）：

1. 新增独立探针 `r4-v02-r3-probe.mjs <candidate> <baseline> <out.json>`：候选 **15/15 PASS**（C1–C14 候选检查 + B1 基线 RED 确认）；基线 B1 复现原始 4 探针全部回显、短标识符与数字回显（RED）。明细见 `r4-v02-r3-evidence/r4-v02-r3-probe-results.json`。
2. 复用并独立重跑原 R4-V02-R2 独立探针 `independent-verify-v02-r2.mjs`（未改逻辑）：
   - 候选 `f74bc6c`：**18/18 PASS**（含 D2b）；明细 `candidate-v02r2-harness-results.json`。
   - 基线 `6cdab62`：**17/18 PASS，D2b FAIL**（4 个语义探针均回显 `s3cr3t_value`）；明细 `base-v02r2-harness-results.json`。
   - V02 `2b6a1e2`：**7 PASS / 11 FAIL**（D1a、D1b、D1b-cache、D2、D2b、D3、D4、P3、N2、N3、N4 失败，复现原五项失败反例）；明细 `v02-v02r2-harness-results.json`。
3. 开发者 T02 定向测试（辅助确认）：`node --test` 5 个 T02 测试文件 → **36/36 PASS**。
4. 完整门禁 `node scripts/check-all.mjs`：语法 192 文件、发行补丁覆盖、隐私扫描、设计基线锁全部通过；68 个测试文件 **447/448 PASS**，仅 `test/qq-arch-upgrade.test.mjs:956`（Windows 符号链接 EBADF）失败。该失败在 PR #41 基线上同样稳定复现（候选与基线各重复 3 次均 17/18，同一测试失败），为本地环境符号链接能力差异，与候选 3 文件改动无关；固定 SHA 的 Windows CI 实测 **448/448 PASS**。
5. 发行一致性（离线 pinned archives）：`node scripts/verify-patch-apply.mjs --local-archives <offline>` → 退出码 0；`dsh-dafeiyu-life@2.8.7` 54 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；`architecture-boundaries []`。
6. AST 门禁（隔离 Acorn 8.15.0）：`node scripts/ast-audit/verify.mjs` → 提取/图集成夹具通过；`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <offline>` → 退出码 0，`ast-regressions {"forbidden":[],"expandedCycles":[]}`、`architecture-boundaries []`；验证后清理临时 `node_modules` 与生成文件，工作区干净。
7. 固定 SHA 测试 CI 日志与 artifact：run `52879106534` 作业 `check-all (windows-latest)` 全部步骤 success；日志确认 `check-all` 448/448、补丁重放通过、`[ast-audit]` 两项通过、`ast-regressions` 为空、`architecture-boundaries []`；下载 artifact `dependency-inventory` 校验两文件 SHA-256：`dependency-inventory.json` `71937B99BC521C86C85EF32F21E9933AB6C9A6A645F6D86F59003E20B3EEAF29`、`dependency-inventory-ast.json` `9AABBFE4A08D790B1470A3E4C0C903784FFE12F8702BE660BD7F8F65558E30FF`（完整汇总见 `gate-summary.json`）。
8. 汇总证据见 `r4-v02-r3-evidence/gate-summary.json`。

## 3. 验收任务逐项结论

| # | 任务项 | 结论 | 独立证据 |
|---|---|---|---|
| 1 | 是否仅修改获准三文件、未扩展运行时及计量口径 | **PASS** | `git diff --name-status 6cdab62 f74bc6c` 仅 3 文件（+101/−9），1 个提交；产品代码 diff 仅位于 `scripts/t02-metering-compare.mjs` 的 `safeEcho` 替换与 `parseDocument` 三处语义错误文案，未触及适配器、聚合、对照、格式化、费用或运行时文件；发行补丁/overlay/设计/状态零改动 |
| 2 | 复现基线 D2b 隐私回显问题 | **PASS（基线 RED）** | 基线 `6cdab62` 上原 4 探针（未知 `kind`、已知 `kind` 错误 `schema`、无 `kind` 错误 `schema`、已知 `kind` 错误 `version`）均把 `s3cr3t_value` 回显到 `Error.message`；独立新探针 B1（合成测试数据）还确认短标识符 `x` 与数字 `918273645` 回显，长文本/Unicode/对象/数组/null/布尔/换行等原 `(非标识符)` 分支不回显 |
| 3 | 独立检查候选对不可信 `kind`/`schema`/`version` 的处理 | **PASS** | 新探针 C1–C7 覆盖 22 类合成值（合成令牌、短标识符 `x`/`q7`、>300 字符长文本、Unicode/表情、数字含大整数/-7/2.5/0、对象、数组、null、true/false、换行/引号、空串/空白、`__proto__`/`constructor`/`toString`/`hasOwnProperty`）与 5 种字段上下文（未知 `kind`、已知 qq/life `kind` 的错误 `schema`/`version`、无 `kind` 的 `schema`/`version`）；`Error.message` 矩阵 C1–C6 全过，CLI stderr 110 次调用全部退出码 2、stdout 为空、无原值回显（C7）；未知 `kind` 同时携带不可信 `schema`/`version` 时先按 kind 固定类别拒绝且不泄露任何字段（C13） |
| 4 | 固定错误类别与正常诊断保留；合法文档可解析 | **PASS** | 错误类别仍为 `不支持的计量文档 kind` / `不支持的计量文档版本`（及 `kind 不是字符串`），保留 `sourceName` 定位、出错字段名、白名单已知 `kind` 与 `期望 1`；同字段同 JS 类型不同取值诊断文本完全一致（C9），不依赖长度/字符集；合法文档 18 组（两种 `kind` × `schema`/`version`、无 kind 的 rows/records/samples/coverage、数组、JSONL、BOM、retained 边界、4 个夹具）候选解析结果与基线逐字节一致（C10）；合法 QQ/Life 夹具的表格与 JSON 对照输出候选与基线完全一致（C11）；坏 JSON/JSONL 仍固定诊断不回显片段（C12） |
| 5 | 复验此前 18 项独立检查、原五项失败反例及原四项修复 | **PASS** | 原独立探针候选 **18/18**；基线 PR #41 **17/18**（仅 D2b 失败）；V02 对照 **7/18**，原五项失败反例 D1a/D1b/D2/D3/D4 全部仍为 FAIL（并带出 D1b-cache/P3/N2/N3/N4），原四项修复 F1–F4 在候选上 4/4 PASS；D2b 新探针在候选上通过 |
| 6 | 核对 Token 精度、缺失覆盖、旧格式兼容及真实费用未知语义未改变 | **PASS（语义未变；真实费用未证）** | 源 diff 未改任何计数/聚合/字段定义/费用逻辑；新探针 C14：`Number.MAX_SAFE_INTEGER`（9007199254740991）精确保持且确定，缺失覆盖/旧格式（`usage-not-reported` + `legacyFormat=true`）/未知 `usageStatus` 拒绝/费用 `unknown-not-estimated` 与完整报告候选相对基线逐字节一致；原探针 P2/P3/D1/D3/D4/N2/N3/N4 同时通过。真实供应商字段完整性、真实账单/费率与节省金额**未验证、未估算**，费用保持 `value:null / unknown-not-estimated` |
| 7 | 完整门禁、Windows CI、发行及 AST 证据 | **PASS（附本地环境说明）** | 本地 `check-all` 前三门禁 + 设计锁通过、447/448（1 项符号链接 EBADF 在基线上同样稳定失败，非候选回归）；定向 36/36；`verify-patch-apply` 退出 0 且两包逐字节一致；Acorn AST 与 `XIAOMAN_AST_AUDIT=1` 补丁审计退出 0、`ast-regressions` 为空；固定 SHA `f74bc6c` 的 Windows CI 测试 run `52879106534` 全部步骤 success、日志 448/448 与 AST/发行证据一致、artifact 已下载校验 |

## 4. 残余风险、未执行与限制

1. **本地符号链接测试环境差异**：本地 `check-all` 为 447/448，失败项为既有 `test/qq-arch-upgrade.test.mjs:956` 创建符号链接报 `EBADF`，在 PR #41 基线与候选上均稳定复现（各 3/3 同一失败）；固定 SHA 的 GitHub Windows CI 为 448/448。该项不归因于候选，但本地环境下该测试门禁未变绿，保留如实记录。
2. **诊断信息的固定披露边界**：修复后有意的固定诊断仍包含 `sourceName` 基础文件名、出错字段名（`schema`/`version`/`kind`）、白名单已知 `kind`、固定期望版本与 JS 类型名（`string`/`number`/`object`/`array`/`null`/`boolean`）；不包含任何不可信字段值。该披露用于问题定位，符合主控“固定占位/去值”裁定。
3. **未改变但非本次目标的既有行为**：当同一文档同时带 `schema` 与 `version` 时沿用 `schema` 优先的既有逻辑；候选未改该语义，仅按其分支给出不回显诊断。本次未对此另立口径变更。
4. **未执行/未证明**：真实模型/QQ/平台端到端会话、真实供应商账单与费率核对、真实 QQ 前台账本（未在本轮重新确认存在，不伪造）、真实生产环境部署、T14 体验配对。费用与节省金额保持未知，未虚构账单或估算金额。
5. **不继承/不授权**：本报告不继承任何其他候选或旧 SHA 的结论；未修改候选分支、`management/status` 或锁定设计；不批准合并、部署、真实外发；通过仅允许主控评估该增量能否进入后续隔离组合，不代表 T02/T07 整体通过。

## 5. 可复现证据位置

- 独立探针：`r4-v02-r3-evidence/r4-v02-r3-probe.mjs`；结果：`r4-v02-r3-evidence/r4-v02-r3-probe-results.json`
- 原独立探针副本与三组结果：`r4-v02-r3-evidence/independent-verify-v02-r2.mjs`、`candidate-v02r2-harness-results.json`、`base-v02r2-harness-results.json`、`v02-v02r2-harness-results.json`
- 门禁/发行/AST/CI 汇总：`r4-v02-r3-evidence/gate-summary.json`
- 本报告与证据位于独立验收测试分支 `codex/r4-v02-r3-acceptance-20261231`（基于 `origin/main` `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51` 的文档/证据增量，不是产品代码候选）。

