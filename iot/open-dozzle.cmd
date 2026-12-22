@echo off
setlocal
echo Dang mo Dozzle (xem log Docker Homelab chi-doc) tai http://127.0.0.1:18081
echo Giu cua so nay mo. Nhan Ctrl+C de ngat ket noi.
if not defined PBL6_SSH_HOST set "PBL6_SSH_HOST=violetta-ts"
start "" http://127.0.0.1:18081
ssh.exe -N -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=12 -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:18081:127.0.0.1:18081 "%PBL6_SSH_HOST%"
if errorlevel 1 pause
