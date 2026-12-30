# T05/S03–S04：真实观察入口的主人作用域接线修复

- 分支：`codex/t05-live-binding-fence-20261230`，固定基线 `10500d91d68b29c2de23053006ed30a5e01c387a`（T07 Draft PR #31）。独立候选，不写集成分支、main、生产，未修改锁定设计。
- 目的：修复 T05 实际装配而不是重复实现 A02（旧 observation 的版本回放，另由 07 合流）。未修改候选账本、约定内核、记忆内核、发送器、模型、生活节律或费用策略。

## 复现与路径

实际 planner 的 `scope=getLifeAccountTag()` 是 16 位 B 站账号标签。旧 index 入口将其与 `agreementScope(ownerAgreementBinding())`（64 位 SHA-256）直接比较；任何合法账号均不能通过。以合成绑定调用真实 agreementScope 得到长度 16 / 64，旧判断为 false。先前的 port 单测直接构造 64 位 agreement scope 后调用 runtime，未经过这里，不能证明生产接线成功。

原路径：自主视频读取 / 已完成 TODO → planner 的视觉回执 → index.recordLifePassiveObservation → builder → runtime → 单一 agreement kernel。TODO 原路径还会在视觉回执失败后尝试调用被动端口。

## 改动及结构证据

- 复用现有 `life-passive-observation-source.mjs` 新增本地 port，不新建持久状态、服务或模型请求。实际视频读取前捕获账号、派生 agreement scope、账号代次、策略 revision、当前 QQ 通道对象身份。
- 只在原读门仍有效、确有 fresh/global 视觉回执、同一账号和 BV、显式可信视觉及声学证据都通过时，给该次原始 result 对象赋内存 WeakMap 收据；不把收据拼入模型输出、不序列化、不写日志。调用方不能靠复制 JSON、修改 proof 或传入 64 位 scope 获准。
- 视觉回执落账后，由 planner 当前 gate 以及曾捕获的绑定复验，而不是沿用已经自然关闭的读选择 lease（回执落账会使 Episode 的 observe_video 菜单失效）。账号、主人、人物、generation、策略 revision 或通道对象更换时拒绝旧结果。精确收据消费一次，账本/版本规则仍由原 runtime/kernel 决定。
- TODO 仅在原视觉回执成功后尝试被动留存；其他既有浏览、记忆和执行行为不变。新增唯一静态依赖 source (behavior-application) → agreement-kernel (behavior-kernel)，未新增文件或循环。
- 发行：final-sync 三段 delta（index、planner、source），取已组合基线的真实 overlay 重放增量并逐字节 cmp 三文件通过。完整 pinned npm parity/AST 未在本环境执行，以 Windows CI 为准。

## 本轮验证（Linux Node 24.24.0）

- 原 guard 独立复现：false（16 与 64）；修复后新增六项 synthetic reader + 真实 kernel/ledger 的隔离测试。
- `node --test test/t05-passive-observation-wiring.test.mjs test/t05-passive-evidence-replay.test.mjs test/wiring.test.mjs`：25/25。覆盖实际 port account tag 转换、同对象/同 proof、重复消费、账号/人物/主人/策略/通道变化、取消、缓存/非 global、无声学证据、读门在正常回执后关闭。
- `node scripts/check-all.mjs`：语法/patch coverage/隐私/锁定设计通过；65 文件，411/413 PASS。两项 FAIL 是 Windows 路径语义（计划任务 wrapper 和插件备份配置），固定基线独立测试同两文件 11/13 PASS、复现相同两 FAIL；不记为全量通过。
- `node scripts/t07-joint-replay.mjs --json --cleanup`：6/6 PASS（L1 模拟）。未把该模拟或本候选 synthetic 声学样本冒充真实媒体。
- 锁定 01、02 blob 分别仍为 `8b87958f6ece32057a82e15c7af890ee0e6745ad` 和 `75aaffc5c27c726ce166f43613b59173701d7937`。

## 未完成与回退

暂无真实 acoustic producer，read result 当前并不生成 passiveAgreementEvidence；仍 fail-closed，不能宣称真实 B 站浏览/留存/分享已完成。实际 pinned reader/Host 的原始 result 与 proof 是否贯穿 TODO 包装，需待真实提供者接入后复验；如 wrapper 复制 result，本端按设计不接受。实际 QQ 撤权与重连、账号绑定变化须以隔离 Host 真实运行验证，本方案只复核已有可见可信绑定和调用门，不声称发现所有瞬间撤权或同值切换。A02 历史版本回放及读中改约定的时序需随 07 整合候选验证，不能用本候选替代。D04/D07、E01–E08、T07 L4 保持原 FAIL/BLOCKED/NOT RUN。

回退：独立候选不合并即可；不得临时取消 scope/证据门以启用 live。将本候选的三个 runtime 文件、对应 final-sync 增量和两份测试逐段合流，避免覆盖 07 / A02 其他补丁。Windows CI、独立复验和统一合流通过后才能扩大验收。
