# Thông tin học phần

- Tên học phần: `PBL6 - Đồ án chuyên ngành`
- Lớp học phần: `23Nh14`
- Tên đề tài: `Hệ thống Kiosk giao tiếp hai chiều Ngôn ngữ ký hiệu Việt Nam (VSL) ứng dụng Edge AI, Raspberry Pi 4 và IoT.`
- Thành viên:

| Họ tên | GitHub ID |
|---|---|
| `Nguyễn Hữu Minh Quân` | `Violetta147` |
| `Võ Hoàng Minh` | `hiMinhLaMinh` |
| `Hà Minh Khoa` | `HaMinhKhoa` |

# Hệ thống Kiosk giao tiếp Ngôn ngữ ký hiệu Việt Nam (PBL6)

Dự án xây dựng hệ thống Kiosk giao tiếp hai chiều giữa người khiếm thính và người nghe trên **Raspberry Pi 4**: nhận dạng **400 gloss VSL** thời gian thực (`M1 Segmenter + SL-GCN C1 INT8`), ghép câu tiếng Việt bằng **ViT5 ONNX**, phát âm thanh tiếng Việt qua **loa I2S MAX98357A**, đồng bộ trạng thái **LED RGB (`GPIO 17/27/22`)**, căn khung **Smart Camera (`GPIO 12/13`)**, quản trị dữ liệu hội thoại trên **Web Admin BI** và cập nhật mô hình từ xa có chữ ký số **Ed25519** qua **ThingsBoard**.

## Cài đặt

Yêu cầu **Python 3.11+**, **Node.js 22+** và các gói phụ thuộc cho từng phân hệ:

```powershell
# 1. Môi trường Python cho AI (slr-m2) và IoT / LED / ThingsBoard (iot)
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r slr-m2/deployment/m2/requirements-vision.txt
pip install -r iot/requirements.txt

# 2. Môi trường Node.js cho Kiosk & Web Admin (stt-app)
cd stt-app
npm ci
```

## Chạy chương trình

Chạy các lệnh sau từ thư mục gốc dự án (tùy theo nút thiết bị đang vận hành):

```powershell
# Nút 1 · Laptop Vision (MediaPipe Pose & Hands cho Pi)
python -m deployment.m2.vision_backend --host 0.0.0.0 --port 8767

# Nút 2 · Raspberry Pi 4: Dịch vụ nhận dạng ký hiệu & dịch ViT5
python -m deployment.m2.server --host 127.0.0.1 --port 8765 --mode pi-split

# Nút 2 · Raspberry Pi 4: Kiosk UI (mở tại http://127.0.0.1:3100)
cd stt-app
npm run dev

# Nút 2 · Raspberry Pi 4: Telemetry ThingsBoard + OTA Ed25519 + LED trạng thái
python -m iot.edge --folder device --vision http://127.0.0.1:8767 --kiosk-m2 http://127.0.0.1:8765
python -m iot.system_status

# Nút 3 · Homelab: Khởi chạy Web Admin BI + Funnel Gateway (Docker)
docker compose -f stt-app/compose.admin.yaml up -d --build
```

Toàn bộ tài liệu thiết kế, kiến trúc, kiểm thử, triển khai và vận hành theo vòng đời sản phẩm được tổng hợp duy nhất tại [`tai-lieu-thiet-ke-phan-mem/`](tai-lieu-thiet-ke-phan-mem/README.md).
