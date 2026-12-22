# Công nghệ và các lựa chọn kiến trúc

Thiết bị phục vụ một cuộc đối thoại: người ký dùng camera, người đối diện đọc hoặc nghe kết quả rồi trả lời bằng văn bản. Bảng dưới mô tả công nghệ đang đảm nhiệm từng bước, không phải danh sách mọi thư viện trong kho mã.

| Việc cần làm | Thành phần | Vai trò và giới hạn |
|---|---|---|
| Thu hình, theo dõi lượt ký | Python, OpenCV, MediaPipe; dịch vụ Vision dùng FastAPI | Với cấu hình tách xử lý, Pi gửi ảnh cho máy Vision trích điểm mốc. M1 xác định ranh giới đoạn; M2 gán nhãn ký hiệu cho đoạn đó. Dịch vụ nhận dạng gửi sự kiện về giao diện qua WebSocket. |
| Nhận dạng ký hiệu và tạo câu | M2; bộ phân loại C1 dùng ONNX Runtime, hỗ trợ hai luồng khớp và chuyển động khớp; bộ dịch ViT5 | Bộ phân loại trả nhãn ký hiệu (*gloss*), không trực tiếp trả một câu tiếng Việt. ViT5 là bước sau khi chốt lượt và chỉ được gọi khi đủ số nhãn. Phải ghi cấu hình đã dùng khi công bố kết quả. |
| Giao tiếp tại bàn | Next.js, React, TypeScript cho kiosk và giao diện trên điện thoại; Web API phía máy chủ | Kiosk hiển thị tin nhắn của hai bên. Điện thoại đã ghép có thể nhập lời đáp bằng giọng nói; Deepgram tạo bản chép, người dùng duyệt trước khi gửi. Máy chủ đọc câu bằng Edge TTS hoặc Piper; giao diện có thể dùng giọng của trình duyệt nếu máy chủ không đọc được. |
| Lưu và vận hành | JSON trên kiosk; SQLite trên Homelab; ThingsBoard cho dữ liệu vận hành và phân phối cập nhật | JSON lưu hội thoại tại nơi diễn ra cuộc trao đổi. Bản đồng bộ trên máy chủ dùng để xem lại những hội thoại được chia sẻ. Theo dõi thiết bị và cập nhật mô hình không phải là bước bắt buộc trong mỗi lượt nói hoặc ký. |

## Ba lựa chọn ảnh hưởng trực tiếp đến báo cáo

Các mục sau ghi lại cách hệ thống hiện hoạt động và hệ quả có thể kiểm tra. Chúng không thay cho biên bản về những phương án nhóm đã cân nhắc.

1. **Phân biệt mô hình và nơi chạy.** Ở cấu hình tách xử lý, camera gắn với Pi nhưng điểm mốc được trích trên máy Vision. Cấu hình C1 có thể phân loại trên Pi; cấu hình khác có thể phân chia việc tính toán khác đi. Vì thế, ghi “camera ở Pi” chưa đủ để kết luận “toàn bộ nhận dạng chạy trên Pi”. Khi báo độ trễ, ghi máy Vision, bộ phân loại và cấu hình thực tế của lượt đo. [Đường truyền ảnh](../../slr-m2/deployment/m2/remote_clients.py) · [Bộ phân loại C1](../../slr-m2/deployment/m2/c1_pair/c1_runtime.py).
2. **Không chờ mô hình tạo câu mới hiển thị được lượt ký.** Với 1–3 nhãn, thiết bị giữ cách hiển thị theo nhãn; từ 4 nhãn trở lên mới thử tạo câu bằng ViT5. Khi đánh giá, so nhãn với ký hiệu tham chiếu và đánh giá nghĩa câu riêng: một câu đọc trôi chảy vẫn có thể sai từ người dùng đã ký. [Xử lý lượt ký](../../stt-app/src/lib/useSignTurns.ts) · [Điều kiện tạo câu](../../stt-app/src/lib/signTranslation.ts).
3. **Tách lịch sử trên thiết bị khỏi bản chia sẻ.** Pi giữ lịch sử hội thoại cục bộ; quyền chia sẻ được xét riêng cho từng hội thoại trước khi gửi tới Homelab. Kiosk không phải chờ máy chủ xác nhận mới cho người dùng đọc tin đã lưu tại bàn. Điều đó không đồng nghĩa với việc mọi chức năng nhận dạng, phiên âm hay đọc tiếng đều chạy ngoại tuyến. [Lịch sử cục bộ](../../stt-app/src/server/storage.ts) · [Tiến trình đồng bộ](../../stt-app/scripts/conversation-sync.mjs) · [Kho bản tin đã nhận](../../stt-app/src/server/receivedConversations.ts).

**Đối chiếu thêm:** [giao diện](../../stt-app/package.json) · [dịch vụ Vision](../../slr-m2/deployment/m2/vision_backend.py) · [máy chủ nhận dạng](../../slr-m2/deployment/m2/server.py) · [bộ dịch](../../slr-m2/deployment/translation/serve.py) · [ThingsBoard](../../iot/thingsboard.py).
