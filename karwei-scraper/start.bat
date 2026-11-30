@echo off
rem Dubbelklik om de Karwei Scraper en de Klusbot samen te starten.
rem Sluit dit venster om de scraper te stoppen; sluit het venster "Klusbot" om de bot te stoppen.
cd /d "%~dp0"

set "BOT=%~dp0..\karwei-klusbot"
if exist "%BOT%\app.py" (
  if not exist "%BOT%\.venv" (
    echo Eerste keer: Klusbot installeren, even geduld...
    python -m venv "%BOT%\.venv"
    "%BOT%\.venv\Scripts\python" -m pip install -r "%BOT%\requirements.txt"
  )
  if not exist "%BOT%\.env" copy "%BOT%\.env.example" "%BOT%\.env" >nul
  start "Klusbot" /min /d "%BOT%" "%BOT%\.venv\Scripts\python" app.py
) else (
  echo Klusbot niet gevonden in %BOT% - alleen de scraper wordt gestart.
)

start "" http://127.0.0.1:3000
node server.js
pause
