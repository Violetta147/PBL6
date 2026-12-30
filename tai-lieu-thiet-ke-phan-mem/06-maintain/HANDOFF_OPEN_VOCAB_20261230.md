# 06 · MAINTAIN — Bàn giao Nhận dạng Mở `fixed15` & Lộ trình Tiếp theo (30/12/2026)

## 1. Phân biệt các mốc trên Raspberry Pi & nhánh Git

| Thành phần | Trạng thái (30/12/2026) | Ghi chú vận hành |
|---|---|---|
| **`open-slr.nizGtQ` (đang chạy)** | Kiosk hội thoại `:3100`, API `:8765`, **nhận dạng mở 400 gloss** | Cấu hình `fixed15` (`15 FPS`, `in_flight=2`, `MAX_AGE=1.6s`, `BURST=0.35s`, `JPEG 65`, `timeout 6s`), FFV1 chạy nền. Đã lưu bền trong `~/.config/systemd/user/`. |
| **`lite-demo.j7NufB`** | Bản Đối chiếu cũ (`:3102`) | Không dùng cho đánh giá nhận dạng mở; bộ chấm 15 câu (`lite_sentence.py`) không bật trên luồng `:3100`. |
| **`lite-ram-07fb2df`** | **Mốc quay lui (rollback)** trên Pi | Giữ nguyên trên Pi để khôi phục ngay khi cần. |
| **Laptop Vision Backend (`:8767`)** | Mã nguồn trùng khớp `origin/main` | Chạy với `--no-fallback-classifier --crop-rescue`. Nếu chuyển sang máy Minh khi bảo vệ, chỉ cần dùng nhánh `main`, chạy lại lệnh này và trỏ IP LAN trên Pi sang máy Minh. |
| **Các nhánh thử nghiệm** | Chưa merge `main` | `codex/causal-segmenter`, `codex/lite-async-recorder`, `perf/pose-ws-pipelining` (trên remote); `codex/open-vocab-latency`, `codex/pose-admission-benchmark` (cục bộ/worktree thử nghiệm). |

---

## 2. Checklist khi bàn giao model mới **350 gloss**

| Hạng mục giữ nguyên | Hạng mục bắt buộc kiểm tra & cập nhật |
|---|---|
| Luồng WebSocket, hàng đợi `PoseBacklog`, xuất FFV1 nền, giám sát `monitor_trial.py` | Đo lại tốc độ Vision, `pose_fps_limit`, `segment_timeout` và chi phí `--crop-rescue` trên máy dùng khi bảo vệ |
| Logic giải pha M1 nếu giữ nguyên 4 pha `REST/PREPARE/SIGN/RETRACT` | Nếu đổi TCN: kiểm tra lại số đặc trưng (56), thứ tự pha, lịch sử và lookahead |
| Tổ chức 2 nhánh ONNX (`Joint` + `Joint Motion`) | Cập nhật shape đầu ra `[1, 400]` → `[1, 350]` trong `c1_runtime.py`, mã băm SHA-256 trong `serve_c1_pair.py`, `label_map.json`, clip mẫu kiểm thử (hiện đang kiểm mẫu ID 95 `"Dài"`), và hiệu chỉnh lại ngưỡng `RejectionPolicy` |

---

## 3. Backlog kỹ thuật ưu tiên tiếp theo

1. **Đồng bộ điều kiện `crop-rescue` theo tay đang hoạt động:** sửa `detector_profile()` trên Laptop để kiểm tra riêng tay đang ký (`active`) tương ứng với `reliability.py` trên Pi, tránh bị tay nghỉ đánh lừa.
2. **Chẩn đoán offline biên M1 vs biên chuyển động thật:** chạy so sánh C1 trên cùng khung hình giữa cửa sổ M1 cắt và cửa sổ mốc chuyển động thật trên 6 clip camera để tách rõ lỗi do M1 hay do C1.
3. **Ưu tiên kiểm thử offline cố định khung/mốc cắt trước khi replay Pi:** loại bỏ nhiễu dao động CPU nền laptop (17–25 lỗi / 80 gloss) trước khi kết luận chọn hoặc loại ứng viên.
4. **Đánh giá lại 2 tối ưu hạ tầng bằng kiểm thử kiểm soát:** tắt ONNX spinning (`session.intra_op.allow_spinning = "0"`, giảm ~42% CPU tiến trình SLR trên Pi) và chạy song song 2 nhánh C1 (`2×2` luồng, giảm ~230–320 ms/đoạn).
5. **Màn Đối chiếu (`stt-app`):** phát video quay thật của chính người ký ở ô phải (tua đồng bộ theo mốc đoạn M1) bằng định dạng web nhẹ xuất nền.
