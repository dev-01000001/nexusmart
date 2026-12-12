# T2 — Lỗi trong `services/order`: L-15 (P1), v-22 (P2), L-21 (P2), L-26 (P3)

Đọc `CHUNG.md` trước. **Chỉ sửa trong `services/order/`**, gồm code và test. Không sửa `gen/go`, `proto/` hay `services/gateway`. Nếu cần sửa ngoài `services/order/` thì ghi vào báo cáo.

## L-15 (P1, chủ dự án đã duyệt cách sửa)
Hiện nay: người bán xác nhận đã nhận đúng hàng trả về (`ConfirmReturnReceived`), nhưng nếu khoản hoàn tiền tạo ra ở trạng thái `REFUND_STATUS_PENDING` thì `executeRefundingSideEffects` trả về sớm (`internal/service/returns.go:1263-1296`). Bước cộng tồn (`returns.go:1376-1383`) chỉ chạy sau khi admin chi tiền (`payment.refund_settled`). Trường hợp này áp dụng cho cả COD và VietQR.

Cần sửa:
- Khi `ShouldRestock && !RestockDone`, cộng tồn ngay lúc người bán xác nhận, không phụ thuộc trạng thái hoàn tiền.
- Đánh dấu `restock_done`. Khi `refund_settled` tới sau đó thì không cộng lần hai.
- Giữ thứ tự `ConfirmStock` rồi mới `RestockOrderItems` (P0-2).

Test cần có:
- `ConfirmReturnReceived` với `CreateRefund` trả PENDING và `ShouldRestock=true`: phải gọi `RestockOrderItems` đúng 1 lần, và `restock_done=true`.
- Sau đó gọi `onPaymentRefundSettledForReturn`: không có thêm lần cộng tồn nào.
- Nhánh `ACCEPT_REFUND` (`ShouldRestock=false`) không đổi.
- Xem `qa_order4_test.go:56-177` và `r2_money_test.go:120-166` để làm theo cách mock.

## v-22 (P2, bảo mật)
`ListOrdersNeedingReview` (`internal/service/reports.go`) và RPC nội bộ `ListOrders` trả số điện thoại người nhận không che.
- Tìm quy tắc che số điện thoại đang áp ở các đường khác, như chi tiết đơn hoặc danh sách người bán, và quyền nào trong `pkg/common/auth/capabilities.json` được xem số đầy đủ.
- Áp đúng quy tắc đó cho hai đường này.
- Test: người gọi không có quyền nhận số đã che. Người có quyền giữ nguyên hành vi cũ.
- Bản tái hiện đầy đủ ở `~/security-audit-skill/nexusmart/run-1/NEEDS-VALIDATION.md`, tìm "phone masking".

## L-21 (P2, chưa kiểm)
Phiên 5 báo: khi tạo vận đơn trả hàng, `internal/store/postgres_returns.go:677` phát thêm một event `order.return_updated` từ `AWAITING_SHIPMENT` sang `AWAITING_SHIPMENT`, nên người mua nhận thư trùng.
- Trước tiên kiểm xem có đúng vậy không.
- Nếu đúng: chỉ phát event khi trạng thái thật sự đổi, hoặc gộp vào một event duy nhất lúc chấp nhận trả hàng (khi đó event mang mã vận đơn nếu đã có). Kèm test.
- Nếu không đúng: giải thích trong báo cáo.

## L-26 (P3)
Mở chi tiết một đơn chưa có yêu cầu trả hàng thì `order` ghi log WARN `GetReturnRequest NotFound`. NotFound ở chỗ này là bình thường, nên hạ xuống mức debug hoặc bỏ log. Không đổi hành vi trả về.

Mã việc cho báo cáo: `t2-order`.
