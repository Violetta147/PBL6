#!/bin/sh
set -eu
umask 077
cd "$HOME/pbl6-thingsboard/logs"
exec 9>.gateway.lock
flock -n 9 || exit 0
tmp=$(mktemp .gateway.XXXXXX)
trap 'rm -f "$tmp"' EXIT
export TZ=Asia/Ho_Chi_Minh
today=$(date +%F)
save_day() {
    docker logs --timestamps --since "${1}T00:00:00+07:00" --until "${2}T00:00:00+07:00" pbl6-pi-lab-gateway-1 > "$tmp" 2>&1
    target="gateway-$1.log"
    if [ -s "$tmp" ]; then
        mv "$tmp" "$target"
    fi
}
if [ "$(date +%H)" = 00 ]; then
    save_day "$(date -d yesterday +%F)" "$today"
fi
save_day "$today" "$(date -d tomorrow +%F)"
find . -maxdepth 1 -type f -name 'gateway-????-??-??.log' -mtime +29 -delete
