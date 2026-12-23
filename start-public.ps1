param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$nodeExe = Get-Command node -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source
if (-not $nodeExe) { $nodeExe = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
if (-not (Test-Path -LiteralPath $nodeExe)) { throw 'Run install.cmd first.' }
$port = 4320
if ($env:PORT) { $port = [int]$env:PORT }
elseif (Test-Path -LiteralPath '.env.local') {
    $line = Get-Content -LiteralPath '.env.local' | Where-Object { $_ -match '^PORT=\d+$' } | Select-Object -Last 1
    if ($line) { $port = [int]($line.Split('=')[1]) }
}
if ($port -lt 1024 -or $port -gt 65535) { throw 'PORT must be 1024-65535.' }
$url = "http://127.0.0.1:$port"
$hash = [Security.Cryptography.SHA256]::Create()
try { $instanceId = ([BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($PSScriptRoot.Replace('\','/').ToLowerInvariant())))).Replace('-','').ToLowerInvariant() } finally { $hash.Dispose() }
try { $health = Invoke-RestMethod "$url/api/health" -TimeoutSec 2 } catch { $health = $null }
if ($health) {
    if ($health.app -ne 'otaku-life-desk' -or $health.edition -ne 'desktop' -or $health.instanceId -ne $instanceId) { throw 'Another app is using this port. Change PORT in .env.local.' }
} else {
    New-Item -ItemType Directory -Path 'data\logs' -Force | Out-Null
    Start-Process -FilePath $nodeExe -ArgumentList '--disable-warning=ExperimentalWarning','server/public-main.mjs','--desktop' -WorkingDirectory $PSScriptRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $PSScriptRoot 'data\logs\server.log') -RedirectStandardError (Join-Path $PSScriptRoot 'data\logs\server-error.log') | Out-Null
    $ready = $false
    for ($attempt=0; $attempt -lt 60; $attempt++) {
        Start-Sleep -Milliseconds 300
        try { $health = Invoke-RestMethod "$url/api/health" -TimeoutSec 2; if ($health.app -eq 'otaku-life-desk' -and $health.edition -eq 'desktop' -and $health.instanceId -eq $instanceId) { $ready=$true; break } } catch {}
    }
    if (-not $ready) { throw 'Server did not start. See data/logs/server-error.log.' }
}
Write-Host "Ready: $url"
if (-not $NoBrowser) { Start-Process $url }
