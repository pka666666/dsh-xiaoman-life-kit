# R4-V08-A 独立验收报告：T12-A 管理员撤权隔离（PR #43）

> 任务卡：R4-V08-A（`origin/management/status` → `docs/current/management/PROJECT_PROGRESS.md` R6 调度表）
> 被测候选：**PR #43**，固定 SHA `cc8ed09e47f4cb446856117a6b636964e68438ab`（`git ls-remote` 与 PR API `head.sha` 双向核对一致）
> 代码基线：C08 `cc63507703268756d1e9bd59f92fba08698e53ba`（候选父提交，`git log --format=%P` 核对一致）
> 验收分支：`codex/r4-v08-a-acceptance-20261230`（仅新增本报告；未修改候选、锁定设计、发行补丁或 `management/status`）
> 验收环境：Windows，本机 Node `v22.23.4`（CI 为 Node 24，差异见 §6）
> 证据等级：**L0 离线**（真实 overlay / 正式发行产物字节 + `mkdtemp` 临时目录 + 合成身份 + 显式契约桩）。**未执行真实 Host / QQ / 真实模型（L1–L4 均未做）**；未合并、未部署、未放行 T12 整体。
> 角色分离：本会话仅做独立验收，未修改被测分支任何文件；实施者为 R4-D08-A 开发会话。

---

## 0. 结论摘要

| 验收项 | 独立结论 | 依据 |
|---|---|---|
| **T12-A 管理员撤权私密隔离** | **限定通过（针对固定 SHA `cc8ed09`）** | 7 项重点全部成立；独立构造的 8 项负例在候选与正式发行产物上 8/8 通过，在 C08 基线上 5/8 失败（证明负例有效） |
| **正式发行补丁实际产物** | **通过** | 独立解包上游 `dsh-onebot-qq@0.12.1`、依次应用三层补丁，36/36 文件与 overlay 逐字节一致；修复确已进入产物；对产物跑 T12-A 专项 4/4、独立负例 8/8 |
| **常规 CI 失败归属** | **非本候选引入** | CI run `52770173535` 失败于第 4 步；本地 `TZ=UTC` 复现 439/440，唯一失败为 S11 跨午夜夹具；**C08 基线在 `TZ=UTC` 下同一测试同样失败**，属 R4-D08-S11 范围 |
| **AST / 架构门禁** | **通过** | `XIAOMAN_AST_AUDIT=1` 全量审计 `forbidden: []`、`expandedCycles: []`，与 C08 基线逐项一致 |
| **T12 整体** | **不放行** | 仅 T12-A 子范围限定通过；T12-B 由 R4-VH08-B 独立验收；跨会话拒绝闭环仍 RED |

**一句话结论**：T12-A 修复正确、最小、可验证，撤权后主人私密日记与 `owner-private` 语言风格在**读取侧（提示词注入）、写入侧（Life 记忆落盘）、协议工具侧（工具注册与执行）**三条路径同时关闭，且不影响其他管理员电脑权限与群聊隔离；**但生产 `resolvePolicy` 已将 `lifeOwnerQQ` 收敛为空，本修复的实际收益主要是"运行期动态改写 `adminUsers`"这一非生产配置路径的纵深防御**（详见 §3.1），建议主控知悉该边界。

---

## 1. 签收与范围核对

| 核对项 | 结果 |
|---|---|
| 任务卡 | `management/status` R6 表 R4-V08-A 行：#43 `cc8ed09e47f4cb446856117a6b636964e68438ab`，要求「实际重载/动态policy、旧闭包、环境变量有效管理员语义、撤权前后与普通管理员/群聊/私密提示词、正式发行、AST；非真实宿主按 L0 记录，S11 CI 旧失败不当全绿」✓ |
| 候选 SHA | PR API `head.sha` = `cc8ed09e47f4cb446856117a6b636964e68438ab` = 本地检出 = 任务卡固定候选 ✓ |
| 父提交 | `cc63507703268756d1e9bd59f92fba08698e53ba` = C08 基线 ✓ |
| 状态分支 | `origin/management/status` HEAD `450f476fc806d2c2300adbf2009a3e2ca3cd1969`（只读，未修改）✓ |
| 锁定设计 | `scripts/verify-design-lock.mjs` 通过；01 册 blob `8b87958f…`、`02` 册 blob `75aaffc5…` 与锁定记录逐字节一致 ✓ |
| 授权边界 | 未修改候选 / 锁定设计 / 管理状态；未合并、未部署、未放行 T12 整体 ✓ |

### 修改范围核对（`git diff --stat cc63507..cc8ed09`）

```
 overlay/dsh-onebot-qq/lib/bridge.js    |   8 +-
 patches/dsh-onebot-qq-final-sync.patch |  25 ++-
 test/t12-admin-revoke-policy.test.mjs  | 272 +++++++++++++++++++++++++++++++++
 3 files changed, 301 insertions(+), 4 deletions(-)
```

产品代码仅 **1 个文件、4 行有效改动**（`_isOwnerLifePrivateChat` 增加 `resolveLifeOwnerId` 前置判定 + import 增补）。未改动 `xiaoman-qq-authority.js`、Life 侧任何文件、权限模型、入站白名单、存储结构。

**未夹带范围外改动**：A04 已实施修复保留；G3 / T12-B 候选补丁仍留在 `docs/testing/proposed-patches/`（未入库）；4 项 RED 反例（`G3`、`G-CROSS-CHANNEL`、`G-REJECT-FEEDBACK`、`T12 账号切换`）在候选上复跑**仍为 RED**，未被规避或删除。

---

## 2. 修复内容核对

候选 `bridge.js`：

```js
_isOwnerLifePrivateChat(chatId) {
    const configuredOwner = String(this.deps.policy?.lifeOwnerQQ ?? '').trim();
    // A revoked lifeOwnerQQ (removed from adminUsers) is no longer an owner for
    // prompt context / private tracking either, matching canCommit and agreement tool.
    if (!resolveLifeOwnerId(configuredOwner, this.deps.policy?.adminUsers)) return false;
    return isConfiguredLifeOwnerChat(chatId, configuredOwner);
}
```

判定链与既有 canonical 规则对齐：`resolveLifeOwnerId` / `canCommit`（index.js）/ `_ownerAgreementBinding`（bridge.js）均已查 `adminUsers`，本次补齐了**唯一遗漏的提示词与私有跟踪入口**。

`resolveLifeOwnerId`（`xiaoman-qq-authority.js`，未改动）：

```js
export function resolveLifeOwnerId(configuredOwner, adminUsers) {
  const owner = typeof configuredOwner === 'string' ? configuredOwner.trim() : ''
  if (!/^[1-9]\d{5,15}$/.test(owner)) return ''
  if (!Array.isArray(adminUsers) || !adminUsers.map(String).includes(owner)) return ''
  return owner
}
```

---

## 3. 七项重点逐项验收

### 3.1 撤权后不再注入主人私密日记与私密语言风格 ✅

在候选与正式发行产物上均成立。撤权后 `section.text()` 输出**同时**满足三项断言：

- 不含主人私聊日记标记（`栗子蛋糕观察日记`）
- 不含 `owner-private` 语言风格（`先回应情绪再讲事情`，由真实 `personality-evolution` 从 3 条 `visibility: owner-private` episode 提炼）
- 不含 Life 私有上下文头（`【life 共享角色与生活状态｜仅主人 QQ 私聊…】`）

且 `_lifePromptContext()` 返回空串，`_isOwnerLifePrivateChat()` / `_isLifeTrackedChat()` 均为 `false`。

> **边界（需主控知悉，非缺陷）**：生产 `index.js` 的 `resolvePolicy` 已执行
> `lifeOwnerQQ = resolveLifeOwnerId(config.lifeOwnerQQ, adminUsers)`，即**配置层撤权后 `policy.lifeOwnerQQ` 已收敛为空串**，此时基线 `isConfiguredLifeOwnerChat(chatId, '')` 本就返回 `false`。
> 因此本修复的**实际增量收益**集中在：运行期原地改写 / 整体替换 `policy.adminUsers`（含 `ONEBOT_ALLOWED_USERS` 合并结果）而 `policy.lifeOwnerQQ` 仍保留旧值的场景——即 `canCommit` 与 `_ownerAgreementBinding` 原本就防御、而提示词入口此前未防御的那一类不一致状态。
> 独立验证 `I2` 已确认：生产收敛形态下基线与候选**均不注入**私密内容。修复属**纵深防御与语义一致性补齐**，方向正确、无副作用。

### 3.2 动态 policy 更新、旧闭包及配置热重载 ✅

- **旧闭包（原地改写）**：`I7` 对**同一个已挂载 `section.text()` 闭包**做 7 次撤权/恢复交替（含 `[]`、单元素、乱序），输出严格跟随，无残留、无缓存。
- **policy 对象整体替换**：`deps.policy` 换为新对象后，同一闭包立即响应（候选自测 + 独立 `I2` 覆盖）。
- **配置热重载**：`settings-remote.js` 的 `REMOTE_EFFECT = 'restart'`；插件重启时 `effect` 清理链 `transportGeneration++` → `releaseLifeChannel()` → `bridge.stop()`，旧 transport 绑定被释放，新 `apply()` 以新 config 重建 policy 与 bridge。候选自测覆盖「解绑 → 撤权配置重启 → 重新授权重绑」完整链路。
- **独立补充（`I4`，实施者未覆盖）**：**写入侧**同样关闭——撤权后 `_lifeTrackUser` / `_lifeTrackAssistant` / `_lifeActivateTurn` / `_lifeFinishTurn` 全链路对 `prepareOwnerTurn` / `recordOwnerTurn` / `prepareTurn` / `recordTurn` 的调用计数为 **0**；恢复授权后恢复。基线在同一负例下**会继续调用**（`I4` 在基线失败）。

### 3.3 `ONEBOT_ALLOWED_USERS` 与 `adminUsers` 合并语义 ✅

独立 `I1` **从真实 `index.js` 切出 `resolvePolicy` 原字节执行**（不镜像、不重写；实施者使用的是自写 `resolvePolicyMirror`）：

| 场景 | `adminUsers` | `lifeOwnerQQ` | 判定 |
|---|---|---|---|
| 主人在 config + env | `[OWNER, OTHER]`（合并去重） | `OWNER` | 有效主人 ✅ |
| 主人**仅**在 env，config 已移除 | `[OTHER, OWNER]` | `OWNER` | **仍为有效主人**——env 授权不可被 config 单方面撤销 ✅ |
| config 与 env 均移除 | `[OTHER]` | `''` | 收敛为空，fail-closed ✅ |
| env 为 `' , ,, '`（纯空白/空项） | `[OTHER]` | `OTHER` | 空白项不产生伪管理员 ✅ |

**注意**：`envAdmins` 经 `.trim()` + 空串过滤，`config.adminUsers` 未经 trim；因此 `' 123456 '` 这类带空白的 config 条目**不**被 `resolveLifeOwnerId` 认可（`adminUsers.map(String).includes(owner)` 严格相等），属 fail-closed，与 `schema` 描述「必须同时存在于 adminUsers」一致。

### 3.4 正常授权恢复 ✅

`I7` / `I8` / 候选自测均确认：撤权后重新加入 `adminUsers`，同一闭包、同一 bridge 立即恢复私密注入；`I4` 确认写入侧恢复；`I5` 确认协议工具重新注册。**恢复路径无残留、无需重建 scope**。

### 3.5 其他管理员、普通用户和群聊隔离 ✅

| 对象 | 撤权前 | 撤权后 |
|---|---|---|
| 其他管理员私聊 | 无主人私密 ✅ | 无主人私密 ✅ |
| 普通用户私聊 | 无主人私密 ✅ | 无主人私密 ✅ |
| 群 A | 仅本群记忆，无主人私密 ✅ | 仅本群记忆，无主人私密 ✅ |
| 群 B | 不可见群 A 记忆 ✅ | 不可见群 A 记忆 ✅ |
| `adminUsers[0]` 顺序 | 只认 `lifeOwnerQQ`，不认名单首位 ✅ | — |

`I6` 独立验证群间不串与群聊在撤权前后均不获得主人私密；基线在 `I6` 失败。

### 3.6 管理员电脑权限与 Life 主人身份不得混淆 ✅

`I8` 用真实 `resolveSessionAuthority` + `resolveToolTier` 独立裁决：

- 主人移出 `adminUsers` → 电脑管理员权限**同步关闭**；其他管理员电脑权限**不受影响**，且仍无主人私密。
- 仅清空 `lifeOwnerQQ`（保留 `adminUsers`）→ 主人**仍保有电脑操作管理员权限**，但私密提示词关闭。
- 两条身份链（`currentSessionAuthority` 走 `adminUsers`；`_isOwnerLifePrivateChat` 走 `lifeOwnerQQ` ∧ `adminUsers`）互不越权。

### 3.7 正式发行补丁实际产物的正负例 ✅

独立构建（不依赖候选自述）：

1. `npm pack dsh-onebot-qq@0.12.1` 取上游原包并解包；
2. 对 overlay 覆盖到的文件做 CRLF→LF 归一（与 `verify-patch-apply.mjs` 一致）；
3. 依次 `git apply` 三层补丁：`dsh-onebot-qq.patch` → `-overlay-sync.patch` → `-final-sync.patch`；
4. 逐字节比对 overlay：**36/36 文件一致，0 不匹配**；
5. 确认产物 `lib/bridge.js` 含修复（`resolveLifeOwnerId` 已 import 且在 `_isOwnerLifePrivateChat` 中调用）。

**正例**：对发行产物跑候选专项 `T12_ONEBOT_LIB_DIR=<产物>/lib` → **4/4 通过**；独立负例 → **8/8 通过**。
**负例**：对 C08 基线跑同一独立负例 → **5/8 失败**（`I3`/`I4`/`I6`/`I7`/`I8`），证明负例确实能捕获该缺陷而非空转。

---

## 4. 独立构造的负例（实施者未覆盖）

验收者独立编写 `verify/v08a-independent.test.mjs`（8 项），与实施者测试无共享断言。实施者测试的覆盖盲区与本轮补齐：

| 编号 | 独立负例 | 实施者是否覆盖 | 候选 | 发行产物 | C08 基线 |
|---|---|---|---|---|---|
| I1 | 真实 `resolvePolicy` 原字节切片：`ONEBOT_ALLOWED_USERS` 合并/去重/空白项/`lifeOwnerQQ` 收敛 | ❌（用自写 mirror） | ✅ | ✅ | ✅ |
| I2 | 生产收敛形态（`lifeOwnerQQ` 已为空）下旧闭包与新 bridge 均不注入 | ❌ | ✅ | ✅ | ✅ |
| I3 | **真实 `buildPlatformPrompt` 的 `ownerPrivate` 分支**（沙箱把它桩成 3 参函数，丢弃了第 6 参） | ❌ | ✅ | ✅ | ❌ |
| I4 | **写入侧**：撤权后 `prepareOwnerTurn` / `recordOwnerTurn` / `prepareTurn` / `recordTurn` 调用计数为 0 | ❌ | ✅ | ✅ | ❌ |
| I5 | **协议工具侧**：撤权后工具被 dispose、`_ownerAgreementBinding()` 为 null、`invokeOwnerAgreement` 双重 fail-closed；恢复后重新注册 | ❌ | ✅ | ✅ | ✅ |
| I6 | 群聊隔离：撤权前后均无主人私密、群间不串 | 部分 | ✅ | ✅ | ❌ |
| I7 | 旧闭包 7 次撤权/恢复交替（含 `[]`、单元素、乱序）稳定性 | 部分 | ✅ | ✅ | ❌ |
| I8 | 身份分离：真实 `resolveSessionAuthority`/`resolveToolTier` 裁决 | 部分（自写 `computerTier`） | ✅ | ✅ | ❌ |

`I3` 的独立价值：候选沙箱 `chat-bridge-sandbox.mjs` 将 `buildPlatformPrompt` 桩为 `(prefix, extra, memoryText) => …`，**第 6 参 `ownerPrivate` 被丢弃**，因此实施者测试无法观测真实提示词中「回复先发机制」段是否随撤权关闭。本轮直接加载真实 `prompt.js`（仅桩上游未入 overlay 的 `errors.js`）验证：`ownerPrivate=true` 含该段、`false` 不含，且撤权后同一闭包取值由 `true` 翻转为 `false`。

`I5` 的独立价值：验证撤权后**即使绕过重同步直接调用 `invokeOwnerAgreement`**，仍返回 `{ ok: false, reason: 'owner-agreement-context-unavailable' }`——即工具注册与工具执行构成双重 fail-closed。

---

## 5. 门禁与发行验证结果

| 门禁 | 候选 `cc8ed09` | C08 基线 `cc63507` | 备注 |
|---|---|---|---|
| 设计基线锁定 `verify-design-lock` | ✅ 通过 | ✅ | 01/02 册 blob 指纹一致 |
| 发行补丁覆盖 `verify-patch-coverage` | ✅ life 53 / onebot 36 | ✅ | |
| 隐私扫描 `privacy-scan` | ✅ 276 文件无命中 | ✅ | |
| 补丁应用与产物比对 `verify-patch-apply` | ✅ life 54 / onebot 36 逐字节一致 | ✅ | 独立另做一次，见 §3.7 |
| AST 提取 `ast-audit/verify` | ✅ 通过 | ✅ | |
| AST 依赖图审计（`XIAOMAN_AST_AUDIT=1`） | ✅ `forbidden: []`、`expandedCycles: []` | ✅ 同 | `nodes 440 / edges 1107 / cycles 2` 两版一致 |
| 架构边界 | ✅ `[]` | ✅ `[]` | |
| T12-A 专项测试 | ✅ 4/4 | ❌ 1/4 | |
| 全量离线测试（`TZ=Asia/Shanghai`） | ✅ **440/440** | — | |
| 全量离线测试（`TZ=UTC`） | ⚠️ **439/440** | ⚠️ 同 | 唯一失败为 S11，见 §6 |
| 独立负例（本报告） | ✅ 8/8 | ❌ 3/8 | 发行产物亦 8/8 |
| RED 反例保留 | ✅ 4 项仍 RED | ✅ | G3 / G-CROSS-CHANNEL / G-REJECT-FEEDBACK / T12 切号 |

---

## 6. 常规 CI 失败归属（不规避、不修改候选）

**CI run**：[PR #43 常规 CI（windows-latest）](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52770173535)（head_sha = `cc8ed09…`，job `check-all (windows-latest)`）：

- 失败步骤：第 4 步 `Syntax, patch coverage, privacy scan, offline tests`；
- 第 5–8 步（补丁应用、AST 安装、AST 提取、AST 依赖图审计）**全部 skipped**，即 CI 上发行与 AST 门禁**未执行**。

**本地复现与归属**：

| 环境 | 候选 `cc8ed09` | C08 基线 `cc63507` |
|---|---|---|
| `TZ=Asia/Shanghai`（本机默认） | 440/440 全通过 | — |
| `TZ=UTC` | **439/440**，唯一失败 `S11 跨午夜静默窗口` | **同一测试同样失败** |

结论：该失败为**既有基线问题**，由 S11 夹具依赖本地时钟/时区导致，**与 T12-A 候选无关**；按任务卡由 R4-D08-S11 另行修复。本验收**未修改候选、未跳过断言、未全局强制时区**以规避该失败。

因 CI 上发行与 AST 门禁被跳过，本轮已在本地**独立补跑**（§3.7、§5）：发行补丁产物逐字节一致、AST 审计通过。这属本地 L0 证据，**不等同于 CI 全绿**。

**环境差异**：本机 Node `v22.23.4`，CI 为 Node 24；未在 Node 24 下复跑。

---

## 7. 保留缺口与未做事项

- **未做**：真实 Host（L1）、真实 QQ 渠道、真实模型、跨重启长期观察；未做 T12-A 与 A04 / T12-B / G3 的组合验证；未在 Node 24 下复跑。
- **未放行**：T12 整体。T12-A 仅在固定 SHA `cc8ed09` 上限定通过；T12-B 由 R4-VH08-B 独立验收。
- **保持 RED**：`G-REJECT-FEEDBACK`、`G-CROSS-CHANNEL`、`T12 账号切换`、`T12-REJECT`（全局持久化撤回闭环）。候选未触碰这些范围。
- **S11**：跨午夜夹具时区问题待 R4-D08-S11；本验收不代为修复。
- **生产路径边界**（§3.1）：生产 `resolvePolicy` 已收敛 `lifeOwnerQQ`，本修复主要覆盖运行期 `adminUsers` 变更的纵深防御。若未来引入不经 `resolvePolicy` 的 policy 构造路径，需重新评估。

---

## 8. 验收产物

| 产物 | 说明 |
|---|---|
| 本报告 | `docs/testing/R4_V08_A_INDEPENDENT_ACCEPTANCE_20261230.md` |
| 独立负例 | `verify/v08a-independent.test.mjs`（8 项；通过 `V08A_ROOT` / `V08A_ONEBOT_LIB` 指向被测 lib，可对候选 / 发行产物 / 基线复用） |
| 发行产物验证 | 上游 `dsh-onebot-qq@0.12.1` 解包 + 三层补丁，36/36 逐字节一致 |

**复现命令**（在候选工作区）：

```bash
# 独立负例（候选）
V08A_ROOT=$PWD V08A_ONEBOT_LIB=$PWD/overlay/dsh-onebot-qq/lib \
  node --test verify/v08a-independent.test.mjs

# 独立负例（正式发行产物）
V08A_ROOT=$PWD V08A_ONEBOT_LIB=<补丁产物>/lib \
  node --test verify/v08a-independent.test.mjs

# S11 时区归属对照
TZ=UTC node scripts/check-all.mjs
```

---

## 9. 结论

**T12-A 管理员撤权隔离在固定候选 `cc8ed09e47f4cb446856117a6b636964e68438ab` 上限定通过。**

七项重点全部成立；独立构造的 8 项负例（覆盖实施者未触及的真实 `resolvePolicy` 合并语义、真实 `buildPlatformPrompt` 的 `ownerPrivate` 分支、写入侧调用计数、协议工具注册与执行双重 fail-closed）在候选与正式发行产物上 8/8 通过，在 C08 基线上 5/8 失败。正式发行补丁产物经独立构建验证 36/36 逐字节一致且修复确已入产物。常规 CI 失败经基线对照确认为既有 S11 时区问题，非本候选引入，本验收未作任何规避。

**不放行 T12 整体；不合并、不部署；不修改候选、锁定设计或管理状态。**
