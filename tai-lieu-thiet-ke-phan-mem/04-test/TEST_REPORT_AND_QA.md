# 04 · TEST — Tổng hợp Kiểm thử & Bằng chứng Chất lượng

| Tầng kiểm thử | Công cụ / File kiểm thử | Phạm vi xác minh |
|---|---|---|
| **1. Tĩnh & Kiểu dữ liệu** | `npm run typecheck` (`tsc --noEmit`), `python -m py_compile` | Toàn bộ Next.js Kiosk, Web Admin BI, API routes và script Python IoT |
| **2. Unit Test AI & IoT** | `iot/test_edge.py`, `iot/test_system_status.py`, `iot/pi4_bench/test_*.py`, `slr-m2/deployment/m1/test_segmenter.py`, `slr-m2/deployment/m2/test_m2*.py` | Segmenter M1, C1 INT8, OTA Ed25519 + từ chối chữ ký giả (`bad-sig-demo`), 8 mức ưu tiên LED, GPIO safety |
| **3. Tích hợp Backend & API** | `stt-app/tests/*.test.ts` (`conversationSync`, `adminAnalytics`, `thingsboardSync`, `tts`, `systemStatus`, `routes`) | SQLite analytics `Asia/Ho_Chi_Minh`, chống trùng biên nhận, TTS fallback, proxy LED `:18768` |
| **4. Giao diện E2E / Smoke** | `stt-app/tests/ui/admin.spec.ts`, `application.spec.ts`, `sign-translation.spec.ts` | Playwright kiểm tra desktop & mobile, 0 lỗi console, 0 HTTP 404 |
| **5. Bảo mật & Vận hành** | `curl` qua Tailscale Funnel HTTPS, kiểm thử `bad-sig-demo` live trên Pi | Xác nhận Funnel chặn `POST /api/admin/conversation-sync` (`403`), Pi giữ bản cũ khi sai chữ ký (`FAILED · Giữ bản cũ`) |
| **6. Đánh giá AI thực tế** | Nhánh `codex/kiem-thu` (`10 mẫu câu Lite × 3 người × 2 vòng`) | So sánh tỷ lệ lỗi gloss `realtime − offline` trên cùng bản ghi video |

## Lệnh chạy kiểm thử chuẩn

```powershell
# Python (IoT, LED & Smart Camera)
python -m unittest discover -s iot -p "test_*.py" -v
python -m unittest discover -s iot/pi4_bench -p "test_*.py" -v

# Next.js / TypeScript (Kiosk & Web Admin)
cd stt-app
npm run typecheck
npm test
$env:PBL6_ADMIN_ONLY="1"; npm run build
```
