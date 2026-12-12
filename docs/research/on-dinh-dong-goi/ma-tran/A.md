# Ma trận luồng nhóm UC-A (Quản trị — UC-A01..UC-A16)

- Phạm vi: 16 use case quản trị có mã `UC-A01`..`UC-A16` theo `docs/spec.md:44-59` (không bao gồm `UC-AI01`..`UC-AI06`).
- Nguồn kiểm tra: worktree nhánh `feat/r2-on-dinh-dong-goi`.
- Lưu ý chung về audit: mọi mutation dưới `/api/v1/admin/*` đều đi qua middleware `AdminAudit` (`services/gateway/internal/middleware/audit.go:171,268-271`), ngoại trừ 10 route thuộc `userSelfAuditedRoutes` (`audit.go:30-41`) do `user` tự ghi `audit_logs` trong cùng transaction DB.

## UC-A01 Duyệt người bán
- Vai trò: Admin (`shops.read`: 6 vai trò nhân viên; `shops.review`: `super_admin, admin, moderator, ops` — `pkg/common/auth/capabilities.json`).
- Các bước trên UI: `/admin/shops` (`web/src/app/(admin)/admin/shops/page.tsx`, `web/src/features/admin/AdminShopsClient.tsx`) — lọc trạng thái (`PENDING`/`ACTIVE`/`REJECTED`/`SUSPENDED`), tìm kiếm, mở Drawer xem thông tin gian hàng và tệp KYC bảo mật, đối chiếu tên chủ shop (`expected_owner_name`), chọn Duyệt (`APPROVE`), Yêu cầu bổ sung (`REQUEST_INFO` kèm lý do) hoặc Từ chối (`REJECT` kèm lý do); cùng trang có duyệt tài khoản ngân hàng shop và xem lịch sử vi phạm.
- BFF + Gateway REST:
  - `GET /api/admin/shops` → `GET /api/v1/admin/shops` (`services/gateway/internal/router/router.go:541`)
  - `GET /api/admin/shops/kyc-documents/[ownerId]/[filename]` → `GET /api/v1/shops/kyc-documents/{owner_id}/{filename}` (`router.go:332`, `services/gateway/internal/router/handlers_kyc.go:237`)
  - `POST /api/admin/shops/[id]/review` → `POST /api/v1/admin/shops/{id}/review` (`router.go:543`, `services/gateway/internal/router/handlers_user.go:1794`)
  - Hỗ trợ đối chiếu tên chủ shop: `GET /api/admin/users?query=<owner_id>` → `GET /api/v1/admin/users` (`router.go:536`)
- RPC:
  - Dùng JWT người dùng chuyển tiếp (`internalRPCs` là `nil` hoặc public): `UserService.AdminListShops`, `UserService.AdminReviewShop`, `UserService.GetShop` (gateway xác minh tệp KYC thuộc shop), `UserService.AdminListUsers` (`pkg/common/auth/auth.go:44,56,61-62`).
  - RPC nội bộ dùng token service (khi `search` xử lý event duyệt shop): `UserService.GetShopInternal` — allowlist `order-service, shipping-service, notification-service, search-service` (`pkg/common/auth/auth.go:50`).
- Event NATS: `user.shop_reviewed` — `user` phát qua `outbox_events` trong cùng TX `AdminReviewShop` (`services/user/internal/service/server.go:2058-2089`, đồng thời tự ghi `audit_logs`); tiêu thụ bởi `notification` (`services/notification/internal/service/notification.go:923`) và `search` (`services/search/internal/indexer/indexer.go:699`).
- Test phủ:
  - e2e: `tests/e2e/15_user_rules_test.go:TestUserRulesWave1`, `tests/e2e/32_gateway_w2b_test.go:TestE2E_GatewayW2B`, `tests/e2e/38_user_w3a_test.go:TestUserW3A_D5D6_BankAccountReviewAndOwnerNameGuard`, `tests/e2e/39_gateway_w3a_test.go:TestE2E_GatewayW3A`, `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`, `tests/e2e/54_dem0812_be_features_test.go:TestE2E_Dem0812_ShopKYCDocumentPrivateAccessControl`.
  - e2e-web: `tests/e2e-web/13_audit_fixes.test.mjs:5i: Shop registration validation, REQUEST_INFO resubmission & approval on root host (with 429 Retry-After handling)`, `tests/e2e-web/16_w3a_storefront_security.test.mjs:D6: Admin shop review expected_owner_name 409 OWNER_NAME_CHANGED & bank review bank_account_id guards`.
- Mức hiện thực: Đủ (đủ danh sách chờ duyệt, xem hồ sơ & KYC bảo mật, APPROVE/REJECT/REQUEST_INFO kèm lý do, khóa chống đổi tên chủ shop `expected_owner_name`, phát `user.shop_reviewed` → thông báo & tìm kiếm, audit log trong TX).
- Nghi lỗi: không tìm thấy.

## UC-A02 Duyệt sản phẩm
- Vai trò: Admin (`products.read`: `super_admin, admin, moderator, cskh, ops`; `products.review`: `super_admin, admin, moderator` — `pkg/common/auth/capabilities.json`).
- Các bước trên UI: `/admin/moderation` (`web/src/app/(admin)/admin/moderation/page.tsx`, `web/src/features/admin/AdminModerationClient.tsx`) — mở hàng đợi chờ duyệt/tất cả sản phẩm, xem chi tiết nội dung, ảnh, biến thể, danh mục, từ khóa bị gắn cờ, bấm Duyệt (`APPROVE`) hoặc Từ chối (`REJECT` kèm lý do).
- BFF + Gateway REST:
  - `GET /api/admin/products` → `GET /api/v1/admin/products` (`services/gateway/internal/router/router.go:565`)
  - `GET /api/admin/products/[id]` → `GET /api/v1/admin/products/{id}` (`router.go:566`)
  - `POST /api/admin/products/[id]/review` → `POST /api/v1/admin/products/{id}/review` (`router.go:567`, `services/gateway/internal/router/handlers_product.go:1015`)
- RPC:
  - Dùng JWT người dùng chuyển tiếp / public: `ProductService.ListProducts`, `ProductService.GetProduct`, `ProductService.AdminReviewProduct` (`pkg/common/auth/auth.go:109`).
  - RPC nội bộ dùng token service: `UserService.RecordShopViolation` — `product-service` gọi khi từ chối sản phẩm thuộc danh mục cấm (`pkg/common/auth/auth.go:48`, `services/product/internal/server/server.go:1529-1540`, `services/product/internal/server/moderation.go:44`).
- Event NATS: `product` phát qua `outbox_events` trong cùng TX `AdminReviewProduct` (`services/product/internal/server/server.go:1427,1486`):
  - `product.reviewed` → `notification` (`services/notification/internal/service/notification.go:1192`).
  - `product.upserted` (khi duyệt) và `product.deleted` (khi từ chối) → `search` (`services/search/internal/events/consumer.go:421,458`, `services/search/internal/indexer/indexer.go:382,527`).
  - `product.updated` → consumer catalog.
- Test phủ:
  - e2e: `tests/e2e/16_gateway_rules_test.go:TestE2E_GatewayRules`, `tests/e2e/18_product_rules_test.go:TestE2E_ProductRules_AccentSearchStockSyncReactivateAndGuards`, `tests/e2e/27_product_w2b_test.go:TestE2E_ProductW2B_OutboxCategoriesPriceHistoryAndFeeSchedule`, `tests/e2e/33_notification_w2b_test.go:TestNotificationW2B`, `tests/e2e/41_reviews_moderation_w3b_test.go:TestE2E_W3B_BannedKeywordsProhibitedCategoriesAndRescan`, `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`, `tests/e2e/47_search_b1_w3b3_test.go:TestE2E_W3B3_B1_ProductSyncRatingCategoryAndNotificationSafety`.
  - e2e-web: phủ gián tiếp nhánh `APPROVE` qua helper `tests/e2e-web/lib/fixtures.mjs:createApprovedProduct` (dùng trong `13_audit_fixes.test.mjs`, `15_promotions_reports_bank.test.mjs`, `16_w3a_storefront_security.test.mjs`, `17_w3b_reviews_moderation.test.mjs`, `19_w3b2_zalopay_config.test.mjs`, `21_a8_buyer_seller.test.mjs`, `23_wave2_customers_collections_pages.test.mjs`) và kiểm tra RBAC/SSR `/admin/moderation` trong `tests/e2e-web/20_w3b2_admin_governance.test.mjs:1. [F9/F10/F13/F14] Passwordless staff onboarding, SSR route guards, capability enforcement, RoleRank F10 & buyer activities`; chưa có e2e-web test riêng nhánh `REJECT` hay từ chối danh mục cấm.
- Mức hiện thực: Đủ (hàng đợi duyệt, xem chi tiết, APPROVE/REJECT có lý do, chặn duyệt danh mục cấm + ghi nhận vi phạm shop, đồng bộ `search` và thông báo `notification`).
- Nghi lỗi:
  - `services/product/internal/server/server.go:1529-1540`: ghi nhận vi phạm danh mục cấm gọi trực tiếp gRPC `UserService.RecordShopViolation` **sau khi commit TX** thay vì qua `outbox_events`; nếu `user` lỗi tạm thời thì chỉ ghi log/metric, mất bản ghi vi phạm.
  - `docs/contracts.md:292-294`: bảng 4.2 còn ghi RBAC là `admin, super_admin`, lệch với bảng quyền thực tế tại `docs/contracts.md:714`, `pkg/common/auth/capabilities.json` và `services/gateway/internal/router/router.go:565-567` (cấp `products.read`/`products.review` cho `moderator`, `cskh`, `ops`).

## UC-A03 Quản lý người dùng và phân quyền
- Vai trò: Admin (`users.read`: 6 vai trò nhân viên; `users.status.write`: `super_admin, admin, cskh, ops` theo `RoleRank(actor) > RoleRank(target)`; `users.role.write`: chỉ `super_admin` — `pkg/common/auth/capabilities.json`).
- Các bước trên UI: `/admin/settings` tab "Người dùng" (`web/src/features/admin/AdminUsersPanel.tsx`) — tìm người dùng theo email/SĐT/tên/UUID, lọc theo vai trò và trạng thái, mở Drawer xem hồ sơ, nhật ký hoạt động, đơn hàng gần đây (khi có `orders.read`), khóa/mở khóa tài khoản kèm lý do hoặc đổi vai trò (`super_admin`).
- BFF + Gateway REST:
  - `GET /api/admin/users` → `GET /api/v1/admin/users` (`services/gateway/internal/router/router.go:536`)
  - `GET /api/admin/users/[id]/activities` → `GET /api/v1/admin/users/{id}/activities` (`router.go:538`, gateway ghép thêm `OrderService.ListOrders` nếu có `orders.read` tại `services/gateway/internal/router/handlers_user.go:2113`)
  - `PATCH /api/admin/users/[id]/status` → `PATCH /api/v1/admin/users/{id}/status` (`router.go:539`)
  - `PATCH /api/admin/users/[id]/role` → `PATCH /api/v1/admin/users/{id}/role` (`router.go:540`)
- RPC: `UserService.AdminListUsers`, `UserService.AdminListUserActivities`, `UserService.AdminUpdateUserStatus`, `UserService.AdminUpdateUserRole`, `OrderService.ListOrders` — tất cả dùng JWT người dùng chuyển tiếp (`internalRPCs` là `nil`, `pkg/common/auth/auth.go:56-58,76`).
- Event NATS: Không phát event NATS. Thu hồi token tức thì bằng `RevokeAllUserRefreshTokens` trong DB + đặt khóa Redis `user:revoked_before:<user_id>` (`services/user/internal/service/server.go:1414-1448`, `services/user/internal/service/governance.go:604-638`), gateway kiểm tra mỗi request tại `services/gateway/internal/middleware/auth.go:48,62-75`. Tự ghi `audit_logs` trong cùng TX.
- Test phủ:
  - e2e: `tests/e2e/22_account_security_test.go:TestUserW2AAccountSecurity`, `tests/e2e/23_gateway_w2_test.go:TestE2E_GatewayW2SecurityAndRoutes`, `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`.
  - e2e-web: `tests/e2e-web/07_returns_seller_admin.test.mjs:c) Admin returns & config on ROOT_HOST...`, `tests/e2e-web/20_w3b2_admin_governance.test.mjs:1. [F9/F10/F13/F14] Passwordless staff onboarding, SSR route guards, capability enforcement, RoleRank F10 & buyer activities`.
- Mức hiện thực: Đủ (tìm theo email/SĐT/tên/UUID, xem hồ sơ & lịch sử hoạt động, khóa/mở khóa/đổi role, thu hồi refresh + access token tức thì, chặn tự khóa/tự đổi role và chặn hạ cấp vai trò ngang/cao hơn, ghi audit log).
- Nghi lỗi:
  - `web/src/features/admin/AdminConfigValidators.ts:35` và `web/src/app/api/admin/users/[id]/activities/route.ts:40`: `ALLOWED_ACTIVITY_CATEGORIES` chỉ gồm `["auth", "profile", "phone", "status", "role"]`, thiếu `"email"` dù backend ghi nhật ký đổi email với `ActivityCategoryEmail = "email"` (`services/user/internal/service/governance.go:36`), khiến lọc `?category=email` ở BFF bị trả `400` và UI không có bộ lọc nhóm email.

## UC-A04 Quản lý danh mục
- Vai trò: Admin (`categories.read`: `super_admin, admin, moderator, accountant, ops`; `categories.write`: `super_admin, admin, moderator, ops` — `pkg/common/auth/capabilities.json`).
- Các bước trên UI: `/admin/settings` tab "Danh mục" (`web/src/features/admin/AdminCategoriesPanel.tsx`) — xem bảng danh mục phẳng, tạo mới (tên, slug, danh mục cha, hoa hồng bps, thứ tự, danh mục hàng cấm), sửa inline (tên, slug, hoa hồng bps, thứ tự, danh mục hàng cấm — không có ô đổi danh mục cha), xóa danh mục.
- BFF + Gateway REST:
  - `GET /api/admin/categories` → `GET /api/v1/admin/categories` (`services/gateway/internal/router/router.go:559`)
  - `POST /api/admin/categories` → `POST /api/v1/admin/categories` (`router.go:560`)
  - `PUT /api/admin/categories/[id]` → `PUT /api/v1/admin/categories/{id}` (`router.go:561`)
  - `DELETE /api/admin/categories/[id]` → `DELETE /api/v1/admin/categories/{id}` (`router.go:562`)
- RPC: `ProductService.ListCategories` (public), `ProductService.CreateCategory`, `ProductService.UpdateCategory`, `ProductService.DeleteCategory` — đều dùng JWT người dùng chuyển tiếp (`internalRPCs` là `nil`, `pkg/common/auth/auth.go:109,115-117`).
- Event NATS: `product.category_updated` (`UPSERT`/`DELETE`) — `product` phát qua `outbox_events` trong cùng TX (`services/product/internal/server/server.go:254,389,463`); tiêu thụ bởi `search` để cập nhật `search_categories` và đồng bộ facet sản phẩm con khi đổi danh mục cha (`services/search/internal/indexer/indexer.go:564-635`).
- Test phủ:
  - e2e: `tests/e2e/16_gateway_rules_test.go:TestE2E_GatewayRules`, `tests/e2e/27_product_w2b_test.go:TestE2E_ProductW2B_OutboxCategoriesPriceHistoryAndFeeSchedule`, `tests/e2e/32_gateway_w2b_test.go:TestE2E_GatewayW2B`, `tests/e2e/39_gateway_w3a_test.go:TestE2E_GatewayW3A`, `tests/e2e/41_reviews_moderation_w3b_test.go:TestE2E_W3B_BannedKeywordsProhibitedCategoriesAndRescan`, `tests/e2e/47_search_b1_w3b3_test.go:TestE2E_W3B3_B1_ProductSyncRatingCategoryAndNotificationSafety`, `tests/e2e/54_dem0812_be_features_test.go:TestE2E_Dem0812_AdminRBAC_AccountantPaymentMethodsAndModeratorCategories`.
  - e2e-web: `tests/e2e-web/07_returns_seller_admin.test.mjs:c) Admin returns & config on ROOT_HOST...`, `tests/e2e-web/16_w3a_storefront_security.test.mjs:D1: commission_rate_bps stripped from public catalog/search/site SSR; /api/admin/categories enforces RBAC`, `tests/e2e-web/17_w3b_reviews_moderation.test.mjs:E1/E2/E3: Admin banned-keyword preview + dry-run rescan & prohibited category blocks seller product creation`.
- Mức hiện thực: Một phần — Backend/API/Search đủ (CRUD, kiểm vòng lặp cây, chặn xóa khi còn sản phẩm hoặc danh mục con, đồng bộ `search`), nhưng UI `/admin/settings` tab Danh mục chỉ hiển thị bảng phẳng (không hiện cấu trúc cây) và thiếu điều khiển đổi danh mục cha khi sửa (so với Luồng chính bước 2).
- Nghi lỗi:
  - `web/src/features/admin/AdminCategoriesPanel.tsx:75,148,174`: có khai báo state `editParentId` và gửi `parent_id: editParentId` trong `PUT /api/admin/categories/[id]`, nhưng không render input/select chỉnh sửa `editParentId` trên UI nên không thể đổi danh mục cha sau khi tạo.
  - `web/src/features/admin/AdminConfigValidators.ts:564` và `web/src/features/admin/AdminCategoriesPanel.tsx:108,158`: chặn `commission_rate_bps <= 5000` (50%), lệch với hợp đồng `docs/contracts.md:271` và backend `services/product/internal/server/server.go:189,289` cho phép `0..10000`.
  - `docs/contracts.md:266`: bảng 4.2 ghi `GET /api/v1/admin/categories` chỉ cho `admin, super_admin`, cũ hơn `docs/contracts.md:712`, `capabilities.json` và `services/gateway/internal/router/router.go:559` (cấp cho `moderator`, `accountant`, `ops`).

## UC-A05 Xử lý khiếu nại
- Vai trò: Admin (`returns.read`: `super_admin, admin, cskh, accountant, ops`; `returns.resolve`: `super_admin, admin, cskh, ops` — `pkg/common/auth/capabilities.json`).
- Các bước trên UI: `/admin/disputes` (`web/src/app/(admin)/admin/disputes/page.tsx`, `web/src/features/admin/AdminReturnsClient.tsx`) — lọc danh sách khiếu nại/trả hàng (`ESCALATED`, `EVIDENCE_REQUESTED`...), mở Drawer xem chi tiết đơn, bằng chứng ảnh/video, hội thoại chat mua–bán, ra 5 quyết định: `REFUND` (hoàn tiền), `RETURN_AND_REFUND` (trả hàng & hoàn tiền, chọn bên chịu phí ship), `EXCHANGE` (đổi hàng tạo đơn 0đ), `REQUEST_EVIDENCE` (yêu cầu bổ sung trong 3 ngày), `REJECT` (bác khiếu nại).
- BFF + Gateway REST:
  - `GET /api/admin/returns` → `GET /api/v1/admin/returns` (`services/gateway/internal/router/router.go:595`)
  - `GET /api/admin/returns/[id]` → `GET /api/v1/admin/returns/{id}` (`router.go:596`)
  - `GET /api/admin/returns/[id]/conversation` → `GET /api/v1/admin/returns/{id}/conversation` (`router.go:597`)
  - `GET /api/admin/orders/[id]` → `GET /api/v1/orders/{id}`; `GET /api/admin/orders/[id]/evidence/[name]` → `GET /api/v1/orders/{id}/evidence/{name}` (`router.go:368`)
  - `POST /api/admin/returns/[id]/resolve` → `POST /api/v1/admin/returns/{id}/resolve` (`router.go:598`)
- RPC:
  - Dùng JWT người dùng chuyển tiếp: `OrderService.ListReturnRequests`, `OrderService.GetReturnRequest`, `OrderService.GetOrder`, `OrderService.AdminResolveReturn`, `ChatService.AdminListCaseMessages`, và `ProductService.ReserveStock` (trong nhánh `EXCHANGE` — `services/order/internal/service/returns.go:2098`).
  - RPC nội bộ dùng token service (do `order-service` gọi): `PaymentService.CreateRefund` (`services/payment/src/auth.rs:91`, kích hoạt duyệt 2 người nếu hoàn lớn), `PaymentService.RecordReturnShippingFee` (`auth.rs:95`), `ShippingService.CreateReturnShipment` / `GetShipment` / `CancelShipment` (`pkg/common/auth/auth.go:210-212`), `PromotionService.ReleasePromotionShop` (`auth.go:153`), `ProductService.ConfirmStock` / `RestockOrderItems` (`auth.go:111-112`), `UserService.GetShopInternal` (`auth.go:50`).
- Event NATS:
  - `order` phát qua `outbox_events`: `order.return_updated` → `notification`; `order.returned` → `payment, notification`; `order.completed` (khi `REJECT` hoặc quá hạn 3 ngày `EVIDENCE_REQUESTED` được watchdog tự đóng tại `services/order/internal/service/returns.go:1899`) → `notification, promotion, payment`.
  - `payment` phát qua `outbox_events`: `payment.refunded` / `payment.refund_settled` → `order, notification`; `payment.refund_rejected` → `order`.
  - `shipping` phát qua `outbox_events`: `shipment.updated` (`direction=RETURN`) → `order, notification`.
- Test phủ:
  - e2e: `tests/e2e/17_chat_test.go:TestE2E_Chat_RESTAutoReplyWebSocketSyncAndRBAC`, `tests/e2e/19_order_depth_test.go:TestE2E_OrderDepth_ShippingZaloPayReturnsComplaintsAndReconciliation`, `tests/e2e/19_order_returns_test.go:TestE2E_OrderW2AReturnsAndShipments`, `tests/e2e/19_order_returns_test.go:TestE2E_OrderW2A_Review2EdgeCases`, `tests/e2e/23_gateway_w2_test.go:TestE2E_GatewayW2SecurityAndRoutes`, `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`.
  - e2e-web: `tests/e2e-web/07_returns_seller_admin.test.mjs:c) Admin returns & config on ROOT_HOST...`.
- Mức hiện thực: Đủ (xem đơn, bằng chứng, hội thoại 2 bên; phân xử hoàn tiền/trả hàng hoàn tiền/đổi hàng/bác khiếu nại; yêu cầu bổ sung bằng chứng 3 ngày + watchdog quá hạn tự đóng; tự động gọi hoàn tiền và thông báo hai bên).
- Nghi lỗi: không tìm thấy.

## UC-A06 Xem thống kê toàn sàn
- Vai trò: Admin (`reports.read`: `super_admin, admin, accountant, ops` — `pkg/common/auth/capabilities.json`).
- Các bước trên UI: `/admin` (`web/src/app/(admin)/admin/page.tsx`, `web/src/features/admin/AdminOverviewClient.tsx`) — chọn khoảng ngày (preset 7/30/90 ngày hoặc tùy chỉnh tối đa 1.825 ngày) và chỉ số biểu đồ (GMV, doanh thu ròng, hoa hồng, đơn hàng, người dùng mới, gian hàng mới), xem thẻ thống kê sản phẩm, bảng theo ngày & top sản phẩm, bấm Xuất CSV.
- BFF + Gateway REST:
  - `GET /api/admin/reports` → `GET /api/v1/admin/reports` (`services/gateway/internal/router/router.go:593`, `services/gateway/internal/router/handlers_order.go:1901`)
  - `GET /api/admin/reports/export` → `GET /api/v1/admin/reports/export` (`router.go:594`, `handlers_order.go:2170`)
- RPC: `OrderService.GetPlatformReport`, `UserService.GetPlatformUserStats`, `ProductService.GetPlatformProductStats` — đều dùng JWT người dùng chuyển tiếp (`internalRPCs` là `nil`). Khi khoảng truy vấn `> 90` ngày (tối đa `1825` ngày), `order` đọc bảng tổng hợp theo ngày `order_daily_rollups` do job `ScanOrderDailyRollups` tạo (`services/order/internal/service/reports.go:20,308,412`).
- Event NATS: Không có.
- Test phủ:
  - e2e: `tests/e2e/28_w2b_order_test.go:TestE2E_W2B_Order`, `tests/e2e/30_user_bank_stats_test.go:TestUserW2BDirectGRPC`, `tests/e2e/32_gateway_w2b_test.go:TestE2E_GatewayW2B`, `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`.
  - e2e-web: `tests/e2e-web/15_promotions_reports_bank.test.mjs:7d: Seller (<=366d) & Admin (<=1825d) reports + CSV export headers + range validation`.
- Mức hiện thực: Đủ (dashboard GMV/đơn hàng/người dùng/gian hàng/sản phẩm, chọn khoảng thời gian & chỉ số, dùng bảng tổng hợp theo ngày khi khoảng dài > 90 ngày, xuất báo cáo CSV).
- Nghi lỗi:
  - `services/gateway/internal/router/handlers_order.go:2170-2265`: `handleAdminReportsExport` chỉ gọi `Order.GetPlatformReport` và `User.GetPlatformUserStats`, bỏ sót `Product.GetPlatformProductStats` (có ở `handleAdminReports` tại `handlers_order.go:1941`), nên file CSV xuất ra thiếu toàn bộ chỉ số thống kê sản phẩm.

## UC-A07 Tạo flash sale và voucher toàn sàn
- Vai trò: Admin (`flash_sales.read`: `super_admin, admin, moderator, ops`; `flash_sales.write`: `super_admin, admin, ops`; `flash_sales.items.approve`: `super_admin, admin, moderator, ops`; `vouchers.read`: `super_admin, admin, cskh, accountant, ops`; `vouchers.write`: `super_admin, admin, ops` — `pkg/common/auth/capabilities.json`).
- Các bước trên UI:
  - `/admin/flash-sale` (`web/src/app/(admin)/admin/flash-sale/page.tsx`, `web/src/app/(admin)/admin/flash-sale/AdminFlashSaleClient.tsx`): 4 tab — duyệt sản phẩm đăng ký (`slots`), tạo/kết thúc/xem báo cáo khung giờ Flash Sale & theo dõi suất thời gian thực (`windows`), tạo/sửa/bật-tắt voucher nền tảng `PLATFORM`/`FREESHIP` & xem ngân sách đã dùng (`vouchers`), xem xu chỉ đọc (`coins`).
  - `/admin/settings` tab "Mã giảm giá nền tảng & Xu" (`web/src/features/admin/AdminConfigClient.tsx:214`): hiển thị lịch sử voucher ở chế độ chỉ đọc.
- BFF + Gateway REST:
  - `GET/POST /api/admin/flash-sales` → `GET/POST /api/v1/admin/flash-sales` (`services/gateway/internal/router/router.go:581-582`)
  - `GET /api/admin/flash-sales/[id]/report` → `GET /api/v1/admin/flash-sales/{id}/report` (`router.go:583`)
  - `POST /api/admin/flash-sales/[id]/end` → `POST /api/v1/admin/flash-sales/{id}/end` (`router.go:584`)
  - `GET /api/admin/flash-sale-items` → `GET /api/v1/admin/flash-sale-items` (`router.go:585`)
  - `POST /api/admin/flash-sale-items/[id]/approve` → `POST /api/v1/admin/flash-sale-items/{item_id}/approve` (`router.go:586`)
  - `GET/POST /api/admin/vouchers` → `GET/POST /api/v1/admin/vouchers` (`router.go:576-577`)
  - `PUT /api/admin/vouchers/[id]` → `PUT /api/v1/admin/vouchers/{id}` (`router.go:578`; Gateway có thêm `DELETE /api/v1/admin/vouchers/{id}` ở `router.go:580` nhưng BFF chưa có `DELETE`)
  - `PATCH /api/admin/vouchers/[id]/status` → `PATCH /api/v1/admin/vouchers/{id}/status` (`router.go:579`)
- RPC:
  - Dùng JWT người dùng chuyển tiếp / public: `PromotionService.ListAllFlashSales`, `CreateFlashSale`, `GetFlashSaleCampaignReport`, `EndFlashSaleWindow`, `ListFlashSaleItems`, `ApproveFlashSaleItem`, `ListAvailableVouchers`, `CreateVoucher`, `UpdateVoucher`, `SetVoucherStatus`, `DeleteVoucher`; `OrderService.GetFlashSaleOrderStats` (gateway ghép trong báo cáo tại `services/gateway/internal/router/handlers_promotion.go:1107`); `ProductService.GetSKUsBatch`.
  - RPC nội bộ dùng token service: `ProductService.GetCategoryDescendants` — `promotion-service` gọi khi xác thực danh mục của sản phẩm flash sale (`pkg/common/auth/auth.go:113`).
- Event NATS: Không phát event NATS cho tạo/duyệt flash sale hay tạo voucher nền tảng.
- Test phủ:
  - e2e: `tests/e2e/06_flash_sale_test.go:TestE2E_FlashSale_1000Concurrent_100Slots`, `tests/e2e/14_flash_sale_stock_reserve_2b_test.go:TestE2E_FlashSaleStockReserve_Phase2b`, `tests/e2e/26_promotion_w2b_test.go:TestE2E_PromotionW2B_VoucherLifecycle`, `tests/e2e/26_promotion_w2b_test.go:TestE2E_PromotionW2B_CategoryScopedPlatformVoucher`, `tests/e2e/26_promotion_w2b_test.go:TestE2E_PromotionW2B_FlashSaleValidationRejections`, `tests/e2e/32_gateway_w2b_test.go:TestE2E_GatewayW2B`, `tests/e2e/39_gateway_w3a_test.go:TestE2E_GatewayW3A`, `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`.
  - e2e-web: `tests/e2e-web/07_returns_seller_admin.test.mjs:c) Admin returns & config on ROOT_HOST...`, `tests/e2e-web/13_audit_fixes.test.mjs:5d: Flash sale on site host...`, `tests/e2e-web/15_promotions_reports_bank.test.mjs:7c & 7g: Flash sale disallows COD...`, `tests/e2e-web/16_w3a_storefront_security.test.mjs:D8/A3: Flash sale filters hidden/deleted products...`.
- Mức hiện thực: Đủ (tạo khung giờ flash sale, chặn trùng khung giờ cho cùng SP, duyệt SP đăng ký, theo dõi suất realtime & báo cáo sau chương trình; tạo/sửa/bật-tắt voucher sàn kèm trần `budget_vnd` tự chặn khi cạn trong Redis Lua & DB; lưu ý kiến trúc đa cửa hàng hiện từ chối voucher sàn ở kênh web `STOREFRONT` theo `docs/contracts.md:153`).
- Nghi lỗi:
  - Mâu thuẫn UI: `web/src/features/admin/AdminConfigClient.tsx:214-220` (`/admin/settings`) thông báo mã giảm giá nền tảng chỉ đọc và đã ngừng phát hành mới, trong khi `web/src/app/(admin)/admin/flash-sale/AdminFlashSaleClient.tsx:583,1348` (`/admin/flash-sale` tab `vouchers`) vẫn mở form tạo/sửa/bật-tắt voucher `PLATFORM`/`FREESHIP` (dù web checkout `(site)/s/[host]` luôn chặn voucher sàn vì gửi `sales_channel=STOREFRONT`).
  - `web/src/app/(admin)/admin/flash-sale/AdminFlashSaleClient.tsx:160-165` và `services/promotion/internal/store/store.go:1964-1979`: khi voucher cạn ngân sách (`used_budget_vnd >= budget_vnd`), backend chặn dùng mới nhưng không đổi `status` sang `PAUSED`, và hàm `getVoucherStatusBadge` không kiểm tra hết ngân sách nên UI vẫn báo `"Đang hoạt động"`.
  - `web/src/app/api/admin/vouchers/[id]/route.ts:15-43`: chỉ cài đặt `PUT`, thiếu handler `DELETE` so với Gateway `DELETE /api/v1/admin/vouchers/{id}` (`services/gateway/internal/router/router.go:580`).

## UC-A08 Quản lý banner và trang chủ
- Vai trò: Admin.
- Các bước trên UI: không có UI (sàn chung đã bị loại bỏ; trang `/` tại `web/src/app/(shop)/page.tsx` chỉ giới thiệu nền tảng + danh bạ cửa hàng; banner/khối nội dung do từng người bán tự cấu hình ở `/seller/site`).
- BFF + Gateway REST: không tìm thấy.
- RPC: không tìm thấy.
- Event NATS: không tìm thấy.
- Test phủ: KHÔNG CÓ.
- Mức hiện thực: Chưa có (ưu tiên Thấp, không bắt buộc cài đặt theo `docs/spec.md:39`; sàn chung không còn tồn tại).
- Nghi lỗi: không tìm thấy.

## UC-A09 Cấu hình phí sàn
- Vai trò: Admin (`fees.category.read`/`fees.payment.read`: `super_admin, admin, accountant, ops`; `fees.category.write`/`fees.payment.write`: `super_admin, admin, accountant` — `pkg/common/auth/capabilities.json`).
- Các bước trên UI: `/admin/settings` tab "Biểu phí" (`web/src/features/admin/AdminFeesPanel.tsx`) — lên lịch phí hoa hồng theo danh mục (`commission_rate_bps`, `effective_from`, `note`) và phí thanh toán theo phương thức `COD`/`VIETQR`/`ZALOPAY` (`fee_bps`, `effective_from`, `note`), xem lịch sử trạng thái hiệu lực.
- BFF + Gateway REST:
  - `GET /api/admin/fees/categories` → `GET /api/v1/admin/fees/categories` (`services/gateway/internal/router/router.go:563`)
  - `POST /api/admin/fees/categories/[id]` → `POST /api/v1/admin/fees/categories/{id}` (`router.go:564`)
  - `GET /api/admin/fees/payment` → `GET /api/v1/admin/fees/payment` (`router.go:603`)
  - `POST /api/admin/fees/payment` → `POST /api/v1/admin/fees/payment` (`router.go:604`)
- RPC:
  - Dùng JWT người dùng chuyển tiếp: `ProductService.ListCategoryFeeSchedules`, `ProductService.SetCategoryFeeSchedule`, `PaymentService.GetFeeConfig`, `PaymentService.SetFeeConfig` (`pkg/common/auth/auth.go:118-119`).
  - RPC nội bộ dùng token service (tại checkout): `order-service` gọi `PaymentService.GetFeeConfig` (`services/order/internal/service/checkout.go:1760`, allowlist `services/payment/src/auth.rs:92`) cùng `ProductService.GetSKUsBatch` (public) để snapshot `commission_bps`/`commission_vnd` và `payment_fee_bps`/`payment_fee_vnd` lên đơn hàng mới, không ảnh hưởng đơn cũ.
- Event NATS: Không phát event khi đổi biểu phí; khi đơn hoàn tất, `order` phát `order.completed` qua `outbox_events` mang mức phí đã snapshot để `payment` hạch toán đối soát/chi trả (`docs/contracts.md:465,849`).
- Test phủ:
  - e2e: `tests/e2e/27_product_w2b_test.go:TestE2E_ProductW2B_OutboxCategoriesPriceHistoryAndFeeSchedule`, `tests/e2e/32_gateway_w2b_test.go:TestE2E_GatewayW2B`, `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`.
  - e2e-web: `tests/e2e-web/19_w3b2_zalopay_config.test.mjs:3. [A6/F4] Admin ZALOPAY payment fee config (150 bps) & history persistence` (chưa có e2e-web phủ đặt phí danh mục).
- Mức hiện thực: Đủ (cấu hình phí hoa hồng theo danh mục & phí thanh toán theo phương thức có ngày hiệu lực, không áp dụng ngược đơn cũ, snapshot vào đơn lúc đặt và trừ đúng khi đối soát/chi trả).
- Nghi lỗi:
  - `web/src/features/admin/AdminConfigValidators.ts:620` và `web/src/features/admin/AdminFeesPanel.tsx:182`: chặn `commission_rate_bps <= 5000` (50%), lệch với `docs/contracts.md:271` và `services/product/internal/server/server.go:536` cho phép `0..10000`.
  - `docs/contracts.md:270-271`: bảng 4.2 ghi RBAC phí danh mục chỉ dành cho `admin, super_admin`, cũ hơn `docs/contracts.md:713`, `capabilities.json` và `services/gateway/internal/router/router.go:563-564` (cho phép `accountant` đọc/ghi và `ops` đọc).

## UC-A10 Kiểm duyệt đánh giá và phạt vi phạm
- Vai trò: Admin.
- Các bước trên UI: không có UI hàng đợi kiểm duyệt đánh giá/sản phẩm bị báo cáo hay bảng điểm phạt. Chỉ có phần chồng lấp nhỏ: xem lịch sử bản ghi `shop_violations` trong Drawer `/admin/shops` (`web/src/features/admin/AdminShopsClient.tsx`).
- BFF + Gateway REST: không tìm thấy endpoint báo cáo đánh giá/sản phẩm, ẩn đánh giá, AI gắn nhãn, cộng điểm phạt hay khiếu nại điểm phạt. Chỉ có phần chồng lấp: `GET /api/admin/shops/[id]/violations` → `GET /api/v1/admin/shops/{id}/violations` (`services/gateway/internal/router/router.go:542`).
- RPC: không tìm thấy RPC báo cáo/ẩn đánh giá (dù `proto/nexusmart/product/v1/product.proto:27` có sẵn enum `HIDDEN` nhưng không có handler chuyển trạng thái) hay điểm phạt. Chỉ có `UserService.RecordShopViolation` (RPC nội bộ dùng token service, allowlist `product-service, order-service, promotion-service`, `pkg/common/auth/auth.go:48`, `services/user/internal/service/shop_violations.go:19-82`) và `UserService.ListShopViolations` (JWT người dùng, `auth.go:104`).
- Event NATS: không tìm thấy.
- Test phủ: KHÔNG CÓ (chưa có test e2e/e2e-web cho UC-A10 hay `/admin/shops/{id}/violations`).
- Mức hiện thực: Chưa có (ưu tiên Thấp, không bắt buộc cài đặt theo `docs/spec.md:39` — thiếu toàn bộ luồng: hàng đợi đánh giá/SP bị báo cáo, AI gắn nhãn & sửa nhãn, ẩn đánh giá, bảng điểm phạt & ngưỡng tự động hạn chế/khóa gian hàng, người bán khiếu nại điểm phạt; mới có log sự cố `shop_violations` không có điểm/ngưỡng và lọc từ cấm lúc đăng đánh giá ở UC-A15).
- Nghi lỗi: không tìm thấy.

## UC-A11 Quản lý vai trò nội bộ và audit log
- Vai trò: Admin quản trị cấp cao (`super_admin` cho `staff.create`, `users.role.write`; 6 vai trò nội bộ `super_admin, admin, moderator, cskh, accountant, ops` chia quyền qua `pkg/common/auth/capabilities.json`; duyệt 2 người: `shops.suspend.request`/`decide`, `refunds.create`/`approve`).
- Các bước trên UI:
  - `/admin/settings` tab "Người dùng" (`web/src/features/admin/AdminUsersPanel.tsx`): tạo tài khoản nhân viên không mật khẩu (gửi email đặt mật khẩu) và gán vai trò.
  - `/admin/settings` tab "Phê duyệt 2 người" (`web/src/features/admin/AdminApprovalsPanel.tsx`): xem và duyệt/từ chối yêu cầu tạm khóa gian hàng và hoàn tiền giá trị lớn (`maker != checker`).
  - `/admin/audit-log` (`web/src/features/admin/AdminAuditLogClient.tsx`): tra cứu chỉ đọc audit log theo đối tượng, vai trò, khoảng thời gian, hành động, người thao tác, xem diff `before_json`/`after_json`.
  - Menu điều hướng tự ẩn/hiện theo quyền RBAC (`web/src/lib/admin-rbac.ts`, `web/src/features/admin/shell/nav.ts`).
- BFF + Gateway REST:
  - `POST /api/admin/staff` → `POST /api/v1/admin/staff` (`services/gateway/internal/router/router.go:537`)
  - `PATCH /api/admin/users/[id]/role` → `PATCH /api/v1/admin/users/{id}/role` (`router.go:540`)
  - `GET /api/admin/audit-logs` → `GET /api/v1/admin/audit-logs` (`router.go:556`)
  - `GET /api/admin/approvals` → `GET /api/v1/admin/approvals` (`router.go:553`)
  - `POST /api/admin/shops/[id]/suspend` → `POST /api/v1/admin/shops/{id}/suspend` (`router.go:544`)
  - `POST /api/admin/shops/[id]/unsuspend` → `POST /api/v1/admin/shops/{id}/unsuspend` (`router.go:545`)
  - `POST /api/admin/approvals/shop/[id]/decide` → `POST /api/v1/admin/approvals/shop/{id}/decide` (`router.go:554`)
  - `POST /api/admin/approvals/refund/[id]/decide` (và alias `/api/admin/refunds/[id]/decide`) → `POST /api/v1/admin/approvals/refund/{id}/decide` (`router.go:555`)
- RPC: `UserService.AdminCreateStaffUser`, `AdminUpdateUserRole`, `WriteAuditLog` (gateway `AdminAudit` gọi bằng JWT người dùng chuyển tiếp, `audit.go:268-271`), `ListAuditLogs`, `AdminRequestShopSuspension`, `AdminListShopApprovals`, `AdminDecideShopSuspension`, `AdminUnsuspendShop`; `PaymentService.ListRefunds`, `DecideRefundApproval` — toàn bộ dùng JWT người dùng chuyển tiếp (`pkg/common/auth/auth.go:51,58,67,75,77-80`). Bảng `audit_logs` cấm `UPDATE`/`DELETE` ở tầng DB qua trigger `services/user/migrations/0001_init.sql:93-108`.
- Event NATS:
  - `user.password_reset_requested` — `user` **publish thẳng** (không qua outbox) khi tạo nhân viên (`services/user/internal/service/governance.go:501`); tiêu thụ bởi `notification`.
  - `user.shop_status_changed` — `user` phát qua `outbox_events` khi duyệt khóa/mở khóa gian hàng (`governance.go:1251,1382`); tiêu thụ bởi `product`, `promotion`, `notification`, `search`.
  - `payment.refunded` / `payment.refund_rejected` — `payment` phát qua `outbox_events` khi duyệt/từ chối hoàn tiền lớn (`docs/contracts.md:449,853`); tiêu thụ bởi `order` (và `notification` cho `payment.refunded`).
- Test phủ:
  - e2e: `tests/e2e/13_sites_backend_test.go:TestE2E_SitesBackend_ValidationLifecycleRBACAndAudit`, `tests/e2e/16_gateway_rules_test.go:TestE2E_GatewayRules`, `tests/e2e/30_user_bank_stats_test.go:TestUserW2BDirectGRPC`, `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`, `tests/e2e/47_search_b1_w3b3_test.go:TestE2E_W3B3_B1_SuspendedShopVisibility`, `tests/e2e/54_dem0812_be_features_test.go:TestE2E_Dem0812_AdminRBAC_AccountantPaymentMethodsAndModeratorCategories`.
  - e2e-web: `tests/e2e-web/19_w3b2_zalopay_config.test.mjs:1. [A6/F6/F7]...`, `tests/e2e-web/20_w3b2_admin_governance.test.mjs:1. [F9/F10/F13/F14] Passwordless staff onboarding, SSR route guards, capability enforcement, RoleRank F10 & buyer activities`, `tests/e2e-web/20_w3b2_admin_governance.test.mjs:2. [F11/F12] Two-person shop suspension...`.
- Mức hiện thực: Đủ (tạo nhân viên, phân 6 vai trò RBAC đồng nhất UI/BFF/Gateway/Service, audit log append-only có trước/sau + tra cứu đa chiều + trigger DB chống sửa/xóa, duyệt 2 người `maker != checker` cho khóa gian hàng và hoàn tiền lớn).
- Nghi lỗi: không tìm thấy (ghi nhận kiến trúc: `AdminAudit` ở gateway ghi bất đồng bộ sau khi trả HTTP response có retry 3 lần tại `services/gateway/internal/middleware/audit.go:171`, trong khi các mutation của `user` tự ghi trong TX).

## UC-A12 Cấu hình hãng vận chuyển
- Vai trò: Admin (`carriers.read`/`carriers.write`: `super_admin, admin, ops` — `pkg/common/auth/capabilities.json`).
- Các bước trên UI: `/admin/settings` tab "Đơn vị vận chuyển" (`web/src/features/admin/AdminCarriersPanel.tsx`) — bật/tắt hãng, nhập API token (write-only), cấu hình bảng phí dự phòng theo 3 vùng (`SAME_PROVINCE`, `SAME_REGION`, `CROSS_REGION`) và cân nặng cơ sở/phụ phí 500g, bấm Lưu và Kiểm tra kết nối.
- BFF + Gateway REST:
  - `GET /api/admin/carriers` → `GET /api/v1/admin/carriers` (`services/gateway/internal/router/router.go:620`)
  - `PUT /api/admin/carriers/[code]` → `PUT /api/v1/admin/carriers/{code}` (`router.go:621`, audit che `api_token` tại `services/gateway/internal/middleware/audit.go:468`)
  - `POST /api/admin/carriers/[code]/test` → `POST /api/v1/admin/carriers/{code}/test` (`router.go:622`)
- RPC: `ShippingService.AdminListCarriers`, `ShippingService.AdminUpdateCarrier`, `ShippingService.AdminTestCarrier` — đều dùng JWT người dùng chuyển tiếp (`internalRPCs` là `nil`). Backend mã hóa token bằng AES-256-GCM (`services/shipping/internal/service/shipping.go:1796`), bắt buộc vượt qua `TestConnection` khi bật hãng (`shipping.go:1819`), xóa cache cấu hình (`shipping.go:1841`), và vẫn cho webhook cập nhật vận đơn dở khi hãng đã tắt (`shipping.go:1913`).
- Event NATS: Không có.
- Test phủ:
  - e2e: `tests/e2e/21_shipping_ops_test.go:TestE2E_ShippingW2AOps`, `tests/e2e/23_gateway_w2_test.go:TestE2E_GatewayW2SecurityAndRoutes`, `tests/e2e/32_gateway_w2b_test.go:TestE2E_GatewayW2B`, `tests/e2e/40_shipping_w3a_test.go:TestE2E_ShippingWave3a`, `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`.
  - e2e-web: `tests/e2e-web/14_returns_refunds_password.test.mjs:6c & 6e: Seller/Admin carrier & reconciliation smoke...`, `tests/e2e-web/18_w3b_a5_cod_shipping.test.mjs:E20/E21: Admin /admin/reconciliation...`.
- Mức hiện thực: Đủ (nhập & mã hóa token, bật/tắt hãng, bảng phí dự phòng theo vùng & cân nặng, kiểm tra kết nối chặn bật khi token sai, vận đơn cũ vẫn tiếp tục nhận webhook khi tắt hãng).
- Nghi lỗi: không tìm thấy.

## UC-A13 Cấu hình phương thức thanh toán
- Vai trò: Admin (`payment_methods.read`/`payment_methods.write`: `super_admin, admin, accountant, ops` — `pkg/common/auth/capabilities.json`).
- Các bước trên UI: `/admin/settings` tab "Cổng thanh toán" (`web/src/features/admin/AdminPaymentMethodsPanel.tsx`) — bật/tắt `COD`, `VIETQR`, `ZALOPAY`, đặt hạn mức `min_order_vnd`/`max_order_vnd` và thời hạn thanh toán `expiry_minutes`, nhập khóa write-only (chỉ xem preview dạng che), khóa lạc quan `expected_version` (`409 VERSION_CONFLICT`), chặn tắt phương thức cuối cùng.
- BFF + Gateway REST:
  - Admin: `GET /api/admin/payment-methods` → `GET /api/v1/admin/payment-methods` (`services/gateway/internal/router/router.go:601`); `PUT /api/admin/payment-methods/[method]` → `PUT /api/v1/admin/payment-methods/{method}` (`router.go:602`, audit che `credentials` và giữ `credential_previews` tại `services/gateway/internal/middleware/audit.go:473,519,541`).
  - Public checkout: `GET /api/payment-methods` → `GET /api/v1/payment-methods` (`router.go:284`).
- RPC:
  - `PaymentService.UpdatePaymentMethodConfig`: dùng JWT người dùng chuyển tiếp; mã hóa AES-256-GCM và ghi `payment_credential_audit_logs` trong TX (`services/payment/src/service.rs:596`).
  - `PaymentService.GetPaymentMethodConfigs`: public khi checkout gọi, admin JWT khi xem cấu hình kèm preview, và **RPC nội bộ dùng token service** cho `order-service` (`services/payment/src/auth.rs:93`, `services/order/internal/clients/payment_config.go:41-51`, đọc trực tiếp DB không cache).
- Event NATS: Không có (checkout đọc trực tiếp từ Postgres nên phản ánh ngay lập tức).
- Test phủ:
  - e2e: `tests/e2e/44_zalopay_payment_w3b2_test.go:TestE2E_W3B2_A6_ZaloPayAndPaymentMethods`, `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`, `tests/e2e/54_dem0812_be_features_test.go:TestE2E_Dem0812_AdminRBAC_AccountantPaymentMethodsAndModeratorCategories`.
  - e2e-web: `tests/e2e-web/19_w3b2_zalopay_config.test.mjs:1. [A6/F6/F7] Admin /admin/settings config, optimistic lock 409 VERSION_CONFLICT, site public /api/payment-methods & audit log`, `tests/e2e-web/19_w3b2_zalopay_config.test.mjs:4. [A6/F5]...`.
- Mức hiện thực: Đủ (bật/tắt COD/QR/ZaloPay, lưu khóa mã hóa write-only chỉ hiển thị dạng che, đặt hạn mức min/max & thời hạn thanh toán, tắt nhanh phản ánh ngay ở checkout).
- Nghi lỗi: không tìm thấy.

## UC-A14 Xử lý giao dịch thanh toán không khớp
- Vai trò: Admin kế toán (`ledger.read`: `super_admin, admin, accountant, ops`; `reconciliation.write`: `super_admin, admin, accountant`; `orders.read` để tra đơn — `pkg/common/auth/capabilities.json`).
- Các bước trên UI: `/admin/reconciliation` tab "Giao dịch lệch" (`web/src/features/admin/AdminReconciliationClient.tsx`) — lọc hàng đợi (`pending`, `awaiting_topup`, `assigned`, `refunded`, `suspended`), xem số tiền/mã giao dịch/thời gian, tìm đơn theo số tiền, số cuối SĐT hoặc tiền tố mã đơn, chọn xử lý: `ASSIGN` (gán đơn, chuyển thừa tự tạo hoàn phần thừa), `REQUEST_TOPUP` (chuyển thiếu tạo QR chuyển bù), `REFUND` (hoàn tiền gắn payment hoặc thủ công), `SUSPEND` (tạm treo).
- BFF + Gateway REST:
  - `GET /api/admin/reconciliation/queue` → `GET /api/v1/admin/reconciliation/queue` (`services/gateway/internal/router/router.go:616`)
  - `GET /api/admin/orders` (query `amount_vnd`, `buyer_phone_suffix`, `order_code_prefix`) → `GET /api/v1/admin/orders` (`router.go:590`, `services/gateway/internal/router/handlers_order.go:1319`)
  - `POST /api/admin/reconciliation/queue/[id]/resolve` → `POST /api/v1/admin/reconciliation/queue/{id}/resolve` (`router.go:617`, kèm `Idempotency-Key`)
- RPC: `PaymentService.ListReconciliationQueue`, `PaymentService.ResolveReconciliationItem`, `OrderService.ListOrders` — đều dùng JWT người dùng chuyển tiếp (không dùng token service).
- Event NATS: `payment` phát qua `outbox_events` trong cùng TX (`services/payment/src/service.rs:7433,7662,7792`):
  - `payment.reconciliation.resolved` (cho `ASSIGN`, `REQUEST_TOPUP`, `REFUND`; `SUSPEND` không phát) → `notification` (`services/notification/internal/service/notification.go:2354`, gửi link QR chuyển bù / thông báo hoàn tiền).
  - `payment.succeeded` (khi `ASSIGN` hoặc khách trả xong QR chuyển bù) → `order, notification`.
  - `payment.refund_settled` (khi tất toán lệnh hoàn phần thừa/hoàn tiền) → `order, notification`.
- Test phủ:
  - e2e: `tests/e2e/20_payment_ops_test.go:TestE2E_PaymentOps_ReconciliationQueue_And_VnReconcile`, `tests/e2e/20_payment_ops_test.go:TestE2E_PaymentOps_ReviewFixes`, `tests/e2e/20_payment_ops_test.go:TestE2E_PaymentOps_Review2Independent`, `tests/e2e/42_shipping_cod_w3b_test.go:TestE2E_W3B_CODReconciliationCSV`, `tests/e2e/44_zalopay_payment_w3b2_test.go:TestE2E_W3B2_A6_ZaloPayAndPaymentMethods`, `tests/e2e/45_admin_rbac_approvals_w3b2_test.go:TestE2E_W3B2_A7_AdminRBACApprovalsAndAudit`, `tests/e2e/53_audit14_a14_reconciliation_test.go:TestE2E_A14_UnmatchedVietQRManualRefund`, `tests/e2e/57_a14_topup_flow_test.go:TestE2E_A14_TopupFlow`.
  - e2e-web: `tests/e2e-web/14_returns_refunds_password.test.mjs:6c & 6e: Seller/Admin carrier & reconciliation smoke...`, `tests/e2e-web/18_w3b_a5_cod_shipping.test.mjs:E20/E21: Admin /admin/reconciliation...` (chủ yếu smoke trang và đối soát COD; chưa có e2e-web đầy đủ cho luồng `ASSIGN`/`REQUEST_TOPUP`/`REFUND`).
- Mức hiện thực: Đủ (hàng đợi giao dịch lệch, tìm đơn theo số tiền/SĐT/mã đơn gần đúng, gán đơn, chuyển thiếu yêu cầu bù hoặc hoàn, chuyển thừa xác nhận đơn + hoàn phần thừa, treo, phát event outbox và ghi audit log).
- Nghi lỗi:
  - `services/payment/src/service.rs:6856-6859`: chuỗi báo lỗi validation trạng thái hàng đợi liệt kê `expected pending|assigned|refunded|suspended`, thiếu `awaiting_topup` dù dòng 6856 có chấp nhận `awaiting_topup` (lỗi thông báo nhỏ).

## UC-A15 Quản lý từ khoá cấm và hàng cấm
- Vai trò: Admin kiểm duyệt (`banned_keywords.read`: `super_admin, admin, moderator, ops`; `banned_keywords.write`: `super_admin, admin, moderator`; danh mục hàng cấm dùng `categories.write`: `super_admin, admin, moderator, ops` — `pkg/common/auth/capabilities.json`).
- Các bước trên UI:
  - `/admin/moderation` tab "Từ khóa cấm" (`web/src/features/admin/AdminBannedKeywordsTab.tsx`): thêm/sửa/bật-tắt/xóa từ khóa với mức `BLOCK` (chặn) hoặc `REVIEW` (chờ duyệt), xem trước số sản phẩm bị ảnh hưởng (`Preview`), chạy quét lại sản phẩm đang bán theo lô (`dry_run` hoặc thực thi).
  - `/admin/settings` tab "Danh mục" (`web/src/features/admin/AdminCategoriesPanel.tsx`): bật/tắt cờ danh mục hàng cấm `is_prohibited`.
- BFF + Gateway REST:
  - `GET/POST /api/admin/banned-keywords` → `GET/POST /api/v1/admin/banned-keywords` (`services/gateway/internal/router/router.go:568-569`)
  - `PUT/DELETE /api/admin/banned-keywords/[id]` → `PUT/DELETE /api/v1/admin/banned-keywords/{id}` (`router.go:570-571`)
  - `POST /api/admin/banned-keywords/preview` → `POST /api/v1/admin/banned-keywords/preview` (`router.go:572`)
  - `POST /api/admin/banned-keywords/rescan` → `POST /api/v1/admin/banned-keywords/rescan` (`router.go:573`)
  - Kết hợp `POST/PUT /api/admin/categories*` cho `is_prohibited` (`router.go:560-561`).
- RPC:
  - Dùng JWT người dùng chuyển tiếp: `ProductService.ListBannedKeywords`, `CreateBannedKeyword`, `UpdateBannedKeyword`, `DeleteBannedKeyword`, `PreviewBannedKeyword`, `RescanProductsForBannedContent`.
  - RPC nội bộ dùng token service: `ProductService.ListBannedKeywords` chấp nhận `chat-service` (`pkg/common/auth/auth.go:128`, `services/chat/internal/productclient/client.go:60,303`) để lọc tin nhắn chat dùng chung bộ chuẩn hóa `pkg/common/moderation/normalize.go`; khi quét lại phát hiện sản phẩm thuộc danh mục cấm, `product-service` gọi `UserService.RecordShopViolation` (`pkg/common/auth/auth.go:48`, `services/product/internal/server/moderation.go:640-651`).
- Event NATS: Khi `RescanProductsForBannedContent` (chạy thật) từ chối hoặc hạ sản phẩm về chờ duyệt, `product` phát qua `outbox_events` (`services/product/internal/server/moderation.go:564,618`):
  - `product.reviewed` → `notification`
  - `product.deleted` → `search`
- Test phủ:
  - e2e: `tests/e2e/41_reviews_moderation_w3b_test.go:TestE2E_W3B_BannedKeywordsProhibitedCategoriesAndRescan`, `tests/e2e/41_reviews_moderation_w3b_test.go:TestE2E_W3B_ProductReviewsAndPrivacy`, `tests/e2e/41_reviews_moderation_w3b_test.go:TestE2E_W3B_ProductReviewAndModerationGRPCRBAC`, `tests/e2e/46_a8_buyer_seller_w3b3_test.go:TestE2E_W3B3_A8_UC_S13_BulkCSVImport`.
  - e2e-web: `tests/e2e-web/17_w3b_reviews_moderation.test.mjs:E1/E2/E3: Admin banned-keyword preview + dry-run rescan & prohibited category blocks seller product creation`, `tests/e2e-web/17_w3b_reviews_moderation.test.mjs:E6 & E6-bis: Verified COMPLETED review on site...`, `tests/e2e-web/20_w3b2_admin_governance.test.mjs:1. [F9/F10/F13/F14]...`.
- Mức hiện thực: Đủ (CRUD từ khóa mức `BLOCK`/`REVIEW` & danh mục hàng cấm, chuẩn hóa văn bản chống lách ký tự lạ, xem trước ảnh hưởng, quét lại sản phẩm đang bán, áp dụng cho sản phẩm + đánh giá + chat).
- Nghi lỗi:
  - `services/chat/internal/service/chat.go:1174-1214`: khi `product` lỗi, chat **fail-open** (cho gửi tin nhắn đi qua); với từ khóa mức `REVIEW`, chat không có hàng đợi chờ duyệt nên cho qua (chỉ ghi metric), ngược với `CreateReview` chặn cả `REVIEW` lẫn `BLOCK` (`services/product/internal/server/reviews.go:332-340`).
  - `services/product/internal/server/moderation.go:640-651`: gọi `UserService.RecordShopViolation` sau commit TX (không qua outbox), có thể mất bản ghi vi phạm nếu `user` lỗi tạm thời.
  - `docs/contracts.md:295-300`: bảng 4.2 còn ghi RBAC là `admin, super_admin`, cũ hơn `docs/contracts.md:715`, `capabilities.json` và `services/gateway/internal/router/router.go:568-573` (cho phép `moderator` đọc/ghi và `ops` đọc).

## UC-A16 Phát hiện gian lận
- Vai trò: Hệ thống; Admin.
- Các bước trên UI: không có UI.
- BFF + Gateway REST: không tìm thấy.
- RPC: không tìm thấy (chỉ có cơ chế đếm bom COD `UserService.RecordCODRejection` phục vụ chặn COD ở UC-PAY02, không phải hệ thống phát hiện gian lận đơn ảo/đánh giá ảo/lạm dụng voucher).
- Event NATS: không tìm thấy.
- Test phủ: KHÔNG CÓ.
- Mức hiện thực: Chưa có (ưu tiên Thấp, không bắt buộc cài đặt theo `docs/spec.md:39` — thiếu toàn bộ job chấm điểm rủi ro, hàng đợi xem xét, xử lý hủy đơn/thu hồi voucher-xu/gỡ đánh giá/điểm phạt, và chặn voucher tức thời theo rủi ro khi checkout).
- Nghi lỗi: không tìm thấy.

## Bảng tóm tắt

| UC | Vai trò | Route UI chính | Service | e2e | e2e-web | Mức hiện thực |
| --- | --- | --- | --- | --- | --- | --- |
| UC-A01 | Admin | `/admin/shops` | `user`, `notification`, `search` | Có (6) | Có (2) | Đủ |
| UC-A02 | Admin | `/admin/moderation` | `product`, `search`, `notification`, `user` | Có (7) | Gián tiếp (`APPROVE` + RBAC) | Đủ |
| UC-A03 | Admin | `/admin/settings` (Người dùng) | `user`, `order`, `gateway` | Có (3) | Có (2) | Đủ |
| UC-A04 | Admin | `/admin/settings` (Danh mục) | `product`, `search` | Có (7) | Có (3) | Một phần |
| UC-A05 | Admin | `/admin/disputes` | `order`, `payment`, `shipping`, `chat`, `product`, `promotion`, `notification`, `user` | Có (6) | Có (1) | Đủ |
| UC-A06 | Admin | `/admin` | `order`, `user`, `product` | Có (4) | Có (1) | Đủ |
| UC-A07 | Admin | `/admin/flash-sale` | `promotion`, `product`, `order` | Có (8) | Có (4) | Đủ |
| UC-A08 | Admin | không có UI | — | KHÔNG CÓ | KHÔNG CÓ | Chưa có |
| UC-A09 | Admin | `/admin/settings` (Biểu phí) | `product`, `payment`, `order` | Có (3) | Có (1 — payment fee) | Đủ |
| UC-A10 | Admin | không có UI | `user` (log vi phạm mỏng) | KHÔNG CÓ | KHÔNG CÓ | Chưa có |
| UC-A11 | Admin (quản trị cấp cao) | `/admin/settings`, `/admin/audit-log` | `user`, `payment`, `gateway`, `notification`, `product`, `promotion`, `search` | Có (6) | Có (3) | Đủ |
| UC-A12 | Admin (vận hành) | `/admin/settings` (Đơn vị vận chuyển) | `shipping` | Có (5) | Có (2 — smoke) | Đủ |
| UC-A13 | Admin (vận hành/kế toán) | `/admin/settings` (Cổng thanh toán) | `payment`, `order` | Có (3) | Có (2) | Đủ |
| UC-A14 | Admin (kế toán) | `/admin/reconciliation` | `payment`, `order`, `notification` | Có (8) | Có (2 — smoke) | Đủ |
| UC-A15 | Admin (kiểm duyệt) | `/admin/moderation`, `/admin/settings` | `product`, `chat`, `user`, `search`, `notification` | Có (4) | Có (3) | Đủ |
| UC-A16 | Hệ thống; Admin | không có UI | — | KHÔNG CÓ | KHÔNG CÓ | Chưa có |
