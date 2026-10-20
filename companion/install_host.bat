@echo off
setlocal
cd /d "%~dp0"
echo Running SoundTube Native Companion installer...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install_host.ps1"
if %ERRORLEVEL% NEQ 0 (
    echo.
    echo Installation failed with code %ERRORLEVEL%.
    pause
    exit /b %ERRORLEVEL%
)
echo.
pause
