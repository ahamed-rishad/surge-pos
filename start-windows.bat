@echo off
title Shop POS
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found on this PC.
  echo Install Node.js 22 or newer once, then run this file again.
  echo.
  pause
  exit /b 1
)

start "" http://localhost:3001
node server.js
echo.
echo The server stopped. Press any key to close this window.
pause
