@echo off
rem XploCore for Windows. A double click installs it, brings it up to date with
rem this folder, or continues an earlier installation. Options are explained in
rem install.ps1, for example:  install.cmd -Check
if not exist "%~dp0docker-compose.yml" (
  echo Please unpack the whole ZIP file first: right click on it, then "Extract All".
  echo After that, start install.cmd in the new folder.
  pause
  exit /b 1
)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
set code=%errorlevel%
rem Keep the window open when it was started by a double click.
echo %cmdcmdline% | find /i "%~nx0" >nul && pause
exit /b %code%
