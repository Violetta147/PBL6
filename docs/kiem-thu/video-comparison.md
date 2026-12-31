# So sánh video ký hiệu trên Kiosk

Mở **Cài đặt → Ký hiệu (SLR) → So sánh video ký hiệu** hoặc [trang so sánh trên máy chạy Kiosk](http://127.0.0.1:3100/video-comparison). Giao diện và máy chủ M2 cần cùng bản hỗ trợ phiên so sánh.

## Chuẩn bị một lần

Dùng Python 3.9 trở lên, FFmpeg có bộ mã hoá libx264 và quyền đọc thư mục PBL6_Revamped trên Drive. Trong `stt-app`, thay đường dẫn ví dụ bằng thư mục của nhóm.

```powershell
python scripts/prepare-comparison.py "G:\My Drive\PBL6_Revamped"
```

Nếu FFmpeg chưa có trong PATH, thêm `--ffmpeg "C:\ffmpeg\bin\ffmpeg.exe"`. Công cụ đọc `dataset/raw/vsl400_input/Part_3/front_view.json` và thư mục `front_view`. Mỗi nhãn lấy clip đầu tiên của người ký 012 theo thứ tự trong JSON. Đối chiếu tên với bảng 07b, giữ cả 400 nhãn để phát được cả từ ngoài danh sách Lite. Có thể chạy lại để tiếp tục sau gián đoạn.

Thư viện nằm trong `stt-app/.local/vsl400`. File `sources.json` ánh xạ mã lớp 07b sang mã video VSL400. Giữ thư viện trên thiết bị được phép sử dụng dữ liệu. Git và gói ứng dụng standalone đều loại thư viện này.

Khi chạy bản standalone, đặt thư viện riêng trên thiết bị và đặt biến `PBL6_VSL400_DIR` trỏ tới thư mục chứa trực tiếp các tệp `0.mp4` đến `399.mp4` trước khi khởi động máy chủ web. Chẳng hạn trên Pi, dùng `export PBL6_VSL400_DIR="$HOME/pbl6-vsl400"` trong môi trường khởi chạy. Đặt thư viện ngoài thư mục ứng dụng mà trình triển khai thay thế. Mở web qua địa chỉ loopback ngay trên Kiosk, xuất hình qua màn chiếu.

## Một lượt thử

1. Chọn câu, bấm **Câu tiếp** hoặc nút ngẫu nhiên. Chạm một từ để xem riêng. **Phát cả câu** chạy từ đầu. Nút tốc độ chuyển giữa 1×, 0.5× và 0.25×.
2. Bấm **Bắt đầu ký**, chờ **Sẵn sàng ký**. Đưa tay về nghỉ để M1 chốt từng ký hiệu. Sau từ cuối, chờ máy chốt rồi bấm **Kết thúc ký**. Nếu kết thúc khi M1 còn ghi, đoạn cuối có thể bị bỏ.
3. Bên trái phát mẫu của câu đã chọn. Bên phải phát **video quay thật của người ký** đồng bộ theo mốc `[start, end]` của từng đoạn M1 được chấp nhận (xuất nền MP4 H.264 hoặc WebM VP8 sau khi C1 chốt kết quả; nếu máy chủ cũ chưa hỗ trợ hoặc xuất lỗi, tự quay về mẫu VSL400 tương ứng nhãn thô C1). Hai bên chạy theo cùng phần trăm thời lượng từng cặp. Phát cả câu lược một khung hình ở mỗi đầu cho mẫu VSL400 và chuyển mờ trong 80 ms. Phát riêng giữ đủ khung hình.
4. Chạm từ bất kỳ hoặc dùng hai nút mũi tên để xem từng cặp. Kéo thanh tua dưới dãy từ để chuyển đến vị trí bất kỳ trong câu. Nếu một bên trống, xem nhãn **Thiếu** hoặc **Thừa**. **Ký lại** mở lượt mới cho chính câu đó.

## Cách đọc

Ví dụ câu mẫu là **Mẹ · Cần · Uống · Nước**, máy trả **Mẹ · Uống · Trà**.

| Vị trí | Mẫu | Dự đoán | Đối chiếu |
|---|---|---|---|
| 1 | Mẹ | Mẹ | Khớp |
| 2 | Cần | — | Thiếu |
| 3 | Uống | Uống | Khớp |
| 4 | Nước | Trà | Khác |

Các cặp được căn theo khoảng cách chỉnh sửa trên nhãn gloss. Mỗi lần thay, thêm hoặc bỏ một gloss có chi phí 1. Người quan sát cần xác nhận người thử ký đúng câu trước khi quy lỗi cho mô hình.

Phiên so sánh dùng M1 và C1 của máy chủ đang chạy, bỏ qua sửa tay và dịch, không đưa vào lịch sử; video tạm của lượt so sánh lưu trong thư mục tạm hệ thống (`PBL6_COMPARISON_VIDEO_DIR` nếu cấu hình) và tự xóa bản cũ khi có lượt mới. Khi cần chấm realtime và offline trên cùng bản ghi lossless FFV1, dùng [quy trình Lite](realtime-lite/PROTOCOL.md). Khi đổi câu Lite cần cập nhật cả [bản dùng cho Kiosk](../../stt-app/app/video-comparison/samples.json) và chạy `node --import tsx --test tests/videoComparison.test.ts` trong `stt-app`.
