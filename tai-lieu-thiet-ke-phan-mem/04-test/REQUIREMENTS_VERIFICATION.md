# Nghiệm thu hai chiều giao tiếp

Câu hỏi chính là: **người ký truyền được ý của mình và đọc được lời đáp của người đối diện hay chưa?** Việc mô hình phân loại đúng một đoạn, Web Admin nhận bản ghi hoặc loa phát được âm thanh không đủ để trả lời câu hỏi này.

Bảng nối từng [yêu cầu trong đặc tả](../01-plan/SPEC.md) với ca kiểm thử trong mã và phép thử còn phải làm trên thiết bị. Có ca kiểm thử **không có nghĩa** ca đó đã đạt ở phiên bản đang nghiệm thu. Khi thử, ghi phiên bản phần mềm, cấu hình Pi/Vision, thiết bị phát âm thanh và mã lượt thử; không dùng tên thật thay cho mã người tham gia.

| Yêu cầu | Ca kiểm thử trong kho mã | Điều cần quan sát khi nghiệm thu |
|---|---|---|
| FR-01 · Theo dõi lượt đang ký | [Trạng thái nhận dạng](../../stt-app/tests/slr-integration.test.ts), [xử lý mất dấu tay](../../slr-m2/deployment/m1/test_segmenter.py) | Ký một mẫu rồi đưa tay ra ngoài khung. Ghi trạng thái và nhãn xuất hiện: mất dấu không đồng nghĩa với đã kết thúc một ký hiệu. |
| FR-02 · Chốt lượt | [Chốt thủ công và khi nghỉ](../../stt-app/tests/ui/application.spec.ts) mô phỏng sự kiện nhận dạng. | Ký hai lượt liên tiếp, có nghỉ giữa lượt và dừng ngắn giữa câu. Đối chiếu số tin, ranh giới và thứ tự nhãn với ý định của người ký; ghi riêng lỗi chốt sớm và lỗi gộp lượt. |
| FR-03 · Hiển thị lời ký thành văn bản | [Lượt ngắn và hồi đáp không theo thứ tự](../../stt-app/tests/ui/sign-translation.spec.ts), [câu theo quy tắc khi bộ dịch không trả kết quả](../../stt-app/tests/ui/application.spec.ts). | Dùng một lượt 3 nhãn và một lượt 4 nhãn. Lượt ngắn giữ nguyên nhãn; lượt dài mới thử ViT5. Khi bộ dịch không sẵn sàng, vẫn phải đọc được nội dung đúng lượt. Chấm riêng đúng nhãn và đúng nghĩa câu. |
| FR-04 · Đọc thành tiếng | [Tuyến tạo âm thanh](../../stt-app/tests/tts.test.ts) kiểm tra phản hồi của dịch vụ, không đo loa. | Bật rồi tắt chức năng đọc ở hai lượt khác nhau. Ghi bản tin trên màn hình và câu thực sự nghe được, kể cả trường hợp chỉ hiển thị mà không có tiếng. |
| FR-05 · Trả lời bằng bàn phím | [Soạn, gửi và giữ bản nháp khi lỗi](../../stt-app/tests/ui/application.spec.ts). | Người đối diện nhập câu trả lời; người ký đọc được đúng câu trong cùng hội thoại. Nếu gửi chưa thành công, nội dung không được hiện như một tin đã gửi. |
| FR-06 · Ghép và ngắt điện thoại | [Ghép QR, thu hồi quyền và xem tin](../../stt-app/tests/ui/application.spec.ts). | Ghép một điện thoại, đọc tin mới trên đó rồi ngắt ghép. Mở hội thoại khác; điện thoại cũ không được nhận tin của khách sau. |
| FR-07 · Đáp lời qua điện thoại | [Ghi âm, duyệt, gửi tới kiosk](../../stt-app/tests/ui/application.spec.ts); [phản hồi phiên âm giả lập](../../stt-app/tests/backend.test.ts). | Nói một câu, sửa một từ trong bản chép rồi gửi. Ghi rõ kiosk nhận **câu sau khi sửa**; một bản chép chưa gửi không được coi là lời đáp. |
| FR-08 · Chia sẻ theo hội thoại | [Đồng ý chia sẻ, thu hồi và gửi lại](../../stt-app/tests/conversationSync.test.ts). | Tạo hai hội thoại thử, chỉ cho phép chia sẻ một hội thoại. Cả hai có lịch sử tại kiosk nhưng chỉ nội dung được cho phép mới đến Homelab. |

## Bốn thuộc tính cần đo hoặc đối chiếu

- **NFR-01 · Không lẫn phiên.** Bắt đầu phiên mới sau một lượt đã kết thúc; giữ lịch sử của phiên cũ nhưng không thêm lại tin cũ như lượt mới. [Ca dừng và nhận lại sự kiện](../../stt-app/tests/ui/sign-translation.spec.ts) và [ca đổi hội thoại](../../stt-app/tests/ui/application.spec.ts) cho phép kiểm tra hai tình huống riêng này.
- **NFR-02 · Không nhân đôi.** Phân biệt nhận lặp sự kiện nhận dạng tại kiosk với gửi lại bản ghi khi mất biên nhận đồng bộ. Cả hai trường hợp đều cần đếm số tin sau lần thử lại: một lượt chỉ có một tin. [Phía kiosk](../../stt-app/tests/ui/sign-translation.spec.ts) · [Phía nhận đồng bộ](../../stt-app/tests/conversationSync.test.ts).
- **NFR-03 · Chất lượng nhận dạng.** Mỗi lượt ký có một chuỗi nhãn tham chiếu. So sánh đầu ra trực tiếp và đầu ra xử lý lại **chính bản ghi đó** với cùng tham chiếu; không coi đầu ra ngoại tuyến mặc nhiên là đáp án đúng. Đếm nhãn bị thêm, thiếu và thay nhầm, cùng số nhãn tham chiếu; tách trường hợp không ký nhưng có kết quả. Ghi rõ số người, số lượt, bộ nhãn và cấu hình để người đọc biết phạm vi của con số.
- **NFR-04 · Thời gian chờ của người dùng.** Với chiều ký, ghi mốc kết thúc động tác, thời điểm xuất hiện tin hoàn chỉnh và thời điểm bắt đầu có tiếng nếu bật đọc. Với chiều đáp, đo từ lúc bấm gửi đến lúc kiosk hiện tin; thời gian chờ phiên âm trước khi gửi là số đo riêng. Dùng cùng một đồng hồ hoặc video có sự đồng ý để đánh dấu hai đầu. Báo số lượt hợp lệ, trung vị và khoảng biến thiên. [Phép đo trích điểm mốc](M2_POSE_BENCHMARK.md) chỉ giải thích một chặng, không thay phép đo đầu cuối.

**Biên bản tối thiểu:** mã yêu cầu, mã lượt, đầu vào dự kiến, kết quả quan sát, đạt/chưa đạt/chưa thử và bằng chứng tương ứng. Chưa có ngưỡng được nhóm duyệt thì công bố số đo, không tự kết luận “đạt thời gian thực” hoặc “độ chính xác cao”.
