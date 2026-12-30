param(
  [string]$WorkDir = (Join-Path $env:TEMP 'xiaoman-h05-r3'),
  [long]$Iterations = 2000,
  [double]$MaxHours = 2,
  [long]$IntervalMs = 0,
  [int]$Threads = 1,
  [int]$MaxRssMb = 4096,
  [string]$Output = ''
)

$ErrorActionPreference = 'Stop'
if ($PSVersionTable.PSEdition -ne 'Desktop') {
  throw 'Run this script from Windows PowerShell 5.1 (powershell.exe), not PowerShell Core.'
}

$WorkDir = [System.IO.Path]::GetFullPath($WorkDir)
$workRoot = [System.IO.Path]::GetPathRoot($WorkDir)
if ($WorkDir.TrimEnd('\', '/') -eq $workRoot.TrimEnd('\', '/') -or (Split-Path -Leaf $WorkDir) -ne 'xiaoman-h05-r3') {
  throw 'WorkDir must be a dedicated directory whose final folder name is exactly xiaoman-h05-r3.'
}
if (-not (Test-Path -LiteralPath $WorkDir)) {
  throw 'Prepared WorkDir was not found. Run scripts/h05-r3/run-local.ps1 once first.'
}
$workItem = Get-Item -LiteralPath $WorkDir -Force
if (($workItem.Attributes -band [System.IO.FileAttributes]::ReparsePoint) -ne 0) {
  throw 'WorkDir must not be a symbolic link or junction.'
}

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$env:H05_R3_WORK_DIR = $WorkDir
$env:H05_R3_AUDIO_DIR = Join-Path $WorkDir 'audio'
$env:H05_R3_RESULTS_DIR = Join-Path $WorkDir 'results'
$env:H05_R3_RUNTIME_DIR = Join-Path $WorkDir 'runtime'

foreach ($required in @(
  (Join-Path $WorkDir 'model\model.int8.onnx'),
  (Join-Path $WorkDir 'model\class_labels_indices.csv'),
  (Join-Path $WorkDir 'audio\dataset.json'),
  (Join-Path $WorkDir 'runtime\package-lock.json'),
  (Join-Path $WorkDir 'results\assets-manifest.json')
)) {
  if (-not (Test-Path -LiteralPath $required)) {
    throw ('Prepared WorkDir is incomplete (missing ' + (Split-Path -Leaf $required) + '). Run scripts/h05-r3/run-local.ps1 once first.')
  }
}

$nodeMajor = [int](node -p "Number(process.versions.node.split('.')[0])")
if ($LASTEXITCODE -ne 0 -or $nodeMajor -lt 24) {
  throw 'Node.js 24 or later is required.'
}

$invariant = [System.Globalization.CultureInfo]::InvariantCulture
$nodeArgs = @(
  'scripts/h05-r3/run-stability.mjs',
  '--iterations', $Iterations.ToString($invariant),
  '--max-hours', $MaxHours.ToString($invariant),
  '--interval-ms', $IntervalMs.ToString($invariant),
  '--threads', $Threads.ToString($invariant),
  '--max-rss-mb', $MaxRssMb.ToString($invariant)
)
if ($Output) {
  $nodeArgs += @('--output', $Output)
}

Push-Location $repoRoot
try {
  & node @nodeArgs
  $code = $LASTEXITCODE
}
finally {
  Pop-Location
}
if ($code -ne 0) { exit $code }
