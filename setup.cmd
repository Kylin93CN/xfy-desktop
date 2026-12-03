@echo off
setlocal
cd /d "%~dp0" || exit /b 1
set "XFY_SETUP_MODE=%~1"
if not defined XFY_SETUP_MODE set "XFY_SETUP_MODE=--auto"
if not "%~2"=="" goto usage
if /i "%XFY_SETUP_MODE%"=="--auto" goto setup
if /i "%XFY_SETUP_MODE%"=="--china" goto setup
if /i "%XFY_SETUP_MODE%"=="--official" goto setup

:usage
echo Usage: setup.cmd [--auto ^| --china ^| --official]
exit /b 2

:setup
if not defined PET_PYTHON (
  if not exist ".venv\Scripts\python.exe" (
    python -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>&1
    if errorlevel 1 (
      py -3 -c "import sys; sys.exit(sys.version_info < (3, 11))" >nul 2>&1 || goto python_required
      py -3 -m venv .venv || exit /b 1
    ) else (
      python -m venv .venv || exit /b 1
    )
  )
  set "PET_PYTHON=%CD%\.venv\Scripts\python.exe"
)
"%PET_PYTHON%" -c "import sys; sys.exit(sys.version_info < (3, 11))" || goto python_required
where node.exe >nul 2>&1 || (echo Install Node.js 22 or later, then reopen the terminal. & exit /b 1)
node -e "if (+process.versions.node.split('.')[0] < 22) process.exit(1)" || (echo Node.js 22 or later is required. & exit /b 1)
where cargo.exe >nul 2>&1 || (echo Install the Rust MSVC toolchain and Visual Studio C++ Build Tools. & exit /b 1)
"%PET_PYTHON%" scripts\setup-source.py "%XFY_SETUP_MODE%"
exit /b %errorlevel%

:python_required
echo Python 3.11 or later is required. Check PET_PYTHON if it is set, or install Python and reopen the terminal.
exit /b 1
