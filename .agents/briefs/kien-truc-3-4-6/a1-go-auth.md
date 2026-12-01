# A1 — Go: chuyển JWT sang EdDSA + khoá riêng mỗi service

Đọc trước: `.agents/briefs/kien-truc-3-4-6/contract.md` (bắt buộc theo đúng), `dev-keys.env`, `dev-tokens.env`, `AGENTS.md`.
Đang có 3 tiến trình agy khác chạy song song (Rust payment, search, gateway/web). KHÔNG commit. KHÔNG chạy docker, `make up/e2e`, `nm-mac`, `cargo`.

## Phạm vi được sửa
`pkg/common/auth/**`, `services/*/cmd/**`, `services/*/internal/config/**`, `services/order/internal/clients/clients.go`,
`services/chat/internal/ticket/**`, chỗ ký token trong `services/user/**`, `docker-compose.yml`, `.env.example`, `deploy/**`,
`tests/e2e/**`, `tests/load/**`, `tools/catalog-gen/**`, `tools/keys/**` (mới), `services/assistant/pkg/evalharness/**`,
`services/chat/cmd/loadtest/**`, `evals/assistant/**`, `docs/adr/0002-auth-keep-or-identity-provider.md`.
**CẤM**: `docs/contracts.md`, `services/search/internal/**`, `services/gateway/internal/**` (trừ `internal/config`), `services/payment/**`, `web/**`.

## Việc
1. `pkg/common/auth`: giữ tên kiểu `auth.Manager` và các method `SignAccessToken`, `SignServiceToken`, `VerifyAccessToken`,
   `VerifyServiceToken`, `GRPCUnaryServerInterceptor`, `HTTPMiddleware` (call site ngoài `cmd/` không phải đổi); chỉ thay constructor:
   bộ kiểm token người dùng (từ `USER_JWT_PUBLIC_JWKS`), bộ ký người dùng (thêm `USER_JWT_PRIVATE_KEY`/`USER_JWT_KID`, chỉ `user`),
   bộ token service (tên service cố định + `SERVICE_JWT_PRIVATE_KEY` + `SERVICE_PUBLIC_JWKS`). `SignServiceToken(name)` lỗi nếu `name`
   khác identity đã cấu hình. Thực thi đủ "Luật kiểm" và "Fail closed" trong contract.md (nhúng danh sách khoá công khai dev).
2. `internalRPCs`: đổi từ `map[method]bool` sang method → danh sách service được gọi, lập từ **call site thật**: mọi `SignServiceToken`,
   consumer, watchdog, saga bù trừ của `order` (product ReleaseStock/ConfirmStock, promotion, payment…), và `services/payment` (Rust)
   gọi `user` bằng token `payment-service` (`services/payment/src/user_bank.rs`, chỉ đọc để lập bảng). Service ngoài danh sách →
   `PermissionDenied`. Test bảng này.
3. `services/order/internal/clients/clients.go` (~dòng 250): luôn ký là `order-service`, bỏ việc ký lại tên service của bên gọi.
4. `services/chat/internal/ticket`: vé WebSocket ký/kiểm bằng `CHAT_WS_TICKET_SECRET` (HMAC, chỉ chat), không dùng khoá người dùng.
5. Mọi `cmd/` + config: đọc biến mới, bỏ `JWT_SECRET`/`SERVICE_JWT_SECRET`. `docker-compose.yml`: biến theo contract (không default cho
   khoá/JWKS, mỗi service một `<TÊN>_SERVICE_JWT_PRIVATE_KEY`, cả service `payment`, container e2e nhận khoá dev để ký token test).
   `.env.example`: nội dung `dev-keys.env`. `deploy/**` (Helm/K8s): Secret riêng mỗi service.
6. `tests/e2e`, `tests/load`, `tools/catalog-gen`, evalharness, loadtest, evals: ký token test bằng khoá dev qua env (không hard-code
   secret HS256). Test e2e có giả token HS256 thì đổi thành kiểm token HS256/khoá sai **bị từ chối**.
7. `tools/keys/gen-jwt-keys.sh`: dùng openssl sinh khoá thật cho user + từng service, in các dòng env + 2 JWKS (như `dev-keys.env`).
8. ADR-0002 → "Đã duyệt" (quyết định chủ dự án 2026-12-01: giữ auth trong `user`, EdDSA + khoá riêng mỗi service, không dùng IdP),
   kèm mục triển khai prod: sinh khoá bằng `tools/keys`, thêm vào `.env` prod trước deploy, chuyển một lần (token cũ ≤15' hết hạn →
   BFF refresh; refresh token opaque không ảnh hưởng), xoay vòng bằng thêm kid vào JWKS.

## Test bắt buộc (Go)
Token mẫu trong `dev-tokens.env` (BUYER hợp lệ, ORDER hợp lệ, CHAT_FORGING_ORDER bị từ chối); token HS256 ký bằng chuỗi JWKS bị từ chối;
`alg: none`; kid lạ; thiếu exp; token service dùng làm token người dùng và ngược lại; caller ngoài allowlist → PermissionDenied;
khoá dev khi `ALLOW_DEV_KEYS` ≠ true → khởi động lỗi; `SignServiceToken` với tên khác identity → lỗi.

## Kiểm tra phải xanh (dán kết quả)
- Mỗi module Go đã sửa: `gofmt -l`, `go vet ./...`, `go test -race ./...`, `golangci-lint run ./...` (PATH có `~/.local/bin`).
  Chạy tuần tự từng module (máy ít RAM/đĩa), `tests/e2e` chỉ `go vet ./...` (không chạy được ngoài compose).
- `rg -n 'JWT_SECRET|SERVICE_JWT_SECRET' --glob '!docs/**' --glob '!.agents/**' --glob '!_ledgers/**'` không còn kết quả
  (trừ `services/payment/**` — A2 làm, và web nếu có).

## Báo cáo
File đã sửa; **bảng allowlist method → service gọi** (kèm call site cho từng dòng); đoạn văn bản cần sửa trong `docs/contracts.md`
(mục auth/biến môi trường) để Claude áp sau; output các lệnh kiểm; việc chưa xong.
