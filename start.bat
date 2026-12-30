@echo off
rem ============================================================
rem  PCB Order System - quick start
rem
rem  Double-click this file to start the backend (it also serves
rem  the frontend) and open the browser.
rem  The server runs in its own command window; closing that
rem  window stops the service.
rem
rem  Keep this file ASCII-only with CRLF line endings. A batch
rem  file that contains non-ASCII text runs garbage commands if
rem  its line endings are ever changed to LF.
rem ============================================================
setlocal
cd /d "%~dp0"
title PCB Order System

rem ---- Port: read PORT from backend\.env, otherwise 8000 ----
set "PORT=8000"
for /f "usebackq tokens=1,* delims== " %%a in (`findstr /b /c:"PORT=" backend\.env 2^>nul`) do set "PORT=%%b"

rem ---- Already running: just open the browser ----
curl -s -f -m 3 "http://127.0.0.1:%PORT%/api/health" >nul 2>&1
if not errorlevel 1 (
    echo Already running. Opening the browser...
    start "" "http://localhost:%PORT%"
    exit /b 0
)

rem ---- Node.js is required ----
where npm >nul 2>&1
if errorlevel 1 (
    echo [ERROR] npm was not found. Please install Node.js 22 or newer.
    pause
    exit /b 1
)

rem ---- Rebuild the frontend if its sources are newer than the build ----
powershell -NoProfile -Command "$d = Get-Item 'frontend\dist\index.html' -ErrorAction SilentlyContinue; if (-not $d) { exit 1 }; $n = Get-ChildItem 'frontend\src', 'frontend\public', 'frontend\index.html', 'frontend\vite.config.ts', 'frontend\package.json', 'frontend\tsconfig.json' -File -Recurse -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -gt $d.LastWriteTime }; if ($n) { exit 1 }; exit 0"
if errorlevel 1 (
    echo Frontend sources changed. Rebuilding...
    call npm run build --prefix frontend
    if errorlevel 1 echo [WARNING] Frontend build failed. Starting with the previous build.
)

rem ---- Start the backend ----
echo Starting the backend, please wait...
start "PCB Order System - server" cmd /k "npm run dev --prefix backend"

rem ---- Wait until the service answers, then open the browser ----
set /a n=0
:wait
ping -n 2 127.0.0.1 >nul
curl -s -f -m 2 "http://127.0.0.1:%PORT%/api/health" >nul 2>&1
if not errorlevel 1 goto ready
set /a n+=1
if %n% lss 30 goto wait
echo [ERROR] The service did not start within 30 seconds. Check the server window for errors.
pause
exit /b 1

:ready
echo Ready. Opening the browser...
start "" "http://localhost:%PORT%"
exit /b 0
