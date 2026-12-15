# Sign to Speech và ThingsBoard

**Pi tự gửi số liệu về homelab, kể cả khi laptop tắt.** Trong bản thử, laptop vẫn xử lý hình ảnh. Khi laptop tắt, nhóm vẫn theo dõi được Pi nhưng chưa thể nhận dạng ký hiệu mới.

## Theo dõi và cập nhật

```mermaid
flowchart LR
    P["Pi"] -->|"Chủ động gửi số liệu"| T["ThingsBoard trên homelab"]
    P -->|"Trạng thái M2"| W["Web Admin trên homelab"]
    T -->|"Báo có bản mới"| P
    P -->|"Tải và kiểm tra bản mới"| P
    T --> D["Bảng theo dõi"]
```

- **Theo dõi.** Pi gửi trạng thái, số phiên, số ký hiệu, độ trễ và tốc độ xử lý. Không cần mở bảng. Video, câu dịch và âm thanh không gửi lên ThingsBoard.
- **Mất mạng.** Pi tự kết nối lại và gửi bù các mẫu độ trễ còn lưu. Biểu đồ tốc độ có thể bị trống trong lúc mất kết nối.
- **Cập nhật từ xa.** Pi kiểm tra gói rồi chờ hết phiên mới đổi bản. Nếu gói lỗi, Pi giữ bản đang dùng. Lần thử này dùng lại cùng trọng số.
- **Đọc trạng thái.** “Mất kết nối Vision” nghĩa là Pi chưa liên lạc được với phần xử lý hình ảnh. Nếu số liệu ngừng cập nhật, xem thời điểm gửi cuối trước khi kết luận Pi đã tắt.
- **Lịch sử thiết bị.** Web Admin trên homelab đọc trạng thái M2 và kết quả kiểm tra Vision từ Pi qua Tailscale. Máy chủ lưu một cảnh báo khi phát hiện mất kết nối Vision và đóng cảnh báo khi trạng thái thay đổi.
- **Nhật ký.** Homelab lưu hoạt động kết nối và cập nhật tại `~/pbl6-thingsboard/logs/`, giữ 30 ngày.
