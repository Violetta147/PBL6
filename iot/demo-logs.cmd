@echo off
setlocal
echo Dang mo log truc tiep tren Homelab (Web Admin + Funnel Gateway). Nhan Ctrl+C de dung.
if not defined PBL6_SSH_HOST set "PBL6_SSH_HOST=violetta-ts"
ssh.exe -t -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=12 "%PBL6_SSH_HOST%" "docker ps --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}' && echo --- LIVE LOGS --- && docker compose -p pbl6-admin logs -f --tail=40 admin team"
if errorlevel 1 pause
