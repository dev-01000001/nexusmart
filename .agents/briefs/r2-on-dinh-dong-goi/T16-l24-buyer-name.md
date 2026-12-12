# T16 — L-24: danh sách chat của người bán hiện tên khách

Đọc `CHUNG.md` trước. Web đã đọc sẵn `buyer_name` (`web/src/features/chat/chatTypes.ts:244`), chỉ thiếu dữ liệu từ backend. Không sửa `web/`.

## Cách làm đã chốt
Tên khách lấy từ hồ sơ khách của cửa hàng ở `order` (`ShopCustomer.display_name`, chính là dữ liệu trang `/seller/customers` đang hiện). Không thêm cột vào `chat`, không gọi `user`.
- Khách chưa từng đặt hàng ở cửa hàng thì không có tên: giữ hành vi hiện tại (web hiện "Khách hàng #id").

## Được sửa
- `proto/nexusmart/order/v1/order.proto`: thêm `repeated string buyer_ids = 9;` vào `ListShopCustomersRequest` (comment: lọc đúng các buyer này, tối đa 100). Chạy `make proto`.
- `services/order`: truy vấn `queries/*.sql` của shop customers (rồi `sqlc generate`), store và handler `ListShopCustomers`, test cùng package. `shop_id` vẫn lấy từ claims như hiện nay. Quá 100 id thì `InvalidArgument`.
- `services/gateway`: handler danh sách hội thoại của người bán (và chi tiết một hội thoại nếu có route riêng), test cùng package. Gọi `ListShopCustomers` **một lần** cho cả trang với `buyer_ids` của trang, bằng JWT của người bán đang gọi, rồi điền `buyer_name` vào từng hội thoại. Lỗi khi gọi `order` thì ghi log WARN và trả danh sách không có tên, không trả 5xx.
- `docs/contracts.md`: chỉ dòng của `ListShopCustomers` / `GET /api/v1/seller/customers` (nếu ghi tham số) và dòng danh sách hội thoại người bán.

Không đổi API của người mua. Không đổi proto `chat`.

## Test
- `order`: lọc `buyer_ids` chỉ trả đúng các buyer đó, và chỉ trong shop của claims (buyer của shop khác không lộ). Test PG nếu có sẵn mẫu, ghi "chờ manager chạy test-db".
- `gateway`: trang có 2 hội thoại, một khách có đơn, một khách chưa: chỉ khách có đơn có `buyer_name`; `order` lỗi thì vẫn 200.

Mã việc cho báo cáo: `t16-l24-buyer-name`.
