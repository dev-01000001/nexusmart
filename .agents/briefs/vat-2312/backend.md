# VAT – worker backend

Làm Task 1 và Task 2 trong `docs/superpowers/plans/2026-12-23-vat-config.md`. Đọc hết plan đó và `docs/superpowers/specs/2026-12-23-vat-config-design.md` trước, gồm Global Constraints, Hợp đồng dùng chung và Review Focus. Hợp đồng đã chốt: không đổi tên trường, đường dẫn hay kiểu dữ liệu. Thấy hợp đồng sai thì dừng và báo.

- **Được sửa:** `proto/`, `gen/go` (chỉ qua `make proto`), `pkg/common/auth/`, `services/order/`, `services/gateway/`, `docs/contracts.md`.
- **Cấm sửa:** `web/`, `services/` khác, `tests/`, `docker-compose.yml`. Không đụng `bao-cao-do-an/`.
- **Không:** commit, stash, checkout, reset git; chạy `make up|seed|e2e|e2e-web|test-db`; đụng container; tạo subagent.
- Theo mẫu có sẵn của phí thanh toán (`fees/payment`, `AdminFeesPanel.tsx`), trừ chỗ plan nói khác. Diff nhỏ nhất đạt yêu cầu, không refactor ngoài phạm vi.
- Viết test trước.

**Lệnh phải xanh:** `make proto` (chạy lại không sinh thêm diff), `cd services/order && sqlc generate`, `gofmt -l`, `golangci-lint run ./...` và `go test -race ./...` trong `services/order`, `services/gateway`, `pkg/common`. Test cần Postgres sẽ bị skip trên máy này nếu không có DB: ghi rõ test nào đã skip, không báo là đạt.

**Báo cáo cuối:** file đã đổi, kết quả thật của từng lệnh, test bị skip, phần chưa xong hoặc còn nghi ngờ.
