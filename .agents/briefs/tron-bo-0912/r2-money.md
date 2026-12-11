# Swarm `money` — hoàn tiền trả hàng khi người mua chịu phí (SHIP08) và chuyển bù khi chuyển thiếu (A14)

Đọc thêm: `services/payment/CLAUDE.md`, skill `checkout-saga`, `add-rpc`, `add-event`, `add-migration`.

## Được sửa
`services/order/**`, `services/payment/**`, `proto/nexusmart/payment/**` (rồi `make proto`; swarm này là swarm DUY NHẤT được chạy `make proto`),
`gen/go/nexusmart/payment/**` (chỉ qua `make proto`), `services/gateway/internal/router/handlers_payment.go` (handler
`handleAdminResolveReconciliationItem` ở dòng ~1226) và `handlers_order.go` (chỉ DTO trả hàng nếu thiếu trường) + test mới cùng thư mục,
`services/notification/**`, `docs/contracts.md` (swarm DUY NHẤT sửa file này trong vòng: các dòng của mục bạn đổi).
Cấm: `web/**` (swarm `sa2`/`site2`), các service khác, `deploy/**`.

## Việc (theo thứ tự)

### 1. SHIP08 — người mua chịu phí trả hàng thì tiền hoàn phải trừ phí (lỗi tiền, ưu tiên cao nhất)
Đặc tả UC-SHIP08: "Phí trả hàng: bên có lỗi chịu theo kết luận." Hiện tại (manager đã xác nhận): `ResolveReturnRefundTarget`
(`services/order/internal/store/return_partial.go:163`) và `executeRefundingSideEffects` (`services/order/internal/service/returns.go:1185-1208`)
gọi `Payment.CreateRefund` đủ `TotalPayableVND - RefundedVND` kể cả khi `return_fee_bearer = BUYER`; sau đó `RecordReturnShippingFee(BUYER)`
(`services/payment/src/service.rs:5934-6012`) ghi Nợ `escrow_liability` hoặc `refund_payable` / Có `shipping_fee_payable` ⇒ người mua nhận đủ
100% trong khi sổ cái trừ phí: tài khoản liability của đơn lệch `-return_fee_vnd`.
Bất biến phải đạt (viết test PG khẳng định số dư từng tài khoản của đơn sau khi hoàn tất, cho cả trả toàn phần và trả một phần, online và COD
nếu COD có đường hoàn):
- `BUYER`: người mua nhận `refund = remaining - min(remaining, return_fee_vnd)`; phí chuyển sang `shipping_fee_payable`; `escrow_liability` và
  `refund_payable` của đơn về đúng 0 sau khi refund settle, BẤT KỂ thứ tự ghi phí trước/sau khi refund settle hoặc refund đang `pending`/
  `manual_review` (nhánh `deduct_from_refund_payable` hiện có không được trừ phí lần hai).
- `SELLER`, `PLATFORM`: hành vi hiện tại giữ nguyên (test chống hồi quy).
- `refund_amount_vnd` lưu ở order/return và số hiển thị cho người mua khớp số thực hoàn; idempotency key refund giữ nguyên quy tắc hiện có.
- DTO trả lời người mua (order return) có `return_fee_vnd` và `return_fee_bearer` để web hiển thị khấu trừ. Proto order đã có 2 trường
  (`proto/nexusmart/order/v1/*.proto:191,193`) và gateway `handlers_order.go` đã đọc `return_fee`: xác nhận REST người mua trả ra; thiếu thì
  thêm ở gateway (không cần đổi proto order).

### 2. A14 — `REQUEST_TOPUP`: yêu cầu người mua chuyển bù khi chuyển thiếu
Đặc tả UC-A14 ngoại lệ: "Chuyển thiếu: yêu cầu người mua chuyển bù hoặc hoàn lại." Hoàn lại đã có (`REFUND`). Thiếu nhánh chuyển bù
(`domain.rs:3483` trả 409 khi actual < expected). Hợp đồng CHỐT (swarm `sa2` làm UI theo đúng):
- Proto: thêm `RECONCILIATION_ACTION_REQUEST_TOPUP = 4` vào `ReconciliationAction`.
- REST `POST /api/v1/admin/reconciliation/queue/{id}/resolve` (`reconciliation.write` + `Idempotency-Key`, như cũ) nhận thêm
  `{"action":"REQUEST_TOPUP","payment_id":"<payment đơn bị chuyển thiếu>","note":""}`. Chỉ hợp lệ khi item có `actual_amount_vnd` <
  số tiền kỳ vọng của payment đó và payment đang chờ thanh toán; sai ⇒ `409 RECONCILIATION_TOPUP_NOT_APPLICABLE`.
  Trả `200 {"item":{...,"status":"awaiting_topup","shortfall_vnd":N,"topup_payment_id":"..."},"refund":null,
  "topup_payment":{"payment_id","amount_vnd","method":"VIETQR","qr_url","qr_code","pay_url","expires_at"},"already_resolved":false}`.
  Gọi lại cùng Idempotency-Key ⇒ cùng kết quả.
- Payment tạo một payment VietQR `amount_vnd = shortfall_vnd` cho cùng người mua, `idempotency_key = order_id = "reconciliation-topup:<item_id>"`
  (mẫu giống `address-surcharge:` đã có ở order/payment; không đụng tổng tiền đơn). Item chuyển `awaiting_topup` (migration mới, forward-only).
- Khi payment chuyển bù `succeeded` (webhook/đối soát như mọi payment VietQR): trong CÙNG transaction, ghi nhận khoản đã nhận của item như
  `ASSIGN` đủ tiền (actual + topup = expected), payment gốc thành `succeeded`, phát event thanh toán thành công bình thường để order đi tiếp,
  item `assigned`. Khi payment chuyển bù hết hạn/thất bại: item về `pending` kèm ghi chú để kế toán `REFUND` hoặc thử lại.
- Bất biến tiền (test PG khẳng định số dư từng tài khoản):
  - Không ghi sổ hai lần: payment chuyển bù KHÔNG tự đăng bút toán phân bổ escrow/thành công riêng. Sau khi chuyển bù thành công,
    `escrow_liability` của đơn đúng bằng số kỳ vọng của payment gốc, `gateway_clearing` nhận đúng `actual + shortfall`, không tài khoản nào âm.
  - Order id tổng hợp `reconciliation-topup:<item_id>` không được làm order lỗi/DLQ: payment KHÔNG phát event thành công theo đơn cho payment
    chuyển bù (chỉ phát cho payment gốc); order vẫn bỏ qua an toàn (ack) mọi event mang tiền tố đó, như đang làm với `address-surcharge:`.
  - Hết hạn: trong lúc item `awaiting_topup`, đơn KHÔNG bị huỷ vì hết hạn thanh toán (chọn một: giữ hạn payment gốc tới khi item kết thúc, hoặc
    gia hạn đồng bộ cả hạn ở order; ghi rõ lựa chọn trong báo cáo + contracts). Payment chuyển bù hết hạn ⇒ item về `pending`. Tiền chuyển bù tới
    sau khi đơn đã huỷ ⇒ vào hàng đợi như giao dịch không khớp để kế toán `REFUND`.
- Event `payment.reconciliation.resolved` (đã phát trên mọi nhánh) thêm trường `order_id`, `user_id`, `shortfall_vnd`, `topup_payment_id`
  (rỗng/0 khi không áp dụng). `services/notification` thêm consumer idempotent theo `event_id`: `REQUEST_TOPUP` ⇒ thông báo in-app + email
  cho người mua "Bạn đã chuyển thiếu X₫ cho đơn <mã>. Vui lòng chuyển bù để hoàn tất đơn." kèm link trang thanh toán
  `/checkout/pending/<topup_payment_id>?order=<order_id>` (theo đúng quy ước link thông báo đơn hàng hiện có); `REFUND` có người mua ⇒ thông báo
  đã hoàn tiền. Không có `user_id` ⇒ bỏ qua (ack). Chữ theo glossary, không lộ thuật ngữ kỹ thuật.
- Gateway: chuyển tiếp action mới, `topup_payment`, `shortfall_vnd`, `topup_payment_id` (handler resolve hiện có). Cập nhật `docs/contracts.md`
  (dòng REST resolve, mô tả reconciliation queue, dòng event).

## Kiểm (dán output)
`make proto` (nếu đổi proto) · `cd services/payment && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test <tên test mới>` ·
`cd services/order && gofmt -l . && golangci-lint run ./... && go test -race -count=1 ./internal/...` · tương tự `services/gateway`,
`services/notification`. Test PG viết theo mẫu (`TEST_PAYMENT_DB_URL`, `TEST_ORDER_DB_URL`, `TEST_NOTIFICATION_DB_URL`); manager chạy trên DB thật.
