# Tài liệu PBL 6

**Thiết bị để bàn hỗ trợ giao tiếp hai chiều sử dụng ngôn ngữ ký hiệu Việt Nam**

Tại quầy, một người ký trước camera; thiết bị hiện câu tiếng Việt để người đối diện đọc hoặc nghe. Khi người đối diện trả lời, người ký đọc lời đáp trên màn hình. Từ “hai chiều” ở đây chỉ cuộc trao đổi giữa hai người, không có nghĩa là thiết bị dịch văn bản thành video ký hiệu.

## Từ tình huống sử dụng đến yêu cầu

1. [Bài toán và phạm vi](01-plan/PRODUCT_BRIEF.md): thiết bị giúp ai, trong tình huống nào?
2. [Luồng giao tiếp](01-plan/BUSINESS_FLOWS.md): mỗi người làm gì, nhìn thấy gì và xử lý thế nào khi một lượt không thành công?
3. [Đặc tả yêu cầu](01-plan/SPEC.md): hành vi nào có thể quan sát, và dựa vào đâu để nghiệm thu?
4. [Đối chiếu yêu cầu với phép thử](04-test/REQUIREMENTS_VERIFICATION.md): đâu là bằng chứng trong kho mã, đâu còn phải đo trên thiết bị?

## Thiết kế và vận hành

| Giai đoạn | Tài liệu |
|---|---|
| 01 · Lập kế hoạch | [Các phương án đã khảo sát](01-plan/luu-tru/) |
| 02 · Thiết kế | [Kiến trúc](02-design/ARCHITECTURE.md) · [Thiết kế chi tiết](02-design/DESIGN.md) · [Mô hình dữ liệu](02-design/ERD.md) · [Hợp đồng giao tiếp](02-design/API_CONTRACT.md) · [Đặc tả HTTP (OpenAPI)](02-design/openapi.yaml) · [Mô hình đe dọa](02-design/THREAT_MODEL.md) · [Lựa chọn công nghệ](02-design/TECH_STACK_AND_ADR.md) |
| 03 · Hiện thực | [Nhận dạng và tạo câu](03-build/ai-m1-m2-vit5/) · [Ứng dụng trên thiết bị và web](03-build/kiosk-web-admin/) · [Phần cứng và giám sát](03-build/iot-hardware/) |
| 04 · Kiểm thử | [Quy trình thử trực tiếp](../docs/kiem-thu/realtime-lite/PROTOCOL.md) · [Báo cáo kiểm thử](04-test/TEST_REPORT_AND_QA.md) · [Thử nghiệm mô hình](04-test/) |
| 05 · Triển khai | [Cài đặt trên Pi](05-deploy/DEPLOY_PI.md) · [Vận hành các dịch vụ](05-deploy/HUONG_DAN_VAN_HANH.md) |
| 06 · Bảo trì | [Bàn giao mô hình trên Pi](06-maintain/HANDOFF_TEAMMATE_M2_PI.md) · [Màn hình, bàn phím và các ghi chú bàn giao](06-maintain/) |

Web quản trị, giám sát và cập nhật từ xa phục vụ người vận hành. Để mô tả trải nghiệm giao tiếp trong báo cáo, hãy bắt đầu từ hai người ở quầy, không bắt đầu từ màn hình quản trị.
