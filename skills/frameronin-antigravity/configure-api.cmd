@echo off
setlocal
start "" /wait powershell.exe -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0scripts\configure-api.ps1"
