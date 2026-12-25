# Giao diện của một cuộc hội thoại

Một người ký trước camera; người đối diện đọc kết quả và có thể trả lời bằng bàn phím hoặc micro của điện thoại đã ghép. Kiosk lưu hai lượt trong cùng một hội thoại. Homelab không tham gia vào trao đổi trực tiếp: nó chỉ nhận bản sao khi hội thoại được phép chia sẻ.

[OpenAPI](openapi.yaml) mô tả các yêu cầu HTTP trong cuộc trao đổi này. Phần này giải thích những điểm không thể đọc đúng nếu chỉ nhìn đường dẫn: phiên nào đang hoạt động, ai đang gọi và dữ liệu nào thực sự được lưu.

## Từ một động tác đến một tin nhắn

1. Dịch vụ nhận dạng M2 mở **phiên nhận dạng** và cấp `session_id`. Một `segment_id` chỉ một đoạn động tác; nhiều đoạn có thể cùng một `utterance_id` (lượt ký). Kiosk dùng sự kiện trực tiếp để cập nhật màn hình, không tạo một tin nhắn mới sau mỗi khung hình hay mỗi ứng viên.
2. Khi người dùng chốt lượt, M2 đợi xử lý xong các đoạn thuộc đúng lượt đó. Trả về HTTP 504 nghĩa là chưa kịp hoàn tất, **không** phải tín hiệu để xóa bản nháp. Nếu phiên đã đổi, giao diện cần đọc lại trạng thái thay vì áp kết quả cũ vào phiên mới.
3. Kiosk ghi lượt qua `turn`. Khi đó tin nhắn mang khóa `session:utteranceId`; gửi lại cùng lượt trả bản đã có. Nếu lượt chờ tạo câu, `translate` cập nhật chính tin nhắn ấy. Khi không có câu từ mô hình, ứng dụng có thể dùng luật hoặc giữ chuỗi nhãn. Phần [mô hình dữ liệu](ERD.md) phân biệt bản nháp, nội dung đã lưu và nội dung đã đồng bộ.
4. Để đáp lại, điện thoại gửi âm thanh **sau khi ghép**. Kết quả nhận dạng là bản chép; chỉ khi gửi nội dung bằng `send` thì văn bản mới được thêm vào hội thoại. Không đánh đồng chiều trả lời này với một API dịch tự do mọi câu tiếng Việt thành video ký hiệu.

## Một đường dẫn cho kiosk và điện thoại

Các hàng dưới đây dùng cùng `POST /api/companion`; tham số `action` xác định dữ liệu và vai trò. Giữa điện thoại và kiosk, `sync` là **đọc trạng thái lần ghép**; nó không đồng nghĩa với đồng ý gửi hội thoại tới Homelab.

| `action` | Bên gọi và dữ liệu | Kết quả có ý nghĩa với người gọi |
|---|---|---|
| `invite` | Kiosk cục bộ, `conversationId` (có thể là `null`), tùy chọn `automatic`. | Trả quyền của kiosk, mã và liên kết ghép có thời hạn; lời mời tự động có thể trả `skipped`. Mời mới thay lần ghép trước. |
| `pair` | Điện thoại gửi bí mật từ liên kết; mã số chỉ dùng được qua đường được phép ở mạng cục bộ. | Cấp quyền riêng cho một điện thoại và vô hiệu hóa mã/bí mật của lời mời vừa dùng. Quyền nhận ở bước này không phải quyền quản trị. |
| `audio` | Điện thoại đã ghép, gửi đúng một phần `file` trong multipart. | Bản chép tiếng Việt hoặc kết quả rỗng. Thiếu cấu hình nhận giọng nói hoặc đang xử lý tệp khác có thể trả 409. |
| `send` | Thành viên của lần ghép gửi `text`. Kiosk có thể gửi kèm nguồn; tin điện thoại được ghi nguồn `voice`. | Lưu vào hội thoại hiện tại; nếu chưa có hội thoại, tạo cùng tin đầu. Phản hồi chứa trạng thái đồng hành. |
| `sync` | Thành viên đã ghép gửi `X-Revision` nếu biết. Kiosk có thể gửi trạng thái ký trực tiếp. | Trả `paired` và `revision`; khi phiên bản thay đổi có thể có hội thoại và tin nhắn. Không được suy ra “đã xóa” chỉ vì lần trả lời này không có trường `messages`. |
| `turn` | Chỉ kiosk cục bộ. Gửi `session`, `conversationId` và danh sách `glosses` không rỗng thuộc cùng lượt; `c1` là bằng chứng hiệu chỉnh tùy chọn. | Trả hội thoại, tin nhắn và `created` để phân biệt ghi mới với nhận lại lượt cũ. Không bắt buộc phải ghép điện thoại mới ghi được lượt ký. |
| `translate` | Chỉ kiosk cục bộ. Gửi `conversationId`, `messageId` của lượt đã lưu. | Trả chính tin nhắn sau khi xử lý; không tạo tin mới. Khác với `/api/sign-translation`, nơi chỉ xin bản dịch mà không ghi lịch sử. |
| `disconnect` | Kiosk hoặc điện thoại của lần ghép hiện tại. | Hủy lần ghép, không xóa hội thoại đã lưu. |

`X-Pair-Token` là quyền theo lần ghép, không phải token dịch vụ Homelab. Kiosk dùng quyền của kiosk, điện thoại dùng quyền của điện thoại. Liên kết ghép và trạng thái trực tiếp nằm trong bộ nhớ tiến trình; khởi động lại thì cần ghép lại. Handler còn kiểm tra nguồn yêu cầu và thời hạn; không xem việc dùng HTTPS đơn thuần là đã ghép thành công.

## WebSocket và trạng thái trực tiếp

M2 dùng `/ws/live` để đẩy sự kiện, không nhận lệnh sửa nhãn qua WebSocket. Khi kết nối, client nhận `{type: "snapshot", snapshot: …}`. Sự kiện thông thường có `type`, `session_id`, `epoch`, `event_id`, `schema_version`, `wall_time` và dữ liệu riêng của loại sự kiện. Không áp cấu trúc sự kiện thông thường cho gói snapshot đầu tiên.

| Nhóm sự kiện | Mục đích |
|---|---|
| `session_started`, `status`, `session_stopped` | Cập nhật trạng thái phiên và bộ tách đoạn. |
| `segment_complete`, `segment_incomplete`, `segment_rejected` | Phân biệt bắt được đoạn với có kết quả nhận dạng; không phải đoạn hoàn tất nào cũng cho ra nhãn có thể dùng. |
| `gloss_result`, `gloss_corrected`, `utterance_ready` | Cập nhật nhãn/mục đã sửa rồi thông báo lượt đã sẵn sàng; chỉ lượt đã chốt mới được gửi sang nơi lưu hội thoại. |
| `error`, `error_cleared` | Hiện hoặc gỡ thông báo lỗi xử lý; không dùng để kết luận tin nhắn có được ghi hay không. |

Kênh này dành cho mạng triển khai M2. Không giả định token của Companion bảo vệ trực tiếp `/ws/live`. Trong chế độ đối chứng, bộ xử lý không phát các sự kiện thử nghiệm vào luồng của cuộc hội thoại. Giao diện điện thoại có hợp đồng đồng hành riêng như bảng trên.

## Biên của đặc tả

- [OpenAPI](openapi.yaml) mô tả phần HTTP phục vụ giao tiếp và biên nhận dữ liệu. Kiosk, M2 và Homelab dùng ba máy chủ logic khác nhau. Địa chỉ minh họa không trỏ tới máy đang vận hành. Các mã lỗi liệt kê là các trường hợp cần xử lý trên luồng chính; lỗi hạ tầng vẫn có thể xuất hiện.
- Chưa đặc tả toàn bộ công cụ quản trị tài khoản, lọc thống kê chi tiết, xóa hàng loạt, cài đặt, bàn phím ảo, cấu hình email hoặc OTA. Các API ghi âm cũ dưới `/api/record/*`, `/api/devices/microphones` và `/api/transcriptions` trả **410** trong các phương thức đã đăng ký; không dùng chúng thay `action=audio`.
- MJPEG `/video_feed` để xem camera, giao thức pose nội bộ giữa M2 và máy xử lý thị giác, các route đối chứng/đo hiệu năng, cũng như số liệu vận hành thiết bị không phải bản tin hội thoại. Tài liệu này không cấp quyền triển khai công khai các giao diện nội bộ đó.

**Đối chiếu:** [handler của kiosk](../../stt-app/src/server/handlers.ts), [ghép điện thoại](../../stt-app/app/api/companion/route.ts), [ghi lượt ký](../../stt-app/src/server/storage.ts), [M2 HTTP/WebSocket](../../slr-m2/deployment/m2/server.py), [nơi phát sự kiện](../../slr-m2/deployment/m2/pipeline.py), [đầu nhận Homelab](../../stt-app/app/api/admin/conversation-sync/route.ts).
