@echo off
REM ---------------------------------------------------------------------------
REM  Linkin AI ERP - start both halves for a demonstration.
REM
REM  Opens two windows so each keeps running and its log stays visible. Closing a
REM  window stops that half; closing this one does not.
REM ---------------------------------------------------------------------------

echo.
echo   Linkin AI ERP
echo   -------------
echo.

REM The API. Port 8001 because 8000 is taken by another Laravel application on
REM this machine.
echo   Starting the API on http://127.0.0.1:8001 ...
start "Linkin AI - API" cmd /k "cd /d %~dp0backend && php artisan serve --host=127.0.0.1 --port=8001"

REM Give the API a moment before the interface starts asking it for things.
timeout /t 3 /nobreak >nul

echo   Starting the interface on http://localhost:5173 ...
start "Linkin AI - Interface" cmd /k "cd /d %~dp0frontend && npm run dev"

timeout /t 6 /nobreak >nul

echo.
echo   Open:  http://localhost:5173
echo.
echo   Sign in with any of the ten demo accounts on the login screen.
echo   Password for all of them:  Passw0rd!
echo.
echo   For the merchandise and sample walkthrough, use:
echo      merch@linkin.ai
echo.

start http://localhost:5173

pause
