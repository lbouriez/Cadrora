@echo off
setlocal
pushd "%~dp0" || exit /b 1
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -STA -ExecutionPolicy Bypass -File "%~dp0setup-ui.ps1"
set "result=%errorlevel%"
if not "%result%"=="0" pause
popd
exit /b %result%
