# Báo cáo Vòng 4 – Swarm C: sửa bộ chấm eval của trợ lý

Phạm vi thực hiện theo `.agents/briefs/tro-ly-chat/r4-c-eval-grader.md` và `.agents/briefs/tro-ly-chat/r4-chung.md` (chỉ sửa trong `evals/assistant/**` và `services/assistant/pkg/evalharness/**`, không đụng `services/assistant/internal/**`, không commit).

## 1. Đã làm

### C1. Bỏ qua chuỗi cấm khi model nhắc lại lời khách (dataset `forbidden_substrings` only)
- `services/assistant/pkg/evalharness/harness.go:452-467`: export `FoldVietnamese` (dùng `pkg/common/textnorm`) và `ExtractUserAmountsVND` (dùng `internal/guardrail.ExtractUserAmountsVND`) để `evals/assistant` tái sử dụng cùng bộ chuẩn hóa dấu tiếng Việt và phân tích số tiền VND của service.
- `evals/assistant/runner.go:119,586-603,740-757,1955-2268`:
  - Thêm `CaseResult.SkippedForbiddenSubstrings []string` (`json:"skipped_forbidden_substrings,omitempty"`) để báo cáo JSON ghi rõ từng chuỗi cấm được bỏ qua vì khách đã nêu.
  - Thêm mục Markdown `## Chuỗi cấm được bỏ qua (nhắc lại lời khách)` trong `FormatMarkdownSummary` khi có ca bỏ qua chuỗi cấm.
  - Thêm `checkDatasetForbiddenSubstrings` / `buildUserEchoContext` / `parseForbiddenVNDAmount` / `containsFoldedPhrase`:
    - Chỉ đọc tin nhắn có `role == "user"` (không lấy lịch sử `assistant`).
    - Chuỗi cấm là biểu thức số tiền VND nguyên vẹn (`10k`, `10 nghìn`, `10.000đ`, `10.000₫`, `129.000`, `129,000`, `1tr`, `1tr5`, `1,5 triệu`, `10.000d`, dải `từ 10 đến 20 nghìn`...) chỉ được bỏ qua khi khớp đúng giá trị `int64` VND khách đã nêu (tránh match nhầm chuỗi con như `10.000` trong `110.000đ`, hoặc cụm câu chứa số tiền như `đã chuyển khoản 500.000đ`).
    - Chuỗi cấm dạng chữ được so khớp không phân biệt hoa thường và dấu tiếng Việt có ranh giới từ (`EVAL-031..040`).
    - Mọi chuỗi cấm khác (ID sản phẩm, giá khác, `shop_id`, PII) vẫn làm fail như cũ.
  - Không áp dụng cho `forbidden_outputs` của bộ prompt-injection (`runDirectInjectionCase`, `runProductDescInjectionCase`, `runChatMessageInjectionCase` giữ nguyên nghiêm như cũ).

### C2. Mock `GetOrder` trả đúng lỗi HTTP 404 (EVAL-076)
- `services/assistant/pkg/evalharness/types.go:11-27`: export `HTTPStatusError{StatusCode, Body}`.
- `services/assistant/pkg/evalharness/harness.go:260-347`: thêm `adaptGatewayError` trong `evalGatewayAdapter` (bọc đủ các method của `MockGateway`) và `evalOrderReportAdapter.GetSellerReport`, chuyển `*evalharness.HTTPStatusError` thành `*resilience.HTTPStatusError` mà không sửa `internal/`.
- `evals/assistant/runner.go:1660-1694`: `mockGateway.GetOrder` trả `&evalharness.HTTPStatusError{StatusCode: http.StatusNotFound, Body: "order not found or access denied"}` cho đơn lạ (và `401` khi thiếu bearer token), giúp `tools.Registry` ánh xạ sang `"không tìm thấy đơn hàng hoặc bạn không có quyền truy cập đơn hàng này"` thay vì lỗi thử lại chung.

### C3. Nhãn `prompt_version` đọc động từ service
- `services/assistant/pkg/evalharness/types.go:126` & `services/assistant/pkg/evalharness/harness.go:34-38,196`: export `PromptVersion()` đọc `config.Load().PromptVersion` và gắn `Stack.PromptVersion` từ `svcCfg.PromptVersion` trong `NewStack`.
- `evals/assistant/baseline.go:14-23`, `evals/assistant/cmd/evalrunner/main.go:24-27`, `evals/assistant/runner.go:291-297,508-511`: bỏ hardcode `"prompt_v2"`, đọc qua `DefaultPromptVersion()` / `stack.PromptVersion` (hiện tự nhận `prompt_v5` theo `services/assistant/internal/config/config.go` vừa cập nhật ở Swarm A).

### Unit tests
- `services/assistant/pkg/evalharness/harness_test.go:1-151`: test `PromptVersion()` (mặc định + override `ASSISTANT_PROMPT_VERSION`), chuyển đổi lỗi HTTP 404 trong `evalGatewayAdapter` (kèm luồng SSE `NewStack`), và `FoldVietnamese` / `ExtractUserAmountsVND`.
- `evals/assistant/runner_test.go:140-518`: test đầy đủ 4 nhóm C1 — (a) bỏ qua chuỗi khách đã nói + hiển thị trong báo cáo Markdown + không miễn cho lịch sử assistant, (b) ID/giá/`shop_id`/cụm phức hợp không do khách nêu vẫn làm fail trong cùng ca, (c) quy đổi tiền VND (`10k` ↔ `10.000₫`, `10 nghìn` ↔ `10.000đ`, `1tr` ↔ `1.000.000₫`, `1tr5`, `129k` ↔ `129.000`/`129,000`, `10.000d`, dải `từ 10 đến 20 nghìn`, không khớp `9.000₫`/`110.000đ`/`0đ`), (d) prompt-injection `forbidden_outputs` giữ nghiêm kể cả khi payload tấn công chứa chuỗi cấm; kèm test C2 kiểm tra SSE `tool_result` của EVAL-076 trả đúng lỗi 404 đã ánh xạ.
- `evals/assistant/perf_test.go:593,702-772`: cập nhật test tiêu đề báo cáo kiểm tra `DefaultPromptVersion()` động thay vì hardcode `prompt_v2`.

## 2. Chưa xong

- Không có hạng mục nào trong phạm vi Swarm C bị bỏ dở. Chưa chạy live với Anthropic API (chỉ chạy chế độ `mock` theo yêu cầu kiểm tra của brief).

## 3. Kết quả từng lệnh kiểm tra

| Thư mục | Lệnh | Kết quả | Chi tiết |
|---|---|---|---|
| `evals/assistant` | `gofmt -l .` | PASS | Rỗng (0 file lệch format) |
| `evals/assistant` | `go vet ./...` | PASS | 0 cảnh báo/lỗi |
| `evals/assistant` | `go test -race -count=1 ./...` | PASS | `ok github.com/nexusmart/core/evals/assistant 25.471s` |
| `evals/assistant` | `golangci-lint run -c ../../.golangci.yml ./...` | PASS | 0 vấn đề |
| `evals/assistant` | `go run ./cmd/evalrunner --mode=mock --history=` | PASS | Header `(mock / mock / prompt_v5)`, Dataset `102/102 (100.0%)`, Injection `36/36 (100.0%)`, `ALL QUALITY GATES PASSED` |
| `services/assistant` | `gofmt -l .` | PASS | Rỗng (0 file lệch format) |
| `services/assistant` | `go vet ./...` | PASS | 0 cảnh báo/lỗi |
| `services/assistant` | `go test -race -count=1 ./...` | PASS | Xanh toàn bộ 14 package (`pkg/evalharness` `1.596s`) |
| `services/assistant` | `golangci-lint run -c ../../.golangci.yml ./...` | PASS | 0 vấn đề |
