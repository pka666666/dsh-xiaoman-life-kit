# R4-VH08-G3-R6 独立验收报告｜回退协议增量（仅 N1 阻断修复）

- 日期：2027-01-02
- 项目：`pka666666/dsh-xiaoman-life-kit`
- 会话名称：`R4-VH08-G3-R6｜回退协议增量验收`（当前平台未提供会话改名接口，名称按任务卡登记）
- 固定验收对象：PR #90，head `8c88a3fa37af5a4075bd8141db3e2e28c47f45f1`
- 实现提交：`1b592a65bef98a6927ea4545bde62ce527ab147f`
- 父基线：`979a9dba91e36335ba4487a0904459fda197f0b2`（PR #86 head，N1 阻断所在基线）
- 固定旧版参考源：`cc63507703268756d1e9bd59f92fba08698e53ba`（C08）
- 结论：**本轮 N1 阻断问题关闭（通过）**。在固定对象与限定范围内，未发现 N1 残存阻断；不宣告 PR 整体合并、部署或上线放行，不扩展回退协议功能范围。

## 1. 范围、约束与执行边界

本轮仅复核 N1：无闸门窗口（释放闸门后、独立 reconcile 恢复保护前）导致旧 `prepare` 资格失效后，仍可被 `authorizeRollback` 放行旧版写回的问题，以及修复声明中的收紧、原子性、异常退出、重复调用与重新校验后的合法授权行为。

- 全程在 Linux x64 云主机、隔离临时目录中的真实 SQLite（WAL）与真实子进程上执行，仅替换时钟与消息通道；固定旧版 C08 桥来自 `cc635077`。
- 未执行真实生产回退、未操作生产数据、未连接真实 QQ/外发通道；未修改产品代码、候选测试或冻结 CI/证据文件。
- 证据分支基于固定 head `8c88a3f` 仅追加本报告、独立探针与脱敏证据。
- 未发送 PR 评论、review、@ 或任何 GitHub 通知；未合并、未部署。
- 原独立 9 项从退回报告提交 `1841b25960de8e6786e94b0d937a5738a300bf7c` 原样提取后复跑（probes SHA-256 `8afbb152…`，worker SHA-256 `a75643c9…`），提取文件未纳入本证据分支。

## 2. N1 修复代码审查要点

固定 head 相对父基线的产品代码改动仅 `scripts/rollback-prepare.mjs`（+44/-9），测试改动为 R6 新增 6 项及 R5 既有测试一处断言对象修正；`8c88a3f` 仅追加报告与证据 JSON。

1. **窗口登记同事务使旧 prepare 失效**：`reconcileRollback` 识别无闸门窗口后，在单个 `BEGIN IMMEDIATE` 事务内写入 `outbox.rollbackUnprotectedWindow=1`、删除 `outbox.rollbackPrepared` 与 `outbox.rollbackSnapshot` 绑定、并武装未授权闸门；任一步失败整体回滚，原快照文件不改动。
2. **授权硬阻断**：`authorizeRollback` 仅在 `rollbackAuthorized && !unprotectedWindow` 时走 `already-authorized` 快速路径；存在窗口标记时不再走快速路径，`unprotected-window` 作为独立阻断码加入，即使旧校验标记/快照绑定被篡改恢复也拒绝，拒绝不写入授权。
3. **prepare 不绕过且先收紧**：只有已授权且无窗口标记才返回 `noop-already-authorized`；存在窗口标记时先执行 `tightenStaleAuthorizationForPrepare`（同事务写窗口标记、清除旧标记/绑定、撤销授权为 `0`、恢复武装闸门），再进入停写核对、快照复用、迁移与结算；完整重新校验成功后才在武装事务内写入新校验标记并原子清除窗口标记。失败、强杀或武装失败时保持窗口标记或至少保持武装未授权，重新授权必须显式再次调用。
4. **重新校验不能洗白窗口写入**：同一周期快照被复用后仍与当前状态做结算后比对，窗口期间新增/变更的旧版写入会被 `after-settlement` 漂移检出并中止旧周期，旧快照归档，新周期按当前真实状态重新快照校验。
5. **遗留态边界（非阻断）**：对旧版 bug 可能留下的“已授权 + 窗口标记”库，`authorizeRollback` 会拒绝且不返回成功，但拒绝调用本身不会重写既有 `authorized=1` 标志；`prepareRollback` 与 `reconcileRollback` 都会在迁移前撤销旧授权并恢复未授权闸门（IND-R6-06 及补充核查）。运维上应执行 prepare/reconcile 收紧，不得把一次 authorize 拒绝当作已恢复保护。该点属于遗留态恢复路径说明，不扩大本轮范围。

## 3. 独立探针与复验结果

| 检查 | 对象 | 结果 | 证据 |
| --- | --- | --- | --- |
| 原独立 9 项 | 候选 `8c88a3f` | **9/9 通过**（原阻断项 IND-R5-03 通过） | `original-r5-independent-9-candidate.log` |
| 原独立 9 项基线对照 | 基线 `979a9db` | 8 通过 / 1 失败（仅 IND-R5-03 失败） | `original-r5-independent-9-baseline-red.log` |
| 候选新增 6 项 | 候选 `8c88a3f` | **6/6 通过** | `candidate-r6-6.log` |
| 候选新增 6 项基线对照 | 基线 `979a9db` | 1 通过 / 5 失败 | `baseline-r6-6-red.log` |
| 本轮独立 6 项 | 候选 `8c88a3f` | **6/6 通过** | `independent-r6-probes-candidate.log` |
| 本轮独立 6 项基线对照 | 基线 `979a9db` | 0 通过 / 6 失败 | `independent-r6-probes-baseline-red.log` |
| 历史 R5 回退 11 项抽样 | 候选 | **11/11 通过** | `historical-r5-11.log` |
| 历史 R3/R4 回退 27 项抽样 | 候选 | **27/27 通过** | `historical-r3-r4-27.log` |
| 历史 S11 时区抽样（UTC0 / GMT+8 / GMT+14） | 候选 | 每组 **13/13 通过** | `historical-s11-timezones.log` |
| 本地 Linux check-all | 候选工作树 | 语法/补丁覆盖/隐私扫描/设计基线锁定通过；离线 509 项中 506 通过、2 项平台相关既有失败（Windows 路径 wrapper/备份配置）、1 跳过 | `candidate-check-all-linux.log` |
| 隐私扫描（候选） | 固定 head 工作树 | `ok: true`，310 文件 0 命中 | `privacy-scan-candidate.json` |
| 隐私扫描（证据分支） | 证据分支最终树 | `ok: true`，318 文件 0 命中 | `privacy-scan-evidence-branch.json` |

本轮独立探针文件：`test/acceptance/r4-vh08-g3-r6-independent-probes.test.mjs`（SHA-256 `f38e0e62…`）与隔离 worker `test/acceptance/r4-vh08-g3-r6-independent-worker.mjs`（SHA-256 `08541d95…`）。

### 3.1 六方面独立核查结论

1. **旧 prepare 资格失效**（IND-R6-01/03/04/05）：窗口登记后 `rollbackPrepared=null`、校验标记与快照绑定键在同一事务内清除、快照文件 SHA-256 不变、活动周期保留；即使把旧标记/绑定篡改恢复，`authorize` 仍以 `unprotected-window` 拒绝；真实旧版 C08 窗口内入队被 `rollback-gate` 拒绝。
2. **无保护窗口后的授权拒绝**（IND-R6-01/05/06）：正常窗口态重复 4 次 `authorize` 均以 `unprotected-window`（伴随 `prepare-verification-missing`/`snapshot-binding-missing`）拒绝；旧版 INSERT/UPDATE/DELETE 均被三条闸门触发器拒绝；遗留“已授权+窗口标记”态 `authorize` 不再返回 `already-authorized`，真实 C08 入队失败且 0 外发。
3. **事务原子性**（IND-R6-02）：在窗口登记事务的旧标记删除处注入失败，窗口标记随回滚消失、旧标记/绑定原样保留、闸门未留半套；在删除后安装闸门 DDL 并写闸门标志处注入失败，已创建的 3 条触发器、删除与窗口标记一并回滚；遗留态收紧失败如实返回 `failClosed=false/requiresManualStop=true/requiresFreshPrepare=true`；重新 prepare 武装事务写新标记失败时窗口标记保留、校验标记不出现、保持武装未授权。
4. **异常退出**（IND-R6-03，真实子进程 SIGKILL）：窗口后 prepare 在收紧+快照后、迁移前被强杀：窗口标记保留、无校验标记、武装闸门有效、不可授权，重试 prepare 成功；无闸门窗口 reconcile 在 `tightened`（事务已提交）后被强杀：标记保留、旧 prepare 已失效、闸门仍武装未授权，重复 reconcile 仍拒绝关闭；prepare 在 `gate-armed` 提交后被强杀：窗口标记已清、新校验标记已绑定、仍为武装未授权，之后仅可显式合法授权。候选 R6-T4 同一边界亦通过。
5. **重复调用**（IND-R6-01/06）：重复 authorize 持续拒绝且不改变受保护状态；重复 reconcile 均返回 `unprotected-window-detected`、`cycleClosed=false` 且不放松保护；重复 prepare 保持未授权并复用原快照；重新校验后重复 authorize 幂等返回 `already-authorized`，此时 prepare 才恢复 `noop-already-authorized`。
6. **重新校验后的合法授权**（IND-R6-04/05/06）：窗口期间真实旧版写入（pending 行）后，同周期 prepare 检出 `after-settlement` 漂移、`cycleAborted=true`、列明新增行并中止旧周期，闸门保持武装未授权，旧快照留存归档；新周期按当前状态重新快照校验成功后仍需显式授权，原有与窗口写入行均保留。无窗口写入时同一周期重新 prepare 成功并清除窗口标记，显式授权后真实固定旧版 C08 桥恰发送 1 条普通分享，重复 flush 不重发，最终 reconcile 成功且 seen/日额度连续。

## 4. 固定 CI 与发行证据核验

- 固定 head `8c88a3f` 的 `CI / pull_request` [run 记录](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53282193325)：`completed / success`，`check-all (windows-latest)` 全部步骤成功，包括语法/补丁覆盖/隐私扫描/离线测试、补丁叠加对比、隔离 AST 解析器安装、真实 AST 提取验证、发行补丁依赖图 AST 审计与依赖清单证据保留。
- 实现提交 `1b592a6` 的 [run 记录](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/53281821155)：`completed / success`，同一门禁全部成功。
- 两次 CI 的 `dependency-inventory` 制品均存在且未过期，各含 `dependency-inventory.json` 与 `dependency-inventory-ast.json`，两次运行对应文件 SHA-256 完全一致（详见 `fixed-ci-and-release-evidence.json`）。
- 固定 head 的 10 个 PR 改动文件经 GitHub Contents API 回读 Git blob SHA，与本地候选工作树 `git hash-object` 10/10 一致（`head-blob-readback.json`）。
- 候选证据声明与独立复现一致：基线 R6 6 项为 1 通过/5 失败、基线独立 9 项为 8 通过/1 失败；Windows CI 两提交均成功。

## 5. 未覆盖与说明

- 本轮不对 N1 之外的其它回退协议改进、PR 整体合入、真实生产环境执行或运维停写停机流程背书；未连接真实消息发送通道。
- 本地 Linux `check-all` 的 2 项失败为既有 Windows 路径/命令生成相关测试在 Linux 下的平台差异，固定 Windows CI 已全部通过；与本次回退协议改动无关。
- 证据目录：`docs/testing/evidence/r4-vh08-g3-r6-independent/`；本报告位于 `docs/testing/R4_VH08_G3_R6_INDEPENDENT_ACCEPTANCE_20270102.md`。
