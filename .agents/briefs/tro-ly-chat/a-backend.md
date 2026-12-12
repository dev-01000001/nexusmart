# Swarm A — Logic Trợ lý AI phía server (`services/assistant`)

Đọc trước: `.agents/briefs/tro-ly-chat/contract.md` (bắt buộc), `AGENTS.md`, skill `add-rpc` không cần (không đổi proto). Chỉ sửa thư mục
được giao ở mục H5 của contract.

## Việc cần làm

1. **Tool `list_vouchers`** đúng H2.
   - Khai trong `AllowedTools` (`internal/tools/registry.go`) cho mọi vai trò người mua; thực thi trong registry, gọi gateway qua
     `HTTPGatewayClient` (`internal/tools/gateway_client.go`, thêm `ListShopVouchers`, `GetCart` theo kiểu các hàm có sẵn: timeout, retry GET,
     circuit breaker). Cập nhật interface `GatewayClient` và các fake trong test.
   - Đưa số tiền của kết quả vào tập số tiền có căn cứ của grounding (`collectRetrievedMetadata` trong `internal/service/chat.go` và
     `VerifyGrounding` ở `internal/guardrail/guardrail.go`). Cách gọn nhất là thêm danh sách số tiền đã biết, không giả làm sản phẩm.
   - Lượt có `list_vouchers` không ghi cache; kết quả có `cart_subtotal_vnd` đánh dấu `Private`.
2. **Ngữ cảnh trang** đúng H1: thêm `Page *PageContext` (`json:"page,omitempty"`) vào `ChatRequest` (`internal/service/chat.go`), kiểm lại
   enum và slug ở service, sinh một câu cố định trong system prompt theo `kind`. Kiểm tra gateway (`services/gateway/internal/router/
   handlers_assistant.go`, reverse proxy) chuyển nguyên body; nếu có chỗ lọc body thì cho `page` đi qua.
3. **System prompt** (`buildChatSystemPrompt`) thêm các luật H4. Mô tả tool `search_policies` bỏ chữ "mã giảm giá" nếu khiến LLM chọn sai
   tool cho câu "có mã nào"; giữ cho câu hỏi quy định chung. Tăng `promptVersion` (đang `"prompt_v1"`).
4. **Cache**: khoá cache chat (`hashCacheKey("chat", …)`) thêm định danh model chính đang dùng và `page.kind` + `product_slug`, để đổi mock ↔
   anthropic hay đổi model không phát lại câu cũ, và câu trả lời ở trang giỏ không dùng cho trang sản phẩm.
5. **Guardrail nhãn in đậm**: `ungrounded product name: Phân loại`, `… Số lượng` vẫn bị chặn khi nhãn in đậm không có dấu `:` ngay sau (ví dụ
   `**Phân loại** 24 màu`, hoặc nhãn trong ô bảng). Sửa gốc: các nhãn trường thông dụng (Phân loại, Số lượng, Giá, Giá bán, Tình trạng, Quy
   cách, Kích thước, Màu sắc, Chất liệu, Mã giảm giá, Điều kiện, Hạn dùng, Tạm tính, Phí vận chuyển, Tổng cộng, Trạng thái, Mã đơn…) không bao
   giờ coi là tên sản phẩm. Giữ nguyên việc chặn tên sản phẩm bịa thật.
6. **Mock LLM** (`internal/llm/mock.go`): câu hỏi danh sách mã ("có mã nào", "mã giảm giá đang có", "voucher", "áp mã", "add mã vào đơn")
   gọi `list_vouchers` và trả danh sách ngắn (mã, mức giảm, điều kiện, câu nhắc bấm "Áp dụng"); câu hỏi quy định chung về mã giảm giá giữ
   `search_policies`. Mock không lộ UUID.
7. **Eval** (`evals/assistant/`): `make eval-assistant` giữ mọi chỉ số đạt như baseline. Ca nào trong `dataset.json` đang kỳ vọng
   `search_policies` cho câu "có mã nào" thì đổi kỳ vọng sang `list_vouchers` có chủ đích, ghi rõ trong báo cáo. Thêm ít nhất 2 ca mới:
   hỏi mã đang có, và "áp mã cho tôi" sau lượt hỏi mã.
8. **Tài liệu**: `docs/contracts.md` mục assistant: trường `page`, tool `list_vouchers` và shape `tool_result.data`.

## Test bắt buộc (phải fail trên code cũ)

- `list_vouchers`: lọc scope/shop/is_active, sắp xếp, cắt 8, tính `cart_subtotal_vnd`, `shortfall_vnd`, `estimated_discount_vnd` (FIXED,
  PERCENT có trần, PERCENT không trần), lỗi giỏ vẫn trả mã, không có shop → lỗi đúng câu, khách chưa đăng nhập không đọc giỏ.
- Grounding: câu "Mã NHACOBE10 giảm 10%, tối đa 40.000₫ cho đơn từ 250.000₫" không bị chặn khi số có trong kết quả tool; số bịa vẫn bị chặn.
- Nhãn in đậm không dấu `:` không bị chặn; tên sản phẩm bịa in đậm vẫn bị chặn.
- `page`: enum lạ → `other`, slug sai mẫu bị bỏ, system prompt chỉ chứa câu cố định (không chứa chuỗi client gửi ngoài slug đã kiểm).
- Cache: cùng câu hỏi khác model hoặc khác `page.kind` → khác khoá; lượt có `list_vouchers` không ghi cache.

## Lệnh phải xanh trước khi báo xong

```bash
cd services/assistant && gofmt -l . && go vet ./... && go test -race ./... && golangci-lint run ./...
cd services/gateway && go test -race ./...   # nếu có sửa gateway
make eval-assistant                           # từ gốc repo, chế độ mock
```

## Báo cáo

Ghi `.agents/briefs/tro-ly-chat/report-a.md`: file đã sửa, test mới (tên), kết quả từng lệnh (dán dòng tổng kết), ca eval đổi kỳ vọng và lý
do, phần chưa làm. Không commit.
