# T01 A01 R2 独立验收（2026-12-30）

被审分支 `codex/t01-a01-empty-scc-gate-20261230`，HEAD `fb9d10801eb045afe824ef7fcdd2cafb82879440`，Draft PR #33。相对原会话01远端 `839bf3aa473afdc481e1184f46a3386951bcebfa` 领先 3 提交，8 个文件变更，只涉及门禁、清单说明、测试、文档；未改运行时或锁定文档。报告称 R2 接手时已复用原会话未推送提交 `c64c67c264f99a808227757b2fa94a963f2bc384` 和报告初稿；该代码提交及 R2 新增 `4afd7a9309f3f8fbe26eefb6ea2866586b38b14e` 的差异已核对，后者只添加 implemented 必须有 AST edges 证据及对应测试。

## 证据

- 独立下载固定 HEAD 的真实 architecture-boundaries/gates、6 份清单及测试，在 Windows Node v24.22.3 隔离执行 `node --test test/architecture-boundaries.test.mjs`：22/22 PASS。
- [远端 CI](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52680475121) 固定 HEAD SUCCESS：check-all、pinned 补丁一致性、真实 AST 提取、依赖图审计步骤均 success。实施者报告 382/382，真实发行仍为 2 SCC（非零），未亲自重跑完整发行或实机。
- 原 A01 空清单 + 显式零 SCC 的误拒已消除，implemented 需 AST 边及历史语义的专项测试通过。
- 新反例 A01-R（独立 0/1）：任意新增 SCC 可通过将其登记在可编辑清单为 planned-not-implemented 获得原本仅历史循环拥有的豁免，属于门禁范围退化，不能放行。原固定基线下能检测新增 SCC；新发行路径 `verify-patch-apply.mjs` 由 `openLegacyCycles(manifestDoc)` 派生允许循环，随后将其同时用于 `architectureRegressions` 与 `enforceReleaseGraph`，清单验证只比较当前 SCC 与声明的 open entries，未与既有批准历史集合交叉验证。该路径由原会话未推送提交 c64c67c 引入，R2 接手时未发现；不能将缺陷直接归为 R2 新写代码。

## 可复现反例（合成图，不修改真实发行）

在该候选根目录保存为 Node mjs 测试，原有清单保持不变，仅运行时构造新增 SCC。两个已分类 infra 模块形成模拟新 SCC，清单新增符合结构的 planned 项。真实门禁两环节应拒绝但均通过。

```js
import assert from 'node:assert/strict'
import {classified,legacyCycles,enforceReleaseGraph,architectureRegressions} from './scripts/architecture-boundaries.mjs'
import {loadArchitectureManifests,openLegacyCycles,validateArchitectureManifests} from './scripts/architecture-gates.mjs'
const m=loadArchitectureManifests()
const a='dsh-dafeiyu-life/lib/durable-file-lock.mjs', b='dsh-dafeiyu-life/lib/context-budget.mjs'
const e1={from:a,to:b,symbols:['synthetic-flow']},e2={from:b,to:a,symbols:['synthetic-return']}
m.cycles.cycles.push({id:'synthetic-new-scc',status:'planned-not-implemented',members:[a,b],currentEdges:[e1,e2],removedEdges:[e2],newEdges:[e1],retainedEdges:[e1],newModules:[],compatibility:['preserve behavior'],invariants:['no new cycles'],acceptance:['remove cycle']})
const graph={nodes:Object.keys(classified),edges:m.cycles.cycles.flatMap(x=>x.currentEdges),cycles:[...legacyCycles,[a,b]],dynamic:m.legacy.dynamicLoads.map(({from,kind,operand})=>({from,kind,operand})),unresolved:[]}
assert.ok(architectureRegressions(graph).expandedCycles.length>0)
const result=validateArchitectureManifests({classified,...graph,legacyCycles,manifests:m})
let rejected=false
try{enforceReleaseGraph(graph,openLegacyCycles(m))}catch{rejected=true}
assert.ok(rejected||!result.ok)
```

观测：manifestOk=true，errors=[]，expandedAgainstManifest=[]，enforceReleaseGraph 未抛错。测试失败是实际观察，非真实仓库新增依赖。

## 结论及返工

原 A01 功能局部通过；整体 gate 退回，PR #33 不能合并。保留已批准固定历史上限与当前开放历史的双重约束：允许从固定集合收缩或清空，不允许通过新增/扩张清单将新 SCC 纳入豁免。已完成/删除的历史 SCC 若复发且未获新批准应拒绝；不得只恢复固定豁免导致再次承认已完成历史。增加新增 SCC 同步写入清单、扩张旧 SCC 同步改清单、完成历史后重新出现等反例，测试真正发行组合调用路径；保留全部原合格测试及严格禁边，重跑 CI。不得直接改 main、锁定设计或生产。R2 资料继承、交接纪律和自测表现合格，但关键结构门禁仍需主模型审查；允许继续低风险/有明确范围的开发与隔离测试，不授权自行整合或修改核心状态、隐私与权限边界。

## 返工复验（固定 HEAD 9b4f7f7bab6a6b81b5845701472fc82f324be462）

- PR #33 后续代码提交 `32717c1fd831ea79bfde13c1050780c19da61f41`、文档 HEAD `9b4f7f7bab6a6b81b5845701472fc82f324be462`。相对前候选 2 提交/8 文件，无运行时、锁定设计或补丁变更。
- 独立下载固定 HEAD 的门禁、发行入口、6 份清单及测试，Windows Node24.22.3 执行 `node --test test/architecture-boundaries.test.mjs test/a01-independent-new-scc.test.mjs`，**27/27 PASS**（26 原候选测试 + 上轮失败的原始独立反例 1/1，未修改原反例）。同步登记新增 SCC、扩张/换成员、现有完成标记下的复发、清单空/缺失正反例均通过。核对 `legacyCycles` 成员保持原固定 2 组，`boundLegacyCycles` 只允许子集，发行 AST 实际调用统一 `enforceReleaseArchitecture`，无回退到无限豁免。
- [最终 HEAD Windows CI](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52682449623) success：check-all、pinned 发行、Acorn、依赖图门禁和证据产物全步 success。实施者本机全量报告 386/386，真实发行仍 2 SCC；本轮不冒充独立实机/全量发行重跑。
- 补充独立生命周期验证（合成图）：先在清单删除一个开放 SCC 并移除对应图边，统一门禁通过；单独恢复 SCC 图、仍使用已退休清单时拒绝；**同时把清单和图恢复为原始状态时当前静态门禁接受**（因为固定上限尚包含该历史组，无法知道前一版本的退休记录）。该限制不是新增 A01-R 的未知组绕过；当前发行两组均开放，尚无本轮实际退休，因此不阻断此有限候选。任何后续真实 SCC 退休或缩减提交必须同时收紧固定允许上限/留不可回退的退休证据，保持 implemented 历史说明可读，并对上一被接受版本增加同步恢复清单+边反例；未经所有者/架构审查不得重新扩大。该约束是未来迁移放行条件，不能宣告静态门禁能自动验证跨版本历史。未做生产改动。
- 结论：A01 原误拒、A01-R 本轮新增循环上限缺陷均独立复验通过，**限定范围候选接受，允许纳入统一隔离整合**。仍不以单分支 CI 代替整体 T01/T07 或实际迁移验收；下一步统一负责人合流保留其他分类、patch-order 与发行检查。Kimi 可继续接手明确范围技术任务与隔离联合回放，主模型保留统一合并、权限及记忆核心验收责任。
