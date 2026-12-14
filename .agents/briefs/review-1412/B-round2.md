# Vòng 2 backend: hợp đồng chung (manager chốt)

Mọi phiên vòng 2 làm theo đúng hợp đồng dưới đây để không phải chờ nhau.

## Hợp đồng sự kiện `order.return_updated`

Thêm hai trường vào `OrderReturnUpdatedPayload` (`services/order/internal/events/types.go`). Chỉ điền khi `status == "REFUNDED"`:

| Trường JSON | Kiểu | Ý nghĩa |
|---|---|---|
| `refund_amount_vnd` | `int64`, con trỏ, `omitempty` | Tổng tiền đã tất toán cho **yêu cầu trả hàng này**. Bằng tổng `AmountVND` các leg đã settled trong `refund_legs_json`; không có leg thì lấy `rr.RefundAmountVND`. Có thể bằng `0` khi phí ship người mua chịu ≥ giá trị trả. Khi `REFUNDED` thì luôn có mặt. |
| `refund_method` | `string`, `omitempty` | Phương thức `payment.refund_settled` báo về cho các leg: `BANK_TRANSFER` hoặc `ZALOPAY`. Nếu các leg khác phương thức nhau hoặc không biết phương thức thì để rỗng. **Không** suy ra từ `orders.payment_method`, vì ZaloPay có thể rơi sang chuyển khoản tay. |

Notification đã khai báo sẵn `RefundAmountVND` và `RefundMethod` (`notification.go:3077-3080`). Giữ nguyên tên JSON đó.

## Luật thông báo hoàn tiền trả hàng

- `payment.refund_settled` có `idempotency_key` bắt đầu bằng `order-return-refund:` **không** gửi in-app, email hay Web Push cho người mua nữa.
- `order.return_updated(REFUNDED)` là nguồn duy nhất báo người mua và mang tổng tiền ở trên.
- Hoàn do huỷ đơn và hoàn thủ công giữ nguyên hành vi hiện tại.

## Mã lỗi mới

| Mã | gRPC | HTTP | Nguồn |
|---|---|---|---|
| `PAYOUT_BLOCKED_BY_FEE_DEBT` | `FailedPrecondition` | `409` | payment, khi duyệt lệnh rút mà cửa hàng còn nợ phí trả hàng lớn hơn số dư khả dụng (R1-pay-01) |
| `PROVIDER_CIRCUIT_OPEN` | `Unavailable` | `503` | payment, khi cổng thanh toán bị ngắt mạch tạm thời (L-19, R1-pay-04) |

## Ai giữ file nào trong vòng 2

| Phiên | Thư mục |
|---|---|
| B2 | `services/order/**` |
| B3 | `services/notification/**` |
| A1 | `services/gateway/**`, `docs/contracts.md` (người duy nhất sửa file này) |
| W3 | `web/**`, trừ file F3 đang giữ: `web/src/features/site/**`, `web/src/components/Reveal.tsx`, `web/src/app/(site)/s/[host]/page.tsx` |

Luật chung vẫn như `B-backend.md`:
- không commit, không docker hay `make`;
- test viết trước, chạy đỏ;
- test PG đặt tên `TestRV1412_*`;
- báo cáo ghi thêm mục "Vòng 2" (hoặc vòng tương ứng) vào file báo cáo cũ.
