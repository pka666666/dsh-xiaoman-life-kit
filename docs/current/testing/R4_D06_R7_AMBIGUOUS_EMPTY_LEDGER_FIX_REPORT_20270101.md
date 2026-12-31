# R4-D06-R7｜记忆恢复歧义空账本修复（B-R6-1）交付报告

**结论：B-R6-1 已修复。无旧 session 源时，普通恢复与冷回退对"既非精确历史导出占位、也非权威 store 空账本"的歧义空 canonical 现在与公开 facade 一致地在写入前拒绝；四种歧义形态（A-02）不再把合法活体记忆静默清空。修复后复跑 17 项独立边界探针 17/17（A-02 由 FAIL 转 PASS），原 25 项探针 24/25（H-05 原始 FAIL 保留不改）、原 24 项 24/24、历史套件与恢复回归全过；发行一致性、check-all、AST 本机通过；固定 HEAD Windows CI 见 PR checks。不合并、不部署、不放行 T08/T13。**

- 任务：R4-D06-R7｜记忆恢复歧义账本修复（T08/S08、T13/S16 备份恢复边界，仅 B-R6-1）
- 开发基线（固定候选，不修改）：PR [#69](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/69) `b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`
- 退回报告依据：PR [#74](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/74) `5e9416bfecc3c48d095795ee6186b2e2ce209109`（A-02 复现与最小修复建议）
- 对照报告（只读）：PR [#72](https://github.com/pka666666/dsh-xiaoman-life-kit/pull/72) `8eaf606312dd0ce83f858d7ac25873ae3966d112`
- 本候选实现提交：见本文末尾固定 SHA；开发分支 `codex/r4-d06-r7-ambiguous-empty-ledger-20270101`
- 管理 main 核对：`4a5143fd6176dbcc0b86119107a9f566186d3b60`；management/status 核对：`818250f`（R15 任务卡）；锁定设计未改动
- 环境：Windows（win32，真实 NTFS 临时目录）；Node v22.23.4；Python 3.x + PortableGit（仅用于 `scripts/staging/prepare_stage.py` 构建 staging）；固定上游归档 `dsh-dafeiyu-life@2.8.7` sha256 `c7d3a617…57b87`、`dsh-onebot-qq@0.12.1` sha256 `6d7ca869…0aad3`（与本机 npm pack 下载值逐字节一致）
- 范围：仅隔离 staging / 合成数据，未接触真实 profile、账号、记忆或凭据；未合并、未部署、未真实外发；不放行 T08/T13

## 1. 任务对照（按开发须知 §2）

- **目标与依据：** R15 任务卡 R4-D06-R7（management/status `818250f`）：仅修复 B-R6-1——统一空 canonical 分类在有/无旧源时的拒绝规则；歧义/损坏三入口拒绝且字节不变；保留精确合法占位、权威真实空账本、非空合法记忆、旧备份兼容、B-R5-1 修复与 H-05 正确边界裁定；不扩大架构、不增加依赖或第二套恢复规则。
- **当前实现：** `overlay/dsh-dafeiyu-life/lib/data-backup.mjs` 的 `identityBackupFiles(files)` 是普通恢复（`restoreBackupFiles`）、冷回退（`protectMemoryRollbackFiles`）与导出（`buildLifeMemoryBackup`）共用的 canonical 分类入口；公开 facade 的空快照判定在 `long-term-memory.mjs`（#69 已有，本轮不动）。
- **改动范围：** 仅上述一个产品文件 + 对应 `patches/dsh-dafeiyu-life-final-sync.patch` 同步层。`identityBackupFiles` 的歧义空 canonical 分支由"仅有旧源时抛错"改为"恢复入口（普通/冷回退）无论有无旧源一律抛错"；导出路径显式以 `{entry:'export'}` 保持既有透传行为（见 §3.3）。无新文件、无新依赖、无接口变化。
- **行为保持：** 精确历史占位（含无旧源按合法空备份恢复，A-04）、权威 store 空账本、非空合法账本、legacy-only 适配、B-R5-1 历史占位恢复、H-05 facade fail-closed 语义全部保持；导出行为除歧义空账本外逐字节不变。
- **风险与验证：** 主要风险是误伤合法空备份或旧探针夹具；通过复跑 §4 全套探针核对。详见限制节。

## 2. 根因（与 PR #74 §2 一致，本机独立复现）

`identityBackupFiles` 原逻辑：歧义空 canonical（非精确占位、非权威空账本）仅在 `names.length`（备份含旧 session 源）时抛错；无旧源时原样返回 files。于是：

- 普通恢复 `restoreBackupFiles` → `restoreIdentityMemoryContent` 把该空快照当作合法 incoming 写出，活体原有合法记忆被静默替换为空；
- 冷回退 `protectMemoryRollbackFiles` 返回空目标镜像；
- 公开 facade `restoreBackup`（`long-term-memory.mjs`）对同一形态明确抛错。

同一歧义格式三入口语义不一致，违背"歧义或损坏 fail-closed 不静默丢失/复活"。

### 2.1 修复前复现（A-02，4 种歧义形态 × 无旧源）

用 PR #74 原样探针（sha256 `39793f6e3c8ef8fbc855e01042970edf4adf5f2b6caada5922b81e352f4504f2`，与 #74 证据树逐字节一致）对未修复候选 `b587aa7c` staging 复跑：**16/17，仅 A-02 FAIL**。四种形态 `partial-policy-no-legacy` / `extra-field-no-legacy` / `missing-migration-no-legacy` / `missing-pending-no-legacy`：普通恢复不抛错且活体记忆变为 `[]`（字节已改变）、冷回退目标记忆 `[]`、facade 抛错且活体不变。日志：`logs/boundary-17-prefix-A02-FAIL.jsonl`。

## 3. 修复内容

### 3.1 恢复入口统一拒绝

```js
function identityBackupFiles(files,{entry='restore'}={}){
  // …占位分支、权威空账本分支、非空分支均不变…
  if(entry!=='export'||names.length)throw Error('长期记忆备份中的空 canonical 账本格式无法判定为历史导出占位或权威空账本，拒绝恢复或回退，避免静默丢失或复活记忆')
  return files
}
```

- `restoreBackupFiles`（普通恢复）与 `protectMemoryRollbackFiles`（冷回退）不传 `entry`，默认 `'restore'`：歧义空 canonical 无论有无旧源都在任何写入前抛错，活体字节不变、无残留。
- 与 facade（`long-term-memory.mjs` 对占位/歧义空快照抛错）在三个恢复入口语义一致；"有旧源可重建"不再豁免拒绝，与 #69 既有错误文案一致。
- 精确占位无旧源（A-04 合法空备份）、权威空账本、非空账本、legacy-only 适配各分支逐字未动；B-R5-1 与 H-05 裁定不受影响。

### 3.2 为什么不是无条件抛错

PR #74 §2.3 建议"无条件抛错"。实施时发现：`buildLifeMemoryBackup`（导出）也调用 `identityBackupFiles`，且原 25 项探针（PR #68 原样，sha256 `bbb037c1…d79f9`）、PR #62 pr58 补充探针及候选项自身一致性脚本的合成夹具都以"歧义空账本"形态作为导出种子。无条件抛错会使这些**未修改的原样探针在夹具创建阶段即崩溃**，任务卡要求的"复跑原 25/24 项历史探针"无法完成。故按任务卡"歧义/损坏**三入口**（普通恢复/冷回退/facade）拒绝"的边界，把拒绝收敛在恢复入口；导出路径保持既有行为。

### 3.3 导出路径决策（如实申报）

- 导出只读取 profile 并生成备份包，**从不改写活体记忆**，不存在"清空活体"风险；歧义空账本在真实产品中不可能由 store 写出（store 输出恒为权威空账本或非空），该形态仅存在于合成夹具。
- 有旧源 + 歧义空账本在导出路径维持 #69 既有抛错行为（`names.length` 条件保留），无行为变化；仅无旧源歧义空账本在导出路径维持 #69 既有透传行为。
- 导出的此类包在恢复时会被三个入口一致拒绝（fail-closed），不会静默清空任何数据。此为导出/恢复职责分离，不是第二套恢复规则——分类判定（占位/权威/歧义）始终唯一。

## 4. 验证（全部实际执行，命令与日志见 `REPRODUCE.md`、`logs/`）

| 套件 | 修复前（b587aa7c） | 修复后（本候选） |
|---|---|---|
| 17 项独立边界探针（#74 原样） | 16/17，A-02 FAIL | **17/17**（A-02 PASS：四形态 O/C/F 全部抛错、字节不变、无残留） |
| 原 25 项探针（PR #68 原样） | 24/25（H-05 FAIL） | **24/25（H-05 FAIL 原样保留）** |
| 原 24 项独立对抗（#62 原样） | 24/24 | **24/24** |
| r3 对抗 13 / r2 功能 15 / pr40 功能 8 / pr40 备份 8 | 13/15/8/8 | **13/15/8/8** |
| 锁 8 / 重试 8 / 同秒压力 1000 / 3 进程并发 | 8/8/1000/1+2busy | **8/8/1000/1 成功+2 busy 无残留** |
| 运行时并发 2 case / 读保存 4 / 混合大小写 | 无损坏无复活 | **无损坏无复活无残留 / 4 项 fail-closed / textResurrected:false** |
| pr58 补充一致性 6（#62 原样） | 6/6 | **6/6** |
| `verify-identity-recovery-consistency.mjs` 13 | 13/13 | **13/13（脚本零改动）** |
| `verify-recovery.mjs --stage` 13 | 13/13 | **13/13** |
| `check-all.mjs`（含语法 183 文件、发行覆盖、隐私扫描、设计锁、62 测试文件） | 402/402 | **402/402** |
| `verify-patch-apply --local-archives`（LF 归一） | 55+36 | **life 55 / onebot 36 逐字节一致** |
| `XIAOMAN_AST_AUDIT=1 verify-patch-apply` | 441 节点/1111 边/0 unresolved/2 既有环 | **441/1111/0/2，forbidden/expandedCycles 空** |
| 固定 HEAD Windows CI（Node 24） | #69 HEAD success | **本候选 HEAD 见 PR checks（pull_request 事件）** |

- H-05：原探针 facade 分支按 #74 §3 裁定属于"缺旧源时凭空重建不可接受、静默恢复为空也不可接受"，候选抛错语义正确；探针原样复跑仍记录 FAIL（TypeError 由候选正确抛错引发），**不修改探针、不抹掉历史 FAIL**。
- staging 校验：`build_stage.py` 产出 staging 与 overlay `data-backup.mjs` 逐字节一致；补丁同步层经 `verify-patch-coverage` 与 `verify-patch-apply` 双重核对。

## 5. 限制与观察

1. 本机 Node v22.23.4；Node 24 证据来自本候选固定 HEAD 的 Windows CI（PR checks，Node 24）。
2. 未执行真实 Host / 真实 QQ / 真实模型 / 真实用户备份；仅隔离 staging 合成数据。
3. 既有观察沿用 #74：Windows 瞬时 EPERM（重试后无损坏/复活/残留）、facade 不检查停写 fence（V-09）、普通恢复使 main-session recovery 失效而 facade 不失效（V-10）均为既有行为，非本候选新增、未改动。
4. 导出路径对"无旧源歧义空账本"保持 #69 既有透传（见 §3.3）；由此产生的备份包在所有恢复入口被拒绝。若主控认为导出也应拒绝，可在后续任务中收紧（一行改动），不影响本修复的恢复侧语义。
5. 原 25 项探针、17 项边界探针、24 项对抗、pr58、一致性脚本均以原样运行；本候选产品代码差异仅 `data-backup.mjs` + final-sync 同步层，共 +36/−12 行。

## 6. 固定 SHA

- 开发基线（被修复候选）：`b587aa7cfcdcb12dbfce46ed4363a6c4f52d1a4b`（PR #69）
- 退回报告：`5e9416bfecc3c48d095795ee6186b2e2ce209109`（PR #74）；对照：`8eaf606312dd0ce83f858d7ac25873ae3966d112`（PR #72）
- 本候选实现提交与 PR HEAD：见 PR 页面与交付回执（远端回读核实后填写）
