---
name: PBL6 Web Admin
colors:
  primary: "#63e6be"
  on-primary: "#08241e"
  background: "#0d1923"
  sidebar: "#10212c"
  surface: "#142733"
  text: "#e9f4f5"
  muted: "#a6bbc6"
  outline: "#2b4554"
  chart-secondary: "#688aba"
  error: "#ffdadb"
  error-surface: "#4c262f"
  warning: "#ffdda3"
  warning-surface: "#453829"
typography:
  title:
    fontFamily: Segoe UI
    fontSize: 2.8rem
    fontWeight: 740
  body:
    fontFamily: Segoe UI
    fontSize: 1rem
    fontWeight: 400
rounded:
  panel: 0.9rem
  control: 0.55rem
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

Người vận hành cần kiểm tra máy nhận dạng có phản hồi, xem nhịp sử dụng và tìm hội thoại đã lưu. Người xem có Tổng quan, Thiết bị và Lịch sử & cảnh báo. Quản trị viên có thêm Hội thoại, Tài khoản và Nhật ký. Đường dẫn giữ tab hiện tại. Trên điện thoại, chọn trang từ danh sách cạnh biểu tượng P6. Bố cục ưu tiên màn hình laptop và vẫn dùng được ở 360 px.

## Colors

Nền xanh đậm, chữ sáng, nút chính màu xanh bạc hà. Đỏ cho lỗi và thao tác xóa. Hổ phách cho trạng thái cần chú ý. Mỗi trạng thái luôn có nhãn chữ.

## Typography

Dùng Segoe UI với phông hệ thống dự phòng. Chỉ số dùng chữ số cùng độ rộng. Tên chỉ số có đơn vị ngay trên thẻ.

## Layout & Spacing

Ở màn rộng, giữ điều hướng bên trái. Đặt trạng thái Pi và Vision cạnh việc cần xử lý ở đầu trang Tổng quan. Đưa thống kê tin nhắn và hội thoại xuống dưới. Ở màn hẹp, chuyển điều hướng lên trên và xếp các khu vực thành một cột. Bảng có thể cuộn ngang.

## Components

- Dùng cùng nền, viền và bo góc cho thẻ chỉ số và vùng biểu đồ.
- Dùng nút chính cho thao tác tạo và lưu. Xác nhận trước khi xóa.
- Biểu đồ lịch sử có mốc 7 và 30 ngày. Biểu đồ FPS dùng mẫu đo khi nhận dạng chạy. Hiện giờ phản hồi gần nhất nếu thiết bị ngắt kết nối.

## Do's and Don'ts

- Hiện dấu gạch khi chỉ số chưa có và số 0 khi dữ liệu thực sự bằng 0.
- Hiện nguồn, khoảng ngày và số đếm thực. Không đưa dữ liệu mô phỏng vào dashboard vận hành.
- Giữ tên các luồng và thao tác ngắn, theo từ điển PBL6.

## Tham khảo

- [Grafana Dashboard Best Practices](https://grafana.com/docs/grafana/latest/visualizations/dashboards/build-dashboards/best-practices/) cho cách đọc tổng quan trước rồi đi vào chi tiết.
- [ThingsBoard Dashboards](https://thingsboard.io/docs/user-guide/dashboards/) cho lựa chọn khoảng ngày và màn hình thiết bị.
- [Google DESIGN.md](https://github.com/google-labs-code/design.md) cho cách lưu bộ quy chuẩn giao diện.
