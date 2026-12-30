# 04 · TEST — Tổng hợp Kiểm thử & Bằng chứng Chất lượng

Hệ thống áp dụng kiểm thử **7 tầng + AI eval** (tương ứng Giai đoạn 04 · Bước 14–15 trong quy trình kỹ thuật):

| Tầng kiểm thử | Công cụ / File kiểm thử | Phạm vi xác minh |
|---|---|---|
| **1. Tĩnh & Kiểu dữ liệu** | `npm run typecheck` (`tsc --noEmit`), `python -m py_compile` | Toàn bộ Next.js Kiosk, Web Admin BI, API routes và script Python IoT |
| **2. Unit Test AI & IoT** | `iot/test_edge.py`, `iot/test_system_status.py`, `iot/pi4_bench/test_*.py`, `slr-m2/deployment/m1/test_*.py`, `slr-m2/deployment/m2/test_m2*.py` | Segmenter M1, C1 INT8, OTA Ed25519 + từ chối chữ ký giả (`bad-sig-demo`), 8 mức ưu tiên LED, GPIO safety |
| **3. Tích hợp Backend & API** | `stt-app/tests/*.test.ts` (`conversationSync`, `adminAnalytics`, `thingsboardSync`, `tts`, `systemStatus`, `routes`) | SQLite analytics `Asia/Ho_Chi_Minh`, chống trùng biên nhận, TTS fallback, proxy LED `:18768` |
| **4. Giao diện E2E / Smoke** | `stt-app/tests/ui/admin.spec.ts`, `application.spec.ts`, `sign-translation.spec.ts` | Playwright kiểm tra desktop & mobile, 0 lỗi console, 0 HTTP 404 |
| **5. Bảo mật & Vận hành** | `curl` qua Tailscale Funnel HTTPS, kiểm thử `bad-sig-demo` live trên Pi | Xác nhận Funnel chặn `POST /api/admin/conversation-sync` (`403`), Pi giữ bản cũ khi sai chữ ký (`FAILED · Giữ bản cũ`) |
| **6. Đánh giá AI thực tế (AI Eval)** | Bộ 20 clip / 80 gloss mở (6 clip camera thật + 14 câu ghép VSL400), tắt `lite_sentence.py` | Đo lỗi chuỗi C1 raw trên 400 nhãn, số đoạn M1 thiếu/thừa, mất dấu tay và độ trễ đầu cuối |
| **7. Độ tin cậy & Vận hành** | Theo dõi nhiệt độ Pi (`vcgencmd`), cờ hạ xung (`get_throttled`), tải CPU và tách ghi FFV1 nền | Xác nhận Pi không hạ xung (`0x0`) dưới tải liên tục và trả kết quả C1 trước khi xuất video |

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

---

## Đánh giá & Benchmark Nhận dạng Mở (29–30/12/2026)

### 1. Tập đối chứng & quy ước đo
- **Tập 20 clip / 80 vị trí gloss:** gồm 3 clip L01 camera gốc (12 gloss), 3 clip camera mới (12 gloss) và 14 câu ghép từ VSL400 (56 gloss).
- **Chế độ chấm:** chuỗi **C1 raw** mở hoàn toàn trên 400 nhãn (tắt bộ chấm 15 câu `lite_sentence.py`). Phát lại theo đúng nhịp camera trên Raspberry Pi 4 kết nối Vision LAN (`:8767` / `:8768` / `:8769`).

### 2. Đối chứng trực tiếp bản quay lui `lite-ram-07fb2df` vs bản lưu bền `fixed15` (`open-slr.nizGtQ`)

| Chỉ số (20 clip, tải LAN thường) | `lite-ram-07fb2df` | `fixed15` (`open-slr.nizGtQ`) | Ghi chú |
|---|---:|---:|---|
| Lỗi chuỗi C1 raw trên 80 gloss | 26 | **25** | L01 gốc 7→8 · Camera mới 10→9 · VSL400 9→8 |
| M1 thiếu đoạn / cắt thừa | 5 / 1 | 6 / 1 | — |
| C1 loại vì mất theo dõi tay | 4 | 5 | — |
| Tuổi khung p95 | 1.430 ms | **892 ms** | Giảm rõ rệt độ trễ xếp hàng |
| Cuối đoạn đến kết quả C1 p95 | 4.338 ms | **3.663 ms** | Trung vị ghép cặp nhanh hơn **569 ms** |
| Nhiệt độ Pi cao nhất / Cờ hạ xung | 58,9 °C / `0x0` | 58,4 °C / `0x0` | Không hạ xung |

### 3. Tóm tắt các phương án hạ tầng đã kiểm chứng

| Hướng thử nghiệm | Quy mô đo | Kết quả & Quyết định |
|---|---|---|
| **Điều tiết Pose (Smoke, Step, AIMD vs Uncapped, fixed15)** | 300 lượt (3 tải) | **Chọn `fixed15` (57/240 lỗi).** Smoke (64), Step (68), AIMD (59) và Uncapped (59) đều kém hơn ở tải nghẽn hoặc bỏ đoạn M1 |
| **Optuna 5 biến (`fps, burst, age, jpeg, segment_timeout`) & 20 FPS** | 6 trial + 60 lượt 20 FPS | **Loại 20 FPS (62/240 lỗi)** và tăng trễ p95 ở cả 3 tải so với `fixed15` (57/240) |
| **Rút ngắn hàng đợi (`BURST=0,22s`, `MAX_AGE=1,1s`)** | 60 lượt (3 tải) | **Loại:** lỗi tăng 57 → 90/240, M1 thiếu đoạn tăng 2 → 37 |
| **Chạy song song 2 nhánh C1 (`parallel2x2` vs `sequential4`)** | 120 lượt (3 tải) | Nhanh hơn 228–320 ms/đoạn, lỗi hòa 60–60/240, nhưng M1 thiếu đoạn tăng 1 → 5 ở tải nghẽn → **tạm giữ tuần tự** |
| **Tách khóa `crop-rescue` (`_mp_lock` vs `crop_lock`)** | Pilot trên Pi | Giảm ngắt pha 3,49 → 0,40 s nhưng tranh CPU laptop làm từ đang cứu chậm thêm 1,51 s → **giữ ở bản thử** |
| **Cứu tay quanh cổ tay (ROI 8 khung) & đổi trọng số fusion** | 4 clip L01 + chấm lại 60 lượt | Đối chứng cùng khung/cùng mốc cắt hòa **8/16 đoạn đúng**, tốn thêm ~363 ms → **loại ROI**; giữ fusion `1,0 : 0,5` |
| **Tắt ONNX spinning (`allow_spinning=0`)** | 120 lượt (3 tải) | Giảm ~42% CPU tiến trình SLR trên Pi nhưng lệch 54 → 55/240 trong nhiễu tải → **tạm giữ mặc định** |

### 4. Nguyên nhân gốc của các lỗi còn lại trên camera thật
1. **Lệch mẫu động tác (L04 `Gọi`, `Bác sĩ`):** người ký quay 1 tay trong khi mẫu VSL400 là 2 tay — hai nhánh C1 xếp nhãn đúng ở hạng 149–396/400.
2. **Lệch pha điều kiện `crop-rescue`:** `reliability.py` trên Pi kiểm tra riêng tay đang hoạt động (`active`), còn `detector_profile()` trên Laptop chỉ kích hoạt khi mất sạch cả 2 tay (`counts == 0`). Khi tay nghỉ vẫn lộ bên hông, `crop-rescue` bị bỏ qua (đo được ở 2 clip L04: mất tay ký 20/22 và 20/23 khung).
3. **Lệch dữ liệu gốc VSL400:** vùng làm mờ che mặt trong tập train đè lên phần tay ở các ký hiệu gần mặt (như `Mẹ`).
4. **Nhiễu tải nền laptop:** cùng `fixed15` ở tải thường dao động 17–25 lỗi / 80 gloss giữa các thời điểm đo khác nhau (ảnh hưởng CPU nền Windows / LAN).
