# T13 — Thêm hai trường tuỳ chọn vào event cho phiên 5

Đọc `CHUNG.md` trước. Phiên 5 (thông báo) đã đọc sẵn hai trường này ở `services/notification`. Không sửa `services/notification`.

## Được sửa
- `services/promotion/internal/events/voucher_expiry_job.go`, truy vấn và store liên quan trong `services/promotion/internal/store/` (chỉ phần lấy danh sách voucher sắp hết hạn), test cùng package.
- `services/order/internal/events/types.go`, `services/order/internal/service/checkout.go` (chỉ chỗ dựng `OrderCreatedPayload`), test cùng package.
- `docs/contracts.md`: chỉ hai dòng bảng event `promotion.voucher_expiring` và `order.created` (khoảng dòng 838 và 840).

## Yêu cầu
1. `promotion.voucher_expiring` thêm `shop_id` (`json:"shop_id,omitempty"`). Voucher của cửa hàng thì có `shop_id`; voucher nền tảng thì bỏ trường. Lấy từ dữ liệu voucher trong `promotion_db`, không đọc DB khác.
2. `order.created` thêm `payment_expires_at` (RFC3339 UTC, `json:"payment_expires_at,omitempty"`). Chỉ có khi đơn thanh toán online có hạn thanh toán (VietQR, ZaloPay...). COD thì bỏ trường. Giá trị phải đúng mốc mà watchdog hết hạn thanh toán của `order` dùng: tìm nguồn sự thật hiện có, không tự tính một mốc khác.
3. Không đổi trường cũ, không đổi subject, không cần sửa proto.
4. Test:
   - Voucher cửa hàng: payload có `shop_id`.
   - Voucher nền tảng: JSON không có khoá `shop_id`.
   - Đơn VietQR: `payment_expires_at` bằng đúng mốc watchdog dùng.
   - Đơn COD: JSON không có khoá `payment_expires_at`.
5. Cập nhật hai dòng trong `docs/contracts.md`, ghi rõ khi nào có trường.

Mã việc cho báo cáo: `t13-event-fields`.
