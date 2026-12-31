# Kiểm thử Text-to-Sign V2

Companion cho nhập hoặc chép lời thành bản nháp, xác nhận nghĩa rồi gửi. Màn hình Kiosk tự phát tin đủ điều kiện. Tin cũ có nút xem lại. Người gửi có thể sửa câu hoặc xác nhận gửi chỉ chữ nếu ý chưa được biểu diễn đầy đủ. Các clip theo từ/cụm thể hiện từ vựng theo thứ tự văn bản.

## Chuẩn bị thư viện cục bộ

Chạy các lệnh từ thư mục stt-app. Dùng thư viện đã được phép sử dụng để trình chiếu. Kiểm tra thư mục thật mà tiến trình Kiosk cổng 3100 đọc. Nếu thư viện của trang Đối chiếu chạy riêng ở cổng 3102, đặt đường dẫn tuyệt đối qua PBL6_VSL400_DIR. Mặc định Kiosk dùng .local/vsl400 dưới thư mục làm việc.

~~~bash
export PBL6_VSL400_DIR=/duong-dan-tuyet-doi/vsl400
python3 scripts/check-text-to-sign-media.py --decode --ids 107 169 348 285
~~~

Bỏ --ids để kiểm kê 400 clip. sources.json ánh xạ ID 07b 0–399 sang ID video sáu chữ số. File phát theo tên ID 07b, ví dụ 285.mp4. Nếu kho chưa có, scripts/prepare-comparison.py có thể chuẩn bị từ dữ liệu đã cấp quyền ở máy nhóm. Script chuẩn bị giữ lại file đích đã có, vì vậy dùng công cụ kiểm kê để phát hiện file lỗi riêng.

## Clip câu và bộ chữ

### Bật đánh vần để kiểm thử trên Pi

Minh hoặc Quân chạy trong `stt-app` trên nhánh `feat/text-to-sign-v2`. Cần Python 3, FFmpeg có libx264 và kết nối Internet lúc chuẩn bị. Dùng bản kiosk đã cài và build theo mục bên dưới. Nếu kiosk đang chạy dưới dạng dịch vụ, đặt hai biến môi trường cho đúng dịch vụ, dùng đường dẫn tuyệt đối và khởi động lại. Tránh chạy thêm tiến trình trùng cổng 3100.

~~~bash
# Chỉ chạy lần đầu. Không ghi đè catalog đã tạo.
python3 scripts/prepare-vsl-alphabet.py --kiosk-test

# Khởi chạy thủ công khi cổng 3100 trống
PBL6_TEXT_TO_SIGN=1 PBL6_TEXT_TO_SIGN_DIR="$PWD/.local/viesign-kiosk-test" npm start
~~~

Ghép điện thoại với kiosk, gửi từng tên từ Companion và kiểm tra thứ tự phát.

| Nội dung | Clip mong đợi |
| --- | --- |
| Khoa | K → H → O → A |
| Minh | M → I → N → H |
| Quân | Q → U → Â → N |
| Hà Nội | H → A → huyền, sau đó N → Ô → I → nặng |

Kiểm tra tin chỉ xuất hiện một lần và phát lại được. Các tên trên nằm trong danh sách thử tự động. Với từ lạ phù hợp, người gửi cần chọn **Xác nhận đánh vần**. Nếu thiếu clip, kiosk phải chặn chuỗi thiếu. Thử thêm “Em muốn uống sữa.” với VSL400 để kiểm tra luồng theo từ. Khi kết thúc, dừng bản thử và khôi phục hai biến về giá trị cũ trước khi chạy lại. Thư viện VSL400 được giữ nguyên. Trong phiên thử, danh mục mới thay thế danh mục bổ sung của tiến trình đó nên các clip câu hay quy tắc riêng trước đây sẽ không được nạp.

Để kiểm tra tự động trên máy phát triển có Chrome, sau khi tạo bộ thử và build, chạy riêng:

~~~bash
PBL6_TEXT_TO_SIGN=1 PBL6_TEXT_TO_SIGN_DIR="$PWD/.local/viesign-kiosk-test" npm run test:ui -- tests/ui/fingerspelling.spec.ts
~~~

### Căn cứ xác minh và giới hạn sử dụng

Công cụ tải khoảng 45 MB từ [VieSign-10K v1](https://zenodo.org/records/23610105), kiểm tra SHA-256, chuyển WebM sang MP4 H.264 không tiếng rồi giải mã lại từng tệp. Đã đối chiếu cả 34 tên WebM với danh sách video và cặp `_id` / `word` của [Danh mục QIPEDC, Bộ GD&ĐT](https://qipedc.moet.gov.vn/slang2) trong [dữ liệu WebGL](https://qipedc.moet.gov.vn/Build/AppDanhMucKHNN-Web.data.unityweb). Hậu tố vùng miền của tệp được giữ trong trường nguồn. Mã tra từ điển gồm D và bốn chữ số.

| Nhãn thiếu trong ISLR_447_all_rows.csv | E | K | L | O | Q | S | V | X | Y | Dấu nặng |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Tệp gốc, bỏ đuôi .webm | D0496 | D0502 | D0503 | D0506 | D0510 | D0512 | D0516 | D0517N | D0518N | D0528 |

QIPEDC ghi rõ D0528 là “dấu nặng”. Clip dùng nắm tay đi xuống, khác hình ngón út trong [Thông tư 17/2020/TT-BGDĐT, trang 6 PDF](https://congbao.cdnchinhphu.vn/CongBaoCP/VanBan/2020/6/31603/31697-1-2020671-67217-2020-tt-bgddt.pdf#page=6). Cần người dùng VSL đánh giá biến thể, nhịp và độ dễ hiểu trước khi triển khai chính thức.

Danh mục `--kiosk-test` ghi rõ phạm vi kiểm thử học tập nội bộ và người đối chiếu là Codex. Cờ `approved` ở đây chỉ bật phát thử theo nhãn đã đối chiếu. Không sao chép danh mục này vào bản chính thức. Trang Zenodo ghi CC BY 4.0, còn `VieSign10K/README_447.md` yêu cầu kiểm tra điều kiện của từng nguồn. Xác minh quyền với QIPEDC trước khi trình chiếu công khai hoặc phân phối lại. Git chỉ lưu công cụ, tài liệu và kiểm thử.

Nếu chỉ cần xem và duyệt từng clip, chạy `python3 scripts/prepare-vsl-alphabet.py` không kèm tùy chọn. Danh mục ở `.local/viesign-review/` vẫn tắt đánh vần. Mở `Khoa.m3u` trong VLC để xem thử.

### Cấu hình thư viện đã duyệt

PBL6_TEXT_TO_SIGN_DIR trỏ tới thư mục clip bổ sung, mặc định .local/text-to-sign. Mỗi khóa có tên file cố định, ví dụ abc_k.mp4, tone_nang.mp4 và phrase_help.mp4. Danh sách chữ và dấu đầy đủ nằm tại scripts/text-to-sign-alphabet.csv. Chữ Ă, Â, Đ, Ê, Ô, Ơ, Ư được giữ nguyên. Sau mỗi tiếng, ký hiệu dấu thanh phát sau các chữ. Khi thiếu chữ hoặc dấu, Companion không gửi được chuỗi đánh vần thiếu. Hãy duyệt quy ước, nhịp và nguồn video với người dùng VSL.

Dùng catalog.json trong thư mục clip bổ sung. Ví dụ dưới đây là một danh mục chưa bật bộ chữ.

~~~json
{
  "version": 1,
  "spelling": { "approved": false, "reviewer": "" },
  "names": [],
  "sentences": {},
  "protectedPhrases": [],
  "aliases": {},
  "context": [],
  "clips": {}
}
~~~

- Mỗi mục clips có khóa abc:…, tone:… hoặc phrase:… cùng các trường approved, source, permissions, reviewer, date. Điền thông tin đã xác minh trước khi đặt approved thành true.
- sentences ánh xạ nguyên câu có dấu câu sang khóa phrase:… đã duyệt.
- names chứa tên riêng được duyệt cho đánh vần tự động. Đặt spelling.approved thành true và ghi reviewer sau khi duyệt quy ước. Giữ khoảng nghỉ phù hợp trong các clip chuẩn bị.
- aliases ánh xạ từ/cụm được duyệt sang đối tượng có approved: true và key là ID dạng vsl07b:285. Mỗi quy tắc context có approved: true, surface, key và before hoặc after. Hai trường cuối khớp từng từ ngay liền kề. Để trống khi chưa duyệt nghĩa.

## Bật riêng trên Kiosk thử nghiệm

~~~bash
npm ci
npm run build
PBL6_TEXT_TO_SIGN=1 npm start
~~~

Khi chạy bằng dịch vụ, đặt biến cho đúng tiến trình Kiosk rồi khởi động lại. Cờ mặc định tắt. Để quay về giao diện cũ, gỡ PBL6_TEXT_TO_SIGN rồi khởi động lại. Các tin đã lưu vẫn đọc được. Dữ liệu video ở Pi và nằm ngoài Git. Web Admin và Companion không tải clip. Bàn phím Kiosk giữ luồng gửi hiện có vì chưa có nút xác định vai trò người gửi.

- **Quân** ghép điện thoại, thu hoặc nhập “Em muốn uống sữa.”, sửa nháp rồi gửi. Pi tự phát đúng 107 → 169 → 348 → 285. Thử “cao”, chọn giữa người và vật, rồi thử sửa chữ sau xác nhận. Thử bỏ nháp, gửi chỉ chữ, gửi lại khi mất phản hồi. Kiểm tra mỗi thao tác tạo đúng một tin.
- **Minh** kiểm tra trên Pi cổng 3100 với màn 1024 × 600. Thử hai tin tới liên tiếp, tạm dừng, phát chậm, xem lại, rút mạng và chuyển sang ký. Kiểm tra luồng ký → chữ → loa, LED, Đối chiếu và Web Admin. Đo thời gian tới khung đầu, khoảng hở giữa clip và RAM sau 20 lượt. Mục tiêu tham khảo là khung đầu dưới 1 giây và khoảng hở p95 dưới 250 ms.
- **Khoa** đối chiếu nghĩa bốn clip mẫu, kiểm tra tên, câu hỏi, phủ định và mời người dùng VSL đánh giá. Chỉ cao, đẹp và xấu cần chọn nghĩa trong bộ từ mặc định. Câu hỏi và phủ định dùng các clip theo thứ tự từ. Viết số bằng chữ nếu thiếu clip.

## Chạy kiểm thử phần mềm

~~~bash
npm run typecheck
npm test
npm run build
npm run test:ui -- tests/ui/application.spec.ts tests/ui/admin.spec.ts tests/ui/comparison.spec.ts
export PBL6_TEXT_TO_SIGN_TEST_DIR="$PWD/.local/text-to-sign-ui-fixture"
PBL6_TEXT_TO_SIGN=1 PBL6_VSL400_DIR="$PBL6_TEXT_TO_SIGN_TEST_DIR" npm run test:ui -- tests/ui/text-to-sign.spec.ts
~~~

Playwright tạo video MP4 màu có số trong thư mục fixture. Dùng thư mục dành riêng cho test vì ca thiếu video sẽ xóa một file tại đó. Kiểm thử này xác nhận luồng phần mềm. Đánh giá khả năng hiểu ký hiệu, tốc độ và RAM cần thiết bị và video được phép sử dụng.

## Kiosk chỉ dùng quy tắc

Đặt `PBL6_VIT5=0` khi chạy dịch vụ để tạo câu bằng quy tắc ngay khi lưu.
Giữ `PBL6_TRANSLATION_PORT` để sửa từ bằng B0. Companion không hiển thị
trạng thái ViT5 trong tin mới hoặc lịch sử. Với Text-to-Sign, “hay” dùng
clip 128 và hiển thị “hay”. Thử “Quá hay quá tuyệt vời Quá đã”, xác nhận
đánh vần sáu từ còn lại rồi xác nhận phát toàn bộ chuỗi.
