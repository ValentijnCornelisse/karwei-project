@echo off
rem Dubbelklik om de Klusbot te starten. Sluit dit venster om te stoppen.
cd /d "%~dp0"
if not exist .venv (
  echo Eerste keer: Python-omgeving aanmaken en pakketten installeren...
  python -m venv .venv
  .venv\Scripts\python -m pip install -r requirements.txt
)
if not exist .env copy .env.example .env >nul
start "" http://127.0.0.1:8000
.venv\Scripts\python app.py
pause
