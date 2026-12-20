# Multiview A và C1 · AUTO20

Tải nguyên thư mục **AUTO20_release** vào [PBL6_MULTIVIEW_AC](https://drive.google.com/drive/folders/1_UTBTUrnGmRaIC_qm-qU7KGafDhjrGta). Giữ đúng tên thư mục và giữ ZIP nguyên bên trong. Không xóa CACHE, TEACHER, RESULTS hay bộ cũ. Không dùng chung kết quả với strong-full5-v1. Bản mới có mã strong-auto20-v1, học A từ các best.pt của 07c.

| Đợt | Người chạy | Tệp | Khi bắt đầu |
|---|---|---|---|
| 1 | Minh | 01_A_Minh_AUTO20.ipynb | Joint rồi Joint Motion |
| 1 | Quân | 01_A_Quan_AUTO20.ipynb | Bone rồi Bone Motion, song song với Minh |
| 2 | Khoa | 02_Teacher_Khoa_AUTO20.ipynb | Cả bốn luồng A đã có _SUCCESS |
| 3 | Minh và Quân | 03_C_Minh_AUTO20.ipynb và 03_C_Quan_AUTO20.ipynb | Khoa đã tạo Teacher và kiểm tra Val |
| 4 | Khoa | 04_Validation_Khoa_AUTO20.ipynb | Cả bốn luồng C1 đã có _SUCCESS |

**Tin nhắn gửi riêng cho mỗi bạn**

> Kiểm tra My Drive có PBL6_Cloud và PBL6_MULTIVIEW_AC, thêm lối tắt nếu thiếu. Mở đúng notebook 01 mang tên mình, kiểm tra quyền ghi RESULTS của mình, chọn GPU, Run all và cấp quyền Drive. Không cần chỉnh code. Hai luồng sẽ chạy lần lượt. Nếu phiên Colab đã dừng giữa chừng, mở lại đúng notebook và Run all. Báo Khoa khi thấy dòng Hoàn tất hoặc gửi ảnh lỗi.

## Cách đọc kết quả

- Mỗi luồng của A hoặc C1 có tối đa 20 epoch, 3.249 bước mỗi epoch, batch 16. STRONG chỉ áp dụng khi học. Bộ 03 vẫn dùng T=2 và alpha=0,5. Chỉ dùng Val để điều chỉnh lịch và chọn checkpoint.
- Epoch 0 chấm trọng số ban đầu trên Val. LR bắt đầu 0,001. Sau 2 epoch liên tiếp mà Top-1 Val chung không vượt mốc theo dõi hơn 0,05 điểm phần trăm, LR giảm một nửa, tối thiểu 0,00001. Mốc theo dõi cập nhật khi vượt ngưỡng. Sau 5 epoch liên tiếp không vượt ngưỡng thì dừng luồng, kể cả khi LR vừa giảm. Đây là tham số đề xuất ban đầu.
- best.pt giữ Top-1 cao nhất, kể cả cải thiện nhỏ. Nếu bằng nhau chọn loss thấp hơn. Nếu best_epoch bằng 0 thì dùng lại trọng số đầu vào và ghi rõ khi báo cáo. Mỗi luồng có thể dừng ở epoch khác nhau. Khi làm đối chứng C0 để đo tác dụng KD, cần khớp số bước và lịch LR thực tế của C1.
- initial.json và history.json cho biết Top-1 chung và từng góc. Xem thêm lr, next_lr, stale, best_epoch và manifest.json. Ưu tiên xem Front cho demo một webcam. Giữ 07b trên Pi trong khi kiểm tra.
- last.pt lưu cuối epoch cho train. Phần epoch đang dở sẽ chạy lại. Không mở hai phiên ghi cùng một lượt. Nếu 02 hoặc 04 ngắt giữa chừng, kiểm tra đầu ra dở dang trước khi chạy lại vì hai bước này không hỗ trợ resume như train.
- Bộ này chưa tự chạy C0, Test hay xuất ONNX. Đã kiểm tra cấu hình, gói mã và luồng huấn luyện bằng dữ liệu giả trên CPU. Chưa huấn luyện bản AUTO20 trên Colab GPU.

## 05 • Chọn ứng viên chạy trên Pi

Dùng 05_Compare_Khoa_AUTO20.ipynb sau 04 với cùng thư mục Drive. Mặc định chỉ Validation. Chọn CHAM_TEST để kiểm chứng sau khi khóa ứng viên. Chỉ chạy một phiên. Dùng lại điểm từng luồng có biên nhận và checksum hợp lệ. Không sửa điểm tham chiếu hay xóa lock.json để bỏ qua lỗi.

Nếu số đúng lệch 04, cần các file logits.npy và predictions.jsonl gốc của 04. Ô 5 so từng clip, thử tái hiện Top-1 trên các batch thay đổi bằng hai cấu hình cuDNN và dừng nếu không tái hiện được hoặc đổi ứng viên. Khi có đối chiếu, notebook ghi audit_04_05.json và thêm vào ZIP. Nếu đã có ZIP từ lần chạy cũ, giữ nguyên bản gốc và kiểm tra khóa, báo cáo trước khi so sánh. Không cần chạy Test lại chỉ để cập nhật notebook.

Đọc RESULTS_KHOA/reports/05_strong-auto20-v1/05_val_test.zip. Điểm trên Test chưa đo được độ trễ trên Pi. Chưa thay model demo.
