# Kiểm thử phục hồi kết nối Vision

Trong slr-m2, chạy `python -m pytest deployment/m2/test_recovery.py deployment/m2/test_m2_split.py`.
Khi mất phản hồi, yêu cầu trích xuất được thử lại một lần bằng kết nối mới. Không lặp lại bước phân loại. Nếu lần thử lại vẫn gặp lỗi tạm thời, hệ thống ghi nhận đoạn chưa hoàn tất với lý do `vision_request_failed`.

Trong stt-app, chạy `npm run build -- --webpack` rồi `npx playwright test tests/ui/sign-translation.spec.ts -g "rejected signs"`.
Kiểm tra lời nhắc ký lại có số thứ tự của đoạn lỗi. Không thêm từ vào hội thoại. Khi nhận kết quả tiếp theo, lời nhắc biến mất. Lỗi camera vẫn được giữ nếu chưa khắc phục.
