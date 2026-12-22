# Quyền riêng tư và ranh giới truy cập

Một người có thể muốn ký để người đối diện hiểu mình mà không muốn người quản trị đọc lại cuộc trò chuyện. Vì vậy, phải phân biệt ba việc: xử lý hình ảnh để nhận dạng, lưu lời thoại trên thiết bị và chia sẻ hội thoại với máy chủ. Tắt chia sẻ chỉ áp dụng cho việc thứ ba.

## Dữ liệu đi đâu?

| Đường đi | Dữ liệu và mục đích | Điều người dùng hoặc người vận hành cần biết |
|---|---|---|
| Camera → Pi → máy Vision | Trong cấu hình tách xử lý, Pi gửi khung hình JPEG tới máy Vision để trích các điểm mốc trên cơ thể và bàn tay. | Hình ảnh có thể rời Pi dù chưa bật chia sẻ hội thoại. Chỉ dùng máy Vision và mạng đã được nhóm cho phép; không đưa ảnh thật vào nhật ký kiểm thử. |
| Kiosk ↔ điện thoại đã ghép | Điện thoại xem lượt ký và gửi câu trả lời trong hội thoại đang mở. Nếu dùng nhập giọng nói, âm thanh được gửi tới dịch vụ phiên âm Deepgram; người nói có thể sửa bản chép trước khi gửi câu trả lời. | Chưa gửi **tin nhắn** không có nghĩa là âm thanh chưa được gửi đi **phiên âm**. Nhập bằng bàn phím không cần bước này. |
| Pi → loa | Chức năng đọc chuyển câu đã nhận dạng thành âm thanh. Edge TTS dùng dịch vụ bên ngoài; Piper dùng mô hình trên máy khi đã cài. | Muốn xử lý giọng đọc cục bộ phải chọn và kiểm tra cấu hình tương ứng. Loa có thể phát nội dung cho cả người đứng gần. |
| Pi → Homelab | Lịch sử cục bộ và bản sao dành cho quản trị là hai nơi lưu riêng. Bộ đồng bộ chọn những hội thoại đang bật chia sẻ. | Tắt chia sẻ ngăn các lần gửi tiếp theo theo cơ chế đồng bộ; không được hứa rằng thao tác này tự xóa nội dung máy chủ đã nhận. |

## Những tình huống phải phân biệt khi nghiệm thu

| Tình huống | Biện pháp đã thấy trong mã | Phần cần xác nhận khi triển khai |
|---|---|---|
| Khách sau đọc hoặc gửi tin vào phiên của khách trước | Lời mời ghép điện thoại có hạn, dùng một lần; khi cấp lời mời mới, quyền ghép cũ bị thu hồi. | Dùng hai hội thoại thử, ngắt ghép rồi đổi khách; điện thoại cũ không được nhận tin mới. Kiểm tra riêng xem người đứng trước kiosk có thể mở lại lịch sử của khách trước hay không. |
| Gửi nhầm một hội thoại riêng tư, hoặc ghi hai lần sau khi mất kết nối | Tùy chọn chia sẻ gắn với từng hội thoại. Tiến trình gửi kiểm tra lại quyền trước khi gửi; bên nhận trả biên nhận theo thao tác. | Với hai hội thoại giả lập, chỉ bật chia sẻ cho một. Nếu tắt khi đang chờ gửi lại, phía nhận không được có nội dung mới từ hội thoại đó. |
| Lộ nội dung qua màn hình quản trị, tệp lưu hoặc nhật ký | Phần quản trị có tài khoản và phiên đăng nhập; cổng dành cho nhóm tách các thao tác quản trị khỏi đường nhận đồng bộ. Phần đo trạng thái thiết bị có kiểm thử lọc nội dung. | Phân quyền người được xem hội thoại; xác định thời hạn giữ và cách xóa từng bản sao, kể cả bản sao lưu. Không suy từ bộ lọc nhật ký thiết bị rằng mọi nhật ký đều vô danh. |
| Người đối diện nghe hoặc đọc nhầm một câu khi dịch vụ gặp lỗi | Kiosk lưu nhãn ký hiệu theo lượt; lỗi phiên âm rỗng không được coi là câu trả lời. Nếu bộ đọc phía máy chủ không khả dụng, giao diện còn có thể thử giọng đọc của trình duyệt. | Thử bằng hội thoại giả khi không có dịch vụ giọng nói: không gửi nội dung tưởng tượng và không báo đã phát âm thanh nếu chỉ hiển thị văn bản. |
| Thiết bị đổi sang gói mô hình không đúng hoặc không nạp được | Bộ cập nhật kiểm tra SHA-256, chữ ký Ed25519 và nạp thử mô hình trước khi kích hoạt; giữ thông tin bản trước để phục hồi. | Phân biệt **gói được ký**, **mô hình nạp được** và **nhận dạng đúng trong thực tế**. Chỉ tiêu cuối phải được đo bằng lượt ký; không thể suy từ chữ ký hay một mẫu nạp thử. |

Khi thử, dùng câu thoại giả và mã phiên thử; không cần công bố ảnh khuôn mặt, âm thanh thật, mã ghép, thông tin xác thực hay địa chỉ triển khai. Thời hạn lưu, quy trình xóa các bản sao và việc thông báo khi dữ liệu đi ra ngoài thiết bị là các quyết định cần người phụ trách xác nhận, không phải bảo đảm sẵn có.

**Đối chiếu:** [truyền khung hình](../../slr-m2/deployment/m2/remote_clients.py) · [ghép điện thoại](../../stt-app/app/api/companion/route.ts) · [phiên âm](../../stt-app/src/server/deepgram.ts) · [giọng đọc](../../stt-app/src/server/tts.ts) · [đồng bộ theo hội thoại](../../stt-app/scripts/conversation-sync.mjs) · [cổng quản trị](../../stt-app/src/server/teamGateway.mjs) · [cập nhật mô hình](../../iot/model_update.py).
