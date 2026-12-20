# Pi 4 • Bàn giao Smart Camera BENCH_V3

**Gửi AI hỗ trợ Pi** — Hướng dẫn từng bước, chờ người tại mạch xác nhận kết quả từng bước. Chỉ thử USB và RGB cho đến khi Khoa xác nhận đã thay đường nguồn servo bằng dây và đầu chia đủ dòng, đo đúng cực và tháo tải. Không tự chạy lệnh servo, gõ hộ OFF/TEST hay khởi chạy nền. Không sửa kiosk, model hoặc cấu hình camera.

Khoa nạp `UnoBench.ino` V3 rồi chuyển cáp USB từ laptop sang Pi. Bạn chạy `bench.py` trên Pi. Không cần webcam, AI, Git hay Arduino IDE trên Pi. Dùng một cửa sổ SSH tương tác. Mỗi lần mở cổng có thể reset UNO.

## 1. Chuẩn bị và thử đèn

Khoa rút nguồn servo, tháo cả hai giắc servo và tháo dây từ adapter tới UNO. Chỉ giữ UNO, RGB và USB. Chép `PBL6_Pi_V3.zip` vào thư mục nhà trên Pi. Nếu đã giải nén, vào thư mục chứa `bench.py` và bỏ qua hai dòng đầu.

```bash
unzip ~/PBL6_Pi_V3.zip -d ~/pbl6-bench-v3
cd ~/pbl6-bench-v3
python3 bench.py simulate
/usr/bin/python3 -c 'import serial, serial.tools.list_ports' || sudo apt install -y python3-serial
/usr/bin/python3 bench.py ports
```

Chọn đúng cổng vừa xuất hiện sau khi cắm UNO. Thay ví dụ dưới đây nếu máy hiện `/dev/ttyACM0` hoặc tên khác. Nếu không rõ, so danh sách trước và sau khi cắm USB.

```bash
P=/dev/ttyUSB0
/usr/bin/python3 bench.py ping --port "$P" --verbose
/usr/bin/python3 bench.py rgb --port "$P"
```

Đạt khi có `BENCH_V3 IDLE | PAN=0 TILT=0 us`, `OK USB Serial` và **nhìn thấy** đỏ → xanh lá → xanh dương → vàng → tím → tắt. ACK chỉ xác nhận UNO đã nhận lệnh. Nếu chưa đạt, dừng và gửi log.

## 2. Thử từng trục với Khoa, sau đó thử cả cặp

**Mỗi lần chỉ chọn một lệnh.** Khoa đấu khi đã cắt điện. D9 → PAN dưới, D10 → TILT trên. Nguồn riêng 5 V cho servo, GND chung với UNO, tuyệt đối không nối dương nguồn servo vào UNO. Chỉ dùng giá trị tâm đã kiểm tra cho từng servo vị trí tháo tải. `1500` dưới đây là ví dụ. Ngay lệnh ARM đầu có thể làm trục quay xa.

1. Khoa xác nhận nguồn servo đang tắt, trục không tải, tay rời cơ cấu. Chạy một lệnh rồi gõ `OFF`. Đợi Pi báo `IDLE` và hỏi `TEST`.
2. Khoa bật nguồn servo, sẵn sàng ngắt ngay và báo đã sẵn sàng. Bạn mới gõ `TEST`. Nếu có bất thường, Khoa ngắt nguồn ngay, bạn bấm Ctrl+C.
3. Khoa ngắt nguồn servo ngay khi xong hoặc lỗi. `STOP` và `HOLD` vẫn phát xung. Trước khi đổi dây, rút cả USB. Nếu còn `HOLD`, ngắt nguồn servo rồi reset UNO.

**Chỉ nối PAN**
```bash
/usr/bin/python3 bench.py servo --port "$P" --axis pan --center-us 1500 --delta-us 10 --verbose
```

**Chỉ nối TILT**
```bash
/usr/bin/python3 bench.py servo --port "$P" --axis tilt --center-us 1500 --delta-us 10 --verbose
```

**Nối cả hai sau khi từng trục đã đạt**
```bash
/usr/bin/python3 bench.py pan-tilt --port "$P" --pan-center-us 1500 --tilt-center-us 1500 --delta-us 10 --verbose
```

Kỳ vọng PAN đi hai phía rồi về tâm, sau đó TILT làm tương tự. Cuối cùng có `HOLD` cùng xung tâm hai trục. Gửi lại cổng, lệnh, log cuối, màu thực tế, trục quay và chiều khi tăng xung. Không tự tăng biên độ nếu chưa nhìn thấy chuyển động.

**Nếu lỗi** — `Permission denied` thì kiểm tra `id -nG`, nếu thiếu nhóm `dialout` chạy `sudo usermod -aG dialout "$USER"` rồi đăng xuất SSH và vào lại. Cổng bận thì đóng Serial Monitor hoặc chương trình đang giữ cổng. `Thiếu ACK`, `TIMEOUT` hoặc sai phiên bản thì cắt nguồn servo, kiểm tra USB, GND và bản V3 trước khi thử lại.
