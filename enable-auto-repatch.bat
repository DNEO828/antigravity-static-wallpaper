@echo off
setlocal
cd /d "%~dp0"

where node >nul 2>&1
if %errorlevel% equ 0 (
    node "%~dp0src\cli.js" auto-repatch install %*
    goto :done
)

set "AGY_EXE=%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe"
if exist "%AGY_EXE%" (
    set "ELECTRON_RUN_AS_NODE=1"
    "%AGY_EXE%" "%~dp0src\cli.js" auto-repatch install %*
    goto :done
)

echo [error] Node.js not found and Antigravity.exe not found at "%AGY_EXE%".
exit /b 1

:done
if %errorlevel% neq 0 exit /b %errorlevel%
echo.
pause
