# Shopify admin: xem tận mắt (12/12/2026, khoảng 21:44)

Store dùng thử của chủ dự án, mở bằng Chrome đã đăng nhập sẵn. Admin **đã ở tiếng Việt sẵn**, không đổi ngôn ngữ tài khoản. Chỉ xem và mở bản xem trước mẫu email. Không bấm Lưu, Xuất bản, Gửi bản kiểm tra hay Đăng ký.

Ảnh: `.runs/cau-chu/shots/shopify-*.jpg` (thư mục git-ignore; ảnh thanh bên có tên và email chủ dự án, không đưa ra ngoài).

## Menu và trạng thái trống

- Menu trái: Trang chủ · Đơn hàng (con: Bản nháp) · Sản phẩm · Khách hàng · Tăng trưởng · Giảm giá · Nội dung · Thị trường · Phân tích · Kênh bán hàng › Cửa hàng trực tuyến · Ứng dụng · Cài đặt.
- Đơn hàng trống (`shopify-don-hang-trong.jpg`): tiêu đề "Đơn hàng sẽ hiển thị tại đây", một câu nói lý do và việc cần làm, một nút chính, một liên kết "Tìm hiểu thêm về đơn hàng".
- Sản phẩm trống: "Bắt đầu bằng cách thêm hàng tồn cho cửa hàng với các sản phẩm khách hàng sẽ yêu thích", nút "Thêm sản phẩm", "Nhập".
- Khách hàng: "0 khách hàng", "Chiếm 0% **tệp khách hàng**". Glossary của ta cấm "tệp khách", nhưng Shopify bản Việt có dùng. Không đổi luật vì chuyện này; chỉ ghi lại.
- Giảm giá: tiêu đề "Ưu đãi giảm giá", mô tả "Thêm mã giảm giá và giảm giá tự động được áp dụng tại trang thanh toán", nút "Tạo giảm giá".
- Trang chủ: thẻ việc cần làm, mỗi thẻ một câu lợi ích, một nút động từ ("Thêm sản phẩm", "Chọn chủ đề", "Kích hoạt thanh toán", "Thiết lập miền", "Đặt mức phí vận chuyển"); đếm "Đã hoàn thành 0 trong số 3 nhiệm vụ".

## Thông báo email (Cài đặt › Thông báo)

Ảnh `shopify-thong-bao-khach-hang.jpg`. Ba nhóm: Thông báo cho khách hàng, Thông báo cho nhân viên, Webhook.

- **Mỗi sự kiện một email, mỗi email một dòng mô tả "Gửi khi …"**: Xác nhận đơn hàng ("Gửi khi khách hàng đặt hàng"), Xác nhận vận chuyển, Đơn hàng đã bị hủy, Hoàn tiền đơn hàng, Lỗi thanh toán, Nhắc nhở thanh toán, Cập nhật về quá trình vận chuyển, Đang giao hàng, Đã giao, Yêu cầu trả lại đã phê duyệt, Yêu cầu trả lại bị từ chối, Đã nhận yêu cầu, Thiết lập lại mật khẩu tài khoản khách hàng, Xác nhận thay đổi địa chỉ email khách hàng… Không có email nào lặp cho cùng một sự kiện.
- **Người gửi**: cảnh báo "Các miền công cộng như Gmail không hỗ trợ gửi tùy chỉnh. Khách hàng sẽ thấy email của bạn dưới dạng store+…@shopifyemail.com. Để tăng khả năng nhận diện thương hiệu, hãy dùng tên miền tùy chỉnh…". Shopify gửi thay mặt cửa hàng, khách thấy tên cửa hàng.
- **Xác nhận đơn hàng** (`shopify-email-xac-nhan-don.jpg`): chủ đề "Đã xác nhận đơn hàng #9999". Không có tiền tố "Shopify". Đầu thư là tên cửa hàng ("Cửa hàng của tôi") và "ĐƠN HÀNG #9999". Tiêu đề "Cảm ơn bạn đã đặt hàng!", câu "Bạn sẽ nhận được email khi đơn hàng đã sẵn sàng để lấy." Nút "Xem đơn hàng của bạn", liên kết "Truy cập cửa hàng của chúng tôi". Sau đó là "Tổng quan đơn hàng" có ảnh, số lượng và giá.
- **Đơn hàng đã bị hủy** (`shopify-email-huy-don.jpg`): chủ đề "Đơn hàng #9999 đã bị hủy". Thân: "Đơn hàng của bạn đã bị hủy", "Đã hủy đơn hàng #9999 theo yêu cầu của bạn và vô hiệu hóa khoản thanh toán.", rồi danh sách "Các mặt hàng đã xóa".
- **Hoàn tiền đơn hàng**: chủ đề "Thông báo hoàn tiền". Thân: "Đã hoàn tiền cho đơn hàng của bạn", "Tổng số tiền hoàn lại: **85 VND**. Khoản hoàn tiền này có thể mất đến 10 ngày để hiển thị trong tài khoản của bạn." Câu này nói việc đã xảy ra và điều khách nên chờ.
- **Đơn hàng mới (gửi nhân viên/chủ cửa hàng)**: chủ đề "[Cửa hàng của tôi] Đơn hàng #9999 do Smith John đặt". Thân: "Đã tạo đơn hàng mới · 9 mặt hàng", nút **"Xem đơn hàng"**.

## Chỗ Shopify bản Việt cũng chưa sạch (không bắt chước)

- Tiền lúc "13đ", lúc "85 VND" trong cùng bộ mẫu.
- Ngày giờ lẫn tiếng Anh trong email nhân viên: "9:45 pm • Dec 12"; nhãn "Standard", "Express".
- Câu dịch máy: "Tại cửa hàng mặt hàng", "Vận chuyển mặt hàng", "Các mặt hàng đã xóa".

## Rút ra cho NexusMart

1. Một sự kiện, một email. Thư xác nhận đơn gửi một lần.
2. Chủ đề email mang tên cửa hàng hoặc chỉ nói sự việc, không gắn tên nền tảng.
3. Email cho người bán có nút mở thẳng đơn hàng.
4. Email hoàn tiền nói số tiền và thời gian tiền về.
5. Trạng thái trống gồm một câu lý do và việc cần làm, một nút chính.

## Shopify/product-taxonomy `dist/vi` (MIT, bản `2026-11-unstable`, đọc bằng `gh api` ngày 12/12)

- Thuộc tính gốc: `Màu` (TaxonomyAttribute/1), `Kích cỡ` (/2778), `Kích cỡ giày` (/87), `Chất liệu …`. Dùng làm nguồn cho đề xuất "kích cỡ" thay "size" trên trang nền tảng.
- Danh mục cấp 1 tiếng Việt (`Quần áo & Phụ kiện`, `Sức khỏe và sắc đẹp`, `Thực phẩm, đồ uống và thuốc lá`…). Có chỗ dịch máy hoặc gõ sai: `Trưởng thành` (Mature), `Tiện ích sản phẩm`, `Quấn áo` (aa-1). Không chép nguyên.
- `return_reasons.txt`: **tên lý do vẫn là tiếng Anh** (`Changed my mind`, `Item not as described`, `Received the wrong item`, `Damaged or defective`, `Too small`, `Too big`, `Arrived late`…). Chỉ phần `description` trong `return_reasons.json` là tiếng Việt, ví dụ "Sản phẩm không khớp với mô tả, hình ảnh hoặc thông số kỹ thuật…". Bộ này không cho sẵn tên lý do trả hàng bằng tiếng Việt. Muốn dùng thì phải tự đặt tên ngắn, lấy ý từ mô tả.
