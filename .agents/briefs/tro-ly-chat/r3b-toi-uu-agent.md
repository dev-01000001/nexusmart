# Vòng 3b — Tối ưu agent trợ lý AI (cache prompt, payload công cụ, tương thích Claude 5.x, tính chi phí đúng)

Mục tiêu: giảm giây chờ và tiền mỗi lượt chat mà không giảm chất lượng, và cho phép chạy `claude-sonnet-5-5` / `claude-haiku-5-5` (hiện trả 400). Manager sẽ đo live 4 cấu hình sau vòng này nên mọi thay đổi phải giữ được so sánh sạch.

## Phạm vi

- **Được sửa**: `services/assistant/**` (gồm `pkg/evalharness`), `docs/contracts.md` (mục assistant), `.env.example` (mục LLM), và trong `docker-compose.yml` chỉ thêm 1 dòng `LLM_EFFORT: ${LLM_EFFORT:-}` vào env của service `assistant`.
- **Cấm sửa**: `evals/assistant/**` (một swarm khác đang sửa song song), `web/**`, `services/aiops/**`, các service khác.
- Không gọi API Anthropic thật (manager tự chạy). Không commit.

## Dữ liệu thật đã đo (manager gọi API ngày 12/12/2026)

Bản dump SSE/JSON thật ở `.runs/tro-ly-chat/apiref/{sonnet-4-6,sonnet-5-5,haiku-5-5}/` (`r1-stream.sse`, `r2-stream.sse`, `t2-stream.sse`, `*.json`, `summary.json`, `t2-stream-summary.json`). Dòng đầu mỗi file là `HTTP <status>`. Chép những file cần vào `services/assistant/internal/llm/testdata/` làm fixture (không chứa khoá).

- `temperature` trên `claude-sonnet-5-5` và `claude-haiku-5-5` → **400** `` `temperature` is deprecated for this model. `` Trên `claude-sonnet-4-6` vẫn nhận.
- `output_config: {"effort": "low"}` nhận trên cả 3 model.
- 5.x stream có khối `thinking`: `content_block_start` type `thinking` (field `thinking` rỗng), `content_block_delta` type `thinking_delta` (rỗng) rồi `signature_delta` (~1.1–1.5 nghìn ký tự), rồi `content_block_stop`. Thứ tự khối có thể là `thinking, text, tool_use` hoặc `thinking, tool_use`.
- Gửi lại khối `thinking` (kèm `signature`) nguyên vẹn ở vòng công cụ kế tiếp → 200. Bỏ khối thinking khi gửi lại cũng 200, và lịch sử lượt trước dạng text thuần cũng 200.
- Cache: `system` dạng mảng khối, khối tĩnh có `cache_control: {"type":"ephemeral"}`, cộng `cache_control` ở cấp request (tự động cache phần đuôi hội thoại) → 200 trên cả 3 model; usage trả `cache_creation_input_tokens`, `cache_read_input_tokens` (và `cache_creation.ephemeral_5m_input_tokens`); `input_tokens` **không** gồm token cache. Usage xuất hiện ở `message_start` và lặp lại đầy đủ ở `message_delta`.
- 5.x thêm `usage.output_tokens_details.thinking_tokens` (đã nằm trong `output_tokens`).
- Tài liệu tham chiếu: `/private/tmp/claude-501/bundled-skills/2.1.341/aab56699b9b870f786d9b15a4f0c9de5/claude-api/shared/prompt-caching.md` và `.../shared/model-migration.md` (mục Claude Sonnet 5.5, Claude Haiku 5.5). Nếu đường dẫn không còn, dựa vào dữ liệu đo ở trên.

## Việc cần làm

### T1. Cache prompt (Anthropic)

1. Tách system prompt chat thành **khối tĩnh** (giống hệt nhau từng byte cho mọi cửa hàng, mọi trang, mọi người dùng cùng vai trò) và **khối động** (cửa hàng hiện tại + dòng ngữ cảnh trang). Hiện `shop_id` đang chèn vào quy tắc 2 qua `shopNote` (`internal/service/chat.go` ~dòng 1436–1455) và dòng trang nối cuối: chuyển cả hai sang khối động; quy tắc 2 viết lại để trỏ tới "cửa hàng hiện tại" nêu ở khối cuối. Giữ nguyên nội dung các quy tắc còn lại.
2. `llm.ChatRequest` thêm trường cho khối động (ví dụ `SystemContext string`). Anthropic payload: `system` = `[{text: tĩnh, cache_control: ephemeral}, {text: động}]` (bỏ khối động nếu rỗng) và `cache_control: {"type":"ephemeral"}` ở cấp request. Mock provider: nối 2 khối như cũ, hành vi không đổi.
3. Danh sách tool phải ổn định thứ tự (hiện `AllowedTools` dựng slice tường minh: giữ vậy, không đổi sang map).
4. `Complete()` (tóm tắt đánh giá, mô tả sản phẩm, gợi ý trả lời, tóm tắt chuyển nhân viên) không cần cache.

### T2. Rút gọn kết quả công cụ gửi cho model

`chat.go` ~dòng 679 đang `json.Marshal(res)` toàn bộ `tools.Result` làm `tool_result` cho model. Dựng bản rút gọn **chỉ cho tin nhắn gửi LLM**: bỏ trường chỉ dùng cho thẻ giao diện (ảnh, URL/href, slug hiển thị, trường null/rỗng, cờ nội bộ không cần cho câu trả lời). SSE `tool_result` gửi web và dữ liệu grounding giữ nguyên `res` đầy đủ.

Không được bỏ trường mà model cần để trả lời đúng hoặc guardrail đối chiếu: tên sản phẩm, id sản phẩm/SKU (model cần để gọi `add_to_cart`), giá, tồn kho/trạng thái, mã giảm giá, mọi số tiền (`*_vnd`, `estimated_discount_vnd`, `shortfall_vnd`, `cart_subtotal_vnd`), điều kiện/HSD, lý do không đủ điều kiện, tiêu đề + trích dẫn + nội dung chính sách, mã đơn/trạng thái đơn, `needs_selection`, `requires_auth`, `requires_confirmation`, `error`. Báo kích thước JSON trước/sau cho từng tool trên dữ liệu eval (`SeedCatalog`, mock gateway).

### T3. Tương thích model theo từng model (không bật/tắt chung)

Một hàm duy nhất trong `internal/llm` quyết định tham số theo model id, dùng cho cả `StreamChat` và `Complete`, cho cả provider chính và dự phòng:

- `temperature`: **chỉ gửi** cho model đã biết còn nhận: `claude-sonnet-4-6`, `claude-sonnet-4-5`, `claude-opus-4-6`, `claude-opus-4-5`, `claude-haiku-4-5`, và tiền tố `claude-3`. Model khác (mọi `claude-*-5*`, Opus 4.7/4.8, model lạ) → bỏ. 5 chỗ đang đặt temperature (`chat.go:515`, `handoff.go:493`, `reviews.go:284`, `seller.go:384`, `seller.go:752`) giữ giá trị hiện tại; việc lọc nằm ở provider. Lưu ý prod đang chạy `LLM_MODEL=claude-sonnet-4-6`, `LLM_FALLBACK_MODEL=claude-haiku-4-5`: cả hai phải giữ nguyên temperature như hôm nay.
- `output_config.effort`: env mới `LLM_EFFORT` (rỗng = không gửi; hợp lệ `low|medium|high|max`, giá trị khác → bỏ qua + log cảnh báo lúc khởi động). Chỉ gửi cho model hỗ trợ effort (`claude-sonnet-4-6`, `claude-opus-4-6` trở lên, mọi `claude-*-5*`); **không** gửi cho `claude-haiku-4-5`, `claude-sonnet-4-5`, `claude-3*`. Áp cho cả provider dự phòng theo đúng model của nó.
- Không gửi tham số `thinking` (5.x tự chạy adaptive; 4.6 giữ không thinking như hiện nay).
- Khối `thinking` / `redacted_thinking`: không bao giờ phát thành token cho người dùng; thu lại nguyên văn (`thinking`, `signature`, hoặc `data`) theo đúng thứ tự khối, gắn vào `llm.Message` của lượt assistant trong vòng lặp công cụ và gửi lại nguyên vẹn, đứng trước text/tool_use như thứ tự gốc. Không lưu vào lịch sử hội thoại (lịch sử giữ text thuần như hiện nay).
- `stop_reason`: đọc từ `message_delta`. `refusal` → trả câu an toàn ngắn tiếng Việt theo giọng hiện có, log `refusal`, không gọi model dự phòng, không cache câu trả lời. `max_tokens` cắt giữa tool_use → coi như lỗi LLM (đi đường fallback sẵn có); cắt giữa text → giữ text, log.
- `defaultMaxTokens` 1024 → 2048 (thinking tính vào output trên 5.x). Độ dài câu trả lời vẫn do prompt quy định.

### T4. Usage và chi phí đúng

- `llm.Usage` thêm `CacheCreationInputTokens` (`json:"cache_creation_input_tokens"`) và `CacheReadInputTokens` (`json:"cache_read_input_tokens"`); đọc từ `message_start` và `message_delta` (lấy giá trị cuối khác 0); `Add` cộng cả hai; `TotalTokens` = input + cache creation + cache read + output (hạn mức token người dùng giữ nguyên ngữ nghĩa "mọi token prompt"). SSE `done.usage` tự mang 2 field mới (manager và swarm eval đọc chúng theo tên JSON này, không đổi tên).
- Ghi 2 field cache vào log usage (`recordUsageLog`, bảng usage trong store nếu có cột; nếu cần cột mới thì thêm migration forward-only theo quy ước `000001_` của assistant, idempotent).
- Chi phí: bảng giá theo model trong `internal/llm` (USD / 1M token: input, output, cache write 5 phút, cache read): `claude-sonnet-4-6` 3/15/3.75/0.30, `claude-sonnet-5-5` 2/10/2.50/0.10, `claude-haiku-5-5` 0.10/0.50/0.125/0.01, `claude-haiku-4-5` 1/5/1.25/0.10, `claude-opus-5-5` 4/20/5/0.20; đổi sang VND bằng `LLM_USD_VND_RATE` (mặc định 26000), số nguyên, làm tròn lên. Model không có trong bảng → dùng `LLM_INPUT_COST_VND_PER_1K`/`LLM_OUTPUT_COST_VND_PER_1K` như hiện nay (cache write ×1.25, cache read ×0.1 giá input). Bỏ phép chia `/5` cho model dự phòng ở `cmd/server/main.go:345-351`: model dự phòng tra bảng như model chính. Mặc định hiện tại 380/1900 VND/1K ≈ 5 lần giá Sonnet 4.6, làm hạn mức chi phí ngày bị tính gấp 5.
- `pkg/evalharness`: dùng cùng bảng giá; thêm `StackConfig.Effort` truyền vào `AnthropicConfig` (swarm eval sẽ nối env sau).

### T5. Tài liệu

`docs/contracts.md` mục assistant: `done.usage` có 2 field cache; env `LLM_EFFORT`, `LLM_USD_VND_RATE`; ghi chú temperature/effort theo model. `.env.example`: thêm `LLM_EFFORT=` và `LLM_USD_VND_RATE=26000` có chú thích 1 dòng.

## Test bắt buộc

- Payload: `temperature` có với `claude-sonnet-4-6` và `claude-haiku-4-5`, không có với `claude-sonnet-5-5`, `claude-haiku-5-5`, `claude-opus-5-5`; `effort` có khi đặt `LLM_EFFORT=low` với `claude-sonnet-5-5`/`claude-haiku-5-5`/`claude-sonnet-4-6`, **không có với `claude-haiku-4-5`**; `system` là mảng 2 khối, `cache_control` chỉ ở khối tĩnh, có `cache_control` cấp request.
- Khối tĩnh của system prompt chat giống hệt từng byte giữa 2 cửa hàng × 2 loại trang × có/không đăng nhập (cùng vai trò).
- Parse SSE từ fixture thật (`t2-stream.sse` của sonnet-5-5 và haiku-5-5, `r2-stream.sse`): không phát token từ thinking; thu đúng khối thinking kèm signature; usage có 2 field cache; đọc `stop_reason`.
- Vòng lặp công cụ gửi lại khối thinking đứng trước tool_use, nguyên văn.
- `refusal` (SSE tổng hợp) → câu an toàn, không cache, không fallback.
- Chi phí: đủ 4 loại token, model trong bảng và ngoài bảng, model dự phòng tra bảng.
- Rút gọn payload: mỗi tool giữ đủ các trường bắt buộc ở T2; bản gửi web không đổi.

## Lệnh phải xanh

```bash
cd services/assistant && gofmt -l . && go vet ./... && go test -race -count=1 ./... && golangci-lint run ./...
```

Eval mock chạy trên bản chụp (swarm khác đang sửa `evals/assistant`):

```bash
cd /Users/Apple/Document/nexusmart
rm -rf /tmp/nm-r3b && mkdir -p /tmp/nm-r3b && git archive 7611368e | tar -x -C /tmp/nm-r3b
rsync -a --delete services/assistant/ /tmp/nm-r3b/services/assistant/
cd /tmp/nm-r3b/evals/assistant && go run ./cmd/evalrunner --mode=mock --history=   # 102/102, ALL QUALITY GATES PASSED
```

Ghi báo cáo vào `.agents/briefs/tro-ly-chat/report-a.md` mục "Vòng 3b": việc đã làm, kích thước payload trước/sau từng tool, kết quả lệnh, phần chưa xong.
