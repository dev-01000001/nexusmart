# Ma trận luồng nhóm Trợ lý AI (`UC-AI01` – `UC-AI14`)

> Phạm vi: toàn bộ 14 use case có mã `UC-AI*` trong `docs/spec.md:60-73` (không bao gồm `UC-A*`). Kiểm tra đọc-chỉ trên nhánh `feat/r2-on-dinh-dong-goi`.
> Lưu ý chung về xác thực nội bộ: `services/assistant/cmd/server/main.go:255-261` không nắm giữ khoá ký service token (chỉ verify); tất cả RPC của `AssistantService` (trừ `GetReviewSummary` public) đều đặt `internalRPCs[...] = nil` trong `pkg/common/auth/auth.go:252-268` (chỉ nhận JWT người dùng cuối, từ chối service token).

---

## UC-AI01 Tư vấn mua hàng bằng hội thoại
- Vai trò: Người mua; LLM API.
- Các bước trên UI: Trên mọi trang website cửa hàng `/s/[host]/**` (`web/src/features/site/SiteSupportDock.tsx:279` gắn `SiteAssistantWidget`), người mua mở hộp thoại Trợ lý AI, nhập nhu cầu tự nhiên (giá, danh mục, mục đích), nhận câu trả lời stream kèm thẻ sản phẩm (product card + link) và thẻ mã giảm giá, rồi hỏi tiếp nhiều lượt có giữ ngữ cảnh hội thoại và ngữ cảnh trang (`web/src/features/assistant/SiteAssistantWidget.tsx:380-560`). Host gốc `(shop)` không bật trợ lý (`/api/assistant/*` trả 404).
- BFF + Gateway REST:
  - BFF `POST /api/assistant/chat` (`web/src/app/api/assistant/chat/route.ts:15`) → Gateway `POST /api/v1/assistant/chat` (`services/gateway/internal/router/handlers_assistant.go:136,312`) → reverse proxy SSE sang `assistant:8091/assistant/chat` (`services/assistant/internal/httpserver/server.go:112`).
  - Trong quá trình gọi tool nội bộ (chuyển tiếp JWT người mua nếu có): `assistant` có thể gọi Gateway `GET /api/v1/search` (fallback HTTP), `GET /api/v1/flash-sales`, `GET /api/v1/cart`, `GET /api/v1/vouchers` (`services/assistant/internal/tools/gateway_client.go:130-260`).
- RPC: Luồng chat chính là HTTP SSE (không qua gRPC). Bên trong tool `search_products` gọi `SearchService.SearchProducts` (public, `pkg/common/auth/auth.go:311`, gỡ header auth ở `services/assistant/internal/retriever/grpc_search.go:29-58` với `SEARCH_MODE_HYBRID`), fallback `ProductService.ListProducts` (public, `grpc_search.go:86`) và `ProductService.GetSKUsBatch` (public, `grpc_search.go:148`). Không có RPC nào trong luồng này dùng token service từ `assistant`.
- Event NATS: Luồng chat không phát event NATS. Dữ liệu embedding sản phẩm mà RAG truy xuất được đồng bộ bất đồng bộ qua `product.upserted` / `product.deleted` do `product` phát qua `outbox_events` (`services/product/internal/server/search_index.go:383-422`), `search` tiêu thụ (`services/search/internal/events/consumer.go:141`).
- Test phủ:
  - `tests/e2e/18_assistant_test.go:TestE2E_Assistant_SSERAGToolsHandoffSellerAndGuardrails/SSEChat_ShopScopedRAGAndTTFT`
  - `tests/e2e-web/06_search_chat_assistant.test.mjs:c) Site host assistant (bach-dang): SSE streaming, review-summary, authenticated handoff, root host 404 & CSRF 403`
  - `tests/e2e-web/24_audit14_regressions.test.mjs:F-03: POST /api/assistant/chat on site host accepts 5,000-char assistant history + new user prompt with 200 SSE stream`
- Mức hiện thực: Đủ (đủ RAG pgvector+Meilisearch theo cửa hàng, trích ràng buộc giá/danh mục, trả product card + link, giữ ngữ cảnh nhiều lượt, kiểm chứng `VerifyGrounding` không bịa sản phẩm, từ chối lịch sự ngoài phạm vi, fallback tìm kiếm khi LLM lỗi/timeout trước khi phát token, chặn và ghi log prompt injection, lưu hội thoại đã che PII tại `services/assistant/internal/store/postgres.go:73-80`).
- Nghi lỗi:
  - `services/assistant/internal/service/chat.go:1058-1063` và `services/assistant/internal/retriever/grpc_search.go:47`: hàm `streamKeywordFallback` (chạy khi LLM lỗi/timeout) vẫn gọi `s.products.Search(...)` vốn ép `Mode: SEARCH_MODE_HYBRID` thay vì ép chế độ từ khoá (`SEARCH_MODE_KEYWORD`), nên vẫn phụ thuộc bước vector trước khi tự hạ cấp trong `search`.

---

## UC-AI02 Tìm kiếm ngữ nghĩa
- Vai trò: Người mua (và Admin vận hành reindex).
- Các bước trên UI:
  - Người mua: gõ truy vấn tự nhiên trên thanh tìm kiếm hoặc trang `/s/[host]/search` (`web/src/app/(site)/s/[host]/search/page.tsx`, `web/src/features/search/SiteSearchBar.tsx`, `SiteSearchResults.tsx`) → xem danh sách sản phẩm xếp hạng hybrid + bộ lọc giá/danh mục/sắp xếp.
  - Admin: trang `/admin/settings` (`web/src/app/(admin)/admin/settings/page.tsx:73` → `AdminConfigClient.tsx:421` → `AdminSearchReindexBlock.tsx:49,98`) kích hoạt dựng lại chỉ mục và theo dõi tiến độ.
- BFF + Gateway REST:
  - Người mua: BFF `GET /api/search` (`web/src/app/api/search/route.ts` → `web/src/lib/server/shopSearch.ts:131`) → Gateway `GET /api/v1/search` (`services/gateway/internal/router/handlers_search.go:533`, `router.go:287`).
  - Admin: BFF `POST /api/admin/search/reindex` và `GET /api/admin/search/reindex/[jobId]` → Gateway `POST /api/v1/admin/search/reindex` và `GET /api/v1/admin/search/reindex/{job_id}` (`services/gateway/internal/router/router.go:625-626`).
- RPC:
  - `SearchService.SearchProducts` (public, không dùng token service, `pkg/common/auth/auth.go:311`); khi `search` lỗi Gateway fallback `ProductService.ListProducts` (public).
  - `SearchService.HybridSearch` tồn tại trong proto (`proto/nexusmart/search/v1/search.proto`) và đặt `internalRPCs[...]=nil` (JWT người dùng cuối, không nhận token service, `auth.go:230`), hiện không có caller production.
  - Admin reindex: `SearchService.ReindexAll`, `SearchService.GetReindexStatus` (JWT admin có quyền `search.reindex`, `auth.go:231-232`); nội bộ worker reindex gọi `ProductService.ListProductsForIndex` (**RPC nội bộ dùng token service `search-service`**, `auth.go:114`) và `UserService.GetShopInternal` (**RPC nội bộ dùng token service `search-service`**, `auth.go:50`).
- Event NATS:
  - `product.upserted`, `product.deleted`, `product.category_updated`: `product` phát qua `outbox_events` (`services/product/internal/server/search_index.go:383-460`) → `search` tiêu thụ (`search-product-events`, `services/search/internal/events/consumer.go:141`) để cập nhật Meilisearch và vector pgvector.
  - `user.shop_reviewed`, `user.shop_status_changed`: `user` phát qua `outbox_events` (`services/user/internal/events/publisher.go:49,120`, `services/user/internal/service/governance.go:1323`) → `search` tiêu thụ (`search-user-events`).
  - `promotion.shop_discount_changed`: `promotion` phát qua `outbox_events` (`services/promotion/internal/store/outbox.go:24,294`) → `search` tiêu thụ (`search-promotion-events`).
- Test phủ:
  - `tests/e2e/47_search_b1_w3b3_test.go:TestE2E_W3B3_B1_VietnameseTypoSynonymsHybridRRFAndSort`, `TestE2E_W3B3_B1_ReindexAndRBAC`, `TestE2E_W3B3_B1_ManualFault_SearchStoppedFallback`
  - `tests/e2e/16_search_test.go:TestE2E_Search_VietnameseIndexingFiltersFacetsAndSuggest/GRPC_HybridSearchAndSimilarProducts_ShopIsolation`
  - `tests/e2e-web/06_search_chat_assistant.test.mjs:a) Site host search (bach-dang) scopes strictly to shopId, matches accented & unaccented queries, SSR /search 200, root host 404`
  - `tests/e2e-web/22_search_b1.test.mjs:1. Root host retires /danh-muc, /search, /api/search*; site host serves /search, /api/search, /api/search/suggest, guest /api/search/history 401`, `2. Site BFF search history & Gateway B1 Search contract: Vietnamese folding, typo/synonym, price/sort/in_stock filters, suggest, history & admin reindex RBAC`
- Mức hiện thực: Đủ (đã có embedding truy vấn + pgvector + Meilisearch kết hợp RRF theo `ShouldUseHybrid` ở `services/search/internal/service/search.go:229,352`; truy vấn <3 từ hoặc mã sản phẩm ưu tiên từ khoá; lỗi embedder hạ cấp `keyword_only` dùng Meilisearch thay Elasticsearch theo ADR-0004 ở `search.go:438-443`; lỗi `search` hạ cấp `product_fallback`).
- Nghi lỗi:
  - `services/search/internal/service/search.go:506` (và comment dòng 1025, 1060) ghi nhận `HybridSearch` / `ReindexAll` / `GetReindexStatus` chấp nhận service token, nhưng `pkg/common/auth/auth.go:230-232` đặt cả 3 method `= nil` (từ chối mọi service token với `PermissionDenied`); đồng thời `HybridSearch` không được Gateway hay `assistant` gọi trong production.
  - `web/src/lib/server/shopSearch.ts:131-144` không chuyển tiếp tham số query `mode` (`auto`/`keyword`/`hybrid`) từ `GET /api/search` sang Gateway `GET /api/v1/search`, nên client web luôn bị cố định ở mặc định `auto` của Gateway.

---

## UC-AI03 Tra cứu đơn hàng qua chat
- Vai trò: Người mua.
- Các bước trên UI: Trên `/s/[host]/**`, người mua mở `SiteAssistantWidget` và hỏi trạng thái đơn (ví dụ "đơn của tôi đến đâu rồi" hoặc nêu mã `NM-...`); nếu chưa đăng nhập widget nhắc đăng nhập kèm link `/login?next=...`; nếu có nhiều đơn trợ lý liệt kê mã đơn để người mua chọn tiếp trong cùng khung chat.
- BFF + Gateway REST:
  - BFF `POST /api/assistant/chat` (`web/src/app/api/assistant/chat/route.ts:15`) → Gateway `POST /api/v1/assistant/chat` (`services/gateway/internal/router/handlers_assistant.go:136`) → `assistant:8091/assistant/chat`.
  - Tool `get_order_status` trong `assistant` gọi ngược Gateway `GET /api/v1/orders/{id}` hoặc `GET /api/v1/orders` mang nguyên Bearer JWT của người mua (`services/assistant/internal/tools/gateway_client.go:87-128`, `registry.go:1874-1898`).
- RPC: Gateway định tuyến sang `OrderService.GetOrder` và `OrderService.ListOrders` (không phải RPC token service; `pkg/common/auth/auth.go:181-182` đặt `= nil`, chỉ nhận JWT người dùng cuối).
- Event NATS: Không có.
- Test phủ:
  - `tests/e2e/18_assistant_test.go:TestE2E_Assistant_SSERAGToolsHandoffSellerAndGuardrails/OrderLookup_BuyerJWTForwardedAndCrossBuyerIsolated`
  - e2e-web: KHÔNG CÓ (chưa có test e2e-web gọi tool `get_order_status` qua `/api/assistant/chat`).
- Mức hiện thực: Đủ (đủ kiểm tra đăng nhập trả `RequiresAuth: true`, chuyển tiếp JWT người mua để `OrderService` chặn truy cập chéo tài khoản và kiểm tra đúng `shop_id` cửa hàng, xử lý nhiều đơn bằng `needs_selection: true` + `choices` kèm chỉ dẫn prompt tại `services/assistant/internal/service/chat.go:1518`).
- Nghi lỗi: Không tìm thấy lỗi trái đặc tả/hợp đồng (ghi chú giới hạn nhỏ: `lookupBuyerOrderByCode` tại `services/assistant/internal/tools/registry.go:1874-1898` chỉ duyệt tối đa 5 trang × 20 = 100 đơn gần nhất khi tìm theo mã `NM-...`).

---

## UC-AI04 Thêm vào giỏ qua chat
- Vai trò: Người mua.
- Các bước trên UI: Trên `/s/[host]/**`, người mua nhắn yêu cầu thêm sản phẩm vừa được gợi ý vào giỏ trong `SiteAssistantWidget`; nếu sản phẩm có nhiều biến thể hoặc hết hàng trợ lý hỏi lại biến thể / gợi ý sản phẩm thay thế; khi đủ điều kiện, UI hiển thị thẻ xác nhận (`pendingCartActions`, `web/src/features/assistant/SiteAssistantWidget.tsx:702-769,1370`) với nút Xác nhận/Huỷ (hoặc người mua nhắn xác nhận bằng chữ, `web/src/features/assistant/buyerChatRequest.ts:175-180` gửi `confirmed: true`). Sau khi xác nhận, giỏ hàng cập nhật và hiển thị link tới `/cart`.
- BFF + Gateway REST:
  - Lượt 1 (đề xuất & tạo hành động chờ): BFF `POST /api/assistant/chat` → Gateway `POST /api/v1/assistant/chat` → `assistant:8091/assistant/chat` (lưu `assistant:pending_cart:<uid>:<shop_id>` trong Redis, TTL 10 phút, trả `requires_confirmation: true`).
  - Lượt 2 (bấm nút Xác nhận trên thẻ): BFF `POST /api/cart/items` → Gateway `POST /api/v1/cart/items` (`SiteAssistantWidget.tsx:729`).
  - Lượt 2 (nhắn xác nhận bằng chữ): BFF `POST /api/assistant/chat` (`confirmed: true`) → Gateway `POST /api/v1/assistant/chat` → `assistant` tiêu thụ nguyên tử bằng Lua GET+DEL rồi gọi Gateway `POST /api/v1/cart/items` bằng JWT người mua (`services/assistant/internal/tools/gateway_client.go`).
- RPC:
  - `ProductService.GetSKUsBatch` (public, không dùng token service, `services/assistant/internal/retriever/grpc_search.go:120`) để kiểm tra biến thể & tồn kho.
  - `SearchService.SimilarProducts` (public, không dùng token service, `pkg/common/auth/auth.go:313`, `grpc_search.go:70`) để gợi ý sản phẩm thay thế khi hết hàng.
  - `CartService.AddItem` (JWT người dùng cuối, không dùng token service, `pkg/common/auth/auth.go:146`).
- Event NATS: Không có.
- Test phủ:
  - e2e: KHÔNG CÓ (`tests/e2e/18_assistant_test.go` không có ca kiểm thử tool `add_to_cart`).
  - e2e-web: KHÔNG CÓ (`tests/e2e-web/06_search_chat_assistant.test.mjs` không có ca thêm vào giỏ qua chat).
- Mức hiện thực: Đủ (đủ kiểm tra đăng nhập, kiểm tra nhiều biến thể, gợi ý sản phẩm thay thế khi hết hàng, bắt buộc bước xác nhận trước khi gọi `CartService.AddItem`, trả link `/cart`, và không cung cấp tool checkout/thanh toán ở `services/assistant/internal/tools/registry.go:144-235`).
- Nghi lỗi:
  - `web/src/features/assistant/SiteAssistantWidget.tsx:729`: khi người mua bấm nút Xác nhận trên thẻ, UI gọi thẳng `addToCart(...)` (`POST /api/cart/items`) mà không báo `assistant` xoá khoá `assistant:pending_cart:<uid>:<shop_id>` trên Redis (tồn tại tối đa 10 phút; nếu ngay sau đó người mua nhắn từ xác nhận ngắn như "đồng ý", `buyerChatRequest.ts:175-180` không kích hoạt vì UI đã đánh dấu thẻ là `confirmed`, nhưng nếu client gửi `confirmed: true` thủ công có thể thêm trùng).

---

## UC-AI05 Tóm tắt đánh giá sản phẩm
- Vai trò: Người mua (xem); hệ thống (tạo); Người bán (cũng xem được tại `/seller/engagement`).
- Các bước trên UI:
  - Người mua: mở trang chi tiết sản phẩm `/s/[host]/products/[slug]` (`web/src/features/site/SitePdpView.tsx:1070` → `web/src/features/assistant/ProductReviewSummary.tsx`) xem khung tóm tắt ưu điểm, nhược điểm kèm nhãn "Tóm tắt đánh giá do AI tổng hợp"; nếu chưa đủ 10 đánh giá (`available: false`) khung tự ẩn.
  - Người bán: xem bản tóm tắt đánh giá sản phẩm trong `/seller/engagement` (`web/src/app/(seller)/seller/engagement/SellerInteractionClient.tsx:232`).
- BFF + Gateway REST:
  - Người mua: BFF `GET /api/products/[id]/review-summary` (`web/src/app/api/products/[id]/review-summary/route.ts`) → Gateway `GET /api/v1/products/{id}/review-summary` (`services/gateway/internal/router/handlers_assistant.go:151,772`).
  - Người bán: BFF `GET /api/seller/products/[id]/review-summary` (`web/src/app/api/seller/products/[id]/review-summary/route.ts`) → Gateway `GET /api/v1/products/{id}/review-summary`.
- RPC:
  - Gateway gọi `ProductService.GetProduct` (public) rồi `AssistantService.GetReviewSummary` (public, không dùng token service, `pkg/common/auth/auth.go:316`).
  - `AssistantService.RefreshReviewSummary` tồn tại trên gRPC (JWT người bán/admin có quyền `products.review`, không dùng token service, `auth.go:256`), không gắn route REST ở Gateway; việc làm mới tự động chạy nội bộ trong consumer NATS (`services/assistant/internal/service/reviews.go:127`).
- Event NATS: `review.created` do `product` phát qua `outbox_events` (`services/product/internal/server/reviews.go:398-408`) → `assistant` tiêu thụ bằng durable consumer `assistant-review-summarizer` (và lắng nghe thêm `product.review_created` qua `assistant-product-review-summarizer`, `services/assistant/internal/consumer/nats.go:177-178`) để chạy job tóm tắt và lưu cache PG + Redis.
- Test phủ:
  - `tests/e2e/18_assistant_test.go:TestE2E_Assistant_SSERAGToolsHandoffSellerAndGuardrails/HandoffFeedbackAndReviewSummary` (chỉ kiểm tra `GET /api/v1/products/{id}/review-summary` trả 200 và `min_reviews_required > 0`, chưa seed ≥10 đánh giá để kiểm tra job LLM).
  - `tests/e2e-web/06_search_chat_assistant.test.mjs:c) Site host assistant (bach-dang): SSE streaming, review-summary, authenticated handoff, root host 404 & CSRF 403` (chỉ kiểm tra HTTP 200 và schema `pros`/`cons`).
- Mức hiện thực: Đủ (đủ kích hoạt qua event `review.created`, ngưỡng ≥10 đánh giá ở `services/assistant/internal/service/reviews.go:224`, khử prompt injection gián tiếp ở `reviews.go:243`, lưu cache PG+Redis không gọi LLM khi xem trang, ẩn khi <10 đánh giá, giữ bản cũ nếu LLM lỗi/hết ngân sách ở `reviews.go:349`, hiển thị nhãn do AI tạo).
- Nghi lỗi: Không tìm thấy.

---

## UC-AI06 Sinh mô tả sản phẩm
- Vai trò: Người bán.
- Các bước trên UI: Trên `/seller/products/new` hoặc `/seller/products/[id]` (`web/src/features/seller/ProductFormView.tsx:581-651`), người bán nhập tên sản phẩm, chọn danh mục hoặc tối thiểu 1 thuộc tính, chọn giọng văn và bấm sinh mô tả → xem bản nháp (tiêu đề gợi ý, mô tả, điểm nổi bật), chọn áp dụng thay thế hoặc nối thêm vào ô mô tả, chỉnh sửa rồi bấm lưu sản phẩm.
- BFF + Gateway REST: BFF `POST /api/seller/assistant/describe-product` (`web/src/app/api/seller/assistant/describe-product/route.ts:13-39`) → Gateway `POST /api/v1/seller/assistant/describe-product` (`services/gateway/internal/router/handlers_assistant.go:175,470`).
- RPC: `AssistantService.DescribeProduct` (JWT người bán, không dùng token service, `pkg/common/auth/auth.go:254`).
- Event NATS: Không có.
- Test phủ:
  - `tests/e2e/18_assistant_test.go:TestE2E_Assistant_SSERAGToolsHandoffSellerAndGuardrails/SellerAssistantRoutesAndRBAC`
  - `tests/e2e-web/07_returns_seller_admin.test.mjs:b) Seller real pages (/seller/chat, /seller/profile, /seller/engagement, /seller/ai-reports) & Seller AI BFF on ROOT_HOST + RBAC/CSRF`
- Mức hiện thực: Đủ (đủ kiểm tra đầu vào quá ít cả ở BFF `describe-product/route.ts:23-25` và service `services/assistant/internal/service/seller.go:251-270`, giới hạn lượt/ngân sách ngày trả 429, trả bản nháp để người bán sửa rồi mới lưu).
- Nghi lỗi:
  - `services/assistant/internal/grpcserver/server.go:576-577` và `services/gateway/internal/httpx/response.go:224-225`: khi người bán vượt hạn mức lượt dùng/ngân sách trong ngày (`ErrRateLimited`/`ErrBudgetExceeded`/`ErrAbuseLocked`), `grpcserver` trả `codes.ResourceExhausted` làm rơi mất `RetryAfterSec`, và Gateway trả `429 RESOURCE_EXHAUSTED` không kèm header `Retry-After`.
  - `services/assistant/internal/service/seller.go:242`: `DescribeProduct` chỉ kiểm tra `cc.UserRole == "seller"`, không kiểm tra trạng thái cửa hàng đang `ACTIVE` (tiền điều kiện đặc tả "Gian hàng active") cũng như không kiểm tra `cc.SellerShopID != ""` (chỉ dựa vào lớp Gateway `requireSellerShopID` và JWT claims cũ cho tới khi hết hạn 15 phút).

---

## UC-AI07 Gợi ý sản phẩm cá nhân hoá
- Vai trò: Người mua.
- Các bước trên UI:
  - Trang chủ cửa hàng `/s/[host]` hiển thị khối `"Gợi ý hôm nay"` (`web/src/features/site/SiteRenderer.tsx:1375,1507` dùng `selectHomeTodayRecommendations` ở `web/src/features/site/homeDiscovery.ts:721-760` xếp hạng tĩnh theo tồn kho, rating, badge và rank).
  - Trang chi tiết sản phẩm `/s/[host]/products/[slug]` hiển thị khối `"Sản phẩm liên quan"` (`web/src/features/site/SitePdpView.tsx:1805`, dữ liệu từ `selectRelatedSiteProducts` ở `web/src/lib/server/sites.ts:592,637-641` chọn theo danh mục/danh sách hiện tại của cửa hàng).
- BFF + Gateway REST: Không có endpoint gợi ý cá nhân hoá (không tìm thấy `/api/recommendations`, `/api/v1/recommendations`, hay endpoint ghi nhận lượt click gợi ý).
- RPC: `SearchService.SimilarProducts` (public, không dùng token service, `pkg/common/auth/auth.go:313`) có truy vấn cosine similarity trên pgvector, nhưng hiện chỉ được `assistant` gọi nội bộ làm sản phẩm thay thế khi hết hàng trong `add_to_cart` (`services/assistant/internal/tools/registry.go:1931`), không được trang chủ hay PDP gọi.
- Event NATS: Không có.
- Test phủ:
  - e2e: KHÔNG CÓ cho luồng gợi ý cá nhân hoá (`tests/e2e/16_search_test.go:TestE2E_Search_VietnameseIndexingFiltersFacetsAndSuggest/GRPC_HybridSearchAndSimilarProducts_ShopIsolation` chỉ kiểm tra cô lập `shop_id` của gRPC `SimilarProducts`).
  - e2e-web: KHÔNG CÓ.
- Mức hiện thực: Một phần (mức ưu tiên Thấp trong `docs/spec.md:66`; chỉ mới có khối gợi ý tĩnh kiểu cold-start trên `/s/[host]` và sản phẩm cùng danh mục trên PDP cùng RPC `SimilarProducts` ở tầng `search`; **thiếu** so với Luồng chính & Hậu điều kiện: lưu và lấy lịch sử xem/mua của người mua, truy xuất sản phẩm tương tự theo embedding từ lịch sử hành vi, loại sản phẩm đã mua, và ghi nhận lượt click để đánh giá).
- Nghi lỗi: Không tìm thấy lỗi xung đột hợp đồng (thiếu phạm vi triển khai đã nêu ở mục Mức hiện thực).

---

## UC-AI08 Tìm kiếm bằng hình ảnh
- Cập nhật 23/12/2026: đã làm trên nhánh `feat/image-search`.
- Vai trò: Người mua (khách chưa đăng nhập vẫn dùng được).
- Các bước trên UI: bấm nút máy ảnh trong ô tìm kiếm của website cửa hàng (`web/src/features/search/ImageSearchButton.tsx`), chọn hoặc chụp ảnh → trình duyệt thu ảnh về cạnh dài tối đa 1024 px, xuất JPEG (mất EXIF/GPS) → chuyển sang `/search?q=...` hoặc `/search?category=...` với dải "Kết quả theo ảnh của bạn" (`ImageSearchStrip.tsx`), lọc giá, danh mục, sắp xếp như tìm bằng chữ.
- BFF + Gateway REST: BFF `POST /api/search/image` (`web/src/app/api/search/image/route.ts`, ép `shop_id` theo `Host`, host gốc trả 404) → Gateway `POST /api/v1/assistant/search-image` (đăng nhập tuỳ chọn, 20 lượt/phút/IP), rồi BFF tìm từng cụm từ bằng tìm kiếm sẵn có của cửa hàng.
- RPC: `AssistantService.DescribeSearchImage` (công khai, từ chối token service, `publicRPCs` trong `pkg/common/auth/auth.go`).
- Event NATS: Không có.
- **Lệch đặc tả:** `docs/spec.md:67` yêu cầu image embedding và tìm vector gần nhất trong pgvector. Bản này dùng mô hình thị giác (Claude) viết tối đa 3 cụm từ tiếng Việt rồi dùng tìm kiếm sẵn có, **không tạo image embedding**. Vì vậy kết quả giống theo loại hàng, màu, kiểu dáng mà mô hình tả được, không so độ giống giữa hai ảnh.
- **Luật khớp:** kết quả chỉ tính là khớp khi loại hàng trong ảnh (từ đầu của cụm từ) có trong tên hoặc danh mục sản phẩm, vì tìm kiếm trả cả láng giềng lỏng (tìm "tủ lạnh" ở cửa hàng áo thun vẫn ra áo thun).
- Luồng ngoại lệ: ảnh mờ → `unclear`, yêu cầu ảnh khác; không cụm nào khớp → mở danh mục của món hàng trong ảnh, cửa hàng không có danh mục đó thì `no_match`; ảnh vi phạm → `unsafe`, từ chối.
- Hậu điều kiện: ảnh không được lưu, cache hay ghi log ở tầng nào; cache chỉ giữ chữ, khoá có SHA-256 của ảnh.
- Test phủ:
  - e2e: `tests/e2e/63_image_search_test.go:TestE2E_SearchImage`.
  - e2e-web: `tests/e2e-web/27_image_search.test.mjs`.
  - Cả hai chạy với LLM mock, nên chưa đo độ đúng của mô hình trên ảnh thật.
- Mức hiện thực: Đủ (đủ luồng chính, 3 luồng ngoại lệ và hậu điều kiện, lệch cách làm ở bước 3 và 4 như trên).

---

## UC-AI09 Hỏi đáp số liệu kinh doanh cho người bán
- Vai trò: Người bán.
- Các bước trên UI: Người bán mở `/seller/ai-reports` (`web/src/app/(seller)/seller/ai-reports/page.tsx`, `SellerAiReportClient.tsx`), chọn khoảng thời gian (`7d`/`30d`/`today`...), nhập câu hỏi tự nhiên hoặc bấm chip gợi ý nhanh, bấm gửi → xem câu trả lời Markdown kèm bảng số liệu gốc (doanh thu, số đơn, tỷ lệ huỷ, số dư, top sản phẩm).
- BFF + Gateway REST: BFF `POST /api/seller/assistant/report` (`web/src/app/api/seller/assistant/report/route.ts`) → Gateway `POST /api/v1/seller/assistant/report` (`services/gateway/internal/router/handlers_assistant.go:174,410`). (Ngoài ra tool `get_seller_report` có đăng ký cho vai trò `seller` trong SSE chat `POST /api/v1/assistant/chat`, nhưng Kênh Người Bán không gắn khung chat trợ lý).
- RPC:
  - `AssistantService.SellerReport` (JWT người bán, không dùng token service, `pkg/common/auth/auth.go:253`).
  - Bên trong tool `get_seller_report` gọi `OrderService.GetSellerReport` qua gRPC chuyển tiếp JWT người bán (không dùng token service, `pkg/common/auth/auth.go:198`, `services/assistant/internal/tools/order_report_client.go:100`) và gọi Gateway `GET /api/v1/seller/balance` (`PaymentService.GetSellerBalance`, chuyển tiếp JWT người bán).
- Event NATS: Không có.
- Test phủ:
  - `tests/e2e/18_assistant_test.go:TestE2E_Assistant_SSERAGToolsHandoffSellerAndGuardrails/SellerAssistantRoutesAndRBAC`
  - `tests/e2e-web/07_returns_seller_admin.test.mjs:b) Seller real pages (/seller/chat, /seller/profile, /seller/engagement, /seller/ai-reports) & Seller AI BFF on ROOT_HOST + RBAC/CSRF`
- Mức hiện thực: Một phần (có giao diện `/seller/ai-reports`, RBAC và cách ly theo `shop_id` trong JWT người bán, gọi API báo cáo của `order` + `payment` khớp số liệu dashboard và không tự viết SQL; **thiếu** so với Luồng chính bước 2 & 4 và Luồng ngoại lệ: endpoint `SellerReport` không gọi LLM để chọn tool/tham số thời gian hay diễn giải theo câu hỏi, và không nhận diện/từ chối câu hỏi ngoài các tool có sẵn).
- Nghi lỗi:
  - `services/assistant/internal/service/seller.go:95-140`: `SellerReport` gọi `s.selectProvider(ctx)` nhưng bỏ qua kết quả (`_, _, err`), hoàn toàn không gọi LLM mà luôn dựng chuỗi cố định bằng `buildSellerReportNarrative(...)` bất kể nội dung `question`, đồng thời vẫn trừ quota/chi phí ước lượng (`seller.go:129-138`) và ghi model `"grounded-metrics"` (`seller.go:140`). Câu hỏi ngoài phạm vi tool không bị từ chối như Luồng ngoại lệ yêu cầu.
  - `web/src/app/(seller)/seller/ai-reports/SellerAiReportClient.tsx:55-56`: UI hiển thị 2 chip gợi ý nhanh `"Những SKU sắp hết hàng cần nhập gấp"` và `"So sánh doanh thu tuần này với tuần trước"`, nhưng tool `get_seller_report` không trả dữ liệu tồn kho SKU sắp hết hay số liệu kỳ trước để so sánh; bấm vào vẫn trả về bản tóm tắt doanh thu/top sản phẩm cố định.

---

## UC-AI10 Gợi ý câu trả lời chat cho người bán
- Vai trò: Người bán.
- Các bước trên UI:
  - Bật/tắt và theo dõi tỷ lệ sử dụng 30 ngày tại `/seller/profile` (`web/src/app/(seller)/seller/profile/SellerProfileClient.tsx:416-460,1948-2050`).
  - Trong hội thoại khách hàng tại `/seller/chat` (`web/src/app/(seller)/seller/chat/SellerChatClient.tsx:506,849-1010`), người bán bấm tạo gợi ý AI → xem 1–3 câu trả lời nháp, chọn chèn vào ô nhập để chỉnh sửa rồi tự bấm gửi (AI không tự gửi); hành động chọn/sửa/bỏ qua được gửi về endpoint feedback.
- BFF + Gateway REST:
  - `POST /api/seller/assistant/suggest-reply` → `POST /api/v1/seller/assistant/suggest-reply` (`web/src/app/api/seller/assistant/suggest-reply/route.ts:46`, `services/gateway/internal/router/handlers_assistant.go:176,520`).
  - `GET/PUT /api/seller/assistant/settings` → `GET/PUT /api/v1/seller/assistant/settings` (`handlers_assistant.go:177-178,588,615`).
  - `POST /api/seller/assistant/suggest-reply/feedback` → `POST /api/v1/seller/assistant/suggest-reply/feedback` (`handlers_assistant.go:179,656`).
  - `GET /api/seller/assistant/suggest-reply/stats` → `GET /api/v1/seller/assistant/suggest-reply/stats` (`handlers_assistant.go:180,706`).
- RPC:
  - `AssistantService.{SuggestReply, GetShopSettings, UpdateShopSettings, RecordReplySuggestionFeedback, GetReplySuggestionStats}` (tất cả là JWT người bán, không dùng token service, `pkg/common/auth/auth.go:255,260-263`).
  - Bên trong `SuggestReply`: gọi `ProductService.GetProduct` (public/optional, kiểm tra `p.ShopID == cc.SellerShopID`) và `UserService.{GetSitePage, GetSiteByShop, GetSiteDraft}` (chuyển tiếp JWT người bán, không dùng token service, `services/assistant/internal/service/shop_policy.go:122-165`), fallback RAG chính sách nền tảng.
- Event NATS: Không có.
- Test phủ:
  - `tests/e2e/18_assistant_test.go:TestE2E_Assistant_SSERAGToolsHandoffSellerAndGuardrails/SellerAssistantRoutesAndRBAC` (phủ `suggest-reply`, chống indirect prompt injection, buyer 403; chưa phủ `settings`/`feedback`/`stats` ở Go e2e).
  - `tests/e2e-web/07_returns_seller_admin.test.mjs:b) Seller real pages (/seller/chat, /seller/profile, /seller/engagement, /seller/ai-reports) & Seller AI BFF on ROOT_HOST + RBAC/CSRF` (phủ đủ `settings` bật/tắt→409, `suggest-reply`, `feedback`, `stats`, RBAC, CSRF).
- Mức hiện thực: Đủ (đủ lấy ngữ cảnh sản phẩm + chính sách cửa hàng + lịch sử chat, sinh 1–3 gợi ý, nhắc hỏi lại khách khi thiếu thông tin, khử prompt injection gián tiếp trong tin nhắn khách, không tự gửi tin, đo tỷ lệ chọn/sửa/bỏ qua và bật/tắt theo cửa hàng).
- Nghi lỗi: Không tìm thấy (lưu ý chung về header `Retry-After` khi trả 429 qua gRPC đã ghi ở UC-AI06 và UC-AI14).

---

## UC-AI11 Trả lời câu hỏi chính sách và FAQ
- Vai trò: Người mua; Người bán (theo đặc tả); Admin (quản lý tài liệu chính sách).
- Các bước trên UI:
  - Người mua: hỏi chính sách (đổi trả, vận chuyển, thanh toán, Flash Sale, bảo mật...) trong `SiteAssistantWidget` trên `/s/[host]/**` → nhận câu trả lời kèm liên kết trích nguồn.
  - Người bán: **không có UI** khung chat trợ lý trên Kênh Người Bán (`web/src/app/(seller)/layout.tsx` và `web/src/features/seller/` không gắn `SiteAssistantWidget` hay widget hỏi FAQ/phí sàn).
  - Admin: quản lý tài liệu chính sách Markdown tại `/admin/policies` (`web/src/app/(admin)/admin/policies/page.tsx`, `web/src/features/admin/AdminPoliciesClient.tsx`) — tạo, sửa, xoá tài liệu và nạp lại chỉ mục RAG ngay lập tức.
- BFF + Gateway REST:
  - Hỏi đáp: BFF `POST /api/assistant/chat` → Gateway `POST /api/v1/assistant/chat` → `assistant:8091/assistant/chat` (tool `search_policies`).
  - Quản lý tài liệu (Admin): BFF `GET /api/admin/assistant/policies`, `PUT /api/admin/assistant/policies/[slug]`, `DELETE /api/admin/assistant/policies/[slug]` → Gateway `GET /api/v1/admin/assistant/policies`, `PUT/DELETE /api/v1/admin/assistant/policies/{slug}` (`services/gateway/internal/router/router.go:634-636`, `handlers_assistant.go:1032,1058,1113`).
- RPC: `AssistantService.{AdminListPolicyDocs, AdminUpsertPolicyDoc, AdminDeletePolicyDoc}` (JWT nhân sự admin có quyền `assistant_policies.read/write`, không dùng token service, `pkg/common/auth/auth.go:265-267`). Truy xuất RAG chạy in-process trong `assistant` (`services/assistant/internal/policy/rag.go`, hybrid BM25 + embedding + RRF, gộp file nhúng `services/assistant/policies/*.md` và bảng `assistant_policy_docs`, gọi `Reload()` ngay khi admin sửa/xoá và `StartWatcher` đồng bộ định kỳ ở `rag.go:236,398`).
- Event NATS: Không có (đồng bộ giữa nhiều bản sao `assistant` dựa vào polling định kỳ của `StartWatcher`, không phát event NATS).
- Test phủ:
  - e2e: KHÔNG CÓ (`tests/e2e/18_assistant_test.go` không có ca riêng kiểm tra `search_policies` hay CRUD `/api/v1/admin/assistant/policies`).
  - e2e-web: `tests/e2e-web/06_search_chat_assistant.test.mjs:c) Site host assistant (bach-dang)...` và `tests/e2e-web/24_audit14_regressions.test.mjs:AI13...` có gửi câu hỏi đổi trả lên `/api/assistant/chat` nhưng không kiểm tra trích nguồn hay admin CRUD `/api/admin/assistant/policies`.
- Mức hiện thực: Một phần (đủ RAG chính sách hybrid, trích nguồn, từ chối + gợi ý gặp nhân viên khi không có thông tin, và admin CRUD nạp lại chỉ mục ngay; **thiếu**: (1) không có UI khung chat trợ lý cho vai trò Người bán trên `(seller)` để hỏi FAQ/phí sàn, và (2) không có trang đích hiển thị điều khoản gốc nền tảng theo slug mà trích nguồn dẫn tới).
- Nghi lỗi:
  - `services/assistant/internal/policy/rag.go:736,776` sinh đường dẫn trích nguồn `/policies/<slug>#<anchor>`, nhưng frontend không có route `/policies/[slug]` (`web/src/app/(site)/s/[host]/[...rest]/page.tsx` trả 404 nếu mở thẳng), còn `web/src/features/assistant/assistantMarkdown.ts:109-111` viết lại toàn bộ `/policies/<slug>` thành `/policies#info-policies` — dẫn sang trang chính sách của **cửa hàng** (`(site)/s/[host]/policies/page.tsx`) thay vì điều khoản gốc nền tảng do admin quản lý.
  - `services/assistant/internal/service/policy_docs.go:102-121`: `AdminListPolicyDocs` chỉ đọc bảng DB `assistant_policy_docs` (mặc định rỗng sau migration `000004_ai11_ai12_ai13.sql` và không được seed), bỏ qua 6 tài liệu chính sách mặc định nhúng trong `services/assistant/policies/*.md` mà RAG đang dùng; trang `/admin/policies` vì vậy hiển thị trống dù trợ lý vẫn đang trả lời từ 6 tài liệu này.

---

## UC-AI12 Chuyển tiếp sang nhân viên hỗ trợ
- Vai trò: Người mua; nhân viên chăm sóc khách hàng (Admin/CSKH).
- Các bước trên UI:
  - Người mua: trong `SiteAssistantWidget` trên `/s/[host]/**`, bấm nút `"Gặp nhân viên"` hoặc yêu cầu trong chat (tool `handoff_to_agent`) → xem mã phiếu `#HT-...`, tóm tắt vấn đề, trạng thái ngoài giờ làm việc & thời gian phản hồi dự kiến, đồng thời mở ngay `SiteChatWidget` tại cùng `conversation_id` (`web/src/features/assistant/SiteAssistantWidget.tsx:868`).
  - Nhân viên CSKH: mở `/admin/support` (`web/src/app/(admin)/admin/support/page.tsx`, `web/src/features/admin/AdminSupportTicketsClient.tsx`) → lọc danh sách phiếu hỗ trợ, đọc tóm tắt vấn đề, nhận phiếu (`in_progress`), nhắn tin trực tiếp với khách trong ngăn trò chuyện của phiếu, và đóng phiếu (`resolved`/`closed`).
- BFF + Gateway REST:
  - Người mua: BFF `POST /api/assistant/handoff` (`web/src/app/api/assistant/handoff/route.ts`) → Gateway `POST /api/v1/assistant/handoff` (`services/gateway/internal/router/handlers_assistant.go:167,321`); hoặc kích hoạt qua tool `handoff_to_agent` trong `POST /api/assistant/chat`.
  - Admin/CSKH:
    - `GET /api/admin/support-tickets` → `GET /api/v1/admin/support-tickets` (`router.go:629`, `handlers_assistant.go:860`).
    - `PATCH /api/admin/support-tickets/[id]` → `PATCH /api/v1/admin/support-tickets/{id}` (`router.go:631`, `handlers_assistant.go:906`). (Gateway có thêm `GET /api/v1/admin/support-tickets/{id}` ở `router.go:630`, BFF không tạo route GET riêng).
    - `GET/POST /api/admin/support-tickets/[id]/messages` → Gateway `GET/POST /api/v1/admin/support/tickets/{id}/messages` (`router.go:632-633`).
- RPC:
  - `AssistantService.{Handoff, ListHandoffTickets, GetSupportTicket, UpdateHandoffTicket}` (JWT người dùng cuối / nhân sự có quyền `support_tickets.read/write`, không dùng token service, `pkg/common/auth/auth.go:252,258-259,264`).
  - Trong `Handoff`: gọi Gateway `POST /api/v1/chat/conversations` → `ChatService.CreateOrGetConversation` (JWT người mua, không dùng token service, `auth.go:236`).
  - Trong chat CSKH: `ChatService.{SupportListMessages, SupportSendMessage}` (JWT nhân sự, không dùng token service, `auth.go:249-250`) gọi sang `AssistantService.GetSupportTicket` bằng chính JWT nhân sự (`services/chat/internal/assistantclient/client.go:116`).
- Event NATS:
  - `assistant.handoff.created`, `assistant.handoff.assigned`, `assistant.handoff.closed`: `assistant` phát qua **`outbox_events`** trong cùng transaction (`services/assistant/internal/store/postgres.go:322,345,593-607`, relay tại `services/assistant/internal/events/outbox.go:39,105`) → `notification` tiêu thụ (`services/notification/internal/service/notification.go:1348-1496`).
  - `chat.message_created`: khi CSKH gửi tin nhắn qua `SupportSendMessage` và người mua đang offline, `chat` ghi vào **`outbox_events`** trong cùng transaction `CreateMessage` (`services/chat/internal/service/chat.go:1102-1116`) → `notification` tiêu thụ.
- Test phủ:
  - `tests/e2e/18_assistant_test.go:TestE2E_Assistant_SSERAGToolsHandoffSellerAndGuardrails/HandoffFeedbackAndReviewSummary` (phủ buyer handoff + kiểm tra tin nhắn tóm tắt trong chat).
  - `tests/e2e/01_health_test.go:TestE2E_HealthAndObservability` (chỉ kiểm tra `GET /api/v1/admin/support-tickets` trả 200; chưa có Go e2e cho nhận phiếu, nhắn tin CSKH và đóng phiếu).
  - `tests/e2e-web/06_search_chat_assistant.test.mjs:c) Site host assistant (bach-dang): SSE streaming, review-summary, authenticated handoff, root host 404 & CSRF 403` (chỉ phủ phía người mua; chưa có e2e-web cho quy trình xử lý phiếu trên `/admin/support`).
- Mức hiện thực: Một phần (đủ tạo phiếu có tóm tắt hội thoại, kiểm tra giờ làm việc & báo thời gian phản hồi dự kiến ở `services/assistant/internal/service/handoff.go:581`, hàng đợi `/admin/support`, nhận phiếu, trò chuyện cùng hội thoại, đóng phiếu và thông báo qua outbox; **thiếu** so với Luồng ngoại lệ: cơ chế bắt buộc chuyển người thật đối với vấn đề liên quan tiền hoặc khiếu nại khi chạy LLM thật).
- Nghi lỗi:
  - `services/assistant/internal/service/chat.go:1504-1518` so với `services/assistant/internal/llm/mock.go:129,412-424`: luật bắt buộc gọi `handoff_to_agent` cho các ca tiền/tranh chấp/khiếu nại (`"mat tien"`, `"chuyen nham"`, `"tranh chap"`, `"khieu nai"`) chỉ viết trong `mock.go`, còn `chatSystemPromptStatic` gửi cho LLM thật (Anthropic) và logic server `StreamChat` hoàn toàn không có chỉ dẫn hay kiểm tra ép chuyển tiếp cho nhóm ca này.
  - `services/notification/internal/service/notification.go:1382` tạo link thông báo phiếu mới là `/admin/support?ticket_id=<id>`, nhưng `web/src/app/(admin)/admin/support/page.tsx` và `web/src/features/admin/AdminSupportTicketsClient.tsx` không đọc query `ticket_id` để tự chọn và mở phiếu tương ứng.

---

## UC-AI13 Thu phản hồi và đánh giá chất lượng trợ lý
- Vai trò: Người mua; nhóm phát triển / Admin.
- Các bước trên UI:
  - Người mua: dưới mỗi câu trả lời trong `SiteAssistantWidget` trên `/s/[host]/**`, bấm nút Hữu ích / Không hữu ích (kèm nhận xét tuỳ chọn, `web/src/features/assistant/SiteAssistantWidget.tsx:771-862`).
  - Admin / Nhóm phát triển: xem bảng tỷ lệ hữu ích và chỉ số eval theo phiên bản prompt/model tại `/admin/support` tab `"Chất lượng Trợ lý AI"` (`web/src/features/admin/AdminSupportTicketsClient.tsx:406-411` → `AdminAssistantQualityPanel.tsx`) và Grafana dashboard `deploy/observability/grafana/dashboards/assistant-llm-ops.json`.
  - Nhóm phát triển (CLI/CI): chạy bộ câu hỏi chuẩn `evals/assistant/` (`dataset.json` 100 ca tiếng Việt, `prompt_injection.json` 36 ca, `baseline.json` + `evals/assistant/baseline.go:93` `CompareBaseline` thoát khác 0 nếu chỉ số suy giảm vượt ngưỡng; lịch sử `history.jsonl` đóng gói vào image tại `services/assistant/Dockerfile:23`).
- BFF + Gateway REST:
  - Người mua: BFF `POST /api/assistant/feedback` (`web/src/app/api/assistant/feedback/route.ts`) → Gateway `POST /api/v1/assistant/feedback` (`services/gateway/internal/router/handlers_assistant.go:168,375`).
  - Admin: BFF `GET /api/admin/assistant/quality-stats` (`web/src/app/api/admin/assistant/quality-stats/route.ts`) → Gateway `GET /api/v1/admin/assistant/quality-stats` (`router.go:637`, `handlers_assistant.go:1181`).
- RPC: `AssistantService.SubmitFeedback` (JWT người mua, `pkg/common/auth/auth.go:257`) và `AssistantService.AdminGetQualityStats` (JWT nhân sự có quyền `support_tickets.read`, `auth.go:268`). Cả hai đều không dùng token service.
- Event NATS: Không có.
- Test phủ:
  - `tests/e2e/18_assistant_test.go:TestE2E_Assistant_SSERAGToolsHandoffSellerAndGuardrails/HandoffFeedbackAndReviewSummary` (phủ `POST /api/v1/assistant/feedback`; chưa phủ `GET /api/v1/admin/assistant/quality-stats`).
  - `tests/e2e-web/24_audit14_regressions.test.mjs:AI13: POST /api/assistant/feedback submits real chat message_id/conversation_id (200), validates missing fields (400), rejects anon (401) & root host (404)` (chưa phủ `/api/admin/assistant/quality-stats`).
- Mức hiện thực: Đủ (đủ nút phản hồi người mua, lưu hội thoại + đoạn truy xuất + phản hồi đã ẩn PII qua `store.RedactPII` tại `services/assistant/internal/store/postgres.go:80,138`, bộ eval set tính Recall@K, MRR, Grounded rate, Hallucination rate, so baseline chặn phát hành khi suy giảm, và dashboard theo dõi xu hướng theo phiên bản trên `/admin/support` + Grafana).
- Nghi lỗi:
  - `services/assistant/internal/service/quality_stats.go:37,143` có tính và nạp trường `LatestEvalGroundedRate` (tỷ lệ trả lời có căn cứ — một trong 3 chỉ số bắt buộc của UC-AI13), nhưng `proto/nexusmart/assistant/v1/assistant.proto:301-314` (`QualityStatsBucket`) và `services/assistant/internal/grpcserver/server.go:480-492` không có trường này nên API `/api/v1/admin/assistant/quality-stats` và màn hình `AdminAssistantQualityPanel.tsx` bị thiếu chỉ số "tỷ lệ trả lời có căn cứ" (chỉ xuất qua Prometheus metric `assistant_eval_grounded_rate` ở `quality_stats.go:199`).

---

## UC-AI14 Guardrail và kiểm soát chi phí LLM
- Vai trò: Hệ thống; DevOps.
- Các bước trên UI: không có UI quản trị riêng trong `web/` (DevOps giám sát qua Grafana `deploy/observability/grafana/dashboards/assistant-llm-ops.json` và luật cảnh báo Prometheus `deploy/observability/prometheus/rules/assistant.yml`; trên UI người mua/người bán hiển thị thông báo lịch sự khi bị chặn 429/rate-limit/guardrail).
- BFF + Gateway REST: Áp dụng xuyên suốt toàn bộ route assistant:
  - Rate limit tầng Gateway (`RateLimitByIP`, `RateLimitByUser`, `MaxBodyBytes`) tại `services/gateway/internal/router/handlers_assistant.go:131-134,162-165`.
  - Guardrail, quota token/ngày, ngân sách VND/ngày và khoá lạm dụng tầng `assistant` trên `POST /api/v1/assistant/chat` và toàn bộ endpoint gRPC→REST (`handoff`, `seller/assistant/report`, `describe-product`, `suggest-reply`, `admin/assistant/policies`).
- RPC: Áp dụng trên HTTP SSE `StreamChat` và các RPC `AssistantService.{SellerReport, DescribeProduct, SuggestReply, Handoff, RefreshReviewSummary, AdminUpsertPolicyDoc}` (không có RPC dùng token service).
  - Các lớp kiểm soát: (1) lọc đầu vào 4000 ký tự, nội dung cấm, prompt injection/jailbreak/exfiltration/delimiter spoofing (`services/assistant/internal/guardrail/guardrail.go:16,443,488`); (2) hạn mức token theo người dùng, ngân sách VND theo ngày và khoá tạm 15 phút sau 5 lần lạm dụng bằng Redis Lua (`services/assistant/internal/quota/redis_quota.go:169,217,256,283`); (3) hết ngân sách ngày chuyển chat sang `fallbackLLM` model rẻ hơn tới ngưỡng cứng `DailyCostHardLimitVND` và tắt tạm tính năng phụ `429 BUDGET_EXCEEDED` (`services/assistant/internal/service/assistant.go:336-416`); (4) lọc danh sách tool theo role (`services/assistant/internal/tools/registry.go:144-235`); (5) lọc đầu ra chống lộ secret/system prompt + `VerifyGrounding` (`guardrail.go:627,641`); (6) ghi bảng `assistant_usage_logs` + Prometheus metrics (`assistant_tokens_total`, `assistant_cost_vnd_total`, `assistant_ttft_seconds`, `assistant_guardrail_blocks_total`).
- Event NATS: Không có.
- Test phủ:
  - `tests/e2e/18_assistant_test.go:TestE2E_Assistant_SSERAGToolsHandoffSellerAndGuardrails/PromptInjection_SafelyRefused`, `SellerAssistantRoutesAndRBAC` (indirect prompt injection & RBAC), `OrderLookup_BuyerJWTForwardedAndCrossBuyerIsolated`. (Chưa có Go e2e cho kịch bản cạn ngân sách ngày / chuyển `fallbackLLM` / khoá 5 lần lạm dụng — hiện phủ ở unit test Go `uc_ai14_guardrail_budget_test.go` và bộ `evals/assistant/prompt_injection.json`).
  - `tests/e2e-web/06_search_chat_assistant.test.mjs:c) Site host assistant (bach-dang)...` (CSRF, cô lập host, không rò rỉ token/lỗi nội bộ) và `tests/e2e-web/07_returns_seller_admin.test.mjs:b) Seller real pages...` (RBAC, CSRF).
- Mức hiện thực: Đủ (đủ cả 5 bước Luồng chính, 3 Luồng ngoại lệ và Hậu điều kiện trên dashboard Prometheus/Grafana).
- Nghi lỗi:
  - `services/assistant/internal/grpcserver/server.go:576-577` so với `services/assistant/internal/httpserver/server.go:251-264` và `services/gateway/internal/httpx/response.go:224-225`: khi vượt hạn mức người dùng hoặc bị khoá lạm dụng (`ErrRateLimited`, `ErrBudgetExceeded`, `ErrAbuseLocked`), đường HTTP SSE `/api/v1/assistant/chat` trả đúng HTTP `429` kèm header `Retry-After`, nhưng các đường đi qua gRPC (`SellerReport`, `DescribeProduct`, `SuggestReply`, `Handoff`) đánh rơi `RetryAfterSec` nên Gateway chỉ trả `429 RESOURCE_EXHAUSTED` mà không có thời gian chờ (`Retry-After`) như Luồng ngoại lệ UC-AI14 yêu cầu.

---

## Bảng tóm tắt

| UC | Vai trò | Route UI chính | Service | e2e | e2e-web | Mức hiện thực |
| --- | --- | --- | --- | --- | --- | --- |
| UC-AI01 | Người mua; LLM API | `/s/[host]/**` (`SiteAssistantWidget`) | `gateway`, `assistant`, `search`, `product` | `18_assistant_test.go` | `06_search_chat_assistant.test.mjs`, `24_audit14_regressions.test.mjs` | Đủ |
| UC-AI02 | Người mua; Admin | `/s/[host]/search`, `/admin/settings` | `gateway`, `search`, `product`, `user`, `promotion` | `16_search_test.go`, `47_search_b1_w3b3_test.go` | `06_search_chat_assistant.test.mjs`, `22_search_b1.test.mjs` | Đủ |
| UC-AI03 | Người mua | `/s/[host]/**` (`SiteAssistantWidget`) | `gateway`, `assistant`, `order` | `18_assistant_test.go` | KHÔNG CÓ | Đủ |
| UC-AI04 | Người mua | `/s/[host]/**` (`SiteAssistantWidget`) | `gateway`, `assistant`, `product`, `search`, `cart` | KHÔNG CÓ | KHÔNG CÓ | Đủ |
| UC-AI05 | Người mua; hệ thống; Người bán | `/s/[host]/products/[slug]`, `/seller/engagement` | `gateway`, `assistant`, `product` | `18_assistant_test.go` (chưa phủ đủ ≥10 đánh giá) | `06_search_chat_assistant.test.mjs` | Đủ |
| UC-AI06 | Người bán | `/seller/products/new`, `/seller/products/[id]` | `gateway`, `assistant` | `18_assistant_test.go` | `07_returns_seller_admin.test.mjs` | Đủ |
| UC-AI07 | Người mua | `/s/[host]`, `/s/[host]/products/[slug]` | `search` (`SimilarProducts` chưa nối UI) | KHÔNG CÓ | KHÔNG CÓ | Một phần |
| UC-AI08 | Người mua | `/s/[host]/**` (ô tìm kiếm), `/s/[host]/search` | `gateway`, `assistant`, `search` | `63_image_search_test.go` | `27_image_search.test.mjs` | Đủ (không dùng image embedding) |
| UC-AI09 | Người bán | `/seller/ai-reports` | `gateway`, `assistant`, `order`, `payment` | `18_assistant_test.go` | `07_returns_seller_admin.test.mjs` | Một phần |
| UC-AI10 | Người bán | `/seller/chat`, `/seller/profile` | `gateway`, `assistant`, `product`, `user` | `18_assistant_test.go` | `07_returns_seller_admin.test.mjs` | Đủ |
| UC-AI11 | Người mua; Người bán; Admin | `/s/[host]/**`, `/admin/policies` | `gateway`, `assistant` | KHÔNG CÓ | `06_search_chat_assistant.test.mjs`, `24_audit14_regressions.test.mjs` (chưa phủ admin CRUD) | Một phần |
| UC-AI12 | Người mua; CSKH | `/s/[host]/**`, `/admin/support` | `gateway`, `assistant`, `chat`, `notification` | `18_assistant_test.go`, `01_health_test.go` (chưa phủ luồng CSKH) | `06_search_chat_assistant.test.mjs` (chưa phủ `/admin/support`) | Một phần |
| UC-AI13 | Người mua; Nhóm phát triển/Admin | `/s/[host]/**`, `/admin/support` | `gateway`, `assistant` | `18_assistant_test.go` | `24_audit14_regressions.test.mjs` | Đủ |
| UC-AI14 | Hệ thống; DevOps | không có UI (Grafana/Prometheus) | `gateway`, `assistant` | `18_assistant_test.go` | `06_search_chat_assistant.test.mjs`, `07_returns_seller_admin.test.mjs` | Đủ |
