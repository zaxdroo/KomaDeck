@echo off
setlocal
cd /d "%~dp0"

if not exist komadeck.ico (
    powershell -NoProfile -ExecutionPolicy Bypass -File make_icon.ps1
)

call "C:\Program Files\Microsoft Visual Studio\18\Community\VC\Auxiliary\Build\vcvars64.bat" >nul
if errorlevel 1 (
    echo Failed to load MSVC vcvars64.bat
    exit /b 1
)

rc /nologo /fo komadeck.res komadeck.rc
if errorlevel 1 exit /b 1

cl /nologo /std:c++20 /O2 /MT /EHsc /utf-8 /DWIN32_LEAN_AND_MEAN /DNOMINMAX main.cpp komadeck.res /Fe:KomaDeck.exe /link /SUBSYSTEM:WINDOWS d2d1.lib dwrite.lib windowscodecs.lib winhttp.lib ws2_32.lib ole32.lib dwmapi.lib psapi.lib user32.lib gdi32.lib shell32.lib
if errorlevel 1 exit /b 1

del /q main.obj komadeck.res 2>nul
echo BUILD OK: %CD%\KomaDeck.exe
