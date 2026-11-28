@echo off
setlocal
cd /d "%~dp0"
if not defined PET_PYTHON if exist ".runtime\python-path.txt" set /p PET_PYTHON=<".runtime\python-path.txt"
if not exist "apps\desktop\dist\index.html" goto missing
if not exist "apps\desktop\src-tauri\target\debug\xfy-desktop.exe" goto missing
"%CD%\apps\desktop\src-tauri\target\debug\xfy-desktop.exe"
exit /b %errorlevel%
:missing
echo Run setup.cmd before starting Xiaofeiyu Desktop.
exit /b 1
