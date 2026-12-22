# 01 · PLAN — Định nghĩa Sản phẩm, Nghiệp vụ & Tiêu chí Nghiệm thu

## 1. Tóm tắt sản phẩm (Product Brief)
- **Vấn đề:** Người khiếm thính gặp rào cản giao tiếp trực tiếp tại quầy dịch vụ / không gian công cộng vì nhân viên và người xung quanh không hiểu Ngôn ngữ ký hiệu Việt Nam (VSL).
- **Giải pháp:** Kiosk cảm ứng chạy trên Raspberry Pi 4 kết hợp camera nhận dạng ký hiệu **400 gloss VSL** theo thời gian thực, ghép thành câu tiếng Việt tự nhiên bằng **ViT5 offline**, phát âm thanh tiếng Việt qua **loa I2S MAX98357A**, đồng thời cho phép người nghe phản hồi qua **web đồng hành (QR)** trên điện thoại; dữ liệu đồng bộ an toàn về **Web Admin BI** và giám sát thiết bị/OTA qua **ThingsBoard**.

## 2. Đối tượng sử dụng & Luồng nghiệp vụ chính (Business Flows)

| Actor | Vai trò | Hành động chính | Ngoại lệ / Ràng buộc |
|---|---|---|---|
| **Người khiếm thính** | Ký trước Kiosk | Mở phiên ký → ký từng từ → hạ tay chốt câu → xem câu tiếng Việt & nghe loa đọc | Chưa thấy vai/tay → báo `ALIGN_NEEDED` (LED Vàng); câu < ngưỡng → giữ gloss gốc |
| **Người nghe** | Quét QR bằng điện thoại | Mở `/companion` → nói/nhập tin nhắn trả lời → hiển thị ngay lên Kiosk | Token QR hết hạn hoặc ngắt ghép → chỉ xem không sửa được lịch sử |
| **Quản trị viên** | Vận hành & giám sát | Đăng nhập Web Admin (`admin`) xem BI, lịch sử hội thoại, đổi chu kỳ đồng bộ; đẩy OTA trên ThingsBoard | Chặn mọi yêu cầu ghi đồng bộ từ Internet qua Funnel (`403`); chỉ mở cho mạng nội bộ |

## 3. Phạm vi & Tiêu chí nghiệm thu (Scope & Acceptance Criteria)

- **Trong phạm vi (MVP hoàn thành):**
  1. Nhận dạng VSL 400 gloss realtime (`M1 Segmenter + M2 C1 INT8`) chạy trên Pi 4 + Vision MediaPipe trên Laptop LAN.
  2. Ghép câu tiếng Việt (`ViT5 ONNX`) + tự động phát âm thanh (`Edge TTS` / `Piper offline`).
  3. Đồng bộ hội thoại có biên nhận chống trùng (`seq` SQLite) từ Pi về Homelab khi bật chia sẻ từng phiên (`#7`, `#11`).
  4. Web Admin BI (1 vai trò `admin`), ThingsBoard telemetry + OTA ký số **Ed25519** (từ chối gói giả mạo), Dozzle xem log chỉ-đọc.
  5. Smart Camera Pan-Tilt (`GPIO 12/13`) + hệ thống hợp nhất 8 trạng thái LED RGB (`GPIO 17/27/22`).
- **Ngoài phạm vi giai đoạn bảo vệ (Backlog):**
  - Dịch ngược Text/Speech → Video/3D Ngôn ngữ ký hiệu (`#19`, `#20`).
  - Tự động hóa quy trình thu mẫu Realtime Lite 60 lượt (`codex/kiem-thu`, `#42`).
  - Chẩn đoán log nâng cao (`#18`) và tự giảm sáng màn hình khi vắng người (`#17`).
