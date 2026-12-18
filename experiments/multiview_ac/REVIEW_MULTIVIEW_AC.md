# Rà soát huấn luyện VSL400 đa góc

**Khuyến nghị cho Khoa.** Giao hai notebook 01 chạy A trong 5 epoch trọn vẹn để đo. Đọc kết quả cả bốn luồng trước khi tạo Teacher. Giữ 07b trên Pi đến khi ứng viên mới qua đánh giá một camera, kiểm tra ONNX và chạy thử trên thiết bị. Số epoch tối ưu còn mở.

## 1. Đối chiếu các thí nghiệm cũ

| Thí nghiệm | Số epoch | Điều có thể dùng lại |
|---|---:|---|
| SPOTER S | 50 theo cấu hình, batch 32 | Lịch riêng của Transformer, LR 0,0001 và giảm theo plateau. |
| SL-GCN G/07b, C và P HandGate | 60 theo cấu hình, batch 16 | Giữ cùng điều kiện giữa hai nhánh đối chứng. |
| Notebook 13 HandGate | Học tiếp 5 từ C–42, LR 0,0001 | Ba cặp thử bổ sung. Mỗi nhánh đúng 3.320/3.711, C ban đầu đúng 3.325. Không dùng mốc này để suy ra số epoch tối ưu cho đa góc. |
| 07c | 60 trong lịch sử mỗi luồng | Nạp riêng từng best.pt, dùng đúng adapter, nhãn và trọng số gộp. |
| A và C1 trong strong-full5-v1 | Mỗi giai đoạn 5, LR cố định 0,001 | A học tiếp từ 07c. C1 học tiếp từ A, dùng nhãn thật và phân bố Teacher. Chưa có kết quả đủ 5 epoch. |

Đã kiểm tra nhật ký S, G, C và P ở seed 42 và 2026. Với seed 123, gói chia sẻ có cấu hình và checkpoint nhưng thiếu lịch sử từng epoch. [Bảng ba seed](https://drive.google.com/file/d/1fDvxCZyawRHVgWIvlI5dVmc0mV-psD9T/view) trên 3.712 clip test chính diện cho Top-1 trung bình S 81,41%, G 90,37%, C 90,64%, P 90,04%. C ở đây là HandGate dùng trọng số chung. Ký hiệu C1 bên đa góc chỉ mô hình học từ Teacher. Các số test cũ không dùng để chọn cấu hình đa góc.

### 07c chính diện, seed 42

| Luồng | Số epoch có log | Epoch tốt nhất | Top-1 Val | Trọng số gộp |
|---|---:|---:|---:|---:|
| [joint](https://drive.google.com/file/d/1z8EX7E2yyOgCNjXKEN6akHepZjsjIGef/view?usp=drivesdk) | 60 | 47 | 89,733% | 1 |
| [bone](https://drive.google.com/file/d/1OIy_dx5NfEjoQPXh7Nu_GuqNBfj7W8e7/view?usp=drivesdk) | 60 | 60 | 90,003% | 0.9 |
| [joint_motion](https://drive.google.com/file/d/1kIvJvcg110O1Fmitg21_5LLDffGOhbsu/view?usp=drivesdk) | 60 | 52 | 87,551% | 0.5 |
| [bone_motion](https://drive.google.com/file/d/1c3tqG_Sm8_ZP0NiTtD6PaoqUre8fqnvW/view?usp=drivesdk) | 60 | 56 | 88,871% | 0.5 |

[07c dùng SGD Nesterov](https://drive.google.com/file/d/1nyhYsw3DVjieorE0aJ6C2GYLKGNiaH0-/view), batch 16, LR 0,01 → 0,001 → 0,0001 sau epoch 30 và 45. [Bảng gộp](https://drive.google.com/file/d/14Di1y32iW33dXnkPN3yLYtZ7VrDXvIdh/view) khớp bốn checkpoint. [07c huấn luyện ba luồng và dùng lại Bone 07b](https://drive.google.com/file/d/1_3r_FNFMtl14d8wSKVS5j-L54hyyV98e/view). Ensemble đúng 3.456/3.711 clip Val chính diện, đạt 93,13%. 07b đúng 3.340/3.711, đạt 90,00%. Đây là hai mốc riêng cho bốn luồng và một luồng.

## 2. Kiểm lại pilot Bone trên cùng tập validation

Mỗi lượt có 500 bước × 16 = 8.000 quan sát train. Cùng seed 42, checkpoint, cache và LR. Chỉ tập train được biến đổi. Mỗi hàng chấm riêng từng góc của 3.711 lượt ký. Cột chung là Top-1 trên 11.133 quan sát, mỗi lần dự đoán chỉ nhìn một góc.

| Preset | Front | Left | Right | Chung | Macro-F1 chung |
|---|---:|---:|---:|---:|---:|
| [BASELINE](https://drive.google.com/drive/folders/1WIJNObeQcQ0MHPA5Krus3DXSWSeWDVg_) | 88,952% | 76,637% | 84,694% | 83,428% | 84,069% |
| [LIGHT](https://drive.google.com/drive/folders/1fUAsa2euHZQEbIbKbMyuNLlpST0V8-ul) | 88,925% | 76,610% | 84,667% | 83,401% | 84,055% |
| [STRONG](https://drive.google.com/drive/folders/18sZoJW9RYc0YLWhQjYSnEUV5XxzClQu9) | 88,790% | 76,772% | 85,098% | 83,553% | 84,235% |

- STRONG so với BASELINE sửa 97, sai thêm 83, tăng ròng 14. Theo Front, Left, Right lần lượt là −6, +5, +15. Riêng người ký 028 tăng 16, ba người còn lại cộng lại giảm 2.
- Ghép theo ID, người ký và nhãn với [dự đoán 07b](https://drive.google.com/file/d/1LykyM1Ty0sG_JNPnvUSVrbRfiOrgykaJ/view), STRONG sửa 49 và sai thêm 94 ở Front. Mức giảm ròng 45 clip bao gồm mọi thay đổi từ 07b sang pilot, chưa thể quy hết cho augmentation.
- STRONG sai 416 lượt ở Front. Trong đó 236 lượt có ít nhất một góc bên đoán đúng, 64 lượt cả hai góc bên cùng đúng. Ngược lại 91 lượt Front đúng, cả hai bên đều sai. Đây là lý do cần đo trực tiếp phép gộp. Không thể chọn góc đúng bằng nhãn thật lúc triển khai.
- STRONG mô phỏng mất ba điểm bàn tay trong một đoạn ngắn. Thử nghiệm che cả bàn tay theo đoạn đã bàn trong chat cũ và đánh giá webcam vẫn còn mở.

## 3. Mốc quyết định

1. **Chạy 01.** Minh chạy Joint và Joint Motion. Quân chạy Bone và Bone Motion. Mỗi notebook chạy tuần tự hai luồng. Mỗi luồng có 51.975 quan sát train từ 17.325 lượt ký, 3.249 bước/epoch, batch cuối 7. Năm epoch là 16.245 bước/luồng, tương đương gần 15 epoch Front về số bước. 07c cũ có 1.083 bước/epoch, tổng 64.980. Hai mươi epoch đa góc bằng số bước này nhưng mô hình đã có trọng số ban đầu và dữ liệu khác.
2. **Dừng để đọc A.** Kiểm tra từng history.json đủ 5 dòng, 51.975 train_rows_seen mỗi dòng, 16.245 bước cuối, best.pt và _SUCCESS. Đọc val_top1 và val_loss trong lịch sử, by_view và by_signer trong metrics.json của checkpoint tốt nhất. Hiện chọn Top-1 chung, hòa thì chọn loss thấp. Lịch sử chưa ghi từng góc từng epoch. Model ban đầu ở epoch 0 chưa được tự đưa vào chọn best. So riêng Bone với 07b và ensemble với 07c trên cùng Front.
3. **Nếu cần học thêm.** Nếu các epoch cuối vẫn tăng và loss còn giảm, cân nhắc thêm một chặng có giảm LR. Nếu điểm Val đi ngang hoặc giảm, xem checkpoint tốt nhất và so với mốc gốc. Không sửa EPOCHS rồi Run all cùng ID. Mã hiện khóa cấu hình và bỏ qua run đã hoàn tất. Muốn tiếp tục đúng trạng thái cần bổ sung cách nạp last.pt cùng optimizer ở chặng mới trước khi tạo Teacher. Chốt bộ A đồng nhất trước khi sang 02.
4. **Đánh giá Teacher trước khi gửi 03.** Notebook 02 tạo nhãn mềm từ Train sạch và ghi validation-single cùng validation-teacher-groups. So Front của A với gộp ba góc trên cùng 3.711 nhóm theo recording_group_id, đếm sửa đúng và sai thêm. Kiểm tra 17.325 nhóm train đủ ba góc. Không yêu cầu ghép từng frame. Nếu Teacher không cải thiện, ưu tiên rà lại cách gộp và giữ A làm phương án dự phòng.
5. **Nếu chạy C.** C1 dùng T=2, alpha=0,5. Để đo riêng lợi ích KD, bổ sung C0 Bone cùng checkpoint A, cùng batch, seed, augmentation, lịch học và số bước. C0 chỉ học nhãn thật. Bộ sáu notebook chưa tự chạy C0, notebook C gốc có chế độ này. Nếu muốn tách riêng tác dụng dữ liệu đa góc thì cần thêm đối chứng Front cùng số bước. Với Front-only, 15 epoch × 1.083 bước mới bằng 5 epoch × 3.249 bước đa góc.
6. **Chọn trên Val.** 04 so ba ensemble trên Val. Xem riêng metrics.json của Bone cho Pi. Chỉ mở Test sau khi khóa lựa chọn. Nếu dùng kết quả mới làm kết luận chính của paper, cần lặp các nhánh so sánh theo seed và ghi rõ seed khởi tạo checkpoint. Kết quả cũ ba seed chưa bao phủ A/C.

## 4. Phạm vi kiểm tra kỹ thuật

- SHA-256 trên Drive của ZIP và hai notebook gốc khớp bản máy. Kiểm tra 17 file ZIP, cấu hình, cú pháp, thư mục đọc ghi và phụ thuộc sáu notebook trên máy. Hai notebook gốc vẫn có mặc định thử 500 bước. Sáu bản Run All nằm riêng trong handoff_run_all.
- Smoke CPU qua đối chiếu adapter bốn luồng, augmentation, fusion, KD, backward và nạp checkpoint. Thử riêng bằng mô hình nhỏ và dữ liệu giả qua A bốn luồng, ngắt sau epoch 2, chạy tiếp, bỏ qua run đã xong, tạo Teacher, C1 Bone và đánh giá Val. Chưa chạy sáu bản trên GPU thật.
- Train lưu cuối epoch. Ngắt giữa epoch phải chạy lại epoch đó. Teacher và báo cáo dùng thư mục mới, không có resume tự động nếu còn thư mục .building hoặc báo cáo dở. Mỗi người chỉ mở một phiên ghi một lượt chạy.
- README cũ có link 07c lệch một ký tự. Dùng [thư mục đã mở và kiểm tra](https://drive.google.com/drive/folders/1xmsOzijJS2rTpH3yOH5L_hcbEvOjLQHo). Thư mục gốc Drive của [đa góc](https://drive.google.com/drive/folders/1_UTBTUrnGmRaIC_qm-qU7KGafDhjrGta) tại lúc kiểm tra có hai notebook gốc. Chưa kiểm tra được lối tắt, quyền ghi hay GPU trong tài khoản từng bạn.
