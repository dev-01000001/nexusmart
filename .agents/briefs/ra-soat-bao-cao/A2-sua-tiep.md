Sửa tiếp task A: bỏ sót một test E2E. `tests/e2e/22_account_security_test.go:151` vẫn kiểm `support@nexusmart.vn` trong thông báo tài khoản bị khóa; sau khi `helpers.go` đổi sang `hotro@nexusmartai.store` thì `make e2e` sẽ fail bài này.
- Đổi assertion sang `hotro@nexusmartai.store`. Rà toàn bộ `tests/` (e2e Go, e2e-web) và `services/`, `web/` xem còn chỗ nào kiểm email hỗ trợ cũ (`support@nexusmart.vn`, `hotro@nexusmart.vn`) thì sửa luôn; không đụng `deploy/helm` (tên miền K8s dự kiến), `.playwright-mcp/`, `docs/`.
- Kiểm: `cd tests/e2e && gofmt -l . && go vet ./...` (chỉ build/vet, KHÔNG chạy e2e, không docker). Không commit.
- Báo: file:dòng đã sửa, output lệnh kiểm.
