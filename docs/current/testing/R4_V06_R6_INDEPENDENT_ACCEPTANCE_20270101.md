# R4-V06-R6 独立验收报告：PR #69 历史记忆备份导出占位修复

**结论：独立通过。**

- 任务：R4-V06-R6｜历史记忆恢复独立验收（T13/S16 备份恢复，关联 T08/S08 删除与恢复）
- 被测候选：PR [#69](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/69) `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`（tree `782d88697485222e3ebaa49bcff7fae7e00cb4af`；实现提交 `90983f88b2ab8e9aa4ddc4df308595a788da4908`，tree `52e8e24146a5ea5e68152d436e6b3bb612a22dee`）
- 固定开发基线：PR #65 `f8664335fc0616b637ca2648a1166a8eb12aa13e`（tree `a98ed74ca46069732a02c8f006b8b2609d90ef3a`）
- 上一轮退回报告：PR #68 `7507cb8cb16b1941e1c96141f79318e85bc3f483`（tree `b298e7a0e9e03b3de875730a21b237283493af38`）
- 管理核对：main `4a5143fd6176dbcc0b86119107a9f566186d3b60`；management/status `6f3786a61d692264b7cf23f30c1f50e6565d470f`（R14 任务卡）；候选未改锁定设计 01 blob `8b87958f6ece32057a82e15c7af890ee0e6745ad`、02 blob `75aaffc5c27c726ce166f43613b59173701d7937` 或 management/status。
- 环境：Windows 11（NT 10.0.26100）x64 真实 NTFS 临时目录；Node v22.23.4；Python 3.13.14；Git 2.55.0.windows.3；固定上游归档 `life-2.8.7.tgz` sha256 `c7d3a617…57b87`、`onebot-0.12.1.tgz` sha256 `6d7ca869…0aad3`。
- 范围与边界：仅隔离 staging / 合成数据；未修改候选代码、未合并、未部署、未接触真实 profile/记忆/凭据；不放行 T08/T13。

## 1. 验收结论摘要

| 验收内容 | 结论 | 关键证据（本轮独立复跑） |
|---|---|---|
| 真实上游历史备份导出格式复现 | PASS | 上游 `dsh-dafeiyu-life@2.8.7` 原样从 legacy-only 目录导出：canonical 为精确 7 键占位（`policy:{}`、无 `pendingCandidates`、`migration.legacySessionFiles:[]`），原始旧 session 保留；I-01 |
| 历史空占位 vs 真实空账本区分 | PASS | 占位精确结构；真实 store 空账本由真实迁移路径写出：8 键、默认 policy 13 键、`pendingCandidates:[]`、`migration.legacySessionFiles:['session-empty.json']`；两谓词互斥；I-01/I-02 |
| 合法记忆恢复、墓碑保留、删除不复活 | PASS | 真实上游历史包经普通恢复、冷回退、适配快照 facade 恢复合法记忆；活体墓碑保留、已删文本不复活；删除后再次恢复同一历史包仍不复活；I-03/I-04/I-07，原 25 项 H-01/02/03/04/06/07、原 24 项、原 13/15/8/8 项 |
| 损坏与歧义格式拒绝、恢复失败原子性 | PASS | 12 种歧义空 canonical（含旧源）在普通/冷/facade 三入口拒绝且字节不变/无残留；8 种损坏 canonical + 2 种损坏旧源拒绝；注入历史恢复第二文件提交失败字节精确回滚；I-06a/b/c，原 25 项 V-01～V-08、原 24 项 N-01/N-03/N-05 |
| H-05 原探针争议裁定 | PASS（原 H-05 仍记 FAIL，不计为候选阻断） | 原 façade 入参仅为 7 键空占位、无旧源；不能凭空重建 `LEGIT2`，也不能静默清空活体；候选明确拒绝且不改写活体为正确语义；见 §2、I-04 |
| 三分支分别验证 | PASS | 完整历史备份恢复合法记忆（I-03）；facade 缺旧源明确拒绝且不改活体（I-04/I-05）；facade 接收同内核合法适配快照并正确恢复且与普通/冷一致（I-03/I-04） |
| 原 25 项 / 24 项 / 历史对抗测试 | PASS（25 项 24/25，仅 H-05 原探针） | 候选：25 项 24/25（仅 H-05 harness TypeError）、24 项 24/24、13/13、15/15、8/8、8/8、read-save 4/4、mixedcase `textResurrected:false`；基线 #65：25 项 20/25、24 项 24/24 |
| Windows 并发、停止写入 | PASS（限定，见 §5） | 锁 8/8、重试 8/8、三进程 1 成功+2 busy 无残留、同秒压力 1000/1000、运行时并发 2 case 无损坏/复活/残留；V-09 与 I-08 停写 fence/检查点阻断普通历史恢复且不改字节 |
| 发行一致性、check-all、AST、固定 HEAD CI | PASS | 发行补丁重放 life 55 文件、onebot 36 文件逐字节一致；check-all 402/402（含设计锁）；AST 441 节点/1111 边/0 unresolved/2 既有环，forbidden/expandedCycles/boundaries 空；测试 CI run `52985561528`（pull_request，attempt 1，head `b587aa7…`，success，Node 24，job `check-all (windows-latest)` 全步骤 success） |

## 2. 重点裁定：原 H-05 探针争议

### 2.1 原始事实（不改写、不篡改历史失败记录）

- 固定原探针：PR #68 `7507cb8c…` 的 `docs/current/testing/r4-v06-r5-evidence/probes/r4-v06-r5-independent.mjs`（sha256 `bbb037c178a34d2514140c4238811bdc5da95ee82d781a1c94f4c2093e1d79f9`），本轮逐字节使用，未修改。
- 本轮独立复跑结果（Node 22.23.4，固定候选 stage）：**24/25**；唯一失败 `H-05`，与候选自报一致，日志保留 `logs/r5-independent-25-cand.jsonl`：
  - `H-05` 探针 `run3` 的 facade 分支把 `JSON.parse(bundle.files['long-term-memory/dafeiyu.json'])` 传给 `createLongTermMemory().restoreBackup(fi)`。该对象恰为 7 键占位：`memories=[]`、`traces=[]`、`deleted=[]`、`migration.legacySessionFiles=[]`、`policy={}`、无 `pendingCandidates`；活体目录也只写 canonical 墓碑，无任何旧 session 文件。
  - 旧 session 正文（`LEGIT`、`LEGIT2`）只存在于 `bundle.files` 中，仅供普通恢复/冷回退使用；公开 facade 入参根本没有旧源。
  - 候选实现 fail-closed 抛错后，探针 `r.facade.texts` 为 `null`，在 `r.facade.texts.includes(...)` 处产生 `TypeError`，因此原探针记录为 FAIL（`harnessError`），而非实现回归。

### 2.2 裁定

原 H-05 的 facade 分支在任何“不丢数据、不凭空重建”的正确实现下都不可满足：

1. 入参不含任何旧 session 内容，`LEGIT2` 无法从入参重建；要求恢复 `LEGIT2` 等于要求实现凭空造记忆。
2. 若 facade 不抛错而按空账本合并，则要么保留空活体（`recoversOther:false`），要么覆盖/清空活体记忆（H-06 类静默数据丢失）；任务明确要求“不能静默恢复为空”。
3. 因此正确语义是：**facade 缺少必要旧源时明确拒绝且不改写活体**。候选实现（`restoreBackup` 对原始导出占位抛错“历史导出空占位快照未包含原始旧 session 记忆…请使用人生记忆备份恢复入口”）符合该语义。

**裁定：保留原 H-05 为 FAIL 记录，不将其改判为 PASS，也不作为候选阻断项；另由独立边界探针 I-04/I-05 核对正确语义。**

### 2.3 独立边界探针 I-04/I-05 结果

独立边界探针 `probes/r6-independent-boundary.mjs`（本验收编写，合成数据、隔离临时目录）I-04 记录并验证：

- literal H-05 facade 入参键仅为 `deleted, memories, migration, policy, scope, traces, version`，`memories/traces/deleted` 均空、`migration.legacySessionFiles` 空、无 `pendingCandidates`，不包含 `LEGIT2` 文本或 `session-old`。
- facade 原始占位：明确抛错（匹配 `占位|历史|无法判定`），活体目录快照逐字节不变、无 `.tmp/.restore-/.bak` 残留、原墓碑仍在、未恢复非法内容。
- 普通恢复与冷回退（同一历史包）：均恢复 `LEGIT2`，不复活已删 `LEGIT`，并保留活体 `LEGIT` 墓碑。
- facade + 同内核合法适配快照（public `createLifeMemoryBackup` 对同一 legacy 目录适配后的 canonical）：恢复 `LEGIT2`、保留 `LEGIT` 墓碑、不复活已删文本；其 memory/deleted 集合与普通/冷一致。
- I-05 额外覆盖：facade 对缺旧源占位在“有活体记忆”“无文件空目录”“完整备份包装 `memory` 字段”三种输入下均拒绝且不写文件/不改字节；真实权威空账本快照可被 facade 正常接受为空恢复。

## 3. 独立边界探针全量结果（10/10 PASS）

脚本：`docs/current/testing/r4-v06-r6-evidence/probes/r6-independent-boundary.mjs`；日志：`logs/r6-independent-boundary-cand.jsonl`（候选 stage）。

| 编号 | 断言 | 结果 |
|---|---|---|
| I-01 | 真实上游 2.8.7 legacy-only 导出 = 7 键占位 + 原样旧 session，stage inspection 接受 | PASS |
| I-02 | 真实 store 迁移写出的空账本（8 键/默认 policy/pending/migration）权威，陈旧旧源三入口均不回填 | PASS |
| I-03 | 真实上游历史包普通/冷/facade 适配快照恢复全部合法记忆、保留墓碑、已删不复活，三入口一致 | PASS |
| I-04 | H-05 literal facade 输入仅空占位无旧源：拒绝不改活体；普通/冷/适配 facade 恢复另一合法记忆并留墓碑 | PASS |
| I-05 | facade 缺旧源占位三态拒绝不改写/不建文件，权威空账本快照可接受 | PASS |
| I-06a | 12 种歧义空 canonical（有旧源）O/C/F 全部拒绝、字节不变、无残留 | PASS |
| I-06b | 8 种损坏 canonical + 2 种损坏旧源 O/C/F 全部拒绝、字节不变、无残留 | PASS |
| I-06c | 注入历史恢复第二文件提交失败：活体字节精确回滚、无临时残留 | PASS |
| I-07 | 恢复后删除，再恢复同一历史包不复活，其他合法记忆与墓碑保留 | PASS |
| I-08 | 停写 fence/检查点阻断普通历史恢复且活体字节不变；解除后恢复成功 | PASS |

## 4. 历史测试与回归复跑（候选 stage）

命令与原始日志见 `REPRODUCE.md` 与 `logs/`；固定探针均取自 PR #62/PR #68 固定提交，未改。

| 探针/套件 | 基线 #65 `f8664335…` | 候选 #69 `b587aa7…` | 日志 |
|---|---|---|---|
| PR #68 独立 25 项 | 20/25（H-01/02/05/06/07 FAIL） | **24/25**（H-01/02/03/04/06/07 PASS；仅原 H-05 FAIL，见 §2） | `r5-independent-25-*.jsonl` |
| PR #62 原 24 项 | 24/24 | **24/24** | `r4-independent-24-*.jsonl` |
| PR #55 原 13 项对抗 | — | **13/13** | `pr55-13-adversarial-cand.jsonl` |
| PR #49 原 15 项功能 | — | **15/15** | `r2-functional-15-cand.jsonl` |
| PR #40 功能 / 备份 | — | **8/8、8/8** | `pr40-functional-8-cand.jsonl`、`pr40-backup-8-cand.jsonl` |
| 读保存 4 类 / 混合大小写复现 | — | 4 类均抛错且字节不变；`textResurrected:false` | `read-save-cand.jsonl`、`mixedcase-repro-cand.jsonl` |
| 一致性脚本（候选 13 项） | — | **13/13** | `consistency-cand.txt` |
| `verify-recovery --stage` | — | **13/13** | `verify-recovery-cand.txt` |
| 锁 / 重试 | — | **8/8、8/8** | `lock-8-cand.jsonl`、`retry-8-cand.jsonl` |
| 受控三进程并发 | — | **1 成功 + 2 busy，唯一目录，无残留** | `concurrency-3proc-cand.jsonl` |
| 同秒压力 1000 | — | **1000/1000** | `stress-1000-cand.jsonl` |
| 运行时读写与恢复并发 | — | 2 case **无损坏、无复活、无残留**（瞬时 EPERM 实际计数见 §5） | `runtime-concurrency-cand.jsonl` |

## 5. 门禁、发行、AST、CI 与 Windows 观察

- **check-all**：`402/402` 通过；语法 186 文件、补丁覆盖（life 54 补丁文件/1 保持上游/2 增量层；onebot 36/0/2）、隐私扫描（273 文本文件）、设计基线锁定指纹验证、离线测试 62 文件全部通过。日志 `logs/check-all-cand.txt`。
- **发行补丁重放 / 一致性**：`verify-patch-apply --local-archives` life 55 文件、onebot 36 文件逐字节 LF 归一一致；`verify-runtime-overlay`、`verify-identity-memory-runtime`、`verify-session-rebind` 通过。日志 `logs/patch-apply-cand.txt`、`logs/patch-apply-ast-cand.txt`。
- **AST（acorn 8.15.0）**：441 节点 / 1111 边 / 0 unresolved / 2 既有环；`forbidden:[]`、`expandedCycles:[]`、`boundaries:[]`；`ast-audit/verify.mjs` 提取与图夹具通过。日志 `logs/patch-apply-ast-cand.txt`、`logs/ast-verify-cand.txt`。
- **停止写入**：原 V-09 fence/检查点阻断普通恢复且字节不变；本独立 I-08 对真实历史包同样阻断、解除后恢复成功；cold protect 纯变换与 facade 不检查 fence 属既有入口不对称观察（未由本候选引入）。
- **Windows 并发与瞬时 EPERM**：锁/重试/三进程/同秒压力/运行时并发不变量均通过。本机运行时并发实际观测：writer restore ok 507 / threw 54（EPERM 54）；peer write ok 2035 / threw 50（EPERM 50）；reader restore ok 499 / threw 2（EPERM 2）；peer read ok 26139 / threw 0；最终 canonical 可解析、无复活、无残留。瞬时 EPERM 旧底层根因仍属既有保留观察，不宣告解决；不同轮次计数随调度波动，不影响本轮不变量结论。
- **固定 HEAD Windows CI**（测试记录）：run `52985561528`（CI，event `pull_request`，attempt 1，head `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`，conclusion `success`，Node 24）；job `check-all (windows-latest)` 全部步骤 success（含语法/补丁/隐私/离线测试、固定上游补丁应用、AST 夹具、发行 AST 审计、依赖清单证据）。日志 `logs/ci-evidence-candidate.json`。

## 6. 非阻断观察与保留限制

1. 候选报告称“未知/歧义空 canonical 6 种三入口均拒绝”仅在**同时存在旧源**时对普通/冷成立；无旧源的歧义空 canonical 在普通/冷会按空内容恢复，而 facade 始终拒绝。核心安全语义（有旧源时不能猜、facade 无旧源时拒绝不改活体）满足；建议后续在报告中精确限定或统一入口口径。
2. `isAuthoritativeEmptyIdentityLedger` 对 `policy` 额外键较宽容（要求全部默认键有限，但不拒绝多余 policy 键）；可视为向前兼容配置，不作为本轮阻断。
3. 本机仅 Node v22.23.4；Node 24 证据来自固定 HEAD Windows CI。仅隔离合成数据与临时目录，未测真实 profile/宿主/渠道/模型，未验证掉电或二次磁盘故障下的跨文件全局原子性（仍依赖停机停写）。
4. 未修改候选代码、未合并、未部署、未改变锁定设计/management/status，不放行 T08/T13。

## 7. 证据与复现

- 复现说明：`docs/current/testing/r4-v06-r6-evidence/REPRODUCE.md`
- 本验收独立边界探针：`docs/current/testing/r4-v06-r6-evidence/probes/r6-independent-boundary.mjs`
- 原 25 项探针原样副本：`docs/current/testing/r4-v06-r6-evidence/probes/reference-r4-v06-r5-independent.mjs`（sha256 同 PR #68 固定文件）
- 全部日志：`docs/current/testing/r4-v06-r6-evidence/logs/`，校验清单：`SHA256SUMS.txt`
- 固定 SHA 摘要：候选 `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`；实现 `90983f88b2ab8e9aa4ddc4df308595a788da4908`；基线 `f8664335fc0616b637ca2648a1166a8eb12aa13e`；退回报告 `7507cb8cb16b1941e1c96141f79318e85bc3f483`。
