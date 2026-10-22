param([int]$Port = 5184, [switch]$NoOpen, [switch]$LocalOnly)
$ErrorActionPreference = 'Stop'
try {
    $app = Join-Path $PSScriptRoot 'experiments/store-decoration/planning'
    $runtime = Get-Command node.exe -ErrorAction SilentlyContinue
    $nodePath = if ($runtime) { $runtime.Source } else { Join-Path $env:LOCALAPPDATA 'hermes/node/node.exe' }
    if (!(Test-Path -LiteralPath $nodePath)) { throw 'Please install Node.js 22 LTS or newer, then double-click this file again: https://nodejs.org/' }
    $launcherArgs = @((Join-Path $app 'launch.cjs'), '--port', $Port)
    if ($NoOpen) { $launcherArgs += '--no-open' }
    if ($LocalOnly) { $launcherArgs += '--local-only' }
    & $nodePath @launcherArgs
    $result = $LASTEXITCODE
    if ($result -eq 0 -and !$NoOpen) { [void](Read-Host 'Press Enter to close this window. The service will keep running') }
    exit $result
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
