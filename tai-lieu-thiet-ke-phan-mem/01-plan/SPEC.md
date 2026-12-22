# Đặc tả yêu cầu: giao tiếp hai chiều tại thiết bị

Đặc tả này mô tả điều người dùng phải quan sát được ở thiết bị và điện thoại. [Phạm vi sản phẩm](PRODUCT_BRIEF.md) giải thích vì sao cần hai chiều; [luồng nghiệp vụ](BUSINESS_FLOWS.md) mô tả thứ tự thao tác. Các mã dưới đây là điểm đối chiếu giữa yêu cầu, mã nguồn và phép thử, **không phải kết quả nghiệm thu trên thiết bị thật**.

## Yêu cầu chức năng

| Mã | Yêu cầu | Điều kiện để chấp nhận |
|---|---|---|
| FR-01 | Khi bật nhận dạng, thiết bị phải phân biệt lượt đang ký với tin đã chốt. | Mở phiên, thực hiện một đoạn được nhận: nhãn xuất hiện trên thẻ đang ký. Với một đoạn bị từ chối, giao diện nhắc thử lại và không thêm nhãn cho đoạn đó. |
| FR-02 | Khi đủ thời gian nghỉ hoặc người dùng chọn kết thúc câu, thiết bị phải ghi lượt đã có nhãn vào hội thoại. | Với mỗi cách chốt, một lượt hợp lệ tạo đúng một tin có nguồn “Ký hiệu”, giữ thứ tự các đoạn; không tạo tin từ lượt rỗng. Việc chốt thủ công phải đợi đoạn đang xử lý. |
| FR-03 | Thiết bị phải cho người đọc biết đang thấy chuỗi nhãn, câu đang dịch hay kết quả dự phòng. | Lượt 1–3 gloss giữ chuỗi nhãn, không yêu cầu ViT5. Lượt từ 4 gloss trở lên hiển thị trạng thái đang dịch rồi cập nhật chính tin đó. Nếu ViT5 từ chối hoặc không khả dụng, hiển thị trạng thái tương ứng và dùng quy tắc cục bộ; nếu không có văn bản thay thế, giữ chuỗi nhãn. |
| FR-04 | Khi bật đọc tự động, thiết bị phải yêu cầu đọc văn bản đã chốt của lượt ký; văn bản vẫn là đầu ra chính. | Ở cấu hình âm thanh hoạt động, bật đọc tự động và chốt một lượt: nghe được nội dung tương ứng sau khi văn bản đã sẵn sàng. Tắt đọc tự động và lặp lại: có chữ, không tự đọc câu mới. Cần nghe thử trên thiết bị, không chỉ kiểm tra lời gọi phát âm. |
| FR-05 | Người trả lời phải gửi được văn bản từ bàn phím tại thiết bị mà không cần điện thoại. | Nhập và gửi một câu: tin xuất hiện trong hội thoại đang mở. Chỉ nhập khoảng trắng: không gửi được. Khi việc gửi thất bại, nội dung soạn vẫn còn. |
| FR-06 | Trang Đồng hành chỉ hiển thị tin của hội thoại đang ghép cho điện thoại. | Quét lời mời hợp lệ: thấy tin thuộc hội thoại đã ghép. Dùng lời mời không hợp lệ: không vào hội thoại. Sau khi ngắt ghép, điện thoại quay về màn hình ghép và không còn hiển thị các tin vừa xem. |
| FR-07 | Người nói phải được duyệt bản chép lời trước khi gửi. | Trên điện thoại đã ghép, thu rồi dừng: chữ xuất hiện ở ô sửa mà kiosk chưa có tin mới. Sửa một từ rồi gửi: kiosk hiển thị đúng bản sửa. Bỏ bản nháp hoặc thu không thành công: không tạo tin. |
| FR-08 | Quyền chia sẻ về máy chủ quản trị phải gắn với từng hội thoại, mặc định tắt. | Tạo hai hội thoại, chỉ bật chia sẻ cho một: khi đồng bộ, chỉ hội thoại được phép mới được gửi. Nếu tắt trước lần gửi lại, các thao tác đang chờ của hội thoại đó không được gửi trong khi quyền vẫn tắt. |

Cấu hình hiện tại có bước hiệu chỉnh sau khi chốt nếu đủ dữ liệu từ các đoạn nhận dạng: nhãn thay thế phải nằm trong ba ứng viên của chính đoạn đó và không ghi đè nhãn đã xác nhận. Đây là bước xử lý **trước** tạo câu, không phải cho phép ViT5 tự nhận dạng lại hình ảnh.

## Yêu cầu chất lượng và cách xác minh

| Mã | Điều cần bảo đảm hoặc đo | Phép đối chiếu |
|---|---|---|
| NFR-01 | Khi nối lại giao diện, lượt từ phiên cũ không được xuất hiện như tin mới của phiên hiện tại. | Khởi tạo giao diện từ ảnh chụp trạng thái có lượt cũ đã chốt, sau đó chốt một lượt mới: chỉ lượt mới được công bố. Phân biệt lịch sử người dùng chủ động mở với một lượt vừa nhận. |
| NFR-02 | Việc nhận lại cùng sự kiện chốt hoặc gửi lại sau lỗi không được nhân bản tin. | Cho giao diện nhận hai lần cùng mã phiên và mã lượt; thử lại sau khi mất phản hồi lưu. Đếm đúng một tin cho cặp mã đó trong hội thoại. |
| NFR-03 | Báo cáo chất lượng nhận dạng phải tách sai số của phiên chạy trực tiếp khỏi kết quả chạy lại. | Theo [Realtime Lite](../../docs/kiem-thu/realtime-lite/PROTOCOL.md), dùng cùng bản ghi và chuỗi tham chiếu cho hai cách chạy; ghép kết quả theo mã lượt, ghi cấu hình và nêu các lượt bị loại. Lượt ký đúng nhưng không có gloss vẫn là lượt hợp lệ. Đây là cách đo, chưa phải ngưỡng chất lượng đã đạt. |
| NFR-04 | Khi báo cáo thời gian chờ của người dùng, phải nêu rõ khoảng thời gian nào đã đo. | Trên cấu hình được ghi lại, đo riêng (a) từ lúc người ký kết thúc động tác cuối đến lúc **văn bản cuối** xuất hiện trên kiosk và (b) từ lúc nhấn gửi bản chép lời đến khi văn bản hiện trên kiosk. Dùng một nguồn thời gian hoặc video quan sát đồng thời, ghi số lượt và phân bố thời gian. Đây là phép đo đề xuất; thời gian chờ cấu hình, tốc độ khung hình hay thời gian chạy mô hình riêng lẻ không thay cho độ trễ đầu cuối. |

## Căn cứ và phần còn cần đo

- **Nhận dạng, chốt và biểu diễn lượt (FR-01–04, NFR-01–02):** [dịch vụ nhận dạng](../../slr-m2/deployment/m2/server.py), [quản lý lượt trên giao diện](../../stt-app/src/lib/useSignTurns.ts), [ngưỡng tạo câu](../../stt-app/src/lib/signTranslation.ts), [hiệu chỉnh và gọi bộ tạo câu](../../stt-app/src/server/signTranslation.ts), [lưu tin và xử lý dự phòng](../../stt-app/src/server/storage.ts). Các [ca kiểm thử giao diện](../../stt-app/tests/ui/sign-translation.spec.ts) mô tả cách thử chốt, mất phản hồi và dịch xong không theo thứ tự; chúng không thay cho thử camera, loa hoặc độ chính xác với người ký thật.
- **Câu trả lời và ghép điện thoại (FR-05–07):** [ô soạn tại kiosk](../../stt-app/src/components/Composer.tsx), [trang Đồng hành](../../stt-app/app/companion/page.tsx), [thu âm và sửa bản chép lời](../../stt-app/src/components/PhoneRecorder.tsx), [ca kiểm thử ứng dụng](../../stt-app/tests/ui/application.spec.ts). Phiên âm qua micro thật còn phụ thuộc quyền trình duyệt, đường truyền và dịch vụ tiếng nói.
- **Chia sẻ hội thoại (FR-08):** [xử lý dữ liệu cục bộ](../../stt-app/src/server/storage.ts) và [các ca kiểm thử đồng bộ](../../stt-app/tests/conversationSync.test.ts). Không lấy việc gửi được tin giữa điện thoại và kiosk làm bằng chứng rằng dữ liệu đã đồng bộ về máy chủ quản trị: đây là hai luồng khác nhau.
- **NFR-03–04:** chỉ công bố số liệu khi có lượt đo gắn với cấu hình, thời điểm và điều kiện thử. Bộ nhãn, danh sách câu thử hay tệp kiểm thử tự động đều không phải là số liệu nghiệm thu.

Các phép thử tương ứng với từng mã nằm trong [bảng nghiệm thu hai chiều giao tiếp](../04-test/REQUIREMENTS_VERIFICATION.md).
