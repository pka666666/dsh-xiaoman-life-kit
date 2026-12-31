# 门禁与固定 SHA 证据摘要

本地环境：Windows 11 Home China 10.0.26100（真实 NTFS），隔离 Node v24.22.3 x64，离线发行包 dsh-dafeiyu-life@2.8.7 / dsh-onebot-qq@0.12.1，隔离 Acorn 8.15.0（验证后清理）。

| 检查 | 结果 |
|---|---|
| `node scripts/check-all.mjs` | 退出 0；4/4 门禁通过：语法 192 文件、补丁覆盖 Life 53 / OneBot 36、隐私扫描 268 文本文件、设计基线锁定；离线测试 68 文件 448/448 PASS |
| `node scripts/verify-patch-apply.mjs --local-archives <offline>` | 退出 0；Life 54 文件、OneBot 36 文件逐字节 LF 归一一致；`architecture-boundaries []`；`dependency-inventory` 440 nodes / 1106 edges / 0 unresolved / 6 dynamic |
| `node scripts/ast-audit/verify.mjs`（Acorn 8.15.0） | 退出 0；Acorn extraction fixtures passed；graph integration fixtures passed |
| `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <offline>` | 退出 0；`ast-inventory` 440 nodes / 1107 edges / 0 unresolved / 4 dynamic / 2 cycles；`ast-regressions {"forbidden":[],"expandedCycles":[]}` |
| 候选工作树 | 验证后 `git status` 干净；临时 node_modules 与生成清单已清理 |

固定候选 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec` 的远端 Windows 测试 CI：
- 测试 run：https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52879106534 （event pull_request，head_sha 等于固定候选，conclusion success，attempt 1）
- 测试 job：https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52879106534/job/163703180530 （check-all (windows-latest)，全部业务步骤 success；Node v24.24.0、npm 11.21.3）
- 日志中 checkout 为 PR 临时 merge test commit `2412df9426b55888d087a184ffa3952bdbcf2c50`，tree `98d9e322a6924b390d76df453e85af520a3a787c` 与固定候选 tree 相同，父提交为基线 `6cdab620544446a346b0377aec2de6c55c4c2f5b` 与候选 `f74bc6c6425f1e93f810f79637b9cb2ebe47d9ec`；不是正式合并。
- CI 日志确认：448/448 PASS、Life 54 / OneBot 36 逐字节一致、AST 夹具通过、`ast-inventory` 440 nodes / 1107 edges / 0 unresolved / 4 dynamic / 2 cycles、`ast-regressions forbidden=[] expandedCycles=[]`。
- 测试依赖清单产物：https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52879106534/artifacts/18293787949 （73782 B；下载 zip SHA-256 `210e24cf70dffba22004a860df9383eb53fbd97b841f4468f39f0a4754f16b1a` 与 API digest 及日志上传摘要一致；包含 `dependency-inventory.json` 与 `dependency-inventory-ast.json`）。
