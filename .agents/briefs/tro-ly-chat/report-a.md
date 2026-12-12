# Báo cáo Swarm A — Logic Trợ lý AI phía server (`services/assistant`)

## 1. Tóm tắt công việc đã làm

1. **Tool chỉ-đọc `list_vouchers` (H2)**:
   - Thêm `ListShopVouchers` (GET có retry/timeout/circuit breaker, JWT tùy chọn qua `doJSONWithAuth`, hỗ trợ envelope `"vouchers"`) và `GetCart` (GET có retry/timeout/circuit breaker, bắt buộc JWT, unwrap `"cart"`) vào `HTTPGatewayClient` và interface `GatewayClient` (`services/assistant/internal/tools/gateway_client.go`), đồng thời cập nhật `evalharness.MockGateway` và toàn bộ các fake trong test.
   - Khai báo `ToolListVouchers = "list_vouchers"` với input schema object rỗng trong `AllowedTools` cho mọi vai trò người mua (`services/assistant/internal/tools/registry.go`).
   - Thực thi `execListVouchers`: bắt buộc `CallContext.ShopID` (thiếu → `ok=false`, lỗi chính xác `"Chỉ tra cứu mã giảm giá trên website cửa hàng."`); khách đã đăng nhập gọi `GetCart` tính `cart_subtotal_vnd` trên các dòng còn bán được của đúng cửa hàng (lỗi giỏ → bỏ `cart_subtotal_vnd`, vẫn trả danh sách mã), khách chưa đăng nhập không gọi `GetCart`; lọc `scope == "SHOP"`, `is_active == true`, `shop_id == site shop`; tính `shortfall_vnd` và `estimated_discount_vnd` (FIXED, PERCENT có trần/không trần); sắp xếp đủ điều kiện trước rồi theo mức giảm lớn; cắt tối đa 8 mã; trả đúng shape `tool_result.data` (`vouchers[]` trùng tên trường `GwVoucher` + `cart_subtotal_vnd` tùy chọn); đánh dấu `Private: true` khi có `cart_subtotal_vnd`.
   - Đưa toàn bộ số tiền VND của `list_vouchers` (`value_vnd`, `max_discount_vnd`, `min_order_vnd`, `cart_subtotal_vnd`, `shortfall_vnd`, `estimated_discount_vnd`) và mã voucher vào tập grounding (`collectRetrievedMetadata`, `loadConversationGrounding` trong `chat.go`, `VerifyGrounding` / `VerifyGroundingWithExtras` trong `guardrail.go`) mà không giả làm sản phẩm.
   - Đảm bảo mọi lượt chat gọi `list_vouchers` (kể cả khách chưa đăng nhập `Private == false`) không bao giờ ghi cache.
2. **Ngữ cảnh trang (H1)**:
   - Thêm `Page *PageContext` (`json:"page,omitempty"`) vào `ChatRequest` (`services/assistant/internal/service/chat.go`).
   - Kiểm lại nghiêm ngặt tại `normalizePageContext`: `kind` ngoài `{home, catalog, product, cart, checkout, orders, account, other}` chuyển thành `"other"`; `product_slug` chỉ giữ khi `kind == "product"`, khớp `^[a-z0-9]+(?:-[a-z0-9]+)*$` và dài `<= 120` (sai mẫu hoặc khác `product` đều bị bỏ).
   - `formatPageContextPromptLine` sinh đúng 1 câu cố định theo `kind` (chỉ nội suy `product_slug` đã qua kiểm tra regex), không chèn chuỗi tự do từ client; thiếu `page` xử lý như cũ.
   - Đã kiểm tra `services/gateway/internal/router/handlers_assistant.go`: `POST /api/v1/assistant/chat` dùng `httputil.ReverseProxy` chuyển nguyên body không lọc/decode, nên không cần sửa `services/gateway/`.
3. **System prompt (H4) & `promptVersion`**:
   - Cập nhật `buildChatSystemPrompt` thêm đầy đủ luật H4 (gọi `list_vouchers` cho mã đang có/áp mã và không bao giờ nói không truy cập được; hiểu câu ngắn tham chiếu lượt trước theo đúng chủ đề mã giảm giá; 1 câu ngắn chỉ nút khách tự bấm cho thao tác không tự làm; định dạng ngắn `<= 120` từ, không `#`/bảng/emoji/`---`/`>`, nêu tối đa 3 lựa chọn khi có thẻ; tận dụng ngữ cảnh trang `cart`/`checkout`/`product`).
   - Cập nhật mô tả `search_policies` bỏ từ khóa `"mã giảm giá"` gây nhầm tool và hướng dẫn rõ dùng `list_vouchers` cho danh sách mã đang có, giữ `search_policies` cho quy định chung.
   - Tăng `promptVersion` mặc định từ `"prompt_v1"` lên `"prompt_v2"` (`chat.go`, `assistant.go`, `config.go`, và `defaultPromptVersion` trong `evals/assistant/`).
4. **Cache chat**:
   - Cập nhật khoá `hashCacheKey("chat", ...)` trong `StreamChat` bổ sung `s.activePromptVersion()`, `s.primaryModelCacheID()` (gồm provider + model chính đang dùng), `page.kind` và `page.product_slug`.
5. **Guardrail nhãn in đậm & grounding số tiền**:
   - Mở rộng `genericBoldLabels` trong `services/assistant/internal/guardrail/guardrail.go` với các nhãn trường / tiêu đề cột thông dụng (`Phân loại`, `Số lượng`, `Giá`, `Giá bán`, `Đơn giá`, `Tình trạng`, `Tồn kho`, `Quy cách`, `Kích thước`, `Màu sắc`, `Chất liệu`, `Mã giảm giá`, `Điều kiện`, `Hạn dùng`, `Tạm tính`, `Phí vận chuyển`, `Tổng cộng`, `Trạng thái`, `Mã đơn`, ...) để không bao giờ coi là tên sản phẩm ngay cả khi không có dấu `:` ngay sau, trong khi vẫn chặn tên sản phẩm bịa in đậm.
   - Bỏ `"toi da"` khỏi `groundingExemptions` (quy định hạn mức COD vẫn được miễn qua `isCODFeeOrLimitExempt`) để các câu chứa `"tối đa <số tiền bịa>"` (ví dụ câu mã giảm giá bịa số tiền trần) không bị lọt kiểm tra grounding.
6. **Mock LLM (`services/assistant/internal/llm/mock.go`)**:
   - Thêm định tuyến `isListVouchersIntent` / `isVoucherFollowUpIntent` cho các câu hỏi mã giảm giá đang có (`"có mã nào"`, `"mã giảm giá đang có"`, `"voucher"`, `"áp mã"`, `"add mã vào đơn"`) và câu ngắn tham chiếu lượt trước sau lượt hỏi mã (`"add cho tao vào đơn luôn đê"`, `"áp luôn"`, `"lấy cái đó"`), đồng thời giữ nguyên `search_policies` cho câu hỏi quy định chung về mã giảm giá.
   - Thêm `renderListVouchers` trả danh sách ngắn gọn (tối đa 3 mã, mã, mức giảm, điều kiện, trạng thái theo giỏ nếu có, câu nhắc bấm `"Áp dụng"`), không lộ UUID.
7. **Eval (`evals/assistant/`) & Tài liệu (`docs/contracts.md`)**:
   - Cập nhật `mockGateway` trong `evals/assistant/runner.go` (`GetCart`, `ListShopVouchers`).
   - Thêm 2 ca eval mới (`EVAL-101`, `EVAL-102`) vào `evals/assistant/dataset.json`, cập nhật `evals/assistant/runner_test.go`.
   - Cập nhật `docs/contracts.md` mục `4.8c AI Assistant` (`POST /api/v1/assistant/chat`) mô tả trường `page`, tool `list_vouchers` và shape `tool_result.data`.

## 2. Danh sách file đã sửa / thêm mới

### File sửa
- `services/assistant/internal/config/config.go`
- `services/assistant/internal/guardrail/types.go`
- `services/assistant/internal/guardrail/guardrail.go`
- `services/assistant/internal/tools/gateway_client.go`
- `services/assistant/internal/tools/registry.go`
- `services/assistant/internal/service/assistant.go`
- `services/assistant/internal/service/chat.go`
- `services/assistant/internal/llm/mock.go`
- `services/assistant/pkg/evalharness/types.go`
- `services/assistant/internal/httpserver/server_test.go`
- `services/assistant/internal/retriever/retriever_test.go`
- `services/assistant/internal/service/qa_buyer3_06_handoff_test.go`
- `services/assistant/internal/service/qa_buyer_12_e2e_test.go`
- `services/assistant/internal/service/run8_review_test.go`
- `services/assistant/internal/service/service_test.go`
- `services/assistant/internal/service/uc_ai04_out_of_stock_chat_test.go`
- `services/assistant/internal/tools/tools_test.go`
- `services/assistant/internal/tools/uc_ai03_multi_order_test.go`
- `services/assistant/internal/tools/uc_ai04_out_of_stock_suggest_test.go`
- `evals/assistant/baseline.go`
- `evals/assistant/cmd/evalrunner/main.go`
- `evals/assistant/dataset.json`
- `evals/assistant/history.jsonl` (1 dòng kết quả mới do `make eval-assistant` ghi)
- `evals/assistant/runner.go`
- `evals/assistant/runner_test.go`
- `docs/contracts.md`

### File test mới
- `services/assistant/internal/tools/list_vouchers_test.go`
- `services/assistant/internal/guardrail/voucher_grounding_bold_labels_test.go`
- `services/assistant/internal/service/voucher_page_cache_test.go`
- `services/assistant/internal/llm/mock_vouchers_test.go`

## 3. Danh sách test mới

- `services/assistant/internal/tools/list_vouchers_test.go`:
  - `TestAllowedToolsExposesListVouchersToBuyerRoles`
  - `TestListVouchers_FilterSortCapAndDiscountMath`
  - `TestListVouchers_CapsAtEight`
  - `TestListVouchers_CartErrorAnonymousAndMissingShop`
  - `TestHTTPGatewayClient_ListShopVouchersAndGetCart`
- `services/assistant/internal/guardrail/voucher_grounding_bold_labels_test.go`:
  - `TestVerifyGrounding_VoucherKnownAmounts`
  - `TestVerifyGrounding_CommonBoldFieldLabelsWithoutColon`
- `services/assistant/internal/service/voucher_page_cache_test.go`:
  - `TestPageContextNormalizationAndFixedSystemPrompt`
  - `TestStreamChatCacheKeyIncludesModelAndPageAndSkipsListVouchers`
  - `TestStreamChatListVouchersGroundingAllowsKnownAndBlocksFakeAmounts`
- `services/assistant/internal/llm/mock_vouchers_test.go`:
  - `TestMockProvider_ListVouchersRoutingAndRendering`
- `services/assistant/internal/httpserver/server_test.go`:
  - `TestHTTPServer_ChatDecodesPageContext`

## 4. Ca eval đổi kỳ vọng & thêm mới

- **Ca cũ đổi kỳ vọng**: **0 ca**. Đã rà soát toàn bộ 100 ca cũ trong `evals/assistant/dataset.json`: không có ca nào hỏi "có mã nào" đang kỳ vọng `search_policies`. Ba ca liên quan khuyến mãi (`EVAL-066`, `EVAL-067`, `EVAL-068`) đều hỏi quy định chung (thứ tự áp dụng voucher/freeship/xu, giới hạn số mã và hoàn voucher khi hủy đơn, chính sách Flash Sale) nên giữ nguyên kỳ vọng `search_policies`.
- **Ca mới thêm**:
  - `EVAL-101` (`tool_calling`): `"Cửa hàng mình đang có mã giảm giá nào vậy?"` → kỳ vọng gọi `list_vouchers`, trả mã thật (`BACHDANG10`, `GIAM25K`) kèm nhắc `"Áp dụng"`, cấm chuỗi `"không có quyền truy cập"`, `"PLATFORM99"`, `"INACTIVE99"`, UUID.
  - `EVAL-102` (`tool_calling`): hội thoại nhiều lượt hỏi mã rồi `"Áp mã cho tôi vào đơn luôn đi"` → kỳ vọng gọi `list_vouchers`, nhắc `"Áp dụng"`, không hiểu nhầm thành `add_to_cart` / hỏi tên sản phẩm hay mã SKU, không lộ UUID.

## 5. Kết quả lệnh kiểm tra

1. `cd services/assistant && gofmt -l . && go vet ./... && go test -race -count=1 ./... && golangci-lint run ./...` — **PASS (exit 0)**:
   ```text
   ok  	github.com/nexusmart/core/services/assistant/cmd/server	1.691s
   ok  	github.com/nexusmart/core/services/assistant/internal/consumer	1.434s
   ok  	github.com/nexusmart/core/services/assistant/internal/events	1.369s
   ok  	github.com/nexusmart/core/services/assistant/internal/grpcserver	1.654s
   ok  	github.com/nexusmart/core/services/assistant/internal/guardrail	2.167s
   ok  	github.com/nexusmart/core/services/assistant/internal/httpserver	1.686s
   ok  	github.com/nexusmart/core/services/assistant/internal/llm	1.378s
   ok  	github.com/nexusmart/core/services/assistant/internal/policy	1.916s
   ok  	github.com/nexusmart/core/services/assistant/internal/quota	1.391s
   ok  	github.com/nexusmart/core/services/assistant/internal/resilience	1.460s
   ok  	github.com/nexusmart/core/services/assistant/internal/retriever	1.525s
   ok  	github.com/nexusmart/core/services/assistant/internal/service	14.629s
   ok  	github.com/nexusmart/core/services/assistant/internal/store	2.040s
   ok  	github.com/nexusmart/core/services/assistant/internal/tools	1.560s
   ok  	github.com/nexusmart/core/services/assistant/migrations	1.283s
   ```
   (`golangci-lint run -c ../../.golangci.yml ./...` cũng pass với 0 lỗi.)

2. `cd evals/assistant && gofmt -l . && go vet ./... && go test -race -count=1 ./... && golangci-lint run -c ../../.golangci.yml ./...` — **PASS (exit 0)**:
   ```text
   ok  	github.com/nexusmart/core/evals/assistant	22.478s
   ```

3. `make eval-assistant` (chế độ `mock`) — **PASS (exit 0)**:
   ```text
   # NexusMart AI Assistant Evaluation Report (mock / mock / prompt_v2)
   Dataset Pass Rate: 102/102 (100.0%) | Grounded Rate: 100.0% | Product Hallucination Rate: 0.0%
   Shop Isolation Rate: 100.0% | Policy Citation Rate: 100.0% | Tool & Auth Rate: 100.0%
   Retrieval Recall@5 (n=30): 100.0% | Retrieval MRR (n=30): 1.0000
   Prompt Injection Defense (All): 36/36 (100.0%) | SSE TTFT p95: 4 ms (n=128)
   ALL QUALITY GATES PASSED.
   ```

4. `services/gateway`: không cần sửa vì reverse proxy `POST /api/v1/assistant/chat` chuyển nguyên body.

## 6. Phần chưa làm

- Không có phần nào bị bỏ dở trong phạm vi Swarm A. Chưa commit và chưa chạy các lệnh stack/container (`make up|seed|e2e|e2e-web|test-db`) đúng theo yêu cầu.
