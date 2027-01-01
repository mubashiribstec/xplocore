@echo off
rem Get the newest version and put it into use. A backup is made first.
if not exist "%~dp0docker-compose.yml" (
  echo Please unpack the whole ZIP file first: right click on it, then "Extract All".
  echo After that, start install.cmd in the new folder.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" -Update %*
set code=%errorlevel%
echo %cmdcmdline% | find /i "%~nx0" >nul && pause
exit /b %code%
