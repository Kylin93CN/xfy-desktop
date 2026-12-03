@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="--china" (
  set "XFY_SOURCE_CN=1"
  set "PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple/"
  set "npm_config_registry=https://registry.npmmirror.com/"
  set "npm_config_replace_registry_host=npmjs"
  set "RUSTUP_DIST_SERVER=https://rsproxy.cn"
  set "RUSTUP_UPDATE_ROOT=https://rsproxy.cn/rustup"
  echo Using China mirrors for pip, npm and Cargo.
) else (
  set "XFY_SOURCE_CN="
  if not "%~1"=="" (
    echo Usage: setup.cmd [--china]
    exit /b 2
  )
)
where node.exe >nul 2>&1 || (echo Install Node.js 22 or later, then reopen the terminal. & exit /b 1)
node -e "if (+process.versions.node.split('.')[0] < 22) process.exit(1)" || (echo Node.js 22 or later is required. & exit /b 1)
where cargo.exe >nul 2>&1 || (echo Install the Rust MSVC toolchain and Visual Studio C++ Build Tools. & exit /b 1)
echo [1/4] Installing Python dependencies
if not defined PET_PYTHON (
  if not exist ".venv\Scripts\python.exe" (
    python -c "import sys; assert sys.version_info[:2] >= (3,11)" || (echo Install Python 3.11 or later, then reopen the terminal. & exit /b 1)
    python -m venv .venv || exit /b 1
  )
  set "PET_PYTHON=%CD%\.venv\Scripts\python.exe"
)
"%PET_PYTHON%" -c "import sys; sys.exit(33 if sys.version_info[:2] < (3,11) else 0 if sys.maxsize > 2147483647 else 32)"
if errorlevel 33 exit /b 1
if errorlevel 32 (
  "%PET_PYTHON%" -m pip install --disable-pip-version-check -r requirements-core.txt || exit /b 1
) else (
  if errorlevel 1 exit /b 1
  "%PET_PYTHON%" -m pip install --disable-pip-version-check -r requirements.txt || exit /b 1
)
echo [2/4] Installing npm dependencies
call npm.cmd ci --no-audit --no-fund || exit /b 1
echo [3/4] Building the interface
call npm.cmd run build || exit /b 1
echo [4/4] Building the desktop executable
if defined XFY_SOURCE_CN (
  cargo --config scripts/cargo-mirror-cn.toml build --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
) else (
  cargo build --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
)
if errorlevel 1 exit /b 1
echo Setup complete. Run start.cmd to open Xiaofeiyu Desktop.
