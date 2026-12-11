# Swarm `chat` — service chat cho đợt "trọn bộ" (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`, skill `add-migration`. Hợp đồng: `docs/contracts.md` + `proto/nexusmart/chat/v1/chat.proto` do
swarm `ct` vừa chốt. Bảng việc: `.runs/tron-bo-0912/uc-*.tsv` (S09, B21, B22, A05, AI12). Lưu ý: `chat` CHẠY LẠI toàn bộ `.sql` mỗi lần khởi
động ⇒ migration mới phải idempotent (`IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`…).

## Được sửa
`services/chat/**`. Cấm nơi khác; env/allowlist mới ⇒ ghi báo cáo.

## Việc (theo thứ tự)
1. S09/B22 thẻ voucher: `MESSAGE_KIND_VOUCHER` — chỉ người bán của shop gửi; chat xác minh voucher thuộc đúng shop và còn hiệu lực qua promotion
   (gRPC bằng JWT người gọi hoặc RPC công khai sẵn có — chọn cách có sẵn, ghi rõ); thân/metadata theo contracts; lọc từ khoá cấm như tin văn bản
   (áp lên title).
2. S09 câu trả lời nhanh lưu DB trong cấu hình tự trả lời (≤ 20, độ dài theo contracts, lọc từ khoá cấm).
3. S09 chặn người mua: bảng `(shop_id, buyer_id, created_at)`; người mua bị chặn gửi ⇒ `BUYER_BLOCKED_BY_SHOP`; tin tự động/hệ thống không gửi
   tới hội thoại bị chặn; list/unblock.
4. B21/S09 `GetShopResponseStats` công khai: 30 ngày; tỷ lệ = hội thoại có tin người mua mà người bán/support trả lời trong 24 h ÷ hội thoại có tin
   người mua (bỏ tin tự động); thời gian phản hồi đầu trung bình; tính bằng SQL có index, cache ngắn (≤ 5 phút) nếu cần.
5. A05 `AdminListCaseMessages`: kiểm capability đổi trả trong JWT; gọi order (RPC admin đọc yêu cầu đổi trả theo contracts) bằng JWT người gọi để
   lấy buyer/shop + trạng thái mở; trả tin của hội thoại người mua–gian hàng đó (phân trang); chỉ đọc, không đánh dấu đã đọc.
6. AI12 `SupportListMessages`/`SupportSendMessage`: kiểm capability hỗ trợ; gọi assistant `GetSupportTicket` bằng JWT người gọi; phiếu mở +
   assignee = người gọi + đúng `chat_conversation_id`; gửi tin `sender_role="support"`, phát qua hub/WS như tin thường, lọc từ khoá cấm; người mua
   và người bán đều thấy. `CanAccessConversation` hiện có KHÔNG nới cho admin chung.
Client gRPC tới order/assistant: địa chỉ env (`ORDER_GRPC_ADDR`, `ASSISTANT_GRPC_ADDR`), timeout + retry theo mẫu `productclient`; ghi env mới.

## Kiểm
`gofmt -l`, `golangci-lint run --allow-parallel-runners -c ../../.golangci.yml ./...`, `go test -race -count=1` đích danh gói (PG tự skip khi thiếu
`TEST_CHAT_DB_URL`).
