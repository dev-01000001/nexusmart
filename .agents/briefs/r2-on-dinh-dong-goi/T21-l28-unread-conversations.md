# T21 — L-28: huy hiệu Tin nhắn của người bán đếm số hội thoại chưa đọc

Đọc `CHUNG.md` trước. Phiên 3 báo (mã L8 ở `docs/research/kenh-nguoi-ban/nghiem-thu.md` trên nhánh `feat/r2-kenh-nguoi-ban`): huy hiệu Tin nhắn đếm số tin chưa đọc (`total_unread`), còn bộ lọc "Chưa đọc" đếm hội thoại, nên hai con số lệch nhau. Web của phiên 3 đã sẵn sàng đọc `unread_conversations_count` từ `GET /api/v1/seller/shell` (`web/src/features/seller/sellerShellData.ts` trên nhánh đó), thiếu thì rơi về `unread_chat_count`. Không sửa `web/`.

## Được sửa
- `proto/nexusmart/chat/v1/chat.proto`: thêm `int64 unread_conversations = 4;` vào `ListConversationsResponse` (comment: số hội thoại có tin chưa đọc theo phía người gọi, cùng bộ lọc với `total_unread`). Chạy `make proto`.
- `services/chat`: chỗ tính `total_unread` cho `ListConversations` (store/query và service), tính thêm số hội thoại có số chưa đọc > 0 trong cùng truy vấn hoặc cùng transaction. Test cùng package.
- `services/gateway/internal/router/handlers_seller_shell.go`: thêm `UnreadConversationsCount int64 \`json:"unread_conversations_count"\`` lấy từ `resp.GetUnreadConversations()`, giữ nguyên `unread_chat_count`. Test cùng package.
- **Không sửa `docs/contracts.md`** (đang có agy khác sửa). Ghi trong báo cáo đúng câu cần thêm vào dòng `GET /api/v1/seller/shell` và dòng `ChatService.ListConversations`; manager sẽ thêm.

## Test (viết trước)
- `chat`: 3 hội thoại của một shop, 2 có tin chưa đọc phía người bán (một có 3 tin, một có 1 tin) → `total_unread = 4`, `unread_conversations = 2`. Test PG nếu chỗ tính nằm trong SQL thì ghi "chờ manager chạy test-db".
- `gateway`: shell trả cả hai trường đúng giá trị từ chat; chat lỗi thì giữ hành vi suy giảm hiện có của shell.

Mã việc cho báo cáo: `t21-l28-unread-conversations`.
