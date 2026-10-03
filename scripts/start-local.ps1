param(
  [int]$Port = 3000,
  [switch]$Foreground
)

$ErrorActionPreference = 'Stop'

$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$nextCli = Join-Path $projectRoot 'node_modules\next\dist\bin\next'
$runtimeDirectory = Join-Path $projectRoot '.local'
$stdoutLog = Join-Path $runtimeDirectory 'dev-server.log'
$stderrLog = Join-Path $runtimeDirectory 'dev-server.error.log'
$pidFile = Join-Path $runtimeDirectory 'dev-server.pid'
$runnerScript = Join-Path $PSScriptRoot 'run-local-server.ps1'

function Resolve-NodeExecutable {
  $nodeCommand = Get-Command node -ErrorAction SilentlyContinue
  if ($nodeCommand) {
    return $nodeCommand.Source
  }

  $bundledNode = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe'
  if (Test-Path -LiteralPath $bundledNode) {
    return $bundledNode
  }

  throw 'No se encontró Node.js. Instala Node.js 20.9 o superior y vuelve a ejecutar start-local.cmd.'
}

function Test-LocalPort {
  $client = [System.Net.Sockets.TcpClient]::new()
  try {
    $connection = $client.BeginConnect('127.0.0.1', $Port, $null, $null)
    if (-not $connection.AsyncWaitHandle.WaitOne(750)) {
      return $false
    }

    $client.EndConnect($connection)
    return $client.Connected
  } catch {
    return $false
  } finally {
    $client.Dispose()
  }
}

if (-not (Test-Path -LiteralPath $nextCli)) {
  throw 'Faltan las dependencias. Ejecuta pnpm install antes de iniciar el proyecto.'
}

$existingListener = Test-LocalPort
if ($existingListener) {
  Write-Host "Ya hay un servidor escuchando en el puerto $Port."
  Write-Host "Abre http://localhost:$Port"
  exit 0
}

$nodeExecutable = Resolve-NodeExecutable
New-Item -ItemType Directory -Path $runtimeDirectory -Force | Out-Null
$env:NEXT_TELEMETRY_DISABLED = '1'

if ($Foreground) {
  & $nodeExecutable $nextCli dev --hostname 127.0.0.1 --port $Port
  exit $LASTEXITCODE
}

Remove-Item -LiteralPath $stdoutLog -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $stderrLog -Force -ErrorAction SilentlyContinue

$powerShellExecutable = Join-Path $PSHOME 'powershell.exe'
$runnerArguments = @(
  '-NoProfile',
  '-WindowStyle',
  'Hidden',
  '-ExecutionPolicy',
  'Bypass',
  '-File',
  "`"$runnerScript`"",
  '-Port',
  "$Port"
)

$serverProcess = Start-Process `
  -FilePath $powerShellExecutable `
  -ArgumentList $runnerArguments `
  -WorkingDirectory $projectRoot `
  -WindowStyle Hidden `
  -PassThru

Set-Content -LiteralPath $pidFile -Value $serverProcess.Id -Encoding ascii

$deadline = (Get-Date).AddSeconds(45)
do {
  Start-Sleep -Milliseconds 500
  if (-not (Get-Process -Id $serverProcess.Id -ErrorAction SilentlyContinue)) {
    $errorDetails = if (Test-Path -LiteralPath $stderrLog) {
      Get-Content -LiteralPath $stderrLog -Raw
    } else {
      'El proceso terminó sin escribir un error.'
    }

    throw "Next.js terminó antes de abrir el puerto $Port.`n$errorDetails"
  }

  $listener = Test-LocalPort
} while (-not $listener -and (Get-Date) -lt $deadline)

if (-not $listener) {
  throw "Next.js sigue ejecutándose, pero no abrió el puerto $Port en 45 segundos. Revisa $stderrLog y $stdoutLog."
}

Write-Host "Pase · AI está ejecutándose (PID $($serverProcess.Id))."
Write-Host "Abre http://localhost:$Port"
Write-Host "Logs: $stdoutLog"
