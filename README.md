# PBL6 · Giao tiếp bằng ký hiệu và tiếng Việt

Xem [luồng dữ liệu Pi và homelab](#luồng-dữ-liệu-pi-và-homelab) để biết các dịch vụ trao đổi và lưu dữ liệu ở đâu.

## Chạy và theo dõi hệ thống

- [Nhận dạng ký hiệu trên Pi và máy xử lý hình ảnh](docs/M2_POSE_BENCHMARK.md)
- [Nhận dạng ONNX một lần và dịch tin nhắn bằng ViT5](slr-m2/deployment/translation/README.md)
- [App hội thoại](stt-app/README.md) và [hướng dẫn chạy trên Pi](stt-app/DEPLOY_PI.md)
- [Web Admin](stt-app/README.md#web-admin) quản lý thành viên, hội thoại và cảnh báo.
- [ThingsBoard](iot/README.md) nhận số liệu từ Pi và phân phối bản cập nhật mô hình.

## Luồng dữ liệu Pi và homelab

```mermaid
flowchart LR
    subgraph Pi["Raspberry Pi"]
        M["Máy nhận dạng ký hiệu M2"]
        E["Dịch vụ gửi số liệu và cập nhật mô hình"]
        A["App hội thoại"]
        C["Kho hội thoại trên Pi"]
        M -->|"Gửi kết quả nhận dạng ký hiệu"| A
        A -->|"Lưu tin nhắn đã gửi"| C
    end
    subgraph Home["Homelab"]
        W["Web Admin"]
        H["Kho hội thoại của Web Admin"]
        D["SQLite · Tài khoản, lịch sử thiết bị, cảnh báo"]
        T["ThingsBoard"]
        W -->|"Lưu hội thoại được tạo trong Web Admin"| H
        W -->|"Ghi lịch sử và cảnh báo"| D
    end
    E -->|"Pi chủ động gửi số liệu"| T
    T -->|"Báo bản cập nhật và trả gói khi Pi yêu cầu"| E
    E -->|"Pi hỏi thông tin bản mới và yêu cầu tải gói"| T
    W -->|"Web Admin chủ động hỏi trạng thái"| M
    M -->|"Pi trả trạng thái M2 và Vision"| W
```

**Hình 1. Luồng dữ liệu giữa Raspberry Pi và homelab.**

Hội thoại là một nhóm tin nhắn đã lưu. Khi người dùng bấm **Gửi câu**, câu đã chốt được thêm vào hội thoại trên Pi. Web Admin có kho hội thoại riêng cho các tin nhắn tạo tại đó. Mỗi máy chủ lưu kho của mình trong `conversations.json`. Đường M2 trả trạng thái cho Web Admin chỉ mang số liệu thiết bị.

## Các đường vào Web Admin

| Đường vào | Cổng | Quyền truy cập |
|---|---|---|
| Link team qua Tailscale Funnel | HTTPS `443` → cổng chuyển tiếp `3311` trên homelab | Người xem |
| Wi-Fi nhà | Cổng `3310` trên địa chỉ mạng nhà của homelab | Theo quyền tài khoản, có thể đăng nhập admin |
| SSH qua Tailscale | SSH dùng cổng `22`. Đường SSH nối cổng `3310` trên laptop với cổng `3310` nội bộ của homelab. | Quản trị riêng |

Cả ba đường đến cùng dịch vụ Web Admin ở cổng `3100` trong Docker. Cổng `3310` trên homelab chỉ mở cho máy chủ tự truy cập và cho mạng Wi-Fi nhà.

## Chạy lại thí nghiệm TF-IDF

[Hướng dẫn TF-IDF + 1-NN](experiments/tfidf/README.md) ghi cách sinh lại bộ chuỗi gloss tổng hợp và chạy lại phép đo tìm chuỗi gần nhất.

## Tra cứu tài liệu cũ

- [Bàn giao M2.2 tháng 11/2026](HANDOFF_TEAMMATE_M2_PI.md) ghi cách cài, chạy và đo thử trên Pi với máy xử lý hình ảnh.
- [Quyết định kiến trúc tháng 11/2026](docs/PBL6_DECISION_AND_ARCHITECTURE.md) lưu phạm vi và kế hoạch tại thời điểm đó.

[Bản trước khi dọn kho mã](https://github.com/Violetta147/PBL6/tree/58e45193f0ae6092916eb656647ff62a56c2138f) giữ các thí nghiệm, báo cáo, bản thử nhận dạng cũ và ghi chú của nhóm.
