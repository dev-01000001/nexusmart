# A2 — Rust payment: kiểm và ký JWT EdDSA

Đọc trước: `.agents/briefs/kien-truc-3-4-6/contract.md` (bắt buộc theo đúng), `dev-keys.env`, `dev-tokens.env`,
`services/payment/CLAUDE.md`, `AGENTS.md`. 3 tiến trình agy khác chạy song song. KHÔNG commit.

## Phạm vi
Chỉ `services/payment/**`. KHÔNG sửa `docker-compose.yml` (A1 làm, biến môi trường theo contract), không sửa thư mục khác.

## Hiện trạng
`services/payment/src/auth.rs` tự viết HS256 (`verify_hs256`, `sign_hs256` bằng `hmac`/`sha2`), đọc `JWT_SECRET` + `SERVICE_JWT_SECRET`;
`SERVICE_METHOD_ALLOWLIST` theo (method, service gọi) — giữ nguyên bảng. `user_bank.rs` ký token `payment-service` để gọi `user`.

## Việc
1. Kiểm token người dùng bằng `USER_JWT_PUBLIC_JWKS`, token service bằng `SERVICE_PUBLIC_JWKS` với `kid == service == sub`, đúng "Luật kiểm".
2. Ký token service bằng `SERVICE_JWT_PRIVATE_KEY` (identity `payment-service`, kid `payment-service`).
3. "Fail closed" như contract: thiếu biến → không khởi động; khoá dev (nhúng danh sách `x` từ `dev-keys.env`) khi `ALLOW_DEV_KEYS` ≠ `true` → không khởi động.
4. Dùng `ed25519-dalek` 2.x (Cargo.lock đã có 2.2.0 qua phụ thuộc gián tiếp — thêm trực tiếp đúng bản đó, không cần feature pkcs8; khoá là seed 32 byte).
   Bỏ code HS256 cho JWT. **Không đụng** HMAC webhook (`PAYMENT_WEBHOOK_SECRET`, `X-Signature`).
5. Bỏ mọi tham chiếu `JWT_SECRET`/`SERVICE_JWT_SECRET` trong `services/payment` (code, test, README/CLAUDE.md của payment).

## Test bắt buộc
`USER_TOKEN_BUYER` hợp lệ; `SERVICE_TOKEN_ORDER` được gọi `CreatePayment`; `SERVICE_TOKEN_CHAT_FORGING_ORDER` bị từ chối; token HS256;
`alg: none`; kid lạ; hết hạn; token service dùng như token người dùng và ngược lại; service ngoài allowlist; token do payment tự ký
kiểm được bằng khoá `payment-service` trong `SERVICE_PUBLIC_JWKS`; khởi động bằng khoá dev khi không có `ALLOW_DEV_KEYS=true` → lỗi.

## Kiểm tra phải xanh — CHẠY TRÊN MAC (máy này thiếu đĩa; bạn là tiến trình DUY NHẤT dùng `nm-mac`)
```bash
nm-mac sh 'cd services/payment && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test'
```
`nm-mac sh` tự rsync repo sang Mac rồi chạy. Không chạy `cargo` tại máy này. Không chạy `nm-mac up/e2e`.

## Báo cáo
File đã sửa, crate thêm (tên + bản), biến môi trường payment đọc, output lệnh kiểm, việc chưa xong.
