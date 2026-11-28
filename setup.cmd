@echo off
setlocal
cd /d "%~dp0"
if not defined PET_PYTHON (
  if not exist ".venv\Scripts\python.exe" python -m venv .venv || exit /b 1
  set "PET_PYTHON=%CD%\.venv\Scripts\python.exe"
)
"%PET_PYTHON%" -m pip install -r requirements.txt || exit /b 1
call npm.cmd ci --no-audit --no-fund || exit /b 1
call npm.cmd run build || exit /b 1
cargo build --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
exit /b %errorlevel%
