# T13 配置治理独立调查报告（2026-12-30）

> 范围：仅做 T13 中独立的配置来源/默认值/schema/消费位置调查与重复配置核对；**未修改任何运行时、overlay、发行补丁、配置默认值或锁定设计**。所有结论为静态源码证据，未进行真实 Host/QQ/B站/模型测试；真实配置生效值、宿主 schema 校验与实际 UI 面板行为仍需实机验证。
> 本调查的机器清单在 `scripts/architecture-manifests/config-sources.json`（15 个来源域，12 个重复源），门禁校验在 `scripts/architecture-gates.mjs`。

## 1. 配置来源总览

| 域 | 状态 | 重复 | 主来源 | 默认值/schema | 主要消费者 |
|---|---|---:|---|---|---|
| QQ 设置 `qq-settings` | two-parallel-sources | 是 | `dsh-onebot-qq/lib/index.js`、`settings-remote.js`、`client.js` | zod/schemastery `Config` 136 顶层键、89 个默认表达式；`SCHEMA_DEFAULTS` 89 项（`ALL_KEYS` 88 + notices）；bundle 第三份 `DEFAULTS/configSchema/patchSchema` | `index.js`、`bridge.js`、`settings-remote.js`、`client.js`、`connection.js`、`napcat-api.js`、`notices.js` |
| QQ 提示 `qq-notices` | two-parallel-sources | 是 | `index.js Config.notices`、`settings-remote.js SCHEMA_DEFAULTS.notices/NOTICE_KEYS`、`notices.js` | 5 个布尔默认 `true`（steerAccepted/queue/answerAccepted/deferredTimeout/rateLimited）；`notices.js` 解释 true/未设=默认文案、false/空=静默、非空=自定义文案，无长度/内容 schema | `notices.js`、`bridge.js`、`settings-remote.js`、`index.js` |
| QQ 任务预设 `qq-async-task-agent-preset` | inconsistent-metadata | 是 | `settings-remote.js` 的 `SETTINGS_GROUPS.session`/`SCHEMA_DEFAULTS`；`index.js Config` 无此键 | `''`；分组中可见但不在 `ALL_KEYS`，被当作未知键拒绝/隐藏 | `settings-remote.js`、`client.js` |
| QQ napcat API `qq-napcat-api` | two-parallel-sources | 是 | `napcat-api.js DEFAULT_NAPCAT_API_ALLOW`、`settings-remote.js SCHEMA_DEFAULTS.napcatApiAllow` | 15 项白名单：运行期导入共享常量；settings-remote 另存字面量副本 | `napcat-api.js`、`index.js`、`settings-remote.js` |
| QQ 任务限额 `qq-task-limits` | single-source | 否 | `index.js Config.asyncTasks*` | enabled=true、maxConcurrent=2(1..8)、maxQueued=8(0..50)、timeoutMs=1,800,000、maxPromptChars=8000、maxResultChars=3500；不在 `ALL_KEYS`，配置页不可编辑 | `index.js`、`bridge.js`、`async-task-runner.js`、`tools.js` |
| Life 宿主 schema/默认值 `life-host-schema-vs-defaults` | schema-and-defaults-duplicate | 是 | `dsh-dafeiyu-life/index.js` `Config`、`DEFAULTS`、`legacyExperienceDefaults`/`legacySocialRecommendationDefaults` | 同键在 schemastery `Config .default(...)` 与 `DEFAULTS` 各声明一次；旧安装另有 legacy 默认集；`DEFAULTS` 兼作白名单/类型表；`clampPatch` 另持范围表 | `index.js`、`config-precedence.mjs`、`life-settings-control.mjs`、`life-settings-projection.mjs` |
| Life 决策额度 `life-decision-quota` | two-parallel-sources | 是 | `life-quota-policy.mjs LIFE_DECISION_QUOTA`、`life-settings-control.mjs PACE`、`index.js Config/DEFAULTS` | quota 常量 `{min:0,max:500,default:24}`；PACE quiet/natural/lively dailyLimit 160/200/250（`DEFAULT_LIFE_PACE=natural`）；**新装 schema/DEFAULTS 走 200，旧装 `legacyExperienceDefaults` 与 `normalizeLifeDecisionQuota` fallback 走 24** | `index.js`、`autonomous-planner.mjs`、`life-settings-projection.mjs`、`quick-setup-options.mjs`、`life-settings-control.mjs` |
| 社交注意力额度 `life-social-attention-quota` | single-source | 否 | `life-quota-policy.mjs SOCIAL_ATTENTION_QUOTA` | `{min:0,max:288,default:288,runtimeFallback:24}`；default 与 runtimeFallback 有意区分 | `index.js`、`autonomous-planner.mjs`、`life-settings-projection.mjs` |
| 记忆限制 `memory-limits` | shared-constants-no-schema | 是 | `private-conversation-limits.mjs` 常量、`index.js Config/DEFAULTS` 记忆字段、`clampPatch`、`context-budget.mjs` | 私聊：segments 120、turns 14、chars 6500、message 4000（无 schema）；主会话记忆 half-life 30d、threshold 0.35、maxItems 8、maxChars 1200、factsMax 2 等在 Config 与 DEFAULTS 双声明；owner DM context 6 轮/1500 字、dmContextMessages 40 | `private-conversation-experiences.mjs`、`life-memory-gateway.mjs`、`memory-retriever.mjs`、`owner-dm-agent.mjs`、`main-session-bridge.mjs`、`life-settings-control.mjs` |
| 模型路由 `life-model-routing` | schema-and-defaults-duplicate | 是 | `model-routing.mjs`、`index.js Config/DEFAULTS` 各任务 model 字段、`vision-model-route.mjs`、`host-model-image-settings.mjs` | 各任务 provider/model/effort 默认 `''`（继承插件默认或宿主默认）；`behaviorDecision` 继承 `interaction`；main/video/videoSummary 共用 `video` 路由；视觉/图像各有独立模块 | `index.js`、`host-model-call.mjs`、`autonomous-planner.mjs`、`life-reflection.mjs`、`main-session-bridge.mjs`、`owner-dm-agent.mjs`、`model-task-usage.mjs` |
| Life 任务限额 `life-task-limits` | schema-and-defaults-duplicate | 是 | `index.js Config/DEFAULTS` | `ownerTodoFollowupDailyLimit=12`、`CooldownMinutes=60`、`dailyDynamicDailyLimit=1`、`commentReplyPerDay=1000`、自动节奏分钟值；Config 与 DEFAULTS 重复，`clampPatch` 再重复范围/默认；无统一 registry | `index.js`、`owner-todo-followup.mjs`、`autonomous-planner.mjs`、`daily-dynamic.mjs`、`comment-interact.mjs` |
| 生活节奏 `life-pace-policy` | two-parallel-sources | 是 | `life-settings-control PACE/LEGACY_PACE/DEFAULT_LIFE_PACE`、`quick-setup-options`、`recommended-experience-settings`、`quota-preset` | natural: minutes 15、dailyLimit 200、video interval 20、read 5、pick 5；quiet 30/160/30/3/3；lively 10/250/15/8/5；多模块各自维护预设 | `index.js`、`life-settings-projection.mjs`、`autonomous-planner.mjs`、`owner-dm-agent.mjs` |
| 主人联系策略 `life-contact-policy` | two-parallel-sources | 是 | `owner-contact-policy.mjs OWNER_CONTACT_PRESETS`、`index.js Config/DEFAULTS ownerContact*` | natural: 9–22 点、cooldown 240m、dailyLimit 2、silence 45m；policy custom fallback 再重复同组值 | `owner-contact-policy.mjs`、`main-session-bridge.mjs`、`owner-dm-agent.mjs`、`index.js` |
| 账号社交授权 `life-social-grants` | two-parallel-sources | 是 | `account-social-grants.mjs KEYS/DEFAULTS`（16 键）、`index.js Config/DEFAULTS`、账号覆盖文件 `accounts/<uid>/social-grants.json` | 账号覆盖层 DEFAULTS 多数 false，全局 Life DEFAULTS 多数 true；`generation=1` 一次性迁移旧全局值；运行期覆盖层生效 | `account-social-grants.mjs`、`index.js`、`owner-dm-agent.mjs`、`social-policy-gate.mjs` |
| Life 退役兼容 `life-retired-compat` | legacy-compat | 否 | `index.js` 退役字段、`legacy-video-report-retirement.mjs`、`friend-directory.mjs` | 计时器关闭；保留 `peakValley`/`visionMode`/`dmMode`/`dmUid` 等供备份读取/一次性迁移；`retireVideoReportConfig` 会写 `config.json`；`dmMode/dmUid` 运行期拒绝 | `index.js`、`life-settings-control.mjs`、`friend-directory.mjs` |

必需覆盖域映射（`requiredDomains`）：`life-decision-quota → life-decision-quota`、`qq-settings → qq-settings, qq-notices, qq-napcat-api`、`memory-limits → memory-limits`、`model-routing → life-model-routing`、`task-limits → qq-task-limits, life-task-limits`。

## 2. 重复配置重点发现（按风险）

1. **`life.decision-quota` 同字段两套默认值（24 vs 200）**：`LIFE_DECISION_QUOTA.default=24` 被旧安装默认集与 `normalizeLifeDecisionQuota` fallback 使用；新装 `Config.autonomousPlannerDailyLimit`/`DEFAULTS` 读取 `DEFAULT_LIFE_PACE.dailyLimit=200`。同时改动需同步 quota 常量、PACE/LEGACY_PACE、quick-setup、recommended、quota-preset、`Config`、`DEFAULTS`、`clampPatch`。属用户可感知行为差异，需所有者/独立审查确认目标默认值，不能静默统一。
2. **`life.social-grants` 双份持久化 + 两套默认值 + 运行期覆盖层**：同一 16 键同时存于 `config.json` 与 `accounts/<uid>/social-grants.json`，账号层覆盖全局且默认（false）与全局（true）不同，`generation=1` 有一次性迁移；权限语义关联强，禁止单边修改。
3. **QQ 设置双份 schema（含配置面板与客户端共三份副本）**：`index.js Config` 136 顶层键与 `settings-remote.js SCHEMA_DEFAULTS/ALL_KEYS` 88 键 + notices 并存；实测共同键默认值目前相等，但 53 个 zod-only 键（含 `lifeOwnerQQ`、`permissions`、`segments`、`asyncTasks*`、旧别名）与 5 个 ALL-only 键（4 个 `PENDING_SCHEMA_KEYS` + 扁平 `memberTools`）；`SETTINGS_GROUPS.session` 含 `asyncTaskAgentPreset` 但不在 `ALL_KEYS`，面板隐藏且按未知键拒绝；`client.js` bundle 还有 `DEFAULTS/configSchema/patchSchema` 第三份。改任何设置需三处协调并验证宿主校验 + 面板提交。
4. **QQ notices / napcat-api**：notices 5 键默认值双份且无自定义文案校验；napcat-api 15 项白名单运行期常量与 settings-remote 字面量需手工同步。
5. **Life `Config` vs `DEFAULTS`/`clampPatch`**：大量字段（记忆、任务限额、模型路由、联系策略等）在 schemastery `Config`、`DEFAULTS`、`clampPatch` 重复声明默认/范围；`DEFAULTS` 还兼作白名单/类型表。新增字段必须多处同步，易出现校验与默认不一致。
6. **记忆限制无 schema**：`private-conversation-limits.mjs` 的 4 个上限为纯常量，无宿主/配置校验，修改不会经过配置层。
7. **Pace/联系策略/授权预设**：`PACE`/`LEGACY_PACE`/quick-setup/recommended/quota-preset 与 `OWNER_CONTACT_PRESETS` 各自维护同一组数值，需手工同步且与 `clampPatch` 范围可能漂移。
8. **QQ 任务限额只存在于 `Config`**：`asyncTasks*` 单源无重复，但因不在 `ALL_KEYS`，配置页不可编辑（能力缺口，非重复问题）。
9. **Life 退役兼容**：`retireVideoReportConfig` 写 `config.json`，是配置额外写者（与 `state-ownership.json` 的 `life.config` 多写者一致）；退出条件已登记 `legacy-and-dynamic.json`。

## 3. 跨分支与未修改声明

- 既有候选分支 `codex/t01-config-unify-candidate-20261230`（提交 `daf7a6f`、`a9c1890`）曾把统一后的 OneBot 配置 schema 作为候选，但未合入集成分支；其基于旧基线，需在 T13 中基于最新集成分支重做并重新生成/校验发行补丁与 overlay 字节一致性，不能整包覆盖其他专项补丁。
- 本调查分支**未改动**任何 overlay/patches/shared/运行时源码、配置默认值或 UI bundle；仅新增清单、门禁、测试与报告。原因是统一 schema 与默认值涉及宿主校验、设置面板、客户端 bundle、持久化兼容与权限语义，超出“低风险、职责明确”的单项修复边界；且与 T01 审计分支的“不重构核心存储/权限/任务状态机”约束相邻，需单独 T13 实施与实机验证。
- 未解决：未在真实 Host 验证配置优先级实际生效、未跑设置面板提交/未知键拒绝、未验证 `accounts/<uid>/social-grants.json` 覆盖与迁移真实数据路径、未验证 `bili_credential` Python 旁路在工具面是否可达、未验证 `qq.client.js` 在宿主升级后的 fallback 行为。不得据静态清单宣称配置治理已验收。
