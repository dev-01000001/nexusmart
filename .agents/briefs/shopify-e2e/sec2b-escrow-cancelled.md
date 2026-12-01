# SEC2b — ReleaseEscrow: thanh toán đã hủy ⇒ Conflict, không phải NotFound

Luật chung: `.agents/briefs/shopify-e2e/p3-common.md` + `services/payment/CLAUDE.md` + `.claude/rules/payments.md`.

## Bối cảnh
Commit `27f145bf` (SEC-06) sửa `PaymentService::release_escrow` (`services/payment/src/service.rs` ~:4620) chỉ lọc `a.order_id = $1` (+ shop tùy chọn).
Hợp đồng SEC-06: **NotFound chỉ cho mã lạ / mã nhóm thanh toán** (không có phân bổ nào mang `order_id` đó); **phân bổ có thật nhưng không giải ngân được ⇒
`PaymentError::Conflict`** (gRPC `AlreadyExists`, gateway trả 409, web hiện "không thể giải ngân"). Hiện cả 2 truy vấn đều thêm
`p.status NOT IN ('cancelled','expired','failed','superseded')`, nên đơn có phân bổ thật mà thanh toán đã hủy/hết hạn (ví dụ giao thất bại, đơn 0₫) bị trả
NotFound → admin thấy thông điệp sai "nhập mã đơn hàng, không nhập mã thanh toán nhóm". E2E `tests/e2e/13_payment_money_test.go:1278-1340`
(`P2_6_ZeroPayableOrder_FailedDeliveryReturnCancelsAllocation`) đang fail vì vậy.

## ĐƯỢC SỬA
`services/payment/src/service.rs`, test PG sẵn có trong `services/payment/tests/` (chọn file đang test release_escrow, ví dụ `pg_integration.rs`),
`tests/e2e/13_payment_money_test.go` (chỉ subtest P2_6). Không sửa file khác, không migration.

## Việc
1. Trong `release_escrow`, khi truy vấn khóa nhóm (`group_keys`) không thấy dòng nào: kiểm thêm (1 truy vấn nhẹ, không khóa) có phân bổ nào
   `a.order_id = $1 AND ($2 IS NULL OR a.shop_id = $2)` thuộc thanh toán trạng thái `cancelled|expired|failed|superseded` không. Có ⇒
   `PaymentError::Conflict("cannot release escrow for order {id}: payment is {status}")` (không ghi sổ, không đổi trạng thái); không có ⇒ NotFound như cũ.
   Giữ nguyên thứ tự khóa và mọi nhánh khác. Không log PII.
2. Test PG: đơn có phân bổ, thanh toán bị hủy ⇒ `PaymentError::Conflict` và 0 bút toán mới; mã nhóm / mã lạ vẫn `NotFound` (giữ test sẵn có).
3. E2E P2_6: thay kỳ vọng "không lỗi + released=false" bằng: lỗi gRPC `codes.AlreadyExists` (Conflict) và vẫn không có tiền giải ngân (giữ ý chính của
   test: không chuyển `platform_promo_expense` cho người bán).

## Kiểm (lệnh ngắn)
`cd services/payment && cargo fmt --all -- --check && cargo clippy --all-targets -- -D warnings && cargo test --lib release` (KHÔNG chạy test-db — manager chạy);
`cd tests/e2e && gofmt -l . && go vet ./...`. Báo file:dòng + kết quả thật.
