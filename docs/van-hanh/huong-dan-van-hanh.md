# Mở Web Admin và Kiosk

## Vào Web Admin từ laptop

- **Dùng bình thường:** mở [Web Admin qua HTTPS](https://violetta-1.tail8e9e31.ts.net/admin) và đăng nhập.
- **Cần mở bản nội bộ:** kết nối Tailscale, rồi chạy lệnh sau trong PowerShell.

```powershell
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:13310:127.0.0.1:3310 violetta-ts
```

Giữ cửa sổ PowerShell mở và vào [Web Admin nội bộ](http://127.0.0.1:13310/admin). **13310 là cổng trên laptop, 3310 là cổng Web Admin trên homelab.** SSH nối hai cổng này. Cửa sổ lệnh đứng yên là bình thường. Nhấn `Ctrl+C` khi dùng xong.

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

## Khi cần triển khai hoặc khôi phục

- [Triển khai Kiosk trên Pi](../../stt-app/DEPLOY_PI.md)
- [Triển khai và kiểm tra máy chủ nhận dạng Pi/Vision](../../slr-m2/deployment/m2/PI4_M22_RUNBOOK.md)
- [Triển khai Web Admin và vị trí bản sao lưu homelab](https://chatgpt.com/space/page_c3b8f28b670c8191ab642fc4f8866dad)
