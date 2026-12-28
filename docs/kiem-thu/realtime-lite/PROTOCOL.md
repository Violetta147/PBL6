# PBL6 Realtime Lite · lite-02

Agent hướng dẫn từng bước cho đến khi hoàn tất, theo dõi tiến độ và kiểm tra kết quả trước khi chuyển bước. Khi được cấp quyền, agent thực hiện các bước có nhãn **[AGENT]**. Với bước cần người, agent nhắc người vận hành bố trí thiết bị, người ký thực hiện câu và người vận hành xác nhận lượt hợp lệ hay không.

## Mục tiêu

So sánh tỷ lệ lỗi gloss giữa realtime và offline trên **cùng một lượt ký**. Xem chênh lệch có ổn định giữa ba người ký và giữa hai vòng hay không.

Lite dùng 15 câu giao tiếp. Dấu **—** chỉ câu mới hoặc đã sửa, các mã còn lại trỏ tới [C1](https://github.com/Violetta147/PBL6/blob/codex/realtime-test-80-gloss/docs/kiem-thu/realtime/manifest.tsv).

| Số mẫu câu | Gloss khác nhau | Vị trí gloss trong danh sách | Người ký | Vòng | Lượt ký |
|---:|---:|---:|---:|---:|---:|
| 15 | 40 | 60 | 3 | 2 | 90 |

Mỗi vòng có 45 lượt ký. Mỗi lượt có hai kết quả trên cùng bản ghi. Nếu đủ 90 lượt hợp lệ, realtime và offline mỗi bên có **60 vị trí gloss trong danh sách × 3 người ký × 2 vòng = 360 vị trí gloss tham chiếu**.

Không gộp số đo lite-01 và lite-02 theo mã mẫu vì một số câu đã thay đổi. Ghi phiên bản Lite cùng mã cấu hình.

## Cấu trúc file

[manifest.tsv](manifest.tsv) · mỗi dòng là một mẫu câu.

| Cột | Ý nghĩa |
|---|---|
| Mã mẫu, Mã C1 gốc | Mã mẫu trong Lite và mã tương ứng trong C1. |
| Chuỗi gloss tham chiếu, Số gloss | Chuỗi cần ký (các gloss cách nhau bằng `\|`) và số gloss trong chuỗi. |

[phieu-chay.tsv](phieu-chay.tsv) · mỗi dòng là một lần thử.

| Cột | Cách điền |
|---|---|
| Mã lượt, Người ký, Vòng, Thứ tự, Mã mẫu, Lần thử | Đã điền sẵn cho 90 lượt. Nếu phải ký lại, giữ mã lượt và tăng số lần thử. |
| Mã cấu hình, Trạng thái, Ghi chú | Ghi cấu hình đã dùng; chọn `Hợp lệ` hoặc `Không hợp lệ` và ghi lý do nếu không hợp lệ. |
| Bản ghi local, Báo cáo cặp local | Ghi tên bản ghi và file JSON của lần thử. Báo cáo cặp chứa chuỗi gloss và số lỗi của cả realtime và offline. |

## Chuẩn bị trước khi chạy

1. Trước khi đo, tích hợp **chức năng lưu bản ghi realtime** vào bản dùng để kiểm thử với thuật toán mới nhất. Kiểm tra một lượt ngắn: video phải đủ đầu và cuối. Bộ ghi giữ frame và timestamp gốc trong RAM, tối đa 2 GiB mỗi phiên. Sau khi bấm Dừng và C1 xử lý xong, Pi nén FFV1 và kiểm tra video trước khi báo sẵn sàng replay. Bản quay phải đủ từ lúc camera bắt đầu đến lúc bấm Dừng, kể cả phiên dài hơn 20 giây. Trước khi lấy lượt tính điểm, xác nhận một lượt dài hơn 20 giây có đủ đầu và cuối, số frame khớp số timestamp và replay đọc được. Nếu mục trial_recording báo lỗi, ghi lại lý do và quay lại lượt đó sau khi xử lý.
   - **[AGENT]** Đối chiếu số mốc thời gian trong file với số frame của bản ghi.
2. Ba người tập đúng chuỗi gloss trong manifest. Chạy thử thao tác mở phiên, lưu bản ghi và phát lại trên laptop trước khi tính điểm. Ghi lượt tập riêng.
3. **[AGENT]** Ghi mã cấu hình cùng phiên bản code, máy chạy realtime và offline, camera, mô hình và cấu hình tách đoạn. Đối chiếu để realtime và offline dùng cùng mô hình và cấu hình tách đoạn.
4. Giữ nguyên cách đặt camera, ánh sáng và cấu hình giữa hai vòng; nếu buộc phải đổi, ghi mã cấu hình mới và báo riêng.

## Lượt chẩn đoán đầu tiên trên Pi và laptop của Minh

Thử gloss **Anh** (ID 0) với bộ tách đoạn dùng khi demo. Ghi ba điều: máy có vào trạng thái đang ký không, có ra gloss nào không, có lưu đủ bản ghi không. Không tính lượt này vào 90 lượt Lite.

1. **[AGENT]** Bật Vision trên laptop của Minh. Trên Pi, chạy M2 ở chế độ `pi-split` với địa chỉ Vision theo [hướng dẫn Pi/Vision](../../../slr-m2/deployment/m2/PI4_M22_RUNBOOK.md). Trước khi khởi động M2, đặt `PBL6_TRIAL_RECORDING_DIR` vào thư mục cục bộ và thêm `--measure-pose` vào lệnh M2. Giữ nguyên các tùy chọn và ngưỡng đã dùng khi demo.
2. Đứng sao cho thấy đủ vai, hông và hai tay trong khung. Mở phiên, chờ sẵn sàng, ký **Anh** một lần, hạ tay rồi kết thúc phiên.
3. **[AGENT]** Trước khi mở phiên tiếp theo, lấy đường dẫn ở mục `trial_recording` của `GET /api/state` trên Pi. Chép hai file `live-….mkv` và `live-….timestamps.json` cùng tên gốc sang cùng một thư mục trên laptop của Minh. Không đổi tên file.
4. **[AGENT]** Trên laptop của Minh, để Vision tiếp tục chạy. Dùng môi trường Python M2, mở hai terminal ở `slr-m2/`. Terminal 1 chạy M2 offline ở cổng 8766:

   ```text
   python -m deployment.m2.server --host 127.0.0.1 --port 8766 --inference-mode local
   ```

   **[AGENT]** Terminal 2 chấm cặp. Thay `PI_HOST` bằng địa chỉ Pi và `PATH_TO_MKV` bằng đường dẫn video vừa chép:

   ```text
   python -m deployment.m2.inject_video_test --base-url http://127.0.0.1:8766 --live-url http://PI_HOST:8765 --video "PATH_TO_MKV" --expected "Anh" --out anh-pilot.json
   ```

Giữ video và báo cáo có dữ liệu người ký trên thiết bị dùng để thử. Chỉ chia sẻ số liệu hoặc mô tả kết quả chẩn đoán.

## Thực hiện

1. Mở một phiên mới cho mỗi dòng phiếu. Chờ máy sẵn sàng, ký liền một câu theo nhịp tự nhiên rồi hạ tay. Chờ máy chốt và kết thúc phiên trong giới hạn đã kiểm tra.
2. **[AGENT]** Ghép bản ghi, chuỗi gloss realtime chưa sửa tay và kết quả offline theo **mã lượt**. Trước phiên tiếp theo, chép hai file và chấm cặp như ở lượt chẩn đoán. Đổi `--video` sang bản ghi vừa chép, `--expected` thành nguyên ô **Chuỗi gloss tham chiếu** và `--out` theo mã lượt, lần thử. Ví dụ cho `QU-V1-L01`, lần 1: `--expected "Mẹ | Cần | Uống | Nước" --out QU-V1-L01-a1.json`. Ghi tên bản ghi và báo cáo cặp vào phiếu.
3. **Vòng 2:** Mỗi người thực hiện lại toàn bộ danh sách theo đúng thứ tự của vòng 1.
4. Ký nhầm, thiết bị gián đoạn hoặc bản ghi thiếu: đánh dấu `Không hợp lệ`. Lượt không hợp lệ: ghi lý do và chạy lại cùng mã lượt. Giữ dòng cũ, thêm dòng mới và tăng **Lần thử**. Nếu ký đúng và bản ghi đầy đủ mà máy không ra gloss nào, vẫn ghi `Hợp lệ`.

## Tính và đọc kết quả

- **[AGENT]** Chỉ tính những lượt hợp lệ có cả kết quả realtime và offline. Lấy lần hợp lệ đầu tiên của mỗi mã lượt. Tổng hợp cả buổi chưa tự động: giữ phiếu đã điền và các báo cáo cặp JSON.
- **[AGENT]** Tính riêng cho realtime và offline: **GER (%) = 100 × tổng (gloss sai + thiếu + thừa) / tổng số vị trí gloss tham chiếu**. Đếm cả các vị trí có nhãn lặp. Báo hai GER và chênh lệch `realtime − offline` theo điểm phần trăm.
- **[AGENT]** So ba người trên cùng mẫu và cùng vòng. So vòng 1 với vòng 2 trên cùng người, mẫu và cấu hình. Ghi số lượt hợp lệ và số cặp vòng ghép được.
- Kết quả mô tả ba người ký, hai vòng và các câu đã thử. Phần đánh giá chênh lệch theo độ dài được theo dõi ở [issue #42](https://github.com/Violetta147/PBL6/issues/42).
