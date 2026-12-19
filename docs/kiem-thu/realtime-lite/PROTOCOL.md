# PBL6 Realtime Lite · lite-01

## Mục tiêu

So sánh tỷ lệ lỗi gloss giữa realtime và offline trên **cùng một lượt ký**. Xem chênh lệch có ổn định giữa ba người ký và giữa hai vòng hay không.

Lite dùng 10 mẫu câu ký bình thường lấy từ C1. Cả ba người ký cùng danh sách. Trong Lite, mã mẫu ổn định là `L01`–`L10`. Mã C1 trong [manifest.tsv](manifest.tsv) dùng để truy nguồn. Chuỗi trong manifest Lite là đáp án chấm trực tiếp.

| Số mẫu câu | Gloss khác nhau | Vị trí gloss trong danh sách | Người ký | Vòng | Lượt ký |
|---:|---:|---:|---:|---:|---:|
| 10 | 29 | 34 | 3 | 2 | 60 |

Mỗi vòng có 30 lượt ký. Mỗi lượt có hai kết quả trên cùng bản ghi. Nếu đủ 60 lượt hợp lệ, mỗi đường có 204 vị trí gloss tham chiếu.

## Chuẩn bị trước khi chạy

1. Ba người tập đúng chuỗi gloss đã ghi. Chạy thử thao tác mở phiên, lưu bản ghi và phát lại trên laptop trước khi tính điểm. Ghi lượt tập riêng.
2. Ghi mã cấu hình cùng phiên bản code, máy chạy realtime và offline, camera, mô hình và cấu hình tách đoạn. Giữ cùng mô hình và cấu hình tách đoạn giữa hai đường. Giữ cách đặt camera, ánh sáng và cấu hình giữa hai vòng. Nếu bắt buộc đổi, ghi mã cấu hình mới và báo riêng.
3. Kiểm tra một lượt ngắn có đủ video và mốc thời gian từng frame. Bản thử hiện giữ tối đa 20 giây kể từ khi bật camera, gồm cả lúc đợi sẵn sàng và đợi chốt. Nếu không thể ký tự nhiên trong giới hạn đó, tạm dừng đo để xác minh cách lưu.
4. Dùng công cụ ghi hình, phát lại và chấm từng cặp trên nhánh Lite để chạy một lượt chẩn đoán trước khi thu số liệu. Phần tổng hợp cả buổi chưa tự động.

## Lượt chẩn đoán đầu tiên trên Pi và laptop Minh

Lượt này thử riêng gloss **Anh** (ID 0) với bộ tách đoạn đang dùng để demo. Ghi lại máy có vào trạng thái đang ký hay không, có ra gloss nào không và có lưu đủ bản ghi không. Lượt này không nằm trong 60 lượt Lite.

1. Trên Pi, chạy M2 chế độ `pi-split` với địa chỉ Vision trên laptop Minh theo [hướng dẫn Pi/Vision](../../../slr-m2/deployment/m2/PI4_M22_RUNBOOK.md). Thêm cờ `--measure-pose` và đặt `PBL6_TRIAL_RECORDING_DIR` vào thư mục cục bộ trước khi khởi động M2. Giữ các tùy chọn và ngưỡng đã dùng khi demo.
2. Đứng đủ vai, hông và hai tay trong khung. Mở phiên mới, đợi sẵn sàng, ký **Anh** một lần, hạ tay rồi dừng. Giữ toàn bộ phiên dưới 20 giây để bản ghi còn đủ đầu và cuối.
3. Trước khi mở phiên ký khác, lấy hai file cùng tên gốc từ Pi sang cùng một thư mục trên laptop Minh: `live-….mkv` và `live-….timestamps.json`. Giữ nguyên tên file. Đường dẫn bản ghi của phiên vừa dừng nằm trong mục `trial_recording` của `GET /api/state` trên Pi.
4. Trên laptop Minh, mở thêm M2 offline ở cổng 8766, cạnh Vision đang dùng cho Pi. Chạy hai lệnh dưới đây từ `slr-m2/`, trong hai cửa sổ terminal. Thay `PI_HOST` bằng địa chỉ Pi và `PATH_TO_MKV` bằng đường dẫn video vừa chép. Dùng môi trường Python của M2.

```text
python -m deployment.m2.server --host 127.0.0.1 --port 8766 --inference-mode local
python -m deployment.m2.inject_video_test --base-url http://127.0.0.1:8766 --live-url http://PI_HOST:8765 --video "PATH_TO_MKV" --expected "Anh" --out anh-pilot.json
```

Giữ video và báo cáo có dữ liệu người ký trên thiết bị dùng để thử. Chia sẻ kết quả chẩn đoán bằng số liệu hoặc mô tả.

## Thực hiện

1. Mở một phiên mới cho mỗi dòng trong [phieu-chay.tsv](phieu-chay.tsv). Chờ máy sẵn sàng. Ký liền một câu theo nhịp tự nhiên rồi hạ tay. Cho máy thời gian chốt và kết thúc phiên theo giới hạn ghi hình đã kiểm tra.
2. Ghép bản ghi, chuỗi kết quả realtime chưa sửa tay và kết quả offline theo **mã lượt**. Offline dùng đúng video đã lưu trước hàng chờ realtime và mốc thời gian gốc. Hai đường cùng chấm theo chuỗi gloss tham chiếu.
3. Vòng 2 là **ký lại thật**. Mỗi người lặp cùng danh sách và thứ tự của vòng 1. Bản offline của vòng 2 lấy video realtime của chính vòng 2.
4. Nếu ký nhầm, thiết bị gián đoạn hoặc bản ghi thiếu, ghi `Không hợp lệ` và lý do. Giữ dòng đó và thêm dòng cùng mã lượt với số lần thử tăng lên. Khi tổng hợp, dùng lần hợp lệ đầu tiên cho mỗi mã lượt. Nếu người ký làm đúng và bản ghi đầy đủ mà máy không nhận được gloss nào, vẫn giữ lượt đó để chấm.

### Điền phiếu

| Cột | Điền gì |
|---|---|
| Mã lượt, Người ký, Vòng, Thứ tự, Mã mẫu, Lần thử | Điền sẵn cho kế hoạch chính. |
| Mã cấu hình, Trạng thái, Ghi chú | Ghi cấu hình, đánh dấu `Hợp lệ` hoặc `Không hợp lệ` sau khi chạy và ghi lý do nếu cần. |
| Bản ghi local, Báo cáo cặp local | Tên bản ghi và tên báo cáo của đúng mã lượt. Báo cáo cặp giữ hai chuỗi đầu ra và số lỗi của từng đường. Video và báo cáo có dữ liệu người ký lưu cục bộ. |

## Tính và đọc kết quả

- Mỗi đường lấy tổng số gloss **sai, thiếu, thừa** chia cho tổng số vị trí gloss tham chiếu trên **cùng tập lượt hợp lệ**. Báo tỷ lệ lỗi từng đường và chênh lệch `realtime − offline` theo điểm phần trăm. Các nhãn lặp được tính ở từng vị trí chúng xuất hiện.
- So ba người trên các mẫu chung và cùng vòng. So vòng 1 với vòng 2 trên cùng người, mẫu và cấu hình. Ghi số lượt hợp lệ và số cặp vòng ghép được.
- Kết quả mô tả ba người ký, hai vòng và các câu đã thử. Phần đánh giá chênh lệch theo độ dài được theo dõi ở [issue #42](https://github.com/Violetta147/PBL6/issues/42).
