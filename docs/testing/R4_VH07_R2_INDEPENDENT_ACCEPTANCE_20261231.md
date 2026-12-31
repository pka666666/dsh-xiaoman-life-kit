# R4-VH07-R2 独立验收报告：T05 与 T06 隔离组合候选 PR #53

- 任务卡：R4-VH07-R2（management/status `75b44d062392c8fc4b004bd2e9a5dffd926169aa`，`docs/current/management/PROJECT_PROGRESS.md` 第 153 行）
- 规范依据：main `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51` 的 AGENTS.md、`docs/current/management/开发须知.md`、项目管理 v2；锁定设计 `小满-01`（blob `8b87958f`）、`小满-02`（blob `75aaffc5`，§3.1/§5）、`小满-04` §2.1/§2.3/§3、`SECURITY.md` §4.2/§4.3
- 验收日期：2026-12-31（Asia/Shanghai）
- 验收方式：独立验收人直接执行；未委派、未修改候选、未修改 management/status

## 0. 结论

**PASS（有条件）**。候选 `d2ac3fcc1e0787f17e69f515a6130497c3826332` 已被证明是“#45 基线 `f1362d7` + 唯一 H06 增量 `84f7848..2b5b2b5`”的干净组合，T05/A02/T04 身份、读票据与约定 revision 绑定逻辑未被覆盖或破坏，原有 VH07/VH06 反例全部复现通过，新增组合反例 9/9 通过。本结论**不**放行 T07，**不**合并、**不**部署。条件与残余风险见 §7；“同秒备份偶发”（C07）根因未解决，仅证明与候选无关。

## 1. 固定 SHA 与增量核对

| 对象 | SHA | 核对结果 |
|---|---|---|
| 验收候选 PR #53 head | `d2ac3fcc1e0787f17e69f515a6130497c3826332` | 远端 `refs/pull/53/head` 一致；单提交，parent = f1362d7 |
| 组合基线 PR #45 head | `f1362d746851f9726c258e7598504b3d868f2cfb` | 远端 `refs/pull/45/head` 一致；PR #53 的 base 分支即 #45 分支 |
| 获准 H06 增量 | `84f78480b7163d023b0026421b729e56a870d2c1..2b5b2b52367c17ebcb15b478d497f3ae26cb755d` | 与 #53 增量逐文件比对见 §1.1 |
| 验收时 main | `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51` | 管理与设计文档从此精确读取 |
| 验收时 management/status | `75b44d062392c8fc4b004bd2e9a5dffd926169aa` | 任务卡未改；本报告不改它 |

PR #53 状态：open、draft、未合并；7 个文件 +949/−40。

### 1.1 逐文件比对（#53 增量 vs H06 增量）

| 文件 | 比对 | 结论 |
|---|---|---|
| `overlay/dsh-onebot-qq/lib/async-task-runner.js` | blob 完全一致（`427eaff`）；两侧基线亦一致 | 完整移植 |
| `scripts/verify-t06-material-list-host.mjs` | blob 完全一致 | 完整移植 |
| `test/t06-d04-d07-execution-defect.test.mjs` | blob 完全一致 | 完整移植 |
| `overlay/dsh-onebot-qq/lib/bridge.js` | 两侧头部 blob 不同，因 #45 已含 C05a/C05b；H06 的 3 个 hunk（@@423/@@437/@@718）逐行一致 | 完整移植，#45 既有内容保留 |
| `patches/dsh-onebot-qq-r4-h06.patch` → `docs/testing/r4-h07-r2-evidence/h06-delta.patch` | 内容字节一致（blob `1cc3e43`），仅路径迁移；workflow 引用同步更新 | 完整移植 |
| `patches/dsh-onebot-qq-final-sync.patch` | 两侧头部不同，因基线不同；发行重放见 §2 | 一致 |
| `.github/workflows/r4-h06-windows-host.yml` | 名称/触发分支/基线 SHA（84f7848→f1362d7）/补丁路径适配；新增 S01–S06 重放步骤 | 无门禁弱化 |

**没有引入未经批准的代码**：增量未触及 `overlay/dsh-dafeiyu-life/**`、`shared/**`、设计文档、AGENTS.md、开发须知；未引入 D02、A01、D06、G3、T12 或声学生产者。

### 1.2 补丁在 #45 基线上的重放（本机）

以 `cmd /c git show f1362d7:… > file` 字节保真导出 #45 的 `async-task-runner.js`、`bridge.js`，`git apply --check` 与 `apply` `h06-delta.patch` 均通过；结果与 #53 overlay 逐字节（LF 归一）一致。

## 2. 原有关键反例复验

| 套件 | 对象 | 结果 |
|---|---|---|
| VH07 独立反例（368666bc 版 24 例） | d2ac3fc | **24/24** |
| VH06 独立反例（e55d5994 版 6 例） | d2ac3fc | **6/6** |
| T05 wiring + A02 联合 | d2ac3fc | 28/28 |
| S01–S06 联合重放 | d2ac3fc | 6/6（44+32+129+149+51+68 = 473） |
| 发行补丁重放 `verify-patch-apply` | d2ac3fc | Life 57 / OneBot 36 文件 LF 归一字节一致；identity-memory 1/1 |
| AST 架构审计（`XIAOMAN_AST_AUDIT=1`） | d2ac3fc | 443 节点 / 1112 边 / 0 unresolved / 670 external / 4 dynamic / 2 历史环；forbidden=[]、expandedCycles=[]；boundaries=[] |

上游包完整性：`dsh-dafeiyu-life@2.8.7` tgz sha256 `c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`（与 VH07 记录一致）。

## 3. 联合隔离与如实结算：新增组合特有反例 C01–C09

测试文件：`docs/testing/r4-vh07-r2-evidence/r4-vh07-r2-combo.test.mjs`（仅存于验收证据分支，运行方式见 §5）。所有用例在同一进程、同一临时目录下同时驱动真实 `ChatBridge.start()`（绑定 fs/observed）+ 真实 `AsyncTaskRunner`，以及真实 T05 内核/账本/运行时/实时端口 + 真实 QQ channel。T05 证据经真实 ticket/seal 链生成，为合成替代，无声学或平台生产者。

| 编号 | 场景 | 预期与结果 |
|---|---|---|
| C01 | T06 任务运行中含回执，同时 T05 完整读取封存留存 | 任务状态与回执不受影响；状态文件无 T05 字段；账本无任务 id 或回执路径；T06 通知不含 T05 内容。通过 |
| C02 | T06 部分执行后取消，与 T05 留存同时发生 | cancelled + effectStatus unknown + 2 条正向回执；离线不通知，重连后仅投递 1 次；文案含“实际操作结果待核对”与回执路径，无“✅/已回滚/尚未开始执行”误报，无 T05 内容。通过 |
| C03 | 同一磁盘重载：新 runner + 新 T05 port | 不重派、不重发；回执持久化；已封存结果在新 port 上 `passive-read-receipt-unavailable`；两库不互相写入。通过 |
| C04 | 换号（owner transport A→B）、撤权（adminUsers 移除主人）与 T05 在途读 | T05 读：无 ticket、finish=false；T06 任务不受 Life 换号影响仍可归入回执；撤权后 cancelled/unknown/authorityLost，通知 blocked；被移除主人与其他管理员均不能查询到回执路径；重绑后旧读 `life-read-scope-changed`。通过 |
| C05 | 约定 revision 变更与 T06 回执“洗白” | 改约仅使 T05 旧封存 `observation-agreement-stale`，不影响任务；T06 回执对象以 3 种形态冒充 T05 证据均不能 seal，账本无写入。通过 |
| C06 | 双管理员双任务、非管理员与群聊越权 | 会话观察只归入各自任务；非管理员私聊、群内管理员、群内非管理员均拒绝且不启动 Agent；T05 形对象不是 fs 观察目标；交叉查询不泄露；T05 读仍可留存。通过 |
| C07 | T06 超时含回执 | failed + unknown + 回执；文案“执行失败…待核对”，无成功或回滚误报；重载不重复投递。通过 |
| C08 | 撤权后重载（主人已不在 adminUsers） | 待发通知被阻止（delivery=blocked），零投递；回执作为事实保留；被移除主人查询被拒。通过 |
| C09 | 所有者裁定“读中改约” | 旧 ticket 在改约后不能关闭；改约后**新**读取取得新 ticket，证据 observedAt 晚于改约时刻并绑定 **revision 2**；旧时刻工件不能 seal；rev-1 已封存结果对 rev-2 为 `observation-agreement-stale`，旧观察不复用。通过 |

差分证明（反例确实依赖 H06 增量）：同一测试文件在父提交 #45（f1362d7）上运行，C01–C08 全部失败（无 `recordFsObservation`、无回执），C09 通过（纯 T05，Life 文件与 #45 字节一致）。在 d2ac3fc 上 **9/9 通过**。

## 4. CI 与受控 Windows Host 复验

| 运行 | 结论 | 关键证据 |
|---|---|---|
| 常规 CI 52880339115 attempt 1 | **失败** | head_sha d2ac3fc；失败于 step 4 离线测试：`test/memory-backup.test.mjs:147`“同秒超过 9 次备份：后缀按数值排序”（断言行 157）；文件不在 7 文件增量内；T06 D07 用例在该次已通过 |
| 常规 CI 52880339115 attempt 2（同 SHA 重跑） | **成功** | check-all 430/430；verify-patch-apply Life 57/OneBot 36 一致；AST 443/1112/0/670/4/2，forbidden=[]、expandedCycles=[]；Node v24.24.0 |
| Host 52880334551 | **成功** | head_sha d2ac3fc；Node v24.22.3；t06-d04-d07 9/9；S01–S06 6/6（473）；pinned cordis 4.2.1 / dsh-* 0.3.0-rc.5 / dsh-onebot-qq 0.12.1 / dsh-dafeiyu-life 2.8.7；`git apply --check` h06-delta.patch 通过；差分 93/93 same；探针 pass=true（passMaterialList、passCancel、passConcurrentChatFollowup、passNotifyRecovery、passPartialReceipt、passCompleteReceipts），cleanupOk=true |

**关于“首次失败与同 SHA 重跑成功”的裁定**：两次运行 head_sha 均为 d2ac3fc。首次失败是 C07 已登记的同秒备份偶发；重跑成功只证明候选在干净运行下可通过，**不**证明该偶发根因已解决，不得据此宣告 C07 关闭。

本机复现：`check-all` 430 例中 429 通过，1 例失败于 `test/qq-arch-upgrade.test.mjs:956`（sticker gallery symlink，`EBADF`）。同一用例在父提交 #45 上以同样方式失败，属本机沙箱 Node 22 无符号链接权限的环境限制，非候选缺陷；权威结果以同 SHA 的 CI Windows runner 430/430 为准。

### 4.1 本机受控 Windows Host 探针（独立复现）

在本机（Windows，Node 22.23.2）按 workflow 同样步骤安装 pinned 模块（cordis 4.2.1、dsh-tools/dsh-tool-fs/dsh-agent/dsh-agent-loop 0.3.0-rc.5、dsh-onebot-qq 0.12.1、dsh-dafeiyu-life 2.8.7，逐一核对一致）、复制 overlay/shared、`verify-runtime-overlay` 93/93 一致、`h06-delta.patch` 在 #45 基线字节保真重放通过后，在隔离 run-root 运行 `verify-t06-material-list-host.mjs`（真实 Host、真实 apply_patch、真实 fs/observed 事件、ffmpeg 可用）：

- summary：pass=true，passMaterialList / passCancel / passConcurrentChatFollowup / passNotifyRecovery / passPartialReceipt / passCompleteReceipts 全部为 true，cleanupOk=true
- partial-receipt：status=cancelled、effectStatus=unknown、receiptCount=1（first.txt present，带真实文件 version），恢复后通知文案含“实际操作结果待核对”与“· …first.txt：操作后观察为存在”，deliveryState=sent-confirmed，launchesAfterRestore=0
- complete-receipts：status=completed、3 个文件均存在、receiptCount=3，通知“✅ 已完成”
- cancel：status=cancelled、effectStatus=unknown、lateExists=false（取消后无晚到写入）

与 CI run 52880334551 的探针结果一致。结果文件见 §8 `hostprobe-results/`。

## 5. 可复现方式

```powershell
# 环境：Node >= 22（CI 为 24）、git；本报告日志位于 docs/testing/r4-vh07-r2-evidence/
git clone https://github.com/pka666666/dsh-xiaoman-life-kit.git
git -C dsh-xiaoman-life-kit checkout d2ac3fcc1e0787f17e69f515a6130497c3826332
cd dsh-xiaoman-life-kit
npm pack dsh-dafeiyu-life@2.8.7 && tar -xzf dsh-dafeiyu-life-2.8.7.tgz   # sha256 c7d3a617...357b87
$env:VH07_UPSTREAM     = "<abs>/package/lib"
$env:VH07R2_CAND_ROOT  = "<abs>/dsh-xiaoman-life-kit"
node --test docs/testing/r4-vh07-r2-evidence/r4-vh07-r2-combo.test.mjs      # 预期 9/9
# 在父提交 f1362d7 上运行同一文件预期 1/9（仅 C09），证明反例依赖 H06 增量
node scripts/check-all.mjs                                                   # CI 430/430
node scripts/verify-patch-apply.mjs                                          # Life 57 / OneBot 36
node scripts/t07-joint-replay.mjs --cleanup                                  # 6/6
cd scripts/ast-audit && npm install && cd ../.. && node scripts/ast-audit/verify.mjs
$env:XIAOMAN_AST_AUDIT = "1"; node scripts/verify-patch-apply.mjs            # AST 审计
```

## 6. 守住边界

- 未修改被验候选（检出即验收，验后 `git status` 干净）；未修改 management/status；未合并、未部署、未放行 T07。
- 模拟证据（L1 隔离仿真、本机合成 T05 证据）与真实宿主（CI Windows runner + pinned 模块）证据分别记录；真实 QQ transport、真实模型、真实 B 站与声学渠道均未验证，不作任何“已验证”表述。
- 不引入 D02、A01、D06、G3、T12 或声学生产者；未验收 #53 之外的任何候选。

## 7. 残余风险与未验证事项

1. **同秒备份偶发（C07）根因未解决**：仅以同 SHA 重跑成功与父提交同环境复现证明与候选无关；C07 保持开放。
2. **真实 QQ / 模型 / B 站 / 声学渠道**：未验证。本报告全部 T05 证据为合成替代（经真实 ticket/seal 链），不构成 T07 放行证据。
3. **真实 Host 探针**：CI run 52880334551 与本机独立复现（§4.1）均通过；两者均为受控 Windows 环境 + pinned 模块 + 合成任务，不等于真实 QQ 渠道或真实模型。
4. **本机 symlink EBADF**：环境限制，非候选缺陷；权威结果以 CI 430/430 为准。
5. **`authorityLost` 在重载时对终态任务不置位**（C08 观察）：围栏在投递时由 admin 检查实现，通知被阻止、回执保留，满足“撤权后不续发”；作为观察记录，不判缺陷。
6. PR #53 为 draft 并堆叠于 #45 分支之上；合并顺序需先 #45 后 #53，本报告不给出合并建议。

## 8. 测试记录索引（证据分支）

| 文件 | 内容 |
|---|---|
| `00_env.txt` | 本机环境（HEAD/TREE/Node/OS） |
| `02_check_all.log.txt` | check-all 430 例（1 例环境失败） |
| `02b_parent45_qq-arch-upgrade_symlink_env.txt` | 父提交 #45 同环境同用例失败（环境证明） |
| `03_verify_patch_apply.log.txt` | 发行补丁重放 Life 57 / OneBot 36 一致 |
| `04_npm_install_acorn.log.txt`、`05_ast_verify.log.txt`、`06_ast_audit_gate.log.txt` | AST 审计 |
| `07_vh07_independent.log.txt` | VH07 24/24 |
| `08_vh06_independent.log.txt` | VH06 6/6 |
| `09_t07_joint_replay.log.txt`、`10_t05_a02.log.txt` | S01–S06 6/6；T05+A02 28/28 |
| `11_combo_independent.log.txt` | 新增组合反例 C01–C09 9/9 |
| `12_combo_on_parent45_differential.log.txt` | 父提交差分 1/9 |
| `20_hostprobe_npm_install.log.txt`、`21_hostprobe_verify_runtime_overlay.log.txt`、`22_hostprobe_patch_check.log.txt`、`23_hostprobe_run.log.txt`、`23_hostprobe_summary.json`、`hostprobe-results/*.json` | 本机 Host 探针复现（summary 与 6 份结果文件） |
| `ci_run_52880339115*.json`、`ci_run_52880334551*.json`、`ci_attempt1_job_log.txt`、`ci_attempt2_job_log.txt`、`host_run_52880334551_job_log.txt` | 同 SHA attempt 1 失败与 attempt 2 成功、Host 成功记录 |
| `r4-vh07-r2-combo.test.mjs`、`r4vh07-independent.test.mjs`、`vh06-independent-run.mjs` | 可复现测试源码 |
