@echo off
setlocal
echo ThingsBoard - http://127.0.0.1:18080/home
echo Dozzle Logs - http://127.0.0.1:18081
echo Giu cua so nay mo. Nhan Ctrl+C de ngat ket noi.
if not defined PBL6_SSH_HOST set "PBL6_SSH_HOST=violetta-ts"
ssh.exe -N -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=12 -o ExitOnForwardFailure=yes -o ServerAliveInterval=30 -o ServerAliveCountMax=3 -L 127.0.0.1:18080:127.0.0.1:18080 -L 127.0.0.1:11883:127.0.0.1:11883 -L 127.0.0.1:18081:127.0.0.1:18081 "%PBL6_SSH_HOST%"
if errorlevel 1 pause
