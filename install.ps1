param([switch]$SkipCollectors, [switch]$NoLaunch, [string]$PythonPath = '')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
function Update-InstallPath {
    $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User') + ';' + $env:Path
}
function Install-PackageId([string]$PackageId) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) { throw 'WinGet is unavailable. Install Node.js 22.13+ and Python 3.13, then run install.cmd again. See README.md.' }
    & winget install --id $PackageId --exact --source winget --silent --accept-package-agreements --accept-source-agreements --disable-interactivity
    if ($LASTEXITCODE -ne 0) { throw "Installation failed: $PackageId. Install it manually and retry." }
    Update-InstallPath
}
function Find-Node {
    $candidates = @((Get-Command node -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source), (Join-Path $env:ProgramFiles 'nodejs\node.exe'))
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path -LiteralPath $candidate)) {
            $version = & $candidate -p 'process.versions.node' 2>$null
            $baseVersion = ($version -split '-')[0]
            if ($LASTEXITCODE -eq 0 -and $baseVersion -match '^\d+\.\d+\.\d+$' -and [version]$baseVersion -ge [version]'22.13.0') { return $candidate }
        }
    }
    return $null
}
function Find-Python {
    if ($PythonPath -and (Test-Path -LiteralPath $PythonPath)) { return $PythonPath }
    $localPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
    if (Test-Path -LiteralPath $localPython) { return $localPython }
    if (Get-Command py -ErrorAction SilentlyContinue) {
        $found = & py -3 -c 'import sys; print(sys.executable)' 2>$null
        if ($LASTEXITCODE -eq 0 -and $found -and (Test-Path -LiteralPath $found)) { return $found }
    }
    $candidates = @((Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313\python.exe'), (Get-Command python -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Source))
    foreach ($candidate in $candidates) {
        if ($candidate -and $candidate -notmatch 'WindowsApps' -and (Test-Path -LiteralPath $candidate)) { return $candidate }
    }
    return $null
}
Write-Host '[1/4] Checking Node.js...'
$nodeExe = Find-Node
if (-not $nodeExe) { Install-PackageId 'OpenJS.NodeJS.LTS'; $nodeExe = Find-Node }
if (-not $nodeExe) { throw 'Node.js is not ready. Open a new terminal and retry install.cmd.' }
Write-Host '[2/4] Preparing collector environment...'
if (-not $SkipCollectors) {
    try {
    $pythonExe = Find-Python
    if (-not $pythonExe) { Install-PackageId 'Python.Python.3.13'; $pythonExe = Find-Python }
    if (-not $pythonExe) { throw 'Python is not ready. Open a new terminal and retry install.cmd.' }
    & $pythonExe -c 'import sys; assert sys.version_info >= (3,10), "Python 3.10+ required"'
    if ($LASTEXITCODE -ne 0) { throw 'Python 3.10+ is required. Install Python 3.13 and retry.' }
    & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'setup-refresh.ps1') -PythonPath $pythonExe
    if ($LASTEXITCODE -ne 0) { throw 'Collector setup failed. See the message above and retry.' }
    } catch {
        Write-Warning $_.Exception.Message
        Write-Warning 'Basic calendar remains available. Retry collection setup in Settings or run install.cmd again.'
        $SkipCollectors = $true
    }
}
Write-Host '[3/4] Preparing private administrator settings...'
$settingsFile = Join-Path $PSScriptRoot '.env.local'
if (-not (Test-Path -LiteralPath $settingsFile)) {
    $bytes = New-Object byte[] 32
    $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
    $adminKey = ([BitConverter]::ToString($bytes)).Replace('-','').ToLowerInvariant()
    $settings = "HOST=127.0.0.1`nPORT=4320`nOTAKU_ADMIN_TOKEN=$adminKey`nMAL_CLIENT_ID=`n"
    [IO.File]::WriteAllText($settingsFile,$settings,(New-Object Text.UTF8Encoding($false)))
}
Write-Host '[4/4] Restoring baseline data and checking the app...'
& $nodeExe --disable-warning=ExperimentalWarning scripts/prepare.mjs --desktop
if ($LASTEXITCODE -ne 0) { throw 'Baseline data verification failed.' }
if (-not $SkipCollectors) {
    $env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PSScriptRoot 'data\python-browsers'
    & (Join-Path $PSScriptRoot '.venv\Scripts\python.exe') -c "import requests,bs4,holidays,dateutil; from playwright.sync_api import sync_playwright; p=sync_playwright().start(); b=p.chromium.launch(headless=True); b.close(); p.stop()"
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Collector validation failed. Retry in Settings. Basic calendar is available.' }
}
Write-Host 'Ready. Open Settings to configure refresh. No admin key needed on this PC.'

if (-not $NoLaunch) { & (Join-Path $PSScriptRoot 'start-public.ps1') }
