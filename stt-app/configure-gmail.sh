#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
umask 077
read -rsp 'Mật khẩu ứng dụng Google (16 chữ cái): ' secret
echo
secret=${secret// /}
[[ $secret =~ ^[a-zA-Z]{16}$ ]] || { echo 'Mã không đúng định dạng.'; exit 1; }
printf '%s' "$secret" | docker compose -f compose.admin.yaml exec -T admin node -e '
const pass=require("fs").readFileSync(0,"utf8");
const user=process.env.PBL6_GMAIL_USER;
require("nodemailer").createTransport({host:"smtp.gmail.com",port:465,secure:true,
  connectionTimeout:10000,auth:{user,pass}}).verify()
  .catch(()=>{console.error("Không kết nối được Gmail. Kiểm tra lại mã hoặc mạng.");process.exit(1)})'
tmp=$(mktemp .env.XXXXXX)
trap 'rm -f "$tmp"' EXIT
grep -v '^PBL6_GMAIL_PASSWORD=' .env > "$tmp"
printf '\nPBL6_GMAIL_PASSWORD=%s\n' "$secret" >> "$tmp"
unset secret
mv "$tmp" .env
docker compose -f compose.admin.yaml up -d --wait --no-build
