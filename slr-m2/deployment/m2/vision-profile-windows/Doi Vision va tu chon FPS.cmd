@echo off
setlocal
where python >nul 2>nul
if errorlevel 1 (
    echo Can Python 3 trong PATH de chay cong cu nay.
    pause
    exit /b 1
)
python -u "%~dp0doi-vision.py"
set "result=%errorlevel%"
pause
exit /b %result%
