# Đối chiếu kiến trúc NexusMart (chỉ đọc code)

- **Phạm vi**: Đối chiếu 13 service (`services/`), `pkg/common`, `proto/nexusmart/*/v1`, `web/`, `docker-compose.yml`, `deploy/` với `CLAUDE.md`, `AGENTS.md`, `services/payment/CLAUDE.md`, `web/CLAUDE.md`, `docs/contracts.md`.
- **Ghi chú công cụ**: Công cụ MCP `codebase-memory` và nhị phân `rg` không khả dụng trong phiên làm việc này; toàn bộ đối chiếu thực hiện trực tiếp bằng `git grep`, script Python AST/regex và đọc file nguồn (không dùng cache cũ). Không sửa file nào khác, không chạy Docker/E2E, không commit.

## Bảng tóm tắt kết quả

| Mục | Nội dung kiểm tra | Kết luận | Mức độ lệch cao nhất | Tóm tắt ngắn |
| --- | --- | --- | --- | --- |
| 1 | Token service & allowlist | **LỆCH** | Thấp | 37/37 lời gọi thực tế khớp allowlist; 1 mục thừa `OrderService.MarkPaymentResult` (`payment-service` không gọi). |
| 2 | Outbox (`outbox_events`) | **LỆCH** | Trung bình | 8 service có relay outbox; còn 5 subject OTP/reset của `user` (cố ý) và `promotion.voucher_expiring` (giữ TX PG khi publish NATS) publish thẳng. |
| 3 | Consumer idempotent & DLQ | **LỆCH** | Trung bình | 12/12 consumer đều dedupe + đẩy `NEXUSMART_DLQ`; `assistant` không gộp dedupe trong TX và không có bảng `dead_letter_events`; `order.HandlePaymentRefundRejected` ghi `processed_events` tách khỏi TX dù không gọi gRPC. |
| 4 | Resilience gọi ra ngoài | **LỆCH** | Trung bình | `payment`, `shipping`, `assistant`, `aiops`, `notification` (SMS/Push), `user` (OAuth) đủ 3 lớp; thiếu CB ở `user` (Cloudflare), `gateway` (S3), `notification` (SMTP), `search` (Meili ghi); thiếu retry client ở `notification` (SMTP), `search` (Meili, OpenAI embedder). |
| 5 | Kiểu tiền `int64` VND | **ĐẠT** | — | 100% trường/cột tiền thương mại là `int64`/`BIGINT` VND; chỉ có `f64` `cost_usd` nội bộ ngân sách LLM ở `aiops` và phép chia/làm tròn hiển thị/ước tính ở `web/`. |
| 6 | Tách biệt DB theo service | **ĐẠT** | — | 11 DB PostgreSQL tách biệt, không service nào đọc DB của service khác (ghi chú nhỏ: `AGENTS.md` còn ghi 10 DB do chưa cập nhật `aiops_db`). |
| 7 | `docs/contracts.md` khớp code | **LỆCH** | Thấp | 312/312 route REST khớp chức năng (chỉ lệch nhỏ cú pháp/param và route `405` guard); thiếu 1 subject NATS (`product.review_created`) và 4 RPC `PaymentService` trong §4.10 (3 RPC hoàn toàn vắng mặt trong docs); 1 lỗi gõ tên RPC (`MapLegacyAddressResponse`). |
| 8 | Máy trạng thái đơn hàng | **LỆCH** | Thấp | `statemachine` có cạnh `CONFIRMED → SHIPPING` chưa ghi rõ ở dòng `CONFIRMED →` trong `contracts.md:880`; 6 đường cập nhật `orders.status` và 1 đường `return_requests.status` kiểm `if curStatus == ...` thủ công thay vì gọi `statemachine.ValidateTransition`. |

---

## 1. Token service và allowlist

- **Kết luận**: **LỆCH** (mức độ: **thấp**).
- **Tổng quan**: Kiểm tra toàn bộ 13 service xác nhận `gateway`, `cart`, `assistant`, `user`, `aiops` không phát hành service token (chỉ chuyển tiếp JWT người dùng hoặc gọi public RPC). Có **37 cặp `(caller, callee RPC)`** thực sự gọi gRPC bằng service token qua `pkg/common/auth` (`internalRPCs` tại `pkg/common/auth/auth.go:44-215`) hoặc `services/payment/src/auth.rs:87-96` (`SERVICE_METHOD_ALLOWLIST`). Cả 37 cặp đều có trong allowlist với đúng tên service gọi.

### Bảng mọi lời gọi gRPC bằng service token

| Caller | Callee RPC | Có trong allowlist? | Bằng chứng (`file:dòng`) |
| --- | --- | --- | --- |
| `order-service` | `UserService.GetAddress` | Có (`auth.go:45`) | `services/order/internal/service/lifecycle.go:1088` |
| `order-service` | `UserService.RecordCODRejection` | Có (`auth.go:47`) | `services/order/internal/service/handlers.go:682` |
| `order-service` | `UserService.RecordShopViolation` | Có (`auth.go:48`) | `services/order/internal/service/handlers.go:1370` |
| `order-service` | `UserService.GetShopInternal` | Có (`auth.go:50`) | `services/order/internal/service/lifecycle.go:1060`, `payment_switch.go:101` |
| `order-service` | `ProductService.ReleaseStock` | Có (`auth.go:110`) | `services/order/internal/service/checkout.go:2608`, `handlers.go:162,929` |
| `order-service` | `ProductService.ConfirmStock` | Có (`auth.go:111`) | `services/order/internal/service/checkout.go:2669`, `lifecycle.go:689` |
| `order-service` | `ProductService.RestockOrderItems` | Có (`auth.go:112`) | `services/order/internal/service/lifecycle.go:748` |
| `order-service` | `PromotionService.ReleasePromotion` | Có (`auth.go:152`) | `services/order/internal/service/checkout.go:2627`, `handlers.go:175,915` |
| `order-service` | `PromotionService.ReleasePromotionShop` | Có (`auth.go:153`) | `services/order/internal/service/checkout.go:2648` |
| `order-service` | `PromotionService.ReservePromotion` | Có (`auth.go:154`) | `services/order/internal/service/checkout.go:452` |
| `order-service` | `PromotionService.ConsumeFlashSaleAdmission` | Có (`auth.go:155`) | `services/order/internal/service/checkout.go:2022-2023` |
| `order-service` | `ShippingService.GetShipment` | Có (`auth.go:210`) | `services/order/internal/service/handlers.go:1410`, `returns.go:1667` |
| `order-service` | `ShippingService.CancelShipment` | Có (`auth.go:211`) | `services/order/internal/service/lifecycle.go:368`, `returns.go:1749` |
| `order-service` | `ShippingService.CreateReturnShipment` | Có (`auth.go:212`) | `services/order/internal/service/returns.go:1074` |
| `order-service` | `ShippingService.GetShopShippingSettings` | Có (`auth.go:213`) | `services/order/internal/service/checkout.go:1651` |
| `order-service` | `ShippingService.CreateShipment` | Có (`auth.go:214`) | `services/order/internal/service/address_update.go:1043` |
| `order-service` | `ShippingService.UpdateShipment` | Có (`auth.go:215`) | `services/order/internal/service/address_update.go:605` |
| `order-service` | `PaymentService.CreatePayment` | Có (`payment/src/auth.rs:88`) | `services/order/internal/service/handlers.go:1084` |
| `order-service` | `PaymentService.GetPayment` | Có (`payment/src/auth.rs:89`) | `services/order/internal/service/checkout.go:611`, `handlers.go:749,797,1166`, `lifecycle.go:1537`, `address_update.go:1709` |
| `order-service` | `PaymentService.CancelPayment` | Có (`payment/src/auth.rs:90`) | `services/order/internal/service/checkout.go:1170`, `handlers.go:773`, `lifecycle.go:596,1696`, `address_update.go:1551,1738` |
| `order-service` | `PaymentService.CreateRefund` | Có (`payment/src/auth.rs:91`) | `services/order/internal/service/handlers.go:271,700`, `lifecycle.go:657`, `returns.go:1210`, `address_update.go:1861` |
| `order-service` | `PaymentService.GetFeeConfig` | Có (`payment/src/auth.rs:92`) | `services/order/internal/service/checkout.go:1760` |
| `order-service` | `PaymentService.GetPaymentMethodConfigs` | Có (`payment/src/auth.rs:93`) | `services/order/internal/clients/payment_config.go:51` |
| `order-service` | `PaymentService.AdjustCODShippingFee` | Có (`payment/src/auth.rs:94`) | `services/order/internal/service/address_update.go:736,838` |
| `order-service` | `PaymentService.RecordReturnShippingFee` | Có (`payment/src/auth.rs:95`) | `services/order/internal/service/returns.go:2227` |
| `shipping-service` | `UserService.GetShopInternal` | Có (`auth.go:50`) | `services/shipping/internal/userclient/client.go:75,83` |
| `shipping-service` | `UserService.GetAddress` | Có (`auth.go:45`) | `services/shipping/internal/userclient/client.go:75,100` |
| `notification-service` | `UserService.GetProfile` | Có (`auth.go:46`) | `services/notification/internal/userclient/client.go:72,79` |
| `notification-service` | `UserService.GetShopInternal` | Có (`auth.go:50`) | `services/notification/internal/userclient/client.go:99,106` |
| `payment-service` | `UserService.GetShopBankAccountForPayout` | Có (`auth.go:49`) | `services/payment/src/user_bank.rs:98,111` |
| `product-service` | `UserService.RecordShopViolation` | Có (`auth.go:48`) | `services/product/internal/server/moderation.go:50,67` |
| `promotion-service` | `ProductService.GetCategoryDescendants` | Có (`auth.go:113`) | `services/promotion/internal/productclient/client.go:147,155` |
| `promotion-service` | `OrderService.HasBuyerOrders` | Có (`auth.go:179`) | `services/promotion/internal/orderclient/client.go:116,150` |
| `promotion-service` | `UserService.RecordShopViolation` | Có (`auth.go:48`) | `services/promotion/internal/userclient/client.go:116,153` |
| `search-service` | `UserService.GetShopInternal` | Có (`auth.go:50`) | `services/search/internal/indexer/indexer.go:718,723,968,977` |
| `search-service` | `ProductService.ListProductsForIndex` | Có (`auth.go:114`) | `services/search/internal/indexer/indexer.go:1142,1149` |
| `chat-service` | `ProductService.ListBannedKeywords` | Có (`auth.go:128`) | `services/chat/internal/productclient/client.go:249,303` |

### Mục thừa trong allowlist & lệch tài liệu nhỏ

1. **Mục thừa (thấp)**: `"/nexusmart.order.v1.OrderService/MarkPaymentResult": {"payment-service"}` (`pkg/common/auth/auth.go:178`, `docs/contracts.md:632,639`). Trong toàn bộ `services/payment/`, không có client gRPC gọi `OrderService` — `payment` chỉ báo kết quả qua NATS outbox (`payment.succeeded/failed/expired`). Chỉ có test nội bộ của `order` gọi RPC này bằng token giả lập `payment-service`.
   - **Cách sửa nhỏ nhất**: Đổi `internalRPCs["/nexusmart.order.v1.OrderService/MarkPaymentResult"]` sang `nil` (chỉ cho admin JWT) nếu không còn kế hoạch đồng bộ gRPC từ `payment`, đồng thời cập nhật `docs/contracts.md:632,639` và test `order`; hoặc ghi rõ trong comment `auth.go:178` là đường dự phòng có chủ đích.
2. **Ghi chú tài liệu phụ (thấp)**: `services/payment/CLAUDE.md:21` ghi `SERVICE_METHOD_ALLOWLIST` có "7 RPC" và thiếu `RecordReturnShippingFee`, trong khi code thực tế có **8 RPC** (`services/payment/src/auth.rs:88-95`). Sửa lại câu mô tả tại `services/payment/CLAUDE.md:21`.

---

## 2. Outbox (`outbox_events`) và điểm publish NATS

- **Kết luận**: **LỆCH** (mức độ: **trung bình**).
- **Tổng quan**: Cả 6 service bắt buộc (`order`, `payment`, `shipping`, `product`, `user`, `chat`) đều có relay đọc `outbox_events` (lease-based), và có thêm 2 service nữa cũng triển khai outbox (`assistant`, `promotion`). Tuy nhiên, vẫn còn **2 vị trí publish NATS trực tiếp** (ngoài đường đẩy DLQ chuẩn). Lưu ý `services/chat/internal/hub/hub.go:447` dùng `rdb.Publish` là Redis Pub/Sub cho WebSocket fanout, không phải NATS.

### Bảng phân loại mọi điểm publish NATS

| Service | Phân loại | Subject | Vị trí (`file:dòng`) | Mất event khi crash? |
| --- | --- | --- | --- | --- |
| `order` | Qua outbox relay (đúng) | `order.*` | `services/order/internal/events/outbox.go:139` | Không (ghi `outbox_events` cùng TX nghiệp vụ) |
| `payment` | Qua outbox relay (đúng) | `payment.*` | `services/payment/src/workers.rs:231`, `service.rs:14554` | Không (ghi `outbox_events` cùng TX) |
| `shipping` | Qua outbox relay (đúng) | `shipment.*` | `services/shipping/internal/events/outbox.go:148` | Không (ghi `outbox_events` cùng TX) |
| `product` | Qua outbox relay (đúng) | `product.*`, `review.created` | `services/product/internal/events/outbox.go:129` | Không (ghi `outbox_events` cùng TX) |
| `user` | Qua outbox relay (đúng) | `user.shop_reviewed`, `user.shop_status_changed`, `user.password_changed`, `user.email_changed` | `services/user/internal/events/outbox.go:108` | Không (ghi `outbox_events` cùng TX) |
| `chat` | Qua outbox relay (đúng) | `chat.message_created` | `services/chat/internal/events/outbox.go:129` | Không (ghi `outbox_events` cùng TX) |
| `assistant` | Qua outbox relay (đúng) | `assistant.handoff.*` | `services/assistant/internal/events/outbox.go:145` | Không (ghi `outbox_events` cùng TX) |
| `promotion` | Qua outbox relay (đúng) | `promotion.shop_discount_changed` | `services/promotion/internal/events/outbox_relay.go:113` | Không (ghi `outbox_events` cùng TX) |
| 8 service consumer | Đẩy DLQ (đúng) | `dlq.<subject>` trên `NEXUSMART_DLQ` | `assistant/internal/consumer/nats.go:108`, `notification/internal/consumer/consumer.go:97`, `order/internal/events/consumer.go:398`, `payment/src/workers.rs:1460`, `product/internal/events/consumer.go:442`, `promotion/internal/events/consumer.go:819`, `search/internal/events/consumer.go:629`, `shipping/internal/events/consumer.go:350` | Đã ghi `dead_letter_events` trước (trừ `assistant`) |
| `user` | **Publish thẳng (LỆCH có chủ đích bảo mật)** | `user.registered`, `user.password_reset_requested`, `user.shop_bank_account_otp`, `user.phone_otp_requested`, `user.email_otp_requested` | `services/user/internal/events/publisher.go:208-226,273,290,298`; gọi từ `server.go:438,551,656`, `governance.go:501`, `bank_account.go:333`, `phone_otp.go:175`, `sessions_email.go:374` | **CÓ** nếu tiến trình crash giữa lúc commit DB/Redis và lệnh publish NATS (dù lỗi đồng bộ đã có cleanup/rollback). Đáng chú ý nhất là `AdminCreateStaffUser` (`governance.go:501`): crash làm nhân viên đã tạo nhưng không nhận email kích hoạt. |
| `promotion` | **Publish thẳng trong TX PG (LỆCH)** | `promotion.voucher_expiring` | `services/promotion/internal/events/voucher_expiry_job.go:62,179` gọi callback trong TX của `ProcessExpiringSavedVouchers` (`services/promotion/internal/store/store.go:772-866`) | **Không mất** khi crash trước `tx.Commit` (lượt sau quét lại; consumer dedupe theo `eventID = voucher-expiring:<user_id>:<voucher_id>`), nhưng giữ khóa `FOR UPDATE SKIP LOCKED` xuyên qua I/O mạng NATS và có thể phát trùng nếu crash đúng sau publish trước commit. |

### Chi tiết lệch & cách sửa nhỏ nhất

1. **`promotion.voucher_expiring` (trung bình)**: `promotion` đã có sẵn bảng `outbox_events` và `outbox_relay.go:113` (đánh dấu nợ kỹ thuật `P2-10 deferred` tại `store.go:772`).
   - **Cách sửa nhỏ nhất**: Trong `ProcessExpiringSavedVouchers` (`services/promotion/internal/store/store.go:772-866`), chèn sự kiện `promotion.voucher_expiring` vào bảng `outbox_events` trong cùng TX thay vì gọi callback `js.PublishMsg` khi đang giữ transaction PostgreSQL.
2. **5 subject OTP/reset của `user` (thấp — ngoại lệ bảo mật đã giải thích ở `sessions_email.go:251`)**: Cố ý không lưu OTP/reset token dạng plaintext vào `outbox_events` trong DB.
   - **Cách sửa nhỏ nhất**: Ghi nhận rõ ngoại lệ 5 subject OTP/reset trong `AGENTS.md` và `docs/contracts.md:791` (hoặc nếu muốn đưa vào outbox thì mã hóa payload OTP ngắn hạn bằng `pkg/common/secretbox` + xóa payload sau khi phát). Riêng `AdminCreateStaffUser` (`governance.go:501`) nên đảm bảo admin có thể kích hoạt gửi lại link reset nếu crash.

---

## 3. Consumer idempotent và DLQ

- **Kết luận**: **LỆCH** (mức độ: **trung bình**).
- **Tổng quan**: Có **12 durable consumer** trên 8 service (`cart`, `chat`, `user`, `gateway`, `aiops` không có consumer NATS). Mọi consumer đều có cơ chế dedupe theo `event_id`, cấu hình `MaxDeliver`/`AckWait` tường minh và đẩy lỗi không xử lý được sang `NEXUSMART_DLQ`.

### Bảng tất cả 12 consumer NATS

| Service | Durable | Subject | Dedupe trong cùng TX với side effect? | DLQ (`NEXUSMART_DLQ` + `dead_letter_events`) | `MaxDeliver` / `AckWait` | Bằng chứng (`file:dòng`) |
| --- | --- | --- | --- | --- | --- | --- |
| `assistant` | `assistant-review-summarizer` | `review.created` | **KHÔNG** (`assistant_processed_events` kiểm L281, chạy `RefreshReviewSummary` L297, rồi mới ghi `MarkEventProcessed` L311 ngoài TX) | Chỉ `NEXUSMART_DLQ` (**không có** bảng `dead_letter_events`; ngoại lệ đã ghi ở `AGENTS.md` §4) | `6` / `30s` | `services/assistant/internal/consumer/nats.go:108,177,195,281,297,311`, `migrations/000001_init.sql:105` |
| `assistant` | `assistant-product-review-summarizer` | `product.review_created` | **KHÔNG** (dùng chung handler trên) | Chỉ `NEXUSMART_DLQ` (không có `dead_letter_events`) | `6` / `30s` | `services/assistant/internal/consumer/nats.go:178,195` |
| `notification` | `notification-events-v1` | `""` (toàn stream, queue `notification-workers`) | **CÓ** cho ghi DB (`processed_events` trong TX tại `store.go:245`, `notification.go:436`); gửi SMTP/SMS/Push chạy sau TX (có dedupe người nhận; lỗi SMTP/SMS xóa dòng `processed_events` để retry) | Đủ cả 2 (payload đã che PII) | `6` / `30s` | `services/notification/internal/consumer/consumer.go:97,160-171`, `store/store.go:245` |
| `order` | `order-payment-consumer` | `payment.>` | **Hỗn hợp**: `RecordPaymentRefunded` trong TX (`postgres.go:3072`); `HandlePaymentResult` cố ý 2 pha ngoài TX (`handlers.go:54,111,204`) để gRPC bù trừ lỗi còn retry được; **LỆCH nhỏ**: `HandlePaymentRefundRejected` (`handlers.go:473,491,496`) không gọi gRPC nhưng vẫn ghi `processed_events` ngoài TX | Đủ cả 2 | `6` / `30s` | `services/order/internal/events/consumer.go:89-111,398`, `service/handlers.go:54,473-496` |
| `order` | `order-shipment-consumer` | `shipment.>` | **Hỗn hợp**: `ApplyShipmentUpdate` (không phải `returned`), `ApplyReturnShipmentUpdate`, `ApplyShipmentCreateFailed` trong TX (`postgres.go:1009,2074,2545`); `HandleShipmentUpdated(returned)` cố ý 2 pha ngoài TX (`handlers.go:535,559,609`) vì có gRPC hoàn tiền/trả tồn | Đủ cả 2 | `6` / `30s` | `services/order/internal/events/consumer.go:89-111,398`, `service/handlers.go:535-609` |
| `payment` | `payment-order-events` | `order.{completed,cancelled,delivered,returned}` (pull) | **CÓ** (`processed_nats_events` trong cùng TX nghiệp vụ/sổ cái) | Đủ cả 2 | `6` / `30s` | `services/payment/src/workers.rs:33-65,1460,1945-1951`, `service.rs:11296-11610,12135` |
| `product` | `product-shop-status-consumer` | `user.shop_status_changed` | **CÓ** (`processed_events` trong cùng TX) | Đủ cả 2 | `6` / `30s` | `services/product/internal/events/consumer.go:25-30,80-101,205-218,442` |
| `promotion` | `promotion-order-completed` | `order.completed` | **CÓ** (`processed_events` trong cùng TX) | Đủ cả 2 | `6` / `30s` | `services/promotion/internal/events/consumer.go:26-37,179-250,819`, `store/store.go:1641-1737` |
| `promotion` | `promotion-shop-status` | `user.shop_status_changed` | **CÓ** (`processed_events` trong cùng TX) | Đủ cả 2 | `6` / `30s` | `services/promotion/internal/events/consumer.go:26-37,179-250,819`, `store/store.go:1641-1737` |
| `search` | `search-product-events` | `product.>` | **CÓ** (`processed_events` trong cùng TX PG + đồng bộ Meilisearch) | Đủ cả 2 | `21` / `120s` | `services/search/internal/events/consumer.go:28-36,140-144,180-222,629`, `indexer/indexer.go:384,443,516,559,745` |
| `search` | `search-user-events` | `user.>` | **CÓ** (`processed_events` trong cùng TX) | Đủ cả 2 | `21` / `120s` | `services/search/internal/events/consumer.go:142,180-222`, `indexer/indexer.go:745` |
| `search` | `search-promotion-events` | `promotion.>` | **CÓ** (`processed_events` trong cùng TX) | Đủ cả 2 | `21` / `120s` | `services/search/internal/events/consumer.go:143,180-222`, `indexer/shop_discounts.go:38` |
| `shipping` | `shipping-order-cancelled` | `order.cancelled` | **CÓ** (`processed_events` trong cùng TX `CancelShipmentWithEvent`, `store.go:1394-1415`; riêng nhánh không có vận đơn hoạt động ghi `MarkEventProcessed` độc lập tại `shipping.go:2034,2058`) | Đủ cả 2 | `6` / `30s` | `services/shipping/internal/events/consumer.go:22,93-106,350`, `store/store.go:1394-1415` |

### Chi tiết lệch & cách sửa nhỏ nhất

1. **`assistant` dedupe ngoài TX (trung bình)**: `services/assistant/internal/consumer/nats.go:281,297,311` chạy `RefreshReviewSummary` (gọi LLM + upsert summary vào `assistant_db`) trước rồi mới gọi `MarkEventProcessed`. Nếu crash giữa L297 và L311, sự kiện được chạy lại (tốn thêm lời gọi LLM dù kết quả upsert là idempotent).
   - **Cách sửa nhỏ nhất**: Trong bước upsert kết quả review summary vào `assistant_db`, gộp lệnh `INSERT INTO assistant_processed_events ... ON CONFLICT DO NOTHING` vào chung một transaction PostgreSQL với upsert summary (và thêm bảng `dead_letter_events` nếu muốn bỏ ngoại lệ `AGENTS.md` §4).
2. **`order.HandlePaymentRefundRejected` ghi `processed_events` ngoài TX (thấp)**: `services/order/internal/service/handlers.go:473,491,496` không có lời gọi gRPC downstream nhưng vẫn gọi `MarkEventProcessed` ở câu lệnh riêng sau `onPaymentRefundRejectedForReturn`. Nếu crash giữa L491 và L496, delivery lại chạy thêm một lần (vẫn an toàn nhờ kiểm trạng thái return, nhưng không nhất quán với các handler thuần DB khác của `order`).
   - **Cách sửa nhỏ nhất**: Truyền `EventID` vào `TransitionReturnStatus` để chèn `processed_events` trong cùng TX với `UpdateReturnRequestState` + `UpdateOrderStatus`.

---

## 4. Resilience cho lời gọi ra ngoài

- **Kết luận**: **LỆCH** (mức độ: **trung bình**).
- **Tổng quan**: `AGENTS.md` yêu cầu mọi lời gọi ra ngoài có đủ **timeout**, **retry có backoff**, và **circuit breaker**. Phần lớn tích hợp thanh toán/vận chuyển/LLM/OAuth/SMS/Push đã đạt 3/3, nhưng còn 5 tích hợp thiếu circuit breaker và/hoặc retry có backoff ở lớp client.

### Bảng tổng hợp theo service

| Service | Đích gọi ra ngoài | Timeout | Retry có backoff | Circuit breaker | Bằng chứng (`file:dòng`) | Trạng thái |
| --- | --- | --- | --- | --- | --- | --- |
| `payment` | VietQR (PayOS / SePay) | Có | Có (exponential backoff) | Có | `services/payment/src/vietqr.rs:221-242,662-780` | Đạt |
| `payment` | ZaloPay v2 | Có | Có (dùng chung `execute_http_json_with_retry`) | Có (`CircuitBreaker`) | `services/payment/src/zalopay.rs:20,878-1788` | Đạt |
| `shipping` | Hãng vận chuyển (GHN, GHTK, Mock) | Có | Có | Có (`ResilientCarrier`) | `services/shipping/internal/carrier/resilience.go:27-194,223-283` | Đạt |
| `shipping` | GHN Master Data API | Có (`AttemptTimeout`) | Có | Có | `services/shipping/internal/carrier/ghn_master_data.go:204-247,449-470` | Đạt |
| `assistant` | Anthropic LLM | Có | Có (`resilience.CallWithRetry`) | Có | `services/assistant/internal/llm/anthropic.go:128-158,340-415` | Đạt |
| `aiops` | Anthropic LLM, Prometheus, Loki, Tempo, Alertmanager, Telegram | Có | Có | Có (`http_client.rs`) | `services/aiops/src/http_client.rs:47-191`, `llm.rs:804,985`, `engine.rs:1031` | Đạt |
| `notification` | HTTP SMS provider | Có | Có | Có | `services/notification/internal/sms/sms.go:158-249` | Đạt |
| `notification` | Web Push (VAPID) | Có | Có | Có | `services/notification/internal/push/webpush.go:144-170,245-350` | Đạt |
| `notification` | **SMTP (Mailpit / mail server)** | Có (`10s`) | **KHÔNG** (client không retry; chỉ dựa retry ở tầng NATS consumer) | **KHÔNG** | `services/notification/internal/mailer/mailer.go:21,316-410`, `notification.go:573-586` | **LỆCH (trung bình)** |
| `user` | Google OAuth | Có | Có | Có (`oauthCircuitBreaker`) | `services/user/internal/service/google_oauth.go:105-247,577-648` | Đạt |
| `user` | **Cloudflare API** (kiểm tên miền/SSL; không có `net.Resolver` DNS trực tiếp) | Có (`10s`) | Có (`3` lần, `200ms<<i`) | **KHÔNG** | `services/user/internal/cloudflare/live.go:19-22,95,423-506` | **LỆCH (trung bình)** |
| `gateway` | **S3 / SeaweedFS** | Có ở transport (`Dial 5s`, `TLS 5s`, `RespHeader 10s`; không đặt `http.Client.Timeout` tổng, phụ thuộc `ctx`) | Có (`aws retry.NewStandard`, 3 lần, max `2s`) | **KHÔNG** | `pkg/common/storage/s3.go:123-163`, `services/gateway/cmd/gateway/main.go:99,109` | **LỆCH (trung bình)** |
| `search` | **Meilisearch** | Có (`1.5s` đọc / `5s` ghi / `15s`–`60s` chờ task) | **KHÔNG** ở client (đường đọc 0 retry; đường ghi dựa NATS NAK; chỉ `EnsureConfigured` có vòng nối lại `3s`) | **Một phần** (chỉ có `searchCB` cho đường đọc L208,494; **thiếu CB cho đường ghi** `UpsertProducts`/`DeleteProduct`/`SyncProductsBatch` L613-752) | `services/search/internal/meili/client.go:23-32,174-244,473-752` | **LỆCH (trung bình)** |
| `search` | **OpenAI Embedder** | Có (`800ms`) | **KHÔNG** (`callEndpoint` gửi 1 lần duy nhất L406) | Có (`gobreaker`, `3/30s` L377) | `services/search/internal/embedder/embedder.go:29-36,271-447` | **LỆCH (thấp)** |
| `chat` | Remote image URL probe (kiểm ảnh hợp lệ) | Có (`5s`) | **KHÔNG** | **KHÔNG** | `services/chat/internal/validator/image.go:97-130` | **LỆCH (thấp)** |

### Cách sửa nhỏ nhất cho từng lệch

- **`notification` SMTP (`mailer.go:316`)**: Bọc `SMTPMailer.Send` bằng `gobreaker` (ngắt mạch khi SMTP lỗi liên tiếp) + retry ngắn 1–2 lần với backoff cho lỗi mạng tạm thời (`net.Error`/4xx SMTP tạm) và đặt trong giới hạn `AckWait` 30s.
- **`user` Cloudflare (`cloudflare/live.go:95,423`)**: Thêm `gobreaker.CircuitBreaker` bọc vòng gọi API Cloudflare trong `live.go`.
- **`gateway` S3/SeaweedFS (`pkg/common/storage/s3.go:123`)**: Bọc các phép gọi `PutObject`/`GetObject`/`DeleteObject` trong `pkg/common/storage/s3.go` qua `gobreaker` và đặt `context.WithTimeout` mặc định nếu caller không gắn deadline.
- **`search` Meilisearch (`meili/client.go:208,613`) & OpenAI Embedder (`embedder.go:377,406`)**: Thêm `writeCB` cho các hàm ghi Meilisearch + retry có backoff ngắn cho lỗi `5xx`/timeout trên thao tác idempotent (`Search`, `UpsertProducts`, `DeleteProducts`); cho `embedder` thêm 1 lần retry với backoff ngắn (ví dụ 100ms, tôn trọng `ctx` budget) cho lỗi `429`/`5xx`/timeout trước khi tính lỗi vào `gobreaker` (hoặc ghi rõ ngân sách độ trễ 800ms không retry cho đường đọc).
- **`chat` remote image probe (`validator/image.go:97`)**: Chấp nhận là best-effort validation hoặc thêm circuit breaker theo host để tránh bị kéo chậm khi host đích treo.

---

## 5. Tiền tệ (`int64` VND, cấm số thực)

- **Kết luận**: **ĐẠT** (không có trường/cột tiền thương mại VND nào dùng kiểu số thực ở proto, SQL hay backend; chỉ có 1 trường `f64` ngân sách LLM USD nội bộ ở `aiops` và các phép chia/làm tròn hiển thị hoặc ước tính UI ở `web/`).

### Bằng chứng từng lớp

| Lớp | Phạm vi đã quét | Kết quả | Bằng chứng / Ghi chú |
| --- | --- | --- | --- |
| **Protobuf** | Toàn bộ `proto/nexusmart/*/v1/*.proto` | **194/194** trường `*_vnd` và `extra_fee_vnd_per_500g` đều là `int64` (`has_cod_amount_vnd` là `bool`). Không có `float`/`double` tiền tệ (`score`, `average_rating`, v.v. không phải tiền). | `proto/nexusmart/promotion/v1/promotion.proto:465,471,478` (`balance`/`amount` là `int64` xu NexusMart Coins). |
| **SQL Migrations** | Toàn bộ `services/*/migrations/*.sql` và `services/promotion/internal/store/migrations/*.sql` | **0** cột tiền dùng `NUMERIC`/`DECIMAL`/`REAL`/`DOUBLE`/`FLOAT`/`MONEY`. Mọi cột `*_vnd` đều là `BIGINT`. | Các cột `DOUBLE PRECISION` duy nhất là `confidence` (`aiops`) và `average_rating` (`assistant`). |
| **Backend Go/Rust** | Toàn bộ `services/` và `pkg/` | **0** tính toán tiền thương mại VND dùng `float64`/`f64`/`Decimal`. | 2 chỗ ngoài phạm vi tiền thương mại: (1) `services/aiops/src/llm.rs:688,696` dùng `f64` (`cost_usd`) ước tính hạn mức chi phí Anthropic theo USD hằng ngày; (2) `services/assistant/internal/service/metrics.go:150` ép `int64` VND sang `float64` chỉ để gọi Prometheus `Counter.Add`. |
| **Frontend TS (`web/`)** | Toàn bộ `web/src/` | Dùng `number` (số nguyên an toàn JS) cho VND; mọi phép chia/làm tròn chỉ phục vụ hiển thị, thanh gợi ý hoặc ước tính phía client (backend luôn tính quyết toán bằng `int64`). | Xem bảng các vị trí chia/làm tròn dưới đây. |

### Các vị trí có phép chia / làm tròn liên quan đến tiền trong `web/`

| Mục đích | Phép toán | Bằng chứng (`file:dòng`) | Ảnh hưởng quyết toán? |
| --- | --- | --- | --- |
| Rút gọn nhãn trục biểu đồ (tỷ/triệu/nghìn) | `(abs / 1_000_000_000).toFixed(1)`, `Math.round(abs / 1_000)` | `web/src/lib/format.ts:119,123,127` | Không (chỉ hiển thị) |
| Nhãn `%` giảm giá | `Math.round(((orig - sale) / orig) * 100)` | `web/src/lib/format.ts:258`, `web/src/features/admin/AdminFlashSaleHelpers.ts:536`, `web/src/features/checkout/helpers.ts:610` | Không (chỉ hiển thị badge) |
| Ước tính giảm giá voucher cục bộ ở UI | `Math.floor((eligibleAmount * discountValue) / 100)` | `web/src/lib/catalog-map.ts:1239`, `web/src/data/vouchers.ts:298` | Không (chỉ preview; `promotion` tính chuẩn `int64`) |
| Gợi ý giá khuyến mãi / giá trần hợp lệ cho seller | `Math.trunc((price_vnd * (100 - pct)) / 100)` | `web/src/features/seller/PromotionsDiscountProgramsTab.tsx:170,223,240,816`, `web/src/features/seller/SellerPromotionsClient.tsx:600` | Không (giá gửi lên là số nguyên VND, server kiểm lại) |
| Hoạt ảnh đếm số / độ rộng cột doanh thu | `Math.round(value)`, `Math.round((revenue_vnd / max) * 100)` | `web/src/components/revealUtils.ts:45`, `web/src/features/seller/SellerOverviewClient.tsx:928` | Không (chỉ UI) |

---

## 6. Tách biệt cơ sở dữ liệu theo service

- **Kết luận**: **ĐẠT** (không có service nào đọc hoặc mở kết nối tới DB của service khác).

### Bằng chứng cấu hình & mã nguồn

| Kiểm tra | Kết quả | Bằng chứng (`file:dòng`) |
| --- | --- | --- |
| Khởi tạo DB trên `postgres` & `search-postgres` | 10 DB trên `postgres` (`user_db`, `product_db`, `promotion_db`, `order_db`, `payment_db`, `shipping_db`, `notification_db`, `chat_db`, `assistant_db`, `aiops_db`) + 1 DB trên `search-postgres` (`search_db`) = **11 DB tách biệt**. `gateway` và `cart` không có Postgres DSN. | `infra/postgres/init-dbs.sql:5-14`, `docker-compose.yml:171-1149` |
| Helm & K8s secrets | Mỗi service chỉ nhận duy nhất DSN tới DB riêng của mình; không có biến môi trường trỏ chéo DB. | `deploy/k8s/create-secrets.sh:331-428`, `deploy/helm/*/values.yaml` |
| Mã nguồn mở pool DB thứ hai | 3 chỗ mở pool thứ hai đều an toàn, không đọc DB service khác: (1) `shipping` mở `NewLockPool` dùng cùng DSN `shipping_db`; (2) `search` mở `initPool` cùng DSN `search_db` để tạo extension `vector`; (3) `assistant` có `ensureDatabaseExists` chỉ nối tạm `/postgres` khi bắt mã lỗi `3D000` để chạy `CREATE DATABASE assistant_db`. | `services/shipping/internal/store/store.go:419`, `services/search/internal/store/store.go:93`, `services/assistant/cmd/server/main.go:444-455` |

- **Ghi chú tài liệu nhỏ (không phải lỗi kiến trúc)**: `AGENTS.md` (mục Kiến trúc) vẫn ghi "10 DB PostgreSQL tách biệt ... `aiops` không có DB riêng", hơi cũ so với thực tế đã bổ sung `aiops_db` theo ADR-0007 Part C (`docker-compose.yml:1149`, `services/aiops/migrations/0001_init.sql:1`).

---

## 7. Đối chiếu `docs/contracts.md` với mã nguồn

- **Kết luận**: **LỆCH** (mức độ: **thấp** — phần lớn hợp đồng khớp chặt chẽ, chỉ có một số mục sót/cũ trong tài liệu).

### 7(a) Route REST trong `services/gateway/internal/router/` so với `docs/contracts.md`

Quét toàn bộ **312 route** đăng ký trong `services/gateway/internal/router/` (`router.go`: 285, `handlers_chat.go`: 13, `handlers_assistant.go`: 11, `handlers_t.go`: 3): **0 route chức năng bị thiếu hoặc dư**. Chỉ có 3 chênh lệch nhỏ về hình thức/guard:

| Loại chênh lệch | Trong code (`services/gateway/internal/router/`) | Trong `docs/contracts.md` | Mức độ | Cách sửa nhỏ nhất |
| --- | --- | --- | --- | --- |
| Route guard `405` chưa ghi | `GET /api/v1/orders/lookup` trả `405` để chặn `chi` khớp nhầm vào `GET /orders/{id}` (`router.go:263`) | Chỉ ghi `POST /api/v1/orders/lookup` (`docs/contracts.md:377`) | Thấp | Thêm 1 câu chú thích ở `docs/contracts.md:377` về guard `GET` → `405`. |
| Khác cú pháp wildcard | `GET /media/*` (`router.go:202`) | `GET /media/{key}` (`docs/contracts.md:323`) | Thấp | Ghi chú `chi` mount `/media/*` (param key chứa `/`). |
| Khác tên path param | `POST/GET /api/v1/orders/{id}/reviews` (`router.go:369-370`) | `POST/GET /api/v1/orders/{order_id}/reviews` (`docs/contracts.md:276-277`) | Thấp | Thống nhất tên `{id}` trong `docs/contracts.md:276-277`. |

### 7(b) Subject NATS trong code so với `docs/contracts.md` §5

Mọi subject trong bảng §5 của `docs/contracts.md` đều tồn tại trong code. (Lưu ý `payment.pending` tại `services/payment/src/http.rs:696` là tên sự kiện SSE trong `status_to_sse_event_name`, không phải NATS subject.) Các chênh lệch tìm thấy:

| Chênh lệch | Code (`file:dòng`) | `docs/contracts.md` | Mức độ | Cách sửa nhỏ nhất |
| --- | --- | --- | --- | --- |
| Subject consumer thiếu trong docs | `assistant` subscribe thêm `product.review_created` (durable `assistant-product-review-summarizer`, `services/assistant/internal/consumer/nats.go:178`) | §5 chỉ ghi `review.created` và durable `assistant-review-summarizer` (`docs/contracts.md:872`) | Thấp | Bổ sung `product.review_created` + durable `assistant-product-review-summarizer` vào §5 (`docs/contracts.md:872`). |
| Ghi chú cũ về `assistant.>` | Stream `NEXUSMART` đã có sẵn `"assistant.>"` (`pkg/common/jetstream/stream.go:41`, `services/payment/src/workers.rs:56`) | `docs/contracts.md:782` vẫn ghi "must be appended..." | Thấp | Cập nhật dòng `782` rằng `assistant.>` đã có trong danh sách subject của `NEXUSMART`. |
| Danh sách service có Outbox thiếu | `assistant` (`assistant/internal/events/outbox.go:145`) và `promotion` (`promotion/internal/events/outbox_relay.go:113`) đã có outbox relay | `docs/contracts.md:791` chỉ liệt kê 6 service (`order`, `payment`, `product`, `shipping`, `user`, `chat`) | Thấp | Thêm `assistant`, `promotion` vào `docs/contracts.md:791` (kèm ngoại lệ đã nêu ở Mục 2). |
| Danh sách consumer của `search` thiếu | `search` có 3 consumer gồm cả `search-promotion-events` (`promotion.>`, `services/search/internal/events/consumer.go:143`) | `docs/contracts.md:868` chỉ nhắc `product.>` và `user.>` | Thấp | Bổ sung `search-promotion-events` (`promotion.>`) vào `docs/contracts.md:868`. |
| Sai tên bảng dedupe của `assistant` | Bảng thực tế tên `assistant_processed_events` (`services/assistant/migrations/000001_init.sql:105`) | `docs/contracts.md:872` ghi `processed_events` | Thấp | Đổi thành `assistant_processed_events` tại `docs/contracts.md:872`. |

### 7(c) RPC trong `proto/nexusmart/*/v1/*.proto` so với `docs/contracts.md`

Quét toàn bộ **284 RPC** trong `proto/nexusmart/*/v1/*.proto` (215 Go `internalRPCs` + 41 Go `publicRPCs` + 28 Rust `PaymentService` RPCs): **256/256 RPC của các service Go khớp 100%** với `docs/contracts.md` §4.10. Các chênh lệch duy nhất nằm ở `PaymentService` và 1 lỗi gõ ở `ShippingService`:

| Loại chênh lệch | RPC | Bằng chứng (`file:dòng`) | Mức độ | Cách sửa nhỏ nhất |
| --- | --- | --- | --- | --- |
| Có trong proto, **vắng hoàn toàn** trong `docs/contracts.md` | `PaymentService.GetLedgerSummary` | `proto/nexusmart/payment/v1/payment.proto:681` | Thấp | Thêm vào danh sách RPC yêu cầu JWT/capability tại `docs/contracts.md:683`. |
| Có trong proto, **vắng hoàn toàn** trong `docs/contracts.md` | `PaymentService.RunReconciliation` | `proto/nexusmart/payment/v1/payment.proto:684` | Thấp | Thêm vào danh sách RPC tại `docs/contracts.md:683`. |
| Có trong proto, **vắng hoàn toàn** trong `docs/contracts.md` | `PaymentService.ListReconciliationReports` | `proto/nexusmart/payment/v1/payment.proto:695` | Thấp | Thêm vào danh sách RPC tại `docs/contracts.md:683`. |
| Có trong proto, chỉ nhắc ở §4.6 (thiếu ở §4.10) | `PaymentService.GetSellerBalance` | `proto/nexusmart/payment/v1/payment.proto:682` (chỉ xuất hiện ở `docs/contracts.md:478`, thiếu ở `683`) | Thấp | Thêm `GetSellerBalance` vào danh sách RPC tại `docs/contracts.md:683`. |
| Có trong docs nhưng **không phải tên RPC** trong proto | `ShippingService.MapLegacyAddressResponse` | `docs/contracts.md:485` (đặt nhầm tên message response thay vì RPC `ShippingService.MapLegacyAddress` / message `MapLegacyAddressResponse`) | Thấp | Sửa thành `MapLegacyAddressResponse` (message) hoặc `ShippingService.MapLegacyAddress` tại `docs/contracts.md:485`. |

---

## 8. Máy trạng thái đơn hàng (`services/order/internal/statemachine`)

- **Kết luận**: **LỆCH** (mức độ: **thấp** — không có cạnh chuyển trạng thái bất hợp pháp nào bị lọt ở runtime, nhưng có 2 điểm thiếu rõ ràng giữa `contracts.md` với `statemachine.go` và 7 điểm trong `PostgresStore` kiểm điều kiện `if curStatus == ...` thủ công thay vì gọi API `statemachine.ValidateTransition` / `ValidateReturnTransition`). Lưu ý `MemoryStore` chỉ dùng trong test, `PostgresStore` là store sản xuất duy nhất.

### 8(a) So sánh bảng chuyển trạng thái `statemachine` với `docs/contracts.md` §6

| Máy trạng thái | Cạnh chuyển | `statemachine` (`file:dòng`) | `docs/contracts.md` §6 | Kết quả |
| --- | --- | --- | --- | --- |
| Order | `PENDING` → `{CONFIRMED, CANCELLED}` | `statemachine.go:15-18` | `contracts.md:879` | Khớp |
| Order | `CONFIRMED` → `{PREPARING, SHIPPING, CANCELLED}` | `statemachine.go:19-23` (cho phép `CONFIRMED → SHIPPING`) | `contracts.md:880` chỉ liệt kê `PREPARING`, `CANCELLED` (nhắc chuyển qua `SHIPPING` từ `CONFIRMED` gián tiếp trong câu phụ mục `PREPARING →` dòng `881`, và chỉ nhắc `delivered`/`returned`, thiếu `delivering`/`failed`/`returning`) | **LỆCH (thấp)** |
| Order | `PREPARING` → `{SHIPPING, CANCELLED}` | `statemachine.go:24-27` | `contracts.md:881` | Khớp |
| Order | `SHIPPING` → `{DELIVERED, RETURNED}` | `statemachine.go:28-31` | `contracts.md:882` | Khớp |
| Order | `DELIVERED` → `{COMPLETED, RETURN_REQUESTED}` | `statemachine.go:32-35` | `contracts.md:883` | Khớp |
| Order | `RETURN_REQUESTED` → `{RETURNED, COMPLETED}` | `statemachine.go:36-39` | `contracts.md:884` (khớp cạnh; riêng nhánh `EXCHANGED` cũng chuyển đơn gốc `RETURN_REQUESTED → COMPLETED` tại `postgres_returns.go:1207-1219` chưa ghi rõ ở dòng `884`/`895`/`907`) | **LỆCH nhỏ tài liệu (thấp)** |
| Order | `RETURNED` → `{RETURN_REQUESTED}` | `statemachine.go:42-44` (chỉ hoàn tác F11 `payment.refund_rejected`) | `contracts.md:884` | Khớp |
| Order | `COMPLETED`, `CANCELLED` → `∅` (terminal) | `statemachine.go:14-45` | `contracts.md:878-885` | Khớp |
| Return | Toàn bộ 20 cạnh (`allowedReturnTransitions`) | `return_statemachine.go:14-54` | `contracts.md:890-911` (khớp đủ 20/20 cạnh; trigger nhỏ: `postgres_returns.go:913` chuyển `AWAITING_SHIPMENT → IN_TRANSIT` trên cả `delivering` và `returning`, còn `contracts.md:898` chỉ ghi `delivering`) | Khớp cạnh (lệch nhỏ mô tả trigger) |

### 8(b) Kiểm tra mọi chỗ cập nhật `orders.status` (và `return_requests.status`) có đi qua `statemachine` không

Quét toàn bộ `services/order/queries/orders.sql` và `services/order/internal/` (không có raw SQL `UPDATE orders`/`UPDATE return_requests` trong Go; chỉ có 6 query sqlc sửa `orders.status` với 14 call site, và 1 query sqlc sửa `return_requests.status` với 3 call site; 2 chỗ `INSERT INTO orders` ở `postgres.go:320` và `postgres_returns.go:1254` đều đúng trạng thái khởi tạo `PENDING`/`CONFIRMED`):

| Vị trí cập nhật (`file:dòng`) | Hàm / Query SQL | Chuyển trạng thái thực hiện | Gọi `statemachine.Validate*`? | Đánh giá |
| --- | --- | --- | --- | --- |
| `postgres.go:840,854` (`store.go:721`) | `CancelCheckoutGroupOrders` → `UpdateOrderStatus` | `* → CANCELLED` | **Có** (qua `canCancelGroupOrder`) | Đạt |
| `postgres.go:1167,1180` | `ApplyPaymentResult` → `UpdateOrderStatus` | `PENDING → CONFIRMED/CANCELLED` | **Có** | Đạt |
| `postgres.go:1356,1421,1452` | `TransitionOrderStatus` → `UpdateOrderStatus` | Theo `TargetStatus` | **Có** | Đạt |
| `postgres.go:2369,2380` | `TransitionOrderReturnRequested` → `UpdateOrderStatus` | `DELIVERED → RETURN_REQUESTED` | **Có** | Đạt |
| `postgres.go:2802,2805` | `ApplyShipmentUpdate("delivered")` → `UpdateOrderDelivered` | `SHIPPING → DELIVERED` | **Có** | Đạt |
| `postgres.go:2864,2873` | `ApplyShipmentUpdate("returned")` → `UpdateOrderStatus` | `SHIPPING → RETURNED` | **Có** | Đạt |
| `postgres_returns.go:302,309,401,416,430,440,452,455,1207,1218` | `TransitionReturnStatus`, `CompleteReturnExchange` → `UpdateOrderStatus`/`completeOrderInTx` | `RETURN_REQUESTED → RETURNED/COMPLETED`; `RETURNED → RETURN_REQUESTED` | **Có** (cả order và return tại `170,501,1202,1334`) | Đạt |
| `postgres.go:662,698` | `ApplyRetryPaymentUpdate` → `UpdateOrderPaymentOnRetry` | `PENDING → CONFIRMED` (khi `confirmOrders`) | **Không** (kiểm tay `cur != PENDING` + SQL `WHERE status = 'PENDING'`) | **LỆCH (thấp)** — bỏ qua API `statemachine` |
| `postgres.go:2198,2240` | `TransitionOrderPreparedForShipment` → `UpdateOrderPreparingWithShipment` | `CONFIRMED → PREPARING` (và self-update `PREPARING → PREPARING` gắn tracking) | **Không** (kiểm tay `CONFIRMED \| PREPARING`) | **LỆCH (thấp)** — bỏ qua API cho nhánh `CONFIRMED → PREPARING` |
| `postgres.go:2699,2713` | `ApplyShipmentUpdate("created")` → `UpdateOrderPreparingWithShipment` | `CONFIRMED → PREPARING` (và self-update `PREPARING → PREPARING`) | **Không** (kiểm tay `CONFIRMED \| PREPARING`) | **LỆCH (thấp)** — tương tự trên |
| `postgres_a8.go:1226,1307` | `FinalizeAddressChange` → `UpdateOrderPreparingWithShipment` | `CONFIRMED → PREPARING` (và self-update `PREPARING → PREPARING`) | **Không** (kiểm tay `shippable := CONFIRMED \| PREPARING`) | **LỆCH (thấp)** — tương tự trên |
| `postgres.go:2279,2319,2332` | `TransitionOrderCompleted` → `completeOrderInTx` → `UpdateOrderCompleted` | `DELIVERED → COMPLETED` | **Không** (kiểm tay `cur != DELIVERED`, bản thân `completeOrderInTx` không tự validate) | **LỆCH (thấp)** — bỏ qua API `statemachine` |
| `postgres.go:2477-2488` (gọi từ `2748,2793,2855`) | `transitionOrderToShippingInTx` → `UpdateOrderShippedFromWebhook` | `CONFIRMED/PREPARING → SHIPPING` | **Không** (chỉ dựa `if` ở caller, helper không gọi `ValidateTransition`) | **LỆCH (thấp)** — bỏ qua API `statemachine` |
| `postgres_returns.go:912-975` | `ApplyReturnShipmentUpdate` → `UpdateReturnRequestState` | `AWAITING_SHIPMENT/IN_TRANSIT → IN_TRANSIT/RECEIVED/ESCALATED` | **Không** (chỉ `if` theo `curStatus`, không gọi `ValidateReturnTransition`) | **LỆCH (thấp)** — bỏ qua API `return_statemachine` |

### Cách sửa nhỏ nhất cho Mục 8

1. **Cập nhật tài liệu (`docs/contracts.md:880,884,898`)**: Liệt kê tường minh `SHIPPING` (từ webhook `shipment.updated` `FORWARD`) ở dòng `CONFIRMED →` (`contracts.md:880`); ghi rõ đơn gốc chuyển `RETURN_REQUESTED → COMPLETED` khi return đạt `EXCHANGED` (`contracts.md:884`); bổ sung `returning` ở dòng `898`.
2. **Đưa 7 chỗ cập nhật trực tiếp qua `statemachine`**: Thêm `statemachine.ValidateTransition` vào đầu `completeOrderInTx` (`postgres.go:2278`), `transitionOrderToShippingInTx` (`postgres.go:2482`), nhánh `confirmOrders` của `ApplyRetryPaymentUpdate` (`postgres.go:698`), nhánh `curStatus != PREPARING` trước `UpdateOrderPreparingWithShipment` (`postgres.go:2240,2713`, `postgres_a8.go:1307`), và thêm `statemachine.ValidateReturnTransition(curStatus, targetStatus)` trước `UpdateReturnRequestState` trong `ApplyReturnShipmentUpdate` (`postgres_returns.go:975`).
