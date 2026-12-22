# Smart Camera • Thử LED và pan–tilt trên bàn

**BENCH_V3 gồm hai chương trình.** Khoa nạp [UnoBench.ino](UnoBench/UnoBench.ino) một lần vào Arduino Uno R3. Bạn giữ Pi chạy [bench.py](bench.py) theo [phiếu thao tác Pi](PI_HANDOFF.md). Dùng cả hai file cùng phiên bản. V3 kiểm tra phần cứng theo lệnh, chưa tự bám người, chưa đọc camera và chưa dùng mô hình nhận dạng ký hiệu.

**Có thể thử USB và LED ngay khi tháo cả hai servo và cách ly nguồn 5 V của servo.** Chưa thử động cơ qua hai jumper nhỏ và thanh nguồn breadboard. Xem mục 2 trước khi cấp điện.

## 1. Một lệnh đi qua hệ thống như thế nào?

```text
Bạn chọn bài test trên Pi 4
          │
          ▼
bench.py  ───── USB Serial 115200 ─────►  UnoBench.ino
  │         số thứ tự + lệnh + giá trị      │
  │                                         ├─ D3/D5/D6 → LED RGB
  │                                         ├─ D9  → PAN dưới, quay ngang
  ◄──── OK/ERR + số thứ tự + chi tiết ──────┴─ D10 → TILT trên, ngẩng/cúi
  │
  ▼
Đọc log trên Pi và quan sát đèn, trục tại mạch
```

- **Pi chọn việc cần làm.** Script kiểm tra đúng firmware, xem trạng thái, gửi từng lệnh và đợi phản hồi đúng thứ tự, trục và giá trị. Khi điều khiển trục, Pi gửi `PING` khoảng mỗi 0,2 giây để báo còn kết nối.
- **UNO tạo xung.** Thư viện Servo duy trì xung đều giữa các lệnh USB. Lúc khởi động cả hai chân ở mức thấp. `ARM` mới bắt đầu phát xung giữa. `MOVE` thay đổi xung trong khoảng đã đặt. Đèn dùng từng kênh bật/tắt.
- **Bạn kiểm tra kết quả thật.** Ví dụ `TX 8 MOVE PAN 1510` và `RX OK 8 MOVE PAN 1510` cho biết UNO nhận lệnh đặt xung 1510 µs. Không có cảm biến phản hồi góc về Pi. Nếu ACK đúng nhưng camera đứng yên, kiểm tra điện, dây, tải và vùng chết servo.
- **Hết bài hoặc có sự cố.** `STOP` khóa lệnh, giữ xung cuối. Mất `PING` ít nhất 1 giây khi đang ARM cũng khóa và bật LED đỏ. UNO còn điện mới duy trì được xung. Rút USB hoặc reset có thể mất lực giữ. Luôn đỡ cơ cấu và cắt nguồn servo bằng tay. Đừng dựa vào phần mềm để ngắt điện.

**Hướng ghép vào kiosk sau khi thử đạt** — Lấy tọa độ vai từ luồng Vision có sẵn để căn ngang trước khi ký. Giữ góc cố định suốt lượt ký để tránh camera tự tạo chuyển động trong video. Chỉ nối màu LED với trạng thái thật sau khi xác định đúng thứ tự kênh. Đây là đề xuất cho bước sau.

### Vì sao dùng UNO?

Pi có thể điều khiển trực tiếp nếu bố trí phần tạo xung thích hợp. Ở đây UNO có sẵn, dùng Timer1 tạo xung và tự xử lý mất liên lạc ngay khi Pi bận. USB mang lệnh và nuôi logic UNO. ESP32-S3 hoặc STM32 cũng làm được với firmware, chân và mức tín hiệu tương ứng. Có chân 5 V trên một board không đảm bảo đường đó cấp đủ dòng cho động cơ. PCA9685 là IC tạo 16 kênh PWM qua I²C, có thể thay phần tạo xung khi cần nhiều kênh. Hai trục này dùng được UNO sẵn có.

## 2. Đấu dây và kiểm tra trước khi cắm điện

```text
Adapter Pi 5 V / 3 A ─USB-C─► Pi 4 ─USB dữ liệu A–B─► UNO
                                                       │
                                    D3 / D5 / D6 / GND └─► R / G / B / GND

Adapter servo 5 V / 4 A DC       Đầu chia đủ dòng, hai nhánh riêng
              +5 V ────────────┬─► đỏ MG995
                               └─► đỏ MG996R
               0 V ────────────┬─► nâu MG995
                               ├─► nâu MG996R
                               └─► GND UNO (dây tham chiếu)

     D9 UNO ─────────────────────► vàng MG995  (PAN)
    D10 UNO ─────────────────────► vàng MG996R (TILT)
```

1. Rút cả USB và hai nguồn trước khi đổi dây. Tách dây rời, bọc đầu kim hở. Lần theo từng chân thật từ giắc gốc qua dây nối dài. Màu dây nối dài và vạch đỏ/xanh breadboard không xác nhận cực tính. Xem đúng chữ GND trên UNO. **Không nối +5 V servo tới 5V, VIN, jack nguồn UNO hoặc Pi.**
2. Module LED cần loại GND chung. Kiểm tra nhãn từng kênh và điện trở hạn dòng. Nếu chưa chắc có điện trở trên module, thêm 330–470 Ω nối tiếp từng màu. Với LED bốn chân rời phải có điện trở riêng cho từng kênh. Để LED dùng GND UNO.
3. Đường động cơ cần cả dây dương lẫn dây về đủ dòng, đầu nối chắc, phân nhánh ngay ở nguồn. Dùng đầu chia/đầu kẹp có định mức phù hợp và dây nguồn ngắn. Không để dòng hai động cơ đi qua jumper mảnh, breadboard, UNO hoặc cáp USB. Dây tín hiệu và GND tham chiếu có thể dùng jumper.
4. Tem BI24-050400-I ghi 5 V DC / 4 A, tâm dương. Tách khỏi tải, dùng đồng hồ thang V DC, que đen COM đặt ở cực dự kiến âm, que đỏ cổng V ở cực dự kiến dương. Phải đọc xấp xỉ **+5 V** ngay tại đầu ra chia. Nếu thấy −5 V, hai que đang ngược cực. [Cách đo DC của Fluke](https://www.fluke.com/en-us/learn/blog/digital-multimeters/how-to-measure-dc-voltage-with-a-digital-multimeter). Tránh chạm chập. Ngắt nguồn trước khi đấu lại. Nếu chưa xác minh được cực hoặc định mức dây, chỉ thử USB và LED.
5. Giữ chắc thân servo, tháo tải và liên kết cơ khí trước thử điểm giữa. Hai động cơ cùng giữ lực vẫn có thể hút dòng lớn dù chương trình chỉ dịch một trục mỗi lần. Định mức 4 A trên tem chưa chứng minh điện áp ổn định khi hoạt động. Nếu rung, kẹt, hú, dây ấm, UNO reset hoặc điện áp sụt, cắt nguồn động cơ ngay.

## 3. Phân công và thứ tự thử

| Bước | Khoa tại mạch | Bạn điều khiển Pi | Dấu hiệu đạt |
|---|---|---|---|
| 1. Nạp | Tháo cả hai giắc servo và nguồn servo. USB vào laptop. Arduino IDE mở `UnoBench/UnoBench.ino`, chọn Arduino Uno, COM đúng, thư viện Servo 1.2.2 rồi Upload. | Chạy `python3 bench.py simulate` nếu muốn xem kế hoạch. | IDE báo nạp xong. Mô phỏng chỉ in các bước. |
| 2. USB | Đóng Serial Monitor, rút USB laptop, chuyển sang Pi. | `ports` rồi `ping`. | V3, IDLE, hai xung 0. |
| 3. RGB | Quan sát LED. | `rgb`. | Đỏ, xanh lá, xanh dương, vàng, tím, tắt. |
| 4. Một trục | Ngắt nguồn trước khi thay dây. Chỉ nối PAN, sau đó chỉ TILT. Tháo tải. | `servo` với đúng trục. | Trục đi hai phía rồi về tâm. Ghi chiều khi tăng xung. |
| 5. Cả cặp | Nối cả hai khi đã kiểm tra từng trục. | `pan-tilt`. | Đặt tâm lần lượt, dịch PAN rồi TILT. Trục kia giữ vị trí. |

[Lệnh chép chạy từng bước trên Pi](PI_HANDOFF.md). Với bước 4–5, nguồn servo **tắt** khi mở cổng, gõ `OFF` để xác nhận. Khi Pi hỏi `TEST`, người tại mạch bật nguồn, tránh cơ cấu rồi báo sẵn sàng. Chỉ lúc đó mới gõ `TEST`. Ngắt nguồn servo ngay khi xong hay lỗi.

### Các nút chỉnh và cách đọc lỗi

| Cần kiểm tra | Thao tác |
|---|---|
| Tâm và hướng | `--center-us` đặt xung tâm theo micro giây. `--delta-us 10` thử tâm +10 → tâm → tâm −10 → tâm. Ví dụ 1500 → 1510 → 1500 → 1490 → 1500. Chiều thực phụ thuộc cách lắp. Biên độ nhỏ không giới hạn cú quay đầu tiên tới tâm. |
| Phạm vi | Delta 5–20 µs. Cả dải phải nằm trong 1000–2000 µs. UNO chặn bước lớn hơn 20 µs và hai lệnh MOVE cách nhau dưới 150 ms. Đây là giới hạn phần mềm, cần xác minh giới hạn cơ khí riêng. |
| Theo dõi | Thêm `--verbose` để xem TX/RX. `status --port "$P"` đọc xung đang ra, 0 là chưa phát. Mở lại cổng có thể reset UNO nên lưu log trong chính lần thử. |
| Đèn sai màu | Tắt điện. Kiểm tra chân R/G/B theo nhãn. Nếu nhầm, sửa dây hoặc `RGB_PINS` trong sketch rồi nạp lại. |
| `Thiếu ACK`, `ACK sai`, `TIMEOUT` | Ngắt nguồn servo, kiểm tra cáp, phiên bản, GND và log. Pi trả mã lỗi khi thiếu cả ACK của STOP. Không tự chạy lại khi trục còn điện. |
| `RESET_WITH_SERVO_POWER_OFF` hoặc `HOLD` | Tắt nguồn servo rồi reset UNO. Mỗi lần khởi động chỉ chấp nhận một lượt thử động cơ. |
| `MOVE_RANGE_OR_RATE` | Kiểm tra tâm, delta và nhịp gửi. Không bỏ giới hạn để ép chạy. |

## 4. Căn cứ và kiểm thử

- [Pan-tilt tracker](https://github.com/DuncNam/pan-tilt-tracker) cũng dùng Pi, USB Serial 115200, Uno và lệnh độ rộng xung. [AI vision tracker](https://github.com/tohma-k/ai-vision-tracker) dùng nguồn riêng cho cặp servo tải webcam. Bản này ưu tiên kiểm tra từng trục trước khi thêm vòng bám hình ảnh.
- [Arduino Servo AVR](https://github.com/arduino-libraries/Servo/blob/1.2.2/src/avr/Servo.cpp) và [pySerial](https://pyserial.readthedocs.io/en/latest/pyserial_api.html) là cơ sở cho phần tạo xung, đọc phản hồi bị tách đoạn và giới hạn thời gian chờ. [UNO và auto-reset](https://docs.arduino.cc/retired/boards/arduino-uno-rev3-with-long-pins/) giải thích vì sao cần tắt nguồn servo khi mở cổng.
- [Arduino hướng dẫn cấp nguồn](https://docs.arduino.cc/learn/electronics/servo-motors/), [TowerPro MG996R](https://towerpro.com.tw/product/mg996r/) và [Adafruit về tiếp xúc breadboard](https://forums.adafruit.com/viewtopic.php?t=221756). TowerPro công bố dòng kẹt trục MG996R là 1,4 A. Tránh dùng giá trị này để suy ra dòng chính xác của cả bộ gá mượn.

Chạy từ thư mục này, cần Python 3, pytest, g++ C++17 và Arduino CLI đã cài AVR core cùng Servo. Kiểm tra pytest có thực sự chạy các ca C++ nếu máy thiếu g++.

```bash
python -m py_compile bench.py tests/test_bench.py
python -m pytest -q -rs tests
arduino-cli compile --fqbn arduino:avr:uno UnoBench
```

Bộ thử trên máy tính ghép Python với chính sketch qua cổng và đồng hồ mô phỏng trong `tests/`. Chưa đo xung bằng thiết bị, thử tải, độ sụt áp, màu, góc hoặc hướng quay thực.
