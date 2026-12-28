@echo off
title Petrel sensor simulator
cd /d "%~dp0server"
echo Sending simulated sensor readings to Petrel every 5 seconds.
echo Open Monitoring in the site to watch it. Press Ctrl+C to stop.
echo.
call npm run simulate -- --interval=5
pause
