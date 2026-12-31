# R4-V06-R4 独立验收报告（备份恢复第四轮修复）

- 日期：2026-12-31
- 任务编号：R4-V06-R4；职责：接替异常终止的旧会话，完成备份恢复独立验收
- 仓库：`pka666666/dsh-xiaoman-life-kit`
- 固定候选：PR #58 `fix(recovery): separate readonly identity recovery from maintenance commits (R4-D06-R4)`，HEAD `dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`（tree `2f28a53d8a4c9cc8a921f3d911442349e8a53e1c`，父/基线 `71054799ba47807504187a1fde5c822de5e2420c`，1 个提交、6 文件 +734/-135）
- 对照基线：PR #51 HEAD `71054799ba47807504187a1fde5c822de5e2420c`（tree `43802f7611594b54c8ebbf3c595d50d1f4a0e08e`）
- 上轮独立退回报告：PR #55 HEAD `615f6702f4b23f83bc767b64f5f50f7098883a29`
- 备选说明：PR #60 仅作为备选保留，本轮未替换、未读取为验收对象，也未重做 R4-D06-R4 开发。
- 结论：**FAIL（不通过，退回修复）**。候选修复了 PR #55 指出的全部 5 项失败反例（原 13/13、原 #40/#49 全部通过、候选新增 6/6），但本轮独立反例命中 2 项失败（N-02e、N-02f）：旧 session 文件在“运行时迁移”和“旧备份适配”两条路径采用不同文件名排序，导致同文重复项选出不同存活 ID；迁移后删除该记忆再恢复迁移前的合法旧备份时，已删除的同一文本以新 ID 复活。该失败直接违反 T08/T15 的“删除后恢复不能使旧内容复活”与 01“恢复备份时重放删除与撤回决定”，因此本候选不接受为可放行；T08/T13 整体不放行。

## 1. 接手核查、范围与边界

- 远端核查：`codex/r4-v06-r4-*` / `acceptance/r4-v06-r4-*` 分支不存在；PR #58 的评论、review 与 review comments 均无 R4-V06-R4 交付；GitHub issues/PR 搜索 `R4-V06-R4` 未发现独立验收报告。仅发现旧会话遗留的本地临时工作目录：其中 24 项独立探针日志已部分产出（22 通过、2 失败），但并发探针日志为空，且探针自身存在未创建 `long-term-memory` 目录、未等待子进程退出的缺陷。没有可被主控签收的完整远端交付。
- 处理方式：不信任旧日志与旧结论；核对其探针逻辑后可复用部分探针源码，修复探针夹具缺陷，然后在本会话全新独立工作区从固定 SHA 重建候选/基线 staging，全部探针、门禁和证据重新执行、重新生成；未重复任何开发工作，未创建重复开发候选，未修改候选分支或 `management/status`。
- 锁定设计依据（只读，main 当前版本）：`小满-01` §4/§7 记忆与恢复（“恢复备份时重放删除与撤回决定”）、`小满-02` §2 T08/T15 与 S16（“删除后再次检索、反思和恢复都不能使旧内容复活”“删除决定仍有效”）、`小满-04` §1/§2/§6（记忆内核负责校验、迁移、恢复规则；全量备份恢复走独立维护入口）、设计基线锁定记录。
- 环境：Windows 11 Home China（Windows NT 10.0.26100.0，win32 x64），真实 NTFS 隔离临时目录；Node.js v24.22.3（主）与 v22.23.4（缺陷复现复跑）；Python 3.13.14；Git 2.55.0.windows.3。上游归档 `dsh-dafeiyu-life@2.8.7`（sha256 `c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`）与 `dsh-onebot-qq@0.12.1`（sha256 `6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3`）与 PR #55 固定值一致。
- 范围：全部为合成数据与隔离 staging；未接触生产 profile、真实账号或真实记忆；未合并、未部署、未真实外发、未放行 T08/T13。

## 2. 验证结果总表

| 验收项 | 结论 | 证据摘要 |
|---|---|---|
| 复现 PR #55 原 13 项对抗测试 | PASS | 候选 **13/13**；基线 **8/13**，失败恰好为 X-01、X-02、X-03a、X-03b、X-04 |
| 复验 PR #40、#49 原反例及 PR #58 新增 6 项 | PASS | PR #49 原功能：候选 15/15、基线 #51 15/15；PR #40 功能/备份：候选与基线各 8/8；PR #58 新增 6 项：候选 **6/6**、基线 **0/6** |
| 普通恢复 / 冷回退 / 公开 facade 一致性及状态所有权 | FAIL | 共享规则与只读读取已落地，但独立 24 项探针 **22/24**；N-02e/N-02f 失败：旧 session 双路径排序不一致，删除内容可被旧备份复活（阻断 B-R4-1） |
| 超容量导致删除账本丢失 | PASS | X-01/X-02/X-03a、N-01a/b/c、N-03j、正常读取四类超限（deleted 1501、memories 5001、traces 101、legacy 1501）全部写前拒绝、字节不变、无 tmp 残留 |
| 已删除记忆复活 | **FAIL（阻断）** | 一般墓碑/同文异 ID/重复恢复/删除后再恢复/recall 均 PASS（X-09、N-08a–d 等）；但 N-02f 混合排序旧 session 场景下删除文本复活 |
| 旧 session 与 canonical 冲突 | FAIL（同一缺陷） | N-02a–d PASS（canonical 优先、缺失/损坏旧源拒绝、无 canonical 时纯旧源全拒）；N-02e/N-02f FAIL（运行时迁移 vs 备份适配排序不一致） |
| 缺失、空或损坏 canonical | PASS | N-03 八类（0 字节、截断 JSON、数组、null、错误版本、缺 traces、BOM、非法行）+ 目录类型 + 修复溢出均全入口拒绝、零写、无残留；X-09 缺当前文件仍重放备份自身墓碑 |
| 恢复失败前发生隐式写盘 | PASS | X-03b、N-05a–d、N-06a–d：失败恢复前不改写活体；提交/回滚故障以 AggregateError 报告；正常读取仅在合法维护时落盘 |
| 正常读取截断后保存 | PASS | 正常读取超限矩阵全部抛错且字节不变；`fromRaw` 不再截断、`writeStore` 先校验后写；5000 条满记忆新增会按既有策略淘汰最旧记忆但删除账本保留（观察项） |
| 运行时读取与恢复并发 | PASS（限定观测） | 两 case 无损坏、无复活、无残留；恢复与写入出现 Windows 瞬时 EPERM（writer 侧恢复 53 次、写入 55 次；reader 侧恢复 8 次、读取 30429 次零错），不替代离线停写要求 |
| 锁、故障注入、重试、并发、压力 | PASS | 锁 8/8、重试 8/8；受控三进程 6/6 均 1 成功 + 2 busy、唯一目录、manifest 正常、无残留且胜出者轮换；同秒压力两轮各 1000/1000；`verify-recovery.mjs` 连续 4 次 13 PASSED/0 FAILED |
| 真实 Windows 隔离文件系统 | PASS | 全部在真实 Windows NTFS 临时目录执行；`check-all` 399/399 全部门禁通过（183 文件语法、补丁覆盖 54+36、隐私扫描 0 命中、设计锁通过） |
| 发行一致性、AST 与 Windows CI | PASS | 补丁重放 55+36 文件逐字节 LF 归一一致；AST 441 节点/1110 边/0 unresolved/2 既有环/forbidden 与 expandedCycles 空/boundaries 空；固定 SHA 的 Windows CI run 全步骤 success |
| 旧 EPERM 偶发根因 | 未闭合（保留） | `memory-files-backup.mjs` 与基线逐字节一致；有界重试探针 8/8；根因仍未证实，不宣告已解决 |

## 3. 阻断缺陷（必须修复后再验）

### B-R4-1 旧 session 迁移与旧备份适配文件名排序不一致，删除后的记忆文本经恢复复活

**定位**：候选新增两条旧格式规范化路径使用不同文件名排序：

- 运行时/恢复读取当前状态：`overlay/dsh-dafeiyu-life/lib/identity-memory-store.mjs:168`
  `readdirSync(storeDir).filter(...).sort()`（默认 UTF-16 码元排序，`session-B.json` 排在 `session-a.json` 前；`-` 排在 `_` 前）。
- 旧备份适配：`overlay/dsh-dafeiyu-life/lib/data-backup.mjs:866`
  `.sort(([a],[b])=>a.localeCompare(b))`（区域排序，`session-a.json` 排在 `session-B.json` 前；`_` 与 `-` 次序也不同）。

`normalizeLegacySessionStores` 对同文重复项按输入顺序“先到先留”，因此两条路径对同一份旧目录选出的存活记忆 ID 不同（`from-B` vs `from-a`）。备份适配的结果固化进新建备份的 canonical，而活体迁移后也只记得自己选中的 ID 的墓碑，二者 ID 不一致；恢复时同文异 ID 按既定规则保留，于是被删除的同一文本重新出现。

**独立最小复现**（`probes/r4-v06-r4-mixedcase-repro.mjs`，Node 24 与 Node 22 输出一致）：

1. 活体目录只有旧文件 `session-a.json`（记忆 `from-a`）与 `session-B.json`（记忆 `from-B`），两者文本完全相同；
2. 用公开备份入口从该目录导出备份：备份适配（localeCompare）产出 `from-a`；
3. 正常 `list()` 触发活体迁移（默认 sort）：canonical 写入 `from-B`，`legacySessionFiles` 为 `["session-B.json","session-a.json"]`；
4. 删除 `from-B`：活体记忆为空，墓碑为 `["from-B"]`；
5. 恢复步骤 2 的合法旧备份：当前墓碑 `from-B` 与备份记忆 `from-a` 不同 ID，合并规则保留 `from-a`，`textResurrected: true`。

实际输出：

```
{"phase":"after-migration","preIds":["from-a"],"liveIds":["from-B"],"canonicalIds":["from-B"],"legacyFiles":["session-B.json","session-a.json"]}
{"phase":"after-delete","victim":"from-B","removed":true,"memories":[],"tombstones":["from-B"]}
{"phase":"after-restore-legacy-backup","memories":["from-a"],"tombstones":["from-B"],"textResurrected":true}
```

**独立探针结果**：

- `N-02e`（备份侧与活体侧迁移应选出同一存活 ID）：`liveSideMigrationIds:["from-B"]`，`backupSideColdIds:["from-a"]`，`backupSideOrdinaryIds:["from-a"]` → FAIL。
- `N-02f`（混合大小写旧文件名下，迁移后删除，再恢复迁移前备份）：恢复后 `memories:["from-a"]`、`resurrected:true`，而删除后墓碑为 `from-B` → FAIL。

**触发面并非单一极端命名**：候选正则 `^[a-zA-Z0-9_-]+\.json$` 允许大小写与 `-`/`_`；实测多组合法文件名在两种排序下顺序相反，例如 `session-a.json` vs `session-B.json`、`Z.json` vs `a.json`、`session-1.json` vs `session_1.json`、`A.json` vs `a.json`。因此这不是单个生僻命名，而是两条路径排序规则不统一造成的确定性问题。

**影响与违反**：删除后的同一记忆文本通过合法备份恢复重新出现，违反 `小满-02` T08“删除后再次检索、反思和恢复都不能使旧内容复活”、T15“已删除信息不再现”、S16“删除决定仍有效”，以及 `小满-01`“恢复备份时重放删除与撤回决定”。此外同一份旧目录经“当前状态读取”和“备份导出”得到不同 canonical 记忆 ID，违背三入口共用同一当前状态语义的候选设计声明。基线 #51 同样不满足该场景，但候选新增了旧备份适配路径且仍不一致，因此属于本候选阻断项。

**建议**：为旧文件名定义唯一、与区域设置无关的稳定排序键（例如统一按码元排序或统一显式排序键，并让 `identityBackupFiles` 与 `readIdentityState` 共用同一函数）；更彻底的是让备份适配与运行时迁移调用同一 `normalizeLegacySessionStores`（或同一规范化纯函数），并补充回归测试：旧目录含大小写/`-`/`_` 混合文件名与重复文本，导出备份、正常读取迁移、删除、恢复旧备份后删除文本必须不复活。

## 4. 详细验证结果

### 4.1 上轮 13 项与 #40/#49 原反例、PR #58 新增 6 项

- `probes/pr55/r4-v06-r3-adversarial.mjs`：候选 13/13、基线 #51 8/13（失败 X-01、X-02、X-03a、X-03b、X-04）。PR #55 三处阻断（超容量删除账本截断、facade 失败前隐式修复写盘、旧 session 删除账本三入口不一致）在候选上均已修复。
- `probes/pr55/r4-v06-r2-functional.mjs`（PR #49 原 15 项功能/反例）：候选 15/15、基线 #51 15/15；#51 已包含原四反例修复，本候选未回退。
- `probes/pr55/pr40/r4-v06-functional.mjs`、`r4-v06-backup.mjs`：候选与基线各 8/8（F5–F8、B5–B8 等）。
- `scripts/verify-identity-recovery-consistency.mjs`（候选新增 6 项）：候选 **6/6**、基线 **0/6**；覆盖多源迁移顺序、聚合越界、1500 删除边界、修复溢出、legacy-only 备份适配与真实 fs 注入/会话恢复账本回退。但该脚本与候选自测未覆盖混合大小写/`-`/`_` 文件名在“活体读取”与“备份适配”之间的排序不一致。

### 4.2 三入口一致性与状态所有权

`identity-memory-restore.mjs` 为无 import 的纯规则模块；普通恢复、冷回退、公开 facade 均调用同一恢复合并规则与同一当前状态读取（`readIdentityMemoryRecoveryState`）；`memory-files-backup.mjs` 与基线 sha256 一致（`40efc85bd8281d833d5c3002e46e4d235b860f078bec35b55c975fbce6903e08`），未新增第二持久库。独立探针 24 项详细分类如下：

- 通过 22 项：N-01a/b/c、N-02a/b/c/d、N-03 全部 8 类损坏 canonical、N-03i、N-03j、N-05a/b/c/d、N-06a/b/c/d、N-08a/b/c/d（含 OBS-N-05d）。
- 失败 2 项：N-02e、N-02f（见第 3 节）。
- 基线 #51 的 N-02 子集为 2/6 通过（N-02c/d/e/f 失败）；候选修复了 N-02c/d，但 N-02e/f 仍未通过。

### 4.3 独立负例逐项

- **超容量导致删除账本丢失**：PASS。当前 1500 墓碑 + 备份 1 条新墓碑，O/C/F 一致拒绝且活体不变；当前/旧文件聚合 1501 墓碑拒绝且不写 canonical；正常 `remove()` 在满 1500 墓碑时拒绝且字节不变；满墓碑时修复非法确定性事实也拒绝，不淘汰旧墓碑。
- **已删除记忆复活**：一般场景 PASS（普通/冷/facade 的墓碑匹配、同文异 ID 保留、重复恢复幂等、删除后再恢复不复活、已删文本不出现在 list/status）；**N-02f 混合排序旧 session 场景 FAIL**。
- **旧 session 与 canonical 冲突**：N-02a/b/c/d PASS（canonical 存在时忽略/容忍损坏旧源并以 canonical 为准；无 canonical 时任一损坏旧源阻断全部迁移、不写半成品；无 canonical 的杂散 `*.json` fail-closed）；N-02e/f FAIL。
- **缺失、空或损坏 canonical**：PASS。0 字节、截断 JSON、数组、null、错误版本、缺 traces、BOM、非法行、目录类型全部全入口拒绝且零写；缺失 canonical 时备份自身墓碑仍生效；缺失长期记忆目录同样正确。
- **恢复失败前发生隐式写盘**：PASS。X-03b（非法确定性事实 + 畸形行导致失败）三入口均活体字节不变；N-05a 二文件提交故障回滚 identity 字节一致；N-05b facade rename 失败无残留；N-05c 提交+回滚双故障抛 AggregateError 不冒称成功；N-06 系列正常读取仅在合法迁移/修复时写盘，失败（注入 EPERM）无半成品/临时文件。
- **正常读取截断后保存**：PASS。正常读取 1501 删除、5001 记忆、101 traces 及旧文件聚合 1501 删除均抛错且目录字节不变；满 1500 删除 + 需修复事实的正常读取也拒绝且不改写；5000 条已有记忆时新增按既有容量策略淘汰最旧记忆，墓碑保持 3 条不变（既有策略观察，不是删除账本截断）。
- **运行时读取与恢复并发**：观测通过。writer 并发：恢复 679 成功/53 瞬时 EPERM，写入 2513 成功/55 瞬时 EPERM，最终 canonical 可解析、无 `gone` 复活、无残留，317 条并发写入保留；reader 并发：读取 30429 次零错，恢复 711 成功/8 瞬时 EPERM，最终可解析、无复活、无残留。EACCES/EPERM 瞬态与写入丢失风险说明恢复仍必须在停机隔离环境执行，本探针不作为并发安全承诺。

### 4.4 锁、故障注入、重试、并发与压力

- `r4-v06-r2-lock.mjs` 8/8、`r4-v06-r2-retry.mjs` 8/8（含 short write、半写 token、继任锁、foreign 陈旧锁、EPERM/EBUSY 有界重试、持续 EPERM 清理、ENOSPC 不重试、目标不覆盖、rename 竞态、同秒命名、hash close）。
- 受控三进程并发连续 6 次：每次均 `okCount=1`、`busyCount=2`、`dirs=1`、`leftovers=[]`、`manifestOk=true`，胜出者覆盖 a/b/c，证明启动栅栏下真实竞争。
- 同秒 1000 次压力两轮均 1000/1000，名称严格连续（首 `2026-12-30_112233` 至末 `-1000`），manifest/hash/copy 全一致、无残留；耗时约 20.1s / 20.1s。
- 候选 `scripts/verify-recovery.mjs --stage` 连续 4 次均 `13 PASSED, 0 FAILED`。

### 4.5 发行一致性、AST、门禁与 Windows CI

- 本机 `check-all.mjs` 退出 0：语法 183 文件、补丁覆盖（life 54 文件、onebot 36 文件）、隐私扫描 0 命中、设计基线锁通过、离线测试 **399/399** 全通过。
- `verify-patch-apply.mjs --local-archives` 退出 0：`dsh-dafeiyu-life@2.8.7` 55 文件、`dsh-onebot-qq@0.12.1` 36 文件逐字节 LF 归一一致；运行时、identity、session-rebind 探针通过。
- `scripts/ast-audit/verify.mjs` 夹具通过（acorn 8.15.0）；`XIAOMAN_AST_AUDIT=1` 发行审计：候选与基线 #51 均为 `nodes=441, edges=1110, unresolved=0, external=666, dynamic=4, cycles=2`，`ast-regressions forbidden=[] expandedCycles=[]`，`architecture-boundaries=[]`，`missingClassified=0`；候选相对基线无新增 AST 边、无越界或新增环。
- 固定 SHA Windows CI：PR #58 的 Checks 页（`CI` / `pull_request`，run `52926…3545`，首轮 attempt），head `dbfd0f05c8c9765a7b000487e4d5c5f4482199b1`，conclusion `success`，唯一 job `check-all (windows-latest)` 全部步骤（checkout、Node 24、check-all、patch apply、AST 安装、AST 抽取夹具、AST 发行审计、artifact、收尾）均为 success；本机独立 399/399 与其一致。完整 run/job 记录见 PR #58 Checks 页与 `logs/ci-evidence-candidate.json`。

### 4.6 旧 EPERM 偶发问题限制

`memory-files-backup.mjs` 与基线逐字节一致（sha256 未变），锁与重试探针 8/8，但旧 Windows 偶发 `EPERM` 的底层根因仍未证实；本轮在并发运行时也观察到瞬时 `EPERM`（恢复/写入自动重试成功或失败，无残留）。因此不能据本轮证据宣告旧偶发问题彻底解决，仍按保留限制记录。

## 5. 未闭合项与建议

1. **阻断 B-R4-1（必须修复）**：统一旧 session 文件名排序与迁移规范化路径（`identity-memory-store.mjs:168` 与 `data-backup.mjs:866`），避免“运行时读取”和“备份导出/适配”对同一旧目录选出不同存活 ID；补充混合大小写与 `-`/`_` 文件名的删除后恢复回归测试。修复后按同一固定基线重新独立验收。
2. **保留的已知限制**：恢复/回退要求停机停写；未证明整机硬杀、回退二次磁盘故障下多文件事务全局原子；深层附件维护后置清理失败仍需人工核对；不得据此放行 T08/T13。
3. **非阻断观察**：
   - 无 canonical 时长期记忆目录内任意杂散 `*.json`（如 notes）都会导致迁移 fail-closed（可用性观察，无数据丢失）。
   - 普通恢复会使会话恢复账本 invalidate，公开 facade 恢复不会（既有入口不对称，N-05d 观察）。
   - 正常新增在 5000 条记忆满时淘汰最旧记忆是既有容量策略，删除墓碑不丢失。
   - 旧会话探针的并发夹具缺陷已修正（见 `r4-v06-r4-concurrency.mjs`），测试结果只代表当前主机合成数据，不等同生产实机。
4. **不变更声明**：未修复候选、未修改锁定设计/`management/status`、未合并/部署/真实外发、未放行 T08/T13；后续由主控裁定是否退回开发。

## 6. 证据清单与复现

证据目录：`docs/current/testing/r4-v06-r4-evidence/`

- `REPRODUCE.md`：环境、固定 SHA、staging 重建、全部探针与门禁命令、预期结果、脱敏说明。
- `probes/r4-v06-r4-independent.mjs`：24 项独立跨入口/容量/旧源/损坏 canonical/故障注入/读取/删除探针（本轮候选 22/24，N-02e/f 失败）。
- `probes/r4-v06-r4-mixedcase-repro.mjs`：B-R4-1 最小复现（Node 24/22 输出一致）。
- `probes/r4-v06-r4-read-save.mjs`：正常读取超限不截断不保存。
- `probes/r4-v06-r4-concurrency.mjs`：运行时读写与恢复并发观测。
- `probes/pr58-consistency.mjs`：候选新增 6 项脚本副本；`probes/pr55/**`：PR #55 原 13 项、PR #49/#40 原探针、锁/重试/压力/并发探针副本。
- `logs/`：全部原始结果（已脱敏 `<WORK_ROOT>`/`<TMP>`/`<USER_HOME>`）：`adv-*`、`r49-*`、`pr40-*`、`pr58-new6-*`、`ind-*`、`mixedcase-repro-*`、`read-save-*`、`lock/retry/concurrency-1..6/stress-1000-run1..2`、`runtime-vs-restore-concurrency.log`、`verify-recovery-run1..4.log`、`check-all-candidate.log`、`verify-patch-apply-ast-baseline.log`、`verify-patch-apply-*.log`、`verify-ast-fixtures-candidate.log`、`ci-evidence-candidate.json`、`sha-evidence.json`。
- `SHA256SUMS.txt`：本证据目录文件校验和。

**最终结论：FAIL（不通过，退回修复）。** 阻断项 B-R4-1 修复后需按固定候选 SHA 重新独立验收。
