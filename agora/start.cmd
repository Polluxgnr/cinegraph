@echo off
rem Double-click once. It installs Agora in this folder (about 500 MB), then Agora starts by itself with Windows.
rem To undo: .venv\Scripts\python -m agora autostart off
cd /d "%~dp0"
if exist .venv\Scripts\python.exe goto run
where uv >nul 2>nul
if errorlevel 1 (
  echo Agora needs uv, a small Python installer: https://docs.astral.sh/uv/
  pause
  exit /b 1
)
echo Installing Agora, a few minutes the first time...
uv venv --python 3.12 && uv pip install -e .
if errorlevel 1 (
  rmdir /s /q .venv
  echo The installation failed. Check your connection and start again.
  pause
  exit /b 1
)
:run
.venv\Scripts\python -m agora autostart on
timeout /t 8 /nobreak >nul
start "" http://127.0.0.1:8765
pause
