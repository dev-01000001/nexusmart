# SEC-E2E — sửa test e2e theo SEC-08 (token service đúng tên)

Luật chung: `.agents/briefs/shopify-e2e/p3-common.md`. Commit `d194f9e4`: `GetShopBankAccountForPayout` (services/user) chỉ nhận token service có
`claims.Service == "payment-service"` (đúng tên payment ký ở `services/payment/src/user_bank.rs`).

## ĐƯỢC SỬA
CHỈ `tests/e2e/30_user_bank_stats_test.go`, `tests/e2e/38_user_w3a_test.go`. Không sửa file nào khác.

## Việc
1. `30_user_bank_stats_test.go` ~:249, ~:678 `usrW2BMintServiceToken(usrW2BServiceJWTSecret(), "payment")` → `"payment-service"`;
   `38_user_w3a_test.go` ~:225 `usrW3AMintServiceToken(usrW3AServiceJWTSecret(), "payment")` → `"payment-service"`.
2. Trong khối test GetShopBankAccountForPayout sẵn có ở `30_user_bank_stats_test.go` (~:292, chỗ đang kiểm anonymous/buyer/seller/admin), thêm 1 ca:
   token service tên khác (`"order-service"`, ký cùng secret) ⇒ `codes.PermissionDenied`.

## Kiểm (lệnh ngắn, KHÔNG chạy e2e)
`cd tests/e2e && gofmt -l . && go vet ./...`. Manager chạy `make e2e`.
