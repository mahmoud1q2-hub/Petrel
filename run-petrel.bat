@echo off
setlocal
cd /d "%~dp0"
title Petrel launcher

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Install the LTS version from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

if exist "server\.env" goto deps

echo.
echo First run: enter your MySQL details.
echo Note: a password containing a double quote must be edited in server\.env by hand afterwards.
set DBHOST=
set DBUSER=
set DBPASS=
set /p DBHOST=MySQL host [localhost]: 
if "%DBHOST%"=="" set DBHOST=localhost
set /p DBUSER=MySQL user [root]: 
if "%DBUSER%"=="" set DBUSER=root
set /p DBPASS=MySQL password ^(leave empty if none^): 
(
echo PORT=4000
echo CLIENT_ORIGIN=http://localhost:5173
echo DB_HOST=%DBHOST%
echo DB_PORT=3306
echo DB_USER=%DBUSER%
echo DB_PASSWORD="%DBPASS%"
echo DB_NAME=smart_cmms
echo JWT_SECRET=petrel-%RANDOM%%RANDOM%%RANDOM%%RANDOM%%RANDOM%
) > "server\.env"

:deps
if exist "server\node_modules" goto clientdeps
echo.
echo Installing server packages...
call npm install --prefix server --no-audit --no-fund
if errorlevel 1 goto fail

:clientdeps
if exist "client\node_modules" goto database
echo.
echo Installing client packages...
call npm install --prefix client --no-audit --no-fund
if errorlevel 1 goto fail

:database
if exist "server\.db_ready" goto migrate
echo.
echo Creating the smart_cmms database...
call npm run db:init --prefix server
if errorlevel 1 (
  echo.
  echo Could not create the database. Check that MySQL is running and that server\.env has the right user and password, then run this file again.
  pause
  exit /b 1
)
call npm run db:migrate --prefix server
if errorlevel 1 goto migfail
echo ready> "server\.plants_ready"
call npm run db:seed --prefix server
echo ready> "server\.db_ready"
goto migrateai

:migrate
if exist "server\.plants_ready" goto migrateai
echo.
echo Updating the database so each factory has its own data...
call npm run db:migrate --prefix server
if errorlevel 1 goto migfail
echo ready> "server\.plants_ready"

:migrateai
if exist "server\.ai_ready" goto migratelive
echo.
echo Updating the database for AI predictions...
call npm run db:migrate-ai --prefix server
if errorlevel 1 goto migfail
echo ready> "server\.ai_ready"

:migratelive
if exist "server\.live_ready" goto demo
echo.
echo Updating the database for live monitoring...
call npm run db:migrate-live --prefix server
if errorlevel 1 goto migfail
echo ready> "server\.live_ready"

:demo
if exist "server\.demo_ready" goto ai
echo.
echo Adding realistic live demo data...
call npm run db:demo --prefix server
if not errorlevel 1 echo ready> "server\.demo_ready"

:ai
set AI_OK=0
if exist "ml-service\.venv\.deps_ready" goto aiready
set PY=
py -3.13 --version >nul 2>nul && set PY=py -3.13
if not defined PY py -3.12 --version >nul 2>nul && set PY=py -3.12
if not defined PY python --version >nul 2>nul && set PY=python
if not defined PY goto noai
echo.
echo Setting up the AI service ^(first time only, this can take a few minutes^)...
%PY% -m venv "ml-service\.venv"
if errorlevel 1 goto noai
"ml-service\.venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r "ml-service\requirements-api.txt"
if errorlevel 1 goto noai
echo ready> "ml-service\.venv\.deps_ready"

:aiready
set AI_OK=1
goto run

:noai
echo.
echo The AI service could not be set up ^(it needs Python 3.12 or 3.13 and an internet connection the first time^).
echo Petrel will still run, but AI predictions will show as offline.

:run
echo.
echo Starting Petrel...
start "Petrel API" /d "%~dp0server" cmd /k npm run dev
start "Petrel UI" /d "%~dp0client" cmd /k npm run dev
if "%AI_OK%"=="1" start "Petrel AI" /d "%~dp0ml-service" cmd /k ".venv\Scripts\python.exe -m uvicorn src.api:app --host 127.0.0.1 --port 8000 --workers 1"
timeout /t 6 /nobreak >nul
start "" http://localhost:5173
echo.
echo Petrel is running at http://localhost:5173
echo Sign in with manager / Manager@123  or  sam / Tech@123
echo Close the Petrel windows to stop it.
if "%AI_OK%"=="1" echo The AI service runs on http://127.0.0.1:8000 and is only reachable from this computer.
pause
exit /b 0

:fail
echo.
echo Package installation failed. Check your internet connection and run this file again.
pause
exit /b 1

:migfail
echo.
echo The database update failed. Check the message above, then run this file again.
pause
exit /b 1
