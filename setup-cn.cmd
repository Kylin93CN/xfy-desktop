@echo off
call "%~dp0setup.cmd" --china
if errorlevel 1 (
  pause
  exit /b 1
)
