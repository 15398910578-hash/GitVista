@echo off
rem Double-click this file to start GitVista.
rem Keep the lines below ASCII-only: cmd.exe may misread non-ASCII text in batch files.
cd /d "%~dp0"
if not exist "node_modules\electron\dist\electron.exe" call npm ci
if not exist "dist-electron\main.cjs" call npm run build
if errorlevel 1 goto failed
start "" "node_modules\electron\dist\electron.exe" .
exit /b 0

:failed
echo.
echo GitVista could not start. Open a terminal in this folder and run:
echo     npm ci
echo     npm run build
echo Then double-click this file again.
pause
exit /b 1
