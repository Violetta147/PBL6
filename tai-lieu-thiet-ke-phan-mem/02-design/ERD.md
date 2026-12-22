# Hội thoại được lưu ở đâu?

Một phiên camera ghi nhận động tác; một lượt ký gom các ký hiệu thành một câu; còn hội thoại lưu phần trao đổi giữa hai người. Ba khái niệm này không dùng chung mã. Dừng camera không xóa hội thoại. Ghép điện thoại cũng không tự bật chia sẻ với Homelab.

## Tại thiết bị: dữ liệu lồng trong JSON

`conversations.json` chứa hai danh sách (`conversations`, `messages`) và có thể có thêm hàng đợi `sync`. Hình sau mô tả **quan hệ logic**, không phải các bảng có khóa ngoại. Khi ứng dụng ghi dữ liệu, nó ghi vào tệp tạm rồi đổi tên tệp.

```mermaid
erDiagram
    CONVERSATION ||--|{ MESSAGE : "gồm"
    MESSAGE ||--o{ SIGN_GLOSS : "lưu chuỗi ký hiệu"
    SIGN_GLOSS ||--o{ CANDIDATE : "có tối đa ba ứng viên"
    MESSAGE ||--o| SIGN_TURN : "đánh dấu lượt ký"
    MESSAGE ||--o| SIGN_SENTENCE : "ghi câu và nguồn"
    OUTBOX ||--o{ PENDING_CHANGE : "xếp theo sequence"
```

| Đối tượng | Dữ liệu và ý nghĩa |
|---|---|
| Hội thoại | `id`, `title`, `createdAt`, `updatedAt`, `messageCount`, `sharingEnabled`. Lượt đầu tiên tạo hội thoại cùng tin nhắn đầu. Hội thoại mới không chia sẻ; bản ghi cũ thiếu cờ cũng không được coi là đã đồng ý. |
| Tin nhắn | `id`, `conversationId`, `text`, `createdAt`, `sources`. Nguồn là danh sách gồm các giá trị `voice`, `keyboard`, `sign`, `external`; đây không phải danh tính người nói. |
| Kết quả ký | Mỗi gloss ghi mã đoạn, mã lượt, nhãn gốc, nhãn đang chọn, trạng thái và danh sách ứng viên. Nếu có, `signSentence` giữ chuỗi gloss nguồn, câu tạo ra, tên mô hình, mã yêu cầu và thời điểm xác nhận nếu đã xác nhận. Có câu tạo ra không đồng nghĩa với người ký đã xác nhận. |
| Lượt ký | Khóa logic `session:utteranceId` trong `signTurn.key` ngăn một lượt được lưu hai lần khi giao diện nhận lại sự kiện. Dưới bốn gloss, ứng dụng giữ văn bản ghép nhãn (`literal`); từ bốn gloss, lượt có thể chờ tạo câu (`pending`). Trạng thái cuối phân biệt `translated`, `abstain` và `unavailable`. |
| Hàng đợi gửi | `sync.stream` phân biệt các luồng; `sequence` đánh số thao tác trong luồng. Mỗi phần tử `pending` giữ loại thao tác, mã hội thoại, thời điểm và thông tin cần tra lại. `queued` ghi số tin nhắn và tiêu đề đã xếp của từng hội thoại; **đã xếp không có nghĩa là đã nhận**. |

## Tại Homelab: các bảng thật trong SQLite

`received-conversations.sqlite` chỉ phản ánh những thay đổi đầu nhận đã chấp nhận. Sơ đồ chỉ vẽ **khóa ngoại được SQLite khai báo**. `change_events` và `receipts` có thể đối chiếu theo bộ khóa ở bảng bên dưới, nhưng không có ràng buộc khóa ngoại giữa chúng.

```mermaid
erDiagram
    conversations ||--o{ messages : "messages.conversation tham chiếu row_id"
    conversations {
        integer row_id PK
        text device
        text stream
        text source_id
        text title
        integer deleted
    }
    messages {
        integer conversation FK
        text source_id
        text text
        text sources
    }
    receipts {
        text device
        text stream
        integer sequence
        text digest
    }
    change_events {
        integer id PK
        text device
        text stream
        integer sequence
        text kind
        text changed_at
        text received_at
    }
```

| Bảng | Khóa và cách dùng |
|---|---|
| `conversations` | Khóa chính `row_id`; bộ `(device, stream, source_id)` là duy nhất. `source_id` là mã ở Pi, khác với `row_id` mà giao diện Homelab dùng để tra cứu. |
| `messages` | Khóa chính ghép `(conversation, source_id)`; `conversation` tham chiếu `row_id`. Đầu nhận lưu văn bản, thời điểm và danh sách nguồn dạng chuỗi JSON. Nó **không** lưu ứng viên, khung hình, âm thanh hoặc toàn bộ đối tượng tin nhắn của Pi vào bảng này. |
| `receipts` | Khóa chính ghép `(device, stream, sequence)`. Dấu kiểm của nội dung thao tác đã chuẩn hóa giúp phân biệt gửi lại bản cũ với hai nội dung khác nhau có cùng số thứ tự. |
| `change_events` | Khóa chính `id`; bộ `(device, stream, sequence)` duy nhất. Nhật ký ghi loại thay đổi, tham chiếu hội thoại, tiêu đề, danh sách nguồn, thời điểm thay đổi và thời điểm nhận. Không dùng nhật ký thay cho nội dung tin nhắn. |

Cơ sở dữ liệu `admin.sqlite` phục vụ tài khoản, phiên đăng nhập, nhật ký quản trị, số liệu thiết bị và cảnh báo. Nó tách biệt với lịch sử hội thoại nhận từ Pi; người tham gia hội thoại không cần một hàng trong bảng tài khoản quản trị.

## Chia sẻ, rút quyền và xóa khác nhau thế nào?

1. Bật chia sẻ cho một hội thoại cho phép xếp các tin đã có và các thay đổi về sau. Gặp lượt ký đang `pending`, bộ xếp hàng dừng ở lượt đó để không gửi bản nháp hoặc đảo thứ tự.
2. Trước khi gửi, tiến trình đồng bộ kiểm tra lại cờ chia sẻ trên bản dữ liệu nó đọc. Tắt chia sẻ làm các thao tác chưa gửi của hội thoại tạm ngừng; bật lại có thể dùng lại số thứ tự cũ. Tắt chia sẻ **không thu hồi** bản đã tới Homelab.
3. Đầu nhận xử lý theo từng thao tác, không gộp cả lô thành một giao dịch. Chỉ `saved` và `duplicate` là xác nhận thành công. Pi ghi các số thứ tự đã được xác nhận vào `conversation-sync-ack.json`; HTTP 200 riêng lẻ chưa cho biết cả lô đã thành công.
4. Khi người dùng xóa, Pi bỏ hội thoại và tin nhắn cục bộ. Chỉ hội thoại đang cho chia sẻ, có hàng đợi phù hợp, mới sinh thao tác xóa được phép gửi. Khi nhận thao tác xóa, Homelab bỏ tin nhắn, xóa tiêu đề của **bản hội thoại hiện tại** và giữ dấu đã xóa. Biên nhận và các sự kiện cũ vẫn có thể còn; đây không phải cam kết xóa sạch mọi dấu vết.

**Đối chiếu mã nguồn:** [kiểu dữ liệu](../../stt-app/src/contracts.ts), [lưu và xếp hàng ở Pi](../../stt-app/src/server/storage.ts), [tiến trình gửi](../../stt-app/scripts/conversation-sync.mjs), [lược đồ và giao dịch đầu nhận](../../stt-app/src/server/receivedConversations.ts), [kho quản trị](../../stt-app/src/server/admin.ts).
