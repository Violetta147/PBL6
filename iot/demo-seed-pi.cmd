@echo off
setlocal
set "COUNT=%~1"
if "%COUNT%"=="" set "COUNT=3"
echo Dang tao %COUNT% hoi thoai ngau nhien tu 400 gloss tren Pi va dong bo ve Web Admin...
if not defined PBL6_PI_HOST set "PBL6_PI_HOST=pi@100.77.246.124"
ssh.exe -o BatchMode=yes -o ConnectTimeout=10 "%PBL6_PI_HOST%" "~/.local/node/bin/node ~/.config/pbl6-sync/sender/scripts/seed-gloss-conversations.mjs --count %COUNT%"
echo.
pause
