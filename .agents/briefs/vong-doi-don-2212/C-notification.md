# Luồng C: notification

Đọc `CHUNG.md` trước. File chính: `internal/service/notification.go`.

1. **`order.delivered` và `order.completed` báo thêm cho người bán**, chỉ trong ứng dụng, KHÔNG email. Nội dung:
   - Đã giao: tiêu đề "Đơn hàng <mã> đã giao thành công", nội dung "Đơn hàng <mã> đã được giao tới khách hàng."
   - Hoàn tất: tiêu đề "Đơn hàng <mã> đã hoàn tất", nội dung "Đơn hàng <mã> đã hoàn tất." Không hứa ngày nhận tiền.
   - Link `sellerOrderLink`, category đơn hàng, theo mẫu delivery `role: "seller"` ở `order.confirmed`. Bỏ qua khi thiếu `shop_id`. Kiểm đường gửi chịu được `email == nil`, và web push (nếu có) hoạt động như các thông báo đơn hàng khác.
   - Delivery của người mua giữ nguyên (gồm `emailDedupKey`). Gửi lại cùng event không tạo thông báo trùng cho người bán.
2. **`localizeReason`**: `seller_ship_timeout` → chữ ở hợp đồng 2.
3. **`shipment.updated` có `exception_kind`** (`LOST`/`DAMAGED`, trạng thái `failed`, chiều FORWARD): người mua và người bán nhận chữ ở hợp đồng 3 thay cho "giao thất bại"; người mua không được mời yêu cầu giao lại mà được hướng dẫn liên hệ cửa hàng. Payload cũ không có trường này giữ hành vi cũ.

Test cho cả ba mục; assertion cũ đếm số delivery của hai event ở mục 1 được cập nhật.
Lệnh xanh trong `services/notification`: `go test -race ./...`, `golangci-lint run ./...`, test PG notification.
