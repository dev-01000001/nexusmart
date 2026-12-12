# Swarm `be` — L3 (mô tả sản phẩm bằng AI), L6 (lời chào tự động của chat)

Đọc trước `.agents/briefs/sua-loi-1212/common.md`.

**Được sửa**: `services/assistant/**`, `services/chat/**`, `docs/contracts.md` (chỉ khi đổi hành vi có trong hợp đồng).
**Cấm sửa**: `web/**`, `proto/**`, `gen/**`, `pkg/**`, `tests/**`, `tools/**`, service khác.

## 1. L3 — Mô tả sản phẩm do AI viết lẫn lời nhắc cho người bán và JSON thô
Hiện trạng (đã thấy trên trình duyệt ở "Kênh Người Bán → Thêm sản phẩm → Viết mô tả bằng AI"):
- (a) Khi người bán chưa nhập giá/phân loại, mô tả trả về có câu kiểu "⚠️ giá đang 0₫, đề nghị người bán bổ sung…" — chữ viết cho người bán
  nằm ngay trong mô tả dành cho khách; quản trị viên thấy nguyên văn khi kiểm duyệt.
  Nguyên nhân: `services/assistant/internal/service/seller.go:366-369` luôn đưa `Giá: %s` (= "0₫") và `Thuộc tính:` rỗng vào prompt;
  system prompt (`:374`) không cấm nói với người bán.
- (b) Có lần bản nháp hiện JSON thô (```json, `"title_suggestion"`, `"highlights"`). Nguyên nhân tất định:
  `parseDescribeProductResponse` (`seller.go:1076-1106`) khi `json.Unmarshal` lỗi thì lấy nguyên `raw` làm `Description`. Với `MaxTokens: 600`
  (`:383`) JSON tiếng Việt có mô tả + highlights dễ bị cắt cụt ⇒ JSON hỏng ⇒ lộ chuỗi thô. Kết quả hỏng đó còn được ghi cache (`cacheKey` ở `:333`,
  đọc cache ở `:336-345`) nên gọi lại vẫn ra chuỗi thô.

Cần (quyết định của manager):
- Prompt: chỉ đưa dòng `Giá:` khi `PriceVND > 0`, chỉ đưa `Thuộc tính:` khi có thuộc tính. Thêm vào system prompt (giữ phần cũ): viết cho người
  mua; không nhắc tới người bán, không liệt kê thông tin còn thiếu, không cảnh báo/ghi chú/biểu tượng cảnh báo; thiếu thông tin thì bỏ qua.
  Tách phần dựng prompt thành hàm thuần để test được.
- `MaxTokens`: nâng đủ cho JSON tiếng Việt (gợi ý 1500; đối chiếu `estimatedTokens` ở `:349` và cách quota được trừ/đối soát để quota ước tính
  vẫn hợp lý — chỉnh ước tính nếu cần, ghi lý do).
- Parse: khi không parse được JSON thì KHÔNG bao giờ trả chuỗi chứa JSON/code fence làm mô tả. Cho phép cứu khi bóc được trọn trường
  `description` (chuỗi JSON đóng đủ); không cứu được ⇒ trả lỗi để web hiện thông báo thử lại (dùng đúng kiểu lỗi/HTTP mà đường gọi này đang
  dùng cho lỗi LLM; đọc web `features/seller` xem thông báo hiện ra là gì và ghi vào báo cáo, KHÔNG sửa web).
- Không ghi cache kết quả cứu dở/lỗi. Đổi khoá cache (hoặc version prompt riêng cho `describe_product`) để kết quả hỏng đã cache không còn
  được trả lại. Không đổi version prompt của task khác.
- `internal/llm/mock.go` (chế độ mock dùng cho e2e) phải vẫn trả mô tả hợp lệ.
- Test (unit, `internal/service/`): (1) JSON bị cắt cụt (vd. `"```json\n{\"title_suggestion\": \"Áo\", \"description\": \"Vải dày"`) ⇒ kết quả
  không chứa `{`, `title_suggestion`, "```" (hoặc trả lỗi); (2) JSON trong code fence hợp lệ ⇒ parse đúng; (3) prompt với `PriceVND=0` và không
  thuộc tính ⇒ không có "0₫", không có dòng `Giá:`/`Thuộc tính:`; `PriceVND=189000` ⇒ có "189.000₫"; (4) kết quả cứu dở không được ghi cache
  (nếu cache có fake/mem sẵn trong test của package; không có thì ghi rõ trong báo cáo).

## 2. L6 — Lời chào tự động lặp lại sau mỗi tin của khách
Hiện trạng (đã xác nhận trong `chat_db` stack audit): cùng cuộc trò chuyện `fd0fd68c…`, khách gửi 4 tin lúc 12:40:59, 12:41:06, 12:47:31,
12:47:38 ⇒ cửa hàng tự gửi 4 lần "Xin chào bạn đã ghé Xưởng Dệt Bạch Đằng!…" (`metadata.trigger = greeting`). Cấu hình shop đang
`cooldown_minutes = 0`. Nguyên nhân: `maybeSendAutoReply` (`services/chat/internal/service/chat.go:1256-1302`) dùng chung một khe chờ
`ClaimAutoReplySlot` (`internal/store/pg_store.go:614-637`) cho mọi loại tự trả lời; `selectAutoReply` (`chat.go:1304-1331`) rơi về lời chào
với mọi tin không khớp từ khoá ⇒ cooldown 0 (hoặc hết cooldown giữa cuộc trò chuyện) là chào lại.
Đặc tả UC-S09 bước 4: "Cài **tin nhắn chào** tự động" — lời chào là để mở đầu, không phải trả lời mỗi tin.

Cần (quyết định của manager):
- Lời chào (`trigger = greeting`) gửi **tối đa một lần cho mỗi cuộc trò chuyện trong 24 giờ** (cửa sổ trượt), không phụ thuộc `cooldown_minutes`.
- Tự trả lời theo từ khoá (`keyword`) và ngoài giờ (`offline`) giữ NGUYÊN hành vi hiện tại (theo `cooldown_minutes`).
- Đã chào trong 24 giờ và tin không khớp từ khoá/ngoài giờ ⇒ không gửi gì.
- Chống đua: claim nguyên tử giống `ClaimAutoReplySlot` (một UPDATE có điều kiện). Được thêm cột mới bằng migration MỚI idempotent trong
  `services/chat/migrations/` (đánh số `000005_…`; `chat` chạy lại mọi `.sql` khi khởi động nên phải `ADD COLUMN IF NOT EXISTS`…). Cập nhật cả
  `mem_store.go` và interface trong `store.go`.
- Test: unit với mem store — cooldown 0, hai tin thường cách nhau 7 giây ⇒ đúng 1 lời chào; tin sau 24 giờ ⇒ chào lại; tin khớp từ khoá vẫn được
  trả lời từ khoá như cũ; ngoài giờ vẫn gửi tin ngoài giờ theo cooldown. Test PG cho hàm claim mới theo mẫu `pg_store_test.go` (skip khi thiếu DB).
- Nếu hành vi tự trả lời có mô tả trong `docs/contracts.md` thì cập nhật cho khớp.

## Lệnh kiểm phải xanh trước khi báo xong (dán phần cuối output)
- assistant: `cd services/assistant && gofmt -l <file đã sửa> && go build ./... && go vet ./internal/service/ ./internal/llm/ && go test -count=1 ./internal/service/ ./internal/llm/`
  và `golangci-lint run ./internal/service/... ./internal/llm/...`
- chat: `cd services/chat && gofmt -l <file đã sửa> && go build ./... && go vet ./internal/... && go test -count=1 ./internal/...`
  và `golangci-lint run ./internal/...`
- Lệnh nào quá 2 phút thì chạy hẹp lại theo `-run` và ghi rõ trong báo cáo.
