# Luồng giao tiếp tại thiết bị

Một **hội thoại** có thể chứa nhiều câu ký và nhiều câu trả lời. **Phiên nhận dạng** chỉ là khoảng thời gian camera theo dõi người ký; kết thúc một câu không đồng nghĩa với kết thúc hội thoại. Các mã FR/NFR dưới đây trỏ tới [đặc tả yêu cầu](SPEC.md).

## BF-01 · Người dùng VSL đặt câu hỏi bằng ký hiệu

**Tác nhân:** người ký, người tiếp nhận tại quầy. **Trước khi bắt đầu:** camera và dịch vụ nhận dạng sẵn sàng; nếu chạy cấu hình phân tách, Pi kết nối được với máy Vision.

1. Người ký bật nhận dạng, đứng trong khung và chờ thiết bị báo sẵn sàng. Khi người dùng ký, giao diện hiển thị lần lượt các gloss nhận được; đây chưa phải câu đã chốt.
2. Khi người ký dừng đủ lâu theo cấu hình, thiết bị chốt lượt. Người dùng cũng có thể chọn **Kết thúc câu** sau khi đã có nhãn và không còn đoạn đang chờ nhận dạng.
3. Thiết bị ghi lượt vào hội thoại. Với một đến ba gloss, người tiếp nhận đọc chuỗi nhãn. Từ bốn gloss, thiết bị giữ chuỗi gốc và thử tạo câu tiếng Việt; khi có kết quả, nội dung được cập nhật trên **chính tin đó**.
4. Người tiếp nhận đọc nội dung trên màn hình, hoặc nghe nếu hệ thống được đặt ở chế độ đọc tự động và có âm thanh.

**Khi không đi theo luồng chính:** Nếu một đoạn ký bị từ chối, màn hình nhắc thử lại mà không thêm nhãn cho đoạn đó. Nếu bộ tạo câu từ chối hoặc không đáp ứng, thiết bị dùng quy tắc cục bộ, giữ chuỗi nhãn nếu không tạo được câu thay thế, và cho biết đã dùng phương án dự phòng.

**Sau lượt:** một tin biểu diễn câu vừa chốt; người tiếp nhận có thể trả lời bằng BF-02 hoặc BF-03. Nếu nhận lại sự kiện chốt của cùng lượt, hội thoại không được có thêm một tin giống hệt. *Đối chiếu: FR-01 đến FR-04, NFR-01, NFR-02.*

## BF-02 · Người đối diện gõ câu trả lời tại thiết bị

**Tác nhân:** người trả lời và người đọc. **Trước khi bắt đầu:** giao diện đang ở hội thoại cần trả lời; ô soạn đã hiện.

1. Người trả lời mở bàn phím cảm ứng nếu cần và nhập câu, chẳng hạn “Bạn chờ ở quầy số hai nhé.”
2. Họ kiểm tra nội dung và nhấn **Gửi**. Thiết bị thêm tin văn bản vào hội thoại đang mở.
3. Người vừa ký đọc câu trả lời ngay trên màn hình. Lượt tiếp theo vẫn dùng cùng hội thoại.

**Ngoại lệ:** nút gửi không hoạt động với nội dung chỉ có khoảng trắng. Nếu gửi lỗi, bản đang gõ được giữ lại để người dùng sửa hoặc gửi lại.

**Sau lượt:** cả hai bên thấy nội dung đã gửi, không cần ghép điện thoại hay mở Web Admin. *Đối chiếu: FR-05.*

## BF-03 · Người đối diện nói qua điện thoại đã ghép

**Tác nhân:** người cầm điện thoại và người đọc tại thiết bị. **Trước khi bắt đầu:** thiết bị có thể tạo lời mời ghép; điện thoại mở được trang Đồng hành, được phép dùng micro và có kết nối phục vụ phiên âm.

1. Tại thiết bị, chọn **Ghép điện thoại**. Người trả lời quét QR, vào trang Đồng hành và đợi xác nhận đã ghép.
2. Người trả lời chọn **Chạm để nói**, nói câu trả lời rồi dừng thu. Âm thanh được gửi qua thiết bị chính tới dịch vụ nhận dạng tiếng nói. Chữ trả về lúc này là **bản nháp trên điện thoại**, chưa phải tin nhắn.
3. Người trả lời đọc lại, sửa phần chép sai nếu có, rồi chọn **Gửi tin nhắn**. Người vừa ký đọc phiên bản đã gửi trên thiết bị chính.
4. Khi không dùng điện thoại nữa, người dùng chọn **Ngắt ghép**. Điện thoại quay về màn hình ghép, không còn hiển thị nội dung của lượt ghép vừa kết thúc.

**Ngoại lệ:** không dùng được micro thì có thể gõ tại thiết bị theo BF-02. Nếu không thu được tiếng hoặc phiên âm thất bại, điện thoại báo lỗi; không tự thêm một tin rỗng. Nếu người dùng bỏ bản nháp thì hội thoại cũng không nhận tin.

**Sau lượt:** hội thoại chứa câu trả lời mà người nói chọn gửi, không phải mọi thứ micro đã thu. *Đối chiếu: FR-06, FR-07.*

## BF-04 · Cho phép chia sẻ một hội thoại (tùy chọn)

**Tác nhân:** người thao tác trên thiết bị. **Trước khi bắt đầu:** đã có hội thoại cục bộ. Chia sẻ đang tắt đối với hội thoại mới.

1. Người thao tác mở tùy chọn chia sẻ cho đúng hội thoại và xác nhận bật. Các thay đổi đủ điều kiện của hội thoại đó có thể được gửi tới máy chủ nhận dữ liệu.
2. Khi tắt chia sẻ, các thao tác chưa gửi của hội thoại phải chờ. Thay đổi này không bật hoặc tắt chia sẻ cho hội thoại khác.

**Ngoại lệ:** nếu chưa cho phép chia sẻ hoặc máy chủ nhận chưa khả dụng, không được kết luận rằng nội dung đã tới Web Admin chỉ vì tin đã xuất hiện ở thiết bị.

**Sau lượt:** quyền chia sẻ gắn với từng hội thoại; tắt chia sẻ không phải là lệnh xóa bản mà máy chủ đã nhận. *Đối chiếu: FR-08.*
