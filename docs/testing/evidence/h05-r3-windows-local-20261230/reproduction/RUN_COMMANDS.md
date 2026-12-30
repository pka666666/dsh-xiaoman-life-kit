# Reproduction commands（R4-H05-R3-WIN，脱敏占位符）

本文件说明本次本地 Windows 实测如何复现。所有 `<...>` 占位符由执行者替换为本机绝对路径；不要把填好真实路径的副本提交回仓库。原始终端日志与证据仅含占位符/脱敏副本。

## 0. 占位符与前提

- `<REPO_DIR>`：候选分支的干净 worktree，detached HEAD 于 `f9a239b717c1022727f251c9f3886dd7ffbff3c1`（PR #39 候选 SHA；本次未修改它）。
- `<WORKDIR>`：**全新、独立**的临时目录，末级目录名必须为 `xiaoman-h05-r3`，例如 `<某个新建空目录>/xiaoman-h05-r3`。runner 会清理其 `audio`、`results`、`model`、`runtime` 子目录；不要指向生产目录或含重要文件的目录。
- `<NODE_BIN>`：Node 24+ x64 的 `node.exe` 所在目录。本次复用 DSH primary runtime 的 `node.exe`（v24.22.3），没有全局安装。
- `<TOOLS_DIR>`：隔离工具目录，存放解压后的 npm 11.21.3、npm shim 和（可选）npm 12.2.3。可由执行者任选空目录；只应包含 npm 工具，不与其他内容混放。
- 网络：需要能访问 `huggingface.co`（固定模型 revision）、`registry.npmjs.org`（精确 npm 包）和 `www.apache.org`（Apache-2.0 文本）。本次使用本机回环代理 `http://127.0.0.1:7890`；如本机不需要代理或代理端口不同，请相应设置/清空 `HTTPS_PROXY`、`HTTP_PROXY`、`NODE_USE_ENV_PROXY`、`npm_config_proxy`、`npm_config_https_proxy`。
- 调用者环境必须运行 **Windows PowerShell 5.1**（`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`），不能是 PowerShell 7+（`run-local.ps1` 会拒绝 Core 版本，而 `generate-speech.ps1` 依赖 System.Speech）。
- 系统要求：Windows 10/11 x64，且本机已安装可用的 Windows SAPI 语音（本次为 `Microsoft Huihui Desktop` zh-CN 女声）。

## 1. 准备隔离 npm（本次实测方式；非候选内容）

本次本机 PATH 中没有 npm；取用 npm 官方 tarball 解压到 `<TOOLS_DIR>`，未做全局安装：

```powershell
# 例：npm 11.21.3（通过实测的版本）
$tools = '<TOOLS_DIR>'
$node  = '<NODE_BIN>\node.exe'
Invoke-WebRequest -Uri 'https://registry.npmjs.org/npm/-/npm-11.21.3.tgz' -OutFile (Join-Path $tools 'npm-11.21.3.tgz')
New-Item -ItemType Directory -Force -Path (Join-Path $tools 'npm11') | Out-Null
& "$env:SystemRoot\System32\tar.exe" -xzf (Join-Path $tools 'npm-11.21.3.tgz') -C (Join-Path $tools 'npm11')
# npm-shim.mjs 放到 $tools 根；它转发到 $tools\npm11\package\bin\npm-cli.js 并去掉 --no-save
```

`npm.cmd`（放在 `$tools`，内容为两行批处理；其中路径替换为真实 `<NODE_BIN>` 与 `<TOOLS_DIR>`）：

```bat
@echo off
"<NODE_BIN>\node.exe" "<TOOLS_DIR>\npm-shim.mjs" %*
```

`npm-shim.mjs` 原样见本目录 `npm-shim.mjs`。**为什么需要它**：候选 `run-local.ps1` 的 `npm install --no-save ... --package-lock=true` 在 npm 11/12 下不生成 `runtime/package-lock.json`，而 `run-benchmark.mjs` 强制读取它；shim 仅去掉 `--no-save`，不改候选代码。实测 npm 12.2.3 与 11.21.3 均复现该缺陷（run1/run2 日志）。

## 2. 执行候选 harness（Windows PowerShell 5.1）

在 pwsh 工具（或任意 PowerShell 会话）中设置环境变量后调用 Windows PowerShell 5.1：

```powershell
$tools = '<TOOLS_DIR>'
$nodeBin = '<NODE_BIN>'
$env:PATH = "$tools;$nodeBin;" + $env:PATH

# 代理（按本机网络调整；Node fetch 需要 NODE_USE_ENV_PROXY=1 才读取 HTTPS_PROXY）
$env:HTTPS_PROXY = 'http://127.0.0.1:7890'
$env:HTTP_PROXY  = 'http://127.0.0.1:7890'
$env:NODE_USE_ENV_PROXY = '1'
$env:npm_config_proxy = 'http://127.0.0.1:7890'
$env:npm_config_https_proxy = 'http://127.0.0.1:7890'
$env:npm_config_fetch_retries = '3'

$log = '<EVIDENCE_DIR>\logs\run3-console.log'   # 本地证据目录，自行创建
& "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass `
  -File '<REPO_DIR>\scripts\h05-r3\run-local.ps1' -WorkDir '<WORKDIR>' *> $log
$LASTEXITCODE   # 应为 0
```

说明：`run-local.ps1` 不接受代理参数，代理仅通过调用者环境变量传入；脚本内部 `Push-Location` 到 worktree 根，按脚本自身路径解析 `scripts/h05-r3`。也可先 `Set-Location <REPO_DIR>` 后按 README 的相对路径调用。首次完整通过轮耗时约 1–2 分钟（run4 复跑约 90.5 s）。

重复执行：先另存上一轮 `results` 全部文件（或把整个 `<WORKDIR>\results` 复制到证据目录），再重跑；runner 会清理 `<WORKDIR>` 下 `audio`/`results`/`model`/`runtime`。

产物：`<WORKDIR>\results\{assets-manifest.json, worker-1-threads.json, worker-2-threads.json, worker-4-threads.json, scores.csv, raw-events.csv, summary.json}`；模型与许可证在 `<WORKDIR>\model\`；生成音频在 `<WORKDIR>\audio\`（不提交）。

## 3. 统计与对照脚本（对已保存的 results 运行）

证据目录 `<EVIDENCE_DIR>` 的布局（把本目录的 `raw-results-run3/`、`raw-results-run4/` 与 `analysis/` 放在同一目录下）：

```
<EVIDENCE_DIR>/
  raw-results-run3/*
  raw-results-run4/*
  analysis/
  reproduction/*.mjs
```

```powershell
$node = '<NODE_BIN>\node.exe'
$ev   = '<EVIDENCE_DIR>'
$env:H05_R3_EVIDENCE_DIR = $ev
$env:H05_R3_WORK_DIR = '<WORKDIR>'   # 仅 analyze-rows.mjs 读取音频 dataset.json 时需要
$env:H05_R3_REPO = '<REPO_DIR>'      # 仅补充探针需要（用于 --cancel-worker 脚本路径）

& $node "$ev\reproduction\analyze-summary.mjs"   # 写 $ev\summary-extract.json
& $node "$ev\reproduction\analyze-rows.mjs"      # 写 $ev\rows-analysis.txt
& $node "$ev\reproduction\summarize2.mjs"        # 写 $ev\report-data.json
& $node "$ev\reproduction\compare-runs.mjs"      # 写 $ev\run3-vs-run4.json
```

（本次 evidence 目录中这些产物在 `analysis/` 下；若脚本不在 evidence 根，请把输出位置对应的文件移入 `analysis/`。脚本使用 `H05_R3_EVIDENCE_DIR` 指向含 `raw-results-run3`/`run4` 的目录。）

## 4. 补充异常输入与取消探针（独立于候选 runner）

在已有一轮完整结果与 `<WORKDIR>` 内模型/音频/运行时的前提下运行（每个危险用例在独立子进程中，避免原生崩溃影响父进程）：

```powershell
$node = '<NODE_BIN>\node.exe'
$ev   = '<EVIDENCE_DIR>'
$env:H05_R3_EVIDENCE_DIR = $ev
$env:H05_R3_WORK_DIR = '<WORKDIR>'
$env:H05_R3_REPO = '<REPO_DIR>'

& $node "$ev\reproduction\supplementary-probe.mjs"
# 写 <EVIDENCE_DIR>\probe-cases\（临时 WAV，可删）与 <EVIDENCE_DIR>\supplementary-probe.json
```

探针读取 `<WORKDIR>\model\model.int8.onnx`、`class_labels_indices.csv`、`<WORKDIR>\runtime\node_modules\sherpa-onnx-node`、`<WORKDIR>\audio\` 下的既有 WAV，并调用 `<REPO_DIR>\scripts\h05-r3\run-benchmark.mjs --cancel-worker`。

## 5. 证据脱敏

提交前对终端日志与探针 JSON 做路径替换为 `<H05_R3_WORKDIR>`、`<H05_R3_REPO>`、`<H05_R3_TOOLS>`、`<H05_R3_EVIDENCE>`、`<H05_R3_TESTROOT>`、`<USER_PROFILE>`、`<H05_R3_CWD>` 等占位符；原始 harness 的 results JSON 由 harness 自身脱敏（本次复核无盘符/用户目录）。模型权重、WAV、`dataset.json`、npm 工具目录不入库。
