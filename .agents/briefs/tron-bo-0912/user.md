# Swarm `user` — service user cho đợt "trọn bộ" (09/12)

Đọc trước `.agents/briefs/tron-bo-0912/common.md`, skill `add-migration`, `integrate-provider` (Google OAuth). Hợp đồng: `docs/contracts.md` +
`proto/nexusmart/user/v1/user.proto` do swarm `ct` vừa chốt. Bảng việc: `.runs/tron-bo-0912/uc-buyer.tsv`, `uc-seller-ship-pay.tsv`.

## Được sửa
`services/user/**` (gồm migration mới `services/user/migrations/0018_…`, `0019_…` — đánh số kế tiếp, không sửa file cũ; `queries/*.sql` rồi
`sqlc generate`). Cấm sửa nơi khác; env mới ⇒ ghi báo cáo (swarm `ops` thêm compose/helm).

## Việc (theo thứ tự)
1. B21 theo dõi: bảng `shop_followers(shop_id, user_id, created_at, PK(shop_id,user_id))`, `FollowShop` (shop phải ACTIVE; idempotent),
   `UnfollowShop`, `GetShopFollowState`; `follower_count` trong `PublicShop` (đếm hiệu quả, có index). Không lộ danh sách người theo dõi.
2. B21 chế độ nghỉ: cột `vacation_mode`, `vacation_message`, `vacation_until`; `UpdateShopVacation` (người bán, shop từ claims; message ≤ 200,
   lọc ký tự điều khiển; `vacation_until` trong tương lai ≤ 90 ngày); `PublicShop`/`Shop` trả các field; hết `vacation_until` coi như không nghỉ.
   RPC/field order dùng để kiểm `SHOP_ON_VACATION` theo contracts.
3. B19: `date_of_birth` (DATE NULL; tuổi 13–120; rỗng = xoá) trong profile. Đổi mật khẩu: chỉ thu hồi các phiên KHÁC phiên hiện tại (theo định danh
   phiên contracts chốt); phiên hiện tại vẫn dùng được; test cả hai nhánh.
4. B11 Google OAuth (cần khoá thật ⇒ mặc định TẮT khi thiếu `GOOGLE_OAUTH_CLIENT_ID`/`GOOGLE_OAUTH_CLIENT_SECRET` ⇒ `OAUTH_DISABLED`):
   `LoginWithGoogle`: đổi `code` (+ PKCE `code_verifier`) lấy token tại token endpoint, xác minh `id_token` (chữ ký JWKS, `iss`, `aud`, `exp`,
   `nonce`), yêu cầu `email_verified`; liên kết theo `sub` (bảng `user_oauth_identities(provider, provider_sub UNIQUE, user_id, email)`), chưa có
   thì liên kết với tài khoản cùng email đã xác minh hoặc tạo tài khoản mới (không mật khẩu, trạng thái ACTIVE); LOCKED/SUSPENDED ⇒ từ chối.
   URL token/JWKS/issuer cấu hình được (`GOOGLE_OAUTH_TOKEN_URL`, `GOOGLE_OAUTH_JWKS_URL`, `GOOGLE_OAUTH_ISSUER`) để test bằng server giả
   `httptest` ký RS256. Timeout + retry backoff + circuit breaker theo AGENTS.md. Handoff: `CreateLoginHandoff(target_host)` (người gọi đã đăng nhập;
   host phải là site đã xuất bản hoặc tên miền riêng đã xác minh của nền tảng) → mã ngẫu nhiên 32 byte, lưu băm, TTL 60 s, dùng một lần;
   `RedeemLoginHandoff(code, host)` khớp host ⇒ cấp phiên mới cho đúng user. Bảng/khoá tuỳ chọn tối thiểu, ghi rõ.
5. SHIP01: `UpdateAddress` nhận + lưu `legacy_*` (đổi tỉnh/phường mà không gửi legacy mới ⇒ xoá legacy cũ); sqlc.
6. S18: kind vi phạm `PRICE_INFLATION` (migration mở CHECK nếu có) và cho `promotion` gọi `RecordShopViolation` (allowlist đã do `ct` thêm).
7. PAY02: payload event OTP SĐT thêm SĐT đích theo contracts; log/DLQ phải che SĐT.

## Kiểm
`gofmt -l`, `golangci-lint run --allow-parallel-runners -c ../../.golangci.yml ./...`, `go test -race -count=1 ./internal/...` (đích danh gói;
test PG tự skip khi thiếu `TEST_USER_DB_URL` — manager chạy trên Mac), `sqlc generate` rồi kiểm không còn diff lạ.
