# Shopify: xem tận mắt (store dùng thử, 12/12/2026)

Phiên 2 xem trong Chrome, trên store dùng thử chủ dự án đã đăng nhập sẵn. Admin hiện tiếng Việt.
- Không bấm Lưu, không cài app, không đổi gói.
- Ảnh lưu ở `.runs/tro-ly-ai/shots/shopify-tm-*`, nằm ngoài repo.
- Ảnh có tên và email chủ tài khoản ở góc trái dưới, nên không đưa vào tài liệu.

## Không xem được

- **Shopify Inbox chưa cài.** Menu "Kênh bán hàng" chỉ có "Cửa hàng trực tuyến" và "Agentic". Theo luật, muốn cài thì phải hỏi chủ dự án trước.
- **Cài rồi cũng không bật được tác nhân AI.** Sidekick cho biết Inbox cần gói Basic, Grow, Advanced hoặc Plus. Tác nhân AI còn đòi cửa hàng đang hoạt động và dùng tài khoản khách hàng kiểu mới.
- **Kết luận:** muốn thấy tận mắt màn cài đặt tác nhân AI của Inbox thì phải mua gói. Vì vậy dùng help.shopify.com (đã kiểm chéo trong `shopify.md`) thay cho tận mắt.

## Đã xem

### 1. Cài đặt > Chính sách (`/settings/legal`)

Ảnh: `shopify-tm-01-policies.jpg`, `shopify-tm-02-return-rules.jpg`.

Trang có hai phần tách nhau.

**"Quy tắc trả lại và hủy"** là quy tắc có cấu trúc, bật/tắt riêng:
- **Quy tắc trả hàng:**
  - thời hạn trả hàng (mặc định 30 ngày);
  - "Bắt đầu từ" (mặc định: vận chuyển mặt hàng);
  - ô "Kéo dài thời hạn đến ngày cuối tuần hoặc ngày lễ";
  - phí vận chuyển trả lại (mặc định: miễn phí);
  - "Phí trả về kho" tính theo %;
  - nút "Ghi đè thời hạn trả hàng".
- **Quy tắc hủy:** thời hạn hủy (mặc định 15 phút).
- Ghi chú dưới mỗi quy tắc: quy tắc chỉ áp dụng cho mặt hàng mua sau khi bật hoặc cập nhật.

**"Chính sách bằng văn bản"** gồm 6 trang hiện ở chân trang và trang thanh toán:
- Trả hàng và hoàn tiền
- Bảo mật (tự động, đã xuất bản)
- Điều khoản dịch vụ
- Vận chuyển
- Thông tin liên hệ
- Thông báo pháp lý

Dưới danh sách có câu nhắc: chính sách đề xuất không phải tư vấn pháp lý.

**Áp vào NexusMart:** Shopify tách **số liệu có cấu trúc** (số ngày, phí) khỏi **văn bản**. Trợ lý AI nên đọc số ngày đổi trả từ chỗ có cấu trúc, vì văn bản tự do dễ lệch. Trường hợp "45 ngày" trong khối chính sách của seed (xem `hien-trang.md`) là đúng kiểu lệch này. Vòng này chưa đề xuất thêm quy tắc có cấu trúc, mà ghi vào mục "để sau" của `de-xuat.md`: NexusMart đã có thời hạn đổi trả chung của sàn (7 ngày).

### 2. Sidekick: hỏi cách có trợ lý AI chat cho khách

Ảnh: `shopify-tm-03-sidekick-a.png`, `shopify-tm-04-sidekick-b.png`, `shopify-tm-05-sidekick-c.png`.

Câu hỏi gửi: có trợ lý AI tự trả lời khách thì chỉnh được gì (tên, giọng, kiến thức, khi nào chuyển người). Sidekick tự tìm trong help.shopify.com rồi trả lời. Ý chính:

- **Tên hiển thị:** Sidekick chưa xác nhận được có đặt tên riêng hay không. Thông báo "khách đang chat với AI" do Shopify hiện tự động, **không sửa hoặc ẩn được**.
- **Giọng điệu:** chỉnh trong **Persona**, ví dụ thân thiện, chuyên nghiệp, ngắn gọn, xưng "mình – bạn", đồng cảm khi khách khó chịu, không thúc ép mua hàng.
- **Kiến thức:** AI dùng danh mục sản phẩm, chính sách và nội dung đã xuất bản. Sidekick dặn đừng nhét dữ kiện vào Persona, vì Persona chỉ định hướng cách nói, "không phải nguồn dữ liệu đáng tin cậy".
- **Khi nào AI trả lời:** tất cả hội thoại mới, chỉ ngoài giờ nhân viên trực, hoặc tắt. Chọn ngoài giờ thì phải đặt giờ trực trước.
- **Chuyển người:** khi AI không trả lời được hoặc khách yêu cầu, hội thoại chuyển cho nhân viên kèm ngữ cảnh. Nhân viên không sẵn sàng thì AI đưa email liên hệ của cửa hàng. Persona **không ghi đè** được cài đặt chuyển tiếp và giới hạn an toàn, ví dụ không ép được "không bao giờ chuyển người".
- **Cách triển khai Sidekick khuyên:**
  1. Chuẩn hoá thông tin sản phẩm, giao hàng, đổi trả.
  2. Viết Persona ngắn.
  3. Thử bằng câu hỏi thực tế, kể cả câu AI không nên tự quyết.
  4. Ban đầu cho AI trực ngoài giờ, rồi xem lại hội thoại trước khi mở rộng.
- Cuối câu trả lời có thẻ "Shopify Inbox – Cài đặt" và vài app bên thứ ba (Chatty, Chizy, Moose). Không bấm vào.

**Khớp và bổ sung cho `de-xuat.md`:**
- Khớp: nhãn AI không gỡ được; kiến thức lấy từ dữ liệu đã xuất bản (L1); chuyển người kèm ngữ cảnh; cài đặt chuyển người không bị persona ghi đè; quy trình chạy thử rồi xem lại hội thoại.
- Bổ sung: chính Shopify khuyên **bắt đầu ở chế độ "chỉ ngoài giờ"** rồi mới mở rộng. NexusMart đang để chế độ này ở P2; chủ dự án có thể nâng lên P1 nếu muốn.
- Nguồn này là lời của Sidekick, tức một AI tóm tắt help center. Coi là `observed` cho hành vi của Sidekick, còn chi tiết tính năng Inbox thì vẫn theo help.shopify.com.
