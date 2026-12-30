# R4-H08-B T12-B 开发候选记录（实施者，非独立验收）

## 签收与范围
- 固定父提交：cc63507703268756d1e9bd59f92fba08698e53ba（C08）；远端 C08 分支 HEAD 已核对。
- 依据：最新 main 的 AGENTS、开发须知 v2、管理状态入口、management/status 的 R4-H08-B 行、锁定 01/02/04 册及安全规范；V08 独立报告 fe3472f7a6edf6239a8e490d679abf0e73308330 §5。
- 仅实施 T12-B；不改 G3、T12-A、H05/H07 的观察/原读入口，不修改锁定设计、management/status，不合流或部署，无真实账号、模型或平台外发。C08 中 A04 与未采纳的候选补丁保持原样，T12-B 原提案仅保留历史证据。

## 变更
- owner-dm-agent：初始绑定 tag + epoch；模型返回、异步上下文/读后、工具派发、待办保存、续聊、每条气泡发送前均检查原绑定；批次不将未处理的旧组重新绑定至新账号。无额外模型调用。切号后不写旧对话快照到当前运行目录，不做后续投影或主会话同步。
- index.js：真实 owner-DM 写工具派发复用既有 call 的 isCurrent/beforeDispatch 请求边界，社交队列和发送回执路径沿用原回合守卫；评论草稿模型返回后、好友私信、评论及动态草稿/发布复核。保留原有效权限、白名单与发送事务。私信回执回调仅在原绑定仍有效时投影。已获确认的结果不因其后切号被改写为未执行，不确定结果不盲重试。
- daily-dynamic：仅为 owner-DM 调用增加可选 isCurrent 守卫，兼容原自主/手动入口；动态发布 Python 启动前复核并保留原平台操作租约；已提交后按实际回执结算，过期回合不再进入读后确认。
- 发行 final-sync 补丁重新生成相关文件的最终差异，保留其他既有 hunks。

## 离线证据
Windows / Node v24.22.3。当前运行环境 GitHub git HTTPS 不通，使用 GitHub connector 取得固定基线原件；本地三产品文件及原 final-sync 的 Git blob SHA 与树一致（index 4cf8562c、owner-dm-agent 2d6afdb、daily-dynamic acb5f518、final-sync 5b078d99）。隔离文件副本，不是完整 checkout。
- 原 RED：node --test test/repro/t12-bili-account-switch-inflight.repro.mjs，基线 1 PASS / 1 FAIL；候选 2 PASS。
- 新反例矩阵（使用现有 VM 夹具，显式真实化正常气泡替身，载入真实 owner-dm-agent 文件）：基线初始 3 PASS / 9 FAIL；候选包含补充用例 15 PASS（tag/epoch/both 模型及写入、正常回复/写入/多气泡、silence、probe await、首条确认后切号、已执行/未知写回执）。
- 实际适配器声明提取测试（真实 index.js 的 runOwnerDmAction/runOwnerDmPublishComment、lifeDmWithReceipt、owner-DM send 声明，明确 stub MCP、社交队列、动态模块、凭据及配置）：12 PASS。验证延迟派发和原 guard 传递；不宣称真实 Python/MCP/Host 或动态模块端到端实测。
- 合计定向 29 PASS；未执行任何真实平台写入。node --check 变更产品文件通过。
- 从 C08 精确 overlay 反向应用原 index final-sync hunk（复原 blob d96c755），生成三个文件 diff；git apply --check、git apply、git diff --no-index 对比候选三文件无差异。其他原 final-sync hunk 原样保留。此为局部发行一致性，不替代固定上游完整重放。
- 完整 check-all、固定上游 2.8.7/OneBot 发行重放、AST 由 Draft PR Windows CI 执行；提交时尚无结果，不写 PASS。若 CI 失败或无 jobs，候选必须保持待补证；不可据本报告放行。

## 仍需独立验收
- 不以 VM 替身冒充实际平台。真实 message-burst、事务、动态发布、MCP wire 与账户切换生命周期须由完整发行/宿主及独立反例复核。
- 已派发的旧动作允许真实回执结算，不允许切号后再在新账号继续发送；旧回合不投影私密数据。若切号时尚无凭据，保持未知，不从新账号补发；旧回合本地已占位可能保持未结算，须按原账号既有回执/恢复语义核查，不冒充已撤销或已发送。
- H05/H07 共享观察读取入口不改，本次只阻止旧回合在异步读后继续工具/发送，不宣称其内部观察票据/长期记忆生产者已验收。
- 不宣告 T12 或阶段完成。G3、T12-A、跨会话撤回等仍按各自任务处理。主控统一更新状态；候选回退点为固定 C08 父提交。

## 首轮 CI（旧 HEAD e4370496d325c78c18251a3aab91c37fb40aceb4）
- Windows CI [52771237871](https://github.com/pka666666/dsh-xiaoman-life-kit/actions/runs/52771237871)：语法、隐私、设计锁通过；463 个用例 461 PASS / 2 FAIL，新增 27 个均 PASS。失败项为 memory-backup.test.mjs:122（保留策略）及 s07-s11-s14-missing-counterexamples.test.mjs:372（跨午夜静默）。两者未修改，尚需原基线复验，不能直接声称历史失败。
- patch coverage 因交付阶段错误剥去最后一个既有 hunk 的空白上下文行，导致 13/17 实计 12/16；第二次提交恢复原上下文（不改产品文件、测试和其它补丁内容）。完整上游重放与 AST 首轮被跳过，等待新 HEAD CI。
