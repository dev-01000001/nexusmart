# Shopee: xem tận mắt (12/12/2026)

- **Nguồn.** `shopee.vn` trong Chrome, tài khoản của chủ dự án đã đăng nhập, giao diện để tiếng Anh. **Chỉ xem**: không thêm giỏ, không đặt hàng, không nhắn tin, không lưu mã.
- **Ảnh.** `.runs/website-cua-hang/shots/shopee-tanmat-*`. Mọi ảnh đều đã cắt bỏ tên tài khoản.
- **Chưa xem được.** Thêm hàng vào giỏ là làm đổi dữ liệu, nên chưa xem được giỏ và trang thanh toán. Cũng chưa xem giao diện di động (cần app hoặc đổi user agent). Mọi nội dung về giỏ, thanh toán và di động của Shopee vẫn chỉ dựa trên báo cáo agy (`shopee.md`).

## Kết quả tìm kiếm [shopee-tanmat-01-search-filters]

- **Bộ lọc** nằm ở cột trái, luôn hiện trên máy tính. Các nhóm lọc:
  - nơi gửi hàng;
  - danh mục;
  - tuỳ chọn vận chuyển ("Fast");
  - thương hiệu;
  - khoảng giá, có ô min/max và nút áp dụng;
  - Free Shipping;
  - Shopee Fulfilled;
  - Shopee Style;
  - loại shop, ví dụ Mall.
- **Sắp xếp:** Relevance, Latest, Top Sales, Price. Có phân trang dạng "1/15".
- **Thẻ sản phẩm** gồm:
  - nhãn sự kiện "12.12";
  - giá bán và giá gạch, % giảm;
  - nhãn ưu đãi, ví dụ "Any 3 enjoy 12.000đ off";
  - điểm sao, số đã bán ("10k+ sold");
  - nơi gửi hàng.
- **Đầu trang** có khối "Shops related to" kèm voucher của shop và nút "Claim".

## Trang sản phẩm (máy tính) [shopee-tanmat-02-pdp], [shopee-tanmat-03-pdp-buttons]

- **Giá.**
  - Sản phẩm có nhiều phân loại thì hiện **khoảng giá** "54.450₫ - 125.000₫", kèm khoảng giá gạch và nhãn "-1%".
  - **Flash sale sắp diễn ra** được báo ngay dưới giá: "FLASH SALE Starts at 22:00, 12 Dec". Sản phẩm chỉ được gắn nhãn khi có khung giờ thật, kèm giờ bắt đầu.
- **Shipping.** Dòng này tính theo địa chỉ của tài khoản. Với tài khoản này nó hiện "Unserviceable Area".
- **Shopping Guarantee: "15-Day Change Of Mind"** [shopee-tanmat-04-change-of-mind]. Popover ghi rằng người mua được trả hàng miễn phí trong 15 ngày kể từ khi nhận hàng, và được đồng kiểm khi nhận. Kiểm chéo bằng WebSearch: blog Viettel Store viết rằng chính sách này cho trả hàng **kể cả sau khi đã bấm "Đã nhận hàng"**. Trên help.shopee.vn chưa thấy văn bản chính thức nói điều này.
- **Phân loại.**
  - Màu là chip có ảnh nhỏ. Size là chip chữ.
  - Có link "Size Chart".
  - Ô số lượng có nút −/+ và chữ "IN STOCK".
  - Vào từ thẻ ở trang tìm kiếm thì **màu được chọn sẵn** đúng mẫu trên thẻ (`display_model_id` trong URL), còn **size thì không**.
- **Nút.** "Add To Cart" là nút viền, "Buy Now" là nút đặc, hai nút ngang hàng.
- **Thông tin shop** nằm ngay dưới nút mua:
  - trạng thái online;
  - "Chat Now", "View Shop";
  - số đánh giá, tỉ lệ phản hồi (99%), thời gian phản hồi ("within hours");
  - số người theo dõi, thời gian tham gia.

## Đơn mua [shopee-tanmat-05-orders-empty]

- **Tab:** All, To Pay, To Ship, To Receive, Completed, Cancelled, Return Refund.
- **Ô tìm đơn:** "You can search by Seller Name, Order ID or Product name".
- **Trạng thái trống:** hình minh hoạ kèm "No orders yet". Không có nút dẫn đi mua tiếp.

## Kết luận dùng cho `de-xuat.md`

- **Nhãn flash sale.** Shopee chỉ gắn nhãn khi có khung giờ thật, và báo giờ bắt đầu nếu đợt chưa diễn ra. NexusMart đang gắn nhãn từ cờ tĩnh (lỗi L1).
- **Đơn mua.** Shopee chia tab theo trạng thái và có ô tìm đơn. Người mua Việt Nam đã quen cách này.
- **Trả hàng sau khi đã nhận.** Shopee ghi cho trả trong 15 ngày kể từ khi nhận hàng. Việc vẫn trả được sau khi đã bấm "Đã nhận hàng" chỉ có ở nguồn bên thứ ba, chưa xác nhận. NexusMart theo UC-B17: xác nhận đã nhận là hết quyền trả. Đây là quyết định nghiệp vụ của chủ dự án, không phải lỗi.
- **Phân loại.** Shopee không chọn sẵn size. Baymard cũng khuyên như vậy.
