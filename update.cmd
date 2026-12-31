@echo off
rem Get the newest version and put it into use. A backup is made first.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Update %*
set code=%errorlevel%
echo %cmdcmdline% | find /i "%~nx0" >nul && pause
exit /b %code%
