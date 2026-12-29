# 小满 R3 P1 Windows 隔离真实宿主验收报告（集成最终版）

- 验收对象：R3 架构升级 P1——QQ `/task` 的 RuntimeContextV1、任务生命周期与通知、工具取消、文件副作用和 Token 观测的 Windows 验收与集成门禁。
- 验收日期窗口：2026-12-29 08:50–09:30（Asia/Shanghai；预检 08:50–08:56，集成提交 09:06–09:11，CDE 最终复核 09:15–09:17，最终门禁与 staging 复核 09:17–09:18，文档与收尾复核在同日随后完成）。除特别注明 UTC 的原始字段外，本报告时间为本机本地时间。
- 独立验收仓库：本机用户工作区内的独立验收根 `r3-acceptance` 下的 `repo`（`<用户工作区>\r3-acceptance\repo`，独立 clone/worktree）；全程未动生产目录、main、远端或其它 lane；未 push、未开 PR、未部署。
- 验收（测试）分支：`codex/r3-p1-windows-acceptance-20261229`（仅本地测试分支）。
- 开发分支最新 SHA：`b01d00daa2de1be1e9d4ce20bf9da23eb800e874`（测试期开发分支 `codex/xiaoman-r3-unified-20261229`，预检时本地与远端一致；本验收分支从它建立）。
- **PR 目标（测试对照）分支：`codex/xiaoman-r3-unified-20261229`**。
- 测试代码基线：**`2e16f2679f2cff07e52a468cf44aeed4dffff9dd`**，相对 `b01d00d` 的 7 个本地集成提交：

| 序 | 提交 | 内容 |
|---:|---|---|
| 1 | `310ac8f4adbfe6db1e134f7c0f9df0f629c437e9` | fix(staging): 对齐真实宿主探针与桥接 handle/Agent/Job 契约，修正过期期望 |
| 2 | `b445e76a36ecf4702450411bc668968e72f80f5a` | fix(p1): A12 校验异常 fail-closed；B03 超时保持 failed |
| 3 | `8d58eb8b6bb628cd524b624eb1defae94667e2dd` | fix(scripts): 隐私扫描跳过链接工作树 `.git` 指针文件 |
| 4 | `07bc2cb846c19d0b50e8ec3a2d3f95463a23363e` | test(p1): A/B 受控宿主验收用例 |
| 5 | `d82e51f54ca8a704b1fbe425357d98f17659c5c5` | fix(qq): 后台任务通知/状态/排队按来源账号围栏（FG-D1） |
| 6 | `e0d893905c089d0dc7729315180da8082d05e6f2` | fix(privacy-scan): 统一链接工作树 `.git` 指针跳过（含两套回归） |
| 7 | `2e16f2679f2cff07e52a468cf44aeed4dffff9dd` | test(acceptance): 新增隔离 CDE Windows 探针与编排器 |

- 本报告阶段追加的本地提交（不改产品 overlay/发行补丁）：**`94c61a1e2780f78c351ef425dc98714a7c519e98`** `fix(acceptance): locate r3 root from CDE probe script in repo and lane layouts`（`scripts/run-cde-acceptance.mjs` 根路径修复 + `scripts/verify-cde-runtime.mjs` C03 备注按实测标签更新）；**`315cf670c332ba88e8bdbfc01ec23ff16f7c5080`** `docs(acceptance): add R3 P1 Windows staging acceptance final report`（本报告）。其后仅 `docs/HANDOFF-UNIFIED-20261229.md` 最新交接段的文档提交，为当前分支最终 HEAD（完整 SHA 见 `git rev-parse HEAD` 与最终汇报）。
- 结论先行：**已实现的 QQ `/task` slice 在真实 Windows DSH runtime、真实 Windows shell/文件工具与受控/离线验收下通过；完整 P1 exit criteria 未满足（D04/D07 上游 FAIL、E01–E08 BLOCKED、真实 QQ/模型未验、验收分支 CI 待推送）；不具备直接进入完整 P2 或生产部署的条件。**

## 1. 测试环境、依赖版本与隔离

| 项目 | 实测值 |
|---|---|
| OS | Windows 11 家庭中文版，Microsoft Windows NT **10.0.26100.0**，x64（真实 Windows 环境，不是 WSL/容器模拟 Windows） |
| Python | `D:\AI\resources\runtime\primary-runtime\dependencies\python\python.exe`，**Python 3.12.14**（staging 官方入口使用） |
| Node | `D:\AI\resources\runtime\primary-runtime\dependencies\node\bin\node.exe`，**v24.22.3**（check-all、patch-apply、CDE 探针统一） |
| Git（实际通过 staging/门禁的版本） | Codex runtime Git **2.56.0.windows.4**：`%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\native\git\cmd\git.exe` |
| Git（克隆/fetch 用） | MinGit **2.56.1.windows.2**：`.release-tools\mingit\cmd\git.exe`。它在本机 D 盘随机 staging 目录执行官方 `git apply` 时确定性失败，见 §1.2 |
| DSH Desktop / runtime | `D:\AI\DeepSeek Harness.exe` FileVersion **0.3.0-rc.5**；`D:\AI\resources\app\dsh\package.json` = `@deepseek-ai/dsh-desktop-runtime@0.3.0-rc.5`，`dshBuildCommit=2166715e06e8545311716ac63f070f8ee8edcb19`，`dshBuildDirty=false`。CDE 测试探针加载的 `dsh-pwsh-local`、`dsh-jobs-local`、`dsh-fs-local`、`dsh-tools`、`dsh-cua-windows` 等安装包版本均为 **0.3.0-rc.5**，manifest 哈希见 `artifacts\logs\cde-final-integrated-20261229-091621\environment.json` |
| 原版 Life | `dsh-dafeiyu-life@2.8.7`，registry 新下载 tarball `life-2.8.7.tgz`，**7,430,277 bytes**，SHA-256 **`c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`**；registry `shasum` 与 `dist.integrity`（sha512）均匹配 |
| 原版 OneBot | `dsh-onebot-qq@0.12.1`，registry 新下载 tarball `onebot-0.12.1.tgz`，**476,803 bytes**，SHA-256 **`6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`**；registry 两项摘要均匹配 |
| 上游解包 | `r3-acceptance\upstream\life-2.8.7\package`（940 文件）、`r3-acceptance\upstream\onebot-0.12.1\package`（95 文件），来自本轮 registry 下载，不是生产已打补丁插件；与旧缓存逐文件哈希一致但最终 staging 只用新解包 |
| 发行补丁 / overlay（集成后状态） | Life：`patches/dsh-dafeiyu-life.patch`（584,330 B，SHA-256 `c978433012637e7654b66cd8fc581edcbea35540fe7b6bc6f25e28b607d86c88`）+ `patches/dsh-dafeiyu-life-overlay-sync.patch`（21,803 B，SHA-256 `ea6064d91af936a3d79dd7ca5751f30dbbd6ec41534d894f12354ac4a9941450`）。OneBot：`patches/dsh-onebot-qq.patch`（325,710 B，SHA-256 `f49870dc291261d151e5e5e74c7406eba2e41b7008a5dbf36c0a252090980bcf`）已按合并后的 overlay 重新生成并吸收原 overlay-sync 增量；生成器删除独立 OneBot sync 层，`verify-patch-coverage` 报 OneBot 28 补丁文件 / 0 保持原样 / 0 增量同步层。应用补丁后 Life **50**、OneBot **28** 个文件与 overlay 逐字节（LF 归一）一致 |
| DSH runtime 物理包 | `D:\AI\resources\app\dsh\node_modules\@deepseek-ai\...` 只读加载；没有往生产安装目录写补丁、没有启动/重启生产桌面、QQ、B站、helper、计划任务 |

### 1.1 真实环境边界

- 真实/staging 目录：`r3-acceptance\repo` 为独立验收仓库；`stage_cli.py` 把原版包复制到 `D:\xiaoman-acceptance-*` 随机临时目录，由 `TemporaryDirectory` 清理；CDE 探针只在 `r3-acceptance\scratch\<runId>` 解包合成安装副本，结束留存证据后只删除这个自有 scratch。最终运行后 `r3-acceptance\scratch` 只剩预存的 `integrate-fg-commit-msg.txt`，`D:\xiaoman-acceptance-*` 只剩预检前已存在的 `xiaoman-acceptance-94kvhjyl`、`xiaoman-acceptance-ocvzi3r2`（未触碰）。
- 子进程私有 `HOME/USERPROFILE`、`DSH_HOME`、`APPDATA/LOCALAPPDATA/TEMP/TMP` 均指向本次临时树；staging 还设置 `PYTHONDONTWRITEBYTECODE=1`、`PYTHONUTF8=1`、`PYTHONIOENCODING=utf-8`、`DSH_TELEMETRY_DISABLED=1`、`DO_NOT_TRACK=1`、`DSH_RUNTIME_DIR`、`XIAOMAN_UPSTREAM`；CDE 设置 `CDE_ISOLATED=1`、`NARB_DISABLE_NATIVE_CACHE=1` 等。机器全局环境、生产配置未改。
- **没有真实账号、真实模型、真实 WebSocket/QQ/B站发送、真实供应商计费或计划任务**：staging 真实 DSH runtime 使用合成模型与合成账号配置（`masterEnabled:false`、`lifeAgentMode:'off'`、网络 API 拦截、临时 profile `acceptance`）；CDE C/D 的 LLM 是进程内脚本化替身，QQ `sendToChat` 仅本地数组；F 是 `FakeOneBotTransport`；G 是合成 stream/usage 微基准。未读取/写入生产凭据，报告不含密钥或生产数据。生产在预检阶段仅做过只读版本/进程快照；未更新生产 `XIAOMAN_FEATURES.md`（不是部署）。

### 1.2 Git 版本说明（复跑必须知道）

- `python scripts/staging/stage_cli.py` 的 `prepare_stage.py` 在 `git apply` 主补丁时，用 MinGit 2.56.1.windows.2 连续 3 次 exit 1：35 条 `warning: unable to unlink '...': Invalid argument`，随后 `error: unable to write file 'docs/architecture/2.7.1-dev53-semantic-recall-comment-health.md' mode 100644: Permission denied`，Python `CalledProcessError` exit 128。新鲜 registry 解包与旧缓存表现相同；换本机已有 Git **2.56.0.windows.4** 后同一包准备阶段及全流程通过。这是 Git 工具与本机 D 盘临时目录覆盖/删除行为的兼容性问题，不是包/补丁字节问题；未关闭补丁检查、未改 MinGit 或源码绕过。README 未固定 Git 版本，复跑建议固定本次通过的 Git 2.56.0 路径。

## 2. 命令、退出码与关键结果

| 命令 / 阶段 | 代码状态 | 退出码 | 用时 | 关键结果 / 日志 |
|---|---|---:|---:|---|
| `python scripts/staging/stage_cli.py`（预检测试 MinGit） | 未改源码，Git 2.56.1 | 1 ×3 | 约 2 s/次 | `prepare_stage.py:67 git apply` 失败，未进入门禁。`logs/stage_cli-20261229-085216/085237/085259.stderr.log` |
| 同官方入口（预检测试 Codex Git 2.56.0） | 未改源码 | 1 | 约 2.03 s | 前置 overlay/记忆/重绑定/task-guard 已通过；`verify-task-agent-host.mjs:150` `TypeError: Cannot read properties of undefined (reading 'id')`。`logs/stage_cli-20261229-085317.*` |
| `python scripts/staging/stage_cli.py`（探针修复后 3 轮测试） | 日志时间戳 08:58:09、08:58:45、08:59:00（3 轮） | **0 / 0 / 0** | 4067 / 4057 / 4062 ms | 连续 3 轮一致；overlay `total=78 same=78 missing=0 different=0 errors=0`；两次 `STAGE_READY`：`duplicateOnEntry=false→true`、`duplicate=true`、`effects=83/released=83`、`errors=[]`、`tools=45 routes=3 handlers=4 prompts=7 memoryContracts=3`。`logs/stage_cli-20261229-085809/085845/085900.stdout.log`（均 2429 B，stderr 0 B） |
| 同官方入口（集成 HEAD `2e16f267` 测试） | r3-stage 在集成树 | **0** | 记录 3.5228 s | 同一组关键输出，`duplicateOnEntry=false→true`，两次 `effects=83/released=83`、`errors=[]`；`artifacts/stage-cli-result-integrated.json`；`logs/stage_cli-20261229-091350-integrated.stdout.log`（2429 B，stderr 0） |
| 同官方入口（本报告代码提交 `94c61a1` 最终测试复核） | 集成 + 探针路径修复 | **0** | 4048 ms | 2429 B stdout / 0 B stderr；overlay 78/78，`task-guard-host` 7 calls/4 executions/3 denied，`task-agent-host` 3 agents/8 calls/3 allowed/5 denied/2 invalid origins/1 in-flight policy cancel zero commits/1 Agent-owned job killed+awaited/cleanup passed；两次 `STAGE_READY`，`duplicateOnEntry=false→true`，`effects=83/released=83`。`logs/stage_cli-20261229-091809-final.stdout.log` |
| `node scripts/check-all.mjs`（开发基线/预检 clone） | `b01d00d` | 0 | 12.11 s | 语法 128 文件；离线 34 测试文件 **tests 210 / pass 210 / fail 0**；隐私扫描通过。`logs/check-all-20261229-085331.stdout.log` |
| `node scripts/check-all.mjs`（AB lane 修复前/后） | AB 修复提交 | 前 1 / 后 **0** | 后约 6.9 s 测试段 | 前：测试 210/210 但 privacy-scan 命中 `.git:1 [windows-user-path]` → exit1。后：语法 131、隐私 170 文件、36 测试文件 **235 tests / 235 pass / 0 fail**。`logs/ab-check-all-before.log`、`logs/ab-check-all-after.log` |
| `node scripts/check-all.mjs`（FG lane 修复后，未合并隐私修复前） | FG 分支 | 1（仅 `.git` 指针隐私命中） | — | 语法 130、离线 36 文件 **233/233 pass**；隐私唯一命中同为本机 worktree `.git` 指针，不是源码/凭据。`logs/fg-final-checkall.log` |
| `node scripts/check-all.mjs`（集成基线 `2e16f267`） | 合并 AB+FG+CDE | **0** | 11.16 s | 语法 **135** 文件；patch-coverage 通过（Life 49 补丁+1 原样+1 sync；OneBot 28 补丁+0+0）；隐私扫描 174 文件通过；离线 **38** 测试文件 **tests 259 / pass 259 / fail 0 / cancelled 0 / skipped 0 / todo 0**；全部门禁通过。`logs/check-all-20261229-091338.stdout.log` |
| `node scripts/check-all.mjs`（路径修复提交 `94c61a1`，最终代码测试门禁） | 集成 + CDE 路径修复 | **0** | 12,132 ms | 语法 **135**、离线 **38** 文件、**259/259 pass / 0 fail / 0 cancelled / 0 skipped / 0 todo**、隐私扫描 174 文件、全部通过；stdout 28,144 B / stderr 0 B。`logs/check-all-final-20261229-091740.stdout.log`（文档提交后的同内容复核见交接最新段） |
| `node scripts/check-all.mjs`（加入本报告文档后复核测试） | `94c61a1` + 报告 `315cf67` | **0** | 12,132 ms | 语法 **135**、离线 **38** 文件、**259/259 pass / 0 fail / 0 cancelled / 0 skipped / 0 todo**、隐私扫描 **175** 个文本文件通过；stdout 28,162 B / stderr 0 B。`logs/check-all-final-20261229-092138.stdout.log` |
| `node scripts/verify-patch-apply.mjs --local-archives <r3-acceptance\upstream-downloads>`（预检测试基线） | `b01d00d` | 0 | 1.03 s | Life **50**、OneBot **28** 文件一致；native ESM memory runtime passed；session rebind 1/1。`logs/verify-patch-apply-20261229-085346.stdout.log` |
| 同上（AB/FG 修复后） | 各自 lane | 0 | 约 1–2 s | AB：Life 50 / OneBot 28、integration passed、rebind 1/1；FG：同样通过。`logs/ab-verify-patch-apply.log`、`logs/fg-final-patch-apply.log` |
| 同上（集成基线 `2e16f267` 测试） | 集成树 | 0 | 0.9232 s | `artifacts/stage-cli-result-integrated.json` 记录 Life 50 / OneBot 28、render/rebind 1 pass；`logs/verify-patch-apply-20261229-091349.stdout.log` |
| 同上（路径修复提交 `94c61a1` 最终测试复核） | 集成 + 路径修复 | **0** | 2,024 ms | stdout 437 B / stderr 0；Life 2.8.7 **50** 文件逐字节 LF 归一一致 + memory-runtime integration passed；OneBot 0.12.1 **28** 文件一致；rebind tests 1 / pass 1 / fail 0。`logs/verify-patch-apply-final-20261229-091754.stdout.log` |
| 同上（加入本报告文档后复核测试） | `94c61a1` + 报告 `315cf67` | **0** | 1,012 ms | stdout 437 B / stderr 0；Life **50**、OneBot **28** 仍逐字节一致，memory runtime passed，rebind 1/1。`logs/verify-patch-apply-final-20261229-092150.stdout.log` |
| `node scripts/run-cde-acceptance.mjs --run-id cde-20261229-final`（lane 原始测试） | lane cde `bdd186d` | 1（D 仅 D04/D07 FAIL） | 约 34 s | C 子进程 exit0（10 PASS）；D 子进程 exit1（5 PASS/2 FAIL）；`scratchRemoved=true residual=0`。`logs/cde-20261229-final/` |
| `node scripts/run-cde-acceptance.mjs --run-id cde-final-integrated-prefix-path-error`（集成未修路径） | `2e16f267` | 1 | 立即 | 未创建 scratch；`Error: upstream copy not found: ...\default-workspace\upstream\onebot-0.12.1\package`。证据 `logs/cde-final-integrated-prefix-path-error.log` |
| `node scripts/run-cde-acceptance.mjs --run-id cde-final-integrated-20261229-091524`（集成首次重跑测试） | `2e16f267` + 路径修复 | 1（仅 D04/D07 FAIL） | 40,454 ms | C exit0 10 PASS；D exit1 D01/D02/D03/D05/D06 PASS、D04/D07 FAIL；`scratchRemoved=true residual=0`。这是 C03 标签已变化的首个实证运行 |
| `node scripts/run-cde-acceptance.mjs --run-id cde-final-integrated-20261229-091621`（**最终集成重跑测试**） | `2e16f267` + 路径修复（`94c61a1` 内容） | 1（**预期为 D04/D07 两项 FAIL**） | 40,427 ms | C exit=0：C01/C02/C03/C04/C05/C06/C07/C08/C09/C10 **全部 PASS**；D exit=1：D01/D02/D03/D05/D06 PASS，**D04/D07 FAIL**；`scratchRemoved=true residual=0`、`forcedKilledOwnProbe=[]`、`finalResidual=[]`。`logs/cde-final-integrated-20261229-091621/`、同名前缀 `.stdout.log`/`.stderr.log`（stderr 0 B） |
| FG 新验收探针（F 16 个含子例 + G 7 个） | FG 修复后 | 23/23 通过 | — | `logs/fg-final-acceptance-tests.log`；修复前 14 首版探针 9 PASS/5 FAIL（F06a/b、F11a/b/c）。G07 微基准统计见 G07。 |
| E 隔离 CUA 真实尝试 | lane cde | BLOCKED，非通过 | — | `logs/cde-e-isolation-attempt.log`（782 B）；raw provider 挂载成功但首个真实请求 `NATIVE_IO` 失败。 |

说明：CDE 编排器只要任一探针 FAIL 就 exit 1，因此最终 exit 1 不是路径/脚本失败，而是真实复现了上游 D04、D07 两个未关闭缺陷；C 子进程 exit 0 且清理成功。预检 MinGit 三次失败与 CDE 路径失败日志均在 `artifacts\logs`，未覆盖原始 lane 证据。

## 3. 逐项验收表（A01–G07，共 66 项）

状态只取四类：**PASS / FAIL / BLOCKED / NOT RUN**。不同模块证据等级不同，不能把下表 PASS 总数当作真实宿主端到端通过数；真实宿主/离线/CI 的独立统计见 §6。

### 3.1 A：RuntimeContextV1 与权限隔离（12/12 PASS）

证据等级：**受控宿主**——真实 `shared/runtime-context.mjs`、真实 `overlay/.../bridge.js`、`task-profile.js`、`async-task-runner.js`、`connection.js` 等模块；AgentRegistry/ToolsService/JobRegistry/模型/OneBot 对端为确定性 fake。主证据 `logs/ab-check-all-after.log`（下称 AB 日志）及 `test/acceptance-ab-runtime-context.test.mjs`。

| ID | 简述 | 状态 | 结果 / 证据摘要 |
|---|---|---|---|
| A01 | 合法管理员本人私聊 `/task` 可创建并经 guard | **PASS** | 真实 bridge 命令路由→runner→`launchTaskAgent`；只建 1 Agent/1 guard 并放行；RuntimeContext `qq/qq-private/private:10001/bot-01 gen7/独立 session/T1/running` 匹配；回执只发 `private:10001`。AB 日志 L15 |
| A02 | 配置内其他管理员（含数字配置）同样有权限 | **PASS** | `['10001','20002']` 中 20002 本人私聊、含数字 `30003` 以 `'30003'` 均创建并放行；actor/conversation 对应、回执只到对应 chatId。L16 |
| A03 | 非管理员及身份错配者无权限 | **PASS** | 非管理员 30003、管理员在对方私聊等全部 `ok:false 仅管理员本人私聊可用`；不建任务/Agent、不发回执。L17 |
| A04 | 群聊即使携带管理员 QQ 也不能获得后台执行权 | **PASS** | runner 均拒；直接 `launchTaskAgent` 在 `agents.create` 前抛来源身份不匹配；Agent 创建计数 0。L18 |
| A05 | `ownerId`/`chatId` 不匹配在创建 Agent 前拒绝 | **PASS** | 7 组坏来源（错配私聊、群聊、畸形/空等）7/7 在创建前拒绝；`records=0`、`workspace.attachCalls=0`。L19 |
| A06 | 伪造、复制、反序列化 RuntimeContext 无法授权 | **PASS** | 浅拷贝/JSON 反序列化/重新冻结/改原型 4 种均 `unknown-context`；写冻结字段抛 TypeError；缺校验器 `validator-unavailable`；畸形返回 `true` 拒绝；预塞伪造对象被 bridge 忽略并重签可信 ctx、合法 Agent 放行。L20 |
| A07 | 生命周期转换后旧快照失效 | **PASS** | cancel 后旧 `running` 快照验证 `unknown-context`、guard 拒；旧 `cancelling` 不能转 failed；最终新快照 `cancelled`，旧快照仍无效。L21 |
| A08 | 多管理员/多任务上下文隔离 | **PASS** | T1/T2 Session 与 contextId 不同；交叉 Agent 被拒上下文不匹配，交叉校验分别 session/task/actor/conversation-mismatch；事件不串;取消 T1 不影响 T2 完成；通知各自私聊。L22 |
| A09 | 运行中撤权即时拒绝并自动取消己方任务 | **PASS** | 改 `adminUsers` 后首次 dispatch 即拒 `/管理员权限/`；500ms tick 后 `authorityLost=true`、`cancelling`、`Agent.cancel` 1 次、只 kill 己方 owned-job、最终 `cancelled`；整体替换 `policy` 对象同样即拒。L23 |
| A10 | 账号连接代际/替换使旧任务授权失效 | **PASS** | 真实 `OneBotConnection` reverse + fake ws peer：attach socket2 后 `accountGeneration` +1；旧任务 guard 拒连接/账号代际，新任务用新 generation 放行；仅推进代际也使新任务拒。L24 |
| A11 | 被替换旧 socket 的迟到 close 不污染新代际 | **PASS** | socket1 被 socket2 替换后旧 close 不改 socket2/connected/generation=2；新 pending call 正常 resolve；只有当前 socket2 close 才 disconnected 并代际到 3；socket3 后旧 close 均无影响。L25 |
| A12 | guard 的校验器异常/畸形返回也必须 fail closed | **PASS** | **修复后**：注入各 getter 抛错、`validateRuntimeContext` 抛错/缺失/返回 true、runtimeContext/task/admin/generation/bot/now/execution 等畸形输入全部返回拒绝字符串，无异常逸出、无放行。修复前校验器抛错从 `guard()` 逸出 `Error: validator unavailable`。AB 日志 L26；`logs/ab-pre-fix-A.log` L12/L25–L28；提交 `b445e76` |

### 3.2 B：任务生命周期与清理（11/11 PASS）

证据等级同 A（受控宿主，fake Agent 的 cancel 为合作式）。主证据 AB 日志与 `test/acceptance-ab-task-lifecycle.test.mjs`。

| ID | 简述 | 状态 | 结果 / 证据摘要 |
|---|---|---|---|
| B01 | 正常完成、唯一通知与幂等收尾 | **PASS** | `completed`、result 正确、ctx `completed`；turnsStarted/modelSteps/toolCalls/toolResults 各 1、toolErrors 0；`sent-confirmed` 且只 1 条完成通知；二次 finalize 不改状态/不重发；guard 拒；active/bySession=0、workspace 解绑、dispose=1。AB 日志 L27 |
| B02 | 运行中取消与排队取消 | **PASS** | 运行中→`cancelling→cancelled`、error `已由主人取消`、Agent.cancel 1、只 kill owned job、唯一取消通知；排队任务直接 `cancelled`、error `已取消（尚未开始执行）`、Agent 创建数仍 1；T1 完成后 T2 不启动。L28 |
| B03 | 超时与创建期超时的终态 | **PASS** | **修复后**：运行中超时终态 `failed`、error `后台任务超时（60ms）；已请求取消`、ctx `failed`、Agent.cancel 1/dispose 1、1 条超时通知、guard 拒、无残留；创建期超时 `failed`/`创建执行会话未能及时完成`，迟到 handle 只 cancel/dispose、从未 start。修复前实际误为 `cancelled`。AB 日志 L29；`logs/ab-pre-fix-B.log` L3/L24–L38；提交 `b445e76` |
| B04 | 创建 Agent 期间用户取消 | **PASS** | 迟到 handle `start/followup=0`、cancel 1、dispose 1；任务 `cancelled`/`已在创建执行会话期间取消`/ctx cancelled；无 workspace 挂载残留、active/bySession=0、只 1 条取消通知。L30 |
| B05 | 创建 Agent 期间管理员撤权 | **PASS** | 迟到 handle 不 start、cancel 1、dispose 1；`cancelled`/`管理员权限已撤销`/ctx cancelled；`deliveryState=suppressed-policy`、`notified=true`（策略性抑制）、仅有接单回执、无完成/失败通知、guard 拒。L31 |
| B06 | 停止与重启恢复（离线/受控） | **PASS** | 受控离线：运行中 `runner.stop()` → `failed`/`宿主停止时任务已中断并释放执行会话`、dispose 1、active/bySession 0、停止期间不发通知、重复 stop 幂等；同 stateFile 新实例恢复为 failed、不重建 ctx/Agent/不重跑、`notifyPending` 恰好补发 1 条失败通知且不重复；创建中 stop → failed、未 start、cancel 1/dispose 1、无通知。**边界：真实配置热重载未在本 lane 运行，真实 DSH 配置热更新 NOT RUN；本项 PASS 仅指上述停止/恢复路径。** L32 |
| B07 | 重启不恢复授权，仅恢复合法排队任务 | **PASS** | 4 个持久化任务：只启动合法 T2 并完成；T1 running→failed/无 result/无 ctx；T4 伪造 ctx 被丢弃→failed/ctx undefined；T3 非管理员→cancelled/suppressed-policy；旧 session 迟到事件不改结果；失败通知恰好 1 次；落盘全非 running/queued 且无 ctx；第二次重启不启动任何任务。L33 |
| B08 | 重复取消、释放、停止幂等且不误伤 | **PASS** | 并发两次 cancel 均 `cancelling`，Agent.cancel 1、JobRegistry kill 1（stopping 后不重复）；终态 `cancelled`；第三次 `/task cancel` 返回 `already-terminal` 且只补一条状态说明（sent=3：回执+取消通知+说明）；重复 dispose 计数仍 1；重复 stop 状态/通知不变；`_deliverNotification` 返回 false 不再发。L34 |
| B09 | 创建期超时与迟到 handle、排队取消 | **PASS** | 终态 failed(timeout) 后迟到 handle 仍只 cancel 1/dispose 1、从不 start，状态/ctx 保持 failed，仅 1 条失败通知，额外等待不变；排队取消的 T2 永不创建 Agent、无 startedAt，T1 完成后仍 cancelled。L35 |
| B10 | 终态后迟到事件/篡改状态无法恢复授权 | **PASS** | 更高 seq 的 turn/step/tool 结果、伪造 assistant 文本、重复 turn/end 全部被忽略，统计/结果/通知数/lifecycle 不变；强改 `status=running` 后旧快照已被撤销，guard 返回 `unknown-context`；二次 finalize 无改/不重发。L36 |
| B11 | 资源清理与桥停止订阅释放（受控宿主） | **PASS** | 受控测试计时器包装：正常完成与取消后 500ms interval、45s deadline 均归零；Agent dispose 1、workspace attached 0、active/bySession 0、task 内部 timer/dispose/stopResolve 均 undefined；取消只 kill 己方 owned-job，foreign/unowned/stopping 未触碰；`bridge.stop()` 释放 sessionEventOff/sessionFlushOff/streamEventOff 各 1，registry.stop 与 asyncTasks.stop 各 1。**真实宿主清理旁证**：集成后 `stage_cli` 的 `task-agent-host` 输出 `cleanup passed`，但 B11 本项断言本身为受控宿主。L37–L38；`stage_cli-20261229-091350-integrated.stdout.log` |

### 3.3 C：真实 Windows shell / Job 取消（10/10 PASS，最终集成重跑）

证据等级：**真实 Windows DSH 工具与服务**（只读加载安装版 `dsh-tool-pwsh/pwsh-local/jobs-local/tool-jobs/tools/agent/agent-loop` 等 0.3.0-rc.5，真实 `powershell.exe`、真实 Node24 父+孙进程、真实 JobRegistry）叠加**隔离合成 LLM/连接/投递 stub**与仓库真实 OneBot overlay。进程退出时刻为 10ms 轮询观察值（真实退出在该时间之前至多约 10ms）；心跳冻结是独立旁证。主证据：`artifacts\logs\cde-final-integrated-20261229-091621\summary-C.json`、`events-C.jsonl`、`preserved-cases\`、`run-summary.json`（下称 CDE 最终集成测试日志）。

| ID | 简述 | 状态 | 最终集成实测 / 备注 |
|---|---|---|---|
| C01 | 前台正常命令返回真实输出 | **PASS** | 经真实插件任务→AgentLoop→DSH `pwsh`→`pwsh-local`→`subprocess-local`；任务 `T1 completed`，工具输出匹配（`CDE-C01-OK`）。与 lane 一致 |
| C02 | 前台长跑进程树收到 `/task cancel` 后退出 | **PASS** | 真实 pwsh→父 node→孙 node 共 3 个真实进程，取消请求后约 **1ms**（10ms 轮询）全部退出；任务 `cancelled`，心跳冻结；随后约 1.3 s 观察窗见 C10。与 lane 一致 |
| C03 | 任务期限到期的真实进程终止 | **PASS（含观察）** | 仅本场景 `AsyncTaskRunner.cfg.timeoutMs=3500`，**不发取消命令**，期限 `2026-12-29T01:16:27.437Z`；3 个真实进程在 deadline 后约 **12ms** 全部退出，父/孙心跳计数与最后时间戳冻结，任务终态 `failed`、error `后台任务超时（3.5s）；已请求取消`。**集成行为变化**：b01d00d lane 原观测终态标签是 `cancelled`（宽限文案）；合并 AB 的 D2/B03 修复后，runner 自己发起的超时不再被 bridge 设置的 `cancelRequested` 误分为人工取消，正确归为 `failed(timeout)`。仍 PASS：约束是 deadline 确实终止进程且非 completed，不是标签。C03 探针的旧静态备注已随 `94c61a1` 按实测标签更正；lane 原始日志未改 |
| C04 | 管理员撤权后进程退出 | **PASS** | 运行中把合成 `deps.policy.adminUsers` 改为 `['20002']`，不直接调取消 API；真实 ChatBridge 权限监视触发，撤权后约 **14ms**（10ms 轮询）三进程全退；任务 `cancelled`、`authorityLost=true`、`runtimeContextLifecycleAfter=cancelled`，心跳冻结。与 lane 一致 |
| C05 | 插件停止后进程退出 | **PASS** | 调真实 `ChatBridge.prototype.stop()`→`AsyncTaskRunner.stop()`；调用后约 **14ms** 三进程全退，`stop()` 17ms 返回；任务 `failed`、error `宿主停止时任务已中断并释放执行会话。`、`runnerActiveAfter=0`；`jobsAfter` 只剩其他场景共享已终结记录，无己方 running/stopping。与 lane 一致 |
| C06 | 真后台 Job 启动、取消、清理 | **PASS** | 真 `run_in_background:true` 生成 `pwsh-6575d9950d8c41fc`（owner=Agent ID、kind pwsh），真 `job_kill` 返回 `isError=false`；约 1ms 后三进程全退，Job 终态 `killed`，心跳冻结；任务随后取消，清理后自有 Job 残留 0。与 lane 一致 |
| C07 | 父子进程/Job 残留检查 | **PASS** | 聚合 8 个真实心跳场景（C02/C03/C04/C05/C06/C08-A/C08-B/C08-shared）共 **24 个记录 PID**，最终 `residuals=[]`、`finalResidual=[]`、`running jobs left=0`、`forcedKilledOwnProbe=[]`（未靠事后强杀掩盖）。与 lane 一致 |
| C08 | 只取消当前 Agent 的 Job，不影响其他 Agent 或共享 Job | **PASS** | A/B 各为 owner 任务，另建 `owner=null` 共享 Job；只取消 A 后 A job killed/进程退，B 与共享仍 `running`、PID 全活且心跳继续增长；随后分别正常取消 B、kill 共享。与 lane 一致 |
| C09 | 重复取消不异常、不误杀 | **PASS（含观察）** | 4 次重复：再次 `/task cancel` 返回 `already-terminal`；`bridge.cancelOwnedJobs` 返回 0；`agent.cancel` 已 resolved 无异常；B/共享仍 running。观察：直接对已被 DSH 正常移除的 Job id 调底层 registry 会抛 `JobError: unknown job`，这是底层 registry 语义，不是用户取消入口；已保留原始观察不计失败。与 lane 一致 |
| C10 | C02 退出后心跳冻结、无残留输出 | **PASS** | 复用 C02 的真实进程/心跳冻结证据：退出后约 1.3 s 观察窗父/孙心跳行数及最后时间戳完全不变，`stillAlive` 全 false。与 lane 一致 |

### 3.4 D：真实 Windows 文件副作用与报告一致性（5 PASS / 2 FAIL）

证据等级同 C，真实 `dsh-fs-local` + 真实 DSH `write`/`edit`/`apply_patch`，所有文件在本次 scratch 的 `work\dXX`，完整 sha256/mtime/内容/目录快照在 `summary-D.json`、`events-D.jsonl`、`preserved-work\`。

| ID | 简述 | 状态 | 最终集成实测 / 备注 |
|---|---|---|---|
| D01 | 正常 write 创建、edit 替换、apply_patch 更新+新增 | **PASS** | 三者均成功；`main.txt` 从写后哈希到 edit/patch 后 `e9681b74…`、`added.txt` `c0a5eb4e…` 与报告 value/render 一致；patch `cancelled=false`、两个操作 completed。与 lane 一致。最终集成日志 summary-D |
| D02 | 文件操作开始前预取消，无写入 | **PASS** | 预取消 signal 下 `write`、`apply_patch` 均 `Error: tool call aborted before dispatch`；目标 sha256/mtime 不变、目录无新增/staging。与 lane 一致 |
| D03 | 文件发布过程中取消，核对实际落盘 | **PASS** | 经真实 `LocalFileSystem.internals.inspectTemp` 检查点：临时文件已写并 sync 48,001 B（sha `5d9f0e09…`），目标尚未 rename；注入 abort 后工具报 `write aborted`，目标仍原 sha `1ec83a8f…`/mtime 不变，staging 清理；再等 1,400ms 仍未发布、目录无临时文件。与 lane 一致 |
| D04 | 多文件 patch 首文件提交后取消：部分应用与报告 | **FAIL** | **上游未修**：真实磁盘 a 从 `cb71bfe…`（23 B）变为 `981292ac…`（38 B）已提交，b 保持 `2e22d183…`（23 B）未动，无回滚；但 `ctx.tools.execute` 最终结果为 `isError=true, value=null, error={message:"tool call aborted", info:{code:"ABORTED"}}`，`cancelled=undefined`、`operations` 空，调用方不会被告知 a 已修改。根因在安装版 DSH 0.3.0-rc.5 `dsh-tools` pipeline，见 §4.3。lane 与最终集成一致 FAIL |
| D05 | 管理员撤权后拒绝新文件修改 | **PASS** | 撤权前真实 write 成功（`ALLOWED-BEFORE-REVOKE`）；撤权后真实 guard 在 dispatch 前拒绝 `write`/`edit`/`apply_patch` 三者，均为 `任务发起人已不再具备管理员权限，已拒绝工具调用。`；无新文件、旧文件哈希/mtime 不变。与 lane 一致 |
| D06 | 任务结束后迟到写入 | **PASS** | 真实 pwsh 写 `ready.txt` 后 `Start-Sleep 1600ms` 再写 `late.txt`；ready 出现后取消，进程退出；等待 2,300ms（>1,600ms 延迟）后目录仍只有 ready，`targetExists=false`；D03 已取消发布 1,400ms 后仍未落盘。与 lane 一致 |
| D07 | 工具报告与实际文件内容一致性 | **FAIL** | 一致部分：write create/edit/正常 patch、D02/D05 拒绝、D03 aborted 均与磁盘一致（`writeCreateConsistent/editConsistent/normalPatchConsistent/cancelledWriteTruthful=true`）。不一致：D04 实际改了首文件，外层结果却只报泛化 `tool call aborted`/`value=null`，无 `cancelled`、operations、affectedPaths 或已改说明；`partialPatchTruthful=false`。与 D04 同一上游根因；lane 与最终集成一致 FAIL |

### 3.5 E：DSH CUA 桌面控制（E01–E08 全部 BLOCKED）

已查实事实：安装版 0.3.0-rc.5 的 `dsh-cua`、`dsh-cua-windows` 原生 payload/helper 存在（`native\bin\win-x64\dsh-cua-windows.exe` 等）；为不污染生产 helper，把 native 目录复制到隔离 scratch，隔离 Node24 挂载真实 `dsh-tools/dsh-subprocess-local/dsh-agent/dsh-agent-loop/dsh-computer-use/dsh-cua-windows` 并以副本 helperPath、`blockSystemInput:true`、禁系统输入等限制启动。实测 `computerUse? true`、`cua windows mounted ms 47 tool? true`、合成 Agent 可见 `cua` 工具；但随后真实调用 `ctx.tools.execute` 的 `cua.getCapabilities` 与 `listApps` 均失败：`{"message":"NATIVE_IO: Writing a helper request failed","info":{"name":"NativeError","code":"NATIVE_IO"}}`。尚未到达任何窗口/输入阶段；未发送任何鼠标、键盘、窗口激活或截图请求，未触碰生产 helper。证据 `logs/cde-e-isolation-attempt.log`、lane 报告 §6。集成最终重跑只跑了 C,D；E 状态保持 **BLOCKED**。

| ID | 简述 | 状态 | 原因 / 证据摘要 |
|---|---|---|---|
| E01 | 正常桌面控制 | **BLOCKED** | native helper 通道首个请求即 NATIVE_IO 写失败，未连通、未观察到任何窗口 |
| E02 | 操作前取消 | **BLOCKED** | 无可用已授权窗口/session，未做 |
| E03 | 操作过程中取消及原生 cancel ack | **BLOCKED** | 仅静态源码辅助，无设备内实测，不记 PASS |
| E04 | 管理员撤权后拒绝新桌面操作 | **BLOCKED** | 未走到窗口工具；插件 guard 静态同 D05 不等同 CUA 真机验收 |
| E05 | 取消确认及连接异常处理 | **BLOCKED** | 唯一真实观测是初始化阶段 NATIVE_IO 失败，不构成 cancel ack/disconnect 场景证据 |
| E06 | held key/mouse button 清理 | **BLOCKED** | 从未按下任何键/按钮；`held-inputs.ts` 仅静态资料 |
| E07 | 宿主停止后无残留输入状态 | **BLOCKED** | 未进入输入状态；生产未停止/未为测试重启 |
| E08 | 取消结果与实际测试窗口状态一致 | **BLOCKED** | 未创建/操作任何测试窗口 |

### 3.6 F：通知、账号围栏与异常恢复（修复后 11/11 PASS）

证据等级：**真实模块 + 合成 OneBot transport + 真实临时文件/子进程**。实际执行真实 `AsyncTaskRunner`、真实 `ChatBridge.createAsyncTaskRunner()` 装配、真实 `OutboundPipeline`（既有 sandbox helper 复制真实 `outbound.js`，外围最小桩）、真实 `RuntimeContextV1`；transport 为测试内 `FakeOneBotTransport`（记录 `send_msg`/账号/代际/message_id，可挂起、断线、切号），`launchAgent` 为可控合成句柄，不调用真实模型；每用例独立临时目录与真实 `tasks.json`。**不是真实 DSH Desktop/QQ/NapCat WebSocket/模型验收。** 证据 `logs/fg-final-acceptance-tests.log`、`test/fg-task-notification-acceptance.test.mjs`、`FG-ACCEPTANCE.md`。

| ID | 简述 | 状态 | 结果 / 证据摘要 |
|---|---|---|---|
| F01 | 正常任务完成通知 | **PASS** | 账号 A=`50001`、管理员 10001 私聊；真实 runner + 合成 handle，仅 1 条完成通知含合成结果、来源 A；内存/磁盘 `completed/sent-confirmed/notified=true` |
| F02 | 任务取消通知 | **PASS** | `/task cancel` 后 handle cancel+idle；`cancelled`/原因 user，仅 1 条已取消通知，磁盘 `sent-confirmed` |
| F03 | 任务失败通知 | **PASS** | 合成 `turn/end error` → `failed`，仅 1 条执行失败通知含错误；磁盘 failed/sent-confirmed；max-tokens 失败既有回归通过 |
| F04 | 发送前撤销管理员 | **PASS** | claim 持久化暂停期间 `adminUsers=[]` 再放行：无完成通知，只有原回执；`delivery=suppressed-policy/blocked, notified=true` |
| F05 | 发送过程中连接断开 | **PASS** | 在途 `send_msg` 已 claimed 时断线拒绝 pending；落 `outcome-unknown/failed/notified=true`，send_msg 共 2 次（回执+通知）；重连后再 notify 不再发送，磁盘保持 unknown |
| F06 | 通知发送过程中切换账号 | **PASS（修复后）** | 三边界：a) claim 持久化期间 A→B，复核失败→`suppressed-policy`，transport 只有 A 回执；b) 在途 send_msg 挂起时 A→B，旧连接迟到 ack 不记 sent-confirmed→`outcome-unknown`、不重发；c) runner 已交出站、outbound 微任务提交前 A→B，提交点账号复核失败→只 A 回执到达、`outcome-unknown`。修复前 F06a/b 失败。`fg-probe-before.log` vs `fg-final-acceptance-tests.log` F06a/b/c；提交 `d82e51f` |
| F07 | 回执缺失→outcome-unknown | **PASS** | transport 返回 `{}` 无 message_id：尝试 1 次，`delivery=outcome-unknown/failed/notified=true`，磁盘同；不伪造 sent-confirmed |
| F08 | 结果未知不盲目重发 | **PASS** | 通知请求已可能到达但报回执超时错误；随后并发 3 次 notify、停止旧 runner、同文件新 runner 再并发/重复 notify：累计 send_msg 仍 2（回执+通知），恢复后 0 新增，磁盘 unknown/notified=true |
| F09 | claim 持久化后宿主崩溃恢复（模拟崩溃） | **PASS** | 真 `spawnSync` Node 子进程；claim 已真实写入临时 `tasks.json`、进入 sendToChat 时 `process.exit(0)`，未返回回执、未写终态；父进程读真实文件重启 runner：completed/result 保留、delivery 改 `outcome-unknown`、重复 notify 0 发送。**是真实子进程退出，不是真实 DSH 进程崩溃** |
| F10 | 重复事件/重复恢复不重复通知 | **PASS** | 同 seq assistant 消息重复/不同正文、重复 turn/end（伪造 error）、终态后旧事件全部不覆盖结果且不重发；总 transport=2（回执+完成通知）；连续新 runner 恢复各 0 新增，磁盘 sent-confirmed；F10b 同账号 pending 恢复恰好补发 1 次并含原结果，证明账号绑定未误伤同账号 |
| F11 | 旧账号结果不泄漏到新账号上下文 | **PASS（修复后）** | a) A 下产生机密结果、切 B 后 `/task status` 不可见（ok=false、无结果 canary），旧 handle idle 被拦为 `cancelled`、不写 result、`suppressed-policy`，B 无旧结果通知；b) A 的 T1 运行/T2 排队，切 B 后 T1 idle：只启动/处理 T1 的旧 handle 1 个、T2 不启动，两者 cancelled+suppressed、磁盘 accountId=A 无 canary；c) A 已落盘 completed+pending，B 启动恢复不发送、`suppressed-policy`。修复前 F11a/b/c 失败。提交 `d82e51f` |

### 3.7 G：Token 与性能观测（7/7 PASS；仅合成 usage / 本机微基准）

证据等级：**真实观测模块 + 合成流/usage**。加载真实 `host-model-call.mjs`（仅 `model-catalog.mjs` 用空符号桩）与真实 `model-invocation-journal.mjs`（仅三个 npm-only 辅助用无副作用桩）；`observedCall()` 复现 Life `index.js` 中 `invokeMemoryPrompt`/`invokeInteractionPrompt` 的 try/catch + `journal.record` 形态，未完整启动 1.15 MB Life 插件入口和 DSH `apply(ctx)`；QQ usage 用真实 `AsyncTaskRunner` + 合成 handle 投影；G07 用真实 `createTaskRuntimeGuard` + 真实签名/校验 `RuntimeContextV1`。**全部 usage 为合成，0 次真实模型调用，不是实盘计费/真实供应商用量验收。** 证据 `logs/fg-final-acceptance-tests.log`、`test/fg-token-observability-acceptance.test.mjs`、`FG-ACCEPTANCE.md`。

| ID | 简述 | 状态 | 结果 / 证据摘要 |
|---|---|---|---|
| G01 | 调用次数与 usage 记录 | **PASS（限 Host one-shot 合成路径）** | 真实 `runHostModelText` + journal，3 次合成 provider stream 各一个 usage 快照：`streamCalls=3`、`recent().length=3` 一行一次调用；completed=3/reported=3/coverage=1；provider/model/usageStatus/usageSource=`host-model-call` 落盘。合成 usage 非实盘 |
| G02 | input/output/cacheRead/cacheWrite/total 语义 | **PASS** | 重复 usage chunk 只留一份；input=11 不混 cache，cacheRead=20、cacheWrite=3 独立，output=7 不重复累加 reasoningTokens=5，total=41 保留权威值；缺 total 但四分项齐时 raw 保留 null、journal 仅在四分量均已知时重建 10；权威 total=9 与分项和不一致时原样保留；汇总 totals `{input:16,cacheRead:23,cacheWrite:5,output:11,total:60}`；QQ `/task` 以 `uncachedInput+cacheRead+cacheWrite+output` 重建 total（合成 41/12），仅在四个投影值均为非负安全整数且 `_usageReported` 时记录 |
| G03 | usage 缺失保留未知，不填虚假零 | **PASS** | 成功无 usage → `not-reported`/usageSource null；usage 前失败 → `unavailable-before-finish`；部分合法样本只保留合法分项其余 null（input=5、cacheRead/cacheWrite/output/total=null）；全非法/超安全整数 → `not-reported` 不造假零；合法全零 → 全 0 且 reported/provider；QQ `/task` 未上报时任务/磁盘无 `tokenUsage` 字段（非零值对象） |
| G04 | 取消/失败前已产生 Token 不得忽略 | **PASS（限已上报/可读取的合成路径）** | Host：yield usage 后 provider 抛错仍记 `failed/reported/provider` 且完整分量保留；usage 后 abort 同样保留；预取消 `unavailable-before-finish`；汇总 reported=3 totals 含前两次失败/取消 total=123。QQ：真实 runner 收到 usage 后 `/task cancel` → 任务 cancelled 仍保存 `{uncachedInput:11,output:7,cacheRead:20,cacheWrite:3,total:41}`；收到 usage 后 error → `{5,4,2,1,total:12}`，二者写入 `tasks.json`；无 usage 失败不写零 |
| G05 | 撤权/换账号代际后迟到 usage 不恢复授权 | **PASS（合成）** | 真实 signed ctx + runner 事件入口校验 + guard：先允许→`adminUsers=[]` 后迟到 usage/step/message 不写 `_usageReported/turnsStarted/modelSteps/_lastText`；guard 从允许→管理员拒绝→取消拒绝，恢复管理员列表仍拒；`accountGeneration 7→8` 后迟到 usage 不进任务并报账号代际；真实 journal 旧 scope late record 目标账号切换 `expectedScope=A` tag=B 时 `record=false`，B 0 行、A 仅保留早先合法行；不恢复授权 |
| G06 | 诊断不记录聊天正文/凭据/Session Token/敏感信息 | **PASS（模型调用诊断 journal）** | 合成 prompt/reply/供应商额外字段/原始错误/疑似 token canary 穿过真实 `runHostModelText→journal.record`；原始 jsonl、`recent()`、`dailySummary()` 均无 canary；只存 usage 数值，不存 reasoningTokens/providerRawPayload，原始错误只留 `errorKind=model-error`；行列白名单；含空格/敏感片段的 provider/model 回退 `unavailable`；无 prompt/reply/error 原文键。范围仅 invocation journal，未扫真实 DSH 日志/崩溃转储/QQ 传输日志 |
| G07 | 新权限机制是否增加模型调用/明显开销 | **PASS（本机合成微基准，观察性）** | 真实 `createTaskRuntimeGuard`（signed ctx 全允许）vs 空函数；warmup 2,000 后 7 轮 × 30,000 次，`hrtime.bigint` + `cpuUsage`。最终：空函数中位 **4.263 ns/op**（min 4.187 / max 9.587）；真实 guard 中位 **354.557 ns/op**（min 328.54 / max 454.917）；中位差约 **350.3 ns/op ≈ 0.35 µs/次**；其他 guard 运行中位约 331–355 ns/op。两路径模型调用计数均 **0**；guard 纯同步内存/策略校验、无 LLM/MCP/定时器/网络/文件。CPU 计数粒度粗，只说明进程内量级，不外推宿主整体耗时 |

### 3.8 逐项计数汇总

| 模块 | 项数 | PASS | FAIL | BLOCKED | NOT RUN | 主要证据等级 |
|---|---:|---:|---:|---:|---:|---|
| A RuntimeContext/权限 | 12 | 12 | 0 | 0 | 0 | 受控宿主（真实模块+fake host）+ 集成真实宿主交集 |
| B 生命周期/清理 | 11 | 11 | 0 | 0 | 0 | 受控宿主；B06 真实热重载未运行；B11 有真实宿主清理旁证 |
| C 真实 Windows shell/Job | 10 | 10 | 0 | 0 | 0 | 真实安装版 DSH 工具+真实 Windows 进程；合成 LLM/账号 stub |
| D 真实 Windows 文件副作用 | 7 | 5 | **2**（D04/D07） | 0 | 0 | 真实安装版 fs 工具+真实文件；D04/D07 上游缺陷 |
| E DSH CUA | 8 | 0 | 0 | **8** | 0 | 真实原生包隔离尝试，NATIVE_IO 阻塞 |
| F 通知/账号围栏 | 11 | 11 | 0 | 0 | 0 | 真实模块+合成 transport+真实临时文件/子进程；非真实 QQ/模型 |
| G Token/性能 | 7 | 7 | 0 | 0 | 0 | 真实观测模块+合成 usage+本机微基准 |
| **合计** | **66** | **56** | **2** | **8** | **0** | **PASS 数不等于真实宿主 E2E 通过数** |

## 4. 缺陷、根因、修复与回归

### 4.1 已修复缺陷

| 编号 | 根因 | 修复（集成提交） | 修复前 → 修复后证据 |
|---|---|---|---|
| **D1（A12）** guard 的 RuntimeContext 校验器抛异常未 fail closed | `overlay/dsh-onebot-qq/lib/task-profile.js` 的 `createTaskRuntimeGuard` 直接调用 `validateRuntimeContext(...)` 无 `try/catch`，且只判 `context.ok`；校验器返回 null/undefined 还会二次 TypeError。DSH ToolsService 外层虽会包成工具错误，但 bridge 的 500ms `checkAuthority()` 直接调 `guard({agent})` 未捕获，异常从 interval 逸出，无法转为撤权/拒绝 | `b445e76`：校验器调用包 `try/catch`，异常返回拒绝 `后台任务权限校验异常，已拒绝工具调用。`；`context?.ok !== true` 给 `invalid-result`；缺校验器仍 `validator-unavailable`；重生成 OneBot 发行补丁 | 修复前新 A 探针 11 PASS/1 FAIL，A12 抛 `Error: validator unavailable`（`logs/ab-pre-fix-A.log` L12/L25–L28）；修复后 A12 对全部异常/畸形输入均返回拒绝字符串、无逸出无放行，A/B 新探针 **24/24 PASS**（`logs/ab-post-fix-AB.log`），全套 235/235→最终 259/259 |
| **D2（B03）** 经真实 bridge handle 的运行中超时误报 `cancelled` | `AsyncTaskRunner._run` 超时分支先置 `timeoutRequested=true` 再调 `handle.cancel()`；真实桥 handle 见 running 就置 `cancelRequested=true`（dispatch guard 需要），runner 又以 `task.cancelRequested===true` 判终态，自己发起的超时被误判成用户取消 | `b445e76`：超时分支 `const cancelled = task.cancelRequested === true && task.timeoutRequested !== true;`；用户取消/创建期超时路径不受影响；重生成补丁 | 修复前 `logs/ab-pre-fix-B.log` L3/L24–L38：B03 实际 `cancelled`、错误为宽限文案、通知 `已取消`；修复后 B03 `failed`、`后台任务超时（60ms）；已请求取消`、通知 `超时`、ctx failed、Agent cancel1/dispose1、无残留，B 新探针全部通过；既有硬超时回归通过。**集成交叉验证**：真实 CDE C03 的终态标签从 b01d00d lane 的 `cancelled` 变为最终集成 `failed` + timeout 文案，进程仍在 deadline 后约 12ms 被终止、C03 继续 PASS（见 C03）。`logs/fg-probe-before.log` 中 B06/B07/B08 当时失败属探针期望过窄/时序计数，只修测试，不放宽产品断言 |
| **D3（工具链，非产品运行时）** 链接 worktree 的 `.git` 指针被隐私扫描误判 | `scripts/privacy-scan.mjs` 的 `walk()` 只跳过名为 `.git` 的目录；`git worktree` 中 `.git` 是含 `gitdir: <本机绝对路径>` 的普通文件，被当源码扫描并命中 `windows-user-path` | AB lane `4848ca3`/集成 `8d58eb8`；CDE lane `d1ce65c`/集成 `e0d8939`。两套等价修复合并为统一实现：先 `assertNoSymlink` fail-closed，再按 `SKIP_DIRS` 跳过 `.git` 文件/目录，不放宽其它规则；保留两套回归测试 | 修复前基线测试 210/210 pass 但 check-all exit1，命中 `[windows-user-path] .git:1` 本机用户目录路径（`logs/ab-check-all-before.log` L10–L13、L242–L243）；FG lane 同样只剩此命中、exit1（`logs/fg-final-checkall.log`）。修复后 AB 235/235 exit0、FG 233/233 其余绿；集成最终 **259/259、隐私扫描 174 文件通过、exit0**（`logs/check-all-final-20261229-091740.stdout.log`） |
| **FG-D1（高）** 任务通知/状态/排队未绑定发起账号，切号可泄漏或误报成功 | ① `AsyncTaskRunner` 任务记录只有 `chatId/ownerId`、无 `accountId`；创建/恢复/状态/列表/排队/事件/终态/`_deliverNotification` 只查当前管理员名单和连接状态，不查来源 bot；② 桥 `canNotify` 只看 `connection.connected===true`，同进程切号/socket 替换仍可 true；③ `OutboundPipeline` 从 runner 交文本到 per-chat 微任务真正 `send_msg` 之间有异步窗口无提交点账号校验。注入 provider 时旧持久化任务无 `accountId` 按未知来源 fail-closed | `d82e51f`（6 文件）：`async-task-runner.js` 增加可选 `getAccountId`、账号感知模式创建要求账号非空并记录/持久化 `accountId`；`_accountAllows` 缺失/空/异常/不一致 fail-closed；账号不匹配时隐藏状态/列表、排队取消、admission 拒绝、运行中事件忽略、idle 拦截不写 result、通知 claim 前/持久化后/发送前/发送后复核，切号保持 `outcome-unknown`；`bridge.js` 抽真实 `createAsyncTaskRunner()` 并注入 `getAccountId: () => connection.selfId ?? config.botQQ`；`outbound.js` 新增可选 `assertExpectedAccount` 在 enqueue work 起始与每次 `send_msg` 提交前读 `ctx.selfId()` 复核；重生成 OneBot 补丁 | 修复前 `logs/fg-probe-before.log`：首版 14 探针 9 PASS/5 FAIL——F06a 切号后旧通知经 B 发出并 sent-confirmed；F06b 切号后旧 ack 判成功；F11a B 下 status 返回旧结果；F11b 旧排队任务在 B 下启动（actual 2 expected 1）；F11c B 恢复并发送 A pending（actual 1 expected 0）。修复后 `logs/fg-final-acceptance-tests.log`：F 16+G 7=**23/23 PASS**；F10b 同账号恢复仍恰好通知一次；独立旧 runner 未注入 provider 的既有测试保持旧行为。真实 WS/模型仍未运行，账号竞态边界见 §5 |
| **r3-stage 探针缺陷** 真实宿主探针对象/过期期望错配 | `scripts/verify-task-agent-host.mjs` 把 `launch()` 返回的 `handle.agent`（真实 `ReactLoopAgent`，只有 `id/session/cancel/whenIdle`）当桥 handle，用 `b.agent.id` 导致 TypeError；对裸 Agent 调 `cancel` 绕过桥 `cancelOwnedJobs`；裸 Agent 无 `dispose`；期望 `executed=[a,b,b]` 过期（实际只允许两次 `probe_noop` + 一次 `probe_wait`） | `310ac8f`：`b.agent.id→b.id`；取消走 `handles[1].cancel({kind:'user'})`；释放走 `handles[1].dispose()`；期望改 `[a.id,b.id]`；新增只加严断言（owner/status、killed detail `/task cancellation/`、cancelRequested、lifecycle cancelling、dispose 后 Job 移除、摘要由实测推导并自检 serial=7/executed=2/handles=3）；同步 `docs/TASK_AGENT_HOST.md` 纠正过期说明。**不改产品或门禁** | 预检测试 `stage_cli-20261229-085317` exit1，`verify-task-agent-host.mjs:150` TypeError，约 2.03 s，未到两次 CLI；修复后官方入口连续 3 轮 exit0（4067/4057/4062 ms），每轮两次 `STAGE_READY`、`effects=83/released=83`；集成 HEAD `2e16f267` exit0；最终 `94c61a1` 复核 exit0 4048ms（`logs/stage_cli-20261229-091809-final.stdout.log`）；`task-agent-host` 摘要 3 agents/8 calls/3 allowed/5 denied/2 invalid origins rejected/1 in-flight policy cancel zero commits/1 Agent-owned job killed+awaited/cleanup passed |
| **CDE 探针路径适配** 集成到 `repo\scripts` 后根路径算错 | `scripts/run-cde-acceptance.mjs` 原 `R3=resolve(LANE,'..','..')`；在 `lanes/cde/scripts` 上层两级是 `r3-acceptance`，在集成 `repo/scripts` 上层两级变成 `default-workspace`，导致找错 `upstream`、`scratch`、`artifacts` | **`94c61a1e2780f78c351ef425dc98714a7c519e98`**：基于脚本自身位置，`LANE=resolve(SCRIPT_DIR,'..')`；`findAcceptanceRoot` 从 `LANE` 向上找最近同时含 `upstream/onebot-0.12.1/package` 与 `artifacts` 的祖先为 `R3`，同时兼容 `lanes/<lane>/scripts` 与 `repo/scripts`；找不到时明确报错。另把 `verify-cde-runtime.mjs` C03 的静态备注改为按任务记录说明集成后为 `failed`、原基线为 `cancelled`，不改断言/放宽阈值 | 修复前集成调用 exit1（约立即），`Error: upstream copy not found: ...\default-workspace\upstream\onebot-0.12.1\package`，未创建 scratch（`logs/cde-final-integrated-prefix-path-error.log`）。修复后集成测试真实重跑两次：09:15:24（40454 ms）与最终 09:16:21（40427 ms）均 C 子进程 exit0、10/10 PASS；D 精确复现 5 PASS/2 FAIL；`scratchRemoved=true residual=0`；环境记录 `lane=...\r3-acceptance\repo`、installed 哈希与工作树 overlay/shared 一致（含 AB/FG 修复版本 `bridge.js 6c471d8d…`、`async-task-runner.js f0b1fea1…`、`task-profile.js da32c7ff…`）。lane 可复用同一解析逻辑（向上找到 r3-acceptance 仍成立）。原始 lane 报告与 `cde-20261229-final` 测试日志未覆盖 |

### 4.2 集成后 CDE 与 lane 对照

- 最终集成重跑结果：C01–C10 **全部 PASS**；D01/D02/D03/D05/D06 PASS；D04、D07 **FAIL**；E 保持 **BLOCKED**。除 C03 的终态标签随 D2 修复由 `cancelled` 变为 `failed`（并同步给 C03 探针备注）外，其余各项终态/断言与 lane 报告一致；毫秒值存在正常调度波动（例如 C02 1ms、C03 deadline 后 12ms、C04 14ms、C05 14ms、C06 1ms；lane 为 1/14/10/24/1ms 量级），均为 10ms 轮询观察值。D04 首文件哈希变化 `cb71bfe…→981292ac…`、b 不变，D07 报告缺失部分结果，与 lane 相同。没有发现由 AB/FG 集成引入的新 CDE 缺陷。原始 lane 测试证据在 `artifacts\logs\cde-20261229-final\` 与 `artifacts\reports\CDE-ACCEPTANCE.md`，本报告不覆盖；集成摘要另追加到该报告末尾。

### 4.3 未关闭的上游缺陷：CDE D04 / D07（FAIL，未改上游）

- **现象**：单次 `apply_patch` 两文件 Update，首文件提交后、循环进入第二文件前收到取消：磁盘 a 确认已提交（38 B 新哈希、无回滚），b 保持旧内容；但外层 `ctx.tools.execute` 最终只返回 `isError=true, value=null, error.message="tool call aborted", error.info.code="ABORTED", text="Error: tool call aborted", meta=null`，无 `cancelled`、无 operations、无 affectedPaths、无“首文件已改”文本。调用者/模型/宿主若只看结果会误以为未执行；这是“报告与实际不一致”（D07）而非执行器错误回滚（D04）。
- **根因（安装版 DSH 0.3.0-rc.5 实际源码，lane 报告 §4）**：
  1. `dsh-tool-fs/src/patch/execute.ts::commitPatch` 顺序提交、无回滚，是明确的 partial-completion 语义：首操作完成后 emit `fs/observed`，循环顶部再检查 abort，取消则 break，首操作 `completed`、后续 `skipped`、`cancelled=true`。
  2. `dsh-tool-fs` 的 `apply-patch-output.ts::renderPatch/patchStopped` 本可渲染 `Patch stopped after 1 of 2 operations. Completed: M …a.txt …`，内层工具并非不报。
  3. 上层 `dsh-tools/src/pipeline.ts::dispatchToolBody`（约 394–398 行）在 `await tool.execute(...)` 正常返回后先 `createSuccessResult`（仍带完整 value/render），随即 `return isAborted(signal) ? toolAbortedResult(result) : result`。只要调用 signal 同时已 aborted，任何正常返回（含工具自报部分完成）都被 `toolAbortedResult(prior)` 替换；其约 888–899 行只保留 `additionalContexts`，丢掉 `prior.value/content/meta`，统一生成 `Error: tool call aborted`。对照：抛出具 `HarnessError` 身份的错误走 catch 分支可保留分类/消息。
- **最小修复方向（上游/主代理决策，不在本验收分支实施）**：首选 `dsh-tools` 在 aborted 时保留已明确返回的部分结果/业务错误，至少 `toolAbortedResult(prior)` 保留 `prior.value/content/meta`，或以 typed `OutcomeUnknown/Partial` 使 `apply_patch` 的 `cancelled=true` 与 completed/skipped 可达调用方；临时替代是 `apply_patch` 在 `patchStopped(value)` 时抛带 `renderPatch(value)` 的 `HarnessError`（如 `PATCH_PARTIAL`）走保留消息路径；两条都须回归正常未取消 patch。OneBot 宿主层若拿到部分结果，应标记“结果未知/部分完成，需复查文件”，不得写成已回滚/未执行。
- **本次处置**：未修改 `D:\AI\resources\app\dsh\node_modules` 或任何上游源码，未伪造生产补丁，不把建议算作修复。集成最终重跑仍 **D04 FAIL、D07 FAIL**，直到上游在固定 DSH 版本落地并有自动化回归。

### 4.4 E BLOCKED 根因与后续

- 直接原因：隔离进程中真实原生 provider 可挂载、`cua` 工具可见，但 `getCapabilities`/`listApps` 首个真实请求返回 `NATIVE_IO: Writing a helper request failed`（NativeError NATIVE_IO），native helper 通道未连通。不能确定是隔离复制/权限/helper 启动协议还是 DSH 0.3.0-rc.5 原生驱动问题；未尝试连接、激活、终止或重启生产已有 helper，也未做任何真实输入。
- 后续需在可信桌面隔离环境让同版本 CUA helper 成功 handshake，再专建无害测试窗口重跑 E01–E08，或由原生驱动维护方排查 NATIVE_IO。**不得用模拟结果补位，E 保持 BLOCKED。**

## 5. 风险、未验证与限制

1. **RuntimeContext 覆盖范围仅是 QQ `/task` per-Agent slice**：`turn=null`（未传并验证入站 message/turn ID）；`accountGeneration` 是 OneBot 连接进程内单调计数，重启重置，非 Life/B站共用 durable generation；sessionGeneration 未接入所有调用方；未推广到 Life 主 Session、B站登录绑定、父子 Agent/continuation、模型 usage 与所有 privileged boundaries/外部副作用入口。guard 只阻止新 dispatch，已开始的 shell/文件/桌面副作用依赖具体工具的合作取消与提交点复核；合作取消有检测延迟，不能撤销已执行动作。
2. **D04/D07 仍是真实数据完整性风险**：真实 Windows `apply_patch` 部分提交后取消会把已落盘改动对调用方隐藏，可能引发重复应用/误判/后续写入冲突。P1 固定宿主版本上未关闭。
3. **CUA/桌面完全未实机验证**：E01–E08 BLOCKED，无窗口控制、无 cancel ack、无 held-input cleanup、无宿主停止后输入状态证据；生产 helper 未触碰也未验收。
4. **真实账号/模型/网络未端到端**：0 次真实模型调用，未连接真实 QQ/NapCat/OneBot WebSocket 或 B站，未发送真实消息、未跑真实支付/计划任务。F/G 的 PASS 不代表真实供应商 usage/真实断线切号时序。真实 DSH staging 是隔离合成模型/账号的 DSH runtime，不是真实 QQ/模型。
5. **F 账号围栏限制**：防线依赖 bridge 传入的当前 `connection.selfId`（未知时 fail-closed），未绑定 socket 对象或 durable accountGeneration；若真实连接已替换到另一账号但 `selfId` 尚未被新账号帧刷新，或同 `selfId` 被不同后端复用，仍可能识别为旧账号（真实传输竞态未测）。升级前遗留无 `accountId` 的 pending 任务在账号感知 wiring 下 fail-closed 抑制不补发，是取舍；真实生产数据迁移未测，需带外诊断/人工确认。通知成功不持久化 `message_id`；`attempts` 是执行尝试不是通知尝试；`receiptMessageId` 仅回执标记，不是逐尝试通知账本。
6. **A/B 其他未测边界**：B06 只验证离线 stop/恢复，真实配置热更新、真实重载未运行；超时与用户取消同时发生的微妙竞态未穷举（现语义：deadline 先到即 failed(timeout)，用户取消先处理且及时 idle 则 cancelled）；重复 stop 时序下 bridge handle.cancel 可调 1–2 次，依赖 DSH `agent.cancel` 幂等，fake 仅计数；B11 终态任务保留小型诊断字段 `_token/_done/_lastText/_reason/_lastEventSeq` 到历史裁剪，不含 timer/Agent/订阅/权限，runtimeContext 不持久化恢复；真实 OneBot forward 拨号 generation 只代码审查、真实 NapCat 重连未测；旧 socket 迟到 `message` 帧在 `connection.js` 仅在更新 `lastPongAt` 前判断 socket，随后仍可能调 `onFrame`，A11 只验收迟到 close，此理论风险未构造利用/未修，建议后续 P1 加固。
7. **G 覆盖边界**：G01–G04/G06 只验证 Life one-shot Host 观测路径与 QQ `/task` 聚合投影，未覆盖全部模型入口（视觉、记忆/关系提炼的 Headless/Python/MCP、模型连接测试、QQ 普通前景/后台逐 provider attempt 等）；journal 行数=包装调用数，不等于供应商内部实际请求/重试次数；usage 全合成，不能当真实费用/用量；24–48h 观测窗口未做。G04/G05 只保证“已上报且可读到的 usage”在取消/失败保存；撤权/换号后才到达的供应商计费不会归属归档（不恢复授权但成本会缺失），真实 provider 取消后迟到 usage/内部重试/超时计费未测。G06 仅 invocation journal，未开 raw model debug observer、未扫真实 DSH 日志/崩溃转储/QQ 传输日志；`onebot-async-tasks.json` 为通知保留 prompt/result，不属 token journal，未加密/脱敏改造。G07 仅本机进程内合成微基准，受调度/频率噪声影响，`process.cpuUsage` 粒度粗，不能推断真实工具分发、宿主 500ms 轮询或端到端任务开销。
8. **CDE 其余边界**：C/D 由脚本化 LLM 驱动真实工具，不是真实模型决策；C05 将无关协作对象置为无害 stub，停止路径为真实 `ChatBridge.prototype.stop`/`AsyncTaskRunner.stop`；C09 底层 registry 对已移除 id 非幂等仅为观察；D03 中短暂 staging 临时文件存在但已清理、未发布目标；CDE C/D 只覆盖 Windows PowerShell 5.1 路径，未覆盖 Bash、真实 CUA、生产网络连接。
9. **Git/CI 环境**：MinGit 2.56.1 在本机 D 盘临时 staging 目录 `git apply` 确定性失败，复跑必须固定 Git 2.56.0 或另行修复；本轮未改 README/脚本的 Git 选择逻辑。GitHub Actions 对验收分支尚无任何直接结果（见 §6.3），合入前须在推送后的真实 HEAD 复核；本报告不是 CI 绿证明。
10. **未做发布/部署**：验收分支仅本地提交，未 push、未开 PR、未合并 main、未更新生产 `XIAOMAN_FEATURES.md`、未备份/切换生产、未重启任何生产组件；生产保持预检前状态。

## 6. 三类证据独立统计（不混算）

### 6.1 真实 Windows 宿主 / 真实 Windows 工具

| 范围 | 实测 | 能证明什么 | 不能证明什么 |
|---|---|---|---|
| 官方 `stage_cli.py`（集成 `2e16f267` exit0 / 最终复核 `94c61a1` exit0） | 真实 DSH Desktop runtime 0.3.0-rc.5 下 `task-guard-host` 7 calls/4 executions/3 denied；`task-agent-host` 3 agents/8 calls/3 allowed/5 denied/2 invalid origins rejected before Agent creation/1 in-flight policy cancellation zero commits/1 Agent-owned background job killed+awaited/cleanup passed；overlay 78/78；两次独立 DSH CLI 进程 `STAGE_READY`：`duplicateOnEntry=false→true`、`duplicate=true`、`effects=83/released=83`、`errors=[]`、tools45/routes3/handlers4/prompts7/memoryContracts3；staged 3 轮+集成+最终均 exit0 | 真实 runtime 的 Cordis/AgentRegistry/AgentLoop/ToolsService/Jobs/ChatBridge 装配、真实工具 guard 分发、真实 Agent 撤销/取消/Job kill、跨进程重启身份记忆不重复、退出释放 | 真实 QQ 账号/真实模型/真实 B站；staging 的网络/模型/账号为隔离合成配置；不代表真实外部副作用工具取消均通过 |
| CDE C/D 真实 Windows 工具 | C 10/10 PASS、D 5 PASS/2 FAIL（D04/D07）；真实 `powershell.exe` + Node 父/孙真实进程树、真实 JobRegistry、真实 fs-local 文件写入；清理 residual0 | Windows shell/Job 取消、子进程树终止、文件写入前/中/后真实磁盘行为与部分提交问题 | D04/D07 未过；不证明 CUA、真实 QQ、真实模型或生产配置热更新 |
| CDE E 真实隔离尝试 | E01–E08 **8 BLOCKED**；原生包/helper 存在、provider 挂载与工具注册成功，但首个真实 `getCapabilities`/`listApps` 返回 `NATIVE_IO` | 阻塞点是 native helper 请求写失败，不是未安装或未加载 | 任何真实窗口/输入/cancel ack/held-input 行为均未验证 |
| A/B 在真实宿主的交集（非 A/B 本项证据） | 集成后真实宿主 `stage_cli` 的 guard/越权/无效来源创建前拒绝/运行中撤权零提交/Agent-owned Job kill/cleanup 通过（含 D1/D2 修复后代码） | A/B 若干安全与生命周期属性在真实 DSH 原生 pipeline 的旁证 | A/B 的 23/23 逐项断言仍是受控宿主结论，不能用 stage 替代 |
| F/G 真实宿主/真实账号 | **NOT RUN**（宿主侧 0 次真实模型调用、0 条真实消息） | — | 任何真实账号通知、真实费用/性能结论 |

**真实宿主结论口径**：真实 Host 直接通过的是 staging 隔离真实 DSH runtime（exit0、两次 STAGE_READY）与 C/D 领域的真实 Windows 工具行为（C 全过；D 部分失败）。不是“真实 QQ/真实模型端到端验收通过”。

### 6.2 模拟 / 离线 / 受控宿主

| 套件 | 计数 | 性质与边界 |
|---|---|---|
| A/B 新验收 | 24 tests / 24 pass / 0 fail（A01–A12、B01–B11、桥停止订阅各 1） | 真实仓库模块 + 受控 fake AgentRegistry/ToolsService/WorkspaceRegistry/JobRegistry/模型/OneBot peer；确定性离线。修复前 A 11/12、B 8/12（其中 B06/B07/B08 为探针期望/时序修正，非产品缺陷；A12、B03 为真实缺陷） |
| F 新验收 | F 相关 16 个探针（F01–F11 含 F06a/b/c、F10b）全部 PASS；连同 G 共 23/23 | 真实模块+真实临时 `tasks.json`/真实子进程退出（F09 模拟崩溃），transport 为 fake，无真实 WS/账号/模型 |
| G 新验收 | 7/7 PASS（G01–G07） | 真实观测模块+合成 stream/usage；G07 仅本机微基准，guard 中位约 354.557 ns/op、空函数约 4.263 ns/op、0 模型调用；不是实盘计费/端到端耗时 |
| CDE C/D 探针定位 | 真实工具层，但驱动 LLM/QQ 对端为合成进程内脚本化替身/本地 stub | 归入真实 Windows 工具证据（§6.1），不重复计入离线测试数；`check-all` 只做其 JS 语法检查，不执行它们 |
| `node scripts/check-all.mjs` 最终代码状态 `94c61a1` 及加入本报告文档后 | exit0；syntax 135 文件；patch coverage 通过；privacy 由 174（纯代码）到 **175** 个文本文件（含本报告）均通过；离线 **38 测试文件 / 259 tests / 259 pass / 0 fail / 0 cancelled / 0 skipped / 0 todo**；stderr 0 B。纯代码日志 `check-all-final-20261229-091740.stdout.log`；含报告日志 `check-all-final-20261229-092138.stdout.log` | 仅离线门禁与发行补丁覆盖；包含既有测试与新增 A/B/F/G 验收，不含真实 Host/CUA。历史演进：预检 clone 210/210（34 文件）→ AB 修复后 235/235（36 文件）→ FG 修复后 233/233（36 文件，隐私仅 `.git` 命中 exit1）→ 集成/最终 259/259（38 文件）→ 加入报告后仍 259/259、隐私 175 文件通过 |
| `verify-patch-apply --local-archives` 最终（`94c61a1` 与加入报告后两次） | exit0；Life 50、OneBot 28 文件逐字节 LF 归一一致；memory runtime passed；rebind 1/1；测试日志 `verify-patch-apply-final-20261229-091754.stdout.log`、`verify-patch-apply-final-20261229-092150.stdout.log` | 本地可信 tarball 与 overlay 一致性，非远程 CI |

### 6.3 GitHub Actions（预检 API 快照；不冒充新 CI）

- 预检测试原始响应：`artifacts\actions-runs-latest.json`、`actions-52419975972-jobs.json`、`actions-check-final.json`、`check-runs-b01d00da.json`、`github-branch-head.json`。
- **#489（测试运行 id `52419975972`）**：event `pull_request`，`completed/success`，head 是 **`9d441a28ace98e575f69d2bafdf111617acea9c4`**（即 `b01d00d` 的父提交），创建 `2026-12-29T00:49:09Z`，更新 `00:49:48Z`；唯一 job `check-all (windows-latest)` 成功，其中语法/patch coverage/privacy/offline 与 apply pinned upstream patches 两关键步骤 success。紧邻 #488 覆盖 `3c8c2f175e3c61ba6673a15e2dd5b2d76d69d22b` 也 success。
- **实际开发分支 HEAD `b01d00daa2de1be1e9d4ce20bf9da23eb800e874`**：对 `/commits/{sha}/check-runs` 查询 `total_count=0`，combined status 0 条。它只在已成功的 `9d441a2` 上加了 HANDOFF 文档 5 行、代码树等价；但严格意义上 **#489 只覆盖父提交，不覆盖 `b01d00d` 本身**，不能把旧 commit/父提交 CI 当成 HEAD 直接 CI。
- **验收测试分支 `codex/r3-p1-windows-acceptance-20261229`**：全部提交（`310ac8f` 至 `94c61a1` 及报告/交接文档提交）都在本地，未 push、未开 PR，GitHub Actions 对验收分支 **没有任何直接 CI 结果**。本报告不声称新 CI 绿；后续 push/PR 由主代理执行，并以推送后真实 HEAD 的 Windows CI 结果复核为准。

## 7. 验收结论与建议

### 7.1 P1 是否满足验收标准

- **已实现的 QQ `/task` slice：通过其隔离真实宿主与受控/离线验收。** 真实 Windows DSH 0.3.0-rc.5 runtime 官方入口 exit0 且连续稳定：原生 ToolsService guard、AgentRegistry/AgentLoop/ChatBridge/Jobs、两次独立 CLI、身份记忆不重复与释放均成立（§6.1）；受控宿主下 RuntimeContext 与生命周期 A 12/12、B 11/11 PASS；真实 Windows shell/Job 取消 C 10/10 PASS；账号通知围栏 F 修复后 11/11 PASS；Token 观测路径 G 7/7 PASS（合成）；集成后 check-all 259/259、patch-apply Life50/OneBot28、官方 staging exit0。
- **完整 P1 exit criteria：未满足。** 明确原因：① **D04、D07 在真实 Windows `apply_patch` 上仍 FAIL**——部分文件已落盘但外层工具只报泛化 aborted，报告与实际不一致，是未关闭的真实副作用/数据一致性缺陷（上游 DSH `dsh-tools`，本分支未修）；② **E01–E08 全部 BLOCKED**——CUA 原生 helper 在隔离环境 NATIVE_IO，未完成任何桌面实机验证，不能以模拟补位；③ 真实 QQ/NapCat 网络、真实配置热重载、真实模型/供应商 usage 与真实账号外发未进行端到端验收；④ 验收分支尚无直接 GitHub CI 结果且未合并/发布。因此只能写“QQ `/task` slice 主要实现路径通过验收”，不能写“P1 全部通过”。

### 7.2 是否具备进入 P2 的条件

- **保守判断：不具备直接进入完整 P2 的条件。** P2 计划统一授权、幂等、执行、回执、取消并接入外部副作用入口；而 D04/D07 正是执行阶段部分副作用未被如实返回，直接触及 P2 的幂等/回执/取消与恢复语义，必须先由上游修复或给出可验证的宿主层补偿/限制，否则会把“已部分修改却报 aborted”扩散到更多副作用入口。E 的 CUA 真实输入路径亦未建立，无法支撑统一取消/held-input 清理验收。
- 在阻断未被处理前，最多只适合开展**不依赖 P2 副作用语义、不依赖 CUA 实机/真实账号的通知与取消、不改动生产**的独立任务（如纯文档/审计、离线观测补齐、测试基建、对 D04/D07 的上游修复设计与验证）。在 D04/D07 有上游修复与回归、E 有可信桌面实机证据或明确范围豁免、真实 CI/PR 对最终 HEAD 通过前，不建议启动任何会写入真实文件/操作桌面/向真实账号发送的 P2 工作。

### 7.3 是否具备生产部署条件

- **否。** 原因：D04/D07 可能让真实文件部分修改对调用者不可见，直接影响生产数据完整性；E 的桌面控制完全未实机验证；真实 QQ/NapCat/模型/供应商计费与账号热切换/遗留 pending 数据迁移未验收；验收分支仅本地未 push/未 PR/未合并、无直接 CI、无生产备份/回滚/灰度与部署演练；生产 `XIAOMAN_FEATURES.md` 未改也不应视为已部署。生产继续保持预检前状态，后续发布由主代理/用户按完整流程决定。

## 8. 关键证据索引（均在独立 `r3-acceptance` 下）

| 证据 | 路径 |
|---|---|
| 预检报告 | `artifacts\logs\PREFLIGHT-REPORT.md` |
| r3-stage 记录 / 集成结果 | `artifacts\r3-stage-run-log.md`、`artifacts\stage-cli-result-integrated.json`、`artifacts\r3-stage-evidence.json` |
| 各 lane 报告（原始，不改写） | `artifacts\reports\AB-ACCEPTANCE.md`、`CDE-ACCEPTANCE.md`（末尾有集成附记）、`FG-ACCEPTANCE.md` |
| 最终官方 staging 测试日志 | `artifacts\logs\stage_cli-20261229-091350-integrated.stdout.log`（2e16f267）、`artifacts\logs\stage_cli-20261229-091809-final.stdout.log`（94c61a1）；对应 stderr 0 B |
| 最终 check-all 测试日志 | 纯代码 `artifacts\logs\check-all-final-20261229-091740.stdout.log` / `.stderr.log`（0 B）；含本报告 `artifacts\logs\check-all-final-20261229-092138.stdout.log` / `.stderr.log`（0 B） |
| 最终 patch-apply 测试日志 | `artifacts\logs\verify-patch-apply-final-20261229-091754.stdout.log`、`artifacts\logs\verify-patch-apply-final-20261229-092150.stdout.log`（各自 `.stderr.log` 0 B） |
| CDE 最终集成重跑测试 | `artifacts\logs\cde-final-integrated-20261229-091621\`：`summary-C.json`、`summary-D.json`、`run-summary.json`、`events-C.jsonl`、`events-D.jsonl`、`environment.json`、`preserved-cases\`、`preserved-work\`；控制台 `.stdout.log` / `.stderr.log` 位于 `artifacts\logs\` 同名前缀 |
| CDE 首次集成重跑与路径失败测试证据 | `artifacts\logs\cde-final-integrated-20261229-091524\`、`artifacts\logs\cde-final-integrated-prefix-path-error.log` |
| CDE lane 原始最终运行测试 | `artifacts\logs\cde-20261229-final\`；E 尝试 `artifacts\logs\cde-e-isolation-attempt.log` |
| A/B 日志 | `artifacts\logs\ab-pre-fix-A.log`、`ab-pre-fix-B.log`、`ab-post-fix-AB.log`、`ab-targeted-post-fix.log`、`ab-check-all-before.log`、`ab-check-all-after.log`、`ab-verify-patch-apply.log` |
| F/G 日志 | `artifacts\logs\fg-probe-before.log`、`fg-final-acceptance-tests.log`、`fg-final-checkall.log`、`fg-final-patch-apply.log`、`fg-token-probe.log` |
| GitHub Actions 预检测试快照 | `artifacts\actions-runs-latest.json`、`actions-52419975972-jobs.json`、`actions-check-final.json`、`check-runs-b01d00da.json`、`github-branch-head.json`（详见预检报告 §1.1 与 §6.3） |
| 上游来源与完整性 | `artifacts\upstream-registry\life-2.8.7.registry.json`、`onebot-0.12.1.registry.json`；`upstream-downloads\life-2.8.7.tgz`、`onebot-0.12.1.tgz` |
| 最终交付物 | 本报告 `repo\docs\R3_WINDOWS_STAGING_ACCEPTANCE.md`；交接 `repo\docs\HANDOFF-UNIFIED-20261229.md` 最新段；验收分支本地 Git 历史 |
