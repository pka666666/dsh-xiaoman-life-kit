param(
  [string]$WorkDir = (Join-Path $env:TEMP 'xiaoman-h05-r3'),
  [string]$OwnerAudioManifest = ''
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSEdition -ne 'Desktop') {
  throw 'Run this script from Windows PowerShell 5.1 (powershell.exe), not PowerShell Core.'
}

$WorkDir = [System.IO.Path]::GetFullPath($WorkDir)
$workRoot = [System.IO.Path]::GetPathRoot($WorkDir)
if ($WorkDir.TrimEnd('\', '/') -eq $workRoot.TrimEnd('\', '/') -or (Split-Path -Leaf $WorkDir) -ne 'xiaoman-h05-r3') {
  throw 'WorkDir must be a dedicated directory whose final folder name is exactly xiaoman-h05-r3; refusing unsafe cleanup.'
}
if (Test-Path -LiteralPath $WorkDir) {
  $workItem = Get-Item -LiteralPath $WorkDir -Force
  if (($workItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
    throw 'WorkDir must not be a symbolic link or junction.'
  }
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$env:H05_R3_WORK_DIR = $WorkDir
$env:H05_R3_AUDIO_DIR = Join-Path $WorkDir 'audio'
$env:H05_R3_RESULTS_DIR = Join-Path $WorkDir 'results'
$env:H05_R3_RUNTIME_DIR = Join-Path $WorkDir 'runtime'
if ($OwnerAudioManifest) {
  $env:H05_R3_OWNER_AUDIO_MANIFEST = (Resolve-Path $OwnerAudioManifest).Path
}
else {
  Remove-Item Env:H05_R3_OWNER_AUDIO_MANIFEST -ErrorAction SilentlyContinue
}

if (-not [Environment]::Is64BitOperatingSystem) {
  throw 'A 64-bit Windows operating system is required.'
}
$nodeMajor = [int](node -p "Number(process.versions.node.split('.')[0])")
if ($LASTEXITCODE -ne 0 -or $nodeMajor -lt 24) {
  throw 'Node.js 24 or later is required. No project dependency will be modified.'
}
$nodeArch = node -p "process.arch"
if ($LASTEXITCODE -ne 0 -or $nodeArch -ne 'x64') {
  throw 'A 64-bit x64 Node.js runtime is required.'
}
if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
  throw 'npm is required.'
}

foreach ($path in @($env:H05_R3_AUDIO_DIR, $env:H05_R3_RESULTS_DIR, (Join-Path $env:H05_R3_WORK_DIR 'model'), $env:H05_R3_RUNTIME_DIR)) {
  if (Test-Path -LiteralPath $path) {
    $item = Get-Item -LiteralPath $path -Force
    if (($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
      throw ('Refusing to clean a symbolic link or junction: ' + $path)
    }
    Remove-Item -LiteralPath $path -Recurse -Force
  }
}
New-Item -ItemType Directory -Force -Path $env:H05_R3_WORK_DIR, $env:H05_R3_AUDIO_DIR, $env:H05_R3_RESULTS_DIR, $env:H05_R3_RUNTIME_DIR | Out-Null
Push-Location $repoRoot
try {
  node scripts/h05-r3/download-assets.mjs
  if ($LASTEXITCODE -ne 0) { throw 'model asset download or SHA-256 verification failed' }

  $runtimePackage = [ordered]@{
    name = 'xiaoman-h05-r3-runtime'
    private = $true
    dependencies = [ordered]@{ 'sherpa-onnx-node' = '1.13.8' }
  }
  $runtimePackage | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $env:H05_R3_RUNTIME_DIR 'package.json') -Encoding ASCII
  Push-Location $env:H05_R3_RUNTIME_DIR
  try {
    npm install --no-audit --no-fund --package-lock=true
    if ($LASTEXITCODE -ne 0) { throw 'isolated sherpa-onnx-node@1.13.8 install failed' }
  }
  finally {
    Pop-Location
  }
  $runtimeLockPath = Join-Path $env:H05_R3_RUNTIME_DIR 'package-lock.json'
  if (-not (Test-Path -LiteralPath $runtimeLockPath)) {
    throw 'isolated runtime root package-lock.json was not generated; refusing to run without root lock integrity verification'
  }

  node scripts/h05-r3/generate-audio.mjs
  if ($LASTEXITCODE -ne 0) { throw 'original audio generation failed' }

  & (Join-Path $PSScriptRoot 'generate-speech.ps1') -OutputDir $env:H05_R3_AUDIO_DIR
  if ($LASTEXITCODE -ne 0) { throw 'Windows SAPI speech generation failed' }

  node scripts/h05-r3/prepare-mixes.mjs
  if ($LASTEXITCODE -ne 0) { throw 'dataset preparation failed' }

  node scripts/h05-r3/run-benchmark.mjs
  if ($LASTEXITCODE -ne 0) { throw 'acoustic classification benchmark failed' }

  Write-Output ''
  Write-Output ('R3 results: ' + $env:H05_R3_RESULTS_DIR)
  Get-ChildItem -LiteralPath $env:H05_R3_RESULTS_DIR | Select-Object Name, Length
}
finally {
  Pop-Location
}
