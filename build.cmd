@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js not found. Install Node.js LTS from https://nodejs.org and run this file again.
  echo.
  pause
  exit /b 1
)
echo === Installing dependencies (first run takes a few minutes) ===
call npm install
if errorlevel 1 goto :err
echo === Building installer ===
call npm run dist
if errorlevel 1 goto :err
echo.
echo  Done! Installer: release\Markpad-Setup-1.0.0.exe
start "" "%~dp0release"
pause
exit /b 0
:err
echo.
echo  Build failed. See the messages above (and README.md, section "Problems").
pause
exit /b 1
