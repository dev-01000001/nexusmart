# Ma trận luồng Use Case nhóm UC-S (Người bán)

Phạm vi: toàn bộ 18 use case có mã `UC-S01` → `UC-S18` trong `docs/spec.md:118-135` (không bao gồm nhóm vận chuyển `UC-SHIP*`). Đối chiếu trên code thực tế nhánh `feat/r2-on-dinh-dong-goi`.

---

## UC-S01 Đăng ký gian hàng
- Vai trò: Người mua / Người bán (`buyer`, `seller`, `admin`, `super_admin` được nộp hồ sơ; sau khi duyệt `buyer` được gán role `seller` và `shop_id`).
- Các bước trên UI:
  - `/seller` (`web/src/app/(seller)/seller/page.tsx:82-96`, `web/src/features/seller/SellerShopOnboarding.tsx:70-158`): tài khoản chưa có cửa hàng (hoặc bị `REJECTED` / `PENDING` kèm `REQUEST_INFO`) tạo hoặc chọn địa chỉ kho lấy hàng, nhập tên gian hàng, slug tuỳ chọn, SĐT liên hệ, tải tối đa 5 giấy tờ KYC (JPG/PNG/PDF ≤ 5 MiB) hoặc nhập `business_license_doc`, nộp hồ sơ (`PENDING`).
  - Khi bị từ chối hoặc yêu cầu bổ sung: hiển thị `rejection_reason` và cho nộp lại bằng cùng biểu mẫu; khi `ACTIVE` tự refresh phiên (`POST /api/auth/refresh`) để vào Kênh Người Bán.
- BFF + Gateway REST:
  - BFF `GET /api/shops/me` (`web/src/app/api/shops/me/route.ts:7`) → GW `GET /api/v1/shops/me` (`services/gateway/internal/router/router.go:331`)
  - BFF `POST /api/seller/kyc-documents` (`web/src/app/api/seller/kyc-documents/route.ts:44`) → GW `POST /api/v1/shops/kyc-documents` (`router.go:336`, `handlers_kyc.go:64`)
  - BFF `GET /api/seller/kyc-documents/[ownerId]/[filename]` (`web/src/app/api/seller/kyc-documents/[ownerId]/[filename]/route.ts:17`) → GW `GET /api/v1/shops/kyc-documents/{owner_id}/{filename}` (`router.go:332`, `handlers_kyc.go:237`)
  - BFF `POST /api/shops/register` (`web/src/app/api/shops/register/route.ts:8`) → GW `POST /api/v1/shops/register` (`router.go:335`, `handlers_user.go:1427`)
  - *(Liên kết duyệt UC-A01)* BFF `POST /api/admin/shops/[id]/review` → GW `POST /api/v1/admin/shops/{id}/review` (`router.go:543`)
- RPC:
  - `UserService.GetShop` (`services/user/internal/service/server.go:1773`, `publicRPCs`, có thể kèm JWT chủ shop)
  - `UserService.RegisterShop` (`server.go:1473`, JWT người dùng, `internalRPCs: nil` ở `pkg/common/auth/auth.go:59`)
  - `UserService.AdminReviewShop` (`server.go:1943`, JWT staff có quyền `shops.review`, `internalRPCs: nil` ở `auth.go:62`)
  - `UserService.GetShopInternal` (`server.go:1830`, RPC nội bộ dùng token service `search-service` khi `search` đồng bộ cửa hàng đã duyệt, `auth.go:50`)
- Event NATS:
  - Bước `RegisterShop` không phát event.
  - Bước `AdminReviewShop`: subject `user.shop_reviewed` — `user` phát qua `outbox_events` (`aggregate_id = shop_id`, `services/user/internal/service/server.go:2058-2077`), `notification` tiêu thụ (in-app + email kết quả duyệt) và `search` tiêu thụ (`search-user-events`, upsert/xoá `search_shops`).
- Test phủ:
  - `tests/e2e/15_user_rules_test.go:TestUserRulesWave1`, `tests/e2e/54_dem0812_be_features_test.go:TestE2E_Dem0812_ShopKYCDocumentPrivateAccessControl`, `tests/e2e/38_user_w3a_test.go:TestUserW3A_D5D6_BankAccountReviewAndOwnerNameGuard`
  - `tests/e2e-web/13_audit_fixes.test.mjs:"5i: Shop registration validation, REQUEST_INFO resubmission & approval on root host (with 429 Retry-After handling)"`, `tests/e2e-web/25_upload_body_integrity.test.mjs:"uploads a ~3.5 MB PNG 5 consecutive times via BFF POST /api/seller/kyc-documents with Content-Length"` và `"uploads a ~3.5 MB PNG via BFF POST /api/seller/kyc-documents using Transfer-Encoding: chunked"`
- Mức hiện thực: **Đủ** (đủ đăng ký tạo `PENDING`, kiểm trùng tên/slug `AlreadyExists`, nộp lại khi `REJECTED`/`REQUEST_INFO`, admin duyệt gán role `seller` + `shop_id` qua `GrantUserSellerShop`, gửi thông báo).
- Nghi lỗi:
  - `services/user/internal/service/server.go:1473-1551` (`RegisterShop`): không truy vấn kiểm tra `users.status == ACTIVE` trong DB (chỉ dựa vào kiểm tra thu hồi token ở `requireAuthClaims`; đến bước `AdminReviewShop` ở `server.go:2025` mới chặn chủ shop không `ACTIVE`).
  - `services/user/queries/user.sql:109-115` (`GrantUserSellerShop`): chỉ đổi `role` thành `seller` khi `role = 'buyer'`, nên nếu `admin`/`super_admin` đăng ký shop (được phép ở `router.go:334`) và được duyệt thì vẫn không vào được nhóm route `/api/v1/seller/*` (`router.go:423` chỉ nhận `role == "seller"`).

---

## UC-S02 Quản lý sản phẩm
- Vai trò: Người bán (`seller` có cửa hàng `ACTIVE`, không bị `SUSPENDED`).
- Các bước trên UI:
  - `/seller/products` (`web/src/app/(seller)/seller/products/page.tsx:23`, `SellerProductsClient.tsx`): danh sách sản phẩm, lọc trạng thái/danh mục/tìm từ khoá, ẩn/hiện/xoá mềm.
  - `/seller/products/new` (`.../new/page.tsx:13`) và `/seller/products/[id]` (`.../[id]/page.tsx:17`, `web/src/features/seller/ProductFormView.tsx:120-610`): thêm/sửa tên, danh mục, giá, biến thể SKU, tải ảnh hoặc chọn ảnh mẫu, nhập mô tả hoặc dùng nút AI sinh mô tả (`UC-AI06`), lưu vào hàng chờ duyệt `PENDING`.
- BFF + Gateway REST:
  - BFF `GET|POST /api/seller/products` (`web/src/app/api/seller/products/route.ts:39,73`) → GW `GET|POST /api/v1/seller/products` (`router.go:465,467`, `handlers_product.go:750,829`)
  - BFF `GET|PUT|DELETE /api/seller/products/[id]` (`web/src/app/api/seller/products/[id]/route.ts:45,66`) → GW `GET|PUT|DELETE /api/v1/seller/products/{id}` (`router.go:466,468,469`, `handlers_product.go:802,865,904`)
  - BFF `POST /api/seller/media` → GW `POST /api/v1/seller/media` (`router.go:457`, `handlers_media.go:79`) + public `GET /media/*` (`router.go:202`)
  - BFF `GET /api/seller/categories` → GW `GET /api/v1/seller/categories` (`router.go:458`)
  - BFF `POST /api/seller/assistant/describe-product` → GW `POST /api/v1/seller/assistant/describe-product` (`handlers_assistant.go:175,470`)
  - *(Liên kết duyệt UC-A02)* BFF `POST /api/admin/products/[id]/review` → GW `POST /api/v1/admin/products/{id}/review` (`router.go:567`)
- RPC:
  - `ProductService.CreateProduct` (`services/product/internal/server/server.go:626`), `UpdateProduct` (`server.go:817`), `DeleteProduct` (`server.go:1267`), `AdminReviewProduct` (`server.go:1327`) — JWT người dùng (`internalRPCs: nil`, `auth.go:120-123`)
  - `ProductService.ListProducts`, `GetProduct`, `ListCategories` (`publicRPCs`, có thể kèm JWT)
  - `AssistantService.DescribeProduct` (JWT người bán, `internalRPCs: nil`, `auth.go:254`)
  - `UserService.RecordShopViolation` (RPC nội bộ dùng token service `product-service` khi phát hiện danh mục cấm, `auth.go:48`, `services/product/internal/server/moderation.go:44`)
- Event NATS:
  - `product.created`, `product.updated` — `product` phát qua `outbox_events` (`server.go:792,1231`), `notification` ack an toàn.
  - `product.reviewed` — `product` phát qua `outbox_events` (`server.go:1427-1436`), `notification` tiêu thụ (báo người bán).
  - `product.upserted`, `product.deleted` — `product` phát qua `outbox_events` (`server.go:1220,1226,1312,1438`), `search` tiêu thụ (`search-product-events`, cập nhật `search_db` + Meilisearch).
- Test phủ:
  - `tests/e2e/18_product_rules_test.go:TestE2E_ProductRules_AccentSearchStockSyncReactivateAndGuards`, `tests/e2e/27_product_w2b_test.go:TestE2E_ProductW2B_OutboxCategoriesPriceHistoryAndFeeSchedule`, `tests/e2e/35_product_w3a_test.go:TestE2E_ProductW3A_HiddenSKURedactionAndListProductsBySKUIDs`, `tests/e2e/41_reviews_moderation_w3b_test.go:TestE2E_W3B_BannedKeywordsProhibitedCategoriesAndRescan`, `tests/e2e/47_search_b1_w3b3_test.go:TestE2E_W3B3_B1_ProductSyncRatingCategoryAndNotificationSafety`
  - `tests/e2e-web/13_audit_fixes.test.mjs:"5f: Seller can edit PENDING product without breaking status or SSR /seller/products"`, `tests/e2e-web/17_w3b_reviews_moderation.test.mjs:"E1/E2/E3: Admin banned-keyword preview + dry-run rescan & prohibited category blocks seller product creation"` và `"E4/E5: Discontinued product on site shows 200 noindex notice and stays removable (unavailable=true) in cart"`
- Mức hiện thực: **Đủ** (đủ thêm/sửa/ẩn/xoá mềm, kiểm tra trường bắt buộc và định dạng ảnh JPG/PNG/WebP, AI sinh mô tả, chờ duyệt, đồng bộ `search` qua outbox; giá đơn cũ đã snapshot trong `order_items` nên sửa giá chỉ áp cho đơn mới).
- Nghi lỗi: Không tìm thấy lỗi riêng (vấn đề mất optimistic locking khi sửa tồn qua `PUT /api/v1/seller/products/{id}` được ghi ở `UC-S03`).

---

## UC-S03 Quản lý tồn kho
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - Không có trang `/seller/inventory` riêng; quản lý tồn trực tiếp trong `/seller/products` (`web/src/features/seller/SellerProductsClient.tsx:85-105`, lọc tồn thấp `low_stock=true`, cập nhật tồn nhanh từng SKU, mở ngăn kéo lịch sử tồn kho), trong `/seller/products/[id]` (`web/src/features/seller/ProductFormView.tsx:534-555`, lưu tồn theo SKU gửi `expected_version`), và thẻ cảnh báo tồn thấp (`available_stock <= 5`) trên `/seller` (`web/src/features/seller/SellerOverviewClient.tsx:263-285`).
- BFF + Gateway REST:
  - BFF `PATCH /api/seller/skus/[skuId]/stock` (`web/src/app/api/seller/skus/[skuId]/stock/route.ts:17`) → GW `PATCH /api/v1/seller/skus/{sku_id}/stock` (`router.go:470`, `handlers_product.go:923`)
  - BFF `GET /api/seller/stock-history` → GW `GET /api/v1/seller/stock-history` (`router.go:471`, `handlers_product.go:1143`)
  - BFF `GET /api/seller/skus/[skuId]/stock-history` → GW `GET /api/v1/seller/skus/{sku_id}/stock-history` (`router.go:472`, `handlers_product.go:1147`)
  - BFF `GET /api/seller/products?low_stock=true` → GW `GET /api/v1/seller/products?low_stock=true` (`services/product/internal/store/store.go:63`, ngưỡng `LowStockThreshold = 5`)
- RPC:
  - `ProductService.UpdateStock` (`services/product/internal/server/server.go:1769`, JWT người bán, `internalRPCs: nil` ở `auth.go:124`)
  - `ProductService.ListStockHistory` (`services/product/internal/server/stock_history.go:30`, JWT người bán/staff, `internalRPCs: nil` ở `auth.go:134`)
  - `ProductService.ListProducts` (lọc `low_stock`, `server.go:1681`)
- Event NATS:
  - `product.stock_changed` — `product` phát qua `outbox_events` (`server.go:1854`), `notification` ack an toàn.
  - `product.upserted` — `product` phát qua `outbox_events` khi sản phẩm đổi trạng thái `APPROVED` ↔ `OUT_OF_STOCK` (`server.go:1841-1845`), `search` tiêu thụ.
- Test phủ:
  - `tests/e2e/18_product_rules_test.go:TestE2E_ProductRules_AccentSearchStockSyncReactivateAndGuards`, `tests/e2e/46_a8_buyer_seller_w3b3_test.go:TestE2E_W3B3_A8_S03_S04_B15_StockHistoryPaginationAndVouchers`
  - `tests/e2e-web/21_a8_buyer_seller.test.mjs:"4. [S03 & UC-S13] Seller SKU stock patch + history + low_stock + 2-step CSV import (errors.csv formula guard & confirm)"`
- Mức hiện thực: **Đủ** (cập nhật tồn theo SKU, từ chối khi `new_stock < reserved_stock`, optimistic locking `expected_version` trả `Aborted`/`409` trên `UpdateStock`, ghi `stock_history`, tự chuyển `APPROVED` ↔ `OUT_OF_STOCK`, cảnh báo & lọc tồn thấp `<= 5`).
- Nghi lỗi:
  - `proto/nexusmart/product/v1/product.proto:72-81`, `services/gateway/internal/router/handlers_product.go:104-113,226-241` và `web/src/app/api/seller/products/[id]/route.ts:13-22,79-90`: `SKUInput` của `UpdateProduct` không có trường `expected_version`; khi người bán sửa tồn kho rồi bấm lưu form sản phẩm (`PUT /api/v1/seller/products/{id}`), `applySKUStockChange` (`services/product/internal/server/server.go:3040-3043`) fallback sang `cur.Version` nên ghi đè đồng thời (last-write-wins), bỏ qua optimistic locking (chỉ `PATCH /skus/{sku_id}/stock` có khoá lạc quan).
  - `services/product/queries/product.sql:850-863` (`CountActiveInStockSKUsByProduct` và `UpdateSKUStockOptimistic`): chỉ kiểm tra `stock > 0` / `stock = 0`, không xét `available_stock = stock - reserved_stock`; sản phẩm có toàn bộ tồn kho đang bị giữ (`stock == reserved_stock > 0`) chưa tự chuyển `OUT_OF_STOCK`.

---

## UC-S04 Xử lý đơn hàng
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - `/seller/orders` (`web/src/app/(seller)/seller/orders/page.tsx:18`, `SellerOrdersClient.tsx:582-645`) và `/seller/orders/[id]` (`web/src/app/(seller)/seller/orders/[id]/page.tsx:17`, `SellerOrderDetailClient.tsx:253-320`): xem danh sách đơn theo trạng thái/bộ lọc, bấm xác nhận chuẩn bị hàng (`CONFIRMED -> PREPARING`), bấm tạo vận đơn & in nhãn PDF A6, hoặc huỷ đơn kèm lý do (≥ 3 ký tự) khi hết hàng trước lúc hãng lấy hàng.
- BFF + Gateway REST:
  - BFF `GET /api/seller/orders`, `GET /api/seller/orders/[id]` → GW `GET /api/v1/seller/orders`, `GET /api/v1/seller/orders/{id}` (`router.go:499,502`, `handlers_order.go:833,916`)
  - BFF `POST /api/seller/orders/[id]/confirm` → GW `POST /api/v1/seller/orders/{id}/confirm` (`router.go:503`, `handlers_order.go:943`)
  - BFF `POST /api/seller/orders/[id]/ship` → GW `POST /api/v1/seller/orders/{id}/ship` (`router.go:504`, `handlers_order.go:963`)
  - BFF `GET /api/seller/orders/[id]/shipment` → GW `GET /api/v1/shipping/shipments/{order_id}` (`router.go:383`)
  - BFF `GET /api/shipping/labels/[code]` → GW `GET /api/v1/shipping/labels/{tracking_code}` (`router.go:384`, proxy sang `shipping`)
  - BFF `POST /api/seller/orders/[id]/cancel` (`web/src/app/api/seller/orders/[id]/cancel/route.ts:15-41`, kiểm tra quyền sở hữu trước qua `GET /api/v1/seller/orders/{id}`) → GW `POST /api/v1/orders/{id}/cancel` (`router.go:363`)
- RPC:
  - `OrderService.ListOrders`, `GetOrder`, `SellerConfirmOrder` (`services/order/internal/service/lifecycle.go:757`), `SellerShipOrder` (`lifecycle.go:816`), `CancelOrder` (`lifecycle.go:296`) — JWT người dùng (`internalRPCs: nil`, `auth.go:181-185`)
  - `ShippingService.CreateShipment` (`services/order/internal/service/lifecycle.go:910`, chuyển tiếp JWT người bán; `auth.go:214` cũng cho token service `order-service`), `ShippingService.GetShipment` (`auth.go:210`)
  - RPC nội bộ dùng token service từ `order-service`: `UserService.GetShopInternal` & `GetAddress` (`lifecycle.go:1060,1088`), `ShippingService.CancelShipment` (`lifecycle.go:368`), `ProductService.ReleaseStock` / `ConfirmStock` / `RestockOrderItems` (`lifecycle.go:610-648`), `PromotionService.ReleasePromotion` / `ReleasePromotionShop` (`lifecycle.go:613-645`), `PaymentService.CancelPayment` (`lifecycle.go:596`), `UserService.RecordShopViolation` (`handlers.go:1368-1378`, ghi `ORDER_CONFIRM_TIMEOUT` khi tự huỷ sau 48h).
- Event NATS:
  - `order.preparing` — `order` phát qua `outbox_events` (`lifecycle.go:783-802`), `notification` tiêu thụ (báo người mua).
  - `order.cancelled` — `order` phát qua `outbox_events`, `notification`, `shipping` (huỷ vận đơn/job), `payment` (tự tạo hoàn tiền nếu đã thanh toán) tiêu thụ.
  - `shipment.updated` / `shipment.create_failed` — `shipping` phát qua `outbox_events`, `order` và `notification` tiêu thụ; khi webhook `delivering` tới, `order` chuyển `PREPARING -> SHIPPING` và phát `order.shipped` qua outbox → `notification`; khi `delivered` phát `order.delivered` → `notification`, `payment`; khi hoàn tất phát `order.completed` → `notification`, `promotion`, `payment`.
- Test phủ:
  - `tests/e2e/02_cod_checkout_test.go:TestE2E_MultiShopCheckout_COD`, `tests/e2e/09_cancel_restock_test.go:TestE2E_CancelConfirmedCODOrder_RestocksSKU`, `tests/e2e/12_order_money_test.go:TestE2E_OrderMoneyAndLifecycleFixes`, `tests/e2e/24_notification_w2_test.go:TestNotificationW2`, `tests/e2e/42_shipping_cod_w3b_test.go:TestE2E_W3B_AsyncShipmentCreationFaultInjection`, `tests/e2e/46_a8_buyer_seller_w3b3_test.go:TestE2E_W3B3_A8_S03_S04_B15_StockHistoryPaginationAndVouchers`
  - `tests/e2e-web/13_audit_fixes.test.mjs:"5e, 5g, 5h & 5j: Shipping quote ignores client from_province_code, carrier persists on seller order, VietQR wait copy hygiene, single-shop cancel"`, `tests/e2e-web/14_returns_refunds_password.test.mjs:"6a: Full VietQR -> ship (PREPARING + sandbox label) -> return -> return label -> confirm-received -> bank-account -> admin settle -> DONE"`, `tests/e2e-web/21_a8_buyer_seller.test.mjs:"3. [S04 & UC-S15] Seller orders status_counts, picking-list, batch-ship & merged PDF labels (%PDF-, nosniff, 404 on site)"`
- Mức hiện thực: **Đủ** (theo `docs/contracts.md §6`, hệ thống nâng cấp bước tạo vận đơn tự động qua `shipping` giữ trạng thái `PREPARING` đến khi hãng lấy hàng `delivering` mới chuyển `SHIPPING`, và `DELIVERED` chuyển `COMPLETED` qua xác nhận người mua/tự động 7 ngày; đủ huỷ đơn hoàn tiền + trả tồn và job tự huỷ quá 48h `ScanAutoCancelUnconfirmedOrders` ở `services/order/internal/service/handlers.go:1316-1386,1703` kèm ghi vi phạm `ORDER_CONFIRM_TIMEOUT`).
- Nghi lỗi:
  - `services/order/internal/store/postgres.go:2240-2269` (`TransitionOrderPreparedForShipment`) và `services/shipping/internal/service/shipment_jobs.go:138-143`: khi người bán bỏ qua `/confirm` và gọi thẳng `POST /api/v1/seller/orders/{id}/ship` trên đơn `CONFIRMED`, giao dịch đồng bộ chuyển `CONFIRMED -> PREPARING` nhưng **không ghi `order.preparing` vào `outbox_events`** (và `shipping` tạo vận đơn đồng bộ cũng không phát `shipment.updated`), khiến người mua không nhận được thông báo ở bước chuẩn bị/tạo vận đơn cho tới khi hãng gửi webhook.

---

## UC-S05 Tạo voucher
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - `/seller/promotions` (`web/src/app/(seller)/seller/promotions/page.tsx:20`, `web/src/features/seller/SellerPromotionsClient.tsx:326-565`): xem danh sách voucher `SHOP`, tạo mới/sửa (mã, tên, loại cố định/phần trăm, mức giảm, giảm tối đa, đơn tối thiểu, số lượt, giới hạn mỗi khách, thời gian bắt đầu/kết thúc), bật/tạm dừng (`ACTIVE`/`PAUSED`), xoá mềm.
  - Phía người mua hiển thị và áp dụng tại `/s/[host]/vouchers` và `/s/[host]/checkout`.
- BFF + Gateway REST:
  - BFF `GET|POST /api/seller/vouchers` → GW `GET|POST /api/v1/seller/vouchers` (`router.go:481,482`, `handlers_promotion.go:608,792`)
  - BFF `PUT|DELETE /api/seller/vouchers/[id]` → GW `PUT|DELETE /api/v1/seller/vouchers/{id}` (`router.go:483,485`, `handlers_promotion.go:705,743`)
  - BFF `PATCH /api/seller/vouchers/[id]/status` → GW `PATCH /api/v1/seller/vouchers/{id}/status` (`router.go:484`, `handlers_promotion.go:713`)
  - *(Hiển thị trên site)* BFF `GET /api/vouchers`, `POST /api/vouchers/preview` → GW `GET /api/v1/vouchers`, `POST /api/v1/promotions/preview`
- RPC:
  - `PromotionService.CreateVoucher` (`services/promotion/internal/service/promotion.go:418`), `UpdateVoucher` (`vouchers_w2b.go:22`), `SetVoucherStatus` (`vouchers_w2b.go:288`), `DeleteVoucher` (`vouchers_w2b.go:350`) — JWT người bán (`internalRPCs: nil`, `auth.go:157-160`)
  - `PromotionService.ListAvailableVouchers` (`promotion.go:560`, `publicRPCs`, optional JWT)
- Event NATS:
  - CRUD voucher không phát event NATS (đồng bộ bộ đếm Redis ngay qua `syncVoucherRedis`, `promotion.go:550`). *(Liên quan sau khi khách lưu voucher: `promotion.voucher_expiring` do `promotion` publish thẳng qua `voucher_expiry_job.go:67`, `notification` tiêu thụ).*
- Test phủ:
  - `tests/e2e/26_promotion_w2b_test.go:TestE2E_PromotionW2B_VoucherLifecycle`, `tests/e2e/14_promotion_release_test.go:TestE2E_PromotionService_DirectGRPC_PartialRelease_Auth_And_ListFilter`, `tests/e2e/32_gateway_w2b_test.go:TestE2E_GatewayW2B`, `tests/e2e/34_promotion_w3a_test.go:TestE2E_PromotionW3A_D3_ReserveOrderServiceOnly_AndCheckoutWithVoucher`
  - `tests/e2e-web/16_w3a_storefront_security.test.mjs:"P2-3 & P3: SHOP voucher active/paused toggle, platform voucher rejection on site, and site-scoped active shop discounts"`, `tests/e2e-web/02_site_commerce.test.mjs:"adds site A SKU to cart, applies site A SHOP voucher, places COD order -> STOREFRONT for shop A"`
- Mức hiện thực: **Đủ** (đủ tạo/sửa/tạm dừng/xoá voucher gian hàng, chặn trùng mã `AlreadyExists`, chặn `ends_at <= starts_at`, tự vô hiệu hoá khi hết lượt qua Redis Lua nguyên tử, hiển thị ở website cửa hàng và checkout; lưu ý `docs/spec.md:122` ghi service là `Order` nhưng code đặt đúng tại `promotion`).
- Nghi lỗi: Không tìm thấy.

---

## UC-S06 Xem báo cáo doanh thu
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - `/seller` (`web/src/app/(seller)/seller/page.tsx:98-142`, `web/src/features/seller/SellerOverviewClient.tsx:153-320`): chọn khoảng thời gian (tối đa 366 ngày), xem KPI và biểu đồ theo ngày (GMV, doanh thu thực nhận, số đơn, tỷ lệ huỷ, tỷ lệ trả hàng, phân bổ trạng thái, top sản phẩm bán chạy), xuất báo cáo CSV, hiển thị trạng thái trống khi chưa có dữ liệu. *(Ngoài ra có `/seller/ai-reports` cho hỏi đáp AI `UC-AI09`).*
- BFF + Gateway REST:
  - BFF `GET /api/seller/reports` → GW `GET /api/v1/seller/reports` (`router.go:510`, `handlers_order.go:1864`)
  - BFF `GET /api/seller/reports/export` (`web/src/app/api/seller/reports/export/route.ts:11`) → GW `GET /api/v1/seller/reports/export` (`router.go:511`, `handlers_order.go:2113`)
- RPC:
  - `OrderService.GetSellerReport` (`services/order/internal/service/reports.go:230`, JWT người bán, `internalRPCs: nil` ở `auth.go:198`)
- Event NATS: Không có (truy vấn tổng hợp trực tiếp `order_db`).
- Test phủ:
  - `tests/e2e/28_w2b_order_test.go:TestE2E_W2B_Order`, `tests/e2e/32_gateway_w2b_test.go:TestE2E_GatewayW2B`
  - `tests/e2e-web/15_promotions_reports_bank.test.mjs:"7d: Seller (<=366d) & Admin (<=1825d) reports + CSV export headers + range validation"`
- Mức hiện thực: **Đủ** (đủ chọn khoảng ngày, doanh thu, số đơn, tỷ lệ huỷ, top sản phẩm, xuất CSV và trạng thái trống).
- Nghi lỗi: Không tìm thấy.

---

## UC-S07 Đăng sản phẩm có biến thể
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - `/seller/products/new` và `/seller/products/[id]` (`web/src/features/seller/ProductFormView.tsx:1220-1390`, `ProductFormView.variants.ts:9-160`): bật phân loại hàng, khai báo tối đa 3 nhóm phân loại (đặc tả yêu cầu tối đa 2), tự sinh bảng tổ hợp SKU (tối đa 100 tổ hợp), nhập giá, tồn kho, mã SKU, khối lượng và ảnh riêng cho từng biến thể; chặn lưu nếu thiếu giá/mã SKU hợp lệ.
  - Phía website cửa hàng: `SiteProductCard.tsx:355-360` hiển thị khoảng giá `min – max` qua `<Money vnd={displayPrice} maxVnd={maxDisplayPrice} />` (tính từ `web/src/lib/catalog-map.ts:757-834`), trang `/s/[host]/products/[slug]` cho chọn từng tổ hợp biến thể.
- BFF + Gateway REST:
  - BFF `POST /api/seller/products`, `PUT /api/seller/products/[id]` → GW `POST /api/v1/seller/products`, `PUT /api/v1/seller/products/{id}` (`router.go:467,468`)
  - BFF `POST /api/seller/media` → GW `POST /api/v1/seller/media` (`router.go:457`)
- RPC:
  - `ProductService.CreateProduct` (`services/product/internal/server/server.go:626`), `UpdateProduct` (`server.go:817`), `GetProduct` (`server.go:1547`, `publicRPCs`) — JWT người bán (`internalRPCs: nil` ở `auth.go:120-121`).
- Event NATS:
  - `product.created`, `product.updated`, `product.upserted` — `product` phát qua `outbox_events` (`server.go:792,1220,1231`), `search` tiêu thụ `product.upserted` (đồng bộ `min_price_vnd`, `max_price_vnd`, `sku_codes`, `colors`, `sizes`).
- Test phủ:
  - `tests/e2e/18_product_rules_test.go:TestE2E_ProductRules_AccentSearchStockSyncReactivateAndGuards`, `tests/e2e/35_product_w3a_test.go:TestE2E_ProductW3A_HiddenSKURedactionAndListProductsBySKUIDs`, `tests/e2e/47_search_b1_w3b3_test.go:TestE2E_W3B3_B1_ProductSyncRatingCategoryAndNotificationSafety`
  - `tests/e2e-web/13_audit_fixes.test.mjs:"5f: Seller can edit PENDING product without breaking status or SSR /seller/products"` *(phủ sửa sản phẩm; chưa có test e2e-web riêng kiểm chứng ma trận đa biến thể/khoảng giá)*.
- Mức hiện thực: **Đủ** (sinh bảng tổ hợp SKU đa phân loại, giá/tồn/ảnh/mã SKU riêng, hiển thị khoảng giá min–max trên thẻ sản phẩm; khi bỏ biến thể ở `UpdateProduct`, backend luôn soft-hide qua `DeactivateSKU` thành `INACTIVE` thay vì xoá cứng nên không làm hỏng đơn cũ).
- Nghi lỗi:
  - `services/product/internal/server/server.go:1029-1036` và `services/product/queries/product.sql:617-621` (`DeactivateSKU`): ẩn trực tiếp thành `INACTIVE` mà không kiểm tra/cảnh báo khi biến thể đang có `reserved_stock > 0` hoặc nằm trong đơn chưa hoàn tất (vẫn an toàn dữ liệu vì chỉ ẩn mềm, nhưng không có thông báo phân biệt như luồng ngoại lệ).

---

## UC-S08 Đăng ký sản phẩm tham gia flash sale
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - `/seller/promotions` (`web/src/app/(seller)/seller/promotions/page.tsx:23-44`, `SellerPromotionsClient.tsx`): tab Flash Sale — xem danh sách khung giờ sắp mở/đang chạy, chọn sản phẩm/SKU, nhập giá flash sale, số suất, giới hạn mua/tài khoản, gửi đăng ký và theo dõi trạng thái duyệt (`PENDING`/`APPROVED`/`REJECTED`).
- BFF + Gateway REST:
  - BFF `GET /api/seller/flash-sales` → GW `GET /api/v1/seller/flash-sales` (`router.go:486`, `handlers_promotion.go:1151`)
  - BFF `GET /api/seller/flash-sales/items` → GW `GET /api/v1/seller/flash-sales/items` (`router.go:487`, `handlers_promotion.go:1226`)
  - BFF `POST /api/seller/flash-sales/[id]/items` → GW `POST /api/v1/seller/flash-sales/{id}/items` (`router.go:489`, `handlers_promotion.go:1421`)
  - *(Liên kết duyệt UC-A07)* BFF `POST /api/admin/flash-sale-items/[id]/approve` → GW `POST /api/v1/admin/flash-sale-items/{item_id}/approve` (`router.go:586`)
- RPC:
  - `PromotionService.ListAllFlashSales` (`flash_w2b.go:186`), `ListFlashSaleItems` (`flash_w2b.go:115`), `RegisterFlashSaleItem` (`promotion.go:905`) — JWT người bán (`internalRPCs: nil`, `auth.go:163,166-167`)
  - `PromotionService.ApproveFlashSaleItem` (`promotion.go:994`, JWT staff `flash_sales.item_approve`)
  - `ProductService.GetSKUsBatch` (`publicRPCs`, `promotion` gọi trong `validateFlashSaleSKU` ở `services/promotion/internal/service/flash_w2b.go:38`)
  - `ProductService.GetCategoryDescendants` (RPC nội bộ dùng token service `promotion-service` khi kiểm tra phạm vi danh mục, `auth.go:113`, `flash_w2b.go:84`)
- Event NATS: Không phát event NATS (sau khi admin duyệt, `promotion` khởi tạo suất trên Redis qua `InitFlashItemSlots`, `promotion.go:1081`).
- Test phủ:
  - `tests/e2e/06_flash_sale_test.go:TestE2E_FlashSale_1000Concurrent_100Slots`, `tests/e2e/14_flash_sale_stock_reserve_2b_test.go:TestE2E_FlashSaleStockReserve_Phase2b`, `tests/e2e/26_promotion_w2b_test.go:TestE2E_PromotionW2B_FlashSaleValidationRejections`, `tests/e2e/32_gateway_w2b_test.go:TestE2E_GatewayW2B`
  - `tests/e2e-web/13_audit_fixes.test.mjs:"5d: Flash sale on site host renders approved slot & supports VietQR checkout with flash_sale_item_id"`, `tests/e2e-web/15_promotions_reports_bank.test.mjs:"7c & 7g: Flash sale disallows COD, enforces ~5m VietQR TTL, and per_user_limit=1 opt-out falls back to shop discount + COD"`, `tests/e2e-web/16_w3a_storefront_security.test.mjs:"D8/A3: Flash sale filters hidden/deleted products on site /flash-sale & gateway sku_ids >200 returns 400"`
- Mức hiện thực: **Một phần** — đạt kiểm tra giá flash sale phải `< min_price_30d_vnd`, đạt mức giảm tối thiểu, đúng danh mục, không trùng khung giờ, đủ `available_stock >= total_slots` lúc đăng ký và lúc duyệt; **thiếu bước 5 Luồng chính** (`docs/spec.md:125`): không khoá trước số suất từ tồn kho SKU (`flash_sale_reserved_stock` giữ `0` theo chú thích ở `services/promotion/internal/service/flash_w2b.go:24` và `tests/e2e/14_flash_sale_stock_reserve_2b_test.go:23-24`, thay bằng giữ tồn nguyên tử lúc checkout).
- Nghi lỗi:
  - `services/promotion/internal/service/flash_w2b.go:24` và `services/promotion/internal/service/promotion.go:1062-1091`: chủ động bỏ khoá trước tồn kho flash sale (`flash_sale_reserved_stock = 0`) khác với `docs/spec.md:125` bước 5, khiến đơn thường vẫn có thể tiêu thụ hết tồn kho trước khi khung giờ flash sale kết thúc.

---

## UC-S09 Chat với khách và trả lời tự động
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - `/seller/chat` (`web/src/app/(seller)/seller/chat/page.tsx`, `SellerChatClient.tsx:119-160,252-285,1589-1600`): xem danh sách hội thoại, lọc `Tất cả`/`Chưa đọc`/`Chưa trả lời` (`unreplied_only=true`), nhắn realtime qua WebSocket (chữ, ảnh, product card, order card, voucher card `MESSAGE_KIND_VOUCHER`), dùng câu trả lời nhanh (`quick_replies`), gọi gợi ý câu trả lời AI (`UC-AI10`), chặn/bỏ chặn người mua spam, xem tỷ lệ & thời gian phản hồi 30 ngày.
  - `/seller/profile?tab=autoreply` (`web/src/app/(seller)/seller/profile/SellerProfileClient.tsx:99,916`): cấu hình tin chào tự động, tin nhắn ngoài giờ làm việc, quy tắc theo từ khoá, mẫu trả lời nhanh và bật/tắt AI gợi ý.
- BFF + Gateway REST:
  - BFF `GET /api/seller/chat/conversations` → GW `GET /api/v1/seller/chat/conversations` (`handlers_chat.go:236,866`)
  - BFF `GET|POST /api/seller/chat/conversations/[id]/messages` → GW `GET|POST /api/v1/chat/conversations/{id}/messages` (`handlers_chat.go:227-228`)
  - BFF `POST /api/seller/chat/conversations/[id]/read` → GW `POST /api/v1/chat/conversations/{id}/read` (`handlers_chat.go:229`)
  - BFF `POST /api/seller/chat/ws-ticket` → GW `POST /api/v1/chat/ws-ticket` (`handlers_chat.go:230`) + WS `GET /api/v1/chat/ws` (`handlers_chat.go:209`)
  - BFF `GET|PUT /api/seller/chat/auto-reply` → GW `GET|PUT /api/v1/seller/chat/auto-reply` (`handlers_chat.go:237-238,916,945`)
  - BFF `GET|POST /api/seller/chat/blocked-buyers`, `DELETE /api/seller/chat/blocked-buyers/[buyerId]` → GW `/api/v1/seller/chat/blocked-buyers*` (`handlers_chat.go:239-241,1020-1098`)
  - BFF `GET /api/seller/chat/response-stats` (`web/src/app/api/seller/chat/response-stats/route.ts:9`) → GW `GET /api/v1/shops/{id}/response-stats` (`router.go:234`, `handlers_chat.go:1129`)
  - *(AI gợi ý UC-AI10)* BFF `POST /api/seller/assistant/suggest-reply`, `GET|PUT /api/seller/assistant/settings`, `POST /api/seller/assistant/suggest-reply/feedback`, `GET /api/seller/assistant/suggest-reply/stats` → GW `/api/v1/seller/assistant/*` (`handlers_assistant.go:176-180`)
- RPC:
  - `ChatService.ListConversations`, `ListMessages`, `SendMessage`, `MarkRead`, `CreateWSTicket`, `GetAutoReplyConfig`, `UpsertAutoReplyConfig`, `BlockBuyer`, `UnblockBuyer`, `ListBlockedBuyers` — JWT người dùng (`internalRPCs: nil`, `auth.go:236-247`)
  - `ChatService.ExchangeWSTicket`, `GetShopResponseStats` (`publicRPCs`, `services/chat/internal/service/chat.go:919`)
  - `ProductService.ListBannedKeywords` (RPC nội bộ dùng token service `chat-service`, `auth.go:128`)
  - `AssistantService.SuggestReply`, `GetShopSettings`, `UpdateShopSettings`, `RecordReplySuggestionFeedback`, `GetReplySuggestionStats` (JWT người bán, `internalRPCs: nil`, `auth.go:255,260-263`)
- Event NATS:
  - `chat.message_created` — `chat` phát qua `outbox_events` (`aggregate_id = conversation_id`, `services/chat/internal/store/pg_store.go:354-368`) khi gửi tin nhắn người thật lúc người nhận offline (không phát cho auto-reply), `notification` tiêu thụ (in-app + Web Push).
  - Đồng bộ WebSocket đa replica dùng Redis Pub/Sub nội bộ trong `chat` (`services/chat/internal/hub/hub.go:447,510`).
- Test phủ:
  - `tests/e2e/17_chat_test.go:TestE2E_Chat_RESTAutoReplyWebSocketSyncAndRBAC`, `tests/e2e/18_assistant_test.go:TestE2E_Assistant_SSERAGToolsHandoffSellerAndGuardrails`
  - `tests/e2e-web/06_search_chat_assistant.test.mjs:"b) Site host chat (bach-dang) & seller chat BFF on root: 401/404 guards, conversation/messages/ws-ticket, CSRF, cross-buyer & cross-seller isolation, auto-reply"`, `tests/e2e-web/07_returns_seller_admin.test.mjs:"b) Seller real pages (/seller/chat, /seller/profile, /seller/engagement, /seller/ai-reports) & Seller AI BFF on ROOT_HOST + RBAC/CSRF"`
  - *(Chưa tìm thấy test E2E phủ trực tiếp `blocked-buyers`, `quick_replies`, `response-stats`, và gửi `MESSAGE_KIND_VOUCHER`).*
- Mức hiện thực: **Đủ** (đủ hộp chat, lọc chưa trả lời, gửi product card/voucher card, cài tin chào/ngoài giờ/trả lời nhanh, chặn spam, tính tỷ lệ & thời gian phản hồi 30 ngày, gợi ý trả lời AI).
- Nghi lỗi: Không tìm thấy.

---

## UC-S10 Xử lý yêu cầu trả hàng hoàn tiền
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - `/seller/returns` (`web/src/app/(seller)/seller/returns/page.tsx:13`, `SellerReturnsClient.tsx`): xem danh sách & chi tiết yêu cầu trả hàng/đổi hàng, xem lý do & ảnh bằng chứng người mua, chọn phản hồi (`ACCEPT_REFUND`, `ACCEPT_RETURN`, `EXCHANGE`, hoặc `REJECT` kèm lý do/ảnh bằng chứng), theo dõi vận đơn chiều ngược, xác nhận đã nhận hàng trả (`confirm-received`) hoặc khiếu nại hàng trả sai/hư (`dispute`).
- BFF + Gateway REST:
  - BFF `GET /api/seller/returns`, `GET /api/seller/returns/[id]` → GW `GET /api/v1/seller/returns`, `GET /api/v1/seller/returns/{id}` (`router.go:505-506`, `handlers_order.go:1516,1520`)
  - BFF `POST /api/seller/returns/[id]/respond` → GW `POST /api/v1/seller/returns/{id}/respond` (`router.go:507`, `handlers_order.go:1544`)
  - BFF `POST /api/seller/returns/[id]/confirm-received` → GW `POST /api/v1/seller/returns/{id}/confirm-received` (`router.go:508`, `handlers_order.go:1580`)
  - BFF `POST /api/seller/returns/[id]/dispute` → GW `POST /api/v1/seller/returns/{id}/dispute` (`router.go:509`, `handlers_order.go:1594`)
  - BFF `GET /api/seller/orders/[id]/evidence/[name]` → GW `GET /api/v1/orders/{id}/evidence/{name}` (`router.go:368`)
- RPC:
  - `OrderService.ListReturnRequests`, `GetReturnRequest`, `RespondReturn` (`services/order/internal/service/returns.go:461`), `ConfirmReturnReceived` (`returns.go:709`), `DisputeReturnGoods` (`returns.go:768`) — JWT người bán (`internalRPCs: nil`, `auth.go:190-196`)
  - RPC nội bộ dùng token service từ `order-service`: `ShippingService.CreateReturnShipment`, `CancelShipment`, `GetShipment` (`auth.go:210-212`, `returns.go:1035`), `PaymentService.CreateRefund`, `RecordReturnShippingFee` (`services/payment/src/auth.rs:91,95`, `returns.go:1260-1397`), `ProductService.ConfirmStock`, `RestockOrderItems` (`auth.go:111-112`, `returns.go:1377`), `PromotionService.ReleasePromotionShop` (`auth.go:153`, `returns.go:1364`), `UserService.GetShopInternal`, `GetAddress` (`auth.go:45,50`).
- Event NATS:
  - `order.return_updated` — `order` phát qua `outbox_events` (`aggregate_id = order_id`), `notification` tiêu thụ (thông báo người bán khi có yêu cầu mới/leo thang và người mua ở mọi bước).
  - `order.returned` — `order` phát qua `outbox_events` khi vào `REFUNDING`, `payment` và `notification` tiêu thụ.
  - `shipment.updated` (`direction="RETURN"`) — `shipping` phát qua `outbox_events`, `order` (`AWAITING_SHIPMENT -> IN_TRANSIT -> RECEIVED`) và `notification` tiêu thụ.
  - `payment.refunded`, `payment.refund_settled`, `payment.refund_rejected` — `payment` phát qua `outbox_events`, `order` và `notification` tiêu thụ.
- Test phủ:
  - `tests/e2e/19_order_depth_test.go:TestE2E_OrderDepth_ShippingZaloPayReturnsComplaintsAndReconciliation`, `tests/e2e/19_order_returns_test.go:TestE2E_OrderW2AReturnsAndShipments` và `TestE2E_OrderW2A_Review2EdgeCases`, `tests/e2e/21_shipping_ops_test.go:TestE2E_ShippingW2AOps`, `tests/e2e/28_w2b_order_test.go:TestE2E_W2B_Order`
  - `tests/e2e-web/07_returns_seller_admin.test.mjs:"a) Buyer return lifecycle on bach-dang: COD -> ship/deliver -> POST/GET /api/orders/[id]/return, isolation, seller respond & buyer escalate"`, `tests/e2e-web/14_returns_refunds_password.test.mjs:"6a: Full VietQR -> ship (PREPARING + sandbox label) -> return -> return label -> confirm-received -> bank-account -> admin settle -> DONE"`
- Mức hiện thực: **Đủ** (đủ thông báo, xem bằng chứng ảnh, 4 phương án phản hồi, tạo vận đơn chiều ngược, xác nhận nhận lại hàng + hoàn tiền + trả tồn, tranh chấp hàng hoàn, job quá 3 ngày không phản hồi `ScanReturnDeadlines` tự động chấp nhận trả hàng ở `returns.go:1767`, `handlers.go:1705`). *(Ghi chú: bằng chứng hiện hỗ trợ ảnh, chưa hỗ trợ video; khi người bán `REJECT`, đơn sang `REJECTED` chờ người mua bấm `EscalateReturn` trong 3 ngày theo `docs/contracts.md §6` thay vì tự chuyển `ESCALATED`).*
- Nghi lỗi: Không tìm thấy.

---

## UC-S11 Xem hiệu quả và điểm phạt gian hàng
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - Không có trang hiệu quả gian hàng hợp nhất riêng; các dữ liệu hiện có nằm rải rác:
    - `/seller/profile?tab=violations` (`web/src/app/(seller)/seller/profile/page.tsx:28`, `SellerProfileClient.tsx:210-227,919-924`): xem danh sách bản ghi vi phạm (`PROHIBITED_CATEGORY_PRODUCT`, `ORDER_CONFIRM_TIMEOUT`, `PRICE_INFLATION`) kèm đối tượng tham chiếu và lý do.
    - `/seller` (`SellerOverviewClient.tsx`): xem tỷ lệ huỷ (`cancel_rate_bps`) và tỷ lệ trả hàng (`return_rate_bps`) từ báo cáo đơn.
    - `/seller/chat` (`SellerChatClient.tsx`): xem tỷ lệ và thời gian phản hồi chat (`response_rate_pct`).
- BFF + Gateway REST:
  - BFF `GET /api/seller/violations` (`web/src/app/api/seller/violations/route.ts:10`) → GW `GET /api/v1/seller/violations` (`router.go:431`, `handlers_user.go:2390`)
  - BFF `GET /api/seller/reports` → GW `GET /api/v1/seller/reports` (`router.go:510`)
  - BFF `GET /api/seller/chat/response-stats` → GW `GET /api/v1/shops/{id}/response-stats` (`router.go:234`)
  - *(Công khai, chưa có BFF seller riêng)* GW `GET /api/v1/shops/{id}/rating-summary` (`router.go:233`)
- RPC:
  - `UserService.ListShopViolations` (`services/user/internal/service/shop_violations.go:193`, JWT người bán/staff, `internalRPCs: nil` ở `auth.go:104`)
  - `UserService.RecordShopViolation` (`shop_violations.go:86`, RPC nội bộ chỉ nhận token service `product-service`, `order-service`, `promotion-service` theo `auth.go:48`)
  - `OrderService.GetSellerReport` (JWT người bán), `ChatService.GetShopResponseStats` (`publicRPCs`), `ProductService.GetShopRatingSummary` (`publicRPCs`)
- Event NATS: Không có event NATS riêng cho điểm phạt/khiếu nại vi phạm (vi phạm ghi qua gRPC đồng bộ; riêng khoá/mở khoá gian hàng phát `user.shop_status_changed` qua outbox của `user`).
- Test phủ:
  - `tests/e2e/`: **KHÔNG CÓ** test E2E cho `GET /api/v1/seller/violations` / `RecordShopViolation` *(chỉ có unit test ở `services/gateway/internal/router/b1_shop_violations_test.go`; riêng `rating-summary` phủ ở `tests/e2e/56_shop_trust_test.go:TestE2E_UCB21_ShopTrustMetrics`)*.
  - `tests/e2e-web/`: **KHÔNG CÓ**.
- Mức hiện thực: **Một phần** — mới ghi nhận và hiển thị danh sách sự kiện vi phạm (`shop_violations`), tỷ lệ huỷ đơn và tỷ lệ phản hồi chat; **thiếu so với `docs/spec.md:128`**:
  - Chưa có trang hiệu quả gian hàng hợp nhất hiển thị đồng thời điểm đánh giá sao shop, tỷ lệ phản hồi, tỷ lệ huỷ và **tỷ lệ giao trễ** (chưa tính chỉ số giao trễ trong `order`/`shipping`).
  - Chưa có **điểm phạt dạng số** (`penalty_points`) và cơ chế **hạn chế quyền lợi theo mức điểm phạt** (`shop_violations` ở `services/user/internal/db/models.go:172` không có cột điểm số hay bảng ngưỡng hạn chế).
  - Chưa có luồng **khiếu nại điểm phạt** để người bán gửi admin xem lại (Luồng ngoại lệ).
- Nghi lỗi: Không tìm thấy lỗi trong phần đã triển khai (các hạng mục trên là phần chưa xây dựng).

---

## UC-S12 Trang trí gian hàng
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - `/seller/site` (`web/src/app/(seller)/seller/site/page.tsx:61`, `SellerSiteEditorClient.tsx`): chọn 1 trong 8 mẫu Template JSON v2, tải logo/ảnh bìa/banner, tuỳ biến các section & ghim sản phẩm nổi bật, chọn màu nhấn/font/sáng-tối, cấu hình menu & SEO, lưu nháp, xuất bản và rollback phiên bản.
  - `/seller/site/preview`: xem trước bản nháp website cửa hàng.
  - `/seller/site/domains`: thêm, kiểm tra DNS và xoá tên miền riêng.
  - `/seller/site/pages`, `/seller/site/pages/new`, `/seller/site/pages/[id]`: quản lý & xuất bản trang nội dung CMS.
  - `/seller/products/collections`, `/new`, `/[id]` (`web/src/app/(seller)/seller/products/collections/page.tsx:15`): tạo danh mục/bộ sưu tập riêng của cửa hàng (thủ công hoặc tự động) và chọn sản phẩm hiển thị.
- BFF + Gateway REST:
  - BFF `GET /api/site-templates`, `GET /api/site-templates/[id]` → GW `GET /api/v1/site-templates`, `GET /api/v1/site-templates/{id}` (`router.go:247`)
  - BFF `GET /api/seller/site`, `PUT /api/seller/site/draft`, `POST /api/seller/site/apply-template`, `POST /api/seller/site/publish`, `POST /api/seller/site/rollback`, `GET /api/seller/site/versions` → GW `/api/v1/seller/site*` (`router.go:438-442,454`, `handlers_site.go:181-309`, `handlers_t.go:109`)
  - BFF `GET|POST /api/seller/site/domains`, `POST /api/seller/site/domains/[id]/check`, `DELETE /api/seller/site/domains/[id]` → GW `/api/v1/seller/site/domains*` (`router.go:443-446`, `handlers_site.go:625`)
  - BFF `GET|POST /api/seller/site/pages`, `GET|PUT|DELETE /api/seller/site/pages/[id]`, `POST /api/seller/site/pages/[id]/(publish|unpublish)` → GW `/api/v1/seller/site/pages*` (`router.go:447-453`, `handlers_site_pages.go:197-417`)
  - BFF `GET|POST /api/seller/collections`, `GET|PUT|DELETE /api/seller/collections/[id]`, `PUT /api/seller/collections/[id]/products` → GW `/api/v1/seller/collections*` (`router.go:459-464`, `handlers_collections.go:296-575`)
  - BFF `POST /api/seller/media` → GW `POST /api/v1/seller/media` (`handlers_media.go:33-120`: kiểm JPG/PNG/WebP, ≤ 5 MiB, ≤ 6000 px, ≤ 40 MP, chặn SVG/SSRF)
- RPC:
  - `UserService.ListSiteTemplates`, `GetSiteTemplate`, `GetSiteByHost`, `GetSiteByShop` (`publicRPCs`); `GetSiteDraft` (`sites.go:197`), `SaveSiteDraft` (`sites.go:224`), `ApplySiteTemplate` (`site_templates.go:172`), `PublishSite` (`sites.go:440`), `RollbackSite` (`sites.go:657`), `ListSiteVersions` (`sites.go:764`), `AddCustomDomain` (`domains.go:128`), `CheckCustomDomain` (`domains.go:806`), `RemoveCustomDomain` (`domains.go:1098`), `ListSiteDomains` (`domains.go:100`), `ListSitePages`..`DeleteSitePage` (`site_pages.go:214-453`) — JWT người bán (`internalRPCs: nil`, `auth.go:81-99`)
  - `ProductService.CreateCollection`, `UpdateCollection`, `DeleteCollection`, `SetCollectionProducts` (`collections.go:36-284`, JWT người bán, `internalRPCs: nil`, `auth.go:139-142`), `GetCollection`, `ListCollections` (`publicRPCs`)
- Event NATS: Không phát event NATS (web BFF gọi `revalidateSellerSitePagesCache` làm mới cache SSR khi xuất bản/cập nhật).
- Test phủ:
  - `tests/e2e/13_sites_backend_test.go:TestE2E_SitesBackend_ValidationLifecycleRBACAndAudit`, `tests/e2e/15_custom_domains_test.go:TestE2E_CustomDomains_LifecycleValidationRBACAndPrimary`, `tests/e2e/20_site_templates_test.go:TestE2E_SiteTemplates_DiscoveryApplyPublishRollbackSecurityAndRBAC`, `tests/e2e/51_collections_w2_test.go:TestE2E_W2_Collections_ManualSmartStockRealtimeAndIDOR`, `tests/e2e/52_site_pages_nav_seo_w2_test.go:TestE2E_W2_SitePages_Navigation_SEO_LifecycleAndSecurity`
  - `tests/e2e-web/04_site_lifecycle_and_seo.test.mjs:"seller draft/publish/rollback lifecycle, cross-seller RBAC, theme validation, empty-section noindex, and admin suspend/unsuspend (pages + APIs)"`, `tests/e2e-web/05_custom_domains.test.mjs:"h) Seller and Admin domain management BFF routes on ROOT_HOST enforce RBAC, CSRF, and list ACTIVE custom domain"`, `tests/e2e-web/08_site_templates.test.mjs:"b) Ephemeral seller applies template, customizes draft, publishes live site, validates XSS/SVG/SSRF rejection, RBAC & CSRF (always suspends in finally)"`, `tests/e2e-web/23_wave2_customers_collections_pages.test.mjs:"2. Site host serves /collections/[slug], /pages/[slug], /about, /policies, /sitemap.xml, SEO/nav & tenant BFF; seller customers CRM works with cross-shop isolation"`
- Mức hiện thực: **Đủ** (đã mở rộng thành trình thiết kế website cửa hàng độc lập gồm logo/banner/8 template/bộ sưu tập riêng/ghim sản phẩm nổi bật/xem trước/xuất bản/rollback/CMS/tên miền riêng; kiểm định dạng & kích thước ảnh và chặn XSS/SVG/SSRF; chỉ không có kiểm duyệt tự động nội dung ảnh NSFW).
- Nghi lỗi: Không tìm thấy.

---

## UC-S13 Đăng sản phẩm hàng loạt bằng file
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - Hộp thoại nhập CSV trên `/seller/products` (`web/src/features/seller/SellerProductsClient.tsx:83-105`): chọn danh mục để tải file CSV mẫu, chọn chế độ tạo mới (`CREATE`) hoặc cập nhật (`UPSERT`), tải file CSV (≤ 1 MiB, ≤ 1.000 dòng), theo dõi job nền kiểm tra từng dòng, xem số dòng hợp lệ & bảng lỗi từng dòng, tải `errors.csv` về sửa, bấm xác nhận để tạo sản phẩm hợp lệ vào hàng chờ duyệt `PENDING`.
- BFF + Gateway REST:
  - BFF `GET /api/seller/products/import/template` → GW `GET /api/v1/seller/products/import/template` (`router.go:473`, `handlers_product.go:1335`)
  - BFF `POST /api/seller/products/import` → GW `POST /api/v1/seller/products/import` (`router.go:474`, `handlers_product.go:1459`)
  - BFF `GET /api/seller/products/import/[jobId]` → GW `GET /api/v1/seller/products/import/{job_id}` (`router.go:475`, `handlers_product.go:1483`)
  - BFF `GET /api/seller/products/import/[jobId]/rows` → GW `GET /api/v1/seller/products/import/{job_id}/rows` (`router.go:476`, `handlers_product.go:1508`)
  - BFF `GET /api/seller/products/import/[jobId]/errors.csv` → GW `GET /api/v1/seller/products/import/{job_id}/errors.csv` (`router.go:477`, `handlers_product.go:1602`)
  - BFF `POST /api/seller/products/import/[jobId]/confirm` → GW `POST /api/v1/seller/products/import/{job_id}/confirm` (`router.go:478`, `handlers_product.go:1676`)
- RPC:
  - `ProductService.CreateProductImportJob` (`services/product/internal/server/import_job.go:116`), `GetProductImportJob` (`import_job.go:212`), `ListProductImportRows` (`import_job.go:238`), `ConfirmProductImportJob` (`import_job.go:306`) — JWT người bán (`internalRPCs: nil`, `auth.go:135-138`)
  - `ProductService.ListCategories` (dùng tại gateway khi tạo file mẫu theo danh mục)
- Event NATS:
  - Khi worker nền xác nhận job (`processConfirmingImportJob`): phát `product.created` (`import_job.go:864`), `product.upserted` (`import_job.go:1169`), `product.updated` (`import_job.go:1178`) qua `outbox_events` của `product`; `search` tiêu thụ `product.upserted`.
- Test phủ:
  - `tests/e2e/46_a8_buyer_seller_w3b3_test.go:TestE2E_W3B3_A8_UC_S13_BulkCSVImport`
  - `tests/e2e-web/21_a8_buyer_seller.test.mjs:"4. [S03 & UC-S13] Seller SKU stock patch + history + low_stock + 2-step CSV import (errors.csv formula guard & confirm)"`
- Mức hiện thực: **Đủ** (đủ tải mẫu theo danh mục, tải file CSV, kiểm tra nền theo dòng, từ chối file sai mẫu/vượt giới hạn, chỉ nhập dòng hợp lệ, tải file lỗi chống CSV formula injection, xác nhận đưa vào `PENDING` có báo cáo nhập).
- Nghi lỗi: Không tìm thấy.

---

## UC-S14 Quản lý nhân viên gian hàng
- Vai trò: Người bán (chủ gian hàng).
- Các bước trên UI: không có UI.
- BFF + Gateway REST: không tìm thấy.
- RPC: không tìm thấy *(chỉ có `UserService.AdminCreateStaffUser` tại `services/user/internal/service/governance.go:242` dành cho nhân viên nội bộ của sàn thuộc `UC-A11`, không có mời/gán vai trò/thu hồi phiên cho nhân viên gian hàng)*.
- Event NATS: không tìm thấy.
- Test phủ: `tests/e2e/`: **KHÔNG CÓ**; `tests/e2e-web/`: **KHÔNG CÓ**.
- Mức hiện thực: **Chưa có** (chưa triển khai bất kỳ bước nào của `docs/spec.md:131`: mời nhân viên theo email, phân vai trò xử lý đơn/sản phẩm/CSKH/kế toán, chặn nhân viên không có quyền tài chính xem số dư/rút tiền, ghi nhận người thực hiện và thu hồi phiên ngay).
- Nghi lỗi: Không áp dụng (chưa triển khai).

---

## UC-S15 Xử lý đơn và in nhãn hàng loạt
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - `/seller/orders` (`web/src/app/(seller)/seller/orders/page.tsx:18`, `SellerOrdersClient.tsx:667-715,1265`): lọc đơn theo trạng thái, hãng vận chuyển, từ khoá và hạn giao (`due_before`); chọn nhiều đơn (tối đa 50 đơn/lô), bấm tạo vận đơn hàng loạt (`batch-ship`) và xem kết quả từng đơn (queued/skipped + lý do), xem/in danh sách nhặt hàng (`picking-list`) gom theo SKU, và tải file PDF A6 gộp nhiều nhãn vận đơn.
- BFF + Gateway REST:
  - BFF `GET /api/seller/orders` → GW `GET /api/v1/seller/orders` (hỗ trợ `status`, `statuses`, `carrier_code`, `due_before`, `include_status_counts`, `router.go:499`)
  - BFF `POST /api/seller/orders/batch-ship` (`web/src/app/api/seller/orders/batch-ship/route.ts:14`) → GW `POST /api/v1/seller/orders/batch-ship` (`router.go:500`, `handlers_order.go:1219`)
  - BFF `POST /api/seller/orders/picking-list` → GW `POST /api/v1/seller/orders/picking-list` (`router.go:501`, `handlers_order.go:1274`)
  - BFF `POST /api/shipping/labels/batch` → GW `POST /api/v1/shipping/labels/batch` (`router.go:391`, proxy HTTP sang `shipping` `/labels/batch` ở `services/shipping/internal/webhook/batch_label_handler.go:26`, trả `application/pdf`)
- RPC:
  - `OrderService.ListOrders`, `BatchShipOrders` (`services/order/internal/service/batch_ship.go:23`), `GetPickingList` (`batch_ship.go:344`) — JWT người bán (`internalRPCs: nil`, `auth.go:182,203-204`)
  - `ShippingService.CreateShipment` (`EnqueueOnly: true`, gọi từ `order` với JWT người bán tại `batch_ship.go:200-213`; `auth.go:214` cũng cho token service `order-service`)
  - RPC nội bộ dùng token service từ `order-service`: `UserService.GetShopInternal`, `UserService.GetAddress` (`batch_ship.go:59`), `ShippingService.CancelShipment` (bù trừ khi đơn bị huỷ đồng thời, `batch_ship.go:247`).
- Event NATS:
  - `shipment.updated` (`status="created"` khi job nền `shipment_create_jobs` tạo vận đơn thành công) và `shipment.create_failed` (khi cạn retry) — `shipping` phát qua `outbox_events` (`services/shipping/internal/store/shipment_jobs.go:364-374,482`), `order` và `notification` tiêu thụ.
- Test phủ:
  - `tests/e2e/46_a8_buyer_seller_w3b3_test.go:TestE2E_W3B3_A8_UC_S15_BatchShipPickingListAndBatchPDFLabels`
  - `tests/e2e-web/21_a8_buyer_seller.test.mjs:"3. [S04 & UC-S15] Seller orders status_counts, picking-list, batch-ship & merged PDF labels (%PDF-, nosniff, 404 on site)"`
- Mức hiện thực: **Đủ** (đủ lọc trạng thái/hãng/hạn giao, chọn lô tối đa 50 đơn, xếp hàng job nền tạo vận đơn, loại đơn vừa huỷ và báo riêng đơn lỗi không chặn đơn khác, gộp nhãn 1 file PDF A6, và picking list gom theo SKU).
- Nghi lỗi: Không tìm thấy.

---

## UC-S16 Trả lời đánh giá của người mua
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - `/seller/engagement` (`web/src/app/(seller)/seller/engagement/page.tsx:37`, `SellerInteractionClient.tsx:92,223-249,385-410`): chỉ có tab `Đánh giá` **chỉ-đọc** liệt kê sản phẩm có đánh giá và nạp tóm tắt AI (`review-summary`); không có danh sách đánh giá từng khách lọc theo số sao/chưa trả lời, không có form trả lời hoặc sửa phản hồi, không có nút AI gợi ý trả lời đánh giá, không có nút báo cáo đánh giá sai sự thật.
- BFF + Gateway REST: không tìm thấy route trả lời/sửa phản hồi/báo cáo đánh giá. *(Chỉ có BFF chỉ-đọc `GET /api/seller/products/[id]/review-summary` → GW `GET /api/v1/products/{id}/review-summary`, và công khai `GET /api/v1/products/{id}/reviews`).*
- RPC: không tìm thấy RPC trả lời đánh giá hay báo cáo đánh giá trong `proto/nexusmart/product/v1/product.proto` (`services/product/internal/server/reviews.go` chỉ triển khai `CreateReview`, `ListProductReviews`, `ListOrderReviews`, `GetShopRatingSummary`).
- Event NATS: không tìm thấy.
- Test phủ: `tests/e2e/`: **KHÔNG CÓ**; `tests/e2e-web/`: **KHÔNG CÓ** *(trang `/seller/engagement` chỉ được kiểm tra mở 200 và xem `review-summary` ở `07_returns_seller_admin.test.mjs`, không có luồng trả lời đánh giá)*.
- Mức hiện thực: **Chưa có** (UI mới dừng ở xem tóm tắt đánh giá AI đọc-chỉ; thiếu toàn bộ luồng chính, luồng ngoại lệ và hậu điều kiện của `docs/spec.md:133`: lọc theo sao/chưa trả lời, viết/sửa phản hồi trong 24h, chặn nội dung vi phạm, thông báo người mua, báo cáo đánh giá sai sự thật).
- Nghi lỗi: Không áp dụng (chưa triển khai).

---

## UC-S17 Khai báo tài khoản ngân hàng và xem sổ số dư
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - `/seller/finance` (`web/src/app/(seller)/seller/finance/page.tsx:20`, `web/src/features/seller/SellerFinanceClient.tsx:201-355,836`): khai báo hoặc đổi tài khoản ngân hàng, nhập OTP gửi qua email để xác thực, xem trạng thái (`PENDING_OTP`/`PENDING_ADMIN_REVIEW`/`VERIFIED`) và thông báo khoá rút tiền 24 giờ khi đổi tài khoản; xem số dư chờ (`pending_vnd`), số dư khả dụng (`available_vnd`), đang rút (`payout_pending_vnd`), tổng doanh thu và tra cứu sổ giao dịch chi tiết (tiền đơn hàng, phí sàn, phí vận chuyển, hoàn tiền, rút tiền).
- BFF + Gateway REST:
  - BFF `GET|POST /api/seller/bank-account` → GW `GET|POST /api/v1/seller/bank-account` (`router.go:432,435`, `handlers_user.go:1884,1900`)
  - BFF `POST /api/seller/bank-account/verify-otp` → GW `POST /api/v1/seller/bank-account/verify-otp` (`router.go:436`, `handlers_user.go:1931`)
  - BFF `GET /api/seller/balance` → GW `GET /api/v1/seller/balance` (`router.go:514`, `handlers_payment.go:728`)
  - BFF `GET /api/seller/ledger` → GW `GET /api/v1/seller/ledger` (`router.go:515`, `handlers_payment.go:1324`)
  - *(Duyệt admin khi tên không khớp)* BFF `GET /api/admin/shops/[id]/bank-account`, `POST /api/admin/shops/[id]/bank-account/review` → GW `/api/v1/admin/shops/{id}/bank-account*` (`router.go:546-547`)
- RPC:
  - `UserService.AddShopBankAccount` (`services/user/internal/service/bank_account.go:191`), `VerifyShopBankAccountOTP` (`bank_account.go:378`), `GetShopBankAccount` (`bank_account.go:568`) — JWT người bán (`internalRPCs: nil`, `auth.go:68-70`)
  - `UserService.AdminReviewShopBankAccount` (`bank_account.go:627`, JWT staff `shops.bank_review`, `auth.go:71`)
  - `UserService.GetShopBankAccountForPayout` (`bank_account.go:764`, RPC nội bộ dùng token service `payment-service` khi chi trả, `auth.go:49`)
  - `PaymentService.GetSellerBalance` (`services/payment/src/grpc.rs:534`), `ListSellerLedger` (`grpc.rs:996`) — JWT người bán (không nằm trong `SERVICE_METHOD_ALLOWLIST` ở `services/payment/src/auth.rs:87-96`)
- Event NATS:
  - `user.shop_bank_account_otp` — `user` **publish thẳng** qua NATS (`s.pub.PublishShopBankAccountOTP`, không ghi `outbox_events`, `bank_account.go:333-342`), `notification` tiêu thụ (gửi email OTP, che `otp` khi vào DLQ).
  - Sổ số dư được cập nhật từ `order.delivered`, `order.completed`, `order.cancelled`, `order.returned` (`order` outbox → `payment` consumer) và `payment.payout_decided` (`payment` outbox → `notification`).
- Test phủ:
  - `tests/e2e/29_payment_w2b_test.go:TestPaymentW2bSellerLedgerMatchesBalanceAndIsolation`, `tests/e2e/29_seller_payouts_test.go:TestE2E_SellerPayouts_TwoStepFlow_BankChecks_And_RBAC`, `tests/e2e/30_user_bank_stats_test.go:TestUserW2BDirectGRPC` và `TestUserW2BBankAccountGatewayAndMailpit`, `tests/e2e/32_gateway_w2b_test.go:TestE2E_GatewayW2B`, `tests/e2e/33_notification_w2b_test.go:TestNotificationW2B`, `tests/e2e/38_user_w3a_test.go:TestUserW3A_D5D6_BankAccountReviewAndOwnerNameGuard`, `tests/e2e/39_gateway_w3a_test.go:TestE2E_GatewayW3A`
  - `tests/e2e-web/15_promotions_reports_bank.test.mjs:"7e: Ephemeral seller bank account (mismatch -> PENDING_ADMIN_REVIEW -> approve; change -> VERIFIED + 24h lock) & seller ledger"`
- Mức hiện thực: **Đủ** (mã hoá số tài khoản, đối khớp tên chủ tài khoản tiếng Việt với `verified_owner_name`, xác thực OTP có rate limit, chuyển `PENDING_ADMIN_REVIEW` nếu lệch tên, khoá rút 24 giờ `payout_locked_until` khi đổi tài khoản kể cả qua admin duyệt tại `bank_account.go:512,709`, hiển thị số dư chờ/khả dụng và sổ ghi kép minh bạch).
- Nghi lỗi: Không tìm thấy.

---

## UC-S18 Tạo chương trình giảm giá của gian hàng
- Vai trò: Người bán (`seller`).
- Các bước trên UI:
  - `/seller/promotions` (`web/src/app/(seller)/seller/promotions/page.tsx:27`, `SellerPromotionsClient.tsx`): tab Chương trình giảm giá — tạo/sửa/kết thúc sớm chương trình giảm trực tiếp theo từng SKU (giá giảm hoặc phần trăm giảm, khung thời gian, giới hạn mua mỗi người `per_user_limit`), nhận cảnh báo khi trùng flash sale hoặc tăng giá gốc trong 30 ngày.
  - Phía website cửa hàng: `SiteProductCard.tsx:337-353` và `SitePdpView.tsx` hiển thị giá gốc gạch ngang và giá giảm trong khung thời gian chạy.
- BFF + Gateway REST:
  - BFF `GET|POST /api/seller/discount-programs` → GW `GET|POST /api/v1/seller/discount-programs` (`router.go:490-491`, `handlers_promotion.go:1273,1311`)
  - BFF `PUT /api/seller/discount-programs/[id]` → GW `PUT /api/v1/seller/discount-programs/{id}` (`router.go:492`, `handlers_promotion.go:1357`)
  - BFF `POST /api/seller/discount-programs/[id]/end` → GW `POST /api/v1/seller/discount-programs/{id}/end` (`router.go:493`, `handlers_promotion.go:1405`)
  - *(Hiển thị trên site)* BFF `GET /api/shop-discounts/active` → GW `GET /api/v1/shop-discounts/active` (`router.go:296`)
- RPC:
  - `PromotionService.CreateShopDiscountProgram` (`services/promotion/internal/service/shop_discounts.go:39`), `UpdateShopDiscountProgram` (`shop_discounts.go:106`), `EndShopDiscountProgram` (`shop_discounts.go:259`), `ListShopDiscountPrograms` (`shop_discounts.go:305`) — JWT người bán (`internalRPCs: nil`, `auth.go:168-171`)
  - `PromotionService.ListActiveShopDiscounts` (`publicRPCs`)
  - `ProductService.GetSKUsBatch` (`publicRPCs`, `promotion` gọi lấy giá gốc, trạng thái sản phẩm đã duyệt và `min_price_30d_vnd`)
  - `UserService.RecordShopViolation` (RPC nội bộ dùng token service `promotion-service` khi phát hiện tăng giá gốc trong 30 ngày `PRICE_INFLATION`, `auth.go:48`, `shop_discounts.go:551-594`)
- Event NATS:
  - `promotion.shop_discount_changed` — `promotion` phát qua `outbox_events` (`aggregate_id = program_id`) cả lúc tạo/sửa/kết thúc lẫn qua job hẹn giờ bật/tắt `ShopDiscountSweeper` (`services/promotion/cmd/server/main.go:149-175`, `services/promotion/internal/events/outbox_relay.go:141-207`); `search` tiêu thụ (`services/search/internal/events/consumer.go:143,536`, `indexer/shop_discounts.go:24`) cập nhật `effective_price_vnd`/`original_price_vnd` trên `search_db` & Meilisearch; `notification` ack an toàn.
- Test phủ:
  - `tests/e2e/26_promotion_w2b_test.go:TestE2E_PromotionW2B_ShopDiscountProgram_PreviewAndFlashWins`, `tests/e2e/32_gateway_w2b_test.go:TestE2E_GatewayW2B`
  - `tests/e2e-web/15_promotions_reports_bank.test.mjs:"7b & 7f: Shop discount program lifecycle, site PDP strikethrough, preview/checkout & per_user_limit=1 exhaustion"`, `tests/e2e-web/16_w3a_storefront_security.test.mjs:"P2-3 & P3: SHOP voucher active/paused toggle, platform voucher rejection on site, and site-scoped active shop discounts"`
  - *(Chưa tìm thấy test E2E xác minh bản ghi vi phạm `PRICE_INFLATION` ở `user` sau khi tạo chương trình tăng giá gốc).*
- Mức hiện thực: **Đủ** (đủ tạo/sửa/kết thúc theo SKU bằng giá hoặc %, giới hạn mua/người, hẹn giờ bật tắt qua `ShopDiscountSweeper`, đồng bộ giá gạch sang `search`, ưu tiên Flash Sale khi trùng SKU, cảnh báo và ghi vi phạm `PRICE_INFLATION` khi tăng giá gốc trong 30 ngày).
- Nghi lỗi: Không tìm thấy.

---

## Bảng tóm tắt

| UC | Vai trò | Route UI chính | Service | e2e | e2e-web | Mức hiện thực |
| --- | --- | --- | --- | --- | --- | --- |
| UC-S01 | Người bán | `/seller` | `user`, `notification`, `search` | Có (`15`, `38`, `54`) | Có (`13`, `25`) | Đủ |
| UC-S02 | Người bán | `/seller/products`, `/seller/products/new`, `/seller/products/[id]` | `product`, `search`, `assistant`, `notification`, `user` | Có (`18`, `27`, `35`, `41`, `47`) | Có (`13`, `17`) | Đủ |
| UC-S03 | Người bán | `/seller/products`, `/seller/products/[id]`, `/seller` | `product`, `search` | Có (`18`, `46`) | Có (`21`) | Đủ |
| UC-S04 | Người bán | `/seller/orders`, `/seller/orders/[id]` | `order`, `shipping`, `payment`, `product`, `promotion`, `notification`, `user` | Có (`02`, `09`, `12`, `24`, `42`, `46`) | Có (`13`, `14`, `21`) | Đủ |
| UC-S05 | Người bán | `/seller/promotions` | `promotion` | Có (`14`, `26`, `32`, `34`) | Có (`02`, `16`) | Đủ |
| UC-S06 | Người bán | `/seller` | `order` | Có (`28`, `32`) | Có (`15`) | Đủ |
| UC-S07 | Người bán | `/seller/products/new`, `/seller/products/[id]` | `product`, `search` | Có (`18`, `35`, `47`) | Một phần (`13`) | Đủ |
| UC-S08 | Người bán | `/seller/promotions` | `promotion`, `product` | Có (`06`, `14`, `26`, `32`) | Có (`13`, `15`, `16`) | Một phần |
| UC-S09 | Người bán | `/seller/chat`, `/seller/profile?tab=autoreply` | `chat`, `assistant`, `notification`, `product` | Có (`17`, `18`) | Có (`06`, `07`) | Đủ |
| UC-S10 | Người bán | `/seller/returns` | `order`, `shipping`, `payment`, `product`, `promotion`, `notification`, `user` | Có (`19`, `21`, `28`) | Có (`07`, `14`) | Đủ |
| UC-S11 | Người bán | `/seller/profile?tab=violations`, `/seller`, `/seller/chat` | `user`, `order`, `chat`, `product` | KHÔNG CÓ | KHÔNG CÓ | Một phần |
| UC-S12 | Người bán | `/seller/site`, `/seller/site/(preview\|domains\|pages)`, `/seller/products/collections` | `user`, `product` | Có (`13`, `15`, `20`, `51`, `52`) | Có (`04`, `05`, `08`, `23`) | Đủ |
| UC-S13 | Người bán | `/seller/products` | `product`, `search` | Có (`46`) | Có (`21`) | Đủ |
| UC-S14 | Người bán (chủ gian hàng) | không có UI | `user` *(chưa có)* | KHÔNG CÓ | KHÔNG CÓ | Chưa có |
| UC-S15 | Người bán | `/seller/orders` | `order`, `shipping`, `notification`, `user` | Có (`46`) | Có (`21`) | Đủ |
| UC-S16 | Người bán | `/seller/engagement` *(chỉ đọc tóm tắt AI)* | `product`, `notification`, `assistant` *(chưa có trả lời)* | KHÔNG CÓ | KHÔNG CÓ | Chưa có |
| UC-S17 | Người bán | `/seller/finance` | `user`, `payment`, `notification` | Có (`29`, `30`, `32`, `33`, `38`, `39`) | Có (`15`) | Đủ |
| UC-S18 | Người bán | `/seller/promotions` | `promotion`, `product`, `search`, `user` | Có (`26`, `32`) | Có (`15`, `16`) | Đủ |
