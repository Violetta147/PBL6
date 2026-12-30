# Mở Web Admin và Kiosk

## Vào Web Admin từ laptop

- **Dùng bình thường:** mở [Web Admin qua HTTPS](https://violetta-1.tail8e9e31.ts.net/admin) và đăng nhập.
- **Cần mở bản nội bộ:** kết nối Tailscale, rồi chạy lệnh sau trong PowerShell.

```powershell
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:13310:127.0.0.1:3310 violetta-ts
```

Giữ cửa sổ PowerShell mở và vào [Web Admin nội bộ](http://127.0.0.1:13310/admin). **13310 là cổng trên laptop, 3310 là cổng Web Admin trên homelab.** SSH nối hai cổng này. Cửa sổ lệnh đứng yên là bình thường. Nhấn `Ctrl+C` khi dùng xong.

## Vào ThingsBoard từ laptop

- Kết nối Tailscale, sau đó chạy file [iot/connect.cmd](../../iot/connect.cmd) (hoặc chạy lệnh bên dưới trong PowerShell):

```powershell
ssh -N -o BatchMode=yes -o ExitOnForwardFailure=yes -L 127.0.0.1:18080:127.0.0.1:18080 -L 127.0.0.1:11883:127.0.0.1:11883 violetta-ts
```

- Giữ cửa sổ mở và truy cập [ThingsBoard nội bộ](http://127.0.0.1:18080/home) (hoặc mở thẳng [Dashboard của Raspberry Pi](http://127.0.0.1:18080/dashboards/a1552990-f7aa-11f1-95a1-dbe4667af1df)).

## Theo dõi đồng bộ hội thoại và đổi chu kỳ từ xa

- Trên Web Admin, mục **Hội thoại** có 2 chế độ: **Danh sách** (tìm kiếm, lọc chủ đề/nguồn/ngày, mở chi tiết, xuất CSV) và **Thay đổi** (dòng sự kiện Tạo hội thoại / Thêm câu / Đổi tên / Xóa hội thoại từ Pi).
- Trên Pi, worker chạy tự động qua `pbl6-conversation-sync.timer` (mặc định **5 phút** sau lượt trước) qua tunnel `pbl6-sync-tunnel.service`. Kiểm tra nhanh trên Pi:

```bash
systemctl --user status pbl6-conversation-sync.timer pbl6-sync-tunnel.service --no-pager
```

- Để đổi chu kỳ đồng bộ từ xa (#16), mở Web Admin → **Thiết bị** → **Chu kỳ đồng bộ hội thoại**, chọn mốc thời gian và bấm **Lưu chu kỳ**. Khi Pi kết nối ThingsBoard, `pi-lab.service` áp dụng vào timer và báo trạng thái **Đã áp dụng**.

## Xem log trực tiếp khi demo cho giảng viên

- **Xem log Docker trên trình duyệt (Dozzle, chỉ-đọc):** nhấp đúp [iot/open-dozzle.cmd](../../iot/open-dozzle.cmd) (hoặc [iot/connect.cmd](../../iot/connect.cmd)) để mở [Dozzle](http://127.0.0.1:18081).
- **Xem log trực tiếp trên Pi (OTA + Kiosk/TTS + Sync):** nhấp đúp [iot/pi-logs.cmd](../../iot/pi-logs.cmd).
- **Mở nhanh 1 lần bấm từ terminal laptop:** chạy file [iot/demo-logs.cmd](../../iot/demo-logs.cmd) để xem ngay danh sách container Docker và log trực tiếp của Web Admin (`admin` + `team`) trên Homelab.
- **Hoặc chạy thủ công qua SSH:**
  - Log Web Admin & Funnel trên Homelab: `ssh violetta-ts "docker compose -p pbl6-admin logs -f --tail=40 admin team"`
  - Log ThingsBoard trên Homelab: `ssh violetta-ts "docker logs -f --tail=40 pbl6-thingsboard-thingsboard-1"`
  - Log đồng bộ hội thoại trên Pi: `ssh pi@100.77.246.124 "journalctl --user -u pbl6-conversation-sync.service -f -n 30"`
  - Log IoT / ThingsBoard trên Pi: `ssh pi@100.77.246.124 "journalctl --user -u pi-lab.service -f -n 30"`
- **Tạo nhanh hội thoại mẫu có nghĩa từ 400 gloss trên Pi (1 lần bấm):** chạy file [iot/demo-seed-pi.cmd](../../iot/demo-seed-pi.cmd) (mặc định tạo 3 phiên mới và tự đồng bộ ngay về Web Admin; có thể truyền số lượng qua tham số, ví dụ `iot\demo-seed-pi.cmd 5`).

## Mở Kiosk trên màn hình Pi

1. Bật Pi, đăng nhập desktop và mở [Kiosk](http://127.0.0.1:3100/) bằng trình duyệt **trên Pi**.
2. Nếu trang không mở và Pi dùng dịch vụ Kiosk `pbl6-ui`, chạy lệnh sau trong Terminal **trên Pi**, bằng tài khoản chạy Kiosk. Sau đó tải lại trang.

```bash
systemctl --user start pbl6-ui
```

## Khi không kết nối được

| Bạn thấy gì | Thử trước |
| --- | --- |
| PowerShell báo không tới được `violetta-ts` | Kiểm tra Tailscale đang kết nối. Chạy `tailscale ping violetta-1.tail8e9e31.ts.net`. Nếu alias SSH chưa được cấu hình, dùng link HTTPS ở trên. |
| PowerShell báo cổng `13310` đang được dùng | Dùng `13311` thay cho `13310` ở đầu lệnh và trong URL trên laptop. Giữ cổng homelab `3310`. |
| Trình duyệt trên Pi không mở được Kiosk | Chạy `systemctl --user status pbl6-ui --no-pager`. Nếu báo không có dịch vụ này, xem hướng dẫn Kiosk ở dưới để chọn đúng cách khởi động. |
| Kiosk mở nhưng nút ký báo mất kết nối | Trên Pi, chạy `curl -fsS --max-time 3 http://127.0.0.1:8765/api/health`. Nếu không có phản hồi, kiểm tra máy chủ nhận dạng trên Pi. Nếu có phản hồi, xem trạng thái Vision trên Kiosk và kiểm tra dịch vụ Vision trên máy đang chạy nó. |

## Chạy Vision Backend qua LAN & Cấu hình Demo `fixed15`

- **Cấu hình đã lưu bền trên Pi (`open-slr.nizGtQ`):**
  - Dịch vụ `pbl6-split-slr.service` và `pbl6-lite-kiosk.service` nạp cấu hình trong `~/.config/systemd/user/` (`zzz-lite-demo.conf`).
  - Tham số mặc định: **`pose-fps-limit 15`**, **`pose-max-in-flight 2`**, `MAX_AGE = 1,6 s`, `BURST = 0,35 s`, `JPEG 65`, `timeout trích đoạn 6 s`, lưới C1 25 Hz, nhận dạng mở (tắt ngân hàng 15 câu), xuất video FFV1 chạy nền sau khi C1 trả kết quả. Mốc quay lui `lite-ram-07fb2df` vẫn giữ nguyên trên Pi.
- **Chạy Vision Backend trên Laptop (hoặc máy backend khác khi bảo vệ):**
  - Mã Vision Backend (`vision_backend.py`, `classifier.py`, `m1/`, `extraction/`) trùng khớp với nhánh `main`. Chạy lệnh sau từ thư mục `slr-m2/`:

```powershell
python -B -u -X faulthandler -m deployment.m2.vision_backend --host <LAPTOP_IP> --port 8767 --no-fallback-classifier --crop-rescue
```

- **Lưu ý khi đổi máy backend hoặc đổi IP DHCP:** kiểm tra IP LAN hiện tại của máy chạy Vision, cập nhật `vision_backend_url` trên Pi (`http://<LAPTOP_IP>:8767`), rồi khởi động lại `pbl6-split-slr.service` và kiểm tra `curl -fsS http://<LAPTOP_IP>:8767/api/vision/health` từ Pi.

## Khi cần triển khai hoặc khôi phục

- [Triển khai Kiosk trên Pi](DEPLOY_PI.md)
- [Triển khai và kiểm tra máy chủ nhận dạng Pi/Vision](PI4_M22_RUNBOOK.md)
- [Triển khai Web Admin và vị trí bản sao lưu homelab](https://chatgpt.com/space/page_c3b8f28b670c8191ab642fc4f8866dad)
- **Tài liệu vận hành nội bộ (chỉ lưu riêng trên Homelab, không chứa trong repo):** `~/pbl6-ops/van-hanh-noi-bo.md` (xem nhanh qua `ssh violetta-ts "cat ~/pbl6-ops/van-hanh-noi-bo.md"`).
- **Sao lưu toàn bộ Homelab để chuyển sang máy dự phòng:** chạy `ssh violetta-ts "~/pbl6-ops/backup-server.sh"` để tạo file `~/pbl6-admin-backups/full-server-<timestamp>.tar.gz`.
- **Bật loa I2S MAX98357A trên Pi (nếu chưa bật):** thêm `dtparam=i2s=on` và `dtoverlay=max98357a` vào `/boot/firmware/config.txt` rồi `sudo reboot` (sau đó kiểm tra bằng `aplay -l`).
