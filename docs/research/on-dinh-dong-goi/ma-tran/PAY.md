# Ma trận luồng nhóm UC-PAY (Thanh toán)

Nguồn đối chiếu: `docs/spec.md:110-117`, `docs/contracts.md`, `proto/nexusmart/*/v1/*.proto`, `pkg/common/auth/auth.go`, `services/payment/src/auth.rs`, `services/gateway/`, `services/payment/`, `services/order/`, `services/user/`, `services/shipping/`, `services/notification/`, `web/src/app/`, `tests/e2e/`, `tests/e2e-web/`.

---

## UC-PAY01 Thanh toán bằng QR chuyển khoản (VietQR)
- **Vai trò:** Người mua; cổng QR (PayOS hoặc SePay; chế độ dev/test dùng mock).
- **Các bước trên UI:**
  1. `/s/[host]/checkout` (`web/src/app/(site)/s/[host]/checkout/CheckoutClient.tsx:452,1162`): tải cấu hình phương thức thanh toán (`/api/payment-methods`), chọn `VIETQR` và đặt hàng (`POST /api/checkout`), sau đó điều hướng sang `/s/[host]/checkout/pending/[id]` (`web/src/features/checkout/helpers.ts:1754-1776`).
  2. `/s/[host]/checkout/pending/[id]` (`web/src/app/(site)/s/[host]/checkout/pending/[id]/PaymentWaitingClient.tsx`, dùng `web/src/features/commerce/RetryPaymentBox.tsx:239,375,493` + `web/src/features/commerce/VietQrPreview.tsx`): hiển thị ảnh QR (`qr_url`), nội dung chuyển khoản, số tiền, đồng hồ đếm ngược 15 phút (5 phút với Flash Sale), mở kết nối SSE (`/api/payments/[id]/events`) kèm polling fallback 3,5s (`RetryPaymentBox.tsx:80,407-420`), tự chuyển trạng thái/đến chi tiết đơn khi `SUCCEEDED`, hoặc cho bấm thử lại / đổi phương thức (`POST /api/payments/[id]/retry`).
  3. `/s/[host]/orders/[id]` (`web/src/features/account/OrderDetailClientView.tsx`): nhúng `RetryPaymentBox` cho đơn `PENDING` để quét lại QR hoặc đổi phương thức.
- **BFF + Gateway REST:**
  - `GET /api/payment-methods` (`web/src/app/api/payment-methods/route.ts`) -> `GET /api/v1/payment-methods` (`services/gateway/internal/router/router.go:284`).
  - `POST /api/checkout` (`web/src/app/api/checkout/route.ts:18`) -> `POST /api/v1/checkout` (`router.go:358`, `handlers_order.go:542`).
  - `GET /api/payments/[id]` (`web/src/app/api/payments/[id]/route.ts`) -> `GET /api/v1/payments/{id}` (`router.go:377`).
  - `GET /api/payments/[id]/events` (`web/src/app/api/payments/[id]/events/route.ts:17`) -> `GET /api/v1/payments/{id}/events` (`router.go:138`, proxy thẳng sang `payment:8086/payments/{id}/events` tại `services/payment/src/http.rs:80,550`).
  - `POST /api/payments/[id]/retry` (`web/src/app/api/payments/[id]/retry/route.ts`) -> `POST /api/v1/payments/{id}/retry` (`router.go:378`, `handlers_payment.go:659`).
  - Webhook cổng (không qua BFF): `POST /webhooks/vietqr` (`router.go:191` -> `http.rs:78,237`), `POST /webhooks/payment` (`router.go:190` -> `http.rs:77,228`).
- **RPC:**
  - `OrderService.CreateCheckout` (JWT người dùng).
  - `PaymentService.CreatePayment` (`services/order/internal/service/checkout.go:577-602`): gọi với JWT người dùng khi checkout; cho phép token service `order-service` (`services/payment/src/auth.rs:88`) cho recovery.
  - `PaymentService.GetPaymentMethodConfigs`, `PaymentService.GetFeeConfig`: nội bộ dùng token service `order-service` (`services/payment/src/auth.rs:92-93`; `GetPaymentMethodConfigs` cũng mở public từ gateway).
  - `PaymentService.GetPayment` (JWT người dùng từ gateway; nội bộ token service `order-service` tại `auth.rs:89`).
  - `OrderService.RetryPayment` (JWT người dùng) -> gọi nội bộ `PaymentService.CancelPayment` và `PaymentService.CreatePayment` (token service `order-service`, `auth.rs:88,90`).
  - `ProductService.ConfirmStock` / `ReleaseStock` và `PromotionService.ReleasePromotion` (nội bộ token service `order-service`, `pkg/common/auth/auth.go:110-111,152`).
- **Event NATS:**
  - `payment.succeeded`: `payment` phát qua `outbox_events` (`services/payment/src/service.rs:12635`, worker `workers.rs:466`); `order` tiêu thụ (`services/order/internal/events/consumer.go:290`, chuyển `PENDING -> CONFIRMED`, gọi `ConfirmStock`; nếu late payment trên đơn đã hủy/superseded thì tự tạo refund ở `handlers.go:261-312` hoặc phía `payment` tạo refund) và `notification` tiêu thụ (`services/notification/internal/service/notification.go:2003`).
  - `payment.failed` / `payment.expired`: `payment` phát qua `outbox_events` (`service.rs:2188,2582,8532`); `order` (`consumer.go:297-308`, hủy đơn + trả tồn kho/khuyến mãi) và `notification` (`notification.go:2081,2120`) tiêu thụ.
  - `order.created` / `order.confirmed`: `order` phát qua `outbox_events` (`services/order/internal/store/postgres.go:1206,1232`); `notification` tiêu thụ.
- **Test phủ:**
  - `tests/e2e/03_vietqr_checkout_test.go:TestE2E_MultiShopCheckout_VietQRMock`
  - `tests/e2e/05_webhook_security_test.go:TestE2E_PaymentWebhookIdempotencyAndSecurity`
  - `tests/e2e/07_saga_compensation_test.go:TestE2E_PaymentFailed_SagaCompensation`
  - `tests/e2e/10_payment_sse_auth_test.go:TestE2E_PaymentSSEAuthAndOwnership`
  - `tests/e2e/12_order_money_test.go:TestE2E_OrderMoneyAndLifecycleFixes` (`D_RetryPaymentValidAndCancelledConflict`)
  - `tests/e2e/13_payment_money_test.go:TestE2E_PaymentMoney_R1_And_LatePayment`, `TestE2E_PaymentMoney_Round2_ReviewB`, `TestE2E_PaymentMoney_Round3_Review2P`
  - `tests/e2e/20_payment_ops_test.go:TestE2E_PaymentOps_ReconciliationQueue_And_VnReconcile`, `TestE2E_PaymentOps_Review3EdgeCases`
  - `tests/e2e/37_payment_w3a_test.go:TestE2E_PaymentW3a_SSEInvalidUUIDReturns400`
  - `tests/e2e/53_audit14_a14_reconciliation_test.go:TestE2E_A14_UnmatchedVietQRManualRefund`
  - `tests/e2e/57_a14_topup_flow_test.go:TestE2E_A14_TopupFlow`
  - `tests/e2e-web/02_site_commerce.test.mjs:completes VietQR mock + HMAC webhook flow on site A -> payment SUCCEEDED & order PAID / CONFIRMED`
  - `tests/e2e-web/10_vietqr_checkout.test.mjs:places VietQR order on site host, renders /checkout/pending/[id], settles via signed webhook -> SUCCEEDED & CONFIRMED`
  - `tests/e2e-web/13_audit_fixes.test.mjs:5d: Flash sale on site host renders approved slot & supports VietQR checkout with flash_sale_item_id`, `5e, 5g, 5h & 5j: ... VietQR wait copy hygiene ...`
- **Mức hiện thực:** **Một phần** — đã hiện thực đầy đủ tạo QR (mock/SePay/PayOS), webhook khớp tiền & idempotent, chuyển lệch tiền/sai nội dung sang hàng đợi đối soát (`reconciliation_queue`), hoàn tiền khi tiền về muộn sau hủy đơn, SSE + polling fallback. Còn thiếu: chưa gọi API hủy payment link phía PayOS khi QR hết hạn/hủy đơn (Luồng ngoại lệ: "QR hết hạn: huỷ payment link"); SSE chỉ chạy in-process chưa fan-out nhiều replica.
- **Nghi lỗi:**
  - `services/payment/src/vietqr.rs:459-472` (`build_emvco_payload`): hardcode độ dài tag `3857` và `0127` bất kể độ dài `bank_bin`/`account_no`, đồng thời thiếu hoàn toàn tag CRC-16 (`6304XXXX`) theo chuẩn EMVCo VietQR; chuỗi `qr_code` (hiển thị nút sao chép ở `VietQrPreview.tsx`) không đúng chuẩn EMVCo ở chế độ SePay/Mock (chỉ ảnh `qr_url` từ `qr.sepay.vn` đúng).
  - `services/payment/src/vietqr.rs:474-572`, `services/payment/src/service.rs:1719-2219`, `8416-8550`: chế độ PayOS chỉ đặt `expiredAt` lúc tạo link (`vietqr.rs:498`), không có lệnh gọi hủy payment link (`POST /v2/payment-requests/{orderCode}/cancel`) khi hết hạn, người mua hủy đơn hoặc bấm thử lại.
  - `services/payment/src/service.rs:802-823`, `services/payment/src/http.rs:566`: SSE dùng `tokio::sync::broadcast` trong bộ nhớ 1 tiến trình, không có pub/sub liên replica; khi chạy >1 pod `payment`, webhook về pod B sẽ không bắn SSE tới client đang nối vào pod A (UI phải dựa vào polling 3,5s).
  - `services/payment/src/vietqr.rs:302-308`: `provider_order_code` (nội dung chuyển khoản) là `NM` + 10 ký tự hex băm SHA-256 của `(payment_id, order_id)` thay vì chứa mã đơn hiển thị `NM-YYYYMMDD-XXXXXXXX` như bước 1 đặc tả ("nội dung chứa mã đơn").
  - `services/payment/src/http.rs:420-494`, `services/payment/src/webhook_security.rs:172-343`: trên `/webhooks/vietqr`, hai nhánh xác thực gốc PayOS (`use_payos_auth`) và SePay (`use_sepay_auth`) không kiểm tra chống replay theo thời gian (`X-Timestamp <= 300s`), chỉ nhánh HMAC chung (`http.rs:512`) kiểm `X-Timestamp`; hai nhánh native chỉ chặn trùng qua `UNIQUE(provider_tx_id)` trong `webhook_events`.

---

## UC-PAY02 Đặt hàng COD và kiểm soát rủi ro COD
- **Vai trò:** Người mua (kèm hãng vận chuyển gửi webhook giao hàng/thu hộ).
- **Các bước trên UI:**
  1. `/s/[host]/account` (`web/src/features/account/AccountClientView.tsx:565,608`): xác thực OTP số điện thoại (`POST /api/users/me/phone/otp` -> `POST /api/users/me/phone/verify`).
  2. `/s/[host]/checkout` (`web/src/app/(site)/s/[host]/checkout/CheckoutClient.tsx:452,595,865,1162`, logic `web/src/features/checkout/helpers.ts:1628-1746`): tải `payment-methods`, tính phí vận chuyển (`/api/checkout/shipping-quote`, trả `cod_supported`), tự khóa/giải thích nếu chưa xác thực SĐT, khu vực không hỗ trợ COD, vượt hạn mức COD, có Flash Sale hoặc `codRejectedCount >= 3`; khi bấm đặt hàng gọi `POST /api/checkout` với `payment_method="COD"`; nếu bị chặn `COD_PHONE_NOT_VERIFIED` hiển thị đường dẫn tới `/account#verify-phone`.
- **BFF + Gateway REST:**
  - `POST /api/users/me/phone/otp` (`web/src/app/api/users/me/phone/otp/route.ts`) -> `POST /api/v1/users/me/phone/otp` (`router.go:318`, `handlers_user.go:952`).
  - `POST /api/users/me/phone/verify` (`web/src/app/api/users/me/phone/verify/route.ts`) -> `POST /api/v1/users/me/phone/verify` (`router.go:319`, `handlers_user.go:978`).
  - `POST /api/checkout/shipping-quote` (`web/src/app/api/checkout/shipping-quote/route.ts`) -> `POST /api/v1/shipping/calculate-fee` (`router.go:258`).
  - `GET /api/payment-methods` -> `GET /api/v1/payment-methods` (`router.go:284`).
  - `POST /api/checkout` -> `POST /api/v1/checkout` (`router.go:358`, `handlers_order.go:542`).
  - `POST /api/seller/orders/[id]/ship` -> `POST /api/v1/seller/orders/{id}/ship` (`router.go:504`, `handlers_order.go:963`, tạo vận đơn kèm `cod_amount_vnd`).
  - Webhook hãng (không qua BFF): `POST /webhooks/shipping/{carrier}` (`router.go:195`).
- **RPC:**
  - `UserService.RequestPhoneOTP`, `UserService.VerifyPhoneOTP`, `UserService.ValidateUser` (JWT người dùng).
  - `ShippingService.CalculateFee` (public/JWT người dùng).
  - `OrderService.CreateCheckout` (JWT người dùng; kiểm tra rule COD ở `services/order/internal/service/payment_switch.go:206-268` gồm OTP SĐT, `cod_supported`, `cod_rejected_count`, tỷ lệ bom hàng `GetBuyerTerminalCODStats`, hạn mức `payment_method_configs[COD]`).
  - `PaymentService.GetPaymentMethodConfigs`, `PaymentService.GetFeeConfig`: nội bộ token service `order-service` (`services/payment/src/auth.rs:92-93`).
  - `PaymentService.CreatePayment`: gọi với JWT người dùng khi checkout COD (`services/order/internal/service/checkout.go:577-602`, tạo bản ghi COD `pending`/`awaiting_collection`, 0 bút toán sổ cái lúc checkout).
  - `ProductService.ReserveStock` (JWT người dùng), `ProductService.ConfirmStock` (nội bộ token service `order-service`, `auth.go:111`).
  - `ShippingService.CreateShipment` (nội bộ token service `order-service`, `auth.go:210`, truyền `cod_amount_vnd`).
  - `UserService.RecordCODRejection` (nội bộ token service `order-service`, `auth.go:47`, gọi ở `services/order/internal/service/handlers.go:682` khi đơn COD `SHIPPING -> RETURNED`).
- **Event NATS:**
  - `user.phone_otp_requested`: `user` **publish thẳng** (`services/user/internal/events/publisher.go:221`, không qua outbox); `notification` tiêu thụ (gửi OTP qua SMS hoặc fallback email/Mailpit).
  - `order.created`, `order.confirmed`: `order` phát qua `outbox_events`; `notification` tiêu thụ.
  - `shipment.updated`: `shipping` phát qua `outbox_events`; `order` (cập nhật `DELIVERED`/`RETURNED`, gọi `RecordCODRejection` nếu bị bom hàng) và `notification` tiêu thụ.
  - `order.delivered`: `order` phát qua `outbox_events`; `payment` tiêu thụ (`service.rs:11350,12408`, ghi `Debit cod_receivable / Credit escrow_liability` và phát `payment.succeeded`) và `notification` tiêu thụ.
  - `order.returned`: `order` phát qua `outbox_events`; `payment` tiêu thụ (hủy allocation COD chưa thu) và `notification` tiêu thụ.
  - `payment.succeeded` (cho sub-order COD đã giao): `payment` phát qua `outbox_events` (`service.rs:12539`); `order` (`postgres.go:1145-1160`, cập nhật `payment_status = SUCCEEDED`) và `notification` tiêu thụ.
- **Test phủ:**
  - `tests/e2e/02_cod_checkout_test.go:TestE2E_MultiShopCheckout_COD`
  - `tests/e2e/09_cancel_restock_test.go:TestE2E_CancelConfirmedCODOrder_RestocksSKU`
  - `tests/e2e/13_payment_money_test.go:TestE2E_PaymentMoney_PAY_B4_CODLifecycle`
  - `tests/e2e/28_w2b_order_test.go:TestE2E_W2B_Order` (`2_FlashSale_Rules_NoCOD_ActiveOnly_ShortExpiry_NoStack`)
  - `tests/e2e/42_shipping_cod_w3b_test.go:TestE2E_W3B_PhoneOTPVerificationAndSecurity`, `TestE2E_W3B_CODEligibilityGatesAndRejectionRate`
  - `tests/e2e/43_consumers_w3b_test.go:TestE2E_W3B_ConsumerPoisonEventsDLQAndOTPRedaction`
  - `tests/e2e-web/02_site_commerce.test.mjs:adds site A SKU to cart, applies site A SHOP voucher, places COD order -> STOREFRONT for shop A`
  - `tests/e2e-web/09_cod_checkout.test.mjs:completes single-shop COD checkout on site host with SHOP voucher and persists order detail & SSR`
  - `tests/e2e-web/15_promotions_reports_bank.test.mjs:7c & 7g: Flash sale disallows COD, enforces ~5m VietQR TTL, and per_user_limit=1 opt-out falls back to shop discount + COD`
  - `tests/e2e-web/18_w3b_a5_cod_shipping.test.mjs:E19: Unverified phone blocks COD with 409 COD_PHONE_NOT_VERIFIED; phone OTP via Mailpit unlocks COD`
  - `tests/e2e-web/19_w3b2_zalopay_config.test.mjs:2. [A6/F1/F2/F3] ZaloPay checkout on site, pay_url allowlist, /checkout/mock-zalopay notice & ZALOPAY->VIETQR->COD switch`
- **Mức hiện thực:** **Đủ** — đủ xác thực OTP SĐT, kiểm soát hạn mức, số lần & tỷ lệ bom hàng, hỗ trợ khu vực thu hộ, gửi `cod_amount_vnd` cho hãng, cập nhật trạng thái thu hộ qua webhook vận chuyển và ghi nhận bom hàng khi từ chối nhận.
- **Nghi lỗi:**
  - `services/order/internal/service/checkout.go:577-683`: đặc tả bước 3 ghi "Đơn chuyển thẳng sang confirmed, không qua Payment", nhưng thực tế `order` vẫn gọi đồng bộ `PaymentService.CreatePayment(COD)` lúc checkout để tạo bản ghi COD `awaiting_collection`; nếu `PaymentService` trả lỗi cứng lúc checkout thì đơn COD bị hủy (`checkout.go:654-683`) thay vì tách rời khỏi `payment`.
  - `web/src/features/checkout/helpers.ts:1661-1667`, `web/src/lib/server/session.ts:35,79-81`: phía UI chỉ kiểm `codRejectedCount >= 3` (`DEFAULT_COD_MAX_REJECTED`), không có dữ liệu tỷ lệ bom hàng từ session; khi người mua bị chặn theo **tỷ lệ bom hàng** (vd 1/3 đơn COD bị hoàn, `cod_rejected_count < 3` nhưng >= 30% tại `services/order/internal/service/payment_switch.go:253`), nút COD trên `/s/[host]/checkout` không tự tắt trước mà chỉ báo lỗi `COD_REJECTED_LIMIT_EXCEEDED` sau khi bấm đặt hàng (`web/src/features/checkout/messages.ts:277-279`).
  - `services/user/internal/events/publisher.go:221`: `user.phone_otp_requested` publish thẳng lên NATS thay vì qua `outbox_events` (khác luật số 4 `AGENTS.md` cho `user` phát event qua `outbox_events`).

---

## UC-PAY03 Đối soát COD với hãng vận chuyển
- **Vai trò:** Hệ thống; Admin (kế toán).
- **Các bước trên UI:**
  1. `/admin/reconciliation` (`web/src/app/(admin)/admin/reconciliation/page.tsx` + `web/src/features/admin/AdminReconciliationClient.tsx:273,507-543,617,874-927`): mở tab `"COD & lịch sử"`, chọn hãng vận chuyển, tải lên file CSV đối soát COD (`POST /api/admin/reconciliation/cod/import`), xem tổng hợp khớp/lệch, xem danh sách phiên lịch sử `cod_file` (`GET /api/admin/reconciliation/runs?run_type=cod_file`) và xuất CSV báo cáo theo phiên (`GET /api/admin/reconciliation/runs/[id]/items`).
  2. Tab `"Giao dịch lệch"` (`AdminReconciliationClient.tsx:642,967`): xem các mục lệch từ file COD (`source_type="cod_file"`) và đánh dấu tạm treo (`SUSPEND`) kèm ghi chú.
- **BFF + Gateway REST:**
  - `POST /api/admin/reconciliation/cod/import` (`web/src/app/api/admin/reconciliation/cod/import/route.ts:15`) -> `POST /api/v1/admin/reconciliation/cod/import` (`router.go:613`, `handlers_payment.go:1749`).
  - `GET /api/admin/reconciliation/runs` (`web/src/app/api/admin/reconciliation/runs/route.ts`) -> `GET /api/v1/admin/reconciliation/runs` (`router.go:614`).
  - `GET /api/admin/reconciliation/runs/[id]/items` (`web/src/app/api/admin/reconciliation/runs/[id]/items/route.ts`) -> `GET /api/v1/admin/reconciliation/runs/{id}/items` (`router.go:615`).
  - `GET /api/admin/reconciliation/queue` (`web/src/app/api/admin/reconciliation/queue/route.ts`) -> `GET /api/v1/admin/reconciliation/queue` (`router.go:616`).
  - `POST /api/admin/reconciliation/queue/[id]/resolve` (`web/src/app/api/admin/reconciliation/queue/[id]/resolve/route.ts`) -> `POST /api/v1/admin/reconciliation/queue/{id}/resolve` (`router.go:617`).
- **RPC:**
  - `PaymentService.ImportCodReconciliation`, `ListReconciliationRuns`, `GetReconciliationRunItems`, `ListReconciliationQueue`, `ResolveReconciliationItem`: đều dùng JWT nhân viên quản trị (capability `reconciliation.write` / `ledger.read`), **không** dùng token service (`services/payment/src/auth.rs:87-96`).
  - `UserService.WriteAuditLog`: gateway middleware `AdminAudit` gọi bằng JWT người dùng để ghi audit log.
- **Event NATS:**
  - Đầu vào tiên quyết: `order.delivered` (`order` phát qua `outbox_events` -> `payment` tiêu thụ, lưu `tracking_code`/`carrier_code`/`order_code` lên `payment_shop_allocations` và ghi `Debit cod_receivable / Credit escrow_liability`).
  - Khi chạy `ImportCodReconciliation` (`services/payment/src/service.rs:10401-11145`): **không phát event NATS**; chỉ ghi sổ cái `Debit gateway_clearing / Credit cod_receivable` với idempotency `cod-reconcile:{payment_id}:{order_id}:{shop_id}` (`service.rs:11035-11044`) và đẩy dòng lệch vào `reconciliation_queue` (`source_type="cod_file"`).
  - (Cộng `seller_pending` và trừ phí sàn/vận chuyển diễn ra khi `payment` tiêu thụ `order.completed`, không diễn ra ở bước import COD; ghi nhận rõ tại `docs/contracts.md:477`.)
- **Test phủ:**
  - `tests/e2e/42_shipping_cod_w3b_test.go:TestE2E_W3B_CODReconciliationCSV`
  - `tests/e2e-web/18_w3b_a5_cod_shipping.test.mjs:E20/E21: Admin /admin/reconciliation (no mock tab), COD CSV import, runs, queue (cod_file), balanced ledger & carriers`
- **Mức hiện thực:** **Một phần** — đã có admin import CSV COD, so khớp theo mã vận đơn/số tiền, chống chạy trùng phiên (idempotent theo `(payment_id, order_id, shop_id)` và `file_sha256`), đẩy lệch tiền/thiếu vận đơn vào hàng đợi lệch, xuất CSV báo cáo theo phiên và audit log. Thiếu so với đặc tả: chưa có job định kỳ tự kéo dữ liệu đối soát COD từ API hãng vận chuyển (chỉ import tay CSV); đồng thời theo thiết kế đã ghi ở `docs/contracts.md:477`, bước khớp COD chỉ tất toán `cod_receivable -> gateway_clearing` chứ không cộng `seller_pending`/trừ phí tại bước này (chờ `order.completed` sau hạn trả hàng).
- **Nghi lỗi:**
  - `services/payment/src/service.rs:10744-10762`: fallback khớp bằng `order_code` chỉ chạy khi `tracking_code` rỗng, và đối chiếu `a.order_id = $1` nên vận đơn tạo lại mang `client_order_code = "<order_id>-R<n>"` không khớp được nếu `tracking_code` trống (hạn chế đã ghi chú ở `docs/contracts.md:477`).
  - `services/payment/src/service.rs:7200-7211`: với mục lệch `source_type = "cod_file"` trong `reconciliation_queue`, `ResolveReconciliationItem` chỉ cho phép `SUSPEND` (từ chối `ASSIGN`, `REFUND`, `REQUEST_TOPUP`), nghĩa là không có thao tác đóng dứt điểm (resolved/dismissed) mục lệch COD trên UI ngoài việc nhập lại CSV sau khi sửa.

---

## UC-PAY04 Hoàn tiền (refund)
- **Vai trò:** Hệ thống; Admin (kế toán / CSKH / duyệt 2 người); Người mua.
- **Các bước trên UI:**
  1. Người mua tại `/s/[host]/orders/[id]` (`web/src/features/account/OrderDetailClientView.tsx:941,958`): xem trạng thái yêu cầu hoàn tiền (`GET /api/orders/[id]/refunds`), với VietQR/chuyển khoản nhập thông tin tài khoản ngân hàng nhận hoàn tiền (`POST /api/refunds/[id]/bank-account`); với ZaloPay đang hoàn tự động thì ẩn form ngân hàng (chỉ mở nếu chuyển sang `MANUAL_REVIEW`).
  2. Quản trị tại `/admin/reconciliation` tab `"Hoàn tiền"` (`web/src/features/admin/AdminReconciliationClient.tsx:277,669,1019,1073,1130`): xem danh sách hoàn tiền, tạo lệnh hoàn tiền thủ công (`POST /api/admin/refunds`), duyệt/từ chối khoản hoàn tiền lớn 2 người (`PENDING_APPROVAL`, maker != checker), và xác nhận đã chuyển khoản tất toán (`POST /api/admin/refunds/[id]/settle` -> `DONE`).
  3. Quản trị tại `/admin/settings` (`web/src/features/admin/AdminApprovalsPanel.tsx:256`): duyệt/từ chối yêu cầu hoàn tiền lớn 2 người (`POST /api/admin/approvals/refund/[id]/decide`).
- **BFF + Gateway REST:**
  - Người mua: `GET /api/orders/[id]/refunds` -> `GET /api/v1/orders/{id}/refunds` (`router.go:379`); `POST /api/refunds/[id]/bank-account` -> `POST /api/v1/refunds/{id}/bank-account` (`router.go:380`, `handlers_payment.go:1147`).
  - Quản trị: `GET /api/admin/refunds` -> `GET /api/v1/admin/refunds` (`router.go:607`); `POST /api/admin/refunds` (`web/src/app/api/admin/refunds/route.ts:59`) -> `POST /api/v1/admin/payments/{id}/refund` (`router.go:606`); `POST /api/admin/refunds/[id]/decide` & `POST /api/admin/approvals/refund/[id]/decide` -> `POST /api/v1/admin/approvals/refund/{id}/decide` (`router.go:555`); `POST /api/admin/refunds/[id]/settle` -> `POST /api/v1/admin/refunds/{id}/settle` (`router.go:608`).
- **RPC:**
  - `PaymentService.CreateRefund`: **vừa là RPC nội bộ dùng token service `order-service`** (`services/payment/src/auth.rs:91`, gọi từ `order` khi hủy đơn `lifecycle.go:657`, giao hoàn `handlers.go:700`, trả hàng `returns.go:1210`, thanh toán muộn `handlers.go:271`, điều chỉnh địa chỉ `address_update.go:1861`) **vừa là RPC quản trị dùng JWT** (`refunds.create`, `grpc.rs:427`).
  - `PaymentService.ListRefunds`, `SubmitRefundBankAccount`, `DecideRefundApproval`, `SettleRefund`: dùng JWT người dùng/nhân viên, **không** dùng token service.
  - `UserService.WriteAuditLog`: gateway `AdminAudit` gọi bằng JWT quản trị.
- **Event NATS:**
  - `order.cancelled` / `order.returned`: `order` phát qua `outbox_events`; `payment` tiêu thụ (`service.rs:11391,11812`, tạo refund idempotent `order-cancel-refund:<order_id>` nếu chưa có) và `notification` tiêu thụ. *(Lưu ý: `order` không phát event riêng tên `order.refund_requested`; khi hủy/trả hàng, `order` gọi thẳng gRPC `PaymentService.CreateRefund` kèm watchdog bù, đồng thời phát `order.cancelled`/`order.returned`.)*
  - `payment.refunded`: `payment` phát qua `outbox_events` (`service.rs:3761,4167,11906`); `order` và `notification` (`notification.go:2166`, giữ yên chưa báo "Đã hoàn tiền" khi `status` là `pending`/`manual_review`) tiêu thụ.
  - `payment.refund_rejected`: `payment` phát qua `outbox_events` (`service.rs:3905` khi checker từ chối khoản lớn); `order` tiêu thụ (chuyển return `REFUNDING -> ESCALATED`).
  - `payment.refund_settled`: `payment` phát qua `outbox_events` (`service.rs:4805` sau ZaloPay `/v2/refund` thành công, `service.rs:5408` sau admin `SettleRefund`); `order` (cập nhật `refunded_vnd`/`REFUNDED`) và `notification` (thông báo đã hoàn tiền cho người mua) tiêu thụ.
- **Test phủ:**
  - `tests/e2e/12_order_money_test.go:TestE2E_OrderMoneyAndLifecycleFixes` (`G_PartialRefundThenReturn_RefundsRemainingOnly`)
  - `tests/e2e/13_payment_money_test.go:TestE2E_PaymentMoney_PAY_B2_RefundAndEscrowInvariant`, `TestE2E_PaymentMoney_R1_And_LatePayment`, `TestE2E_PaymentMoney_Round2_ReviewB`, `TestE2E_PaymentMoney_Round3_Review2P`
  - `tests/e2e/19_order_returns_test.go:TestE2E_OrderW2AReturnsAndShipments`, `TestE2E_OrderW2A_Review2EdgeCases`
  - `tests/e2e/20_payment_ops_test.go:TestE2E_PaymentOps_TwoStepRefund_BankAccount_And_IdempotentSettle`, `TestE2E_PaymentOps_ReviewFixes`, `TestE2E_PaymentOps_Review2Independent`
  - `tests/e2e/44_zalopay_payment_w3b2_test.go:TestE2E_W3B2_A6_ZaloPayAndPaymentMethods`
  - `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`
  - `tests/e2e/50_seller_customers_w2_test.go:TestE2E_W2_SellerCustomers_OrdersPartialRefundCRMAndIsolation`
  - `tests/e2e-web/14_returns_refunds_password.test.mjs:6a: Full VietQR -> ship (PREPARING + sandbox label) -> return -> return label -> confirm-received -> bank-account -> admin settle -> DONE`
  - `tests/e2e-web/19_w3b2_zalopay_config.test.mjs:5. [A6/web-r2] Late ZaloPay callback creates PENDING wallet refund and hides bank-account form on site /orders/[id]`
- **Mức hiện thực:** **Một phần** — đã hiện thực đầy đủ hoàn 2 bước cho VietQR (nhập TK -> duyệt 2 người với khoản lớn -> tất toán `DONE`), hoàn ví tự động ZaloPay (`/v2/refund` + `/v2/query_refund`), hoàn một phần & chặn vượt số tiền đã trả, kiểm tra quyền và audit log. Thiếu so với Luồng ngoại lệ: chưa có giới hạn số lần retry/timeout để tự chuyển lệnh hoàn ví ZaloPay sang `manual_review` khi cổng liên tục timeout/lỗi mạng.
- **Nghi lỗi:**
  - `services/payment/src/service.rs:4330-4728`, `services/payment/migrations/0012_zalopay_and_method_configs.sql:37-45`, `0015_p4_refund_lease_and_audit.sql:10-27`: bảng `refunds` không có cột đếm số lần thử hay hạn mức thời gian; trong `execute_claimed_zalopay_refund`, khi gặp lỗi mạng/timeout (`service.rs:4516-4527`, `4598-4608`, `4640-4651`), mã lỗi tạm thời (`4552-4564`, `4703-4713`) hoặc `PROCESSING` kéo dài (`4546-4551`, `4659-4663`), worker chỉ nhả lease và lặp lại vô hạn sau mỗi 5s cooldown thay vì retry có giới hạn rồi chuyển `manual_review` như Luồng ngoại lệ UC-PAY04 (hiện chỉ lỗi vĩnh viễn đã xác minh qua `/v2/query_refund` mới chuyển `manual_review` tại `4622,4723`).
  - `web/src/app/api/admin/refunds/route.ts:84` vs `services/gateway/internal/router/handlers_payment.go:1043`: BFF `POST /api/admin/refunds` luôn trả HTTP `201` ngay cả khi gateway trả `200` với `already_existed: true` (idempotent replay).

---

## UC-PAY05 Chi trả cho người bán (payout)
- **Vai trò:** Người bán; Admin (kế toán).
- **Các bước trên UI:**
  1. Người bán tại `/seller/finance` (`web/src/app/(seller)/seller/finance/page.tsx` + `web/src/features/seller/SellerFinanceClient.tsx:223,255,276-277,309,347,469`): xem số dư chờ (`pending_vnd`), số dư khả dụng (`available_vnd`), đang chờ rút (`pending_payout_vnd`), khai báo & xác thực OTP tài khoản ngân hàng (`/api/seller/bank-account`, `/verify-otp`), xem sổ cái người bán (`/api/seller/ledger`), tạo yêu cầu rút tiền (`POST /api/seller/payouts`) và xem lịch sử rút tiền.
  2. Quản trị tại `/admin/shops` (`web/src/features/admin/AdminShopsClient.tsx:474,923`): duyệt tài khoản ngân hàng shop khi tên chủ TK không khớp hồ sơ.
  3. Quản trị tại `/admin/reconciliation` tab `"Chi trả người bán"` (`web/src/features/admin/AdminReconciliationClient.tsx:280,694,730,1210`): xem danh sách lệnh rút tiền, duyệt/từ chối lệnh rút tiền (`POST /api/admin/payouts/[id]/decision`), hoặc giải phóng escrow sớm cho đơn (`POST /api/admin/orders/[id]/escrow-release`).
- **BFF + Gateway REST:**
  - Người bán: `GET /api/seller/balance` -> `GET /api/v1/seller/balance` (`router.go:514`); `GET /api/seller/ledger` -> `GET /api/v1/seller/ledger` (`router.go:515`); `GET /api/seller/payouts` -> `GET /api/v1/seller/payouts` (`router.go:516`); `POST /api/seller/payouts` -> `POST /api/v1/seller/payouts` (`router.go:517`); `GET|POST /api/seller/bank-account` -> `GET|POST /api/v1/seller/bank-account` (`router.go:432,435`, `handlers_user.go:1884,1900`); `POST /api/seller/bank-account/verify-otp` -> `POST /api/v1/seller/bank-account/verify-otp` (`router.go:436`, `handlers_user.go:1931`).
  - Quản trị: `GET /api/admin/payouts` -> `GET /api/v1/admin/payouts` (`router.go:609`); `POST /api/admin/payouts/[id]/decision` -> `POST /api/v1/admin/payouts/{id}/decision` (`router.go:610`); `POST /api/admin/orders/[id]/escrow-release` -> `POST /api/v1/admin/orders/{id}/escrow/release` (`router.go:611`); `GET /api/admin/shops/[id]/bank-account` & `POST /api/admin/shops/[id]/bank-account/review` -> `router.go:546-547` (`handlers_user.go:1955,1971`).
- **RPC:**
  - `PaymentService.GetSellerBalance`, `ListSellerLedger`, `RequestSellerPayout`, `ListSellerPayouts`, `DecideSellerPayout`, `ReleaseEscrow`: dùng JWT người bán/nhân viên quản trị, **không** dùng token service (`services/payment/src/auth.rs:87-96`).
  - `UserService.GetShopBankAccountForPayout`: **RPC nội bộ dùng token service `payment-service`** (`pkg/common/auth/auth.go:49`, `payment` gọi khi tạo & duyệt lệnh rút tiền để xác minh TK `VERIFIED` và không trong khóa 24h).
  - `UserService.AddShopBankAccount`, `VerifyShopBankAccountOTP`, `GetShopBankAccount`, `AdminReviewShopBankAccount`, `WriteAuditLog`: JWT người dùng/quản trị.
- **Event NATS:**
  - `order.completed`: `order` phát qua `outbox_events`; `payment` tiêu thụ (chuyển escrow -> `seller_pending:<shop>` + trừ phí sàn/thanh toán/vận chuyển, sau thời gian giữ `PAYMENT_SELLER_HOLD_HOURS` worker `run_escrow_hold_releaser` chuyển `seller_pending -> seller_available` nếu không có khiếu nại/trả hàng hay refund `pending_approval` mở), `promotion` và `notification` tiêu thụ.
  - `payment.payout_decided`: `payment` phát qua `outbox_events` (`services/payment/src/service.rs:6109`); `notification` tiêu thụ (`services/notification/internal/service/notification.go:2294`, gửi in-app + email dẫn về `/seller/finance`).
  - `user.shop_bank_account_otp`: `user` **publish thẳng** (`services/user/internal/events/publisher.go:217`); `notification` tiêu thụ.
- **Test phủ:**
  - `tests/e2e/29_seller_payouts_test.go:TestE2E_SellerPayouts_TwoStepFlow_BankChecks_And_RBAC`
  - `tests/e2e/20_payment_ops_test.go:TestE2E_PaymentOps_SellerHoldPeriod_And_AdminReleaseEscrow`, `TestE2E_PaymentOps_Review2Independent` (`P1_4_ReleaseEscrowRejectsHeldAndAwaitingCollectionWith409`, `P2_4_PostSettlementClawbackDoesNotReleaseNewerOrderHoldEarly`)
  - `tests/e2e/13_payment_money_test.go:TestE2E_PaymentMoney_PAY_B2_RefundAndEscrowInvariant`
  - `tests/e2e/29_payment_w2b_test.go:TestPaymentW2bSellerLedgerMatchesBalanceAndIsolation`
  - `tests/e2e/30_user_bank_stats_test.go:TestUserW2BDirectGRPC`, `TestUserW2BBankAccountGatewayAndMailpit`
  - `tests/e2e/38_user_w3a_test.go:TestUserW3A_D5D6_BankAccountReviewAndOwnerNameGuard`
  - `tests/e2e-web/15_promotions_reports_bank.test.mjs:7e: Ephemeral seller bank account (mismatch -> PENDING_ADMIN_REVIEW -> approve; change -> VERIFIED + 24h lock) & seller ledger` *(chỉ phủ tài khoản ngân hàng & sổ cái; **KHÔNG CÓ** test `e2e-web` phủ tạo/duyệt rút tiền `POST /api/seller/payouts`, `POST /api/admin/payouts/[id]/decision` và `escrow-release`)*.
- **Mức hiện thực:** **Đủ** (trong phạm vi đồ án không chuyển tiền thật, dùng mã tham chiếu chuyển khoản mô phỏng `MOCKBANK-<uuid>` tại `services/payment/src/service.rs:6043`) — đủ luồng `order.completed` -> `seller_pending` -> hết hạn hold -> `seller_available`, giữ tiền khi có tranh chấp/trả hàng/refund chờ duyệt, chặn rút quá số dư khả dụng, chỉ 1 lệnh `PENDING`/shop, maker != checker, kiểm tra TK `VERIFIED` + khóa đổi TK 24h, bút toán ghi kép cân bằng và gửi thông báo.
- **Nghi lỗi:**
  - `services/payment/src/service.rs:5889,6029`: cả `request_seller_payout` và `decide_seller_payout` gán cứng `ChannelAttribution::storefront(shop_id)` cho mọi bút toán `payout_hold`/`payout`/`payout_reject` dù số dư `seller_available:<shop>` có thể đến từ đơn `MARKETPLACE`; tổng sổ cái vẫn cân bằng, nhưng báo cáo lọc theo kênh `GET /api/v1/admin/ledger/summary?sales_channel=STOREFRONT` có thể lệch/âm cục bộ ở `seller_available:<shop>`.
  - `services/user/internal/events/publisher.go:217`: `user.shop_bank_account_otp` publish thẳng lên NATS thay vì qua `outbox_events` (khác luật số 4 `AGENTS.md`).

---

## UC-PAY06 Tự huỷ đơn quá hạn thanh toán
- **Vai trò:** Hệ thống (người mua nhận thông báo kèm nút mua lại).
- **Các bước trên UI:** Không có màn hình kích hoạt (chạy bằng 2 job nền ở `order` và `payment`). Điểm chạm phía người mua khi bấm thông báo hết hạn: `/s/[host]/orders/[id]?action=reorder` (`web/src/features/account/OrderDetailClientView.tsx:304,454-463`) mở hộp thoại "Mua lại" một chạm, hoặc nút "Mua lại" trên `/s/[host]/orders` (`OrdersClientView.tsx:412-416`).
- **BFF + Gateway REST:** Không có REST kích hoạt job. (Điểm chạm đọc/mua lại phía UI: `GET /api/notifications`, `GET /api/orders/[id]`, `POST /api/cart/items`.)
- **RPC:** (toàn bộ là RPC nội bộ dùng **token service `order-service`**):
  - `PaymentService.GetPayment` (`services/order/internal/service/handlers.go:749`, allowlist `services/payment/src/auth.rs:89`).
  - `PaymentService.CancelPayment` với `expiry_watchdog=true` (`handlers.go:773`, allowlist `auth.rs:90`).
  - `ProductService.ReleaseStock` (`handlers.go:162`, allowlist `pkg/common/auth/auth.go:110`).
  - `PromotionService.ReleasePromotion` (`handlers.go:175`, allowlist `pkg/common/auth/auth.go:152`).
- **Event NATS:**
  - `payment.expired`: `payment` phát qua `outbox_events` (`services/payment/src/service.rs:8532` từ worker `run_expiration_scanner`); `order` (`consumer.go:304`, `handlers.go:242`, hủy đơn + trả tồn/voucher/xu) và `notification` (`services/notification/internal/service/notification.go:2120`, gửi thông báo kèm `appendReorderLink: true`) tiêu thụ.
  - `payment.failed` (`cancelled: true`): `payment` phát qua `outbox_events` (`service.rs:2188` khi `order` watchdog gọi `CancelPayment`); `order` tiêu thụ bù trừ, `notification` bỏ qua khi `cancelled: true` (`notification.go:2081`).
  - `order.cancelled` (`reason: "Payment expired"` hoặc `"Payment expired after timeout"`): `order` phát qua `outbox_events` (`services/order/internal/store/postgres.go:1090,1217-1239`, `handlers.go:836`); `notification` (`notification.go:1742-1753`, `isPaymentTimeoutCancelReason` ở `3904-3911` gắn `appendReorderLink: true`), `payment` và `shipping` tiêu thụ.
- **Test phủ:**
  - `tests/e2e/20_payment_ops_test.go:TestE2E_PaymentOps_Review3EdgeCases` (chỉ kiểm nhánh `CancelPayment` + `payment` scanner ở dòng `2245-2318`; chưa có test `tests/e2e` chạy xuyên `order` watchdog -> trả tồn/voucher/xu -> thông báo mua lại; có unit test Go `services/order/internal/service/uc_pay06_expiry_watchdog_test.go`).
  - `tests/e2e-web`: **KHÔNG CÓ** (chỉ kiểm tra text tĩnh tại `tests/e2e-web/13_audit_fixes.test.mjs:258`).
- **Mức hiện thực:** **Một phần** — đã đặt hạn thanh toán khi tạo đơn (`payment_expires_at`, 15 phút mặc định / 5 phút Flash Sale), có job quét ở cả `order` và `payment`, khóa hàng chống hủy trùng, trả tồn kho/voucher/xu, và gửi thông báo kèm liên kết "Mua lại". Thiếu/lỗi so với Luồng chính & Luồng ngoại lệ: khi watchdog bên `order` chạy trước đối với đơn **VietQR**, không hỏi lại cổng PayOS/SePay lần cuối trước khi hủy; và chưa hủy payment link phía PayOS.
- **Nghi lỗi:**
  - `services/payment/src/service.rs:1735-1996` (`cancel_payment_with_options`) & `services/order/internal/service/handlers.go:748-820` (`processExpiredGroup`): khi `order` watchdog quét trước `payment` scanner, `order` gọi `GetPayment` (chỉ đọc DB `payment`) rồi gọi `CancelPayment(expiry_watchdog=true)`; trong `cancel_payment_with_options`, nhánh hỏi lại cổng thanh toán trước khi hủy **chỉ áp dụng cho `method == 'ZALOPAY'`** (`service.rs:1737,1747`), bỏ qua hoàn toàn `VIETQR` (PayOS/SePay). Nếu webhook VietQR bị mất hoặc cổng đang lỗi mạng mà `order` watchdog chạy trước `payment` scanner, đơn VietQR bị hủy ngay mà không kiểm tra lại cổng (sai bước 3 & Luồng ngoại lệ UC-PAY06).
  - `services/payment/src/service.rs:8532`, `services/order/internal/store/postgres.go:1087-1091,1217-1239`, `services/notification/internal/service/notification.go:1725-1766,2120-2164,3904-3911`: khi `payment` scanner hết hạn đơn trước `order` watchdog, `payment` phát `payment.expired` -> `notification` gửi 1 thông báo + 1 email `"Hết hạn thanh toán"` (kèm nút Mua lại), đồng thời `order` tiêu thụ `payment.expired` rồi phát tiếp `order.cancelled` với `reason="Payment expired"` -> `notification` gửi thêm 1 thông báo + 1 email `"Đơn hàng ... đã hủy"` (cũng kèm nút Mua lại), làm người mua nhận **2 thông báo + 2 email trùng nội dung** cho cùng một lần quá hạn.
  - `services/payment/src/service.rs:7920-7939`: truy vấn ứng viên `VIETQR` quá hạn trong `scan_expired_payments_at` không dùng `FOR UPDATE SKIP LOCKED` hay cooldown (khác nhánh `ZALOPAY` tại `7945-7985`), khiến nhiều replica `payment` gọi lặp API hỏi trạng thái PayOS/SePay cho cùng một payment trong cùng lượt quét.

---

## UC-PAY07 Đối soát giao dịch online với cổng thanh toán
- **Vai trò:** Hệ thống; Admin (kế toán).
- **Các bước trên UI:**
  1. `/admin/reconciliation` tab `"Sổ cái & đối soát ngày"` (`web/src/features/admin/AdminReconciliationClient.tsx:272,828-872`): chọn ngày (GMT+7) và bấm chạy đối soát tay (`POST /api/admin/reconcile`), xem thống kê khớp / thiếu ở sàn / thiếu ở cổng / lệch tiền / tự sửa mất callback (`auto_healed_count`) và tải báo cáo CSV.
  2. Tab `"COD & lịch sử"` (`AdminReconciliationClient.tsx:273,507-543,617`): xem lịch sử các phiên đối soát `vietqr`/`payos`/`zalopay` (`GET /api/admin/reconciliation/runs`), tải CSV chi tiết từng phiên (`GET /api/admin/reconciliation/runs/[id]/items`).
  3. Tab `"Giao dịch lệch"` (`AdminReconciliationClient.tsx:274,642,967`): xử lý các giao dịch lệch tiền / không khớp nội dung (`ASSIGN`, `REFUND`, `REQUEST_TOPUP`, `SUSPEND` qua `POST /api/admin/reconciliation/queue/[id]/resolve`).
- **BFF + Gateway REST:**
  - `POST /api/admin/reconcile` (`web/src/app/api/admin/reconcile/route.ts:14`) -> `POST /api/v1/admin/payments/reconcile` (`router.go:612`, `handlers_payment.go:1049`).
  - `GET /api/admin/reconciliation/runs` -> `GET /api/v1/admin/reconciliation/runs` (`router.go:614`).
  - `GET /api/admin/reconciliation/runs/[id]/items` -> `GET /api/v1/admin/reconciliation/runs/{id}/items` (`router.go:615`).
  - `GET /api/admin/reconciliation/queue` -> `GET /api/v1/admin/reconciliation/queue` (`router.go:616`).
  - `POST /api/admin/reconciliation/queue/[id]/resolve` -> `POST /api/v1/admin/reconciliation/queue/{id}/resolve` (`router.go:617`).
  - Nội bộ `payment:8086` (không qua gateway, xác thực bằng `PAYMENT_INTERNAL_API_TOKEN`): `POST /internal/reconciliation/run`, `GET /internal/reconciliation/reports`, `GET /internal/reconciliation/queue` (`services/payment/src/http.rs:82-92,729-798`).
- **RPC:**
  - `PaymentService.RunReconciliation`, `ListReconciliationRuns`, `GetReconciliationRunItems`, `ListReconciliationReports`, `ListReconciliationQueue`, `ResolveReconciliationItem`: đều dùng JWT quản trị (capability `reconciliation.write` / `ledger.read`), **không** dùng token service (`services/payment/src/auth.rs:87-96`).
  - `UserService.WriteAuditLog`: gateway `AdminAudit` gọi bằng JWT quản trị.
- **Event NATS:**
  - `payment.succeeded`: khi đối soát tự sửa callback bị mất (`auto_healed_count`, `services/payment/src/service.rs:10056-10101`) hoặc admin `ASSIGN` mục lệch (`service.rs:13747`), `payment` phát qua `outbox_events`; `order` (chuyển `PENDING -> CONFIRMED`) và `notification` tiêu thụ.
  - `payment.reconciliation.resolved`: `payment` phát qua `outbox_events` khi admin xử lý mục lệch (`service.rs:6913`); `notification` tiêu thụ.
  - `payment.refunded`: `payment` phát qua `outbox_events` nếu admin chọn `REFUND` trên mục lệch (`service.rs:3761`).
- **Test phủ:**
  - `tests/e2e/10_ledger_channel_test.go:TestE2E_LedgerAndReconciliation_ChannelFilter`
  - `tests/e2e/11_payment_internal_auth_test.go:TestE2E_PaymentInternalRoutesAuth`
  - `tests/e2e/13_payment_money_test.go:TestE2E_PaymentMoney_Round3_Review2P`
  - `tests/e2e/19_order_depth_test.go:TestE2E_OrderDepth_ShippingZaloPayReturnsComplaintsAndReconciliation`
  - `tests/e2e/20_payment_ops_test.go:TestE2E_PaymentOps_ReconciliationQueue_And_VnReconcile`, `TestE2E_PaymentOps_ReviewFixes`, `TestE2E_PaymentOps_Review2Independent`, `TestE2E_PaymentOps_Review3EdgeCases`
  - `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`
  - `tests/e2e-web/14_returns_refunds_password.test.mjs:6c & 6e: Seller/Admin carrier & reconciliation smoke + 2 MiB body limit (Content-Length & chunked) -> 413 nosniff` *(chỉ smoke `GET /api/admin/reconciliation/queue`; **KHÔNG CÓ** test `e2e-web` gọi `POST /api/admin/reconcile` hay đối soát online)*.
- **Mức hiện thực:** **Đủ** — đã có job định kỳ hằng ngày + backfill 7 ngày với backoff (`services/payment/src/workers.rs:1085-1186`), so khớp theo mã giao dịch & số tiền, phân loại đủ 4 nhóm (`matched`, `missing_local`, `missing_provider`, `amount_mismatch`), tự sửa mất callback, đẩy lệch tiền sang hàng đợi kế toán, lưu phiên & xuất CSV báo cáo.
- **Nghi lỗi:**
  - `proto/nexusmart/payment/v1/payment.proto:275-279`, `services/payment/src/grpc.rs:599-646`, `services/payment/src/http.rs:749-779`: RPC `RunReconciliation` (và REST `POST /api/v1/admin/payments/reconcile`, `POST /internal/reconciliation/run`) chỉ gọi `service.run_reconciliation(...)` (VietQR/SePay/PayOS), **không có tham số chọn cổng và không gọi `run_zalopay_reconciliation`**; admin không thể kích hoạt chạy tay đối soát ZaloPay từ UI/API (chỉ chạy qua job nền cho các ngày quá khứ `today-1..today-7`).
  - `services/payment/src/service.rs:9668-9757`: với PayOS và ZaloPay (không có API kéo sao kê theo ngày), hàm thu thập giao dịch chỉ duyệt các bản ghi `payments` đã có trong DB cục bộ; do đó không thể phát hiện trạng thái `missing_local` (tiền có ở cổng nhưng thiếu bản ghi ở sàn) cho hai cổng này (chỉ phát hiện được ở chế độ SePay/Mock).
  - `services/payment/src/workers.rs:1085-1157`: `ReconciliationBackoffTracker` lưu trong bộ nhớ tiến trình và `run_reconciliation_backfill_tick` không có khóa phân tán giữa các replica `payment`, nên chạy đa pod có thể tạo trùng nhiều bản ghi `reconciliation_runs` cho cùng `(run_type, run_date)` trong cùng lượt quét (dù hạch toán từng giao dịch vẫn khóa `lock_provider_tx_xact`).

---

## UC-PAY08 Xuất biên nhận đơn hàng
- **Vai trò:** Người mua; Người bán.
- **Các bước trên UI:** không có UI *(đã kiểm tra `web/src/features/account/OrderDetailClientView.tsx`, `web/src/features/seller/SellerOrderDetailClient.tsx`, `web/src/features/seller/SellerOrdersClient.tsx` — nút `window.print()` tại `SellerOrdersClient.tsx:1796` chỉ dùng để in danh sách nhặt hàng `picking-list`, không phải biên nhận đơn hàng)*.
- **BFF + Gateway REST:** không tìm thấy.
- **RPC:** không tìm thấy (`proto/nexusmart/order/v1/order.proto` không định nghĩa RPC biên nhận/PDF).
- **Event NATS:** không tìm thấy.
- **Test phủ:** KHÔNG CÓ.
- **Mức hiện thực:** **Chưa có** *(ưu tiên Thấp theo `docs/spec.md:39,117`: "Use case mức Thấp chỉ đặc tả, không bắt buộc cài đặt")*.
- **Nghi lỗi:** không có (chưa cài đặt).

---

## Bảng tóm tắt

| UC | Vai trò | Route UI chính | Service | e2e | e2e-web | Mức hiện thực |
| --- | --- | --- | --- | --- | --- | --- |
| UC-PAY01 | Người mua; cổng QR (PayOS/SePay) | `/s/[host]/checkout`, `/s/[host]/checkout/pending/[id]`, `/s/[host]/orders/[id]` | Payment, Order, Notification | Có (`03`, `05`, `07`, `10`, `12`, `13`, `20`, `37`, `53`, `57`) | Có (`02`, `10`, `13`) | Một phần |
| UC-PAY02 | Người mua | `/s/[host]/account`, `/s/[host]/checkout` | Order, Shipping, User, Payment, Notification | Có (`02`, `09`, `13`, `28`, `42`, `43`) | Có (`02`, `09`, `15`, `18`, `19`) | Đủ |
| UC-PAY03 | Hệ thống; Admin (kế toán) | `/admin/reconciliation` | Payment, Shipping, Order | Có (`42`) | Có (`18`) | Một phần |
| UC-PAY04 | Hệ thống; Admin; Người mua | `/s/[host]/orders/[id]`, `/admin/reconciliation`, `/admin/settings` | Payment, Order, Notification | Có (`12`, `13`, `19`, `20`, `44`, `45`, `50`) | Có (`14`, `19`) | Một phần |
| UC-PAY05 | Người bán; Admin | `/seller/finance`, `/admin/reconciliation`, `/admin/shops` | Payment, Order, User, Notification | Có (`13`, `20`, `29`, `30`, `38`) | Một phần (`15`, thiếu luồng rút/duyệt payout) | Đủ |
| UC-PAY06 | Hệ thống | Không có UI kích hoạt (điểm chạm `/s/[host]/orders/[id]?action=reorder`) | Order, Payment, Product, Promotion, Notification | Một phần (`20`, chỉ scanner `payment`) | KHÔNG CÓ | Một phần |
| UC-PAY07 | Hệ thống; Admin (kế toán) | `/admin/reconciliation` | Payment, Order, Notification | Có (`10`, `11`, `13`, `19`, `20`, `45`) | Một phần (`14`, chỉ smoke queue) | Đủ |
| UC-PAY08 | Người mua; Người bán | Không có UI | Order | KHÔNG CÓ | KHÔNG CÓ | Chưa có |
