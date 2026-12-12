# Vòng 4 – Swarm A: giá Flash Sale trong search_products + test flaky

Đọc trước: `.agents/briefs/tro-ly-chat/r4-chung.md` (phạm vi, luật).

## A1. Giá Flash Sale
Hiện trạng: khi một SKU đang trong Flash Sale đã duyệt (prod có "Flash Sale 12.12", 28 item), website cửa hàng hiển thị giá Flash Sale kèm giá gốc gạch ngang, còn công cụ `search_products` của trợ lý chỉ trả giá thường. Trợ lý báo sai giá cho khách.

Việc:
1. Truy xem website lấy giá Flash Sale từ đâu: search hit có `original_price_vnd` (proto search v1 field 25)? BFF ghép `GET /api/v1/flash-sales`? Hay product API? Ghi kết luận kèm `file:dòng` vào báo cáo.
2. Lấy giá đó cho `search_products` bằng client mà assistant đã có (retriever/gateway client hiện tại), không thêm proto hay endpoint mới. Nếu không lấy được bằng đường sẵn có thì dừng, không tự chế; báo đề xuất cụ thể.
3. Nếu lấy được:
   - Dữ liệu gửi model (`tool_compact.go`): mỗi SKU đang sale có `flash_price_vnd` và `original_price_vnd`; sản phẩm có `flash_sale_ends_at` (RFC3339).
   - Dữ liệu SSE `tool_result` gửi xuống widget: chỉ thêm trường tuỳ chọn cùng tên, không đổi nghĩa trường cũ.
   - Guardrail grounding nhận giá Flash Sale là giá có căn cứ.
   - Prompt tĩnh: thêm một mệnh đề ngắn vào quy tắc 4: có `flash_price_vnd` thì báo giá Flash Sale trước và giá gốc sau. Không thêm quy tắc rời. Nâng `promptVersion` lên `prompt_v5` (cả `chat.go`, `config.go` và dòng `ASSISTANT_PROMPT_VERSION` trong `docker-compose.yml`, dòng này được phép sửa).
   - Mock provider (`internal/llm/mock.go`): hiển thị giá Flash Sale khi có.
   - Test: một SKU đang sale và một SKU không sale. Kiểm compact JSON, SSE và grounding.

## A2. Test flaky `TestUCAI11_OpenAIEmbedder_Timeout` (`internal/policy/uc_ai11_embedder_test.go:273`)
Khi chạy `make test` trên máy đang tải nặng, test này fail với `expected 2 timeout attempts, got 1`. Log ngay cạnh có dòng `upstream circuit breaker is open`. Chạy riêng thì qua.

Việc:
- Tìm nguyên nhân thật. Có thể là timeout 40 ms bắn trước khi request tới handler, hoặc circuit breaker dùng chung giữa các test `t.Parallel()`.
- Sửa để test ổn định mà vẫn kiểm đúng hai điều: đủ 2 lần thử, và lỗi là deadline/timeout.
- Nếu breaker là state toàn cục làm lẫn giữa các test thì sửa cho cô lập.
- Chứng minh bằng: `go test -race -count=20 -run TestUCAI11 ./internal/policy/` trong lúc chạy song song `go test -race -count=3 ./...` ở thư mục khác để tạo tải.

## Lệnh phải xanh
Lệnh Go ở `r4-chung.md`, cộng thêm `cd evals/assistant && go run ./cmd/evalrunner --mode=mock --history=` (102/102, 36/36). Lệnh eval chỉ chạy, không sửa `evals/`.
