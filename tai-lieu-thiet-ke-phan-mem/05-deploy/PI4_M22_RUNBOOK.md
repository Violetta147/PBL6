# M2.2 Deployment Runbook — LAN Vision Backend ↔ Raspberry Pi 4B Edge

## Pi 4B với VSL360 và fixed15

Chạy từ `slr-m2/`. Dùng Python 3.11, gói AUTO20 đã kiểm tra và một thư mục
phát hành mới. Giữ nguyên thư mục mô hình 07b để tra 400 mã từ của giao diện
và âm thanh. VSL360 chỉ đổi chỉ số sang mã 07b sau khi xếp hạng.

```bash
python deployment/m2/c1_pair/stage_release.py --vsl360 --auto20-source "$AUTO20_ZIP" --out "$RELEASE/release"
```

Bỏ `--vsl360` để đóng gói C1 INT8 400 lớp. Chép `release/` và
`slr-m2/deployment/{m1,m2}` cùng phiên bản sang Pi. Trong thư mục
`$RELEASE/slr-m2` trên Pi, liên kết `models` tới thư mục mô hình hiện có.
Kiểm tra gói và chạy mẫu trước khi chuyển dịch vụ.

```bash
(cd ../release && sha256sum -c SHA256SUMS)
python ../release/serve_c1_pair.py --resample-25 --check "$SAMPLE_014159_NPZ"
```

Kết quả mẫu phải là Dài, mã 95. Trên Mac, chạy hai tiến trình riêng
từ `slr-m2/` và chuyển tiếp hai cổng loopback qua SSH tới Pi.

```bash
python -m deployment.m2.vision_backend --host 127.0.0.1 --port 8767 --no-fallback-classifier --crop-rescue --diagnostics
python deployment/translation/correct_only.py
```

Mở http://127.0.0.1:8767/diagnostics trên Mac. Đặt
`PBL6_TRANSLATION_PORT=8770` cho giao diện có hỗ trợ `/correct`.
B0 chỉ thay từ nếu vượt ngưỡng đã lưu và ít nhất một luồng cho điểm
ứng viên cao hơn từ đứng đầu. Dùng lại logits của hai luồng.

Khi giao diện ở IDLE và đã ghi xong phiên trước, dùng cấu hình ghi đè
riêng cho `pbl6-split-slr.service` với thư mục làm việc `$RELEASE/slr-m2`
và lệnh sau (dùng đường dẫn tuyệt đối trong systemd).

```bash
python ../release/serve_c1_pair.py --resample-25 --vision-url http://127.0.0.1:8767 --pose-max-in-flight 2 --measure-pose --pose-fps-limit 15
```

Camera thu 25 hình/giây, gửi tối đa 15 hình/giây. Khi đặt
`PBL6_TRIAL_RECORDING_DIR`, phiên camera lưu FFV1, mốc thời gian,
`.attempt.csv` và `.segments.csv` nếu có đoạn. Chỉ bật ghi hình khi được
đồng ý. Giữ các tệp này ngoài Git. Kiểm tra `/api/health` trên cổng 8765
có `c1-vsl360-selective-int8`, `pi_local` và `front_dtw_v1`. Để quay lại,
di chuyển tệp ghi đè mới ra khỏi thư mục dịch vụ, chạy
`systemctl --user daemon-reload` rồi `systemctl --user restart pbl6-split-slr`.
Kiểm tra lại địa chỉ Vision của cấu hình cũ.

Sau khi xử lý hết các đoạn, dịch vụ giải phóng bộ đệm khung hình. Trên Linux
có glibc, dịch vụ gọi `malloc_trim(0)` sau khi xuất video (kể cả khi lỗi)
hoặc ngay sau khi xử lý xong nếu không ghi hình. Giới hạn ghi 2 GiB vẫn áp dụng.

Theo dõi các dòng `SLR_MEMORY` trong đầu ra dịch vụ theo `session_id`.
So sánh `start`, `drained`, `before_trim` và `cleanup`. Đơn vị KiB gồm RSS
và swap của tiến trình, RAM khả dụng và swap đã dùng của hệ thống.
Trên Pi dùng cấu hình ghi nhật ký vào thư mục runtime, chạy
`grep SLR_MEMORY "$XDG_RUNTIME_DIR/pbl6-open.log" | tail -12`.

## Bản thử nghiệm C1 INT8 trên máy phát triển

Launcher `serve_c1_pair.py` trong gói bàn giao AUTO20 mặc định bật `front_dtw_v1`
(epoch 14), phục hồi theo dõi và từ chối dự đoán. Phần này mô tả bản thử trên Mac.

Từ thư mục gốc `PBL6_Revamped`, chạy một trong các lệnh sau. Hai dịch vụ chỉ lắng
nghe trên loopback của Mac. Không cần khởi động `start-demo.sh` hay kết nối với Pi.

```bash
bash deployment/start-local-c1.sh --smoke
bash deployment/start-local-c1.sh
bash deployment/start-local-c1.sh --native-fps
C1_LOCAL_PORT=18775 bash deployment/start-local-c1.sh
C1_LOCAL_PORT=18785 bash deployment/start-local-c1.sh
bash deployment/start-local-c1.sh --arms-only
bash deployment/start-local-c1.sh --legacy
```

`--smoke` kiểm tra khởi động rồi dừng cả hai dịch vụ. Với các lệnh còn lại, mở
[trang SLR](http://127.0.0.1:18765) và bật camera. Buông tay tới READY, ký, rồi
trở về tư thế nghỉ và chờ kết quả trước khi dừng. Ctrl+C dừng cả hai dịch vụ.
`--arms-only` dùng quy tắc cánh tay với hai bộ lọc. `--legacy` dùng C1 cũ.
Mặc định và với `--arms-only`, launcher cục bộ truyền `--resample-25` cho C1.
Sau khi kiểm tra chất lượng trên các khung gốc và sửa các khoảng mất ngắn, C1
chọn khung gần nhất mỗi 40 ms tính từ khung đầu, giữ nguyên các mặt nạ của
khung đã chọn và đánh số lại trước khi tính joint và joint-motion. Không kéo
dài qua mốc cuối. `--native-fps` giữ TCN và hai bộ lọc, bỏ bước lấy mẫu lại.
Xem `model.c1_resampling` (`nearest_25fps` hoặc `native`) tại `/api/health`.
Mỗi kết quả trong `/api/state` có `source_frames` gốc và khi lấy mẫu lại có
`quality.resampled_frames` (tối đa 150). Đặt `C1_LOCAL_PORT` nếu cổng cũ đang
bận. Cổng Vision bằng cổng SLR cộng 2.

Ba tùy chọn dưới camera có thể thay đổi ngay trong phiên. Ban đầu cả ba đều tắt.

- **Giới hạn Pose FPS** giữ khung đầu tiên trong mỗi khoảng 1/20, 1/15 hoặc
  1/10 giây. Tốc độ xử lý thực tế có thể thấp hơn. Camera vẫn chạy bình thường.
- **Trễ ngẫu nhiên** thêm thời gian chờ đều trong khoảng 0–60 hoặc 0–160 ms
  trước khi gửi từng khung tới Vision. Khung chờ cũ có thể bị thay thế khi
  camera chạy nhanh hơn. Giữ nguyên thời điểm thu hình.
- **Mất dấu mỗi 3 giây** ẩn cả pose và hai tay trong 80, 240 hoặc 640 ms,
  bắt đầu ở giây 1, 4, 7… của phiên. Bộ đếm ghi số khung giả lập mất dấu từ
  lần đổi cài đặt gần nhất. Số khung thực tế phụ thuộc thời điểm lấy mẫu.

Hai tùy chọn cuối dùng với TCN. Nên đổi giữa hai ký hiệu để dễ so sánh.

Dưới khung camera, Camera FPS là tốc độ thu hình và Pose FPS là tốc độ xử lý
pose thực tế trong phiên. Chỉ số trước → sau lấy mẫu cập nhật khi có kết quả
cho từng đoạn. Dấu gạch ngang bên phải cho biết chưa chạy lấy mẫu lại, ví dụ
khi bộ lọc loại đoạn do mất dấu tay. Mỗi gloss cũng giữ số khung của đoạn đó.

Vision trên cổng 18767 chỉ chạy TCN khi WebSocket yêu cầu `segmenter=front_dtw_v1`.
Mỗi kết nối giữ lịch sử riêng, chạy Pose và Hands mỗi khung, chuẩn hóa theo vai
từng khung rồi lấy mẫu gần nhất theo đồng hồ 25 Hz. Đồ thị ONNX và mã tính 56
đặc trưng nằm trong `deployment/m1/front_dtw_v1/`. Lệnh xuất lại từ gốc dự án là
`python training/segmenter/export_live.py "$RUN" deployment/pbl6-vsl-gloss-sentence-flow/slr-m2/deployment/m1/front_dtw_v1`.
`RUN` phải chứa `best.pt`, `auto20.py` và `tcn.py` của đúng lần huấn luyện.

Khi cả hai đầu khoảng trống có đủ điểm vai, khuỷu và cổ tay, TCN cho phép
lấy mẫu gần nhất tối đa 2,75 lần trung vị của 9 khoảng thời gian trước đó,
giới hạn trong 150–300 ms. Mã -2 báo khoảng giao khung quá dài, -1 báo mất
điểm. Sau khi đã đạt READY, M1 giữ trạng thái qua gián đoạn dưới 500 ms.
Khoảng mất dấu trên 150 ms vẫn xóa bằng chứng bắt đầu và kết thúc đang chờ.
Mất dấu 500 ms vẫn hủy đoạn đang ghi. C1 luôn kiểm tra trên khung thực.

M1 đọc pha trễ 5 khung (200 ms), dùng thời điểm gốc để cắt đoạn. Cần thấy SIGN
và nghỉ ổn định 350 ms. Giữ cả PREPARE, SIGN, RETRACT, tối đa 300 ms trước
và 200 ms sau chuyển động. C1 vẫn chuẩn hóa trên toàn đoạn. Không tách hai từ
liên tiếp khi chưa về REST. Mất kết nối hoặc thiếu pha không tạo dự đoán dự phòng.
Mã Vision và máy chủ SLR phải cùng hỗ trợ giao thức này.

Chạy từ thư mục `slr-m2` với biến `C1_RELEASE` trỏ tới bản thử chứa launcher, hai tệp
ONNX, nhãn và adapter. Lệnh kiểm tra không khởi động máy chủ.

```bash
python "$C1_RELEASE/serve_c1_pair.py" --check outputs/sample_014159_landmarks.npz
python -m pytest -q -rs deployment/m1/test_segmenter.py deployment/m2/test_reliability.py deployment/m2/test_front_dtw.py
```

Mẫu 014159 cần trả về Dài (95). Dùng `--legacy` với launcher để đối chiếu C1 cũ.
Máy chủ 07b thông thường vẫn dùng chính sách tách đoạn ban đầu.

- Khi mất pose tối đa 150 ms giữa hai lần quan sát, M1 tạm dừng đếm thời gian.
  TCN có thể dùng cổ tay từ Hands khi Pose mất cổ tay. Với `--arms-only`, nếu
  đang bắt đầu ký, cần thấy lại cùng tay hoạt động. Khoảng mất dài hơn làm mất
  xác nhận bắt đầu hoặc kết thúc. Khi mất theo dõi tới 500 ms, đoạn đang ghi bị hủy.
- Sau khi đóng đoạn, chỉ tính tay hoạt động có cổ tay và ít nhất 11/21 điểm quan sát
  được, loại điểm nội suy và liên kết mơ hồ. Cần ít nhất ba khung có bằng chứng.
  Không thay dữ liệu đầu vào, cấu hình tách đoạn hay trọng số C1.
- Mỗi đoạn đủ điều kiện chạy một lần mỗi luồng. Từ chối khi điểm cao nhất dưới 0,50
  hoặc chênh lệch hai điểm đầu dưới 0,15. Yêu cầu ít nhất 0,80 khi độ phủ tay dưới
  35%, khoảng trống vượt 500 ms hoặc hai luồng chọn nhãn khác nhau và cùng đạt 0,60.
  Các điểm softmax chưa được hiệu chuẩn trên webcam.
- WebSocket phát `segment_rejected` với `segment.reason`, `quality` và `timing`.
  Xem lại trong `incomplete_events` của `/api/state` với `status=rejected`.
  Đoạn bị từ chối không tạo `gloss_result`, không được đưa vào câu, dịch hoặc đọc.
  Giao diện bỏ qua cử động nền và đề nghị ký lại khi mất theo dõi hoặc dự đoán mơ hồ.
  Nhánh dự phòng chạy bộ phân loại khác trên Vision không sử dụng bộ lọc C1.

> **Hướng dẫn tổng hợp cho đồng đội (Clone, Firewall, SSH, TightVNC, Launch):** Xem [HANDOFF_TEAMMATE_M2_PI.md](../../../HANDOFF_TEAMMATE_M2_PI.md).

Kiến trúc phân tải **1A** sau Bước 5:
- **Laptop / Server LAN (`vision_backend.py`, `:8767`)** chạy MediaPipe cho luồng pose và trả landmark chuẩn hóa cho Pi. Laptop có thể chạy SL-GCN khi bật chuyển dự phòng.
- **Raspberry Pi 4B** đọc USB webcam, chạy bộ phân đoạn M1 và mặc định suy luận toàn bộ bằng SL-GCN 07b. Pi phục vụ SLR ở cổng `8765`, giao diện và `/companion` ở cổng `3100`, cùng TTS offline và WayVNC.

---

## 0. Khôi phục nhanh 1 lệnh sau khi flash lại thẻ SD / chạy hàng ngày (Khuyên dùng)

Nếu vừa flash lại OS cho Pi, dùng 3 script tự động (`deploy_to_pi.ps1`, `pi_bootstrap.sh`, `pi_start.sh`) để đồng bộ mã nguồn, cài `uv` + `torch==2.3.1` + Node 22 ARM64 và tự xóa file tạm:

```powershell
# 0. Xóa host key cũ nếu vừa flash lại OS (chỉ chạy 1 lần)
ssh-keygen -R pi.local
ssh-keygen -R <PI_IP>

# 1. Đẩy toàn bộ code + TTS + stt-app standalone và cài môi trường lên Pi (thêm -SetupKey nếu muốn nạp public key)
cd "<PBL6>\slr-m2"
powershell -ExecutionPolicy Bypass -File .\deployment\m2\deploy_to_pi.ps1 -PiHost <PI_IP>
```

*(Nếu Pi đã bootstrap sẵn và chỉ cập nhật code/UI/script hàng ngày, thêm `-FastSync` — script tự dò IP Laptop cùng subnet, đồng bộ và khởi chạy luôn `:8765`, `:3100`, Firefox Wayland `--new-window`, Squeekboard & TightVNC `wayvnc :5900`.)*

Sau bước deploy lần đầu, bật Vision Backend `:8767` trên Laptop (mục 1), rồi khởi chạy toàn bộ dịch vụ trên Pi bằng 1 lệnh:

```powershell
ssh pi@<PI_IP> "bash ~/PBL6/slr-m2/deployment/m2/pi_start.sh <LAPTOP_IP>"
```

*(Các mục 1–3 bên dưới ghi chi tiết từng bước thủ công để tra cứu khi cần.)*

---

## 1. Khởi chạy Vision Backend & Mở tường lửa trên Laptop Windows

1. Chạy dịch vụ Vision Backend (trong môi trường Python `pbl6_slr`):

```powershell
cd "<PBL6>\slr-m2"
python -m deployment.m2.vision_backend --host 0.0.0.0 --port 8767
```

2. Mở cổng inbound TCP `8767` trong Windows Firewall cho mọi profile Wi-Fi (`profile=any`, **PowerShell Run as Administrator**):

```powershell
netsh advfirewall firewall delete rule name="PBL6 Vision Backend 8767" 2>$null; netsh advfirewall firewall add rule name="PBL6 Vision Backend 8767" dir=in action=allow protocol=TCP localport=8767 profile=any
```

3. Kiểm tra thông mạng từ SSH trên Pi (thay `<LAPTOP_LAN_IP>` bằng IP Wi-Fi Laptop):

```bash
curl -sS --max-time 4 http://<LAPTOP_LAN_IP>:8767/api/vision/health
```

---

## 1.5. Đồng bộ mã nguồn gọn lên Pi vừa flash (`<PI_IP>`)

> [!NOTE]
> Nếu Windows không phân giải được mDNS `pi.local` (`No such host is known`) — thường do `wlan0` trên Pi bật chế độ tiết kiệm điện Wi-Fi (`power_save`) làm trễ gói multicast mDNS — dùng thẳng **IPv4 `wlan0` của Pi** (`hostname -I` trên Pi hoặc dò bảng MAC `2c-cf-67-...` bằng `arp -a` trên Windows).
> Để `pi.local` ổn định hơn trên Pi:
> ```bash
> sudo nmcli connection modify preconfigured wifi.powersave 2 2>/dev/null || true
> sudo iw dev wlan0 set power_save off 2>/dev/null || true
> sudo systemctl enable --now avahi-daemon
> ```

1. *(Tùy chọn, tránh gõ lại mật khẩu SSH)* Nạp khóa công khai có lọc `\r` CRLF của Windows:

```powershell
Get-Content -Raw "$HOME\.ssh\id_ed25519.pub" | ssh pi@<PI_IP> "mkdir -p ~/.ssh && chmod 700 ~/.ssh && tr -d '\r' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
```

2. Đóng gói `.tar.gz` vào `$env:TEMP` rồi gửi qua `scp` (tránh lỗi pipe `|` nhị phân làm hỏng archive trên Windows PowerShell 5.1), dọn phần lỗi cũ trên Pi khi giải nén và xóa file tạm trên Windows:

```powershell
tar -C "<PBL6>\slr-m2" --exclude "__pycache__" -czf "$env:TEMP\slr-m2-pi.tar.gz" deployment models/checkpoints/sl_gcn_bone_07b/07b_bone_seed42 outputs/sample_014159_landmarks.npz
tar -C "<PBL6>\slr-app\MVP\local_data" -czf "$env:TEMP\pbl6-tts.tar.gz" tts
scp "$env:TEMP\slr-m2-pi.tar.gz" "$env:TEMP\pbl6-tts.tar.gz" pi@<PI_IP>:/tmp/
Remove-Item "$env:TEMP\slr-m2-pi.tar.gz","$env:TEMP\pbl6-tts.tar.gz" -Force
ssh pi@<PI_IP> "rm -rf ~/PBL6/slr-m2 ~/PBL6/slr-app/MVP/local_data/tts && mkdir -p ~/PBL6/slr-m2 ~/PBL6/slr-app/MVP/local_data && tar -C ~/PBL6/slr-m2 -xzf /tmp/slr-m2-pi.tar.gz && tar -C ~/PBL6/slr-app/MVP/local_data -xzf /tmp/pbl6-tts.tar.gz && rm -f /tmp/slr-m2-pi.tar.gz /tmp/pbl6-tts.tar.gz"
```

---

## 2. Cài phụ thuộc nhẹ trong `venv` & Đo `SL-GCN 07b` trên Pi 4B (`Trixie` / `ARMv8.0-A`)

> [!WARNING]
> **Không dùng `torch>=2.6` hoặc wheel mặc định `+cu132` từ PyPI trên Raspberry Pi 4B:** CPU **Cortex-A72 (ARMv8.0-A)** thiếu tập lệnh ARMv8.1+ LSE nên sẽ văng **`Illegal instruction`** khi suy luận mạng SL-GCN. Thay bằng **`uv` + Python `3.11` + `torch==2.3.1` (`whl/cpu`)** (không phụ thuộc `apt`).

```bash
cd ~/PBL6/slr-m2
curl -LsSf https://astral.sh/uv/install.sh | sh
source "$HOME/.local/bin/env"
uv venv --python 3.11 ~/pbl6-venv
source ~/pbl6-venv/bin/activate

uv pip install torch==2.3.1 --index-url https://download.pytorch.org/whl/cpu --extra-index-url https://pypi.org/simple
uv pip install "numpy==1.26.4" "onnxruntime>=1.19.0" "opencv-python-headless==4.11.0.86" fastapi==0.115.6 uvicorn==0.34.0 httpx==0.28.1 websockets==14.2
```

Chạy benchmark bằng file landmark trích sẵn từ mẫu thật `014159.mp4` (`Dài`, `98.14%`, không dùng MediaPipe):

```bash
python -m deployment.m2.benchmark_pi_gcn --npz outputs/sample_014159_landmarks.npz --backend onnx --runs 5 --warmup 1 --threads 4 --threshold 1.5
```

- **Kết quả đo thực tế trên Raspberry Pi 4B (`Linux-6.18.50+rpt-rpi-v8-aarch64`, `Python 3.11.18`, `threads=4`, `mediapipe_imported=false`):**
  - **ONNX Runtime `1.32.0` (`--backend onnx`, mặc định trên nhánh `perf/streaming-onnx`):** `cold = 0.764s`, `min = 0.737s`, **`median = 0.741s`**, **`p95 = 0.760s <= 1.50s`**, `max = 0.761s`, top-1 **`Dài` (`98.14%`)** → **Verdict: `PASS` (`--inference-mode pi-split`, nhanh gấp ~6.6× so với `4.94s` khi chạy PyTorch live)**.
  - **PyTorch `2.3.1` (`--backend torch`):** `cold = 1.108s`, `median = 1.116s`, `p95 = 1.168s` khi CPU rảnh (nhưng khi chạy live kèm Firefox/VNC/Camera lên tới `4.94s`).
- Mặc định Pi chạy cả các đoạn suy luận chậm. Để bật hybrid, chạy `pi_start.sh <LAPTOP_IP> --threshold 1.5` hoặc thêm `--fallback-threshold 1.5` vào lệnh server. Sau hai lần liên tiếp vượt ngưỡng, các đoạn sau được suy luận trên laptop.

---

## 3. Chạy dịch vụ trên Raspberry Pi 4B

### 3.1 SLR Edge Server (`:8765`, Terminal SSH #1 trên Pi)

```bash
cd ~/PBL6/slr-m2
source ~/pbl6-venv/bin/activate
python -m deployment.m2.server \
  --host 0.0.0.0 \
  --port 8765 \
  --inference-mode pi-split \
  --vision-backend-url http://<LAPTOP_IP>:8767
```

*(Thay `<LAPTOP_IP>` bằng IP Wi-Fi của Laptop; kiểm tra nhanh trên Pi: `curl -s http://127.0.0.1:8765/api/health`.)*

- `crop_rescue` mặc định tắt. Bật bằng `--crop-rescue` khi khởi động Vision Backend. Khi chạy M2 độc lập bằng `--inference-mode local`, truyền cờ này vào server M2. Dùng `--no-crop-rescue` để tắt tường minh.
- Luồng camera gửi pose lần lượt theo thứ tự thu. Khi hàng đợi đủ 32 frame, Pi tạm dừng đọc camera cho đến khi có chỗ. Pi tự chốt lượt sau 4 giây REST đã quan sát. Mất dấu tối đa 0,5 giây tạm dừng bộ đếm, còn mất dấu lâu hơn đặt lại bộ đếm.
- Khi kiểm tra trên Pi, ký lặp cùng một từ, rồi che cổ tay trong một khoảng ngắn lúc nghỉ. Xác nhận hai gloss hiện đúng thứ tự, lượt ký tự chốt và `glosses[].executor` trong `/api/state` là `pi_local`. Đo từ lúc hạ tay đến lúc gloss hiện trên giao diện.

### 3.2 Web UI `stt-app` (`:3100`) chế độ standalone (Pi + LAN Companion)

1. **Từ Windows PowerShell**, đóng gói bản `.next/standalone` đã curate (loại bỏ binary `*win32*`) và đẩy qua `scp` rồi tự xóa file tạm:

```powershell
tar -C "<PBL6>\stt-app\.next\standalone" --exclude "*win32*" -czf "$env:TEMP\stt-app-standalone.tar.gz" .
scp "$env:TEMP\stt-app-standalone.tar.gz" pi@<PI_IP>:/tmp/
Remove-Item "$env:TEMP\stt-app-standalone.tar.gz" -Force
ssh pi@<PI_IP> "rm -rf ~/PBL6/stt-app && mkdir -p ~/PBL6/stt-app && tar -C ~/PBL6/stt-app -xzf /tmp/stt-app-standalone.tar.gz && rm -f /tmp/stt-app-standalone.tar.gz"
```

2. **Trên Terminal SSH #2 của Pi**, cài Node.js 22 ARM64 trực tiếp vào `~/.local/node` (không cần `apt` / tránh lỗi `sqv` và không tải Electron) rồi khởi chạy `server.js`:

```bash
mkdir -p ~/.local/node
curl -fsSL https://nodejs.org/dist/latest-v22.x/node-v22.23.5-linux-arm64.tar.xz | tar -C ~/.local/node --strip-components=1 -xJf -
~/.local/node/bin/node -v
PBL6_STT_RUNTIME_OS=linux HOSTNAME=0.0.0.0 PORT=3100 ~/.local/node/bin/node ~/PBL6/stt-app/server.js
```

> [!NOTE]
> Quyền truy cập LAN: `/api/conversations` (`GET`) và `/api/conversations/[id]` (`GET`) cho phép xem lịch sử từ thiết bị cùng mạng nội bộ (`192.168.x.x`, `10.x.x.x`, `172.16-31.x.x`, `*.local`) để `/companion` hoạt động bình thường. Các endpoint nhạy cảm (`Cài đặt`, `Ghi âm/Mic`, `POST/PATCH/DELETE` hội thoại) vẫn khóa chặt chỉ chấp nhận loopback trên Pi.

### 3.3 Mở giao diện Pi, TightVNC (`:5900`) và Companion

- **Trên Pi 4B (dùng Firefox Wayland `--new-window` chromeless — đã xác minh lên hình thật):** Trên Debian 13 Trixie (`labwc`), bản Chromium `156` mặc định bị `Illegal instruction` / màn hình trắng, còn `--kiosk` che mất bàn phím ảo `Squeekboard`. Dùng `pi_start.sh` để mở Firefox `--new-window` chromeless + `Squeekboard` + `fcitx5` + vòng lặp `pbl6-wayvnc-loop` (`wayvnc --render-cursor --max-fps=30 0.0.0.0 5900`, tự bám sang màn ảo `NOOP-1` `1024×600` nếu tắt/rút HDMI).
- **TightVNC Viewer trên Windows:** nhập `<PI_IP>` (hoặc `<PI_IP>::5900`) và chọn **`Connect without encryption`** khi được hỏi.
- **Trong `Cài đặt -> SLR` trên UI Pi:** để trống (tự dùng `http://127.0.0.1:8765`) hoặc nhập `http://127.0.0.1:8765`.
- Với màn hình dọc, camera nằm trên gloss trực tiếp và hội thoại. Các tab Cài đặt nằm ngang phía trên nội dung. Khi chữ và cả giao diện hệ điều hành trông méo tỷ lệ, dùng `wlr-randr` trong phiên Wayland để đối chiếu HDMI mode với độ phân giải vật lý của panel.
- **Trên điện thoại / Laptop trong LAN:** mở `http://<PI_IP>:3100/companion` (trình duyệt tự suy ra `http://<PI_IP>:8765`).
- Trên cả Pi và Companion, chạm từ màu cam để mở ba gợi ý của từ đó. Viền cam đậm đánh dấu từ đang được xem. Khi Pi lưu lượt ký, hội thoại giữ trạng thái và ba gợi ý của từng từ. Từ chưa xác nhận vẫn hiện màu cam trong lịch sử.

---

## 4. Đường OTA cập nhật model `best.pt` sau này

`BoneClassifier` kiểm tra SHA-256 trước khi nạp mô hình. Khi phát hành checkpoint `07b` mới cho Pi 4B, thay thư mục:

```text
slr-m2/models/checkpoints/sl_gcn_bone_07b/07b_bone_seed42/
├── best.pt
├── best.pt.sha256
├── config.json
├── label_map.json
└── code/
```

Sau đó khởi động lại `deployment.m2.server` trên Pi.
