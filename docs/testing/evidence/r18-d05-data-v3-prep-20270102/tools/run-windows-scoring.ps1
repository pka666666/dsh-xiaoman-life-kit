# R18-D05-DATA-V3-PREP / run-windows-scoring.ps1
# Real local Windows acoustic scoring with the PINNED approved runner/runtime.
# No new runtime or model is installed. Audio never leaves this machine.
#
# Required local paths (not committed with machine-specific values):
#   -V3Local    output of v3-prepare.mjs (contains run-manifest.json + audio/)
#   -RunnerDir  checkout containing scripts/h05-r5/run-compare.mjs (fixed evaluator commit)
#   -ModelDir   directory containing ced-{tiny,mini,small}-int8 and zipformer-small-int8
#   -RuntimeDir directory containing node_modules/sherpa-onnx-node@1.13.8
#
# Example:
#   .\run-windows-scoring.ps1 -V3Local <local-v3-dir> -RunnerDir <pinned-runner> `
#     -ModelDir <pinned-models> -RuntimeDir <pinned-runtime>
param(
  [Parameter(Mandatory = $true)][string]$V3Local,
  [Parameter(Mandatory = $true)][string]$RunnerDir,
  [Parameter(Mandatory = $true)][string]$ModelDir,
  [Parameter(Mandatory = $true)][string]$RuntimeDir,
  [string]$Candidates = 'ced-tiny-int8,ced-mini-int8,ced-small-int8,zipformer-small-int8',
  [int]$WindowSeconds = 10,
  [int]$WorkerTtlSeconds = 900
)

$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $V3Local
$env:H05_R3_RUNTIME_DIR = $RuntimeDir
$runner = Join-Path $RunnerDir 'scripts\h05-r5\run-compare.mjs'
$manifest = Join-Path $V3Local 'run-manifest.json'

if (-not (Test-Path -LiteralPath $runner)) { throw "runner not found: $runner" }
if (-not (Test-Path -LiteralPath $manifest)) { throw "manifest not found: $manifest" }

foreach ($c in $Candidates.Split(',').ForEach({ $_.Trim() }) | Where-Object { $_ }) {
  $out = Join-Path $V3Local (Join-Path 'scores' $c)
  New-Item -ItemType Directory -Force -Path $out | Out-Null
  Write-Host "=== scoring $c (w$WindowSeconds, t1) ==="
  node $runner `
    --manifest $manifest `
    --model-dir $ModelDir `
    --runtime-dir $RuntimeDir `
    --out $out `
    --candidates $c `
    --threads 1 `
    --window-seconds $WindowSeconds `
    --max-calls-per-worker 10000 `
    --worker-ttl-seconds $WorkerTtlSeconds
  if ($LASTEXITCODE -ne 0) { throw "pinned runner failed for $c (exit $LASTEXITCODE)" }
}
Write-Host '=== all candidates complete ==='
