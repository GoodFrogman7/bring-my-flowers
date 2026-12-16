@echo off
setlocal
title Daylist - local assistant
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  start "" "%~dp0Daylist.html"
  exit /b 0
)
node.exe "%~dp0daylist.cjs" --open
if errorlevel 1 (
  echo Local model mode unavailable. Opening offline tools.
  start "" "%~dp0Daylist.html"
)
