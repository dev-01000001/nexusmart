# Kết quả kiểm tra các mục bàn giao phiên 1–5 sang phiên 6

- Repo kiểm tra (chỉ đọc): `/Users/Apple/Document/nexusmart-on-dinh-dong-goi` (commit `2670ec54`).
- Phương pháp: đọc trực tiếp mã nguồn và các tệp test liên quan, không sửa repo, không chạy Docker/Make.

---

## Mục 1 — L8: Đối soát VietQR chọn hoàn tiền báo "Đã hoàn tiền" ngay khi refund còn `pending` và gửi trùng 2 email

- **Kết luận**: **ĐÚNG**
- **Bằng chứng**:
  - `services/payment/src/service.rs:7742-7751` và `7792-7800` (nhánh `ReconciliationRefundPlan::LinkedPayment`): tạo dòng `refunds` với `status = 'pending'`, `idempotency_key = "recon-refund:<provider_tx_id>"` (`services/payment/src/domain.rs:2305`), và phát ngay `payment.reconciliation.resolved` trong cùng giao dịch DB (kèm `user_id` và `refund_id` tại `services/payment/src/domain.rs:2534,2570-2572`):
    ```rust
    INSERT INTO refunds (payment_id, order_id, amount_vnd, reason, status, idempotency_key, is_late_payment, affects_escrow)
    VALUES ($1, $2, $3, $4, 'pending', $5, FALSE, FALSE)
    // ...
    let event_id = emit_reconciliation_resolved_outbox_tx(&mut tx, &updated_item, input.action, resolved_note, &input.resolved_by, &input.trace_id).await?;
    ```
  - `services/notification/internal/service/notification.go:2420-2455`: xử lý `payment.reconciliation.resolved` với `action == "REFUND"` mà không kiểm tra `p.RefundID` hay trạng thái refund, gửi ngay thông báo + email thứ 1 khẳng định `"Đã hoàn tiền"` (trái với `case "payment.refunded"` tại dòng `2182-2187` đã bỏ qua `pending`/`manual_review`):
    ```go
    case "REFUND":
        body = fmt.Sprintf("Đã hoàn tiền %s cho đơn hàng %s.", amount, code)
        emailSubject = fmt.Sprintf("NexusMart - Đã hoàn tiền đơn hàng %s (%s)", code, amount)
    ```
  - `services/payment/src/service.rs:5406-5420` (`settle_refund_inner`): khi kế toán chuyển khoản và tất toán refund, hệ thống phát `payment.refund_settled` với `method = "BANK_TRANSFER"` và `idempotency_key = "recon-refund:..."`.
  - `services/notification/internal/service/notification.go:2225-2269` và `3696-3700`: `returnRefundOrderIDFromKey` chỉ khử trùng khi `idempotency_key` mang tiền tố `"order-return-refund:"`, nên với `"recon-refund:..."` thì `dedupKey == ""` và hệ thống gửi tiếp **email + thông báo in-app thứ 2**:
    ```go
    dedupKey := returnRefundDoneDedupKey(returnRefundOrderIDFromKey(p.IdempotencyKey, p.OrderID))
    // ...
    title = "Đã chuyển khoản hoàn tiền"
    body = fmt.Sprintf("Đã chuyển khoản hoàn tiền %s cho đơn hàng %s vào tài khoản của bạn.", amount, code)
    ```
  - **Trả lời câu hỏi phụ**:
    - *Có email thứ hai khi `payment.refund_settled` không?* **Có** (chắc chắn gửi vì `dedupKey` rỗng).
    - *Người mua có nhận hai thư mâu thuẫn không?* **Có về mặt trạng thái/thời điểm**: thư 1 báo `"Đã hoàn tiền"` ngay lúc refund mới ở trạng thái `pending` (chưa chuyển tiền, thậm chí người mua có thể chưa khai báo STK nhận hoàn); sau đó khi kế toán mới thật sự chuyển khoản (`SettleRefund`), người mua lại nhận thư 2 `"Đã chuyển khoản hoàn tiền"` cho cùng khoản tiền, dễ gây hiểu nhầm đã hoàn từ trước hoặc hoàn hai lần. *(Riêng nhánh `MarkManualRefund` không gắn payment tại `services/payment/src/service.rs:7820-7857` có `user_id` rỗng nên `notification` bỏ qua không gửi.)*
- **Kịch bản tái hiện**:
  1. Có giao dịch VietQR lệch số tiền/chuyển trễ gắn với đơn hàng của người mua trong `reconciliation_queue`.
  2. Quản trị viên gọi `POST /api/v1/admin/reconciliation/queue/{id}/resolve` với `action: "REFUND"` → `payment` tạo refund `pending` và phát `payment.reconciliation.resolved` → người mua lập tức nhận in-app + email 1 `"Đã hoàn tiền"`.
  3. Sau đó quản trị viên gọi `POST /api/v1/admin/refunds/{refund_id}/settle` → `payment` phát `payment.refund_settled` → người mua nhận tiếp in-app + email 2 `"Đã chuyển khoản hoàn tiền"`.
- **Mức**: `P1`
- **Chỗ sửa nhỏ nhất**: `services/notification/internal/service/notification.go:2420-2458` — khi `strings.TrimSpace(p.RefundID) != ""` trong nhánh `payment.reconciliation.resolved` (`action == "REFUND"`), không báo `"Đã hoàn tiền"` ngay mà đổi nội dung sang `"Đang xử lý hoàn tiền / vui lòng kiểm tra tài khoản nhận hoàn tiền"` (hoặc bỏ gửi thông báo hoàn tất để chờ `payment.refund_settled` tương tự `payment.refunded` ở dòng `2184-2187`).
- **Test đang phủ**: `services/notification/internal/service/r2_money_a14_test.go:93-123` (`TestR2Money_A14_ReconciliationResolved_RequestTopupAndRefund`) đang khẳng định hành vi hiện tại (gửi ngay 1 in-app + 1 email khi có `refund_id: "ref-r2-1"`), nhưng **không có test** nào chạy nối tiếp `payment.reconciliation.resolved(REFUND)` + `payment.refund_settled`.

---

## Mục 2 — L9: Khiếu nại trả hàng chuyển `ESCALATED` không thông báo tới quản trị viên

- **Kết luận**: **ĐÚNG** (quản trị viên không nhận được bất kỳ thông báo in-app, email hay Web Push nào).
- **Bằng chứng**:
  - `services/notification/internal/service/notification.go:2843-2886` (`buildReturnUpdatedPlan`): `buildDeliveries` chỉ tạo đúng 2 người nhận là `role: "buyer"` và `role: "seller"`:
    ```go
    buyerTitle, buyerBody, buyerSubj, sellerTitle, sellerBody, sellerSubj := formatReturnMessages(p, code)
    return []recipientDelivery{
        {role: "buyer", userID: p.BuyerID, ...},
        {role: "seller", shopID: p.ShopID, ...},
    }
    ```
  - `services/notification/internal/service/notification.go:3018-3053` (`formatReturnMessages`, `case "ESCALATED"`): câu chữ gửi buyer/seller thông báo *"đã được chuyển tới quản trị viên NexusMart xem xét phân xử"*, nhưng không sinh `recipientDelivery` cho bất kỳ tài khoản quản trị/CSKH nào.
  - `services/notification/internal/userclient/client.go:19-22`: `Resolver` chỉ có `GetUserContact` và `GetShopOwner`, chưa có RPC lấy danh sách quản trị viên có quyền `returns.resolve` để gửi thông báo.
- **Kịch bản tái hiện**:
  1. Người mua gửi yêu cầu trả hàng (`RequestReturn`), người bán từ chối (`RespondReturn` = `REJECT`), sau đó người mua khiếu nại qua `POST /api/v1/returns/{id}/escalate` (hoặc người bán tranh chấp hàng trả về qua `DisputeReturnGoods`, hoặc hoàn tiền lớn bị từ chối `payment.refund_rejected`).
  2. `order-service` chuyển yêu cầu sang `ESCALATED` và phát `order.return_updated`.
  3. `notification-service` chỉ tạo thông báo + email cho `buyer` và `seller`; hộp thông báo và email của tài khoản admin/CSKH không có thông báo mới nào.
- **Mức**: `P1`
- **Chỗ sửa nhỏ nhất**: Bổ sung RPC/method liệt kê nhân sự có quyền `returns.resolve` trong `services/notification/internal/userclient/client.go:19-22` (gọi `services/user`) rồi thêm `recipientDelivery` tới nhóm nhân sự đó (link `/admin/returns`) trong `buildReturnUpdatedPlan` khi `normalizeReturnStatus(p.Status) == "ESCALATED"` tại `services/notification/internal/service/notification.go:2843-2886`.
- **Test đang phủ**: `services/notification/internal/service/notification_w2_test.go:91`, `notification_w3b2_test.go:722-835`, `b09_exchange_run8_test.go:175-176` chỉ kiểm tra nội dung gửi `buyer` và `seller` ở trạng thái `ESCALATED`; **chưa có test nào** cho thông báo gửi quản trị viên.

---

## Mục 3 — Web Push bị bỏ khi SMTP thử lại

- **Kết luận**: **ĐÚNG**
- **Bằng chứng**:
  - `services/notification/internal/service/notification.go:475-499`: lần xử lý đầu tiên lưu in-app notification vào DB (`insertedNotif = true`) rồi commit transaction (dòng `557`).
  - `services/notification/internal/service/notification.go:573-586`: SMTP chạy **trước** Web Push (`630-681`); khi `s.mailer.Send` lỗi, hàm xóa `processed_events` và `return` ngay nên chưa chạy đến Web Push và chưa ghi `sentPushDedupKey`:
    ```go
    if sendErr := s.mailer.Send(ctx, item.msg); sendErr != nil {
        delErr := s.repo.DeleteProcessedEvent(cleanupCtx, env.EventID)
        return false, fmt.Errorf("send email: %w", sendErr)
    }
    ```
  - Khi NATS gửi lại sự kiện để retry, `tx.HasNotificationForEvent` trả `exists == true` nên `insertedNotif` là `false` (dòng `477-489`). Tới điều kiện thu thập push ở `services/notification/internal/service/notification.go:494-499`:
    ```go
    pushAlreadySent, pErr := tx.HasEmailDedup(ctx, sentPushDedupKey(env.EventID, d.userID))
    if !pushAlreadySent && (insertedNotif || !shouldSendInApp(prefs, d.inApp.Category)) {
        pushesToSend = append(pushesToSend, outboundPush{...})
    }
    ```
    Với người dùng bật cả in-app và push (mặc định), `insertedNotif == false` và `!shouldSendInApp(...) == false` làm điều kiện sai hoàn toàn dù `pushAlreadySent == false` → Web Push bị bỏ qua vĩnh viễn. *(Cùng lỗi xảy ra nếu SMS OTP ở dòng `601-626` lỗi rồi retry.)*
- **Kịch bản tái hiện**:
  1. Người dùng bật nhận cả thông báo trong ứng dụng, email và Web Push, đã đăng ký push subscription.
  2. Một sự kiện (ví dụ `order.created`) đến `notification-service` khi máy chủ SMTP tạm lỗi: lần 1 commit in-app notification, gửi SMTP lỗi, xóa `processed_events` và trả lỗi để NATS retry.
  3. SMTP hoạt động lại, NATS gửi lại cùng `event_id`: in-app đã tồn tại (`insertedNotif = false`), email gửi thành công, nhưng `pushesToSend` rỗng → người dùng không bao giờ nhận Web Push của sự kiện đó.
- **Mức**: `P1`
- **Chỗ sửa nhỏ nhất**: `services/notification/internal/service/notification.go:498` — rút gọn điều kiện thành `if !pushAlreadySent` (vì khử trùng Web Push đã được bảo đảm riêng bằng `sentPushDedupKey` tại dòng `494` và `677`).
- **Test đang phủ**: **Không có test phủ tổ hợp SMTP retry + Web Push**. Các test SMTP retry (`notification_test.go:675-709`, `notification_w2_test.go:276-290,736-773,916-985`, `notification_w3b2_test.go:455-489`, `notification_w3b3_test.go:286-315`) đều để `pusher == nil`, còn `uc_b23_b14_pay02_test.go:52-260` để `mailer == nil`.

---

## Mục 4 — `FLASH_SALE_QUEUE_FULL` hiển thị thành "thao tác quá nhanh" trên web

- **Kết luận**: **ĐÚNG**
- **Bằng chứng**:
  - `services/promotion/internal/service/flash_queue.go:25,169-170`: phát `codes.ResourceExhausted` kèm chuỗi `"FLASH_SALE_QUEUE_FULL: Hàng đợi Flash Sale hiện đã đầy. Vui lòng thử lại sau."`:
    ```go
    case lua.FlashQueueStateFull:
        return nil, status.Error(codes.ResourceExhausted, flashSaleQueueFullMsg)
    ```
  - `services/gateway/internal/httpx/response.go:224-225`: không trích mã nghiệp vụ từ `codes.ResourceExhausted`, trả cứng HTTP `429` và `code = "RESOURCE_EXHAUSTED"`:
    ```go
    case codes.ResourceExhausted:
        return http.StatusTooManyRequests, "RESOURCE_EXHAUSTED", msg
    ```
  - `web/src/lib/server/error-map.ts:12-111,1109-1120`: không có `FLASH_SALE_QUEUE_FULL` trong `KNOWN_PREFIXED_ERROR_CODES` lẫn `resolveSpecificVietnameseMessage`, rơi về câu `"Bạn thao tác quá nhanh. Vui lòng thử lại sau ít phút."`.
  - `web/src/app/api/checkout/flash-sales/[id]/queue/route.ts:22-37`: `handleQueueError` bắt mọi `err.kind === "rate_limited" || err.status === 429` trước tiên rồi ghi đè thành `code: "RATE_LIMITED"` với `formatQueueRateLimitMessage` (`web/src/features/checkout/flashSaleQueue.ts:123-132`: `"Bạn thao tác quá nhanh. Vui lòng đợi vài giây rồi thử lại."`):
    ```ts
    if (err.kind === "rate_limited" || err.status === 429 || code === "RATE_LIMITED") {
      return Response.json({ error: { code: "RATE_LIMITED", message: formatQueueRateLimitMessage(retrySeconds) } }, { status: 429, headers });
    }
    ```
- **Kịch bản tái hiện**:
  1. Khung giờ Flash Sale bật hàng đợi (`queue_enabled = true`) đạt đủ `maxSize` người đang chờ trong Redis.
  2. Người mua mới bấm xếp hàng mua Flash Sale → web gọi `POST /api/checkout/flash-sales/{id}/queue` → gateway gọi `JoinFlashSaleQueue`.
  3. Promotion trả `ResourceExhausted("FLASH_SALE_QUEUE_FULL: ...")` → gateway trả `429 RESOURCE_EXHAUSTED` → BFF biến thành `429 RATE_LIMITED` với câu `"Bạn thao tác quá nhanh. Vui lòng đợi vài giây rồi thử lại."`.
- **Mức**: `P1`
- **Chỗ sửa nhỏ nhất**: Bóc mã `"FLASH_SALE_QUEUE_FULL"` trong `case codes.ResourceExhausted` tại `services/gateway/internal/httpx/response.go:224-225`, bổ sung ánh xạ `"FLASH_SALE_QUEUE_FULL"` vào `web/src/lib/server/error-map.ts`, và xử lý nhánh `FLASH_SALE_QUEUE_FULL` trước nhánh rate-limit 429 trong `handleQueueError` tại `web/src/app/api/checkout/flash-sales/[id]/queue/route.ts:22-37`.
- **Test đang phủ**: Chỉ có `services/promotion/internal/lua/flash_queue_test.go:112` test Lua trả `FlashQueueStateFull`. `web/src/app/api/checkout/b16-flash-queue.test.mjs:59-62,110-125` chỉ test `429 RATE_LIMITED`; **chưa có test** ở `gateway` hay `web` cho `FLASH_SALE_QUEUE_FULL`.

---

## Mục 5 — `BUYER_BLOCKED_BY_SHOP` thiếu ở route chat của người mua

- **Kết luận**: **ĐÚNG**
- **Bằng chứng**:
  - `services/chat/internal/service/chat.go:57,516` và `services/chat/internal/grpcserver/server.go:540`: trả `codes.PermissionDenied` với tiền tố `"BUYER_BLOCKED_BY_SHOP:"` khi người mua bị shop chặn (cả ở `SendMessage` lẫn `CreateOrGetConversation` có `initial_message`).
  - `services/gateway/internal/httpx/response.go:138-146`: đã bóc đúng `403 BUYER_BLOCKED_BY_SHOP`.
  - Phía seller đã có ánh xạ tại `web/src/app/api/seller/chat/conversations/[id]/messages/route.ts:90`:
    ```ts
    BUYER_BLOCKED_BY_SHOP: "Khách hàng này đang nằm trong danh sách bị chặn.",
    ```
  - Phía người mua **đều thiếu** ở cả 2 route chat và ở `web/src/lib/server/error-map.ts`:
    - `web/src/app/api/chat/conversations/[id]/messages/route.ts:84-93`: không có khóa `BUYER_BLOCKED_BY_SHOP` nên rơi xuống `forbidden: "Bạn không có quyền gửi tin nhắn vào cuộc trò chuyện này."`:
      ```ts
      not_found: "Không tìm thấy cuộc trò chuyện này.",
      forbidden: "Bạn không có quyền gửi tin nhắn vào cuộc trò chuyện này.",
      ```
    - `web/src/app/api/chat/conversations/route.ts:30-62`: không có `messages` cho `BUYER_BLOCKED_BY_SHOP` nên rơi xuống câu chung `SAFE_MESSAGES.forbidden` (`"Bạn không có quyền thực hiện thao tác này."`).
- **Kịch bản tái hiện**:
  1. Người bán chặn tài khoản người mua A trong danh sách chặn chat của shop.
  2. Người mua A gửi tin qua REST `POST /api/chat/conversations/{id}/messages` (hoặc tạo hội thoại kèm `initial_message` qua `POST /api/chat/conversations`) trên website cửa hàng.
  3. Gateway trả `403 BUYER_BLOCKED_BY_SHOP`, nhưng BFF trả về câu chung `"Bạn không có quyền gửi tin nhắn vào cuộc trò chuyện này."` / `"Bạn không có quyền thực hiện thao tác này."` thay vì báo đã bị cửa hàng chặn tin nhắn.
- **Mức**: `P2`
- **Chỗ sửa nhỏ nhất**: Thêm `BUYER_BLOCKED_BY_SHOP` vào `KNOWN_PREFIXED_ERROR_CODES` và `resolveSpecificVietnameseMessage` tại `web/src/lib/server/error-map.ts` (trả `"Cửa hàng đã chặn tin nhắn từ tài khoản của bạn."`), đồng thời khai báo khóa `BUYER_BLOCKED_BY_SHOP` trong `messages` của `web/src/app/api/chat/conversations/[id]/messages/route.ts:84-93` và `web/src/app/api/chat/conversations/route.ts:30-62`.
- **Test đang phủ**: Backend đã phủ (`services/chat/internal/service/tron_bo_0912_test.go:325-334`, `services/chat/internal/grpcserver/tron_bo_0912_grpc_test.go:146`, `services/chat/internal/ws/tron_bo_0912_ws_test.go:131-146`, `services/gateway/internal/httpx/tron_bo_0912_errors_test.go:32`). Phía web `web/src/app/api/chat/chat-routes.test.mjs` **chưa có test** cho `BUYER_BLOCKED_BY_SHOP`.

---

## Mục 6 — `REFUND_EXCEEDS_PAID` không bao giờ khớp qua gRPC

- **Kết luận**: **ĐÚNG**
- **Bằng chứng**:
  - `services/payment/src/error.rs:45-49,106,139`: `error_code()` chỉ dùng cho phản hồi HTTP Axum, còn qua gRPC `to_tonic_status()` lại truyền `self.to_string()` ra chuỗi chữ thường có dấu cách `"refund exceeds paid amount: remaining=... requested=..."` (không ghép tiền tố `"REFUND_EXCEEDS_PAID:"` như `InsufficientBalance`/`PayoutPendingExists`/`BankAccountNotReady` ở dòng `127-138`):
    ```rust
    #[error("refund exceeds paid amount: remaining={remaining_vnd} requested={requested_vnd}")]
    RefundExceedsPaid { remaining_vnd: i64, requested_vnd: i64 },
    // dòng 139:
    Self::RefundExceedsPaid { .. } => tonic::Status::failed_precondition(self.to_string()),
    ```
  - `services/gateway/internal/httpx/response.go:179-223`: `case codes.FailedPrecondition` không liệt kê `"REFUND_EXCEEDS_PAID"` trong `extractDomainCode` → luôn trả `409 FAILED_PRECONDITION` với `message: "refund exceeds paid amount: ..."`.
  - `web/src/lib/server/error-map.ts:89,525-527`: chỉ so khớp `code === "REFUND_EXCEEDS_PAID" || lower.includes("refund_exceeds_paid")` (dùng dấu gạch dưới), không bao giờ khớp chuỗi `"refund exceeds paid amount: ..."` → rơi xuống dòng `1102-1103` `"Không thể thực hiện thao tác ở trạng thái hiện tại."`:
    ```ts
    if (code === "REFUND_EXCEEDS_PAID" || lower.includes("refund_exceeds_paid")) {
      return "Số tiền hoàn vượt quá số tiền đơn hàng đã thanh toán.";
    }
    ```
- **Kịch bản tái hiện**:
  1. Quản trị viên mở bảng điều khiển hoàn tiền và tạo lệnh hoàn thủ công qua `POST /api/admin/refunds` với `amount_vnd` lớn hơn số tiền còn có thể hoàn của đơn hàng.
  2. `payment` trả gRPC `FailedPrecondition("refund exceeds paid amount: remaining=... requested=...")` → `gateway` trả `409 FAILED_PRECONDITION` → `web` không khớp điều kiện dòng `525` và hiển thị câu chung `"Không thể thực hiện thao tác ở trạng thái hiện tại."`.
- **Mức**: `P1`
- **Chỗ sửa nhỏ nhất**: Đổi `services/payment/src/error.rs:139` sang `tonic::Status::failed_precondition(format!("REFUND_EXCEEDS_PAID: {self}"))` và thêm `"REFUND_EXCEEDS_PAID"` vào danh sách `extractDomainCode` của `case codes.FailedPrecondition` tại `services/gateway/internal/httpx/response.go:179-220` (có thể thêm `lower.includes("refund exceeds paid")` ở `web/src/lib/server/error-map.ts:525`).
- **Test đang phủ**:
  - `services/payment/src/error.rs:248-255` chỉ kiểm tra `error_code()` (HTTP) và `tonic::Code::FailedPrecondition`, **không kiểm tra `status.message()`**.
  - `web/src/lib/server/security.test.mjs:2149-2155` mock chuỗi giả `"REFUND_EXCEEDS_PAID: too high"` (không khớp chuỗi gRPC thật của Rust) nên không phát hiện lỗi.

---

## Mục 7 — `CART_LIMIT_EXCEEDED`, `VOUCHER_NEW_USER_ONLY`, `INVALID_PRICE` bị che bằng câu chung trên web

- **Kết luận**: **MỘT PHẦN** (`CART_LIMIT_EXCEEDED` và `INVALID_PRICE` ở giỏ hàng bị che 100%; `VOUCHER_NEW_USER_ONLY` đã xử lý rõ ở luồng **lưu mã** `/api/vouchers/[id]/save` và thẻ chat voucher, nhưng **vẫn bị che bằng câu chung** ở luồng kiểm tra mã `/validate`, xem trước `/preview`, đặt hàng `/checkout`, gợi ý danh sách mã `cartEnrich.ts` và `error-map.ts`).
- **Bằng chứng**:
  1. **`CART_LIMIT_EXCEEDED` (bị che hoàn toàn)**:
     - `services/cart/internal/server/server.go:119,183` trả `codes.FailedPrecondition` `"CART_LIMIT_EXCEEDED: cart cannot contain more than %d distinct items"`; `services/gateway/internal/httpx/response.go:179-223` không trích mã này.
     - `web/src/app/api/cart/items/route.ts:41-46` và `web/src/app/api/cart/items/[skuId]/route.ts:35-40` bắt lỗi `conflict` gọi `mapCartError` (`web/src/features/commerce/checkoutErrors.ts:200-227`), nơi không có nhánh `CART_LIMIT_EXCEEDED` → trả `"Không thể cập nhật giỏ hàng lúc này. Vui lòng thử lại sau."`:
       ```ts
       return { code: code || "CART_ERROR", message: "Không thể cập nhật giỏ hàng lúc này. Vui lòng thử lại sau." };
       ```
  2. **`INVALID_PRICE` (bị che ở luồng giỏ hàng dù `error-map.ts` đã có)**:
     - `services/cart/internal/server/server.go:102,166` trả `codes.FailedPrecondition` `"INVALID_PRICE: sku %s has invalid price"`. `web/src/lib/server/error-map.ts:50,781-783` có dịch thành `"Giá sản phẩm không hợp lệ. Vui lòng tải lại trang và thử lại."`.
     - Tuy nhiên, cả `web/src/app/api/cart/items/route.ts:41-46` và `web/src/app/api/cart/items/[skuId]/route.ts:35-40` đều chặn `err.kind === "conflict"` trước `apiRoute`, bỏ qua `err.safeMessage`, gọi thẳng `mapCartError(err.code, err.detail)` vốn không có nhánh `INVALID_PRICE` → đè thành câu chung `"Không thể cập nhật giỏ hàng lúc này. Vui lòng thử lại sau."`. *(Lưu ý: `INVALID_PRICE` của dòng lỗi nhập CSV sản phẩm là luồng khác và đã dịch đúng ở `handlers_product.go:1562`, `a8-types.ts:1208`.)*
  3. **`VOUCHER_NEW_USER_ONLY` (đúng ở `/save`, bị che ở 4 đường còn lại)**:
     - Đã xử lý đúng tại `web/src/app/api/vouchers/[id]/save/route.ts:57-71` và `web/src/features/chat/chatTypes.ts:33,963-964`.
     - Bị che bằng câu chung tại:
       - `web/src/features/commerce/checkoutErrors.ts:43-95` (`translatePromotionWarning`, dùng bởi `/api/vouchers/validate:141` và `/api/vouchers/preview`): không có nhánh cho `VOUCHER_NEW_USER_ONLY` → rơi xuống dòng `94` `"Một mã giảm giá chưa đủ điều kiện áp dụng cho đơn hàng hiện tại."`.
       - `web/src/features/commerce/checkoutErrors.ts:98-197` (`mapVoucherError`, dùng bởi `/api/checkout` qua `mapCheckoutError:401-406`): không có nhánh `VOUCHER_NEW_USER_ONLY` → rơi xuống dòng `195` `"Mã giảm giá chưa đủ điều kiện áp dụng lúc này."`.
       - `web/src/lib/server/error-map.ts:1081-1083`: không có nhánh riêng, bị `if (lower.includes("voucher"))` bắt thành `"Mã giảm giá không hợp lệ hoặc đã hết lượt sử dụng."`.
       - `web/src/features/commerce/cartEnrich.ts:157-166,206-211`: không dịch `ineligible_reason === "VOUCHER_NEW_USER_ONLY"` (`shortVoucherHint` trả `"Chưa đủ"`).
- **Kịch bản tái hiện**:
  1. Thêm vượt quá `maxCartDistinctSKUs` SKU khác nhau vào giỏ qua `POST /api/cart/items` → nhận `409` với câu chung `"Không thể cập nhật giỏ hàng lúc này. Vui lòng thử lại sau."`.
  2. Thêm/sửa số lượng SKU có giá `<= 0` qua `POST /api/cart/items` hoặc `PATCH /api/cart/items/{skuId}` → nhận câu chung tương tự thay vì báo giá không hợp lệ.
  3. Khách đã từng mua hàng tại shop nhập mã chỉ dành cho khách mới ở `POST /api/vouchers/validate` hoặc đặt hàng `POST /api/checkout` → nhận câu chung `"Một mã giảm giá chưa đủ điều kiện..."` / `"Mã giảm giá chưa đủ điều kiện áp dụng lúc này."` thay vì báo mã chỉ dành cho khách mua lần đầu.
- **Mức**: `P2`
- **Chỗ sửa nhỏ nhất**: Bổ sung xử lý `CART_LIMIT_EXCEEDED` và `INVALID_PRICE` trong `mapCartError`, bổ sung `VOUCHER_NEW_USER_ONLY` trong `translatePromotionWarning` và `mapVoucherError` tại `web/src/features/commerce/checkoutErrors.ts:43-227` (cùng cập nhật `web/src/lib/server/error-map.ts`, `web/src/features/commerce/cartEnrich.ts:157-211`, và trích `CART_LIMIT_EXCEEDED`/`INVALID_PRICE` ở `services/gateway/internal/httpx/response.go:179-220`).
- **Test đang phủ**:
  - `CART_LIMIT_EXCEEDED`: chỉ có test backend `services/cart/internal/server/security_fixes_test.go:49`; chưa có test `gateway`/`web`.
  - `INVALID_PRICE`: `web/src/lib/server/security.test.mjs:2374-2375` chỉ test `error-map.ts` (bỏ qua `mapCartError`); `web/src/app/api/cart/items/route.test.mjs` chưa test `CART_LIMIT_EXCEEDED`/`INVALID_PRICE`.
  - `VOUCHER_NEW_USER_ONLY`: đã có `web/src/app/api/vouchers/b22-new-user.test.mjs`, `web/src/features/chat/chatVoucherB22.test.mjs`, `services/promotion/internal/service/tron_bo_0912_test.go:289-338`, `services/gateway/internal/httpx/tron_bo_0912_errors_test.go:54`; **chưa có test** cho `mapVoucherError`, `translatePromotionWarning`, `/api/vouchers/validate`, `/api/checkout`, `cartEnrich.ts`, `error-map.ts`.

---

## Mục 8 — Trả hàng COD: khi người bán xác nhận đã nhận hàng trả về, tồn kho có được cộng lại ngay không?

- **Kết luận**: **ĐÚNG** (tồn kho **KHÔNG** được cộng lại ngay lúc người bán xác nhận đã nhận hàng trả về đối với đơn COD còn số tiền phải hoàn `remaining > 0`; tồn kho bị trì hoãn cho tới khi quản trị viên tất toán hoàn tiền và sự kiện `payment.refund_settled` về tới `order-service`).
- **Bằng chứng & Điểm cộng tồn kho**:
  - `services/order/internal/service/returns.go:727-760` (`ConfirmReturnReceived`): đặt `shouldRestock := true`, chuyển trạng thái `RECEIVED -> REFUNDING` rồi gọi `executeRefundingSideEffects`.
  - `services/payment/src/service.rs:3641-3650` (`create_refund_inner`): mọi lệnh hoàn tiền tạo qua `CreateRefund` cho đơn COD (và VietQR) đều chèn vào bảng `refunds` với `status = 'pending'` (trả về `REFUND_STATUS_PENDING`):
    ```rust
    INSERT INTO refunds (id, payment_id, order_id, amount_vnd, reason, status, idempotency_key, ...)
    VALUES ($1, $2, $3, $4, $5, 'pending', $6, ...)
    ```
  - `services/order/internal/service/returns.go:1263-1296` (`executeRefundingSideEffects`, Bước 1): khi `CreateRefund` trả `REFUND_STATUS_PENDING`, hàm lưu `refund_id`, giữ `refund_done = false` và **`return reloaded, nil` ngay lập tức**, không đi tiếp tới Bước 3:
    ```go
    case paymentv1.RefundStatus_REFUND_STATUS_PENDING, paymentv1.RefundStatus_REFUND_STATUS_MANUAL_REVIEW:
        // ... UpdateReturnRefundApprovalState(..., false, &actualRefunded)
        return reloaded, nil
    ```
  - **Điểm cộng tồn kho thực tế**: nằm ở Bước 3 của `executeRefundingSideEffects` tại `services/order/internal/service/returns.go:1376-1383`, gọi `s.restockOrderItemsWithConfirmErr` (`services/order/internal/service/lifecycle.go:683-754`) → gọi `Product.ConfirmStock(checkout_group_id)` rồi **`Product.RestockOrderItems(order_id, items)`** (`services/product/internal/server/server.go:2381`; không dùng RPC tên `RestockReturn`, còn `ReleaseStock` chỉ gọi dự phòng khi `ConfirmStock` trả `FailedPrecondition`):
    ```go
    if curRR.ShouldRestock && !curRR.RestockDone {
        if sErr := s.restockOrderItemsWithConfirmErr(compCtx, ord.CheckoutGroupID, ord.ID, restockItems); sErr != nil { ... }
    }
    ```
  - Bước 3 chỉ chạy khi quản trị viên hoàn tất chuyển khoản (`SettleRefund`) → `payment` phát `payment.refund_settled` → `onPaymentRefundSettledForReturn` (`services/order/internal/service/returns.go:1556-1657`) đặt `refund_done = true` và gọi lại `executeRefundingSideEffects` (dòng `1655`). *(Ngoại lệ duy nhất cộng tồn ngay lúc `ConfirmReturnReceived`: khi `remaining == 0`, ví dụ đơn 0₫ hoặc phí hoàn trả buyer chịu >= giá trị đơn, đi vào nhánh `else` dòng `1334-1344`.)*
- **Kịch bản tái hiện**:
  1. Đơn hàng COD đã giao thành công (`DELIVERED`), người mua yêu cầu trả hàng (`RequestReturn`), người bán chấp nhận trả hàng (`ACCEPT_RETURN`), vận đơn trả hàng giao về shop (`RECEIVED`).
  2. Người bán gọi `POST /api/v1/seller/returns/{id}/confirm-received` (`ConfirmReturnReceived`).
  3. `order` gọi `Payment.CreateRefund` nhận `REFUND_STATUS_PENDING` và trả về sớm; kiểm tra tồn kho SKU ở `product-service` thấy **chưa tăng** (`RestockOrderItems` chưa được gọi). Chỉ sau khi admin gọi `SettleRefund` phát `payment.refund_settled` thì tồn kho mới được cộng lại.
- **Mức**: `P1`
- **Chỗ sửa nhỏ nhất**: Trong `services/order/internal/service/returns.go:1263-1296`, thực hiện `restockOrderItemsWithConfirmErr` + đánh dấu `restock_done = true` (khi `curRR.ShouldRestock && !curRR.RestockDone`) trước khi trả về sớm ở nhánh `REFUND_STATUS_PENDING` (vì hàng vật lý đã được người bán xác nhận nhập kho nguyên vẹn, không phụ thuộc lịch chuyển khoản hoàn tiền).
- **Test đang phủ**:
  - `services/order/internal/service/r2_money_test.go:120-166` test `ConfirmReturnReceived(COD)` nhưng dùng mock `CreateRefund` trả mặc định `REFUND_STATUS_DONE` (không phản ánh `REFUND_STATUS_PENDING` của payment thật) và không kiểm tra `restockCalls`.
  - `services/order/internal/service/qa_order4_test.go:56-177` test `REFUND_STATUS_PENDING` nhưng dùng `ACCEPT_REFUND` (`ShouldRestock = false`).
  - **Chưa có test nào** phủ `ConfirmReturnReceived` (`ShouldRestock = true`) với `REFUND_STATUS_PENDING`. Phía product có `services/product/internal/server/server_test.go:994` test `RestockOrderItems`.

---

## Mục 9 — D9: Lệch số đơn hoàn tất giữa báo cáo người bán ("56 đơn hoàn tất trong 7 ngày") và `/seller/finance` ("10 đơn hoàn tất")

- **Kết luận**: **ĐÚNG — CÓ LỆCH DỮ LIỆU THẬT DO CẮT CỤT PHÂN TRANG (`page_size = 100`) Ở `/seller/finance`, KÈM KHÁC ĐỊNH NGHĨA PHẠM VI** *(lưu ý: con số `"X đơn hoàn tất"` ở `/seller/finance` **không** lấy từ `payment` escrow/settlement như phỏng đoán, mà tính ngay từ 100 đơn tạo gần nhất của `order-service`!).*
- **Bằng chứng**:
  - **Báo cáo người bán (`/seller`)**:
    - `web/src/features/seller/SellerOverviewClient.tsx:665,780`: dùng `report.completed_orders` theo khoảng ngày chọn (có nút `"7 ngày"`).
    - `services/order/internal/service/reports.go:123-124,174,257-277` và `services/order/queries/orders.sql:1042-1055` (`ReportSellerCompletedDaily`): đếm **toàn bộ** đơn của shop theo trạng thái `status = 'COMPLETED'` và thời điểm **`completed_at`** nằm trong `[start_ts, end_ts)` (múi giờ `Asia/Ho_Chi_Minh`), không giới hạn số dòng:
      ```sql
      FROM orders
      WHERE shop_id = $1 AND status = 'COMPLETED' AND completed_at IS NOT NULL
        AND completed_at >= sqlc.arg(start_ts)::timestamptz AND completed_at < sqlc.arg(end_ts)::timestamptz
      ```
  - **Trang Tài chính (`/seller/finance`)**:
    - Số tiền chính `"Tổng thu tích lũy"` (`total_earned_vnd`) lấy từ sổ cái kép `payment-service` (`services/payment/src/ledger.rs:1333-1374` `get_seller_balance`: tổng credit `seller_pending:<shop>` trừ `refund_clawbacks`, phạm vi **toàn thời gian**).
    - Nhưng dòng phụ ngay bên dưới (`web/src/features/seller/SellerFinanceClient.tsx:384-403,604-608`):
      ```tsx
      Chiết khấu &amp; phí ({formatInt(settledSummary.orderCount)} đơn hoàn tất): {formatVnd(settledSummary.deductionsVnd)}
      ```
      được tính bằng `summarizeSellerSettledDeductions(nonCancelledOrders)` (`web/src/features/seller/SellerFinancePayoutHelpers.ts:208-219`: lọc `status === "COMPLETED"`) trên mảng `initialOrders` truyền từ `web/src/app/(seller)/seller/finance/page.tsx:26`:
      ```ts
      loadSellerOrders(100), // -> GET /api/v1/seller/orders?page=1&page_size=100
      ```
      mà truy vấn `order-service` (`services/order/queries/orders.sql:300-301`) sắp xếp **`ORDER BY created_at DESC, id DESC LIMIT 100`** trên **mọi trạng thái**.
  - **Giải thích nguyên nhân lệch**:
    - Hai bên đều đếm `orders.status = 'COMPLETED'`, nhưng:
      1. **Lệch dữ liệu thật (bug cắt cụt)**: `/seller/finance` chỉ lấy tối đa **100 đơn tạo mới nhất mọi trạng thái**; nếu shop có >100 đơn (hoặc 90 đơn tạo gần nhất đang `PENDING`/`CONFIRMED`/`SHIPPING`/`CANCELLED` và chỉ 10 đơn đã `COMPLETED`, còn 46+ đơn khác hoàn tất trong 7 ngày qua có `created_at` cũ hơn nên bị đẩy ra ngoài trang 1), thì `/seller/finance` chỉ hiển thị **10 đơn hoàn tất** (và cộng thiếu cả tổng chiết khấu & phí) ngay bên dưới con số `Tổng thu tích lũy` toàn thời gian của `payment`.
      2. **Khác phạm vi/thời điểm**: Báo cáo `/seller` lọc theo `completed_at` trong kỳ chọn (7/30 ngày); `total_earned_vnd` ở `/seller/finance` tính tích lũy toàn thời gian từ thời điểm ghi sổ `escrow_settle` (`order.completed`) ở `payment`; còn `settledSummary.orderCount` ở `/seller/finance` chỉ là số đơn `COMPLETED` tình cờ lọt vào 100 đơn `created_at DESC` gần nhất.
- **Kịch bản tái hiện**:
  1. Cửa hàng có 56 đơn `COMPLETED` với `completed_at` trong 7 ngày gần nhất, cộng thêm 90 đơn mới tạo gần đây hơn ở trạng thái `PENDING`/`SHIPPING`/`CANCELLED` (chỉ 10 đơn `COMPLETED` nằm trong 100 đơn tạo mới nhất).
  2. Mở `/seller` chọn lọc 7 ngày → thẻ Doanh thu thuần hiển thị `"56 đơn hoàn tất"`.
  3. Mở `/seller/finance` → thẻ Tổng thu tích lũy hiển thị `"Chiết khấu & phí (10 đơn hoàn tất): ..."` (bị cắt cụt bởi `loadSellerOrders(100)`).
- **Mức**: `P1`
- **Chỗ sửa nhỏ nhất**: Thay vì tính `settledSummary` từ mẫu cắt cụt `loadSellerOrders(100)` tại `web/src/app/(seller)/seller/finance/page.tsx:26` và `web/src/features/seller/SellerFinanceClient.tsx:400-403,604-608`, lấy tổng số đơn hoàn tất & tổng chiết khấu/phí từ API tổng hợp phía server (hoặc dùng `include_status_counts=true` / ẩn dòng đếm mẫu khi `ordersRes.data.total > initialOrders.length`).
- **Test đang phủ**: `services/order/internal/service/w2b_order_test.go:793`, `w2b_round4_test.go:824,920`, `services/order/internal/store/postgres_r4_test.go:687` phủ `GetSellerReport`. `web/src/features/seller/SellerFinancePayoutHelpers.test.mjs:236-255` chỉ unit-test `summarizeSellerSettledDeductions` với 8 đơn mẫu, **không phủ** trường hợp shop có >100 đơn bị cắt cụt ở `finance/page.tsx`.

---

## Mục 10 — Hoàn tiền thủ công (admin settle refund): ô ghi chú "(tùy chọn)" nhưng API trả 409 `ALREADY_EXISTS` khi thiếu STK

- **Kết luận**: **ĐÚNG**
- **Bằng chứng**:
  - **Chỗ phát lỗi (payment)**: `services/payment/src/service.rs:5336-5345` (`settle_refund_inner`) trả `PaymentError::Conflict` khi đơn hoàn chưa có `bank_account_number` và `note` rỗng:
    ```rust
    if !has_bank_account && note.is_empty() {
        return Err(PaymentError::Conflict(
            "buyer receiving bank account or manual transfer note is required before settling refund".to_string(),
        ));
    }
    ```
  - **Ánh xạ sang gRPC & HTTP**:
    - `services/payment/src/error.rs:120`: `Self::Conflict(m) => tonic::Status::already_exists(m.clone()),`
    - `services/gateway/internal/httpx/response.go:159-166`: `case codes.AlreadyExists:` trả HTTP `409`, `code: "ALREADY_EXISTS"`.
    - `web/src/lib/server/error-map.ts:508-510`: giữ nguyên `409 ALREADY_EXISTS` và dịch message sang `"Vui lòng cung cấp tài khoản ngân hàng nhận hoàn tiền hoặc ghi chú chuyển khoản thủ công trước khi tất toán."`.
  - **Form ở web admin**:
    - `web/src/features/admin/AdminReconciliationClient.tsx:4060-4064`: luôn hiển thị nhãn `"Ghi chú kế toán (tùy chọn)"` bất kể `drawerTarget.refund` có tài khoản ngân hàng nhận hoàn hay chưa:
      ```tsx
      <FieldLabel htmlFor="rf-settle-note">
        Ghi chú kế toán (tùy chọn)
      </FieldLabel>
      ```
    - `web/src/features/admin/AdminReconciliationHelpers.ts:410-424` (`validateSettleRefundInput`): cho phép `note` rỗng mà không kiểm tra tình trạng thiếu STK của lệnh hoàn tiền.
  - **Mã đúng nên dùng**: **`FailedPrecondition`** (`PaymentError::FailedPrecondition`, kèm mã nghiệp vụ riêng nếu cần) vì yêu cầu bị chặn do *điều kiện trạng thái hiện tại của tài nguyên* (người mua chưa cung cấp STK trên lệnh hoàn tiền) — hoặc `InvalidArgument` nếu xem `note` là trường bắt buộc trong ngữ cảnh đó; dùng `AlreadyExists` là sai ngữ nghĩa gRPC (không có đối tượng trùng lặp).
- **Kịch bản tái hiện**:
  1. Có lệnh hoàn tiền `pending` mà người mua chưa khai báo tài khoản ngân hàng nhận hoàn tiền (`bank_account_number` rỗng).
  2. Kế toán mở drawer tất toán tại trang đối soát/hoàn tiền admin, nhập mã giao dịch chuyển khoản và để trống ô `"Ghi chú kế toán (tùy chọn)"`, bấm `"Xác nhận đã chuyển khoản"`.
  3. Gọi `POST /api/admin/refunds/{id}/settle` → backend trả gRPC `AlreadyExists` → gateway/BFF trả `409` `{ error: { code: "ALREADY_EXISTS", message: "Vui lòng cung cấp tài khoản ngân hàng nhận hoàn tiền hoặc ghi chú chuyển khoản thủ công trước khi tất toán." } }`.
- **Mức**: `P2`
- **Chỗ sửa nhỏ nhất**: Đổi `PaymentError::Conflict` thành `PaymentError::FailedPrecondition` tại `services/payment/src/service.rs:5341`, đồng thời đổi nhãn ô ghi chú sang bắt buộc (và kiểm tra sớm trước khi gửi) khi lệnh hoàn tiền chưa có tài khoản ngân hàng tại `web/src/features/admin/AdminReconciliationClient.tsx:1046-1056,4060-4064`.
- **Test đang phủ**:
  - `services/payment/tests/`: **chưa có test nào** cho nhánh `!has_bank_account && note.is_empty()` trong `settle_refund` (`pg_integration.rs:2315`, `r2_money_pg_integration.rs:194`, `p4_money_pg_integration.rs:2155` đều truyền `note` khác rỗng).
  - `web/src/lib/server/security.test.mjs:2192-2198` có test dịch chuỗi nhưng mock sai mã `400 INVALID_ARGUMENT` thay vì `409 ALREADY_EXISTS`.
  - `web/src/app/api/admin/refunds/route.test.mjs` chỉ test `GET /api/admin/refunds`, chưa test `POST /settle`.

---

## Mục 11 — Đếm "chờ duyệt" Flash Sale ở trang admin tính cả suất của khung giờ đã kết thúc

- **Kết luận**: **ĐÚNG**
- **Bằng chứng**:
  - **Truy vấn đếm & liệt kê (promotion)**:
    - `services/promotion/internal/store/store.go:1344-1368` (`PostgresStore.ListFlashSaleItems`): đếm `COUNT(1)` trực tiếp trên `flash_sale_items` không `JOIN flash_sales`, và câu `SELECT` phía dưới cũng không loại khung giờ `ENDED` / `ends_at <= NOW()`:
      ```sql
      SELECT COUNT(1)
      FROM flash_sale_items fsi
      WHERE ($1 = '' OR fsi.status = $1) AND ($2 = '' OR fsi.flash_sale_id = $2) AND ($3 = '' OR fsi.shop_id = $3)
      ```
    - `services/promotion/internal/store/memory_store.go:828-850` (`MemoryStore.ListFlashSaleItems`): tương tự, chỉ so `it.Status == statusFilter`.
    - Trong khi đó `services/promotion/internal/service/promotion.go:1022-1024,1052-1054` (`ApproveFlashSaleItem`) cấm duyệt suất thuộc khung giờ đã kết thúc (`FLASH_SALE_ENDED`).
  - **Trang web admin (`/admin/flash-sale`)**:
    - `web/src/app/(admin)/admin/flash-sale/AdminFlashSaleClient.tsx:677-687`: cộng dồn `counts.PENDING` cho mọi phần tử có `item.status === "PENDING"`, không kiểm tra trạng thái khung giờ (dù chính trang này ở dòng `1239-1242` gọi `getFlashSaleItemReviewState` — `web/src/features/admin/AdminFlashSaleHelpers.ts:505-513` — đã khóa thao tác và hiển thị `"Khung giờ đã kết thúc"`):
      ```ts
      for (const { item } of entries) {
        const s = item.status.toUpperCase();
        if (s === "PENDING" || s === "APPROVED" || s === "REJECTED") byStatus[s] += 1;
      }
      ```
    - Con số `counts.PENDING` này được hiển thị trực tiếp ở thẻ KPI `"Suất chờ duyệt"` (`hint: "Cần thẩm định"`, dòng `1310-1313`) và badge tab `"Chờ duyệt"` (dòng `1398`).
- **Kịch bản tái hiện**:
  1. Cửa hàng đăng ký 1 suất SKU vào khung giờ Flash Sale, suất ở trạng thái `PENDING`.
  2. Khung giờ Flash Sale kết thúc (hết giờ `ends_at` hoặc admin kết thúc sớm → `ENDED`) mà suất đó chưa được duyệt/từ chối.
  3. Admin mở `/admin/flash-sale`: thẻ `"Suất chờ duyệt"` (và tab `"Chờ duyệt"`) vẫn cộng suất này là đang chờ thẩm định, nhưng khi nhìn vào cột hành động của suất đó chỉ thấy nhãn `"Khung giờ đã kết thúc"` và không thể duyệt được.
- **Mức**: `P2`
- **Chỗ sửa nhỏ nhất**: Trong `web/src/app/(admin)/admin/flash-sale/AdminFlashSaleClient.tsx:677-687` (và bộ lọc tab `PENDING` ở dòng `697`), chỉ tính vào `counts.PENDING` những suất có `getFlashSaleItemReviewState(item, flashSale, now).canReview === true` (đồng thời cân nhắc bổ sung tùy chọn/lọc loại khung giờ `ENDED` cho `status=PENDING` trong `ListFlashSaleItems` tại `services/promotion/internal/store/store.go:1344-1368` và `memory_store.go:828-850`).
- **Test đang phủ**: `services/promotion/internal/service/flash_sale_stock_test.go:292-308` phủ việc `ApproveFlashSaleItem` từ chối duyệt suất trên khung giờ `ENDED`. `web/src/features/admin/AdminFlashSaleHelpers.test.mjs` phủ `loadAdminFlashSaleItems` và `getFlashSaleItemReviewState`, **chưa có test** kiểm tra `counts.PENDING` hay truy vấn `ListFlashSaleItems` loại trừ suất thuộc khung giờ đã kết thúc.

---

## Bảng tóm tắt

| Mục | Kết luận | Mức | File cần sửa (nhỏ nhất) | Phiên sở hữu file |
| --- | --- | --- | --- | --- |
| 1. L8: Đối soát VietQR hoàn tiền báo "Đã hoàn tiền" sớm + trùng email `payment.refund_settled` | ĐÚNG | P1 | `services/notification/internal/service/notification.go` | Phiên 5 (mẫu thông báo chữ) + Phiên 6 (logic lọc `p.RefundID` ở `notification`) |
| 2. L9: Trả hàng `ESCALATED` không báo quản trị viên | ĐÚNG | P1 | `services/notification/internal/userclient/client.go`, `services/notification/internal/service/notification.go` (+ `services/user` nếu thiếu RPC danh sách staff) | Phiên 6 (backend `notification`/`user`; phối hợp Phiên 5 cho câu chữ mẫu) |
| 3. Web Push bị bỏ khi SMTP thử lại | ĐÚNG | P1 | `services/notification/internal/service/notification.go` | Phiên 6 |
| 4. `FLASH_SALE_QUEUE_FULL` hiện thành "thao tác quá nhanh" | ĐÚNG | P1 | `services/gateway/internal/httpx/response.go`, `web/src/lib/server/error-map.ts`, `web/src/app/api/checkout/flash-sales/[id]/queue/route.ts` | Phiên 6 |
| 5. `BUYER_BLOCKED_BY_SHOP` thiếu ở route chat người mua | ĐÚNG | P2 | `web/src/lib/server/error-map.ts`, `web/src/app/api/chat/conversations/[id]/messages/route.ts`, `web/src/app/api/chat/conversations/route.ts` | Phiên 6 |
| 6. `REFUND_EXCEEDS_PAID` không bao giờ khớp qua gRPC | ĐÚNG | P1 | `services/payment/src/error.rs`, `services/gateway/internal/httpx/response.go`, `web/src/lib/server/error-map.ts` | Phiên 6 |
| 7. `CART_LIMIT_EXCEEDED`, `VOUCHER_NEW_USER_ONLY`, `INVALID_PRICE` bị che câu chung | MỘT PHẦN | P2 | `web/src/features/commerce/checkoutErrors.ts`, `web/src/features/commerce/cartEnrich.ts`, `web/src/lib/server/error-map.ts`, `services/gateway/internal/httpx/response.go` | Phiên 6 |
| 8. Trả hàng COD chưa cộng tồn kho ngay khi shop xác nhận đã nhận hàng trả về | ĐÚNG | P1 | `services/order/internal/service/returns.go` | Phiên 6 |
| 9. D9: Lệch "56 đơn hoàn tất (7 ngày)" vs `/seller/finance` "10 đơn hoàn tất" | ĐÚNG | P1 | `web/src/app/(seller)/seller/finance/page.tsx`, `web/src/features/seller/SellerFinanceClient.tsx` (kèm backend `order`/`payment` nếu bổ sung số tổng hợp server) | Phiên 3 (phối hợp Phiên 6 nếu thêm trường API backend) |
| 10. Settle refund thủ công: ghi chú "(tùy chọn)" vs API trả 409 `ALREADY_EXISTS` | ĐÚNG | P2 | `services/payment/src/service.rs`, `web/src/features/admin/AdminReconciliationClient.tsx` | Phiên 6 |
| 11. Đếm "chờ duyệt" Flash Sale admin tính cả suất của khung giờ đã kết thúc | ĐÚNG | P2 | `web/src/app/(admin)/admin/flash-sale/AdminFlashSaleClient.tsx`, `services/promotion/internal/store/store.go`, `services/promotion/internal/store/memory_store.go` | Phiên 6 |
