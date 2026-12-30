# 第一、二批六会话独立验收记录（2026-12-30）

## 范围和结论
本次审查固定集成基线 `c09587029e49a6ba87ed43ae483984eca30e0e14`，从六条独立候选读取源码与报告。独立审查分支只保存证据，不导入候选运行时，不修改锁定四册、main、原集成分支或生产配置。审查不是 T01–T07 整体放行：T05 新反例失败，T01 门禁生命周期有缺陷，其他未实机覆盖项保留。第三批会话 07/08 可继续按原范围作隔离回放/夹具和局部低风险修复，不能据此开放实际动作或宣告正式阶段通过。

## 固定受审候选及独立复跑（Windows Node 24.22.3）
| 会话 | 远端分支与受审 HEAD | 独立复跑 | CI（直接查询该 HEAD 的 pull_request runs） |
|---|---|---|---|
| 01 | codex/t01-arch-t13-config-20261230 @ `839bf3aa473afdc481e1184f46a3386951bcebfa` | architecture-boundaries.test.mjs 19/19；另见 A01 | #953 SUCCESS |
| 02 | codex/t02-t14-metering-20261230 @ `9fead531dc91ac33ab5c649fd54c8309ebe8bd0d` | t02-foreground-ledger.test.mjs 5/5；四个独立反例断言 4/4 | #958 SUCCESS |
| 03 | codex/t03-permission-matrix-20261230 @ `82f70551aadfdaaf1a53103d3865bfee8c498aab` | t03-prompt-memory-isolation.test.mjs 1/1 | 无该 HEAD 的 PR run |
| 04 | codex/t04-t05-acceptance-20261230 @ `a44b0292c8860793f2efbbb38fa478e51272864f` | t05-passive-observation-wiring.test.mjs 5/5；新增 A02 失败 | 无该 HEAD 的 PR run |
| 05 | codex/t06-verify-20261230 @ `84f78480b7163d023b0026421b729e56a870d2c1` | t06-d04-d07-execution-defect.test.mjs 9/9 | 无该 HEAD 的 PR run |
| 06 | codex/infra-recovery-20261230 @ `0f4853bf9f7ce2001dd99f496f145f3d6c8024fc` | memory-backup.test.mjs 8/8 | 无该 HEAD 的 PR run |

独立累计 51 项通过（含四个独立 T02 对照断言）；另两项独立反例发现问题（A01/A02）。T02 四项断言为来源混合禁止无证明相加、同键冲突未知、不支持文档拒绝、覆盖缺口目标总量未知；初次审查辅助代码错误地把 groups 对象当数组，修正辅助代码后 4/4，候选代码未改。使用 GitHub 文件 API 读取各分支模块及测试依赖，分别置于独立审查目录；这不是完整 pinned 发行重建、完整 CI 或真实 Host 测试，实施者的自测不能替代独立的整合/实机证据。

## A01：T01 循环清零的门禁缺陷（独立复现）
`scripts/architecture-gates.mjs` 的 cycles 检查要求非空清单，且声明成员组必须等于当前 SCC，当前边也必须仍存在于 AST。两组历史循环都妥善移除时，即使清单和 AST cycles 都为空，仍报 cycles: cycles missing。保留 implemented 历史项又会因当前 SCC/已删除边不匹配失败。独立命令（从候选根运行）：
```js
import {classified} from './scripts/architecture-boundaries.mjs'
import {loadArchitectureManifests,validateArchitectureManifests} from './scripts/architecture-gates.mjs'
const manifests=loadArchitectureManifests()
manifests.cycles.cycles=[]
const result=validateArchitectureManifests({classified,cycles:[],manifests})
console.log(result.errors) // ['cycles: cycles missing']
```
要求：允许已证实的零循环状态，分离“开放历史 SCC”和“已完成拆分历史”，implemented 检查实际已删除边不存在、新边存在、兼容性测试仍过。不能放宽新增/扩张循环、未知动态加载、分类门禁。分类 440/440 仅为已有职责静态登记，未证明混合职责拆分、状态唯一所有权、真实资源释放。

## A02：T05 撤销后重建同条件，旧观察被复活（阻塞 T04/T05、T07 正式放行）
`life-passive-agreement-runtime.mjs` 的 observe 每次读取当前 revision，重新对 pending observation 进行匹配；`life-passive-observation-ledger.mjs` 的重复 ID 返回 ok/duplicate，且没有约定修订绑定。此前历史证据仍能经过当前匹配并在 kernel 内进入新 revision。
独立 Windows Node 24 临时目录失败反例（真实三个候选模块，无 Host、模型、账号或生产数据）：
1. 用 createLifeAgreementKernel/ObservationLedger/Runtime 及同一 scope 创建 wind/platform、excludeMusic=true 的约定，revision 1。
2. 给出 live 结构化合成观察 old-observation，observedAt=t0，匹配并留存。
3. t0+1s revoke，revision 2。
4. t0+2s 重新 accept 同条件，revision 3。
5. runtime.observe(context, 原观察对象) 应拒绝新留存，实测 returned ok:true, retained:true, candidate.observationId='old-observation', revision:3。
现有测试只检查改口为不同标签的观察不再匹配以及撤销期间无 active 约定，未覆盖重建相同条件后旧观察重放。不要用“测试通过”降低要求；修订绑定、发生时间/新观察 receipt 的真实来源需明确，禁用旧观察复活但允许同视频确有新的真实观察。修复后重跑 S03/S04，加入该反例以及跨重启、仅静默条件改口等变种。不得用标题/ASR/静帧假造真实声学，当前生产 reader 尚无实际 evidence 构件，live 未开放。不新增模型调用或发送器。

## A03：普通长期身份记忆恢复缺口（源码核对；非本轮新实机复现）
会话 06 的 verify-recovery.mjs 普通 restoreBackupFiles 测试只恢复 detail-protection/revocations-v1.json；其长期身份记忆验证先显式 protectMemoryRollbackFiles 再 restoreBackupFiles，属于冷回退，不是普通旧长期记忆备份的保护证据。核对同 HEAD 的 overlay/dsh-dafeiyu-life/lib/data-backup.mjs 中 restoreBackupFiles，newContent 对 detail revocations、episodic、event-outbox、personality 作合并/保护，其余（含 long-term-memory/dafeiyu.json）直接使用 content。因此无法用该 10/10 开发者恢复探针消除会话 08 已特征化的 G1。普通完整/记忆恢复必须独立复现旧备份不会带回已删除内容；并与派生重放 G2、失去依据的主动队列 G3 区分。交会话 08 做隔离回归、会话 06 提供实际恢复探针；核心状态迁移须另审，不降低忘记契约。此处没有调用真实 restoreBackupFiles，不能声称本轮实机复现。

## 其他验收裁定
- 会话 02：先前发现的四类错误已通过独立断言；账本无跨进程锁、真实账号长期读写和完整账单未知，实施者日志仅 2/1130 行有完整观察，不是费用优化依据。保留原模型、推理和自主生活节律。
- 会话 03：非主人记忆文件注入修复在受控 bridge 模块通过；开发者真实 Host 矩阵 11/11 不等于本次重跑。仍要在最终组合候选上验证真实 Life/OneBot 同进程、真实 WS 入站/账户代次/撤权、诊断导出和桌面执行；不能把管理员身份等同 Life 主人。
- 会话 05：九项受控测试通过，不把 D04/D07 的状态未知和不重复执行当成实际部分结果回执修复。真实 DSH pipeline 丢弃 partial 仍待上游或有证据的本地解决方案；CUA 只读 handshake 不代表 E01–E08 操作通过。
- 会话 06：八项真实临时文件/SQLite 备份测试通过；热重载 13/13 和隔离 staging 90/90 是开发者证据，待整合后复验。A03 保持未关闭。
- 第三批会话 07/08 可继续隔离工作：不把 L0/L1 夹具当作实际业务/实机通过，不对 T07/T08 等任务标完成，不与会话05重复 T11，优先增补 A02/A03 反例。

## 整合门禁与交接
六条候选以 c095870 为共同基线；至少以下交叉文件需单一整合负责人，不允许顺序复制整个旧 patch：
- bridge.js（02/03），OneBot final-sync.patch（02/03/05/06），OneBot base patch（03）。
- architecture-boundaries.mjs（01/04）；01 的 440 节点完整分类需吸收 04 新的三个模块，状态所有权/配置/资源/legacy 清单随真实结构更新；verify-patch-apply.mjs（01/06）同时保留 AST 门禁与统一 patch-order。
- 所有候选均追加 PROJECT_PROGRESS 和 ARCHITECTURE_MIGRATION_LEDGER，合并须保留各自证据。
- 从最新集成 HEAD 另建整合候选，按业务源码逐段合流，重建 canonical 三层 patch，跑 Windows Node 24 全门禁、pinned parity、AST 与 S01–S06，核对 CI、真实 Host/Windows 复验。先解决 A02 并纳入回归、评审 A01/A03；不合 main、不生产部署、不解除 T07 门禁。
