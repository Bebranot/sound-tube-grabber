@echo off
setlocal
set "SCRIPT_DIR=%~dp0"

REM Try python from PATH
where python >nul 2>&1
if %ERRORLEVEL% EQU 0 (
    python "%SCRIPT_DIR%companion.py"
    exit /b %ERRORLEVEL%
)

REM Fallback standard Python 3.14 / 3.x user locations
if exist "%LOCALAPPDATA%\Programs\Python\Python314\python.exe" (
    "%LOCALAPPDATA%\Programs\Python\Python314\python.exe" "%SCRIPT_DIR%companion.py"
    exit /b %ERRORLEVEL%
)

if exist "%LOCALAPPDATA%\Programs\Python\Python313\python.exe" (
    "%LOCALAPPDATA%\Programs\Python\Python313\python.exe" "%SCRIPT_DIR%companion.py"
    exit /b %ERRORLEVEL%
)

if exist "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" (
    "%LOCALAPPDATA%\Programs\Python\Python312\python.exe" "%SCRIPT_DIR%companion.py"
    exit /b %ERRORLEVEL%
)

echo Python not found! Please ensure Python 3 is installed and in your PATH. >&2
exit /b 1
