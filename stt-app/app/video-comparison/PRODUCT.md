# So sánh video ký hiệu

## Người dùng
Người ký tập theo câu Lite và trình diễn trước giám khảo chưa biết ngôn ngữ ký hiệu. Hai bên cần theo dõi được thứ tự từ, vị trí máy bỏ sót và vị trí máy đoán khác câu mẫu mà không cần nghe âm thanh.

## Nền tảng
Kiosk web cảm ứng 1024 × 600 và màn chiếu. Giao diện nền sáng, chữ lớn, có nhãn chữ cho trạng thái, dùng được bằng bàn phím.

## Phạm vi
Câu chọn trước là mốc đối chiếu. Trong lúc ký chỉ hiển thị hình camera. Sau khi kết thúc, bên trái phát mẫu VSL400 của câu đã chọn; bên phải phát video quay thật của người ký đồng bộ theo mốc đoạn `[start, end]` của M1 (xuất nền sau khi C1 trả kết quả, tự chuyển về mẫu VSL400 khi máy chủ cũ không có video hoặc xuất lỗi). Cần người quan sát xác nhận người thử có ký theo câu hay không. Giữ nguyên quyết định tách đoạn và loại kết quả của M1/C1. Phiên thử không sửa từ, dịch, đọc loa hay thêm tin vào hội thoại.
