# TF-IDF + 1-NN trên 400 gloss

**Cần cặp gloss và câu tiếng Việt?** Mở [examples.jsonl](examples.jsonl). Nhóm tự soạn 12 mẫu minh họa, gồm 8 mẫu học và 4 mẫu thử. Ví dụ, `Mẹ | Sữa | Uống` ứng với “Mẹ uống sữa.” Các mẫu này chưa được người ký xác nhận và được giữ riêng với bài thử bên dưới.

## Sinh lại dữ liệu từ gốc kho mã

Dùng Python 3.10 trở lên. Bước này chỉ cần thư viện chuẩn.

```sh
python experiments/tfidf/generate_benchmark.py
```

Mã đọc [400 nhãn của SL-GCN](../../slr-m2/models/checkpoints/sl_gcn_bone_07b/07b_bone_seed42/label_map.json) theo ID 0–399. Với seed `20261205`, mã tạo đủ 160.000 cặp có thứ tự, kể cả lặp, rồi lấy mẫu 40.000 chuỗi ba gloss và 10.000 chuỗi bốn gloss. Mỗi nhóm độ dài được chia theo tỷ lệ 80/20.

| Tệp trong `generated/` | Số dòng | Dùng để |
|---|---:|---|
| `train.jsonl` | 168.000 | Lập chỉ mục tìm kiếm |
| `test.jsonl` | 42.000 | Thử chuỗi chưa có trong tập học |
| `known_control.jsonl` | 2.000 | Thử lại chuỗi đã học với chữ thường và khoảng trắng khác |

Mỗi dòng là một đối tượng JSON. Dùng `gloss_sequence` làm đầu vào, tách theo dấu `|` để giữ nguyên nhãn nhiều tiếng như “Cà phê”. Dùng `gloss_ids` và `gloss_tokens` để đối chiếu. Trường `target_sentence` trong ba tệp này chỉ mô tả thứ tự nhãn. Không dùng làm câu dịch tiếng Việt.

Chương trình kiểm tra hai tập học và thử không trùng chuỗi, mỗi tập có đủ 400 nhãn, rồi đối chiếu SHA-256 với [bản gốc](checksums.json). Tập đối chứng được tính riêng.

## Chạy lại phép đo

```sh
python -m pip install numpy scipy scikit-learn
python experiments/tfidf/generate_benchmark.py --evaluate
```

Mã tính TF-IDF cho từng gloss và từng cặp liền nhau, rồi lấy mẫu gần nhất theo độ tương đồng cosine. Nếu điểm dưới 0,35 hoặc nhiều mẫu cùng đứng đầu, hệ thống không trả kết quả.

Xem `generated/benchmark_results.json`. Lần chạy với Python 3.13.11, NumPy 2.4.3, SciPy 1.17.1 và scikit-learn 1.8.0 khớp đúng 2.000/2.000 mẫu đối chứng và 0/42.000 chuỗi mới. Mỗi chuỗi có một mô tả riêng nên việc chọn lại mô tả từ tập học không thể khớp tuyệt đối với chuỗi mới. Kết quả này không đo chất lượng dịch VSL.
