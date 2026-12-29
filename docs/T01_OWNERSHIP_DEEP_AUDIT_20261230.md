# T01 状态唯一写入者与配置唯一来源深化审查（2026-12-30）

> 分支：`codex/t01-arch-audit-p2-20261230`；基线 `c35dc88fb32d55c561ee4af9accfb380b756acf9`。
> 范围：对 [T01 架构审计](T01_ARCHITECTURE_AUDIT_20261230.md) §2/§3 中“尚未证明唯一写入/唯一来源”的具体项做调用链核查；补充 QQ 与 Life 配置 schema/默认值差异清单。
> 证据边界：全部为 pinned 最终发行源码（Life 2.8.7 / OneBot 0.12.1 / shared）静态阅读与 AST 调用者核对，**未执行真实 Host、真实 QQ/B站/模型、未做文件系统并发/崩溃实验**；行号指向 pinned 最终源码。本分支不改运行时业务代码、overlay、补丁、锁定设计或配置默认值，不实施任何存储/配置重构。

## 0. 结论摘要

| 项 | 运行期写入结构 | 唯一性结论（静态） |
|---|---|---|
| `config.json` | 4 条运行期写入路径（启动迁移、首装引导、owner 轮询一次性迁移、面板/HTTP 保存 `persistCfg→saveCfg`）+ 2 条离线恢复/回退写入（`cold-state-snapshot.mjs`）；另有完整冷快照整树替换 | **未证明唯一写入**。无跨模块统一写入口：`legacy-video-report-retirement` 与首装引导不走 `state.writeLocalConfig`；`state.mjs` 写入无锁；有效配置还叠加 host 设置、`local-override.json` 与 `accounts/<uid>/social-grants.json` 覆盖层 |
| `character-identity.json` | 运行期仅 `account-binding.mjs` 首次创建（存在即校验、不覆盖）；离线便携恢复由 `cold-state-snapshot.mjs` 直接重写 | **运行期创建单入口**；整体并非单写入者（离线恢复绕过账本模块） |
| `account-binding.json` | 运行期仅 `account-binding.mjs`（`atomic` 临时文件+rename）；离线便携恢复 `cold-state-snapshot.mjs:1026` 直接写入 | 运行期单模块；离线恢复为第二写入者且绕过账本校验 |
| `owner-dm-agent.json` 等 6 个 transport 状态 | 各自由所属模块写；`account-binding.mjs:120-127` 在首次 generation=1 启动时把根目录旧文件 `renameSync` 迁入 `accounts/<uid>/runtime` | 单文件单模块写入基本成立；“主人 DM 状态”分散在 6 个文件/6 个写入模块，非单一状态所有者 |
| `bili_credential.json` | `account-binding.activate/logout` 为 JS 受控路径；**Python MCP `bili_login_check` 也直接 `os.replace` 写同一文件**；离线恢复第三处写入 | **未证明唯一写入**（Python 登录工具绕过待确认绑定/核验状态机；本轮未验证其在生产工具面是否可达） |
| `autonomous-planner.json` | `autonomous-planner.mjs` 4 处 `save` 与 `life-willingness.mjs:149-176` 均在同一 `withPlannerLedgerLock` 下写入 | 锁内串行成立，但**两个模块各自实现读写/迁移逻辑**，非单一写入模块；读-改-写 schema 规则重复 |
| QQ 配置 | `lib/index.js` zod `Config`（136 顶层键）与 `settings-remote.js` `SCHEMA_DEFAULTS/ALL_KEYS`（88 键）双份维护 | 53 个 zod 键不在 `ALL_KEYS`（设置页拒绝/不可见）；5 个 `ALL_KEYS` 键不在 zod（其中 4 个 PENDING，1 个 `memberTools` 为嵌套扁平化）；`SETTINGS_GROUPS` 还含未进 `ALL_KEYS` 的 `asyncTaskAgentPreset` |
| Life 配置 | `index.js:1020 DEFAULTS` + `config-precedence.mjs` + `life-settings-control.mjs` + 配额/联系/模型/推荐常量 + 账号授权覆盖层 | 定义分散在多模块与共享常量：部分默认值复用常量，部分硬编码；`account-social-grants.mjs` 自带 16 键默认表并覆盖 `config.json`；无单一 schema 校验入口 |

## 1. `config.json` 调用链与互斥性

### 1.1 运行期写入者（按启动/运行顺序）

| # | 入口 | 写入条件 | 写入机制 | 证据 |
|---|---|---|---|---|
| W1 | `retireVideoReportConfig`（由 `index.js` 启动时无条件调用） | `saved._videoReportRetired !== 1` 且 `saved/host` 含旧字段 `dmMode` 或 `dmUid`；删除两字段、过滤 `_set`、写 `_videoReportRetired:1` | `readLocalConfig` 校验 → `config.json.<pid>.tmp` `wx` `0o600` → `renameSync`；**不经 `writeLocalConfig`，无文件锁** | `dsh-dafeiyu-life/index.js:1047`；`dsh-dafeiyu-life/lib/legacy-video-report-retirement.mjs:8-35`（尤其 `:23-35`）；`dm-autoreply.mjs` 不参与 |
| W2 | 首装引导写入 | `!legacyInstall && !existsSync(cfgFile)`（`legacyInstall` 由 `config.json` 是否存在或家目录非空判定 `index.js:777`） | `writeFileSync(cfgFile, JSON, {flag:'wx',mode:0o600})` 直接写整份 `DEFAULTS + visionMode + _set:[]`；**首装独有，`wx` 天然不与已存在文件覆盖** | `dsh-dafeiyu-life/index.js:777,1052` |
| W3 | `ownerPollUpgrade` 一次性迁移 | `beforeOwnerPollUpgrade._ownerPollDefault120 !== 1` 且 `ownerPollUpgrade` 返回非空（总是返回带标记的新对象，内容可能仅加标记；`dmOwnerPollSeconds<120` 时改为 120 并补 `_set`） | `writeLocalConfig(cfgFile, ownerPollMigration)` → `readLocalConfig` + `writeJson`（`randomUUID().tmp` + `wx` + `renameSync`） | `dsh-dafeiyu-life/index.js:1409-1413`；`dsh-dafeiyu-life/lib/dm-autoreply.mjs:29-37`；`dsh-dafeiyu-life/lib/state.mjs:41-56` |
| W4 | `persistCfg → saveCfg`（面板/HTTP 保存的“唯一入口”声明） | 任何设置保存；`saveCfg` 校验 `readLocalConfig` 后写入；`persistCfg` 另做范围钳制、旧字段断言、`quotaPreset` 归一、回读校验 | `scopedSocialGrants.saveExplicit(patch)` 先写账号覆盖文件 → 遍历 `patch` 键加入 `touchedKeys` → `writeLocalConfig(cfgFile,{...next,_videoReportRetired:1,_ownerPollDefault80:1,_ownerPollDefault120:1,_set:[...touchedKeys]})` → `Object.assign(cfg,next)`；随后 `saveCfgHost`（可选宿主镜像）与 `markOverride`（写 `local-override.json`） | `dsh-dafeiyu-life/index.js:2072-2086`（`saveCfg`）、`:2124-2164`（`persistCfg`，`saveCfg` 调用 `:2146`，宿主镜像 `:2150`，`markOverride` `:2162`）、`:954-959`（`local-override.json` 写） |
| W4b | `MIG_200` | `.mig-2.0.0` 标记不存在且 `config.json` 的 `dmWatchMinutes===5` 且 `dmReplyPerDay===3`；调用 `persistCfg({dmWatchMinutes:5,dmReplyPerDay:0})`；无论是否迁移都会写 `.mig-2.0.0` 标记 | 复用 W4；写入为异步 fire-and-forget | `dsh-dafeiyu-life/index.js:2177-2193` |

说明：`persistCfg` 的注释称“落配置的唯一入口”（`index.js:2120`），但该声明只覆盖面板/HTTP 路径，不覆盖 W1/W2/W3 与离线恢复。

### 1.2 离线写入者（停机/恢复事务）

| 入口 | 写入条件 | 写入内容/机制 | 证据 |
|---|---|---|---|
| 便携灾难恢复（内存回退） | 必须 `stoppedConfirmed` 且 `confirm==='OVERWRITE_PORTABLE_DSH_STATE'`；`stopped` 检测 + 冷恢复栅栏 + `assertColdRestoreClear` | 暂存 `config.json` 设 `masterEnabled:false` 并把 `masterEnabled` 并入 `_set`，写 stage 后随目录切换 | `dsh-dafeiyu-life/lib/cold-state-snapshot.mjs:840-890`（`:875` 组 JSON，`:887-888` 写暂存配置） |
| 便携灾难恢复（业务/记忆覆盖） | 同上；`put` 为 `flag:'wx'` | `nextConfig={...plan.config,...preservedConfig}`（本机运行路径键保留自当前 `config.json`），写 `{...nextConfig,_videoReportRetired:1,_set:Object.keys(nextConfig)}` | `dsh-dafeiyu-life/lib/cold-state-snapshot.mjs:281`（保留键）、`:992-994`、`:1005`、`:1031-1034` |
| 完整冷快照恢复 | 必须 `RESTORE_FULL_DSH_STATE` + 停机确认；分层根拒绝整根快照 | 不是按文件重写 `config.json`，而是 `copyTree` 复制整棵快照 payload（含 `config.json`）后目录级 `renameSync` 切换 | `dsh-dafeiyu-life/lib/cold-state-snapshot.mjs:60-67`（`copyTree`）、`:115-136`、`:140-171`、`:673-707` |

调用入口：`index.js:744` 启动前 `assertMigrationStartupSafe` 阻止迁移中启动；管理/离线维护入口为 `index.js:10083,10094`（仅排队/取消）以及 `tools/cold-maintenance.mjs`/`lib/cold-maintenance.mjs`（恢复分支 `cold-maintenance.mjs:27,45`）。便携恢复/迁移队列均在 `offlineReservationLock` 与 job 锁下互斥（`storage-migration-queue.mjs:110-112`、`portable-disaster-queue.mjs:292-295`）。

### 1.3 前次清单中“可能写 config.json”的核对与更正

| 模块 | 实际行为 | 证据 |
|---|---|---|
| `vision-environment-maintenance.mjs` | **只读** `config.json` 计算摘要用于候选保护；写入动作仅 `renameSync` 隔离 `.vision-env-*` 目录 | `lib/vision-environment-maintenance.mjs:19`（`configSnapshot`）、`:67-96`（仅 `move=renameSync`）；无 `config.json` 写调用 |
| `storage-migration-queue.mjs` | **只读** `config.json` 取 `pythonPath`/`visionPythonPath`；自身只写迁移 job 与取消凭据 | `lib/storage-migration-queue.mjs:194`；写调用 `:52-60` 仅 `NAME`/`CANCEL_NAME` |
| `storage-life-retained.mjs` | 不读写 `config.json`；只写生活旧副本清理 journal `.dafeiyu-life-cleanup-v1.json` 并重命名目录 | `lib/storage-life-retained.mjs:7,147-161` |
| `storage-life-return-evidence.mjs`、`storage-migration-maintenance-state.mjs`、`storage-layout.mjs`、`storage-large-data-v2.mjs`、`storage-location.mjs` | 分别只写各自证据/租约/布局/大型数据/位置指针文件（`.dafeiyu-life-return-evidence-v1.json`、`.dafeiyu-migration-maintenance-v1.json`、`storage-layout-v1.json`/`.dafeiyu-storage-domain-v1.json`、`storage-large-data-v2.json`、`.bili-duty-location-v1.json`），不写 `config.json` | `storage-life-return-evidence.mjs:21-26`；`storage-migration-maintenance-state.mjs`；`storage-layout.mjs:334-349,532-594`；`storage-large-data-v2.mjs:224-234`；`storage-location.mjs:125-138` |

### 1.4 互斥与并发结论

- 进程内：`state.writeLocalConfig`（`readLocalConfig` + 同步 `writeJson`）与 W1 的同步 `writeFileSync+renameSync` 都在单线程同步段内完成，不会在单次函数中间被另一保存打断；但 `persistCfg` 是 `async`，`saveCfg` 与 `saveCfgHost`/`markOverride`/回读不是同一事务，宿主镜像失败或并发修改时依赖回读与 `local-override` 补偿（`index.js:2150-2163`）。
- 跨进程：`config.json` 写入**没有** `withDurableFileLock` 或前述 `autonomous-planner-ledger.lock` 类互斥；依赖“同一数据家只有一个活跃插件实例”（`shared-instance.mjs`，`index.js:714` 附近）与离线维护的停机断言/离线预约锁间接排斥。崩溃窗口：`writeLocalConfig` 临时文件在 `finally rmSync` 清理，`renameSync` 原子替换；W1 失败会清理临时文件并抛错；W2 `wx` 不会覆盖已有文件。
- 因此：**运行期同进程内各路径对单次写入具备原子性，但不存在单一写入口和统一文件锁；多进程互斥为间接约束（单实例租约 + 离线停机检查），未经实机并发/崩溃验证。**

## 2. `character-identity.json`、`account-binding.json` 与 `owner-dm-agent.json` 等

### 2.1 `character-identity.json`

- 创建/校验：`dsh-dafeiyu-life/lib/account-binding.mjs:53,65,75-79`。仅当文件不存在时生成 `{version:1,id:db?.characterId||randomUUID(),createdAt}` 并 `atomic(characterFile)`（`:26-30`：临时文件 `wx 0o600` → `renameSync` → `chmod 0o600`）；已存在时校验 `version===1` 与 UUID 形状，损坏直接抛错停止，不重建、不自动迁移。
- 离线重写：便携恢复 `cold-state-snapshot.mjs:1025` `put('character-identity.json', ...)` 直接写入；完整冷快照恢复整树替换。
- 只读方：`data-backup.mjs`（`:48,59,157,231,288,291,430-441,469,491,604,606,636,663,681,702` 均为备份/校验/预览读取）、`backup-rotation.mjs:36`、`memory-files-backup.mjs:287`、`portable-disaster-queue.mjs:43`、`index.js:12243`。
- 结论：运行期只有一个创建入口且不会更新；离线恢复绕过 `account-binding` 校验直接覆盖。**“运行期单写、全局多写（含离线）”。**

### 2.2 `account-binding.json`

- 文件与状态：`account-binding.mjs:12`（`FILE='account-binding.json'`）、`:51`（`ledgerFile`）。
- 写入：`:79` 字符文件创建、`:89` 首次账本创建、`:91` `save=()=>atomic(ledgerFile,db)`；`save` 调用点位于 `activate`（`:181` 附近切换 UID）、`verifyCurrent`（用户名回写）、`logout`（`:185-190` 先 `db.reviewRequired=true;save()` 再删凭据）、`acknowledgeRestart`、`resume`。`atomic` 见 `:26-30`，`read` 对损坏账本抛错（`:22-25`）。
- 离线写入：便携恢复 `cold-state-snapshot.mjs:1026` 直接生成 `account-binding.json`（`reviewRequired:true`、`legacySocialGrantImportDisabled:true`、`reviewRequired` 维持），不经过 `account-binding` 模块校验/锁；随后 `:1027` 写各账号 `life-account-scope.json`。完整冷快照恢复整树替换。
- 结论：运行期单模块写入；离线恢复是第二写入者。

### 2.3 `owner-dm-agent.json` 与同组 transport 状态

- `owner-dm-agent.json`：`owner-dm-agent.mjs:136-151` 内部 `writeFile`（先读盘合并 `confirmed-followup` 历史、截断、`<file>.<pid>.<uuid>.tmp` → `renameSync`）；文件路径 `:155`；写入调用点 `:167,179,208,212,553,590,598,623,663,695,701`。`dataDir` 由 `index.js:4889` 传入 `accountRuntimeDir`（`index.js:784` `accountBinding.runtimeDir()`），即新布局下实际路径为 `accounts/<uid>/runtime/owner-dm-agent.json`。
- 迁移：`account-binding.mjs:13-17` `TRANSPORT_FILES` 列 6 个文件（`dm-autoreply-state.json`、`owner-dm-agent.json`、`owner-dm-actions.json`、`owner-todo-followups.json`、`owner-comment-agent.json`、`comment-interact-state.json`）；`:120-127` 在 `generation===1 && legacyUid===uid` 且目标不存在时对根目录旧文件 `renameSync(from,to)`（只搬一次；已存在副本不覆盖，根目录残留不信任）。
- 同组文件各自写入者：
  - `owner-dm-actions.json`：`owner-dm-actions.mjs:30`，写 `:25-27`（`<pid>.tmp` + rename，无锁）；`claim` 在外部动作前落盘 `:43`。
  - `dm-autoreply-state.json`：`dm-autoreply.mjs:193`，异步 `writeFile/rename` 于 `:330` 附近，带锁文件逻辑 `:368`。
  - `owner-comment-agent.json`：`owner-comment-agent.mjs:10,20`（`<pid>.<uuid>.tmp` + rename）。
  - `owner-todo-followups.json`：由 `life-plan-store.mjs` 在 `.owner-todos-write.lock` 下写（前次审计已列，见 `life-plan-store.mjs` 导出 `FOLLOWUP_FILE/writeLifeFollowupLedger`）。
  - `comment-interact-state.json`：`comment-interact.mjs:107,163`（`<pid>.tmp` + rename，异步锁 `:165`）。
- 结论：每个单文件在运行期由单一模块写入（`owner-todo-followups.json` 经 `life-plan-store` 单入口）；但“主人 DM/评论状态”分布于 6 个文件、6 个写入模块，`account-binding` 仅以文件名清单做一次性搬迁协调，不拥有其内容校验或写入；跨模块原子性不存在（例如 `owner-dm-agent` 与 `owner-dm-actions` 分别写不同文件，无共同事务）。

## 3. `bili_credential.json`

| 写入路径 | 条件/校验 | 机制 | 证据 |
|---|---|---|---|
| JS 受控切换（设计路径） | 扫码后只 `stage` 到 `account-login-pending.json`；`activate` 需 `assertIdle`、待确认 UID 与在线 `verifier` 一致、pending 文件摘要未变，随后先写旧账号封存与新账号封存 `accounts/<uid>/credential.json`，再原子替换 `bili_credential.json`，最后 `save()` 账本并 `cancel()` 删除 pending | `atomic(credFile, safeCredential(staged))` + `hardenPerms`；`atomic` 为临时文件 `wx 0o600` → rename → `chmod` | `account-binding.mjs:132-134`（stage）、`:146-181`（activate，`:161-163` 写封存与当前凭据）、`:183-190`（logout：先 `reviewRequired` 落账本再删封存与当前凭据） |
| 离线便携恢复 | 停机确认 + 恢复事务；`localLogin` 为恢复前抓取的本机凭据 | `put('bili_credential.json'...)` 或写入 `accounts/<chosenUid>/credential.json`；无 chosenUid 时写 `account-login-pending.json`；均 `hardenPerms` | `cold-state-snapshot.mjs:1036-1037` |
| **Python MCP 登录工具** | 调用 `bili_login` 生成二维码，`bili_login_check` 轮询到 `QrCodeLoginEvents.DONE` 即保存凭据 | `CRED_FILE = Path(__file__).parent/'bili_credential.json'`；写 `bili_credential.json.tmp` 后 `os.replace(tmp, CRED_FILE)`；**不写 `account-login-pending.json`、不更新 `account-binding.json`、不经过 `account-binding.stage/activate`、不设 `restartRequired/reviewRequired`** | `dsh-dafeiyu-life/vendor/bilibili-mcp/mcp_server.py:105,550-601,601-666`（`:658-666` 写入）；读取 `:514-522` |
| 死代码/未调用导出 | `login.mjs` 的 `saveCredential` 在 pinned JS 内无调用者（`index.js` 仅导入 `loginStart/loginPoll/renderQrPng`） | 直接 `writeFileSync`（非原子、非临时文件） | `dsh-dafeiyu-life/lib/login.mjs:96-105`；`index.js:116` |

- 只读方：`dm.mjs:23`、`uid.mjs:12`、`verify.mjs:43`、`first-start.mjs`（凭据摘要）、`cold-state-snapshot.mjs:343`、Python `read_action_gate.py:191`、`shared_read_budget.py:102`。
- 结论：**JS 侧受控路径为 `account-binding` 单模块，但 Python `mcp_server.py` 仍可直接改写同一 `bili_credential.json` 并绕过待确认/重启复核状态机**；该 Python 工具是否在当前运行期 MCP 工具面可达、是否有上层封禁，本次未做运行时验证（属“未验证”）。静态证据足以判定“`bili_credential.json` 唯一写入者未证明”。按任务要求不在本分支实施认证/存储重构，仅登记为候选风险（关联 T03 账号边界复验）。

## 4. `autonomous-planner.json`

- 文件性质：全局（数据根）共享的每日模型调用预算/状态账本，非账号作用域历史；诊断行按 `accountTag` 标记载荷（`autonomous-planner.mjs:500-505` 注释；`FILE` 定义 `:54`，上限 128KB）。
- 写入者 1：`autonomous-planner.mjs`
  - `save(dir,d)` `:84-88`：`<FILE>.<pid>.tmp` → `writeFileSync(mode 0o600)` → `renameSync`；超 128KB 抛错保留原件。
  - 全部 `save` 调用：`:526`（`reserveCalls` 内）、`:549`（`refundUnstartedModelCall` 内）、`:560`（`persistStatus` 内）、`:3806`（`clearModelBackoff` 内），均在 `withPlannerLedgerLock(dataDir, ...)` 回调内（`:516,538,553,3798`）。
- 写入者 2：`life-willingness.mjs`
  - `reserveCall` `:149-177` 在 `withPlannerLedgerLock(dataDir,...)` 内读取同一路径 `join(dataDir,'autonomous-planner.json')`（`:150`），自行复制行结构校验/日切换/`willingnessRuns` 计数/旧版 `willingnessBillingVersion` 迁移逻辑，写 `<path>.<pid>.willingness.tmp` 后 rename（`:175-176`）。
- 锁：`withPlannerLedgerLock`（`life-planner-atomic.mjs:95-96`）使用目录锁 `autonomous-planner-ledger.lock`（`claim` `:70-81`；锁名白名单 `:15`），同一数据根串行化两个模块的写入；崩溃锁保留需离线恢复，不按时间自动释放。
- 结论：**写入经同一锁串行（防并发丢失更新的静态结构成立），但并非单一写入模块/schema 所有者**：`life-willingness` 复制了 planner 的行校验、默认值与迁移逻辑（两处 `willingnessBillingVersion` 迁移代码），后续字段演化存在漂移风险。备份侧 `memory-files-backup.mjs:285` 只读打包；完整冷快照恢复可整树覆盖。建议候选：由 planner 暴露受锁的 `reserveWillingnessCall` 端口，移除 `life-willingness` 直接读写（本轮未实施）。

## 5. 配置唯一来源深化：QQ OneBot

### 5.1 两份键表/默认值来源

- 运行期 schema：`dsh-onebot-qq/lib/index.js` `export const Config = z.object({...})`（`:94` 起）。按顶层字段解析共 **136** 个键（含已弃用 `maxImageBytes`/`imageMaxSize`/`maxInboundFileBytes`、嵌套 `permissions.memberTools`、`segments`、`notices`）。
- 设置页/远程服务：`dsh-onebot-qq/lib/settings-remote.js` `SCHEMA_DEFAULTS`（`:86`）、`ALL_KEYS`（`:277`）、`SETTINGS_GROUPS`（`:67` 起）、`NOTICE_KEYS`（`:208`）、`PENDING_SCHEMA_KEYS`（`:211`）、`SECRET_KEYS`（`:213`）。`ALL_KEYS` 实际 **88** 键（注释仍称“71 键/70 键”，为过期注释：`SETTINGS_GROUPS` 分组清单 `87` 键 + `notices` + `chatIdleEvictDays`，另分组含 `asyncTaskAgentPreset` 未进 `ALL_KEYS`）。
- `effectiveConfig` 读取宿主条目原始 config，以 `SCHEMA_DEFAULTS` 为默认值合并；只对 `memberTools` 做 `raw.permissions.memberTools` 降层（`settings-remote.js:370-381`）。`updateSettings` 仅接受 `ALL_KEYS` 且未知键整单拒绝（`:401-469`）。

### 5.2 差异清单（静态解析 + 实际导入模块导出核对）

1. **zod 有、`ALL_KEYS` 无（53 键，设置页无法读取/保存，经 Remote 提交会被当未知键拒绝）**：
   `reconnectMaxAttempts`, `groupFollowupWindowSeconds`, `groupTopicContextEnabled`, `groupTopicMaxMessages`, `groupTopicMaxChars`, `groupTopicGapMinutes`, `groupTopicMaxAgeMinutes`, `groupImageVisionEnabled`, `groupImageVisionMaxPerMessage`, `groupImageVisionPerMinute`, `groupStickerEnabled`, `groupStickerCatalogFile`, `groupStickerMaxPerReply`, `groupStickerMaxPrompt`, `lifeOwnerQQ`, `taskReceiptEnabled`, `streamFirstReplyEnabled`, `streamFirstReplyMaxChars`, `asyncTasksEnabled`, `asyncTasksMaxConcurrent`, `asyncTasksMaxQueued`, `asyncTasksTimeoutMs`, `asyncTasksMaxPromptChars`, `asyncTasksMaxResultChars`, `groupSendRecoveryEnabled`, `groupSendRecoveryDelaysMs`, `groupSendRecoveryHistoryCount`, `groupSendRecoveryProbeTimeoutMs`, `groupBackoffDefaultMs`, `groupSendErrorBackoffMs`, `groupBackoffMaxMs`, `segments`, `mediaDir`, `tempTtlHours`, `maxImageBytes`（deprecated）, `imageMaxSize`（deprecated）, `sttTimeoutMs`, `monoFamilies`, `asyncTaskAgentPreset`, `agentPresetGroup`, `permissions`, `sessionAutoRecover`, `chatTailsEnabled`, `maxInboundFileBytes`（deprecated）, `fileRefRoots`, `allowCidrs`, `dedupWindowSeconds`, `actionRatePerMinute`, `actionRatePerDay`, `outboundDefenseEnabled`, `asideOnlySilentEnabled`, `traceLevel`, `injectIntervalMs`。
   其中 `lifeOwnerQQ`（主人私有记忆绑定身份）、`permissions`（嵌套对象）属于安全/结构关键键；旧别名 `maxImageBytes`/`imageMaxSize`/`maxInboundFileBytes` 只由 `index.js:445 resolveDeprecatedConfig` 消费但不进设置白名单。
2. **`ALL_KEYS` 有、zod 顶层无（5 键）**：
   - `PENDING_SCHEMA_KEYS` 的 4 键：`forceSessionId`, `newSessionGreeting`, `firstMessageAsUser`, `textImageEnabled`（`settings-remote.js:211`；`SCHEMA_DEFAULTS` 中分别有默认值 `''/true/true/true`；zod schema 未定义，宿主 schemastery 是否接受/保留依赖宿主行为，未实机验证）。
   - `memberTools`：`ALL_KEYS` 为扁平键，zod 中为 `permissions.memberTools`（默认 `'none'`）；`settings-remote.js:526-541` 写入侧重组 `permissions` 对象。
3. **分组与键表不一致**：`SETTINGS_GROUPS.session` 含 `asyncTaskAgentPreset`，但该键不在 `ALL_KEYS`（也不在 zod 顶层）；`chatIdleEvictDays` 与 `notices` 在 `ALL_KEYS`/`SCHEMA_DEFAULTS` 但不在任何分组（`SETTINGS_GROUPS` 87 键、`ALL_KEYS` 88 键）。前端按分组渲染时 `asyncTaskAgentPreset` 快照值可取（`effectiveConfig` 只遍历 `ALL_KEYS`，故实际快照不含该键，界面该控件无快照值）、且不能被 `updateSettings` 保存。
4. **默认值差异（共有键）**：按 zod `.default(...)` 与 `SCHEMA_DEFAULTS` 逐键比较，共有键未发现值不一致；别名映射核对：`OUTBOUND_IMAGE_MAX_BYTES=IMAGE_MAX_BYTES`（`index.js:91-92`）与 `SCHEMA_DEFAULTS.outboundImageMaxBytes=8*1024*1024` 一致，`INBOUND_IMAGE_MAX_PX=2048`、`VOICE_MAX_BYTES`/`MEDIA_MAX_BYTES`/`INBOUND_FILE_MAX_BYTES` 与设置表一致；`napcatApiAllow` 默认 15 项与 `DEFAULT_NAPCAT_API_ALLOW` 同源（`index.js` 引用常量）。
5. **`notices` 默认值**：zod `notices` 为 5 键（`steerAccepted/queue/answerAccepted/deferredTimeout/rateLimited`）各 `.default(true)` 且对象 `.default({})`（`index.js:245-258`）；`SCHEMA_DEFAULTS.notices` 同样 5 键全 `true`、`NOTICE_KEYS` 同 5 键（`settings-remote.js:208,203`）；`settings-remote` 编辑通道允许 5 键 `boolean|string` 增量写入（`:449-456`），未提及子键由宿主 schemastery 补默认。两边键集/默认值**一致**；差异在于 `notices.js` 把 `true/未设` 解释为默认文案、`false/""` 为不发、非空字符串为自定义文案（`dsh-onebot-qq/lib/notices.js:1-21`），该语义只由渠道消费，不在 schema 层校验字符串长度/内容。
6. **写路径**：`settings-remote.js` 经宿主 `configEditor.edit` 写 profile patch（`settings-remote.js:34-44` 注释与 `requireConfigEditor`），`index.js` 只读 `Config` 不写 profile；因此 QQ 运行期存在“zod schema”与“设置页键表”两套并行真源，**不满足唯一 schema**；若宿主只按 zod/schemastery 校验，PENDING 4 键的保存结果需实测确认（未验证）。

## 6. 配置唯一来源深化：Life

### 6.1 层次关系

- **`DEFAULTS`**：`dsh-dafeiyu-life/index.js:1020-1044`（`const DEFAULTS = {...}`，约 200 项）；`normalizeHostConfig(source, base)` 用 `base` 的键集合和值类型裁剪宿主/本地值（`config-precedence.mjs:9-27`），即 `DEFAULTS` 同时充当默认值表和字段白名单/类型表，而非独立 schema（无枚举/范围校验；范围由 `clampPatch`/各模块校验）。
- **取值优先级**：`loadCfg()`（`index.js:1342-1405`）：
  1. 宿主描述行 `row.value`（拿不到退回挂载时 `config`）按 `DEFAULTS` 归一；
  2. `saved`（`config.json`）按旧安装/新安装默认集归一；
  3. `touchedKeys` 来源：`config.json._set`（若存在）或旧版“与 DEFAULTS 不同”推断（`index.js:1288-1292`），加 `local-override.json` 的键、`pythonPath`、以及“saved 与 DEFAULTS 不同”的键（`index.js:1380-1389`）；
  4. `resolveConfigPrecedence`（`config-precedence.mjs:38-50`）：`touched` 且 `saved` 有该键 → 用 `saved`；否则若 `user[key] !== undefined` → 用宿主用户层 `user[key]`；否则保留宿主归一值；
  5. 之后 `retireLegacyVisionMode` 强制修正 `visionFrames/visionBoardTiles/visionLocalThinking/visionMode`（`index.js:1319-1332`）、`clampPatch` 范围钳制、`ownerPollUpgrade` 兼容提升（`:1409-1413`）、`applySharedPersona` 用共享人设文件覆盖 `personaPrompt/characterLore`（`:1333-1341`）、`scopedSocialGrants.effective(loadCfg())` 用账号覆盖文件覆盖 16 个社交授权/名册键（`index.js:1415`）。
- **`life-settings-control.mjs`**：`FIELDS` 12 项（`:32-35`）是生活设置 v2 的受管字段集合（`masterEnabled/lifeAgentMode/peakValley/autonomousPlannerEnabled/autonomousPlannerMinutes/autonomousPlannerDailyLimit/autonomousPlannerStartHour/autonomousPlannerEndHour/autonomousPlannerActivityWindows/videoAgentMinIntervalMinutes/videoAgentReadTargetPerRound/videoAgentPickTargetPerRound`）；`PACE`（`:9-14`）与 `LEGACY_PACE`（`:17-28`）给出节奏预设数值，`DEFAULT_LIFE_PACE=PACE.natural`（`:15`）。`DEFAULTS` 直接引用 `DEFAULT_LIFE_PACE.*`（`index.js:1022,1038`），`planLifeSettingsV2` 校验后输出补丁，最终仍经 `persistCfg` 写回同一 `config.json`；`life-settings-control` 自身不写盘、不是第二份配置源，但其 `PACE/LEGACY_PACE` 与 `life-quota-policy`、`quick-setup-options`、`recommended-experience-settings`、`quota-preset` 各自维护数值集合，需保持同步。
- **可复用常量引用**：`DEFAULTS` 复用 `RECOMMENDED_EXPERIENCE_GROUPS`（`mainSessionReflection*`、`mainSessionMemoryHalfLifeDays/Threshold/MaxItems/MaxChars/FactsMax`、`mainSessionMemoryCandidates/SearchDailyLimit`）、`DEFAULT_LIFE_PACE`、`DEFAULT_PERSONA_PROMPT` 等（`index.js:1022,1038-1040`）。

### 6.2 分散/重复来源清单（静态证据）

| 项 | 证据 | 风险/说明 |
|---|---|---|
| 硬编码默认值与常量表并存 | `DEFAULTS` 中 `dmReplyPerDay:200` 与 `QUOTA_PRESETS.natural.dmReplyPerDay` 同值；`dmContextMessages:40` 同 `RECOMMENDED_EXPERIENCE_GROUPS.dmContext`；`dmWatchMinutes:5`、`commentDailyLimit:500`、`visionFrames:24`、`visionBoardTiles:12` 等为字面量，其中部分与页面钳制/常量重复 | 修改一处需人工同步多处；`quotaPreset` 校验依赖 `QUOTA_PRESETS` 数值与 `DEFAULTS` 一致（`quota-preset.mjs:3-23`） |
| 旧安装默认集另立 | `legacyExperienceDefaults` 与 `legacySocialRecommendationDefaults`（`index.js:930-943`），用于 `savedCfg` 旧安装分支；与 `DEFAULTS` 中同名键的新装默认不同（如 `autonomousPlannerEnabled` 新装 true / 旧装缺省 false，`autonomousPlannerMinutes` 新装 15 / 旧装缺省 30） | 有明确兼容意图，但“同一键两套默认值”依赖 `legacyInstall` 判定；首启前 `config.json` 是否存在的判定在 `index.js:777` |
| 账号社交授权覆盖层 | `account-social-grants.mjs:12-33` 自带 16 键 `KEYS` 与 `DEFAULTS`（其中多项默认 `false`，与 `index.js DEFAULTS` 中 `true` 不同）；`effective()` 用 `accounts/<uid>/social-grants.json` 覆盖 `loadCfg()` 结果（`index.js:1266,1415,2060`）；`saveCfg` 调用 `saveExplicit(patch)` 同时写 `config.json` 与账号文件（`index.js:2074-2078`） | 16 个社交授权/联系人键存在两份持久化，运行期以账号文件覆盖层为准，但 `config.json` 仍保留同名键；`legacyOriginalAccount` generation=1 时会把旧全局值写入账号文件。属于配置双写候选，未在本轮修复 |
| `local-override.json` 第三优先级载体 | `index.js:954-959` 写、`loadCfg` `:1374-1389` 读入 `touched`，`persistCfg` 每次成功保存后 `markOverride(Object.keys(clean), true)`（`:2162`） | 本就为补偿宿主镜像失败而设，导致“插件面板保存后本地 config 永远优先于宿主设置”；与 `config.json._set` 功能重叠，两处需同时清理才能恢复宿主优先 |
| 生活设置 v2 默认与旧字段 | `life-settings-control.mjs:9-28` `PACE/LEGACY_PACE`；`DEFAULTS` 同时保留 `peakValley:false`、`peakWindows` 等退役字段（`index.js` 约 :1036 末段）；`legacyVideoTimerAllowed=()=>false`、`assertLegacyVideoPatchCompatible`（`:80-95`） | 退役字段仍在 `DEFAULTS` 与配置中可读，运行期强制不生效；`RETIRED` 字段与活动设置同表，需防被旧页面写回（由断言拒绝 `peakValley:true` 与部分 Life 调度字段变更） |
| 通知/消息默认 | Life 侧无与 QQ `notices` 对等的通用通知文案 schema；`DEFAULTS` 中相关键为 `ownerDmSilenceFollowupEnabled:true` 等布尔开关；QQ `notices` 见 §5.2(5) | 两侧独立，非同一配置域 |
| `config.json` 与布局/迁移指针 | `DEFAULTS` 不含 `storage-layout-v1.json`、`.bili-duty-location-v1.json`、`storage-large-data-v2.json` 等；这些是独立指针（`storage-layout.mjs:14-15`、`storage-location.mjs:13`、`storage-large-data-v2.mjs`） | `storage-migration-queue.mjs:194` 仍从 `config.json` 读取 `pythonPath` 作为迁移探针解释器，迁移后依赖保留键逻辑（`cold-state-snapshot.mjs:281`） |

### 6.3 结论

- Life 有效配置 = `DEFAULTS`（含共享常量 + 硬编码）← 宿主设置行/挂载配置 ← `config.json`（`_set`/本地 diff 判触碰）← `local-override.json` ← 退役字段强制修正 ← 共享人设文件 ← `accounts/<uid>/social-grants.json`。链路多处但每步有明确函数；**唯一 schema/校验入口不成立**（`DEFAULTS` 兼作类型表、范围由 `clampPatch`/各模块分散校验，社交授权另有一份 `KEYS/DEFAULTS` 与覆盖层）。所有候选仅记录，未改动默认值或运行时。

## 7. 与迁移台账/未验证事项

- 建议后续任务（未实施，仅登记）：
  1. 存储维护/恢复写入者：离线恢复与运行期写入统一经单一存储状态端口（与 SCC A/B 拆分一并评估），避免 `account-binding`/`character-identity` 被离线恢复绕过校验；
  2. 凭据：核对 Python `bili_login` 是否应禁用或改走 `account-binding` 待确认流程（T03 账号边界复验项）；
  3. 规划器：`life-willingness` 改用 `autonomous-planner` 受锁端口，删除重复行校验/迁移；
  4. 配置：以唯一 schema 生成 QQ 设置键表/默认值；Life 将 16 个社交授权键迁出 `config.json` 或明确唯一覆盖层；默认值常量统一（由并行配置负责人评估低风险候选）。
- **未验证**：未运行真实 Host 启动/停机/崩溃，未实测 `settings-remote` 写入 PENDING 4 键时宿主 schemastery 是否接受，未验证 Python MCP `bili_login` 在当前工具面是否可达或有上层过滤，未做多进程并发写 config/autonomous-planner 的实测，未验证 `persistCfg` 并发保存的丢失更新反例；所有“单写入/互斥”结论均为静态调用链与锁结构阅读结果。
