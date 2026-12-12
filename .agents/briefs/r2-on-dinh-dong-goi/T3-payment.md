# T3 — L-02 (P1) đối soát bị 504, L-06 (P2) chi hoàn tiền thủ công

Đọc `CHUNG.md` trước.

## Được sửa
- `services/gateway/internal/router/handlers_payment.go` và test cùng package (`*_test.go` mới hoặc `w3b_routes_test.go`)
- `services/payment/src/service.rs`, `services/payment/src/error.rs` (chỉ khi cần cho L-06), test trong `services/payment/tests/` hoặc trong module
- `web/src/features/admin/AdminReconciliationClient.tsx`

Không sửa `router.go`, `httpx/response.go` hay các handler khác của gateway.

## L-02
Admin bấm "Chạy đối soát" cho một ngày có nhiều giao dịch thì nhận 504 `DEADLINE_EXCEEDED` sau 10 giây. Phân tích đầy đủ ở `docs/research/on-dinh-dong-goi/agy-test-do.md` §2.
1. **Gateway.** `handleAdminReconcilePayments` (`handlers_payment.go:1068`) đang dùng timeout gRPC chung 10 giây. Cần cấp timeout riêng, ví dụ 60 giây, và `SetWriteDeadline`, theo đúng mẫu của COD import (`handlers_payment.go:1750-1792`).
   - Test: client timeout 80 ms, server WriteTimeout 200 ms, mock `RunReconciliation` ngủ 350 ms.
   - Trước khi sửa: 504. Sau khi sửa: 200.
2. **Payment.** `execute_online_reconciliation_run` (`service.rs:9863-10241`) mở một transaction cho mỗi giao dịch, kể cả giao dịch đã khớp sẵn.
   - Thêm đường tắt: cặp `ptx` và `local` đã khớp hẳn (`local.status` là `succeeded` hoặc `refunded`, `provider_tx_id` bằng nhau, `amount_vnd` bằng nhau) thì không mở transaction riêng.
   - Ghi các cặp `matched` này chung trong một transaction ở cuối hàm.
   - Bất biến của sổ cái giữ nguyên.
   - Test có DB (seed vài trăm cặp, đo thời gian) để manager chạy bằng test-db. Nếu có thể, thêm unit test cho hàm phân loại cặp đã khớp.

## L-06
Admin chi hoàn tiền thủ công khi người mua chưa khai tài khoản ngân hàng, không nhập ghi chú.
- API trả 409 `ALREADY_EXISTS` kèm câu "Vui lòng cung cấp tài khoản ngân hàng nhận hoàn tiền hoặc ghi chú chuyển khoản thủ công". Ô ghi chú trên UI lại ghi "(tùy chọn)".
- Sửa payment: `service.rs:5341` dùng `PaymentError::Conflict`, đổi thành lỗi tương ứng `FailedPrecondition`, xem `error.rs`.
- Sửa UI ở `AdminReconciliationClient.tsx:1046-1056` và `4060-4064`:
  - Khi khoản hoàn chưa có tài khoản ngân hàng, ô ghi chú thành bắt buộc, nhãn bỏ "(tùy chọn)", và chặn gửi khi ô trống.
  - Hộp thoại hiện tài khoản ngân hàng người mua nếu đã có.
- Test: Rust trả `FailedPrecondition`. Web có test unit nếu logic tách ra được.

Mã việc cho báo cáo: `t3-payment`.
