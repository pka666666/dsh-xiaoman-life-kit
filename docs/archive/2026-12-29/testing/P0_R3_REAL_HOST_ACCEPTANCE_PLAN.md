# P0 第三轮真实 DSH 宿主验收计划

状态：待本地 Windows staging 执行。此文档是执行计划，不是验收通过报告。

## 版本与隔离

- 仓库：pka666666/dsh-xiaoman-life-kit
- 分支：codex/architecture-boundaries-audit
- 本轮代码基线：CI 已验证的第二轮修复提交；执行前先读取该分支最新 HEAD，并确认以下文件包含第二轮修复：
  - overlay/dsh-dafeiyu-life/index.js
  - overlay/dsh-dafeiyu-life/lib/config-precedence.mjs
  - overlay/dsh-dafeiyu-life/lib/life-willingness.mjs
- DSH：@deepseek-ai/dsh@0.3.0-rc.5
- Node：24
- 仅使用新的 staging DSH_HOME、profile、状态目录和 scripted provider。
- 不绑定真实 Bilibili/QQ 账号，不加载 onebot bundle，不允许网络模型请求、外发消息、评论、点赞、关注、电脑控制。
- 不访问或修改生产 profile、生产配置、生产记忆。
- 任何一个安全前置失败，立即停止该测试组并记录，不通过临时打开生产开关绕过。

## A. P0-01：本地私密记忆完整授权链

### A1. 正向授权

1. 启动独立 staging DSH，masterEnabled=false、lifeAgentMode=off、平台账号 unbound。
2. 通过主 Session 工具写入一条唯一测试身份事实。
3. 确认 localSessionWillingnessScope 非空、isLocalLifeWillingnessScope=true。
4. scripted provider 记录每次请求的 scene、route 和响应，不记录记忆正文到长期日志。
5. 让 willingness 对单一 session_private_read 候选返回 act，candidateId 必须匹配实际候选。
6. 确认 trace 包含 model-call、model-input、model-output、model-choice(act)。
7. 确认工具 verify 接受当前 scope、当前 Session、当前 owner turn 下精确匹配的 proof。
8. 确认工具返回唯一测试事实，且只返回给当前主人主 Session。
9. 确认 receipt 正常结束并清理 proof；本地读取不得调用外部 admission settle。

通过标准：必须真实到达 scripted willingness provider；不能只通过 candidate-scan/candidate-detail；返回结果必须经过 proof 验证。

### A2. skip / defer / invalid / provider failure

分别使用全新事实和全新 owner turn 执行：

- skip：模型选择 skip，工具不返回任何记忆正文。
- defer：模型选择 defer，工具不返回任何记忆正文。
- invalid output：无效 JSON、错误 candidateId、越界字段，必须 fail-closed。
- provider failure / timeout：返回 unavailable，不得被伪装成 skip，也不得泄露正文。
- context build failure：同样 fail-closed，不得将系统故障当作自愿拒绝。

对每项记录 provider 调用次数、trace 终态、工具输出是否含测试事实（只记录布尔值，不把正文复制进日志）。

### A3. proof、取消与作用域隔离

- 修改 proof 的 scope、kind、id 或 expiry：verify 必须拒绝。
- 修改 sealedPrivateRead 的 tool/target：verify 必须拒绝。
- 对同一个 proof 重复 verify：第二次必须拒绝。
- 过期 proof：必须拒绝。
- willingness 模型在途时取消 owner turn：模型迟到返回后不得形成可交付 proof。
- owner turn A 结束后启动 B：A 的旧结果不得交付。
- Session A 切换到 Session B：A 的旧 scope/proof 不得在 B 使用。
- Session revision 变化：旧 proof 失效。
- platform account generation 变化：旧平台 scope/proof 失效；不要绑定真实账号，可使用受控 fake generation adapter。
- 第二个非主人 Session：不得获得主人私密读取工具或读取能力。
- local scope 下提供非记忆候选（如 social / video / write）：必须拒绝。
- masterEnabled=false 时尝试外部平台读取、写入或其他 Life 行为：必须 fail-closed。

### A4. trace 与数据保护

- 允许保留固定错误码、阶段名、长度、布尔结果。
- 不得将测试记忆正文、真实 UID、文件路径、prompt 或凭据写入审计日志。
- 检查取消/拒绝/旧 scope 失败没有残留可复用 proof。

## B. P0-02：首次启动与配置优先级

### B1. settings descriptor 存在（真实宿主）

1. 新建 pristine staging home/profile，确认插件数据目录和 config.json 不存在。
2. 在宿主 patch config 中提前设置 masterEnabled=false、autoComment=false、interactionRepliesEnabled=false、dmWatch=false、mainSessionBridgeEnabled=false、autonomousPlannerEnabled=false、所有外部发送/自动操作开关 false，并设置一个可识别 mainSessionId。
3. 启动前记录 ctx.settings.describe() 的目标行：ns、value、base、user；记录 fiber._effectiveConfig 对应字段是否为 accessor object 及 get() 结果；不得输出敏感值。
4. 启动插件。
5. 检查：
   - /api/bili-duty/status 的 live cfg；
   - 生成的 bili-duty/config.json（尤其 _set:[]）；
   - scheduler snapshot；
   - mainSessionId；
   - planner/interaction/dm/reply/notification 各项实际 enabled/polling。
6. 所有宿主关闭值必须保持 false；不得被 DEFAULTS 改为 true。
7. 检查 scheduler snapshot 与 live status 不得互相矛盾。

### B2. 重启持久化

- 正常关闭 staging DSH，再启动同一 staging profile。
- 再次读取 live cfg、config.json、scheduler snapshot。
- 所有宿主安全 false 必须仍为 false；mainSessionId 不得丢失。
- 任何开关为 true 都是 FAIL，不以“当前没有账号/没有 bundle”解释为安全。

### B3. 显式本地偏好优先级

- 使用真实插件面板明确保存一个安全无副作用的本地偏好（不要打开任何外部动作开关）。
- 确认对应 key 进入 _set。
- 在 DSH user layer 和 host baseline 设置不同值，验证明确保存的本地偏好仍按既定 precedence 生效。
- 另外选择一个未在插件本地显式保存的键，验证 DSH user layer 优先于 host base。
- 重启后重复检查，确认设置持久化。

### B4. settings descriptor 缺失

- 在独立 harness 中，于插件 apply 前可靠注入 settings.describe() => []，并记录 stub 确实生效的证据；不得只覆盖闭包变量后声称成功。
- 使用真实 DSH apply(ctx, config) 传入的 accessor-shaped config 对象。
- 检查 no-row 分支是否通过 normalizeHostConfig 读取 accessor.get()，并保留所有安全 false 与 mainSessionId。
- 如果无法可靠制造 descriptor 缺失场景，明确标记未验证，不得算通过。

## C. 汇总证据

输出一份新报告：P0_HOST_RUNTIME_ACCEPTANCE_REPORT_R3_20261229.md。

必须包含：
- 实际执行的 commit SHA、DSH/Node 版本、staging 路径、profile、开始/结束时间。
- 每项用 PASS / FAIL / NOT RUN 表示。
- willingness provider 调用计数、trace 阶段、最终选择、proof verify/receipt 结果。
- live cfg、config.json、scheduler snapshot 的脱敏对照表。
- owner turn、Session revision、scope、generation 失效测试结果。
- 任何未执行项的原因。
- staging 清理结果、进程归零确认、生产测试事实命中为 0 的检查结果。
- 不要把 CI 139/139 或 patch apply 通过当作真实宿主验收通过。

## 最终门禁

只有 A、B 所有强制项目全部 PASS，且 staging 清理通过，才能把 P0 标记为真实宿主通过。任何 NOT RUN 都不能计为 PASS。未经确认不得合并 main、部署生产或打开生产外部行为开关。
