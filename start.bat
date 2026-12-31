@echo off
cd /d "%~dp0backend"
where node >nul 2>nul || (echo Install Node.js 22.13 or newer from https://nodejs.org and try again. & pause & exit /b 1)
if not exist node_modules\pg call npm ci || (pause & exit /b 1)
start "" http://localhost:3000
call npm start
pause
