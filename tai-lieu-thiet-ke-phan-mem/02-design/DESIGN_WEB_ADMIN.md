---
name: PBL6 Web Admin
colors:
  primary: "#71d6c3"
  on-primary: "#102924"
  background: "#0d1923"
  sidebar: "#141e24"
  surface: "#1a252c"
  text: "#edf2f3"
  muted: "#a5b5bd"
  outline: "#34434b"
  chart-secondary: "#657f92"
  error: "#ffd4d5"
  error-surface: "#39272d"
  warning: "#f1cf96"
  warning-surface: "#392f25"
typography:
  title:
    fontFamily: Segoe UI
    fontSize: 2.25rem
    fontWeight: 600
  body:
    fontFamily: Segoe UI
    fontSize: 1rem
    fontWeight: 400
rounded:
  panel: 0.75rem
  control: 0.5rem
spacing:
  unit: 4px
  gutter: 16px
components:
  primary-button:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    rounded: "{rounded.control}"
  panel:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    rounded: "{rounded.panel}"
  navigation:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.muted}"
  chart-track:
    backgroundColor: "{colors.chart-secondary}"
  error-message:
    backgroundColor: "{colors.error-surface}"
    textColor: "{colors.error}"
  pending-status:
    backgroundColor: "{colors.warning-surface}"
    textColor: "{colors.warning}"
---

# PBL6 Web Admin

## Overview

Người vận hành cần kiểm tra máy nhận dạng có phản hồi, xem nhịp sử dụng và tìm hội thoại đã lưu. Quản trị viên có Tổng quan, Thiết bị, Lịch sử & cảnh báo, Hội thoại, Tài khoản quản trị và Nhật ký. Trang Tài khoản quản trị hiển thị trạng thái và hỗ trợ mời quản trị viên qua email. Đường dẫn giữ tab hiện tại. Trên điện thoại, chọn trang từ danh sách cạnh biểu tượng P6. Bố cục ưu tiên màn hình laptop và vẫn dùng được ở 360 px.

## Colors

Nền than pha xanh, chữ sáng, nút chính màu xanh bạc hà. Dấu chấm theo nhãn trạng thái cho biết Pi hoặc Vision có kết nối hay không. Đỏ cho lỗi và thao tác xóa. Hổ phách cho trạng thái cần chú ý. Mỗi trạng thái luôn có nhãn chữ.

## Typography

Dùng Segoe UI với phông hệ thống dự phòng. Chỉ số dùng chữ số cùng độ rộng. Tên chỉ số có đơn vị ngay trên thẻ.

## Layout & Spacing

Ở màn rộng, giữ điều hướng bên trái. Đặt trạng thái Pi và Vision cạnh việc cần xử lý ở đầu trang Tổng quan. Đưa phân tích Business Intelligence (Bento KPI có sparkline và delta so với kỳ trước, xu hướng theo ngày, biểu đồ vành khuyên chủ đề giao tiếp, heatmap 24 giờ, phân bố độ sâu hội thoại, từ khóa nổi bật và nhận định tự động từ dữ liệu SQLite thực theo giờ `Asia/Ho_Chi_Minh`) xuống dưới. Ở màn hẹp, chuyển điều hướng lên trên và xếp các khu vực thành một cột. Bảng có thể cuộn ngang và hỗ trợ phân trang phía máy chủ; chi tiết hội thoại mở trong ngăn kéo trượt (slide-over drawer). Web Admin sử dụng duy nhất vai trò `admin`.

## Components

- Dùng cùng nền, viền và bo góc cho thẻ chỉ số và vùng biểu đồ.
- Dùng nút chính cho thao tác tạo và lưu. Xác nhận trước khi xóa.
- Biểu đồ lịch sử có mốc 7 và 30 ngày. Biểu đồ FPS dùng mẫu đo khi nhận dạng chạy. Hiện giờ phản hồi gần nhất nếu thiết bị ngắt kết nối.

## Do's and Don'ts

- Hiện dấu gạch khi chỉ số chưa có và số 0 khi dữ liệu thực sự bằng 0.
- Hiện nguồn, khoảng ngày và số đếm thực. Không đưa dữ liệu mô phỏng vào dashboard vận hành.
- Giữ tên các luồng và thao tác ngắn, theo từ điển PBL6.

## Hội thoại từ Pi

Mục **Hội thoại** dành cho quản trị viên xem và xuất các phiên do người dùng tạo trong app hội thoại trên Pi. Thiết kế có hai chế độ xem trong cùng mục. **Danh sách** mở mặc định để tìm phiên và đọc câu. **Thay đổi** cho biết thao tác nào đã diễn ra trên Pi.

### Luồng đồng bộ đề xuất

App hội thoại lưu dữ liệu và ghi việc cần gửi cùng lúc trên Pi. Worker chạy riêng theo lịch, lấy các việc chưa gửi rồi chuyển một lô nhỏ về homelab. Mốc thử ban đầu là 30 giây sau khi lượt trước kết thúc. Nếu gửi thất bại, việc đó vẫn nằm trong hàng chờ. Homelab dùng mã thay đổi để tránh ghi trùng khi nhận lại, rồi xác nhận sau khi lưu. Web Admin đọc dữ liệu đã nhận trên homelab.

Đầu nhận thử nghiệm tại `/api/admin/conversation-sync` nhận tối đa 12 thao tác mỗi lô. SQLite lưu thay đổi và biên nhận trong cùng giao dịch. Pi chỉ đánh dấu các thao tác có trạng thái `saved` hoặc `duplicate` trong đúng biên nhận của lô vừa gửi. Một lô có thể lưu được một phần. Thao tác thất bại và các thao tác sau đó của cùng hội thoại vẫn chờ.

Đầu nhận mặc định tắt khi chưa có token. Quyền chia sẻ trên kiosk mặc định tắt cho từng phiên, kể cả phiên cũ. Khi người dùng xác nhận bật, Pi xếp lịch sử của phiên đó và các thay đổi mới; worker kiểm tra lại quyền trước mỗi lần gửi. Tắt chia sẻ dừng các mục còn chờ. Bật lại giữ mã thao tác cũ cho mục chưa có biên nhận và dùng quyền mới để xếp các mục chưa từng vào hàng chờ. Yêu cầu xử lý dữ liệu đã tới homelab đi qua Customer Care. Phần lịch chạy định kỳ theo dõi ở #14. Nhật ký hai bên có mã lô, số mục lưu, trùng, còn chờ và thời gian xử lý. Terminal có màu, log dịch vụ dùng JSON và không ghi nội dung câu hay token.

Kho nhận dùng tệp `received-conversations.sqlite` trong thư mục dữ liệu, tách khỏi database tài khoản và lịch sử thiết bị. Trên homelab, quản trị viên có thể đọc và xuất danh sách đã nhận. Việc đổi tên và xóa hội thoại đồng bộ xuất phát từ Pi.

### Thao tác và dữ liệu lưu

| Nhãn thao tác | App hội thoại lưu trên Pi | Pi gửi về homelab |
| --- | --- | --- |
| **Tạo hội thoại** | Mã phiên, tiêu đề, giờ tạo và câu đầu tiên. | Thông tin phiên cùng câu đầu tiên, kể cả nhãn nguồn của câu. |
| **Thêm câu** | Mã câu, mã phiên, nội dung đã gửi, giờ gửi và nguồn. | Câu mới cùng mã phiên để gắn vào đúng hội thoại. |
| **Đổi tên** | Tiêu đề mới của phiên. | Mã phiên, tiêu đề mới và giờ đổi tên. |
| **Xóa hội thoại** | Xóa phiên và các câu. Hàng chờ giữ yêu cầu xóa đến lúc gửi thành công. | Mã phiên và giờ xóa để homelab xóa bản tương ứng. |

Bốn thao tác đã có trong [kho hội thoại trên Pi](../../src/server/storage.ts). Giờ đổi tên và giờ xóa là các mốc đề xuất ghi thêm cho luồng đồng bộ. Mỗi câu có thể mang nhiều [nhãn nguồn hiện có](../../src/contracts.ts), gồm **Giọng nói**, **Bàn phím**, **Ký hiệu** và **Nguồn ngoài**. Nhãn nguồn lấy từ lúc lưu câu.

### Cách hiện và lọc trên Web Admin

```text
Hội thoại trên Pi
[ Danh sách ]  [ Thay đổi ]

Thao tác [ Thêm câu ▾ ]   Nguồn câu [ Ký hiệu ▾ ]   Thời gian [ Hôm nay ▾ ]   [ Xóa bộ lọc ]

Giờ     Thao tác    Hội thoại           Nguồn câu
10:42   Thêm câu    Hỏi đường đi        Ký hiệu · Bàn phím     [ Mở hội thoại ]
10:18   Thêm câu    Hỏi giờ làm việc    Ký hiệu                [ Mở hội thoại ]
```

**Hình 1. Ví dụ giao diện Thay đổi khi lọc các câu từ ký hiệu.**

- **Danh sách** có ô tìm theo tiêu đề, bộ lọc nguồn câu và khoảng cập nhật. Lọc theo **Ký hiệu** trả về các phiên có ít nhất một câu mang nhãn đó. Khi mở phiên, quản trị viên xem toàn bộ cuộc hội thoại theo thứ tự, với nguồn hiện cạnh từng câu.
- **Thay đổi** mặc định hiện các thao tác mới nhất. Các bộ lọc thao tác, nguồn câu và khoảng thời gian được áp dụng cùng nhau. Câu mang hai nhãn vẫn hiện khi chọn một trong hai nguồn. **Tạo hội thoại** mang nguồn của câu đầu tiên. **Đổi tên** và **Xóa hội thoại** hiện dấu gạch ở cột nguồn và chỉ xuất hiện khi nguồn để **Tất cả**.
- Với **Xóa hội thoại**, dòng thay đổi chỉ hiện giờ và nhãn **Hội thoại đã xóa** tại vị trí tiêu đề. Homelab giữ thông tin thao tác tối thiểu để hiển thị dòng này. Thời hạn giữ các dòng thay đổi chưa chốt.

Các hàng trong Hình 1 là ví dụ trình bày. Luồng đồng bộ và hai chế độ xem ở trên là thiết kế đề xuất.

## Tham khảo

- [Grafana Dashboard Best Practices](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/best-practices/) cho cách đọc tổng quan trước rồi đi vào chi tiết.
- [ThingsBoard Dashboards](https://thingsboard.io/docs/user-guide/dashboards/) cho lựa chọn khoảng ngày và màn hình thiết bị.
- [Google DESIGN.md](https://github.com/google-labs-code/design.md) cho cách lưu bộ quy chuẩn giao diện.
