# Kiến trúc của thiết bị giao tiếp hai chiều

Một người ký trước webcam; người đối diện đọc kết quả trên màn hình hoặc nghe qua loa. Khi trả lời, họ gõ trên thiết bị hoặc dùng điện thoại đã ghép để nói, sửa bản chép rồi gửi. Người ký đọc câu trả lời ngay trong cuộc hội thoại. Chiều về là **văn bản tiếng Việt**, không phải hoạt ảnh hay video dịch ngược sang ký hiệu.

## Phạm vi và ba nút xử lý

```mermaid
flowchart LR
    S["Người dùng ngôn ngữ ký hiệu"] -->|"Ký trước webcam"| Pi["Raspberry Pi 4 · thiết bị để bàn"]
    Pi -->|"Hiện câu trả lời"| S
    Pi -->|"Hiện chữ hoặc đọc qua loa"| N["Người đối thoại"]
    N -->|"Gõ trên màn hình"| Pi
    N -->|"Nói, sửa, gửi"| P["Điện thoại đã ghép"]
    P <-->|"Một cuộc hội thoại"| Pi
    Pi <-->|"Ảnh và đặc trưng; yêu cầu tạo câu"| L["Laptop · xử lý hình ảnh và tạo câu"]
    Pi -.->|"Hội thoại được phép chia sẻ"| H["Homelab · lưu bản đồng bộ cho Web Admin"]
    Pi -.->|"Âm thanh từ điện thoại, nếu dùng nhận dạng lời nói"| D["Deepgram"]
```

Pi là nơi người dùng bắt đầu phiên ký, lưu tin nhắn và đọc lại hội thoại. Laptop xử lý ảnh gửi từ Pi; khi được cấu hình, dịch vụ ViT5 trên laptop còn nhận chuỗi nhãn để tạo câu tiếng Việt. Homelab phục vụ vận hành, **không** nằm giữa webcam và màn hình. Điện thoại là giao diện của người tham gia, không thay thế máy xử lý hình ảnh.

## Từ khung hình đến tin nhắn

```mermaid
sequenceDiagram
    participant C as Webcam
    participant R as Pi · nhận dạng
    participant V as Laptop · Vision
    participant K as Pi · ứng dụng hội thoại
    participant T as Laptop · bộ tạo câu
    C->>R: Khung hình
    R->>V: Ảnh JPEG và thông tin khung
    V-->>R: Điểm tư thế từng khung để M1 xác định ranh giới
    R->>V: Yêu cầu đặc trưng của đoạn đã tách
    V-->>R: Chuỗi điểm mốc của đoạn
    R->>R: M2 phân loại đoạn thành một nhãn ký hiệu
    R-->>K: Nhãn vừa nhận để hiện ngay
    R-->>K: Lượt đã kết thúc, các nhãn theo thứ tự
    K->>K: Lưu một tin nhắn cho lượt ký
    opt Có ít nhất 4 nhãn
        K->>T: Yêu cầu tạo câu nếu đã cấu hình
        T-->>K: Câu tiếng Việt hoặc từ chối dịch
        K->>K: Cập nhật chính tin nhắn đã lưu; dùng quy tắc khi cần
    end
```

Một *gloss* là nhãn của một ký hiệu, không nhất thiết tương ứng với một từ trong câu tiếng Việt tự nhiên. M1 tìm điểm bắt đầu và kết thúc của **một đoạn ký**. M2 phân loại đoạn đó; nhiều đoạn liên tiếp mới tạo thành **một lượt hội thoại**. Vì vậy người dùng có thể thấy nhãn mới trên màn hình trước khi thấy cả câu. Hết lượt, ứng dụng lưu chuỗi nhãn; nhận dạng lượt sau không cần đợi ViT5 dịch xong lượt trước.

| Thành phần | Cấu hình được mô tả trong mã và hồ sơ triển khai |
|---|---|
| Vision trên laptop | Nhận ảnh JPEG từ Pi, chạy MediaPipe để lấy điểm mốc cơ thể và bàn tay. Pi nhận dữ liệu tư thế cho M1, sau đó lấy đặc trưng của từng đoạn cho M2. Kết nối Vision vẫn cần thiết khi bộ phân loại chạy trên Pi. |
| Bộ phân loại trên Pi | Lệnh khởi động gốc dùng 07b. Hồ sơ triển khai ghi nhận dịch vụ trên Pi đã được chuyển sang **C1 INT8**: hai nhánh Joint và Joint Motion chấm đặc trưng khớp và chuyển động khớp. Có thể quay lại 07b. Khi mô tả một buổi thử, ghi cấu hình thực từ `model_id` và `active_executor`; không suy mô hình đang chạy từ tên thư mục. |
| Bộ tạo câu | Với 1–3 gloss, ứng dụng giữ chuỗi nhãn. Từ 4 gloss, ứng dụng yêu cầu ViT5 nếu có cấu hình. Khi mô hình từ chối hoặc không phản hồi, bộ quy tắc chạy trên Pi; nếu không tạo được câu thay thế, chuỗi nhãn vẫn còn. |
| Lời đáp và âm thanh | Gõ trên Pi không cần micro. Với giọng nói, điện thoại xin quyền micro; Pi chuyển âm thanh cho Deepgram để lấy bản chép. Chỉ khi người dùng gửi, văn bản mới trở thành lời đáp. TTS ở chiều đọc tin nhắn, không tham gia nhận dạng ký hiệu. |

**Giới hạn bằng chứng.** Hồ sơ kích hoạt C1 xác nhận một cấu hình đã chạy trên Pi và một clip đối chứng. Kết quả đó không xác nhận cấu hình đang chạy hôm nay, độ chính xác hội thoại tự nhiên, hay độ trễ từ webcam đến màn hình. Cần phân biệt ba phép đo này khi viết báo cáo.

## Những chức năng không nằm trên đường nhận dạng

- **Căn góc camera:** công cụ thử pan/tilt được khởi chạy riêng **trước** khi ký. Nó nhả webcam cho dịch vụ nhận dạng rồi giữ góc trong khoảng quy định; đó không phải chế độ bám tay tự khởi động trong mỗi phiên.
- **Chia sẻ hội thoại:** hội thoại mới mặc định chỉ lưu trên Pi. Bật chia sẻ cho một phiên mới cho phép xếp dữ liệu phiên đó vào hàng chờ gửi về homelab; mất kết nối homelab không đồng nghĩa với mất câu đã lưu trên Pi.
- **ThingsBoard và OTA:** thuộc phần giám sát và thử cập nhật của mô-đun IoT. Một lần thử cập nhật thành công trên mô-đun này không chứng minh rằng dịch vụ nhận dạng chính đã đổi mô hình.

## Điểm đối chiếu

- [Xử lý đoạn ký trên Pi](../../slr-m2/deployment/m2/pipeline.py), [trao đổi dữ liệu với laptop](../../slr-m2/deployment/m2/remote_clients.py) và [dịch vụ Vision](../../slr-m2/deployment/m2/vision_backend.py).
- [Cấu hình gốc](../../slr-m2/deployment/m2/pi_start.sh) và [hồ sơ kích hoạt, đối chứng và phục hồi C1](../03-build/ai-m1-m2-vit5/C1_PAIR_README.md).
- [Ngưỡng tạo câu](../../stt-app/src/lib/signTranslation.ts), [lưu lượt và xử lý kết quả dịch](../../stt-app/src/server/storage.ts), [các bước kiểm thử camera](../03-build/iot-hardware/pi4-bench/SMART_CAMERA.md).
- [Thiết kế tương tác](DESIGN.md) mô tả những gì hai người thấy khi sử dụng thiết bị.
