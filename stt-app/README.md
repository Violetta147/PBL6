# PBL6 · Giao tiếp trực tiếp

Mở `/live` hoặc chọn **Hội thoại → Giao tiếp bằng ký hiệu**. Trang nhận kết quả M2 qua WebSocket. Lúc nghỉ, trang ghép câu bằng quy tắc cục bộ, giữ nguyên nhãn nếu chưa rõ và chỉ tự đọc khi người dùng bật. Trang này không ghi lịch sử. Trang `/` giữ chức năng soạn và lưu tin nhắn. Xem [cách chạy và kiểm tra](../reports/demo.html).

Nếu trình duyệt thiếu giọng Việt, /api/live-voice dùng eSpeak NG (gói @echogarden/espeak-ng-emscripten, GPL-3.0) trên máy chủ ứng dụng. Chạy npm ci sau khi cập nhật nhánh.
