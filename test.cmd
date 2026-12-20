@echo off
rem Run every test in a separate, throwaway copy of the app. Your own data is not touched.
setlocal
cd /d "%~dp0"
set APP_PORT=0
set DC=docker compose -p staffdesk-test --env-file .env.example --profile tests
%DC% build setup && %DC% run --rm tests %*
set CODE=%ERRORLEVEL%
if not "%CODE%"=="0" %DC% logs --tail 40 app mcp setup
%DC% down --volumes --remove-orphans >nul 2>&1
exit /b %CODE%
