# P1 工具取消与副作用边界审计（DSH 0.3.0-rc.5）

日期：2026-12-29  
审计基线：上游 deepseek-ai/deepseek-harness tag dsh-v0.3.0-rc.5。本审计只针对该固定版本，不把 master 或后续版本行为推断为当前运行时事实。

## 结论

DSH 0.3.0-rc.5 已提供每次工具调用的 exec.signal，但它不是自动取消所有副作用的万能开关。工具实现必须把 signal 传给底层 provider，并在返回前等待已启动工作停止。run_in_background 是刻意脱离单次工具调用的任务，依靠 JobRegistry 的 Agent owner 生命周期回收。

此前小满在工具 dispatch 前有权限 guard，但在管理员撤权或任务取消时没有主动杀掉当前 Agent 名下已启动的后台 Job。Agent 最终 dispose 会触发 DSH owner cleanup，但若 Agent 正在等待另一个非合作工具，后台 Job 可能继续运行到 dispose。已增加立即按 exact Agent owner kill 的处理，并保留 Agent dispose 的最终 await/cleanup。

## 固定版本源代码证据

- ToolDefinition / ToolExecution contract：https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/core/tools/src/contracts.ts。工具 execute 收到 AbortSignal；实现必须 forward signal，并在返回前确保启动的工作已 settle。
- Bash tool：https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/shell/tool-bash/src/index.ts 与 background process adapter：https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/shell/tool-bash/src/background.ts。前台 shell 将 signal 传入 shell execute；取消时终止对应进程并等待退出。run_in_background 会创建独立 Job，不再受原工具调用 signal 直接控制；Job owner 绑定 exec.agent.id。
- LocalJobRegistry：https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/jobs/jobs-local/src/index.ts。Job 归属具体 Agent Session；Agent scope dispose 会 cancel owned jobs 并等待 producer settle。Job cancel hook 要同步、幂等；producer 若不合作，registry 只能报告/强制终结记录，不能证明外部副作用已停止。
- Filesystem write：https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/fs/tool-fs/src/write.ts 与 edit：https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/fs/tool-fs/src/edit.ts。将 exec.signal 传给文件 provider 的写入/编辑操作。
- Filesystem patch：https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/fs/tool-fs/src/apply-patch.ts。按文件顺序执行 patch，并在每个操作前检查 signal；若底层 provider 已开始写入后才取消，返回结果会区分部分应用/未知状态，不能把它解释成全量回滚。
- CUA native client：https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/computer-use/cua/src/native-client.ts 与 held inputs：https://github.com/deepseek-ai/deepseek-harness/blob/dsh-v0.3.0-rc.5/packages/computer-use/cua/src/held-inputs.ts。取消会发送原生 cancel 请求并等待确认；超时会使连接失效并报告动作可能已经发生。held key/button 有 cleanup 机制，在 scope dispose/取消时释放。

## 小满本轮修改

### 1. 立即停止 Agent-owned background jobs

ChatBridge.cancelOwnedJobs(agent, reason) 通过 DSH ctx.get('jobs') 读取当前 Agent 的 Job 列表，只选择同时满足以下条件的记录：

- job.owner 与 agent.id 字符串严格相等；
- job.status === 'running'；
- 绝不触碰 owner 缺失的共享 Job、其他 Agent 的 Job 或已经进入 stopping/terminal 的 Job。

随后以 jobs.kill(job.id, agent.id, reason) 发起取消。调用失败会记录 warning，不会因此跳过 Agent 自身取消。

触发点：
- 主人主动 /task cancel；
- 任务超时或 runner stop 触发 handle.cancel；
- 500ms authority watcher 发现管理员撤权、QQ bot identity 或连接代际变化。

### 2. 保留 Agent dispose 的最终清理

立即 jobs.kill 只负责缩短撤权到后台进程停止之间的窗口。Agent 最终 dispose 仍由 DSH LocalJobRegistry 的 owner cleanup 负责 cancel/await；AsyncTaskRunner 在 task finalization 中等待 handle dispose。不能因为 jobs.kill 已返回，就宣称后台 producer 已经停止。

### 3. 回归覆盖

- 离线 bridge 集成测试提供 fake JobRegistry，验证只 kill 当前 Agent 的 running Job；foreign、unowned 和 stopping Job 均保留。
- 用户取消和 authority revoke 都触发 exact-owner job kill。
- 真实宿主探针加载固定 DSH dsh-jobs-local 与 dsh-tool-jobs，为 Agent 建立合成后台 Job，验证取消后 producer 收到 abort、Job 最终 killed 并被 wait 到 settle。
- 宿主探针不启动真实 shell 命令；它验证 bridge → JobRegistry owner cancel 这条边界。

## 仍未证明的事项

1. 真实 Windows tool-bash 前台 child process 在取消、超时和宿主退出时均实际退出；需要 DSH 0.3.0-rc.5 本机 staging。
2. 真实 run_in_background shell job 的进程树终止、子进程继承与退出确认；合成 Job probe 不能替代。
3. Windows 文件 provider 在写入已开始后收到 signal 的精确落盘语义；需要针对同一文件做受控取消测试，保留部分写入/未知结果语义。
4. CUA 原生驱动的 cancel acknowledgement、连接失效和 held-input release 需要真实设备/驱动 staging。
5. 任何非合作工具或已提交的外部副作用都无法由 dispatch guard 回滚。每个副作用仍需在提交点复核 task/authority，并把结果未知作为一等状态。

## 验收要求

运行 python scripts/staging/stage_cli.py，该流程现在会先执行 DSH Agent/ToolsService guard 探针、Agent-owned background Job cancellation probe，再执行两次独立 CLI 进程的隔离验收。必须使用可信的原版上游 npm 解包目录与 DSH 0.3.0-rc.5 runtime。CI patch-apply 和离线测试通过不等于该 staging 通过。

生产未部署；不允许为通过测试而关闭 guard、扩大 adminUsers 或把未知副作用结果伪装成成功。


## Windows CI 证据（2026-12-29）

实现与宿主探针代码所在 PR head 的 Windows Node 24 CI 已通过：128 个 JS/MJS 文件语法检查；4/4 check-all 门禁；210/210 离线测试、34 个测试文件、0 failed / 0 skipped；隐私扫描；Life 2.8.7 50 文件与 OneBot 0.12.1 28 文件发行补丁/overlay 精确一致；native ESM memory runtime integration 与 cross-session rebind integration 通过。CI 没有执行 scripts/staging/stage_cli.py，因此不代表真实 Windows shell、文件 provider 或 CUA 设备已通过取消验收。
