# Shopify admin: xem tận mắt (12/12/2026, store dùng thử, giao diện tiếng Việt)

Xem trong Chrome của chủ dự án, ở store dùng thử còn trống (chưa có đơn, chưa có sản phẩm). Không bấm Lưu và không xuất bản. Bản nháp sản phẩm đã gõ thử thì bấm "Bỏ". Ảnh lưu ở `.runs/kenh-nguoi-ban/shots/shopify-*.jpg`.

Phạm vi xem: những gì một store trống cho thấy. Chưa thấy được: bảng danh sách có dữ liệu (tab chế độ xem, chọn nhiều, thanh hàng loạt), trang chi tiết đơn, Finance (store chưa bật thanh toán), và giao diện admin ở khổ di động. Những mục này dựa vào báo cáo agy `shopify-admin.md` và `shopify-luong.md` (nguồn công khai).

## Khung trang

- **Không có thanh trên.** Bên trái là sidebar nền tối. Trên cùng của sidebar là ô "Tìm kiếm ⌘K", sau đó là menu. Dưới đáy sidebar là "Cài đặt", tên cửa hàng và chuông thông báo (`shopify-home.jpg`). Điều này khớp với báo cáo agy: Shopify đã bỏ thanh trên.
- **Menu cấp 1 (tiếng Việt):** Trang chủ, Đơn hàng, Sản phẩm, Khách hàng, Tăng trưởng, Giảm giá, Nội dung, Thị trường, Phân tích. Nhóm "Kênh bán hàng": Cửa hàng trực tuyến, Agentic. Nhóm "Ứng dụng".
- **Menu cấp 2:**
  - Đơn hàng: Bản nháp.
  - Sản phẩm: Bộ sưu tập, Hàng tồn kho, Đơn đặt hàng, Chuyển hàng, Thẻ quà tặng.
  - Mục cấp 2 chỉ hiện khi đang ở mục cấp 1 tương ứng.
- **Không có mục "Tài chính"** trên menu của store dùng thử này.
- Ô "Làm việc với Sidekick" (trợ lý AI) nổi ở đáy mọi trang.

## Trang chủ

- Store mới thấy tiêu đề chào mừng, ô Sidekick, và các thẻ việc cần làm có ảnh minh hoạ: Thêm sản phẩm để bán, Chọn thiết kế cửa hàng, Thiết lập thanh toán, Đăng ký địa chỉ trang web, Xem lại phí vận chuyển, Bán hàng trên toàn thế giới. Mỗi thẻ có đúng 1 nút.
- Chưa thấy trang chủ của store đã có đơn.

## Trạng thái trống

- **Đơn hàng:** ảnh minh hoạ, tiêu đề "Đơn hàng sẽ hiển thị tại đây", một câu giải thích, 1 nút chính và liên kết "Tìm hiểu thêm về đơn hàng".
- **Sản phẩm:** tiêu đề "Thêm sản phẩm", 2 nút ("Thêm sản phẩm", "Nhập"), thêm một khối gợi ý thứ hai.
- **Giảm giá:** cùng mẫu (ảnh, tiêu đề, câu giải thích, 1 nút "Tạo giảm giá"). Nút "Xuất" ở góc trên bị mờ.
- Đầu trang danh sách Sản phẩm có tab "Tất cả" kèm nút "+" để thêm chế độ xem; góc phải có icon tìm/lọc và icon sắp xếp.

## Form thêm sản phẩm (`shopify-product-new.jpg`, `shopify-product-new-savebar.jpg`)

- **Một trang, hai cột.**
  - Cột chính: ô tải ảnh, video, mô hình 3D; ô "Tên sản phẩm"; ô mô tả có thanh định dạng; nút "Thêm tùy chọn như kích thước và màu sắc"; khối Giá; khối Hàng tồn kho.
  - Cột phụ: trạng thái "Hoạt động", "Tất cả kênh", Danh mục, Loại, Nhà cung cấp, Mẫu chủ đề, Bộ sưu tập, Thẻ.
- **Danh mục mặc định là "Chọn", không chọn sẵn.** Đây là căn cứ cho lỗi L3.
- **Trường phụ ẩn sau nút "+":** "+ Giá so sánh", "+ Giá thành trên mỗi mặt hàng", "+ Đơn giá", "+ Mã SKU", "+ Mã vạch". Form ban đầu chỉ có tên, mô tả, ảnh, giá, tồn kho.
- **Thêm tuỳ chọn:** bấm vào sẽ hiện ô "Tìm kiếm hoặc thêm tùy chọn".
- **Thanh lưu theo ngữ cảnh:** vừa gõ tên, giữa đỉnh trang hiện một thanh tròn đen "Sản phẩm chưa lưu · Bỏ · Lưu". Thanh này không chiếm chỗ của phần nội dung.

## Tạo giảm giá (`shopify-discount-types.jpg`, `shopify-discount-form.jpg`)

- Bấm "Tạo giảm giá" thì mở hộp thoại "Chọn loại giảm giá" với 4 dòng: Số tiền giảm trên sản phẩm, Mua X nhận Y, Số tiền giảm trên đơn hàng, Vận chuyển miễn phí. Mỗi dòng có một câu mô tả.
- **Form tạo là một trang riêng chia hai cột:**
  - Cột trái gồm các mục: Phương thức (Mã giảm giá hoặc Giảm giá tự động, có liên kết "Tạo mã ngẫu nhiên"), Giá trị giảm giá, Điều kiện áp dụng, Yêu cầu mua tối thiểu, Số lần sử dụng tối đa, kết hợp, thời gian.
  - Cột phải là khối **tóm tắt cập nhật ngay khi nhập**: "Tất cả khách hàng · Không có yêu cầu mua tối thiểu · Không giới hạn sử dụng · Không thể kết hợp… · Có hiệu lực từ hôm nay".
- Mặc định: không có đơn tối thiểu, không giới hạn lượt, bắt đầu từ lúc tạo (múi giờ GMT+7), không có ngày kết thúc.

## Điểm dùng làm căn cứ trong `de-xuat.md`

1. Thanh lưu theo ngữ cảnh nổi ở đỉnh và không chiếm chỗ nội dung.
2. Danh mục sản phẩm không chọn sẵn.
3. Trường phụ của form sản phẩm ẩn sau nút "+".
4. Trạng thái trống: 1 ảnh, 1 câu giải thích, tối đa 2 nút.
5. Form giảm giá có khối tóm tắt cập nhật ngay khi nhập.
6. Ô tìm kiếm ⌘K đặt ở vị trí cố định, dễ thấy.
