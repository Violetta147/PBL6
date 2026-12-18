# Colab · VSL400 multiview A và C

**Tình trạng kiểm chứng.** Hai notebook và gói mã đã được tạo. Smoke test CPU dùng dữ liệu tổng hợp. Chưa chạy audit toàn bộ NPZ, GPU Colab, huấn luyện, test VSL400 hay ONNX parity dữ liệu thật.

## Nhận tệp và mở Colab

Khoa gửi README, hai notebook và `multiview_ac_code.zip` qua thư mục Drive của nhóm. Giữ cùng phiên bản notebook và ZIP vì mỗi notebook kiểm SHA-256 trước khi mở mã. Minh và Quân mở notebook, chọn **File → Save a copy in Drive** và mở GPU runtime khi huấn luyện. Đặt `PACKAGE_PATH` tới ZIP thật, rồi chạy **Runtime → Run all**. Mỗi lần thực thi một mode. Có thể chạy SMOKE bằng CPU.

| Tham số | Chỗ điền |
|---|---|
| DATA_ROOT | Đường dẫn thư mục release raw bank ba góc chứa release.json, SHA256SUMS và các TAR |
| CACHE_ROOT | Thư mục dùng chung viết được với người tạo cache, đọc được với người chạy |
| INIT_ROOT | Thư mục `07c_ensemble_seed42` có bốn thư mục stream và label_map.json. Giữ nguyên best.pt, best.pt.sha256 và config.json |
| OUTPUT_ROOT | Thư mục riêng của Minh hoặc Quân. Khi tổng hợp, chia sẻ các thư mục run đã hoàn tất |
| TEACHER_CACHE_PATH | Thư mục artifact Teacher. Chỉ định một người ghi, các thành viên còn lại đọc |
| A_RUNS | Dictionary stream → đường dẫn tuyệt đối tới run A đã hoàn thành |
| CANDIDATES | Tên ứng viên → dictionary stream → thư mục run. Dùng giá trị `"FRONT"` để đánh giá ensemble gốc từ INIT_ROOT |

[Raw bank V2](https://drive.google.com/drive/folders/1l70VG27CIWRO9tQyC_0f1EiNnxZBGWDG) · [Checkpoint 07c](https://drive.google.com/drive/folders/1xmsOzijJS2rTpH8yOH5L_hcbEvOjLQHo) · [PBL6 Cloud](https://drive.google.com/drive/folders/1THtGDMt-fbh8P2IxZTGgAHqD3VX5Eeyw)

## Thứ tự thao tác

1. **Một người chuẩn bị dữ liệu.** Notebook A, chạy PILOT_CACHE để thử 6 clip train/val từ ba góc. Mode này có thể cần nhiều TAR để tìm đúng member. Sau đó chỉ định CACHE_ROOT tới thư mục con `pilot` và chạy PREFLIGHT. Điền INIT_ROOT ở bước này để thử nạp checkpoint gốc. Kiểm in ra các ID, tensor và thời gian forward/backward. Chạy AUDIT_CACHE với CACHE_ROOT gốc để tạo cache đầy đủ. Xem `audit_samples.csv`, split/view counts và `_SUCCESS`. Script kiểm tra SHA của từng TAR được dùng và không giải nén vào Drive. Cần đủ dung lượng đĩa runtime cho TAR đang chép, dữ liệu giải nén và cache. Cache đã publish giữ được qua lần ngắt. Chạy lại AUDIT_CACHE với cùng root sẽ kiểm hash và tận dụng shard hoàn chỉnh. Nếu Colab mới, các TAR cần thiết phải stage lại vào đĩa runtime.
2. **Quân chọn preset.** Notebook A, TRAIN_A, RUNNER_ID=custom, CUSTOM_STREAMS=["bone"]. Đặt budget, seed và cùng cache, chạy BASELINE và LIGHT với hai RUN_ID riêng. Thử STRONG nếu đủ GPU. Dùng validation và độ ổn định từng góc để chốt. Giữ seed và số bước như nhau. BASELINE giữ crop gốc; LIGHT thêm xoay, scale, nhiễu nhẹ và biến thiên tốc độ; STRONG thêm mô phỏng mất frame/landmark. Chọn ngẫu nhiên tối đa hai phép mỗi clip. Phạm vi đang là giá trị pilot bảo thủ trong data.py, chưa hiệu chỉnh trên thống kê landmark thực. Shift, perspective, sequential joint rotation và mirror chưa triển khai. Tốc độ dùng lấy mẫu lặp/bỏ khung theo thời gian, đồng bộ tất cả trường. Đặt `FILTER_POLICY` chỉ khi nhóm đã duyệt danh sách signer để làm đối chứng train-only. Dùng `FRONT_ONLY=True` để chạy đối chứng chỉ Front.
3. **Hai người chạy A1.** Dùng cùng preset và budget đã khóa. Minh chọn `minh` cho Joint/Joint Motion, Quân chọn `quan` cho Bone/Bone Motion. Để mỗi chạy một stream trước hãy chọn `custom` và điền đúng một stream, RUN_ID riêng. Nếu run Bone pilot khớp preset, seed và budget chính thức có thể dùng lại checkpoint. Cấu hình khởi điểm là SGD Nesterov, LR 0,001 cố định, tối đa 5 epoch hoặc 500 bước. Đây là cấu hình để đo tốc độ và lên ngân sách, chưa phải recipe đã xác nhận. Báo giây và số bước từng epoch rồi chốt budget chính thức. Nếu đổi recipe, dùng RUN_ID mới.
4. **Một người đánh giá A và tạo Teacher.** EVAL_A đọc CANDIDATES và ghi báo cáo validation. Dùng `"FRONT"` cho baseline ensemble. Điền bốn đường dẫn A1 trong A_RUNS rồi chạy PREPARE_TEACHER một lần. Nó gộp logits bốn stream theo 1/0,9/0,5/0,5, rồi lấy trung bình ba góc của từng lượt ký đủ view. Artifacts chứa logits Train và kết quả đánh giá Teacher riêng trên validation. Tạo một đường dẫn Teacher mới nếu lỗi để tránh ghi đè bản đã có. Nếu một view vắng khỏi Train cohort thì C1 dùng toàn bộ CE cho observation thiếu target.
5. **Hai người chạy C.** Notebook C, TRAIN_C, chọn đúng stream như A. C1 dùng Teacher cache. C0 học hard labels với cùng init A1, seed, augmentation, LR, batch và bước để đo tác dụng KD. Ưu tiên C0 Bone. C1 hỗ trợ cả bốn stream. Giữ T=2 và alpha=0,5 ở lượt đầu. Đối chứng Teacher một góc chưa triển khai.
6. **Tổng hợp và xuất model.** EVAL_C báo điểm validation cho các ứng viên C0/C1, ensemble, A và baseline đã khai báo. Khóa danh sách checkpoint rồi mới bật CONFIRM_TEST cho FINAL_EVAL_EXPORT. Nếu chỉ muốn xuất ứng viên Bone trước, để CONFIRM_TEST=False và chỉ định EXPORT_CANDIDATE. ONNX cố định x=[1,150,28,8], logits=[1,400]. Mode xuất đối chiếu 9 clip validation giữa PyTorch và ONNX Runtime, ghi lỗi cực đại, hash và Top-1 agreement. Package ứng viên chỉ gồm ONNX, nhãn và báo cáo parity, cần chuẩn hóa manifest OTA và chạy kiểm tra riêng trên Pi trước khi cài. Bốn stream kết hợp logits trong notebook; export full ensemble chưa triển khai.

## Resume và báo kết quả

Đặt RESUME=True, giữ nguyên RUN_ID, RUNNER_ID, stream, cấu hình, mã và đường dẫn đầu ra, rồi Run all. Checkpoint ghi sau mỗi lượt validation cuối epoch hoặc khi chạm MAX_STEPS. Khi Colab ngắt giữa epoch, notebook chạy lại epoch đó. RNG của data order, crop và augmentation được dựng lại theo seed/epoch. Script giữ optimizer và dùng LR cố định. Mỗi người dùng thư mục ghi riêng; đừng mở hai runtime ghi cùng một run ID.

Gửi Khoa đường dẫn run và các tệp `best.pt`, `last.pt`, `config.json`, `label_map.json`, `history.json`, `manifest.json`, `metrics.json`, `predictions.jsonl`, `logits.npy`, `_SUCCESS`. Người tổng hợp gửi thêm manifest Teacher, thư mục report, comparison.json, các tệp export thành công và danh sách ô còn thiếu.

| Ứng viên | Split | View | Số mẫu | Top-1 | Top-5 | Macro-F1 | Seed | Bước/GPU/thời gian |
|---|---|---|---:|---:|---:|---:|---:|---|
| Điền từ report | validation/test | front/left/right/overall | | | | | | |

Mẫu số A/C là observation. Mẫu số Teacher tri-view là recording group đủ ba góc. Cache dùng policy Front đã khóa từ bản phát hành và đối chiếu các cảnh báo curation từ nguồn Minh. Các view cùng lượt ký dùng để gộp dự đoán cấp clip. Metadata release ghi khung hình giữa camera chưa được đồng bộ, nên kết quả ở đây không dùng để so sánh từng frame giữa camera.

## Kiểm chứng và nguồn

- Trích mã model/adapter từ snapshot đi kèm run 07c, xác minh SHA của các nguồn chính với config và pin SHA bốn checkpoint gốc. Smoke test đối chiếu feature bốn stream với adapter upstream, rotation/dropout mask, reproducibility, Teacher fusion, forward/backward KD, alpha=0 và lưu/nạp optimizer chạy tiếp. Chưa có xác nhận môi trường Colab, parquet/NPZ thật, ONNX hay hiệu năng trên Pi. Không đưa kết quả smoke vào bảng độ chính xác.
- Hai điểm cần làm ngay trên Colab là xác nhận cache pilot và nạp checkpoint gốc với dữ liệu thật. Nếu gặp lỗi, gửi mode, RUN_ID, dòng báo lỗi và log đầu ra. Test model demo ngày 20/12 và giữ bản 07b có sẵn làm dự phòng.
- [SL-GCN/SAM-SLR](https://github.com/jackyjsy/CVPR21Chal-SLR) · [SPOTER](https://doi.org/10.1109/WACVW54805.2022.00024) · [Distillation](https://arxiv.org/abs/1503.02531) · [VSL400](https://doi.org/10.1038/s41597-026-08040-2)
