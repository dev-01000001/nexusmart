# Hợp đồng ký JWT EdDSA (chốt 2026-12-01, dùng chung Go + Rust)

Thay HS256 dùng chung (`JWT_SECRET`, `SERVICE_JWT_SECRET`) bằng Ed25519 với khoá riêng cho từng bên ký.
Khoá dev và token mẫu: `.agents/briefs/kien-truc-3-4-6/dev-keys.env`, `dev-tokens.env` (đã kiểm chữ ký bằng openssl).

## Định dạng
- Thuật toán duy nhất: EdDSA (Ed25519). Header JWT: `{"alg":"EdDSA","typ":"JWT","kid":"<kid>"}`.
- Khoá riêng: **seed Ed25519 32 byte, base64url không padding** (Go `ed25519.NewKeyFromSeed`, Rust `ed25519_dalek::SigningKey::from_bytes`).
- Khoá công khai: JWKS JSON một dòng
  `{"keys":[{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","use":"sig","kid":"…","x":"<base64url 32 byte, không padding>"}]}`.
- Claims giữ nguyên như hiện tại: `sub`, `role`, `shop_id` (tuỳ), `service` (chỉ token service), `jti`, `iat`, `exp`, `iss="nexusmart"`.
  Token service mang `role="admin"` (`auth.ServiceRole`), `sub == service == "<tên>-service"`.

## Biến môi trường
| Biến | Ai giữ | Ghi chú |
|---|---|---|
| `USER_JWT_PRIVATE_KEY`, `USER_JWT_KID` | chỉ `user` | ký access token người dùng |
| `USER_JWT_PUBLIC_JWKS` | gateway + mọi service (kể cả payment) | kiểm token người dùng; nhiều khoá để xoay vòng |
| `SERVICE_JWT_PRIVATE_KEY` | mỗi service ký token service, khoá RIÊNG của nó | compose ánh xạ từ `<TÊN>_SERVICE_JWT_PRIVATE_KEY` |
| `SERVICE_PUBLIC_JWKS` | mọi service nhận token service | kid = tên service (`order-service`…) |
| `CHAT_WS_TICKET_SECRET` | chỉ `chat` | HMAC cho vé WebSocket (chat vừa ký vừa kiểm) |
| `ALLOW_DEV_KEYS` | chỉ `.env` dev | `true` mới cho chạy bằng khoá dev |

- `docker-compose.yml`: **không** có giá trị mặc định cho khoá riêng hay JWKS (dùng `${VAR:?…}`); `ALLOW_DEV_KEYS: ${ALLOW_DEV_KEYS:-false}`.
- **Fail closed**: service từ chối khởi động nếu (a) thiếu khoá/JWKS cần dùng, hoặc (b) khoá riêng của nó hay bất kỳ khoá nào trong
  `USER_JWT_PUBLIC_JWKS`/`SERVICE_PUBLIC_JWKS` trùng khoá công khai dev (danh sách `x` trong `dev-keys.env`, nhúng vào code)
  mà `ALLOW_DEV_KEYS` khác `true`. Lý do: prod deploy chép `.env` cũ chỉ có tên biến HS256; không được rơi về khoá công khai trong repo.

## Luật kiểm
- Chỉ nhận `alg == "EdDSA"`; từ chối HS256, `none`, alg khác; bắt buộc `kid` có trong JWKS tương ứng; bắt buộc `exp`; kiểm `iss == "nexusmart"`.
- Token người dùng: kid thuộc `USER_JWT_PUBLIC_JWKS`, không có claim `service`.
- Token service: kid thuộc `SERVICE_PUBLIC_JWKS` **và** `kid == service == sub`; sau đó áp allowlist theo (method, service gọi).
- Kid của token người dùng và token service không được trùng nhau.

## Token mẫu (`dev-tokens.env`, exp 2100-01-01)
- `USER_TOKEN_BUYER` — hợp lệ với `USER_JWT_PUBLIC_JWKS`.
- `SERVICE_TOKEN_ORDER` — hợp lệ, service `order-service`.
- `SERVICE_TOKEN_CHAT_FORGING_ORDER` — ký bằng khoá `chat-service` nhưng kid/service = `order-service`: PHẢI bị từ chối.
