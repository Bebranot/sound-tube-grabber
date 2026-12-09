# Install and register SoundTube Companion Host for Mozilla Firefox
$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host " SoundTube Grabber - Firefox Native Messaging Installer" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$BatPath = Join-Path $ScriptDir "companion.bat"
$JsonPath = Join-Path $ScriptDir "sound_tube_companion.json"

# Check Python
Write-Host "[1/4] Checking Python..." -NoNewline
try {
    $pythonVersion = & python --version 2>&1
    Write-Host " Found: $pythonVersion" -ForegroundColor Green
} catch {
    Write-Host " Python not found in PATH! Please install Python 3.8+." -ForegroundColor Red
    exit 1
}

# Check or install yt-dlp & mutagen
Write-Host "[2/4] Checking Python packages (yt-dlp, mutagen)..." -NoNewline
try {
    & python -c "import yt_dlp, mutagen" 2>&1 | Out-Null
    Write-Host " Installed." -ForegroundColor Green
} catch {
    Write-Host " Missing dependencies. Installing via pip..." -ForegroundColor Yellow
    & python -m pip install -U -r "$ScriptDir\requirements.txt"
    if ($LASTEXITCODE -ne 0) {
        Write-Host "Failed to install Python dependencies." -ForegroundColor Red
        exit 1
    }
}

# Check ffmpeg
Write-Host "[3/4] Checking FFmpeg..." -NoNewline
try {
    & ffmpeg -version 2>&1 | Out-Null
    Write-Host " Installed." -ForegroundColor Green
} catch {
    Write-Host " FFmpeg not found in PATH! (Highly recommended for audio/video muxing)." -ForegroundColor Yellow
}

# Generate Native Messaging JSON manifest
Write-Host "[4/4] Registering Firefox Native Messaging Host..."
$escapedBatPath = $BatPath.Replace('\', '\\')

$manifestContent = @"
{
  "name": "sound_tube_companion",
  "description": "SoundTube Grabber Companion Host (yt-dlp + ffmpeg)",
  "path": "$escapedBatPath",
  "type": "stdio",
  "allowed_extensions": [
    "soundtube@grabber.local",
    "soundtube-grabber-7k4m9@personal.local"
  ]
}
"@

[System.IO.File]::WriteAllText($JsonPath, $manifestContent, [System.Text.Encoding]::UTF8)

# Register in Windows Registry for Firefox
$regPath = "HKCU:\Software\Mozilla\NativeMessagingHosts\sound_tube_companion"
if (-not (Test-Path $regPath)) {
    New-Item -Path $regPath -Force | Out-Null
}
Set-ItemProperty -Path $regPath -Name "(Default)" -Value $JsonPath

Write-Host "`nSUCCESS: Companion host registered successfully!" -ForegroundColor Green
Write-Host "Manifest: $JsonPath" -ForegroundColor Gray
Write-Host "Registry: $regPath" -ForegroundColor Gray
Write-Host "Extension Gecko ID: soundtube@grabber.local`n" -ForegroundColor Gray
