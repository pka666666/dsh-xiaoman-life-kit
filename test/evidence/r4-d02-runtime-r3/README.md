# R4-D02-RUNTIME-R3 脱敏证据

本目录保存 R4-D02-RUNTIME-R3 在固定开发基线（PR #70 `6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0`）之上的候选实测结果。候选代码提交与最终报告/证据提交 SHA 见 `docs/testing/R4_D02_RUNTIME_R3_20270101.md` 与远端分支 HEAD。

- `n1-locks.json`：N1 异常锁/陈旧 reclaim 守卫/PID 复用/恶意 claim 目录/活锁等待的真实计时、锁路径状态、summary 状态与持久缺口。
- `n2-durable-gaps.json`：N2 活跃锁跳过与 ACL 无法验证两种失败下的进程内 summary、跨重启可核实缺口与导出结果（ACL 失败场景通过 `test/helpers/acl-spawn-mock.cjs` 注入 `icacls-fail`/`whoami-missing`）。
- `n3-quarantine-history.json`：N3 四轮 2 MiB 隔离后的隔离累计/修剪计数、时间戳与 summary/restart/export 一致性。
- `n4-evicted-writers.json`：N4 小预算下完全淘汰 writer 的缺口计数、`fullyEvictedWriters`/`evictedWriters` 与 summary/export 一致性。
- `n5-empty-contract.json`：N5 空文件/仅换行/缺失目录的 summary 状态、总量未知语义、导出拒绝原因与 13 键导出行契约。
- `regression-b1-b5.json`：B1–B5 回归抽检（4×30 多进程 120/120、8×15 多进程有界 `lock-busy` 缺口、强杀恢复、硬链接锁/state junction/账本 junction 路径安全、正常态 summary/export 一致性）。
- `t02-91-candidate.txt`：候选 `node --test test/t02-*.test.mjs` 完整输出（91/91，含 R2 7 项 + R3 10 项）。
- `check-all-candidate.txt`、`patch-coverage-candidate.txt`、`verify-patch-apply-candidate.txt`、`ast-verify-candidate.txt`：最终门禁日志（含 `XIAOMAN_AST_AUDIT=1` 的 AST 审计输出）。

所有结果均由合成账号、合成事件与隔离临时目录产生，不包含真实 Host/QQ/模型/账单数据。已脱敏：工作树路径替换为 `<WORKTREE>`，工作区路径替换为 `<WORKSPACE>`，Windows 用户目录绝对路径替换为 `<WINDOWS_PATH>`。

证据文件放在 `test/evidence/` 而非 `docs/`：`scripts/privacy-scan.mjs` 的 `numeric-qq-in-docs` 规则会扫描 `docs/` 下所有文本，而探针输出中的合成字节预算与随机 hex writer 标识会被该规则误判为疑似账号；本目录仍会被隐私扫描器按全范围规则（私钥、令牌、本机路径、凭据等）完整扫描，未放宽任何扫描规则。
