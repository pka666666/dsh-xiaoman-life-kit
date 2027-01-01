# R4-V02-RUNTIME-R3 固定输入与核对清单

| 项 | 值 |
|---|---|
| 仓库 | `pka666666/dsh-xiaoman-life-kit` |
| PR #78 候选 HEAD | `7cda3eace7125dc38f0b3790e44f8eea6a47c681` |
| PR #78 tree | `9be36316193cc717a0840b8f20d93c316de5d4e3` |
| PR #78 base 分支/基线 | `codex/r4-d02-runtime-r2` / PR #70 `6bc1ca7a33cb852a930387ae9b39c5e6ef0f72d0` |
| PR #70 tree | `398bae93d03fb4f590dc57181bb81509273d5b85` |
| 只读对照 PR #56 HEAD | `b32aad24f54a49064f06e785b1f38d6da1495c00` |
| PR #56 tree | `c516b8247457ed9159d896418ca2bdd5df680a36` |
| 上一轮退回报告 A | `895999bef3906b1c8e1877ed2de9b1b79dcc13b2` |
| 上一轮退回报告 B | `14291fd404bf68b1a9b053766cb6ca8ae696b1a8` |
| 独立报告基线 `main` | `4a5143fd6176dbcc0b86119107a9f566186d3b60` |

## 归档内容校验（下载后逐一与 GitHub commit tree 比对）

- PR #78：325 个文件；全部文件字节与 GitHub tree 的 blob 一致。
- PR #70：311 个文件；全部一致。
- PR #56：332 个文件；全部一致。
- 两份上一轮报告树：分别 209 / 206 个文件；全部一致。
- 说明：Windows 工作区因换行/可执行位/`.gitattributes` 过滤器差异导致本地 `git write-tree` 哈希不同，因此按文件内容逐字节校验；其余文件一致。

## GitHub Windows CI（固定 HEAD `7cda3eace7125dc38f0b3790e44f8eea6a47c681`）

- 工作流：`CI`，job `check-all (windows-latest)`，完成状态 `success`（1 次 attempt，未重跑）。
- 步骤：Checkout → Setup Node.js 24 → check-all → verify-patch-apply → AST fixtures → `XIAOMAN_AST_AUDIT=1 verify-patch-apply` → 上传 dependency inventory，均 `success`。
- `check-all`：语法 195 文件、补丁覆盖、隐私扫描、设计锁均通过；71 个测试文件 **472/472** 通过。
- `verify-patch-apply`：Life `2.8.7` 54 文件、OneBot `0.12.1` 36 文件逐字节 LF 归一一致。
- AST：fixtures 通过；真实 AST `nodes=440, edges=1107, unresolved=0, external=675, dynamic=4, cycles=2`；`forbidden=[]`、`expandedCycles=[]`。
- 说明：CI 日志步骤引用 `pr78-t02-tests` 等单项通过；独立主机重复测试存在不稳定项（见验收报告）。

## 独立归档（本分支）

- 验收报告：`docs/current/testing/R4_V02_RUNTIME_R3_INDEPENDENT_ACCEPTANCE_20270101.md`
- 复现证据目录：`docs/current/testing/R4_V02_RUNTIME_R3_EVIDENCE_20270101/`
- 验收分支基于 `main` 新建；未修改 PR #78、状态分支或任何生产文件；未合并、未部署。
