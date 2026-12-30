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
