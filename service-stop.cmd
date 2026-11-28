@echo off
powershell.exe -NoProfile -File "%~dp0scripts\stop.ps1"
exit /b %errorlevel%
