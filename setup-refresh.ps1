param([string]$PythonPath = '')
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$collectorPython = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
if (-not (Test-Path -LiteralPath $collectorPython)) {
    if ($PythonPath -and (Test-Path -LiteralPath $PythonPath)) { & $PythonPath -m venv .venv }
    elseif (Get-Command py -ErrorAction SilentlyContinue) { & py -3 -m venv .venv }
    elseif (Get-Command python -ErrorAction SilentlyContinue) { & python -m venv .venv }
    else { throw 'Python 3을 설치한 뒤 수집 환경 설치를 다시 실행해 주세요.' }
    if ($LASTEXITCODE -ne 0) { throw 'Python 가상환경을 만들지 못했습니다.' }
}
& $collectorPython -m pip install -r requirements-refresh.txt yt-dlp imageio-ffmpeg
if ($LASTEXITCODE -ne 0) { throw '수집 패키지 설치에 실패했습니다. 네트워크와 설치 로그를 확인해 주세요.' }
$bundledFfmpeg = & $collectorPython -c "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())"
if ($LASTEXITCODE -ne 0 -or !(Test-Path -LiteralPath $bundledFfmpeg -PathType Leaf)) { throw 'FFmpeg 준비에 실패했습니다.' }
$ffmpegDest = Join-Path $PSScriptRoot '.venv\Scripts\ffmpeg.exe'
if ($bundledFfmpeg -ne $ffmpegDest) { Copy-Item -LiteralPath $bundledFfmpeg -Destination $ffmpegDest -Force }
$env:PLAYWRIGHT_BROWSERS_PATH = Join-Path $PSScriptRoot 'data\python-browsers'
& $collectorPython -m playwright install chromium --only-shell
if ($LASTEXITCODE -ne 0) { throw '수집용 Chromium 설치에 실패했습니다.' }
Write-Output '수집 환경 설치 완료. 앱의 환경 확인을 다시 눌러 주세요.'
