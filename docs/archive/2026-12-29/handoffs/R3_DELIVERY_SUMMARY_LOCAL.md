# R3 修复提交交付检查（本地）

## 提交

- 修复提交：`b9cd79a69e45f6d32a0d328d30d9923fc0259671`（完整 SHA）
- 基线：`681ef484215926384641904e43286ef8bce1f3bf`
- 本地分支：`codex/architecture-boundaries-audit`，本地 HEAD = `e5a2dcf0312a44802ad39da50aac75238e508316`（修复提交 + 验收报告提交，ahead origin 2）
- 修复前后工作树干净；`b9..HEAD` 仅新增 `docs/P0_HOST_RUNTIME_ACCEPTANCE_REPORT_R3_20261229.md`，不影响修复提交内容。

## 修改文件清单（基线 → b9cd79a）

| 状态 | 文件 | 归类 |
|---|---|---|
| M | `overlay/dsh-dafeiyu-life/index.js` | 代码：本地 willingness scope/lifecycle + clampPatch 安全 false |
| M | `overlay/dsh-dafeiyu-life/lib/life-willingness.mjs` | 代码：proof expiry 完整性 + local-private-read 跳过外部 admission |
| M | `test/memory-boundary.test.mjs` | 回归：新增 4 条断言 |
| D | `patches/dsh-dafeiyu-life-overlay-sync.patch` | 生成物：官方 make-patches 合并增量层后清理 |
| M | `patches/dsh-dafeiyu-life.patch` | 生成物：从固定 2.8.7 上游重建的完整补丁 |
| M | `patches/dsh-onebot-qq.patch` | 生成物：官方生成器同时重建；onebot overlay 未改，应用结果仍与 overlay 一致 |

共 6 个路径：3 个代码/测试文件 + 3 个补丁生成物；没有其它 tracked 改动。`git diff --name-only` 无额外路径，`git status --short --untracked-files=all` 为空。

## 四项 R3 修复核对

1. **本地私密读取被 owner-contact / memory-foundation 门阻断**：`invokeMemoryPrompt` 新增 `localWillingnessScope`，`stillCurrent` 使用 `isLocalLifeWillingnessScope(scope)&&!platformReady()`；`invokeModel` 的 local 分支使用同一 live scope，不再调用 `localOwnerContactScope()`。回归测试位于 `test/memory-boundary.test.mjs:120`。
2. **本地私密读取取得/残留外部 admission**：`runOpportunityGroup` 对 exact local `session_private_read` 使用无 token claim，并跳过 acquire/approve/settle；回归测试位于 `:133`。
3. **proof expiry 篡改未拒绝**：verify 增加 `proof.expiresAt!==saved.expiresAt`；回归测试位于 `:142`。
4. **clampPatch 强制打开宿主 false**：移除无条件 true 覆盖，四个 memory auto 键按 Boolean 原值处理；回归测试位于 `:147`。

旧 anti-pattern `localOwnerContactScope()===scope` 唯一剩余使用在无关的 owner-session helper（`index.js:8587`），不在本地 memory willingness 路径。新增 code/test 行扫描没有 `debugger`、`console.log/error`、测试事实前缀、scripted provider 名、临时路径或 `D:\AI` 路径。

## 完整 Git diff

- 完整（含生成物）文件：`delivery/R3-b9cd79a-vs-681ef484.patch`
  - 1,587,006 bytes，20,628 行，SHA-256 `5AB0E67CD00E8DC8B51AF8FC704AE9A656B5E924B171773FE2631943BA2C897D`
  - 由 `git diff --full-index --binary 681ef484... b9cd79a...` 生成（无颜色）
- 便于审查的代码/测试 diff（不是替代完整 diff）：`delivery/R3-b9cd79a-code-and-tests.diff`
- `git diff --numstat`：代码 `index.js` +17/−9、`life-willingness.mjs` +9/−4、测试 +36/−0；补丁生成物变化量见 `R3-b9cd79a-stat.txt`。

## 补丁与 overlay 一致性

- 重新解包固定上游（`dsh-dafeiyu-life@2.8.7`、`dsh-onebot-qq@0.12.1`），在临时目录依次 `git apply` 最终补丁并与 overlay 逐字节 LF 归一比较：
  - `dsh-dafeiyu-life@2.8.7`：45 个文件一致；
  - `dsh-onebot-qq@0.12.1`：28 个文件一致；
  - memory runtime native ESM integration：passed。
- 结果文件：`delivery/patch-apply-b9cd79a.txt`（退出码 0）。因此用户关心的 `patches/dsh-dafeiyu-life.patch` 与最终 life overlay 一致。
- 文件生成后临时上游已删除，没有留在交付目录或 repo 中。

## 本地 Windows Node 24 CI（等价于仓库 CI 的两个命令）

- Node：`v24.22.3`，Windows。
- `node scripts/check-all.mjs`：exit 0；语法检查 103 文件通过；patch coverage 通过；隐私扫描通过；**143/143 测试通过（21 个测试文件，0 fail）**。
- `node scripts/verify-patch-apply.mjs`：exit 0；两个包补丁和 memory runtime 均通过（如上）。
- 日志：`delivery/ci-local-node24.txt`、`delivery/patch-apply-b9cd79a.txt`。
- 因为 push 失败，**没有触发 GitHub Actions 远端 CI**；以上仅为本地 Windows Node 24 重跑。

## 推送与 PR #13

- 唯一一次非 force 推送命令：`git push --porcelain origin HEAD:refs/heads/codex/architecture-boundaries-audit`。
- 结果：exit 128；`Failed to connect to github.com:443 after 21070 ms: Could not connect to server`。没有重试、没有 force、没有覆盖远端。
- 输出：`delivery/push-attempt-b9cd79a.txt`。
- 因为连接在传输前失败，远端未收到本次提交；本地 `git-repo` 仍保留 `b9cd79a` 与后续报告提交 `e5a2dcf`。没有创建 PR。
- push 失败后尝试只读查询 GitHub API `/pulls/13`：返回 HTTP 403（未能读取）；因此**无法确认 PR #13 当前内容，更不能声称它已包含 R3 修复**。待有凭据/网络恢复后先推送，再查看 PR #13 的 commits/files 与 CI。

## 技术债务 / 交付风险

1. **交付尚未送达远端**：需要由有 GitHub 凭据且网络可达的人 push 本地 `e5a2dcf`（含 `b9cd79a`），然后确认 PR #13 和远端 CI；本地提交还不能算已进入审查。
2. **诊断 trace 在 scope 变更后的终态**：R3 中发现 Session 切换/ revision 失效时旧 trace 保持 `state:"running"`（写入被 scope guard 阻断）；授权 fail-closed、无 proof/执行/泄漏，但 UI 诊断不完整，建议后续单独修复，勿与本次代码修复混淆。
3. **本地读取 trace 的 delivery 标签**：仍复用通用 `platform-confirmed` 字样，实际 `source:"local"` 且没有外部 admission 或网络动作；语义标签后续可清理。
4. **补丁生成物噪声**：`make-patches --write` 把原增量层并入完整 patch，并重写了未改 onebot overlay 的补丁文本；已通过 apply 等价验证，但 review 时应把它视为必要的生成器清理/机械变更，避免误认为 onebot 功能改动。
5. **完整 diff 较大**（1.59 MB，主要来自生成的补丁）；建议审查优先看 `delivery/R3-b9cd79a-code-and-tests.diff`（14 KB），再以完整 diff 确认补丁。

## 远端 PR 移植结果（2026-12-29）

R3 的代码、测试和 Life 发行补丁已移植到当前 PR #13 分支。最终补丁不是简单追加重复文件 hunk，而是以固定上游 dsh-dafeiyu-life 2.8.7 源文件为基线重新生成 index.js 与 lib/life-willingness.mjs 的完整差异，并替换主补丁中的对应文件段。

- 移植后的最终验证提交：420f49bd063ea3c6c19bb9dbb6330b479c2c0e1c。
- GitHub Actions CI：run the GitHub Actions run for commit 420f49bd，Windows latest，Node v24.24.0，结论 SUCCESS。
- node scripts/check-all.mjs：103 文件语法检查通过；patch coverage 通过；隐私扫描 136 个文本文件通过；**143/143 离线测试通过**（21 个测试文件，0 fail）。
- node scripts/verify-patch-apply.mjs：通过；dsh-dafeiyu-life@2.8.7 的 45 个文件逐字节 LF 归一一致；dsh-onebot-qq@0.12.1 的 28 个文件逐字节 LF 归一一致；native ESM memory runtime integration passed。
- 此次移植的 overlay 内容与本地 b9cd79a 已完成真实 DSH staging 的 R3 修复内容一致；真实宿主验收报告仍引用原本地 staging 证据。当前分支额外通过了 Windows CI 和 pinned npm patch apply/overlay 比对。
- PR #13 仍为 Draft；未合并 main、未部署生产、未操作生产 profile 或真实平台账号。
