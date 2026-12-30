param([string]$Mode = 'plain', [string]$Tag = 'A')
$ErrorActionPreference = 'Continue'
Remove-Item Env:NODE_TLS_REJECT_UNAUTHORIZED -ErrorAction SilentlyContinue
$acc = '<ACCEPTANCE_DIR>'
$nodeBin = '<NODE24_BIN>'
$env:PATH = "$acc\tools\$Mode;$nodeBin;" + $env:PATH
$env:HTTPS_PROXY = 'http://127.0.0.1:<PROXY_PORT>'
$env:HTTP_PROXY = 'http://127.0.0.1:<PROXY_PORT>'
$env:NODE_USE_ENV_PROXY = '1'
$env:npm_config_proxy = 'http://127.0.0.1:<PROXY_PORT>'
$env:npm_config_https_proxy = 'http://127.0.0.1:<PROXY_PORT>'
$repo = '<CANDIDATE_WORKTREE>'
$work = "$acc\work\xiaoman-h05-r3"
$log = "$acc\logs\run-$Tag-console.log"
$sw = [Diagnostics.Stopwatch]::StartNew()
& "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$repo\scripts\h05-r3\run-local.ps1" -WorkDir $work 2>&1 | Out-File -FilePath $log -Encoding utf8
$code = $LASTEXITCODE
$sw.Stop()
Write-Output "exit=$code wallMs=$($sw.ElapsedMilliseconds)"
Write-Output "node=$((Get-Command node).Source) npm=$((Get-Command npm).Source)"
Write-Output "nodeVersion=$(node -p process.version)"
