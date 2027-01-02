# R20-P07-COMBINATION-MAP｜勘误报告（ERRATA-01）

- 任务编号：**R20-P07-COMBINATION-MAP**（会话名：R20-P07-COMBINATION-MAP｜组合版本准备）
- 报告日期：2027-01-02（UTC+8，晚于原报告同日）
- 性质：**只读分析与勘误**。未合并、未 cherry-pick、未修改任何产品分支/main/management/status，未创建 PR，未发送通知。原报告 `R20-P07-COMBINATION-MAP.md`（commit `3001e9b975341086842db0e28eeb46948d53b912`）保持不动，本文件为同分支追加。
- 触发原因：主控确认 merge-base `c0958702` 已修正正确，但原报告在**累计改动与直接 PR 增量之间存在混淆**，导致"零重叠"与"#56 不触碰 overlay/patches"两条结论不成立。

## 0. 主控核实结论采纳（本报告的输入事实）

| # | 主控已核实事实 | 本报告实测复核 |
|---|---|---|
| 1 | 共同祖先 `c0958702` 修正正确 | compare `c0958702...b32aad24` merge-base 一致（原报告 §2 已正确） |
| 2 | #56 累计变更 114 个文件 | GitHub compare `c0958702...b32aad24...`（per_page=300，无截断）files.length = **114** ✓ |
| 3 | #87 累计变更 138 个文件 | compare `c0958702...587198cd...` files.length = **138** ✓ |
| 4 | 累计重叠 20 个文件路径 | 两个 files 集合求交集 = **20** ✓（明细见 §2） |
| 5 | #56 中不存在 `identity-memory-restore.mjs`；#77 与 #87 中存在 | contents API 实测：#56 head 与祖先 404；#77 head 与 #87 head 均存在，blob 同为 `d91b6f7a`（5587 字节）✓ |
| 6 | data-backup、identity-memory-store、long-term-memory 及 Life final-sync 的 blob 不一致 | 实测一致成立（明细见 §3）✓ |
| 7 | 不能仅摘取 #87 最后一个提交的 3 个修改文件 | 依赖链核实支持该判断（论证见 §3/§4）✓ |

## 1. 原报告需要撤回/更正的条目

| 原报告条目 | 问题 | 勘误 |
|---|---|---|
| §3"#56 与 #87 文件零重叠，预期无文本冲突" | 将 PR 直接增量口径误当累计口径；累计口径下两链共享祖先并各自发展，重叠 20 文件 | 累计口径重叠 20 文件，其中 12 个 blob 完全相同、8 个 blob 不一致；文本冲突预估见 §4 |
| §1.2"#56 全量文件清单……不触碰 overlay/、patches/" | 该说法仅对最后提交 `b32aad24` 的单提交 delta（33 文件）成立；#56 累计（19 提交，含 H07/T05/T06/C05 历史）触碰 overlay/ 与 patches/ | #56 累计含 10 个 overlay/patches 侧产品文件（见 §2 only-56 清单） |
| §3"Life 补丁 2 写者（#85/#87）" | 漏计底稿 #56 自身：#56 累计对 `patches/dsh-dafeiyu-life-final-sync.patch` 有 +235 改动 | Life final-sync 补丁累计写者 ≥3：#56 链、#85、#87 |
| §2.2/§3"领先/落后"解释 | 未说明两链首个提交均为同内容的 `fix(infra): unify patch chain…`（#56 侧 `d4f18d04`，#87 侧 `0f4853bf`），这是 12 个重叠文件 blob 相同的原因 | 两链共享一份相同的"补丁链统一"基础设施提交，分别重放到各自分支上 |
| 回退点 R0–R4 | 缺少"#87 整链合入前"的固定回退点 | 新增 R2.5（见 §5） |

原报告中以下内容**不变，仍然有效**：merge-base `c0958702`、候选裁定（仅 #87 限定独立 PASS）、#83–#86 FAIL 不纳入、T07 前置（T02/T05/T06）未闭合、门禁框架 G0–G8、合规声明。

## 2. 累计口径实测：重叠 20 文件明细

compare（merge-base `c0958702` → 各头，GitHub REST，per_page=300 无截断）：

- `c0958702...b32aad24`（#56）：total_commits=19，ahead=19，behind=0，**114 files**
- `c0958702...587198cd`（#87）：total_commits=11，ahead=11，behind=0，**138 files**
- only-56：94 文件；only-87：118 文件；重叠：20 文件

### 2.1 重叠且 blob 完全相同（12 个，来自共享 infra 提交，无冲突）

```
docs/INFRA_RECOVERY_VERIFICATION_20261230.md      added +61/-0        7d17dcc8
overlay/dsh-onebot-qq/lib/connection.js           modified +12/-0     df7cb721
overlay/dsh-onebot-qq/lib/index.js                modified +13/-0     5d1f0cca
patches/dsh-dafeiyu-life.patch                    modified +42/-9     cfb1924d
scripts/install-overlay.mjs                       modified +17/-0     292c32f4
scripts/patch-order.json                          added +6/-0         c2865a6e
scripts/patch-order.mjs                           added +40/-0        b3dee242
scripts/staging/prepare_stage.py                  modified +18/-4     781c0cc1
scripts/verify-hot-reload.mjs                     added +230/-0       03d8e0c3
scripts/verify-patch-coverage.mjs                 modified +5/-7      ed7b2614
test/hot-reload-ownership.test.mjs                added +76/-0        fcc322f2
test/patch-order.test.mjs                         added +63/-0        e9898a82
```

### 2.2 重叠且 blob 不一致（8 个，真实竞争写入点）

| 文件 | #56 侧 | #87 侧 | 性质 |
|---|---|---|---|
| `patches/dsh-dafeiyu-life-final-sync.patch` | +235/-0，blob `287f5606` | +834/-0，blob `cc250c87` | **发行补丁层竞争写者**：#56 侧含 T05/T06/Life 改动，#87 侧含恢复链 hunks，整包重生成时必须双侧重放 |
| `patches/dsh-onebot-qq-final-sync.patch` | +405/-77，blob `ac7fa08f` | +107/-57，blob `1ea6f57a` | 发行补丁层竞争写者（OneBot 侧） |
| `overlay/dsh-dafeiyu-life/lib/memory-files-backup.mjs` | +41/-8，blob `7cb331a3` | +125/-14，blob `3080b1af` | 双写者，#87 侧改动更大（恢复链） |
| `scripts/verify-recovery.mjs` | added +362/-0，blob `9804bd2a` | added +565/-0，blob `34ef13a0` | 双写者，同一脚本两份不同实现 |
| `test/memory-backup.test.mjs` | +39/-1，blob `4e1e8350` | +174/-1，blob `d7efdf07` | 双写者（原报告已登记 C07 偶发在此文件） |
| `scripts/verify-patch-apply.mjs` | +9/-13，blob `508cf49c` | +3/-10，blob `8f474e06` | 双写者 |
| `scripts/memory-backup.mjs` | +2/-2，blob `2ca341cb` | +2/-2，blob `5759549c` | 双写者（小改动但内容不同） |
| `docs/PROJECT_PROGRESS.md` | +67/-0，blob `83bdd365` | +9/-1，blob `945a8cf7` | 文档级双写者，由管理看板收敛 |

### 2.3 仅在一侧出现的产品文件（不重叠，但揭示两侧真实覆盖面）

only-87 的 overlay/patches 文件（恢复链专属）：
`lib/data-backup.mjs`（modified）、`lib/identity-memory-restore.mjs`（added）、`lib/identity-memory-store.mjs`（modified）、`lib/long-term-memory.mjs`（modified）

only-56 的 overlay/patches 文件（T05/T06/C05/T07 预演专属）：
`dsh-dafeiyu-life/index.js`、`lib/autonomous-planner.mjs`、`lib/life-passive-agreement-runtime.mjs`（added）、`lib/life-passive-observation-ledger.mjs`（added）、`lib/life-passive-observation-source.mjs`（added）、`dsh-onebot-qq/lib/async-task-runner.js`、`lib/bridge.js`、`lib/prompt-setup.js`、`patches/dsh-dafeiyu-life-overlay-sync.patch`、`patches/dsh-onebot-qq.patch`

## 3. #87 依赖的必要历史产品修复（为何不能只摘最后 3 文件）

#87 最后提交 `587198cd` 的直接 delta 确为 3 个 modified 文件（`data-backup.mjs` +16/−14、`patches/dsh-dafeiyu-life-final-sync.patch` +23/−21、`scripts/verify-identity-recovery-consistency.mjs` +5/−1）。但这 3 文件建立在整条恢复链之上：

1. **`data-backup.mjs` 的依赖**：#87 侧 blob `fd84babe` 基于 #77 head 的 `af8f4713`，而 #77 head 相对祖先已积累 7 个恢复提交；#56 head 的 `data-backup.mjs` blob 仍等于祖先 blob `faff560f`（**#56 链从未改动此文件**）。把 #87 的 delta 直接贴到 `b32aad24` 上，等于把恢复链语义注入一份完全不含恢复链的文件，commit-path 实测该文件自祖先起共 8 个提交：`3b5b6b55`→`bdfd9bea`(R4-D06-R2)→`71054799`(R4-D06-R3)→`dbfd0f05`(R4-D06-R4)→`f8664335`→`90983f88`(R4-D06-R6)→`a30f6aac`(R4-D06-R7)→`587198cd`(R4-D06-R8)。
2. **`identity-memory-restore.mjs`（新模块，b32aad24 不存在）**：由恢复链引入，实测 touch 提交 4 个：`3b5b6b55`、`bdfd9bea`、`71054799`、`90983f88`。#87 的导出豁免逻辑与恢复入口共用该模块的 fail-closed 抛错路径。
3. **`identity-memory-store.mjs`（8 个提交）与 `long-term-memory.mjs`（18 个提交）**：恢复链对身份存储与长期记忆的修复是 #87 判定"歧义空 canonical 账本"语义的前提。
4. **`memory-files-backup.mjs`、`verify-recovery.mjs`、`test/memory-backup.test.mjs`**：#87 限定独立 PASS（Windows CI `53273841592`、独立功能 14/14、原 22/22、13/13、402/402）绑定的是**完整链 `587198cd`**，其中包含上述文件的 #87 侧版本；#56 侧同名文件内容不同。
5. **`patches/dsh-dafeiyu-life-final-sync.patch`**：#87 侧累计 +834 行 hunks 含恢复链注入，摘取最后提交的 +23/−21 会留下引用不存在的代码位置的半成品补丁。

**结论**：#87 的限定独立 PASS 不可拆分。#87 作为组合输入只能是**整链原子**（11 提交 / 138 文件累计），任何"最后 3 文件 cherry-pick"方案作废。

## 4. 修正后的依赖关系与冲突预估（累计口径）

- **拓扑**：`c0958702`（共同祖先）→ 两条独立链。#56 链 19 提交（infra 统一 + H07/T05/T06/C05/T07 预演）；#87 链 11 提交（infra 统一 + R4-D06-R2..R8 恢复链）。两链首提交为同内容 infra 提交（`d4f18d04` / `0f4853bf`）。
- **无重复模块**（模块名层面唯一）依然成立，但同文件多写者修正为：
  - `patches/dsh-dafeiyu-life-final-sync.patch`：**3 写者**（#56 链、#85、#87）
  - `patches/dsh-onebot-qq-final-sync.patch`：#56 链与 #87 链内容已分叉（+405/−77 vs +107/−57），加上 #85（及其基线上的 #83/#84）为竞争写者
  - `memory-files-backup.mjs`、`verify-recovery.mjs`、`memory-backup.test.mjs`、`verify-patch-apply.mjs`、`memory-backup.mjs`、`PROJECT_PROGRESS.md`：#56 链与 #87 链双写者且 blob 不一致
- **文本冲突预估（升级）**：原报告"预期无文本冲突"作废。T07-C2（#56 侧）与 T08/T13 首增量（#87）的先后合入中，上表 8 个 DIFF 文件必须**逐个按"单写者胜出 + 其余写者 hunks 重放"处理**，其中两个 final-sync 发行补丁按既有机制整包重生成，不允许手工拼接 hunks。
- **时序含义**：因 `data-backup.mjs` 等恢复链文件与 #56 侧 0 交叉、而 8 个 DIFF 文件集中在 scripts/test/docs 与补丁层，先合 #56 侧（T07-C2）、再整链重放 #87 的顺序可最小化补丁层重生成次数；反向顺序同样可行但需先解决 Life final-sync 的 3 写者问题。

## 5. 修正后的组合方案与回退路径

### 5.1 组合方案修正

- **T07-C2（下一代 T07 隔离组合）构成不变**：`b32aad24` 底稿 + 通过独立验收的 T02/T06 增量，串行单写者、每段重生成补丁并重跑三层门禁。#87 仍不是 T07 前置（T02/T05/T06）证据，不属 T07 纳入项。
- **修正 A（#87 接入方式）**：#87 作为 T07 完成后的 T08/T13 首增量时，必须以**整链原子**方式接入——将 11 提交恢复链（或其等效合并树）重放到 T07-C2 结果之上，重放后重建全部发行补丁层，重跑 Windows CI + 独立功能 14/14 + 原 22/22、13/13、402/402，全部通过方视为承接成功。禁止摘取最后 3 文件。
- **修正 B（DIFF 文件处置）**：8 个 blob 不一致文件在 #87 重放前逐个登记裁决：两个 final-sync 补丁整包重生成；`verify-recovery.mjs`/`memory-files-backup.mjs`/`memory-backup.test.mjs`/`verify-patch-apply.mjs`/`memory-backup.mjs` 以功能覆盖更全的一侧为基准、另一侧重放 delta；`PROJECT_PROGRESS.md` 由管理看板单独收敛。
- **修正 C（新增门禁 G9）**：#87 增量合入必须满足"整链原子验证"——合入后基线 SHA、11 提交链完整性、138 文件清单一致性三项均核对通过；任一失败即回退。

### 5.2 回退路径（在原 R0–R4 上新增 R2.5）

| 点 | SHA | 含义 |
|---|---|---|
| R0 | `c0958702` | 共同祖先，全量放弃 |
| R1 | `d2ac3fc` | 放弃 #56 最后提交（R4-H07-R3） |
| R2 | `b32aad24` | T07-C2 底稿 |
| **R2.5（新增）** | T07-C2 结果 SHA（执行时固定登记） | **#87 整链合入前的固定回退点**；G9 验证失败即回到此点 |
| R3 | `a30f6aa` | #77（R4-D06-R7），#87 前一级 |
| R4 | `587198c` | #87 完整链 |

原报告 R0–R4 其余含义不变；R2.5 使"#87 接入失败不污染 T07-C2 已验证状态"成为硬保证。

## 6. #89–#92 固定 HEAD 与 CI 结果更新（实测 2027-01-02 19:00 UTC+8）

| PR | 固定 HEAD | head ref | base | CI |
|---|---|---|---|---|
| #89 R20-D09-CONTEXT-R4 | `83bd39f6860bf7b58d59c1fa1a175eb4dd7074b4` | `codex/r20-d09-context-r4-20270102` | `bf3e7536`（#85） | check-all (windows-latest) run `165005465866`：completed/**success**（该头仅此 1 个 check，combined state pending） |
| #90 R4-H08-G3-R6 | `8c88a3fa37af5a4075bd8141db3e2e28c47f45f1` | `codex/r4-h08-g3-r6-rollback-20270102` | `979a9dba`（#86） | check-all (windows-latest) run `165007228369`：completed/**success** |
| #91 R20-H06-DSH-TASK-B | `383275ee4f75e8598fd80681150256bd56c39283` | `codex/r20-h06-dsh-task-b-20270102` | `0966e28e`（#84） | check-all (windows-latest) run `165009371134`：completed/**success** |
| #92 R20-D02-DSH-METERING-B | `09e6cfe237107fb3f8c681e44cf6bbc5f4367d6e` | `codex/r20-d02-dsh-metering-b-20270102` | `b6a6728`（#83） | check-all (windows-latest) run `165014524479`：completed/**success** |

四者均 open / Draft / 未合并。CI success 只表示常规门禁通过，**不改变"待独立验收"的裁定状态**；独立验收通过前仍不得纳入任何组合。

## 7. 合规声明

本次勘误全部通过 GitHub REST API 只读完成（compare、contents、commits?path、pulls、check-runs）；未执行 merge/merge-tree/cherry-pick，未修改任何产品分支、main、management/status；未创建 PR、未发送通知；本文件以追加提交方式进入报告分支，原报告保持原样。
