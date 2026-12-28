@echo off
setlocal
cd /d "%~dp0"
if not exist "node_modules\typescript\bin\tsc" (
  echo Install Node.js 24 and run npm ci in this folder first.
  pause
  exit /b 1
)
call npm.cmd run studio
if errorlevel 1 pause
