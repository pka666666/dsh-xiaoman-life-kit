# R4-VH08-G3-R2 独立验收报告（固定候选 PR #57）

**结论：限定独立通过（仅 G3 获准修复范围、仅固定 SHA）。** A–D 四项残余缺陷修复与新增反例经独立复验成立；发行重放、AST、全量离线门禁在本机真实 Windows 通过。**不放行 T07/T08/T12/T15，不构成合并/部署批准**；v2 未迁移库直退 C08 的已知缺口与四项待裁定事项保留未闭合。

## 1. 固定对象与环境

| 对象 | SHA / 值 | 核对 |
|---|---|---|
| 候选 PR #57 head | `b5c4040147339f973b13aafeda06c07a6130cffd` | 远端 `refs/heads/codex/r4-h08-g3-r2-fixes-20261231` 一致；PR open/Draft、merged=false |
| 开发基线 PR #50 | `aed4a98cdf120297fbed75d469f1ce2044f65fb9` | 远端 `codex/r4-h08-g3-basis-20261230` 一致；= #57 base 与唯一父 |
| C08 回退对照 | `cc63507703268756d1e9bd59f92fba08698e53ba` | 独立 worktree 真实检出，D1/IND-08/IND-09 实际使用 |
| 原调查证据 | `72319162dde15e1fb639a6e3cecf1957f05f868e` | R2P 九项探针来源 |
| 原 VH08-G3 证据 | `655a468d698e445c140cc5a2cad4f3c4b347046e` | 十一项探针来源 |
| 管理规则 main | `26d0258c4f0ae43e1ecf587f8b9b952436b8ab51` | AGENTS/开发须知 v2/状态单源 |
| 设计 | XM-20261229-A（原件未改） | 01 §5.4/§6.2/§7/§10，02 S06/S08/S16/T15/§5.2 |
| 环境 | 本机真实 Windows x64，Node v22.23.4，`node:sqlite` 真实 SQLite，默认时区 +08:00 | L0 + 受控真实 Windows 文件系统；无真实 QQ/模型/外发 |
| 发行档案 | life-2.8.7.tgz `c7d3a617d450776254d546051e471721d45ef1eb1a277c1439e0c8f9fb357b87`；onebot-0.12.1.tgz `6d7ca869d77ffda63c2eb1f014ee807a3944def36bc666938e5a9d8fc600aad3` | 与多个历史会话缓存逐哈希一致；acorn 8.15.0（`b4c8c702…`）按 CI 同版本隔离安装 |

验收工作区独立于实施者：候选只读 worktree（运行后 `git status` 洁净）、C08/#50 对照 worktree、证据分支 worktree。未修改被测分支、锁定设计、management/status；未纳 PR #54；未真实外发、未合并、未部署。

## 2. 增量与 CI 时区撤回核对

- #50→#57 净增量 **11 文件 +1671/-549**：4 个 overlay 生产文件（qq-durable-store/qq-owner-bridge/qq-proactive-outbox/dsh-onebot-qq index.js）、2 个 final-sync 发行补丁、2 处既有测试期望、2 个新测试文件、1 个修复报告。`shared/`、`overlay/dsh-onebot-qq/lib/outbound.js`、锁定设计零差分。
- **强制时区确已撤回**：`19afedc` 曾向 ci.yml 加 3 行 TZ；`860c78c` revert 后 ci.yml 与 `e440da3`（修复提交、TZ 引入前）及 #50 的 blob 完全相同（`23953084be9d1ff3ef55ee354269d99c565ec7cc`）；#50→#57 的 `.github` 净差分 0 行；ci.yml 无任何 TZ/timezone/Shanghai 字样。未以其他方式强制时区。
- 两处既有测试修改仅为适配、非弱化：`g3-reflection-basis` 的 `user_version` 期望 2→3（其余断言保留）；`qq-outbox-boundary` 的 store 注入白名单新增 `markOutboxDispatched`（仍为精确白名单断言）。

## 3. 独立证据（全部实际执行，命令见 §7）

| # | 检查 | 结果 |
|---|---|---|
| E1 | G3/Outbox 定向 8 文件（含实施者 13 探针、恢复 6 例），`R2P_BASELINE_DIR` 指向真实 C08 | **61/61 pass，0 skip**（D1 实际执行） |
| E2 | 验收者自写独立探针 `vh08-g3-r2-independent-probes.test.mjs`（IND-01…IND-10） | **10/10 pass，0 skip**（D1 全链路 IND-08 与缺口 IND-09 实际执行） |
| E3 | 原 R2P 九项调查探针对新 SHA 重跑 | 5 pass / 4 fail，**全部为有意差异**（见 §4） |
| E4 | 原 VH08-G3 十一项探针对新 SHA 重跑（设 `G3_BASELINE_DIR`） | 7 pass / 4 fail / 0 skip，**全部为有意差异**（见 §4） |
| E5 | 候选树 `check-all`（设 C08 基线） | 语法 202 文件、补丁覆盖、隐私、设计锁定通过；**465/465，0 skip** |
| E6 | 证据分支（候选+独立探针）`check-all` | **475/475，0 skip**，全部门禁通过 |
| E7 | `verify-patch-apply --local-archives` + `XIAOMAN_AST_AUDIT=1` | Life **54** / OneBot **36** 文件逐字节 LF 一致；agreement-runtime/memory-runtime 探针通过；AST **440 nodes / 1107 edges / 0 unresolved / 666 external / 4 dynamic / 2 SCC**；`forbidden=[]`、`expandedCycles=[]`、architecture-boundaries `[]`；Session handover 探针 1/1 |
| E8 | S11 夹具时区对照 | 候选 `TZ=UTC` 12/13（S11 败）vs `TZ=Asia/Shanghai` 13/13；**未修改的 #50 基线 `TZ=UTC` 同样 12/13 同一用例败** → 既有夹具时区依赖，与 G3 无关 |
| E9 | 新 SHA 常规 CI [Actions run](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52926151693) | head_sha 精确 b5c40401；step4 check-all failure（UTC 下 S11），step5–8 发行/AST **skipped**；本机 E5/E7 已覆盖被跳过步骤，未以强制时区求全绿 |
| E10 | `qq-arch-upgrade` 符号链接用例 | 本机 18/18 pass（实施者报告的 EBADF 属其环境权限限制，本机未复现；#50 基线 CI 同样曾有该环境性失败记录） |

## 4. A–D 逐项独立结论与历史探针差异

| 项 | 锁定依据 | 独立结论 |
|---|---|---|
| A 畸形 basis | 01 §6.2 新鲜度精神 | **修复成立**。IND-01：`malformed`（JSON.parse 失败）与 `invalid`（可解析但形状/指纹不符）确定退役、写对应 seen、零额度、**零模型调用**；`unavailable`（暂时读取失败）保持 held 正文退避、恢复后恰好发出一次；退役不阻塞后续普通分享。 |
| B 崩溃重发/额度双计 | 01 §5.4「重启只知道发起过→结果待确认，暂停可能重复动作」、02 S06 | **修复成立**。IND-02 在 RPC stub 内部读库证明 `dispatched_at` 先于 `send_msg` 落盘；IND-03 标记写失败（SQLite trigger）→ 零 RPC、held 保留、恢复后恰好一次；IND-04 已发起崩溃→`failed/outcome-unknown` 清正文，迟到/重复回执经生产 `completeOutbox` 均返回 false、不写 seen/额度，重复启动不复活；IND-05 未发起崩溃→held 保留、退避后恰好补发一次。 |
| C 未提交误记未知/确认后降级 | 01 §5.2(5) 证据与状态对应、02 S06 | **修复成立**。IND-06：停止/账号切换发生在 RPC 前→`not-dispatched` 保留正文，恢复后只发一次；真实回执确认后切号→仍按送达结算计额、不降级。 |
| D 回退泄露已删除记忆反思 | 01 §7「删除立即阻止后续取用…排队动作派生内容」、§10 回退保留遗忘决定、02 S08/S16/T15 | **v3 迁移后的库自动隔离成立**。IND-08 真实 C08 生产桥全链路：只发普通分享（seen `legacy`），两条 held 反思不可见、C08 灌入 25 条溢出也不淘汰；`user_version` 盖回 1；v3 重开告警「旧版代码」，已删除记忆反思以 `basis-invalid` 退役、有效反思正常发出；再升级保留私聊日志、额度计数与 seen。**v2 未迁移库直退 C08 仍无保护（IND-09 RED 记录，见 §5）。** |

历史探针对新 SHA 的失败均为**有意差异**，逐一核对断言值：
- R2P-B2/C1/C2：旧断言 `state==='pending'`/`outcome-unknown`，现为更严格的 `held`/`not-dispatched`（`'held' !== 'pending'` 等）。
- R2P-D1：旧断言「C08 会发出已删除记忆反思」，现被自动隔离阻止（`expected true, actual false`）。
- VH08-05：旧断言非 JSON `deferred`，现 `retired`；VH08-08/09：旧断言未提交记 unknown/崩溃重发，现 not-dispatched/隔离；VH08-10：旧断言 `user_version===2`，现 `3`。
无一项失败指向修复引入的新缺陷。

## 5. 未闭合问题（保留，不自行裁定）

1. **v2 未经 v3 迁移直退 C08**：IND-09 实测仍会发出已删除记忆的带依据反思（RED）。自动 held 保护仅覆盖运行过 v3 的库；**正式回退协议待所有者裁定**（停写→迁移/显式 drain→启动旧版→重开核对 schemaFloor）。
2. **分享最大新鲜期**：未实现；`not-dispatched` 长退避后「刚才」文案可能失真（01 §6.2）。待裁定。
3. **确定拒绝后的重试策略**：除 uncertain 外均指数退避，未区分永久拒绝。待裁定。
4. **真实 QQ 历史消息回查**：`outcome-unknown` 无外部核对入口。待裁定。
5. **确认送达但结算落库失败**：保守记 `outcome-unknown`、不重发、额度低估（实施者 E2 探针覆盖，本验收确认其语义）。
6. **溢出语义继承**：未领取最旧 pending/held 静默淘汰（无 seen）；sending 与已领取 held 受保护（IND-10）。
7. **旧版 v2 在途 sending**：首次升级统一隔离未知、不重发、不计额（IND-07）。
8. **真实 Host/QQ/模型/渠道**：全部未验证（L0）；D1 依赖本机 C08 检出，CI 默认 skip，是否引入 CI 资产由主控决定。
9. 非阻断观察：`failOutbox` 非 uncertain 路径缺少 `completeOutbox` 那样的在途状态守卫；单写者生产路径（flushing 互斥、恢复仅在 open）不可达，多写者本身违反 01 §10「禁止两个版本同时改同一份文件」。建议后续防御性补齐，不阻断本轮。

## 6. 约束核对

未修改候选（只读 worktree 运行后洁净、远端 HEAD 不变）；未纳 #54；未真实外发/部署/合并；未修改 management/status 与锁定设计；未为 CI 全绿强制时区；未自行裁定新鲜期/确定拒绝重试/历史回查/正式回退协议；情绪驱动回忆不经 outbox、正常分享与额度逻辑保留（IND-01/06/08 验证）。

## 7. 复现命令（本机 Windows，Node 22.23.4）

```bash
# 工作区：候选 b5c40401 / C08 cc635077 / #50 aed4a98 三个独立检出
R2P_BASELINE_DIR=<C08检出> node --test test/g3-outbox-recovery.test.mjs test/g3-proactive-presend.test.mjs \
  test/g3-reflection-basis.test.mjs test/qq-outbox-boundary.test.mjs test/qq-uncertain-outbox.test.mjs \
  test/qq-durable-store.test.mjs test/qq-owner-bridge.test.mjs test/acceptance/r4-h08-g3-r2-fixes-probes.test.mjs
R2P_BASELINE_DIR=<C08检出> V2_BASELINE_DIR=<#50检出> node --test test/acceptance/vh08-g3-r2-independent-probes.test.mjs
R2P_BASELINE_DIR=<C08检出> node scripts/check-all.mjs
XIAOMAN_AST_AUDIT=1 node scripts/verify-patch-apply.mjs --local-archives <固定档案目录>
TZ=UTC node --test test/s07-s11-s14-missing-counterexamples.test.mjs   # 候选与 #50 同样 12/13
TZ=Asia/Shanghai node --test test/s07-s11-s14-missing-counterexamples.test.mjs  # 13/13
```

脱敏日志见 `docs/testing/evidence/r4-vh08-g3-r2/`。证据分支 `acceptance/r4-vh08-g3-r2-evidence-20261231`，父提交即候选 `b5c40401`。回退：关闭 Draft，#50 与 C08 不动。HEAD 变化须重新核对。