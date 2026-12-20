# Thiết kế CONNECT (+): Hợp nhất Trạng thái Toàn Hệ thống Kiosk & Đèn LED RGB

## 1. Tổng quan kiến trúc

**CONNECT (+)** đặt một bộ tổng hợp trạng thái siêu nhẹ (`pbl6-status-led.service` — `iot/system_status.py`) làm **nguồn sự thật duy nhất (Single Source of Truth)** cho toàn bộ trạng thái vận hành trên Raspberry Pi 4, đồng bộ **đèn LED RGB vật lý** (`GPIO 17/27/22`) với **thanh trạng thái trên Header Kiosk** (`:3100`) mà **không sửa mã nguồn lõi nhận dạng `:8765` của Minh** và **không tranh quyền PWM servo / loa I2S**.

```mermaid
flowchart LR
  M2["M1/M2 SLR (:8765)\nrunning, draining, segmenter_state,\narms, queue_depth, last_error"] --> AGG
  PILAB["pi-lab OTA/Vision (:18766)\nvision_status, sw_state"] --> AGG
  CAM["Smart Camera (Khoa)\n/run/user/1000/pbl6-framing.json\nNO_POSE, MOVE_CLOSER, STEP_BACK,\nTRACK, CENTERED, LOCKED"] --> AGG
  KIOSK_ACT["Kiosk UI (:3100)\nrecording, translating ViT5,\nspeaking TTS, wsConnected"] --> AGG

  AGG["pbl6-status-led.service\niot/system_status.py\n(Priority Resolver 250ms)"]

  AGG -->|"GPIO 17(R) / 27(G) / 22(B)"| LED["Đèn LED RGB âm chung\n(6 màu phần cứng)"]
  AGG -->|"HTTP 127.0.0.1:18768\nGET /api/system-status"| UI["Kiosk Header Pill\nĐồng bộ màu & nhãn TV"]
```

---

## 2. Bảng ưu tiên hợp nhất (8 mức từ cao → thấp)

Tái sử dụng đúng 6 màu phần cứng trong `iot/pi4_bench/pi_bench.py` (`đỏ=1, xanh lá=2, vàng=3, xanh dương=4, tím=5, tắt=0`):

| Ưu tiên | Mã trạng thái | Điều kiện kích hoạt | Màu LED | Bitmask (R,G,B) | Kiểu đèn | Nhãn đồng bộ trên Kiosk |
|---:|---|---|---|---:|---|---|
| **1** | `ERROR` | M2 `:8765` mất kết nối, Vision `offline` khi đang bật phiên, M2 `last_error`, OTA `FAILED`, hoặc Smart Camera báo `ERROR`/`LIMIT` | **Đỏ** | `1` `(1,0,0)` | `blink_slow` (mất dịch vụ) / `solid` (lỗi nhẹ) | *Lỗi hệ thống* / *Mất kết nối máy nhận dạng* |
| **2** | `OTA_UPDATING` | `pi-lab` báo `sw_state` là `DOWNLOADING`, `DOWNLOADED`, `VERIFIED`, `UPDATING` | **Tím** | `5` `(1,0,1)` | `blink_slow` | *Đang cập nhật mô hình AI…* |
| **3** | `FRAMING` | Smart Camera đang căn khung (`TRACK`, `NO_POSE`, `MOVE_CLOSER`, `STEP_BACK`, `STAND_STILL`) trong TTL 5s | **Tím** | `5` `(1,0,1)` | `solid` (`TRACK`) / `blink_fast` (cần dịch người) | *Đang căn khung camera* (+ gợi ý khoảng cách) |
| **4** | `CAPTURING` | M1/M2 đang `CAPTURING` **hoặc** Kiosk đang ghi âm (`recording=true`) | **Xanh dương** | `4` `(0,0,1)` | `solid` | *Đang nhận ký hiệu* / *Đang nghe* |
| **5** | `PROCESSING` | M2 `END_PENDING` / `draining` / `queue_depth > 0`, **hoặc** Kiosk đang dịch ViT5 (`translating`) / phát loa (`speaking`) | **Xanh dương** | `4` `(0,0,1)` | `blink_fast` | *Đang xử lý* / *Đang đọc câu…* |
| **6** | `ALIGN_NEEDED` | Phiên ký đang chạy (`running=true`) nhưng `segmenter_state == UNKNOWN` | **Vàng** | `3` `(1,1,0)` | `solid` | *Đưa vai & 2 tay vào khung* |
| **7** | `READY` | Phiên ký đang chạy & `segmenter_state == READY`, **hoặc** Smart Camera vừa `CENTERED`/`LOCKED` | **Xanh lá** | `2` `(0,1,0)` | `solid` | *Sẵn sàng ký* |
| **8** | `IDLE` | Mọi dịch vụ khỏe mạnh, chưa mở phiên ký (`running=false`) | **Xanh lá / Tắt** | `2` hoặc `0` | `heartbeat` (mặc định) hoặc `off` | *Hệ thống sẵn sàng* |

---

## 3. Phân tách phần cứng GPIO trên Raspberry Pi 4 (Không xung đột)

| Cụm phần cứng | Chân BCM (Pin vật lý) | Chủ sở hữu | Chú thích |
|---|---|---|---|
| **Đèn LED RGB (âm chung)** | `GPIO 17` (11 - R), `GPIO 27` (13 - G), `GPIO 22` (15 - B) | `pbl6-status-led.service` | Mở qua `lgpio`, tự trả về `input` khi dừng |
| **Servo PAN / TILT** | `GPIO 12` (32 - PWM0_0), `GPIO 13` (33 - PWM0_1) | `smart_camera.py` | Hardware PWM `pwmchip0`, không đụng |
| **Loa I2S MAX98357A** | `GPIO 18` (12), `GPIO 19` (35), `GPIO 21` (40) | Kernel `max98357a` | Đã cấu hình trong `/boot/firmware/config.txt` |

---

## 4. Giao thức API & File nội bộ

- **HTTP nội bộ (`127.0.0.1:18768`):**
  - `GET /api/system-status` → trả JSON `{ available, state, ledColor, ledMask, ledPattern, label, detail, severity, sources, updatedAt }`.
  - `POST /api/kiosk-activity` → Kiosk gửi `{ recording, translating, speaking, wsConnected }` (TTL tự hết hạn **6s**, giới hạn body 4096 bytes).
- **Proxy Next.js (`stt-app/app/api/system-status/route.ts`):**
  - Chuyển tiếp tới `PBL6_SYSTEM_STATUS_URL` (mặc định `http://127.0.0.1:18768`, timeout 800ms).
  - Nếu `PBL6_ADMIN_ONLY === '1'` → trả `404`.
  - Nếu service LED chưa chạy → luôn trả HTTP `200` với `{ available: false }` (không bao giờ gây lỗi console).
- **File trạng thái Smart Camera:** `/run/user/1000/pbl6-framing.json` (`{ "state": "...", "ts": <epoch> }`, TTL **5s**, ghi atomic và tự xóa khi kết thúc).

---

## 5. Triển khai trên Pi & Quay lui tức thì (Rollback)

### Bật dịch vụ trên Pi
```bash
pinctrl get 12,13,17,18,19,21,22,27
mkdir -p ~/.config/systemd/user
cp ~/PBL6/iot/systemd/pbl6-status-led.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now pbl6-status-led.service
curl -s http://127.0.0.1:18768/api/system-status
pinctrl get 12,13,17,18,19,21,22,27
```

### Tắt & quay lui ngay lập tức
```bash
systemctl --user disable --now pbl6-status-led.service
pinctrl get 17,22,27   # Xác nhận các chân LED đã trả về chế độ input (ip)
```
