# R4-VH06 独立验收报告：H06-R2 固定候选

- **验收任务**：R4-VH06（独立验收，非 H06 实施者）
- **验收日期**：2026-12-30
- **项目 / PR**：`pka666666/dsh-xiaoman-life-kit` / PR #37
- **固定候选 SHA**：`2b5b2b52367c17ebcb15b478d497f3ae26cb755d`
- **候选 tree**：`66585ddc8fc86df39fbc765e4f7cd46701d3ceea`
- **C06 基线 SHA**：`84f78480b7163d023b0026421b729e56a870d2c1`
- **对照 PR merge 测试提交**：`c4d064bc1c474666995b676ef7a41cc817d07b7f`（tree 与固定候选完全相同）
- **读取的管理依据**：`origin/main` 管理 v2（`docs/current/management/开发须知.md` 等，HEAD `26d0258` 时）、`origin/management/status` HEAD `f9f67f7b9d493c5aea6529e25343c7afdbd08ef0` 的 R4-VH06 任务卡；锁定 01/02/04、安全规范和 T06/S05/S06 相关原文。

## 结论

**限定范围通过（LIMITED PASS）**：对固定候选 `2b5b2b52367c17ebcb15b478d497f3ae26cb755d` 的 H06-R2 范围——D04/D07 部分文件系统观察回执、取消/未知/完整回执、通知与重启不重派，以及发行补丁链同步——在隔离离线、真实 Windows 工具 + pinned DSH 隔离 Host（脚本 LLM）和固定 Windows CI/artifact 范围内通过独立复核。

**不构成**：T06/T07 整体放行、真实 QQ/真实模型/E01–E08 验证、合并或部署批准。本验收未修改被测代码，未修改 `management/status`，未合并、未部署。

## 证据等级与范围区分

| 等级 | 实际环境 | 本次核验方式 | 结论 |
|---|---|---|---|
| A. 真实 Windows + pinned DSH 隔离 Host + **脚本 LLM** | GitHub Actions `windows-latest` / Node 24.22.3；本机 Windows / Node 22.23.4，pinned `dsh-onebot-qq@0.12.1`、`dsh-dafeiyu-life@2.8.7`、`cordis@4.2.1`、`@deepseek-ai/dsh-*@0.3.0-rc.5` | 核对 run/日志/artifact 摘要；下载 artifact 校验 SHA-256；**本机在独立隔离目录重新安装 pinned 包并直接重跑候选探针**（真实 Windows 文件系统、pwsh、真实 ffmpeg） | 6/6 场景通过；仅证明脚本 LLM 驱动下的真实工具/Host 行为 |
| B. 常规 Windows CI + 发行链 + AST | GitHub Actions run `52764618346`；本机 Windows / Node 22.23.4 | 核对 checkout 实际 commit/tree、日志、artifact；本机独立重跑 `check-all`、pinned npm 包重放、Acorn AST 门禁 | 通过 |
| C. 离线 Node harness（真实 overlay 模块 + 受控 Host 替身） | 本机 Node 22.23.4，自建独立反例脚本 `docs/testing/r4-vh06-evidence/independent-run.mjs` | 针对候选与 C06 基线分别运行 6 组独立反例 | 候选 6/6 通过；基线 0/6（基线缺少回执/绑定能力，确认反例命中新增行为） |
| D. 真实模型 / 真实 QQ / 生产 | 未执行 | 无 | **未验证**，不得引用为通过 |

## 1. 常规 Windows CI、正式发行补丁重放、AST 门禁

### 1.1 GitHub Actions 固定证据

- **CI run** `https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52764618346`：`CI` / `pull_request`，`head_sha=2b5b2b52367c17ebcb15b478d497f3ae26cb755d`，run `success`，job `check-all (windows-latest)` 全部步骤 `success`（checkout、Node 24、check-all、pinned patch apply、AST 安装/验证/带 `XIAOMAN_AST_AUDIT=1` 重放、artifact 上传）。
  - **checkout 实际 SHA 核验**：该 PR run checkout 的是 `refs/remotes/pull/37/merge` 提交 `c4d064bc1c474666995b676ef7a41cc817d07b7f`（`Merge 2b5b2b5 into 84f7848`）。独立执行 `git rev-parse`/`git diff` 核对：其 tree 为 `66585ddc8fc86df39fbc765e4f7cd46701d3ceea`，与固定候选 tree **逐字节相同**，故 CI 针对的源码树就是固定候选。
  - 日志：`check-all` 4/4 步；60 个测试文件、**386/386** 通过，0 failed/skipped；Life 54/54、OneBot 36/36 文件 LF 归一一致；AST 440 nodes / 1107 edges / 0 unresolved / 666 external / 4 dynamic / 2 cycles，`forbidden=[]`、`expandedCycles=[]`，分类 132/308/0。
  - 下载的 `dependency-inventory` artifact SHA-256 `8d0943ef7c6fc02cf93d0ce7003d1798b9edcc5ce0cae97ac9eb3db7b8d78b12` 与 API 报告 digest 一致；其中 `dependency-inventory-ast.json` 的 nodes/edges/unresolved/external/dynamic/cycles/classification/regressions/differences 与本机独立 AST 重放输出逐项相同。

- **专项 Host run** `https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52764612078`：`R4-H06 isolated Windows host verification` / `push`，`head_sha=2b5b2b52367c17ebcb15b478d497f3ae26cb755d`，run `success`；checkout 日志 `git log -1 --format=%H` 明确输出 `2b5b2b52367c17ebcb15b478d497f3ae26cb755d`。
  - 日志：定向离线回归 9/9 通过；`verify-runtime-overlay` 输出 `{"total":90,"same":90,"missing":0,"different":0,"errors":0}`；Host 探针 `summary.json`：`pass=true`，六个子场景 `passMaterialList/passCancel/passConcurrentChatFollowup/passNotifyRecovery/passPartialReceipt/passCompleteReceipts` 均为 `true`，`cleanupOk=true`，关键 pinned 模块版本 `cordis 4.2.1`、`dsh-tools/dsh-tool-fs/dsh-agent/dsh-agent-loop 0.3.0-rc.5`。
  - 下载的 `r4-h06-windows-host-evidence` artifact SHA-256 `a6cd148f258d5eb2af38ee2d9a63ba0066954e6a88e47d470866bb3dcbc47625` 与 API digest 一致；逐项检查 6 个结果 JSON 与 `state/tasks.json`，不是仅复述实施者结论。

### 1.2 本机独立重放

- `node scripts/check-all.mjs`（候选工作区，Node 22.23.4 / Windows）：语法、补丁覆盖、隐私扫描、设计锁定、设计测试全部通过；**386/386**。
- `node scripts/verify-patch-apply.mjs`：从 npm registry 获取固定版本 `dsh-dafeiyu-life@2.8.7`、`dsh-onebot-qq@0.12.1`，按 base → overlay-sync → final-sync 应用补丁后与 overlay 对比：Life **54/54**、OneBot **36/36**（合计 90 个文件，LF 归一一致）；`verify-identity-memory-runtime`、`verify-session-rebind` 通过。
- Acorn 8.15.0 安装后 `node scripts/ast-audit/verify.mjs` fixtures 通过；`XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs` 通过，产物与 CI artifact 关键结构一致。
- **本机独立 Host 重跑**（隔离目录 `accept/host-local/t06-host`，真实 Windows + 本机 Node 22.23.4 + 真实 ffmpeg + pinned 包 + 脚本 LLM）：探针退出 0，`summary.json` `pass=true`、6/6 场景 true、`cleanupOk=true`。与 CI artifact 结果一致（环境差异：Node 22 对本机复跑，CI 为 Node 24.22.3；本机安装使用 `--ignore-scripts` 未执行原生 rebuild，仍完整跑通探针；真实模型与真实 QQ 均未接入）。

## 2. 发行补丁与实际 overlay 一致性

- 候选相对 C06 基线仅改动 7 个文件：新增 `.github/workflows/r4-h06-windows-host.yml`、`patches/dsh-onebot-qq-r4-h06.patch`；修改 `overlay/dsh-onebot-qq/lib/async-task-runner.js`、`overlay/dsh-onebot-qq/lib/bridge.js`、`patches/dsh-onebot-qq-final-sync.patch`、`scripts/verify-t06-material-list-host.mjs`、`test/t06-d04-d07-execution-defect.test.mjs`。
- 候选 `patches/dsh-onebot-qq-final-sync.patch`（blob `a7b92dfd235ef983838b968e58b049683a9dc0b2`）相对基线补丁的变化只落在 `lib/async-task-runner.js` 与 `lib/bridge.js` 两段；其余九段逐字未变（人工核对 diff 删除/新增行及文件头）。
- **正式三层重放独立通过**：见 §1.2，`base + overlay-sync + final-sync` 产生结果与当前 overlay 所有 90 个文件一致。即发行链已包含候选新增的回执逻辑，不再出现旧候选“覆盖检查通过但实际内容落后于 overlay”的缺口。
- **候选增量补丁**：`patches/dsh-onebot-qq-r4-h06.patch` 仅用于 C06→候选对照。独立将其应用到基线 `84f7848` 的两个 overlay 文件，LF 归一后与候选 overlay 完全一致（`async-task-runner.js` 63947 bytes / `bridge.js` 156342 bytes，SHA-256 分别 `638be43b...`、`4216f6be...`）。该补丁不参与正式三层发行链，未混淆发行产物。
- 候选 overlay 两个文件 SHA-256 与实施者报告一致；`final-sync` 补丁本身 SHA-256 `9fef42b4...`（非实施者报告必列项，记录以便复核）。

## 3. 部分执行后取消、未知执行结果、完整执行回执

**真实隔离 Host（脚本 LLM，真实 pinned DSH `apply_patch`）证据：**

- 场景 5（部分提交后取消）：`apply_patch` 三文件补丁只提交 `first.txt`（内容 `first\n`），`second.txt/third.txt` 不存在；外层工具结果被替换为 `Error: tool call aborted`；任务 `cancelled` / `effectStatus=unknown` / `attempts=1`；`effectReceipts=[first.txt present]`、`effectReceiptCount=1`；通知含“已取消”“实际操作结果待核对：已发起的操作可能部分生效，不能视为已回滚或未执行”“宿主文件观察回执…first.txt：操作后观察为存在…未观察到回执的操作仍未知…不要直接再次执行”，不包含未提交文件的回执，不含“尚未开始执行/重新派发/自动重试/已恢复原样”。随后通知失败并重启恢复：只补发 1 次通知、`deliveryState=sent-confirmed`、`launchesAfterRestore=0`。
- 场景 6（完整执行）：`apply_patch` 三文件全部存在且内容正确；任务 `completed` / `toolErrors=0` / `attempts=1`；`effectReceipts` 3 条（分别对应三个文件）、`effectReceiptCount=3`；1 次成功通知，无“待核对/不代表实际验收结果”等降级措辞。
- 场景 2（取消延迟写入）与场景 4（通知离线后恢复）见 artifact 原文件：取消后延迟文件不存在，`cancelled/unknown`；完成但通知离线时文件只创建一次，重启后补发 1 次且 `launchesAfterRestore=0`。

**独立 harness 反例（`independent-run.mjs`）：**

- `start-path-complete-receipts-and-restart`：通过真实 `ChatBridge.start()` 路径触发 `fs/observed` 监听绑定；完整任务记录 2 条回执（重复事件去重）、持久化 2 条；重启后不重派、不重发已确认通知、回执保留。
- `partial-cancel-receipt-recovery-no-replay`：先发出取消再收到在途提交回执，仍归入当前任务；取消后 `unknown` + 1 条正向回执；重启补发一次含回执通知，不重派、不出现成功/回滚断言。
- `receipt-cap-truncation-and-absent-rendering`：66 个唯一观察截断为 64 条、`count=66`、`truncated=true`，重启后保留 64 条/count/truncated 并提示“另有 60 项回执未展开”“回执已达到保存上限，清单不完整”；`absent` 观察显示“操作后观察为不存在”，仍需配合未知/待核对提示，不宣称回滚。
- 额外边界探针：`absent` 回执只显示存在性观察；不发生“错误宣告已回滚/成功”。

## 4. 是否错误宣告成功或回滚

- 取消/失败：通知以 `🛑 已取消` / `❌ 执行失败` 开头，并明确“实际操作结果待核对：已发起的操作可能部分生效，不能视为已回滚或未执行。请先核对实际结果，再决定是否补做。”；有回执时附加“仅正向证据”“未观察到回执的操作仍未知；不能据此推断其实际状态，也不要直接再次执行。”不出现“已回滚/已恢复原样/已完成”。
- 工具报错后回合结束：以 `⚠️ 执行结束，实际结果待核对（工具调用报错）` 呈现，附带“以下模型输出不代表实际验收结果”，不因模型文本或无文本回退成 `✅/已完成`。
- 正常完整执行：保持原 `✅ 后台任务…已完成`，与三个真实回执一致；无“已回滚”表述。
- 所有被检查 artifact、单元测试与独立脚本中未发现把未知结果写成成功、把部分提交写成未执行或宣称自动回滚的情况。基线中已存在的相关约束未被破坏。

## 5. 重启和通知恢复时是否重复执行任务

- CI Host artifact：
  - 场景 4：完成时通知离线（`deliveryState=pending`，文件 `CREATED-ONCE`，launchCount 不含新启动）；重启后 `notifyPending` 两次仅产生 1 条通知，`launchesAfterRestore=0`，`attempts/toolCalls` 未增加，`deliveryState=sent-confirmed`。
  - 场景 5：部分取消通知离线，重启恢复仍只发 1 次通知，`launchesAfterRestore=0`，状态保持 `cancelled/unknown` 与回执。
- 独立 harness：
  - 完整任务重启：不重派、不重发已确认通知；回执从持久化状态恢复。
  - 取消任务重启：`attempts=1` 保持，回执恢复，只补发一次通知，不重跑任务。
  - 运行中任务不在该实例执行 `stop()`、直接以状态文件仍为 `running` 的状态模拟进程丢失：新 runner 从盘恢复为 `failed/unknown`，保留 2 条回执，`launchAgent` 0 次，`notifyPending` 两次调用仅补发 1 条含回执的失败/待核对通知，不出现 `✅`/已恢复原样/任务已完成。
- `notifyPending` 对已 `sent-confirmed`/`outcome-unknown` 不重发（`outcome-unknown` 不盲目重试）与既有逻辑一致。

## 6. 权限负例（撤权、错误 Agent Session、群聊等）

- **独立 harness 权限负例**全部通过：
  - 管理员在群聊 `/task`、非管理员私聊 `/task`、非管理员群聊 `/task` 均被拒绝（`仅管理员本人私聊可用`），不创建 Agent、不入队；经 bridge 路由的群聊 `/task` 同样不启动任务。
  - 另一个管理员不能查询/取消任务，不泄露任务存在性或回执路径；群聊查询/取消同样拒绝且不泄露路径。
  - 运行中把 owner 移出 `adminUsers`：任务被取消、`authorityLost=true`、`effectStatus=unknown`；通知被策略抑制（无含任务编号的消息，落盘 `delivery=blocked`）；被撤权者及群聊无法再查询任务或读取回执路径。
  - 错误 Agent Session（另一并发任务会话、随机空会话对象）、非 `apply_patch` 工具（`write`）、空/空白 `callId`、非法 `kind`、空 `displayPath`、任务终态后的迟到事件均被忽略；两个并发任务不会互相串回执。
- 既有 386 个离线测试包含 `task runtime guard`（管理员撤权、传输/账号代次变化、错误 Session、非私聊/群聊来源等）与 `launchTaskAgent` 权限负例，本机与 CI 均通过。
- 证据边界：真实 QQ 入站路由/真实 OneBot 连接未在本轮运行；权限负例在 harness（真实 overlay 模块 + Host 替身）与既有离线测试中验证，真实 Host 探针只覆盖 `private:10001` 的管理员私聊路径及策略变更逻辑的单元测试；未验证真实渠道层身份伪造/网络重放等生产风险。如实计入未执行项。

## 7. 独立构造的反例与基线对照

独立脚本：`docs/testing/r4-vh06-evidence/independent-run.mjs`（以 `VH06_REPO` 指向候选或 `84f7848` 基线工作区）。

| 反例 | 目的 | 候选结果 | C06 基线结果 |
|---|---|---|---|
| `start-path-complete-receipts-and-restart` | 验证 `bridge.start()` 实际绑定、完整回执、去重、持久化、重启不重派/不重发 | PASS | FAIL（`start()` 未绑定 `fs/observed`，无回执） |
| `partial-cancel-receipt-recovery-no-replay` | 取消命令先于在途提交回执；未知结果只给正向回执；通知恢复只一次、不重派 | PASS | FAIL（无 `recordFsObservation`） |
| `wrong-session-tool-and-cross-task-negatives` | 并发两个 Agent Session 不串回执；错误工具/会话/空 callId/非法 kind/空路径/终态事件拒绝 | PASS | FAIL（无回执能力） |
| `permission-negatives-group-other-admin-revocation` | 群聊、非管理员、其他管理员隔离；撤权后取消、抑制通知、禁止读取回执路径 | PASS | FAIL（无回执能力；但同路径既有权限检查仍由 386 测试覆盖，候选未回归） |
| `receipt-cap-truncation-and-absent-rendering` | >64 回执截断/计数/截断提示/重启恢复；`absent` 观察呈现 | PASS | FAIL（无回执能力） |
| `running-crash-restore-preserves-receipts-no-relaunch` | 运行中直接丢失进程（状态文件仍为 running 且持久化 2 条回执）；重启恢复为 failed/unknown，回执保留，不重派，通知仅 1 次 | PASS | FAIL（无回执能力） |

候选 6/6 PASS；基线 0/6 FAIL 均因基线缺少新增绑定/回执 API，证明反例确实覆盖候选新增行为，而非仅重复既有成功断言。

### 发现的残余边界（非阻塞，建议后续候选修正，不影响本次限定通过）

1. **超长 `callId` 重启后回执丢失**：记录时未限制 `callId` 长度（如 200 字符可实时记录并显示），但 `_restore` 过滤 `callId.length <= 128`。重启后 `effectReceipts` 为空而 `effectReceiptCount` 仍为 1，通知不再展示该路径。真实 Host 探针与常见 DSH callId 均远短于 128；属于边界不一致，建议记录端与恢复端统一上限或在记录端拒绝超长。
2. **截断后重复事件计数偏高**：保存 64 条后，对第 65 条（未落盘）的重复观察会再次递增 `effectReceiptCount`（65 个唯一事件 + 1 次重复显示为 66，通知“另有 60 项”而唯一回执为 65）。仅影响计数/文案，不影响安全结论；建议去重集合独立于截断存储。
3. **回执覆盖工具范围**：仅采集 `actor.name === 'apply_patch'` 的 `fs/observed` 事件；通过 `pwsh`/`write` 等其他工具的文件副作用不会产生回执，仍按未知/任务文本处理（保守，不会虚报成功）。若后续要求“完整执行回执”覆盖所有写工具，需要在设计/接口层扩展，而不是由本候选声称覆盖。
4. **成功通知不展示路径列表**：成功任务将完整回执保存在任务状态与 `/task status` 返回对象中，但 `✅` 通知文本保持原措辞，不列路径；这是对既有成功提示的兼容选择。若验收要求通知正文也展示完整路径清单，需要主控/设计明确，当前不视作缺陷。

## 8. 复现方法

固定候选检查：

```bash
git clone https://github.com/pka666666/dsh-xiaoman-life-kit.git
cd dsh-xiaoman-life-kit
git checkout 2b5b2b52367c17ebcb15b478d497f3ae26cb755d
node scripts/check-all.mjs
node scripts/verify-patch-apply.mjs
npm install --prefix scripts/ast-audit --ignore-scripts --no-audit --no-fund --package-lock=false
node scripts/ast-audit/verify.mjs
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs
```

独立反例（脚本在验收分支 `codex/r4-vh06-independent-acceptance-20261230` 的 `docs/testing/r4-vh06-evidence/independent-run.mjs`）：

```bash
VH06_REPO=<candidate-worktree> node docs/testing/r4-vh06-evidence/independent-run.mjs
# 对照基线：VH06_REPO=<84f7848 worktree> node docs/testing/r4-vh06-evidence/independent-run.mjs
```

独立本机 Host 重跑（Windows，Node 22.23.4，真实 ffmpeg，脚本 LLM；需准备隔离 run-root 的 `profiles/desktop` 与 `shared`，安装并在 `profiles/desktop/node_modules` 中复制候选 overlay 与 shared）：

```bash
node scripts/verify-t06-material-list-host.mjs \
  --run-root <isolated>/t06-host \
  --modules <isolated>/t06-host/profiles/desktop/node_modules \
  --ffmpeg <ffmpeg.exe>
```

CI 固定链接与摘要：

- CI run `52764618346`：https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52764618346（merge 测试提交 `c4d064b`，tree 与候选一致；artifact `dependency-inventory` SHA-256 `8d0943ef...`）
- Host run `52764612078`：https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52764612078（固定候选 `2b5b2b5`；artifact `r4-h06-windows-host-evidence` SHA-256 `a6cd148f...`）

## 9. 未执行项 / 证据不足（不得写成通过）

- **真实模型**：全部 Host/探针使用脚本 LLM，未接真实供应商模型、未验证真实模型多轮规划/工具选择/拒绝/幻觉下回执仍正确；模型智力与真实 token 计量未验。
- **真实 QQ / OneBot 网络环境**：未连接真实 QQ、未验证真实入站身份、群聊、撤回、引用、多账号切换、网络乱序/重复投递下的任务与回执行为。
- **E01–E08**：未执行，未关闭；不放行 T06。
- **T07 / S01–S06 完整联合场景**：未执行；本轮只验证 T06 D04/D07 部分回执相关子集及部分权限负例，不构成 S05/S06 联合验收通过。
- **完整插件入口（`index.js apply()` + 真实 DSH 宿主加载 + 配置/OneBot 连接）**：本机独立 Host 重跑与实施者探针均基于 `ChatBridge` 原型/探针装配；本机独立 harness 验证了 `ChatBridge.start()` 的绑定路径，但未在真实宿主完整插件生命周期中运行。该缺口限制“真实宿主生产入口”证据等级。
- **本机 Node 版本**：本机重跑为 Node 22.23.4；CI 固定执行环境为 Node 24/24.22.3（已通过下载日志与 artifact 核对，未在本机复跑 Node 24）。
- **其他写工具/非文件副作用回执**：未覆盖（仅 `apply_patch` `fs/observed`）。
- **真实 Windows 原生模块 rebuild**：本机独立重跑使用 `npm install --ignore-scripts`，未执行原生 `koffi/node-pty` rebuild；CI Host 工作流执行了 approve/rebuild。两套环境探针均跑通，但原生模块在不同机器上的可移植性仍属 CI 证据。
- 未执行任何合并、部署、生产切换或真实消息外发。
