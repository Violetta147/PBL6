# Thiết kế tương tác của thiết bị để bàn

Một lượt trao đổi chỉ hoàn tất khi người đối thoại hiểu kết quả và người ký đọc được lời đáp. Vì thế màn hình phân biệt ba thứ: **ký hiệu đang nhận**, **tin nhắn của lượt vừa chốt** và **bản chép còn chờ người nói gửi**. Hai mục sau không phải lúc nào cũng là một câu mới: kết quả dịch phải cập nhật đúng tin nhắn cũ, còn bản chép chưa gửi thì chưa được đưa vào hội thoại.

## Một lần trao đổi tại thiết bị

| Người dùng làm gì? | Họ nhìn hoặc nghe thấy gì? |
|---|---|
| Người ký bắt đầu nhận dạng trên Pi, đứng trong khung và buông hai tay. | Thiết bị phân biệt lúc chờ tư thế với lúc **Sẵn sàng ký**. Khi bắt đầu nhận động tác, màn hình nhắc giữ người và hai tay trong khung. |
| Người dùng ký lần lượt các ký hiệu. | Các nhãn vừa nhận hiện theo thứ tự trong vùng đang ký. Nhãn được trả về nhưng có độ tin cậy thấp được đánh dấu; đoạn bị bộ lọc từ chối không trở thành một nhãn chắc chắn. |
| Người ký nghỉ đủ lâu hoặc chọn **Kết thúc câu**. | Sau khi nhận xong các đoạn còn chờ, lượt ký trở thành một tin nhắn mang nhãn **Ký hiệu**. Nút kết thúc câu chỉ hiện khi đã có nhãn và tạm khóa khi vẫn đang nhận dạng. Kết thúc câu không đồng nghĩa với tắt camera. |
| Người đối thoại đọc tin nhắn hoặc nhấn **Đọc tin nhắn**. | Họ có thể đọc chữ mà không bật loa. Tin ngắn giữ nguyên thứ tự các nhãn. Với tin cần tạo câu, trạng thái **Đang dịch…** gắn vào chính tin đó; dịch xong không tạo thêm một lượt mới. |
| Người đối thoại nhập lời đáp rồi nhấn **Gửi** trên Pi. | Câu trả lời xuất hiện bằng chữ trong cùng hội thoại. Không bắt buộc phải ghép điện thoại để trả lời. |

```mermaid
stateDiagram-v2
    [*] --> Dung
    state "Camera đã dừng" as Dung
    state "Chờ tư thế" as Cho
    state "Sẵn sàng ký" as SanSang
    state "Đang nhận ký hiệu" as Nhan
    state "Chờ xác nhận hết đoạn" as XacNhan
    Dung --> Cho: Bắt đầu phiên
    Cho --> SanSang: Nhận được tư thế bắt đầu
    SanSang --> Nhan: Phát hiện động tác ký
    Nhan --> XacNhan: Phát hiện nghỉ
    XacNhan --> Nhan: Chuyển động tiếp tục trước khi chốt
    XacNhan --> SanSang: Đã chốt đoạn
    Nhan --> Cho: Mất dấu và đoạn bị hủy
    SanSang --> Dung: Kết thúc phiên và xử lý nốt phần còn chờ
```

*Sơ đồ tóm lược một chu kỳ thu nhận; mốc chốt đoạn thuộc M1, không phải mốc chốt cả câu.* Khi không muốn ký tiếp, người dùng chọn **Kết thúc phiên ký**. Trong lúc thiết bị xử lý các đoạn còn lại, màn hình báo **Đang hoàn tất**.

## Trả lời bằng giọng nói

Người dùng mở **Ghép điện thoại** trên Pi rồi quét mã QR. Trên trang **Đồng hành**, họ xem tin nhắn mới nhất, hoặc chuyển sang **Lịch sử** để xem lại hội thoại được ghép. Không cần đưa điện thoại cho người đứng trước webcam.

```mermaid
flowchart LR
    G["Đã ghép đúng hội thoại"] --> M["Chạm để nói"]
    M --> Q{"Được dùng micro?"}
    Q -->|"Không"| F["Không có bản ghi để gửi; có thể gõ trên Pi"]
    Q -->|"Có"| R["Thu âm rồi bấm Dừng thu"]
    R --> T{"Có bản chép?"}
    T -->|"Không"| E["Hiện thông báo; người dùng có thể thu lại"]
    T -->|"Có"| S["Đọc và sửa bản chép trên điện thoại"]
    S --> U["Gửi tin nhắn"]
    U --> K["Người ký đọc lời đáp trên Pi"]
```

Điện thoại cần trang hỗ trợ micro trong ngữ cảnh bảo mật. Trên kết nối không phù hợp, giao diện nhắc mở qua HTTPS thay vì hiện nút thu. Ghép điện thoại chỉ cho phép tham gia cuộc hội thoại được mời; **không** đồng nghĩa với bật chia sẻ phiên lên Web Admin.

## Các tình huống cần kiểm thử trên thiết bị

| Thiết lập và thao tác | Điều quan sát để chấp nhận |
|---|---|
| Dùng một lượt có ba nhãn, rồi một lượt có bốn nhãn. | Lượt thứ nhất hiện chuỗi nhãn. Lượt thứ hai đi qua bước tạo câu; khi có kết quả, số tin nhắn không tăng thêm vì bản dịch. |
| Với một lượt đủ bốn nhãn, thử khi dịch vụ ViT5 không khả dụng. | Vẫn đọc được nội dung. Thẻ tin nhắn thông báo dùng quy tắc thay thế, không để trạng thái **Đang dịch…** mãi. |
| Trong khi ký, để tay ra ngoài khung đến khi hệ thống báo mất dấu. | Khi đoạn bị loại vì mất dấu, giao diện đề nghị giữ hai tay trong khung và ký lại; không lấy việc camera còn bật làm bằng chứng rằng đoạn đã được nhận. |
| Ghép điện thoại, thu một câu rồi dừng nhưng **chưa gửi**; sau đó sửa một từ và gửi. | Trước khi gửi, bản chép chỉ để duyệt trên điện thoại. Sau khi gửi, Pi hiện nội dung đã sửa trong đúng hội thoại. |
| Dùng lại một lời mời đã được sử dụng hoặc hết hạn. | Điện thoại yêu cầu ghép lại. Nó không tự chuyển sang một hội thoại khác. |

Đây là các tiêu chí để chạy thử, không phải kết quả nghiệm thu. Việc thẻ hiện đúng trạng thái không chứng minh rằng mô hình đã nhận đúng nghĩa câu ký.

**Đối chiếu:** [Trạng thái và thông báo ký lại](../../stt-app/src/lib/slrClient.ts) · [Thẻ lượt đang ký](../../stt-app/src/components/SentenceSigningCard.tsx) · [Lưu lượt và nhận kết quả dịch](../../stt-app/src/lib/useSignTurns.ts) · [Thẻ tin nhắn](../../stt-app/src/components/MessageCard.tsx) · [Trang Đồng hành](../../stt-app/app/companion/page.tsx) · [Thu, sửa và gửi lời nói](../../stt-app/src/components/PhoneRecorder.tsx). Phần giao diện riêng cho người vận hành nằm trong [Thiết kế Web Admin](DESIGN_WEB_ADMIN.md).
