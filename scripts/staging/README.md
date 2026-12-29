# 隔离 DSH 验收

在 Windows x64 使用 Python 3.12+、Node.js 24、Git。将 node 和 git 放入 PATH。已验环境为 DSH Desktop 0.3.0-rc.5。以下 PowerShell 命令在仓库根目录执行，先把两个示例路径改成实际绝对路径。

~~~powershell
$env:PYTHONDONTWRITEBYTECODE = '1'
$env:XIAOMAN_UPSTREAM = 'X:\release\upstream'
$env:DSH_RUNTIME_DIR = 'X:\DSH\resources\app\dsh'
python scripts/staging/stage_cli.py
~~~

- XIAOMAN_UPSTREAM 下放置可信的原版 npm 解包目录 life-2.8.7/package 和 onebot-0.12.1/package。启动时核对 manifest 名称与版本，并拒绝已安装目录、嵌套依赖和链接。名称版本检查不能证明文件来源。
- DSH_RUNTIME_DIR 仅指向包含 @deepseek-ai/dsh-desktop-runtime 的运行时目录。不要传入用户资料、生产 profile、凭据或已修改的插件目录。
- 仅检查发行补丁、文件一致性、记忆模块和跨会话交接可执行 python scripts/staging/prepare_stage.py，无需 DSH_RUNTIME_DIR。

## 隔离与验收边界

验证器在 Node 所在盘根目录创建 xiaoman-acceptance- 开头的随机临时目录，需要该位置的创建权限。Life 会逐级核对祖先目录，因此不在个人主目录下建测试树。上游只做复制，所有补丁和测试数据均写入临时副本。正常退出时删除临时副本。

完整流程还会执行 DSH 工具守卫、Agent、Agent-owned background Job 取消/等待验收，以及两次独立 CLI 进程验收。Job 使用合成 producer，不启动真实 shell 命令。CLI 使用临时 HOME 与 DSH_HOME、受限读写、禁止子进程和 worker、拦截网络 API，并关闭外部自主动作。测试使用合成会话和无副作用工具，不连接生产账号。两次 STAGE_READY 的 duplicateOnEntry 应依次为 false 和 true，清理数量应一致。禁用模式下 recall 为 false 是预期拒绝，不证明真实账号已授权。

仅对可信代码执行。原生引导需 --allow-addons，Node 会输出 PERM0001 警告。加载检查仅放行指定的 DSH 自带绑定。Node 权限和 JS 拦截不等于操作系统沙箱，CLI 之外的补丁与 SDK 验证进程不具备这些限制。脚本有非零退出码时先查看失败阶段，不要通过修改线上配置或关闭授权门禁来处理。
