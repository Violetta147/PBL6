# Chạy Vision LAN cho kiosk Lite

Nhánh này dùng mã Vision tại `49452266`, từ lượt thử camera với kiosk `fixed15`. C1 tiếp tục chạy trên Pi. Trên Pi giữ trần Pose **15 FPS**, **2 frame in-flight** và tắt bộ chấm 15 câu.

## Trên máy chạy Vision

Từ thư mục `slr-m2`, dùng môi trường riêng với Python 3.11. Đây là các phiên bản chính đã dùng trên laptop Windows trong lượt thử. Chạy lệnh cài trong môi trường đó.

```sh
python -m pip install mediapipe==0.10.21 opencv-contrib-python==4.11.0.86 numpy==1.26.4 protobuf==4.25.9 torch==2.5.1 onnxruntime==1.32.0 fastapi==0.115.6 uvicorn==0.34.0 httpx==0.28.1 websockets==14.2
```

Thay `IP_LAN_CUA_MAY_VISION` bằng địa chỉ IPv4 của máy đang chạy Vision.

```sh
python -B -u -X faulthandler -m deployment.m2.vision_backend --host IP_LAN_CUA_MAY_VISION --port 8767 --no-fallback-classifier --crop-rescue
```

## Trên Pi

Cho Pi và máy Vision vào cùng LAN. Đặt `--vision-url` của dịch vụ `pbl6-split-slr` thành `http://IP_LAN_CUA_MAY_VISION:8767`. Giữ các tham số còn lại của `fixed15`. Kiểm tra từ Pi trước khi bật camera.

```sh
curl -fsS http://IP_LAN_CUA_MAY_VISION:8767/api/vision/health
```

Phản hồi cần có `status: ok` và `role: vision_backend`. Ký thử L01 rồi xem gloss raw. Tốc độ thực tế còn phụ thuộc máy Vision và mạng LAN. Các thử nghiệm C1 96 bước và ROI riêng cho tay đang ký nằm ngoài cấu hình này.

## Nút đổi máy Vision trên Windows

Mở [Doi Vision va tu chon FPS.cmd](../../../slr-m2/deployment/m2/vision-profile-windows/Doi%20Vision%20va%20tu%20chon%20FPS.cmd) khi Vision đã chạy và kiosk đang rảnh. Windows cần Python 3 trong PATH và OpenSSH đã kết nối được tới Pi. Nhập IP Pi, IP Vision và tên cho môi trường. Lần đầu, nếu Pi chưa có clip hiệu chuẩn, trỏ tới clip L02 có động tác ký. Công cụ đo FPS từ Pi rồi nạp lại dịch vụ nhận dạng. Cùng tên môi trường và địa chỉ Vision thì dùng lại kết quả đã lưu.

Pi lưu các hồ sơ trong `~/.pbl6/vision-profiles.json`. Drop-in `~/.config/systemd/user/pbl6-split-slr.service.d/zzzz-vision-profile.conf` lưu hồ sơ đang áp dụng qua reboot. Có thể kiểm tra bằng `systemctl --user show pbl6-split-slr.service -p ExecStart`.

Bản này dành cho dịch vụ fixed15 đã cài trên Pi. Bộ đo dùng tốc độ xử lý Pose và tuổi khung để chọn FPS. Độ đúng gloss raw cần kiểm tra bằng một lượt ký hoặc replay sau khi đổi máy.
