@echo off
rem Double-click to start Agora. The first time, it installs what it needs in this folder (about 500 MB).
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
.venv\Scripts\python -m agora
pause
