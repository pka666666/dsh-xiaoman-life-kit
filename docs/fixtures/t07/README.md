# T07 联合回放夹具（L0/L1 隔离模拟）

> 本目录只服务于 **T07 第一次联合演示的准备与回归**。其中所有场景都是**受控离线模拟回放**（`simulationOnly: true` / `origin: "isolated-simulation"`），不是真实 Host、真实 QQ、真实 B 站、真实模型、真实 Windows 文件副作用，**不代表 T07 已放行或联合验收通过**。T07 仍为“准备中”，实机复验按所有者安排暂缓。

## 目录

```text
docs/fixtures/t07/
  README.md
  scenarios/        # 每个 S0x 一个场景脚本（输入、步骤、禁止结果、未覆盖项、复用引用）
    s01-three-things.json
    s02-followup-reorder.json
    s03-title-then-valid.json
    s04-next-day-change.json
    s05-two-admins-two-groups.json
    s06-cancel-unknown.json
  observations/     # S03/S04 模拟观察（标题-only / ASR-only / 有效模拟视听 / 不匹配反例）
    *.simulation.json
  materials/
    s01-materials.manifest.json   # 确定性生成的临时模拟素材描述（名称、时长、字节数、sha256、seed）
  expected/         # 每个场景的期望结果（由运行器读取并断言）
    s01-expected.json … s06-expected.json
  evidence/.gitkeep # 运行产物不入库；每次运行写入系统临时目录
```

## 运行

运行器：`scripts/t07-joint-replay.mjs`；离线门禁测试：`test/t07-replay-fixtures.test.mjs`（已纳入 `node scripts/check-all.mjs`）。

```bash
# 全部场景（默认输出到新的系统临时目录，运行后打印路径）
node scripts/t07-joint-replay.mjs

# 只跑部分场景、指定空临时目录、结束后清理
node scripts/t07-joint-replay.mjs --scenario s01,s06 --out <系统临时目录下的空目录> --cleanup

# 机读输出（纯 JSON，含 run-manifest）
node scripts/t07-joint-replay.mjs --json --cleanup

# 只跑新增夹具测试
node --test test/t07-replay-fixtures.test.mjs
```

`--out` 只接受系统临时目录（`os.tmpdir()`）下的空目录；仓库内路径、用户目录或非空目录会被拒绝。默认不传 `--out` 时由运行器 `mkdtemp` 新建临时目录。

## 隔离规则

- 不访问真实 QQ / B 站 / 模型 / 生产 profile；不联网；运行器只 import 仓库 `overlay/` 中现有模块（约定 kernel/application、T05 证据准入与保留用例、`AsyncTaskRunner`、`QQ` durable SQLite 存储），**不修改运行时、权限、状态机或架构边界**。
- 所有状态写入本次运行的临时目录：`<out>/work/<scenario>/…`。约定存储固定使用模拟文件名 `owner-agreements.simulation.json`；运行器额外用 live 模式只读校验“模拟状态不进 live store、不创建 `owner-agreements.json`”。
- 身份只用 6 位合成占位编号（如 `100001`、群 `200001`）与固定 `accountTag`；不含真实 QQ 号、群号、B 站 UID、本地用户目录或凭据。
- 模型与 Agent 全部是**脚本化桩**：S01 的意图拆分由夹具人工给出；S02 的排序由脚本桩按清单 `durationSeconds` 计算（不产生真实文件）；S04 的“分享发送”是调用真实隔离 outbox 的 L1 模拟闸门；S06 的文件写入是临时目录里的受控模拟写入，不是真实 DSH 工具。
- 运行产物（`events.jsonl`、`hashes.json`、`assertions.json`、`scenario-result.json`、`run-manifest.json`）只写入临时输出目录，每条事件都带 `simulationOnly: true` 与 `layer: "L1"`；`run-manifest.json` 的 `releaseStatus` 固定写明未放行，并列出全场景未验证项与已知阻塞。

## 场景一览（证据等级均为 L1，含 S05 的 L0 存储子项）

| 场景 | 夹具文件 | 回放内容（受控脚本） | 主要禁止结果 | 证据等级 |
|---|---|---|---|---|
| S01 同一句话三件事 | `scenarios/s01-three-things.json`、`materials/s01-materials.manifest.json` | 同一句主人原话人工拆成约定参数与任务命令，分别调用真实约定 application 与 `AsyncTaskRunner`；重开 kernel 与 `status` 校验持久化；素材清单确定性生成并核对 sha256 | 约定与任务混写、quietUntil 丢失、任务未接单或重复、写入生产约定文件 | L1 |
| S02 忙时改口 | `scenarios/s02-followup-reorder.json` | 任务运行中投递“短的放前面”，脚本 Agent 记录补充要求并切换模拟排序；断言同一 task id、无新任务、最终结果只体现最新要求 | 重复任务/回执、follow-up 进错任务、旧顺序覆盖新目标 | L1 |
| S03 有机会但不打扰 | `scenarios/s03-title-then-valid.json`、`observations/s03-*.simulation.json` | 两个阶段、两个独立临时目录：先标题-only、ASR-only、有效模拟视听（含重复保留去重）、雨声不匹配、含配乐；另一阶段整晚无匹配 | 标题/ASR 当原声、无匹配编造经历、静默期授予发送权或出现 outbox/send receipt、模拟进 live store | L1 |
| S04 跨重启/已分享去重/发前改口 | `scenarios/s04-next-day-change.json` | 模拟时钟跨日重开 kernel；首次分享经真实隔离 outbox 落盘，同候选再次分享被 outbox 幂等拒绝；第二个候选入队后主人改口“雨声”，旧证据被拒、旧候选清空、待发项因发送前闸门未通过而从未领用；新 revision 重新保留有效候选。另增 `trustedPortRebuild` 子阶段（独立 simulation 目录走 T05 ledger/runtime + T04 application/kernel）：撤销→同条件重建→跨重启后旧 revision 观察被拒（`observation-agreement-stale`）、改时间戳重放被拒、异账号 scope 拒绝、仅新证据 ID 可留存 | 重复分享、旧候选复活、同条件重建后旧 revision 观察重放成为新候选、把临时条件写成永久偏好、写生产约定/记忆文件 | L1 |
| S05 两管理员/普通成员/两群/未知身份 | `scenarios/s05-two-admins-two-groups.json` | 两管理员各自私聊建任务（T1/T2 各自归属）；互相 follow-up/查询被拒；普通成员、同号伪造 chat、伪造 userId、群 A/群 B、未知身份、畸形 chat、空用户全部拒绝；另用真实隔离 SQLite 存储验证每群 20 轮裁剪与跨群/主人私聊隔离 | 只认唯一主人、引用/伪造获权、跨管理员/跨群泄露、窗口外线索可见 | L1（含 L0 存储） |
| S06 停止与未知结果 | `scenarios/s06-cancel-unknown.json` | 四组：派发前/排队取消（`not-started`，0 次启动）；写入首个模拟文件后取消（`unknown`，仅第一个文件变化，不重派）；执行完成但通知异常（`completed` + `deliveryState: outcome-unknown`，重启不重发，另有 `sent-confirmed` 对照）；持久化 `running` 任务重启恢复（`failed` + `unknown`，不重新 dispatch，仅核对提示） | 把 unknown 写成成功/已回滚/未执行、盲目重派、通知失败导致重做、重启后再 dispatch | L1 |

每个场景 JSON 都声明：`evidenceLevel`、`simulationOnly`、`origin`、`notCertification`、`forbidden`、`notCovered`、`existingCoverage`（指向仓库中已有离线测试/脚本）。运行器读取 `expected/*.json` 做断言，因此修改期望文件即可构成门禁的负向对照。

## 已知阻塞（不因本目录而改变）

1. T05：原始 `codex/t07-replay-fixtures-20261230` 基线尚无生产接线；原组合候选 `codex/t07-joint-replay-20261230` 纳入受信观察端口/ledger/runtime（S03 `trustedPort` 子阶段）；增量联合候选 `codex/t07-t05-a02-joint-replay-20261230` 进一步按源码与发行补丁段整合 T05 A02 版本围栏修复（`codex/t05-revision-replay-fix-20261230`），并在 S04 增加 `trustedPortRebuild` 子阶段。仍无真实 `verified-acoustic` 验证器/B 站 live 观察来源，生产 live 路径在证据构造处 fail-closed，S03/S04 仍只能隔离模拟。详见 `docs/T07_JOINT_REPLAY_20261230.md` 与 `docs/testing/T07_T05_A02_INCREMENTAL_REPLAY_20261230.md`。
2. S06：R3 记录 D04/D07 因上游 aborted pipeline 丢失部分写入结果而 FAIL，根因未解决；E01–E08 桌面能力仍 BLOCKED。本目录不绕过、不假造。
3. S05：群 20 轮只验证到存储层；真实 Host prompt 装配中第 21 轮线索不可见需 L2 验证，真实电脑任务需 L3/L4。
4. S01/S02/S04：真实模型意图拆分、工具选择、文件改序与跨天自然接话属 L4，无真实证据前不得写成通过。
