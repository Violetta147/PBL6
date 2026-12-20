# Khoa • Đấu dây Pi 4 Model B

**Pi đã bật PWM phần cứng ở GPIO12 và GPIO13** dùng [hướng dẫn tự căn với Vision](SMART_CAMERA.md). Hai chân đang là đầu ra, tuyệt đối không nối chúng với nhau.

Các bước dưới đây dành cho bài thử GPIO bằng `pi_bench.py` khi các chân còn ở chế độ input. Để adapter servo rút điện. Quân dùng [QUAN.md](QUAN.md) qua SSH. Tháo hẳn USB và dây UNO.

```text
Pi 4 (USB-C 5 V 3 A)
 ├─ GPIO17 / 27 / 22 ── R / G / B của LED có điện trở
 ├─ GPIO12 ──────────── tín hiệu PAN dưới MG995
 ├─ GPIO13 ──────────── tín hiệu TILT trên MG996R
 └─ GND ───────────┐
Adapter 5 V 4 A   │
   âm ─────────────┴─── hai dây âm servo, mỗi servo về trực tiếp điểm chia
   dương ────────────── hai dây đỏ servo, mỗi servo một nhánh
```

## 1. Kiểm tra chân trước khi nối

Quân chạy `check` khi chưa nối bộ thử. Nếu Pi có màn hình, quạt, HAT hoặc dây cũ, kiểm tra cả chân chúng đang dùng. Phần mềm không phát hiện hết thiết bị gắn ngoài. Giữ nguyên thiết bị khác, dừng nếu trùng chân.

**Mỗi lần đổi dây** ngắt adapter servo, nhờ Quân chạy `sudo poweroff`, chờ Pi tắt hẳn rồi rút USB-C. Đấu xong kiểm tra lại trước khi cấp nguồn Pi. Đếm từ chân 1 được đánh dấu trên bo, xác nhận bằng lệnh `pinout` nếu có. Hai cột lần lượt là lẻ và chẵn. Ví dụ chân vật lý 13 là GPIO27, còn GPIO13 nằm ở chân vật lý 33.

| Nối tới | BCM | Chân vật lý Pi | Dây |
|---|---:|---:|---|
| GND module LED | GND | 6 | Chân in GND hoặc − |
| R | 17 | 11 | Đỏ |
| G | 27 | 13 | Xanh lá |
| B | 22 | 15 | Xanh dương |
| Tín hiệu PAN | 12 | 32 | Vàng/cam của MG995 |
| Tín hiệu TILT | 13 | 33 | Vàng/cam của MG996R |
| Âm bộ chia servo | GND | 34 | Dây tham chiếu chung |

## 2. Chỉ LED

Nối bốn hàng đầu. Dùng module RGB âm chung, xác minh có điện trở nối tiếp riêng mỗi màu (mã 102 là 1 kΩ). Theo chữ trên module vì thứ tự chân có thể khác ảnh. Nếu LED rời, cần 3 điện trở riêng, ví dụ 1 kΩ mỗi màu. Nếu chân chung là + hoặc không rõ loại thì dừng. Không đưa 5 V vào GPIO. Chạy `led`, quan sát đỏ → xanh lá → xanh dương → vàng → tím → tắt. Nếu sai màu, ngắt điện rồi kiểm tra lại R/G/B.

## 3. Chuẩn bị nguồn động cơ

- Dây jumper tín hiệu dùng được. **Nếu chỉ có jumper mảnh và breadboard chưa biết định mức tải, dừng ở LED.** Dùng đầu jack, dây nguồn và bộ chia có định mức phù hợp dòng tải, đường chung chịu ít nhất 4 A. Không cho dòng động cơ đi qua Pi, breadboard hay một đôi jumper chung.
- Để đầu ra adapter rời mạch, kiểm tra bằng đồng hồ DC tại cọc vít. Que đỏ ở + và đen ở − phải cho khoảng +5 V. Rút điện trước khi đấu. Không suy cực tính từ màu dây nối dài. Không nối dương adapter tới bất kỳ chân Pi nào.
- Mỗi servo thường có đỏ vào +5 V, nâu/đen vào âm, vàng/cam vào tín hiệu. Đối chiếu đầu giắc gốc, lần từng dây qua đoạn nối. Âm mỗi servo về thẳng bộ chia, thêm dây riêng từ âm bộ chia đến GND chân 34. Không cấp nguồn servo từ Pi.
- Chưa xác nhận hai servo thực tế nhận tín hiệu 3,3 V hay adapter đủ dòng đỉnh cho cả hai. Nếu không đáp ứng, kiểm tra GND, nguồn, tín hiệu và thông số servo. Không thử chạm 5 V vào GPIO.

## 4. Thử lần lượt

1. Cố định thân motor, tháo webcam và tách tay đòn khỏi tải, tránh chạm chặn cơ khí. Xung tâm đầu tiên có thể làm trục xoay xa dù bước thử chỉ 10 µs. 1500 µs là tâm danh định để thử servo vị trí đã tháo tay đòn, không đảm bảo là góc giữa của gá.
2. Chỉ nối PAN theo bảng và nguồn riêng. Tháo đủ ba dây TILT. Khi Quân gặp câu hỏi OFF, xác nhận nguồn servo đang rút. Chờ màn hình hỏi TEST rồi mới bật adapter, rời tay khỏi trục và báo Quân. Quan sát dấu trên trục đi hai phía rồi về tâm. Ngắt nguồn servo ngay khi kết thúc hoặc có bất thường.
3. Tắt toàn bộ như bước 1, tháo PAN, chỉ nối TILT. Lặp lại. Ghi chiều tăng xung từng trục và có rung, nóng, kẹt hay sụt áp không.
4. Chỉ khi cả hai đạt riêng và dây nguồn đạt yêu cầu mới nối cả hai. Thử không tải trước. Cả hai nhận xung tâm ban đầu, sau đó PAN đi hai phía và về tâm, rồi TILT. Đỡ cụm để tránh rơi khi dừng xung. Chỉ lắp tải sau khi xác định hướng và khoảng trống cơ khí.

**Nếu rung, rít, nóng, xoay liên tục, mất SSH hay Pi reset** Khoa ngắt nguồn servo ngay, Quân nhấn Ctrl+C. Dừng xung không cắt nguồn. Không tăng bước để ép motor chạy.

Bản thử dùng xung phần mềm lgpio 50 Hz, mỗi bước 35 chu kỳ. Có thể rung dưới tải Linux. Chưa dùng để giữ tải lâu hay chạy tự động. Tham khảo [GPIO Pi](https://www.raspberrypi.com/documentation/computers/raspberry-pi.html), [chân vật lý](https://pinout.xyz/), [nguồn servo](https://docs.arduino.cc/learn/electronics/servo-motors/) và [giới hạn lgpio](https://abyz.me.uk/lg/py_lgpio.html#tx_servo).
