@echo off
rem PSB formal command entry (inside the installed app, see ADR-0089).
rem Keep this file ASCII-only: cmd reads batch files in the OEM code page, so
rem non-ASCII comments get mis-sliced and executed as commands when stdout is
rem piped. The application executable name may be non-ASCII; it is resolved by
rem the wildcard below instead of being written into this script.
rem
rem Usage: psb.cmd <command> --root <site-dir> [options]
rem Example: psb.cmd check --root "D:\my-site"
rem Exit code: the psb command's exit code (see docs/specs/skill-commands.md).
chcp 65001 >nul
setlocal EnableDelayedExpansion
set "PSB_RESOURCES=%~dp0.."
set "PSB_APP="
if exist "%~dp0..\..\LightStudio.exe" (
  for %%F in ("%~dp0..\..\LightStudio.exe") do set "PSB_APP=%%~fF"
) else (
  for %%F in ("%~dp0..\..\*.exe") do (
    set "_EXE=%%~nxF"
    if /i not "!_EXE:~0,9!"=="Uninstall" set "PSB_APP=%%~fF"
  )
)
if not defined PSB_APP (
  echo PSB: application executable not found above resources. 1>&2
  endlocal & exit /b 1
)
set "ELECTRON_RUN_AS_NODE=1"
set "PSB_GIT_EXECUTABLE=%PSB_RESOURCES%\git\cmd\git.exe"
set "PSB_PRODUCTION_STYLE_FAMILIES=%PSB_RESOURCES%\style-families"
set "PSB_RUNTIME_VENDORS=%PSB_RESOURCES%\runtime-vendors"
"%PSB_APP%" "%PSB_RESOURCES%\kernel\server.mjs" --cli-mode %*
set "PSB_EXIT=%ERRORLEVEL%"
endlocal & exit /b %PSB_EXIT%
