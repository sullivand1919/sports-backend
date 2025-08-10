@echo off
cd /d "%~dp0"

echo.
echo Starting backend server...
echo.

start "Backend Server" cmd /k "npm start"

timeout /t 5 /nobreak >nul

set PORT=8080
for /f "tokens=1,2 delims==" %%A in (.env) do (
    if /i "%%A"=="PORT" set PORT=%%B
)

echo Opening Chrome to test /health endpoint...
start chrome http://localhost:%PORT%/health

echo.
echo If the page shows {"ok":true,...} then the backend is running!
echo.
pause
