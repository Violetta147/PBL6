# Realtime Lite · lite-01

**60 lượt ký:** QU, MI, KH; mỗi người ký L01 → L10 ở cả hai vòng. Vòng 2 ký lại thật. Mỗi lượt chỉ ký một lần: chấm realtime và offline trên **cùng bản ghi**. Lấy đáp án từ [manifest.tsv](manifest.tsv); điền từng dòng trong [phieu-chay.tsv](phieu-chay.tsv).

## 1. Chuẩn bị và thử máy

- Tập chuỗi gloss trước, không tính lượt tập. Ghi mã cấu hình kèm phiên bản code, hai máy, camera, mô hình và cấu hình tách đoạn. Hai đường dùng cùng mô hình và cấu hình tách đoạn. Giữ nguyên vị trí camera, ánh sáng và cấu hình qua hai vòng; nếu buộc đổi, đặt mã mới và báo riêng.
- Bật Vision trên laptop Minh và M2 `pi-split` trên Pi theo [hướng dẫn Pi/Vision](../../../slr-m2/deployment/m2/PI4_M22_RUNBOOK.md). Trước khi bật M2 trên Pi, đặt `PBL6_TRIAL_RECORDING_DIR` vào thư mục cục bộ; thêm `--measure-pose` vào lệnh M2 và giữ ngưỡng demo. Trên laptop, mở terminal ở `slr-m2/`, dùng môi trường Python M2 và giữ lệnh này chạy:

```text
python -m deployment.m2.server --host 127.0.0.1 --port 8766 --inference-mode local
```

- Chạy thử **Anh** (ID 0) theo mục 2, với `--expected "Anh"` và `--out anh-pilot.json`. Ghi máy có vào trạng thái đang ký, có ra gloss và có lưu đủ video cùng mốc thời gian từng frame không. Không tính lượt này. Bản ghi giữ tối đa **20 giây từ khi bật camera**, gồm cả chờ sẵn sàng và chờ chốt. Nếu không thể ký tự nhiên và lưu đủ đầu/cuối, dừng đo để kiểm tra cách ghi.

## 2. Mỗi dòng phiếu = một lượt

1. Mở phiên mới, để vai, hông và hai tay trong khung. Đợi máy sẵn sàng → ký liền câu trong manifest theo nhịp tự nhiên → hạ tay → đợi máy chốt rồi dừng. Không sửa gloss realtime bằng tay.
2. **Trước khi mở phiên tiếp theo**, xem `trial_recording` tại `http://PI_HOST:8765/api/state`. Chép `live-….mkv` và `live-….timestamps.json` cùng tên gốc sang **cùng một thư mục** trên laptop; không đổi tên. Offline dùng video đã lưu trước hàng chờ realtime và mốc thời gian gốc.
3. Trong terminal thứ hai ở `slr-m2/`, chạy lệnh chấm cặp. Ví dụ dưới đây cho `QU-V1-L01`, lần 1. Thay `PI_HOST` bằng IP của Pi và `PATH_TO_MKV` bằng đường dẫn bản ghi trên laptop. Mỗi lượt đổi `--expected` theo nguyên ô gloss trong manifest và `--out` theo mã lượt, lần thử.

```text
python -m deployment.m2.inject_video_test --base-url http://127.0.0.1:8766 --live-url http://PI_HOST:8765 --video "PATH_TO_MKV" --expected "Mẹ | Cần | Uống | Nước" --out QU-V1-L01-a1.json
```

4. Ghi mã cấu hình, trạng thái, tên bản ghi và báo cáo cặp vào phiếu. **Ký đúng, ghi đủ nhưng máy không ra gloss: vẫn ghi `Hợp lệ`.** Ký nhầm, thiết bị gián đoạn hoặc thiếu bản ghi: ghi `Không hợp lệ` và lý do; giữ dòng cũ, thêm dòng cùng mã lượt và tăng `Lần thử`. Giữ video và báo cáo có dữ liệu người ký trên máy thử.

## 3. Chốt số để trình bày

- Lấy **lần hợp lệ đầu tiên của mỗi mã lượt**. Trên cùng tập lượt, tính riêng từng đường: `GER (%) = 100 × tổng (sai + thiếu + thừa) / tổng số gloss tham chiếu`. Đếm từng vị trí, kể cả nhãn lặp; không lấy trung bình % theo câu. Đủ 60 lượt thì mẫu số mỗi đường là **204**.
- Tổng hợp thủ công: `Hợp lệ __/60 | GER realtime __% | GER offline __% | realtime − offline __ điểm %`. So ba người trên cùng mẫu và vòng; so hai vòng trên cùng người, mẫu và cấu hình. Báo số cặp vòng ghép được `__/30`. Nếu chưa đủ, báo đúng số đã có. Kết quả chỉ mô tả ba người và 10 mẫu này.
