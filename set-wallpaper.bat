@echo off
setlocal
cd /d "%~dp0"

if "%~1"=="" (
    echo Drag and drop an image or video file onto this script, or run:
    echo   set-wallpaper.bat "C:\path\to\wallpaper.jpg"
    echo Or pass a preset name: ba-shiroko-dusk, ba-hina-piano, amoled-black, clean-light
    echo.
    set /p "TARGET=Image/video path or preset name: "
) else (
    set "TARGET=%~1"
)

where node >nul 2>&1
if %errorlevel% equ 0 (
    node "%~dp0src\cli.js" set "%TARGET%"
    goto :done
)

set "AGY_EXE=%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe"
if exist "%AGY_EXE%" (
    set "ELECTRON_RUN_AS_NODE=1"
    "%AGY_EXE%" "%~dp0src\cli.js" set "%TARGET%"
    goto :done
)

echo [error] Node.js not found and Antigravity.exe not found at "%AGY_EXE%".
exit /b 1

:done
if %errorlevel% neq 0 exit /b %errorlevel%
echo.
pause
