# PBL6 · Giao tiếp bằng ký hiệu và tiếng Việt

**Chạy thử** · [Hướng dẫn demo và phiếu thử trực tiếp](reports/demo.html) · [Các thay đổi trong kho mã](reports/cleanup.html). Tải về và mở hai tệp HTML bằng trình duyệt.

1. Chạy [Vision và M2](docs/M2_POSE_BENCHMARK.md) cho phần nhận dạng. Thư mục `slr-m2` chứa mô hình và máy chủ.
2. Trong `stt-app`, chạy `npm ci`, `npm run build` rồi `npm start`. Mở [Giao tiếp](http://127.0.0.1:3100/live) khi M2 ở cổng 8765 cùng máy. Dùng [Hội thoại](http://127.0.0.1:3100/) để nhập chữ, xem lịch sử hoặc đặt địa chỉ máy nhận dạng.
3. Bật **Tự đọc câu mới** trên một thiết bị nếu cần tiếng. Bấm **Bắt đầu ký** một lần. Giữ vai và hai tay trong hình. Hạ tay nghỉ 4 giây giữa các câu theo cấu hình mặc định. Chỉ một số mẫu câu được hỗ trợ.

## Bản chạy gọn

Nhánh `codex/pbl6-lean` có lịch sử riêng. Để tải đúng bản này, chạy

```sh
git clone --single-branch --depth 1 -b codex/pbl6-lean https://github.com/Violetta147/PBL6.git PBL6-lean
```

Dùng [bản đầy đủ](https://github.com/Violetta147/PBL6/tree/ff7ab73b158c5f84c9effd8b93cd9a016caba4c2) khi cần thí nghiệm và tài liệu cũ. Khi muốn ghép thay đổi vào nhánh của Minh, dùng `codex/pbl6-live-demo` vì nhánh đó có chung lịch sử.
