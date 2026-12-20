# Sơ đồ kết nối và truy cập Web Admin

## Sơ đồ kết nối

```mermaid
flowchart LR
    subgraph UserNet["Mạng người dùng · Wi-Fi quán cà phê"]
        Pi["Raspberry Pi · kiosk và app hội thoại"]
    end

    VPN["Internet · mạng riêng Tailscale"]

    subgraph Home["Cùng một máy · homelab"]
        Admin["Web Admin"]
        TB["ThingsBoard"]
        Store["Dịch vụ nhận và lưu hội thoại · đề xuất"]
    end

    Pi <-->|Kết nối riêng| VPN
    VPN <-->|Số liệu thiết bị và OTA mô hình| TB
    VPN <-->|Web Admin hỏi, Pi trả trạng thái M2 và Vision| Admin
    Admin -.->|Gửi yêu cầu đổi chu kỳ| TB
    TB -.->|Web Admin đọc trạng thái áp dụng| Admin
    VPN -.->|Pi gửi hội thoại đã được phép chia sẻ| Store
    Store -.->|Xác nhận đã lưu cho Pi| VPN
    Admin -.->|Đọc hội thoại đã nhận| Store
```

**Hình 1. Kiosk ở mạng người dùng kết nối qua Tailscale với các dịch vụ trên homelab.**

Đường liền là kết nối theo cấu hình hiện có. Pi và homelab có thể dùng hai Wi-Fi khác nhau. Pi kết nối qua Tailscale để gửi số liệu, nhận thông tin cập nhật mô hình và trả trạng thái M2/Vision cho Web Admin. Web Admin và ThingsBoard chạy trên cùng một homelab. Xem [luồng dữ liệu đang có](../../README.md#luồng-dữ-liệu-pi-và-homelab) và [cấu hình kết nối Pi](../../iot/ops/pi-lab.service).

Đường nét đứt là luồng đề xuất, chưa triển khai.

| Việc | Chiều đi |
| --- | --- |
| Quản trị viên đổi chu kỳ gửi. Mặc định là **5 phút**. | Web Admin → ThingsBoard → qua Tailscale → Pi. |
| Pi báo đã áp dụng chu kỳ. | Pi → qua Tailscale → ThingsBoard. Web Admin đọc trạng thái và hiển thị kết quả. |
| Pi gửi hội thoại người dùng đã cho phép chia sẻ. | Pi → qua Tailscale → dịch vụ nhận trên homelab. Dịch vụ xác nhận đã lưu cho Pi. Web Admin đọc bản đã nhận từ homelab. |

## Luồng đề xuất · chia sẻ và gửi hội thoại

```mermaid
sequenceDiagram
    actor User as Người dùng kiosk
    participant App as App hội thoại trên Pi
    participant Disk as Kho hội thoại và hàng chờ trên Pi
    participant Worker as Worker chạy riêng trên Pi
    participant Store as Dịch vụ lưu trên homelab
    participant Admin as Web Admin

    User->>App: Bật Chia sẻ dữ liệu của bạn với Signshift Labs
    App-->>User: Hiện dữ liệu chia sẻ, ai được xem và thời hạn lưu
    User->>App: Xác nhận
    User->>App: Gửi câu
    App->>Disk: Lưu câu và ghi việc cần gửi
    App-->>User: Báo đã lưu trên Pi
    Note over Worker: Chạy theo lịch, mặc định 5 phút
    Worker->>Disk: Đọc một lô việc chưa gửi
    Worker->>Store: Gửi qua Tailscale
    Store-->>Worker: Xác nhận đã lưu
    Worker->>Worker: Đánh dấu lô đã gửi
    Admin->>Store: Đọc hội thoại đã nhận
    Store-->>Admin: Trả danh sách và nội dung được chia sẻ
```

**Hình 2. Người dùng cho phép chia sẻ trên Pi, worker gửi ở nền và Web Admin đọc từ homelab.**

Công tắc chia sẻ mặc định tắt. Hàng chờ chỉ nhận dữ liệu thuộc phạm vi người dùng đã đồng ý chia sẻ. Worker chạy theo lịch, gửi từng lô nhỏ và giữ lại việc chưa được xác nhận để thử lại khi có mạng. Homelab dùng mã thay đổi để mỗi thao tác chỉ được ghi một lần, kể cả khi Pi gửi lại vì mất phản hồi. Cách xử lý bản đã chia sẻ khi người dùng tắt công tắc và thời hạn giữ dữ liệu vẫn chưa chốt. Xem [bảng thao tác và nhãn trên Web Admin](../../stt-app/app/admin/DESIGN.md#thao-tác-và-dữ-liệu-lưu).

### Ví dụ một câu mới

Phiên 17 đã bật chia sẻ. Người dùng gõ **“Tôi cần nước”** rồi bấm **Gửi**. App lưu câu vào tệp hội thoại trên Pi và ghi vào hàng chờ một việc **Thêm câu**. Đến lượt chạy, worker đọc tệp gốc, lấy câu mới cùng mã phiên, giờ gửi và nhãn **Bàn phím** rồi gửi về homelab. Khi homelab báo **Đã lưu**, Pi đánh dấu việc này đã gửi. Nếu mất mạng, câu vẫn nằm trong lịch sử trên Pi và việc gửi chờ lượt sau.

## Luồng đề xuất · đổi chu kỳ gửi từ xa

```mermaid
sequenceDiagram
    actor Operator as Quản trị viên
    participant Admin as Web Admin
    participant TB as ThingsBoard
    participant Pi as Raspberry Pi

    Operator->>Admin: Chọn chu kỳ mới và bấm Lưu
    Admin->>TB: Lưu chu kỳ yêu cầu
    Admin-->>Operator: Chờ Pi áp dụng
    Note over TB,Pi: Khi Pi có kết nối, Pi đọc cấu hình mới nhất qua Tailscale
    Pi->>TB: Đọc chu kỳ yêu cầu mới nhất
    TB-->>Pi: Trả giá trị cấu hình
    Pi->>Pi: Áp dụng cho lịch chạy worker
    Pi->>TB: Báo chu kỳ thực tế đã áp dụng
    Admin->>TB: Đọc trạng thái Pi báo về
    Admin-->>Operator: Hiện chu kỳ đang dùng và trạng thái Đã áp dụng
```

**Hình 3. ThingsBoard chuyển cấu hình và nhận phản hồi của Pi, còn Web Admin hiển thị kết quả.**

Khi Pi mất mạng, ThingsBoard giữ yêu cầu mới nhất và Web Admin hiện **Chờ Pi áp dụng**. Chu kỳ gửi chỉ điều khiển lịch chạy của worker. Quyền chia sẻ vẫn do công tắc trên Pi quyết định.

## Các đường vào Web Admin

Các host có đuôi `.example.invalid` là địa chỉ minh họa. Khi vận hành, thay bằng host thực tế do nhóm cung cấp.

Trong cấu hình thực tế, link team phục vụ tài khoản Người xem qua Internet (mẫu: `https://web-admin.example.invalid/admin`). Khi ở Wi-Fi nhà của homelab, dùng địa chỉ Web Admin trong mạng nhà (mẫu: `http://homelab-lan.example.invalid:3310/admin`). Quản trị viên ở ngoài nhà dùng đường SSH qua Tailscale bên dưới.

## Mở Web Admin riêng khi ở ngoài nhà

1. Kết nối Tailscale trên laptop. Mở Windows Terminal và chạy:

   ```powershell
   ssh -N -L 127.0.0.1:3310:127.0.0.1:3310 homelab-ssh.example.invalid
   ```

2. Giữ cửa sổ này mở và vào [Web Admin riêng](http://127.0.0.1:3310/admin) trên cùng laptop. Lệnh SSH chuyển yêu cầu từ cổng `3310` của laptop đến Web Admin trên homelab. Cửa sổ có thể đứng yên khi kết nối đang hoạt động.

## Đặt lại mật khẩu admin

1. Tại [Web Admin riêng](http://127.0.0.1:3310/admin), chọn **Quên mật khẩu?**, nhập tên tài khoản admin và bấm **Gửi liên kết qua Gmail**.
2. Mở thư từ hộp Gmail khôi phục đã gắn với tài khoản. Mở liên kết trên chính laptop đó khi cửa sổ SSH còn chạy. Liên kết dùng một lần trong 15 phút.
3. Đặt mật khẩu mới rồi đăng nhập lại trên Web Admin riêng. Link team chỉ hỗ trợ đặt lại mật khẩu cho tài khoản Người xem.
