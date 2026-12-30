# T05 观察证据版本围栏候选（2026-12-30）

基线为会话04候选 `a44b0292c8860793f2efbbb38fa478e51272864f`，对应审查报告 A02。独立工作分支，未合并、未部署。源代码候选最后一条测试提交 `0e4a0d29e219dfeb6e7d3ea01080270851e36578`。

## 已完成
1. 已成功留存或持久化的观察 ID 由本地观察投影持有不可变约定 ID + revision 收据，而**当前**约定继续由唯一 T04 kernel 决定。每次匹配后的 record 要求对应 revision；同版本重复幂等，跨版本（仅静默改口、撤回重建、重启复载）拒绝，旧 v1 无绑定投影可读但不能自动冒充新约定收据。持久化之后 kernel 再确认当前 version，若中间发生故障，同版本可重试留存；在锁内和 rename 前复查身份。不增加队列、模型调用、发送权或记忆写入。
2. live builder 不再以构建当前时间刷新旧材料，必须由受信声学构件提供原始 observedAt；缺失、未来值拒绝，原有 7 天有界投影限制保留。真正新观察须有新的受信 receipt/evidence ID，而不是重新生成时间标签。
3. 新发现生产装配错配：autonomous-planner 两条观察路径传入 16 位平台 accountTag，原 index 直接与 64 位 agreementScope 比较，真实路径会被拒绝。新 bindPassiveObservationContext 显式区分账号标识与复合约定 scope，并冻结 generation、policyRevision、owner/character 的复合身份，实际调用仍在当前性围栏内。没有真实声学生产者时仍 fail-closed。
4. 同步 overlay-sync patch 中 index.js 与三个新增文件段及主机探针的合成 artifact 形状，保持其他补丁与锁定文档不变。

## 实际验证（本机 Windows Node 24.22.3，纯隔离源码片段）
- 原始 A02 反例在旧候选失败，新候选单独复跑 1/1 PASS。
- t05-passive-observation-wiring.test.mjs 9/9 PASS，覆盖原五项、同条件改口/撤回重建（含跨重载）、旧投影与过期/缺失 receipt 时间、账号 tag/复合作用域与 owner/代际/策略变化、身份失效的原子写前围栏及相同 revision 的中断恢复。不把 1/1 与修订测试中的同类行为当作十个不同功能。
- 修改后的 patch hunk 计数正确；以旧候选真实 index 源码逆放原 index hunks得到同一补丁前底稿，再正向放新 index hunks，结果逐字符等于新 overlay；三个新增文件的 patch 正文逐字符等于新 overlay。不是完整 pinned 解包/发行重建，CI 与全量回归尚待。
- 同步真实 Host 探针代码但本轮未执行真实 Host，不得声称已通过。没有发 QQ 消息、连接 B站、使用真实模型或生产数据。

## 仍待处理/验收
- 实际 reader 仍未产生可信结构化 acoustic artifact。真实 producer 接入时必须证明 observedAt 与唯一 receipt 不可重签，读取开始时绑定约定版本/账号代际，拒绝跨读取期间改口后送达的结果，包括从未留存且跨版本延迟到达的旧观察。当前修复关闭**已留存观察**跨新 revision 重放路径，不意味着所有未来 producer 路径已经完整；不提前启用 live。
- 现有 v1 投影出现可选 agreementRef 字段后，旧候选的严格读取器会拒绝新文件（fail-closed），不自动覆盖或降级。实际切换前必须演练回退/恢复，保留证据；本次未改变生产文件。
- 独立完整 Windows CI、最终组合分支的 pinned 发行/AST、真实 T04 lifecycle/S03/S04、实际 QQ/B站均待证。T07 保持未放行。无模型降级、无自主频率调整、无 main 或生产修改。
