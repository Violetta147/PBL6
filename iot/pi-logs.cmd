@echo off
setlocal
echo Dang mo log truc tiep tren Raspberry Pi (OTA pi-lab + Kiosk/TTS pbl6-ui + Sync). Nhan Ctrl+C de dung.
if not defined PBL6_PI_HOST set "PBL6_PI_HOST=pi@100.77.246.124"
ssh.exe -t -o BatchMode=yes -o ConnectTimeout=10 "%PBL6_PI_HOST%" "journalctl --user -u pi-lab.service -u pbl6-ui.service -u pbl6-conversation-sync.service -f -n 40"
if errorlevel 1 pause
