# R4-D02-RUNTIME-R2 脱敏证据

本目录保存 R4-D02-RUNTIME-R2 的基线（PR #64 `1b6cd91c698c05f4529d3bd5ff05417b1474bc7e`，独立报告 `a3ce902933f9b9808914355a5a0c9a0557e8a65e`）与候选（运行时改动 `c037dea4acd0933fb437c5a524ffde992b9b13cf`，测试补强 `adff7eac6838c3171210ba9df0ce507a97f6a122`）的原始结果快照。

- `probe-core.json`、`lifecycle.json`、`lock-hang.json`、`concurrency.json`、`fs-independent.json`、`windows-acl.json`、`probe-fs.json`：独立探针在候选树上的复跑输出。
- `baseline-*.json`：独立验收报告 `a3ce902` 中 PR #64 的原始结果副本，用作 RED 对照。
- `t02-81-candidate.txt`：候选 `node --test test/t02-*.test.mjs` 完整输出（81/81）。
- `check-all-candidate.txt`、`patch-coverage-candidate.txt`、`verify-patch-apply-candidate.txt`、`ast-verify-candidate.txt`、`ast-release-candidate.txt`：最终门禁日志。

所有结果均由合成账号、合成事件与隔离临时目录产生，不包含真实 Host/QQ/模型/账单数据。已脱敏：工作树路径替换为 `<WORKTREE>`，工作区路径替换为 `<WORKSPACE>`，Windows 用户目录路径替换为 `<WINDOWS_PATH>`，`file:///X:` 替换为 `file:///<WORKTREE>`。

证据文件放在 `test/evidence/` 而非 `docs/`：`scripts/privacy-scan.mjs` 的 `numeric-qq-in-docs` 规则会扫描 `docs/` 下所有文本，而探针输出中的合成字节预算（如 4 MiB 的字节数）与随机 hex writer 标识会被该规则误判为疑似账号；本目录仍会被隐私扫描器按全范围规则（私钥、令牌、本机路径、凭据等）完整扫描，未放宽任何扫描规则。
