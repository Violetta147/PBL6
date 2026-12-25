# Phạm vi sản phẩm

**Đề tài:** Thiết bị để bàn hỗ trợ giao tiếp hai chiều sử dụng ngôn ngữ ký hiệu Việt Nam.

## Cuộc trao đổi tại quầy

Một người đến quầy dùng ký hiệu để hỏi, nhưng nhân viên không biết ngôn ngữ ký hiệu Việt Nam (VSL). Ngay cả khi nhân viên hiểu câu hỏi nhờ bản dịch, cuộc trao đổi vẫn chưa xong: người vừa ký còn phải đọc được câu trả lời. Đó là lý do thiết bị có hai chiều giao tiếp, không phải hai bộ dịch ký hiệu.

| Ai cần làm gì? | Thiết bị hỗ trợ thế nào? |
|---|---|
| Người dùng VSL muốn người đối diện hiểu câu mình vừa ký. | Camera thu động tác. Thiết bị hiển thị các nhãn ký hiệu đã nhận dạng, sau đó đưa kết quả của lượt ký vào hội thoại dưới dạng chữ. Nếu bật đọc tự động và có đầu ra âm thanh, người đối diện còn có thể nghe câu đó. |
| Người không dùng VSL muốn trả lời để người vừa ký đọc được. | Người trả lời gõ trực tiếp trên màn hình thiết bị, hoặc nói qua điện thoại đã ghép, xem lại bản chép lời rồi gửi. Cả hai cách đều đưa **văn bản tiếng Việt** vào cùng hội thoại; không có bước dựng video hay nhân vật 3D ký lại câu trả lời. |

Trong tài liệu này, *gloss* là nhãn dùng để ghi lại một ký hiệu mà hệ thống nhận dạng, không phải lúc nào cũng là một từ đơn trong tiếng Việt. Một lượt có thể chỉ hiển thị chuỗi nhãn; không phải lượt nào cũng được viết lại thành câu.

## Giới hạn của nguyên mẫu

Phạm vi nhận dạng là bộ 400 nhãn của mô hình, không phải toàn bộ VSL. Con số 400 mô tả tập nhãn, không phải số ký hiệu đã được thử thành công tại quầy. Ở cấu hình phân tách, camera và giao diện ở Raspberry Pi; máy chạy Vision trên mạng cục bộ trích xuất các điểm mốc cơ thể và bàn tay. Không thể lấy buổi trình diễn với cấu hình này làm bằng chứng rằng Pi tự chạy toàn bộ quá trình khi mất kết nối với máy Vision.

Việc gõ câu trả lời không đòi hỏi điện thoại. Nếu chọn nói qua điện thoại, trình duyệt phải dùng được micro và dịch vụ nhận dạng tiếng nói phải khả dụng. Web Admin dùng để xem dữ liệu hội thoại được phép chia sẻ; giám sát thiết bị và cập nhật từ xa phục vụ người vận hành, không phải các bước mà hai người tại quầy phải thực hiện.

## Khi nào có thể nói thiết bị phục vụ được cuộc trao đổi?

Trong một lượt thử, cần đối chiếu được ba điều: người dùng định ký gì, phía bên kia thực sự đọc hoặc nghe được gì, và câu trả lời có về đúng hội thoại để người vừa ký đọc hay không. Một bản trình diễn có thể minh họa trọn vòng trao đổi; muốn kết luận về độ chính xác hoặc thời gian chờ phải có số đo và điều kiện thử tương ứng.

Xem [luồng nghiệp vụ](BUSINESS_FLOWS.md) để theo một cuộc trao đổi từ đầu đến cuối, [đặc tả](SPEC.md) để biết từng điều kiện nghiệm thu, và [quy trình Realtime Lite](../../docs/kiem-thu/realtime-lite/PROTOCOL.md) để đánh giá riêng chiều nhận dạng ký hiệu.
