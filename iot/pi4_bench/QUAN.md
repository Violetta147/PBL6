# Quân • Chạy thử Pi 4 độc lập

Chạy từng lệnh trong terminal SSH tương tác trên Pi. Nếu dùng AI, yêu cầu AI giải thích từng kết quả rồi chờ xác nhận của người tại mạch. Không tự động trả lời OFF/TEST. Không nối UNO. Giữ nguồn servo tắt và cả hai giắc tháo rời đến hết bước LED. Khoa đọc [README.md](README.md).

## 1. Lấy code, tránh thay đổi kiosk

Nếu dùng ZIP, giải nén rồi vào thư mục chứa pi_bench.py. Nếu lấy GitHub, dùng thư mục mới trong home. Cần tài khoản có quyền đọc repo.

```bash
cd ~
git clone --depth 1 --single-branch --branch iot/pan-tilt-bench https://github.com/Violetta147/PBL6.git PBL6-pi4-check
cd ~/PBL6-pi4-check/iot/pi4_bench
git log -1 --oneline
```

Nếu đã có bản clone riêng này, dùng `git status -sb` để xác nhận đúng nhánh và sạch rồi `git pull --ff-only`. Sau mỗi lần khởi động lại, SSH vào Pi và cd lại thư mục. Không đổi nhánh trên thư mục đang chạy kiosk.

## 2. Kiểm tra trước khi đấu

```bash
cat /proc/device-tree/model
/usr/bin/python3 -V
id -nG
ls -l /dev/gpiochip0
command -v pinctrl
vcgencmd get_throttled
/usr/bin/python3 -c 'import lgpio; print(lgpio.__file__)'
/usr/bin/python3 pi_bench.py simulate
/usr/bin/python3 pi_bench.py check
```

- Nếu thiếu lgpio hoặc pinctrl trên Raspberry Pi OS, cài gói thiếu bằng `sudo apt update` và `sudo apt install python3-lgpio raspi-utils`. Dùng Python hệ thống. Nếu thiếu quyền gpiochip0, kiểm tra nhóm sở hữu. Nếu là gpio và tài khoản thiếu nhóm, chạy `sudo usermod -aG gpio "$USER"`, đăng xuất rồi SSH lại.
- Cần Pi 4 Model B, GPIO 17/27/22/12/13 là input, không có chủ sử dụng và dòng CHECK OK. Nếu báo bận, gửi nguyên log và kết quả `pinctrl get 12,13,17,22,27`. Không ép đổi chế độ chân. Kiểm tra HAT, màn hình, quạt, chương trình dùng GPIO và nguồn nếu có cảnh báo.
- Khi bài thử kết thúc, chương trình trả các GPIO đã dùng về input rồi nhả chân. Nếu bản cũ để lại chân ở output, khởi động lại Pi khi nguồn servo đã ngắt, rồi chạy lại `check`.
- Chờ Khoa báo đã sẵn sàng. Trước mỗi lần đấu dây, chạy `sudo poweroff`, chờ Pi tắt và rút điện. Sau khi nối, khởi động lại và chạy check. Không chạy đồng thời hai phiên.

## 3. LED rồi từng trục

**LED** • Chỉ nối LED âm chung đã kiểm tra điện trở. Gõ LED khi được hỏi.

```bash
/usr/bin/python3 pi_bench.py led
```

Khoa xác nhận đỏ → xanh lá → xanh dương → vàng → tím → tắt. Nếu chỉ có dây jumper mảnh và breadboard để tải dòng servo, dừng tại đây.

**Động cơ** • Xác nhận có nguồn riêng, đường cấp đủ dòng, GND chung, đã tháo tải và tháo tay đòn khi thử tâm. Chỉ dùng 1500 µs nếu phù hợp servo vị trí đang thử. Thay bằng tâm đã đo nếu có. Mỗi lần chọn đúng một lệnh. Gõ OFF khi Khoa xác nhận adapter đã tắt. Chờ chương trình hỏi TEST, Khoa bật adapter, tay rời trục và báo sẵn sàng rồi Quân mới gõ TEST.

Chỉ PAN dưới, tháo TILT hoàn toàn.

```bash
/usr/bin/python3 pi_bench.py pan --pan-us 1500
```

Chỉ TILT trên, tháo PAN hoàn toàn.

```bash
/usr/bin/python3 pi_bench.py tilt --tilt-us 1500
```

Cả hai khi từng trục đã đạt, nguồn và cơ khí phù hợp.

```bash
/usr/bin/python3 pi_bench.py pair --pan-us 1500 --tilt-us 1500
```

Kỳ vọng mỗi trục đi tâm → +10 → tâm → −10 → tâm (µs). Cặp thử PAN trước, TILT sau. Trục kia nhận xung tâm. Không có cảm biến phản hồi, cần nhìn thực tế. Ngắt adapter ngay khi xong, rung, kẹt hoặc mất SSH. Ctrl+C dừng chương trình nhưng không cắt điện.

**Gửi lại** log check, màu thực tế, chiều PAN/TILT khi tăng xung, tâm từng trục, dấu hiệu rung hoặc reset, kết quả `vcgencmd get_throttled` sau thử. Không thay model hay chạy tracking trong bài này.
