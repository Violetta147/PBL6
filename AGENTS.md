# Hướng dẫn agent cho PBL6

## Điểm duyệt

Dừng ở bước cần người dùng duyệt. Tiếp tục các phần độc lập đã được phép.

- **SLR:** xin duyệt trước khi thay ngưỡng tách đoạn hoặc tiền xử lý đầu vào SL-GCN.
- **Dữ liệu và mô hình:** xin duyệt trước khi thao tác với dữ liệu gốc trên Google Drive, huấn luyện lại hoặc thay trọng số mô hình, kể cả `best.pt` và `slgcn_07b.onnx`.
- **Golden Demo Set:** dùng kết quả người ký thử trực tiếp trước camera để đề xuất bộ từ. Chỉ chốt sau khi người dùng duyệt.
- **Bàn giao:** xin duyệt trước khi đưa thay đổi vào demo chính thức, production hoặc tạo commit. Sau khi được duyệt, tạo commit cho từng thay đổi hoàn chỉnh với thông điệp mô tả rõ.

## Thay đổi và kiểm chứng

1. **Chọn vị trí.** Trước khi tạo file code, notebook hoặc Markdown, nêu vị trí và trách nhiệm của file. Khi lập kế hoạch nhiều mô-đun cho SLR, dùng `slr-app/MVP/plans/`. Mỗi kế hoạch ghi đầu vào, đầu ra, file được phép sửa và lệnh kiểm chứng.
2. **Kiểm tra xác định.** Với Python, chạy `python -m py_compile <file.py>`. Với TypeScript trong `stt-app/`, chạy `npm run build` hoặc `npm run typecheck` (`tsc --noEmit`) tùy phạm vi. Dùng đầu ra của công cụ để kết luận về cú pháp, kiểu dữ liệu và mã băm.
3. **Xác minh hành vi.** Chạy kiểm thử liên quan đến đầu vào và đầu ra đã thay đổi theo bảng bên dưới. Cập nhật tài liệu và kiểm thử liên quan trong cùng thay đổi chức năng. Ghi các kiểm tra đã chạy và kết quả trước khi đề xuất commit.

## SLR và STT

**SLR.** Mã nhận dạng nằm trong `slr-m2/`. Phần tách đoạn ở `deployment/m1/`, máy chủ và kết nối Vision ở `deployment/m2/`. Giữ nguyên trọng số, cấu hình và bảng nhãn trong `slr-m2/models/` khi dọn kho mã. Không đổi tên hoặc di chuyển 400 tệp `slr-app/MVP/local_data/tts/0.mp3..399.mp3` vì máy chủ và lệnh triển khai Pi dùng đường dẫn này.

Chạy kiểm thử nhận dạng từ `slr-m2/`. Dùng video `../slr-app/MVP/local_data/014159.mp4` hoặc đặt `PBL6_M2_SAMPLE_CLIP` trỏ tới tệp mẫu. Nếu thiếu mẫu, ghi rõ ca bị bỏ qua. Không đưa video riêng vào Git.

| Phần thay đổi | Kiểm tra |
| --- | --- |
| Tách đoạn | `python -m pytest -q deployment/m1/test_segmenter.py` |
| Nhận dạng, máy chủ, Vision và kết nối Pi | `python -m pytest -q -rs deployment/m2/test_m2.py deployment/m2/test_m2_split.py` |
| ThingsBoard và cập nhật mô hình | Từ gốc kho mã, chạy `python -m pytest -q iot/test_edge.py` |
| Giao diện hội thoại và Web Admin | Từ `stt-app/`, chạy `npm run build` rồi `npm run test:ui -- tests/ui/application.spec.ts tests/ui/admin.spec.ts` |

**STT.** Khi làm trong `stt-app/`, đọc [hướng dẫn của phân hệ](stt-app/AGENTS.md) trước khi sửa mã. Chạy lệnh TypeScript từ thư mục đó.

## Viết và tra cứu

- Mở đầu bằng kết quả hoặc việc cần làm. Dùng gạch đầu dòng hoặc bảng khi cần đối chiếu nhiều điều kiện.
- Với tài liệu học thuật, dùng thuật ngữ chính xác và gắn kết luận với bằng chứng. Chỉ đưa trích dẫn, số liệu và tên tác giả đã kiểm chứng. Khi tài liệu và mã nguồn cục bộ thiếu căn cứ, ghi “Cần kiểm chứng nguồn thực tế” và nêu từ khóa tra cứu. Trong slide, dùng “nhóm” hoặc “nhóm chúng em”, nêu hành động và mục đích. Dùng “nhóm dự định…” cho việc chưa chốt.
- Dùng `search_web` hoặc công cụ tìm kiếm hiện có để kiểm chứng nhanh. Dùng Tavily khi có và cần đọc sâu nhiều nguồn. Khi cần thao tác trên web động, dùng `browser` subagent nếu có sẵn và được phép. Nếu không, dùng công cụ trình duyệt hiện có.
