# Sửa 2 lỗi của AI assistant khi chạy LLM thật (LLM_MODE=anthropic)

Chủ dự án muốn bật trợ lý AI bằng Claude thật trên prod. Thử thật ngày 12/12 (model `claude-sonnet-4-6`, fallback `claude-haiku-4-5`) gặp 2 lỗi dưới đây nên đã quay về mock. Chỉ sửa đúng 2 lỗi này trong `services/assistant/`.

## Lỗi 1: tool không có tham số làm Anthropic trả 400

- Hiện tượng: người mua hỏi "Đơn hàng của em ở shop mình giao tới đâu rồi?". Model gọi tool đơn hàng không có tham số, tool chạy xong (widget hiện thẻ đơn), nhưng lượt gọi Anthropic tiếp theo trả `400 Bad Request`; server trả `UPSTREAM_ERROR` "Trợ lý AI tạm thời gặp sự cố".
- Nguyên nhân (đã xác minh bằng API thật): `internal/llm/anthropic.go` dòng ~120, `anthropicContentBlock.Input map[string]any` mang tag `json:"input,omitempty"`. Với tool không tham số, `args = map[string]any{}` nên trường `input` bị bỏ khỏi JSON. Anthropic bắt buộc `input` trong khối `tool_use`: gửi thiếu thì trả `400 messages.1.content.1.tool_use.input: Field required`, gửi `"input": {}` thì 200.
- Yêu cầu:
  - Khối `tool_use` luôn có `"input"` (rỗng thì `{}`). Khối `text` và `tool_result` không được có trường `input` (API từ chối trường thừa).
  - Kiểm mọi chỗ dựng khối `tool_use` gửi Anthropic (luồng stream `StreamChat` và `Complete`, cả `pkg/evalharness` nếu tự dựng), sửa ở một chỗ chung nếu có.
  - Khi Anthropic trả 4xx/5xx, log của assistant phải ghi được `type` và `message` lỗi của API (body đã đọc tối đa 4096 byte ở dòng ~248 và ~311), để lần sau không chỉ thấy "Bad Request". Không log request body, API key hay dữ liệu cá nhân.

## Lỗi 2: guardrail grounding cắt nhãn in đậm của model thật

- Hiện tượng: hỏi "Trà xanh cánh xoăn có gói 100 g không, giá bao nhiêu vậy shop?". Model thật trả kiểu:
  ```
  Trà xanh cánh xoăn thu hái thủ công có:
  - **Quy cách:** Gói 100 g — Hút chân không
  - **Giá:** 110.000₫
  - **Tình trạng:** Còn hàng
  ```
  Log: `grounding violation blocked before SSE emission` với `reasons: ["ungrounded product name: Quy cách"]`, rồi `Giá`, `Tình trạng`. Ba dòng bị chặn nên người mua chỉ thấy "... có:".
- Nguyên nhân: `internal/guardrail/guardrail.go` mục 5 (`boldSpanRe`, `isBoldProductClaim`, ~dòng 695–716). Span in đậm đứng sau gạch đầu dòng bị coi là tên sản phẩm; `genericBoldLabels` (~dòng 131) chỉ có vài nhãn cố định.
- Yêu cầu: span in đậm là **nhãn trường** thì không coi là tên sản phẩm, cụ thể là span kết thúc bằng `:` (`**Quy cách:**`) hoặc ngay sau nó là `:` (`**Giá**:`). Sửa theo quy tắc này, không liệt kê thêm từng nhãn. Tên sản phẩm bịa ở dạng `- **Trà Ô Long Đài Loan**` vẫn phải bị chặn như cũ; giá bịa vẫn bị chặn ở mục 4.

## Ràng buộc

- Chỉ sửa trong `services/assistant/`. Không đổi proto, migration, model mặc định, `temperature`, prompt hệ thống hay cấu hình compose.
- Không thêm dependency. Giữ code Go theo `pkg/common`.
- Không commit (manager commit). Không chạy docker/compose/make e2e.

## Tiêu chí nghiệm thu

1. Test mới cho lỗi 1: dựng request từ lịch sử có tool call không tham số, kiểm JSON gửi đi có `"input":{}` trong `tool_use` và không có `input` trong `text`/`tool_result`. Test phải fail trên code cũ.
2. Test mới cho lỗi 2: đoạn văn bản mẫu ở trên (tên sản phẩm có trong `retrieved`, giá 110.000 có trong `retrieved`) qua `VerifyGrounding` thì đạt; dòng `- **Trà Ô Long Đài Loan**` không có trong `retrieved` vẫn bị chặn. Test phải fail trên code cũ.
3. Test có sẵn của assistant vẫn xanh.
4. Lệnh phải chạy xanh, dán kết quả vào báo cáo:
   ```bash
   cd services/assistant && gofmt -l . && go vet ./... && go test -race -count=1 ./...
   cd services/assistant && golangci-lint run ./...
   ```
5. Báo cáo: file đã sửa, lý do, kết quả lệnh, phần chưa làm (nếu có).
