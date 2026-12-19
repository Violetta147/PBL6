# PBL6 · Giao tiếp bằng ký hiệu và tiếng Việt

> **[BÀN GIAO MỚI NHẤT CHO ĐỒNG ĐỘI & AI AGENT — ĐỌC TẠI ĐÂY NẾU BẠN MỚI PULL VỀ LÀM TIẾP]:** Xem [HANDOFF_TEAMMATE_M2_PI.md](HANDOFF_TEAMMATE_M2_PI.md) để nắm toàn bộ kiến trúc M2.2 + nhánh tối ưu realtime **`perf/streaming-onnx`** (SL-GCN ONNX `0.74s` trên Pi + Streaming Extraction 1 luồng `0.49s–0.77s` + 3 điểm cần tinh chỉnh tiếp), cách cài môi trường, kết nối **SSH / TightVNC (`:5900`)** vào **Raspberry Pi 4B**, chạy **Vision Backend (`:8767`)** và đồng bộ code bằng `-FastSync`. Kiến trúc & các quyết định đã chốt (`1A, 2A, 3A, 4A, 5B`) nằm tại [docs/PBL6_DECISION_AND_ARCHITECTURE.md](docs/PBL6_DECISION_AND_ARCHITECTURE.md).

## Chạy và theo dõi hệ thống

- [Nhận dạng ký hiệu trên Pi và máy xử lý hình ảnh](docs/M2_POSE_BENCHMARK.md)
- [Hiệu chỉnh chuỗi gloss bằng hồ sơ 07b cố định](slr-m2/deployment/m2/PRECISION_PROFILE.md)
- [Ứng dụng hội thoại](stt-app/README.md) và [hướng dẫn chạy trên Pi](stt-app/DEPLOY_PI.md)
- [Web Admin](stt-app/README.md#web-admin) quản lý thành viên, hội thoại và cảnh báo.
- [ThingsBoard](iot/README.md) nhận số liệu từ Pi và phân phối bản cập nhật mô hình.

## Tra cứu tài liệu cũ

[Bản trước khi dọn kho mã](https://github.com/Violetta147/PBL6/tree/58e45193f0ae6092916eb656647ff62a56c2138f) giữ các thí nghiệm, báo cáo, bản thử nhận dạng cũ và ghi chú của nhóm.
