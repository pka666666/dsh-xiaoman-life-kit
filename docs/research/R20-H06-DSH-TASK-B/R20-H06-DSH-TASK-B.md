# R20-H06-DSH-TASK-B｜任务系统契约优化（隔离候选）
 
## 1. 固定范围与裁定

- 任务卡：最新 main 的 AGENTS、开发须知 v2、management/status 的 R20-H06；锁定 01/02/04 册中 T06、T11、S01/S02/S06/S12/S13 及安全规范。T03/T07 等前置未整体闭合，本任务不放行 T06/T11 或组合。
- 固定开发父提交：PR #84 `0966e28ea054e307e1993f434994f9539fbfc584`；独立退回报告：PR #88 `c57c0e8d9e68b691c82409e215612a8ce54e153f`。候选仅基于前者。
- 判定：**隔离改进、自测部分通过，仍需独立验收，未达到全量准入。** 两项退回阻断在原真实宿主探针中已消除；原合成探针、旧正式判定和原时序反例均如实保留失败。
- 仍默认关闭 shadow，不改变正式完成判断、消息/通知、执行器、模型配置，不新增 Agent、调度、模型调用或持久化写入者。未触碰主控状态、锁定文档、生产 profile、QQ、部署或合并。
- 被测 overlay SHA-256：shadow `7755179194162f9a0a58b118313092a2af30e273acff7ee2d40f9fd3d7d90c0a`；runner `af2d787a9ffc8e51d619e61984b04d56f2846b0be87baee2787677542aa26de1`。PR HEAD 即被测源码提交，远端 HEAD/CI 回读在 PR 交付回执核对。

## 2. 实现与契约

1. **用户意图单一权威**：沿用已获准 owner 私聊的 AsyncTaskRunner followup，而非模型 goal/change 输出；明确 continuation、追加不同资源、同资源修订并保留其他义务及约束。未能确认的无修订标记异资源目标/未知片段留待澄清，不丢旧目标、不擅调用模型。修订 epoch 失效旧证据；续做/追加的资源有 sinceSeq。模型 goal 仍仅为 plan。自然语言仅有限可检验结构，未新增独立语言模型或一般性意图服务。
2. **可信工具资源**：指定文件 read 仅接受原生 read/file_path、Session 绑定的 fs/observed present（actor/call/attempt/revision/时序一致）、完整原生文件结果 envelope 与目标一致；有回报要求则须在 tool/result 后有回答。Windows 短路径/长路径经宿主 targetKey 对照。job_list/get_goal/glob/空参数 read/仅文本不再满足文件读取。
3. **按产物谓词核验**：整文件 write 的摘要，首行/原位 replace 的 native edit 参数及最终 artifact 版本（首行另核验目标行）；字面量保留空格，目录限定创建统一路径。rename 仅接受原生 apply_patch 同一 call 的纯 move（上下文 hunk 不变）、源 absent 和目标 present/最终版本。分开创建/删除不冒充 rename。glob 无 fs/observed，限指定目录的完整列表和 read-only 目录清单摘要相符，非指定范围、空回执、不完整、链接未知则不完成。
4. **失败恢复**：单资源原生 write/edit 失败可被后续对同一用户授权路径的成功、最终整文件摘要匹配的 write 覆盖；显式 TOOL_OUTCOME_UNKNOWN、失败调用观察到副作用、未知工具或未结算动作不吞掉。recoveredToolErrors 留痕而非删除历史。所有 mutating observation 均检查范围。
5. **权限与代际**：仍使用 Runner 原权限入口；终结 shadow 前重新判定当前 admin 与账号，失效时不继续目录/文件核验，realpath 检查排除 workspace 外目标。取消、撤权、会话、actor、callId、Job、失败和未知结果约束保持。Runner 仅 shadow finalize 检查；正式 outcome、配置开关及持久化 shape 不变。
6. 复用 DSH rc.5 自带 Goal / Session / ToolsService / dsh-tool-fs / dsh-tool-fs-search / fs/observed / Jobs；没有第二执行器、无新增依赖或外部服务，未增加模型 Token 请求。只改现有 shadow 和最小 runner 接线、发行 patch 同步、测试与报告。

## 3. 验证（Windows 隔离，Node v24.22.3）

直接 GitHub Git/npx/npm 网络被环境限制；通过已授权 GitHub API 精确读固定 blob，原生 DSH 使用已有 rc.5 隔离宿主包及同版本应用运行时静态依赖，Context、Session、工作文件全新临时目录，不加载生产 profile。原 R16 44 和独立 R19 runner 的 SHA-256 与 #88 报告一致；R19 实宿主文件以固定提交 Git blob `39f2f97aed47a9f95cf48a4a3f26ec66f6b10f5b` 为准（本地 Git blob 一致，报告所列 SHA-256 与固定原件不同，本轮未改原件）。#84 RED 对照原 R19 真实宿主 25/29，四个失败 H07/H09/H10/H11；候选同原件 GREEN 29/29。#84 原 R19 runner 30/42，候选 35/42。

| 验证 | 实际 |
| --- | --- |
| 原 R13 28（原探针） | 28/28 |
| 原 R14 32（原探针） | 32/32 |
| 原 R16 44（默认关闭、原时序、未改原探针） | 26 PASS / 18 FAIL，原历史失败逐项一致 |
| R18 派生 shadow 44，原派生排队逻辑不变 | 40/44 匹配，4 不匹配（非原 44 断言） |
| 独立派生对照：禁止排队，恢复原 R16 提前回执时序 | 35/44 匹配，9 不匹配；全部 44 shadow unverified，未通过修改时序制造通过 |
| R19 原 runner | 35/42，7 FAIL，0 ERROR |
| R19 原真实 rc.5 宿主（原脚本） | 29/29，13 场景 |
| R20 新真实 rc.5 宿主（在独立新探针扩展 R19，不改历史原件） | 38/38，18 场景，N01–N05 增补 |
| R18 单测：旧原件 RED 9/12；R20 严格契约下修订原断言、未修改旧事件时序 | 12/12；旧缺失证据的成功期望改为明确 unverified，新增独立契约测试 3/3 |
| QQ 上游发行 0.12.1 原始 tarball + 固定 base/overlay-sync patch + 候选 final-sync patch | 37/37 个 overlay Git blob 一致；本地实际 git apply --check/apply；两份早期补丁 hash 与固定基线一致 |
| Windows CI，全量 check-all、发行两包与 AST | 由本 Draft PR 的现有 CI 执行并回读；以最终 PR 的 CI 回执为准，不用旧 #84 CI 代替 |

原 44 不通过项保留 B01–B07、B09–B11、C01/C02/C06、D01/D02/D04/D05/D11。R19 runner 仍失败：A01/B01（原 mock read 没有原生读取产物/观察）、B04（原断言在要求拒绝同时要求不存在证据的 targetVerifiedByArgs=true；实际拒绝了）、C01/C02（原模拟 edit 参数只有 content，无 native old_string/new_string）、C04（两独立写删非原生 move）、C05（glob mock 无列表回执，实际目录未核验）。这些原断言未改，不能称 42/42。R20 新真实宿主覆盖 N01 精确路径伪造只读拒绝、N02 目录创建及空格内容、N03 真工具参数失败及有效重试、N04 真纯 move/文件保真/源消失、N05 真 glob 目录核验，全部通过。最初 N04 的无 hunk 原生 move 被 DSH PATCH_SYNTAX 拒绝，后按真实 API 使用仅上下文 hunk，旧探针不动。逐项结果见 evidence/summary.json。

## 4. 可复现方式

在独立候选 checkout，用 Node 24；设置 R20_DSH_INSTALL 为隔离的 rc.5 依赖根（含 fs-search 与本地 subprocess），确保无生产 profile。原 #88 两 probe 从固定退回报告取出单独运行，不复制进正式路径。运行：

```powershell
$runner = 'overlay/dsh-onebot-qq/lib/async-task-runner.js'
node --test test/r18-task-goal-shadow.test.mjs test/r20-task-goal-contract.test.mjs
node docs/research/R13-D06-TASK-EVIDENCE/probe-r13-d06-task-evidence.mjs --runner $runner --out r13.json
node docs/research/R15-D06-TASK-EVIDENCE-R2/probe-r14-independent-32.mjs --runner $runner --out r14.json
node docs/research/R18-D06-DSH-TASK-A/probes/probe-r16-44.mjs --runner $runner --out r16.json
node docs/research/R18-D06-DSH-TASK-A/probes/probe-r18-shadow-matrix-44.mjs --runner $runner --out derived.json
node $env:R19_RUNNER_PROBE --runner $runner --out r19-runner.json
node $env:R19_HOST_PROBE --runner $runner --dsh-install $env:R20_DSH_INSTALL --out r19-host.json
node docs/research/R20-H06-DSH-TASK-B/probes/probe-r20-real-host.mjs --runner $runner --dsh-install $env:R20_DSH_INSTALL --out r20-host.json
node scripts/check-all.mjs
node scripts/verify-patch-apply.mjs
$env:XIAOMAN_AST_AUDIT = '1'; node scripts/verify-patch-apply.mjs
```

原时序派生对照另存副本，仅将派生脚本 applyReceipt 的 `if (strictReceiptQueueMode) { pendingReceiptCalls.push...` 条件设置为 false，恢复原 44 先观察再 call 的夹具安排。未修改原 44 文件、未调换任何原始测试事件以通过。派生期望不能等同正式原断言。

## 5. 边界、未完成和回退

- 仍有原 44、原 R19 runner 与派生 replay 不一致。尤其 #84 的 R18 原宿主 T1 仅完整 write 最终摘要来证明原位替换，本轮按新证据契约拒绝，旧探针访问空 evidence 而中断；不能计入 29/29。该情况下还需真实前像/匹配 native edit 收据的回归，以及对旧夹具意图作独立审查。
- 用户自然语言目前仍是有限结构解释；不能覆盖任意复杂任务、全部语义修订、跨 revision 在途调用的原生真实 user/message 竞态与多目标历史副作用终结；没有可信结构化用户意图不声称已理解，未知/歧义保持未核实。真实宿主模型轮次脚本化，无真实模型、QQ、生产或新正式判定。读回执证明读取，不验证自由回答中每个事实真伪；目录只核验完整直接列表、复杂 glob/超限/未解析任务仍未验证。还需独立安全/真实入口验收，不建议直接启用。
- 回退：保持默认 `asyncTasksShadowLedgerEnabled=false` 即不运行新证据投影；或直接 revert 此独立候选提交并恢复原 final-sync 和测试。无正式持久数据迁移、无实际操作权切换。
- 不改 management/status、不合并、不部署、不主动邮件、评论或请求 reviewer。自动 GitHub 通知不由执行者保证关闭。
