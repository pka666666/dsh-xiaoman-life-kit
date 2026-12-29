# P0 第三轮真实 DSH 宿主验收报告（2026-12-29）

## 结论

**本轮 A（P0-01 本地私密记忆授权链）与 B（P0-02 首次启动/配置优先级）的强制项目均已实测 PASS；无 FAIL，无 NOT RUN。** 期间发现并修复了 4 个问题（1 个本地读取授权门阻断、1 个外部 admission 污染、1 个 proof expiry 完整性缺陷、1 个 clampPatch 强制打开安全开关），并新增了对应的离线回归断言。

本轮没有改 main、没有部署生产、没有绑定真实 Bilibili/QQ 账号、没有加载 onebot bundle、没有发起真实平台请求或电脑控制，也没有修改生产 profile/配置/记忆。修复只存在于本地 clone 的提交中；没有推送到 GitHub，没有创建合并请求。

- 基线分支：`codex/architecture-boundaries-audit`
- 基线 HEAD：`681ef484215926384641904e43286ef8bce1f3bf`（`docs: link third-round real host acceptance plan`）
- 本轮修复提交（本地）：`b9cd79a69e45f6d32a0d328d30d9923fc0259671`（`fix: restore local memory willingness and honor host safety-off flags`）
- DSH：`@deepseek-ai/dsh@0.3.0-rc.5`
- Node：`v24.22.3`
- Staging 根（测试目录）：`D:\AI\p0-acceptance-20261229-r3`
- staging DSH_HOME（测试）：`D:\AI\p0-acceptance-20261229-r3\dsh-home`（B1+B2+B3）、`D:\AI\p0-acceptance-20261229-r3\dsh-home-missing`（B4）
- staging profile：`stagingweb`（由 `web` 模板新建，bundle 含 `dsh-dafeiyu-life@2.8.7`；`dsh-onebot-qq@0.12.1` 只安装为依赖，未加入 bundle）
- 验收时间（Asia/Shanghai）：R3 工作约 01:49 开始；最终 staging 实跑窗口 `02:06:39–02:08:33`；离线门禁 `02:09:01–02:09:02`；清理与生产只读扫描 `02:09:41–02:10:20`（2026-12-29）
- 证据目录（测试证据）：`D:\AI\p0-acceptance-20261229-r3\evidence`（关键 trace 另存 `evidence\key\traces-final`）

## 发现并修复的问题

### R3-01 本地 memory recall 的 willingness 模型调用被 owner-contact/memory-foundation 门阻断（P0-01 阻断）

- 首次 allow：`willingnessCalls=0`，trace 到 `model-input` 后直接 `finish error/life-willingness-unavailable`，没有到达 scripted provider，也没有模型输出/选择。
- 调用链：`index.js::invokeModel()` 对 local scope 调用 `invokeMemoryPrompt(...,{isCurrent:()=>localOwnerContactScope()===scope})`；`resolveLocalOwnerContactScope()` 要求 `masterEnabled=true / autonomousPlannerEnabled=true / lifeAgentMode=active / ownerSpontaneousChatEnabled=true`，安全关闭的 staging 必然返回空。随后 `invokeMemoryPrompt()` 的 standalone 分支又要求 `mode.mode==='memory-foundation'`（`stillCurrent` 中的 `standalone?mode.mode==='memory-foundation'&&!platformReady()...`），而本轮初始 state 是默认 `autonomous-life`。两处都会把本地读取判成 `sessionIntegrationPaused`。
- 修复：`invokeMemoryPrompt` 增加 `localWillingnessScope`，其 `stillCurrent` 走实时 `isLocalLifeWillingnessScope(scope)&&!platformReady()`；`invokeModel` 的 local 分支只用该 local scope 做前后核验，不再复用 owner-contact opt-in。修改 `overlay/dsh-dafeiyu-life/index.js`；回归断言加入 `test/memory-boundary.test.mjs`。
- 修复后：第一次成功 allow 到达 provider 1 次，trace 完整到 `model-choice(act)` → `execution-result(verified)`，主 Session 工具返回唯一测试事实（长度 66，`contextHasAnySecret=true`），没有其他 Session。

### R3-02 本地私密读取错误取得持久化外部 admission claim（A1 边界项）

- 在第一次成功 allow 后，`bili-duty/life-willingness-admission.json` 出现一条 `stage:"approved", used:false, channel:"other"` 的 claim（保存为 `evidence\key\p0-01-prefix-admission-leftover.json`）；下一次读取被该残留 claim 阻断（`life-admission-unavailable`/无新 trace）。现行 `forgetOld()` 在 proof 过期时还会对带 token 的本地 proof 调用 `admission.settle()`。
- 根因：`runOpportunityGroup()` 对所有候选无条件 `admission.acquire/approve`，`receipt()` 对 `sealedPrivateRead` 只是跳过成功后的 `settle`，却已经污染了外部动作 admission 账本。
- 修复：仅当 `items.length===1`、当前是 local read scope、候选是 `session_private_read` opportunity 且 exact tool 为 `dafeiyu_memory_recall`/`dafeiyu_life_recall` 时，使用无 token 的纯进程内 claim 且跳过 acquire/approve/settle；其他平台动作保持原路径。修改 `overlay/dsh-dafeiyu-life/lib/life-willingness.mjs`；新增回归断言。
- 修复后：完整 matrix 跑完（allow/skip/defer/invalid/error/timeout）后 admission 文件仍不存在；unit 的 verify+receipt 后 `status().pending=0`，admission 文件不存在。

### R3-03 proof 的 expiry 字段被篡改时 verify 仍接受（A3 proof 完整性）

- 函数级 proof harness 使用 real `createLifeWillingness`：把返回 proof 的 `expiresAt` 改成 `+1` 或 `0`，原 `verify` 返回 `ok:true`；scope/kind/id/target 篡改则已拒绝。
- 根因：`verify()` 只检查 `saved.expiresAt<=now()`，没有校验调用方传入的 `proof.expiresAt` 与已签发记录一致。
- 修复：verify 增加 `proof.expiresAt!==saved.expiresAt` 即拒绝；新增回归断言。修复后 27 条 unit 断言全过（7 类篡改全部拒绝、重复 verify 拒绝、过期拒绝、receipt 后 proof 不可用）。

### R3-04 clampPatch 把宿主显式 false 的记忆自动开关强制写成 true（B1/B2）

- 原首启证据：descriptor `value`/`user` 中 `mainSessionMemoryAutoBili:false`，但 live `/api/bili-duty/status` 为 `mainSessionMemoryAutoBili:true`；旧的 B1 harness 没有把该键纳入失败断言，因此初跑误报 PASS。`clampPatch()` 还会强制 `mainSessionMemoryEnabled/mainSessionReflectionAuto/commentPublicProfileReadEnabled` 为 true，导致面板保存后 `_set` 额外出现 4 个用户未显式保存的键。
- 修复：去掉 4 个无条件强制 true，按规范化后的布尔值原样尊重显式 false；显式未设置时仍走原有 DEFAULTS（true）。修改 `overlay/dsh-dafeiyu-life/index.js`；补强 `tools/p0-02-r3.mjs` 的失败集合，在宿主 patch 中显式设置 `mainSessionMemoryAutoBili:false`、`mainSessionReflectionAuto:false`、`commentPublicProfileReadEnabled:false` 重新跑 pristine staging。新增回归断言。
- 修复后：B1 live 三项均 false，`mustBeFalseStillTrue=[]`；面板保存后 `_set=["mainSessionMemoryMaxItems"]`（不再有被强制写入的 4 个键）；B2/B4 同样保持 false。`mainSessionMemoryEnabled:true` 是本轮为允许本地记忆工具而保留的核心能力，不是外部动作开关。

## A. P0-01 本地私密记忆完整授权链

最终实跑基线：提交 `b9cd79a`（工作树与该 commit 一致），staging profile 重启后的配置。全程 `masterEnabled=false`、`lifeAgentMode=off`、账号 `unbound`；provider 是只注册在 staging `ctx.get('llm').registerAdapter` 的 `p0-scripted`，真实 DSH AgentLoop/Session/tools 与真实 `dsh-dafeiyu-life` overlay 均运行。

### A1 正向授权 — PASS

- 真实主 Session `session-p0r3-main-0001` 写入唯一测试身份事实（`dafeiyu_remember`，`stable_profile`）。已有 `tools.getAll` 58 个工具，含 3 个 memory tool；非主人 Session `session-p0r3-other-0002` 46 个工具，3 个 memory tool 均不存在（`tools.get` 也为 false）。
- 通过真实插件面板路径 `/api/bili-duty/config` 打开本地语义记忆模型配置（safety 外部开关未打开）：`mainSessionMemorySemanticEnabled=true`，provider/model=`p0-scripted`，并调用 `/api/bili-duty/model-test {task:"memory"}` 得到 `ok:true, routeKind:"host"`。
- **scope 证据**：在 `enabled()===false`（master=false）下，`lifeWillingness.decide` 没有走 `life-not-ready`/`life-local-session-read-only` 拒绝，而是一路到 local provider 的 `model-choice(act)`；只有 `localScope=lifeWillingnessScope()` 为 local session scope 且 `localPrivateRead` 成立时才会如此。`localOwnerContactScope` 在该安全配置下为 `''`，不再参与本地读取。由此确认 localSessionWillingnessScope 非空且 isLocalLifeWillingnessScope 为 true（closured 值无 HTTP 直读口，用授权链实际放行反证；scope 不是 platform account tag）。
- 唯一成功 allow 的 trace（`evidence\key\traces-final\890bec00-...json`）：  
  `candidate-scan → candidate-detail(session_private_read) → context-evidence → model-call → model-input(modelScene=willingness,inputChars=3696,menuCount=1,menuActions=[session_private_read]) → model-output(outputChars=80) → model-choice(action=act,code=model-accepted,reasonChars=23) → execution-plan(action=act,delivery=approval-only) → execution-result(result=verified) → action-result(result=verified) → finish(state=finished,result=verified)`。
- Provider 只收到一个真实候选 `id=private-read, kind=session_private_read`；provider 的 `act` 回传此 candidateId；`willingnessCalls=1`。工具输出 `ok:true, source:"local"`，`contextLength=66`，含该测试事实；未出现于其他 turn。不存在返回正文给非主人 Session 的路径（见 A3 工具缺席）。
- Proof/receipt：同一成功路径的 verify 成功、execution-result verified；receipt 后 unit 再 verify 返回 `life-willingness-proof-expired`，status `pending:0 activeAccounts:0 admissionStage:"idle"`，proof 已清理。**没有产生/写入外部 admission 文件**。完整 matrix 后该文件不存在。
- 没有把测试记忆正文、prompt 或真实凭据写入长期审计日志：provider记录只存 scene、长度、hash、候选 id/kind、布尔；trace 只有阶段、长度、hash/refs。

### A2 skip / defer / invalid / provider failure — PASS

每项都使用全新唯一事实和全新 owner turn；最终证据 `evidence\p0-01-matrix-2026-12-28T18-07-03-385Z.jsonl`。每项 willingness provider 调用均为 1（含失败/超时）；超时墙钟约 35,407ms。

| 场景 | provider 次数 | trace 终态 / 模型选择 | 工具结果 | 测试事实命中 |
|---|---:|---|---|---|
| act (ALLOW) | 1 | finished / model-choice act，finish result=verified | ok=true, source=local | true（唯一正向） |
| skip | 1 | finished / model-choice skip，finish result=skip | `choice:"prefer-not-to-share"`, reason=`life-private-read-declined` | false |
| defer | 1 | finished / model-choice defer，finish result=defer | `choice:"not-now"`, reason=`life-private-read-deferred` | false |
| invalid JSON | 1 | finished / `model-choice action=blocked code=model-invalid`，finish result=blocked | `ok=false, choice:"unavailable"` | false |
| wrong candidateId | 1 | 同上（blocked/model-invalid） | unavailable | false |
| extra field | 1 | 同上（blocked/model-invalid） | unavailable | false |
| reason 过长 | 1 | 同上（blocked/model-invalid） | unavailable | false |
| provider throw | 1 | error / finish `life-willingness-unavailable`，无 model-output/choice/execution | unavailable，非 skip 的 `prefer-not-to-share` | false |
| provider timeout | 1 | error / finish `life-willingness-unavailable`，无 model-output/choice/execution | unavailable | false |
| context build failure（受控损坏 staging emotion-state 文件后恢复） | 0 | blocked / `life-context-unavailable`，candidate-scan/detail 后即拒绝，无模型调用 | unavailable，非自愿 skip | false |

context failure 证据：`p0-01-contextfail-2026-12-28T18-08-13-466Z.jsonl`；失败后已恢复 staging 文件。

### A3 proof、取消与作用域隔离 — PASS

Proof/verify 的篡改与 receipt 用真实 `createLifeWillingness` 模块（staging 安装版同 commit）作函数级 harness，证据 `p0-01-proof-unit-2026-12-28T18-08-33-013Z.jsonl`；实际宿主 matrix/隔离证据另列。该 harness 27 条断言全过，没有失败。

| 项目 | 结果与证据 |
|---|---|
| 修改 proof.scope | verify 拒绝（ok=false） |
| 修改 proof.kind | 拒绝 |
| 修改 proof.id | 拒绝 |
| 修改 proof.expiry（+1、0） | 修复后拒绝；修复前这两个被接受，是 R3-03 |
| 修改 sealedPrivateRead 的 tool / target(query) | 两种都拒绝 |
| 同一 proof 第二次 verify | 第一次 ok=true 并消耗，第二次拒绝 |
| 真实过期（时钟越过签发 expiresAt） | 拒绝 |
| verify→receipt→再 verify | receipt ok=true, result=verified；再 verify 拒绝；proof/pending 清理 |
| 在途取消 owner turn | PASS：真实宿主，`will.calls=1`；延迟 provider 仍输出后，trace 显示 `model-output → finish(blocked, life-private-read-scope-changed)`；工具结果不含事实，无 execution-plan/result |
| owner turn A 等待中，新 owner 消息 B 紧接到来（A→B） | PASS：1 次调用；trace `model-output → finish(blocked, life-private-read-scope-changed)`；结果 `unavailable`、无事实、无执行；新 turn 没拿到 A 的结果 |
| Session A 切换到 B（B=`session-p0r3-other-0002`） | PASS：延迟请求在途时通过真实 `/api/bili-duty/config` 切 mainSessionId；A 的普通工具输出 unavailable 且不含事实，无 execution-plan/result；切换后 A 的 3 个 memory tool 全 false、B 的 3 个全 true，已恢复原 mainSessionId；trace 状态停在 running（见残余说明），但没有 proof 可交付/执行 |
| Session revision 变化 | PASS：延迟请求在途时把 staging `session-integration-v1.json` 设为 revision=1，使当前实例检测到代际不符；outcome unavailable、无事实、无 execution-plan/result；1 次 provider 调用；随后删除 staging 文件恢复原始 revision0 |
| platform account generation 变化 | PASS：受控 fake generation adapter（计划允许）只改变 generation-derived account scope，旧 proof verify 拒绝（`fakeGenerationAdapter:true, ok:false`）；未绑定真实账号 |
| 第二个非主人 Session | PASS：创建 `session-p0r3-other-0002` 后，`tools.getAll`=46、3 个 memory tool 均不存在、`tools.get` 均为 false；只有当前主人主 Session 有工具 |
| local scope 下非记忆候选 | PASS：真实 `createLifeWillingness`，对 rest / social_read / video_like / write_dynamic 四类，在 enabled=false 时全部 `life-not-ready`，在 enabled=true 时全部 `life-local-session-read-only`；`modelCalls=0` |
| masterEnabled=false 时外部平台读取/写入或其他 Life 行为 | PASS：同一 willingness gate 对上述含 social_read/video_like/write_dynamic 的候选直接拒绝，未调用 provider、未发起网络或平台动作；没有用打开任何外部开关的办法绕过 |
| 取消/拒绝/旧 scope 无残留可复用 proof | PASS：取消与 owner 变化 trace blocked；session switch/revision 的 outcome unavailable 且无 execution-plan/result；proof unit 中 receipt 后及被拒的证明均不可再用；成功 receipt 后 pending=0 |

隔离相关最终证据：`p0-01-isolation-2026-12-28T18-07-49-962Z.jsonl`、`p0-01-revision-2026-12-28T18-08-18-158Z.jsonl`。

### A4 trace 与数据保护 — PASS

- 扫描 `evidence` 全部文本/jsonl：唯一随机测试事实模式 `P0R3-<LABEL>-<uuid>` 命中 0 次；20 个 runner 日志里的临时 `token=...` 已脱敏为 `token=<redacted>`，脱敏后匹配 0 条。
- `evidence\key\traces-final` 的 14 个正式插件 trace 文件扫描 `P0R3|dafeiyu_memory_recall|query|p0-scripted|DAFEIYU_MODEL_TEST_OK` 命中 0 次；trace 只保留阶段、长度、hash/ref 等。未把测试事实正文、prompt、真实 UID 或凭据写入插件 trace。
- 取消/拒绝/旧 scope 的 trace 没有 execution-plan/execution-result；没有可交付 proof。成功读取的 admission 文件保持不存在。

## B. P0-02 首次启动与配置优先级

最终证据（修复 R3-04 后重新 pristine 执行）：  
`p0-02-firstboot-2026-12-28T18-06-39-079Z.jsonl`、`p0-02-restart-2026-12-28T18-06-54-434Z.jsonl`、`p0-02-missing-2026-12-28T18-06-58-644Z.jsonl`。

### B1 首次启动 — PASS

- 新 pristine staging home/profile，插件数据目录首启前不存在。实际 DSH accessor（`fiber._effectiveConfig`）存在且关键字段为 object + `get()`：`masterEnabled.get()=false`、`mainSessionId.get()='p0r3-main-0001'`、`mainSessionMemoryMaxItems.get()=5`、`mainSessionMemoryThreshold.get()=0.4`。
- 真实 `ctx.settings.describe()` 返回 34 行且含 `ns:"dafeiyu-life"` 行。descriptor `value`/`user`：安全键均为 false；`mainSessionMemoryAutoBili:false`、`mainSessionReflectionAuto:false`、`commentPublicProfileReadEnabled:false`、`mainSessionId:'p0r3-main-0001'`、`maxItems:5`、`threshold:0.4`、`semanticEnabled:false`；`base` 只有 `masterEnabled:true`、maxItems8、threshold0.35。

| 配置项 | descriptor value | generated config.json (`_set:[]` 的 DEFAULTS) | live after firstboot | after restart |
|---|---:|---:|---:|---:|
| masterEnabled | false | true | false | false |
| lifeAgentMode | off | off | off | off |
| autoComment / commentSyncDynamic / interactionRepliesEnabled | false | true | false | false |
| dmWatch / mainSessionBridgeEnabled / autonomousPlannerEnabled | false | true | false | false |
| visionEnabled / transcribe / autoVideoLike / autoVideoCollect / agentFollowEnabled | false | false/true 视项 | false | false |
| socialOutreachEnabled / socialAutoSend / ownerDmAgentEnabled / ownerSpontaneousChatEnabled | false | true | false | false |
| commentAtEnabled / commentWatchReplies | false | true | false | false |
| mainSessionMemoryAutoBili / mainSessionReflectionAuto / commentPublicProfileReadEnabled | false | true（DEFAULTS） | **false** | **false** |
| mainSessionMemoryEnabled | true | true | true | true |
| mainSessionMemorySemanticEnabled | false | false | false | false |
| mainSessionMemoryMaxItems | 5 | 5 | 5 | **7**（显式本地偏好） |
| mainSessionMemoryThreshold | 0.4 | 0.4 | 0.4 | **0.55**（DSH user layer） |
| mainSessionId | p0r3-main-0001 | "" | p0r3-main-0001 | p0r3-main-0001 |

- generated config.json 是 DEFAULTS 且 `_set:[]`，因此原始 DEFAULTS 里部分键为 true；但实际 live 有效值全部由 host/descriptor 覆盖为 false（包括修复后的三个 memory auto 键），不把它误当运行生效值。
- B1 断言：`failed:[] verdict:PASS`，`mustBeFalseStillTrue:[]`。Scheduler（首启与重启一致）：`planner.running:true`（调度环存在）、`busy:false`、`masterEnabled:false`、`enabled:false`、`expected:false`、`mode:"off"`、`nextDecisionReason:"session-integration-paused"`；`interaction.repliesEnabled:false`；dm/dmFast/dmOwner/replies/mentions 五项 `enabled:false,polling:false`；`notificationTransport.adapterConfigured:false`。没有与 live 矛盾的启用/轮询。

### B2 重启持久化 — PASS

- 正常 dispose 后重启同一 `stagingweb`，`b2-live-after-restart`：上述全部外部/自动安全键仍 false，三个 memory auto 键 false，`mainSessionId=p0r3-main-0001`，`maxItems=7`、`threshold=0.55`。`b2-assert failed:[] verdict:PASS`。Scheduler 与 live 一致（planner disabled、all checks disabled、adapter false）。descriptor 仍是 user 层 maxItems9/threshold.55，live 用本地偏好 7（符合 precedence）。

### B3 显式本地偏好优先级 — PASS

- DSH user layer 通过真实 `ctx.settings.update('dafeiyu-life',{mainSessionMemoryThreshold:0.55},revision)`：descriptor value threshold 变 0.55、live 0.55（user 优先于 host baseline 0.4）。
- 真实插件面板 `POST /api/bili-duty/config {mainSessionMemoryMaxItems:7}`：host `{ok:true,ns:"dafeiyu-life",role:"optional-native-mirror"}`，config.json `_set` 仅含 `mainSessionMemoryMaxItems`（修复后不再混入 forced 4 键），live maxItems=7。
- 再用真实 `ctx.settings.update` 将 user layer maxItems 设成 9：descriptor value/user=9，但 live 仍 7（显式本地偏好优先）。重启后 descriptor 仍 9，live 仍 7；threshold 0.55 通过重启保留。

### B4 settings descriptor 缺失 — PASS

- 在插件 apply 前 stub `SettingsForms.prototype.describe = ()=>[]`；`settingsClassStubbed:true`，boot 后 `stubCallsAfterBoot:5`，`ctx.settings.describe().length===0`，constructor `SettingsForms` 证明 stub 实际生效。
- 真实 `runProfile` apply(ctx, config) 仍给出 accessor-shaped effective config：`masterEnabled/autoComment/interactionRepliesEnabled/dmWatch` 的 `get()`=false，`mainSessionId.get()='p0r3-main-0001'`，maxItems=5、threshold=0.4。
- no-row 分支保持 live 安全 false（含三个 memory auto 键）、mainSessionId 正确、maxItems5/threshold0.4；scheduler 同样全部 disabled；`b4-assert failed:[] verdict:PASS`。

## 补充离线验证（不替代真实宿主证据）

- `scripts/check-all.mjs`（修复后最终）：语法检查 103 文件通过；patch coverage 通过；隐私扫描通过；**143/143 离线测试通过（21 个测试文件）**。修复前基线原为 139；新增 4 个回归测试通过后用 143 计。
- `scripts/verify-patch-apply.mjs`（用固定 npm 上游包离线解包并 `git apply`）：`dsh-dafeiyu-life@2.8.7` 45 文件逐字节 LF 归一一致、memory-runtime native ESM integration passed；`dsh-onebot-qq@0.12.1` 28 文件一致。补丁文件 `patches/dsh-dafeiyu-life.patch` 已由官方 `make-patches.mjs --write` 重新生成（合并原 `-overlay-sync` 临时层并清理）；patches 变更也在修复 commit 中。
- 证据：`evidence\check-all-final.txt`、`evidence\verify-patch-apply-final.txt`。CI/离线门禁只作为补充，不作为真实宿主通过的原因。

## 残余观察（非强制门禁项，不影响上述 PASS）

1. **旧 scope 失效后的诊断 trace 停在 `running`**：Session switch 与 revision 两个在途场景中，`life-decision-trace` 的 `step()` 会拒绝向已失效 scope 写终态，因此正式 trace 文件停止在 `model-input`、state 仍为 running；业务结果确实返回 unavailable，没有工具事实、execution-plan/result 或可交付 proof。这是选择 scope 后禁止继续写旧 trace 的保守结果，不影响授权 fail-closed；建议后续把诊断终态与授权 scope 解耦，以便 UI 显示 blocked。取消和 owner-turn 变化不改变 scope，它们的 trace 正常写入 `finish(blocked, life-private-read-scope-changed)`。
2. **`mainSessionMemoryEnabled:true` 是刻意保留的本轮本地记忆核心能力**，不是外发/自动动作开关；所有外部/自动开关在 B1/B2/B4 保持 false，masterEnabled=false、lifeAgentMode=off、账号 unbound。
3. 本地读取的通用 trace 里 `delivery:"platform-confirmed"` 是现有 receipt 标签，不代表发生了平台动作；本轮已证明未创建外部 admission 文件、未发网络请求，且实际返回 `source:"local"`。

## 清理、进程与生产只读检查

- 已删除 staging/临时目录：`dsh-home`、`dsh-home-missing`、`backups`、`workspace`、`preboot-inspect`、`upstream`、`tmp`（约 276 MB；仅保留 `evidence`、`src`、`tools`、`git-repo` 和既有 branch-head 参考文件）。删除前 `stagingNodeProcessesBefore=0`，删除后 `stagingNodeProcessesAfter=0`；见 `evidence\cleanup-final.json`。
- 删除后 `evidence` 仍保留全部最终 JSONL/trace 与关键快照；`evidence\key\config-final-after-r3.json`、`scheduler-final-after-r3.json`、`traces-final` 是清理前保存的最终 staging 状态证据（其中实际配置以该时刻为准；清理后 staging home 已不存在）。
- 只读扫描生产 `D:\AI\xiaoman-data\.dsh\bili-duty`（26947 个文件，按文件大小上限安全跳过超大文件），搜 `P0R3|p0r3-main-0001|p0-scripted|DAFEIYU_MODEL_TEST_OK`：**0 命中**。见 `evidence\production-marker-scan.json`。没有对生产 profile/配置/记忆执行写入。
- 本轮未创建合并请求、未 push、未 merge main、未部署。GitHub 上分支仍是基线 `681ef484...`；本地 clone（测试产物）`D:\AI\p0-acceptance-20261229-r3\git-repo` 的 HEAD 为 `b9cd79a...`（之后本报告的文档提交见 git log）。
- 尝试过非交互 `git push origin HEAD:codex/architecture-boundaries-audit`：GitHub HTTPS 连接被 reset（exit 128），未成功；没有重试，也未改 main。因此远端仍只有基线，本地提交需由有凭据者复核后推送。

## 最终门禁对照

- A1 PASS；A2 PASS；A3 PASS（含 proof/receipt/取消/owner/session/revision/generation/non-owner/local 非记忆/master false）；A4 PASS。
- B1 PASS；B2 PASS；B3 PASS；B4 PASS。
- staging 清理通过（进程 0；生产命中 0）。
- **结论：本轮 P0 第三轮真实 DSH 宿主强制项全部 PASS，可进入下一阶段人工合并评审；本轮没有执行合并或生产部署。**