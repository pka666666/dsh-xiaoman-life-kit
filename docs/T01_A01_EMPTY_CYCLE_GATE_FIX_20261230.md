# T01 A01 独立修复报告：空 SCC 清单门禁误拒与 A01-R2 豁免上限（2026-12-30）

> 范围：仅修复独立验收 A01（T01 架构门禁在已证实的零循环状态下错误拒绝空 SCC 清单）及复验反例 A01-R（A01-R2：可编辑清单自行派生允许循环导致新增/扩张循环获得豁免），保留并强化严格校验。未修改运行时、overlay、发行补丁、锁定设计、配置默认值或自主生活节律，未实施任何架构迁移。

## 0. 基准、接续与提交

- 原会话成果定位：原会话01的本地 worktree 为 `D:/WB/Temp/2026-12-30-01-16-29/wt-t01`。接手时其本地分支 `codex/t01-arch-t13-config-20261230` 相对远端 `839bf3aa473afdc481e1184f46a3386951bcebfa` 已领先 1 个未推送提交 `c64c67c264f99a808227757b2fa94a963f2bc384`，另有未跟踪报告初稿 `docs/T01_A01_EMPTY_CYCLE_GATE_FIX_20261230.md`；其余工作区干净。已复核并优先接续该成果，未覆盖或重做，也未改动原分支引用。
- 远端状态核对：远端 `codex/t01-arch-t13-config-20261230` 仍为 `839bf3aa473afdc481e1184f46a3386951bcebfa`（Draft PR #29 保持原样、未合并）；独立验收分支 `codex/acceptance-six-session-audit-20261230` 远端为 `6d0b6aa15e18cebdd3527bcccb98dca328a1b5e3`。本文未把审计分支合入候选，只读取 A01 证据。
- 本次独立候选分支：`codex/t01-a01-empty-scc-gate-20261230`（从原会话本地 `c64c67c264f99a808227757b2fa94a963f2bc384` 新建分支，目标集成分支为 `codex/t04-t05-t06-integration-20261229`，基线 `c09587029e49a6ba87ed43ce483984eca30e0e14`）。已创建 Draft PR [#33](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/33)，保持 Draft、未合并，等待主模型统一验收。
- 实际代码提交：
  1. `c64c67c264f99a808227757b2fa94a963f2bc384`（原会话01已提交、本次接续复核）：`T01 A01: accept proven zero-SCC state while keeping strict cycle gates`。允许显式证明的空 SCC 清单，区分 `planned-not-implemented` 与 `implemented`，补充正反测试并接入发行 AST 校验链。
  2. `4afd7a9309f3f8fbe26eefb6ea2866586b38b14e`（本次接手后新增提交）：`T01 A01: require AST edge evidence for implemented cycle history`。补上 `implemented` 历史未提供 AST `edges` 时的 fail-closed 拒绝，防止脱离真实图证据宣称“已删除边不存在/新边存在”；并在零循环测试中补禁边仍被拒绝的反例。
  3. `32717c1fd831ea79bfde13c1050780c19da61f41`（A01-R2 返工代码提交）：`T01 A01-R2: bound manifest cycle allowance by fixed approved legacyCycles`。将发行允许循环收口为“清单开放条目 ∩ 固定批准上限 `legacyCycles`”，禁止通过新增/扩张清单获得新豁免，收口统一发行组合门禁入口 `enforceReleaseArchitecture`，补充 4 个组合正反测试。
- 文档更新：本报告、`docs/PROJECT_PROGRESS.md`、`docs/ARCHITECTURE_MIGRATION_LEDGER.md` 及清单 `purpose` 说明在同一后续提交中更新（提交号见分支最终 HEAD 与交接回复）。
- 前置阅读（已实际读取）：README、`docs/PROJECT_WORK_RULES.md`、四份锁定设计（`docs/xiaoman/小满-01…04` 与 `设计基线锁定记录.md`）、`docs/PROJECT_PROGRESS.md`、`docs/ARCHITECTURE_MIGRATION_LEDGER.md`、审计分支 `docs/testing/SIX_SESSION_INDEPENDENT_AUDIT_20261230.md`（重点 A01）与复验报告 `docs/testing/T01_A01_R2_INDEPENDENT_REVIEW_20261230.md`（读取自审计分支提交 `def2e1c5e5476eca58ee39dbebfa0ea5a673024a`）。锁定四册与锁定记录未被修改，`verify-design-lock.mjs` 通过。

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
- `openLegacyCycles(manifests)`：只返回清单中未标 `implemented` 的成员组（即“清单声明的开放集合”，本身不是最终豁免）。发行门禁必须将其经 `boundLegacyCycles` 与固定批准上限 `legacyCycles` 取交集后再使用（详见第 2.4 节 A01-R2 修正）；`implemented` 或已移除条目的历史不再获得豁免。直接调用 `architectureRegressions(graph)` 或 `enforceReleaseGraph(graph)` 时可选第二参数默认仍为 `legacyCycles`，但函数内部同样会经 `boundLegacyCycles` 收口，不会放行超出固定上限的组。

### 2.3 未放宽的门禁与变更文件

- 未放宽的门禁：禁止边、未分类/缺失分类、未解析依赖、未知动态加载白名单、新增/扩张循环、分类完整性与其余 5 份清单校验全部保持原样。仓库 `scripts/architecture-manifests/storage-cycle-boundaries.json` 中两组 Life 历史 SCC 仍为 `planned-not-implemented`，数据条目未删除、未改写，仅更新 `purpose` 字段说明语义；因此本分支当前真实 AST 仍有 2 组待拆分 SCC（未做额外模块迁移），其通过的是“既有开放循环未扩张”门禁，不是零循环状态本身。
- 变更文件：
  - `scripts/architecture-gates.mjs`：cycles 校验语义、`openLegacyCycles` 导出、`implemented` 强制要求 AST `edges`。
  - `scripts/architecture-boundaries.mjs`：`architectureRegressions` / `enforceReleaseGraph` 增加可选开放循环参数（默认 `legacyCycles`）。
  - `scripts/verify-patch-apply.mjs`：AST 分支从清单派生开放循环并传给循环回归与发行图门禁，清单校验传入已加载文档与 AST 边。
  - `scripts/architecture-manifests/storage-cycle-boundaries.json`：仅更新 `purpose` 说明。
  - `test/architecture-boundaries.test.mjs`：新增 3 个 A01 正反例测试（当时总计 22 项）；A01-R2 再新增 4 个组合门禁测试（现共 26 项），未删除或放宽任何原有断言。

### 2.4 A01-R2 返工：固定批准历史上限与开放集合双重约束（提交 `32717c1`）

**复验发现（审计分支 `docs/testing/T01_A01_R2_INDEPENDENT_REVIEW_20261230.md`）**：原 A01 修复（局部通过）与 22/22、Windows CI 均获验收确认，但新增反例 A01-R 失败。根因是 `verify-patch-apply.mjs` 直接取 `openLegacyCycles(manifestDoc)`（可编辑清单中所有非 `implemented` 条目的 `members`）作为 `allowedCycles` 传给 `architectureRegressions` 与 `enforceReleaseGraph`，而 `validateArchitectureManifests` 又只比较“当前 SCC == 清单开放条目”。因此只要新增一个 SCC 并同步在清单写入一条结构合法的 `planned-not-implemented` 条目，两边就会同时放行（把扩张旧 SCC 的 `members` 同步写大同理）；另外在清单缺 `cycles` 数组时 `openCycles ?? legacyCycles` 属于 fail-open 回退。

**修复原则与实现**：

1. **固定批准上限不可自行扩张**：`legacyCycles`（`scripts/architecture-boundaries.mjs` 中的冻结常量，两组已批准历史 Life SCC）是允许循环的唯一固定上限。新增 `boundLegacyCycles(openCycles, approvedCycles = legacyCycles)`：只保留“是某个固定批准组子集”的开放成员组（去重）；非数组输入返回 `[]`（fail-closed）。纯收缩的子集组可进入上限，新增独立 SCC、扩张旧 SCC、或等数量替换成员都不满足子集条件，被排除在豁免之外。
2. **图门禁内部收口（纵深防御）**：`architectureRegressions` / `enforceReleaseGraph` 内部统一经 `boundLegacyCycles(openCycles)` 计算 `addedCyclePairs`，即使调用方误传未经约束的 `openLegacyCycles(m)`，超出 `legacyCycles` 的新增/扩张对仍会计入 `expandedCycles` 并抛 `AST release dependency regression`；传入 `null` 或非数组按零豁免处理。
3. **清单侧交叉校验上限**：`validateArchitectureManifests` 对每个开放条目的 `members` 校验必须是某个 `legacyCycles` 批准组的子集，否则报 `cycles:<id>: open cycle exceeds approved legacy upper bound`；重复开放成员组报 `cycles: duplicate open cycle member groups`。保留原有“开放条目集合 == 当前 AST SCC 集合”比对，清单与图任一不符均失败。
4. **允许收缩/清空、已完成复发仍拒**：
   - 收缩：删除已解决清单条目（或将成员缩减为批准组的子集并同步当前 SCC/边）、或标为 `implemented`，对应旧组不再要求存在，`allowedCycles` 随之缩小；全部完成或清单 `cycles: []` 且 AST `cycles: []` 时 `allowedCycles=[]`，零循环图正常通过。
   - 已完成复发：`implemented` 或已删除条目的历史 SCC 一旦重新出现在 AST `cycles` 中，不在 `allowedCycles` 内，被 `enforceReleaseGraph` 按扩张循环拒绝，同时清单校验也会因当前 SCC 与开放声明不一致失败；即使只复发已完成 3 节点组中的一个 2 节点子环也会被拒绝，没有“恢复全量 `legacyCycles` 豁免导致重新承认已完成历史”的退化。
5. **统一真实发行组合调用路径**：新增 `enforceReleaseArchitecture(graph, { classifiedMap, manifests })`（在 `architecture-gates.mjs` 中导出），内部先用 `openLegacyCycles` + `boundLegacyCycles` 得出受限开放集，依次执行 `enforceReleaseGraph` 与 `assertArchitectureManifests`，任一失败即抛错；`openLegacyCycles` 返回非数组（清单 `cycles` 缺失/非法）直接 fail-closed 抛错，绝不回退到全量 `legacyCycles`。`scripts/verify-patch-apply.mjs` AST 分支改为直接调用该统一入口（日志输出与顺序保持兼容），测试直接调用同一入口验证组合行为。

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

### 3.3 A01-R2 返工验证证据（代码提交 `32717c1fd831ea79bfde13c1050780c19da61f41`）

环境同 3.1：本机 Windows Node `v24.22.3`（清除 `NODE_OPTIONS` / `ELECTRON_RUN_AS_NODE`），命令均在 `wt-t01` 根目录执行：

1. `node --test test/architecture-boundaries.test.mjs`：**26/26 PASS，fail 0**（原 22 项全部保留未改断言 + 新增 4 项 A01-R2 测试）：
   - `A01-R2 release gate rejects new SCC registered synchronously in manifest (A01-R)`：复刻报告合成新 SCC 反例，验证不改清单时组合门禁拒绝；同步写入 `planned-not-implemented` 后 `enforceReleaseArchitecture` 仍抛 `/AST release dependency regression/`，`validateArchitectureManifests` 报 `/open cycle exceeds approved legacy upper bound/`，报告原两行 `validateArchitectureManifests` + `enforceReleaseGraph(graph, openLegacyCycles(m))` 路径也双双拒绝（实测 `manifestOk=false`、`rejected=true`）。并断言 `verify-patch-apply.mjs` 源码确实调用 `enforceReleaseArchitecture(ast, { classifiedMap: classified, manifests: manifestDoc })`。
   - `A01-R2 release gate rejects enlarged historical SCC even when manifest is updated together`：把 2 节点历史 SCC 同步扩张为 3 节点并补齐 `currentEdges` 成员/边结构，`enforceReleaseArchitecture`、图回归 `expandedCycles` 与清单上限校验三者均拒绝；等数量替换成员的反例同样拒绝。
   - `A01-R2 completed historical cycles stay rejected on recurrence while open history may shrink`：正例（删除已解决清单条目使开放集收缩、以及 3 成员批准组缩减为 2 成员子集）在 `enforceReleaseArchitecture` 下通过；反例（已标 `implemented` 的完整 SCC 复发、`implemented` 3 节点组中 2 节点子环复发、清单已删条目对应旧 SCC 复发、将 `implemented` 翻回 planned 但边证据不符）全部抛错。
   - `A01-R2 zero-SCC release combination passes and missing manifest cycles fails closed`：清单 `cycles: []` + AST `cycles: []` 经 `enforceReleaseArchitecture` 通过，藏任一旧环即拒；清单 `cycles` 为 `null` 或字段缺失时 `enforceReleaseArchitecture` 抛错（fail-closed），`boundLegacyCycles(null)` 返回 `[]`。
2. 报告原始复现脚本原样执行：输出 `{"manifestOk":false,"errors":["cycles:synthetic-new-scc: open cycle exceeds approved legacy upper bound"],"rejected":true}`，断言 `rejected && !result.ok` 通过（临时脚本运行后已删除）。
3. `node scripts/ast-audit/verify.mjs`：Acorn extraction fixtures 与 graph integration fixtures 全部 PASS。
4. `node scripts/check-all.mjs`：语法检查 178 文件、补丁覆盖、隐私扫描、设计基线锁定全部通过；58 个测试文件 **386/386 PASS（fail 0）**（日志 `check-all-r2-node24.log`）。清单 `purpose` 更新后由文档提交前的 `check-all` 再复核一次。
5. `XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives D:/WB/Temp/2026-12-30-01-00-23/pinned-archives`：Life `2.8.7` 54/54、OneBot `0.12.1` 36/36 逐字节 LF 一致；AST `nodes=440, edges=1107, unresolved=0, external=666, dynamic=4, cycles=2`；`forbidden=[]`、`expandedCycles=[]`；分类 `440/0/0`；6 份清单校验通过，`cycleBoundaries=2`。生成的临时 inventory 文件已清理未提交。
6. GitHub Actions Windows Node 24 CI（Draft PR #33 `pull_request`）：
   - 代码提交 `32717c1fd831ea79bfde13c1050780c19da61f41`：[Windows CI 运行记录](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52682078728) SUCCESS，[job 日志](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52682078728/job/163038327030)。
   - 已下载核对实际 job 日志：Node `v24.24.0`，`tests 386 / pass 386`，`[check-all] 全部门禁通过。`，非 AST 与 AST 重放均 Life 54 / OneBot 36 逐字节一致，两组 AST fixture 通过，`[ast-inventory]` 为 `440/1107/666/0/4/2`，`forbidden=[]`、`expandedCycles=[]`，分类 440/0/0，6 份清单校验通过。
   - 本报告及进度/台账更新提交后的最终 HEAD CI 结果将在交接回复按最终 HEAD 单独核对（此处不预写未发生结果）。

## 4. 证据等级与未验证事项

- 已覆盖：静态代码/AST 依赖图、合成图正反单元测试、完整离线 `check-all`、Acorn AST 解析 fixture、本机 Windows Node 24.22.3 与远端 Windows Node 24.24.0 CI 的 pinned 补丁重放发行一致性。
- 未覆盖/未执行：真实 DSH Host 端到端、真实 QQ、B 站、真实模型；运行时热重载与资源释放实测；两组 Life 存储 SCC 的实际模块迁移（本次明确不做）；`implemented` 历史分支目前只经合成图与正反夹具验证，尚未经过真实 SCC 拆分落地后的完整发行 AST 图验证。仓库真实零 SCC 须待后续真正完成拆分后由 AST 审计确认，不能由本次合成测试冒充。
- 未修改：运行时/overlay/patches/shared/锁定设计/配置默认值/权限/记忆内核/任务状态机；未合并 main、原候选分支（PR #29）或集成分支，未部署或发布生产版本，未修改生产 profile 或外发消息。
- 已知边界：`compatibility` 静态门禁只校验非空说明；实际兼容性测试是否通过必须以 `check-all`/CI 对候选图与运行时代码的真实执行结果为准。

## 5. 回退依据与交接

- 回退点：
  - 代码级最新已验证回退点：`32717c1fd831ea79bfde13c1050780c19da61f41`（含 A01 零循环修复与 A01-R2 上限修复，本机 Windows Node 24.22.3 与远端 CI Node 24.24.0 均通过）。
  - 前一阶段代码回退点：`4afd7a9309f3f8fbe26eefb6ea2866586b38b14e`（仅 A01 零循环修复、无 A01-R2 上限约束，回退到它会重新暴露 A01-R 豁免派生缺陷，不建议单独回退到该点；如必须回退代码提交，应用 revert 而不是改写已推送历史）。
  - 修复前基线回退点：`839bf3aa473afdc481e1184f46a3386951bcebfa`（远端原分支/PR #29 仍停在该提交，未被本次分支触碰）。注意回退到它会重新引入 A01 误拒缺陷，只应用于候选分支整体放弃场景，不影响 main/集成分支/生产。
  - 若只需撤回后续文档提交，可在候选分支 revert 文档提交；若撤回 `4afd7a9`，会去掉 `implemented` 缺少 AST `edges` 时的拒绝（主链 `verify-patch-apply` 仍传 `edges`，但直接调用校验器会重新出现 fail-open 边界），不建议单独撤回。整体放弃本候选时关闭 Draft PR #33 并删除远端分支 `codex/t01-a01-empty-scc-gate-20261230` 即可，原分支与 PR #29 不受影响。
- 后续整合提示：审计文档已指出跨候选合流需由单一整合负责人处理（尤其 `architecture-boundaries.mjs` 与 `verify-patch-apply.mjs` 需同时保留本分支的固定上限收口/统一 `enforceReleaseArchitecture` 入口和其他会话的统一 patch-order/新模块分类）。未来真正拆完两组 SCC 时：把对应条目改为 `implemented`（提供 AST `edges` 证据）或从开放清单移除，并确保清单清空时 AST `cycles` 也为空；禁止通过改大清单 `members`、新增 `planned-not-implemented` 条目或绕过 `enforceReleaseArchitecture` 放行新循环。若未来主模型正式批准新增历史豁免范围，必须显式修改代码常量 `legacyCycles`（固定上限）并在 PR 审查中单独核准，不能仅靠可编辑 JSON 清单自批。
