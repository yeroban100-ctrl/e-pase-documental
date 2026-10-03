param(
  [int]$Port = 3000
)

$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$nextCli = Join-Path $projectRoot 'node_modules\next\dist\bin\next'
$runtimeDirectory = Join-Path $projectRoot '.local'
$stdoutLog = Join-Path $runtimeDirectory 'dev-server.log'
$stderrLog = Join-Path $runtimeDirectory 'dev-server.error.log'

$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
if ($nodeCommand) {
  $nodeExecutable = $nodeCommand.Source
} else {
  $nodeExecutable = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
}

if (-not (Test-Path -LiteralPath $nodeExecutable)) {
  throw 'No se encontró Node.js 20.9 o superior.'
}

New-Item -ItemType Directory -Path $runtimeDirectory -Force | Out-Null
$env:NEXT_TELEMETRY_DISABLED = '1'
Set-Location -LiteralPath $projectRoot

& $nodeExecutable $nextCli dev --hostname 127.0.0.1 --port $Port 1>> $stdoutLog 2>> $stderrLog
exit $LASTEXITCODE

