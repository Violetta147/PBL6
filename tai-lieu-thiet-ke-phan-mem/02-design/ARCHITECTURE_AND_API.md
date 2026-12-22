# 02 · DESIGN — Kiến trúc Hệ thống, Dữ liệu & Hợp đồng API

## 1. Kiến trúc tổng thể hiện tại (3 nút xử lý)

```mermaid
flowchart LR
  subgraph PI["Raspberry Pi 4B (Kiosk & Phần cứng)"]
    CAM["Webcam USB + Smart Camera\n(PWM GPIO 12/13)"]
    M2["pbl6-split-slr (:8765)\nM1 Segmenter + C1 INT8 + ViT5"]
    KIOSK["stt-app Kiosk (:3100)\nUI cảm ứng + TTS Piper/Edge"]
    SPK["Loa I2S MAX98357A\n(GPIO 18/19/21)"]
    PILAB["pi-lab (:18766)\nThingsBoard MQTT + OTA Ed25519"]
    LED["pbl6-status-led (:18768)\nCONNECT (+) LED GPIO 17/27/22"]
    SYNC["pbl6-conversation-sync\nTimer + SSH Tunnel"]
    M2 -->|WebSocket| KIOSK
    KIOSK -->|Audio| SPK
    M2 --> LED
    PILAB --> LED
    KIOSK <--> LED
  end

  subgraph LAP["Laptop (Vision MediaPipe)"]
    VIS["vision_backend (:8767)\nMediaPipe Pose + Hands"]
  end

  subgraph HL["Homelab Server (Docker)"]
    ADM["pbl6-admin-admin-1 (:3310)\nWeb Admin BI + SQLite"]
    TEAM["pbl6-admin-team-1 (:3311)\nTailscale Funnel Gateway"]
    TB["ThingsBoard (:18080)\nTelemetry + OTA Packages"]
    DOZ["Dozzle (:18081)\nRead-only Docker Logs"]
    TEAM -->|Proxy an toàn| ADM
  end

  CAM -->|"Frames / Landmarks"| VIS
  VIS -->|"8 khớp & xương ~100KB"| M2
  SYNC -->|"Loopback nội bộ :3310"| ADM
  PILAB <-->|"MQTT + HTTP OTA"| TB
```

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
