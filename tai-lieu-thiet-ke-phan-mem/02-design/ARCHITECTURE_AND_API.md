# 02 · DESIGN — Kiến trúc Hệ thống, Dữ liệu & Hợp đồng API

## 1. Kiến trúc tổng thể hiện tại (3 nút xử lý · Cập nhật 30/12/2026)

```mermaid
flowchart LR
  subgraph PI["Raspberry Pi 4B (Kiosk, M1, C1 & Phần cứng)"]
    CAM["Webcam USB ~25 FPS + Smart Camera\n(PWM GPIO 12/13)"]
    ADMIT["PoseRateLimit (15 FPS) +\nPoseBacklog (MAX_AGE=1.6s, BURST=0.35s, in_flight=2)"]
    M2["pbl6-split-slr (:8765)\nM1 PhaseSegmenter + C1 INT8 (400 gloss) + ViT5 + FFV1 nền"]
    KIOSK["stt-app Kiosk (:3100)\nUI cảm ứng + TTS Piper/Edge"]
    SPK["Loa I2S MAX98357A\n(GPIO 18/19/21)"]
    PILAB["pi-lab (:18766)\nThingsBoard MQTT + OTA Ed25519"]
    LED["pbl6-status-led (:18768)\nCONNECT (+) LED GPIO 17/27/22"]
    SYNC["pbl6-conversation-sync\nTimer + SSH Tunnel"]
    CAM --> ADMIT
    M2 -->|WebSocket| KIOSK
    KIOSK -->|Audio| SPK
    M2 --> LED
    PILAB --> LED
    KIOSK <--> LED
  end

  subgraph LAP["Laptop (Vision Backend :8767)"]
    VIS["MediaPipe Pose || Hands + TCN front_dtw_v1\n+ RAM Buffer 20s + crop-rescue (timeout 6s)"]
  end

  subgraph HL["Homelab Server (Docker)"]
    ADM["pbl6-admin-admin-1 (:3310)\nWeb Admin BI + SQLite"]
    TEAM["pbl6-admin-team-1 (:3311)\nTailscale Funnel Gateway"]
    TB["ThingsBoard (:18080)\nTelemetry + OTA Packages"]
    DOZ["Dozzle (:18081)\nRead-only Docker Logs"]
    TEAM -->|Proxy an toàn| ADM
  end

  ADMIT -->|"1) WebSocket JPEG 65 (15 FPS)"| VIS
  VIS -->|"8 khớp Pose + pha [ts, phase]"| M2
  M2 -->|"2) HTTP extract-segment + NPZ (25 Hz)"| VIS
  SYNC -->|"Loopback nội bộ :3310"| ADM
  PILAB <-->|"MQTT + HTTP OTA"| TB
```

### Phân chia trách nhiệm chạy thực tế (bản nhận dạng mở `fixed15`)
- **Raspberry Pi 4B (`open-slr.nizGtQ`):**
  - Camera vẫn thu ~25 FPS; `PoseRateLimit` chọn tối đa **15 FPS** và `PoseBacklog` (`MAX_AGE = 1,6 s`, `BURST = 0,35 s`, `in_flight = 2`, `JPEG 65`) gửi khung qua WebSocket sang Laptop.
  - **M1 (`PhaseSegmenter`):** nhận chuỗi pha `[timestamp, phase]` từ TCN trên Laptop trả về để chốt điểm đầu/cuối mỗi đoạn ký.
  - **C1 (`c1_joint.onnx` + `c1_joint_motion.onnx` INT8):** chạy trực tiếp trên Pi (lưới 25 Hz `nearest_25fps`, gộp `1,0 : 0,5`, 400 gloss mở, tắt bộ chấm 15 câu `lite_sentence.py`).
  - **Ghi hình:** giữ khung gốc trong RAM và xuất FFV1 ở luồng nền sau khi C1 trả kết quả (không làm treo màn hình khi bấm kết thúc).
  - **Kiosk:** cổng `:3100` cho hội thoại chính (`pbl6-ui`); cổng `:3102` là giao diện Đối chiếu chạy độc lập khi bật riêng.
- **Laptop (`vision_backend` tại `:8767`):**
  - Chạy **MediaPipe Pose || Hands** + **TCN `front_dtw_v1`** cho từng khung ảnh nhận qua WebSocket, trả tọa độ Pose + pha về Pi và lưu tạm ảnh vào bộ đệm RAM 20 giây.
  - Khi nhận `POST /api/vision/extract-segment` (timeout lần đầu **6 s**, lần thử lại 3 s), trích đoạn từ bộ đệm RAM và chạy `--crop-rescue` (vùng thân trên `upper_body_crop`) nếu thỏa điều kiện thiếu tay.

## 2. Lưu trữ dữ liệu & Bảo mật (Data & Security)
- **Pi 4 (`~/.local/share/pbl6-stt/`):** Lưu hội thoại cục bộ và trạng thái đồng bộ; chỉ đẩy lên Homelab những phiên được bật `sharingEnabled = true`.
- **Homelab SQLite (`/data/received-conversations.sqlite`):** Lưu `conversations`, `messages`, `receipts` (chống trùng theo `clientRequestId` / `seq`), `change_events`, tài khoản `admin`, cảnh báo thiết bị và nhật ký vận hành.
- **Ranh giới bảo mật:**
  - **Tailscale Funnel (`https://violetta-1.tail8e9e31.ts.net/admin`)** đi qua `pbl6-admin-team-1` (`teamGateway.mjs`): chỉ cho phép `GET /admin`, `GET /api/admin/overview`, `POST /api/admin`, **chặn cứng `POST /api/admin/conversation-sync` (`403`)**.
  - **OTA Model (`.p6m`):** `64 byte chữ ký Ed25519 + payload`; Pi chỉ giữ `public_key` trong `device.json`, kiểm SHA-256 → xác minh chữ ký → chạy thử clip chuẩn `014159` ra `"Dài"` trước khi kích hoạt.

## 3. Phân bổ chân GPIO trên Raspberry Pi 4

| Cụm | Chân BCM | Chức năng |
|---|---|---|
| **Servo Pan/Tilt** | `GPIO 12`, `GPIO 13` | PWM0_0 / PWM0_1 điều khiển góc camera (`smart_camera.py`) |
| **Đèn LED RGB** | `GPIO 17` (R), `GPIO 27` (G), `GPIO 22` (B) | Báo 8 trạng thái hợp nhất `CONNECT (+)` (`system_status.py`) |
| **Loa I2S MAX98357A** | `GPIO 18` (BCLK), `GPIO 19` (LRC), `GPIO 21` (DIN) | Phát âm thanh tiếng Việt (`dtparam=i2s=on`, `dtoverlay=max98357a`) |

## 4. Hợp đồng 2 lượt trao đổi LAN & chi tiết mô hình
- **Lượt 1 (WebSocket streaming):** Pi gửi JPEG 65 + `seq` + `timestamp` + cờ dò tay; Vision trả `pose`, `visibility`, `pose_seconds`, `seq` và các cặp `[timestamp, phase]`.
- **Lượt 2 (HTTP `POST /api/vision/extract-segment`):** Pi gửi `session_id`, `start`, `end`, `target_seq`; Vision trả NPZ chứa XY, mặt nạ theo dõi và `timestamps` kèm header `X-Vision-Meta`.
- Xem chi tiết kiến trúc TCN M1, SL-GCN C1, tiền xử lý 28 nút × 8 kênh, bộ lọc từ chối và mã băm ONNX tại [MO_HINH_M1_C1.md](MO_HINH_M1_C1.md).
