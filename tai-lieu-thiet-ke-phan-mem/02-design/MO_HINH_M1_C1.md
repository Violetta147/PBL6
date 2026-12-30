# 02 · DESIGN — Mô hình Tách đoạn M1 & Nhận dạng C1 (PBL6)

**TCN trên Laptop xác định lúc nào người dùng ký hiệu. C1 trên Raspberry Pi dự đoán ký hiệu nào trong 400 nhãn.** TCN gửi thời điểm và pha cho bộ tách đoạn `PhaseSegmenter` (M1) trên Pi. Khi đoạn khép lại, C1 nhận các điểm cơ thể đã chuẩn hóa cho đoạn đó. Năm điểm đầu ra của TCN chỉ dùng cho việc xác định pha, không đưa vào C1.

```text
Ảnh camera → MediaPipe Pose và Hands trên laptop → 8 điểm thân, tay + 42 điểm bàn tay
                │
                ├─ Từng ảnh → chuẩn hóa theo vai → 56 đặc trưng → TCN → pha có thời điểm
                │                                                       ↓
                │                                    Pi xác định đầu và cuối đoạn (M1)
                │                                                       ↓
                └─ Bộ đệm 20s trên laptop → lấy các ảnh thuộc đoạn theo yêu cầu của Pi
                                        ↓
                               Ghép tay và chuẩn hóa cả đoạn
                                        ↓
                        Pi kiểm tra chất lượng → sửa thiếu → lấy mẫu 25 Hz
                                        ↓
                         Joint và Joint Motion → C1 → 400 điểm → kiểm tra kết quả
```

Ở cả hai nhánh, Vision giữ 8 điểm Pose số `11, 12, 13, 14, 15, 16, 23, 24` (vai, khuỷu, cổ tay, hông trái/phải) và 21 điểm mỗi bàn tay. Trước khi đo khoảng cách, tọa độ `y` được nhân với tỷ số chiều cao trên chiều rộng ảnh, rồi chuẩn hóa theo tâm và khoảng cách hai vai: `XY = ([x, y × H/W] − tâm) / tỷ lệ` (vai phải hữu hạn, độ rõ ≥ 0,5).

---

## 1. TCN xác định pha trên Laptop (`front_dtw_v1`)

### 1.1. Lưới thời gian & 56 đặc trưng
- TCN lấy mẫu theo lưới **25 Hz** (mỗi mốc cách 40 ms), chọn ảnh gần nhất (ưu tiên ảnh sau nếu cách đều). Giới hạn **15 FPS** trên Pi là giới hạn gửi ảnh đầu vào; một ảnh có thể phục vụ nhiều mốc của TCN.
- 56 đặc trưng tại mỗi mốc gồm:
  - `0–7`: XY hai khuỷu và hai cổ tay (ưu tiên cổ tay Pose, thiếu thì dùng gốc bàn tay).
  - `8–15`: Hiệu XY so với mốc trước × 5.
  - `16–19`: Cờ dùng được của 4 điểm trên.
  - `20–39`: XY của 5 đầu ngón mỗi tay trừ cổ tay cùng bàn tay × 3.
  - `40–49`: Cờ dùng được của từng cặp đầu ngón và cổ tay.
  - `50–51`: Trung bình độ dài biến thiên 5 vectơ đầu ngón so với cổ tay × 10 (mỗi tay).
  - `52–55`: Tỷ lệ điểm quan sát được và đã điền bù trên 6 điểm mỗi bàn tay (`0, 4, 8, 12, 16, 20`).

### 1.2. Kiến trúc `segmenter.onnx`
- Cấu trúc: `[1, T, 56]` → Conv1D `k=1` (`56→64`) → **5 khối residual giãn nở** (dilation `1, 2, 4, 8, 16`; mỗi khối gồm `Pad → Conv1D k=3 → LayerNorm → GELU → cộng tắt`) → Conv1D `k=1` (`64→5`) → `[1, T, 5]`.
- Tổng số tham số FP32: **66.373**.
- Trường tiếp nhận (receptive field): **63 mốc** (57 mốc trước + mốc hiện tại + **5 mốc sau** → độ trễ nhìn trước cố định `5 / 25 = 0,2 giây`). Bộ đệm lịch sử chứa 77 mốc.
- 5 đầu ra: `0: REST`, `1: PREPARE`, `2: SIGN`, `3: RETRACT`, `4: SIGN_ONSET` (đầu ra phụ). Vision lấy `argmax(logits[:, :4])`; Pi chuyển đoạn sắp đóng thành `incomplete/no_sign_phase` nếu chưa thấy pha `SIGN`.

---

## 2. C1 nhận dạng từng đoạn trên Raspberry Pi

### 2.1. Tiền xử lý: từ 50 điểm tới `[1, 150, 28, 8]`
1. **Kiểm tra đoạn gốc:** kiểm tra tối đa 150 ảnh đầu tiên trước khi sửa điểm hay lặp chuỗi.
2. **Sửa thiếu ngắn ở bàn tay:** chỉ xét khoảng thiếu ≤ 80 ms giữa hai mốc tin cậy cùng phía, không mờ ghép.
3. **Lấy mẫu lại ở 25 Hz:** `--resample-25` đang bật (chọn ảnh gần nhất `nearest_25fps`; tùy chọn nội suy tuyến tính `--lite-linear-grid` đang tắt).
4. **Chọn 28 nút:** 8 điểm Pose + 10 điểm mỗi bàn tay (`0, 4, 5, 8, 9, 12, 13, 16, 17, 20`).
5. **Tạo 2 biểu diễn:** **Joint** (tọa độ chuẩn hóa vai, tọa độ cục bộ theo cổ tay/kích thước tay và 4 mặt nạ) và **Joint Motion** (sai phân `t+1 − t` trước khi lặp).
6. **Đưa về 150 vị trí:** lặp tuần hoàn `i mod n` đủ 150 bước, sau đó trừ trung bình trên các vị trí dùng được ở nút vai trái.

### 2.2. Kiến trúc SL-GCN INT8 & Gộp hai nhánh
- Mỗi nhánh (`c1_joint.onnx`, `c1_joint_motion.onnx`) có cấu trúc giống nhau: chuẩn hóa đầu vào `BatchNorm 224` → **10 khối SL-GCN** (4 khối 64 kênh, 3 khối 128 kênh bước 2 ở khối 4, 3 khối 256 kênh bước 2 ở khối 7; mỗi khối gồm đồ thị khớp `Einsum` với 3 phân hoạch kề học được + chú ý nút/thời gian/kênh + Conv `9×1` theo thời gian) → Global Average Pooling → Linear `256 → 400`.
- Mỗi nhánh dùng lượng tử hóa QDQ (**3.898.340** hệ số chính/nhánh; **7.796.680** cho cả cặp).
- **Gộp logits:** `z = (J + 0,5 × JM) / 1,5` → Softmax trên **400 nhãn** (nhận dạng mở, tắt `lite_sentence.py`).

### 2.3. Điều kiện Pi từ chối một kết quả (`reliability.py`)
- **Chặn trước khi chạy C1:** dưới 3 ảnh, timestamp không tăng, không có chuyển động, dưới 3 ảnh chuyển động hoặc dưới 3 ảnh thấy rõ tay đang hoạt động (≥ 11/21 điểm quan sát được và có cổ tay).
- **Cờ `patchy_tracking`:** tỷ lệ khung hoạt động thấy tay < `0,35` hoặc khoảng gián đoạn > `0,5 s`.
- **Chặn sau hợp nhất:** `confidence < 0,50` (`low_confidence`), `margin < 0,15` (`narrow_margin`), hoặc khi `confidence < 0,80` mà dính `patchy_tracking` hoặc hai nhánh bất đồng khi đều đạt ≥ `0,60` (`stream_conflict`).

---

## 3. Mã băm ONNX đã xác minh (29–30/12/2026)

| Đồ thị | Nơi chạy | Kích thước (byte) | SHA-256 |
|---|---|---:|---|
| `segmenter.onnx` (`front_dtw_v1`) | Laptop Vision | 284.033 | `fa3f17687c0603088894f2879cb9db5f8afcfae46d1c37ea3969594a55cc46cd` |
| `c1_joint.onnx` (INT8) | Raspberry Pi | 5.572.835 | `c45296add2bcc9d229811b3ab83bcfe29d20653081a8f5d65aed6604ce45b5db` |
| `c1_joint_motion.onnx` (INT8) | Raspberry Pi | 5.572.790 | `09e6a605ab500884be47eb8bce455b857e54ec05a2dca1175d6f8339ed6e4fc2` |
