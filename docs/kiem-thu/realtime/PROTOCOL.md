# PBL6-RT-01 — Kiểm thử ký trực tiếp trên kiosk

**Mục tiêu:** Đo độ đúng của chuỗi gloss và của câu máy tạo, rồi xem kết quả có giữ được qua hai vòng hay không. Bộ ca `80g-01` bao phủ **80/400 gloss** theo bảng nhãn SL-GCN. Số này mô tả phạm vi mẫu câu trong bộ test. Chỉ báo độ phủ đã đo sau khi nhóm ký thật trên kiosk.

## Đơn vị kiểm thử

- **Test case** là tình huống cần kiểm tra, ví dụ nghỉ giữa câu hoặc ký hai câu liên tiếp.
- **Mẫu câu** gồm chuỗi gloss cần ký và ý câu cần giữ. Ví dụ, `Em | Không cần | Bút chì` là một mẫu câu có ba gloss. **Mẫu không ký** quy định một hành vi, ví dụ đứng yên.
- **Vòng** là một đợt thực hiện đủ sáu test case. Vòng 2 lặp nguyên vòng 1: cùng người, mẫu, thứ tự, cách thực hiện và cấu hình. Nếu ký nhầm câu hoặc camera, Vision bị gián đoạn, ghi “Không hợp lệ” và lý do. Giữ dòng đó rồi thêm dòng cùng người, mẫu và vòng để thực hiện lại. Chỉ dùng kết quả hợp lệ đầu tiên để tính điểm.
- **Thứ tự câu trong ca** dùng ở C3. Một ca có hai câu trong cùng cuộc hội thoại. Mỗi câu có một dòng kết quả.

## Cách đọc mã mẫu

**`C<test case>-<nhóm>-<số>`** cho biết tình huống kiểm thử, mẫu chung hay riêng và số thứ tự có hai chữ số.

- **Nhóm mẫu:** `CH` dùng chung cho cả ba người. `QU`, `MI`, `KH` lần lượt là mẫu riêng của Quân, Minh và Khoa.
- **Ví dụ:** `C1-CH-01` là mẫu chung số 01 của C1. `C1-QU-01` là mẫu riêng số 01 của Quân trong C1. `C2-CH-01` lấy lại câu của `C1-CH-01` và thêm khoảng nghỉ.
- **Hai câu trong C3:** Cả cặp dùng một mã, ví dụ `C3-CH-01`. Cột “Thứ tự câu trong ca” phân biệt câu 1 và câu 2. Mã mẫu được giữ nguyên ở cả hai vòng.

## Quan hệ giữa sáu test case

```mermaid
flowchart TD
    C1["C1 · Ký một câu bình thường"]
    C2["C2 · Nghỉ giữa câu rồi ký tiếp"]
    C3["C3 · Ký hai câu liên tiếp trong cùng cuộc hội thoại"]
    C4["C4 · Đứng yên, không ký"]
    C5["C5 · Có cử động nhưng không ký"]
    C6["C6 · Ký câu dài hơn"]

    C1 -->|"Dùng lại cùng câu, thêm khoảng nghỉ"| C2
    C1 -->|"Dùng lại hai câu, ký nối tiếp"| C3
    C1 -->|"Ghép cặp câu ngắn và câu dài cùng ý chính"| C6
    C4 -->|"Giữ thời gian quan sát, thêm cử động"| C5
```

**Hình 1. Quan hệ đối chiếu giữa sáu test case.**

C2 và C3 dùng đúng câu của C1. C6 thêm một chi tiết vào câu ngắn tương ứng. C4 và C5 có cùng thời gian quan sát. Dùng cột “Mẫu đối chiếu” trong [danh sách ca](manifest.tsv) để tìm mẫu gốc.

## Phân công mỗi vòng

| Test case | Mỗi người thực hiện |
| --- | --- |
| **C1 — Ký một câu bình thường** | 16 mẫu câu có 2–4 gloss. Sáu mẫu chung, mười mẫu riêng. |
| **C2 — Nghỉ giữa câu** | 4 mẫu chung từ C1, có khoảng nghỉ khoảng 2 giây ở chỗ đã ghi. |
| **C3 — Hai câu liên tiếp** | 3 cặp chung lấy từ C1, mỗi cặp có hai câu. |
| **C4 — Đứng yên, không ký** | 3 lần thực hiện cùng điều kiện, mỗi lần quan sát 10 giây. |
| **C5 — Cử động không mang nghĩa** | 4 hành vi chung, mỗi lần quan sát 10 giây. |
| **C6 — Ký câu dài** | 4 mẫu chung có 5 gloss. Mỗi mẫu ghép cặp với một câu ngắn ở C1, thêm một chi tiết và ký liền mạch. |

Mỗi người điền **37 dòng mỗi vòng**, gồm **30 câu ký và 7 mẫu không ký**. Mở phiếu của [Quân](phieu-a.tsv), [Minh](phieu-b.tsv) hoặc [Khoa](phieu-c.tsv). Tra [gloss theo người](gloss-theo-nguoi.tsv) để học đúng phần được giao.

## Điều kiện và cách ghi

1. **Cấu hình.** Dùng kiosk thật. Kiểm tra camera, Vision và chế độ tự chốt sau 4 giây nghỉ. Ghi cấu hình vào [phiếu cấu hình](cau-hinh.tsv) và điền mã vào phiếu chạy. Giữ cùng cấu hình trong hai vòng. Nếu bắt buộc đổi, dùng mã mới và báo riêng. Chỉ đối chiếu hai vòng khi cấu hình giống nhau.
2. **Khi ký câu.** Chờ kiosk sẵn sàng trước khi bắt đầu mẫu. Có nháp thì ghi ngay gloss và câu máy tạo trước khi sửa. Nếu chưa có nháp, chỉ chờ tối đa **10 giây sau khi ký xong**. Hết 10 giây thì ghi “máy chưa ra câu”. Không ghi thời gian nháp xuất hiện. Trước mẫu tiếp theo, kiểm tra camera và Vision còn hoạt động, phần gloss đang nhập đã trống. Nếu nháp của mẫu trước xuất hiện muộn, ghi vào phần ghi chú của mẫu trước. Riêng C3 giữ nguyên cuộc hội thoại giữa hai câu.
3. **Khi không ký.** Chỉ tính 10 giây quan sát khi camera và Vision hoạt động. Nếu mất kết nối giữa chừng, ghi “Không hợp lệ” và thực hiện lại. Điền “Có” ở cột “Tự ra kết quả khi không ký” nếu máy tự hiện gloss mới, tạo nháp hoặc phát tiếng. Nếu không có đầu ra mới, ghi “Không”. Để trống điểm gloss và điểm nghĩa.
4. **Giữ kết quả máy.** Chấm “Đúng” hoặc “Sai” cho gloss và nghĩa. Giữ cả kết quả sai hợp lệ. Nếu có sửa tay, ghi riêng trong phần ghi chú. Tránh tính điểm trên câu đã dùng để chỉnh mô hình, sửa prompt hoặc đổi tham số. Có thể chạy lại câu đó để xác nhận lỗi đã hết.

## Dấu hiệu cần ghi

| Điều kiện | Dấu hiệu | Cách ghi và chấm |
| --- | --- | --- |
| **C2:** Dừng giữa câu khoảng 2 giây, dưới ngưỡng tự chốt 4 giây. | Nháp xuất hiện trong lúc đang nghỉ. | Điền “Không đạt” ở cột “Chốt hoặc chuyển câu”, ghi “chốt sớm”. Nếu phần ký tiếp sang câu mới, ghi thêm “tách một câu thành hai”. Nếu nháp chỉ hiện sau khi ký hết câu, điền “Đạt”. Nếu không có nháp, ghi “Không chấm” ở cột này và chấm sai nghĩa. |
| **C3:** Ký câu 1 rồi ký câu 2 trong cùng cuộc hội thoại. | Kiosk nhập hai câu làm một hoặc câu 2 còn gloss của câu 1. | Ở dòng câu 1, điền “Đạt” ở cột “Chốt hoặc chuyển câu” nếu hai câu tách riêng và câu 2 không lẫn gloss. Nếu gộp, lẫn gloss hoặc câu 1 chưa chốt sau 10 giây, điền “Không đạt” và ghi lý do. Nếu câu 1 chưa chốt, để câu 2 ở trạng thái “Chưa chạy”. |
| **C4/C5:** Đứng yên hoặc chỉ thực hiện động tác được giao. | Có đầu ra dù người đứng trước camera không ký. | Điền “Có” và ghi máy đã hiện hoặc phát gì. Hai test case này tính riêng khỏi điểm gloss và nghĩa. |
| **Mẫu câu:** So kết quả máy với đáp án. | Thiếu, thừa, sai gloss, sai thứ tự hoặc thay đổi ý câu. | Sai chuỗi gloss nếu sai bất kỳ phần nào của chuỗi. Chấm nghĩa riêng. Ví dụ, bỏ “không” trong “Em không cần bút chì” là sai nghĩa. |

## Tổng hợp điểm và độ ổn định

- **Chuỗi gloss đúng:** Số câu có đủ gloss, đúng thứ tự chia cho số câu ký hợp lệ. Nếu kiosk không nhận được gloss nào, chấm sai gloss.
- **Câu giữ đúng nghĩa:** Số câu máy tạo giữ đủ ý chia cho số câu hợp lệ trong cấu hình có tạo nháp. Diễn đạt khác vẫn đúng nếu giữ đúng người, hành động, đối tượng, phủ định, thời điểm và các chi tiết mà mẫu có nêu. Chưa ra câu sau 10 giây thì chấm sai nghĩa và ghi riêng trong phiếu. Nếu cấu hình không có nháp để chấm, ghi “Không chấm” và ghi rõ ở bảng tổng hợp.
- **Không tự ra kết quả:** Số mẫu không ký mà máy không tự đưa ra kết quả chia cho số mẫu không ký hợp lệ. Ghi riêng C4 và C5.

Điền [bảng tổng hợp](tong-hop.tsv) theo người, test case và vòng. Với C2 và C3, ghi riêng số đạt về chốt hoặc chuyển câu. C3 tính theo cặp, lấy kết quả ở dòng câu 1. Khi so C2, C3 hoặc C6 với C1, đối chiếu đúng câu gốc, người ký, vòng và cấu hình. Với dòng **Đối chiếu 1–2**, chỉ ghép kết quả của **cùng người, cùng mẫu, cùng cấu hình** có điểm ở cả hai vòng. Ghi **Số đạt** nếu cả hai vòng đạt, **Số sai** nếu cả hai vòng không đạt, và **Số đổi đúng/sai** nếu hai vòng khác nhau. Tỷ lệ đạt ở dòng đối chiếu là số cặp đạt cả hai vòng chia cho số cặp có kết quả. Báo cả số cặp không ghép được trong ghi chú.

Dòng “Cả nhóm” gộp mẫu chung và mẫu riêng. Chỉ so giữa người ký trên **các mẫu chung**. C6 cho biết kết quả trên bốn cặp đã chọn, vì câu dài có thêm chi tiết. Hai vòng cho biết độ lặp lại của bản kiosk trong buổi thử, với ba người và những mẫu đã đo.
