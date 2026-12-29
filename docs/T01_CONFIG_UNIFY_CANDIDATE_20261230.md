# T01 配置单一来源候选：OneBot 配置默认值/键清单元数据统一（2026-12-30）

> 任务：T01 P1 第 3 项「独立低风险统一配置修复候选」。独立分支 `codex/t01-config-unify-candidate-20261230`，不改核心架构/存储循环/权限/模型策略/锁定设计/文案策略，不合并 main 或集成分支，不部署。

## 1. 基线与提交

- 基线：`c35dc88fb32d55c561ee4af9accfb380b756acf9`（本分支起点；最新远端集成分支状态以该提交为基线）。
- 候选代码提交：`daf7a6f570397d850a4ff8bdf30e4df8ab3b37e5`（`refactor(onebot): unify config defaults and metadata source`）。
- 文档/进度追加提交为分支 `HEAD`（位于代码提交之后）。

## 2. 实际核对结果（改前事实）

核对对象：`overlay/dsh-onebot-qq/lib/index.js` 的 `Config`（schemastery/z 风格 schema，136 个顶层键 + `permissions`/`notices`/`segments` 嵌套对象）与 `overlay/dsh-onebot-qq/lib/settings-remote.js` 的 `SCHEMA_DEFAULTS` / `ALL_KEYS` / `NOTICE_KEYS` / 分类常量。用离线脚本对 `Config` 表达式求值并与远端设置元数据逐键比对：

1. **默认值当前未漂移**：`ALL_KEYS` 的 88 个键（`SCHEMA_DEFAULTS` 共 89 键，含 `notices` 与 1 个未进 `ALL_KEYS` 的历史键）中，凡 `index.js` 存在的键，默认值、枚举项与基础类型均与 `SCHEMA_DEFAULTS`/`ENUM_KEYS` 一致；无默认值数值差异。
2. **双份维护确实存在**：`SCHEMA_DEFAULTS`、`SETTINGS_GROUPS`、`ENUM_KEYS`、`NUMBER_KEYS`/`NUMBER_RANGE`、`BOOLEAN_KEYS`、`STRING_KEYS`、`STRING_ARRAY_KEYS`、`ALL_KEYS` 全部只在 `settings-remote.js` 手写一份；`index.js` 的 89 处默认值表达式（83 个共享顶层键 + `permissions.memberTools` + 5 个 `notices` 子键）与 3 个旧名迁移默认常量各自另写一份。两边必须同步修改，是漂移风险来源。
3. **已确认但本轮按行为保持原则未改的缺口**（仅记录，均属改变校验/产品契约的独立事项）：
   - `asyncTaskAgentPreset`：在 `SCHEMA_DEFAULTS`（`''`）、`SETTINGS_GROUPS.session` 与 `client.js` 面板/DEFAULTS 中存在，但漏登记在 `STRING_KEYS`，因此不在 `ALL_KEYS`，`validatePatch` 仍按未知键拒绝；`client.js` 的 `configSchema`/`patchSchema` 也未列出该键（前端面板历史上未完整接通）。修复会改变「拒绝未知键」集合与客户端契约，且需同步宿主/前端/网关，本轮未改。
   - `PENDING_SCHEMA_KEYS` 4 键（`forceSessionId`、`newSessionGreeting`、`firstMessageAsUser`、`textImageEnabled`）：`settings-remote` 已有默认值/可校验，但 `index.js` Config 尚未定义（历史占位）。本轮原样保留。
   - `chatIdleEvictDays`、`notices` 在 `ALL_KEYS` 但不在 `SETTINGS_GROUPS`（`notices` 走独立面板通道，`chatIdleEvictDays` 仅配置手改）；`index.js` 另有 51 个未进入远程设置键表的内部/扩展键（群聊接话、任务、流式首泡、审计等）——均保持不变。
   - `client.js`（浏览器设置面板 bundle）仍独立保存 `DEFAULTS`/分组/数字范围/patch schema 副本；本次未触碰浏览器 bundle。

## 3. 修改范围与行为保持

1. 新增 `overlay/dsh-onebot-qq/lib/onebot-config-schema.js`：无宿主依赖的纯常量模块（不导入 `node:*`、宿主服务、浏览器 UI 或同包其他模块）。从 `settings-remote.js` **原样迁移** `SETTINGS_GROUPS`、`SCHEMA_DEFAULTS`、`NOTICE_KEYS`、`PENDING_SCHEMA_KEYS`、`SECRET_KEYS`、`ENUM_KEYS`、`NUMBER_KEYS`、`NUMBER_RANGE`、`BOOLEAN_KEYS`、`STRING_KEYS`、`STRING_ARRAY_KEYS`、`ALL_KEYS`（原内部常量也导出仅供模块间引用；值/顺序/注释未改）。
2. `overlay/dsh-onebot-qq/lib/settings-remote.js`：删除本地重复定义，改为从 `./onebot-config-schema.js` 导入并**原样重新导出** 6 个原公开常量（`SETTINGS_GROUPS`、`SCHEMA_DEFAULTS`、`NOTICE_KEYS`、`PENDING_SCHEMA_KEYS`、`SECRET_KEYS`、`ALL_KEYS`，均为同一对象引用）；`ENTRY_ID`/`NAMESPACE`/`REMOTE_EFFECT`、`effectiveConfig`、`validatePatch`、`updateSettings`、`getSettings`、revision 语义、错误码、`RemoteError` 降级、`configEditor` 写入与脱敏逻辑**未改动**；`ALL_KEYS` 仍为 88 键，拒绝未知键与 `notices` 白名单语义不变。
3. `overlay/dsh-onebot-qq/lib/index.js`：新增静态导入 `SCHEMA_DEFAULTS`；将上述 89 处 `.default(...)` 改为引用共享默认值，3 个旧名迁移默认常量改为 `SCHEMA_DEFAULTS.inboundImageMaxPx/outboundImageMaxBytes/inboundFileMaxBytes`。数组默认用 `[...SCHEMA_DEFAULTS.x]` 保留原「每侧独立数组」语义，避免 schema 默认数组与远程快照默认共享同一可变引用；`notices` 外层 `.default({})` 与 `segments` 默认保持原样；未进入共享默认表的键保持字面量；所有 description/枚举/约束/顺序不变。
4. 测试：
   - 新增 `test/onebot-config-schema.test.mjs`（5 项）：`settings-remote` 公开常量与共享模块同一引用且无本地重复定义；共享模块无宿主/`node:*` 依赖；键分类/默认值/范围/枚举/notices 自洽与现有键集（88 键、`PENDING`、`asyncTaskAgentPreset` 已知缺口）锁死；静态求值 `index.js` `Config` 断言每个共享键默认值经 `SCHEMA_DEFAULTS` 派生且枚举/类型/默认值与共享元数据一致；真实导入 `settings-remote` 断言 `effectiveConfig` 全键默认值/覆盖、`validatePatch` 全键合法样本、未知键/枚举/范围/NaN/类型/`notices` 子键拒绝与整单报错。
   - 更新 `test/onebot-group-safety.test.mjs`（overlay 清单加入新模块；范围断言改读共享模块）与 `test/task-receipt.test.mjs`（`interimMessages` 默认值断言接受单一来源写法）。
5. 发行补丁同步：仅更新 `patches/dsh-onebot-qq-final-sync.patch`（沿用既有做法：base / overlay-sync 两层未动）：替换 `lib/index.js` 段以覆盖「post-overlay-sync → 新 overlay」全部差异，并新增 `lib/onebot-config-schema.js`（`/dev/null` 新文件）与 `lib/settings-remote.js` 段。补丁由临时基线树（pinned OneBot 0.12.1 + base patch + overlay-sync patch）真实 `git diff` 生成。

行为保持清单：公开导出、Config 默认值/枚举/类型/约束、未知键拒绝、`notices` 校验、旧配置别名 `maxImageBytes/imageMaxSize/maxInboundFileBytes` 兼容、权限/模型/存储/文案/面板策略均未改变；未新增 npm 依赖。

## 4. 验证结果（本机 Windows，Node v22.23.4）

- `node scripts/check-all.mjs`：**4/4 门禁通过**；语法检查 **177 个文件**；发行补丁覆盖通过（Life 53 个补丁路径 / OneBot **37** 个补丁路径，含 2 个增量同步层）；隐私扫描通过；设计基线锁定检查通过；离线测试 **58 文件 / 369 tests / 369 pass / 0 fail**（新增 5 项）。
- `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives D:/WB/Temp/2026-12-30-00-11-52/local-archives`：**通过**；`dsh-dafeiyu-life@2.8.7` 54 文件逐字节一致、`dsh-onebot-qq@0.12.1` **37 文件逐字节一致**；既有 agreement/memory/session-rebind probes 通过。
  - AST 图：`nodes=441, edges=1109, external=666, unresolved=0, dynamic=4, cycles=2`（较基线 440/1107 增加 1 个叶子模块与 2 条 `index.js`/`settings-remote.js → onebot-config-schema.js` 静态边）。
  - `ast-regressions {"forbidden":[],"expandedCycles":[]}`；分类 `classified=132, unclassified=309, missingClassified=0`（按任务约束未改 `scripts/architecture-boundaries.mjs` 的 `classified`，新模块计入未分类）；历史 2 组 Life SCC 未变；词法图 441/1108/667/0/6。
- 补丁重建证据：`lib/index.js`、`lib/onebot-config-schema.js`、`lib/settings-remote.js` 经 `dsh-onebot-qq.patch` → `-overlay-sync.patch` → `-final-sync.patch` 应用后与当前 overlay 逐字节 LF 一致（verify-patch-apply 输出）。
- 基准差异：基线分支启动时无 T01 配置统一代码；本次仅改 OneBot overlay 3 文件、发行补丁、测试与文档；未改 Life overlay、`shared/`、`scripts/architecture-boundaries.mjs` 或任何锁定设计文档。

## 5. 风险与未验证

- **未在真实 schemastery/宿主运行时验证**：`Config` 一致性测试用轻量 z 桩按表达式求值（离线无依赖），未安装 `@deepseek-ai/schemastery` 做真实默认值解析/校验；也未启动 DSH Host 或宿主 configEditor，因此 `getSettings/updateSettings` 的 `configEditor.edit` 热生效路径未实机复验。
- 新模块在发行 AST 中使未分类节点数 308→309；按约束未修改 `architecture-boundaries.mjs` classified 台账，后续由 T01 分类分支决定其分层（预期 runtime-config 常量模块）。
- 既有缺口 `asyncTaskAgentPreset` 未修复（需同时更新宿主校验、客户端 schema 与可能网关契约）；`PENDING` 4 键与 `client.js` 常量副本仍在，属于后续独立候选。
- 仅本机 Windows Node 22 结果；未执行 CI（推送后由 CI 复核 Windows Node 24）、未做真实 QQ/Host/设置页保存与热重载、未部署/未合并。

## 6. 复现命令

```bash
cd "D:/WB/Temp/2026-12-30-00-11-52/wt-cfgfix"
node scripts/check-all.mjs

# 依赖未装时（本机 npm 需在子目录安装）：
(cd scripts/ast-audit && npm install --ignore-scripts --no-audit --no-fund --package-lock=false)
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives D:/WB/Temp/2026-12-30-00-11-52/local-archives
node --test test/onebot-config-schema.test.mjs
```
