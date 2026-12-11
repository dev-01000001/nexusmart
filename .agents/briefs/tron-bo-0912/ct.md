# Swarm `ct` — chốt hợp đồng (proto + REST + event) cho đợt "trọn bộ" (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`, skill `add-rpc`, `add-event`. Bảng việc: `.runs/tron-bo-0912/uc-*.tsv` (cột "Việc cần làm").
Quyết định đã chốt: `_ledgers/2026-12-09-tron-bo/GOAL.md` mục "Quyết định manager tự chốt" — KHÔNG đọc/sửa `_ledgers/**`; nội dung cần thiết đã chép dưới đây.

## Vai trò
Bạn là swarm DUY NHẤT được sửa `proto/**`, `gen/go/**` (qua `make proto`), `docs/contracts.md`, `pkg/common/auth/auth.go` (danh sách RPC công khai
/ `internalRPCs`), `pkg/common/auth/capabilities.json`, `web/src/lib/admin-rbac.ts` (bản web của capabilities, có test đồng bộ),
`services/payment/src/auth.rs` (chỉ khối `SERVICE_METHOD_ALLOWLIST` / bảng capability theo RPC). Sau bạn, ~9 swarm triển khai song song CHỈ dựa vào
hợp đồng bạn viết. Vì vậy: KHÔNG cài đặt logic service, KHÔNG viết migration, KHÔNG sửa handler gateway/web. Chỉ hợp đồng + stub tối thiểu để build xanh.

## Build phải xanh sau khi đổi proto
Thêm RPC vào service ⇒ server Go sẽ thiếu method: các server đều nhúng `Unimplemented<Svc>Server` nên vẫn build; kiểm lại. Payment (Rust,
`tonic-build` trong `build.rs`) KHÔNG có mặc định: thêm RPC payment thì thêm stub trả `Status::unimplemented("…")` ở đúng chỗ impl trait
(`services/payment/src/grpc.rs`) — được sửa riêng phần stub này. Kiểm: `make proto`, `go build ./...` + `go vet` trong mọi module Go bị ảnh hưởng,
`cd services/payment && cargo check` (lệnh ngắn), `cd web && node --test src/lib/admin-rbac*.test.*` hoặc test đồng bộ capabilities hiện có,
`cd pkg/common && go test -count=1 ./auth/`.

## Hợp đồng cần thêm (tên RPC/field theo kiểu đặt tên sẵn có của từng proto; field mới dùng số thứ tự kế tiếp, không đổi số cũ)
Mỗi RPC: ghi vào `docs/contracts.md` (gRPC + route REST gateway + quyền + mã lỗi tiếng Anh dạng `SCREAMING_SNAKE` + câu tiếng Việt cho người dùng
theo `.agents/briefs/thuat-ngu-chuan/glossary.md`). Phân loại quyền ở `pkg/common/auth/auth.go` (công khai / user / internal + service được gọi).

### chat.v1 (S09, B21, B22, A05, AI12)
- `MessageKind`: thêm `MESSAGE_KIND_VOUCHER` (thân tin = mã voucher; metadata `voucher_id`, `code`, `title`, `discount_label`, `min_order_vnd`,
  `ends_at`). Người bán gửi; người mua bấm "Lưu" ở thẻ.
- `AutoReplyConfig`: thêm `repeated QuickReply quick_replies` (`id`, `title` ≤ 40 ký tự, `text` ≤ 1000), tối đa 20.
- `BlockBuyer`, `UnblockBuyer`, `ListBlockedBuyers` (người bán, shop lấy từ claims). Người mua bị chặn gửi tin ⇒ `BUYER_BLOCKED_BY_SHOP`.
- `GetShopResponseStats(shop_id)` công khai: `response_rate_pct` (int32 0–100), `avg_first_response_seconds` (int64), `window_days` (30),
  `conversations_considered` (int32). REST `GET /api/v1/shops/{id}/response-stats`.
- A05 `AdminListCaseMessages(return_id, page_token, page_size)`: admin có capability đổi trả/khiếu nại; chat tự xác minh qua order (gọi RPC
  admin đọc yêu cầu đổi trả bằng JWT người gọi) rằng yêu cầu đang mở và lấy `buyer_id`/`shop_id`, rồi trả tin của hội thoại người mua–gian hàng
  đó. Chỉ đọc. REST `GET /api/v1/admin/returns/{id}/conversation`; gateway ghi audit log mỗi lần đọc.
- AI12 `SupportListMessages(ticket_id, …)`, `SupportSendMessage(ticket_id, client_msg_id, kind, body)`: người gọi có capability hỗ trợ;
  chat xác minh qua assistant (RPC đọc phiếu bằng JWT người gọi) rằng phiếu đang mở, `assignee` = người gọi, và lấy `chat_conversation_id`.
  Tin có `sender_role = "support"`. REST `GET|POST /api/v1/admin/support/tickets/{id}/messages`.

### user.v1 (B21, B19, B11, SHIP01, S18)
- Theo dõi: `FollowShop`, `UnfollowShop`, `GetShopFollowState(shop_id)` → `following` (cho người gọi), `follower_count`. `PublicShop` thêm
  `follower_count`. REST `POST|DELETE /api/v1/shops/{id}/follow`, `GET /api/v1/shops/{id}/follow`.
- Chế độ nghỉ: `Shop`/`PublicShop` thêm `vacation_mode` (bool), `vacation_message` (≤ 200), `vacation_until` (timestamp, tuỳ chọn);
  `UpdateShopVacation` (người bán, shop từ claims). REST `PUT /api/v1/seller/shop/vacation`. Checkout của shop đang nghỉ bị từ chối
  `SHOP_ON_VACATION` (order sẽ kiểm — ghi rõ order lấy trạng thái nghỉ bằng RPC nào; nếu cần RPC nội bộ mới thì thêm + allowlist `order`).
- Ngày sinh: `User`/`UpdateProfileRequest` thêm `date_of_birth` (string `YYYY-MM-DD`, rỗng = không đặt; tuổi 13–120).
- Đổi mật khẩu giữ phiên hiện tại: `ChangePasswordRequest` thêm định danh phiên hiện tại (ví dụ `current_refresh_token` hoặc `session_id` —
  chọn theo cơ chế phiên đang có trong `services/user`, ghi lý do) để chỉ thu hồi các phiên khác.
- Google OAuth: `LoginWithGoogle(code, code_verifier, redirect_uri, nonce)` → cùng shape token như `Login`; `CreateLoginHandoff(target_host)` →
  `code` (một lần, 60 s, gắn host đích) và `RedeemLoginHandoff(code, host)` → token. REST `POST /api/v1/auth/google`,
  `POST /api/v1/auth/handoff`, `POST /api/v1/auth/handoff/redeem`. Lỗi: `OAUTH_DISABLED` (chưa cấu hình), `OAUTH_EMAIL_UNVERIFIED`,
  `ACCOUNT_LOCKED`, `HANDOFF_INVALID`.
- SHIP01: `UpdateAddressRequest` thêm `legacy_province_code`, `legacy_district_code`, `legacy_ward_code` (như `CreateAddressRequest`).
- S18: loại vi phạm `PRICE_INFLATION` (enum/chuỗi kind của `RecordShopViolation`); cho `promotion` gọi `RecordShopViolation` (internalRPCs).
- PAY02: payload event `user.phone_otp_requested` (hoặc tên đang dùng) thêm SĐT đích (chỉ consumer notification dùng; ghi rõ phải che khi log).

### order.v1 (B09, A05, A06, A07, A14, B22, B26, SHIP08)
- Đổi hàng: loại yêu cầu `REFUND` | `EXCHANGE` (enum mới, mặc định REFUND); `exchange_sku_id`; quyết định admin/seller thêm `EXCHANGE`;
  `replacement_order_id` trên yêu cầu. Luồng: seller/admin chấp nhận đổi ⇒ order tạo đơn thay thế 0 đồng cùng shop (giữ tồn SKU đổi), không hoàn
  tiền; hết hàng SKU đổi ⇒ `EXCHANGE_OUT_OF_STOCK` (gợi ý chuyển sang hoàn tiền).
- Ảnh bằng chứng riêng tư: yêu cầu đổi trả/khiếu nại thêm `repeated string evidence_keys` (khoá trong bucket riêng tư
  `evidence/<order_id>/<sha256>.<ext>`), giữ `evidence_urls` cũ để tương thích. REST (gateway, không qua proto):
  `POST /api/v1/orders/{id}/evidence` (người mua của đơn, multipart, JPEG/PNG/WebP ≤ 5 MiB, quota 10/phút + 30/ngày fail-closed) → `{key}`;
  `GET /api/v1/orders/{id}/evidence/{name}` (người mua của đơn, shop của đơn, admin có quyền đổi trả) → ảnh, `Cache-Control: private`.
- A14: `AdminListOrders` thêm lọc `amount_vnd` (khớp chính xác), `buyer_phone_suffix` (4–10 số cuối), `order_code_prefix`; kết quả có `payment_id`.
- A07: `GetFlashSaleOrderStats(flash_sale_id)` (admin): `orders_count`, `units_sold`, `gross_vnd`, `net_vnd` (trừ huỷ/hoàn), `unique_buyers`,
  `subsidy_vnd`. REST `GET /api/v1/admin/flash-sales/{id}/report` (gateway gộp với promotion).
- A06: báo cáo admin đọc bảng tổng hợp theo ngày khi khoảng > 90 ngày (cài ở order, hợp đồng REST cũ giữ nguyên; bỏ chặn 366 ngày, trần mới
  ghi trong contracts); thêm `product.v1.GetPlatformProductStats` (admin): `active_products`, `new_products_in_range`, `pending_moderation`.
- B22: RPC nội bộ `HasBuyerOrders(user_id, shop_id)` → `has_orders` (đơn không huỷ), allowlist `promotion`.
- B26: không đổi proto nếu không cần; ghi contracts: sửa địa chỉ khi `PENDING`; đơn trả trước tăng phí ⇒ trạng thái chờ trả thêm
  (`address_change_payment_id`, số tiền chênh) hoặc giữ địa chỉ cũ — chọn field tối thiểu, ghi rõ.
- SHIP08: order gọi payment ghi phí vận chuyển trả hàng (xem payment).

### promotion.v1 (B22, A07, B16, S18)
- Voucher thêm `new_user_only` (bool). Từ chối `VOUCHER_NEW_USER_ONLY` khi người mua đã có đơn ở shop.
- `GetFlashSaleCampaignReport(flash_sale_id)` (admin): suất, đã bán, theo SKU.
- B16 hàng đợi: `JoinFlashSaleQueue(flash_sale_id)` → `position`, `admission_token` (khi tới lượt), `retry_after_ms`;
  `GetFlashSaleQueueStatus`. Token ngắn hạn (≤ 120 s), một lần, gắn user + flash_sale_id; checkout có item flash sale đang bật hàng đợi phải kèm
  `admission_token` (field mới ở request checkout của order) — order xác minh bằng RPC nội bộ `ConsumeFlashSaleAdmission` (allowlist `order`).
  REST `POST /api/v1/flash-sales/{id}/queue`, `GET /api/v1/flash-sales/{id}/queue`. Gateway thêm rate limit riêng cho checkout có flash sale.
- S18: event/RPC để search nhận giá sau giảm của chương trình shop (chọn cách tối thiểu: event `promotion.shop_discount_changed` có danh sách
  `product_id` + giá sau giảm thấp nhất, hoặc search gọi RPC; ghi rõ).

### product.v1 (S13, A06)
- Import: `CreateProductImportJobRequest` thêm `mode` (`CREATE` mặc định | `UPSERT` theo `sku_code` trong shop); job thêm `updated_rows`.
- `GetPlatformProductStats` (trên).

### payment.v1 (A13, PAY03, PAY07, SHIP08)
- A13: cập nhật cấu hình phương thức nhận `map<string,string> credentials` CHỈ GHI; response KHÔNG BAO GIỜ trả khoá, chỉ
  `credential_previews` (ví dụ `••••1a2b`) + `credentials_updated_at`; quyền ghi theo capability thanh toán; ưu tiên: khoá trong DB (nếu có) thắng
  env; ghi audit. Mã hoá ở DB (payment sẽ cài).
- `GetReconciliationRunItems(run_id, page)` (admin đọc sổ). REST `GET /api/v1/admin/reconciliation/runs/{id}/items`.
- PAY07: không đổi proto nếu chỉ thêm provider vào job ngày; ghi contracts.
- SHIP08: RPC nội bộ `RecordReturnShippingFee(return_id, order_id, shop_id, fee_vnd, bearer)` idempotent theo `return_id`, allowlist `order`
  (thêm vào `SERVICE_METHOD_ALLOWLIST` Rust).

### shipping.v1 (B26, SHIP06)
- `UpdateShipment(shipment_id, new_address…)` nội bộ (allowlist `order`): thử API cập nhật của hãng; hãng không hỗ trợ ⇒ `UNSUPPORTED` để order
  huỷ + tạo lại.
- `UpdateShopShippingSettings` response thêm `repeated string warnings`, `repeated string disabled_carrier_codes`; request nhận địa chỉ kho
  (hoặc shipping tự lấy — chọn một, ghi rõ).

### notification.v1 (B23, B14)
- `GetPushConfig` → `vapid_public_key`, `enabled`; `RegisterPushSubscription(endpoint, p256dh, auth, user_agent)`,
  `UnregisterPushSubscription(endpoint)`. REST `GET /api/v1/notifications/push/config`, `POST|DELETE /api/v1/notifications/push/subscriptions`.

### assistant.v1 (AI11, AI12, AI13)
- AI11: `AdminListPolicyDocs`, `AdminUpsertPolicyDoc(slug, title, body_markdown)`, `AdminDeletePolicyDoc` (capability quản trị nội dung) — sửa
  xong RAG nạp lại ngay. REST `/api/v1/admin/assistant/policies`.
- AI12: RPC đọc phiếu cho chat xác minh (ví dụ `GetSupportTicket(ticket_id)` trả `status`, `assignee_id`, `chat_conversation_id`), event
  `assistant.handoff.created|assigned|closed` (outbox) cho notification.
- AI13: `AdminGetQualityStats(from, to)` → theo `prompt_version`/`model`: số phản hồi, tỷ lệ hữu ích, điểm eval mới nhất. REST
  `GET /api/v1/admin/assistant/quality-stats`.

## Kết quả
Báo cáo theo luật chung + bảng "RPC/route mới → service cài → service gọi → quyền" để manager chia việc. Không commit.
