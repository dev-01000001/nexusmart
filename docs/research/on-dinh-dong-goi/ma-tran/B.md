# Ma trận luồng Use Case nhóm UC-B (Người mua)

Nguồn đối chiếu: `docs/spec.md` (dòng 74–100), `docs/contracts.md`, `web/src/app/**`, `services/**`, `proto/nexusmart/*/v1/*.proto`, `tests/e2e/*.go`, `tests/e2e-web/*.test.mjs`.

> Lưu ý kiến trúc chung: hệ thống đã bỏ sàn chung (`MARKETPLACE` trên web), toàn bộ mua sắm người mua diễn ra trên website cửa hàng độc lập `/s/[host]` (BFF ép `sales_channel = "STOREFRONT"` và `storefront_shop_id` theo `Host`); host gốc chỉ phục vụ giới thiệu nền tảng, danh sách cửa hàng, xác thực, Kênh Người Bán và Trang quản trị (`web/CLAUDE.md:5-12`).

---

## UC-B01 Đăng ký tài khoản
- Vai trò: Người mua
- Các bước trên UI: `/register` (`web/src/app/(shop)/register/page.tsx`) hoặc `/s/[host]/register` (`web/src/app/(site)/s/[host]/register/page.tsx`) qua `AuthForms.tsx` — nhập họ tên, email, SĐT (tuỳ chọn), mật khẩu → gửi đăng ký → nhập OTP 6 số (có nút gửi lại kèm đếm ngược cooldown `web/src/features/account/AuthForms.tsx:696-717`) → kích hoạt tài khoản.
- BFF + Gateway REST:
  - `POST /api/auth/register` → `POST /api/v1/auth/register` (`services/gateway/internal/router/router.go:216`)
  - `POST /api/auth/verify-otp` → `POST /api/v1/auth/verify-otp` (`services/gateway/internal/router/router.go:217`)
  - `POST /api/auth/resend-otp` → `POST /api/v1/auth/resend-otp` (`services/gateway/internal/router/router.go:218`)
- RPC: `UserService.Register`, `UserService.VerifyOTP`, `UserService.ResendOTP` (`proto/nexusmart/user/v1/user.proto:1277-1279`; đều thuộc `publicRPCs`, không dùng token service, `pkg/common/auth/auth.go:276-278`).
- Event NATS: `user.registered` — `user` **publish thẳng** qua `NATSPublisher.PublishUserRegistered` (`services/user/internal/service/server.go:438,551`, `services/user/internal/events/publisher.go:208-210`, không qua `outbox_events`; có rollback pending user/OTP nếu publish lỗi); `notification` tiêu thụ (gửi email OTP + thông báo chào mừng khi `is_resend=false`, `services/notification/internal/service/notification.go`).
- Test phủ:
  - `tests/e2e/22_account_security_test.go:TestUserW2AAccountSecurity` (AntiEnumeration, verify-otp, resend-otp), `tests/e2e/42_shipping_cod_w3b_test.go:TestE2E_W3B_PhoneOTPVerificationAndSecurity` (register + verify-otp), cùng helper `tests/e2e/fixtures_test.go:318-340`.
  - `tests/e2e-web/02_site_commerce.test.mjs:registers buyer + Mailpit OTP -> logs in on site A with HttpOnly host-only cookies and no token leak`.
- Mức hiện thực: Đủ (đầy đủ kiểm tra định dạng/duy nhất email & SĐT, thu hồi signup pending quá hạn `server.go:357-397`, OTP 10 phút, tối đa 3 lần gửi lại `server.go:83-85`, báo lỗi trùng email gợi ý đăng nhập `web/src/lib/server/error-map.ts:275-276`).
- Nghi lỗi: không tìm thấy.

---

## UC-B02 Đăng nhập
- Vai trò: Người mua, Người bán, Admin
- Các bước trên UI: `/login` (`web/src/app/(shop)/login/page.tsx`) hoặc `/s/[host]/login` (`web/src/app/(site)/s/[host]/login/page.tsx`) qua `AuthForms.tsx` — nhập email + mật khẩu → xác thực → đặt cookie `HttpOnly` host-only (`nm_at`/`nm_rt`) → điều hướng theo vai trò (`resolvePostLoginPath` trong `web/src/features/account/authRedirect.ts`).
- BFF + Gateway REST:
  - `POST /api/auth/login` → `POST /api/v1/auth/login` (`router.go:219`)
  - `POST /api/auth/refresh` → `POST /api/v1/auth/refresh` (`router.go:220`, xoay vòng refresh token + phát hiện replay thu hồi family)
  - `POST /api/auth/logout` → `POST /api/v1/auth/logout` (`router.go:304`)
- RPC: `UserService.Login`, `UserService.RefreshToken` (`publicRPCs`, `auth.go:281,284`), `UserService.Logout` (JWT end-user, `auth.go:52`). Không dùng token service.
- Event NATS: Không có (ghi hoạt động vào `user_activities` trong DB `user_db`, `services/user/internal/service/server.go:839-865,921-925`).
- Test phủ:
  - `tests/e2e/22_account_security_test.go:TestUserW2AAccountSecurity` (`LockRevokesTokenAndLoginShowsReason`, `ConcurrentLoginRefreshVsLockAndReset`), `tests/e2e/23_gateway_w2_test.go:TestE2E_GatewayW2SecurityAndRoutes`, `tests/e2e/11_grpc_trust_b1_test.go:TestE2E_JWT_EdDSA_RejectsHS256AndWrongKey`.
  - `tests/e2e-web/02_site_commerce.test.mjs:registers buyer + Mailpit OTP -> logs in on site A with HttpOnly host-only cookies and no token leak`, `tests/e2e-web/02_site_commerce.test.mjs:refresh rotation is independent per host and logout revokes only that host's session`, `tests/e2e-web/12_security_rbac_pages.test.mjs:4. Refresh token rotation, 5s grace window, replay family revocation, concurrent dedup & logout invalidation`, `tests/e2e-web/13_audit_fixes.test.mjs:5c: Login returns canonical user roles on root/site and enforces host-consistent auth redirects`, `tests/e2e-web/01_root_platform.test.mjs:RBAC on root: anonymous redirected to /login; buyer, seller, admin only reach their own area`.
- Mức hiện thực: Đủ (JWT EdDSA 15 phút + refresh token xoay vòng `server.go:74-79,898-920`, khoá tạm 15 phút sau 5 lần sai `server.go:95-100,804-847`, tài khoản bị khoá trả lý do + hướng dẫn liên hệ `server.go:859`, `error-map.ts:253-264`).
- Nghi lỗi: không tìm thấy.

---

## UC-B03 Tìm kiếm và lọc sản phẩm
- Vai trò: Người mua (không cần đăng nhập)
- Các bước trên UI: `/s/[host]/search` (`web/src/app/(site)/s/[host]/search/page.tsx` → `SiteSearchResults.tsx`) và ô tìm kiếm `SiteSearchBar.tsx` — nhập từ khoá, lọc theo danh mục, khoảng giá, đánh giá tối thiểu (`min_rating_x100`), còn hàng, sắp xếp (`relevance`, `price_asc`, `price_desc`, `newest`, `rating_desc`), phân trang; khi 0 kết quả hiển thị `did_you_mean` và sản phẩm phổ biến của cửa hàng.
- BFF + Gateway REST:
  - `GET /api/search` (`web/src/app/api/search/route.ts`, khoá `shop_id` theo host) → `GET /api/v1/search` (`router.go:287`, optional-auth).
- RPC: `SearchService.SearchProducts` (`publicRPCs`, `auth.go:311`); khi `search` lỗi/timeout (`SEARCH_FALLBACK_TIMEOUT_MS`), Gateway tự fallback gọi `ProductService.ListProducts` (+ `ProductService.ListCategories`, `UserService.GetShop` nếu lọc slug — đều `publicRPCs`, strip JWT, `handlers_search.go:399-531`). Không dùng token service ở luồng đọc; `search` dùng token service gọi `ProductService.ListProductsForIndex` và `UserService.GetShopInternal` khi reindex/sync (`auth.go:50,114`).
- Event NATS: đồng bộ index qua `product.upserted`, `product.deleted`, `product.category_updated` (`product` outbox → `search`), `promotion.shop_discount_changed` (`promotion` outbox → `search`), `user.shop_reviewed`, `user.shop_status_changed` (`user` outbox → `search`) (`docs/contracts.md:824-839`).
- Test phủ:
  - `tests/e2e/16_search_test.go:TestE2E_Search_VietnameseIndexingFiltersFacetsAndSuggest`, `tests/e2e/18_product_rules_test.go:TestE2E_ProductRules_AccentSearchStockSyncReactivateAndGuards`, `tests/e2e/47_search_b1_w3b3_test.go:TestE2E_W3B3_B1_VietnameseTypoSynonymsHybridRRFAndSort`, `tests/e2e/47_search_b1_w3b3_test.go:TestE2E_W3B3_B1_SuspendedShopVisibility`, `tests/e2e/47_search_b1_w3b3_test.go:TestE2E_W3B3_B1_ManualFault_SearchStoppedFallback`, `tests/e2e/54_dem0812_be_features_test.go:TestE2E_Dem0812_ProductsMinRatingFilterAndRatingDescSort`.
  - `tests/e2e-web/06_search_chat_assistant.test.mjs:a) Site host search (bach-dang) scopes strictly to shopId, matches accented & unaccented queries, SSR /search 200, root host 404`, `tests/e2e-web/22_search_b1.test.mjs:1. Root host retires /danh-muc, /search, /api/search*; site host serves /search, /api/search, /api/search/suggest, guest /api/search/history & static asset`, `tests/e2e-web/22_search_b1.test.mjs:2. Site BFF search history & Gateway B1 Search contract: Vietnamese folding, typo/synonym, price/sort/in_stock filters, suggest, history & admin reindex RBAC`.
- Mức hiện thực: Đủ (dùng Meilisearch + pgvector thay Elasticsearch theo `docs/spec.md:172` và ADR-0004; trên web phạm vi cô lập theo từng website cửa hàng).
- Nghi lỗi: `services/gateway/internal/router/handlers_search.go:466-511` — khi fallback về `ProductService.ListProducts`, `fallbackSearchProducts` bỏ qua `sort_by=rating_desc` (chỉ chuyển `price_asc`/`price_desc`/`newest`) và không truyền `min_rating_x100` vào `ProductService.ListProductsRequest.MinRatingX100` (dù `proto/nexusmart/product/v1/product.proto:239` đã có), mà lọc `min_rating_x100` sau phân trang tại dòng 497–500 nên có thể trả về trang bị thiếu mục hoặc rỗng.

---

## UC-B04 Xem chi tiết sản phẩm
- Vai trò: Người mua
- Các bước trên UI: `/s/[host]/products/[slug]` (`web/src/app/(site)/s/[host]/products/[slug]/page.tsx` → `SitePdpView.tsx`; URL cũ `/san-pham/[slug]` chuyển hướng 308 sang site cửa hàng `web/src/app/(shop)/(public)/san-pham/[slug]/route.ts`) — xem ảnh, giá (kèm giá flash sale / giảm giá cửa hàng), chọn biến thể SKU, tồn kho, thông tin gian hàng, ước tính phí vận chuyển, lưu voucher, đọc đánh giá & bản tóm tắt đánh giá AI (`ProductReviewSummary`, `SitePdpView.tsx:1070`), xem sản phẩm liên quan; nếu sản phẩm ngừng kinh doanh vẫn trả 200 `noindex` kèm thông báo và gợi ý sản phẩm cùng cửa hàng (`page.tsx:64-115`).
- BFF + Gateway REST:
  - SSR gọi Gateway: `GET /api/v1/products/slug/{slug}` (`router.go:237`), `GET /api/v1/products/{id}` (`router.go:238`), `GET /api/v1/products` (`router.go:236`), `GET /api/v1/flash-sales` (`router.go:294`), `GET /api/v1/shop-discounts/active` (`router.go:296`), `GET /api/v1/vouchers` (`router.go:283`).
  - Client BFF: `GET /api/products/[id]/reviews` → `GET /api/v1/products/{id}/reviews` (`router.go:239`); `GET /api/products/[id]/review-summary` → `GET /api/v1/products/{id}/review-summary` (`handlers_assistant.go:151`).
- RPC: `ProductService.GetProduct`, `ProductService.ListProducts`, `ProductService.ListProductReviews`, `AssistantService.GetReviewSummary`, `PromotionService.ListActiveFlashSales`, `PromotionService.ListActiveShopDiscounts` (đều `publicRPCs`, `auth.go:295-316`, không dùng token service).
- Event NATS: Không phát event khi xem; bản tóm tắt đánh giá AI cập nhật nền từ `review.created` (`product` outbox → `assistant` durable `assistant-review-summarizer`, `services/assistant/internal/consumer/nats.go:177`).
- Test phủ:
  - `tests/e2e/41_reviews_moderation_w3b_test.go:TestE2E_W3B_DiscontinuedProductStub`, `tests/e2e/41_reviews_moderation_w3b_test.go:TestE2E_W3B_ProductReviewsAndPrivacy`, `tests/e2e/18_assistant_test.go:TestE2E_Assistant_SSERAGToolsHandoffSellerAndGuardrails` (review summary), `tests/e2e/35_product_w3a_test.go:TestE2E_ProductW3A_HiddenSKURedactionAndListProductsBySKUIDs`.
  - `tests/e2e-web/17_w3b_reviews_moderation.test.mjs:E4/E5: Discontinued product on site shows 200 noindex notice and stays removable (unavailable=true) in cart`, `tests/e2e-web/17_w3b_reviews_moderation.test.mjs:E6 & E6-bis: Verified COMPLETED review on site (premature 409, http:// 400, BLOCK keyword 400, 201, duplicate 409, public list & PDP SSR)`, `tests/e2e-web/06_search_chat_assistant.test.mjs:c) Site host assistant (bach-dang): SSE streaming, review-summary, authenticated handoff, root host 404 & CSRF 403`, `tests/e2e-web/03_isolation_and_security.test.mjs:all 4 seeded sites render distinct themes, isolate products/vouchers, and return 404 on cross-shop PDP`.
- Mức hiện thực: Đủ (lưu ý: sản phẩm gợi ý liên quan trên PDP lấy theo cùng cửa hàng/danh mục từ `ProductService.ListProducts`, không gọi `SearchService.SimilarProducts` bằng vector).
- Nghi lỗi: không tìm thấy.

---

## UC-B05 Quản lý giỏ hàng
- Vai trò: Người mua
- Các bước trên UI: thêm vào giỏ ở `/s/[host]/products/[slug]`, quản lý giỏ tại `/s/[host]/cart` (`web/src/app/(site)/s/[host]/cart/page.tsx` → `CartClient.tsx`) — đổi số lượng, chọn/bỏ chọn từng SKU để checkout, xoá mục, xem tạm tính, cảnh báo số lượng bị giới hạn theo tồn kho (`clamped_to_stock`), đánh dấu đổi giá (`price_changed`) và nhãn SKU không còn khả dụng (`unavailable`).
- BFF + Gateway REST:
  - `GET /api/cart`, `DELETE /api/cart` → `GET/DELETE /api/v1/cart` (`router.go:340,345`)
  - `POST /api/cart/items` → `POST /api/v1/cart/items` (`router.go:341`)
  - `PATCH|PUT|DELETE /api/cart/items/[skuId]` → `PATCH|DELETE /api/v1/cart/items/{sku_id}` (`router.go:342,344`)
  - `PATCH /api/cart/selection` → `PATCH /api/v1/cart/selection` (`router.go:343`)
- RPC: `CartService.GetCart`, `CartService.AddItem`, `CartService.UpdateItemQty`, `CartService.RemoveItem`, `CartService.ClearItems`, `CartService.SetItemsSelected` (yêu cầu JWT end-user, không dùng token service, `auth.go:145-150`); nội bộ `cart` gọi `ProductService.GetSKUsBatch` và `UserService.GetShop` (`publicRPCs`, `services/cart/internal/server/server.go:384-456`).
- Event NATS: Không có (lưu giỏ trong Redis bằng Lua script nguyên tử `services/cart/internal/store/redis_store.go:42-158`).
- Test phủ:
  - `tests/e2e/41_reviews_moderation_w3b_test.go:TestE2E_W3B_CartUnavailableAndCheckoutBlock`, `tests/e2e/02_cod_checkout_test.go:TestE2E_MultiShopCheckout_COD`, `tests/e2e/03_vietqr_checkout_test.go:TestE2E_MultiShopCheckout_VietQRMock`, `tests/e2e/36_order_w3a_test.go:TestE2E_OrderWave3a`.
  - `tests/e2e-web/02_site_commerce.test.mjs:adds site A SKU to cart, applies site A SHOP voucher, places COD order -> STOREFRONT for shop A`, `tests/e2e-web/03_isolation_and_security.test.mjs:site A rejects site B SKUs and site B / platform vouchers; carts stay isolated per site`, `tests/e2e-web/17_w3b_reviews_moderation.test.mjs:E4/E5: Discontinued product on site shows 200 noindex notice and stays removable (unavailable=true) in cart`.
- Mức hiện thực: Đủ (có kiểm tra tồn kho + giới hạn ở mức tồn qua Lua `clamped_to_stock` `server.go:108-130,172-194`, đánh dấu `price_changed` so với `AddedPriceVND` `server.go:546`, nhóm tạm tính theo từng gian hàng `buildCart`).
- Nghi lỗi: không tìm thấy.

---

## UC-B06 Đặt hàng (checkout)
- Vai trò: Người mua
- Các bước trên UI: `/s/[host]/checkout` (`web/src/app/(site)/s/[host]/checkout/page.tsx`) — chọn/tạo địa chỉ giao 2 cấp (34 tỉnh / 3.321 phường), chọn đơn vị vận chuyển & xem phí, chọn voucher cửa hàng, chọn phương thức thanh toán (COD, VietQR hoặc ZaloPay), bấm đặt hàng (gửi `Idempotency-Key`); COD chuyển tới `/s/[host]/orders/[id]`, online chuyển tới `/s/[host]/checkout/pending/[id]`.
- BFF + Gateway REST:
  - `GET/POST /api/checkout/addresses` → `GET/POST /api/v1/users/me/addresses` (`router.go:323-324`)
  - `GET /api/checkout/locations` → `GET /api/v1/shipping/provinces`, `/provinces/{code}/wards` (`router.go:249-250`)
  - `POST /api/checkout/shipping-quote` → `POST /api/v1/shipping/calculate-fee` (`router.go:258`)
  - `GET /api/payment-methods` → `GET /api/v1/payment-methods` (`router.go:284`)
  - `POST /api/checkout` → `POST /api/v1/checkout` (`router.go:358`)
- RPC: `OrderService.CreateCheckout` (JWT end-user, `auth.go:180`). Trong saga (`services/order/internal/service/checkout.go`), `order` gọi:
  - JWT người mua: `CartService.GetCart`, `CartService.ClearItems`, `UserService.ValidateUser`, `ProductService.ReserveStock` (`auth.go:125`), `ShippingService.CalculateFee`, `ProductService.GetSKUsBatch`, `PromotionService.ListActiveFlashSales`, `PromotionService.ListActiveShopDiscounts`.
  - **Token service (`order-service`)**: `UserService.GetAddress` (`auth.go:45`), `UserService.GetShopInternal` (`auth.go:50`), `ProductService.ReleaseStock` / `ConfirmStock` (`auth.go:110-111`), `PromotionService.ReservePromotion` / `ReleasePromotion` / `ConsumeFlashSaleAdmission` (`auth.go:152-155`), `PaymentService.GetPaymentMethodConfigs` / `GetFeeConfig` / `CreatePayment` (`services/payment/src/auth.rs:88-93`).
- Event NATS: `order.created`, `order.confirmed` (với COD) — `order` phát qua `outbox_events` → `notification` tiêu thụ (`docs/contracts.md:840-841`).
- Test phủ:
  - `tests/e2e/02_cod_checkout_test.go:TestE2E_MultiShopCheckout_COD`, `tests/e2e/03_vietqr_checkout_test.go:TestE2E_MultiShopCheckout_VietQRMock`, `tests/e2e/04_order_idempotency_test.go:TestE2E_OrderIdempotency`, `tests/e2e/07_saga_compensation_test.go:TestE2E_PaymentFailed_SagaCompensation`, `tests/e2e/09_sales_channel_test.go:TestE2E_SalesChannel`, `tests/e2e/09_sales_channel_test.go:TestE2E_CheckoutSalesChannel_GatewayDefaultsAndValidation`, `tests/e2e/42_shipping_cod_w3b_test.go:TestE2E_W3B_CODEligibilityGatesAndRejectionRate`.
  - `tests/e2e-web/02_site_commerce.test.mjs:adds site A SKU to cart, applies site A SHOP voucher, places COD order -> STOREFRONT for shop A`, `tests/e2e-web/09_cod_checkout.test.mjs:completes single-shop COD checkout on site host with SHOP voucher and persists order detail & SSR`, `tests/e2e-web/11_idempotency.test.mjs:replaying the same Idempotency-Key returns 200 idempotent_replay=true and creates strictly 1 order`, `tests/e2e-web/16_w3a_storefront_security.test.mjs:D11 & P2-6: Pre-persist validation retry reuses Idempotency-Key; payload mismatch -> 409 IDEMPOTENCY_KEY_CONFLICT; cancelled order replay safe`, `tests/e2e-web/18_w3b_a5_cod_shipping.test.mjs:E19: Unverified phone blocks COD with 409 COD_PHONE_NOT_VERIFIED; phone OTP via Mailpit unlocks COD`.
- Mức hiện thực: Một phần — phần lớn luồng saga, idempotency, tách đơn theo shop (kênh `MARKETPLACE`), giữ tồn kho optimistic locking và xoá giỏ đã đủ; nhưng: (1) phương thức thanh toán là COD, VietQR và ZaloPay (không tích hợp VNPay, MoMo như dòng UC-B06 `docs/spec.md:79`, phù hợp mục `# Phạm vi`/`# Tích hợp`); (2) khi voucher không hợp lệ lúc đặt, hệ thống báo lỗi huỷ checkout thay vì tự bỏ voucher và tính lại.
- Nghi lỗi: `services/order/internal/service/checkout.go:452-456` — khi `PromotionService.ReservePromotion` thất bại (ví dụ voucher không hợp lệ hoặc hết lượt), `CreateCheckout` gọi `compensateBeforePersistAndFail` và trả lỗi ngay thay vì bỏ voucher và tính lại tổng tiền như Luồng ngoại lệ UC-B06 (`docs/spec.md:79`).

---

## UC-B07 Thanh toán online
- Vai trò: Người mua; cổng thanh toán (VietQR qua payOS/SePay/mock, ZaloPay sandbox/mock)
- Các bước trên UI: `/s/[host]/checkout/pending/[id]` (`web/src/app/(site)/s/[host]/checkout/pending/[id]/page.tsx`) — hiển thị mã QR VietQR / nút chuyển cổng ZaloPay (hoặc trang giả lập `/s/[host]/checkout/mock-zalopay` khi chạy mock), đếm ngược hạn thanh toán, lắng nghe SSE trạng thái thanh toán theo thời gian thực → tự chuyển tới chi tiết đơn khi `payment.succeeded`.
- BFF + Gateway REST:
  - `GET /api/payments/[id]` → `GET /api/v1/payments/{id}` (`router.go:377`)
  - `GET /api/payments/[id]/events` (SSE) → `GET /api/v1/payments/{id}/events` (`router.go:138`, proxy thẳng sang `payment` sau khi kiểm tra quyền sở hữu qua `GetPayment`)
  - Webhooks (Gateway proxy thẳng, không JWT): `POST /webhooks/payment`, `POST /webhooks/vietqr`, `POST /webhooks/zalopay` (`router.go:190-192` → `services/payment/src/http.rs:77-79`).
- RPC: `PaymentService.GetPayment` (JWT end-user hoặc token service `order-service`, `services/payment/src/auth.rs:89`); `PaymentService.CreatePayment` (token service `order-service`, `auth.rs:88`); `OrderService.MarkPaymentResult` (token service `payment-service`, `pkg/common/auth/auth.go:178`).
- Event NATS:
  - `payment.succeeded`, `payment.failed`, `payment.expired` — `payment` phát qua `outbox_events` (`services/payment/src/service.rs`, `workers.rs`) → `order` (chuyển đơn `CONFIRMED` hoặc huỷ đơn trả tồn kho + giải phóng KM) và `notification` tiêu thụ.
  - `order.confirmed` / `order.cancelled` — `order` phát qua `outbox_events` → `notification` (và `shipping`, `payment` cho `order.cancelled`).
- Test phủ:
  - `tests/e2e/03_vietqr_checkout_test.go:TestE2E_MultiShopCheckout_VietQRMock`, `tests/e2e/05_webhook_security_test.go:TestE2E_PaymentWebhookIdempotencyAndSecurity`, `tests/e2e/07_saga_compensation_test.go:TestE2E_PaymentFailed_SagaCompensation`, `tests/e2e/10_payment_sse_auth_test.go:TestE2E_PaymentSSEAuthAndOwnership`, `tests/e2e/44_zalopay_payment_w3b2_test.go:TestE2E_W3B2_A6_ZaloPayAndPaymentMethods`, `tests/e2e/13_payment_money_test.go:TestE2E_PaymentMoney_R1_And_LatePayment`, `tests/e2e/08_ledger_test.go:TestE2E_LedgerAlwaysBalanced`.
  - `tests/e2e-web/10_vietqr_checkout.test.mjs:places VietQR order on site host, renders /checkout/pending/[id], settles via signed webhook -> SUCCEEDED & CONFIRMED`, `tests/e2e-web/02_site_commerce.test.mjs:completes VietQR mock + HMAC webhook flow on site A -> payment SUCCEEDED & order PAID / CONFIRMED`, `tests/e2e-web/19_w3b2_zalopay_config.test.mjs:2. [A6/F1/F2/F3] ZaloPay checkout on site, pay_url allowlist, /checkout/mock-zalopay notice & ZALOPAY->VIETQR->COD switch`.
- Mức hiện thực: Đủ (đầy đủ tạo link/QR, kiểm tra chữ ký HMAC-SHA256 thời gian hằng + chống replay `X-Timestamp <= 300s` + idempotent `provider_tx_id`, watchdog hết hạn 15 phút huỷ đơn & trả tồn kho, sổ cái ghi kép; dùng VietQR + ZaloPay thay VNPay/MoMo đúng theo bảng `# Phạm vi`/`# Tích hợp` trong `docs/spec.md:27,151-155`).
- Nghi lỗi: không tìm thấy.

---

## UC-B08 Theo dõi đơn hàng
- Vai trò: Người mua (và tra cứu khách bằng mã đơn + SĐT)
- Các bước trên UI:
  - `/s/[host]/orders` (`web/src/app/(site)/s/[host]/orders/page.tsx` → `OrdersClientView.tsx`) — lọc danh sách đơn theo trạng thái, phân trang.
  - `/s/[host]/orders/[id]` (`web/src/app/(site)/s/[host]/orders/[id]/page.tsx` → `OrderDetailClientView.tsx`) — xem chi tiết đơn, vận đơn, timeline trạng thái, yêu cầu giao lại khi giao thất bại.
  - `/s/[host]/track-order` (`web/src/app/(site)/s/[host]/track-order/page.tsx`) — tra cứu nhanh đơn hàng không cần đăng nhập bằng mã đơn + 4 số cuối SĐT.
- BFF + Gateway REST:
  - `GET /api/orders` → `GET /api/v1/orders` (`router.go:359`)
  - `GET /api/orders/[id]` → `GET /api/v1/orders/{id}` (`router.go:360`) + `GET /api/v1/orders/{id}/timeline` (`router.go:362`)
  - `GET /api/shipping/shipments/[id]` → `GET /api/v1/shipping/shipments/{order_id}` (`router.go:383`)
  - `POST /api/orders/[id]/redelivery` → `POST /api/v1/orders/{id}/redelivery` (`router.go:405`)
  - `POST /api/orders/lookup` → `POST /api/v1/orders/lookup` (`router.go:274`)
- RPC: `OrderService.ListOrders`, `OrderService.GetOrder`, `OrderService.GetOrderTimeline`, `ShippingService.RequestRedelivery` (JWT end-user, `auth.go:181-182,188,216`); `ShippingService.GetShipment` (JWT end-user hoặc token service `order-service`, `auth.go:210`); `OrderService.LookupOrder` (`publicRPCs`, `auth.go:306`).
- Event NATS: `shipment.updated` (`shipping` outbox → `order`, `notification`), `order.confirmed`/`order.preparing`/`order.shipped`/`order.delivered`/`order.completed`/`order.cancelled`/`order.returned` (`order` outbox → `notification` gửi thông báo đổi trạng thái).
- Test phủ:
  - `tests/e2e/46_a8_buyer_seller_w3b3_test.go:TestE2E_W3B3_A8_Z_UC_B08_GuestOrderLookupAndRateLimits`, `tests/e2e/19_order_depth_test.go:TestE2E_OrderDepth_ShippingZaloPayReturnsComplaintsAndReconciliation`, `tests/e2e/24_notification_w2_test.go:TestNotificationW2`, `tests/e2e/12_order_money_test.go:TestE2E_OrderMoneyAndLifecycleFixes`.
  - `tests/e2e-web/21_a8_buyer_seller.test.mjs:1. [B15 & UC-B08] Retired /hoi-vien 404 on root, site /track-order, /api/orders/lookup isolation & 429 Retry-After`, `tests/e2e-web/12_security_rbac_pages.test.mjs:1. Cross-buyer IDOR on site host: /api/orders/[id], /api/payments/[id] & SSR /orders/[id] deny without PII leak`, `tests/e2e-web/03_isolation_and_security.test.mjs:IDOR between two different buyers on the same site A returns 403/404`.
- Mức hiện thực: Đủ (đầy đủ liệt kê theo trạng thái, chi tiết, timeline, thông báo đổi trạng thái, chặn truy cập đơn người khác 403/404 và thêm tra cứu khách `/track-order`).
- Nghi lỗi: không tìm thấy.

---

## UC-B09 Huỷ đơn và yêu cầu đổi trả
- Vai trò: Người mua
- Các bước trên UI: `/s/[host]/orders/[id]` (`OrderDetailClientView.tsx`) — bấm huỷ đơn (khi `PENDING`/`CONFIRMED`/`PREPARING` trước khi hãng lấy hàng), hoặc mở wizard 3 bước yêu cầu hoàn tiền (`REFUND`) / đổi hàng (`EXCHANGE`) trong 7 ngày sau `DELIVERED` kèm tải ảnh bằng chứng; xem tiến trình đổi trả 10 bước, khiếu nại lên quản trị (`EscalateReturn`) nếu người bán từ chối, bổ sung bằng chứng khi admin yêu cầu, khai báo tài khoản ngân hàng nhận hoàn tiền VietQR.
- BFF + Gateway REST:
  - `POST /api/orders/[id]/cancel` → `POST /api/v1/orders/{id}/cancel` (`router.go:363`)
  - `POST|GET /api/orders/[id]/return` → `POST|GET /api/v1/orders/{id}/return` (`router.go:365-366`)
  - `POST /api/orders/[id]/evidence`, `GET /api/orders/[id]/evidence/[name]` → `POST|GET /api/v1/orders/{id}/evidence...` (`router.go:367-368`)
  - `POST /api/returns/[id]/escalate` → `POST /api/v1/returns/{id}/escalate` (`router.go:373`)
  - `POST /api/returns/[id]/evidence` → `POST /api/v1/returns/{id}/evidence` (`router.go:374`)
  - `GET /api/orders/[id]/refunds` → `GET /api/v1/orders/{id}/refunds` (`router.go:379`)
  - `POST /api/refunds/[id]/bank-account` → `POST /api/v1/refunds/{id}/bank-account` (`router.go:380`)
- RPC: `OrderService.CancelOrder`, `RequestReturn`, `GetReturnRequest`, `ListReturnRequests`, `EscalateReturn`, `AddReturnEvidence` (JWT end-user, `auth.go:183,187,190-191,193-194`), `PaymentService.ListRefunds`, `SubmitRefundBankAccount` (JWT end-user). Nội bộ `order` dùng **token service (`order-service`)** gọi: `ProductService.ReleaseStock`/`RestockOrderItems` (`auth.go:110,112`), `PromotionService.ReleasePromotion`/`ReleasePromotionShop` (`auth.go:152-153`), `ShippingService.CancelShipment`/`CreateReturnShipment`/`GetShipment` (`auth.go:210-212`), `PaymentService.CancelPayment`/`CreateRefund`/`RecordReturnShippingFee` (`services/payment/src/auth.rs:90-91,95`).
- Event NATS:
  - `order.cancelled` (`order` outbox → `notification`, `shipping`, `payment`)
  - `order.return_updated` (`order` outbox → `notification`)
  - `order.returned` (`order` outbox → `payment`, `notification`)
  - `payment.refunded`, `payment.refund_settled`, `payment.refund_rejected` (`payment` outbox → `order`, `notification`)
  - `shipment.updated` (`direction=RETURN`, `shipping` outbox → `order`, `notification`).
- Test phủ:
  - `tests/e2e/09_cancel_restock_test.go:TestE2E_CancelConfirmedCODOrder_RestocksSKU`, `tests/e2e/14_promotion_release_test.go:TestE2E_PromotionPartialRelease_SubOrderCancel`, `tests/e2e/19_order_returns_test.go:TestE2E_OrderW2AReturnsAndShipments`, `tests/e2e/19_order_returns_test.go:TestE2E_OrderW2A_Review2EdgeCases`, `tests/e2e/19_order_depth_test.go:TestE2E_OrderDepth_ShippingZaloPayReturnsComplaintsAndReconciliation`, `tests/e2e/20_payment_ops_test.go:TestE2E_PaymentOps_TwoStepRefund_BankAccount_And_IdempotentSettle`.
  - `tests/e2e-web/07_returns_seller_admin.test.mjs:a) Buyer return lifecycle on bach-dang: COD -> ship/deliver -> POST/GET /api/orders/[id]/return, isolation, seller respond & buyer escalate`, `tests/e2e-web/14_returns_refunds_password.test.mjs:6a: Full VietQR -> ship (PREPARING + sandbox label) -> return -> return label -> confirm-received -> bank-account -> admin settle -> DONE`, `tests/e2e-web/13_audit_fixes.test.mjs:5e, 5g, 5h & 5j: Shipping quote ignores client from_province_code, carrier persists on seller order, VietQR wait copy hygiene, single-shop cancel`.
- Mức hiện thực: Đủ (huỷ trước khi `SHIPPING` + trả tồn kho + giải phóng KM + hoàn tiền nếu đã thanh toán; đổi trả `REFUND`/`EXCHANGE` trong 7 ngày, tải ảnh bằng chứng, khiếu nại khi bị từ chối).
- Nghi lỗi: không tìm thấy.

---

## UC-B10 Đánh giá sản phẩm
- Vai trò: Người mua
- Các bước trên UI: `/s/[host]/orders/[id]` (`OrderDetailClientView.tsx:1007-1028`) với đơn `COMPLETED` — chọn sản phẩm trong đơn, chấm 1–5 sao, nhập nhận xét, đính kèm ảnh (upload qua `/api/me/media`) → gửi đánh giá; kết quả hiển thị trên `/s/[host]/products/[slug]`.
- BFF + Gateway REST:
  - `POST /api/me/media` → `POST /api/v1/me/media` (`router.go:308`, tải ảnh đánh giá lên media store)
  - `POST|GET /api/orders/[id]/reviews` → `POST|GET /api/v1/orders/{id}/reviews` (`router.go:369-370`)
  - `GET /api/products/[id]/reviews` → `GET /api/v1/products/{id}/reviews` (`router.go:239`)
- RPC: `ProductService.CreateReview`, `ProductService.ListOrderReviews` (JWT end-user, `auth.go:126-127`), `ProductService.ListProductReviews` (`publicRPCs`, `auth.go:299`). Trong `CreateReview` (`services/product/internal/server/reviews.go:300,343`), `product` chuyển tiếp **JWT người mua** (không dùng token service) gọi `OrderService.GetOrder` và `UserService.GetProfile`.
- Event NATS:
  - `review.created` — `product` phát qua `outbox_events` trong cùng transaction cập nhật `rating_sum`/`review_count` (`services/product/internal/server/reviews.go:398-408`) → `assistant` tiêu thụ (durable `assistant-review-summarizer`, cập nhật tóm tắt đánh giá AI khi đủ ngưỡng mặc định 10 đánh giá); `notification` ack an toàn.
  - `product.upserted` — `product` phát qua `outbox_events` (`reviews.go:422`) → `search` cập nhật `rating_avg_x100`/`review_count`.
- Test phủ:
  - `tests/e2e/41_reviews_moderation_w3b_test.go:TestE2E_W3B_ProductReviewsAndPrivacy`, `tests/e2e/47_search_b1_w3b3_test.go:TestE2E_W3B3_B1_ProductSyncRatingCategoryAndNotificationSafety`, `tests/e2e/54_dem0812_be_features_test.go:TestE2E_Dem0812_ProductsMinRatingFilterAndRatingDescSort`, `tests/e2e/56_shop_trust_test.go:TestE2E_UCB21_ShopTrustMetrics`.
  - `tests/e2e-web/17_w3b_reviews_moderation.test.mjs:E6 & E6-bis: Verified COMPLETED review on site (premature 409, http:// 400, BLOCK keyword 400, 201, duplicate 409, public list & PDP SSR)`.
- Mức hiện thực: Đủ (xác minh đơn `COMPLETED` & chống đánh giá trùng theo `order_item_id`, kiểm duyệt từ ngữ cấm `BANNED_CONTENT` ở `reviews.go:332-340`, cập nhật điểm trung bình và phát `review.created` cho AI).
- Nghi lỗi: không tìm thấy.

---

## UC-B11 Đăng nhập bằng Google và đặt lại mật khẩu
- Vai trò: Người mua
- Các bước trên UI:
  - Google OAuth: nút "Đăng nhập bằng Google" trên `/login`, `/register`, `/s/[host]/login`, `/s/[host]/register` (`AuthForms.tsx:79-113`) → redirect `/api/auth/google/start` → Google OAuth 2.0 + PKCE → `/api/auth/google/callback` trên host gốc → nếu xuất phát từ website cửa hàng thì dùng login handoff (`/api/auth/handoff`) cấp cookie cho host cửa hàng.
  - Quên/đặt lại mật khẩu: `/forgot-password` & `/reset-password` (`(shop)` và `/s/[host]`) — nhập email → nhận link đặt lại (hạn 15 phút) qua email → đặt mật khẩu mới.
- BFF + Gateway REST:
  - `GET /api/auth/google/config`, `GET /api/auth/google/start`, `GET /api/auth/google/callback` → `POST /api/v1/auth/google` (`router.go:221`) + `POST /api/v1/auth/handoff` (`router.go:305`)
  - `GET /api/auth/handoff` → `POST /api/v1/auth/handoff/redeem` (`router.go:222`)
  - `POST /api/auth/forgot-password` → `POST /api/v1/auth/forgot-password` (`router.go:227`)
  - `POST /api/auth/reset-password` → `POST /api/v1/auth/reset-password` (`router.go:228`)
- RPC: `UserService.LoginWithGoogle`, `RedeemLoginHandoff`, `ForgotPassword`, `ResetPassword` (`publicRPCs`, `auth.go:279-280,282-283`), `UserService.CreateLoginHandoff` (JWT end-user, `auth.go:108`). Không dùng token service.
- Event NATS:
  - `user.password_reset_requested` — `user` **publish thẳng** (`services/user/internal/service/server.go:656`, `publisher.go:212-214`) → `notification` gửi email chứa link reset (có giữ `site_host` nếu site dùng subdomain nền tảng).
  - `user.password_changed` — `user` phát qua `outbox_events` (`server.go:759`, `via="reset"`) → `notification` gửi cảnh báo bảo mật.
- Test phủ:
  - `tests/e2e/22_account_security_test.go:TestUserW2AAccountSecurity` (`ForgotAndResetPasswordViaMailpit`, `ConcurrentLoginRefreshVsLockAndReset`), `tests/e2e/24_notification_w2_test.go:TestNotificationW2` (`PasswordResetEmailDeliveredToMailpit`), `tests/e2e/54_dem0812_be_features_test.go:TestE2E_Dem0812_ForgotPasswordSiteHostResetLinks`. **Lưu ý**: phần Google OAuth (`LoginWithGoogle`/handoff) **KHÔNG CÓ** test trong `tests/e2e/` và `tests/e2e-web/` (chỉ có unit test `web/src/app/api/auth/google/google-oauth-b11.test.mjs` và Go unit test).
  - `tests/e2e-web/14_returns_refunds_password.test.mjs:6b: Forgot & reset password flow on site and root hosts with security headers (Referrer-Policy, XFO, nosniff)`.
- Mức hiện thực: Đủ (cả Google OAuth 2.0 + PKCE + liên kết email + từ chối tài khoản bị khoá `google_oauth.go:788-790,866-869`, lẫn quên/đặt lại mật khẩu 15 phút + thu hồi toàn bộ refresh token & `revoked_before` `server.go:745-767`; cần bổ sung E2E cho nhánh Google OAuth).
- Nghi lỗi: `services/user/internal/service/google_oauth.go:844,877` tạo tài khoản Google với `PasswordHash: ""`, dẫn tới sau khi đăng nhập Google, người dùng không thể đổi email (`RequestEmailOTP`, `sessions_email.go:302`) hoặc đặt mật khẩu qua `ChangePassword` (`governance.go:704`) vì cả hai đều xác minh `current_password` bằng `s.hasher.Verify` vào chuỗi rỗng (buộc phải đi vòng qua `ForgotPassword`).

---

## UC-B12 Gợi ý từ khoá và lịch sử tìm kiếm
- Vai trò: Người mua
- Các bước trên UI: thanh tìm kiếm `SiteSearchBar.tsx` và hộp thoại tìm kiếm nhanh `SiteSearchCommandDialog.tsx` trên mọi trang `/s/[host]/**` — focus ô trống tải từ khoá phổ biến (`trending`) và lịch sử tìm kiếm gần đây (gộp `localStorage` + server nếu đã đăng nhập); gõ từ khoá gọi gợi ý với debounce 200ms (`SiteSearchBar.tsx:263`); chọn gợi ý mở `/s/[host]/search?q=...` hoặc PDP; có nút xoá lịch sử (xoá cả client và server).
- BFF + Gateway REST:
  - `GET /api/search/suggest` → `GET /api/v1/search/suggest` (`router.go:278`)
  - `GET|DELETE /api/search/history` → `GET|DELETE /api/v1/search/history` (`router.go:417-418`) và `DELETE /api/v1/search/history/{id}` (`router.go:419`)
- RPC: `SearchService.Suggest` (`publicRPCs`, `auth.go:312`), `SearchService.ListSearchHistory`, `SearchService.DeleteSearchHistory` (JWT end-user, `auth.go:233-234`). Fallback khi `search` lỗi gọi `ProductService.ListProducts` (`publicRPCs`, `handlers_search.go:649-694`). Không dùng token service.
- Event NATS: Không phát event riêng (dùng chung index từ các event của UC-B03).
- Test phủ:
  - `tests/e2e/16_search_test.go:TestE2E_Search_VietnameseIndexingFiltersFacetsAndSuggest`, `tests/e2e/47_search_b1_w3b3_test.go:TestE2E_W3B3_B1_SuggestHistorySecurityAndPrivacy`.
  - `tests/e2e-web/22_search_b1.test.mjs:1. Root host retires /danh-muc, /search, /api/search*; site host serves /search, /api/search, /api/search/suggest, guest /api/search/history & static asset`, `tests/e2e-web/22_search_b1.test.mjs:2. Site BFF search history & Gateway B1 Search contract: Vietnamese folding, typo/synonym, price/sort/in_stock filters, suggest, history & admin reindex RBAC`.
- Mức hiện thực: Đủ (debounce 200ms, fuzzy/không dấu, từ khoá hot `trending`, danh mục & sản phẩm khớp, ghi nhận và xoá lịch sử client + server; lưu ý trên storefront cố ý trả `shops: []` tại `services/search/internal/service/search.go:727` để cô lập gian hàng).
- Nghi lỗi: không tìm thấy.

---

## UC-B13 Yêu thích sản phẩm và theo dõi gian hàng
- Vai trò: Người mua
- Các bước trên UI:
  - Theo dõi gian hàng: nút `ShopFollowButton` trên `/s/[host]` và `/s/[host]/about` (`web/src/features/site/ShopFollowButton.tsx:52-85`) — bấm theo dõi/huỷ theo dõi và hiển thị số người theo dõi thật từ backend.
  - Yêu thích sản phẩm: bấm nút tim trên PDP/card sản phẩm → lưu trong `localStorage` (`web/src/context/StoreContext.tsx:36,595-604`), xem lại tại `/s/[host]/account?tab=wishlist` (`AccountClientView.tsx:2413-2510`).
- BFF + Gateway REST:
  - Theo dõi gian hàng: `GET|POST|DELETE /api/auth/shop-follow` → `GET|POST|DELETE /api/v1/shops/{id}/follow` (`router.go:286,329-330`).
  - Yêu thích sản phẩm: **không có BFF / Gateway REST**.
- RPC: `UserService.GetShopFollowState` (`publicRPCs`, `auth.go:286`), `UserService.FollowShop`, `UserService.UnfollowShop` (JWT end-user, `auth.go:105-106`). Không dùng token service. **Không có** RPC `ListFollowedShops` và **không có** RPC wishlist ở `ProductService`.
- Event NATS: Không có (không có event giảm giá sản phẩm yêu thích gửi tới `notification`).
- Test phủ:
  - `tests/e2e/`: **KHÔNG CÓ** (chỉ có unit test `services/user/internal/service/tron_bo_0912_test.go`).
  - `tests/e2e-web/`: **KHÔNG CÓ** (chỉ có unit test `web/src/features/site/shopTrustVacationB21.test.mjs`).
- Mức hiện thực: Một phần — đã có theo dõi/huỷ theo dõi gian hàng và đếm `follower_count` trên backend; nhưng thiếu so với đặc tả (`docs/spec.md:86`): (1) yêu thích sản phẩm chỉ lưu cục bộ `localStorage`, không đồng bộ backend và không có bộ đếm thích ở `Product`; (2) trang cá nhân `/account` không liệt kê danh sách gian hàng đang theo dõi; (3) không gửi thông báo khi sản phẩm đã thích giảm giá; (4) sản phẩm bị gỡ không còn hiện kèm nhãn ngừng bán trong danh sách yêu thích.
- Nghi lỗi: `web/src/features/account/AccountClientView.tsx:745-754` — `wishlistedProducts` lọc bỏ hoàn toàn (`return null`) mọi mục yêu thích không tìm thấy trong `catalogProducts` thay vì giữ lại kèm nhãn "ngừng bán" như Luồng ngoại lệ UC-B13 (`docs/spec.md:86`).

---

## UC-B14 Chat với người bán
- Vai trò: Người mua; Người bán
- Các bước trên UI: widget `SiteChatWidget` trong `SiteSupportDock` trên toàn bộ `/s/[host]/**` (và nút "Chat với cửa hàng" trên `/s/[host]/products/[slug]` ở `SitePdpView.tsx:1643`, `/s/[host]/orders/[id]`) — mở/tạo hội thoại với cửa hàng, kết nối WebSocket thời gian thực, gửi văn bản, ảnh (upload qua `/api/me/media`), product card, mã đơn; tự kết nối lại + đồng bộ tin bị lỡ (`chatClient.ts:65-131`), hiển thị trạng thái đã xem và cảnh báo giao dịch ngoài sàn khi phát hiện SĐT/link ngoài (`SiteChatWidget.tsx:1052`).
- BFF + Gateway REST:
  - `GET|POST /api/chat/conversations` → `GET|POST /api/v1/chat/conversations` (`handlers_chat.go:225-226`)
  - `GET|POST /api/chat/conversations/[id]/messages` → `GET|POST /api/v1/chat/conversations/{id}/messages` (`handlers_chat.go:227-228`)
  - `POST /api/chat/conversations/[id]/read` → `POST /api/v1/chat/conversations/{id}/read` (`handlers_chat.go:229`)
  - `POST /api/chat/ws-ticket` → `POST /api/v1/chat/ws-ticket` (`handlers_chat.go:230`) → nâng cấp WebSocket `GET /api/v1/chat/ws?ticket=...` (`handlers_chat.go:209`)
  - `POST /api/me/media` → `POST /api/v1/me/media` (`router.go:308`)
- RPC: `ChatService.CreateOrGetConversation`, `GetConversation`, `ListConversations`, `ListMessages`, `SendMessage`, `MarkRead`, `CreateWSTicket` (JWT end-user, `auth.go:236-242`), `ChatService.ExchangeWSTicket` (`publicRPCs`, `auth.go:314`). Nội bộ `chat` dùng **token service (`chat-service`)** gọi `ProductService.ListBannedKeywords` (`auth.go:128`).
- Event NATS: `chat.message_created` — `chat` phát qua `outbox_events` trong cùng transaction `CreateMessage` khi người nhận offline (`services/chat/internal/store/pg_store.go:287`) → `notification` tiêu thụ (tạo thông báo in-app `SYSTEM` + gửi Web Push nếu người nhận bật).
- Test phủ:
  - `tests/e2e/17_chat_test.go:TestE2E_Chat_RESTAutoReplyWebSocketSyncAndRBAC`, `tests/e2e/55_buyer_media_test.go:TestE2E_BuyerMedia_UploadChatAndAvatar`.
  - `tests/e2e-web/06_search_chat_assistant.test.mjs:b) Site host chat (bach-dang) & seller chat BFF on root: 401/404 guards, conversation/messages/ws-ticket, CSRF, cross-buyer & cross-seller isolation, auto-reply`.
- Mức hiện thực: Đủ (đầy đủ WebSocket + Redis pub/sub, ảnh/product card/mã đơn/voucher card, đồng bộ tin mất kết nối, cảnh báo SĐT/link ngoài sàn `services/chat/internal/validator/image.go:573-596`, thông báo + Web Push khi offline).
- Nghi lỗi: không tìm thấy.

---

## UC-B15 Áp voucher và xu khi checkout
- Vai trò: Người mua
- Các bước trên UI: `/s/[host]/checkout` — xem danh sách voucher `SHOP` dùng được và không dùng được kèm lý do (thiếu đơn tối thiểu, hết lượt...), chọn 1 voucher cửa hàng và xem trước mức giảm. Trên giao diện storefront không hiển thị voucher sàn, mã freeship sàn hay công tắc dùng xu (bị tắt theo mô hình đa cửa hàng độc lập `web/src/app/api/checkout/route.ts:26,117-118`).
- BFF + Gateway REST:
  - `GET /api/vouchers` → `GET /api/v1/vouchers` (`router.go:283`)
  - `POST /api/vouchers/preview`, `POST /api/vouchers/validate` → `POST /api/v1/promotions/preview` (`router.go:350`)
  - `POST /api/checkout` → `POST /api/v1/checkout` (`router.go:358`)
- RPC: `PromotionService.ListAvailableVouchers` (`publicRPCs`, `auth.go:303`), `PromotionService.PreviewDiscounts` (JWT end-user, `auth.go:173`); trong saga checkout/huỷ đơn, `order` dùng **token service (`order-service`)** gọi `PromotionService.ReservePromotion`, `ReleasePromotion`, `ReleasePromotionShop` (`auth.go:152-154`); `promotion` dùng **token service (`promotion-service`)** gọi `ProductService.GetCategoryDescendants` (`auth.go:113`) và `OrderService.HasBuyerOrders` (`auth.go:179`).
- Event NATS: Không phát event riêng; giữ/hoàn khuyến mãi chạy đồng bộ qua RPC trong saga đặt hàng & huỷ đơn.
- Test phủ:
  - `tests/e2e/02_cod_checkout_test.go:TestE2E_MultiShopCheckout_COD`, `tests/e2e/09_sales_channel_test.go:TestE2E_SalesChannel`, `tests/e2e/14_promotion_release_test.go:TestE2E_PromotionPartialRelease_SubOrderCancel`, `tests/e2e/26_promotion_w2b_test.go:TestE2E_PromotionW2B_CategoryScopedPlatformVoucher`, `tests/e2e/34_promotion_w3a_test.go:TestE2E_PromotionW3A_D3_ReserveOrderServiceOnly_AndCheckoutWithVoucher`.
  - `tests/e2e-web/02_site_commerce.test.mjs:adds site A SKU to cart, applies site A SHOP voucher, places COD order -> STOREFRONT for shop A`, `tests/e2e-web/09_cod_checkout.test.mjs:completes single-shop COD checkout on site host with SHOP voucher and persists order detail & SSR`, `tests/e2e-web/03_isolation_and_security.test.mjs:checkout body tampering (MARKETPLACE / foreign storefront_shop_id / platform discounts / foreign SKU items) is ignored or rejected`, `tests/e2e-web/16_w3a_storefront_security.test.mjs:P2-3 & P3: SHOP voucher active/paused toggle, platform voucher rejection on site, and site-scoped active shop discounts`.
- Mức hiện thực: Một phần — backend (`PromotionService` + `calculator.go:137-613`) đã cài đủ cả 4 tầng giảm giá theo đúng thứ tự (voucher gian hàng → voucher sàn → freeship → xu), giải thích lý do không đủ điều kiện, lưu bên chịu chi phí và giữ/hoàn cùng saga trên kênh `MARKETPLACE`; nhưng trên web người mua (`STOREFRONT`), voucher sàn, mã freeship và xu bị chặn/ép về 0 (`web/src/app/api/vouchers/preview/route.ts:127`, `web/src/app/api/checkout/route.ts:117-118`).
- Nghi lỗi: không tìm thấy (chặn voucher sàn & xu trên storefront là quyết định kiến trúc có chủ đích trong `docs/contracts.md` và `web/CLAUDE.md`).

---

## UC-B16 Mua hàng flash sale
- Vai trò: Người mua
- Các bước trên UI: `/s/[host]/flash-sale` (`web/src/app/(site)/s/[host]/flash-sale/page.tsx`) và PDP `/s/[host]/products/[slug]` — xem đồng hồ đếm ngược, số suất còn lại, bấm mua ngay → vào hàng đợi ảo (khi bật/đông tải) để lấy `admission_token` → chuyển `/s/[host]/checkout` đặt đơn thanh toán online (không cho COD) với giá flash sale và hạn thanh toán ngắn (~5 phút).
- BFF + Gateway REST:
  - SSR / client: `GET /api/v1/flash-sales` (`router.go:294`, có rate limit flash sale)
  - `POST|GET /api/checkout/flash-sales/[id]/queue` → `POST|GET /api/v1/flash-sales/{id}/queue` (`router.go:353-354`, rate limit flash sale)
  - `POST /api/checkout` (kèm `flash_sale_item_id`, `admission_token`) → `POST /api/v1/checkout` (`router.go:358`)
- RPC: `PromotionService.ListActiveFlashSales` (`publicRPCs`, `auth.go:304`), `PromotionService.JoinFlashSaleQueue`, `GetFlashSaleQueueStatus` (JWT end-user, `auth.go:175-176`); trong checkout, `order` dùng **token service (`order-service`)** gọi `PromotionService.ConsumeFlashSaleAdmission` (`auth.go:155`), `ReservePromotion` (`auth.go:154`, trừ suất bằng Lua script nguyên tử trên Redis `services/promotion/internal/lua/scripts.go`), `ReleasePromotion` (`auth.go:152` khi hết hạn thanh toán).
- Event NATS: `payment.expired` (`payment` outbox → `order`, `notification`) kích hoạt saga huỷ đơn và gọi `PromotionService.ReleasePromotion` trả lại suất + `ProductService.ReleaseStock` trả tồn kho.
- Test phủ:
  - `tests/e2e/06_flash_sale_test.go:TestE2E_FlashSale_1000Concurrent_100Slots`, `tests/e2e/14_flash_sale_stock_reserve_2b_test.go:TestE2E_FlashSaleStockReserve_Phase2b`, `tests/e2e/12_ratelimit_test.go:TestE2E_RateLimit_Real429AndNoXFFBypass`, `tests/e2e/26_promotion_w2b_test.go:TestE2E_PromotionW2B_FlashSaleValidationRejections`.
  - `tests/e2e-web/13_audit_fixes.test.mjs:5d: Flash sale on site host renders approved slot & supports VietQR checkout with flash_sale_item_id`, `tests/e2e-web/15_promotions_reports_bank.test.mjs:7c & 7g: Flash sale disallows COD, enforces ~5m VietQR TTL, and per_user_limit=1 opt-out falls back to shop discount + COD`, `tests/e2e-web/16_w3a_storefront_security.test.mjs:D8/A3: Flash sale filters hidden/deleted products on site /flash-sale & gateway sku_ids >200 returns 400`.
- Mức hiện thực: Đủ (đếm ngược, số suất, trừ suất nguyên tử bằng Redis Lua chống bán lố 1.000 concurrent / 100 suất, giới hạn mỗi tài khoản, hạn thanh toán ngắn, rate limit + hàng đợi ảo, trả suất khi quá hạn).
- Nghi lỗi: không tìm thấy.

---

## UC-B17 Xác nhận đã nhận hàng
- Vai trò: Người mua
- Các bước trên UI: `/s/[host]/orders/[id]` (`OrderDetailClientView.tsx:656`) với đơn ở trạng thái `DELIVERED` — bấm "Đã nhận được hàng" → xác nhận → đơn chuyển `COMPLETED`, mở form đánh giá sản phẩm ngay trên trang chi tiết đơn (nếu có vấn đề thì bấm yêu cầu trả hàng/hoàn tiền thay vì xác nhận).
- BFF + Gateway REST:
  - `POST /api/orders/[id]/confirm-received` → `POST /api/v1/orders/{id}/confirm-received` (`router.go:364`)
- RPC: `OrderService.BuyerConfirmReceived` (JWT end-user, `auth.go:186`, gọi đường dùng chung `completeDeliveredOrder` ở `services/order/internal/service/lifecycle.go:1115-1190`; job tự động hoàn tất sau 7 ngày `ScanAutoCompleteDeliveredOrders` ở `services/order/internal/service/handlers.go:1634` cũng gọi chung hàm này). Không gọi trực tiếp `PaymentService.ReleaseEscrow` — việc chuyển tiền sang số dư chờ người bán chạy bất đồng bộ qua NATS.
- Event NATS: `order.completed` — `order` phát qua `outbox_events` (`lifecycle.go:1126-1144`) → `payment` (chuyển escrow sang `seller_pending` chờ hết kỳ giữ), `promotion` (cộng `coins_reward` nếu `> 0`, bằng 0 trên kênh `STOREFRONT`), `notification` (gửi thông báo hoàn tất + mời đánh giá).
- Test phủ:
  - `tests/e2e/02_cod_checkout_test.go:TestE2E_MultiShopCheckout_COD`, `tests/e2e/13_payment_money_test.go:TestE2E_PaymentMoney_PAY_B4_CODLifecycle`, `tests/e2e/20_payment_ops_test.go:TestE2E_PaymentOps_SellerHoldPeriod_And_AdminReleaseEscrow`, `tests/e2e/29_seller_payouts_test.go:TestE2E_SellerPayouts_TwoStepFlow_BankChecks_And_RBAC`.
  - `tests/e2e-web/17_w3b_reviews_moderation.test.mjs:E6 & E6-bis: Verified COMPLETED review on site (premature 409, http:// 400, BLOCK keyword 400, 201, duplicate 409, public list & PDP SSR)`.
- Mức hiện thực: Đủ (xác nhận nhận hàng, tự động hoàn tất sau 7 ngày, giải ngân escrow sang số dư chờ người bán, mở quyền đánh giá; lưu ý cộng xu chỉ có ở kênh `MARKETPLACE`, bằng 0 ở `STOREFRONT`).
- Nghi lỗi: không tìm thấy.

---

## UC-B18 Tích và dùng xu thưởng
- Vai trò: Người mua
- Các bước trên UI: không có UI cho người mua (chỉ còn màn chỉ-đọc ở Trang quản trị; không có tab xem số dư/lịch sử xu trên `/s/[host]/account` và không có công tắc dùng xu trên `/s/[host]/checkout`).
- BFF + Gateway REST:
  - BFF: **không có** `/api/coins/*` cho người mua.
  - Gateway: `GET /api/v1/coins/balance` (`router.go:349`, JWT end-user), `POST /api/v1/admin/coins/credit` (`router.go:587`, admin), `POST /api/v1/checkout` (`coins_to_use` chỉ hợp lệ trên `MARKETPLACE`).
- RPC: `PromotionService.GetCoinBalance` (JWT end-user, `auth.go:172`), `PromotionService.CreditCoins` (admin capability `coins.credit`, `auth.go:156`); `PromotionService.ReservePromotion`, `ReleasePromotion`, `ReleasePromotionShop` (token service `order-service`, `auth.go:152-154`, có thu hồi xu thưởng khi trả hàng qua `order_refund_reward_clawback:` tại `services/promotion/internal/store/store.go:2228-2345`).
- Event NATS: `order.completed` (`order` outbox → `promotion` consumer `services/promotion/internal/events/consumer.go:577-630` cộng `coins_reward` idempotent).
- Test phủ:
  - `tests/e2e/13_payment_money_test.go:TestE2E_PaymentMoney_R1_And_LatePayment`, `tests/e2e/43_consumers_w3b_test.go:TestE2E_W3B_ConsumerDuplicateEventIdempotency`, `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`.
  - `tests/e2e-web/03_isolation_and_security.test.mjs:checkout body tampering (MARKETPLACE / foreign storefront_shop_id / platform discounts / foreign SKU items) is ignored or rejected` (chỉ kiểm tra chặn `coins_to_use > 0` trên storefront).
- Mức hiện thực: Một phần — backend đã giữ bất biến sổ giao dịch xu (`SUM(delta)`, `services/promotion/internal/store/store.go:1569`), cộng xu từ `order.completed` (`MARKETPLACE`), trừ/hoàn/thu hồi xu khi huỷ hoặc trả hàng; nhưng thiếu so với đặc tả (`docs/spec.md:91`): (1) không có BFF và UI người mua để xem số dư/lịch sử hoặc dùng xu; (2) không cộng xu khi đánh giá được duyệt (`promotion` không tiêu thụ `review.created`); (3) không có hạn dùng xu (`coin_transactions` trong `services/promotion/internal/store/migrations/001_init.sql:78-85` không có cột `expires_at`) và không có job định kỳ trừ xu hết hạn.
- Nghi lỗi: không tìm thấy.

---

## UC-B19 Quản lý hồ sơ và bảo mật tài khoản
- Vai trò: Người mua
- Các bước trên UI: `/s/[host]/account` (`AccountClientView.tsx` + `AccountSecuritySections.tsx`) — cập nhật họ tên, ngày sinh, tải/xoá ảnh đại diện; xác minh/đổi SĐT bằng OTP; đổi email bằng mật khẩu hiện tại + OTP gửi tới email mới; đổi mật khẩu (yêu cầu mật khẩu hiện tại); xem danh sách phiên/thiết bị đang đăng nhập, đăng xuất từng thiết bị hoặc đăng xuất tất cả thiết bị khác; quản lý sổ địa chỉ.
- BFF + Gateway REST:
  - `GET|PATCH /api/auth/me` → `GET|PATCH /api/v1/users/me` (`router.go:306-307`)
  - `POST /api/me/media` → `POST /api/v1/me/media` (`router.go:308`)
  - `POST /api/users/me/phone/otp`, `POST /api/users/me/phone/verify` → `POST /api/v1/users/me/phone/{otp,verify}` (`router.go:318-319`)
  - `POST /api/users/me/email/otp`, `POST /api/users/me/email/verify` → `POST /api/v1/users/me/email/{otp,verify}` (`router.go:320-321`)
  - `POST /api/auth/password` → `POST /api/v1/users/me/password` (`router.go:311`)
  - `GET /api/users/me/sessions`, `DELETE /api/users/me/sessions/[id]`, `POST /api/users/me/sessions/revoke-others` → `GET|DELETE|POST /api/v1/users/me/sessions...` (`router.go:313-315`)
- RPC: `UserService.GetProfile` (JWT end-user hoặc token service `notification-service`, `auth.go:46`), `UpdateProfile`, `ChangePassword`, `RequestPhoneOTP`, `VerifyPhoneOTP`, `RequestEmailOTP`, `VerifyEmailOTP`, `ListSessions`, `RevokeSession` (đều JWT end-user, `auth.go:53-54,73-74,100-103`).
- Event NATS:
  - `user.phone_otp_requested`, `user.email_otp_requested` — `user` **publish thẳng** (`publisher.go:220-226`, không lưu outbox) → `notification` gửi OTP.
  - `user.password_changed`, `user.email_changed` — `user` phát qua `outbox_events` (`governance.go:835`, `sessions_email.go:533`) → `notification` gửi email cảnh báo bảo mật + thông báo in-app `SYSTEM`.
- Test phủ:
  - `tests/e2e/15_user_rules_test.go:TestUserRulesWave1`, `tests/e2e/42_shipping_cod_w3b_test.go:TestE2E_W3B_PhoneOTPVerificationAndSecurity`, `tests/e2e/55_buyer_media_test.go:TestE2E_BuyerMedia_UploadChatAndAvatar`. **Lưu ý**: `ChangePassword`, `RequestEmailOTP`/`VerifyEmailOTP`, `ListSessions`/`RevokeSession` **KHÔNG CÓ** test trong `tests/e2e/` và `tests/e2e-web/` (chỉ có Go unit test `uc_b19_change_password_test.go`, `uc_b19_sessions_email_test.go` và web unit test `web/src/app/api/auth/password/route.test.mjs`).
  - `tests/e2e-web/18_w3b_a5_cod_shipping.test.mjs:E19: Unverified phone blocks COD with 409 COD_PHONE_NOT_VERIFIED; phone OTP via Mailpit unlocks COD`.
- Mức hiện thực: Đủ (đầy đủ sửa hồ sơ/avatar/ngày sinh, đổi SĐT/email qua OTP có chống trùng, đổi mật khẩu giữ phiên hiện tại và thu hồi phiên khác `governance.go:773-827`, quản lý/thu hồi phiên thiết bị, gửi email cảnh báo).
- Nghi lỗi:
  - `services/user/internal/service/sessions_email.go:571-577`: `VerifyEmailOTP` gọi `s.sec.SetRevokedBefore(...)` **sau** khi transaction DB đã commit (khác với `ResetPassword` ở `server.go:762` và `ChangePassword` ở `governance.go:838` đặt trong `WithTx`); nếu Redis lỗi lúc này, DB đã đổi email nhưng RPC trả `Unavailable` và các access token cũ chưa bị thu hồi.
  - `services/user/internal/service/governance.go:829-837`: `ChangePassword` chỉ ghi `user_activities`, không gọi `q.InsertAuditLog` như `VerifyEmailOTP` (`sessions_email.go:501`) và `VerifyPhoneOTP` (`phone_otp.go:309`).
  - `services/user/internal/service/governance.go:704` và `sessions_email.go:302`: tài khoản tạo từ Google OAuth có `PasswordHash == ""` nên không thể gọi `ChangePassword` hoặc `RequestEmailOTP`.

---

## UC-B20 Duyệt trang chủ và danh mục
- Vai trò: Người mua (không cần đăng nhập)
- Các bước trên UI:
  - Host gốc `/`, `/shops` (`web/src/app/(shop)/(public)/page.tsx`, `shops/page.tsx`): giới thiệu nền tảng + danh sách cửa hàng đã xuất bản (đã bỏ sàn chung & banner toàn sàn UC-A08).
  - Website cửa hàng `/s/[host]` (`SiteRenderer.tsx`): hiển thị banner/hero của template cửa hàng, khối flash sale đang diễn ra, khối bộ sưu tập/danh mục và khối "Gợi ý hôm nay" lấy từ catalog cửa hàng (`SiteRenderer.tsx:84-85`).
  - Duyệt danh mục/sản phẩm cửa hàng `/s/[host]/products` (`SiteCatalogView.tsx`) & `/s/[host]/collections/[slug]`: chọn danh mục, lọc giá/đánh giá, sắp xếp, cuộn vô hạn (`IntersectionObserver` + nút tải thêm dự phòng tại `SiteCatalogView.tsx:472-490`), trạng thái trống khi danh mục chưa có sản phẩm.
- BFF + Gateway REST:
  - `GET /api/products` (`web/src/app/api/products/route.ts`) → `GET /api/v1/products` (`router.go:236`) / `GET /api/v1/search` (`router.go:287`)
  - `GET /api/collections`, `GET /api/collections/[slug]` → `GET /api/v1/collections`, `/collections/slug/{slug}` (`router.go:240-241`)
  - SSR gọi Gateway: `GET /api/v1/sites`, `/sites/by-host`, `/categories`, `/flash-sales`, `/vouchers`, `/shop-discounts/active` (`router.go:235,242-243,283,294,296`).
- RPC: `UserService.ListPublishedSites`, `GetSiteByHost`, `ProductService.ListCategories`, `ListProducts`, `ListCollections`, `GetCollection`, `PromotionService.ListActiveFlashSales`, `ListActiveShopDiscounts`, `SearchService.SearchProducts` (đều `publicRPCs`, `auth.go:288,290,295,297,301-305,311`, không dùng token service).
- Event NATS: Không phát event khi duyệt; dữ liệu danh mục/giảm giá đồng bộ vào `search` qua `product.category_updated`, `product.upserted`, `promotion.shop_discount_changed` (đều qua outbox).
- Test phủ:
  - `tests/e2e/27_product_w2b_test.go:TestE2E_ProductW2B_OutboxCategoriesPriceHistoryAndFeeSchedule`, `tests/e2e/51_collections_w2_test.go:TestE2E_W2_Collections_ManualSmartStockRealtimeAndIDOR`, `tests/e2e/20_site_templates_test.go:TestE2E_SiteTemplates_DiscoveryApplyPublishRollbackSecurityAndRBAC`, `tests/e2e/54_dem0812_be_features_test.go:TestE2E_Dem0812_ProductsMinRatingFilterAndRatingDescSort`.
  - `tests/e2e-web/01_root_platform.test.mjs:root / (both SITE_ROOT_DOMAIN and localhost) is the NexusMart intro: 200, real site directory, no products or prices`, `tests/e2e-web/23_wave2_customers_collections_pages.test.mjs:2. Site host serves /collections/[slug], /pages/[slug], /about, /policies, /sitemap.xml, SEO/nav & tenant BFF; seller customers CRM works with cross-shop isolation`, `tests/e2e-web/24_audit14_regressions.test.mjs:F-01: All 4 seeded showcase homepages link their Collection section CTA to a live 200 page`.
- Mức hiện thực: Một phần — đã có trang chủ cửa hàng (banner template, flash sale, danh mục/bộ sưu tập, gợi ý hôm nay), lọc/sắp xếp, infinite scroll trên `/s/[host]/products` và trạng thái trống; tuy nhiên do bỏ sàn chung nên không còn trang chủ toàn sàn cấu hình từ UC-A08, và khối "Gợi ý hôm nay" lấy trực tiếp từ catalog cửa hàng thay vì gọi dịch vụ gợi ý cá nhân hoá kèm fallback sản phẩm bán chạy.
- Nghi lỗi: không tìm thấy.

---

## UC-B21 Xem trang gian hàng
- Vai trò: Người mua
- Các bước trên UI: website cửa hàng độc lập `/s/[host]` (kèm `/products`, `/collections/[slug]`, `/about`, `/policies`, `/vouchers`, `/search`; link cũ `/gian-hang/[slug]` trên host gốc chuyển hướng 308 sang site của gian hàng `web/src/app/(shop)/(public)/gian-hang/[slug]/route.ts`) — xem điểm đánh giá, tỷ lệ/thời gian phản hồi, thời gian tham gia, số người theo dõi (`ShopTrustSignalsStrip.tsx`), xem sản phẩm theo bộ sưu tập/danh mục riêng, tìm kiếm trong cửa hàng, lưu voucher hoặc bấm theo dõi; khi cửa hàng bật chế độ tạm nghỉ hiển thị banner tạm nghỉ (`SiteShell.tsx:818`) và ẩn nút mua trên PDP (`SitePdpView.tsx:1600-1612`), checkout trả `409 SHOP_ON_VACATION`.
- BFF + Gateway REST:
  - SSR gọi Gateway: `GET /api/v1/sites/by-host` (`router.go:243`), `GET /api/v1/shops/{id}/rating-summary` (`router.go:233`), `GET /api/v1/shops/{id}/response-stats` (`router.go:234`), `GET /api/v1/shops/slug/{slug}` (`router.go:232`), `GET /api/v1/vouchers`, `/collections`, `/products`.
  - Client BFF: `GET|POST|DELETE /api/auth/shop-follow`, `POST /api/vouchers/[id]/save`, `GET /api/search`.
- RPC: `UserService.GetSiteByHost`, `GetShop`, `GetShopFollowState`, `ProductService.GetShopRatingSummary`, `ListCollections`, `ListProducts`, `ChatService.GetShopResponseStats`, `PromotionService.ListAvailableVouchers` (`publicRPCs`, `auth.go:285-288,297,300,302-303,315`); `UserService.FollowShop`/`UnfollowShop` và `PromotionService.SaveVoucher` (JWT end-user). Không dùng token service.
- Event NATS: `user.shop_status_changed` (`user` outbox → `product`, `promotion`, `notification`, `search` cập nhật ẩn/khôi phục khi gian hàng bị khoá/mở khoá).
- Test phủ:
  - `tests/e2e/56_shop_trust_test.go:TestE2E_UCB21_ShopTrustMetrics`, `tests/e2e/47_search_b1_w3b3_test.go:TestE2E_W3B3_B1_SuspendedShopVisibility`.
  - `tests/e2e-web/01_root_platform.test.mjs:/gian-hang/<slug> and /san-pham/<slug> 308 to the shop's published site; unknown slugs 404`, `tests/e2e-web/04_site_lifecycle_and_seo.test.mjs:seller draft/publish/rollback lifecycle, cross-seller RBAC, theme validation, empty-section noindex, and admin suspend/unsuspend (pages + APIs)`, `tests/e2e-web/05_custom_domains.test.mjs:a) ACTIVE custom domain renders Ha Noi site, scopes vouchers, and blocks seller/admin/internal routes with 404`.
- Mức hiện thực: Đủ (đầy đủ trust metrics: điểm đánh giá, tỷ lệ phản hồi, ngày tham gia, người theo dõi, theo dõi shop, tìm kiếm/danh mục/voucher riêng và chế độ tạm nghỉ ẩn nút mua; riêng gian hàng bị admin khoá (`SUSPENDED`) thì `GetSiteByHost` trả `404 NotFound` `services/user/internal/service/sites.go:139-143` thay vì hiển thị trang thông báo bị khoá kèm ẩn nút mua).
- Nghi lỗi: không tìm thấy.

---

## UC-B22 Lưu voucher vào ví voucher
- Vai trò: Người mua
- Các bước trên UI: lưu voucher trên `/s/[host]/vouchers`, dải voucher ở `/s/[host]`, trang `/s/[host]/products/[slug]` (`SitePdpView.tsx:1585-1590`) hoặc thẻ voucher trong chat `SiteChatWidget`; xem lại ví voucher tại `/s/[host]/account?tab=vouchers` và áp dụng ở `/s/[host]/checkout`.
- BFF + Gateway REST:
  - `GET /api/vouchers` → `GET /api/v1/vouchers` (`router.go:283`)
  - `POST /api/vouchers/[id]/save` → `POST /api/v1/vouchers/{id}/save` (`router.go:348`)
- RPC: `PromotionService.ListAvailableVouchers` (`publicRPCs`, `auth.go:303`), `PromotionService.SaveVoucher` (JWT end-user, `auth.go:161`). Với voucher `new_user_only=true`, `promotion` dùng **token service (`promotion-service`)** gọi `OrderService.HasBuyerOrders` (`auth.go:179`, `services/promotion/internal/service/promotion.go:2521,2755`).
- Event NATS: `promotion.voucher_expiring` — `promotion` `VoucherExpiryJob` **publish thẳng** (không qua `outbox_events`, dùng `event_id` tất định `voucher-expiring:<user_id>:<voucher_id>` để chống trùng, `services/promotion/internal/events/voucher_expiry_job.go:148,179`) trước hạn 24 giờ → `notification` tiêu thụ (gửi thông báo in-app `PROMOTION` + email nhắc sắp hết hạn).
- Test phủ:
  - `tests/e2e/33_notification_w2b_test.go:TestNotificationW2B` (`PromotionVoucherExpiringPreferencesDedupAndHeaderUnread`), `tests/e2e/26_promotion_w2b_test.go:TestE2E_PromotionW2B_VoucherLifecycle`.
  - `tests/e2e-web/02_site_commerce.test.mjs:adds site A SKU to cart, applies site A SHOP voucher, places COD order -> STOREFRONT for shop A`, `tests/e2e-web/03_isolation_and_security.test.mjs:site A rejects site B SKUs and site B / platform vouchers; carts stay isolated per site`.
- Mức hiện thực: Đủ (đầy đủ lưu từ trang chủ/PDP/trang voucher/chat, kiểm tra lượt còn lại, chống lưu trùng, từ chối khách đã có đơn cho voucher `new_user_only`, và job nhắc sắp hết hạn 24h).
- Nghi lỗi: `services/notification/internal/service/notification.go:1532` (và `services/promotion/internal/events/voucher_expiry_job.go:29-34`) — payload `promotion.voucher_expiring` không có `shop_id` và `notification` gắn cứng `Link: "/account?tab=vouchers"` thay vì phân giải host cửa hàng qua `sitelink.go`; trong mô hình đa cửa hàng, link này không mở đúng website cửa hàng sở hữu voucher (trên host gốc là 404, trên cửa hàng khác sẽ hiển thị sai ví voucher).

---

## UC-B23 Trung tâm thông báo và cài đặt thông báo
- Vai trò: Người mua
- Các bước trên UI: `/s/[host]/account?tab=notifications` (`AccountClientView.tsx:1927-2110`) — xem danh sách thông báo kèm huy hiệu nhóm (`ORDER`, `PROMOTION`, `SYSTEM`) và số chưa đọc, bấm liên kết mở trang liên quan, đánh dấu đã đọc từng mục hoặc tất cả; mục cài đặt thông báo cho phép bật/tắt từng nhóm theo 3 kênh `in_app`, `email`, `push` (đăng ký/huỷ Web Push VAPID) và khoá không cho tắt in-app của nhóm đơn hàng & hệ thống/bảo mật.
- BFF + Gateway REST:
  - `GET /api/notifications` → `GET /api/v1/notifications` (`router.go:408`)
  - `POST /api/notifications/read` → `POST /api/v1/notifications/read` (`router.go:409`)
  - `GET|PUT /api/notifications/preferences` → `GET|PUT /api/v1/notifications/preferences` (`router.go:410-411`)
  - `GET /api/notifications/push/config` → `GET /api/v1/notifications/push/config` (`router.go:412`)
  - `POST|DELETE /api/notifications/push/subscriptions` → `POST|DELETE /api/v1/notifications/push/subscriptions` (`router.go:413-414`)
- RPC: `NotificationService.ListNotifications`, `MarkRead`, `GetPreferences`, `UpdatePreferences`, `GetPushConfig`, `RegisterPushSubscription`, `UnregisterPushSubscription` (đều JWT end-user, không dùng token service, `auth.go:222-228`).
- Event NATS: `notification` là consumer cuối của các subject `user.>`, `order.>`, `payment.>`, `shipment.>`, `promotion.voucher_expiring`, `chat.message_created`, `assistant.handoff.*`, `product.reviewed` (idempotent theo `processed_events`, DLQ `dead_letter_events` + `NEXUSMART_DLQ`).
- Test phủ:
  - `tests/e2e/24_notification_w2_test.go:TestNotificationW2` (`SellerReceivesNewOrderCancelAndUCB23Preferences`), `tests/e2e/33_notification_w2b_test.go:TestNotificationW2B`, `tests/e2e/43_consumers_w3b_test.go:TestE2E_W3B_ConsumerDuplicateEventIdempotency`.
  - `tests/e2e-web/24_audit14_regressions.test.mjs:F-07: Buyer notifications BFF returns gateway snake_case on site host, marks all read with CSRF, rejects anon (401) & root host (404)`.
- Mức hiện thực: Một phần — backend, Gateway, BFF và UI đã có đủ đánh dấu đã đọc, đếm chưa đọc, bật/tắt 3 kênh `in_app`/`email`/`push` kèm Web Push VAPID và chặn tắt `order_in_app`/`system_in_app` (`services/notification/internal/service/notification.go:165-169`); nhưng trên UI trung tâm thông báo chưa có bộ lọc xem theo từng nhóm (`ORDER`/`PROMOTION`/`SYSTEM`).
- Nghi lỗi: `web/src/features/account/AccountClientView.tsx:420,1927-2110` — mặc dù `NotificationService.ListNotifications` (`notification.proto:43`), Gateway (`handlers_notification.go:93`) và BFF (`web/src/app/api/notifications/route.ts:16-29`) đều hỗ trợ lọc theo `category`, UI trung tâm thông báo chỉ gọi `/api/notifications?page=...&page_size=20` mà không có nút/tab lọc theo nhóm như bước 1 Luồng chính UC-B23 (`docs/spec.md:96`).

---

## UC-B24 Báo cáo sản phẩm hoặc gian hàng vi phạm
- Vai trò: Người mua
- Các bước trên UI: không có UI (không tìm thấy nút/form báo cáo sản phẩm hay gian hàng vi phạm cho người mua).
- BFF + Gateway REST: không tìm thấy.
- RPC: không tìm thấy (chỉ có RPC nội bộ/admin ghi điểm phạt `UserService.RecordShopViolation` / `ListShopViolations`, không có RPC báo cáo từ người mua).
- Event NATS: không tìm thấy.
- Test phủ:
  - `tests/e2e/`: **KHÔNG CÓ**
  - `tests/e2e-web/`: **KHÔNG CÓ**
- Mức hiện thực: Chưa có (ưu tiên Thấp theo `docs/spec.md:39,97`).
- Nghi lỗi: không tìm thấy.

---

## UC-B25 Thanh toán lại đơn đang chờ thanh toán
- Vai trò: Người mua
- Các bước trên UI: `/s/[host]/orders/[id]` và `/s/[host]/checkout/pending/[id]` qua `RetryPaymentBox.tsx` (`web/src/features/commerce/RetryPaymentBox.tsx:239,375,493`) — với đơn `PENDING` chưa quá hạn thanh toán, bấm thanh toán lại hoặc đổi phương thức (VietQR ↔ ZaloPay ↔ COD; flash sale chặn COD), hiển thị mã QR / link cổng mới hoặc xác nhận chuyển sang COD.
- BFF + Gateway REST:
  - `POST /api/payments/[id]/retry` → `POST /api/v1/payments/{id}/retry` (`router.go:378`)
  - `GET /api/payments/[id]`, `GET /api/payments/[id]/events` (SSE) (`router.go:138,377`)
- RPC: `OrderService.RetryPayment` (JWT end-user, `auth.go:189`). Nội bộ `order` dùng **token service (`order-service`)** gọi `PaymentService.CancelPayment`, `CreatePayment`, `GetPaymentMethodConfigs`, `GetFeeConfig` (`services/payment/src/auth.rs:88-93`), `UserService.GetShopInternal` (`auth.go:50`), và khi nhận callback muộn của giao dịch cũ đã bị thay thế gọi `PaymentService.CreateRefund` (`auth.rs:91`, `idempotency_key = "superseded-late-refund:<payment_id>:<order_id>"`, `docs/contracts.md:863`); khi đổi sang COD gọi `UserService.ValidateUser` + `ShippingService.CalculateFee` kiểm tra đủ rule UC-PAY02 (`services/order/internal/service/payment_switch.go:206-346`).
- Event NATS: `payment.failed` (`cancelled: true`, `payment` outbox → `order`, `notification` bỏ qua cảnh báo thất bại), `payment.succeeded` (`payment` outbox → `order` chuyển `CONFIRMED` hoặc tự tạo hoàn tiền nếu là `payment_id` cũ đến muộn, `notification`), `order.confirmed` (`order` outbox → `notification`).
- Test phủ:
  - `tests/e2e/12_order_money_test.go:TestE2E_OrderMoneyAndLifecycleFixes`, `tests/e2e/13_payment_money_test.go:TestE2E_PaymentMoney_R1_And_LatePayment`, `tests/e2e/28_w2b_order_test.go:TestE2E_W2B_Order`, `tests/e2e/44_zalopay_payment_w3b2_test.go:TestE2E_W3B2_A6_ZaloPayAndPaymentMethods`.
  - `tests/e2e-web/19_w3b2_zalopay_config.test.mjs:2. [A6/F1/F2/F3] ZaloPay checkout on site, pay_url allowlist, /checkout/mock-zalopay notice & ZALOPAY->VIETQR->COD switch`, `tests/e2e-web/19_w3b2_zalopay_config.test.mjs:5. [A6/web-r2] Late ZaloPay callback creates PENDING wallet refund and hides bank-account form on site /orders/[id]`.
- Mức hiện thực: Đủ (đầy đủ huỷ giao dịch cũ + tạo giao dịch mới, đổi sang COD kiểm tra đủ rule UC-PAY02, chống thanh toán khi đã quá hạn và tự hoàn tiền khi giao dịch cũ thành công muộn).
- Nghi lỗi: không tìm thấy.

---

## UC-B26 Sửa địa chỉ nhận hàng sau khi đặt
- Vai trò: Người mua
- Các bước trên UI: `/s/[host]/orders/[id]` (`OrderDetailClientView.tsx:1056-1185,2389-2662`, `orderAddressUpdateB26.ts`) với đơn `PENDING`/`CONFIRMED`/`PREPARING` (từ chối khi đã `SHIPPING`) — chọn địa chỉ khác từ sổ địa chỉ hoặc tạo mới → xem trước chênh lệch phí vận chuyển (`preview_only=true`) → xác nhận cập nhật (với COD phí tăng yêu cầu xác nhận 2 bước `accept_fee_increase` + `expected_new_shipping_fee_vnd`; với đơn online đã thanh toán mà phí tăng thì tạo giao dịch phụ phí `surcharge`, giữ nguyên địa chỉ cũ tới khi thanh toán phụ phí xong).
- BFF + Gateway REST:
  - `PATCH /api/orders/[id]/address` → `PATCH /api/v1/orders/{id}/address` (`router.go:361`)
  - `GET|POST /api/auth/addresses` → `GET|POST /api/v1/users/me/addresses` (`router.go:323-324`)
- RPC: `OrderService.UpdateOrderAddress` (JWT end-user, `auth.go:202`). Nội bộ `order` dùng `ShippingService.CalculateFee` (`publicRPCs`) và **token service (`order-service`)** gọi: `UserService.GetAddress` (`auth.go:45`), `UserService.GetShopInternal` (`auth.go:50`), `ShippingService.UpdateShipment` (`auth.go:215`, thử sửa vận đơn tại chỗ trước; nếu hãng không hỗ trợ thì fallback gọi `ShippingService.CancelShipment` + `CreateShipment`, `services/order/internal/service/address_update.go:585-665,1043`), `PaymentService.AdjustCODShippingFee` / `CreatePayment` / `CancelPayment` / `CreateRefund` (`services/payment/src/auth.rs:88-94`).
- Event NATS: `order.address_updated` — `order` phát qua `outbox_events` (PII-safe, `docs/contracts.md:843`) → `notification` thông báo cho người bán (nhắc in lại nhãn nếu tạo lại vận đơn) và người mua; với phụ phí online, `payment.succeeded` (`payment` outbox → `order`) hoàn tất chuyển địa chỉ.
- Test phủ:
  - `tests/e2e/46_a8_buyer_seller_w3b3_test.go:TestE2E_W3B3_A8_UC_B26_UpdateOrderAddress`.
  - `tests/e2e-web/21_a8_buyer_seller.test.mjs:2. [UC-B26] Pre-pickup shipping address update on site: COD 2-step increase + 409 ADDRESS_FEE_CHANGED + prepaid guard`.
- Mức hiện thực: Đủ (tính lại phí, xử lý tăng phí cho cả COD 2 bước và trả trước qua phụ phí, cập nhật vận đơn tại chỗ hoặc huỷ + tạo lại khi hãng không hỗ trợ, từ chối khi đơn đã `SHIPPING` và báo người bán qua `order.address_updated`).
- Nghi lỗi: không tìm thấy.

---

## UC-B27 Xoá tài khoản và yêu cầu dữ liệu cá nhân
- Vai trò: Người mua
- Các bước trên UI: không có UI (không có mục cài đặt quyền riêng tư, tải dữ liệu cá nhân hay xoá tài khoản trên `/s/[host]/account`).
- BFF + Gateway REST: không tìm thấy.
- RPC: không tìm thấy trong `proto/nexusmart/user/v1/user.proto`.
- Event NATS: không tìm thấy.
- Test phủ:
  - `tests/e2e/`: **KHÔNG CÓ**
  - `tests/e2e-web/`: **KHÔNG CÓ**
- Mức hiện thực: Chưa có (ưu tiên Thấp theo `docs/spec.md:39,100`).
- Nghi lỗi: không tìm thấy.

---

## Bảng tóm tắt nhóm UC-B

| UC | Vai trò | Route UI chính | Service | e2e | e2e-web | Mức hiện thực |
| --- | --- | --- | --- | --- | --- | --- |
| UC-B01 | Người mua | `/register`, `/s/[host]/register` | `user`, `notification` | Có (`22_account_security_test.go`) | Có (`02_site_commerce.test.mjs`) | Đủ |
| UC-B02 | Người mua, Người bán, Admin | `/login`, `/s/[host]/login` | `user`, `gateway` | Có (`22_account_security_test.go`) | Có (`02_site_commerce.test.mjs`, `12_security_rbac_pages.test.mjs`) | Đủ |
| UC-B03 | Người mua | `/s/[host]/search` | `search`, `product` | Có (`16_search_test.go`, `47_search_b1_w3b3_test.go`) | Có (`06_search_chat_assistant.test.mjs`, `22_search_b1.test.mjs`) | Đủ |
| UC-B04 | Người mua | `/s/[host]/products/[slug]` | `product`, `assistant`, `promotion` | Có (`41_reviews_moderation_w3b_test.go`, `18_assistant_test.go`) | Có (`17_w3b_reviews_moderation.test.mjs`, `06_search_chat_assistant.test.mjs`) | Đủ |
| UC-B05 | Người mua | `/s/[host]/cart` | `cart`, `product`, `user` | Có (`41_reviews_moderation_w3b_test.go`, `02_cod_checkout_test.go`) | Có (`02_site_commerce.test.mjs`, `17_w3b_reviews_moderation.test.mjs`) | Đủ |
| UC-B06 | Người mua | `/s/[host]/checkout` | `order`, `product`, `cart`, `payment`, `promotion`, `shipping`, `user` | Có (`02_cod_checkout_test.go`, `04_order_idempotency_test.go`, `07_saga_compensation_test.go`) | Có (`02_site_commerce.test.mjs`, `09_cod_checkout.test.mjs`, `11_idempotency.test.mjs`) | Một phần |
| UC-B07 | Người mua | `/s/[host]/checkout/pending/[id]` | `payment`, `order`, `notification` | Có (`03_vietqr_checkout_test.go`, `05_webhook_security_test.go`, `44_zalopay_payment_w3b2_test.go`) | Có (`10_vietqr_checkout.test.mjs`, `19_w3b2_zalopay_config.test.mjs`) | Đủ |
| UC-B08 | Người mua | `/s/[host]/orders`, `/s/[host]/orders/[id]`, `/s/[host]/track-order` | `order`, `shipping`, `notification` | Có (`46_a8_buyer_seller_w3b3_test.go`, `19_order_depth_test.go`) | Có (`21_a8_buyer_seller.test.mjs`, `12_security_rbac_pages.test.mjs`) | Đủ |
| UC-B09 | Người mua | `/s/[host]/orders/[id]` | `order`, `payment`, `product`, `shipping`, `notification` | Có (`09_cancel_restock_test.go`, `19_order_returns_test.go`, `20_payment_ops_test.go`) | Có (`07_returns_seller_admin.test.mjs`, `14_returns_refunds_password.test.mjs`) | Đủ |
| UC-B10 | Người mua | `/s/[host]/orders/[id]`, `/s/[host]/products/[slug]` | `product`, `order`, `assistant` | Có (`41_reviews_moderation_w3b_test.go`, `47_search_b1_w3b3_test.go`) | Có (`17_w3b_reviews_moderation.test.mjs`) | Đủ |
| UC-B11 | Người mua | `/login`, `/forgot-password`, `/reset-password` (root & `/s/[host]`) | `user`, `notification` | Có (chỉ reset password: `22_account_security_test.go`, `54_dem0812_be_features_test.go`; Google OAuth: KHÔNG CÓ) | Có (chỉ reset password: `14_returns_refunds_password.test.mjs`; Google OAuth: KHÔNG CÓ) | Đủ |
| UC-B12 | Người mua | Thanh tìm kiếm `/s/[host]/**` | `search`, `product` | Có (`16_search_test.go`, `47_search_b1_w3b3_test.go`) | Có (`22_search_b1.test.mjs`) | Đủ |
| UC-B13 | Người mua | `/s/[host]`, `/s/[host]/account?tab=wishlist` | `user` (follow), `web` localStorage (wishlist) | KHÔNG CÓ | KHÔNG CÓ | Một phần |
| UC-B14 | Người mua, Người bán | Widget chat trên `/s/[host]/**` | `chat`, `notification`, `product` | Có (`17_chat_test.go`, `55_buyer_media_test.go`) | Có (`06_search_chat_assistant.test.mjs`) | Đủ |
| UC-B15 | Người mua | `/s/[host]/checkout` | `promotion`, `order`, `cart` | Có (`02_cod_checkout_test.go`, `26_promotion_w2b_test.go`, `34_promotion_w3a_test.go`) | Có (`02_site_commerce.test.mjs`, `09_cod_checkout.test.mjs`, `16_w3a_storefront_security.test.mjs`) | Một phần |
| UC-B16 | Người mua | `/s/[host]/flash-sale`, `/s/[host]/checkout` | `promotion`, `order`, `product`, `payment` | Có (`06_flash_sale_test.go`, `14_flash_sale_stock_reserve_2b_test.go`) | Có (`13_audit_fixes.test.mjs`, `15_promotions_reports_bank.test.mjs`) | Đủ |
| UC-B17 | Người mua | `/s/[host]/orders/[id]` | `order`, `payment`, `promotion`, `notification` | Có (`02_cod_checkout_test.go`, `20_payment_ops_test.go`) | Có (`17_w3b_reviews_moderation.test.mjs`) | Đủ |
| UC-B18 | Người mua | không có UI | `promotion`, `order` | Có (`13_payment_money_test.go`, `43_consumers_w3b_test.go`) | Chỉ kiểm tra chặn trên storefront (`03_isolation_and_security.test.mjs`) | Một phần |
| UC-B19 | Người mua | `/s/[host]/account` | `user`, `notification` | Có (một phần: `15_user_rules_test.go`, `42_shipping_cod_w3b_test.go`, `55_buyer_media_test.go`) | Có (một phần phone OTP: `18_w3b_a5_cod_shipping.test.mjs`) | Đủ |
| UC-B20 | Người mua | `/`, `/shops`, `/s/[host]`, `/s/[host]/products`, `/s/[host]/collections/[slug]` | `product`, `search`, `promotion`, `user` | Có (`27_product_w2b_test.go`, `51_collections_w2_test.go`) | Có (`01_root_platform.test.mjs`, `23_wave2_customers_collections_pages.test.mjs`) | Một phần |
| UC-B21 | Người mua | `/s/[host]` (308 từ `/gian-hang/[slug]`) | `user`, `product`, `promotion`, `chat` | Có (`56_shop_trust_test.go`) | Có (`01_root_platform.test.mjs`, `04_site_lifecycle_and_seo.test.mjs`) | Đủ |
| UC-B22 | Người mua | `/s/[host]/vouchers`, `/s/[host]/account?tab=vouchers` | `promotion`, `order`, `notification` | Có (`33_notification_w2b_test.go`, `26_promotion_w2b_test.go`) | Có (`02_site_commerce.test.mjs`, `03_isolation_and_security.test.mjs`) | Đủ |
| UC-B23 | Người mua | `/s/[host]/account?tab=notifications` | `notification` | Có (`24_notification_w2_test.go`, `33_notification_w2b_test.go`) | Có (`24_audit14_regressions.test.mjs`) | Một phần |
| UC-B24 | Người mua | không có UI | không tìm thấy | KHÔNG CÓ | KHÔNG CÓ | Chưa có |
| UC-B25 | Người mua | `/s/[host]/orders/[id]`, `/s/[host]/checkout/pending/[id]` | `payment`, `order`, `user`, `shipping` | Có (`13_payment_money_test.go`, `44_zalopay_payment_w3b2_test.go`) | Có (`19_w3b2_zalopay_config.test.mjs`) | Đủ |
| UC-B26 | Người mua | `/s/[host]/orders/[id]` | `order`, `shipping`, `payment`, `user`, `notification` | Có (`46_a8_buyer_seller_w3b3_test.go`) | Có (`21_a8_buyer_seller.test.mjs`) | Đủ |
| UC-B27 | Người mua | không có UI | không tìm thấy | KHÔNG CÓ | KHÔNG CÓ | Chưa có |
