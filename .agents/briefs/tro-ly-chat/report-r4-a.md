# Báo cáo Vòng 4 – Swarm A (Flash Sale trong `search_products` + Test flaky A2)

## 1. Kết luận truy nguồn giá Flash Sale (A1.1)

Website cửa hàng **không** lấy giá Flash Sale từ `SearchProductHit` hay Product API; BFF gọi endpoint công khai **`GET /api/v1/flash-sales?include_upcoming=false`** của Gateway và ghép vào SKU của cửa hàng:

- **Search hit (`proto/nexusmart/search/v1/search.proto:49-52`)**: `effective_price_vnd` (field 24) và `original_price_vnd` (field 25) chỉ lưu giá **chương trình giảm giá cửa hàng** (`UC-S18`), cập nhật từ event `promotion.shop_discount_changed` tại `services/search/internal/indexer/shop_discounts.go:37-40` và `services/search/migrations/000007_shop_discount_prices.sql:2-9`. Search không lập chỉ mục Flash Sale.
- **Product API (`proto/nexusmart/product/v1/product.proto:69`)**: chỉ có `price_vnd` thường và `flash_sale_reserved_stock`, không có giá Flash Sale hay thời điểm kết thúc.
- **Web BFF ghép `GET /api/v1/flash-sales?include_upcoming=false`** (public, `auth: "none"`):
  - `web/src/lib/server/sites.ts:280-316`: `loadShopLiveFlashSales` gọi `GET /api/v1/flash-sales?include_upcoming=false`, sau đó `filterShopLiveFlashSales` lọc chặt `status != "ENDED"`, `item.shop_id === shopId`, `item.status == "APPROVED"` (hoặc rỗng).
  - `web/src/lib/server/sites.ts:408-412, 460-470, 646, 663-669, 899` và `web/src/app/(site)/s/[host]/products/[slug]/page.tsx:131-141`: nạp song song flash sales cùng sản phẩm, dựng slot qua `buildFlashSlots` (`web/src/lib/catalog-map.ts:973-1055`), đánh dấu qua `markFlashProducts` (`web/src/lib/catalog-map.ts:1128-1133`) và phủ giá Flash Sale qua `enrichProductsWithLiveFlashSale` / `isValidLiveFlashSkuOffer` (`web/src/features/site/homeDiscovery.ts:170-178, 216-360, 448-480, 638-665`: kiểm `stock > 0`, `remainingQuota > 0`, `flashPrice > 0`, `flashPrice < regularPrice`, khung giờ đang diễn ra).
  - **Gateway + Promotion**: `services/gateway/internal/router/router.go:290-295` → `services/gateway/internal/router/handlers_promotion.go:47-72, 194-237, 902-918` (`handleListFlashSales`) → `services/promotion/internal/service/promotion.go:1204-1229, 2769-2819` (`ListActiveFlashSales`).

---

## 2. Đã làm (file:dòng)

### A1. Giá Flash Sale trong `search_products`

- `services/assistant/internal/retriever/types.go:18-67`: thêm trường tùy chọn `FlashPriceVND` (`flash_price_vnd,omitempty`), `OriginalPriceVND` (`original_price_vnd,omitempty`) trên `SKUHit`, và `FlashSaleEndsAt` (`flash_sale_ends_at,omitempty`) trên `ProductHit`. Không đổi nghĩa `price_vnd`, `min_price_vnd`, `max_price_vnd`.
- `services/assistant/internal/retriever/flash_sale.go:1-271` (mới) và `services/assistant/internal/retriever/retriever.go:29-65, 92-120, 186, 203, 219`:
  - Dùng lại HTTP client + `gatewayURL` sẵn có trong `ChainedRetriever` để gọi `GET {gatewayURL}/api/v1/flash-sales?include_upcoming=false` (không gửi `Authorization`, có circuit breaker riêng `flashSaleCB`, timeout tối đa 2s, best-effort không làm lỗi `Search` khi gateway lỗi, cache bộ nhớ 15s để tránh chạm `RATE_LIMIT_FLASH_SALE_PER_MIN=60` và luôn đối chiếu `starts_at <= now < ends_at` tại thời điểm tra cứu).
  - Chỉ áp dụng cho SKU còn hàng (`!Inactive && AvailableStock > 0`), item `APPROVED`, `remaining_slots > 0`, đúng `shop_id` (fail-closed), và `0 < flash_price_vnd < original_price`; gán `flash_sale_ends_at` (RFC3339 UTC) lên sản phẩm. Chạy trên cả 3 tier của `ChainedRetriever.Search`.
- `services/assistant/internal/service/tool_compact.go:20-41, 150-195`: thêm `flash_price_vnd` + `original_price_vnd` cho mỗi SKU đang sale và `flash_sale_ends_at` cho sản phẩm trong payload rút gọn gửi model (`llmCompactSKU`, `llmCompactProduct`); lược bỏ hoàn toàn khi SKU không sale.
- `services/assistant/internal/service/chat.go`:
  - `:23`: nâng `promptVersion` lên `"prompt_v5"`.
  - `:672`: bỏ qua single-turn chat cache (`skipCache = true`) khi kết quả `search_products` có sản phẩm đang Flash Sale (`searchResultHasActiveFlashSale`, `:1808-1852`).
  - `:1437-1470` và `:1610-1658`: cập nhật `loadConversationGrounding` và `collectRetrievedMetadata` nạp cả `flash_price_vnd` và `original_price_vnd` (lọc trùng qua `dedupePositiveInt64`, `:1789-1806`) vào `GroundedProduct.PricesVND` để guardrail grounding (kể cả multi-turn) chấp nhận giá Flash Sale là có căn cứ.
  - `:1510`: thêm một mệnh đề ngắn vào Quy tắc 4 của `chatSystemPromptStatic` (*"Khi sản phẩm hoặc phiên bản có flash_price_vnd, báo giá Flash Sale trước và giá gốc sau."*), không thêm quy tắc rời.
- `services/assistant/internal/guardrail/guardrail.go:149-151`: bổ sung `"gia flash sale"`, `"gia goc"`, `"flash sale"` vào `genericBoldLabels` tránh false positive khi model in đậm nhãn giá Flash Sale.
- `services/assistant/internal/config/config.go:143` và `docker-compose.yml:683`: nâng mặc định `ASSISTANT_PROMPT_VERSION` lên `prompt_v5`.
- `services/assistant/internal/llm/mock.go:1280-1384`: cập nhật `renderSearchProducts` hiển thị giá Flash Sale trước và giá gốc sau khi có `flash_price_vnd`, giữ nguyên định dạng cũ cho sản phẩm không sale và giữ nguyên cú pháp `[sku, tồn: N]` cho `assistantBracketSKURe`.
- `docs/contracts.md:548`: bổ sung mô tả trường tùy chọn Flash Sale của `search_products` trong mục `4.8c AI Assistant`.
- Test mới và cập nhật:
  - `services/assistant/internal/retriever/flash_sale_test.go:1-271`: kiểm 1 SKU đang sale + 1 SKU thường + SKU hết hàng + item `PENDING` + shop khác + khung giờ sắp diễn ra/đã kết thúc + cache TTL + hết hạn theo đồng hồ + best-effort khi gateway 503.
  - `services/assistant/internal/service/flash_sale_test.go:1-378`: kiểm compact JSON, SSE `tool_result`, guardrail grounding (chấp nhận giá Flash Sale + giá gốc + giá SKU thường, chặn giá bịa `88.000₫`), multi-turn grounding, bỏ cache khi đang sale, và luồng end-to-end với `MockProvider`.
  - `services/assistant/internal/llm/mock_flash_sale_test.go:1-58`: kiểm hiển thị giá Flash Sale trước giá gốc và giữ nguyên định dạng sản phẩm thường.
  - `services/assistant/internal/service/r3b_agent_opt_test.go:976-1017`: cập nhật kiểm tra `prompt_v5` và mệnh đề Flash Sale trong Quy tắc 4 (vẫn kiểm không có quy tắc 13).

### A2. Sửa test flaky `TestUCAI11_OpenAIEmbedder_Timeout`

- **Nguyên nhân thật**:
  1. Không có circuit breaker toàn cục dùng chung: `NewOpenAIEmbedder` (`services/assistant/internal/policy/embedder.go:175-178`) tạo riêng `resilience.NewCircuitBreaker(5, 15s)` cho từng instance. Dòng log `upstream circuit breaker is open` nằm cạnh là log `slog.Default()` bị in xen từ test chạy song song `TestUCAI11_RAGDegradesToBM25WhenEmbedderFailsAndRecoversOnReload` (`services/assistant/internal/policy/uc_ai11_embedder_resilience_test.go:185-208`, subtest 2 cố tình mở breaker có ngưỡng 2 và chưa gọi `rag.SetLogger`).
  2. Lỗi `expected 2 timeout attempts, got 1` xảy ra do `TestUCAI11_OpenAIEmbedder_Timeout` dùng `httptest.NewServer` thật qua TCP loopback với `Timeout: 40ms`. Dưới tải nặng + `-race`, độ trễ dial/accept TCP hoặc lập lịch goroutine handler có thể vượt quá 40 ms làm `attemptCtx` hết hạn trước khi handler kịp chạy `calls.Add(1)` (đặc biệt ở lần thử thứ 2 phải mở kết nối TCP mới sau khi kết nối cũ bị hủy).
- **Cách sửa**:
  - `services/assistant/internal/policy/uc_ai11_embedder_test.go:273-321`: thay `httptest.NewServer` bằng `http.Client` với `roundTripFunc` đồng bộ chạy ngay trên goroutine gọi: mỗi lần thử tăng `calls.Add(1)`, kiểm tra `r.Context().Deadline()` bắt buộc có mặt, rồi chờ `<-r.Context().Done()` và trả `r.Context().Err()`. Vẫn kiểm chặt đủ 2 lần thử và lỗi là deadline/timeout, không còn phụ thuộc TCP/scheduler jitter.
  - `services/assistant/internal/policy/uc_ai11_embedder_resilience_test.go:7, 198`: gắn `slog.NewTextHandler(io.Discard, nil)` cho `rag` ở subtest 2 để log mở breaker dự kiến không trộn lẫn vào stderr của test song song.

---

## 3. Chưa xong gì

- Không còn hạng mục nào chưa xong trong phạm vi Swarm A. Không commit/push, không đụng container, không sửa file ngoài phạm vi cho phép.

---

## 4. Kết quả từng lệnh kiểm tra

| Lệnh | Kết quả |
| --- | --- |
| `cd services/assistant && gofmt -l .` | PASS (rỗng) |
| `cd services/assistant && go vet ./...` | PASS (0 lỗi) |
| `cd services/assistant && go test -race -count=1 ./...` | PASS (15/15 package có test đều xanh, gồm cả `internal/retriever`, `internal/service`, `internal/llm`, `internal/policy`, `pkg/evalharness`) |
| `cd services/assistant && golangci-lint run -c ../../.golangci.yml ./...` | PASS (0 cảnh báo/lỗi) |
| `cd services/assistant && go test -race -count=20 -run TestUCAI11 ./internal/policy/` (chạy song song với `cd services/gateway && go test -race -count=3 ./...`) | PASS (`ok ... 7.224s`, 20/20 xanh) |
| `cd services/assistant && go test -v -race -count=20 -run TestUCAI11_OpenAIEmbedder_Timeout ./internal/policy/` (chạy song song tại tải đỉnh `services/gateway`) | PASS (`ok ... 3.026s`, 20/20 xanh, ~0.09s/lần) |
| `cd evals/assistant && go run ./cmd/evalrunner --mode=mock --history=` | PASS (`prompt_v5`: Dataset **102/102 (100.0%)**, Prompt Injection Defense **36/36 (100.0%)**, `ALL QUALITY GATES PASSED`) |
