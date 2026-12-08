# Swarm `plat` — làm xanh lint + e2e/e2e-web (rate limit auth, ảnh chat, gofmt)

Luật chung: `.agents/briefs/dem-0812/common.md`.

## Được sửa
`services/gateway/internal/middleware/**`, `services/gateway/internal/config/**`, `services/gateway/cmd/**`, `docker-compose.yml`, `.env.example`,
`tests/e2e/**` (TRỪ `13_payment_money_test.go` — của swarm `pay`), `tests/e2e-web/**`, `services/user/internal/service/server_test.go` (chỉ format),
`services/chat/internal/**` chỉ khi mục R2 chứng minh cần (ưu tiên sửa test/cấu hình). Không sửa `services/gateway/internal/router/**` (của `be`):
cần đổi router thì ghi vào báo cáo.

## R1 — Rate limit auth (commit `024635e1` của tác giả khác) làm e2e chờ 429 tổng 837 giây (hết 20 phút) và e2e-web 1 ca 429
Bằng chứng: `.runs/gate13/e2e.log` (dòng `[429] … waiting`: forgot-password 8, login 4, verify-otp 2, reset-password 2, register 2, refresh 2…);
`.runs/gate13/e2eweb.log:243` (F11/F12 `POST /api/auth/reset-password` 429). `TestUserW2AAccountSecurity` 8 s → 189 s.
Router: `services/gateway/internal/router/router.go:209-222` — nhóm `authPublic` (register/verify-otp/resend-otp/login/refresh, `RATE_LIMIT_LOGIN_PER_MIN`)
và `authTight` (forgot/reset, `RATE_LIMIT_AUTH_PER_MIN`=10) đều dùng `middleware.RateLimitAuth` với **cùng khoá** `rl:auth:ip:<ip>`
(`services/gateway/internal/middleware/ratelimit.go:184-188`).
Việc:
1. Bước 0: xác nhận hai nhóm chung một bộ đếm (login/refresh làm cạn hạn mức forgot/reset). Nếu đúng: tách khoá theo nhóm (ví dụ tham số tên
   bucket), sửa ở middleware (KHÔNG sửa router). Unit test chứng minh 10 lần login không làm forgot-password bị 429.
2. Xác nhận `tp.ClientIP(r)` trả IP người dùng thật khi request đi qua BFF web (BFF gửi `X-Forwarded-For`: `web/src/lib/server/http.ts:77-100`,
   `web/src/lib/server/tokens.ts:183,436`; gateway tin proxy nào: `services/gateway/internal/middleware/clientip.go`, biến `TRUSTED_PROXIES`)
   và khi đi qua Cloudflare Tunnel (prod: cloudflared trong `TRUSTED_PROXIES`). Nếu có đường nào mọi người dùng dồn chung một IP (IP của BFF)
   ⇒ đó là lỗi chặn production (cả site chung 10 lần quên mật khẩu/phút): sửa ở middleware/config, có unit test.
3. Làm e2e không phải chờ: KHÔNG nâng mặc định cho production (giữ `config.go` 10/30 và mặc định trong `docker-compose.yml` an toàn).
   Stack dev/e2e đọc `.env` (không có trong git; `.env.example` là mẫu): thêm vào `.env.example` khối giá trị dev/e2e có chú thích
   "chỉ dev/e2e" cho `RATE_LIMIT_AUTH_PER_MIN`, `RATE_LIMIT_LOGIN_PER_MIN` (và các biến khác gây chờ: xem danh sách 429 ở trên, gồm
   `/admin/banned-keywords/rescan`, `/shipping/labels/batch`). Kiểm `docker-compose.yml` có truyền đủ biến tới gateway chưa (thiếu thì thêm
   dạng `${VAR:-<mặc định an toàn>}`). Báo cho manager đúng các dòng cần thêm vào `.env` của stack audit (manager tự sửa `.env`).
4. Giữ ít nhất một test e2e VẪN thấy 429 của nhóm auth (test riêng hiện có hoặc thêm: `tests/e2e/12_ratelimit_test.go` là mẫu) — ví dụ đọc
   giới hạn hiện hành từ header `X-RateLimit-Limit` rồi bắn vượt.
5. Mục tiêu: e2e chạy hết dưới 16 phút, không còn dòng `waiting` trên các route auth trừ test cố ý. Không tăng timeout 20 phút.

## R2 — e2e chat ảnh: `TestE2E_Chat_RESTAutoReplyWebSocketSyncAndRBAC/SendMessages_AllKindsAutoReplyAndImageSecurity` 400
`tests/e2e/17_chat_test.go:566` gửi ảnh `https://cdn.example.com/uploads/e2e-chat-photo.png`; commit `17b27c26` (`services/chat/internal/validator/image.go:186-192`)
chỉ tin metadata khi host nằm trong allowlist, còn lại probe thật ⇒ DNS lỗi. Đây là siết bảo mật đúng: **không nới validator, không thêm
`cdn.example.com` vào allowlist mặc định**. Việc:
1. Tìm biến allowlist của chat (đọc `services/chat/cmd/server/main.go`, config) và giá trị đang đặt ở `docker-compose.yml`. Nếu rỗng ở compose
   thì mọi ảnh chat thật (ảnh tải lên SeaweedFS/media của nền tảng) đều phải probe: kiểm xem ảnh do chính nền tảng tải lên có qua được không
   (host media nội bộ có bị chặn SSRF vì IP private không?). Nếu ảnh của nền tảng bị chặn ⇒ đặt allowlist = host media của nền tảng trong
   `docker-compose.yml` (biến có mặc định theo `SITE_ROOT_DOMAIN`/S3 public URL), ghi lại cho manager biết để đặt ở prod.
2. Sửa test dùng URL ảnh trên host nằm trong allowlist của stack e2e (hoặc tải ảnh lên qua API media có sẵn rồi dùng URL trả về). Giữ các ca
   bảo mật ảnh (SSRF, IP private) trong test.

## R3 — `make lint` đỏ: gofmt `services/user/internal/service/server_test.go` (struct `memPublisher` ~dòng 3845)
`gofmt -w services/user/internal/service/server_test.go` (đúng một file), rồi `cd services/user && golangci-lint run -c ../../.golangci.yml ./...`
— gofmt đang che lỗi lint khác, sửa nếu có (chỉ trong file test đó; lỗi ở file khác thì báo).

## R4 — Soát e2e/e2e-web còn kỳ vọng hành vi cũ do các commit 07–08/12
Gate dừng ở test thứ ~87/108 (hết giờ). Các test sau `TestE2E_W3B3_B1_SuspendedShopVisibility` CHƯA chạy. Đọc `git log --stat 5f465e8d..HEAD`
(các commit `fix(...)` của tác giả `thai`) và các test e2e còn lại để tìm kỳ vọng sẽ vỡ (ví dụ chữ ký webhook phải có `X-Timestamp` — `4b79ed8d`
đã sửa phần lớn; gateway chặn upload media khi shop bị tạm khoá; email đổi phải nhập lại mật khẩu). Sửa test nơi hành vi mới là đúng; nghi
hành vi mới sai ⇒ không sửa test, ghi vào báo cáo.

## Kiểm trước khi báo xong
`cd services/gateway && go test -count=1 ./internal/middleware/ ./internal/config/` + `golangci-lint run -c ../../.golangci.yml ./...`;
`cd tests/e2e && gofmt -l . && go vet ./...`; `node --check` các file `tests/e2e-web` đã sửa; lint user như R3.
