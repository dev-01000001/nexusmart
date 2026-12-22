# Luồng A: order, user, gateway (đơn), hợp đồng

Đọc `CHUNG.md` cùng thư mục trước, rồi `.claude/skills/checkout-saga/SKILL.md`.

1. **Proto + `action_deadline_at`** (hợp đồng 1). Tính trong MỘT hàm của `OrderService`/`service`, dùng cho mọi chỗ trả `Order` qua `aggregateToProtoForCaller` (hàm này hiện không có config: chọn cách truyền ít sửa nhất). Map ở `handlers_order.go`. Người mua phải nhận rỗng, kể cả người bán đang mua ở shop khác.
2. **Config** `ORDER_SELLER_SHIP_HOURS` (mặc định 96, 0 = tắt). Nếu khác 0 mà không lớn hơn `ORDER_SELLER_CONFIRM_HOURS` thì service không khởi động, báo lỗi rõ. Khai báo ở compose, `.env.example`, Helm order cạnh `ORDER_SELLER_CONFIRM_HOURS`.
3. **Sweep mới** cho PREPARING quá hạn, dùng chung thân với `ScanAutoCancelUnconfirmedOrders` (`handlers.go:1359`), không chép lại hàm. Điều kiện SQL: `status='PREPARING'`, `tracking_code` rỗng, `shipment_job_status <> 'QUEUED'`, không có `pending_shipment_cancel`, mốc xác nhận <= cutoff.
   - **Race bắt buộc xử lý:** người bán tạo vận đơn đồng thời với sweep. Hiện `cancelOrderInternal` thấy mã vận đơn sẽ gọi `CancelShipment` rồi hủy; với sweep này thì KHÔNG được: nếu lúc đọc lại hoặc dưới `FOR UPDATE` đơn đã có tracking, job QUEUED hoặc đang tạo vận đơn thì bỏ qua, đơn giữ nguyên và vận đơn không bị hủy.
   - Hủy phải đi đường chuẩn để hoàn kho, khuyến mãi, tiền đúng như auto-cancel 48 giờ. Đơn đang đổi địa chỉ dở (`ErrAddressChangeInProgress`) thì bỏ qua tick này.
   - Ghi vi phạm `ORDER_SHIP_TIMEOUT` sau khi hủy commit, note "Cửa hàng không bàn giao đơn hàng <mã> trong <giờ> giờ".
4. **user**: cho phép kind `ORDER_SHIP_TIMEOUT` (hằng số, allowlist theo service gọi, migration MỚI đổi CHECK như `0020`, chú thích proto). Mọi quy tắc đếm/khoá shop theo vi phạm áp dụng như `ORDER_CONFIRM_TIMEOUT`: tìm hết chỗ dùng kind đó.
5. **`due_before`** (hợp đồng 4): sửa cả query list và query count/status_counts, chạy `sqlc generate`. Hiện SQL lấy `COALESCE(confirmed_at, created_at)` trên mọi trạng thái, khác với sweep; phải thống nhất với `action_deadline_at`. Sửa cả `MemoryStore`.
6. **`docs/contracts.md`**: cập nhật cả 4 điểm hợp đồng, gồm phần shipping/notification (luồng B, C làm code): `exception_kind`, và việc `order.delivered`/`order.completed` nay báo cả người bán trong ứng dụng. Cập nhật `.claude/skills/checkout-saga/SKILL.md` mục 4, 5 cho sweep mới.

Test tối thiểu: bảng `action_deadline_at` theo trạng thái/vai trò; sweep hủy đúng đơn, không hủy khi có tracking / QUEUED / tắt bằng 0 / chưa tới hạn; race tạo vận đơn (PG thật); đơn VietQR đã trả được hoàn tiền; `due_before`.

Lệnh xanh: `buf lint`; `go test -race ./...` và `golangci-lint run ./...` trong `services/order`, `services/user`, `services/gateway`; test PG order và user.
