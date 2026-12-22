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
        Store["Dịch vụ nhận và lưu hội thoại"]
    end

    Pi <-->|Kết nối riêng| VPN
    VPN <-->|Số liệu thiết bị, OTA và chu kỳ đồng bộ| TB
    VPN <-->|Web Admin hỏi 18766 -> đọc 8765/8767| Admin
    Admin <-->|Đổi & đọc trạng thái chu kỳ đồng bộ| TB
    VPN <-->|Pi gửi hội thoại đã chia sẻ & nhận biên nhận| Store
    Admin <-->|Đọc danh sách & lịch sử thay đổi| Store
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

Sau khi triển khai bản cập nhật #45, Quản trị viên dùng một URL Funnel HTTPS (mẫu: `https://web-admin.example.invalid/admin`). Web Admin kiểm tra phiên quản trị viên ở máy chủ. Mỗi người kích hoạt tài khoản riêng qua lời mời email. Khi ở Wi-Fi nhà của homelab, vẫn dùng được địa chỉ nội bộ (mẫu: `http://homelab-lan.example.invalid:3310/admin`).

## Đường SSH dự phòng vào Web Admin

1. Kết nối Tailscale trên laptop. Mở Windows Terminal và chạy:

   ```powershell
   ssh -N -L 127.0.0.1:3310:127.0.0.1:3310 homelab-ssh.example.invalid
   ```

2. Giữ cửa sổ này mở và vào [Web Admin riêng](http://127.0.0.1:3310/admin) trên cùng laptop. Lệnh SSH chuyển yêu cầu từ cổng `3310` của laptop đến Web Admin trên homelab. Cửa sổ có thể đứng yên khi kết nối đang hoạt động.

## Đặt lại mật khẩu admin

1. Trên Web Admin qua Funnel, chọn **Quên mật khẩu?**, nhập tên tài khoản và bấm **Gửi liên kết qua Gmail**.
2. Mở thư trong Gmail đã gắn với tài khoản. Liên kết qua Funnel dùng một lần trong 15 phút. Nếu gửi yêu cầu bằng đường SSH dự phòng với tài khoản admin, mở liên kết trên laptop đang giữ tunnel.
3. Đặt mật khẩu mới rồi đăng nhập lại.

## Cập nhật Web Admin trên homelab sau khi được duyệt

Bản đóng gói chứa cây `stt-app/` từ `6fcb60e` và bản sửa #45. Chép gói lên homelab và giải nén vào thư mục phát hành riêng, chẳng hạn `$HOME/pbl6-admin-funnel-release`. Lệnh dưới đây giữ nguyên `.env`, dự án Compose và volume hiện có. Sao lưu khi hai dịch vụ đã dừng để SQLite và WAL nhất quán.

```bash
(
  set -euo pipefail
  umask 077
  current="$HOME/pbl6-admin-preview"
  release="$HOME/pbl6-admin-funnel-release/stt-app"
  compose=(docker compose -p pbl6-admin --env-file "$current/.env" -f "$release/compose.admin.yaml")
  "${compose[@]}" config --format json | python3 -c '
import json, sys
admin = json.load(sys.stdin)["services"]["admin"]["environment"]
if admin.get("PBL6_CONVERSATION_SYNC_TOKEN"):
    sys.exit("Dừng: đầu nhận đồng bộ đang có token.")
'

  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  backup="$HOME/pbl6-admin-backups/$stamp"
  mkdir -p "$backup"
  printf 'Mốc sao lưu và rollback: %s\n' "$stamp"
  volume=$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Name}}{{end}}{{end}}' pbl6-admin-admin-1)
  test "$volume" = pbl6-admin_history
  old_admin=$(docker inspect --format '{{.Image}}' pbl6-admin-admin-1)
  old_team=$(docker inspect --format '{{.Image}}' pbl6-admin-team-1)
  docker image tag "$old_admin" "pbl6-admin:rollback-admin-$stamp"
  docker image tag "$old_team" "pbl6-admin:rollback-team-$stamp"
  "${compose[@]}" build admin
  "${compose[@]}" stop team admin
  if ! docker run --rm --user 0:0 --network none -v "$volume:/data:ro" --entrypoint tar "$old_admin" -czf - -C /data . > "$backup/history.tar.gz" ||
     ! tar -tzf "$backup/history.tar.gz" >/dev/null; then
    docker start pbl6-admin-admin-1 pbl6-admin-team-1
    exit 1
  fi
  "${compose[@]}" up -d --force-recreate --wait admin team
  curl -fsS http://127.0.0.1:3310/api/health
)
```

Sau khi lên bản, kiểm tra đăng nhập tài khoản quản trị trên cùng URL HTTPS, xác nhận biểu tượng trang và giữ đầu nhận đồng bộ tắt.

Nếu bản mới không lên hoặc kiểm tra HTTPS thất bại, dùng lại mốc đã in để khôi phục hai image cũ với volume hiện có.

```bash
stamp='THAY_BANG_MOC_DA_IN'
current="$HOME/pbl6-admin-preview"
docker compose -p pbl6-admin --env-file "$current/.env" \
  -f "$current/compose.admin.yaml" -f - up -d --no-build --force-recreate --wait admin team <<EOF
services:
  admin:
    image: pbl6-admin:rollback-admin-$stamp
  team:
    image: pbl6-admin:rollback-team-$stamp
EOF
```

## Đối chiếu trạng thái Vision và M2

Homelab đọc trạng thái Pi qua monitor `pi-lab.service` ở cổng `18766`. `iot/edge.py` đọc chỉ-đọc (read-only) trạng thái nhận dạng từ `http://127.0.0.1:8765/api/state` (dịch vụ Kiosk SLR) và kiểm tra sức khỏe Vision từ `http://127.0.0.1:8767/api/vision/health`, sau đó trả về trường `vision_status` cùng thông số M2 cho `stt-app/app/api/admin/overview/route.ts`. Cách tách cổng này giúp theo dõi chính xác trên Web Admin mà không can thiệp vào dịch vụ nhận dạng đang chạy ở cổng `8765`.
