# Swarm `be` — S04, A01, B01, PAY05

Đọc trước `.agents/briefs/hoan-thien-uc/common.md`.

**Được sửa**: `services/order/**`, `services/user/**`, `services/notification/**`, `services/payment/**`, `docs/contracts.md`.
**Cấm sửa**: `web/**`, `tests/**`, `tools/**`, `proto/**`, `gen/go/**`, `pkg/common/**`, `deploy/**`, các service khác.
Mục nào buộc phải đổi proto/pkg/common ⇒ DỪNG mục đó, báo manager.

## 1. UC-S04 — Người bán xác nhận đơn không phát event, người mua không được báo
- Hiện trạng: `services/order/internal/service/lifecycle.go:715-748` `SellerConfirmOrder` gọi `s.store.TransitionOrderStatus` với
  `store.SingleOrderTransitionParams` KHÔNG có `OutboxEvents`/`BuildOutboxFn` (`services/order/internal/store/store.go:814-835`) ⇒ chuyển
  CONFIRMED→PREPARING không có event; notification (`services/notification/internal/service/notification.go`, các `case "order.*"` từ dòng ~911)
  không có nhánh cho bước này.
- Cần: subject mới `order.preparing`, phát qua outbox TRONG CÙNG transaction chuyển trạng thái, theo mẫu `BuildOutboxFn` của nhánh huỷ
  (`lifecycle.go:436-456`). Payload theo đúng hình payload `order.confirmed` hiện có (order_id, order_code, buyer_id, shop_id,
  storefront_shop_id, … — đọc struct trong `services/order/internal/events`), không bịa trường. Gọi lặp (idempotent, đơn đã PREPARING) KHÔNG
  phát event lần hai — đọc `TransitionOrderStatus` xem nhánh không đổi trạng thái có gọi `BuildOutboxFn` không.
- Notification: thêm `case "order.preparing"` báo người mua theo đúng kênh mà `order.shipped` đang dùng (in-app; email chỉ khi `order.shipped`
  gửi email), chữ: "Người bán đang chuẩn bị đơn hàng <mã đơn>" (khớp nhãn PREPARING = "Đang chuẩn bị" ở `web/src/lib/format.ts:352`).
  Idempotent theo `event_id` như các nhánh khác. Consumer đã nghe mọi subject trên stream `NEXUSMART` — kiểm lại, không cần đổi cấu hình stream.
- Cập nhật bảng event NATS ở `docs/contracts.md` (subject, nguồn, payload, consumer).
- Test: order — `SellerConfirmOrder` ghi đúng 1 outbox `order.preparing`, gọi lại không ghi thêm (theo mẫu test outbox có sẵn của order; cần DB thì
  theo mẫu skip `TEST_*_DB_URL`). Notification — unit cho nhánh mới (người nhận là buyer_id, đúng chữ, không gửi lặp với cùng event_id).

## 2. UC-A01 — `user.shop_reviewed` phát ngoài outbox, dễ mất thông báo
- Hiện trạng: `services/user/internal/service/server.go:1655-1665` gọi `s.pub.PublishShopReviewed` SAU khi `WithTx` commit, lỗi chỉ log ⇒ NATS
  gián đoạn là người bán mất thông báo duyệt/từ chối gian hàng. Trái AGENTS.md mục 4 (user phát event qua `outbox_events`).
- Cần: ghi outbox `user.shop_reviewed` TRONG transaction duyệt, theo mẫu `q.InsertOutboxEvent` ở `services/user/internal/service/governance.go:1084`
  và `:1156-1173` (`outboxTraceFromContext`). Giữ nguyên subject và payload `events.ShopReviewedPayload` để consumer notification không phải đổi;
  kiểm envelope relay outbox (`services/user/internal/events/outbox.go`) có cùng dạng với envelope `NATSPublisher.publish`
  (`publisher.go:154-179`: event_id, event_type, trace_id, occurred_at, payload) — khác thì báo, đừng sửa consumer cho khớp bừa.
  Bỏ `PublishShopReviewed` khỏi interface `Publisher` nếu không còn ai gọi (sửa fake trong test tương ứng).
- KHÔNG chuyển các event mang OTP (`user.registered`, `password_reset_requested`, `shop_bank_account_otp`, `phone_otp_requested`) vào outbox:
  OTP là dữ liệu tạm, không được nằm lâu trong `user_db`; các luồng đó trả lỗi khi publish hỏng và có gửi lại OTP.
- Cập nhật `docs/contracts.md` (ghi `user.shop_reviewed` đi qua outbox).
- Test: duyệt shop ghi đúng 1 outbox `user.shop_reviewed` cùng transaction; transaction lỗi thì không có dòng outbox (theo mẫu test outbox của
  `user`, skip khi thiếu DB); unit với fake publisher: review không còn publish trực tiếp.

## 3. UC-B01 — Đăng ký không kiểm định dạng SĐT
- Hiện trạng: `services/user/internal/service/server.go:274-` `Register` nhận SĐT tuỳ chọn nhưng không gọi `isValidVNPhone`
  (`helpers.go:72-81`, regex `^(?:0|\+?84)(?:[35789]\d{8}|2\d{9})$` sau `normalizeVNPhone`) ⇒ lưu được SĐT rác.
- Quyết định manager: SĐT VẪN tuỳ chọn khi đăng ký (bắt buộc ở bước COD/xác minh như hiện nay). Có nhập (khác rỗng sau normalize) mà sai định
  dạng ⇒ `InvalidArgument` với thông điệp theo đúng kiểu các lỗi validate khác của `Register`; kiểm `web/src/lib/server/error-map.ts` đã ánh xạ
  thông điệp đó sang tiếng Việt chưa — chưa có thì ghi vào báo cáo (swarm web-site sửa), đừng sửa web. Lưu dạng chuẩn hoá giống các chỗ khác
  đang lưu SĐT (đọc migration `0011_phone_canonical_verified_unique.sql` và `UpdateProfile`/xác minh SĐT để làm cùng một cách).
- Test: unit `Register` — SĐT sai ⇒ InvalidArgument, không tạo user; SĐT hợp lệ có dấu cách/chấm ⇒ thành công; rỗng ⇒ thành công.

## 4. UC-PAY05 — Duyệt/từ chối rút tiền không báo người bán
- Hiện trạng: `services/payment/src/service.rs:5141-5250` `decide_seller_payout` không phát event; notification chưa có nhánh payout.
- Cần: outbox event `payment.payout_decided` trong CÙNG transaction quyết định, theo mẫu outbox có sẵn của payment (skill `add-event`).
  Payload: `payout_id, shop_id, decision (APPROVED|REJECTED), amount_vnd, reason, decided_at` (tên trường theo cột thật trong bảng payout;
  không đưa số tài khoản ngân hàng). Quyết định lặp/không hợp lệ không phát thêm event.
- Notification: nhánh `payment.payout_decided` báo chủ shop. Tìm người nhận theo đúng cách notification đang báo người bán cho event đơn hàng
  (đọc nhánh `order.created`/`order.confirmed` xem lấy chủ shop từ đâu); chữ: "Yêu cầu rút tiền <số tiền> đã được duyệt" /
  "Yêu cầu rút tiền <số tiền> bị từ chối: <lý do>" (theo glossary). Idempotent theo event_id.
- Cập nhật `docs/contracts.md`.
- Test: payment integration theo mẫu `services/payment/tests/` (skip khi thiếu `TEST_PAYMENT_DB_URL`): duyệt ⇒ đúng 1 outbox, từ chối ⇒ đúng 1,
  quyết định lại ⇒ không thêm. Notification unit cho nhánh mới.
- Rust trên máy này tốn RAM/đĩa: chỉ chạy tại chỗ `cd services/payment && cargo fmt --all -- --check`; build/test/clippy chạy trên Mac:
  `nm-mac sh 'cd services/payment && cargo test <tên test> && cargo clippy --all-targets -- -D warnings'` (lệnh này chỉ rsync code rồi chạy cargo,
  không đụng stack compose). Quá 2 phút thì chỉ chạy `cargo test <tên>` và ghi rõ trong báo cáo.

## Lệnh kiểm phải xanh trước khi báo xong (dán phần cuối output)
- Mỗi module Go đã sửa: `cd services/<svc> && gofmt -l <file đã sửa> && go build ./... && go vet ./internal/... && go test -count=1 ./internal/<gói đã sửa>/`
  (order, user, notification).
- payment: lệnh ở mục 4.
Manager chạy sau: `make lint`, `make test`, `nm-mac test-db`, rebuild image, e2e.
