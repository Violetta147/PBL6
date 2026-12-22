# Kiểm thử tự căn trên Pi 4

Dùng riêng với PWM phần cứng GPIO12/13, webcam USB số 0 và nguồn riêng chung GND. Bản thử nằm trên nhánh `iot/pan-tilt-bench`. Dịch vụ SLR đang chạy trên Pi cung cấp địa chỉ Vision. Laptop chạy MediaPipe theo [hướng dẫn M2 của nhóm](https://github.com/Violetta147/PBL6/blob/main/slr-m2/deployment/m2/PI4_M22_RUNBOOK.md). Nếu đã có đường hầm đến Vision ở cổng 8767, dùng cấu hình hiện tại.

## Chuẩn bị

1. Để adapter servo tắt. Kiểm tra dây chùng, màn hình và webcam gắn chắc. Kết thúc lượt ký đang mở. Trong lúc căn chỉ một tiến trình sử dụng webcam.
2. Trên Pi, từ thư mục `iot/pi4_bench` của bản thử, chạy các lệnh dưới đây. Bản sao thử nghiệm trên Pi hiện ở `~/pbl6-servo-diag/framing`.
3. Kiểm tra `running` và `draining` đều false. Để người dùng đứng đối diện, thấy vai và hông. Preview chỉ đo hình. Nếu tiến trình dừng vì thiếu người, đứng vào khung rồi chạy lại.

```bash
curl -fsS http://127.0.0.1:8765/api/health
~/pbl6-venv/bin/python smart_camera.py preview
```

## Đo chiều và tự căn

4. Bật adapter, giữ tay ngoài gá, chuẩn bị rút điện nếu vướng hoặc rè liên tục. Để cảnh tĩnh, có chi tiết, tránh người đi ngang. Chạy lệnh dưới đây. Mỗi trục đi từ 1500 đến 1550 µs và trở lại. Phần mềm đo dịch chuyển cảnh trên ảnh. Ghi lại hai số sau `CALIBRATED --signs`. Nếu đo không đạt, kiểm tra nguồn, dây và cảnh rồi đo lại.

```bash
~/pbl6-venv/bin/python smart_camera.py calibrate
```

5. Cho một người đứng hơi lệch, hai tay buông. Nhập đúng hai số vừa đo, theo thứ tự PAN rồi TILT. Chỉ bấm bắt đầu lượt ký trên kiosk khi thấy `LOCKED`. Có 12 giây để bắt đầu và tối đa 30 giây giữ góc từ khi phát hiện phiên. Kết thúc lượt ký trước hạn. Phần mềm thả webcam cho M2 và giữ nguyên xung đến khi phiên kết thúc hoặc hết hạn. Khi dừng, chương trình tắt xung, góc có thể trôi dưới tải. Ngắt adapter sau lượt thử.

```bash
read -r -p 'Hai số PAN TILT cách nhau bằng dấu cách: ' pan tilt
~/pbl6-venv/bin/python smart_camera.py align --signs "$pan" "$tilt"
```

Mỗi lượt bắt đầu tại tâm sau khi có 4 khung ổn định, điều chỉnh từng trục theo bước 15 µs trong 1430–1570 µs. Nếu vượt phạm vi, bước gần trục giữa hơn. Camera chỉ xoay. Khi đứng quá gần cần lùi lại. Dùng Ctrl+C để dừng, rút adapter ngay nếu bị kẹt. Nếu mất SSH, kiểm tra nguồn tại chỗ trước khi chạy lại.

## Các ca cần quan sát

| Tình huống | Điều kiện đạt |
|---|---|
| Ghế trống, preview | NO_POSE, hết hạn, không quay |
| Một người ở giữa | CENTERED, kiểm tra trên hình thấy từ đầu đến đầu gối |
| Lệch trái, sau đó lệch phải ở hai lượt | PAN giảm sai lệch, về vùng giữa hoặc dừng LIMIT |
| Người cao, thấp hoặc đổi độ cao ghế | TILT điều chỉnh đúng chiều, không gồng |
| Gần hoặc xa quá | STEP_BACK hoặc MOVE_CLOSER khi đủ điểm, NO_POSE nếu bị cắt vai/hông |
| Che vai hoặc rời khung khi căn | Dừng hiệu chỉnh khi mất điểm tin cậy |
| Ngắt Vision trong môi trường thử riêng | Dừng khi lỗi kết nối hoặc phản hồi quá cũ, nhả PWM |
| Ký sau LOCKED | Kiosk nhận webcam, tay vươn rộng và giơ cao vẫn đủ hình, góc giữ yên suốt lượt thử |
| Kết thúc phiên và chạy lại | PWM được nhả, webcam mở lại được, phiên trước không bị ghi đè |

Hợp đồng [pose-frame](https://github.com/Violetta147/PBL6/blob/main/slr-m2/deployment/m2/vision_backend.py) chỉ cung cấp [8 điểm](https://github.com/Violetta147/PBL6/blob/main/slr-m2/deployment/m2/classifier.py). Khung dọc ước lượng từ vai và hông của người đứng thẳng. Cần kiểm tra mắt thường đỉnh đầu, đùi và đầu ngón tay. Kiosk chưa tự gọi bước căn. Chạy lại `align` trước từng lượt thử. Giữ nguyên cấu hình M1 và trọng số C1.

Kiểm tra từ gốc repo bằng `python -m unittest discover -s iot/pi4_bench`. Để quay lại quy trình cũ, ngắt nguồn servo và dùng kiosk trực tiếp. Bản thử chạy theo lệnh và không cài dịch vụ tự khởi động.
