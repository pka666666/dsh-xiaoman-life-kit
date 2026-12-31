# R4-V02-R3 独立验收证据目录

固定候选：`f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`（PR #52）
对照基线：`6cdab620544446a346b0377aec2de6c55c4c2f5b`（PR #41）

- `probes/d2b-privacy-probe.mjs`：独立 D2b 隐私回显探针（5 个语义入口 × 18 类取值 = 90 直接 + 90 CLI 反例；检查 Error.message、CLI stderr/stdout、固定类别、来源定位、安全类型名、同类型诊断等价与合法文档解析）。
- `probes/semantics-regression-probe.mjs`：独立语义回归快照探针（Token 精度、缺失缓存/覆盖、旧格式、未知版本、保留边界、去重/身份、费用与节省未知语义）。
- `results/d2b-candidate.json` / `d2b-baseline.json`：候选 8/8 PASS 且 0 泄露；基线复现 34/90 直接与 CLI 回显。
- `results/prior18-candidate.json` / `prior18-baseline.json`：原 18 项独立检查结果（候选 18/18；基线 17/18，仅 D2b 失败）。
- `results/red-before-*.json`、`results/controls-*.json`、`results/defect-repro-candidate.txt`：原四项修复、C1–C5 控制与原五项失败反例结果。
- `results/semantics-*.json`：候选与基线语义快照逐字段一致。
- `results/gate-summary.md`：本地完整门禁、发行/AST、固定 SHA Windows CI 与产物核对摘要。

复现命令（Node 24，分别指向固定候选/基线 detached worktree）：
```
node <this-dir>/probes/d2b-privacy-probe.mjs <worktree> <out.json>
node <this-dir>/probes/semantics-regression-probe.mjs <worktree> <out.json>
node scripts/check-all.mjs
node scripts/verify-patch-apply.mjs --local-archives <offline-archives>
# 安装隔离 Acorn 8.15.0 后：
node scripts/ast-audit/verify.mjs
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <offline-archives>
```

证据均为合成令牌与聚合计数；未包含真实凭据、私聊正文或真实账号日志。
