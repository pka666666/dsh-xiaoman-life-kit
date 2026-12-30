# T01 A01 独立修复报告：空 SCC 清单门禁误拒（2026-12-30）

> 范围：仅修复独立验收 A01（T01 架构门禁在已证实的零循环状态下错误拒绝空 SCC 清单），保留并强化严格校验。未修改运行时、overlay、发行补丁、锁定设计、配置默认值或自主生活节律，未实施任何架构迁移。

## 0. 基准、接续与提交

- 原会话成果定位：原会话01的本地 worktree 为 `D:/WB/Temp/2026-12-30-01-16-29/wt-t01`。接手时其本地分支 `codex/t01-arch-t13-config-20261230` 相对远端 `839bf3aa473afdc481e1184f46a3386951bcebfa` 已领先 1 个未推送提交 `c64c67c264f99a808227757b2fa94a963f2bc384`，另有未跟踪报告初稿 `docs/T01_A01_EMPTY_CYCLE_GATE_FIX_20261230.md`；其余工作区干净。已复核并优先接续该成果，未覆盖或重做，也未改动原分支引用。
- 远端状态核对：远端 `codex/t01-arch-t13-config-20261230` 仍为 `839bf3aa473afdc481e1184f46a3386951bcebfa`（Draft PR #29 保持原样、未合并）；独立验收分支 `codex/acceptance-six-session-audit-20261230` 远端为 `6d0b6aa15e18cebdd3527bcccb98dca328a1b5e3`。本文未把审计分支合入候选，只读取 A01 证据。
- 本次独立候选分支：`codex/t01-a01-empty-scc-gate-20261230`（从原会话本地 `c64c67c264f99a808227757b2fa94a963f2bc384` 新建分支，目标集成分支为 `codex/t04-t05-t06-integration-20261229`，基线 `c09587029e49a6ba87ed43ce483984eca30e0e14`）。已创建 Draft PR [#33](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/33)，保持 Draft、未合并，等待主模型统一验收。
- 实际代码提交：
  1. `c64c67c264f99a808227757b2fa94a963f2bc384`（原会话01已提交、本次接续复核）：`T01 A01: accept proven zero-SCC state while keeping strict cycle gates`。允许显式证明的空 SCC 清单，区分 `planned-not-implemented` 与 `implemented`，补充正反测试并接入发行 AST 校验链。
  2. `4afd7a9309f3f8fbe26eefb6ea2866586b38b14e`（本次接手后新增提交）：`T01 A01: require AST edge evidence for implemented cycle history`。补上 `implemented` 历史未提供 AST `edges` 时的 fail-closed 拒绝，防止脱离真实图证据宣称“已删除边不存在/新边存在”；并在零循环测试中补禁边仍被拒绝的反例。
- 文档更新：本报告、`docs/PROJECT_PROGRESS.md`、`docs/ARCHITECTURE_MIGRATION_LEDGER.md` 在同一后续文档提交中更新（提交号见分支最终 HEAD 与交接回复）。
- 前置阅读（已实际读取）：README、`docs/PROJECT_WORK_RULES.md`、四份锁定设计（`docs/xiaoman/小满-01…04` 与 `设计基线锁定记录.md`）、`docs/PROJECT_PROGRESS.md`、`docs/ARCHITECTURE_MIGRATION_LEDGER.md`、审计分支 `docs/testing/SIX_SESSION_INDEPENDENT_AUDIT_20261230.md`（重点 A01）。锁定四册与锁定记录未被修改，`verify-design-lock.mjs` 通过。

## 1. A01 复现与根因

独立验收复现（在分支根目录执行）：

```js
import {classified} from './scripts/architecture-boundaries.mjs'
import {loadArchitectureManifests,validateArchitectureManifests} from './scripts/architecture-gates.mjs'
const manifests=loadArchitectureManifests()
manifests.cycles.cycles=[]
const result=validateArchitectureManifests({classified,cycles:[],manifests})
console.log(result) // 修复前 ok=false, errors=['cycles: cycles missing']
```

修复后实测输出：`{"ok":true,"errors":[],"cycleBoundaries":0}`。

根因有两层：

1. `scripts/architecture-gates.mjs` 的 cycles 检查原先使用 `if (!Array.isArray(entries) || !entries.length) fail('cycles: cycles missing')`，把“空清单”与“清单缺失/格式错误”混为一谈；即使 `cycles: []` 已明确给出当前 AST 零 SCC，也必然失败。
2. cycles 校验原先不区分“开放历史 SCC”（`planned-not-implemented`）与“已完成拆分历史”（`implemented`）：全部条目统一参与当前 SCC 成员集合比对，统一要求 `currentEdges` 仍存在于 AST，`implemented` 分支只有空注释。因此真实完成拆分后，既不能清空清单，也不能保留 implemented 历史项。

## 2. 修复内容（仅门禁与测试，无运行时改动）

### 2.1 允许已证实的零循环状态

- `cycles` 字段缺失或非数组仍失败（`cycles: cycles missing`），非法结构不放宽。
- 空数组 `cycles: []` 仅在调用方显式提供当前 SCC 列表（`cycles` 或 `legacyCycles` 参数）且列表也为空时通过；未提供 SCC 证据时失败（`cycles: current SCC list required to confirm zero-cycle state`）。注意参数名 `legacyCycles` 是函数形参名，不等同于模块内全局常量 `legacyCycles`；生产校验路径由 `verify-patch-apply.mjs` 显式传入 AST `cycles`。
- 空清单但当前 SCC 非空、或开放条目成员集与当前 SCC 不一致时仍失败（`manifest cycles differ from current legacy cycles`）；新增 SCC 无法借空清单混入。

### 2.2 分离开放历史 SCC 与已完成拆分历史

- 只有未标 `implemented` 的开放条目（`planned-not-implemented`）参与当前 SCC 成员集合比对，且其 `currentEdges` 必须仍存在于 AST 图。
- `implemented` 条目作为拆分历史保留，不参与当前 SCC 比对；提供 AST `edges` 时强制校验：
  - 只要存在 `implemented` 条目，调用方就必须传入数组形式的 AST `edges`；未提供时直接失败（`cycles: implemented history requires AST edge list`，本次 `4afd7a9` 加固）；
  - `removedEdges` 必须已不在 AST 图中（仍存在则失败 `removed edge still present in AST graph`）；
  - `newEdges` 必须存在（缺失则失败 `new edge missing from AST graph`），且符号与端点结构合法；
  - `retainedEdges` 必须仍存在（缺失则失败 `retained edge missing from AST graph`）；
  - `newModules` 必须已进入 AST 节点集且进入分类（否则 `implemented module missing` / 分类完整性门禁失败）；
  - `compatibility` 必须为非空字符串数组（否则 `compatibility required`）。静态门禁核对说明保留，兼容性/行为测试是否通过由实际执行的测试与 CI 判定，静态检查不替代测试运行。
- `currentEdges` 对 `implemented` 只做历史结构一致性（位于 `members` 内、带符号），不要求仍在 AST；`removedEdges`/`retainedEdges` 仍必须是 `currentEdges` 子集。`invariants`、`acceptance` 仍须非空。
- 新增 `openLegacyCycles(manifests)`：只返回未标 `implemented` 的成员组；`verify-patch-apply.mjs` 用它派生当前开放历史 SCC 并传入 `architectureRegressions` / `enforceReleaseGraph` / `assertArchitectureManifests`。`implemented` 历史不再获得旧循环豁免；若之后重新引入已清除循环，会作为新增/扩张循环及清单不一致被拒绝。直接调用 `architectureRegressions(graph)` 或 `enforceReleaseGraph(graph)` 时可选第二参数默认仍为 `legacyCycles`，以保持既有调用兼容；发行门禁路径显式传入派生的开放清单。

### 2.3 未放宽的门禁与变更文件

- 未放宽的门禁：禁止边、未分类/缺失分类、未解析依赖、未知动态加载白名单、新增/扩张循环、分类完整性与其余 5 份清单校验全部保持原样。仓库 `scripts/architecture-manifests/storage-cycle-boundaries.json` 中两组 Life 历史 SCC 仍为 `planned-not-implemented`，数据条目未删除、未改写，仅更新 `purpose` 字段说明语义；因此本分支当前真实 AST 仍有 2 组待拆分 SCC（未做额外模块迁移），其通过的是“既有开放循环未扩张”门禁，不是零循环状态本身。
- 变更文件：
  - `scripts/architecture-gates.mjs`：cycles 校验语义、`openLegacyCycles` 导出、`implemented` 强制要求 AST `edges`。
  - `scripts/architecture-boundaries.mjs`：`architectureRegressions` / `enforceReleaseGraph` 增加可选开放循环参数（默认 `legacyCycles`）。
  - `scripts/verify-patch-apply.mjs`：AST 分支从清单派生开放循环并传给循环回归与发行图门禁，清单校验传入已加载文档与 AST 边。
  - `scripts/architecture-manifests/storage-cycle-boundaries.json`：仅更新 `purpose` 说明。
  - `test/architecture-boundaries.test.mjs`：新增 3 个 A01 正反例测试（总计 22 项，未删除或放宽任何原有断言）。

## 3. 测试与验证证据

### 3.1 本机 Windows Node 24.22.3 实测

环境：Windows（win32 x64），Node `v24.22.3`（`D:/AI/resources/runtime/primary-runtime/dependencies/node/bin/node.exe`），执行时清除宿主会话注入的 `NODE_OPTIONS` 与 `ELECTRON_RUN_AS_NODE`。下列命令均在 `wt-t01` 根目录以 Node 24.22.3 执行，全部在代码提交 `4afd7a9309f3f8fbe26eefb6ea2866586b38b14e` 的代码/测试树上完成：

1. `node --test test/architecture-boundaries.test.mjs`
   - 结果：`tests 22, pass 22, fail 0`（原 19 项保留 + 新增 3 项 A01 测试）。
   - 新增 A01-1：零 SCC 清单在 `cycles: []` 下通过；空清单隐藏真实循环/扩张循环失败；未提供 SCC 证据失败；`cycles` 字段缺失仍失败；`enforceReleaseGraph` 零循环通过，新增循环、禁边（memory-kernel → QQ channel）和未知动态加载仍失败。
   - 新增 A01-2：`implemented` 历史在“移除边不存在、新边/保留边存在、新模块已登记且节点存在、兼容性说明非空”时通过；未传 `edges` 证据、移除边仍存在、新边缺失、保留边缺失、新模块缺失、兼容性清空、以及仍为 planned 但 AST 为零循环均失败。
   - 新增 A01-3：`openLegacyCycles` 正确分离开放/已完成；已完成历史不再获得旧循环豁免（旧循环重新出现时 `enforceReleaseGraph(..., [])` 抛错）；开放 planned 条目要求当前边存在于 AST。
2. `node --input-type=module -e "<第1节 A01 独立复现脚本>"`：输出 `{"ok":true,"errors":[],"cycleBoundaries":0}`，退出码 0。
3. `node scripts/ast-audit/verify.mjs`：输出 `[ast-audit] Acorn extraction fixtures passed` 与 `[ast-audit] graph integration fixtures passed`（Acorn 8.15.0 已安装于本地 `scripts/ast-audit/node_modules`，使用仓库锁定的 8.15.0 声明）。
4. `node scripts/check-all.mjs`：
   - 语法检查 178 个文件通过；发行补丁覆盖检查通过（Life 53 个补丁文件 + 增量同步层、QQ 36 个补丁文件 + 增量同步层）；隐私扫描 248 个文本文件无命中；设计基线锁定检查通过。
   - 离线测试：58 个测试文件，`tests 382, pass 382, fail 0`。最终文档提交前会再跑一次以覆盖新文档的隐私与锁定门禁。
5. `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives D:/WB/Temp/2026-12-30-01-00-23/pinned-archives`（pinned tarball 位于本地目录，使用离线 `--local-archives`）：
   - Life `2.8.7` 54/54 文件、OneBot `0.12.1` 36/36 文件逐字节 LF 归一一致；受控 agreement runtime、原生 ESM memory runtime 探针通过。
   - AST：`nodes=440, edges=1107, external=666, unresolved=0, dynamic=4, cycles=2`。
   - `[ast-regressions] {"forbidden":[],"expandedCycles":[]}`。
   - `[architecture-classification] {"classified":440,"unclassified":0,"missingClassified":0}`，`[architecture-boundaries] []`。
   - `[architecture-manifests]`：`classified=440, mixed=18, states=53, multiWriterStates=33, configSources=15, duplicateConfigSources=12, resources=45, unresolvedResources=5, legacyPaths=14, dynamicLoads=4, cycleBoundaries=2`。
   - 运行产生的根目录 `dependency-inventory.json` / `dependency-inventory-ast.json` 已清理，未作为候选变更提交。

### 3.2 GitHub Actions Windows Node 24 CI

- 代码候选提交 `4afd7a9309f3f8fbe26eefb6ea2866586b38b14e` 的 Draft PR #33 `pull_request` CI 已完成并 SUCCESS：[Windows CI run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52680140523)，[job 日志](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52680140523/job/163031971174)。
- 已读取实际 job 日志核对：CI 安装 Node `v24.24.0`（win32 x64），`check-all` 382/382 PASS、全部门禁通过；非 AST 发行验证 Life 54 / OneBot 36 一致、分类 440/0/0；`ast-audit/verify.mjs` 两组 fixture 通过；带 `XIAOMAN_AST_AUDIT=1` 的发行重建再次确认 Life 54 / OneBot 36 逐字节一致，AST `440/1107/666/0/4/2`，`forbidden`/`expandedCycles` 为空，6 份清单校验通过。所有 CI 步骤均为该提交独立运行，非沿用父提交结果。
- 包含本报告与进度/台账更新的最终文档提交推送后会触发新的 `pull_request` Windows CI；其结果在交接回复中按最终 HEAD 单独核对（本文件提交时不预写未发生的结果）。

## 4. 证据等级与未验证事项

- 已覆盖：静态代码/AST 依赖图、合成图正反单元测试、完整离线 `check-all`、Acorn AST 解析 fixture、本机 Windows Node 24.22.3 与远端 Windows Node 24.24.0 CI 的 pinned 补丁重放发行一致性。
- 未覆盖/未执行：真实 DSH Host 端到端、真实 QQ、B 站、真实模型；运行时热重载与资源释放实测；两组 Life 存储 SCC 的实际模块迁移（本次明确不做）；`implemented` 历史分支目前只经合成图与正反夹具验证，尚未经过真实 SCC 拆分落地后的完整发行 AST 图验证。仓库真实零 SCC 须待后续真正完成拆分后由 AST 审计确认，不能由本次合成测试冒充。
- 未修改：运行时/overlay/patches/shared/锁定设计/配置默认值/权限/记忆内核/任务状态机；未合并 main、原候选分支（PR #29）或集成分支，未部署或发布生产版本，未修改生产 profile 或外发消息。
- 已知边界：`compatibility` 静态门禁只校验非空说明；实际兼容性测试是否通过必须以 `check-all`/CI 对候选图与运行时代码的真实执行结果为准。

## 5. 回退依据与交接

- 回退点：
  - 代码级已验证回退点：`4afd7a9309f3f8fbe26eefb6ea2866586b38b14e`（Windows Node 24.22.3 本机与 Node 24.24.0 CI 全部通过）。
  - 修复前基线回退点：`839bf3aa473afdc481e1184f46a3386951bcebfa`（远端原分支/PR #29 仍停在该提交，未被本次分支触碰）。注意回退到它会重新引入 A01 误拒缺陷，只应用于候选分支整体放弃场景，不影响 main/集成分支/生产。
  - 若只需撤回后续文档提交，可在候选分支 revert 文档提交；若撤回 `4afd7a9`，会去掉 `implemented` 缺少 AST `edges` 时的拒绝（主链 `verify-patch-apply` 仍传 `edges`，但直接调用校验器会重新出现 fail-open 边界），不建议单独撤回。整体放弃本候选时关闭 Draft PR #33 并删除远端分支 `codex/t01-a01-empty-scc-gate-20261230` 即可，原分支与 PR #29 不受影响。
- 后续整合提示：审计文档已指出跨候选合流需由单一整合负责人处理（尤其 `architecture-boundaries.mjs` 与 `verify-patch-apply.mjs` 需同时保留本分支的开放循环参数/清单校验和其他会话的统一 patch-order/新模块分类）。未来真正拆完两组 SCC 时：把对应条目改为 `implemented`、保留边与兼容性证据，并确保清单为空时 AST `cycles` 也为空；禁止通过删断言或绕过 `verify-patch-apply` 的开放循环派生参数放行。
